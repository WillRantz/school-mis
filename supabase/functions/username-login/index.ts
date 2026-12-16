import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://willrantz.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed." });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const publicKey =
      Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ??
      Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ??
      Deno.env.get("SUPABASE_ANON_KEY");
    const secretKey =
      Deno.env.get("SUPABASE_SECRET_KEY") ??
      Deno.env.get("SUPABASE_SECRET_KEYS") ??
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !publicKey || !secretKey) {
      console.error("username-login is missing one or more Supabase environment variables.");
      return reply(500, { error: "Login service is not configured." });
    }

    let payload: { username?: unknown; password?: unknown };
    try {
      payload = await req.json();
    } catch {
      return reply(400, { error: "Enter your username and password." });
    }

    const username = typeof payload.username === "string" ? payload.username.trim().toLowerCase() : "";
    const password = typeof payload.password === "string" ? payload.password : "";
    if (!username || username.length > 80 || !password || password.length > 256) {
      return reply(400, { error: "Enter a valid username and password." });
    }

    const admin = createClient(supabaseUrl, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const login = createClient(supabaseUrl, publicKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: mapping, error: mappingError } = await admin
      .from("login_usernames")
      .select("user_id")
      .eq("username", username)
      .maybeSingle();

    if (mappingError || !mapping?.user_id) {
      return reply(401, { error: "Incorrect username or password." });
    }

    const { data: authUser, error: userError } = await admin.auth.admin.getUserById(mapping.user_id);
    if (userError || !authUser.user?.email) {
      console.error("Username mapping does not point to a sign-in-ready Auth user.");
      return reply(401, { error: "Incorrect username or password." });
    }

    const { data, error } = await login.auth.signInWithPassword({
      email: authUser.user.email,
      password,
    });

    if (error || !data.session) {
      return reply(401, { error: "Incorrect username or password." });
    }

    return reply(200, {
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      expires_in: data.session.expires_in,
      token_type: data.session.token_type,
      username,
      user: data.user,
    });
  } catch (error) {
    console.error("Unexpected username-login error:", error);
    return reply(500, { error: "Login could not be completed. Please try again." });
  }
});
