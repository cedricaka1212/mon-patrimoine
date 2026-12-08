-- Droits d'accès aux tables (les nouveaux projets Supabase ne les donnent plus automatiquement).
grant usage on schema public to authenticated, service_role;
grant select on public.quotes, public.latest_quotes to authenticated;
grant select, insert, update, delete on public.positions, public.alerts, public.settings, public.snapshots to authenticated;
grant all on all tables in schema public to service_role;
