-- Targeted ROLLBACK for ai_photo_triage_and_eta.sql only.
-- Keeps app_service_requests, app_rider_zones, app_rider_streets,
-- app_collection_events, and app_resident_rider_assignments intact while removing
-- photo triage columns, geo duplicate index, and the storage bucket.
-- WARNING: Permanently deletes uploaded issue photos and photo/severity metadata.
begin;

delete from storage.objects where bucket_id = 'service-request-photos';
delete from storage.buckets where id = 'service-request-photos';

drop index if exists public.app_service_requests_open_geo_idx;

alter table public.app_service_requests
  drop column if exists duplicate_of,
  drop column if exists ai_summary,
  drop column if exists longitude,
  drop column if exists latitude,
  drop column if exists severity,
  drop column if exists photo_path,
  drop column if exists photo_url;

commit;
