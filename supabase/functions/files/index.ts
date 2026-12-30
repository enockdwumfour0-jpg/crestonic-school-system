// School files in Cloudflare R2. Access is decided by the row rules on public.stored_files,
// using the signed-in user's own token. verify_jwt is off so that logos can be shown
// before sign-in; every other action checks the token here.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { AwsClient } from "npm:aws4fetch@1.0.20";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const PUBLIC = ["branding", "profile-photos"];
const BUCKETS = [...PUBLIC, "student-photos", "student-documents", "payment-proofs"];
// Columns that hold a full file address rather than a path.
const URL_COLUMNS = [
  ["school_branding", "logo_url"], ["school_branding", "login_bg_image_url"], ["school_branding", "stamp_url"],
  ["school_branding", "signature_url"], ["school_branding", "assistant_signature_url"],
  ["students", "photo_url"], ["teachers", "photo_url"], ["users", "photo_url"],
];

const validName = (n: unknown): n is string =>
  typeof n === "string" && n.length < 500 && /^[0-9a-f-]{36}\//i.test(n) && !/[\\?#]/.test(n) &&
  !n.split("/").some((s) => s === "" || s === "." || s === "..");
const encodePath = (n: string) => n.split("/").map(encodeURIComponent).join("/");

async function sign(secret: string, text: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const out = await crypto.subtle.sign("HMAC", key, enc.encode(text));
  return Array.from(new Uint8Array(out)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const env = (k: string) => Deno.env.get(k);
    const acc = env("R2_ACCOUNT_ID"), id = env("R2_ACCESS_KEY_ID"), secret = env("R2_SECRET_ACCESS_KEY"), r2Bucket = env("R2_BUCKET");
    // Until R2 is set up the app keeps using Supabase Storage.
    if (!acc || !id || !secret || !r2Bucket) return json({ notConfigured: true });

    const url = env("SUPABASE_URL")!;
    const base = `${url}/functions/v1/files`;
    const fileUrl = (bucket: string, name: string) => `${base}/${bucket}/${encodePath(name)}`;
    const r2 = new AwsClient({ accessKeyId: id, secretAccessKey: secret, service: "s3", region: "auto" });
    const object = (bucket: string, name: string, init?: RequestInit) =>
      r2.fetch(`https://${acc}.r2.cloudflarestorage.com/${r2Bucket}/${bucket}/${encodePath(name)}`, init);
    const admin = createClient(url, env("SUPABASE_SERVICE_ROLE_KEY")!);
    const key = (await admin.from("crs_files_secret").select("key").single()).data?.key;
    if (!key) return json({ notConfigured: true });

    if (req.method === "GET") {
      const u = new URL(req.url);
      const [bucket, ...rest] = (u.pathname.split("/files/")[1] || "").split("/").map(decodeURIComponent);
      const name = rest.join("/");
      if (!BUCKETS.includes(bucket) || !validName(name)) return json({ error: "Not found" }, 404);
      const isPublic = PUBLIC.includes(bucket);
      if (!isPublic) {
        const exp = Number(u.searchParams.get("exp"));
        if (!(exp > Date.now() / 1000) || u.searchParams.get("sig") !== await sign(key, `${bucket}/${name}/${exp}`)) {
          return json({ error: "This link has expired." }, 403);
        }
      }
      const file = await object(bucket, name);
      if (!file.ok) return json({ error: "Not found" }, 404);
      return new Response(file.body, {
        headers: {
          ...CORS,
          "Content-Type": file.headers.get("content-type") || "application/octet-stream",
          "Cache-Control": isPublic ? "public, max-age=3600" : "private, max-age=300",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const auth = req.headers.get("Authorization") || "";
    const user = (await admin.auth.getUser(auth.replace("Bearer ", ""))).data?.user;
    if (!user?.email) return json({ error: "Please sign in again." }, 401);
    // The user's own client: the database rules apply to everything done with it.
    const me = createClient(url, env("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: auth, "x-crs-files": key } },
    });

    const isForm = (req.headers.get("content-type") || "").startsWith("multipart/");
    const body: any = isForm ? Object.fromEntries(await req.formData()) : await req.json();
    const { action, bucket } = body;

    if (action === "migrate") {
      const { data: who } = await admin.from("users").select("role").eq("email", user.email.toLowerCase()).maybeSingle();
      if (who?.role !== "super_admin") return json({ error: "Only a super admin can move files." }, 403);
      const { data: pending, error } = await admin.rpc("crs_files_pending");
      if (error) return json({ error: error.message });
      let moved = 0;
      const failed: string[] = [];
      for (const f of pending.slice(0, 25)) {
        const source = await admin.storage.from(f.bucket_id).download(f.name);
        const put = source.data && await object(f.bucket_id, f.name, {
          method: "PUT", body: await source.data.arrayBuffer(),
          headers: { "Content-Type": f.metadata?.mimetype || "application/octet-stream" },
        });
        if (!put || !put.ok) { failed.push(`${f.bucket_id}/${f.name}`); continue; }
        const row = await admin.from("stored_files").upsert({ bucket_id: f.bucket_id, name: f.name, owner_id: f.owner_id, metadata: f.metadata });
        if (row.error) { failed.push(`${f.bucket_id}/${f.name}`); continue; }
        const old = admin.storage.from(f.bucket_id).getPublicUrl(f.name).data.publicUrl;
        for (const [table, column] of URL_COLUMNS) {
          const { data: rows } = await admin.from(table).select(column).like(column, `${old}%`);
          for (const r of (rows || []) as any[]) {
            if (r[column] === old || r[column].startsWith(`${old}?`)) {
              await admin.from(table).update({ [column]: fileUrl(f.bucket_id, f.name) }).eq(column, r[column]);
            }
          }
        }
        moved++;
      }
      return json({ moved, remaining: pending.length - moved, failed });
    }

    if (!BUCKETS.includes(bucket)) return json({ error: "Unknown request." }, 400);

    if (action === "upload") {
      const { path: name, file } = body;
      if (!validName(name) || !(file instanceof File)) return json({ error: "That file cannot be uploaded." });
      const { data: rules } = await admin.storage.getBucket(bucket);
      if (rules?.file_size_limit && file.size > rules.file_size_limit) return json({ error: "That file is too large." });
      if (rules?.allowed_mime_types?.length && !rules.allowed_mime_types.includes(file.type)) {
        return json({ error: "That type of file is not allowed." });
      }
      const match = { bucket_id: bucket, name };
      const { data: previous } = await me.from("stored_files").select("*").match(match).maybeSingle();
      // The database refuses this if the user may not write here or the school is full.
      const { error } = await me.from("stored_files").upsert({ ...match, owner_id: user.id, metadata: { size: file.size, mimetype: file.type } });
      if (error) return json({ error: error.message });
      const put = await object(bucket, name, { method: "PUT", body: await file.arrayBuffer(), headers: { "Content-Type": file.type } });
      if (!put.ok) {
        console.error("R2 upload failed", put.status);
        if (previous) await admin.from("stored_files").upsert(previous);
        else await admin.from("stored_files").delete().match(match);
        return json({ error: "The file could not be stored. Please try again." });
      }
      return json({ path: name });
    }

    if (action === "sign") {
      const { data: row } = await me.from("stored_files").select("name").match({ bucket_id: bucket, name: body.name }).maybeSingle();
      // Not here (or not allowed): the app then asks Supabase Storage, which has its own rules.
      if (!row) return json({ missing: true });
      const exp = Math.floor(Date.now() / 1000) + Math.min(Math.max(Number(body.expires) || 300, 60), 3600);
      return json({ url: `${fileUrl(bucket, row.name)}?exp=${exp}&sig=${await sign(key, `${bucket}/${row.name}/${exp}`)}` });
    }

    if (action === "remove") {
      const { data: rows, error } = await me.from("stored_files").delete().eq("bucket_id", bucket)
        .in("name", (body.names || []).slice(0, 100)).select("name");
      if (error) return json({ error: error.message });
      for (const r of rows || []) await object(bucket, r.name, { method: "DELETE" });
      return json({ removed: rows?.length || 0 });
    }

    return json({ error: "Unknown request." }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
});
