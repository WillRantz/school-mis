-- Arbor MIS shared-data foundation
-- Additive migration: does not alter the existing website or existing tables.
-- Run in the Supabase SQL Editor after confirming the existing schools and school_members tables.

create or replace function public.mis_is_school_member(p_school_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.school_members sm
    where sm.school_id = p_school_id and sm.user_id = auth.uid()
  );
$$;

create or replace function public.mis_is_school_admin(p_school_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.school_members sm
    where sm.school_id = p_school_id
      and sm.user_id = auth.uid()
      and lower(sm.role) = 'admin'
  );
$$;

create table if not exists public.mis_classes (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  name text not null,
  year_group text,
  created_at timestamptz not null default now(),
  unique (school_id, name)
);

create table if not exists public.mis_students (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  local_student_id text not null,
  first_name text not null,
  last_name text not null,
  year_group text,
  class_id uuid references public.mis_classes(id) on delete set null,
  house text,
  status text not null default 'Active' check (status in ('Active','Suspended','Expelled','Archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, local_student_id)
);

create table if not exists public.mis_teacher_classes (
  school_id uuid not null references public.schools(id) on delete cascade,
  teacher_user_id uuid not null references auth.users(id) on delete cascade,
  class_id uuid not null references public.mis_classes(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (teacher_user_id, class_id)
);

create table if not exists public.mis_student_users (
  school_id uuid not null references public.schools(id) on delete cascade,
  student_id uuid not null references public.mis_students(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (student_id, user_id),
  unique (user_id)
);

create table if not exists public.mis_parent_students (
  school_id uuid not null references public.schools(id) on delete cascade,
  parent_user_id uuid not null references auth.users(id) on delete cascade,
  student_id uuid not null references public.mis_students(id) on delete cascade,
  relationship text,
  created_at timestamptz not null default now(),
  primary key (parent_user_id, student_id)
);

create table if not exists public.mis_behaviour_entries (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  student_id uuid not null references public.mis_students(id) on delete cascade,
  staff_user_id uuid references auth.users(id) on delete set null,
  entry_type text not null check (entry_type in ('positive','negative')),
  points numeric not null default 0,
  reason text not null,
  notes text,
  occurred_on date not null default current_date,
  created_at timestamptz not null default now()
);

create index if not exists mis_students_school_class_idx on public.mis_students(school_id, class_id);
create index if not exists mis_behaviour_school_student_date_idx on public.mis_behaviour_entries(school_id, student_id, occurred_on desc);
create index if not exists mis_teacher_classes_teacher_idx on public.mis_teacher_classes(teacher_user_id, class_id);
create index if not exists mis_student_users_user_idx on public.mis_student_users(user_id);
create index if not exists mis_parent_students_parent_idx on public.mis_parent_students(parent_user_id);

-- Security-definer access checks avoid recursive RLS when checking relationship tables.
create or replace function public.mis_can_view_student(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.mis_students s
    where s.id = p_student_id
      and public.mis_is_school_admin(s.school_id)
  )
  or exists (
    select 1
    from public.mis_student_users su
    join public.school_members sm
      on sm.school_id = su.school_id and sm.user_id = su.user_id
    where su.student_id = p_student_id
      and su.user_id = auth.uid()
      and lower(sm.role) = 'student'
  )
  or exists (
    select 1
    from public.mis_parent_students ps
    join public.school_members sm
      on sm.school_id = ps.school_id and sm.user_id = ps.parent_user_id
    where ps.student_id = p_student_id
      and ps.parent_user_id = auth.uid()
      and lower(sm.role) = 'parent'
  )
  or exists (
    select 1
    from public.mis_teacher_classes tc
    join public.mis_students s on s.class_id = tc.class_id and s.school_id = tc.school_id
    join public.school_members sm
      on sm.school_id = tc.school_id and sm.user_id = tc.teacher_user_id
    where s.id = p_student_id
      and tc.teacher_user_id = auth.uid()
      and lower(sm.role) = 'teacher'
  );
$$;

alter table public.mis_classes enable row level security;
alter table public.mis_students enable row level security;
alter table public.mis_teacher_classes enable row level security;
alter table public.mis_student_users enable row level security;
alter table public.mis_parent_students enable row level security;
alter table public.mis_behaviour_entries enable row level security;

drop policy if exists mis_classes_select on public.mis_classes;
create policy mis_classes_select on public.mis_classes for select to authenticated
using (public.mis_is_school_member(school_id));

drop policy if exists mis_classes_admin_write on public.mis_classes;
create policy mis_classes_admin_write on public.mis_classes for all to authenticated
using (public.mis_is_school_admin(school_id))
with check (public.mis_is_school_admin(school_id));

drop policy if exists mis_students_select on public.mis_students;
create policy mis_students_select on public.mis_students for select to authenticated
using (public.mis_can_view_student(id));

drop policy if exists mis_students_admin_write on public.mis_students;
create policy mis_students_admin_write on public.mis_students for all to authenticated
using (public.mis_is_school_admin(school_id))
with check (
  public.mis_is_school_admin(school_id)
  and (
    class_id is null
    or exists (
      select 1 from public.mis_classes c
      where c.id = mis_students.class_id and c.school_id = mis_students.school_id
    )
  )
);

drop policy if exists mis_teacher_classes_select on public.mis_teacher_classes;
create policy mis_teacher_classes_select on public.mis_teacher_classes for select to authenticated
using (teacher_user_id = auth.uid() or public.mis_is_school_admin(school_id));

drop policy if exists mis_teacher_classes_admin_write on public.mis_teacher_classes;
create policy mis_teacher_classes_admin_write on public.mis_teacher_classes for all to authenticated
using (public.mis_is_school_admin(school_id))
with check (
  public.mis_is_school_admin(school_id)
  and exists (
    select 1 from public.mis_classes c
    where c.id = mis_teacher_classes.class_id and c.school_id = mis_teacher_classes.school_id
  )
  and exists (
    select 1 from public.school_members sm
    where sm.school_id = mis_teacher_classes.school_id
      and sm.user_id = mis_teacher_classes.teacher_user_id
      and lower(sm.role) = 'teacher'
  )
);

drop policy if exists mis_student_users_select on public.mis_student_users;
create policy mis_student_users_select on public.mis_student_users for select to authenticated
using (user_id = auth.uid() or public.mis_is_school_admin(school_id));

drop policy if exists mis_student_users_admin_write on public.mis_student_users;
create policy mis_student_users_admin_write on public.mis_student_users for all to authenticated
using (public.mis_is_school_admin(school_id))
with check (
  public.mis_is_school_admin(school_id)
  and exists (
    select 1 from public.mis_students st
    where st.id = mis_student_users.student_id and st.school_id = mis_student_users.school_id
  )
  and exists (
    select 1 from public.school_members sm
    where sm.school_id = mis_student_users.school_id
      and sm.user_id = mis_student_users.user_id
      and lower(sm.role) = 'student'
  )
);

drop policy if exists mis_parent_students_select on public.mis_parent_students;
create policy mis_parent_students_select on public.mis_parent_students for select to authenticated
using (parent_user_id = auth.uid() or public.mis_is_school_admin(school_id));

drop policy if exists mis_parent_students_admin_write on public.mis_parent_students;
create policy mis_parent_students_admin_write on public.mis_parent_students for all to authenticated
using (public.mis_is_school_admin(school_id))
with check (
  public.mis_is_school_admin(school_id)
  and exists (
    select 1 from public.mis_students st
    where st.id = mis_parent_students.student_id and st.school_id = mis_parent_students.school_id
  )
  and exists (
    select 1 from public.school_members sm
    where sm.school_id = mis_parent_students.school_id
      and sm.user_id = mis_parent_students.parent_user_id
      and lower(sm.role) = 'parent'
  )
);

drop policy if exists mis_behaviour_select on public.mis_behaviour_entries;
create policy mis_behaviour_select on public.mis_behaviour_entries for select to authenticated
using (public.mis_can_view_student(student_id));

drop policy if exists mis_behaviour_admin_insert on public.mis_behaviour_entries;
create policy mis_behaviour_admin_insert on public.mis_behaviour_entries for insert to authenticated
with check (
  (staff_user_id is null or staff_user_id = auth.uid())
  and exists (
    select 1 from public.mis_students st
    where st.id = mis_behaviour_entries.student_id
      and st.school_id = mis_behaviour_entries.school_id
      and (
        public.mis_is_school_admin(mis_behaviour_entries.school_id)
        or exists (
          select 1 from public.mis_teacher_classes tc
          join public.school_members sm on sm.school_id = tc.school_id and sm.user_id = tc.teacher_user_id
          where tc.school_id = st.school_id and tc.class_id = st.class_id
            and tc.teacher_user_id = auth.uid() and lower(sm.role) = 'teacher'
        )
      )
  )
);

drop policy if exists mis_behaviour_admin_update on public.mis_behaviour_entries;
create policy mis_behaviour_admin_update on public.mis_behaviour_entries for update to authenticated
using (public.mis_is_school_admin(school_id))
with check (public.mis_is_school_admin(school_id));

drop policy if exists mis_behaviour_admin_delete on public.mis_behaviour_entries;
create policy mis_behaviour_admin_delete on public.mis_behaviour_entries for delete to authenticated
using (public.mis_is_school_admin(school_id));

grant select, insert, update, delete on public.mis_classes, public.mis_students,
  public.mis_teacher_classes, public.mis_student_users, public.mis_parent_students,
  public.mis_behaviour_entries to authenticated;

-- Do not grant anon access. Username mappings and service-role credentials remain server-only.


-- Restrict helper execution to signed-in school users; policies invoke these as authenticated users.
revoke all on function public.mis_is_school_member(uuid) from public, anon;
revoke all on function public.mis_is_school_admin(uuid) from public, anon;
revoke all on function public.mis_can_view_student(uuid) from public, anon;
grant execute on function public.mis_is_school_member(uuid) to authenticated;
grant execute on function public.mis_is_school_admin(uuid) to authenticated;
grant execute on function public.mis_can_view_student(uuid) to authenticated;
