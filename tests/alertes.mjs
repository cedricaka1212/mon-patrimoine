// Tests des alertes de cours (sans réseau) : node tests/alertes.mjs
import { readFileSync } from 'node:fs';
import { parsePage, evaluate, checkConfig, sessionOf, medianVol } from '../scripts/alertes-calc.mjs';
const C = JSON.parse(readFileSync(new URL('../config/alertes-cours.json', import.meta.url), 'utf8'));
let fail = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fail++; };
// Cours neutres : aucun seuil atteint
const BASE = { TTLS: 3450, BOAS: 7650, BBGC: 7945, BOAM: 5400, CABC: 2400, CIEC: 4175, ETIT: 60, NSBC: 16000, PALC: 8000, SDSC: 2400, SHEC: 2000, SNTS: 3990, SPHC: 7555 };
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'], MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const html = (px, stamp, fermee, extra = [], vol = {}) => { const [d, h] = stamp.split(' '), D = new Date(d + 'T12:00Z');
  const rows = [...Object.entries({ ...BASE, ...px }).map(([s, c]) => [s, 'SOCIETE ' + s, c]), ...Array.from({ length: 12 }, (_, i) => ['ZZ' + String.fromCharCode(65 + i), 'AUTRE', 100]), ['CBIBF', 'CORIS BANK INTERNATIONAL BURKINA FASO', 99999], ...extra];
  return `<div>Séance ${fermee ? 'fermée' : 'ouverte'}</div><p>Dernière mise à jour : <b>${JOURS[D.getUTCDay()]}, ${D.getUTCDate()} ${MOIS[D.getUTCMonth()]}, ${d.slice(0, 4)} - ${h}</b></p><table>`
    + rows.map(([s, n, c]) => `<tr><td>${s}</td><td>${n}</td><td>${vol[s] ?? '1 000'}</td><td>1</td><td>1</td><td>${c === null ? '' : String(c).replace(/(\d)(\d{3})$/, '$1 $2')}</td><td>0,00</td></tr>`).join('') + '</table>'; };
const boc = Array.from({ length: 25 }, (_, i) => ({ date: new Date(Date.UTC(2026, 11, 4 + i)).toISOString().slice(0, 10), vol: { TTLS: 1000 + i * 10, BOAS: 1000 }, close: {} }));
let st; const reset = () => { st = {}; };
const run = (px, stamp, o = {}) => { const r = evaluate({ C: o.C || C, page: o.page !== undefined ? o.page : parsePage(html(px, stamp, o.fermee, o.extra, o.vol)), boc: o.boc || boc, st, now: new Date((o.now || stamp).replace(' ', 'T') + ':00Z') });
  st = r.st; if (!o.echec) r.msgs.forEach(m => m.done(st)); return r.msgs.map(m => m.action || m.text); };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

ok(!checkConfig(C).length, 'fichier des seuils valide'); ok(checkConfig({ ...C, titres: { X: { alertes: [{ quand: 'cours', si: '<=', seuil: '3 400' }] } } }).length === 1, 'seuil mal écrit signalé');
const p = parsePage(html({}, '2026-12-29 22:45', true)); ok(p.date === '2026-12-29' && p.heure === '22:45' && p.fermee && p.rows.TTLS.close === 3450, 'page lue : cours, date, heure, séance fermée');

// Les 4 tests demandés
reset(); ok(eq(run({ TTLS: 3400 }, '2026-12-30 10:00'), ["Zone d'achat 1"]), 'TTLS à 3400 : 1 alerte'); ok(eq(run({ TTLS: 3400 }, '2026-12-30 10:20'), []), 'toujours 3400 au relevé suivant : 0 alerte');
reset(); const s1 = run({ TTLS: 3240 }, '2026-12-30 11:00'); ok(!s1.includes('SORTIE') && s1.length === 3, 'TTLS à 3240 en séance : zones et prudence, pas de SORTIE');
ok(eq(run({ TTLS: 3260 }, '2026-12-30 16:00', { fermee: true }), []), 'clôture à 3260 : pas de SORTIE');
reset(); ok(run({ TTLS: 3245 }, '2026-12-30 16:00', { fermee: true }).includes('SORTIE'), 'TTLS en clôture à 3245 : SORTIE'); ok(eq(run({ TTLS: 3245 }, '2026-12-30 20:00', { fermee: true }), []), 'SORTIE envoyée une seule fois');
reset(); ok(eq(run({ TTLS: null, BOAS: 0 }, '2026-12-30 16:00', { fermee: true }), []), 'cours manquant ou nul : aucune alerte');

// Réarmement à 1 %
reset(); run({ TTLS: 3400 }, '2026-12-30 10:00'); run({ TTLS: 3433 }, '2026-12-30 10:20'); ok(eq(run({ TTLS: 3400 }, '2026-12-30 10:40'), []), 'écart de moins de 1 % : pas de réarmement');
run({ TTLS: 3434 }, '2026-12-30 11:00'); ok(eq(run({ TTLS: 3400 }, '2026-12-30 11:20'), ["Zone d'achat 1"]), 'écart de 1 % puis retour : nouvelle alerte');
// Volume
const v = n => ({ fermee: true, vol: { TTLS: n } }), med = medianVol(boc, 'TTLS', '2026-12-30', 20); ok(med === 1145, 'volume médian des 20 dernières séances');
reset(); ok(eq(run({ TTLS: 3510 }, '2026-12-30 16:00', v('2 289')), []), 'clôture > 3500 sans volume : pas de Confirmation'); ok(eq(run({ TTLS: 3510 }, '2026-12-30 17:00', v('2 290')), ['Confirmation']), 'clôture > 3500 et volume à 2 fois la médiane : Confirmation');
reset(); ok(eq(run({ TTLS: 3510 }, '2026-12-30 16:00', { ...v('9 000'), boc: boc.slice(0, 10) }), []), 'moins de 20 séances connues : pas de Confirmation');
reset(); ok(eq(run({ TTLS: 3510 }, '2026-12-30 14:00', { vol: { TTLS: '9 000' } }), []), 'en séance : pas de Confirmation');
reset(); ok(eq(run({ BOAS: 7700 }, '2026-12-30 10:00'), []) && eq(run({ BOAS: 7705 }, '2026-12-30 10:20'), ['Trop cher, ne pas acheter']), 'BOAS : strictement au-dessus de 7700');
// Clôture par le bulletin officiel le lendemain matin
reset(); ok(run({ TTLS: 3300 }, '2026-12-30 10:00', { boc: [...boc, { date: '2026-12-29', vol: { TTLS: 10 }, close: { TTLS: 3245 } }] }).includes('SORTIE'), 'clôture lue dans le bulletin officiel de la veille');
// Cours pas à jour
reset(); const old = run({ TTLS: 3200 }, '2026-12-28 16:00', { fermee: true, now: '2026-12-30 10:00' }); ok(old.length === 1 && /Cours pas à jour/.test(old[0]), 'donnée de plus d\'une séance : « Cours pas à jour », aucune alerte'); ok(eq(run({ TTLS: 3200 }, '2026-12-28 16:00', { fermee: true, now: '2026-12-30 12:00' }), []), '« Cours pas à jour » envoyé une seule fois');
reset(); ok(eq(run({}, '2026-12-31 16:00', { fermee: true, now: '2027-01-04 10:00' }), ['📅 <b>Rappel du 04/01</b>\nReprise de la bourse, regarder TTLS et BOAS']), 'week-end et 1er janvier : pas de fausse alerte « pas à jour », rappel du 04/01 envoyé');
ok(sessionOf('2027-01-04', '08:20', C) === '2026-12-31', 'lundi 4 janvier avant l\'ouverture : séance du 31/12');
reset(); run({}, '2026-12-28 16:00', { fermee: true }); ok(/pas à jour/.test(run({}, '', { page: null, now: '2026-12-30 10:00' })[0] || ''), 'site injoignable plus d\'une séance : « Cours pas à jour »');
// Coris : rien avant la cotation, jamais confondu avec le Burkina
reset(); ok(eq(run({}, '2026-12-30 10:00'), []), 'Coris pas cotés : aucune alerte (Coris Burkina ignoré)');
const ci = ['CBCI', "CORIS BANK INTERNATIONAL COTE D'IVOIRE", 8900], bn = ['CBBN', 'CORIS BANK INTERNATIONAL BENIN', 5000]; const co = run({}, '2027-01-18 10:00', { extra: [ci, bn] });
ok(co.length === 3 && co.filter(x => /est coté sous le code/.test(x)).length === 2 && co.includes('+15 %'), 'Coris cotés : codes trouvés, « +15 % » pour Coris CI seulement'); ok(eq(run({}, '2027-01-18 10:20', { extra: [ci, bn] }), []), 'Coris : rien de répété');
// Envoi raté, fin de validité
reset(); run({ TTLS: 3400 }, '2026-12-30 10:00', { echec: true }); ok(eq(run({ TTLS: 3400 }, '2026-12-30 10:20'), ["Zone d'achat 1"]), 'envoi raté : nouvel essai au passage suivant');
reset(); ok(run({}, '2027-01-29 16:00', { fermee: true, now: '2027-01-31 08:00' }).some(x => /Revoir tous les seuils/.test(x)), 'rappel du dimanche 31/01'); ok(eq(run({ TTLS: 3000 }, '2027-02-01 10:00'), []), 'après le 31/01/2027 : plus rien');
const m = evaluate({ C, page: parsePage(html({ TTLS: 3400 }, '2026-12-30 10:00')), boc, st: {}, now: new Date('2026-12-30T10:05Z') }).msgs[0].text; console.log('\n' + m + '\n');
ok(/TTLS/.test(m) && /3 400 F/.test(m) && /≤ 3 400/.test(m) && /1 000 titres/.test(m) && /30\/12 à 10:00/.test(m), 'message : titre, cours, seuil, action, volume, heure');
if (fail) { console.error(fail + ' échec(s)'); process.exit(1); }
