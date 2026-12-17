begin;
drop function if exists public.publish_deepseek_rates(jsonb,timestamptz);
alter table public.ai_provider_configs drop column if exists locked_edition, drop column if exists price_mode;
drop table if exists public.ai_deepseek_rates;
-- Retain increased precision on historical usage to avoid irreversible rounding.
commit;
