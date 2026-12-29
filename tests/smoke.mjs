// Tests automatiques de l'app (sans réseau) : node tests/smoke.mjs
import { createRequire } from 'module'; import http from 'http'; import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), docs = path.join(root, 'docs');
const fake = fs.readFileSync(path.join(root, 'tests/fake-supabase.js'), 'utf8');
const srv = http.createServer((req, res) => { const f = path.join(docs, decodeURIComponent(req.url.split('?')[0].split('#')[0]).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(docs) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }); fs.createReadStream(f).pipe(res); });
await new Promise(r => srv.listen(8799, r));
let fail = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fail++; };
const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 390, height: 844 } });
const errs = []; pg.on('pageerror', e => errs.push(e.message));
await pg.route('**/*', r => { const u = r.request().url(); if (u.includes('config.js') || u.includes('supabase')) return r.fulfill({ contentType: 'text/javascript', body: u.includes('config.js') ? '' : fake }); if (u.startsWith('http://localhost')) return r.continue(); return r.abort(); });
await pg.goto('http://localhost:8799/index.html', { waitUntil: 'domcontentloaded' }); await pg.waitForTimeout(2500);
const E = fn => pg.evaluate(`(()=>{with(window.__T){return (${fn.toString()})()}})()`);
try {
  ok(await E(() => typeof totals === 'function' && totals().v > 0), 'la page se charge et calcule un total');
  // Règlement J+2 ouvrés
  ok(await E(() => addBiz('2026-12-11', 2)) === '2026-12-15', 'J+2 : une vente du vendredi est réglée le mardi');
  ok(await E(() => addBiz('2026-12-09', 2)) === '2026-12-11', 'J+2 : une vente du mercredi est réglée le vendredi');
  ok(await E(() => addBiz('2026-12-24', 2)) === '2026-12-29', 'J+2 : Noël et le week-end sautés (vente du 24/12 réglée le 29/12)');
  ok(await E(() => holidays(2026).has('2026-04-06') && holidays(2027).has('2027-01-01')), 'jours fériés : lundi de Pâques calculé, 1er janvier');
  // Vente supérieure à la quantité détenue
  ok(!!(await E(() => sellOverflow([{ kind: 'sell', symbol: 'AAAC', qty: 150, d: today(), account: 'FGI' }]))), 'vente > quantité détenue refusée');
  ok(!(await E(() => sellOverflow([{ kind: 'buy', symbol: 'AAAC', qty: 60, d: today(), account: 'FGI' }, { kind: 'sell', symbol: 'AAAC', qty: 150, d: today(), account: 'FGI' }]))), 'vente couverte par un achat du même lot acceptée');
  // Obligation reconnue sur un avis d'opéré
  ok(await E(() => bondLike('EOS.O27', '') && bondLike('TPCI.O20', '') && bondLike('X', 'Emprunt obligataire 6,5 %') && !bondLike('SNTS', 'SONATEL')), 'obligations reconnues, actions non');
  // Vente : produit « à recevoir » puis réglé
  const r1 = await E(async () => { document.getElementById('txCash').checked = true; const c0 = +cashPos('FGI').qty; await applyTx({ kind: 'sell', d: today(), symbol: 'AAAC', qty: 10, price: 1200, fees: 0, account: 'FGI' });
    const rv = S.pos.find(isRecv); return { c0, c1: +cashPos('FGI').qty, rv: rv && { cls: rv.cls, qty: +rv.qty } }; });
  ok(r1.c1 === r1.c0 && r1.rv && r1.rv.cls === 'eng' && r1.rv.qty === 12000, 'vente du jour : 12 000 F « à recevoir », cash libre inchangé');
  const r2 = await E(async () => { const rv = S.pos.find(isRecv); rv.symbol = 'RECV:2000-01-03'; window.__DB.positions.find(x => x.id === rv.id).symbol = rv.symbol; const c0 = +cashPos('FGI').qty; await settleRecv(); return { d: +cashPos('FGI').qty - c0, left: S.pos.some(isRecv) }; });
  ok(r2.d === 12000 && !r2.left, 'à J+2, le montant passe en cash libre une seule fois');
  ok(await E(() => { const p = { symbol: 'RECV:2099-01-01', cls: 'eng' }; return sectorOf(p).startsWith('À recevoir'); }), 'vente en règlement affichée « À recevoir », pas en cash bloqué');
  // Avis de souscription (IPO) : lu, titre ivoirien ≠ burkinabè, payé avec le cash bloqué
  const ps = await E(() => parseSousc("AVIS DE SOUSCRIPTION\nlors de la souscription du 15/12/2026.\nAchat 10 ZEBRA BANK INTERNATIONAL CÔTE D’IVOIRE 7 000 70 000\nFINANCE GESTION INTERMEDIATION"));
  ok(ps.length === 1 && ps[0].qty === 10 && ps[0].price === 7000 && ps[0].fees === 0 && ps[0].d === '2026-12-15' && ps[0].symbol === 'ZBICI' && ps[0].account === 'FGI', 'avis de souscription lu (10 × 7 000, sans frais, code provisoire ZBICI)');
  ok(await E(() => __T.symCtry('ABCBF') === 'BF' && __T.symCtry('SNTS') === null && __T.ipoSym('ZEBRA BANK BURKINA FASO') === 'ZBBF'), 'pays d\'un titre reconnu (une filiale ivoirienne ≠ burkinabè)');
  const sb1 = await E(async () => { document.getElementById('txCash').checked = true; const e = { id: 'eng-ipo-test', name: 'IPO Zebra Bank CI', symbol: null, cls: 'eng', qty: 70000, pru: 1, px: 1, cur: 'XOF', div: 0, account: 'FGI' }; window.__DB.positions.push({ ...e }); S.pos.push(e);
    const c0 = +cashPos('FGI').qty; await applyTx({ ...parseSousc("AVIS DE SOUSCRIPTION\nsouscription du 15/12/2026\nAchat 10 ZEBRA BANK INTERNATIONAL CÔTE D’IVOIRE 7 000 70 000\nFINANCE GESTION")[0] });
    const e2 = S.pos.find(x => x.id === e.id), p = S.pos.find(x => x.symbol === 'ZBICI'); const res = { dc: +cashPos('FGI').qty - c0, eng: e2 ? +e2.qty * +e2.px : 0, q: p && +p.qty, v: p && +p.qty * +p.px };
    S.pos = S.pos.filter(x => x !== p); window.__DB.positions = window.__DB.positions.filter(x => x.symbol !== 'ZBICI'); return res; });
  ok(sb1.dc === 0 && sb1.eng === 0 && sb1.q === 10 && sb1.v === 70000, 'souscription payée par le cash bloqué (pas de double débit), titre valorisé au prix d\'offre');
  // PDF « Situation de portefeuille » FGI (données fictives)
  const sit = await E(() => __T.parseSitFgi("SITUATION DE PORTEFEUILLE AU 20/12/2026\nEspèces 50 000 10,00\nActions 400 000 80,00\nOPCVM 50 000 10,00\nActions Quantité CMP Cours +/-Value\nAlpha Test 10 1 000 1 100 1 000 10,00 2,00 11 000\nZEBRA BANK INTERNATIONAL CÔTE 20 7 000 7 000 0 0,00 5,00 140 000\nD’IVOIRE\nTotal Actions 1 000 80,00 151 000"));
  ok(sit && sit.cash === 50000 && sit.opcvm === 50000 && sit.lines.length === 2 && sit.lines[0].cmp === 1000 && sit.lines[0].px === 1100 && sit.lines[1].name.endsWith('D’IVOIRE') && sit.lines[1].cmp === 7000, 'situation de portefeuille FGI lue (espèces, CMP, nom sur deux lignes)');
  const sp = await E(() => { const e = { id: 'eng-sit-test', name: 'IPO test', symbol: null, cls: 'eng', qty: 140000, pru: 1, px: 1, cur: 'XOF', div: 0, account: 'FGI' }; S.pos.push(e);
    __T.showPf({ cash: 50000, blk: null, pend: null, sit: true, opcvm: 50000, lines: [{ name: 'ZEBRA BANK INTERNATIONAL CÔTE D’IVOIRE', qty: 20, disp: 20, cmp: 7000, px: 7000, val: 140000 }] }, 'FGI');
    const b = __T.PF.rows.findIndex(r => r.k === 'blk'), fcpTouched = __T.PF.rows.some(r => r.k === 'gone' && r.p.cls === 'fcp'); const chk = b >= 0 && document.querySelector(`[data-pfx="${b}"]`).checked;
    document.getElementById('dlgPf').close(); S.pos = S.pos.filter(x => x !== e); return { chk, fcpTouched, sym: __T.PF.rows[0].sym }; });
  ok(sp.chk && !sp.fcpTouched && sp.sym === 'ZBICI', 'situation : titre de souscription ajouté, cash bloqué retiré d\'office, fonds non touchés');
  // Page FGI collée pendant le règlement d'une vente : pas de double comptage avec « À recevoir »
  const pgx = await E(() => { __T.showPf({ cash: 500000, blk: null, pend: 12000, lines: [{ name: 'Société test', qty: 100, disp: 90, cmp: 1000, px: 1200, val: 120000 }] }, 'FGI');
    const r = __T.PF.rows.find(x => x.k === 'pos'); document.getElementById('dlgPf').close(); return { q: r.l.qty, sold: r.l.sold, sym: r.sym }; });
  ok(pgx.q === 90 && pgx.sold === 10, 'page FGI : titres vendus en règlement retirés (quantité disponible)');
  const gn = await E(() => { __T.showPf({ cash: 500000, blk: null, pend: 130000, lines: [] }, 'FGI'); const b = __T.PF.rows.findIndex(x => x.k === 'gone' && x.p.symbol === 'AAAC');
    const c = b >= 0 && document.querySelector(`[data-pfx="${b}"]`).checked; document.getElementById('dlgPf').close(); return c; });
  ok(gn, 'page FGI : titre vendu absent de la page coché d\'office');
  const jo = await E(async () => { const p = S.pos.find(x => x.symbol === 'AAAC'), q0 = +p.qty, c0 = +cashPos('FGI').qty, n0 = (window.__DB.transactions||[]).length;
    await applyTx({ kind: 'sell', jo: true, d: today(), symbol: 'AAAC', qty: 500, price: 1200, fees: 0, account: 'FGI', order: 'T1' }); const p1 = S.pos.find(x => x.symbol === 'AAAC');
    return { same: +p1.qty === q0 && +cashPos('FGI').qty === c0, tx: (window.__DB.transactions||[]).length === n0 + 1 }; });
  ok(jo.same && jo.tx, 'avis après la page FGI : ventes au journal seulement, quantités et espèces intactes');
  // Relevé FGI (données fictives) : portefeuille avec quantité disponible, solde qui compte déjà les ventes en règlement
  const RT = "RELEVE DE PORTEFEUILLE\nII - DÉTAIL DU PORTEFEUILLE TITRE AU 20/12/2026\nActions Quantité Quantité Disponible CMP Cours +/-Value (%) Pondération Valorisation\nSociété test 120 100 1 050 1 200 18 000 14,29 10,00 144 000\nZEBRA BANK INTERNATIONAL CÔTE 20 20 7 000 7 000 0 0,00 5,00 140 000\nD'IVOIRE\nTotal Actions 18 000 284 000\nOPCVM Quantité\nFCP TEST 10,50 10,50 1 000,00 1 100,00 1 050,00 10,00 1,00 11 550\nIII - DÉTAIL DES MOUVEMENTS FINANCIERS DU 19/12/2026 au 20/12/2026\nSOLDE AU 18/12/2026 XOF 100 000\n19/12/2026 Achat de 20 AAAC 24 360\n20/12/2026 Vente de 5 BBBC 9 800\nSOLDE AU 20/12/2026 XOF 85 440";
  const rp = await pg.evaluate(t => { const r = window.__T.parseFgiPortfolio(t), m = window.__T.parseMvt(t); return { r, m: m.map(x => x.t + x.qty + x.symbol) }; }, RT);
  ok(rp.r.cash === 85440 && rp.r.lines.length === 3 && rp.r.lines[0].qty === 120 && rp.r.lines[0].disp === 100 && rp.r.lines[0].cmp === 1050 && rp.r.lines[1].name.endsWith("D'IVOIRE") && Math.abs(rp.r.lines[2].qty - 10.5) < 1e-9 && rp.r.sold.includes('BBBC') && rp.m.join() === 'buy20AAAC,sell5BBBC', 'relevé FGI : portefeuille (quantité, disponible, CMP, FCP) et achats/ventes lus');
  const rv2 = await E(() => { __T.showPf({ cash: 85440, pend: 0, blk: null, rel: true, sold: [], lines: [{ name: 'Société test', qty: 120, disp: 100, cmp: 1050, px: 1200, val: 144000 }] }, 'FGI');
    const r = __T.PF.rows.find(x => x.k === 'pos'), rc = __T.PF.rows.find(x => x.k === 'recv'); document.getElementById('dlgPf').close(); return { q: r.l.qty, recv: rc ? rc.v : null }; });
  ok(rv2.q === 120 && rv2.recv === 0, 'relevé FGI : quantité totale gardée, « À recevoir » remis à 0');
  // Contrôle par compte : deuxième compte espèces et vente « à recevoir » périmée signalés
  const ck = await E(() => { const a = { id: 'dup-cash', name: 'Espèces en double', symbol: 'CASH', cls: 'liq', qty: 1000, pru: 1, px: 1, cur: 'XOF', div: 0, account: 'FGI' }, b = { id: 'old-recv', name: 'Vente à recevoir', symbol: 'RECV:2000-01-04', cls: 'eng', qty: 500, pru: 1, px: 1, cur: 'XOF', div: 0, account: 'FGI' };
    S.pos.push(a, b); const I = chkIssues(); renderChk(); const btn = !!document.querySelector('[data-chkdel="dup-cash"]'); S.pos = S.pos.filter(x => x !== a && x !== b); renderChk();
    return { cash: I.some(x => x.p === a), recv: I.some(x => x.p === b), btn }; });
  ok(ck.cash && ck.recv && ck.btn, 'contrôle par compte : doublon d\'espèces et « à recevoir » périmé signalés, bouton Retirer');
  // Lien #maj= (données fictives) : compte FGI remis exactement à l'état donné, autres comptes intacts, total avant / après
  const mj = await E(async () => { const x = [{ id: 'm-dup', name: 'Espèces bis', symbol: 'CASH', cls: 'liq', qty: 40000, pru: 1, px: 1, cur: 'XOF', div: 0, account: 'FGI' },
      { id: 'm-recv', name: 'Vente à recevoir', symbol: 'RECV:2099-01-02', cls: 'eng', qty: 30000, pru: 1, px: 1, cur: 'XOF', div: 0, account: null },
      { id: 'm-sold', name: 'Vendu test', symbol: 'ZZZC', cls: 'act', qty: 10, pru: 1000, px: 1000, cur: 'XOF', div: 0, account: 'FGI' },
      { id: 'm-fcp', name: 'FCP Zèbre', symbol: null, cls: 'fcp', qty: 2, pru: 1000, px: 1000, cur: 'XOF', div: 0, account: null },
      { id: 'm-boa', name: 'Autre compte', symbol: 'ZZZC', cls: 'act', qty: 5, pru: 1000, px: 1000, cur: 'XOF', div: 0, account: 'BOA Capital Securities' }];
    for (const p of x) { S.pos.push(p); window.__DB.positions.push({ ...p }); }
    const enc = btoa(unescape(encodeURIComponent(JSON.stringify({ acc: 'FGI', cash: 300000, sold: ['ZZZC'], setacc: [{ match: 'z[eè]bre', account: 'NSIA' }], add: [{ account: 'BOA Capital Securities', sym: 'AAAC', qty: 7, pru: 900 }], tx: [{ kind: 'sell', d: today(), sym: 'ZZZC', qty: 10, price: 1100, fees: 10, order: 'T9' }], lines: [{ name: 'Société test', qty: 80, cmp: 1000, px: 1200 }, { name: 'État test 6,00 % 2025-2030', qty: 10, cmp: 10000, px: 100 }] }))));
    location.hash = '#maj=' + enc; await majFromHash(); const before = totals().v, after = before + pfDelta();
    document.getElementById('fPf').requestSubmit(); await new Promise(r => setTimeout(r, 1500));
    const t1 = window.__DB.transactions.length; location.hash = '#maj=' + enc; await majFromHash(); const again = __T.PF.rows.some(r => r.k === 'tx'); document.getElementById('dlgPf').close();
    const added = S.pos.find(p => p.symbol === 'AAAC' && p.account === 'BOA Capital Securities'), now0 = totals().v; S.pos = S.pos.filter(p => p !== added);
    const res = { add: added && +added.qty === 7, now0, fcp: (S.pos.find(p => p.id === 'm-fcp') || {}).account, tx: window.__DB.transactions.some(x => x.note === 'Ordre T9'), again, after, now: totals().v, txt: (document.getElementById('pfTot') || {}).textContent || '', boa: S.pos.some(p => p.id === 'm-boa' && +p.qty === 5), dup: S.pos.some(p => p.id === 'm-dup'), recv: S.pos.some(p => p.id === 'm-recv'),
      sold: +(S.pos.find(p => p.id === 'm-sold') || { qty: 0 }).qty, aaac: +S.pos.find(p => p.symbol === 'AAAC' && (p.account || 'FGI') === 'FGI').qty, cash: +cashPos('FGI').qty };
    S.pos = S.pos.filter(p => p.id !== 'm-boa'); return res; });
  ok(mj.add && mj.fcp === 'NSIA' && mj.tx && !mj.again && mj.boa && !mj.dup && !mj.recv && mj.sold === 0 && mj.aaac === 80 && mj.cash === 300000 && Math.abs(mj.after - mj.now0) < 50 && /après la mise à jour/.test(mj.txt), 'lien #maj : compte FGI remis à l\'état donné (doublons et « à recevoir » retirés), autre compte intact, total après exact, fonds rattaché, opérations au journal une seule fois');
  const rv = await E(async () => { const f = document.getElementById('fCash'); document.getElementById('cashBtn').click(); f.op.value = 'recv'; f.op.dispatchEvent(new Event('change')); f.acc.value = 'FGI'; f.amt.value = '5000'; f.d.value = '2099-01-05';
    const c0 = +cashPos('FGI').qty; f.requestSubmit(); await new Promise(r => setTimeout(r, 400)); const r = S.pos.find(p => p.symbol === 'RECV:2099-01-05'); return { ok: !!r && +r.qty === 5000, same: +cashPos('FGI').qty === c0 }; });
  ok(rv.ok && rv.same, 'saisie manuelle d\'une vente « à recevoir » avec sa date de valeur');
  // Cash bloqué : pas de double comptage
  ok(await E(() => blkOf('FGI')) === 200000, 'cash bloqué FGI identifié (200 000 F)');
  // Obligations
  const b1 = await E(() => { const p = S.pos.find(x => x.symbol === 'TPXX-TEST'); setDivs([{ symbol: 'TPXX-TEST', notice: 'échéance 1/5 · intérêts 600 + capital 2 500', pay_date: '2000-01-01', amount: 3100 }]);
    const a = bondInfo({ ...p, div: 0 }), c = bondInfo({ ...p, div: 31000 }), d = bondInfo({ ...p, coupon_rate: 6, dirty: true });
    return { rest: a.rest, unrecA: a.capUnrec, unrecC: c.capUnrec, accA: a.acc, accD: d.acc, pxD: d.px }; });
  ok(b1.rest === 7500, 'obligation : nominal restant 7 500 après amortissement');
  ok(b1.unrecA === 2500 && b1.unrecC === 0, 'obligation : capital remboursé compté une seule fois (saisi ou non dans les coupons)');
  ok(b1.accA > 0 && b1.accD === 0 && b1.pxD === 7500, 'obligation : coupon couru ajouté au pied du coupon, pas en plein coupon');
  // Cas réel de la TPNS (Sénégal 6,60 % 2025-2030) : coupon payé le 29/04/2026, pas encore d'amortissement, cours 100 % pied de coupon
  const tp = await E(() => { setDivs([{ symbol: 'TPNS-5A-MAR2025', notice: 'échéance 1/5 · intérêts 660', pay_date: '2026-04-29', amount: 660 }, { symbol: 'TPNS-5A-MAR2025', notice: 'échéance 2/5 · intérêts 660 + capital 2 500', pay_date: '2099-04-29', amount: 3160 }]);
    const p = { symbol: 'TPNS-5A-MAR2025', name: 'État du Sénégal 6,60 % 2025-2030', cls: 'obl', qty: 24, pru: 10000, px: 100, nominal: 10000, coupon_rate: 6.6, div: 15840 };
    const b = bondInfo(p), days = (new Date(today()) - new Date('2026-04-29')) / 864e5; return { px: b.px, exp: 10000 + 10000 * .066 * days / 365, unrec: b.capUnrec, plein: bondInfo({ ...p, px: 102, dirty: true }).px }; });
  ok(Math.abs(tp.px - tp.exp) < 0.01 && tp.unrec === 0, `TPNS : ${tp.px.toFixed(0)} F par titre (nominal + coupon couru), coupon reçu non recompté`);
  ok(tp.plein === 10200, 'TPNS plein coupon à 102 % : 10 200 F, sans coupon couru ajouté');
  // IRVM et frais
  ok(await E(() => IRVM['Togo'] === .07 && IRVM['Bénin'] === .05 && IRVM['Côte d\'Ivoire'] === .12), 'taux IRVM par défaut à jour');
  ok(await E(() => { S.cfg.targets = { ...(S.cfg.targets || {}), irvm: { 'Togo': 3 } }; return irvmCountry('Togo') === .03; }), 'taux IRVM modifiable');
  ok(await E(() => { S.cfg.targets.fees = { 'BOA Capital Securities': 1.2 }; return Math.abs(feeOf('BOA Capital Securities') - .012) < 1e-9 && feeOf('Inconnu') === FEE; }), 'frais par SGI');
  // Frais préremplis par SGI
  ok(await E(() => { S.cfg.targets.fees = {}; return Math.abs(feeOf('FGI') - .014) < 1e-9 && Math.abs(feeOf('FGI', true) - .0125) < 1e-9; }), 'frais FGI préremplis : 1,4 % actions, 1,25 % obligations');
  // Droits de garde
  const g = await E(async () => { const a0 = custAccrued(), base = custBase('FGI'); const t = totals();
    const k = perKey(today(), 'q'); const prev = (() => { const y = +k.slice(0, 4), q = +k.slice(-1); return q > 1 ? y + '-T' + (q - 1) : (y - 1) + '-T4'; })();
    S.cfg.targets.cust_log = { FGI: { last: prev, p: {} } }; const c0 = +cashPos('FGI').qty; await custBill(); const c1 = +cashPos('FGI').qty;
    const est = S.cfg.targets.cust_log.FGI.p[prev].est, exp = Math.round((base * .0025 * 91 / 365 + 1000) * 1.17);
    setRelCust([{ d: new Date(Date.UTC(+k.slice(0, 4), (+k.slice(-1) - 1) * 3, 2)).toISOString().slice(0, 10), amount: est - 100 }]); await custRecon('FGI'); const c2 = +cashPos('FGI').qty;
    setRelCust([{ d: new Date(Date.UTC(+k.slice(0, 4), (+k.slice(-1) - 1) * 3, 2)).toISOString().slice(0, 10), amount: est - 100 }]); await custRecon('FGI'); const c3 = +cashPos('FGI').qty;
    const st = custStats(+k.slice(0, 4)).find(x => x.a === 'FGI');
    return { a0, cust: t.cust, d1: c0 - c1, est, exp, d2: c2 - c1, d3: c3 - c2, st: !!st && st.cum > 0, last: S.cfg.targets.cust_log.FGI.last === k }; });
  ok(g.a0 > 0 && Math.abs(g.cust - g.a0) < 1e-6, `droits de garde FGI courus déduits du total (${Math.round(g.a0)} F)`);
  ok(g.d1 === g.est && Math.abs(g.est - g.exp) <= Math.max(2, g.exp * .02) && g.last, `fin de trimestre : ${g.est} F prélevés une fois sur le cash FGI`);
  ok(g.d2 === 100 && g.d3 === 0, 'relevé importé : estimation remplacée par le réel, sans double comptage au 2e import');
  ok(g.st, 'droits de garde visibles (année et cumul)');
  ok(await E(() => Math.abs(custVat('FGI') - .17) < 1e-9 && Math.abs(custVat('BOA Capital Securities') - .10) < 1e-9 && custVat('Daba Finance') === 0), 'taxe par SGI : FGI 17 % (TAF), BOA 10 % (TOB), Daba à saisir');
  ok(await E(() => { const c = { pct: .27, pct2: .22, cap: 1e7 }; return Math.abs(custYear(c, 2e7) - 44000) < 1e-6 && Math.abs(custYear(c, 5e6) - 13500) < 1e-6; }), 'BOA : 0,22 % sur tout l\'encours au-delà de 10 M');
  // Relevé FGI : droits de garde, bourse en ligne et TAF repérés (format réel du relevé, montants fictifs)
  const rc = await E(() => { setRelCust([]); const flows = parseReleve('31/03/2026 Droits de garde 1er Trimestre 2026 3 000\n31/03/2026 TAF sur Droits de garde 1er Trimestre 2026 510\n31/03/2026 FACTURATION BOURSE EN LIGNE 1ER TRIMESTRE 2026 1 000\n31/03/2026 TAF sur FACTURATION BOURSE EN LIGNE 1ER TRIMESTRE 2026 170'); return { n: flows.length, sum: getRelCust().reduce((a, x) => a + x.amount, 0) }; });
  ok(rc.n === 0 && rc.sum === 4680, 'relevé FGI : droits de garde, bourse en ligne et TAF repris (pas comptés comme retraits)');
  // Abonnement Daba Pro (montants fictifs via le taux USD du test)
  const sb = await E(async () => { const d0 = new Date(); d0.setMonth(d0.getMonth() - 13); const r0 = d0.toISOString().slice(0, 10);
    S.cfg.targets.subs = { 'Daba Finance': { renew: r0, auto: 'yes' } }; const c = subCfg('Daba Finance'); const f0 = S.flows.length; await subBill(); const f1 = S.flows.length;
    const log = S.cfg.targets.sub_log['Daba Finance'], ks = Object.keys(log).sort(); await subBill(); const f2 = S.flows.length;
    setRelSub([{ d: ks[1], amount: 40000 }]); await subRecon('Daba Finance'); const f3 = S.flows.length; const st = subStats(+ks[1].slice(0, 4)).find(x => x.a === 'Daba Finance');
    return { amt: c.amt, n: f1 - f0, again: f2 - f1, after: f3 - f1, real: S.cfg.targets.sub_log['Daba Finance'][ks[1]].amount, next: S.cfg.targets.subs['Daba Finance'].renew > today(), yr: st && st.yr, fee: feeOf('Daba Finance') }; });
  ok(sb.amt === Math.round(65.99 * 600) && sb.n === 2 && sb.again === 0 && sb.next, `abonnement Daba Pro annuel (${sb.amt} F) : 2 renouvellements passés comptés une fois chacun`);
  ok(sb.after === -1 && sb.real === 40000, 'abonnement trouvé dans un relevé : écriture automatique remplacée, pas de double comptage');
  const so = await E(async () => { S.cfg.targets.subs = { 'Test': { name: 'Pro', amount: 30000, months: 12, renew: '2026-05-05', auto: 'no' } }; S.cfg.targets.sub_log = {}; const f0 = S.flows.length; await subBill(); await subBill();
    const u = S.cfg.targets.subs.Test; return { n: S.flows.length - f0, renew: u.renew, until: u.until }; });
  ok(so.n === 1 && !so.renew && so.until === '2027-05-05', 'renouvellement auto désactivé : un seul paiement, fin le 05/05/2027');
  ok(sb.yr > 0 && sb.fee === 0, 'abonnement visible ; frais de transaction Daba à 0');
  // Page « Mouvements financiers » FGI (texte copié, montants fictifs)
  const mv = await E(() => { const page = "Propriété Valeur\nDate d'opération\n10/12/2026\nDate de valeur\n14/12/2026\nLibellé\nVente de 10 AAAC\nDébit\n0\nCrédit\n11 832\nMode Règlement\nVirement\nEtat\nEn Attente\nDate d'opération\n10/12/2026\nDate de valeur\n10/12/2026\nLibellé\nVersement 123 / PayTouch : 999888777\nDébit\n0\nCrédit\n50 000\nMode Règlement\nPayTouch\nEtat\nValidé\nDate d'opération\n09/12/2026\nDate de valeur\n09/12/2026\nLibellé\nAchat de 5 AAAC\nDébit\n6 084\nCrédit\n0\nMode Règlement\nPrélèvement\nEtat\nValidé";
    const a = parseMvt(page), b = parseMvt('08/12/2026 Achat de 3 AAAC 3 650\n07/12/2026 Versement 20 000'); return { a: a.map(r => r.t + ':' + (r.qty || '') + ':' + r.amount + ':' + (r.vd || '') + ':' + !!r.pending).join(','), b: b.map(r => r.t + ':' + r.amount).join(',') }; });
  ok(mv.a === 'sell:10:11832:2026-12-14:true,dep::50000::false,buy:5:6084::false' && mv.b === 'buy:3650,dep:20000', 'mouvements FGI lus (achats, ventes en attente, versements) : ' + mv.a);
  // Page « Portefeuille » FGI copiée (deux mises en page, montants fictifs)
  const pf = await E(() => { const a = "Espèces\n\n120 500 FCFA\nActions\n\n10 FCFA\nSolde espèce\n120 500 FCFA\nMontant bloqué en achat\n0 FCFA\nMontant crédit en attente\n9 000 FCFA\nTitre\nSociété test\nQté\n12\nQté disp.\n10\nQté Nantie\n0\nCMP\n1 050\nMt d'acquisition\n12 600\nCours de clôture\n1 200\nCours de clôture\n1 200\n+/- Value\n1 800\nPerf.\n14%\nInt. courus\n0\nValorisation\n14 400\nTitre\nFCP TEST CROISSANCE\nQté\n3\nQté disp.\n3\nQté Nantie\n0\nCMP\n10 500\nMt d'acquisition\n31 500\nCours de clôture\n11 250\n+/- Value\n2 250\nPerf.\n7%\nInt. courus\n0\nValorisation\n33 750";
    const b = a.replace(/\n(?=[\d+-])/g, '\t'); const A = parsePfFgi(a), B = parsePfFgi(b);
    const f = x => x.cash + '|' + x.pend + '|' + x.blk + '|' + x.lines.map(l => [l.name, l.qty, l.disp, l.cmp, l.px, l.val].join(':')).join(';'); return { a: f(A), b: f(B) }; });
  ok(pf.a === '120500|9000|0|Société test:12:10:1050:1200:14400;FCP TEST CROISSANCE:3:3:10500:11250:33750' && pf.b === pf.a, 'page Portefeuille FGI lue (espèces, crédit en attente, titres, FCP) : ' + pf.a);
  const pf3 = await E(() => { const t = "Solde espèce 50 000 FCFA\nTitre\tFCP TEST\nQté\t3\nQté disp.\t3\nCMP\t10 500\nVL\t11 250\nValorisation\t33 750\nTitre\tSociete Test\nQté\t12\nQté disp.\t10\nQté Nantie\t0\nCMP\t1 050\nMt d'acquisition\t12 600\nCours de clôture\t1 200\n+/- Value\t-1 800\nPerf.\t-3%\nInt. courus\t0\nValorisation\t14 400";
    return parsePfFgi(t).lines.map(l => [l.name, l.qty, l.disp, l.cmp, l.px].join(':')).join(';'); });
  ok(pf3 === 'FCP TEST:3:3:10500:11250;Societe Test:12:10:1050:1200', 'page Portefeuille : chaque bloc lu séparément, même si un champ change de nom (VL) : ' + pf3);
  // Objectif
  ok(await E(() => { const c = objCalc({ low: 2e6, high: 3e6, due: '2030-12-31', rate: 10 }, 1e6); return c.needL > 0 && c.needH > c.needL; }), 'objectif : apport mensuel calculé');
  ok(await E(() => { S.cfg.targets = { ...(S.cfg.targets || {}), poc: { Croissance: 60, Rente: 40 } }; const sp = planSplit(100000, 'poc'); return sp.length > 0 && sp.reduce((a, x) => a + x.amt, 0) === 100000; }), 'plan mensuel : répartition = apport');
  ok(await E(() => !planMonth({ amount: 1e12 }).done), 'plan mensuel : mois non fait sans versement');
  // Watchlist (données fictives)
  ok(await E(() => { const R = parseWatchCsv('ticker,nom,poche,action,zone_achat_min,zone_achat_max,alerte_si_cours_inf_ou_egal,invalidation_cloture_inf,objectif,note\nAAAC,Test,Swing,Acheter,1000,1100,1050,950,1300-1400,Note &gt;1000; essai\nsucrivoire,Sucre,,Acheter,,,500,,,'); return R.length === 2 && R[0].plan.zmin === 1000 && R[0].plan.obj === 1300 && R[0].plan.obj2 === 1400 && R[0].note === 'Note >1000; essai' && R[1].symbol === 'SCRC' && R[1].plan.alert === 500 && R[1].plan.zmax === null; }), 'watchlist : import CSV (fourchette, entités, alias de ticker)');
  ok(await E(() => { const P = { zmin: 1000, zmax: 1100, alert: 1050, inv: 950, obj: 1300 }; return watchStatus(P, 1200).st === 'wait' && Math.round(watchStatus(P, 1210).gap) === 10 && watchStatus(P, 1080).st === 'zone' && watchStatus(P, 1080).gap === 0 && watchStatus(P, 940).st === 'inv' && watchStatus(P, 1300, true).st === 'obj' && watchStatus(P, 1300).st === 'wait' && watchStatus({ ...P, action: 'Vendre 6 titres' }, 1300).st === 'obj' && watchStatus({ alert: 500 }, 480).st === 'zone'; }), 'watchlist : statuts et écart à la zone');
  ok(await E(() => watchStatus({ zmin: 1000, zmax: 1000, alert: 1020 }, 1010).st === 'alert'), 'watchlist : seuil d\'alerte hors zone');
  ok(await E(async () => { const n0 = S.al.filter(a => a.symbol === 'AAAC' && a.kind === 'watch').length; await wlSave(parseWatchCsv('ticker,nom,zone_achat_max\nAAAC,Fond,1000\nAAAC,Spéculatif,1100')); await wlSave(parseWatchCsv('ticker,nom,zone_achat_max\nAAAC,Fond,990')); const L = S.al.filter(a => a.symbol === 'AAAC' && a.kind === 'watch'); return L.length === n0 + 2 && L.find(a => a.plan.name === 'Fond').plan.zmax === 990; }), 'watchlist : deux lignes pour un même titre, mise à jour sans doublon');
  // Verdict technique BRVM (moteur docs/ta-engine.js, séries fictives)
  const TE = require(path.join(docs, 'ta-engine.js'));
  const schema = JSON.parse(fs.readFileSync(path.join(root, 'spec/verdict-technique.schema.json'), 'utf8'));
  const tday = i => new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10);
  const mkB = (f, n = 200) => { const b = []; let pc = null; for (let i = 0; i < n; i++) { const c = Math.round(f(i)); b.push({ t: tday(i), o: pc ?? c, c, v: 1000 }); pc = c; } return b; };
  const mkt = g => Array.from({ length: 200 }, (_, i) => ({ t: tday(i), c: 200 * Math.pow(1 + g, i) }));
  const up = mkt(0.002), down = mkt(-0.002), flatM = mkt(0);
  const base = mkB(i => 1000 + 20 * Math.sin(i / 2));                        // titre sans tendance
  const brk = [...base.slice(0, 199), { t: tday(199), o: base[198].c, c: 1030, v: 3000 }]; // cassure du plus haut de 20 séances avec volume
  const vB = TE.analyze(brk, { symbol: 'AAAC', market: up });
  ok(vB.signal === 'MOMENTUM_ACHAT' && vB.verdict.code === 'acheter' && vB.invalidation_price > 0 && vB.invalidation_price < vB.close && /plus haut/.test(vB.reason) && vB.track_record, 'verdict : cassure du plus haut de 20 séances en marché haussier = « Acheter », avec invalidation et résultats 2016-2026');
  ok(schema.required.every(k => k in vB) && schema.properties.signal.enum.includes(vB.signal) && vB.confidence_score >= 0 && vB.confidence_score <= 100, 'verdict : sortie conforme au schéma JSON');
  ok(TE.analyze(brk, { market: down }).signal === 'INVALIDATION_NE_PAS_ACHETER' && TE.analyze(brk, { market: down }).causes.includes('marche_baissier'), 'verdict : même cassure en marché baissier = « Ne pas acheter »');
  ok(TE.analyze(brk, { market: up, held: true }).verdict.code === 'conserver', 'verdict : titre détenu = « Conserver »');
  const gapB = [...base.slice(0, 199), { t: tday(199), o: Math.round(base[198].c * 1.03), c: Math.round(base[198].c * 1.035), v: 2500 }];
  const vG = TE.analyze(gapB, { market: down }); ok(vG.signal === 'MOMENTUM_ACHAT' && /gap/.test(vG.reason) && vG.invalidation_price === base[198].c && vG.confidence_score >= 70, 'verdict : gap d\'ouverture + volume ≥ 2× = « Acheter », même en marché baissier, invalidé si le gap se referme');
  ok(TE.analyze(gapB.map((x, i) => i === 199 ? { ...x, v: 900 } : x), { market: down }).signal !== 'MOMENTUM_ACHAT', 'verdict : gap sans volume en marché baissier = pas d\'achat');
  ok(TE.analyze(brk, { market: flatM }).signal === 'ATTENTE' && /pas battu le hasard/.test(TE.analyze(brk, { market: flatM }).reason), 'verdict : cassure seule en marché plat = pas de signal (expliqué)');
  const dip = [...base.slice(0, 199), { t: tday(199), o: base[198].c, c: Math.round(base[198].c * 0.95), v: 1000 }];
  ok(TE.analyze(dip, { market: up }).signal === 'REBOND_ACHAT' && TE.analyze(dip, { market: flatM }).signal === 'ATTENTE', 'verdict : repli de 5 % = Rebond en marché haussier seulement');
  ok(TE.analyze(dip, { market: up, exDates: [tday(199)] }).signal === 'ATTENTE', 'verdict : baisse due au détachement du dividende ignorée');
  const next = [...brk, { t: tday(200), o: 1030, c: 990, v: 1000 }]; const vN = TE.analyze(next, { market: up });
  ok(vN.signal === 'INVALIDATION_NE_PAS_ACHETER' && vN.causes.includes('invalidation_atteinte') && TE.analyze(next, { market: up, held: true }).verdict.code === 'conserver', 'verdict : retour sous l\'invalidation = Ne pas acheter (sans vente forcée si détenu)');
  ok(TE.analyze(brk, { market: up, held: true, plan: { inv: 1100 } }).verdict.code === 'alleger', 'verdict : clôture sous ton invalidation watchlist, titre détenu = « Alléger »');
  ok(TE.analyze(base.map(b => ({ ...b, v: 0 })), { market: up }).causes.includes('illiquide') && TE.analyze(base.slice(0, 10)).causes.includes('historique'), 'verdict : titre sans échange ou historique court = Ne pas acheter');
  ok(TE.analyze(brk).warnings.some(w => /Composite indisponible/.test(w)) && TE.weekly(base).length === 29, 'verdict : filtre de marché absent signalé, semaines agrégées');
  const vUi = await E(() => { TA.res = techVerdict('AAAC', window.__BARS__ || []); renderTaVerdict(); return document.getElementById('taVerdict').textContent; });
  ok(/Verdict technique/.test(vUi) && /Ce qui l'annule/.test(vUi), 'verdict affiché dans l\'onglet Analyse technique');
  ok(errs.length === 0, 'aucune erreur JavaScript' + (errs.length ? ' : ' + errs.join(' | ') : ''));
} catch (e) { console.log('✗ ' + e.message); fail++; }
await b.close(); srv.close();
console.log(fail ? `${fail} test(s) en échec` : 'Tous les tests passent'); process.exit(fail ? 1 : 0);
