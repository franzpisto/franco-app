// franco — sign in to the demo account, no password.
//
// The demo user is the one with app_metadata.demo = true (created here the
// first time, then filled by public.reset_demo()). Each call puts its email
// back (a visitor may have changed it), makes a one-time sign-in link and
// redeems it at once, and returns the session to the app. Its data is
// reset every night by pg_cron.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const EMAIL = Deno.env.get("DEMO_EMAIL") ?? "demo@example.com";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const pub = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false } });

    // the demo user, or a new one
    const { data: list, error: le } = await admin.auth.admin.listUsers({ perPage: 1000 });
    if (le) throw le;
    let user = list.users.find(u => u.app_metadata?.demo === true);
    if (!user) {
      const { data, error } = await admin.auth.admin.createUser({
        email: EMAIL, email_confirm: true, app_metadata: { demo: true }, user_metadata: { name: "Demo" },
      });
      if (error) throw error;
      user = data.user;
      const { error: se } = await admin.rpc("reset_demo");
      if (se) throw se;
    } else if (user.email !== EMAIL) {
      const { error } = await admin.auth.admin.updateUserById(user.id, { email: EMAIL, email_confirm: true });
      if (error) throw error;
    }

    const { data: link, error: ge } = await admin.auth.admin.generateLink({ type: "magiclink", email: EMAIL });
    if (ge) throw ge;
    const { data: s, error: ve } = await pub.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
    if (ve || !s.session) throw ve ?? new Error("no session");
    return json({ access_token: s.session.access_token, refresh_token: s.session.refresh_token });
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
