-- Arbor MIS phase 2 shared workspace tables
-- Apply after shared-data-foundation.sql. Additive only.

create table if not exists public.mis_attendance (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  student_id uuid not null references public.mis_students(id) on delete cascade,
  marked_by uuid references auth.users(id) on delete set null,
  attendance_date date not null default current_date,
  session text not null default 'Day',
  status text not null check (status in ('Present','Absent','Late','Authorised absence','Unauthorised absence')),
  note text,
  created_at timestamptz not null default now(),
  unique (student_id, attendance_date, session)
);

create table if not exists public.mis_lessons (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  class_id uuid not null references public.mis_classes(id) on delete cascade,
  teacher_user_id uuid references auth.users(id) on delete set null,
  title text not null,
  subject text,
  lesson_date date not null default current_date,
  details text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.mis_assignments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  class_id uuid references public.mis_classes(id) on delete cascade,
  student_id uuid references public.mis_students(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  title text not null,
  subject text,
  due_date date,
  details text,
  created_at timestamptz not null default now(),
  constraint mis_assignments_target_check check (class_id is not null or student_id is not null)
);

create table if not exists public.mis_assignment_submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.mis_assignments(id) on delete cascade,
  student_id uuid not null references public.mis_students(id) on delete cascade,
  submitted_at timestamptz,
  response text,
  completed boolean not null default false,
  unique (assignment_id, student_id)
);

create table if not exists public.mis_school_events (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  title text not null,
  details text,
  event_date date not null,
  start_time time,
  audience text not null default 'all' check (audience in ('all','staff','students','parents')),
  published boolean not null default true,
  created_at timestamptz not null default now(),
  legacy_id text
);

create table if not exists public.mis_school_notices (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  title text not null,
  body text not null,
  audience text not null default 'all' check (audience in ('all','staff','students','parents')),
  published boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists mis_attendance_school_date_idx on public.mis_attendance(school_id, attendance_date desc);
create index if not exists mis_lessons_class_date_idx on public.mis_lessons(class_id, lesson_date desc);
create index if not exists mis_assignments_class_due_idx on public.mis_assignments(class_id, due_date);
create index if not exists mis_assignments_student_due_idx on public.mis_assignments(student_id, due_date);
alter table public.mis_school_events add column if not exists legacy_id text;
create unique index if not exists mis_events_school_legacy_id_uidx
  on public.mis_school_events(school_id, legacy_id);
create index if not exists mis_events_school_date_idx on public.mis_school_events(school_id, event_date);
create index if not exists mis_notices_school_created_idx on public.mis_school_notices(school_id, created_at desc);

alter table public.mis_school_notices
  add column if not exists expires_on date,
  add column if not exists color text;


-- Preserve legacy local-browser identifiers for safe repeatable migration.
alter table public.mis_behaviour_entries
  add column if not exists legacy_id text;
alter table public.mis_behaviour_entries
  add column if not exists level integer not null default 1,
  add column if not exists staff_name text,
  add column if not exists status text not null default 'Recorded';
create unique index if not exists mis_behaviour_school_legacy_id_uidx
  on public.mis_behaviour_entries(school_id, legacy_id);

-- Additional fields used by the current browser MIS.
alter table public.mis_attendance
  add column if not exists minutes_late integer
  check (minutes_late is null or minutes_late >= 0);
alter table public.mis_assignments
  add column if not exists completed boolean not null default false;
alter table public.mis_lessons
  add column if not exists legacy_id text;
create unique index if not exists mis_lessons_school_legacy_id_uidx
  on public.mis_lessons(school_id, legacy_id);
alter table public.mis_assignments
  add column if not exists legacy_id text;
create unique index if not exists mis_assignments_school_legacy_id_uidx
  on public.mis_assignments(school_id, legacy_id);

-- School-wide points levels, year groups and other non-secret MIS settings.
create table if not exists public.mis_school_settings (
  school_id uuid not null references public.schools(id) on delete cascade,
  setting_key text not null,
  setting_value jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (school_id, setting_key)
);
alter table public.mis_school_settings enable row level security;

drop policy if exists mis_settings_member_read on public.mis_school_settings;
create policy mis_settings_member_read on public.mis_school_settings for select to authenticated
using (public.mis_is_school_member(school_id));

drop policy if exists mis_settings_admin_write on public.mis_school_settings;
create policy mis_settings_admin_write on public.mis_school_settings for all to authenticated
using (public.mis_is_school_admin(school_id))
with check (
  public.mis_is_school_admin(school_id)
  and (updated_by is null or updated_by = auth.uid())
);

grant select, insert, update, delete on public.mis_school_settings to authenticated;

create or replace function public.mis_can_access_class(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.mis_classes c
    where c.id = p_class_id and public.mis_is_school_admin(c.school_id)
  )
  or exists (
    select 1 from public.mis_teacher_classes tc
    join public.school_members sm
      on sm.school_id = tc.school_id and sm.user_id = tc.teacher_user_id
    where tc.class_id = p_class_id
      and tc.teacher_user_id = auth.uid()
      and lower(sm.role) = 'teacher'
  )
  or exists (
    select 1 from public.mis_students s
    where s.class_id = p_class_id and public.mis_can_view_student(s.id)
  );
$$;

alter table public.mis_attendance enable row level security;
alter table public.mis_lessons enable row level security;
alter table public.mis_assignments enable row level security;
alter table public.mis_assignment_submissions enable row level security;
alter table public.mis_school_events enable row level security;
alter table public.mis_school_notices enable row level security;

drop policy if exists mis_attendance_select on public.mis_attendance;
create policy mis_attendance_select on public.mis_attendance for select to authenticated
using (public.mis_can_view_student(student_id));

drop policy if exists mis_attendance_staff_insert on public.mis_attendance;
create policy mis_attendance_staff_insert on public.mis_attendance for insert to authenticated
with check (
  (marked_by is null or marked_by = auth.uid())
  and exists (
    select 1 from public.mis_students st
    where st.id = mis_attendance.student_id
      and st.school_id = mis_attendance.school_id
      and (
        public.mis_is_school_admin(mis_attendance.school_id)
        or exists (
          select 1 from public.mis_teacher_classes tc
          join public.school_members sm on sm.school_id = tc.school_id and sm.user_id = tc.teacher_user_id
          where tc.school_id = st.school_id and tc.class_id = st.class_id
            and tc.teacher_user_id = auth.uid() and lower(sm.role) = 'teacher'
        )
      )
  )
);

drop policy if exists mis_attendance_staff_update on public.mis_attendance;
create policy mis_attendance_staff_update on public.mis_attendance for update to authenticated
using (
  exists (
    select 1 from public.mis_students st
    where st.id = mis_attendance.student_id and st.school_id = mis_attendance.school_id
      and (
        public.mis_is_school_admin(mis_attendance.school_id)
        or exists (
          select 1 from public.mis_teacher_classes tc
          join public.school_members sm on sm.school_id = tc.school_id and sm.user_id = tc.teacher_user_id
          where tc.school_id = st.school_id and tc.class_id = st.class_id
            and tc.teacher_user_id = auth.uid() and lower(sm.role) = 'teacher'
        )
      )
  )
)
with check (
  (marked_by is null or marked_by = auth.uid())
  and exists (
    select 1 from public.mis_students st
    where st.id = mis_attendance.student_id and st.school_id = mis_attendance.school_id
      and (
        public.mis_is_school_admin(mis_attendance.school_id)
        or exists (
          select 1 from public.mis_teacher_classes tc
          join public.school_members sm on sm.school_id = tc.school_id and sm.user_id = tc.teacher_user_id
          where tc.school_id = st.school_id and tc.class_id = st.class_id
            and tc.teacher_user_id = auth.uid() and lower(sm.role) = 'teacher'
        )
      )
  )
);

drop policy if exists mis_attendance_admin_delete on public.mis_attendance;
create policy mis_attendance_admin_delete on public.mis_attendance for delete to authenticated
using (public.mis_is_school_admin(school_id));

drop policy if exists mis_lessons_select on public.mis_lessons;
create policy mis_lessons_select on public.mis_lessons for select to authenticated
using (public.mis_can_access_class(class_id));

drop policy if exists mis_lessons_staff_write on public.mis_lessons;
create policy mis_lessons_staff_write on public.mis_lessons for all to authenticated
using (
  exists (
    select 1 from public.mis_classes c
    where c.id = mis_lessons.class_id and c.school_id = mis_lessons.school_id
      and (
        public.mis_is_school_admin(mis_lessons.school_id)
        or exists (
          select 1 from public.mis_teacher_classes tc
          join public.school_members sm on sm.school_id = tc.school_id and sm.user_id = tc.teacher_user_id
          where tc.class_id = c.id and tc.school_id = c.school_id
            and tc.teacher_user_id = auth.uid() and lower(sm.role) = 'teacher'
        )
      )
  )
)
with check (
  (teacher_user_id is null or teacher_user_id = auth.uid() or public.mis_is_school_admin(school_id))
  and exists (
    select 1 from public.mis_classes c
    where c.id = mis_lessons.class_id and c.school_id = mis_lessons.school_id
      and (
        public.mis_is_school_admin(mis_lessons.school_id)
        or exists (
          select 1 from public.mis_teacher_classes tc
          join public.school_members sm on sm.school_id = tc.school_id and sm.user_id = tc.teacher_user_id
          where tc.class_id = c.id and tc.school_id = c.school_id
            and tc.teacher_user_id = auth.uid() and lower(sm.role) = 'teacher'
        )
      )
  )
);

drop policy if exists mis_assignments_select on public.mis_assignments;
create policy mis_assignments_select on public.mis_assignments for select to authenticated
using (
  (class_id is not null and public.mis_can_access_class(class_id))
  or (student_id is not null and public.mis_can_view_student(student_id))
);

drop policy if exists mis_assignments_staff_write on public.mis_assignments;
create policy mis_assignments_staff_write on public.mis_assignments for all to authenticated
using (
  (
    (class_id is null or exists (
      select 1 from public.mis_classes c
      where c.id = mis_assignments.class_id and c.school_id = mis_assignments.school_id
    ))
    and (student_id is null or exists (
      select 1 from public.mis_students st
      where st.id = mis_assignments.student_id and st.school_id = mis_assignments.school_id
        and (mis_assignments.class_id is null or st.class_id = mis_assignments.class_id)
    ))
    and (
      public.mis_is_school_admin(mis_assignments.school_id)
      or (class_id is not null and exists (
        select 1 from public.mis_teacher_classes tc
        join public.school_members sm on sm.school_id = tc.school_id and sm.user_id = tc.teacher_user_id
        where tc.class_id = mis_assignments.class_id and tc.school_id = mis_assignments.school_id
          and tc.teacher_user_id = auth.uid() and lower(sm.role) = 'teacher'
      ))
    )
  )
)
with check (
  (
    (created_by is null or created_by = auth.uid() or public.mis_is_school_admin(school_id))
    and (class_id is null or exists (
      select 1 from public.mis_classes c
      where c.id = mis_assignments.class_id and c.school_id = mis_assignments.school_id
    ))
    and (student_id is null or exists (
      select 1 from public.mis_students st
      where st.id = mis_assignments.student_id and st.school_id = mis_assignments.school_id
        and (mis_assignments.class_id is null or st.class_id = mis_assignments.class_id)
    ))
    and (
      public.mis_is_school_admin(mis_assignments.school_id)
      or (class_id is not null and exists (
        select 1 from public.mis_teacher_classes tc
        join public.school_members sm on sm.school_id = tc.school_id and sm.user_id = tc.teacher_user_id
        where tc.class_id = mis_assignments.class_id and tc.school_id = mis_assignments.school_id
          and tc.teacher_user_id = auth.uid() and lower(sm.role) = 'teacher'
      ))
    )
  )
);

drop policy if exists mis_submission_select on public.mis_assignment_submissions;
create policy mis_submission_select on public.mis_assignment_submissions for select to authenticated
using (
  public.mis_can_view_student(student_id)
  and exists (
    select 1 from public.mis_assignments a
    where a.id = mis_assignment_submissions.assignment_id
  )
);

drop policy if exists mis_submission_student_write on public.mis_assignment_submissions;
create policy mis_submission_student_write on public.mis_assignment_submissions for all to authenticated
using (
  exists (
    select 1 from public.mis_student_users su
    join public.school_members sm on sm.school_id = su.school_id and sm.user_id = su.user_id
    where su.student_id = mis_assignment_submissions.student_id
      and su.user_id = auth.uid() and lower(sm.role) = 'student'
  )
)
with check (
  exists (
    select 1
    from public.mis_student_users su
    join public.school_members sm on sm.school_id = su.school_id and sm.user_id = su.user_id
    join public.mis_assignments a on a.id = mis_assignment_submissions.assignment_id
    join public.mis_students st on st.id = mis_assignment_submissions.student_id
    where su.student_id = mis_assignment_submissions.student_id
      and su.user_id = auth.uid()
      and lower(sm.role) = 'student'
      and a.school_id = su.school_id
      and (
        a.student_id = st.id
        or (a.class_id is not null and a.class_id = st.class_id)
      )
  )
);

drop policy if exists mis_events_select on public.mis_school_events;
create policy mis_events_select on public.mis_school_events for select to authenticated
using (
  public.mis_is_school_admin(school_id)
  or (
    created_by = auth.uid()
    and exists (
      select 1 from public.school_members sm
      where sm.school_id = mis_school_events.school_id
        and sm.user_id = auth.uid()
        and lower(sm.role) = 'teacher'
    )
  )
  or (
    published = true
    and public.mis_is_school_member(school_id)
    and (
      audience = 'all'
      or (audience = 'staff' and exists (
        select 1 from public.school_members sm
        where sm.school_id = mis_school_events.school_id and sm.user_id = auth.uid()
          and lower(sm.role) in ('admin','teacher')
      ))
      or (audience = 'students' and exists (
        select 1 from public.school_members sm
        where sm.school_id = mis_school_events.school_id and sm.user_id = auth.uid()
          and lower(sm.role) = 'student'
      ))
      or (audience = 'parents' and exists (
        select 1 from public.school_members sm
        where sm.school_id = mis_school_events.school_id and sm.user_id = auth.uid()
          and lower(sm.role) = 'parent'
      ))
    )
  )
);

drop policy if exists mis_events_admin_write on public.mis_school_events;
create policy mis_events_admin_write on public.mis_school_events for all to authenticated
using (
  public.mis_is_school_admin(school_id)
  or (
    created_by = auth.uid()
    and exists (
      select 1 from public.school_members sm
      where sm.school_id = mis_school_events.school_id
        and sm.user_id = auth.uid()
        and lower(sm.role) = 'teacher'
    )
  )
)
with check (
  (
    public.mis_is_school_admin(school_id)
    or (
      created_by = auth.uid()
      and exists (
        select 1 from public.school_members sm
        where sm.school_id = mis_school_events.school_id
          and sm.user_id = auth.uid()
          and lower(sm.role) = 'teacher'
      )
    )
  )
  and (created_by is null or created_by = auth.uid() or public.mis_is_school_admin(school_id))
);

drop policy if exists mis_notices_select on public.mis_school_notices;
create policy mis_notices_select on public.mis_school_notices for select to authenticated
using (
  public.mis_is_school_admin(school_id)
  or (
    published = true
    and public.mis_is_school_member(school_id)
    and (
      audience = 'all'
      or (audience = 'staff' and exists (
        select 1 from public.school_members sm
        where sm.school_id = mis_school_notices.school_id and sm.user_id = auth.uid()
          and lower(sm.role) in ('admin','teacher','staff')
      ))
      or (audience = 'students' and exists (
        select 1 from public.school_members sm
        where sm.school_id = mis_school_notices.school_id and sm.user_id = auth.uid()
          and lower(sm.role) = 'student'
      ))
      or (audience = 'parents' and exists (
        select 1 from public.school_members sm
        where sm.school_id = mis_school_notices.school_id and sm.user_id = auth.uid()
          and lower(sm.role) = 'parent'
      ))
    )
  )
);

drop policy if exists mis_notices_admin_write on public.mis_school_notices;
create policy mis_notices_admin_write on public.mis_school_notices for all to authenticated
using (
  public.mis_is_school_admin(school_id)
  or (
    created_by = auth.uid()
    and exists (
      select 1 from public.school_members sm
      where sm.school_id = mis_school_notices.school_id
        and sm.user_id = auth.uid()
        and lower(sm.role) = 'teacher'
    )
  )
)
with check (
  (
    public.mis_is_school_admin(school_id)
    or (
      created_by = auth.uid()
      and exists (
        select 1 from public.school_members sm
        where sm.school_id = mis_school_notices.school_id
          and sm.user_id = auth.uid()
          and lower(sm.role) = 'teacher'
      )
    )
  )
  and (created_by is null or created_by = auth.uid() or public.mis_is_school_admin(school_id))
);

grant select, insert, update, delete on public.mis_attendance, public.mis_lessons,
  public.mis_assignments, public.mis_assignment_submissions, public.mis_school_events, public.mis_school_notices
to authenticated;

revoke all on function public.mis_can_access_class(uuid) from public, anon;
grant execute on function public.mis_can_access_class(uuid) to authenticated;
