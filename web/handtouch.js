// NOT THE GAME - zombies feel the walls with their hands (user, 2026-10-04: "can we make an option to detect zombie
// hands touching the wall to make him detect the wall and go the other way"; "they are going partially through walls
// which is unrealistic"). The game collides only the actor's centre with the room's collision lines (the mover
// 8007FCFC / 8007D080), and those lines sit inside the drawn walls by a median 400-520 units (ROOM_3_0AF, 3_1AC,
// A_06A: a level ray from each line's midpoint to the nearest wall face, range 0..850), so a zombie on the line with
// its arms out (reach 600+) has its hands in the wall, and where a line is on the face, half its body.
// On: each zombie's reach - per coordinate, the corner farthest from the joint (fingertips, head, feet) - is tested on
// a level ray from the body's centre against the room mesh's wall faces (|n.y| < 0.5, front side only, so a face the
// centre is already behind does not count). A point past a face:
//   - the zombie is pushed back along the face's normal by the depth (navSlide: never across a collision line);
//   - in viewer mode the mover's wall flag (+0x320 & 0x20, ai.wall) is raised, which is the record's own reaction:
//     a wanderer (sub 1/2, zWander = 800FA4BC / 800FA648) stops and turns away in place;
//   - a hunter (sub 3) turns toward the wall's tangent nearer its heading (HT_TURN a frame against the hunt's 0x28
//     toward the player), so it walks along the wall with a hand on it instead of into it.
// Game mode: the push only, on the drawn position (the VM's AI and hit tests keep the game's). Off (checkbox
// handTouch) = exactly the game. Not done: the other ground enemies (zombies only, as asked), the doors.
const HT = {on: true, key: null, tri: null, grid: null, nt: 0, hits: 0, stamp: null, sn: 0, last: null};
const HT_CELL = 512, HT_MIN = 120, HT_PAD = 40, HT_TURN = 0x50, HT_MAXPUSH = 300, HT_REPOSE = 200;
const HT_SKIP = new Set([7, 9, 11, 12]);            // death, head, the two grabs (placed against the player)
const HT_TIPS = new WeakMap();
// the room's wall faces in game coordinates: per triangle a, e1 = b - a, e2 = c - a, the unit normal (front side)
function htBuild() {
  if (typeof meshes === 'undefined' || typeof root === 'undefined') return false;
  const ms = meshes.filter(m => m && m.isMesh && m.geometry && m.geometry.attributes.position);
  const key = ms.length + ':' + ms.map(m => m.id).join(',');
  // the faces as the room is drawn NOW: catShowFrame re-poses the room (a new catMats) when the game moves a room object.
  // Built once per room, 12/10's double doors stayed closed here after the game had folded them open (objects 2/3 at
  // scale 413/4096): the zombie walking through the doorway was shoved -350..+200 a frame through leaves that were not
  // drawn (user 2026-11-04: "glitches its animations at the threshold of the open double doors"). A rebuild is ~1 ms;
  // a room that animates every frame rebuilds at most every HT_REPOSE ms.
  const pm = typeof catMats !== 'undefined' ? catMats : null, now = performance.now();
  if (HT.key === key && HT.tri && (HT.pm === pm || now - HT.pt < HT_REPOSE)) return true;
  HT.key = key; HT.pm = pm; HT.pt = now;
  root.updateMatrixWorld();
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), M = new THREE.Matrix4(), v = [0, 1, 2].map(() => new THREE.Vector3());
  const out = [];
  for (const m of ms) {
    M.multiplyMatrices(inv, m.matrixWorld);
    const fl = M.determinant() < 0 ? -1 : 1;           // a mirrored mesh turns its winding over
    const P = m.geometry.attributes.position, I = m.geometry.index, n = I ? I.count : P.count;
    for (let i = 0; i + 2 < n; i += 3) {
      for (let j = 0; j < 3; j++) v[j].fromBufferAttribute(P, I ? I.getX(i + j) : i + j).applyMatrix4(M);
      const ax = v[0].x, ay = v[0].y, az = v[0].z, e1x = v[1].x - ax, e1y = v[1].y - ay, e1z = v[1].z - az;
      const e2x = v[2].x - ax, e2y = v[2].y - ay, e2z = v[2].z - az;
      // root = 180 degrees about X (scale 1,-1,-1): a rotation, so the world's front-side winding holds here
      let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      const l = Math.hypot(nx, ny, nz); if (!l) continue;
      nx *= fl / l; ny *= fl / l; nz *= fl / l;
      if (Math.abs(ny) >= 0.5) continue;              // floors, ceilings, slopes under 60 degrees
      out.push(ax, ay, az, e1x, e1y, e1z, e2x, e2y, e2z, nx, ny, nz);
    }
  }
  HT.tri = new Float64Array(out); HT.nt = out.length / 12; HT.grid = new Map(); HT.stamp = new Uint32Array(HT.nt); HT.sn = 0;
  const T = HT.tri;
  for (let t = 0; t < HT.nt; t++) {
    const o = t * 12, xs = [T[o], T[o] + T[o + 3], T[o] + T[o + 6]], zs = [T[o + 2], T[o + 2] + T[o + 5], T[o + 2] + T[o + 8]];
    const x0 = Math.floor(Math.min(...xs) / HT_CELL), x1 = Math.floor(Math.max(...xs) / HT_CELL);
    const z0 = Math.floor(Math.min(...zs) / HT_CELL), z1 = Math.floor(Math.max(...zs) / HT_CELL);
    for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
      const k = gx + ',' + gz; let c = HT.grid.get(k); if (!c) HT.grid.set(k, c = []); c.push(t);
    }
  }
  return true;
}
// the nearest front wall face on the level ray (ox, oy, oz) + t (dx, 0, dz), 0 < t < len: {t, nx, nz} or null
function htRay(ox, oy, oz, dx, dz, len) {
  const T = HT.tri; if (!T || !HT.nt) return null;
  if (++HT.sn === 0xFFFFFFFF) { HT.stamp.fill(0); HT.sn = 1; }
  const ex = ox + dx * len, ez = oz + dz * len;
  const x0 = Math.floor(Math.min(ox, ex) / HT_CELL), x1 = Math.floor(Math.max(ox, ex) / HT_CELL);
  const z0 = Math.floor(Math.min(oz, ez) / HT_CELL), z1 = Math.floor(Math.max(oz, ez) / HT_CELL);
  let best = null, bt = len;
  for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
    const c = HT.grid.get(gx + ',' + gz); if (!c) continue;
    for (const t of c) {
      if (HT.stamp[t] === HT.sn) continue;
      HT.stamp[t] = HT.sn;
      const o = t * 12;
      if (T[o + 9] * dx + T[o + 11] * dz >= 0) continue;   // seen from behind
      const e1x = T[o + 3], e1y = T[o + 4], e1z = T[o + 5], e2x = T[o + 6], e2y = T[o + 7], e2z = T[o + 8];
      // Moller-Trumbore with D = (dx, 0, dz)
      const px = -dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y;
      const det = e1x * px + e1y * py + e1z * pz; if (Math.abs(det) < 1e-9) continue;
      const inv = 1 / det, sx = ox - T[o], sy = oy - T[o + 1], sz = oz - T[o + 2];
      const u = (sx * px + sy * py + sz * pz) * inv; if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
      const w = (dx * qx + dz * qz) * inv; if (w < 0 || u + w > 1) continue;
      const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (tt > 0 && tt < bt) { bt = tt; best = {t: tt, nx: T[o + 9], nz: T[o + 11]}; }
    }
  }
  return best;
}
// per coordinate of a model, its corner farthest from the joint (in the joint's frame)
function htTips(meta) {
  let t = HT_TIPS.get(meta);
  if (t) return t;
  const far = new Map();
  for (const c of meta.corners || []) {
    const d = c[0] * c[0] + c[1] * c[1] + c[2] * c[2], f = far.get(c[3]);
    if (!f || d > f[3]) far.set(c[3], [c[0], c[1], c[2], d]);
  }
  t = [...far.entries()].map(([k, f]) => [k, [f[0], f[1], f[2]]]);
  HT_TIPS.set(meta, t);
  return t;
}
// the deepest reach past a wall face: {depth, nx, nz} (n = the face's level normal, into the room) or null
function htProbe(a) {
  const x = a.o.position.x, z = a.o.position.z;
  let best = null;
  for (const [k, p] of htTips(a.meta)) {
    if (a.clip && k >= a.clip.n) continue;
    const w = actorCoordWorld(a, k, p), hx = w[0] - x, hz = w[2] - z, h = Math.hypot(hx, hz);
    if (h < HT_MIN) continue;
    const dx = hx / h, dz = hz / h, len = h + HT_PAD, r = htRay(x, w[1], z, dx, dz, len);
    if (!r) continue;
    const nl = Math.hypot(r.nx, r.nz) || 1, nx = r.nx / nl, nz = r.nz / nl;
    const depth = (len - r.t) * -(dx * nx + dz * nz);
    if (depth > 0 && (!best || depth > best.depth)) best = {depth, nx, nz, k};
  }
  return best;
}
function htZombie(a) { return a && a.e && a.e.behaviour < 0x0B && a.o && a.o.visible && !a.dead && a.meta && a.meta.corners; }
// viewer mode, after the enemy ticks (this file loads after floorfollow.js): push, wall flag, turn
function htTick() {
  if (!HT.on || gameDrives() || typeof evActors === 'undefined' || !evGroup || evSeq || !htBuild()) return;
  const p = evTarget();
  for (const a of evActors) {
    if (!htZombie(a) || !a.ai || evDormant(a) || HT_SKIP.has(a.ai.sub)) continue;
    let r = null;
    for (let n = 0; n < 2; n++) {                       // twice: a corner has two faces
      const h = htProbe(a); if (!h) break;
      r = r || h;
      const m = Math.min(HT_MAXPUSH, h.depth + 1), st = navSlide(a.o.position.x, a.o.position.z, h.nx * m, h.nz * m);
      a.o.position.x = st.x; a.o.position.z = st.z;
    }
    a.ht = r;
    if (!r) continue;
    HT.hits++; HT.last = r;
    a.ai.wall = true;                                   // +0x320 & 0x20: the record's own wall reaction
    if (a.ai.sub === 3) {
      const y = a.ai.yaw * Math.PI / 2048, fx = Math.sin(y), fz = Math.cos(y);
      let tx = -r.nz, tz = r.nx;
      const f = tx * fx + tz * fz;
      if (Math.abs(f) < 0.2 && p) { if (tx * (p.x - a.o.position.x) + tz * (p.z - a.o.position.z) < 0) { tx = -tx; tz = -tz; } }
      else if (f < 0) { tx = -tx; tz = -tz; }
      const want = Math.round(Math.atan2(tx, tz) * 2048 / Math.PI) & 0xfff, d = ((want - a.ai.yaw + 0x800) & 0xfff) - 0x800;
      a.ai.yaw = (a.ai.yaw + Math.max(-HT_TURN, Math.min(HT_TURN, d))) & 0xfff;
      zFace(a);
    }
  }
}
gameEvery(htTick);
// game mode, per render after the pose and floorfollow's Y (gamevm.js gvmBlend): the drawn position only
function htApply(a) {
  if (!HT.on || !htZombie(a) || !htBuild()) return;
  if (a.gvm && HT_SKIP.has(a.gvm.sub)) return;
  for (let n = 0; n < 2; n++) {
    const h = htProbe(a); if (!h) break;
    const m = Math.min(HT_MAXPUSH, h.depth + 1);
    a.o.position.x += h.nx * m; a.o.position.z += h.nz * m;
    a.ht = h;
  }
}
{ const el = document.getElementById('handTouch');
  if (el) { HT.on = el.checked; el.addEventListener('change', () => { HT.on = el.checked; }); } }
