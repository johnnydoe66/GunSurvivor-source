// ENEMPROG record 0x0B - the ground hunter (behaviour 0x0B), hand-ported.
//
// Source: re-decomp/notes/enemies/0B.md, written from the CLEAN per-record dump
// (decomp/enemprog/enem0b.c). The generic driver in ai.js cannot run this record: its
// OBJ_0B.states.json was scanned from the flat ENEMPROG import, so every handler in it is off by
// one record (FUN_8001776c and friends) and its sub-state graph is not this creature's.
//
// Conventions shared with the zombie port (events.js):
//   - the anim clip id is the sub-state: 80080C54 writes +0x318 and +0x860 with the same number;
//   - "forward" moves by +sin/+cos(yaw) in viewer units; the model is drawn at yaw + 2048
//     because the engine's forward is local -Z (see zFace);
//   - both vector helpers (8006FE90 and 80083164) return exactly `len` units, so walk 21 and run
//     210 (DAT_800FC188) are units per frame.
//   - `seen` uses zAiming() for the trio 800635D0/8006356C/80063570 = a shot this frame, and `heard`
//     uses the stick-turn state zg.b4058 != rest (_DAT_800B6390 & 3).

const R0B_WALK = 21, R0B_RUN = 210;
const R0B_WINDOW = 200;                  // DAT_800FC18C, the hit window
const R0B_BITE = 10;                     // stat table 0x800FBFA4 slot 6 (8008566C(actor, 6, 0))
let r0bAlert = 0;                        // DAT_800FC3C0, shared by every actor of this record

// Every roll is 80011558 (gameRand in events.js: libc rand x frame counter), with the game's own & / signed % (port0b.js).
const r0bS16 = v => (v << 16) >> 16;
function r0bDist(a) {
  // +0x868: computed once a frame before the AI (r0bTickOne), events.js evDist868 (fork, 2026-10-05)
  const p = evTarget(); return a.ai && a.ai.d868 !== undefined ? a.ai.d868 : p ? evDist868(a, a.o.position.x, a.o.position.z, p.x, p.z, a.ai) : 1e9;
}
// The steer geometry in the game's integers (port0b.js cone / track / 800F8870 / 800F8C7C; re-demo fork, 2026-10-05). The float atan2 cone and
// sin/cos side test turned 2/0's far hunter the wrong way at f2 (VM s2_0r: +16, viewer -16).
const r0bGY = a => (a.ai.yaw - 0x800) & 0xfff;          // the game's +0x1C6 (a host's yaw is game yaw + 0x800)
// 8007C740(p, q, x, z) = (q.z - p.z)(x - p.x) - (q.x - p.x)(z - p.z), 32-bit: > 0 = (x, z) toward increasing yaw
const r0bSideI = (ax, az, qx, qz, x, z) => (Math.imul(qz - az, x - ax) - Math.imul(qx - ax, z - az)) | 0;
// the facing cone +-h: the target is left of the ray at yaw + h and right of the one at yaw - h, both
// 8006FE90((0, yaw +- h, 0), 100) from the actor
function r0bConeAt(a, h, tx, tz) {
  const ax = a.o.position.x | 0, az = a.o.position.z | 0, g = r0bGY(a);
  const o1 = evRotv(0, g + h, 100), o2 = evRotv(0, g - h, 100);
  if (r0bSideI(ax, az, ax + o1.X, az + o1.Z, tx | 0, tz | 0) <= 0) return false;
  return r0bSideI(ax, az, ax + o2.X, az + o2.Z, tx | 0, tz | 0) < 0;
}
function r0bCone(a, half) { const p = evTarget(); return !!p && r0bConeAt(a, half, p.x, p.z); }
// 800F801C: the remembered point (S+40 / +44) in the cone +-0x2C
function r0bConeMem(a) { return r0bConeAt(a, 0x2C, a.ai.s.mx, a.ai.s.mz); }
// side of (tx, tz) against F = pos + 80083164(+0x1C4, -100) (the pose's pitch / roll are 0 for this record): >= 0 turns +
function r0bSide(a, tx, tz) {
  const ax = a.o.position.x | 0, az = a.o.position.z | 0, F = evRotv2(0, r0bGY(a), 0, -100);
  return r0bSideI(ax, az, ax + F.X, az + F.Z, tx | 0, tz | 0);
}
function r0bHeard(a) { return r0bDist(a) < 15001 && (zg.b6390 & 3) !== 0; }   // _DAT_800B6390 & 3: walking forward or back
function r0bSeen(a) { return r0bDist(a) <= 6000 || zAiming(); }
// the game's own sound calls in the viewer's sound box (sound.js sndFoe): 80081010(actor, id) / 80081B74(actor, a1, a2)
function r0bSnd(a, id) { if (typeof sndFoe === 'function') sndFoe(a, id); }
function r0bSnd3(a, a1, a2) { if (typeof sndFoe === 'function') sndFoe(a, a2, [a1, a2]); }
// footstep (12, 1) when the clip counter S+0x10 steps onto f1 or f2 (port0b.js steps), cued ahead by the output latency
// (sound.js sndCueCnt; from the fork re-demo, 2026-10-05; cue off = the old cnt / cntPrev test)
function r0bSteps(a, f1, f2) { const s = a.ai.s; if (sndCueCnt(s, s.cnt, [f1, f2])) r0bSnd3(a, 12, 1); }
// +0x31E > 0. Only play mode keeps a.php (playArm); in viewer mode nothing damages the actor and every spawn roll of the
// 0x0B table is positive (OBJ_0B.states.json hp 90 / 120 / 150 / 180), so it is alive. a.php > 0 read undefined there
// and the sighting roar never fired in viewer mode (7/1, VM f108).
function r0bHpLeft(a) { return a.php === undefined ? !a.dead : a.php > 0; }
function r0bAlive() { return !(typeof play !== 'undefined' && play.on && play.dead); }
// Collision list D (8008E27C: ROOMENV header +0x04 block, count byte 800B63F0, rows 800B63F4, stride 20 = x1, z1, x2,
// z2, w). 800F812C tests it after list A (800F82C0) only when S+11 is set (7/3 and 13/6, r0bRoomHook), with the same
// front-only crossing (controls.js wallFront). models/walls_cd.json from tools/walls_cd.py (from the re-demo fork).
let r0bWallsCD = null;
fetch('models/walls_cd.json?v=1791140900').then(r => r.ok ? r.json() : null).then(d => { r0bWallsCD = d; }).catch(() => {});
function r0bListD(a) {
  if (!a.ai.s.bB || !r0bWallsCD) return null;
  const ev = evData && evData.rooms && evData.rooms[0], e = ev && r0bWallsCD[(ev.stage | 0) + ':' + (ev.room | 0)];
  return e && e.d && e.d.length ? e.d : null;
}
function r0bCrossD(a, x2, z2) {
  const D = r0bListD(a);
  return !!D && typeof wallFront === 'function' && wallFront(a.o.position.x, a.o.position.z, x2, z2, D) >= 0;
}
// 800F812C(p, q): the index of the first wall of list 1 that p -> q crosses FROM ITS FRONT (controls.js wallFront: the
// same sign rules as port0b.js cross), then with S+11 list D (its own index), else -1. The probes and the wall-between
// test used aiCross (both sides, float) before: 7/1's second hunter saw a wall the game does not at f53 (VM s7_1r).
function r0bCrossIdx(a, x2, z2) {
  const ax = a.o.position.x, az = a.o.position.z;
  const r = typeof nav !== 'undefined' && typeof wallFront === 'function' ? wallFront(ax, az, x2, z2, nav.walls) : -1;
  if (r !== -1) return r;
  const D = r0bListD(a); return D ? wallFront(ax, az, x2, z2, D) : -1;
}
function r0bWallBetween(a) {   // 800F9ABC: 800F812C(actor, the player 0x800A89C8)
  const p = evTarget(); return p ? r0bCrossIdx(a, p.x, p.z) !== -1 : false;
}
// the probe (port0b.js probe): position + 8006FE90(+0x1C4, -100) x f x k, i.e. d ahead in whole steps (events.js evPolar)
function r0bProbeIdx(a, yaw, d) {
  const v = evPolar(yaw & 0xfff, -100), k = Math.trunc(d / 100);
  return r0bCrossIdx(a, (a.o.position.x | 0) + v.X * k, (a.o.position.z | 0) + v.Z * k);
}
function r0bProbe(a, yaw, d) { return r0bProbeIdx(a, yaw, d) !== -1; }
// FUN_800F9248: walls at d along yaw +0x200 (bit 0) and -0x200 (bit 1)
function r0bSideProbe(a, d) {
  return (r0bProbe(a, a.ai.yaw + 0x200, d) ? 1 : 0) | (r0bProbe(a, a.ai.yaw - 0x200, d) ? 2 : 0);
}

// FUN_800F8870(actor, relax, lead, turn): turn toward the player. lead != 0 aims at the player's
// position led lead*1000 along the player's facing (the cone test keeps using the player; the
// record's own bug reads the remembered point - ported below as written).
function r0bSteer(a, relax, lead, turn) {
  const ai = a.ai, s = ai.s, p = evTarget(); if (!p) return 0;
  let tx = p.x | 0, tz = p.z | 0;
  if (lead) {
    const T = evPolar(p.yaw, -100);   // 800F8870: 8006FE90(800A89F4, -100) x 10 x lead (integer, events.js; pitch taken as 0)
    tx = (Math.imul(T.X * 10, lead) + tx) | 0; tz = (Math.imul(T.Z * 10, lead) + tz) | 0;
  }
  // in the cone -> relax, 0. lead != 0 tests the REMEMBERED point (800F801C), the record's own bug, kept
  if (lead ? r0bConeMem(a) : r0bConeAt(a, 0x2C, tx, tz)) { r0bRelax(ai); return 0; }
  if (!relax) r0bTrack(a); else r0bRelax(ai);
  const fast = ai.inView, rate = fast ? turn : Math.trunc(r0bS16(turn) / 3);   // flag 0x40 triples the rate
  const right = r0bSide(a, tx, tz) >= 0;
  ai.yaw = (ai.yaw + (right ? rate : -rate)) & 0xfff;
  return (right ? 1 : -1) * (fast ? 0x30 : 0x10);
}
// +0x364, the head-track offset: back toward 0 by 128 (port0b decay)
function r0bRelax(ai) { ai.off = ai.off > 0 ? Math.max(0, ai.off - 0x80) : Math.min(0, ai.off + 0x80); }
// port0b track: the side of the player against pos + 8006FE90((0, yaw + offset, 0), 20); > 0 -> -128 while the offset
// is >= -767, else +128 while it is < 768 (the bounds differ by one, as the game has them)
function r0bTrack(a) {
  const ai = a.ai, p = evTarget(), ax = a.o.position.x | 0, az = a.o.position.z | 0, O = evRotv(0, r0bGY(a) + ai.off, 20);
  if (!p) return;
  const d = r0bSideI(ax, az, ax + O.X, az + O.Z, p.x | 0, p.z | 0) > 0 ? -128 : 128;
  if (d < 0 ? ai.off >= -767 : ai.off < 768) ai.off += d;
}
// FUN_800F8C7C(actor, x, z, relax, turn): 0 while the remembered point is in the cone (relaxing); else head-track or
// relax, then +-turn by the side of (x, z) -> +-16
function r0bSteerTo(a, x, z, relax, turn) {
  if (r0bConeMem(a)) { r0bRelax(a.ai); return 0; }
  if (!relax) r0bTrack(a); else r0bRelax(a.ai);
  const right = r0bSide(a, x, z) >= 0;
  a.ai.yaw = (a.ai.yaw + (right ? turn : -turn)) & 0xfff;
  return right ? 16 : -16;
}
// FUN_800F8454(actor, d, turn) as port0b.js has it: turn 0 rolls rand % 100 + 51 first (every call); probe d*1000 ahead,
// clear -> S+0 = 0, -1. With S+0 == 0 the side comes from WHICH wall the probes at +0x400 (r1) and -0x400 (r2) hit:
// the same wall as ahead -> 1 (r1) / 2 (r2); r1 clear -> 2, or a roll when r2 is clear too; both hit other walls ->
// 8007C53C (the distance to wall r's line, controls.js wallLine; list 1's row r even when r came from list D, as the
// game reads it) under 1000 rolls, else 0 (no turn); r1 hits and r2 is clear -> 1. A roll is (rand & 1) + 1. Then 1
// turns -turn, 2 +turn (3, the wander's, none). Returns the wall index. It used to pick by hit / no hit only.
function r0bAvoid(a, d, turn) {
  const ai = a.ai, s = ai.s;
  if (r0bS16(turn) === 0) turn = gameRand() % 100 + 51;
  const r = r0bProbeIdx(a, ai.yaw, d * 1000);
  if (r === -1) { s.b0 = 0; return -1; }
  if (!s.b0) {
    const r1 = r0bProbeIdx(a, ai.yaw + 0x400, d * 1000), r2 = r0bProbeIdx(a, ai.yaw - 0x400, d * 1000);
    let side;
    if (r === r1) side = 1;
    else if (r === r2) side = 2;
    else if (r1 === -1) side = r2 === -1 ? -1 : 2;
    else if (r2 !== -1) {
      const w = typeof nav !== 'undefined' && nav.walls ? nav.walls[r] : null;   // OPEN: a list-D index past list 1's end reads past the table in the game
      side = w && wallLine(a.o.position.x, a.o.position.z, w) < 1000 ? -1 : 0;
    } else side = 1;
    if (side === -1) side = (gameRand() & 1) + 1;
    s.b0 = side;
  }
  ai.yaw = (ai.yaw + (s.b0 === 1 ? -turn : s.b0 === 2 ? turn : 0)) & 0xfff;
  return r;
}
// FUN_800F8FD4(actor, relax, turn): memory wander
function r0bMemWander(a, relax, turn) {
  const ai = a.ai, s = ai.s, p = evTarget(); if (!p) return;
  const wall = r0bProbe(a, ai.yaw, 1000);
  // port0b 800F8FD4: S+5 set -> a wall steers to the player, else go; clear -> go while the timer is not 0 and no wall.
  // go: S+5 = 0, steer to the point, timer - 1 (a halfword: a negative rand % 40 runs until a wall). Otherwise a new
  // point when the player is under 30000 away (the old one is kept beyond), then S+5 = 1 and timer = rand % 40.
  let go = false;
  if (s.b5) { if (wall) { r0bSteer(a, 0, 0, 0x80); return; } go = true; }
  else if (s.tE !== 0 && !wall) go = true;
  if (go) { s.b5 = 0; r0bSteerTo(a, s.mx, s.mz, relax, r0bS16(turn)); s.tE = r0bS16(s.tE - 1); return; }
  if (r0bDist(a) < 30000) {
    // RotMatrix_gte((0, +-341, 0)) then RotTrans of the SVECTOR (player - actor) in 16 bits (lhu - lhu, stored as a
    // short: a distance past 32767 wraps), >> 12 of the whole row sum (GTE MVMVA sf 1; TR is 0 from the probe's rotv)
    const ax = a.o.position.x | 0, az = a.o.position.z | 0;
    const M = eulRot([0, (s.b4 ^= 1) ? 341 : -341, 0], false, true);
    const dx = r0bS16((p.x | 0) - ax), dz = r0bS16((p.z | 0) - az);
    s.mx = (((M[0] * dx + M[2] * dz) >> 12) + ax) | 0;
    s.mz = (((M[6] * dx + M[8] * dz) >> 12) + az) | 0;
  }
  s.b5 = 1; s.tE = r0bS16(gameRand() % 40);
}
// FUN_800F941C: may pounce
function r0bPounceOk(a) {
  const d = r0bDist(a);
  // 800F941C: the steer (0, 0, 48) runs first and turns the actor unless the player is already inside +-0x2C
  if (a.ai.s.t1A !== 0 || r0bSteer(a, 0, 0, 0x30) !== 0) return false;
  return d >= 4000 && d <= 6000 && r0bCone(a, 0x155);
}
// FUN_800F9568: strafe
function r0bStrafe(a) {
  const ai = a.ai, s = ai.s;
  if (s.t1C === 0 || s.t1C > 50) {
    s.t1A = r0bS16(gameRand() % 10); s.t1C = r0bS16(gameRand() % 60 + 10);   // signed: a negative timer runs long
    const sp = r0bSideProbe(a, 2000);                  // 800F9248(actor, 2): 2000
    if (sp === 1) s.b0 = 1; else if (sp === 2) s.b0 = 0; else s.b0 = gameRand() & 1;   // 0 and 3 both roll (800F9568)
  } else s.t1C = r0bS16(s.t1C - 1);
  if (s.t1A === 0) r0bAvoid(a, 1, 0x100);
  else { ai.yaw = (ai.yaw + (s.b0 === 0 ? 0x40 : -0x40)) & 0xfff; s.t1A = r0bS16(s.t1A - 1); }
}

function r0bMove(a, sp) {
  const ai = a.ai;
  const v = evPolar(ai.yaw, -sp);   // 8006FE90(+0x1C4, +0x87C, -sp): ai.yaw is the game yaw + 0x800 (integer, events.js)
  const st = bodySlide(a, a.o.position.x, a.o.position.z, v.X, v.Z);
  a.o.position.x = st.x; a.o.position.z = st.z;
}
// The record's own request (port0b.js req): +0x31A = +0x860 = id, +0x85C = 1, +0x8B0 = mode, +0x320 &= ~0x800C. It does
// not touch +0x862 (the start offset stays 0: nothing in 0x0B writes it). 8007FF80 commits +0x31A into +0x318 after
// the same tick; the clip commits two frames later (8007FFA4 + 800807B4, rec1c.js r1cCommitWait): the frame after the
// request runs no tick and no mover, the next commits (ci = srcii) and ticks. Mode <= 1 (r1cHold) never happens here.
// Modes (census tools/vm/reqlog.js, 2/1 2/1a 2/1k 16/7z 16/10): 0x10 everywhere, the sighting roar 0x40, get-up 0x80.
function r0bClip(a, id, mode = 0x10) {
  const ai = a.ai, an = ai.an; ai.sub = id; ai.first = true; ai.ph = 0;   // 8007FF80: +0x318 = +0x31A, +0x31C = 0
  an.pending = id; an.pendingMode = mode; an.cp = true; an.wait = mode > 1 ? 1 : 2; an.end8 = false;
}
// Part `part`'s [ci, ti, marks] this tick from the clip's key trace (trace_clips.py; rec1c.js anim.Key), or null.
function r0bKey(a, part) {
  const an = a.ai.an, c = a.meta && a.meta.clips && a.meta.clips.find(k => k.clip === an.clip);
  const t = c && ((c.keys_m && c.keys_m[an.TK]) || (typeof r1cNoTrace === 'function' && r1cNoTrace(a, c, an)) || c.keys);
  if (!t) return null;
  const r = t.rec[part]; if (!r) return null; const n = r.length >> 2;
  if (an.cf === 0) return [0xFFFF, t.start[part], 0];   // commit tick: ci = srcii (above every key)
  let i = an.cf - 1;
  if (i >= n) i = t.loop >= 0 ? t.loop + (i - t.loop) % (n - t.loop) : n - 1;
  return [r[i * 4], r[i * 4 + 1], r[i * 4 + 2]];
}

function r0bInit(a) {
  const ai = a.ai = {sub: 0, yaw: (a.e.yaw + 0x800) & 0xfff, off: 0, f: 0, pf: 0, first: true, inView: false, started: 0, ph: 0,
                     an: {clip: 0, mode: 0x80, Off: 0, cf: 0, pending: -1, pendingMode: 0x10, cp: false, wait: 0, end8: false,
                          get TK() { return String(this.mode); }},
                     s: {b0: 0, b1: 0, b2: 0, b4: gameRand() & 1, b5: 0, b6: 0, b7: 0, b8: 0, b9: 0, bA: 0, bB: 0, bC: 0,
                         tE: 0, t14: 0, w16: 0, t18: 0, t1A: 0, t1C: 0, roared: 0, hits: 0, mx: 0, mz: 0, cnt: 0, cntPrev: 0,
                         px: a.o.position.x, pz: a.o.position.z}};
  a.r0b = true;
  const c0 = (a.e.f14 | 0) & 0x7fff;                 // spawn clip +0x85E = entry +0x14 & 0x7FFF (80076E78); +0x16 only seeds the hp roll
  // the spawn clip (+0x85E) is no request: shown at once (its key state before the first tick is not measured: OPEN)
  const sc = a.meta.clips.some(c => c.frames && c.clip === c0) ? c0 : 0;
  ai.sub = sc; ai.an.clip = sc; aiPlay(a, sc) || (a.clip && a.clip.clip === sc && (a.f = 0));
  return ai;
}

// A shot stores its damage (+0x330) and flag 0x10; the tick resolves it after the body (800FB1FC -> 800FAAE8).
function r0bHit(a, dmg) {
  const ai = a.ai || r0bInit(a); ai.hitQ = (ai.hitQ | 0) + dmg;   // 800FAAE8 subtracts every queued part (+0x324 / +0x330): a piercing shot queues several (fork)
}
// FUN_800FAAE8, the hit. Returns true when the hit was dodged (damage discarded).
function r0bHitResolve(a, dmg) {
  const ai = a.ai, s = ai.s;
  if (s.b7 === 0) {
    if (a.php <= 0) return false;
    s.w16 = 0; s.b6 = 0;
    if (![13, 14, 15, 17, 18].includes(ai.an.clip)) {            // +0x85E, the playing clip
      if (s.t18 > 0 && !(ai.ShadowY | 0)) {   // and on the ground (800FAB98: *(+0x8BC)+0xB0 == 0; not during the drop-in)
        if (++s.hits >= 3) {
          s.hits = 0;
          const sp = r0bSideProbe(a, 1000);
          if (sp !== 3) { s.b6 = sp === 1 ? 1 : sp === 2 ? 2 : (gameRand() & 1) + 1; return true; }   // S+24 untouched (800FAAE8 returns first)
        }
      } else s.hits = 0;
    }
  }
  s.t18 = R0B_WINDOW;
  a.php -= dmg; s.w16 += dmg;
  if (a.php <= 0) {
    // 800FAAE8: 8008063C(actor, +0x850), the kill hook (events.js evDropPickup: only a Tyrant drops), then sound 0, clip 15
    a.dead = true; if (typeof evDropPickup === 'function') evDropPickup(a); r0bSnd(a, 0); r0bClip(a, 15); return false;
  }
  if (s.b7 === 0) {
    if ([13, 14, 17, 18].includes(ai.an.clip)) { r0bSnd(a, 2); r0bClip(a, 15); }   // the playing clip +0x85E - 13 in {0, 1, 4, 5}
    else if (ai.an.clip !== 15) {                                    // clip 15: no reaction
      r0bSnd(a, 2);
      if (gameRand() % 100 < 8) r0bClip(a, 15);           // signed: every negative roll is < 8
      else if (gameRand() % 100 < 20) r0bClip(a, 8);
    }
  }
  return false;
}

// the event banks as rec16.js reads them (bank 4 = the evFlags field, the others "bank:id" tokens)
function r0bFlag(bank, id) {
  const b = typeof R16_BANKS !== 'undefined' ? R16_BANKS.indexOf(bank >>> 0) : -1;
  return b === 4 ? evFlag(id) : b >= 0 && evTok().includes(b + ':' + id);
}
// body scale +0x170..178: 0 hides the model (the shadow is not tested on it and stays)
function r0bScale0(a, on) {
  const ai = a.ai; if (!!ai.sc0 === on) return;
  ai.sc0 = on;
  if (on) { ai.sc1 = a.o.scale.x; a.o.scale.setScalar(1e-4); } else a.o.scale.setScalar(ai.sc1 || 1);
}
// 800FAEBC: the first tick's room hook (re-demo fork, redb-checked). Stage 13 room 0: kill bit 199 (0x800636F0) clear
// -> +0x29 = 0 (never drawn or ticked again); flag 51 (0x80063750) set -> z = -6336; else the drop-in: S+8 = 22 (sub 17
// waits), S+9 = 2 (800FA2D4 lowers it), S+12 = 1, scale 0, and the shadow height +0x8BC->+0xB0 and Y both -1000.
// Stage 7 room 3 and 13 room 6: S+11 = 1, which makes 800F812C also test collision list D (r0bListD).
function r0bRoomHook(a) {
  const ai = a.ai, s = ai.s, ev = evData && evData.rooms && evData.rooms[0], st = ev ? ev.stage | 0 : -1, rm = ev ? ev.room | 0 : -1;
  if (st === 13 && rm === 0) {
    if (!r0bFlag(0x800636F0, 199)) { ai.off29 = true; a.o.visible = false; return; }
    if (r0bFlag(0x80063750, 51)) { a.o.position.z = -6336; return; }
    s.b8 = 22; s.b9 = 2; s.bC = 1;
    r0bScale0(a, true);
    ai.ShadowY = (ai.ShadowY | 0) - 1000; a.o.position.y -= 1000;
    return;
  }
  if ((st === 7 && rm === 3) || (st === 13 && rm === 6)) s.bB = 1;
}

function r0bTickOne(a) {
  a.ai.d868 = undefined; a.ai.ticks = (a.ai.ticks | 0) + 1;            // 1 = the first tick: parts never stepped (evDist868)
  const ai = a.ai, s = ai.s, p = evTarget(), d = (ai.d868 = r0bDist(a));   // p: the lure / play mode's player, or nobody (null)
  if (ai.off29) { a.o.visible = false; return; }                       // 800FAEBC's +0x29 = 0
  const an = ai.an;
  // first tick (800FB1FC, S+3 == 0): spawned roaring (clip 3) -> alert 1; the spawn clip is requested again at mode 2
  if (!ai.started) {
    ai.started = 1; r0bRoomHook(a); if (ai.off29) return;
    if (an.clip === 3) r0bAlert = 1; r0bClip(a, an.clip, 2);
  }
  // clip frame counter S+0x10 / S+0x12 from part 1 (+0x1D8): 0 while ti < ci (commit + blend), else +1 per tick
  const k1 = r0bKey(a, 1);
  if (k1) { if (k1[1] < k1[0]) s.cnt = 0; else { s.cntPrev = s.cnt; if (s.cnt !== k1[0]) s.cnt++; } }
  else { s.cntPrev = s.cnt; s.cnt = a.f | 0; }   // no trace: the shared animation's frame
  // +0x320 bit 3 (8007FE5C, set before the tick, cleared by the next request); no trace: the frame wraps
  if (!k1 && a.clip && a.f < ai.pf && !ai.first) an.end8 = true;
  ai.pf = a.f; ai.first = false;
  const ended = an.end8, fr = s.cnt;
  // scratch +0x30: the tick saves the position after the handler, but the game's mover applies
  // +0x87C AFTER that, so the saved point is one frame behind the handler's view. The viewer moves
  // inside the handler, so the equivalent is the position at the start of the previous tick.
  s.px = s.qx === undefined ? a.o.position.x : s.qx; s.pz = s.qz === undefined ? a.o.position.z : s.qz;
  s.py = s.qy === undefined ? a.o.position.y : s.qy;
  s.qx = a.o.position.x; s.qz = a.o.position.z; s.qy = a.o.position.y;
  if (s.b8 > 0) s.b8--; else if (ai.sc0) r0bScale0(a, false);    // 800FB32C: S+8 counts down, then scale 0 -> 4096

  // the mode +0x316 (table 0x800FC1E8): 1, 2 and 3 run the sub-state table, 0 and 4 are empty. The spawn sets 1
  // (800770E0); script op 0x2B sets 4 and saves the old mode in +0x858, op 0x2C restores it (80089B34 / 80089BB8).
  // OPEN: the viewer does not drive ops 0x2B / 0x2C yet, so ai.mode stays undefined = 1 outside the harness.
  const mode = ai.mode === undefined ? 1 : ai.mode;
  if (mode >= 1 && mode <= 3) switch (ai.sub) {
    case 0:
      if (r0bHeard(a)) r0bClip(a, 1); else if (r0bSeen(a)) r0bClip(a, 2);
      break;
    case 4:
      if (r0bHeard(a)) { s.b2 = 0; r0bClip(a, 6); }        // 800F9F58: both tests run, seen overwrites
      if (r0bSeen(a)) { s.b2 = 1; r0bClip(a, 6); }
      break;
    case 6:
      if (ended) r0bClip(a, s.b2 === 0 ? 1 : 2);
      break;
    case 1: {
      if (r0bAlert === 2 && !s.roared) r0bSteer(a, 0, 0, 0x30);
      else if (s.t14 === 0) {
        if (!r0bProbe(a, ai.yaw, 2000)) { s.b0 = 3; r0bMemWander(a, 1, 0x10); }
        // 800F976C: a short 10 after a strafe; after the wander (S+0 = 3) 51..82 frames and S+0 = rand & 1 = the turn side
        else { s.tE = 0; if (s.b0 < 3) s.t14 = 10; else { s.t14 = (gameRand() & 31) + 51; s.b0 = gameRand() & 1; } }
      } else { ai.yaw = (ai.yaw + (s.b0 === 0 ? 0x14 : -0x14)) & 0xfff; s.t14--; }
      r0bMove(a, R0B_WALK);
      r0bSteps(a, 8, 42);
      if (r0bSeen(a) && r0bAlive()) { s.b0 = 0; r0bClip(a, 2); }
      else if (!r0bAlive() && d <= 999) { s.b0 = 0; r0bClip(a, 12); }   // 800F976C: 999 < +0x868 returns
      break;
    }
    case 2: {
      if (!r0bAlive()) { r0bClip(a, 1); break; }
      if (ai.ph === 0) { s.w1E = (gameRand() % 3 + 5) * 1000; ai.ph = 1; }   // 800F9ABC phase 0: S+30, never read
      if (s.b6) { ai.yaw = (ai.yaw + (s.b6 === 1 ? -0x100 : 0x100)) & 0xfff; s.b7 = 10; s.b6 = 0; }
      if (d < 4001) s.bA = 1;
      if (s.b7 > 0) { s.b7--; r0bMove(a, R0B_RUN); r0bSteps(a, 16, 5); break; }
      if (s.b1 === 0 && !r0bWallBetween(a)) {
        if (!s.bA) {
          if (!ai.inView) r0bSteer(a, 0, 10, 0x100);
          else if (s.t1A === 0) {
            if (d < 6000) {
              if (r0bPounceOk(a)) { r0bClip(a, 17); r0bSnd(a, 4); s.b1 = 1; s.t1A = 30; }   // and still runs this tick
              else r0bSteer(a, 0, 0, 0x40);
            } else r0bMemWander(a, 1, 0x40);
          } else { s.t1A--; if (r0bSteer(a, 0, 0, 0x40) === 0) s.t1A = 0; }   // 800F9ABC: count, then steer; in the cone ends it
        } else { r0bStrafe(a); if (d >= 6000) s.bA = 0; }
      } else if (s.b1 === 0) {
        // 8007C4D0(S+48, position): SquareRoot0 of the 32-bit x / y / z square sum (events.js sqrt0); was a float hypot
        const mx = (a.o.position.x - s.px) | 0, my = (a.o.position.y - s.py) | 0, mz = (a.o.position.z - s.pz) | 0;
        const moved = sqrt0((Math.imul(mx, mx) + Math.imul(my, my) + Math.imul(mz, mz)) | 0);
        if (moved < 81) ai.yaw = (ai.yaw + 0x80) & 0xfff; else r0bAvoid(a, 1, 0x120);
      } else {
        // 800F9ABC: the nudge only when the avoid hit a wall, by the avoid side; timer ends at 1 -> 0
        if (r0bAvoid(a, 1, 0x120) !== -1) ai.yaw = (ai.yaw + (s.b0 === 1 ? -0x10 : s.b0 === 2 ? 0x10 : 0)) & 0xfff;
        if (s.t1A-- === 1) { s.b1 = 0; s.b0 = 0; }
      }
      r0bMove(a, R0B_RUN);
      r0bSteps(a, 16, 5);
      break;
    }
    case 3:
      if (ai.ph === 0) { if (sndCueEq(s, 'q3', fr, [4])) r0bSnd(a, 11); if (fr === 4) ai.ph = 1; break; }   // 800FB6FC: sound 11 at frame 4 (cued)
      if (fr === 20 && r0bAlert === 1) r0bAlert = 2;
      if (ended) { s.b1 = 0; r0bClip(a, 2); }
      break;
    case 17: {
      if (s.b8 > 0) break;
      r0bMove(a, R0B_RUN);
      r0bSteps(a, 2, 23);
      // 800FA368: raised (shadow height < 0): S+9 1 sets +0x320 |= 0x8000 (nothing sets 1 in this record: unreached),
      // 2 lowers both by 100 a tick and lands both at 0
      if ((ai.ShadowY | 0) < 0) {
        if (s.b9 === 1) ai.fl8000 = true;
        else if (s.b9 === 2) {
          ai.ShadowY += 100; a.o.position.y += 100;
          if (ai.ShadowY >= 0) { a.o.position.y = 0; ai.ShadowY = 0; s.b9 = 0; }
        }
      }
      if (s.b6) { ai.yaw = (ai.yaw + (s.b6 === 1 ? -0x100 : 0x100)) & 0xfff; s.b7 = 20; s.b6 = 0; }
      if (s.b7 > 0) s.b7--;                          // 800FA2D4 counts the cooldown here too
      if (fr < 19) break;
      // in view (+0x320 & 0x40), not "no wall": 800FA2D4. From frame 27 the side turn runs on EVERY tick, and a probe
      // with no wall on either side turns -0x80 too (r 0 / 1 / 3 -> -0x80, 2 -> +0x80)
      if (d < 1500 && ai.inView && r0bAlive() && !s.bC && fr < 27) { s.b1 = 1; r0bClip(a, 18); break; }   // the request clears bit 3
      if (fr >= 27) {
        s.bC = 0;
        const sp = r0bSideProbe(a, 1000);
        ai.yaw = (ai.yaw + (sp === 2 ? 0x80 : -0x80)) & 0xfff;
      }
      if (ended) r0bClip(a, r0bAlive() ? 2 : 1);
      break;
    }
    case 18: {
      // 800FA65C phase 0: the bite (damage type 6) and nothing else this tick
      if (ai.ph === 0) {
        ai.ph = 1;
        // the bite needs the player in state 1 (*0x800B7F6C) and free; the lure stands in for a live player
        if (p && r0bAlive() && !(typeof play !== 'undefined' && play.on && playerGrabbed())) r0bSnd(a, 9);
        if (typeof play !== 'undefined' && play.on && !play.dead && !playerGrabbed()) {
          let atk = R0B_BITE; if (play.half) atk = Math.trunc(atk / 2);
          play.hp -= atk; play.flash = 8; play.last = `${a.meta.id} bites you for ${atk}`;
          if (play.hp <= 0) { play.hp = 0; play.dead = true; play.last = 'you are dead'; }
        }
        break;
      }
      if (!r0bAlive()) { r0bClip(a, 19); break; }
      ai.yaw = (ai.yaw + 0x75) & 0xfff;
      if (ended) {
        const sp = r0bSideProbe(a, 2000);
        if (sp === 1) s.b0 = 2; else if (sp === 2) s.b0 = 1;
        else if (p) {
          // 0 / 3: which side of the player's facing line the actor is on, the line led by 800B4058 (-80 rest,
          // -150 run, +60 back): 8006FE90(800A89F4, 800B4058) (fork port0b.js; not 80083164), a negative length points forward
          const B = evPolar(p.yaw, zg.b4058), fx = B.X, fz = B.Z;
          s.b0 = fz * (a.o.position.x - p.x) - fx * (a.o.position.z - p.z) >= 0 ? 2 : 1;
        }
        r0bSnd3(a, 12, 1);
        r0bClip(a, 2);
      }
      break;
    }
    case 19: case 20: {
      // 800FA88C / 800FA99C: phase 0 waits until part 1 plays forward (ci < ti), phase 1 until its key[ti + 1] is a
      // control word, phase 2 requests the next clip (19 -> 20, 20 -> 12): one tick each, not the end flag
      const k = r0bKey(a, 1);
      if (!k) { if (ai.sub === 20 && sndCueEq(s, 'q20', fr, [29])) r0bSnd3(a, 14, 8); if (ended) r0bClip(a, ai.sub === 19 ? 20 : 12); break; }
      if (ai.ph === 0) { if (k[0] < k[1]) ai.ph = 1; }
      else if (ai.ph === 1) { if (ai.sub === 20 && sndCueEq(s, 'q20', fr, [29])) r0bSnd3(a, 14, 8); if (k[2] & 1) ai.ph = 2; }   // 800FA99C: (14, 8) at frame 29 (cued)
      else if (ai.ph === 2) r0bClip(a, ai.sub === 19 ? 20 : 12);
      break;
    }
    case 12:
      if (sndCueEq(s, 'q12', fr, [60])) r0bSnd(a, 6);  // 800FA070: the feed's sound (cued)
      if (r0bAlive()) { const h = r0bHeard(a); if (r0bSeen(a)) r0bClip(a, 2); else if (h) r0bClip(a, 1); }   // 800FA078: both requests run, the second (seen, clip 2) wins
      break;
    case 8:
      if (fr >= 4) r0bClip(a, (gameRand() % 100 < 5 || s.w16 >= 100) ? 15 : 2);
      break;
    case 15:
      if (sndCueEq(s, 'q15', fr, [16])) r0bSnd(a, 3);  // 800FA1BC (cued)
      if (!a.dead) r0bSteer(a, 1, 0, 0x30);
      if (p) {                                       // pushed 80 along the player's facing every tick (800FA1BC: 80083164(800A89F4, +0x87C, -80), no frame limit)
        const q = evRotv2(0, p.yaw - 0x800, 0, -80);   // integer (events.js); the player's pitch taken as 0
        const st = bodySlide(a, a.o.position.x, a.o.position.z, q.X, q.Z);
        a.o.position.x = st.x; a.o.position.z = st.z;
      }
      if (ended) { if (a.dead) { ai.sub = 99; a.f = Math.max(0, (a.clip ? a.clip.frames : 1) - 1); } else r0bClip(a, 5, 0x80); }   // get-up at 0x80 (800FB800 area: req(5, 128))
      break;
    case 5:
      r0bSteer(a, 1, 0, 0x30);
      if (ended) r0bClip(a, 3);
      break;
    case 10: case 11: {
      // 800FB9F8 / 800FBAAC: the PLAYER's facing (800A89F6) against the actor's, |difference| 0x401..0xBFF -> clip 2
      r0bSteer(a, 1, 0, 0x30); r0bMove(a, R0B_RUN);
      const dd = (p.yaw - ai.yaw) & 0xfff;
      if (dd >= 0x401 && dd <= 0xBFF) r0bClip(a, 2);
      break;
    }
    case 99: a.f = Math.max(0, (a.clip ? a.clip.frames : 1) - 1); break;   // dead, hold
  }
  if (s.b0 > 2 && mode !== 1) s.b0 = 0;   // 800FB388: the MODE (+0x316) is not 1, not the sub-state (a kill kept 3: diff0b.js s2_1 HIT)
  // after the body (800FB1FC): a queued hit -> 800FAAE8, then a pending dodge turn requests clip 2; else the sighting
  // roar (alert 2, alive, playing clip +0x85E != 3, not yet roared, player inside +-0x1E) requests clip 3 at 0x40
  if (ai.hitQ !== undefined) {
    const dmg = ai.hitQ; ai.hitQ = undefined;
    const dodged = r0bHitResolve(a, dmg);
    if (typeof play !== 'undefined' && play.on) {
      play.last = `${a.meta.id} ${dodged ? 'DODGED' : '-' + dmg} (${Math.max(0, a.php)}/${a.phpMax})`;
      if (a.dead && !ai.counted) { ai.counted = 1; play.kills++; }
      if (typeof playHud === 'function') playHud();
    }
    if (s.b6) r0bClip(a, 2);
  } else if (r0bAlert === 2 && r0bHpLeft(a) && an.clip !== 3 && !s.roared && r0bCone(a, 0x1E)) { r0bClip(a, 3, 0x40); s.roared = 1; }
  if (s.t18 > 0) s.t18--;
  a.o.rotation.y = ((ai.yaw + 2048) & 0xfff) * Math.PI / 2048;
}

function r0bTick() {
  if (gameDrives() || typeof evActors === 'undefined' || !evGroup || evSeq || !evPlayer) return;
  // 800FB0F0, every actor's spawn init, zeroes the record-wide alert before any actor ticks (port0b.js); the viewer inits
  // on the first tick, so a fresh spawn (room load, playReset: no 0x0B actor has its state yet) clears it here. It used to
  // carry over from the last room / reload (7/1: an actor steered for alert 2 on its first tick, 16 off the VM's yaw).
  if (!evActors.some(a => a.grp === evGroup && a.e && a.e.behaviour === 0x0B && a.r0b && a.ai)) r0bAlert = 0;
  for (const a of evActors) {
    if (!a.e || a.e.behaviour !== 0x0B || !a.o.visible || evDormant(a)) continue;
    if (!a.r0b || !a.ai) r0bInit(a);   // playReset clears a.ai
    const an = a.ai.an;
    an.cf++;
    if (an.cp) {
      if (an.wait > 0) { an.wait--; continue; }
      an.clip = an.pending; an.mode = an.pendingMode; an.cp = false; an.cf = 0;   // 8007FFA4: +0x85E = +0x860, mode +0x8B0
      aiPlay(a, an.clip) || (a.clip && a.clip.clip === an.clip && (a.f = 0));
    }
    // 8007FE5C, before the tick (no request pending): +0x320 |= 8 when part 0 (800A2B78[0x0B] = 0) has a control word
    // at key[ti + 1] and rframe < 0x15 (trace marks bit 0 and bit 4)
    const k0 = r0bKey(a, 0); if (k0 && (k0[2] & 0x11) === 0x11) an.end8 = true;
    r0bTickOne(a);
  }
  // 80080400 (flag 0x40) runs after the AI and the move, so the AI reads last frame's value (rec1c.js r1cInView; fork)
  for (const a of evActors) if (a.ai && a.e && a.e.behaviour === 0x0B && a.o.visible && !evDormant(a) && !a.ai.off29) { const t = evTarget(); a.ai.inView = !!t && zInView(a, t); }
}
gameEvery(r0bTick);
