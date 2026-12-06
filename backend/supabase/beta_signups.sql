-- Run in Supabase SQL editor
create table if not exists public.beta_signups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null unique,
  location text not null,
  pincode text not null,
  created_at timestamptz not null default now()
);

create index if not exists beta_signups_created_at_idx on public.beta_signups (created_at desc);

-- Optional: only needed if you use SUPABASE_PUBLISHABLE_KEY on the server instead of the secret key.
-- The backend uses SUPABASE_SECRET_KEY by default (bypasses RLS). If you switch to publishable only:
-- alter table public.beta_signups enable row level security;
-- create policy "allow_beta_insert" on public.beta_signups for insert with check (true);
