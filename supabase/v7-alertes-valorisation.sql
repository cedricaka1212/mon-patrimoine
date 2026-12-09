-- V7 : alertes « cours sous ma valorisation ». À coller dans Supabase > SQL Editor, puis Run.
alter table alerts add column if not exists kind text;   -- null = alerte de prix classique, 'val' = sous la valorisation
