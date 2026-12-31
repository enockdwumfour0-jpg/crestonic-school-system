// Saves every table to a gzipped JSON file in R2 under db-backups/, and drops copies
// older than 30 days. Called by the nightly database job, or by a super admin.
// verify_jwt is off: access is checked here.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { AwsClient } from "npm:aws4fetch@1.0.20";

const KEEP_DAYS = 30;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Unknown request." }, 405);

  const env = (k: string) => Deno.env.get(k);
  const admin = createClient(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!);

  const secret = (await admin.from("crs_backup_secret").select("key").single()).data?.key;
  let allowed = !!secret && req.headers.get("x-crs-backup") === secret;
  if (!allowed) {
    const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const email = (await admin.auth.getUser(token)).data?.user?.email;
    if (email) {
      const { data: who } = await admin.from("users").select("role").eq("email", email.toLowerCase()).maybeSingle();
      allowed = who?.role === "super_admin";
    }
  }
  if (!allowed) return json({ error: "Not authorized." }, 401);

  try {
    const acc = env("R2_ACCOUNT_ID"), id = env("R2_ACCESS_KEY_ID"), key = env("R2_SECRET_ACCESS_KEY");
    const bucket = env("R2_BACKUP_BUCKET") || env("R2_BUCKET");
    if (!acc || !id || !key || !bucket) throw new Error("Cloudflare R2 is not set up yet.");
    const r2 = new AwsClient({ accessKeyId: id, secretAccessKey: key, service: "s3", region: "auto" });
    const object = (name: string, init: RequestInit) =>
      r2.fetch(`https://${acc}.r2.cloudflarestorage.com/${bucket}/${name}`, init);

    const { data: tables, error } = await admin.rpc("crs_backup_snapshot");
    if (error) throw new Error(error.message);
    const rowCount = Object.values(tables as Record<string, unknown[]>).reduce((n, rows) => n + rows.length, 0);

    const text = JSON.stringify({ created_at: new Date().toISOString(), tables });
    const zipped = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
    const name = `db-backups/${new Date().toISOString().replace(/[:.]/g, "-")}.json.gz`;
    const put = await object(name, { method: "PUT", body: zipped, headers: { "Content-Type": "application/gzip" } });
    if (!put.ok) throw new Error(`R2 refused the upload (${put.status}).`);
    await admin.from("crs_backups").insert({ status: "ok", file_name: name, bytes: zipped.byteLength, row_count: rowCount });

    // Old copies are removed only after a new one is safely stored.
    const cutoff = new Date(Date.now() - KEEP_DAYS * 86400000).toISOString();
    const { data: old } = await admin.from("crs_backups").select("id, file_name").lt("created_at", cutoff);
    for (const row of old || []) {
      if (row.file_name && !(await object(row.file_name, { method: "DELETE" })).ok) continue;
      await admin.from("crs_backups").delete().eq("id", row.id);
    }
    return json({ ok: true, file: name, rows: rowCount });
  } catch (e) {
    console.error(e);
    const message = e instanceof Error ? e.message : "Backup failed.";
    await admin.from("crs_backups").insert({ status: "failed", error: message });
    return json({ error: message }, 500);
  }
});
