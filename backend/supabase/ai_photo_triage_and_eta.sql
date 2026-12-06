-- TrashBuddy AI upgrades: persistent photo triage, severity, coordinates,
-- duplicate linking, and private photo storage bucket for service requests.
begin;

alter table public.app_service_requests
  add column if not exists photo_url text,
  add column if not exists photo_path text,
  add column if not exists severity text check (severity in ('low', 'medium', 'high', 'critical')),
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists ai_summary text,
  add column if not exists duplicate_of uuid references public.app_service_requests(id) on delete set null;

create index if not exists app_service_requests_open_geo_idx
  on public.app_service_requests(status, latitude, longitude)
  where latitude is not null and longitude is not null;

-- Private storage bucket for resident issue photos (5 MB max per object).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'service-request-photos',
  'service-request-photos',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

commit;
