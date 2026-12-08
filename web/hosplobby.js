// NOT THE GAME (option hospLobby "hospital lobby behind the glass doors", F10 Visual enhancements, default on; user
// 2026-11-24 on 7/12A (stage 7 room 3, Street Area) at the Central Hospital entrance: "add hospital interior from stage 12
// room 0 behind the glass doors please, make sure it doesn't break anything, if fake interior is needed, let it be fake").
// What the game does (measured): 7/12A models the doors as glass (tile 24, flags 6 = semi-transparent, abr 0, faces
// 566-589 in the plane z 5000, x -7000..-3000, y -500..-3500) and, behind them, a short stand-in vestibule: a box of
// floor (tile 29, y -500), two side walls (tile 30, x -7000 / -3000) and a ceiling (tile 31, y -3500), z 5000..9000,
// faces 1100-1119. The door (12A transition 1, marker -5004,0,3448) leads to 12/0 = ROOM_C_000, the hospital lobby, whose
// own entrance is the same glass: tile 27, flags 6, plane z -8000, x -6000..-2000, y 0..-3000 (4000 x 3000 as in 12A,
// facing the same way, the lobby on +z), with a stand-in outside box behind it (tile 30, z -10500..-8000).
// Placement (from the doors, not tuned): the two glass planes coincide under (x - 1000, y - 500, z + 13000).
// What this does: every 12/0 face north of its glass (z > -8000: 1114 of 1144; its glass and outside box left out) drawn
// in 12A with 12/0's own atlas, vertex colours, OT layers and its 16 semi-transparent faces (abr 0: STP texels 50%),
// seen ONLY through 12A's glass: a stencil portal (bit 0x40; the room uses 1/2/6, walltop windows 0x80) - 1) mark where
// the glass is the front surface, 2) reset depth to far there, 3) draw the lobby there, 4) clear the bit. The lobby is
// 17600 wide and would otherwise show past the hospital facade. The stand-in vestibule is collapsed while on. 12A's glass
// (its blended pass draws later, in the transparent list) still lies over the lobby, so the doors read as glass.
// Off: removed, the vestibule back (exactly the game).
const HL = {room: 'ROOM_7_12A', src: 'ROOM_C_000', off: [-1000, -500, 13000], zMin: -7995,
  glass: {tile: 24, z: 5000, x: [-7000, -3000], y: [-3500, -500]},
  hide: {tiles: [29, 30, 31], lo: [-7000, -3500, 5000], hi: [-3000, -500, 9000]}, SB: 0x40, ro: 200};
const HLS = {grp: null, load: null, hid: null};
function hlOn() { const e = typeof document !== 'undefined' && document.getElementById('hospLobby'); return e ? e.checked : true; }

function hlPosed(d, c, off) {
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], m = d.rest[c[3]] || I, o = off || [0, 0, 0];
  return [m[0] * c[0] + m[1] * c[1] + m[2] * c[2] + m[9] + o[0], m[3] * c[0] + m[4] * c[1] + m[5] * c[2] + m[10] + o[1],
          m[6] * c[0] + m[7] * c[1] + m[8] * c[2] + m[11] + o[2]];
}

// the portal passes: Hs = the host glass triangles (game coords, the room's own winding = its front)
function hlHole(Hs, pass) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Hs), 3));
  const M = new THREE.ShaderMaterial({side: pass === 4 ? THREE.DoubleSide : THREE.FrontSide, colorWrite: false,
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  ${pass === 2 ? 'gl_FragDepthEXT = 1.0;' : ''}
  gl_FragColor = vec4(0.0);
}`});
  // userData.otl: catalog_view.js otlSweep leaves the stencil of these alone (walltop.js has the story)
  M.userData.otl = 1; M.fog = false;
  M.stencilWrite = true; M.stencilWriteMask = HL.SB; M.stencilRef = HL.SB;
  if (pass === 1) { M.depthWrite = false; M.stencilFunc = THREE.AlwaysStencilFunc; M.stencilZPass = THREE.ReplaceStencilOp; }
  else if (pass === 2) { M.depthFunc = THREE.AlwaysDepth; M.depthWrite = true; M.stencilWriteMask = 0; M.stencilFunc = THREE.EqualStencilFunc; M.stencilFuncMask = HL.SB; }
  else { M.depthTest = false; M.depthWrite = false; M.stencilFunc = THREE.EqualStencilFunc; M.stencilFuncMask = HL.SB; M.stencilZPass = THREE.ZeroStencilOp; }
  const o = new THREE.Mesh(g, M); o.frustumCulled = false; o.raycast = () => {};
  o.renderOrder = HL.ro + (pass === 4 ? 3 : pass - 1); o.name = 'hospLobby-hole' + pass; return o;
}
function hlMask(M) {
  M.userData.otl = 1; M.stencilWrite = true; M.stencilWriteMask = 0; M.stencilRef = HL.SB;
  M.stencilFunc = THREE.EqualStencilFunc; M.stencilFuncMask = HL.SB;
}

async function hlBuild() {
  const [d, bin] = await Promise.all([fetch(`models/${HL.src}.json`).then(r => r.json()),
                                      fetch(`models/${HL.src}.bin`).then(r => r.arrayBuffer())]);
  const A = d.atlas, cols = A.w / 256;
  const tx = new THREE.DataTexture(new Uint8Array(bin, 0, A.w * A.h * 4), A.w, A.h, THREE.RGBAFormat);
  tx.magFilter = THREE.NearestFilter; tx.minFilter = THREE.NearestFilter; tx.flipY = false; tx.needsUpdate = true;
  const C = [];
  for (let i = 0; i < d.corners.length; i += 3) {
    const p = [0, 1, 2].map(k => hlPosed(d, d.corners[i + k], HL.off));
    if (Math.max(p[0][2], p[1][2], p[2][2]) - HL.off[2] <= HL.zMin) continue;   // its glass and the outside stand-in
    for (let k = 0; k < 3; k++) C.push(p[k].concat(d.corners[i + k].slice(3)));
  }
  // OT classes and inlay layers, as loadCat (catalog_view.js) and nearroom.js
  const otOf = {}; (d.sections || []).forEach(s => { for (let c = s.base; c < s.base + s.n; c++) otOf[c] = s.ot; });
  const otMin = Math.min.apply(null, Object.values(otOf).concat([0]));
  const nf = C.length / 3, layer = new Float32Array(nf), qa = new Int32Array(nf).fill(-1);
  const vk = []; for (let f = 0; f < nf; f++) vk.push([0, 1, 2].map(k => C[f * 3 + k].slice(0, 3).map(Math.round).join(',')));
  for (let f = 0; f + 1 < nf; f++)
    if (vk[f + 1][0] === vk[f][2] && vk[f + 1][1] === vk[f][1] && vk[f + 1][2] !== vk[f][0] &&
        C[f * 3 + 3][8] === C[f * 3][8] && C[f * 3 + 3][14] === C[f * 3][14]) { qa[f] = qa[f + 1] = f; f++; }
  if (typeof catInlays === 'function') catInlays(C, nf, qa, otOf, layer);
  const geo = fs => {
    const n = fs.length * 3, P = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3), otb = new Float32Array(n);
    fs.forEach((f, t) => { for (let j = 0; j < 3; j++) {
      const c = C[f * 3 + j], i = t * 3 + j;
      P[i * 3] = c[0]; P[i * 3 + 1] = c[1]; P[i * 3 + 2] = c[2];   // game coords: root carries the (x, -y, -z) flip
      if (c[8] >= 0) { uv[i * 2] = ((c[8] % cols) * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(c[8] / cols) * 256 + c[10] + 0.5) / A.h; }
      col[i * 3] = c[11] / 128; col[i * 3 + 1] = c[12] / 128; col[i * 3 + 2] = c[13] / 128;
      const ot = otOf[c[3]]; otb[i] = (ot === undefined ? 0 : ot - otMin) + Math.min(layer[f], 3) * 0.5;
    } });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('otb', new THREE.BufferAttribute(otb, 1));
    return g;
  };
  const ots = typeof otShader === 'function' ? otShader(true) : undefined;
  const all = [], semi = [];
  for (let f = 0; f < nf; f++) { all.push(f); if (C[f * 3][14] & 4) semi.push(f); }
  // opaque: every face; a semi-transparent face's non-STP texels draw opaque (alpha 1), its STP texels (alpha 0.5) are
  // left to the blended pass, as catalog_view.js does for room faces
  const semiSet = new Set(semi);
  const op = all.filter(f => !semiSet.has(f)), grp = new THREE.Group(); grp.name = 'hospLobby';
  const mk = (fs, extra, ro, key) => {
    const M = new THREE.MeshBasicMaterial(Object.assign({map: tx, vertexColors: true, side: THREE.FrontSide, onBeforeCompile: ots,
      customProgramCacheKey: () => key}, extra));
    hlMask(M); const m = new THREE.Mesh(geo(fs), M); m.frustumCulled = false; m.raycast = () => {}; m.renderOrder = ro; return m;
  };
  grp.add(mk(op, {alphaTest: 0.01}, HL.ro + 2, 'hlop'));
  if (semi.length) {
    grp.add(mk(semi, {alphaTest: 0.75}, HL.ro + 2, 'hlst'));
    // the blended pass stays in the opaque list (transparent: false) so it draws inside the portal, before pass 4;
    // CustomBlending keeps the blend on a non-transparent material (abr 0 = 0.5 back + 0.5 front)
    const b = mk(semi, {transparent: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation}, HL.ro + 2.5, 'hlbl');
    b.material.onBeforeCompile = sh => { if (ots) ots(sh); sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>',
      'if (diffuseColor.a < 0.25 || diffuseColor.a > 0.75) discard; diffuseColor.a = 0.5;'); };
    grp.add(b);
  }
  grp.userData = {faces: nf, semi: semi.length};
  return grp;
}

// the host glass triangles, posed as the room is now (the portal is exactly the glass)
function hlGlass() {
  const Cc = cur.d.corners, G = HL.glass, H = [];
  for (let i = 0; i < Cc.length; i += 3) {
    if (Cc[i][8] !== G.tile || !(Cc[i][14] & 4)) continue;
    const p = [0, 1, 2].map(k => hlPosed(cur.d, Cc[i + k]));
    if (!p.every(q => Math.abs(q[2] - G.z) < 2 && q[0] >= G.x[0] - 1 && q[0] <= G.x[1] + 1 && q[1] >= G.y[0] - 1 && q[1] <= G.y[1] + 1)) continue;
    for (const q of p) H.push(q[0], q[1], q[2]);
  }
  return H;
}

// the stand-in vestibule: collapsed in the room meshes while on (as nearroom.js nrHide; indexed roomopt meshes in the
// index, each attribute once - several overlay meshes share the room's position attribute)
function hlHide(on) {
  const h = HLS.hid;
  if (h && !on) {
    HLS.hid = null;
    if (typeof catShowFrame === 'function' && cur && cur.kind === 'cat' && cur.d && cur.d.id === HL.room) catShowFrame();
    else for (const [attr, i, v] of h.saved) { attr.array.set(v, i); attr.needsUpdate = true; }
    for (const [attr, i, v, ix] of h.saved) if (ix) { attr.array.set(v, i); attr.needsUpdate = true; }
  }
  if (!on || HLS.hid) return;
  const Cc = cur.d.corners, R = HL.hide, key = p => p.map(v => Math.round(v)).join(','), want = new Set();
  for (let i = 0; i < Cc.length; i += 3) {
    if (!R.tiles.includes(Cc[i][8])) continue;
    const P = [0, 1, 2].map(k => hlPosed(cur.d, Cc[i + k]));
    if (!P.every(q => [0, 1, 2].every(k => q[k] >= R.lo[k] - 1 && q[k] <= R.hi[k] + 1))) continue;
    want.add(P.map(p => key([p[0], -p[1], -p[2]])).sort().join('|'));
  }
  const saved = [], v = new THREE.Vector3(), seen = new Set();
  root.traverse(o => {
    if (!o.isMesh || !o.userData.cs) return;
    const pa = o.geometry.attributes.position, ix = o.geometry.index, src = ix || pa;
    if (seen.has(src)) return; seen.add(src);
    o.updateWorldMatrix(true, false);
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
  if (saved.length) HLS.hid = {saved, want: want.size};   // none found (room meshes not built yet): next apply
}
// catShowFrame re-poses every room corner each frame (catalog_view.js): collapse the saved triangles again after it
function hlRepose() {
  const h = HLS.hid; if (!h) return;
  for (const [attr, i, , ix] of h.saved) {
    if (ix) continue;
    const A = attr.array; for (let j = 3; j < 9; j++) A[i + j] = A[i + j % 3]; attr.needsUpdate = true;
  }
}

function hlApply() {
  if (typeof cur === 'undefined' || typeof root === 'undefined') return;
  const here = !!(cur && cur.kind === 'cat' && cur.d && cur.d.id === HL.room), on = hlOn() && here;
  if (here) hlHide(on);
  const g = HLS.grp;
  if (!on) { if (g && g.parent) g.parent.remove(g); return; }
  if (g) {
    if (!g.userData.holes) {   // the portal follows this room load's glass
      const H = hlGlass(); if (!H.length) return;
      g.userData.holes = [1, 2, 4].map(p => hlHole(H, p)); g.add(...g.userData.holes);
    }
    if (g.parent !== root) root.add(g); return;
  }
  if (!HLS.load) HLS.load = hlBuild().then(gg => { HLS.grp = gg; hlApply(); })
    .catch(e => { console.warn('hospLobby', e); HLS.load = null; });
}
if (typeof modelLeaveRoom !== 'undefined') modelLeaveRoom.push(() => {
  HLS.hid = null;   // the room mesh goes with the room
  const g = HLS.grp; if (g) { if (g.parent) g.parent.remove(g);
    if (g.userData.holes) { for (const h of g.userData.holes) { g.remove(h); h.geometry.dispose(); h.material.dispose(); } g.userData.holes = null; } }
});
if (typeof document !== 'undefined') {
  const e = document.getElementById('hospLobby');
  if (e) { try { const v = localStorage.getItem('hospLobby'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('hospLobby', e.checked ? '1' : '0'); } catch (x) {} hlApply(); }); }
}
