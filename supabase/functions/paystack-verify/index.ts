import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { applySubscription, caller, CORS, json, paystackVerify, service } from "../_shared/pay.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const { reference, school_id, plan, billing_cycle } = await req.json();
    if (!reference || !school_id || !plan || !billing_cycle) return json({ error: "Missing required fields." }, 400);

    const db = service();
    const user = await caller(req, db);
    const superAdmin = user?.role === "super_admin";
    if (!user || !(superAdmin || (user.role === "admin" && user.school_id === school_id))) {
      return json({ error: "Only the School Administrator can do this." }, 403);
    }

    const tx = await paystackVerify(reference);
    if (!tx || tx.reference !== reference) return json({ error: "Payment could not be verified as successful with Paystack." }, 402);
    // A school cannot claim a payment that was started for someone else.
    if (!superAdmin && tx.metadata?.school_id !== school_id) return json({ error: "This payment belongs to another account." }, 403);

    const result: any = await applySubscription(db, tx, school_id, plan, billing_cycle, "Paystack");
    return json(result, result.error ? 402 : 200);
  } catch (_e) {
    return json({ error: "Could not verify the payment. Please try again." }, 500);
  }
});
