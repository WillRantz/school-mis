/* Arbor MIS shared-data adapter.
 * Loaded after the Supabase JS client. Supplies authenticated workspace reads and writes.
 * All row access is protected by database RLS policies; privileged Auth operations stay server-side.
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
    if (table !== "mis_assignment_submissions") request = request.eq("school_id", SCHOOL_ID);
    if (query) request = query(request);
    const { data, error } = await request;
    if (error) throw error;
    return data || [];
  }

  function displayRole(role) {
    return ({ admin: "Admin", teacher: "Teacher", staff: "Staff", student: "Student", parent: "Parent" })[String(role || "").toLowerCase()] || "User";
  }

  async function getCurrentUser() {
    const { data: userData, error: userError } = await client.auth.getUser();
    if (userError || !userData.user) return null;
    const authUser = userData.user;
    const { data: membership, error: memberError } = await client
      .from("school_members")
      .select("school_id, role")
      .eq("school_id", SCHOOL_ID)
      .eq("user_id", authUser.id)
      .maybeSingle();
    if (memberError) throw memberError;
    if (!membership) {
      await client.auth.signOut();
      throw new Error("This account is not linked to this school.");
    }

    const emailName = String(authUser.email || "").split("@")[0].split(".")[0];
    const username = String(authUser.user_metadata?.username || emailName || "");
    const account = {
      id: authUser.id,
      username,
      name: String(authUser.user_metadata?.full_name || username || "School user"),
      role: displayRole(membership.role),
      schoolId: membership.school_id,
      studentId: null,
      studentIds: [],
      classIds: []
    };

    if (account.role === "Student") {
      const { data, error } = await client.from("mis_student_users")
        .select("student_id, mis_students(local_student_id)")
        .eq("school_id", SCHOOL_ID).eq("user_id", authUser.id);
      if (error) throw error;
      account.studentId = data?.[0]?.mis_students?.local_student_id || null;
    } else if (account.role === "Parent") {
      const { data, error } = await client.from("mis_parent_students")
        .select("student_id, mis_students(local_student_id)")
        .eq("school_id", SCHOOL_ID).eq("parent_user_id", authUser.id);
      if (error) throw error;
      account.studentIds = (data || []).map((row) => row.mis_students?.local_student_id).filter(Boolean);
      account.studentId = account.studentIds[0] || null;
    } else if (account.role === "Teacher") {
      const { data, error } = await client.from("mis_teacher_classes").select("class_id").eq("school_id", SCHOOL_ID).eq("teacher_user_id", authUser.id);
      if (error) throw error;
      account.classIds = (data || []).map((row) => row.class_id);
    }
    return account;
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
    const account = await getCurrentUser();
    if (!account) throw new Error("Could not verify the signed-in account.");
    account.username = String(data.username || account.username);
    return account;
  }

  async function loadWorkspace() {
    await requireSession();
    const [classes, students, behaviour, attendance, lessons, assignments, events, notices, settings] =
      await Promise.all([
        rows("mis_classes"),
        rows("mis_students"),
        rows("mis_behaviour_entries"),
        rows("mis_attendance"),
        rows("mis_lessons"),
        rows("mis_assignments"),
        rows("mis_school_events"),
        rows("mis_school_notices"),
        rows("mis_school_settings")
      ]);
    const submissions = assignments.length
      ? await rows("mis_assignment_submissions", request => request.in("assignment_id", assignments.map(assignment => assignment.id)))
      : [];

    const classById = new Map(classes.map((item) => [item.id, item]));
    const studentById = new Map(students.map((item) => [item.id, item]));
    const { data: authData } = await client.auth.getUser();
    const currentUserId = authData.user?.id || "";
    const currentUserName = String(authData.user?.user_metadata?.full_name || authData.user?.user_metadata?.name || "You");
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
        id: e.legacy_id || e.id,
        cloudId: e.id,
        studentId: studentById.get(e.student_id)?.local_student_id || "",
        type: e.entry_type,
        points: Number(e.points),
        level: e.level || 1,
        reason: e.reason,
        notes: e.notes || "",
        note: e.notes || "",
        date: e.occurred_on,
        staff: e.staff_name || "",
        status: e.status || "Recorded",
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
        id: l.legacy_id || l.id,
        cloudId: l.id,
        title: l.title,
        subject: l.subject || "",
        className: classById.get(l.class_id)?.name || "",
        teacherUserId: l.teacher_user_id,
        teacher: l.teacher_user_id === currentUserId ? currentUserName : "School staff",
        date: l.lesson_date,
        details: l.details || ""
      })),
      assignments: assignments.map((a) => ({
        id: a.legacy_id || a.id,
        cloudId: a.id,
        title: a.title,
        subject: a.subject || "",
        className: classById.get(a.class_id)?.name || "",
        studentId: studentById.get(a.student_id)?.local_student_id || "",
        dueDate: a.due_date,
        details: a.details || "",
        comment: a.details || "",
        completed: Boolean(a.completed),
        submissions: submissions.filter(submission => submission.assignment_id === a.id).map(submission => ({
          studentCloudId: submission.student_id,
          completed: Boolean(submission.completed),
          response: submission.response || "",
          submittedAt: submission.submitted_at || null
        }))
      })),
      events: events.map((event) => ({
        id: event.legacy_id || event.id,
        cloudId: event.id,
        title: event.title,
        details: event.details || "",
        date: event.event_date,
        time: event.start_time ? String(event.start_time).slice(0,5) : "",
        audience: ({all:"Everyone",staff:"Staff",students:"Students",parents:"Parents"})[event.audience] || "Everyone",
        createdByUserId: event.created_by || "",
        createdBy: event.created_by === currentUserId ? currentUserName : "School staff",
        createdAt: event.created_at ? new Date(event.created_at).toLocaleString() : ""
      })),
      notices: notices.map((notice) => ({
        id: notice.id,
        title: notice.title,
        body: notice.body,
        audience: notice.audience,
        published: notice.published,
        color: notice.color || "",
        expires: notice.expires_on || "",
        createdByUserId: notice.created_by || "",
        createdBy: notice.created_by === currentUserId ? currentUserName : "School staff",
        createdAt: notice.created_at ? new Date(notice.created_at).toLocaleString() : ""
      })),
      settings: Object.fromEntries(settings.map((item) => [item.setting_key, item.setting_value])),
      levels: settings.find((item) => item.setting_key === "points_levels")?.setting_value || [],
      years: settings.find((item) => item.setting_key === "year_groups")?.setting_value || [],
      pointReasons: settings.find((item) => item.setting_key === "point_reasons")?.setting_value || { positive: [], negative: [] }
    };
  }

  async function saveClass(name, yearGroup) {
    await requireSession();
    const { data, error } = await client.from("mis_classes").upsert({
      school_id: SCHOOL_ID,
      name: String(name || "").trim(),
      year_group: yearGroup || null
    }, { onConflict: "school_id,name" }).select().single();
    if (error) throw error;
    return data;
  }

  async function saveStudent(student, cloudClassId) {
    await requireSession();
    const payload = {
      school_id: SCHOOL_ID,
      local_student_id: String(student.id || "").trim(),
      first_name: String(student.first || "").trim(),
      last_name: String(student.last || "").trim(),
      year_group: student.year || null,
      class_id: cloudClassId || null,
      house: student.house || null,
      status: student.status || "Active"
    };
    const { data, error } = await client.from("mis_students")
      .upsert(payload, { onConflict: "school_id,local_student_id" }).select().single();
    if (error) throw error;
    return data;
  }

  async function updateAssignmentCompletion(assignmentId, completed) {
    await requireSession();
    const { data, error } = await client.from("mis_assignments")
      .update({ completed: Boolean(completed) }).eq("school_id", SCHOOL_ID).eq("id", assignmentId).select().single();
    if (error) throw error;
    return data;
  }

  async function addBehaviour(entry, cloudStudentId) {
    await requireSession();
    const { data, error } = await client.from("mis_behaviour_entries").upsert({
      school_id: SCHOOL_ID,
      legacy_id: entry.id == null ? null : String(entry.id),
      student_id: cloudStudentId,
      entry_type: entry.type,
      points: Number(entry.points),
      level: Number(entry.level) || 1,
      reason: entry.reason,
      notes: entry.notes || entry.note || null,
      occurred_on: entry.date || new Date().toISOString().slice(0, 10),
      staff_name: entry.staff || null,
      status: entry.status || "Recorded",
      staff_user_id: null
    }, { onConflict: "school_id,legacy_id" }).select().single();
    if (error) throw error;
    return data;
  }

  async function updateBehaviour(entry) {
    await requireSession();
    if (!entry?.cloudId) throw new Error("This behaviour entry has not been loaded from the shared database.");
    const { data, error } = await client.from("mis_behaviour_entries")
      .update({
        reason: String(entry.reason || "").trim(),
        notes: entry.note || entry.notes || null,
        status: entry.status || "Recorded",
        level: Number(entry.level) || 1,
        points: Number(entry.points)
      }).eq("school_id", SCHOOL_ID).eq("id", entry.cloudId).select().single();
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

  async function saveLesson(lesson, cloudClassId) {
    await requireSession();
    const user = (await client.auth.getUser()).data.user;
    const payload = {
      school_id: SCHOOL_ID,
      legacy_id: lesson.id == null ? null : String(lesson.id),
      class_id: cloudClassId,
      teacher_user_id: user?.id || null,
      title: String(lesson.title || "Lesson").trim(),
      subject: lesson.subject || null,
      lesson_date: lesson.date || new Date().toISOString().slice(0, 10),
      details: lesson.details || null
    };
    const { data, error } = await client.from("mis_lessons")
      .upsert(payload, { onConflict: "school_id,legacy_id" }).select().single();
    if (error) throw error;
    return data;
  }

  async function saveAssignment(assignment, targets) {
    await requireSession();
    const user = (await client.auth.getUser()).data.user;
    const payload = {
      school_id: SCHOOL_ID,
      legacy_id: assignment.id == null ? null : String(assignment.id),
      class_id: targets?.classId || null,
      student_id: targets?.studentId || null,
      created_by: user?.id || null,
      title: String(assignment.title || "Assignment").trim(),
      subject: assignment.subject || null,
      due_date: assignment.dueDate || null,
      details: assignment.details || assignment.comment || null,
      completed: Boolean(assignment.completed)
    };
    if (!payload.class_id && !payload.student_id) {
      throw new Error("Choose a class or student for this assignment.");
    }
    const { data, error } = await client.from("mis_assignments")
      .upsert(payload, { onConflict: "school_id,legacy_id" }).select().single();
    if (error) throw error;
    return data;
  }

  async function saveSubmission(assignmentId, studentId, response, completed) {
    await requireSession();
    const user = (await client.auth.getUser()).data.user;
    const { data: link, error: linkError } = await client.from("mis_student_users")
      .select("student_id").eq("school_id", SCHOOL_ID).eq("user_id", user.id).eq("student_id", studentId).maybeSingle();
    if (linkError || !link) throw new Error("This student account is not linked to the selected student.");
    const { data, error } = await client.from("mis_assignment_submissions").upsert({
      assignment_id: assignmentId,
      student_id: studentId,
      response: response || null,
      completed: Boolean(completed),
      submitted_at: new Date().toISOString()
    }, { onConflict: "assignment_id,student_id" }).select().single();
    if (error) throw error;
    return data;
  }

  async function createEvent(event) {
    const user = await requireSession();
    const audience = ({Everyone:"all",Staff:"staff",Students:"students",Parents:"parents"})[event?.audience] || "all";
    const { data, error } = await client.from("mis_school_events").insert({
      school_id: SCHOOL_ID,
      created_by: user.id,
      title: String(event?.title || "").trim(),
      details: event?.details || null,
      event_date: event?.date,
      start_time: event?.time || null,
      audience,
      published: true
    }).select().single();
    if (error) throw error;
    return data;
  }

  async function deleteEvent(id) {
    await requireSession();
    const { error } = await client.from("mis_school_events").delete().eq("school_id", SCHOOL_ID).eq("id", id);
    if (error) throw error;
  }

  async function createNotice(notice) {
    await requireSession();
    const user = (await client.auth.getUser()).data.user;
    const { data, error } = await client.from("mis_school_notices").insert({
      school_id: SCHOOL_ID,
      created_by: user.id,
      title: String(notice?.title || "").trim(),
      body: String(notice?.body || "").trim(),
      audience: ["all", "staff", "students", "parents"].includes(notice?.audience) ? notice.audience : "all",
      published: notice?.published !== false,
      expires_on: notice?.expires || null,
      color: notice?.color || null
    }).select().single();
    if (error) throw error;
    return data;
  }

  async function deleteNotice(id) {
    await requireSession();
    const { error } = await client.from("mis_school_notices").delete().eq("school_id", SCHOOL_ID).eq("id", id);
    if (error) throw error;
  }

  async function listAccounts() {
    await requireSession();
    const { data, error } = await client.functions.invoke("admin-list-accounts", {
      body: { school_id: SCHOOL_ID }
    });
    if (error || !Array.isArray(data?.accounts)) {
      throw new Error(data?.error || error?.message || "School accounts could not be loaded.");
    }
    return data.accounts;
  }

  async function resetAccountPassword(username, password) {
    await requireSession();
    const { data, error } = await client.functions.invoke("admin-reset-account", {
      body: { school_id: SCHOOL_ID, username: String(username || "").trim(), password: String(password || "") }
    });
    if (error || !data?.message) throw new Error(data?.error || error?.message || "Password could not be reset.");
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

  async function migrateLocalData() {
    await requireSession();
    const user = (await client.auth.getUser()).data.user;
    if (!user) throw new Error("Please sign in again.");

    const { data: membership, error: membershipError } = await client
      .from("school_members").select("role")
      .eq("school_id", SCHOOL_ID).eq("user_id", user.id).maybeSingle();
    if (membershipError || String(membership?.role || "").toLowerCase() !== "admin") {
      throw new Error("Only a school administrator can migrate the browser's saved data.");
    }

    const rawText = localStorage.getItem("schoolMISPrototype");
    if (!rawText) throw new Error("No saved MIS data was found in this browser.");
    let raw;
    try { raw = JSON.parse(rawText); }
    catch { throw new Error("The saved browser data could not be read."); }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("The saved browser data has an unexpected format.");
    }

    const localStudents = Array.isArray(raw.students) ? raw.students : [];
    const localClasses = Array.isArray(raw.classes) ? raw.classes : [];
    const localEntries = Array.isArray(raw.entries) ? raw.entries : [];
    const localAttendance = Array.isArray(raw.attendance) ? raw.attendance : [];
    const localLessons = Array.isArray(raw.lessons) ? raw.lessons : [];
    const localAssignments = Array.isArray(raw.assignments) ? raw.assignments : [];
    const localEvents = Array.isArray(raw.schoolEvents) ? raw.schoolEvents : [];
    const studentKeys = localStudents.map((student) => String(student?.id ?? "")).filter(Boolean);
    if (new Set(studentKeys).size !== studentKeys.length) {
      throw new Error("The browser data contains duplicate student IDs. Resolve those before migrating.");
    }
    const localStudentKeySet = new Set(studentKeys);
    const skipped = {
      behaviourWithoutStudent: localEntries.filter((entry) => !localStudentKeySet.has(String(entry.studentId))).length,
      attendanceWithoutStudent: localAttendance.filter((record) => !localStudentKeySet.has(String(record.studentId))).length,
      lessonsWithoutClass: localLessons.filter((lesson) => !String(lesson.className || "").trim()).length,
      assignmentsWithoutTarget: localAssignments.filter((assignment) =>
        !(assignment.studentId && localStudentKeySet.has(String(assignment.studentId))) &&
        !String(assignment.className || "").trim()
      ).length,
      eventsWithoutDateOrTitle: localEvents.filter(event => !String(event?.title || "").trim() || !String(event?.date || "").trim()).length
    };
    const classNames = [...new Set([
      ...localClasses,
      ...localStudents.map((student) => student.className).filter(Boolean),
      ...localLessons.map((lesson) => lesson.className).filter(Boolean),
      ...localAssignments.map((assignment) => assignment.className).filter(Boolean)
    ].map((name) => String(name).trim()).filter(Boolean))];

    if (classNames.length) {
      const classRows = classNames.map((name) => ({
        school_id: SCHOOL_ID,
        name,
        year_group: localStudents.find((student) => student.className === name)?.year || null
      }));
      const { error } = await client.from("mis_classes")
        .upsert(classRows, { onConflict: "school_id,name" });
      if (error) throw new Error("Could not migrate classes: " + error.message);
    }

    const cloudClasses = await rows("mis_classes");
    const classIdByName = new Map(cloudClasses.map((item) => [item.name, item.id]));
    const studentRows = localStudents.filter((student) => student?.id).map((student) => ({
      school_id: SCHOOL_ID,
      local_student_id: String(student.id),
      first_name: String(student.first || "Unknown"),
      last_name: String(student.last || "Student"),
      year_group: student.year || null,
      class_id: classIdByName.get(String(student.className || "")) || null,
      house: student.house || null,
      status: ["Active", "Suspended", "Expelled", "Archived"].includes(student.status) ? student.status : "Active"
    }));

    if (studentRows.length) {
      const { error } = await client.from("mis_students")
        .upsert(studentRows, { onConflict: "school_id,local_student_id" });
      if (error) throw new Error("Could not migrate students: " + error.message);
    }

    const cloudStudents = await rows("mis_students");
    const studentIdByLocalId = new Map(cloudStudents.map((item) => [item.local_student_id, item.id]));
    const behaviourRows = localEntries.filter((entry) => studentIdByLocalId.has(String(entry.studentId))).map((entry, index) => ({
      school_id: SCHOOL_ID,
      legacy_id: String(entry.id ?? ("legacy-entry-" + index)),
      student_id: studentIdByLocalId.get(String(entry.studentId)),
      entry_type: entry.type === "negative" ? "negative" : "positive",
      points: Number.isFinite(Number(entry.points)) ? Number(entry.points) : 0,
      level: Number(entry.level) || 1,
      reason: String(entry.reason || "Legacy entry"),
      notes: entry.note || entry.notes || null,
      occurred_on: entry.date || new Date().toISOString().slice(0, 10),
      staff_name: entry.staff || null,
      status: entry.status || "Recorded",
      staff_user_id: null
    }));

    if (behaviourRows.length) {
      const { error } = await client.from("mis_behaviour_entries")
        .upsert(behaviourRows, { onConflict: "school_id,legacy_id" });
      if (error) throw new Error("Could not migrate behaviour records: " + error.message);
    }

    const attendanceRows = localAttendance.filter((record) =>
      studentIdByLocalId.has(String(record.studentId)) &&
      ["Present", "Absent", "Late", "Authorised absence", "Unauthorised absence"].includes(record.status)
    ).map((record) => ({
      school_id: SCHOOL_ID,
      student_id: studentIdByLocalId.get(String(record.studentId)),
      attendance_date: record.date || new Date().toISOString().slice(0, 10),
      session: record.session || "Day",
      status: record.status,
      note: record.comment || record.note || null,
      minutes_late: record.minutesLate == null ? null : Math.max(0, Number(record.minutesLate) || 0),
      marked_by: null
    }));

    if (attendanceRows.length) {
      const { error } = await client.from("mis_attendance")
        .upsert(attendanceRows, { onConflict: "student_id,attendance_date,session" });
      if (error) throw new Error("Could not migrate attendance: " + error.message);
    }

    const lessonRows = localLessons.filter((lesson) => classIdByName.has(String(lesson.className || ""))).map((lesson, index) => ({
      school_id: SCHOOL_ID,
      legacy_id: String(lesson.id ?? ("legacy-lesson-" + index)),
      class_id: classIdByName.get(String(lesson.className)),
      teacher_user_id: null,
      title: String(lesson.title || "Lesson"),
      subject: lesson.subject || null,
      lesson_date: lesson.date || new Date().toISOString().slice(0, 10),
      details: lesson.details || null
    }));

    if (lessonRows.length) {
      const { error } = await client.from("mis_lessons")
        .upsert(lessonRows, { onConflict: "school_id,legacy_id" });
      if (error) throw new Error("Could not migrate lessons: " + error.message);
    }

    const assignmentRows = localAssignments.map((assignment, index) => {
      const linkedStudent = assignment.studentId
        ? studentIdByLocalId.get(String(assignment.studentId))
        : null;
      const linkedClass = !linkedStudent && assignment.className
        ? classIdByName.get(String(assignment.className))
        : null;
      if (!linkedStudent && !linkedClass) return null;
      return {
        school_id: SCHOOL_ID,
        legacy_id: String(assignment.id ?? ("legacy-assignment-" + index)),
        class_id: linkedClass || null,
        student_id: linkedStudent || null,
        created_by: null,
        title: String(assignment.title || "Assignment"),
        subject: assignment.subject || null,
        due_date: assignment.dueDate || null,
        details: assignment.comment || assignment.details || null,
        completed: Boolean(assignment.completed)
      };
    }).filter(Boolean);

    if (assignmentRows.length) {
      const { error } = await client.from("mis_assignments")
        .upsert(assignmentRows, { onConflict: "school_id,legacy_id" });
      if (error) throw new Error("Could not migrate assignments: " + error.message);
    }

    const eventRows = localEvents.filter(event => String(event?.title || "").trim() && String(event?.date || "").trim()).map((event, index) => ({
      school_id: SCHOOL_ID,
      legacy_id: String(event.id ?? ("legacy-event-" + index)),
      created_by: user.id,
      title: String(event.title).trim(),
      details: event.details || null,
      event_date: event.date,
      start_time: event.time || null,
      audience: ({Everyone:"all",Staff:"staff",Students:"students",Parents:"parents"})[event.audience] || "all",
      published: true
    }));
    if (eventRows.length) {
      const { error } = await client.from("mis_school_events")
        .upsert(eventRows, { onConflict: "school_id,legacy_id" });
      if (error) throw new Error("Could not migrate calendar events: " + error.message);
    }

    let pointReasons = { positive: [], negative: [] };
    try {
      const savedReasons = localStorage.getItem("schoolMISPointReasons");
      if (savedReasons) {
        const parsedReasons = JSON.parse(savedReasons);
        if (parsedReasons && typeof parsedReasons === "object") {
          pointReasons = {
            positive: Array.isArray(parsedReasons.positive) ? parsedReasons.positive : [],
            negative: Array.isArray(parsedReasons.negative) ? parsedReasons.negative : []
          };
        }
      }
    } catch (_) {
      throw new Error("The saved point-reason settings could not be read. No settings were migrated.");
    }
    const { error: settingsError } = await client.from("mis_school_settings").upsert([
      { school_id: SCHOOL_ID, setting_key: "points_levels", setting_value: raw.levels || [], updated_by: user.id },
      { school_id: SCHOOL_ID, setting_key: "year_groups", setting_value: raw.years || [], updated_by: user.id },
      { school_id: SCHOOL_ID, setting_key: "point_reasons", setting_value: pointReasons, updated_by: user.id }
    ], { onConflict: "school_id,setting_key" });
    if (settingsError) throw new Error("Could not migrate school settings: " + settingsError.message);

    return {
      classes: classNames.length,
      students: studentRows.length,
      behaviour: behaviourRows.length,
      attendance: attendanceRows.length,
      lessons: lessonRows.length,
      assignments: assignmentRows.length,
      events: eventRows.length,
      skipped,
      note: "Local account records and passwords were not migrated."
    };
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
    const localStudentIds = Array.isArray(details?.studentIds) ? details.studentIds.map(String) : [];
    if (localStudentIds.length) {
      const { data: students, error } = await client.from("mis_students")
        .select("id,local_student_id").eq("school_id", SCHOOL_ID).in("local_student_id", localStudentIds);
      if (error || !students || students.length !== new Set(localStudentIds).size) {
        throw new Error("One or more selected students have not been migrated to the shared school database yet.");
      }
      payload.student_ids = students.map((student) => student.id);
    }
    const classNames = Array.isArray(details?.classNames) ? details.classNames.map(String) : [];
    const suppliedClassIds = Array.isArray(details?.classIds) ? details.classIds.map(String) : [];
    if (classNames.length) {
      const { data: classes, error } = await client.from("mis_classes")
        .select("id,name").eq("school_id", SCHOOL_ID).in("name", classNames);
      if (error || !classes || classes.length !== new Set(classNames).size) {
        throw new Error("One or more selected classes have not been migrated to the shared school database yet.");
      }
      payload.class_ids = classes.map((item) => item.id);
    } else if (suppliedClassIds.length) {
      payload.class_ids = suppliedClassIds;
    }

    const { data, error } = await client.functions.invoke("admin-create-account", { body: payload });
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
    getCurrentUser,
    signOut,
    loadWorkspace,
    saveClass,
    saveStudent,
    updateAssignmentCompletion,
    addBehaviour,
    updateBehaviour,
    saveAttendance,
    saveLesson,
    saveAssignment,
    saveSubmission,
    createEvent,
    deleteEvent,
    createNotice,
    deleteNotice,
    resetAccountPassword,
    listAccounts,
    saveSettings,
    migrateLocalData,
    createAccount
  });
})();
