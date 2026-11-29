-- Feaso Lab. DA v2.0 — Enterprise Palantir Intelligence Schema
-- Private Post-Mortem Actuals Loop + Private Submarket Comparable Sales
-- Strict Row-Level Security (Private Data Wall): auth.uid() = user_id

create table if not exists public.feasolab_post_mortems (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text,
  project_name text not null check (char_length(trim(project_name)) between 2 and 160),
  state text not null check (state in ('NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT')),
  asset_class text not null check (asset_class in ('subdivision', 'townhouses', 'apartments', 'mixed-use', 'commercial-industrial')),
  completed_year integer not null check (completed_year between 2000 and 2100),
  payload jsonb not null,
  created_at timestamptz not null default now()
);

create unique index if not exists feasolab_pm_user_idem_idx
  on public.feasolab_post_mortems (user_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists feasolab_pm_user_created_idx
  on public.feasolab_post_mortems (user_id, created_at desc);

alter table public.feasolab_post_mortems enable row level security;

drop policy if exists "feasolab_pm_select_own" on public.feasolab_post_mortems;
create policy "feasolab_pm_select_own"
  on public.feasolab_post_mortems for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "feasolab_pm_insert_own" on public.feasolab_post_mortems;
create policy "feasolab_pm_insert_own"
  on public.feasolab_post_mortems for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "feasolab_pm_delete_own" on public.feasolab_post_mortems;
create policy "feasolab_pm_delete_own"
  on public.feasolab_post_mortems for delete to authenticated
  using (auth.uid() = user_id);

create table if not exists public.feasolab_submarket_comps (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text,
  project_name text not null check (char_length(trim(project_name)) between 2 and 160),
  state text not null check (state in ('NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT')),
  asset_class text not null check (asset_class in ('subdivision', 'townhouses', 'apartments', 'mixed-use', 'commercial-industrial')),
  payload jsonb not null,
  created_at timestamptz not null default now()
);

create unique index if not exists feasolab_comps_user_idem_idx
  on public.feasolab_submarket_comps (user_id, idempotency_key)
  where idempotency_key is not null;

alter table public.feasolab_submarket_comps enable row level security;

drop policy if exists "feasolab_comps_select_own" on public.feasolab_submarket_comps;
create policy "feasolab_comps_select_own"
  on public.feasolab_submarket_comps for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "feasolab_comps_insert_own" on public.feasolab_submarket_comps;
create policy "feasolab_comps_insert_own"
  on public.feasolab_submarket_comps for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "feasolab_comps_delete_own" on public.feasolab_submarket_comps;
create policy "feasolab_comps_delete_own"
  on public.feasolab_submarket_comps for delete to authenticated
  using (auth.uid() = user_id);
