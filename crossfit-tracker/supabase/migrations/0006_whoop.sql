-- WHOOP integration: OAuth tokens per user, plus the WHOOP session matched to a
-- logged result. Run this once against an existing database (fresh installs get
-- it from supabase/schema.sql already).

-- RLS is enabled with no policies on purpose: tokens are only read and written
-- server-side with the secret key (SUPABASE_SECRET_KEY), never from the browser.
create table whoop_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  access_token text not null,
  refresh_token text not null,
  expires_at timestamptz not null,
  scope text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table whoop_connections enable row level security;

-- WHOOP workout (v2 UUID) matched to the result, and a summary of its metrics
-- (strain, heart rate, time in zones), see lib/whoop-summary.ts.
alter table results add column whoop_workout_id text;
alter table results add column whoop_data jsonb;
