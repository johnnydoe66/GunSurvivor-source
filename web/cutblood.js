// cutblood.js - NOT THE GAME, draw only: blood where Hypnos's claw goes through a body in a cutscene (user 2026-11-02:
// "add blood effect in the cutscenes where three characters get pierced by hypnos. After piercing there are no visible
// blood marks on their bodies which is not realistic"). Option cutBlood ("cutscene blood (not the game)", F10 Lighting
// and effects), on by default; off = the game's picture exactly (nothing is drawn, every patched material is restored).
//
// The scenes (GunSurvivor-App NOTES.md "Cutscene blood"): 2/13 entry 2 Vincent (EV_05F), entry 6 Andy (EV_080), entry 10
// the gas-masked cleaner (EV_0B9), one per route. Hypnos = EV_190, its claw = coordinate 8 (tip corner = max local y on
// coordinate 8, base = min), the forearm before it coordinate 7. The pierce is Hypnos's clip 4.
// Contact is measured, not placed: every drawn frame while an EV_190 plays clip 4, the polyline coordinate-7 origin ->
// claw base -> claw tip (the drawn pose, world space) is tested against each other actor's drawn triangles. The first
// frame it crosses a body is the hit (measured 15 VM frames into clip 4 in all three scenes). The first crossing along
// the polyline is the entry wound, the last the exit wound (only when the claw is through: two crossings > 60 apart).
// The wound places lock once the pair holds still in the body's own frame (impaled: e2 / e10 lock 4 frames after the
// hit), or, for a stab that slides out (e6), at the deepest frame of the first CB.win VM frames.
// Drawn:
//   wounds  otsgore.js's smooth-wound shader (per pixel: a dark core, a rim, a noisy edge), ported here under its own
//           attribute (cbwd) so a body can carry both. The core replaces the texel with blood and keeps the corner's own
//           light (vColor: the GTE light, or the enhanced mode's Lambert), so it sits in the scene's lighting. Per
//           corner, static between updates: the vector from the wound to the corner in the corner's own coordinate
//           frame (exact at every pixel: a rigid part is affine). Entry and exit, on every coordinate near them; they
//           open over CB.open VM frames and run downward over CB.runT; they stay on that body until the room changes.
//   burst   the game's own bullet-hit blood (fx_common sets blood / bloodB, template 0x800A734C, fxscr.js FXS.hitBlood
//           and FXS.STEP) at the entry on the hit frame and at the exit when the claw comes through, a few more clouds
//           over the next frames; stepped on the VM's frame count, in a slot list of their own (fx.js clears its own in
//           game mode, where the game's records draw).
//   pool    when the body lies on the floor (the lowest wound within CB.poolH of the floor it stood on at the hit): the
//           game's death-pool primitive (dropshadow.js, CLUT row 492) under the wound, grown over CB.poolT VM frames; with
//           enhanced lighting + lamp shadows + "blood pool spreads" the spill puddle (dshSpillMat) lit by the room probe.
// Render-only: nothing here posts to the worker or touches VM memory.
'use strict';
const CB = {
  on: true, rk: null, fr: -1, vic: new Map(), sl: [], grp: null, pools: [], mats: new Set(), tri: null,
  win: 14,            // VM frames after the hit in which the wound place may still move
  stable: 15,         // a pair is still: entry and exit moved < 15 units in the body's frame since the last VM frame
  through: 60,        // entry and exit at least this far apart along the claw
  rIn: 105, rOut: 125, // wound radii (units; the torso is ~260 deep): the core is ~0.35 R, the rim reaches R
  open: 8,            // VM frames to open fully (starts at 0.55)
  runT: 75, run: 1.4, // the blood runs down: below the wound its reach stretches by up to 1 + run over runT frames
  bursts: [0, 3, 7],  // extra clouds this many VM frames after each wound appears
  poolH: 260, poolT: 90, poolR: [420, 520],
};
try { CB.on = localStorage.getItem('cutBlood') !== '0'; } catch (e) {}
{ const c = document.getElementById('cutBlood');
  if (c) { c.checked = CB.on; c.onchange = () => { CB.on = c.checked; try { localStorage.setItem('cutBlood', c.checked ? '1' : '0'); } catch (e) {} if (!CB.on) cbClear(); }; } }

function cbClear() {
  for (const [, V] of CB.vic) cbWoundOff(V);
  CB.vic.clear();
  for (const s of CB.sl) cbSlotFree(s);
  CB.sl = [];
  for (const P of CB.pools) cbPoolFree(P);
  CB.pools = [];
  for (const M of CB.mats) cbUnpatch(M);
  CB.mats.clear();
}

// ---- geometry
function cbClaw(h) {           // tip / base corner indices of the claw (coordinate 8)
  if (h.cbClaw && h.cbClaw.m === h.meta) return h.cbClaw;
  let tip = -1, base = -1, hi = -1e9, lo = 1e9;
  h.meta.corners.forEach((c, i) => { if (c[3] !== 8) return; if (c[1] > hi) { hi = c[1]; tip = i; } if (c[1] < lo) { lo = c[1]; base = i; } });
  return (h.cbClaw = {m: h.meta, tip, base});
}
function cbWorld(a, i, out) {  // posed corner i (model space) -> world
  const P = a.mesh.geometry.attributes.position.array;
  return out.set(P[3 * i], P[3 * i + 1], P[3 * i + 2]).applyMatrix4(a.mesh.matrixWorld);
}
// the victim's drawn triangles in world space (unindexed: corners i, i+1, i+2)
function cbTris(a) {
  const P = a.mesh.geometry.attributes.position.array, M = a.mesh.matrixWorld.elements, n = P.length;
  const W = CB.tri && CB.tri.length >= n ? CB.tri : (CB.tri = new Float32Array(n));
  for (let i = 0; i < n; i += 3) {
    const x = P[i], y = P[i + 1], z = P[i + 2];
    W[i] = M[0] * x + M[4] * y + M[8] * z + M[12]; W[i + 1] = M[1] * x + M[5] * y + M[9] * z + M[13]; W[i + 2] = M[2] * x + M[6] * y + M[10] * z + M[14];
  }
  return W;
}
// segment O + t D (t 0..1) against the triangles: [t, triangle]
function cbSeg(O, D, W, n, out, s0, L) {
  for (let t = 0; t < n; t++) {
    const o = 9 * t, ax = W[o], ay = W[o + 1], az = W[o + 2];
    const e1x = W[o + 3] - ax, e1y = W[o + 4] - ay, e1z = W[o + 5] - az, e2x = W[o + 6] - ax, e2y = W[o + 7] - ay, e2z = W[o + 8] - az;
    const px = D.y * e2z - D.z * e2y, py = D.z * e2x - D.x * e2z, pz = D.x * e2y - D.y * e2x, det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-9) continue;                           // also the faces actorPose collapsed (hidden parts)
    const iv = 1 / det, sx = O.x - ax, sy = O.y - ay, sz = O.z - az, u = (sx * px + sy * py + sz * pz) * iv;
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (D.x * qx + D.y * qy + D.z * qz) * iv;
    if (v < 0 || u + v > 1) continue;
    const tt = (e2x * qx + e2y * qy + e2z * qz) * iv;
    if (tt >= 0 && tt <= 1) out.push({s: s0 + tt * L, t, p: new THREE.Vector3(O.x + D.x * tt, O.y + D.y * tt, O.z + D.z * tt)});
  }
}
// where the claw crosses the body now: crossings sorted along the polyline (s = distance from the forearm's joint)
function cbHits(h, a) {
  const C = cbClaw(h); if (C.tip < 0) return [];
  h.o.updateMatrixWorld(true); a.o.updateMatrixWorld(true);
  const m7 = actorCoordMat(h, 7), J = new THREE.Vector3(m7[9], m7[10], m7[11]).applyMatrix4(h.mesh.matrixWorld);
  const B = cbWorld(h, C.base, new THREE.Vector3()), T = cbWorld(h, C.tip, new THREE.Vector3());
  const W = cbTris(a), n = (a.mesh.geometry.attributes.position.count / 3) | 0, out = [];
  const D1 = B.clone().sub(J), L1 = D1.length(), D2 = T.clone().sub(B), L2 = D2.length();
  cbSeg(J, D1, W, n, out, 0, L1); cbSeg(B, D2, W, n, out, L1, L2);
  return out.sort((p, q) => p.s - q.s);
}
// world point on triangle t -> {k, c (coordinate-local), m (model)} of that face's first corner's coordinate
function cbLocal(a, w, t) {
  const k = a.meta.corners[3 * t][3], Mi = new THREE.Matrix4().copy(a.mesh.matrixWorld).invert();
  const m = w.clone().applyMatrix4(Mi), q = actorCoordMat(a, k), d = [m.x - q[9], m.y - q[10], m.z - q[11]];
  return {k, m, c: new THREE.Vector3(q[0] * d[0] + q[3] * d[1] + q[6] * d[2], q[1] * d[0] + q[4] * d[1] + q[7] * d[2], q[2] * d[0] + q[5] * d[1] + q[8] * d[2])};
}

// ---- per victim
function cbStep(h, a, fr) {
  let V = CB.vic.get(a);
  if (V && V.locked) return;
  const H = cbHits(h, a);
  if (!H.length) { if (V && fr - V.t0 > CB.win) cbLock(V, fr); return; }
  const floor0 = () => { const P = cbTris(a); let lo = Infinity; for (let i = 1; i < a.mesh.geometry.attributes.position.count * 3; i += 3) if (P[i] < lo) lo = P[i]; return lo; };   // world y of its lowest corner
  if (!V) { V = {a, t0: fr, fl: floor0(), last: null, best: null, w: [], locked: false, fr: -1, beh: a.e && a.e.behaviour}; CB.vic.set(a, V); }
  if (V.fr === fr) return;                                        // one sample per VM frame
  V.fr = fr;
  const e = cbLocal(a, H[0].p, H[0].t), x = H.length > 1 && H[H.length - 1].s - H[0].s > CB.through ? cbLocal(a, H[H.length - 1].p, H[H.length - 1].t) : null;
  const pair = {e, x, depth: H[H.length - 1].s - H[0].s, ew: H[0].p, xw: x ? H[H.length - 1].p : null};
  if (!V.w.length) cbBurst(V, pair.ew, fr);                       // the hit frame: blood at the entry
  if (x && !V.xSeen) { V.xSeen = true; cbBurst(V, pair.xw, fr); } // the claw comes through
  cbShow(V, pair, fr);
  const L = V.last;
  if (L && x && L.x && L.e.k === e.k && L.x.k === x.k && L.e.c.distanceTo(e.c) < CB.stable && L.x.c.distanceTo(x.c) < CB.stable) { V.best = pair; cbLock(V, fr); return; }
  if (x && (!V.best || !V.best.x || pair.depth > V.best.depth)) V.best = pair; else if (!V.best) V.best = pair;
  V.last = pair;
  if (fr - V.t0 >= CB.win) cbLock(V, fr);
}
function cbLock(V, fr) { if (V.best) cbShow(V, V.best, fr); V.locked = true; }
// the wounds of a pair: centres in every coordinate the wound reaches, at the pose drawn now (rigid parts)
function cbShow(V, pair, fr) {
  const a = V.a, w = [];
  for (const [p, R, kind] of [[pair.e, CB.rIn, 'in'], [pair.x, CB.rOut, 'out']]) {
    if (!p) continue;
    const old = V.w.find(o => o.kind === kind);
    w.push({kind, R, m: p.m, t: old ? old.t : fr, cs: cbCentres(a, p.m, R)});
  }
  V.w = w; V.sig = -1;
}
function cbCentres(a, m, R) {   // model point -> local centre per coordinate whose corners come within 1.5 R
  const C = a.meta.corners, P = a.mesh.geometry.attributes.position.array, near = new Set(), out = new Map();
  for (let i = 0; i < C.length; i++) if (Math.hypot(P[3 * i] - m.x, P[3 * i + 1] - m.y, P[3 * i + 2] - m.z) < 1.5 * R) near.add(C[i][3]);
  for (const k of near) {
    const q = actorCoordMat(a, k), d = [m.x - q[9], m.y - q[10], m.z - q[11]];
    out.set(k, [q[0] * d[0] + q[3] * d[1] + q[6] * d[2], q[1] * d[0] + q[4] * d[1] + q[7] * d[2], q[2] * d[0] + q[5] * d[1] + q[8] * d[2]]);
  }
  return out;
}
// per corner: the nearest wound's vector over its radius (opened by time), w = 1 - strength
function cbFill(V, fr) {
  const a = V.a, g = a.mesh.geometry, C = a.meta.corners, n = C.length;
  let D = g.attributes.cbwd;
  if (!D || D.array.length !== n * 4) { D = new THREE.BufferAttribute(new Float32Array(n * 4), 4); g.setAttribute('cbwd', D); }
  const A = D.array; A.fill(0); for (let i = 3; i < A.length; i += 4) A[i] = 1;
  const best = CB.best && CB.best.length >= n ? CB.best : (CB.best = new Float32Array(n)); best.fill(4);   // squared, the reach
  for (const w of V.w) {
    const dt = Math.max(0, fr - w.t), op = Math.min(1, dt / CB.open), R = w.R * (0.55 + 0.45 * op), s = 0.6 + 0.4 * op;
    const run = 1 + CB.run * Math.min(1, dt / CB.runT);
    for (let i = 0; i < n; i++) {
      const c = C[i], o = w.cs.get(c[3]); if (!o) continue;
      let dx = (c[0] - o[0]) / R, dy = (c[1] - o[1]) / R, dz = (c[2] - o[2]) / R;
      if (dy > 0) dy /= run;                                     // local +y is the game's down (standing bodies)
      const d = dx * dx + dy * dy + dz * dz, j = i * 4;
      if (d >= best[i]) continue;                                 // the nearest wound, as ogWoundFill
      best[i] = d; A[j] = dx; A[j + 1] = dy; A[j + 2] = dz; A[j + 3] = 1 - s;
    }
  }
  D.needsUpdate = true;
}
function cbWoundOff(V) { const g = V.a.mesh && V.a.mesh.geometry; if (g && g.attributes.cbwd) g.deleteAttribute('cbwd'); }

// ---- the shader (otsgore.js OG_WND_GLSL / OG_WND_FRAG, own names; blood colour in, the corner's light kept)
const CB_GLSL = `
float cbH3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float cbN3(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(cbH3(i), cbH3(i + vec3(1, 0, 0)), f.x), mix(cbH3(i + vec3(0, 1, 0)), cbH3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(cbH3(i + vec3(0, 0, 1)), cbH3(i + vec3(1, 0, 1)), f.x), mix(cbH3(i + vec3(0, 1, 1)), cbH3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`;
const CB_FRAG = `
if (vCbD.w < 0.999) {
  float cbS = 1.0 - vCbD.w, cbR = length(vCbD.xyz);
  float cbN = 0.65 * cbN3(vCbD.xyz * 3.1) + 0.35 * cbN3(vCbD.xyz * 8.3 + 7.0);
  float cbL = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  float cbRR = cbR + (cbN - 0.5) * 0.5 + (cbL - 0.35) * 0.2;
  float cbCore = 1.0 - smoothstep(0.12, 0.5, cbRR), cbRim = 1.0 - smoothstep(0.38, 1.0, cbRR);
  vec3 cbT = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.62, 0.16, 0.14), cbRim * 0.85);
  cbT = mix(cbT, vec3(0.30, 0.018, 0.022) * (0.75 + 0.5 * cbN), cbCore);
  diffuseColor.rgb = mix(diffuseColor.rgb, cbT, cbS);
}
#include <color_fragment>
`;
function cbPatch(M) {
  if (!M || !M.isMaterial || M.userData.cbFn === M.onBeforeCompile) return;
  const prev = M.onBeforeCompile, key = M.customProgramCacheKey;
  const fn = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    sh.vertexShader = 'attribute vec4 cbwd;\nvarying vec4 vCbD;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vCbD = cbwd;');
    sh.fragmentShader = 'varying vec4 vCbD;\n' + CB_GLSL + sh.fragmentShader.replace('#include <color_fragment>', CB_FRAG);
  };
  M.userData.cbPrev = {prev, key, own: Object.prototype.hasOwnProperty.call(M, 'customProgramCacheKey')};
  M.onBeforeCompile = fn; M.userData.cbFn = fn;
  M.customProgramCacheKey = function () { return key.call(this) + 'CbW'; };
  M.needsUpdate = true; CB.mats.add(M);
}
function cbUnpatch(M) {
  const P = M.userData.cbPrev; if (!P || M.onBeforeCompile !== M.userData.cbFn) return;   // someone chained after: leave it
  M.onBeforeCompile = P.prev; if (P.own) M.customProgramCacheKey = P.key; else delete M.customProgramCacheKey;
  delete M.userData.cbPrev; delete M.userData.cbFn; M.needsUpdate = true;
}

// ---- the game's blood sprites (fx.js rfxCAdd's material, own list)
function cbBurst(V, w, fr) { (V.bq || (V.bq = [])).push(...CB.bursts.map(d => ({f: fr + d, p: w.clone(), k: d}))); }
// CLUT row 0 = red (fx_common.png, measured mean (92, 0, 0)); rows 1 / 2 are grey-green / green (the creatures' blood:
// Hypnos's own row is 2). The victims are people: row 0.
function cbRow(V) { return 0; }
function cbSlotAdd(s) {
  const t = rfxCTex.clone(); t.needsUpdate = true;
  const semi = (s.fl & 0x10) ? ((s.set.tpage >> 5) & 3) + 1 : 0;
  const M = new THREE.SpriteMaterial({map: t, transparent: true, depthWrite: false, depthTest: !!(s.fl & 0x800), alphaTest: 0.01,
    blending: semi === 2 || semi === 4 ? THREE.AdditiveBlending : semi === 3 ? THREE.SubtractiveBlending : THREE.NormalBlending});
  if (semi !== 1) { M.onBeforeCompile = rfxStp; M.customProgramCacheKey = () => 'rfxStp'; }
  if (semi === 4) M.color.setScalar(0.25);
  if (semi === 1 && typeof sprClamp === 'function') sprClamp(M);
  s.sp = new THREE.Sprite(M); s.sp.renderOrder = (s.fl & 0x800) ? 10 : 12; s.shown = -1;
  s.sp.userData.sprBase = typeof bloodOpacity === 'function' ? bloodOpacity() : 1;
  if (s.set.clut && typeof sprKey === 'function') { s.sp.userData.sprKey = sprKey(s.set.clut[0], s.set.clut[1], s.set.tpage); sprApply(s.sp); }
  else M.opacity = s.sp.userData.sprBase;
  if (typeof otlBoard === 'function') otlBoard(s.sp, s.fl);
  if (!CB.grp || CB.grp.parent !== scene) { CB.grp = new THREE.Group(); CB.grp.name = 'cutBlood'; scene.add(CB.grp); }
  rfxCPlace(s); CB.grp.add(s.sp); CB.sl.push(s);
}
function cbSlotFree(s) {
  if (!s.sp) return;
  if (s.sp.parent) s.sp.parent.remove(s.sp);
  s.sp.material.map.dispose(); s.sp.material.dispose(); if (typeof otlDispose === 'function') otlDispose(s.sp); s.sp = null;
}
function cbSlots(steps) {   // FXS.STEP once per VM frame passed, as rfxCStep
  if (!CB.sl.length) return;
  const yaw = rfxCamYaw();
  for (let n = 0; n < steps; n++) for (let i = CB.sl.length - 1; i >= 0; i--) {
    const s = CB.sl[i];
    FXS.STEP[s.step](s, yaw);
    if (s.spawn) { const f = s.spawn; s.spawn = null; cbSlotAdd(f); }
    s.hitXZ = null;                                               // no drip sound: draw only
    if (s.swap) { s.swap = false; cbSlotFree(s); CB.sl.splice(i, 1); cbSlotAdd(s); continue; }
    if (s.dead) { cbSlotFree(s); CB.sl.splice(i, 1); continue; }
  }
  for (const s of CB.sl) if (s.sp) rfxCPlace(s);
}

// ---- the pool (dropshadow.js primitive)
function cbPoolTick(V, fr) {
  if (V.pool || !V.locked || !V.w.length || typeof DSH === 'undefined' || !DSH.mats['492'] || !evGroup) return;
  let lo = null;
  for (const w of V.w) { const p = w.m.clone().applyMatrix4(V.a.mesh.matrixWorld); if (!lo || p.y < lo.y) lo = p; }
  if (lo.y - V.fl > CB.poolH) return;
  const m = new THREE.Mesh(dshGeom(), DSH.mats['492']); m.frustumCulled = false; m.renderOrder = typeof DSH_RO !== 'undefined' ? DSH_RO : 3.5;
  evGroup.add(m);
  const g = evGroup.worldToLocal(new THREE.Vector3(lo.x, V.fl, lo.z));   // evGroup's frame = the game's axes
  const P = {m, t: fr, x: g.x, y: g.y, z: g.z, yaw: V.a.o.rotation.y, spill: null};
  if (typeof dshSpillOn === 'function' && dshSpillOn()) { P.spill = dshSpillMat('492'); m.material = P.spill; }
  V.pool = P; CB.pools.push(P);
}
function cbPoolDraw(fr) {
  const boost = typeof bloodOpacity === 'function' ? bloodOpacity() : 1;
  for (const P of CB.pools) {
    const p = Math.min(1, (fr - P.t) / CB.poolT), e = 1 - Math.pow(1 - p, 2.5), k = 0.3 + 0.7 * e;
    if (P.m.parent !== evGroup && evGroup) evGroup.add(P.m);
    P.m.position.set(P.x, P.y, P.z); P.m.rotation.set(0, P.yaw, 0); P.m.scale.set(CB.poolR[0] * k, 1, CB.poolR[1] * k);
    if (P.spill) {
      const u = P.spill.userData.u; u.r.value = 0.35 + 0.95 * e;
      const f = Math.min(1, p / 0.2), v = boost * (typeof sprOp === 'function' ? sprOp(P.spill.userData.sprKey) : 1) * f * f * (3 - 2 * f);
      if (P.spill.opacity !== v) P.spill.opacity = v;
      if (typeof dshGloss === 'function') dshGloss(u, P.x, P.y, P.z);
      const pr = typeof envProbe === 'function' ? envProbe(P.x, P.z) : [1, 1, 1]; u.amb.value.set(pr[0], pr[1], pr[2]);
    }
    P.m.visible = true;
  }
}
function cbPoolFree(P) { if (P.m.parent) P.m.parent.remove(P.m); if (P.spill) { P.spill.map.dispose(); P.spill.userData.hm.dispose(); P.spill.dispose(); } }

// ---- per drawn frame, after gvmBlend posed the actors (gamevm.js)
function cbTick() {
  if (!CB.on) return;
  const B = typeof GVM !== 'undefined' && GVM.on ? GVM.B : null;
  if (!B) { if (CB.vic.size || CB.sl.length || CB.pools.length) cbClear(); return; }
  if (B.rk !== CB.rk || B.frames < CB.fr) { cbClear(); CB.rk = B.rk; CB.fr = B.frames; }
  const fr = B.frames, steps = Math.min(8, Math.max(0, fr - CB.fr)); CB.fr = fr;
  const acts = [...GVM.map.values()].filter(a => a.mesh && a.o && a.meta);
  for (const h of acts) {
    if (!h.e || h.e.model !== 'EV_190' || h.gvmClip !== 4 || !h.o.visible) continue;
    for (const a of acts) if (a !== h && a.o.visible && !(a.e && a.e.item) && !a.meta.id.startsWith('ITEM') && a.e && a.e.model !== 'EV_190') cbStep(h, a, fr);
  }
  for (const [a, V] of CB.vic) {
    if (!V.w.length || !a.mesh) continue;
    if (V.sig !== fr) { cbFill(V, fr); V.sig = fr; }
    cbPatch(a.mesh.material);                                      // the material may be swapped (enhanced lighting)
    if (V.bq && V.bq.length && rfxC && rfxCTex && typeof FXS !== 'undefined') {
      const row = cbRow(V), yaw = rfxCamYaw();
      for (let i = V.bq.length - 1; i >= 0; i--) {
        const q = V.bq[i]; if (q.f > fr) continue;
        V.bq.splice(i, 1);
        const g = [q.p.x + (q.k ? (Math.random() - 0.5) * 60 : 0), -q.p.y + (q.k ? (Math.random() - 0.5) * 60 : 0), -q.p.z];
        for (const s of FXS.hitBlood(rfxC.sets, g, row, rfxRand, yaw)) cbSlotAdd(s);
      }
    }
    cbPoolTick(V, fr);
  }
  cbSlots(steps);
  cbPoolDraw(fr);
}
