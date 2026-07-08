
create table public.tick_snapshot (
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  symbol text not null,
  price numeric,
  rsi numeric,
  sma168 numeric,
  dist_sma_pct numeric,
  funding_rate numeric,
  decisao text,
  ciclo_ativo boolean default false,
  so_usadas int default 0,
  updated_at timestamptz not null default now(),
  primary key (portfolio_id, symbol)
);
grant select on public.tick_snapshot to authenticated;
grant all on public.tick_snapshot to service_role;
alter table public.tick_snapshot enable row level security;
create policy "own snapshots" on public.tick_snapshot for select to authenticated
  using (exists (select 1 from public.portfolios p where p.id = tick_snapshot.portfolio_id and p.user_id = auth.uid()));
alter table public.tick_snapshot replica identity full;
alter publication supabase_realtime add table public.tick_snapshot;
