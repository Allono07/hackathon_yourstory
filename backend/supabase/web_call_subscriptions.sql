-- Apply once before deploying the resident web app.
alter table public.app_residents add column if not exists web_calls_enabled boolean not null default false;
alter table public.app_residents add column if not exists web_call_consent_at timestamptz;
