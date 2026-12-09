// Lecture du Bulletin Officiel de la Cote (BOC) de la BRVM à partir du texte produit par `pdftotext -layout`.
// Fonctions pures, sans réseau : testables sur n'importe quel BOC.
export const num = s => { if (s == null) return null; const t = String(s).replace(/[\s  ]/g, '').replace(',', '.'); if (!/^-?\d*\.?\d+$/.test(t)) return null; return parseFloat(t); };
// Dans le carnet d'ordres, la virgule sert de séparateur de milliers (« 2,550 » = 2 550 F).
const numBook = s => { if (s == null) return null; const t = String(s).replace(/[\s  ]/g, ''); if (/^\d{1,3}(,\d{3})+$/.test(t)) return +t.replace(/,/g, ''); if (/^\d+(\.\d+)?$/.test(t)) return +t; return num(t); };
const SECTEURS = ['TEL', 'FIN', 'CD', 'CB', 'IND', 'ENE', 'SPU'];
const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/''/g, "'").replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

export function parseBoc(text) {
  const L = text.split('\n');
  const out = { composite: null, brvm30: null, actions: [], carnet: {}, communiques: [], avis: [], operations: [], warnings: [] };
  // (c) Variation du jour des indices (première ligne « Variation Jour » : Composite, BRVM 30, Prestige)
  const vj = L.find(l => /Variation Jour/.test(l));
  if (vj) { const p = [...vj.matchAll(/(-?\d+,\d+)\s*%/g)].map(m => num(m[1])); out.composite = p[0] ?? null; out.brvm30 = p[1] ?? null; }
  // (a) Tableau principal des actions : jusqu'à « TOTAL - MARCHE DES ACTIONS »
  const endA = L.findIndex(l => /TOTAL - MARCHE DES ACTIONS/.test(l));
  const seen = new Set();
  for (let i = 0; i < (endA > 0 ? endA : L.length); i++) {
    const m = L[i].match(/^\s{2,}([A-Z]{3,6})\s{2,}(.+)$/); if (!m || m[1] === 'TOTAL') continue;
    const cells = m[2].trim().split(/\s{2,}/);
    const iPct = cells.findIndex(c => /^-?\d+,\d+ ?%$/.test(c)); if (iPct < 3) continue;
    const name = cells[0], pre = cells.slice(1, iPct), post = cells.slice(iPct + 1);
    const sym = m[1]; if (seen.has(sym)) continue; seen.add(sym);
    // secteur : premier mot de la ligne suivante
    const nx = (L[i + 1] || '').trim().split(/\s+/); const sector = SECTEURS.includes(nx[0]) ? nx[0] : null;
    const fullName = (name + ' ' + (sector ? (L[i + 1] || '').trim().slice(nx[0].length) : '')).replace(/\s+/g, ' ').trim();
    const varPct = num(cells[iPct].replace('%', ''));
    const suspended = pre.includes('SP');
    const prev = num(pre[0]), open = suspended ? null : num(pre[1]), close = suspended ? null : num(pre[2]);
    // après la variation : volume, valeur, cours de référence… (volume et valeur absents si aucun échange)
    let volume = 0, value = 0;
    const p0 = num(post[0]), p1 = num(post[1]);
    if (!suspended && post.length >= 3 && p0 != null && p1 != null && !/%/.test(post[1]) && /%/.test(post[3] || '')) { volume = p0; value = p1; }
    else if (!suspended && post.length >= 2 && p0 != null && p1 != null && !/%/.test(post[1]) && !/%/.test(post[2] || 'x%')) { volume = p0; value = p1; }
    out.actions.push({ symbol: sym, name: fullName, sector, prev, open, close: close ?? prev, var: varPct, volume, value, suspended, raw: L[i].trim().replace(/\s+/g, ' ').slice(0, 160) });
  }
  // (b) Ordres résiduels du marché des actions (meilleure limite en clôture)
  const iBook = L.findIndex((l, k) => /^\s*MARCHE DES ACTIONS\s*$/.test(l) && /Quantit/.test(L[k + 1] || ''));
  if (iBook >= 0) {
    for (let i = iBook + 1; i < L.length; i++) {
      if (/^\s*MARCHE DES (DROITS|OBLIGATIONS)/.test(L[i])) break;
      const m = L[i].match(/^([A-Z]{3,6})\s{2,}(.*)$/); if (!m || !L[i].includes('/')) continue;
      const [left, right] = m[2].split('/');
      const lc = left.trim().split(/\s{2,}/), rc = right.trim().split(/\s{2,}/).filter(Boolean);
      const name = lc[0]; let bq = null, bp = null;
      if (lc.length >= 3) { bq = num(lc[lc.length - 2]); bp = /March/i.test(lc[lc.length - 1]) ? 'M' : numBook(lc[lc.length - 1]); }
      let sp = null, sq = null, ref = null;
      if (rc.length >= 3) { sp = /March/i.test(rc[0]) ? 'M' : numBook(rc[0]); sq = num(rc[1]); ref = num(rc[2]); }
      else if (rc.length === 1) ref = num(rc[0]);
      else if (rc.length === 2) { ref = num(rc[1]); sp = /March/i.test(rc[0]) ? 'M' : numBook(rc[0]); }
      out.carnet[m[1]] = { name, buyQty: bq || 0, buyPx: bp, sellPx: sp, sellQty: sq || 0, ref };
    }
  }
  // (d) Opérations en cours, Avis, Communiqués
  const section = (start, stops) => { const i = L.findIndex(l => new RegExp('^\\s*' + start + '\\s*$').test(l)); if (i < 0) return [];
    const rows = []; let cols = null;
    for (let k = i + 1; k < L.length; k++) { const l = L[k];
      if (stops.some(s => new RegExp('^\\s*' + s + '\\s*$').test(l))) break;
      if (!l.trim() || /^\s+\d{1,3}\s*$/.test(l) || /^\s+\S+day|^\s+(lundi|mardi|mercredi|jeudi|vendredi)\s/.test(l)) continue;
      if (!cols) { cols = []; const re = /\S+(?: \S+)*/g; let mm; while ((mm = re.exec(l))) cols.push(mm.index); continue; }
      const cut = c => cols.map((p, j) => l.slice(j ? p : 0, cols[j + 1] ?? undefined).trim());
      const cells = cut();
      if (cells[0]) rows.push(cells); else if (rows.length) rows[rows.length - 1] = rows[rows.length - 1].map((v, j) => cells[j] ? (v + ' ' + cells[j]).trim() : v);
    }
    return rows; };
  out.operations = section('OPERATIONS EN COURS', ['AVIS']).map(c => ({ emetteur: c[0], objet: c.slice(1).join(' ') }));
  out.avis = section('AVIS', ['COMMUNIQUES']).map(c => ({ emetteur: c[0], n: c[1], nature: c[2], objet: c.slice(3).join(' ') }));
  out.communiques = section('COMMUNIQUES', ['MARCHE DES ACTIONS']).map(c => ({ emetteur: c[0], n: c[1], nature: c[2], objet: c.slice(3).join(' ') }));
  return out;
}

// Rattache un texte (émetteur + objet) à un ou plusieurs symboles d'actions
export function matchSymbols(text, actions) {
  const t = ' ' + norm(text) + ' ', hit = new Set();
  for (const a of actions) {
    if (new RegExp(`\\b${a.symbol}\\b`).test(t)) { hit.add(a.symbol); continue; }
    const w = norm(a.name).split(' ').filter(x => x.length > 1);
    const key = w.slice(0, Math.min(w.length, /^(BANK|SOCIETE|BRIDGE)$/.test(w[0]) ? 4 : 2)).join(' ');
    if (key.length >= 4 && t.includes(' ' + key + ' ')) hit.add(a.symbol);
  }
  return [...hit];
}
