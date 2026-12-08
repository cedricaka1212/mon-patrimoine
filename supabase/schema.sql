-- À coller dans Supabase > SQL Editor > New query, puis Run.

-- Cours de marché (BRVM chaque séance, crypto plusieurs fois par jour). Données publiques.
create table if not exists quotes (
  symbol text not null,
  d date not null,
  name text,
  prev numeric, open numeric, close numeric,
  var numeric,            -- variation en %
  volume numeric,
  cur text not null default 'XOF',
  market text not null default 'BRVM',   -- BRVM | CRYPTO
  primary key (symbol, d)
);
alter table quotes enable row level security;
drop policy if exists "quotes lisibles" on quotes;
create policy "quotes lisibles" on quotes for select to authenticated using (true);

create or replace view latest_quotes with (security_invoker = on) as
  select distinct on (symbol) * from quotes order by symbol, d desc;

-- Positions de chaque utilisateur
create table if not exists positions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null,
  symbol text,
  cls text not null default 'act',        -- act | obl | cry | imm | liq | aut
  qty numeric not null default 0,
  pru numeric not null default 0,          -- prix de revient unitaire
  px numeric,                              -- cours manuel (si pas de cotation auto)
  cur text not null default 'XOF',
  div numeric not null default 0,          -- dividendes / coupons reçus
  created_at timestamptz default now()
);

-- Alertes de prix
create table if not exists alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  symbol text not null,
  dir text not null check (dir in ('above','below')),
  target numeric not null,
  triggered_at timestamptz,
  triggered_px numeric,
  created_at timestamptz default now()
);

-- Réglages
create table if not exists settings (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  usd numeric not null default 600
);

-- Historique du patrimoine (une valeur par jour)
create table if not exists snapshots (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  d date not null,
  v numeric not null,
  primary key (user_id, d)
);

-- Mémoire interne du robot (ex. identifiant de discussion Telegram)
create table if not exists meta (k text primary key, v text);
alter table meta enable row level security;  -- aucune politique : seul le robot (clé service) y accède

do $$ declare t text; begin
  foreach t in array array['positions','alerts','settings','snapshots'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "mes lignes" on %I', t);
    execute format('create policy "mes lignes" on %I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;
-- Droits d'accès aux tables (les nouveaux projets Supabase ne les donnent plus automatiquement).
grant usage on schema public to authenticated, service_role;
grant select on public.quotes, public.latest_quotes to authenticated;
grant select, insert, update, delete on public.positions, public.alerts, public.settings, public.snapshots to authenticated;
grant all on all tables in schema public to service_role;
