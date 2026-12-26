// Retired: it emailed any address for any caller, and the app does not use it.
Deno.serve(() => new Response(JSON.stringify({ error: "This service is no longer available." }),
  { status: 410, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } }));
