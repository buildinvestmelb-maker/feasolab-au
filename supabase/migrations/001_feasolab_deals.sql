-- Feaso Lab. DA — Commercial Australian Property Development Feasibility Schema
-- Strict Row-Level Security (Private Data Wall): auth.uid() = user_id
-- Run once in your Supabase SQL Editor when enabling multi-device cloud sync.

create table if not exists public.feasolab_deals (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text,
  name text not null check (char_length(trim(name)) between 1 and 160),
  state text not null check (state in ('NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT')),
  asset_class text not null check (asset_class in ('subdivision', 'townhouses', 'apartments', 'mixed-use', 'commercial-industrial')),
  exit_mode text not null check (exit_mode in ('bts', 'btr')),
  grv_aud numeric not null default 0,
  tdc_aud numeric not null default 0,
  dev_margin_pct numeric not null default 0,
  verdict text not null default 'conditional',
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists feasolab_deals_user_idempotency_idx
  on public.feasolab_deals (user_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists feasolab_deals_user_updated_idx
  on public.feasolab_deals (user_id, updated_at desc);

alter table public.feasolab_deals enable row level security;

drop policy if exists "feasolab_deals_select_own" on public.feasolab_deals;
create policy "feasolab_deals_select_own"
  on public.feasolab_deals
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "feasolab_deals_insert_own" on public.feasolab_deals;
create policy "feasolab_deals_insert_own"
  on public.feasolab_deals
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "feasolab_deals_update_own" on public.feasolab_deals;
create policy "feasolab_deals_update_own"
  on public.feasolab_deals
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "feasolab_deals_delete_own" on public.feasolab_deals;
create policy "feasolab_deals_delete_own"
  on public.feasolab_deals
  for delete
  to authenticated
  using (auth.uid() = user_id);
