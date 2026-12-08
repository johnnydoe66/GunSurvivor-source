// MS Mincho as a picture font (user 2026-11-02: "simply render it as a picture font, it is a part of the game anyway").
// models/fonts/mincho_atlas.png + .json: the glyphs the HD text can draw (ASCII, the EU font's accented / punctuation
// set, the HD reader's pages), rendered once from MS Mincho by this browser's own rasteriser at 96 px per em
// (fonts_test/menutext/mincho_build.html). Section 0 regular: R = fill, G = the HD reader's rim (stroke 4.2/13.75 em),
// B = its shade (stroke 0.8/13.75 em); section 1: bold fill. Used only when no real MS Mincho is there (a build without
// models/fonts/MSMINCHO.TTF on a Windows without the font); with the font, the canvases keep fillText.
const MINCHO = {st: 0, J: null, L: null, idx: null, cache: new Map(), real: null};
function minchoLoad() {
  if (MINCHO.st) return; MINCHO.st = 1;
  Promise.all([fetch('models/fonts/mincho_atlas.json?v=1794400201').then(r => r.json()),
               fetch('models/fonts/mincho_atlas.png?v=1794400201').then(r => r.blob()).then(b => createImageBitmap(b))]).then(([J, im]) => {
    const W = im.width, H = im.height, c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d', {willReadFrequently: true}); x.drawImage(im, 0, 0); const D = x.getImageData(0, 0, W, H).data;
    const L = {};                                                // one alpha mask canvas per layer
    for (const [n, ch] of [['fill', 0], ['rim', 1], ['shade', 2]]) {
      const o = document.createElement('canvas'); o.width = W; o.height = H; const ox = o.getContext('2d'), M = ox.createImageData(W, H);
      for (let p = 0; p < W * H * 4; p += 4) { M.data[p] = M.data[p + 1] = M.data[p + 2] = 255; M.data[p + 3] = D[p + ch]; }
      ox.putImageData(M, 0, 0); L[n] = o;
    }
    MINCHO.J = J; MINCHO.L = L; MINCHO.idx = new Map([...J.glyphs].map((ch, i) => [ch, i])); MINCHO.st = 2;
  }).catch(() => { MINCHO.st = 3; });
}
// a real MS Mincho (installed, or the folder's TTF loaded by app.js) = its text width differs from both fallbacks;
// app.js sets MINCHO_STANDIN when it gave the name to a stand-in face, which then does not count
function minchoReal() {
  if (MINCHO.real !== null) return MINCHO.real;
  if (typeof MINCHO_STANDIN !== 'undefined' && MINCHO_STANDIN) return (MINCHO.real = false);
  const c = document.createElement('canvas').getContext('2d'), w = f => { c.font = f; return c.measureText('Mincho iii WWW').width; };
  const r = w('20px "MS Mincho",monospace') !== w('20px monospace') || w('20px "MS Mincho",serif') !== w('20px serif');
  if (r || performance.now() > 15000) MINCHO.real = r;           // fonts still loading: ask again on a later frame
  return r;
}
// true = draw MS Mincho text from the atlas (no real font, atlas loaded)
function minchoAtlas() { if (minchoReal()) return false; minchoLoad(); return MINCHO.st === 2; }
// advance in the caller's units: bold 12.5 (the menu) as the font lays it out there (hinted, whole pixels), else linear
function minchoAdv(ch, em, bold) {
  const J = MINCHO.J, i = MINCHO.idx.get(ch); if (i === undefined) return em / 2;
  return bold && em === 12.5 && J.advB125 ? J.advB125[i] : (bold ? J.advB : J.adv)[i] * em / J.em;
}
// one glyph: layer 'fill' | 'rim' | 'shade', pen at (px, py) on the baseline in the context's current units (align
// 'left' | 'center'), em in those units; style = a colour, or a CanvasGradient laid out for a glyph whose baseline is at
// y 0 in device pixels (the HD reader's ink) with o.key naming it; o.sx = horizontal squeeze (fillText's maxWidth)
function minchoGlyph(x, ch, px, py, em, o) {
  const J = MINCHO.J, i = MINCHO.idx.get(ch); if (i === undefined) return;
  const T = x.getTransform(), bold = !!o.bold, sec = bold ? 1 : 0;
  const sc = em * T.d / J.em, sx = (o.sx || 1) * T.a / T.d;        // atlas px -> device px
  const cx = (i % J.cols) * J.cw, cy = (sec * J.rows + (i / J.cols | 0)) * J.ch;
  const a = minchoAdv(ch, em, bold) * T.a * (o.sx || 1), dx = T.a * px + T.c * py + T.e, dy = T.b * px + T.d * py + T.f;
  const x0 = dx - (o.align === 'center' ? a / 2 : 0) - J.pad * sc * sx, y0 = dy - J.base * sc;
  // tinted copy at the target size, cached per glyph / layer / colour / size / quarter-pixel phase
  const fx = Math.floor(x0), fy = Math.floor(y0), qx = Math.round((x0 - fx) * 4) / 4, qy = Math.round((y0 - fy) * 4) / 4;
  const W = Math.ceil(J.cw * sc * sx) + 2, H = Math.ceil(J.ch * sc) + 2;
  const key = ch + '|' + o.layer + '|' + bold + '|' + (o.key || o.style) + '|' + sc.toFixed(4) + '|' + sx.toFixed(4) + '|' + qx + '|' + qy;
  let g = MINCHO.cache.get(key);
  if (!g) {
    if (MINCHO.cache.size > 4000) MINCHO.cache.clear();
    g = document.createElement('canvas'); g.width = W; g.height = H; const t = g.getContext('2d');
    t.imageSmoothingEnabled = true; t.imageSmoothingQuality = 'high';
    t.drawImage(MINCHO.L[o.layer], cx, cy, J.cw, J.ch, qx, qy, J.cw * sc * sx, J.ch * sc);
    t.globalCompositeOperation = 'source-in';
    const by = qy + J.base * sc; t.translate(0, by); t.fillStyle = o.style; t.fillRect(0, -by, W, H);
    MINCHO.cache.set(key, g);
  }
  x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(g, fx, fy); x.restore();
}
// a run of text like fillText(t, px, py, mw) with textAlign left: o = {bold, layer, style, key}; mw squeezes it
function minchoText(x, t, px, py, em, o, mw) {
  let w = 0; for (const ch of t) w += minchoAdv(ch, em, o.bold);
  const sx = mw && w > mw ? mw / w : 1; let pen = px;
  for (const ch of t) { if (ch !== ' ') minchoGlyph(x, ch, pen, py, em, Object.assign({}, o, {sx})); pen += minchoAdv(ch, em, o.bold) * sx; }
}
