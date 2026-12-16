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

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publicKey = Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ??
    Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? Deno.env.get("SUPABASE_ANON_KEY");
  const secretKey = Deno.env.get("SUPABASE_SECRET_KEY") ??
    Deno.env.get("SUPABASE_SECRET_KEYS") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !publicKey || !secretKey) {
    return reply(500, { error: "Account service is not configured." });
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  const bearer = authHeader.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!bearer) return reply(401, { error: "Sign in as an administrator first." });

  const admin = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const authClient = createClient(supabaseUrl, publicKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: callerData, error: callerError } = await authClient.auth.getUser(bearer);
  const caller = callerData.user;
  if (callerError || !caller) return reply(401, { error: "Your session has expired. Sign in again." });

  let input: Record<string, unknown>;
  try { input = await req.json(); }
  catch { return reply(400, { error: "Invalid account details." }); }

  const schoolId = typeof input.school_id === "string" ? input.school_id : "";
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const username = typeof input.username === "string" ? input.username.trim().toLowerCase() : "";
  const password = typeof input.password === "string" ? input.password : "";
  const role = typeof input.role === "string" ? input.role.trim().toLowerCase() : "";
  const requestedStudentIds = Array.isArray(input.student_ids)
    ? input.student_ids.filter((x): x is string => typeof x === "string" && x.length > 0)
    : (typeof input.student_id === "string" && input.student_id ? [input.student_id] : []);
  const studentIds = [...new Set(requestedStudentIds)];
  const studentId = role === "student" ? (studentIds[0] ?? null) : null;
  const classIds = Array.isArray(input.class_ids) ? [...new Set(input.class_ids.filter((x): x is string => typeof x === "string"))] : [];

  if (!schoolId || !name || name.length > 120 || !/^[a-z0-9._-]{3,40}$/.test(username) ||
      password.length < 10 || password.length > 128 ||
      !["teacher", "student", "parent"].includes(role)) {
    return reply(400, { error: "Check the name, username, password and account role. Passwords must be at least 10 characters." });
  }
  if ((role === "student" || role === "parent") && studentIds.length === 0) {
    return reply(400, { error: "Select at least one student record to link to this account." });
  }
  if (role === "student" && studentIds.length !== 1) {
    return reply(400, { error: "A student account must be linked to exactly one student record." });
  }
  if (role === "teacher" && classIds.length === 0) {
    return reply(400, { error: "Select at least one class for this teacher." });
  }

  const { data: membership, error: membershipError } = await admin
    .from("school_members").select("role")
    .eq("school_id", schoolId).eq("user_id", caller.id).maybeSingle();
  if (membershipError || !membership || String(membership.role).toLowerCase() !== "admin") {
    return reply(403, { error: "Only a school administrator can create accounts." });
  }

  if (studentIds.length) {
    const { data: students, error } = await admin.from("mis_students")
      .select("id").eq("school_id", schoolId).in("id", studentIds);
    if (error || !students || students.length !== studentIds.length) {
      return reply(400, { error: "One or more selected students are not in this school." });
    }
  }
  if (classIds.length) {
    const { data: classes, error } = await admin.from("mis_classes")
      .select("id").eq("school_id", schoolId).in("id", classIds);
    if (error || !classes || classes.length !== new Set(classIds).size) {
      return reply(400, { error: "One or more selected classes are not in this school." });
    }
  }

  const { data: existing } = await admin.from("login_usernames")
    .select("user_id").eq("username", username).maybeSingle();
  if (existing) return reply(409, { error: "That username is already in use." });

  const email = username + "." + schoolId.replaceAll("-", "") + "@login.arbormis.invalid";
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { full_name: name, username },
  });
  if (createError || !created.user) {
    console.error("Auth account creation failed:", createError?.message);
    return reply(400, { error: "The account could not be created. Check whether the username is already used." });
  }

  const userId = created.user.id;
  const cleanup = async () => { await admin.auth.admin.deleteUser(userId); };
  const { error: usernameError } = await admin.from("login_usernames")
    .insert({ username, user_id: userId });
  if (usernameError) {
    await cleanup();
    console.error("Username mapping insert failed:", usernameError.message);
    return reply(500, { error: "The account could not be linked. No account was kept." });
  }

  const { error: memberError } = await admin.from("school_members")
    .insert({ school_id: schoolId, user_id: userId, role });
  if (memberError) {
    await cleanup();
    console.error("School membership insert failed:", memberError.message);
    return reply(500, { error: "The account could not be added to the school. No account was kept." });
  }

  if (role === "student" && studentId) {
    const { error } = await admin.from("mis_student_users")
      .insert({ school_id: schoolId, student_id: studentId, user_id: userId });
    if (error) {
      await admin.from("school_members").delete().eq("school_id", schoolId).eq("user_id", userId);
      await cleanup();
      console.error("Student link insert failed:", error.message);
      return reply(500, { error: "The student link could not be created. No account was kept." });
    }
  }
  if (role === "parent") {
    const rows = studentIds.map((linkedStudentId) => ({
      school_id: schoolId, student_id: linkedStudentId, parent_user_id: userId,
    }));
    const { error } = await admin.from("mis_parent_students").insert(rows);
    if (error) {
      await admin.from("school_members").delete().eq("school_id", schoolId).eq("user_id", userId);
      await cleanup();
      console.error("Parent link insert failed:", error.message);
      return reply(500, { error: "The parent links could not be created. No account was kept." });
    }
  }
  if (role === "teacher") {
    const rows = classIds.map((class_id) => ({ school_id: schoolId, teacher_user_id: userId, class_id }));
    const { error } = await admin.from("mis_teacher_classes").insert(rows);
    if (error) {
      await admin.from("school_members").delete().eq("school_id", schoolId).eq("user_id", userId);
      await cleanup();
      console.error("Teacher class link insert failed:", error.message);
      return reply(500, { error: "The teacher's class links could not be created. No account was kept." });
    }
  }

  return reply(201, { user_id: userId, username, name, role, linked_students: studentIds, message: "Account created." });
});
