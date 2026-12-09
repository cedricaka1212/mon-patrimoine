-- v13 : fiche obligation (nominal, taux du coupon, cotation pied ou plein coupon)
-- À exécuter une fois dans Supabase > SQL Editor. Sans risque : n'efface rien.
alter table positions add column if not exists nominal numeric;      -- nominal d'origine par titre (ex. 10000)
alter table positions add column if not exists coupon_rate numeric;  -- taux du coupon en % par an (ex. 6.6)
alter table positions add column if not exists dirty boolean not null default false; -- true = cours saisi plein coupon (coupon couru inclus)
notify pgrst, 'reload schema';
