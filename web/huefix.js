// NOT THE GAME (user 2026-11-12, 2/206 Plant B2F, free camera close to the machine: "fix reddish hue on the machinery,
// too red"). Room-gated, never universal: only the rooms and atlas tiles listed in HF_ROOMS.
// What the red is (measured 2026-11-12): the palettes are the game's own (CLUTs 512,482 / 464,482 / 352,481 /
// 496,482 / 320,481 / 480,482 read from the running game's VRAM = models/ROOM_2_206.clut.json word for word), and at
// the game's fixed camera the viewer's machine matches the game's own software frame (mean RGB 8.5/1.1/0.9 vs
// 9.0/1.4/0.9). The cast is 15-bit rounding: the brown ramp's bright entries are about 12:9:4 (r:g:b of 31), its dark
// ones round to 3:1:1 and 3:1:0, so the dark half of the texture is red, not brown. The game's camera sees the machine
// far and dim; a free camera close up shows the red.
// What this does: for each listed tile, every opaque texel keeps its brightness (luma) and takes the hue of the
// tile set's own bright texels (luma >= HF_REF), fully below HF_LO, blended out by HF_HI (bright texels, the
// warning sign and indicator lights untouched). Done IN THE ATLAS, like ceilgrey.js, so every renderer shows it and it
// is redone after each game VRAM write (wraps cgApply, which catalog_view.js and gamevm.js gvmVram call).
// Off (window.HUEFIX = false, then hfApply()): the saved texels go back.
const HF_ROOMS = {
  // the coordinate-2 machine (section STG2_206_3), its tiles are used by nothing else in the room
  ROOM_2_206: {tiles: [37, 38, 39, 40, 41, 42, 43], what: 'machine by the stairs'},
  // 3/37B bed (user 2026-11-13: "fix color compression artifacts on the bed, don't like purple pink hues"). Its 4bpp
  // palettes (CLUT 384,481 / 496,481 / 512,482, models/ROOM_3_37B.clut.json) step grey -> red -> blue-grey: (6,6,6),
  // (6,5,5), (5,4,4), (7,7,6) of 31, so neighbouring texels flip between pink and grey. Tiles 13, 14, 38 are drawn by
  // the bed only (20 / 47 / 4 of the room's triangles, all on the bed). lo/hi 255/256: every texel takes the one hue.
  ROOM_3_37B: {tiles: [13, 14, 38], lo: 255, hi: 256, what: 'bed'},
  // 9/000 Movie Theater 1F checker floor (user 2026-11-14, free camera: "fix blue parts in texture"). Its 4bpp palette
  // (CLUT 464,480, models/ROOM_9_000.clut.json) is a grey ramp (1,1,1)..(12,12,12) of 31 plus two teal entries,
  // 1 = (0,1,1) and 15 = (0,2,2): 9% of the tile's texels, the blue-green blotches on the dark squares. Tile 24 is drawn
  // by the floor only (136 triangles, nothing else). lo/hi 255/256: every texel takes the ramp's grey.
  // (user: "make them less saturated": amt 0.75, a quarter of the teal stays)
  ROOM_9_000: {tiles: [24], lo: 255, hi: 256, amt: 0.75, what: 'checker floor'},
};
const HF_REF = 60, HF_LO = 30, HF_HI = 90;
const HF = {id: null, px: null, saved: new Map()};
const hfLuma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
function hfRestore(px) { for (const [k, q] of HF.saved) { px[k] = q[0]; px[k + 1] = q[1]; px[k + 2] = q[2]; } HF.saved.clear(); }
function hfApply() {
  if (typeof cur === 'undefined' || !cur || !cur.d || !cur.d.atlas) return;
  const tx = cur.srcTex || cur.tex; if (!tx || !tx.image || !tx.image.data) return;
  const px = tx.image.data, id = cur.d.id, A = cur.d.atlas, R = HF_ROOMS[id];
  if (HF.px !== px || HF.id !== id) { HF.id = id; HF.px = px; HF.saved = new Map(); }
  if (!R || window.HUEFIX === false || A.tiles.some(t => t.vram)) {
    if (HF.saved.size) { hfRestore(px); tx.needsUpdate = true; }
    return;
  }
  // the texels a VRAM write replaced are original again: drop their saved copies, they get redone below
  const cols = A.w / 256, each = fn => { for (const t of R.tiles) { const ox = (t % cols) * 256, oy = Math.floor(t / cols) * 256;
    for (let v = 0; v < 256; v++) for (let u = 0; u < 256; u++) fn(((oy + v) * A.w + ox + u) * 4); } };
  // reference hue from the original texels (saved ones read back as their originals)
  let sr = 0, sg = 0, sb = 0, n = 0;
  each(k => { if (!px[k + 3]) return; const q = HF.saved.get(k), r = q ? q[0] : px[k], g = q ? q[1] : px[k + 1], b = q ? q[2] : px[k + 2];
    if (hfLuma(r, g, b) >= HF_REF) { sr += r; sg += g; sb += b; n++; } });
  if (!n) return;
  const LO = R.lo === undefined ? HF_LO : R.lo, HI = R.hi === undefined ? HF_HI : R.hi;   // per room: fully below LO, none from HI
  const AMT = R.amt === undefined ? 1 : R.amt;   // per room: how much of the cast goes (1 = all, 0.75 = a quarter stays)
  const L0 = hfLuma(sr, sg, sb), hr = sr / L0, hg = sg / L0, hb = sb / L0;
  let ch = 0;
  each(k => {
    if (!px[k + 3]) return;
    let q = HF.saved.get(k);
    if (q) { const L = hfLuma(q[0], q[1], q[2]), w = AMT * Math.max(0, Math.min(1, (HI - L) / (HI - LO)));
      const want = [0, 1, 2].map(j => Math.max(0, Math.min(255, Math.round(q[j] + ([hr, hg, hb][j] * L - q[j]) * w))));
      if (px[k] === want[0] && px[k + 1] === want[1] && px[k + 2] === want[2]) return;   // still ours
      HF.saved.delete(k); q = null; }                                                        // rewritten by the game
    const r = px[k], g = px[k + 1], b = px[k + 2], L = hfLuma(r, g, b), w = AMT * Math.max(0, Math.min(1, (HI - L) / (HI - LO)));
    if (w <= 0) return;
    const nr = Math.max(0, Math.min(255, Math.round(r + (hr * L - r) * w))), ng = Math.max(0, Math.min(255, Math.round(g + (hg * L - g) * w))),
          nb = Math.max(0, Math.min(255, Math.round(b + (hb * L - b) * w)));
    if (nr === r && ng === g && nb === b) return;   // black stays black: nothing to save
    HF.saved.set(k, [r, g, b]); px[k] = nr; px[k + 1] = ng; px[k + 2] = nb;
    ch++;
  });
  HF.last = {id, ref: [hr, hg, hb].map(v => +v.toFixed(3)), refTexels: n, changed: ch};
  if (ch) tx.needsUpdate = true;
}
if (typeof cgApply === 'function') { const hfCg = cgApply; cgApply = function () { hfCg.apply(this, arguments); hfApply(); }; }
