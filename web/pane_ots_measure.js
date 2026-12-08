// Pane-test helpers for the OTS aim check, kept on disk (sessionStorage copies die with the pane). Load after a game load
// (F9 slot 1 = 7/4 street, 5800,1000): copy into the served web dir, then
//   await new Promise(r => { const s = document.createElement('script'); s.src = '/pane_ots_measure.js?' + Date.now(); s.onload = r; document.head.append(s); });
// ogCW(w): the gun through the game's cheat path (never a RAM write of the slot), waits until OTS shows it.
// ogBore(): INDEPENDENT of the aim solver: reads the gun's matrixWorld as three.js drew it (sampled right after
// renderer.render), takes the muzzle and a second point 600 back along the bore (gun local -z = barrel, the model's
// convention), and reports against the crosshair point P (the view's centre ray hit): angle, P's distance from the
// bore line, and the screen miss in px at P's depth.
// ogBoards(): every game effect board drawn (vrbFlashBoard sees each), with its world position and screen px from the
// reticle (screen centre + OTS.xoff), its distance from the eye -> Hg ray and the angle at the eye (deg). Positions are
// the GAME's (before the barrel move): a shot flash's position is on the game's own shot ray; the hit spark / blood on
// an actor show where the shot landed.
window.ogCW = async w => {
  GVM.worker.postMessage({type: 'cheat', hp: true, ammo: true, gun: w, all: false, equip: true});
  for (let i = 0; i < 60 && !(OTS.wpn === w && OTS.gun && OTS.gun.userData.id === w); i++) await ogH.wait(100);
  return OTS.wpn;
};
window.ogBoreLast = null;
if (!window._ogRenderHooked) {
  window._ogRenderHooked = true;
  const r0 = renderer.render.bind(renderer);
  renderer.render = function (sc, cam) {
    const r = r0(sc, cam);
    try {
      const g = OTS.gun;
      if (OTS.live && g && g.visible && OTS.P && cam === camera) {
        const mz = g.userData.muzzle.clone(), M = g.localToWorld(mz.clone()), B = g.localToWorld(mz.clone().add(new THREE.Vector3(0, 0, 600)));
        const d = M.clone().sub(B).normalize(), toP = OTS.P.clone().sub(M), L = toP.length();
        const ang = d.angleTo(toP) * 180 / Math.PI, off = toP.clone().sub(d.clone().multiplyScalar(toP.dot(d))).length();
        const rc = renderer.domElement.getBoundingClientRect(), q1 = M.clone().addScaledVector(d, L).project(cam), q0 = OTS.P.clone().project(cam);
        const px = Math.hypot((q1.x - q0.x) * rc.width / 2, (q1.y - q0.y) * rc.height / 2);
        // no OTS state at all: the drawn camera's centre ray (its matrixWorld) against the drawn bore line: their closest
        // distance (skew) and where along the centre ray it falls (xd), to compare with the room hit's depth (Pd)
        const C = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld), fw = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld);
        const w0 = C.clone().sub(M), bb = fw.dot(d), dd = fw.dot(w0), ee = d.dot(w0), den = 1 - bb * bb;
        const sc = den > 1e-9 ? (bb * ee - dd) / den : 0, tc = den > 1e-9 ? (ee - bb * dd) / den : 0;
        const skew = C.clone().addScaledVector(fw, sc).sub(M.clone().addScaledVector(d, tc)).length(), xd = sc, Pd = OTS.P.clone().sub(C).dot(fw);
        const angPa = OTS.Pa ? d.angleTo(OTS.Pa.clone().sub(M)) * 180 / Math.PI : null;   // vs the barrel's own aim point (P clamped past the muzzle)
        window.ogBoreLast = {ang, angPa, skew, xd, Pd, off, px, L, wpn: OTS.wpn, aimW: OTS.aimW, fire: !!OTS.fire, act: !!OTS.act};
      }
    } catch (e) { window.ogBoreLast = {err: String(e)}; }
    return r;
  };
}
window.ogBore = async (n = 20) => {
  const a = [];
  for (let i = 0; i < n; i++) { await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); if (ogBoreLast && !ogBoreLast.err && !ogBoreLast.act && ogBoreLast.aimW > 0.95) a.push(ogBoreLast); }   // aimed only: not the raise / reload clip

  const s = k => { const v = a.map(x => x[k]).sort((x, y) => x - y); return v.length ? [+v[v.length >> 1].toFixed(3), +v[v.length - 1].toFixed(3)] : null; };
  return {n: a.length, ang: s('ang'), angPa: s('angPa'), skew: s('skew'), xd: s('xd'), Pd: s('Pd'), off: s('off'), px: s('px'), L: s('L')};
};
window.ogBoardLog = null;
if (!window._ogBoardHooked && typeof vrbFlashBoard === 'function') {
  window._ogBoardHooked = true;
  const f0 = vrbFlashBoard;
  vrbFlashBoard = function (b, sp) {
    // the game's own position, before the OTS / VR wrappers move a shot flash to our barrel: the shot effect 80098A28
    // draws the flash on the game's crosshair ray 2000 in front of its eye, so the flash's game position IS the game's
    // shot direction (gp)
    let gp = null;
    try { if (sp.parent) { sp.parent.updateMatrixWorld(); gp = sp.parent.localToWorld(sp.position.clone()); } } catch (e) {}
    const r = f0.apply(this, arguments);
    if (window.ogBoardLog) {
      try {
        sp.updateMatrixWorld(true);
        const p0 = new THREE.Vector3().setFromMatrixPosition(sp.matrixWorld), moved = gp && p0.distanceTo(gp) > 1, p = gp || p0, q = p.clone().project(camera), rc = renderer.domElement.getBoundingClientRect();
        const sx = q.x * rc.width / 2 - (OTS.xoff ? OTS.xoff[0] : 0), sy = -q.y * rc.height / 2 - (OTS.xoff ? OTS.xoff[1] : 0);
        ogBoardLog.push({f: ogBoardLog.f, key: b.key, fl: b.fl, flash: !!b._fl, px: +Math.hypot(sx, sy).toFixed(2), dx: +sx.toFixed(1), dy: +sy.toFixed(1), eye: +p.distanceTo(OTS.eye || camera.position).toFixed(0), ray: OTS.eye && OTS.Hg ? +(() => { const d = OTS.Hg.clone().sub(OTS.eye).normalize(), v = p.clone().sub(OTS.eye); return v.sub(d.multiplyScalar(v.dot(d))).length(); })().toFixed(0) : null, hg: OTS.eye && OTS.Hg ? +OTS.Hg.distanceTo(OTS.eye).toFixed(0) : null, deg: OTS.eye && OTS.Hg ? +(p.clone().sub(OTS.eye).angleTo(OTS.Hg.clone().sub(OTS.eye)) * 180 / Math.PI).toFixed(3) : null, moved, w: p.toArray().map(Math.round)});
      } catch (e) {}
    }
    return r;
  };
}
window.ogBoards = async (frames = 45) => {
  window.ogBoardLog = []; ogBoardLog.f = 0;
  for (let i = 0; i < frames; i++) { await new Promise(r => requestAnimationFrame(r)); ogBoardLog.f++; }
  const L = ogBoardLog; window.ogBoardLog = null; return L;
};
