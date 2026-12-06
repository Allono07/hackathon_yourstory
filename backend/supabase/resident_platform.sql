-- Apply once in Supabase SQL Editor. Dedicated names avoid legacy prototype tables.
begin;
create extension if not exists postgis with schema extensions;
create table public.app_residents (
 id uuid primary key default gen_random_uuid(),
 auth_user_id uuid unique references auth.users(id) on delete set null,
 phone_number text not null unique check (phone_number ~ '^\+[1-9][0-9]{7,14}$'),
 name text not null check (length(trim(name)) between 1 and 120),
 address text not null default '', locality text not null default '',
 street text not null default '', lane text not null default '', pincode text not null default '',
 latitude double precision check (latitude between -90 and 90),
 longitude double precision check (longitude between -180 and 180),
 location extensions.geography(Point,4326) generated always as
 (case when latitude is not null and longitude is not null then extensions.st_setsrid(extensions.st_makepoint(longitude,latitude),4326)::extensions.geography end) stored,
 notification_preference text not null default 'push' check (notification_preference in ('push','call','both','none')),
 communications_enabled boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check ((latitude is null) = (longitude is null))
);
create index on public.app_residents using gist(location);
create table public.app_riders (
 id text primary key check (length(id) between 1 and 80),
 auth_user_id uuid unique references auth.users(id) on delete set null,
 name text not null default '', phone_number text unique,
 vehicle_number text not null default '', enabled boolean not null default true,
 created_at timestamptz not null default now()
);
create table public.app_device_sessions (
 session_id uuid primary key, auth_user_id uuid not null references auth.users(id) on delete cascade,
 installation_id uuid not null, fcm_token text unique, push_enabled boolean not null default false,
 revoked_at timestamptz, last_seen_at timestamptz not null default now(),
 expires_at timestamptz not null, created_at timestamptz not null default now()
);
create index on public.app_device_sessions(auth_user_id) where revoked_at is null;
create table public.app_web_push_subscriptions (
 installation_id uuid primary key,
 resident_id uuid not null references public.app_residents(id) on delete cascade,
 auth_user_id uuid not null references auth.users(id) on delete cascade,
 fcm_token text unique,
 push_enabled boolean not null default false,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index on public.app_web_push_subscriptions(resident_id) where push_enabled;
create table public.app_rider_locations (
 rider_id text primary key references public.app_riders(id) on delete cascade,
 state jsonb not null, received_at timestamptz not null default now()
);
create table public.app_settings (id boolean primary key default true check(id), settings jsonb not null);
create table public.app_alert_claims (
 resident_id uuid primary key references public.app_residents(id) on delete cascade,
 claimed_at timestamptz not null default now()
);
create table public.app_notification_deliveries (
 id bigint generated always as identity primary key,
 resident_id uuid references public.app_residents(id) on delete set null,
 rider_id text, channel text not null, status text not null, detail jsonb,
 created_at timestamptz not null default now()
);
create function public.app_nearby_residents(lat double precision, lng double precision, radius_m double precision)
returns setof public.app_residents language sql stable set search_path = '' as $$
 select * from public.app_residents where extensions.st_dwithin(location,
 extensions.st_setsrid(extensions.st_makepoint(lng,lat),4326)::extensions.geography, radius_m);
$$;
-- Atomic cooldown shared across processes; failed attempts also retain the cooldown.
create function public.app_claim_alert(resident uuid, cooldown_seconds integer)
returns boolean language sql volatile set search_path = '' as $$
 with claimed as (
 insert into public.app_alert_claims(resident_id) values(resident)
 on conflict(resident_id) do update set claimed_at=now()
 where public.app_alert_claims.claimed_at < now() - make_interval(secs=>cooldown_seconds)
 returning 1) select exists(select 1 from claimed);
$$;
-- Auth sign-out deletes auth.sessions; do not keep notifying a revoked Supabase session.
create function public.app_auth_session_active(sid uuid, uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from auth.sessions where id=sid and user_id=uid and (not_after is null or not_after>now()));
$$;
create function public.app_active_devices(uid uuid)
returns setof public.app_device_sessions language sql stable security definer set search_path = '' as $$
 select d.* from public.app_device_sessions d join auth.sessions s on s.id=d.session_id and s.user_id=d.auth_user_id
 where d.auth_user_id=uid and d.revoked_at is null and d.expires_at>now() and (s.not_after is null or s.not_after>now());
$$;
revoke all on function public.app_auth_session_active(uuid,uuid) from public,anon,authenticated;
revoke all on function public.app_active_devices(uuid) from public,anon,authenticated;
grant execute on function public.app_auth_session_active(uuid,uuid) to service_role;
grant execute on function public.app_active_devices(uuid) to service_role;
-- Only the backend service role accesses application tables. Mobile uses authenticated APIs.
do $$ declare t text; begin
 foreach t in array array['app_residents','app_riders','app_device_sessions','app_web_push_subscriptions','app_rider_locations','app_settings','app_alert_claims','app_notification_deliveries'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from anon, authenticated',t);
 execute format('grant all on public.%I to service_role',t);
 end loop;
end $$;
revoke all on function public.app_nearby_residents(double precision,double precision,double precision) from public, anon, authenticated;
revoke all on function public.app_claim_alert(uuid,integer) from public, anon, authenticated;
grant execute on function public.app_nearby_residents(double precision,double precision,double precision) to service_role;
grant execute on function public.app_claim_alert(uuid,integer) to service_role;
create function public.app_auth_user_by_phone(number text)
returns uuid language sql stable security definer set search_path = '' as $$
 select id from auth.users where phone=number limit 1;
$$;
revoke all on function public.app_auth_user_by_phone(text) from public,anon,authenticated;
grant execute on function public.app_auth_user_by_phone(text) to service_role;
commit;
