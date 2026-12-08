// NOT THE GAME: play in a WebXR headset (Quest Browser) with tracked hands or Touch controllers (user 2026-10-13: "can
// you let me try xr hands in game"). The page has to come over HTTPS on the LAN for WebXR: serve_xr.py (port 8766).
// - The headset's eye is the game's eye: a rig (1 m = VRB_M game units) under the game camera's position, turned so the
//   look at entry is the game's facing; the head then turns the player (fps.g / fps.p follow the head). Any other turn
//   of fps.g (snap turn, the game's own facing after a door) turns the rig instead (XR.gSet).
// - View space stays in game units (xrUnits): three.js r128 puts the rig's scale into the eye cameras, so view space was
//   in metres and everything the viewer does in view-space units broke in the headset (user: "the level is glitchy"):
//   sprites 1000x their size (three's sprite shader scales by the world matrix), the ordering-table depth pull
//   (catalog_view.js: "a few units along its own eye ray") metres long, the actor depth cue black, and three's union
//   culling camera built from mixed units.
// - Hands: the WebXR generic hand models on tracked hands and on the controllers (xrhands.js); without them every
//   tracked joint is a small ball; the gun sits in the right hand at real size, placed from the Quest grip
//   takes (tools/vr/hands/xrcap/captures, 12 takes holding a BB gun: the barrel in the wrist frame and the web between
//   thumb and index at the gun's tang; grip_frame.py: the wrist joint is rigid with the knuckles, 0.0 deg wander).
//   Fire: the right index pulled (curl over its recent rest, XR.trig), or a right thumb-index pinch; left pinch walks.
// - Touch controllers: the gun on the right controller (aimed along its pointer ray), sticks and buttons as below;
//   the right stick turns smoothly (XR_TURN_DPS), down turns round.
// - Doors, cutscenes, pickups: the game's camera ahead of where the head looked when it took over (xrPre, xrGameCam).
// - The game's 2D layer (text, item menu, fades, the black around room changes) on a panel (xrHud): head-locked, but
//   standing still in the room while the game's own menu is up (item menu, file reader, map); a message in play shows
//   its text alone, without the WEAPON / BULLET / CONDITION band.
// - The viewer's menus in the headset (user 2026-10-15): the left controller's menu button = level select (when the
//   browser hands that button to the page: any left button past the xr-standard six), right stick press = level
//   select, pressed again = the cheats, again = the SAVE menu (savemenu.js), again = closed, back to the game (user
//   2026-12-01); the left stick press toggles running mode (user 2026-12-01: the left stick then runs, Shift, until
//   pressed again; in the F10 menu it still closes that menu). The menus are
//   on a panel standing where the head looked when it opened (xrMenu); either stick moves, A / X or a trigger confirms,
//   B / Y closes (the menus' own arrow / Space / Backspace keys, xrKey).
// - Aim: while firing the game's facing follows the barrel, so its crosshair (the barrel's hit) stays on its picture.
// - Ark's body (bodycam on): the arms reach the tracked wrists by IK, his fingers follow the tracked finger joints; on
//   controllers the right hand takes the gun's own grip and the left a fist (xrArms). The game's CONDITION box (its ECG)
//   is a watch on the left wrist, shown when looked at (xrWatch); WEAPON, BULLET and the viewer's stat line are not
//   shown; the HUD's spent shell flies out of the gun's ejection port instead (xrShells).
// - Each round flies as the game's own round sprite, stretched, from the muzzle to where the barrel ray meets the room
//   or an actor, and flashes there (xrTracer).
// - Screenshots: the left eye every XR_SHOT_MS and on the left grip, posted to serve_xr.py /xrshot (tools/vr/xrshots),
//   with the frame's cost by section, the game's speed and the sound's state (xrGrab info.perf / game / audio).
// - Remote switches for measuring in the headset: viewer/xrcmd.json, read every 2 s (xrCmd).
// - Fixed foveated rendering on the session's layer (xrFoveation, XR_FFR; Into the Radius ships FFR on Quest, its
//   DefaultEngine.ini OculusHMD FFRLevel=FFR_Medium; three.js's later WebXRManager defaults to the maximum, 1): the
//   lens edges are shaded at a lower rate, and the enhanced lighting's overlays are fragment work. cfg.ffr overrides.
// - Sound: the game's AudioContext is made and woken inside the Enter VR click and on every select / squeeze (xrAudioWake):
//   its own wake-up listens for pointerdown / keydown, which never come in an immersive session.
// The viewer's full-screen passes (fills, motion blur) are skipped in the headset; passes into their own render targets
// (shadow maps) run with XR off so they keep their own cameras. Ark's body is hidden in the headset for now.
const XR = {on: false, rig: null, cam: null, hands: [], ctl: [], grips: [], src: [], theta: null, gSet: null, frame: null,
  pin: {left: false, right: false}, gunS: 0.62 * 1.05, btn: null, keys: new Set(), fire: false, turn: 0, mode: '',
  camMode: false, psi0: 0, hud: null, turnX: 0, turnV: 0, qt: null, tPre: 0, aimUntil: 0, headA: 0, headP: 0, bodyA: null,
  watch: null, shells: [], shPrev: new Map(), shB: null, shTex: new Map(), tracers: [], lastShot: null,
  trig: {c: null, low: null, on: false, peak: 0, t: 0, log: []}, pads: {}, shot: {want: false, tag: '', next: 0, n: 0, grip: false},
  ft: [], tf: 0, rb: null, perf: {t: {}, n: 0, rt: 0, calls: 0, tris: 0, msg: 0, gf: null, gt: 0}, cfg: {hud: true, body: true},
  cmd: {id: null, t: 0, busy: false}, rc: {t: 0, c: 0, tb: 0, cb: 0}, el: {}, fore: {on: false, k: 0}, sh: {on: false, k: 0},
  stick: {menu: false, right: false, left: false}, nav: {}, menu: null};
const XR_SHOT_MS = 5000;
// GunSurvivor-App (personal build, user 2026-10-22: "borrow the mechanics and control"): the VR fork's measuring tools
// (screenshots posted to serve_xr.py, viewer/xrcmd.json switches) stay off; true brings them back on a serve_xr setup.
const XR_DEV = false;
// NOT THE GAME, diagnostics (user 2026-11-25: "Check my headset now. I am under the street"): every XR_DIAG_MS the left eye
// as the headset shows it, with the camera, rig and head numbers, is written to the app's data\memcards\export as
// xrdiag_NN.jpg / .json (the app server's only writable folder for the page), 20 kept in a ring. Only in a VR session.
const XR_DIAG = true, XR_DIAG_MS = 2000;
// recoil on the controller-held gun (NOT THE GAME; Into the Radius 2's recoil instance, tools/vr/ref/itr2/NOTES.txt):
// each heard round adds its weapon's kick (bodycam.js BC_KICK, radians of muzzle climb, x XR.cfg.recoil, default 1) to a
// target, clamped at XR_RC_MAX; the gun eases toward the target at XR_RC_LERP a second while the target decays at
// XR_RC_DECAY a second (a handgun round peaks near 3 degrees ~50 ms after the shot and is back by ~0.4 s). The barrel
// climbs about the grip and the gun comes back XR_RC_BACK mm per radian; the hand follows the gun (xrhands.js), the aim
// follows the barrel. Tracked hands hold the gun where the real hand is, so no recoil there.
const XR_RC_LERP = 30, XR_RC_DECAY = 10, XR_RC_MAX = 0.5, XR_RC_BACK = 60;
// a gun held in both hands kicks less: Into the Radius 1 picks its Stabilized recoil whenever the second hand grips
// (BP_FirearmItem GetRecoil; DT_WeaponInfos, tools/vr/ref/itr1/weapons_recoil.tsv). Its stabilized/unstabilized
// vertical ratios: pistols 0.1 (G17, M9, PM, TT), magnums 0.37 (MP412 0.39, Deagle 0.35), shotguns 0.26 (median of
// the seven). The factor scales the climb by how far the support hand is on (XQH left snap, the fore-end blend); the
// push back stays whole (rc.tb / rc.cb), as ITR's StabilizedRecoilLocationOffset equals its RecoilLocationOffset.
const XR_RC_STAB = {0: 0.1, 1: 0.1, 2: 0.1, 3: 0.1, 4: 0.26, 5: 0.37, 6: 0.37, 7: 0.26, 8: 0.26};
// long guns (VRB_GUNS long) aim with both hands (BONEWORKS / Into the Radius fore-end grip, NOT THE GAME): with the left
// grip squeezed (> XR_FORE_ON) and the left fist within XR_FORE_R mm of the fore-end line (through VRB_GUNS support,
// along the barrel, from XR_FORE_BACK gun units behind that point to the muzzle) the gun turns about the right fist so
// that line runs through the left fist, the right controller keeping the roll; it lets go when the squeeze drops below
// XR_FORE_OFF. Eased in and out over XR_FORE_S s. The left hand stays on its controller, which is on the fore-end.
const XR_FORE_ON = 0.5, XR_FORE_OFF = 0.3, XR_FORE_R = 90, XR_FORE_BACK = 150, XR_FORE_S = 0.08;
// the grab itself happens only at the gun's support point (user 2026-11-25: "2 points for two hands ... so that I don't
// accidentally grab the gun with two hands when my hands are pretty far apart"): the left fist within XR_FORE_PT mm of
// it (VRB_GUNS support on the fore-end line; XR_FORE_LINE pz), instead of anywhere along the barrel. Once held, the fist
// slides along the line as before. XR.cfg.forePoint = false: the old whole-line grab.
const XR_FORE_PT = 100;
// the left fist steers through a 1-euro filter, as Into the Radius steers its two-hand aim (BP_FirearmItem: the support
// hand's point goes fully through VRExpansion's FBPEuroSmoothingFilter every frame; DefaultEngine.ini VRGlobalSettings
// OneEuroMinCutoff 0.01, OneEuroCutoffSlope 300, OneEuroDeltaCutoff 10, all in cm; tools/vr/ref/itr1/NOTES.txt). Per
// axis the cutoff is 0.01 Hz at rest and 300 Hz at 1 cm/s, so it only stills a fist that is all but still: measured at
// 72 Hz, barrel jitter rms 0.0042 -> 0.0028 deg with 0.01 mm noise on the fist, unchanged at 0.1 mm and above, and at
// most 0.003 deg behind on a 0.2..20 cm/s sweep (XR_HANDLING.md). Its aim smoothing proper is the opt-in GS_Smoothing,
// not ported. Filtered in the rig's frame (tracking space), so walking and turning are not smoothed. Restarts from the
// raw point each time the grip takes the fore-end. cfg.euro false = raw.
const XR_EURO = {min: 0.01, slope: 300, dcut: 10};
// the barrel turned down about the gun's own X (x right, y up, barrel -z), pivoting on the web of the hand (user
// 2026-10-13: the pistol pointed ~5 degrees above the real one in the hand, and the shots, which follow it, went high)
const XR_PITCH = -5 * Math.PI / 180;
const XR_PQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), XR_PITCH);
// smooth turning on the right stick (user 2026-10-13: "a smooth turning, natural speed"): degrees a second at full
// deflection, proportional above the dead zone, eased in and out (XR_TURN_EASE s); stick down turns round in XR_QT_MS
const XR_TURN_DPS = 120, XR_TURN_EASE = 0.08, XR_QT_MS = 500;
// after a trigger pull the game's facing stays on the barrel this long (the shot's frame reaches the worker later)
const XR_AIM_HOLD = 400;
// the gun in the WebXR right wrist frame (x, y = back of the hand, -z toward the fingers), from the takes: the head's
// aim direction in that frame (mean of the aimed takes) and the web between the thumb's and the index's knuckles (mm)
const XR_GRIP = (() => {
  const b = new THREE.Vector3(0.38, -0.07, -0.92).normalize(), y = new THREE.Vector3(0, 1, 0);
  const xg = y.clone().addScaledVector(b, -y.dot(b)).normalize(), zg = b.clone().negate(), yg = new THREE.Vector3().crossVectors(zg, xg);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xg, yg, zg)).multiply(XR_PQ);
  return {q, web: new THREE.Vector3(-32.5, -22, -78), tang: [0, 64, 8]};
})();
// on a controller: the grip's middle (ITEM_00, gun frame, unscaled) on the grip space's origin (the fist's centre)
const XR_FIST = new THREE.Vector3(0, -7.5, -10);
// Every gun sits in the hand with its trigger where ITEM_00's is (xrhands.js XQH_TRIG): the models' grip anchors are
// where Ark's third-person hold puts his hand, and with the one tang above the other guns' triggers lay 15-25 mm
// beyond the reach of the index (2026-10-13, measured with xrhands.js xqhIdxSolve). The gun-local shift of gun id's
// trigger from ITEM_00's, added to XR_GRIP.tang and XR_FIST (0 for ITEM_00 and for a weapon without a trigger entry).
function xrGunShift(id) {
  const T = typeof XQH_TRIG !== 'undefined' ? XQH_TRIG : null, a = T && T[id], b = T && T[0];
  return a && b ? new THREE.Vector3(0, a[0] - b[0], b[1] - a[1]) : new THREE.Vector3();
}
function xrTang(id) { return new THREE.Vector3(...XR_GRIP.tang).add(xrGunShift(id)); }

// Controllers laid down = Ark idle (user 2026-12-03: "when I put my controllers [down], Ark stands in idle pose, doing
// nothing, not moving, not shooting, not anything"). XR.idle: presenting and no Touch controller among the input sources
// (the Quest then tracks the bare hands). While idle the game gets no input and the tracked hands drive nothing: no
// joints (xrJoint), no hand models / arm reach (xrhands.js xqhTracked), no gun pose from the wrist.
function xrIdleNow() {
  const s = XR.on && renderer.xr.getSession && renderer.xr.getSession();
  if (!s) return false;
  for (const x of s.inputSources) if (!x.hand && x.gamepad) return false;
  return true;
}
function xrJoint(side, name) {
  if (XR.idle) return null;
  const h = XR.hands.find(h => h.userData.side === side);
  const j = h && h.visible && h.joints && h.joints[name];
  return j && j.visible ? j : null;
}
function xrCtl(side, grip) {
  const i = XR.src.findIndex(s => s && s.handedness === side && !s.hand);
  const o = i < 0 ? null : (grip ? XR.grips : XR.ctl)[i];
  return o && o.visible ? o : null;
}

// view space in game units: each eye's world matrix without the rig's scale, its projection taking game units
// (P x S(1/VRB_M): the same clip coordinates, so the same picture and depth), and three's union camera (frustum
// culling) rebuilt the way setProjectionFromUnion does, in game units. Idempotent: getCamera runs once per render call.
// The eyes from this frame's viewer pose, on the rig (user 2026-11-25: "I'm under the floor", "I also cannot look around.
// Damn camera is stuck in one position"). Measured on the headset (xrdiag occ): the eye that drew stood at the rig's
// origin [51,303,3582] with the head at [230,1600,3762], i.e. three's eye cameras without the head's pose, so the view sat
// on the floor, did not follow the head, and the HUD's black (placed from the head) was out of it (the church at the
// start). Each eye's matrix is taken here from the frame's own views and put on the rig, whatever three left in it;
// XR.eyeFix counts the frames where three's differed (position over 1 mm or any turn), for the diagnostics.
const XR_EM = new THREE.Matrix4();
function xrEyes(cv) {
  const ref = renderer.xr.getReferenceSpace(), vp = XR.frame && ref ? XR.frame.getViewerPose(ref) : null;
  if (!vp || !XR.rig || !cv.cameras || cv.cameras.length !== vp.views.length) { XR.eyeMiss = (XR.eyeMiss || 0) + 1; return; }
  XR.rig.updateMatrixWorld(true);
  for (let i = 0; i < vp.views.length; i++) {
    const c = cv.cameras[i], was = c.matrix.elements, m = vp.views[i].transform.matrix;
    let d = 0; for (let k = 0; k < 16; k++) d = Math.max(d, Math.abs(was[k] - m[k]));
    if (d > 1e-3) { XR.eyeFix = (XR.eyeFix || 0) + 1; XR.eyeD = +d.toFixed(3); }
    c.matrix.fromArray(m);
    XR_EM.copy(c.matrixWorld);
    c.matrixWorld.multiplyMatrices(XR.rig.matrixWorld, c.matrix); c.matrixWorldInverse.copy(c.matrixWorld).invert();
    let w = 0; for (let k = 0; k < 16; k++) w = Math.max(w, Math.abs(XR_EM.elements[k] - c.matrixWorld.elements[k]));
    if (w > 1) { XR.eyeFixW = (XR.eyeFixW || 0) + 1; XR.eyeDW = +w.toFixed(1); }
  }
}
const XR_S = new THREE.Matrix4();
function xrUnits(cv) {
  XR_S.makeScale(1 / VRB_M, 1 / VRB_M, 1 / VRB_M);
  const one = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const cams = cv.cameras;
  for (const c of cams) {
    if (!c.userData.pOut || !c.projectionMatrix.equals(c.userData.pOut)) {         // this frame's projection, as given
      c.userData.pRaw = (c.userData.pRaw || new THREE.Matrix4()).copy(c.projectionMatrix);
      c.projectionMatrix.multiply(XR_S); c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
      c.userData.pOut = (c.userData.pOut || new THREE.Matrix4()).copy(c.projectionMatrix);
    }
    c.matrixWorld.decompose(p, q, s); c.matrixWorld.compose(p, q, one); c.matrixWorldInverse.copy(c.matrixWorld).invert();
  }
  if (!cams.length) return;
  const L = cams[0], R = cams[1] || cams[0], pl = L.userData.pRaw.elements, pr = R.userData.pRaw.elements;
  const near = pl[14] / (pl[10] - 1) * VRB_M, far = pl[14] / (pl[10] + 1) * VRB_M;
  const top = (pl[9] + 1) / pl[5], bot = (pl[9] - 1) / pl[5], lf = (pl[8] - 1) / pl[0], rf = (pr[8] + 1) / pr[0];
  const ipd = p.setFromMatrixPosition(L.matrixWorld).distanceTo(s.setFromMatrixPosition(R.matrixWorld));
  const zo = ipd / (-lf + rf), xo = zo * -lf;
  L.matrixWorld.decompose(cv.position, cv.quaternion, cv.scale);
  cv.translateX(xo); cv.translateZ(zo);
  cv.matrixWorld.compose(cv.position, cv.quaternion, cv.scale); cv.matrixWorldInverse.copy(cv.matrixWorld).invert();
  const n2 = near + zo, f2 = far + zo;
  cv.projectionMatrix.makePerspective(near * lf, near * rf, top * f2 / far * n2, bot * f2 / far * n2, n2, f2);
  cv.projectionMatrixInverse.copy(cv.projectionMatrix).invert();
}

// the right index's bend (degrees: knuckle + middle + end joints), null when not tracked
function xrCurl(side) {
  const n = ['metacarpal', 'phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'].map(k => xrJoint(side, 'index-finger-' + k));
  if (n.some(j => !j)) return null;
  const p = n.map(j => j.position);
  let a = 0;
  for (let i = 1; i < 4; i++) a += p[i].clone().sub(p[i - 1]).angleTo(p[i + 1].clone().sub(p[i]));
  return a * 180 / Math.PI;
}
// The trigger finger: a pull is the bend rising XR_TRIG_ON degrees over its recent rest (which follows the finger up
// slowly while it is not pulling, so a finger resting on the trigger or along the frame is the rest either way); the
// pull ends when the bend falls back XR_TRIG_OFF from its peak. Thresholds are a first guess: the samples go out with
// each screenshot (XR.trig.log) to be tuned on.
const XR_TRIG_ON = 18, XR_TRIG_OFF = 10;
function xrTrigger(now) {
  const T = XR.trig, c = xrCurl('right'), dt = Math.min(0.1, Math.max(0, (now - (T.t || now)) / 1000)); T.t = now;
  if (c === null) { T.c = T.low = null; T.on = false; return false; }
  T.c = T.c === null ? c : T.c + (c - T.c) * 0.5;
  if (T.low === null) T.low = T.c;
  if (!T.on) {
    T.low = T.c < T.low ? T.c : T.low + (T.c - T.low) * (1 - Math.exp(-dt / 0.6));
    if (T.c > T.low + XR_TRIG_ON) { T.on = true; T.peak = T.c; }
  } else {
    T.peak = Math.max(T.peak, T.c);
    if (T.c < T.peak - XR_TRIG_OFF) { T.on = false; T.low = T.c; }
  }
  T.log.push([Math.round(now), +T.c.toFixed(1), +T.low.toFixed(1), T.on ? 1 : 0]); if (T.log.length > 200) T.log.shift();
  return T.on;
}

// before the body and the gun are posed (tyModTick chain, ahead of bodycam.js bcTick)
// Each gun at its real size in the headset (NOT THE GAME; user 2026-11-25: "the weapons now ... are of incorrect scale.
// The first gun feels okay, but the next ones are different ... find the real dimensions ... and scale them
// respectively ... for the VR mode only"). The game's item models (ITEM_00..08) are not to one scale with each other;
// a scene unit is 1 mm in the headset (the rig is x1000, VRB_M), so the gun is drawn at real overall length / the
// model's length along the barrel (x extent of re-tyrant models/ITEM_xx.json). Real guns per the user's list:
// XR_GUN_REAL_SRC. XR.cfg.gunReal = false: every gun at the old single XR_GUN_S0 (the A/B).
const XR_GUN_S0 = 0.62 * 1.05;
const XR_GUN_LEN = {0: 304, 1: 408, 2: 380, 3: 474, 4: 960, 5: 252, 6: 296, 7: 1486, 8: 740};   // model x extent
// item id -> [real overall length mm, 'gun, configuration, source'] (2026-11-25 web sweep, 9 lookups + a cross-check)
const XR_GUN_REAL_SRC = {
  0: [202, 'Glock 17 2nd gen: 202-204 (Glock overall; 186 is the slide alone)'],
  1: [206, 'CZ 75 Pre-B: 206.3 (Wikipedia, CZ-USA, Gunblast)'],
  2: [180, 'Beretta 8000 Cougar F: 180 (Wikipedia; 7 in US sheets)'],
  3: [230, 'Nambu Type 14: 230 (Wikipedia, Te Papa specimen)'],
  4: [820, 'Franchi SPAS-12, stock folded: 820-825 (Wikipedia, Firearms News; 1041 stock out)'],
  5: [241, 'S&W Model 19 4 in: 241 (235-246 across listings)'],
  6: [292, 'S&W Model 19 6 in: 292 (11.5 in, guns.com)'],
  7: [1524, 'M20A1 Super Bazooka assembled: 1524 (60 in, FM 23-32)'],
  8: [737, 'M79: 737 (29 in)']};
function xrGunScale(id) {
  const r = XR.cfg.gunReal !== false && XR_GUN_REAL_SRC[id];
  return r ? r[0] / XR_GUN_LEN[id] : XR_GUN_S0;
}
// Crouching and sitting (NOT THE GAME; user 2026-12-01: "add crouching ability for VR so that I can crouch or sit in real
// life and my vr body would do the same"). Before, the head was put on the game's eye at any real height, so a crouch
// changed nothing. Now the neck's height above the floor (the eye less the head's own tilt: XR_NECK_UP / XR_NECK_FWD
// metres in the head frame, so looking down is not a crouch) is compared with the highest it has been this session (the
// standing height, XR.standH, reset at entry): the view goes down by the difference (metres, 1:1), and Ark's body by it
// less XR_CROUCH_DZ (the standing noise), up to XR_CROUCH_MAX, through vrbody.js vrbCrouch (knees bend by leg IK, the
// hips go back, the torso leans over the feet). The game is not told (its eye and hit boxes stay standing).
// XR.cfg.crouch = false: off.
const XR_NECK_UP = 0.10, XR_NECK_FWD = 0.08, XR_CROUCH_DZ = 0.02, XR_CROUCH_MAX = 1.0;
function xrCrouch(hp, hq) {
  if (XR.cfg.crouch === false) { XR.crouch = 0; return 0; }
  const U = new THREE.Vector3(0, 1, 0).applyQuaternion(hq), F = new THREE.Vector3(0, 0, -1).applyQuaternion(hq);
  const neck = hp.y - U.y * XR_NECK_UP - F.y * XR_NECK_FWD;
  if (XR.standH == null || neck > XR.standH) XR.standH = neck;
  XR.crouch = Math.min(XR_CROUCH_MAX, Math.max(0, XR.standH - neck));
  return XR.crouch;
}
const XR_LEAN_MAX = 0.35;   // metres
function xrLeanAnchor(hp, now) {
  if (XR.cfg.lean === false || !XR.leanA || now - (XR.leanT || 0) > 1000) XR.leanA = hp.clone();   // entry / long gap: on the head
  XR.leanT = now;
  const a = XR.leanA, dx = hp.x - a.x, dz = hp.z - a.z, d = Math.hypot(dx, dz);
  if (d > XR_LEAN_MAX) { const k = 1 - XR_LEAN_MAX / d; a.x += dx * k; a.z += dz * k; }
  a.y = hp.y;
  return a;
}
function xrPre() {
  if (XR.on && typeof VRB !== 'undefined' && VRB.gun) XR.gunS = xrGunScale(VRB.gun.userData.id);
  if (!XR.on || !renderer.xr.isPresenting) { if (!XR_LD.on) xrLogDepth(true); }   // the desktop's far needs log depth
  else if (XR_LD.bits === null) {                                 // the XR framebuffer's depth bits, once per session
    const rt0 = renderer.getRenderTarget(); renderer.setRenderTarget(null);
    XR_LD.bits = renderer.getContext().getParameter(renderer.getContext().DEPTH_BITS); renderer.setRenderTarget(rt0);
    xrLogDepth(xrLdWant());
  }
  if (!XR.on || !renderer.xr.isPresenting) return;
  const ref = renderer.xr.getReferenceSpace(), vp = XR.frame && ref ? XR.frame.getViewerPose(ref) : null;
  if (!vp) return;
  const now = performance.now();
  const hp = new THREE.Vector3(), hq = new THREE.Quaternion();
  new THREE.Matrix4().fromArray(vp.transform.matrix).decompose(hp, hq, new THREE.Vector3());
  const hf = new THREE.Vector3(0, 0, -1).applyQuaternion(hq), psi = Math.atan2(-hf.x, -hf.z);
  const dt = Math.min(0.1, Math.max(0, (now - (XR.tPre || now)) / 1000)); XR.tPre = now;
  xrInput(now);
  // The game's own camera (doors, cutscenes, pickups: fps.js navTick chose it this frame). Its heading goes where the head
  // looked when it took over and turns with it (the game's pans and cuts); the head sits on its eye. Without this the
  // door scene stayed on the play facing: the door off to one side, a staircase walked down backwards (user 2026-10-13).
  // The head still looks round, the player's facing is left to the game. Back in play, the look at that moment is the
  // player's facing again (theta = null, as on entry).
  const own = xrGameCam(), R = XR.rig;
  let yaw;
  if (own) {
    if (!XR.camMode) { XR.camMode = true; XR.psi0 = psi; XR.qt = null; XR.turnV = 0; }
    const cf = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    if (Math.hypot(cf.x, cf.z) < 0.2) cf.set(0, 1, 0).applyQuaternion(camera.quaternion);   // straight down: the picture's top is ahead
    yaw = Math.atan2(-cf.x, -cf.z) - XR.psi0;
  } else {
    if (XR.camMode) { XR.camMode = false; XR.theta = null; }
    // the turn that puts the headset's look at entry on the game's facing (-sin a, 0, cos a): a = pi - psi - theta
    if (XR.theta === null) { XR.theta = Math.PI - fps.g * Math.PI / 2048 - psi; XR.gSet = null; }
    // fps.g turned by anything but the head or the barrel since the last frame (the game's facing after a door): the rig turns
    if (XR.gSet !== null && fps.g !== XR.gSet) XR.theta -= ((((fps.g - XR.gSet) % 4096) + 6144) % 4096 - 2048) * Math.PI / 2048;
    // the right stick: smooth turn (right = clockwise from above = theta down), or the eased half turn
    XR.turnV += (XR.turnX * XR_TURN_DPS * Math.PI / 180 - XR.turnV) * (1 - Math.exp(-dt / XR_TURN_EASE));
    XR.theta -= XR.turnV * dt;
    if (XR.qt) {
      const k = Math.min(1, (now - XR.qt.t0) / XR_QT_MS), e = k * k * (3 - 2 * k);
      XR.theta -= (e - XR.qt.done) * Math.PI; XR.qt.done = e;
      if (k >= 1) XR.qt = null;
    }
    yaw = XR.theta;
  }
  R.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw); R.scale.setScalar(VRB_M);
  // the head on the game's eye (the game camera, set by fps.js this frame) ... at its lean anchor, not the head itself
  // (NOT THE GAME, user 2026-12-03: "leaning automatically centers my camera back. Can I have proper leaning"): the
  // head moves freely up to XR_LEAN_MAX m across the floor from the anchor, which is dragged along only past that (a
  // real step). Height is the head's own (xrCrouch). The game is not told: its eye, hit boxes and Ark's body stay on
  // the anchor. XR.cfg.lean = false pins the head on the eye again.
  const la = xrLeanAnchor(hp, now);
  R.position.copy(camera.position).sub(la.clone().multiplyScalar(VRB_M).applyQuaternion(R.quaternion));
  XR.leanV = new THREE.Vector3(hp.x - la.x, 0, hp.z - la.z).multiplyScalar(VRB_M).applyQuaternion(R.quaternion);   // world, for the body (xrBodySrc)
  if (!XR.cfg.seated && XR.fit && !XR.fit.cal && hp.y > (XR.fit.eye || 0) + 0.005 && hp.y < 2.3) { XR.fit.eye = +hp.y.toFixed(3); XR.fitDirty = true; }   // a calibrated body (xrcal.js) keeps its measure
  xrFitSave(now);
  // Height (NOT THE GAME, user 2026-12-03: "the game doesn't automatically adjust to my height, so I'm always half
  // squatted"): in play the headset's floor is the game's floor (the eye FPS_EYE under the game camera), so the view
  // is at the player's own eye height (1.70 m measured vs the game's 1.60) and a real crouch / sit lowers it 1:1 by
  // itself. xrCrouch still gives Ark's body its crouch (xrBodySrc). The game's own cameras (doors, cutscenes) keep the
  // head on their eye, less the crouch, as before. XR.cfg.realHeight = false: the old eye placement everywhere.
  const crouchM = xrCrouch(hp, hq);
  // seated (F10 > Game > VR: seated, user 2026-12-04 "also add seated / standing mode"): the head as it sits is put on
  // Ark's standing eye (the old placement), leaning down from there still crouches
  if (own || XR.cfg.seated || XR.cfg.realHeight === false || typeof FPS_EYE === 'undefined') R.position.y -= crouchM * VRB_M;
  else R.position.y = camera.position.y - FPS_EYE;
  R.position.y += (+XR.cfg.heightCm || 0) * VRB_M / 100;   // F10 > Game > VR: height (user 2026-12-04 "add height slider")
  if (typeof xrClimbTick === 'function') R.position.y += xrClimbTick(R, dt);   // NOT THE GAME: ladder climbing (xrclimb.js)
  R.updateMatrixWorld(true);
  // In play the player faces where the head looks; while firing, where the barrel points. The game shoots through its
  // crosshair (bodycam.js: the barrel's hit projected into the game's camera, which is the player's facing), and the
  // crosshair stops at the edge of the game's 61 x 47 degree picture: a gun aimed further from the head's look than that
  // (natural with a tracked hand) put the shot at the picture's edge or centre, a miss (user 2026-10-13: "I miss a lot
  // of shots"). The view is the head's either way; only the game's facing and camera follow the barrel.
  if (!own) {
    if (XR.fire) XR.aimUntil = now + XR_AIM_HOLD;
    const gp = now < XR.aimUntil ? xrGunPose() : null;
    const f = gp ? new THREE.Vector3(0, 0, -1).applyQuaternion(gp.gq) : hf.clone().applyQuaternion(R.quaternion), a = Math.atan2(-f.x, f.z);
    fps.g = XR.gSet = ((Math.round(a * 2048 / Math.PI) % 4096) + 4096) % 4096;
    fps.p = Math.max(FPS_PMIN, Math.min(FPS_PMAX, Math.asin(Math.max(-1, Math.min(1, f.y)))));
  }
  // the head's facing for the body: the torso follows it, never more than XR_BODY_LAG behind, catching up in ~0.5 s.
  // As Into the Radius turns its body (BP GetCalculatedBodyRotation, tools/vr/ref/itr1/NOTES.txt): the pull is toward
  // lerp(body forward, head forward, t), t = clamp((head up . Y - 0.5) / 0.5), so looking down past 60 degrees the body
  // keeps its yaw (the look's heading is unstable there: shaking the head +-5 degrees at 85 down swung the body 36), and
  // the body turns with the rig (stick turns, the game's camera) as ITR's turns with its VR root (it lagged 39 behind a
  // stick turn). XR_HANDLING.md.
  const hw = hf.clone().applyQuaternion(R.quaternion), hu = new THREE.Vector3(0, 1, 0).applyQuaternion(hq).applyQuaternion(R.quaternion);
  XR.headA = Math.atan2(-hw.x, hw.z); XR.headP = Math.asin(Math.max(-1, Math.min(1, hw.y)));
  XR.headF = hw.clone().normalize(); XR.headU = hu.clone().normalize();
  XR.headQw = R.quaternion.clone().multiply(hq);   // the headset's world turn (vrbody.js head bone)
  if (XR.bodyA === null) XR.bodyA = XR.headA;
  else if (XR.rigA != null) XR.bodyA -= yaw - XR.rigA;          // a rig turn by y turns every facing by -y
  XR.rigA = yaw;
  // ITR's excess: more than XR_BODY_EX from the head's heading the body is dragged along whatever the pitch (turning in
  // place while looking down), except looking within 10 degrees of straight down, where the heading is noise
  if (Math.hypot(hw.x, hw.z) > 0.17) {
    let dh = XR.headA - XR.bodyA; dh -= Math.round(dh / (2 * Math.PI)) * 2 * Math.PI;
    if (Math.abs(dh) > XR_BODY_EX) XR.bodyA += dh - Math.sign(dh) * XR_BODY_EX;
  }
  const tb = Math.max(0, Math.min(1, (hu.y - 0.5) / 0.5));
  const bw = new THREE.Vector3(-Math.sin(XR.bodyA), 0, Math.cos(XR.bodyA)).multiplyScalar(1 - tb).addScaledVector(hw, tb);
  let db = Math.hypot(bw.x, bw.z) > 1e-6 ? Math.atan2(-bw.x, bw.z) - XR.bodyA : 0; db -= Math.round(db / (2 * Math.PI)) * 2 * Math.PI;
  if (Math.abs(db) > XR_BODY_LAG) { XR.bodyA += db - Math.sign(db) * XR_BODY_LAG; db = Math.sign(db) * XR_BODY_LAG; }
  XR.bodyA += db * (1 - Math.exp(-dt / 0.5));
  xrHud(hp, hq, now);
  xrMenu(hp, hq, now);
  // the joints as balls (made as the joints appear); hidden while Ark's hands or the hand models (xrhands.js) are drawn on them
  const body = xrBodyOn();
  for (const h of XR.hands) for (const j of Object.values(h.joints || {})) {
    if (!j.userData.ball) {
      const m = new THREE.Mesh(XR.ballG, XR.ballM); m.renderOrder = 3; m.frustumCulled = false; m.userData.vrb = true;
      j.add(m); j.userData.ball = m;
    }
    j.userData.ball.scale.setScalar(j.jointRadius || 0.008);
    j.userData.ball.visible = !body && !(typeof xqhOn === 'function' && xqhOn());
  }
  if ((XR_DEV || XR_DIAG) && now >= XR.shot.next) { XR.shot.want = true; XR.shot.tag = 'auto'; XR.shot.next = now + (XR_DEV ? XR_SHOT_MS : XR_DIAG_MS); }
  XR.dg = {hp: hp.toArray().map(v => +v.toFixed(3)), own: !!own, yaw: +yaw.toFixed(3)};
}

// fps.js navTick's choice of camera this frame: the door scene or the game's own camera instead of the player's eye
function xrGameCam() {
  if (!fps.on || typeof GVM === 'undefined') return false;
  if (GVM.door && GVM.doorReady) return true;
  const C = GVM.B && GVM.B.cam;
  return !!(C && C.own && C.ws && !C.ws.every(v => !v));
}

// The game's 2D layer in the headset. The page draws it as canvases over the view (#fpsHud: the game's software picture
// fpsFxU / fpsFx with its text, item menu and map, the spent shells, gvmMsg's text) and the HUD's own background (black
// in menus, loads and the frames around a room change; the game's fade over the door scene). A page overlay never
// reaches a headset (user 2026-10-13: "I don't see any text messages when I pick up items or use the keys"; "right
// after a door transition I can see the residual image of the previous location": the old room, which the black hides
// on the page). The canvases go into one texture on a panel held XR_HUD_D in front of the eyes at the size of the
// game's picture (H 270: 61 x 47 degrees); the background goes on a larger plane behind it that fills the view.
const XR_HUD_D = 1.0;
// the PC mirror (xrMirror) is the headset's picture, HUD panel included; the page's own 2D layers over it showed every
// message and HUD box a second time, large (user 2026-12-06 "pc mirror and vr double text"). While presenting they are
// made transparent (opacity only: xrHud and the watch still read their pixels, visibility and display).
function xrMirrorLayers(on) {
  const de = document.documentElement;
  if (!document.getElementById('xrPresCss')) { const st = document.createElement('style'); st.id = 'xrPresCss';
    st.textContent = 'html.xrPres #fpsHud > *, html.xrPres #fpsMsg, html.xrPres #fpsDoc, html.xrPres #fpsMenu, html.xrPres #fpsMapT { opacity: 0 !important; } html.xrPres #fpsHud { background: transparent !important; }';   // the hud's own full-screen box (black over the title, the typewriter intro) covered the mirror on the PC; the mirror's fade plane carries that colour (user 2026-12-07)
    document.head.appendChild(st); }
  if (de.classList.contains('xrPres') !== on) de.classList.toggle('xrPres', on);
}
function xrHud(hp, hq, now) {
  xrMirrorLayers(true);
  let H = XR.hud;
  if (!H) {
    const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
    const tex = new THREE.CanvasTexture(cv); tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;
    const w = 2 * XR_HUD_D * 160 / 270;
    const mk = (geo, mat, ro) => { const m = new THREE.Mesh(geo, mat); m.renderOrder = ro; m.frustumCulled = false; m.userData.vrb = true; XR.rig.add(m); return m; };
    H = XR.hud = {cv, g: cv.getContext('2d'), tex, src: null, stat: null, bg: null, t: 0,
      fade: mk(new THREE.PlaneGeometry(6, 6), new THREE.MeshBasicMaterial({color: 0, transparent: true, opacity: 0, depthTest: false, depthWrite: false}), 998),
      panel: mk(new THREE.PlaneGeometry(w, w * 0.75), new THREE.MeshBasicMaterial({map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false}), 999)};
  }
  // In the rig (metres) from this frame's head pose: head-locked, except while the game's own menu is up (item menu, file
  // reader, map: the frame's menu flag), when it stays where it opened, XR_HUD_D ahead of the look at that moment (user
  // 2026-10-14: "inventory to be stationary and not move with my head"). The black behind it stays head-locked, so the
  // room never shows round its edges. The stick turns are off meanwhile (xrInput), as they would carry it round.
  const fw = new THREE.Vector3(0, 0, -1).applyQuaternion(hq);
  const src = typeof GVM !== 'undefined' ? GVM.P || GVM.B : null;
  // The title's main menu and the app's start card stay put too (user 2026-11-25: "The main menu has to stay in place in
  // VR, so that I look at it like I look on a screen"): B.title (1/2 while the title runs), #appStart shown.
  const stUp = (() => { const e = document.getElementById('appStart'); return !!(e && e.isConnected && e.style.display !== 'none'); })();
  // The lock is taken anew whenever its reason changes (start card -> title -> item menu), and never from an untracked
  // head (y under 0.3 m: the session's first frames give 0,0,0, which pinned the title menu on the floor, a black view).
  // Looked more than XR_HUD_FAR away from it for XR_HUD_FAR_MS (put the headset down, turned round), it comes back ahead.
  const why = fps.on && src && src.menu ? 'menu' : fps.on && src && src.title ? 'title' : stUp && !fps.on ? 'start' : null;
  if (H.lock && (H.lock.why !== why || xrHudFar(H, hp, hq, now))) H.lock = null;
  if (why && hp.y > 0.3) {
    // the title and start card stand level at eye height on the head's heading, as a screen would (user 2026-11-25: the
    // lock taken while looking down put the Capcom logo at the bottom of the view); the item menu keeps the look's pitch
    if (!H.lock) { H.lock = xrLockPose(hp, why === 'menu' ? hq : xrLevelQ(hq), XR_HUD_D); H.lock.why = why; }
    H.panel.position.copy(H.lock.p); H.panel.quaternion.copy(H.lock.q);
  } else { H.lock = null; H.panel.position.copy(hp).addScaledVector(fw, XR_HUD_D); H.panel.quaternion.copy(hq); }
  H.fade.position.copy(hp).addScaledVector(fw, XR_HUD_D * 0.3); H.fade.quaternion.copy(hq);
  H.panel.updateMatrixWorld(true); H.fade.updateMatrixWorld(true);
  const hud = document.getElementById('fpsHud'), bg = (hud && hud.style.background) || '';
  // The page's backdrop in its own colour (user 2026-11-25: "there is a mismatch between what I can see on my regular
  // monitor and what I see in VR"): fps.js paints #fpsHud with the game's full-screen boxes too (the white flash after
  // START GAME, rgb(255,255,255) fading), and only black was read here, so the room behind (the headphones cards' canal)
  // showed through it in the headset while the PC was white.
  const fc = fps.on ? xrCssCol(bg) : null, cov = document.getElementById('appCover');
  const covOn = !!(cov && getComputedStyle(cov).display !== 'none');
  const st = document.getElementById('appStart'), stOn = !!(st && st.isConnected && st.style.display !== 'none');
  const mov = !!(typeof GVM !== 'undefined' && GVM.movie && GVM.movie.isConnected);
  H.fade.material.opacity = fc ? fc.a : 0;
  if (fc && !covOn && !mov) H.fade.material.color.setStyle(`rgb(${fc.r | 0},${fc.g | 0},${fc.b | 0})`); else H.fade.material.color.setRGB(0, 0, 0);
  // the app with no game on screen (its start screen, the start before the worker's first frame): the PC shows black
  // there, never the viewer's own scene
  if (window.GS_APP && !fps.on) H.fade.material.opacity = 1;
  // the app's start cover (app.js cover(): black over the page until the game has drawn a frame) in the headset too: a
  // page overlay never reaches it, so the viewer's own start-up scene showed from its free camera, under or inside the
  // room (user 2026-11-25: "A lot of times the VR mode loads me under the room instead of the spawn point")
  if (covOn) H.fade.material.opacity = 1;
  if (xrMenuOpen()) H.fade.material.opacity = Math.max(H.fade.material.opacity, XR_MENU_DIM);   // the viewer's menus: the room dimmed
  H.fade.visible = H.fade.material.opacity > 0.002;
  const hudOn = (fps.on || mov || stOn) && XR.cfg.hud !== false && !xrMenuOpen();
  H.panel.visible = hudOn && !H.empty;
  if (!hudOn) return;
  if (window.qvMovie && qvMovie(H, now)) return;   // movies / Capcom still / loading lines on the panel (xrmovie.js, from Quest v6)
  // the start screen (app.js #appStart) as its text on the panel; under the start cover nothing (the page is black there,
  // and the panel still held the last game's picture: the headphones card flashed up after START)
  if (stOn && !fps.on) { xrStartCard(H, st, now); return; }
  if (covOn || !fps.on) { H.panel.visible = false; H.empty = true; H.src = null; return; }
  // Redrawn with each game frame on screen (the 2D layer changes per game frame) or the background. Not drawn in the
  // headset (user 2026-10-13): the viewer's stat line ("HP, ammo, Esc releases the mouse"), the game's WEAPON and BULLET
  // boxes, and the spent shell the 2D layer throws off the BULLET box (xrShells throws it from the gun). The CONDITION box
  // goes to the wrist (xrWatch). The band they sit in (game y 182..228, measured: the 2D picture's only pixels in play) is
  // cut only in play with no text up; menus, messages, maps and the title keep their whole picture.
  if (src === H.src && bg === H.bg && now - H.t < 100) return;
  H.src = src; H.bg = bg; H.t = now;
  // (VR fork, speed only, tools/vr/XR_PERF.md item 13) With the band up the panel is empty: the band is the 2D picture's
  // only content in play, shells in flight included (measured: 157 frames, 12 shots, 0 pixel rows outside it in the
  // picture or the one under the shells; the message canvas is clear without text). So the panel is not drawn (a blended
  // quad over most of each eye) and not composited or uploaded (640 x 480 per game frame); the watch copies the
  // CONDITION box straight from the page's canvases (0 differing bytes against the composite's crop, 145 frames).
  if (xrHudBand(src)) { xrWatchDraw(null); H.empty = true; H.panel.visible = false; return; }
  // A message in play (examine text, pickups, used keys, subtitles: the frame's text / sub) shows its text alone (user
  // 2026-10-14: "interaction messages excluding hud"): in play the game's picture holds nothing but the band (above), and
  // the text is the page's own canvas (gvmmsg.js fpsMsg), so the panel takes that canvas only; the watch stays live.
  // The panel is drawn over everything (depthTest off, after the room), so a wall nearer than the panel never hides it.
  const msgOnly = xrHudPlay(src);
  if (msgOnly) xrWatchDraw(null);
  H.empty = false; H.panel.visible = true;
  const g = H.g; g.clearRect(0, 0, 640, 480); g.imageSmoothingEnabled = false;
  // the title's background (titlepar.js: its own WebGL canvas under the picture, the same 4:3 rect; redrawn here, as a
  // WebGL canvas without preserveDrawingBuffer reads back empty once the page has composited it)
  const tpc = document.getElementById('titleParCv');
  if (!msgOnly && tpc && tpc.style.display !== 'none' && typeof TP !== 'undefined' && TP.r && TP.scene) {
    try { TP.r.render(TP.scene, TP.cam); g.drawImage(tpc, 0, 0, 640, 480); } catch (e) {}
  }
  for (const id of msgOnly ? ['fpsMsg'] : XR_HUD_SRC) {
    const c = document.getElementById(id);
    if (c && c.style.visibility !== 'hidden' && c.style.display !== 'none' && c.width) g.drawImage(c, 0, 0, 640, 480);
  }
  H.tex.needsUpdate = true;
}
// NOT THE GAME: a CSS colour (#fpsHud's background) as {r, g, b, a}; null for none
function xrCssCol(s) {
  if (!s) return null;
  if (/^(#000|black)/.test(s)) return {r: 0, g: 0, b: 0, a: 1};
  const m = /rgba?\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(s);
  return m ? {r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4]} : null;
}
// NOT THE GAME: the app's start screen on the panel (its title in red, its lines in grey), redrawn when its text changes
function xrStartCard(H, st, now) {
  H.panel.visible = true; H.empty = false;
  const key = st.innerText;
  if (H.src === st && H.stKey === key) return;
  H.src = st; H.stKey = key;
  const g = H.g; g.fillStyle = '#000'; g.fillRect(0, 0, 640, 480); g.textAlign = 'center'; g.textBaseline = 'middle';
  const lines = key.split(String.fromCharCode(10)).map(t => t.trim()).filter(Boolean);
  let y = 240 - lines.length * 14;
  lines.forEach((t, i) => {
    g.fillStyle = i === 0 ? '#c22' : '#ddd'; g.font = (i === 0 ? 'bold 34px' : '18px') + ' system-ui, sans-serif';
    g.fillText(t, 320, y, 620); y += i === 0 ? 44 : 28;
  });
  H.tex.needsUpdate = true;
}
// the page's 2D layer, bottom to top: the game's picture (320 x 240), the messages, then the HD text the page draws at
// the display's resolution over the same 4:3 rect (gvmmsg.js fpsDoc reader, gvmmenu.js fpsMenu item menu, fpsMapT map).
// The last three were missing (user 2026-11-25: "Japanese text comes through in the menu"): the game leaves its own
// lines out of the picture when the page draws them (option menuHD), so the headset lost them
const XR_HUD_SRC = ['fpsFxU', 'fpsFx', 'fpsHudL', 'fpsMsg', 'fpsDoc', 'fpsMenu', 'fpsMapT'];
// the game's HUD band (WEAPON, BULLET, CONDITION) is on screen: play, no message, menu, room change or death
const XR_BAND = [182, 228], XR_COND = [250, 182, 66, 46];   // game pixels: the band's rows; the CONDITION box x, y, w, h
function xrHudBand(B) { return xrHudPlay(B) && !B.text && !B.sub; }
// play: the band is drawn by the game (text or not)
function xrHudPlay(B) {
  return !!(B && !B.menu && !B.die && !B.title && !(B.trans > 0) && !(B.cam && B.cam.own) && !GVM.door && !GVM.loading);
}
// a panel standing in the rig: d metres ahead of the look (hp, hq: the head in the rig), facing the eye, upright
const XR_HUD_FAR = 70 * Math.PI / 180, XR_HUD_FAR_MS = 1500;
function xrHudFar(H, hp, hq, now) {
  const to = H.lock.p.clone().sub(hp).normalize(), fw = new THREE.Vector3(0, 0, -1).applyQuaternion(hq);
  if (fw.angleTo(to) < XR_HUD_FAR) { H.lock.far = 0; return false; }
  if (!H.lock.far) H.lock.far = now;
  return now - H.lock.far > XR_HUD_FAR_MS;
}
function xrLevelQ(hq) {
  const f = new THREE.Vector3(0, 0, -1).applyQuaternion(hq);
  return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-f.x, -f.z));
}
function xrLockPose(hp, hq, d) {
  const p = hp.clone().addScaledVector(new THREE.Vector3(0, 0, -1).applyQuaternion(hq), d);
  return {p, q: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(hp, p, new THREE.Vector3(0, 1, 0)))};
}

// The viewer's own menus (levelsel.js LV, cheats.js CH) in the headset. They draw on a 640 x 480 canvas laid over the
// page, which a headset never shows, and read keys: the canvas goes on a panel as large as the HUD's, standing where the
// head looked when the menu opened (as the game's item menu, xrHud), over the room dimmed to XR_MENU_DIM; xrInput turns
// the sticks and buttons into the menus' own keys. The level select's loading screen closes itself from a window
// requestAnimationFrame loop (levelsel.js watch), which an immersive session does not run: its test is made here.
const XR_MENU_DIM = 0.75, XR_MENU_MS = 40;
// window.CH, never the bare name: cuthits.js has a top-level `const CH` (the bullet holes), which every bare CH in the page
// resolves to, so the cheat menu's canvas read as none and its panel stayed hidden over the paused game (user 2026-11-25:
// "The second press only shows a blank screen")
function xrMenuCanvas() { return window.LV && LV.open && LV.cv ? LV.cv : window.CH && window.CH.open && window.CH.cv ? window.CH.cv : window.SM && SM.open ? xrSetCanvas() : window.SV && SV.open ? xrSaveCanvas() : null; }
function xrMenuOpen() { return !!((window.LV && LV.open) || (window.CH && window.CH.open) || (window.SM && SM.open) || (window.SV && SV.open)); }
// The SAVE / LOAD menu in the headset (NOT THE GAME; user 2026-12-01: "right stick press to toggle through level select,
// cheat menu, save menu, back to the game"). savemenu.js draws HTML (#saveMenu), which never reaches an immersive session,
// so its cells are read back from that HTML (title, each cell's name / picture / place / date, the selection, the
// description line, a yes / no question) onto a 640x480 canvas, 5 columns x 2 rows around the selection. Its own keys
// drive it (xrMenuNav: arrows move, Space = save / load / yes, Backspace = close / no; savemenu.js reads e.code).
function xrSaveCanvas() {
  const S = XR.svCv || (XR.svCv = {cv: Object.assign(document.createElement('canvas'), {width: 640, height: 480}), t: 0});
  const now = performance.now(); if (now - S.t < XR_MENU_MS) return S.cv; S.t = now;
  const g = S.cv.getContext('2d'), el = SV.el; g.fillStyle = '#000'; g.fillRect(0, 0, 640, 480);
  if (!el) return S.cv;
  const F = 'Bahnschrift, "Segoe UI", Arial, sans-serif', txt = (n, sel) => { const q = n && n.querySelector(sel); return q ? q.textContent.trim() : ''; };
  g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillStyle = '#fff'; g.font = '24px ' + F; g.fillText(txt(el, 'h1'), 320, 20);
  g.fillStyle = '#999'; g.font = '12px ' + F; g.fillText(txt(el, '.cnt'), 320, 42);
  const cells = [...el.querySelectorAll('.grid .s')], cur = Math.max(0, cells.findIndex(c => c.classList.contains('cur')));
  const C = 5, W = 120, G = 6, NH = 18, PH = 90, IH = 40, CH = NH + PH + IH, x0 = (640 - (C * W + (C - 1) * G)) / 2, top = 56;
  const r0 = Math.max(0, Math.floor(cur / C) - 1 + (Math.floor(cur / C) === 0 ? 1 : 0));
  for (let k = 0; k < 2 * C; k++) {
    const i = r0 * C + k, c = cells[i]; if (!c) break;
    const x = x0 + (k % C) * (W + G), y = top + Math.floor(k / C) * (CH + G), on = i === cur, off = c.classList.contains('off');
    g.globalAlpha = off ? 0.45 : 1;
    g.fillStyle = on ? '#ffffff18' : '#ffffff08'; g.fillRect(x, y, W, CH);
    g.strokeStyle = on ? '#ffffffd0' : '#ffffff30'; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, W - 1, CH - 1);
    if (on) { g.fillStyle = '#d8d8d8'; g.fillRect(x, y, W, NH); }
    const ns = c.querySelectorAll('.n span');
    g.font = '11px ' + F; g.textAlign = 'left'; g.fillStyle = on ? (ns[0] && ns[0].className === 'x' ? '#7a5a00' : '#000') : ns[0] && ns[0].className === 'x' ? '#e8c33c' : '#fff';
    g.fillText(ns[0] ? ns[0].textContent : '', x + 5, y + NH / 2);
    g.textAlign = 'right'; g.fillStyle = on ? '#000' : '#fff'; g.fillText(ns[1] ? ns[1].textContent : '', x + W - 5, y + NH / 2);
    g.fillStyle = '#111'; g.fillRect(x + 1, y + NH, W - 2, PH);
    const im = c.querySelector('.p img');
    if (im && im.complete && im.naturalWidth) try { g.drawImage(im, x + 1, y + NH, W - 2, PH); } catch (e) {}
    else { g.textAlign = 'center'; g.fillStyle = '#666'; g.fillText(txt(c, '.p'), x + W / 2, y + NH + PH / 2); }
    g.textAlign = 'left'; g.font = '11px ' + F;
    const fit = s => { let t = s; while (t && g.measureText(t).width > W - 10) t = t.slice(0, -1); return t === s ? s : t.slice(0, -1) + '…'; };
    g.fillStyle = '#9fe39f'; g.fillText(fit(txt(c, '.pl')), x + 5, y + NH + PH + 10);
    g.fillStyle = '#ddd'; g.fillText(fit(txt(c, '.g')), x + 5, y + NH + PH + 22);
    g.fillStyle = '#999'; g.fillText(fit(txt(c, '.d')), x + 5, y + NH + PH + 34);
    g.globalAlpha = 1;
  }
  if (cells.length > 2 * C) { g.fillStyle = '#ffffff40'; const rows = Math.ceil(cells.length / C), H = 2 * CH + G; g.fillRect(630, top + H * r0 / rows, 4, H * 2 / rows); }
  g.textAlign = 'left'; g.fillStyle = '#bbb'; g.font = '14px ' + F;
  const dEl = el.querySelector('.desc'), dTxt = dEl ? [...dEl.childNodes].filter(n => !(n.classList && n.classList.contains('now'))).map(n => n.textContent).join(' ').trim() : '';
  const words = dTxt.split(/\s+/); let line = '', y = top + 2 * CH + G + 22;
  for (const w of words) { if (g.measureText(line + ' ' + w).width > 600 && line) { g.fillText(line, 20, y); line = w; y += 17; if (y > 452) break; } else line = line ? line + ' ' + w : w; }
  if (y <= 452 && line) g.fillText(line, 20, y);
  g.fillStyle = '#888'; g.font = '12px ' + F; g.fillText('stick: move   A / trigger: ' + (txt(el, 'h1') === 'LOAD' ? 'load' : 'save') + '   B: close   right stick press: back to the game', 20, 470);
  const ask = el.querySelector('.ask');
  if (ask) {
    g.fillStyle = '#000b'; g.fillRect(0, 0, 640, 480); g.fillStyle = '#111'; g.fillRect(70, 170, 500, 140);
    g.strokeStyle = '#ffffff60'; g.strokeRect(70.5, 170.5, 499, 139);
    g.textAlign = 'center'; g.fillStyle = '#fff'; g.font = '15px ' + F; g.fillText(txt(ask, 'p').slice(0, 70), 320, 210);
    const yes = ask.querySelector('[data-a="1"]'), y1 = !!(yes && yes.classList.contains('cur'));
    for (const [lab, x, sel] of [['YES', 270, y1], ['NO', 370, !y1]]) {
      if (sel) { g.fillStyle = '#d8d8d8'; g.fillRect(x - 36, 254, 72, 24); }
      g.fillStyle = sel ? '#000' : '#fff'; g.fillText(lab, x, 266);
    }
  }
  return S.cv;
}
// The F10 options menu in the headset (NOT THE GAME; user 2026-11-25: "assign left thumb click into the F10 menu, and I
// cannot see it in VR. I only see it in desktop"). settings.js draws it as HTML (#setMenu), which never reaches an
// immersive session, so its rows are read back from that HTML (title, every row's label / value, the selection, the
// description) and drawn on a 640x480 canvas for the menu panel, at most every XR_MENU_MS. The menu's own keys drive
// it (xrMenuNav: arrows, Space = confirm, Backspace = back; settings.js listens on window).
function xrSetCanvas() {
  const S = XR.setCv || (XR.setCv = {cv: Object.assign(document.createElement('canvas'), {width: 640, height: 480}), t: 0});
  const now = performance.now(); if (now - S.t < XR_MENU_MS) return S.cv; S.t = now;
  const g = S.cv.getContext('2d'), el = SM.el; g.fillStyle = '#000'; g.fillRect(0, 0, 640, 480);
  if (!el) return S.cv;
  const F = 'Bahnschrift, "Segoe UI", Arial, sans-serif', txt = (n, sel) => { const q = n && n.querySelector(sel); return q ? q.textContent.trim() : ''; };
  g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.font = '26px ' + F; g.fillText(txt(el, 'h1'), 24, 28);
  const rows = [...el.querySelectorAll('.list [data-i]')], cur = Math.max(0, rows.findIndex(r => r.classList.contains('cur')));
  const RH = 24, N = 15, top = 56, i0 = Math.max(0, Math.min(rows.length - N, cur - (N >> 1)));
  for (let k = 0; k < N && i0 + k < rows.length; k++) {
    const r = rows[i0 + k], y = top + k * RH + RH / 2, isG = r.classList.contains('g'), isX = r.classList.contains('x'), on = i0 + k === cur;
    const sp = r.children[0], lab = sp ? [...sp.childNodes].filter(n => !(n.classList && n.classList.contains('t'))).map(n => n.textContent).join('').trim() : '';
    const ng = !!(sp && sp.querySelector('.t')), vEl = r.querySelector('.v'), vt = vEl ? (txt(vEl, '.vt') || vEl.textContent.trim()) : isG ? (r.children[1] ? r.children[1].textContent.trim() : '') : '';
    if (on) { g.fillStyle = isG ? (isX ? '#e8c070' : '#d8d8d8') : '#ffffff30'; g.fillRect(16, y - RH / 2 + 1, 608, RH - 2); }
    g.font = (isG ? '17px ' : '16px ') + F; g.textAlign = 'left';
    g.fillStyle = isG ? (on ? '#000' : isX ? '#e8c070' : '#fff') : '#ddd';
    const lx = isG ? 24 : r.classList.contains('sub') ? 52 : 38; g.fillText(lab, lx, y);
    if (ng) { const w = g.measureText(lab).width; g.font = '10px ' + F; g.fillStyle = '#e8a33c'; g.fillText('NOT THE GAME', lx + w + 8, y); }
    g.textAlign = 'right'; g.font = '16px ' + F; g.fillStyle = isG ? (on ? '#000' : '#aaa') : vt === 'off' ? '#777' : '#9fe39f'; g.fillText(vt, 612, y);
  }
  if (rows.length > N) { g.fillStyle = '#ffffff40'; const h = 360 * N / rows.length; g.fillRect(628, top + 360 * i0 / rows.length, 4, h); }
  g.textAlign = 'left'; g.fillStyle = '#bbb'; g.font = '14px ' + F;
  const words = txt(el, '.desc').split(/\s+/); let line = '', y = top + N * RH + 18;
  for (const w of words) { if (g.measureText(line + ' ' + w).width > 600 && line) { g.fillText(line, 20, y); line = w; y += 17; if (y > 452) break; } else line = line ? line + ' ' + w : w; }
  if (y <= 452 && line) g.fillText(line, 20, y);
  g.fillStyle = '#888'; g.font = '12px ' + F; g.fillText('stick: move / change   A / trigger: open / toggle   B: back   left stick press: close', 20, 470);
  return S.cv;
}
function xrMenu(hp, hq, now) {
  const cv = xrMenuCanvas();
  let M = XR.menu;
  if (!cv) { if (M) { M.mesh.visible = false; M.lock = null; } return; }
  if (!M) {
    const w = 2 * XR_HUD_D * 160 / 270;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.75), new THREE.MeshBasicMaterial({transparent: true, depthTest: false, depthWrite: false, toneMapped: false}));
    mesh.renderOrder = 1000; mesh.frustumCulled = false; mesh.userData.vrb = true; XR.rig.add(mesh);
    M = XR.menu = {mesh, tex: null, lock: null, t: 0};
  }
  if (!M.tex || M.tex.image !== cv) {
    if (M.tex) M.tex.dispose();
    M.tex = new THREE.CanvasTexture(cv); M.tex.magFilter = THREE.NearestFilter; M.tex.minFilter = THREE.LinearFilter; M.tex.generateMipmaps = false;
    M.mesh.material.map = M.tex; M.mesh.material.needsUpdate = true;
  }
  if (!M.lock) M.lock = xrLockPose(hp, hq, XR_HUD_D);
  M.mesh.position.copy(M.lock.p); M.mesh.quaternion.copy(M.lock.q); M.mesh.updateMatrixWorld(true); M.mesh.visible = true;
  if (now - M.t >= XR_MENU_MS) { M.t = now; M.tex.needsUpdate = true; }   // the menus redraw on their keys: 25 uploads a second at most
  if (window.LV && LV.open && LV.loading) {                         // levelsel.js watch's test
    const B = GVM.B, info = (document.getElementById('gvmInfo') || {}).textContent || '';
    const done = GVM.on && B && !B.warp && !B.sel && !B.route && (now - LV.loading.t0 > 300);
    if (done || /^failed/.test(info)) { if (/^failed/.test(info)) LV.err = info; lvlClose(); }
  }
}
// The file reader in the headset shows its document picture and text alone (user 2026-10-15: "the reader should hide all
// 3d stuff and show the document and text only"). On the PSX the reader's picture is the whole screen, but here the room's
// 3D went on being drawn round and through the panel: the picked-up item, which the pickup hangs in front of the view
// (8/1's diary), stood over the reader's own book picture and its title. While the worker's frame says `read` (0x800B4048
// = 3 with CONPAU's program at *(0x80010050) = 0x800C0AB8, gvmworker.js) only the rig's panel and black backdrop are
// drawn: room, actors, effects, Ark's body, gun and hands are left out of the render (visibility restored after it).
function xrReadOnly() {
  if (!XR.on || !XR.rig || !XR.hud || typeof GVM === 'undefined' || !GVM.on) return false;
  const src = GVM.P || GVM.B; if (!src || !src.read || xrMenuOpen()) return false;
  const H = XR.hud, keep = new Set([H.panel, H.fade]), was = [];
  for (const o of scene.children) if (o !== XR.rig) { was.push([o, o.visible]); o.visible = false; }
  for (const o of XR.rig.children) if (!keep.has(o)) { was.push([o, o.visible]); o.visible = false; }
  const op = H.fade.material.opacity, fv = H.fade.visible;
  H.fade.material.opacity = 1; H.fade.visible = true;
  try { renderer.render(scene, camera); }
  finally { for (const [o, v] of was) o.visible = v; H.fade.material.opacity = op; H.fade.visible = fv; }
  return true;
}
// 'menu' (the left menu button): the level select on / off. 'stick' (right stick press): level select -> cheats -> SAVE
// menu -> closed (user 2026-12-01); an F10 menu open closes first
function xrMenuToggle(how) {
  const lv = !!(window.LV && LV.open), ch = !!(window.CH && window.CH.open), sv = !!(window.SV && SV.open);
  if (lv && LV.loading) return;                                   // a room is loading: the level select closes itself
  if (window.SM && SM.open && typeof smClose === 'function') { smClose(); return; }
  if (how === 'menu') { if (lv) lvlClose(); else { if (ch) chClose(); if (sv) svClose(); if (typeof lvlOpen === 'function') lvlOpen(); } }
  else if (lv) { lvlClose(); if (typeof chOpen === 'function') chOpen(); }
  else if (ch) { chClose(); if (typeof svOpen === 'function') svOpen('save'); }
  else if (sv) svClose();
  else if (typeof lvlOpen === 'function') lvlOpen();
}
// the left stick press: running mode on / off (user 2026-12-01 "assign meta quest left stick press to running mode"):
// while on, walking with the left stick also holds Shift (run); one buzz on, two off. In the F10 menu it closes the menu.
function xrRunToggle(gp) {
  if (window.SM && SM.open && typeof smClose === 'function') { smClose(); return; }
  XR.runOn = !XR.runOn;
  if (xrBuzz(gp, 0.6, 70) && !XR.runOn) setTimeout(() => xrBuzz(gp, 0.6, 70), 140);
}
// the F10 menu from the left stick press: closes the level select / cheats first (settings.js will not open over them)
function xrSetToggle() {
  if (!window.SM || typeof smOpen !== 'function') return;
  if (SM.open) { smClose(); return; }
  if (window.LV && LV.open) { if (LV.loading) return; lvlClose(); }
  if (window.CH && window.CH.open) chClose();
  smOpen();
}
// a key to the menus: keydown then keyup on window, where their capture listeners take it (levelsel.js / cheats.js:
// arrows move, Space confirms, Backspace closes). Not Escape (fps.js leaves game mode on it) or Enter / E (fps.js adds
// those to the game's keys whenever the level select is not open).
function xrKey(key) {
  const code = key === ' ' ? 'Space' : key;
  for (const t of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(t, {key, code, bubbles: true, cancelable: true}));
}
// a controller in a menu: the stick moves (its larger axis; held, it repeats after 300 ms every 70 ms, as levelsel.js
// pads), A / X or the trigger confirms, B / Y closes
function xrMenuNav(side, b, x, y, now) {
  const N = XR.nav[side] || (XR.nav[side] = {});
  const v = Math.abs(y) >= Math.abs(x);
  const dirs = {ArrowUp: v && y < -0.6, ArrowDown: v && y > 0.6, ArrowLeft: !v && x < -0.6, ArrowRight: !v && x > 0.6};
  for (const [k, on] of Object.entries(dirs)) {
    if (!on) { N[k] = 0; continue; }
    if (!N[k] || now >= N[k]) { const first = !N[k]; xrKey(k); N[k] = now + (first ? 300 : 70); }
  }
  for (const [k, on] of [[' ', b(0) || b(4)], ['Backspace', b(5)]]) { if (on && !N[k]) xrKey(k); N[k] = on; }
}

// The CONDITION box (the game's own ECG and Fine / Caution / Danger) as a watch on the back of the left wrist, the 3
// o'clock side toward the fingers; it fades in only while the wrist's back faces the eye and the head looks at it
// (user 2026-10-13: "my health on my left hand, visible only when I look at my hand, like I look at my watch")
const XR_WATCH_W = 0.06;
function xrWatchDraw(g2) {
  let W = XR.watch;
  if (!W) {
    const cv = document.createElement('canvas'); cv.width = XR_COND[2] * 2; cv.height = XR_COND[3] * 2;
    const tex = new THREE.CanvasTexture(cv); tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(XR_WATCH_W, XR_WATCH_W * XR_COND[3] / XR_COND[2]),
      new THREE.MeshBasicMaterial({map: tex, transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false}));
    m.renderOrder = 997; m.frustumCulled = false; m.userData.vrb = true; m.visible = false; XR.rig.add(m);
    W = XR.watch = {cv, g: cv.getContext('2d'), tex, m, a: 0};
  }
  W.g.clearRect(0, 0, W.cv.width, W.cv.height); W.g.imageSmoothingEnabled = false;
  if (g2) W.g.drawImage(g2.canvas, XR_COND[0] * 2, XR_COND[1] * 2, XR_COND[2] * 2, XR_COND[3] * 2, 0, 0, W.cv.width, W.cv.height);
  else for (const id of XR_HUD_SRC) {                  // null: straight from the page's canvases, as xrHud composites them
    const c = document.getElementById(id), k = c && c.width / 320;
    if (c && c.style.visibility !== 'hidden' && c.width) W.g.drawImage(c, XR_COND[0] * k, XR_COND[1] * k, XR_COND[2] * k, XR_COND[3] * k, 0, 0, W.cv.width, W.cv.height);
  }
  W.tex.needsUpdate = true;
}
const XR_WATCH_FACE = 0.5, XR_WATCH_GAZE = 32 * Math.PI / 180;
function xrWatch(hp, hq, dt) {
  const W = XR.watch; if (!W) return;
  // the wrist frame in the rig (metres): -Z toward the fingers, +Y the back of the hand
  let p = null, q = null;
  const J = xrJoint('left', 'wrist'), QW = typeof xqhWristRig === 'function' ? xqhWristRig('left') : null;
  if (QW) { p = QW.p; q = QW.q; }                       // the left hand model's wrist (xrhands.js), tracked or not
  else if (J) { p = J.position.clone(); q = J.quaternion.clone(); }
  else {
    const T = xrCtl('left', true) || xrCtl('left', false);
    if (T) {   // a controller held: the back of the left hand faces left and a little up, the fingers along its ray
      q = T.quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2 - 0.3));
      p = T.position.clone().addScaledVector(new THREE.Vector3(0, 0, 1).applyQuaternion(T.quaternion), 0.07);
    }
  }
  let want = 0;
  if (p && fps.on) {
    const nY = new THREE.Vector3(0, 1, 0).applyQuaternion(q), fz = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    const c = p.clone().addScaledVector(nY, 0.03).addScaledVector(fz, -0.035);             // on the forearm, behind the wrist
    const toEye = hp.clone().sub(c).normalize(), look = new THREE.Vector3(0, 0, -1).applyQuaternion(hq);
    if (toEye.dot(nY) > XR_WATCH_FACE && look.angleTo(toEye.clone().negate()) < XR_WATCH_GAZE) want = 1;
    const up = new THREE.Vector3().crossVectors(nY, fz);
    W.m.position.copy(c); W.m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(fz, up, nY)); W.m.updateMatrixWorld(true);
  }
  W.a += (want - W.a) * (1 - Math.exp(-dt / 0.08));
  W.m.material.opacity = W.a; W.m.visible = W.a > 0.02;
}

// Ark's body is drawn (the bodycam option, game mode, the gun's pose source live)
function xrBodyOn() { return !!(XR.on && typeof vrbOn === 'function' && vrbOn() && VRB.grp && VRB.grp.visible && VRB.src && fps.on); }
const XR_BODY_LAG = 40 * Math.PI / 180, XR_BODY_EX = 70 * Math.PI / 180;
// bodycam.js, after it filled VRB.src: in a headset the body faces where the head looks (lagging, XR.bodyA), not the aim
// The body under the headset (NOT THE GAME; user 2026-11-25: "I can see my chest protruding a lot in front of me ...
// so that the VR body feels as natural as possible and looks natural in the reflections as well"). Three causes,
// measured on ark_hands.glb: (1) vrbPose put the model's eye (VRB_EYE, z 0.085 m) on the headset eye, but Ark's chest
// front is z 0.145-0.156 (y 1.15-1.45), 6-7 cm in front of the eye, where a real upright chest is 1-3 cm; (2) the eye
// itself swings forward when the head pitches about the neck (the Head bone is 0.151 m below and 0.087 behind the eye: looking 60 degrees down, +8.7 cm), and the whole body
// followed it; (3) the torso leant 0.15 of the head's pitch (60 down: 9 degrees about the Torso bone at 1.05 m, the upper chest another ~4.7 cm forward). A real
// torso stays put when only the head looks down. Now: the neck is found from the head (the eye minus the head's own
// rotation of the model's eye-from-neck offset, VRB.eyeNeck), the body is placed by its neck on it, set back so the
// eye stands XR_BODY_EYE_Z m into the model (chest 2.5 cm ahead of the eye), and the torso leans XR_BODY_LEAN of the
// pitch. XR.cfg.bodyFix = false: the old placement (eye on eye, 0.5 x pitch to vrbPose).
const XR_BODY_EYE_Z = 0.17, XR_BODY_LEAN = 0;   // 0.12 until 2026-12-07 (user: "my head is way too back ... I can see my chest too close"): +5 cm forward, the eye now ~1.5 cm ahead of the chest front
function xrBodyEye(eye) {
  const e = typeof VRB !== 'undefined' && VRB.eyeNeck, F = XR.headF, U = XR.headU;
  if (XR.cfg.bodyFix === false || !e || !F || !U || XR.bodyA == null) return eye;
  const fB = new THREE.Vector3(-Math.sin(XR.bodyA), 0, Math.cos(XR.bodyA));
  // the neck: the eye less its offset turned with the head; then the model's eye (unturned head, body facing) from it
  const k = typeof vrbS === 'function' ? vrbS() : 1;
  const neck = eye.clone().addScaledVector(U, -e.y * k).addScaledVector(F, -e.z * k);
  return neck.addScaledVector(fB, (e.z - (XR_BODY_EYE_Z - VRB_EYE[2]) * VRB_M) * k).setY(eye.y);
}
function xrBodySrc(S) {
  if (!XR.on || !renderer.xr.isPresenting || !S) return;
  S.xr = true; S.yaw = XR.bodyA === null ? XR.headA : XR.bodyA;
  S.crouch = Math.max(0, (XR.crouch || 0) - XR_CROUCH_DZ) * VRB_M;   // game units (xrCrouch, vrbody.js vrbCrouch)
  if (XR.cfg.bodyFix === false) { S.pitch = XR.headP * 0.5; return; }
  S.pitch = XR.headP * XR_BODY_LEAN; S.eye = xrBodyEye(S.eye);
  S.lean = XR.cfg.seated ? null : XR.leanV || null;
  S.headQ = XR.headQw || null;
  S.twist = xrTwist(S);
  xrBodyFit();
}
// The body's size (NOT THE GAME, user 2026-12-04 "measure my body to adjust the skeleton"). Standing: Ark scaled so his
// eye is the player's standing eye height (XR.eyeTop: the highest eye this session, the stored one until then; Ark's is
// VRB_EYE 1.615 m; measured 1.71-1.73 m for the user), the F10 height slider on top. Seated: Ark as he is. The arms
// (xrReach): the farthest a controller's wrist has been from Ark's shoulder, never shorter than Ark's own arm, at most
// XR_ARM_MAX of it, so a fully stretched real arm is a straight arm on Ark. Both kept in localStorage gsVr_body.
const XR_ARM_MAX = 1.25, XR_ARM_MIN = 0.8;
// The torso turns toward the hands (NOT THE GAME, user 2026-12-04 "my torso doesnt follow my arm position, no rotation
// happens"): the heading from the body's eye to the hands (both controllers' grips, each weighted by how far out it is
// across the floor) against the body's heading, up to XR_TWIST_MAX either way, eased over ~0.1 s; the hips and feet
// keep the body's heading (xrPre bodyA). Hands close in (under XR_TWIST_NEAR m out) or put down: no twist.
const XR_TWIST_MAX = 55 * Math.PI / 180, XR_TWIST_NEAR = 0.12;
function xrTwist(S) {
  const now = performance.now(), dt = Math.min(0.1, Math.max(0, (now - (XR.twT || now)) / 1000)); XR.twT = now;
  let want = 0;
  const cv = XR.lastCv && XR.lastCv.cameras && XR.lastCv.cameras[0], e = cv && cv.matrixWorld.elements;
  if (!XR.idle && XR.cfg.twist !== false && e) {
    // from the real head across the floor (the body's eye stays on the lean anchor: leaning out put the hands 0.74 m
    // "behind" it, 175 degrees, and the torso flipped +-55 degrees, measured 2026-12-04)
    const H = new THREE.Vector3(e[12], 0, e[14]), v = new THREE.Vector3(); let tot = 0;
    for (const side of ['left', 'right']) {
      const g = xrCtl(side, true) || xrCtl(side, false), q = !g && typeof xqhWrist === 'function' ? xqhWrist(side) : null;
      const p = g ? g.getWorldPosition(new THREE.Vector3()) : q ? q.p.clone() : null; if (!p) continue;
      p.setY(0).sub(H); if (p.length() > XR_TWIST_NEAR * VRB_M) { v.add(p); tot += p.length(); }
    }
    // the hands must agree on a direction: a T-pose (arms out both ways) cancels, its leftover pointed anywhere and
    // pinned the twist at the limit (user 2026-12-04 "fix my t pose"); full twist at agreement >= 0.6, none under 0.3
    const agree = tot ? v.length() / tot : 0;
    if (agree > 0.3) {
      let d = Math.atan2(-v.x, v.z) - S.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      // hands behind the back (past 110 degrees) do not turn the torso round
      if (Math.abs(d) < 110 * Math.PI / 180) want = Math.max(-XR_TWIST_MAX, Math.min(XR_TWIST_MAX, d)) * Math.min(1, (agree - 0.3) / 0.3);
    }
  }
  XR.twist = (XR.twist || 0) + (want - (XR.twist || 0)) * (1 - Math.exp(-dt / 0.1));
  return XR.twist;
}
function xrBodyFit() {
  if (!XR.fit) { try { XR.fit = JSON.parse(localStorage.getItem('gsVr_body') || 'null'); } catch (e) {} if (!XR.fit || (XR.fit.v !== 2 && XR.fit.v !== 3)) XR.fit = {v: 2, eye: XR.fit && XR.fit.eye || 0, arm: {L: 0, R: 0}}; }
  const eye = Math.max(XR.fit.eye || 0, 0) + (+XR.cfg.heightCm || 0) / 100;
  VRB.scale = XR.cfg.seated || XR.cfg.bodyFit === false || eye < 1 ? 1 : Math.max(0.8, Math.min(1.3, eye / VRB_EYE[1]));
  const am = Math.max(XR.fit.arm.L || 0, XR.fit.arm.R || 0);
  VRB.armK = XR.cfg.bodyFit === false || !am ? 1 : Math.max(XR_ARM_MIN, Math.min(XR_ARM_MAX, am));
}
function xrReach(s, W) {
  // only the arms xrArms poses on the tracked hands (XR.inArms): vrbPose's desktop hold came first each frame and its left
  // hand on the fore-end counted as a 1.31 x reach (2026-12-04), which made both arms 25% too long and bent them again.
  // The farthest a wrist gets from the shoulder is a straight arm: the arm length, shorter or longer than Ark's.
  if (!XR.fit || XR.fit.cal || !XR.inArms || typeof vrbPos !== 'function') return;   // calibrated (xrcal.js): measured, not grown
  // the arm hanging (pointing at least ~58 degrees down): a reach forward also carries the shoulder (vrbArm VRB_PROT)
  const sh = vrbPos('Upper_Arm_' + s), dv = W.clone().sub(sh), dl = dv.length(); if (!dl || -dv.y / dl < 0.85) return;
  const a = dl / ((VRB.len[s][0] + VRB.len[s][1]) * vrbS());
  const k = Math.max(XR_ARM_MIN, Math.min(XR_ARM_MAX, a)), m = XR.fit.arm;
  if (k > (m[s] || 0) + 0.005) { m[s] = +k.toFixed(3); XR.fitDirty = true; }
}
function xrFitSave(now) {
  if (!XR.fit || now - (XR.fitT || 0) < 2000) return; XR.fitT = now;
  if (!XR.fitDirty) return; XR.fitDirty = false;
  try { localStorage.setItem('gsVr_body', JSON.stringify(XR.fit)); } catch (e) {}
}
// The arms on the tracked hands, after vrbPose posed the body (its arms then hold the gun the desktop way):
// - a tracked hand: the wrist by two-bone IK onto the wrist joint, the hand turned to it (-Z the fingers, -Y the palm),
//   the palm toward the middle knuckle, every finger bone along its tracked bone (Ark's finger k+1 <- the joint after
//   joint k; thumb: metacarpal, proximal, distal). Directions only: Ark's fingers keep their own lengths.
// - a controller: the right hand takes the gun's own grip (ITEM_xx.json, the hand bones in the gun frame, at the gun's
//   scale); the left a fist (the same file's support hand, relative to its wrist) on the left controller.
// - neither: vrbPose's hold stays.
const XR_FING = {Index: 'index-finger', Middle: 'middle-finger', Ring: 'ring-finger', Pinky: 'pinky-finger', Thumb: 'thumb'};
// The elbow (NOT THE GAME; after BONEWORKS SLZ_Body.SolveArms / WristRelax / ElbowIsNot, RVA 0xf35000 / 0xf398c0 /
// 0xf32c90, tools/vr/ref/boneworks): the body's default pole swung about the shoulder-wrist axis toward where the hand's
// roll puts the elbow, opposite the thumb (a pistol grip, thumb up: elbow down; palm down: elbow out), by XR_EL_W against
// the default, fading as the arm hangs straight, never more than XR_EL_SW (a palm turned fully up would flip it over). The swing eases the way SLZ's WristRelax does (each frame's step is
// |jump| x 0.0025 a degree, at most 0.12, at 90 Hz: a big roll follows at once, small roll noise barely moves the
// elbow) and is kept out of the chest like SLZ's ElbowLimit: an elbow coming inside XR_EL_IN of the shoulder's offset
// from the body's middle, and not in front of the chest, swings back toward the default.
const XR_EL_W = 2, XR_EL_SW = 1.2, XR_EL_K = 0.0025, XR_EL_MAX = 0.12, XR_EL_IN = 0.4, XR_EL_FWD = 0.4;
function xrElbowPole(s, W, base, wq, dt) {
  const B = VRB.bones, Y = VRB.src.yaw, fw = new THREE.Vector3(-Math.sin(Y), 0, Math.cos(Y)), right = new THREE.Vector3().crossVectors(fw, new THREE.Vector3(0, 1, 0));
  const sg = s === 'R' ? 1 : -1, S = vrbPos('Upper_Arm_' + s), n = W.clone().sub(S).normalize();
  const b = base.clone().addScaledVector(n, -base.dot(n)); if (b.lengthSq() < 1e-8) return base; b.normalize();
  const h = new THREE.Vector3(sg, 0, 0).applyQuaternion(wq); h.addScaledVector(n, -h.dot(n));
  const P = b.clone(); if (h.lengthSq() > 1e-6) P.addScaledVector(h.normalize(), XR_EL_W * (1 - Math.abs(n.y)));
  const th = Math.max(-XR_EL_SW, Math.min(XR_EL_SW, Math.atan2(new THREE.Vector3().crossVectors(b, P).dot(n), b.dot(P))));
  const prev = XR.el[s] == null ? th : XR.el[s], step = Math.min(XR_EL_MAX, Math.abs(th - prev) * 180 / Math.PI * XR_EL_K);
  XR.el[s] = prev + (th - prev) * (1 - Math.pow(1 - step, Math.max(0, dt) * 90));
  // the chest: where this pole puts the elbow (vrbArm's triangle, unstretched)
  const L1 = VRB.len[s][0] * vrbArmS(), L2 = VRB.len[s][1] * vrbArmS(), d = Math.max(1, Math.min(L1 + L2 - 1, W.distanceTo(S)));
  const ca = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))), sa = Math.sqrt(1 - ca * ca);
  const mid = vrbPos('Upper_Arm_R').add(vrbPos('Upper_Arm_L')).multiplyScalar(0.5), latS = S.clone().sub(mid).dot(right) * sg;
  let a = XR.el[s];
  for (let i = 0; i < 6; i++, a *= 0.5) {
    const E = S.clone().addScaledVector(n, L1 * ca).addScaledVector(b.clone().applyAxisAngle(n, a), L1 * sa);
    if (E.clone().sub(mid).dot(right) * sg >= XR_EL_IN * latS || E.clone().sub(S).dot(fw) > XR_EL_FWD * L1) break;
  }
  return b.applyAxisAngle(n, a);
}
function xrArms(dt) {
  if (!xrBodyOn()) return;
  XR.inArms = true;
  try { xrArms0(dt); } finally { XR.inArms = false; }
}
function xrArms0(dt) {
  const B = VRB.bones, S = VRB.src, up = new THREE.Vector3(0, 1, 0), fw = new THREE.Vector3(-Math.sin(S.yaw), 0, Math.cos(S.yaw));
  const right = new THREE.Vector3().crossVectors(fw, up), gun = VRB.gun, GR = gun && gun.userData.grip && gun.userData.grip.sides;
  const wpos = j => j.getWorldPosition(new THREE.Vector3());
  if (XR.idle) {
    // controllers laid down (xrIdleNow; user 2026-12-03 "Ark should stand in an idle pose, hands down as well"): both arms
    // hang at the sides, the gun in the right hand pointing down beside the hip, the right hand on its own grip
    const down = up.clone().negate();
    for (const [s, sg] of [['R', 1], ['L', -1]]) {
      const sh = vrbPos('Upper_Arm_' + s), reach = 0.97 * (VRB.len[s][0] + VRB.len[s][1]) * vrbArmS();
      const at = sh.clone().addScaledVector(down, reach * 0.985).addScaledVector(right, sg * reach * 0.12).addScaledVector(fw, reach * 0.06);
      if (s === 'R' && gun && GR && GR.R) {
        const gz = fw.clone().multiplyScalar(0.3).add(down).normalize(), gx = right.clone(), gy = new THREE.Vector3().crossVectors(gx, gz);
        gun.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(gx, gy, gz));
        const k = gun.scale.x || 1, w = new THREE.Vector3(GR.R.wrist[0], GR.R.wrist[1], GR.R.wrist[2]).multiplyScalar(k).applyQuaternion(gun.quaternion);
        gun.position.copy(at).sub(w); gun.updateMatrixWorld(true);
        vrbArm('R', at, fw.clone().negate().addScaledVector(right, 0.3));   // the elbow back
        for (const [nm, q] of Object.entries(GR.R.quat)) if (B[nm]) vrbSetWorld(B[nm], gun.quaternion.clone().multiply(new THREE.Quaternion(q[0], q[1], q[2], q[3])));
      } else vrbArm(s, at, fw.clone().negate().addScaledVector(right, 0.3 * sg));
    }
    return;
  }
  for (const s of ['R', 'L']) {
    const side = s === 'R' ? 'right' : 'left', sg = s === 'R' ? 1 : -1;
    const pole = up.clone().negate().addScaledVector(right, 0.7 * sg).addScaledVector(fw, -0.3);
    // the hand models (xrhands.js) in either mode: the arm reaches their wrist, the hand turned to it (his own hidden)
    const QW = typeof xqhWrist === 'function' ? xqhWrist(side) : null;
    if (QW) {
      vrbArm(s, QW.p, xrElbowPole(s, QW.p, pole, QW.q, dt));
      vrbSetWorld(B[VRB.hb[s]], vrbHandQ(s, new THREE.Vector3(0, 0, -1).applyQuaternion(QW.q), new THREE.Vector3(0, -1, 0).applyQuaternion(QW.q)));
      continue;
    }
    const W = xrJoint(side, 'wrist');
    if (W) {
      W.updateMatrixWorld(true);
      const wq = W.getWorldQuaternion(new THREE.Quaternion());
      vrbArm(s, wpos(W), xrElbowPole(s, wpos(W), pole, wq, dt));
      vrbSetWorld(B[VRB.hb[s]], vrbHandQ(s, new THREE.Vector3(0, 0, -1).applyQuaternion(wq), new THREE.Vector3(0, -1, 0).applyQuaternion(wq)));
      const mk = xrJoint(side, 'middle-finger-phalanx-proximal'), hand = B['Hand_' + s];
      if (mk && hand) vrbAim(hand, B['Middle_1_' + s].position, vrbPos('Hand_' + s).add(wpos(mk).sub(wpos(W)).normalize().multiplyScalar(100)));
      for (const [ark, xn] of Object.entries(XR_FING)) {
        const P = (ark === 'Thumb' ? ['metacarpal', 'phalanx-proximal', 'phalanx-distal', 'tip'] : ['phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'])
          .map(n => xrJoint(side, xn + '-' + n));
        if (P.some(j => !j)) continue;
        for (let k = 0; k < 3; k++) {
          const nm = ark + '_' + (k + 1) + '_' + s, b = B[nm]; if (!b) continue;
          const ch = B[ark + '_' + (k + 2) + '_' + s];
          vrbAim(b, ch ? ch.position : new THREE.Vector3(0, 1, 0), vrbPos(nm).add(wpos(P[k + 1]).sub(wpos(P[k])).normalize().multiplyScalar(100)));
        }
      }
      continue;
    }
    const T = xrCtl(side, false), G = xrCtl(side, true) || T;
    if (!T) continue;
    if (s === 'R') {
      if (!(S.gun && S.gun.held && GR && GR.R && gun)) continue;      // vrbPose's hold on the gun stays
      const gq = gun.quaternion, k = typeof S.gun.held === 'number' ? S.gun.held : 1;
      const at = v => new THREE.Vector3(v[0], v[1], v[2]).multiplyScalar(k).applyQuaternion(gq).add(gun.position);
      vrbArm('R', at(GR.R.wrist), pole);
      for (const [nm, q] of Object.entries(GR.R.quat)) if (B[nm]) vrbSetWorld(B[nm], gq.clone().multiply(new THREE.Quaternion(q[0], q[1], q[2], q[3])));
      continue;
    }
    // the left fist: the hand along the controller's ray tipped 20 degrees down, the palm toward the middle (+X)
    T.updateMatrixWorld(true); G.updateMatrixWorld(true);
    const rq = T.getWorldQuaternion(new THREE.Quaternion()), rx = new THREE.Vector3(1, 0, 0).applyQuaternion(rq);
    const ax = new THREE.Vector3(0, 0, -1).applyQuaternion(rq).applyAxisAngle(rx, -0.35), palm = rx.clone();
    vrbArm('L', wpos(G).addScaledVector(ax, -75).addScaledVector(palm, -12), pole);
    const Wq = vrbHandQ('L', ax, palm);
    vrbSetWorld(B[VRB.hb.L], Wq);
    const GL = GR && GR.L && GR.L.quat, q0 = GL && GL[VRB.hb.L];
    if (q0) {
      const inv = new THREE.Quaternion(q0[0], q0[1], q0[2], q0[3]).invert();
      for (const [nm, q] of Object.entries(GL)) if (nm !== VRB.hb.L && B[nm]) vrbSetWorld(B[nm], Wq.clone().multiply(inv.clone().multiply(new THREE.Quaternion(q[0], q[1], q[2], q[3]))));
    }
  }
}

// The game's spent shell (the 2D layer throws an 8 x 8 spinning brass sprite off the BULLET box each round, ~0.65 s;
// fpsShells draws it on the page) thrown from the gun's ejection port in the headset instead: a sprite with the game's
// own frames (the record's while it lives, then the same frames on a loop), out to the right, up and back, falling,
// one bounce on the floor, gone after XR_SHELL_LIFE ms. A record new in the drawn frame (or one moved over 64 pixels:
// reused) is a new shell.
const XR_SHELL_LIFE = 2500, XR_SHELL_SIZE = 20;
function xrShellTex(key) {
  let t = XR.shTex.get(key);
  if (!t) {
    const c = GVM.stex && GVM.stex.get(key); if (!c) return null;
    t = new THREE.CanvasTexture(c); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; XR.shTex.set(key, t);
  }
  return t;
}
function xrShells(now, dt) {
  const B = typeof GVM !== 'undefined' ? GVM.B : null;
  if (B && B !== XR.shB) {
    XR.shB = B;
    const L = B.shells || [], cur = new Map(L.map(s => [s.r, s]));
    for (const s of L) {
      const o = XR.shPrev.get(s.r);
      if (!o || Math.abs(o.x - s.x) > 64 || Math.abs(o.y - s.y) > 64) xrShellSpawn(s, now);
    }
    for (const sh of XR.shells) if (sh.r !== null) { const s = cur.get(sh.r); if (s && s.key !== sh.keys[sh.keys.length - 1]) sh.keys.push(s.key); else if (!s) sh.r = null; }
    XR.shPrev = new Map(L.map(s => [s.r, {x: s.x, y: s.y}]));
  }
  for (let i = XR.shells.length - 1; i >= 0; i--) {
    const sh = XR.shells[i], age = now - sh.t0;
    if (age > XR_SHELL_LIFE || !XR.on) { scene.remove(sh.sp); sh.sp.material.dispose(); XR.shells.splice(i, 1); continue; }
    if (!sh.rest) {
      sh.v.y -= 9800 * dt; sh.p.addScaledVector(sh.v, dt);
      if (sh.p.y < sh.floor + 5) {
        sh.p.y = sh.floor + 5;
        if (Math.abs(sh.v.y) < 600 || sh.bounced) { sh.rest = true; } else { sh.v.y = -sh.v.y * 0.35; sh.v.x *= 0.5; sh.v.z *= 0.5; sh.bounced = true; }
      }
    }
    // the record's frame while the game has it, then its frames on a loop at the game's 15 a second until it lies still
    const key = sh.r !== null || sh.rest ? sh.keys[sh.keys.length - 1] : sh.keys[Math.floor(age / 66) % sh.keys.length];
    const t = xrShellTex(key); if (t && sh.sp.material.map !== t) { sh.sp.material.map = t; sh.sp.material.needsUpdate = true; }
    sh.sp.position.copy(sh.p); sh.sp.material.opacity = Math.min(1, (XR_SHELL_LIFE - age) / 400);
  }
}
function xrShellSpawn(s, now) {
  const gun = VRB.gun, S = VRB.src;
  if (!gun || !gun.visible || !S || !S.gun || !S.gun.held) return;
  const G = VRB_GUNS[gun.userData.id] || VRB_GUNS[0], topH = G.grip[1] - G.top, mz = vrbGunLocal(G, G.muzzle[0], G.muzzle[1], 0)[2];
  gun.updateMatrixWorld(true);
  const p = gun.localToWorld(new THREE.Vector3(14, topH * 0.85, mz * 0.2));             // the slide's right side, ahead of the grip
  const q = gun.getWorldQuaternion(new THREE.Quaternion()), j = () => 1 + (Math.random() - 0.5) * 0.3;
  const v = new THREE.Vector3(1 * j(), 0.8 * j(), 0.35 * j()).normalize().applyQuaternion(q).multiplyScalar(2300 * j());
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({transparent: true, alphaTest: 0.3, depthWrite: false, color: 0xd0d0d0}));
  sp.scale.setScalar(XR_SHELL_SIZE); sp.renderOrder = 4; sp.userData.vrb = true; sp.frustumCulled = false; scene.add(sp);
  const t = xrShellTex(s.key); if (t) sp.material.map = t;
  XR.shells.push({sp, p, v, t0: now, r: s.r, keys: [s.key], floor: S.floor, rest: false, bounced: false});
}

// hands and controllers -> the keys the page already sends (fps.keys / taps / fire, as the keyboard and mouse do)
function xrInput(now) {
  const want = new Set();
  let fire = false, turn = 0, turnX = 0, grab = false, mode = '';
  XR.idle = xrIdleNow();
  if (XR.idle) {   // controllers down: nothing reaches the game (see xrIdleNow)
    XR.pin = {left: false, right: false}; XR.trig.on = false; XR.mode = 'idle'; XR.turnX = 0; XR.turn = 0;
    for (const k of [...XR.keys]) { XR.keys.delete(k); fps.keys.delete(k); }
    if (XR.fire) XR.fire = fps.fire = false;
    fps.aim = false;
    return;
  }
  // hands: right index pull or pinch fires, left pinch walks
  for (const side of ['left', 'right']) {
    const a1 = xrJoint(side, 'thumb-tip'), b1 = xrJoint(side, 'index-finger-tip');
    if (a1 || b1) mode = 'hands';
    const d = a1 && b1 ? a1.position.distanceTo(b1.position) : 1;
    XR.pin[side] = XR.pin[side] ? d < 0.035 : d < 0.018;
    if (XR.pin[side]) { if (side === 'right') fire = true; else want.add('w'); }
  }
  if (xrTrigger(now)) fire = true;
  // Touch controllers (xr-standard: buttons 0 trigger, 1 grip, 3 stick press, 4 A/X, 5 B/Y; axes 2/3 the stick):
  // left stick walks (W/A/S/D, the game menus' cursor), left trigger runs (Shift), X/Y the item menu (Tab), left grip a
  // screenshot; right trigger fires (and confirms), A acts (E: examine, pick up, doors), B cancels (Shift), right stick
  // turns smoothly, down turns round. Left stick press = running mode on / off (2026-12-01); the left menu button opens the level select,
  // the right stick press steps level select -> cheats -> SAVE -> closed (user 2026-12-01); while one is open the controllers
  // drive it alone (xrMenuNav) and the game gets no input.
  // While the game's own menu is up the right stick does not turn (its panel stands still in the room, xrHud).
  const vmenu = xrMenuOpen(), gsrc = typeof GVM !== 'undefined' ? GVM.P || GVM.B : null, gmenu = !!(gsrc && (gsrc.menu || gsrc.title));
  for (const s of XR.src) {
    const gp = s && !s.hand && s.gamepad; if (!gp) continue;
    mode = 'controllers';
    // SteamVR (2026-12-07, user: "People were complaining about SteamVR not working"): xr-standard puts the thumbstick
    // on axes 2/3 and a touchpad on axes 0/1. Vive wands have only the touchpad, Index has both: whichever is pushed
    // further walks / turns, and on a controller without a stick the touchpad click (button 2) is the stick press.
    const b = i => !!(gp.buttons[i] && gp.buttons[i].pressed);
    const a = i => gp.axes[i] || 0, padF = Math.hypot(a(0), a(1)) > Math.hypot(a(2), a(3));
    const x = padF ? a(0) : a(2), y = padF ? a(1) : a(3), noStick = gp.axes.length < 4;
    const press = () => b(3) || (noStick && b(2));
    const side = s.handedness;
    // the left menu button: not in xr-standard, so any left button past index 5 (logged in XR.pads for the shots)
    let mb = false;
    if (side === 'left') for (let i = 6; i < gp.buttons.length; i++) if (b(i)) mb = true;
    if (side === 'left' || side === 'right') {
      const pd = XR.pads[side] = XR.pads[side] || {n: 0, seen: []};
      pd.n = gp.buttons.length;
      gp.buttons.forEach((q, i) => {
        if (q && q.pressed && !pd.seen.includes(i)) { pd.seen.push(i); console.log('[xr] ' + side + ' button ' + i + ' first pressed (' + (s.profiles || []).join(',') + ')'); }
      });
    }
    // the left menu button: the F10 menu on / off (user 2026-12-03 "I need the left menu button to call the F10 menu"; it was
    // the level select, which the right stick press still reaches first)
    if (side === 'left' && mb !== XR.stick.menu) { XR.stick.menu = mb; if (mb) xrSetToggle(); }
    const st = side === 'right' && press();
    if (side === 'right' && st !== XR.stick.right) { XR.stick.right = st; if (st) xrMenuToggle('stick'); }
    // the left stick press: running mode on / off (user 2026-12-01; it opened the F10 menu from 2026-11-25, xrSetToggle kept).
    // Held 0.8 s it opens the F10 menu instead: under SteamVR the left menu button opens SteamVR's own dashboard and never
    // reaches the game (2026-12-07), so this is the way to F10 there. The short press now acts on release.
    const sl = side === 'left' && press();
    if (side === 'left') {
      if (sl && !XR.stick.left) XR.stick.leftT = now;
      if (sl && XR.stick.leftT && now - XR.stick.leftT > 800) { XR.stick.leftT = 0; xrSetToggle(); }
      if (!sl && XR.stick.left && XR.stick.leftT) { XR.stick.leftT = 0; xrRunToggle(gp); }
      XR.stick.left = sl;
    }
    if (vmenu) { xrMenuNav(side, b, x, y, now); continue; }
    const th = k => XR.keys.has(k) ? 0.35 : 0.5;
    if (s.handedness === 'left') {
      if (y < -th('w')) want.add('w'); else if (y > th('s')) want.add('s');
      if (x < -th('a')) want.add('a'); else if (x > th('d')) want.add('d');
      if (b(0)) want.add('shift');
      if (XR.runOn && !gmenu && (want.has('w') || want.has('a') || want.has('s') || want.has('d'))) want.add('shift');   // running mode (xrRunToggle)
      if (b(4) || b(5)) want.add('tab');
      grab = b(1);
    } else if (s.handedness === 'right') {
      if (b(0)) fire = true;
      if (b(4)) want.add('e');
      if (b(5)) want.add('shift');
      turn = y > 0.7 && Math.abs(x) < 0.5 ? 2 : Math.abs(x) < 0.3 && y < 0.3 ? 0 : XR.turn === 2 ? 2 : 0;
      turnX = turn === 2 ? 0 : Math.sign(x) * Math.max(0, (Math.abs(x) - 0.15) / 0.85);
      if (gmenu) { turn = XR.turn === 2 ? 2 : 0; turnX = 0; }        // held down from before: no new half turn starts
    }
  }
  if (vmenu || (window.XRCAL && XRCAL.on)) { want.clear(); fire = false; turn = 0; turnX = 0; grab = false; }   // hands too: the game gets nothing (body calibration: its triggers step the poses, xrcal.js)
  XR.mode = mode; XR.turnX = turnX;
  // no send here: navTick sends every frame, with the facing and the crosshair of the same frame (xrPre, bcTick)
  for (const k of want) if (!XR.keys.has(k)) { XR.keys.add(k); fps.keys.add(k); fps.taps[k] = (fps.taps[k] || 0) + 1; }
  for (const k of [...XR.keys]) if (!want.has(k)) { XR.keys.delete(k); fps.keys.delete(k); }
  if (fire !== XR.fire) { XR.fire = fps.fire = fire; if (fire) fps.shots++; }
  if (turn !== XR.turn) {
    if (turn === 2 && !XR.camMode && !XR.qt) XR.qt = {t0: now, done: 0};
    XR.turn = turn;
  }
  if (XR_DEV && grab && !XR.shot.grip) { XR.shot.want = true; XR.shot.tag = 'grip'; }
  XR.shot.grip = grab;
}

// the held gun's world pose {pos, gq} from the right hand or controller, null when neither is tracked
function xrGunPose() {
  if (!XR.on || !renderer.xr.isPresenting) return null;
  const pos = new THREE.Vector3(), gq = new THREE.Quaternion(), W = xrJoint('right', 'wrist');
  if (W) {
    W.updateMatrixWorld(true);
    const wq = W.getWorldQuaternion(new THREE.Quaternion()), wp = W.getWorldPosition(new THREE.Vector3());
    gq.copy(wq).multiply(XR_GRIP.q);
    // the grip anchor in the wrist frame (mm = game units): the web, less the tang in the (scaled) gun frame
    const t = xrTang(VRB.gun && VRB.gun.userData.id).multiplyScalar(XR.gunS).applyQuaternion(XR_GRIP.q);
    pos.copy(wp).add(XR_GRIP.web.clone().sub(t).applyQuaternion(wq));
  } else {
    // a controller: the barrel along its pointer ray (where a Quest controller points) less XR_PITCH, the grip in the fist
    const T = xrCtl('right', false), P = xrCtl('right', true) || T;
    if (!T) return null;
    T.updateMatrixWorld(true); P.updateMatrixWorld(true);
    T.getWorldQuaternion(gq).multiply(XR_PQ);
    const fist = XR_FIST.clone().add(xrGunShift(VRB.gun && VRB.gun.userData.id)), pr = P.getWorldPosition(new THREE.Vector3());
    if (typeof xrHl2On === 'function' && xrHl2On()) xrHl2Q(gq, pr);   // the Half-Life 2 VR hold (xrhl2.js, experimental)
    else if (XR.fore.k > 1e-3) { const q2 = xrForeQ(gq, fist); if (q2) gq.slerp(q2, XR.fore.k); }
    pos.copy(pr).sub(fist.clone().multiplyScalar(XR.gunS).applyQuaternion(gq));
    const sh = XR.sh.k > 1e-3 ? xrShPose(gq, pr, fist) : null;
    if (sh) { gq.slerp(sh.gq, XR.sh.k); pos.lerp(sh.pos, XR.sh.k); }
    // the kick turns the gun about the grip; on the shoulder, about the shoulder (it stays on it)
    const sl = sh && sh.S.clone().sub(pos).applyQuaternion(gq.clone().invert());
    if (XR.rc.c > 1e-4) {
      gq.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), XR.rc.c));
      if (sl) pos.lerp(sh.S.clone().sub(sl.clone().applyQuaternion(gq)), XR.sh.k);
    }
    if (XR.rc.cb > 1e-4) {
      pos.add(new THREE.Vector3(0, 0, XR_RC_BACK * XR.rc.cb * (1 - 0.8 * XR.sh.k)).applyQuaternion(gq));
    }
  }
  return {pos, gq};
}
// bodycam.js bcTick: the gun from the right hand or controller instead of the hold (pos, gq, gz changed in place);
// returns the scale it is drawn at when it placed the gun (vrbody.js then leaves it where it is: no arm-reach pull;
// bodycam.js scales the muzzle's offset by it, so the barrel ray starts at the muzzle drawn), else false
function xrGun(G, pos, gq, gz) {
  const P = xrGunPose(); if (!P) return false;
  pos.copy(P.pos); gq.copy(P.gq);
  gz.set(0, 0, 1).applyQuaternion(gq);
  return XR.gunS;
}

function xrKick() {
  const id = VRB.gun && VRB.gun.userData.id, k = XR.cfg.recoil == null ? 1 : +XR.cfg.recoil;
  const G = typeof VRB_GUNS !== 'undefined' && VRB_GUNS[id], L = typeof XQH !== 'undefined' && XQH.side && XQH.side.left;
  const two = G && G.long ? Math.max(XR.fore.k, XR.sh.k) : (L && L.snap) || 0, st = 1 - two * (1 - (XR_RC_STAB[id] ?? 0.1));
  XR.rc.t = Math.min(XR_RC_MAX, XR.rc.t + (BC_KICK[id] || 0.1) * k * st);
  XR.rc.tb = Math.min(XR_RC_MAX, XR.rc.tb + (BC_KICK[id] || 0.1) * k);
}
// the fore-end line of the long gun in hand, gun frame (unscaled): {x, y} across, z from the back end to the muzzle
// The rocket launcher's own: under the tube (x 23, the tube's bottom y 74 less a fist) from just ahead of the trigger
// guard (front z -350) to before the muzzle's bell; its support point is the trigger group the right hand holds.
const XR_FORE_LINE = {7: {x: 23, y: 20, pz: -450, back: -380, front: -900}};
function xrForeLine() {
  const id = VRB.gun && VRB.gun.visible && VRB.gun.userData.id, G = typeof VRB_GUNS !== 'undefined' && VRB_GUNS[id];
  if (!G || !G.long || !G.support) return null;
  if (XR_FORE_LINE[id]) return Object.assign({}, XR_FORE_LINE[id]);
  const s = vrbGunLocal(G, G.support[0], G.support[1], 0);
  return {x: s[0], y: s[1], pz: s[2], back: s[2] + XR_FORE_BACK, front: vrbGunLocal(G, G.muzzle[0], G.muzzle[1], 0)[2]};
}
// the two-hand turn: gq (the right controller's) turned the least way so the fore-end line, at the left fist's distance
// from the right fist, points at the left fist; null with no long gun or no left controller
function xrForeQ(gq, fist) {
  const F = xrForeLine(), L = xrCtl('left', true), P = xrCtl('right', true) || xrCtl('right', false);
  if (!F || !L || !P) return null;
  L.updateMatrixWorld(true);
  const pl = XR.fore.lp && XR.cfg.euro !== false ? XR.rig.localToWorld(XR.fore.lp.clone()) : L.getWorldPosition(new THREE.Vector3());
  const u = pl.sub(P.getWorldPosition(new THREE.Vector3()));
  const D = u.length() / XR.gunS; if (D < 1) return null;
  const a2 = (F.x - fist.x) ** 2 + (F.y - fist.y) ** 2;
  const z = Math.max(F.front, Math.min(F.back, fist.z - Math.sqrt(Math.max(0, D * D - a2))));
  const w = new THREE.Vector3(F.x - fist.x, F.y - fist.y, z - fist.z).normalize().applyQuaternion(gq);
  return new THREE.Quaternion().setFromUnitVectors(w, u.normalize()).multiply(gq);
}
// once a frame: the left grip takes or lets go of the fore-end, eased (XR.fore.k: 0 one hand .. 1 both)
function xrForeTick(dt) {
  const F = xrForeLine(), L = xrCtl('left', true), i = XR.src.findIndex(s => s && s.handedness === 'left' && !s.hand);
  const gp = i >= 0 && XR.src[i].gamepad, sq = gp && gp.buttons[1] ? gp.buttons[1].value : 0;
  let on = false;
  if (F && L && !xrJoint('right', 'wrist')) {
    if (XR.fore.on) on = sq > XR_FORE_OFF;
    else if (sq > XR_FORE_ON) {
      // where the left fist is in the one-hand gun frame (the right controller's alone)
      const k0 = XR.fore.k; XR.fore.k = 0; const P = xrGunPose(); XR.fore.k = k0;
      if (P) {
        L.updateMatrixWorld(true);
        const l = L.getWorldPosition(new THREE.Vector3()).sub(P.pos).applyQuaternion(P.gq.clone().invert()).divideScalar(XR.gunS);
        on = XR.cfg.forePoint === false ? Math.hypot(l.x - F.x, l.y - F.y) * XR.gunS < XR_FORE_R && l.z <= F.back && l.z >= F.front
          : Math.hypot(l.x - F.x, l.y - F.y, l.z - F.pz) * XR.gunS < XR_FORE_PT;
      }
    }
  }
  if (L && (on || XR.fore.k > 1e-3)) {
    if (on && !XR.fore.on) XR.fore.eu = {};
    L.updateMatrixWorld(true); XR.rig.updateMatrixWorld(true);
    const c = XR.rig.worldToLocal(L.getWorldPosition(new THREE.Vector3())).multiplyScalar(100);     // rig metres -> cm
    XR.fore.lp = new THREE.Vector3().fromArray(xrEuro(XR.fore.eu || (XR.fore.eu = {}), c.toArray(), Math.max(1e-3, Math.min(0.1, dt)))).multiplyScalar(0.01);
  } else XR.fore.lp = null;
  XR.fore.on = on;
  XR.fore.k += ((on ? 1 : 0) - XR.fore.k) * (1 - Math.exp(-dt / XR_FORE_S));
  if (!on && XR.fore.k < 1e-3) XR.fore.k = 0;
}
// The rocket launcher on the shoulder (NOT THE GAME; user 2026-10-13: "rocket tube is put on the shoulder"). Brought to
// the shoulder (the tube's axis within XR_SH_ON mm of the top of the drawn body's right shoulder, raised by the tube's
// radius, and that point at least XR_SH_MIN gun units behind the fist, at most XR_SH_BACK past the tube's back end), the
// tube rests on it: one hand turns it about the fist so the axis runs through the shoulder (the controller keeps only
// the roll: the hand aims, as a stock does), both hands aim it from the shoulder to the left fist on the fore-end, the
// right fist slid along the tube to its controller. Lets go past XR_SH_OFF; eased over XR_SH_S s. Recoil pivots on the
// shoulder and the push-back is mostly taken by it. The tube (XR_SH_TUBE, gun frame, unscaled) from the model's own
// sections: x -28..74, y 74..174 all along z -920..440.
const XR_SH_TUBE = {7: {x: 23, y: 124, r: 50, back: 483}};
const XR_SH_TOP = [0.009, 0.047, -0.03];   // model metres from Upper_Arm_R: the shoulder mesh's top (y 1.478 at x -0.18..-0.21)
const XR_SH_ON = 120, XR_SH_OFF = 180, XR_SH_MIN = 100, XR_SH_BACK = 150, XR_SH_S = 0.1;
function xrShTube() { const id = VRB.gun && VRB.gun.visible && VRB.gun.userData.id; return XR_SH_TUBE[id] || null; }
// where vrbPose puts the top of the right shoulder this frame (it poses after the gun): the model's eye on the game's eye
// across the floor, the feet on the floor, turned to XR.bodyA, the torso leant by 0.3 of the pitch xrBodySrc gives it
function xrShoulderPt() {
  const RP = typeof VRB !== 'undefined' && VRB.restP; if (!RP || XR.bodyA == null) return null;
  const eye = xrBodyEye(camera.position.clone()), pp = typeof gvmPlayerPos === 'function' ? gvmPlayerPos() : null;
  const Y = new THREE.Vector3(0, 1, 0), yaw = -XR.bodyA, bs = vrbS(), E = new THREE.Vector3(...VRB_EYE).multiplyScalar(VRB_M * bs).applyAxisAngle(Y, yaw);
  const fw = new THREE.Vector3(-Math.sin(XR.bodyA), 0, Math.cos(XR.bodyA)), right = new THREE.Vector3().crossVectors(fw, Y);
  const T = RP.Torso.clone().multiplyScalar(bs).applyAxisAngle(Y, yaw);
  const P = RP.Upper_Arm_R.clone().add(new THREE.Vector3(...XR_SH_TOP).multiplyScalar(VRB_M)).multiplyScalar(bs).applyAxisAngle(Y, yaw);
  P.sub(T).applyAxisAngle(right, 0.3 * (XR.cfg.bodyFix === false ? 0.5 : XR_BODY_LEAN) * (XR.headP || 0)).add(T);
  P.y -= VRB.crouchDrop || 0;   // crouching: the hips went down by this last frame (vrbody.js vrbCrouch; the lean ignored)
  return P.add(new THREE.Vector3(eye.x - E.x, pp ? -pp[1] : camera.position.y - FPS_EYE, eye.z - E.z));
}
// the gun on the shoulder from the controller's turn gq0, the right grip point pr and the fist (gun frame); null when the
// fist is on the axis or the body is not there. S = the axis point resting on the shoulder.
function xrShPose(gq0, pr, fist) {
  const T = xrShTube(), Sh = T && xrShoulderPt(); if (!Sh) return null;
  const g = XR.gunS, S = Sh.add(new THREE.Vector3(0, T.r * g, 0));
  const u = S.clone().sub(pr), D = u.length() / g, a2 = (T.x - fist.x) ** 2 + (T.y - fist.y) ** 2;
  if (D * D <= a2 + 1) return null;
  const w = new THREE.Vector3(T.x - fist.x, T.y - fist.y, Math.sqrt(D * D - a2)).normalize().applyQuaternion(gq0);
  const q = new THREE.Quaternion().setFromUnitVectors(w, u.normalize()).multiply(gq0);
  const pos = pr.clone().sub(fist.clone().multiplyScalar(g).applyQuaternion(q));
  const F = XR.fore.k > 1e-3 && xrForeLine(), L = F && xrCtl('left', true);
  if (L) {
    L.updateMatrixWorld(true);
    const pl = XR.fore.lp && XR.cfg.euro !== false ? XR.rig.localToWorld(XR.fore.lp.clone()) : L.getWorldPosition(new THREE.Vector3());
    const v = pl.sub(S), D2 = v.length() / g, b2 = (F.x - T.x) ** 2 + (F.y - T.y) ** 2;
    if (D2 * D2 > b2 + 1) {
      const w2 = new THREE.Vector3(F.x - T.x, F.y - T.y, -Math.sqrt(D2 * D2 - b2)).normalize().applyQuaternion(gq0);
      const q2 = new THREE.Quaternion().setFromUnitVectors(w2, v.normalize()).multiply(gq0);
      const e = new THREE.Vector3(0, 0, 1).applyQuaternion(q2);
      const z1 = Math.max(fist.z + XR_SH_MIN, Math.min(T.back, fist.z - pr.clone().sub(S).dot(e) / g));
      const pos2 = S.clone().sub(new THREE.Vector3(T.x, T.y, z1).multiplyScalar(g).applyQuaternion(q2));
      q.slerp(q2, XR.fore.k); pos.lerp(pos2, XR.fore.k);
    }
  }
  return {gq: q, pos, S};
}
// once a frame: the tube comes onto the shoulder or leaves it, eased (XR.sh.k: 0 free .. 1 resting); tested on the gun
// the hands alone would hold
function xrShTick(dt) {
  const T = xrShTube(); let on = false;
  if (T && !xrJoint('right', 'wrist')) {
    const k0 = XR.sh.k; XR.sh.k = 0; const P = xrGunPose(); XR.sh.k = k0;
    const Sh = P && xrShoulderPt();
    if (Sh) {
      const l = Sh.add(new THREE.Vector3(0, T.r * XR.gunS, 0)).sub(P.pos).applyQuaternion(P.gq.clone().invert()).divideScalar(XR.gunS);
      const fz = XR_FIST.z + xrGunShift(VRB.gun.userData.id).z;
      XR.sh.d = Math.hypot(l.x - T.x, l.y - T.y) * XR.gunS; XR.sh.z = l.z;
      on = XR.sh.d < (XR.sh.on ? XR_SH_OFF : XR_SH_ON) && l.z > fz + XR_SH_MIN && l.z < T.back + XR_SH_BACK;
    }
  }
  XR.sh.on = on;
  XR.sh.k += ((on ? 1 : 0) - XR.sh.k) * (1 - Math.exp(-dt / XR_SH_S));
  if (!on && XR.sh.k < 1e-3) XR.sh.k = 0;
}
// VRExpansion's FBPEuroSmoothingFilter, per axis (f: the state, x: the raw point, dt s): the speed from the previous raw
// sample, low-passed at dcut; the point low-passed at min + slope x |speed|; alpha = 1 / (1 + 1 / (2 pi cutoff dt))
function xrEuro(f, x, dt) {
  const al = c => 1 / (1 + 1 / (2 * Math.PI * c * dt));
  if (!f.raw) { f.raw = x.slice(); f.out = x.slice(); f.dx = [0, 0, 0]; return f.out; }
  const ad = al(XR_EURO.dcut);
  for (let i = 0; i < 3; i++) {
    f.dx[i] += ad * ((x[i] - f.raw[i]) / dt - f.dx[i]);
    f.out[i] += al(XR_EURO.min + XR_EURO.slope * Math.abs(f.dx[i])) * (x[i] - f.out[i]);
    f.raw[i] = x[i];
  }
  return f.out;
}
function xrRecoil(dt) {
  const l = Math.min(dt * XR_RC_LERP, 1), d = Math.min(dt * XR_RC_DECAY, 1);
  XR.rc.c += (XR.rc.t - XR.rc.c) * l; XR.rc.t -= XR.rc.t * d;
  XR.rc.cb += (XR.rc.tb - XR.rc.cb) * l; XR.rc.tb -= XR.rc.tb * d;
  if (XR.rc.c < 1e-5 && XR.rc.t < 1e-5) XR.rc.c = XR.rc.t = 0;
  if (XR.rc.cb < 1e-5 && XR.rc.tb < 1e-5) XR.rc.cb = XR.rc.tb = 0;
}

// after the body is posed: no body in the headset (the arms do not follow the hands yet), the gun at real size
// Gun rumble (NOT THE GAME, user 2026-12-04 "add rumble for guns"): every round the game fires (GVM.B.shot rises, the
// frame it spends the round) pulses the gun hand's controller, harder and longer for the bigger guns; the two-handed
// ones (shotgun, bazooka, M79) pulse the support hand too, weaker. [strength 0..1, ms] per item id (XR_GUN_REAL_SRC).
const XR_RUMBLE = {0: [0.55, 45], 1: [0.55, 45], 2: [0.55, 45], 3: [0.5, 40], 4: [1, 110], 5: [0.85, 75], 6: [0.9, 80], 7: [1, 160], 8: [0.9, 90]};
// One buzz on a controller's gamepad (user 2026-12-07 "the controller Rumble doesn't work on vr"): Edge has no
// Gamepad.hapticActuators / pulse() at all (measured: 'hapticActuators' in Gamepad.prototype = false; the Quest Browser
// and Firefox have it), only Gamepad.vibrationActuator.playEffect. Both are tried; XR.hapt says which one the session's
// controllers offer ('pulse', 'effect' or 'none'; logged once, data\saves\vr_audio_log.json hapt).
function xrBuzz(gp, s, ms) {
  if (!gp) return false;
  const h = gp.hapticActuators && gp.hapticActuators[0];
  if (h && h.pulse) { XR.hapt = 'pulse'; try { h.pulse(s, ms); } catch (e) {} return true; }
  const v = gp.vibrationActuator;
  if (v && v.playEffect) {
    XR.hapt = 'effect';
    const ef = v.effects && v.effects.includes && !v.effects.includes('dual-rumble') && v.effects.includes('trigger-rumble') ? 'trigger-rumble' : 'dual-rumble';
    v.playEffect(ef, {duration: ms, strongMagnitude: s, weakMagnitude: s, leftTrigger: 0, rightTrigger: 0}).catch(e => { if (!XR.haptErr) { XR.haptErr = String(e); console.warn('[xr] rumble', e); } });
    return true;
  }
  if (!XR.hapt) { XR.hapt = 'none'; console.warn('[xr] this browser gives the VR controllers no rumble (no hapticActuators, no vibrationActuator)'); }
  return false;
}
function xrRumble() {
  const B = typeof GVM !== 'undefined' && (GVM.P || GVM.B); if (!B) return;
  const n = B.shot | 0, was = XR.rmbShot; XR.rmbShot = n;
  if (was == null || n <= was || XR.cfg.rumble === false || XR.idle) return;
  const id = B.wpn >= 0 ? B.wpn : 0, r = XR_RUMBLE[id] || XR_RUMBLE[0], two = id === 4 || id === 7 || id === 8;
  const ses = renderer.xr.getSession && renderer.xr.getSession(); if (!ses) return;
  for (const src of ses.inputSources) {
    if (src.hand || !src.gamepad) continue;
    if (src.handedness === 'right') xrBuzz(src.gamepad, r[0], r[1]);
    else if (src.handedness === 'left' && two) xrBuzz(src.gamepad, r[0] * 0.6, r[1]);
  }
}
function xrPost() {
  if (XR.on) try { xrRumble(); } catch (e) {}
  if (!XR.on || !renderer.xr.isPresenting) return;
  const now = performance.now(), dt = Math.min(0.1, Math.max(0, (now - (XR.tPost || now)) / 1000)); XR.tPost = now;
  xrRecoil(dt);
  // every frame, not only at the start (2026-12-03, Quest v7: the level set in xrEnter did not hold, measured 0 in play;
  // set again live it stayed 1 and 7/4 went from 28.8 to 51.1 fps)
  xrFoveation();
  if (!(typeof xrHl2Tick === 'function' && xrHl2Tick(dt))) xrForeTick(dt);
  xrShTick(dt);
  const held = !!(XR.idle || xrJoint('right', 'wrist') || xrCtl('right', false));   // idle: the gun at real size in the hanging hand
  if (VRB.gun) { VRB.gun.scale.setScalar(held ? XR.gunS : 1); VRB.gun.updateMatrixWorld(true); }
  if (typeof xqhTick === 'function') xqhTick();          // the hand models first: the arms reach their wrists
  xrArms(dt);
  const ref = renderer.xr.getReferenceSpace(), vp = XR.frame && ref ? XR.frame.getViewerPose(ref) : null;
  if (vp) {
    const hp = new THREE.Vector3(), hq = new THREE.Quaternion();
    new THREE.Matrix4().fromArray(vp.transform.matrix).decompose(hp, hq, new THREE.Vector3());
    xrWatch(hp, hq, dt);
  }
  xrShells(now, dt);
  if (XR.cfg.body === false && VRB.grp) VRB.grp.visible = false;
  if (XR_DEV && now - XR.cmd.t > 2000 && !XR.cmd.busy) {
    XR.cmd.t = now; XR.cmd.busy = true;
    fetch('xrcmd.json?t=' + Date.now(), {cache: 'no-store'}).then(r => r.ok ? r.json() : null).then(j => {
      XR.cmd.busy = false;
      if (j && j.id !== XR.cmd.id) { XR.cmd.id = j.id; xrCmd(j); }
    }, () => { XR.cmd.busy = false; });
  }
  // a gun without the slide clip has no heard-shot moment (vrbody.js vrbSlide): its tracer leaves with the drawn round
  const shot = typeof GVM !== 'undefined' && GVM.B ? GVM.B.shot | 0 : null, ud = VRB.gun && VRB.gun.userData;
  if (shot !== null && XR.lastShot !== null && shot > XR.lastShot && !(ud && ud.fire && ud.rearT)) xrTracer(now);
  XR.lastShot = shot;
  xrTracers(now);
}

// The round made visible (NOT THE GAME; user 2026-10-13: "draw the projectile that flies away, so I can see where I'm
// shooting", then "based on the game's sprite effect imitating the bullet flying ... so I hit things"). The game's round is
// a world billboard at the crosshair point that shrinks over three game frames, as if flying away: object-list record
// flag 0x140E, CLUT 0x7B58, half size 30, pictures (u,v 8x8) 24,176 > 32,176 > 40,176, a bright dot, a small red dot, a
// speck (measured 0/0, 8 shots in 8 directions, wall or not, 2026-10-13; vrbody.js vrbFlashBoard draws that record at
// the barrel's end in the headset). Here its first picture flies: stretched along the flight into a ribbon XR_TR_LEN long
// that faces the eye, the unstretched dot its head, leaving the muzzle at XR_TR_SPEED (a real 9 mm round, ~360 m/s, would
// cross a room in two headset frames) along the barrel ray to the point bodycam.js found it meets (BC.dotM, where the
// game's own hit test lands); there the game's three pictures play at its size, one game frame each.
// (The 24x24 / 16x16 bursts of the same CLUT, 112,136 > 136,136 > 0,152, are another effect: not seen on these shots.)
const XR_TR_SPEED = 90000, XR_TR_LEN = 600, XR_TR_W = 30, XR_TR_HEAD = 40, XR_TR_FRAME = 1000 / 30;
const XR_TR_PICS = ['24,176,8,8,31576,25', '32,176,8,8,31576,25', '40,176,8,8,31576,25'];
// the game's round pictures (gamevm.js gvmBoards keeps them in GVM.btex once the worker has sent them) and its board size
function xrRoundTex(i) { return typeof GVM !== 'undefined' && GVM.btex && GVM.btex.get(XR_TR_PICS[i]) || null; }
function xrRoundBoard() {
  const L = typeof GVM !== 'undefined' && GVM.B && GVM.B.boards;
  for (const b of L || []) if (XR_TR_PICS.includes(b.key)) return (XR.flB = b);
  return XR.flB || null;
}
function xrTracer(now) {
  if (!XR.on || !renderer.xr.isPresenting) return;
  xrKick();
  const gun = VRB.gun, S = VRB.src;
  if (!gun || !gun.visible || !S || !S.gun || !S.gun.held || !BC.dotM) return;
  const G = VRB_GUNS[gun.userData.id] || VRB_GUNS[0];
  gun.updateMatrixWorld(true);
  const m = gun.localToWorld(new THREE.Vector3(...vrbGunLocal(G, G.muzzle[0], G.muzzle[1], 0)));
  const P = BC.dotM.position.clone(), d = P.clone().sub(m), dist = d.length();
  if (dist < 1) return;
  d.divideScalar(dist);
  // before the worker has sent the flash picture (the first shot of a session) the streak is a plain additive glow
  const tex = xrRoundTex(0), add = () => ({map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false});
  if (!XR.trG) XR.trG = new THREE.PlaneGeometry(1, 1);                 // x along the flight, y across
  const mesh = new THREE.Mesh(XR.trG, new THREE.MeshBasicMaterial(Object.assign(add(), {color: tex ? 0xffffff : 0xffd890, side: THREE.DoubleSide})));
  mesh.matrixAutoUpdate = false; mesh.renderOrder = 5; mesh.frustumCulled = false; mesh.userData.vrb = true; mesh.visible = false;
  const head = new THREE.Sprite(new THREE.SpriteMaterial(Object.assign(add(), {color: tex ? 0xffffff : 0xfff0c0})));
  head.scale.setScalar(XR_TR_HEAD); head.renderOrder = 5; head.userData.vrb = true; head.visible = false;
  scene.add(mesh); scene.add(head);
  XR.tracers.push({mesh, head, m, d, dist, t0: now, hit: !!BC.hit, flash: null});
}
function xrTracers(now) {
  if (!XR.tracers.length) return;
  const eye = XR.cam ? XR.cam.getWorldPosition(new THREE.Vector3()) : null, h = new THREE.Vector3(), a = new THREE.Vector3(), n = new THREE.Vector3(), L = new THREE.Vector3();
  for (let i = XR.tracers.length - 1; i >= 0; i--) {
    const T = XR.tracers[i], s = (now - T.t0) / 1000 * XR_TR_SPEED;
    if (s < T.dist) {
      const len = Math.max(1, Math.min(XR_TR_LEN, s));
      h.copy(T.m).addScaledVector(T.d, s);
      // the ribbon's width runs across the flight and across the line to the eye, so it is never seen edge-on
      a.crossVectors(T.d, eye ? L.copy(h).sub(eye) : L.set(0, 1, 0));
      if (a.lengthSq() < 1e-9) a.set(0, 1, 0).cross(T.d);
      a.normalize(); n.crossVectors(T.d, a);
      T.mesh.matrix.makeBasis(L.copy(T.d).multiplyScalar(len), a.multiplyScalar(XR_TR_W), n);
      T.mesh.matrix.setPosition(h.clone().addScaledVector(T.d, -len / 2)); T.mesh.matrixWorldNeedsUpdate = true; T.mesh.visible = true;
      T.head.position.copy(h); T.head.visible = true;
      continue;
    }
    // arrived: the streak is gone; where it met something the game's three pictures play (none when it flew off into nothing)
    if (T.mesh.parent) { scene.remove(T.mesh); T.mesh.material.dispose(); scene.remove(T.head); T.head.material.dispose(); }
    if (!T.hit) { XR.tracers.splice(i, 1); continue; }
    if (!T.flash) {
      const b = xrRoundBoard(), tex = xrRoundTex(0);
      T.flash = new THREE.Sprite(new THREE.SpriteMaterial({map: tex, color: tex ? 0xffffff : 0xfff0c0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false}));
      T.flash.position.copy(T.m).addScaledVector(T.d, T.dist - 15); T.flash.userData.vrb = true; T.flash.renderOrder = 5; scene.add(T.flash);
      T.flash.scale.set(b ? b.hw * 2 : 60, b ? b.hh * 2 : 60, 1); T.ta = now; T.pic = 0;
    }
    const f = Math.floor((now - T.ta) / XR_TR_FRAME);
    if (f >= XR_TR_PICS.length) { scene.remove(T.flash); T.flash.material.dispose(); XR.tracers.splice(i, 1); continue; }
    const tx = xrRoundTex(f);
    if (f !== T.pic && tx) { const M = T.flash.material; T.pic = f; if (!M.map) { M.needsUpdate = true; M.color.setHex(0xffffff); } M.map = tx; }
  }
}
{ const t0 = window.tyModTick; window.tyModTick = function () { xrPre(); if (t0) t0(); xrPost(); }; }

// The left eye as the headset showed it: the session's framebuffer resolved (it may be multisampled) into one of the
// same size, scaled into a small one, read back and posted as a JPEG with what the frame was (serve_xr.py /xrshot).
// (XR_DIAG) why the black cover may not hide the room: the cover's chain of parents, its distance from the eye that drew
// this frame against that eye's near/far planes, its world scale, and whether it sits inside the eye's view
function xrOccDiag() {
  const H = XR.hud, Lc = XR.lastCv && XR.lastCv.cameras && XR.lastCv.cameras[0];
  if (!H || !Lc) return null;
  let o = H.fade, chain = [];
  while (o) { chain.push((o.type || '?') + ':' + (o.visible ? 1 : 0)); o = o.parent; }
  const m = (Lc.userData.pRaw || Lc.projectionMatrix).elements, k = Lc.userData.pRaw ? VRB_M : 1, near = m[14] / (m[10] - 1) * k, far = m[14] / (m[10] + 1) * k;
  const e = new THREE.Vector3().setFromMatrixPosition(Lc.matrixWorld), f = new THREE.Vector3().setFromMatrixPosition(H.fade.matrixWorld);
  const pc = f.clone().applyMatrix4(Lc.matrixWorldInverse).applyMatrix4(Lc.projectionMatrix);
  const ws = new THREE.Vector3().setFromMatrixScale(H.fade.matrixWorld);
  return {chain, near: +near.toFixed(2), far: +far.toFixed(0), dist: +e.distanceTo(f).toFixed(1), ndc: pc.toArray().map(v => +v.toFixed(2)),
    ws: +ws.x.toFixed(1), eye: e.toArray().map(Math.round), cam: camera.position.toArray().map(Math.round), so: scene.overrideMaterial ? 1 : 0,
    side: H.fade.material.side, rq: H.fade.quaternion.toArray().map(v => +v.toFixed(2))};
}
// The desktop mirror (user 2026-11-25: "Why is my desktop view and VR view are not the same? Why are they not in sync?").
// While a session presents, three draws only into the headset's framebuffer and the page canvas keeps the last frame from
// before the session (the church in the viewer's orbit view). XR_MIRROR_MS apart, the left eye's view (its pose, the
// page's aspect, 70 degrees across) is drawn into a texture and from it onto the canvas's own framebuffer, so
// the desktop shows what the headset shows. No read-back. Off with XR.cfg.mirror = false.
const XR_MIRROR_MS = 33;
function xrMirror(now) {
  if (now - (XR.mirT || 0) < (typeof xrSteadyMs === 'function' ? xrSteadyMs(XR_MIRROR_MS) : XR_MIRROR_MS)) return;
  const Lc = XR.lastCv && XR.lastCv.cameras && XR.lastCv.cameras[0], cv = renderer.domElement, gl = renderer.getContext();
  if (!Lc || typeof WebGL2RenderingContext === 'undefined' || !(gl instanceof WebGL2RenderingContext)) return;
  const cw = cv.clientWidth, ch = cv.clientHeight; if (!cw || !ch || !cv.width || !cv.height) return;
  XR.mirT = now;
  const w = Math.min(cw, 1280), h = Math.max(1, Math.round(ch * w / cw));
  if (!XR.mrt || XR.mrt.width !== w || XR.mrt.height !== h) { if (XR.mrt) XR.mrt.dispose(); XR.mrt = new THREE.WebGLRenderTarget(w, h, {stencilBuffer: true}); }   // the fire boards' room-surface mask (otlBoard stencil 1): with no stencil the twin passed everywhere and the crash-site flames drew over everything on the PC (user 2026-12-07)
  // near/far from the eye's projection as the headset gave it (pRaw, metres) times VRB_M: the projection three draws
  // with is P x S(1/VRB_M) (xrUnits), whose terms gave near 0.04 / far 0 game units, a depth buffer with no precision
  // (user 2026-11-25: "the desktop copy has issues with the drawing order of my hands and gun. I can see the flames being
  // drawn over the hands")
  const m = (Lc.userData.pRaw || Lc.projectionMatrix).elements, k = Lc.userData.pRaw ? VRB_M : 1, c = XR.mcam || (XR.mcam = new THREE.PerspectiveCamera());
  c.fov = 70; c.aspect = w / h; c.near = m[14] / (m[10] - 1) * k; c.far = m[14] / (m[10] + 1) * k; c.updateProjectionMatrix();
  XR.mirDbg = {m10: m[10], m14: m[14], k, raw: !!Lc.userData.pRaw, near: c.near, far: c.far, w, h};
  const Mw = typeof xrSteady === 'function' ? xrSteady(Lc.matrixWorld, now) : Lc.matrixWorld;   // xrsteady.js: the smoothed eye (NOT THE GAME)
  c.matrixAutoUpdate = false; c.matrix.copy(Mw); c.matrixWorld.copy(Mw); c.matrixWorldInverse.copy(Mw).invert();
  const prev = renderer.getRenderTarget(), ac = renderer.autoClear;
  renderer.setRenderTarget(XR.mrt); renderer.autoClear = true;
  try { renderer.render(scene, c); } finally { renderer.setRenderTarget(prev); renderer.autoClear = ac; }
  // onto the canvas: a full-screen quad drawn by three into the page's own framebuffer (an antialiased canvas cannot be
  // blitted into: GL_INVALID_OPERATION), with the session's framebuffer put back after it
  const s = renderer.xr.getSession(), BL = s && s.renderState.baseLayer; if (!BL || !XR.r0 || !renderer.state.bindXRFramebuffer) return;
  if (!XR.mq) {
    const sc = new THREE.Scene(), q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({depthTest: false, depthWrite: false, toneMapped: false}));
    q.frustumCulled = false; sc.add(q); XR.mq = {sc, q, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)};
  }
  XR.mq.q.material.map = XR.mrt.texture;
  renderer.state.bindXRFramebuffer(null); renderer.xr.enabled = false; renderer.autoClear = true;   // three r128: the state's XR framebuffer is what a null target binds
  try { XR.r0(XR.mq.sc, XR.mq.cam); } finally { renderer.xr.enabled = true; renderer.autoClear = ac; renderer.state.bindXRFramebuffer(BL.framebuffer); }
}
function xrGrab() {
  XR.shot.want = false;
  const gl = renderer.getContext(), s = renderer.xr.getSession(), BL = s && s.renderState.baseLayer;
  if (!BL || typeof WebGL2RenderingContext === 'undefined' || !(gl instanceof WebGL2RenderingContext)) return;
  const W = BL.framebufferWidth, H = BL.framebufferHeight, ew = W >> 1, ow = Math.min(1024, ew), oh = Math.round(H * ow / ew);
  const fbo = (w, h) => {
    const f = gl.createFramebuffer(), r = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, r);
    return f;
  };
  // (XR_DIAG) the session's framebuffer cannot be blitted here (GL_INVALID_OPERATION 1282 on Quest Link: another format),
  // so the left eye is drawn again into a texture from the eye camera three used this frame: exactly what was drawn
  let px = new Uint8Array(ow * oh * 4);
  const Lc = XR.lastCv && XR.lastCv.cameras && XR.lastCv.cameras[0];
  if (Lc) {
    const c2 = XR.gcam || (XR.gcam = new THREE.PerspectiveCamera());
    c2.matrixAutoUpdate = false; c2.matrix.copy(Lc.matrixWorld); c2.matrixWorld.copy(Lc.matrixWorld); c2.matrixWorldInverse.copy(Lc.matrixWorldInverse);
    c2.projectionMatrix.copy(Lc.projectionMatrix); c2.projectionMatrixInverse.copy(Lc.projectionMatrixInverse);
    if (!XR.grt || XR.grt.width !== ow) XR.grt = new THREE.WebGLRenderTarget(ow, oh);
    const prev = renderer.getRenderTarget(), ac = renderer.autoClear;
    renderer.setRenderTarget(XR.grt); renderer.autoClear = true;
    try { renderer.render(scene, c2); renderer.readRenderTargetPixels(XR.grt, 0, 0, ow, oh, px); }
    finally { renderer.setRenderTarget(prev); renderer.autoClear = ac; }
  }
  const err = gl.getError();
  const ft = XR.ft.slice().sort((a, b) => a - b), q = k => ft.length ? +ft[Math.min(ft.length - 1, Math.floor(ft.length * k))].toFixed(1) : null;
  const info = {n: ++XR.shot.n, tag: XR.shot.tag, t: new Date().toISOString(), gl_error: err, fb: [W, H], img: [ow, oh],
    frame_ms: {p50: q(0.5), p90: q(0.9), max: q(0.999)}, mode: XR.mode, fps: {g: fps.g, p: +fps.p.toFixed(3), on: fps.on},
    gun: VRB.gun ? VRB.gun.position.toArray().map(Math.round) : null, trig: XR.trig.log.slice(-100), pads: XR.pads,
    snd: typeof VRB_SND !== 'undefined' ? VRB_SND.n : null};
  // the frame's cost since the last shot, ms per drawn frame: the XR draw (both eyes) and each timed section (XR_PERF_FN);
  // msg = the game worker's messages (applying its frames); the game's own speed (frames a second, 30 in play)
  {
    const P = XR.perf, n = Math.max(1, P.n), sec = {}, tn = performance.now(), B = typeof GVM !== 'undefined' ? GVM.B : null;
    for (const k of Object.keys(P.t).sort((a, b) => P.t[b] - P.t[a])) sec[k] = +(P.t[k] / n).toFixed(2);
    info.perf = {frames: P.n, render: +(P.rt / n).toFixed(2), msg: +(P.msg / n).toFixed(2), sec, calls: Math.round(P.calls / n),
      tris: Math.round(P.tris / n), geo: renderer.info.memory.geometries, tex: renderer.info.memory.textures,
      progs: renderer.info.programs ? renderer.info.programs.length : null};
    info.game = B ? {fps: P.gf != null && tn > P.gt ? +((B.frames - P.gf) * 1000 / (tn - P.gt)).toFixed(1) : null,
      ms: B.ms != null ? +(+B.ms).toFixed(1) : null, pms: B.pms, room: B.stage + '/' + B.room,
      actors: typeof evActors !== 'undefined' ? evActors.filter(a => a.o && a.o.visible).length : null} : null;
    const A = typeof GVM !== 'undefined' && GVM.au;
    info.audio = A ? {state: A.ctx ? A.ctx.state : null, node: !!A.node, stat: A.stat || null} : null;
    info.envl = typeof ENVL !== 'undefined' ? {on: ENVL.on, opts: ENVL_OPTS.filter(id => envOpt(id))} : null;
    info.body = xrBodyOn(); info.cmd = XR.cmd.id; info.cfg = XR.cfg; info.ffr = 'fixedFoveation' in BL ? BL.fixedFoveation : null; info.ldb = !!THREE.ShaderChunk.logdepthbuf_fragment; info.depthBits = XR_LD.bits; info.prate = xrPoseGate() ? 'game' : 'display'; info.ovcut = typeof ENV_OV_CUT !== 'undefined' ? ENV_OV_CUT : null; info.pshb = typeof ENV_PSH_BAKE !== 'undefined' ? ENV_PSH_BAKE : null; info.winm = typeof WINL_MASK !== 'undefined' ? WINL_MASK : null;
    // actor shadow overlays (fps.js envShadowScissor): draws per frame and the share of the eye each one shades
    const SS = typeof envShadowScissor === 'function' && envShadowScissor.st;
    if (SS) { info.perf.shOver = {draws: +(SS.n / n).toFixed(1), area: SS.n ? +(SS.area / SS.n).toFixed(3) : null}; SS.n = SS.area = 0; }
    P.t = {}; P.n = 0; P.rt = P.calls = P.tris = P.msg = 0; P.gf = B ? B.frames : null; P.gt = tn;
  }
  try {
    const r3 = v => v.toArray().map(x => Math.round(x)), wp = o => r3(o.getWorldPosition(new THREE.Vector3()));
    const B = typeof GVM !== 'undefined' ? GVM.P || GVM.B : null, H = XR.hud, cov = document.getElementById('appCover');
    info.diag = {cam: r3(camera.position), camQ: camera.quaternion.toArray().map(v => +v.toFixed(3)), rig: r3(XR.rig.position), rigS: +XR.rig.scale.x.toFixed(1),
      xrcam: wp(XR.cam), refType: renderer.xr.getReferenceSpace && renderer.xr.getReferenceSpace() ? (XR.refType || null) : null, pre: XR.dg || null,
      fade: H ? [H.fade.visible, +H.fade.material.opacity.toFixed(2), H.fade.material.color.getHexString()] : null, panel: H ? H.panel.visible : null, panelP: H ? H.panel.position.toArray().map(v => +v.toFixed(2)) : null, lockWhy: H && H.lock ? H.lock.why : null, occ: xrOccDiag(), eye: {fix: XR.eyeFix || 0, d: XR.eyeD || 0, fixW: XR.eyeFixW || 0, dW: XR.eyeDW || 0, miss: XR.eyeMiss || 0, camPar: XR.cam && XR.cam.parent === XR.rig ? 'rig' : XR.cam && XR.cam.parent ? XR.cam.parent.type : null},
      cover: cov ? getComputedStyle(cov).display : null, gvm: typeof GVM !== 'undefined' ? {on: GVM.on, loading: !!GVM.loading, movie: !!GVM.movie, door: !!GVM.door} : null,
      B: B ? {title: B.title, demo: !!B.demo, trans: B.trans, menu: B.menu, room: B.stage + '/' + B.room, own: !!(B.cam && B.cam.own), x: B.x, y: B.y, z: B.z} : null,
      model: typeof cur !== 'undefined' && cur && cur.d ? cur.d.id : null, pwHold: typeof PW !== 'undefined' ? PW.hold : null, near: camera.near, lv: !!(window.LV && LV.open)};
  } catch (e) { info.diagErr = String(e); }
  const cv = document.createElement('canvas'); cv.width = ow; cv.height = oh;
  const g2 = cv.getContext('2d'), im = g2.createImageData(ow, oh);
  for (let y = 0; y < oh; y++) im.data.set(px.subarray((oh - 1 - y) * ow * 4, (oh - y) * ow * 4), y * ow * 4);
  g2.putImageData(im, 0, 0);
  cv.toBlob(b => {
    if (!b) return;
    const fd = new FormData(); fd.append('info', JSON.stringify(info)); fd.append('img', b, 'shot.jpg');
    if (XR_DEV) { fetch('/xrshot', {method: 'POST', body: fd}).catch(() => {}); return; }
    const nm = 'xrdiag_' + String(info.n % 20).padStart(2, '0'), put = (u, body) => fetch('/memcards/export/' + u, {method: 'PUT', body}).catch(() => {});
    put(nm + '.jpg', b); put(nm + '.json', JSON.stringify(info));
  }, 'image/jpeg', 0.85);
}

// the draw: the game camera's pass goes through the headset's camera; full-screen passes are skipped
{
  const r0 = renderer.render.bind(renderer);
  XR.r0 = r0;
  renderer.render = (sc, cam) => {
    if (!XR.on || !renderer.xr.isPresenting) return r0(sc, cam);
    if (cam === camera) {
      const P = XR.perf, t = performance.now();
      r0(sc, XR.cam);
      P.rt += performance.now() - t; P.n++; P.calls += renderer.info.render.calls; P.tris += renderer.info.render.triangles;
      if (XR.shot.want) try { xrGrab(); } catch (e) { console.warn('xr shot', e); }
      // not on a standalone headset (Quest Browser): nothing shows the page canvas there, and the mirror was a third
      // scene render every other frame (2026-12-03, 7/0: 66 -> 71 fps with it off)
      if (XR.cfg.mirror !== false && !/OculusBrowser|Quest/.test(navigator.userAgent)) try { xrMirror(t); } catch (e) { if (!XR.mirErr) { XR.mirErr = 1; console.warn('xr mirror', e); } }
      return;
    }
    if (renderer.getRenderTarget() === null) return;
    renderer.xr.enabled = false;
    try { r0(sc, cam); } finally { renderer.xr.enabled = true; }
  };
  const g0 = renderer.xr.getCamera.bind(renderer.xr);
  renderer.xr.getCamera = c => { const cv = g0(c); if (XR.on) { xrEyes(cv); xrUnits(cv); XR.lastCv = cv; } return cv; };
}

// The viewer's depth buffer is logarithmic (viewer.js: the desktop camera's far is 1e9), so every shader writes
// gl_FragDepth, and a shader that writes depth turns off early-Z for its draw (on the Quest's tiled GPU also the low-
// resolution Z pass): every hidden layer of the room is shaded in full, the actor-shadow overlay's costly shader too. In
// the headset the depth range is the session's (0.02 .. 5000 m: 0.3 mm steps at 10 m in 24 bits), so it is linear there
// once the XR framebuffer reports >= 24 depth bits (read on the first frame; 16 bits would be 7.6 cm steps at 10 m: then it
// stays logarithmic). cfg.ldb true = logarithmic in VR anyway (the A/B). Measured on the desktop GPU (GTX 1050 Ti) at
// one Quest 2 eye, 1440 x 1584, room 0/0 with two shadowed zombies: 19.3 / 27.9 / 21.6 ms logarithmic -> 5.0 / 4.1 /
// 7.3 ms linear in three views; 0.003-0.057 % of pixels differ (edge pixels where pews meet). The switch: three r128 fixes
// logarithmicDepthBuffer when the renderer is made, so the two logdepthbuf chunks are emptied (the defines stay, inert)
// and renderer.gammaFactor nudged (part of every program's cache key, used only by GammaEncoding, which nothing uses),
// and each material drawn after a switch is marked needsUpdate once (renderBufferDirect wrapped: three only looks the
// program up again when the material's version changes, so the key alone recompiled nothing). Each material compiles
// once more with the chunks as they are; both versions stay cached, so switching back costs only the lookups.
const XR_LD = {on: true, k: 0, bits: null};
function xrLdWant() { return !(XR.on && XR.cfg.ldb !== true && XR_LD.bits >= 24); }
function xrLogDepth(on) {
  if (!XR_LD.v) {
    Object.assign(XR_LD, {v: THREE.ShaderChunk.logdepthbuf_vertex, f: THREE.ShaderChunk.logdepthbuf_fragment, g: renderer.gammaFactor});
    const rbd = renderer.renderBufferDirect;
    renderer.renderBufferDirect = function (c, sc, g, m, o, gr) {
      if (m && (m.userData.ldk || 0) !== XR_LD.k) { m.userData.ldk = XR_LD.k; m.needsUpdate = true; }
      return rbd.call(this, c, sc, g, m, o, gr);
    };
  }
  if (XR_LD.on === on) return on;
  XR_LD.on = on; XR_LD.k++;
  THREE.ShaderChunk.logdepthbuf_vertex = on ? XR_LD.v : '';
  THREE.ShaderChunk.logdepthbuf_fragment = on ? XR_LD.f : '';
  renderer.gammaFactor = on ? XR_LD.g : XR_LD.g + 1e-4;
  return on;
}
// The limbs, their normals and the actor shadow maps at the game's rate in the headset (gamevm.js gvmBlend, fps.js
// envShadow): the game makes a frame every 2 VBlanks (30 fps) and the page drew the blended pose again at 72-90 Hz. Each
// actor is posed once per drawn game-frame pair, at its middle, and holds until the next; its root (place, facing) still
// moves every display frame, so the motion stays smooth and only the limbs step at 30 fps, as on the console. A lamp
// shadow follows at the same rate (at most one game frame, 33 ms, behind). cfg.prate 'display' = every display frame
// (the A/B); XR_PRATE_TEST = true turns it on outside the headset for desktop measurements. Shots report prate.
let XR_PRATE_TEST = false;
function xrPoseGate() { return XR_PRATE_TEST === true || !!(XR.on && renderer.xr.isPresenting && XR.cfg.prate !== 'display'); }
const XR_FFR = 1;
function xrFoveation() {
  const s = renderer.xr.getSession(), BL = s && s.renderState.baseLayer;
  if (!BL || !('fixedFoveation' in BL)) return null;
  const v = XR.cfg.ffr == null ? XR_FFR : Math.max(0, Math.min(1, +XR.cfg.ffr));
  if (BL.fixedFoveation !== v) BL.fixedFoveation = v;
  return BL.fixedFoveation;
}

function xrStartGame() {
  // the body on, the enhanced lighting off: the game's own lighting, for the frame rate (user 2026-10-13: "we will want
  // the game without enhanced lighting to save the frame rate"; it was on before). Key L still turns it on.
  for (const [id, on] of [['bodycam', true], ['envLight', false]]) {
    const c = document.getElementById(id);
    if (c && c.checked !== on) { c.checked = on; c.dispatchEvent(new Event('change', {bubbles: true})); }
  }
  if (fps.on) return;
  if (window.GS_APP) { if (window.appStartGame) appStartGame(); return; }   // the app: its own start (vrapp.js)
  document.dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyG', key: 'g', bubbles: true}));
  setTimeout(() => document.dispatchEvent(new KeyboardEvent('keydown', {code: 'Enter', key: 'Enter', bubbles: true})), 1500);
}

// The game's sound in the headset (user 2026-10-13: "no sound"): gamevm.js makes its AudioContext on the first sound
// and wakes it on pointerdown / keydown, neither of which an immersive session sends, and the game starts after Enter VR
// (xrStartGame), outside the click. So the context is made here, inside the click, and resumed on select / squeeze.
function xrAudioWake() {
  if (typeof GVM === 'undefined' || typeof gvmAudio !== 'function') return;
  if (!GVM.au) gvmAudio(new Int16Array(0));                      // as sound.js does: the node attaches to the worker when it exists
  const A = GVM.au; if (A && A.ctx && A.ctx.state !== 'running' && !(typeof GVM_PAUSE !== 'undefined' && (GVM_PAUSE.on || GVM_PAUSE.menu))) A.ctx.resume().catch(() => {});
}
// viewer/xrcmd.json {id, set: {checkbox id: bool}, cfg: {hud, body, recoil, ffr, shsc, euro, ldb (true = log depth),
// prate ('display' = limbs and shadows every display frame, xrPoseGate), ovcut (false = the window / candle light overlays
// draw the whole room, fps.js ENV_OV_CUT), pshb (false = the prop shadows and the candles per pixel, not from the bakes,
// fps.js ENV_PSH_BAKE), winm (false = the window light's actor mask off, its rectangles alone, fps.js WINL_MASK)}}:
// applied once per new id (measuring in the headset)
// cfg.shsc false turns the actor-shadow overlay's scissor off (fps.js ENV_SH_SCISSOR) for an A/B of what it saves
function xrCmd(j) {
  for (const [id, v] of Object.entries(j.set || {})) {
    const c = document.getElementById(id);
    if (c && c.type === 'checkbox' && c.checked !== !!v) { c.checked = !!v; c.dispatchEvent(new Event('change', {bubbles: true})); }
  }
  Object.assign(XR.cfg, j.cfg || {});                            // body back on: vrbTick shows it again next frame
  xrFoveation();
  if (typeof ENV_SH_SCISSOR !== 'undefined') ENV_SH_SCISSOR = XR.cfg.shsc !== false;
  if (typeof ENV_OV_CUT !== 'undefined') ENV_OV_CUT = XR.cfg.ovcut !== false;
  if (typeof ENV_PSH_BAKE !== 'undefined') ENV_PSH_BAKE = XR.cfg.pshb !== false;
  if (typeof WINL_MASK !== 'undefined') WINL_MASK = XR.cfg.winm !== false;
  xrLogDepth(xrLdWant());
}

function xrStep(t) { const d = document.getElementById('appStartVr'); if (d) d.textContent = t; console.log('[xr] ' + t); }
async function xrEnter() {
  if (XR.on) return;
  XR.tm = {click: performance.now()};   // the VR start's timings (VR log tm): click, session granted, view set, first frame
  xrAudioWake();
  let s;
  try {
    xrStep('VR 1/3: asking the browser for a VR session...');
    const hands = (() => { try { return localStorage.getItem('xrHandsOn') === '1'; } catch (e) { return false; } })();
    s = await navigator.xr.requestSession('immersive-vr', {optionalFeatures: hands ? ['local-floor', 'hand-tracking'] : ['local-floor']});
  } catch (e) { XR.btn.textContent = 'VR failed: ' + e.message; return; }
  XR.tm.granted = performance.now() - XR.tm.click;
  xrStep('VR 2/3: session granted, preparing the picture for the headset...');
  // three.js runs its frame loop on the session; keep each XRFrame for the head pose (r128 has no getFrame), and the
  // frame intervals for the screenshots' notes
  const raf = s.requestAnimationFrame.bind(s);
  s.requestAnimationFrame = cb => raf((t, fr) => {
    if (XR.tf) { XR.ft.push(t - XR.tf); if (XR.ft.length > 240) XR.ft.shift(); }
    if (XR.tm && XR.tm.first == null) XR.tm.first = performance.now() - XR.tm.click;
    XR.tf = t; XR.frame = fr; cb(t, fr);
  });
  if (!XR.rig) {
    XR.rig = new THREE.Group(); XR.rig.userData.vrb = true; scene.add(XR.rig);
    XR.cam = new THREE.PerspectiveCamera(70, 1, 0.02, 5000); XR.rig.add(XR.cam);   // metres (the rig's scale makes them game units)
    XR.ballG = new THREE.SphereGeometry(1, 10, 8); XR.ballM = new THREE.MeshBasicMaterial({color: 0xd9b49a});
    for (let i = 0; i < 2; i++) {
      const h = renderer.xr.getHand(i), c = renderer.xr.getController(i), g = renderer.xr.getControllerGrip(i);
      XR.rig.add(h); XR.rig.add(c); XR.rig.add(g); XR.hands.push(h); XR.ctl.push(c); XR.grips.push(g);
      c.addEventListener('connected', e => {
        XR.src[i] = e.data; h.userData.side = e.data && e.data.handedness;
        const d = e.data, gp = d && d.gamepad;   // what the runtime gives (SteamVR / Quest Link / WMR differ): debug log
        console.log('[xr] input ' + i + ': ' + (d && d.handedness) + ' ' + (d && d.hand ? 'hand' : 'controller') + ' profiles ' + ((d && d.profiles) || []).join(',') +
          (gp ? ' mapping ' + gp.mapping + ' buttons ' + gp.buttons.length + ' axes ' + gp.axes.length : ' no gamepad'));
      });
      c.addEventListener('disconnected', () => { XR.src[i] = null; h.userData.side = null; });
    }
  }
  XR.standH = null; XR.crouch = 0;   // xrCrouch: the standing height is measured again
  XR.theta = null; XR.gSet = null; XR.on = true; XR.shot.next = performance.now() + 3000; XR.ft = []; XR.tf = 0;
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  try { xrStep('VR 3/3: starting the headset view...'); await renderer.xr.setSession(s); }
  catch (e) {
    xrStep('VR: ' + (e && e.message || e) + ' - trying again without floor height');
    // no local-floor: local (the head at the origin), same placement
    renderer.xr.setReferenceSpaceType('local'); await renderer.xr.setSession(s);
  }
  XR.tm.view = performance.now() - XR.tm.click; console.log('[xr] start times ms', JSON.stringify(XR.tm)); setTimeout(() => { if (window.GS_APP) fetch('/saves/vr_start_times.json', {method: 'PUT', body: JSON.stringify(Object.assign({at: new Date().toISOString()}, XR.tm))}).catch(() => {}); }, 3000);
  XR.btn.textContent = 'In VR';
  xrFoveation(); XR_LD.bits = null; xrLogDepth(xrLdWant());
  for (const ev of ['selectstart', 'squeezestart']) s.addEventListener(ev, xrAudioWake);
  s.addEventListener('end', () => {
    XR.on = false; renderer.xr.enabled = false; XR.frame = null; XR.src = [];
    xrMirrorLayers(false);
    for (const k of XR.keys) fps.keys.delete(k);
    XR.keys.clear(); fps.fire = XR.fire = false; XR.pin = {left: false, right: false}; XR.trig.on = false;
    XR.camMode = false; XR.qt = null; XR.turnX = XR.turnV = 0; XR.aimUntil = 0;
    if (XR.hud) { XR.hud.panel.visible = XR.hud.fade.visible = false; XR.hud.lock = null; }
    if (XR.menu) { XR.menu.mesh.visible = false; XR.menu.lock = null; }
    XR.stick = {menu: false, right: false, left: false}; XR.nav = {};
    if (XR.watch) XR.watch.m.visible = false;
    XR.bodyA = null; XR.rigA = null; XR_LD.bits = null; xrLogDepth(true);
    for (const T of XR.tracers) for (const o of [T.mesh, T.head, T.flash]) if (o && o.parent) scene.remove(o);
    if (typeof xqhTick === 'function') xqhTick();        // XR.on is off: the hand models hide, Ark's hands come back
    XR.tracers = [];
    if (VRB.gun) VRB.gun.scale.setScalar(1);
    XR.btn.textContent = 'Enter VR'; resize();
    if (window.vrAppEnd) vrAppEnd();          // the app: back to the flat game (vrapp.js)
  });
  xrStartGame();
}

// The headset's frame by section (user 2026-10-13: "it plays very slow": 65-100 ms frames once the body, the enhanced
// lighting and the HUD panel went in; 14 ms before): each named function's time per drawn frame, only while in VR,
// reported and reset with every screenshot (xrGrab info.perf). Wrapped once every script has loaded.
const XR_PERF_FN = ['navTick', 'envLightTick', 'envShadow', 'envPropShadow', 'envWindowLight', 'envCandles', 'tyModTick',
  'xrPre', 'xrPost', 'xrHud', 'xrArms', 'xrWatch', 'xrShells', 'xrTracers', 'vrbTick', 'bcTick', 'otlActors', 'otlSweep',
  'psxDitherFrame', 'gvmBoardsDraw', 'fpsFx', 'fpsShells'];
addEventListener('load', () => {
  for (const n of XR_PERF_FN) {
    const f = window[n];
    if (typeof f !== 'function' || f.xrPerf) continue;
    const g = function () {
      if (!XR.on) return f.apply(this, arguments);
      const t = performance.now();
      try { return f.apply(this, arguments); } finally { XR.perf.t[n] = (XR.perf.t[n] || 0) + performance.now() - t; }
    };
    g.xrPerf = true; window[n] = g;
  }
});
// the game worker's messages (gamevm.js gvmStart: one handler per worker), wrapped when a worker appears
setInterval(() => {
  const w = typeof GVM !== 'undefined' && GVM.worker, f = w && w.onmessage;
  if (!f || f.xrPerf) return;
  const g = function (e) {
    if (!XR.on) return f.call(this, e);
    const t = performance.now();
    try { return f.call(this, e); } finally { XR.perf.msg += performance.now() - t; }
  };
  g.xrPerf = true; w.onmessage = g;
}, 1000);

// the button, only where immersive VR exists
if (navigator.xr) navigator.xr.isSessionSupported('immersive-vr').then(ok => {
  if (!ok) return;
  if (window.GS_APP) { XR.btn = {textContent: ''}; if (window.vrAppReady) vrAppReady(); return; }   // the app's own buttons (vrapp.js)
  const b = XR.btn = document.createElement('button');
  b.textContent = 'Enter VR';
  b.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:9999;font:600 22px system-ui,sans-serif;padding:18px 26px;border:0;border-radius:12px;background:#b2401f;color:#fff';
  b.onclick = xrEnter;
  document.body.appendChild(b);
}).catch(() => {});

// F10 > Game row: VR height (NOT THE GAME, user 2026-12-04 "add height slider"): the view raised (+) or lowered (-) over
// the floor, in cm, on top of the player's own height; saved as gsVr_heightCm. A range control, so F10 draws a slider.
(function () {
  const load = () => { try { return Math.max(-60, Math.min(60, +localStorage.getItem('gsVr_heightCm') || 0)); } catch (e) { return 0; } };
  const apply = v => { if (typeof XR !== 'undefined') XR.cfg.heightCm = v; };
  if (window.SET_EXTRA && SET_EXTRA[0]) {
    const at = SET_EXTRA[0][1].findIndex(r => r[0] === 'xrHl2Toggle');
    SET_EXTRA[0][1].splice(at < 0 ? 1 : at + 1, 0, ['xrSeated', 'VR: seated (off = standing)', 1, 0], ['xrRumble', 'VR: gun rumble', 1, 0], ['xrReflRes', 'VR: reflection resolution, %', 1, 0], ['xrHeight', 'VR: height, cm (+ taller, - shorter)', 1, 0], ['xrRuntime', 'VR: runtime (restart)', 1, 0]);
  }
  // VR runtime (2026-12-07, SteamVR players): the launcher hands Edge one OpenXR runtime (app/xrrt.c, GET/POST /app/xrrt,
  // data\xrruntime.txt). auto = SteamVR when it is running at game start, else the system's; applies at the next start.
  addEventListener('DOMContentLoaded', () => {
    const box = document.createElement('div'); box.style.display = 'none';
    const sel = document.createElement('select'); sel.id = 'xrRuntime'; sel.dataset.wrap = '1';
    sel.title = 'NOT the game, VR only: which VR runtime the game talks to. System default = the one Windows has set (Quest Link, SteamVR, WMR...); '
      + 'pick another to override it. Applies at the next start of Gun Survivor.';
    const fill = j => {
      if (!j || !j.list) return;
      sel.textContent = '';
      const opt = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); };
      const sys = (j.list.find(r => r.path === j.active) || {}).name || 'none';
      opt('system', 'system default (' + sys + ')'); opt('auto', 'SteamVR when it is running');
      j.list.forEach((r, i) => opt(String(i), r.name || r.path.split('\\').pop()));
      const i = j.list.findIndex(r => r.path === j.pick);
      sel.value = j.pick === 'auto' || j.pick === 'system' ? j.pick : i >= 0 ? String(i) : 'system';
      console.log('[xr] runtime: pick ' + j.pick + ', system ' + j.active + ', this start ' + (j.used || 'system'));
    };
    fetch('/app/xrrt').then(r => r.json()).then(fill).catch(() => {});
    sel.addEventListener('change', () => fetch('/app/xrrt?pick=' + encodeURIComponent(sel.value), {method: 'POST'}).then(r => r.json()).then(fill).catch(() => {}));
    box.appendChild(sel); document.body.appendChild(box);
  });
  addEventListener('DOMContentLoaded', () => {
    const box = document.createElement('div'); box.style.display = 'none';
    const c = document.createElement('input'); c.type = 'range'; c.id = 'xrHeight'; c.min = -60; c.max = 60; c.step = 1;
    c.defaultValue = '0'; c.value = String(load()); c.dataset.fmt = 'signed';
    c.title = 'NOT the game, VR only: moves the view up or down from your real eye height above the game floor.';
    const on = () => { try { localStorage.setItem('gsVr_heightCm', c.value); } catch (e) {} apply(+c.value); };
    c.addEventListener('input', on); c.addEventListener('change', on);
    const l = document.createElement('label'), q = document.createElement('input'); q.type = 'checkbox'; q.id = 'xrSeated';
    try { q.checked = localStorage.getItem('gsVr_seated') === '1'; } catch (e) {}
    l.title = 'NOT the game, VR only: on = play sitting down (your sitting head is Ark\'s standing eye); off = standing at your real height.';
    const seat = () => { if (typeof XR === 'undefined') return; XR.cfg.seated = q.checked; XR.standH = null; };   // the crouch measures from the new posture
    q.addEventListener('change', () => { try { localStorage.setItem('gsVr_seated', q.checked ? '1' : '0'); } catch (e) {} seat(); });
    l.append(q, 'VR: seated'); box.append(c, l); document.body.appendChild(box); seat();
    const l2 = document.createElement('label'), r = document.createElement('input'); r.type = 'checkbox'; r.id = 'xrRumble';
    try { r.checked = localStorage.getItem('gsVr_rumble') !== '0'; } catch (e) { r.checked = true; }
    l2.title = 'NOT the game, VR only: the controller rumbles with every shot, harder for bigger guns.';
    const rm = () => { if (typeof XR !== 'undefined') XR.cfg.rumble = r.checked; };
    r.addEventListener('change', () => { try { localStorage.setItem('gsVr_rumble', r.checked ? '1' : '0'); } catch (e) {} rm(); });
    l2.append(r, 'VR: gun rumble'); box.appendChild(l2); rm();
    // reflection resolution in the headset (user 2026-12-04 "also reflection resolution slider"): % of the eye's size
    const rr = document.createElement('input'); rr.type = 'range'; rr.id = 'xrReflRes'; rr.min = 25; rr.max = 100; rr.step = 5; rr.defaultValue = '100';
    try { const v = localStorage.getItem('gsVr_reflRes'); rr.value = v !== null ? v : '100'; } catch (e) { rr.value = '100'; }
    rr.title = 'NOT the game, VR only: resolution of the glass reflections, % of the headset eye picture. Lower is faster.';
    const rs = () => { if (typeof XR !== 'undefined') XR.cfg.reflRes = +rr.value; try { localStorage.setItem('gsVr_reflRes', rr.value); } catch (e) {} };
    rr.addEventListener('input', rs); rr.addEventListener('change', rs); box.appendChild(rr); rs();
    apply(+c.value);
  });
  apply(load());
})();
