// Alertes de cours BRVM sur Telegram, selon config/alertes-cours.json. N'envoie que des messages, ne passe jamais d'ordre.
// Lancé par .github/workflows/alertes-cours.yml. Mémoire (alertes déjà parties) : table meta, clé alertes_cours.
import { readFileSync, readdirSync } from 'node:fs';
import { parsePage, evaluate, checkConfig } from './alertes-calc.mjs';
const { SUPABASE_URL, SUPABASE_SERVICE_KEY: KEY, TELEGRAM_TOKEN, TELEGRAM_CHAT_ID } = process.env;
if (!SUPABASE_URL || !KEY || !TELEGRAM_TOKEN) throw new Error('SUPABASE_URL, SUPABASE_SERVICE_KEY et TELEGRAM_TOKEN sont requis');
const H = { apikey: KEY, 'Content-Type': 'application/json', ...(KEY.startsWith('eyJ') ? { Authorization: `Bearer ${KEY}` } : {}) };
const rest = async (path, opt = {}) => { const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...opt, headers: { ...H, ...(opt.headers || {}) } });
  if (!r.ok) throw new Error(`${path.split('?')[0]} -> ${r.status}`); const t = await r.text(); return t ? JSON.parse(t) : null; };
const getMeta = async k => (await rest(`meta?k=eq.${k}&select=v`))[0]?.v;
const setMeta = (k, v) => rest('meta?on_conflict=k', { method: 'POST', body: JSON.stringify([{ k, v }]), headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
async function telegram(text) {
  const chat = TELEGRAM_CHAT_ID || await getMeta('telegram_chat'); if (!chat) { console.warn('Telegram : discussion inconnue'); return false; }
  const r = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true }) })
    .catch(() => null); // pas de détail : l'adresse contient le jeton
  if (!r?.ok) console.warn('Telegram -> ' + (r?.status || 'injoignable')); return !!r?.ok;
}

const today = new Date().toISOString().slice(0, 10);
let C, errs; try { C = JSON.parse(readFileSync('config/alertes-cours.json', 'utf8')); errs = checkConfig(C); } catch (e) { errs = ['fichier illisible (virgule ou guillemet en trop ?)']; }
if (errs.length) {
  console.error(errs.join('\n'));
  if ((await getMeta('alertes_cours_err')) !== today && await telegram('⚠️ <b>Fichier des seuils à corriger</b>\nAucune alerte de cours ne part tant que config/alertes-cours.json contient une erreur.')) await setMeta('alertes_cours_err', today);
  process.exit(1);
}
let page = null;
try { const r = await fetch('https://www.brvm.org/fr/cours-actions/0', { headers: { 'User-Agent': 'Mozilla/5.0 (patrimoine-perso)' }, signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error('brvm.org -> ' + r.status); page = parsePage(await r.text()); }
catch (e) { console.warn('Cours non reçus : ' + e.message); }
const boc = readdirSync('docs/data/boc').filter(f => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().slice(-40).map(f => JSON.parse(readFileSync('docs/data/boc/' + f, 'utf8')))
  .filter(d => d.qc?.ok).map(d => ({ date: d.date, vol: Object.fromEntries(d.actions.filter(a => !a.suspended).map(a => [a.symbol, a.volume ?? 0])), close: Object.fromEntries(d.actions.map(a => [a.symbol, a.close])) }));

const { msgs, st, log } = evaluate({ C, page, boc, st: JSON.parse((await getMeta('alertes_cours')) || '{}') });
console.log(log.join('\n'));
let ko = 0;
// La mémoire est enregistrée après chaque envoi : une alerte non envoyée sera retentée, une alerte envoyée ne repart pas
for (const m of msgs) { if (await telegram(m.text)) { m.done(st); await setMeta('alertes_cours', JSON.stringify(st)); console.log('Envoyé : ' + m.text.replace(/<[^>]*>/g, '').split('\n').slice(0, 2).join(' · ')); } else ko++; }
await setMeta('alertes_cours', JSON.stringify(st));
if (ko) { console.error(ko + ' message(s) non envoyé(s), nouvel essai au prochain passage'); process.exit(1); }
