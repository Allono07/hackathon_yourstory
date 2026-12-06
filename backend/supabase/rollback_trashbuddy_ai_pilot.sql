-- ROLLBACK for trashbuddy_ai_pilot.sql and rider_zones_auto_assignment.sql.
-- WARNING: This permanently deletes pilot data stored in these six tables.
-- Export/backup any zones, assignments, requests, collection events, and
-- pending confirmations you need before running this. Do not run unless you
-- intend to remove the TrashBuddy AI pilot schema. This script does not use
-- CASCADE, so PostgreSQL will stop if another object depends on one of these
-- tables.
begin;

drop table if exists public.app_ai_confirmations;
drop table if exists public.app_collection_events;
drop table if exists public.app_service_requests;
drop table if exists public.app_rider_zones;
drop table if exists public.app_rider_streets;
drop table if exists public.app_resident_rider_assignments;

commit;
