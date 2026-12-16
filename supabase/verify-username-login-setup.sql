-- Read-only checks for the private username mapping table.
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  has_table_privilege('service_role', 'public.login_usernames', 'select') as service_role_can_select,
  has_table_privilege('authenticated', 'public.login_usernames', 'select') as signed_in_user_can_select,
  has_table_privilege('anon', 'public.login_usernames', 'select') as anonymous_user_can_select
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'login_usernames';

select username, user_id
from public.login_usernames
order by username;
