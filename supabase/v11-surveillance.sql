-- V11 : liste de surveillance (raison de l'achat visé). À coller dans Supabase > SQL Editor > New query, puis Run.
-- Facultatif : sans ce script, la liste fonctionne mais sans la note « pourquoi ce titre ».
alter table alerts add column if not exists note text;
