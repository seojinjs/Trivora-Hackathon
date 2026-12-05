-- Run once in the Supabase SQL Editor before starting KNOT with Supabase.
create table if not exists public.knot_state (
  id text primary key check (id in ('auth', 'memory')),
  revision bigint not null default 0,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.knot_state enable row level security;
revoke all on public.knot_state from anon, authenticated;
grant select, insert, update on public.knot_state to service_role;
