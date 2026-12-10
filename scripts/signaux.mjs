// Détecteur de signaux BRVM (carnet, volume, prix) à partir du Bulletin Officiel de la Cote.
// Lancé par GitHub Actions après scripts/update.mjs (même workflow, mêmes secrets Telegram).
// Écrit : docs/data/boc/AAAA-MM-JJ.json (séance normalisée) et docs/data/signals.json (signaux + journal).
// Seuils : docs/data/signaux-config.json. Aucune donnée de portefeuille n'est lue ni écrite ici.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseBoc, matchSymbols } from './boc-parse.mjs';
import { buildDay, computeAll, stats, dayMessage, weekMessage } from './signaux-calc.mjs';

const { SUPABASE_URL, SUPABASE_SERVICE_KEY, TELEGRAM_TOKEN, TELEGRAM_CHAT_ID } = process.env;
const REPRISE = +(process.env.SIGNAUX_REPRISE || 0); // jours calendaires d'archives à relire (0 = automatique)
const TEST = process.env.SIGNAUX_TEST === 'true';
const DIR = 'docs/data/boc', SIG = 'docs/data/signals.json', CFG = 'docs/data/signaux-config.json';
const BASE = 'https://www.brvm.org', UA = { 'User-Agent': 'Mozilla/5.0 (patrimoine-perso)' };
const cfg = JSON.parse(readFileSync(CFG, 'utf8'));
const now = new Date(), today = now.toISOString().slice(0, 10); // Abidjan = UTC
const sleep = ms => new Promise(r => setTimeout(r, ms));
const isoOf = ymd => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;

const H = SUPABASE_SERVICE_KEY ? { apikey: SUPABASE_SERVICE_KEY, ...(SUPABASE_SERVICE_KEY.startsWith('eyJ') ? { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` } : {}) } : null;
const rest = async path => { if (!H || !SUPABASE_URL) return []; const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: H }); if (!r.ok) throw new Error(path + ' -> ' + r.status); return r.json(); };

async function telegram(text) {
  if (!TELEGRAM_TOKEN) { console.log('[Telegram non configuré]\n' + text); return false; }
  const chat = TELEGRAM_CHAT_ID || (await rest('meta?k=eq.telegram_chat&select=v').catch(() => []))[0]?.v;
  if (!chat) { console.warn('Telegram : discussion inconnue (envoyez /start au bot)'); return false; }
  for (let k = 0; k < 3; k++) {
    try { const r = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }) });
      if (r.ok) { console.log('Telegram : message envoyé'); return true; } console.warn('Telegram -> ' + r.status + ' ' + await r.text()); return false;
    } catch (e) { console.warn('Telegram, essai ' + (k + 1) + ' : ' + e.message); await sleep(4000); }
  }
  return false;
}

async function getPdf(url) {
  const r = await fetch(url, { headers: UA }); if (!r.ok) return null;
  if (!/pdf/i.test(r.headers.get('content-type') || '')) { r.body?.cancel?.(); return null; }
  const b = Buffer.from(await r.arrayBuffer()); return b.subarray(0, 5).toString() === '%PDF-' ? b : null;
}
const pdfText = buf => { writeFileSync('/tmp/signaux-boc.pdf', buf); return execFileSync('pdftotext', ['-layout', '/tmp/signaux-boc.pdf', '-']).toString(); };

// 1. Liens de la page officielle (source principale) ; ils ne sont jamais devinés quand la page les donne.
async function listed() {
  const r = await fetch(BASE + '/fr/bulletins-officiels-de-la-cote', { headers: UA }); if (!r.ok) throw new Error('liste des BOC -> ' + r.status);
  const html = await r.text(), by = {};
  for (const m of html.matchAll(/href="([^"]*boc_(\d{8})(?:_(\d))?\.pdf)"/gi)) {
    const url = m[1].startsWith('http') ? m[1] : BASE + m[1], d = isoOf(m[2]), v = +(m[3] || 0);
    if (!by[d] || v > by[d].v) by[d] = { url, v };
  }
  return Object.fromEntries(Object.entries(by).map(([d, x]) => [d, x.url]));
}
// 2. Archives et retards de la page : le fichier n'est pris que si brvm.org renvoie bien un PDF.
async function probe(d, variants) {
  const ymd = d.replace(/-/g, '');
  for (const v of variants) { const url = `${BASE}/sites/default/files/boc_${ymd}${v}.pdf`; try { const b = await getPdf(url); if (b) return { url, buf: b }; } catch (e) {} }
  return null;
}

// Gros volumes : titres qui échangent nettement plus que leur moyenne des N séances précédentes (données de marché seulement).
function volumesFor(all, cfg, nDays = 10) {
  const N = cfg.gros_volumes?.seances || 20, xmin = cfg.gros_volumes?.x_min || 2, vmin = cfg.gros_volumes?.valeur_min_fcfa ?? 500000, out = [];
  for (let i = Math.max(1, all.length - nDays); i < all.length; i++) {
    const day = all[i], items = [];
    for (const a of day.actions || []) {
      if (a.suspended || !(a.volume > 0) || (a.value || 0) < vmin) continue;
      const h = []; for (let k = i - 1; k >= 0 && h.length < N; k--) { const x = (all[k].actions || []).find(z => z.symbol === a.symbol); if (x && !x.suspended) h.push(x.volume || 0); }
      if (h.length < 5) continue;
      const avg = h.reduce((s, v) => s + v, 0) / h.length; if (!(avg > 0)) continue;
      const vx = a.volume / avg; if (vx < xmin) continue;
      items.push({ symbol: a.symbol, name: a.name, volume: a.volume, avg: Math.round(avg), vx: +vx.toFixed(1), var: a.var, close: a.close, value: a.value });
    }
    items.sort((x, y) => y.vx - x.vx); out.push({ d: day.date, items });
  }
  return out;
}
async function volumeAlert(v, etat, all = []) {
  if (!v || etat.vol_envoyes?.includes(v.d)) return;
  let x = 3, scope = 'all', off = false, mine = new Set();
  try { const st = await rest('settings?select=targets&limit=5'); const T = st.find(r => r.targets?.volx || r.targets?.vol_scope || r.targets?.vol_off)?.targets || {}; x = +T.volx || 3; scope = T.vol_scope || 'all'; off = !!T.vol_off; } catch (e) { console.warn('Réglages gros volumes : ' + e.message); }
  // Watchlist : seuil propre au titre (plan.vol, en nombre de titres) sinon 2 fois la médiane des 20 séances
  const wl = []; try { const day = all.find(d => d.date === v.d), i = all.indexOf(day);
    for (const w of await rest('alerts?select=symbol,plan&kind=eq.watch&plan=not.is.null')) { const a = day?.actions?.find(z => z.symbol === w.symbol); if (!a || !(a.volume > 0)) continue;
      const h = []; for (let k = i - 1; k >= 0 && h.length < 20; k--) { const y = (all[k].actions || []).find(z => z.symbol === w.symbol); if (y && !y.suspended) h.push(y.volume || 0); }
      const med = h.length ? [...h].sort((p, q) => p - q)[Math.floor(h.length / 2)] : 0, lim = +w.plan?.vol || (med > 0 ? 2 * med : null);
      if (lim && a.volume > lim) wl.push({ symbol: a.symbol, name: w.plan?.name || a.name, volume: a.volume, lim, own: !!w.plan?.vol, var: a.var }); } } catch (e) { if (!/400|42703/.test(e.message)) console.warn('Volumes watchlist : ' + e.message); }
  if (off && !wl.length) return;
  try { for (const p of await rest('positions?select=symbol&qty=gt.0')) mine.add(p.symbol); for (const a of await rest('alerts?select=symbol&kind=eq.watch')) mine.add(a.symbol); } catch (e) { console.warn('Titres suivis : ' + e.message); }
  const wls = new Set(wl.map(a => a.symbol)), hit = off ? [] : v.items.filter(a => a.vx >= x && !wls.has(a.symbol)), my = hit.filter(a => mine.has(a.symbol)), oth = hit.filter(a => !mine.has(a.symbol)).slice(0, 5);
  if (!wl.length && !my.length && (scope === 'mine' || !oth.length)) { console.log(`Gros volumes : rien au-dessus de ${x}x le ${v.d}`); etat.vol_envoyes = [...(etat.vol_envoyes || []), v.d]; return; }
  const ln = a => `• <b>${a.symbol}</b> ${a.name ? '(' + a.name + ') ' : ''}: ${a.volume.toLocaleString('fr-FR')} titres, <b>${String(a.vx).replace('.', ',')}x</b> sa moyenne · cours ${a.var >= 0 ? '+' : ''}${String(a.var ?? 0).replace('.', ',')} %`;
  let t = `📊 <b>Gros volumes · séance du ${v.d.slice(8, 10)}/${v.d.slice(5, 7)}</b>\n(au moins ${x} fois la moyenne des 20 dernières séances)`;
  if (wl.length) t += `\n\n<b>Ta watchlist : volume anormal</b>\n` + wl.map(a => `• <b>${a.symbol}</b> ${a.name ? '(' + a.name + ') ' : ''}: ${a.volume.toLocaleString('fr-FR')} titres, au-dessus de ${a.own ? 'ton seuil de ' : '2 fois la médiane, soit '}${Math.round(a.lim).toLocaleString('fr-FR')} · cours ${a.var >= 0 ? '+' : ''}${String(a.var ?? 0).replace('.', ',')} %`).join('\n');
  if (my.length) t += `\n\n<b>Tes titres et ta liste de surveillance</b>\n` + my.map(ln).join('\n');
  if (scope !== 'mine' && oth.length) t += `\n\n<b>Ailleurs sur la cote</b>\n` + oth.map(ln).join('\n');
  t += `\n\nUn gros volume montre qu'un acteur achète ou vend beaucoup : regarde si le cours confirme avant d'agir.\nhttps://cedricaka1212.github.io/mon-patrimoine/#signaux`;
  if (await telegram(t)) etat.vol_envoyes = [...(etat.vol_envoyes || []), v.d];
}

async function main() {
  mkdirSync(DIR, { recursive: true });
  const stored = () => readdirSync(DIR).filter(f => /^\d{4}-\d\d-\d\d\.json$/.test(f)).map(f => f.slice(0, 10)).sort();
  const have = new Set(stored());
  const prevState = existsSync(SIG) ? JSON.parse(readFileSync(SIG, 'utf8')) : {};
  const etat = prevState.etat || { envoyes: [], illisibles: [], semaines: [] };

  // Séances à traiter : liste officielle + jours ouvrés récents absents de la liste + reprise d'historique
  let list = {}; try { list = await listed(); } catch (e) { console.warn(e.message); }
  const todo = new Map();
  for (const [d, url] of Object.entries(list)) {
    if (!have.has(d)) todo.set(d, { url });
    else { try { const j = JSON.parse(readFileSync(`${DIR}/${d}.json`, 'utf8')); if (!j.qc?.ok && j.url !== url) todo.set(d, { url }); } catch (e) {} }
  }
  const days = n => { const out = []; for (let k = 0; k <= n; k++) { const dt = new Date(now.getTime() - k * 864e5); if ([0, 6].includes(dt.getUTCDay())) continue; out.push(dt.toISOString().slice(0, 10)); } return out; };
  const recent = days(6).filter(d => !have.has(d) && !todo.has(d) && !list[d]);
  for (const d of recent) { const p = await probe(d, ['_2', '']); if (p) { console.log('BOC trouvé hors liste : ' + p.url); todo.set(d, p); } }
  const back = REPRISE || (have.size + todo.size < cfg.mediane_seances + 5 ? 45 : 0);
  if (back) {
    console.log(`Reprise de l'historique : ${back} jours`);
    for (const d of days(back)) { if (have.has(d) || todo.has(d) || d > today) continue;
      const p = await probe(d, ['_2', '', '_1', '_0', '_3']); if (p) todo.set(d, p); await sleep(250); }
  }
  if (!todo.size && !TEST && prevState.config_hash === JSON.stringify(cfg)) { console.log('Aucun nouveau BOC : rien à faire'); return; }

  // Lecture, contrôles qualité, enregistrement des séances
  const done = [];
  for (const d of [...todo.keys()].sort()) {
    const t = todo.get(d);
    try {
      const buf = t.buf || await getPdf(t.url); if (!buf) { console.warn(`${d} : PDF introuvable (${t.url})`); continue; }
      const parsed = parseBoc(pdfText(buf));
      const before = stored().filter(x => x < d).pop();
      const prevDay = before && (new Date(d) - new Date(before)) / 864e5 <= 6 ? JSON.parse(readFileSync(`${DIR}/${before}.json`, 'utf8')) : null;
      const day = buildDay(parsed, d, t.url, prevDay, cfg, matchSymbols);
      if (parsed.actions.length < 10) { console.warn(`${d} : BOC illisible (${parsed.actions.length} actions)`); done.push({ d, url: t.url, ok: false, errors: day.qc.errors }); continue; }
      writeFileSync(`${DIR}/${d}.json`, JSON.stringify(day));
      console.log(`${d} : ${day.actions.length} actions, carnet ${Object.keys(day.carnet).length}, Composite ${day.composite} %, contrôles ${day.qc.ok ? 'OK' : 'ÉCHEC : ' + day.qc.errors.join(' ; ')}` + (day.qc.rejected.length ? `, lignes rejetées : ${day.qc.rejected.map(x => x.symbol).join(', ')}` : ''));
      done.push({ d, url: t.url, ok: day.qc.ok, errors: day.qc.errors });
    } catch (e) { console.warn(`${d} : ${e.message}`); done.push({ d, url: t.url, ok: false, errors: [e.message] }); }
  }

  // Calcul sur tout l'historique enregistré
  const all = stored().map(d => JSON.parse(readFileSync(`${DIR}/${d}.json`, 'utf8')));
  if (!all.length) { console.log('Aucune séance enregistrée'); return; }
  const since = all[0].date;
  const ext = [], det = [];
  try { for (const p of await rest(`publications?select=symbol,title,d,kind&symbol=not.is.null&kind=in.(avis,rapport)&d=gte.${since}&limit=5000`)) ext.push({ symbol: p.symbol, d: p.d, texte: p.title, source: p.kind === 'rapport' ? 'résultats' : 'avis brvm.org' }); } catch (e) { console.warn('Publications : ' + e.message); }
  try { for (const x of await rest(`dividends?select=symbol,ex_date&symbol=not.is.null&ex_date=gte.${since}&limit=5000`)) if (x.ex_date) det.push({ symbol: x.symbol, d: x.ex_date }); } catch (e) { console.warn('Dividendes : ' + e.message); }
  const sigs = computeAll(all, cfg, ext, det);
  const st = stats(sigs, cfg);
  const keep = all.slice(-cfg.journal_seances).map(x => x.date);
  const last = all[all.length - 1];
  const out = { updated: new Date().toISOString(), seances: all.length, premiere: since, derniere: { date: last.date, composite: last.composite, qc: last.qc, url: last.url },
    stats: st, signals: sigs.filter(s => s.d >= keep[0]).map(({ i, ...s }) => s), volumes: volumesFor(all, cfg), config_hash: JSON.stringify(cfg), etat };

  // Telegram : uniquement pour la dernière séance, si elle est récente
  const fresh = done.filter(x => x.d === last.date || !x.ok).filter(x => (now - new Date(x.d)) / 864e5 <= 4);
  for (const x of fresh) if (!x.ok && !etat.illisibles.includes(x.url)) {
    if (await telegram(`BOC du ${x.d.slice(8, 10)}/${x.d.slice(5, 7)} illisible : aucune alerte aujourd'hui.\n${x.errors.join('\n')}\n${x.url}`)) etat.illisibles.push(x.url);
  }
  const lastDone = done.find(x => x.d === last.date && x.ok);
  if ((lastDone && (now - new Date(last.date)) / 864e5 <= 4 && !etat.envoyes.includes(last.date)) || TEST) {
    const rmin = cfg.telegram?.radar_score_min ?? cfg.niveaux.radar_score;
    const today_s = out.signals.filter(s => s.d === last.date && !s.excluded && s.qc && (s.level !== 'RADAR' || s.score >= rmin));
    let ok = true;
    if (today_s.length) ok = await telegram(dayMessage(last, today_s, cfg));
    else console.log('Aucune alerte ni radar sur la séance du ' + last.date);
    const wd = new Date(last.date + 'T12:00Z').getUTCDay(), monday = new Date(new Date(last.date).getTime() - (wd - 1) * 864e5).toISOString().slice(0, 10);
    if ((wd === 5 && !etat.semaines.includes(monday)) || (TEST && wd === 5)) { if (await telegram(weekMessage(sigs, st, monday, last.date, cfg))) etat.semaines.push(monday); }
    if (ok && !TEST) etat.envoyes.push(last.date);
  }
  { const lv = out.volumes[out.volumes.length - 1]; if (lv && lv.d === last.date && ((lastDone && (now - new Date(last.date)) / 864e5 <= 4) || TEST)) { if (TEST) etat.vol_envoyes = (etat.vol_envoyes || []).filter(d => d !== lv.d); await volumeAlert(lv, etat, all); } }
  etat.vol_envoyes = (etat.vol_envoyes || []).slice(-30);
  etat.envoyes = etat.envoyes.slice(-30); etat.illisibles = etat.illisibles.slice(-30); etat.semaines = etat.semaines.slice(-10);
  writeFileSync(SIG, JSON.stringify(out));
  console.log(`Signaux : ${out.signals.length} sur ${keep.length} séances (${all.length} séances en historique)`, JSON.stringify(st));
}
main().catch(async e => { console.error(e); process.exit(1); });
