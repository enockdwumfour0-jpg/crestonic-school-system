// Prepares a "set your password" email for a registered user. This function only
// makes sure the sign-in account exists; the browser then asks Supabase to send
// the email, so Supabase's own rate limits apply. It never sets a password and
// never returns anything that signs a person in.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const reply = (body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { headers: { ...CORS, "Content-Type": "application/json" } });
const fail = (message: string) => reply({ ok: false, message });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const body = await req.json();
    const email = String(body?.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("Please enter a valid email address.");

    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: user, error } = await db.from("users")
      .select("school_id, status, is_active").eq("email", email).limit(1).maybeSingle();
    if (error) return fail("Something went wrong. Please try again.");
    if (!user) return fail("This email is not registered. Please contact your school administrator.");
    if (user.status === "suspended" || user.status === "disabled" || (!user.status && user.is_active === false)) {
      return fail("Your account is not active. Please contact your school administrator.");
    }

    // Errors when the account already exists, which is fine.
    await db.auth.admin.createUser({ email, email_confirm: true });

    let path = "/";
    if (user.school_id) {
      const { data: school } = await db.from("schools").select("slug").eq("id", user.school_id).maybeSingle();
      if (school?.slug) path = "/s/" + school.slug;
    }
    return reply({ ok: true, path });
  } catch (_e) {
    return fail("Something went wrong. Please try again.");
  }
});
