// NOT THE GAME - bodycam aiming and shooting in game mode, after Unrecord / DEPPART / Bodycam (user 2026-10-13: "create
// the same aiming and shooting system as a mod for this game to be used in game mode and later as VR body"). Off by
// default: index.html "Bodycam aiming + Ark body" (or J in game mode). The game still decides every hit, the ammo and the
// damage; only where its crosshair is changes, and Ark's body (vrbody.js) holds the gun.
//
//   free aim     the mouse moves the gun inside a box first (BC_DZX x BC_DZY); past its edge the view turns. No reticle.
//   the barrel   the shot goes where the gun points: the barrel ray from the muzzle meets the room or an actor, that
//                point is projected into the game's camera (the eye, our facing and pitch, its GTE H) and the offset from
//                the centre goes to the worker as fps.aim, which writes the game's crosshair 0x8006356C/70 there
//                (gvmworker.js fpsFrame). The game's own shot 800703E0 then tests that point as it tests any crosshair.
//   sights       right button: the gun comes up to the eye, the view eases onto the barrel (the box empties into the view)
//   handling     the gun lags behind turns (spring), breathes, bobs with the walk, kicks on every real round (GVM.B.shot,
//                the worker's 80078B08 count) and climbs the view a little; near a wall (the room's wall list, nav.walls)
//                it pulls back and up
//   K            check views (cycles front-right, right side, front, left side, back, off): a camera on Ark to see the
//                body and the gun; the game's view and the aim are unchanged
//   J            the mod on / off in game mode;  ; (semicolon) the barrel dot, a debug laser where the barrel ray lands
// Pose source for vrbody.js: VRB.src (the eye, the facing, the gun's grip anchor and rotation).

const BC = {ax: 0, ay: 0, ox: 0, oy: 0, ovx: 0, ovy: 0, rk: 0, rkv: 0, rx: 0, rxv: 0, back: 0, backv: 0, ads: 0, wall: 0,
  ph: 0, walk: 0, t: 0, shot: null, la: null, lp: null, aim: null, check: false, dot: false, fc: false, live: false, dotM: null,
  ray: new THREE.Raycaster(), hit: null, ms: 0, cv: 0};
const BC_CHECK = [-0.45, -Math.PI / 2, 0, Math.PI / 2, Math.PI];   // check-view angles from Ark's facing (- = his right)
const BC_DZX = 0.14, BC_DZY = 0.09;                 // the free-aim box, radians (8.0 x 5.2 degrees each way)
// kick per weapon (radians of muzzle climb per round; item ids as the weapon slot): handguns light, magnums heavy
const BC_KICK = {0: 0.09, 1: 0.09, 2: 0.1, 3: 0.12, 4: 0.22, 5: 0.26, 6: 0.28, 7: 0.2, 8: 0.16};

function bcOn() { return typeof vrbOn === 'function' && vrbOn(); }

// fpsCamera ran this frame (the player's own view, not a door, cutscene or HMD camera)
{ const fc0 = fpsCamera; fpsCamera = function () { const r = fc0.apply(this, arguments); BC.fc = true; return r; }; }
// no reticle: the game's crosshair sprite stays hidden while the mod aims (fps.js shows it with the right button)
{ const c0 = fpsCross; fpsCross = function () { const r = c0.apply(this, arguments); const c = document.getElementById('fpsCross'); if (c && bcOn()) c.style.opacity = 0; return r; }; }
// the barrel's crosshair offset rides on every input message (fps.js fpsSend -> gvmSend)
{ const s0 = gvmSend; gvmSend = function (m) { if (m && m.fps) m.fps.aim = BC.live && BC.aim ? BC.aim : null; return s0(m); }; }

// mouse: inside the box the gun moves, past it the view (fps.js turns the view itself when the mod is off)
addEventListener('mousemove', e => {
  if (!bcOn() || !fps.on || !(fpsLocked() || e.target === renderer.domElement)) return;
  e.stopImmediatePropagation();
  const k = fps.sens / fps.zoom, dx = e.movementX * k, dy = -e.movementY * k;
  const box = 1 - 0.85 * BC.ads;                    // aiming down the sights the box nearly closes
  BC.ax += dx; BC.ay += dy;
  const lx = BC_DZX * box, ly = BC_DZY * box;
  if (Math.abs(BC.ax) > lx) { const o = BC.ax - Math.sign(BC.ax) * lx; BC.ax -= o; fps.g = (fps.g + o * 2048 / Math.PI + 4096) % 4096; }
  if (Math.abs(BC.ay) > ly) {
    const o = BC.ay - Math.sign(BC.ay) * ly, p = Math.max(FPS_PMIN, Math.min(FPS_PMAX, fps.p + o));
    BC.ay -= p - fps.p; fps.p = p; BC.ay = Math.max(-ly - 0.2, Math.min(ly + 0.2, BC.ay));
  }
}, true);
addEventListener('keydown', e => {
  if (!fps.on || (window.LV && LV.open)) return;
  if (window.GS_APP && !(window.XR && XR.on)) return;   // the app: VR mode only, no desktop bodycam (vrapp.js)
  const k = keyOf(e);
  if (k === 'j') { const el = document.getElementById('bodycam'); if (el) { el.checked = !el.checked; el.dispatchEvent(new Event('change')); }
    gvmInfo('bodycam aiming + Ark body: ' + (bcOn() ? 'on (not the game)' : 'off')); e.stopImmediatePropagation(); }
  else if (k === 'k' && bcOn()) { if (!BC.check) { BC.check = true; BC.cv = 0; } else if (++BC.cv >= BC_CHECK.length) BC.check = false; e.stopImmediatePropagation(); }
  else if (e.code === 'Semicolon' && bcOn()) { BC.dot = !BC.dot; e.stopImmediatePropagation(); }
}, true);

// what the barrel ray can meet: the drawn room and actor meshes under root (no boards, shadows, effects or markers).
// Only surfaces that write depth: the enhanced-lighting overlays (window light, candle light, shadow) are the room drawn
// again with depthWrite off, and flames, halos and the semi-transparent twins of room faces are the same; in 0/0 they
// were 7700 of the ray's 9770 triangles (XR_PERF.md). Bounding spheres are recomputed only when the positions were
// re-uploaded (posed actors and room parts; three's Mesh.raycast early-outs on them).
function bcTargets() {
  const out = [];
  const walk = o => {
    if (!o.visible) return;
    const u = o.userData;
    if (u.gvmBoard || u.shadow || u.gvmFxm || u.vrb) return;
    if (o.isMesh) {
      const M = Array.isArray(o.material) ? o.material[0] : o.material;
      if (M && M.visible !== false && M.depthWrite !== false && !(M.transparent && M.opacity < 0.5)) {
        const g = o.geometry, pv = g.attributes.position && g.attributes.position.version;
        if (!g.boundingSphere || g.userData.bcBsv !== pv) { g.computeBoundingSphere(); g.userData.bcBsv = pv; }
        out.push(o);
      }
    }
    for (const c of o.children) walk(c);
  };
  walk(root);
  return out;
}

// (VR fork, speed only, tools/vr/XR_PERF.md item 18) The barrel ray's nearest hit without Raycaster.intersectObjects:
// three r128's Mesh.raycast (bounding sphere, the ray in the mesh's space, bounding box, groups and draw range, the
// material's side) and Ray.intersectTriangle, the same arithmetic in the same order, in one loop over the position
// array; only the nearest hit is kept ({distance, point, object}: no uv, face or normal objects per hit, which were most
// of the cost), the first of equal distances as the stable sort kept it. Check: 4000 random rays around the eye,
// 3375 hits: distance, point and object identical. 0.18 -> 0.05 ms a ray. undefined = a target it does not handle
// (interleaved / normalized positions, morphs, skinning): the caller asks three. BC_CAST = false: always three.
let BC_CAST = true;
const BC_CS = {S: new THREE.Sphere(), Mi: new THREE.Matrix4(), L: new THREE.Ray()};
function bcCast(rc, targets) {
  const ray = rc.ray, near = rc.near, far = rc.far, O = ray.origin, {S, Mi, L} = BC_CS;
  let best = null, bd = Infinity;
  for (let ti = 0; ti < targets.length; ti++) {
    const o = targets[ti], g = o.geometry, mat = o.material, mw = o.matrixWorld;
    if (mat === undefined || !o.layers.test(rc.layers)) continue;
    const pa = g.attributes.position;
    if (!pa || pa.isInterleavedBufferAttribute || pa.itemSize !== 3 || pa.normalized || (g.morphAttributes.position && o.morphTargetInfluences) || o.isSkinnedMesh) return undefined;
    if (g.boundingSphere === null) g.computeBoundingSphere();
    S.copy(g.boundingSphere).applyMatrix4(mw);
    if (!ray.intersectsSphere(S)) continue;
    Mi.copy(mw).invert(); L.copy(ray).applyMatrix4(Mi);
    if (g.boundingBox !== null && !L.intersectsBox(g.boundingBox)) continue;
    const P = pa.array, I = g.index ? g.index.array : null, dr = g.drawRange, me = mw.elements;
    const ox = L.origin.x, oy = L.origin.y, oz = L.origin.z, dx = L.direction.x, dy = L.direction.y, dz = L.direction.z;
    const runs = Array.isArray(mat) ? g.groups.map(G => [mat[G.materialIndex], Math.max(G.start, dr.start), Math.min(G.start + G.count, dr.start + dr.count)])
      : [[mat, Math.max(0, dr.start), Math.min(I ? g.index.count : pa.count, dr.start + dr.count)]];
    for (const [m, s0, s1] of runs) {
      const back = m.side === THREE.BackSide, cull = m.side !== THREE.DoubleSide;   // BackSide: (c, b, a), culled
      for (let n = s0; n < s1; n += 3) {
        let ia = I ? I[n] : n, ib = I ? I[n + 1] : n + 1, ic = I ? I[n + 2] : n + 2;
        if (back) { const t = ia; ia = ic; ic = t; }
        const ax = P[ia * 3], ay = P[ia * 3 + 1], az = P[ia * 3 + 2];
        const e1x = P[ib * 3] - ax, e1y = P[ib * 3 + 1] - ay, e1z = P[ib * 3 + 2] - az;
        const e2x = P[ic * 3] - ax, e2y = P[ic * 3 + 1] - ay, e2z = P[ic * 3 + 2] - az;
        const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
        let DdN = dx * nx + dy * ny + dz * nz, s;
        if (DdN > 0) { if (cull) continue; s = 1; } else if (DdN < 0) { s = -1; DdN = -DdN; } else continue;
        const qx = ox - ax, qy = oy - ay, qz = oz - az;
        const c2x = qy * e2z - qz * e2y, c2y = qz * e2x - qx * e2z, c2z = qx * e2y - qy * e2x;
        const DdQxE2 = s * (dx * c2x + dy * c2y + dz * c2z); if (DdQxE2 < 0) continue;
        const c1x = e1y * qz - e1z * qy, c1y = e1z * qx - e1x * qz, c1z = e1x * qy - e1y * qx;
        const DdE1xQ = s * (dx * c1x + dy * c1y + dz * c1z); if (DdE1xQ < 0) continue;
        if (DdQxE2 + DdE1xQ > DdN) continue;
        const QdN = -s * (qx * nx + qy * ny + qz * nz); if (QdN < 0) continue;
        const t = QdN / DdN, lx = dx * t + ox, ly = dy * t + oy, lz = dz * t + oz;
        const w = 1 / (me[3] * lx + me[7] * ly + me[11] * lz + me[15]);
        const wx = (me[0] * lx + me[4] * ly + me[8] * lz + me[12]) * w, wy = (me[1] * lx + me[5] * ly + me[9] * lz + me[13]) * w, wz = (me[2] * lx + me[6] * ly + me[10] * lz + me[14]) * w;
        const ex = O.x - wx, ey = O.y - wy, ez = O.z - wz, dist = Math.sqrt(ex * ex + ey * ey + ez * ez);
        if (dist < near || dist > far) continue;
        if (dist < bd) { bd = dist; best = {distance: dist, point: new THREE.Vector3(wx, wy, wz), object: o}; }
      }
    }
  }
  return best;
}

// nearest wall along a horizontal ray (viewer world), from the room's wall list (game units: [x1, z1, x2, z2], z flipped)
function bcWallDist(P, d, t0 = 0) {
  const W = typeof nav !== 'undefined' && nav.walls ? nav.walls : [];
  const ox = P.x, oz = -P.z, dx = d.x, dz = -d.z, l = Math.hypot(dx, dz);
  if (!l) return Infinity;
  let best = Infinity;
  for (const s of W) {
    const ex = s[2] - s[0], ez = s[3] - s[1], den = dx / l * ez - dz / l * ex;
    if (Math.abs(den) < 1e-9) continue;
    const wx = s[0] - ox, wz = s[1] - oz, t = (wx * ez - wz * ex) / den, u = (wx * dz / l - wz * dx / l) / den;
    if (t >= t0 && u >= 0 && u <= 1 && t < best) best = t;
  }
  return best;
}

const bcSpring = (x, v, k, z, dt) => { const a = -k * x - 2 * z * Math.sqrt(k) * v; v += a * dt; return [x + v * dt, v]; };

// once a rendered frame, after the camera is set and before the draw (viewer.js render loop, tyModTick slot)
function bcTick() {
  const now = performance.now(), dt = Math.min(0.05, (now - (BC.t || now)) / 1000); BC.t = now;
  const fc = BC.fc; BC.fc = false;
  BC.live = bcOn() && fps.on && GVM.on && fc && !!GVM.B;
  if (!BC.live) { BC.aim = null; VRB.src = null; if (BC.dotM) BC.dotM.visible = false; if (window.vrbTick) vrbTick(); return; }
  const t0 = performance.now();
  const a = fps.g * Math.PI / 2048, p = fps.p, H = GVM.B.cam && GVM.B.cam.h > 0 ? GVM.B.cam.h : FPS_H;
  const eye = camera.position.clone();
  const f = new THREE.Vector3(-Math.sin(a) * Math.cos(p), Math.sin(p), Math.cos(a) * Math.cos(p));
  const r = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize(), u = new THREE.Vector3().crossVectors(r, f);
  // sights: the gun up to the eye, and the box emptied into the view (the view eases onto the barrel)
  BC.ads += ((fps.aim ? 1 : 0) - BC.ads) * (1 - Math.exp(-dt / 0.09));
  if (fps.aim) {
    const k = 1 - Math.exp(-dt / 0.07), mx = BC.ax * k, my = BC.ay * k;
    fps.g = (fps.g + mx * 2048 / Math.PI + 4096) % 4096; BC.ax -= mx;
    const np = Math.max(FPS_PMIN, Math.min(FPS_PMAX, fps.p + my)); BC.ay -= np - fps.p; fps.p = np;
  }
  // sway: the gun lags behind the view's turn, on a spring
  if (BC.la !== null && dt > 0) {
    let da = a - BC.la; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
    const tx = Math.max(-0.07, Math.min(0.07, -da / dt * 0.03)) * (1 - 0.6 * BC.ads), ty = Math.max(-0.05, Math.min(0.05, -(p - BC.lp) / dt * 0.03)) * (1 - 0.6 * BC.ads);
    [BC.ox, BC.ovx] = bcSpring(BC.ox - tx, BC.ovx, 90, 0.55, dt); BC.ox += tx;
    [BC.oy, BC.ovy] = bcSpring(BC.oy - ty, BC.ovy, 90, 0.55, dt); BC.oy += ty;
  }
  BC.la = a; BC.lp = p;
  // recoil: one kick per real round (the worker counts 80078B08)
  const shot = GVM.B.shot | 0, wpn = GVM.B.wpn >= 0 ? GVM.B.wpn : 0;
  if (BC.shot !== null && shot !== BC.shot) {
    const kk = BC_KICK[wpn] || 0.1;
    BC.rkv += kk * 30; BC.rxv += (Math.random() - 0.5) * kk * 16; BC.backv += kk * 2400;
    fps.p = Math.min(FPS_PMAX, fps.p + kk * 0.22);   // the view climbs too, and stays: the player pulls it back down
  }
  BC.shot = shot;
  [BC.rk, BC.rkv] = bcSpring(BC.rk, BC.rkv, 200, 0.6, dt);
  [BC.rx, BC.rxv] = bcSpring(BC.rx, BC.rxv, 200, 0.6, dt);
  [BC.back, BC.backv] = bcSpring(BC.back, BC.backv, 320, 0.7, dt);
  // walk cycle and breath
  const moving = ['w', 'a', 's', 'd'].some(k => fps.keys.has(k)), run = fps.keys.has('shift');
  BC.walk += ((moving ? 1 : 0) - BC.walk) * (1 - Math.exp(-dt / 0.15));
  BC.ph += dt * (run ? 10.5 : 7.2) * (moving ? 1 : 0.3);
  const br = Math.sin(now / 1000 * 1.3);
  // the gun's direction: view + box + sway + kick
  const ga = a + BC.ax + BC.ox + BC.rx, gp0 = p + BC.ay + BC.oy + BC.rk + br * 0.004 * (1 - 0.7 * BC.ads);
  // near a wall the gun pulls back and points up (the room's wall list, along the barrel's horizontal direction)
  const gid = VRB_GUNS[wpn] ? wpn : 0, G = VRB_GUNS[gid], glen = Math.abs(G.muzzle[0] - G.grip[0]);
  // measured from the eye (inside the room): the arrival point can sit on a wall line (0/0's door, z -4096), and a ray
  // starting on a segment met it at 0, which held the gun up at every arrival; hits closer than 40 are that line
  const hd = new THREE.Vector3(-Math.sin(ga), 0, Math.cos(ga)), reach = 330 + glen * 0.8;
  const wd = bcWallDist(eye, hd, 40), wt = Math.max(0, Math.min(1, (reach - wd) / reach * 1.6));
  BC.wall += (wt - BC.wall) * (1 - Math.exp(-dt / 0.08));
  const gp = gp0 + BC.wall * 0.9;
  const gq = new THREE.Quaternion().setFromEuler(new THREE.Euler(gp, Math.PI - ga, -BC.ox * 0.8 - BC.rx * 0.5, 'YXZ'));
  // where the grip sits: low ready at the chest, or on the sight line under the eye; then bob, kick and the wall
  const gx = new THREE.Vector3(1, 0, 0).applyQuaternion(gq), gy = new THREE.Vector3(0, 1, 0).applyQuaternion(gq), gz = new THREE.Vector3(0, 0, 1).applyQuaternion(gq);
  const s = BC.ads * BC.ads * (3 - 2 * BC.ads), sight = G.grip[1] - G.top + 12;
  // the hip hold is Leon's from RE2 once leon_holds.json is in (vrbody.js vrbHoldHip: the pistols up at the eye, a hand's
  // width right, arms nearly straight; the long guns at his hip); aiming centres it at the same reach
  const lh = typeof vrbHoldHip === 'function' ? vrbHoldHip(gid, G) : null;
  const hip = lh || [165, -235, -(G.long ? 330 : 400)], ads = [0, -sight, G.long ? -260 : lh ? lh[2] : -360];
  const loc = [0, 1, 2].map(i => hip[i] + (ads[i] - hip[i]) * s);
  loc[0] += Math.sin(BC.ph) * 9 * BC.walk; loc[1] += -Math.abs(Math.cos(BC.ph)) * 8 * BC.walk + br * 3;
  loc[2] += BC.back + BC.wall * 190; loc[0] += BC.wall * 60;
  const pos = eye.clone().addScaledVector(gx, loc[0]).addScaledVector(gy, loc[1]).addScaledVector(gz, loc[2]);
  const held = window.xrGun ? xrGun(G, pos, gq, gz) : false;   // NOT THE GAME: in a headset the gun is in the tracked right hand (xr.js)
  // the barrel ray: the muzzle along -Z; the first room / actor surface it meets, projected into the game's camera
  // (in a headset the gun is drawn at the scale xrGun returned: the muzzle's offset scaled with it)
  const mz = new THREE.Vector3(...vrbGunLocal(G, G.muzzle[0], G.muzzle[1], 0)).multiplyScalar(typeof held === 'number' ? held : 1).applyQuaternion(gq).add(pos);
  const bd = gz.clone().negate();
  BC.ray.set(mz, bd); BC.ray.near = 0; BC.ray.far = 40000;
  const tg = bcTargets();
  let h0 = BC_CAST ? bcCast(BC.ray, tg) : undefined;
  if (h0 === undefined) { const hits = BC.ray.intersectObjects(tg, false); h0 = hits.length ? hits[0] : null; }
  const P = h0 ? h0.point : mz.clone().addScaledVector(bd, 40000);
  BC.hit = h0;
  const v = P.clone().sub(eye), z = v.dot(f);
  BC.aim = z > 50 ? [H * v.dot(r) / z, -H * v.dot(u) / z] : [0, 0];
  // the body and the gun
  VRB.src = {eye, yaw: a, pitch: p, floor: -(gvmPlayerPos() || [0, -eye.y + FPS_EYE, 0])[1], fp: !BC.check, wpn: gid,
    gun: {pos, quat: gq, held}, walk: BC.walk, phase: BC.ph, shot: GVM.B ? GVM.B.shot | 0 : 0};
  if (window.xrBodySrc) xrBodySrc(VRB.src);                  // in a headset: the body faces the head, not the aim (xr.js)
  if (window.vrbTick) vrbTick();
  // the barrel dot (debug)
  if (!BC.dotM) { BC.dotM = new THREE.Mesh(new THREE.SphereGeometry(18, 8, 6), new THREE.MeshBasicMaterial({color: 0xff2020, depthTest: false})); BC.dotM.renderOrder = 9; BC.dotM.userData.vrb = true; scene.add(BC.dotM); }
  BC.dotM.visible = BC.dot; BC.dotM.position.copy(P);
  // the picture: a small shake on each kick and the step bob (our camera only; the game's camera and the aim are not moved)
  camera.position.y += Math.sin(BC.ph * 2) * 4 * BC.walk;
  camera.rotateX(BC.rk * 0.12); camera.rotateZ(-BC.rx * 0.2);
  // K: the check views around Ark, looking at the chest: front-right, his right side, front, his left side, back, off
  if (BC.check) {
    const ca = BC_CHECK[BC.cv % BC_CHECK.length], fw = new THREE.Vector3(-Math.sin(a + ca), 0, Math.cos(a + ca));
    const chest = new THREE.Vector3(eye.x, VRB.src.floor + 1250, eye.z);
    camera.position.copy(chest).addScaledVector(fw, 2100).add(new THREE.Vector3(0, 250, 0));
    camera.up.set(0, 1, 0); camera.lookAt(chest);
    camera.near = 20; camera.fov = 50; camera.updateProjectionMatrix();
  }
  BC.ms = performance.now() - t0;
}
{ const t0 = window.tyModTick; window.tyModTick = function () { if (t0) t0(); bcTick(); }; }
