-- V9 : historique détaillé du patrimoine, versements/retraits datés, taux sans risque.
-- À coller dans Supabase > SQL Editor > New query, puis Run. À exécuter une seule fois.

-- Photo détaillée de chaque jour (par compte, classe, poche, cash libre/bloqué) et photos saisies à la main
alter table snapshots add column if not exists detail jsonb;
alter table snapshots add column if not exists manual boolean not null default false;

-- Versements et retraits (flux externes) : base du TRI et du TWR
create table if not exists flows (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  d date not null,
  kind text not null check (kind in ('dep','wd')),   -- dep = versement, wd = retrait
  amount numeric not null check (amount > 0),
  account text,
  note text,
  created_at timestamptz default now()
);
alter table flows enable row level security;
drop policy if exists "mes lignes" on flows;
create policy "mes lignes" on flows for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
do $$ begin
  if to_regprocedure('public.is_owner()') is not null then
    execute 'drop policy if exists "proprietaire seulement" on flows';
    execute 'create policy "proprietaire seulement" on flows as restrictive for all to authenticated using (public.is_owner()) with check (public.is_owner())';
  end if;
end $$;
grant select, insert, update, delete on public.flows to authenticated;
grant all on public.flows to service_role;
revoke all on public.flows from anon;

-- Taux sans risque de comparaison (6 % par défaut)
alter table settings add column if not exists rf numeric default 6;
