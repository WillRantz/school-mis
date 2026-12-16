/* Arbor MIS shared-data adapter.
 * Loaded after the Supabase JS client. Not wired into the live login flow yet.
 * All row access is protected by the database RLS policies.
 */
(function () {
  "use strict";

  const client = window.supabaseClient;
  if (!client) {
    console.error("Arbor MIS cloud adapter: Supabase client was not initialised.");
    return;
  }

  const SCHOOL_ID = "1c78dfe0-364a-4422-9614-91646f873035";

  async function requireSession() {
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    if (!data.session) throw new Error("Please sign in again.");
    return data.session;
  }

  async function rows(table, query) {
    let request = client.from(table).select("*");
    if (query) request = query(request);
    const { data, error } = await request;
    if (error) throw error;
    return data || [];
  }

  async function signIn(username, password) {
    const { data, error } = await client.functions.invoke("username-login", {
      body: { username: String(username || "").trim(), password: String(password || "") }
    });
    if (error || !data?.access_token || !data?.refresh_token) {
      throw new Error(data?.error || error?.message || "Incorrect username or password.");
    }
    const { error: sessionError } = await client.auth.setSession({
      access_token: data.access_token,
      refresh_token: data.refresh_token
    });
    if (sessionError) throw sessionError;

    const { data: userData, error: userError } = await client.auth.getUser();
    if (userError || !userData.user) throw new Error("Could not verify the signed-in account.");

    const { data: membership, error: memberError } = await client
      .from("school_members")
      .select("school_id, role")
      .eq("school_id", SCHOOL_ID)
      .eq("user_id", userData.user.id)
      .maybeSingle();
    if (memberError || !membership) {
      await client.auth.signOut();
      throw new Error("This account is not linked to this school.");
    }

    // The private username mapping table is never queried from the browser.
    const metadataName = userData.user.user_metadata?.full_name || "";
    return {
      id: userData.user.id,
      username: String(data.username || ""),
      name: metadataName,
      role: ({ admin: "Admin", teacher: "Teacher", staff: "Staff", student: "Student", parent: "Parent" })[String(membership.role).toLowerCase()] || "User",
      schoolId: membership.school_id
    };
  }

  async function loadWorkspace() {
    await requireSession();
    const [classes, students, behaviour, attendance, lessons, assignments, notices, settings] =
      await Promise.all([
        rows("mis_classes"),
        rows("mis_students"),
        rows("mis_behaviour_entries"),
        rows("mis_attendance"),
        rows("mis_lessons"),
        rows("mis_assignments"),
        rows("mis_school_notices"),
        rows("mis_school_settings")
      ]);

    const classById = new Map(classes.map((item) => [item.id, item]));
    const studentById = new Map(students.map((item) => [item.id, item]));
    return {
      classes: classes.map((c) => ({ id: c.id, name: c.name, year: c.year_group || "" })),
      students: students.map((s) => ({
        id: s.local_student_id,
        cloudId: s.id,
        first: s.first_name,
        last: s.last_name,
        year: s.year_group || "",
        className: classById.get(s.class_id)?.name || "",
        house: s.house || "",
        status: s.status
      })),
      entries: behaviour.map((e) => ({
        id: e.id,
        studentId: studentById.get(e.student_id)?.local_student_id || "",
        type: e.entry_type,
        points: Number(e.points),
        reason: e.reason,
        notes: e.notes || "",
        date: e.occurred_on,
        staffUserId: e.staff_user_id
      })),
      attendance: attendance.map((a) => ({
        id: a.id,
        studentId: studentById.get(a.student_id)?.local_student_id || "",
        date: a.attendance_date,
        session: a.session,
        status: a.status,
        comment: a.note || "",
        minutesLate: a.minutes_late ?? null
      })),
      lessons: lessons.map((l) => ({
        id: l.id,
        title: l.title,
        subject: l.subject || "",
        className: classById.get(l.class_id)?.name || "",
        teacherUserId: l.teacher_user_id,
        date: l.lesson_date,
        details: l.details || ""
      })),
      assignments: assignments.map((a) => ({
        id: a.id,
        title: a.title,
        subject: a.subject || "",
        className: classById.get(a.class_id)?.name || "",
        studentId: studentById.get(a.student_id)?.local_student_id || "",
        dueDate: a.due_date,
        details: a.details || ""
      })),
      notices,
      settings: Object.fromEntries(settings.map((item) => [item.setting_key, item.setting_value]))
    };
  }

  async function addBehaviour(entry, cloudStudentId) {
    await requireSession();
    const { data, error } = await client.from("mis_behaviour_entries").upsert({
      school_id: SCHOOL_ID,
      legacy_id: entry.id == null ? null : String(entry.id),
      student_id: cloudStudentId,
      entry_type: entry.type,
      points: Number(entry.points),
      reason: entry.reason,
      notes: entry.notes || entry.note || null,
      occurred_on: entry.date || new Date().toISOString().slice(0, 10),
      staff_user_id: (await client.auth.getUser()).data.user?.id || null
    }, { onConflict: "school_id,legacy_id" }).select().single();
    if (error) throw error;
    return data;
  }

  async function saveAttendance(record, cloudStudentId) {
    await requireSession();
    const { data, error } = await client.from("mis_attendance").upsert({
      school_id: SCHOOL_ID,
      student_id: cloudStudentId,
      attendance_date: record.date || new Date().toISOString().slice(0, 10),
      session: record.session || "Day",
      status: record.status,
      note: record.comment || null,
      minutes_late: record.minutesLate ?? null,
      marked_by: (await client.auth.getUser()).data.user?.id || null
    }, { onConflict: "student_id,attendance_date,session" }).select().single();
    if (error) throw error;
    return data;
  }

  async function saveSettings(values) {
    await requireSession();
    const user = (await client.auth.getUser()).data.user;
    const records = Object.entries(values || {}).map(([setting_key, setting_value]) => ({
      school_id: SCHOOL_ID,
      setting_key,
      setting_value,
      updated_by: user?.id || null,
      updated_at: new Date().toISOString()
    }));
    if (!records.length) return [];
    const { data, error } = await client.from("mis_school_settings")
      .upsert(records, { onConflict: "school_id,setting_key" }).select();
    if (error) throw error;
    return data || [];
  }

  async function createAccount(details) {
    await requireSession();
    const payload = {
      school_id: SCHOOL_ID,
      name: String(details?.name || "").trim(),
      username: String(details?.username || "").trim(),
      password: String(details?.password || ""),
      role: String(details?.role || "").toLowerCase()
    };
    if (Array.isArray(details?.studentIds)) payload.student_ids = details.studentIds;
    if (Array.isArray(details?.classIds)) payload.class_ids = details.classIds;

    const { data, error } = await client.functions.invoke("admin-create-account", {
      body: payload
    });
    if (error || !data?.user_id) {
      throw new Error(data?.error || error?.message || "Account could not be created.");
    }
    return data;
  }

  async function signOut() {
    const { error } = await client.auth.signOut();
    if (error) throw error;
  }

  window.ArbormisCloud = Object.freeze({
    schoolId: SCHOOL_ID,
    signIn,
    signOut,
    loadWorkspace,
    addBehaviour,
    saveAttendance,
    saveSettings,
    createAccount
  });
})();
