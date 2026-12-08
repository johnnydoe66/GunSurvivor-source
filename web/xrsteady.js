// Steadycam for the desktop mirror (NOT THE GAME; user 2026-11-29: "add steadycam for VR mode so that I can stream VR
// mode with smooth camera without jerky and snappy lookaround"). Only the desktop copy (xrMirror) is smoothed; the
// headset keeps the raw head pose. The mirror camera follows the left eye:
// - position: one-pole low pass of the eye's offset from the rig, time constant XR_STEADY_TP s;
// - turn: slerp toward the eye, time constant XR_STEADY_TR s (head jitter and quick glances are filtered, a held look
//   arrives smoothly);
// - horizon level (XR.cfg.steadyLevel, default on): the head's roll is left out, the picture never tilts;
// - a cut (room change, warp: the eye jumps more than XR_STEADY_CUT game units, or the eye turns away more than
//   XR_STEADY_CUT_DEG in one frame) snaps instead of sweeping;
// - with the steadycam on, the mirror draws every XR_STEADY_MS (60 fps) instead of XR_MIRROR_MS (30 fps).
// F10 > Game: "VR desktop view: steadycam" (gsVr_steady, default on), "steadycam: level horizon" (gsVr_steadyLevel).
// XR.cfg.steady = false: the raw left eye at 30 fps, as before. XR.cfg.steadyTR / steadyTP override the time constants.
const XR_STEADY_TR = 0.35, XR_STEADY_TP = 0.12, XR_STEADY_CUT = 1500, XR_STEADY_CUT_DEG = 100, XR_STEADY_MS = 16;
const XRS = {q: null, p: null, t: 0, n: 0, cuts: 0};
function xrSteadyOn() { return typeof XR !== 'undefined' && XR.cfg.steady !== false; }
// m: the eye's world matrix (game units); returns the smoothed matrix (a new Matrix4), or m itself with the steadycam off
function xrSteady(m, now) {
  if (!xrSteadyOn()) { XRS.q = null; return m; }
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  m.decompose(p, q, s);
  if (XR.cfg.steadyLevel !== false) {                        // the look direction without roll: yaw and pitch only
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    const yaw = Math.atan2(-f.x, -f.z), pitch = Math.asin(Math.max(-1, Math.min(1, f.y)));
    q.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
  }
  const dt = XRS.t ? Math.max(0, Math.min(0.25, (now - XRS.t) / 1000)) : 0; XRS.t = now;
  const cut = !XRS.q || XRS.lp.distanceTo(p) > XR_STEADY_CUT || XRS.last.angleTo(q) > XR_STEADY_CUT_DEG * Math.PI / 180;   // vs the raw eye of the last call
  XRS.last = q.clone(); XRS.lp = p.clone();
  // the position is smoothed as the eye's offset from the rig: walking (the rig moving) is not lagged, so the camera
  // never trails into the drawn body's head; only the head's own sway and bob are filtered
  const rp = XR.rig ? XR.rig.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3();
  p.sub(rp);
  if (cut) { XRS.q = q.clone(); XRS.p = p.clone(); XRS.cuts++; }
  else {
    const tr = XR.cfg.steadyTR ?? XR_STEADY_TR, tp = XR.cfg.steadyTP ?? XR_STEADY_TP;
    XRS.q.slerp(q, tr > 0 ? 1 - Math.exp(-dt / tr) : 1);
    XRS.p.lerp(p, tp > 0 ? 1 - Math.exp(-dt / tp) : 1);
  }
  XRS.n++;
  return new THREE.Matrix4().compose(XRS.p.clone().add(rp), XRS.q, s);
}
// the mirror interval: 60 fps with the steadycam, else xr.js's own
function xrSteadyMs(ms0) { return xrSteadyOn() ? XR_STEADY_MS : ms0; }

// F10 > Game rows (the xrhl2.js pattern), default ON, saved as gsVr_<key>
(function () {
  const ROWS = [['xrSteady', 'steady', 'VR desktop view: steadycam (for streaming)',
    'NOT the game, VR only: the desktop copy of the headset view follows the head smoothly (no jitter, no snappy glances). The headset itself is unchanged. Off = the raw left eye at 30 fps.'],
    ['xrSteadyLevel', 'steadyLevel', 'steadycam: keep the horizon level', 'With the steadycam: the head\'s tilt (roll) is left out of the desktop view.']];
  const load = k => { try { return localStorage.getItem('gsVr_' + k) !== '0'; } catch (e) { return true; } };
  const apply = () => { if (typeof XR === 'undefined') return; for (const [, k] of ROWS) XR.cfg[k] = load(k); };
  if (window.SET_EXTRA && SET_EXTRA[0]) {
    const at = SET_EXTRA[0][1].findIndex(r => r[0] === 'xrHl2Toggle');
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
