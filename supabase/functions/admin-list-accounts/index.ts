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
    if (!token) return reply(401, { error: "Sign in as an administrator first." });

    let input: Record<string, unknown>;
    try { input = await req.json(); } catch { return reply(400, { error: "Invalid request." }); }
    const schoolId = typeof input.school_id === "string" ? input.school_id : "";
    if (!schoolId) return reply(400, { error: "School ID is required." });

    const auth = createClient(url, publicKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: callerData, error: callerError } = await auth.auth.getUser(token);
    if (callerError || !callerData.user) return reply(401, { error: "Your session has expired. Sign in again." });
    const { data: callerMembership, error: callerMembershipError } = await admin.from("school_members")
      .select("role").eq("school_id", schoolId).eq("user_id", callerData.user.id).maybeSingle();
    if (callerMembershipError || String(callerMembership?.role || "").toLowerCase() !== "admin") {
      return reply(403, { error: "Only a school administrator can view accounts." });
    }

    const { data: memberships, error: membershipsError } = await admin.from("school_members")
      .select("user_id,role").eq("school_id", schoolId).order("role", { ascending: true });
    if (membershipsError) return reply(500, { error: "School accounts could not be loaded." });
    const ids = (memberships || []).map((row) => row.user_id);
    const { data: mappings, error: mappingsError } = await admin.from("login_usernames")
      .select("username,user_id").in("user_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
    if (mappingsError) return reply(500, { error: "School usernames could not be loaded." });
    const usernameByUser = new Map((mappings || []).map((row) => [row.user_id, row.username]));

    const accounts = [];
    for (const membership of memberships || []) {
      const { data: userData, error: userError } = await admin.auth.admin.getUserById(membership.user_id);
      if (userError || !userData.user) continue;
      const user = userData.user;
      accounts.push({
        id: user.id,
        username: usernameByUser.get(user.id) || "",
        name: String(user.user_metadata?.full_name || user.user_metadata?.name || ""),
        role: String(membership.role || "")
      });
    }
    return reply(200, { accounts });
  } catch (error) {
    console.error("Unexpected admin-list-accounts error:", error);
    return reply(500, { error: "School accounts could not be loaded." });
  }
});
