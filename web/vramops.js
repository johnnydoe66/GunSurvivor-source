// The stage modules' VRAM writes on the room atlas, viewer mode (game mode samples the VM's own VRAM: gamevm.js gvmVram).
//   vopClut(x, y, n): TEST.BIN 800934E8, MoveImage of the 16 x 1 rect (x, y + n) onto (x, y): a CLUT row copy, or 64 / 32
//                     texels of a page row (STG12 800F1918 on page 13).
//   vopMove(i):       a stage module's MoveImage (80035E74) of index words onto a texture page (tools/clutcopy.py MOVES).
//   vopRect(...):     MoveImage(rect (sx, sy, w, h) -> (dx, dy)) on the live data.
//   vopScript(rm, e): room script op 0x21 (80088EF4, MoveImage) in entry e (evWake calls it beside the 0x33 writes).
//   vopClear(x, y, w, h): ClearImage (80035C8C) to colour 0 (STG13 800F11BC): the data's rows and tiles as a write of
//                     zeros, and every 4bpp atlas tile whose whole CLUT lies in the rect (meta.atlas.tiles carry page,
//                     cx, cy) made transparent, kept aside for the next room load's restore.
// models/<ROOM>.clut.json (tools/clutcopy.py) holds, for the atlas tiles those writes reach, their 256 x 256 texel
// indices and the post-load VRAM rows they read their CLUTs from, so a write is redone on the data and only the texels
// whose colour changes are rewritten (navWin12Tex's broken glass on the same tiles stays). The colour is gvmVram's:
// c555, STP -> alpha 128, word 0 transparent. A room load (navSetRoom, not keep) restores the loaded VRAM and starts a
// new op list; ops issued before the data or the model are there wait in it (tagged with the room model's id).
let vopIndex = null;                       // models/clutcopy.json {sites, moves, rooms}
const vopCache = {};                       // model id -> clut.json | 'loading' | 'none'
const vop = {id: null, q: []};             // the current room load's ops: [kind, args]
fetch('models/clutcopy.json').then(r => r.ok ? r.json() : null).then(j => { vopIndex = j || {rooms: []}; }).catch(() => { vopIndex = {rooms: []}; });

function vopRgba(w) { return [(w & 31) * 255 / 31 | 0, (w >> 5 & 31) * 255 / 31 | 0, (w >> 10 & 31) * 255 / 31 | 0, w === 0 ? 0 : (w & 0x8000) ? 128 : 255]; }

// The live state for the current texture: rows y -> {x0, w (current words), o (loaded words)}; tiles with their index
// planes (current and loaded). Built once per Texture (a model load makes a new one).
function vopState() {
  const c = typeof cur !== 'undefined' && cur;
  if (!c || c.kind !== 'cat' || !c.d || !c.d.atlas || !c.tex || !c.tex.image || !vopIndex) return null;
  if (c.tex._vop) return c.tex._vop;
  const id = c.d.id;
  if (!(vopIndex.rooms || []).includes(id)) return null;
  const D = vopCache[id];
  if (!D) { vopCache[id] = 'loading'; fetch('models/' + id + '.clut.json').then(r => r.ok ? r.json() : 'none').then(j => { vopCache[id] = j; }).catch(() => { vopCache[id] = 'none'; }); return null; }
  if (typeof D !== 'object') return null;
  const rows = {};
  for (const y in D.rows) { const [x0, w] = D.rows[y]; rows[y] = {x0, w: Uint16Array.from(w), o: Uint16Array.from(w)}; }
  const tiles = D.tiles.map(t => {
    const b = atob(t.idx), idx = new Uint8Array(65536);
    for (let i = 0; i < 65536; i++) idx[i] = b.charCodeAt(i);
    return {k: t.k, page: t.page, bpp: t.bpp, cx: t.cx, cy: t.cy, idx, o: idx.slice()};
  });
  const T0 = c.srcTex || c.tex;   // the mod's packed rooms: write the source layout, it re-packs (roomopt.js)
  const S = {id, rows, tiles, moves: D.moves || [], A: c.d.atlas, px: T0.image.data, tex: T0};
  // the data must reproduce the exported atlas exactly, or a write would repaint texels it never touched
  let bad = 0;
  for (const t of tiles) { const W = vopWords(S, t); if (!W) { bad += 65536; continue; } vopEach(S, t, (o, w) => { const q = vopRgba(w); if (S.px[o] !== q[0] || S.px[o + 1] !== q[1] || S.px[o + 2] !== q[2] || S.px[o + 3] !== q[3]) bad++; }, W); }
  S.mismatch = bad;
  if (bad) console.warn('vramops: ' + id + ' data differs from the atlas in ' + bad + ' texels; writes still apply');
  c.tex._vop = S;
  return S;
}
// A tile's VRAM word per texel (its CLUT row read through its index plane), or null when the row is not in the data.
function vopWords(S, t) {
  const r = S.rows[t.cy]; if (!r) return null;
  const W = new Uint16Array(65536), base = t.cx - r.x0;
  for (let i = 0; i < 65536; i++) { const j = base + t.idx[i]; W[i] = j >= 0 && j < r.w.length ? r.w[j] : 0; }
  return W;
}
function vopEach(S, t, fn, W) {
  const cols = S.A.w / 256, ox = (t.k % cols) * 256, oy = Math.floor(t.k / cols) * 256;
  for (let v = 0; v < 256; v++) for (let u = 0; u < 256; u++) fn(((oy + v) * S.A.w + ox + u) * 4, W[v * 256 + u]);
}
// Rewrite the texels of tile t whose word changed from W0 (taken before the write).
function vopRedraw(S, t, W0) {
  const W1 = vopWords(S, t); if (!W1 || !W0) return 0;
  let n = 0;
  const cols = S.A.w / 256, ox = (t.k % cols) * 256, oy = Math.floor(t.k / cols) * 256;
  for (let i = 0; i < 65536; i++) {
    if (W0[i] === W1[i]) continue;
    const o = ((oy + (i >> 8)) * S.A.w + ox + (i & 255)) * 4, q = vopRgba(W1[i]);
    S.px[o] = q[0]; S.px[o + 1] = q[1]; S.px[o + 2] = q[2]; S.px[o + 3] = q[3]; n++;
  }
  return n;
}
// Run fn (which changes S.rows / tile index planes) and repaint what it changed on the tiles in `ts`.
function vopApply(S, ts, fn) {
  const W0 = ts.map(t => vopWords(S, t));
  fn();
  let n = 0;
  ts.forEach((t, j) => { n += vopRedraw(S, t, W0[j]); });
  if (n) S.tex.needsUpdate = true;
  return n;
}
// The words of rect (x, y, w, h) as the VRAM now holds them: the data rows, else the tiles' index planes (a texel
// row the data has no row for), else null.
function vopRead(S, x, y, w, h) {
  const out = new Uint16Array(w * h);
  for (let v = 0; v < h; v++) {
    const r = S.rows[y + v];
    for (let u = 0; u < w; u++) {
      const j = x + u - (r ? r.x0 : 0);
      if (r && j >= 0 && j < r.w.length) { out[v * w + u] = r.w[j]; continue; }
      const t = S.tiles.find(t => vopOnPage(t, x + u, y + v));
      if (!t) return null;
      out[v * w + u] = vopTexWord(t, x + u, y + v);
    }
  }
  return out;
}
const vopPage = t => [(t.page & 15) * 64, (t.page >> 4) * 256, t.bpp === 0 ? 4 : 2];
function vopOnPage(t, x, y) { const [bx, by, per] = vopPage(t); return x >= bx && x < bx + 256 / per && y >= by && y < by + 256; }
function vopTexWord(t, x, y) {
  const [bx, by, per] = vopPage(t), bits = 16 / per; let w = 0;
  for (let s = 0; s < per; s++) w |= t.idx[(y - by) * 256 + (x - bx) * per + s] << (s * bits);
  return w;
}
// Write words into rect (x, y, w, h): the CLUT rows the data holds and the index planes of every tile whose page
// covers a word (a VRAM word is 4 / 2 texels at 4 / 8 bpp). Returns the tiles to repaint.
function vopWrite(S, x, y, w, h, words) {
  const ts = S.tiles.filter(t => t.bpp <= 1 && (                                     // CLUT readers of a written row
    (t.cy >= y && t.cy < y + h && t.cx < x + w && t.cx + (t.bpp === 0 ? 16 : 256) > x) ||
    (() => { const [bx, by, per] = vopPage(t); return x < bx + 256 / per && x + w > bx && y < by + 256 && y + h > by; })()));
  return {ts, fn: () => {
    for (let v = 0; v < h; v++) {
      const r = S.rows[y + v];
      if (r) for (let u = 0; u < w; u++) { const j = x + u - r.x0; if (j >= 0 && j < r.w.length) r.w[j] = words[v * w + u]; }
    }
    for (const t of ts) {
      const [bx, by, per] = vopPage(t), bits = 16 / per, mask = (1 << bits) - 1;
      for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
        const tv = y + v - by, word = words[v * w + u];
        if (tv < 0 || tv >= 256) continue;
        for (let s = 0; s < per; s++) { const tu = (x + u - bx) * per + s; if (tu >= 0 && tu < 256) t.idx[tv * 256 + tu] = (word >> (s * bits)) & mask; }
      }
    }
  }};
}
const vopWarned = new Set();
function vopDoClut(S, x, y, n) {
  const src = vopRead(S, x, y + n, 16, 1);
  if (!src) {
    const k = S.id + ' ' + x + ',' + y + ',' + n;
    if (!vopWarned.has(k)) { vopWarned.add(k); console.warn('vramops: ' + S.id + ' has no VRAM data for 800934E8(' + x + ', ' + y + ', ' + n + ')'); }
    return 0;
  }
  const W = vopWrite(S, x, y, 16, 1, src);
  return vopApply(S, W.ts, W.fn);
}
function vopDoMove(S, i) {
  const M = S.moves[i]; if (!M) return 0;
  const W = vopWrite(S, M.dst[0], M.dst[1], M.src[2], M.src[3], M.words);
  return vopApply(S, W.ts, W.fn);
}
// MoveImage(rect (sx, sy, w, h) -> (dx, dy)): the GPU reads the whole source before it writes.
function vopDoRect(S, sx, sy, w, h, dx, dy) {
  const src = vopRead(S, sx, sy, w, h);
  if (!src) {
    const k = S.id + ' rect ' + [sx, sy, w, h, dx, dy].join(',');
    if (!vopWarned.has(k)) { vopWarned.add(k); console.warn('vramops: ' + S.id + ' has no VRAM data for MoveImage ' + k); }
    return 0;
  }
  const W = vopWrite(S, dx, dy, w, h, src);
  return vopApply(S, W.ts, W.fn);
}
// Room script op 0x21 (80088EF4) in entry `entry` of room "s/r" and the threads it starts: tools/clutcopy.py
// script_moves, [sx, sy, w, h, dx, dy, conds]; conds are the 0x17/0x18 branches around it, read as evWake reads them.
function vopDoScript(S, key, entry) {
  const D = vopCache[S.id], rows = (((D && D.script) || {})[key] || {})[entry] || [];
  let n = 0;
  const ok = conds => (conds || []).every(([b, f, want]) => typeof evCond === 'function' && evCond(b, f) === !!want);
  for (const row of rows) {
    if (row[0] === 'hook') {   // op 0x1F [n]: the stage module's hook (controls.js navStageHook)
      if (ok(row[2]) && typeof navStageHook === 'function') navStageHook(key, row[1]);
      continue;
    }
    const [sx, sy, w, h, dx, dy, conds] = row;
    if (!ok(conds)) continue;
    n += vopDoRect(S, sx, sy, w, h, dx, dy);
  }
  return n;
}
// ClearImage(rect (x, y, w, h), 0, 0, 0). A tile whose CLUT only partly overlaps the rect, or an 8bpp tile, is left
// alone with a warning (it would need the tile's index plane).
function vopDoClear(S, x, y, w, h) {
  const W = vopWrite(S, x, y, w, h, new Uint16Array(w * h));
  let n = vopApply(S, W.ts, W.fn);
  const T = S.A.tiles || [], cols = S.A.w / 256;
  for (let k = 0; k < T.length; k++) {
    const t = T[k], cw = t.bpp === 0 ? 16 : 256;
    if (t.cy < y || t.cy >= y + h || t.cx + cw <= x || t.cx >= x + w) continue;
    if (t.bpp !== 0 || t.cx < x || t.cx + cw > x + w) {
      const q = S.id + ' clear ' + [x, y, w, h, k].join(',');
      if (!vopWarned.has(q)) { vopWarned.add(q); console.warn('vramops: ' + q + ': tile CLUT only partly cleared, left alone'); }
      continue;
    }
    const ox = (k % cols) * 256, oy = Math.floor(k / cols) * 256;
    S.zsave = S.zsave || new Map();
    if (!S.zsave.has(k)) { const buf = new Uint8Array(256 * 256 * 4); for (let v = 0; v < 256; v++) buf.set(S.px.subarray(((oy + v) * S.A.w + ox) * 4, ((oy + v) * S.A.w + ox + 256) * 4), v * 1024); S.zsave.set(k, buf); }
    for (let v = 0; v < 256; v++) S.px.fill(0, ((oy + v) * S.A.w + ox) * 4, ((oy + v) * S.A.w + ox + 256) * 4);
    n += 65536;
  }
  if (n) S.tex.needsUpdate = true;
  return n;
}
// Back to the loaded VRAM (a room load: the game reloads the room's images).
function vopRestore(S) {
  if (S.zsave) {
    const cols = S.A.w / 256;
    for (const [k, buf] of S.zsave) { const ox = (k % cols) * 256, oy = Math.floor(k / cols) * 256; for (let v = 0; v < 256; v++) S.px.set(buf.subarray(v * 1024, v * 1024 + 1024), ((oy + v) * S.A.w + ox) * 4); }
    S.zsave = null; S.tex.needsUpdate = true;
  }
  return vopApply(S, S.tiles, () => {
    for (const y in S.rows) S.rows[y].w.set(S.rows[y].o);
    for (const t of S.tiles) t.idx.set(t.o);
  });
}

// The baked palette loop (meta.texanim, catalog.py PALETTE_ANIM, stage 2) stands down while the port drives the room:
// a room load for this model happened (navSetRoom) and the game's own VM is not running it.
function vopOwns(id) {
  return !(typeof GVM !== 'undefined' && GVM.on) && vop.id === id && /^ROOM_(2|9|B)_/.test(id) && !!vopIndex && (vopIndex.rooms || []).includes(id);
}
// navSetRoom (not keep): a new room load for the room model `id`.
function vopReset(id) {
  vop.id = id || null; vop.q = []; vop.n = 0;
  const c = typeof cur !== 'undefined' && cur;
  if (c && c.tex && c.tex._vop) { c.tex._vop.done = 0; vopRestore(c.tex._vop); }
}
function vopClut(x, y, n) { if (typeof swcSwap === 'function') n = swcSwap(vop.id, x, y, n); vop.q.push(['c', x, y, n]); vopFlush(); }   // swcSwap: option swColor (swcolor.js, NOT THE GAME)
function vopMove(i) { vop.q.push(['m', i]); vopFlush(); }
function vopRect(sx, sy, w, h, dx, dy) { vop.q.push(['r', sx, sy, w, h, dx, dy]); vopFlush(); }
function vopClear(x, y, w, h) { vop.q.push(['z', x, y, w, h]); vopFlush(); }
function vopScript(rm, entry) { if (rm) { vop.q.push(['s', (rm.stage | 0) + '/' + (rm.room | 0), entry]); vopFlush(); } }
// Apply the queued ops once the room's model and data are in (also called every frame from navStageFrame).
function vopFlush() {
  if (typeof GVM !== 'undefined' && GVM.on) return;
  const S = vopState();
  if (!S || S.id !== vop.id) { if (vop.q.length > 16384) vop.q = vop.q.slice(-8192); return; }   // a room with no data
  S.done = S.done || 0;
  const d0 = S.done;
  if (S.done < vop.q.length && typeof glrHoleBase === 'function') glrHoleBase();   // glassrefl.js: the glass tiles as loaded, before the ops
  while (S.done < vop.q.length) {
    const q = vop.q[S.done++], [k, a, b, c] = q;
    if (k === 'c') vopDoClut(S, a, b, c);
    else if (k === 'r') vopDoRect(S, ...q.slice(1));
    else if (k === 'z') vopDoClear(S, ...q.slice(1));
    else if (k === 's') vopDoScript(S, a, b);
    else vopDoMove(S, a);
  }
  if (vop.q.length > 4096) { vop.q = vop.q.slice(S.done); S.done = 0; }   // a per-frame cycle keeps no history
  if (S.done > d0 && typeof glrHoleClear === 'function') glrHoleClear();   // glassrefl.js: a broken pane's holes clear (NOT THE GAME)
}
