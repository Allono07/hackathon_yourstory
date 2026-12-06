-- TrashBuddy AI pilot: assignments, service requests, street collection records,
-- and short-lived one-time confirmations. Review and apply manually in Supabase.
begin;

create table if not exists public.app_resident_rider_assignments (
  resident_id uuid primary key references public.app_residents(id) on delete cascade,
  rider_id text not null references public.app_riders(id) on delete restrict,
  assigned_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists app_resident_rider_assignments_rider_idx
  on public.app_resident_rider_assignments(rider_id);

create table if not exists public.app_rider_streets (
  id uuid primary key default gen_random_uuid(),
  rider_id text not null references public.app_riders(id) on delete cascade,
  street_name text not null check (length(trim(street_name)) between 1 and 160),
  locality text not null default '' check (length(locality) <= 160),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (rider_id, street_name, locality)
);
create index if not exists app_rider_streets_active_rider_idx
  on public.app_rider_streets(rider_id, active);

create table if not exists public.app_service_requests (
  id uuid primary key default gen_random_uuid(),
  resident_id uuid not null references public.app_residents(id) on delete cascade,
  assigned_rider_id text references public.app_riders(id) on delete set null,
  category text not null check (category in ('MISSED_COLLECTION','OVERFLOWING_BIN','COLLECTION_ACCESS_ISSUE','OTHER','ROUTE_ISSUE')),
  status text not null default 'open' check (status in ('open','acknowledged','in_progress','resolved','rejected')),
  description text not null check (length(trim(description)) between 1 and 2000),
  street_name text,
  locality text,
  resolution_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists app_service_requests_resident_created_idx
  on public.app_service_requests(resident_id, created_at desc);
create index if not exists app_service_requests_rider_status_idx
  on public.app_service_requests(assigned_rider_id, status, created_at desc);

create table if not exists public.app_collection_events (
  id uuid primary key default gen_random_uuid(),
  rider_id text not null references public.app_riders(id) on delete restrict,
  street_id uuid not null references public.app_rider_streets(id) on delete restrict,
  status text not null check (status in ('completed','issue')),
  note text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists app_collection_events_street_created_idx
  on public.app_collection_events(street_id, created_at desc);

create table if not exists public.app_ai_confirmations (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('resident','rider')),
  operation text not null,
  payload jsonb not null,
  summary text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists app_ai_confirmations_pending_idx
  on public.app_ai_confirmations(auth_user_id, expires_at) where consumed_at is null;

do $$ declare t text; begin
 foreach t in array array['app_resident_rider_assignments','app_rider_streets','app_service_requests','app_collection_events','app_ai_confirmations'] loop
   execute format('alter table public.%I enable row level security', t);
   execute format('revoke all on public.%I from anon, authenticated', t);
   execute format('grant all on public.%I to service_role', t);
 end loop;
end $$;
commit;
