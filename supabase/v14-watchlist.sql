-- V14 : watchlist avec zones d'achat, invalidation, objectif et seuil de volume.
-- À coller dans Supabase > SQL Editor > New query, puis Run. Sans risque : n'efface rien.
-- Les zones et objectifs restent dans ta base privée (pas dans le dépôt public).
alter table alerts add column if not exists plan jsonb;   -- {name, poche, action, zmin, zmax, alert, inv, obj, obj2, vol}
alter table alerts add column if not exists state jsonb;  -- mémoire du robot : alertes déjà envoyées (pas de doublon)
notify pgrst, 'reload schema';
