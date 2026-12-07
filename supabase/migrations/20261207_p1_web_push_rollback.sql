-- Rollback for the P1-1 Web Push schema draft.
-- DO NOT EXECUTE without explicit authorization and a verified backup.
-- Dropping push_deliveries first is required by the foreign key.

begin;

drop table if exists public.push_deliveries;
drop table if exists public.push_subscriptions;

commit;
