-- PlanFlow P1-3A1-1: AI configuration, pricing, usage ledger and retention state.
-- DO NOT EXECUTE without explicit authorization, a staging check and a backup.
--
-- Boundary:
--   * ai_provider_configs / ai_model_pricing are accessed only by service-role
--     Functions. API keys are ciphertext; plaintext never reaches the database.
--   * ai_usage_events keeps six months of raw detail for authenticated users.
--   * ai_usage_daily is an idempotent, long-lived UTC-date aggregate.
--   * ai_usage_rollup_days records whether a UTC date may be cleaned.
--   * No table in this file is added to supabase_realtime and user_projects is
--     not modified.

begin;

-- ---------------------------------------------------------------------------
-- AI provider configurations
-- ---------------------------------------------------------------------------

create table if not exists public.ai_provider_configs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  protocol text not null,
  base_url text not null,
  default_model_id text not null default '',
  api_key_ciphertext text not null,
  api_key_iv text not null,
  api_key_version text not null,
  api_key_last4 text not null default '',
  key_updated_at timestamptz not null default now(),
  is_default boolean not null default false,
  enabled boolean not null default true,
  last_test_status text not null default 'untested',
  last_test_at timestamptz,
  last_test_error text,
  last_test_latency_ms integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_provider_configs_name_length_check
    check (char_length(name) between 1 and 80),
  constraint ai_provider_configs_protocol_check
    check (protocol in ('openai_compatible', 'native_openai', 'native_anthropic')),
  constraint ai_provider_configs_base_url_length_check
    check (char_length(base_url) between 1 and 2048),
  constraint ai_provider_configs_base_url_https_check
    check (base_url like 'https://%'),
  constraint ai_provider_configs_model_length_check
    check (char_length(default_model_id) <= 200),
  constraint ai_provider_configs_ciphertext_check
    check (char_length(api_key_ciphertext) > 0 and char_length(api_key_iv) > 0),
  constraint ai_provider_configs_key_version_length_check
    check (char_length(api_key_version) between 1 and 32),
  constraint ai_provider_configs_key_last4_length_check
    check (char_length(api_key_last4) <= 8),
  constraint ai_provider_configs_test_status_check
    check (last_test_status in ('untested', 'ok', 'failed')),
  constraint ai_provider_configs_test_error_length_check
    check (last_test_error is null or char_length(last_test_error) <= 500),
  constraint ai_provider_configs_test_latency_check
    check (last_test_latency_ms is null or last_test_latency_ms >= 0)
);

create index if not exists ai_provider_configs_user_created_idx
  on public.ai_provider_configs (user_id, created_at desc);

create unique index if not exists ai_provider_configs_one_default_idx
  on public.ai_provider_configs (user_id)
  where is_default;

-- ---------------------------------------------------------------------------
-- AI model pricing (user-owned, immutable historical versions)
-- ---------------------------------------------------------------------------

create table if not exists public.ai_model_pricing (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider_config_id uuid not null
    references public.ai_provider_configs(id) on delete cascade,
  model text not null,
  currency text not null default 'CNY',
  input_price_per_million numeric(18,8) not null,
  cached_input_price_per_million numeric(18,8),
  output_price_per_million numeric(18,8) not null,
  fx_rate_to_cny numeric(18,8) not null default 1,
  fx_rate_date date,
  pricing_version text not null,
  effective_from timestamptz not null default now(),
  effective_to timestamptz,
  created_at timestamptz not null default now(),
  constraint ai_model_pricing_model_length_check
    check (char_length(model) between 1 and 200),
  constraint ai_model_pricing_currency_check
    check (currency in ('CNY', 'USD')),
  constraint ai_model_pricing_input_price_check
    check (input_price_per_million >= 0),
  constraint ai_model_pricing_cached_price_check
    check (cached_input_price_per_million is null or cached_input_price_per_million >= 0),
  constraint ai_model_pricing_output_price_check
    check (output_price_per_million >= 0),
  constraint ai_model_pricing_fx_check
    check (
      (currency = 'CNY' and fx_rate_to_cny = 1)
      or (currency = 'USD' and fx_rate_to_cny > 0)
    ),
  constraint ai_model_pricing_version_length_check
    check (char_length(pricing_version) between 1 and 80),
  constraint ai_model_pricing_effective_check
    check (effective_to is null or effective_to > effective_from),
  constraint ai_model_pricing_version_unique
    unique (provider_config_id, model, pricing_version),
  constraint ai_model_pricing_effective_unique
    unique (provider_config_id, model, effective_from)
);

create index if not exists ai_model_pricing_lookup_idx
  on public.ai_model_pricing (user_id, provider_config_id, model, effective_from desc);

create unique index if not exists ai_model_pricing_one_active_idx
  on public.ai_model_pricing (provider_config_id, model)
  where effective_to is null;

-- ---------------------------------------------------------------------------
-- Raw usage events: six-month retention window
-- ---------------------------------------------------------------------------

create table if not exists public.ai_usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null unique,
  provider_config_id uuid
    references public.ai_provider_configs(id) on delete set null,
  provider_key text not null,
  provider_name text not null,
  protocol text not null,
  model text not null,
  feature text not null,
  status text not null,
  input_tokens integer,
  cached_input_tokens integer,
  output_tokens integer,
  total_tokens integer,
  usage_source text not null,
  pricing_id uuid
    references public.ai_model_pricing(id) on delete set null,
  pricing_version text,
  price_currency text,
  input_price_per_million numeric(18,8),
  cached_input_price_per_million numeric(18,8),
  output_price_per_million numeric(18,8),
  fx_rate_to_cny numeric(18,8),
  input_cost_cny numeric(14,6),
  cached_input_cost_cny numeric(14,6),
  output_cost_cny numeric(14,6),
  total_cost_cny numeric(14,6),
  cost_status text not null,
  latency_ms integer,
  error_code text,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint ai_usage_events_provider_key_length_check
    check (char_length(provider_key) between 1 and 64),
  constraint ai_usage_events_provider_name_length_check
    check (char_length(provider_name) between 1 and 80),
  constraint ai_usage_events_protocol_check
    check (protocol in ('openai_compatible', 'native_openai', 'native_anthropic')),
  constraint ai_usage_events_model_length_check
    check (char_length(model) between 1 and 200),
  constraint ai_usage_events_feature_check
    check (feature in ('query', 'review', 'risk', 'breakdown', 'daily-plan', 'mutate', 'config_test')),
  constraint ai_usage_events_status_check
    check (status in ('success', 'invalid_output', 'provider_error', 'timeout')),
  constraint ai_usage_events_input_tokens_check
    check (input_tokens is null or input_tokens >= 0),
  constraint ai_usage_events_cached_tokens_check
    check (cached_input_tokens is null or cached_input_tokens >= 0),
  constraint ai_usage_events_output_tokens_check
    check (output_tokens is null or output_tokens >= 0),
  constraint ai_usage_events_total_tokens_check
    check (total_tokens is null or total_tokens >= 0),
  constraint ai_usage_events_usage_source_check
    check (usage_source in ('provider', 'estimated', 'unknown')),
  constraint ai_usage_events_price_currency_check
    check (price_currency is null or price_currency in ('CNY', 'USD')),
  constraint ai_usage_events_cost_status_check
    check (cost_status in ('estimated', 'unknown')),
  constraint ai_usage_events_costs_check
    check (
      (input_cost_cny is null or input_cost_cny >= 0)
      and (cached_input_cost_cny is null or cached_input_cost_cny >= 0)
      and (output_cost_cny is null or output_cost_cny >= 0)
      and (total_cost_cny is null or total_cost_cny >= 0)
    ),
  constraint ai_usage_events_latency_check
    check (latency_ms is null or latency_ms >= 0),
  constraint ai_usage_events_error_code_length_check
    check (error_code is null or char_length(error_code) <= 100)
);

create index if not exists ai_usage_events_user_time_idx
  on public.ai_usage_events (user_id, occurred_at desc);

create index if not exists ai_usage_events_time_idx
  on public.ai_usage_events (occurred_at);

-- ---------------------------------------------------------------------------
-- Long-lived UTC-date aggregate
-- ---------------------------------------------------------------------------

create table if not exists public.ai_usage_daily (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_date date not null,
  provider_key text not null,
  provider_config_id uuid
    references public.ai_provider_configs(id) on delete set null,
  provider_name text not null,
  model text not null,
  feature text not null,
  requests bigint not null default 0,
  failed_requests bigint not null default 0,
  invalid_output_requests bigint not null default 0,
  unknown_usage_requests bigint not null default 0,
  estimated_usage_requests bigint not null default 0,
  unknown_cost_requests bigint not null default 0,
  input_tokens bigint not null default 0,
  cached_input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  total_tokens bigint not null default 0,
  known_cost_cny numeric(18,6) not null default 0,
  generated_at timestamptz not null default now(),
  primary key (user_id, usage_date, provider_key, model, feature),
  constraint ai_usage_daily_provider_key_length_check
    check (char_length(provider_key) between 1 and 64),
  constraint ai_usage_daily_provider_name_length_check
    check (char_length(provider_name) between 1 and 80),
  constraint ai_usage_daily_model_length_check
    check (char_length(model) between 1 and 200),
  constraint ai_usage_daily_feature_check
    check (feature in ('query', 'review', 'risk', 'breakdown', 'daily-plan', 'mutate', 'config_test')),
  constraint ai_usage_daily_counts_check
    check (
      requests >= 0
      and failed_requests >= 0
      and invalid_output_requests >= 0
      and unknown_usage_requests >= 0
      and estimated_usage_requests >= 0
      and unknown_cost_requests >= 0
    ),
  constraint ai_usage_daily_tokens_check
    check (
      input_tokens >= 0
      and cached_input_tokens >= 0
      and output_tokens >= 0
      and total_tokens >= 0
    ),
  constraint ai_usage_daily_cost_check
    check (known_cost_cny >= 0)
);

create index if not exists ai_usage_daily_date_idx
  on public.ai_usage_daily (usage_date);

-- ---------------------------------------------------------------------------
-- Rollup / cleanup state. Not user-facing.
-- ---------------------------------------------------------------------------

create table if not exists public.ai_usage_rollup_days (
  usage_date date primary key,
  status text not null default 'running',
  attempts integer not null default 0,
  source_events bigint not null default 0,
  aggregated_rows bigint not null default 0,
  cleaned_events bigint not null default 0,
  last_error text,
  started_at timestamptz,
  completed_at timestamptz,
  cleaned_at timestamptz,
  constraint ai_usage_rollup_days_status_check
    check (status in ('running', 'completed', 'failed', 'cleaned')),
  constraint ai_usage_rollup_days_counts_check
    check (
      attempts >= 0
      and source_events >= 0
      and aggregated_rows >= 0
      and cleaned_events >= 0
    ),
  constraint ai_usage_rollup_days_error_length_check
    check (last_error is null or char_length(last_error) <= 500)
);

-- ---------------------------------------------------------------------------
-- updated_at trigger for provider configs
-- ---------------------------------------------------------------------------

create or replace function public.planflow_ai_touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists ai_provider_configs_touch_updated_at on public.ai_provider_configs;
create trigger ai_provider_configs_touch_updated_at
before update on public.ai_provider_configs
for each row execute function public.planflow_ai_touch_updated_at();

-- ---------------------------------------------------------------------------
-- RLS and privileges
-- ---------------------------------------------------------------------------

alter table public.ai_provider_configs enable row level security;
alter table public.ai_model_pricing enable row level security;
alter table public.ai_usage_events enable row level security;
alter table public.ai_usage_daily enable row level security;
alter table public.ai_usage_rollup_days enable row level security;

-- Provider configs and prices are never read directly by browsers: Functions
-- decrypt keys and return safe DTOs only.
revoke all on table public.ai_provider_configs from public;
revoke all on table public.ai_provider_configs from anon;
revoke all on table public.ai_provider_configs from authenticated;
revoke all on table public.ai_provider_configs from service_role;

revoke all on table public.ai_model_pricing from public;
revoke all on table public.ai_model_pricing from anon;
revoke all on table public.ai_model_pricing from authenticated;
revoke all on table public.ai_model_pricing from service_role;

-- Raw usage events: users may read their own rows but never write them.
revoke all on table public.ai_usage_events from public;
revoke all on table public.ai_usage_events from anon;
revoke all on table public.ai_usage_events from authenticated;
revoke all on table public.ai_usage_events from service_role;

drop policy if exists "ai_usage_events_select_own" on public.ai_usage_events;
create policy "ai_usage_events_select_own"
  on public.ai_usage_events for select
  using (auth.uid() = user_id);

-- Long-lived daily aggregates: read-only for their owner.
revoke all on table public.ai_usage_daily from public;
revoke all on table public.ai_usage_daily from anon;
revoke all on table public.ai_usage_daily from authenticated;
revoke all on table public.ai_usage_daily from service_role;

drop policy if exists "ai_usage_daily_select_own" on public.ai_usage_daily;
create policy "ai_usage_daily_select_own"
  on public.ai_usage_daily for select
  using (auth.uid() = user_id);

-- Rollup state is operations-only.
revoke all on table public.ai_usage_rollup_days from public;
revoke all on table public.ai_usage_rollup_days from anon;
revoke all on table public.ai_usage_rollup_days from authenticated;
revoke all on table public.ai_usage_rollup_days from service_role;

grant usage on schema public to authenticated, service_role;

grant select, insert, update, delete
  on table public.ai_provider_configs to service_role;

grant select, insert, update
  on table public.ai_model_pricing to service_role;

grant select on table public.ai_usage_events to authenticated;
grant insert on table public.ai_usage_events to service_role;
-- Maintenance may count and delete old raw rows only after rollup verification.
grant select, delete on table public.ai_usage_events to service_role;

grant select on table public.ai_usage_daily to authenticated;
-- Rollup replaces UTC-date aggregate rows idempotently.
grant select, insert, update, delete on table public.ai_usage_daily to service_role;

grant select, insert, update
  on table public.ai_usage_rollup_days to service_role;

comment on table public.ai_usage_events is
  'Raw AI usage detail. Keep six months; cleanup only after ai_usage_rollup_days is completed and source count matches.';
comment on table public.ai_usage_daily is
  'Long-lived AI usage aggregate by UTC date, user, provider key, model and feature. Replace rows idempotently on rollup.';
comment on table public.ai_usage_rollup_days is
  'Per-UTC-date rollup and cleanup state. Cleanup must be atomic and blocked on failed or changed rollups.';

commit;
