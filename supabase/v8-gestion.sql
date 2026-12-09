-- V8 : poches, secteur/pays, plan de trade, journal des ventes. À coller dans Supabase > SQL Editor, puis Run.
alter table positions add column if not exists pocket text;        -- École, Swing, Croissance, Réserve…
alter table positions add column if not exists sector text;        -- secteur forcé (ex. IPO Coris = FIN)
alter table positions add column if not exists country text;       -- pays forcé
alter table positions add column if not exists plan_entry numeric; -- plan : prix d'entrée
alter table positions add column if not exists plan_stop numeric;  -- plan : invalidation
alter table positions add column if not exists plan_target numeric;-- plan : objectif
alter table transactions add column if not exists pnl numeric;     -- plus ou moins-value réalisée (ventes)
alter table transactions add column if not exists reason text;     -- motif de l'opération
alter table alerts add column if not exists kind text;             -- (déjà dans v7) type d'alerte
