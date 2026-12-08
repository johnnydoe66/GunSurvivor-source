// The game's body test between actors: FUN_80081F10, run by the actor update 800807B4 for every actor of type
// < 0x32 after its AI and before the mover 8007FCFC (also when the AI is paused, 800B7B84). The viewer had only the
// player half for 0x0D (rec0d.js) and the zombies' attack step (zPushApart), so enemies walked through each other.
// Entered only when the actor moves (+0x87C / +0x880 / +0x884 not all 0) and +0x320 has neither 0x200000 nor 0x8000.
//   1. every other actor with +0x2A == 1, +0x29 != 0, +0x320 & 0x8001 == 0: 800828E8(other, self) with the radii
//      self +0x8C0 + other +0x8C0 - a box reject (|dx|, |dz| <= R, unsigned), dist = isqrt (8002AB6C), pen = R -
//      dist > 0 and |dy| < 800 -> push = d * pen / (dist + 1), away from the other. Per axis, velocity v:
//      |v + push| < |v| -> v + push; else moving toward the other (|d| < |d + v|, d = other - self) -> |v| >> 3 with
//      v's sign; else v as it is. So a walker into another is slowed to an eighth, not stopped, and slid round it.
//   2. the player (800A89C8, radius 600): push added as it is, +0x320 |= 0x80000 (cleared when clear).
//   3. if self +0x2B & 4 (0x12 only): steps 1 and 2 again for each of its parts (bodyParts): the part's +0x392 is
//      its radius (0 = skipped, < 0 ends the list), its position the coordinate's world t (*(+0x3BC) + 0x38). Inside
//      the actor loop, per other actor; against the player, the first part that touches sets 0x80000 and ends the
//      loop, each part that does not clears it. 0x800B7E14 is not reset after a part loop, so the body tests after it
//      (later actors, the player, step 4) use the last part's radius, not +0x8C0 (as written).
//   4. the four 0x800B88D8 entries (bodyStageEntries): the stage props, pushes added as they are.
// Radius +0x8C0 = 800832D0(actor, 10) at spawn (80076E78), measured in every savestate (tools/vm/body.js): zombies
// 0x00/0x01/0x09 and 0x0B 380, 0x0C 340, 0x0D 680, 0x0E 800, 0x0F 400, 0x10 800, 0x12 3600, 0x13/0x14 500,
// 0x16/0x17 500, 0x1A 700, 0x1C 600, 0x1E 600, 0x1F 400, 0x20 800, 0x21 800. Items (>= 0x32) have 0 and +0x29 0
// (s17_0s), so they are not obstacles. Zombie types 0x02..0x08, 0x0A are taken as 380 (not seen in a save).
// VM (s3_7, s10_1, s2_1, 300 frames): moving actors keep about the radius sum apart; standing ones can overlap
// (the test runs only for a mover): 0x00 pair -14, 0x1E pairs down to -499.
// Order: the game runs it slot by slot, so an actor sees the slots before it already moved this frame; the viewer
// runs each record's tick in turn (zombies first), the same within a record.
const BODY_R = {0x0C: 340, 0x0D: 680, 0x0E: 800, 0x0F: 400, 0x10: 800, 0x12: 3600, 0x13: 500, 0x14: 500, 0x16: 500,
  0x17: 500, 0x1A: 700, 0x1C: 600, 0x1E: 600, 0x1F: 400, 0x20: 800, 0x21: 800};
const BODY_PLAYER_R = 600, BODY_DY = 800;
// r14 / r18: the radius globals 0x800B7E14 / 0x800B7E18 as the last body test left them (80081F10: the mover's +0x8C0,
// then each other's radius before its 800828E8, 600 for the player, each stage entry's r; 80082578: 600, then the
// actor's / the entry's). 800828E8 adds the two, and the zombie swing's push-apart (events.js zPushApart, 800FAC38) calls
// it without setting them, so it reads whatever is left: 380 + 600 in 3/7, 380 + 800 in 8/3 (tools/vm/diff00.js).
const BODY = {on: true, n: 0, hits: 0, r14: undefined, r18: undefined};
function bodyType(v) { return v && v.e ? v.e.behaviour : -1; }
function bodyR(v) { const b = bodyType(v); return b < 0 || b >= 0x32 ? 0 : b <= 0x0B ? 380 : (BODY_R[b] !== undefined ? BODY_R[b] : 380); }
// the record port's actor (+0x320 = A.Flags, +0x29 = A.Active), or null for the zombies / 0x0B (events.js, rec0b.js)
// The stage props' entries, 0x800B88D8 (4 x 24 bytes: the object record's index, its distance to the player (8008F2BC
// writes it every frame), box corner A x/y/z, a shot gate e (< 0: not shot at), corner B x/y/z, the radius r (+0x16)).
// 8008F7B8 clears them on a room load (800836FC); 8008F7E8(record, 8 shorts) fills the first free one, and only the
// stage modules call it, once per prop in the room's init (nothing removes one before the next load). The point is
// the object record's x = +0x10 << 2, y 0, z = +0x18 << 4 (the record keeps x / 4 and z / 16, truncated). Users:
//   80081F10 (bodyClip step 4)    r >= 0: 800828E8(point, actor, R = 0x800B7E14 + r), added to the actor's velocity
//   80082578 (bodyPlayerPush)     r > 0: R = 600 + r, added to the player's step
//   800703E0 (play.js, the shot)  e >= 0 and 80071890's view wedge: a candidate with the actors, sorted by distance;
//                                 its box (record position + A..B) on the crosshair -> record +0x1C |= 0x4000 (the
//                                 prop's own reaction), and the shot stops there unless the weapon pierces
// The four props (stage code read in redb; x / z as the record keeps them):
//   0/1  STG0 800F1760(8, -0x40, 0x40) when flag 0x27 is clear: the dartboard, r -1 (the shot only)
//   3/5  STG3 800F0768(0x15E0, -0x352, -0xA28, 0) / (0xD48, -0x352, -0xA78, 1) when flags 0x37 / 0x38 are clear, r 0
//        (pushes enemies by their own radius; package 9's two props, gamevm.js STAGE_PROPS / gvmFallTick: knocked by a shot)
//   8/3  STG8 800F0FB4(0x140, -0xAF0, -0x6FE) / (0x140, -0xAF0, 0x4BA): the carcasses on hooks, r 800
//   13/4 STG13 800F0FC0(0, 0, 0) when flag 0x39 is clear (the room-4 branch adds the entry), r 0 (package 0xB's prop:
//        gamevm.js gvmDropTick, a shot drops it into the pit)
const BODY_STAGE = {
  '0/1': [{flag: 0x27, x: 8, y: -64, z: 64, a: [-3000, -1940, -1240], e: 0, b: [-2960, -1460, -760], r: -1, prop: 0}],
  '3/5': [{flag: 0x37, x: 5600, y: -850, z: -2592, a: [-40, -150, -34], e: 0, b: [40, 0, 34], r: 0, prop: 0},
          {flag: 0x38, x: 3400, y: -850, z: -2672, a: [-40, -150, -34], e: 0, b: [40, 0, 34], r: 0, prop: 1}],
  '8/3': [{x: 320, y: -2800, z: -1776, a: [-447, 0, -405], e: 0, b: [443, 2463, 419], r: 800, prop: 0},
          {x: 320, y: -2800, z: 1200, a: [-447, 0, -405], e: 0, b: [443, 2463, 419], r: 800, prop: 1}],
  '13/4': [{flag: 0x39, x: 0, y: 0, z: 0, a: [-830, -3000, -6740], e: 0, b: [818, -1291, -5116], r: 0, prop: 0}],
};
// prop: the drawn model's index in gamevm.js STAGE_PROPS (its record's handler, rotation and swing: gvmSwing*)
const BODYS = {d: null, list: []};
// the room's entries, fixed when the room loads (the flags as they are then), as the stage init makes them
function bodyStageEntries() {
  const d = typeof evData !== 'undefined' ? evData : null;
  if (BODYS.d === d) return BODYS.list;
  BODYS.d = d; BODYS.list = [];
  const rooms = d && d.rooms || [];
  const rm = rooms.find(r => (r.zones || []).length || (r.spawns || []).length || (r.transitions || []).length) || rooms[0];   // as gvmStageProps
  if (!rm) return BODYS.list;
  const f = n => (typeof evFlag === 'function' && evFlag(n)) || (typeof r16Flags !== 'undefined' && !!r16Flags['80063750:' + n]);
  for (const e of BODY_STAGE[rm.stage + '/' + rm.room] || []) if (e.flag === undefined || !f(e.flag)) BODYS.list.push(e);
  return BODYS.list;
}
// step 3's parts for 0x12 (+0x2B & 4): [x, y, z, radius] in table order, radius != 0, up to the first < 0. The position
// is the coordinate's world t on the pose drawn now (the game's workm is the last GsGetLw, the frame before). The part
// table is play.js's (models/enemprog_parts.json, loaded on first use); a port's A.PartR {i: r} is what the record wrote
// over the table (0x12's step 9: rec12.js R12_PARTR).
const BODY_PV = new THREE.Vector3();
function bodyParts(v) {
  if (bodyType(v) !== 0x12 || typeof playPartsFor !== 'function' || !v.mesh) return null;
  if (typeof playParts !== 'undefined' && !playParts) { if (typeof playLoadParts === 'function') playLoadParts(); return null; }
  const tbl = playPartsFor(v);
  if (!tbl) return null;
  v.mesh.updateWorldMatrix(true, false);
  const out = [], PR = (bodyPort(v) || {}).PartR;
  for (let i = 0; i < tbl.parts.length; i++) {
    const part = tbl.parts[i], r = PR && PR[i] != null ? PR[i] : part.guard | 0;
    if (r < 0) break;
    if (!r) continue;
    const m = playBoneMat(v, part.coord);
    if (!m) continue;
    root.worldToLocal(v.mesh.localToWorld(playBoxPt(m, 0, 0, 0, BODY_PV)));
    out.push([Math.trunc(BODY_PV.x), Math.trunc(BODY_PV.y), Math.trunc(BODY_PV.z), r]);
  }
  return out;
}
function bodyPort(v) {
  return v.r0c || v.r0d || v.r0f || v.r10 || v.r12 || v.r13 || v.r16 || v.r1a || v.r1c || v.r1e || v.r1f || v.r20 || v.r21 || null;
}
// +0x2A == 1, +0x29 != 0, +0x320 & 0x8001 == 0
function bodySolid(v) {
  const b = bodyType(v);
  if (b < 0 || b >= 0x32 || !v.o || !v.o.visible || v.dead) return false;
  if (evDormant(v) && !(v.r1f && typeof r1fWake !== 'undefined' && r1fWake)) return false;   // +0x29 = 0
  const A = bodyPort(v);
  if (A && (A.Active === false || (A.Flags & 0x8001) || A.dead)) return false;
  if (v.ai && v.ai.f8000) return false;                             // the zombies' +0x320 & 0x8000 (the grab, events.js)
  return true;
}
// 800828E8(other, self, out): out = the push on self, or null
function bodyPush(ox, oy, oz, sx, sy, sz, R) {
  const dx = sx - ox, dz = sz - oz;
  if (!(Math.abs(dx) <= R && Math.abs(dz) <= R)) return null;
  const dist = isqrt(dx * dx + dz * dz), pen = R - dist, dy = sy - oy;
  if (!(pen > 0 && dy > -BODY_DY && dy < BODY_DY)) return null;
  return [Math.trunc(dx * pen / (dist + 1)), Math.trunc(dz * pen / (dist + 1))];
}
function bodyAxis(v, push, d) {
  const n = v + push;
  if (Math.abs(n) < Math.abs(v)) return n;
  if (Math.abs(d) < Math.abs(d + v)) { const m = Math.abs(v) >> 3; return v < 0 ? -m : m; }
  return v;
}
// self: the evActor; vel {X, Y, Z} is changed in place (the move this frame); flags: +0x320. Returns the new
// flags (0x80000 = touching the player), or flags unchanged when the test does not run. x, z: +0x198 / +0x1A0 when
// the host keeps its own position (A.Position), else the drawn one.
function bodyClip(self, vel, flags = 0, x, z) {
  if (!BODY.on || typeof evActors === 'undefined') return flags;
  if ((flags & 0x200000) || (flags & 0x8000)) return flags;
  if (!vel.X && !vel.Y && !vel.Z) return flags;
  const sp = self.o.position, sx = x === undefined ? sp.x : x, sy = sp.y, sz = z === undefined ? sp.z : z;
  let r14 = bodyR(self);                                     // 0x800B7E14
  const parts = bodyParts(self);
  BODY.n++;
  for (const o of evActors) {
    if (o === self || !bodySolid(o)) continue;
    const op = o.o.position, ro = bodyR(o), p = bodyPush(op.x, op.y, op.z, sx, sy, sz, r14 + ro);
    if (p) {
      BODY.hits++;
      vel.X = bodyAxis(vel.X, p[0], op.x - sx);
      vel.Z = bodyAxis(vel.Z, p[1], op.z - sz);
    }
    if (parts) for (const q of parts) {                      // step 3: the slide still measures from self's position
      r14 = q[3];
      const pq = bodyPush(op.x, op.y, op.z, q[0], q[1], q[2], r14 + ro);
      if (!pq) continue;
      BODY.hits++;
      vel.X = bodyAxis(vel.X, pq[0], op.x - sx);
      vel.Z = bodyAxis(vel.Z, pq[1], op.z - sz);
    }
  }
  // the player's body: play mode's player, or the lure box (not the game), which stands in for the player in viewer
  // mode - target, grabs, view turns - and so keeps the zombies at 980 as the player's body does (2026-10-04: without
  // it they walked into the box and the swing's push-apart 800828E8 then threw them 400 units out in one frame)
  const pl = typeof evTarget === 'function' ? evTarget() : null;
  let r18 = BODY_PLAYER_R;                                   // 80082328: 0x800B7E18 = 600, the player's test always runs
  if (pl) {
    const p = bodyPush(pl.x, pl.y || 0, pl.z, sx, sy, sz, r14 + BODY_PLAYER_R);
    if (p) { flags |= 0x80000; vel.X += p[0]; vel.Z += p[1]; } else flags &= ~0x80000;
    if (parts) for (const q of parts) {
      r14 = q[3];
      const pq = bodyPush(pl.x, pl.y || 0, pl.z, q[0], q[1], q[2], r14 + BODY_PLAYER_R);
      if (pq) { flags |= 0x80000; vel.X += pq[0]; vel.Z += pq[1]; break; }
      flags &= ~0x80000;
    }
  }
  for (const e of bodyStageEntries()) {                      // step 4: the point has y 0 (the |dy| < 800 test)
    if (e.r < 0) continue;
    r18 = e.r;                                               // 80082510: 0x800B7E18 = the entry's +0x16
    const p = bodyPush(e.x, 0, e.z, sx, sy, sz, r14 + e.r);
    if (p) { vel.X += p[0]; vel.Z += p[1]; }
  }
  BODY.r14 = r14; BODY.r18 = r18;
  return flags;
}
// 80082578(out, vel), the actors' push on the PLAYER: 80078CB4's walk calls it only on a frame with Up or Down held
// (b6390 bits 0 / 1; else LAB_80079004, no move), after 8006FE90 made the step and before the mover 8007D290, and adds
// the sum to the step as it is. 0x800B7E14 = 600 (the player's radius); every actor with +0x2A == 1, +0x29 != 0 and
// +0x320 & 0x8000 clear pushes when +0x320 & 1 is clear: 800828E8(actor +0x198, player 0x800A89C8, R = 600 + +0x8C0)
// - the full depth R - dist along actor -> player, |dy| < 800 - and sets / clears its +0x320 bit 0x40000. So a player
// running in (b4058 -0x96) ends each frame about R - 150 from a zombie: the 829 < 832 the grab needs (VIEWER.md "Zombie
// swing, grab, bite"). Before, the walk had no actor push at all and ran through them (pane, 3/7 run-in: 1003 -> 628
// -> 906 ... and out the other side). Then the 0x800B88D8 entries with r > 0 (8/3's carcasses, r 800): R = 600 + r
// from the point (x, 0, z). OPEN: the +0x40000 bit (no reader known).
function bodyPlayerPush(px, py, pz) {
  const out = {X: 0, Z: 0};
  if (!BODY.on || typeof evActors === 'undefined') return out;
  BODY.r14 = BODY_PLAYER_R;                                  // 800825D8: 0x800B7E14 = 600
  for (const o of evActors) {
    if (!bodySolid(o)) continue;
    BODY.r18 = bodyR(o);                                     // 80082644: 0x800B7E18 = the actor's +0x8C0
    const op = o.o.position, p = bodyPush(op.x, op.y, op.z, px, py, pz, BODY_PLAYER_R + bodyR(o));
    if (p) { out.X += p[0]; out.Z += p[1]; }
  }
  for (const e of bodyStageEntries()) {
    if (!(e.r > 0)) continue;
    BODY.r18 = e.r;                                          // 80082874
    const p = bodyPush(e.x, 0, e.z, px, py, pz, BODY_PLAYER_R + e.r);
    if (p) { out.X += p[0]; out.Z += p[1]; }
  }
  return out;
}
// navSlide for an actor: 80081F10, then 8007FCFC's slide. For the hosts that keep the velocity in locals.
// The zombies' +0x320 & 0x8000 (ai.f8000: grab / bite) skips the test, as the game's own flag does.
function bodySlide(self, x, z, vx, vz, vy = 0) {
  const vel = {X: vx, Y: vy, Z: vz}, f8 = self.ai && self.ai.f8000 ? 0x8000 : 0;
  self.bodyFlags = bodyClip(self, vel, (self.bodyFlags || 0) | f8) & ~f8;
  return navSlide(x, z, vel.X, vel.Z);
}
{ const el = document.getElementById('bodyClip');
  if (el) { BODY.on = el.checked; el.addEventListener('change', () => { BODY.on = el.checked; }); } }
