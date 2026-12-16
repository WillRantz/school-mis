# Supabase shared-data foundation

This folder contains the first additive database migration for the Arbor MIS.

## Important
- This does not change the live GitHub Pages website.
- Do not put a Supabase secret/service-role key in `index.html` or share it in chat.
- The existing browser-based login and localStorage data are not replaced by this migration.
- Apply this SQL only after confirming the existing `schools` and `school_members` tables have the columns used below: `schools.id`, and `school_members.school_id`, `school_members.user_id`, `school_members.role`.
- The current school member role for the owner must be exactly `admin` (case-insensitive).

## Apply
1. Open the Supabase project.
2. Open SQL Editor and create a new query.
3. Paste the contents of `shared-data-foundation.sql`.
4. Run it.
5. If it reports an error, stop and send the exact error text. Do not repeatedly rerun modified SQL.
6. Once it succeeds, run `verify-shared-data-foundation.sql` and check that all six tables show `rls_enabled = true`.

## Tables created
- `mis_classes`
- `mis_students`
- `mis_teacher_classes`
- `mis_student_users`
- `mis_parent_students`
- `mis_behaviour_entries`

RLS grants school members class visibility, restricts students and behaviour entries to admins, assigned teachers, linked students, or linked parents, and reserves relationship changes for admins.

This is a foundation, not a complete sync release. Attendance, lessons, assignments, notices, settings, migration/import, account provisioning, and frontend integration still need separate work and testing.
