-- PlanFlow v2 full schema.
-- Use this for new Supabase projects. Existing phase-1 databases can run
-- supabase/migrations/20261202_phase2_sync.sql instead.
-- Safe to re-run; it does not delete, truncate or overwrite user data.
-- Run this in the Supabase SQL Editor.

begin;

alter table if exists public.user_projects
  add column if not exists version bigint not null default 1;

create table if not exists public.user_projects (
  user_id uuid primary key references auth.users(id) on delete cascade,
  projects jsonb not null default '[]'::jsonb,
  version bigint not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.user_projects enable row level security;

drop policy if exists "Users can read their own projects" on public.user_projects;
create policy "Users can read their own projects"
  on public.user_projects for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own projects" on public.user_projects;
create policy "Users can insert their own projects"
  on public.user_projects for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own projects" on public.user_projects;
create policy "Users can update their own projects"
  on public.user_projects for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Keep direct table privileges narrow. The RPC is the supported write path.
revoke all on table public.user_projects from public;
grant usage on schema public to authenticated;
grant select, insert, update on table public.user_projects to authenticated;

create or replace function public.planflow_touch_row()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.version := 1;
  else
    new.version := coalesce(old.version, 0) + 1;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists planflow_touch_row on public.user_projects;
create trigger planflow_touch_row
before insert or update on public.user_projects
for each row execute function public.planflow_touch_row();

create or replace function public.save_user_projects(
  p_projects jsonb,
  p_base_version bigint
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.user_projects%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_projects is null or jsonb_typeof(p_projects) <> 'array' then
    raise exception 'projects must be a JSON array' using errcode = '22023';
  end if;
  if p_base_version is null or p_base_version < 0 then
    raise exception 'base version must be non-negative' using errcode = '22023';
  end if;

  -- First save for a user with no row.
  insert into public.user_projects (user_id, projects)
  values (v_uid, p_projects)
  on conflict (user_id) do nothing
  returning * into v_row;

  if found then
    return jsonb_build_object(
      'saved', true,
      'projects', v_row.projects,
      'version', v_row.version,
      'updated_at', v_row.updated_at
    );
  end if;

  -- Compare-and-swap: only write if the caller based its edit on the current version.
  update public.user_projects
     set projects = p_projects
   where user_id = v_uid
     and version = p_base_version
  returning * into v_row;

  if found then
    return jsonb_build_object(
      'saved', true,
      'projects', v_row.projects,
      'version', v_row.version,
      'updated_at', v_row.updated_at
    );
  end if;

  -- Stale base: return the current remote document and let the client merge.
  select * into v_row
    from public.user_projects
   where user_id = v_uid;

  if not found then
    raise exception 'user_projects row missing after conflict' using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'saved', false,
    'projects', v_row.projects,
    'version', v_row.version,
    'updated_at', v_row.updated_at
  );
end;
$$;

revoke all on function public.save_user_projects(jsonb, bigint) from public;
revoke all on function public.save_user_projects(jsonb, bigint) from anon;
grant execute on function public.save_user_projects(jsonb, bigint) to authenticated;

-- Realtime is required for cross-device updates. Add only if missing.
do $$
begin
  if not exists (
    select 1
      from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'user_projects'
  ) then
    alter publication supabase_realtime add table public.user_projects;
  end if;
end;
$$;

commit;

-- Verification queries (run separately after this migration):
--
-- select column_name, data_type, column_default, is_nullable
--   from information_schema.columns
--  where table_schema = 'public' and table_name = 'user_projects'
--  order by ordinal_position;
--
-- select proname, prosecdef
--   from pg_proc p
--   join pg_namespace n on n.oid = p.pronamespace
--  where n.nspname = 'public' and proname = 'save_user_projects';
--
-- select relrowsecurity
--   from pg_class c
--   join pg_namespace n on n.oid = c.relnamespace
--  where n.nspname = 'public' and c.relname = 'user_projects';
--
-- select polname, cmd
--   from pg_policies
--  where schemaname = 'public' and tablename = 'user_projects';
--
-- select pubname, schemaname, tablename
--   from pg_publication_tables
--  where pubname = 'supabase_realtime' and tablename = 'user_projects';
