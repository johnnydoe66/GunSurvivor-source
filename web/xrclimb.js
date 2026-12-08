// NOT THE GAME: climbing ladders in the headset (user 2026-11-29: "also create climbing mechanic for VR"; the 3D ladders
// were rebuilt with 6 cm rails and rungs "for future VR climbing"). The game itself has no climbing: its player stays on
// the floor (the game's own y). The climb lifts the headset's rig above the game's eye; the game player does not move.
// - What can be grabbed: the room's roomfill "climb" list (mods/roomfill/<ROOM>.json, written by the tools that build
//   the 3D ladders, e.g. tools/sewer33afill.py ladder3d): segments {a: [x,y,z], b: [x,y,z], r} in the room file's
//   coordinates (r = the pipe radius). Turned into world space with the room mesh's matrix when the room changes.
// - Grab: a controller's grip button (squeezed past XRC_ON, let go under XRC_OFF), or a tracked hand's fist (the middle
//   finger bent past XRC_FIST degrees), with the hand within the pipe's radius + XRC_REACH of a segment. The last hand
//   to grab holds; the other may let go.
// - While held, the hand stays where it took the pipe: moving it down lifts the body (classic VR climbing), only the
//   vertical part (ladders stand upright; sideways the game's own walk still moves). Walking (left stick / pinch) is held
//   off while off the floor by more than XRC_WALK.
// - Let go of everything: the body falls back to the game's floor (XRC_G, mm/s^2), no fall damage.
// - Top: the head goes no higher than the highest segment + XRC_TOP.
// - The game's own camera (doors, cutscenes) or a room change lets go and puts the body back on the floor at once.
// Hook: xr.js xrPre adds xrClimbTick(R, dt) to the rig's height right after it puts the head on the game's eye.
// Physical climbing (option, F10 > Game "VR: physical ladder climbing", gsVr_climbPhys, default ON; user 2026-11-30: "when
// the player in vr grabs the ladder, climbs it and reaches a certain trigger with his head, the transition cutscene
// happens, as an option (physical climbing) if disabled usual trigger happens"):
// - the room's climb segments are grouped into ladders (ends within XRC_JOIN in x / z); a ladder whose bottom is more
//   than XRC_HIGH above the floor cannot be reached (2/261's broken stubs) and is left out;
// - a ladder taller than XRC_UP goes up (4/000, 4/077: door animation 37; 3/33A manholes: 84), a shorter one goes down
//   (4/032 pits: 38, A/06A: 85): measured from the game's own door records;
// - the worker (gvmworker.js ladPhysPad) holds off the action button at the ladder's trigger zones, so walking up +
//   action no longer starts them;
// - up: holding the ladder with the head at its top - XRC_HEAD fires the ladder's zone; down: holding it, the body
//   lowered XRC_DOWN below the floor (pull yourself down: hand up) fires it; the body goes no lower than XRC_DOWN_MAX
//   and rises back to the floor when let go. The worker then walks the player into the zone (up + action), and the
//   game's own door script runs: lock, message or the transition.
// Off (or not in the headset): the game's usual trigger.
const XRC = {room: null, segs: [], top: -Infinity, gen: 0, dy: 0, vy: 0, hold: null, prev: {left: false, right: false},
  lads: [], fired: false, sent: '', log: {grabs: 0, misses: 0, maxDy: 0, fires: 0}};
const XRC_ON = 0.6, XRC_OFF = 0.35, XRC_FIST = 150, XRC_FIST_OFF = 110, XRC_REACH = 60, XRC_WALK = 120, XRC_G = 9810,
  XRC_TOP = 300, XRC_ON_FLOOR = 2, XRC_JOIN = 1500, XRC_HIGH = 1200, XRC_UP = 2000, XRC_HEAD = 250, XRC_DOWN = 400,
  XRC_DOWN_MAX = 700, XRC_RISE = 1500;
function xrcPhysOn() { return typeof XR !== 'undefined' && !!XR.on && XR.cfg.climbPhys !== false; }
// the worker's copy: the room's ladders (game x / z of their segment ends) and the option's state, sent when they change
function xrcSync() {
  const on = xrcPhysOn() && XRC.lads.length > 0, key = (on ? 1 : 0) + '|' + XRC.room + '|' + XRC.lads.length;
  if (key === XRC.sent || typeof GVM === 'undefined' || !GVM.worker) return;
  XRC.sent = key;
  GVM.worker.postMessage({type: 'ladPhys', on, lads: XRC.lads.map(L => L.pts)});
}
setInterval(xrcSync, 500);
function xrcLadders(F) {
  const S = F.climb, par = S.map((_, i) => i), f = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  for (let i = 0; i < S.length; i++) for (let j = 0; j < i; j++)
    if ([S[i].a, S[i].b].some(p => [S[j].a, S[j].b].some(q => Math.hypot(p[0] - q[0], p[2] - q[2]) < XRC_JOIN))) par[f(i)] = f(j);
  const G = new Map();
  S.forEach((s, i) => { const r = f(i); if (!G.has(r)) G.set(r, []); G.get(r).push(i); });
  const lads = [], of = S.map(() => -1);
  for (const ix of G.values()) {
    const ys = ix.flatMap(i => [S[i].a[1], S[i].b[1]]), top = Math.min(...ys), bot = Math.max(...ys);   // game y: down
    if (bot < -XRC_HIGH) continue;
    for (const i of ix) of[i] = lads.length;
    lads.push({pts: ix.flatMap(i => [[S[i].a[0], S[i].a[2]], [S[i].b[0], S[i].b[2]]]), up: -top > XRC_UP});
  }
  return {lads, of};
}

// the current room's climb segments in world space (async: the fill json is already fetched by the room load)
function xrcRoom() {
  const id = typeof cur !== 'undefined' && cur && cur.kind === 'cat' && cur.d ? cur.d.id : null;
  const m = typeof meshes !== 'undefined' && meshes && meshes[0];
  if (id === XRC.room && (XRC.segs.length || !m || XRC.m === m)) return;
  XRC.room = id; XRC.segs = []; XRC.top = -Infinity; XRC.m = m; XRC.hold = null; XRC.dy = 0; XRC.vy = 0; XRC.lads = []; XRC.fired = false;
  if (!id || !m || typeof RF === 'undefined' || !RF.files[id]) return;
  const g = ++XRC.gen;
  Promise.resolve(RF.files[id]).then(F => {
    if (g !== XRC.gen || !F || !F.climb) return;
    m.updateMatrixWorld(true);
    const W = p => new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(m.matrixWorld);
    const L = xrcLadders(F);
    XRC.segs = F.climb.map((s, i) => ({a: W(s.a), b: W(s.b), r: s.r || 30, what: s.what || '', lad: L.of[i]}));
    XRC.top = Math.max(...XRC.segs.map(s => Math.max(s.a.y, s.b.y)));
    XRC.lads = L.lads.map((l, k) => Object.assign(l, {top: Math.max(...XRC.segs.filter(s => s.lad === k).map(s => Math.max(s.a.y, s.b.y)))}));
    xrcSync();
  });
}
// the nearest segment point to p within reach, or null
function xrcNear(p) {
  let best = null, bd = Infinity;
  const ab = new THREE.Vector3(), ap = new THREE.Vector3(), q = new THREE.Vector3();
  for (const s of XRC.segs) {
    ab.subVectors(s.b, s.a); ap.subVectors(p, s.a);
    const t = Math.max(0, Math.min(1, ap.dot(ab) / Math.max(1e-6, ab.lengthSq())));
    q.copy(s.a).addScaledVector(ab, t);
    const d = q.distanceTo(p) - s.r;
    if (d < XRC_REACH && d < bd) { bd = d; best = {s, d}; }
  }
  return best;
}
function xrcFist(side) {
  const n = ['metacarpal', 'phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'].map(k => xrJoint(side, 'middle-finger-' + k));
  if (n.some(j => !j)) return null;
  const p = n.map(j => j.position);
  let a = 0;
  for (let i = 1; i < 4; i++) a += p[i].clone().sub(p[i - 1]).angleTo(p[i + 1].clone().sub(p[i]));
  return a * 180 / Math.PI;
}
// a hand's grab state and its position in the rig's own space (metres, the reference space): controller grip or hand
function xrcHand(side) {
  const was = XRC.prev[side];
  const i = XR.src.findIndex(s => s && s.handedness === side && !s.hand);
  if (i >= 0 && XR.src[i].gamepad) {
    const o = XR.grips[i], v = XR.src[i].gamepad.buttons[1] ? XR.src[i].gamepad.buttons[1].value : 0;
    if (!o || !o.visible) return null;
    return {on: was ? v > XRC_OFF : v > XRC_ON, loc: o.position.clone()};
  }
  const w = xrJoint(side, 'wrist'), mid = xrJoint(side, 'middle-finger-phalanx-proximal'), c = xrcFist(side);
  if (!w || !mid || c === null) return null;
  return {on: was ? c > XRC_FIST_OFF : c > XRC_FIST, loc: w.position.clone().lerp(mid.position, 0.6)};   // the palm
}
// once a frame from xrPre, the rig placed with the head on the game's eye (no climb yet); returns the lift (world units)
function xrClimbTick(R, dt) {
  xrcRoom();
  const own = typeof xrGameCam === 'function' && xrGameCam();
  if (own || !XRC.segs.length) { XRC.hold = null; XRC.dy = 0; XRC.vy = 0; XRC.prev.left = XRC.prev.right = false; return 0; }
  const toWorld = loc => loc.clone().multiplyScalar(VRB_M).applyQuaternion(R.quaternion).add(R.position).add(new THREE.Vector3(0, XRC.dy, 0));
  for (const side of ['left', 'right']) {
    const h = xrcHand(side), on = !!(h && h.on);
    if (on && !XRC.prev[side]) {   // a new grab: only on a pipe
      const n = xrcNear(toWorld(h.loc));
      if (n) { XRC.hold = {side, y0: h.loc.y, dy0: XRC.dy, s: n.s}; XRC.vy = 0; XRC.log.grabs++; } else XRC.log.misses++;
    }
    if (!on && XRC.hold && XRC.hold.side === side) {   // let go: the other hand takes over if it is closed on a pipe
      XRC.hold = null;
      const o = side === 'left' ? 'right' : 'left', ho = xrcHand(o);
      const no = ho && ho.on && XRC.prev[o] ? xrcNear(toWorld(ho.loc)) : null;
      if (no) XRC.hold = {side: o, y0: ho.loc.y, dy0: XRC.dy, s: no.s};
    }
    if (XRC.hold && XRC.hold.side === side && h && on) { XRC.dy = XRC.hold.dy0 - (h.loc.y - XRC.hold.y0) * VRB_M; XRC.hold.ly = h.loc.y; }
    XRC.prev[side] = on && (XRC.prev[side] || !!XRC.hold);
  }
  if (!XRC.hold && XRC.dy > 0) { XRC.vy += XRC_G * dt; XRC.dy = Math.max(0, XRC.dy - XRC.vy * dt); }
  if (!XRC.hold && XRC.dy < 0) XRC.dy = Math.min(0, XRC.dy + XRC_RISE * dt);   // below the floor (a down ladder): back up
  if (XRC.dy >= 0 && XRC.dy <= XRC_ON_FLOOR) { XRC.vy = 0; if (!XRC.hold) XRC.dy = 0; }
  const L = XRC.hold && XRC.hold.s && XRC.hold.s.lad >= 0 && xrcPhysOn() ? XRC.lads[XRC.hold.s.lad] : null;
  const low = L && !L.up ? -XRC_DOWN_MAX : Math.min(0, XRC.dy);   // only a held down ladder takes the body under the floor
  const dyC = Math.max(low, Math.min(XRC.dy, Math.max(0, XRC.top + XRC_TOP - camera.position.y)));
  if (!XRC.hold) XRC.fired = false;
  if (L && !XRC.fired && (L.up ? camera.position.y + dyC >= L.top - XRC_HEAD : dyC <= -XRC_DOWN)) {
    XRC.fired = true; XRC.log.fires++;
    if (typeof GVM !== 'undefined' && GVM.worker) GVM.worker.postMessage({type: 'ladPhys', fire: XRC.hold.s.lad});
  }
  // clamped (top or floor) while held: the hand slides on the pipe, so it re-takes it here (no dead zone coming back)
  if (dyC !== XRC.dy && XRC.hold && XRC.hold.ly !== undefined) { XRC.hold.dy0 = dyC; XRC.hold.y0 = XRC.hold.ly; }
  XRC.dy = dyC;
  XRC.log.maxDy = Math.max(XRC.log.maxDy, XRC.dy);
  if (Math.abs(XRC.dy) > XRC_WALK) for (const k of ['w', 'a', 's', 'd']) { fps.keys.delete(k); XR.keys.delete(k); }
  return XRC.dy;
}

// F10 > Game row (the xrsteady.js pattern), default ON, saved as gsVr_climbPhys
(function () {
  const ROWS = [['xrClimbPhys', 'climbPhys', 'VR: physical ladder climbing',
    'NOT the game, VR only: at a ladder that leads to another room, grab it and climb: the head reaching the top (or the body lowered into a pit) starts the game\'s own ladder scene. The action button no longer starts it there. Off = the game\'s usual trigger (walk up + action).']];
  const load = k => { try { return localStorage.getItem('gsVr_' + k) !== '0'; } catch (e) { return true; } };
  const apply = () => { if (typeof XR === 'undefined') return; for (const [, k] of ROWS) XR.cfg[k] = load(k); xrcSync(); };
  if (window.SET_EXTRA && SET_EXTRA[0]) {
    let at = SET_EXTRA[0][1].findIndex(r => r[0] === 'xrSteadyLevel');
    if (at < 0) at = SET_EXTRA[0][1].findIndex(r => r[0] === 'xrHl2Toggle');
    SET_EXTRA[0][1].splice(at < 0 ? 1 : at + 1, 0, ...ROWS.map(([id, , label]) => [id, label, 1, 0]));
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
