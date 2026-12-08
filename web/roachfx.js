// Roaches (behaviour 0x0F, rec0f.js), two NOT THE GAME options (user 2026-11-15, 3/2E1 South Sewer = stage 3 room 0xD):
//  roachShow   - draw the roaches the game keeps hidden. In room 0xD every roach is Hidden until story bit 0x7A
//                (80063750, rec0f.js r0fStory) is set, so on a normal visit the room has none on screen. Drawing only:
//                the record's behaviour stays exactly the game's (a hidden roach does not aggro, it just sits there).
//  roachShadow - a contact shadow from the roach's own posed mesh in place of the game's round live-shadow blob
//                (dropshadow.js row 491, 180 x 180 and always flat on the floor, also under a roach on a wall or the
//                ceiling). The posed geometry is flattened onto the surface the roach stands on (its local y = 0
//                plane: floor, wall or ceiling alike, as the actor's pitch/roll carry it), drawn once per pixel
//                (stencil bit 0x40, so overlapping legs never darken twice), with a soft oval round it for the
//                penumbra. Like the game's room-OT shadow it never covers an actor (stencil bit 2, otlMark ref 1).
// Off = exactly the game.
//  spiderShadow - the same body shadow for the giant spiders (behaviour 0x10, user 2026-11-24 "enhanced shadows for
//                spiders too"): they crawl on the ceiling and walls (12/12: two on the ceiling, rotation x = pi), where
//                the lamp shadow never lands. Lighter than a roach's (a big body, a softer contact shade).
// 2026-11-29 (user, 3/2E1 roach attack): "remove roach shadows, they are visible as planes under them even when they are
// mid air, which should show no shadow from them" - the body shadow is flattened onto the roach's own local y = 0, so a
// leaping roach carried it through the air under its belly. ROACH_NO_SHADOW: no shadow of any kind for roaches (neither
// the body shadow nor the game's row-491 blob, dropshadow.js); false = the roachShadow option as before.
// "replace the blood puddle under them with splatter effect upon being shot, no puddle needed afterwards when they are
// dead" - ROACH_SPLAT: no death pool (dropshadow.js rows 492 / 493) for roaches; at the kill a spray of the game's own
// bullet-hit blood (fxscr.js FXS.hitBlood, as cutblood.js) bursts round the body over a few VM frames. false = the game.
const ROACH_NO_SHADOW = true, ROACH_SPLAT = true;
function roachNoShadow() { return ROACH_NO_SHADOW; }
function roachNoPool() { return ROACH_SPLAT; }
const RFX = {sil: null, oval: null, ovalGeo: null};
const RFX_BIT = 0x40, RFX_A = 0.7, RFX_OVAL_A = 0.75, RFX_LIFT = 2, RFX_PULL = 24, RFX_RO = 3.4;
function roachOpt(id, def) { const e = document.getElementById(id); return e ? e.checked : def; }
function roachShowOn() { return roachOpt('roachShow', false); }
function roachShadowOn() { return roachOpt('roachShadow', true); }
function spiderShadowOn() { return roachOpt('spiderShadow', true); }
// per behaviour: option, silhouette alpha, oval alpha
const RFX_KIND = {0x0F: {on: () => !ROACH_NO_SHADOW && roachShadowOn(), a: RFX_A, oa: 0.75}, 0x10: {on: spiderShadowOn, a: 0.5, oa: 0.55}};
function rfxStencil(M, write) {
  M.stencilWrite = true; M.stencilRef = 0; M.stencilFuncMask = 2 | RFX_BIT; M.stencilFunc = THREE.EqualStencilFunc;
  M.stencilFail = THREE.KeepStencilOp; M.stencilZFail = THREE.KeepStencilOp;
  M.stencilZPass = write ? THREE.InvertStencilOp : THREE.KeepStencilOp; M.stencilWriteMask = write ? RFX_BIT : 0;
  M.userData.otl = 1;
}
// local y is the surface normal (the roach stands at y = 0, its body towards -y); flatten onto y = -RFX_LIFT and pull
// the result a little towards the eye so it never fights the room's own face for depth
const RFX_VS = '#include <common>\n#include <logdepthbuf_pars_vertex>\nvarying vec2 vU;\n' +
  'void main() { vU = uv; vec3 p = position; p.y = -' + RFX_LIFT.toFixed(1) + '; vec4 mv = modelViewMatrix * vec4(p, 1.0);\n' +
  '  float l = length(mv.xyz); mv.xyz *= max(0.0, 1.0 - ' + RFX_PULL.toFixed(1) + ' / max(l, 1.0)); gl_Position = projectionMatrix * mv;\n#include <logdepthbuf_vertex>\n}';
function rfxMats() {
  if (RFX.sil) return;
  RFX.k = {};
  RFX.sil = new THREE.ShaderMaterial({vertexShader: RFX_VS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: {a: {value: RFX_A}},
    fragmentShader: '#include <common>\n#include <logdepthbuf_pars_fragment>\nuniform float a; varying vec2 vU;\nvoid main() {\n#include <logdepthbuf_fragment>\n  gl_FragColor = vec4(0.0, 0.0, 0.0, a); }'});
  rfxStencil(RFX.sil, true);
  RFX.oval = new THREE.ShaderMaterial({vertexShader: RFX_VS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: {a: {value: RFX_OVAL_A}},
    fragmentShader: '#include <common>\n#include <logdepthbuf_pars_fragment>\nuniform float a; varying vec2 vU;\nvoid main() {\n#include <logdepthbuf_fragment>\n' +
      '  float r = length(vU * 2.0 - 1.0); if (r >= 1.0) discard; float k = 1.0 - smoothstep(0.25, 1.0, r); gl_FragColor = vec4(0.0, 0.0, 0.0, a * k); }'});
  rfxStencil(RFX.oval, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, -1, 1, 0, -1, -1, 0, 1, 1, 0, 1]), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  RFX.ovalGeo = g;
}
function rfxKindMats(beh) {   // the roach's own pair, or a copy with this kind's alphas
  rfxMats(); const K = RFX_KIND[beh];
  if (beh === 0x0F) return {sil: RFX.sil, oval: RFX.oval};
  if (!RFX.k[beh]) { const sil = RFX.sil.clone(), oval = RFX.oval.clone(); sil.uniforms.a.value = K.a; oval.uniforms.a.value = K.oa;
    rfxStencil(sil, true); rfxStencil(oval, false); RFX.k[beh] = {sil, oval}; }
  return RFX.k[beh];
}
function rfxFree(a) {
  const S = a.rfx; if (!S) return;
  if (S.sil.parent) S.sil.parent.remove(S.sil);
  if (S.oval.parent) S.oval.parent.remove(S.oval);
  a.rfx = null;
}
// ---- the kill splatter (ROACH_SPLAT): the game's bullet-hit blood clouds round the body, in a slot list of our own
// stepped once per VM frame (cutblood.js cbSlots' way). RSP.q: pending clouds {f: VM frame, p: game xyz, row}.
const RSP = {sl: [], q: [], grp: null, fr: -1, rk: null};
const RSP_AT = [0, 1, 2, 4, 6, 9], RSP_R = 70;   // clouds this many VM frames after the kill, spread (game units)
function rspClear() { for (const s of RSP.sl) rspFree(s); RSP.sl = []; RSP.q = []; }
function rspAdd(s) {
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
  if (!RSP.grp || RSP.grp.parent !== scene) { RSP.grp = new THREE.Group(); RSP.grp.name = 'roachSplat'; scene.add(RSP.grp); }
  rfxCPlace(s); RSP.grp.add(s.sp); RSP.sl.push(s);
}
function rspFree(s) {
  if (!s.sp) return;
  if (s.sp.parent) s.sp.parent.remove(s.sp);
  s.sp.material.map.dispose(); s.sp.material.dispose(); if (typeof otlDispose === 'function') otlDispose(s.sp); s.sp = null;
}
const rspBox = typeof THREE !== 'undefined' ? new THREE.Box3() : null, rspV = typeof THREE !== 'undefined' ? new THREE.Vector3() : null;
function rspKill(a, fr, row) {   // the body's centre (world) -> game xyz (the scene is the game's frame turned 180 deg about x)
  rspBox.setFromObject(a.mesh); if (rspBox.isEmpty()) return;
  rspBox.getCenter(rspV);
  const p = [rspV.x, -rspV.y, -rspV.z];
  for (const d of RSP_AT) RSP.q.push({f: fr + d, p, row, k: d});
  if (typeof roachLog !== 'undefined' && roachLog) roachLog.push(['kill', fr, p.map(Math.round), row]);
}
let roachLog = null;
function rspTick() {
  if (!ROACH_SPLAT) return;
  const game = typeof GVM !== 'undefined' && GVM.on, B = game ? GVM.B : null;
  const fr = B ? B.frames : (typeof GCLK !== 'undefined' ? GCLK.ticks : 0), rk = B ? B.rk : (typeof cur !== 'undefined' && cur && cur.d ? cur.d.id : null);
  if (rk !== RSP.rk || fr < RSP.fr) { rspClear(); RSP.rk = rk; RSP.fr = fr; }
  const steps = Math.min(8, Math.max(0, fr - RSP.fr)); RSP.fr = fr;
  if (typeof evActors !== 'undefined') for (const a of evActors) {
    if (!a.e || a.e.behaviour !== 0x0F || !a.mesh || !a.o) continue;
    const g = a.gvm, dead = game ? !!g && (g.hp <= 0 || (!!g.sh && g.sh.row !== undefined && +g.sh.row !== 491)) : !!a.dead;
    if (!dead) { a.rspAlive = true; a.rspDone = false; continue; }
    if (!a.rspAlive || a.rspDone || !a.o.visible) continue;   // seen alive first: a roach already dead at the room's load stays dry
    a.rspDone = true;
    const row = g && g.sh && +g.sh.row === 493 ? 2 : 0;       // the game's pool colour for it: 492 red, 493 green
    rspKill(a, fr, row);
  }
  if (RSP.q.length && typeof rfxC !== 'undefined' && rfxC && rfxCTex && typeof FXS !== 'undefined') {
    const yaw = rfxCamYaw();
    for (let i = RSP.q.length - 1; i >= 0; i--) {
      const q = RSP.q[i]; if (q.f > fr) continue;
      RSP.q.splice(i, 1);
      const j = () => q.k ? (Math.random() - 0.5) * 2 * RSP_R : 0;
      for (const s of FXS.hitBlood(rfxC.sets, [q.p[0] + j(), q.p[1] + j(), q.p[2] + j()], q.row, rfxRand, yaw)) rspAdd(s);
    }
  }
  if (!RSP.sl.length) return;
  const yaw = rfxCamYaw();
  for (let n = 0; n < steps; n++) for (let i = RSP.sl.length - 1; i >= 0; i--) {
    const s = RSP.sl[i];
    FXS.STEP[s.step](s, yaw);
    if (s.spawn) { const f = s.spawn; s.spawn = null; rspAdd(f); }
    s.hitXZ = null;
    if (s.swap) { s.swap = false; rspFree(s); RSP.sl.splice(i, 1); rspAdd(s); continue; }
    if (s.dead) { rspFree(s); RSP.sl.splice(i, 1); continue; }
  }
  for (const s of RSP.sl) if (s.sp) rfxCPlace(s);
}
function roachTick() {
  try { rspTick(); } catch (e) { RSP.err = String(e); }
  if (typeof evActors === 'undefined') return;
  for (const a of evActors) {
    const K = a.e && RFX_KIND[a.e.behaviour];
    if (!K || !a.mesh || !a.o) { if (a.rfx) rfxFree(a); continue; }
    if (!K.on()) { if (a.rfx) rfxFree(a); continue; }
    const KM = rfxKindMats(a.e.behaviour);
    let S = a.rfx;
    if (!S || S.geo !== a.mesh.geometry) {
      rfxFree(a);
      const sil = new THREE.Mesh(a.mesh.geometry, KM.sil), oval = new THREE.Mesh(RFX.ovalGeo, KM.oval);
      sil.frustumCulled = oval.frustumCulled = false; sil.renderOrder = RFX_RO; oval.renderOrder = RFX_RO + 0.01;
      sil.userData.shadow = oval.userData.shadow = true; sil.name = 'roachShadow'; oval.name = 'roachShadowOval';
      S = a.rfx = {sil, oval, geo: a.mesh.geometry};
    }
    if (S.sil.parent !== a.o) a.o.add(S.sil);
    if (S.oval.parent !== a.o) a.o.add(S.oval);
    // the oval covers the posed footprint (legs and antennae included), from the CPU-posed vertices
    const P = a.mesh.geometry.attributes.position.array;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < P.length; i += 3) { const x = P[i], z = P[i + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    if (x0 > x1) { S.oval.visible = false; continue; }
    S.oval.visible = true;
    S.oval.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
    S.oval.scale.set((x1 - x0) / 2 * 1.3 + 60, 1, (z1 - z0) / 2 * 1.2 + 60);
  }
}
(function () {
  for (const [id, def] of [['roachShow', false], ['roachShadow', true], ['spiderShadow', true]]) {
    const e = document.getElementById(id); if (!e) continue;
    try { const v = localStorage.getItem(id); e.checked = v === null ? def : v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem(id, e.checked ? '1' : '0'); } catch (x) {} roachTick(); });
  }
})();
gameEvery(roachTick);
