# Verdict technique BRVM (moteur v3)

Code : `docs/ta-engine.js` (pur calcul, navigateur + Node). Schéma de sortie : `verdict-technique.schema.json`.
Affichage : onglet **Analyse technique** (carte « Verdict technique » + flèches sur le graphique) et colonne Statut de la **Watchlist**.

## Pourquoi ces règles
La v1 (EMA 20/50/200, RSI, MACD, venus des marchés liquides) a été testée sur 10 ans de Bulletins Officiels de la Cote (août 2016 - déc. 2026 ; Composite −17 % en 2017, −29 % en 2018, +39 % en 2021, +29 % en 2024) : elle ne faisait pas mieux qu'un titre pris au hasard. La v2 ne garde que ce qui battait le Composite sur cette période, en phases haussière, plate et baissière. Textes des BOC : branche `historique-boc-textes` ; scripts du test : dossier `etudes/` du projet.

## Données et hypothèses
- Barres quotidiennes `{t, o, c, v}` de la table `quotes`, ajustées des divisions. Pas de plus haut / plus bas dans le BOC : l'ATR est calculé sur clôtures (max(|c − c-1|, |c − o|), Wilder 14).
- `o` absent → `o = c` ; `v` absent → pas de contrôle de volume ni de liquidité ; doublons et clôtures invalides ignorés.
- Marché : BRVM Composite (`quotes` BRVMC). Sans lui, le filtre n'est pas appliqué et un avertissement s'affiche.
- Dates de détachement (table `dividends`) : une baisse ce jour-là n'est pas un repli.

## Pipeline (chaque clôture, dans l'ordre)
1. **Régime du marché** : variation du Composite sur 120 séances. ≥ +8 % = hausse, ≤ −8 % = baisse, sinon plat ; on ne quitte une phase qu'en repassant ±4 % (hystérésis).
2. **Setups** (du plus fort au plus faible ; chacun n'est retenu que dans les phases où il battait le hasard en 2016-2020 ET en 2021-2026)
   - **Gap + volume** (`MOMENTUM_ACHAT`, toutes phases) : ouverture ≥ +2 % au-dessus de la clôture de la veille, clôture ≥ ouverture, volume ≥ 2 × médiane 20 séances. Invalidation = clôture de la veille (gap refermé). C'est le seul signal qui gagnait aussi en marché baissier.
   - **Gap + cassure** (marché haussier) : même gap, clôture au-dessus du plus haut des 20 séances précédentes.
   - **Cassure seule** (marché haussier) : clôture au-dessus du plus haut des 20 séances ; invalidation = ancien plus haut − 0,5 ATR.
   - **Repli** (`REBOND_ACHAT`, marché haussier) : baisse de 3 à 7,4 % en une séance, hors détachement ; invalidation = clôture − 1 ATR.
   - Le plafond de +7,5 % seul n'est plus un signal (rien de mieux que le hasard une fois les gaps mis à part).
   - Un signal vaut pour la séance suivante (l'avantage mesuré disparaît en 2 à 3 séances).
3. **Confirmation** : clôture seulement ; volume ≥ 2 × médiane 20 séances = bonus de fiabilité, volume < médiane = avertissement (le volume n'ajoutait presque rien sur 10 ans).
4. **Invalidation et arbitrage** → `INVALIDATION_NE_PAS_ACHETER` si : Composite en phase baissière (aucun signal n'y couvrait les frais) ; clôture sous l'invalidation du signal précédent (blocage de 3 clôtures) ; titre sans échange plus d'une séance sur deux sur 20 ; clôture sous l'invalidation de la watchlist ; historique < 25 séances. Sinon `ATTENTE`.

## Résultats 2016-2026 (achat à la clôture de la séance suivante, revente 20 séances plus tard)
| Signal | Phase | Écart vs Composite | Gagnants après 2,8 % de frais | Cas |
|---|---|---|---|---|
| Gap + volume | hausse / plat / baisse | +3,6 / +7,7 / +6,5 pts | 53 / 39 / 35 % | 519 / 380 / 345 |
| Gap + cassure | hausse | +8,1 pts | 55 % | 386 |
| Cassure seule | hausse | +1,7 pts | 49 % | 3 267 |
| Repli 3-7 % | hausse | +1,5 pts | 44 % | 2 344 |
| Titre au hasard | hausse / plat / baisse | +1,1 / 0,0 / +0,6 pts | 42 / 30 / 28 % | — |

Testés sans effet (pas mieux qu'un titre au hasard) : RSI qui repasse 30 ou 50, croisements EMA 20/50 et 12/26, MACD, avalements haussier et baissier, grand corps blanc, cassures 10 et 60 séances seules hors marché haussier. Aucun signal de baisse fiable (plus bas 20/60 séances, EMA, RSI sous 70, plancher) : le moteur ne conseille pas de vendre sur ces motifs. Détail : `etudes/indicateurs-brvm-*.txt` du projet.

Les moyennes sont tirées par quelques fortes hausses : regarder aussi la part de gagnants.

Limites : dividendes non inclus, trous en 2016-2017 les jours sans échange, moyennes (un signal sur deux environ ne bat pas le marché), cas qui se chevauchent.

## Lecture simple
| État | Non détenu | Détenu |
|---|---|---|
| Momentum / Rebond | Acheter / Acheter (rebond) | Conserver (renfort possible) |
| Pas de signal | Attendre | Conserver |
| Invalidation (watchlist) | Ne pas acheter | **Alléger** |
| Invalidation (autres motifs) | Ne pas acheter | Conserver, ne pas renforcer |

« Alléger » n'est proposé que sous ton invalidation watchlist : un signal cassé ou un marché baissier ne faisaient pas moins bien que la moyenne ensuite.

## Paramètres
`DEFAULTS` dans `docs/ta-engine.js`, surchargeables par une clé facultative `"verdict_technique"` de `docs/data/signaux-config.json`.
