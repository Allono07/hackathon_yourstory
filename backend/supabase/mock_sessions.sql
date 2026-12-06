-- Apply once after resident_platform.sql. No SMS/Phone provider is required.
begin;
create table if not exists public.app_mock_sessions (
 id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
 user_data jsonb not null, refresh_hash text not null unique,
 expires_at timestamptz not null, revoked_at timestamptz,
 created_at timestamptz not null default now()
);
alter table public.app_mock_sessions enable row level security;
revoke all on public.app_mock_sessions from anon,authenticated;
grant all on public.app_mock_sessions to service_role;
create or replace function public.app_active_devices(uid uuid)
returns setof public.app_device_sessions language sql stable security definer set search_path = '' as $$
 select d.* from public.app_device_sessions d
 where d.auth_user_id=uid and d.revoked_at is null and d.expires_at>now()
 and (exists(select 1 from auth.sessions s where s.id=d.session_id and s.user_id=uid and (s.not_after is null or s.not_after>now()))
 or exists(select 1 from public.app_mock_sessions m where m.id=d.session_id and m.user_id=uid and m.revoked_at is null and m.expires_at>now()));
$$;
revoke all on function public.app_active_devices(uuid) from public,anon,authenticated;
grant execute on function public.app_active_devices(uuid) to service_role;
commit;
