-- ROLLBACK for trashbuddy_ai_pilot.sql, rider_zones_auto_assignment.sql,
-- and ai_photo_triage_and_eta.sql.
-- WARNING: This permanently deletes pilot data stored in these six tables and
-- removes any uploaded objects inside the 'service-request-photos' storage bucket.
-- Export/backup any zones, assignments, requests, photos, collection events, and
-- pending confirmations you need before running this. Do not run unless you
-- intend to remove the TrashBuddy AI pilot schema. Table drops do not use
-- CASCADE, so PostgreSQL will stop if another object depends on one of these
-- tables.
begin;

delete from storage.objects where bucket_id = 'service-request-photos';
delete from storage.buckets where id = 'service-request-photos';

drop index if exists public.app_service_requests_open_geo_idx;
drop table if exists public.app_ai_confirmations;
drop table if exists public.app_collection_events;
drop table if exists public.app_service_requests;
drop table if exists public.app_rider_zones;
drop table if exists public.app_rider_streets;
drop table if exists public.app_resident_rider_assignments;

commit;
