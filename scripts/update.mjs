import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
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
  // Indice BRVM Composite (affiché dans le bloc « activité du marché »)
  const i = html.search(/BRVM[\s-]*C(?:OMPOSITE)?\b(?![A-Z])/i);
  if (i >= 0) {
    const txt = strip(html.slice(i, i + 800)).replace(/\s+/g, ' ');
    const mm = txt.match(/BRVM-?C(?:OMPOSITE)?\s*(\d[\d\s\u00a0\u202f]*?,\d{2})\s*(-?\d+,\d{2})\s*%/i);
    if (mm) { const v = num(mm[1]), va = num(mm[2]); rows.push({ symbol: 'BRVMC', d: today, name: 'BRVM Composite', volume: null, prev: null, open: null, close: v, var: va, cur: 'PTS', market: 'INDEX' }); console.log(`BRVM Composite : ${v} (${va} %)`); }
    else console.warn('Indice BRVM Composite non lu : ' + txt.slice(0, 160));
  } else console.warn('Indice BRVM Composite introuvable dans la page');
  const i30 = html.search(/BRVM[\s-]*30\b/i);
  if (i30 >= 0) {
    const t30 = strip(html.slice(i30, i30 + 600)).replace(/\s+/g, ' ');
    const m30 = t30.match(/BRVM[\s-]*30\s*(\d[\d\s\u00a0\u202f]*?,\d{2})\s*(-?\d+,\d{2})\s*%/i);
    if (m30) { rows.push({ symbol: 'BRVM30', d: today, name: 'BRVM 30', volume: null, prev: null, open: null, close: num(m30[1]), var: num(m30[2]), cur: 'PTS', market: 'INDEX' }); console.log(`BRVM 30 : ${num(m30[1])}`); }
    else console.warn('Indice BRVM 30 non lu : ' + t30.slice(0, 120));
  }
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

// Envoi d'un PDF (ex. le BOC) ; repli sur un simple lien si l'envoi du fichier échoue
async function telegramDoc(buf, filename, caption, link) {
  if (!TELEGRAM_TOKEN) return console.log('[Telegram non configuré] ' + caption);
  const chat = TELEGRAM_CHAT_ID || (await rest('meta?k=eq.telegram_chat&select=v'))[0]?.v;
  if (chat) {
    for (let k = 0; k < 2; k++) {
      try { const fd = new FormData(); fd.append('chat_id', String(chat)); fd.append('caption', caption); fd.append('parse_mode', 'HTML');
        fd.append('document', new Blob([buf], { type: 'application/pdf' }), filename);
        const r = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendDocument`, { method: 'POST', body: fd });
        if (r.ok) { console.log('Telegram : PDF envoyé'); return true; } console.warn('Telegram PDF -> ' + r.status + ' ' + await r.text()); break;
      } catch (e) { console.warn('Telegram PDF, essai ' + (k + 1) + ' : ' + e.message); await new Promise(z => setTimeout(z, 4000)); }
    }
  }
  return telegram(caption + (link ? `\n${link}` : ''));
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
  let r;
  for (let k = 0; k < 3; k++) {
    try { r = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true }) }); break; }
    catch (e) { console.warn('Telegram, essai ' + (k + 1) + ' : ' + e.message + ' ' + (e.cause?.code || e.cause?.message || '')); if (k === 2) throw e; await new Promise(z => setTimeout(z, 4000)); }
  }
  if (!r.ok) console.warn('Telegram -> ' + r.status + ' ' + await r.text()); else console.log('Telegram : message envoyé');
  return r.ok;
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
    const m = url.match(/(?:^|[^\d])((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?!\d)/); const d = m ? `${m[1]}-${m[2]}-${m[3]}` : null;
    const dm = td.join(' ').match(/(\d{2})\/(\d{2})\/(\d{4})/);
    out.push({ url, title, d: dm ? `${dm[3]}-${dm[2]}-${dm[1]}` : d });
  }
  return out;
}
const ALIAS = { BOA: 'BANK OF AFRICA', BN: 'BENIN', BF: 'BURKINA FASO', TG: 'TOGO', SN: 'SENEGAL', ML: 'MALI', NG: 'NIGER' };
const words = s => new Set(String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).map(w => ALIAS[w] || w).join(' ').split(' ').filter(w => w.length > 1 && !['SA', 'DE', 'DU', 'LA', 'ET', 'COTE', 'IVOIRE', 'CI'].includes(w)));
function matchSymbol(issuer, quotes) {
  const a = words(issuer); let best = null, score = 0;
  for (const q of quotes) { const b = words(q.name); let n = 0; for (const w of a) if (b.has(w)) n++; const sc = n / Math.max(1, Math.min(a.size, b.size)); if (sc > score) { score = sc; best = q.symbol; } }
  return score >= 0.6 ? best : null;
}
// ---------- Veille presse : Sika Finance, Agence Ecofin, Trading Economics et autres (pages publiques et flux RSS) ----------
// Aucun contournement : si un site refuse le robot, il est simplement ignoré (et signalé dans le journal).
const MEDIA_ALIAS = { SNTS: ['SONATEL'], ORAC: ["ORANGE COTE D'IVOIRE", 'ORANGE CI'], SDSC: ['AGL CI', 'AFRICA GLOBAL LOGISTICS', 'BOLLORE TRANSPORT'], TTLS: ['TOTALENERGIES SENEGAL', 'TOTALENERGIES MARKETING SENEGAL'], TTLC: ["TOTALENERGIES COTE D'IVOIRE", 'TOTALENERGIES MARKETING COTE'], SGBC: ["SOCIETE GENERALE COTE D'IVOIRE", 'SGCI'], ETIT: ['ECOBANK TRANSNATIONAL', 'ETI '], ECOC: ["ECOBANK COTE D'IVOIRE", 'ECOBANK CI'], NSBC: ['NSIA BANQUE'], BBGC: ['BRIDGE BANK'], SDCC: ['SODECI'], CIEC: ['CIE CI', "COMPAGNIE IVOIRIENNE D'ELECTRICITE"], CBIBF: ['CORIS BANK'], SIBC: ['SIB CI', 'SOCIETE IVOIRIENNE DE BANQUE'], PALC: ['PALMCI', 'PALM CI'], SPHC: ['SAPH'], SOGC: ['SOGB'], NTLC: ['NESTLE CI', "NESTLE COTE D'IVOIRE"], UNLC: ['UNILEVER CI', "UNILEVER COTE D'IVOIRE"], SMBC: ['SMB CI', 'SOCIETE MULTINATIONALE DE BITUMES'], ONTBF: ['ONATEL', 'MOOV AFRICA BURKINA'], SICC: ['SICOR'], STBC: ['SITAB'], CFAC: ['CFAO MOTORS CI', 'CFAO CI'], PRSC: ['TRACTAFRIC'], BOAC: ["BANK OF AFRICA COTE D'IVOIRE", 'BOA CI', 'BOA COTE'], BOAS: ['BANK OF AFRICA SENEGAL', 'BOA SENEGAL'], BOABF: ['BANK OF AFRICA BURKINA', 'BOA BURKINA'], BOAM: ['BANK OF AFRICA MALI', 'BOA MALI'], BOAN: ['BANK OF AFRICA NIGER', 'BOA NIGER'], BOAB: ['BANK OF AFRICA BENIN', 'BOA BENIN'], ORGT: ['ORAGROUP'], SAFC: ['SAFCA'], SEMC: ['EVIOSYS', 'SEM CI'], SLBC: ['SOLIBRA'], FTSC: ['FILTISAC'], ABJC: ['SERVAIR'], SHEC: ['VIVO ENERGY CI', 'VIVO ENERGY'], LNBB: ['LOTERIE NATIONALE DU BENIN', 'LNB'], SIVC: ['ERIUM', 'AIR LIQUIDE CI'], NEIC: ['NEI-CEDA', 'NEI CEDA'], CABC: ['SICABLE'], STAC: ['SETAO'], UNXC: ['UNIWAX'], SCRC: ['SUCRIVOIRE'] };
const normT = s => ' ' + String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’`]/g, "'").replace(/[^A-Z0-9' ]/g, ' ').replace(/\s+/g, ' ') + ' ';
function mediaKeys(quotes) {
  const K = {};
  for (const q of quotes) { if (!q.symbol || q.market === 'INDEX') continue;
    const nm = normT(q.name).replace(/ (SA|CI|SN|BF|TG|ML|NG|BN|S A) $/, ' ').trim();
    K[q.symbol] = [...new Set([...(MEDIA_ALIAS[q.symbol] || []).map(x => normT(x).trim()), ...(nm.length >= 6 && nm.split(' ').length >= 1 ? [nm] : [])])].filter(Boolean); }
  return K;
}
// Noms ambigus (ex. « Saph », groupe français homonyme de SAPH CI) : rattachés seulement avec un contexte BRVM / Afrique de l'Ouest
// (pays ou mot-clé dans le titre, ou média spécialisé). Les noms qui contiennent déjà le pays, ou uniques, passent directement.
const MEDIA_UNIQUE = new Set(['SONATEL', 'SODECI', 'SUCRIVOIRE', 'PALMCI', 'ORAGROUP', 'ONATEL', 'SITAB', 'SICOR', 'FILTISAC', 'SOLIBRA', 'SETAO', 'UNIWAX', 'SAFCA', 'NEI-CEDA', 'NEI CEDA', 'CORIS BANK', 'NSIA BANQUE', 'SICABLE', 'SOGB', 'AFRICA GLOBAL LOGISTICS', 'ECOBANK TRANSNATIONAL', 'MOOV AFRICA BURKINA', 'LOTERIE NATIONALE DU BENIN', 'SOCIETE MULTINATIONALE DE BITUMES', 'SOCIETE IVOIRIENNE DE BANQUE', "COMPAGNIE IVOIRIENNE D'ELECTRICITE"].map(x => normT(x).trim()));
const MEDIA_CTX = /\b(BRVM|UEMOA|BCEAO|ABIDJAN|DAKAR|OUAGADOUGOU|BAMAKO|COTONOU|LOME|NIAMEY|COTE D'IVOIRE|IVOIRIEN\w*|SENEGAL\w*|BURKINA\w*|MALI(EN\w*)?|BENIN\w*|TOGO\w*|NIGER(IEN\w*)?|AFRIQUE DE L'OUEST|HEVEA|CAOUTCHOUC|SIFCA|CACAO|ANACARDE)\b/;
const MEDIA_AFR_SRC = /sika|abidjan|fraternit|richbourse|brvm|lefaso|senego|seneweb|apanews|aip|linfodrome|koaci|connectionivoirienne|lebabi|lesoleil|burkina24|wakatsera|maliweb|banouto|republicoftogo|ivoire|investir au cameroun/i;
const COUNTRY_TOK = / (CI|SN|BF|ML|NG|BN|TG|COTE D'IVOIRE|SENEGAL|BURKINA|MALI|NIGER|BENIN|TOGO|ABIDJAN)( |$)/;
const dosMatch = (d, t) => { const T = normT(t), has = w => T.includes(' ' + normT(w).trim() + ' '); return (d.words || []).some(has) && (!(d.ctx || []).length || d.ctx.some(has)); };
const symOfTitle = (t, K, src = '') => { const T = normT(t), ctx = MEDIA_CTX.test(T) || MEDIA_AFR_SRC.test(src || '');
  for (const [s, ks] of Object.entries(K)) for (const k of ks) if (T.includes(' ' + k + ' ') && (ctx || MEDIA_UNIQUE.has(k) || COUNTRY_TOK.test(' ' + k + ' '))) return s;
  return null; };
const xmlText = s => strip(String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
async function fetchText(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'patrimoine-perso/1.0 (lecteur RSS personnel)', Accept: 'application/rss+xml, application/xml, text/html' }, signal: AbortSignal.timeout(25000) });
  if (!r.ok) throw new Error(url.split('/')[2] + ' -> ' + r.status); return r.text();
}
function rssItems(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => { const g = t => (m[1].match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1];
    let title = xmlText(g('title')), src = xmlText(g('source')); if (src && title.endsWith(' - ' + src)) title = title.slice(0, -(src.length + 3));
    const pd = g('pubDate'); return { title, url: xmlText(g('link')), d: pd ? new Date(pd).toISOString().slice(0, 10) : null, src }; }).filter(x => x.title && /^https:\/\//.test(x.url));
}
const MEDIA_SRC = [ // pages publiques des sites : liens d'articles et leur titre
  { name: 'Sika Finance', url: 'https://www.sikafinance.com/', re: /href="((?:https:\/\/www\.sikafinance\.com)?\/marches\/[a-z0-9-]+_\d+)"[^>]*>([\s\S]{8,300}?)<\/a>/gi, base: 'https://www.sikafinance.com' },
  { name: 'Agence Ecofin', url: 'https://www.agenceecofin.com/finance', re: /href="((?:https:\/\/www\.agenceecofin\.com)?\/actualites-finance\/[^"#?]+)"[^>]*>([\s\S]{8,300}?)<\/a>/gi, base: 'https://www.agenceecofin.com' },
];
async function media(quotes, positions = []) {
  const last = await getMeta('media_last'); if (last && now - new Date(last) < 100 * 60e3 && process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch') return;
  const K = mediaKeys(quotes), rows = [], ok = [], ko = [];
  const mine = new Set([...(positions || []).filter(p => +p.qty > 0).map(p => (p.symbol || '').toUpperCase()), ...(await rest('alerts?select=symbol&kind=eq.watch').catch(() => [])).map(a => a.symbol)].filter(s => K[s]));
  for (const S of MEDIA_SRC) {
    try { const html = await fetchText(S.url); let n = 0;
      for (const m of html.matchAll(S.re)) { const title = strip(m[2]).replace(/\s+/g, ' '); if (title.length < 15) continue; rows.push({ title, url: m[1].startsWith('http') ? m[1] : S.base + m[1], d: today, src: S.name }); n++; }
      (n ? ok : ko).push(S.name + (n ? ` (${n})` : ' (page lue, aucun article reconnu)'));
    } catch (e) { ko.push(S.name + ' : ' + e.message); }
  }
  // Flux RSS des médias (WordPress et autres)
  for (const F of [{ name: 'Financial Afrik', url: 'https://www.financialafrik.com/feed/' }]) {
    try { const it = rssItems(await fetchText(F.url)); for (const x of it) rows.push({ ...x, src: F.name }); (it.length ? ok : ko).push(F.name + (it.length ? ` (${it.length})` : ' (flux vide)')); }
    catch (e) { ko.push(F.name + ' : ' + e.message); }
  }
  // Google Actualités (flux RSS public) : articles récents de toute la presse, dont Sika Finance, Agence Ecofin, Trading Economics
  const gq = ['BRVM', 'BRVM bourse résultats', 'site:sikafinance.com', 'site:agenceecofin.com BRVM OR UEMOA OR bourse', 'site:tradingeconomics.com "Ivory Coast" OR Senegal OR BRVM', 'site:financialafrik.com BRVM OR UEMOA OR bourse',
    ...[...mine].map(s => `"${(MEDIA_ALIAS[s] || [])[0] || K[s][0]}" (BRVM OR "Côte d'Ivoire" OR Abidjan OR Sénégal OR Dakar OR UEMOA OR Burkina OR Mali OR Bénin OR Togo OR Niger)`)];
  // Dossiers suivis (settings.targets.dossiers, saisis dans l'app) : requêtes dédiées
  let dossiers = []; try { for (const st of await rest('settings?select=targets')) for (const d of (st.targets?.dossiers || [])) if (d?.label && d.words?.length) dossiers.push(d); } catch (e) { console.warn('Dossiers : ' + e.message); }
  for (const d of dossiers) gq.push(...(d.q?.length ? d.q : [d.words.slice(0, 3).join(' OR ')]));
  let gn = 0;
  for (const q of gq) { try { const it = rssItems(await fetchText(`https://news.google.com/rss/search?q=${encodeURIComponent(q + ' when:7d')}&hl=fr&gl=CI&ceid=CI:fr`)); for (const x of it) rows.push({ ...x, src: x.src || 'Presse' }); gn += it.length; } catch (e) { ko.push('Google Actualités : ' + e.message); break; } await new Promise(r => setTimeout(r, 800)); }
  if (gn) ok.push(`Google Actualités (${gn})`);
  console.log('Veille presse : OK ' + (ok.join(', ') || 'aucune') + (ko.length ? ' | échecs : ' + ko.join(' ; ') : ''));
  const lim = new Date(now.getTime() - 7 * 864e5).toISOString().slice(0, 10), seenT = new Set();
  const uniq = [];
  for (const r of rows) { const key = normT(r.title).slice(0, 80); if (seenT.has(key) || (r.d && r.d < lim)) continue; seenT.add(key);
    uniq.push({ url: r.url.slice(0, 900), kind: 'media', title: r.title.slice(0, 300), d: r.d && r.d <= today ? r.d : today, issuer: r.src, symbol: symOfTitle(r.title, K, r.src) }); }
  const known = await knownUrls('&kind=eq.media'), sent = await sentUrls();
  // Corrige les rattachements déjà enregistrés si la règle a changé (ex. faux « SAPH »)
  try { const fix = (await rest(`publications?select=url,kind,title,d,issuer,symbol&kind=eq.media&symbol=not.is.null&d=gte.${new Date(now.getTime() - 30 * 864e5).toISOString().slice(0, 10)}&limit=2000`)).filter(r => symOfTitle(r.title, K, r.issuer) !== r.symbol).map(r => ({ ...r, symbol: symOfTitle(r.title, K, r.issuer) }));
    if (fix.length) { await upsert('publications', fix, 'url'); console.log(`Veille presse : ${fix.length} rattachement(s) corrigé(s)`); } } catch (e) { console.warn('Correction des rattachements : ' + e.message); }
  const first = !(await getMeta('media_init'));
  const fresh = uniq.filter(r => !known.has(r.url) && !sent.has(r.url));
  if (fresh.length) await upsert('publications', fresh, 'url');
  if (!first && fresh.length) await markSent(fresh.map(r => r.url));
  if (first) { await upsert('meta', [{ k: 'media_init', v: today }], 'k'); console.log(`Veille presse : ${fresh.length} articles enregistrés (premier passage, sans alerte)`); }
  else {
    for (const d of dossiers) { const dh = fresh.filter(r => dosMatch(d, r.title));
      if (dh.length) await telegram(`📌 <b>Dossier suivi : ${esc(d.label)}</b>\n` + dh.slice(0, 8).map(r => `• ${esc(r.title.slice(0, 180))} <i>(${esc(r.issuer || '')}, ${r.d.slice(8, 10)}/${r.d.slice(5, 7)})</i>\n${r.url}`).join('\n') + (dh.length > 8 ? `\n… et ${dh.length - 8} autres dans l'app` : '')); }
    const hit = fresh.filter(r => r.symbol && mine.has(r.symbol));
    if (hit.length) await telegram(`📰 <b>Presse : ${hit.length > 1 ? hit.length + ' articles sur tes titres' : 'un article sur ton titre'}</b>\n` + hit.slice(0, 8).map(r => `• <b>${esc(r.symbol)}</b> ${esc(r.title.slice(0, 160))} <i>(${esc(r.issuer || '')})</i>\n${r.url}`).join('\n'));
  }
  // Résumé quotidien de la presse BRVM, le soir (une fois par jour)
  if (!first && now.getUTCHours() >= 18 && (await getMeta('media_digest')) !== today) {
    const day = await rest(`publications?select=title,url,issuer,symbol,d&kind=eq.media&d=gte.${new Date(now.getTime() - 864e5).toISOString().slice(0, 10)}&order=created_at.desc&limit=200`).catch(() => []);
    const rel = day.filter(r => r.symbol || /BRVM|bourse|UEMOA|BCEAO|dividende|résultat|resultat|OAT|emprunt obligataire/i.test(r.title));
    rel.sort((a, b) => (mine.has(b.symbol) - mine.has(a.symbol)) || (!!b.symbol - !!a.symbol));
    if (rel.length && await telegram(`🗞️ <b>La presse BRVM du jour</b> (${rel.length} article${rel.length > 1 ? 's' : ''})\n` + rel.slice(0, 10).map(r => `• ${r.symbol ? '<b>' + esc(r.symbol) + '</b>' + (mine.has(r.symbol) ? ' ★' : '') + ' ' : ''}<a href="${esc(r.url)}">${esc(r.title.slice(0, 140))}</a> <i>(${esc(r.issuer || '')})</i>`).join('\n') + `\n\nTout est dans l'app, onglet Publications, filtre « Presse ».`)) await upsert('meta', [{ k: 'media_digest', v: today }], 'k');
  }
  await upsert('meta', [{ k: 'media_last', v: now.toISOString() }], 'k');
}
// Toutes les URL déjà en base (PostgREST plafonne chaque réponse vers 1 000 lignes : on pagine)
async function knownUrls(filter = '') {
  const out = new Set();
  for (let off = 0; off < 100000; off += 1000) {
    const page = await rest(`publications?select=url${filter}&order=url&limit=1000&offset=${off}`);
    for (const x of page) out.add(x.url);
    if (page.length < 1000) break;
  }
  return out;
}
// URL déjà envoyées sur Telegram (mémoire durable entre deux passages du robot)
async function sentUrls() { try { return new Set(JSON.parse((await getMeta('pub_sent')) || '[]')); } catch (e) { return new Set(); } }
async function markSent(urls) {
  if (!urls.length) return; const set = await sentUrls(); const all = [...set, ...urls.filter(u => !set.has(u))].slice(-800);
  await upsert('meta', [{ k: 'pub_sent', v: JSON.stringify(all) }], 'k').catch(e => console.warn('pub_sent : ' + e.message));
}
// Date d'une publication : tableau du site, sinon 8 premiers chiffres du nom de fichier (AAAAMMJJ…)
function pubDate(r) {
  if (r.d) return r.d;
  const f = decodeURIComponent(String(r.url || '').split('/').pop());
  const m = f.match(/^((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])/); return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}
// Récente = datée de moins de 30 jours ; sans date, l'intitulé doit citer l'année en cours
// (ou l'année passée pour un rapport annuel / exercice, publié jusqu'à fin juin).
function isRecentPub(r) {
  const lim = new Date(now.getTime() - 30 * 864e5).toISOString().slice(0, 10), yNow = now.getUTCFullYear();
  const d = pubDate(r), ys = (String(r.title || '').match(/\b(?:19|20)\d{2}\b/g) || []).map(Number);
  if (d) { if (d < lim || d > today) return false; if (ys.length && Math.max(...ys) < yNow - 1) return false;
    if (ys.length && Math.max(...ys) === yNow - 1 && /trimestre|semestre|\bT[1-4]\b|\bS[12]\b/i.test(r.title) && now.getUTCMonth() > 3) return false; return true; }
  if (!ys.length) return false;
  const y = Math.max(...ys); if (y >= yNow) return true;
  return y === yNow - 1 && now.getUTCMonth() < 6 && /annuel|exercice|états financiers|etats financiers|4e trimestre|4ème trimestre|quatrième trimestre/i.test(r.title);
}
async function publications(brvmQuotes, positions = []) {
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
  // Nouvelles publications : alerte Telegram pour mes titres et ma liste de surveillance
  try {
    const known = await knownUrls(), sent = await sentUrls();
    // Seules les publications vraiment récentes sont signalées : une ancienne qui réapparaît dans une liste du site
    // (ex. rapport du 1er trimestre 2025) est enregistrée sans alerte, et une URL n'est jamais envoyée deux fois.
    const fresh = known.size > 50 ? uniq.filter(r => !known.has(r.url) && !sent.has(r.url) && r.kind !== 'boc' && isRecentPub(r)) : [];
    const stale = known.size > 50 ? uniq.filter(r => !known.has(r.url) && r.kind !== 'boc' && !isRecentPub(r)).length : 0;
    if (stale) console.log(`Publications anciennes ajoutées sans alerte : ${stale}`);
    if (fresh.length) {
      const dosSym = []; try { for (const st of await rest('settings?select=targets')) for (const d of (st.targets?.dossiers || [])) if (d?.sym) dosSym.push(d.sym); } catch (e) {}
      const mine = new Set([...dosSym, ...(positions || []).map(p => (p.symbol || '').toUpperCase()), ...(await rest('alerts?select=symbol&kind=eq.watch').catch(() => [])).map(a => a.symbol)].filter(Boolean));
      const hit = fresh.filter(r => r.symbol && mine.has(r.symbol)), other = fresh.filter(r => !hit.includes(r));
      const line = r => `• <b>${esc(r.symbol || r.issuer || '')}</b> ${esc(r.title.slice(0, 140))}\n${r.url}`;
      if (hit.length) await telegram(`📢 <b>Nouvelle publication sur ${hit.length > 1 ? 'tes titres' : 'ton titre'}</b>\n` + hit.slice(0, 8).map(line).join('\n'));
      await markSent(fresh.map(r => r.url));
      if (other.length) await telegram(`🗞️ <b>${other.length} nouvelle${other.length > 1 ? 's' : ''} publication${other.length > 1 ? 's' : ''} BRVM</b>\n` + other.slice(0, 10).map(line).join('\n') + (other.length > 10 ? `\n… et ${other.length - 10} autres dans l'onglet Publications` : ''));
    }
  } catch (e) { console.warn('Alerte publications : ' + e.message); }
  for (let i = 0; i < uniq.length; i += 200) await upsert('publications', uniq.slice(i, i + 200), 'url');
  console.log(`Publications : ${uniq.length} (BOC, avis, rapports de ${seen.size} sociétés)`);
}

// ---------- Calendrier des dividendes ----------
const dmy = s => { const m = s.match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
async function dividends(brvmQuotes, positions) {
  let url = null;
  for (const path of ['/fr/marche/avis-et-publications/avis', '/fr/marche/avis-et-publications/publications', '/fr/marche/avis-et-publications/avis?page=1']) {
    const html = await get(BASE + path).catch(() => '');
    const links = [...html.matchAll(/href="([^"]*calendrier[^"]*dividendes[^"]*\.pdf)"/gi)].map(m => abs(m[1])).sort();
    if (links.length) { url = links[links.length - 1]; break; }
  }
  if (!url) { console.warn('Calendrier des dividendes introuvable'); return; }
  const buf = Buffer.from(await (await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (patrimoine-perso)' } })).arrayBuffer());
  writeFileSync('/tmp/cal.pdf', buf);
  const text = execFileSync('pdftotext', ['-layout', '/tmp/cal.pdf', '-']).toString();
  const ex = (text.match(/(?:exercice|ann[ée]e)\s*:?\s*(\d{4})/i) || [])[1] || null;
  const rows = [];
  const lines = text.split('\n').map(l => l.replace(/\s+/g, ' ').trim());
  const re = /^(.*?)\s*(\d[\d ]*(?:,\d+)?) (\d{2,4}-\d{4})(?: BRVMDG)? (\d{2}\/\d{2}\/\d{4}) (\d{2}\/\d{2}\/\d{4}) (\d{2}\/\d{2}\/\d{4})/;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(re); if (!m) continue;
    let nm = m[1].trim();
    if (!nm) { // nom sur deux lignes, de part et d'autre des chiffres
      const prev = lines[i - 1] && !re.test(lines[i - 1]) ? lines[i - 1] : '';
      const next = lines[i + 1] && !re.test(lines[i + 1]) && !/\d{2}\/\d{2}\/\d{4}/.test(lines[i + 1]) ? lines[i + 1] : '';
      nm = (prev + ' ' + next).trim();
    }
    const gross = /\*/.test(nm); const name = nm.replace(/\(?\*\)?/g, '').trim();
    let a = m[2].replace(/\s/g, ''); a = a.replace(',', '.');
    rows.push({ name, notice: m[3], symbol: matchSymbol(name, brvmQuotes), amount: parseFloat(a), gross, boc_date: dmy(m[4]), ex_date: dmy(m[5]), pay_date: dmy(m[6]), exercice: ex, url });
  }
  if (!rows.length) { console.warn('Calendrier des dividendes illisible :\n' + text.slice(0, 3000)); return; }
  console.log(`Dividendes : ${rows.length} lignes (${url.split('/').pop()})`, rows.slice(0, 2));
  const known = new Set((await rest('dividends?select=name,notice')).map(r => r.name + '|' + r.notice));
  await upsert('dividends', Object.values(Object.fromEntries(rows.map(r => [r.name + '|' + r.notice, r]))), 'name,notice');
  // Telegram : nouveau dividende annoncé sur un titre détenu
  const held = {}; for (const p of positions) if (p.symbol && +p.qty > 0) held[p.symbol.toUpperCase()] = (held[p.symbol.toUpperCase()] || 0) + (+p.qty);
  for (const r of rows) if (!known.has(r.name + '|' + r.notice) && known.size && held[r.symbol]) {
    await telegram(`💰 Dividende annoncé : <b>${esc(r.name)}</b>\n${fmt(r.amount)} F CFA par action${r.gross ? ' (brut)' : ''} · ${fmt(r.amount * held[r.symbol])} F CFA pour tes ${fmt(held[r.symbol])} actions\nDétachement le ${new Date(r.ex_date).toLocaleDateString('fr-FR')} · paiement le ${new Date(r.pay_date).toLocaleDateString('fr-FR')}`);
  }
}
// ---------- Échéancier des obligations détenues (coupons + amortissement) ----------
// Saisi à la main depuis la note d'information : nominal 10 000 F, coupon semestriel, différé puis amortissement constant.
const BONDS = [
  { symbol: 'TPNS-5A-MAR2025', name: 'État du Sénégal 6,60 % 2025-2030', rate: 0.066, nominal: 10000, first: '2026-04-29', n: 5, deferred: 1, freq: 1 }, // coupon annuel (29 avril), 1 an de différé puis amortissement constant
];
async function bondSchedules() {
  const rows = [];
  for (const b of BONDS) {
    let out = b.nominal; const amort = b.nominal / (b.n - b.deferred); const [y0, m0, d0] = b.first.split('-').map(Number);
    for (let k = 0; k < b.n; k++) {
      const per = 12 / (b.freq || 2); const dt = new Date(Date.UTC(y0, m0 - 1 + per * k, d0)); const pay = dt.toISOString().slice(0, 10);
      const ex = new Date(dt.getTime() - 3 * 864e5).toISOString().slice(0, 10);
      const int = Math.round(out * b.rate / (b.freq || 2) * 100) / 100; const cap = k >= b.deferred ? amort : 0; out -= cap;
      rows.push({ name: b.name, notice: `échéance ${k + 1}/${b.n} · intérêts ${fmt(int)}${cap ? ' + capital ' + fmt(cap) : ''}`, symbol: b.symbol, amount: int + cap, gross: false, ex_date: ex, pay_date: pay, exercice: null, url: null });
    }
  }
  const old = await rest(`dividends?select=name,notice&symbol=in.(${BONDS.map(b => b.symbol).join(',')})`);
  const keep = new Set(rows.map(r => r.name + '|' + r.notice));
  for (const o of old) if (!keep.has(o.name + '|' + o.notice)) await rest(`dividends?name=eq.${encodeURIComponent(o.name)}&notice=eq.${encodeURIComponent(o.notice)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  await upsert('dividends', rows, 'name,notice');
  console.log(`Obligations : ${rows.length} échéances`);
}
async function dividendReminders(positions) {
  const held = {}; for (const p of positions) if (p.symbol && +p.qty > 0) held[p.symbol.toUpperCase()] = (held[p.symbol.toUpperCase()] || 0) + (+p.qty);
  const soon = new Date(now.getTime() + 3 * 864e5).toISOString().slice(0, 10);
  const due = await rest(`dividends?select=*&notified_ex=is.false&ex_date=gte.${today}&ex_date=lte.${soon}`);
  for (const r of due) { if (!held[r.symbol]) continue;
    await telegram(/^échéance/.test(r.notice)
      ? `📅 Rappel obligation : <b>${esc(r.name)}</b> paie le ${new Date(r.pay_date).toLocaleDateString('fr-FR')} (${esc(r.notice)}) : ${fmt(r.amount)} F CFA par titre, soit ${fmt(r.amount * held[r.symbol])} F CFA pour tes ${fmt(held[r.symbol])} titres.`
      : `📅 Rappel : le dividende <b>${esc(r.name)}</b> se détache le ${new Date(r.ex_date).toLocaleDateString('fr-FR')} (${fmt(r.amount)} F CFA par action, paiement le ${new Date(r.pay_date).toLocaleDateString('fr-FR')}).`);
    await rest(`dividends?name=eq.${encodeURIComponent(r.name)}&notice=eq.${encodeURIComponent(r.notice)}`, { method: 'PATCH', body: JSON.stringify({ notified_ex: true }), headers: { Prefer: 'return=minimal' } }); }
}

// ---------- Ratios du Bulletin Officiel de la Cote (PER, rendement, dernier dividende) ----------
async function fundamentals(bq) {
  const list = pdfRows(await get(BASE + '/fr/bulletins-officiels-de-la-cote'));
  if (!list.length) throw new Error('liste des BOC vide');
  let boc = list.sort((a, b) => (b.d || '').localeCompare(a.d || ''))[0];
  // La liste du site est parfois en retard sur les PDF déjà en ligne : on essaie l'adresse habituelle des jours suivants.
  const MOISF = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
  for (let k = 0; k <= 6; k++) {
    const dt = new Date(now.getTime() - k * 864e5); if ([0, 6].includes(dt.getUTCDay())) continue;
    const iso = dt.toISOString().slice(0, 10); if (boc.d && iso <= boc.d) break;
    const url = `${BASE}/sites/default/files/boc_${iso.replace(/-/g, '')}.pdf`;
    try { const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (patrimoine-perso)' } });
      if (r.ok && /pdf/i.test(r.headers.get('content-type') || '')) { r.body?.cancel?.(); boc = { url, d: iso, title: `Bulletin Officiel de la Cote du ${dt.getUTCDate()} ${MOISF[dt.getUTCMonth()]} ${dt.getUTCFullYear()}` }; console.log('BOC trouvé hors liste : ' + url); break; } } catch (e) {}
  }
  { const f = 'docs/data/fundamentals.json'; if (existsSync(f) && process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' && !(now.getUTCHours() >= 15 && now.getUTCHours() < 18)) { try { if (JSON.parse(readFileSync(f, 'utf8')).boc?.url === boc.url) { console.log('BOC déjà à jour : ' + boc.title); return; } } catch (e) {} } }
  const buf = Buffer.from(await (await fetch(boc.url, { headers: { 'User-Agent': 'Mozilla/5.0 (patrimoine-perso)' } })).arrayBuffer());
  writeFileSync('/tmp/boc.pdf', buf);
  // Le BOC de chaque nouvelle séance est envoyé une seule fois sur Telegram (meta boc_sent)
  try { if (buf.length > 10000 && buf.subarray(0, 5).toString() === '%PDF-' && (await rest('meta?k=eq.boc_sent&select=v'))[0]?.v !== boc.url) {
    const ok = await telegramDoc(buf, `BOC_${(boc.d || today).replace(/-/g, '')}.pdf`, `📰 <b>${esc(boc.title || 'Bulletin Officiel de la Cote')}</b>\nLe BOC de la séance est disponible (cours, volumes, dividendes, PER).\nRatios dans l'app : https://cedricaka1212.github.io/mon-patrimoine/#valorisation`, boc.url);
    if (ok) await upsert('meta', [{ k: 'boc_sent', v: boc.url }], 'k'); } } catch (e) { console.warn('Envoi du BOC : ' + e.message); }
  const text = execFileSync('pdftotext', ['-layout', '/tmp/boc.pdf', '-']).toString();
  const out = {};
  const syms = new Set(bq.map(q => q.symbol)); let sector = null;
  for (const raw of text.split('\n')) {
    const l = raw.replace(/\s+/g, ' ').trim();
    const tk = l.split(' ');
    let sym = null; if (syms.has(tk[0])) sym = tk[0]; else if (/^[A-Z]{2,4}$/.test(tk[0]) && syms.has(tk[1])) { sym = tk[1]; sector = tk[0]; }
    if (!sym || out[sym]) continue;
    const h = [null, sector, sym];
    const t = l.match(/(?<=% )(\d[\d ]*(?:,\d+)?) (\d{1,2}-[A-Za-zéèûô]+\.?-\d{2,4})(?: (-?\d+,\d+) ?%)?(?: (-?\d+,\d+|NS))?\s*$/);
    out[h[2]] = t ? { sector: h[1], div: num(t[1]), divDate: t[2], yield: t[3] ? num(t[3]) : null, per: t[4] && /\d/.test(t[4]) ? num(t[4]) : null }
                  : { sector: h[1], div: null, divDate: null, yield: null, per: null };
  }
  const n = Object.keys(out).length;
  console.log(`Ratios BOC : ${n} titres, dont ${Object.values(out).filter(x => x.per).length} avec PER (${boc.title})`, Object.entries(out).slice(0, 3));
  if (n < 20) throw new Error(`BOC : seulement ${n} titres lus`);
  mkdirSync('docs/data', { recursive: true });
  const file = 'docs/data/fundamentals.json';
  const prev = existsSync(file) ? readFileSync(file, 'utf8') : '';
  // Derniers résultats publiés (rapports trimestriels / semestriels / annuels) : variation du résultat net
  const old = prev ? (JSON.parse(prev).stocks || {}) : {};
  const reps = await rest("publications?select=symbol,title,url,d&kind=eq.rapport&symbol=not.is.null&order=d.desc&limit=2000");
  const latest = {}; for (const r of reps) if (!latest[r.symbol] && /trimestre|semestre|exercice|annuel|activit/i.test(r.title)) latest[r.symbol] = r;
  for (const [sym, r] of Object.entries(latest)) {
    if (!out[sym]) continue;
    const o = old[sym]?.results;
    if (o && o.url === r.url) { out[sym].results = o; continue; }
    const res = { title: r.title, url: r.url, d: r.d, period: (r.title.match(/(\d(?:er|e|ème)?\s*(?:trimestre|semestre)\s*\d{4}|exercice\s*\d{4})/i) || [])[1] || null, growth: null, line: null };
    try {
      const b = Buffer.from(await (await fetch(r.url, { headers: { 'User-Agent': 'Mozilla/5.0 (patrimoine-perso)' } })).arrayBuffer());
      writeFileSync('/tmp/rep.pdf', b);
      const t = execFileSync('pdftotext', ['-layout', '/tmp/rep.pdf', '-']).toString();
      for (const raw of t.split('\n')) {
        const l = raw.replace(/\s+/g, ' ').trim();
        if (!/r[ée]sultat net/i.test(l) || /par action|minoritaire|part des/i.test(l)) continue;
        const pc = [...l.matchAll(/([+-]?\s?\d+(?:[.,]\d+)?)\s?%/g)].map(m => num(m[1]));
        if (pc.length && Math.abs(pc[pc.length - 1]) < 500) { res.growth = pc[pc.length - 1]; res.line = l.slice(0, 160); break; }
      }
    } catch (e) { console.warn('Rapport illisible ' + sym + ' : ' + e.message); }
    out[sym].results = res;
  }
  // Indicateurs techniques quotidiens (pour les sélections Trading)
  const since = new Date(now.getTime() - 420 * 864e5).toISOString().slice(0, 10);
  const raw = {}, hist = {}; for (let off = 0; off < 40000; off += 1000) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/quotes?select=symbol,d,close,prev&market=eq.BRVM&d=gte.${since}&order=d`, { headers: { ...H, Range: `${off}-${off + 999}` } });
    const rows = await r.json(); if (!Array.isArray(rows) || !rows.length) break; for (const x of rows) (raw[x.symbol] ||= []).push(x); if (rows.length < 1000) break; }
  // Ajustement des divisions de titres (split) : le « cours précédent » du BOC est déjà ajusté
  for (const [sym, rs] of Object.entries(raw)) { const a = rs.map(x => +x.close); let f = 1;
    for (let i = rs.length - 1; i > 0; i--) { a[i] *= f; const p = +rs[i].prev, c0 = +rs[i - 1].close; if (p > 0 && c0 > 0) { const r = p / c0; if (r < 0.8 || r > 1.25) f *= r; } }
    a[0] *= f; hist[sym] = a; }
  const sma = (a, n) => a.length >= n ? a.slice(-n).reduce((x, y) => x + y, 0) / n : null;
  const emaS = (a, n) => { const k = 2 / (n + 1); let e = null; return a.map(v => (e = e == null ? v : v * k + e * (1 - k))); };
  for (const [sym, a] of Object.entries(hist)) { if (!out[sym] || a.length < 15) continue;
    let g = 0, l = 0; const n = 14; for (let i = 1; i < a.length; i++) { const d = a[i] - a[i - 1], G = Math.max(d, 0), L = Math.max(-d, 0); if (i <= n) { g += G / n; l += L / n; } else { g = (g * (n - 1) + G) / n; l = (l * (n - 1) + L) / n; } }
    const e12 = emaS(a, 12), e26 = emaS(a, 26), macd = a.map((_, i) => e12[i] - e26[i]), sig = emaS(macd, 9), L1 = a.length - 1;
    out[sym].ta = { n: a.length, close: a[L1], ma20: sma(a, 20), ma50: sma(a, 50), ma200: sma(a, 200), ma50p: a.length >= 60 ? sma(a.slice(0, -10), 50) : null,
      rsi: l ? 100 - 100 / (1 + g / l) : 100, macd: macd[L1] - sig[L1], macdPrev: macd[L1 - 1] - sig[L1 - 1], perf1m: a.length > 21 ? (a[L1] / a[L1 - 21] - 1) * 100 : null, perf1y: a.length > 240 ? (a[L1] / a[L1 - 240] - 1) * 100 : null }; }
  console.log(`Résultats récents : ${Object.values(out).filter(x => x.results?.growth != null).length} sociétés avec variation du résultat net`);
  const json = JSON.stringify({ boc: { title: boc.title, url: boc.url, d: boc.d }, stocks: out }, null, 1);
  if (prev !== json) writeFileSync(file, json);
}

// ---------- Émissions de titres publics UEMOA (avis d'appel d'offres de la BCEAO) ----------
const MOIS = { janvier: 1, fevrier: 2, février: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, août: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12, décembre: 12 };
const PAYS = ['Bénin', 'Burkina Faso', "Côte d'Ivoire", 'Guinée-Bissau', 'Mali', 'Niger', 'Sénégal', 'Togo'];
const frDate = t => { const m = t.match(/(\d{1,2})(?:er)?\s+(janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[ée]cembre)\s+(\d{4})/i); if (!m) return null; const mo = MOIS[m[2].toLowerCase()] || MOIS[m[2].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')]; return `${m[3]}-${String(mo).padStart(2, '0')}-${m[1].padStart(2, '0')}`; };
async function umoa() {
  const file = 'docs/data/umoa.json';
  const db = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { auctions: [] };
  let html = ''; try { html = await get('https://www.bceao.int/fr/appels-offres/appels-offres-regionaux'); } catch (e) { console.warn('BCEAO inaccessible au robot : ' + e.message); }
  const links = [...new Set([...html.matchAll(/href="(\/fr\/appels-offres\/avis-dappel-doffres-relatif[^"]*(?:tresor|trésor)[^"]*)"/gi)].map(m => 'https://www.bceao.int' + m[1]))];
  const known = new Set(db.auctions.map(a => a.url)); let added = 0;
  for (const url of links) {
    if (known.has(url)) continue;
    const t = strip(await get(url)).replace(/\s+/g, ' ');
    const country = PAYS.find(p => t.toLowerCase().includes(p.toLowerCase())) || (/ivoire/i.test(t) ? "Côte d'Ivoire" : null);
    const dm = t.match(/(?:émission|emission)[^.]{0,120}?du\s+(?:\w+\s+)?(\d{1,2}(?:er)?\s+\w+\s+\d{4})/i);
    const d = frDate(dm ? dm[1] : t);
    const amount = (t.match(/(\d[\d\s.,]*)\s*milliards?/i) || [])[1] || null;
    const instr = [...new Set([...t.matchAll(/\b(\d{1,2})\s*ans?\b/gi)].map(m => +m[1]).filter(x => x >= 2 && x <= 20))].sort((a, b) => a - b);
    const bat = /bons? (?:assimilables )?du tr[ée]sor|\bBAT\b/i.test(t), oat = /obligations? (?:assimilables )?du tr[ée]sor|\bOAT\b/i.test(t);
    const a = { url, country, d, amount: amount ? amount.trim() + ' Mds FCFA' : null, oat, bat, maturities: instr, source: 'BCEAO', notified: false };
    db.auctions.push(a); added++;
    if (oat && d && d >= today) await telegram(`🏛️ Émission d'OAT annoncée : <b>${esc(country || 'UEMOA')}</b> le ${new Date(d).toLocaleDateString('fr-FR')}${a.amount ? ' · ' + esc(a.amount) : ''}${instr.length ? ' · maturités ' + instr.join(', ') + ' ans' : ''}\n${url}`);
  }
  // Rappel la veille / l'avant-veille (BCEAO et calendrier trimestriel saisi)
  const soon = new Date(now.getTime() + 2 * 864e5).toISOString().slice(0, 10);
  for (const a of db.auctions) if (a.oat && !a.notified && a.d && a.d >= today && a.d <= soon) {
    await telegram(`⏰ Rappel : émission d'OAT ${esc(a.country || '')} le ${new Date(a.d).toLocaleDateString('fr-FR')}${a.amount ? ' (' + esc(a.amount) + ')' : ''}.`); a.notified = true; }
  db.auctions.sort((x, y) => (y.d || '').localeCompare(x.d || ''));
  db.updated = today;
  writeFileSync(file, JSON.stringify(db, null, 1));
  console.log(`UMOA : ${links.length} avis lus, ${added} nouveaux, ${db.auctions.length} émissions suivies`);
}

const fmt = n => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(n);
const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

// ---------- Résumé de la séance sur Telegram ----------
async function sessionRecap(rows, positions, tot) {
  const force = process.env.TEST_RECAP === 'true';
  const st = rows.filter(r => r.market === 'BRVM' && r.symbol !== 'BRVMC' && r.var != null && r.close != null);
  if (st.length < 10) return;
  const d = st[0].d; const hour = now.getUTCHours();
  if (!force && (hour < 15 || hour >= 20 || [0, 6].includes(now.getUTCDay()))) return;
  const done = (await rest('meta?k=eq.recap_d&select=v'))[0]?.v;
  if (!force && done === d) return;
  const pc = v => (v >= 0 ? '+' : '') + fmt(Math.round(v * 100) / 100) + ' %';
  const up = st.filter(r => r.var > 0), dn = st.filter(r => r.var < 0), eq = st.length - up.length - dn.length;
  const idx = rows.find(r => r.symbol === 'BRVMC');
  const line = (r, i) => `${i + 1}. <b>${esc(r.symbol)}</b> ${pc(+r.var)} · ${fmt(r.close)} F`;
  const jour = new Date(d + 'T12:00:00Z').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  let m = `📊 <b>Séance BRVM du ${esc(jour)}</b>\n`;
  if (idx) m += `BRVM Composite : <b>${fmt(idx.close)}</b> (${pc(+idx.var || 0)})\n`;
  m += `🟢 ${up.length} hausse${up.length > 1 ? 's' : ''} · ⚪ ${eq} stable${eq > 1 ? 's' : ''} · 🔴 ${dn.length} baisse${dn.length > 1 ? 's' : ''}\n\n`;
  m += `📈 <b>Top hausses</b>\n` + ([...up].sort((a, b) => b.var - a.var).slice(0, 5).map(line).join('\n') || 'Aucune') + '\n\n';
  m += `📉 <b>Top baisses</b>\n` + ([...dn].sort((a, b) => a.var - b.var).slice(0, 5).map(line).join('\n') || 'Aucune') + '\n';
  const by = Object.fromEntries(st.map(r => [r.symbol, r]));
  const owner = Object.keys(tot)[0];
  const mine = positions.filter(p => p.user_id === owner && p.symbol && by[p.symbol.toUpperCase()]);
  if (mine.length) {
    const agg = {}; for (const p of mine) { const r = by[p.symbol.toUpperCase()]; const g = (+p.qty) * r.close * (r.var / (100 + r.var)); (agg[r.symbol] ||= { r, g: 0 }).g += g; }
    const ls = Object.values(agg).sort((a, b) => b.r.var - a.r.var); const sum = ls.reduce((a, x) => a + x.g, 0);
    m += `\n💼 <b>Mes titres</b>\n` + ls.map(x => `${x.g >= 0 ? '🟢' : '🔴'} <b>${esc(x.r.symbol)}</b> ${pc(+x.r.var)} → ${x.g >= 0 ? '+' : ''}${fmt(Math.round(x.g))} F`).join('\n') + `\nTotal de la séance : <b>${sum >= 0 ? '+' : ''}${fmt(Math.round(sum))} F</b>\n`;
  }
  if (owner) {
    const v = tot[owner]; const prev = (await rest(`snapshots?select=d,v&user_id=eq.${owner}&d=lt.${today}&order=d.desc&limit=1`))[0];
    m += `\n🏦 <b>Mon patrimoine : ${fmt(Math.round(v))} F</b>` + (prev ? ` (${v - prev.v >= 0 ? '+' : ''}${fmt(Math.round(v - prev.v))} F, ${pc((v / prev.v - 1) * 100)} depuis le ${new Date(prev.d + 'T12:00:00Z').toLocaleDateString('fr-FR', { timeZone: 'UTC' })})` : '') + '\n';
  }
  m += `\n▶️ La story animée : https://cedricaka1212.github.io/mon-patrimoine/#accueil`;
  const ok = await telegram(m);
  if (ok && !force) await upsert('meta', [{ k: 'recap_d', v: d }], 'k');
}

// ---------- Pilotage : alerte d'allocation (hebdo max) et rapport mensuel ----------
const CLS_NM = { act: 'Actions', obl: 'Obligations', fcp: 'FCP', cry: 'Crypto', liq: 'Liquidités', eng: 'Cash bloqué', imm: 'Immobilier', aut: 'Autres' };
async function getMeta(k) { return (await rest(`meta?k=eq.${encodeURIComponent(k)}&select=v`))[0]?.v; }
async function allocAlert(settings, det, tot) {
  for (const [uid, d] of Object.entries(det)) {
    const T = settings[uid]?.targets; if (!T || !tot[uid]) continue;
    const band = +T.band || 5, out = [];
    for (const [dim, lab] of [['poc', 'Poche'], ['cls', 'Classe']]) {
      for (const [n, tg] of Object.entries(T[dim] || {})) {
        if (tg == null || tg === '') continue;
        const act = (d[dim]?.[n] || 0) / tot[uid] * 100, gap = act - tg;
        if (Math.abs(gap) > band) out.push(`• ${lab} <b>${esc(dim === 'cls' ? (CLS_NM[n] || n) : n)}</b> : ${fmt(Math.round(act * 10) / 10)} % pour ${fmt(tg)} % visé (${gap > 0 ? '+' : ''}${fmt(Math.round(gap * 10) / 10)} pts) → ${gap > 0 ? 'alléger' : 'renforcer'} d'environ ${fmt(Math.round(Math.abs(gap) / 100 * tot[uid] / 1000) * 1000)} F`);
      }
    }
    const k = 'alloc_w_' + uid.slice(0, 8), last = await getMeta(k);
    if (!out.length || (last && (now - new Date(last)) / 864e5 < 7)) continue;
    const ok = await telegram(`⚖️ <b>Allocation hors bande (± ${fmt(band)} pts)</b>\n${out.join('\n')}\n\nAjuste tes cibles ou rééquilibre : https://cedricaka1212.github.io/mon-patrimoine/#accueil`);
    if (ok) await upsert('meta', [{ k, v: today }], 'k');
  }
}
// Plan d'investissement mensuel : rappel Telegram le jour choisi, avec la répartition vers les cibles
// Rappel Telegram 7 jours puis la veille de chaque échéance d'abonnement (ex. Daba Pro), saisie dans Réglages
async function subReminders(settings) {
  for (const st of Object.values(settings)) {
    for (const [acc, u] of Object.entries(st.targets?.subs || {})) {
      if (!u || u.off || !(u.renew || u.until)) continue;
      const months = +u.months || 12, name = u.name || (/^Daba/i.test(acc) ? 'Daba Pro' : 'Abonnement');
      let d = u.renew || u.until; let g = 0;
      while (d < today && g++ < 40) { const x = new Date(d + 'T12:00:00Z'); x.setUTCMonth(x.getUTCMonth() + months); d = x.toISOString().slice(0, 10); }
      const left = Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 864e5);
      for (const n of [7, 1]) {
        if (left > n || left < 0 || (n === 7 && left <= 1)) continue;
        const k = `sub_rem_${acc}_${d}_${n}`; if (await getMeta(k)) continue;
        const dl = new Date(d + 'T12:00:00Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
        const ok = await telegram(`🔁 <b>Abonnement ${esc(name)}</b> (${esc(acc)}) : échéance ${left <= 1 ? '<b>demain</b>' : 'dans ' + left + ' jours'}, le ${dl}.\n${u.auto === 'no' ? 'Le renouvellement automatique est désactivé : pense à renouveler dans l\'app Daba si tu veux le garder.' : 'Vérifie le renouvellement dans l\'app Daba (il est désactivé par défaut chez Daba).'}\nRéglages : https://cedricaka1212.github.io/mon-patrimoine/#portefeuille`);
        if (ok) await upsert('meta', [{ k, v: today }], 'k');
      }
    }
  }
}

// Alerte de rendement du dividende : quand une baisse du cours fait passer dividende ÷ cours au-dessus de la cible.
// Réglage dans l'app : settings.targets.yld = { min, scope: 'all'|'mine', per: { SYM: % }, off }. État (franchissement) : meta yld_state.
async function yieldAlerts(settings, q, positions) {
  const f = 'docs/data/fundamentals.json'; if (!existsSync(f)) return;
  const fund = JSON.parse(readFileSync(f, 'utf8')).stocks || {};
  const ann = {}; for (const r of await rest(`dividends?select=symbol,amount,ex_date,notice&symbol=not.is.null&ex_date=gte.${today}`).catch(() => []))
    if (!/échéance/i.test(r.notice || '') && +r.amount > 0) ann[r.symbol] = Math.max(ann[r.symbol] || 0, +r.amount);
  const state = JSON.parse((await getMeta('yld_state')) || '{}'); let changed = false; const lines = [];
  for (const [uid, st] of Object.entries(settings)) {
    const Y = st.targets?.yld; if (!Y || Y.off || (!(+Y.min > 0) && !Object.keys(Y.per || {}).length)) continue;
    const mine = new Set(positions.filter(p => p.user_id === uid && +p.qty > 0 && p.symbol).map(p => p.symbol.toUpperCase()));
    for (const a of await rest(`alerts?select=symbol&kind=eq.watch&user_id=eq.${uid}`).catch(() => [])) mine.add(a.symbol);
    for (const [sym, x] of Object.entries(q)) {
      const per = Y.per?.[sym], tgt = per != null ? +per : (Y.scope === 'mine' && !mine.has(sym) ? null : +Y.min || null);
      if (!tgt || !(x.close > 0) || x.cur !== 'XOF') continue;
      const dv = ann[sym] || fund[sym]?.div; if (!(dv > 0)) continue;
      const y = dv / x.close * 100, k = uid.slice(0, 8) + ':' + sym;
      if (y >= tgt && !state[k]) { state[k] = today; changed = true;
        lines.push(`• <b>${esc(sym)}</b>${x.name ? ' (' + esc(x.name) + ')' : ''}${mine.has(sym) ? ' ★' : ''} : <b>${fmt(Math.round(y * 100) / 100)} %</b> (ta cible ${fmt(tgt)} %)\n   cours ${fmt(x.close)} F · dividende ${fmt(dv)} F ${ann[sym] ? 'annoncé' : 'net du dernier versement'} · rendement atteint tant que le cours reste ≤ <b>${fmt(Math.floor(dv / (tgt / 100)))} F</b>`); }
      else if (state[k] && y < tgt - 0.3) { delete state[k]; changed = true; }
    }
  }
  if (lines.length && await telegram(`💰 <b>Rendement du dividende atteint</b>\nCes titres atteignent ton rendement visé :\n${lines.sort((a, b) => b.includes(' ★') - a.includes(' ★')).slice(0, 10).join('\n')}${lines.length > 10 ? `\n… et ${lines.length - 10} autres, à voir dans l'app` : ''}\n\nVérifie que le dividende tient (résultats, note de solidité dans la fiche titre) avant d'acheter.\nhttps://cedricaka1212.github.io/mon-patrimoine/#alertes`)) {}
  else if (lines.length) return; // envoi raté : on réessaiera au prochain passage
  if (changed) await upsert('meta', [{ k: 'yld_state', v: JSON.stringify(state) }], 'k');
}
// Watchlist (alerts kind 'watch' + plan) : zone d'achat, seuil d'alerte, invalidation sur clôture, objectif.
// Une alerte par déclenchement ; elle se réarme quand la condition redevient fausse (état dans alerts.state).
function watchStatusR(P, px, held) { // même logique que watchStatus() dans l'app
  const sell = held || /vend|sortie|sell|all[eé]ger/i.test(P.action || ''), zmax = P.zmax ?? P.alert, zmin = P.zmin;
  return { zone: zmax != null && px <= zmax && (zmin == null || px >= zmin), alert: P.alert != null && px <= P.alert, inv: P.inv != null && px < P.inv, obj: sell && P.obj != null && px >= P.obj };
}
async function watchPlans(q, positions = []) {
  const held = new Set(positions.filter(p => +p.qty > 0 && p.symbol).map(p => p.symbol.toUpperCase()));
  let rows; try { rows = await rest('alerts?select=*&kind=eq.watch&plan=not.is.null'); } catch (e) { if (/400|42703/.test(e.message)) return; throw e; }
  const msgs = [];
  for (const a of rows) {
    const x = q[a.symbol], P = a.plan || {}; if (!x || !(x.close > 0)) continue;
    const closed = (x.d && x.d < today) || now.getUTCHours() >= 16, c = +x.close, cond = watchStatusR(P, c, held.has(a.symbol)), st = { ...(a.state || {}) }; let ch = false;
    const nm = `<b>${esc(a.symbol)}</b>${P.name || x.name ? ' (' + esc(P.name || x.name) + ')' : ''}`, why = a.note ? `\n   Ta note : ${esc(a.note)}` : '';
    const fire = (k, txt) => { if (cond[k] && !st[k]) { st[k] = today; ch = true; msgs.push(txt + why); } else if (!cond[k] && st[k]) { delete st[k]; ch = true; } };
    fire('zone', `🟢 ${nm} entre dans ta zone d'achat (${P.zmin != null && P.zmin !== P.zmax ? fmt(P.zmin) + ' – ' : '≤ '}${fmt(P.zmax ?? P.alert)} F) : cours <b>${fmt(c)} F</b>${P.action ? ' · ' + esc(P.action) : ''}`);
    if (!cond.zone) fire('alert', `🔔 ${nm} passe sous ton seuil d'alerte ${fmt(P.alert)} F : cours <b>${fmt(c)} F</b>`); else if (st.alert && !cond.alert) { delete st.alert; ch = true; }
    if (closed) fire('inv', `🛑 ${nm} : clôture <b>${fmt(c)} F</b> sous ton invalidation ${fmt(P.inv)} F. Ton scénario d'achat ne tient plus, revois-le.`);
    fire('obj', `🎯 ${nm} atteint ton objectif ${fmt(P.obj)}${P.obj2 ? ' – ' + fmt(P.obj2) : ''} F : cours <b>${fmt(c)} F</b>. Prépare ta sortie.`);
    if (ch) await rest(`alerts?id=eq.${a.id}`, { method: 'PATCH', body: JSON.stringify({ state: st }), headers: { Prefer: 'return=minimal' } });
  }
  if (msgs.length) await telegram(`👁️ <b>Watchlist</b>\n${msgs.join('\n')}\n\nhttps://cedricaka1212.github.io/mon-patrimoine/#watchlist`);
}
async function planReminder(settings, det, tot) {
  for (const [uid, st] of Object.entries(settings)) {
    const T = st.targets, P = T?.plan; if (!P?.amount || !tot[uid] || !det[uid]) continue;
    const ym = today.slice(0, 7), k = 'plan_m_' + uid.slice(0, 8);
    if (now.getUTCDate() < (+P.day || 5)) continue;
    if ((await getMeta(k)) === ym) {
      // relance douce si l'apport n'est toujours pas noté 3 jours après
      const k2 = 'plan_r_' + uid.slice(0, 8);
      if (now.getUTCDate() < (+P.day || 5) + 3 || (await getMeta(k2)) === ym) continue;
      const fl = await rest(`flows?select=amount,note&user_id=eq.${uid}&kind=eq.dep&d=gte.${ym}-01`).catch(() => null);
      if (!fl) continue;
      const done = fl.some(f => /Plan mensuel/.test(f.note || '')) || fl.reduce((a, f) => a + (+f.amount || 0), 0) >= 0.9 * P.amount;
      if (!done && await telegram(`⏰ Petit rappel : ton apport de ${fmt(+P.amount)} F de ce mois n'est pas encore noté.\nUne fois versé, touche « J'ai versé mon apport » sur l'Accueil : https://cedricaka1212.github.io/mon-patrimoine/#accueil`)) await upsert('meta', [{ k: k2, v: ym }], 'k');
      else if (done) await upsert('meta', [{ k: k2, v: ym }], 'k');
      continue;
    }
    const dim = P.dim === 'cls' ? 'cls' : 'poc', tg = T[dim] || {}, act = det[uid][dim] || {}, C = +P.amount, N = tot[uid] + C;
    const keys = Object.keys(tg).filter(x => tg[x] !== '' && tg[x] != null); if (!keys.length) continue;
    const need = Object.fromEntries(keys.map(x => [x, Math.max(0, tg[x] / 100 * N - (act[x] || 0))])), sN = Object.values(need).reduce((a, x) => a + x, 0), sT = keys.reduce((a, x) => a + (+tg[x] || 0), 0) || 1;
    const put = Object.fromEntries(keys.map(x => [x, sN > C ? (sN ? C * need[x] / sN : 0) : need[x] + (C - sN) * (tg[x] / sT)]));
    const lines = keys.filter(x => put[x] >= 500).sort((a, b) => put[b] - put[a]).map(x => `• <b>${esc(dim === 'cls' ? (CLS_NM[x] || x) : x)}</b> : ${fmt(Math.round(put[x] / 1000) * 1000)} F`);
    const ok = await telegram(`🗓️ <b>Ton apport du mois : ${fmt(C)} F</b>\nPour te rapprocher de tes cibles sans rien vendre :\n${lines.join('\n') || 'Place-le selon tes pourcentages cibles.'}\n\nUne fois versé, touche « J'ai versé mon apport » sur l'Accueil : https://cedricaka1212.github.io/mon-patrimoine/#accueil`);
    if (ok) await upsert('meta', [{ k, v: ym }], 'k');
  }
}
async function monthlyReport(tot, settings = {}, det = {}) {
  const force = process.env.TEST_REPORT === 'true';
  if (!force && now.getUTCDate() > 5) return;
  const pm = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)), ym = pm.toISOString().slice(0, 7);
  const start = ym + '-01', end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  if (!force && (await getMeta('report_m')) === ym) return;
  const mois = pm.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const pc = v => (v >= 0 ? '+' : '') + fmt(Math.round(v * 100) / 100) + ' %', sg = v => (v >= 0 ? '+' : '') + fmt(Math.round(v)) + ' F';
  let sent = false;
  for (const uid of Object.keys(tot)) {
    const sn = await rest(`snapshots?select=d,v&user_id=eq.${uid}&d=lt.${end}&order=d.desc&limit=400`);
    const e = sn.find(x => x.d >= start), b = sn.find(x => x.d < start);
    if (!e) continue;
    const fl = await rest(`flows?select=d,kind,amount&user_id=eq.${uid}&d=gte.${start}&d=lt.${end}`).catch(() => []);
    const net = fl.reduce((a, f) => a + (f.kind === 'dep' ? 1 : -1) * f.amount, 0);
    const inc = (await rest(`transactions?select=amount,price,qty&user_id=eq.${uid}&kind=eq.div&d=gte.${start}&d=lt.${end}`).catch(() => [])).reduce((a, t) => a + (+t.amount || (+t.qty) * (+t.price) || 0), 0);
    // TWR du mois : chaînage des sous-périodes entre deux flux
    const ser = sn.filter(x => x.d >= (b ? b.d : start)).reverse();
    let twr = 1; for (let i = 1; i < ser.length; i++) { const f = fl.filter(x => x.d > ser[i - 1].d && x.d <= ser[i].d).reduce((a, x) => a + (x.kind === 'dep' ? 1 : -1) * x.amount, 0); if (+ser[i - 1].v > 0) twr *= (+ser[i].v - f) / +ser[i - 1].v; }
    const ix = await rest(`quotes?select=d,close&symbol=eq.BRVMC&d=lt.${end}&order=d.desc&limit=40`);
    const ie = ix.find(x => x.d >= start), ib = ix.find(x => x.d < start);
    let m = `🗓️ <b>Bilan de ${esc(mois)}</b>\n\n🏦 Patrimoine fin de mois : <b>${fmt(Math.round(e.v))} F</b>\n`;
    if (b) { const ch = e.v - b.v; m += `Variation : <b>${sg(ch)}</b> (${pc((e.v / b.v - 1) * 100)})\n• dont versements nets : ${sg(net)}\n• dont effet marché : ${sg(ch - net)}\n`; }
    else if (net) m += `Versements nets du mois : ${sg(net)}\n`;
    if (b && ser.length > 1) m += `\n📐 Performance (TWR) : <b>${pc((twr - 1) * 100)}</b>`;
    if (ie && ib) m += `\nBRVM Composite : ${pc((ie.close / ib.close - 1) * 100)}`;
    m += `\n\n💰 Revenus encaissés (dividendes, coupons) : <b>${fmt(Math.round(inc))} F</b>`;
    const T = settings[uid]?.targets, dd = det[uid];
    if (T && dd && tot[uid]) { const band = +T.band || 5, ls = [];
      for (const [dim, lab] of [['poc', 'Poche'], ['cls', 'Classe']]) for (const [n, tg] of Object.entries(T[dim] || {})) { if (tg == null || tg === '') continue;
        const a = (dd[dim]?.[n] || 0) / tot[uid] * 100, g = a - tg; ls.push(`${Math.abs(g) > band ? (g > 0 ? '🔺' : '🔻') : '✅'} ${lab} ${esc(dim === 'cls' ? (CLS_NM[n] || n) : n)} : ${fmt(Math.round(a * 10) / 10)} % / ${fmt(tg)} %` + (Math.abs(g) > band ? ` → ${g > 0 ? 'alléger' : 'renforcer'} ~${fmt(Math.round(Math.abs(g) / 100 * tot[uid] / 1000) * 1000)} F` : '')); }
      if (ls.length) m += `\n\n⚖️ <b>Allocations (bande ± ${fmt(band)} pts)</b>\n` + ls.join('\n'); }
    const O = T?.obj; if (O && O.low && O.due && tot[uid]) { const V = tot[uid], due = new Date(O.due + 'T12:00:00Z'), r = (+O.rate || 10) / 100;
      const n = Math.max(0, (due.getUTCFullYear() - now.getUTCFullYear()) * 12 + due.getUTCMonth() - now.getUTCMonth() - (due.getUTCDate() >= now.getUTCDate() ? 0 : 1));
      const i = Math.pow(1 + r, 1 / 12) - 1, g = Math.pow(1 + i, n), need = Tg => n <= 0 ? Math.max(0, Tg - V) : Math.max(0, (Tg - V * g) * i / ((g - 1) || 1e-9));
      const s0 = new Date((O.start_d || now.toISOString().slice(0, 10)) + 'T12:00:00Z'), el = Math.min(1, Math.max(0, (now - s0) / Math.max(1, due - s0))), sv = +O.start_v || V, exp = sv + (O.low - sv) * el, gap = V - exp;
      const hi = +O.high || O.low, nl = need(O.low), nh = need(hi), k = v => fmt(Math.round(v / 1000) * 1000) + ' F';
      m += `\n\n🎯 <b>Objectif ${fmt(Math.round(O.low / 1e6))}–${fmt(Math.round(hi / 1e6))} M F</b> (${esc(due.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }))})\n`
        + `Atteint : <b>${fmt(Math.round(V / O.low * 100))} %</b> du bas (${fmt(Math.round(V / hi * 100))} % du haut) · ${n} mois restants\n`
        + `${gap >= 0 ? '🟢 En avance' : '🔴 En retard'} de <b>${k(Math.abs(gap))}</b> sur la trajectoire\n`
        + `Apport mensuel nécessaire à ${fmt(Math.round(r * 100))} %/an : ${nl ? k(nl) : 'atteint ✓'} (bas) · ${nh ? k(nh) : 'atteint ✓'} (haut)`; }
    m += `\n\nDétail : https://cedricaka1212.github.io/mon-patrimoine/#accueil`;
    sent = (await telegram(m)) || sent;
  }
  if (sent && !force) await upsert('meta', [{ k: 'report_m', v: ym }], 'k');
}

// Ventes réglées en J+2 : la position « à recevoir » (symbole RECV:AAAA-MM-JJ) passe dans le compte espèces.
// La suppression se fait d'abord : si l'app l'a déjà réglée, rien n'est crédité deux fois.
async function settleRecv(positions) {
  const accOf = p => p.account || (p.symbol === 'CASH' ? 'FGI' : 'Sans compte');
  for (const p of positions.filter(p => /^RECV:/.test(p.symbol || '') && p.symbol.slice(5) <= today)) {
    const cash = positions.find(c => c.symbol === 'CASH' && c.user_id === p.user_id && accOf(c) === p.account);
    if (!cash) continue;
    const del = await rest(`positions?id=eq.${p.id}`, { method: 'DELETE', headers: { Prefer: 'return=representation' } });
    if (!del || !del.length) continue;
    const fresh = (await rest(`positions?select=qty&id=eq.${cash.id}`))[0]; const q = (+fresh?.qty || 0) + (+p.qty);
    await rest(`positions?id=eq.${cash.id}`, { method: 'PATCH', body: JSON.stringify({ qty: q }), headers: { Prefer: 'return=minimal' } });
    cash.qty = q; positions.splice(positions.indexOf(p), 1);
    console.log(`Vente réglée : ${fmt(+p.qty)} F sur ${p.account}`);
  }
}

// Sécurité : une fois par jour, on vérifie que les inscriptions restent fermées sur Supabase.
async function signupCheck() {
  if ((await getMeta('signup_chk')) === today) return;
  const r = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_SERVICE_KEY } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json(); console.log('Inscriptions Supabase : ' + (j.disable_signup ? 'fermées ✓' : 'OUVERTES'));
  if (j.disable_signup === false) await telegram('⚠️ <b>Sécurité</b> : les inscriptions sont ouvertes sur ta base Supabase. N\'importe qui pourrait créer un compte. Ferme-les : Authentication > Sign In / Providers > décoche « Allow new users to sign up ».');
  await upsert('meta', [{ k: 'signup_chk', v: today }], 'k');
}

// ---------- Droits de garde (copie du calcul de l'app, docs/index.html custAccrued) ----------
function custAccrued(pos, T, valOf) {
  const preset = a => /^FGI/i.test(a || '') ? { pct: .25, fixed: 1000, per: 'q', tax: 17 } : /^BOA/i.test(a || '') ? { pct: .27, pct2: .22, cap: 1e7, per: 'm', tax: 10 } : null;
  const accOf = p => p.account || (['act', 'obl'].includes(p.cls) ? 'FGI' : 'Sans compte');
  const base = {};
  for (const p of pos) if (p.symbol !== 'CASH' && ['act', 'obl'].includes(p.cls)) base[accOf(p)] = (base[accOf(p)] || 0) + valOf(p);
  let s = 0; const d = today, y = +d.slice(0, 4), m = +d.slice(5, 7), day = +d.slice(8, 10);
  for (const [a, V] of Object.entries(base)) {
    const u = (T.cust || {})[a]; if (u && u.off) continue; const c = { ...(preset(a) || { per: 'q' }) }; for (const k in (u || {})) if (u[k] !== '' && u[k] != null) c[k] = u[k];
    if (!(c.pct > 0 || c.fixed > 0)) continue;
    const r1 = (+c.pct || 0) / 100, r2 = (c.pct2 != null && c.pct2 !== '' ? +c.pct2 : +c.pct || 0) / 100, cap = +c.cap || 0, yr = cap && V > cap ? V * r2 : V * r1;
    const st = c.per === 'm' ? Date.UTC(y, m - 1, 1) : Date.UTC(y, Math.floor((m - 1) / 3) * 3, 1), en = c.per === 'm' ? Date.UTC(y, m, 1) : Date.UTC(y, Math.floor((m - 1) / 3) * 3 + 3, 1);
    const days = (Date.UTC(y, m - 1, day + 1) - st) / 864e5, pd = (en - st) / 864e5, fixed = (+c.fixed || 0) * (c.per === 'm' ? 1 / 3 : 1);
    s += (yr * days / 365 + fixed * days / pd) * (1 + (c.tax != null && c.tax !== '' ? +c.tax / 100 : 0));
  }
  return s;
}

async function main() {
  if (process.env.TEST_TELEGRAM === 'true') {
    if (!TELEGRAM_TOKEN) { console.log('TEST : TELEGRAM_TOKEN absent'); return; }
    const me = await (await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/getMe`)).json();
    console.log('TEST : bot = @' + (me.result?.username || '?') + ' (' + (me.ok ? 'jeton valide' : 'jeton invalide') + ')');
    const ok = await telegram('✅ <b>Test réussi</b> : tes alertes Mon patrimoine arrivent bien ici. Tu recevras les alertes de prix, les dividendes, les coupons et les émissions d\'OAT.');
    console.log('TEST : ' + (ok ? 'OK' : 'échec')); return;
  }
  const positions = await rest('positions?select=*');
  try { await settleRecv(positions); } catch (e) { console.warn('Règlement J+2 : ' + e.message); }
  try { await signupCheck(); } catch (e) { console.warn('Contrôle inscriptions : ' + e.message); }
  const alerts = await rest('alerts?select=*&triggered_at=is.null');
  let errors = [];
  let brvmRows = [];
  try { brvmRows = await brvm(); } catch (e) { errors.push(e.message); console.error(e); }
  const hour = now.getUTCHours();
  // Le BOC de la séance est souvent mis en ligne tard le soir ou le lendemain : on le cherche à chaque passage
  // (le PDF n'est relu que s'il est nouveau).
  const bq0 = await rest("latest_quotes?select=symbol,name&market=eq.BRVM");
  const inWin = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' || (now.getUTCHours() >= 15 && now.getUTCHours() < 18);
  try { await fundamentals(bq0); } catch (e) { if (inWin) errors.push('ratios BOC : ' + e.message); console.error(e); }
  // Communiqués et rapports des sociétés : relus à chaque passage pour être prévenu vite
  try { await publications(bq0, positions); } catch (e) { if (inWin) errors.push('publications : ' + e.message); console.error(e); }
  try { await media(await rest("latest_quotes?select=symbol,name,market&market=eq.BRVM"), positions); } catch (e) { console.warn('Veille presse : ' + e.message); }
  if (process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' || (hour >= 15 && hour < 18)) {
    const bq = await rest("latest_quotes?select=symbol,name&market=eq.BRVM");
    try { await umoa(); } catch (e) { console.warn('UMOA : ' + e.message); }
    try { await dividends(bq, positions); await bondSchedules(); await dividendReminders(positions); } catch (e) { errors.push('dividendes : ' + e.message); console.error(e); }
  }
  await crypto([...positions.filter(p => p.cls === 'cry').map(p => (p.symbol || '').toUpperCase()), ...alerts.map(a => a.symbol)]).catch(e => errors.push(e.message));

  const q = Object.fromEntries((await rest('latest_quotes?select=symbol,close,cur,name,d')).map(x => [x.symbol, x]));

  // Alertes
  for (const a of alerts) {
    if (a.kind === 'watch' && a.plan) continue; // watchlist avec zones : traitée par watchPlans (réarmement)
    const x = q[a.symbol]; if (!x || x.close == null) continue;
    const hit = a.dir === 'above' ? x.close >= a.target : x.close <= a.target;
    if (!hit) continue;
    await rest(`alerts?id=eq.${a.id}`, { method: 'PATCH', body: JSON.stringify({ triggered_at: new Date().toISOString(), triggered_px: x.close }), headers: { Prefer: 'return=minimal' } });
    const unit = x.cur === 'XOF' ? 'F CFA' : x.cur;
    const nm = x.name ? ` (${esc(x.name)})` : '';
    if (a.kind === 'plan_stop' || a.kind === 'plan_tgt') {
      const lv = a.kind === 'plan_stop' ? a.target / 1.02 : a.target / 0.98;
      await telegram(a.kind === 'plan_stop'
        ? `🛑 <b>${esc(a.symbol)}</b>${nm} approche de ton invalidation\nCours : <b>${fmt(x.close)} ${unit}</b> · stop prévu ${fmt(Math.round(lv))} ${unit}. Respecte ton plan.`
        : `🎯 <b>${esc(a.symbol)}</b>${nm} approche de ton objectif\nCours : <b>${fmt(x.close)} ${unit}</b> · objectif ${fmt(Math.round(lv))} ${unit}. Prépare ta sortie.`);
      continue;
    }
    if (a.kind === 'watch') {
      await telegram(`👀 <b>${esc(a.symbol)}</b>${nm} est à ton prix d'entrée\nCours : <b>${fmt(x.close)} ${unit}</b> · prix visé ${fmt(a.target)} ${unit}` + (a.note ? `\nTa raison : ${esc(a.note)}` : '') + `\nVérifie les dernières publications avant d'acheter : https://cedricaka1212.github.io/mon-patrimoine/#alertes`);
      continue;
    }
    await telegram(a.kind === 'val'
      ? `📉 <b>${esc(a.symbol)}</b>${nm} passe SOUS ta valorisation\nCours : <b>${fmt(x.close)} ${unit}</b> · valeur estimée ${fmt(a.target)} ${unit}, soit une décote de ${fmt((1 - x.close / a.target) * 100)} %.\nVoir l'onglet Valorisation : https://cedricaka1212.github.io/mon-patrimoine/#valorisation`
      : `🔔 <b>${esc(a.symbol)}</b>${nm} ${a.dir === 'above' ? 'a dépassé' : 'est passé sous'} ${fmt(a.target)} ${unit}\nCours : <b>${fmt(x.close)} ${unit}</b>`);
  }

  try { await watchPlans(q, positions); } catch (e) { console.warn('Watchlist : ' + e.message); }

  // Historique du patrimoine de chaque utilisateur
  const settings = Object.fromEntries((await rest('settings?select=*')).map(s => [s.user_id, s]));
  const tot = {}, det = {};
  // échéancier des obligations (capital remboursé, dernier coupon) pour valoriser au nominal restant
  const ech = await rest('dividends?select=symbol,notice,pay_date&notice=like.' + encodeURIComponent('échéance*')).catch(() => []);
  const bondPx = p => { const ev = ech.filter(e => e.symbol === p.symbol && e.pay_date <= today); if (!ech.some(e => e.symbol === p.symbol)) return null;
    let cap = 0, last = null; for (const e of ev) { const m = (e.notice || '').match(/capital ([\d\s\u202f\u00a0,]+)/); if (m) cap += num(m[1]); if (!last || e.pay_date > last) last = e.pay_date; }
    // même calcul que l'app : nominal et taux de la fiche (SQL v13) sinon nom ; pas de coupon couru si le cours est saisi plein coupon
    const nom0 = +p.nominal || 10000, rm = (p.name || '').match(/(\d+[,.]\d+)\s*%/); const r = p.coupon_rate != null ? +p.coupon_rate / 100 : rm ? num(rm[1]) / 100 : 0; const rest = Math.max(0, nom0 - cap);
    const raw = +(p.px ?? p.pru); const pc = raw > 200 ? raw / nom0 * 100 : raw; const days = last ? (now - new Date(last)) / 864e5 : 0; return rest * pc / 100 + (p.dirty ? 0 : rest * r * days / 365); };
  const accOf = p => p.account || ((p.symbol === 'CASH' || ['act', 'obl'].includes(p.cls)) ? 'FGI' : p.cls === 'fcp' ? 'FCP (sans compte)' : 'Sans compte');
  for (const p of positions) {
    const x = p.symbol && q[p.symbol.toUpperCase()];
    const bp = !x && p.cls === 'obl' && p.symbol ? bondPx(p) : null;
    const px = x?.close ?? bp ?? p.px ?? p.pru; const cur = x ? x.cur : p.cur;
    const rate = cur === 'EUR' ? 655.957 : cur === 'USD' ? (+settings[p.user_id]?.usd || 600) : 1;
    const v = (+p.qty) * (+px) * rate;
    tot[p.user_id] = (tot[p.user_id] || 0) + v;
    const d = det[p.user_id] ||= { acc: {}, cls: {}, poc: {}, libre: 0, bloque: 0 };
    const cls = p.symbol === 'CASH' ? 'liq' : p.cls;
    d.acc[accOf(p)] = (d.acc[accOf(p)] || 0) + v; d.cls[cls] = (d.cls[cls] || 0) + v; d.poc[p.pocket || 'Sans poche'] = (d.poc[p.pocket || 'Sans poche'] || 0) + v;
    if (p.symbol === 'CASH') d.libre += v; if (p.cls === 'eng' && !/^RECV:/.test(p.symbol || '')) d.bloque += v; if (/^RECV:/.test(p.symbol || '')) d.recv = (d.recv || 0) + v;
  }
  // Droits de garde courus (même calcul que l'app) : déduits du patrimoine pour que la performance en tienne compte
  for (const uid of Object.keys(tot)) { const cu = custAccrued(positions.filter(p => p.user_id === uid), settings[uid]?.targets || {}, p => { const x = p.symbol && q[p.symbol.toUpperCase()]; const bp = !x && p.cls === 'obl' && p.symbol ? bondPx(p) : null; return (+p.qty) * (+(x?.close ?? bp ?? p.px ?? p.pru)); }); if (cu > 0) { tot[uid] -= cu; (det[uid] ||= {}).cust = Math.round(cu); } }
  for (const d of Object.values(det)) for (const k of ['acc', 'cls', 'poc']) for (const n in d[k]) d[k][n] = Math.round(d[k][n]);
  // Rendement du jour de la poche actions BRVM, pour le benchmark face au BRVM Composite
  const bq = Object.fromEntries(brvmRows.filter(r => r.market === 'BRVM').map(r => [r.symbol, r]));
  const rn = {}, rd = {};
  for (const p of positions) { const x = p.symbol && bq[p.symbol.toUpperCase()]; if (!x || !x.prev) continue;
    rn[p.user_id] = (rn[p.user_id] || 0) + (+p.qty) * (x.close - x.prev); rd[p.user_id] = (rd[p.user_id] || 0) + (+p.qty) * x.prev; }
  const snaps = Object.entries(tot).map(([user_id, v]) => ({ user_id, d: today, v, ret: rd[user_id] ? rn[user_id] / rd[user_id] * 100 : null, detail: det[user_id] || null }));
  const putSnaps = async rows => { try { await upsert('snapshots', rows, 'user_id,d'); } catch (e) { if (!/detail/.test(e.message)) throw e; await upsert('snapshots', rows.map(({ detail, ...x }) => x), 'user_id,d'); } };
  await putSnaps(snaps.filter(x => x.ret != null));
  await putSnaps(snaps.filter(x => x.ret == null).map(({ ret, ...x }) => x));

  // Résumé de la séance envoyé sur Telegram, une fois par séance
  try { await sessionRecap(brvmRows, positions, tot); } catch (e) { console.warn('Résumé de séance : ' + e.message + ' ' + (e.cause?.code || e.cause?.message || '')); }

  try { await allocAlert(settings, det, tot); } catch (e) { console.warn('Allocation : ' + e.message); }
  try { await yieldAlerts(settings, q, positions); } catch (e) { console.warn('Rendement dividende : ' + e.message); }
  try { await planReminder(settings, det, tot); } catch (e) { console.warn('Plan mensuel : ' + e.message); }
  try { await subReminders(settings); } catch (e) { console.warn('Rappel abonnement : ' + e.message); }
  try { await monthlyReport(tot, settings, det); } catch (e) { console.warn('Rapport mensuel : ' + e.message); }

  if (errors.length) { await telegram('⚠️ Mise à jour des cours incomplète : ' + esc(errors.join(' | '))); process.exitCode = 1; }
}
main().catch(async e => { console.error(e); await telegram('⚠️ Le robot de cours a échoué : ' + esc(e.message)).catch(() => {}); process.exit(1); });
