import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { caller, CORS, json, service } from "../_shared/pay.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const db = service();
    const user = await caller(req, db);
    if (!user) return json({ error: "Please sign in again." }, 401);
    const key = Deno.env.get("GROQ_API_KEY");
    if (!key) return json({ error: "The assistant is not set up yet." }, 500);

    const { data: rows } = await db.from("platform_settings").select("key, value").or("key.like.ai_%,key.eq.groq_model");
    const setting = Object.fromEntries((rows || []).map((r: any) => [r.key, r.value]));
    if (String(setting.ai_enabled) === "false") return json({ error: "The assistant is currently turned off." }, 403);

    // Limits are counted here, from the school on the account, not from the browser.
    if (user.school_id) {
      const since = new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString();
      const used = () => db.from("ai_request_log").select("id", { count: "exact", head: true })
        .eq("school_id", user.school_id).gte("created_at", since);
      const [mine, school] = await Promise.all([used().eq("user_email", user.email), used()]);
      if (mine.error || school.error) return json({ error: "The assistant is unavailable. Please try again." }, 500);
      if ((mine.count || 0) >= (Number(setting.ai_daily_limit_per_user) || 40) ||
          (school.count || 0) >= (Number(setting.ai_daily_limit_per_school) || 300)) {
        return json({ error: "The daily assistant limit has been reached." }, 429);
      }
      const { error } = await db.from("ai_request_log").insert([{ school_id: user.school_id, user_email: user.email, status: "success" }]);
      if (error) return json({ error: "The assistant is unavailable. Please try again." }, 500);
    }

    const { system, messages, max_tokens, temperature } = await req.json();
    const history = (Array.isArray(messages) ? messages : []).slice(-20)
      .filter((m: any) => m && (m.role === "user" || m.role === "assistant"))
      .map((m: any) => ({ role: m.role, content: String(m.content).slice(0, 4000) }));

    // The Super Admin's choice wins. Groq retired the old Llama default, so a saved copy of it is skipped.
    const model = [setting.groq_model, Deno.env.get("GROQ_MODEL")]
      .map((m) => String(m || "").trim()).find((m) => m && m !== "llama-3.3-70b-versatile") || "openai/gpt-oss-120b";
    // gpt-oss spends part of the token budget thinking before it writes the reply.
    const thinks = model.startsWith("openai/gpt-oss");
    const budget = Math.min(Math.max(parseInt(max_tokens) || 400, 50), 1000);

    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        ...(thinks ? { reasoning_effort: "low", include_reasoning: false } : {}),
        messages: [{ role: "system", content: String(system || "You are a helpful assistant.").slice(0, 20000) }, ...history],
        max_completion_tokens: thinks ? budget + 600 : budget,
        temperature: typeof temperature === "number" ? temperature : 0.4,
      }),
    });
    if (!res.ok) {
      console.error("Groq error", res.status, model, (await res.text()).slice(0, 300));
      return json({ error: "The assistant could not answer. Please try again." }, 502);
    }
    const data = await res.json();
    return json({ reply: data?.choices?.[0]?.message?.content?.trim() || "" });
  } catch (_e) {
    return json({ error: "The assistant could not answer. Please try again." }, 500);
  }
});
