// Mod: optimised rooms (BUGS 42; NOT THE GAME, off by default). With "Mod: optimised rooms" checked, loadCat reads a
// room from mods/roomopt/<ROOM>.json/.bin (tools/mod_roomopt.py; mods/roomopt/README.md) in place of models/ when the
// mod has it, and welds its buckets on load. Unchecked, or a room the mod does not have: the original files.
//  * atlas.packed = {S, G, rects: [t, u0, v0, w, h, x, y]}: one S x S power-of-two atlas; rect (x, y) holds tile t's texels
//    (u0, v0, w, h), with G texels of their real surroundings around it. Drawing samples it directly.
//  * everything that writes the atlas by tile (palette animation, vramops, the 12/x windows) keeps writing a
//    source-layout copy (cur.srcTex, the old w x h), and each write re-packs it into the drawn atlas.
//  * the weld: per draw bucket, a corner merges with another only when every field of both corners is equal (position,
//    coordinate, normal, MIMe vertex, tile, texel, rgb, flags) and so is its coincident-copy layer. Exact, no tolerance:
//    a thin or two-sided layer never fuses (the user's condition). Posing still runs per corner (catShowFrame).
//  * upscaled atlas (option under the checkbox; tools/mod_roomopt_up.py): mods/roomopt_up/<model>/<ROOM>.png is the
//    packed atlas's RGB at 4x by an ESRGAN model. Alpha comes from the 1x atlas, each texel's alpha over its 4x4 block, so
//    cut-out (0), STP (128) and opaque (255) stay exact. uvs are fractions of S, so they hold at any scale. A rect the
//    atlas writers change at runtime (palette animation, vramops, 12/x windows) is re-packed nearest x4 (no model).
//    With "smooth cut-out edges" (RO.upEdge) the alpha comes from <ROOM>_a.png instead: the cut-out mask upscaled by the
//    same model, holding only the game's values 0 / 128 / 255 (tools/mod_roomopt_up.py build_alpha).
const RO = {on: false, index: null, up: '', upIndex: {}, upEdge: true};
const RO_UP_MODELS = ['ultrasharp-4x', 'high-fidelity-4x'];
// RO.ready: loadCat waits for it, so the first room of a session does not miss the mod / texture pack (it raced the
// index and came from models/, and Refresh textures then had no packed atlas to draw into, user 2026-11-02)
RO.ready = fetch('mods/roomopt/index.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : null).then(j => { RO.index = j; }).catch(() => {});

function roUpIdx(m) {
  if (!RO.upIndex[m]) RO.upIndex[m] = fetch(`mods/roomopt_up/${m}/index.json`, {cache: 'no-store'}).then(r => r.ok ? r.json() : {}).catch(() => ({}));
  return RO.upIndex[m];
}

// the upscaled atlas for room id (packed P, 1x pixels px1), or null when the option is off or the room has none
async function roUpTex(id, P, px1) {
  const m = RO.up; if (!m) return null;
  const e = (await roUpIdx(m))[id]; if (!e || e.S !== P.S * e.scale) return null;
  const blob = await fetch(`mods/roomopt_up/${m}/${id}.png`).then(r => r.ok ? r.blob() : null).catch(() => null); if (!blob) return null;
  const ablob = RO.upEdge && e.alpha_rects !== undefined
    ? await fetch(`mods/roomopt_up/${m}/${id}_a.png`).then(r => r.ok ? r.blob() : null).catch(() => null) : null;
  const pix = async b => {   // png -> RGBA bytes; both pngs are opaque (RGB / grey), so no premultiply loss
    const bmp = await createImageBitmap(b, {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
    const w = bmp.width, h = bmp.height, cx = new OffscreenCanvas(w, h).getContext('2d', {willReadFrequently: true});
    cx.drawImage(bmp, 0, 0); bmp.close();
    return {w, h, d: new Uint8Array(cx.getImageData(0, 0, w, h).data.buffer)};
  };
  const im = await pix(blob), N = im.w, k = N / P.S, d = im.d; if (im.h !== N || k !== e.scale) return null;
  const al = ablob ? await pix(ablob) : null, edge = !!(al && al.w === N && al.h === N);
  if (edge) { const a = al.d; for (let i = 3; i < d.length; i += 4) d[i] = a[i - 3]; }
  else for (let y = 0; y < N; y++) { const sr = ((y / k) | 0) * P.S; for (let x = 0; x < N; x++) d[(y * N + x) * 4 + 3] = px1[(sr + ((x / k) | 0)) * 4 + 3]; }
  const tx = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
  tx.userData = {roUp: m, k, edge};
  return tx;
}

// HD texture pack (option tpOn, user 2026-11-02; NOT THE GAME): pictures of single texture rectangles in texture_pack/
// (the app serves it from data\texture_pack\), made from GunSurvivor-App/texture_pack_src/ (hd_textures/tools/texpack.py).
// texture_pack/<id>.png, or any name holding the id through texture_pack/index.json {id: file} (make_index.bat).
// A picture keeps the 16-texel border of the export, any scale: k = width / (w + 32). texpack_map.json lists per room
// [file, x, y, w, h, dx, dy, file w, file h] (rect origin in the packed atlas; an alias rect is (dx, dy) inside its
// parent's file). The room's atlas is built at K = the largest k rounded up (at most 4, atlas at most 4096): rects with
// no picture are the 1x atlas nearest xK (or the 4x ESRGAN atlas when that option is on), each picture is drawn over
// its rect with its border (pass 1), then the rects alone (pass 2). Alpha stays the game's per texel (as roUpTex), so
// cut-outs and STP stay exact. Palette-animated rects drop to nearest once the game rewrites them (roSrcTex).
const TPK = {on: false, map: null};   // TPK, not TP: titlepar.js owns the global TP (a second const TP stopped titlepar.js loading)
try { TPK.on = localStorage.getItem('tpOn') === '1'; } catch (e) {}
function tpMap() {
  if (!TPK.map) TPK.map = fetch('texpack_map.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : null).catch(() => null);
  return TPK.map;
}
async function tpTex(id, P, px1, up) {
  if (!TPK.on) return null;
  const M = await tpMap(), L = M && M.rooms[id]; if (!L) return null;
  const G = M.G, idx = await tpIndex();
  const files = [...new Set(L.map(e => e[0]))], bmp = {};
  await Promise.all(files.map(async f => {
    const b = await fetch('texture_pack/' + (idx[f] || f + '.png'), {cache: 'no-store'}).then(r => r.ok ? r.blob() : null).catch(() => null);
    if (b) try { bmp[f] = await createImageBitmap(b, {premultiplyAlpha: 'none', colorSpaceConversion: 'none'}); } catch (e) {}
  }));
  const used = L.filter(e => bmp[e[0]]); if (!used.length) return null;
  let K = up ? up.userData.k : 1;
  for (const e of used) K = Math.max(K, Math.ceil(bmp[e[0]].width / (e[7] + 2 * G) - 0.05));
  K = Math.max(1, Math.min(K, 4, Math.floor(4096 / P.S)));
  const S = P.S, N = S * K;
  let A;   // base RGBA, N x N: alpha decides the result's alpha
  if (up && up.userData.k === K) A = up.image.data;
  else { A = new Uint8Array(N * N * 4); const a32 = new Uint32Array(A.buffer), s32 = new Uint32Array(px1.buffer, px1.byteOffset, S * S);
         for (let y = 0; y < N; y++) { const sr = ((y / K) | 0) * S; for (let x = 0; x < N; x++) a32[y * N + x] = s32[sr + ((x / K) | 0)]; } }
  const cv = new OffscreenCanvas(N, N), cx = cv.getContext('2d', {willReadFrequently: true});
  const op = new Uint8ClampedArray(A); for (let i = 3; i < op.length; i += 4) op[i] = 255;
  cx.putImageData(new ImageData(op, N, N), 0, 0);
  cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = 'high';
  for (const pass of [G, 0]) for (const [f, x, y, w, h, dx, dy, pw, ph] of used) {
    const b = bmp[f], kx = b.width / (pw + 2 * G), ky = b.height / (ph + 2 * G);
    // atlas texel box of this rect with `pass` texels of border, clamped to the atlas
    const x0 = Math.max(0, x - pass), y0 = Math.max(0, y - pass), x1 = Math.min(S, x + w + pass), y1 = Math.min(S, y + h + pass);
    // the same box in file texels: rect origin = (G + dx, G + dy)
    const fx = G + dx + (x0 - x), fy = G + dy + (y0 - y);
    cx.drawImage(b, fx * kx, fy * ky, (x1 - x0) * kx, (y1 - y0) * ky, x0 * K, y0 * K, (x1 - x0) * K, (y1 - y0) * K);
  }
  Object.values(bmp).forEach(b => b.close());
  const d = new Uint8Array(cx.getImageData(0, 0, N, N).data.buffer);
  for (let i = 3; i < d.length; i += 4) d[i] = A[i];
  const tx = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
  tx.userData = {roUp: up ? up.userData.roUp : '', k: K, tp: new Set(used.map(e => e[0])).size};
  console.log('[texture pack]', id, tx.userData.tp, 'pictures, atlas', N + 'x' + N);
  return tx;
}

// "Refresh textures" (user 2026-11-02): re-read texture_pack/ and swap the room's atlas in place, no room reload (the
// actors, the camera and the game state stay). A different atlas scale needs new materials: then the room reloads.
async function tpRefresh() {
  const mo = await tpModelsRefresh(), ms = mo.m ? `; ${mo.m} models, ${mo.n} pictures` : '';
  const rr = await tpRefreshRoom();
  return rr === 'model' ? `${mo.n} pictures in ${mo.m} models` : rr + ms;
}
async function tpRefreshRoom() {
  if (typeof cur === 'undefined' || !cur || cur.kind !== 'cat' || !cur.d || !cur.d.atlas) return 'no room';
  if (!cur.d.atlas.packed) {   // the room came from models/ (pack was off): load it from the optimised rooms
    if (!/^(ROOM|LOC|STG|CUT)_/.test(cur.d.id)) return 'model';
    if (!(RO.on || TPK.on) || roBase(cur.d.id) === 'models/') return 'this room has no optimised atlas';
    await loadCat(cur.d.id); return 'room reloaded with the pack';
  }
  const id = cur.d.id, P = cur.d.atlas.packed, px1 = new Uint8Array(cur.bin, 0, P.S * P.S * 4), t0 = performance.now();
  const up = typeof roUpTex === 'function' ? await roUpTex(id, P, px1) : null;
  let nt = (TPK.on ? await tpTex(id, P, px1, up) : null) || up;
  if (typeof ulTex === 'function') nt = (await ulTex(id, P, px1, nt)) || nt;   // option umbLogo (umblogo.js)
  const old = cur.tex, ow = old.image.width;
  if (cur.d.id !== id) return 'room changed';
  if (nt ? nt.image.width === ow : ow === P.S) {
    if (nt) { old.image.data.set(nt.image.data); nt.dispose(); } else old.image.data.set(px1);
    old.userData = nt ? nt.userData : {}; old.needsUpdate = true;
    return `${nt && nt.userData.tp ? nt.userData.tp : 0} pictures, ${Math.round(performance.now() - t0)} ms`;
  }
  await loadCat(id);
  return 'atlas scale changed: room reloaded';
}
// Models (user 2026-11-02: actors, enemies, weapons, doors, props, sprites): texpack_map.json "models" (hd_textures/tools/
// texpack_models.py) = model id -> rects in the model's own 1x atlas, same entry format as the rooms. A model's texture
// is made at 1x as before; tpModel then swaps its image for the K x one in place (three r128 re-uploads a DataTexture
// of a new size; the uvs are fractions, so nothing else changes) and keeps it for Refresh textures. Alpha = the game's.
const TPM = {list: []};   // {id, A, px (1x RGBA), tex}
function tpModel(id, A, px, tex) {
  if (!tex || !A) return tex;
  TPM.list.push({id, w: A.w, h: A.h, px: new Uint8Array(px), tex});
  if (TPM.list.length > 400) TPM.list.splice(0, TPM.list.length - 400);
  if (TPK.on) tpModelApply(TPM.list[TPM.list.length - 1]).catch(() => {});
  return tex;
}
async function tpModelApply(e) {
  const M = TPK.on ? await tpMap() : null, L = M && M.models && M.models[e.id];
  const one = () => { if (e.tex.image.width !== e.w || e.tex.userData.tp) { e.tex.image = {data: new Uint8Array(e.px), width: e.w, height: e.h}; e.tex.userData = {}; e.tex.needsUpdate = true; } return 0; };
  if (!L) return one();
  const G = M.G, idx = await tpIndex(), files = [...new Set(L.map(x => x[0]))], bmp = {};
  await Promise.all(files.map(async f => {
    const b = await fetch('texture_pack/' + (idx[f] || f + '.png'), {cache: 'no-store'}).then(r => r.ok ? r.blob() : null).catch(() => null);
    if (b) try { bmp[f] = await createImageBitmap(b, {premultiplyAlpha: 'none', colorSpaceConversion: 'none'}); } catch (x) {}
  }));
  const used = L.filter(x => bmp[x[0]]); if (!used.length) return one();
  let K = 1;
  for (const x of used) K = Math.max(K, Math.ceil(bmp[x[0]].width / (x[7] + 2 * G) - 0.05));
  K = Math.max(1, Math.min(K, 8, Math.floor(4096 / Math.max(e.w, e.h))));
  const W = e.w * K, H = e.h * K, A = new Uint8Array(W * H * 4), a32 = new Uint32Array(A.buffer), s32 = new Uint32Array(e.px.buffer, 0, e.w * e.h);
  for (let y = 0; y < H; y++) { const sr = ((y / K) | 0) * e.w; for (let x = 0; x < W; x++) a32[y * W + x] = s32[sr + ((x / K) | 0)]; }
  const cv = new OffscreenCanvas(W, H), cx = cv.getContext('2d', {willReadFrequently: true});
  const op = new Uint8ClampedArray(A); for (let i = 3; i < op.length; i += 4) op[i] = 255;
  cx.putImageData(new ImageData(op, W, H), 0, 0);
  cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = 'high';
  // rects only: a model's rect border is its own tile's edge repeated, never the next tile's texels
  for (const [f, x, y, w, h, dx, dy, pw, ph] of used) {
    const b = bmp[f], kx = b.width / (pw + 2 * G), ky = b.height / (ph + 2 * G);
    cx.drawImage(b, (G + dx) * kx, (G + dy) * ky, w * kx, h * ky, x * K, y * K, w * K, h * K);
  }
  Object.values(bmp).forEach(b => b.close());
  const d = new Uint8Array(cx.getImageData(0, 0, W, H).data.buffer);
  for (let i = 3; i < d.length; i += 4) d[i] = A[i];
  e.tex.image = {data: d, width: W, height: H}; e.tex.userData = {tp: new Set(used.map(x => x[0])).size, k: K}; e.tex.needsUpdate = true;
  return e.tex.userData.tp;
}
let tpIdx = null;
function tpIndex() { return tpIdx || (tpIdx = fetch('texture_pack/index.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : {}).catch(() => ({}))); }
async function tpModelsRefresh() {
  tpIdx = null; TPK.map = null;
  const live = TPM.list.filter(e => e.tex.image); let n = 0, m = 0;
  for (const e of live) { const k = await tpModelApply(e).catch(() => 0); if (k) { n += k; m++; } }
  return {n, m};
}
function roBase(id) { if (typeof RED !== 'undefined' && RED.on && RED.index && RED.index[id]) return 'mods/roomedit/';   // Mod: edited rooms (cat_fbximport.js)
  return (RO.on || TPK.on || (typeof UL !== 'undefined' && UL.on)) && RO.index && RO.index[id] ? 'mods/roomopt/' : 'models/'; }

// texel (tile t, u, v) -> its rect, or null
function roRect(P, t, u, v) {
  if (!P._byTile) { P._byTile = new Map(); for (const r of P.rects) { if (!P._byTile.has(r[0])) P._byTile.set(r[0], []); P._byTile.get(r[0]).push(r); } }
  const L = P._byTile.get(t); if (!L) return null;   // roTri builds the map with t = -1
  for (const r of L) if (u >= r[1] && u < r[1] + r[3] && v >= r[2] && v < r[2] + r[4]) return r;
  return null;
}
// one rect for a whole triangle (2026-11-22, user's game-mode recording: "bad texturing and UV where we had added new
// surfaces"). roUv picks a rect per corner; a corner outside every rect fell to [0, 0], the atlas corner, and the
// triangle smeared across the packed atlas: the 3/0EB desk top's green stripes (corner u -0.39), lamp and pen holder caps,
// 4/000 channel ends, 8/0BF bottles, B/19B ceiling (615 fill triangles in 8 rooms; the game's own faces all sit inside).
// Rect = the one holding all three corners, else the nearest whose gutter does (the gutter is the real surroundings,
// P.G texels each side; mod_roomopt.py adds rects for fill texels further out). null: no rect within reach.
function roTri(P, t, us, vs) {
  if (!P._byTile) roRect(P, -1, 0, 0);
  const L = P._byTile.get(t); if (!L) return null;
  let best = null, bd = Infinity;
  for (const r of L) {
    let d = 0;
    for (let k = 0; k < us.length; k++) { const u = Math.floor(us[k]), v = Math.floor(vs[k]);
      d = Math.max(d, r[1] - u, u - (r[1] + r[3] - 1), r[2] - v, v - (r[2] + r[4] - 1)); }
    if (d < bd) { bd = d; best = r; if (d <= 0) break; }
  }
  return bd <= P.G - 1 ? best : null;
}
function roUv(P, t, u, v) {
  // a point outside every rect: the nearest rect whose gutter holds it (walltop.js / streetfx.js trims and rect ends;
  // the old [0, 0] painted the 7/12A hospital roof trim from the atlas corner)
  const r = roRect(P, t, Math.floor(u), Math.floor(v)) || roTri(P, t, [u], [v]);
  return r ? [(r[5] + u - r[1] + 0.5) / P.S, (r[6] + v - r[2] + 0.5) / P.S] : [0, 0];
}

// copy every rect (with its gutter) between the source layout (W x H, tiles) and the packed atlas
function roCopy(A, src, dst, toPacked) {
  const P = A.packed, cols = A.w / 256, G = P.G, S = P.S;
  for (const r of P.rects) {
    const tx0 = (r[0] % cols) * 256 + r[1], ty0 = Math.floor(r[0] / cols) * 256 + r[2];
    for (let y = -G; y < r[4] + G; y++) {
      const sy = ty0 + y; if (sy < 0 || sy >= A.h) continue;
      const x0 = Math.max(-G, -tx0), x1 = Math.min(r[3] + G, A.w - tx0);   // clamped like the tool (edge rows repeat there)
      const so = (sy * A.w + tx0 + x0) * 4, po = ((r[6] + y) * S + r[5] + x0) * 4, n = (x1 - x0) * 4;
      if (toPacked) dst.set(src.subarray(so, so + n), po); else dst.set(src.subarray(po, po + n), so);
    }
  }
}

// the source-layout stand-in the atlas writers use: same image.data shape as the old atlas; setting needsUpdate packs it
// px1: the 1x packed atlas (the bin's); with an upscaled tx its image is 4x and cannot be read as the packed layout
function roSrcTex(A, tx, px1) {
  const px = new Uint8Array(A.w * A.h * 4);
  roCopy(A, px1 || tx.image.data, px, false);
  const o = {image: {data: px, width: A.w, height: A.h}, userData: {}};
  const k = tx.image.width / A.packed.S;
  if (k === 1) {
    Object.defineProperty(o, 'needsUpdate', {set(v) { if (v) { roCopy(A, px, tx.image.data, true); tx.needsUpdate = true; } }});
    return o;
  }
  // upscaled: only the rects whose source texels changed since the last pack are rewritten, nearest x k
  const P = A.packed, cols = A.w / 256, G = P.G, N = tx.image.width, D = tx.image.data, last = px.slice();
  Object.defineProperty(o, 'needsUpdate', {set(v) {
    if (!v) return;
    let any = false;
    for (const r of P.rects) {
      const tx0 = (r[0] % cols) * 256 + r[1], ty0 = Math.floor(r[0] / cols) * 256 + r[2];
      const x0 = Math.max(-G, -tx0), x1 = Math.min(r[3] + G, A.w - tx0);
      let ch = false;
      for (let y = -G; y < r[4] + G && !ch; y++) {
        const sy = ty0 + y; if (sy < 0 || sy >= A.h) continue;
        for (let i = (sy * A.w + tx0 + x0) * 4, e = (sy * A.w + tx0 + x1) * 4; i < e; i++) if (px[i] !== last[i]) { ch = true; break; }
      }
      if (!ch) continue;
      any = true;
      for (let y = -G; y < r[4] + G; y++) {
        const sy = ty0 + y; if (sy < 0 || sy >= A.h) continue;
        const so = (sy * A.w + tx0) * 4;
        last.set(px.subarray(so + x0 * 4, so + x1 * 4), so + x0 * 4);
        for (let x = x0; x < x1; x++) {
          const s = so + x * 4, X = (r[5] + x) * k, Y = (r[6] + y) * k;
          for (let yy = 0; yy < k; yy++) for (let xx = 0; xx < k; xx++) { const q = ((Y + yy) * N + X + xx) * 4; D[q] = px[s]; D[q + 1] = px[s + 1]; D[q + 2] = px[s + 2]; D[q + 3] = px[s + 3]; }
        }
      }
    }
    if (any) tx.needsUpdate = true;
  }});
  return o;
}

// one bucket -> indexed geometry (attributes picked from the first corner of each key; index = corner -> vertex)
function roWeld(g, cs, lay, apart) {   // apart: face indices whose corners are never shared (glassbreak.js gbWeldApart)
  const n = cs.length, map = new Map(), idx = new Uint32Array(n), keep = [];
  // the drawn uv is in the key too (2026-11-22, user: "the trapdoor in game has bad texturing"): roTri picks the packed
  // rect per triangle, so two triangles sharing a corner can sit in two rects (0/0A4 trap door: a game rect + the uvfix
  // rect mod_roomopt.py adds); one welded corner then carried one rect's uv and the other triangle smeared across the atlas
  const UV = g.attributes.uv ? g.attributes.uv.array : null;
  for (let i = 0; i < n; i++) {
    const k = cs[i].join(',') + '|' + lay[i] + (UV ? '|u' + UV[i * 2] + ',' + UV[i * 2 + 1] : '') + (cs[i].sf ? '|' + cs[i].sf.join(',') : '') + (cs[i].bv ? '|b' + cs[i].bv.join(',') : '') + (cs[i].cb ? '|c' + cs[i].cb.join(',') : '') + (cs[i].wfK > 2 ? '|w' + cs[i].wfK : '') + (apart && apart.has((i / 3) | 0) ? '|f' + ((i / 3) | 0) : '');   // seamfix.js seam data, bevel.js edge data, wallfix.js face kind
    let j = map.get(k);
    if (j === undefined) { j = keep.length; map.set(k, j); keep.push(i); }
    idx[i] = j;
  }
  if (keep.length === n) return {g, before: n, after: n};
  const ng = new THREE.BufferGeometry(), v = keep.length;
  const pick = (arr, w) => { const o = new Float32Array(v * w); keep.forEach((i, j) => { for (let q = 0; q < w; q++) o[j * w + q] = arr[i * w + q]; }); return o; };
  for (const name of Object.keys(g.attributes)) { const a = g.attributes[name]; ng.setAttribute(name, new THREE.BufferAttribute(pick(a.array, a.itemSize), a.itemSize)); }
  ng.setIndex(new THREE.BufferAttribute(idx, 1));
  ng.userData = {col: pick(g.userData.col, 3), pcol: pick(g.userData.pcol, 3), lay: pick(lay, 1), weld: {before: n, after: v}};
  g.dispose();
  return {g: ng, before: n, after: v};
}

// a per-corner array of an indexed geometry (or the array itself when it is not indexed)
function catFlat(g, arr, w) {
  const I = g.index && g.index.array; if (!I) return arr;
  const o = new Float32Array(I.length * w);
  for (let i = 0; i < I.length; i++) for (let q = 0; q < w; q++) o[i * w + q] = arr[I[i] * w + q];
  return o;
}

(function roInit() {
  const go = () => {
    const cb = document.getElementById('roOn'); if (!cb) return;
    cb.checked = RO.on;
    cb.addEventListener('change', () => {
      RO.on = cb.checked;
      if (typeof cur !== 'undefined' && cur && cur.kind === 'cat' && cur.d) loadCat(cur.d.id);
    });
    const ue = document.getElementById('roUpEdge');
    if (ue) { ue.checked = RO.upEdge; ue.addEventListener('change', () => {
      RO.upEdge = ue.checked;
      if (RO.on && RO.up && typeof cur !== 'undefined' && cur && cur.kind === 'cat' && cur.d) loadCat(cur.d.id);
    }); }
    const tp = document.getElementById('tpOn');
    if (tp) { tp.checked = TPK.on; tp.addEventListener('change', () => {   // toggling reloads the room: also how new pictures are picked up
      TPK.on = tp.checked; try { localStorage.setItem('tpOn', TPK.on ? '1' : '0'); } catch (e) {}
      tpModelsRefresh();
      if (typeof cur !== 'undefined' && cur && cur.kind === 'cat' && cur.d) loadCat(cur.d.id);
    }); }
    const tr = document.getElementById('tpRefresh');
    if (tr) tr.addEventListener('click', async e => { e.preventDefault(); const st = document.getElementById('tpStat');
      if (st) st.textContent = '...'; const r = await tpRefresh().catch(x => 'error: ' + x.message); if (st) st.textContent = r; tr.dataset.v = r;
      document.dispatchEvent(new Event('settingsRefresh')); });
    const us = document.getElementById('roUp'); if (!us) return;
    us.value = RO.up;
    us.addEventListener('change', () => {
      RO.up = us.value;
      if (RO.on && typeof cur !== 'undefined' && cur && cur.kind === 'cat' && cur.d) loadCat(cur.d.id);
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
})();
