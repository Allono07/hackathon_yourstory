-- Rider coverage zones for location-based resident auto-assignment.
-- Supports both lat/lng bounding boxes and center+radius zones.
-- Review and apply in Supabase SQL Editor.
begin;

create table if not exists public.app_rider_zones (
  id uuid primary key default gen_random_uuid(),
  rider_id text not null references public.app_riders(id) on delete cascade,
  label text not null default '' check (length(label) <= 160),
  locality text not null default '' check (length(locality) <= 160),
  zone_type text not null check (zone_type in ('box', 'radius')),
  min_lat double precision check (min_lat between -90 and 90),
  max_lat double precision check (max_lat between -90 and 90),
  min_lng double precision check (min_lng between -180 and 180),
  max_lng double precision check (max_lng between -180 and 180),
  center_lat double precision check (center_lat between -90 and 90),
  center_lng double precision check (center_lng between -180 and 180),
  radius_meters double precision check (radius_meters > 0 and radius_meters <= 50000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (zone_type = 'box' and min_lat is not null and max_lat is not null and min_lng is not null and max_lng is not null and min_lat <= max_lat and min_lng <= max_lng)
    or
    (zone_type = 'radius' and center_lat is not null and center_lng is not null and radius_meters is not null)
  )
);

create index if not exists app_rider_zones_active_rider_idx
  on public.app_rider_zones(rider_id, active);

alter table public.app_rider_zones enable row level security;
revoke all on public.app_rider_zones from anon, authenticated;
grant all on public.app_rider_zones to service_role;

commit;
