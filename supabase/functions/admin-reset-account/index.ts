import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "https://willrantz.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed." });

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const publicKey = Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ??
      Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? Deno.env.get("SUPABASE_ANON_KEY");
    const secretKey = Deno.env.get("SUPABASE_SECRET_KEY") ??
      Deno.env.get("SUPABASE_SECRET_KEYS") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !publicKey || !secretKey) return reply(500, { error: "Account service is not configured." });

    const token = req.headers.get("Authorization")?.match(/^Bearer\\s+(.+)$/i)?.[1];
    if (!token) return reply(401, { error: "Sign in as a school administrator first." });
    let input: Record<string, unknown>;
    try { input = await req.json(); } catch { return reply(400, { error: "Invalid request." }); }

    const schoolId = typeof input.school_id === "string" ? input.school_id : "";
    const username = typeof input.username === "string" ? input.username.trim().toLowerCase() : "";
    const password = typeof input.password === "string" ? input.password : "";
    if (!schoolId || !/^[a-z0-9._-]{3,40}$/.test(username)) {
      return reply(400, { error: "Enter a valid username." });
    }
    if (password.length < 10 || password.length > 128) {
      return reply(400, { error: "The new password must be between 10 and 128 characters." });
    }

    const auth = createClient(url, publicKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: callerData, error: callerError } = await auth.auth.getUser(token);
    if (callerError || !callerData.user) return reply(401, { error: "Your session has expired. Sign in again." });

    const { data: callerMembership, error: callerMembershipError } = await admin.from("school_members")
      .select("role").eq("school_id", schoolId).eq("user_id", callerData.user.id).maybeSingle();
    if (callerMembershipError || String(callerMembership?.role || "").toLowerCase() !== "admin") {
      return reply(403, { error: "Only a school administrator can reset account passwords." });
    }

    const { data: mapping, error: mappingError } = await admin.from("login_usernames")
      .select("user_id").eq("username", username).maybeSingle();
    if (mappingError || !mapping) return reply(404, { error: "No account with that username was found." });

    const { data: targetMembership, error: targetMembershipError } = await admin.from("school_members")
      .select("role").eq("school_id", schoolId).eq("user_id", mapping.user_id).maybeSingle();
    if (targetMembershipError || !targetMembership) {
      return reply(404, { error: "That username is not an account in this school." });
    }
    if (String(targetMembership.role || "").toLowerCase() === "admin") {
      return reply(403, { error: "Administrator passwords cannot be reset through this screen." });
    }

    const { error: updateError } = await admin.auth.admin.updateUserById(mapping.user_id, { password });
    if (updateError) {
      console.error("Admin password reset failed:", updateError.message);
      return reply(500, { error: "The password could not be reset." });
    }
    return reply(200, { message: "Password reset successfully." });
  } catch (error) {
    console.error("Unexpected admin-reset-account error:", error);
    return reply(500, { error: "The password could not be reset." });
  }
});
