import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { handleWebhook } from "../_shared/pay.ts";

Deno.serve(handleWebhook);
