// NOT THE GAME (option doorSet "remodelled doors", F10 Visual enhancements, default off since 2026-11-24; user 2026-11-24: "replace every
// door with its correspondent 3D counterpart so that each room has the cleaned up doors that were taken from door
// transition animations ... toggle on and off"; "keep original game textures ... rebake them onto the models that have
// different UV"; "restore vertex colors"; "make them visually identical in texture and lighting to door transition
// models"; "the room doors may stay static if necessary").
// Source: the user's "Survivor Door Set.fbx" (DuckStation dumps of the DOOR_xx transition models, retopologised by the
// user, plus their own remodels Object301-304). Built offline (scratchpad doorset/build.py -> mods/doorset/):
//  - each FBX door matched to the DOOR_xx leaf it came from (shape + colour, 4 mirrors), scaled to that leaf's frame-0
//    box (dumps/remodels were 0.96-1.04 of the game size), placed in the leaf's own coordinate so the game's clip moves it;
//  - texture: where the FBX page is the game tile (DuckStation page dump, uv px = u x 255) the FBX uv is kept on the
//    game tile; otherwise (the user's 2048 bake) the uv comes from the game face under it (game texels re-sampled);
//  - vertex colour, normal, flags (lit / semi / abr) from the game face under each corner: same shading as the game.
// mods/doorset/DOOR_xx.json = {id, hide: [coord], corners: [16-element corners as the model's own]}. Two uses:
//  1) door transitions: loadCat (catalog_view.js) drops the faces on the hidden coords and appends these corners, in
//     the viewer and in game mode (gamevm.js gvmDoor loads the same DOOR_xx), so the animation moves them;
//  2) rooms: mods/doorset/rooms.json lists each room transition whose door has a remodel and whose wall plane was
//     found (126 of 138; plane.py: the room's faces covering > 70% of the leaf box at pos + along x facing). The door
//     model's frame 0 (closed) is drawn there, static, rotated by the marker yaw. The game's painted door sits in the
//     wall plane, inside the 80-thick leaves, so no room face is hidden. Off: nothing added (exactly the game).
const DS = {index: null, rooms: null, files: {}, grp: null, room: null, load: 0};
const dsOn = () => { const e = typeof document !== 'undefined' && document.getElementById('doorSet'); return e ? e.checked : false; };   // default off (user 2026-11-24)
const dsReady = typeof window === 'undefined' ? Promise.resolve() : Promise.all([
  fetch('mods/doorset/index.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : {}).catch(() => ({})).then(j => (DS.index = j)),
  fetch('mods/doorset/rooms.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : {}).catch(() => ({})).then(j => (DS.rooms = j))]);
function dsFile(id) {
  if (!DS.files[id]) DS.files[id] = fetch(`mods/doorset/${id}.json`, {cache: 'no-store'}).then(r => r.ok ? r.json() : null).catch(() => null)
    .then(async j => { if (j && j.own) j.ownPx = await dsOwnPx(j.own); return j; });
  return DS.files[id];
}
// Small parts the user textured in their own 2048 atlas (DOOR_1B's handles; user 2026-11-24: "what happened to my handles
// texture", "they can't be worse than original"): build.py crops those texels 1:1 into mods/doorset/<id>_own.png, and
// their corners name tile DS_OWN with uv in that image's pixels. dsPatch appends the image as extra atlas rows of the door
// model (DOOR_xx, the transition model's own atlas), so rooms, door transitions and game mode draw it the same way.
const DS_OWN = -9;
function dsLinear(tx) { tx.magFilter = THREE.LinearFilter; tx.minFilter = THREE.LinearMipmapLinearFilter; tx.generateMipmaps = true; tx.needsUpdate = true; }
async function dsOwnPx(o) {
  try {
    const bm = await createImageBitmap(await (await fetch(`mods/doorset/${o.png}`, {cache: 'no-store'})).blob());
    const cv = document.createElement('canvas'); cv.width = o.w; cv.height = o.h;
    const g = cv.getContext('2d'); g.drawImage(bm, 0, 0);
    return new Uint8Array(g.getImageData(0, 0, o.w, o.h).data.buffer);
  } catch (e) { console.warn('doorSet own texture', o.png, e); return null; }
}
// the remodel for door model id, or null (option off / no remodel)
async function dsGet(id) {
  if (!/^DOOR_/.test(id) || !dsOn()) return null;
  await dsReady; return DS.index && DS.index[id] ? dsFile(id) : null;
}
// faces on the replaced coordinates out, the remodel's in (corners carry no file index: the FBX round trip skips them)
function dsPatch(meta, ds, bin) {
  const hide = new Set(ds.hide), C = meta.corners, out = [];
  for (let i = 0; i < C.length; i += 3) if (!hide.has(C[i][3])) out.push(C[i], C[i + 1], C[i + 2]);
  const A = meta.atlas, t0 = (A.w / 256) * (A.h / 256), own = ds.ownPx && ds.own.w === A.w;
  for (const c of ds.corners) { const q = c.slice(); if (q[8] === DS_OWN) { if (!own) continue; q[8] = t0; } out.push(q); }
  if (own && bin) {   // the atlas grows by the own rows below the game tiles (tile t0 = first own row, v runs on into the next)
    const px = new Uint8Array(A.w * (A.h + ds.own.h) * 4); px.set(new Uint8Array(bin, 0, A.w * A.h * 4)); px.set(ds.ownPx, A.w * A.h * 4);
    meta.atlas = Object.assign({}, A, {h: A.h + ds.own.h}); meta._atlasPx = px;
    // own.linear: the door is drawn entirely from the user's texture, with the FBX's own sampler (linear + mipmaps),
    // as in the user's model (DOOR_1B, user 2026-11-24: "my door model had better UV and textures")
    meta._atlasLinear = !!ds.own.linear;
  }
  meta.corners = out; meta._doorSet = {hidden: C.length / 3 - (out.length - ds.corners.length) / 3, added: ds.corners.length / 3, black: !ds.see};
  if (bin && !ds.see) dsBlack(meta.atlas, meta._atlasPx || new Uint8Array(bin, 0, meta.atlas.w * meta.atlas.h * 4));
}
// PSX see-through texels (CLUT colour 0x0000, alpha 0 in the atlas) drawn black: the game's door transition shows them
// over its black background (user 2026-11-24 on DOOR_78's speckle, "same issue as we had with prison gate", 3/000).
// Not on the doors meant to be seen through (ds.see: wire mesh DOOR_00/01, cell bars DOOR_50/51/7B/7C).
function dsBlack(A, px) {
  let n = 0;
  for (let o = 3; o < px.length; o += 4) if (px[o] === 0) { px[o - 3] = px[o - 2] = px[o - 1] = 0; px[o] = 255; n++; }
  return n;
}
// game mode: a VRAM upload rewrites the door's atlas from the game's VRAM (gamevm.js gvmVram); black again after it
function dsVramApply() {
  const c = typeof cur !== 'undefined' && cur, tx = c && (c.srcTex || c.tex);
  if (!c || !c.d || !c.d._doorSet || !c.d._doorSet.black || !tx || !tx.image) return;
  if (dsBlack(c.d.atlas, tx.image.data)) tx.needsUpdate = true;
}

// ---- static room doors ----
async function dsDoorMesh(nm) {
  const [d, bin, ds] = await Promise.all([fetch(`models/${nm}.json`).then(r => r.json()), fetch(`models/${nm}.bin`).then(r => r.arrayBuffer()), dsFile(nm)]);
  if (ds) dsPatch(d, ds, bin);
  const cl = d.clips && d.clips[0] && d.clips[0].frames ? d.clips[0] : null;
  const W = cl ? new Float32Array(bin, cl.off, cl.n * 12) : null;   // frame 0 = closed
  const mat = k => W ? Array.from(W.subarray(k * 12, k * 12 + 12)) : d.rest[k];
  const C = d.corners.map(c => { const m = mat(c[3]), x = c[0], y = c[1], z = c[2];
    return [m[0] * x + m[1] * y + m[2] * z + m[9], m[3] * x + m[4] * y + m[5] * z + m[10], m[6] * x + m[7] * y + m[8] * z + m[11]].concat(c.slice(3)); });
  return {d, bin, C};
}
// Fit one room door to the room's own painted door (user 2026-11-24: "brightness doesn't match what we have in the level
// ... doors are placed at the wrong scale"). The painted door is its own patch of faces in the wall plane (one tile, e.g.
// LOC_1_036-049 t0: 3000 x 2500 against the leaves' 2000 x 2000). Returns {lat:[l0,l1], y:[y0,y1], col(l,y), k} or null:
//  - size: the remodel's frame-0 box is mapped onto the patch box (lateral along the door's x axis, and height);
//  - light: the room's vertex colour at each remodel corner (barycentric on the patch faces) replaces the transition
//    scene's light, times the corner's own colour over the remodel's mean (keeps its shading detail);
//  - k: mean painted-door texel / mean remodel texel (luminance), so the textures read as bright as the painted one.
const dsLum = (px, o) => 0.299 * px[o] + 0.587 * px[o + 1] + 0.114 * px[o + 2];
function dsFit(e, M, room, rbin) {
  const a = e.yaw * Math.PI / 2048, s = Math.sin(a), c = Math.cos(a);
  const ox = e.pos[0] + e.along * s, oz = e.pos[2] + e.along * c;
  const R = room.rest, RC = room.corners, RA = room.atlas, rcols = RA.w / 256, rpx = new Uint8Array(rbin, 0, RA.w * RA.h * 4);
  // door frame: lateral = model x (x' = c x, z' = -s x), depth = model z (x' = s z, z' = c z)
  const loc = q => { const m = R[q[3]], x = m[0] * q[0] + m[1] * q[1] + m[2] * q[2] + m[9], y = m[3] * q[0] + m[4] * q[1] + m[5] * q[2] + m[10],
    z = m[6] * q[0] + m[7] * q[1] + m[8] * q[2] + m[11], dx = x - ox, dz = z - oz; return [c * dx - s * dz, y - e.pos[1], s * dx + c * dz]; };
  const tri = [];
  for (let i = 0; i < RC.length; i += 3) {
    const P = [loc(RC[i]), loc(RC[i + 1]), loc(RC[i + 2])], Z = P.map(p => p[2]);
    if (Math.max(...Z) - Math.min(...Z) > 8 || Math.abs(Z[0]) > 300) continue;
    if (Math.max(...P.map(p => p[0])) < -3500 || Math.min(...P.map(p => p[0])) > 3500 || Math.min(...P.map(p => p[1])) < -5000) continue;
    tri.push({P, q: [RC[i], RC[i + 1], RC[i + 2]], tile: RC[i][8]});
  }
  const bary = (P, l, y) => { const [A, B, C] = P, d = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]); if (Math.abs(d) < 1e-6) return null;
    const w0 = ((B[1] - C[1]) * (l - C[0]) + (C[0] - B[0]) * (y - C[1])) / d, w1 = ((C[1] - A[1]) * (l - C[0]) + (A[0] - C[0]) * (y - C[1])) / d;
    return [w0, w1, 1 - w0 - w1]; };
  // the face behind the door centre names the painted door's tile
  const mx = M.C.map(q => q[0]), my = M.C.map(q => q[1]), m0 = Math.min(...mx), m1 = Math.max(...mx), h0 = Math.min(...my), h1 = Math.max(...my);
  const hit = tri.find(t => { const w = bary(t.P, 0, (h0 + h1) / 2); return w && w.every(v => v > -1e-3); });
  if (!hit || hit.tile < 0) return null;
  const pt = tri.filter(t => t.tile === hit.tile && Math.abs(t.P[0][2] - hit.P[0][2]) < 30);
  const L = pt.flatMap(t => t.P.map(p => p[0])), Y = pt.flatMap(t => t.P.map(p => p[1]));
  const pl0 = Math.min(...L), pl1 = Math.max(...L), py0 = Math.min(...Y), y1 = Math.max(...Y);
  // e.open = [s0, s1, ytop] (rooms.json): the leaf opening inside the painted patch when the patch also paints the door
  // set's frame and glazed transom (0/000 church door, measured off the painted tile: 6 px post, 32 px transom of 64 x 128)
  const [l0, l1, y0] = e.open || [pl0, pl1, py0];
  const sx = (l1 - l0) / (m1 - m0), sy = (y1 - y0) / (h1 - h0);
  if (!(sx > 0.6 && sx < 2 && sy > 0.6 && sy < 1.8)) return null;   // the tile runs on along the wall: no door patch
  // facing (user 2026-11-24: "attention to the door rotation in the level, I can see some mismatched doors"): the
  // remodel as placed (fl 1) or turned 180 deg (fl -1), each fitted to the patch box; a 32 x 32 grid over the patch
  // compares the remodel's texel seen from the room (nearest face facing the room side, -z) with the painted texel.
  // The facing with the higher correlation wins; the same grid gives the brightness ratio k.
  const A = M.d.atlas, cols = A.w / 256, px = M.d._atlasPx || new Uint8Array(M.bin, 0, A.w * A.h * 4);
  const tex = (P, l, y, q, tl, apx, aw, ac) => { const w = bary(P, l, y); if (!w || w.some(v => v < -1e-4)) return null;
    const u = w[0] * q[0][9] + w[1] * q[1][9] + w[2] * q[2][9], v = w[0] * q[0][10] + w[1] * q[1][10] + w[2] * q[2][10];
    const ow = apx === px && tl >= A.tiles.length, o = (((tl / ac | 0) * 256 + Math.min(ow ? 511 : 255, v | 0)) * aw + (tl % ac) * 256 + Math.min(ow ? 511 : 255, u | 0)) * 4;   /* ow: doorSet's own rows (dsPatch) */ return [w, o, apx[o + 3] ? dsLum(apx, o) : null]; };
  const N = 32, G = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const l = l0 + (l1 - l0) * (i + 0.5) / N, y = y0 + (y1 - y0) * (j + 0.5) / N;
    let pv = null; for (const t of pt) { const r = tex(t.P, l, y, t.q, t.tile, rpx, RA.w, rcols); if (r) { pv = r[2]; break; } }
    G.push([l, y, pv]);
  }
  const fitted = fl => M.C.map(q => [l0 + (fl * q[0] - (fl > 0 ? m0 : -m1)) * sx, y0 + (q[1] - h0) * sy, fl * q[2]]);
  const sample = fl => { const F = fitted(fl), vis = [];
    for (let f = 0; f < F.length; f += 3) { const a1 = F[f], b1 = F[f + 1], c1 = F[f + 2];
      const nz = (b1[0] - a1[0]) * (c1[1] - a1[1]) - (b1[1] - a1[1]) * (c1[0] - a1[0]);
      if (M.C[f][8] >= 0 && Math.abs(nz) > 1e-6) vis.push([[a1, b1, c1], M.C.slice(f, f + 3), (a1[2] + b1[2] + c1[2]) / 3]); }
    vis.sort((p, q) => p[2] - q[2]);   // nearest the room side first
    return G.map(([l, y]) => { for (const [P, q] of vis) { const r = tex(P, l, y, q, q[0][8], px, A.w, cols); if (r) return r[2]; } return null; }); };
  const score = S => { const pr = G.map((g, i) => [g[2], S[i]]).filter(p => p[0] != null && p[1] != null); if (pr.length < 50) return {r: -2, n: pr.length};
    const ma = pr.reduce((s_, p) => s_ + p[0], 0) / pr.length, mb = pr.reduce((s_, p) => s_ + p[1], 0) / pr.length;
    let ab = 0, aa = 0, bb = 0; for (const [p, q] of pr) { ab += (p - ma) * (q - mb); aa += (p - ma) ** 2; bb += (q - mb) ** 2; }
    return {r: ab / Math.sqrt(aa * bb + 1e-9), k: ma / Math.max(mb, 1), n: pr.length}; };
  const s1 = score(sample(1)), s2 = score(sample(-1)), fl = s2.r > s1.r + 0.05 ? -1 : 1, sc = fl > 0 ? s1 : s2;
  const k = sc.k || 1; let cs = 0, cn = 0; for (const q of M.C) { cs += q[11] + q[12] + q[13]; cn += 3; } const cmean = cs / cn;
  const col = (l, y) => { let best = null, bd = 1e9;
    for (const t of pt) { const w = bary(t.P, l, y); if (!w) continue; const d = -Math.min(...w); if (d < bd) { bd = d; best = [t, w]; } if (d <= 0) break; }
    if (!best) return [128, 128, 128]; const [t, w] = best; return [11, 12, 13].map(j => w[0] * t.q[0][j] + w[1] * t.q[1][j] + w[2] * t.q[2][j]); };
  // the door set's frame + transom (user 2026-11-24 on 0/000's church door: "you're missing the top half of this doorset
  // with the frame and windows in it"): neither the FBX nor the transition model has it, the room paints it flat. With
  // the painted frame + glass transom is the patch outside e.open: cut on the grid of the patch's own vertex lines and the
  // opening edges, each cell outside the opening becomes a quad with the patch's uv/light (affine inside one patch face),
  // moved forward to the leaves' front face, plus a return (3 quads) back to the wall: game texels and light, fewest triangles.
  // (An earlier e.frame took the room faces around the patch: plain wall, wrong; the user: "it's not plaster, it's glass".)
  let frame = null;
  if (e.open) {
    const uq = a => [...new Set(a.map(v => Math.round(v)))].sort((p, q) => p - q);
    // e.glass = [[s0, s1, y0, y1], ..] the transom panes (user 2026-11-24 marked them: "it's glass", "supposed to let in
    // some light from outside"): their cells take outside light (e.glassLit, default 1.4 = texel x1.4) instead of the
    // room's vertex shade, so the panes read backlit. Rects measured off the painted tile (px x 19.53 units).
    const GL = e.glass || [], inG = (l, y) => GL.some(g => l > g[0] && l < g[1] && y > g[2] && y < g[3]);
    const LS = uq([...L, l0, l1, ...GL.flatMap(g => [g[0], g[1]])]), YS = uq([...Y, y0, ...GL.flatMap(g => [g[2], g[3]])]), fr = [], wz = hit.P[0][2];
    const at = (t, l, y) => { const w = bary(t.P, l, y), q = []; q[8] = t.tile;
      for (const j of [9, 10, 11, 12, 13]) q[j] = w[0] * t.q[0][j] + w[1] * t.q[1][j] + w[2] * t.q[2][j]; return q; };
    // cells -> rectangles: neighbours with the same patch quad (uv affine across it) and the same glass flag merge, rows first
    const key = t => t.tile + ':' + [0, 1].map(k => [Math.min(...t.P.map(p => p[k])), Math.max(...t.P.map(p => p[k]))].map(Math.round)).join();
    const cell = (i, j) => { const cl = (LS[i] + LS[i + 1]) / 2, cy = (YS[j] + YS[j + 1]) / 2;
      if (cl > l0 && cl < l1 && cy > y0) return null;   // inside the opening: the leaves
      const t = pt.find(t_ => { const w = bary(t_.P, cl, cy); return w && w.every(v => v > -1e-3); });
      return t ? {t, k: key(t) + (inG(cl, cy) ? 'g' : '')} : null; };
    let runs = [];
    for (let j = 0; j + 1 < YS.length; j++) for (let i = 0; i + 1 < LS.length; i++) { const c_ = cell(i, j); if (!c_) continue;
      const r = runs[runs.length - 1];
      if (r && r.j1 === j + 1 && r.i1 === i && r.k === c_.k) r.i1 = i + 1; else runs.push({i0: i, i1: i + 1, j0: j, j1: j + 1, ...c_}); }
    const rect = [];
    for (const r of runs) { const u = rect.find(p => p.i0 === r.i0 && p.i1 === r.i1 && p.j1 === r.j0 && p.k === r.k); if (u) u.j1 = r.j1; else rect.push(r); }
    for (const {i0, i1, j0, j1, t, k: kk} of rect) {
      const a0 = LS[i0], a1 = LS[i1], b0 = YS[j0], b1 = YS[j1], g = kk.endsWith('g');
      // glass (user 2026-11-24: "looks too pixelated and bright, can you smooth the glass"): no texels, the pane's mean
      // painted colour x e.glassLit (default 0.72 = 1.3x the painted pane on screen, measured), brighter at the top, soft falloff down: flat q[8] = -2 (no map)
      let gm = null;
      if (g) { const u0 = at(t, a0, b0), u1 = at(t, a1, b1), s_ = [0, 0, 0]; let n_ = 0;
        for (let v = Math.min(u0[10], u1[10]) | 0; v <= Math.max(u0[10], u1[10]); v++) for (let u = Math.min(u0[9], u1[9]) | 0; u <= Math.max(u0[9], u1[9]); u++) {
          const o = (((t.tile / rcols | 0) * 256 + v) * RA.w + (t.tile % rcols) * 256 + u) * 4; for (let c_ = 0; c_ < 3; c_++) s_[c_] += rpx[o + c_]; n_++; }
        gm = s_.map(x => x / Math.max(n_, 1) * 128 / 255 * (e.glassLit || 0.72)); }
      // e.glassTex (default on; user 2026-11-24: "bring back some original glass texture but blur the color bands, increase
      // color range to make it more highres"): the painted pane texels, upscaled smooth + blurred + contrast-stretched in
      // dsFrameMesh, lit x e.glassTexLit (default 0.5 = 1.3x the painted pane on screen, measured 89 vs 26 at 1.3, for the textured
      // path). glassTex false = the flat mean colour above.
      const tg = e.glassTex !== false, C = [[a0, b0], [a1, b0], [a1, b1], [a0, b1]].map(([l, y]) => { const q = at(t, l, y);
        if (gm) { const f = y === b0 ? 1.1 : 0.88; q[8] = -2; q[14] = t.tile;
          for (let c_ = 0; c_ < 3; c_++) q[11 + c_] = tg ? 128 * (e.glassTexLit || (e.glassSoft ? 0.5 : 0.6)) * (y === b0 ? 1.05 : 0.95) : gm[c_] * f; } return [[l, y, wz], q]; });
      for (const [A_, B_, C_] of [[C[0], C[2], C[1]], [C[0], C[3], C[2]]]) fr.push({P: [A_[0], B_[0], C_[0]], q: [A_[1], B_[1], C_[1]]});
    }
    if (fr.length) frame = {tri: fr, wz, rect: [pl0, pl1, py0]};
  }
  return {frame, lat: [l0, l1], y: [y0, y1], m: [m0, m1, h0, h1], sx, sy, fl, P: fitted(fl), col, k: Math.min(Math.max(k, 0.4), 2.5), cmean,
    tile: hit.tile, faces: pt.length, r: [+s1.r.toFixed(2), +s2.r.toFixed(2)], n: sc.n};
}
// The leaves' front plane: the z (room side = smaller z) holding the most flat area facing the room. Not the nearest
// vertex: handles stand out of the leaves and put the frame in front of them (user 2026-11-24: "bring the doors flush
// to the frame", DOOR_1B with the user's own handles).
function dsFrontZ(P) {
  let z0 = Infinity, z1 = -Infinity; for (const p of P) { z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); }
  const zm = (z0 + z1) / 2, area = new Map();
  for (let f = 0; f + 2 < P.length; f += 3) {
    const [a, b, c] = [P[f], P[f + 1], P[f + 2]], ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, n = Math.hypot(nx, ny, nz), z = (a[2] + b[2] + c[2]) / 3;
    if (!n || Math.abs(nz) < 0.95 * n || z > zm) continue;
    const k = Math.round(z / 2) * 2; area.set(k, (area.get(k) || 0) + n / 2);
  }
  let best = z0, ba = 0; for (const [k, v] of area) if (v > ba) { ba = v; best = k; }
  return best;
}
const DSRT = new WeakMap();   // room bin -> its atlas texture (frame faces)
function dsFrameMesh(fit, e, room, rbin, X, ots) {
  const RA = room.atlas, rcols = RA.w / 256, F = fit.frame, zf = dsFrontZ(fit.P), wz = F.wz;
  let tx = DSRT.get(rbin);
  if (!tx) { tx = new THREE.DataTexture(new Uint8Array(rbin, 0, RA.w * RA.h * 4), RA.w, RA.h, THREE.RGBAFormat);
    tx.magFilter = tx.minFilter = THREE.NearestFilter; tx.flipY = false; tx.needsUpdate = true; DSRT.set(rbin, tx); }
  const V = [], VG = [];   // [l, y, z, q]: q = a room corner (uv, tile, colour); VG = flat glass (q[8] -2), no map
  for (const t of F.tri) for (let j = 0; j < 3; j++) (t.q[0][8] === -2 ? VG : V).push([t.P[j][0], t.P[j][1], zf, t.q[j]]);
  // return to the wall along the outer edge: each side's quad takes the texel column/row of the nearest frame corner
  const [f0, f1, ft] = F.rect, cs = F.tri.filter(t => t.q[0][8] !== -2).flatMap(t => t.P.map((p, j) => [p[0], p[1], t.q[j]]));
  const near = (l, y) => cs.reduce((b, p) => Math.hypot(p[0] - l, p[1] - y) < Math.hypot(b[0] - l, b[1] - y) ? p : b)[2];
  const quad = (A, B) => { const qa = near(A[0], A[1]), qb = near(B[0], B[1]);   // A, B on the outer edge (front), to the wall
    const a1 = [A[0], A[1], zf, qa], b1 = [B[0], B[1], zf, qb], a2 = [A[0], A[1], wz, qa], b2 = [B[0], B[1], wz, qb];
    V.push(a1, a2, b1, b1, a2, b2); };
  quad([f0, 0], [f0, ft]); quad([f0, ft], [f1, ft]); quad([f1, ft], [f1, 0]);
  const mesh = (V, map, ck, uvf) => { const n = V.length, P = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3), otb = new Float32Array(n);
    V.forEach(([l, y, z, q], i) => {
      P[i * 3] = X.c * l + X.s * z + X.ox; P[i * 3 + 1] = y + X.oy; P[i * 3 + 2] = -X.s * l + X.c * z + X.oz;
      if (uvf) { const w = uvf(q); uv[i * 2] = w[0]; uv[i * 2 + 1] = w[1]; }
      else if (q[8] >= 0) { uv[i * 2] = ((q[8] % rcols) * 256 + q[9] + 0.5) / RA.w; uv[i * 2 + 1] = (Math.floor(q[8] / rcols) * 256 + q[10] + 0.5) / RA.h; }
      for (let k = 0; k < 3; k++) col[i * 3 + k] = q[11 + k] / 128;
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('otb', new THREE.BufferAttribute(otb, 1));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({map, vertexColors: true, side: THREE.FrontSide, alphaTest: map ? 0.01 : 0,
      onBeforeCompile: ots, customProgramCacheKey: () => ck}));
    m.frustumCulled = false; m.raycast = () => {}; return m; };
  const m = mesh(V, tx, 'dsfr'); m.userData.frameTris = (V.length + VG.length) / 3;
  if (VG.length && e.glassTex !== false) {   // hi-res glass: crop the pane texels (+2 px margin), x16 smooth upscale, blur, stretch
    const qs = VG.map(v => v[3]), tl = qs[0][14], SC = 16;
    const u0 = Math.floor(Math.min(...qs.map(q => q[9]))) - 2, u1 = Math.ceil(Math.max(...qs.map(q => q[9]))) + 3;
    const v0 = Math.floor(Math.min(...qs.map(q => q[10]))) - 2, v1 = Math.ceil(Math.max(...qs.map(q => q[10]))) + 3;
    const w = u1 - u0, h = v1 - v0, rpx = new Uint8Array(rbin, 0, RA.w * RA.h * 4);
    const src = document.createElement('canvas'); src.width = w; src.height = h; const sx = src.getContext('2d'), id = sx.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = Math.min(255, Math.max(0, u0 + x)), v = Math.min(255, Math.max(0, v0 + y)), o = (((tl / rcols | 0) * 256 + v) * RA.w + (tl % rcols) * 256 + u) * 4;
      for (let c_ = 0; c_ < 3; c_++) id.data[(y * w + x) * 4 + c_] = rpx[o + c_]; id.data[(y * w + x) * 4 + 3] = 255; }
    // default = crisp moonlight (user 2026-11-24: "not the result I expected, bring back the full glass texture, crisp, but
    // make pinkish/purpleish hues more moonlight, less saturated"): the painted texels 1:1 (nearest), each graded to its
    // luminance x a cool moon tint, keeping e.glassSat (default 0.25) of the original colour. e.glassSoft = the blurred x16 version.
    if (!e.glassSoft) {
      const T = e.glassTint || [0.86, 0.96, 1.18], S = e.glassSat ?? 0.25, d = id.data;
      for (let i = 0; i < d.length; i += 4) { const L = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        for (let c_ = 0; c_ < 3; c_++) d[i + c_] = Math.max(0, Math.min(255, L * T[c_] * (1 - S) + d[i + c_] * S)); }
      sx.putImageData(id, 0, 0);
      const gt = new THREE.CanvasTexture(src); gt.flipY = false; gt.magFilter = gt.minFilter = THREE.NearestFilter; gt.generateMipmaps = false;
      gt.colorSpace = tx.colorSpace; gt.needsUpdate = true;
      m.add(mesh(VG, gt, 'dsgm', q => [(q[9] - u0 + 0.5) / w, (q[10] - v0 + 0.5) / h]));
      return m;
    }
    sx.putImageData(id, 0, 0);
    const big = document.createElement('canvas'); big.width = w * SC; big.height = h * SC; const bx = big.getContext('2d');
    bx.imageSmoothingEnabled = true; bx.imageSmoothingQuality = 'high'; bx.drawImage(src, 0, 0, w * SC, h * SC);
    const out = document.createElement('canvas'); out.width = w * SC; out.height = h * SC; const ox_ = out.getContext('2d');
    ox_.filter = `blur(${(e.glassBlur || 0.7) * SC}px)`; ox_.drawImage(big, 0, 0); ox_.filter = 'none';
    const im = ox_.getImageData(0, 0, out.width, out.height), d = im.data, mu = [0, 0, 0], K = e.glassContrast || 1.8;
    for (let i = 0; i < d.length; i += 4) for (let c_ = 0; c_ < 3; c_++) mu[c_] += d[i + c_];
    for (let c_ = 0; c_ < 3; c_++) mu[c_] /= d.length / 4;
    for (let i = 0; i < d.length; i += 4) for (let c_ = 0; c_ < 3; c_++) d[i + c_] = Math.max(0, Math.min(255, mu[c_] + (d[i + c_] - mu[c_]) * K));
    ox_.putImageData(im, 0, 0);
    const gt = new THREE.CanvasTexture(out); gt.flipY = false; gt.magFilter = THREE.LinearFilter; gt.minFilter = THREE.LinearMipmapLinearFilter;
    gt.generateMipmaps = true; gt.colorSpace = tx.colorSpace; gt.needsUpdate = true;
    m.add(mesh(VG, gt, 'dsgt', q => [(q[9] - u0 + 0.5) / w, (q[10] - v0 + 0.5) / h]));
  } else if (VG.length) m.add(mesh(VG, null, 'dsgl'));
  return m;
}
function dsBuild(list, models, room, rbin) {
  const grp = new THREE.Group(); grp.name = 'doorSet';
  const ots = typeof otShader === 'function' ? otShader(true) : undefined;
  for (const e of list) {
    const M = models[e.door]; if (!M) continue;
    const {d, bin, C} = M, A = d.atlas, cols = A.w / 256;
    if (!M.tx) { M.tx = new THREE.DataTexture(d._atlasPx || new Uint8Array(bin, 0, A.w * A.h * 4), A.w, A.h, THREE.RGBAFormat);
      M.tx.magFilter = THREE.NearestFilter; M.tx.minFilter = THREE.NearestFilter; M.tx.flipY = false; M.tx.needsUpdate = true;
      if (d._atlasLinear) dsLinear(M.tx); }
    const a = e.yaw * Math.PI / 2048, s = Math.sin(a), c = Math.cos(a);
    const ox = e.pos[0] + e.along * s, oy = e.pos[1], oz = e.pos[2] + e.along * c;   // Ry(yaw): model +z = the marker's facing
    let fit = null; try { fit = room && rbin ? dsFit(e, M, room, rbin) : null; } catch (x) { console.warn('doorSet fit', x); }
    e._fit = fit && {sx: +fit.sx.toFixed(3), sy: +fit.sy.toFixed(3), fl: fit.fl, k: +fit.k.toFixed(2), r: fit.r, n: fit.n, tile: fit.tile};
    const geo = fs => {
      const n = fs.length * 3, P = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3), otb = new Float32Array(n);
      fs.forEach((f, t) => { for (let j = 0; j < 3; j++) {
        const q = C[f * 3 + j], i = t * 3 + j;
        if (fit) {   // fitted to the room's painted door: size, facing and the room's own light
          const [l, y, z] = fit.P[f * 3 + j], rc = fit.col(l, y);
          P[i * 3] = c * l + s * z + ox; P[i * 3 + 1] = y + oy; P[i * 3 + 2] = -s * l + c * z + oz;
          for (let k = 0; k < 3; k++) col[i * 3 + k] = Math.min(2, rc[k] / 128 * (q[11 + k] / fit.cmean) * fit.k * (e.kc || 1));   // kc: on-screen calibration, rooms.json
        } else {
          P[i * 3] = c * q[0] + s * q[2] + ox; P[i * 3 + 1] = q[1] + oy; P[i * 3 + 2] = -s * q[0] + c * q[2] + oz;
          col[i * 3] = q[11] / 128; col[i * 3 + 1] = q[12] / 128; col[i * 3 + 2] = q[13] / 128;
        }
        if (q[8] >= 0) { uv[i * 2] = ((q[8] % cols) * 256 + q[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(q[8] / cols) * 256 + q[10] + 0.5) / A.h; }
      } });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('otb', new THREE.BufferAttribute(otb, 1));
      return g;
    };
    const nf = C.length / 3, op = [], semi = [];
    for (let f = 0; f < nf; f++) (C[f * 3][14] & 4 ? semi : op).push(f);
    const mk = (fs, extra, key) => { const m = new THREE.Mesh(geo(fs), new THREE.MeshBasicMaterial(Object.assign({map: M.tx, vertexColors: true,
      side: THREE.FrontSide, onBeforeCompile: ots, customProgramCacheKey: () => key}, extra))); m.frustumCulled = false; m.raycast = () => {}; return m; };
    const c0 = grp.children.length;
    if (op.length) grp.add(mk(op, {alphaTest: 0.01}, 'dsop'));
    if (semi.length) {
      grp.add(mk(semi, {alphaTest: 0.75}, 'dsst'));
      const b = mk(semi, {transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation}, 'dsbl');
      b.material.onBeforeCompile = sh => { if (ots) ots(sh); sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>',
        'if (diffuseColor.a < 0.25 || diffuseColor.a > 0.75) discard; diffuseColor.a = 0.5;'); };
      grp.add(b);
    }
    if (fit && fit.frame) grp.add(dsFrameMesh(fit, e, room, rbin, {c, s, ox, oy, oz}, ots));
    for (let i = c0; i < grp.children.length; i++) grp.children[i].userData.t = e.t;
  }
  grp.userData = {doors: list.length};
  return grp;
}
const DSM = {};   // door model id -> Promise of {d, bin, C} (posed frame 0, remodel in)
function dsApply() {
  if (typeof cur === 'undefined' || typeof root === 'undefined') return;
  const id = cur && cur.kind === 'cat' && cur.d ? cur.d.id : null;
  if (DS.grp && (DS.room !== id || !dsOn())) { if (DS.grp.parent) DS.grp.parent.remove(DS.grp); DS.grp = null; DS.room = null; }
  if (!id || !dsOn() || DS.grp) return;
  const gen = ++DS.load;
  dsReady.then(() => {
    const list = DS.rooms && DS.rooms[id]; if (!list || !list.length) return;
    return Promise.all(list.map(e => (DSM[e.door] = DSM[e.door] || dsDoorMesh(e.door)).then(m => [e.door, m]))).then(ms => {
      if (gen !== DS.load || !cur || !cur.d || cur.d.id !== id || !dsOn()) return;
      DS.grp = dsBuild(list, Object.fromEntries(ms), cur.d, cur.bin); DS.room = id; root.add(DS.grp);
    });
  }).catch(e => console.warn('doorSet', e));
}
if (typeof modelLeaveRoom !== 'undefined') modelLeaveRoom.push(() => {
  DS.load++; const g = DS.grp; if (g) { if (g.parent) g.parent.remove(g); g.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); }
  DS.grp = null; DS.room = null;
});
if (typeof document !== 'undefined') {
  const e = document.getElementById('doorSet');
  if (e) { try { const v = localStorage.getItem('doorSet'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    // the transition models are patched at load: the next door picks it up; room doors now
    e.addEventListener('change', () => { try { localStorage.setItem('doorSet', e.checked ? '1' : '0'); } catch (x) {}
      if (cur && cur.d && /^DOOR_/.test(cur.d.id) && typeof loadCat === 'function' && !(typeof GVM !== 'undefined' && GVM.on)) loadCat(cur.d.id);
      dsApply(); }); }
}
