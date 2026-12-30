// Règles des alertes de cours (config/alertes-cours.json). Calcul pur : ni réseau, ni base, ni ordre de bourse.
const MOIS = { janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12 };
export const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’`]/g, "'").toUpperCase().replace(/\s+/g, ' ').trim();
const strip = s => s.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&apos;|&rsquo;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const num = s => { const t = String(s).replace(/[\s\u00a0\u202f]/g, '').replace(',', '.'); return /^-?\d+(\.\d+)?$/.test(t) ? +t : null; };
const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
export const fmt = n => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(n).replace(/[\u202f\u00a0]/g, ' ');
const jm = d => d.slice(8, 10) + '/' + d.slice(5, 7);

// Page « Cours actions » de brvm.org : cours, date et heure affichées par la bourse, séance ouverte ou fermée
export function parsePage(html) {
  const rows = {};
  for (const tr of html.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const td = (tr.match(/<td[\s\S]*?<\/td>/gi) || []).map(strip);
    if (td.length < 7 || !/^[A-Z]{3,6}$/.test(td[0])) continue;
    rows[td[0]] = { name: td[1], volume: num(td[2]), close: num(td[5]) };
  }
  const t = strip(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' '));
  const m = t.match(/Derni[èe]re mise [àa] jour\s*:?\s*[a-zé]+,?\s*(\d{1,2})(?:er)?\s+([^\s,\d]+),?\s+(\d{4})\s*-\s*(\d{1,2}):(\d{2})/i);
  const mo = m && MOIS[norm(m[2]).toLowerCase()], p = n => String(n).padStart(2, '0');
  return { rows, date: mo ? `${m[3]}-${p(mo)}-${p(m[1])}` : null, heure: mo ? `${p(m[4])}:${m[5]}` : null, fermee: /S[ée]ance ferm[ée]e/i.test(t) };
}

// ---------- Calendrier ----------
export const isSession = (d, C) => ![0, 6].includes(new Date(d + 'T12:00Z').getUTCDay()) && !(C.jours_fermes || []).includes(d);
const shift = (d, n) => new Date(Date.parse(d + 'T12:00Z') + n * 864e5).toISOString().slice(0, 10);
// Séance à laquelle appartient un instant : avant l'ouverture ou un jour fermé, c'est la séance précédente
export function sessionOf(d, h, C) {
  if (isSession(d, C) && h >= (C.ouverture || '09:00')) return d;
  do d = shift(d, -1); while (!isSession(d, C)); return d;
}
export function lagOf(from, to, C) { let n = 0; for (let d = from; d < to;) { d = shift(d, 1); if (isSession(d, C)) n++; } return n; }

export function checkConfig(C) {
  const e = [];
  if (!/^\d{4}-\d\d-\d\d$/.test(C?.valable_jusqu_au || '')) e.push('valable_jusqu_au : date AAAA-MM-JJ attendue');
  for (const [k, T] of Object.entries(C?.titres || {})) for (const r of T.alertes || []) {
    if (!['cours', 'cloture'].includes(r.quand)) e.push(`${k} : « quand » doit être cours ou cloture`);
    if (!['<=', '<', '>=', '>'].includes(r.si)) e.push(`${k} : « si » doit être <=, <, >= ou >`);
    if (!(typeof r.seuil === 'number' && r.seuil > 0)) e.push(`${k} : seuil invalide (${r.seuil})`);
    if (r.volume_x != null && !(r.volume_x > 0 && r.quand === 'cloture')) e.push(`${k} : volume_x demande un nombre et quand = cloture`);
  }
  for (const r of C?.rappels || []) if (!/^\d{4}-\d\d-\d\d$/.test(r.date || '') || !r.texte) e.push('rappel invalide : ' + JSON.stringify(r));
  if (!Object.keys(C?.titres || {}).length) e.push('aucun titre');
  return e;
}

// Code d'un titre du fichier. Titre à venir (nom + pays) : seulement si UN SEUL titre de la cote correspond.
export function codeOf(key, T, rows) {
  if (!T.nom) return rows[key] ? key : null;
  const hit = Object.entries(rows).filter(([, x]) => { const n = ' ' + norm(x.name).replace(/COTE D IVOIRE/, "COTE D'IVOIRE") + ' ';
    return n.includes(' ' + norm(T.nom) + ' ') && T.pays.some(p => n.includes(' ' + norm(p) + ' ')); });
  return hit.length === 1 ? hit[0][0] : null;
}
// Volume médian des n séances d'avant (bulletins officiels) ; null s'il en manque
export function medianVol(boc, sym, before, n) {
  const v = boc.filter(d => d.date < before).sort((a, b) => a.date < b.date ? 1 : -1).map(d => d.vol[sym]).filter(x => x != null).slice(0, n);
  if (v.length < n) return null; v.sort((a, b) => a - b);
  return n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
}

const test = (c, op, s) => op === '<=' ? c <= s : op === '<' ? c < s : op === '>=' ? c >= s : c > s;
const ruleKey = (k, r) => [k, r.quand, r.si, r.seuil, r.volume_x ? 'v' + r.volume_x : ''].join('|');

// page = résultat de parsePage (ou null) ; boc = [{date, vol:{SYM}, close:{SYM}}] ; st = mémoire du robot (tirs, codes, rappels…)
// Renvoie les messages, chacun avec ce qu'il faut mémoriser UNE FOIS envoyé, et la mémoire à garder d'office (réarmements).
export function evaluate({ C, page, boc = [], st = {}, now = new Date() }) {
  const today = now.toISOString().slice(0, 10), hm = now.toISOString().slice(11, 16); // Abidjan et Dakar = UTC
  const S = { tirs: { ...(st.tirs || {}) }, codes: { ...(st.codes || {}) }, rappels: [...(st.rappels || [])], stale: st.stale || null, vu: st.vu || null };
  const msgs = [], log = [];
  if (today > C.valable_jusqu_au) return { msgs, st: S, log: ['Alertes expirées depuis le ' + C.valable_jusqu_au] };

  for (const r of C.rappels || []) { const k = r.date + ' ' + r.texte;
    if (today >= r.date && today <= shift(r.date, 1) && (today > r.date || hm >= '07:00') && !S.rappels.includes(k)) msgs.push({ text: `📅 <b>Rappel du ${jm(r.date)}</b>\n${esc(r.texte)}`, done: s => s.rappels.push(k) }); }

  const ok = page?.date && page.heure && Object.keys(page.rows).length >= 20;
  const seance = ok ? sessionOf(page.date, page.heure, C) : null;
  if (ok) S.vu = { seance, date: page.date, heure: page.heure };
  const last = S.vu, due = sessionOf(today, hm, C);
  if (!last) { log.push('Aucun cours daté reçu'); return { msgs, st: S, log }; }
  const lag = lagOf(last.seance, due, C);
  if (lag > 1) {
    if (S.stale !== last.seance) msgs.push({ text: `⏳ <b>Cours pas à jour</b>\nDernière donnée de brvm.org : ${jm(last.date)} à ${last.heure}. Aucune alerte de cours ne part tant que ça dure.`, done: s => { s.stale = last.seance; } });
    log.push(`Cours pas à jour : ${lag} séances de retard`); return { msgs, st: S, log };
  }
  S.stale = null;
  if (!ok) { log.push('Page des cours illisible à ce passage'); return { msgs, st: S, log }; }

  // Clôture officielle : page de la bourse après la fin de séance ; sinon bulletin officiel de la séance
  const closed = page.fermee && (page.date > seance || page.heure >= (C.cloture || '15:30'));
  const live = new Set(), entries = Object.entries(C.titres).sort((a, b) => (b[1].priorite === 'haute') - (a[1].priorite === 'haute'));
  for (const [key, T] of entries) {
    for (const r of T.alertes) live.add(ruleKey(key, r));
    const sym = codeOf(key, T, page.rows), x = sym && page.rows[sym];
    if (!x || !(x.close > 0)) { log.push(`${key} : pas coté ou cours vide, aucune alerte`); continue; }
    if (T.nom && S.codes[key] !== sym) msgs.push({ text: `🆕 <b>${esc(key)}</b> est coté sous le code <b>${sym}</b> (${esc(x.name)}). Ses alertes sont actives.`, done: s => { s.codes[key] = sym; } });
    const bd = boc.filter(d => d.close[sym] > 0).sort((a, b) => a.date < b.date ? 1 : -1)[0];
    const clo = closed ? { c: x.close, vol: x.volume, d: seance, src: `${jm(page.date)} à ${page.heure}` }
      : bd && lagOf(bd.date, due, C) <= 1 ? { c: bd.close[sym], vol: bd.vol[sym], d: bd.date, src: `clôture du ${jm(bd.date)} (bulletin officiel)` } : null;
    const cur = { c: x.close, vol: x.volume, d: seance, src: `${jm(page.date)} à ${page.heure}` };
    for (const r of T.alertes) {
      const v = r.quand === 'cloture' ? clo : cur, k = ruleKey(key, r); if (!v) continue;
      const down = r.si[0] === '<', pct = (C.rearmement_pct ?? 1) / 100;
      if (S.tirs[k]) { if (down ? v.c >= r.seuil * (1 + pct) : v.c <= r.seuil * (1 - pct)) { delete S.tirs[k]; log.push(`${key} ${r.si} ${r.seuil} : réarmée`); } continue; }
      if (!test(v.c, r.si, r.seuil)) continue;
      let med = null;
      if (r.volume_x) { med = medianVol(boc, sym, v.d, C.seances_mediane || 20); if (!(med > 0) || v.vol == null || v.vol < r.volume_x * med) { log.push(`${key} ${r.si} ${r.seuil} : volume ${v.vol} insuffisant ou médiane inconnue (${med})`); continue; } }
      msgs.push({ sym, action: r.action || null, done: s => { s.tirs[k] = v.d; },
        text: `${/SORTIE$/.test(r.action || '') ? '🛑' : T.priorite === 'haute' ? '🔔' : '👀'} <b>${sym}</b> (${esc(x.name)})\n<b>${esc(r.action || 'Seuil atteint')}</b>\n`
          + `${r.quand === 'cloture' ? 'Clôture' : 'Cours'} : <b>${fmt(v.c)} F</b> · seuil ${esc(r.si.replace('<=', '≤').replace('>=', '≥'))} ${fmt(r.seuil)} F\n`
          + `Volume du jour : ${v.vol == null ? 'inconnu' : fmt(v.vol) + ' titres'}${med ? ` (${fmt(Math.round(v.vol / med * 10) / 10)} fois la médiane de ${fmt(med)})` : ''}\nDonnée : ${v.src}` });
    }
  }
  for (const k of Object.keys(S.tirs)) if (!live.has(k)) delete S.tirs[k]; // seuil modifié ou retiré du fichier
  log.push(`Séance ${seance}, donnée du ${page.date} ${page.heure}, ${closed ? 'clôture' : 'en séance ou avant ouverture'}, ${msgs.length} message(s)`);
  return { msgs, st: S, log };
}
