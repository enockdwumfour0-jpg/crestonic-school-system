import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const reply = (body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { headers: { ...CORS, "Content-Type": "application/json" } });
const fail = (message: string) => reply({ ok: false, message });

const MESSAGES: Record<string, string> = {
  rate_limited: "Too many attempts. Please wait and try again.",
  not_registered: "This phone number is not registered. Please contact your school administrator.",
  shared: "This number cannot be used to sign in. Please use your email.",
  blocked: "Your account is not active. Please contact your school administrator.",
};

function normalize(value: unknown) {
  const d = String(value || "").replace(/[\s().-]/g, "");
  if (/^0\d{9}$/.test(d)) return "+233" + d.slice(1);
  if (/^233\d{9}$/.test(d)) return "+" + d;
  return /^\+[1-9]\d{7,14}$/.test(d) ? d : null;
}

async function hash(secret: string, text: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(text));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const id = Deno.env.get("HUBTEL_CLIENT_ID");
    const secret = Deno.env.get("HUBTEL_CLIENT_SECRET");
    const sender = Deno.env.get("HUBTEL_SENDER_ID");
    if (!id || !secret || !sender) return fail("Phone sign-in is not switched on yet. Please use your email.");

    const { action, phone: input, code, token } = await req.json();
    const phone = normalize(input);
    if (!phone) return fail("Please enter a valid phone number.");

    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const db = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey);

    if (action === "send") {
      const ip = (req.headers.get("x-forwarded-for") || "unknown").split(",")[0].trim();
      // Bot check before any SMS is paid for. Off until the secret is set.
      const botSecret = Deno.env.get("TURNSTILE_SECRET_KEY");
      if (botSecret) {
        const check = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
          method: "POST", body: new URLSearchParams({ secret: botSecret, response: String(token || ""), remoteip: ip }),
        });
        if (!(await check.json()).success) return fail("The security check did not complete. Please try again.");
      }
      const otp = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
      const { data, error } = await db.rpc("crs_phone_otp_start", {
        p_phone: phone, p_ip: ip, p_code_hash: await hash(serviceKey, `${phone}:${otp}`),
      });
      if (error) return fail("Something went wrong. Please try again.");
      if (data.status !== "ok") return fail(MESSAGES[data.status] || "Something went wrong. Please try again.");

      const res = await fetch("https://sms.hubtel.com/v1/messages/send", {
        method: "POST",
        headers: { Authorization: "Basic " + btoa(`${id}:${secret}`), "Content-Type": "application/json" },
        body: JSON.stringify({ From: sender, To: phone.slice(1), Content: `Your Crestonic sign-in code is ${otp}. It expires in 5 minutes. Do not share it.` }),
      });
      if (!res.ok) {
        console.error("Hubtel send failed", res.status);
        return fail("We could not send the code. Please use your email.");
      }
      return reply({ ok: true });
    }

    if (action === "verify") {
      if (!/^\d{6}$/.test(String(code || ""))) return fail("Enter the 6-digit code.");
      const { data: email, error } = await db.rpc("crs_phone_otp_check", {
        p_phone: phone, p_code_hash: await hash(serviceKey, `${phone}:${code}`),
      });
      if (error || !email) return fail("That code is wrong or has expired.");

      // Sign in through the existing account system: the session is the same kind the email link gives.
      await db.auth.admin.createUser({ email, email_confirm: true }); // errors if it already exists, which is fine
      const link = await db.auth.admin.generateLink({ type: "magiclink", email });
      const token_hash = link.data?.properties?.hashed_token;
      if (!token_hash) return fail("Something went wrong. Please try again.");
      return reply({ ok: true, token_hash });
    }

    return fail("Unknown request.");
  } catch (_e) {
    return fail("Something went wrong. Please try again.");
  }
});
