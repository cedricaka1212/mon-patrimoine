-- V3 : publications officielles BRVM + comparateur de SGI. À exécuter une fois dans SQL Editor.

create table if not exists publications (
  url text primary key,
  kind text not null,          -- boc | avis | rapport
  title text not null,
  d date,
  issuer text,
  symbol text,
  created_at timestamptz default now()
);
alter table publications enable row level security;
drop policy if exists "publications lisibles" on publications;
create policy "publications lisibles" on publications for select to authenticated using (true);
create index if not exists publications_d on publications (d desc);
create index if not exists publications_symbol on publications (symbol);

create table if not exists sgi (
  id bigint generated always as identity primary key,
  name text not null,
  country text not null,
  website text, phone text,
  online boolean,              -- plateforme / appli en ligne
  min_deposit numeric,         -- dépôt minimum (F CFA)
  fee_pct numeric,             -- courtage en % du montant de l'ordre
  fee_min numeric,             -- frais minimum par ordre (F CFA)
  custody_pct numeric,         -- droits de garde en % par an
  r_fees int, r_platform int, r_speed int, r_service int,   -- mes notes de 1 à 5
  notes text,
  unique (name, country)
);
alter table sgi enable row level security;
drop policy if exists "sgi lecture" on sgi;
drop policy if exists "sgi ecriture" on sgi;
create policy "sgi lecture" on sgi for select to authenticated using (true);
create policy "sgi ecriture" on sgi for all to authenticated using (true) with check (true);

grant select on public.publications to authenticated;
grant select, insert, update, delete on public.sgi to authenticated;
grant all on public.publications, public.sgi to service_role;

-- Liste des SGI agréées par pays (source publique : AMF-UMOA / UMOA-Titres, relevé 2026).
insert into sgi (name, country, website, phone) values
('Atlantique Finance','Côte d''Ivoire',null,null),('Attijari Securities West Africa','Côte d''Ivoire',null,null),
('BOA Capital Securities','Côte d''Ivoire',null,null),('Bridge Securities','Côte d''Ivoire',null,null),
('BSIC Capital','Côte d''Ivoire',null,null),('GEK Capital','Côte d''Ivoire',null,null),
('Matha Securities','Côte d''Ivoire',null,null),('NSIA Finance','Côte d''Ivoire',null,null),
('Oragroup Securities','Côte d''Ivoire',null,null),('Phoenix Capital Management','Côte d''Ivoire','https://www.phoenix-africa.net','+225 20 25 75 99'),
('BICI Bourse','Côte d''Ivoire',null,null),('BNI Finances','Côte d''Ivoire',null,null),
('EDC Investment Corporation','Côte d''Ivoire',null,null),('Hudson & Cie','Côte d''Ivoire',null,null),
('MAC African SGI','Côte d''Ivoire',null,null),('Sirius Capital','Côte d''Ivoire',null,null),
('Société Générale Capital Securities WA','Côte d''Ivoire',null,null),('Coris Bourse','Côte d''Ivoire',null,null),
('AGI','Côte d''Ivoire',null,null),('Kerales Finance','Côte d''Ivoire',null,null),
('Mansa Capital','Côte d''Ivoire',null,null),('One Africa Markets (OAMCI)','Côte d''Ivoire',null,null),
('ABCO Bourse','Sénégal',null,null),('Everest Finance','Sénégal',null,null),
('Finance Gestion Intermédiation (FGI)','Sénégal',null,null),('Invictus Capital & Finance','Sénégal',null,null),
('CGF Bourse','Sénégal',null,null),('Impaxis Securities','Sénégal',null,null),
('Image Finances Internationales','Burkina Faso',null,null),('Coris Bourse','Burkina Faso',null,null),
('SBIF','Burkina Faso',null,null),('SA2IF','Burkina Faso',null,null),
('CIFA','Mali',null,null),('Global Capital','Mali',null,null),('SGI Mali','Mali','https://www.sgimali.com','+223 20 29 29 75'),
('Coris Bourse','Bénin',null,null),('AGI','Bénin',null,null),('Africabourse','Bénin',null,null),
('SGI Bénin','Bénin',null,'+229 21 31 15 60'),('BFS','Bénin',null,null),('United Capital for Africa','Bénin',null,null),
('Coris Bourse','Togo',null,null),('SGI Togo','Togo','https://www.sgitogo.tg','+228 22 22 31 47'),
('SGI Niger','Niger','https://www.sginiger.com','+227 20 73 78 16')
on conflict (name, country) do nothing;
