// NOT THE GAME (option mansion3d "real mansion beyond the gate", F10 Lighting and effects, default on; user 2026-11-12 on
// 2/000: "can you try and place the real mansion there from stage 2 room 05F as an option").
// What the game does (measured): 2/000 shows the mansion as one painted backdrop, tile 20 (page 15 CLUT 560,480), 12 faces
// on the quad x -32000 (file coords). The real building is modelled in ROOM_2_05F, the courtyard behind the iron gate.
// Placement (measured, not tuned): both rooms model the same side gate, tile 14/480 in each: 2/000 tile 18 at x -13200,
// z -3750..-2250; 05F tile 16 at x 8900, z -14250..-12750 (file coords), and 05F door 0 leads to 2/000 zone 3 at that
// gate. Same orientation, so 05F maps into 2/000 by (x - 22100, y, z + 10500). The mansion then lands at x -48000..-36000,
// z -3000..24000, behind the painted quad (centre z 7500), as the picture shows it.
// What this does: the 05F faces wholly west of its side gate (x < 8900: the mansion and the courtyard; 1130 of 1579
// faces) are drawn in 2/000 with 05F's own atlas and vertex colours, the room's OT depth bias and inlay layers (windows
// on the walls), as loadCat builds them; the painted backdrop's tile goes to alpha 0 so it no longer covers them.
// Off: the group is removed and the backdrop's texels go back (exactly the game).
const M3 = {room: 'ROOM_2_000', src: 'ROOM_2_05F', off: [-22100, 0, 10500], gateX: -13200,
            hide: {page: 15, bpp: 0, cx: 560, cy: 480}};
const M3S = {grp: null, load: null, saved: null, px: null};
function m3On() { const e = typeof document !== 'undefined' && document.getElementById('mansion3d'); return e ? e.checked : true; }

async function m3Build() {
  const [d, bin] = await Promise.all([fetch(`models/${M3.src}.json`).then(r => r.json()),
                                      fetch(`models/${M3.src}.bin`).then(r => r.arrayBuffer())]);
  const A = d.atlas, cols = A.w / 256, I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  const tx = new THREE.DataTexture(new Uint8Array(bin, 0, A.w * A.h * 4), A.w, A.h, THREE.RGBAFormat);
  tx.magFilter = THREE.NearestFilter; tx.minFilter = THREE.NearestFilter; tx.flipY = false; tx.needsUpdate = true;
  // posed corners (the rest pose: both rooms are static)
  const posed = (dd, c, off) => { const m = dd.rest[c[3]] || I;
    return [m[0] * c[0] + m[1] * c[1] + m[2] * c[2] + m[9] + off[0], m[3] * c[0] + m[4] * c[1] + m[5] * c[2] + m[10] + off[1],
            m[6] * c[0] + m[7] * c[1] + m[8] * c[2] + m[11] + off[2]]; };
  const host = m3Faces(cur.d, c => posed(cur.d, c, [0, 0, 0]), f => !m3IsHide(cur.d.atlas.tiles[f.t]));
  // every 05F face, less the ones 2/000 models itself: both rooms model the ground, walls and gate where they meet,
  // exactly coplanar (measured: plane distance 0-1). Covered (>= 95% of the face under a 2/000 face) = dropped;
  // partly covered = kept, drawn behind (cov: OT bias -1; the log depth buffer ignores polygonOffset) so 2/000's own face
  // wins the overlap and nothing is left open.
  const C = [], cov = [];
  for (const f of m3Faces(d, c => posed(d, c, M3.off), () => true)) {
    const k = f.n ? m3Cover(f, host) : 0;
    // beyond the gate 05F models the path that 2/000 is: only its ground is kept, where 2/000 has none (the strip between
    // the courtyard fence and 2/000's chain-link fence); its rocks and fences there would stand inside 2/000
    if (f.lo[0] >= M3.gateX - 1 && !(f.n && Math.abs(f.n[1]) > 0.9)) continue;
    // inside the courtyard (west of the gate) 05F's own ground wins: 2/000's ground there fades to dark at its edge
    // and left a dark patch in the grass; beyond the gate 2/000 wins
    const west = (f.lo[0] + f.hi[0]) / 2 < M3.gateX;
    if (!west && k >= 0.95) continue;
    for (let j = 0; j < 3; j++) C.push(f.p[j].concat(d.corners[f.i * 3 + j].slice(3)));
    cov.push(k > 0.001 ? (west ? 1 : -1) : 0);
  }
  // the room's OT classes and inlay layers, as loadCat (catalog_view.js)
  const otOf = {}; (d.sections || []).forEach(s => { for (let c = s.base; c < s.base + s.n; c++) otOf[c] = s.ot; });
  const otMin = Math.min.apply(null, Object.values(otOf).concat([0]));
  const nf = C.length / 3, layer = new Float32Array(nf), qa = new Int32Array(nf).fill(-1);
  const vk = []; for (let f = 0; f < nf; f++) vk.push([0, 1, 2].map(k => C[f * 3 + k].slice(0, 3).map(Math.round).join(',')));
  for (let f = 0; f + 1 < nf; f++)
    if (vk[f + 1][0] === vk[f][2] && vk[f + 1][1] === vk[f][1] && vk[f + 1][2] !== vk[f][0] &&
        C[f * 3 + 3][8] === C[f * 3][8] && C[f * 3 + 3][14] === C[f * 3][14]) { qa[f] = qa[f + 1] = f; f++; }
  if (typeof catInlays === 'function') catInlays(C, nf, qa, otOf, layer);
  const grp = new THREE.Group(); grp.name = 'mansion3d';
  for (const back of [false, true]) {
    const sel = []; for (let f = 0; f < nf; f++) if ((cov[f] < 0) === back) sel.push(f);
    if (!sel.length) continue;
    const n = sel.length * 3, P = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3), otb = new Float32Array(n);
    sel.forEach((f, s) => { for (let j = 0; j < 3; j++) {
      const c = C[f * 3 + j], i = s * 3 + j;
      P[i * 3] = c[0]; P[i * 3 + 1] = c[1]; P[i * 3 + 2] = c[2];
      if (c[8] >= 0) { uv[i * 2] = ((c[8] % cols) * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(c[8] / cols) * 256 + c[10] + 0.5) / A.h; }
      col[i * 3] = c[11] / 128; col[i * 3 + 1] = c[12] / 128; col[i * 3 + 2] = c[13] / 128;   // every face is textured unlit (flags 2)
      const ot = otOf[c[3]]; otb[i] = back ? -1 : cov[f] > 0 ? 5 : (ot === undefined ? 0 : ot - otMin) + Math.min(layer[f], 3) * 0.5;
    } });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('otb', new THREE.BufferAttribute(otb, 1));
    g.computeVertexNormals();
    const mat = new THREE.MeshBasicMaterial({map: tx, vertexColors: true, alphaTest: 0.01, side: THREE.FrontSide,
      onBeforeCompile: typeof otShader === 'function' ? otShader(true) : undefined, customProgramCacheKey: () => 'otbc1'});
    const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.name = back ? 'mansion3d-under' : 'mansion3d';
    grp.add(mesh);
  }
  grp.userData = {faces: nf, dropped: d.corners.length / 3 - nf, under: cov.filter(v => v < 0).length, over: cov.filter(v => v > 0).length, inlays: Array.from(layer).filter(v => v > 0).length};
  return grp;
}

// triangles of a room: posed corners, plane, tile
function m3Faces(dd, pos, keep) {
  const out = [];
  for (let i = 0; i < dd.corners.length; i += 3) {
    const p = [0, 1, 2].map(k => pos(dd.corners[i + k])), f = {i: i / 3, p, t: dd.corners[i][8], n: null};
    if (!keep(f)) continue;
    const u = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]], v = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], L = Math.hypot(n[0], n[1], n[2]);
    if (L > 1e-6) { f.n = n.map(x => x / L); f.d = f.n[0] * p[0][0] + f.n[1] * p[0][1] + f.n[2] * p[0][2]; }
    f.lo = [0, 1, 2].map(j => Math.min(p[0][j], p[1][j], p[2][j])); f.hi = [0, 1, 2].map(j => Math.max(p[0][j], p[1][j], p[2][j]));
    out.push(f);
  }
  return out;
}
function m3IsHide(t) { const h = M3.hide; return t && t.page === h.page && t.bpp === h.bpp && t.cx === h.cx && t.cy === h.cy; }
// share of face f lying on a coplanar host face (largest single overlap, in the plane's dominant projection)
function m3Cover(f, host) {
  const ax = Math.abs(f.n[0]) > Math.abs(f.n[1]) ? (Math.abs(f.n[0]) > Math.abs(f.n[2]) ? 0 : 2) : (Math.abs(f.n[1]) > Math.abs(f.n[2]) ? 1 : 2);
  const ks = [0, 1, 2].filter(j => j !== ax), pr = p => p.map(q => [q[ks[0]], q[ks[1]]]);
  const ar = P => { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - a[1] * b[0]; } return s / 2; };
  const A = pr(f.p), aa = Math.abs(ar(A)); if (aa < 1e-6) return 0;
  let best = 0;
  for (const h of host) {
    if (!h.n || Math.abs(f.n[0] * h.n[0] + f.n[1] * h.n[1] + f.n[2] * h.n[2]) < 0.9) continue;
    if (h.lo[0] > f.hi[0] + 1 || h.hi[0] < f.lo[0] - 1 || h.lo[1] > f.hi[1] + 1 || h.hi[1] < f.lo[1] - 1 || h.lo[2] > f.hi[2] + 1 || h.hi[2] < f.lo[2] - 1) continue;
    if (Math.max(...h.p.map(q => Math.abs(f.n[0] * q[0] + f.n[1] * q[1] + f.n[2] * q[2] - f.d))) > 150) continue;
    let Cl = pr(h.p); if (ar(Cl) < 0) Cl = Cl.reverse();
    let out = A;   // Sutherland-Hodgman: f clipped by h
    for (let i = 0; i < 3 && out.length; i++) {
      const a = Cl[i], b = Cl[(i + 1) % 3], side = q => (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
      const inp = out; out = [];
      for (let j = 0; j < inp.length; j++) {
        const P = inp[j], Q = inp[(j + 1) % inp.length], sp = side(P), sq = side(Q);
        if (sp >= -1e-6) out.push(P);
        if ((sp >= -1e-6) !== (sq >= -1e-6)) { const t = sp / (sp - sq); out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]); }
      }
    }
    if (out.length >= 3) best = Math.max(best, Math.abs(ar(out)) / aa);
  }
  return best;
}

// the painted backdrop's tile in the current room's atlas: alpha 0 while on, the saved alpha back when off
function m3Backdrop(on) {
  const A = cur && cur.d && cur.d.atlas, tx = cur && (cur.srcTex || cur.tex); if (!A || !tx || !tx.image || !tx.image.data) return;
  const px = tx.image.data;
  if (M3S.px !== px) { M3S.px = px; M3S.saved = null; }
  if (!on) { if (M3S.saved) { for (const [i, a] of M3S.saved) px[i * 4 + 3] = a; M3S.saved = null; tx.needsUpdate = true; } return; }
  const cols = A.w / 256, h = M3.hide, sv = M3S.saved || new Map(); let n = 0;
  A.tiles.forEach((t, ti) => {
    if (t.page !== h.page || t.bpp !== h.bpp || t.cx !== h.cx || t.cy !== h.cy) return;
    const ox = (ti % cols) * 256, oy = Math.floor(ti / cols) * 256;
    for (let v = 0; v < 256; v++) for (let u = 0; u < 256; u++) {
      const i = (oy + v) * A.w + ox + u; if (!px[i * 4 + 3]) continue;
      if (!sv.has(i)) sv.set(i, px[i * 4 + 3]); px[i * 4 + 3] = 0; n++;
    }
  });
  M3S.saved = sv; if (n) tx.needsUpdate = true;
}

function m3Apply() {
  if (typeof cur === 'undefined' || typeof root === 'undefined') return;
  const here = cur && cur.kind === 'cat' && cur.d && cur.d.id === M3.room, on = here && m3On();
  if (here) m3Backdrop(on);
  if (!on) { if (M3S.grp && M3S.grp.parent) M3S.grp.parent.remove(M3S.grp); return; }
  if (M3S.grp) { if (M3S.grp.parent !== root) root.add(M3S.grp); return; }
  if (!M3S.load) M3S.load = m3Build().then(g => { M3S.grp = g; m3Apply(); }).catch(e => { console.warn('mansion3d', e); M3S.load = null; });
}
if (typeof modelLeaveRoom !== 'undefined') modelLeaveRoom.push(() => { if (M3S.grp && M3S.grp.parent) M3S.grp.parent.remove(M3S.grp); });
if (typeof document !== 'undefined') {
  const e = document.getElementById('mansion3d');
  if (e) { try { const v = localStorage.getItem('mansion3d'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('mansion3d', e.checked ? '1' : '0'); } catch (x) {} m3Apply(); }); }
  const s = document.getElementById('skyCut');   // skyCut off puts the backdrop's alpha back: hide it again
  if (s) s.addEventListener('change', () => m3Apply());
}
