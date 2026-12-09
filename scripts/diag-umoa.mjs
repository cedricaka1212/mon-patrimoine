import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const UA = { 'User-Agent': 'Mozilla/5.0 (patrimoine-perso)' };
for (const u of ['https://www.umoatitres.org/fr/', 'https://www.umoatitres.org/fr/calendrier-des-emissions/', 'https://www.umoatitres.org/fr/resultats-des-emissions/']) {
  try { const r = await fetch(u, { headers: UA }); const h = await r.text(); console.log('==', u, r.status, h.length);
    const links = [...new Set([...h.matchAll(/href="([^"]+\.pdf)"/gi)].map(m => m[1]))]; console.log(links.slice(0, 25).join('\n'));
    const pages = [...new Set([...h.matchAll(/href="(https:\/\/www\.umoatitres\.org\/fr\/[^"]+)"/gi)].map(m => m[1]))].filter(x => /calend|resultat|emission|adjud/i.test(x)); console.log('PAGES', pages.join('\n')); } catch (e) { console.log(u, e.message); }
}
const pdf = 'https://www.umoatitres.org/wp-content/uploads/2026/06/Calendrier-demissions-mai-juin-juillet-2026.pdf';
const b = Buffer.from(await (await fetch(pdf, { headers: UA })).arrayBuffer()); writeFileSync('/tmp/c.pdf', b);
console.log(execFileSync('pdftotext', ['-layout', '/tmp/c.pdf', '-']).toString().slice(0, 5000));
const cr = 'https://www.umoatitres.org/wp-content/uploads/2026/07/Compte-Rendu-ML-ES-19.08.2026.pdf';
const b2 = Buffer.from(await (await fetch(cr, { headers: UA })).arrayBuffer()); writeFileSync('/tmp/r.pdf', b2);
console.log(execFileSync('pdftotext', ['-layout', '/tmp/r.pdf', '-']).toString().slice(0, 3000));
