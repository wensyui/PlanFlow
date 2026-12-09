-- Rollback for P1-3A1-1 AI configuration, pricing and usage tables.
-- DO NOT EXECUTE without explicit authorization and a verified backup.
-- Drops dependent tables before provider configs.

begin;

drop table if exists public.ai_usage_daily;
drop table if exists public.ai_usage_events;
drop table if exists public.ai_usage_rollup_days;
drop table if exists public.ai_model_pricing;
drop table if exists public.ai_provider_configs;

drop function if exists public.planflow_ai_touch_updated_at();

commit;
