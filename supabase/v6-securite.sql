-- V6 : sécurité. Seul TON compte peut lire ou modifier les données, même si quelqu'un réussit à créer un compte.
-- À coller dans Supabase > SQL Editor > New query, puis Run. À exécuter une seule fois.

-- 1. Liste des propriétaires de l'app (toi seul)
create table if not exists owners (user_id uuid primary key references auth.users on delete cascade);
alter table owners enable row level security;
revoke all on owners from anon, authenticated;

-- Ajoute ton compte, seulement s'il est le seul compte existant (sécurité : sinon rien n'est ajouté)
insert into owners select id from auth.users where (select count(*) from auth.users) = 1 on conflict do nothing;

create or replace function public.is_owner() returns boolean
  language sql stable security definer set search_path = public
  as $$ select exists (select 1 from public.owners where user_id = auth.uid()) $$;
revoke all on function public.is_owner() from public, anon;
grant execute on function public.is_owner() to authenticated;

-- 2. Verrou sur toutes les tables : en plus des règles existantes, il faut être propriétaire
do $$ declare t text; begin
  foreach t in array array['quotes','positions','alerts','settings','snapshots','publications','sgi','transactions','dividends'] loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I enable row level security', t);
      execute format('drop policy if exists "proprietaire seulement" on public.%I', t);
      execute format('create policy "proprietaire seulement" on public.%I as restrictive for all to authenticated using (public.is_owner()) with check (public.is_owner())', t);
    end if;
  end loop;
end $$;

-- 3. Aucun accès pour les visiteurs non connectés
revoke all on all tables in schema public from anon;

-- 4. Vérification : la colonne « proprietaire » doit être true pour ton email, et il ne doit y avoir que toi
select email, id in (select user_id from owners) as proprietaire from auth.users;
