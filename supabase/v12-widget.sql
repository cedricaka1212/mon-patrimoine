-- V12 : widget iPhone (app Scriptable). À coller dans Supabase > SQL Editor > New query, puis Run.
-- Le widget ne connaît ni ton e-mail ni ta session : il utilise un code secret créé dans l'app (Réglages).
-- Seule l'empreinte (SHA-256) du code est enregistrée ; le widget ne peut lire QUE le résumé ci-dessous.

create extension if not exists pgcrypto with schema extensions;

create table if not exists widget_tokens (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  token_hash text not null unique,
  created_at timestamptz default now()
);
alter table widget_tokens enable row level security;
drop policy if exists "mes lignes" on widget_tokens;
create policy "mes lignes" on widget_tokens for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
do $$ begin
  if to_regprocedure('public.is_owner()') is not null then
    execute 'drop policy if exists "proprietaire seulement" on widget_tokens';
    execute 'create policy "proprietaire seulement" on widget_tokens as restrictive for all to authenticated using (public.is_owner()) with check (public.is_owner())';
  end if;
end $$;
grant select, insert, update, delete on public.widget_tokens to authenticated;
grant all on public.widget_tokens to service_role;
revoke all on public.widget_tokens from anon;

-- Résumé lu par le widget : patrimoine, variations, cash libre, 30 derniers points, BRVM Composite.
create or replace function public.widget_data(p_token text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid; ld date; lv numeric; pd date; pv numeric; mv numeric; det jsonb; ic numeric; iv numeric; ser json;
begin
  if p_token is null or length(p_token) < 32 then return null; end if;
  select user_id into uid from widget_tokens where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  if uid is null then return null; end if;
  select d, v into ld, lv from snapshots where user_id = uid order by d desc limit 1;
  if ld is null then return json_build_object('empty', true); end if;
  select d, v into pd, pv from snapshots where user_id = uid and d < ld order by d desc limit 1;
  select v into mv from snapshots where user_id = uid and d < date_trunc('month', ld)::date order by d desc limit 1;
  select detail into det from snapshots where user_id = uid and detail is not null order by d desc limit 1;
  select close, var into ic, iv from quotes where symbol = 'BRVMC' order by d desc limit 1;
  select json_agg(x.v order by x.d) into ser from (select d, v from snapshots where user_id = uid order by d desc limit 30) x;
  return json_build_object('d', ld, 'v', lv, 'prev', pv, 'prev_d', pd, 'month', mv,
    'libre', (det->>'libre')::numeric, 'bloque', (det->>'bloque')::numeric, 'acc', det->'acc',
    'idx', ic, 'idx_var', iv, 'series', ser);
end $$;
revoke all on function public.widget_data(text) from public;
grant execute on function public.widget_data(text) to anon, authenticated;
