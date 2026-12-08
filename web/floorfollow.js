// NOT THE GAME - enemies follow the floor (user, 2026-10-04: in the prison shower room, ROOM_3_1AC, "zombies that are
// on those elevated surfaces sink into it"; "add some ability to step down and step up"). The game never collides Y:
// the mover 8007FCFC only adds +0x880 to +0x19C, every spawn in that room is at y 0, and the actor is drawn at its
// coordinate +0x180 (t = +0x198, the position). Measured, tools/vm/zy.js s3_7: actor 801f1c60 walks onto the right
// platform (x 4121 -> 4811) at y 0, so in the game it stands 200 deep in the 200-high ends (x <= -4000, x >= 3000).
// On: every ground enemy is drawn on the room mesh's floor under it - a ray down from FF_UP above the floor it stands
// on, the first level face - and steps to a new height at FF_RATE units a game frame (a 200 step in 5 frames).
// Bounded by FF_MAX from the game's own Y: a level face further away means the mesh and the game disagree (all-room
// sweep, 198 ground spawns: ROOM_10_3A6 Hunter 237 walks at y 0 over a 1500-deep area with no floor face at 0 and no
// wall around it; ROOM_4_10A's two 0x12 at 500), and then the game's Y is drawn. Searched from the game's current Y,
// not the spawn's, so jumpers (spawns at -2450..-4200) follow the floor once they land.
// Draw only: the AI ports, the game VM and the hit tests keep the game's Y. In viewer mode the offset is taken off
// before the enemy ticks (ffPre, first on the clock) and put back after them (ffPost), so code that reads the
// position during a tick (a host's baseY, the push test) sees the game's value; in game mode gvmBlend calls ffApply
// after each render's position. Off (checkbox floorFollow) = exactly the game.
const FF = {on: true, cache: new Map(), meshes: null, n: 0, rc: null};
const FF_UP = 320, FF_DOWN = 1500, FF_RATE = 40, FF_CELL = 32, FF_MAX = 320;
// ground walkers only: zombies 0x00..0x0A, 0x0B, 0x12, 0x13/0x14, the Tyrant 0x16/0x17, 0x1C, 0x1E, 0x1F, 0x20, 0x21.
// Left out: 0x0C (flyer), 0x0D (Licker), 0x0F and 0x10/0x11 (wall and ceiling crawlers), 0x1A (ceiling leaper).
const FF_TYPES = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0x0B, 0x12, 0x13, 0x14, 0x16, 0x17, 0x1C, 0x1E, 0x1F, 0x20, 0x21]);
const FF_DOWNV = new THREE.Vector3(0, -1, 0), FF_V = new THREE.Vector3(), FF_N = new THREE.Vector3();
// The floor height (game y, negative up) under (x, z), searching down from game y `from`; null = no level face there.
function ffFloor(x, z, from) {
  if (typeof meshes === 'undefined' || !meshes.length) return null;
  if (FF.meshes !== meshes || FF.n !== meshes.length) { FF.meshes = meshes; FF.n = meshes.length; FF.cache.clear(); }
  const qx = Math.round(x / FF_CELL), qz = Math.round(z / FF_CELL), qf = Math.round(from / 16);
  const k = qx + ',' + qz + ',' + qf;
  if (FF.cache.has(k)) return FF.cache.get(k);
  const rc = FF.rc || (FF.rc = new THREE.Raycaster());
  root.updateMatrixWorld();
  rc.set(root.localToWorld(FF_V.set(qx * FF_CELL, qf * 16, qz * FF_CELL)), FF_DOWNV);
  rc.near = 0; rc.far = FF_UP + FF_DOWN;
  let y = null;
  for (const h of rc.intersectObjects(meshes.filter(m => m.isMesh && m.visible), false)) {
    if (!h.face) continue;
    FF_N.copy(h.face.normal).transformDirection(h.object.matrixWorld);
    if (Math.abs(FF_N.y) < 0.7) continue;                 // a wall or a slope steeper than 45 degrees
    y = Math.round(root.worldToLocal(h.point.clone()).y); break;
  }
  if (FF.cache.size > 50000) FF.cache.clear();
  FF.cache.set(k, y);
  return y;
}
// NOT THE GAME, draw only (user 2026-11-12, 2/261: "did you move lickers below ceiling" / "move them up to make contact";
// B/13B: "make sure they make contact", "also make sure they don't clip into slanted parts of the ceiling").
// The game hangs a ceiling Licker at its record's Y with no collision in Y (as for the floor above); the fixed cameras
// hide the gap, the free camera shows it floating or poking through. A Licker (0x0D / 0x0E) off the floor (body bottom
// more than 300 over the floor under it) is drawn moved in Y so that its closest body point touches the ceiling: every
// sampled vertex of the posed body measures its gap to the first opaque face above it that faces down (flat or slanted,
// a cornice too), and the body moves by the smallest gap - up to FF_CEIL_MAX up, FF_CEIL_IN down when a part pokes in.
// At FF_RATE a game frame like the floor steps. On the floor or with no ceiling within reach = the game's Y.
// Measured 2/261: records y -4000, body top -4100..-4210 (pose), ceiling -5000: an 800-900 gap.
const FF_LICK = new Set([0x0D, 0x0E]), FF_CEIL_MAX = 1200, FF_CEIL_IN = 500, FF_CEIL_RATE = 120, FF_UPV = new THREE.Vector3(0, 1, 0), FF_P = new THREE.Vector3();
const FF_CC = new Map();
// The first opaque downward-facing face (normal more than 17 degrees from vertical walls) above (x, z) from game y
// `from`, as its game y; null = none within 4000.
function ffCeil(x, z, from) {
  if (typeof meshes === 'undefined' || !meshes.length) return null;
  if (FF_CC.m !== meshes || FF_CC.n !== meshes.length) { FF_CC.clear(); FF_CC.m = meshes; FF_CC.n = meshes.length; }
  const qx = Math.round(x / 24), qz = Math.round(z / 24), qf = Math.round(from / 64), k = qx + ',' + qz + ',' + qf;
  if (FF_CC.has(k)) return FF_CC.get(k);
  const rc = FF.rc || (FF.rc = new THREE.Raycaster());
  root.updateMatrixWorld();
  rc.set(root.localToWorld(FF_V.set(qx * 24, qf * 64, qz * 24)), FF_UPV); rc.near = 0; rc.far = 4000;
  let y = null;
  for (const h of rc.intersectObjects(meshes.filter(m => m.isMesh && m.visible && (m.userData.bl === undefined || m.userData.bl === 'o')), false)) {
    if (!h.face) continue;
    FF_N.copy(h.face.normal).transformDirection(h.object.matrixWorld);
    if (FF_N.y > -0.3) continue;                            // walls, and faces turned up
    y = root.worldToLocal(h.point.clone()).y; break;
  }
  if (FF_CC.size > 100000) FF_CC.clear();
  FF_CC.set(k, y);
  return y;
}
// the posed body with the actor at `oy`: top, bottom, middle (game y, root space) and up to 120 sampled vertices [x, y, z]
function ffBodyY(v, oy) {
  const ms = []; v.o.traverse(m => { if (m.isMesh && m.visible && m.geometry && m.geometry.attributes.position) ms.push(m); });
  if (!ms.length) return null;
  const y0 = v.o.position.y; v.o.position.y = oy; v.o.updateMatrixWorld(true);
  let top = Infinity, bot = -Infinity, nv = 0; const pts = [];
  for (const m of ms) nv += m.geometry.attributes.position.count;
  const step = Math.max(1, Math.floor(nv / 120)); let n = 0;
  for (const m of ms) {
    const P = m.geometry.attributes.position.array;
    for (let i = 0; i < P.length; i += 3, n++) {
      const q = root.worldToLocal(m.localToWorld(FF_P.set(P[i], P[i + 1], P[i + 2])));
      if (q.y < top) top = q.y; if (q.y > bot) bot = q.y;
      if (n % step === 0) pts.push([q.x, q.y, q.z]);
    }
  }
  v.o.position.y = y0; v.o.updateMatrixWorld(true);
  return top < bot ? {top, bot, mid: (top + bot) / 2, pts} : null;
}
// rooms with no continuous ceiling to touch: the snap target jumps at every trough/cornice edge, so the game's Y is drawn
// (B/13B: only light troughs over a void; its ceiling fill was removed at the user's request, 2026-11-12)
const FF_CEIL_SKIP = new Set(['ROOM_B_13B']);
function ffCeilWants(v) { return FF.on && v.e && FF_LICK.has(v.e.behaviour) && v.o && !(typeof cur !== 'undefined' && cur && cur.d && FF_CEIL_SKIP.has(cur.d.id)); }
function ffWants(v) { return FF.on && v.e && (FF_TYPES.has(v.e.behaviour) || FF_LICK.has(v.e.behaviour)) && v.o; }
// dt in game frames. The game's Y is whatever was last written to the position (anything but our own value).
function ffApply(v, dt) {
  const o = v.o; if (!o) return;
  const s = v.ff || (v.ff = {off: 0, last: NaN, base: 0, init: false});
  const base = o.position.y === s.last ? s.base : o.position.y;
  let off = s.off;
  if (ffCeilWants(v)) {
    const b = ffBodyY(v, base);
    const fl = b && ffFloor(o.position.x, o.position.z, b.mid), air = b && (fl === null || fl - b.bot > 300);
    let gap = NaN;                                            // game y grows down: a point under its ceiling has y > c
    if (air) for (const q of b.pts) {
      const c = ffCeil(q[0], q[2], Math.min(q[1] + 1500, b.bot + 200));
      if (c !== null && !(q[1] - c >= gap)) gap = q[1] - c;
    }
    // eased both ways at FF_CEIL_RATE: an instant pull-out made Lickers spike up and down while crawling under trough
    // and cornice edges (user 2026-11-12, B/13B: "the lickers spike up and down during ceiling walk")
    const want = gap >= -FF_CEIL_IN && gap <= FF_CEIL_MAX ? -gap : 0, m = FF_CEIL_RATE * dt, d = want - off;
    off = !s.init ? want : Math.abs(d) <= m ? want : off + Math.sign(d) * m;
    s.init = true; s.gap = gap;
  } else if (FF_LICK.has(v.e && v.e.behaviour) && base < -1500) {
    off = 0; s.init = false;                                  // a ceiling Licker in an FF_CEIL_SKIP room: the game's Y (floor
                                                              // follow took B/13B's trough panel at -3200 for a floor: 308 jumps)
  } else if (ffWants(v)) {
    const f = ffFloor(o.position.x, o.position.z, base + off - FF_UP);   // base = the game's Y this frame
    const want = f !== null && Math.abs(f - base) <= FF_MAX ? f - base : 0, m = FF_RATE * dt, d = want - off;
    off = !s.init ? want : Math.abs(d) <= m ? want : off + Math.sign(d) * m;
    s.init = true;
  } else { off = 0; s.init = false; }
  s.off = off; s.base = base;
  o.position.y = base + off; s.last = o.position.y;
}
function ffPre() {
  if (gameDrives() || typeof evActors === 'undefined') return;
  for (const v of evActors) if (v.ff && v.o && v.o.position.y === v.ff.last) { v.o.position.y = v.ff.base; v.ff.last = NaN; }
}
function ffPost() {
  if (gameDrives() || typeof evActors === 'undefined') return;
  for (const v of evActors) if (v.ff || ffWants(v)) ffApply(v, 1);
}
GCLK.fns.unshift(ffPre);                                   // before every enemy tick
gameEvery(ffPost);                                         // after them (this file loads after play.js, before dropshadow.js)
{ const el = document.getElementById('floorFollow');
  if (el) { FF.on = el.checked; el.addEventListener('change', () => { FF.on = el.checked; }); } }
