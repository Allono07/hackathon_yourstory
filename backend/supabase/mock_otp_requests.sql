-- Temporary manual OTP delivery for all TrashBuddy clients.
-- Run once in Supabase SQL Editor. OTP values are visible only through the
-- authenticated admin endpoint while they are unexpired and unused.
create table if not exists public.app_mock_otp_requests (
  challenge_id uuid primary key default gen_random_uuid(),
  phone_number text not null check (phone_number ~ '^\+[1-9][0-9]{7,14}$'),
  client_id text not null,
  user_type text not null check (user_type in ('resident_web', 'resident_app', 'rider_app')),
  otp_code text not null check (otp_code ~ '^[0-9]{6}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0 and attempts <= 5)
);

create index if not exists app_mock_otp_requests_expiry_idx
  on public.app_mock_otp_requests (expires_at desc)
  where consumed_at is null;
create index if not exists app_mock_otp_requests_phone_created_idx
  on public.app_mock_otp_requests (phone_number, created_at desc);
create index if not exists app_mock_otp_requests_client_active_idx
  on public.app_mock_otp_requests (phone_number, client_id, created_at desc)
  where consumed_at is null;

create or replace function public.app_mock_otp_create_challenge(
  p_phone_number text,
  p_client_id text,
  p_user_type text,
  p_otp_code text,
  p_expires_at timestamptz,
  p_phone_rate_limit integer default 5,
  p_window_minutes integer default 15
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_existing public.app_mock_otp_requests%rowtype;
  v_count integer;
  v_oldest timestamptz;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_phone_number, 0));

  select * into v_existing
  from public.app_mock_otp_requests
  where phone_number = p_phone_number and client_id = p_client_id
  order by created_at desc limit 1;

  if found and v_existing.consumed_at is null and v_existing.expires_at > v_now then
    return jsonb_build_object(
      'allowed', true, 'reused', true, 'challengeId', v_existing.challenge_id,
      'expiresInSeconds', greatest(0, ceil(extract(epoch from (v_existing.expires_at-v_now)))::integer)
    );
  end if;

  select count(*), min(created_at) into v_count, v_oldest
  from public.app_mock_otp_requests
  where phone_number = p_phone_number
    and created_at > v_now - make_interval(mins => p_window_minutes);

  if v_count >= p_phone_rate_limit then
    return jsonb_build_object(
      'allowed', false,
      'retryAfterSeconds', greatest(1, ceil(extract(epoch from (v_oldest + make_interval(mins => p_window_minutes) - v_now)))::integer)
    );
  end if;

  insert into public.app_mock_otp_requests
    (phone_number, client_id, user_type, otp_code, created_at, expires_at, consumed_at, attempts)
  values
    (p_phone_number, p_client_id, p_user_type, p_otp_code, v_now, p_expires_at, null, 0)
  returning challenge_id into v_id;

  return jsonb_build_object(
    'allowed', true, 'reused', false, 'challengeId', v_id,
    'expiresInSeconds', greatest(0, ceil(extract(epoch from (p_expires_at-v_now)))::integer)
  );
end;
$$;

revoke all on function public.app_mock_otp_create_challenge(text,text,text,text,timestamptz,integer,integer) from public, anon, authenticated;
grant execute on function public.app_mock_otp_create_challenge(text,text,text,text,timestamptz,integer,integer) to service_role;

alter table public.app_mock_otp_requests enable row level security;
revoke all on public.app_mock_otp_requests from anon, authenticated;
grant select, insert, update, delete on public.app_mock_otp_requests to service_role;
