-- PlanFlow P1-3A2: manual usage provenance.
-- DO NOT EXECUTE without explicit authorization and a verified backup.
--
-- This migration is additive and only touches the AI usage ledger.
-- It does not modify user_projects, Push tables, Realtime or sync functions.

begin;

-- Manual backfill is a distinct source from provider-reported and estimated
-- values. Existing A1 rows remain valid.
alter table public.ai_usage_events
  drop constraint if exists ai_usage_events_usage_source_check;

alter table public.ai_usage_events
  add constraint ai_usage_events_usage_source_check
  check (usage_source in ('provider', 'estimated', 'unknown', 'manual'));

-- Preserve manual request counts in the long-lived UTC aggregate.
alter table public.ai_usage_daily
  add column if not exists manual_usage_requests bigint not null default 0;

alter table public.ai_usage_daily
  drop constraint if exists ai_usage_daily_manual_count_check;

alter table public.ai_usage_daily
  add constraint ai_usage_daily_manual_count_check
  check (manual_usage_requests >= 0);

-- Corrections are append-only audit actions: void a manual row instead of
-- editing or deleting it. Voided rows are excluded from aggregation.
alter table public.ai_usage_events
  add column if not exists voided_at timestamptz;

alter table public.ai_usage_events
  add column if not exists voided_reason text;

alter table public.ai_usage_events
  drop constraint if exists ai_usage_events_voided_reason_length_check;

alter table public.ai_usage_events
  add constraint ai_usage_events_voided_reason_length_check
  check (voided_reason is null or char_length(voided_reason) <= 500);

grant update on table public.ai_usage_events to service_role;

commit;
