begin;
create table public.ai_deepseek_rates (
  id uuid primary key default gen_random_uuid(),
  effective_at timestamptz not null unique,
  checked_at timestamptz not null,
  rates jsonb not null check (jsonb_typeof(rates)='object')
);
alter table public.ai_deepseek_rates enable row level security;
revoke all on public.ai_deepseek_rates from public, anon, authenticated;
grant select,insert,update on public.ai_deepseek_rates to service_role;

alter table public.ai_provider_configs
  add column price_mode text not null default 'manual' check(price_mode in ('manual','locked','official')),
  add column locked_edition uuid references public.ai_deepseek_rates(id),
  add constraint ai_locked_edition_check check((price_mode='locked')=(locked_edition is not null));
-- Existing hand-entered tariffs remain in effect until their owner opts in.
alter table public.ai_provider_configs alter column price_mode set default 'official';

alter table public.ai_usage_daily alter column known_cost_cny type numeric(26,12);

alter table public.ai_usage_events
  alter column input_cost_cny type numeric(24,12),
  alter column cached_input_cost_cny type numeric(24,12),
  alter column output_cost_cny type numeric(24,12),
  alter column total_cost_cny type numeric(24,12);

create function public.publish_deepseek_rates(p_rates jsonb,p_checked timestamptz)
returns setof public.ai_deepseek_rates language plpgsql security invoker set search_path = public as $$
declare latest public.ai_deepseek_rates%rowtype;
begin
  perform pg_advisory_xact_lock(hashtext('planflow_deepseek_prices'));
  select * into latest from public.ai_deepseek_rates order by effective_at desc limit 1;
  if latest.checked_at >= p_checked then
    return next latest;
  elsif latest.rates=p_rates then
    return query update public.ai_deepseek_rates set checked_at=p_checked where id=latest.id returning *;
  else
    return query insert into public.ai_deepseek_rates(effective_at,checked_at,rates)
      values(p_checked,p_checked,p_rates) returning *;
  end if;
end $$;
revoke all on function public.publish_deepseek_rates(jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.publish_deepseek_rates(jsonb,timestamptz) to service_role;
commit;
