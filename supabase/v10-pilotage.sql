-- V10 : allocations cibles et objectifs. À coller dans Supabase > SQL Editor > New query, puis Run.

-- Allocations cibles : {"poc":{"École":20,...},"cls":{...},"sec":{...},"band":5}
alter table settings add column if not exists targets jsonb;

-- Objectifs (fonds école, épargne de sécurité, achat…)
create table if not exists goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null,
  target numeric not null check (target > 0),   -- montant visé (F CFA)
  due date not null,                             -- échéance
  source text,                                   -- 'poc:École', 'acc:Djamo' ou null = saisie manuelle
  current numeric,                               -- montant actuel si saisie manuelle
  monthly numeric default 0,                     -- versement mensuel prévu
  rate numeric default 6,                        -- rendement annuel espéré (%)
  created_at timestamptz default now()
);
alter table goals enable row level security;
drop policy if exists "mes lignes" on goals;
create policy "mes lignes" on goals for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
do $$ begin
  if to_regprocedure('public.is_owner()') is not null then
    execute 'drop policy if exists "proprietaire seulement" on goals';
    execute 'create policy "proprietaire seulement" on goals as restrictive for all to authenticated using (public.is_owner()) with check (public.is_owner())';
  end if;
end $$;
grant select, insert, update, delete on public.goals to authenticated;
grant all on public.goals to service_role;
revoke all on public.goals from anon;
