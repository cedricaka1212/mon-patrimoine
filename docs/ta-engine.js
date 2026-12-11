// Moteur de verdict technique BRVM (v2). Spécification : spec/verdict-technique.md, schéma : spec/verdict-technique.schema.json
// Règles retenues après un test sur 10 ans de bulletins officiels (août 2016 - déc. 2026, phases haussières, baissières et plates).
// Pur calcul, sans réseau ni donnée personnelle : utilisable dans l'app (window.TAEngine) et sous Node (require).
(function (root, factory) { const m = factory(); if (typeof module === 'object' && module.exports) module.exports = m; else root.TAEngine = m; })(typeof self !== 'undefined' ? self : this, function () {
'use strict';
const SCHEMA_VERSION = 2;
// Paramètres par défaut. Surchargeables par la clé facultative "verdict_technique" de docs/data/signaux-config.json (même structure).
const DEFAULTS = {
  marche: { fenetre: 120, hausse_pct: 8, baisse_pct: -8, sortie_pct: 4 },          // régime du BRVM Composite sur ~6 mois, avec hystérésis
  cassure: { fenetre: 20, duree: 1, marge_atr: 0.5 },                                // clôture au-dessus du plus haut des 20 séances précédentes (à jouer à la séance suivante)
  plafond: { seuil_pct: 7.4, duree: 1 },                                             // clôture à la limite de +7,5 %
  repli: { min_pct: 3, max_pct: 7.4, duree: 1, marge_atr: 1 },                       // baisse de 3 à 7 % en une séance (hors plancher et détachement)
  gap: { min_pct: 2, volume_x: 2, duree: 1 },                                         // ouverture ≥ +2 % au-dessus de la veille, clôture ≥ ouverture
  // phases du BRVM Composite où chaque signal battait (plafond seul : non, il n'apporte rien sans gap)
  // un titre pris au hasard (test 2016-2026, sous-périodes 2016-2020 et 2021-2026)
  phases: { gap_volume: ['hausse', 'plat', 'baisse'], gap_cassure: ['hausse'], gap: ['hausse'], plafond: [], cassure: ['hausse'], repli: ['hausse'] },
  volume: { fenetre: 20, x_bonus: 2 },
  liquidite: { fenetre: 20, part_sans_echange_max: 0.5 },
  atr: { n: 14 },
  min_barres: { J: 25, S: 25 },
};
// Résultats du test 2016-2026 de CE moteur, achat à la clôture de la séance qui suit le signal, revente 20 séances plus tard :
// ex = écart moyen vs BRVM Composite (points), net = part des achats gagnants après ~2,8 % de frais aller-retour, n = nombre de cas.
const STATS = {
  gap_volume: { hausse: { ex: 3.6, net: 53, n: 519 }, plat: { ex: 7.7, net: 39, n: 380 }, baisse: { ex: 6.5, net: 35, n: 345 } },
  gap_cassure: { hausse: { ex: 8.1, net: 55, n: 386 } },
  cassure: { hausse: { ex: 1.7, net: 49, n: 3267 } },
  repli: { hausse: { ex: 1.5, net: 44, n: 2344 } },
  REFERENCE: { hausse: { ex: 1.1, net: 42 }, plat: { ex: 0.0, net: 30 }, baisse: { ex: 0.6, net: 28 } },
};
const LABELS = { MOMENTUM_ACHAT: 'Momentum Achat', REBOND_ACHAT: 'Rebond Achat', INVALIDATION_NE_PAS_ACHETER: 'Invalidation / Ne pas acheter', ATTENTE: 'Pas de signal' };
const TF = { J: 'Journalier', S: 'Hebdomadaire' };
// « Alléger » seulement quand TON invalidation watchlist est franchie : sur 2016-2026, un scénario cassé ou un marché baissier
// ne faisaient pas moins bien que la moyenne ensuite, donc pas de vente conseillée sur ces seuls motifs.
const BEARISH = new Set(['invalidation_watchlist']);
const DISCLAIMER = "Aide à l'analyse technique sur clôtures confirmées, fondée sur des moyennes passées (un signal sur deux environ ne bat pas le marché). Pas un conseil financier garanti.";

const merge = (a, b) => { if (!b || typeof b !== 'object') return a; const o = { ...a }; for (const k of Object.keys(b)) o[k] = a && typeof a[k] === 'object' && !Array.isArray(a[k]) ? merge(a[k], b[k]) : b[k]; return o; };
const num = v => (v == null || v === '' || !isFinite(+v)) ? null : +v;
const r2 = v => v == null || !isFinite(v) ? null : Math.round(v * 100) / 100;
const fmt = v => v == null ? '—' : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: Math.abs(v) < 100 ? 2 : 0 }).format(v);
const median = a => { const b = a.filter(x => x != null).sort((x, y) => x - y); const n = b.length; return n ? (n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2) : null; };
const dfr = t => t ? t.slice(8, 10) + '/' + t.slice(5, 7) : '';

// ---------- Données d'entrée ----------
// Barres : [{t:'AAAA-MM-JJ', o, c, v}] ; seule la clôture c > 0 est obligatoire (o absent → o = c ; v absent → pas de contrôle de volume).
function clean(bars) {
  const out = []; for (const b of bars || []) { const c = num(b.c ?? b.close); const t = b.t ?? b.d; if (!(c > 0) || !t) continue; let o = num(b.o ?? b.open); if (!(o > 0)) o = c;
    const v = num(b.v ?? b.volume); out.push({ t: String(t).slice(0, 10), o, c, v: v == null || v < 0 ? null : v }); }
  out.sort((a, b) => a.t < b.t ? -1 : a.t > b.t ? 1 : 0); return out.filter((b, i) => i === out.length - 1 || out[i + 1].t !== b.t);
}
function weekly(bars) {
  const W = new Map(); for (const b of clean(bars)) { const d = new Date(b.t + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); const k = d.toISOString().slice(0, 10);
    const w = W.get(k); if (!w) W.set(k, { ...b }); else { w.c = b.c; w.t = b.t; w.v = w.v == null && b.v == null ? null : (w.v || 0) + (b.v || 0); } }
  return [...W.values()];
}
// ATR sur clôtures (le BOC ne donne ni plus haut ni plus bas) : moyenne de Wilder de max(|c − c-1|, |c − o|).
function atr(B, n) { const out = Array(B.length).fill(null); let s = 0, a = null; for (let i = 1; i < B.length; i++) { const tr = Math.max(Math.abs(B[i].c - B[i - 1].c), Math.abs(B[i].c - B[i].o));
  if (i <= n) { s += tr; if (i === n) a = s / n; } else a = (a * (n - 1) + tr) / n; out[i] = a; } return out; }

// ---------- 1. Régime du marché (BRVM Composite), avec hystérésis ----------
function marketRegimes(market, p) {
  p = p || DEFAULTS; const M = clean((market || []).map(x => ({ t: x.t ?? x.d, c: x.c ?? x.v ?? x.close }))); const T = [], V = []; let st = null; const w = p.marche.fenetre;
  for (let i = w; i < M.length; i++) { const r = (M[i].c / M[i - w].c - 1) * 100;
    if (st === 'hausse' ? r < p.marche.sortie_pct : st === 'baisse' ? r > -p.marche.sortie_pct : true) st = r >= p.marche.hausse_pct ? 'hausse' : r <= p.marche.baisse_pct ? 'baisse' : 'plat';
    T.push(M[i].t); V.push({ regime: st, perf: r }); }
  return { at: t => { let lo = 0, hi = T.length - 1, best = null; while (lo <= hi) { const m = (lo + hi) >> 1; if (T[m] <= t) { best = V[m]; lo = m + 1; } else hi = m - 1; } return best; } };
}

// ---------- 2 à 4. Évaluation par barre ----------
function evaluate(barsIn, tf, opts) {
  opts = opts || {}; const p = merge(DEFAULTS, opts.params); const B = tf === 'S' ? weekly(barsIn) : clean(barsIn); const n = B.length;
  const base = { schema_version: SCHEMA_VERSION, timeframe: tf, timeframe_label: TF[tf], asof: n ? B[n - 1].t : null, close: n ? B[n - 1].c : null, disclaimer: DISCLAIMER };
  const minB = Math.max(p.min_barres[tf] || 25, p.cassure.fenetre + 2);
  if (n < minB) return { ...base, signal: 'INVALIDATION_NE_PAS_ACHETER', label: LABELS.INVALIDATION_NE_PAS_ACHETER, causes: ['historique'], reason: `Historique trop court (${n} ${tf === 'S' ? 'semaines' : 'séances'}, il en faut ${minB}) : pas de verdict fiable`,
    invalidation_rule: "Aucun scénario tant que l'historique est insuffisant", invalidation_price: null, confidence_score: 0, confidence_label: 'Faible', warnings: [], market: null, regime: null, since: null, history: [], track_record: null };
  const A = atr(B, p.atr.n), MK = opts.market && !Array.isArray(opts.market) && opts.market.at ? opts.market : Array.isArray(opts.market) && opts.market.length ? marketRegimes(opts.market, p) : null, ex = new Set(opts.exDates || []);
  let st = { signal: 'ATTENTE', since: null, inv: null, age: 0, trig: null, hard: false, causes: [] }, out = null; const hist = [];
  const dur = k => k === 'repli' ? p.repli.duree : k === 'plafond' ? p.plafond.duree : /^gap/.test(k) ? p.gap.duree : p.cassure.duree;
  for (let k = Math.max(p.cassure.fenetre, 1, n - (opts.lookback || 120)); k < n; k++) {
    const b = B[k], c = b.c, prev = B[k - 1].c, a = A[k] ?? Math.abs(c - prev), varPct = (c / prev - 1) * 100, warn = [], causes = []; let res = null;
    const F = B.slice(Math.max(1, k - p.liquidite.fenetre + 1), k + 1), hasVol = F.some(x => x.v != null), noTrade = hasVol ? F.filter(x => !(x.v > 0)).length / F.length : null;
    const vMed = hasVol ? median(B.slice(Math.max(0, k - p.volume.fenetre), k).map(x => x.v || 0)) : null, volX = hasVol && vMed > 0 ? (b.v || 0) / vMed : null;
    const mk = MK && tf === 'J' ? MK.at(b.t) : null, regime = mk ? mk.regime : null;
    const buyNow = st.signal === 'MOMENTUM_ACHAT' || st.signal === 'REBOND_ACHAT';
    // 4a. le scénario en cours est-il cassé ? (clôture sous son invalidation)
    if (buyNow && c < st.inv) { causes.push('invalidation_atteinte'); res = [`clôture ${fmt(c)} F sous le niveau d'invalidation ${fmt(st.inv)} F du ${LABELS[st.signal]} du ${dfr(st.since)}`]; }
    else if (st.hard && st.age + 1 < 3) { res = st.why; causes.push(...st.causes.filter(x => x === 'invalidation_atteinte')); }   // hystérésis : 3 clôtures avant de réarmer
    // 2. setups du jour : plafond +7,5 %, cassure du plus haut de 20 séances, repli de 3 à 7 %
    const W = B.slice(k - p.cassure.fenetre, k).map(x => x.c), hi = Math.max(...W), lo = Math.min(...W);
    let setup = null, skipped = null;
    if (!res) {
      const gap = b.o >= prev * (1 + p.gap.min_pct / 100) && c >= b.o, gapPct = (b.o / prev - 1) * 100, gapTxt = `ouverture en gap de +${fmt(gapPct)} % tenue jusqu'à la clôture`;
      const C = [];   // candidats, du plus fort au plus faible (résultats 2016-2026)
      if (gap && volX != null && volX >= p.gap.volume_x) C.push({ kind: 'gap_volume', inv: prev, why: [`${gapTxt}, avec un volume ${fmt(volX)} fois la normale : le signal le plus solide sur 10 ans, toutes phases du marché`], rule: v => `Clôture sous ${fmt(v)} F (gap refermé)` });
      if (gap && c > hi) C.push({ kind: 'gap_cassure', inv: prev, why: [`${gapTxt} et clôture au-dessus du plus haut des ${p.cassure.fenetre} dernières séances (${fmt(hi)} F)`], rule: v => `Clôture sous ${fmt(v)} F (gap refermé)` });
      if (gap && !hasVol) C.push({ kind: 'gap', inv: prev, why: [gapTxt], rule: v => `Clôture sous ${fmt(v)} F (gap refermé)` });
      if (varPct >= p.plafond.seuil_pct) C.push({ kind: 'plafond', inv: prev, why: [`clôture au plafond de +7,5 % (${fmt(varPct)} %) : à la BRVM la hausse continue souvent par paliers`], rule: v => `Clôture sous ${fmt(v)} F (cours d'avant le plafond)` });
      if (c > hi) C.push({ kind: 'cassure', inv: hi - p.cassure.marge_atr * a, why: [`clôture au-dessus du plus haut des ${p.cassure.fenetre} dernières ${tf === 'S' ? 'semaines' : 'séances'} (${fmt(hi)} F)`], rule: v => `Clôture sous ${fmt(v)} F (retour sous l'ancien plus haut, moins ${fmt(p.cassure.marge_atr)} ATR)` });
      if (-varPct >= p.repli.min_pct && -varPct < p.repli.max_pct && !ex.has(b.t)) C.push({ kind: 'repli', signal: 'REBOND_ACHAT', inv: c - p.repli.marge_atr * a, why: [`repli de ${fmt(-varPct)} % en une séance : à la BRVM ces excès se corrigent souvent dans les semaines suivantes`], rule: v => `Clôture sous ${fmt(v)} F (nouvelle baisse de plus d'un ATR)` });
      // chaque signal n'est retenu que dans les phases du marché où il battait le hasard sur 2016-2026
      const okReg = x => !regime || (p.phases[x.kind] || []).includes(regime);
      setup = C.find(okReg) || null; if (setup) setup.signal = setup.signal || 'MOMENTUM_ACHAT';
      if (!setup && C.length && regime !== 'baisse') skipped = `${C[0].why[0]}, mais en marché ${regime === 'plat' ? 'plat' : regime} ce signal n'a pas battu le hasard sur 2016-2026`;
      if (!setup && C.length && regime === 'baisse') { setup = { ...C[0], signal: C[0].signal || 'MOMENTUM_ACHAT', blocked: true }; }
      if (setup) { setup.t = b.t; setup.volX = volX; st.trig = setup; }
      // maintien du scénario (hystérésis) : valable plusieurs séances tant que l'invalidation tient
      else if (st.trig && st.trig.signal && !st.hard && st.age + 1 < dur(st.trig.kind) && c >= (st.inv ?? st.trig.inv) && (buyNow || st.causes.every(x => x === 'marche_baissier'))) setup = { ...st.trig, kept: true };
    }
    // 1 + 4. filtres de sécurité : titre illiquide, marché baissier
    if (noTrade != null && noTrade > p.liquidite.part_sans_echange_max) { causes.push('illiquide'); res = (res || []).concat(`titre illiquide : aucun échange sur ${Math.round(noTrade * 100)} % des ${p.liquidite.fenetre} dernières séances`); }
    if (regime === 'baisse' && setup && setup.blocked) { causes.push('marche_baissier'); res = (res || []).concat(`${setup.why[0]}, mais le BRVM Composite est en phase baissière (${fmt(mk.perf)} % sur 6 mois)  : sur 2016-2026, ce signal ne battait pas le hasard en marché baissier`); }
    else if (regime === 'baisse' && res) causes.push('marche_baissier');
    if (!MK && tf === 'J') warn.push('Tendance du BRVM Composite indisponible : filtre de marché non appliqué');
    let sig, why, inv = null, rule = null, score, stat = null;
    if (res) { sig = 'INVALIDATION_NE_PAS_ACHETER'; why = res; score = 60 + 10 * Math.min(3, new Set(causes).size); }
    else if (setup) { sig = setup.signal; inv = setup.kept && st.inv != null ? Math.max(st.inv, setup.inv) : setup.inv; rule = setup.rule(inv);
      why = [...setup.why]; if (setup.kind !== 'gap_volume' && setup.volX != null && setup.volX >= p.volume.x_bonus) why.push(`volume ${fmt(setup.volX)} fois la médiane`); if (setup.kept) why.push('signal du ' + dfr(setup.t));
      if (setup.volX != null && setup.volX < 1) warn.push('Volume faible le jour du signal');
      score = { gap_volume: 80, gap_cassure: 80, gap: 65, plafond: 65, cassure: 60, repli: 45 }[setup.kind] ?? 50; if (setup.kind !== 'gap_volume' && setup.volX >= p.volume.x_bonus) score += 5; score -= 10 * warn.length; stat = ((STATS[setup.kind] || {})[regime]) || null; if (stat) stat = { ...stat, kind: setup.kind }; }
    else { sig = 'ATTENTE'; score = 30; why = skipped ? [skipped] : [regime === 'baisse' ? `BRVM Composite en phase baissière (${fmt(mk.perf)} % sur 6 mois) : pas d'achat conseillé` : `ni cassure du plus haut de ${p.cassure.fenetre} ${tf === 'S' ? 'semaines' : 'séances'} (${fmt(hi)} F), ni plafond, ni repli marqué`]; if (regime === 'baisse') causes.push('marche_baissier'); }
    const changed = sig !== st.signal, cs = [...new Set(causes)];
    st = { signal: sig, since: changed ? b.t : st.since, inv, age: changed ? 0 : st.age + 1, trig: st.trig, why, causes: cs, hard: sig === 'INVALIDATION_NE_PAS_ACHETER' && (changed ? cs.includes('invalidation_atteinte') : st.hard) };
    if (changed) hist.push({ t: b.t, signal: sig });
    if (opts.onBar) opts.onBar(b.t, sig, regime, setup && !res ? setup.kind : null);   // utilisé par le test historique
    out = { b, sig, why, inv, rule, warn, causes: cs, score: Math.max(5, Math.min(95, Math.round(score))), regime, mk, hi, lo, a, stat };
  }
  const o = out, ruleInv = o.sig === 'INVALIDATION_NE_PAS_ACHETER'
    ? (o.causes.includes('marche_baissier') ? `Attendre que le BRVM Composite remonte (au-dessus de ${fmt(-p.marche.sortie_pct)} % sur 6 mois)` : o.causes.includes('illiquide') ? 'Attendre le retour des échanges réguliers' : `Blocage levé après 3 clôtures, puis à la prochaine cassure du plus haut de ${p.cassure.fenetre} séances`)
    : o.sig === 'ATTENTE' ? `Signal d'achat si clôture au-dessus de ${fmt(o.hi)} F (plus haut de ${p.cassure.fenetre} ${tf === 'S' ? 'semaines' : 'séances'})` + (o.regime === 'baisse' ? ' et marché redevenu porteur' : '') : o.rule;
  const ref = STATS.REFERENCE[o.regime];
  const track = o.stat && ref ? `Sur 2016-2026, en marché ${{ hausse: 'haussier', plat: 'plat', baisse: 'baissier' }[o.regime]}, acheter le lendemain de ce signal a fait en moyenne ${o.stat.ex >= 0 ? '+' : ''}${fmt(o.stat.ex)} points de mieux que le Composite en 20 séances (titre pris au hasard : ${ref.ex >= 0 ? '+' : ''}${fmt(ref.ex)}) ; ${o.stat.net} % de ces achats gagnaient après frais.` : null;
  return { ...base, signal: o.sig, label: LABELS[o.sig], reason: o.why.join(' ; ').replace(/^./, m => m.toUpperCase()), invalidation_rule: ruleInv, invalidation_price: r2(o.inv),
    confidence_score: o.score, confidence_label: o.score >= 70 ? 'Élevée' : o.score >= 45 ? 'Moyenne' : 'Faible', warnings: o.warn, causes: o.causes, regime: o.regime,
    market: o.mk ? { regime: o.mk.regime, perf_6m_pct: r2(o.mk.perf) } : null, since: st.since, track_record: track,
    indicators: { plus_haut_20: r2(o.hi), plus_bas_20: r2(o.lo), atr: r2(o.a), variation_jour_pct: r2((o.b.c / B[n - 2].c - 1) * 100) }, history: hist.slice(-12) };
}

// ---------- Lecture simple : acheter / conserver / alléger ----------
function verdictOf(r, held) {
  const bear = (r.causes || []).some(c => BEARISH.has(c));
  const V = { MOMENTUM_ACHAT: held ? ['conserver', 'Conserver (renfort possible)', 'up'] : ['acheter', 'Acheter', 'up'],
    REBOND_ACHAT: held ? ['conserver', 'Conserver (renfort possible)', 'up'] : ['acheter', 'Acheter (rebond)', 'up'],
    ATTENTE: held ? ['conserver', 'Conserver', 'st'] : ['attendre', 'Attendre', 'st'],
    INVALIDATION_NE_PAS_ACHETER: held ? (bear ? ['alleger', 'Alléger', 'dn'] : ['conserver', 'Conserver, ne pas renforcer', 'st']) : ['ne_pas_acheter', 'Ne pas acheter', 'dn'] }[r.signal];
  return { code: V[0], label: V[1], tone: V[2] };
}
// Analyse complète : journalier (verdict) + hebdomadaire (contexte), lien avec la watchlist.
function analyze(bars, opts = {}) {
  const d = evaluate(bars, 'J', opts), w = evaluate(bars, 'S', { ...opts, market: null }), f = { ...d, warnings: [...d.warnings], causes: [...(d.causes || [])] };
  const buy = s => s === 'MOMENTUM_ACHAT' || s === 'REBOND_ACHAT', P = opts.plan;
  if (P && f.close != null) {
    if (P.inv != null && f.close < P.inv) Object.assign(f, { signal: 'INVALIDATION_NE_PAS_ACHETER', label: LABELS.INVALIDATION_NE_PAS_ACHETER, reason: `Clôture ${fmt(f.close)} F sous ton invalidation watchlist (${fmt(P.inv)} F)`,
      invalidation_rule: `Ton plan watchlist est invalidé sous ${fmt(P.inv)} F`, invalidation_price: P.inv, confidence_score: 80, track_record: null, causes: [...f.causes, 'invalidation_watchlist'] });
    else if (buy(f.signal)) { const zmax = P.zmax ?? P.alert, zmin = P.zmin;
      if (zmax != null && f.close <= zmax && (zmin == null || f.close >= zmin)) { f.confidence_score = Math.min(95, f.confidence_score + 5); f.reason += " ; cours dans ta zone d'achat"; }
      else if (zmax != null && f.close > zmax) f.warnings.push(`Cours ${fmt((f.close / zmax - 1) * 100)} % au-dessus de ta zone d'achat`); }
  }
  f.confidence_label = f.confidence_score >= 70 ? 'Élevée' : f.confidence_score >= 45 ? 'Moyenne' : 'Faible';
  f.verdict = verdictOf(f, !!opts.held); f.symbol = opts.symbol || null;
  f.weekly = { signal: w.signal, label: w.label, confidence_score: w.confidence_score, reason: w.reason, verdict: verdictOf(w, !!opts.held) };
  return f;
}
return { DEFAULTS, LABELS, STATS, analyze, evaluate, verdictOf, weekly, clean, marketRegimes, SCHEMA_VERSION };
});
