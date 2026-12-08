// NOT THE GAME - the Tyrant mod model (index.html "Tyrant mod model", off by default; user 2026-10-12: "create a model
// where the two halves of the tyrant can act as one body in sync with the animations merged, as a mod ... edit the
// merged version in Blender"). In place of the game's two meshes (body OBJ_16 / OBJ_17 and legs TAIRANT / TAIRANTB) it
// draws mods/tyrant/<variant>_edited.glb, the user's remodel (remodel-lab/tools/retarget.py transfer), or else
// <variant>_onebody.glb (tools/export_tyrant_onebody.py; mods/tyrant/README.md). It is driven by what the viewer draws
// this frame, in every mode (viewer clips, room actors, game mode):
//   joint coord_k = the body's drawn coordinate k (events.js actorPose), joint legs = the legs' drawn placement
//   (viewer.js pose, coordinate 0 x the legs mesh's own matrix: gamevm.js gvmAttBlend honours r16OneBody), and the leg
//   shape keys = least squares of the legs' drawn MIMe vertices against the onebody GLB's targets (pose_NNN, the
//   MIMe poses in game vertex order). GLB units: 1 = 1000 game units, axes game x, -y, -z (README).
// The game's meshes are hidden by layer mask while the mod draws, and restored when it is off.
const TYMOD = {files: {}, insts: new Set()};
const TYMOD_VAR = {'0x16 + TAIRANT 0x72': 'TYRANT_16', '0x17 + TAIRANT 0x72': 'TYRANT_17',
  '0x17 + TAIRANTB 0x76 (stage 16 room 10)': 'TYRANT_17B'};
const TYMOD_SINV = new THREE.Matrix4().makeScale(1000, -1000, -1000);   // GLB -> game units and axes
function tyModOn() { const el = document.getElementById('tyMod'); return !!(el && el.checked); }

// the drawn pose, recorded as it is made
(function () {
  const pose0 = window.pose, actorPose0 = window.actorPose;
  window.pose = function (mesh, mats, V, idx) {
    pose0(mesh, mats, V, idx);
    const u = mesh.userData;
    if (u.tyKey) { u.tyM0 = Float32Array.from(mats[0]); u.tyV = V ? Float32Array.from(V) : null; u.tyN = (u.tyN || 0) + 1; }
    if (u.tyBody) {                        // the Model tab's body: coordinate k = mats[k] (viewer.js showFrame)
      const M = u.tyMats || (u.tyMats = new Float32Array(8 * 12));
      for (let k = 0; k < 8 && k < mats.length; k++) M.set(mats[k], k * 12);
    }
  };
  if (actorPose0) window.actorPose = function (a) {
    actorPose0(a);
    if (!a.meta || (a.meta.id !== 'OBJ_16' && a.meta.id !== 'OBJ_17')) return;
    const PF = a.pfade ? pfadeAll(a) : null, M = a.tyMats || (a.tyMats = new Float32Array(8 * 12));
    for (let k = 0; k < 8; k++) M.set(PF ? PF.subarray(k * 12, k * 12 + 12) : actorCoordMat(a, k), k * 12);
    a.tyOff = [a.fxc || 0, 0, (a.fzo || 0) + (a.fzc || 0)];
  };
})();

function tyM12(m, off) {               // 12 floats [r00..r22, tx, ty, tz] (rows) -> Matrix4
  return new THREE.Matrix4().set(m[0], m[1], m[2], m[9] + (off ? off[0] : 0), m[3], m[4], m[5], m[10] + (off ? off[1] : 0),
    m[6], m[7], m[8], m[11] + (off ? off[2] : 0), 0, 0, 0, 1);
}

// the shape-key basis: each target of the onebody legs mesh in game vertex order, and the least-squares solver
function tyBasis(gltf, key) {
  let legs = null;
  gltf.scene.traverse(o => { if (o.isSkinnedMesh && o.name === 'legs_mesh') legs = o; });
  const d = window.TYRANT && TYRANT[key];
  if (!legs || !d) return null;
  const g = legs.geometry, P = g.attributes.position, T = g.morphAttributes.position || [], K = T.length;
  const bi = legs.skeleton.bones.findIndex(b => b.name === 'legs');
  const toGame = new THREE.Matrix4().multiplyMatrices(TYMOD_SINV, legs.skeleton.boneInverses[bi]);   // bind -> legs local
  const toGameR = new THREE.Matrix3().setFromMatrix4(toGame);
  const base = d.legs.verts, nv = base.length, src = new Int32Array(P.count), v = new THREE.Vector3();
  let worst = 0;
  for (let i = 0; i < P.count; i++) {
    v.fromBufferAttribute(P, i).applyMatrix4(toGame);
    let bj = 0, bd = Infinity;
    for (let j = 0; j < nv; j++) { const e = (base[j][0] - v.x) ** 2 + (base[j][1] - v.y) ** 2 + (base[j][2] - v.z) ** 2; if (e < bd) { bd = e; bj = j; } }
    src[i] = bj; worst = Math.max(worst, Math.sqrt(bd));
  }
  // At (K x 3 nv): target k's delta at game vertex j (game units), from the first GLB vertex on it
  const n3 = 3 * nv, At = new Float64Array(K * n3), nrm = new Float64Array(K), have = new Uint8Array(nv);
  for (let i = 0; i < P.count; i++) {
    const j = src[i]; if (have[j]) continue; have[j] = 1;
    for (let k = 0; k < K; k++) {
      v.fromBufferAttribute(T[k], i);
      if (!g.morphTargetsRelative) v.sub(new THREE.Vector3().fromBufferAttribute(P, i));
      v.applyMatrix3(toGameR);
      At[k * n3 + 3 * j] = v.x; At[k * n3 + 3 * j + 1] = v.y; At[k * n3 + 3 * j + 2] = v.z;
    }
  }
  // three.js r128 draws at most 8 morph targets per mesh (WebGLMorphtargets keeps the 8 largest influences), and a dense
  // least-squares fit spreads a frame over ~90 of the 103 poses (measured 16/10 clip 0: top 8 alone miss by 82 units).
  // The game's MIMe has at most 4 live keys a frame, so the fit is sparse, at most 8 poses (tySolve).
  for (let k = 0; k < K; k++) { let s = 0; for (let r = 0; r < n3; r++) s += At[k * n3 + r] ** 2; nrm[k] = Math.sqrt(s); }
  const Gm = new Float64Array(K * K);                  // Gram matrix: any subset's least squares needs only Gm and At dv
  for (let a = 0; a < K; a++) for (let b = a; b < K; b++) {
    let s = 0; const oa = a * n3, ob = b * n3; for (let r = 0; r < n3; r++) s += At[oa + r] * At[ob + r];
    Gm[a * K + b] = Gm[b * K + a] = s;
  }
  const B = {K, nv, base, At, nrm, Gm, c: new Float64Array(K), w: new Float64Array(K), r: new Float64Array(n3), match: worst, err: 0, used: 0};
  // check: every pose on its own must come back as itself (vertex error, game units)
  let err = 0;
  const dv = new Float64Array(n3);
  for (let k = 0; k < K; k++) { for (let r = 0; r < n3; r++) dv[r] = At[k * n3 + r]; tySolve(B, dv); err = Math.max(err, B.err); }
  B.selfErr = err;
  return B;
}
// dv: 3 nv game-unit deltas from the base -> B.w (at most TY_MAXK nonzero), B.err = worst vertex miss, B.used.
// Matching pursuit picks the wrong first pose on this basis (16/10 clip 3 frame 55: the frame is poses 9 + 10 at 0.75
// each, greedy took 8 others and missed by 94 units), so the search is: the best pair over all pairs, then add the pose
// that lowers the error most until the worst vertex is within TY_TOL, then swap poses in and out while that helps.
const TY_MAXK = 8, TY_TOL = 1.5;
function tyLsq(B, S, x) {                 // least squares on poses S from Gm and c -> x, returns the squared error drop
  const m = S.length, {K, Gm, c} = B, M = tyLsq.M || (tyLsq.M = new Float64Array(TY_MAXK * (TY_MAXK + 1)));
  const W = m + 1;
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < m; j++) M[i * W + j] = Gm[S[i] * K + S[j]];
    M[i * W + i] *= 1 + 1e-9; M[i * W + m] = c[S[i]];
  }
  for (let col = 0; col < m; col++) {
    let p = col; for (let i = col + 1; i < m; i++) if (Math.abs(M[i * W + col]) > Math.abs(M[p * W + col])) p = i;
    if (p !== col) for (let j = 0; j < W; j++) { const t = M[col * W + j]; M[col * W + j] = M[p * W + j]; M[p * W + j] = t; }
    const d = M[col * W + col]; if (!(Math.abs(d) > 1e-12)) return -Infinity;
    for (let i = col + 1; i < m; i++) { const f = M[i * W + col] / d; if (f) for (let j = col; j < W; j++) M[i * W + j] -= f * M[col * W + j]; }
  }
  for (let i = m - 1; i >= 0; i--) { let s = M[i * W + m]; for (let j = i + 1; j < m; j++) s -= M[i * W + j] * x[j]; x[i] = s / M[i * W + i]; }
  let drop = 0; for (let i = 0; i < m; i++) drop += x[i] * c[S[i]];
  return drop;
}
function tySolve(B, dv) {
  const {K, At, Gm, c, w, r} = B, n3 = dv.length, x = [], y = [];
  for (let k = 0; k < K; k++) { let s = 0; const o = k * n3; for (let i = 0; i < n3; i++) s += At[o + i] * dv[i]; c[k] = s; }
  const verr = (S, xs) => {
    r.set(dv);
    for (let i = 0; i < S.length; i++) { const o = S[i] * n3, v = xs[i]; for (let t = 0; t < n3; t++) r[t] -= v * At[o + t]; }
    let m = 0; for (let i = 0; i < n3; i += 3) m = Math.max(m, r[i] * r[i] + r[i + 1] * r[i + 1] + r[i + 2] * r[i + 2]);
    return Math.sqrt(m);
  };
  let S = [], drop = 0;
  w.fill(0); B.err = verr(S, x);
  if (B.err > TY_TOL) {
    // the best single pose or pair (closed form from Gm and c)
    for (let a = 0; a < K; a++) {
      const gaa = Gm[a * K + a]; if (!(gaa > 1e-9)) continue;
      const d1 = c[a] * c[a] / gaa; if (d1 > drop) { drop = d1; S = [a]; }
      for (let b = a + 1; b < K; b++) {
        const gbb = Gm[b * K + b], gab = Gm[a * K + b], det = gaa * gbb - gab * gab;
        if (!(det > 1e-9 * gaa * gbb)) continue;
        const xa = (gbb * c[a] - gab * c[b]) / det, xb = (gaa * c[b] - gab * c[a]) / det, d2 = xa * c[a] + xb * c[b];
        if (d2 > drop) { drop = d2; S = [a, b]; }
      }
    }
    drop = tyLsq(B, S, x); B.err = verr(S, x);
    for (let pass = 0; pass < 2 * TY_MAXK && B.err > TY_TOL; pass++) {
      let improved = false;
      // swap: replace one chosen pose with another while that lowers the error
      for (let i = 0; i < S.length; i++) for (let k = 0; k < K; k++) {
        if (S.includes(k)) continue;
        const T = S.slice(); T[i] = k;
        const d = tyLsq(B, T, y); if (d > drop * (1 + 1e-9) + 1e-9) { S = T; drop = d; improved = true; }
      }
      if (improved) { tyLsq(B, S, x); B.err = verr(S, x); if (B.err <= TY_TOL) break; }
      if (S.length >= TY_MAXK) { if (!improved) break; continue; }
      // add the pose that lowers the error most
      let bk = -1, bd = drop;
      for (let k = 0; k < K; k++) { if (S.includes(k)) continue; const d = tyLsq(B, S.concat(k), y); if (d > bd) { bd = d; bk = k; } }
      if (bk < 0) { if (!improved) break; continue; }
      S.push(bk); drop = tyLsq(B, S, x); B.err = verr(S, x);
    }
    for (let i = 0; i < S.length; i++) w[S[i]] = x[i];
  }
  B.used = S.length;
  return w;
}

// Console check: the sparse fit against every baked legs frame of a variant (tyrant_data.js LV), in game units.
// tyModCheck('0x17 + TAIRANTB 0x76 (stage 16 room 10)') once that variant's GLB has loaded.
function tyModCheck(key) {
  const f = TYMOD.files[key], d = window.TYRANT && TYRANT[key];
  if (!f || !f.basis || !d) return 'load the variant first (tick the mod and open a room with it)';
  const B = f.basis, nv = B.nv, dv = new Float64Array(3 * nv), E = [];
  let used = 0;
  for (const c of d.clips) {
    const LV = b64(c.LV, Int16Array), nf = LV.length / (3 * d.nlverts);
    for (let fr = 0; fr < nf; fr++) {
      const o = fr * d.nlverts * 3;
      for (let j = 0; j < nv; j++) for (let k = 0; k < 3; k++) dv[3 * j + k] = LV[o + 3 * j + k] - B.base[j][k];
      tySolve(B, dv); E.push(B.err); used = Math.max(used, B.used);
    }
  }
  E.sort((x, y) => x - y);
  const q = t => E[Math.min(E.length - 1, Math.floor(t * E.length))].toFixed(2);
  return `${f.name}: ${E.length} frames, legs vertex miss p50 ${q(0.5)} p99 ${q(0.99)} max ${E[E.length - 1].toFixed(2)} units, poses used max ${used}`;
}

function tyLoad(key) {
  const name = TYMOD_VAR[key]; if (!name) return null;
  const F = TYMOD.files;
  if (F[key]) return F[key];
  const f = F[key] = {name, ready: false};
  if (!THREE.GLTFLoader) { f.err = 'GLTFLoader missing'; return f; }
  const L = new THREE.GLTFLoader(), bust = '?t=' + Date.now();
  const get = u => new Promise((ok, no) => L.load(u + bust, ok, undefined, no));
  get('mods/tyrant/' + name + '_onebody.glb').then(base => {
    f.basis = tyBasis(base, key);
    return get('mods/tyrant/' + name + '_edited.glb').then(g => { f.gltf = g; f.edited = true; }, () => { f.gltf = base; f.edited = false; });
  }).then(() => {
    f.ready = !!f.basis;
    const B = f.basis;
    console.log('[tyrantmod] %s: %s, %d shape keys; legs vertex match %s units, pose self-check %s units', name,
      f.edited ? name + '_edited.glb' : name + '_onebody.glb', B ? B.K : 0, B ? B.match.toFixed(3) : '-', B ? B.selfErr.toFixed(3) : '-');
  }).catch(e => { f.err = String(e); console.warn('[tyrantmod] ' + name + ': ' + e); });
  return f;
}

// The mod is lit as the game lights an actor (events.js actorGteLight: GTE NCCS, three flat lights in GTE_L, back
// colour 0.25 or the actor's a.amb, colour matrix 0.376, times the face's colour code, floor and clamp at 255, texel x
// colour / 128), per vertex from the skinned normal, so it sits in the room like the game's meshes (MeshBasicMaterial,
// vertex colours). The GLB's own material is glTF PBR with an sRGB-tagged texture, which this viewer (linear output, linear
// game textures) drew about half as bright. The colour code comes from the GLB's _FACECODE (code / 128, the export's;
// 1.0 when a remodel has none).
// The Model tab draws the game's meshes with MeshLambertMaterial and the colour code as vertex colour, under the page's
// lights (viewer.js makeMesh): with lambert set, the mod does the same there.
function tyGteMaterial(o, amb, lambert) {
  const m0 = o.material, g = o.geometry;
  if (m0.userData.tyGte) return m0;
  if (!g.attributes.tyfacecode) {
    const fc = g.attributes._facecode;
    g.setAttribute('tyfacecode', fc || new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3));
    g.setAttribute('color', g.attributes.tyfacecode);
  }
  if (m0.map) { m0.map.encoding = THREE.LinearEncoding; m0.map.needsUpdate = true; }
  const opt = {map: m0.map, color: m0.color, alphaTest: m0.alphaTest, transparent: m0.transparent, side: m0.side,
    skinning: !!o.isSkinnedMesh, morphTargets: !!(g.morphAttributes.position && g.morphAttributes.position.length)};
  if (lambert) { const m = new THREE.MeshLambertMaterial(Object.assign(opt, {vertexColors: true})); m.userData.tyGte = true; return m; }
  const m = new THREE.MeshBasicMaterial(opt);
  m.userData.tyGte = true;
  m.onBeforeCompile = sh => {
    sh.uniforms.tyAmb = {value: amb};
    sh.uniforms.tyL = {value: GTE_L.map(r => new THREE.Vector3(r[0], r[1], r[2]))};
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec3 tyfacecode;
uniform vec3 tyAmb;
uniform vec3 tyL[3];
varying vec3 vTyCol;`)
      .replace('#include <skinbase_vertex>', `#include <skinbase_vertex>
  vec3 tyN = normal;
  #ifdef USE_SKINNING
    mat4 tySk = skinWeight.x * boneMatX + skinWeight.y * boneMatY + skinWeight.z * boneMatZ + skinWeight.w * boneMatW;
    tyN = (bindMatrixInverse * tySk * bindMatrix * vec4(tyN, 0.0)).xyz;
  #endif
  vec3 tyW = normalize(mat3(modelMatrix) * tyN);
  vec3 tyG = vec3(tyW.x, -tyW.y, -tyW.z);          // viewer world -> game axes (root scale 1, -1, -1)
  float tyS = max(0.0, dot(tyL[0], tyG)) + max(0.0, dot(tyL[1], tyG)) + max(0.0, dot(tyL[2], tyG));
  vTyCol = min(vec3(255.0), floor(tyfacecode * 128.0 * (tyAmb + 0.376 * tyS) + 1e-4)) / 128.0;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vTyCol;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  diffuseColor.rgb *= vTyCol;`);
  };
  return m;
}

function tyInst(a, f) {
  if (a.tyMod && a.tyMod.f === f) return a.tyMod;
  if (a.tyMod) tyDrop(a);
  const S = THREE.SkeletonUtils ? THREE.SkeletonUtils.clone(f.gltf.scene) : f.gltf.scene.clone(true);
  const holder = new THREE.Group(); holder.add(S); holder.userData.tyHolder = true;
  scene.add(holder);
  const bones = {}, morph = [];
  const amb = new THREE.Vector3(0.25, 0.25, 0.25), lam = !!(a.mesh.material && a.mesh.material.isMeshLambertMaterial);
  S.traverse(o => {
    if (o.isBone || /^coord_\d$|^legs$/.test(o.name)) bones[o.name] = o;
    if (o.isMesh) {
      o.frustumCulled = false;
      o.material = tyGteMaterial(o, amb, lam);
      if (o.morphTargetInfluences && o.morphTargetInfluences.length === f.basis.K) morph.push(o);
    }
  });
  const inst = a.tyMod = {f, holder, S, bones, morph, hidden: [], amb};
  TYMOD.insts.add(a);
  return inst;
}
function tyShowGame(inst) {             // give the game's meshes back their layers
  for (const [m, mask] of inst.hidden) m.layers.mask = mask;
  inst.hidden = [];
}
function tyHide(inst, m) {
  if (!m || inst.hidden.some(h => h[0] === m)) return;
  inst.hidden.push([m, m.layers.mask]); m.layers.mask = 0;
}
function tyDrop(a) {
  const inst = a.tyMod; if (!inst) return;
  tyShowGame(inst); if (inst.holder.parent) inst.holder.parent.remove(inst.holder);
  a.tyMod = null; TYMOD.insts.delete(a);
}
function tyShown(o) {                  // drawn: visible all the way up to the scene (a cleared room's actors are detached)
  for (; o; o = o.parent) { if (!o.visible) return false; if (o === scene) return true; }
  return false;
}

// the body actors and the legs mesh each one draws: room actors (rec16.js r16LegsAttach: v.r16legs), game mode
// (gamevm.js gvmAtt: the attachment's owner slot), the Model tab (viewer.js loadModel: meshes[0] body, meshes[1] legs,
// posed by showFrame)
// In game mode the owner slot is the room's own actor (evActors), which still holds its hidden room legs (r16legs): the
// game's legs win, or the room legs (hidden there) would fold the mod's legs away first each frame.
function tyPairs() {
  const by = new Map();
  if (typeof GVM !== 'undefined' && GVM.att && GVM.map) for (const o of GVM.att.values()) {
    const G = o.userData.legs, e = o.userData.e;
    if (!G || !e || !o.visible) continue;
    const own = GVM.map.get(e.k);
    if (own && own.mesh && own.tyMats) by.set(own, G.mesh);
  }
  if (typeof evActors !== 'undefined') for (const v of evActors) if (v.r16legs && v.mesh && v.tyMats && !by.has(v)) by.set(v, v.r16legs.mesh);
  if (typeof cur !== 'undefined' && cur && cur.kind === 'tyrant' && meshes[0] && meshes[0].userData.tyMats && meshes[1]) {
    const u = meshes[0].userData, A = u.tyAct || (u.tyAct = {mesh: meshes[0], tyOff: [0, 0, 0]});
    A.tyMats = u.tyMats; by.set(A, meshes[1]);
  }
  return [...by];
}

const TY_W = new THREE.Matrix4(), TY_P = new THREE.Matrix4(), TY_Z = new THREE.Matrix4().makeScale(1e-6, 1e-6, 1e-6);
function tyModTick() {
  const on = tyModOn(), seen = new Set();
  if (on) for (const [a, legs] of tyPairs()) {
    const key = legs.userData.tyKey, f = tyLoad(key);
    if (!f || !f.ready || !a.tyMats) continue;
    const inst = tyInst(a, f);
    seen.add(a);
    const vis = tyShown(a.mesh);
    inst.holder.visible = vis;
    if (!vis) continue;
    tyHide(inst, a.mesh); tyHide(inst, legs);
    if (a.amb) inst.amb.set(a.amb[0], a.amb[1], a.amb[2]); else inst.amb.set(0.25, 0.25, 0.25);
    // joint worlds: drawn coordinate (mesh local) x the mesh's world, then GLB -> game units and axes
    a.mesh.updateWorldMatrix(true, false); legs.updateWorldMatrix(true, false);
    inst.S.updateWorldMatrix(true, false);
    const want = {};
    for (let k = 0; k < 8; k++) want['coord_' + k] = new THREE.Matrix4().multiplyMatrices(a.mesh.matrixWorld, tyM12(a.tyMats.subarray(k * 12, k * 12 + 12), a.tyOff)).multiply(TYMOD_SINV);
    const legsOn = tyShown(legs) && legs.userData.tyM0;
    want.legs = legsOn ? new THREE.Matrix4().multiplyMatrices(legs.matrixWorld, tyM12(legs.userData.tyM0)).multiply(TYMOD_SINV)
      : want.coord_1.clone().multiply(TY_Z);                          // the game hides the legs (+0x170 = 0): so does the mod
    for (const name of ['coord_0', 'coord_1', 'coord_2', 'coord_3', 'coord_4', 'coord_5', 'coord_6', 'coord_7', 'legs']) {
      const b = inst.bones[name]; if (!b) continue;
      const p = b.parent, pw = p && want[p.name] ? want[p.name] : (p ? p.matrixWorld : null);
      TY_W.copy(want[name]);
      if (pw) TY_W.premultiply(TY_P.copy(pw).invert());
      TY_W.decompose(b.position, b.quaternion, b.scale);
    }
    // the leg shape keys from the drawn MIMe vertices
    const V = legs.userData.tyV, B = f.basis;
    if (V && V.length >= 3 * B.nv) {
      const dv = B.dv || (B.dv = new Float64Array(3 * B.nv));
      for (let j = 0; j < B.nv; j++) for (let c = 0; c < 3; c++) dv[3 * j + c] = V[3 * j + c] - B.base[j][c];
      const w = tySolve(B, dv);
      for (const m of inst.morph) for (let k = 0; k < B.K; k++) m.morphTargetInfluences[k] = w[k];
      inst.err = B.err; inst.used = B.used;
    }
  }
  for (const a of [...TYMOD.insts]) if (!seen.has(a)) { if (on && a.tyMod) { a.tyMod.holder.visible = false; tyShowGame(a.tyMod); } else tyDrop(a); }
}
