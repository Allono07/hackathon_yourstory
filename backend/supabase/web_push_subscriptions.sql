-- Apply once in Supabase SQL Editor to enable resident browser notifications.
begin;
create table if not exists public.app_web_push_subscriptions (
 installation_id uuid primary key,
 resident_id uuid not null references public.app_residents(id) on delete cascade,
 auth_user_id uuid not null references auth.users(id) on delete cascade,
 fcm_token text unique,
 push_enabled boolean not null default false,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists app_web_push_subscriptions_resident_enabled_idx
 on public.app_web_push_subscriptions(resident_id) where push_enabled;
alter table public.app_web_push_subscriptions enable row level security;
revoke all on public.app_web_push_subscriptions from anon, authenticated;
grant all on public.app_web_push_subscriptions to service_role;
commit;
