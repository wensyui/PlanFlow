-- PlanFlow P1-1 Web Push schema draft.
-- DO NOT EXECUTE without explicit authorization. Review in a staging project
-- first, take a backup, and use the rollback file if validation fails.
--
-- Ownership model:
--   * user_id always comes from the verified Supabase JWT on the server.
--   * endpoint is globally unique; it must never silently move between users.
--   * push_deliveries is written only by the Cron/service-role dispatcher.

begin;

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  user_agent text,
  timezone text not null default 'UTC',
  enabled boolean not null default true,
  failure_count integer not null default 0,
  last_sent_at timestamptz,
  last_error text,
  consent_version text not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  constraint push_subscriptions_endpoint_unique unique (endpoint),
  constraint push_subscriptions_failure_count_check check (failure_count >= 0),
  constraint push_subscriptions_endpoint_length_check check (char_length(endpoint) between 1 and 2048),
  constraint push_subscriptions_consent_version_check check (char_length(consent_version) between 1 and 40)
);

create table if not exists public.push_deliveries (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.push_subscriptions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id text not null,
  kind text not null,
  local_date date not null,
  status text not null default 'pending',
  attempts integer not null default 0,
  last_attempt_at timestamptz,
  next_attempt_at timestamptz,
  sent_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  constraint push_deliveries_dedup_unique unique (subscription_id, task_id, kind, local_date),
  constraint push_deliveries_status_check check (status in ('pending', 'sent', 'failed', 'invalid')),
  constraint push_deliveries_attempts_check check (attempts >= 0),
  constraint push_deliveries_kind_check check (kind in ('overdue', 'due-today', 'important'))
);

create index if not exists push_subscriptions_user_enabled_idx
  on public.push_subscriptions (user_id, enabled);

create index if not exists push_subscriptions_enabled_idx
  on public.push_subscriptions (enabled, failure_count);

create index if not exists push_deliveries_next_attempt_idx
  on public.push_deliveries (status, next_attempt_at);

create index if not exists push_deliveries_user_date_idx
  on public.push_deliveries (user_id, local_date);

alter table public.push_subscriptions enable row level security;
alter table public.push_deliveries enable row level security;

drop policy if exists "push_subscriptions_select_own" on public.push_subscriptions;
create policy "push_subscriptions_select_own"
  on public.push_subscriptions for select
  using (auth.uid() = user_id);

drop policy if exists "push_subscriptions_insert_own" on public.push_subscriptions;
create policy "push_subscriptions_insert_own"
  on public.push_subscriptions for insert
  with check (auth.uid() = user_id);

drop policy if exists "push_subscriptions_update_own" on public.push_subscriptions;
create policy "push_subscriptions_update_own"
  on public.push_subscriptions for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "push_subscriptions_delete_own" on public.push_subscriptions;
create policy "push_subscriptions_delete_own"
  on public.push_subscriptions for delete
  using (auth.uid() = user_id);

-- The authenticated browser role may manage its own subscriptions, but not
-- delivery history. The service role (Cron dispatcher) bypasses RLS.
-- Supabase projects can pre-grant table privileges through default ACLs, so
-- revoke direct privileges from every client role before granting only what
-- the server code uses.
revoke all on table public.push_subscriptions from public;
revoke all on table public.push_subscriptions from anon;
revoke all on table public.push_subscriptions from authenticated;
revoke all on table public.push_subscriptions from service_role;

revoke all on table public.push_deliveries from public;
revoke all on table public.push_deliveries from anon;
revoke all on table public.push_deliveries from authenticated;
revoke all on table public.push_deliveries from service_role;

grant usage on schema public to authenticated, service_role;

-- Browser user: manage only its own subscription rows (RLS also applies).
grant select, insert, update, delete
  on table public.push_subscriptions
  to authenticated;

-- Dispatcher: read/update subscriptions and delete invalid ones.
grant select, update, delete
  on table public.push_subscriptions
  to service_role;

-- Dispatcher: dedupe, claim, and update deliveries. No DELETE is granted.
grant select, insert, update
  on table public.push_deliveries
  to service_role;

commit;

-- Cleanup strategy (run manually or from a separately authorized maintenance
-- task, never from the browser):
--   delete from public.push_deliveries
--    where created_at < now() - interval '90 days';
--   delete from public.push_deliveries
--    where subscription_id not in (select id from public.push_subscriptions);
--
-- Verification (read-only, after an authorized migration):
--   select column_name, data_type, is_nullable
--     from information_schema.columns
--    where table_schema = 'public'
--      and table_name in ('push_subscriptions', 'push_deliveries')
--    order by table_name, ordinal_position;
--   select indexname, indexdef from pg_indexes
--    where schemaname = 'public' and tablename like 'push_%';
--   select polname, cmd from pg_policies
--    where schemaname = 'public' and tablename = 'push_subscriptions';
