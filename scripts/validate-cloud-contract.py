from pathlib import Path
import re

root = Path(__file__).resolve().parents[1]
adapter = (root / "supabase/mis-data-client.js").read_text(encoding="utf-8")
foundation = (root / "supabase/shared-data-foundation.sql").read_text(encoding="utf-8")
phase2 = (root / "supabase/shared-workspace-phase-2.sql").read_text(encoding="utf-8")
username_setup = (root / "supabase/username-login-setup.sql").read_text(encoding="utf-8")
schema = foundation + "\n" + phase2

required_columns = {
    "mis_classes": {"id", "school_id", "name", "year_group"},
    "mis_students": {"id", "school_id", "local_student_id", "first_name", "last_name", "year_group", "class_id", "house", "status"},
    "mis_teacher_classes": {"school_id", "teacher_user_id", "class_id"},
    "mis_student_users": {"school_id", "student_id", "user_id"},
    "mis_parent_students": {"school_id", "parent_user_id", "student_id", "relationship"},
    "mis_behaviour_entries": {"id", "school_id", "student_id", "staff_user_id", "entry_type", "points", "reason", "notes", "occurred_on", "legacy_id", "level", "staff_name", "status"},
    "mis_attendance": {"id", "school_id", "student_id", "marked_by", "attendance_date", "session", "status", "note", "minutes_late"},
    "mis_lessons": {"id", "school_id", "class_id", "teacher_user_id", "title", "subject", "lesson_date", "details", "legacy_id"},
    "mis_assignments": {"id", "school_id", "class_id", "student_id", "created_by", "title", "subject", "due_date", "details", "completed", "legacy_id"},
    "mis_assignment_submissions": {"id", "assignment_id", "student_id", "submitted_at", "response", "completed"},
    "mis_school_events": {"id", "school_id", "created_by", "title", "details", "event_date", "start_time", "audience", "published", "created_at", "legacy_id"},
    "mis_school_notices": {"id", "school_id", "created_by", "title", "body", "audience", "published", "created_at", "expires_on", "color"},
    "mis_school_settings": {"school_id", "setting_key", "setting_value", "updated_by", "updated_at"},
}

adapter_tables = set(re.findall(r'\.from\(["\'](mis_[a-z_]+)["\']\)', adapter))
for table, columns in required_columns.items():
    if table not in adapter_tables:
        raise SystemExit(f"Adapter/schema contract failed: {table} is not accessed by the adapter.")
    create = re.search(
        rf"create table if not exists public\.{table}\s*\((.*?)\n\);",
        schema, re.I | re.S
    )
    if not create:
        raise SystemExit(f"Schema contract failed: missing CREATE TABLE for {table}.")
    scoped = create.group(1)
    for alter in re.finditer(rf"alter table public\.{table}\b(.*?);", schema, re.I | re.S):
        scoped += "\n" + alter.group(1)
    for column in columns:
        if not re.search(rf"\b{column}\b", scoped, re.I):
            raise SystemExit(f"Schema contract failed: {table}.{column} is missing.")
    if not re.search(rf"alter table public\.{table} enable row level security", schema, re.I):
        raise SystemExit(f"Security contract failed: RLS is not enabled on {table}.")
    if not re.search(rf"create policy [^;]+ on public\.{table}\b", schema, re.I):
        raise SystemExit(f"Security contract failed: no RLS policy is defined for {table}.")
    print(f"Adapter/schema/RLS contract OK: {table}")

if "login_usernames" in adapter:
    raise SystemExit("Security contract failed: browser adapter references login_usernames.")
for forbidden in ("SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "sb_secret_", "service_role"):
    if forbidden.lower() in adapter.lower():
        raise SystemExit(f"Security contract failed: privileged secret marker found in adapter: {forbidden}.")
if not re.search(r"alter table public\.login_usernames enable row level security", username_setup, re.I):
    raise SystemExit("Security contract failed: login_usernames does not have RLS enabled.")
if not re.search(r"revoke all on table public\.login_usernames from public, anon, authenticated", username_setup, re.I):
    raise SystemExit("Security contract failed: browser roles are not denied login_usernames access.")
if not re.search(r"grant all on table public\.login_usernames to service_role", username_setup, re.I):
    raise SystemExit("Security contract failed: service_role mapping access is not explicitly granted.")
print("Private username mapping security contract OK")

for name in ("admin-create-account", "admin-list-accounts", "admin-reset-account"):
    source = (root / f"supabase/functions/{name}/index.ts").read_text(encoding="utf-8")
    if not re.search(r"auth\.getUser\((?:bearer|token)\)", source):
        raise SystemExit(f"Security contract failed: {name} does not verify the caller token.")
    if not re.search(r'lower\(.*?role.*?\).*?admin|toLowerCase\(\).*?admin', source, re.I | re.S):
        raise SystemExit(f"Security contract failed: {name} does not check the administrator role.")
    print(f"Administrator endpoint security contract OK: {name}")

# Login and session-restoration contract: keep the browser on Supabase Auth.
index_html = (root / "index.html").read_text(encoding="utf-8")
if '<script src="./supabase/mis-data-client.js"></script>' not in index_html:
    raise SystemExit("Login contract failed: shared-data adapter is not loaded.")
if not re.search(r'functions\.invoke\(["\']username-login["\']', index_html):
    raise SystemExit("Login contract failed: username login does not call the server endpoint.")
if not re.search(r'auth\.setSession\(', index_html):
    raise SystemExit("Login contract failed: returned Supabase session is not installed.")
if not re.search(r'auth\.getSession\(', index_html):
    raise SystemExit("Login contract failed: persisted Supabase sessions are not restored.")
if not re.search(r'await\s+loadCloudWorkspace\(\)', index_html):
    raise SystemExit("Login contract failed: workspace is not loaded before displaying a signed-in app.")
if not re.search(r'auth\.signOut\(', index_html):
    raise SystemExit("Login contract failed: sign-out does not terminate the Supabase session.")
for role in ("admin", "teacher", "student", "parent"):
    if not re.search(rf"{role}:\s*['\"]{role.title()}['\"]", adapter, re.I):
        raise SystemExit(f"Role contract failed: {role} role is not mapped in the shared adapter.")
print("Supabase login, session restoration, sign-out and role contract OK")

# Relationship and least-privilege contracts for role-scoped student data.
for table in ("mis_teacher_classes", "mis_student_users", "mis_parent_students"):
    if not re.search(rf"alter table public\.{table} enable row level security", foundation, re.I):
        raise SystemExit(f"Relationship security contract failed: RLS is not enabled on {table}.")
    if not re.search(rf"create policy [^;]+ on public\.{table}\b", foundation, re.I):
        raise SystemExit(f"Relationship security contract failed: no policy exists on {table}.")
view_student = re.search(
    r"create or replace function public\.mis_can_view_student\(.*?\n\$\$;",
    foundation, re.I | re.S
)
if not view_student:
    raise SystemExit("Relationship security contract failed: mis_can_view_student is missing.")
for role in ("student", "parent", "teacher"):
    if not re.search(rf"lower\(sm\.role\)\s*=\s*'{role}'", view_student.group(0), re.I):
        raise SystemExit(f"Relationship security contract failed: student visibility lacks the {role} role check.")
create_account = (root / "supabase/functions/admin-create-account/index.ts").read_text(encoding="utf-8")
if not re.search(r'\["teacher",\s*"student",\s*"parent"\]', create_account, re.I):
    raise SystemExit("Account provisioning contract failed: only teacher, student and parent roles should be provisionable.")
if re.search(r'role\s*===?\s*["\']admin["\']', create_account, re.I):
    raise SystemExit("Account provisioning contract failed: admin self-provisioning must remain disabled.")
print("Student relationship RLS and restricted account-provisioning contracts OK")
