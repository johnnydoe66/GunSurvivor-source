// NOT THE GAME (option tunnel3d "real tunnel behind the fan", F10 Lighting and effects, default on; user 2026-11-13 on 4/000
// North Sewer: "can you replace the picture of the fan and tunnel with actual tunnel from room 032", "maybe make the hole
// transparent and insert a tunnel behind"; then 4/077: "also insert 4/032 tunnel in here").
// ROOM_4_032 models the tunnel: a 12-sided tube, axis y -1515 z 0, corner radius 1490 (apothem 1440), x -1197..10802,
// a fan at each end (x -1197 / -1097 and 10802 / 10702). Its tube = every face whose corners lie within 1700 of the axis,
// x -1200..10810: 388 of 562 faces.
// Per room below (all measured): the wall face that paints the fan opening, the opening's texels, and where the tube
// goes. The opening's texels inside the ellipse go to alpha 0 (the room material's alphaTest drops them) and the tube is
// drawn behind the wall, its fan end at the wall: tube-local (x + 1200, y + 1515, z) turned about y by rot degrees,
// scaled by s, added to at. 032's own atlas, vertex colours and OT classes; drawn double-sided, since the game faces the
// tube for a camera inside it and the near fan's front points into the tunnel.
//   4/000: faces 587/588 at x 15000 (z 2201..5599, y -6500..-3000), tile 21 (page 14 CLUT 384,480) uv 80-135 x 168-231;
//     opening = the frame's inside, u 87-129 v 181-228 = 2630 across about z 3854 y -4458. The square's corners reach past
//     the tube, so only texels within 1420 of the centre are cut and the corners keep the paint. Tube along +x, 1:1.
//   4/077: faces 420-423 / 442-445 at z -15999 (x 13333..15999, y -6000..-3000, facing -z into the corridor), tile 13
//     (page 13 CLUT 384,481) uv 0-110 x 128-254; the painted rim's inner edge (first texel of mean >= 45 going out from
//     the centre, every 5 degrees, least-squares circle) is radius 895 (10th percentile 810) about x 14630 y -4445; the
//     user then marked the cut's edge with 7 dots on a screenshot: cast onto the wall they fit a circle of radius 920 about
//     x 14728 y -4494 (residuals within 24), which is the cut (earlier: 1040 about 14739,-4559 ate the rim; 830 about
//     14630,-4445 from the brightness fit sat too far left and small). Nothing is modelled behind that wall (the room is an L: z > -16000 only at x < 4000), so
//     the tube runs along +z, at 0.66 (apothem 950, just past the cut's 920) so its wall stays hidden behind the rim.
// Off: the group is removed and the opening's texels go back (exactly the game).
const T3 = {src: 'ROOM_4_032', axis: [-1515, 0], r: 1700, x: [-1200, 10810], rooms: {
  ROOM_4_000: {at: [15000, -4458, 3854], rot: 0, s: 1,
    hole: {page: 14, bpp: 0, cx: 384, cy: 480, rect: [87, 181, 129, 228],
           wall: (u, v) => [2201 + (135 - u - 0.5) * 61.78, -3000 - (231 - v - 0.5) * 55.56], ctr: [3854, -4458], r: [1420, 1420]}},
  ROOM_4_077: {at: [14728, -4494, -15999], rot: -90, s: 0.66,
    hole: {page: 13, bpp: 0, cx: 384, cy: 481, rect: [0, 128, 110, 254],
           wall: (u, v) => [13333 + (u + 0.5) * 24.236, -6000 + (v + 0.5 - 128) * 23.81], ctr: [14728, -4494], r: [920, 920]}}}};
const T3S = {src: null, grp: {}, load: {}, saved: null, px: null};
function t3On() { const e = typeof document !== 'undefined' && document.getElementById('tunnel3d'); return e ? e.checked : true; }

async function t3Src() {
  if (T3S.src) return T3S.src;
  const [d, bin] = await Promise.all([fetch(`models/${T3.src}.json`).then(r => r.json()),
                                      fetch(`models/${T3.src}.bin`).then(r => r.arrayBuffer())]);
  const A = d.atlas;
  const tx = new THREE.DataTexture(new Uint8Array(bin, 0, A.w * A.h * 4), A.w, A.h, THREE.RGBAFormat);
  tx.magFilter = THREE.NearestFilter; tx.minFilter = THREE.NearestFilter; tx.flipY = false; tx.needsUpdate = true;
  return (T3S.src = {d, tx});
}

async function t3Build(P) {
  const {d, tx} = await t3Src();
  const A = d.atlas, cols = A.w / 256, I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], C = d.corners;
  const posed = c => { const m = d.rest[c[3]] || I;
    return [m[0] * c[0] + m[1] * c[1] + m[2] * c[2] + m[9], m[3] * c[0] + m[4] * c[1] + m[5] * c[2] + m[10], m[6] * c[0] + m[7] * c[1] + m[8] * c[2] + m[11]]; };
  const inTube = p => p[0] >= T3.x[0] && p[0] <= T3.x[1] && Math.hypot(p[1] - T3.axis[0], p[2] - T3.axis[1]) < T3.r;
  // tube-local (fan end at 0, axis at 0,0) -> turned about y (x' = x cos + z sin, z' = -x sin + z cos), scaled, placed
  const a = P.rot * Math.PI / 180, co = Math.cos(a), si = Math.sin(a);
  const place = p => { const x = p[0] - T3.x[0], y = p[1] - T3.axis[0], z = p[2] - T3.axis[1];
    return [P.at[0] + P.s * (x * co + z * si), P.at[1] + P.s * y, P.at[2] + P.s * (-x * si + z * co)]; };
  const otOf = {}; (d.sections || []).forEach(s => { for (let c = s.base; c < s.base + s.n; c++) otOf[c] = s.ot; });
  const otMin = Math.min.apply(null, Object.values(otOf).concat([0]));
  const sel = []; for (let i = 0; i < C.length; i += 3) { const p = [0, 1, 2].map(k => posed(C[i + k])); if (p.every(inTube)) sel.push([i, p.map(place)]); }
  const n = sel.length * 3, Pp = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3), otb = new Float32Array(n);
  sel.forEach(([i0, p], s) => { for (let j = 0; j < 3; j++) {
    const c = C[i0 + j], i = s * 3 + j;
    Pp[i * 3] = p[j][0]; Pp[i * 3 + 1] = p[j][1]; Pp[i * 3 + 2] = p[j][2];
    if (c[8] >= 0) { uv[i * 2] = ((c[8] % cols) * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(c[8] / cols) * 256 + c[10] + 0.5) / A.h; }
    col[i * 3] = c[11] / 128; col[i * 3 + 1] = c[12] / 128; col[i * 3 + 2] = c[13] / 128;
    const ot = otOf[c[3]]; otb[i] = ot === undefined ? 0 : ot - otMin;
  } });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(Pp, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('otb', new THREE.BufferAttribute(otb, 1));
  g.computeVertexNormals();
  const mat = new THREE.MeshBasicMaterial({map: tx, vertexColors: true, alphaTest: 0.01, side: THREE.DoubleSide,
    onBeforeCompile: typeof otShader === 'function' ? otShader(true) : undefined, customProgramCacheKey: () => 'otbc1'});
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.name = 'tunnel3d';
  const grp = new THREE.Group(); grp.name = 'tunnel3d'; grp.add(mesh);
  grp.userData = {faces: sel.length, of: C.length / 3};
  return grp;
}

// the painted opening's texels in the current room's atlas: alpha 0 while on, the saved alpha back when off
function t3Hole(h, on) {
  const A = cur && cur.d && cur.d.atlas, tx = cur && (cur.srcTex || cur.tex); if (!A || !tx || !tx.image || !tx.image.data) return;
  const px = tx.image.data;
  if (T3S.px !== px) { T3S.px = px; T3S.saved = null; }
  if (!on) { if (T3S.saved) { for (const [i, a] of T3S.saved) px[i * 4 + 3] = a; T3S.saved = null; tx.needsUpdate = true; } return; }
  const cols = A.w / 256, [u0, v0, u1, v1] = h.rect, sv = T3S.saved || new Map(); let n = 0;
  A.tiles.forEach((t, ti) => {
    if (t.page !== h.page || t.bpp !== h.bpp || t.cx !== h.cx || t.cy !== h.cy) return;
    const ox = (ti % cols) * 256, oy = Math.floor(ti / cols) * 256;
    for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
      const i = (oy + v) * A.w + ox + u; if (!px[i * 4 + 3]) continue;
      const w = h.wall(u, v), ex = (w[0] - h.ctr[0]) / h.r[0], ey = (w[1] - h.ctr[1]) / h.r[1]; if (ex * ex + ey * ey > 1) continue;
      if (!sv.has(i)) sv.set(i, px[i * 4 + 3]); px[i * 4 + 3] = 0; n++;
    }
  });
  T3S.saved = sv; if (n) tx.needsUpdate = true;
}

function t3Drop() { for (const g of Object.values(T3S.grp)) if (g.parent) g.parent.remove(g); }
function t3Apply() {
  if (typeof cur === 'undefined' || typeof root === 'undefined') return;
  const id = cur && cur.kind === 'cat' && cur.d && cur.d.id, P = id && T3.rooms[id], on = !!P && t3On();
  if (P) t3Hole(P.hole, on);
  for (const [k, g] of Object.entries(T3S.grp)) if (k !== id && g.parent) g.parent.remove(g);
  if (!on) { if (T3S.grp[id] && T3S.grp[id].parent) T3S.grp[id].parent.remove(T3S.grp[id]); return; }
  const g = T3S.grp[id];
  if (g) { if (g.parent !== root) root.add(g); return; }
  if (!T3S.load[id]) T3S.load[id] = t3Build(P).then(g => { T3S.grp[id] = g; t3Apply(); }).catch(e => { console.warn('tunnel3d', e); T3S.load[id] = null; });
}
if (typeof modelLeaveRoom !== 'undefined') modelLeaveRoom.push(t3Drop);
if (typeof document !== 'undefined') {
  const e = document.getElementById('tunnel3d');
  if (e) { try { const v = localStorage.getItem('tunnel3d'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('tunnel3d', e.checked ? '1' : '0'); } catch (x) {} t3Apply(); }); }
}
