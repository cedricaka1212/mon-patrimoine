// Robot quotidien : cours BRVM + crypto, historique du patrimoine, alertes Telegram.
// Lancé par GitHub Actions (voir .github/workflows/update.yml). Aucune dépendance : Node 20.
const { SUPABASE_URL, SUPABASE_SERVICE_KEY, TELEGRAM_TOKEN, TELEGRAM_CHAT_ID } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) throw new Error('SUPABASE_URL et SUPABASE_SERVICE_KEY sont requis');

// Clé legacy (JWT « service_role ») : aussi en Authorization. Nouvelle clé « sb_secret_… » : apikey suffit.
const H = { apikey: SUPABASE_SERVICE_KEY, 'Content-Type': 'application/json', ...(SUPABASE_SERVICE_KEY.startsWith('eyJ') ? { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` } : {}) };
const rest = async (path, opt = {}) => {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...opt, headers: { ...H, ...(opt.headers || {}) } });
  if (!r.ok) throw new Error(`${opt.method || 'GET'} ${path} -> ${r.status} ${await r.text()}`);
  const t = await r.text(); return t ? JSON.parse(t) : null;
};
const upsert = (table, rows, onConflict) => rows.length && rest(`${table}?on_conflict=${onConflict}`, {
  method: 'POST', body: JSON.stringify(rows), headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });

const now = new Date();
const today = now.toISOString().slice(0, 10); // Abidjan = UTC
const num = s => { const t = String(s).replace(/[\s  ]/g, '').replace(',', '.'); const n = parseFloat(t); return isNaN(n) ? null : n; };
const strip = s => s.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').trim();

async function brvm() {
  const day = now.getUTCDay();
  if (day === 0 || day === 6) { console.log('Week-end : pas de séance BRVM'); return []; }
  const r = await fetch('https://www.brvm.org/fr/cours-actions/0', { headers: { 'User-Agent': 'Mozilla/5.0 (patrimoine-perso)' } });
  if (!r.ok) throw new Error('brvm.org -> ' + r.status);
  const html = await r.text();
  const rows = [];
  for (const tr of html.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const td = (tr.match(/<td[\s\S]*?<\/td>/gi) || []).map(strip);
    if (td.length < 7 || !/^[A-Z]{3,6}$/.test(td[0])) continue;
    const [symbol, name, volume, prev, open, close, v] = td;
    rows.push({ symbol, d: today, name, volume: num(volume), prev: num(prev), open: num(open), close: num(close), var: num(v), cur: 'XOF', market: 'BRVM' });
  }
  if (rows.length < 20) throw new Error(`Tableau BRVM illisible (${rows.length} lignes) : la page a peut-être changé`);
  await upsert('quotes', rows, 'symbol,d');
  console.log(`BRVM : ${rows.length} cours enregistrés`);
  return rows;
}

const COINS = { BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', BNB: 'binancecoin', XRP: 'ripple', USDT: 'tether', USDC: 'usd-coin', ADA: 'cardano', DOGE: 'dogecoin', TON: 'the-open-network', TRX: 'tron', DOT: 'polkadot', LTC: 'litecoin', AVAX: 'avalanche-2', LINK: 'chainlink' };
async function crypto(symbols) {
  const want = [...new Set(symbols)].filter(s => COINS[s]);
  if (!want.length) return;
  const r = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${want.map(s => COINS[s]).join(',')}&vs_currencies=usd&include_24hr_change=true`);
  if (!r.ok) { console.warn('CoinGecko -> ' + r.status); return; }
  const j = await r.json();
  const rows = want.filter(s => j[COINS[s]]).map(s => ({ symbol: s, d: today, name: COINS[s], close: j[COINS[s]].usd, var: j[COINS[s]].usd_24h_change ?? null, cur: 'USD', market: 'CRYPTO' }));
  await upsert('quotes', rows, 'symbol,d');
  console.log(`Crypto : ${rows.map(r => r.symbol).join(', ')}`);
}

async function telegram(text) {
  if (!TELEGRAM_TOKEN) return console.log('[Telegram non configuré] ' + text);
  let chat = TELEGRAM_CHAT_ID;
  if (!chat) chat = (await rest('meta?k=eq.telegram_chat&select=v'))[0]?.v;
  if (!chat) { // première fois : on récupère la discussion où l'utilisateur a envoyé /start
    const u = await (await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/getUpdates`)).json();
    chat = u.result?.map(x => x.message?.chat).filter(c => c?.type === 'private').pop()?.id;
    if (!chat) return console.warn('Envoyez /start à votre bot Telegram pour recevoir les alertes');
    await upsert('meta', [{ k: 'telegram_chat', v: String(chat) }], 'k');
  }
  const r = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text, parse_mode: 'HTML' }) });
  if (!r.ok) console.warn('Telegram -> ' + r.status + ' ' + await r.text());
}


// ---------- Publications officielles (BOC, avis, rapports des sociétés cotées) ----------
const BASE = 'https://www.brvm.org';
const get = async url => { const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (patrimoine-perso)' } }); if (!r.ok) throw new Error(url + ' -> ' + r.status); return r.text(); };
const abs = h => h.startsWith('http') ? h : BASE + h;
function pdfRows(html) {
  const out = [];
  for (const tr of html.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const href = (tr.match(/href="([^"]+\.pdf)"/i) || [])[1]; if (!href) continue;
    const td = (tr.match(/<td[\s\S]*?<\/td>/gi) || []).map(strip).filter(Boolean);
    const url = abs(href); const title = td[0] || decodeURIComponent(url.split('/').pop());
    const m = url.match(/(\d{8})/); const d = m ? `${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6, 8)}` : null;
    const dm = td.join(' ').match(/(\d{2})\/(\d{2})\/(\d{4})/);
    out.push({ url, title, d: dm ? `${dm[3]}-${dm[2]}-${dm[1]}` : d });
  }
  return out;
}
const words = s => new Set(String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !['SA', 'DE', 'DU', 'LA', 'ET', 'COTE', 'IVOIRE', 'CI'].includes(w)));
function matchSymbol(issuer, quotes) {
  const a = words(issuer); let best = null, score = 0;
  for (const q of quotes) { const b = words(q.name); let n = 0; for (const w of a) if (b.has(w)) n++; const sc = n / Math.max(1, Math.min(a.size, b.size)); if (sc > score) { score = sc; best = q.symbol; } }
  return score >= 0.6 ? best : null;
}
async function publications(brvmQuotes) {
  const rows = [];
  rows.push(...pdfRows(await get(BASE + '/fr/bulletins-officiels-de-la-cote')).slice(0, 30).map(r => ({ ...r, kind: 'boc' })));
  rows.push(...pdfRows(await get(BASE + '/fr/marche/avis-et-publications/avis')).map(r => ({ ...r, kind: 'avis' })));
  // Rapports de chaque société cotée
  const issuers = [];
  for (let page = 0; page < 4; page++) {
    const html = await get(BASE + '/fr/rapports-societes-cotees' + (page ? '?page=' + page : ''));
    for (const m of html.matchAll(/href="(\/fr\/rapports-societe-cotes\/[^"?#]+)"[^>]*>([\s\S]*?)<\/a>/gi)) issuers.push({ path: m[1], name: strip(m[2]) });
  }
  const seen = new Set();
  for (const is of issuers) {
    if (seen.has(is.path)) continue; seen.add(is.path);
    try {
      const symbol = matchSymbol(is.name, brvmQuotes);
      rows.push(...pdfRows(await get(BASE + is.path)).slice(0, 15).map(r => ({ ...r, kind: 'rapport', issuer: is.name, symbol })));
    } catch (e) { console.warn(e.message); }
  }
  // Associer les avis aux titres cités dans leur intitulé
  for (const r of rows) if (r.kind === 'avis' && !r.symbol) {
    const t = ' ' + r.title.toUpperCase() + ' ';
    const q = brvmQuotes.find(q => t.includes(' ' + q.symbol + ' ')) ; if (q) r.symbol = q.symbol;
    else { const s = matchSymbol(r.title.split(' - ').pop(), brvmQuotes); if (s) r.symbol = s; }
  }
  const uniq = Object.values(Object.fromEntries(rows.map(r => [r.url, { issuer: null, symbol: null, ...r }])));
  for (let i = 0; i < uniq.length; i += 200) await upsert('publications', uniq.slice(i, i + 200), 'url');
  console.log(`Publications : ${uniq.length} (BOC, avis, rapports de ${seen.size} sociétés)`);
}

const fmt = n => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(n);
const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

async function main() {
  const positions = await rest('positions?select=*');
  const alerts = await rest('alerts?select=*&triggered_at=is.null');
  let errors = [];
  try { await brvm(); } catch (e) { errors.push(e.message); console.error(e); }
  const hour = now.getUTCHours();
  if (process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' || (hour >= 15 && hour < 18)) {
    try { const bq = (await rest("latest_quotes?select=symbol,name&market=eq.BRVM")); await publications(bq); } catch (e) { errors.push('publications : ' + e.message); console.error(e); }
  }
  await crypto([...positions.filter(p => p.cls === 'cry').map(p => (p.symbol || '').toUpperCase()), ...alerts.map(a => a.symbol)]).catch(e => errors.push(e.message));

  const q = Object.fromEntries((await rest('latest_quotes?select=symbol,close,cur,name')).map(x => [x.symbol, x]));

  // Alertes
  for (const a of alerts) {
    const x = q[a.symbol]; if (!x || x.close == null) continue;
    const hit = a.dir === 'above' ? x.close >= a.target : x.close <= a.target;
    if (!hit) continue;
    await rest(`alerts?id=eq.${a.id}`, { method: 'PATCH', body: JSON.stringify({ triggered_at: new Date().toISOString(), triggered_px: x.close }), headers: { Prefer: 'return=minimal' } });
    const unit = x.cur === 'XOF' ? 'F CFA' : x.cur;
    await telegram(`🔔 <b>${esc(a.symbol)}</b> ${a.dir === 'above' ? 'a dépassé' : 'est passé sous'} ${fmt(a.target)} ${unit}\nCours : <b>${fmt(x.close)} ${unit}</b>`);
  }

  // Historique du patrimoine de chaque utilisateur
  const settings = Object.fromEntries((await rest('settings?select=*')).map(s => [s.user_id, s]));
  const tot = {};
  for (const p of positions) {
    const x = p.symbol && q[p.symbol.toUpperCase()];
    const px = x?.close ?? p.px ?? p.pru; const cur = x ? x.cur : p.cur;
    const rate = cur === 'EUR' ? 655.957 : cur === 'USD' ? (+settings[p.user_id]?.usd || 600) : 1;
    tot[p.user_id] = (tot[p.user_id] || 0) + (+p.qty) * (+px) * rate;
  }
  await upsert('snapshots', Object.entries(tot).map(([user_id, v]) => ({ user_id, d: today, v })), 'user_id,d');

  if (errors.length) { await telegram('⚠️ Mise à jour des cours incomplète : ' + esc(errors.join(' | '))); process.exitCode = 1; }
}
main().catch(async e => { console.error(e); await telegram('⚠️ Le robot de cours a échoué : ' + esc(e.message)).catch(() => {}); process.exit(1); });
