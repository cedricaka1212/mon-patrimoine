// Moteur de signaux techniques (verdict). Spécification : spec/verdict-technique.md, schéma : spec/verdict-technique.schema.json
// Pur calcul, sans accès réseau ni données personnelles : utilisable dans l'app (window.TAEngine) et sous Node (require).
(function (root, factory) { const m = factory(); if (typeof module === 'object' && module.exports) module.exports = m; else root.TAEngine = m; })(typeof self !== 'undefined' ? self : this, function () {
'use strict';
const SCHEMA_VERSION = 1;
// Paramètres par défaut. Surchargeables par la clé facultative "verdict_technique" de docs/data/signaux-config.json (même structure).
const DEFAULTS = {
  J: { ema: [20, 50, 200], min_barres: 60, pente: 5 },
  S: { ema: [10, 30, 50], min_barres: 35, pente: 3 },
  rsi: { n: 14, momentum_entree: 55, momentum_sortie: 50, epuisement: 75, zone_basse: 40 },
  atr: { n: 14 },
  pivots: { w: 3, regroupement_pct: 1.5, contacts_min: 2 },
  momentum: { extension_atr: 3, extension_sortie_atr: 1, extension_min_pct: 5, marge_invalidation_atr: 0.25 },
  rebond: { proximite_atr: 1, fenetre_test: 5, fenetre_rsi: 10, marge_invalidation_atr: 0.5, duree_max: 10 },
  resistance: { proximite_atr: 0.5 },
  cassure: { marge_atr: 0.5, contacts_min: 3, duree_max: 10 },
  liquidite: { fenetre: 20, part_sans_volume_max: 0.5, part_cours_plat_max: 0.7 },
  volatilite: { ratio_max: 2.5, historique: 100 },
  volume: { fenetre_courte: 5, fenetre_mediane: 20 },
  hysteresis: { historique: 80, refroidissement: 3 },
  risque_max_pct: 12
};
const LABELS = { MOMENTUM_ACHAT: 'Momentum Achat', REBOND_ACHAT: 'Rebond Achat', INVALIDATION_NE_PAS_ACHETER: 'Invalidation / Ne pas acheter', ATTENTE: 'Pas de signal' };
const TF = { J: 'Journalier', S: 'Hebdomadaire' };
const BEARISH = new Set(['cassure_support', 'invalidation_atteinte', 'contradiction', 'invalidation_watchlist', 'tendance_baissiere']);
const DISCLAIMER = "Aide à l'analyse technique sur clôtures confirmées, pas un conseil financier garanti.";

const merge = (a, b) => { if (!b || typeof b !== 'object') return a; const o = Array.isArray(a) ? [...a] : { ...a }; for (const k of Object.keys(b)) o[k] = a && typeof a[k] === 'object' && !Array.isArray(a[k]) ? merge(a[k], b[k]) : b[k]; return o; };
const num = v => (v == null || v === '' || !isFinite(+v)) ? null : +v;
const r2 = v => v == null ? null : Math.round(v * 100) / 100;
const fmt = v => v == null ? '—' : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: v < 100 ? 2 : 0 }).format(v);
const median = a => { const b = a.filter(x => x != null).sort((x, y) => x - y); const n = b.length; return n ? (n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2) : null; };

// ---------- Données d'entrée ----------
// Barres attendues : [{t:'AAAA-MM-JJ', o, h, l, c, v}] triées par date. Seul c est obligatoire (> 0).
// o absent → o = c ; h/l absents (cas BRVM : le BOC ne les donne pas) → h = max(o, c), l = min(o, c) ;
// v absent → les contrôles de volume sont sautés avec un avertissement. Barres sans clôture valide ignorées.
function clean(bars) {
  const out = []; for (const b of bars || []) { const c = num(b.c ?? b.close); if (!(c > 0) || !b.t) continue; let o = num(b.o ?? b.open); if (!(o > 0)) o = c;
    let h = num(b.h ?? b.high), l = num(b.l ?? b.low); if (!(h > 0)) h = Math.max(o, c); if (!(l > 0)) l = Math.min(o, c); h = Math.max(h, o, c); l = Math.min(l, o, c);
    const v = num(b.v ?? b.volume); out.push({ t: String(b.t).slice(0, 10), o, h, l, c, v: v == null || v < 0 ? null : v }); }
  out.sort((a, b) => a.t < b.t ? -1 : a.t > b.t ? 1 : 0); return out.filter((b, i) => i === out.length - 1 || out[i + 1].t !== b.t);
}
// Agrégation hebdomadaire (semaine du lundi au dimanche) ; la date d'une barre est celle de sa dernière séance.
function weekly(bars) {
  const W = new Map(); for (const b of clean(bars)) { const d = new Date(b.t + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); const k = d.toISOString().slice(0, 10);
    const w = W.get(k); if (!w) W.set(k, { ...b }); else { w.h = Math.max(w.h, b.h); w.l = Math.min(w.l, b.l); w.c = b.c; w.t = b.t; w.v = w.v == null && b.v == null ? null : (w.v || 0) + (b.v || 0); } }
  return [...W.values()];
}

// ---------- Indicateurs ----------
const ema = (a, n) => { const k = 2 / (n + 1); let e = null; return a.map((v, i) => { e = e == null ? v : v * k + e * (1 - k); return i < n - 1 ? null : e; }); };
function rsi(a, n) { const out = Array(a.length).fill(null); let g = 0, l = 0; for (let i = 1; i < a.length; i++) { const d = a[i] - a[i - 1], G = Math.max(d, 0), L = Math.max(-d, 0);
  if (i <= n) { g += G; l += L; if (i === n) { g /= n; l /= n; out[i] = l ? 100 - 100 / (1 + g / l) : 100; } } else { g = (g * (n - 1) + G) / n; l = (l * (n - 1) + L) / n; out[i] = l ? 100 - 100 / (1 + g / l) : 100; } } return out; }
// ATR de Wilder ; sans plus haut/plus bas réels, le vrai range se réduit à l'écart ouverture/clôture/clôture précédente.
function atr(B, n) { const out = Array(B.length).fill(null); let sum = 0, a = null; for (let i = 0; i < B.length; i++) { const pc = i ? B[i - 1].c : B[i].o; const tr = Math.max(B[i].h - B[i].l, Math.abs(B[i].h - pc), Math.abs(B[i].l - pc));
  if (i < n) { sum += tr; if (i === n - 1) a = sum / n; } else a = (a * (n - 1) + tr) / n; out[i] = a; } return out; }
// Pivots (fractales) : un sommet/creux en i n'est connu qu'à la barre i + w (pas de regard vers le futur).
function pivots(B, w) { const P = []; for (let i = w; i < B.length - w; i++) { let hi = true, lo = true; for (let j = i - w; j <= i + w; j++) { if (j === i) continue; const L = j < i; if (L ? B[j].h >= B[i].h : B[j].h > B[i].h) hi = false; if (L ? B[j].l <= B[i].l : B[j].l < B[i].l) lo = false; } // plateau : seul le premier point compte
  if (hi) P.push({ i, k: i + w, type: 'H', p: B[i].h }); if (lo) P.push({ i, k: i + w, type: 'L', p: B[i].l }); } return P; }
function levelsAt(P, k, last, pct, from) { const cl = []; for (const p of P.filter(p => p.k <= k && p.i >= from).map(p => p.p).sort((x, y) => x - y)) { const c = cl.find(c => Math.abs(c.v - p) / c.v < pct / 100); if (c) { c.v = (c.v * c.n + p) / (c.n + 1); c.n++; } else cl.push({ v: p, n: 1 }); }
  return { sup: cl.filter(c => c.v < last).sort((x, y) => y.v - x.v), res: cl.filter(c => c.v > last).sort((x, y) => x.v - y.v) }; }

// ---------- Évaluation d'une barre (étapes 1 à 4) ----------
function context(B, I, k, p, tf) {
  const b = B[k], c = b.c, A = I.atr[k], [eF, eM, eS] = I.ema.map(e => e[k]), sl = p[tf].pente;
  const slope = e => e[k] != null && e[k - sl] != null ? e[k] - e[k - sl] : null; const sF = slope(I.ema[0]), sM = slope(I.ema[1]), sS = slope(I.ema[2]);
  // 1. Régime et volatilité
  const regime = eM == null ? 'range' : c > eM && eF > eM && sM > 0 ? 'hausse' : c < eM && eF < eM && sM < 0 ? 'baisse' : 'range';
  const piv = I.piv.filter(q => q.k <= k), H = piv.filter(q => q.type === 'H').slice(-2), L = piv.filter(q => q.type === 'L').slice(-2);
  const hh = H.length === 2 && H[1].p > H[0].p, hl = L.length === 2 && L[1].p > L[0].p, lh = H.length === 2 && H[1].p < H[0].p, ll = L.length === 2 && L[1].p < L[0].p;
  const lastLow = L.length ? L[L.length - 1].p : null;
  const lv = levelsAt(I.piv, k, c, p.pivots.regroupement_pct, Math.max(0, k - 250));
  const atrPct = A / c * 100, atrHist = I.atrPct.slice(Math.max(0, k - p.volatilite.historique), k).filter(x => x != null), atrMed = median(atrHist);
  const F = B.slice(Math.max(1, k - p.liquidite.fenetre + 1), k + 1), hasVol = B.slice(Math.max(0, k - p.liquidite.fenetre + 1), k + 1).some(x => x.v != null);
  const f0 = Math.max(1, k - p.liquidite.fenetre + 1), noVol = hasVol ? F.filter(x => !(x.v > 0)).length / F.length : null, flat = F.filter((x, j) => x.c === B[f0 + j - 1].c).length / F.length;
  const vS = hasVol ? B.slice(k - p.volume.fenetre_courte + 1, k + 1).reduce((a, x) => a + (x.v || 0), 0) / p.volume.fenetre_courte : null;
  const vM = hasVol ? median(B.slice(Math.max(0, k - p.volume.fenetre_mediane + 1), k + 1).map(x => x.v || 0)) : null;
  return { k, t: b.t, c, o: b.o, prev: B[k - 1].c, A, atrPct, atrRatio: atrMed ? atrPct / atrMed : null, eF, eM, eS, sF, sM, sS, rsi: I.rsi[k], rsiPrev: I.rsi[k - 1],
    rsiMin: Math.min(...I.rsi.slice(Math.max(0, k - p.rebond.fenetre_rsi), k).filter(x => x != null)), regime, hh, hl, lh, ll, lastLow, lv,
    noVol, flat, hasVol, volOk: hasVol && vM != null ? vS >= vM && vS > 0 : null, lowTest: Math.min(...B.slice(Math.max(0, k - p.rebond.fenetre_test + 1), k + 1).map(x => x.l)) };
}
function filters(x, p) { // filtres de sécurité : marché plat / sans volume / volatilité anormale
  const out = []; if (x.noVol != null && x.noVol > p.liquidite.part_sans_volume_max) out.push(['illiquide', `Marché illiquide : aucun échange sur ${Math.round(x.noVol * 100)} % des ${p.liquidite.fenetre} dernières séances`]);
  else if (x.flat > p.liquidite.part_cours_plat_max) out.push(['marche_plat', `Cours inchangé sur ${Math.round(x.flat * 100)} % des ${p.liquidite.fenetre} dernières séances : marché plat, signal illisible`]);
  if (x.atrRatio != null && x.atrRatio > p.volatilite.ratio_max) out.push(['volatilite', `Volatilité anormale : ${fmt(x.atrRatio)} fois sa moyenne habituelle`]);
  return out;
}
function momentumSetup(x, p, active, tfp) {
  if (x.eF == null || x.eM == null || x.rsi == null) return null;
  // invalidation structurelle : dernier creux ascendant s'il existe sous le cours, sinon EMA rapide
  const inv = (x.hl && x.lastLow != null && x.lastLow < x.c ? x.lastLow : x.eF) - p.momentum.marge_invalidation_atr * x.A;
  const ok = active
    ? x.regime !== 'baisse' && x.rsi >= p.rsi.momentum_sortie && x.c > x.eF - p.momentum.marge_invalidation_atr * x.A // hystérésis : sortie plus large que l'entrée
    : x.regime === 'hausse' && (x.hh && x.hl) && x.c > x.eF && x.sF > 0 && x.rsi >= p.rsi.momentum_entree && x.rsi < p.rsi.epuisement;
  if (!ok) return null;
  let sc = 40; const why = [];
  if (x.hh && x.hl) { sc += 15; why.push('sommets et creux ascendants'); } why.push(`cours au-dessus des moyennes (EMA ${fmt(x.eF)} > ${fmt(x.eM)})`);
  if (x.eS != null && x.c > x.eS && x.sS > 0) sc += 10; if (x.rsi >= 55 && x.rsi <= 68) sc += 10; why.push(`RSI ${Math.round(x.rsi)}`);
  if (x.volOk) { sc += 10; why.push('volumes au-dessus de la médiane'); }
  return { signal: 'MOMENTUM_ACHAT', score: sc, why, inv, rule: v => `Clôture sous ${fmt(v)} F (dernier creux ascendant, à défaut EMA ${tfp.ema[0]}, moins ${fmt(p.momentum.marge_invalidation_atr)} ATR), ou RSI sous ${p.rsi.momentum_sortie}` };
}
function reboundSetup(x, p, tfp) {
  if (x.eM == null || x.rsi == null || !isFinite(x.rsiMin)) return null;
  const heavy = x.regime === 'baisse' && (x.eS != null ? x.c < x.eS && x.sS < 0 : x.lh && x.ll); if (heavy) return null;
  const cands = [...x.lv.sup.filter(s => s.n >= p.pivots.contacts_min).map(s => ({ v: s.v, name: `support ${fmt(s.v)} F (${s.n} contacts)`, n: s.n })),
    { v: x.eM, name: `EMA ${tfp.ema[1]}`, n: 1 }, ...(x.eS != null ? [{ v: x.eS, name: `EMA ${tfp.ema[2]}`, n: 2 }] : [])].filter(s => s.v != null && s.v < x.c);
  const z = cands.find(s => Math.abs(x.lowTest - s.v) <= p.rebond.proximite_atr * x.A); if (!z) return null;
  const rsiOk = x.rsiMin < p.rsi.zone_basse && x.rsi >= p.rsi.zone_basse && x.rsi > x.rsiPrev, react = x.c > x.prev && x.c >= x.o;
  if (!rsiOk || !react) return null;
  const inv = z.v - p.rebond.marge_invalidation_atr * x.A; let sc = 40 + Math.min(20, z.n * 5); const why = [`test de la zone ${z.name}`, `RSI ressorti de la zone basse (${Math.round(x.rsi)})`, 'clôture en hausse'];
  if (x.regime === 'hausse') sc += 10; if (x.eS != null && x.c > x.eS) sc += 5; if (x.volOk) { sc += 10; why.push('volume de réaction'); }
  return { signal: 'REBOND_ACHAT', score: sc, why, inv, zone: z.v, rule: v => `Clôture sous ${fmt(v)} F (cassure de la zone ${z.name}, moins ${fmt(p.rebond.marge_invalidation_atr)} ATR)` };
}

// ---------- Machine à états avec hystérésis ----------
function evaluate(barsIn, tf, opts) {
  const p = merge(DEFAULTS, opts && opts.params), tfp = p[tf] || p.J; const B = tf === 'S' ? weekly(barsIn) : clean(barsIn); const n = B.length;
  const base = { schema_version: SCHEMA_VERSION, timeframe: tf, timeframe_label: TF[tf], asof: n ? B[n - 1].t : null, close: n ? B[n - 1].c : null, disclaimer: DISCLAIMER };
  if (n < tfp.min_barres) return { ...base, signal: 'INVALIDATION_NE_PAS_ACHETER', label: LABELS.INVALIDATION_NE_PAS_ACHETER, causes: ['historique'], reason: `Historique trop court (${n} ${tf === 'S' ? 'semaines' : 'séances'}, il en faut ${tfp.min_barres}) : configuration illisible`,
    invalidation_rule: 'Aucun scénario tant que l\'historique est insuffisant', invalidation_price: null, confidence_score: 0, confidence_label: 'Faible', warnings: [], regime: null, since: null, history: [] };
  const C = B.map(b => b.c), I = { ema: tfp.ema.map(e => ema(C, e)), rsi: rsi(C, p.rsi.n), atr: atr(B, p.atr.n), piv: pivots(B, p.pivots.w) }; I.atrPct = I.atr.map((a, i) => a == null ? null : a / C[i] * 100);
  let st = { signal: 'ATTENTE', since: null, inv: null, lvl: null, age: 0, hard: false }, out = null; const hist = [];
  const dfr = t => t ? t.slice(8, 10) + '/' + t.slice(5, 7) : '';
  for (let k = Math.max(tfp.min_barres - 1, n - p.hysteresis.historique, 1); k < n; k++) {
    const x = context(B, I, k, p, tf); const warn = [], causes = []; let res = null, lvl = null;
    const F = filters(x, p); // filtres de sécurité
    // 4a. invalidation du scénario en cours (clôture sous son niveau)
    if ((st.signal === 'MOMENTUM_ACHAT' || st.signal === 'REBOND_ACHAT') && x.c < st.inv) { causes.push('invalidation_atteinte'); lvl = st.inv; res = { why: [`clôture ${fmt(x.c)} F sous le niveau d'invalidation ${fmt(st.inv)} F du scénario ${LABELS[st.signal]}`] }; }
    // 4b. cassure franche en clôture d'un support clé connu la veille
    const brk = res ? null : levelsAt(I.piv, k - 1, x.prev, p.pivots.regroupement_pct, Math.max(0, k - 250)).sup.find(s => s.n >= p.cassure.contacts_min && x.prev >= s.v && x.c < s.v - p.cassure.marge_atr * x.A);
    if (brk) { causes.push('cassure_support'); lvl = brk.v; res = { why: [`cassure en clôture du support clé ${fmt(brk.v)} F (${brk.n} contacts)`] }; }
    // hystérésis : une invalidation baissière tient au moins N clôtures, puis jusqu'à une reclôture au-dessus du niveau cassé (ou durée max)
    if (!res && st.hard && (st.age + 1 < p.hysteresis.refroidissement || (x.c <= st.lvl && st.age + 1 < p.cassure.duree_max))) { res = { why: st.why }; causes.push(...st.causes); lvl = st.lvl; }
    let setup = null;
    if (!res && !F.length) {
      setup = momentumSetup(x, p, st.signal === 'MOMENTUM_ACHAT', tfp);
      if (!setup && st.signal === 'REBOND_ACHAT' && st.age + 1 < p.rebond.duree_max) setup = { ...st.setup, kept: true, why: [...st.setup.why.filter(w => !/^signal du/.test(w)), 'signal du ' + dfr(st.since)] };
      if (!setup) setup = reboundSetup(x, p, tfp);
      if (setup) { // filtres propres à l'achat : extension, résistance majeure, risque trop grand
        const inv = setup.signal === st.signal && st.inv != null ? Math.max(st.inv, setup.inv) : setup.inv, ext = (x.c - x.eF) / x.A, risk = (x.c - inv) / x.c * 100;
        const R = x.lv.res.find(r => r.n >= p.pivots.contacts_min);
        const extMax = p.momentum.extension_atr - (st.causes && st.causes.includes('extension') ? p.momentum.extension_sortie_atr : 0); // hystérésis : on sort du blocage plus bas qu'on n'y entre
        if (ext > extMax && (x.c / x.eF - 1) * 100 > p.momentum.extension_min_pct) { causes.push('extension'); res = { why: [`cours déjà trop étendu : ${fmt(ext)} ATR (${fmt((x.c / x.eF - 1) * 100)} %) au-dessus de l'EMA ${tfp.ema[0]}, entrée en retard`] }; }
        else if (risk > p.risque_max_pct) { causes.push('extension'); res = { why: [`cours trop loin de son niveau d'invalidation (${fmt(risk)} %) : entrée en retard`] }; }
        else if (setup.signal !== st.signal && R && R.v - x.c < p.resistance.proximite_atr * x.A) { causes.push('resistance'); res = { why: [`résistance majeure à ${fmt(R.v)} F juste au-dessus (${R.n} contacts)`] }; }
        if (res) setup = null; else setup.invNow = inv;
      }
    }
    for (const [c, w] of F) { causes.push(c); res = res || { why: [] }; res.why.push(w); }
    if (res && x.regime === 'baisse') causes.push('tendance_baissiere');
    if (x.hasVol === false) warn.push('Volumes non disponibles : pas de confirmation par le volume');
    else if (setup && !setup.kept && x.volOk === false) warn.push('Volume faible : confirmation par le volume absente');
    if (setup && x.rsi >= p.rsi.epuisement) warn.push(`RSI ${Math.round(x.rsi)} : zone d'épuisement`);
    let sig, score, inv = null, rule = null, why;
    if (res) { sig = 'INVALIDATION_NE_PAS_ACHETER'; why = res.why; score = Math.min(95, 50 + 15 * new Set(causes).size); }
    else if (setup) { sig = setup.signal; why = setup.why; score = setup.score - 10 * warn.length; inv = setup.invNow; rule = setup.rule(inv); }
    else { sig = 'ATTENTE'; score = 30; why = [x.regime === 'baisse' ? 'tendance baissière, pas de zone de rebond validée' : x.regime === 'hausse' ? 'tendance haussière sans point d\'entrée propre (attendre un repli ou une accélération)' : 'consolidation : ni momentum ni rebond confirmé'];
      if (x.regime === 'baisse') causes.push('tendance_baissiere'); }
    const changed = sig !== st.signal, cs = [...new Set(causes)];
    st = { signal: sig, since: changed ? x.t : st.since, inv, lvl, age: changed ? 0 : st.age + 1, setup: setup || null, why, causes: cs, hard: cs.some(c => c === 'cassure_support' || c === 'invalidation_atteinte') };
    if (changed) hist.push({ t: x.t, signal: sig });
    out = { x, sig, score: Math.max(5, Math.min(95, Math.round(score))), why, inv, rule, warn, causes: cs, lvl };
  }
  const { x } = out, sc = out.score;
  const ruleInv = out.sig === 'INVALIDATION_NE_PAS_ACHETER'
    ? (out.causes.includes('illiquide') || out.causes.includes('marche_plat') ? 'Attendre le retour des échanges réguliers' : out.causes.includes('volatilite') ? 'Attendre que la volatilité revienne à la normale' : out.causes.includes('extension') || out.causes.includes('resistance') ? `Attendre un repli vers l'EMA ${tfp.ema[0]} (${fmt(x.eF)} F) ou une clôture franche au-dessus de la résistance` : `Blocage levé après une reclôture au-dessus de ${fmt(out.lvl)} F (au plus tôt dans ${p.hysteresis.refroidissement} séances), ou après ${p.cassure.duree_max} séances sans nouvelle cassure`)
    : out.sig === 'ATTENTE' ? 'Aucun scénario actif à invalider' : out.rule;
  return { ...base, signal: out.sig, label: LABELS[out.sig], reason: out.why.join(' ; ').replace(/^./, m => m.toUpperCase()), invalidation_rule: ruleInv, invalidation_price: r2(out.inv),
    confidence_score: sc, confidence_label: sc >= 70 ? 'Élevée' : sc >= 45 ? 'Moyenne' : 'Faible', warnings: out.warn, causes: out.causes, regime: x.regime, since: st.since,
    indicators: { ema_rapide: r2(x.eF), ema_moyenne: r2(x.eM), ema_lente: r2(x.eS), rsi: r2(x.rsi), atr: r2(x.A), atr_pct: r2(x.atrPct) },
    levels: { support: x.lv.sup[0] ? r2(x.lv.sup[0].v) : null, resistance: x.lv.res[0] ? r2(x.lv.res[0].v) : null }, history: hist.slice(-12) };
}

// ---------- Lecture simple : acheter / conserver / alléger ----------
function verdictOf(r, held) {
  const bear = (r.causes || []).some(c => BEARISH.has(c));
  const V = { MOMENTUM_ACHAT: held ? ['conserver', 'Conserver (tendance porteuse)', 'up'] : ['acheter', 'Acheter', 'up'],
    REBOND_ACHAT: held ? ['conserver', 'Conserver, renfort possible', 'up'] : ['acheter', 'Acheter (rebond)', 'up'],
    ATTENTE: held ? ['conserver', 'Conserver', 'st'] : ['attendre', 'Attendre', 'st'],
    INVALIDATION_NE_PAS_ACHETER: held ? (bear ? ['alleger', 'Alléger', 'dn'] : ['conserver', 'Conserver, ne pas renforcer', 'st']) : ['ne_pas_acheter', 'Ne pas acheter', 'dn'] }[r.signal];
  return { code: V[0], label: V[1], tone: V[2] };
}
// Analyse complète : journalier + hebdomadaire, arbitrage entre unités de temps et lien avec la watchlist.
function analyze(bars, opts = {}) {
  const d = evaluate(bars, 'J', opts), w = evaluate(bars, 'S', opts), f = { ...d, warnings: [...d.warnings], causes: [...(d.causes || [])] };
  const buy = s => s === 'MOMENTUM_ACHAT' || s === 'REBOND_ACHAT';
  if (buy(f.signal) && w.regime && (w.regime === 'baisse' || (w.signal === 'INVALIDATION_NE_PAS_ACHETER' && (w.causes || []).some(c => BEARISH.has(c))))) {
    Object.assign(f, { signal: 'INVALIDATION_NE_PAS_ACHETER', label: LABELS.INVALIDATION_NE_PAS_ACHETER, reason: `Signaux contradictoires : ${d.label} en journalier mais tendance baissière en hebdomadaire`,
      invalidation_rule: 'Attendre que l\'hebdomadaire ne soit plus baissier', invalidation_price: null, confidence_score: 60, causes: [...f.causes, 'contradiction'] });
  } else if (buy(f.signal) && w.regime === 'hausse') { f.confidence_score = Math.min(95, f.confidence_score + 10); f.reason += ' ; tendance hebdomadaire haussière'; }
  else if (buy(f.signal) && w.regime == null) f.warnings.push('Tendance hebdomadaire non mesurable (historique court)');
  const P = opts.plan; if (P && f.close != null) {
    if (P.inv != null && f.close < P.inv) Object.assign(f, { signal: 'INVALIDATION_NE_PAS_ACHETER', label: LABELS.INVALIDATION_NE_PAS_ACHETER, reason: `Clôture ${fmt(f.close)} F sous ton invalidation watchlist (${fmt(P.inv)} F)`,
      invalidation_rule: `Ton plan watchlist est invalidé sous ${fmt(P.inv)} F`, invalidation_price: P.inv, confidence_score: 80, causes: [...f.causes, 'invalidation_watchlist'] });
    else if (buy(f.signal)) { const zmax = P.zmax ?? P.alert, zmin = P.zmin;
      if (zmax != null && f.close <= zmax && (zmin == null || f.close >= zmin)) { f.confidence_score = Math.min(95, f.confidence_score + 5); f.reason += ' ; cours dans ta zone d\'achat'; }
      else if (zmax != null && f.close > zmax) f.warnings.push(`Cours ${fmt((f.close / zmax - 1) * 100)} % au-dessus de ta zone d'achat`);
      if (P.inv != null && (f.invalidation_price == null || P.inv > f.invalidation_price)) f.warnings.push(`Ton invalidation watchlist (${fmt(P.inv)} F) est plus proche que celle du moteur`); }
  }
  f.confidence_label = f.confidence_score >= 70 ? 'Élevée' : f.confidence_score >= 45 ? 'Moyenne' : 'Faible';
  f.verdict = verdictOf(f, !!opts.held); f.symbol = opts.symbol || null; f.weekly = { signal: w.signal, label: w.label, regime: w.regime, confidence_score: w.confidence_score, reason: w.reason, verdict: verdictOf(w, !!opts.held) };
  return f;
}
return { DEFAULTS, LABELS, analyze, evaluate, verdictOf, weekly, clean, SCHEMA_VERSION };
});
