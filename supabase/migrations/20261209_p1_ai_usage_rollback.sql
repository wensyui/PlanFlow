-- Rollback for P1-3A2 manual usage provenance.
-- DO NOT EXECUTE without explicit authorization and a verified backup.
--
-- This rollback preserves rows but folds manual provenance into estimated:
-- manual usage events remain, but their source marker is converted.
-- Daily manual counters are merged into estimated counters before the column
-- is removed.

begin;

-- Remove the correction columns and the extra update privilege added in A2.
revoke update on table public.ai_usage_events from service_role;
alter table public.ai_usage_events
  drop constraint if exists ai_usage_events_voided_reason_length_check;
alter table public.ai_usage_events
  drop column if exists voided_reason;
alter table public.ai_usage_events
  drop column if exists voided_at;

update public.ai_usage_events
set usage_source = 'estimated'
where usage_source = 'manual';

alter table public.ai_usage_events
  drop constraint if exists ai_usage_events_usage_source_check;

alter table public.ai_usage_events
  add constraint ai_usage_events_usage_source_check
  check (usage_source in ('provider', 'estimated', 'unknown'));

update public.ai_usage_daily
set estimated_usage_requests = estimated_usage_requests + manual_usage_requests,
    manual_usage_requests = 0
where manual_usage_requests <> 0;

alter table public.ai_usage_daily
  drop constraint if exists ai_usage_daily_manual_count_check;

alter table public.ai_usage_daily
  drop column if exists manual_usage_requests;

commit;
