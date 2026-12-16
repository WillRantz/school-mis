# Supabase shared-data foundation

This folder contains the first additive database migration for the Arbor MIS.

## Important
- This does not change the live GitHub Pages website.
- Do not put a Supabase secret/service-role key in `index.html` or share it in chat.
- The SQL migrations do not change the website. The development branch now uses Supabase Auth and shared tables for selected workflows; the original browser data must still be imported separately.
- Apply this SQL only after confirming the existing `schools` and `school_members` tables have the columns used below: `schools.id`, and `school_members.school_id`, `school_members.user_id`, `school_members.role`.
- The current school member role for the owner must be exactly `admin` (case-insensitive).

## Apply
1. Open the Supabase project.
2. Open SQL Editor and create a new query.
3. Paste the contents of `shared-data-foundation.sql`.
4. Run it.
5. If it reports an error, stop and send the exact error text. Do not repeatedly rerun modified SQL.
6. Once it succeeds, run `verify-shared-data-foundation.sql` and check that all six tables show `rls_enabled = true`.
7. Run `shared-workspace-phase-2.sql`, then `verify-shared-workspace-phase-2.sql`.
8. Run `username-login-setup.sql` to create the private username mapping table. Link the existing admin using the commented INSERT in that file, replacing the placeholder with the admin's Auth user UUID.
9. Run `verify-username-login-setup.sql`. It should show RLS enabled, service-role access enabled, and no select access for `anon` or `authenticated`.

## Tables created
- `mis_classes`
- `mis_students`
- `mis_teacher_classes`
- `mis_student_users`
- `mis_parent_students`
- `mis_behaviour_entries`

RLS grants school members class visibility, restricts students and behaviour entries to admins, assigned teachers, linked students, or linked parents, and reserves relationship changes for admins.

The base migration also validates relationship ownership at write time: student-to-class, teacher-to-class, student-login-to-student, and parent-to-student links must all point to records and account roles in the same school. This is enforced by database policies, not only by the browser or account-creation function. If you already ran an earlier version of this migration, run the updated shared-data-foundation.sql again: its table creation is repeatable and it drops/recreates the policies so the additional checks take effect.

This is a foundation, not a complete sync release. The development branch connects selected attendance, lessons, assignments, notices/settings, account provisioning and migration workflows. Remaining MIS modules, full edit/delete support and live role testing are still outstanding.


## Username login Edge Function

The repository also includes the source for the `username-login` Edge Function at
`supabase/functions/username-login/index.ts`. It looks up a username in the private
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

### Deploy (only as part of the tested development-branch rollout)

From the repository root, with the Supabase CLI linked to the correct project:

```sh
supabase functions deploy username-login --no-verify-jwt
```

The `--no-verify-jwt` option is required because users are not signed in when they
call the login endpoint. The function itself only returns a session after Supabase
Auth verifies the password. Keep Supabase Auth rate limits enabled.

The development branch already calls this function from its login screen, but the live `main` website has not been replaced. Deploy only after the SQL setup, secrets and role tests are complete. Existing teacher, student, and parent demo accounts are not automatically converted into Supabase Auth accounts by this function; recreate them through the administrator account screen with new passwords.


## Phase 2: attendance, learning and notices

After the first migration has been applied and verified, run
`shared-workspace-phase-2.sql` in the SQL Editor. This adds shared attendance,
lessons, assignments, student submissions, school notices and calendar events
with row-level security. It is also additive and does not change the live website.

If you already applied an earlier phase-two script, run the updated `shared-workspace-phase-2.sql` again so the notice expiry/colour columns, teacher notice policy and shared calendar event table are applied. The script is repeatable and refreshes its policies.

The working branch now reads from these tables after login and writes several core workflows to them. It has not been tested against the live Supabase project, so do not treat it as production-ready or use it with real pupil records until the setup and role permissions have been verified.


## Admin account provisioning

The repository includes `supabase/functions/admin-create-account/index.ts`. It is designed
for an authenticated school admin and supports teacher, student and parent users.
It checks the caller's `school_members` role server-side, creates a Supabase Auth
user, stores the username mapping, and creates the required student/parent/class
relationship. The service-role key is used only inside the Edge Function.

Deploy it with:

```sh
supabase functions deploy admin-create-account --no-verify-jwt
```

JWT verification is disabled at the gateway because the function performs its
own bearer-token validation. It rejects requests without a valid signed-in admin
session. The Users & Roles screen now creates teacher, student and parent accounts through this function and supports administrator password resets through the separate reset function. The UI resolves selected legacy student IDs and class names to their Supabase record IDs before creating links. The Users & Roles screen now lists cloud accounts through the admin-list-accounts function and supports administrator-assisted password resets through admin-reset-account. Account removal is not yet implemented. Deploy the listing function with `supabase functions deploy admin-list-accounts --no-verify-jwt`.

The account function currently supports teacher, student and parent roles. Admin
accounts should only be provisioned manually by the project owner until a
separate, carefully restricted admin-invitation flow exists. Unsupported legacy
Staff roles are blocked from using the shared workspace until a role mapping and
matching RLS permissions are deliberately designed.


Run `verify-shared-workspace-phase-2.sql` after applying the phase-two
migration. Confirm all seven phase-two tables report `rls_enabled = true`, then review
the policy list and constraints. These checks are read-only.


## Local-data backup safety

The working branch now removes legacy browser-stored account objects/passwords from the local MIS store during startup and no longer recreates demo admin, teacher or student passwords. Its save routine also excludes account objects. Older backups may still contain locally stored passwords in plain text; treat any old backup files as sensitive and do not send them to anyone. This cleanup is only in the working branch until it is reviewed and released.

Parent account provisioning accepts `student_ids` (an array) so one parent
login can be linked to more than one child. A student login must be linked to
exactly one student record. The admin-create-account function does not create
administrator accounts.


## Browser data adapter (integration work in progress)

`mis-data-client.js` is loaded by the branch's `index.html` after the
Supabase browser client. It exposes `window.ArbormisCloud` with current-session identity lookup (including linked student/parent and teacher-class relationships), sign-out, scoped workspace reads, class and student upserts, behaviour inserts, attendance upserts, lesson and assignment writes, assignment completion, student submissions, notice creation, settings writes, migration and administrator account operations. The login form uses the username-login Edge Function and loads the role-scoped workspace after authentication. Some other MIS modules and edit/delete paths are still browser-local. The private `login_usernames` table is never queried by the browser:
the username is returned by the username-login Edge Function after successful
authentication.

Static source review has been performed, but a full browser test and live Supabase SQL/RLS test have not yet been completed. The repository CI also runs `scripts/validate-cloud-contract.py`, which checks that every table used by the browser adapter exists, contains the expected fields, has RLS enabled and has policies defined; it also checks that the private username mapping remains server-only and that administrator Edge Functions verify caller identity and role. These are static checks, not substitutes for testing the deployed project.


## Local MIS data migration preparation

The browser adapter now includes an admin-only `migrateLocalData()` operation.
It reads the current browser's `schoolMISPrototype` data and repeatably upserts
classes, students, behaviour history (including level, staff display name and status), attendance, lessons, assignments, points
levels, year groups and configurable positive/negative point reasons. It deliberately ignores the local `accounts` array and
does not copy passwords. Legacy record IDs are used to avoid duplicate
behaviour, lesson and assignment rows on repeat imports. The operation reports counts of records it skips because they have no matching student or class target, and stops if duplicate local student IDs are detected.

The Users & Roles screen exposes this operation to signed-in administrators. It is not called automatically. Run it only from the browser that contains the school records you intend to import, and keep a separate backup first. It is designed to run while signed in as the school's Supabase admin.


## Current integration status and known gaps

The sign-in form uses Supabase Auth and loads a role-scoped shared workspace after login. The administrator can import the current browser's saved core records. Shared workflows include classes, students and student status, behaviour records and administrator amendments, attendance, lessons, assignments and student submissions, points settings, and school calendar events. Parent accounts can link multiple children; student sign-in checks the linked record's status. Account creation, listing and administrator-assisted password resets are server-side for teacher, student and parent accounts only. Do not treat the whole MIS as fully cloud-synchronised yet.

The calendar is connected to the shared database. The Alerts/notices, private messages, pastoral records, detentions, cover assignments, audit history, permissions, parent-portal navigation and staff dashboard remain hidden or incomplete pending their own shared tables, migrations and role-specific access rules. Some edit/delete paths in otherwise cloud-backed modules also remain incomplete. The migration routine imports core classes, students, behaviour (including level, staff display name and status), attendance, lessons, assignments, points levels, year groups, configurable point reasons and school calendar events; it does not migrate the extra prototype features listed above.

Before production use, finish the remaining supported edit/delete workflows, decide which extra modules to implement or exclude, add safe account removal, and test each role against the deployed Supabase RLS policies. The current branch has automated JavaScript, Edge Function type, SQL syntax and static adapter/schema/RLS contract checks, but it has not been tested against the live Supabase project or across multiple browsers. The old prototype's Staff role is unsupported and must not be silently converted to Teacher. The existing administrator is linked manually; administrator account creation remains restricted to the project owner until a separate secure invitation workflow exists.

The synthetic Auth email address used for username-only accounts is not a recovery email. Password recovery therefore needs an administrator-assisted workflow or a real verified email address before the system is used with real accounts. Do not assume email-based password reset will work for these accounts.



## Admin password reset function

The repository includes `supabase/functions/admin-reset-account/index.ts` for administrator-assisted password resets. It validates the caller's bearer token and confirms that the caller is an administrator of the requested school. It refuses to reset administrator accounts through this endpoint.

Deploy it with:

```sh
supabase functions deploy admin-reset-account --no-verify-jwt
```

The function performs its own authentication and school-role checks. The Users & Roles screen now invokes it for administrator-assisted resets. Username-only accounts still have no email recovery address.


## Administrator account listing function

The `admin-list-accounts` Edge Function at `supabase/functions/admin-list-accounts/index.ts` returns the current school's account usernames, names and roles only after validating the caller's signed-in admin membership. It keeps the private username mapping table and Auth admin API on the server.

Deploy it with:

```sh
supabase functions deploy admin-list-accounts --no-verify-jwt
```

The Users & Roles screen uses this function to display cloud accounts. Account removal remains disabled until a safe deletion workflow is added.


## Core shared-data screen integration

After a successful Supabase login, the website loads the rows visible to the signed-in role through RLS. Administrators can import this browser's saved core records from Users & Roles. Class and student create/update, behaviour recording and administrator amendments, attendance, lesson and assignment creation, student assignment submissions, point settings and calendar event creation/deletion use shared tables. Students can mark their own assignments complete; parents see completion separately for each linked child. Notice table/API support exists, but the Alerts/notices screen remains hidden until its full workflow is ready. Other prototype modules remain hidden until their data tables, migrations and role-specific policies are implemented.

The `admin-reset-account` function is now present in the repository and configured with `verify_jwt = false`. Deploy it along with the account-listing function:

```sh
supabase functions deploy admin-reset-account --no-verify-jwt
supabase functions deploy admin-list-accounts --no-verify-jwt
```


## Private username mapping table

`username-login-setup.sql` creates the private `login_usernames` table used by the username-login function. It enables RLS, grants access only to the Supabase service role, and deliberately creates no browser-facing policies. Add the existing administrator's Auth user UUID using the commented INSERT in the script. Never grant `anon` or `authenticated` users direct access to this table.

Run `verify-username-login-setup.sql` to confirm the table is protected.
