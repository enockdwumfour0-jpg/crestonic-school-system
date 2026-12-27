import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { caller, CORS, json, service } from "../_shared/pay.ts";

const round = (n: number) => Math.round(n * 100) / 100;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const db = service();
    const user = await caller(req, db);
    if (!user) return json({ error: "Please sign in again." }, 401);
    if (user.role !== "parent") return json({ error: "Only parent accounts can make fee payments." }, 403);

    const [{ data: school }, { data: sub }] = await Promise.all([
      db.from("schools").select("status").eq("id", user.school_id).maybeSingle(),
      db.from("subscriptions").select("status").eq("school_id", user.school_id).eq("status", "suspended").limit(1),
    ]);
    if ((school?.status || "active") !== "active" || sub?.length) return json({ error: "Online payments are unavailable for this school." }, 403);

    const { student_id, category, amount, academic_year, term } = await req.json();
    const fee = round(Number(amount));
    if (!student_id || !category || !Number.isFinite(fee) || fee <= 0 || String(category).length > 80) {
      return json({ error: "Missing or invalid payment details." }, 400);
    }

    const { data: student } = await db.from("students").select("id, full_name, school_id, parent_email").eq("id", student_id).maybeSingle();
    if (!student || student.school_id !== user.school_id || (student.parent_email || "").toLowerCase() !== user.email) {
      return json({ error: "You are not authorized to pay fees for this student." }, 403);
    }

    // The amount must fit a charge this child really owes.
    const { data: charges, error: chargeErr } = await db.rpc("crs_student_charges", { p_student: student_id });
    if (chargeErr) return json({ error: "Could not start the payment. Please try again." }, 500);
    const charge = (charges || []).find((c: any) =>
      c.category === category && (c.academic_year || "") === (academic_year || "") && (c.term || "") === (term || ""));
    if (!charge || fee > round(Number(charge.balance))) return json({ error: "The amount is more than what is owed for this fee." }, 400);

    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { count } = await db.from("parent_payment_transactions").select("id", { count: "exact", head: true })
      .eq("parent_email", user.email).eq("status", "pending").gte("created_at", since);
    if ((count || 0) >= 5) return json({ error: "Too many payment attempts. Please try again in a few minutes." }, 429);

    const { data: account } = await db.from("school_payment_accounts").select("*").eq("school_id", user.school_id).maybeSingle();
    if (!account?.online_payments_enabled || !account.paystack_subaccount_code) {
      return json({ error: "Online payments are not yet enabled for your school." }, 400);
    }

    const { data: cfg } = await db.from("payment_fee_config").select("*").eq("is_active", true)
      .lte("effective_date", new Date().toISOString()).order("effective_date", { ascending: false }).limit(1).maybeSingle();
    let platformFee = cfg ? fee * Number(cfg.percentage_fee) / 100 + Number(cfg.fixed_fee) : 0;
    if (cfg?.min_fee != null) platformFee = Math.max(platformFee, Number(cfg.min_fee));
    if (cfg?.max_fee != null) platformFee = Math.min(platformFee, Number(cfg.max_fee));
    platformFee = round(platformFee);

    const bearer = cfg?.fee_bearer || "school";
    const parentShare = bearer === "parent" ? platformFee : bearer === "split" ? round(platformFee / 2) : 0;
    const gross = round(fee + parentShare);
    const settlement = round(gross - platformFee);
    if (settlement <= 0) return json({ error: "This amount is too small to pay online." }, 400);

    const reference = `CSS-${new Date().getFullYear()}-${crypto.randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`;
    const { error: txErr } = await db.from("parent_payment_transactions").insert([{
      school_id: user.school_id, student_id, parent_user_id: user.id, parent_email: user.email, category,
      academic_year: academic_year || null, term: term || null, fee_amount: fee, gross_amount: gross,
      platform_fee_amount: platformFee, school_settlement_amount: settlement, fee_bearer: bearer,
      reference, paystack_subaccount_code: account.paystack_subaccount_code, status: "pending",
    }]);
    if (txErr) return json({ error: "Could not start the payment. Please try again." }, 500);

    // Started here so the browser cannot change the amount or where the money goes.
    const res = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { Authorization: `Bearer ${Deno.env.get("PAYSTACK_SECRET_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: user.email, amount: Math.round(gross * 100), currency: "GHS", reference,
        subaccount: account.paystack_subaccount_code, transaction_charge: Math.round(platformFee * 100), bearer: "account",
        // Brings the parent back to the app, which then verifies the payment.
        callback_url: Deno.env.get("APP_URL") || "https://school.crestonicsolutions.com/",
      }),
    });
    const body = await res.json();
    if (!res.ok || !body?.status) return json({ error: "Could not start the payment. Please try again." }, 502);

    return json({
      success: true, reference, access_code: body.data.access_code, authorization_url: body.data.authorization_url,
      student_name: student.full_name, fee_amount: fee, platform_fee_amount: platformFee, gross_amount: gross,
    });
  } catch (_e) {
    return json({ error: "Could not start the payment. Please try again." }, 500);
  }
});
