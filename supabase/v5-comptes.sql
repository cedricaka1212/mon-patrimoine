-- V5 : plusieurs comptes (FGI, Daba Finance, Djamo…) et objectif d'épargne de sécurité. À exécuter une fois.
alter table positions add column if not exists account text;
update positions set account = 'FGI' where account is null and (cls in ('act','obl') or symbol = 'CASH');
alter table settings add column if not exists monthly_expenses numeric;
alter table settings add column if not exists goal_months numeric default 6;
alter table settings add column if not exists safety_account text default 'Djamo';
