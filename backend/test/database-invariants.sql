-- Run against an isolated database after resident_platform.sql.
begin;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111');
insert into public.app_residents(id,auth_user_id,phone_number,name,latitude,longitude)
values ('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','+919876543210','Test resident',12.97,77.59);
do $$ begin
 if (select count(*) from public.app_nearby_residents(12.97,77.59,50))<>1 then raise exception 'Nearby resident missing';end if;
 if (select count(*) from public.app_nearby_residents(13,78,50))<>0 then raise exception 'Far resident returned';end if;
 if not public.app_claim_alert('22222222-2222-4222-8222-222222222222',180) then raise exception 'Initial claim failed';end if;
 if public.app_claim_alert('22222222-2222-4222-8222-222222222222',180) then raise exception 'Duplicate alert allowed';end if;
 if has_table_privilege('anon','public.app_residents','SELECT') then raise exception 'Anonymous PII access';end if;
 if has_table_privilege('authenticated','public.app_device_sessions','UPDATE') then raise exception 'Mobile session bypass';end if;
 if has_function_privilege('authenticated','public.app_claim_alert(uuid,integer)','EXECUTE') then raise exception 'Mobile cooldown bypass';end if;
 begin
  insert into public.app_residents(phone_number,name) values ('+919876543210','Duplicate');
  raise exception 'Duplicate phone allowed';
 exception when unique_violation then null;end;
 begin
  insert into public.app_residents(phone_number,name,latitude,longitude) values ('+919876543211','Invalid',91,77);
  raise exception 'Invalid latitude allowed';
 exception when check_violation then null;end;
end $$;
rollback;
begin;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111');
insert into auth.sessions(id,user_id) values ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111');
insert into public.app_device_sessions(session_id,auth_user_id,installation_id,expires_at)
values ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444',now()+interval '30 days');
do $$ begin
 if (select count(*) from public.app_active_devices('11111111-1111-4111-8111-111111111111'))<>1 then raise exception 'Active device missing';end if;
end $$;
delete from auth.sessions;
do $$ begin
 if exists(select 1 from public.app_active_devices('11111111-1111-4111-8111-111111111111')) then raise exception 'Signed-out device still eligible';end if;
end $$;
rollback;
