-- NOT VALID on rollback preserves historical deliveries and checks new writes.
alter table public.push_deliveries
  drop constraint push_deliveries_kind_check,
  add constraint push_deliveries_kind_check
    check (kind in ('overdue', 'due-today', 'important', 'due-soon', 'daily-plan', 'checkin'));
