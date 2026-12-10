# Verdict technique (moteur de signaux)

Code : `docs/ta-engine.js` (pur calcul, navigateur + Node). Schéma de sortie : `verdict-technique.schema.json`.
Affichage : onglet **Analyse technique** (carte « Verdict technique » + flèches sur le graphique) et colonne Statut de la **Watchlist** (« Technique : … »).

## Données d'entrée et hypothèses
- Barres quotidiennes `{t, o, h, l, c, v}` issues de la table `quotes` (BOC BRVM), ajustées des divisions de titre (même facteur pour o et c).
- Seule la clôture `c > 0` est obligatoire. `o` absent → `o = c`. Le BOC ne donne ni plus haut ni plus bas : `h = max(o, c)`, `l = min(o, c)` ; l'ATR est donc un ATR « ouverture / clôture / clôture précédente ».
- `v` absent → contrôles de volume sautés avec un avertissement. Doublons de date et clôtures invalides ignorés.
- Unités de temps : **J** (séances) et **S** (semaine lundi-dimanche : o = 1re ouverture, c = dernière clôture, v = somme). Pas d'intrabar : tout est évalué sur clôture confirmée.

## Pipeline par barre (états recalculés sur les 80 dernières barres, avec mémoire)
1. **Régime & volatilité** : `hausse` si c > EMA moyenne, EMA rapide > EMA moyenne et pente EMA moyenne (5 barres) > 0 ; `baisse` symétrique ; sinon `range`. EMA J = 20/50/200, S = 10/30/50. ATR Wilder 14. Pivots fractals (w = 3, connus 3 barres plus tard, pas de regard vers le futur) → sommets/creux et supports/résistances (regroupement 1,5 %).
2. **Setup**
   - `MOMENTUM_ACHAT` (entrée) : régime hausse, sommets ET creux ascendants, c > EMA rapide en pente positive, 55 ≤ RSI14 < 75. Maintien (hystérésis) : régime pas baissier, RSI ≥ 50, c > EMA rapide − 0,25 ATR.
   - `REBOND_ACHAT` : pas de baisse lourde (régime baisse ET sous EMA 200 descendante), plus bas des 5 dernières barres à ≤ 1 ATR d'un support (≥ 2 contacts), de l'EMA 50 ou de l'EMA 200 restés sous le cours ; RSI passé sous 40 dans les 10 barres puis ≥ 40 et en hausse ; clôture > veille et ≥ ouverture. Valable 10 barres au plus.
3. **Confirmation** : clôture seulement ; volume moyen 5 barres ≥ médiane 20 = bonus, sinon avertissement.
4. **Invalidation & arbitrage** (prioritaire) → `INVALIDATION_NE_PAS_ACHETER` si :
   - clôture sous `invalidation_price` du scénario en cours ;
   - cassure en clôture d'un support clé (≥ 3 contacts) de plus de 0,5 ATR ; le blocage tient ≥ 3 clôtures puis jusqu'à une reclôture au-dessus du niveau (10 barres max) ;
   - extension : c > EMA rapide + 3 ATR et à plus de 5 % au-dessus d'elle (blocage levé sous 2 ATR), ou c à plus de 12 % de son invalidation ;
   - résistance (≥ 2 contacts) à moins de 0,5 ATR au-dessus lors d'une nouvelle entrée ;
   - marché illiquide (> 50 % de séances sans échange sur 20) ou plat (> 70 % de cours inchangés) ; volatilité anormale (ATR % > 2,5 × sa médiane 100 barres) ;
   - contradiction : achat en J mais hebdo baissier ; clôture sous l'invalidation saisie dans la watchlist ; historique trop court (J < 60, S < 35).
   - Sinon `ATTENTE` (« Pas de signal »).
- **Niveau d'invalidation** : Momentum = dernier creux ascendant (à défaut EMA rapide) − 0,25 ATR, remonté seulement (jamais baissé). Rebond = zone testée − 0,5 ATR.
- **Confiance** (0-100) : base 40 + structure, EMA 200, RSI 55-68, volume, contacts du support, hebdo haussier (+10), zone watchlist (+5) ; −10 par avertissement. ≥ 70 élevée, 45-69 moyenne.

## Lecture simple (verdict)
| État | Titre non détenu | Titre détenu |
|---|---|---|
| MOMENTUM_ACHAT | Acheter | Conserver (tendance porteuse) |
| REBOND_ACHAT | Acheter (rebond) | Conserver, renfort possible |
| ATTENTE | Attendre | Conserver |
| INVALIDATION (cassure, invalidation atteinte, contradiction, watchlist, baisse) | Ne pas acheter | **Alléger** |
| INVALIDATION (extension, résistance, illiquide, volatilité, historique) | Ne pas acheter | Conserver, ne pas renforcer |

## Paramètres
Valeurs par défaut dans `DEFAULTS` (`docs/ta-engine.js`). Surcharge possible sans toucher au code avec une clé facultative `"verdict_technique"` dans `docs/data/signaux-config.json`, même structure (ex. `{"rsi": {"momentum_entree": 58}}`).

Aide à l'analyse technique sur clôtures confirmées, rattachée à l'unité de temps affichée ; pas un conseil financier garanti.
