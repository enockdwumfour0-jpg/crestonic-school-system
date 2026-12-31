// Read-only API for Gold schools. The key decides the school: nothing in the request can
// change it. verify_jwt is off. No CORS headers, so keys are not meant for browsers.
import { createClient } from "jsr:@supabase/supabase-js@2";

// Only these fields leave the system. No contacts, addresses or medical details.
const RESOURCES: Record<string, { fields: string[]; filters: string[] }> = {
  students: { fields: ["id", "admission_no", "full_name", "class", "gender", "status", "admission_date", "campus_id"], filters: ["class"] },
  attendance: { fields: ["id", "student_id", "date", "status", "arrived_at"], filters: ["student_id", "from", "to"] },
  fees: { fields: ["id", "student_id", "category", "academic_year", "term", "amount", "amount_paid", "paid", "payment_date"], filters: ["student_id"] },
  results: { fields: ["id", "student_id", "subject", "academic_year", "term", "score", "grade", "remark", "status"], filters: ["student_id", "term", "academic_year"] },
};
const MESSAGES: Record<number, string> = {
  401: "Missing or invalid API key.", 402: "API access is not active for this school.",
  403: "This key does not have access to that.", 429: "Too many requests. Wait a minute.",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

Deno.serve(async (req) => {
  if (req.method !== "GET") return reply({ error: "Only GET is supported." }, 405);
  const url = new URL(req.url);
  const name = url.pathname.split("/").filter(Boolean).pop() || "";
  if (!Object.hasOwn(RESOURCES, name)) return reply({ error: "Use /students, /attendance, /fees or /results." }, 404);
  const resource = RESOURCES[name];

  const key = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
  if (!/^crs_live_[0-9a-f]{64}$/.test(key)) return reply({ error: MESSAGES[401] }, 401);

  const params = url.searchParams;
  const limit = Number(params.get("limit") ?? 100), offset = Number(params.get("offset") ?? 0);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isInteger(offset) || offset < 0) {
    return reply({ error: "limit must be 1 to 200 and offset 0 or more." }, 400);
  }
  for (const [k, v] of params) {
    if (k === "limit" || k === "offset") continue;
    const bad = !resource.filters.includes(k) || v.length > 60 ||
      (k === "student_id" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) ||
      ((k === "from" || k === "to") && !/^\d{4}-\d{2}-\d{2}$/.test(v));
    if (bad) return reply({ error: `Unsupported filter: ${k.slice(0, 30)}` }, 400);
  }

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const hash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
  const check = await admin.rpc("crs_api_request", { p_hash: hash, p_resource: name });
  if (check.error) { console.error(check.error.message); return reply({ error: "Something went wrong." }, 500); }
  const { status, school_id } = check.data;
  if (status !== 200) return reply({ error: MESSAGES[status] }, status);

  let query = admin.from(name).select("*").eq("school_id", school_id).order("id").range(offset, offset + limit - 1);
  for (const [k, v] of params) {
    if (k === "limit" || k === "offset") continue;
    query = k === "from" ? query.gte("date", v) : k === "to" ? query.lte("date", v) : query.eq(k, v);
  }
  const { data, error } = await query;
  if (error) { console.error(error.message); return reply({ error: "The request could not be completed." }, 400); }
  const rows = (data || []).map((row: Record<string, unknown>) =>
    Object.fromEntries(resource.fields.filter((f) => f in row).map((f) => [f, row[f]])));
  return reply({ data: rows, limit, offset, next_offset: rows.length === limit ? offset + limit : null });
});
