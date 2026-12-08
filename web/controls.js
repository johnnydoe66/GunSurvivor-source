// Navigation, matching the Silent Hill viewer (SHViewer sh_level_gui.py, camera input block):
//
//   LMB drag     orbit around the target
//   MMB drag     pan (the world follows the cursor, so the camera goes the other way)
//   RMB drag     look around from where the camera stands - the eye holds still and the target swings
//   W/S/A/D      fly forward / back / left / right along the view
//   E / Q        up / down in world terms
//   shift        x4
//   wheel, +/-   zoom
//
// Speed follows the orbit distance, clamped to [150, 6000] as in SHViewer: framing a whole location puts the
// distance in the tens of thousands and unclamped that makes the keys unusable.
//
// Walk mode (checkbox, or G) puts the eye at the player's head height above the floor and blocks movement
// with the room's own collision: the wall segments at ROOMENV header +0x04, the very list the enemy avoidance
// steps against (FUN_800F80AC), plus the door posts and props the room spawns. Y stays at floor level, so the
// walk is the game's - it never floats over a wall.

const EYE_H = 1600;          // the player's head sits 1600 above the floor (arrival points, 0x80091080)
// The walk speed 800B4058 (800778A0, digital pad): -0x50 each frame, Up + Cross -0x96 (run), Down 0x3C (back up);
// 8006FE90 moves the player by it along the facing, so 80 / 150 / 60 units a game frame.
const B4058_WALK = -0x50, B4058_RUN = -0x96, B4058_BACK = 0x3C;
// Head bob: 80078CB4 sets the eye 800A8A24 = table[800B50F8] - 0x640 each walking frame and plays a footstep
// (800853EC) when the next entry is -1. 800A1A30 walking, 800A1A58 when b4058 < -0x8B, 800A1A70 when b4058 >= 1
// (halfwords read off TEST.BIN +0x35188 with redb dis; each ends in -1, dropped here).
const BOB_WALK = [0, -14, -26, -38, -42, -46, -50, -54, -60, -68, -60, -54, -50, -46, -42, -38, -26, -14, 0];
const BOB_RUN = [0, -44, -76, -92, -112, -112, -92, -76, -44, 0];
const BOB_BACK = [0, -20, -38, -46, -54, -60, -68, -60, -54, -46, -38, -20, 0];
const WALK_RADIUS = 220;     // navBlocked's clearance (segDist users); the walk itself uses the game's mover

const nav = {
  walk: false,
  speed: 1,
  keys: new Set(),
  walls: [],                 // [x1, z1, x2, z2] in game units, from the loaded room's events record
  props: [],                 // {x, z, r} circles for door posts and spawned props
  surfL: [],                 // collision list C: footstep surface lines [x1, z1, x2, z2, w] (800787D8)
  stairL: [],                // collision list D: stair edges [x1, z1, x2, z2, w] (800788FC; 8007CE94 for actors)
  gy: 0, st: 0, tgt: 0, spd: 0,   // player Y 800A89CC, stair step state 800B6394, target 800B5120, speed 800B5124
  bob: 0, eye: -1600, surf: 0,    // bob index 800B50F8, eye 800A8A24, footstep surface 800B7F64
  tab: null, steps: 0,            // the bob table in use 800B50F4 (null = pick one), forward step count 800B5108
  acc: 0, inp: null, b4058: 0,   // acc: unused (the walk runs on the game clock, navWalkGame; inp = navTick's pad); the walk speed 800B4058 (negative forward)
};
let navCD = null;            // models/walls_cd.json (tools/walls_cd.py): lists C and D per "stage:room"
// models/walls_m1.json (tools/walls_m1.py): list A's row -1 per "stage:room", the 16 bytes before the list (two ROOMENV
// section offsets and the count words). 8007C53C reads it when a record asks for the distance to wall -1 (the Licker's
// 800F9E18 does, with nothing ahead): nav.wallM1 for the room loaded.
let navM1 = null;
const navM1For = ev => { const r0 = ev && navRooms(ev)[0]; return r0 && navM1 ? navM1[(r0.stage | 0) + ':' + (r0.room | 0)] || null : null; };
fetch('models/walls_m1.json?v=1791198200').then(r => r.ok ? r.json() : null).then(d => { navM1 = d; if (typeof evData !== 'undefined' && evData) nav.wallM1 = navM1For(evData); }).catch(() => {});
fetch('models/walls_cd.json?v=1791147900').then(r => r.ok ? r.json() : null).then(d => { navCD = d; if (typeof evData !== 'undefined' && evData) navSetRoom(evData); }).catch(() => {});

// ---------------------------------------------------------------- mouse
// OrbitControls drives LMB orbit and MMB pan; RMB is ours, so the eye can stay put while the view turns.
function navInitMouse() {
  controls.mouseButtons = {LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: null};
  controls.screenSpacePanning = true;
  const el = renderer.domElement;
  let look = null;
  el.addEventListener('contextmenu', e => e.preventDefault());
  el.addEventListener('pointerdown', e => {
    if (e.button !== 2) return;
    look = {x: e.clientX, y: e.clientY};
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointerup', e => { if (e.button === 2) look = null; });
  el.addEventListener('pointermove', e => {
    if (!look) return;
    const dx = e.clientX - look.x, dy = e.clientY - look.y;
    look = {x: e.clientX, y: e.clientY};
    navLook(dx, dy);
  });
}

// Swing the target around a fixed eye (SHViewer app.look): this viewer stores an orbit target, so turning the
// view means moving the target, not the camera.
function navLook(dx, dy) {
  const eye = camera.position, v = new THREE.Vector3().subVectors(controls.target, eye);
  const r = v.length();
  const sph = new THREE.Spherical().setFromVector3(v);
  sph.theta -= dx * 0.005;
  sph.phi = Math.max(0.05, Math.min(Math.PI - 0.05, sph.phi + dy * 0.005));
  sph.radius = r;
  controls.target.copy(eye).add(new THREE.Vector3().setFromSpherical(sph));
  controls.update();
}

// ---------------------------------------------------------------- keys
// Letter keys by physical position (e.code), not by the character typed: under a Ukrainian or Russian layout e.key
// for W is a Cyrillic letter and every WASD check failed. Other keys (Shift, Escape, Tab) keep e.key.
function keyOf(e) { return e.code && /^Key[A-Z]$/.test(e.code) ? e.code[3].toLowerCase() : (e.key || '').toLowerCase(); }
function navInitKeys() {
  addEventListener('keydown', e => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
    const k = keyOf(e);
    if ('wasdqe'.includes(k) || k === 'shift') nav.keys.add(k);
  });
  addEventListener('keyup', e => nav.keys.delete(keyOf(e)));
  // a dropdown keeps focus after a pick and would swallow WASD (and retarget itself on 'w'/'s')
  document.addEventListener('change', e => { if (e.target.tagName === 'SELECT') e.target.blur(); });
  addEventListener('blur', () => nav.keys.clear());
}

function navSetWalk(on) {
  nav.walk = on;
  if (on) navGround();
}

// Put the eye at head height over the floor. The room is authored with Y down and the viewer's root flips it
// (scale 1,-1,-1), so the floor plane y = 0 in game units is y = 0 here and the head is at +EYE_H. The eye is the
// player's Y 800A89CC plus the bobbing offset 800A8A24 (-0x640 at rest), both negative up.
function navGround() {
  const d = controls.target.clone().sub(camera.position);
  camera.position.y = -(nav.gy + nav.eye);
  controls.target.copy(camera.position).add(d);
}

// Distance from point (x, z) to segment (x1,z1)-(x2,z2), in game units.
function segDist(x, z, s) {
  const ax = s[0], az = s[1], bx = s[2], bz = s[3];
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  let t = l2 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const px = ax + t * dx, pz = az + t * dz;
  return Math.hypot(x - px, z - pz);
}

// The room's collision, viewer coordinates. The root's scale of -1 on Z means a game Z is a viewer -Z.
function navBlocked(x, z) {
  const gx = x, gz = -z;
  for (const s of nav.walls) if (segDist(gx, gz, s) < WALK_RADIUS) return true;
  for (const p of nav.props) if (Math.hypot(gx - p.x, gz - p.z) < p.r) return true;
  return false;
}

// ---------------------------------------------------------------------------------------------
// The game's own actor collision. This is ENGINE code, not record code, which is why no enemy
// record carries a collision routine and why record 0x00 needs none:
//
//   FUN_80023454 (RAM 8007FCFC), the shared per-frame mover, for every actor:
//     if (actor[0x320] & 0x100) skip moving entirely
//     save the previous position to +0x86C/+0x870/+0x874
//     r = FUN_8007D290(&actor[0x198], &actor[0x87C], 1)         // position, velocity
//     r == 0 -> position += velocity, clear flag 0x20
//     r != 0 -> position = the CORRECTED point the test wrote into the velocity slot, set 0x20
//     y (+0x19C) is always advanced; the velocity triple is then zeroed
//
//   FUN_8007D080, the test itself: walk the room's wall list (_DAT_800B63DC, count 800B63D8,
//   four ints per segment - x1, z1, x2, z2), reject cheaply on |to.z - seg.z1| >= 0xEA61, skip
//   the segment resolved last, and on a true segment/segment crossing call the slide and resume
//   the scan from row 1 (hit below row 5) or 3 rows back; the third resolution returns at once
//   (navSlide). Mode 1 (actors) then slides off the stair edges too (8007CE94).
//
//   FUN_8007CD00, the slide: project the destination onto the crossed segment and write it back
//   to both the destination and the velocity slot, counting one resolution.
//
//   FUN_8007C6E4, the projection, handles ONLY the axis-aligned cases: dx == 0 clamps the
//   destination's x to the wall's x, dz == 0 clamps its z, a diagonal is left unchanged. The
//   slide then walks the point back one unit per axis per step until it is off the far side, so
//   the 387 diagonal segments (of 2212) do block. An older reading said they did not; that was
//   the truncated branch of the old dump, and a 400/frame 0x1C runner walked out through one.
const NAV_REJECT = 0xEA61;
// FUN_8007D080's own crossing test, read from the clean TEST.BIN dump. It is NOT a strict
// two-sided test: with D = (Bz-Az)*sdx - (Bx-Ax)*sdz, t = (sz1-Az)*(Bx-Ax) - (sx1-Ax)*(Bz-Az) and
// u = (sz1-Az)*sdx - (sx1-Ax)*sdz, a hit needs D != 0, |t| < |D|, |u| < |D|, and for each of t
// and u: (v < 1 ? -D : D) >= 0. A zero t or u counts on the D < 0 side only, so a mover that was
// clamped exactly onto a wall line cannot step through it - the strict test let it, and a 210/frame
// runner (record 0x0B) walked out of ROOM_2_05F that way.
function navCross(ax, az, bx, bz, s) {
  const sdx = s[2] - s[0], sdz = s[3] - s[1];
  const D = (bz - az) * sdx - (bx - ax) * sdz;
  if (D === 0) return false;
  const t = (s[1] - az) * (bx - ax) - (s[0] - ax) * (bz - az);
  const u = (s[1] - az) * sdx - (s[0] - ax) * sdz;
  if (!(Math.abs(t) < Math.abs(D)) || (t < 1 ? -D : D) < 0) return false;
  if (!(Math.abs(u) < Math.abs(D)) || (u < 1 ? -D : D) < 0) return false;
  return true;
}
// The record images' own wall probe, NOT the mover's test above: 0x1E 800F8A84, 0x1C 800F8574, 0x1F 800F81B0, and
// the same shape in 0x10/0x13/0x16/0x1A/0x20/0x21 (each record carries a copy). The first wall of list 1 that a->b
// crosses FROM ITS FRONT: c1 = (z2-z1)(ax-x1) - (x2-x1)(az-z1) must be < 1, c2 (the same for b) >= 1, and the wall's
// ends on opposite sides of a->b, a zero counting as the < 1 side. Products are 32-bit (mult / mflo). Only 0x0C's
// 800F81D0 tests both sides. The viewer's 0x1C / 0x1E host (r1cWorld) used navCross, both sides: a Cleaner beside a
// pillar or a wall's back saw it, and probes that should pass reported the far face (returned first by index).
function wallFront(ax, az, bx, bz, list) {
  if (!list) return -1;
  ax |= 0; az |= 0; bx |= 0; bz |= 0;
  for (let i = 0; i < list.length; i++) {
    const s = list[i], x1 = s[0], z1 = s[1], dx = s[2] - x1, dz = s[3] - z1;
    if (((Math.imul(dz, ax - x1) - Math.imul(dx, az - z1)) | 0) >= 1) continue;
    if (((Math.imul(dz, bx - x1) - Math.imul(dx, bz - z1)) | 0) < 1) continue;
    const e1 = (Math.imul(bz - az, x1 - ax) - Math.imul(bx - ax, z1 - az)) | 0;
    const e2 = (Math.imul(bz - az, s[2] - ax) - Math.imul(bx - ax, s[3] - az)) | 0;
    if ((e1 < 1) !== (e2 < 1)) return i;
  }
  return -1;
}
// 8007C53C, every record's "distance to wall i" (0x00 800F8DC8, 0x0D 800F874C, 0x10 800F9C58, 0x13 800F85CC,
// 0x16 800F8718, 0x1C 800F8518, 0x1E 800F95A0, ...): |cross| / isqrt(dx*dx + dz*dz), the distance to the wall's
// LINE, truncated - not to the segment (segDist), so a point past a wall's end still reads as near it.
// The length is SquareRoot0 (8002AB6C, events.js sqrt0), which truncates (17 x 17 reads 16): Math.sqrt put the 1/0 Licker's
// ledge distance (scratch +0x2C) 1 over the game's (VM tools/vm/diff0d.js s1_0, 545 vs 544).
function wallLine(px, pz, s) {
  const dx = (s[2] - s[0]) | 0, dz = (s[3] - s[1]) | 0, q = (Math.imul(dx, dx) + Math.imul(dz, dz)) | 0;
  const len = typeof sqrt0 === 'function' ? sqrt0(q) : Math.floor(Math.sqrt(q >>> 0));
  const x = (Math.imul(dz, (px | 0) - s[0]) - Math.imul(dx, (pz | 0) - s[1])) | 0, c = x < 0 ? -x | 0 : x;
  return len ? (c / len) | 0 : -1;
}
// 8007CD00, one resolution: clamp the destination onto the crossed row (8007C6E4: axis-aligned rows only), then, while
// it is still on the row's far side (cross >= 1), step it one unit in x AND z, the directions picked by the row's
// quadrant q = (dx<0 ? 2 : 0) | (dz<0 ? 1 : 0). This is what stops a diagonal.
function navSlideRow(s, tx, tz) {
  if (s[0] === s[2]) tx = s[0];                       // vertical segment: clamp x
  else if (s[1] === s[3]) tz = s[1];                  // horizontal segment: clamp z
  const dx = s[2] - s[0], dz = s[3] - s[1], q = (dx < 0 ? 2 : 0) | (dz < 0 ? 1 : 0);
  const sx = q === 0 || q === 2 ? -1 : 1, sz = q === 0 || q === 1 ? 1 : -1;
  for (let n = 0; n < 0x10000 && dz * (tx - s[0]) - dx * (tz - s[1]) >= 1; n++) { tx += sx; tz += sz; }
  return [tx, tz];
}
// game units in, game units out. Returns where the mover actually ends up this frame. pl: the player's call, mode 0
// (80078CB4's walk, 80083F84, the records' shoves 800F9D64 / 800FB9D0); without it an actor's, mode 1 (8007FCFC).
// 8007D080's scan, as the MIPS has it: the rows in order, skipping the one resolved last; a crossing resolves
// (navSlideRow) and the scan goes on from row 1 when the hit was below row 5, else from 3 rows back (i = i < 5 ? 0 :
// i - 4, then the loop's i++); the third resolution returns at once. The loop this replaces restarted at row 0 and
// allowed 5 passes / 4 resolutions.
function navSlide(x, z, vx, vz, pl) {
  let tx = x + vx, tz = z + vz, hits = 0, last = -1;
  if (typeof nav === 'undefined' || !nav.walls) return {x: tx, z: tz, blocked: false, slid: 0};
  const W = nav.walls;
  for (let i = 0; i < W.length; i++) {
    const s = W[i];
    if (i === last || !(Math.abs(tz - s[1]) < NAV_REJECT) || !navCross(x, z, tx, tz, s)) continue;
    [tx, tz] = navSlideRow(s, tx, tz); hits++; last = i;
    if (hits > 2) return {x: tx, z: tz, blocked: true, slid: hits};
    i = i < 5 ? 0 : i - 4;
  }
  // 8007CE94, mode 1 only: the stair edges (list D, which the player climbs in 800788FC) are one-way walls for actors.
  // Each row in order, no restart: a destination on the row's >= 0 side (c2, the slide's own cross) whose move from
  // the start straddles the row (or touches it) resolves like a wall. So an actor can leave the stairs' < 0 side but
  // not come back over the edge.
  if (!pl && nav.stairL) for (const s of nav.stairL) {
    if (!(Math.abs(tz - s[1]) < NAV_REJECT)) continue;
    const ex = s[2] - s[0], ez = s[3] - s[1], mx = tx - x, mz = tz - z;
    const c2 = (ez * (tx - s[0]) - ex * (tz - s[1])) | 0;
    if (c2 < 0) continue;
    const c8 = (mz * (s[0] - x) - mx * (s[1] - z)) | 0, c6 = (mz * (s[2] - x) - mx * (s[3] - z)) | 0;
    const c1 = (ez * (x - s[0]) - ex * (z - s[1])) | 0;
    const opp = (p, q) => (p < 0 && q >= 0) || (q < 0 && p >= 0) || p === 0 || q === 0;
    if (opp(c8, c6) && opp(c2, c1) && ((c8 + c6 + c2 + c1) | 0) !== 0) { [tx, tz] = navSlideRow(s, tx, tz); hits++; }
  }
  return {x: tx, z: tz, blocked: hits > 0, slid: hits};
}

// Collision comes from the room the viewer has loaded: its own wall list (A), vision blockers (B), footstep surface
// lines (C) and stair edges (D), plus a circle for every door post and prop it spawns (navWalkFrame).
function navSetRoom(ev, keep) {
  nav.walls = []; nav.props = []; nav.sight = []; nav.sightH = []; nav.surfL = []; nav.stairL = [];
  // a new room starts on its floor: Y 0 (the arrival points, 0x80091080), no step under way, and the footstep surface
  // of the door it came through (navArriveSurf). keep: the same room with new counts, the player stays.
  if (!keep) { nav.gy = 0; nav.st = 0; nav.bob = 0; nav.eye = -EYE_H; nav.surf = 0; nav.acc = 0; nav.tab = null; nav.over = null; }
  if (!keep) { nav16.vry = 500; nav16.h1 = false; nav16.count0 = false; navView = null; navViewQ = []; if (navViewSave) { navViewSave = null; controls.enabled = true; camera.fov = 40; camera.up.set(0, 1, 0); camera.updateProjectionMatrix(); } }
  if (!keep) { nav.robjOver = {}; nav.robjLoad = {}; nav.t167 = null; nav.t169 = null; nav.t171 = null; nav.rise24 = null; nav.lboxHold = 0; if (typeof lboxSet === 'function') lboxSet(0); nav.robjAt = []; nav.musLoad = null; nav.t316 = null; if (typeof catUhold !== 'undefined') catUhold = false; if (typeof catLoopRun !== 'undefined') catLoopRun = ev ? {} : null; }   // this load's room-object draw state + edits, STG16 hook 5's event
  nav.wallM1 = navM1For(ev);
  if (!ev) return;
  if (!keep) { const r0 = navRooms(ev)[0]; if (r0) navArriveSurf(r0.stage | 0, r0.room | 0); }
  if (!keep && typeof rfxSteamReset === 'function') rfxSteamReset();   // fx.js: the last room's steam emitters
  if (!keep && typeof vopReset === 'function' && typeof navStageLoad === 'function') { vopReset(ev.id); for (const r of navRooms(ev)) navStageLoad(r); }
  // the events come after the model's first draw: redraw it with this load's room-object state (catLoopRun, robjLoad)
  if (!keep && typeof cur !== 'undefined' && cur && cur.kind === 'cat' && cur.d && cur.d.id === ev.id && typeof catShowFrame === 'function') catShowFrame();
  // A room with no spawns, doors, arrival point or trigger zones is another room's record bundled in the file at the
  // same origin (ROOM_3_1AC stage 3 room 6, ROOM_C_3E0 12/11, ROOM_0_0FF 0/3, ROOM_D_061 13/1, ROOM_4_000 4/0 - every
  // first room of a 2-room file but LOC_1 and F_000). The game loads only the room the player is in, so its lines are
  // not walls here: in ROOM_3_1AC two of them, (0,2)-(+-10000,-10000), cut the shower floor diagonally and closed off a
  // wedge between the outer wall and the island that the game walks through. Since 2026-10-12 the five cut rooms among
  // them (and 15/0, whose arrival points passed this test, so its 4 lines stood inside 15/1) are in their own CUT_ files
  // (cut_rooms.py); the test still serves 4/0 and the locations.
  // The stage modules trim the counts once a door is open (navCounts; ported from the fork re-demo, 2026-10-05).
  for (const r of navRooms(ev)) {
    const n = (typeof navCounts === 'function' && navCounts(r)) || {}, cut = (l, c) => c === undefined ? (l || []) : (l || []).slice(0, c);
    for (const w of cut(r.walls, n.a)) nav.walls.push(w);
    for (const w of cut(r.sight, n.b)) nav.sight.push(w);   // collision list B: 800F8944's vision blockers
    const hb = nav.sightH.length;
    cut(r.sight, n.b).forEach((w, i) => nav.sightH.push(r.sight_h ? r.sight_h[i] : 0));   // its +0x10 height (negative up)
    if (typeof navWin12Heights === 'function') navWin12Heights(r, hb);
    if (typeof navDoor12Load === 'function') navDoor12Load(r, hb, nav.sight.length - hb, keep);
    if (typeof navBed12Load === 'function') navBed12Load(r, keep);
    for (const t of r.transitions || []) if (t.marker && t.marker.pos) nav.props.push({x: t.marker.pos[0], z: t.marker.pos[2], r: 260});
    for (const s of r.spawns || []) if (s.behaviour >= 0x32) nav.props.push({x: s.x, z: s.z, r: 240});
    const cd = navCD && navCD[(r.stage | 0) + ':' + (r.room | 0)];
    // a raised C count reads on past the header's rows ("cx", walls_cd.py C_RAISED): surfaces the stage switches on
    if (cd) { nav.surfL.push(...cut(cd.c.concat(cd.cx || []), n.c === undefined ? cd.c.length : n.c)); nav.stairL.push(...cd.d); }
  }
}

// The surface a room starts with is the door's, not the room's: a door trigger points 800B4040 at the door record it
// used (800884C4 / 80088910 / 80088A20), and the transition (80090910 case 10, 80090388) copies that record's word
// +0xC into 800B7F64 every frame until the fade ends; the stage module then points 800B4040 back at the new room's
// table. VM (re-demo tools/vm/doorsurf.js): 1/1 record 3 (+0xC 4) -> 4, 2/3 record 10 (+0xC 0) -> 0. The viewer walks
// in through the scenario's way (models/scenario.json ways[0], as the stage select does), so the word comes from the
// source room's record with that door id (serve.py /recomp/rooms: [i, stage, room, id, trig, anim, dest, +0xC]). No
// door in (the new game's start, off-map rooms): 0. The level select (DEBUG.BIN) skips the transition and keeps the
// last room's value; not modelled.
let navDoorData = null;
function navArriveSurf(st, rm) {
  const key = st + '/' + rm;
  nav.arriveKey = key;
  if (!navDoorData) navDoorData = Promise.all([
    fetch('/recomp/rooms').then(r => r.ok ? r.json() : null).catch(() => null),
    typeof fpsScen === 'function' ? fpsScen() : fetch('models/scenario.json').then(r => r.ok ? r.json() : null).catch(() => null)]);
  navDoorData.then(([g, sc]) => {
    const w = sc && sc.rooms && sc.rooms[key] && sc.rooms[key].ways && sc.rooms[key].ways[0];
    if (!w || w.how !== 'door' || !g || !g[w.src]) return;
    const q = (g[w.src].doors || []).find(q => q[1] + '/' + q[2] === key && q[3] === w.door);
    // still the same arrival, and no surface line crossed meanwhile
    if (q && q.length >= 8 && nav.arriveKey === key && nav.surf === 0) { nav.surf = q[7] | 0; nav.surfFrom = w.src + ' door ' + w.door; }
  });
}

function navRooms(ev) {
  const real = r => !!((r.spawns && r.spawns.length) || (r.transitions && r.transitions.length) || (r.zones || []).some(z => z.type >= 2 && z.type <= 4));
  const rs = (ev && ev.rooms) || [], any = rs.some(real);
  return any ? rs.filter(real) : rs;
}

// 8007C7C8: does the move a->b cross segment s (either way; a touch at one end counts when the other pair straddles).
// The products are 32-bit (mult / mflo), hence | 0.
function navSegCross(ax, az, bx, bz, s) {
  const x1 = s[0], z1 = s[1], x2 = s[2], z2 = s[3], mdx = bx - ax, mdz = bz - az, sdx = x2 - x1, sdz = z2 - z1;
  const c3 = (mdz * (x2 - ax) - mdx * (z2 - az)) | 0, c6 = (mdz * (x1 - ax) - mdx * (z1 - az)) | 0;
  const c2 = (sdz * (ax - x1) - sdx * (az - z1)) | 0, c1 = (sdz * (bx - x1) - sdx * (bz - z1)) | 0;
  const st = (p, q) => (p > 0 && q < 0) || (p < 0 && q > 0);
  return (st(c6, c3) && (st(c2, c1) || c2 === 0 || c1 === 0)) || ((c6 === 0 || c3 === 0) && st(c2, c1));
}
// 8007C778: which side of s the point is on (< 0 picks the row's +0x12 half, else +0x10)
function navSide(s, x, z) { return ((s[3] - s[1]) * (x - s[0]) - (s[2] - s[0]) * (z - s[1])) | 0; }
const navLo = w => (w << 16) >> 16, navHi = w => w >> 16;
// 800787D8 (list C) after a move from a to b: the footstep surface 800B7F64 is the crossed line's half on b's side.
// Every row is tested, so the last one crossed wins.
function navSurfaces(ax, az, bx, bz) {
  if (ax === bx && az === bz) return;
  for (const s of nav.surfL) if (navSegCross(ax, az, bx, bz, s)) nav.surf = navSide(s, bx, bz) < 0 ? navHi(s[4]) : navLo(s[4]);
}
// 800788FC (list D): a stair edge crossed while no step is under way sets the target Y 800B5120 (the row's half on b's
// side), the direction 800B6394 (1 down, 2 up; Y is negative up) and the speed 800B5124 = (|lo| - |hi|) / 4; then, on
// this frame and each later one, Y moves by the speed until it reaches the target. The walk itself stops meanwhile
// (80078CB4 only calls this). On arrival: bob index 0 and a footstep. The FIRST row crossed is taken (the loop index
// is set to the count on a hit; the fork's port took the last). VM (re-demo tools/vm/stairs.js) 13/6: x 5040 Y -64
// st 2, three more frames to -256, then the walk goes on; steps 256, 192, 288 at speeds 64, 48, 72.
function navStairs(ax, az, bx, bz) {
  if (nav.st === 0 && !(ax === bx && az === bz)) {
    for (const s of nav.stairL) {
      if (!navSegCross(ax, az, bx, bz, s)) continue;
      const lo = navLo(s[4]), hi = navHi(s[4]);
      if (navSide(s, bx, bz) < 0) { nav.tgt = hi; nav.st = 1; } else { nav.tgt = lo; nav.st = 2; }
      const d = Math.abs(lo) - Math.abs(hi); nav.spd = (d < 0 ? d + 3 : d) >> 2;
      break;
    }
  }
  if (nav.st === 0) return;
  let done;
  if (nav.st === 1) { nav.gy += nav.spd; done = !(nav.gy < nav.tgt); }
  else { nav.gy -= nav.spd; done = !(nav.tgt < nav.gy); }
  if (done) { nav.gy = nav.tgt; nav.st = 0; nav.bob = 0; navFootstep(); }
}
// 800853EC: the footstep, surface 800B7F64 at the walk speed b4058 (played by the sound worker's own copy)
function navFootstep() { if (typeof sndStep === 'function') sndStep(nav.surf, nav.b4058 | 0); }
function navInProp(x, z) { for (const p of nav.props) if (Math.hypot(x - p.x, z - p.z) < p.r) return true; return false; }

// One game frame of walking, 80078CB4's walking branch (800B6390 bit 6; the viewer never aims in walk mode, so it is
// always set). 800778A0 first: the speed b4058 (walk / run / back), and crossing the run line (-0x8B) either way drops
// the bob table. 80078CB4 then picks a table only when none is held (800B50F4 null; index 800B50F8 = 0): BOB_BACK when
// b4058 >= 1, BOB_RUN when < -0x8B, else BOB_WALK. So it keeps the table it started with until the walk stops (no
// Up/Down: LAB_80079004 drops it and the step count 800B5108) or the run line is crossed: walking into a back-up keeps
// the walking table. A step under way (800B6394) runs only the stairs, keys or not. Otherwise, in the game's order:
// 8007865C saves the position, the bob (the wrap, next entry -1, plays a footstep, forward or back; forward walks
// also count steps, > 2 -> 100, no reader found), the move, then lists C (800787D8) and D (800788FC).
// The move: 8006FE90 turns (0, 0, b4058) by the facing with the GTE; here the camera's level forward. Not the game:
// A / D strafe at the walk speed (the game turns on Left / Right). 80082578 adds the actors' push to the velocity
// (bodyclip.js bodyPlayerPush, with the stage props' 0x800B88D8 entries). NOT THE GAME: door markers and item spawns
// are solid circles here (nav.props; a step that would enter one is tried per axis, else refused); the game has no
// such test (items have +0x29 0, and 0x800B88D8 holds only four stage props, bodyclip.js BODY_STAGE). The mover is 8007D290 mode 0 = navSlide(.., true): the wall list, no stair edges.
// Not modelled: 800790EC (when 800A8A4C is set) and 8007A11C (bit 0).
function navWalkFrame(move, run, back) {
  const v = back ? B4058_BACK : run ? B4058_RUN : B4058_WALK;
  if ((nav.b4058 < -0x8B) !== (v < -0x8B)) nav.tab = null;
  nav.b4058 = v;
  if (!nav.tab) { nav.bob = 0; nav.tab = v >= 1 ? BOB_BACK : v < -0x8B ? BOB_RUN : BOB_WALK; }
  if (nav.st !== 0) { navStairs(0, 0, 0, 0); return; }
  if (!move) { nav.tab = null; nav.steps = 0; return; }   // LAB_80079004
  const tab = nav.tab;
  nav.eye = tab[nav.bob] - EYE_H; nav.bob++;
  if (tab[nav.bob] === undefined) {           // the tables end in -1 (dropped here): the wrap
    nav.bob = 0;
    if (nav.b4058 < 0) nav.steps = nav.steps > 2 ? 100 : nav.steps + 1;
    navFootstep();
  }
  const p = camera.position, step = Math.abs(nav.b4058);
  const ax = Math.round(p.x), az = -Math.round(p.z);
  let vx = Math.round(move.x * step), vz = -Math.round(move.z * step);
  if (typeof bodyPlayerPush === 'function') { const q = bodyPlayerPush(ax, nav.gy | 0, az); vx += q.X; vz += q.Z; }   // 80082578
  let r = null;
  for (const [tx, tz] of [[vx, vz], [vx, 0], [0, vz]]) {
    if (!tx && !tz) continue;
    const q = navSlide(ax, az, tx, tz, true);
    if (!navInProp(q.x, q.z) || navInProp(ax, az)) { r = q; break; }
  }
  if (r) { const mx = r.x - p.x, mz = -r.z - p.z; p.x += mx; p.z += mz; controls.target.x += mx; controls.target.z += mz; }
  const bx = Math.round(p.x), bz = -Math.round(p.z);
  navSurfaces(ax, az, bx, bz);
  navStairs(ax, az, bx, bz);
}

// The stage modules' room-load switch (STAGPROG, on 800B4218 = room) trims the collision counts 800B63D8 (A, walls),
// 800B63E0 (B, sight) and 800B63E8 (C, footstep surfaces) once a progress flag (bank 0x80063750, the flags box) says
// a door or shutter is open; the same code poses the opened door (800A94D4 records: catalog_view.js CAT_LOAD_POSE). The lists keep
// their order, so a count keeps the first n rows; a raised C count (2/9, 3/11, 16/7) reads rows stored past the header's.
//   2/6   800EFAB0 case 6:   0x68 set -> A 9, B 9          2/9  800F0F60:           0x6C set -> C 9
//   2/10  case 10:           0x71 set -> A 8, B 8          2/13 case 0xD: 0x70 clear and 0x6E set -> A 8, B 8
//   3/11  800EF9C0 case 0xB: 0x85 set -> C 8               13/0 800EF97C case 0: 0x39 clear -> C 0
//   16/7  800EF9BC case 7:   0x42 set -> A 14, B 13, C 4   16/8 case 8: B 0x75 clear ? 11 : 13
// Mid-room changes: navStageFrame (the per-frame switches) and navRecount (0x1C's 800FAAC4).
// STG12's shot windows rewrite list B row heights (+0x10): navWin12Heights, called from navSetRoom.
function navCounts(r) {
  const f = n => typeof evFlag === 'function' && evFlag(n), k = (r.stage | 0) + '/' + (r.room | 0);
  if (nav.over && nav.over[k]) return nav.over[k];
  switch (k) {
    case '2/6': return f(0x68) ? {a: 9, b: 9} : null;
    case '2/9': return f(0x6C) ? {c: 9} : null;
    case '2/10': return f(0x71) ? {a: 8, b: 8} : null;
    case '2/13': return !f(0x70) && f(0x6E) ? {a: 8, b: 8} : null;
    case '3/11': return f(0x85) ? {c: 8} : null;
    case '13/0': return !f(0x39) ? {c: 0} : null;
    case '16/7': return f(0x42) ? {a: 14, b: 13, c: 4} : null;
    case '16/8': return {b: f(0x75) ? 13 : 11};
  }
  return null;
}

// Counts written mid-room by running code (record 0x1C's 800FAAC4 in 16/7): rebuild the lists, the player stays. Only
// the counts named in n change; the others keep what the room load (or an earlier write) gave them.
function navRecount(stage, room, n) {
  const k = stage + '/' + room, cur = navCounts({stage, room}) || {}, m = Object.assign({}, cur, n);
  if (cur.a === m.a && cur.b === m.b && cur.c === m.c) return;
  (nav.over || (nav.over = {}))[k] = m;
  if (typeof evData !== 'undefined' && evData) navSetRoom(evData, true);
}

// The stage modules' per-frame switch on the room (called every game frame). Its count writes:
//   2/6   0x6A and 0x68 set -> A 9, B 9         2/7   0xA6 set -> A 23, B 50 (the header's 24 / 51 less a door row)
//   2/10  0x71 set and no script running (800B87C8 == 0; the viewer runs no room scripts) -> A 8, B 8
//   2/13  0x6E set -> A 8, B 8 (the load switch also wants 0x70 clear; this one does not)          (STG2 800F0520)
//   3/11  0x85 clear and the player steps forward/back (800B6390 & 3) or shoots (800635D0) -> C 8, and 0x85 is set
//         with the room object's one-shot, a rumble and the battle music (navStage3Room11): the viewer's step / shot are
//         zg.b6390 / zAiming() (events.js), read one tick late as the clock runs this before events.js's input tick
//                                                                                                   (STG3 800F027C)
//   12/2  A = B = 0x96 set ? 27 : 24 (the header has 27)                                            (STG12 800F0C34)
//   2/9   item bit 0x40 (bank 3 = 0x80063730, the Activation Disk: "3:64" in the flags box) set, 0x6C clear and the
//         player on the inner side of two lines (8007C740 >= 0: 800F2F04 -> 800F2F14 and 800F2F24 -> 800F2F34, so
//         z >= -2976 and x >= 5024) -> 80092D68 restarts the room's handles (the STG2_36D_3 one-shot, catalog_view.js
//         catPlayOnce), C 9, and task 800F2F44 starts (8008DC68(1, ..)); 0x6C is set when it starts. Viewer mode only
//         (game mode reads the VM). The task: navTask29.                                          (STG2 800F10F8)
// STG13 800EDC34 is a copy of STG12's switch that never runs: VM 13/2 keeps 19 / 19 with 0x96 set or clear.
// A write stays until the next room load, as in the game. The same switch animates texture pages (800934E8) and
// starts the stage's events (8008DB3C): not here.
function navStageFrame() {
  navIntro60Tick();
  if (typeof evData === 'undefined' || !evData) return;
  // STG16 hook 1 800F0DC4: the count is 0. The hook thread runs before the actors in a frame, so it sees the count an actor
  // zeroed one frame later (VM stg16h1.js A1=1: count 0 at f71, vry 500 at f72); count0 holds the tick it was zeroed on.
  // The timed fallback: t0 is the tick before the first one that sees vry -700 (navHook16a runs on the scene's timer), so
  // the VM's hook frame f40 is t0 + 1 and vry 500 (f72) is t0 + 33.
  if (nav16.h1 && (nav16.count0 && GCLK.ticks > nav16.count0 || nav16.timed && GCLK.ticks - (nav16.t0 | 0) >= 33)) { nav16.vry = 500; nav16.h1 = false; }
  if (typeof vopFlush === 'function') vopFlush();   // the load switch's VRAM writes, once the room's data is in
  // one flag bank, as in the game: the flags box plus what rec16.js's hooks set this visit (11/4's 0x47, 2/16's 0x72)
  const f = n => (typeof evFlag === 'function' && evFlag(n)) || (typeof r16Flags !== 'undefined' && !!r16Flags['80063750:' + n]);
  const gvm = typeof GVM !== 'undefined' && GVM.on;
  for (const r of navRooms(evData)) {
    let w = null;
    if (!gvm && (r.stage | 0) === 2) navStage2Frame(r.room | 0, f);
    if (!gvm && (r.stage | 0) === 3 && (r.room | 0) === 13) navStage3Frame(f);
    if (!gvm && (r.stage | 0) === 9) navStage9Frame(r, f);
    if (!gvm && (r.stage | 0) === 15 && (r.room | 0) === 2) navStage15Room2(r);
    if (!gvm && (r.stage | 0) === 3 && (r.room | 0) === 16) navStage3Room16(r, f);
    if (!gvm && (r.stage | 0) === 0) navStage0Frame(r, f);
    if (!gvm && (r.stage | 0) === 7 && (r.room | 0) === 1) navStage7Room1(f);
    if (!gvm && (r.stage | 0) === 12 && (r.room | 0) === 8) navStage12Room8();
    if (!gvm && (r.stage | 0) === 12 && (r.room | 0) === 2) navBed12(f);
    if (!gvm) navBgm(r, f, false);
    if (!gvm && (r.stage | 0) === 4 && (r.room | 0) === 5) navStage4Room5(f);
    if (!gvm && (r.stage | 0) === 15 && (r.room | 0) === 1) { navCycle(nav15.a, STG15_TA, 0x280, 0x88); navCycle(nav15.b, STG15_TB, 0x280, 0x8C); }
    if (!gvm && (r.stage | 0) === 17) navStage17Frame(r.room | 0, f);
    if (!gvm && (r.stage | 0) === 11) navStage11Frame(r, f);
    if (!gvm && (r.stage | 0) === 8 && (r.room | 0) === 3) navStage8Room3(f);
    if (!gvm) navStageStarts(r, f);
    if (!gvm) navWinForce(r, f);
    switch ((r.stage | 0) + '/' + (r.room | 0)) {
      case '2/6': if (f(0x6A) && f(0x68)) w = {a: 9, b: 9}; break;
      case '2/7': if (f(0xA6)) w = {a: 23, b: 50}; break;
      case '2/10': if (f(0x71)) w = {a: 8, b: 8}; break;
      case '2/13': if (f(0x6E)) w = {a: 8, b: 8}; break;
      case '3/11': {
        const trig = !f(0x85) && typeof zg !== 'undefined' && ((zg.b6390 & 3) || (typeof zAiming === 'function' && zAiming()));
        if (trig) w = {c: 8};
        if (!gvm) navStage3Room11(trig);
        break;
      }
      case '12/2': w = f(0x96) ? {a: 27, b: 27} : {a: 24, b: 24}; navWin12Tex(r); break;
      case '12/5': navWin12Tex(r); break;
      case '12/8':      // 800F0C34 case 8: 800F25C6 1..8, 800934E8(0x2E0, 0xF7, n) every frame (the rows read zero in this build)
        if (!gvm) { nav.s12c6 = (nav.s12c6 | 0) + 1; if (nav.s12c6 > 8) nav.s12c6 = 1; vopClut(0x2E0, 0xF7, nav.s12c6); }
        break;
      case '12/10': navWin12Tex(r); navDoor12(); break;
      case '2/9': {
        const p = typeof evPlayer !== 'undefined' && evPlayer, gvm = typeof GVM !== 'undefined' && GVM.on;
        if (!gvm && p && !f(0x6C) && typeof evCond === 'function' && evCond(3, 0x40) && p.z >= -2976 && p.x >= 5024) {
          if (typeof catPlayOnce === 'function') catPlayOnce('STG2_36D_3');
          nav.task29 = {t0: GCLK.ticks, rm: r};
          navRecount(2, 9, {c: 9}); navFlagSet(0x6C);   // the count first: with 0x6C set navCounts already says C 9
        }
        if (!gvm) navPick29(r);   // after 800F10F8, as in case 9
        break;
      }
    }
    if (w) navRecount(r.stage | 0, r.room | 0, w);
  }
  navTask29();
  navPick29Tick();
  navTask167(); navTask169(); navTask171(); navRise24Tick(); navTask316(); navRobjAtTick();
  navRobjOt();
}
// Task 800F2F44's first step, 800F11C8 (STG2), started by 800F10F8 on the trigger frame (t = 0). Its counter starts
// at 0 and goes up one a frame: at 10, 14 and 21 it plays bank 6 sound 3 (80080EEC(6, 3), the grates landing) and
// 800738B0(0xFF, 0xFF, 0x16, 9) = pad vibration (80013DBC, both motors; rumble.js, on the game tick: the sound cue
// ahead is for audio latency). Step 2 (one frame) plays the sound alone at those counts. It waits for room handle 2
// (800A94DC +0x14) to reach key 26 (800F2F50), which the GsSEQ gives it at t = 22 (sequence 2: 5 frames on key 21,
// then the bake's key 26 at frame 17), so on t = 23 it sets the first actor's +0x29 = 1 (spawn id 0x32, parked by
// the load switch: navLoadActor), and on t = 24 80080BC0(actor, 0x13, +0x85E) (sub-state 0x13 = 800FD32C, rec0d.js
// Body[19], the scripted drop; the clip argument is the current clip, so no clip request) and +0x316 = 1. Count 26
// is never reached in this step. VM (tools/vm/r29disk.js TASK=1): sounds f12 / f16 / f23, +0x29 f25, +0x316 f26,
// clip 12 f27, the drop f33-f48, on the floor f49 (trigger at f2). OPEN: the later steps (800F1548 / 800F1720 /
// 800F184C ...) are not read for this event; the VM's bank 6 sound 4 at f54 is not attributed yet.
function navTask29() {
  const T = nav.task29; if (!T) return;
  if (typeof evData === 'undefined' || !evData || !navRooms(evData).includes(T.rm)) { nav.task29 = null; return; }
  const t = GCLK.ticks - T.t0;
  if ([10, 14, 21].some(n => t === (typeof sndCueN === 'function' ? sndCueN(n) : n)) && typeof sndSe === 'function') sndSe(6, 3, 0x7f, 0x7f);
  if ([10, 14, 21].includes(t) && typeof padRumble === 'function') padRumble(0xff, 0xff, 0x16, 9);
  const v = typeof evActors !== 'undefined' && evActors.find(a => a.e && a.e.id === 0x32 && a.rm === T.rm);
  if (t === 23 && v) {
    v.awake = true; v.o.visible = true; v.mesh.material.transparent = false; v.mesh.material.opacity = 1;
  }
  if (t === 24 && v && v.r0d) { v.r0d.PendingSubState = 0x13; v.r0d.Flag862 = 0; v.r0d.Mode = 1; }
  if (t > 24 + 30) nav.task29 = null;   // past the last sound cue
}
// STG2 800F0520 case 9 (every frame in 2/9), after 800F10F8: 800F306C == 0 and item bit 0x40 (the Activation Disk) set
// -> 800F306C = 1 and room-script entry 0 starts (8008DB3C(0, 0)). The room-load switch (800EFAB0 case 9) sets 800F306C
// to the bit, so the entry runs on the frame the disk is taken in the room and never on an arrival with it. The disk
// lies at x -3216, outside the trap's lines (x >= 5024): the two are separate events. Here the latch is per room load
// (a flags-box change reloads the room); the take is the item bubble's double click (navTake).
// Entry 0 (base 801F4124 + 0x10): 02 | 01 | 0E [4, 0x79, 0] | 0B [16] | 5C [0xFF, 0, 0x10, 0] | 06 [2, 4] | 0B [16] | 20 | 03
//   02 (80086AB0) event mode: 800B87D0 = 1, player control 8006357C = 0 (the walk stops; zone triggers stop)
//   01 (80086954) arm the black fade 800B7F7C (+8 a frame while <= 0xFF - 8, so it stops at 248); wait for 0xF0
//   0E (800881D4) bank 4 flag 0x79 set = the disk's pickup zone (type 1, id 64) gate flag 121: 8008E1AC keeps the zone
//      open while it is clear, so this closes the pickup (events.js evGateOpen)
//   5C (8008C554) pad vibration: s16 +2 >= 0 -> 80013DBC(0, 0, u16 +6, +2), s16 +4 >= 0 -> 80013DBC(0, 1, u16 +8, +4):
//      motor 0 at 0xFF for 0x10 VBlanks, motor 1 set to 0 (off). It returns 2, and the thread runner 8008D7E8 runs the
//      next op on the same frame while an op returns 2 (0 = yield, op done; 1 = yield, op again), so the pad starts on
//      op 06's frame (rumble.js padMotor, on the game tick)
//   06 (80086CB0) subcode 2: 80080EEC(6, 4) = bank 6 sound 4 at 0x7F / 0x7F
//   20 (80088E60) disarm: the level falls 8 a frame to 0, then 800B7F80 = 0
// VM (tools/vm/r29disk.js TH=1, entry started on f2, so t = f - 2): 87D0 = 1 and 357C = 0 from t 1; level 8 at t 3 up
// to 248 at t 33; flag 0x79 at t 33; sound t 52; level 240 at t 70 down to 0 at t 100; the thread ends t 101, control
// back at t 102.
function navPick29(r) {
  const has = typeof evCond === 'function' && evCond(3, 0x40);
  if (!nav.latch29 || nav.latch29.rm !== r) nav.latch29 = {rm: r, on: has};   // the room-load switch
  if (nav.latch29.on || !has) return;
  nav.latch29.on = true; nav.pick29 = {t0: GCLK.ticks, rm: r};
}
function navPick29Tick() {
  const T = nav.pick29; if (!T) return;
  const fade = $('fade'), set = L => { if (fade) { fade.style.transition = 'none'; fade.style.opacity = L / 255; } };
  if (typeof evData === 'undefined' || !evData || !navRooms(evData).includes(T.rm)) { set(0); nav.pick29 = null; return; }
  const t = GCLK.ticks - T.t0;
  set(t < 3 ? 0 : t <= 33 ? 8 * (t - 2) : t < 70 ? 248 : t <= 100 ? 248 - 8 * (t - 69) : 0);
  if (t === 33) navFlagSet(0x79);
  if (t === (typeof sndCueN === 'function' ? sndCueN(52) : 52) && typeof sndSe === 'function') sndSe(6, 4, 0x7f, 0x7f);
  if (t === 52 && typeof padMotor === 'function') { padMotor(0, 0xff, 0x10); padMotor(1, 0, 0); }
  if (t > 101) nav.pick29 = null;
}
// a running stage event holds the player (8006357C = 0): events.js's walk reads it
function navHold() { return !!nav.pick29 && GCLK.ticks - nav.pick29.t0 >= 1; }
// Viewer mode: double-clicking an item's bubble takes it, as the game's pickup does: its bank 3 bit (0x80063730 by the
// spawn item id, "3:<id>" in the flags box) is set without a room reload and the item is no longer drawn. The stage
// switches that wait for such a bit (2/9 navPick29; also STG0/1 0x4E, STG3 0x0D, STG9 0x2E, ... not ported) see it on
// the next frame. OPEN: whether the item spawner skips a taken item on the next load is not read (the viewer spawns it).
function navTake(rm, id) {
  const el = $('evFlags');
  if (!el || (typeof evCond === 'function' && evCond(3, id))) return;
  el.value = (el.value.trim() ? el.value.trim() + ' ' : '') + '3:' + id;
  for (const a of evActors) if (a.rm === rm && a.e && a.e.item && a.e.item.id === id) { a.e.hidden = true; a.o.visible = false; }
}
// STG12's shootable windows (rooms 2, 5, 10). The load switch 800EF9B4 copies each room's window records into
// 800F23F4 (stride 0x5C, the body-part record layout: corner A s16 x/y/z +0, corner B +8, +0x24.. offset 0, +0x30 a
// world coord) and, for every window whose flag is already set, moves its broken-glass VRAM rect (80035E74(rect, dst)
// + 80035B08(0)) and writes its sight row's +0x10. The per-frame switch 800F0C34, on a frame the shot gate 800F0B28
// passes, tests every window whose flag is clear with 800F0854 and on a hit: plays two bank 6 sounds, moves the rect,
// sets the flag (8008FD9C on 0x80063750), spawns effect 0xE (8009980C(rec, 0, 0, 0, 0xE)) and writes the height.
// Measured (tools/vm/r12win.js, every window flag clear / set): the records below; list B rows 0..4 of 12/2 go -3008
// -> -1271, rows 0..1 of 12/10 -3008 -> -1117, and 12/5 writes only window 3's row 9 (-3008 -> 0; windows 0..2 write
// nothing). rect = the VRAM source {x, y, w, h}, dst = where it goes (16-bit VRAM units).
const STG_WIN = {
  '12/2': {snd: [2, 3], h: -1271, w: [
    {flag: 0x19, a: [-500, -2800, 3200], b: [-500, -1200, 4500], row: 0, dst: [640, 0]},
    {flag: 0x1A, a: [-500, -2800, 1600], b: [-500, -1200, 3000], row: 1, dst: [656, 0]},
    {flag: 0x1B, a: [-1200, -2800, 700], b: [-500, -1200, 1500], row: 2, dst: [640, 64]},
    {flag: 0x1C, a: [-4000, -2800, -1000], b: [-3000, -1200, -1000], row: 4, dst: [656, 64]},
    {flag: 0x1D, a: [-5300, -2800, -1000], b: [-4200, -1200, -1000], row: 3, dst: [640, 128]}].map(w => Object.assign(w, {rect: [0x300, 0x68, 0xF, 0x3F]}))},
  '12/5': {snd: [1, 2], los: true, w: [
    {flag: 0x1E, a: [3000, -3000, 0], b: [6000, -2100, 0], row: 9, dst: [864, 64], rect: [0x370, 0x40, 0x10, 0x40]},
    {flag: 0x1F, a: [17000, -2000, -12000], b: [18300, -1000, -12000], row: 11, dst: [872, 128], rect: [0x354, 0x80, 0x14, 0x50]},
    {flag: 0x20, a: [15000, -2000, -12000], b: [17000, -1000, -12000], row: 10, dst: [832, 128], rect: [0x354, 0x80, 0x14, 0x50]},
    {flag: 0x94, a: [3000, -2100, 0], b: [6000, -250, 0], row: 9, dst: [832, 0], rect: [0x370, 0x40, 0x10, 0x40], h: 0}]},
  '12/10': {snd: [2, 3], h: -1117, w: [
    {flag: 0x21, a: [-1500, -3000, 2500], b: [-1500, -1000, 4800], row: 0, dst: [658, 0]},
    {flag: 0x22, a: [-1500, -3000, -4500], b: [-1500, -1000, -2600], row: 1, dst: [640, 0]}].map(w => Object.assign(w, {rect: [0x2A4, 0, 0x11, 0x7F]}))},
  // STG0 room 2 (load 800EF958 room 2; per frame 800F09A4; hit test 800F05B8 = STG12's 800F0854 with the LOS every
  // time; the gate inlined = 800F0B28). Records 800F1E10 (copied to 800F1EE0, stride 0x5C), destinations 800F1E50,
  // rows 800F1E60 = 12, 10, 8, 6 (VM dump, vramlog.js 0/2 @800f1e10:88). A hit (800F0868): sounds 6/2 + 6/3, effect
  // 0xE, the row's +0x10 = 0xFFFFFC18. VM 0/2 with flags 7..10: the four moves at load.
  '0/2': {snd: [2, 3], h: -1000, los: true, vop: true, w: [
    {flag: 7, a: [-3800, -2300, -9100], b: [-3800, -1100, -7776], row: 12, dst: [0x340, 0]},
    {flag: 8, a: [-3800, -2300, -4664], b: [-3800, -1100, -3628], row: 10, dst: [0x360, 0x80]},
    {flag: 9, a: [-3800, -2300, -100], b: [-3800, -1100, 1000], row: 8, dst: [0x3A0, 0x80]},
    {flag: 10, a: [-3800, -2300, 4320], b: [-3800, -1100, 5620], row: 6, dst: [0x3A0, 0]}].map(w => Object.assign(w, {rect: [0x3E0, 0x80, 0x1F, 0x7F]}))},
  // STG8 room 0 (load 800EF9EC room 0; per frame 800F0844 case 0; hit test 800F0358 = STG12's 800F0854 with the LOS
  // every time; the gate = 800F0B28 with reload 800F20AC & 4). Records 800F1B34 (copied to 800F1C5C), destinations
  // 800F1BF4, rows 800F1C24 = 28..23 (VM dump, vramlog.js 8/0 @800f1b34:252). Twelve panes: 0..5 the upper row (rect
  // 0x360, 0xE0, 15 x 32), 6..11 the lower (0x370, 0, 15 x 96); pane k and k + 6 share row k, and a hit (800F061C:
  // sounds 6/1 + 6/2, effect 0xE) writes the row's height 0 only when both are broken (need = the partner's flag).
  '8/0': {snd: [1, 2], h: 0, los: true, vop: true, w: [
    {flag: 0xB, need: 0x11, a: [-4000, -2800, -4000], b: [-4000, -2400, -2600], row: 28, dst: [802, 168], rect: [0x360, 0xE0, 0xF, 0x20]},
    {flag: 0xC, need: 0x12, a: [-4000, -2800, -2400], b: [-4000, -2400, -1000], row: 27, dst: [880, 224], rect: [0x360, 0xE0, 0xF, 0x20]},
    {flag: 0xD, need: 0x13, a: [-4000, -2800, -900], b: [-4000, -2400, 1000], row: 26, dst: [848, 192], rect: [0x360, 0xE0, 0xF, 0x20]},
    {flag: 0xE, need: 0x14, a: [-4000, -2800, 400], b: [-4000, -2400, 2000], row: 25, dst: [864, 192], rect: [0x360, 0xE0, 0xF, 0x20]},
    {flag: 0xF, need: 0x15, a: [-4000, -2800, 2100], b: [-4000, -2400, 3400], row: 24, dst: [848, 224], rect: [0x360, 0xE0, 0xF, 0x20]},
    {flag: 0x10, need: 0x16, a: [-4000, -2800, 3600], b: [-4000, -2400, 5000], row: 23, dst: [880, 192], rect: [0x360, 0xE0, 0xF, 0x20]},
    {flag: 0x11, need: 0xB, a: [-4000, -2200, -4000], b: [-4000, 0, -2600], row: 28, dst: [880, 96], rect: [0x370, 0, 0xF, 0x60]},
    {flag: 0x12, need: 0xC, a: [-4000, -2200, -2400], b: [-4000, 0, -1000], row: 27, dst: [864, 96], rect: [0x370, 0, 0xF, 0x60]},
    {flag: 0x13, need: 0xD, a: [-4000, -2200, -900], b: [-4000, 0, 1000], row: 26, dst: [832, 0], rect: [0x370, 0, 0xF, 0x60]},
    {flag: 0x14, need: 0xE, a: [-4000, -2200, 400], b: [-4000, 0, 2000], row: 25, dst: [848, 0], rect: [0x370, 0, 0xF, 0x60]},
    {flag: 0x15, need: 0xF, a: [-4000, -2200, 2100], b: [-4000, 0, 3400], row: 24, dst: [848, 96], rect: [0x370, 0, 0xF, 0x60]},
    {flag: 0x16, need: 0x10, a: [-4000, -2200, 3600], b: [-4000, 0, 5000], row: 23, dst: [864, 0], rect: [0x370, 0, 0xF, 0x60]}]},
  // STG13 (load 800EF97C cases 0 / 3, per frame 800F0818; hit test 800F0438 = STG12's 800F0854, the LOS only in room
  // 5, the gate 800F070C). Room 0: records 800F16A8 (copied to 800F17AC), destinations 800F16D8, rows 800F16E4; a hit:
  // sounds 6/4 + 6/5, effect 0xE, height 0xFFFFFC18. With actor 0's +0x850 = 0xC0, flag 0x33 clear, script flag 199 set
  // and actor 0 alive, it sets 0x33 and breaks windows 1 and 2 at once (effect 0x11) - an actor test, OPEN. Room 3:
  // records 800F16EC, destinations 800F175C, rows 800F1778; sounds 6/2 + 6/3, no height. VM 13/0 @800f16a8:224, and
  // 13/0 / 13/3 with the flags set: the moves at load.
  '13/0': {snd: [4, 5], h: -1000, vop: true, w: [
    {flag: 0x30, a: [1984, -1440, -5120], b: [2912, -992, -5120], row: 21, dst: [704, 136], rect: [0x380, 0x88, 0x1D, 0x3F]},
    {flag: 0x31, a: [6112, -2848, -10944], b: [7296, -1088, -10944], row: 22, dst: [798, 136], rect: [0x3A0, 0x98, 0xF, 0x67]},
    {flag: 0x32, a: [12640, -2848, -10944], b: [13824, -1088, -10944], row: 24, dst: [814, 136], rect: [0x3A0, 0x98, 0xF, 0x67]}]},
  '13/3': {snd: [2, 3], vop: true, w: [
    {flag: 0x58, a: [0, -2016, 6048], b: [0, -1472, 5184], row: 5, dst: [754, 32], rect: [0x2E8, 0x80, 0xC, 0x20]},
    {flag: 0x59, a: [0, -2016, 8928], b: [0, -1472, 7904], row: 3, dst: [732, 128], rect: [0x2E8, 0x80, 0xC, 0x20]},
    {flag: 0x5A, a: [0, -2016, 11585], b: [0, -1472, 10720], row: 1, dst: [754, 0], rect: [0x2E8, 0x80, 0xC, 0x20]},
    {flag: 0x5B, a: [0, -1472, 6048], b: [0, -896, 5184], row: 5, dst: [754, 96], rect: [0x2F2, 0x40, 0xC, 0x20]},
    {flag: 0x5C, a: [0, -1472, 8928], b: [0, -896, 7904], row: 3, dst: [732, 160], rect: [0x2F2, 0x40, 0xC, 0x20]},
    {flag: 0x5D, a: [0, -1472, 11584], b: [0, -896, 10720], row: 1, dst: [756, 128], rect: [0x2F2, 0x40, 0xC, 0x20]}]},
  // STG15 (load 800EF94C rooms 1 / 2, per frame 800F081C; hit test 800F04B4 = STG12's 800F0854, the LOS only in room
  // 5). The same four windows seen from both sides: flags 0x2C..0x2F. Room 1: records 800F16D4, destinations 800F1714,
  // rows 800F1724, height 0xFFFFF684; room 2: records 800F172C (flags in the reverse order), destinations 800F176C,
  // rows 800F177C, height 0xFFFFFC18. A hit: sounds 6/3 + 6/4, effect 0xE. VM 15/1 @800f16d4:212, 15/1 and 15/2 with
  // the flags set: the moves at load.
  '15/1': {snd: [3, 4], h: -2428, vop: true, w: [
    {flag: 0x2C, a: [-6528, -4416, 6944], b: [-6528, -2400, 5824], row: 26, dst: [816, 128]},
    {flag: 0x2D, a: [-6528, -4416, 5760], b: [-6528, -2400, 4608], row: 27, dst: [752, 0]},
    {flag: 0x2E, a: [-6528, -4416, 4576], b: [-6528, -2400, 3424], row: 28, dst: [752, 128]},
    {flag: 0x2F, a: [-6528, -4416, 3360], b: [-6528, -2400, 2208], row: 29, dst: [736, 0]}].map(w => Object.assign(w, {rect: [0x3A0, 0, 0x10, 0x7F]}))},
  '15/2': {snd: [3, 4], h: -1000, vop: true, w: [
    {flag: 0x2F, a: [3744, -3392, -736], b: [3744, -960, 320], row: 21, dst: [912, 0]},
    {flag: 0x2E, a: [3744, -3392, 448], b: [3744, -960, 1504], row: 22, dst: [928, 0]},
    {flag: 0x2D, a: [3744, -3392, 1664], b: [3744, -960, 2720], row: 23, dst: [944, 0]},
    {flag: 0x2C, a: [3744, -3392, 2880], b: [3744, -960, 3936], row: 24, dst: [944, 128]}].map(w => Object.assign(w, {rect: [0x3A0, 0x80, 0x10, 0x7F]}))},
  // STG16 room 8 (load 800EF9BC case 8, per frame 800F0874; hit test 800F05A0 = STG12's 800F0854, the LOS only in room
  // 5). Records 800F181C, destinations 800F183C, rows 800F1844 (VM 16/8 @800f181c:48). A hit: sounds 6/2 + 6/3,
  // effect 0xE, height 0xFFFFFC18. Flag 100 opens the gate and breaks window 1 (force; effect 0x11); window 0 still needs
  // a shot with the gate shut.
  '16/8': {snd: [2, 3], h: -1000, vop: true, w: [
    {flag: 0x49, a: [-4000, -3100, 3040], b: [-1000, -1216, 3040], row: 3, dst: [0x300, 0x70]},
    {flag: 0x4A, force: 100, a: [1000, -3100, 3040], b: [4000, -1216, 3040], row: 1, dst: [0x380, 0]}].map(w => Object.assign(w, {rect: [0x380, 0x70, 0x2A, 0x70]}))},
  // STG9 room 2 (800F0540 case 2; the hit test 800F028C and its cone / LOS 800F0084 / 800EFE8C are STG12's 800F0854 /
  // 800F064C / 800F0454 instruction for instruction, the LOS on every frame; the gate inlined, same as 800F0B28).
  // Records 800F0E78 (VM dump), rows 800F0EA0 = 9, 7, destinations 800F0E98 = (0x3C0, 0), (0x3E0, 0x80); a hit: sound
  // 6/4, effect 0xE, the row's +0x10 = 0xFFFFFB09. vop: the texture goes through vramops (clut.json), not win12.json.
  // Flag 0x3D forces the gate open and breaks every whole window at once (force): sounds 6/2 + 6/1 (fsnd), effect 0x11
  // (OPEN) and 800738B0(0xFF, 0xFF, 0x16, 9) (frum, rumble.js).
  '9/2': {snd: [4], fsnd: [2, 1], frum: true, h: -1271, los: true, vop: true, w: [
    {flag: 0x17, force: 0x3D, a: [6100, -2500, 3800], b: [6100, -1300, 5200], row: 9, dst: [0x3C0, 0]},
    {flag: 0x18, force: 0x3D, a: [6100, -2500, -2200], b: [6100, -1300, -800], row: 7, dst: [0x3E0, 0x80]}].map(w => Object.assign(w, {rect: [0x3C0, 0x80, 0x1F, 0x7F]}))},
  // STG11 (load 800EF994 cases 2, 3, 6; per frame 800F0FF0; hit test 800F0C20 = STG12's 800F0854 with the LOS every
  // time, gate 800F0EE4 = 800F0B28). Records 800F22DC / 800F2310 / 800F23C0, rows 800F230C / 800F23B0 / 800F2408,
  // destinations 800F22FC / 800F2390 / 800F23F0 + 800F23FC (VM dump, tools/vm/vramlog.js 11/2 @800f22dc:310).
  // Room 2: hit -> sounds 6/4 + 6/5, effect 0xE, height 0xFFFFFC18; flag 0x65 (0x66) forces window 0 (1) and opens
  // the gate: the same sounds, 800738B0(0xFF, 0xFF, 0x16, 9) (frum) and effect 0x11 (OPEN). With the gate forced open the other
  // window's hit test runs on that frame without a shot (OPEN: the viewer tests only on a shot). VM 11/2 0x4E 0x4F: the
  // two moves before arrival. Room 3: sounds 6/2 + 6/3, height -1000. Room 6: sounds 6/1 + 6/2, no height, two moves
  // per window (the pane and its CLUT row).
  '11/2': {snd: [4, 5], fsnd: [4, 5], frum: true, h: -1000, los: true, vop: true, w: [
    {flag: 0x4E, force: 0x65, a: [10140, -2528, 0], b: [8130, -1024, 0], row: 2, dst: [800, 128]},
    {flag: 0x4F, force: 0x66, a: [2, -2624, 11456], b: [2, -1024, 13472], row: 23, dst: [800, 192]}].map(w => Object.assign(w, {rect: [0x36C, 0x80, 0x10, 0x40]}))},
  '11/3': {snd: [2, 3], h: -1000, los: true, vop: true, w: [
    {flag: 0x50, a: [-13500, -2600, 20000], b: [-11800, -1000, 20000], row: 25, dst: [928, 128]},
    {flag: 0x51, a: [-11800, -2600, 20000], b: [-10250, -1000, 20000], row: 23, dst: [944, 128]},
    {flag: 0x52, a: [-10250, -2600, 20000], b: [-8620, -1000, 20000], row: 21, dst: [912, 192]},
    {flag: 0x53, a: [-8620, -2600, 20000], b: [-7000, -1000, 20000], row: 19, dst: [896, 192]},
    {flag: 0x54, a: [-7000, -2600, 20000], b: [-5300, -1000, 20000], row: 17, dst: [928, 192]},
    {flag: 0x55, a: [-5300, -2600, 20000], b: [-3750, -1000, 20000], row: 15, dst: [896, 128]},
    {flag: 0x56, a: [-3750, -2600, 20000], b: [-2120, -1000, 20000], row: 13, dst: [944, 192]},
    {flag: 0x57, a: [-2120, -2600, 20000], b: [-500, -1000, 20000], row: 11, dst: [912, 128]}].map(w => Object.assign(w, {rect: [0x280, 0x40, 0x10, 0x40]}))},
  '11/6': {snd: [1, 2], los: true, vop: true, w: [
    {flag: 0x4B, a: [5000, -3000, -3750], b: [5000, 0, -4800], row: 23, moves: [[0x2F0, 0x80, 0x10, 0x80, 704, 128], [0x1D0, 0x1E0, 0x10, 1, 448, 480]]},
    {flag: 0x4C, a: [5000, -3000, 1300], b: [5000, 0, -3750], row: 25, moves: [[0x2F0, 0x80, 0x10, 0x80, 720, 128], [0x1D0, 0x1E0, 0x10, 1, 448, 481]]},
    {flag: 0x4D, a: [10000, -3000, 1540], b: [5250, 0, 1540], row: 28, moves: [[0x2F0, 0x80, 0x10, 0x80, 736, 128], [0x1D0, 0x1E0, 0x10, 1, 448, 482]]}]},
};
const winMoves = w => w.moves || [[...w.rect, ...w.dst]];
// The load switches' half for the vramops windows: every window whose flag is set gets its moves.
function navWinLoad(r, f) {
  const T = STG_WIN[(r.stage | 0) + '/' + (r.room | 0)];
  if (T && T.vop) for (const w of T.w) if (f(w.flag)) for (const m of winMoves(w)) vopRect(...m);
}
// The per-frame switches' forced breaks (viewer mode): a whole window whose force flag is set breaks.
function navWinForce(r, f) {
  const T = STG_WIN[(r.stage | 0) + '/' + (r.room | 0)];
  if (!T || !T.vop) return;
  let hit = false;
  for (const w of T.w) if (w.force !== undefined && f(w.force) && !f(w.flag)) {
    for (const m of winMoves(w)) vopRect(...m);
    navFlagSet(w.flag); hit = true;
    if (typeof sndSe === 'function') for (const s of T.fsnd || T.snd) sndSe(6, s, 0x7f, 0x7f);
    if (T.frum && typeof padRumble === 'function') padRumble(0xff, 0xff, 0x16, 9);
  }
  if (hit) navSetRoom(evData, true);
}
const STG12_WIN = STG_WIN;
// The load switch's half: a set window flag -> its row's height (base = the room's first row in nav.sightH).
// The flag is the record of the write, so the build reads it back; navWin12Shot rebuilds after setting one.
function navWin12Heights(r, base) {
  const T = STG12_WIN[(r.stage | 0) + '/' + (r.room | 0)], f = n => typeof evFlag === 'function' && evFlag(n);
  if (!T) return;
  for (const w of T.w) {
    const h = w.h !== undefined ? w.h : T.h;
    if (h !== undefined && f(w.flag) && (w.need === undefined || f(w.need)) && base + w.row < nav.sightH.length) nav.sightH[base + w.row] = h;
  }
}
const n12side = (a, b, x, z) => (Math.imul(b[1] - a[1], x - a[0]) - Math.imul(b[0] - a[0], z - a[1])) | 0;   // 8007C740 on (x, z)
// 8007C984: segment p1-p2 against p3-p4 (x, z) - a strict crossing, or a strict one on one line with an end of the
// other on it (the decompiled condition's eight cases)
function n12cross(p1, p2, p3, p4) {
  const d3 = n12side(p1, p2, p4[0], p4[1]), d6 = n12side(p1, p2, p3[0], p3[1]);
  const d2 = n12side(p3, p4, p1[0], p1[1]), d1 = n12side(p3, p4, p2[0], p2[1]);
  const opp = (a, b) => (a > 0 && b < 0) || (a < 0 && b > 0), z0 = (a, b) => a === 0 || b === 0;
  return (opp(d6, d3) && (opp(d2, d1) || z0(d2, d1))) || (z0(d6, d3) && opp(d2, d1));
}
// 800F064C, the view cone: two rays from the player, 8006FE90((0, yaw +- 0x155, 0), -100) x 100 (RotMatrix . (0, 0,
// -100) = (-100 sin, -100 cos), rounded, then x 100: 10000 long, 30 degrees either side). The window's base segment
// (x, z of corners A and B) must cross a ray, or an end must lie between them (side < 0 of the + ray, > 0 of the -).
function n12cone(P, yaw, w) {
  const ray = d => { const t = ((yaw + d) & 0xfff) * Math.PI / 2048; return [P[0] + Math.round(Math.sin(t) * -100) * 100, P[1] + Math.round(Math.cos(t) * -100) * 100]; };
  const R1 = ray(0x155), R2 = ray(-0x155), A = [w.a[0], w.a[2]], B = [w.b[0], w.b[2]];
  if (n12cross(P, R1, A, B) || n12cross(P, R2, A, B)) return true;
  for (const e of [A, B]) if (n12side(P, R1, e[0], e[1]) < 0 && n12side(P, R2, e[0], e[1]) > 0) return true;
  return false;
}
// 800F0454, room 5 only: the player -> window midpoint must not cross a list B row. Per row, the signs come from
// x / |x| (div, no break check): the R3000 gives -1 for 0 / 0, so a zero side counts as negative - the window's own
// row (the midpoint on it) never blocks. Blocked when s1 * s2 < 0, s3 * s4 < 0 and s1 < 1.
function n12los(P, w) {
  const M = [(w.a[0] + w.b[0]) >> 1, (w.a[2] + w.b[2]) >> 1], sg = v => v > 0 ? 1 : -1;
  for (const s of nav.sight) {
    const A = [s[0], s[1]], B = [s[2], s[3]];
    const s1 = n12side(A, B, P[0], P[1]), s2 = n12side(A, B, M[0], M[1]), s3 = n12side(P, M, A[0], A[1]), s4 = n12side(P, M, B[0], B[1]);
    if (sg(s1) * sg(s2) < 0 && sg(s3) * sg(s4) < 0 && s1 < 1) return false;
  }
  return true;
}
// 800F0854's last part: the record box cut in thirds per axis (((B - A) + 2) / 3, the far corner pulled in by two
// steps; a zero step ends that axis' loop, except Y, which always runs three), each sub-box projected by 80071018
// (its 8 corners -> screen rect +0x54..+0x5A, centred) and tested by 800713DC: the crosshair square of half-size r
// (800A4338[weapon]: weapon 4 = 32, 5 and 6 = 2, else 1) must overlap the rect. Not the game's: the projection is
// the viewer camera's (game pixels = NDC y x 120, x scaled by the aspect), the crosshair is the screen centre, and
// a sub-box with a corner behind the camera is skipped (the GTE would project it anyway).
const N12_RADIUS = {4: 32, 5: 2, 6: 2};
function n12boxHit(x0, y0, z0, x1, y1, z1, r) {
  const v = new THREE.Vector3();
  let lx = Infinity, ly = Infinity, hx = -Infinity, hy = -Infinity;
  for (let i = 0; i < 8; i++) {
    v.set(i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0);
    root.localToWorld(v);
    if (v.clone().applyMatrix4(camera.matrixWorldInverse).z >= -camera.near) return false;
    v.project(camera);
    const sx = v.x * 120 * camera.aspect, sy = -v.y * 120;
    lx = Math.min(lx, sx); hx = Math.max(hx, sx); ly = Math.min(ly, sy); hy = Math.max(hy, sy);
  }
  return lx <= r && hx >= -r && ly <= r && hy >= -r;
}
function n12grid(w, weapon) {
  const r = N12_RADIUS[weapon] || 1, q = (lo, hi) => Math.trunc((hi - lo + 2) / 3);
  const dx = q(w.a[0], w.b[0]), dy = q(w.a[1], w.b[1]), dz = q(w.a[2], w.b[2]);
  let x0 = w.a[0], x1 = w.b[0] - 2 * dx;
  for (let i = 0; i < 3; i++) {
    let y0 = w.a[1], y1 = w.b[1] - 2 * dy;
    for (let j = 0; j < 3; j++) {
      let z0 = w.a[2], z1 = w.b[2] - 2 * dz;
      for (let k = 0; k < 3; k++) {
        if (n12boxHit(x0, y0, z0, x1, y1, z1, r)) return true;
        if (!dz) break;
        z0 = z1; z1 += dz;
      }
      y0 = y1; y1 += dy;
    }
    if (!dx) return false;
    x0 = x1; x1 += dx;
  }
  return false;
}
// The broken-glass texture in viewer mode. The move is a MoveImage of 4bpp index words, so the window's texels take
// the broken pane's indices under each of its own tiles' CLUTs. models/win12.json (tools/vm/r12vram.js: the VM's VRAM
// with the flags clear and set; all 11 destination rects hold the source words after the move) has the source words
// and the CLUT rows; every atlas tile on a destination page gets the rect redrawn the way gamevm.js gvmVram samples
// the live VRAM (c555, STP -> alpha 128, word 0 transparent). Applied once per window per loaded texture, whenever
// the window's flag is set: at the load (800EF9B4) or on the shot (800F0C34).
let win12Data = null;
function navWin12Tex(r) {
  const key = (r.stage | 0) + '/' + (r.room | 0), T = STG12_WIN[key], c = typeof cur !== 'undefined' && cur;
  if (!T || T.vop || !c || !c.d || !c.d.atlas || !c.tex || !c.tex.image || (typeof GVM !== 'undefined' && GVM.on)) return;   // game mode: gvmVram
  if (!win12Data) { win12Data = 'loading'; fetch('models/win12.json').then(x => x.json()).then(j => { win12Data = j; }).catch(() => { win12Data = 'none'; }); return; }
  const D = typeof win12Data === 'object' && win12Data[key];
  if (!D || c.d.id !== D.model) return;
  const T0 = c.srcTex || c.tex;   // the mod's packed rooms: write the source layout, it re-packs (roomopt.js)
  const done = T0._win12 || (T0._win12 = new Map());   // window -> the texels it replaced (this Texture has no userData)
  const A = c.d.atlas, px = T0.image.data, cols = A.w / 256;
  const c5 = w => [(w & 31) * 255 / 31 | 0, (w >> 5 & 31) * 255 / 31 | 0, (w >> 10 & 31) * 255 / 31 | 0, w === 0 ? 0 : (w & 0x8000) ? 128 : 255];
  let n = 0;
  D.w.forEach((w, i) => {
    const on = typeof evFlag === 'function' && evFlag(w.flag);
    if (done.has(i) && !on) {   // the flags box cleared it without a model reload: the texels go back (the game reloads VRAM)
      const old = done.get(i); for (let j = 0; j < old.length; j += 5) px.set(old.subarray(j + 1, j + 5), old[j]);
      done.delete(i); n++; return;
    }
    if (done.has(i) || !on) return;
    const save = [];
    const [, , ww, wh] = w.src, [dx, dy] = w.dst, page = (dx >> 6) + (dy >> 8) * 16;
    A.tiles.forEach((t, k) => {
      const cl = D.clut[t.cx + ',' + t.cy];
      if (t.page !== page || t.bpp > 1 || !cl) return;
      const bx = (t.page & 15) * 64, by = (t.page >> 4) * 256, per = t.bpp === 0 ? 4 : 2, bits = 16 / per, mask = (1 << bits) - 1;
      const ox = (k % cols) * 256, oy = Math.floor(k / cols) * 256;
      for (let v = 0; v < wh; v++) for (let u = 0; u < ww; u++) {
        const word = w.words[v * ww + u];
        for (let s = 0; s < per; s++) {
          const tu = (dx + u - bx) * per + s, tv = dy + v - by, q = c5(cl[(word >> (s * bits)) & mask]), o = ((oy + tv) * A.w + ox + tu) * 4;
          save.push(o, px[o], px[o + 1], px[o + 2], px[o + 3]);
          px[o] = q[0]; px[o + 1] = q[1]; px[o + 2] = q[2]; px[o + 3] = q[3];
        }
      }
      n++;
    });
    done.set(i, Float64Array.from(save));
  });
  if (n) T0.needsUpdate = true;
}
// The shot's half (play.js playFire, on the frame 800635D0 is set). The gate 800F0B28 passes a pad-mode shot;
// weapons 7..8 (the grenade path: hits come from the explosion list 800C0690, entry +0x10 = the sight row and +8 = a
// y inside the record's) never hit here, as the viewer keeps no explosion list. The texture: navWin12Tex (next frame).
// The gate's 800AFFC0 & 4 of the previous frame is the reload: 80095C24 sets it when 80095E9C starts one (magazine
// 800A8970[1] == 0, rounds taken from the reserve), 800960EC clears it when the reload model's routine ends. Viewer
// mode keeps no magazine (playFire never reloads), so it never closes here. OPEN: the grenade path. Effect 0xE: fx.js rfxGlass.
function navWin12Shot(weapon) {
  if (typeof evData === 'undefined' || !evData || !evPlayer || (weapon >= 7 && weapon <= 8)) return;
  const f = n => typeof evFlag === 'function' && evFlag(n);
  const fw = new THREE.Vector3().subVectors(controls.target, camera.position);   // world -> game: (x, -y, -z)
  const yaw = Math.round(Math.atan2(-fw.x, fw.z) * 2048 / Math.PI) & 0xfff;   // (-sin, -cos)(yaw) = the game forward
  const P = [evPlayer.x, evPlayer.z];
  camera.updateMatrixWorld(); root.updateMatrixWorld();
  let hit = false;
  for (const rm of navRooms(evData)) {
    const T = STG12_WIN[(rm.stage | 0) + '/' + (rm.room | 0)];
    if (!T) continue;
    T.w.forEach((w, i) => {
      if (f(w.flag) || !n12cone(P, yaw, w)) return;
      if (T.los && !n12los(P, w)) return;
      if (!n12grid(w, weapon)) return;
      if (typeof sndSe === 'function') for (const s of T.snd) sndSe(6, s, 0x7f, 0x7f);
      navFlagSet(w.flag); hit = true;
      if (T.vop) for (const m of winMoves(w)) vopRect(...m);
      nav.win12 = {rm: rm.stage + '/' + rm.room, i, flag: w.flag, t: GCLK.ticks};
      if (typeof rfxGlass === 'function') rfxGlass(w, P[0], P[1]);   // effect 0xE, the glass burst (fx.js)
    });
  }
  if (hit) navSetRoom(evData, true);   // the height writes (navWin12Heights reads the flags)
}
// STG12 room 10's sliding glass door. Room objects are 0x800A8CD0 + i * 0x318 (scale VECTOR +0x170, GsCOORDINATE2
// +0x180, its t +0x198); objects 2 and 3 (0x800A9300 / 0x800A9618) are the room model's coords 2 and 3, two 35-thick
// panels spanning local z 0..1000 and -1000..0. The export's rest pose has them at the origin; the load switch 800EF9B4
// case 10 puts them at t (-1500, 0, -1000) and (-1500, 0, 1000) (VM, 12/10: objects 0 and 1 stay at 0) and zeroes the
// state 800F25C0 / speed 800F25C4. Per frame 800F1374: 800F14FC = the player (0x800A89C8 / 0x800A89D0) or any actor
// with +0x29 != 0 and +0x2A == 1 (+0x198 / +0x1A0; the list 0x800AB820 holds no items: VM 12/10 count 3) inside the quad 0x800F22C0 (80092EA0: four cross products < 1,
// x/z (-100,-1350) (-2850,-1350) (-2850,1650) (-100,1650)). Inside and state 0 -> state 3, sound 6/4, speed 0xFF01;
// outside and state 3 -> state 0, sound 6/4, speed 0xFF. While the speed is not 0: s = s16(scale.z + speed); >= 0x1000
// -> 0x1000 and speed 0; < 0x15 -> 0x14 and speed 0; else speed -= s16(speed) >> 4. Both objects get scale.z = s
// (8006FD84: RotMatrix, then ScaleMatrix: column z) and list B's last two rows their +0xC (z2): t = trunc(s * 0x420 /
// 4096); row n-2 = t - 0x420, row n-1 = 0x420 - t (closed 0, open -/+1051: the panels' sight lines shrink to the jambs).
// Viewer mode runs 800F1374 here; game mode takes both objects' t and scale.z from the VM (gvmworker.js roomObjs).
const STG12_DOOR = {area: [-100, -1350, -2850, -1350, -2850, 1650, -100, 1650], coords: [[2, -1500, -1000], [3, -1500, 1000]]};
function n12quad(x, z, q) {                                       // 80092EA0
  for (let k = 0; k < 4; k++) {
    const x0 = q[k * 2], z0 = q[k * 2 + 1], x1 = q[(k * 2 + 2) & 7], z1 = q[(k * 2 + 3) & 7];
    if ((x1 - x0) * (z - z0) - (x - x0) * (z1 - z0) >= 1) return false;
  }
  return true;
}
function navDoor12Load(r, base, n, keep) {
  if ((r.stage | 0) !== 12 || (r.room | 0) !== 10) return;
  if (!keep || !nav.door12) nav.door12 = {st: 0, v: 0, sc: 0x1000};
  nav.door12.base = base; nav.door12.n = n;
  navDoor12Rows();
  if (typeof cur !== 'undefined' && cur && cur.kind === 'cat' && typeof catShowFrame === 'function') catShowFrame();
}
function navDoor12Rows() {
  const D = nav.door12; if (!D || D.n < 2) return;
  const t = Math.trunc(D.sc * 0x420 / 4096), k = D.base + D.n - 2;
  nav.sight[k] = nav.sight[k].slice(); nav.sight[k][3] = t - 0x420;          // copies: the rows are evData's own arrays
  nav.sight[k + 1] = nav.sight[k + 1].slice(); nav.sight[k + 1][3] = 0x420 - t;
}
function navDoor12() {
  const D = nav.door12; if (!D || (typeof GVM !== 'undefined' && GVM.on)) return;
  const s16 = v => (v << 16) >> 16, Q = STG12_DOOR.area, p = typeof evPlayer !== 'undefined' && evPlayer;
  let inside = !!p && n12quad(Math.trunc(p.x), Math.trunc(p.z), Q);
  if (!inside && typeof evActors !== 'undefined')
    inside = evActors.some(a => a.o && !a.dead && !(a.e && (a.e.behaviour & 0x1000)) && !(typeof evDormant === 'function' && evDormant(a)) && n12quad(Math.trunc(a.o.position.x), Math.trunc(a.o.position.z), Q));
  const snd = () => { if (typeof sndSe === 'function') sndSe(6, 4, 0x7f, 0x7f); };
  if (!inside) { if (D.st === 3) { D.st = 0; snd(); D.v = 0xFF; } }
  else if (D.st === 0) { D.st = 3; snd(); D.v = 0xFF01; }
  if (!D.v) return;
  let s = s16(D.sc + D.v);
  if (s >= 0x1000) { s = 0x1000; D.v = 0; }
  else if (s < 0x15) { s = 0x14; D.v = 0; }
  else D.v = (D.v - (s16(D.v) >> 4)) & 0xFFFF;
  D.sc = s;
  navDoor12Rows();
  if (typeof cur !== 'undefined' && cur && cur.kind === 'cat' && typeof catShowFrame === 'function') catShowFrame();
}
// The rooms whose stage-code objects move: room object i = the room model's coord i (rest identity, t 0), so the object's
// GsCOORDINATE2 t (+0x198) is added as is. Game mode: the worker's GVM.robj (gvmworker.js ROBJ); viewer mode: the ports.
const ROBJ_POSE = {ROOM_C_37C: 1, ROOM_C_0AD: 1};
// STG12 room 2's CT scanner bed (viewer mode). Script command 800F16DC (engine.js), run by the control panel's script
// (zone id 1, gate flag 150 clear: "You've turned the switch on."), one step a game frame by rec +4: 0: speeds +10 / +12
// = 23 / 27, 800738B0(0, 144, 0, 0xFFFF); 1: object 3 z -= 27, object 2 z -= 23 (and the key on it, actor id 81) until
// object 2 z < -2069; 2: both speeds lose a quarter (floor 10 / 11), the same moves, below -2299 the snap to -2300 /
// -2700; 3: 800738B0(0, 144, 0, 0). With flag 150 set the load (800EF9B4 case 2) puts them there. VM 2026-11-01: object 2
// z 0, -69, -575, -1081, -1564, -2070, -2293, -2300 and object 3 0 .. -2700, 15 render frames apart.
function navBed12Load(r, keep) {
  if ((r.stage | 0) !== 12 || (r.room | 0) !== 2) return;
  if (keep && nav.bed12) return;
  const on = typeof evFlag === 'function' && evFlag(150);
  nav.bed12 = on ? {st: 4, z2: -2300, z3: -2700, a: 0, b: 0} : {st: 0, z2: 0, z3: 0, a: 0, b: 0};
}
// The key on the bed (pickup flag 81, the Medicine Room Key) rides with it: the script moves the item record found at the
// load (0x800F25CC, the 0x800B8888 entry with flag 81) by object 2's step, and the load's -2300 matches object 2's end.
function navBed12Key() {
  const B = nav.bed12; if (!B || typeof evActors === 'undefined') return;
  for (const a of evActors) if (a.e && a.e.id === 81 && a.e.item !== false && a.o && a.rm && (a.rm.stage | 0) === 12 && (a.rm.room | 0) === 2 && a.e.z !== undefined)
    a.o.position.z = a.e.z + B.z2;
}
function navBed12(f) {
  const B = nav.bed12; if (!B) return;
  navBed12Key();
  if (B.st === 4) return;
  const rum = on => { if (typeof padRumble === 'function') padRumble(0, 144, 0, on ? 0xFFFF : 0); };
  const mv = () => { B.z3 -= B.a; B.z2 -= B.b; };
  if (B.st === 0) { if (!f(150)) return; B.b = 23; B.a = 27; rum(true); B.st = 1; }
  else if (B.st === 1) { mv(); if (B.z2 < -2069) B.st = 2; }
  else if (B.st === 2) {
    B.a -= B.a >> 2; B.b -= B.b >> 2;
    if (B.b < 11) { B.b = 10; B.a = 11; }
    mv();
    if (B.z2 < -2299) { B.z2 = -2300; B.z3 = -2700; B.st = 3; }
  } else if (B.st === 3) { rum(false); B.st = 4; }
  navBed12Key();
  if (typeof cur !== 'undefined' && cur && cur.kind === 'cat' && typeof catShowFrame === 'function') catShowFrame();
}
// catalog_view.js catShowFrame: the two panels' matrices (12 floats, row-major 3x3 + t) for the room model's coords
function navRoomObjPose(d, mats) {
  // object 2's +0x19C (0x800A949C): 2/4's rise (navRise24Tick), 3/16's drop (navTask316)
  const R = nav.rise24 || (nav.t316 && nav.t316.rm && d && d.id === 'ROOM_3_3D8' ? nav.t316 : null), S2 = R && d && d.sections && d.sections[2];
  if (S2 && R.y && !(typeof GVM !== 'undefined' && GVM.on)) for (let c = S2.base; c < S2.base + S2.n; c++) {
    const m = Float32Array.from(mats[c]); m[10] += R.y; mats[c] = m;
  }
  if (!d || !ROBJ_POSE[d.id]) return;
  const D = nav.door12, B = nav.bed12, L = typeof GVM !== 'undefined' && GVM.on ? GVM.robj || []
    : d.id === 'ROOM_C_0AD' ? (B ? [[2, 0, 0, B.z2, 4096], [3, 0, 0, B.z3, 4096]] : [])
    : D ? STG12_DOOR.coords.map(([i, x, z]) => [i, x, 0, z, D.sc]) : [];
  for (const [i, x, y, z, s] of L) {
    if (i >= d.coords) continue;
    const m = Float32Array.from(mats[i]), sz = s / 4096;
    m[2] *= sz; m[5] *= sz; m[8] *= sz;                            // ScaleMatrix: column z
    m[9] += x; m[10] += y; m[11] += z;
    mats[i] = m;
  }
}
// The room draw 8006DBB8 skips room object i (0x800A8CD0 + i * 0x318, the room model's section i + 1; the sections' ot
// matches the objects' +0x2A) while its +0x29 != 0 or (+0x2B & 5) != 0. Game mode: the worker's mask (GVM.rvis,
// gvmworker.js roomVis). Viewer mode: ROBJ_HIDE (tools/vm/robjvis.js: each room after the level-select arrival, default
// flags) and the stage modules' load-switch writes (navRobjHidden), plus this load's edits (nav.robjOver). A hidden
// section's coords get a zero matrix, so its faces collapse. Rooms bundled in one model are left alone (OPEN: which
// sections belong to which room).
const ROBJ_HIDE = {};
// The stage modules' room-object writes (MIPS-checked table, VIEWER.md "Room-object draw rule"): +0x29 = 1 or +0x2B = 1 /
// |= 4 hide, the loader's +0x2B = 2 and &= ~4 show. Load switches (flags as they are at the load):
//   STG2 800EFAB0   room 4: 0x67 clear -> obj 2 |= 4. 7: 0x6A -> obj 2 = 1. 10: 0x71 -> obj 2 = 1. 13: 0x70 clear and
//                   0x6E set -> obj 2 = 1.
//   STG9 800EF99C   room 1: flag 6 clear -> obj 2 = 1.
//   STG11 800EF994  room 4: 0x47 clear -> obj 3 |= 4, set -> obj 2 |= 4.
//   STG13 800EF97C  room 0: 0x39 clear -> obj 2 |= 4 (nothing in STG13 clears it).
//   STG16 800EF9BC  room 3: 0x46 clear -> obj 2 +0x29 = 0, obj 3 +0x29 = 1; set -> the reverse. 7: obj 3 = 1; 0x44
//                   clear -> obj 4 = 1; 0x44 + 0x75 -> obj 4 = 1, obj 3 = 2 (0x44 alone: obj 4 keeps the loader's 2).
//                   8: 0x75 clear -> obj 2 |= 4. 9: 0x41 clear -> obj 2 |= 4; set -> obj 3 = 1.
//   STG17 800EF970  room 0: 0x74 -> obj 4 = 1. 1: 0x73 clear -> obj 2, 3 |= 4.
function navRobjLoadSet(key, f) {
  const H = new Set(ROBJ_HIDE[key] || []), set = (i, hide) => { if (hide) H.add(i); else H.delete(i); };
  switch (key) {
    case '2/4': set(2, !f(0x67)); break;
    case '2/7': set(2, f(0x6A)); break;
    case '2/10': set(2, f(0x71)); break;
    case '2/13': set(2, !f(0x70) && f(0x6E)); break;
    case '9/1': set(2, !f(6)); break;
    case '11/4': set(3, !f(0x47)); set(2, f(0x47)); break;
    case '13/0': set(2, !f(0x39)); break;
    case '16/3': set(2, f(0x46)); set(3, !f(0x46)); break;
    case '16/7': set(3, !(f(0x44) && f(0x75))); set(4, !(f(0x44) && !f(0x75))); break;
    case '16/8': set(2, !f(0x75)); break;
    case '16/9': set(2, !f(0x41)); set(3, f(0x41)); break;
    case '17/0': set(4, f(0x74)); break;
    case '17/1': set(2, !f(0x73)); set(3, !f(0x73)); break;
  }
  return H;
}
// The per-frame switches on top: STG11 800F0FF0 room 4, flag 0x47 set while obj 2 is shown -> obj 3 &= ~4, obj 2 |= 4
// (once, when 0x47 is set in the room); STG2 800F0520 rooms 7 / 10, flag 0x6A / 0x71 set and no script thread running
// (0x800B87C8 == 0, the running script count: no scene running, evSeq) -> obj 2 = 1 every frame. 2/7: the arrival scene
// sets 0x6A on its frame 37 and the panel is hidden on F325, when the scene's threads are done (VM b22watch.js; BUGS 22:
// before the scenes applied their flags the hide never came, and ungated it would cut the panel mid-slide).
// Then this load's event edits (nav.robjOver: STG16 hook 5's arrival, ...).
function navRobjHidden(key) {
  const f = n => typeof evFlag === 'function' && evFlag(n);
  const H = new Set((nav.robjLoad && nav.robjLoad[key]) || navRobjLoadSet(key, f));
  const set = (i, hide) => { if (hide) H.add(i); else H.delete(i); };
  if (key === '11/4' && f(0x47) && !H.has(2)) { set(3, false); set(2, true); }
  const idle = typeof evSeq === 'undefined' || !evSeq;
  if (idle && ((key === '2/7' && f(0x6A)) || (key === '2/10' && f(0x71)))) set(2, true);
  const o = nav.robjOver && nav.robjOver[key]; if (o) for (const i in o) set(+i, o[i]);
  return H;
}
// The room objects stage code moves to the room OT (+0x2A = 0; catalog_view.js CAT_OTSW / catSetOt): STG2 800F06C0 room
// 7, flag 0xA6 -> obj 2 +0x2A = 0 every frame (the load gives back the HMD's 2). Game mode reads +0x2A off the VM
// (gvmworker.js roomOt).
function navRobjOt() {
  if (typeof cur === 'undefined' || !cur || cur.kind !== 'cat' || !cur.d || typeof CAT_OTSW === 'undefined') return;
  const d = cur.d, sw = CAT_OTSW[d.id];
  if (!sw) return;
  // NOT THE GAME: sections the trapFloor option sorts with the room OT (catalog_view.js CAT_OTFORCE)
  const fo = (typeof CAT_OTFORCE !== 'undefined' && CAT_OTFORCE[d.id]) || {}, fon = typeof catOtForceOn === 'function' && catOtForceOn();
  for (const i of sw) if (i in fo && d.sections[i]) { if (fon) catSetOt(i, fo[i][0], fo[i][1]); else catSetOt(i, d.sections[i].ot); }
  if (typeof evData === 'undefined' || !evData || evData.id !== d.id) return;
  const gvm = typeof GVM !== 'undefined' && GVM.on, rs = navRooms(evData);
  if (rs.length !== 1) return;
  const key = (rs[0].stage | 0) + '/' + (rs[0].room | 0), f = n => typeof evFlag === 'function' && evFlag(n);
  for (const i of sw) {
    const s = d.sections[i]; if (!s || i in fo) continue;
    const room = gvm ? !!((GVM.rot >> i) & 1) : key === '2/7' && i === 2 && f(0xA6);
    catSetOt(i, room ? 0 : s.ot);
  }
}
// The game draws only the chunks its streamer holds (gvmworker.js locChunks: [lo, hi, drawn...]); part k of the
// assembly (its sections grouped by STG id, in order) is chunk lo + k. Parts that are not drawn collapse, as the game
// never has them (user 2026-11-24, 6/0: far chunks faded to black drew over the near rock). Drawn whole when the
// count of parts does not match the streamer's range or nothing is reported.
function navLocHide(d, mats) {
  const L = GVM.lch;
  if (!L || L.length < 3 || !d.sections) return;
  const part = [], key = [];
  for (const s of d.sections) { const g = s.id.replace(/_\d+$/, ''); let k = key.indexOf(g); if (k < 0) { k = key.length; key.push(g); } part.push(k); }
  if (key.length !== L[1] - L[0] + 1) return;
  const on = new Set(L.slice(2)), Z = new Float32Array(12);
  d.sections.forEach((s, i) => { if (on.has(L[0] + part[i])) return; for (let c = s.base; c < s.base + s.n; c++) mats[c] = Z; });
}
function navRobjHide(d, mats) {
  navRobjOt();
  // window.GVM_LOCWIN = true: only the streamer's chunks, as the game (they pop in); default all chunks, depth-tested
  // (catalog_view.js loadCat: LOC_ sections are userData.depth), user 2026-11-24 "chunks popping up"
  if (typeof GVM !== 'undefined' && GVM.on && /^LOC_/.test(d.id)) { if (window.GVM_LOCWIN) navLocHide(d, mats); return; }
  if (typeof evData === 'undefined' || !evData || evData.id !== d.id || !d.sections) return;
  const rs = navRooms(evData); if (rs.length !== 1) return;
  const gvm = typeof GVM !== 'undefined' && GVM.on, H = gvm ? null : navRobjHidden((rs[0].stage | 0) + '/' + (rs[0].room | 0));
  // A streamed assembly (LOC_*, stages 5 / 6): the 14 room-object slots hold whichever chunks the streamer has loaded
  // and are cycled two at a time as the player walks (5/0 measured: mask 3, 12, 48 ... 3072, again every ~18000 units),
  // so slot i is not section i of the assembly: the mask hid fixed road pieces (user 2026-10-19: "parts of the path
  // were missing"). The assembly is drawn whole.
  // The streamed assemblies: navLocHide (above).
  const Z = new Float32Array(12);
  d.sections.forEach((s, i) => {
    // NOT THE GAME: with the beta theatre slideshow on the screen (gvmworker.js thTick, GVM.thAct) the retail film
    // (9/1 section 2, the floating bacteria) is not drawn over the slides (user 2026-11-29); option off = retail
    const thFilm = gvm && GVM.thAct && d.id === 'ROOM_9_040' && i === 2;
    if (!thFilm && (gvm ? !((GVM.rvis >> i) & 1) : !H.has(i))) return;
    for (let c = s.base; c < s.base + s.n; c++) mats[c] = Z;
  });
}
// STG16 hook 5 and the arrival script 0x800F17CC that calls it (16/7: 02 | 33[E7..EA, 0] | 57[5, 5] | 01 | 1F[5] |
// 33[E7..EA, 1] | 0E[4, 0x75, 0] | 57[4, 0x10] | 20 | 03). VM tools/vm/stg16h5.js, t = frames from the load:
//   t 0    op 02 (event mode), the four 0x33: spawns 0xE7..0xEA +0x29 = 0 (off from t 1), 0x57 sub 5: room sound 5
//          held on voice 16, op 0x01: the letterbox +8 a frame from t 2, 248 at t 32
//   t 33   hook 5 (800F0E34) state 0: 800738B0(0, 0x85, 0, 0xFFFF) (the large motor on), 80092D68(object 4): section 5's
//          one-shot from its start key (key 2 at t 33, 3 at 103, 4 at 199, 5 at 310, 6 at 359, 7 at 393, ended at
//          394), drawn from t 34 (the restart draws frame 0 on the next frame); state 1 waits for the handle's key >= 9
//          (u16, so the end's -1)
//   t 396  state 2: 800738B0(0, 0x85, 0, 0) (rumble off), 0x800A8A00 = 1 (the player's camera again), 8009353C(4): the first word of entry 4 of
//          the table at 0x80108008 = -1 (op 0x47's call: cuts the camera block's projection primitive; h stays 270)
//   t 397  the four 0x33 back to 1, op 0x0E flag 0x75, 0x57 sub 4: voice 16 off; op 0x20: fade -8 a frame from t 398,
//          0 at t 428; the thread ends at t 429 (0x800A8C64 = 0 at t 430)
// The lift ride plays between the letterbox bars (op 01 level 248 = black bars, not a full-screen fade). Objects 3 / 4 keep this load's state after 0x75 is set (nav.robjOver).
// Section 5's one-shot runs 361 frames in both: models/RESTART_LEADS.json gives coordinate 0 the VM's key lengths
// (70, 96, 111, 49, 34, 1; the bake's 322 frames start after the first), coordinate 2 a lead of 150; catPlayOnce on
// the restart frame t 33. OPEN: player control off during the event (op 02).
// The view t 0..395 is object 4's GsU_07030100 aim camera (tools/hmd_cams.py: section STG10_2D2_5 eye coordinate 2,
// reference coordinate 0 = the room model's 9 / 7, h 400, roll 0; hmdAimPose): arrival case 7 sets 0x800A8A00 = 0,
// the object is drawn and its chain linked from the load; hook 5 state 2 at t 396 sets 8A00 = 1 + 8009353C(4) (the
// unlink) and the view returns to the player. Found by the re-demo fork (its VM check: 0.03 deg / 2 units).
function navTask167() {
  const T = nav.t167; if (!T) return;
  if (typeof evData === 'undefined' || !evData || !navRooms(evData).includes(T.rm)) { nav.t167 = null; return; }
  const t = GCLK.ticks - T.t0, bars = L => { if (typeof lboxSet === 'function') lboxSet(L); };
  const acts = on => { if (typeof evActors !== 'undefined') for (const a of evActors) if (a.rm === T.rm && a.e && a.e.id >= 0xE7 && a.e.id <= 0xEA) { a.awake = on; a.o.visible = on; } };
  bars(t < 2 ? 0 : t <= 32 ? 8 * (t - 1) : t <= 397 ? 248 : Math.max(0, 248 - 8 * (t - 397)));
  if (!T.cam && t < 396) { navView = {cam: {id: 'ROOM_10_2D2', k: 9, aim: 7, h: 400, eye: [0, 0, 0], ref: [0, 0, 1], roll: 0}}; T.cam = true; }
  if (T.cam && t >= 396 && navView && navView.cam) { navView = null; T.cam = false; }
  if (T.s === 0 && t >= 1) { acts(false); if (typeof sndOp57 === 'function') sndOp57(5, 5); T.s = 1; }
  if (T.s === 1 && t >= 33) { if (typeof padRumble === 'function') padRumble(0, 0x85, 0, 0xFFFF); T.s = 2; }
  if (T.s === 2 && t >= 33) { if (typeof catPlayOnce === 'function') catPlayOnce('STG10_2D2_5'); T.s = 3; }
  if (T.s === 3 && t >= 396) { if (typeof padRumble === 'function') padRumble(0, 0x85, 0, 0); T.s = 4; }
  if (T.s === 4 && t >= 397) { acts(true); navFlagSet(0x75); if (typeof sndOp57 === 'function') sndOp57(4, 0x10); T.s = 5; }
  if (T.s === 5 && t >= 429) { bars(0); nav.t167 = null; }
}
// 16/9 (ROOM_10_3A6): the load switch's departure script 0x800F17A0 (flag 0x41 clear; `02 | 57[2,1] | 57[5,2] | 01 |
// 1F[0] | 57[4,0x10] | 0E[4,0x41,0] | 57[2,3] | 20 | 03`) and STG16 hook 0 (800F0F3C). VM tools/vm/robjtl.js 16/9:
//   t 0    thread started (8008DC68(0, 0x800F17A0)), op 02; object 2 +0x2B = 6 (hidden), object 3 = 2 (drawn)
//   t 2    57[2,1] = 80080EEC(6, 1), 57[5,2] = 80080F68(6, 2, 0x7F, 0x7F); op 01: letterbox +8 a frame from t 3, 248 at t 33
//   t 34   hook 0 state 0: 800738B0(0, 0x85, 0, 0xFFFF) (the large motor on) + 80092D68(object 3): section 4's clip 0
//          from key 2 (+1 a frame), key 271 at t 303 -> state 1 sees > 0x10D: 800738B0(0, 0x85, 0, 0) (rumble off)
//   t 304  state 2: object 3 +0x2B = 1 (hidden), object 2 &= ~4 (drawn), 0x800A8A00 = 1
// The view t 1..303 is object 3's HMD camera block (tools/vm/hmdcam.js 16/9: record 3 coordinate 1 = section 4's
// coordinate 4, h 400). Section 4 is a looping section, but its handle only runs from the restart: t 1..34 it holds
// its stored pose (= bake frame 269, the loop's wrap; catalog_view.js catLoopRun: no load start), then bake frame t - 35
// from t 35 (lead 1: catPlayOnce on the restart
// frame t 34); the camera and the car match the bake to 1.7 units / 0.0012 (the camera holds from frame 118 in both).
//   t 305  57[4,0x10] = 80080F68(6, 0, 0, 0) (the held sound off), flag 0x41; t 306 57[2,3] = 80080EEC(6, 3), op 20:
//          letterbox -8 a frame, 0 at t 336; the thread ends at t 337
// The car's ride plays between the letterbox bars, as at 16/7. OPEN: player control off (op 02).
function navTask169() {
  const T = nav.t169; if (!T) return;
  if (typeof evData === 'undefined' || !evData || !navRooms(evData).includes(T.rm)) { nav.t169 = null; return; }
  const t = GCLK.ticks - T.t0, op57 = (s, n) => { if (typeof sndOp57 === 'function') sndOp57(s, n); };
  if (typeof lboxSet === 'function') lboxSet(t < 3 ? 0 : t <= 33 ? 8 * (t - 2) : t <= 305 ? 248 : Math.max(0, 248 - 8 * (t - 305)));
  if (T.s === 0 && t >= 2) { op57(2, 1); op57(5, 2); T.s = 1; }
  if (!T.cam && t >= 1 && t < 304) { navView = {cam: {id: 'ROOM_10_3A6', k: 4, h: 400}}; T.cam = true; }
  if (T.s === 1 && t >= 34) { if (typeof padRumble === 'function') padRumble(0, 0x85, 0, 0xFFFF); T.s = 2; }
  if (T.s === 2 && t >= 34) { if (typeof catPlayOnce === 'function') catPlayOnce('STG10_3A6_4'); T.s = 3; }
  if (T.s === 3 && t >= 303) { if (typeof padRumble === 'function') padRumble(0, 0x85, 0, 0); T.s = 4; }
  if (T.s === 4 && t >= 304) {
    nav.robjOver['16/9'] = {2: false, 3: true};
    if (navView && navView.cam) navView = null;
    if (typeof cur !== 'undefined' && cur && cur.kind === 'cat' && typeof catShowFrame === 'function') catShowFrame();
    T.s = 5;
  }
  if (T.s === 5 && t >= 305) { op57(4, 0x10); navFlagSet(0x41); T.s = 6; }
  if (T.s === 6 && t >= 306) { op57(2, 3); T.s = 7; }
  if (T.s === 7 && t >= 337) nav.t169 = null;
}
// 17/1 (ROOM_11_05C): the load switch's arrival script 0x800F06C4 (flag 0x73 clear; `02 | 01 | 1F[0] | ..`) and STG17
// hook 0 (800EFEBC). VM tools/vm/robjtl.js 17/1 (objects 2, 3 +0x2B = 6 from the load):
//   t 0    thread 0x800F06C4 running, op 02; op 01: letterbox +8 a frame from t 2, 248 at t 32
//   t 33   hook 0 state 0: 0x800A8A00 = 0, object 0 +0x2A = 0 (ot only, not here), 80092D68(object 4): section 5's
//          one-shot (key 2 at t 33, 3 at 133, 4 at 183, ended at 184), drawn from t 34: bake frame t - 34 (hmdcam.js;
//          the camera coordinate's lead 1, coordinate 0's 100 / 50 / 1 = RESTART_LEADS.json); catPlayOnce at t 33
//   t 186  state 2: object 4 +0x2B = 1 (hidden), objects 2 / 3 &= ~4 (the train drawn), object 0 +0x2A = 2,
//          8008E0A0(5, 0): block 5 (entry 2's camera, cut by 8008E058(5, 0) on the load, STG17 800EF970) back
//   t 187  flag 0x73, the room script's entry 2 (8008DB3C(0, 2)): its threads wake actors 0 / 1 at t 189 and run
//          entries 3, 4, 7 and object 5's clip (the baked cutscene, entry 2: the camera on object 5, XA 25 at its
//          frame 114); t 420 8A00 = 1 + 8009353C(5); op 20 at t 447: bars -8 a frame, 0 at t 477
// Op 01's two tiles are 320x24 bars (800866FC: draw mode tpage 0xC0 = abr 2, 800867F8 writes the level into both
// tiles' RGB): 248 = black LETTERBOX bars, the arrival, the train and entry 2's camera are seen between them. The
// bake of entry 2 (made without the stage's op 01) has no bars - nav.lboxHold is the floor evCutscene keeps.
// The camera t 0..185 is object 4's HMD camera block 4 (GsU_07020100 aim camera, GsU_07000100 h = 400: FOV 33.4 deg),
// the last view writer while object 4 is drawn (VM tools/vm/camsweep.js 17/1); t 420's 8009353C(5) cuts block 5 again
// after entry 2. From t 186 the view is block 5: object 5's camera (record 5 coordinate 1 = section STG11_05C_6's
// coordinate 7, h 270), at its rest pose until entry 2's 80092D68(5) at t 189 (hmdcam.js 17/1 c5:1: rest t 0..188, bake
// frame t - 190 from t 190); the entry's baked scene takes the view from t 187. OPEN: object 0's +0x2A (ot) writes.
function navTask171() {
  const T = nav.t171; if (!T) return;
  if (typeof evData === 'undefined' || !evData || !navRooms(evData).includes(T.rm)) { nav.t171 = null; nav.lboxHold = 0; return; }
  const t = GCLK.ticks - T.t0;
  const L = t < 2 ? 0 : t <= 32 ? 8 * (t - 1) : t <= 446 ? 248 : Math.max(0, 248 - 8 * (t - 446));
  nav.lboxHold = L;
  if (typeof lboxSet === 'function') lboxSet(L);
  // t 0..185: object 4's camera block 4 (coordinate 5 = section STG11_05C_5's last, h 400) is the view in walk mode
  if (T.s < 2 && !T.cam) { navView = {cam: {id: 'ROOM_11_05C', k: 5, h: 400}}; T.cam = true; }
  if (T.s === 0 && t >= 33) { if (typeof catPlayOnce === 'function') catPlayOnce('STG11_05C_5'); T.s = 1; }
  if (T.s === 1 && t >= 186) {
    nav.robjOver['17/1'] = {2: false, 3: false, 4: true};
    navView = {cam: {id: 'ROOM_11_05C', k: 7, h: 270, rest: true}};
    if (typeof cur !== 'undefined' && cur && cur.kind === 'cat' && typeof catShowFrame === 'function') catShowFrame();
    T.s = 2;
  }
  if (T.s === 2 && t >= 187) { navFlagSet(0x73); if (typeof evRunEntry === 'function') evRunEntry(T.rm, 2); T.s = 3; }
  if (T.s === 3 && t >= 420 && navView && navView.cam) navView = null;
  if (T.s === 3 && t >= 478) { if (typeof lboxSet === 'function') lboxSet(0); nav.lboxHold = 0; nav.t171 = null; }
}
// 6/0's first visit (flag 0x89 clear). STG6's load 800EF8FC leaves the streamer off (0x800A8CC0 = 0), so the room the
// game draws is the intro set ROOM_6_03C (not in LOC_6_000-038); the arrival 800EF9E4 saves room_enemy_count
// 0x800AF840 to 800EFF8C, zeroes it and starts 0x800EFF68: `02 | 01 | 1F[0] | 0E[4, 0x89, ..] | 20 | 03`.
// VM tools/vm/robjtl.js 6/0 + hmdcam.js 6/0, t = frames from the load:
//   t 0    op 02; 800EFA3C: the stage's normal music (80012720(0) unless it plays already; sound.js keeps 6/0's room
//          for the intro set: sndRoomRec); op 01: bars +8 a frame from t 3, 248 at t 33
//   t 34   hook 0 (800EFAD8) case 0: 8A00 = 0, 80092D68(object 2): section STG6_03C_3's clip 1 (451 frames), bake frame
//          t - 35 from t 35 (lead 1: catPlayOnce at t 34); 800738B0(0, 0xFF, 0, 0xFFFF)
//   t 35..343  case 1, counter c = t - 34 (1..309): c < 180: (c / 6) odd -> 800738B0(1, 0x40, 0, 0xFFFF), else (1, 1, 0,
//          0); c >= 180: odd -> (1, 0x70, 0, 0xFFFF), else (0x70, 1, 0xFFFF, 0). t 344 (c 310): (1, 0xC0, 0, 0xFFFF)
//   t 345..451 case 2 (c to 417)
//   t 452  case 3: the 14 room objects +0x2B = 1, +0x314 = -1; 800738B0(1, 1, 0, 0); 8A00 = 1; the streamer on
//          (0x800A8CC0 = 800EFEFC: chunks 0..13, window 3) + 80091568; the player at (0x29CE, -0x2EE0, 0x14946), yaw 0x84D
//   t 453  case 4: 0x800AF840 back; op 0E: flag 0x89; t 454 op 20: bars -8 a frame from t 455, 0 at t 485
// The view t 1..451 is object 2's HMD camera block: record 2 coordinate 6 = ROOM_6_03C coordinate 8 (parent 2), h 400,
// a first-person walk up the shore that shakes, tumbles and falls (rest pose to t 34, then the bake exactly).
// Viewer mode in walk mode: the intro set is loaded in place of the room, and at t 452 the streamed assembly is loaded
// (/recomp/rooms '6/0' model, LOC_6_000-038 = chunks 0..13: case 3's streamer, as game mode draws it; ROOM_6_000 is
// chunk 0 alone, 268 faces, and showed black ahead), with the walk player at the game's pose (navIntro60 is not part
// of nav: a room load does not clear it). VM (scratchpad view60.js) t 453..499: GsRVIEW2 vp (0, 0, 0), vr (0, 500,
// -3000) on the player's coordinate; GsWSMATRIX row 2 (476, 673, 4014) / 4096 = forward +z game, 9.5 deg down. Loading another
// model during the intro ends it. Game mode: gamevm.js gvmRoomModel (the intro set while gvmworker.js intro60()) and
// the room-object restart feed (rstHook -> catalog_view.js catLoadPose).
let navIntro60 = null;
function navIntro60Tick() {
  const T = navIntro60; if (!T) return;
  const rum = (a, b, c, d) => { if (typeof padRumble === 'function') padRumble(a, b, c, d); };
  const end = () => { navIntro60 = null; if (navView && navView.cam) navView = null; if (typeof lboxSet === 'function') lboxSet(0); };
  if (typeof GVM !== 'undefined' && GVM.on) { end(); return; }
  if (T.s === 0) {
    T.s = 1;
    loadCat('ROOM_6_03C').then(() => { if (navIntro60 !== T) return; $('model').value = 'cat:ROOM_6_03C'; T.t0 = GCLK.ticks; T.s = 2; }, end);
    return;
  }
  if (T.s === 1 || T.s === 3) { if (typeof lboxSet === 'function') lboxSet(T.s === 3 ? 248 : 0); return; }
  if (T.s === 2) {
    if (!cur || !cur.d || cur.d.id !== 'ROOM_6_03C') { rum(1, 1, 0, 0); end(); return; }   // another model was loaded
    const t = GCLK.ticks - T.t0;
    if (typeof lboxSet === 'function') lboxSet(t < 3 ? 0 : t <= 33 ? 8 * (t - 2) : 248);
    if (!T.cam && t >= 1) { navView = {cam: {id: 'ROOM_6_03C', k: 8, h: 400}}; T.cam = true; }
    if (!T.h0 && t >= 34) { rum(0, 0xFF, 0, 0xFFFF); T.h0 = true; }
    if (!T.play && t >= 34) { if (typeof catPlayOnce === 'function') catPlayOnce('STG6_03C_3'); T.play = true; }
    const c = t - 34;
    if (c >= 1 && c <= 310 && c !== T.c) {
      T.c = c;
      const odd = Math.trunc(c / 6) & 1;
      if (c === 310) rum(1, 0xC0, 0, 0xFFFF);
      else if (c < 180) { if (odd) rum(1, 0x40, 0, 0xFFFF); else rum(1, 1, 0, 0); }
      else if (odd) rum(1, 0x70, 0, 0xFFFF); else rum(0x70, 1, 0xFFFF, 0);
    }
    if (t >= 452) {
      rum(1, 1, 0, 0); navFlagSet(0x89); navView = null; T.s = 3;
      if (typeof lboxSet === 'function') lboxSet(248);
      Promise.resolve(navDoorData).then(v => { const g = v && v[0], m = (g && g['6/0'] && g['6/0'].model) || T.back; return loadCat(m).then(() => m); }).then(id => {
        if (navIntro60 !== T) return;
        $('model').value = 'cat:' + id;
        // case 3's player write, as the walk player (camera = eye: navGround). The game's forward is RotMatrix(0, yaw,
        // 0) . (0, 0, -1) = (-sin, -cos) in game x, z (800F064C's view cone), so (-sin, +cos) here (viewer z = -game z)
        const x = 0x29CE, y = -0x2EE0, z = 0x14946, a = 0x84D * Math.PI / 2048, p = Math.atan2(500, 3000);
        navViewSave = null; controls.enabled = true; camera.fov = 40; camera.up.set(0, 1, 0); camera.updateProjectionMatrix();
        nav.gy = y; camera.position.set(x, -(nav.gy + nav.eye), -z);
        controls.target.copy(camera.position).add(new THREE.Vector3(-Math.sin(a) * 3000 * Math.cos(p), -3000 * Math.sin(p), Math.cos(a) * 3000 * Math.cos(p))); controls.update();
        T.tb = GCLK.ticks; T.s = 4;
      }, end);
    }
    return;
  }
  if (T.s === 4) {   // t 452 = tb: bars 248 to t 454, then -8 a frame (t 455 = tb + 3: 240)
    const u = GCLK.ticks - T.tb;
    if (typeof lboxSet === 'function') lboxSet(u < 3 ? 248 : Math.max(0, 248 - 8 * (u - 2)));
    if (u >= 33) end();
  }
}
// evCutscene, every frame: a stage hook the entry calls part way through, at its bake frame. 2/13 entry 0 (bake fi =
// VM frame - 4: fade 8 at fi 8 / f 12, back from 248 at fi 167 / f 171): STG2 hook 2 at fi 40 (f 44), object 2
// hidden at fi 164 (f 168). The entry's op 0x1F row then reaches navStageHook after the scene and is skipped.
function navCutFrame(rm, c, fi) {
  const key = (rm.stage | 0) + '/' + (rm.room | 0), f = n => typeof evFlag === 'function' && evFlag(n);
  // 16/7 entry 0 (flag 68 set, 67 clear; bake 76 frames, bars from fi 5 = VM f9): STG16 hook 1 at fi 36 (VM f40,
  // tools/vm/stg16h1.js '200 117', entry 0 at f5)
  if (key === '16/7' && c.entry === 0 && f(68) && !f(67) && fi === 36 && !(nav.cutHook && nav.cutHook['16/7/1'])) { (nav.cutHook = nav.cutHook || {})['16/7/1'] = true; navHook16a(true); }
  // 2/4 entry 0 (first visit, flag 103 clear; bake 254 frames = VM - 6, tools/bakefix.py FV27 + FORK_HOOKS (2, 0) 59):
  // STG2 hook 0 at fi 127 (robjtl.js '2/4 300 2 2 m e0': thread on 1F at f133), the rise runs under the fixed view.
  if (key === '2/4' && c.entry === 0 && !f(103) && fi === 127 && !(nav.cutHook && nav.cutHook['2/4/0'])) { (nav.cutHook = nav.cutHook || {})['2/4/0'] = true; navRise24Go(); }
  if (key === '9/1' && c.entry === 0 && fi === 99 && !(nav.cutHook && nav.cutHook['9/1/1'])) { (nav.cutHook = nav.cutHook || {})['9/1/1'] = true; navFilm9Go(); }
  if (key === '2/13' && c.entry === 0 && f(0x6F) && !f(0x6E)) {
    if (fi === 40) { (nav.cutHook = nav.cutHook || {})['2/13/2'] = true; if (typeof catPlayOnce === 'function') catPlayOnce('STG2_4E5_3'); }
    if (fi === 164) navRobjAt(0, '2/13', {2: true});
  }
  // 0/2 entry 3, the alarm (cut: no code, zone or op 0x30 starts it; played from the scene list). Bake fi = VM frame - 68
  // (tools/vm/stg0e3.js 700 e3, entry forced at f5; op 0x27's view f186..f453 = fi 118..385): STG0 hook 3 at fi 117,
  // hook 1 at fi 119 (sound 6/5 every 60 frames while room handle 0 runs keys 2 -> 200, the closing rumble at fi 318 =
  // f386), hook 2 at fi 386 (f454).
  if (key === '0/2' && c.entry === 3) {
    const H = (nav.cutHook = nav.cutHook || {});
    if (fi === 117) { H['0/2/3'] = true; navHook0(rm, 3, true); }
    if (fi === 119) { H['0/2/1'] = true; navHook0(rm, 1, true); }
    if (fi > 119 && fi < 318 && (fi - 119) % 60 === 0 && typeof sndSe === 'function') sndSe(6, 5, 0x7f, 0x7f);
    if (fi === 318 && typeof padRumble === 'function') padRumble(0xff, 0x90, 5, 5);
    if (fi === 386) { H['0/2/2'] = true; navHook0(rm, 2, true); }
  }
  // 0/4 entry 4, the Chapel Key pickup with the clock hint (item 78 clear). Cut too: a type-1 zone runs the generic pickup
  // script 0x800A38A0 (8008E0E8: 02 06[0, 2] 0B[16] 0C[kind, .., id] 03), so nothing starts entry 4, the only caller of
  // hook 4. Op 0x27's view from fi 54, hook 4 from fi 55: sounds at fi 55 / 145 / 235, done at fi 326, 0B[16], view off
  // at fi 344 (the bake). From the decomp, not VM-run.
  if (key === '0/4' && c.entry === 4 && !(typeof evCond === 'function' && evCond(3, 78)) && (fi === 55 || fi === 145 || fi === 235)) {
    if (fi === 55) (nav.cutHook = nav.cutHook || {})['0/4/4'] = true;
    if (typeof sndSe === 'function') sndSe(6, 1, 0x7f, 0x7f);
  }
}
// STG0 hooks 1..3 (table 0x800F1EB0), run by 0/2 entry 3 in the order 3, 1, 2. Hook 3 = 800F13C8: +0x29 = 0 on every
// actor slot (not updated, not drawn), one pass. Hook 1 = 800F1424: step 0 80092D68(0x800A9300) (room object 2's
// animations restarted: section 3's one-shot, 231 frames baked), 800738B0(0xFF, 0x90, 5, 0xFFFF) (rumble.js),
// 80012914(0), 0x80063608 = 1, 80012720(1) (the battle music), bank 6 sound 5; step 1 again every 60 frames until room
// handle 0 (0x800A94D4) +0x16 > 199, then 800738B0(0xFF, 0x90, 5, 5) and on. Hook 2 = 800F154C, one pass over the
// slots: +0x320 bit 0 clear and fewer than 4 moved so far -> if x >= 3041 and z >= -10431, t and facing +0x1C6 from
// the table 0x800F1E70 ((4000, 0, -11000) 0x400, (3000, 0, -12000) 0x2F8, (2500, 0, -11500) 0x4A8, (1500, 0, -12300)
// 0x3B8); +0x29 = 1. The region holds the three type-4 points with id 3 (x 3656..4504, z -10216); the corner group
// stands outside it (VM: nobody moved, all three shown at f454). The entry sets flag 0x23 (the load's battle music).
// scene = false: the hook arrives without the scene (navStageHook), so hook 1's timed part (repeats, rumble) is skipped.
// Hook 4 = 800F1654 (0/4 entry 4): bank 6 sound 1, twice more 90 frames apart, then on (271 frames); timed in navCutFrame.
// OPEN: +0x320 bit 0 (not modelled: VM 0x48 on all three).
const NAV0_H2 = [[4000, 0, -11000, 0x400], [3000, 0, -12000, 0x2F8], [2500, 0, -11500, 0x4A8], [1500, 0, -12300, 0x3B8]];
function navHook0(rm, n, scene) {
  if (!rm || typeof evActors === 'undefined') return;
  const slots = evActors.filter(a => a.rm === rm && a.e && a.gi === (rm._gi || 0) && !a.meta.id.startsWith('ITEM'));
  if (n === 4) { if (typeof sndSe === 'function') sndSe(6, 1, 0x7f, 0x7f); return; }
  if (n === 3) for (const a of slots) { a.awake = false; a.o.visible = false; }
  if (n === 1) {
    if (typeof catPlayOnce === 'function') catPlayOnce('STG0_0A4_3');
    if (scene && typeof padRumble === 'function') padRumble(0xff, 0x90, 5, 0xffff);
    if (typeof sndMusicSwap === 'function') sndMusicSwap(0, 1, 1);
    if (typeof sndSe === 'function') sndSe(6, 5, 0x7f, 0x7f);
  }
  if (n === 2) {
    let k = 0;
    for (const a of slots) {
      if (k >= 4) continue;
      const P = a.o.position;
      if (P.x >= 3041 && P.z >= -10431) {
        const [x, y, z, yaw] = NAV0_H2[k++];
        a.e = Object.assign({}, a.e, {x, y, z, yaw});
        P.set(x, y, z); a.o.rotation.y = yaw * Math.PI / 2048;
        if (a.ai) a.ai.yaw = (yaw + 0x800) & 0xfff;
      }
      a.awake = true; a.o.visible = true;
    }
  }
}
// STG2 hook 0 = 800F1384, one call a frame (state = the thread's +4 short, speed = its +10): 0 object 2 drawn, +0x2A 0,
// y (+0x19C) = 2000; 1 speed 50, the coordinate 0x800B8400 (t 4300 -1600 2400, rotation y 0xA10; the view's super is
// already 0x800B8400 from op 0x27, so this IS a camera cut - VM cam24.js f134; baked: bakefix.py FORK_VIEWS), 80080F68(6, 4, 0x7F, 0x7F, 16) = op 0x57 sub 5 n 4; 2 y -= speed while y > 200; 3 speed -= 10
// (floor 10), y -= speed while y > -20, then y = -20 and speed 4; 4 y += speed while y < 0, then y = 0, +0x2A = 2,
// 80020E48(16, 0, 0) + 8001FE38(16); 5 the thread goes on. VM robjtl.js '2/4 300 2 2 m e0': hook at f133, y 1950 at
// f135 .. 200 at f170, 160 130 110 100 .. 0 at f184, -20 at f186, -4 at f190, 0 at f191 - this replays it exactly.
// The y is added to section 2's coords (navRoomObjPose), as game mode adds the object's +0x19C.
function navRise24Step(T) {
  if (T.s === 0) { T.y = 2000; T.s = 1; }
  else if (T.s === 1) { T.v = 50; if (typeof sndOp57 === 'function') sndOp57(5, 4); T.s = 2; }
  else if (T.s === 2) { T.y -= T.v; if (T.y <= 200) T.s = 3; }
  else if (T.s === 3) { T.v = Math.max(10, T.v - 10); T.y -= T.v; if (T.y <= -20) { T.y = -20; T.v = 4; T.s = 4; } }
  else if (T.s === 4) { T.y += T.v; if (T.y >= 0) { T.y = 0; if (typeof sndVoiceOff === 'function') sndVoiceOff(16); T.s = 5; } }
}
function navRise24Tick() {
  const T = nav.rise24; if (!T) return;
  if (typeof evData === 'undefined' || !evData || !navRooms(evData).some(r => (r.stage | 0) === 2 && (r.room | 0) === 4)) { nav.rise24 = null; return; }
  let moved = false;
  while (T.s < 5 && T.k <= GCLK.ticks - T.t0) { navRise24Step(T); T.k++; moved = true; }
  if (moved && typeof cur !== 'undefined' && cur && cur.kind === 'cat' && typeof catShowFrame === 'function') catShowFrame();
  if (T.s === 5) nav.rise24 = null;
}
// A stage hook's room-object draw edit `d` frames from now (nav.robjOver[key] merged at that tick).
// navAt(d, fn): the same list for a call (run from navStageFrame, so after the load has finished).
function navRobjAt(d, key, set) { (nav.robjAt = nav.robjAt || []).push({at: GCLK.ticks + d, key, set}); navRobjAtTick(); }
function navAt(d, fn) { (nav.robjAt = nav.robjAt || []).push({at: GCLK.ticks + d, fn}); }
function navRobjAtTick() {
  const L = nav.robjAt; if (!L || !L.length) return;
  let hit = false;
  for (let i = L.length - 1; i >= 0; i--) {
    if (GCLK.ticks < L[i].at) continue;
    const e = L.splice(i, 1)[0];
    if (e.fn) { e.fn(); continue; }
    nav.robjOver[e.key] = Object.assign(nav.robjOver[e.key] || {}, e.set); hit = true;
  }
  if (hit && typeof cur !== 'undefined' && cur && cur.kind === 'cat' && typeof catShowFrame === 'function') catShowFrame();
}
// The stage modules' room-load switch on the spawned actors (events.js calls it for each spawn). 2/9, STG2 800F0F60,
// on every load whatever the flags: the actor with spawn id 0x32 (+0x850) gets +0x316 = 4, pose +0x1C4..+0x1C8 = 0,
// shadow +0xD4 = 1, its part clocks (bytes 1 .. +0x28 - 1) = 0 and +0x29 = 0 (dormant): the Licker parked above the
// grates at y -4000 until navTask29 wakes it. (The loop reuses its index for the part clear, so the actors after the
// parked one are skipped; it is the room's first spawn.) Not modelled: the part clocks.
function navLoadActor(rm, a) {
  if (!rm || !a.e) return;
  const key = (rm.stage | 0) + '/' + (rm.room | 0);
  if (key === '2/9' && a.e.id === 0x32) {
    a.awake = false; a.park = {Mode: 4};
    a.mesh.material.transparent = true; a.mesh.material.opacity = 0.45;
  }
  // STG3 800EF9C0 case 0x10 (3/16), flag 0x35 clear and kill bit 0x5D clear: actor 0 (the Licker, spawn 0x5D) parked as in
  // 2/9 (+0x316 = 4, pose 0, +0xD4 = 1, part clocks 0, +0x29 = 0) until its drop (navTask316). With 0x35 set the load puts
  // room object 2's y (0x800A949C, +0x19C of the object at 0x800A9300) at 3000 and, by the door the player came in by
  // (800EFF34: 800B4044 looked up in the door table 800B4040, its +6), the Licker at (7200, 0, 1500) yaw 0x400 (from 0) or
  // (1500, 0, 7800) (from 0xE), +0x318 = 2, +800 &= ~0x8200; another door leaves it. OPEN: the viewer has no entry door.
  if (key === '3/16' && a.e.id === 0x5D && !(typeof evFlag === 'function' && evFlag(0x35))) {
    a.awake = false; a.park = {Mode: 4};
    a.mesh.material.transparent = true; a.mesh.material.opacity = 0.45;
  }
  // STG12 800EF9B4 case 5: flag 0x26 set -> the actor with +0x2A == 1 and id 0xB3 (the Tyrant) gets t (1500, 0, -4000),
  // +0x316 (mode) = 1 and +0x29 = 1. Its own hook (rec16.js Becc) then skips the drop (bit 38 set: a plain Tyrant).
  // VM (tools/vm/t125b.js 38): (1500, 0, -4000), mode 1, sub 0 -> 1 at frame 5, walking; without the flag it stays at
  // (1500, -4000, -3900) in sub 22. rec16 reads Y from e.y.
  if (key === '12/5' && a.e.id === 0xB3 && typeof evFlag === 'function' && evFlag(0x26)) {
    a.e.x = 1500; a.e.y = 0; a.e.z = -4000; a.o.position.set(1500, 0, -4000);
  }
  // STG8 800EF9EC room 0, flag 0x2A set (the door to 8/1 unlocked): over the actor table, +0x850 (spawn id) 0x72 -> t
  // (-2800, 0, 0), 0x73 -> t (-2500, 0, 2000) and yaw +0x1C6 = 0xE00; both 8008359C(actor, 2) (+0x844 += 0x20: the
  // parameter rows 80083530 reads move two rows on, 7 -> 9 for both: [0, 9, 8, 1, 6000]) and 80080C54(actor, 1, 2, 2)
  // (sub-state 1 with clip 2, blend 2). The spawn already took +0x318 from row 7 (10, feeding); the request replaces
  // it. Here the sub-state starts at 1 (the game commits it a tick or two later: not modelled). Per actor: a.e is the
  // room record's spawn, shared by later loads, so it is copied before the move.
  if (key === '8/0' && (a.e.id === 0x72 || a.e.id === 0x73) && typeof evFlag === 'function' && evFlag(0x2A)) {
    const q = a.e.id === 0x72 ? {x: -2800, z: 0} : {x: -2500, z: 2000, yaw: 0xE00};
    a.e = Object.assign({}, a.e, {x: q.x, y: 0, z: q.z}, q.yaw !== undefined ? {yaw: q.yaw} : {});
    a.o.position.set(q.x, 0, q.z); a.o.rotation.y = a.e.yaw * Math.PI / 2048;
    a.prmShift = 2; a.zReq = [1, 2, 2];
  }
  // STG4 800EF948 room 5, flag 0x40 set (boss B has landed), kill bit 99 (boss A) set and 100 clear: 8008DB3C(0, 7),
  // 0x80063608 = 0 + 80012720(0), and for actor 100 80080BC0(actor, 3, +0x85E) (the walk, sub 3; no clip change) and
  // +0x392 = 2500, +0x616 = +0x672 = 2000 (hit volumes, not modelled: rec12.js). Entry 7 (pc 0x56C): 02, 0x31 [100] t
  // (0, 0, -14074), 0x32 [100] yaw 2048, 0x2E [100, 1, 0, 128] (80089C38: +0 = 1, 80080C2C(actor, clip 1, blend 128);
  // arg 3 == 0 -> +0x320 |= 4, OPEN), 03. So boss B waits, walking, mid-corridor on a return. rec12.js reads r12Sub /
  // r12Clip when it builds the actor; the script's same-frame placement is done here at the load.
  if (key === '4/5' && a.e.id === 100 && typeof evFlag === 'function' && evFlag(0x40) && typeof evCond === 'function' &&
      evCond(2, 99) && !evCond(2, 100)) {
    a.e = Object.assign({}, a.e, {x: 0, y: 0, z: -14074, yaw: 2048});
    a.o.position.set(0, 0, -14074); a.o.rotation.y = a.e.yaw * Math.PI / 2048;
    a.r12Sub = 3; a.r12Clip = [1, 128]; a.r12Facing = 2048;
  }
  // STG16 800EF9BC case 3 (16/3), flag 0x46 set: over the actor table, id 0xE1 -> 0xE3 with t (0x830, 0, -0x1390) and
  // +0x1C6 (yaw) 0x800, id 0xE2 -> 0xE4 with t (0xCF0, 0, -0x940) and yaw 0x6E0 (0x800F1848..0x800F1864), ids 0xE5 /
  // 0xE6 +0x29 = 1 (in the update loop: their spawns are dormant, f14 bit 15). The room-object half: navRobjHidden. Its
  // copies 800B63DC +0x288 = +0x280, +0x298 = +0x290 are OPEN (no reader known).
  if (key === '16/3' && typeof evFlag === 'function' && evFlag(0x46)) {
    const mv = (id, x, z, yaw) => { a.id = a.e.id = id; a.e.x = x; a.e.y = 0; a.e.z = z; a.e.yaw = yaw; a.o.position.set(x, 0, z); a.o.rotation.y = yaw * Math.PI / 2048; };
    if (a.e.id === 0xE1) mv(0xE3, 0x830, -0x1390, 0x800);
    else if (a.e.id === 0xE2) mv(0xE4, 0xCF0, -0x940, 0x6E0);
    else if (a.e.id === 0xE5 || a.e.id === 0xE6) a.awake = true;
  }
}
// The stage modules' load switches (STGn 800EF9B4 and kin), per room record, on a room load (navSetRoom, not keep).
// STG12 case 5 (12/5): 800934E8(0x230, 0x1E0, 2) always; then with flag 0x26: Tyrant (0xB3) kill bit clear ->
// 800F23D4 = 1, set -> 800F23D4 = 2, 800934E8(0x230, 0x1E0, 1), MoveImage(rect 0x800EF8C4 = (800, 216, 32, 24) -> (800,
// 0xC0)) and the latch 800F23DC = 1 (the per-frame kill hook, events.js EV_HOOKS '12/5', does not run again). The
// actor half: navLoadActor. The windows' half (flags 0x1E..0x20, 0x94): navWin12Tex. 800F23D4 has no reader in
// STAGPROG or TEST.BIN's decompile (redb grep): kept as nav.s12d4, OPEN.
// The looping sections a load switch starts (80092D68 on the room object; catalog_view.js catLoopRun). Every handle
// comes off the disc stopped, so the other loops hold their stored pose until a restart (op 0x46 / 0x2A, a stage hook).
// VM tools/vm/hdl.js (handle 0 at F0 / 5 / 30 / 90, no flags): 16/0, 16/1, 16/2, 2/14, 3/14 running from F0; 2/5,
// 11/4 object 5, 17/1 object 5 and 9/1 stopped to F90; 11/4 object 4 from its op 0x46 (entry 4), 16/9 object 3 from
// hook 0 at t 34. 2/5: STG2 800EFAB0 case 5 restarts object 2 only with flag 0x6A (with three 800F194C steam emitters
// and 80080EEC(6, 2): navStage2Load); 9/1: navStage9Load.
const NAV_LOOP_LOAD = {'16/0': 'STG10_000_3', '16/1': 'STG10_069_3', '16/2': 'STG10_0D2_3',   // STG16 800EF9BC cases 0..2
  '2/14': 'STG2_567_3', '3/14': 'STG3_33A_3'};                                              // STG2 800EFAB0 / STG3 800EF9C0 case 0xE
function navStageLoad(r) {
  // the flags are the game's in game mode (gvmworker.js storyFlags; the flag box is the viewer's own): read from the box,
  // 13/4's chandelier hung again on every game-mode return after it was shot (flag 0x39 set in the game only, so the
  // three CLUT clears below were skipped; user 2026-11-05). Same fix as catalog_view.js flagOn (BUGS 19).
  const key = (r.stage | 0) + '/' + (r.room | 0), gm = typeof GVM !== 'undefined' && GVM.on,
        f = gm ? n => !!(GVM.sfl && (GVM.sfl[n >> 5] & (0x80000000 >>> (n & 31)))) : n => typeof evFlag === 'function' && evFlag(n);
  nav.robjLoad[key] = navRobjLoadSet(key, f);   // the load switch's room-object writes, flags as at the load
  if (typeof catLoopRun !== 'undefined' && catLoopRun) {
    if (NAV_LOOP_LOAD[key]) catLoopRun[NAV_LOOP_LOAD[key]] = true;
    if (key === '2/5' && f(0x6A)) catLoopRun.STG2_206_3 = true;
  }
  if ((r.stage | 0) === 2) navStage2Load(r.room | 0, f);
  // STG0 800EF958 room 2, flag 3: window 2's pane (0x3E0, 0x80, 0x1F, 0x7F) -> (0x3A0, 0x80) without its flag or height
  // (VM 0/2 3). Its actor edits (script-flag list 800B87F8: entries 0x11A..0x11C put actors 0..2 at z -1500) are OPEN.
  if (key === '0/2' && f(3)) vopRect(0x3E0, 0x80, 0x1F, 0x7F, 0x3A0, 0x80);
  // STG4 800EF948, flag 0x40. Room 4: (0x396, 0, 0x2A, 0x80) -> (0x396, 0x80) and the CLUT row (0x160, 0x1E1) -> (0x170,
  // 0x1E1) (VM 4/4 0x40). Room 5: (0x340, 0, 0x30, 0x80) -> (0x300, 0) and (0x1B0, 0x1E2) -> (0x1B0, 0x1E1); with kill
  // bits 99 set and 100 clear it also sets 0x40 again (8008FD9C; it is set already), calls 8008DB3C(0, 7) and edits
  // actor 100 (navLoadActor). Room 5 with flag 0x3F rewrites the room objects' frames (OPEN).
  if (key === '4/4' && f(0x40)) { vopRect(0x396, 0, 0x2A, 0x80, 0x396, 0x80); vopRect(0x160, 0x1E1, 0x10, 1, 0x170, 0x1E1); }
  if (key === '4/5' && f(0x40)) { vopRect(0x340, 0, 0x30, 0x80, 0x300, 0); vopRect(0x1B0, 0x1E2, 0x10, 1, 0x1B0, 0x1E1); }
  if ((r.stage | 0) === 3 && (r.room | 0) === 13) navStage3Load(f);
  // STG13 800EF97C case 4, flag 0x39 (the hanging object dropped before): 800F11BC's three ClearImages (gamevm.js)
  if (key === '13/4' && f(0x39) && typeof gvmStg13Clear === 'function') gvmStg13Clear();
  if ((r.stage | 0) === 9) navStage9Load(r, f);
  if ((r.stage | 0) === 17) navStage17Load(r.room | 0, f);
  // STG16 800EF9BC case 7, flag 0x49 (room 8's window 0): the rect at the module's +4 (0x800EF8C4: 0x35A, 0xC0, 0x1E,
  // 0x40) -> (0x280, 0) and (0x1F0, 0x1E0, 0x10, 1) -> (0x1F0, 0x1E1) (VM 16/7 0x49).
  if (key === '16/7' && f(0x49)) { vopRect(0x35A, 0xC0, 0x1E, 0x40, 0x280, 0); vopRect(0x1F0, 0x1E0, 0x10, 1, 0x1F0, 0x1E1); }
  // the same case: flag 0x44 set and 0x75 clear -> the arrival script 0x800F17CC (8008DC68(0, ..)): navTask167
  if (key === '16/7' && f(0x44) && !f(0x75) && !(typeof GVM !== 'undefined' && GVM.on)) {
    nav.t167 = {t0: GCLK.ticks, rm: r, s: 0}; nav.robjOver['16/7'] = {3: true, 4: false};
  }
  if (key === '16/9' && !f(0x41) && !(typeof GVM !== 'undefined' && GVM.on)) nav.t169 = {t0: GCLK.ticks, rm: r, s: 0};
  if (key === '17/1' && !f(0x73) && !(typeof GVM !== 'undefined' && GVM.on)) nav.t171 = {t0: GCLK.ticks, rm: r, s: 0};
  if (key === '6/0' && !f(0x89) && nav.walk && !navIntro60 && evData && !(typeof GVM !== 'undefined' && GVM.on)) navIntro60 = {back: evData.id, rm: r, s: 0};
  navBgm(r, f, true);
  if (key === '4/5') nav45.k = typeof evCond === 'function' && evCond(2, 99) && evCond(2, 100) ? 1 : 0;
  if (key === '15/2') nav15w.a8 = !(typeof evCond === 'function' && evCond(3, 0x1E)) || evCond(2, 0xD7) ? 1 : 0;
  if (key === '15/2') navMusLoadSet(r, !nav15w.a8);
  if (key === '3/11') { nav3b.k = f(0x85) && [0x51, 0x52, 0x53, 0x54].every(id => typeof evCond === 'function' && evCond(2, id)) ? 1 : 0; nav3b.t = -1; }
  if (key === '3/11') navMusLoadSet(r, f(0x85) && !nav3b.k);
  if (key === '3/16') { nav3b16.k = 0; nav.t316 = f(0x35) ? {s: 3, y: 3000, rm: r} : null; }
  if (key === '3/15' && typeof evCond === 'function' && evCond(3, 0x0D)) navFlagSet(0x8B);   // STG3 800EF9C0 case 0xF
  if (key === '14/0') navFlagSet(0x8E);                                                       // STG14 800EF93C case 0
  // stage module statics (0 in the module image): a new stage loads its module afresh
  if (nav.modStage !== (r.stage | 0)) { nav.modStage = r.stage | 0; nav0.l68 = 0; nav7.c74 = 0; }
  // STG0 800EF958 room 2, the music: flag 0x23 clear -> 0x80063608 != 0 ? 80012914([0x80063608]), 0x80063608 = 0,
  // SsSeqSetVol(handle 0, 70, 70) + SsSeqPlay(handle 0, 1, 3); set -> the same stop, 0x80063608 = 1, 80012720(1).
  // Room 4: item bit 0x4E (bank 0x80063730) set -> 800F1E68 = 1 and no music call (a door keeps what plays); else the
  // stop, 0x80063608 = 0, 80012720(0). Room 6 is NAV_BGM's.
  if (key === '0/2') navMusOps(r, f(0x23) ? [['stopm'], ['m608', 1], ['play', 1]] : [['stopm'], ['m608', 0], ['vol', 0, 70, 3]]);
  if (key === '0/4') {
    if (typeof evCond === 'function' && evCond(3, 0x4E)) { nav0.l68 = 1; navMusOps(r, []); }
    else navMusOps(r, [['stopm'], ['m608', 0], ['play', 0]]);
  }
  // STG7 800EF95C case 1: flag 0x2B clear -> 800F0F74 = 0x78 (the frame switch's sound timer)
  if (key === '7/1' && !f(0x2B)) nav7.c74 = 0x78;
  // STG12 800EF9B4 case 8: 8001FADC(16, the music VAB 0x8006360A, 0, 0, 60, 0x7F, 10, 10) keys voice 16 (the room's hum,
  // its volume follows the player: navStage12Room8); no music call. 800F25C8 = 0 (OPEN: its reader is not traced).
  if (key === '12/8') navMusOps(r, [['keyv', 16, 0, 0, 60, 0x7F, 10, 10]]);
  if (key === '15/1') {
    nav15.a = {t: 0, i: 0}; nav15.b = {t: 0, i: 0};
    if (f(0xA5)) { vopClut(0x280, 0x85, 2); vopClut(0x280, 0x82, 2); }
  }
  if ((r.stage | 0) === 11) navStage11Load(r, f);
  navWinLoad(r, f);
  // STG12 800EF9B4 case 8: 800F25C6 = 0 (the cycle below). Case 6 with flag 0x8A: MoveImage((0x32C, 0x58, 0x10, 0x70) ->
  // (0x31C, 0x58)) and ((0x200, 0x1E0, 0x10, 1) -> (0x200, 0x1E1)) - the same two moves room script 12/6 entry 2 makes
  // (op 0x21). Its room-object handle edits (table 800F23D8) are not here (OPEN).
  if (key === '12/8') nav.s12c6 = 0;
  if (key === '12/6' && f(0x8A)) { vopRect(0x32C, 0x58, 0x10, 0x70, 0x31C, 0x58); vopRect(0x200, 0x1E0, 0x10, 1, 0x200, 0x1E1); }
  if (key === '12/5') {
    nav.s12d4 = 0;
    vopClut(0x230, 0x1E0, 2);
    if (f(0x26)) {
      if (!(typeof evCond === 'function' && evCond(2, 0xB3))) nav.s12d4 = 1;
      else {
        nav.s12d4 = 2;
        vopClut(0x230, 0x1E0, 1);
        vopMove(0);
        r._hk = {t: 0, done: {k179: -1}};
      }
    }
  }
}
// STG2's VRAM work. The module's statics: 800F2F9C (c, char), 800F2F9D (d, char), 800F2F9E (e, byte timer), 800F2FA0
// (a, u16 timer), 800F2FA2 (b2). They live in the module, so a room that does not reset them (14) keeps the last room's.
// Load switch 800EFAB0 (800EDE98 is the same body for rooms 4..10, unreferenced): the VRAM part and the counter resets.
// Also here: the 800F194C steam emitters (5; 7 via 800F2034, fx.js rfxSteamStart) and room 5's load sound 6/2.
// Not VRAM, not here (OPEN): the room-object handle edits (rooms 4, 6, 16), 80092D68 object restarts (5, 14; catLoopRun),
// other sounds, the count A/B writes (navStageFrame's w), scripts 8008DB3C / 8008DC68.
const nav2 = {c: 0, d: 0, e: 0, a: 0, b2: 0};
const s8 = v => v << 24 >> 24;
function navStage2Load(room, f) {
  const Z = nav2, it = n => typeof evCond === 'function' && evCond(3, n);
  switch (room) {
    case 4:
      if (f(0x67)) for (const x of [0x220, 0x1C0, 0x1D0, 0x1F0, 0x210, 0x230, 0x200, 0x1E0]) vopClut(x, 0x1E0, 1);
      break;
    case 5:
      if (f(0x6A)) {
        vopRect(0x36E, 0x80, 0x12, 0x80, 0x38E, 0x80); vopRect(0x150, 0x1E1, 0x10, 1, 400, 0x1E0); vopClut(0x230, 0x1E0, 2);
        if (typeof rfxSteamStart === 'function') rfxSteamStart(5);   // the three 800F194C
        if (typeof sndSe === 'function') sndSe(6, 2, 0x7f, 0x7f);    // 80080EEC(6, 2, 0x7F, 0x7F), viewer mode (sndSe checks)
      }
      break;
    case 6: Z.c = 0; Z.e = 0; if (f(0x69)) vopClut(0x140, 0x1E0, 2); break;
    case 7:
      Z.c = 1; Z.b2 = 0;
      if (f(0x6A)) {
        vopRect(0x2D4, 0x40, 0x14, 0x40, 0x2DC, 0xC0); vopRect(0x150, 0x1E0, 0x10, 1, 0x210, 0x1E2);
        vopRect(0x2CE, 0x80, 0x14, 0x40, 0x2EC, 0); vopRect(0x140, 0x1E2, 0x10, 1, 0x1B0, 0x1E1);
        Z.b2 = 1; if (typeof rfxSteamStart === 'function') rfxSteamStart(7);   // 800F2034: four emitters, the latch
      }
      break;
    case 8:
      Z.e = 0; Z.c = 0;
      if (it(0x40)) { vopRect(0x2F0, 0, 10, 0x40, 0x3F6, 0x40); vopRect(0x1B0, 0x1E1, 0x10, 1, 0x1B0, 0x1E0); }   // 800F18C8
      break;
    case 9: Z.c = 0; Z.e = 0; break;
    case 10: Z.c = 0; Z.e = 0; if (f(0x71)) vopClut(0x2C0, 200, 3); break;
    case 11: Z.e = 0; Z.c = 0; break;
    case 13: Z.e = 0; Z.c = 0; if (!f(0x70) && f(0x6F)) vopClut(0x1B0, 0x1E0, 2); break;
    case 15:
      Z.e = 0; Z.c = 0; Z.a = 0; Z.d = 0;
      if (f(0x6F)) { vopRect(0x360, 0x90, 0x1A, 0x38, 0x360, 0x58); vopRect(0x170, 0x1E0, 0x10, 1, 0x170, 0x1E1); }
      break;
    case 16: Z.c = 0; if (!f(0x72)) { Z.e = 0; Z.a = 0; } break;
  }
}
// 800F2E18: room 14's (frames, n) byte pairs, 0xFF ends (read from the VM: tools/vm/vramlog.js 2/14 @800f2e18)
const NAV2_E18 = [0x1A, 1, 0x14, 2, 0x0F, 3, 0x0B, 4, 8, 5, 6, 6, 5, 7, 4, 8, 5, 7, 6, 6, 8, 5, 0x0B, 4, 0x0F, 3, 0x14, 2, 0xFF, 0];
// VM 2/14 (flag 0x70): n 2 at f0, 3 at f20, 4 at f35 - the port gives the same from c = e = 0.
// STG9's VRAM work. 800F0ED8 (s9, s16) is the palette state: load case 3 sets -1, then with flag 6 sets 2 and calls
// 800F0A38(2) = 800934E8(0x300, 0xF8, n) (+ (0x300, 0xFC, 1) when n == 1); per frame in room 3, 800F0A84: s >= 0 ->
// 800934E8(0x300, 0xFC, s), s = s == 2 ? 3 : 2. Hook 0 (800F0974, op 0x1F [0] in 9/3 entry 2) sets s = 2 and calls
// 800F0A38(2). VM (tools/vm/vramlog.js 9/3 40 6): (0x300, 0xF8, 2) before arrival, then (0x300, 0xFC) 2, 3, 2, ...
// from frame 0; no calls without flag 6. Load case 1 with flag 6: MoveImage((0x2C0, 0, 0x40, 0x100) -> (0x300, 0)) and
// ((0x200, 0x1E3, 16, 1) -> (0x200, 0x1E2)) (VM 9/1 6: the same two). Not VRAM, not here (OPEN): case 1's flag 5 /
// 80092D68 / 8008DB3C(0, 0) and sound 6/1, case 3's sound and 8008DB3C(0, 8), case 0/2's 800EFE28 / 800F0CC0 state
// and the flags 0x3D / kill bits 0x82..0x85 gate, sounds. redb's STG10 800EF238 / 800EF284 and STG11 800EE238 /
// 800EE284 are these two functions again: a STGn record below the header 0x800EF8C0 reads the previous module's bytes.
// Room 2's windows (flags 0x17, 0x18): STG_WIN '9/2' (load case 2 moves the set ones; the shot: navWin12Shot).
// STG3 room 13: the lights coming on. Statics 800F14D4 (s, the step) and 800F14D6 (d, a countdown). Load 800EF9C0 case
// 0xD: flag 0x7A clear -> s = d = 0; set -> the lit rows (nav3rows(0)) and s = 100. Per frame 800F00E4 (from 800F027C
// case 0xD): while flag 0x7A is set and s < 100 it steps 0..5, flipping between the lit (0) and dark (1) rows
// 4, 6, 3, 3 and 1 frames; otherwise it writes the room's light (800AB83C+0x24 = 2 / 3, 800B63E4+0x3C and +0x44 =
// 0x18E0 / 0x1C20 for flag 0x7A clear / set; OPEN, the viewer has no such light). VM 3/13 0x7A: the three load moves;
// without 0x7A no VRAM call in 10 frames. The flicker itself needs the flag set mid-room (not VM-run).
const nav3 = {s: 0, d: 0, vw: false};   // vw: the viewer-mode lit rows are on (navStage3Frame)
// 800EFFA8(p): three row copies (p = 0 lit, else dark), then returns d and decrements it.
function nav3rows(p) {
  vopRect(0x140, p ? 0x1E1 : 0x1E2, 0x100, 1, 0x140, 0x1E0);
  vopRect(0x280, p ? 0xFB : 0xFC, 0x80, 1, 0x280, 0xFA);
  vopRect(0x280, p ? 0xFE : 0xFF, 0x30, 1, 0x280, 0xFD);
  return (nav3.d--) << 16 >> 16;
}
// STG3 800F027C case 0xB (3/11) past the count: the module statics 800F1484 (k, the music latch) and 800F1488 (t, a
// frame count, -1 = off). Load 800EF9C0 case 0xB: k = 0, t = -1; with 0x85 set it also sets flag 0xB8, writes the room
// object's handles (CAT_LOAD_POSE) and C 8, then kill bits 0x51..0x54 all set -> k = 1, else 80012914(0) +
// 0x80063608 = 1 + 80012720(1) (OPEN here: the arrival music is models/music.json's, measured without flags). The
// trigger: 80092D68(0x800A9300) (the one-shot STG3_269_3), C 8, flag 0x85, 800738B0(0xFF, 0xFF, 0x16, 9), 80012914(0),
// 0x80063608 = 1, 80012720(1) (the battle sequence), k = t = 0. Every frame after it: k == 0 and kill bits 0x51..0x54
// (bank 0x800636F0) -> 80012914([0x80063608]), 0x80063608 = 0, 80012720(0), k = 1; t >= 0 -> t + 1, at 0x14 flag 0xB8,
// at 0x24 and 0x2B 800738B0 + bank 6 sound 4, t = -1 after 0x2B. VM (tools/vm/stgcue.js 3/11 90, WALK_AT=10 WALK=20):
// the trigger on f11 (restart, flag 133, rumble, music 1), flag 184 on f30, rumble + sound 4 on f46 and f53.
// STG3_269_3's leads (22 / 6) come from the HMD control table (models/RESTART_LEADS.json), not a VM run.
const nav3b = {k: 0, t: -1};
const navKilled = id => (typeof evCond === 'function' && evCond(2, id)) || (typeof evActors !== 'undefined' && evActors.some(a => a.id === id && a.dead));
function navStage3Room11(trig) {
  const Z = nav3b, rum = () => { if (typeof padRumble === 'function') padRumble(0xff, 0xff, 0x16, 9); };
  if (trig) {
    if (typeof catPlayOnce === 'function') catPlayOnce('STG3_269_3');
    navFlagSet(0x85); rum();
    if (typeof sndMusicSwap === 'function') sndMusicSwap(0, 1, 1);
    Z.k = 0; Z.t = 0;
  }
  if (Z.k === 0 && [0x51, 0x52, 0x53, 0x54].every(navKilled)) { if (typeof sndMusicSwap === 'function') sndMusicSwap(-1, 0, 0); Z.k = 1; }
  if (Z.t >= 0) {
    Z.t++;
    if (Z.t === 0x14) navFlagSet(0xB8);
    if (Z.t === 0x24 || Z.t === 0x2B) { rum(); if (typeof sndSe === 'function') sndSe(6, 4, 0x7f, 0x7f); }
    if (Z.t === 0x2B) Z.t = -1;
  }
}
// The stages' battle-music latches (a module static each, 0 in the module image, so a fresh stage starts at 0; every
// room below sets it at its load). The load: the room's flag clear -> s = 2 (B.flag) or s = 0 (B.gate: the room has no
// per-frame start, 11/7) with the normal music; item bit B.item clear (bank 0x80063730) or the kills done -> s = 1 with
// the normal music; else s = 0 with the battle music: 80012914(0), 0x80063608 = 1, 80012720(1). The normal music is
// each module's own copy of one function (STG3 800EFED0, STG9 800EFE28, STG11 800F017C, STG15 800F0050): 0x80063608
// != 0 or the loaded music 0x8006360C != 800902E4(stage, room) -> 0x80063608 = 0, 80012720(0). models/music.json was
// measured with no flags, so the load's choice replaces it (nav.musLoad, read by sound.js sndSync). Per frame: s == 0
// (and B.gate set) and the kills done -> 80012914(stop) (-1 = the index in 0x80063608), 0x80063608 = 0, 80012720(0),
// s = 1; s == 2 and the flag set -> 80012914(stop2), 0x80063608 = 1, 80012720(1), s = 0. live: 800865D8 (actors with
// behaviour < 0x32, kill bit clear and health > 0) == 0 stands for the kills; at the load that is the chosen spawn
// group's enemies whose kill bit is clear (80074B14 skips the others: navLiveLoad). 3/11 and 15/2 have their own
// (navStage3Room11 / navStage15Room2); 3/14's load always plays the battle music (music.json has it); 3/16's latch is
// 3/11's static, zeroed at the load (nav3b16). The 80012720 calls Ghidra shows without an argument take a0 = 1 (redb
// dis STG11 800EFC08 / 800EFE3C / 800F1418 / 800F1620, STG15 800EFCA0 / 800EFFAC).
//   3/12  STG3 800F027C case 0xC (s 800F1484; load 800EF9C0 case 0xC): kills 0x55, 0x56, stop 1
//   9/0   STG9 800F0540 case 0 (s 800F0CC0; load 800EF99C): live, stop -1
//   9/2   STG9 800F0540 case 2: kills 0x82..0x85, stop -1; flag 0x3D, stop2 0
//   11/2  STG11 800F0FF0 case 2 (s 800F2410; load 800EF994 case 2): kills 0x97, 0x98, stop 1; flag 0xB0, stop2 0
//   11/4  STG11 800F0FF0 case 4 (load case 4): kill 0x9B, stop 1; flag 0x47, stop2 -1
//   11/7  STG11 800F0FF0 case 7 (load case 7): gate 0xB3, kill 0xA0, stop 1
//   15/1  STG15 800F081C room 1 (s 800F17A8; load 800EF94C room 1): item 0x1E, kill 0xD6, stop 1
//   15/3  STG15 800F081C room 3 (load room 3): kill 0xD8, stop 1 (per frame: 80089AC0(0xD8)'s actor with health <= 0)
//   0/6   STG0 800F09A4 room 6 (s 800F1E6C; load 800EF958 room 6): kills 0x1F..0x21, stop -1
//   7/2   STG7 800EFC28 room 2 (s 800F0A60; load 800EF95C case 2): kills 0x6D, 0x6E; its done swap is [0, 1, 1]:
//         80012914(0), 0x80063608 = 1, 80012720(1) (the second sequence comes once both are dead). Load: both dead ->
//         0x80063608 = 1, 80012720(1) (a0 = 1 from the branch delay slot, redb dis STG7 800EFA68), s = 1; else
//         0x80063608 = (flag 0x3E clear), 80012720(the same), s = 0 - neither stops anything first
//   8/0   STG8 800F0844 case 0 -> 800F07B8 while s == 0 (s 800F19A8; load 800EF9EC room 0): kills 0x72..0x75 -> 80012914(
//         0x80063608), 0x80063608 = 0, 80012720(0), s = 1. Load: all four dead -> s = 1 + the normal music (800EFEE8);
//         else flag 0x2A (the door to 8/1 unlocked) -> the battle music, s = 0; else the normal music, s = 0
const NAV_BGM = {
  '0/6': {kills: [0x1F, 0x20, 0x21], stop: -1},
  '7/2': {kills: [0x6D, 0x6E], swap: [0, 1, 1], load: (f, done) => done ? {s: 1, ops: [['m608', 1], ['play', 1]]} : {s: 0, ops: f(0x3E) ? [['m608', 0], ['play', 0]] : [['m608', 1], ['play', 1]]}},
  '3/12': {kills: [0x55, 0x56], stop: 1},
  '9/0': {live: true, stop: -1},
  '9/2': {kills: [0x82, 0x83, 0x84, 0x85], stop: -1, flag: 0x3D, stop2: 0},
  '11/2': {kills: [0x97, 0x98], stop: 1, flag: 0xB0, stop2: 0},
  '11/4': {kills: [0x9B], stop: 1, flag: 0x47, stop2: -1},
  '11/7': {kills: [0xA0], stop: 1, gate: 0xB3},
  '15/1': {kills: [0xD6], stop: 1, item: 0x1E},
  '15/3': {kills: [0xD8], stop: 1},
  '8/0': {kills: [0x72, 0x73, 0x74, 0x75], stop: -1, load: (f, done) => ({s: done ? 1 : 0, ops: !done && f(0x2A) ? NAV_MUS_BATTLE : NAV_MUS_NORMAL})},
};
const navBgmS = {};
function navBgmDone(r, B, load) {
  if (!B.live) return B.kills.every(id => load ? typeof evCond === 'function' && evCond(2, id) : navKilled(id));
  if (load) return navLiveLoad(r) === 0;
  return typeof evActors !== 'undefined' && !evActors.some(a => a.rm === r && a.e && a.e.behaviour < 0x32 && !a.dead && !navKilled(a.id));
}
// 800865D8 at the load (evActors is built after navStageLoad): the group 8007467C picks, its spawns with behaviour < 0x32
// whose kill bit is clear
function navLiveLoad(r) {
  const gs = r.spawn_groups || [];
  const L = gs.length ? gs[typeof plPick === 'function' ? plPick(r) : 0].spawns || [] : r.spawns || [];   // 8007467C, once per load
  return L.filter(e => (e.behaviour | 0) < 0x32 && !(typeof evCond === 'function' && evCond(2, e.id))).length;
}
// the load's music for sound.js (gvmworker.js sndOps): battle = 80012914(0), 0x80063608 = 1, 80012720(1) (every NAV_BGM
// room's load, 3/11, 15/2); else the module's normal music
const NAV_MUS_BATTLE = [['stop', 0], ['m608', 1], ['play', 1]], NAV_MUS_NORMAL = [['normal', 0, 0]];
function navMusLoadSet(r, battle) { navMusOps(r, battle ? NAV_MUS_BATTLE : NAV_MUS_NORMAL); }
// any other load's calls; play / m608 are for the panel only
function navMusOps(r, ops) {
  const play = [], m = {v: 0};
  for (const o of ops) {
    if (o[0] === 'play' || o[0] === 'normal' || o[0] === 'vol') { if (!play.includes(o[1] | 0)) play.push(o[1] | 0); if (o[0] === 'normal') m.v = o[2] | 0; }
    else if (o[0] === 'm608') m.v = o[1] | 0;
  }
  nav.musLoad = {key: (r.stage | 0) + '/' + (r.room | 0), play, m608: m.v, ops};
}
function navMusicLoad(k) { const m = nav.musLoad; return m && m.key === k ? m : null; }
function navBgm(r, f, load) {
  const key = (r.stage | 0) + '/' + (r.room | 0), B = NAV_BGM[key];
  if (!B) return;
  const swap = (stop, m608, i) => { if (typeof sndMusicSwap === 'function') sndMusicSwap(stop, m608, i); };
  if (load) {
    if (B.load) { const L = B.load(f, navBgmDone(r, B, true)); navBgmS[key] = L.s; navMusOps(r, L.ops); return; }
    const fl = B.flag !== undefined && !f(B.flag), gt = B.gate !== undefined && !f(B.gate);
    const it = B.item !== undefined && !(typeof evCond === 'function' && evCond(3, B.item)), done = navBgmDone(r, B, true);
    navBgmS[key] = fl ? 2 : gt ? 0 : it || done ? 1 : 0;
    navMusLoadSet(r, !fl && !gt && !it && !done);
    return;
  }
  const s = navBgmS[key] | 0;
  if (s === 0 && (B.gate === undefined || f(B.gate)) && navBgmDone(r, B, false)) { const w = B.swap || [B.stop, 0, 0]; swap(w[0], w[1], w[2]); navBgmS[key] = 1; }
  else if (s === 2 && f(B.flag)) { swap(B.stop2, 1, 1); navBgmS[key] = 0; }
}
// STG4 800EFD44 room 5 (per frame): flag 0x40 set and 0x5F clear -> 800F01F4 (object-list debris with 800EFF8C: OPEN),
// 800738B0(0xFF, 0xFF, 0x16, 9) and flag 0x5F; 800F0478 == 0 and kill bits 99 and 100 -> 80012914(0) (the music stops,
// nothing starts) and 800F0478 = 1; both kill bits and 0xA0 clear -> flag 0xA0. Load 800EF948 room 5: 800F0478 = both
// kill bits (its flag 0x40 moves are navStageLoad's; the entry 7 / actor 100 edit and entry 1 are OPEN).
const nav45 = {k: 0};
function navStage4Room5(f) {
  if (f(0x40) && !f(0x5F)) { if (typeof padRumble === 'function') padRumble(0xff, 0xff, 0x16, 9); navFlagSet(0x5F); }
  const both = navKilled(99) && navKilled(100);
  if (!nav45.k && both) { if (typeof sndMusicSwap === 'function') sndMusicSwap(0, 0, -1); nav45.k = 1; }
  if (both && !f(0xA0)) navFlagSet(0xA0);
}
// Stage switches that start a room-script entry from code on a condition (8008DB3C; the load-time ones: events.js
// EV_HOOKS init). The flag is the latch, as in the game: it is set with the start, so each runs once.
//   2/3   STG2 800F0520 case 3: 8007C740(800F2E44 (6000, 7500), 800F2E54 (3000, 7500), player) < 0 (z < 7500) and flag
//         0x91 clear -> 8008FD9C(0x91) + entry 2 (the script sets 0x91 too)
//   2/13  case 0xD: item bit 0x3C and 8007C740(800F2EF4 (-3000, -4000), 800F2EE4 (-3000, 0), player) >= 0 (x >= -3000):
//         flag 0x86 clear -> 0xA8 clear: 0xA8 + entry 2; 0x86 set -> 0x8E clear: 0xA9 + entry 6; 0x8E set: 0xAA +
//         entry 10
//   2/14  case 0xE: item bit 0x3C -> flag 0xAB (no entry)
//   3/15  STG3 800F027C case 0xF: item bit 0x0D (the pickup zone id 13) and flag 0x8B clear -> entry 1 + 0x8B. The load
//         (800EF9C0 case 0xF) sets 0x8B when the bit is already set, so only a take in the room starts it (navStageLoad)
//   7/0   STG7 800EFC28 case 0: flag 0x95 clear and 8007C740(800F0DE4 (9600, -2000), 800F0DF4 (7300, -2000), player)
//         >= 0 (z >= -2000) -> entry 3 + 0x95
//   16/6  STG16 800F0874 case 6: flag 0xA4 set -> entry 6 when the module counter 800F1870 % 30 == 0, counter + 1; then
//         0xA4 set and 0x46 clear -> 0x46 (16/3's object swap and actor move read it). Entry 6 = 5D[4] 03: op 0x5D
//         (8008C5D8) on spawn id 4 (80089AC0 matches +0x850): the yaw from the actor to the player (8008A654: ratan2(dx,
//         dz) + 0x800) minus +0x1C6, wrapped to -0x800..0x7FF; only when within +-0x1FF, +0x1C6 += d / n and d -= d / n
//         for n = 15 .. 1 (C division), the first step on the start frame. The counter is module data, 0 on each STAGPROG
//         load (a new stage). The viewer's +0x1C6 for an actor without an AI port is its mesh yaw (evActor / actorSet).
// The player tests need play mode (evPlayer); the item ones also run in viewer mode, where an item is taken.
const nav166 = {st: -1, c: 0};
function navTurn5D(a, p) {   // op 0x5D step 0 (a = viewer actor, p = the player marker)
  const F = a.f1c6 != null ? a.f1c6 : (a.e.yaw & 0xfff);
  const t = (Math.round(Math.atan2(p.x - a.o.position.x, p.z - a.o.position.z) * 2048 / Math.PI) + 0x800) & 0xfff;
  let d = (t - F) & 0xfff; if (d > 0x7ff) d -= 0x1000;
  if (d < -0x1ff || d > 0x1ff) return;
  a.f1c6 = F; a.turn5D = {d, n: 15}; navTurn5DStep(a);
}
function navTurn5DStep(a) {
  const T = a.turn5D; if (!T) return;
  const q = Math.trunc(T.d / T.n);
  a.f1c6 = (a.f1c6 + q) & 0xfff; T.d -= q; T.n--;
  a.o.rotation.y = a.f1c6 * Math.PI / 2048;
  if (T.n <= 0) a.turn5D = null;
}
function navStageStarts(r, f) {
  const key = (r.stage | 0) + '/' + (r.room | 0);
  const p = typeof play !== 'undefined' && play.on && typeof evPlayer !== 'undefined' && evPlayer;
  if (nav166.st !== (r.stage | 0)) { nav166.st = r.stage | 0; nav166.c = 0; }
  if (typeof evActors !== 'undefined') for (const a of evActors) if (a.turn5D && a.rm === r) navTurn5DStep(a);
  if (key === '16/6') {
    if (!f(0xA4)) return;
    if (nav166.c % 30 === 0 && p) {
      const a = evActors.find(a => a.rm === r && a.e && a.e.id === 4 && a.gi === (r._gi || 0) && !a.meta.id.startsWith('ITEM'));
      if (a && !a.turn5D) navTurn5D(a, p);
    }
    nav166.c++;
    if (!f(0x46)) navFlagSet(0x46);
    return;
  }
  const item = id => typeof evCond === 'function' && evCond(3, id);
  const go = (flag, n) => { navFlagSet(flag); if (typeof evRunEntryTimed === 'function') evRunEntryTimed(r, n); };
  if (key === '2/3') { if (p && !f(0x91) && n12side([6000, 7500], [3000, 7500], p.x | 0, p.z | 0) < 0) go(0x91, 2); }
  else if (key === '2/13') {
    if (!(p && item(0x3C) && n12side([-3000, -4000], [-3000, 0], p.x | 0, p.z | 0) >= 0)) return;
    if (!f(0x86)) { if (!f(0xA8)) go(0xA8, 2); }
    else if (!f(0x8E)) { if (!f(0xA9)) go(0xA9, 6); }
    else if (!f(0xAA)) go(0xAA, 10);
  }
  else if (key === '2/14') { if (item(0x3C)) navFlagSet(0xAB); }
  else if (key === '3/15') { if (!f(0x8B) && item(0x0D)) go(0x8B, 1); }
  else if (key === '7/0') { if (p && !f(0x95) && n12side([9600, -2000], [7300, -2000], p.x | 0, p.z | 0) >= 0) go(0x95, 3); }
}
// STG8 800F0844 room 3 (per frame): flag 0x29 clear and item bit 0x2E (bank 0x80063730: the item in 8/3) set ->
// 8008FDC4 clears kill bits 0x77, 0x78, 0x79 (8/1's three enemies come back) and flag 0x29. Kill bits live in the flags
// box as "2:<id>". Room 2's case (0x800A89CC, the player's y, = s16 0x800B507A while 0x800AF87A != 0, else 0) is
// OPEN: viewer mode keeps no player y.
function navStage8Room3(f) {
  if (f(0x29) || !(typeof evCond === 'function' && evCond(3, 0x2E))) return;
  const el = $('evFlags');
  if (el) el.value = el.value.split(/[ ,]+/).filter(s => s && !['2:119', '2:120', '2:121'].includes(s)).join(' ');
  navFlagSet(0x29);
}
// STG15 800F081C room 2: actor 0's behaviour +0x315 == 0x16 (the Tyrant, spawn 215), its +0x29 clear and item bit 0x1E
// (bank 0x80063730) set -> 800F0788 once (latch 800F1930, cleared while the bit is clear): +0x29 = 1, bank 6 sound 5,
// 800738B0(0xFF, 0xFF, 0x16, 9), 80012914(0) + 0x80063608 = 1 + 80012720(1), 800F17A8 = 0. Then 800F17A8 == 0 and actor
// 0's health +0x31E < 1 -> 80012914(1), 0x80063608 = 0, 80012720(0), 800F17A8 = 1. Load 800EF94C (room 2): 800F17A8 = 1
// when the bit is clear or kill bit 0xD7 is set, else 0 with the battle music (OPEN here: the arrival music is
// music.json's). VM (tools/vm/stgcue.js 15/2 30, TAKE_AT=20 TAKE=30 ACT=1): +0x29 0 and +0x315 22 until the take, then
// sound 6/5, the rumble, music 1 and +0x29 = 1 on f20. rec16.js folds +0x29 into Visible (its sub 0xF shows the actor
// once the bit is set); navStageFrame runs before r16Tick, as the stage code saw +0x29 still clear.
const nav15w = {a8: 1, w: 0};
function navStage15Room2(r) {
  // actor 0: the room's first spawn that is not an item (events.js lists items in evActors as behaviour 0x1000 | type)
  const Z = nav15w, v = typeof evActors !== 'undefined' && evActors.find(a => a.rm === r && a.e && a.e.behaviour < 0x1000), A = v && v.r16;
  const item = typeof evCond === 'function' && evCond(3, 0x1E);
  if (A && v.e.behaviour === 0x16 && !A.Visible && item) {
    if (!Z.w) {
      if (typeof sndSe === 'function') sndSe(6, 5, 0x7f, 0x7f);
      if (typeof padRumble === 'function') padRumble(0xff, 0xff, 0x16, 9);
      if (typeof sndMusicSwap === 'function') sndMusicSwap(0, 1, 1);
      Z.a8 = 0; Z.w = 1;
    }
  } else if (!item) Z.w = 0;
  if (Z.a8 === 0 && A && A.Health < 1) { if (typeof sndMusicSwap === 'function') sndMusicSwap(1, 0, 0); Z.a8 = 1; }
}
// STG3 800F027C case 0x10 (3/16), the music half: 800F1484 != 0 and kill bit 0x5D -> 80012914([0x80063608]) alone,
// 800F1484 = 0. The load (800EF9C0 case 0x10) zeroes 800F1484 on every path; the Licker's drop sets it (script command
// STG3 800F062C, run by the task 800F148C that this switch starts in its zone: navStage3Room16 / navTask316).
// The trigger, the same case: flag 0x35 clear, 8007C740(800F1494, 800F14A4, player x, z) >= 0 (the line (3000, 3400) ->
// (0, 3400): 3000 * (z - 3400), so z >= 3400) and 8008DC68(1, 800F148C) gets a task slot -> flag 0x35. The task's script:
// 0x1F (the module's command 0 = 800F062C, table 800F14B4), 3 (the end). 800F062C, one call a frame (state = the
// thread's +4 short): 0 -> actor 0 +0x29 = 1, +10 = 600, state 1, then as 1; 1 -> 0x800A949C (object 2's y) += 600 and
// 0x800A9480 = 0; at >= 3000: y = 3000, state 2, 80080EEC(6, 2, 0x7F, 0x7F) (bank 6 sound 2), 800738B0(0xFF, 0xFF, 0x16,
// 9), 0x80063608 = 0, 80012720(0), 800F1484 = 1; 2 -> 80080BC0(actor 0, 0x13, +0x85E) (sub-state 0x13, the scripted drop
// as in 2/9), +0x316 = 1, the script goes on (and ends). The first call is taken as the frame after the start, as
// navTask29's counts were measured (VM r29disk.js); 3/16 itself is not measured: OPEN.
const nav3b16 = {k: 0};
function navStage3Room16(r, f) {
  const p = typeof evPlayer !== 'undefined' && evPlayer;
  if (!f(0x35) && p && (Math.imul(3000, (p.z | 0) - 3400) | 0) >= 0 && !nav.t316) { navFlagSet(0x35); nav.t316 = {t0: GCLK.ticks, rm: r, s: 0, y: 0}; }
  if (nav3b16.k && navKilled(0x5D)) { if (typeof sndMusicSwap === 'function') sndMusicSwap(-1, 0, -1); nav3b16.k = 0; }
}
function navTask316() {
  const T = nav.t316; if (!T || T.s > 2) return;
  if (typeof evData === 'undefined' || !evData || !navRooms(evData).includes(T.rm)) { nav.t316 = null; return; }
  const v = typeof evActors !== 'undefined' && evActors.find(a => a.e && a.e.id === 0x5D && a.rm === T.rm);
  let moved = false;
  while (T.s <= 2 && (T.k = (T.k | 0)) < GCLK.ticks - T.t0) {
    T.k++;
    if (T.s === 2) {
      if (v && v.r0d) { v.r0d.PendingSubState = 0x13; v.r0d.Flag862 = 0; v.r0d.Mode = 1; }
      T.s = 3; break;
    }
    if (T.s === 0) { if (v) { v.awake = true; v.o.visible = true; v.mesh.material.transparent = false; v.mesh.material.opacity = 1; } T.s = 1; }
    T.y += 600; moved = true;
    if (T.y > 2999) {
      T.y = 3000; T.s = 2;
      if (typeof sndSe === 'function') sndSe(6, 2, 0x7f, 0x7f);
      if (typeof padRumble === 'function') padRumble(0xff, 0xff, 0x16, 9);
      if (typeof sndMusic === 'function') sndMusic(0, 0);
      nav3b16.k = 1;
    }
  }
  if (moved && typeof cur !== 'undefined' && cur && cur.kind === 'cat' && typeof catShowFrame === 'function') catShowFrame();
}
// STG0 800F09A4 (per frame), its sound part. Room 4: flag 0x28 set every frame; flag 4 set -> once (800F1E68 == 0)
// 80012914([0x80063608]) and 800F1E68 = 1, nothing else; flag 4 clear -> 800F0DA4(0): every 4th frame (0x800635A0 & 3),
// handle 0 >= 0 -> SsSeqSetVol(handle 0, l, r) by the distance from (-2950, 0, 5400) (gvmworker.js sndPosLR).
// Room 2: 0x80063608 == 1 and 800F1E68 == -1 (set by the last step of script command 800F0E98, the ambush) -> actors
// 0..2 (+0x31E < 1) all down: 800F1E68 = -2, 80012324(1, 0x100) (the fade); then 800124F0() == 0 -> 80012914(1),
// 0x80063608 = 0, 80012720(0) (the worker waits: gvmworker.js snd.fade). OPEN: 800F0E98 itself (the ambush: actors,
// voice 16, camera, 80012914(0) + battle music), the zone triggers (flags 7..10 -> 800F0868), flag 0x23's per-frame
// write 0xD00 to 800B63DC +200. A missing actor slot counts as down (its health word is taken as 0: not measured).
const nav0 = {l68: 0};
function navStage0Frame(r, f) {
  const Z = nav0, room = r.room | 0;
  if (room === 4) {
    if (!f(0x28)) navFlagSet(0x28);
    if (f(4)) { if (Z.l68 === 0) { if (typeof sndMusicSwap === 'function') sndMusicSwap(-1, 0, -1); Z.l68 = 1; } return; }
    if ((GCLK.ticks & 3) === 0 && typeof sndPos === 'function') sndPos({op: 'seqvol', i: 0, at: [-2950, 0, 5400]});
  } else if (room === 2 && Z.l68 === -1 && typeof SND !== 'undefined' && SND.m608 === 1) {
    const A = typeof evActors !== 'undefined' ? evActors.filter(a => a.rm === r && a.e && a.e.behaviour < 0x1000).slice(0, 3) : [];
    if (A.filter(a => a.dead || navKilled(a.id)).length + (3 - A.length) > 2) { Z.l68 = -2; if (typeof sndFade === 'function') sndFade(1, 0x100, [1, 0, 0]); }
  }
}
// STG7 800EFC28 room 1: flag 0x2B clear -> 800F0F74 + 1, past 0x77 -> 800EFD90(0) = 80080F68(6, 2, l, r, 16) (bank 6 sound
// 2 on voice 16, the volume by the distance from (12000, 0, 160)) and 800F0F74 = 0; then every frame 800EFD90(1): every
// 4th frame, voice 16 keyed (80019A7C(0x10000) == 1) -> 80020E48(16, l, r) by the same distance. The load sets 0x78, so
// the first frame plays it. OPEN: room 0's zone event (flag 0x95 clear, 8007C740 line 800F0DE4 -> 800F0DF4 ->
// 8008DB3C(0, 3) + flag 0x95).
const nav7 = {c74: 0};
function navStage7Room1(f) {
  if (f(0x2B)) return;
  const at = [12000, 0, 160];
  if (++nav7.c74 > 0x77) { if (typeof sndPos === 'function') sndPos({op: 'se', slot: 6, id: 2, v: 16, at}); nav7.c74 = 0; }
  if ((GCLK.ticks & 3) === 0 && typeof sndPos === 'function') sndPos({op: 'vvol', v: 16, gate: 'kon', at});
}
// STG12 800F0C34 case 8 -> 800F15E8(0): every 4th frame, the music VAB 0x8006360A >= 0 -> 80020E48(16, l, r) by the
// distance from (0, -800, 2250) (voice 16 keyed by the load: navStageLoad)
function navStage12Room8() {
  if ((GCLK.ticks & 3) === 0 && typeof sndPos === 'function') sndPos({op: 'vvol', v: 16, gate: 'vab', at: [0, -800, 2250]});
}
function navStage3Load(f) {
  nav3.vw = false;   // the loaded VRAM has the dark rows
  if (!f(0x7A)) { nav3.d = 0; nav3.s = 0; } else { nav3rows(0); nav3.s = 100; }
}
// NOT THE GAME, viewer mode only (BUGS 28, user 2026-10-18: "3/2E1 south sewer invisible in the viewer until lights on ->
// visible in viewer mode"): with flag 0x7A clear the room's CLUT rows (0x280, 0xFA / 0xFD, 0x140, 0x1E0) hold the dark
// rows, every word 0 = transparent (models/ROOM_3_2E1.clut.json: rows 250, 251, 253, 254, 480, 481 all zero), so the
// game draws nothing of the room until the lights come on. Viewer mode (play.on clear) shows the lit rows; play
// mode puts the dark ones back and keeps the game's flag gate. Game mode samples the VM's VRAM and is untouched.
function navStage3Frame(f) {
  const Z = nav3;
  if (!f(0x7A)) {
    const vw = typeof play === 'undefined' || !play.on;
    if (vw !== !!Z.vw) { nav3rows(vw ? 0 : 1); Z.vw = vw; Z.d = 0; }
    return;
  }
  if (Z.s > 99) return;
  switch (Z.s) {
    case 0: Z.d = 3; Z.s++;   // falls into 1
    case 1: if (nav3rows(0) === 0) { Z.d = 5; Z.s++; } break;
    case 2: if (nav3rows(1) === 0) { Z.d = 2; Z.s++; } break;
    case 3: if (nav3rows(0) === 0) { Z.d = 2; Z.s++; } break;
    case 4: if (nav3rows(1) === 0) Z.s++; break;
    case 5: nav3rows(0); Z.s = 100; break;
  }
}
// A timed CLUT cycle (STG15 800F081C room 1, STG17 800EFBF0 room 2): Z.t a char countdown, Z.i a char index into
// byte pairs (frames, CLUT row n) ended by 0xFF; at zero the next pair (wrapping to the first) gives the new countdown
// and 800934E8(x, y, n). Both start at 0, so the first frame shows pair 1, not pair 0.
function navCycle(Z, tab, x, y) {
  Z.t = (Z.t - 1) & 255;
  if (s8(Z.t) >= 1) return;
  Z.i = (Z.i + 1) & 255;
  let k = s8(Z.i) * 2;
  if (tab[k] === 0xFF) { Z.i = 0; k = 0; }
  Z.t = tab[k];
  vopClut(x, y, s8(tab[k + 1]));
}
// STG15 room 1: load 800EF94C, flag 0xA5 -> 800934E8(0x280, 0x85, 2) and (0x280, 0x82, 2), the two cycles' statics
// (800F192C..F) to 0; per frame 800F081C two timed cycles, (0x280, 0x88) off 800F1784 and (0x280, 0x8C) off 800F179C
// (VM 15/1 0xA5: frame 1 rows 2 / 1, frame 3 rows 3 / 2, frame 6 row 1 - pair 1 first).
const nav15 = {a: {t: 0, i: 0}, b: {t: 0, i: 0}};
const STG15_TA = [40, 1, 2, 2, 3, 3, 8, 1, 2, 2, 12, 3, 2, 1, 3, 3, 3, 1, 3, 3, 255, 0];
const STG15_TB = [64, 2, 2, 1, 10, 2, 12, 1, 255, 0];
// STG17. Statics 800F0728 (c), 800F0729 (t), 800F072C. Load 800EF970: room 0 c = 0, flag 0x74 -> 800934E8(0x150,
// 0x1E0, 1) (and 800A995B = 1, OPEN); room 2 c = t = 0. Per frame 800EFBF0: room 0 c 1..4, rows 0x1F8 and 0x1F5 get
// c / 3 + 1, row 0x1F0 c / 3 + 1 (+ 2 with flag 0x74); room 2 the timed cycle at (0x240, 0x1F0), table 800F06E0.
const nav17 = {c: 0, t: 0, i: 0};
const STG17_TAB = [7, 1, 7, 2, 7, 3, 7, 4, 9, 5, 10, 6, 11, 7, 13, 8, 7, 7, 7, 6, 7, 5, 7, 4, 7, 3, 7, 2, 255, 0];   // 800F06E0 (VM 17/2: rows 2, 3, 4, 5, 6 at frames 0, 7, 14, 21, 30)
function navStage17Load(room, f) {
  if (room === 0) { nav17.c = 0; if (f(0x74)) vopClut(0x150, 0x1E0, 1); }
  if (room === 2) { nav17.t = 0; nav17.i = 0; }
}
function navStage17Frame(room, f) {
  const Z = nav17;
  if (room === 0) {
    Z.c = (Z.c + 1) & 255; if (s8(Z.c) > 4) Z.c = 1;
    const n = Math.trunc(s8(Z.c) / 3);
    vopClut(0x240, 0x1F8, n + 1); vopClut(0x240, 0x1F5, n + 1);
    vopClut(0x240, 0x1F0, f(0x74) ? n + 3 : n + 1);
  } else if (room === 2 && STG17_TAB) navCycle(Z, STG17_TAB, 0x240, 0x1F0);
}
const nav9 = {s: -1};
// GsRVIEW2 vry (0x800B4208): 500 = the player's view. STG16 hook 1 (16/7 zone 0) sets -700 (with the fixed view below)
// and record 0x1C's spawn 0xE8 waits for exactly that (rec1c.js Show16_7); the hook gives 500 back on its first pass
// after the actor count 0x800AF840 is 0, which 0x1C's 800FAD24 writes when its exit leap reaches clip 2 (navCount0).
const nav16 = {vry: 500, h1: false, count0: false};
// STG16 hook 1 state 0 (800F0D48): coordinate 0x800B8400 t = (1182, -1800, -3468), rotation (0, -520, 0), GsRVIEW2
// vry (0x800B4208) = -700, super (0x800B4214) = 0x800B8400 - the fixed view; state 1 (800F0DC4) waits for the actor
// count 0x800AF840 == 0 (rec1c ActorCountZero -> nav16.count0) and gives back vry 500 + the head. navCamFix hands
// the view to events.js evCutscene (fixPose) while it is on.
// In a baked scene the actors follow the bake and rec 0x1C's count write never comes, so the view is also given back
// at the VM's frame: hook at f40, vry 500 + the head at f72 (tools/vm/stg16h1.js '200 117') = 32 ticks.
function navHook16a(timed) { nav16.vry = -700; nav16.h1 = true; nav16.count0 = false; nav16.t0 = GCLK.ticks; nav16.timed = !!timed; }
// A fixed view outside a scene, in walk / play mode (game mode draws the game's own camera, fps.js gameCam own: VM
// tools/vm/cam16.js 16/10 holds 0x8006357C = 0 to f73): rec 0x16's 16/10 rise (800FC034 state 0 -> rec16.js ViewFix:
// coordinate 0x800B8400 t (3200, 0, -3000), rotation y 1392, GsRVIEW2 vpy -3340, vry 560, super = 0x800B8400 from VM
// f1; state 1 at clip frame 30 -> ViewHead: vry 500, vpy 0, the head, player yaw 2048, VM f38) and STG16 hook 1 alone
// in 16/7 (navCamFix). The player's eye is put back when it ends, turned to the yaw the game wrote.
// navView.cam {id, k, h}: a room object's HMD camera block instead (VIEWER.md "Op 0x46 / 0x47": GsU_07020100 with vp
// (0, 0, 0), vr (0, 0, 1) views from coordinate k's world matrix, eye = t, forward = column 2, screen down = column 1,
// roll included; GsU_07000100 sets the projection h). k is read from what the catalog last drew (catMats), or from the
// rest pose when cam.rest (an object whose animation has not been started).
// cam.aim: a GsU_07030100 (8003111C) block instead - eye cam.eye in coordinate k, reference cam.ref in coordinate aim
// (hmdAimPose; only 16/7's lift has one, navTask167).
let navView = null, navViewSave = null, navViewQ = [];
function hmdCamPose(M) {
  const T = new THREE.Vector3(M[9], M[10], M[11]);
  return [T, T.clone().add(new THREE.Vector3(M[2], M[5], M[8]).multiplyScalar(3000)), new THREE.Vector3(-M[1], -M[4], -M[7])];
}
// GsU_07030100 (8003111C) / GsU_07020100 (80030B3C) look-at, ported from the re-demo fork (its VM check
// tools/vm/hmdcamchk.js: 16/7 within 0.03 deg / 2 units). C, A: the eye's and the reference's coordinate world matrices
// (12 floats, row-major R + t). d = C^T (A ref + A.t - C.t) - eye; built in C's frame: gte_rotate_z_matrix(WS, -roll)
// (80030A7C turns by rz / 360, integer division, as for 0x0702's rz), Gssub_make_matrix 'x' (s = -dy/len, c = h/len),
// then 'y' (s = -dx/h, c = dz/h) only when h > 16 (0x0703; h != 0 for 0x0702). The fork turns by -roll * pi / 2048.
function hmdAimPose(C, A, c) {
  const mv = (M, v) => [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[3] * v[0] + M[4] * v[1] + M[5] * v[2], M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];
  const mtv = (M, v) => [M[0] * v[0] + M[3] * v[1] + M[6] * v[2], M[1] * v[0] + M[4] * v[1] + M[7] * v[2], M[2] * v[0] + M[5] * v[1] + M[8] * v[2]];
  const mul = (X, Y) => [0, 1, 2].flatMap(r => [0, 1, 2].map(k => X[r * 3] * Y[k] + X[r * 3 + 1] * Y[3 + k] + X[r * 3 + 2] * Y[6 + k]));
  const aw = mv(A, c.ref).map((x, i) => x + A[9 + i]);
  const d = mtv(C, aw.map((x, i) => x - C[9 + i])).map((x, i) => x - c.eye[i]);
  const L = Math.hypot(d[0], d[1], d[2]), h = Math.hypot(d[0], d[2]);
  if (!L) return null;   // the drivers then leave GsWSMATRIX = GsIDMATRIX2 * RotZ, untranslated: OPEN (no room has it)
  const a = Math.trunc(-(c.roll | 0) / 360) * Math.PI / 2048;
  let W = [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
  W = mul(W, [1, 0, 0, 0, h / L, -d[1] / L, 0, d[1] / L, h / L]);
  if (c.aim != null ? h > 16 : h !== 0) W = mul(W, [d[2] / h, 0, -d[0] / h, 0, 1, 0, d[0] / h, 0, d[2] / h]);
  // the rows of W are the view axes in C's frame: x right, y down, z forward
  const eye = mv(C, c.eye).map((x, i) => x + C[9 + i]), fw = mv(C, [W[6], W[7], W[8]]), dn = mv(C, [W[3], W[4], W[5]]);
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  return [V3(...eye), V3(eye[0] + fw[0] * 3000, eye[1] + fw[1] * 3000, eye[2] + fw[2] * 3000), V3(-dn[0], -dn[1], -dn[2])];
}
function navHmdPose(v, M) {
  if (v.cam.aim == null) return hmdCamPose(M);
  const A = navHmdMat(v, v.cam.aim);
  return A && hmdAimPose(M, A, v.cam);
}
// The HMD camera's coordinate matrix now, or null (no camera block set, another room's model, or its section hidden)
function navHmdMat(v, k) {
  const M = v && v.cam && typeof catMats !== 'undefined' && catMats && cur && cur.d && cur.d.id === v.cam.id ? (v.cam.rest ? cur.d.rest : catMats)[k == null ? v.cam.k : k] : null;
  return M && (M[0] || M[1] || M[2]) ? M : null;   // a hidden section draws zero matrices: its camera block is not run
}
// A baked scene's frames without a camera of their own (events.js evCutscene) still show the HMD camera block when
// one is set: 17/1 entry 2's frames 0..5 (op 0x43's CD stall before its op 0x46 [5]) show block 5, restored at t 186.
function navHmdView() {
  if (typeof GVM !== 'undefined' && GVM.on) return false;
  const M = navHmdMat(navView), P = M && navHmdPose(navView, M); if (!P) return false;
  const w = root.matrixWorld, [e, r, u] = P;
  camera.fov = 2 * Math.atan(120 / navView.cam.h) * 180 / Math.PI; camera.updateProjectionMatrix(); controls.enabled = false;
  camera.position.copy(e.applyMatrix4(w)); controls.target.copy(r.applyMatrix4(w));
  camera.up.copy(u.transformDirection(w)); controls.update();
  return true;
}
// rec 0x16's writes (800FC034) are seen from the next game frame: the frame's view is built before the actor AI runs.
// VM 16/10 (tools/vm/cam16.js, the game's pictures tools/vm/bugs29/b29shot.js 16/10 -1, shots/b20/sheet.png): RAM has
// the head view after F38's step, but F38's picture still shows the fixed view with the Tyrant thrown up (y -1500), and
// the head view is first drawn on F39. The viewer applied them in the tick's own render, the cut a frame early (BUGS 20).
function navViewSet(F, vpy, vry) { navViewQ.push({t: GCLK.ticks, f: () => { navView = {F, vpy, vry}; }}); }
function navViewHead(yaw) { navViewQ.push({t: GCLK.ticks, f: () => { navView = null; if (navViewSave) navViewSave.yaw = yaw; }}); }
function navViewTick() {
  while (navViewQ.length && navViewQ[0].t < GCLK.ticks) navViewQ.shift().f();
  // typeof: events.js (evSeq, evData, fixPose) loads after this file, and the first frames run before it
  if (typeof GVM !== 'undefined' && GVM.on || typeof evSeq === 'undefined' || evSeq || !nav.walk) return false;
  let v = navView;
  if (!v && typeof evData !== 'undefined' && evData) {
    for (const r of navRooms(evData)) { const h = navCamFix(r); if (h) { v = {F: h.F, vpy: 0, vry: h.vry}; break; } }
  }
  const M = navHmdMat(v), P = M && navHmdPose(v, M);
  if (v && v.cam && !P) v = null;
  if (v) {
    if (!navViewSave) navViewSave = {p: camera.position.clone(), t: controls.target.clone()};
    const w = root.matrixWorld, [e, r, u] = P || fixPose(v.F, [0, 0, 0], v.vry, v.vpy);
    camera.fov = 2 * Math.atan(120 / (M ? v.cam.h : 270)) * 180 / Math.PI; camera.updateProjectionMatrix(); controls.enabled = false;
    camera.position.copy(e.applyMatrix4(w)); controls.target.copy(r.applyMatrix4(w));
    camera.up.copy(u.transformDirection(w)); controls.update();
    return true;
  }
  if (navViewSave) {
    const S = navViewSave, d = S.t.clone().sub(S.p);
    navViewSave = null;
    if (S.yaw != null) { const h = Math.hypot(d.x, d.z), a = S.yaw * Math.PI / 2048; d.x = h * Math.sin(a); d.z = -h * Math.cos(a); }
    camera.fov = 40; camera.up.set(0, 1, 0); camera.updateProjectionMatrix(); controls.enabled = true;
    camera.position.copy(S.p); controls.target.copy(S.p).add(d); controls.update();
  }
  return false;
}
function navCamFix(rm) {
  if (nav16.h1 && nav16.timed && GCLK.ticks - (nav16.t0 | 0) >= 33) { nav16.vry = 500; nav16.h1 = false; }   // the fork had 32 here, 33 in navStageFrame (VM: t0 + 33)
  if (!nav16.h1 || !rm || (rm.stage | 0) !== 16 || (rm.room | 0) !== 7) return null;
  return {F: [1182, -1800, -3468, 0, -520, 0], vry: nav16.vry};
}
function navStage9Load(r, f) {
  const room = r.room | 0;
  // 800EF99C case 1, flag 6: the two MoveImages; flag 5 clear -> set it + 8008DB3C(0, 0) (entry 0: op 01 letterbox from
  // f2, STG9 hook 1 (800F0974.. ra 800F0A18) restarts object 2 at f99 - its clip loops keys 2 -> 3 -> 4 every 240
  // frames - fade back to 0 at f424; VM robjtl.js 9/1 600 1,2 5,6 6 m), set -> 80092D68(object 2) (the loop restarts
  // at its first key); always 80080F68(6, 1, 0x7F, 0x7F, 0x10) = op 0x57 sub 5 n 1. The catalog loops object 2 from
  // the load, the game holds it at its stored pose until the restart (VM tools/vm/vmpose.js 9/1 2:10 5,60 6: F5 and F60 0.0 units from the
  // HMD's stored matrices, 3173 from bake frame 0; seen between the bars on the first visit; ported: catUhold pins the
  // cycles at 0 and catLoopRun's idle hold shows the stored pose, navFilm9Go starts both). Flag 6 clear: object
  // 2 +0x2B = 1 (navRobjLoadSet).
  if (room === 1 && f(6)) {
    vopRect(0x2C0, 0, 0x40, 0x100, 0x300, 0); vopRect(0x200, 0x1E3, 0x10, 1, 0x200, 0x1E2);
    // the film: first visit held at key 0 until hook 1 (navFilm9Go), later visits restarted here (catalog_view.js catU)
    if (typeof catUhold !== 'undefined') { catUhold = !f(5); catU = 0; catUf = -1; if (catLoopRun && f(5)) catLoopRun.STG9_040_3 = true; }
    if (!f(5)) { navFlagSet(5); navAt(0, () => { if (typeof evRunEntry === 'function') evRunEntry(r, 0); }); }
    if (typeof sndOp57 === 'function') sndOp57(5, 1);
  }
  if (room === 3) { nav9.s = -1; if (f(6)) { nav9.s = 2; nav9pal(2); } }
}
// STG9 hook 1 (800F0974, 9/1 entry 0's op 0x1F 1): 80092D68(object 2) - the film starts from its first key. VM robjtl.js
// '9/1 600 1,2 5,6 6 m' f99; the entry's bake has op 01's bars from fi 2 = f2, so fi 99 (navCutFrame).
function navRise24Go() { navRobjAt(0, '2/4', {2: false}); nav.rise24 = {t0: GCLK.ticks, k: 0, s: 0, y: 0, v: 0}; }   // STG2 hook 0 (navRise24Tick)
function navFilm9Go() { if (typeof catUhold !== 'undefined') { catUhold = false; catU = 0; catUf = -1; if (catLoopRun) catLoopRun.STG9_040_3 = true; } }
function nav9pal(n) { vopClut(0x300, 0xF8, n); if (n === 1) vopClut(0x300, 0xFC, 1); }   // 800F0A38
function navStage9Frame(r, f) {
  const room = r.room | 0;
  if (room === 3 && nav9.s >= 0) { vopClut(0x300, 0xFC, nav9.s); nav9.s = nav9.s === 2 ? 3 : 2; }   // 800F0A84
  // 800F0540 case 2 with flag 0x3D: STG_WIN '9/2' force (navWinForce).
}
// STG11's palette work (per frame 800F0FF0; the module static 800F2A32 = c, reset by load cases 2, 4, 5, not 3).
//   2: c 1..4; 800934E8(0x240, 0x1F5, c / 3 + 1); 800F056C: no script running (800B87C8 == 0; the viewer runs none) ->
//      message timer 800B7B8C == 0 -> (0x240, 0x1F0, c / 3 + 1); else (OPEN: the viewer has no message timer, TEST.BIN
//      8007D724 sets it) bit 0 clear -> (0x240, 0x1F0, c / 3 + 3) and the timer counts down, set -> timer 0x96.
//      800F056C's alarm (flag 0x60 + sound 6/2 while the player's side of the line 800F2414 -> 800F2424 changes,
//      150 frames) is not VRAM: OPEN.
//   3: c 1..4; 800F0760: latch 800F2A3C (load case 3: = flag 0x61) -> n = c / 3 + 3, else n = c / 3 + 1 (and the latch
//      is set from flag 0x61 for the next frame); 800934E8(0x240, 0x1F0, n).
//   4: flag 0x47 clear -> c = !c, 800934E8(0x230, 0x1E0, c + 1); set -> once (800A932B bit 4, set by load case 4 with
//      the flag): 800738B0(0xFF, 0xFF, 0x16, 9), sound 6/1, 800934E8(0x220, 0x1E0, 1) and 800F1A3C (effect; OPEN),
//      then 800F01E0 (OPEN).
//      Load case 4 with 0x47: 800934E8(0x220, 0x1E0, 1).
//   6: (the windows: STG_WIN '11/6'); flag 0xA3 clear and 8007C740(800F2434, 800F2444, player x, z) >= 0 -> 8008DB3C(0,
//      4) + flag 0xA3. The line (-4000, 1500) -> (0, 1500): -4000 * (z - 1500) >= 0, so z <= 1500. Entry 4 is the
//      2991-frame scene (actors 1, 3, 4 placed and woken at their frames: events.js evRunEntryTimed). Play mode only,
//      as the viewer's other script starters (events.js evHooksTick).
//   5: c = !c, 800934E8(0x180, 0x1E0, c + 1).
// VM (vramlog.js, no flags): 11/2 (0x240, 0x1F5) and (0x240, 0x1F0) 1, 1, 2, 2 from frame 1; 11/3 1, 1, 2, 2 from
// frame 0; 11/4 2, 1, 2 from frame 1; 11/5 2, 1, 2 from frame 0 - the port from the same resets.
const nav11 = {c: 0, a3c: 0, lit: 0, b8c: 0};
function navStage11Load(r, f) {
  const Z = nav11, room = r.room | 0;
  if (room === 2 || room === 5) Z.c = 0;
  if (room === 3) Z.a3c = f(0x61) ? 1 : 0;
  if (room === 4) { Z.c = 0; Z.lit = f(0x47) ? 1 : 0; if (Z.lit) vopClut(0x220, 0x1E0, 1); }
}
function navStage11Frame(r, f) {
  const Z = nav11, room = r.room | 0, c14 = () => { Z.c = (Z.c + 1) & 0xFFFF; if ((Z.c << 16 >> 16) > 4) Z.c = 1; };
  if (room === 2) {
    c14(); vopClut(0x240, 0x1F5, Math.trunc(Z.c / 3) + 1);
    if (!Z.b8c) vopClut(0x240, 0x1F0, Math.trunc(Z.c / 3) + 1);
    else if (!(Z.b8c & 1)) { vopClut(0x240, 0x1F0, Math.trunc(Z.c / 3) + 3); Z.b8c = Math.max(0, Z.b8c - 1); }
    else Z.b8c = 0x96;
  } else if (room === 3) {
    c14();
    let n;
    if (!Z.a3c) { if (f(0x61)) Z.a3c = 1; n = Math.trunc(Z.c / 3) + 1; } else n = Math.trunc(Z.c / 3) + 3;
    vopClut(0x240, 0x1F0, n);
  } else if (room === 4) {
    if (!f(0x47)) { Z.c = Z.c === 0 ? 1 : 0; vopClut(0x230, 0x1E0, Z.c + 1); }
    else if (!Z.lit) {
      Z.lit = 1; vopClut(0x220, 0x1E0, 1);
      if (typeof padRumble === 'function') padRumble(0xff, 0xff, 0x16, 9);
      if (typeof sndSe === 'function') sndSe(6, 1, 0x7f, 0x7f);
    }
  } else if (room === 5) { Z.c = Z.c === 0 ? 1 : 0; vopClut(0x180, 0x1E0, Z.c + 1); }
  else if (room === 6) {
    const p = typeof play !== 'undefined' && play.on && typeof evPlayer !== 'undefined' && evPlayer;
    if (p && !f(0xA3) && n12side([-4000, 1500], [0, 1500], p.x | 0, p.z | 0) >= 0) {
      navFlagSet(0xA3); if (typeof evRunEntryTimed === 'function') evRunEntryTimed(r, 4);
    }
  }
}
// Script op 0x1F [n] (TEST.BIN 80088DFC: the stage's hook table DAT_800B87CC[n]), from vramops.js vopDoScript in the
// order the entry runs it. STG9's table is 0x800F0EC4 (VM 9/2: 800B87CC); hook 0 = 800F0974. STG0's table is 0x800F1EB0
// (VM 0/2: 800F0E98, 800F1424, 800F154C, 800F13C8, 800F1654; hooks 1..4: navHook0, run by the cut 0/2 entry 3 and
// 0/4 entry 4). STG8's
// is 0x800F1C3C (VM 8/0); hook 0 = 800F0CAC. Other stages' hooks: OPEN.
function navStageHook(key, n) {
  if (/^9\//.test(key) && n === 0) { nav9.s = 2; nav9pal(2); }
  // STG2 hook 0 = 800F1384 (2/4 entry 0, flag 0x67 clear): state 0 object 2 +0x2B &= ~4 (drawn), +0x2A = 0, its
  // coordinate's y (+0x19C) = 2000, then -50 a frame, -30 .. -10 near 0, an overshoot to -20 and back to 0 (VM
  // robjtl.js 2/4 e0 m: hook at f133, y 0 and +0x2A = 2 at f191). STG2 hook 2 = 800F1548 (2/13 entry 0, 0x6F set and
  // 0x6E clear): state 0 80092D68(object 2) (section 3's one-shot, f44), object 1 +0x2A = 2; state 4 object 2 +0x2B = 1
  // (hidden, f168, hook + 124), object 1 +0x2A = 0; the entry sets 0x6E at f170. Both are seen between the entry's op 01
  // letterbox bars (248 from f77 / f42 to op 20). The rise is navRise24Tick; the ot moves are OPEN.
  if (key === '2/4' && n === 0 && !(nav.cutHook && nav.cutHook['2/4/0'])) navRise24Go();
  // 2/13: the entry's bake (204 frames, its fade = the VM's 4 frames later) calls these at the hook's own frames through
  // navCutFrame; this is the fallback when the hook comes without the scene.
  if (key === '2/13' && n === 2 && !(nav.cutHook && nav.cutHook['2/13/2'])) { if (typeof catPlayOnce === 'function') catPlayOnce('STG2_4E5_3'); navRobjAt(124, '2/13', {2: true}); }
  if (key === '9/1' && n === 1 && !(nav.cutHook && nav.cutHook['9/1/1'])) navFilm9Go();
  // 16/7 hook 1 (comment below at the STG16 table): checked before the cutHook delete.
  if (key === '16/7' && n === 1 && !(nav.cutHook && nav.cutHook['16/7/1'])) navHook16a();
  if ((key === '0/2' && n >= 1 && n <= 3 || key === '0/4' && n === 4) && !(nav.cutHook && nav.cutHook[key + '/' + n]) &&
      typeof evData !== 'undefined' && evData) navHook0(evData.rooms.find(r => (r.stage | 0) + '/' + (r.room | 0) === key), n, false);
  if (nav.cutHook) delete nav.cutHook[key + '/' + n];
  // STG0 hook 0 = 800F0E98 case 0: the same pane move as flag 3. A cut event: only 0/2 entries 0 and 1 call it, and
  // nothing starts them (no op 0x30 in the room, no type 2/3 zone with id 0/1, no 8008DB3C caller in RAM - demo beta
  // 0/2 the same); entry 1 is also the only setter of progress flag 3. Forced in the VM (tools/vm/stg0h0.js e1): case
  // 0 at f+34 (actors 0..2 +0x8B4 = 1 = drawn in OT 0x800B4080, entry 2 = the clock text starts, voice 16 volume,
  // effect kind 8 twice), then case 1 waits forever on SpuGetKeyStatus(voice 16) == 3 - nothing keys voice 16. Past
  // that, case 4 waits for each actor's part-1 key ti == 0x40F (OBJ_00 clip 16 key 5) and the corner three run clips
  // 22/38/39, so cases 4..6 (clip 0x11 at mode 0x100, x += 0x4B while ci >= 0x1F41 = the request blend) stall too.
  // Only the pane move is ported; effect kind 8 and the rest are OPEN (VIEWER.md "STG0 hook 0").
  if (/^0\//.test(key) && n === 0) vopRect(0x3E0, 0x80, 0x1F, 0x7F, 0x3A0, 0x80);
  // STG16 hook table 0x800F1874 (via 0x800B87CC, VM): 0 800F0F3C, 1 800F0D48, 2 800F0E14, 3 800F103C, 4 800F1090,
  // 5 800F0E34, 6 800EF91C, 7 800EF9BC, 8 800F0874. Room scripts call 1 (16/7 zone 0, flag 68 set + 67 clear), 3 (16/8
  // zone 0) and 4 (16/10 zone 1, flag 107 clear). Hook 3 = 800934E8(0x200, 0x1E0, 2) on the thread's first pass.
  // Hooks 1 and 4 are the view, not VRAM: 1 puts GsRVIEW2 0x800B41F8 on the coordinate 0x800B8400 (t = 1182, -1800,
  // -3468, rotation y -520) with vry -700, waits until 0x800AF840 is 0, then vry 500 and super 0x800A8A08 (the player's
  // head) again; 4 waits a pass, then for flag 0x6B (bank 0x80063750) and restores the same. Measured (tools/vm/stg16h1.js
  // '200 117': flags 68 + 117 set, entry 0 at f5): op 0x01 letterbox in f9..f39, hook 1 at f40, 0xE8 shows and leaps (clip
  // 6), clip 2 at f71 zeroes the count, vry 500 at f72, op 0x20 bars out from f73. The fixed view is SEEN between the
  // letterbox bars (op 01 = two 320x24 tiles, not a full-screen fade); ported: navHook16a / navCamFix (in the scene). Hook 4: the view is already the player's
  // after a room load here (navSetRoom), so it has nothing to give back. OPEN: viewer mode runs op 0x15's door (transition
  // 2) at once (events.js evTrigger); the game runs it after the fade back and op 0x0E (flag 67).
  if (/^16\//.test(key) && n === 3) vopClut(0x200, 0x1E0, 2);
  // STG17 (table 0x800F0700, 17/2 only): hook 4 = 800F00D4, run by entry 3 (the arrival intro, flag 173 clear) right after
  // its op 0x0E sets 173: waits for the fade state 0x800A5CAE == 4 (black), loads actor bank 0x17 and re-initialises slot
  // count - 3 as clip 0xC (VM tools/vm/r20cb.js: the group becomes 0x9A, 0x20, 0x21 at f584), then fades in - here the
  // switch to spawn group 1 (244 + 281; header 0xFFFF). Hook 6 = 800F038C: +0x29 = 0 on every actor slot (not updated,
  // not drawn). Hook 3 = 800F0074: 80035A70(0), player state 0x800B7F6C = 3 with phase 0x800A303C = 0x11 = the game
  // clear (80083F84 leaves the main program); viewer mode only logs it. Entry 0 = 02 37 22 01 67[281,360] 09 1F[6]
  // 24[4,2] (movie 4) 20 38 1F[3] 03: hook 6 runs before the movie, 3 after it; here both run when the cutscene ends.
  if (key === '17/2' && (n === 4 || n === 6 || n === 3) && typeof evData !== 'undefined' && evData) {
    const rm = evData.rooms.find(r => (r.stage | 0) === 17 && (r.room | 0) === 2);
    if (rm && n === 4) { navFlagSet(173); if (typeof evSetGroup === 'function') evSetGroup(rm, 1); }
    if (rm && n === 6) for (const a of evActors) if (a.rm === rm && a.e && !a.meta.id.startsWith('ITEM')) { a.awake = false; a.o.visible = false; }
    if (n === 3 && $('evlog')) $('evlog').textContent += '\nSTG17 hook 3: game clear (80083F84 phase 0x11 leaves the main program)';
  }
  // STG8 hook 0 = 800F0CAC step 0: unless flags 0x13 and 0x14 are both set, sounds 6/1 + 6/2, 800738B0(0xFF, 0xFF, 0x16,
  // 9) (rumble.js) and every clear one of panes 8, 9 breaks (its move, its flag, effect 0x11 OPEN). No height write here:
  // the load writes it (so no navSetRoom). Step 1 (actors with state 0x72 / 0x73 get clips 0xB / 0xA): OPEN.
  if (/^8\//.test(key) && n === 0) {
    const f = k => typeof evFlag === 'function' && evFlag(k);
    if (!(f(0x13) && f(0x14))) {
      if (typeof sndSe === 'function') { sndSe(6, 1, 0x7f, 0x7f); sndSe(6, 2, 0x7f, 0x7f); }
      if (typeof padRumble === 'function') padRumble(0xff, 0xff, 0x16, 9);
      for (const w of STG_WIN['8/0'].w.slice(8, 10)) if (!f(w.flag)) { for (const m of winMoves(w)) vopRect(...m); navFlagSet(w.flag); }
    }
  }
}
// Per-frame switch 800F0520, its 800934E8 calls only (the rest stays in navStageFrame / OPEN).
function navStage2Frame(room, f) {
  const Z = nav2;
  const tick = (reset) => { Z.e = (Z.e - 1) & 255; if (s8(Z.e) < 1) { Z.e = reset; return true; } return false; };
  switch (room) {
    case 6:
      if (tick(2)) Z.c = Z.c === 0 ? 1 : 0;
      vopClut(0x240, 0x1F0, f(0x6A) && f(0x68) ? s8(Z.c) + 3 : s8(Z.c) + 1);
      vopClut(0x240, 0x1F5, f(0x69) ? s8(Z.c) + 3 : s8(Z.c) + 1);
      break;
    case 7:
      if (f(0x6A)) { vopClut(0x230, 0x1E0, s8(Z.c)); Z.c = (Z.c + 1) & 255; if (s8(Z.c) > 2) Z.c = 1; if (!Z.b2) { Z.b2 = 1; if (typeof rfxSteamStart === 'function') rfxSteamStart(7); } }
      break;
    case 8:
      Z.c = (Z.c + 1) & 255; if (s8(Z.c) > 2) Z.c = 1;
      for (const y of [0x1F0, 499, 0x1F6]) vopClut(0x240, y, s8(Z.c));
      break;
    case 9: Z.c = Z.c === 0 ? 1 : 0; vopClut(0x1E0, 0x1E0, Z.c + 1); break;
    case 10:
      if (tick(2)) Z.c = Z.c === 0 ? 1 : 0;
      vopClut(0x2C0, 0xCD, s8(Z.c) + 1);
      vopClut(0x2C0, 200, f(0x71) ? s8(Z.c) + 3 : s8(Z.c) + 1);
      break;
    case 11:
      if (tick(7)) {
        Z.c = (Z.c + 1) & 255; if (s8(Z.c) > 12) Z.c = 1;
        const u = s8(Z.c) > 7 ? (7 - s8(Z.c) % 7) & 255 : Z.c;
        vopClut(0x240, 0x1F0, u); vopClut(0x240, 0x1F8, u);
      }
      break;
    case 14:
      if (NAV2_E18 && f(0x70)) {
        Z.e = (Z.e - 1) & 255;
        if (s8(Z.e) < 1) {
          Z.c = (Z.c + 1) & 255;
          let i = s8(Z.c) * 2;
          if (NAV2_E18[i] === 0xFF) { Z.c = 0; i = 0; }
          Z.e = NAV2_E18[i]; vopClut(0x350, 0xF7, s8(NAV2_E18[i + 1]));
        }
      }
      break;
    case 15:
      if (tick(2)) { Z.c = (Z.c + 1) & 255; if (s8(Z.c) > 2) Z.c = 1; vopClut(0x1C0, 0x1E0, s8(Z.c)); }
      Z.a = (Z.a - 1) & 0xFFFF;
      if (!f(0x70)) {
        vopClut(0x1B0, 0x1E0, s8(Z.c));
        if ((Z.a << 16 >> 16) < 1) { Z.a = 2; Z.d = (Z.d + 1) & 255; if (s8(Z.d) > 3) Z.d = 1; vopClut(0x2F0, 0x50, s8(Z.d)); }
      } else if ((Z.a << 16 >> 16) < 1) { Z.a = 8; Z.d = (Z.d + 1) & 255; if (s8(Z.d) > 8) Z.d = 1; vopClut(0x2F0, 0x40, s8(Z.d)); }
      break;
    case 16:
      Z.c = (Z.c + 1) & 255; if (s8(Z.c) > 4) Z.c = 1;
      vopClut(0x230, 0x1E0, Math.trunc(s8(Z.c) / 3) + 1);
      if (!f(0x72) && !(typeof r16Flags !== 'undefined' && r16Flags['80063750:114'])) {
        if (Z.e === 0) { Z.e = 1; navView = {cam: {id: 'ROOM_2_643', k: 22, h: 270}}; }   // 8008DC68(0, 0x800F2E04): the Tyrants' script (rec16.js R16_SCRIPT); object 2's camera
        else if (Z.e === 1) {
          const a = Z.a; Z.a = (a + 1) & 0xFFFF; navCue216(a);
          if (a >= 110 && navView && navView.cam && navView.cam.id === 'ROOM_2_643') navView = null;   // step 3 (f112): 8A00 = 1 + 8009353C(2)
        }
      }
      break;
  }
}
// 800F0520 case 0x10 while flag 0x72 is clear: the frame counter a (800F2FA0, 0 from load case 16) picks the Tyrants'
// footfalls - bank 6 sound n, or 0 = 800738B0(0xFF, 0xFF, 0x16, 9) with no sound. VM (tools/vm/stgcue.js 2/16): sound
// 4 at f68 (a 0x42), rumbles f69 / 75 / 77 / 83, sounds 3 / 3 / 4 at f78 / 80 / 81, 3 at f85..88, 90, 95, 5 at f101 =
// a + 2 for every one. The script 0x800F2E04 is 02 | 01 | 1F [3] | 0E [4, 0x72, 0] | 20 | 03: event mode, the letterbox
// bars (op 01: two 320x24 TILEs, level 800B7F7C, not a full-screen fade; arm 800B7F78 / 800B7F80, wait for the level 0xF0), hook 3 = 800F1720 (param = the
// thread): step 0 80092D68(0x800A9300) and d = 0 (VM f35), step 1 counts d past 30 -> 800738B0(0xFF, 0xFF, 0x16, 9) (f66),
// step 2 waits for handle 0's frame +0x16 >= 0x4B, step 3 0x800A8A00 = 1 + 8009353C(2); then flag 0x72 (f113, the
// R16_SCRIPT bit) and the fade out. The thread is not run here: the restart (the one-shot STG2_643_3) and the rumble are
// the measured frames (a 33 / 64), timed stand-ins like R16_SCRIPT's bit; the one-shot's leads (30 ..) come from
// models/RESTART_LEADS.json. OPEN: op 01's bars (lboxSet) and mask.
// The view f1..f111 (a -1..109) is object 2's HMD camera block (tools/vm/camsweep.js 2/16: GsU_07020100 the last view
// writer f1..f111, the player's from f112, 8A00 = 1 after): section STG2_643_3 coordinate 20 = the room model's 22,
// h 270 (HMD_CAMS.json). The load leaves 0x800A8A00 = 0 and step 3 sets it back with the unlink (VIEWER.md "Camera
// owner word 0x800A8A00"); the camera rides the one-shot from its restart at a 33 and holds the stored pose before.
const NAV2_216 = {0x42: 4, 0x43: 0, 0x49: 0, 0x4B: 0, 0x4C: 3, 0x4E: 3, 0x4F: 4, 0x51: 0, 0x53: 3, 0x54: 3, 0x55: 3, 0x56: 3, 0x58: 3, 0x5D: 3, 99: 5};
function navCue216(a) {
  if (a === 33 && typeof catPlayOnce === 'function') catPlayOnce('STG2_643_3');
  const s = a === 64 ? 0 : NAV2_216[a];
  if (s === 0) { if (typeof padRumble === 'function') padRumble(0xff, 0xff, 0x16, 9); }
  else if (s && typeof sndSe === 'function') sndSe(6, s, 0x7f, 0x7f);
}
if (typeof gameEvery === 'function') gameEvery(navStageFrame);
// a progress flag the running code sets (8008FD9C on bank 0x80063750): added to the flags box without its change
// event, so the room is not re-entered (the game does not reload it either)
function navFlagSet(n) {
  const el = $('evFlags');
  if (!el || (typeof evFlag === 'function' && evFlag(n))) return;
  el.value = (el.value.trim() ? el.value.trim() + ' ' : '') + n;
}

// ---------------------------------------------------------------- per-frame
// One walk frame per game tick, after the enemies: 80078CB4 (the player) runs after the actor updates in the game's
// frame, so an enemy's +0x868 (8007FDEC) reads the player where the previous frame's walk left him, pushes included.
// The walk used to run in the render frame from its own accumulator (dt x the room rate): its frames fell between the
// enemy ticks unevenly, and a player running into a lunging zombie read 834 and 887 on alternate ticks (pane, 3/7
// run-in, 2026-10-05) where the game reads about 980 - 150 = 830 every frame. Registered in play.js just before
// playTick (evPlayer follows the camera there). The pad state comes from navTick; a stale one (no render frame for
// 250 ms, a hidden tab) walks no further. While 0x8006357C is 0 (a zombie's grab or bite, events.js zPlyHeld) there is
// no walk frame: 800778A0 skips the pad decode. Before, a grabbed player kept running into the zombie (679 -> 71).
function navWalkGame() {
  const I = nav.inp;
  if (!nav.walk || !I || performance.now() - I.t > 250 || (typeof evSeq !== 'undefined' && evSeq)) return;
  if (typeof zPlyHeld === 'function' && zPlyHeld()) return;   // 0x8006357C == 0: a zombie's grab / bite holds the walk
  navWalkFrame(I.mv, I.run, I.back);
  navGround(); controls.update();
}
function navTick(dt) {
  if (navViewTick()) { nav.inp = null; return; }
  if (nav.walk) {
    // a baked script scene owns the camera, and the player takes no input during script event mode (op 02): no walk
    // frames (navGround's eye height fought the scene's camera every other frame, 17/1 entry 2)
    if (typeof evSeq !== 'undefined' && evSeq) { nav.inp = null; return; }
    // Here only the pad is read; the walk frame itself runs on the game clock (navWalkGame).
    let mv = null;
    if (nav.keys.size) {
      const f = new THREE.Vector3().subVectors(controls.target, camera.position); f.y = 0; f.normalize();
      const r = new THREE.Vector3().crossVectors(f, camera.up).normalize(), m = new THREE.Vector3();
      if (nav.keys.has('w')) m.add(f);
      if (nav.keys.has('s')) m.sub(f);
      if (nav.keys.has('d')) m.add(r);
      if (nav.keys.has('a')) m.sub(r);
      if (m.lengthSq()) mv = m.normalize();
    }
    // 800778A0: Down wins over Up (b4058 = 0x3C after the Up arm); the run needs Up + Cross (shift)
    const back = nav.keys.has('s'), run = !back && nav.keys.has('w') && nav.keys.has('shift');
    nav.inp = {mv, run, back, t: performance.now()};
    return;
  }
  if (!nav.keys.size) return;
  const fwd = new THREE.Vector3().subVectors(controls.target, camera.position).normalize();
  const right = new THREE.Vector3().crossVectors(fwd, camera.up).normalize();
  const move = new THREE.Vector3();
  if (nav.keys.has('w')) move.add(fwd);
  if (nav.keys.has('s')) move.sub(fwd);
  if (nav.keys.has('d')) move.add(right);
  if (nav.keys.has('a')) move.sub(right);
  if (nav.keys.has('e')) move.y += 1;
  if (nav.keys.has('q')) move.y -= 1;
  if (!move.lengthSq()) return;
  move.normalize();
  const reach = Math.min(6000, Math.max(150, camera.position.distanceTo(controls.target)));
  const delta = move.multiplyScalar(reach * dt * 1.6 * nav.speed * (nav.keys.has('shift') ? 4 : 1));
  camera.position.add(delta);
  controls.target.add(delta);
  controls.update();
}
