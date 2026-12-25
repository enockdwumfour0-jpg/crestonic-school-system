import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { caller, CORS, finalizeParent, json, paystackVerify, service } from "../_shared/pay.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const db = service();
    const user = await caller(req, db);
    if (!user) return json({ error: "Could not verify your session." }, 401);
    const { reference } = await req.json();
    if (!reference) return json({ error: "Missing reference." }, 400);

    const { data: row } = await db.from("parent_payment_transactions").select("*").eq("reference", reference).maybeSingle();
    if (!row || row.parent_email !== user.email) return json({ error: "Transaction not found." }, 404);
    if (row.status === "success") return json({ success: true, already_processed: true, fee_amount: row.fee_amount });

    const tx = await paystackVerify(reference);
    if (!tx) return json({ error: "Payment could not be verified yet. Please check again shortly." }, 402);
    if (tx.status !== "success") {
      // Only final outcomes are recorded; a payment still in progress stays pending.
      if (tx.status === "failed" || tx.status === "abandoned") {
        await db.from("parent_payment_transactions")
          .update({ status: "failed", gateway_response: tx.gateway_response || tx.status, updated_at: new Date().toISOString() })
          .eq("id", row.id).eq("status", "pending");
      }
      return json({ error: "Payment was not successful." }, 402);
    }
    const result: any = await finalizeParent(db, row, tx);
    return json(result, result.error ? 402 : 200);
  } catch (_e) {
    return json({ error: "Could not verify the payment. Please try again." }, 500);
  }
});
