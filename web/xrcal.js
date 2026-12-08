// NOT THE GAME - VR recenter and body calibration (user 2026-12-07: "Add recenter and recalibrate buttons to F10 menu so I
// can assume a T-pose and also lower my hands for you to measure the correct size of the bones. Because my hands are
// detached from my arms for some reason. Make it work like in the Arizona sunshine").
// F10 > Game: "VR: recenter" puts the look you have now on Ark's facing and the head back on his eye (xr.js XR.theta /
// lean anchor, as at session start). "VR: calibrate body" asks, on a panel in front of the eyes:
//   1. T-pose: stand straight, arms straight out to the sides -> the eye height (Ark's scale, VRB.scale), the wrists'
//      span (arm length = (span - shoulder width) / 2) and the shoulders' height (the wrists' height, arms level);
//   2. arms down at the sides -> each arm again as shoulder height - hanging wrist height.
// Since 2026-12-07 each pose is taken when a trigger is pressed (mean of the last XRCAL_AVG s), and a third pose, arms forward, measures each arm from the shoulder (see STEPS). The arms are the mean of
// the two measures, per side, as a factor on Ark's arm at the new scale (VRB.armK). The result replaces the automatic fit
// (xr.js: highest eye, farthest hanging reach), which a different controller grip pose (SteamVR's against Quest Link's)
// had grown until the arms could no longer meet the hands. Stored in localStorage gsVr_body {v: 3, cal: 1, ...}.
// The wrists measured are the ones the arms reach (the hand models' wrists, xrhands.js xqhWristRig, else the grips).
(function () {
  const XRCAL_AVG = 0.25;
  const C = window.XRCAL = {on: false, step: 0, t0: 0, s: [], T: null, D: null, msg: '', sub: '', m: null, last: null};

  function pose() {
    const ref = renderer.xr.getReferenceSpace(), vp = XR.frame && ref ? XR.frame.getViewerPose(ref) : null; if (!vp) return null;
    const p = new THREE.Vector3(), q = new THREE.Quaternion(); new THREE.Matrix4().fromArray(vp.transform.matrix).decompose(p, q, new THREE.Vector3());
    return {p, q};
  }
  function wrist(side) {                       // reference space, metres
    const w = typeof xqhWristRig === 'function' ? xqhWristRig(side) : null; if (w) return w.p.clone();
    const i = XR.src.findIndex(s => s && s.handedness === side && !s.hand), g = i < 0 ? null : XR.grips[i];
    return g && g.visible ? g.position.clone() : null;
  }

  // the instruction panel: head-locked, 1.2 m ahead, drawn in the headset and so in the PC mirror too
  function panel(hp, hq) {
    if (!C.m) {
      const cv = document.createElement('canvas'); cv.width = 768; cv.height = 288;
      const tex = new THREE.CanvasTexture(cv);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.27), new THREE.MeshBasicMaterial({map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false}));
      m.renderOrder = 1000; m.frustumCulled = false; C.m = {m, cv, g: cv.getContext('2d'), tex, txt: ''};
    }
    const M = C.m; if (M.m.parent !== XR.rig) XR.rig.add(M.m);
    M.m.visible = C.on || !!C.flash;
    if (!M.m.visible) return;
    const txt = C.msg + '|' + C.sub;
    if (txt !== M.txt) {
      M.txt = txt; const g = M.g, W = M.cv.width, H = M.cv.height;
      g.clearRect(0, 0, W, H); g.fillStyle = 'rgba(0,0,0,0.78)'; g.fillRect(0, 0, W, H); g.strokeStyle = '#c22'; g.lineWidth = 4; g.strokeRect(2, 2, W - 4, H - 4);
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = 'bold 44px system-ui, sans-serif'; g.fillText(C.msg, W / 2, 105);
      g.fillStyle = '#ddd'; g.font = '30px system-ui, sans-serif';
      C.sub.split('\n').forEach((l, i) => g.fillText(l, W / 2, 170 + i * 40));
      M.tex.needsUpdate = true;
    }
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(hq); f.y = 0; if (f.lengthSq() < 1e-6) f.set(0, 0, -1); f.normalize();
    M.m.position.copy(hp).addScaledVector(f, 1.2); M.m.position.y = hp.y - 0.05;
    M.m.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-f.x, -f.z));
    M.m.updateMatrixWorld(true);
  }
  function say(msg, sub) { C.msg = msg; C.sub = sub || ''; }

  function recenter() {
    if (typeof XR === 'undefined') return;
    XR.theta = null; XR.leanA = null; XR.twist = 0; if ('bodyA' in XR) XR.bodyA = null;
    C.flash = performance.now() + 1500; say('Recentered', 'You face where Ark faces');
  }
  // Steps by the trigger (user 2026-12-07: "not on timer, but make the player assume T-pose and press the trigger, and then
  // extend their arms in front of them and press the trigger, and then lower their arms and relax, and then press the
  // trigger"). While it runs the game gets no controller input (xr.js xrInput), so the presses do not fire the gun.
  const STEPS = [null,
    ['Body calibration 1/3: T-pose', 'Stand straight, look ahead, arms straight\nout to the sides. Then press a trigger.'],
    ['Body calibration 2/3: arms forward', 'Arms straight out in front of you,\nat shoulder height. Then press a trigger.'],
    ['Body calibration 3/3: arms down', 'Lower your arms and relax them\nat your sides. Then press a trigger.']];
  function start() {
    if (typeof XR === 'undefined' || !XR.on) { const m = document.getElementById('gvmInfo'); if (m) m.textContent = 'VR: put the headset on and enter VR first'; return; }
    if (window.SM && SM.open && window.smClose) smClose();
    recenter(); C.flash = 0;
    Object.assign(C, {on: true, step: 1, t0: performance.now(), s: [], T: null, F: null, D: null, trig: true});   // trig true: the press that chose the row does not count
    say(...STEPS[1]);
  }

  function mean(S, k) { const v = new THREE.Vector3(); for (const x of S) v.add(x[k]); return v.multiplyScalar(1 / S.length); }
  function trigger() {                         // any controller's trigger (xr-standard button 0)
    try { for (const s of renderer.xr.getSession().inputSources) { const b = s.gamepad && s.gamepad.buttons[0]; if (b && (b.pressed || b.value > 0.6)) return true; } } catch (e) {}
    return false;
  }

  function finish() {
    const T = C.T, F = C.F, D = C.D, s = Math.max(0.8, Math.min(1.3, T.eye / VRB_EYE[1]));
    const rp = VRB.restP, shW = rp.Upper_Arm_R.distanceTo(rp.Upper_Arm_L) / VRB_M * s;
    const spanH = Math.hypot(T.L.x - T.R.x, T.L.z - T.R.z), armT = (spanH - shW) / 2, shY = (T.L.y + T.R.y) / 2;
    // the shoulders in the forward pose: from the eye, back by the model's eye-to-shoulder depth as xr.js places the body
    // (the eye XR_BODY_EYE_Z into the model), out by half the shoulder width, at the T-pose wrists' height
    const ez = typeof XR_BODY_EYE_Z !== 'undefined' ? XR_BODY_EYE_Z : VRB_EYE[2];
    const shZ = ((rp.Upper_Arm_R.z + rp.Upper_Arm_L.z) / 2 / VRB_M - ez) * s;   // + = shoulder ahead of the eye
    const fw = new THREE.Vector3(-Math.sin(F.yaw), 0, -Math.cos(F.yaw)), rt = new THREE.Vector3(-fw.z, 0, fw.x);
    const out = {v: 3, cal: 2, eye: +T.eye.toFixed(3), arm: {}, m: {span: +spanH.toFixed(3), shW: +shW.toFixed(3), shY: +shY.toFixed(3), armT: +armT.toFixed(3), shZ: +shZ.toFixed(3)}, at: new Date().toISOString()};
    for (const [k, side, sg] of [['L', 'L', -1], ['R', 'R', 1]]) {
      const ark = (VRB.len[k][0] + VRB.len[k][1]) / VRB_M * s, down = shY - D[side].y;
      const sh = F.p.clone().setY(shY).addScaledVector(fw, shZ).addScaledVector(rt, sg * shW / 2), fwd = sh.distanceTo(F[side]);
      const all = [armT];
      if (fwd > 0.3 && fwd < 1.2) all.push(fwd);
      if (down > 0.3 && down < 1.2) all.push(down);
      const arm = all.reduce((a, b) => a + b, 0) / all.length;
      out.m['fwd' + k] = +fwd.toFixed(3); out.m['down' + k] = +down.toFixed(3); out.m['arm' + k] = +arm.toFixed(3);
      out.arm[k] = +Math.max(0.7, Math.min(1.5, arm / ark)).toFixed(3);
    }
    XR.fit = out; XR.fitDirty = true;
    try { localStorage.setItem('gsVr_body', JSON.stringify(out)); } catch (e) {}
    if (typeof xrBodyFit === 'function') xrBodyFit();
    console.log('[xrcal] body', JSON.stringify(out));
    try { fetch('/saves/vr_body_cal.json', {method: 'PUT', body: JSON.stringify(out)}).catch(() => {}); } catch (e) {}
    C.on = false; C.flash = performance.now() + 4000;
    try { for (const s of renderer.xr.getSession().inputSources) if (s.gamepad && typeof xrBuzz === 'function') xrBuzz(s.gamepad, 0.7, 120); } catch (e) {}
    say('Calibrated', `Height (eye) ${Math.round(out.eye * 100)} cm, arms ${Math.round(out.m.armL * 100)} / ${Math.round(out.m.armR * 100)} cm`);
  }

  function tick() {
    if (typeof XR === 'undefined' || !XR.on || !renderer.xr.isPresenting) { if (C.m) C.m.m.visible = false; C.on = false; return; }
    const P = pose(); if (!P) return;
    const now = performance.now();
    if (!C.on && C.flash && now > C.flash) C.flash = 0;
    panel(P.p, P.q);
    if (!C.on) return;
    if (typeof VRB === 'undefined' || !VRB.len || !VRB.restP) { say('Body calibration', 'Turn on the VR body first'); return; }
    const L = wrist('left'), R = wrist('right');
    if (!L || !R) { say(C.msg, 'Hold both controllers'); C.s = []; return; }
    // the pose at the press: the mean of the last XRCAL_AVG s (the press itself jolts the hand a little)
    const fv = new THREE.Vector3(0, 0, -1).applyQuaternion(P.q);
    C.s.push({t: now, L, R, eye: P.p.y, p: P.p.clone(), yaw: Math.atan2(-fv.x, -fv.z)});
    while (C.s.length && now - C.s[0].t > XRCAL_AVG * 1000) C.s.shift();
    const tr = trigger(), edge = tr && !C.trig; C.trig = tr;
    if (!edge) return;
    const S = C.s, cap = {L: mean(S, 'L'), R: mean(S, 'R'), eye: S.reduce((a, x) => a + x.eye, 0) / S.length, p: mean(S, 'p'), yaw: S[S.length - 1].yaw};
    const span = Math.hypot(cap.L.x - cap.R.x, cap.L.z - cap.R.z);
    const buzz = () => { try { for (const s of renderer.xr.getSession().inputSources) if (s.gamepad && typeof xrBuzz === 'function') xrBuzz(s.gamepad, 0.4, 60); } catch (e) {} };
    if (C.step === 1) {
      if (span < 1.0 || Math.abs(cap.L.y - cap.R.y) > 0.3) { say(STEPS[1][0], 'Arms straight out to the sides, level\nwith your shoulders, then press a trigger.'); return; }
      C.T = cap; C.step = 2; buzz(); say(...STEPS[2]);
    } else if (C.step === 2) {
      const ahead = v => (v.x - cap.p.x) * -Math.sin(cap.yaw) + (v.z - cap.p.z) * -Math.cos(cap.yaw);
      if (ahead(cap.L) < 0.3 || ahead(cap.R) < 0.3 || span > 0.8) { say(STEPS[2][0], 'Both arms straight out in front of you,\nthen press a trigger.'); return; }
      C.F = cap; C.step = 3; buzz(); say(...STEPS[3]);
    } else if (C.step === 3) {
      if (Math.max(cap.L.y, cap.R.y) > C.T.L.y - 0.35) { say(STEPS[3][0], 'Let both arms hang at your sides,\nthen press a trigger.'); return; }
      C.D = cap; finish();
    }
  }
  // per frame after xr.js's own pre-frame work (the head pose of this frame)
  if (typeof xrPre === 'function') { const pre = xrPre; xrPre = function () { const r = pre.apply(this, arguments); try { tick(); } catch (e) { console.warn('xrcal', e); } return r; }; }
  window.xrRecenter = recenter; window.xrCalibrate = start;

  // F10 > Game: two buttons (hidden <button>s the menu draws as rows)
  if (window.SET_EXTRA && SET_EXTRA[0]) {
    const at = SET_EXTRA[0][1].findIndex(r => r[0] === 'xrSeated');
    SET_EXTRA[0][1].splice(at < 0 ? 1 : at, 0, ['xrRecenterB', 'VR: recenter (face forward)'], ['xrCalB', 'VR: calibrate body (T-pose, arms forward, arms down; trigger each)']);
  }
  addEventListener('DOMContentLoaded', () => {
    const box = document.createElement('div'); box.style.display = 'none';
    const b1 = document.createElement('button'); b1.id = 'xrRecenterB'; b1.onclick = () => { if (window.SM && SM.open && window.smClose) smClose(); recenter(); };
    b1.title = 'NOT the game, VR only: turns the game so you face forward where you look now, and puts you back on Ark.';
    const b2 = document.createElement('button'); b2.id = 'xrCalB'; b2.onclick = start;
    b2.title = 'NOT the game, VR only: measures your height and arm length (T-pose, arms forward, arms down; press a trigger in each) so Ark\'s body matches yours.';
    box.append(b1, b2); document.body.appendChild(box);
  });
})();
