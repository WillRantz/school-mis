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

  const url = Deno.env.get("SUPABASE_URL");
  const publicKey = Deno.env.get("LOGIN_PUBLIC_KEY") ??
    Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? Deno.env.get("SUPABASE_ANON_KEY");
  const secretKey = Deno.env.get("LOGIN_SECRET_KEY") ??
    Deno.env.get("SUPABASE_SECRET_KEYS") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !publicKey || !secretKey) {
    return reply(500, { error: "Account service is not configured." });
  }

  const token = req.headers.get("Authorization")?.match(/^Bearer\\s+(.+)$/i)?.[1];
  if (!token) return reply(401, { error: "Sign in as an administrator first." });

  const auth = createClient(url, publicKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: callerData, error: callerError } = await auth.auth.getUser(token);
  if (callerError || !callerData.user) {
    return reply(401, { error: "Your session has expired. Sign in again." });
  }

  let input: Record<string, unknown>;
  try { input = await req.json(); }
  catch { return reply(400, { error: "Invalid account details." }); }

  const schoolId = typeof input.school_id === "string" ? input.school_id : "";
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const username = typeof input.username === "string" ? input.username.trim().toLowerCase() : "";
  const password = typeof input.password === "string" ? input.password : "";
  const role = typeof input.role === "string" ? input.role.trim().toLowerCase() : "";
  const studentId = typeof input.student_id === "string" ? input.student_id.trim() : "";

  if (!schoolId || !name || name.length > 120 ||
      !/^[a-z0-9._-]{3,40}$/.test(username) ||
      password.length < 10 || password.length > 128 ||
      !["teacher", "student"].includes(role)) {
    return reply(400, { error: "Check the name, username and role. Usernames must be 3–40 letters, numbers, dots, hyphens or underscores; passwords must be at least 10 characters." });
  }
  if (role === "student" && !studentId) {
    return reply(400, { error: "Select the student record to link to this account." });
  }

  const { data: membership, error: membershipError } = await admin
    .from("school_members").select("role")
    .eq("school_id", schoolId).eq("user_id", callerData.user.id).maybeSingle();
  if (membershipError || String(membership?.role || "").toLowerCase() !== "admin") {
    return reply(403, { error: "Only a school administrator can create accounts." });
  }

  const { data: existing, error: lookupError } = await admin
    .from("login_usernames").select("user_id").eq("username", username).maybeSingle();
  if (lookupError) {
    console.error("Username lookup failed:", lookupError.message);
    return reply(500, { error: "The username could not be checked. Please try again." });
  }
  if (existing) return reply(409, { error: "That username is already in use." });

  const email = username + "." + schoolId.replaceAll("-", "") + "@login.arbormis.invalid";
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email, password, email_confirm: true,
    user_metadata: { full_name: name, username, student_id: role === "student" ? studentId : "" },
  });
  if (createError || !created.user) {
    console.error("Auth account creation failed:", createError?.message);
    return reply(400, { error: "The account could not be created. Check whether the username is already used." });
  }

  const userId = created.user.id;
  const { error: usernameError } = await admin.from("login_usernames")
    .insert({ username, user_id: userId });
  if (usernameError) {
    await admin.auth.admin.deleteUser(userId);
    console.error("Username mapping insert failed:", usernameError.message);
    return reply(500, { error: "The account could not be linked. No account was kept." });
  }

  const { error: memberError } = await admin.from("school_members")
    .insert({ school_id: schoolId, user_id: userId, role });
  if (memberError) {
    await admin.from("login_usernames").delete().eq("user_id", userId);
    await admin.auth.admin.deleteUser(userId);
    console.error("School membership insert failed:", memberError.message);
    return reply(500, { error: "The account could not be added to the school. No account was kept." });
  }

  return reply(201, {
    user_id: userId, username, name, role,
    student_id: role === "student" ? studentId : null,
    message: "Account created.",
  });
});
