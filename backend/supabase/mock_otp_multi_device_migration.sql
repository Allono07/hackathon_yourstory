-- Upgrade existing one-OTP-per-phone storage to independent one-time challenges
-- per app installation. Run this once in the Supabase SQL Editor.
alter table public.app_mock_otp_requests
  add column if not exists challenge_id uuid default gen_random_uuid();
alter table public.app_mock_otp_requests add column if not exists client_id text;

update public.app_mock_otp_requests
set challenge_id = coalesce(challenge_id, gen_random_uuid()),
    client_id = coalesce(client_id, 'legacy-' || md5(phone_number));
alter table public.app_mock_otp_requests alter column challenge_id set default gen_random_uuid();
alter table public.app_mock_otp_requests alter column challenge_id set not null;
alter table public.app_mock_otp_requests alter column client_id set not null;

do $$
declare pk_name text;
begin
  select c.conname into pk_name
  from pg_constraint c
  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
  where c.conrelid = 'public.app_mock_otp_requests'::regclass
    and c.contype = 'p'
  group by c.conname
  having array_agg(a.attname order by a.attname) = array['phone_number']::name[];
  if pk_name is not null then
    execute format('alter table public.app_mock_otp_requests drop constraint %I', pk_name);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.app_mock_otp_requests'::regclass and contype = 'p'
  ) then
    alter table public.app_mock_otp_requests
      add constraint app_mock_otp_requests_pkey primary key (challenge_id);
  end if;
end $$;

create index if not exists app_mock_otp_requests_expiry_idx
  on public.app_mock_otp_requests (expires_at desc) where consumed_at is null;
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
language plpgsql security definer set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_existing public.app_mock_otp_requests%rowtype;
  v_count integer;
  v_oldest timestamptz;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_phone_number, 0));
  select * into v_existing from public.app_mock_otp_requests
  where phone_number = p_phone_number and client_id = p_client_id
  order by created_at desc limit 1;

  if found and v_existing.consumed_at is null and v_existing.expires_at > v_now then
    return jsonb_build_object('allowed', true, 'reused', true,
      'challengeId', v_existing.challenge_id,
      'expiresInSeconds', greatest(0, ceil(extract(epoch from (v_existing.expires_at-v_now)))::integer));
  end if;

  select count(*), min(created_at) into v_count, v_oldest
  from public.app_mock_otp_requests
  where phone_number = p_phone_number
    and created_at > v_now - make_interval(mins => p_window_minutes);
  if v_count >= p_phone_rate_limit then
    return jsonb_build_object('allowed', false,
      'retryAfterSeconds', greatest(1, ceil(extract(epoch from (v_oldest + make_interval(mins => p_window_minutes) - v_now)))::integer));
  end if;

  insert into public.app_mock_otp_requests
    (phone_number, client_id, user_type, otp_code, created_at, expires_at, consumed_at, attempts)
  values (p_phone_number, p_client_id, p_user_type, p_otp_code, v_now, p_expires_at, null, 0)
  returning challenge_id into v_id;
  return jsonb_build_object('allowed', true, 'reused', false, 'challengeId', v_id,
    'expiresInSeconds', greatest(0, ceil(extract(epoch from (p_expires_at-v_now)))::integer));
end;
$$;

revoke all on function public.app_mock_otp_create_challenge(text,text,text,text,timestamptz,integer,integer) from public, anon, authenticated;
grant execute on function public.app_mock_otp_create_challenge(text,text,text,text,timestamptz,integer,integer) to service_role;
