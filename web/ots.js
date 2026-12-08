// NOT THE GAME - over-the-shoulder third person for the personal build (user 2026-10-23: "add over the shoulder mod like
// we tried in RE Survivor project SDK branch. I need Ark controlled like Leon Kennedy model with various weapons use ...
// I was happy with how Ark moved in RE SDK branch but we never finished aiming and shooting part"; "like this [the SDK's
// shoulder view] or like RE4 game"). Off by default: V in game mode, or F10 > Game > over-the-shoulder view.
//
//   the camera   RE4's (re4/src/game/cam_qfps.cpp: g_transOfs[0] while moving, g_readyOfs[0] while the right button
//                aims, the mid sites; user 2026-10-23: "compare camera height to resident evil 4, seems too low"): it
//                orbits a point over the player's axis with the mouse's facing and pitch (fps.g / fps.p, which still
//                turn the player in the game) and looks RE4's few degrees below the mouse's pitch. It never goes
//                through the room: a ray from his head to the camera pulls it in at the first room surface (actors do not).
//   the aim      the game still fires every shot from its own eye (0x8006356C/70, gvmworker.js fpsFrame, tested by
//                800703E0). The view's centre ray meets the room or an actor at P; P is projected into the game's own
//                camera (the eye, our facing and pitch, its GTE H) and that offset is sent as fps.aim, so the game's
//                crosshair lands on what the reticle (the game's crosshair sprite, at the view's centre) covers. The
//                barrel is turned onto P as well.
//   Ark          EV_01A (the SDK's pawn_ark_anim: his own idle 0, walk 1, run 2), at the game's player position and the
//                facing; the clip and its speed come from how the player really moved between the game's frames, the
//                planted foot keeps the clip's stride (no sliding), backwards plays the walk reversed, a strafe turns the
//                hips toward it.
//   the arms     Leon's (RE2: leon_ots.json from tools/leon_ots_export.py) per weapon group: stand / walk / run holds,
//                aim straight / up / down blended to the pitch, his fire clip on every real round (GVM.B.shot), the
//                reload clip when the magazine refills, the raise clip after a weapon change. The torso, head and arms
//                take his local rotations (both rigs have identity rests in the same axes); Ark's own bone lengths.
//   the gun      the game's pickup model of the equipped weapon (ITEM_00..08, vrbody.js VRB_GUNS / the modded GLB with
//                its slide) in his right hand: a placement per weapon in the hand's own frame (Leon's gun frame by
//                default; G opens the placement editor), the left hand kept on it; the game's own muzzle flash board
//                at its barrel.
// Weapon: the slot 0x800A8970 -> +0 item id (gvmworker.js frame msg `wpn`, added by ots/apply_ots.py).

const OTS = {on: false, live: false, fc: false, yh: null, gc: false, load: null, ark: null, leon: null, t: 0, ph: 0, idleT: 0,
  v: [0, 0], vB: null, cw: [1, 0, 0], tw: 0, aimW: 0, aimHold: 0, fire: null, act: null, shot: null,
  ammo: null, wpn: -1, guns: {}, gun: null, gunId: -1, cd: null, aim: null, hit: null, P: null, eye: null, ms: 0,
  gp: {}, ar: {}, gpD: {}, arD: {}, ps: {}, psD: {}, ray: new THREE.Raycaster(), stat: {camPull: 0, aimErr: null}};
// The cameras, RE4's (re4/src/game/cam_qfps.cpp, player space, Leon's units = game units here: Ark is 1736 tall):
//   moving   g_transOfs[0] mid site: camera (-500, 1765, -1190), target (0, 1340, 1480), fovy 50
//   aiming   g_readyOfs[0] mid site: camera (-530, 1765, -590), target (-65, 1340, 1480), fovy 45
// as an orbit: x right of his axis, h the orbit point's height, d the camera's distance from it along the view, tilt
// the view's angle below the mouse's pitch (atan of the camera-to-target drop: 9.0 and 11.3 degrees). At the mouse's
// level the orbit puts the camera exactly at RE4's mid site (h + d sin tilt = 1765, d cos tilt = 1190 / 590); looking up
// it drops toward RE4's up site (moving: measured 886 high 987 back against RE4's 885 / 1050). yaw: the view turned in
// toward his axis as RE4's target x is (moving 500 -> 0 over 2670: 10.6 degrees; aiming 530 -> 65 over 2070: 12.7), which
// is what keeps him in the picture at the aim camera's 590 behind.
const OTS_CAM_KEYS = ['x', 'h', 'd', 'fov'];   // the per-weapon camera fields the G editor tunes (OTS.cm[wpn].move / .aim)
const OTS_CAM = {move: {x: 500, h: 1577, d: 1205, tilt: 9.0, yaw: 10.6, fov: 50}, aim: {x: 530, h: 1647, d: 602, tilt: 11.3, yaw: 12.7, fov: 45},
  near: 10, wall: 70};
// which RE2 hold each weapon (slot item id) takes: the pistols the handgun, the magnums their own, the shotgun Leon's,
// the rocket launcher Leon's (aim straight and fire only), the grenade gun Claire's grenade launcher (no reload). Their
// up / down aim is the barrel turn on the straight pose (otsAimFix, up to 50 degrees) and their reload the raise clip
// back and forth: both DERIVED, RE2 has no such clips
const OTS_LEON = {0: '02_handgun', 1: '02_handgun', 2: '02_handgun', 3: '02_handgun', 4: '07_shotgun', 5: '05_magnum',
  6: '06_custom_magnum', 7: '11_rocket_launcher', 8: '09_grenade_launcher'};
const OTS_NAMES = ['Handgun A', 'Handgun B', 'Handgun C', 'Handgun D', 'Shotgun', 'Magnum', 'Custom Magnum', 'Rocket Launcher', 'Grenade Gun'];
// Ark's coordinates (EV_01A) <- Leon's parts: torso, head, right arm / forearm / hand, left arm / forearm / hand
const OTS_UP = [[1, 0], [2, 8], [5, 9], [9, 10], [13, 11], [6, 12], [10, 13], [14, 14]];
const OTS_UPSET = [1, 2, 4, 5, 6, 9, 10, 13, 14];
// Ark's own clips (the SDK's _pawnIdleClip / _pawnWalkClip / _pawnRunClip) and their stride: game units the planted foot
// travels per cycle (EV_01A.bin measured: walk 21.3 a frame x 49, run 71 a frame x 24). At the clips' own 30 frames a
// second the walk is 0.64 m/s and the run 2.13 m/s; the game moves him 2400 a second walking (80 a game frame, measured
// 39.8 a VBlank), 4500 running and 1800 backwards. Foot-locked, the walk clip at the game's walk would be 2.3 cycles a
// second (4.6 steps, the "not realistic" the user saw), so forward and sideways take the run clip (game walk 1.4 cycles,
// 2.8 steps a second; game run 2.6 cycles, 5.3 steps) and backwards the walk clip reversed (1.7 cycles, 3.4 short steps).
// 2026-12-06 (user: "Ark's idle animation should be EV_002 Clip 0, Walking - EV_005 Clip 1, Running EV_014 clip 1. Make
// sure walking and running speeds are just right because the current system is not acceptable"): those three are
// byte-identical to EV_01A clips 0 / 1 / 2 (md5 of the matrices), so the data stays; what changes is how they are driven.
// Walking (forward, sideways with the hips turned, backwards reversed) plays the walk clip, running the run clip, and
// OTS moves him at each clip's own planted-foot speed at the game's 30 frames a second (OTS_MV_CLIP, game units a
// game frame: walk 21, run 71), so the clips play at exactly their own rate (1.00x) with no foot sliding. NOT THE GAME
// speeds (the game: walk 80, back 60, run 150). The CMU legs (otsloco.js) are now off unless localStorage otsLoco = '1'.
const OTS_CLIPS = [0, 1, 2], OTS_STRIDE = [0, 1044, 1704];
const OTS_SPD = {idle: 12, run: 46};    // game units a game frame: idle below, run above (between walk 21 and run 71)
const OTS_MV_CLIP = [30, 30, 30, 85];   // walk, strafe, back, run (otsloco_w.js / fpsFrame); walk 30 everywhere (user 2026-12-06: "make walking 40", then "30", forward / sideways / back); run 85 (user 2026-12-06: "closer to original" -> 150, then "make it 100", then "100 running is too much, let's make it 85"; the game's is 150); diagonals capped to it (otsloco_w.js OTS_SIDE); localStorage otsSpeed = '0': the game's
// Ark's hands are open (EV_01A has no weapon fist, Leon's PLW does): the fingers (hand y > 115) are curled about the
// knuckle line toward the palm (+z on the right hand, -z on the left) so the grip has a fist to sit in
const OTS_CURL = {y0: 118, z0: 17, ang: 2.1};

function otsOn() { return OTS.on && !(window.XR && XR.on); }
// F10 > Beta content "playable EV_017" (user 2026-12-06: "add EV_01 as playable model (turned on in F10 menu beta section)";
// EV_017 is the one EV_01x actor that is not Ark's mesh: its own mesh and TIM on the same 17-coordinate rig, bone offsets
// within 1% of EV_01A's, so EV_01A's clips drive it unchanged). NOT THE GAME. localStorage otsModel017 = '1'.
function otsModelId() { try { return localStorage.getItem('otsModel017') === '1' ? 'EV_017' : 'EV_01A'; } catch (e) { return 'EV_01A'; } }
// a switch while loaded: drop the old model, the next frame loads the new one (otsFrame: !OTS.ark -> otsLoad)
function otsModelSwap() {
  if (!OTS.ark || OTS.ark.mid === otsModelId()) return;
  if (OTS.ark.o.parent) OTS.ark.o.parent.remove(OTS.ark.o);
  OTS.ark = null; OTS.load = null;
  if (OTS.on) otsLoad();
}

// ---------------------------------------------------------------- loading
function otsLoad() {
  if (OTS.load) return OTS.load;
  const MID = otsModelId();
  // every gun loaded up front: a first switch to an unloaded one left the hand empty for about two seconds
  for (let i = 0; i <= 8; i++) otsGun(i).catch(() => {});
  OTS.load =Promise.all([fetch('models/EV_01A.json').then(r => r.json()), fetch('models/EV_01A.bin').then(r => r.arrayBuffer()),
    fetch('mods/ots/leon_ots.json?v=1792890000').then(r => r.json()), otsPlaceLoad(),
    MID === 'EV_01A' ? null : fetch(`models/${MID}.json`).then(r => r.json()), MID === 'EV_01A' ? null : fetch(`models/${MID}.bin`).then(r => r.arrayBuffer())])
    .then(([meta, bin, leon, , mm, mb]) => {
    // the mesh and its texture from the chosen model (otsModelId), the clips and the rest table always EV_01A's
    const MM = mm || meta, MB = mb || bin;
    const A = MM.atlas, cols = A.w / 256;
    const px = new Uint8Array(MB.slice(0, A.w * A.h * 4)); px.fill(255, px.length - 4);
    const tx = new THREE.DataTexture(px, A.w, A.h, THREE.RGBAFormat);
    tx.magFilter = tx.minFilter = THREE.NearestFilter; tx.flipY = false; tx.needsUpdate = true;
    const C = MM.corners, n = C.length, g = new THREE.BufferGeometry(), uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
    // the fists (see OTS_CURL)
    const cu = OTS_CURL, cs = Math.cos(cu.ang), sn = Math.sin(cu.ang);
    for (const c of C) {
      if ((c[3] !== 13 && c[3] !== 14) || c[1] <= 115) continue;
      const s = c[3] === 13 ? 1 : -1, ry = c[1] - cu.y0, rz = s * c[2] - cu.z0;
      c[1] = Math.round(cu.y0 + ry * cs - rz * sn); c[2] = s * Math.round(cu.z0 + ry * sn + rz * cs);
    }
    C.forEach((c, i) => {   // as events.js evActor
      if (c[8] >= 0) { uv[i * 2] = ((c[8] % cols) * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(c[8] / cols) * 256 + c[10] + 0.5) / A.h; }
      else { uv[i * 2] = (A.w - 0.5) / A.w; uv[i * 2 + 1] = (A.h - 0.5) / A.h; }
      col.set(c[14] & 1 ? [1, 1, 1] : [c[11] / 128, c[12] / 128, c[13] / 128], i * 3);
    });
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(g, vrbOtl(actorDepthCue(new THREE.MeshBasicMaterial({map: tx, vertexColors: true, alphaTest: 0.01, side: THREE.DoubleSide}))));   // vrbody.js vrbOtl: fire boards meet Ark by depth
    mesh.frustumCulled = false;
    actorStp(mesh, C);
    const o = new THREE.Group(); o.add(mesh); o.visible = false; o.userData.vrb = true;   // vrb: not a barrel / aim target
    root.add(o);
    const nc = meta.coords;
    // the clips as quaternions + translations per frame and coordinate (model space, game axes)
    const m4 = new THREE.Matrix4(), clips = {};
    for (const ci of OTS_CLIPS) {
      const c = meta.clips.find(x => x.clip === ci); if (!c) continue;
      const W = new Float32Array(bin, c.off, c.frames * c.n * 12), Q = [], T = [];
      for (let i = 0; i < c.frames * c.n; i++) {
        const m = W.subarray(i * 12, i * 12 + 12);
        m4.set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
        Q.push(new THREE.Quaternion().setFromRotationMatrix(m4)); T.push(new THREE.Vector3(m[9], m[10], m[11]));
      }
      clips[ci] = {n: c.frames, Q, T};
    }
    // Ark's bone offsets in the parent's frame, from the rest table: R_parent^T (t_k - t_parent)
    const rq = meta.rest.map(m => { m4.set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1); return new THREE.Quaternion().setFromRotationMatrix(m4); });
    const lt = meta.rest.map((m, k) => { const p = meta.parents[k]; if (p < 0) return new THREE.Vector3(m[9], m[10], m[11]);
      const r = meta.rest[p]; return new THREE.Vector3(m[9] - r[9], m[10] - r[10], m[11] - r[11]).applyQuaternion(rq[p].clone().invert()); });
    // Leon: quaternions per clip, frame, part
    for (const W of Object.values(leon.weapons)) for (const c of Object.values(W.clips))
      c.Q = c.q.map(f => { const a = []; for (let i = 0; i < f.length; i += 4) a.push(new THREE.Quaternion(f[i], f[i + 1], f[i + 2], f[i + 3])); return a; });
    for (const c of Object.values(leon.react || {})) {
      c.Q = c.q.map(f => { const a = []; for (let i = 0; i < f.length; i += 4) a.push(new THREE.Quaternion(f[i], f[i + 1], f[i + 2], f[i + 3])); return a; });
      c.T = c.t.map(v => new THREE.Vector3(v[0], v[1], v[2]));
    }
    const AM = MM === meta ? meta : Object.assign({}, meta, {id: MM.id, corners: MM.corners, atlas: MM.atlas});   // the mesh's corners on EV_01A's rig
    OTS.ark ={meta: AM, mid: MID, mesh, o, nc, clips, lt, rev: new Float32Array(nc * 12), Q: [], T: [],
      a: {mesh, meta: AM, o, revPose: null, light: 'game'}};
    for (let k = 0; k < nc; k++) { OTS.ark.Q.push(new THREE.Quaternion()); OTS.ark.T.push(new THREE.Vector3()); }
    OTS.ark.a.revPose = OTS.ark.rev;
    OTS.ark.c0 = AM.corners.map(c => [c[0], c[1], c[2]]); otsPartsMesh();
    OTS.leon = leon;
    // Leon's root height (PLD walk-back frame 0, -1030.3) against Ark's standing torso: the reaction clips' torso height
    if (leon.react && clips[OTS_CLIPS[0]]) OTS.rxS = clips[OTS_CLIPS[0]].T[1].y / leon.react.walk_back.t[0][1];
    for (const W of Object.values(leon.weapons)) otsPitchCal(W);
    return OTS;
  });
  OTS.load.catch(e => console.warn('ots: load failed', e));
  return OTS.load;
}

// ---------------------------------------------------------------- poses
const _q = new THREE.Quaternion(), _v = new THREE.Vector3(), OTS_Y = new THREE.Vector3(0, 1, 0);
// one of Ark's clips at a fractional frame (wraps), into Q / T
function otsClipPose(ci, fr, Q, T) {
  const c = OTS.ark.clips[ci], n = c.n, nc = OTS.ark.nc;
  fr = ((fr % n) + n) % n;
  const f0 = Math.floor(fr), f1 = (f0 + 1) % n, w = fr - f0;
  for (let k = 0; k < nc; k++) {
    Q[k].copy(c.Q[f0 * nc + k]).slerp(c.Q[f1 * nc + k], w);
    T[k].copy(c.T[f0 * nc + k]).lerp(c.T[f1 * nc + k], w);
  }
}
// one of Leon's clips at a fractional frame: 15 local quaternions (loop or clamp)
function otsLeonPose(W, name, fr, loop, out) {
  const c = W.clips[name]; if (!c) return null;
  const n = c.n;
  fr = loop ? ((fr % n) + n) % n : Math.max(0, Math.min(n - 1, fr));
  const f0 = Math.floor(fr), f1 = loop ? (f0 + 1) % n : Math.min(n - 1, f0 + 1), w = fr - f0;
  out = out || c.Q[0].map(() => new THREE.Quaternion());
  for (let i = 0; i < 15; i++) out[i].copy(c.Q[f0][i]).slerp(c.Q[f1][i], w);
  return out;
}
function otsMix(A, B, w) { if (!B || w <= 0) return A; for (let i = 0; i < A.length; i++) A[i].slerp(B[i], Math.min(1, w)); return A; }
// The upper body on a torso frame: Ark's coordinates 1, 2, 4, 5, 6, 9, 10, 13, 14 from Leon's local rotations and
// Ark's own bone offsets. R0: the model frame of the rig (EV_01A coordinate 0), t1: the torso's position.
function otsUpper(L, R0, t1, Q, T) {
  const lt = OTS.ark.lt;
  Q[1].copy(R0).multiply(L[0]); T[1].copy(t1);
  const put = (k, p, li) => { Q[k].copy(Q[p]).multiply(li >= 0 ? L[li] : _q.identity()); T[k].copy(lt[k]).applyQuaternion(Q[p]).add(T[p]); };
  put(2, 1, 8); put(4, 1, -1);
  put(5, 1, 9); put(9, 5, 10); put(13, 9, 11);
  put(6, 1, 12); put(10, 6, 13); put(14, 10, 14);
}

// ---------------------------------------------------------------- the gun's placement in the hand
// A placement maps the gun's own frame (-Z the barrel, +Y its top, origin the grip anchor of vrbody.js VRB_GUNS) into
// the right hand's (EV_01A coordinate 13, PSX axes: y from the wrist along the fingers, x the thumb's side). Default:
// Leon's gun frame in his weapon hand (leon_poses.json hand_gun: barrel, up, the fist's middle). Edited ones (G) are
// kept per weapon in data/saves/ots_gun_place.json (PUT /saves/, the app's server) with localStorage as the backup.
const OTS_PLACE_URL = 'saves/ots_gun_place.json';
function otsPlaceDefault(wpn) {
  const W = OTS.leon.weapons[OTS_LEON[wpn]], h = W.hand;
  const z = new THREE.Vector3(...h.barrel).normalize().negate(), up = new THREE.Vector3(...h.up);
  const y = up.addScaledVector(z, -up.dot(z)).normalize(), x = new THREE.Vector3().crossVectors(y, z);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  return {p: h.grip.slice(), q: q.toArray()};
}
// Order: the user's edits (saves), then the baked defaults (mods/ots/place_defaults.json, ots/bake_place.py), then Leon
function otsPlaceGet(wpn) { return OTS.gp[wpn] || OTS.gpD[wpn] || otsPlaceDefault(wpn); }
function otsPlaceMat(pl, out) { const k = pl.s || 1; return (out || new THREE.Matrix4()).compose(new THREE.Vector3(...pl.p), new THREE.Quaternion(...(pl.q || [0, 0, 0, 1])), new THREE.Vector3(k, k, k)); }
// The arms (user 2026-10-23 "adjust the position of hands, arms, and the gun itself"), per weapon and editor pose
// (aim / up / down / fire / hold): rh, lh = {p, q} offsets of the hand in its base frame (the right hand's is Leon's
// hand, which the gun hangs on, so the gun stays where it is; the left hand's is Leon's left hand carried with the gun,
// or Ark's own hanging arm when lhFree), re, le = {p} elbow pole offsets in the model frame (the bend direction of the
// two-bone IK), lhFree = the left hand off the gun (one-handed)
// jK (user 2026-10-23 "add more points for adjustment"): every EV_01A coordinate's own turn q and shift p in its
// parent's frame (the subtree turns about the joint and moves with it; the wrists j13 / j14 after the IK, so they turn the
// hand whatever its target). parts[K] = {s, ch}: a uniform scale of the part's own mesh, global; ch: its children's
// positions (and meshes) scale with it. The torso's subtree leaves out the pelvis branch (3: the legs) in both.
// EV_01A: 17 coordinates, parents [-1, 0, 1, 1, 1, 1, 1, 3, 3, 5, 6, 7, 8, 9, 10, 11, 12]; no neck, clavicle, spine
// segment, forearm-twist or separate wrist bones (the hand pivots at the wrist), 4 is a flat quad at the neck
const OTS_JN = {1: 'torso (spine lean)', 2: 'head', 3: 'hips (pelvis, legs)', 4: 'neck cap', 5: 'right shoulder (upper arm)',
  6: 'left shoulder (upper arm)', 7: 'right thigh', 8: 'left thigh', 9: 'right forearm (elbow, twist)', 10: 'left forearm (elbow, twist)',
  11: 'right shin (knee)', 12: 'left shin (knee)', 13: 'right wrist', 14: 'left wrist', 15: 'right foot', 16: 'left foot'};
const OTS_JK = Object.keys(OTS_JN).map(Number);
const OTS_ID = {p: [0, 0, 0], q: [0, 0, 0, 1]}, OTS_ARM = ['rh', 'lh', 're', 'le'], OTS_ADJ = OTS_ARM.concat(OTS_JK.map(k => 'j' + k));
function otsSub(k) {
  const C = OTS.subC || (OTS.subC = {}); if (C[k]) return C[k];
  const P = OTS.ark.meta.parents, out = [k];
  for (let m = k + 1; m < P.length; m++) if (out.includes(P[m]) && !(k === 1 && m === 3)) out.push(m);
  return C[k] = out;
}
// mode 'up': the upper body only (the aim's measuring pass), 'all': every joint but the wrists, 'wrist': the wrists
function otsJointAdj(Q, T, J, mode) {
  const P = OTS.ark.meta.parents;
  for (const k of OTS_JK) {
    const wr = k === 13 || k === 14;
    if (mode === 'wrist' ? !wr : wr || (mode === 'up' && !OTS_UPSET.includes(k))) continue;
    const r = J['j' + k]; if (!r) continue;
    const Qp = Q[P[k]], d = Qp.clone().multiply(new THREE.Quaternion(...(r.q || OTS_ID.q))).multiply(Qp.clone().invert());
    const c = T[k].clone(), off = new THREE.Vector3(...r.p).applyQuaternion(Qp);
    for (const m of otsSub(k)) { Q[m].premultiply(d); T[m].sub(c).applyQuaternion(d).add(c).add(off); }
  }
}
function otsPart(k) { return OTS.ps[k] || OTS.psD[k] || null; }
const otsPartCh = (pa, k) => { const r = otsPart(pa); return !!(r && r.ch) && !(pa === 1 && k === 3); };
// the meshes: each corner from its unscaled position (OTS.ark.c0) by its part's scale times its scaled ancestors'
function otsPartsMesh() {
  const K = OTS.ark; if (!K) return;
  const P = K.meta.parents, C = K.meta.corners, inh = [], e = [];
  for (let k = 0; k < K.nc; k++) {
    inh[k] = P[k] < 0 ? 1 : inh[P[k]] * (otsPartCh(P[k], k) ? otsPart(P[k]).s : 1);
    e[k] = inh[k] * (otsPart(k) ? otsPart(k).s : 1);
  }
  C.forEach((c, i) => { const v = K.c0[i], f = e[c[3]]; c[0] = v[0] * f; c[1] = v[1] * f; c[2] = v[2] * f; });
}
// the children's positions of a part scaled with them (mode as otsJointAdj: 'up' the upper body only). Before the IK and
// the gun's hand frame, so a longer arm carries the gun and the IK works on the scaled bones
function otsPartsPos(T, mode) {
  for (let k = 1; k < T.length; k++) {
    const r = otsPart(k); if (!r || !r.ch || r.s === 1 || (mode === 'up' && !OTS_UPSET.includes(k))) continue;
    for (const m of otsSub(k)) if (m !== k) T[m].sub(T[k]).multiplyScalar(r.s).add(T[k]);
  }
}
function otsArmItem(wpn, pose, it) {
  const r = OTS.ar[wpn] && OTS.ar[wpn][pose]; if (r && r[it] !== undefined) return r[it];
  const d = OTS.arD[wpn] && OTS.arD[wpn][pose]; return d && d[it] !== undefined ? d[it] : null;
}
function otsArmRec(wpn, pose, make) {
  if (!OTS.ar[wpn]) { if (!make) return null; OTS.ar[wpn] = {}; }
  if (!OTS.ar[wpn][pose] && make) OTS.ar[wpn][pose] = {};
  return OTS.ar[wpn][pose] || null;
}
const OTS_PLACE_DEF = 'mods/ots/place_defaults.json';
function otsPlaceRead(j, gp, ar, ps, cm) {
  if (!j) return;
  if (cm) for (const [w, st] of Object.entries(j.cams || {})) for (const [k, v] of Object.entries(st || {})) if (OTS_CAM[k] && v) {
    const o = {}; for (const f of OTS_CAM_KEYS) if (Number.isFinite(+v[f])) o[f] = +v[f];
    if (Object.keys(o).length) ((cm[w] = cm[w] || {})[k] = o);
  }
  for (const [k, v] of Object.entries(j.guns || {})) if (v && v.p && v.q) { gp[k] = {p: v.p.map(Number), q: v.q.map(Number)}; if (+v.s > 0 && +v.s !== 1) gp[k].s = +v.s; }
  for (const [k, v] of Object.entries(j.parts || {})) if (v && +v.s > 0) ps[k] = {s: +v.s, ch: !!v.ch};
  for (const [w, poses] of Object.entries(j.arms || {})) for (const [ps, r] of Object.entries(poses || {})) {
    const o = (ar[w] = ar[w] || {})[ps] = {};
    for (const it of OTS_ADJ) if (r[it] && r[it].p) o[it] = {p: r[it].p.map(Number), q: (r[it].q || OTS_ID.q).map(Number)};
    if (r.lhFree !== undefined) o.lhFree = !!r.lhFree;
  }
}
function otsPlaceLoad() {
  let ls = null; try { ls = JSON.parse(localStorage.getItem('otsGunPlace') || 'null'); } catch (e) {}
  const get = u => fetch(u + '?t=' + Date.now()).then(r => r.ok ? r.json() : null).catch(() => null);
  return Promise.all([get(OTS_PLACE_DEF), get(OTS_PLACE_URL)]).then(([d, j]) => {
    OTS.gpD = {}; OTS.arD = {}; OTS.psD = {}; OTS.cmD = {}; otsPlaceRead(d, OTS.gpD, OTS.arD, OTS.psD, OTS.cmD);
    OTS.gp = {}; OTS.ar = {}; OTS.ps = {}; OTS.cm = {}; otsPlaceRead(j && (j.guns || j.arms || j.parts || j.cams) ? j : ls, OTS.gp, OTS.ar, OTS.ps, OTS.cm);
    otsPartsMesh();
  });
}
function otsPlaceSave() {
  if (window.OTS_NOSAVE) return Promise.resolve(false);   // tests on a build whose data/saves the user's own app shares
  const doc = {note: 'NOT THE GAME: ots.js edits per weapon item id. guns: the gun frame in Ark\'s right hand (EV_01A coord 13); ' +
    'arms[weapon][pose]: rh / lh hand offsets {p, q} in the hand\'s base frame, re / le elbow pole offsets {p} (model frame), lhFree, ' +
    'jK joint turns {p, q} in the parent coordinate\'s frame; guns[w].s the gun\'s scale; parts[K] {s, ch} part scales (all poses); ' +
    'cams[weapon].move / .aim {x shoulder offset, h height, d distance, fov} over the RE4 camera (OTS_CAM); game units',
    saved: new Date().toISOString(), guns: OTS.gp, arms: OTS.ar, parts: OTS.ps, cams: OTS.cm};
  const s = JSON.stringify(doc, null, 1);
  try { localStorage.setItem('otsGunPlace', s); } catch (e) {}
  return fetch(OTS_PLACE_URL, {method: 'PUT', body: s}).then(r => r.ok, () => false);
}
// the gun's barrel in model space: its placement on the hand's frame (Q, T coordinate 13)
const _M = new THREE.Matrix4(), _H = new THREE.Matrix4();
function otsHandMat(Q, T, out, k) { return (out || new THREE.Matrix4()).compose(T[k || 13], Q[k || 13], new THREE.Vector3(1, 1, 1)); }
function otsBarrel(W, Q, T, pl, muzzle) {
  const M = otsHandMat(Q, T, _H).multiply(otsPlaceMat(pl, _M)), q = new THREE.Quaternion().setFromRotationMatrix(M);
  const mz = muzzle || new THREE.Vector3(0, 0, -Math.hypot(...W.hand.muzzle.map((v, i) => v - W.hand.grip[i])));
  return {d: new THREE.Vector3(0, 0, -1).applyQuaternion(q), up: new THREE.Vector3(0, 1, 0).applyQuaternion(q),
    grip: new THREE.Vector3().setFromMatrixPosition(M), muzzle: mz.clone().applyMatrix4(M), M};
}
const otsPitch = d => Math.atan2(-d.y, Math.hypot(d.x, d.z));   // game axes: up is -y
// the barrel pitch of each aim pose (for the blend toward the camera's pitch), Leon's own gun frame
function otsPitchCal(W) {
  const Q = OTS.ark.Q.map(q => q.clone()), T = OTS.ark.T.map(t => t.clone()), R0 = OTS.ark.clips[0].Q[0];
  const wpn = +Object.keys(OTS_LEON).find(k => OTS.leon.weapons[OTS_LEON[k]] === W), pl = otsPlaceDefault(wpn);
  W.pitch = {};
  for (const nm of ['11_aim_straight', '13_aim_up', '15_aim_down']) {
    const L = otsLeonPose(W, nm, 0, false); if (!L) continue;
    otsUpper(L, R0, new THREE.Vector3(0, -1031, 0), Q, T);
    W.pitch[nm] = otsPitch(otsBarrel(W, Q, T, pl).d);
  }
}
// aim (or fire) pose at pitch p: straight blended toward up / down by the measured barrel pitches
function otsAimPose(W, p, fire, fr) {
  const P = W.pitch, s = fire ? '10_fire_straight' : '11_aim_straight', up = fire ? '12_fire_up' : '13_aim_up', dn = fire ? '14_fire_down' : '15_aim_down';
  const A = otsLeonPose(W, s, fr, false);
  const p0 = P['11_aim_straight'] || 0;
  if (p > p0 && W.clips[up] && P['13_aim_up'] > p0) return otsMix(A, otsLeonPose(W, up, fr, false), (p - p0) / (P['13_aim_up'] - p0));
  if (p < p0 && W.clips[dn] && P['15_aim_down'] < p0) return otsMix(A, otsLeonPose(W, dn, fr, false), (p - p0) / (P['15_aim_down'] - p0));
  return A;
}
// two bones (coordinates s, e, w: shoulder, elbow, wrist) onto a wrist target, the bend kept in the arm's own plane
// (or toward pole, a model-space point: the editor's elbow handle)
function otsIk2(Q, T, s, e, w, tgt, qw, pole) {
  const S = T[s], E = T[e], Wc = T[w].clone();
  const a = E.distanceTo(S), b = Wc.distanceTo(E), dv = tgt.clone().sub(S), d = Math.max(Math.abs(a - b) + 1, Math.min(a + b - 1, dv.length()));
  const n = dv.normalize(), pv = (pole || E).clone().sub(S); pv.addScaledVector(n, -pv.dot(n));
  if (pv.lengthSq() < 1e-6) pv.set(0, 1, 0).addScaledVector(n, -n.y); pv.normalize();
  const ca = (a * a + d * d - b * b) / (2 * a * d), sa = Math.sqrt(Math.max(0, 1 - ca * ca));
  const E2 = S.clone().addScaledVector(n, a * ca).addScaledVector(pv, a * sa);
  const q1 = new THREE.Quaternion().setFromUnitVectors(E.clone().sub(S).normalize(), E2.clone().sub(S).normalize());
  Q[s].premultiply(q1);
  const v = Wc.sub(E).applyQuaternion(q1), W2 = S.clone().addScaledVector(n, d);
  const q2 = new THREE.Quaternion().setFromUnitVectors(v.normalize(), W2.clone().sub(E2).normalize());
  Q[e].premultiply(q1).premultiply(q2); T[e].copy(E2); T[w].copy(W2); Q[w].copy(qw);
}

// ---------------------------------------------------------------- the gun
function otsGun(id) {
  if (OTS.guns[id]) return OTS.guns[id];
  const name = 'ITEM_' + id.toString(16).toUpperCase().padStart(2, '0'), G = VRB_GUNS[id];
  // its own copy (vrbody.js keeps VRB.gun for the VR body and hides it every frame while that is off)
  OTS.guns[id] = vrbGunGlb(id, name, G).catch(() => Promise.all([fetch(`models/${name}.json`).then(r => r.json()), fetch(`models/${name}.bin`).then(r => r.arrayBuffer())]).then(([meta, bin]) => {
    const A = meta.atlas, cols = A.w / 256;
    const px = new Uint8Array(bin.slice(0, A.w * A.h * 4)); px.fill(255, px.length - 4);
    const tx = new THREE.DataTexture(px, A.w, A.h, THREE.RGBAFormat);
    tx.magFilter = tx.minFilter = THREE.NearestFilter; tx.flipY = false; tx.needsUpdate = true;
    const C = meta.corners, n = C.length, pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
    C.forEach((c, i) => {
      pos.set(vrbGunLocal(G, c[0], c[1], c[2]), i * 3);
      if (c[8] >= 0) { uv[i * 2] = ((c[8] % cols) * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(c[8] / cols) * 256 + c[10] + 0.5) / A.h; }
      else { uv[i * 2] = (A.w - 0.5) / A.w; uv[i * 2 + 1] = (A.h - 0.5) / A.h; }
      col.set(c[14] & 1 ? [1, 1, 1] : [c[11] / 128, c[12] / 128, c[13] / 128], i * 3);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, vrbOtl(vrbGteLight(actorDepthCue(new THREE.MeshBasicMaterial({map: tx, vertexColors: true, alphaTest: 0.01, side: THREE.DoubleSide})))));
    m.frustumCulled = false;
    const o = new THREE.Group(); o.add(m); o.userData.vrb = true; o.userData.id = id;
    o.userData.muzzle = new THREE.Vector3(...vrbGunLocal(G, G.muzzle[0], G.muzzle[1], 0));
    return o;
  })).then(o => { o.visible = false; o.userData.vrb = true; scene.add(o); return o; });
  return OTS.guns[id];
}
function otsMuzzleWorld(v) {
  const g = OTS.gun; if (!g || !g.visible) return null;
  const b = g.userData.barrel;
  return b ? b.getWorldPosition(v) : g.localToWorld(v.copy(g.userData.muzzle));
}
// the game's own shot flash at our barrel's end (as vrbody.js vrbFlashBoard does for the VR gun). The shot effect
// 80098A28 (k 0x1E, jump table 0x8006D108 on the weapon) draws it on the crosshair ray 2000 in front of the eye, flags
// 0x1402 set (measured fl 0x140E / 0x141E / 0x161E, 2026-10-25):
//   handguns (8009A4A4)          the round, CLUT 0x7B58, 8x8 pictures 24,176 > 32,176 > 40,176, half size 30
//   Shotgun / Magnum / Custom    80098AD4(0/1/2): two nodes (r odd / even), CLUTs 0x7998 + 0x78D8, 40x32..56x48
//   (and the grenade kinds 3)    pictures from table 0x800A8668 + 16*i, half size 100..140, ~10 game frames, still
// Moved to the barrel at the game's world size, frames and timing untouched. Not moved: the same CLUT 0x7B58's 24x24 /
// 16x16 bursts, the hit spark on an actor (800A05D0, flags 0x140C: they were drawn at the gun, a red blob over the
// flash), blood puffs and the cleaners' flash (0x41C), candles (0x41E)
{ const f0 = vrbFlashBoard; vrbFlashBoard = function (b, sp) {
  if (!OTS.live) return f0(b, sp);
  if (b._fl === undefined) { const k = b.key.split(','); b._fl = (b.fl & 0x1402) === 0x1402 && (+k[4] !== VRB_FLASH_CLUT || (+k[2] === 8 && +k[3] === 8)); }
  if (!b._fl) return;
  const m = otsMuzzleWorld(new THREE.Vector3()), P = sp.parent; if (!m || !P) return;
  P.updateMatrixWorld();
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(OTS.gun.quaternion);
  sp.position.copy(P.worldToLocal(m.addScaledVector(fwd, sp.scale.x * VRB_FLASH_AHEAD)));
  const M = sp.material, tw = sp.userData.otlTwin;
  M.visible = true; M.depthTest = true; M.depthWrite = false; M.stencilWrite = false;
  if (tw) tw.visible = false;
}; }

// ---------------------------------------------------------------- hooks
// fpsCamera ran this frame (the player's own view: not a door, cutscene, HMD or scripted camera)
{ const fc0 = fpsCamera; fpsCamera = function () { const r = fc0.apply(this, arguments); OTS.fc = true; return r; }; }
// the game's camera drawn only because of the player's reaction (hit, grab, death): the over-the-shoulder view stays
// (user 2026-10-25: "switching to FPS while attacked breaks over the shoulder"); gvmGameCam has put the game's eye in
// place, which otsTick reads as the eye, then frames Ark (otsReact)
{ const gc0 = gvmGameCam; gvmGameCam = function (C) { const r = gc0.apply(this, arguments); if (otsOn() && otsReactCam(C)) OTS.fc = true; return r; }; }
// the game's shot hits on humanoids (otsgore_w.js), every frame message; then the gore's per-frame hides (otsGoreFrame)
{ const gf0 = gvmFrame; gvmFrame = function (m) {
  if (m && m.gore) { const L = OTS.goreLog || (OTS.goreLog = []); for (const h of m.gore) { L.push(h); if (typeof otsGoreHit === 'function') otsGoreHit(h); } if (L.length > 64) L.splice(0, L.length - 64); }
  const r = gf0.apply(this, arguments);
  if (typeof otsGoreFrame === 'function') otsGoreFrame(m);
  return r; }; }
function otsReactCam(C) {
  const B = GVM.B, s = B && B.ots;
  return !!(s && C === B.cam && s[3] && (s[0] === 2 || s[0] === 3 || s[0] === 5) && !B.die && !GVM.door);
}

// ---------------------------------------------------------------- reactions: hit, grab, death
// The game (TEST.BIN, Gun Survivor is first person, so it has no player animation at all): player state 0x800B7F6C runs
// the handler table 0x800A3050 (0 init 800838F8, 1 free 80083940, 2 hit 800839F0, 3 death 80083F84, 5 shake 800849FC,
// 6 game over), phase 0x800A303C, attacker 0x800B7F68. An enemy's attack calls 80084D44(actor): state 2, attacker set,
// damage tested (80085A2C -> 8008580C), a killing hit goes straight to state 3. State 2 is the hit reaction: phase 1
// tilts the view (0x800A8A4E 100 -> 300 -> 100, the view point 0x800B4208 500 -> -1000), phase 5 turns the player toward
// the attacker (8007942C -> 8007914C, lock 0x800A8A60 = attacker), phase 6 waits for the turn, phase 7 pushes the
// enemy back (its +0x324 / +0x326 / +0x320 |= 0x1010), phase 8 frees the player. The zombie (record 0x00, 800FA828)
// bites from within 1000 after 16 frames in range and plays its own attack clip (80080BC0(actor, 5, ...)); record 0x00
// 800FBC6C uses state 5 (80084E80). Measured 7/0 (2026-10-25, pane): a zombie hit 0.70 s (phase 1 0.37 s, 5-6 0.30 s),
// 15 HP each, every ~8 s while standing next to it; death phases 1..9 over ~10 s.
// Ark (NOT THE GAME): Leon's RE2 clips (mods/ots/leon_ots.json "react", from re-tyrant tools/vr/leon/leon_react.py; source
// and proof address per clip in LEON.md): a humanoid attacker (behaviour < 0x0B runs the zombie image) plays RE2's
// zombie set from the zombie's file (CDEMD0.EMS entry 3, chunks 5/6: grabbed 5 frames, bitten 38, push-off 26; front or
// back by where the attacker stands at the hit), the push-off from the game's phase 7 to its end; any other attacker
// the PLD knockback (front / back), state 5 the PLD flinch; death the zombie set's eaten death (front / back, then its
// loop) after a humanoid's hit, else PLD death. Facing: RE2 snaps both actors to face each other (front) or Leon away
// (back), so Ark turns to the attacker's bearing (+180 deg for back); his place stays the game's player position.
// The camera: yaw and pitch from the game's own view (its tilt and its turn to the attacker), around Ark; in death it
// keeps the yaw it had and looks down onto him from a little further back.
function otsReactStart(s, pp, prev) {
  const X = OTS.leon.react, ps = s[0], gr = s[2] >>> 0, face = (GVM.B.pyaw & 0xFFF) * Math.PI / 2048;
  let yaw = face, side = 'front', hum = false, dist = null;
  if (gr && (s[4] || s[5])) {
    const dx = s[4] - pp[0], dz = s[5] - pp[2], at = Math.atan2(-dx, -dz);
    const rel = Math.atan2(Math.sin(at - face), Math.cos(at - face));
    side = Math.abs(rel) > Math.PI / 2 ? 'back' : 'front'; yaw = side === 'front' ? at : at + Math.PI;
    hum = s[6] >= 0 && s[6] < 0x0B; dist = Math.round(Math.hypot(dx, dz));
  }
  if (prev && prev.ps === 2 && ps === 3) { side = prev.side; hum = prev.hum; yaw = prev.yaw; }   // killed by this hit
  let seq;
  if (ps === 2) seq = hum ? ['zombie_grabbed_', 'zombie_bitten_', 'zombie_pushoff_'].map(n => n + side) : ['knockback_' + side];
  else if (ps === 5) seq = ['flinch'];
  else seq = hum ? ['zombie_eaten_death_' + side, 'zombie_eaten_loop_' + side] : ['death'];
  seq = seq.filter(n => X[n]);
  const R = {ps, gr, side, hum, yaw, dist, seq, i: 0, f: 0, t: 0, w: prev ? prev.w : 0, out: false, beh: s[6],
    camA: prev ? prev.camA : null, camP: prev ? prev.camP : null, yawNow: prev ? prev.yawNow : face};
  OTS.stat.react = {ps, seq: seq.join(' '), side, hum, dist, beh: s[6], face: GVM.B.pyaw & 0xFFF, bearing: Math.round(((yaw + (side === 'back' ? Math.PI : 0)) * 2048 / Math.PI % 4096 + 4096) % 4096)};
  return R;
}
function otsReact(dt, pp) {
  const B = GVM.B, s = B && B.ots, X = OTS.leon && OTS.leon.react; if (!X || OTS.PL.on) return (OTS.rx = null);
  if (window.OTS_RXHOLD && OTS.rx) return OTS.rx;            // debugging: the reaction held on its frame (pane screenshots)
  const ps = s ? s[0] : 1, live = !!s && !!s[3] && (ps === 2 || ps === 3 || ps === 5) && !B.die;
  let R = OTS.rx;
  if (live && (!R || R.ps !== ps || R.out || !R.live)) R = OTS.rx = otsReactStart(s, pp, R);
  if (!R) return null;
  R.live = live; R.t += dt;
  if (!R.seq.length) { OTS.rx = null; return null; }
  // the clip sequence: the bite holds its last frame until the game's push (phase 7) or the state ends
  let c = X[R.seq[R.i]];
  R.f += dt * 30;
  const pushNow = R.ps === 2 && R.hum && (!live || s[1] >= 7);
  if (R.ps === 2 && R.hum && R.i < 2 && pushNow) { R.i = 2; R.f = 0; c = X[R.seq[2]]; }
  else if (R.f >= c.n - 1) {
    const last = R.i === R.seq.length - 1, loop = R.ps === 3 && last && R.seq.length > 1;
    if (loop) R.f %= c.n;
    else if (!last && !(R.ps === 2 && R.hum && R.i === 1)) { R.i++; R.f = 0; c = X[R.seq[R.i]]; }
    else { R.f = c.n - 1; if (R.ps !== 3 && !live) R.out = true; }
  }
  if (!live && R.ps === 3) R.out = true;                    // the death screens took over
  if (!live && R.ps !== 3 && !(R.i === R.seq.length - 1 && R.f < c.n - 1)) R.out = true;
  R.w += ((R.out ? 0 : 1) - R.w) * (1 - Math.exp(-dt / 0.08));
  if (R.out && R.w < 0.02) { OTS.rx = null; return null; }
  R.clip = c;
  // Ark's facing: eased onto the attacker's bearing
  const dy = Math.atan2(Math.sin(R.yaw - R.yawNow), Math.cos(R.yaw - R.yawNow));
  R.yawNow += dy * (1 - Math.exp(-dt / 0.06));
  // the camera: the game's view direction while it owns it, eased
  if (live && B.cam && B.cam.own && B.cam.ws) {
    const P = gvmCamPose(B.cam.ws), f = new THREE.Vector3(P.f[0], -P.f[1], -P.f[2]).normalize();
    let ca = Math.atan2(-f.x, f.z), cp = Math.asin(Math.max(-1, Math.min(1, f.y)));
    if (R.ps === 3) { ca = R.camA0 === undefined ? (R.camA0 = R.camA === null ? ca : R.camA) : R.camA0; cp = -0.5; }
    if (R.camA === null) { R.camA = ca; R.camP = cp; }
    const k = 1 - Math.exp(-dt / (R.ps === 3 ? 0.6 : 0.12));
    R.camA += Math.atan2(Math.sin(ca - R.camA), Math.cos(ca - R.camA)) * k; R.camP += (cp - R.camP) * k;
  }
  return R;
}
// Leon's whole body onto Ark's coordinates (the upper body as otsUpper, plus the pelvis and legs), the torso at Leon's
// root height scaled to Ark's, blended into Q / T by w
function otsReactPose(R, Q, T) {
  const c = R.clip, n = c.n, fr = Math.max(0, Math.min(n - 1, R.f)), f0 = Math.floor(fr), f1 = Math.min(n - 1, f0 + 1), u = fr - f0;
  const L = OTS.rxL || (OTS.rxL = c.Q[0].map(() => new THREE.Quaternion()));
  for (let i = 0; i < 15; i++) L[i].copy(c.Q[f0][i]).slerp(c.Q[f1][i], u);
  const K = OTS.ark, lt = K.lt, Qr = OTS.rxQ || (OTS.rxQ = Q.map(q => q.clone())), Tr = OTS.rxT || (OTS.rxT = T.map(t => t.clone()));
  Qr[0].copy(Q[0]); Tr[0].copy(T[0]);
  const t1 = c.T[f0].clone().lerp(c.T[f1], u).multiplyScalar(OTS.rxS || 1);
  otsUpper(L, Q[0], t1, Qr, Tr);
  const put = (k, p, li) => { Qr[k].copy(Qr[p]).multiply(L[li]); Tr[k].copy(lt[k]).applyQuaternion(Qr[p]).add(Tr[p]); };
  put(3, 1, 1); put(7, 3, 2); put(11, 7, 3); put(15, 11, 4); put(8, 3, 5); put(12, 8, 6); put(16, 12, 7);
  const w = Math.min(1, R.w);
  for (let k = 1; k < K.nc; k++) { Q[k].slerp(Qr[k], w); T[k].lerp(Tr[k], w); }
}
// the reticle: the game's crosshair sprite stays at the view's centre, where the converged ray points
{ const c0 = fpsCross; fpsCross = function () { const r = c0.apply(this, arguments); otsReticle(); return r; }; }
function otsReticle() {
  const c = document.getElementById('fpsCross'); if (!c || !OTS.live) return;
  // hidden until the aim button (right mouse, keymap 'aim') is held (user 2026-12-06: "hide crosshair in third person
  // until right mouse button is pressed"; it was 45% whenever not aiming). NOT THE GAME
  c.style.opacity = OTS.PL.on || OTS.rx || !fps.aim ? 0 : 1;
  const o = OTS.xoff, r = renderer.domElement.getBoundingClientRect();    // where the game's shot really stops (otsTick)
  if (o) { c.style.left = r.left + r.width / 2 + o[0] + 'px'; c.style.top = r.top + r.height / 2 + o[1] + 'px'; }
}
// the converged aim rides on every input message (fps.js fpsSend -> gvmSend). ots.js loads before bodycam.js, whose
// wrapper (outside this one) sets fps.aim for the VR barrel first.
{ const s0 = gvmSend; gvmSend = function (m) { if (m && m.fps && OTS.live && OTS.aim) m.fps.aim = OTS.aim; return s0(m); }; }

addEventListener('keydown', e => {
  if (!fps.on || (window.LV && LV.open) || (window.SM && SM.open)) return;
  if (window.XR && XR.on) return;
  const k = keyOf(e);
  if (k === 'g' && !OTS.PL.on) {    // the gun placement editor (app.js swallows G later in the same phase)
    e.stopImmediatePropagation(); e.preventDefault(); if (!e.repeat) otsPlaceOpen(true); return;
  }
  if (k !== 'v' || e.repeat || OTS.PL.on) return;
  // V cycles the view (user 2026-12-03: "view mode to be changed on V key (original, FPS, third person)"):
  // original = the game's first person (no body) -> FPS = first person with Ark's body (bodycam / vrbody.js) -> third
  // person (this file) -> original. One at a time (user 2026-12-03 "third person mode is weird": the body's first-person
  // arms and gun were drawn in front of the third-person camera when both were on)
  const el = document.getElementById('otsView'); if (!el) return;
  const bc = document.getElementById('bodycam');
  const cur = el.checked ? 2 : bc && bc.checked ? 1 : 0, next = bc ? (cur + 1) % 3 : (cur ? 0 : 2);
  otsViewSet(next);
  gvmInfo(['original view (the game\'s first person)', 'first person with Ark\'s body (not the game)', 'third person, over the shoulder (not the game)'][next]);
  e.stopImmediatePropagation();
}, true);
// 0 original, 1 first person with the body, 2 third person: the two checkboxes never both on
// and the body switched on elsewhere (J, F10) leaves third person
document.addEventListener('change', e => {
  const t = e.target; if (!t || t.id !== 'bodycam' || !t.checked || (window.XR && XR.on)) return;
  const el = document.getElementById('otsView'); if (el && el.checked) { el.checked = false; el.dispatchEvent(new Event('change')); }
}, true);
function otsViewSet(m) {
  const el = document.getElementById('otsView'), bc = document.getElementById('bodycam');
  if (bc && bc.checked !== (m === 1)) { bc.checked = m === 1; bc.dispatchEvent(new Event('change')); }
  if (el && el.checked !== (m === 2)) { el.checked = m === 2; el.dispatchEvent(new Event('change')); }
}
// the option: a hidden checkbox the F10 menu lists (Game group), remembered
addEventListener('DOMContentLoaded', () => {
  const box = document.createElement('div'); box.style.display = 'none';
  box.innerHTML = '<label title="NOT the game: a camera over Ark\'s right shoulder (RE4 / the SDK branch), Ark drawn with ' +
    'Leon\'s RE2 weapon holds; the game still aims every shot, at what the centre of the view covers. V switches in play.">' +
    '<input type="checkbox" id="otsView"></label>' +
    '<label title="NOT the game: pauses and opens the gun placement editor (G in play): move / turn the gun in Ark\'s hand per weapon">' +
    '<input type="checkbox" id="otsPlaceOpt"></label>' +
    '<label title="Beta content (NOT the game): third person plays as the EV_017 event actor instead of Ark (same rig, Ark\'s clips)">' +
    '<input type="checkbox" id="otsModel017"> Beta content: playable EV_017</label>';
  document.body.appendChild(box);
  { const m = document.getElementById('otsModel017'); m.checked = otsModelId() === 'EV_017';
    m.addEventListener('change', () => { try { localStorage.setItem('otsModel017', m.checked ? '1' : '0'); } catch (e) {} otsModelSwap(); }); }
  const el = document.getElementById('otsView');
  // every start is first person (user 2026-11-01: "don't start the game in third person, the default is first person
  // mode"). The choice used to be remembered (localStorage otsView), so one V press made every later start OTS; V / F10
  // still switch for this run only, and the stale key is dropped
  try { localStorage.removeItem('otsView'); localStorage.removeItem('otsPlaceStart'); } catch (e) {}   // otsPlaceStart: a one-shot left from a closed window would open the editor (and OTS)
  el.checked = false;
  OTS.on = false;
  el.addEventListener('change', () => { OTS.on = el.checked; if (OTS.on) { otsLoad(); if (!(window.XR && XR.on)) otsViewSet(2); } });   // F10 too: never with the first-person body
  if (OTS.on) otsLoad();
  // the F10 entry opens the editor once the menu is closed (a one-shot flag, also set by hand: localStorage otsPlaceStart = 1)
  const pe = document.getElementById('otsPlaceOpt');
  pe.addEventListener('change', () => { if (pe.checked) { try { localStorage.setItem('otsPlaceStart', '1'); } catch (e) {} pe.checked = false; } });
});
if (window.SET_EXTRA && SET_EXTRA[0]) SET_EXTRA[0][1].splice(1, 0, ['otsView', 'over-the-shoulder view (V)'], ['otsPlaceOpt', 'gun placement editor (G)']);

// ---------------------------------------------------------------- the gun placement editor (G)
// Pauses the game (gamevm.js gvmPause without its curtain), frees the mouse, holds Ark in a chosen pose (aim straight /
// up / down, a fire frame, the standing hold) and puts a move / turn gizmo on the gun in the hand's own axes. Drag a
// handle; drag elsewhere orbits the view, the wheel zooms. W move, E turn, 1-5 poses, G or Esc closes (saved).
// three.js' TransformControls is not vendored in this build (vendor/ has OrbitControls only), so the gizmo is this one.
const OTS_POSES = [['aim', 'aim straight'], ['up', 'aim up'], ['down', 'aim down'], ['fire', 'fire'], ['hold', 'hold (standing)']];
OTS.PL = {on: false, mode: 'move', item: 'gun', pose: 'aim', wpn: null, fireFr: 2, cam: {yaw: 1.25, pitch: 0.2, dist: 760}, drag: null,
  ui: null, giz: null, mouse: null, saved: true};
function otsPlaceOpen(on) {
  const PL = OTS.PL; if (on === PL.on) return;
  if (on) {
    if (!fps.on || !GVM.on) return;
    if (!OTS.on) { const el = document.getElementById('otsView'); if (el) { el.checked = true; el.dispatchEvent(new Event('change')); } }
    PL.on = true; PL.item = PL.item || 'gun'; PL.wpn = GVM.B && GVM.B.wpn >= 0 && GVM.B.wpn <= 8 ? GVM.B.wpn : (PL.wpn !== null ? PL.wpn : 0);   // opens on the equipped gun
    PL.lockWas = !!document.pointerLockElement;
    // the mouse is the editor's: a held lock hides the cursor and pins clientX/Y, so no handle could be picked (user
    // 2026-10-23 in Edge "I can't see cursor and can't select moving gizmo"; the pane refuses the lock, so it hid there)
    otsLockGuard(); try { document.exitPointerLock(); } catch (e) {}
    document.body.classList.add('otsPlacing');
    gvmPause(true); if (GVM_PAUSE.el) GVM_PAUSE.el.style.display = 'none';
    fps.keys.clear(); fps.fire = false; fps.aim = false;
    otsPlaceUi(); otsGizmo();
    otsLog('open', null, {lockBefore: PL.lockWas, wpn: PL.wpn});
  } else {
    otsLog('close', null);
    PL.on = false; PL.drag = null; PL.rHeld = false; otsHover(null);
    document.body.classList.remove('otsPlacing');
    if (PL.ui) PL.ui.style.display = 'none';
    if (PL.giz) PL.giz.visible = false;
    if (PL.marks) PL.marks.visible = false;
    if (!PL.saved) otsPlaceSave().then(ok => gvmInfo(ok ? 'gun placement saved' : 'gun placement kept in this browser only'));
    PL.saved = true;
    gvmPause(false);
    try { renderer.domElement.requestPointerLock(); } catch (e) {}
  }
}
// a lock lost while the editor opens must not open the options menu (app.js) or leave game mode (fps.js)
document.addEventListener('pointerlockchange', e => { if (OTS.PL.on) { e.stopImmediatePropagation(); if (document.pointerLockElement) document.exitPointerLock(); } }, true);
// no re-lock while the editor is open: fps.js locks on every mousedown on the canvas, the menus on close; one guard on
// the canvas's own requestPointerLock covers them all. The cursor: fps.js sets the canvas's inline cursor:none every
// frame (fpsHud), so the editor's cursor is an !important rule on a body class
function otsLockGuard() {
  const el = renderer.domElement; if (el._otsGuard) return;
  const rq = el.requestPointerLock; el._otsGuard = true;
  el.requestPointerLock = function (...a) { if (OTS.PL.on) return Promise.resolve(); return rq.apply(this, a); };
  const st = document.createElement('style');
  st.textContent = 'body.otsPlacing,body.otsPlacing *{cursor:default!important} body.otsPlacing.otsHot,body.otsPlacing.otsHot *{cursor:grab!important}' +
    ' body.otsPlacing.otsDrag,body.otsPlacing.otsDrag *{cursor:grabbing!important}';
  document.head.appendChild(st);
}
// the handle under the cursor lights up (full colour, thicker) and the cursor turns to a hand
function otsHover(pk) {
  const PL = OTS.PL; if (PL.hot === pk) return;
  if (PL.hot) for (const m of PL.hot.userData.vis) { m.material.color.setHex(m.userData.c0); m.scale.copy(m.userData.s0); }
  PL.hot = pk;
  if (pk) for (const m of pk.userData.vis) { m.material.color.setHex(0xffff40); if (!m.userData.ring) m.scale.copy(m.userData.s0).multiplyScalar(1.6); }
  document.body.classList.toggle('otsHot', !!pk);
}
function otsPick(e) {
  const PL = OTS.PL; if (!PL.giz) return null;
  const ray = new THREE.Raycaster(); ray.setFromCamera(otsMouseNdc(e), camera);
  const h = ray.intersectObjects(PL.giz.userData.picks.filter(p => p.parent.visible), false)[0];
  return h ? h.object : null;
}
addEventListener('pointerlockchange', e => { if (OTS.PL.on) e.stopImmediatePropagation(); }, true);

function otsPlaceUi() {
  const PL = OTS.PL;
  if (!PL.ui) {
    const d = document.createElement('div'); PL.ui = d;
    d.style.cssText = 'position:fixed;right:12px;top:12px;z-index:80;background:rgba(10,12,14,.88);color:#ddd;font:12px/1.5 sans-serif;' +
      'padding:10px 12px;border:1px solid #444;border-radius:6px;min-width:250px;user-select:none';
    d.innerHTML = '<div style="font-weight:600;letter-spacing:.08em;margin-bottom:6px">GUN + ARMS <span style="color:#888;font-weight:400">(not the game, paused)</span></div>' +
      '<div>weapon <select id="otsPlW"></select></div>' +
      '<div style="margin-top:4px">edit <select id="otsPlI"></select> <span style="color:#888">(Tab, or click it)</span></div>' +
      '<div style="margin-top:4px"><label><input type="checkbox" id="otsPlL"> left hand off the gun (one-handed, this pose)</label></div>' +
      '<div style="margin-top:4px">pose <select id="otsPlP"></select> <span id="otsPlFr">frame <input id="otsPlF" type="range" min="0" max="22" value="2" style="width:80px;vertical-align:middle"> <b id="otsPlFv"></b></span></div>' +
      '<div id="otsPlZr" style="margin-top:4px">scale <input id="otsPlZ" type="range" min="0.3" max="2.5" step="0.01" value="1" style="width:110px;vertical-align:middle"> <b id="otsPlZv"></b> <button id="otsPlZ1">1x</button> <label id="otsPlCl"><input type="checkbox" id="otsPlC"> with children</label></div>' +
      '<div id="otsPlK" style="margin-top:6px;border-top:1px solid #333;padding-top:5px">camera, this weapon <select id="otsPlKs"><option value="move">moving</option><option value="aim">aiming</option></select> <button id="otsPlK0">RE4 default</button><br>' +
      OTS_CAM_KEYS.map(f => '<label style="margin-right:6px">' + {x: 'shoulder', h: 'height', d: 'distance', fov: 'fov'}[f] + ' <input data-k="' + f + '" type="number" step="' + (f === 'fov' ? 1 : 10) + '" style="width:58px;background:#1c1f22;color:#ddd;border:1px solid #555"></label>').join('') +
      '<div style="color:#888;font-size:11px">applies in play (the editor has its own view); saved with the placements</div></div>' +
      '<div style="margin-top:6px"><button data-m="move">Move (W)</button> <button data-m="rotate">Turn (E)</button></div>' +
      '<div id="otsPlV" style="margin-top:6px;font:11px/1.4 monospace;color:#aaa;white-space:pre"></div>' +
      '<div style="margin-top:6px"><button id="otsPlR">Reset item</button> <button id="otsPlS">Save</button> <button id="otsPlE">Export</button> <button id="otsPlX">Close (G)</button></div>' +
      '<div style="margin-top:6px;color:#888;font-size:11px;line-height:1.45">drag a handle: that axis &middot; left-drag anywhere: move the selected item in view (Shift: turn)<br>click a hand / elbow dot or the gun: select it<br>' +
      'right-drag: orbit &middot; wheel on gun: nearer / farther, elsewhere: zoom<br>arrows, PgUp/PgDn: move 2 (Shift 10) &middot; hold R (or Ctrl) + arrows: turn 1&deg; (Shift 5)<br>' +
      '[ / ]: scale 2% (Shift 10%) &middot; Ctrl+Z / Ctrl+Y (or U / Shift+U): undo / redo<br>blue dots: joints (turn: E then a ring, or Shift-drag)</div>';
    document.body.appendChild(d);
    const sw = d.querySelector('#otsPlW'), sp = d.querySelector('#otsPlP'), sf = d.querySelector('#otsPlF');
    OTS_NAMES.forEach((n, i) => sw.add(new Option(i + ' ' + n, i)));
    OTS_POSES.forEach(([k, n]) => sp.add(new Option(n, k)));
    sw.addEventListener('change', () => { PL.wpn = +sw.value; otsPlaceUiSync(); });
    const si = d.querySelector('#otsPlI'); OTS_ITEMS.forEach(([k, n]) => si.add(new Option(n, k)));
    si.addEventListener('change', () => { PL.item = si.value; otsPlaceUiSync(); });
    d.querySelector('#otsPlL').addEventListener('change', e => { otsUndoMark(); otsArmRec(PL.wpn, PL.pose, true).lhFree = e.target.checked; PL.saved = false; otsPlaceUiSync(); });
    sp.addEventListener('change', () => { PL.pose = sp.value; otsPlaceUiSync(); });
    sf.addEventListener('input', () => { PL.fireFr = +sf.value; otsPlaceUiSync(); });
    d.querySelectorAll('button[data-m]').forEach(b => b.addEventListener('click', () => { PL.mode = b.dataset.m; otsPlaceUiSync(); }));
    d.querySelector('#otsPlR').addEventListener('click', () => { otsItemReset(PL.item); otsPlaceUiSync(); });
    d.querySelector('#otsPlS').addEventListener('click', () => otsPlaceSave().then(ok => { PL.saved = true; gvmInfo(ok ? 'gun placement saved (data/saves/ots_gun_place.json)' : 'saved in this browser only'); }));
    d.querySelector('#otsPlE').addEventListener('click', () => {
      const a = document.createElement('a'); a.download = 'ots_gun_place.json';
      a.href = URL.createObjectURL(new Blob([JSON.stringify({guns: OTS.gp, arms: OTS.ar, parts: OTS.ps, cams: OTS.cm}, null, 1)], {type: 'application/json'})); a.click();
    });
    d.querySelector('#otsPlX').addEventListener('click', () => otsPlaceOpen(false));
    const ks = d.querySelector('#otsPlKs'); ks.addEventListener('change', () => otsPlaceUiSync());
    d.querySelectorAll('#otsPlK input[data-k]').forEach(el => el.addEventListener('change', () => { otsCamSet(PL.wpn, ks.value, el.dataset.k, +el.value); otsPlaceUiSync(); }));
    d.querySelector('#otsPlK0').addEventListener('click', () => { otsCamReset(PL.wpn); otsPlaceUiSync(); });
    d.querySelector('#otsPlZ').addEventListener('input', e => otsScaleSet(PL.item, +e.target.value));
    d.querySelector('#otsPlZ1').addEventListener('click', () => otsScaleSet(PL.item, 1));
    d.querySelector('#otsPlC').addEventListener('change', e => { const sc = otsScaleGet(PL.item); if (sc) otsScaleSet(PL.item, sc.s, e.target.checked); });
    for (const t of ['mousedown', 'pointerdown', 'click', 'mouseup', 'wheel']) d.addEventListener(t, e => e.stopPropagation());
  }
  PL.ui.style.display = 'block'; otsPlaceUiSync();
}
function otsPlaceUiSync() {
  const PL = OTS.PL, d = PL.ui; if (!d) return;
  d.querySelector('#otsPlW').value = PL.wpn; d.querySelector('#otsPlP').value = PL.pose; d.querySelector('#otsPlI').value = PL.item;
  d.querySelector('#otsPlL').checked = !!otsArmItem(PL.wpn, PL.pose, 'lhFree');
  const sc = otsScaleGet(PL.item);
  d.querySelector('#otsPlZr').style.display = sc ? '' : 'none';
  if (sc) { d.querySelector('#otsPlZ').value = sc.s; d.querySelector('#otsPlZv').textContent = 'x' + sc.s.toFixed(2); d.querySelector('#otsPlC').checked = sc.ch; d.querySelector('#otsPlCl').style.display = PL.item === 'gun' ? 'none' : ''; }
  PL.vt = 0;
  const W = OTS.leon && OTS.leon.weapons[OTS_LEON[PL.wpn]], fc = W && W.clips['10_fire_straight'];
  const sf = d.querySelector('#otsPlF'); if (fc) sf.max = fc.n - 1; sf.value = PL.fireFr;
  d.querySelector('#otsPlFr').style.display = PL.pose === 'fire' ? '' : 'none';
  d.querySelector('#otsPlFv').textContent = PL.fireFr;
  d.querySelectorAll('button[data-m]').forEach(b => { b.style.background = b.dataset.m === PL.mode ? '#3a6' : ''; });
  const kc = otsCamGet(PL.wpn, d.querySelector('#otsPlKs').value), own = OTS.cm && OTS.cm[PL.wpn];
  d.querySelectorAll('#otsPlK input[data-k]').forEach(el => { if (document.activeElement !== el) el.value = +kc[el.dataset.k].toFixed(1); el.style.color = own ? '#fd6' : ''; });
}
// the gizmo: three arrows (move) and three rings (turn) along the hand's x / y / z, drawn over everything
function otsGizmo() {
  const PL = OTS.PL; if (PL.giz) { PL.giz.visible = true; otsPlaceUiSync(); return; }
  const g = new THREE.Group(), mv = new THREE.Group(), rt = new THREE.Group(), picks = [];
  const col = [0xff4040, 0x40e040, 0x4080ff], ax = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
  const mat = c => new THREE.MeshBasicMaterial({color: c, depthTest: false, depthWrite: false, transparent: true, opacity: 0.95});
  const pickMat = new THREE.MeshBasicMaterial({visible: false});
  for (let i = 0; i < 3; i++) {
    const q = new THREE.Quaternion().setFromUnitVectors(OTS_Y, ax[i]);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 150, 8), mat(col[i])); shaft.position.copy(ax[i]).multiplyScalar(75); shaft.quaternion.copy(q);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(12, 36, 12), mat(col[i])); cone.position.copy(ax[i]).multiplyScalar(168); cone.quaternion.copy(q);
    const pk = new THREE.Mesh(new THREE.CylinderGeometry(18, 18, 190, 6), pickMat); pk.position.copy(ax[i]).multiplyScalar(95); pk.quaternion.copy(q);
    pk.userData = {kind: 'move', axis: i, vis: [shaft, cone]};
    mv.add(shaft, cone, pk); picks.push(pk);
    const tq = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), ax[i]);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(130, 2.5, 6, 64), mat(col[i])); ring.quaternion.copy(tq);
    const rp = new THREE.Mesh(new THREE.TorusGeometry(130, 14, 6, 32), pickMat); rp.quaternion.copy(tq);
    rp.userData = {kind: 'rotate', axis: i, vis: [ring]}; ring.userData.ring = true;
    rt.add(ring, rp); picks.push(rp);
    for (const m of [shaft, cone, ring]) { m.userData.c0 = col[i]; m.userData.s0 = m.scale.clone(); }
  }
  g.add(mv, rt); g.traverse(o => { o.renderOrder = 999; o.frustumCulled = false; });
  g.userData = {move: mv, rot: rt, picks};
  scene.add(g); PL.giz = g;
  const M = new THREE.Group(); M.userData.picks = [];
  for (const [it] of OTS_ITEMS) if (it !== 'gun') {
    const jt = it[0] === 'j', c0 = jt ? 0x50b8d0 : 0x9aa4b0;
    const dot = new THREE.Mesh(new THREE.SphereGeometry(jt ? 10 : it[1] === 'h' ? 16 : 12, 12, 8), mat(c0)); dot.userData = {item: it, dot: true, c0};
    const pk = new THREE.Mesh(new THREE.SphereGeometry(jt ? 30 : 42, 8, 6), pickMat); pk.userData = {item: it};
    M.add(dot, pk); M.userData.picks.push(pk);
  }
  for (const s of ['re', 'le']) {
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    const L = new THREE.Line(lg, new THREE.LineBasicMaterial({color: 0x9aa4b0, depthTest: false, transparent: true})); M.add(L); M.userData[s] = L;
  }
  M.traverse(o => { o.renderOrder = 998; o.frustumCulled = false; });
  scene.add(M); PL.marks = M; otsPlaceUiSync();
}
function otsMarkPick(e) {
  const PL = OTS.PL; if (!PL.marks) return null;
  const ray = new THREE.Raycaster(); ray.setFromCamera(otsMouseNdc(e), camera);
  const hs = ray.intersectObjects(PL.marks.userData.picks, false); if (!hs.length) return null;
  let best = null, bd = 1e9;
  for (const h of hs) { const d = ray.ray.distanceToPoint(h.object.getWorldPosition(new THREE.Vector3())) / h.object.geometry.parameters.radius; if (d < bd) { bd = d; best = h.object.userData.item; } }
  return best;
}
function otsMouseNdc(e) { const r = renderer.domElement.getBoundingClientRect(); return new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1); }
function otsToScreen(v) { const r = renderer.domElement.getBoundingClientRect(), p = v.clone().project(camera); return new THREE.Vector2((p.x + 1) / 2 * r.width, (1 - p.y) / 2 * r.height); }
// ---- editing the placement in screen terms (works without hitting a handle; user 2026-10-23 "can't select and move
// the weapon"): the drag / nudge in world axes of the editor camera, carried into the hand frame by the hand's turn
// the scale the selected item drives: the gun's own, or its EV_01A part's (hands: their wrist coordinate)
function otsScaleKey(it) { return it === 'gun' ? 'gun' : it === 'rh' ? 13 : it === 'lh' ? 14 : it[0] === 'j' ? +it.slice(1) : null; }
function otsScaleGet(it) {
  const k = otsScaleKey(it); if (k === null) return null;
  if (k === 'gun') return {s: otsPlaceGet(OTS.PL.wpn).s || 1, ch: false};
  const r = otsPart(k); return {s: r ? r.s : 1, ch: !!(r && r.ch)};
}
function otsScaleSet(it, v, ch) {
  const k = otsScaleKey(it); if (k === null) return;
  v = Math.max(0.2, Math.min(5, Math.round(v * 1000) / 1000)); otsUndoMark(); OTS.PL.saved = false;
  if (k === 'gun') { const pl = otsPlaceEdit('gun'); if (v === 1) delete pl.s; else pl.s = v; }
  else { OTS.ps[k] = {s: v, ch: ch === undefined ? otsScaleGet(it).ch : !!ch}; otsPartsMesh(); }
  otsPlaceUiSync();
}
function otsItemGet(it) { const PL = OTS.PL; return it === 'gun' ? otsPlaceGet(PL.wpn) : otsArmItem(PL.wpn, PL.pose, it) || OTS_ID; }
function otsPlaceEdit(it) {
  const PL = OTS.PL; it = it || PL.item || 'gun'; otsUndoMark();
  const c = otsItemGet(it), r = {p: c.p.slice(), q: (c.q || OTS_ID.q).slice()}; PL.saved = false;
  if (c.s) r.s = c.s;
  if (it === 'gun') OTS.gp[PL.wpn] = r; else otsArmRec(PL.wpn, PL.pose, true)[it] = r;
  return r;
}
function otsItemReset(it) {
  const PL = OTS.PL; otsUndoMark(); PL.saved = false;
  if (it === 'gun') delete OTS.gp[PL.wpn];
  else { const r = otsArmRec(PL.wpn, PL.pose, false); if (r) delete r[it]; }
}
// ---- undo / redo (Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z; U / Shift+U): a snapshot of every edit (guns, arms, parts) taken
// before each change. One drag is one step, and so is a run of keys / slider moves less than 0.6 s apart; 100 steps
const OTS_UNDO_N = 100;
function otsSnap() { return JSON.stringify({gp: OTS.gp, ar: OTS.ar, ps: OTS.ps, cm: OTS.cm}); }
function otsUndoMark() {
  const PL = OTS.PL, U = PL.undo || (PL.undo = {back: [], fwd: [], t: 0, drag: null}), now = performance.now();
  const same = PL.drag ? U.drag === PL.drag : !U.drag && now - U.t < 600;
  U.t = now; if (same) return;
  U.drag = PL.drag; U.back.push(otsSnap()); if (U.back.length > OTS_UNDO_N) U.back.shift(); U.fwd.length = 0;
}
function otsUndo(redo) {
  const PL = OTS.PL, U = PL.undo || (PL.undo = {back: [], fwd: [], t: 0, drag: null}), from = redo ? U.fwd : U.back;
  if (!from.length) { gvmInfo(redo ? 'nothing to redo' : 'nothing to undo'); return; }
  (redo ? U.back : U.fwd).push(otsSnap());
  const st = JSON.parse(from.pop()); OTS.gp = st.gp; OTS.ar = st.ar; OTS.ps = st.ps; OTS.cm = st.cm || {};
  U.t = 0; U.drag = null; PL.saved = false;
  otsPartsMesh(); otsPlaceUiSync();
  gvmInfo((redo ? 'redo' : 'undo') + ' (' + U.back.length + ' back, ' + U.fwd.length + ' forward)');
}
// the camera per weapon (user 2026-10-25 via main: shoulder x / height / distance / fov in the G editor, saved with the
// placements; no weapon has its own numbers until tuned): saves > baked > RE4's OTS_CAM
function otsCamGet(wpn, st) {
  const a = OTS.cm && OTS.cm[wpn] && OTS.cm[wpn][st], b = OTS.cmD && OTS.cmD[wpn] && OTS.cmD[wpn][st];
  return a || b ? Object.assign({}, OTS_CAM[st], b || {}, a || {}) : OTS_CAM[st];
}
function otsCamSet(wpn, st, f, v) {
  if (!Number.isFinite(v)) return;
  otsUndoMark(); OTS.PL.saved = false;
  const c = ((OTS.cm[wpn] = OTS.cm[wpn] || {})[st] = OTS.cm[wpn][st] || {}); c[f] = v;
}
function otsCamReset(wpn) { otsUndoMark(); OTS.PL.saved = false; delete OTS.cm[wpn]; }
function otsCamAxes() {
  const q = camera.quaternion;
  return {r: new THREE.Vector3(1, 0, 0).applyQuaternion(q), u: new THREE.Vector3(0, 1, 0).applyQuaternion(q), f: new THREE.Vector3(0, 0, -1).applyQuaternion(q)};
}
function otsNudge(dW) {      // a world-space shift of the selected item
  const PL = OTS.PL; if (!PL.hq) return;
  const d = dW.clone().applyQuaternion(PL.hq.clone().invert()), pl = otsPlaceEdit();
  pl.p = [pl.p[0] + d.x, pl.p[1] + d.y, pl.p[2] + d.z];
}
function otsTwist(axW, ang) { // a turn of the item about a world axis through its own origin (an elbow pole has none)
  const PL = OTS.PL; if (!PL.hq || PL.item === 're' || PL.item === 'le') return;
  const ax = axW.clone().applyQuaternion(PL.hq.clone().invert()).normalize(), pl = otsPlaceEdit();
  pl.q = new THREE.Quaternion().setFromAxisAngle(ax, ang).multiply(new THREE.Quaternion(...pl.q)).toArray();
}
function otsGunHit(e) {
  const g = OTS.gun; if (!g || !g.visible) return false;
  const ray = new THREE.Raycaster(); ray.setFromCamera(otsMouseNdc(e), camera);
  return ray.intersectObject(g, true).length > 0;
}
// ---- the editor's event log (data/saves/ots_editor_log.json, PUT every second while there is news): what the real
// window does with the mouse and keys (user 2026-10-23: the pane cannot reproduce the Edge app)
const OTS_LOG_URL = 'saves/ots_editor_log.json';
function otsTag(el) { return el ? el.tagName + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ').slice(0, 2).join('.') : '') : null; }
function otsLog(type, e, extra) {
  const PL = OTS.PL; if (!PL.log) PL.log = {ev: [], t0: performance.now(), dirty: false};
  const L = PL.log, t = performance.now();
  if (type === 'move' && !PL.drag && L.lastMove && t - L.lastMove < 100) return;
  if (type === 'move') L.lastMove = t;
  const r = {t: Math.round(t - L.t0), type};
  if (e) {
    if (e.clientX !== undefined) { r.x = e.clientX; r.y = e.clientY; r.btn = e.button; r.btns = e.buttons; r.tgt = otsTag(e.target); r.efp = otsTag(document.elementFromPoint(e.clientX, e.clientY)); }
    if (e.code) r.code = e.code;
    if (e.shiftKey) r.shift = true;
    if (e.ctrlKey) r.ctrl = true;
    if (OTS.PL.rHeld) r.rHeld = true;
  }
  r.lock = document.pointerLockElement ? otsTag(document.pointerLockElement) : null;
  if (e && e.clientX !== undefined && PL.giz && PL.on) {
    try {
      const h = otsPick(e); r.hit = h ? h.userData.kind + h.userData.axis : null;
      const rc = renderer.domElement.getBoundingClientRect(); let best = 1e9;
      for (const p of PL.giz.userData.picks) if (p.parent.visible) { const v = otsToScreen(p.getWorldPosition(new THREE.Vector3())); best = Math.min(best, Math.hypot(v.x + rc.left - e.clientX, v.y + rc.top - e.clientY)); }
      r.handlePx = Math.round(best); r.gun = otsGunHit(e);
    } catch (err) { r.err = String(err); }
  }
  Object.assign(r, extra || {});
  L.ev.push(r); if (L.ev.length > 800) L.ev.splice(0, L.ev.length - 800); L.dirty = true;
}
setInterval(() => {
  const L = OTS.PL.log; if (!L || !L.dirty || window.OTS_NOSAVE) return;
  L.dirty = false;
  const rc = renderer.domElement.getBoundingClientRect(), s = document.querySelector('script[src^="ots.js"]');
  const doc = {note: 'NOT THE GAME: ots.js gun editor event log', saved: new Date().toISOString(), build: s ? s.getAttribute('src') : null,
    ua: navigator.userAgent, inner: [innerWidth, innerHeight], dpr: devicePixelRatio, canvas: [rc.left, rc.top, rc.width, rc.height].map(Math.round),
    editorOn: OTS.PL.on, wpn: OTS.PL.wpn, place: OTS.gp, events: L.ev};
  fetch(OTS_LOG_URL, {method: 'PUT', body: JSON.stringify(doc).replace(/\},\{/g, '},\n{')}).catch(() => {});
}, 1000);
addEventListener('error', e => { if (OTS.PL.on) otsLog('error', null, {err: String(e.message) + ' @' + e.filename + ':' + e.lineno}); });
addEventListener('pointerlockerror', () => { if (OTS.PL.on) otsLog('pointerlockerror', null); });

const otsInUi = e => !!(OTS.PL.ui && OTS.PL.ui.contains(e.target));
for (const t of ['mousedown', 'pointerdown']) addEventListener(t, e => {
  const PL = OTS.PL; if (!PL.on || otsInUi(e)) return;
  e.stopImmediatePropagation(); e.preventDefault();
  if (t !== 'pointerdown') return;
  try {
    if (document.pointerLockElement) document.exitPointerLock();
    const h = e.button === 0 ? otsPick(e) : null;
    if (!h && e.button === 0) { const mk = otsMarkPick(e) || (otsGunHit(e) ? 'gun' : null); if (mk && mk !== PL.item) { PL.item = mk; otsPlaceUiSync(); otsLog('select', e, {item: mk}); } }
    const pl = otsItemGet(PL.item);
    // left on a handle: that axis; left anywhere else: the gun in the screen plane (Shift: turn it); right / middle: orbit
    PL.drag = h ? {kind: h.userData.kind, axis: h.userData.axis, x: e.clientX, y: e.clientY, p0: pl.p.slice(), q0: (pl.q || OTS_ID.q).slice()}
      : e.button === 0 ? {kind: e.shiftKey ? 'screenTurn' : 'screen', x: e.clientX, y: e.clientY} : {kind: 'orbit', x: e.clientX, y: e.clientY};
    otsHover(h); document.body.classList.add('otsDrag');
    otsLog('down', e, {drag: PL.drag.kind});
  } catch (err) { otsLog('down', e, {err: String(err && err.stack || err)}); }
}, true);
addEventListener('contextmenu', e => { if (OTS.PL.on) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
addEventListener('pointermove', e => {
  const PL = OTS.PL; if (!PL.on) return;
  if (!otsInUi(e)) e.stopImmediatePropagation();
  try {
    const D = PL.drag;
    if (!D) {
      const ui = otsInUi(e), h = ui ? null : otsPick(e); otsHover(h);
      PL.hotMark = ui || h ? null : otsMarkPick(e) || (otsGunHit(e) ? 'gun' : null);
      if (PL.hotMark) document.body.classList.add('otsHot'); else if (!h) document.body.classList.remove('otsHot');
      otsLog('move', e); return;
    }
    const dx = e.clientX - D.x, dy = e.clientY - D.y;
    if (D.kind === 'orbit') {
      PL.cam.yaw -= dx * 0.008; PL.cam.pitch = Math.max(-1.3, Math.min(1.3, PL.cam.pitch + dy * 0.008)); D.x = e.clientX; D.y = e.clientY; otsLog('move', e, {drag: D.kind}); return;
    }
    if (D.kind === 'screen' || D.kind === 'screenTurn') {
      const A = otsCamAxes(), rc = renderer.domElement.getBoundingClientRect();
      if (D.kind === 'screen') {
        const k = 2 * camera.position.distanceTo(PL.O) * Math.tan(camera.fov * Math.PI / 360) / rc.height;
        otsNudge(A.r.multiplyScalar(dx * k).addScaledVector(A.u, -dy * k));
      } else { otsTwist(A.u, dx * 0.01); otsTwist(A.r, dy * 0.01); }
      D.x = e.clientX; D.y = e.clientY; otsLog('move', e, {drag: D.kind}); return;
    }
    const G = PL.giz, O = G.position.clone(), aW = new THREE.Vector3().setComponent(D.axis, 1).applyQuaternion(G.quaternion);
    const pl = otsPlaceEdit(); pl.p = D.p0.slice(); pl.q = D.q0.slice();
    if (D.kind === 'move') {
      const s = otsToScreen(O.clone().addScaledVector(aW, 100)).sub(otsToScreen(O)), L2 = s.lengthSq();
      if (L2 >= 1) pl.p[D.axis] += (dx * s.x + dy * s.y) / L2 * 100;
    } else {
      const c = otsToScreen(O), a0 = Math.atan2(D.y - c.y, D.x - c.x), a1 = Math.atan2(e.clientY - c.y, e.clientX - c.x);
      let da = a1 - a0; da = Math.atan2(Math.sin(da), Math.cos(da));
      const toward = camera.position.clone().sub(O).dot(aW) > 0 ? 1 : -1;
      const qa = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3().setComponent(D.axis, 1), -da * toward);
      pl.q = qa.multiply(new THREE.Quaternion(...D.q0)).toArray();
    }
    otsLog('move', e, {drag: D.kind});
  } catch (err) { otsLog('move', e, {err: String(err && err.stack || err)}); }
}, true);
addEventListener('pointerup', e => {
  const PL = OTS.PL; if (!PL.on) return;
  if (PL.drag) otsLog('up', e, {drag: PL.drag.kind, p: otsPlaceGet(PL.wpn).p.map(v => +v.toFixed(1))});
  PL.drag = null; document.body.classList.remove('otsDrag'); if (!otsInUi(e)) e.stopImmediatePropagation();
}, true);
addEventListener('mouseup', e => { if (OTS.PL.on && !otsInUi(e)) e.stopImmediatePropagation(); }, true);
addEventListener('mousemove', e => { if (OTS.PL.on) e.stopImmediatePropagation(); }, true);
// wheel over the gun: along the view (5 units a notch, Shift 1); elsewhere: zoom
addEventListener('wheel', e => {
  const PL = OTS.PL; if (!PL.on || otsInUi(e)) return;
  e.stopImmediatePropagation(); e.preventDefault();
  if (otsGunHit(e) || otsMarkPick(e)) { otsNudge(otsCamAxes().f.multiplyScalar(-Math.sign(e.deltaY) * (e.shiftKey ? 1 : 5))); otsLog('wheelGun', e); }
  else PL.cam.dist = Math.max(150, Math.min(4000, PL.cam.dist * Math.exp(e.deltaY * 0.001)));
}, {capture: true, passive: false});
// keys: called first from app.js's capture listener (the first one registered), so fps.js never sees W / E / R / arrows
// while the editor is open (it took R as the quick turn and W / E as walking, so the W / E mode keys never reached us).
// Arrows move the gun 2 units in the view (Shift 10), PgUp / PgDn away / toward; with R held they turn it 1 degree (Shift 5)
function otsPlaceKey(e) {
  const PL = OTS.PL; if (!PL.on) return false;
  if (e.type === 'keyup') { if (e.code === 'KeyR') PL.rHeld = false; return true; }
  // the panel's checkbox / slider / list / buttons keep the focus after a click: the editor keys still work then (a ] after
  // ticking "with children" went to the checkbox); only a text field keeps its keys
  const ae = document.activeElement;
  if (ae && PL.ui && PL.ui.contains(ae)) { if (ae.tagName === 'INPUT' && /^(text|number|search)$/.test(ae.type)) return false; ae.blur(); }
  e.preventDefault();
  const c = e.code;
  otsLog('key', e);
  if (c === 'KeyR') { PL.rHeld = true; return true; }
  if ((e.ctrlKey || e.metaKey) && (c === 'KeyZ' || c === 'KeyY')) { otsUndo(c === 'KeyY' || e.shiftKey); return true; }
  if (c === 'KeyU') { otsUndo(e.shiftKey); return true; }
  const nav = {ArrowLeft: ['r', -1], ArrowRight: ['r', 1], ArrowUp: ['u', 1], ArrowDown: ['u', -1], PageUp: ['f', 1], PageDown: ['f', -1]}[c];
  if (nav) {
    const A = otsCamAxes(), st = e.shiftKey;
    if (PL.rHeld || e.ctrlKey) otsTwist(nav[0] === 'r' ? A.u : nav[0] === 'u' ? A.r : A.f, (nav[0] === 'u' ? -nav[1] : nav[1]) * (st ? 5 : 1) * Math.PI / 180);
    else otsNudge(A[nav[0]].multiplyScalar(nav[1] * (st ? 10 : 2)));
    return true;
  }
  const sk = c === 'BracketRight' || /^[\]}]$/.test(e.key) ? 1 : c === 'BracketLeft' || /^[[{]$/.test(e.key) ? -1 : 0;
  if (sk) {   // scale 2% (Shift 10%); the key as well as the code (a synthetic or remapped key may carry no code)
    const sc = otsScaleGet(PL.item); if (sc) otsScaleSet(PL.item, sc.s * Math.pow(e.shiftKey ? 1.1 : 1.02, sk));
    return true;
  }
  if (e.repeat) return true;
  if (c === 'Tab') { const i = OTS_ITEMS.findIndex(x => x[0] === PL.item); PL.item = OTS_ITEMS[(i + (e.shiftKey ? OTS_ITEMS.length - 1 : 1)) % OTS_ITEMS.length][0]; otsPlaceUiSync(); }
  else if (c === 'KeyG' || c === 'Escape') otsPlaceOpen(false);
  else if (c === 'KeyW') { PL.mode = 'move'; otsPlaceUiSync(); }
  else if (c === 'KeyE') { PL.mode = 'rotate'; otsPlaceUiSync(); }
  else if (/^Digit[1-5]$/.test(c)) { PL.pose = OTS_POSES[+c[5] - 1][0]; otsPlaceUiSync(); }
  return true;
}
addEventListener('keydown', e => { if (otsPlaceKey(e)) e.stopImmediatePropagation(); }, true);
addEventListener('keyup', e => { if (OTS.PL.on) { otsPlaceKey(e); e.stopImmediatePropagation(); } }, true);

// ---------------------------------------------------------------- per frame
// how the player moved: game units a game frame, in his own frame (forward, right), from the game's last two frames
function otsMotion(dt, yaw) {
  const B = GVM.B, A = GVM.A;
  if (B && A && B !== OTS.vB && B.vb > A.vb && B.player && A.player) {
    OTS.vB = B;
    const k = 2 / (B.vb - A.vb), dx = (B.player[0] - A.player[0]) * k, dz = (B.player[2] - A.player[2]) * k;
    const f = -Math.sin(yaw) * dx - Math.cos(yaw) * dz, r = -Math.cos(yaw) * dx + Math.sin(yaw) * dz;
    OTS.vRaw = [f, r];
  }
  if (OTS.PL.on) OTS.vRaw = [0, 0];
  const t = OTS.vRaw || [0, 0], e = 1 - Math.exp(-dt / 0.1);
  OTS.v[0] += (t[0] - OTS.v[0]) * e; OTS.v[1] += (t[1] - OTS.v[1]) * e;
  return OTS.v;
}
// the turn that puts the barrel on Tm (model space) about the torso's origin c0, the angle in degrees. The turn that takes
// the barrel's line through Tm takes some point X of the line to Tm, and |X - c0| = |Tm - c0|: X is where the line meets
// that sphere (the far meeting), and the turn is X -> Tm. Exact in one pass. The older turn of the barrel's direction
// onto muzzle -> Tm diverged when the muzzle was further from c0 than Tm from the muzzle (the rocket launcher at a wall:
// 16 degrees left, measured 2026-10-25); it stays as the fallback when the line misses the sphere or meets it only behind the muzzle
function otsAimFix(W, Q, T, pl, mz, Tm) {
  const Q0 = OTS_UPSET.map(k => Q[k].clone()), T0 = OTS_UPSET.map(k => T[k].clone()), c0 = T[1].clone(), tot = new THREE.Quaternion();
  for (let it = 0; it < 3; it++) {
    const bl = otsBarrel(W, Q, T, pl, mz), want = Tm.clone().sub(bl.muzzle);
    if (want.lengthSq() < 1) break;
    const d = bl.d.clone().normalize(), w = bl.muzzle.clone().sub(c0), R2 = Tm.clone().sub(c0).lengthSq(), b = w.dot(d), disc = b * b - (w.lengthSq() - R2);
    const qc = disc >= 0 && Math.sqrt(disc) > b ? new THREE.Quaternion().setFromUnitVectors(w.addScaledVector(d, -b + Math.sqrt(disc)).normalize(), Tm.clone().sub(c0).normalize())
      : new THREE.Quaternion().setFromUnitVectors(d, want.normalize());
    tot.premultiply(qc);
    for (const kk of OTS_UPSET) { Q[kk].premultiply(qc); T[kk].sub(c0).applyQuaternion(qc).add(c0); }
  }
  OTS_UPSET.forEach((kk, i) => { Q[kk].copy(Q0[i]); T[kk].copy(T0[i]); });
  return tot;
}
// the arm edits in force: the editor's pose as it is; in play hold <-> the aim set by the aim weight, the aim set split
// over straight / up / down by the pitch as otsAimPose blends Leon's clips (fire's own when it has any)
function otsArmsNow(wpn, W, p) {
  const PL = OTS.PL, get = ps => { const o = {}; for (const k of OTS_ADJ) o[k] = otsArmItem(wpn, ps, k); o.lhFree = !!otsArmItem(wpn, ps, 'lhFree'); return o; };
  if (PL.on) return get(PL.pose);
  const P = W.pitch || {}, p0 = P['11_aim_straight'] || 0, a = OTS.aimW;
  let wu = 0, wd = 0;
  if (p > p0 && P['13_aim_up'] > p0) wu = Math.min(1, (p - p0) / (P['13_aim_up'] - p0));
  if (p < p0 && P['15_aim_down'] < p0) wd = Math.min(1, (p - p0) / (P['15_aim_down'] - p0));
  const ak = OTS.fire && OTS_ADJ.some(k => otsArmItem(wpn, 'fire', k)) ? 'fire' : 'aim';
  const ws = [['hold', 1 - a], [ak, a * (1 - wu - wd)], ['up', a * wu], ['down', a * wd]].filter(x => x[1] > 1e-3).map(([ps, w]) => [get(ps), w]);
  const out = {lhFree: ws.reduce((m, x) => x[1] > m[1] ? x : m, [{}, -1])[0].lhFree || false};
  for (const k of OTS_ADJ) {
    if (!ws.some(([g]) => g[k])) { out[k] = null; continue; }
    const pp = new THREE.Vector3(), q = new THREE.Quaternion(); let tot = 0;
    for (const [g, w] of ws) { const r = g[k] || OTS_ID; pp.addScaledVector(new THREE.Vector3(...r.p), w); tot += w; q.slerp(new THREE.Quaternion(...(r.q || OTS_ID.q)), w / tot); }
    out[k] = {p: pp.divideScalar(Math.max(tot, 1e-6)).toArray(), q: q.toArray()};
  }
  return out;
}
// the left arm hanging as in Ark's own clip (Qa / Ta: his clip pose before Leon's upper body), on the current torso
function otsArmHang(Q, T, Qa, Ta) {
  const r = Q[1].clone().multiply(Qa[1].clone().invert());
  for (const k of [6, 10, 14]) { Q[k].copy(r).multiply(Qa[k]); T[k].copy(Ta[k]).sub(Ta[1]).applyQuaternion(r).add(T[1]); }
}
// The long guns shouldered (user 2026-10-24: "proper RE4 style animations ... holding and shooting various weapons"):
// Leon's RE2 shotgun aim holds it at the hip, so the barrel came up from the bottom of the over-the-shoulder view. RE4's
// Leon aims it with the stock in the right shoulder and the line of the barrel under his eye. DERIVED (RE4's motion
// data is not in re4/src): the butt (the gun's rearmost point on its centre line) goes to the shoulder pocket, a third
// of the way from the right shoulder joint to the middle of the shoulders, 40 forward and 40 down, the barrel from
// there onto P with the gun upright; both arms follow by two-bone IK. The correction is found on the aim pose and
// carried (in the torso's frame) through the fire clip, so Leon's recoil still shows.
const OTS_AIM_PAST = 1500;   // the barrel's aim point at least this far past its end along the view ray (DERIVED, chosen)
// The rocket launcher (7) rests on top of the shoulder, not in its pocket: `rest` (gun local) is the point that goes there
// instead of the butt, the underside of the tube (centre y 75, radius 112 from its bbox) 40% of the way from its rear
// (z 483) to the muzzle (z -1003); the place is 60 above the right shoulder joint and a quarter of the shoulder width out
// from it, so the tube (radius 112) clears the head (measured 2026-10-25: shoulders x -210 / 195, head x -5..-18; on the
// joint itself the tube went through the head: shots/rocket_side_try1_head.jpg). DERIVED, chosen to look like RE4
// Leon with it; the old aim left the tube at the hip with Ark bent over it (shots/rocket_side_before.jpg)
const OTS_SHOULDER = {4: {fwd: 40, down: 40, mid: 0.33}, 7: {fwd: 0, down: -60, mid: -0.25, rest: [0, -37, -111], lean: 0}};
function otsGunButt(g) {
  if (g.userData.butt) return g.userData.butt;
  const box = new THREE.Box3(), b = new THREE.Box3(), m = new THREE.Matrix4();
  g.traverse(n => { if (!n.isMesh || !n.geometry) return; n.geometry.computeBoundingBox();
    m.identity(); for (let p = n; p && p !== g; p = p.parent) { p.updateMatrix(); m.premultiply(p.matrix); }
    box.union(b.copy(n.geometry.boundingBox).applyMatrix4(m)); });
  return (g.userData.butt = box.isEmpty() ? null : new THREE.Vector3((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, box.max.z));
}
function otsShoulder(wpn, g, pl, Q, T, w, fire, Tm) {
  const S = OTS_SHOULDER[wpn]; OTS.stat.shoulder = null;
  if (!S || !g || w < 0.01) { OTS.shC = null; return; }
  const Tor = new THREE.Matrix4().compose(T[1], Q[1], new THREE.Vector3(1, 1, 1)), Hm = otsHandMat(Q, T);
  let C;
  if (fire && OTS.shC) C = Tor.clone().multiply(OTS.shC).multiply(Tor.clone().invert());
  else {
    const butt = S.rest ? new THREE.Vector3(...S.rest) : otsGunButt(g); if (!butt) return;
    const G = Hm.clone().multiply(otsPlaceMat(pl)), gq = new THREE.Quaternion().setFromRotationMatrix(G);
    const bm = butt.clone().multiplyScalar(g.userData.s0 === undefined ? 1 : g.userData.s0).applyMatrix4(G), d = new THREE.Vector3(0, 0, -1).applyQuaternion(gq);
    const mid = T[5].clone().add(T[6]).multiplyScalar(0.5);
    const pocket = T[5].clone().lerp(mid, S.mid).add(new THREE.Vector3(0, S.down, 0));
    const fw = (Tm ? Tm.clone().sub(pocket) : d.clone()).normalize();
    pocket.addScaledVector(fw, S.fwd);
    const ds = Tm ? Tm.clone().sub(pocket).normalize() : d.clone();
    const R = new THREE.Quaternion().setFromUnitVectors(d, ds);
    // upright: the gun's up (local +y) as near the model's up (-y) as the barrel line allows
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(gq).applyQuaternion(R), want = new THREE.Vector3(0, -1, 0);
    up.addScaledVector(ds, -up.dot(ds)); want.addScaledVector(ds, -want.dot(ds));
    if (up.lengthSq() > 1e-6 && want.lengthSq() > 1e-6) R.premultiply(new THREE.Quaternion().setFromUnitVectors(up.normalize(), want.normalize()));
    const Mr = new THREE.Matrix4().makeRotationFromQuaternion(R);
    C = new THREE.Matrix4().makeTranslation(pocket.x, pocket.y, pocket.z).multiply(Mr).multiply(new THREE.Matrix4().makeTranslation(-bm.x, -bm.y, -bm.z));
    // the bore sits above the butt's centre: turn about the pocket until the barrel's own line (muzzle along the gun's
    // axis) meets P (1.2-1.7 degrees off without this)
    if (Tm && g.userData.muzzle) for (let it = 0; it < 2; it++) {
      const G1 = C.clone().multiply(G), q1 = new THREE.Quaternion().setFromRotationMatrix(G1);
      const m1 = g.userData.muzzle.clone().multiplyScalar(g.userData.s0 === undefined ? 1 : g.userData.s0).applyMatrix4(G1);
      const d1 = new THREE.Vector3(0, 0, -1).applyQuaternion(q1), r1 = Tm.clone().sub(m1).normalize();
      // exact as in otsAimFix: the barrel's line meets the sphere |X - pocket| = |Tm - pocket| at X, turn X -> Tm
      const wv = m1.clone().sub(pocket), b = wv.dot(d1), disc = b * b - (wv.lengthSq() - Tm.clone().sub(pocket).lengthSq());
      const m2 = new THREE.Matrix4().makeRotationFromQuaternion(disc >= 0 && Math.sqrt(disc) > b
        ? new THREE.Quaternion().setFromUnitVectors(wv.addScaledVector(d1, -b + Math.sqrt(disc)).normalize(), Tm.clone().sub(pocket).normalize())
        : new THREE.Quaternion().setFromUnitVectors(d1, r1));
      C = new THREE.Matrix4().makeTranslation(pocket.x, pocket.y, pocket.z).multiply(m2).multiply(new THREE.Matrix4().makeTranslation(-pocket.x, -pocket.y, -pocket.z)).multiply(C);
    }
    OTS.shC = Tor.clone().invert().multiply(C).multiply(Tor);
  }
  // weighted by the aim (hold -> aim)
  if (w < 0.999) {
    const s = new THREE.Vector3();
    // C moves the hand; blend the moved hand with the unmoved one instead of C itself (C's translation is about the origin)
    const H1 = C.clone().multiply(Hm), a = new THREE.Vector3(), b = new THREE.Vector3(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
    Hm.decompose(a, qa, s); H1.decompose(b, qb, s);
    C = new THREE.Matrix4().compose(a.lerp(b, w), qa.slerp(qb, w), new THREE.Vector3(1, 1, 1)).multiply(Hm.clone().invert());
  }
  const Fl = otsHandMat(Q, T, new THREE.Matrix4(), 14), G0 = Hm.clone().multiply(otsPlaceMat(pl));
  const onGun = T[14].distanceTo(new THREE.Vector3().setFromMatrixPosition(G0)) < 400;
  const tp = new THREE.Vector3(), tq = new THREE.Quaternion(), _s = new THREE.Vector3();
  C.clone().multiply(Hm).decompose(tp, tq, _s); otsIk2(Q, T, 5, 9, 13, tp.clone(), tq.clone(), null);
  if (onGun) { C.clone().multiply(Fl).decompose(tp, tq, _s); otsIk2(Q, T, 6, 10, 14, tp.clone(), tq.clone(), null); }
  C.clone().multiply(Hm).decompose(tp, tq, _s);
  OTS.stat.shoulder = {w: +w.toFixed(2), reach: Math.round(T[13].distanceTo(tp)), onGun};
}
// NOT THE GAME (user 2026-12-06 "fix shotgun holding pose": left hand not on the pump). Leon's RE2 shotgun aim keeps
// his left hand on the fore-end for HIS shoulders; on Ark (wider) the left palm sat 40 left of the gun's side at the
// barrel's height (gun frame palm -41, 43, -422; the gun is +-20 wide, fore-end tube bottom y 0). The palm is moved to
// OTS_PUMP (gun frame: under the fore-end) by two-bone IK, the hand's turn kept, unless the left hand is free (lhFree).
// Faded in over the last half of the raise (OTS_PUMP_A0): early in the raise the hold clip still lags the gun and the
// move is up to 576, so even 23% of it jumped the hand 130 in one frame. z -470 = middle-rear of the pump; the arm is
// straight at -497 (elbow 148 deg at -470). The move is found on the held aim and kept through the fire clip, so Leon's pump stroke
// still shows. A user edit of the left hand (G editor, lh) wins: then nothing is done here.
// Handguns + magnums (user 2026-12-06 "make sure hand positions are realistically adjusted for new guns"): after the
// real-size scaling the left palm sat anywhere (C: right side, 25 above the fist; D: inside the right fist; magnums
// 50-86 off to the left). Entry = [the grip point (gun model units: handle centre 35% down from the slide, where the
// right fist centre is placed), then an offset in real units (gun frame, not scaled)]: the left palm cups the right
// fist from the left, a little lower and forward (two-hand hold).
const OTS_PUMP = {4: [-5, -24, -470]}, OTS_PUMP_A0 = 0.5;
const OTS_CUP = [-45, -20, -10];
Object.assign(OTS_PUMP, {0: [0, 20, -21, ...OTS_CUP], 1: [0, 21, -22, ...OTS_CUP], 2: [0, 41, -23, ...OTS_CUP], 3: [0, 54, -38, ...OTS_CUP],
  5: [0, 21, -11, ...OTS_CUP], 6: [0, 30, -15, ...OTS_CUP]});
function otsPump(wpn, g, Q, T, Hm, pl, gk) {
  const P = OTS_PUMP[wpn], t = Math.max(0, Math.min(1, ((OTS.aimW || 0) - OTS_PUMP_A0) / (1 - OTS_PUMP_A0))), w = t * t * (3 - 2 * t) * gk;
  if (!P || !g || w < 0.01 || OTS.PL.on || otsArmItem(wpn, 'aim', 'lh')) { OTS.pumpD = null; return; }
  const K = OTS.ark, s0 = g.userData.s0 === undefined ? 1 : g.userData.s0;
  const Gm = Hm.clone().multiply(otsPlaceMat(pl)).multiply(new THREE.Matrix4().makeScale(s0, s0, s0));   // gun local -> model
  if (!K.palm) { const C = K.meta.corners.filter(c => c[3] === 14), v = new THREE.Vector3(); C.forEach(c => v.add(new THREE.Vector3(c[0], c[1], c[2]))); K.palm = v.divideScalar(Math.max(1, C.length)); }
  const palm = K.palm.clone().applyQuaternion(Q[14]).add(T[14]);
  if (!OTS.fire || !OTS.pumpD) {
    const tg = new THREE.Vector3(P[0], P[1], P[2]).applyMatrix4(Gm);
    if (P.length > 3) tg.add(new THREE.Vector3(P[3], P[4], P[5]).applyMatrix4(new THREE.Matrix4().extractRotation(Gm)));
    OTS.pumpD = tg.sub(palm).applyMatrix4(new THREE.Matrix4().extractRotation(Gm).invert());   // gun frame
  }
  const d = OTS.pumpD.clone().applyMatrix4(new THREE.Matrix4().extractRotation(Gm)).multiplyScalar(w);
  OTS.stat.pump = Math.round(d.length());
  otsIk2(Q, T, 6, 10, 14, T[14].clone().add(d), Q[14].clone(), null);
}
function otsTurnUpper(Q, T, q) { const c0 = T[1].clone(); for (const kk of OTS_UPSET) { Q[kk].premultiply(q); T[kk].sub(c0).applyQuaternion(q).add(c0); } }

function otsTick() {
  const now = performance.now(), dt = Math.min(0.1, (now - (OTS.t || now)) / 1000); OTS.t = now;
  const fc = OTS.fc; OTS.fc = false;
  const was = OTS.live, PL = OTS.PL;
  if (PL.on && (!fps.on || !GVM.on)) otsPlaceOpen(false);
  OTS.live = otsOn() && fps.on && GVM.on && (fc || PL.on) && !!GVM.B && !!OTS.ark;
  if (otsOn() && !OTS.ark) otsLoad();
  if (!OTS.live) {
    OTS.aim = null;
    if (OTS.ark) { OTS.ark.o.visible = false; if (OTS.ark.a.shadow) OTS.ark.a.shadow.visible = false; }
    if (OTS.dsh) OTS.dsh.visible = false;
    if (OTS.gun) OTS.gun.visible = false;
    if (was) { const c = document.getElementById('fpsCross'); if (c) c.style.opacity = fps.aim ? 1 : 0; }
    if (GVM.on && GVM.B && ((GVM.B.cam && GVM.B.cam.own) || GVM.door)) OTS.gc = true;   // the game's camera is drawn
    return;
  }
  // the one-shot start flag (F10 entry, or set by hand)
  try { if (!PL.on && localStorage.getItem('otsPlaceStart') === '1') { localStorage.removeItem('otsPlaceStart'); otsPlaceOpen(true); } } catch (e) {}
  const t0 = performance.now(), K = OTS.ark, B = GVM.B;
  const eye = camera.position.clone();                       // the game's eye, as fpsCamera (or the reaction's gvmGameCam) put it
  const pp = gvmPlayerPos(), F = new THREE.Vector3(pp[0], -pp[1], -pp[2]);   // his floor point, viewer world
  const RX = otsReact(dt, pp), RXc = RX && RX.live && RX.camA !== null;   // hit / grab / death (otsReact)
  // Back from the game's camera (a cutscene, op 0x46 / HMD camera, script view op 0x27, door, pickup, start): the facing
  // is the game's until the page has taken it (gvmworker.js: 0x800A8A00 == 0, 0x8006357C == 0 or a script view set
  // `adopt`; the first player-owned frame bumps `sync` and keeps 0x800A89F6 until the page's input carries that number;
  // fps.js fpsAdopt sets fps.g from it). fps.g is the old mouse yaw until then: measured 6/0's arrival scene, the
  // shoulder camera came back at g 1024 with the player at 2125 and swung round ~0.5 s later. So the view and Ark use
  // the game's own facing B.pyaw (and fpsAdopt's rest pitch) from the moment it goes live until `sync` moves (or 1.5 s,
  // in case none comes). Only after the game's camera: a V toggle or the editor keeps the mouse's view at once
  if (!was && OTS.gc) OTS.yh = {s: B.sync, t: 0};
  OTS.gc = false;
  if (OTS.yh) { OTS.yh.t += dt; if (B.sync !== OTS.yh.s || OTS.yh.t > 1.5 || PL.on) OTS.yh = null; }
  const a = RXc ? RX.camA : OTS.yh ? (B.pyaw & 0xFFF) * Math.PI / 2048 : fps.g * Math.PI / 2048, H = B.cam && B.cam.h > 0 ? B.cam.h : FPS_H, pIn = RXc ? RX.camP : OTS.yh ? -FPS_T0 : fps.p;
  if (RX) { OTS.fire = null; OTS.act = null; OTS.aimHold = 0; }

  // --- weapon, shots, reloads
  const wpnG = B.wpn >= 0 && B.wpn <= 8 ? B.wpn : 0, wpn = PL.on ? PL.wpn : wpnG, W = OTS.leon.weapons[OTS_LEON[wpn]];
  const shot = B.shot | 0, ammo = B.ammo | 0;
  if (!PL.on) {
    if (OTS.shot !== null && shot > OTS.shot) { OTS.fire = {t: 0, n: (W.clips['10_fire_straight'] || {n: 20}).n}; OTS.aimHold = 1.0; }
    if (OTS.wpn >= 0 && wpn !== OTS.wpn && W.clips['09_raise']) OTS.act = {name: '09_raise', t: 0, n: W.clips['09_raise'].n};
    else if (OTS.wpn === wpn && OTS.ammo !== null && ammo > OTS.ammo) {
      if (W.clips['16_reload']) OTS.act = {name: '16_reload', t: 0, n: W.clips['16_reload'].n};
      // DERIVED placeholder (rocket launcher, grenade gun: RE2 has no reload clip for them): the raise clip run backwards
      // to lowered and forwards again, frame |n - t| over 2n
      else if (W.clips['09_raise']) OTS.act = {name: '09_raise', t: 0, n: 2 * W.clips['09_raise'].n, back: W.clips['09_raise'].n};
    }
    OTS.shot = shot; OTS.ammo = ammo; OTS.wpn = wpn;
  } else { OTS.fire = null; OTS.act = null; }
  OTS.aimHold = Math.max(0, OTS.aimHold - dt);
  const aiming = PL.on ? PL.pose !== 'hold' : !!(fps.aim || fps.fire || OTS.aimHold > 0 || OTS.fire) && !OTS.act && !RX;
  // lowering eased over tau 0.25 s (was 0.15; user 2026-12-06 "a calmer lowering weapon transition"), raising stays quick
  OTS.aimW = PL.on ? (aiming ? 1 : 0) : OTS.aimW + ((aiming ? 1 : 0) - OTS.aimW) * (1 - Math.exp(-dt / (aiming ? 0.07 : 0.25)));

  // --- the camera: RE4's, eased between moving and aiming, pulled in at the room
  const cw = OTS.aimW, M0 = otsCamGet(wpn, 'move'), M1 = otsCamGet(wpn, 'aim'), mix = k => M0[k] + (M1[k] - M0[k]) * cw;
  const p = Math.max(-1.45, Math.min(1.45, pIn - mix('tilt') * Math.PI / 180));    // the view's pitch
  const f0 = new THREE.Vector3(-Math.sin(a) * Math.cos(p), Math.sin(p), Math.cos(a) * Math.cos(p));
  const r0 = new THREE.Vector3().crossVectors(f0, OTS_Y).normalize();
  const head = F.clone().add(new THREE.Vector3(0, mix('h'), 0));
  const pivot = head.clone().addScaledVector(r0, mix('x'));
  const want = pivot.clone().addScaledVector(f0, -mix('d') * (RX && RX.ps === 3 ? 1 + 0.6 * RX.w : 1));   // death: further back
  // the view: turned in toward his axis (about the vertical, toward his left)
  const f = f0.clone().applyAxisAngle(OTS_Y, 0), yi = mix('yaw') * Math.PI / 180;
  f.applyAxisAngle(OTS_Y, yi); if (f.dot(r0) > f0.dot(r0)) f.copy(f0).applyAxisAngle(OTS_Y, -yi);
  const r = new THREE.Vector3().crossVectors(f, OTS_Y).normalize(), u = new THREE.Vector3().crossVectors(r, f);
  const tg = bcTargets(), actorMesh = new Set(evActors.map(x => x.mesh)), room = tg.filter(o => !actorMesh.has(o) && !(o.parent && actorMesh.has(o.parent)));
  const dir = want.clone().sub(head), L = dir.length(); dir.normalize();
  OTS.ray.set(head, dir); OTS.ray.near = 0; OTS.ray.far = L + OTS_CAM.wall;
  let h0 = bcCast(OTS.ray, room); if (h0 === undefined) { const hs = OTS.ray.intersectObjects(room, false); h0 = hs[0] || null; }
  const lim = h0 ? Math.max(30, h0.distance - OTS_CAM.wall) : L;
  // in at once, back out eased
  OTS.cd = OTS.cd === null || lim < OTS.cd ? lim : OTS.cd + (lim - OTS.cd) * (1 - Math.exp(-dt / 0.25));
  OTS.cd = Math.min(OTS.cd, lim);
  OTS.stat.camPull = L - OTS.cd;
  const cam = head.clone().addScaledVector(dir, OTS.cd);
  camera.position.copy(cam); camera.up.set(0, 1, 0); camera.lookAt(cam.clone().add(f));
  camera.fov = mix('fov');
  camera.near = OTS_CAM.near; camera.updateProjectionMatrix(); camera.updateMatrixWorld();

  // --- the aim: the view's centre ray past Ark meets P; P in the game's camera is the crosshair offset
  OTS.ray.set(cam, f); OTS.ray.near = Math.max(0, head.clone().sub(cam).dot(f)); OTS.ray.far = 40000;
  let h1 = bcCast(OTS.ray, tg); if (h1 === undefined) { const hs = OTS.ray.intersectObjects(tg, false); h1 = hs[0] || null; }
  const P = h1 ? h1.point.clone() : cam.clone().addScaledVector(f, 40000);
  OTS.hit = h1; OTS.P = P; OTS.eye = eye;
  // the point the barrel turns to (OTS.Pa): P, but never nearer along the view ray than the barrel's own end (last frame's
  // muzzle) + OTS_AIM_PAST. A wall nearer than the muzzle (the rocket launcher's reaches 2000+ in front of the camera)
  // put P behind the barrel's end and the turn to it swung the gun up to 150 degrees off (measured 2026-10-25, 7/4 street
  // wall: aimErr 151 at eye->P 1539, eye->muzzle 2171). DERIVED: the 1500 margin is chosen, not measured (300 still left 90 deg: the muzzle sits 400-700 off the view ray).
  {
    const mw = otsMuzzleWorld(new THREE.Vector3()), dP = P.clone().sub(cam).dot(f), dm = mw ? mw.sub(cam).dot(f) + OTS_AIM_PAST : 0;
    // NOT THE GAME (user 2026-12-06: the gun "jitters between my aim and autopoints", "only when enemies are near"): P
    // sits on the view's centre ray, and only its depth jumps when the ray crosses an enemy's moving limbs (wall 5000 ->
    // zombie 1500 -> wall, frame to frame). The muzzle is 400-700 off that ray, so each jump swung the barrel ~10-15
    // degrees. The barrel's point keeps P's direction exactly (the centre ray) and eases only the depth, in log space,
    // tau 0.15 s. The game's shot (OTS.aim) still uses P itself.
    const dT = Math.max(dP, dm, 1);
    OTS.dA = OTS.dA > 0 ? Math.exp(Math.log(OTS.dA) + (Math.log(dT) - Math.log(OTS.dA)) * (1 - Math.exp(-dt / 0.15))) : dT;
    OTS.dA = Math.max(OTS.dA, dm, 1);
    OTS.Pa = cam.clone().addScaledVector(f, OTS.dA);
  }
  {
    const gp = fps.p, gf = new THREE.Vector3(-Math.sin(a) * Math.cos(gp), Math.sin(gp), Math.cos(a) * Math.cos(gp));   // the game's eye looks at the mouse's pitch
    const gr = new THREE.Vector3().crossVectors(gf, OTS_Y).normalize(), gu = new THREE.Vector3().crossVectors(gr, gf);
    const v = P.clone().sub(eye), z = v.dot(gf);
    OTS.aim = z > 50 ? [H * v.dot(gr) / z, -H * v.dot(gu) / z] : [0, 0];
  }
  // The game's shot starts at its eye (inside Ark's head), not at our camera 600 behind and 530 to the right, so near a
  // silhouette the game's ray from the eye to P can meet something the view's centre ray passed: measured 2026-10-25 7/0,
  // the reticle just off a zombie's hip at 1812, the game hit the zombie 55 px left of the reticle. The reticle shows
  // where the game's ray really stops: the first room or actor surface on eye -> P, projected into our view (it sits
  // at the centre whenever nothing is in between: walls at 981 and 5234 measured 0.4 and 1.1 px, the rounding of the
  // game's whole-pixel crosshair).
  {
    const d = P.clone().sub(eye), dl = d.length(); d.normalize();
    OTS.ray.set(eye, d); OTS.ray.near = 0; OTS.ray.far = Math.max(0, dl - 5);
    let hg = bcCast(OTS.ray, tg); if (hg === undefined) { const hs = OTS.ray.intersectObjects(tg, false); hg = hs[0] || null; }
    const G = hg ? hg.point : P, rc = renderer.domElement.getBoundingClientRect(), q = G.clone().project(camera);
    OTS.Hg = G.clone();
    OTS.xoff = q.z < 1 ? [Math.max(-rc.width / 2, Math.min(rc.width / 2, q.x * rc.width / 2)), Math.max(-rc.height / 2, Math.min(rc.height / 2, -q.y * rc.height / 2))] : [0, 0];
    OTS.stat.xoff = OTS.xoff;
  }

  // --- Ark: the lower body from his clip, at the speed he really moves
  const o = K.o;
  o.position.set(pp[0], pp[1], pp[2]); o.rotation.set(0, RX ? RX.yawNow + Math.atan2(Math.sin(a - RX.yawNow), Math.cos(a - RX.yawNow)) * (1 - RX.w) : a, 0);
  o.visible = true; o.updateMatrixWorld(true);
  const [vf, vr] = otsMotion(dt, a), sp = Math.hypot(vf, vr);
  const back = vf < -OTS_SPD.idle && -vf > Math.abs(vr) * 0.7;
  const st = sp < OTS_SPD.idle ? 0 : sp > OTS_SPD.run ? 2 : 1;   // walk clip for any walk (back = reversed), run clip above
  for (let i = 0; i < 3; i++) OTS.cw[i] += ((i === st ? 1 : 0) - OTS.cw[i]) * (1 - Math.exp(-dt / 0.12));
  if (st) OTS.ph += (back ? -1 : 1) * sp * 30 / OTS_STRIDE[st] * dt;
  OTS.stat.cadence = st ? sp * 30 / OTS_STRIDE[st] : 0;     // cycles a second
  OTS.idleT = PL.on ? 0 : OTS.idleT + dt;
  // hips toward a strafe (the legs walk the way he goes, the upper body keeps aiming)
  const twT = st ? Math.max(-1.2, Math.min(1.2, back ? Math.atan2(-vr, -vf) : Math.atan2(vr, vf))) : 0;
  OTS.tw += (twT - OTS.tw) * (1 - Math.exp(-dt / 0.15));
  const Q = K.Q, T = K.T, Qb = OTS.Qb || (OTS.Qb = Q.map(q => q.clone())), Tb = OTS.Tb || (OTS.Tb = T.map(t => t.clone()));
  let wsum = 0;
  for (let i = 0; i < 3; i++) {
    const w = OTS.cw[i]; if (w < 0.01) continue;
    const c = K.clips[OTS_CLIPS[i]];
    otsClipPose(OTS_CLIPS[i], i ? OTS.ph * c.n : OTS.idleT * 30, Qb, Tb);
    if (!wsum) for (let k = 0; k < K.nc; k++) { Q[k].copy(Qb[k]); T[k].copy(Tb[k]); }
    else { const s = w / (wsum + w); for (let k = 0; k < K.nc; k++) { Q[k].slerp(Qb[k], s); T[k].lerp(Tb[k], s); } }
    wsum += w;
  }
  // the twist about the vertical through the pelvis (coordinate 3) for the pelvis and the legs
  if (Math.abs(OTS.tw) > 1e-3) {
    const tq = _q.setFromAxisAngle(OTS_Y, OTS.tw), c0 = T[3].clone();
    for (const k of [3, 7, 8, 11, 12, 15, 16]) { Q[k].premultiply(tq); T[k].sub(c0).applyQuaternion(tq).add(c0); }
  }
  // the lower body from CMU motion capture when it is loaded (otsloco.js; localStorage otsLoco = '0' keeps the above)
  OTS.stat.loco = otsLocoPose(dt, vf, vr, Q, T, o) ? LOCO.stat : null;
  // Ark's own arm pose from his clip, for a left hand taken off the gun
  const Qa = OTS.Qa || (OTS.Qa = Q.map(q => q.clone())), Ta = OTS.Ta || (OTS.Ta = T.map(t => t.clone()));
  for (const k of [1, 6, 10, 14]) { Qa[k].copy(Q[k]); Ta[k].copy(T[k]); }

  // --- the upper body: Leon's hold for what the legs do, his aim / fire at the pitch, reload / raise over both
  const ph = OTS.ph, n0 = W.clips['00_walk'].n, n1 = W.clips['01_run'].n;
  const pl = otsPlaceGet(wpn), pd = otsPlaceDefault(wpn), AE = otsArmsNow(wpn, W, p);
  if (wpn !== OTS.gunId) { OTS.gunId = wpn; otsGun(wpn).then(g => { if (OTS.gunId !== wpn) return; if (OTS.gun && OTS.gun !== g) OTS.gun.visible = false; OTS.gun = g; }); }
  const g = OTS.gun && OTS.gun.userData.id === wpn ? OTS.gun : null;
  const mz = g ? g.userData.muzzle : null;
  let U;
  if (PL.on) {
    const nm = {aim: '11_aim_straight', up: '13_aim_up', down: '15_aim_down', fire: '10_fire_straight', hold: '02_stand'}[PL.pose];
    U = OTS.U0 = otsLeonPose(W, W.clips[nm] ? nm : '11_aim_straight', PL.pose === 'fire' ? PL.fireFr : 0, false, OTS.U0);
    otsUpper(U, Q[0], T[1].clone(), Q, T); otsJointAdj(Q, T, AE, 'all'); otsPartsPos(T, 'all');
    OTS.stat.aimErr = null;
  } else {
    U = OTS.U0 = otsLeonPose(W, '02_stand', OTS.idleT * 30, true, OTS.U0);
    if (OTS.cw[1] > 0.01) otsMix(U, otsLeonPose(W, '00_walk', ph * n0, true), OTS.cw[1] / Math.max(0.01, OTS.cw[0] + OTS.cw[1]));
    if (OTS.cw[2] > 0.01) otsMix(U, otsLeonPose(W, '01_run', ph * n1, true), OTS.cw[2]);
    if (OTS.act) {
      OTS.act.t += dt * 30;
      const e = OTS.act.t / OTS.act.n;
      if (e >= 1) OTS.act = null;
    }
    // the barrel onto P (aiming): found on the held aim pose and kept through the fire clip, so Leon's recoil shows
    // (it was found on the fire pose itself and took the kick straight back out: user 2026-10-23 "use leon's shooting
    // animation"); the turn about the torso's origin, at most 50 degrees
    OTS.Tm = o.worldToLocal(OTS.Pa.clone());
    let qw = null;
    if (OTS.aimW > 0.01) {
      // the turn is found on the FULL aim pose and then faded by aimW. Found on the half-lowered blend (aimW), the
      // barrel of that in-between pose pointed far off and the turn grew as the gun came down (measured 2026-12-06:
      // needed turn 9 -> 63 deg while lowering, the torso swung 32 deg sideways past rest and back: the "lean back"
      // the user saw on releasing RMB)
      const Ua = otsAimPose(W, p, false, 0).map(q => q.clone());
      otsUpper(Ua, Q[0], T[1].clone(), Q, T); otsJointAdj(Q, T, AE, 'up'); otsPartsPos(T, 'up');
      const tot = otsAimFix(W, Q, T, pl, mz, OTS.Tm), ang = 2 * Math.acos(Math.min(1, Math.abs(tot.w)));
      qw = new THREE.Quaternion().slerp(tot, Math.min(1, 0.87 / Math.max(ang, 1e-6)) * OTS.aimW);
      // a shouldered gun (OTS_SHOULDER) is put on the line by otsShoulder: the upper body keeps the turn about the
      // vertical (facing P) and only `lean` of the rest, else Ark hunched over the rocket launcher by the 22 degrees the
      // hip pose needed (shots/rocket_side_try2_hunch.jpg)
      const SL = OTS_SHOULDER[wpn];
      if (SL && SL.lean !== undefined) {
        const tw = new THREE.Quaternion(0, qw.y, 0, qw.w).normalize(), sw = qw.clone().multiply(tw.clone().invert());
        qw = new THREE.Quaternion().slerp(sw, SL.lean).multiply(tw);
      }
      OTS.stat.fix = ang * 180 / Math.PI;
    }
    if (OTS.fire) { OTS.fire.t += dt * 30; if (OTS.fire.t >= OTS.fire.n) OTS.fire = null; }
    if (OTS.aimW > 0.01) otsMix(U, otsAimPose(W, p, !!OTS.fire, OTS.fire ? OTS.fire.t : 0), OTS.aimW);
    if (OTS.act) { const e = OTS.act.t / OTS.act.n, w = Math.min(1, Math.min(e, 1 - e) * 6); otsMix(U, otsLeonPose(W, OTS.act.name, OTS.act.back ? Math.abs(OTS.act.back - OTS.act.t) : OTS.act.t, false), w); }
    otsUpper(U, Q[0], T[1].clone(), Q, T); otsJointAdj(Q, T, AE, 'all'); otsPartsPos(T, 'all');
    if (qw) {
      otsTurnUpper(Q, T, qw);
      // the turn is found on the held aim pose, and the final pose (joint edits 'all', the parts) can hold the barrel
      // elsewhere: with the rocket launcher's muzzle 2000+ out that left 2-16 degrees (measured 2026-10-25). One more
      // pass on the final pose; kept through the fire clip like the first turn so the shot doesn't pop
      const shL = OTS_SHOULDER[wpn] && OTS_SHOULDER[wpn].lean !== undefined;   // (not for a shouldered gun that keeps the body upright)
      if (shL) OTS.aimRes = null;
      // the residual pass only on a (nearly) fully raised gun; while it goes up or down the last one is kept and faded,
      // for the same reason as above (a pass on the in-between pose pulled the torso about)
      else if (!OTS.fire && aiming && OTS.aimW > 0.95) { const r = otsAimFix(W, Q, T, pl, mz, OTS.Tm), ra = 2 * Math.acos(Math.min(1, Math.abs(r.w))); OTS.aimRes = new THREE.Quaternion().slerp(r, Math.min(1, 0.35 / Math.max(ra, 1e-6))); }
      if (OTS.aimRes) otsTurnUpper(Q, T, new THREE.Quaternion().slerp(OTS.aimRes, OTS.aimW));
      if (!OTS.fire) { const bl = otsBarrel(W, Q, T, pl, mz); OTS.stat.aimErr = bl.d.angleTo(OTS.Tm.clone().sub(bl.muzzle)) * 180 / Math.PI; }
    } else OTS.stat.aimErr = null;
  }
  if (!(RX && RX.clip)) {
    otsShoulder(wpn, g, pl, Q, T, PL.on ? (PL.pose === 'hold' ? 0 : 1) : OTS.aimW, !PL.on && !!OTS.fire, PL.on ? null : OTS.Tm);
    if (OTS.stat.shoulder && !PL.on && !OTS.fire) { const bl = otsBarrel(W, Q, T, pl, mz); OTS.stat.aimErr = bl.d.angleTo(OTS.Tm.clone().sub(bl.muzzle)) * 180 / Math.PI; }
  }
  if (RX && RX.clip) otsReactPose(RX, Q, T);
  // the left hand stays where Leon has it on the gun when the gun is moved in the right hand (an edited placement):
  // the wrist and the hand's turn carried by the placement's change, two-bone IK for the arm
  // Then the arm edits (G editor): hand offsets and elbow poles, each arm by two-bone IK. The gun hangs on Leon's right
  // hand (Hm) as it was, so moving Ark's right hand leaves the gun in place
  const Hm = otsHandMat(Q, T), Gd = Hm.clone().multiply(otsPlaceMat(pd)), Ga = Hm.clone().multiply(otsPlaceMat(pl));
  // how much the left hand follows a moved gun: 1 with the wrist within 200 of Leon's grip, 0 beyond 450, smooth between.
  // It was a switch at 320: lowering the gun crossed it at aim weight 0.51 and the left elbow jumped 173 units in one
  // frame (user 2026-12-06 "left elbow pop during lowering"; its neighbouring frames moved ~30)
  const dG = T[14].distanceTo(new THREE.Vector3().setFromMatrixPosition(Gd)), gk0 = Math.max(0, Math.min(1, (450 - dG) / 250));
  const gk = AE.lhFree ? 0 : gk0 * gk0 * (3 - 2 * gk0), onGun = gk > 0;
  OTS.stat.leftOnGun = +gk.toFixed(2);
  if (AE.lhFree) otsArmHang(Q, T, Qa, Ta);
  const Fl = otsHandMat(Q, T, new THREE.Matrix4(), 14);
  const gunMoved = onGun && (pl.p.some((v, i) => Math.abs(v - pd.p[i]) > 1e-3) || pl.q.some((v, i) => Math.abs(v - pd.q[i]) > 1e-6));
  if (gunMoved) {
    const D = Ga.clone().multiply(Gd.clone().invert()), dp = new THREE.Vector3(), dq = new THREE.Quaternion(), ds = new THREE.Vector3();
    D.decompose(dp, dq, ds);
    // the gun's move applied about the left hand's own position by gk: partial rotation + partial translation
    // (gk = 1: exactly D; gk = 0: nothing)
    const hp = new THREE.Vector3().setFromMatrixPosition(Fl), Rk = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().slerp(dq, gk));
    const tgt = hp.clone().lerp(hp.clone().applyMatrix4(D), gk), rot = hp.clone().applyMatrix4(Rk);
    Fl.premultiply(Rk).premultiply(new THREE.Matrix4().makeTranslation(tgt.x - rot.x, tgt.y - rot.y, tgt.z - rot.z));
  }
  const Hl = Fl.clone().multiply(otsPlaceMat(AE.lh || OTS_ID)), Hr = Hm.clone().multiply(otsPlaceMat(AE.rh || OTS_ID));
  const poleL = T[10].clone().add(new THREE.Vector3(...(AE.le || OTS_ID).p)), poleR = T[9].clone().add(new THREE.Vector3(...(AE.re || OTS_ID).p));
  const _s = new THREE.Vector3(), tp = new THREE.Vector3(), tq = new THREE.Quaternion();
  if (gunMoved || AE.lh || AE.le) { Hl.decompose(tp, tq, _s); otsIk2(Q, T, 6, 10, 14, tp.clone(), tq.clone(), AE.le ? poleL : null); }
  if (AE.rh || AE.re) { Hr.decompose(tp, tq, _s); otsIk2(Q, T, 5, 9, 13, tp.clone(), tq.clone(), AE.re ? poleR : null); }
  otsPump(wpn, g, Q, T, Hm, pl, AE.lhFree ? 0 : 1);
  otsJointAdj(Q, T, AE, 'wrist');
  // the editor's frames: where each item's gizmo sits and the axes its numbers are in (world)
  if (PL.on) {
    const Mw = o.matrixWorld, oq = new THREE.Quaternion().setFromRotationMatrix(Mw);
    const fr = (M, q) => ({O: new THREE.Vector3().setFromMatrixPosition(M).applyMatrix4(Mw), q: oq.clone().multiply(q || new THREE.Quaternion().setFromRotationMatrix(M))});
    const qOf = M => new THREE.Quaternion().setFromRotationMatrix(M);
    PL.fr = {gun: fr(Ga, qOf(Hm)), rh: fr(Hr, qOf(Hm)), lh: fr(Hl, qOf(Fl)),
      re: {O: poleR.clone().applyMatrix4(Mw), q: oq.clone()}, le: {O: poleL.clone().applyMatrix4(Mw), q: oq.clone()}};
    const Pa = K.meta.parents;
    for (const k of OTS_JK) PL.fr['j' + k] = {O: T[k].clone().applyMatrix4(Mw), q: oq.clone().multiply(Q[Pa[k]])};
    PL.at = {rh: T[13].clone().applyMatrix4(Mw), lh: T[14].clone().applyMatrix4(Mw), re: T[9].clone().applyMatrix4(Mw), le: T[10].clone().applyMatrix4(Mw)};
    // the joint dots: on the joint, the wrists' in the palm (the hand dot is on the wrist)
    for (const k of OTS_JK) PL.at['j' + k] = (k === 13 || k === 14 ? new THREE.Vector3(0, 60, 0).applyQuaternion(Q[k]).add(T[k]) : T[k].clone()).applyMatrix4(Mw);
    // how far each wrist stays from its target (the arm's reach runs out)
    PL.reach = {rh: T[13].distanceTo(new THREE.Vector3().setFromMatrixPosition(Hr)), lh: T[14].distanceTo(new THREE.Vector3().setFromMatrixPosition(Hl))};
  }
  // write the pose (row-major 3x3 + t per coordinate) and draw it with the game's actor lighting (events.js actorPose)
  const m4 = new THREE.Matrix4(), R = K.rev;
  for (let k = 0; k < K.nc; k++) {
    const e = m4.makeRotationFromQuaternion(Q[k]).elements, b = k * 12;
    R[b] = e[0]; R[b + 1] = e[4]; R[b + 2] = e[8]; R[b + 3] = e[1]; R[b + 4] = e[5]; R[b + 5] = e[9];
    R[b + 6] = e[2]; R[b + 7] = e[6]; R[b + 8] = e[10]; R[b + 9] = T[k].x; R[b + 10] = T[k].y; R[b + 11] = T[k].z;
  }
  const lit = otsEnvLight(K.a);
  actorPose(K.a);
  otsShadows(K, lit);

  // --- the gun on the hand: its placement on coordinate 13
  if (g) {
    const Mg = o.matrixWorld.clone().multiply(Ga), s = new THREE.Vector3();
    Mg.decompose(g.position, g.quaternion, s);
    if (g.userData.s0 === undefined) g.userData.s0 = g.scale.x;
    g.scale.setScalar(g.userData.s0 * (pl.s || 1));
    g.visible = true; g.updateMatrixWorld(true);
    const ud = g.userData;
    if (ud.fire && ud.rearT) vrbSlide(ud, now);
    // the grip anchor against the fist: its distance from the middle of Ark's curled hand (hand frame)
    OTS.stat.gripToFist = new THREE.Vector3(...pl.p).distanceTo(OTS_FIST);
  }
  if (PL.on) otsPlaceFrame();
  OTS.ms = performance.now() - t0;
}
// Ark's shadows, as every room actor has them (user: "never remove shadows, make them complete"):
//   enhanced lighting (not the game) - fps.js envLightTick's per-actor block for evActors, which Ark is not in: the
//     Lambert material with the room probe's colour, posed normals, and envShadow's lamp shadow maps (his mask from the
//     fitted lamps, the contact blob where none reaches). It runs here, after envLightTick and after his pose.
//   the game's drop shadow - TEST.BIN 8006DF9C's quad (dropshadow.js): the player has no actor and no shadow record in
//     the game (first person), so his is the human one, size[0] (behaviour 0, the zombie: 280 x 280, CLUT row 491),
//     under his torso (anchor coordinate 1, shadow.json anchor[0]) at his floor, turned with his facing. As for the
//     actors, with enhanced lighting + lamp shadows + "blood pool spreads" the lamp shadow stands in for it, only while
//     that lamp shadow is really drawn.
function otsEnvLight(a) {
  const want = typeof ENVL !== 'undefined' && ENVL.on && typeof cur !== 'undefined' && !!cur, m = a.mesh;
  a.light = want ? 'flat' : 'game';
  a.gmix = want && ENVL.mix > 0;
  if (want && !m.geometry.attributes.gcol) m.geometry.setAttribute('gcol', new THREE.BufferAttribute(m.geometry.attributes.color.array.slice(), 3));
  if (want && !(m.material instanceof THREE.MeshLambertMaterial)) {
    const o = m.material; a.envBasic = o;
    m.material = envMixPatch(new THREE.MeshLambertMaterial({map: o.map, vertexColors: true, alphaTest: o.alphaTest, side: o.side}));
  } else if (!want && a.envBasic && m.material !== a.envBasic) { m.material.dispose(); m.material = a.envBasic; }
  return want;
}
function otsShadows(K, want) {
  const a = K.a, o = K.o;
  const wShadow = want && envOpt('envShadow');
  if (a.shadow || wShadow) envShadow(a, wShadow, wShadow ? envProbe(o.position.x, o.position.z) : [1, 1, 1]);
  if (want) {
    const m = a.mesh;
    if (envOpt('envSmooth')) envSmoothNormals(m.geometry); else m.geometry.computeVertexNormals();
    const p = envProbe(o.position.x, o.position.z), now = performance.now();
    if (!a.envCol || a.envColId !== ENVL.id) { a.envCol = p.slice(); a.envColId = ENVL.id; }
    else { const e = 1 - Math.exp(-Math.min(0.2, (now - a.envColT) / 1000) / 0.3); for (let i = 0; i < 3; i++) a.envCol[i] += (p[i] - a.envCol[i]) * e; }
    a.envColT = now;
    m.material.color.setRGB(a.envCol[0], a.envCol[1], a.envCol[2]);
  }
  // the drop shadow
  if (typeof DSH === 'undefined' || !DSH.d || !DSH.mats['491']) return;
  let S = OTS.dsh;
  if (!S) { S = OTS.dsh = new THREE.Mesh(dshGeom(), DSH.mats['491']); S.frustumCulled = false; S.renderOrder = 0; S.userData.shadow = true; S.userData.vrb = true; }
  if (S.parent !== o.parent) o.parent.add(S);
  const sz = dshSize(0), anc = (DSH.d.anchor || {})[0] || 0;
  const c = K.T[anc].clone().applyMatrix4(o.matrix);
  S.visible = DSH.on && o.visible && !!sz && !(dshSpillOn() && a.shadow && a.shadow.visible);
  if (!S.visible) return;
  S.position.set(c.x, o.position.y, c.z); S.rotation.set(0, o.rotation.y, 0); S.scale.set(sz.hx, 1, sz.hz);
  OTS.stat.dsh = [S.position.x, S.position.y, S.position.z];
}
// the middle of Ark's right fist after the curl (hand frame, measured from the curled EV_01A vertices)
const OTS_FIST = new THREE.Vector3(10, 100, 20);
// the editor's view and gizmo: orbit about the selected item (eased), the gizmo on it in its frame's axes, the markers
// on the hands and elbow poles
const OTS_ITEMS = [['gun', 'gun'], ['rh', 'right hand'], ['lh', 'left hand'], ['re', 'right elbow (bend)'], ['le', 'left elbow (bend)']]
  .concat(OTS_JK.map(k => ['j' + k, 'joint: ' + OTS_JN[k]]));
function otsPlaceFrame() {
  const PL = OTS.PL, F = PL.fr; if (!F) return;
  const f = F[PL.item] || F.gun;
  PL.orbit = PL.orbit ? PL.orbit.lerp(f.O, 0.25) : f.O.clone();
  const O = PL.orbit;
  const a = fps.g * Math.PI / 2048, fw = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)), rt = new THREE.Vector3().crossVectors(fw, OTS_Y).normalize();
  const c = PL.cam, off = fw.clone().multiplyScalar(Math.cos(c.yaw)).addScaledVector(rt, Math.sin(c.yaw)).multiplyScalar(Math.cos(c.pitch)).add(new THREE.Vector3(0, Math.sin(c.pitch), 0));
  camera.position.copy(O).addScaledVector(off, c.dist); camera.up.set(0, 1, 0); camera.lookAt(O);
  camera.fov = 40; camera.near = 5; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  PL.hq = f.q; PL.O = f.O;       // the selected item's frame and origin, for the screen-plane drag and the key nudges
  const G = PL.giz; if (!G) return;
  G.position.copy(f.O); G.quaternion.copy(f.q); G.scale.setScalar(Math.max(0.5, c.dist / 900)); G.visible = true;
  const pole = PL.item === 're' || PL.item === 'le';
  G.userData.move.visible = PL.mode === 'move' || pole; G.userData.rot.visible = PL.mode === 'rotate' && !pole;
  const M = PL.marks;
  if (M) {
    M.visible = true;
    for (const m of M.children) {
      const it = m.userData.item; if (!it) continue;
      m.position.copy(it === 're' || it === 'le' ? F[it].O : PL.at[it]);
      if (m.userData.dot) m.material.color.setHex(it === PL.item ? 0xffe040 : PL.hotMark === it ? 0xffffff : m.userData.c0);
      m.scale.setScalar(Math.max(0.5, c.dist / 900));
    }
    // the elbows: a line from the elbow to its pole
    for (const s of ['re', 'le']) { const L = M.userData[s]; if (L) { L.geometry.attributes.position.setXYZ(0, ...PL.at[s].toArray()); L.geometry.attributes.position.setXYZ(1, ...F[s].O.toArray()); L.geometry.attributes.position.needsUpdate = true; } }
  }
  const ui = PL.ui && PL.ui.querySelector('#otsPlV');
  if (ui && (!PL.vt || performance.now() - PL.vt > 150)) {
    PL.vt = performance.now();
    const deg = (q0, q1) => (2 * Math.acos(Math.min(1, Math.abs(new THREE.Quaternion(...q0).dot(new THREE.Quaternion(...q1))))) * 180 / Math.PI).toFixed(1);
    const sg = v => (v >= 0 ? '+' : '') + v.toFixed(1);
    let s;
    if (PL.item === 'gun') {
      const pl = otsPlaceGet(PL.wpn), pd = otsPlaceDefault(PL.wpn);
      s = `GUN in the right hand (EV_01A coord 13), all poses\npos ${pl.p.map(v => v.toFixed(1)).join(', ')}\n` +
        `offset from Leon ${pl.p.map((v, i) => sg(v - pd.p[i])).join(', ')}  turned ${deg(pl.q, pd.q)} deg\n` +
        `grip to fist ${(OTS.stat.gripToFist || 0).toFixed(1)}   scale x${(pl.s || 1).toFixed(2)}\n` + (OTS.gp[PL.wpn] ? 'edited' : OTS.gpD[PL.wpn] ? 'baked default' : 'default (Leon)');
    } else {
      const r = otsArmItem(PL.wpn, PL.pose, PL.item), v = r || OTS_ID, nm = OTS_ITEMS.find(x => x[0] === PL.item)[1].toUpperCase();
      s = `${nm}, pose "${PL.pose}"\n` + (PL.item[0] === 'j' ? `offset ${v.p.map(sg).join(', ')}  turned ${deg(v.q || OTS_ID.q, OTS_ID.q)} deg (parent's frame)\n` +
        (PL.item === 'j13' || PL.item === 'j14' ? '(turns the hand after its IK target)\n' : '') : pole ? `pole offset (model frame) ${v.p.map(sg).join(', ')}\n` :
        `offset ${v.p.map(sg).join(', ')}  turned ${deg(v.q || OTS_ID.q, OTS_ID.q)} deg\n(${PL.item === 'rh' ? 'Leon\'s hand on the gun' : otsArmItem(PL.wpn, PL.pose, 'lhFree') ? 'Ark\'s own hanging arm' : 'Leon\'s left hand, carried with the gun'})\n` +
        `wrist off its target ${(PL.reach[PL.item] || 0).toFixed(1)}${PL.reach[PL.item] > 2 ? ' (out of reach)' : ''}\n`) +
        (OTS.ar[PL.wpn] && OTS.ar[PL.wpn][PL.pose] && OTS.ar[PL.wpn][PL.pose][PL.item] ? 'edited' : r ? 'baked default' : 'not edited');
    }
    const sc = otsScaleGet(PL.item);
    if (sc && PL.item !== 'gun') s += `\npart scale x${sc.s.toFixed(2)}${sc.ch ? ' with children' : ''} (all poses, EV_01A coord ${otsScaleKey(PL.item)})`;
    ui.textContent = s + `\nleft hand ${OTS.stat.leftOnGun ? 'on the gun' : 'off the gun'}` + (PL.saved ? '' : '   NOT SAVED');
  }
}
{ const t0 = window.tyModTick; window.tyModTick = function () { if (t0) t0(); otsTick(); }; }
