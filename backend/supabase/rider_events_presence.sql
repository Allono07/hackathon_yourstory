-- Apply once in the Supabase SQL editor to enable rider activity and silent-ping checks.
begin;

create table if not exists public.app_rider_events (
  id bigint generated always as identity primary key,
  rider_id text not null references public.app_riders(id) on delete cascade,
  event_type text not null check (event_type in (
    'rider_login',
    'rider_logout',
    'started_location_tracking',
    'stopped_location_tracking'
  )),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists app_rider_events_rider_created_idx
  on public.app_rider_events(rider_id, created_at desc);

create table if not exists public.app_rider_devices (
  installation_id text primary key check (length(installation_id) between 16 and 128),
  rider_id text not null references public.app_riders(id) on delete cascade,
  fcm_token text unique,
  device_secret text not null check (length(device_secret) between 32 and 128),
  platform text not null default 'android' check (platform in ('android','ios')),
  app_version text,
  last_seen_at timestamptz not null default now(),
  last_ping_id uuid,
  last_ping_sent_at timestamptz,
  last_ping_ack_at timestamptz,
  last_ping_status text not null default 'not_checked'
    check (last_ping_status in ('not_checked','pending','acknowledged','no_response','send_failed','invalid_token')),
  last_ping_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists app_rider_devices_rider_idx on public.app_rider_devices(rider_id);

alter table public.app_rider_events enable row level security;
alter table public.app_rider_devices enable row level security;
revoke all on public.app_rider_events, public.app_rider_devices from anon, authenticated;

commit;
