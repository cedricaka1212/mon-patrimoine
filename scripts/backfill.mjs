// Récupère l'historique des cours BRVM à partir des Bulletins Officiels de la Cote (PDF) archivés sur brvm.org.
// Lancé à la main depuis GitHub Actions (workflow « Historique des cours »). Paramètre : DAYS (jours calendaires à remonter).
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const { SUPABASE_URL, SUPABASE_SERVICE_KEY } = process.env;
const DAYS = +(process.env.DAYS || 400);
const H = { apikey: SUPABASE_SERVICE_KEY, 'Content-Type': 'application/json', ...(SUPABASE_SERVICE_KEY.startsWith('eyJ') ? { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` } : {}) };
const rest = async (path, opt = {}) => { const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...opt, headers: { ...H, ...(opt.headers || {}) } }); if (!r.ok) throw new Error(`${path} -> ${r.status} ${await r.text()}`); const t = await r.text(); return t ? JSON.parse(t) : null; };
const num = s => { const t = String(s).replace(/[\s  ]/g, '').replace(',', '.'); const n = parseFloat(t); return isNaN(n) ? null : n; };
const grp = (t, f) => f ? /^\d{1,3}$/.test(t) : /^\d{3}$/.test(t);
function splitNums(toks, k) { const res = []; const rec = (i, acc) => { if (acc.length === k) { if (i === toks.length) res.push(acc); return; }
  for (let j = i + 1; j <= toks.length && j - i <= 3; j++) { const seg = toks.slice(i, j); if (seg.every((t, x) => grp(t, x === 0))) rec(j, [...acc, +seg.join('')]); } }; rec(0, []); return res; }
export function parseBocLine(l, syms) {
  const tk = l.split(' '); let i = 0; if (!syms.has(tk[0])) { if (syms.has(tk[1])) i = 1; else return null; }
  const sym = tk[i]; const pc = l.indexOf('%'); if (pc < 0) return null; const head = l.slice(0, pc).trim().split(' ');
  const v = num(head.pop()); if (v == null) return null;
  let k = head.length; while (k > i + 1 && (/^\d+$/.test(head[k - 1]) || head[k - 1] === 'SP' || head[k - 1] === '-')) k--;
  const tail = head.slice(k), nums = tail.filter(t => /^\d+$/.test(t)), hasSP = tail.some(t => t === 'SP' || t === '-');
  const c = [];
  for (let take = nums.length; take > 0; take--) { const sub = nums.slice(nums.length - take);
    for (const s of splitNums(sub, hasSP ? 2 : 3)) { const prev = s[0], close = s[s.length - 1]; if (prev > 0 && Math.abs((close / prev - 1) * 100 - v) < 0.06) c.push({ prev, open: hasSP ? null : s[1], close, take }); }
    if (hasSP && v === 0) for (const s of splitNums(sub, 1)) c.push({ prev: s[0], open: null, close: s[0], take }); }
  if (!c.length) return null; c.sort((a, b) => b.take - a.take);
  return { symbol: sym, prev: c[0].prev, open: c[0].open, close: c[0].close, var: v };
}
async function main() {
  const quotes = await rest('latest_quotes?select=symbol,name&market=eq.BRVM');
  const syms = new Set(quotes.map(q => q.symbol)); const names = Object.fromEntries(quotes.map(q => [q.symbol, q.name]));
  const have = new Set((await rest('quotes?select=d&symbol=eq.SNTS&limit=5000')).map(x => x.d));
  let done = 0, missing = 0;
  for (let k = 1; k <= DAYS; k++) {
    const dt = new Date(Date.now() - k * 864e5); const wd = dt.getUTCDay(); if (wd === 0 || wd === 6) continue;
    const d = dt.toISOString().slice(0, 10); if (have.has(d)) continue;
    const ymd = d.replace(/-/g, ''); let buf = null;
    for (const name of [`boc_${ymd}_2.pdf`, `boc_${ymd}.pdf`, `boc_${ymd}_0.pdf`, `boc_${ymd}_1.pdf`, `boc_${ymd}_3.pdf`]) {
      const r = await fetch('https://www.brvm.org/sites/default/files/' + name, { headers: { 'User-Agent': 'Mozilla/5.0 (patrimoine-perso)' } });
      if (r.ok && (r.headers.get('content-type') || '').includes('pdf')) { buf = Buffer.from(await r.arrayBuffer()); break; }
    }
    if (!buf) { missing++; continue; }
    writeFileSync('/tmp/h.pdf', buf);
    let text = ''; try { text = execFileSync('pdftotext', ['-layout', '/tmp/h.pdf', '-']).toString(); } catch { missing++; continue; }
    const rows = {}; for (const raw of text.split('\n')) { const r = parseBocLine(raw.replace(/\s+/g, ' ').trim(), syms); if (r && !rows[r.symbol]) rows[r.symbol] = r; }
    const list = Object.values(rows).map(r => ({ ...r, d, name: names[r.symbol] || null, volume: null, cur: 'XOF', market: 'BRVM' }));
    if (list.length < 20) { console.warn(`${d} : seulement ${list.length} titres lus`); missing++; continue; }
    await rest('quotes?on_conflict=symbol,d', { method: 'POST', body: JSON.stringify(list), headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' } });
    done++; if (done % 20 === 0) console.log(`${done} séances importées (dernière : ${d})`);
    await new Promise(r => setTimeout(r, 300));
  }
  console.log(`Terminé : ${done} séances importées, ${missing} jours sans bulletin (fériés ou fichier introuvable).`);
}
if (process.argv[1] && process.argv[1].endsWith('backfill.mjs')) main().catch(e => { console.error(e); process.exit(1); });
