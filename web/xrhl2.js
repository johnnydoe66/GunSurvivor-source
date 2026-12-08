// NOT THE GAME: experimental weapon holding in the style of the Half-Life 2 VR mods (user 2026-11-25: "find the sources
// of Half-Life 2 VR mods and use them as experimental mode for holding the weapons ... that kind of rigs and
// interactions"). Off by default (F10 > Game: "VR guns: Half-Life 2 VR hold"); with it off xr.js runs its own fore-end
// grip (xrForeTick / xrForeQ) exactly as before. VR only: nothing here runs outside a headset session.
// Sources (read, reimplemented, no code copied: L4D2VR carries no licence):
// - L4D2VR (github.com/ObeseCatLord/l4d2vr, v1.2.1 "HL2VR two-handing"), vr/vr_tracking.inl
//   ResolvePavlovTwoHandedAimBasis + ApplyPavlovTwoHandedAimSmoothing, vr_hands/vr_hand_vr_bridge.cpp (grip box).
// - HL2VRU (github.com/vittorioromeo/HL2VRU) README: the virtual stock only while the gun is near the shoulder.
// The official HL2VR mod (Source VR Mod Team) has no public source.
// What it does, controllers only (tracked hands keep xr.js's own hold):
// - Grip: the left grip squeezed while the left fist is inside a box round the gun in hand (its model's bounds plus
//   HL2_PAD mm) takes the gun in both hands; held mode lets go when the squeeze drops (default), toggle mode
//   (XR.cfg.hl2toggle) takes and lets go on presses. A weapon change lets go.
// - Aim ("Pavlov" basis): rear = the right grip, front = the left grip plus HL2_OFF m along the right controller's
//   forward; front clamped to HL2_MAX m from the rear. The barrel turns from the controller's forward toward rear->front
//   by the strength, full past HL2_MIN m apart and scaled down below; pistols keep their direction (stabilise only).
//   The right controller keeps the roll.
// - Virtual stock (XR.cfg.hl2stock, off by default as in L4D2VR): with the right fist within HL2_STOCK_R m of the
//   drawn body's right shoulder (xr.js xrShoulderPt), the forward goes HL2_STOCK_W of the way to shoulder->front and
//   the up HL2_UP_W of the way to the head's up.
// - Smoothing: forward and up follow the target with alpha = 1 - exp(-dt / HL2_TAU) while two-handed, and until the
//   gun is back within half a degree of the one-hand aim after letting go.
// - Off-hand haptics HL2_HAPTIC on each round fired two-handed (xrKick).
// - The left hand's pose and the recoil stabilisation reuse xr.js's fore-end state: XR.fore.k = the grip on a long gun.
const HL2_PAD = 40, HL2_OFF = 0.12, HL2_MAX = 0.85, HL2_MIN = 0.12, HL2_EPS = 0.01;
const HL2_STOCK_R = 0.22, HL2_STOCK_W = 0.65, HL2_UP_W = 0.15, HL2_TAU = 0.025, HL2_HAPTIC = 0.7, HL2_HAPTIC_MS = 40;
const HL2_ON = 0.5, HL2_OFF_SQ = 0.3;
const HL2 = {on: false, id: null, sq: false, box: {}, f: null, u: null, t: 0, out: null, outT: -1, raw: false, n: 0};

function xrHl2On() { return !!(typeof XR !== 'undefined' && XR.on && XR.cfg.hl2 === true && !HL2.raw); }

// the gun model's bounds in its own frame (unscaled gun units), once per gun object
function xrHl2Box() {
  const g = VRB.gun; if (!g) return null;
  const key = g.uuid + ':' + g.userData.id;
  if (HL2.box[key]) return HL2.box[key];
  g.updateMatrixWorld(true);
  const inv = g.matrixWorld.clone().invert(), B = new THREE.Box3(), b = new THREE.Box3();
  g.traverse(o => {
    if (!o.isMesh || !o.geometry) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    b.copy(o.geometry.boundingBox).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    B.union(b);
  });
  return (HL2.box[key] = B.isEmpty() ? null : B);
}

function xrHl2Pad(side) {
  const s = XR.src.find(s => s && s.handedness === side && !s.hand);
  return s && s.gamepad || null;
}

// once a frame from xrPost, in place of xrForeTick; false when the mode is off (xr.js then runs its own)
function xrHl2Tick(dt) {
  if (!xrHl2On()) { if (HL2.on || HL2.f) { HL2.on = false; HL2.f = HL2.u = null; } return false; }
  const id = VRB.gun && VRB.gun.visible ? VRB.gun.userData.id : null, L = xrCtl('left', true);
  const gp = xrHl2Pad('left'), sq = gp && gp.buttons[1] ? gp.buttons[1].value : 0;
  if (id !== HL2.id) { HL2.on = false; HL2.id = id; }
  let touch = false;
  if (id != null && L && !xrJoint('right', 'wrist')) {
    const k0 = XR.fore.k; XR.fore.k = 0; HL2.raw = true; const P = xrGunPose(); HL2.raw = false; XR.fore.k = k0;
    const B = P && xrHl2Box();
    if (B) {
      L.updateMatrixWorld(true);
      const l = L.getWorldPosition(new THREE.Vector3()).sub(P.pos).applyQuaternion(P.gq.clone().invert()).divideScalar(XR.gunS);
      touch = B.clone().expandByScalar(HL2_PAD / XR.gunS).containsPoint(l);
    }
  } else HL2.on = false;
  const press = sq > HL2_ON && !HL2.sq, release = sq < HL2_OFF_SQ;
  if (XR.cfg.hl2toggle === true) { if (press) HL2.on = HL2.on ? false : touch; }
  else if (HL2.on) HL2.on = !release;
  else if (press && touch) HL2.on = true;
  if (sq > HL2_ON) HL2.sq = true; else if (release) HL2.sq = false;
  if (!L) HL2.on = false;
  // the left hand on a long gun's fore-end and the stabilised recoil (xrhands.js, xr.js xrKick) read XR.fore.k
  const G = typeof VRB_GUNS !== 'undefined' && VRB_GUNS[id];
  XR.fore.on = HL2.on && !!(G && G.long); XR.fore.lp = null;
  XR.fore.k += ((XR.fore.on ? 1 : 0) - XR.fore.k) * (1 - Math.exp(-dt / XR_FORE_S));
  if (!XR.fore.on && XR.fore.k < 1e-3) XR.fore.k = 0;
  return true;
}

// xrGunPose's controller branch: gq (the right controller's barrel) turned in place; pr = the right grip (world)
function xrHl2Q(gq, pr) {
  const now = performance.now();
  if (HL2.outT === now && HL2.out) { gq.copy(HL2.out); return; }        // once a frame: later calls get the same pose
  const dt = Math.min(0.1, Math.max(0, (now - (HL2.t || now)) / 1000)); HL2.t = now;
  const m = XR.rig.getWorldScale(new THREE.Vector3()).x;                 // world units per metre
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(gq), up = new THREE.Vector3(0, 1, 0).applyQuaternion(gq);
  let tf = fwd.clone(), tu = up.clone(), two = false;
  const id = VRB.gun && VRB.gun.userData.id, G = typeof VRB_GUNS !== 'undefined' && VRB_GUNS[id];
  const L = HL2.on && xrCtl('left', true), T = xrCtl('right', false);
  if (L && T) {
    L.updateMatrixWorld(true);
    const cf = new THREE.Vector3(0, 0, -1).applyQuaternion(T.getWorldQuaternion(new THREE.Quaternion()));
    const front = L.getWorldPosition(new THREE.Vector3()).addScaledVector(cf, HL2_OFF * m);
    const d = front.clone().sub(pr); let len = d.length();
    if (len > HL2_MAX * m) { d.multiplyScalar(HL2_MAX * m / len); front.copy(pr).add(d); len = HL2_MAX * m; }
    if (len >= HL2_EPS * m) {
      two = true;
      if (G && G.long) {
        const s = Math.min(1, len / (HL2_MIN * m));
        tf = fwd.clone().lerp(d.clone().normalize(), s).normalize();
        const Sh = XR.cfg.hl2stock === true && typeof xrShoulderPt === 'function' ? xrShoulderPt() : null;
        if (Sh) {
          const near = 1 - Math.min(1, pr.distanceTo(Sh) / (HL2_STOCK_R * m));
          if (near > 0) {
            const w = HL2_STOCK_W * Math.min(1, near * 3);
            tf.lerp(front.clone().sub(Sh).normalize(), w).normalize();
            const hu = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()));   // the head (xr.js xrShoulderPt's eye)
            tu.lerp(hu, HL2_UP_W * Math.min(1, near * 3)).normalize();
          }
        }
      }
    }
  }
  // the smoothing, only while two-handed and on the way back
  if (two || HL2.f) {
    if (!HL2.f) { HL2.f = fwd.clone(); HL2.u = up.clone(); }
    const a = 1 - Math.exp(-dt / HL2_TAU);
    HL2.f.lerp(tf, a).normalize(); HL2.u.lerp(tu, a).normalize();
    tf = HL2.f.clone(); tu = HL2.u.clone();
    if (!two && HL2.f.angleTo(fwd) < 0.5 * Math.PI / 180 && HL2.u.angleTo(up) < 0.5 * Math.PI / 180) HL2.f = HL2.u = null;
  }
  // the basis: -z along the barrel, y the up made square to it
  const z = tf.clone().negate(), x = new THREE.Vector3().crossVectors(tu, z);
  if (x.lengthSq() > 1e-8) {
    x.normalize();
    const y = new THREE.Vector3().crossVectors(z, x);
    gq.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  }
  HL2.out = gq.clone(); HL2.outT = now;
}

// the off hand buzzes on each round fired two-handed
function xrHl2Buzz() {
  if (!xrHl2On() || !HL2.on) return;
  const gp = xrHl2Pad('left'), h = gp && (gp.hapticActuators && gp.hapticActuators[0] || gp.vibrationActuator);
  if (!h) return;
  try { if (h.pulse) h.pulse(HL2_HAPTIC, HL2_HAPTIC_MS); else if (h.playEffect) h.playEffect('dual-rumble', {duration: HL2_HAPTIC_MS, strongMagnitude: HL2_HAPTIC, weakMagnitude: HL2_HAPTIC}); } catch (e) {}
  HL2.n++;
}
if (typeof xrKick === 'function') {
  const kick0 = xrKick;
  xrKick = function () { const r = kick0.apply(this, arguments); xrHl2Buzz(); return r; };
}

// F10 > Game rows, saved per option (hl2, hl2stock, hl2toggle into XR.cfg)
(function () {
  const ROWS = [['xrHl2', 'hl2', 'VR guns: Half-Life 2 VR hold (experimental)',
    'NOT the game, VR only: hold the guns the way the Half-Life 2 VR mods do. Squeeze the left grip with the left hand on the gun: the barrel aims from the right hand through the left. Off = the VR mode\'s own fore-end grip.'],
    ['xrHl2Stock', 'hl2stock', 'virtual stock (near the shoulder)', 'With the Half-Life 2 VR hold: a long gun brought to the right shoulder aims from the shoulder through the left hand, as a rifle stock.'],
    ['xrHl2Toggle', 'hl2toggle', 'grip: press to take, press to let go', 'With the Half-Life 2 VR hold: off = hold the left grip to keep both hands on the gun; on = one press takes it, the next lets go.']];
  const load = k => { try { return localStorage.getItem('gsVr_' + k) === '1'; } catch (e) { return false; } };
  const apply = () => { if (typeof XR === 'undefined') return; for (const [, k] of ROWS) XR.cfg[k] = load(k); };
  if (window.SET_EXTRA && SET_EXTRA[0]) {
    const at = SET_EXTRA[0][1].findIndex(r => r[0] === 'vrEnterB');
    SET_EXTRA[0][1].splice(at < 0 ? 1 : at + 1, 0, ...ROWS.map(([id, , label], i) => [id, label, 1, i ? 1 : 0]));
  }
  addEventListener('DOMContentLoaded', () => {
    const box = document.createElement('div'); box.style.display = 'none';
    for (const [id, k, label, hint] of ROWS) {
      const l = document.createElement('label'); l.title = hint;
      const c = document.createElement('input'); c.type = 'checkbox'; c.id = id; c.checked = load(k);
      c.addEventListener('change', () => { try { localStorage.setItem('gsVr_' + k, c.checked ? '1' : '0'); } catch (e) {} apply(); });
      l.append(c, label); box.appendChild(l);
    }
    document.body.appendChild(box);
    apply();
  });
  apply();
})();
