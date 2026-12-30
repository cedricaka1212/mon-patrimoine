# Mon patrimoine

Application personnelle de suivi de portefeuille BRVM, crypto et patrimoine global, avec alertes de prix par Telegram.

- `docs/` : l'application web (servie par GitHub Pages)
- `supabase/schema.sql` : la base de données (Supabase)
- `scripts/update.mjs` : le robot qui récupère les cours sur brvm.org et CoinGecko, enregistre l'historique et envoie les alertes
- `.github/workflows/update.yml` : lance le robot après chaque séance BRVM (15h45 GMT, du lundi au vendredi) et toutes les 3 heures pour la crypto

## Mise en route

1. **Supabase** : créer un projet, ouvrir SQL Editor, coller `supabase/schema.sql`, puis Run.
2. **Supabase > Authentication > URL Configuration** : mettre l'adresse GitHub Pages de l'app dans Site URL.
3. **`docs/config.js`** : renseigner `SUPABASE_URL` et la clé `anon`, depuis Project Settings > API.
4. **GitHub > Settings > Secrets and variables > Actions**, ajouter :
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_KEY` : la clé service_role. Elle est secrète et ne doit jamais aller dans `docs/`.
   - `TELEGRAM_TOKEN` : le token donné par @BotFather
   - `TELEGRAM_CHAT_ID` est facultatif. Il est détecté automatiquement après un `/start` envoyé au bot.
5. **GitHub > Settings > Pages** : choisir Source « Deploy from a branch », branche `main`, dossier `/docs`.
6. **GitHub > Actions** : lancer « Mise à jour des cours et alertes » à la main une première fois.

## Codes

Les positions qui ont un code BRVM (SNTS, SGBC, ORAC…) ou crypto (BTC, ETH, SOL…) sont valorisées automatiquement. Les autres, comme l'immobilier ou l'épargne, gardent le cours saisi à la main.

## Signaux BRVM (BOC)

`scripts/signaux.mjs` lit le Bulletin Officiel de la Cote de chaque nouvelle séance (étape « Signaux BRVM » du workflow horaire), contrôle sa qualité, calcule un score sur 6 critères (prix, volume, carnet, écart au Composite, persistance, info publique) et envoie les alertes sur Telegram.

- `docs/data/boc/AAAA-MM-JJ.json` : chaque séance normalisée (cours, volumes, carnet résiduel, communiqués)
- `docs/data/signals.json` : signaux des 60 dernières séances avec leurs résultats à J+1, J+5 et J+10, et taux de réussite par niveau
- `docs/data/signaux-config.json` : tous les seuils, modifiables sans toucher au code
- Reprise d'archives : lancer « Mise à jour des cours et alertes » à la main avec `signaux_reprise` = 400 ; test du message : `test_signaux`

Aucune donnée de portefeuille n'est lue ni écrite par ce calcul.

## Alertes de cours

`config/alertes-cours.json` contient tous les seuils, les rappels par date et la date de fin. Il se modifie directement sur GitHub, sans toucher au code. `scripts/alertes.mjs` compare ces seuils aux cours de brvm.org (toutes les 20 minutes environ en séance, puis après chaque passage du robot) et envoie un message Telegram. Il ne passe jamais d'ordre. Ce fichier est public : pas de quantité, de montant ni de prix de revient. Tests : `node tests/alertes.mjs`.
