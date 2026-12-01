-- PlanFlow v1: one JSON document per authenticated user.
-- Run this in Supabase SQL Editor.
create table if not exists public.user_projects (
  user_id uuid primary key references auth.users(id) on delete cascade,
  projects jsonb not null default '[]'::jsonb,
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

-- Enable Realtime for cross-device updates.
alter publication supabase_realtime add table public.user_projects;
