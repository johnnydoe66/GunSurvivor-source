// NOT THE GAME: hands in the headset (user 2026-10-13: "find and download the regular meta quest XR hands and use them,
// maybe reapply them some texture from our hands ... maybe there are libraries for holding weapons"). The models are the
// WebXR generic hands (@webxr-input-profiles/assets 1.0.20, generic-hand left/right.glb, mods/vrbody/quest_hands): 25
// bones named and oriented as the WebXR joints (-Z along the bone toward the tip, +Y the back of the hand), all flat
// under an identity armature, so a joint's pose in the rig is its bone's local pose as it is (three.js XRHandMeshModel
// does the same). They replace Ark's own hands (his hand primitive is hidden while they show); his arms reach their wrists
// (xrArms, xqhWrist).
// - Tracked hands: every bone takes its joint's pose.
// - Touch controllers, the right hand: the wrist where the user's own hand holds the gun the controller places (the
//   inverse of xr.js xrGunPose's tracked branch: XR_GRIP, from the 12 BB-gun takes), the fingers the user's own grip
//   (grip_pose.json, tools/vr/hands/quest_pose.py: the steadiest two-hand take, its medoid frame, each joint relative to
//   its wrist). The index is rebuilt from the knuckle out (FK on the model's bind lengths, flexion about each joint's X)
//   and follows the trigger the way BONEWORKS / BONELAB drive a held gun's index from the controller: off the trigger
//   it lies along the frame, touching it puts the pad on this gun's trigger blade (XQH_TRIG, solved per gun by
//   xqhIdxSolve), the pull takes the pad back with the blade.
// - The left controller: near the gun (its free wrist within XQH_SNAP of where the captured two-hand hold puts it) the
//   hand takes the captured support grip round the right hand (leftInRight, the left fingers as captured), eased over
//   XQH_SNAP_S; elsewhere it holds the controller, the fingers curled by the grip, the index by the trigger, the thumb
//   down while it touches the stick or a face button. On a long gun there is no snap round the right hand: the left grip
//   squeezed on the fore-end aims the barrel (xr.js xrForeTick) and the fist takes the third-person hold on it, palm
//   on the gun, fingers closed until they touch (xqhForeGrip).
// - The right hand with no gun drawn holds its controller the same way.
// Material: the game's actor lighting on the skinned normals (vrbody.js vrbGteLight, actorDepthCue) over Ark's hand
// texture baked onto these models' own UVs (quest_hands/<side>_skin.png, tools/vr/hands/bake_skin.py; user 2026-10-13
// "texture the hands"; read as Ark's own hand: linear, nearest when magnified). XQH_SKIN = false, or a missing PNG:
// the flat colour of Ark's hand texture (its mean over the opaque texels), as before. XR.cfg.qhands = false
// (xrcmd.json) turns the hands off.
const XQH_V = 1791910000, XQH_SKIN_V = 1791964200;
let XQH_SKIN = true;
const XQH_J = ['wrist',
  'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip',
  'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip',
  'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip',
  'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip'];
const XQH_PAR = XQH_J.map((n, i) => (i === 0 ? -1 : /metacarpal/.test(n) ? 0 : i - 1));
// the fingers' flexing joints: [first, last] of each chain below the metacarpal (thumb: its metacarpal flexes too)
const XQH_CH = {thumb: [1, 3], index: [6, 8], middle: [11, 13], ring: [16, 18], pinky: [21, 23]};
// a full fist, degrees per flexing joint over the model's relaxed bind pose
const XQH_FIST = {thumb: [15, 30, 40], index: [70, 95, 55], middle: [75, 95, 55], ring: [80, 95, 55], pinky: [85, 95, 55]};
// the right index on a held gun, degrees over the bind: off the trigger (along the frame)
const XQH_IDX_OFF = [-5, 5, 5];
// the trigger of each gun (vrbody.js gun-local units, VRB_GUNS ids; read off the models 2026-10-13 from side plots and
// their triangle lists): [up, forward] of the point on the blade's front face the pad presses (0.45 of the way up from
// the tip; ITEM_00 0.57), and that face's outward normal [up, forward]. 5 and 6 (the revolvers) have a solid trigger
// inside the guard ring; 8's is a flat plate under the body; 7's (the rocket launcher) is drawn in the texture of the
// flat trigger-group plate (z -174..-350, x 5 / 37): the red blade y -26..54, its front face z -254 (top) .. -268 (tip),
// -261 at the 0.45 point, the pistol grip the dark block z -176..-240 behind it (rendered side map, 2026-10-13; the
// earlier seat on the block at z 0 put the hand 11 cm behind the trigger, user 2026-10-13). xr.js xrGunShift seats
// every gun by these.
const XQH_TRIG = {0: [50, 91, -0.14, 0.99], 1: [59, 154, 0.36, 0.93], 2: [79, 138, 0.42, 0.91], 3: [74, 153, 0.28, 0.96],
  4: [13.5, 138, 0, 1], 5: [19, 75, 0.08, 1], 6: [21, 71, -0.06, 1], 7: [10, 261, 0.18, 0.98], 8: [-38, 60, 0, 1]};
// a full pull moves the pad this far back along the barrel (gun units); the pad's centre sits XQH_PAD_R (mm) off the
// face; DIP bends XQH_DIP of PIP (the two are coupled in a real finger)
const XQH_TRIG_PULL = 9, XQH_PAD_R = 8, XQH_DIP = 0.7;
// the left wrist snaps onto a handgun's two-hand hold within XQH_SNAP (rig metres) of it and lets go past XQH_SNAP_OUT
// (was 0.2 / 0.26: user 2026-11-25 "so that I don't accidentally grab the gun with two hands when my hands are pretty far
// apart in real life")
const XQH_SNAP = 0.07, XQH_SNAP_OUT = 0.12, XQH_SNAP_S = 0.1, XQH_EASE_S = 0.05;
const XQH = {load: null, ok: false, side: {}, pose: null, skin: null, arkHands: null};
const _xqhOne = new THREE.Vector3(1, 1, 1);

function xqhLoad() {
  if (XQH.load) return XQH.load;
  const L = new THREE.GLTFLoader(), base = 'mods/vrbody/quest_hands/';
  const glb = f => new Promise((ok, bad) => L.load(base + f + '?v=' + XQH_V, ok, null, bad));
  const skin = f => !XQH_SKIN ? Promise.resolve(null) : new Promise(ok => new THREE.TextureLoader().load(base + f + '?v=' + XQH_SKIN_V, t => {
    t.flipY = false; t.encoding = THREE.LinearEncoding; t.magFilter = THREE.NearestFilter; t.needsUpdate = true; ok(t);
  }, null, () => { console.warn('xrhands: no ' + f + ', flat colour'); ok(null); }));
  XQH.load = Promise.all([glb('left.glb'), glb('right.glb'), fetch(base + 'grip_pose.json?v=' + XQH_V).then(r => r.json()),
    skin('left_skin.png'), skin('right_skin.png')]).then(([gl, gr, P, tl, tr]) => {
    for (const [side, g, map] of [['left', gl, tl], ['right', gr, tr]]) {
      const root = g.scene; root.userData.vrb = true; root.visible = false;
      const bones = XQH_J.map(n => root.getObjectByName(n));
      if (bones.some(b => !b)) throw new Error('xrhands: ' + side + '.glb lacks a joint bone');
      let mesh = null; root.traverse(o => { if (o.isSkinnedMesh) mesh = o; });
      mesh.frustumCulled = false; mesh.renderOrder = 3; mesh.userData.vrb = true;
      mesh.material = vrbGteLight(actorDepthCue(new THREE.MeshBasicMaterial(map ? {skinning: true, map} : {skinning: true, color: 0xc89a80})));
      const bind = bones.map(b => new THREE.Matrix4().compose(b.position, b.quaternion, _xqhOne));
      const rel = bind.map((m, i) => (i ? bind[XQH_PAR[i]].clone().invert().multiply(m) : m.clone()));
      XQH.side[side] = {root, bones, mesh, bind, rel, M: XQH_J.map(() => new THREE.Matrix4()), on: false,
        snap: 0, snapOn: false, idx: null, trig: null, l9: new THREE.Vector3().setFromMatrixPosition(rel[9]).length(),
        sim: {index: 0, thumb: 0}, curl: {thumb: 0.25, index: 0.1, middle: 0.25, ring: 0.25, pinky: 0.25}};
    }
    const m = a => new THREE.Matrix4().fromArray(a);
    XQH.pose = {right: P.right.map(m), left: P.left.map(m), lir: m(P.leftInRight)};
    // the captured right index as flexion over the bind (the FK below then rebuilds the captured finger)
    XQH.pose.idx = xqhFlexOf(XQH.side.right, XQH.pose.right, 6, 8);
    XQH.ok = true;
    return XQH;
  });
  XQH.load.catch(e => console.warn('xrhands: did not load', e));
  return XQH.load;
}

// flexion (radians, about each joint's own X; positive bends toward the palm) of joints a..b of pose J over the bind
function xqhFlexOf(S, J, a, b) {
  const out = [], q = new THREE.Quaternion(), base = new THREE.Matrix4(), t = new THREE.Vector3(), s = new THREE.Vector3();
  for (let k = a; k <= b; k++) {
    base.multiplyMatrices(J[XQH_PAR[k]], S.rel[k]).invert().multiply(J[k]).decompose(t, q, s);
    out.push(-2 * Math.atan2(q.x, q.w));
  }
  return out;
}
// joints a..b+1 (the next one is the chain's tip) by FK from their parents in M: the bind's offset and rotation, then
// the flexion f[k - a] about the joint's X. keepPos: the first joint stays where M has it (the captured knuckle).
// ab: the first joint's sideways swing (about its Y, before the flexion), radians.
const _xqhR = new THREE.Matrix4(), _xqhP = new THREE.Vector3();
function xqhFK(S, M, a, b, f, keepPos, ab) {
  for (let k = a; k <= b + 1; k++) {
    if (keepPos && k === a) _xqhP.setFromMatrixPosition(M[k]);
    M[k].multiplyMatrices(M[XQH_PAR[k]], S.rel[k]);
    if (k === a && ab) M[k].multiply(_xqhR.makeRotationY(ab));
    if (k <= b) M[k].multiply(_xqhR.makeRotationX(-f[k - a]));
    if (keepPos && k === a) M[k].setPosition(_xqhP);
  }
}

// The right index onto the held gun's trigger (NOT THE GAME; BONEWORKS poses a held gun's hand from authored data, here
// the finger is solved): x = [abduction, MCP, PIP] (DIP = XQH_DIP x PIP) so that the middle of the distal phalanx lands
// on T (the wrist frame, rig units), damped Gauss-Newton (Levenberg-Marquardt) from the captured finger, joint ranges
// clamped. Returns the four angles [ab, MCP, PIP, DIP] and the miss (rig units).
const XQH_IDX_LO = [-0.55, -0.35, 0], XQH_IDX_HI = [0.55, 1.6, 1.9];
function xqhIdxSolve(S, C, T) {
  const W = XQH_J.map(() => new THREE.Matrix4()), p = new THREE.Vector3(), A = new THREE.Matrix3();
  const at = x => {
    W[5].copy(C[5]); W[6].copy(C[6]);
    xqhFK(S, W, 6, 8, [x[1], x[2], XQH_DIP * x[2]], true, x[0]);
    return p.set(0, 0, -0.55 * S.l9).applyMatrix4(W[8]).sub(T).clone();
  };
  let x = [0, XQH.pose.idx[0], XQH.pose.idx[1]], r = at(x), e = r.lengthSq(), lam = 1e-3;
  for (let it = 0; it < 80 && e > 1e-10; it++) {
    const J = [0, 1, 2].map(j => { const y = x.slice(); y[j] += 1e-4; return at(y).sub(r).divideScalar(1e-4); });
    const a = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) a.push(J[i].dot(J[j]) * (i === j ? 1 + lam : 1));
    A.set(...a);
    const d = new THREE.Vector3(J[0].dot(r), J[1].dot(r), J[2].dot(r)).applyMatrix3(A.invert()).negate();
    const y = x.map((v, i) => Math.min(XQH_IDX_HI[i], Math.max(XQH_IDX_LO[i], v + d.getComponent(i))));
    const r2 = at(y), e2 = r2.lengthSq();
    if (e2 < e) { x = y; r = r2; e = e2; lam *= 0.3; } else if ((lam *= 10) > 1e8) break;
  }
  return {x: [x[0], x[1], x[2], XQH_DIP * x[2]], miss: Math.sqrt(e)};
}
// the pad's target on gun id's trigger, pulled by v (0..1), in the right wrist's frame (rig units): the gun sits in the
// wrist as xr.js xrGunPose puts it (XR_GRIP: the web, the tang, the gun at XR.gunS), so this is a constant per gun
function xqhTrigTarget(id, v) {
  const T = XQH_TRIG[id]; if (!T) return null;
  const rs = XR.rig.getWorldScale(new THREE.Vector3()).x, rr = XQH_PAD_R / XR.gunS, f = T[1] - v * XQH_TRIG_PULL;
  const p = new THREE.Vector3(0, T[0] + T[2] * rr, -(f + T[3] * rr)).sub(xrTang(id));
  return p.multiplyScalar(XR.gunS).applyQuaternion(XR_GRIP.q).add(XR_GRIP.web).divideScalar(rs);
}
// both ends (resting on the trigger, fully pulled) per gun, solved once
// The left fist on a long gun's fore-end (NOT THE GAME; BONEWORKS closes a held hand's fingers until they meet the
// item's collider): the palm's skin (XQH_PALM mm below the middle knuckle's joints) moved along the palm's normal onto
// the gun's surface, and each finger closed from open, no further than the grip asks, until a phalanx comes within
// XQH_PAD_R of the surface. The surface is the gun's outline across the barrel at the fist: its triangles cut at three
// depths (gun units), so it holds for a pump, a tube or a box alike. Measured 2026-10-13 with the fist only turned:
// on the shotgun the ring and pinky tips sank 16-18 mm into the pump while the index and middle pads hung 14-24 mm
// off it; on the rocket launcher an angle-binned outline (the fore-end line runs under the tube) put open fingers
// 45-80 mm inside it.
const XQH_PALM = 12;
// the third-person body's left hand on each long gun (vrbody.js: Leon's RE2 support hold, his wrist and fist relative
// to the fore-end, put on Ark), gun frame: [wrist -> middle knuckle, index knuckle -> pinky knuckle], read off Ark's
// bones 2026-10-13 (04 and 07 share Leon's shotgun hold, 08 his grenade launcher's)
const XQH_FORE_HOLD = {4: [[0.839, -0.209, -0.503], [0.297, 0.28, 0.913]], 7: [[0.839, -0.209, -0.503], [0.297, 0.28, 0.913]],
  8: [[0.72, -0.134, -0.681], [0.467, 0.021, 0.884]]};
// the rotation whose x is f and whose z is r made square to f
function xqhFrameQ(f, r) {
  const x = f.clone().normalize(), z = r.clone().addScaledVector(x, -r.dot(x)).normalize(), y = new THREE.Vector3().crossVectors(z, x);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}
function xqhForeTris(gun) {
  if (gun.userData.foreTris) return gun.userData.foreTris;
  const out = [], v = new THREE.Vector3();
  gun.updateMatrixWorld(true);
  const inv = gun.matrixWorld.clone().invert();
  gun.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry, p = g.attributes.position, ix = g.index, n = ix ? ix.count : p.count, M = inv.clone().multiply(o.matrixWorld);
    for (let i = 0; i < n; i++) { v.fromBufferAttribute(p, ix ? ix.getX(i) : i).applyMatrix4(M); out.push(v.x, v.y, v.z); }
  });
  return (gun.userData.foreTris = new Float32Array(out));
}
function xqhForeSection(tris, z0) {
  const seg = [];
  for (const z of [z0 - 20, z0, z0 + 20])
    for (let t = 0; t < tris.length; t += 9) {
      const c = [];
      for (let e = 0; e < 3; e++) {
        const a = t + e * 3, b = t + ((e + 1) % 3) * 3, za = tris[a + 2], zb = tris[b + 2];
        if (za === zb || (za - z) * (zb - z) > 0) continue;
        const u = (z - za) / (zb - za);
        c.push(tris[a] + (tris[b] - tris[a]) * u, tris[a + 1] + (tris[b + 1] - tris[a + 1]) * u);
      }
      if (c.length >= 4) seg.push(c[0], c[1], c[2], c[3]);
    }
  // distance (gun units) from p (x, y) to the outline; the nearest crossing of the line p + t d (t either way), or null
  const dist = p => {
    let m = Infinity;
    for (let i = 0; i < seg.length; i += 4) {
      const ex = seg[i + 2] - seg[i], ey = seg[i + 3] - seg[i + 1], L = ex * ex + ey * ey;
      const u = L > 0 ? Math.max(0, Math.min(1, ((p.x - seg[i]) * ex + (p.y - seg[i + 1]) * ey) / L)) : 0;
      m = Math.min(m, Math.hypot(p.x - seg[i] - ex * u, p.y - seg[i + 1] - ey * u));
    }
    return m;
  };
  const ray = (p, d) => {
    let best = null;
    for (let i = 0; i < seg.length; i += 4) {
      const ex = seg[i + 2] - seg[i], ey = seg[i + 3] - seg[i + 1], den = d.x * ey - d.y * ex;
      if (Math.abs(den) < 1e-9) continue;
      const qx = seg[i] - p.x, qy = seg[i + 1] - p.y, t = (qx * ey - qy * ex) / den, u = (qx * d.y - qy * d.x) / den;
      if (u >= 0 && u <= 1 && (best === null || Math.abs(t) < Math.abs(best))) best = t;
    }
    return best;
  };
  return {n: seg.length / 4, dist, ray};
}
// The solve is kept per gun, fist place on it (XQH_FORE_Q gun units), ease and grip (steps of 0.05): with both hands on
// the gun the hand does not move against it, so a held grip costs five finger FKs a frame (the full solve: ~0.9 ms on
// a desktop, 2026-10-13).
const XQH_FORE_Q = 5;
function xqhForeGrip(S, fk, Pg) {
  if (!VRB.gun) return;
  const rq = XR.rig.getWorldQuaternion(new THREE.Quaternion());
  // rig space -> the gun frame (unscaled gun units)
  const Mrg = new THREE.Matrix4().compose(Pg.pos, Pg.gq, new THREE.Vector3(XR.gunS, XR.gunS, XR.gunS)).invert().multiply(XR.rig.matrixWorld);
  const toG = m => new THREE.Vector3().setFromMatrixPosition(m).applyMatrix4(Mrg);
  const c0 = toG(S.M[0]), id = VRB.gun.userData.id, qz = v => Math.round(v / XQH_FORE_Q);
  const key = [id, qz(c0.x), qz(c0.y), qz(c0.z), Math.round(fk * 20), ...Object.keys(XQH_CH).map(f => Math.round(S.curl[f] * 20))].join(',');
  const cache = S.foreCache || (S.foreCache = new Map());
  let R = cache.get(key);
  const set = (f, c) => { const [a, b] = XQH_CH[f]; xqhFK(S, S.M, a, b, XQH_FIST[f].map(x => x * c * Math.PI / 180), false); };
  const shift = t => {
    const sh = R.down.clone().multiplyScalar(t * XR.gunS).applyQuaternion(Pg.gq).applyQuaternion(rq.clone().invert()).divideScalar(XR.rig.getWorldScale(new THREE.Vector3()).x);
    const T = new THREE.Matrix4().makeTranslation(sh.x, sh.y, sh.z);
    for (let i = 0; i < 25; i++) S.M[i].premultiply(T);
  };
  if (R) {
    if (R.t) shift(R.t);
    for (const f in R.c) set(f, R.c[f]);
    return;
  }
  const C = xqhForeSection(xqhForeTris(VRB.gun), toG(S.M[11]).z);
  if (!C.n) return;
  R = {t: 0, c: {}, down: new THREE.Vector3()};
  // the palm onto the surface along its normal (across the barrel)
  const w = new THREE.Quaternion(); S.M[0].decompose(new THREE.Vector3(), w, new THREE.Vector3());
  const down = new THREE.Vector3(0, -1, 0).applyQuaternion(w).applyQuaternion(rq).applyQuaternion(Pg.gq.clone().invert()); down.z = 0;
  if (down.lengthSq() > 1e-6) {
    R.down.copy(down.normalize());
    const pc = toG(S.M[10]).lerp(toG(S.M[11]), 0.5).addScaledVector(down, XQH_PALM / XR.gunS), t = C.ray(pc, down);
    if (t !== null) { R.t = t * fk; shift(R.t); }
  }
  // each finger closed from open in steps, then halved down to the first touch (a finger never passes through a wall)
  const ok = (a, b) => {
    for (let k = Math.max(a, b - 1); k <= b; k++) {
      const p = toG(S.M[k]), q = toG(S.M[k + 1]);
      if (C.dist(p.lerp(q, 0.5)) * XR.gunS < XQH_PAD_R || C.dist(q) * XR.gunS < XQH_PAD_R) return false;
    }
    return true;
  };
  for (const [f, [a, b]] of Object.entries(XQH_CH)) {
    const want = S.curl[f];
    let lo = 0, hi = null;
    for (let c = 0.1; c < want + 0.1; c += 0.1) { const cc = Math.min(c, want); set(f, cc); if (ok(a, b)) lo = cc; else { hi = cc; break; } }
    if (hi !== null) for (let it = 0; it < 5; it++) { const c = (lo + hi) / 2; set(f, c); if (ok(a, b)) lo = c; else hi = c; }
    R.c[f] = want + (lo - want) * fk;
    set(f, R.c[f]);
  }
  if (cache.size > 256) cache.clear();
  cache.set(key, R);
}
// The right fingers wrapped on each gun's grip (NOT THE GAME; BONEWORKS closes a held hand's fingers until they meet the
// item's collider). The captured grip (grip_pose.json) was taken on one BB gun, so with every gun at its own real size
// (xr.js xrGunScale, 2026-11-25) the middle, ring, pinky and thumb hung off the small pistols and sank into the
// revolvers (user 2026-11-25: "readjust the finger poses to the new gun sizes"). Each finger keeps its captured knuckle
// and the shape of its bend: the captured flexion plus s x its fist direction (XQH_FIST), s opened to XQH_WRAP_LO and
// closed until a phalanx comes within XQH_PAD_R of the gun's triangles: the PIP joint, then the middle and end of the
// middle and distal phalanges (the thumb: its proximal and distal). The proximal's middle lies along the grip's side
// whatever the curl (measured 4-12 mm off it on every gun), so it does not stop the closing, as the gun sits in the wrist (xqhTrigTarget's frame). A finger that touches even
// fully open, or never by XQH_WRAP_HI, keeps the captured bend. XR.cfg.wrap = false: the captured fingers as before.
// A finger is never opened past XQH_WRAP_OPEN for a shallow sink (the pinky on the 6-inch M19 sank 1.4 mm and the first
// touch from open came 19 degrees back).
// A finger already within XQH_WRAP_KEEP mm of its contact (skin on the surface, or sunk that little) keeps the captured
// bend: the solve only moves fingers that float or sink (the thumb on ITEM_00 sat 1.2 mm off the frame and the touch
// from open would have swung it 36 degrees along it).
const XQH_WRAP = ['thumb', 'middle', 'ring', 'pinky'], XQH_WRAP_LO = -0.7, XQH_WRAP_HI = 1.3, XQH_WRAP_STEP = 0.05, XQH_WRAP_OPEN = -0.15, XQH_WRAP_KEEP = 3;
// gun units (tris, Float32Array of the gun frame) -> the right wrist's frame (rig units)
function xqhGunToWrist(id, tris, rs) {
  const tg = xrTang(id), v = new THREE.Vector3(), out = new Float32Array(tris.length);
  for (let i = 0; i < tris.length; i += 3) {
    v.set(tris[i], tris[i + 1], tris[i + 2]).sub(tg).multiplyScalar(XR.gunS).applyQuaternion(XR_GRIP.q).add(XR_GRIP.web).divideScalar(rs);
    out[i] = v.x; out[i + 1] = v.y; out[i + 2] = v.z;
  }
  return out;
}
function xqhWrapSolve(S, C, T, rs) {
  const tri = new THREE.Triangle(), cp = new THREE.Vector3(), pr = XQH_PAD_R / rs, W = XQH_J.map(() => new THREE.Matrix4());
  const a3 = new THREE.Vector3(), b3 = new THREE.Vector3(), c3 = new THREE.Vector3(), out = {}, info = {};
  for (const f of XQH_WRAP) {
    const [a, b] = XQH_CH[f], base = xqhFlexOf(S, C, a, b), mx = Math.max(...XQH_FIST[f]), dir = XQH_FIST[f].map(d => d / mx);
    const k0 = f === 'thumb' ? a + 1 : a;
    // the triangles this finger can reach: within its length (+ the pad) of its first joint
    const o = new THREE.Vector3().setFromMatrixPosition(C[a]);
    let len = 0; for (let k = a; k <= b; k++) len += new THREE.Vector3().setFromMatrixPosition(C[k]).distanceTo(new THREE.Vector3().setFromMatrixPosition(C[k + 1]));
    const R = len + 2 * pr, near = [];
    for (let i = 0; i < T.length; i += 9) {
      let m = Infinity;
      for (let e = 0; e < 9; e += 3) m = Math.min(m, Math.hypot(T[i + e] - o.x, T[i + e + 1] - o.y, T[i + e + 2] - o.z));
      const cx = (T[i] + T[i + 3] + T[i + 6]) / 3 - o.x, cy = (T[i + 1] + T[i + 4] + T[i + 7]) / 3 - o.y, cz = (T[i + 2] + T[i + 5] + T[i + 8]) / 3 - o.z;
      const ext = Math.max(Math.hypot(T[i] - T[i + 3], T[i + 1] - T[i + 4], T[i + 2] - T[i + 5]), Math.hypot(T[i] - T[i + 6], T[i + 1] - T[i + 7], T[i + 2] - T[i + 8]));
      if (m < R || Math.hypot(cx, cy, cz) < R + ext) near.push(i);
    }
    const flex = s => base.map((x, k) => Math.min(1.9, Math.max(-0.35, x + s * dir[k])));
    const gap = s => {
      for (let k = 0; k < 25; k++) W[k].copy(C[k]);
      xqhFK(S, W, a, b, flex(s), true);
      let m = Infinity;
      for (let k = k0; k <= b; k++) {
        const p = new THREE.Vector3().setFromMatrixPosition(W[k]), q = new THREE.Vector3().setFromMatrixPosition(W[k + 1]);
        for (const pt of k === a ? [q] : [p.clone().lerp(q, 0.5), q]) for (const i of near) {
          tri.set(a3.fromArray(T, i), b3.fromArray(T, i + 3), c3.fromArray(T, i + 6)).closestPointToPoint(pt, cp);
          m = Math.min(m, cp.distanceTo(pt));
        }
      }
      return m - pr;
    };
    const g0 = gap(0);
    let s = 0, why = 'free';
    if (Math.abs(g0 * rs) <= XQH_WRAP_KEEP) why = 'in contact';
    else if (gap(XQH_WRAP_LO) <= 0) why = 'open touches';
    else {
      let lo = XQH_WRAP_LO, hi = null;
      for (let t = XQH_WRAP_LO + XQH_WRAP_STEP; t <= XQH_WRAP_HI + 1e-9; t += XQH_WRAP_STEP) { if (gap(t) > 0) lo = t; else { hi = t; break; } }
      if (hi !== null) { for (let it = 0; it < 8; it++) { const c = (lo + hi) / 2; if (gap(c) > 0) lo = c; else hi = c; } s = Math.max(XQH_WRAP_OPEN, lo); why = 'touch'; }
    }
    out[f] = flex(s);
    info[f] = {s: +s.toFixed(3), why, gap0mm: +(g0 * rs).toFixed(1), gapmm: +(gap(s) * rs).toFixed(1), tris: near.length};
  }
  return {flex: out, info};
}
function xqhWrapPose(S, gun) {
  const rs = XR.rig.getWorldScale(new THREE.Vector3()).x, id = gun.userData.id, key = id + ':' + XR.gunS + ':' + rs;
  if (S.wrap && S.wrap.key === key) return S.wrap;
  const T = xqhGunToWrist(id, xqhForeTris(gun), rs);
  return (S.wrap = Object.assign({key}, xqhWrapSolve(S, XQH.pose.right, T, rs)));
}
function xqhTrigPose(S, id) {
  const key = id + ':' + XR.gunS + ':' + XR.rig.getWorldScale(new THREE.Vector3()).x;
  if (S.trig && S.trig.key === key) return S.trig;
  const C = XQH.pose.right, t0 = xqhTrigTarget(id, 0);
  if (!t0) return (S.trig = {key, rest: null});
  const a = xqhIdxSolve(S, C, t0), b = xqhIdxSolve(S, C, xqhTrigTarget(id, 1));
  return (S.trig = {key, rest: a.x, pull: b.x, miss: [a.miss, b.miss]});
}

// the tracked joint group of a side, when its wrist is tracked
function xqhTracked(side) {
  if (XR.idle) return null;   // controllers laid down: Ark idle (xr.js xrIdleNow)
  const h = XR.hands.find(h => h.userData.side === side);
  return h && h.visible && h.joints && h.joints.wrist && h.joints.wrist.visible ? h : null;
}
function xqhGamepad(side) {
  const s = XR.src.find(s => s && s.handedness === side && !s.hand);
  return s && s.gamepad || null;
}
// world (game units) <-> the rig (metres)
function xqhToRig(wp, wq, out) {
  const rq = XR.rig.getWorldQuaternion(new THREE.Quaternion()).invert();
  return out.compose(XR.rig.worldToLocal(wp.clone()), rq.multiply(wq), _xqhOne);
}
// Ark's arms reach these (xr.js xrArms): the wrist's world position and rotation, null while the side shows no hand
function xqhWrist(side) {
  const S = XQH.side[side]; if (!S || !S.on) return null;
  const p = new THREE.Vector3(), q = new THREE.Quaternion();
  S.M[0].decompose(p, q, new THREE.Vector3());
  return {p: XR.rig.localToWorld(p), q: XR.rig.getWorldQuaternion(new THREE.Quaternion()).multiply(q)};
}
// the wrist in the rig (xr.js xrWatch)
function xqhWristRig(side) {
  const S = XQH.side[side]; if (!S || !S.on) return null;
  const p = new THREE.Vector3(), q = new THREE.Quaternion();
  S.M[0].decompose(p, q, new THREE.Vector3());
  return {p, q};
}
function xqhOn() { return !!(XQH.ok && (XQH.side.left.on || XQH.side.right.on)); }

// a hand holding its controller (rig space): the wrist behind the grip along the ray tipped 20 degrees down, the palm
// toward the middle; the fingers curled from the buttons
function xqhCtlHand(side, S, dt) {
  const T = xrCtl(side, false), G = xrCtl(side, true) || T;
  if (!T) return false;
  T.updateMatrixWorld(true); G.updateMatrixWorld(true);
  const rq = T.getWorldQuaternion(new THREE.Quaternion()), rx = new THREE.Vector3(1, 0, 0).applyQuaternion(rq);
  const ax = new THREE.Vector3(0, 0, -1).applyQuaternion(rq).applyAxisAngle(rx, -0.35);
  const palm = side === 'left' ? rx.clone() : rx.clone().negate();
  const wp = G.getWorldPosition(new THREE.Vector3()).addScaledVector(ax, -75).addScaledVector(palm, -12);
  const z = ax.clone().negate(), y = palm.clone().negate().addScaledVector(z, palm.dot(z)).normalize(), x = new THREE.Vector3().crossVectors(y, z);
  const wq = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  xqhToRig(wp, wq, S.M[0]);
  const gp = xqhGamepad(side), bt = i => (gp && gp.buttons[i]) || {pressed: false, touched: false, value: 0};
  // BONEWORKS OculusController.ProcessFingers (RVA 0x42e280): the index is the trigger plus a touch term that moves
  // toward 0.3 at 10/s while the trigger is touched; the thumb moves down at 25/s while it rests on the stick or a face
  // button or the stick is off centre (> 0.005); the other three follow the grip as it is
  const sa = gp && gp.axes || [], stick = Math.abs(sa[2] || 0) > 0.005 || Math.abs(sa[3] || 0) > 0.005;
  const toward = (v, t, d) => (v < t ? Math.min(t, v + d) : Math.max(t, v - d));
  S.sim.index = toward(S.sim.index, bt(0).touched ? 0.3 : 0, dt * 10);
  S.sim.thumb = toward(S.sim.thumb, bt(3).touched || bt(4).touched || bt(5).touched || stick ? 1 : 0, dt * 25);
  const want = {index: 0.1 + 0.9 * Math.min(1, bt(0).value + S.sim.index), thumb: 0.25 + 0.35 * S.sim.thumb};
  want.middle = want.ring = want.pinky = 0.25 + 0.75 * bt(1).value;
  // the left fist on a long gun's fore-end (xr.js xrForeTick): the index wraps it with the others
  if (side === 'left' && XR.fore && XR.fore.k > 0) want.index += (want.middle - want.index) * XR.fore.k;
  const e = 1 - Math.exp(-dt / XQH_EASE_S);
  for (const [f, [a, b]] of Object.entries(XQH_CH)) {
    S.curl[f] += (want[f] - S.curl[f]) * e;
    const fl = XQH_FIST[f].map(d => d * S.curl[f] * Math.PI / 180);
    if (f !== 'thumb') S.M[a - 1].multiplyMatrices(S.M[0], S.rel[a - 1]);    // the metacarpal at its bind place
    xqhFK(S, S.M, a, b, fl, false);
  }
  return true;
}

// the right hand on the gun the controller places (rig space); false when there is no gun in the hand
function xqhGunHand(S, dt) {
  const P = xrGunPose(), gun = VRB.gun;
  if (!P || !gun || !gun.visible) return false;
  const wq = P.gq.clone().multiply(XR_GRIP.q.clone().invert());
  const t = xrTang(gun.userData.id).multiplyScalar(XR.gunS).applyQuaternion(XR_GRIP.q);
  const wp = P.pos.clone().sub(XR_GRIP.web.clone().sub(t).applyQuaternion(wq));
  xqhToRig(wp, wq, S.M[0]);
  const C = XQH.pose.right;
  for (let i = 1; i < 25; i++) S.M[i].multiplyMatrices(S.M[0], C[i]);
  if (XR.cfg.wrap !== false) { const WP = xqhWrapPose(S, gun); for (const f in WP.flex) xqhFK(S, S.M, XQH_CH[f][0], XQH_CH[f][1], WP.flex[f], true); }
  // the index from the trigger: off it along the frame; touching it, the pad on this gun's trigger; the pull takes the
  // pad back with the blade (xqhTrigPose). A weapon with no trigger entry keeps the captured finger.
  const gp = xqhGamepad('right'), tr = gp && gp.buttons[0] || {touched: false, value: 0};
  const TP = xqhTrigPose(S, gun.userData.id), on = tr.touched || tr.value > 0;
  const want = !TP.rest ? [0, ...XQH.pose.idx] : on ? TP.rest.map((r, k) => r + (TP.pull[k] - r) * tr.value) : [0, ...XQH_IDX_OFF.map(d => d * Math.PI / 180)];
  if (!S.idx || S.idx.length !== 4) S.idx = want.slice();
  const e = 1 - Math.exp(-dt / XQH_EASE_S);
  for (let k = 0; k < 4; k++) S.idx[k] += (want[k] - S.idx[k]) * e;
  xqhFK(S, S.M, 6, 8, S.idx.slice(1), true, S.idx[0]);
  return true;
}

function xqhTick() {
  if (!XQH.load && XR.on) xqhLoad();
  const live = !!(XQH.ok && XR.on && renderer.xr.isPresenting && XR.rig && XR.cfg.qhands !== false);
  const now = performance.now(), dt = Math.min(0.1, Math.max(0, (now - (XQH.t || now)) / 1000)); XQH.t = now;
  if (!XQH.ok) return;
  for (const side of ['right', 'left']) {
    const S = XQH.side[side];
    if (S.root.parent !== XR.rig && XR.rig) XR.rig.add(S.root);
    S.on = false;
    if (!live) continue;
    const H = xqhTracked(side);
    if (H) {
      for (let i = 0; i < 25; i++) { const j = H.joints[XQH_J[i]]; if (j && j.visible) S.M[i].compose(j.position, j.quaternion, _xqhOne); }
      S.on = true; S.snap = 0; S.snapOn = false;
      continue;
    }
    if (side === 'right') { S.on = xqhGunHand(S, dt) || xqhCtlHand('right', S, dt); continue; }
    // left: holding its controller, or (near the gun) the captured support grip round the right hand, eased between
    if (!xqhCtlHand('left', S, dt)) continue;
    S.on = true;
    // a long gun's fore-end in the left fist (xr.js xrForeTick), the way BONEWORKS / Into the Radius snap the support hand
    // to a fore-end: the hand turned about the grip's centre into the third-person body's own hold on this gun
    // (XQH_FORE_HOLD), then laid on the fore-end with the fingers closed on it (xqhForeGrip)
    const fk = XR.fore ? XR.fore.k : 0, Pg = fk > 1e-3 && xrGunPose(), Lg = Pg && xrCtl('left', true), FH = Pg && XQH_FORE_HOLD[VRB.gun.userData.id];
    if (Lg && FH) {
      const ri = XR.rig.getWorldQuaternion(new THREE.Quaternion()).invert(), toRig = v => new THREE.Vector3(...v).applyQuaternion(Pg.gq).applyQuaternion(ri);
      const pos = i => new THREE.Vector3().setFromMatrixPosition(S.M[i]);
      const q = new THREE.Quaternion().slerp(xqhFrameQ(toRig(FH[0]), toRig(FH[1])).multiply(xqhFrameQ(pos(11).sub(pos(0)), pos(21).sub(pos(6))).invert()), fk);
      const c = XR.rig.worldToLocal(Lg.getWorldPosition(new THREE.Vector3()));
      const T = new THREE.Matrix4().makeTranslation(c.x, c.y, c.z).multiply(new THREE.Matrix4().makeRotationFromQuaternion(q)).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
      for (let i = 0; i < 25; i++) S.M[i].premultiply(T);
      xqhForeGrip(S, fk, Pg);
    }
    const R = XQH.side.right;
    let target = null;
    if (R.on && !xqhTracked('right') && VRB.gun && VRB.gun.visible && !(VRB_GUNS[VRB.gun.userData.id] || {}).long) {
      target = new THREE.Matrix4().multiplyMatrices(R.M[0], XQH.pose.lir);
      const d = new THREE.Vector3().setFromMatrixPosition(target).distanceTo(new THREE.Vector3().setFromMatrixPosition(S.M[0]));
      S.snapOn = S.snapOn ? d < XQH_SNAP_OUT : d < XQH_SNAP;
    } else S.snapOn = false;
    S.snap += ((S.snapOn ? 1 : 0) - S.snap) * (1 - Math.exp(-dt / XQH_SNAP_S));
    if (S.snap > 0.001 && target) {
      const C = XQH.pose.left, pa = new THREE.Vector3(), qa = new THREE.Quaternion(), pb = new THREE.Vector3(), qb = new THREE.Quaternion(), sc = new THREE.Vector3();
      for (let i = 0; i < 25; i++) {
        const B = i ? new THREE.Matrix4().multiplyMatrices(target, C[i]) : target;
        S.M[i].decompose(pa, qa, sc); B.decompose(pb, qb, sc);
        S.M[i].compose(pa.lerp(pb, S.snap), qa.slerp(qb, S.snap), _xqhOne);
      }
    }
  }
  // the bones (the joints' poses are the bones' local poses), and Ark's own hands hidden under them
  for (const side of ['right', 'left']) {
    const S = XQH.side[side];
    S.root.visible = S.on;
    if (S.on) for (let i = 0; i < 25; i++) S.M[i].decompose(S.bones[i].position, S.bones[i].quaternion, S.bones[i].scale);
  }
  xqhArkHands(live && xqhOn());
}

// Ark's hand primitive (ark_hands.glb: the skinned mesh that is not Ark_Body) shown or hidden; the skin colour taken
// from its texture once
function xqhArkHands(hide) {
  if (!XQH.arkHands && VRB.body) VRB.body.traverse(o => { if (o.isSkinnedMesh && o !== VRB.bodyMesh) XQH.arkHands = o; });
  const A = XQH.arkHands; if (!A) return;
  A.visible = !hide;
  if (XQH.skin === null) {
    XQH.skin = false;
    const im = A.material.map && A.material.map.image;
    try {
      const c = document.createElement('canvas'); c.width = 64; c.height = 64; const g = c.getContext('2d');
      g.drawImage(im, 0, 0, 64, 64); const d = g.getImageData(0, 0, 64, 64).data;
      let r = 0, gg = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128 && d[i] + d[i + 1] + d[i + 2] > 60) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++; }
      if (n) { XQH.skin = [r / n / 255, gg / n / 255, b / n / 255]; for (const s of Object.values(XQH.side)) if (!s.mesh.material.map) s.mesh.material.color.setRGB(...XQH.skin); }
    } catch (e) { console.warn('xrhands: skin colour', e); }
  }
}
