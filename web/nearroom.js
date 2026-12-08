// NOT THE GAME (option nearRooms "neighbour rooms drawn in place", F10 Lighting and effects, default on; user 2026-11-17
// on 7/12A, the empty lane past the north opening circled: "Add stage 7 room 0E2").
// What the game does (measured): 7/12A's north opening (x 11500..13500, z -3000) leads down a stair to the riverside
// lane, room 7/0E2 (door 12A zone 0 at 12450,0,-2672 -> 0E2 arrive -1138,0,8669; 0E2 zone 0 at -1640,0,10188 -> 12A
// 12450,0,-400). 12A only models a stand-in for it: a handrail going down (tile 27, x 13375..13625, y -1000 -> 1659),
// a floor 4000 below the street (tile 28, x 11500..14500, z -30500..-12500), its wall (tile 2 at x 11500) and two lamp
// posts (tile 7), 94 faces, all at z < -3000. No piece of geometry is modelled in both rooms (the one shared texture,
// 12A tile 9 = 0E2 tile 17, is the club wall in one and the bridge stairs in the other).
// Placement (from the stairs, not tuned): 0E2's south stair (x -3000..-1200, 1800 wide, against its west wall, up from
// y 0 at z 10000 to y -2750 at z 13000) has the door back to 12A at its foot; 12A's opening stair is x 11500..13375
// (1875 wide, against the stand-in wall x 11500) going down from the street edge z -3000. Same orientation, so 0E2 maps
// into 12A by (x + 14500, y + 2750, z - 16000): the stair top meets the street edge, 0E2's west wall (x -3000) lands on
// 12A's x 11500, its street 2750 under 12A's, the river and bridge to the east behind 12A's north railing.
// What this does: every 0E2 face north of the street edge (931 of 943) drawn in 12A with 0E2's own atlas, vertex
// colours and OT layers (as loadCat builds a room); the 94 stand-in faces collapsed while on. Off: removed, the
// stand-in back (exactly the game).
const NR_LIST = [
  {room: 'ROOM_7_12A', src: 'ROOM_7_0E2', off: [14500, 2750, -16000], zMax: -3000,
   hide: {tiles: [2, 7, 27, 28], zMax: -3001}, push: 12,
   // the town behind 0E2's west wall (user 2026-11-17, view from over the river with a skyline drawn over the empty sky
   // above the lane wall and the far library/hospital showing through): blocks standing on 12A's street level behind
   // the wall, front on the wall plane x 11500, 6000 deep. Heights and breaks from the drawn line, cast onto that
   // plane: 6150 at z -10600, 6000 at -16100, 5850 at -19400, 5800 at -22400 / -25700, 5500 at -28700; breaks at
   // z -10650, -19400, -25650. Brick = 0E2's own upper-wall brick (see nrBlocks); a solid wall,
   // no windows (user 2026-11-17: "I didn't ask to add any windows. This is a solid wall.").
   // One roof level, 6000 = the club's roof next to it (user 2026-11-17: "The roof is not a cascade. It's a one level");
   // the four heights above were the drawn line read too literally.
   // 2026-11-29 (user, screenshot 190 + the hospital side face marked: "Extend the wall to match the right side height,
   // rework the trim to be on top of the evened wall. Fade out the wall on top starting from that middle brick seam"):
   // 6000 -> 6450 = the hospital's raised top (walltop tile 9 rise 450); the hospital's coping runs on along it (walltop
   // ROOM_7_12A segs); fade: from the brick joint at y -3550 (the texture's cell row, = 0E2's own wall top) the colour
   // goes linearly to 'to' at the top. fade: null = the 2026-11-17 flat wall (A/B), list height 6000 = the old top.
   blocks: {x: [5500, 11500], y0: -550, brick: {tile: 21, rect: [120, 0, 248, 94], u0: -26000, v0: -3550}, shade: 0.41,
            list: [[-6000, -31000, 6450]], fade: {y: -3550, to: 0}},   // to 0 (user 2026-11-29 "fades out to the trim brightness level": the trim is k 0.06 x median = 0.007, which the 5-bit step draws as 0); was 0.08
 // the river side of 0E2's parapet (x 16500..16800, cap y 1750) and the bank below it: 0E2 models only the promenade
 // side, its camera never looks back from the river (user 2026-11-17: "Fill in missing backside of the wall here").
 // Two quads facing +x between the two bridges, unlit 0.41 like the upper wall: the parapet row (y 1750..2750) in the
 // parapet front's own stone (tile 8, u 136..248, v 0..64 = 1610 x 1000 a cell), the bank below it down to the bridge
 // piers' foot (y 2750..5750) in 0E2's own concrete (its west wall's lower part: tile 15, u 136..248, v 64..181 =
 // 4000 x 3050 a cell) (user 2026-11-17: "Keep the first row, and the three bottom ones should be replaced with a
 // concrete texture").
 backs: [{x: 16800, z: [-3000, -29000], y: [1750, 2750], tile: 8, rect: [136, 0, 248, 64], cell: [1610, 1000], u0: -14000, v0: 1750, shade: 0.41},
         // the concrete fades to black at its foot, into the unmodelled river (user 2026-11-17: "darken it so it nicely blends
         // with the darkness"): shade [top, bottom]
         {x: 16800, z: [-3000, -29000], y: [2750, 5750], tile: 15, rect: [136, 64, 248, 181], cell: [4000, 3050], u0: -14000, v0: 2750, shade: [0.41, 0]}],
 // the planter shrubs on that parapet are open shells facing the promenade (tile 6, x 15900..16500, y 1100..1750): seen
 // from the river their far side was missing (user 2026-11-17: "fill in the missing shrubbery polygons"). Each of their
 // faces gets a reverse-wound copy, same texture and colour (40 triangles).
 flip: {tiles: [6], lo: [15800, 1000, -30000], hi: [16600, 1760, -3000]},
 // the stair down from the street (x 11500..13300): 0E2 models every riser to the top (y 0, z -3000) but treads only from
 // y 2500 to 1250 (its camera never looks down on the top four). User 2026-11-29 (screenshot 192): "fill in the missing
 // steps polys". The y 1250 tread (faces 586, 587, tile 17) copied up 4 steps (250 up, 300 towards the street each),
 // its colour following the riser in front of each (65 -> 60, 55, 50, 34).
 // The mirrored stair at the far end (z -26000..-29000) lacks the same four: its y 1250 tread (620, 621) copied the other
 // way (300 towards z -29000 per step), colour following its risers (80 -> 75, 70, 65, 60).
 copy: [{faces: [586, 587], d: [0, -250, 300], n: 4, col: [60 / 65, 55 / 65, 50 / 65, 34 / 65]},
        {faces: [620, 621], d: [0, -250, -300], n: 4, col: [75 / 80, 70 / 80, 65 / 80, 60 / 80]}]},
];
const NRS = {grp: {}, load: {}, hid: null};
function nrOn() { const e = typeof document !== 'undefined' && document.getElementById('nearRooms'); return e ? e.checked : true; }

async function nrBuild(R) {
  const [d, bin] = await Promise.all([fetch(`models/${R.src}.json`).then(r => r.json()),
                                      fetch(`models/${R.src}.bin`).then(r => r.arrayBuffer())]);
  const A = d.atlas, cols = A.w / 256, I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  const tx = new THREE.DataTexture(new Uint8Array(bin, 0, A.w * A.h * 4), A.w, A.h, THREE.RGBAFormat);
  tx.magFilter = THREE.NearestFilter; tx.minFilter = THREE.NearestFilter; tx.flipY = false; tx.needsUpdate = true;
  const posed = c => { const m = d.rest[c[3]] || I;
    return [m[0] * c[0] + m[1] * c[1] + m[2] * c[2] + m[9] + R.off[0], m[3] * c[0] + m[4] * c[1] + m[5] * c[2] + m[10] + R.off[1],
            m[6] * c[0] + m[7] * c[1] + m[8] * c[2] + m[11] + R.off[2]]; };
  // host faces (minus the hidden stand-in) by plane, for the coplanar check below
  const H = nrHostTris(R), C = [];
  let dropped = 0, nudged = 0;
  for (let i = 0; i < d.corners.length; i += 3) {
    let p = [0, 1, 2].map(k => posed(d.corners[i + k]));
    if (Math.max(p[0][2], p[1][2], p[2][2]) > R.zMax + 5) continue;   // the part the host room models itself
    // z-fighting (user 2026-11-17 "Take care of Z fighting"): 0E2's west wall lies in the plane of 12A's club side wall
    // (x 11500, z -6000..-3000, both facing +x). The host wins: a face wholly behind host faces of the same plane and
    // facing is dropped, a partly covered one is moved 'R.push' units back so the host draws over the shared part.
    const cv = nrCover(p, H);
    if (cv === 2) { dropped++; continue; }
    if (cv) { const n = nrNormal(p); p = p.map(q => [q[0] - n[0] * R.push, q[1] - n[1] * R.push, q[2] - n[2] * R.push]); nudged++; }
    for (let k = 0; k < 3; k++) C.push(p[k].concat(d.corners[i + k].slice(3)));
  }
  // R.copy: missing faces made from the room's own (see NR_LIST): face indices of the source room, moved d (posed game
  // units) per step, n steps, colour x col[step]
  for (const K of R.copy || []) for (let s = 1; s <= K.n; s++) for (const f of K.faces) for (let k = 0; k < 3; k++) {
    const c = d.corners[f * 3 + k], p = posed(c), q = c.slice(3);
    for (let j = 8; j < 11; j++) q[j] = Math.round(q[j] * K.col[s - 1]);   // slice(3): colour at 11..13 -> 8..10
    C.push([p[0] + K.d[0] * s, p[1] + K.d[1] * s, p[2] + K.d[2] * s].concat(q));
  }
  if (R.flip) {   // reverse-wound copies of open shells (see NR_LIST)
    const F = R.flip, n0 = C.length, inBox = c => [0, 1, 2].every(k => c[k] >= F.lo[k] && c[k] <= F.hi[k]);
    for (let i = 0; i < n0; i += 3) if (F.tiles.includes(C[i][8]) && [0, 1, 2].every(k => inBox(C[i + k]))) C.push(C[i], C[i + 2], C[i + 1]);
  }
  // the room's OT classes and inlay layers, as loadCat (catalog_view.js) and mansion3d.js
  const otOf = {}; (d.sections || []).forEach(s => { for (let c = s.base; c < s.base + s.n; c++) otOf[c] = s.ot; });
  const otMin = Math.min.apply(null, Object.values(otOf).concat([0]));
  const nf = C.length / 3, layer = new Float32Array(nf), qa = new Int32Array(nf).fill(-1);
  const vk = []; for (let f = 0; f < nf; f++) vk.push([0, 1, 2].map(k => C[f * 3 + k].slice(0, 3).map(Math.round).join(',')));
  for (let f = 0; f + 1 < nf; f++)
    if (vk[f + 1][0] === vk[f][2] && vk[f + 1][1] === vk[f][1] && vk[f + 1][2] !== vk[f][0] &&
        C[f * 3 + 3][8] === C[f * 3][8] && C[f * 3 + 3][14] === C[f * 3][14]) { qa[f] = qa[f + 1] = f; f++; }
  if (typeof catInlays === 'function') catInlays(C, nf, qa, otOf, layer);
  const n = nf * 3, P = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3), otb = new Float32Array(n);
  for (let f = 0; f < nf; f++) for (let j = 0; j < 3; j++) {
    const c = C[f * 3 + j], i = f * 3 + j;
    P[i * 3] = c[0]; P[i * 3 + 1] = c[1]; P[i * 3 + 2] = c[2];     // game coords: root carries the (x, -y, -z) flip, as mansion3d.js
    if (c[8] >= 0) { uv[i * 2] = ((c[8] % cols) * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(c[8] / cols) * 256 + c[10] + 0.5) / A.h; }
    col[i * 3] = c[11] / 128; col[i * 3 + 1] = c[12] / 128; col[i * 3 + 2] = c[13] / 128;
    const ot = otOf[c[3]]; otb[i] = (ot === undefined ? 0 : ot - otMin) + Math.min(layer[f], 3) * 0.5;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('otb', new THREE.BufferAttribute(otb, 1));
  g.computeVertexNormals();
  const mat = new THREE.MeshBasicMaterial({map: tx, vertexColors: true, alphaTest: 0.01, side: THREE.FrontSide,
    onBeforeCompile: typeof otShader === 'function' ? otShader(true) : undefined, customProgramCacheKey: () => 'otbc1'});
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.name = 'nearRoom-' + R.src;
  const grp = new THREE.Group(); grp.name = 'nearRooms'; grp.add(mesh);
  if (R.blocks) { const bm = nrBlocks(R.blocks, C, {data: new Uint8Array(bin, 0, A.w * A.h * 4), w: A.w}); if (bm) grp.add(bm); }
  if (R.backs) grp.add(nrBacks(R.backs, {data: new Uint8Array(bin, 0, A.w * A.h * 4), w: A.w}));
  grp.userData = {src: R.src, faces: nf, inlays: Array.from(layer).filter(v => v > 0).length, dropped, nudged};
  return grp;
}

// the wall above 0E2's west wall: one 256 x 256 repeat texture = one 3000 x 3000 cell of the added room's own upper-wall
// brick (0E2 tile 21, u 120..247, v 0..94 a 3000 square), laid on the same grid as 0E2 lays it (u = (z + 26000) / 3000,
// v = (y + 3550) / 3000: the rows and joints run on across the seam), lit with 0E2's own vertex colour where it meets
// 0E2's wall and that wall's flat 0.41 above (user 2026-11-17: "a lot of light and shadow differences on the brick wall.
// Can you make it more seamless?" - 12A's club brick at another density, with a 0.42 -> 0.15 gradient, stood on 0E2's
// brick lit 0.41 / 0.50). Five faces a block (front, back, two ends, roof), game coords.
// The front starts on top of the added room's own wall in that plane (0E2's west wall rises to y -3550 at z -5000..-11000
// and -20000..-29000, to -550 elsewhere): starting it at -550 everywhere put it in the same plane as that wall (user
// 2026-11-17: "Z fighting."). Cr = the added room's posed corners, SA = its atlas {data, w}.
// one atlas sub-rect (tile, [u0, v0, u1, v1] texels) as a 256 x 256 repeat texture, nearest filtered
function nrRepeatTex(SA, tile, rect) {
  const cols = SA.w / 256;
  const x0t = (tile % cols) * 256 + rect[0], y0t = Math.floor(tile / cols) * 256 + rect[1], w = rect[2] - rect[0], h = rect[3] - rect[1];
  const c0 = document.createElement('canvas'); c0.width = w; c0.height = h; const id = c0.getContext('2d').createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = ((y0t + y) * SA.w + x0t + x) * 4, t = (y * w + x) * 4;
    for (let k = 0; k < 3; k++) id.data[t + k] = SA.data[s + k]; id.data[t + 3] = 255; }
  c0.getContext('2d').putImageData(id, 0, 0);
  const S = 256, cv = document.createElement('canvas'); cv.width = S; cv.height = S; const cx = cv.getContext('2d');
  cx.imageSmoothingEnabled = false; cx.drawImage(c0, 0, 0, S, S);
  const tx = new THREE.CanvasTexture(cv); tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.magFilter = tx.minFilter = THREE.NearestFilter; tx.flipY = false;
  return tx;
}
// flat walls facing +x that the added room never modelled (its camera never sees them): one quad each, game coords,
// winding as nrBlocks' front (a d b, b d c; (d-a)x(b-a) points out)
function nrBacks(L, SA) {
  const grp = new THREE.Group(); grp.name = 'nearRoom-backs';
  for (const K of L) {
    const tx = nrRepeatTex(SA, K.tile, K.rect), [za, zb] = [Math.max(...K.z), Math.min(...K.z)], [yu, yd] = K.y, x = K.x;
    const Q = [[x, yd, za], [x, yd, zb], [x, yu, zb], [x, yu, za]], P = [], U = [], C = [];
    const sh = Array.isArray(K.shade) ? K.shade : [K.shade, K.shade];   // [top, bottom]
    for (const k of [0, 3, 1, 1, 3, 2]) { const q = Q[k], v = k < 2 ? sh[1] : sh[0]; P.push(...q); U.push((K.u0 - q[2]) / K.cell[0], (q[1] - K.v0) / K.cell[1]); C.push(v, v, v); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3)); g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(U), 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3)); g.setAttribute('otb', new THREE.BufferAttribute(new Float32Array(6), 1));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({map: tx, vertexColors: true, side: THREE.FrontSide,
      onBeforeCompile: typeof otShader === 'function' ? otShader(true) : undefined, customProgramCacheKey: () => 'otbc1'}));
    m.frustumCulled = false; m.userData.notTheGame = 'nearRooms-backs'; grp.add(m);
  }
  return grp;
}
function nrBlocks(K, Cr, SA) {
  const B = K.brick, tx = nrRepeatTex(SA, B.tile, B.rect);
  const P = [], U = [], C = [];
  const UV = (q, ax) => [((ax === 2 ? q[2] : q[0]) - B.u0) / 3000, (q[1] - B.v0) / 3000];
  const quad = (a, b, c, d, ax, col) => {   // a b c d around the face; drawn a d b, b d c so (d-a)x(b-a) points out (game winding, as the room data)
    const Q = [a, b, c, d];
    for (const k of [0, 3, 1, 1, 3, 2]) { const q = Q[k]; P.push(q[0], q[1], q[2]); U.push(...UV(q, ax)); const s = col[k]; C.push(s, s, s); } };
  const [x0, x1] = K.x, y0 = K.y0, L = K.shade;
  // the added room's faces in the front plane: z span + wall top, and its vertex colours along its top edges
  const wf = [], edge = [];
  for (let i = 0; i + 2 < Cr.length; i += 3) {
    const t = [Cr[i], Cr[i + 1], Cr[i + 2]]; if (!t.every(c => Math.abs(c[0] - x1) < 15)) continue;   // 15: also the face moved 12 back behind the club wall
    const n = nrNormal(t); if (n[0] < 0.99) continue;
    const top = Math.min(t[0][1], t[1][1], t[2][1]);
    wf.push([Math.min(t[0][2], t[1][2], t[2][2]), Math.max(t[0][2], t[1][2], t[2][2]), top]);
    for (const c of t) edge.push([c[2], c[1], c[11] / 128]);
  }
  const colAt = (z, y) => {   // the added room's colour at (z, y) on its wall top: nearest corner on that edge, else the flat value
    let best = null, bd = 1e9; for (const e of edge) { if (Math.abs(e[1] - y) > 2) continue; const dd = Math.abs(e[0] - z); if (dd < bd) { bd = dd; best = e[2]; } }
    return best === null || bd > 1 ? L : best; };
  // the host room's own wall in the same plane (12A's club wall at x 11500 runs on south of the block, its colour 1.31 at
  // z -3000 down to 0.00 at its edge z -6000): its colour along a block end, linear between its corners on that edge
  const hc = [];
  if (typeof cur !== 'undefined' && cur && cur.d && cur.d.corners) {
    const Cc = cur.d.corners, I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    const posed = c => { const m = cur.d.rest[c[3]] || I;
      return [m[0] * c[0] + m[1] * c[1] + m[2] * c[2] + m[9], m[3] * c[0] + m[4] * c[1] + m[5] * c[2] + m[10], m[6] * c[0] + m[7] * c[1] + m[8] * c[2] + m[11]]; };
    for (let i = 0; i + 2 < Cc.length; i += 3) {
      const p = [0, 1, 2].map(k => posed(Cc[i + k])); if (!p.every(q => Math.abs(q[0] - x1) < 2) || nrNormal(p)[0] < 0.99) continue;
      for (let k = 0; k < 3; k++) hc.push([p[k][2], p[k][1], Cc[i + k][11] / 128]);
    }
  }
  const hostCol = (z, y) => {   // null when the host has no wall edge at z
    const e = hc.filter(q => Math.abs(q[0] - z) < 1); if (!e.length) return null;
    let a = null, b = null; for (const q of e) { if (q[1] <= y && (!a || q[1] > a[1])) a = q; if (q[1] >= y && (!b || q[1] < b[1])) b = q; }
    if (!a || !b) return null; return a[1] === b[1] ? a[2] : a[2] + (b[2] - a[2]) * (y - a[1]) / (b[1] - a[1]); };
  const FH = 1000;   // the host's own falloff rate there (1.31 per 3000): 0 -> 0.41 in about 940
  for (const [za, zb, hgt] of K.list) {
    const yt = -hgt, z0 = Math.max(za, zb), z1 = Math.min(za, zb);
    const endCol = (z, y, base) => { if (z !== z0 && z !== z1) return base; const h = hostCol(z, y); return h === null ? base : h; };
    // front, faces +x (the lane): one quad per span of the added room's wall below it, so the foot takes that wall's
    // colour at every one of its corners; at an end that meets the host's wall, one more span FH wide takes the host's colour
    const hz = [];
    if (hostCol(z0, yt) !== null) hz.push(z0 - FH); if (hostCol(z1, yt) !== null) hz.push(z1 + FH);
    const zs = [...new Set([z0, z1].concat(hz, wf.flatMap(q => [q[0], q[1]])).filter(z => z <= z0 && z >= z1))].sort((a, b) => b - a);
    for (let i = 0; i + 1 < zs.length; i++) {
      const za2 = zs[i], zb2 = zs[i + 1], zm = (za2 + zb2) / 2;
      const top = Math.min(y0, ...wf.filter(q => q[0] < zm && q[1] > zm).map(q => q[2]));   // highest wall top here
      if (top <= yt) continue;
      // flat L, except where the block stands on 0E2's own brick (top above y0): there 0E2's top-edge colour fades to L
      // within FB, so the joint carries on without a step. On the lamp-lit concrete (top = y0) no sampling: stretching
      // those 0.84 / 0.99 corners up the whole block made vertical light bands (user 2026-11-17, circled).
      const FB = 750, ca = top < y0 - 1 ? colAt(za2, top) : L, cb = top < y0 - 1 ? colAt(zb2, top) : L;
      const Q = (z, y, base) => [x1, y, z];
      const band = (ca !== L || cb !== L) && top - FB > yt;
      let rows = band ? [[top, ca, cb], [top - FB, L, L], [yt, L, L]] : [[top, L, L], [yt, L, L]];
      // K.fade: one more row edge at the fade's start, then every colour x f(y) (1 at fade.y, to/L at the top)
      const F = K.fade, fy = F ? Math.min(F.y, top) : 0;
      const fk = y => !F || y >= fy ? 1 : 1 - (1 - F.to / L) * (fy - y) / (fy - yt);
      if (F && fy > yt && fy < top) {
        const r = rows.findIndex((q, i) => i + 1 < rows.length && q[0] > fy && rows[i + 1][0] < fy);
        if (r >= 0) { const [ya, a1, b1] = rows[r], [yb, a2, b2] = rows[r + 1], s = (fy - ya) / (yb - ya);
          rows.splice(r + 1, 0, [fy, a1 + (a2 - a1) * s, b1 + (b2 - b1) * s]); }
      }
      for (let r = 0; r + 1 < rows.length; r++) {
        const [ya, a1, b1] = rows[r], [yb, a2, b2] = rows[r + 1];
        quad(Q(za2, ya), Q(zb2, ya), Q(zb2, yb), Q(za2, yb), 2,
             [endCol(za2, ya, a1) * fk(ya), endCol(zb2, ya, b1) * fk(ya), endCol(zb2, yb, b2) * fk(yb), endCol(za2, yb, a2) * fk(yb)]);
      }
    }
    // only the front: back, both ends and the roof are never seen from the playable area (user 2026-11-17: "Keep only
    // exterior wall. To remove the internal ones because they will not be seen")
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3)); g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(U), 2));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3)); g.setAttribute('otb', new THREE.BufferAttribute(new Float32Array(P.length / 3), 1));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({map: tx, vertexColors: true, side: THREE.FrontSide,
    onBeforeCompile: typeof otShader === 'function' ? otShader(true) : undefined, customProgramCacheKey: () => 'otbc1'}));
  m.frustumCulled = false; m.name = 'nearRoom-blocks'; m.userData.notTheGame = 'nearRooms-blocks';
  return m;
}

function nrNormal(p) {
  const u = [0, 1, 2].map(k => p[1][k] - p[0][k]), v = [0, 1, 2].map(k => p[2][k] - p[0][k]);
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1;
  return n.map(x => x / l);
}
// the host room's posed faces (game coords) with plane and bbox, the hidden stand-in left out
function nrHostTris(R) {
  const Cc = cur.d.corners, I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], T = [];
  const posed = c => { const m = cur.d.rest[c[3]] || I;
    return [m[0] * c[0] + m[1] * c[1] + m[2] * c[2] + m[9], m[3] * c[0] + m[4] * c[1] + m[5] * c[2] + m[10], m[6] * c[0] + m[7] * c[1] + m[8] * c[2] + m[11]]; };
  for (let i = 0; i < Cc.length; i += 3) {
    const p = [0, 1, 2].map(k => posed(Cc[i + k]));
    if (R.hide.tiles.includes(Cc[i][8]) && Math.max(p[0][2], p[1][2], p[2][2]) <= R.hide.zMax) continue;
    const n = nrNormal(p);
    T.push({p, n, d: n[0] * p[0][0] + n[1] * p[0][1] + n[2] * p[0][2],
            lo: [0, 1, 2].map(k => Math.min(p[0][k], p[1][k], p[2][k])), hi: [0, 1, 2].map(k => Math.max(p[0][k], p[1][k], p[2][k]))});
  }
  return T;
}
// 0 = no host face of the same plane and facing overlaps it, 1 = partly covered, 2 = wholly covered
// (its corners and centre all inside host triangles of that plane)
function nrCover(p, H) {
  const n = nrNormal(p), lo = [0, 1, 2].map(k => Math.min(p[0][k], p[1][k], p[2][k])), hi = [0, 1, 2].map(k => Math.max(p[0][k], p[1][k], p[2][k]));
  const same = H.filter(h => n[0] * h.n[0] + n[1] * h.n[1] + n[2] * h.n[2] > 0.99 && Math.abs(n[0] * p[0][0] + n[1] * p[0][1] + n[2] * p[0][2] - h.d) < 5 &&
                             h.lo.every((v, k) => v < hi[k] + 1) && h.hi.every((v, k) => v > lo[k] - 1));
  if (!same.length) return 0;
  const ax = [0, 1, 2].filter(k => k !== [0, 1, 2].reduce((a, k) => Math.abs(n[k]) > Math.abs(n[a]) ? k : a, 0));   // project on the other two axes
  const inTri = (q, t) => { const [a, b, c] = t.p.map(v => [v[ax[0]], v[ax[1]]]), x = q[ax[0]], y = q[ax[1]];
    const s = (p1, p2) => (p2[0] - p1[0]) * (y - p1[1]) - (p2[1] - p1[1]) * (x - p1[0]);
    const d1 = s(a, b), d2 = s(b, c), d3 = s(c, a), e = 1;
    return !((d1 < -e || d2 < -e || d3 < -e) && (d1 > e || d2 > e || d3 > e)); };
  const ctr = [0, 1, 2].map(k => (p[0][k] + p[1][k] + p[2][k]) / 3);
  const pts = p.concat([ctr], [0, 1, 2].map(j => [0, 1, 2].map(k => (p[j][k] * 2 + ctr[k]) / 3)));
  const hit = pts.map(q => same.some(t => inTri(q, t)));
  if (hit.every(Boolean)) return 2;
  // overlap of the inside only (touching along an edge is no z-fight): a grid of interior points (barycentric steps of
  // 1/12, none on an edge) of either triangle inside the other. Centre + three inner points missed a corner overlap: 0E2's
  // face z -8000..-5000 crosses 12A's club wall (z -6000..-3000) only near its z -5000 corner and stayed in place
  // (user 2026-11-17, circled: "Remove the triangle so there isn't any Z fighting").
  const grid = t => { const G = []; for (let i = 1; i < 12; i++) for (let j = 1; i + j < 12; j++) { const w = [i / 12, j / 12, (12 - i - j) / 12];
    G.push([0, 1, 2].map(k => w[0] * t[0][k] + w[1] * t[1][k] + w[2] * t[2][k])); } return G; };
  return grid(p).some(q => same.some(t => inTri(q, t))) || same.some(t => grid(t.p).some(q => inTri(q, {p}))) ? 1 : 0;
}

// the host's stand-in faces: collapsed in the room mesh while on (saved positions put back when off)
function nrHide(R, on) {
  const h = NRS.hid;
  if (h && (!on || h.room !== R.room)) {
    NRS.hid = null;
    if (typeof catShowFrame === 'function' && typeof cur !== 'undefined' && cur && cur.kind === 'cat' && cur.d && cur.d.id === h.room) catShowFrame();   // re-pose = the stand-in back, posed as now
    else for (const [attr, i, v] of h.saved) { attr.array.set(v, i); attr.needsUpdate = true; }
    for (const [attr, i, v, ix] of h.saved) if (ix) { attr.array.set(v, i); attr.needsUpdate = true; }   // a re-pose leaves the index alone
  }
  if (!on || NRS.hid) return;
  const Cc = cur.d.corners, I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  const posed = c => { const m = cur.d.rest[c[3]] || I;
    return [m[0] * c[0] + m[1] * c[1] + m[2] * c[2] + m[9], m[3] * c[0] + m[4] * c[1] + m[5] * c[2] + m[10], m[6] * c[0] + m[7] * c[1] + m[8] * c[2] + m[11]]; };
  const key = p => p.map(v => Math.round(v)).join(','), want = new Set();
  for (let i = 0; i < Cc.length; i += 3) {
    if (!R.hide.tiles.includes(Cc[i][8])) continue;
    const P = [0, 1, 2].map(k => posed(Cc[i + k])); if (Math.max(P[0][2], P[1][2], P[2][2]) > R.hide.zMax) continue;
    want.add(P.map(p => key([p[0], -p[1], -p[2]])).sort().join('|'));
  }
  const saved = [], v = new THREE.Vector3();
  // optimised rooms (roomopt.js roWeld) are indexed with shared corners: there the triangle is collapsed in the index
  // (2026-11-22, user: "you left a part of 12A geometry after merging two rooms": indexed meshes were skipped, nothing hid)
  root.traverse(o => {
    if (!o.isMesh || !o.userData.cs) return;
    const pa = o.geometry.attributes.position, ix = o.geometry.index; o.updateWorldMatrix(true, false);   // at load the world matrix is still identity
    const vi = (t, j) => ix ? ix.array[t * 3 + j] : t * 3 + j;
    for (let t = 0; t < (ix ? ix.count : pa.count) / 3; t++) {
      const ks = [0, 1, 2].map(j => { v.fromBufferAttribute(pa, vi(t, j)).applyMatrix4(o.matrixWorld); return key([v.x, v.y, v.z]); }).sort().join('|');
      if (!want.has(ks)) continue;
      if (ix) { const i = t * 3; saved.push([ix, i, ix.array.slice(i, i + 3), 1]); ix.array[i + 1] = ix.array[i + 2] = ix.array[i]; ix.needsUpdate = true; continue; }
      const i = t * 9; saved.push([pa, i, pa.array.slice(i, i + 9)]);
      for (let j = 1; j < 3; j++) for (let k = 0; k < 3; k++) pa.array[i + j * 3 + k] = pa.array[i + k];
      pa.needsUpdate = true;
    }
  });
  if (saved.length) NRS.hid = {room: R.room, saved, want: want.size};   // none found (room meshes not built yet): try again next apply
}
// catShowFrame re-poses every room corner each frame (catalog_view.js), which put the stand-in back after the first
// frame (seen as 12A's lane wall z-fighting 0E2's west wall). Its hides zero whole coordinates; the stand-in shares
// coordinate 1 with the whole room, so the saved triangles are collapsed again after each re-pose.
function nrRepose() {
  const h = NRS.hid; if (!h) return;
  for (const [attr, i, , ix] of h.saved) {
    if (ix) continue;
    const A = attr.array; for (let j = 3; j < 9; j++) A[i + j] = A[i + j % 3]; attr.needsUpdate = true;
  }
}

function nrApply() {
  if (typeof cur === 'undefined' || typeof root === 'undefined') return;
  const id = cur && cur.kind === 'cat' && cur.d && cur.d.id, on = nrOn();
  for (const R of NR_LIST) {
    const here = id === R.room, g = NRS.grp[R.src];
    if (here) nrHide(R, on);
    if (!here || !on) { if (g && g.parent) g.parent.remove(g); continue; }
    if (g) { if (g.parent !== root) root.add(g); continue; }
    if (!NRS.load[R.src]) NRS.load[R.src] = nrBuild(R).then(gg => { NRS.grp[R.src] = gg; nrApply(); })
      .catch(e => { console.warn('nearRooms', e); NRS.load[R.src] = null; });
  }
}
if (typeof modelLeaveRoom !== 'undefined') modelLeaveRoom.push(() => {
  NRS.hid = null;   // the room mesh goes with the room
  for (const k in NRS.grp) { const g = NRS.grp[k]; if (g && g.parent) g.parent.remove(g); }
});
if (typeof document !== 'undefined') {
  const e = document.getElementById('nearRooms');
  if (e) { try { const v = localStorage.getItem('nearRooms'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('nearRooms', e.checked ? '1' : '0'); } catch (x) {} nrApply(); }); }
}
