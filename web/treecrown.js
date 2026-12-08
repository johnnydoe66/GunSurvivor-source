// NOT THE GAME (option treeCrown "tree crowns", user 2026-11-16 on 7/1A9 Street Area: "rework the foliage on the trees to
// look more believable instead of just square polygons ... better alpha masks ... extending the polygons").
// What the game draws (measured ROOM_7_1A9): every tree is flat quads of one canopy texture, tile 9 (page 13 CLUT
// 432,480, uv 0-199 x 0-198), 64 faces; pairs of wings meet at the tree's centre (u 158) and reach out to u 0, all cut
// straight at the top (file y -5900, the texture's v 0) and at the outer tip.
// What this does, per room in mods/treecrown/<ROOM>.json (tools/treecrown.py):
//  1. the canopy's top corners (v <= 6) go up by `raise` units: the quads get taller, the texture stretches over them
//     (no new faces);
//  2. texels outside a crown outline go to alpha 0 IN THE ATLAS (the room material's alphaTest drops them): a dome per
//     wing, highest at the centre, with lobes along the top and a ragged outer side; dark texels between leaf clumps
//     near the outline (and just above the game's own see-through bottom fringe) open too, so the edge follows the
//     clumps and the sky shows through the branches. Re-applied after game VRAM writes, like skycut.js.
// Off: the saved texels, the corners and the fade go back (exactly the game). Changing it reloads the room.
const TC = {data: {}, saved: null, id: null, px: null, ready: null};
const TC_ROOMS = ['ROOM_7_1A9'];
TC.ready = Promise.all(TC_ROOMS.map(r => fetch('mods/treecrown/' + r + '.json?v=1795410018', {cache: 'no-store'})
  .then(x => x.ok ? x.json() : null).then(j => { if (j) TC.data[r] = j; }).catch(() => {}).then(() => tcFires(r))));
function tcOn() { const e = typeof document !== 'undefined' && document.getElementById('treeCrown'); return e ? e.checked : true; }
function tcTiles(A, j) {
  const out = []; if (!A || !A.tiles) return out;
  A.tiles.forEach((t, ti) => { if (t.page === j.page && t.bpp === j.bpp && t.cx === j.cx && t.cy === j.cy) out.push(ti); });
  return out;
}
// geometry: before the room's buckets are built (catalog_view.js, after the other patches). Idempotent: the game's y is
// kept on the corner (tcY) so off / reload puts it back.
function tcPatch(id, meta) {
  const j = TC.data[id]; if (!j || !meta || !meta.corners) return;
  const ts = new Set(tcTiles(meta.atlas, j)), on = tcOn(), [u0, v0, u1, v1] = j.box;
  if (on) tcHalves(meta, ts, j);
  let n = 0;
  const C = meta.corners, top =c => ts.has(c[8]) && c[9] >= u0 && c[9] <= u1 && c[10] >= v0 && c[10] <= v0 + 6;
  for (let f = 0; f + 2 < C.length; f += 3) {
    const fc = [C[f], C[f + 1], C[f + 2]];
    // the game shades most canopy tops black (59 of 96 top corners in 7/1A9 are 0,0,0) so they melt into its black sky;
    // raised against the night sky that is a black slab (user 2026-11-16 "doesn't look like canopy"): a raised top
    // corner takes the shade of its face's lower corners
    const lo = fc.filter(c => !top(c)), sh = [11, 12, 13].map(k => lo.length ? Math.max(...lo.map(c => c.tcC ? c.tcC[k - 11] : c[k])) : 25);
    for (const c of fc) {
      if (c.tcY !== undefined) { c[1] = c.tcY; c[11] = c.tcC[0]; c[12] = c.tcC[1]; c[13] = c.tcC[2]; }
      if (!top(c)) continue;
      if (c.tcY === undefined) { c.tcY = c[1]; c.tcC = [c[11], c[12], c[13]]; }
      if (on) { c[1] = c.tcY - j.raise; [c[11], c[12], c[13]] = sh.map((v, k) => Math.max(v, c.tcC[k])); n++; }   // file y grows downwards
    }
  }
  TC.n = n;
  tcUnmirror(meta, ts, j, on);
  tcShade(id, meta, ts, j, on);
}
// 6. (user 2026-11-16 "fade out the tops and further from fire canopy for better shadowing") the game lights the canopy
// flat; with the crowns raised against a lit sky that reads as cardboard. Every canopy corner's vertex colour is scaled by
// height (bottom of the canopy x1, raised top x TC_TOP) and by distance to the room's fires (models/<room>.fx.json, the
// same spawn points fx.js draws, file coords): x1 within TC_FIRE[0], down to x TC_FAR beyond TC_FIRE[1].
// Corner colour before shading kept in tcB, so off and reloads restore it.
const TC_TOP = 0.3, TC_FAR = 0.35, TC_FIRE = [3000, 15000];
async function tcFires(id) {
  if (!TC.fires) TC.fires = {};
  if (TC.fires[id] === undefined) {
    TC.fires[id] = [];
    try { const r = await fetch(`models/${id}.fx.json`, {cache: 'no-store'});
      if (r.ok) TC.fires[id] = (await r.json()).instances.filter(e => e.kind === 'fire').map(e => [e.x, e.y, e.z]); } catch (e) {}
  }
  return TC.fires[id];
}
function tcShade(id, meta, ts, j, on) {
  const C = meta.corners, [u0, v0, u1, v1] = j.box, fires = (TC.fires && TC.fires[id]) || [];
  const inB = c => ts.has(c[8]) && c[9] >= u0 && c[9] <= u1 && c[10] >= v0 && c[10] <= v1;
  let lo = Infinity, hi = -Infinity;
  const cs = [];
  for (let f = 0; f + 2 < C.length; f += 3) {
    if (!(inB(C[f]) && inB(C[f + 1]) && inB(C[f + 2]))) continue;
    for (let k = 0; k < 3; k++) { const c = C[f + k]; cs.push(c); lo = Math.min(lo, -c[1]); hi = Math.max(hi, -c[1]); }
  }
  let n = 0;
  for (const c of new Set(cs)) {
    // tops are re-coloured from tcC by tcPatch every pass; the rest restore from tcB
    if (c.tcY === undefined) { if (c.tcB === undefined) c.tcB = [c[11], c[12], c[13]]; else [c[11], c[12], c[13]] = c.tcB; }
    if (!on) continue;
    const h = hi > lo ? (-c[1] - lo) / (hi - lo) : 0, fh = 1 - (1 - TC_TOP) * Math.pow(h, 1.2);
    let d = Infinity;
    for (const p of fires) d = Math.min(d, Math.hypot(c[0] - p[0], c[2] - p[2]));
    const t = Math.min(1, Math.max(0, (d - TC_FIRE[0]) / (TC_FIRE[1] - TC_FIRE[0]))), fd = fires.length ? 1 - (1 - TC_FAR) * t : 1;
    for (let k = 11; k <= 13; k++) c[k] = Math.round(c[k] * fh * fd);
    n++;
  }
  TC.shaded = n;
}
// 4. (user 2026-11-16 "that's a giveaway of symmetric meshes") every tree is a V of two wings that both run from the
// texture's centre column (u 158) out to u 0, so a tree seen from the yard is an exact mirror image about its centre
// line. One wing of each V (the one turned further round, angle > the tree's mean + 5 deg; front and back copies alike)
// reads its texture squeezed: u x TC_SQ (0.8 / 0.72 alternating per tree), so its centre edge shows column 126 / 114,
// its leaves and its crown outline differ from the other wing. Corner u kept in tcU for off.
const TC_SQ = [0.8, 0.72];
// 5. (user 2026-11-16 "do the same for other missing halves, they are an eye sore against new sky") the room is drawn with
// back faces culled and the game gives most canopy faces a reversed copy, but not all (7/1A9: wings 828, 834, 846 and
// the flat back pieces have one side only), so from behind half a crown vanishes. Every canopy triangle without a
// copy on the same three points gets one, wound the other way (same uv and shade). A tree whose V has ONE wing
// (7/1A9 apex -359,5240) gets the other: the wing turned 40 deg about the apex (away from the fence side it already
// covers), both sides; tcUnmirror then squeezes one of the two. Appended to this load's corners only (the room json is
// fetched fresh for every load).
const TC_TURN = 40;
const TC_FAR_TURN = 20, TC_FAR_SQ = 0.86;
function tcHalves(meta, ts, j) {
  const C = meta.corners, [u0, v0, u1, v1] = j.box, inBox = c => ts.has(c[8]) && c[9] >= u0 && c[9] <= u1 && c[10] >= v0 && c[10] <= v1;
  const key = fc => fc.map(c => Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2])).sort().join('|');
  const cnt = new Map(), faces = [];
  for (let f = 0; f + 2 < C.length; f += 3) {
    const fc = [C[f], C[f + 1], C[f + 2]]; if (!fc.every(inBox)) continue;
    const k = key(fc); cnt.set(k, (cnt.get(k) || 0) + 1); faces.push(fc);
  }
  const add = [], dup = c => { const d = c.slice(); delete d.fi; return d; };
  // single-wing trees: apexes (u >= 150) with one tip direction
  const wings = new Map();
  for (const fc of faces) {
    const ap = fc.find(c => c[9] >= 150), tp = fc.find(c => c[9] <= 5); if (!ap || !tp) continue;
    const k = Math.round(ap[0] / 10) + ',' + Math.round(ap[2] / 10);
    const a = Math.round(Math.atan2(tp[2] - ap[2], tp[0] - ap[0]) * 180 / Math.PI / 10);
    if (!wings.has(k)) wings.set(k, new Map());
    const m = wings.get(k); if (!m.has(a)) m.set(a, []); m.get(a).push(fc);
  }
  let nw = 0;
  for (const m of wings.values()) {
    if (m.size !== 1) continue;
    const L = [...m.values()][0];
    // only a real V wing: its centre edge at u 155-159 (the flat back pieces end at 197-199)
    const ap = L[0].find(c => c[9] >= 150), tp = L[0].find(c => c[9] <= 5);
    if (Math.hypot(tp[0] - ap[0], tp[2] - ap[2]) < 1500 || ap[9] > 160) continue;   // u 197-199 = a flat back piece, not a V
    // turn away from the room's fence side: the side with more room in front (file z grows towards the fence here, so turn
    // towards -x when the wing leans +x and the other way round)
    const s = (tp[0] - ap[0]) > 0 ? -1 : 1, t = s * TC_TURN * Math.PI / 180, co = Math.cos(t), si = Math.sin(t);
    for (const fc of L) {
      add.push(fc.map(c => { const d = dup(c), dx = c[0] - ap[0], dz = c[2] - ap[2];
        d[0] = Math.round(ap[0] + dx * co - dz * si); d[2] = Math.round(ap[2] + dx * si + dz * co); return d; }));
      nw++;
    }
  }
  // reversed copies for one-sided canopy triangles (the turned wings above come in the room's pairs already)
  let nb = 0;
  for (const fc of faces) if (cnt.get(key(fc)) === 1) { add.push([dup(fc[0]), dup(fc[2]), dup(fc[1])]); nb++; }
  // (user 2026-11-16 "add more mirrored halves to create proper tree shape") every street tree is a V whose wings all
  // run from the centre towards -z: half a crown. Each such tree gets its wings again on the far side of the centre,
  // turned 180 +- TC_FAR_TURN deg about the centre (a rotation, so winding and the back copies stay right) and u
  // squeezed by TC_FAR_SQ, so the far half is neither collinear with nor the same crown as the near half.
  const trees = new Map();
  for (const fc of faces.concat(add)) {
    const ap = fc.find(c => c[9] >= 110), tp = fc.find(c => c[9] <= 5); if (!ap || !tp) continue;
    if (Math.hypot(tp[0] - ap[0], tp[2] - ap[2]) < 1500 || ap[9] > 160) continue;   // flat back pieces end at u 197-199
    const k = Math.round(ap[0] / 10) + ',' + Math.round(ap[2] / 10);
    if (!trees.has(k)) trees.set(k, {ap, L: [], side: new Set()});
    const t = trees.get(k); t.L.push(fc); t.side.add(Math.sign(tp[2] - ap[2]));
  }
  let nf = 0, ti = 0;
  for (const t of trees.values()) {
    if (t.side.size !== 1) continue;                       // already spans both sides of its centre
    const ap = t.ap, a = (180 + (ti++ % 2 ? 1 : -1) * TC_FAR_TURN) * Math.PI / 180, co = Math.cos(a), si = Math.sin(a);
    for (const fc of t.L) {
      add.push(fc.map(c => { const d = dup(c), dx = c[0] - ap[0], dz = c[2] - ap[2];
        d[0] = Math.round(ap[0] + dx * co - dz * si); d[2] = Math.round(ap[2] + dx * si + dz * co);
        d[9] = Math.round(c[9] * TC_FAR_SQ); d.tcR = 1; return d; }));
      nf++;
    }
  }
  for (const fc of add) C.push(...fc);
  TC.halves = {back: nb, turned: nw, far: nf, trees: ti};
}
function tcUnmirror(meta, ts, j, on) {
  const C = meta.corners, [u0, v0, u1, v1] = j.box, groups = new Map();
  for (const c of C) if (c.tcU !== undefined) c[9] = c.tcU;
  if (!on) return;
  for (let f = 0; f + 2 < C.length; f += 3) {
    const fc = [C[f], C[f + 1], C[f + 2]];
    if (!fc.every(c => ts.has(c[8]) && c[9] >= u0 && c[9] <= u1 && c[10] >= v0 && c[10] <= v1)) continue;
    if (fc.some(c => c.tcR)) continue;                    // the far halves keep their own u
    const ap = fc.find(c => c[9] >= 150), tp = fc.find(c => c[9] <= 5); if (!ap || !tp) continue;
    const k = Math.round(ap[0] / 10) + ',' + Math.round(ap[2] / 10);
    const a = Math.atan2(tp[2] - ap[2], tp[0] - ap[0]) * 180 / Math.PI;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({f, a});
  }
  let gi = 0, n = 0;
  for (const L of groups.values()) {
    const m = L.reduce((s, e) => s + e.a, 0) / L.length, sq = TC_SQ[gi++ % TC_SQ.length];
    for (const e of L) {
      if (e.a <= m + 5) continue;
      for (let k = 0; k < 3; k++) { const c = C[e.f + k]; if (c.tcU === undefined) c.tcU = c[9]; c[9] = Math.round(c.tcU * sq); }
      n++;
    }
  }
  TC.sq = n;
}
// 3. (user 2026-11-16 "doesn't look like canopy, does it", a wing standing as a tall dark column above the 7/1A9 crates)
// a canopy plane seen nearly edge-on is a thin smear (and the game's black-shaded wings a dark slab once raised): it fades
// out by angle, dithered (4x4 ordered, alphaTest-style discard, no blending), so a tree shows the wings that face the eye.
// Per corner attribute tcw = 1 on the canopy faces (tcGeom); the room shader reads 0 elsewhere.
const TC_FADE = [0.2, 0.45];   // |cos| between the view ray and the plane: gone below the first, whole above the second
function tcGeom(id, A, cs, g) {
  const j = TC.data[id]; if (!j || !tcOn()) return;
  const ts = new Set(tcTiles(A, j)), [u0, v0, u1, v1] = j.box; let w = null;
  for (let i = 0; i + 2 < cs.length; i += 3) {
    if (!ts.has(cs[i][8])) continue;
    let inBox = true; for (let k = 0; k < 3; k++) { const c = cs[i + k]; if (c[9] < u0 || c[9] > u1 || c[10] < v0 || c[10] > v1) inBox = false; }
    if (!inBox) continue;
    if (!w) w = new Float32Array(cs.length);
    w[i] = w[i + 1] = w[i + 2] = 1;
  }
  if (w) g.setAttribute('tcw', new THREE.BufferAttribute(w, 1));
}
function tcShader(sh) {
  sh.vertexShader = 'attribute float tcw;\nvarying float vTcw;\nvarying vec3 vTcP;\n' + sh.vertexShader.replace('#include <fog_vertex>',
    'vTcw = tcw; vTcP = mvPosition.xyz;\n#include <fog_vertex>');
  sh.fragmentShader = 'varying float vTcw;\nvarying vec3 vTcP;\n' + sh.fragmentShader.replace('#include <alphatest_fragment>',
    `#include <alphatest_fragment>
	if ( vTcw > 0.5 && vTcw < 1.5 ) {   // 2 = a wallFix wall face (wallfix.js)
		vec3 tcN = normalize( cross( dFdx( vTcP ), dFdy( vTcP ) ) );
		float tcG = abs( dot( tcN, normalize( vTcP ) ) );
		ivec2 tcQ = ivec2( mod( gl_FragCoord.xy, 4.0 ) );
		int tcI = tcQ.x + tcQ.y * 4;
		float tcB = float( tcI == 0 ? 0 : tcI == 1 ? 8 : tcI == 2 ? 2 : tcI == 3 ? 10 : tcI == 4 ? 12 : tcI == 5 ? 4 : tcI == 6 ? 14 : tcI == 7 ? 6 :
			tcI == 8 ? 3 : tcI == 9 ? 11 : tcI == 10 ? 1 : tcI == 11 ? 9 : tcI == 12 ? 15 : tcI == 13 ? 7 : tcI == 14 ? 13 : 5 ) / 16.0 + 1.0 / 32.0;
		if ( tcG < mix( ${TC_FADE[0].toFixed(3)}, ${TC_FADE[1].toFixed(3)}, tcB ) ) discard;
	}`);
}
function tcApply() {
  if (typeof cur === 'undefined' || !cur || cur.kind !== 'cat' || !cur.d) return;
  const j = TC.data[cur.d.id]; if (!j) return;
  const tx = cur.srcTex || cur.tex; if (!tx || !tx.image || !tx.image.data) return;
  const px = tx.image.data, A = cur.d.atlas, id = cur.d.id;
  if (TC.id !== id || TC.px !== px) { TC.id = id; TC.px = px; TC.saved = new Map(); }
  const cols = A.w / 256; let n = 0;
  if (tcOn()) {
    for (const ti of tcTiles(A, j)) {
      const ox = (ti % cols) * 256, oy = Math.floor(ti / cols) * 256;
      for (const [v, a, b] of j.runs) for (let u = a; u <= b; u++) {
        const i = (oy + v) * A.w + ox + u;
        if (px[i * 4 + 3]) { if (!TC.saved.has(i)) TC.saved.set(i, px[i * 4 + 3]); px[i * 4 + 3] = 0; n++; }
      }
    }
  } else { for (const [i, a] of TC.saved) { px[i * 4 + 3] = a; n++; } TC.saved.clear(); }
  if (n) tx.needsUpdate = true;
}
if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => {
  const e = document.getElementById('treeCrown'); if (!e) return;
  try { const v = localStorage.getItem('treeCrown'); if (v !== null) e.checked = v === '1'; } catch (x) {}
  e.addEventListener('change', () => {
    try { localStorage.setItem('treeCrown', e.checked ? '1' : '0'); } catch (x) {}
    tcApply();
    // the raised corners are baked into the room's geometry: reload the room (outside game mode; game mode from the next room)
    const gm = typeof GVM !== 'undefined' && GVM && GVM.on;
    if (!gm && typeof cur !== 'undefined' && cur && cur.d && TC.data[cur.d.id] && typeof loadCat === 'function') loadCat(cur.d.id);
  });
});
