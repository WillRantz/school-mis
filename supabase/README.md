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


## Username login Edge Function

The repository also includes the source for the `username-login` Edge Function at
`functions/username-login/index.ts`. It looks up a username in the private
`login_usernames` table, obtains the associated Auth email using a server-side
secret, and signs in through Supabase Auth. It never reads or stores a plaintext
password in the website database.

### Required function secrets

The function accepts either of the standard/new key variable names:
- `SUPABASE_URL` (provided by Supabase in hosted functions)
- `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_PUBLISHABLE_KEYS`, or `SUPABASE_ANON_KEY`
- `SUPABASE_SECRET_KEY`, `SUPABASE_SECRET_KEYS`, or `SUPABASE_SERVICE_ROLE_KEY`

The secret/service-role key must exist only in Supabase function secrets. Never add
it to this repository, the website, or a message.

### Deploy (only when ready to switch the website to Supabase Auth)

From the repository root, with the Supabase CLI linked to the correct project:

```sh
supabase functions deploy username-login --no-verify-jwt
```

The `--no-verify-jwt` option is required because users are not signed in when they
call the login endpoint. The function itself only returns a session after Supabase
Auth verifies the password. Keep Supabase Auth rate limits enabled.

Do not deploy this as a replacement until the website login integration and
account migration are ready. Existing teacher, student, and parent demo accounts
are not automatically converted into Supabase Auth accounts by this function.


## Phase 2: attendance, learning and notices

After the first migration has been applied and verified, run
`shared-workspace-phase-2.sql` in the SQL Editor. This adds shared attendance,
lessons, assignments, student submissions and school notices with row-level
security. It is also additive and does not change the live website.

The website has not yet been switched to these tables. Do not import real pupil
records until the front-end sync and role-account migration are completed and
tested.
