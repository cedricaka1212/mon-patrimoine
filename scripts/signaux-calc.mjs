// Calcul des signaux BRVM à partir des séances normalisées (docs/data/boc/AAAA-MM-JJ.json).
// Fonctions pures : aucune lecture réseau ni fichier.
export const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const tick = (px, cfg) => { for (const t of cfg.pas_cotation) if (t.jusqu_a == null || px < t.jusqu_a) return t.pas; return 5; };
const fr = (n, d = 0) => n == null ? '—' : Number(n).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/[  ]/g, ' ');
const pct = (n, d = 2) => (n > 0 ? '+' : '') + fr(n, d) + ' %';

// Contrôles qualité d'une séance (bloquants pour les alertes)
export function qualityCheck(parsed, prevDay, cfg) {
  const C = cfg.controles, errors = [], rejected = [], adjusted = [];
  const actions = [];
  for (const a of parsed.actions) {
    if (a.volume > 0 && a.close > 0) { const e = Math.abs(a.value / (a.volume * a.close) - 1) * 100;
      if (!(e < C.ecart_valeur_max_pct)) { rejected.push({ symbol: a.symbol, raison: `volume × clôture ≠ valeur (écart ${fr(e, 0)} %)`, ligne: a.raw }); continue; } }
    actions.push(a);
  }
  if (prevDay) {
    const pc = Object.fromEntries(prevDay.actions.map(a => [a.symbol, a.close]));
    for (const a of actions) { const c = pc[a.symbol]; if (c != null && a.prev != null && Math.abs(a.prev - c) > 0.5) adjusted.push({ symbol: a.symbol, prev: a.prev, veille: c }); }
    if (adjusted.length > C.cours_precedent_ecarts_max) errors.push(`cours précédent différent de la clôture de la veille (${prevDay.date}) pour ${adjusted.length} titres : ${adjusted.slice(0, 6).map(x => x.symbol).join(', ')}`);
  }
  if (actions.length < C.actions_min) errors.push(`seulement ${actions.length} actions lues (minimum ${C.actions_min})`);
  return { ok: errors.length === 0, errors, rejected, adjusted, actions };
}

// Calcule les signaux de toutes les séances. days : séances triées par date croissante.
export function computeAll(days, cfg, extInfos = [], extDetach = []) {
  const N = cfg.mediane_seances, out = [], rawBy = {}; // rawBy[sym] = [{i, raw}]
  const idxOf = Object.fromEntries(days.map((d, i) => [d.date, i]));
  // infos publiques par symbole et par date (BOC + publications du robot + infos manuelles)
  const infos = {};
  const addInfo = (sym, d, texte, source) => { if (!sym || !d) return; (infos[sym] ||= []).push({ d, texte, source }); };
  for (const d of days) for (const x of d.infos || []) for (const s of x.symbols) addInfo(s, d.date, x.texte, 'BOC');
  for (const x of extInfos) addInfo(x.symbol, x.d, x.texte, x.source || 'brvm.org');
  for (const x of cfg.infos_manuelles || []) addInfo(x.symbol, x.d, x.texte, 'manuel');
  const detach = {}; for (const x of extDetach) (detach[x.symbol] ||= []).push(x.d);
  for (let i = 0; i < days.length; i++) {
    const day = days[i]; const by = Object.fromEntries(day.actions.map(a => [a.symbol, a]));
    // vague sectorielle
    const wave = {}; for (const a of day.actions) if (a.sector && a.var >= cfg.relatif.vague_hausse_pct) wave[a.sector] = (wave[a.sector] || 0) + 1;
    const dWin = days.slice(Math.max(0, i - cfg.info_publique.detachement_exclu_seances + 1), i + 1).map(x => x.date);
    const iWin0 = days[Math.max(0, i - cfg.info_publique.seances)]?.date;
    for (const a of day.actions) {
      if (a.suspended || a.close == null) continue;
      const hist = []; for (let k = i - 1; k >= 0 && hist.length < N; k--) { const h = days[k].actions.find(x => x.symbol === a.symbol); if (h && !h.suspended) hist.push(h.volume || 0); }
      if (hist.length < cfg.historique_min_seances) continue;
      // plancher : une médiane vaut au moins la valeur minimale de l'univers (évite les médianes nulles des titres peu échangés)
      const med = Math.max(1, median(hist), cfg.univers.valeur_min_fcfa / a.close);
      const b = day.carnet?.[a.symbol] || { buyQty: 0, sellQty: 0 };
      // univers
      if ((a.value || 0) < cfg.univers.valeur_min_fcfa && (b.buyQty || 0) < cfg.univers.carnet_min_x_mediane * med) continue;
      const pts = { P: 0, V: 0, C: 0, R: 0, S: 0 }, notes = [], flags = [];
      // P
      const noPx = (cfg.univers.prix_ignore || []).includes(a.symbol);
      if (!noPx) pts.P = a.var >= cfg.prix.seuil_2pts_pct ? 2 : a.var >= cfg.prix.seuil_1pt_pct ? 1 : 0;
      else flags.push('tick 1 F = 2 % : prix ignoré');
      // V
      const vx = (a.volume || 0) / med;
      if (vx > cfg.volume.x_bloc) { flags.push('bloc possible : vérifier les transactions sur dossier'); }
      else pts.V = vx >= cfg.volume.x_2pts ? 2 : vx >= cfg.volume.x_1pt ? 1 : 0;
      // C
      let cKind = null; const K = cfg.carnet, bq = b.buyQty || 0, sq = b.sellQty || 0;
      if (b.buyPx === 'M' && bq > 0 && !sq) { const p = bq >= K.marche_sans_vendeur_x_2pts * med ? 2 : 1; if (p > pts.C) { pts.C = p; cKind = 'marche'; } }
      const ratio = sq ? bq / sq : (bq ? Infinity : 0);
      if (bq >= K.mur_x_mediane * med && ratio >= K.mur_ratio_achat_vente) { if (2 > pts.C) { pts.C = 2; cKind = 'mur'; } }
      else if (ratio >= K.ratio_1pt && bq >= K.ratio_1pt_x_mediane * med) { if (1 > pts.C) { pts.C = 1; cKind = 'ratio'; } }
      // R
      const rel = day.composite != null ? a.var - day.composite : null;
      const isWave = a.sector && (wave[a.sector] || 0) >= cfg.relatif.vague_nb_titres && a.var > 0;
      if (isWave) { pts.R = -1; flags.push(`vague sectorielle ${a.sector} (${wave[a.sector]} titres ≥ +${cfg.relatif.vague_hausse_pct} %)`); }
      else if (rel != null && rel >= cfg.relatif.ecart_composite_points) pts.R = 1;
      const raw = pts.P + pts.V + pts.C + pts.R;
      // S : un autre signal ≥ 2 sur le titre dans les 10 séances précédentes
      const past = (rawBy[a.symbol] || []).filter(x => x.i >= i - cfg.persistance.seances && x.i < i && x.raw >= cfg.persistance.score_min);
      if (past.length) pts.S = 1;
      (rawBy[a.symbol] ||= []).push({ i, raw });
      const score = raw + pts.S;
      // niveau
      let level = null;
      if (score >= cfg.niveaux.alerte_score) level = 'ALERTE';
      else if (score >= cfg.niveaux.radar_score) level = 'RADAR';
      else if (pts.C === 2 && a.var <= cfg.niveaux.silencieux_variation_max_pct) level = 'SILENCIEUX';
      if (!level) continue;
      // N : info publique / détachement
      const inf = [...new Map((infos[a.symbol] || []).filter(x => x.d >= iWin0 && x.d <= day.date).map(x => [x.d + x.texte, x])).values()];
      const det = (day.adjusted || []).some(x => x.symbol === a.symbol) || dWin.some(d => days[idxOf[d]]?.adjusted?.some(x => x.symbol === a.symbol)) || (detach[a.symbol] || []).some(d => d >= dWin[0] && d <= day.date);
      // texte
      const plafond = a.var >= cfg.prix.plafond_pct - 0.1;
      const parts = [];
      if (pts.P || a.var <= -4) parts.push(pct(a.var) + (plafond ? ' au plafond' : ''));
      if (pts.V || vx > cfg.volume.x_bloc) parts.push(`${fr(a.volume)} titres (${fr(vx, 1)}x médiane)`);
      if (cKind === 'marche') parts.push(`${fr(bq)} titres demandés au marché sans vendeur`);
      else if (cKind === 'mur' || cKind === 'ratio') parts.push(`${cKind === 'mur' ? 'mur de ' : ''}${fr(bq)} titres à l'achat à ${fr(b.buyPx)} contre ${fr(sq)} à la vente`);
      if (!parts.length) parts.push(pct(a.var));
      const t = tick(a.close, cfg);
      const entry = Math.floor(a.close * (1 + cfg.execution.entree_max_pct / 100) / t) * t;
      out.push({ d: day.date, i, symbol: a.symbol, name: a.name, sector: a.sector, level, score, pts, close: a.close, prev: a.prev, var: a.var, rel: rel == null ? null : +rel.toFixed(2),
        volume: a.volume, med: Math.round(med), medN: hist.length, vx: +vx.toFixed(2), book: { bq, bp: b.buyPx ?? null, sq, sp: b.sellPx ?? null }, cKind,
        entry, invalidation: a.prev, size: Math.round(cfg.execution.taille_max_x_mediane * med), wall: cKind === 'mur' ? b.buyPx : null,
        info: inf.map(x => ({ d: x.d, texte: x.texte, source: x.source })), tag: inf.length ? 'réaction à une info' : 'précurseur', excluded: det ? 'détachement / ajustement de cours récent' : null,
        flags: hist.length < N ? [...flags, `médiane indicative (${hist.length} séances)`] : flags, desc: parts.join(', '), qc: day.qc?.ok !== false });
    }
  }
  // résultats à J+1, J+5, J+10 (clôture vs clôture du signal)
  for (const s of out) { s.res = {};
    for (const h of [1, 5, 10]) { const d = days[s.i + h]; const a = d?.actions.find(x => x.symbol === s.symbol); s.res['j' + h] = a && a.close ? +((a.close / s.close - 1) * 100).toFixed(2) : null; }
    // invalidation touchée ?
    let inv = null; for (let h = 1; h <= 10 && days[s.i + h]; h++) { const a = days[s.i + h].actions.find(x => x.symbol === s.symbol); if (a && a.close < s.invalidation) { inv = days[s.i + h].date; break; } }
    s.invalidated = inv;
  }
  return out;
}

export function stats(signals, cfg) {
  const H = 'j' + cfg.reussite.horizon, st = {};
  for (const lv of ['ALERTE', 'RADAR', 'SILENCIEUX']) {
    const L = signals.filter(s => s.level === lv && !s.excluded && s.qc), done = L.filter(s => s.res[H] != null), d10 = L.filter(s => s.res.j10 != null);
    const avg = (a, k) => a.length ? +(a.reduce((x, s) => x + s.res[k], 0) / a.length).toFixed(2) : null;
    st[lv] = { n: L.length, mesures: done.length, reussite: done.length ? +(done.filter(s => s.res[H] >= cfg.reussite.hausse_min_pct).length / done.length * 100).toFixed(0) : null,
      moy_j5: avg(L.filter(s => s.res.j5 != null), 'j5'), moy_j10: avg(d10, 'j10'), precurseurs: L.filter(s => s.tag === 'précurseur').length };
  }
  return st;
}

// Message Telegram du jour (texte brut)
export function dayMessage(day, sigs, cfg) {
  const dd = day.date.slice(8, 10) + '/' + day.date.slice(5, 7);
  const L = [`BRVM ${dd} — Composite ${day.composite == null ? 'n.d.' : pct(day.composite)}`];
  const order = { ALERTE: 0, RADAR: 1, SILENCIEUX: 2 };
  for (const s of [...sigs].sort((a, b) => order[a.level] - order[b.level] || b.score - a.score)) {
    if (s.level === 'ALERTE') {
      L.push('', `ALERTE ${s.symbol} (score ${s.score}) : ${s.desc}.`);
      L.push(`Entrée max ${fr(s.entry)} — pas de poursuite si ouverture au plafond. Invalidation < ${fr(s.invalidation)}. Taille max ~${fr(Math.round(s.size / 100) * 100 || s.size)} titres.`);
      L.push(`Info publique ${cfg.info_publique.seances} séances : ${s.info.length ? s.info.map(x => `${x.texte} (${x.d.slice(8, 10)}/${x.d.slice(5, 7)})`).join(' ; ') + ' → réaction à une info, pas un précurseur' : 'aucune'}.`);
    } else if (s.level === 'RADAR') {
      L.push('', `RADAR ${s.symbol} (score ${s.score}) : ${s.desc}.` + (s.info.length ? ' Réaction à une info publique.' : ''));
    } else {
      L.push('', `RADAR ${s.symbol} (accumulation silencieuse) : ${s.desc}. Ordre limite au niveau du mur, jamais au-dessus de ${fr(s.close)} ; annuler si le mur disparaît.`);
    }
    const fl = s.flags.filter(f => !/^médiane indicative/.test(f)); if (fl.length) L.push('⚑ ' + fl.join(' ; '));
  }
  const ind = sigs.map(s => s.medN).filter(n => n < cfg.mediane_seances); if (ind.length) L.push('', `Médiane calculée sur ${Math.min(...ind)} séances seulement : seuils indicatifs.`);
  L.push('', 'Ce signal n\'est pas une preuve d\'information privilégiée.');
  return L.join('\n');
}

export function weekMessage(signals, stt, fromDate, toDate, cfg) {
  const W = signals.filter(s => s.d >= fromDate && s.d <= toDate && !s.excluded && s.qc);
  const L = [`BRVM — résumé de la semaine (${fromDate.slice(8, 10)}/${fromDate.slice(5, 7)} au ${toDate.slice(8, 10)}/${toDate.slice(5, 7)})`];
  if (!W.length) L.push('Aucune alerte ni aucun radar cette semaine.');
  for (const s of W) L.push(`${s.d.slice(8, 10)}/${s.d.slice(5, 7)} ${s.level === 'SILENCIEUX' ? 'RADAR silencieux' : s.level} ${s.symbol} (score ${s.score}) à ${fr(s.close)}` + (s.res.j1 != null ? ` · J+1 ${pct(s.res.j1, 1)}` : ''));
  const open = signals.filter(s => s.d < fromDate && (s.res.j5 != null || s.res.j10 != null) && s.level !== 'SILENCIEUX' && !s.excluded).slice(-5);
  if (open.length) { L.push('', 'Résultats des signaux précédents :'); for (const s of open) L.push(`${s.d.slice(8, 10)}/${s.d.slice(5, 7)} ${s.level} ${s.symbol} : J+5 ${s.res.j5 == null ? 'n.d.' : pct(s.res.j5, 1)}, J+10 ${s.res.j10 == null ? 'n.d.' : pct(s.res.j10, 1)}`); }
  L.push('', 'Taux de réussite (J+' + cfg.reussite.horizon + ' ≥ +' + cfg.reussite.hausse_min_pct + ' %) : ' + ['ALERTE', 'RADAR', 'SILENCIEUX'].map(k => `${k === 'SILENCIEUX' ? 'silencieux' : k.toLowerCase()} ${stt[k].reussite == null ? 'n.d.' : stt[k].reussite + ' %'} (${stt[k].mesures})`).join(', ') + '.');
  return L.join('\n');
}

// Séance normalisée (ce qui est écrit dans docs/data/boc/AAAA-MM-JJ.json)
export function buildDay(parsed, date, url, prevDay, cfg, matchSymbols) {
  const qc = qualityCheck(parsed, prevDay, cfg);
  const actions = qc.actions.map(a => ({ symbol: a.symbol, name: a.name, sector: a.sector, prev: a.prev, open: a.open, close: a.close, var: a.var, volume: a.volume, value: a.value, suspended: a.suspended || undefined }));
  const carnet = {}; for (const [s, b] of Object.entries(parsed.carnet)) if (b.buyQty || b.sellQty) carnet[s] = { buyQty: b.buyQty, buyPx: b.buyPx, sellPx: b.sellPx, sellQty: b.sellQty };
  const alias = cfg.alias_emetteurs || {};
  const infos = [];
  const push = (type, x, texte) => { let symbols = matchSymbols(x.emetteur + ' ' + (x.objet || ''), parsed.actions);
    for (const [k, v] of Object.entries(alias)) if (v && (' ' + (x.emetteur + ' ' + (x.objet || '')).toUpperCase() + ' ').includes(' ' + k + ' ')) symbols.push(v);
    symbols = [...new Set(symbols)]; infos.push({ type, symbols, texte }); };
  for (const x of parsed.communiques) push('communiqué', x, `Communiqué ${x.emetteur} : ${x.nature || x.objet}`);
  for (const x of parsed.avis) push('avis', x, `Avis ${x.n || ''} : ${x.nature || ''} — ${x.objet || ''}`.replace(/\s+/g, ' '));
  for (const x of parsed.operations) push('opération', x, `Opération en cours : ${x.emetteur} — ${x.objet}`);
  return { date, url, composite: parsed.composite, brvm30: parsed.brvm30,
    qc: { ok: qc.ok, errors: qc.errors, rejected: qc.rejected, n: actions.length },
    adjusted: qc.adjusted, actions, carnet, infos };
}
