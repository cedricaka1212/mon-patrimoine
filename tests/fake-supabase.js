// Fausse base Supabase en mémoire pour les tests automatiques. Données FICTIVES uniquement.
window.CONFIG = { SUPABASE_URL: 'x', SUPABASE_ANON_KEY: 'y' };
(function () {
  const td = new Date(); const iso = n => { const d = new Date(td); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
  const snaps = []; let v = 1e6; for (let i = 30; i >= 1; i--) { v *= 1.001; snaps.push({ d: iso(i), v, ret: 0.1 }); }
  const D = window.__DB = {
    positions: [
      { id: 'c1', name: 'Compte espèces FGI', symbol: 'CASH', cls: 'liq', qty: 500000, pru: 1, px: 1, cur: 'XOF', account: 'FGI', div: 0 },
      { id: 'p1', name: 'Société test', symbol: 'AAAC', cls: 'act', qty: 100, pru: 1000, cur: 'XOF', account: 'FGI', div: 0 },
      { id: 'p2', name: 'État test 6,00 % 2025-2030', symbol: 'TPXX-TEST', cls: 'obl', qty: 10, pru: 10000, px: 100, cur: 'XOF', account: 'FGI', div: 0 },
      { id: 'e1', name: 'Souscription test', cls: 'eng', qty: 1, pru: 200000, px: 200000, cur: 'XOF', account: 'FGI', div: 0 },
    ],
    alerts: [], flows: [], snapshots: snaps,
    settings: { usd: 600, targets: {} },
    latest_quotes: [{ symbol: 'AAAC', close: 1200, var: 1, cur: 'XOF', market: 'BRVM', d: iso(1), name: 'SOCIETE TEST' }, { symbol: 'BRVMC', close: 300, var: 0, cur: 'PTS', market: 'INDEX', d: iso(1) }],
    quotes: snaps.map((s, i) => ({ d: s.d, close: 300 + i, symbol: 'BRVMC' })),
    dividends: [], transactions: [], publications: [], goals: [], sgi: [],
  };
  let seq = 0;
  function q(t) {
    let rows = null, op = 'select', payload = null; const f = [];
    const apply = () => {
      const all = Array.isArray(D[t]) ? D[t] : null; const match = x => f.every(([k, v]) => String(x[k]) === String(v));
      if (op === 'insert') { const a = (Array.isArray(payload) ? payload : [payload]).map(o => ({ id: 'n' + (++seq), div: 0, ...o })); all.push(...a); return a; }
      if (op === 'update') { const a = all.filter(match); a.forEach(x => Object.assign(x, payload)); return a; }
      if (op === 'delete') { const a = all.filter(match); D[t] = all.filter(x => !match(x)); return a; }
      if (op === 'upsert') { if (!all) { D[t] = { ...D[t], ...payload }; return [D[t]]; } all.push(payload); return [payload]; }
      return all ? all.filter(match) : D[t];
    };
    const p = {
      select() { return p }, order() { return p }, limit() { return p }, gte() { return p }, lte() { return p }, lt() { return p }, in() { return p }, or() { return p }, like() { return p }, is() { return p }, neq() { return p },
      eq(k, v) { f.push([k, v]); return p },
      insert(o) { op = 'insert'; payload = o; return p }, update(o) { op = 'update'; payload = o; return p }, delete() { op = 'delete'; return p }, upsert(o) { op = 'upsert'; payload = o; return p },
      single() { const r = apply(); return Promise.resolve({ data: Array.isArray(r) ? r[0] : r, error: null }) },
      maybeSingle() { return p.single() },
      then(a, b) { return Promise.resolve({ data: apply(), error: null }).then(a, b) },
    };
    return p;
  }
  window.supabase = { createClient() { return { from: q, auth: { onAuthStateChange(cb) { setTimeout(() => cb('SIGNED_IN', { user: { id: 'u' } }), 10) }, signOut() {}, getSession() { return Promise.resolve({ data: { session: { user: { id: 'u' } } } }) } }, rpc() { return Promise.resolve({ data: null, error: null }) }, storage: { from() { return {} } } } } };
})();
