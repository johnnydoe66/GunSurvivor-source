// HD traces of the game's own bitmap lettering (NOT THE GAME's drawing; user 2026-11-02 "add HD fonts to the item menu
// too" / "it should be identical font"). Fonts whose glyphs exist only as pixels (no typeface matches them: the EU 8x14
// text font, the item menu's digits and status words; fonts_test/menutext/FONTS_MENU.md) are traced at run time from
// the pixels the page already has (models/font_eu.png, or the sprite's indices the worker sends), so no traced asset is
// shipped. Two tracers (Python originals and their scores in fonts_test/menutext/centre.py, build_ttf.py):
//  gtCentre(b, w, h): 1 px stroke glyphs -> centre polylines. Ink pixels are nodes; 4-neighbours joined, diagonal ones
//   only where neither shared 4-neighbour is ink; the 2 px runs (2x2 ink blocks) thinned first (Zhang-Suen limited to
//   those blocks, so serifs and stroke ends stay); chains between end / junction pixels straightened by Douglas-Peucker
//   0.55 px (a staircase becomes one slanted stroke). Drawn with a round 1 px pen, the game's dark ring a 3 px pen under.
//  gtOutline(b, w, h): filled pixel shapes (2 px strokes) -> straight-edged loops: the pixel boundary with diagonal
//   neighbours joined, every staircase of 1 px steps cut to one line (build_ttf.py sharp_contours / destair).
'use strict';
function gtThin(b, w, h) {
  const W = w + 2, H = h + 2, a = new Uint8Array(W * H), blk = new Uint8Array(W * H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[(y + 1) * W + x + 1] = b[y * w + x] ? 1 : 0;
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const i = y * W + x;
    if (a[i] && a[i + 1] && a[i + W] && a[i + W + 1]) blk[i] = blk[i + 1] = blk[i + W] = blk[i + W + 1] = 1;
  }
  const N = [[-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1]];   // (dy, dx): P2..P9
  for (let ch = true; ch;) {
    ch = false;
    for (const step of [0, 1]) {
      const del = [];
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = y * W + x; if (!a[i] || !blk[i]) continue;
        const P = N.map(([dy, dx]) => a[(y + dy) * W + x + dx]);
        const B = P.reduce((s, v) => s + v, 0); let A = 0;
        for (let k = 0; k < 8; k++) if (!P[k] && P[(k + 1) % 8]) A++;
        const c1 = step === 0 ? P[0] * P[2] * P[4] === 0 : P[0] * P[2] * P[6] === 0;
        const c2 = step === 0 ? P[2] * P[4] * P[6] === 0 : P[0] * P[4] * P[6] === 0;
        if (B >= 2 && B <= 6 && A === 1 && c1 && c2) del.push(i);
      }
      if (del.length) { ch = true; for (const i of del) a[i] = 0; }
    }
  }
  const o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[y * w + x] = a[(y + 1) * W + x + 1];
  return o;
}
function gtDP(P, tol) {
  if (P.length < 3) return P;
  const [ax, ay] = P[0], [bx, by] = P[P.length - 1], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
  let im = 0, dm = -1;
  for (let i = 1; i < P.length - 1; i++) {
    const d = L > 0 ? Math.abs(dx * (P[i][1] - ay) - dy * (P[i][0] - ax)) / L : Math.hypot(P[i][0] - ax, P[i][1] - ay);
    if (d > dm) { dm = d; im = i; }
  }
  if (dm <= tol) return [P[0], P[P.length - 1]];
  return gtDP(P.slice(0, im + 1), tol).slice(0, -1).concat(gtDP(P.slice(im), tol));
}
function gtCentre(b0, w, h, tol = 0.55) {
  const b = gtThin(b0, w, h), N = new Map(), id = (x, y) => y * w + x;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!b[id(x, y)]) continue;
    const n = [], on = (X, Y) => X >= 0 && X < w && Y >= 0 && Y < h && b[id(X, Y)];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (on(x + dx, y + dy)) n.push(id(x + dx, y + dy));
    for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) if (on(x + dx, y + dy) && !on(x + dx, y) && !on(x, y + dy)) n.push(id(x + dx, y + dy));
    N.set(id(x, y), n);
  }
  const seen = new Set(), key = (a, c) => a < c ? a + ',' + c : c + ',' + a, out = [];
  // start at ends / junctions (row-major order as the Python), then whatever is left is a closed ring
  const order = [...N.keys()].sort((p, q) => ((N.get(p).length === 2) - (N.get(q).length === 2)) || (p - q));
  for (const s of order) for (const t of N.get(s)) {
    if (seen.has(key(s, t))) continue;
    const line = [s, t]; seen.add(key(s, t)); let prev = s, cur = t;
    while (N.get(cur).length === 2) {
      const nx = N.get(cur).find(q => q !== prev);
      if (seen.has(key(cur, nx))) break;
      seen.add(key(cur, nx)); line.push(nx); prev = cur; cur = nx;
    }
    out.push(line);
  }
  for (const [p, n] of N) if (!n.length) out.push([p]);
  return out.map(l => gtDP(l.map(p => [p % w, (p / w) | 0]), tol).map(([x, y]) => [x + 0.5, y + 0.5]));
}
function gtDestair(L) {
  const n = L.length; if (n < 5) return L;
  const seg = i => [L[(i + 1) % n][0] - L[(i + n) % n][0], L[(i + 1) % n][1] - L[(i + n) % n][1]];
  const unit = [], turn = [];
  for (let i = 0; i < n; i++) { const s = seg(i); unit.push(Math.abs(s[0]) + Math.abs(s[1]) === 1); }
  for (let i = 0; i < n; i++) { const p = seg(i - 1), q = seg(i); turn.push(p[0] * q[1] - p[1] * q[0] > 0 ? 1 : -1); }
  if (unit.every(Boolean)) return L;
  const drop = new Array(n).fill(false), start = unit.findIndex(u => !u);
  let i = 0;
  while (i < n) {
    const k = (start + 1 + i) % n;
    if (!unit[k]) { i++; continue; }
    let j = i; while (j < n && unit[(start + 1 + j) % n]) j++;
    const run = []; for (let m = i; m < j; m++) run.push((start + 1 + m) % n);
    const vs = run.concat([(run[run.length - 1] + 1) % n]); let s0 = 0;
    for (let m = 1; m <= vs.length; m++) {
      if (m === vs.length || turn[vs[m]] === turn[vs[m - 1]]) {
        if (m - 1 - s0 >= 2) for (const v of vs.slice(s0 + 1, m - 1)) drop[v] = true;
        s0 = m;
      }
    }
    i = j;
  }
  return L.filter((_, q) => !drop[q]);
}
function gtOutline(b0, w, h) {
  const W = w + 2, b = (x, y) => x >= 1 && x <= w && y >= 1 && y <= h && !!b0[(y - 1) * w + x - 1];
  const out = new Map(), K = (x, y) => x + ',' + y, add = (a, c) => { const k = K(...a); if (!out.has(k)) out.set(k, []); out.get(k).push(c); };
  for (let y = 1; y <= h; y++) for (let x = 1; x <= w; x++) {
    if (!b(x, y)) continue;
    if (!b(x, y - 1)) add([x, y], [x + 1, y]);
    if (!b(x + 1, y)) add([x + 1, y], [x + 1, y + 1]);
    if (!b(x, y + 1)) add([x + 1, y + 1], [x, y + 1]);
    if (!b(x - 1, y)) add([x, y + 1], [x, y]);
  }
  const used = new Set(), loops = [], E = (a, c) => K(...a) + '>' + K(...c);
  for (const [k0, ns] of out) for (const n0 of ns) {
    const v0 = k0.split(',').map(Number);
    if (used.has(E(v0, n0))) continue;
    const loop = []; let a = v0, c = n0;
    while (!used.has(E(a, c))) {
      used.add(E(a, c)); loop.push(a);
      const all = out.get(K(...c)) || []; let cand = all.filter(q => !used.has(E(c, q))); if (!cand.length) cand = all;
      if (cand.length > 1) {                            // saddle: turn left, so diagonal ink pixels stay one shape
        const d = [c[0] - a[0], c[1] - a[1]], l = cand.filter(q => d[0] * (q[1] - c[1]) - d[1] * (q[0] - c[0]) < 0);
        if (l.length) cand = l;
      }
      a = c; c = cand[0];
    }
    const L = loop.filter((q, i) => { const p = loop[(i - 1 + loop.length) % loop.length], r = loop[(i + 1) % loop.length];
      return (p[0] - q[0]) * (r[1] - q[1]) !== (p[1] - q[1]) * (r[0] - q[0]); });
    if (L.length > 2) loops.push(gtDestair(L).map(([x, y]) => [x - 1, y - 1]));
  }
  void W; return loops;
}
// draw centre polylines at (x0, y0): pen width w, lone pixels as 1 px squares
function gtStroke(x, P, x0, y0, w, col) {
  x.strokeStyle = x.fillStyle = col; x.lineWidth = w; x.lineCap = 'round'; x.lineJoin = 'round';
  x.beginPath();
  for (const l of P) {
    if (l.length === 1) continue;
    x.moveTo(x0 + l[0][0], y0 + l[0][1]); for (let i = 1; i < l.length; i++) x.lineTo(x0 + l[i][0], y0 + l[i][1]);
  }
  x.stroke();
  for (const l of P) if (l.length === 1) x.fillRect(x0 + l[0][0] - w / 2, y0 + l[0][1] - w / 2, w, w);
}
function gtFill(x, loops, x0, y0, col) {
  x.beginPath();
  for (const L of loops) { x.moveTo(x0 + L[0][0], y0 + L[0][1]); for (let i = 1; i < L.length; i++) x.lineTo(x0 + L[i][0], y0 + L[i][1]); x.closePath(); }
  x.fillStyle = col; x.fill('nonzero');
}
// the EU 8x14 text font's glyphs, traced once from models/font_eu.png (MSG.font, palette 0: ink = red > 162 where
// opaque, as fonts_test/build_ttf.py eu_glyphs); null until the picture has loaded
const GT = {eu: null, euSrc: null, cache: new Map()};
function gtEU(code) {
  const im = typeof MSG !== 'undefined' && MSG.font;
  if (!im || !im.complete || !im.naturalWidth) return null;
  if (GT.euSrc !== im) {
    const c = document.createElement('canvas'); c.width = 144; c.height = 224;
    const x = c.getContext('2d'); x.drawImage(im, 0, 0);
    GT.eu = x.getImageData(0, 0, 144, 224).data; GT.euSrc = im; GT.cache.clear();
  }
  if (GT.cache.has(code)) return GT.cache.get(code);
  const gx = (code % 18) * 8, gy = ((code / 18) | 0) * 14, b = new Uint8Array(8 * 14);
  if (gy + 14 <= 224) for (let y = 0; y < 14; y++) for (let x = 0; x < 8; x++) {
    const i = ((gy + y) * 144 + gx + x) * 4; b[y * 8 + x] = GT.eu[i + 3] > 0 && GT.eu[i] > 162 ? 1 : 0;
  }
  const P = gtCentre(b, 8, 14); GT.cache.set(code, P); return P;
}
// GT_HD_BEGIN
// Hand-drawn HD centrelines of the EU 8x14 menu font, read off the game's glyphs (font_eu.png), pixel-index coords
// (x = column 0..7, y = row 0..13; the renderer adds 0.5 for the pixel centre). Strokes split by '|'; a stroke is points
// "x,y"; a point ending in '!' is a sharp corner, every other inner point is passed through by a centripetal
// Catmull-Rom curve; a trailing 'z' closes the stroke; "Dx,y[,r]" is a round dot. Advance is the game's 8 px cell.
const GT_HD = {
  '!': '3,1 3,7.2|D3,9.5,0.62',
  '"': 'D1.5,1.5,0.82|2,1.6 2,2.9 1.1,4|D4.5,1.5,0.82|5,1.6 5,2.9 4.1,4',
  '&': '6.2,10.2 3.9,6.9 2.2,5.1 1.2,3.6 1.6,2.3 2.8,1.8 3.9,2.6 3.9,4.2 3,5.6 1.7,7.1 1.1,8.6 1.6,9.7 3,10 4.4,9.6 5.4,8.6 6.1,7.4 7,8',
  "'": 'D1.5,1.5,0.82|2,1.6 2,2.9 1.1,4',
  '(': '6,1 5,2.7 4.1,5.5 5,8.3 6,10',
  ')': '1,1 2,2.7 2.9,5.5 2,8.3 1,10',
  '+': '0,5 6,5|3,2 3,8',
  ',': 'D3.5,9.5,0.82|4,9.6 4,10.9 3,12',
  '-': '1,5 5,5',
  '.': 'D1,10,0.62',
  '/': '6,1.1 2,9.9',
  '0': '3.5,1 5.5,2.3 6,4.6 6,6.4 5.5,8.7 3.5,10 1.5,8.7 1,6.4 1,4.6 1.5,2.3 z',
  '1': '2,2.2 3,1! 3,10|2,10 3.6,10',
  '2': '1,2.4 2.4,1 4.6,1 6,2.3 6,3.8 5.1,5.2 1,10! 5.2,10! 6,9',
  '3': '1,2.2 2.4,1 4,1 5,2.3 5,3.8 4,4.9 2,5|3.4,5 4.6,5.2 5.7,6.3 6,7.6 5.6,9 4.1,10 2.4,10 1,9',
  '4': '4,10 4,1! 1,7! 6,7',
  '5': '5,1 2,1! 2,5! 4.3,4.9 5.7,5.8 6,7.5 5.5,9.1 4,10 2.4,10 1,9',
  '6': '5.2,1 3.6,1.4 2.2,2.5 1.2,4.4 1,6.5 1.1,8.3 1.8,9.5 3,10 4.3,10 5.6,9.2 6,7.5 5.6,5.9 4.2,5 2.8,5.2 1.2,6.4',
  '7': '1,2 1,1! 6,1! 6,2.2 4.8,4.2 3.6,6.6 3,8.5 3,10',
  '8': '3.5,1 4.9,1.7 5.4,3 4.9,4.3 3.5,5 2.1,4.3 1.6,3 2.1,1.7 z|3.5,5 5.3,5.8 6,7.5 5.4,9.2 3.5,10 1.6,9.2 1,7.5 1.7,5.8 z',
  '9': '5.8,4.6 4.4,6 3,6 1.6,5.1 1,3.5 1.6,1.9 3.5,1 5.2,1.7 6,3.6 6,6.2 5.7,8.3 4.8,9.5 3.5,10 2,10',
  ':': 'D3.5,2.5,0.82|D3.5,8.5,0.82',
  ';': 'D3.5,2.5,0.82|D3.5,8.5,0.82|4,8.6 4,9.9 3,11',
  '=': '1,5 5,5|1,7 5,7',
  '?': '1,2.8 1.5,1.5 3,1 4.5,1.5 5,2.9 4.5,4.4 3.2,5.8 3,7.2|D3,9.5,0.62',
  'A': '2.2,10 4,1! 5.8,10|3,7 6,7|1,10 3,10|5,10 7,10',
  'B': '2,1 2,10|1,1 3.8,1 5,2 5,3.4 4,4.6 2,5|2,5 4.1,5 5.4,5.9 6,7.5 5.5,9.1 4,10 1,10',
  'C': '6,1 6,3.1|6,2.7 5.1,1.5 3.5,1 2,1.9 1.1,3.8 1,5.5 1.2,7.8 2,9.2 3.5,10 5,9.5 6,8',
  'D': '2,1 2,10|1,1 3.6,1 5.2,1.8 5.9,3.8 6,5.5 5.9,7.2 5.2,9.2 3.6,10 1,10',
  'E': '2,1 2,10|1,1 6,1! 6,2|2,5 5,5|5,4 5,6|1,10 5,10! 6,9',
  'F': '2,1 2,10|1,1 6,1! 6,2|2,5 5,5|5,4 5,6|1,10 3,10',
  'G': '6,1 6,3.1|6,2.7 5.1,1.5 3.5,1 2,1.9 1.1,3.8 1,5.5 1.2,7.8 2,9.2 3.5,10 5,9.5 6,8.2 6,6|4.8,6 7,6',
  'H': '2,1 2,10|5,1 5,10|2,5 5,5|1,1 2,1|4,1 6,1|1,10 2,10|4,10 6,10',
  'I': '4,1 4,10|3,1 5,1|3,10 5,10',
  'J': '3,1 5,1|4,1 4,9 3.6,10.5 2,12',
  'K': '2,1 2,10|1,1 3,1|5,1 6,1|1,10 3,10|5,1 5,3.6 4,5.2 2.2,6.5|3.2,6.3 4.6,7.4 5.4,8.8 6.2,10',
  'L': '2,1 2,10|1,1 3,1|1,10 5,10! 6,9',
  'M': '1,1 1,10|6,1 6,10|0,1 1,1|6,1 7,1|0,10 1.6,10|5,10 7,10|1.2,1.4 3,5.2! 5.8,1.4|3,5.2 3,8',
  'N': '1,1 1,10|5,1 5,10|1.2,1.4 4.8,9.6|0,1 1,1|4,1 6,1|0,10 2,10',
  'O': '3.5,1 5.5,2.3 6,4.6 6,6.4 5.5,8.7 3.5,10 1.5,8.7 1,6.4 1,4.6 1.5,2.3 z',
  'P': '2,1 2,10|1,1 4.5,1 5.7,1.8 6,3 5.7,4.2 4.5,5 2,5|1,10 3,10',
  'Q': '3.5,1 5.5,2.3 6,4.6 6,6.4 5.5,8.7 3.5,10 1.5,8.7 1,6.4 1,4.6 1.5,2.3 z|2,11 3.2,10.3 4.6,10.5 5.4,11 6.2,11',
  'R': '2,1 2,10|1,1 4.5,1 5.7,1.8 6,3 5.7,4.1 4.6,4.9 2,5|4.4,5 4,6.3 4.3,7.5 5,8.6 6,10|1,10 3,10',
  'S': '6,3.1 5.4,1.6 4,1 2.6,1.2 1.4,2.2 1.2,3.6 2.4,4.9 4.3,6 5.6,7 6,8.3 5.4,9.5 3.5,10 2,9.5 1,8',
  'T': '0,1 6,1|3,1 3,10|2,10 4,10',
  'U': '0,1 2,1|4,1 6,1|1,1 1,8 1.6,9.4 3,10 4.4,9.4 5,8 5,1',
  'V': '0,1 2,1|4,1 6,1|1,1 3,9.4! 5,1',
  'W': '0,1 1,1|6,1 7,1|1,1 1,6 2,7.6 2,10|6,1 6,6 5,7.6 5,10|1.2,6.2 2.8,6 4,4',
  'X': '1,1 2.6,1|5,1 7,1|1,10 2.6,10|5,10 7,10|2,1 6,10|6,1 2,10',
  'Y': '0,1 1.6,1|4,1 6,1|1,1 3,4.6! 5,1|3,4.6 3,10|2,10 4,10',
  'Z': '1,2.2 1,1! 6,1! 6,1.8! 1.3,10! 6,10! 6,9',
  'a': '2,5.1 3.8,5 4.7,5.6 5,6.8 5,9.3 5.5,10 6.3,10|5,7.5 3.4,7.1 1.8,7.6 1,8.7 1.5,9.8 2.7,10.1 3.9,9.6 5,8.7',
  'b': '1,2 2,1! 2,10|2,6.6 3.1,5.4 4.2,5 5.4,5.8 6,7.5 5.4,9.2 4.2,10 3.1,9.6 2,8.4',
  'c': '5,6 4.4,5.2 3.4,5 2,5.6 1.1,7 1.1,8.2 2,9.4 3.4,10 4.4,9.8 5,9',
  'd': '4,2 5,1! 5,9.3 5.5,10 6.3,10|5,6.6 3.9,5.4 2.8,5 1.6,5.8 1,7.5 1.6,9.2 2.8,10 3.9,9.6 5,8.4',
  'e': '1,7 6,7! 5.6,5.8 4.4,5 2.8,5 1.6,5.8 1,7.2 1.2,8.6 2.2,9.6 3.5,10 4.6,9.8 5.2,9.2',
  'f': '6.2,1 4.8,1.1 3.7,2 3.1,3.4 3,5 3,10|1,5 5,5|2,10 3.8,10',
  'g': '3,4 3.8,4.6 3.9,5.6 3.4,6.7 2.6,6.5 2,5.6 2.2,4.5 z|3.9,4.6 4.9,4 6,3|3,6.9 2.2,7.8 2.9,8.8 4.4,9.1 5.6,9.7 6.2,10.8 5.4,11.9 3.5,12 1.8,11.8 1.1,11 2,10.1',
  'h': '1,2 2,1! 2,10|2,6.6 3,5.3 4,5 4.8,5.6 5,6.8 5,10|1,10 2,10|4,10 5.6,10',
  'i': 'D4,3,0.62|3,6 4,5! 4,10|3,10 4.6,10',
  'j': 'D4,3,0.62|3,6 4,5! 4,10.8 3.6,11.8 2.8,12.2',
  'k': '1,2 2,1! 2,10|1,10 2,10|4,5 6,5|4.2,5.2 3.6,6.3 2.2,7|3,7 6,10',
  'l': '3,2 4,1! 4,10|3,10 4.6,10',
  'm': '0,6 1,5! 1,10|1,6.3 1.6,5.2 2.4,5 3,5.9 3,10|3,6.3 3.6,5.2 4.4,5 5,5.9 5,10|0,10 5,10',
  'n': '1,6 2,5! 2,10|2,6.2 2.9,5.1 4,5 4.8,5.7 5,7 5,10|1,10 2,10|4,10 5.6,10',
  'o': '3.5,5 5.2,5.7 6,7.5 5.2,9.3 3.5,10 1.8,9.3 1,7.5 1.8,5.7 z',
  'p': '2,5 2,12|1,12 3,12|2,6.6 3.1,5.4 4.2,5 5.4,5.8 6,7.5 5.4,9.2 4.2,10 3.1,9.6 2,8.4',
  'q': '5,5 5,12|4,12 6,12|5,6.6 3.9,5.4 2.8,5 1.6,5.8 1,7.5 1.6,9.2 2.8,10 3.9,9.6 5,8.4',
  'r': '1,6 2,5! 2,10|1,10 2.8,10|2.1,6.8 3,5.5 4,5 5,5.9',
  's': '5,6 4.3,5.1 3,5 1.6,5.4 1.2,6.4 2.2,7.2 3.8,7.6 5.2,8.3 5.3,9.3 4.2,10 2.8,10 1,9',
  't': '3,3 3,9.2 3.5,9.9 4.4,10|2,5 5,5',
  'u': '2,5 2,8.6 2.5,9.7 3.3,10 4.2,9.6 5,8.4|5,5 5,9.3 5.5,10 6.3,10',
  'v': '1,5 2.6,5|5,5 6.6,5|2,5 2.2,6.1 4,10! 5.8,6.1 6,5',
  'w': '0,5 1.6,5|5,5 7,5|1,5 1,7.1 2,8.6 2,10|2,8.6 3,6.2! 4.2,7.9 5,9 5,10|6,5 6,7.1 5,8.6 5,10',
  'x': '1,5 5,9.6|5,5 1,9.6|0,10 2,10|4,10 6,10',
  'y': '1,5 2.6,5|5,5 6.6,5|2,5 2.3,6.3 3.7,8.4|5.7,5.6 5.1,7.1 4.2,8.6 3.3,10.2 3,11.2 2,12.2',
  'z': '1,6 1.6,5! 6,5! 1,10! 5.4,10! 6,9',
  '·': 'D3,5,0.62',
  'À': '4,0 5,1|4,2 4,3.4|3,5 3,7 2,8.2 2,10|5,5 5,6.6 6,7.6 6,10|3,7 6,7|1,10 3,10|5,10 7,10',
  'Â': '3,1 4,0! 5,1|4,2 4,3.4|3,5 3,7 2,8.2 2,10|5,5 5,6.6 6,7.6 6,10|3,7 6,7|1,10 3,10|5,10 7,10',
  'Ä': 'D3,0,0.62|D5,0,0.62|4,2 4,3.4|3,5 3,7 2,8.2 2,10|5,5 5,6.6 6,7.6 6,10|3,7 6,7|1,10 3,10|5,10 7,10',
  'Ç': '6,1 6,3.1|6,2.7 5.1,1.5 3.5,1 2,1.9 1.1,3.8 1,5.5 1.2,7.8 2,9.2 3.5,10 5,9.5 6,8|4,10.4 4.4,11.4 4,12.4 3.4,13',
  'È': '3,0 4,1|2,2 2,10|1,2 6,2! 6,3|2,6 5,6|5,5 5,7|1,10 5,10! 6,9',
  'É': '4,0 3,1|2,2 2,10|1,2 6,2! 6,3|2,6 5,6|5,5 5,7|1,10 5,10! 6,9',
  'Ê': '3,1 4,0! 5,1|2,2 2,10|1,2 6,2! 6,3|2,6 5,6|5,5 5,7|1,10 5,10! 6,9',
  'Î': '2,1 3,0! 4,1|3,3 3,10|2,3 4,3|2,10 4,10',
  'Ï': 'D2,1,0.62|D4,1,0.62|3,3 3,10|2,3 4,3|2,10 4,10',
  'Ô': '3,1 4,0! 5,1|3.5,3 5.4,4 6,5.6 6,7.4 5.4,9.1 3.5,10 1.6,9.1 1,7.4 1,5.6 1.6,4 z',
  'Ö': 'D3,0,0.62|D5,0,0.62|3.5,2 5.4,3.2 6,5 6,7.2 5.4,9 3.5,10 1.6,9 1,7.2 1,5 1.6,3.2 z',
  'Ù': '3,0 4,1|0,3 2,3|4,3 6,3|1,3 1,8.2 1.6,9.4 3,10 4.4,9.4 5,8.2 5,3',
  'Û': '2,1 3,0! 4,1|0,3 2,3|4,3 6,3|1,3 1,8.2 1.6,9.4 3,10 4.4,9.4 5,8.2 5,3',
  'Ü': 'D2,0,0.62|D4,0,0.62|0,2 2,2|4,2 6,2|1,2 1,8.2 1.6,9.4 3,10 4.4,9.4 5,8.2 5,2',
  'ß': '1,10 2,10|2,10 2,2.8 2.7,1.4 4,1 5.3,1.3 6,2.6 5.6,3.8 4.4,4.9 5.4,5.3 6,6.6 6,8.8 5,10|4,8 4,9',
  'à': '3,2 4,3',
  'â': '3,3 4,2! 5,3',
  'ä': 'D3,3,0.62|D5,3,0.62',
  'ç': '4,10.4 4.4,11.4 4,12.4 3.4,13',
  'è': '4,2 5,3',
  'é': '4,2 3,3',
  'ê': '3,3 4,2! 5,3',
  'î': '3,3 4,2! 5,3|4,5 4,10|3,6 4,5!|3,10 4.6,10',
  'ï': 'D3,3,0.62|D5,3,0.62|4,5 4,10|3,6 4,5!|3,10 4.6,10',
  'ô': '3,3 4,2! 5,3',
  'ö': 'D3,3,0.62|D5,3,0.62',
  'ù': '3,2 4,3',
  'û': '3,3 4,2! 5,3',
  'ü': 'D3,3,0.62|D5,3,0.62',
  '–': '1,5 5,5',
  '—': '2,5 7.6,5',
  '―': '0,5 5,5',
  '‘': 'D1.5,1.5,0.82|2,1.6 2,2.9 1.1,4',
  '’': 'D1.5,1.5,0.82|2,1.6 2,2.9 1.1,4',
  '“': 'D1.5,1.5,0.82|1,1.6 1,2.9 2,4|D4.5,1.5,0.82|4,1.6 4,2.9 5,4',
  '”': 'D1.5,1.5,0.82|2,1.6 2,2.9 1.1,4|D4.5,1.5,0.82|5,1.6 5,2.9 4.1,4',
  '…': 'D1,5,0.62|D4,5,0.62|D7,5,0.62',
  '⁉': '1,1 1,7.2|D1,9.5,0.62|3,2.8 3.4,1.5 4.6,1 5.7,1.6 6,3 5.6,4.4 4.4,5.8 4,7.2|D4,9.5,0.62',
  '▾': '1,1! 6,1! 6,9! 1,9! z'
};
// accented lower case = base + mark
for (const [k, b] of [['à', 'a'], ['â', 'a'], ['ä', 'a'], ['ç', 'c'], ['è', 'e'], ['é', 'e'], ['ê', 'e'], ['ô', 'o'], ['ö', 'o'], ['ù', 'u'], ['û', 'u'], ['ü', 'u']])
  GT_HD[k] = GT_HD[b] + '|' + GT_HD[k];
// GT_HD_END

// HD letter shapes for the EU text font (user 2026-11-02: "letters e and a look real bad, I need more readable rounded
// and detailed letters"): the centreline trace above keeps the pixel staircase, so every glyph in GT_HD is drawn from
// hand-placed centreline points read off the game's 8x14 glyph (same cell, same 8 px advance; bowls through the pixel
// centres of the curve, corners only where the bitmap turns square). Centripetal Catmull-Rom between corner points, as
// fonts_test/menutext/hd.py (sheet + 1x check: hd_sheet.py). A character missing from GT_HD falls back to the trace.
const GT_HD_PEN = {ink: 0.8, shade: 2.0};
function gtCR(P, closed) {
  const n = 10, out = [], m = P.length, d = (a, b) => Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), 1e-6) ** 0.5;
  let Q = P;
  if (!closed) {
    if (m === 2) return [P[0], P[1]];
    Q = [[2 * P[0][0] - P[1][0], 2 * P[0][1] - P[1][1]], ...P, [2 * P[m - 1][0] - P[m - 2][0], 2 * P[m - 1][1] - P[m - 2][1]]];
    out.push(P[0]);
  }
  const segs = closed ? m : m - 1;
  for (let i = 0; i < segs; i++) {
    const j = closed ? i : i + 1, g = k => Q[((k % Q.length) + Q.length) % Q.length];
    const p0 = g(j - 1), p1 = g(j), p2 = g(j + 1), p3 = g(j + 2);
    const t0 = 0, t1 = d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
    for (let k = closed && i === 0 ? 0 : 1; k <= n; k++) {
      const t = t1 + (t2 - t1) * k / n, L = (a, b, ta, tb) => [(tb - t) / (tb - ta) * a[0] + (t - ta) / (tb - ta) * b[0], (tb - t) / (tb - ta) * a[1] + (t - ta) / (tb - ta) * b[1]];
      const A1 = L(p0, p1, t0, t1), A2 = L(p1, p2, t1, t2), A3 = L(p2, p3, t2, t3);
      out.push(L(L(A1, A2, t0, t2), L(A2, A3, t1, t3), t1, t2));
    }
  }
  return out;
}
function gtHD(ch) {
  const k = 'hd:' + ch;
  if (GT.cache.has(k)) return GT.cache.get(k);
  const spec = GT_HD[ch]; if (!spec) return null;
  const lines = [], dots = [];
  for (let st of spec.split('|')) {
    st = st.trim();
    if (st[0] === 'D') { const v = st.slice(1).split(',').map(Number); dots.push([v[0] + 0.5, v[1] + 0.5, v.length > 2 ? v[2] : 0.62]); continue; }
    let tok = st.split(/\s+/); const closed = tok[tok.length - 1] === 'z'; if (closed) tok = tok.slice(0, -1);
    let pts = tok.map(t => t.replace('!', '').split(',').map(v => +v + 0.5)), cor = tok.map(t => t.endsWith('!'));
    if (closed && !cor.includes(true)) { lines.push(gtCR(pts, true)); continue; }
    if (closed) { const i = cor.indexOf(true); pts = [...pts.slice(i), ...pts.slice(0, i + 1)]; cor = [...cor.slice(i), ...cor.slice(0, i + 1)]; }
    let out = [], s = 0;
    for (let i = 1; i < pts.length; i++) if (cor[i] || i === pts.length - 1) {
      const piece = gtCR(pts.slice(s, i + 1), false); out = out.length ? out.concat(piece.slice(1)) : piece; s = i;
    }
    lines.push(out);
  }
  const r = {lines, dots}; GT.cache.set(k, r); return r;
}
function gtHDDraw(x, G, x0, y0, w, grow, col) {
  x.strokeStyle = x.fillStyle = col; x.lineWidth = w; x.lineCap = 'round'; x.lineJoin = 'round';
  x.beginPath();
  for (const l of G.lines) { x.moveTo(x0 + l[0][0], y0 + l[0][1]); for (let i = 1; i < l.length; i++) x.lineTo(x0 + l[i][0], y0 + l[i][1]); }
  x.stroke();
  x.beginPath();
  for (const [px, py, r] of G.dots) { x.moveTo(x0 + px + r + grow, y0 + py); x.arc(x0 + px, y0 + py, r + grow, 0, Math.PI * 2); }
  x.fill();
}
// a line of EU text, cell top-left (x0, y0), 8 px pitch: the dark ring under the whole line, then the ink; GT_HD shapes
// (pens GT_HD_PEN) where the character has one, else the centreline trace (3 px / 1 px pens); window.GT_OLD = the trace
// for every character (comparison sheets). False when the font has not loaded or a character has no EU glyph.
function gtTextLine(x, t, x0, y0, ink, sh, maxW) {
  if (typeof MSG_CH === 'undefined') return false;
  const G = [], old = typeof window !== 'undefined' && window.GT_OLD;
  for (const ch of t) {
    const code = ch === '"' ? 25 : MSG_CH[ch];
    if (code === undefined) return false;
    if (code === 0) { G.push(null); continue; }
    const H = !old && gtHD(ch === '"' ? '"' : ch);
    if (H) { G.push(H); continue; }
    const P = gtEU(code); if (!P) return false; G.push(P);
  }
  const sx = maxW && G.length * 8 > maxW ? maxW / (G.length * 8) : 1, pn = GT_HD_PEN;
  x.save(); x.translate(x0, y0); x.scale(sx, 1);
  G.forEach((P, i) => P && (P.lines ? gtHDDraw(x, P, 8 * i, 0, pn.shade, (pn.shade - pn.ink) / 2, sh) : gtStroke(x, P, 8 * i, 0, 3, sh)));
  G.forEach((P, i) => P && (P.lines ? gtHDDraw(x, P, 8 * i, 0, pn.ink, 0, ink) : gtStroke(x, P, 8 * i, 0, 1, ink)));
  x.restore(); return true;
}
// a sprite's pixels sent by the worker ({w, h, px: index per pixel, pal: [[r,g,b] x 16]}), traced and cached by content
function gtSprite(kind, s) {
  const k = kind + ':' + s.w + 'x' + s.h + ':' + s.px.join('');
  if (GT.cache.has(k)) return GT.cache.get(k);
  let r = null;
  if (kind === 'digit') {              // 1 px ink (index 2) inside a 1 px shade (index 1)
    const b = s.px.map(i => i === 2 ? 1 : 0); r = gtCentre(b, s.w, s.h);
  } else if (kind === 'status') {      // 2 px strokes: index 0 the light face, 1 its shaded edge, 2 / 3 the dim rim
    const b = s.px.map(i => i !== 15 && (i & 3) <= 1 ? 1 : 0); r = gtOutline(b, s.w, s.h);
  }
  GT.cache.set(k, r); return r;
}
if (typeof module !== 'undefined') module.exports = {gtCentre, gtOutline, gtThin, gtHD, GT_HD};
