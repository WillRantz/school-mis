-- Run after shared-data-foundation.sql to check the setup.
-- These queries are read-only and safe to run repeatedly.

select table_name
from information_schema.tables
where table_schema = 'public'
  and table_name in (
    'mis_classes',
    'mis_students',
    'mis_teacher_classes',
    'mis_student_users',
    'mis_parent_students',
    'mis_behaviour_entries'
  )
order by table_name;

select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in (
    'mis_classes',
    'mis_students',
    'mis_teacher_classes',
    'mis_student_users',
    'mis_parent_students',
    'mis_behaviour_entries'
  )
order by c.relname;

select
  policyname,
  tablename,
  cmd,
  roles,
  qual as using_expression,
  with_check as check_expression
from pg_policies
where schemaname = 'public'
  and tablename like 'mis\_%' escape '\'
order by tablename, policyname;

-- Confirm the expected school membership row exists.
select school_id, user_id, role
from public.school_members
where school_id = '1c78dfe0-364a-4422-9614-91646f873035'
  and user_id = 'd6a79d19-e1d9-43e6-9987-47208641818e';
