-- Adds wod_meta: structured (jsonb) representation of a workout's sections/
-- movements, parsed out of raw_text by extract-wod. Used by wod-recommendation
-- and result-history to match movements across WODs. Run this once against an
-- existing database (fresh installs get it from supabase/schema.sql already).

alter table workouts add column wod_meta jsonb;
