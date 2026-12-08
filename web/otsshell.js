// Over-the-shoulder mode, personal build only: spent cartridges thrown from the OTS gun, and the shot's light pulse at
// its muzzle. NOT THE GAME: Gun Survivor has no world casings (its "ejected shell", 800964E8 -> 80096724(0x62, 0xCC),
// is the HUD's bullet-row round flying out of the panel in screen space; it stays as it is). RE2 PSX has none either.
// The flight is RE4's (re4/src/game/obj10.cpp, the cObjWep setCartridge of every gun module; RE4's units are mm =
// game units here, its frames 30 a second = the game's):
//   spawn   SetObj10(.., spd, grav 10, rad 50, life 0x1E (shotgun 0x28), flags 3): speed (3, 60, 60) + rand +-15 each
//           (Striker: (3, 30, 20) +- 3/5/5), turned by the right hand's matrix; spin x +-(0.393..0.589) rad a frame,
//           z +-(0.098..0.196)
//   step    spd.y -= 10; pos += spd; on a hit (EatMgr.adjust, radius 25): spd = reflect(spd, n) x 0.5 x |spd|,
//           spin x -0.8; a floor (n.y > 0.9) bounce plays SE 2/0xF on the first 3 (RE4's sound, not on this disc)
//   end     life frames, then invisible_factor -= 0.2 a frame (gone after 5)
//   when    handguns on the fire motion's start (objRuger / objFn57 / wep04 / wep06 moveFire); the pump shotgun at its
//           fire motion's frame 20 (wep07.cpp: the pump); no magnum module in the decomp
// DERIVED (labelled, not RE4's): RE4's hand frame has no known match on Leon's RE2 rig, so its speed is read as (60
// right, 60 up, 3 back) in our gun frame (+X right, +Y up, +Z back); the port = on
// top of the gun, 35 % of the way grip -> muzzle (long guns 15 %); casings rest on a floor bounce slower than 8 units
// a frame and lie there 300 frames (RE4 removes them after its 30) before the 5-frame fade; at most 24; revolver
// magnums (items 5, 6) eject nothing on fire and drop one per round loaded on a reload; rocket / grenade launcher none.
// Sizes are real cartridges in mm: 9 mm Para case 19 x 9.9; 12 gauge hull 70 x 20.5 (red, a 12 brass head); .357 case
// 33 x 9.6. Colour: brass / red times the room's light probe at the casing (fps.js envProbe), as the room is baked.
// Cleared on a new room, a new game / loaded state (new worker) and when the game stops.
const OSH = {list: [], max: 24, rest: 300, fade: 5, g: 10, root: null, geo: {}, mat: {}, shot: null, ammo: null, wpn: -1,
  src: null, rk: undefined, pend: [], need: 0, ray: new THREE.Raycaster(), log: [], on: true};
// per weapon: kind of case, the port's fraction grip -> muzzle, when it is thrown (fire / pump frame / reload dump)
const OSH_WPN = {0: {c: '9mm', f: 0.35, on: 'fire'}, 1: {c: '9mm', f: 0.35, on: 'fire'}, 2: {c: '9mm', f: 0.35, on: 'fire'},
  3: {c: '9mm', f: 0.35, on: 'fire'}, 4: {c: '12ga', f: 0.15, on: 'pump', at: 20}, 5: {c: '357', f: 0.1, on: 'reload'},
  6: {c: '357', f: 0.1, on: 'reload'}};
// DERIVED: polished brass (0xd8b050) and the room's light at the casing no darker than 0.8: the baked probe of a dark
// room (~0.4) left a 4-pixel brass case as dark as the cobbles (measured 7/0, 2026-10-25), where the real thing glints
const OSH_CASE = {'9mm': {l: 19, r: 4.95, col: 0xd8b050}, '12ga': {l: 70, r: 10.25, col: 0xb8281e, head: 12}, '357': {l: 33, r: 4.8, col: 0xd8b050}};
const OSH_LIT_MIN = 0.8;

function oshRoot() {
  if (!OSH.root) { OSH.root = new THREE.Group(); OSH.root.userData.vrb = true; OSH.root.userData.gvmFxm = true; scene.add(OSH.root); }
  return OSH.root;
}
function oshMesh(c) {
  const C = OSH_CASE[c];
  if (!OSH.geo[c]) {
    // a closed 8-sided tube along +Y; the 12 gauge with its brass head as a second piece
    const g = new THREE.CylinderGeometry(C.r, C.r, C.l, 8, 1, false);
    OSH.geo[c] = g;
    if (C.head) { const h = new THREE.CylinderGeometry(C.r * 1.04, C.r * 1.04, C.head, 8); h.translate(0, -C.l / 2 + C.head / 2, 0); OSH.geo[c + 'h'] = h; }
  }
  const o = new THREE.Group(), mk = (g, col) => { const M = new THREE.MeshBasicMaterial({color: col, transparent: false}); const m = new THREE.Mesh(g, M); m.castShadow = m.receiveShadow = false; m.userData.col = new THREE.Color(col); o.add(m); return m; };
  mk(OSH.geo[c], C.col);
  if (C.head) mk(OSH.geo[c + 'h'], 0xd8b050);
  o.userData.vrb = true;
  return o;
}
// the gun's port and its frame in the world (null without a shown gun)
function oshPort() {
  const g = OTS.gun; if (!g || !g.visible || !g.userData.muzzle) return null;
  const W = OSH_WPN[OTS.wpn], G = VRB_GUNS[OTS.wpn]; if (!W || !G) return null;
  g.updateMatrixWorld();
  const mz = g.userData.muzzle, top = -(G.top - G.grip[1]);
  const p = g.localToWorld(new THREE.Vector3(0, top, mz.z * W.f));
  const q = new THREE.Quaternion(); g.getWorldQuaternion(q);
  return {p, q};
}
function oshThrow(n = 1, dump = false) {
  const P = oshPort(); if (!P) return;
  const W = OSH_WPN[OTS.wpn], r = () => Math.random() * 2 - 1;
  for (let i = 0; i < n; i++) {
    const o = oshMesh(W.c);
    // RE4: (3, 60, 60) +- 15; a reload dump falls out of the cylinder: slow, down and back
    const v = dump ? new THREE.Vector3(r() * 6, -10 + r() * 5, 8 + r() * 5) : new THREE.Vector3(60 + r() * 15, 60 + r() * 15, 3 + r() * 15);
    v.applyQuaternion(P.q);
    const p = P.p.clone(); if (dump) p.add(new THREE.Vector3(r() * 6, r() * 6, 0).applyQuaternion(P.q));
    o.position.copy(p); o.quaternion.copy(P.q).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2));
    const sx = (Math.random() * 0.19634955 + 0.39269908) * (Math.random() < 0.5 ? -1 : 1), sz = (Math.random() * 0.09817477 + 0.09817477) * (Math.random() < 0.5 ? -1 : 1);
    oshRoot().add(o);
    OSH.list.push({o, v, p0: p.clone(), p1: p.clone(), q0: o.quaternion.clone(), q1: o.quaternion.clone(), spin: [sx, sz], rest: -1, fade: -1, n: 0, c: W.c});
    while (OSH.list.filter(x => x.fade < 0).length > OSH.max) { const x = OSH.list.find(x => x.fade < 0); x.fade = OSH.fade; }
  }
  OSH.log.push([OTS.wpn, n, dump ? 'dump' : 'eject', GVM.B ? GVM.B.shot : -1]); if (OSH.log.length > 32) OSH.log.shift();
}
function oshTargets() {
  const am = new Set((typeof evActors !== 'undefined' ? evActors : []).map(x => x.mesh));
  return bcTargets().filter(o => !am.has(o) && !(o.parent && am.has(o.parent)) && !(o.userData && o.userData.otlActor));
}
// one game frame (30 a second): RE4's obj10AddSpeed, then our rest / fade
function oshStep() {
  let tg = null;
  OSH.list = OSH.list.filter(x => {
    x.p0.copy(x.p1); x.q0.copy(x.q1);
    if (x.fade >= 0) { if (--x.fade <= 0) { oshDrop(x); return false; } return true; }
    if (x.rest >= 0) { if (--x.rest <= 0) x.fade = OSH.fade; return true; }
    x.v.y -= OSH.g;
    const L = x.v.length(), d = x.v.clone().divideScalar(L || 1);
    if (!tg) tg = oshTargets();
    const R = OSH.ray; R.set(x.p1, d); R.near = 0; R.far = L + 25;
    const h = L > 0 ? R.intersectObjects(tg, false).find(k => k.face && !(typeof gbBrokenFace === 'function' && gbBrokenFace(k))) : null;   // a broken pane: no collision (glassbreak.js)
    if (h) {
      const n = h.face.normal.clone().transformDirection(h.object.matrixWorld); if (n.dot(d) > 0) n.negate();
      x.p1.copy(h.point).addScaledVector(n, OSH_CASE[x.c].r + 0.5);
      x.v.reflect(n).multiplyScalar(0.5);
      x.spin[0] *= -0.8; x.spin[1] *= -0.8; x.n++;
      if (n.y > 0.9 && x.v.length() < 8) {
        // DERIVED: settled. Lying on the floor, its axis level, turned about the vertical as it landed
        const ax = new THREE.Vector3(0, 1, 0).applyQuaternion(x.q1); ax.y = 0; if (ax.lengthSq() < 1e-6) ax.set(1, 0, 0); ax.normalize();
        x.q1.setFromUnitVectors(new THREE.Vector3(0, 1, 0), ax);
        x.p1.copy(h.point).addScaledVector(n, OSH_CASE[x.c].r);
        x.rest = OSH.rest; x.v.set(0, 0, 0);
        return true;
      }
    } else x.p1.add(x.v);
    x.q1.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(x.spin[0], 0, x.spin[1])));
    if (x.p1.y < -20000) { oshDrop(x); return false; }
    return true;
  });
}
function oshDrop(x) { if (x.o.parent) x.o.parent.remove(x.o); for (const m of x.o.children) m.material.dispose(); }
function oshClear() { for (const x of OSH.list) oshDrop(x); OSH.list = []; OSH.pend = []; }
// drawn between the last two game frames (the 3D's blend, GVM.alpha)
function oshDraw() {
  const t = Math.max(0, Math.min(1, typeof GVM !== 'undefined' && GVM.alpha != null ? GVM.alpha : 1));
  for (const x of OSH.list) {
    x.o.position.lerpVectors(x.p0, x.p1, t); x.o.quaternion.copy(x.q0).slerp(x.q1, t);
    const pr = typeof envProbe === 'function' ? envProbe(x.o.position.x, -x.o.position.z) : [1, 1, 1];
    const k = x.fade >= 0 ? x.fade / OSH.fade : 1;
    for (const m of x.o.children) {
      const M = m.material; M.color.copy(m.userData.col).multiply(new THREE.Color(...[0, 1, 2].map(i => Math.max(OSH_LIT_MIN, Math.min(1.5, pr[i])))));
      const tr = k < 1; if (M.transparent !== tr) { M.transparent = tr; M.needsUpdate = true; } M.opacity = k;
    }
  }
}
// the frame's shots, pumps and reloads (as ots.js reads them: GVM.B.shot / ammo / wpn)
function oshFrame(m) {
  const B = GVM.B; if (!B) return;
  if (GVM.worker !== OSH.src) { if (OSH.src) oshClear(); OSH.src = GVM.worker; OSH.shot = OSH.ammo = null; }
  if (m && m.rk !== undefined && m.rk !== OSH.rk) { if (OSH.rk !== undefined) oshClear(); OSH.rk = m.rk; }
  OSH.need = Math.min(8, OSH.need + 1);
  const wpn = B.wpn, shot = B.shot | 0, ammo = B.ammo | 0, W = OSH_WPN[wpn];
  if (OSH.on && OTS.live && OSH.shot !== null && W) {
    if (shot > OSH.shot && W.on === 'fire') OSH.pend.push({t: 0, n: shot - OSH.shot});
    if (shot > OSH.shot && W.on === 'pump') OSH.pend.push({t: W.at, n: 1});
    if (wpn === OSH.wpn && ammo > OSH.ammo && W.on === 'reload') OSH.pend.push({t: 0, n: ammo - OSH.ammo, dump: true});
  }
  if (wpn !== OSH.wpn) OSH.pend = [];
  OSH.shot = shot; OSH.ammo = ammo; OSH.wpn = wpn;
}
{ const f0 = gvmFrame; gvmFrame = function (m) { const r = f0.apply(this, arguments); try { oshFrame(m); } catch (e) { OSH.err = String(e); } return r; }; }

// the shot's light (fps.js, enhanced lighting's envFlash: a warm point light on actors for ~90 ms) at the OTS muzzle
// instead of the camera, which sits 600 behind and 530 right of the gun here (fps.js calls this, apply_ots.py)
// The muzzle flash is the game's own (ots.js vrbFlashBoard puts its boards at our barrel): no flash of ours here.
// (A DERIVED star burst was drawn here until 2026-10-25; the user: "the game has its own", removed.)

function otsFlashPos(v) { return typeof OTS !== 'undefined' && OTS.live && typeof otsMuzzleWorld === 'function' && !!otsMuzzleWorld(v); }

function oshTick() {
  requestAnimationFrame(oshTick);
  if (typeof GVM === 'undefined' || !GVM.on) { if (OSH.list.length) oshClear(); return; }
  try {
    for (; OSH.need > 0; OSH.need--) {
      for (const p of OSH.pend) if (p.t-- <= 0) { p.done = true; oshThrow(p.n, p.dump); }
      OSH.pend = OSH.pend.filter(p => !p.done);
      if (OSH.list.length) oshStep();
    }
    if (OSH.list.length) oshDraw();
  } catch (e) { OSH.err = String(e); }
}
requestAnimationFrame(oshTick);
