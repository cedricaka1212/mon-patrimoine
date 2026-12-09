-- V4 : transactions (avis d'opéré), benchmark BRVM Composite, FCP. À exécuter une fois dans SQL Editor.
alter table snapshots add column if not exists ret numeric;        -- rendement du jour de la poche actions BRVM (en %)
alter table positions add column if not exists realized numeric not null default 0;  -- plus-values réalisées

create table if not exists transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  position_id uuid references positions on delete set null,
  kind text not null check (kind in ('buy','sell','div')),
  d date not null,
  symbol text, name text,
  qty numeric not null default 0,
  price numeric not null default 0,
  fees numeric not null default 0,
  amount numeric,              -- montant net de l'opération
  note text,
  created_at timestamptz default now()
);
alter table transactions enable row level security;
drop policy if exists "mes lignes" on transactions;
create policy "mes lignes" on transactions for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.transactions to authenticated;
grant all on public.transactions to service_role;

-- Calendrier des dividendes (lu par le robot dans le « calendrier de paiement des dividendes » de la BRVM)
create table if not exists dividends (
  name text not null,
  notice text not null,
  symbol text,
  amount numeric,              -- dividende net par action (F CFA), brut si gross = true
  gross boolean not null default false,
  boc_date date, ex_date date, pay_date date,
  exercice text,
  url text,
  notified_new boolean not null default false,
  notified_ex boolean not null default false,
  primary key (name, notice)
);
alter table dividends enable row level security;
drop policy if exists "dividendes lisibles" on dividends;
create policy "dividendes lisibles" on dividends for select to authenticated using (true);
grant select on public.dividends to authenticated;
grant all on public.dividends to service_role;
