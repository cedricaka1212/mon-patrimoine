// Temporaire : télécharge les BOC archivés de brvm.org et garde leur texte (pdftotext -layout), groupé par année.
import { execFileSync } from 'node:child_process'; import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
const BASE = 'https://www.brvm.org', UA = { 'User-Agent': 'Mozilla/5.0 (patrimoine-perso; historique)' }, FROM = process.env.FROM, TO = process.env.TO;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const isoOf = s => s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8);
async function get(url) { for (let k = 0; k < 3; k++) { try { const r = await fetch(url, { headers: UA }); return r; } catch (e) { await sleep(2000); } } return null; }
const by = {};
for (let p = 0; p < 400; p++) {
  const r = await get(BASE + '/fr/bulletins-officiels-de-la-cote' + (p ? '?page=' + p : '')); if (!r || !r.ok) { console.log('page', p, r && r.status); break; }
  const html = await r.text(); let n = 0, min = '9999';
  for (const m of html.matchAll(/href="([^"]*boc_(\d{8})(?:_(\d))?\.pdf)"/gi)) { const d = isoOf(m[2]), v = +(m[3] || 0); n++; if (d < min) min = d; if (!by[d] || v > by[d].v) by[d] = { url: m[1].startsWith('http') ? m[1] : BASE + m[1], v }; }
  if (p % 10 === 0) console.log('page', p, n, 'liens, plus ancien', min);
  if (!n || min < FROM) break; await sleep(300);
}
console.log('BOC listés :', Object.keys(by).length);
const days = []; for (let t = new Date(FROM + 'T12:00:00Z'); t <= new Date(TO + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + 1)) if (t.getUTCDay() % 6) days.push(t.toISOString().slice(0, 10));
let ok = 0, miss = 0, bad = 0;
async function one(d) {
  const ymd = d.replace(/-/g, ''); const urls = by[d] ? [by[d].url] : ['_2', '', '_1', '_0', '_3'].map(v => `${BASE}/sites/default/files/boc_${ymd}${v}.pdf`);
  for (const u of urls) { const r = await get(u); if (!r || !r.ok || !/pdf/i.test(r.headers.get('content-type') || '')) { r?.body?.cancel?.(); continue; }
    const b = Buffer.from(await r.arrayBuffer()); if (b.subarray(0, 5).toString() !== '%PDF-') continue;
    const f = `/tmp/p-${ymd}.pdf`; writeFileSync(f, b); let txt = ''; try { txt = execFileSync('pdftotext', ['-layout', f, '-'], { maxBuffer: 64e6 }).toString(); } catch (e) { bad++; return; }
    const dir = '/tmp/out/' + d.slice(0, 4); if (!existsSync(dir)) mkdirSync(dir, { recursive: true }); writeFileSync(`${dir}/${d}.txt`, txt); ok++; return; }
  miss++;
}
const Q = [...days]; await Promise.all(Array.from({ length: 6 }, async () => { while (Q.length) { const d = Q.shift(); await one(d); if ((ok + miss) % 200 === 0) console.log(d, 'ok', ok, 'absents', miss); } }));
console.log('Terminé : ok', ok, 'absents', miss, 'illisibles', bad);
