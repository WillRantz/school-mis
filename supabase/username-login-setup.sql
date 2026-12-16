-- Private username-to-Supabase-Auth mapping used by username-login.
-- Run once in the Supabase SQL Editor. Do not add any browser-facing policies.

create table if not exists public.login_usernames (
  username text primary key
    check (username = lower(username) and username ~ '^[a-z0-9._-]{3,80}$'),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.login_usernames enable row level security;

revoke all on table public.login_usernames from public, anon, authenticated;
grant all on table public.login_usernames to service_role;

-- Link the existing school administrator after the table is created:
-- Replace the UUID below with that administrator's auth.users.id.
-- insert into public.login_usernames (username, user_id)
-- values ('admin', 'YOUR-AUTH-USER-UUID')
-- on conflict (username) do update set user_id = excluded.user_id;
