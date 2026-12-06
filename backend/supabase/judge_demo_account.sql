-- Hardcoded hackathon judge demo data for phone +911234567890 (OTP: 1122).
-- Note: mobileAuthRoutes.js also auto-provisions this record on first judge OTP login.
begin;

insert into public.app_riders (id, name, phone_number, vehicle_number, enabled)
values ('KA123', 'Judge Demo Rider', '+911234567890', 'KA123', true)
on conflict (id) do update
set phone_number = excluded.phone_number,
    vehicle_number = excluded.vehicle_number,
    enabled = true,
    updated_at = now();

insert into public.app_rider_streets (rider_id, street_name, locality, active)
values
  ('KA123', '2nd Cross, Bharathi Layout', 'SG Palya', true),
  ('KA123', '1st Cross, Bharathi Layout', 'SG Palya', true),
  ('KA123', 'Church Street', 'MG Road', true)
on conflict (rider_id, street_name, locality) do nothing;

insert into public.app_residents (
  name, phone_number, address, street, lane, locality, pincode,
  latitude, longitude, notification_preference, communications_enabled, web_calls_enabled
)
values (
  'Judge Reviewer',
  '+911234567890',
  '12, 2nd Cross, Bharathi Layout',
  '2nd Cross',
  'Bharathi Layout',
  'SG Palya',
  '560029',
  12.933529,
  77.608091,
  'both',
  true,
  true
)
on conflict (phone_number) do nothing;

insert into public.app_resident_rider_assignments (resident_id, rider_id, assigned_by)
select r.id, 'KA123', 'judge_demo'
from public.app_residents r
where r.phone_number = '+911234567890'
on conflict (resident_id) do update
set rider_id = excluded.rider_id,
    assigned_by = 'judge_demo',
    updated_at = now();

commit;
