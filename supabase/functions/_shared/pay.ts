import { createClient } from "jsr:@supabase/supabase-js@2";

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-paystack-signature",
};
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

export const service = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

// The signed-in user's row in public.users, or null.
export async function caller(req: Request, db: ReturnType<typeof service>) {
  const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
  if (!token) return null;
  const { data } = await db.auth.getUser(token);
  const email = data?.user?.email?.toLowerCase();
  if (!email) return null;
  const { data: row } = await db.from("users").select("id, role, school_id, full_name").eq("email", email).maybeSingle();
  return row ? { ...row, email } : null;
}

export async function paystackVerify(reference: string) {
  const res = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${Deno.env.get("PAYSTACK_SECRET_KEY")}` },
  });
  const body = await res.json();
  return res.ok && body?.status ? body.data : null;
}

export async function signedByPaystack(req: Request, raw: string) {
  const secret = Deno.env.get("PAYSTACK_SECRET_KEY");
  if (!secret) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(raw));
  const hex = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return hex === req.headers.get("x-paystack-signature");
}

// Records a school's subscription payment. `tx` is Paystack's own record of it.
export async function applySubscription(db: ReturnType<typeof service>, tx: any, school_id: string, plan: string, cycle: string, method: string) {
  // A parent's school-fee payment must never count as a subscription payment.
  const { data: parentTx } = await db.from("parent_payment_transactions").select("id").eq("reference", tx.reference).maybeSingle();
  if (parentTx || tx.subaccount?.subaccount_code) return { error: "This payment was not made for a subscription." };
  if (tx.status !== "success" || tx.currency !== "GHS") return { error: "Payment could not be verified as successful." };
  if (cycle !== "monthly" && cycle !== "yearly") return { error: "Unknown billing cycle." };

  const { data: row } = await db.from("subscription_plans").select("price_monthly, price_yearly").eq("key", plan).eq("is_active", true).maybeSingle();
  if (!row) return { error: "Unknown or inactive plan." };
  const expected = Math.round(Number(cycle === "yearly" ? row.price_yearly : row.price_monthly) * 100);
  if (tx.amount !== expected) return { error: "Paid amount does not match the plan price." };

  const { data, error } = await db.rpc("crs_apply_subscription_payment", {
    p_school: school_id, p_plan: plan, p_cycle: cycle, p_amount: tx.amount / 100,
    p_reference: tx.reference, p_method: method, p_note: `${method} verified server-side.`,
  });
  if (error) return { error: "The payment was verified but could not be recorded. Please contact support.", retry: true };
  return { success: true, ...data };
}

// Records a parent's school-fee payment against its pending transaction row.
export async function finalizeParent(db: ReturnType<typeof service>, row: any, tx: any) {
  if (tx.status !== "success" || tx.currency !== row.currency) return { error: "Payment could not be verified as successful." };
  if (tx.amount !== Math.round(Number(row.gross_amount) * 100)) return { error: "Paid amount does not match the expected amount." };
  // The money must have gone to this school's settlement account.
  if (tx.subaccount?.subaccount_code !== row.paystack_subaccount_code) return { error: "Payment was not made to the school's account." };

  const { data, error } = await db.rpc("crs_finalize_parent_payment", {
    p_reference: row.reference, p_paystack_id: String(tx.id ?? ""), p_provider_fee: tx.fees ? tx.fees / 100 : null,
    p_channel: tx.channel || null, p_response: tx.gateway_response || null,
  });
  if (error) return { error: "The payment was verified but could not be recorded. Please contact the school.", retry: true };
  return { success: true, fee_amount: row.fee_amount, ...data };
}

// Paystack allows one webhook URL, so either webhook function handles both kinds of payment.
export async function handleWebhook(req: Request) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: CORS });
  const raw = await req.text();
  if (!(await signedByPaystack(req, raw))) return new Response("Invalid signature", { status: 401, headers: CORS });

  let event: any;
  try { event = JSON.parse(raw); } catch { return new Response("Invalid JSON", { status: 400, headers: CORS }); }
  if (event.event !== "charge.success" || !event.data?.reference) return json({ received: true, ignored: event.event });

  const db = service();
  const tx = event.data;
  const { data: row } = await db.from("parent_payment_transactions").select("*").eq("reference", tx.reference).maybeSingle();
  let result: any;
  if (row) {
    result = await finalizeParent(db, row, tx);
  } else {
    const m = tx.metadata || {};
    if (!m.school_id || !m.plan || !m.billing_cycle) return json({ received: true, matched: false });
    result = await applySubscription(db, tx, m.school_id, m.plan, m.billing_cycle, "Paystack (Webhook)");
  }
  // A 500 makes Paystack send the event again.
  return json({ received: true, ...result }, result.retry ? 500 : 200);
}
