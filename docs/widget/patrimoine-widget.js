// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: orange; icon-glyph: chart-line;
// Widget « Mon patrimoine » pour l'app Scriptable (iPhone).
// Ton code secret est gardé dans le trousseau de l'iPhone (Keychain), jamais dans ce script.
// Paramètre du widget (appui long > Modifier le widget > Parameter) : « discret » pour masquer les montants.

const SITE = 'https://cedricaka1212.github.io/mon-patrimoine/';
const KEY = 'patrimoine_widget_code';
// Palette « Or & Nuit » (comme l'app) : bleu nuit, cartes ardoise, or ; petites touches orange, blanc, vert
const C = { navy: new Color('#111A2B'), navy2: new Color('#0A111E'), sky: new Color('#151F31'), beige: new Color('#151F31'), cream: new Color('#EEF1F6'),
  gold: new Color('#C9A24A'), gold2: new Color('#E3C98F'), ora: new Color('#F28C28'), white: new Color('#FFFDF8'), green: new Color('#3FBF7F'),
  ink: new Color('#EEF1F6'), light: new Color('#EEF1F6'), soft: new Color('#93A0B5'), line: new Color('#26324A'),
  up: new Color('#3FBF7F'), dn: new Color('#F0645A'), upL: new Color('#6FE0A6'), dnL: new Color('#FF9A90') };
async function askCode() {
  const a = new Alert(); a.title = 'Code du widget';
  a.message = "Colle le code affiché dans l'app : Portefeuille > Réglages > Widget iPhone.";
  a.addTextField('code', ''); a.addAction('Enregistrer'); a.addCancelAction('Annuler');
  if (await a.present() === -1) return null;
  const c = a.textFieldValue(0).trim(); if (c.length < 32) return null;
  Keychain.set(KEY, c); return c;
}
async function getConfig() {
  const fm = FileManager.local(), p = fm.joinPath(fm.cacheDirectory(), 'patrimoine-config.json');
  try { const t = await new Request(SITE + 'config.js').loadString();
    const u = t.match(/SUPABASE_URL:\s*'([^']+)'/)[1], k = t.match(/SUPABASE_ANON_KEY:\s*'([^']+)'/)[1];
    fm.writeString(p, JSON.stringify({ u, k })); return { u, k };
  } catch (e) { if (fm.fileExists(p)) return JSON.parse(fm.readString(p)); throw e; }
}
async function load(code) {
  const fm = FileManager.local(), p = fm.joinPath(fm.cacheDirectory(), 'patrimoine-data.json');
  try { const { u, k } = await getConfig();
    const r = new Request(u + '/rest/v1/rpc/widget_data'); r.method = 'POST';
    r.headers = { apikey: k, 'Content-Type': 'application/json' }; r.body = JSON.stringify({ p_token: code });
    const j = await r.loadJSON(); if (j && j.v != null) fm.writeString(p, JSON.stringify(j)); return j && (j.v != null || j.empty) ? j : null;
  } catch (e) { return fm.fileExists(p) ? { ...JSON.parse(fm.readString(p)), stale: true } : null; }
}
const nf = n => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(n);
const short = n => { const a = Math.abs(n); return a >= 1e6 ? (n / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' M' : a >= 1e3 ? nf(n / 1e3) + ' k' : nf(n); };
const pct = x => (x >= 0 ? '+' : '') + x.toLocaleString('fr-FR', { maximumFractionDigits: 2, minimumFractionDigits: 2 }) + ' %';

// Fond bleu nuit avec un halo doré discret
function felt(w, h) {
  const dc = new DrawContext(); dc.size = new Size(w, h); dc.opaque = true; dc.respectScreenScale = true;
  for (let y = 0; y < h; y += 2) { const t = y / h; dc.setFillColor(new Color(t < 0.5 ? '#111B2D' : '#0B1322', 1)); dc.fillRect(new Rect(0, y, w, 2)); }
  for (let k = 12; k >= 1; k--) { const r = k * w * 0.06; dc.setFillColor(new Color('#C9A24A', 0.012)); dc.fillEllipse(new Rect(w - r, -r, 2 * r, 2 * r)); }
  dc.setFillColor(new Color('#C9A24A', 0.55)); dc.fillRect(new Rect(w * 0.15, 0, w * 0.7, 1.2));
  return dc.getImage();
}
function spark(vals, w, h) {
  const dc = new DrawContext(); dc.size = new Size(w, h); dc.opaque = false; dc.respectScreenScale = true;
  vals = (vals || []).map(Number).filter(v => isFinite(v));
  if (vals.length === 1) vals = [vals[0], vals[0]];
  if (vals.length < 2) { dc.setFillColor(new Color('#C9A24A', 0.35)); dc.fillRect(new Rect(4, h - 6, w - 8, 2)); return dc.getImage(); }
  const mn = Math.min(...vals), mx = Math.max(...vals), rg = mx - mn || 1;
  const pts = vals.map((v, i) => new Point(i / (vals.length - 1) * (w - 8) + 4, h - 4 - (v - mn) / rg * (h - 8)));
  const area = new Path(); area.move(new Point(pts[0].x, h)); pts.forEach(p => area.addLine(p)); area.addLine(new Point(pts[pts.length - 1].x, h)); area.closeSubpath();
  dc.addPath(area); dc.setFillColor(new Color('#C9A24A', 0.14)); dc.fillPath();
  const line = new Path(); line.addLines(pts); dc.addPath(line); dc.setStrokeColor(C.gold); dc.setLineWidth(2.4); dc.strokePath();
  const e = pts[pts.length - 1]; dc.setFillColor(C.gold2); dc.fillEllipse(new Rect(e.x - 3.5, e.y - 3.5, 7, 7));
  return dc.getImage();
}
function txt(st, s, size, color, bold) { const t = st.addText(s); t.font = bold ? Font.boldRoundedSystemFont(size) : Font.semiboldRoundedSystemFont(size); t.textColor = color; t.minimumScaleFactor = 0.55; t.lineLimit = 1; return t; }
// « pastille de feutrine » : bloc arrondi coloré
function pill(parent, bg, pad = [5, 10, 5, 10]) { const p = parent.addStack(); p.backgroundColor = bg; p.cornerRadius = 12; p.borderColor = C.line; p.borderWidth = 1; p.setPadding(...pad); p.centerAlignContent(); return p; }

function accessory(d, hide, fam) {
  const w = new ListWidget(); w.url = SITE + '#accueil';
  if (!d || d.v == null) { w.addText('Patrimoine : ouvre Scriptable'); return w; }
  const ch = d.prev ? (d.v - d.prev) / d.prev * 100 : null;
  if (fam === 'accessoryInline') { w.addText((hide ? '•••' : short(d.v) + ' F') + (ch != null ? ' ' + pct(ch) : '')); return w; }
  if (fam === 'accessoryCircular') { const t = w.addText(hide ? '•••' : short(d.v)); t.font = Font.boldRoundedSystemFont(14); t.minimumScaleFactor = 0.5; t.centerAlignText();
    if (ch != null) { const c = w.addText(pct(ch)); c.font = Font.semiboldRoundedSystemFont(9); c.centerAlignText(); } return w; }
  const a = w.addText('Mon patrimoine'); a.font = Font.semiboldRoundedSystemFont(11);
  const b = w.addText(hide ? '•••••' : nf(d.v) + ' F'); b.font = Font.boldRoundedSystemFont(16); b.minimumScaleFactor = 0.6;
  if (ch != null) { const c = w.addText((ch >= 0 ? '▲ ' : '▼ ') + pct(ch) + ' aujourd\'hui'); c.font = Font.semiboldRoundedSystemFont(11); }
  return w;
}
async function build(d, hide) {
  const fam = config.widgetFamily || 'medium', small = fam === 'small', large = /large/i.test(fam);
  const w = new ListWidget(); w.url = SITE + '#accueil';
  const bg = felt(small ? 170 : 360, large ? 380 : 170); if (bg) w.backgroundImage = bg; else w.backgroundColor = C.navy2; w.setPadding(13, 14, 14, 14);
  w.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);
  const head = w.addStack(); head.centerAlignContent();
  const star = head.addText('✦'); star.font = Font.systemFont(10); star.textColor = C.gold; head.addSpacer(4);
  { const t = head.addText('Mon patrimoine'); t.font = new Font('Georgia-Bold', 12.5); t.textColor = C.gold2; } head.addSpacer();
  for (const c of [C.ora, C.white, C.green]) { const b = head.addStack(); b.size = new Size(7, 7); b.cornerRadius = 3.5; b.backgroundColor = c; head.addSpacer(3); }
  if (!d || d.v == null) { w.addSpacer(); txt(w, d && d.empty ? 'Pas encore de données' : 'Ouvre le script dans Scriptable pour saisir ton code', 12, C.light); w.addSpacer(); return w; }
  const H = v => hide ? '•••••' : v;
  const ch = d.prev ? d.v - d.prev : null, chm = d.month ? d.v - d.month : null;
  w.addSpacer(small ? 8 : 4);
  const body = w.addStack(); body.layoutHorizontally();
  const left = body.addStack(); left.layoutVertically();
  txt(left, H(small ? short(d.v) + ' F' : nf(d.v) + ' F'), small ? 24 : 25, C.cream, true);
  left.addSpacer(6);
  if (ch != null) { const p = pill(left, C.sky); p.borderColor = new Color(ch >= 0 ? '#3FBF7F' : '#F0645A', 0.6); p.borderWidth = 1; txt(p, (ch >= 0 ? '▲ ' : '▼ ') + (hide ? pct(ch / d.prev * 100) : (ch >= 0 ? '+' : '−') + short(Math.abs(ch)) + ' F  ' + pct(ch / d.prev * 100)), 11.5, ch >= 0 ? C.up : C.dn, true); }
  if (!small && !large) { left.addSpacer(6); const sp = spark(d.series, 190, 38); if (sp) { const im = left.addImage(sp); im.imageSize = new Size(190, 38); } }
  if (!small) {
    body.addSpacer(10);
    const right = body.addStack(); right.layoutVertically();
    const chip = (lab, val, col) => { const p = pill(right, C.sky, [4, 9, 4, 9]); p.layoutVertically(); txt(p, lab.toUpperCase(), 7.5, C.soft, true); txt(p, val, 11.5, col || C.ink, true); right.addSpacer(4); };
    if (chm != null) chip('Ce mois', pct(chm / d.month * 100), chm >= 0 ? C.up : C.dn);
    if (d.libre != null) chip('Cash libre', H(short(d.libre) + ' F'));
    if (d.idx_var != null) chip('BRVM C', pct(+d.idx_var), d.idx_var >= 0 ? C.up : C.dn);
  }
  if (large) {
    w.addSpacer(10);
    const sp = spark(d.series, 320, 70); if (sp) { const im = w.addImage(sp); im.imageSize = new Size(320, 70); }
    const acc = Object.entries(d.acc || {}).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 5), tot = acc.reduce((a, x) => a + x[1], 0) || 1;
    if (acc.length) { w.addSpacer(10); txt(w, 'Mes comptes', 10.5, C.soft, true); w.addSpacer(4);
      const cols = [C.gold, new Color('#6E8FBF'), C.green, new Color('#E3C98F'), new Color('#9DB8DC')];
      acc.forEach(([n, v], i) => { const r = pill(w, C.sky, [4, 9, 4, 9]); const dot = r.addStack(); dot.size = new Size(8, 8); dot.cornerRadius = 4; dot.backgroundColor = cols[i % cols.length]; r.addSpacer(6);
        txt(r, n, 11, C.cream, true); r.addSpacer(); txt(r, (hide ? '•••' : short(v) + ' F') + '  ' + Math.round(v / tot * 100) + ' %', 11, C.soft, true); w.addSpacer(3); }); }
  }
  w.addSpacer();
  const when = new Date(d.d + 'T12:00:00');
  const ft = w.addStack(); ft.centerAlignContent();
  if (small && d.libre != null) { txt(ft, 'Cash ' + H(short(d.libre) + ' F'), 9.5, C.soft); ft.addSpacer(); }
  txt(ft, (d.stale ? 'Hors ligne · ' : '') + 'au ' + when.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }), 9, C.soft);
  return w;
}

let code = Keychain.contains(KEY) ? Keychain.get(KEY) : null;
if (config.runsInApp && (!code || args.queryParameters.reset)) code = await askCode();
const data = code ? await load(code) : null;
if (config.runsInApp && code && data === null) { const a = new Alert(); a.title = 'Code refusé'; a.message = "Le code n'est pas reconnu. Recrée-le dans l'app puis relance ce script."; a.addAction('Saisir un autre code'); a.addCancelAction('Fermer'); if (await a.present() === 0) { Keychain.remove(KEY); code = await askCode(); } }
const hide = /discret/i.test(args.widgetParameter || '');
const fam0 = config.widgetFamily || '';
const widget = /^accessory/.test(fam0) ? accessory(code ? (data || await load(code)) : null, /discret/i.test(args.widgetParameter || ''), fam0) : await build(code ? (data || await load(code)) : null, hide);
if (config.runsInWidget) Script.setWidget(widget); else await widget.presentMedium();
Script.complete();
