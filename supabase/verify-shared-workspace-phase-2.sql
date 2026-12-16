-- Read-only verification for shared-workspace-phase-2.sql
select t.table_name, coalesce(c.relrowsecurity,false) as rls_enabled
from (values
 ('mis_attendance'),('mis_lessons'),('mis_assignments'),
 ('mis_assignment_submissions'),('mis_school_events'),('mis_school_notices'),('mis_school_settings')
) as t(table_name)
left join pg_class c on c.relname=t.table_name
left join pg_namespace n on n.oid=c.relnamespace and n.nspname='public'
order by t.table_name;

select tablename, policyname, cmd, roles, qual as using_expression, with_check as check_expression
from pg_policies
where schemaname='public'
  and tablename in (
    'mis_attendance','mis_lessons','mis_assignments',
    'mis_assignment_submissions','mis_school_events','mis_school_notices','mis_school_settings'
  )
order by tablename, policyname;

select conrelid::regclass as table_name, conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid in (
  'public.mis_attendance'::regclass,
  'public.mis_lessons'::regclass,
  'public.mis_assignments'::regclass,
  'public.mis_assignment_submissions'::regclass,
  'public.mis_school_events'::regclass,
  'public.mis_school_notices'::regclass
)
order by table_name, conname;

select table_name, column_name, data_type
from information_schema.columns
where table_schema='public'
  and (
    (table_name='mis_attendance' and column_name='minutes_late')
    or (table_name='mis_assignments' and column_name='completed')
    or (table_name='mis_behaviour_entries' and column_name='legacy_id')
    or (table_name='mis_behaviour_entries' and column_name in ('level','staff_name','status'))
    or (table_name='mis_lessons' and column_name='legacy_id')
    or (table_name='mis_assignments' and column_name='legacy_id')
    or (table_name='mis_school_events' and column_name='legacy_id')
    or (table_name='mis_school_notices' and column_name in ('expires_on','color'))
  )
order by table_name, column_name;
