// Gameplay mode: walk the room and shoot, with the game's own numbers.
//
// Nothing here invents combat maths. The chain a shot goes through is 0x8008E88C, every step
// truncating, and the tables are the shipped ones carried in <model>.states.json:
//
//   dmg = base[weapon] * resist[kind[weapon]] / 100 * part[weapon][state] / 100 * range% / 100
//
// Enemy HP is rolled at spawn the way 800832D0 rolls it - the cumulative percent table for
// behaviours under 0x0B, the four-entry ladder otherwise. The player has 200 HP (DAT_800A8974,
// stored back as a single byte by FUN_80071EDC). A zombie's hit takes 15, which is record 0x00's
// stat header id 6 and the `atk` the state graph records for sub-state 4. Walking, collision and
// the enemy's own decisions are the existing walk mode and zTick - this file only joins them up.
//
// The enemy's attack is NOT a swing with a contact frame - 800FA828's band-4 tail queues the
// damage and calls the grab the instant the token is granted, and the animation plays after. The
// viewer does the same, so nothing is approximated on that side any more.
//
// TWO THINGS ARE STILL NOT MEASURED, and the HUD says so rather than hiding it:
//   1. The body part. The game gets it free: 8009D120 returns (actor << 4 | part) + 1 from one
//      hit test, and 800717E4 stores the low nibble. Porting that test (291 lines) is the open
//      job; until then part[weapon][state] stays on row 2, the plain body row.
//   2. The death animation. Sub-state 7 is a five-entry phase table at 0x800F843C that picks a
//      clip from the reaction code +0x85E; only the code-25 branch (clip 26) is read, so other
//      reaction codes hold their last frame instead of falling.

const PLAY_HP = 200;              // DAT_800A8974
const PLAY_PART_ROW = 2;          // the plain body row - see note 2 above
const PLAY_HIT_CLIP = 8;          // record 0x00 sub-state 6 clips are [8, 14, 16]; which one is
                                  // picked comes from the 0x800F8374 jump table, not read yet
const PLAY_DEATH_CLIP = 26;       // 0x800FB374: reaction code 25 -> clip 26
const PLAY_ENEMY_ATK = 15;        // record 0x00 stat header id 6, states.json state 4 `atk`

const play = {on: false, hp: PLAY_HP, dead: false, weapon: 0, fired: 0, hits: 0, kills: 0,
              last: '', flash: 0, half: false};
const playStates = {};            // model id -> states.json (or null)

// ---------------------------------------------------------------- damage, straight from the tables
// 800832D0(actor, 2): +0x31E holds the spawn entry's +0x16 (f16) when this runs. Zombies: f16 < 15 is a
// fixed hp from the 15-entry table (800A2B1C), 15+ rolls it weighted. Others: f16 < 4 is stat[f16], 4+ rolls.
function playRollHp(d, beh, seed) {
  if (!d) return 100;
  seed = ((seed | 0) << 16) >> 16;
  if (beh < 0x0B && d.zombie_hp && seed < 15) return d.zombie_hp.value[Math.max(seed, 0)];
  if (beh >= 0x0B && seed < 4) return d.hp[Math.max(seed, 0)];
  if (beh < 0x0B && d.zombie_hp) {
    const r = Math.floor(Math.random() * 256), z = d.zombie_hp;
    for (let i = 0; i < z.cum_pct.length; i++)
      if (r <= Math.floor(z.cum_pct[i] * 51 / 20)) return z.value[i];
    return z.value[z.value.length - 1];
  }
  return d.hp[Math.floor(Math.random() * 4)];
}

// 800FA224, record 0x00's damage (800F92CC calls it while hp +0x31E > 0), for each struck part (+0x326 bytes, count
// +0x324; the viewer's hit test returns one) with its part record's state +0x39A (stride 0x5C):
//   state 0 (the head box, table part 0): 800F8598(0xE), 800F85BC(6, 1), hp = -1, mode 3 / sub-state 7 - a kill,
//           whatever the damage;
//   else 800FA3C8 counts the parts still in state 3 or 4 (the legs; the list ends at the first +0x392 < 0) and raises
//           the damage +0x330 by 0x87/100 (signed 16-bit, truncated) once per missing leg, storing it back; a state-1
//           hit (the body) with no legs left kills (hp = -1); else hp -= damage, and at <= 0 it kills, pinning hp to
//           -1 only for a state-1 hit.
// Only 800F9F88 (the sever, compiled out: its lists are empty) would ever take a leg, so with retail data every
// table with legs keeps both and the factor stays 1; behaviour 10's table is the head box alone, so any hit on it
// kills. a.pst is the actor's copy of the states (+0x39A is the table's state & 0x7FFF, 8006FFFC). Returns the
// damage as stored back to +0x330 (800FA054 rolls only for a part whose +0x330 is not 0).
// Ported from the fork (re-demo play.js), checked against redb fn 800FA224 / 800FA3C8 --rec 0x00.
// Several parts struck by one shot (a piercing weapon) are walked by playApplyHits, as 800FA224 does.
function playZombieDamage(a, h, dmg) {
  const tbl = playPartsFor(a);
  if (!a.pst && tbl) {
    a.pst = [];
    for (const p of tbl.parts) { if (p.guard !== undefined && (p.guard | 0) < 0) break; a.pst.push(((p.state & 0x7fff) << 16) >> 16); }
  }
  const ps = a.pst && h.part < a.pst.length ? a.pst[h.part] : h.state;
  if (ps === 0) { a.php = -1; return dmg; }
  const legs = a.pst ? a.pst.filter(v => v === 3 || v === 4).length : 2;
  for (let i = legs; i < 2; i++) dmg = Math.trunc(((dmg << 16) >> 16) * 0x87 / 100);
  dmg = (dmg << 16) >> 16;
  if (ps === 1 && legs === 0) { a.php = -1; return dmg; }
  a.php = ((a.php - dmg) << 16) >> 16;
  if (a.php <= 0 && ps === 1) a.php = -1;
  return dmg;
}
function playDamage(d, w, dist, col) {
  if (!d) return 0;
  w = Math.min(w, d.base.length - 1);
  let v = Math.trunc(d.base[w] * d.resist[d.kind[w]] / 100);
  // 8008340C: the part multipliers are a FLAT short array hanging off the stat table at +0x840,
  // read at `*(short *)(actor[0x840] + (weapon * 10 + part_state) * 2 + 0x18)`. The 0x18 skips the
  // twelve header shorts (ids 0..11). It is flat, not a table of rows: a part whose state is 10 or
  // 11 - and records 0x00, 0x0D, 0x12, 0x1E all ship those - reads into the NEXT weapon's row, and
  // the game does that too, so the viewer indexes flat rather than clamping.
  const flat = [].concat(...d.part);
  v = Math.trunc(v * (flat[w * 10 + (col === undefined ? PLAY_PART_ROW : col)] || 0) / 100);
  const ladder = d.range[String(w)] || d.range.default;
  for (const [lim, pct] of ladder) if (lim === null || dist < lim) { v = Math.trunc(v * pct / 100); break; }
  return v;
}

// ---------------------------------------------------------------- arming the room's actors
function playIsEnemy(a) {
  return a.e && !a.meta.id.startsWith('ITEM') && a.e.behaviour !== undefined && a.e.behaviour < 0x32;
}

async function playArm() {
  const need = [...new Set(evActors.filter(playIsEnemy).map(a => a.meta.id))];
  await Promise.all(need.map(async id => {
    if (id in playStates) return;
    try {
      const r = await fetch(`models/${id}.states.json`, {cache: 'no-store'});
      playStates[id] = r.ok ? await r.json() : null;
    } catch (e) { playStates[id] = null; }
  }));
  for (const a of evActors) {
    if (!playIsEnemy(a)) continue;
    const st = playStates[a.meta.id];
    a.dmg = st && st.damage || null;
    a.php = playRollHp(a.dmg, a.e.behaviour, a.e.f16);
    a.phpMax = a.php;
    a.dead = false; a.atkDone = false;
  }
}

// ---------------------------------------------------------------- shooting
function playClip(a, id) {
  const c = a.meta.clips.find(k => k.frames && k.clip === id);
  if (!c || c === a.clip) return false;
  a.clip = c; a.W = new Float32Array(a.bin, c.off, c.frames * c.n * 12); a.f = 0;
  return true;
}

// ---------------------------------------------------------------------------------------------
// The hit test, ported from 8009D120.
//
// The game does not raycast the mesh. Every record ships a table of body-part hit volumes as
// static data inside ENEMPROG.BIN (FUN_80013754 reads it through 800B87F0[slot], and the slot's
// entry in 800B7DF0 is the spawn behaviour, so the table is keyed by behaviour). Each 20-byte
// entry is: int coord index (< 0 ends the table), three shorts corner A, a guard word, three
// shorts corner B, and a state word. The two corners are offsets in the coordinate's own frame,
// so the volume is an oriented box carried by the live bone matrix - exactly the matrix the
// viewer already bakes per frame and uses in actorPose.
//
// 8009D120 filters candidates (behaviour < 0x32, +0x2A == 1, flags), sorts them by the cached
// distance +0x868 ascending, rejects any whose |dx| or |dz| is >= the caller's 0x578, and returns
// (actor_index << 4 | part) + 1 for the first box the shot enters. The part's state word - not the
// part index - is the second index into the damage row, which is why a ten-column row covers a
// thirteen-part body. Bit 0x8000 marks exactly one part per record in all 30 tables; the code
// strips it and stores state 2.
const PLAY_HIT_GATE = 0x578;      // 1400, the value every weapon routine passes to 8009D120
let playParts = null;
async function playLoadParts() {
  if (playParts) return playParts;
  try { playParts = await (await fetch('models/enemprog_parts.json', {cache: 'no-store'})).json(); }
  catch (e) { playParts = {}; }
  return playParts;
}
function playPartsFor(a) {
  if (!playParts || !a.e) return null;
  // keyed by spawn behaviour. Record id == behaviour for 0x0B and up; record 0x00 covers 0x00-0x0A
  // and picks one of three tables from the jump table at 0x800F8534, which the dump resolves.
  return playParts[String(a.e.behaviour)] || null;
}
// the coordinate's matrix for the frame on screen: rows (m0..m2)(m3..m5)(m6..m8), translation m9..11
function playBoneMat(a, coord) {
  const d = a.meta, nc = a.clip ? a.clip.n : d.coords;
  if (coord < 0 || coord >= nc) return null;
  return a.W ? a.W.subarray((a.f * nc + coord) * 12, (a.f * nc + coord + 1) * 12)
             : (d.rest && d.rest[coord]) || null;
}
// slab test in the coordinate's frame. The matrix is rigid, so the inverse is the transpose and
// the parameter t comes back in the same units as the incoming ray.
// 8009D120's geometry, ported as written. The previous version here was an OBB ray-slab test in
// the bone's frame, which is TIGHTER than the game's and takes the nearest part; neither is what
// the code does.
//
// For each part record (actor + 0x38C, stride 0x5C, the list ending at the first part whose
// +0x392 is negative) the game builds the eight corners of the box from the two corner triples
// at [0],[1],[2] and [4],[5],[6], each offset by the origin at [0x12],[0x14],[0x16]:
//
//     (Ax,Ay,Az) (Ax,By,Az) (Ax,Ay,Bz) (Ax,By,Bz) (Bx,Ay,Az) (Bx,By,Az) (Bx,Ay,Bz) (Bx,By,Bz)
//
// pushes all eight through FUN_8003417C with the part's bone matrix (+0x3BC), then takes the
// MIN/MAX of the transformed eight - a world AABB of a rotated box, which is looser than the box
// itself - inflates it by param_3 (min += param_3[0..2], max += param_3[4..6]) and tests whether
// ONE POINT lies inside, axis by axis with an early out. The first part in table order that
// contains the point wins; there is no nearest-part search.
//
// THE TEST POINT IS NOT A RAY. It comes from _DAT_800C0618: x = (short)[+0x10] * 4,
// y = (short)[+0x12], z = (short)[+0x18] * 16 - the game's own aim struct, which is what makes
// this the auto-aim rather than a crosshair cast. The viewer has no such struct, so the point
// where the camera ray meets the scene stands in for it. That substitution, and param_3's
// inflation (the call sites pass a stack struct whose contents are not measured, so it is 0 here),
// are the only two things below that are not the game's.
const PLAY_PART_STRIDE = 0x5C;
function playPartAABB(a, part, out) {
  const m = playBoneMat(a, part.coord);
  if (!m) return null;
  const A = part.a, B = part.b;
  const cx = [A[0], A[0], A[0], A[0], B[0], B[0], B[0], B[0]];
  const cy = [A[1], B[1], A[1], B[1], A[1], B[1], A[1], B[1]];
  const cz = [A[2], A[2], B[2], B[2], A[2], A[2], B[2], B[2]];
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) {
    const x = cx[i], y = cy[i], z = cz[i];
    const wx = m[0] * x + m[3] * y + m[6] * z + m[9];
    const wy = m[1] * x + m[4] * y + m[7] * z + m[10];
    const wz = m[2] * x + m[5] * y + m[8] * z + m[11];
    if (wx < lo[0]) lo[0] = wx; if (wx > hi[0]) hi[0] = wx;
    if (wy < lo[1]) lo[1] = wy; if (wy > hi[1]) hi[1] = wy;
    if (wz < lo[2]) lo[2] = wz; if (wz > hi[2]) hi[2] = wz;
  }
  out.lo = lo; out.hi = hi;
  return out;
}
function playHitTest() {
  camera.updateMatrixWorld();
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(0, 0), camera);
  // the stand-in aim point: where the crosshair ray meets whatever is in front of it
  const targets = evActors.filter(x => playIsEnemy(x) && !x.dead && x.o.visible).map(x => x.mesh);
  for (const mm of targets) { mm.geometry.boundingSphere = null; mm.geometry.boundingBox = null; }
  const first = ray.intersectObjects(targets, false)[0];
  if (!first) return null;
  const aim = first.point;
  const cands = evActors
    .filter(x => playIsEnemy(x) && !x.dead && x.o.visible
                 && Math.abs(evPlayer.x - x.o.position.x) < PLAY_HIT_GATE
                 && Math.abs(evPlayer.z - x.o.position.z) < PLAY_HIT_GATE)
    .map(x => ({a: x, d: Math.hypot(evPlayer.x - x.o.position.x, evPlayer.z - x.o.position.z)}))
    .sort((u, v) => u.d - v.d);                   // the insertion sort on +0x868, nearest first
  const inv = new THREE.Matrix4(), lp = new THREE.Vector3();
  const box = {lo: null, hi: null};
  for (const {a, d} of cands) {
    const tbl = playPartsFor(a);
    if (!tbl) continue;
    a.mesh.updateMatrixWorld();
    inv.copy(a.mesh.matrixWorld).invert();
    lp.copy(aim).applyMatrix4(inv);               // the aim point in the actor's frame
    for (let i = 0; i < tbl.parts.length; i++) {
      const part = tbl.parts[i];
      if (part.guard !== undefined && (part.guard | 0) < 0) break;   // the list terminator
      if (!playPartAABB(a, part, box)) continue;
      if (lp.x < box.lo[0] || lp.x > box.hi[0]) continue;            // axis by axis, early out
      if (lp.y < box.lo[1] || lp.y > box.hi[1]) continue;
      if (lp.z < box.lo[2] || lp.z > box.hi[2]) continue;
      return {a, dist: Math.round(d), part: i, state: part.state & 0x7fff,
              flag: !!(part.state & 0x8000),      // first match in TABLE ORDER wins
              aim: [aim.x, -aim.y, -aim.z]};      // the hit point in game world (root is (1, -1, -1)), for the blood
    }
  }
  return null;
}

// (From the fork re-demo, 2026-10-05.) The player's own shot, 800703E0, for every weapon but 7 and 8 (80098984 sends those two to their projectile tasks
// 8009F874 / 8009C394, which test with 8009D120 above). It is a screen-space test, not a ray or an aim point:
//   - candidates (+0x868 ascending): alive, +0x29 != 0 (dormant actors are hidden here), behaviour < 0x32, +0x320 & 0x40
//     (80082DA8: inside the player's view, yaw +-0x226 - events.js zInView), +0x2A == 1. The range gate passes every
//     weapon (8008E724(0) = -1, compared unsigned).
//   - per actor, the +0x38C part list in table order (ends at +0x392 < 0, a part with +0x39A < 0 is skipped):
//     80071018 RotTransPers the box's 8 corners in the part's coordinate (+0x3BC; the origin words +0x24/+0x28/+0x2C
//     read 0 on every live box, tools/vm/hitparts.js) to a screen rect, and 800713DC tests it against the crosshair
//     square (8006356C, 80063570) +- h, h = 800A4338[weapon] (weapon 4 = 32, 5 and 6 = 2, else 1).
//   - the line test 80082BBC(player 0x800A89C8, the coordinate's world t): a sight row blocks when the two segments
//     cross strictly (a cross product < 1 counts as -1) and the row's height is below (game y) the target.
//   - a clear part bleeds (80070D10) and is queued by 800717E4 (at most 4 per actor, +0x324/+0x326, its own damage at
//     +0x330); then the shot ends unless the weapon pierces (800A4390: 4, 9, 10), which goes on to every later part
//     and actor.
// The crosshair is where the aim is. With a pad it sits at (160, 120) unless R1 is held (800780D0: R1 frees it, the
// d-pad / stick move it 8 px a step inside x 64..256, y 16..223), or a lock-on (8007C370, pads only) puts it on the
// target's part; a GunCon writes it from the gun. The viewer's mouse aim keeps it at the screen centre, so any part
// under the centre is hit from any camera angle, the same way the game hits any part under a GunCon shot.
// Not the game's: the projection is the viewer camera (game px = NDC y x 120, x scaled by the aspect, like
// controls.js n12boxHit); a box with a corner behind the camera (the GTE would still project it) falls back to the
// camera ray against the box.
const PLAY_SHOT_HALF = {4: 32, 5: 2, 6: 2};          // 800A4338[weapon], the first ring (the only one > 0)
const PLAY_PIERCE = new Set([4, 9, 10]);             // 800A4390: 8008E724(1)
const playV = new THREE.Vector3(), playC = new THREE.Vector3();
function playBoxPt(m, x, y, z, v) {                   // the same rows as playPartAABB, into the actor's mesh frame
  return v.set(m[0] * x + m[3] * y + m[6] * z + m[9], m[1] * x + m[4] * y + m[7] * z + m[10], m[2] * x + m[5] * y + m[8] * z + m[11]);
}
function playPartOnCross(a, part, h, cr, ray) {
  const m = playBoneMat(a, part.coord);
  if (!m) return false;
  const A = part.a, B = part.b;
  let lx = Infinity, ly = Infinity, hx = -Infinity, hy = -Infinity, behind = false;
  for (let i = 0; i < 8; i++) {
    a.mesh.localToWorld(playBoxPt(m, i & 4 ? B[0] : A[0], i & 1 ? B[1] : A[1], i & 2 ? B[2] : A[2], playV));
    if (playC.copy(playV).applyMatrix4(camera.matrixWorldInverse).z >= -camera.near) { behind = true; break; }
    playV.project(camera);
    const sx = playV.x * 120 * camera.aspect, sy = -playV.y * 120;
    lx = Math.min(lx, sx); hx = Math.max(hx, sx); ly = Math.min(ly, sy); hy = Math.max(hy, sy);
  }
  if (!behind) return lx <= cr.x + h && hx >= cr.x - h && ly <= cr.y + h && hy >= cr.y - h
    && {lx: Math.round(lx), ly: Math.round(ly), hx: Math.round(hx), hy: Math.round(hy)};   // the rect (+0x54..+0x5A, centred)
  const M = new THREE.Matrix4().set(m[0], m[3], m[6], m[9], m[1], m[4], m[7], m[10], m[2], m[5], m[8], m[11], 0, 0, 0, 1);
  M.premultiply(a.mesh.matrixWorld).invert();
  const o = ray.ray.origin.clone(), d = ray.ray.direction.clone().add(o);
  o.applyMatrix4(M); d.applyMatrix4(M).sub(o);
  let t0 = 0, t1 = Infinity;
  for (let k = 0; k < 3; k++) {
    const lo = Math.min(A[k], B[k]), hi = Math.max(A[k], B[k]), ok = o.getComponent(k), dk = d.getComponent(k);
    if (Math.abs(dk) < 1e-9) { if (ok < lo || ok > hi) return false; continue; }
    const ta = (lo - ok) / dk, tb = (hi - ok) / dk;
    t0 = Math.max(t0, Math.min(ta, tb)); t1 = Math.min(t1, Math.max(ta, tb));
  }
  return t1 >= t0;   // no rect: the blood takes the main branch
}
// 80070D10's point, the hit blood's position (game axes). Two branches, picked by actor SLOT 0's model (+0x315 of the
// first actor, not the hit one's): 0x12 (the stage 4 corridor boss pair, rec12.js) puts it inside the struck part's box,
// lerped by where the crosshair sits in the box's screen rect: x from (A.x + A.z) / 2 to (B.x + B.z) / 2 (as written),
// y from A.y to B.y, z -20, turned by RotMatrixY(player yaw 0x800A89F6) and added to the part coordinate's world t.
// Every other room: 8009BEC0(crosshair - (160, 60), depth, out, 1), depth = (s16)(((5 * +0x868) * 0xAAAAAAAB >> 32) << 14
// >> 16) = 5/6 of the distance, a point on the crosshair ray that far ahead of the head measured level. That is the rule
// game mode's 8009BEC0 hook computes outright (gvmworker.js shotFxHook, blood branch: capped at 80 deg).
function playBloodPoint(a, part, rect, cr, ray, d, t) {
  const s16 = v => (v << 16) >> 16;
  const lead = evActors && evActors[0];
  if (lead && lead.e && lead.e.behaviour === 0x12 && rect && rect !== true) {
    const r = {lx: Math.max(0, Math.min(319, rect.lx + 160)), hx: Math.max(0, Math.min(319, rect.hx + 160)),
               ly: Math.max(0, Math.min(239, rect.ly + 120)), hy: Math.max(0, Math.min(239, rect.hy + 120))};   // 800713DC's clamp
    const div = (n, q) => q === 0 ? (n >= 0 ? -1 : 1) : Math.trunc(n / q);                // R3000 div by 0
    const A = part.a, B = part.b, m0 = Math.trunc((A[0] + A[2]) / 2), m1 = Math.trunc((B[0] + B[2]) / 2);
    const cx = 160 + Math.round(cr.x), cy = 120 + Math.round(cr.y);
    const lx = s16(m0 + div(s16(cx - r.lx) * (m1 - m0), s16(r.hx - r.lx)));
    const ly = s16(A[1] + div(s16(cy - r.ly) * (B[1] - A[1]), s16(r.hy - r.ly))), lz = -20;
    const yaw = evPlayer ? evPlayer.yaw | 0 : 0, c = evRcos(yaw), sn = evRsin(yaw);         // RotMatrixY: [c 0 s; 0 1 0; -s 0 c]
    return [t.x + ((c * lx + sn * lz) >> 12), t.y + ly, t.z + ((-sn * lx + c * lz) >> 12)];
  }
  const q = Number((BigInt((5 * d) >>> 0) * 0xAAAAAAABn) >> 32n);
  const depth = s16((q << 14) >> 16);
  const o = ray.ray.origin, dir = ray.ray.direction, f = camera.getWorldDirection(new THREE.Vector3());
  const fl = Math.hypot(f.x, f.z);
  if (!(depth > 0) || !(fl > 1e-3)) return [t.x, t.y, t.z];
  const F = (dir.x * f.x + dir.z * f.z) / fl, Dn = dir.y, cb = Math.hypot(F, Dn);
  if (!(F > 1e-3)) return [t.x, t.y, t.z];
  const CAP = 80 * Math.PI / 180, ac = Math.max(-CAP, Math.min(CAP, Math.atan2(Dn, F)));
  const L = depth / (Math.cos(ac) * cb), w = root.worldToLocal(o.clone().addScaledVector(dir, L));
  return [w.x, w.y, w.z];
}
// 80082BBC: -1 when clear, else the blocking row
function playShotBlocked(t) {
  if (!evPlayer || typeof nav === 'undefined') return false;
  const px = Math.trunc(evPlayer.x), pz = Math.trunc(evPlayer.z), tx = Math.trunc(t.x), ty = Math.trunc(t.y), tz = Math.trunc(t.z);
  const side = (x1, z1, x2, z2, x, z) => ((z2 - z1) * (x - x1) - (x2 - x1) * (z - z1)) < 1 ? -1 : 1;
  const S = nav.sight || [], H = nav.sightH || [];
  for (let i = 0; i < S.length; i++) {
    const s = S[i];
    if (side(s[0], s[1], s[2], s[3], px, pz) * side(s[0], s[1], s[2], s[3], tx, tz) < 0 &&
        side(px, pz, tx, tz, s[0], s[1]) * side(px, pz, tx, tz, s[2], s[3]) < 0 && (H[i] | 0) < ty) return true;
  }
  return false;
}
// play.cross: the crosshair in game pixels from the screen centre (x right, y down), 8006356C - 160 / 80063570 - 120.
// Mouse aim leaves it at 0, 0; a pointer device (a GunCon-style gun, a Wiimote's IR) sets it per shot.
// 8007C984: segments P1-P2 and P3-P4 (x, z) cross: strictly, or one end of one exactly on the other's line (not both)
function playSegX(p1x, p1z, p2x, p2z, p3x, p3z, p4x, p4z) {
  const d12x = p2x - p1x, d12z = p2z - p1z, d34x = p4x - p3x, d34z = p4z - p3z;
  const c3 = (Math.imul(d12z, p4x - p1x) - Math.imul(d12x, p4z - p1z)) | 0, c6 = (Math.imul(d12z, p3x - p1x) - Math.imul(d12x, p3z - p1z)) | 0;
  const c2 = (Math.imul(d34z, p1x - p3x) - Math.imul(d34x, p1z - p3z)) | 0, c1 = (Math.imul(d34z, p2x - p3x) - Math.imul(d34x, p2z - p3z)) | 0;
  const s34 = (c6 > 0 && c3 < 0) || (c6 < 0 && c3 > 0), z34 = c6 === 0 || c3 === 0;
  const s12 = (c2 > 0 && c1 < 0) || (c2 < 0 && c1 > 0), z12 = c2 === 0 || c1 === 0;
  return (s34 && (s12 || z12)) || (z34 && s12);
}
// 8007C740: which side of P1->P2 the point is on (the cross product, not clamped)
function playSide(p1x, p1z, p2x, p2z, x, z) { return (Math.imul(p2z - p1z, x - p1x) - Math.imul(p2x - p1x, z - p1z)) | 0; }
// 80071890: a stage prop's entry against the player's view wedge, two rays of 10000 from the player at yaw +-0x226
// (8006FE90(0x800A89F4 with the yaw + 0x226, then - 0x44C, -100) x 100): either ray crosses the segment A-B (x, z), or
// A or B lies between them. A and B are taken as world positions, not offset by the record (in 8/3 the carcasses'
// segment sits round the room's origin here), as written.
function playWedge(e) {
  const p = evPlayer, px = p.x | 0, pz = p.z | 0, gy = ((p.yaw | 0) - 0x800) & 0xfff;
  const r1 = evRotv(0, (gy + 0x226) & 0xfff, -100), r2 = evRotv(0, (gy + 0x226 - 0x44C) & 0xfff, -100);
  const x1 = px + r1.X * 100, z1 = pz + r1.Z * 100, x2 = px + r2.X * 100, z2 = pz + r2.Z * 100;
  // propSide box (NOT THE GAME, BUGS 32): A / B at the prop's position; off = the game's world coordinates
  const pc = typeof $ === 'function' && $('propSide'), on = pc ? pc.checked : true, ox = on ? e.x | 0 : 0, oz = on ? e.z | 0 : 0;
  const ax = e.a[0] + ox, az = e.a[2] + oz, bx = e.b[0] + ox, bz = e.b[2] + oz;
  if (playSegX(px, pz, x1, z1, ax, az, bx, bz) || playSegX(px, pz, x2, z2, ax, az, bx, bz)) return true;
  if (playSide(px, pz, x1, z1, ax, az) < 0 && playSide(px, pz, x2, z2, ax, az) > 0) return true;
  return playSide(px, pz, x1, z1, bx, bz) < 0 && playSide(px, pz, x2, z2, bx, bz) > 0;
}
// a stage prop's box on the crosshair: the record's position + A..B turned by the record's rotation +0x24..0x28 (the
// 8/3 carcasses' swing, gamevm.js gvmPropRot; the others hold 0), the same screen rect test as a part
function playEntOnCross(e, h, cr, ray) {
  const A = e.a, B = e.b, R = typeof gvmPropRot === 'function' ? gvmPropRot(e) : null;
  let lx = Infinity, ly = Infinity, hx = -Infinity, hy = -Infinity, behind = false;
  for (let i = 0; i < 8; i++) {
    const cx = i & 4 ? B[0] : A[0], cy = i & 1 ? B[1] : A[1], cz = i & 2 ? B[2] : A[2];
    if (R) playV.set(e.x + R[0] * cx + R[1] * cy + R[2] * cz, e.y + R[3] * cx + R[4] * cy + R[5] * cz, e.z + R[6] * cx + R[7] * cy + R[8] * cz);
    else playV.set(e.x + cx, e.y + cy, e.z + cz);
    root.localToWorld(playV);
    if (playC.copy(playV).applyMatrix4(camera.matrixWorldInverse).z >= -camera.near) { behind = true; break; }
    playV.project(camera);
    const sx = playV.x * 120 * camera.aspect, sy = -playV.y * 120;
    lx = Math.min(lx, sx); hx = Math.max(hx, sx); ly = Math.min(ly, sy); hy = Math.max(hy, sy);
  }
  if (!behind) return lx <= cr.x + h && hx >= cr.x - h && ly <= cr.y + h && hy >= cr.y - h;
  const o = root.worldToLocal(ray.ray.origin.clone()), d = root.worldToLocal(ray.ray.origin.clone().add(ray.ray.direction)).sub(o);
  let P = [e.x, e.y, e.z];
  if (R) {                                                                 // into the box's own axes (R transposed)
    const t = (v, x, y, z) => v.set(R[0] * x + R[3] * y + R[6] * z, R[1] * x + R[4] * y + R[7] * z, R[2] * x + R[5] * y + R[8] * z);
    t(o, o.x - e.x, o.y - e.y, o.z - e.z); t(d, d.x, d.y, d.z); P = [0, 0, 0];
  }
  let t0 = 0, t1 = Infinity;
  for (let k = 0; k < 3; k++) {
    const lo = P[k] + Math.min(A[k], B[k]), hi = P[k] + Math.max(A[k], B[k]), ok = o.getComponent(k), dk = d.getComponent(k);
    if (Math.abs(dk) < 1e-9) { if (ok < lo || ok > hi) return false; continue; }
    const ta = (lo - ok) / dk, tb = (hi - ok) / dk;
    t0 = Math.max(t0, Math.min(ta, tb)); t1 = Math.min(t1, Math.max(ta, tb));
  }
  return t1 >= t0;
}
// STG8 800F10A4's slab test on a hit: the six boxes -447,411 s,-405 .. 443,411 (s + 1),419 from the hook down through
// 80071018 + 800713DC (the shot's own screen test, the weapon's size); the first on the crosshair, none = 5
function playEntSlab(ent) {
  if (!play.on) return 5;
  camera.updateMatrixWorld();
  const h = PLAY_SHOT_HALF[play.weapon] || 1, cr = play.cross || {x: 0, y: 0}, ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(cr.x / (120 * camera.aspect), -cr.y / 120), camera);
  for (let s = 0; s < 6; s++)
    if (playEntOnCross({x: ent.x, y: ent.y, z: ent.z, a: [-447, s * 0x19B, -405], b: [443, (s + 1) * 0x19B, 419], prop: ent.prop}, h, cr, ray)) return s;
  return 5;
}
// the shot's struck parts, in the order the game queues them: [{a, dist, part, state, flag, aim, queued}]; a stage prop
// struck comes back as {ent, dist} (800703E0's 0x8000 branch: no blood, no queue, no 8006FCC0 hit count)
function playShotHits(w) {
  if (w === 7 || w === 8) { const h = playHitTest(); return h ? [Object.assign(h, {queued: true})] : []; }
  camera.updateMatrixWorld();
  const h = PLAY_SHOT_HALF[w] || 1, pierce = PLAY_PIERCE.has(w), out = [];
  const cands = evActors
    .filter(x => playIsEnemy(x) && !x.dead && x.o.visible && x.mesh && (typeof zInView !== 'function' || !evPlayer || zInView(x, evPlayer)))
    .map(x => ({a: x, d: typeof evDist868 === 'function' ? evDist868(x, x.o.position.x, x.o.position.z, evPlayer.x, evPlayer.z)
                                                          : Math.hypot(evPlayer.x - x.o.position.x, evPlayer.z - x.o.position.z)}));   // +0x868 (8007FDEC)
  // the stage props' entries after the actors (e >= 0, in the wedge), their +4 = 8008F2BC's distance; one stable sort
  if (evPlayer && typeof bodyStageEntries === 'function')
    for (const e of bodyStageEntries()) if (e.e >= 0 && playWedge(e))
      cands.push({ent: e, d: isqrt(((evPlayer.x | 0) - e.x) ** 2 + ((evPlayer.z | 0) - e.z) ** 2)});
  cands.sort((u, v) => u.d - v.d);
  const cr = play.cross || {x: 0, y: 0}, ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(cr.x / (120 * camera.aspect), -cr.y / 120), camera);
  for (const {a, d, ent} of cands) {
    if (ent) {                                                              // 80082BBC first, then the box
      if (playShotBlocked({x: ent.x, y: ent.y, z: ent.z}) || !playEntOnCross(ent, h, cr, ray)) continue;
      out.push({ent, dist: Math.round(d)});
      if (!pierce) return out;
      continue;
    }
    const tbl = playPartsFor(a);
    if (!tbl) continue;
    a.o.updateWorldMatrix(true, true);                                    // this tick's pose, not the last rendered frame's
    let n = 0;
    for (let i = 0; i < tbl.parts.length; i++) {
      const part = tbl.parts[i];
      if (part.guard !== undefined && (part.guard | 0) < 0) break;           // +0x392 < 0
      if (a.pst && i < a.pst.length && a.pst[i] < 0) continue;              // +0x39A < 0
      const rect = playPartOnCross(a, part, h, cr, ray);
      if (!rect) continue;
      const m = playBoneMat(a, part.coord);
      root.worldToLocal(a.mesh.localToWorld(playBoxPt(m, 0, 0, 0, playV)));  // the coordinate's world t, game axes
      const t = {x: playV.x, y: playV.y, z: playV.z};
      if (playShotBlocked(t)) continue;
      out.push({a, dist: Math.round(d), part: i, state: part.state & 0x7fff, flag: !!(part.state & 0x8000),
                aim: playBloodPoint(a, part, rect, cr, ray, Math.round(d), t), queued: n < 4});
      n++;
      if (!pierce) return out;
    }
  }
  return out;
}

// The hit blood. 800703E0 (the player's shot), per part that passes the line test 80082BBC and BEFORE the damage call
// 800717E4, so a dodged or queued hit bleeds too: if 800832D0(actor, 9) & 0x2000, 80070D10 -> 8009980C(.., 0x1F).
// Stat 9 = the s16 at +18 of the record's table (+0x840), read from ENEMPROG: 0x2000 set for records 00, 0B, 0D, 12,
// 13/14, 16, 1A, 1C, 1E, 1F, 20, 21; clear for 0C (0), 0F (0x1000), 10 (0x4000); behaviours >= 0x32 return 0.
// The point: both branches of 80070D10, playBloodPoint above (h.aim).
const PLAY_BLOOD_REC = new Set([0x00, 0x0B, 0x0D, 0x12, 0x13, 0x14, 0x16, 0x1A, 0x1C, 0x1E, 0x1F, 0x20, 0x21]);
function playRec(beh) {   // the record a behaviour runs (each record's init picks its stat table by +0x315)
  if (beh < 0x0B) return 0x00;
  return {0x0E: 0x0D, 0x11: 0x10, 0x17: 0x16}[beh] ?? beh;
}
function playHitBlood(h) {
  const a = h.a, beh = a.e && a.e.behaviour;
  if (beh === undefined || beh >= 0x32 || !h.aim) return;
  const rec = playRec(beh);
  if (!PLAY_BLOOD_REC.has(rec) || typeof rfxC === 'undefined' || !rfxC || !rfxC.sets || typeof FXS === 'undefined') return;
  for (const s of FXS.hitBlood(rfxC.sets, h.aim, FXS.bloodRow(beh, rec), rfxRand, rfxCamYaw())) rfxCAdd(s);
}

// 8008E6AC, from the shot routine 800780D0 on the frame 800635D0 is set (skipped while 800AFFC0 bit 3, the empty clip,
// is set; never here): 800738B0(m0.s, m1.s, m0.n, m1.n) from two tables of 4-byte entries per weapon (u16 VBlanks,
// u8 strength): 0x800A442C motor 0, 0x800A4450 motor 1. Weapons 9 and 10 read past both tables (0x800A4450..54 and
// 0x800A4474..78), as the game would: [s0, n0, s1, n1]
const PLAY_KICK = [[0xff, 6, 0, 0], [0xff, 6, 0, 0], [0xff, 3, 0, 0], [0xff, 8, 0xff, 3], [0xff, 9, 0xff, 8],
  [0xff, 0xb, 0xff, 0xb], [0xc0, 0x10, 0xc0, 0x10], [0xff, 0x13, 0xff, 0x13], [0xff, 8, 0xff, 8], [0, 0, 0x3d, 0x3c],
  [0, 0, 0x3a, 0x3b]];
// The fire interval 0x8006354C: a shot (800703E0) sets it to 800A43BC[weapon] * 2 (8008E724(2)); 800780D0 takes 2 a
// frame and drops the trigger press while it is not 0, so the next shot is v + 1 frames later. [v] per weapon:
const PLAY_RATE = [6, 2, 10, 16, 20, 30, 40, 40, 40, 40, 40];
function playFire() {
  if (!play.on || play.dead) return;
  if (typeof zPly !== 'undefined' && !zPly.ctl) return;               // 0x8006357C == 0: a zombie's attack holds the controls
  if (play.cool > 0) return;                                            // 800780D0: the press is lost
  play.cool = (PLAY_RATE[play.weapon] | 0) + 1;
  play.fired++;
  zg.shotAt = performance.now();                                        // 800635D0 = 1 for this frame (800780D0)
  const kick = PLAY_KICK[play.weapon];
  if (kick && typeof padRumble === 'function') padRumble(kick[0], kick[2], kick[1], kick[3]);   // 8008E6AC
  if (typeof navWin12Shot === 'function') navWin12Shot(play.weapon);   // STG12 800F0C34's windows (controls.js)
  const hits = playShotHits(play.weapon);
  const props = hits.filter(h => h.ent).length;                         // stage props struck
  for (const h of hits) if (h.ent && typeof gvmPropHit === 'function') gvmPropHit(h.ent);   // +0x1C |= 0x4000 (8/3: the swing)
  if (!hits.length || props === hits.length) { play.last = props ? 'prop' : 'miss'; playHud(); return; }
  for (const h of hits) if (h.a) playHitBlood(h);                      // 80070D10 runs for every clear part, queued or not
  const by = new Map();                                                 // 800717E4: each actor's queue, in part order
  for (const h of hits) if (h.a && h.queued) { if (!by.has(h.a)) by.set(h.a, []); by.get(h.a).push(h); }
  const msg = [];
  for (const [a, q] of by) msg.push(playApplyHits(a, q));
  if (props) msg.push(props + ' prop');
  play.hits++;                                                          // 8006FCC0: once per shot
  play.last = msg.join('; ');
  playHud();
}
// One actor's queued parts (+0x324 / +0x326, each with its own damage at +0x330), applied the way its record does.
// Record 0x00 (800FA224) walks the queue in order, each part's damage off +0x31E, and stops at the first that kills
// (a state-0 part kills outright); 800FA054 then rolls the sever sound for every queued part with damage. The
// reaction (800F9474) and the death (800F9700) read ONE queued part's state, picked over the whole queue by a loop
// that only ever compares neighbours and keeps the last comparison: with n > 1 queued, part n-1 if its ring (+0x33A,
// 800713DC's ring index + 1) is below part n-2's, else part n-2. Every weapon's 800A4338 list has one ring, so the
// rings are equal and two or more queued parts react with the second-to-last. The records with their own hit routine
// get one call per queued part: their ports keep the game's +0x324 queue (DamageQueue) and walk it as the record does
// (most sum it, 13/14 caps the sum at 200); 0x0B's r0bHit adds to its one pending value, which 800FAAE8 subtracts;
// 0x0F's routine zeroes +0x31E whatever the damage.
function playApplyHits(a, q) {
  const dm = q.map(h => playDamage(a.dmg, play.weapon, h.dist, h.state));
  const h0 = q[0];
  if (a.r0b && typeof r0bHit === 'function') {     // record 0x0B owns its damage: queued for its tick (800FB1FC -> 800FAAE8), the third hit may be dodged
    for (const v of dm) r0bHit(a, v);
    return `${a.meta.id} hit ${dm.join('+')} (queued, ${Math.max(0, a.php)}/${a.phpMax})`;
  }
  if ((a.r1c || a.r1e || a.r21 || a.r16 || a.r12 || a.r1f || a.r1a || a.r0f || a.r13 || a.r20 || a.r0c || a.r10 || a.r0d) && typeof r1cHit === 'function') {   // these records queue damage for their own hit routine
    const fn = a.r0d ? r0dHit : a.r10 ? r10Hit : a.r0c ? r0cHit : a.r20 ? r20Hit : a.r13 ? r13Hit : a.r0f ? r0fHit : a.r12 ? r12Hit
             : a.r1f ? r1fHit : a.r1a ? r1aHit : a.r1c ? r1cHit : a.r1e ? r1eHit : a.r16 ? r16Hit : r21Hit;
    dm.forEach((v, i) => fn(a, v, q[i]));                              // q[i]: the struck part (r10Hit reads it)
    return `${a.meta.id} hit ${dm.join('+')} (queued, ${Math.max(0, a.php)}/${a.phpMax})`;
  }
  let h = h0, dmg = dm[0];
  const zomb = a.e && a.e.behaviour < 0x0B && a.ai !== undefined;
  if (zomb) {
    // 800F92CC: a hit on a zombie playing clip 11 or 12 gives the controls back (0x8006357C 0 -> 1), then 800FA224
    const cc = a.clip ? a.clip.clip : -1;
    if (cc > 10 && cc < 13 && typeof zPly !== 'undefined' && !zPly.ctl) zPly.ctl = 1;
    const done = [];
    for (let i = 0; i < q.length; i++) {
      h = q[i];
      dmg = playZombieDamage(a, h, dm[i]);
      done.push([h.state, dmg]);
      if (a.php <= 0) break;
    }
    a.ai.dmg330 = dmg;                                                  // read by 800FA054 (events.js zSeverSnd)
    a._parts = done;
    const n = q.length, ring = x => x.ring || 1;                        // 800F9474 / 800F9700's pick (DAT_800FDAF8)
    h = n < 2 ? q[0] : ring(q[n - 1]) < ring(q[n - 2]) ? q[n - 1] : q[n - 2];
  } else for (const v of dm) a.php -= v;
  const where = q.map(x => x.flag ? 'head' : `part ${x.part}`).join('+');
  let s = `${a.meta.id} ${where} (col ${q.map(x => x.state).join('+')}) -${dm.join('+')} at ${h0.dist} (${Math.max(0, a.php)}/${a.phpMax})`;
  if (a.php <= 0) {
    a.dead = true; play.kills++;
    if (a.ai) { a.ai.sub = 7; a.ai.attack = false; }
    if (a.e && a.e.behaviour < 0x0B) a.php = -1;                         // +0x31E = -1 once dead: all five dead zombies in the EU save states read -1
    // sub-state 7, the real five-phase death machine (events.js zDie/zDeathTick)
    if (typeof zDie === 'function' && a.ai !== undefined) zDie(a, play.weapon, h.state);   // 800F9700: the death clip now, then 800FA054 (zSeverSnd, every part in a._parts)
    else if (!playClip(a, PLAY_DEATH_CLIP)) s += ' - killed (no death clip)';
    else s += ' - killed';
  } else {
    // sub-state 6, the real one: FUN_800FAD74's phase machine and its decaying knockback along
    // the actor's own facing. The hit KIND picks the sign; 8008E724(5) supplies it in the game and
    // the viewer uses the weapon id, which is what that call resolves to for the player's shots.
    if (typeof zHit === 'function' && a.ai !== undefined) zHit(a, play.weapon, h.state);   // 800FA054 after 800F9474 (zSeverSnd, every part in a._parts)
    else playClip(a, PLAY_HIT_CLIP);
  }
  if (a.ai) delete a.ai.dmg330;
  delete a._parts;
  return s;
}

// ---------------------------------------------------------------- per-frame
// the AI reads evPlayer, so the cone becomes the camera: same position, same yaw
function playSyncPlayer() {
  if (!evPlayer) return;
  // root is scaled (1, -1, -1), so a world Z is a game Z negated. evPlayer, the actors and the
  // AI all work in game units inside root; the camera is in world space. Getting this wrong
  // puts the player's mirror image in the room and the AI chases the wrong point.
  // while a fixed view has the camera (controls.js navViewTick) the player stays where the eye was
  const S = typeof navViewSave !== 'undefined' && navViewSave, P = S ? S.p : camera.position;
  const f = new THREE.Vector3().subVectors(S ? S.t : controls.target, P);
  evPlayer.x = Math.round(P.x);
  evPlayer.z = -Math.round(P.z);
  evPlayer.yaw = Math.round(Math.atan2(f.x, -f.z) * 2048 / Math.PI) & 0xfff;
  evPlayer.m.visible = false;
}
function playTick() {
  if (!play.on) return;
  if (play.cool > 0) play.cool--;                                       // 0x8006354C -= 2
  playSyncPlayer();
  if (play.dead) return;
  // Record 0x00's blows are events.js's zPly (the player's states 2 / 5 and the damage queue): the swing and the grab
  // queue 8008566C(actor, 6, 0) when they start and 800839F0 applies the queue at the END of the player's hit
  // sequence (F+18 for a swing measured in the VM), not when the swing starts. The bite queues nothing.
  if (play.flash > 0) play.flash--;
  playHud();
}

// ---------------------------------------------------------------- HUD
function playHud() {
  const el = $('playHud'); if (!el) return;
  const pct = Math.max(0, play.hp) / PLAY_HP * 100;
  const col = pct > 60 ? '#5ad35a' : pct > 25 ? '#d9c24a' : '#d34a4a';
  const alive = evActors.filter(a => playIsEnemy(a) && !a.dead).length;
  el.querySelector('.phpbar').style.width = pct + '%';
  el.querySelector('.phpbar').style.background = col;
  el.querySelector('.phpnum').textContent = `${Math.max(0, play.hp)} / ${PLAY_HP}`;
  el.querySelector('.pstat').textContent =
    `shots ${play.fired}  hits ${play.hits}  kills ${play.kills}  enemies up ${alive}`;
  el.querySelector('.plast').textContent = play.last;
  el.style.boxShadow = play.flash ? '0 0 0 3px #d34a4a inset' : 'none';
  const dd = $('playDead'); if (dd) dd.style.display = play.dead ? 'flex' : 'none';
}

function playBuild() {
  if ($('playHud')) return;
  const w = document.createElement('div');
  w.id = 'playHud';
  w.innerHTML =
    '<div class="prow"><b>HP</b><div class="phpwrap"><div class="phpbar"></div></div><span class="phpnum"></span></div>' +
    '<div class="prow"><b>weapon</b><select id="playWeapon"></select>' +
    '<button id="playReset" title="new run: full HP, enemies re-rolled">restart</button></div>' +
    '<div class="pstat"></div><div class="plast"></div>' +
    '<div class="prow"><label><input type="checkbox" id="playHalf"> half damage (DAT_80063588)</label></div>' +
    '<div class="pstat2"></div>' +
    '<div class="pnote">LMB fire &middot; WASD walk &middot; RMB look &middot; P leave. ' +
    'An enemy blow is the game\'s grab: one queued amount when the token is granted, no swing. ' +
    'Shots run the game\'s own hit test (8009D120): the record\'s body-part boxes, carried by ' +
    'the live bone matrices, nearest candidate first inside 1400 units. Still simulated: the ' +
    'death animation for reaction codes other than 25.</div>';
  document.body.appendChild(w);
  const x = document.createElement('div'); x.id = 'playCross'; document.body.appendChild(x);
  const d = document.createElement('div'); d.id = 'playDead'; d.textContent = 'YOU DIED';
  document.body.appendChild(d);
  const sel = $('playWeapon');
  // item names (EU item table); 9 and 10 are damage-table rows past the guns (no item: 9 is unnamed, 10 is ammo)
  const names = ['0 Handgun A (27)', '1 Handgun B (19)', '2 Handgun C (33)', '3 Handgun D (60)', '4 Shotgun (60)', '5 Magnum (250)',
                 '6 Custom Magnum (300)', '7 Rocket Launcher (3000)', '8 Grenade Gun (50)', '9 no item (200)', '10 no item (200)'];
  names.forEach((n, i) => { const o = document.createElement('option'); o.value = i; o.textContent = n; sel.appendChild(o); });
  sel.onchange = () => { play.weapon = +sel.value; };
  $('playHalf').onchange = () => { play.half = $('playHalf').checked; };
  $('playReset').onclick = () => playReset();
}

async function playReset() {
  play.hp = PLAY_HP; play.dead = false; play.fired = play.hits = play.kills = 0; play.last = ''; play.cool = 0;
  for (const a of evActors) if (a.ai) a.ai = null;
  if (typeof zPlyReset === 'function') zPlyReset();
  await playArm();
  playHud();
}

// ---------------------------------------------------------------- mode
let playSaved = null;
async function playSet(on) {
  play.on = !!on;
  // at once: the stage scripts (controls.js navStageFrame) run before playTick in a frame, and the marker still held
  // the last play session's position, so 11/6's line trigger fired from the old room on the first frame
  if (on) playSyncPlayer();
  if (on) await playLoadParts();
  playBuild();
  $('playHud').style.display = on ? 'block' : 'none';
  $('playCross').style.display = on ? 'block' : 'none';
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) document.activeElement.blur();
  if (!on) {
    if (document.pointerLockElement) document.exitPointerLock();
    $('playDead').style.display = 'none';
    if (playSaved) { controls.mouseButtons.LEFT = playSaved.left; controls.enabled = true; playSaved = null; }
    if (evPlayer) evPlayer.m.visible = true;
  } else {
    playSaved = {left: controls.mouseButtons.LEFT};
    controls.mouseButtons.LEFT = null;            // LMB is the trigger while playing
    if (!$('walk').checked) { $('walk').checked = true; navSetWalk(true); }
    if ($('evShow') && !$('evShow').checked) { $('evShow').checked = true; $('evShow').onchange && $('evShow').onchange(); }
    if (typeof evAnnoShow === 'function') evAnnoShow(false);
    await playReset();
  }
  if ($('rbPlay')) $('rbPlay').classList.toggle('on', play.on);
  playHud();
}

addEventListener('keydown', e => {
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
  const k = keyOf(e);
  if (k === 'p') { playSet(!play.on); return; }
  if (k === 'r' && play.on) playReset();
});
let playNoLock = false;
setTimeout(() => {
  if ($('rbPlay')) $('rbPlay').onclick = () => playSet(!play.on);
  const el = renderer.domElement;
  // FPS mouse: the first click in play mode locks the pointer (Esc releases it), later clicks fire.
  // Any click on the view also takes focus off the side panel, whose dropdowns swallow WASD.
  el.addEventListener('pointerdown', e => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) document.activeElement.blur();
    if (!play.on || e.button !== 0) return;
    if (document.pointerLockElement !== el && !playNoLock) {
      // some hosts (embedded previews) refuse the lock: fall back to plain clicks, RMB-drag to look
      const r = el.requestPointerLock();
      if (r && r.catch) r.catch(() => { playNoLock = true; });
      return;
    }
    playFire();
  });
  addEventListener('mousemove', e => {
    if (play.on && document.pointerLockElement === el) navLook(e.movementX, e.movementY);
  });
}, 0);
if (typeof navWalkGame === 'function') gameEvery(navWalkGame);   // controls.js: the player's walk, after the enemies
gameEvery(playTick);
