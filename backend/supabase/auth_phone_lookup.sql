-- Apply if resident_platform.sql was already applied before backend-owned OTP was added.
create or replace function public.app_auth_user_by_phone(number text)
returns uuid language sql stable security definer set search_path = '' as $$
 select id from auth.users where phone=number limit 1;
$$;
revoke all on function public.app_auth_user_by_phone(text) from public,anon,authenticated;
grant execute on function public.app_auth_user_by_phone(text) to service_role;
