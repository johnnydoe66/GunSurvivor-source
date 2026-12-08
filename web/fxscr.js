// Script sprites that enemy records spawn, run as the object-list slot runs them (TEST.BIN 0x800BD648, 180 x 0x44).
// Pure: no THREE, no DOM. fx.js draws them in viewer mode; tools/vm/bubbletest.js replays the game's own records
// (bubbletrace.js) through it frame by frame. In game mode the game's records draw themselves (gamevm.js gvmBoards).
//
// A slot here is the record's fields by name, in the game's units:
//   x, y, z     drawn point +0x10 (x>>2), +0x12, +0x18 (z>>4)       hw, hh  +0x14 / +0x16 (half size = 10 * these)
//   bx, by, bz  the script's base +0x26 / +0x28 / +0x2A                sc      +0x34 (ushort, 0x100 = 1.0)
//   fl          +0x1C                                                  fi, t   frame index +0x1E, timer +0x1A
//   f30, f2C    the spawner's own words (+0x30 velocity, +0x2C growth for the bubble)
//   set         {seq: [[rect, ticks]...], rects: [[du, dv, dx, dy, w, h]...]} (fx_export.py common, models/fx_common.json)
//
//   80094D58 sprSet    the template's w, h into +0x14/+0x16; +0x34 = 0x100
//   80094F78 sprAnim   base = drawn point; index 0; 80093E84(frame 0)
//   80093E84           frame i: -1 past the end. Else timer = ticks; for a world record (0x400) the yaw is 0x800A89F6
//                      (own +0x30 with 0x800; + +0x30 with 0x2000), and RotMatrixY(yaw) x (1000, 0, 0) = (X, 0, Z):
//                      sx = (dx * sc) >> 8; x = bx + trunc((trunc(sx * X / 50) - 160) / 4); z = bz + trunc(sx * Z / 800)
//                      sy = (dy * sc) >> 8; y = by + sy * 20 - 120
//                      flag 8: hw = (w * sc) >> 8, hh = (h * sc) >> 8. flag 0x20: x -= W * 8, y -= H * 8 (W, H = the
//                      scaled size with flag 8, else the rect's)
//   800948F0           timer--; below 1: index++ and 80093E84; -1 = the record dies (+0x1C = 1)
// Record 0x1E (ENEMPROG, bank-relocated):
//   800F8298 bubble    flags |= 0x41C; template 0x800A739C; k = (rand() >> 4) % 11 + 1; x = workm.t.x of coordinate k
//                      (actor +0x16C, stride 0x50) / 4, y = the root's t.y (+0x19C), z = workm.t.z / 16 (both truncated);
//                      sc = rand() % 32 + 32; +0x30 = -(rand() % 40 + 50); +0x2C = rand() % 16 + 16; script 0x800A7FD0
//   800F8224           800948F0, then while alive: by += +0x30, y keeps its offset from by; sc += +0x2C
//   800F8074 gun1e     flags |= 0x41C; template 0x800A743C, CLUT row + 2; variant 1 (+0x350): x = root t.x / 4,
//                      y = root t.y - 1500, z = root t.z / 16; else coordinate 9's world matrix x (-128, 1248, -32)
//                      (GsGetLw of a child coordinate), x + 50 in stage 5; sc = 0x80; script 0x800A74D4; step 800948F0
// Pickup glint (TEST, every item actor, 8008F2BC -> 8009980C kind 6 -> 800991A8):
//   item record    0x800B8888, 0x14 each, max 4 (80076770 fills it from spawn list 2): +0 type (the list's first short), +2 id,
//                  +4 actor, +0x10 flags = 0x800A476C[type] (8008F2A4, types below 0x5A). Flag 8: actor +0x29 = 0 (not
//                  drawn). Type 39: flag 2 only while bank-4 event flag 6 is set, else cleared and the actor hidden.
//   each tick      with flag 2: actor +0x866 += 1 (ushort, 0 at the spawn); on (& 31) == 0 and the id not taken (bitmap
//                  0x80063730): type 54 always; any other type only with the player state 0x800B7F6C != 3 and +0x29 set.
//                  Point = the actor's root t (+0x198, the list's x, y, z) + (200, -250 for types 13..15 else 0, 0).
//   800991A8 glint flags |= 0x41C; template 0x800A7388, tpage |= 0x20 (abr 1, B + F); x >> 2, y, z >> 4; sc 0x100;
//                  script 0x800A7B70 (4 lit ticks, then 80 on a transparent 8x8 rect); step 800948F0
//   Measured 1/2 (tools/vm/glinttrace.js): type 14 at (0, -500, 2704), first record on the 32nd tick, then every 32.
// Faucet drip (STG8 800EF9EC, room 1 = ROOM_8_04C: 80098810(7) loads EFFECTX package 7, then 8009980C(0, 0x1422, -0x3D4,
// -0x280, 0xF) -> 800A01E4, the emitter: a slot with flags |= 0x400, x >> 2, y, z >> 4, sc 0x28, +0x2C = 1, no sprite):
//   800A02A4 emit  +0x2C-- ; on 1: a slot (none free: try again next tick), flags |= 0x40C, template 0x800A7450, the
//                  emitter's x, y, z, sc 0x28, script 0x800A8508 (9 frames, 2 ticks each), step 800A039C, +0x2C = 0;
//                  the emitter's +0x2C = 150. So the first drop forms on the first tick, then one every 150.
//   800A039C       +0x2C = 0 (forming): 800948F0; once dead (+0x1C & 1) a falling slot: flags |= 0x40C, template
//                  0x800A7450 with +8/+A = 16 and u + 0x50, the forming drop's drawn x, y, z, sc 0x28, +0x30 = 0,
//                  +0x2C = 1, +0x14 = 2, +0x16 = (16 * 0x28) >> 8 = 2.
//                  +0x2C = 1 (falling): +0x30 += 8, y += +0x30; once y > -0x28B: sound 80080EEC(6, 2, v, v) with
//                  v = 0x80 - (sqrt(dx^2 + dz^2) >> 7) from the camera point (0x800A8A40/48), skipped at v <= 0;
//                  x = +0x26, z = +0x2A, y += 0x1E, script 0x800A8510 (frames 9-13, u + 0x50 carried over, so the
//                  GPU's byte u wraps), +0x2C = 2. +0x2C = 2: 800948F0 until it dies.
// Open (not confirmed): the falling slot's +0x26/+0x2A are never written for it; 800935E0 hands out the lowest free
// slot, which is the forming drop's own when nothing below it was freed, and then they are the forming drop's base (the
// emitter's x, z). Ported that way. The drip sound is not played in viewer mode (game mode plays the game's own).
// The coordinate index is the actor's own: entry j of +0x2C holds coordinate j - 1 of +0x16C (tools/vm/coordmap.js),
// the viewer model's coordinate j - 1.
const FXS = (() => {
  const s16 = v => (v << 16) >> 16;
  const tr = (a, b) => Math.trunc(a / b);
  // SquareRoot0 (8002AB6C): GTE LZCS, u = leading zeros & ~1, i = the top 8 bits (a >> (24 - u)), then
  // (SQRT[i - 64] << ((31 - u) >> 1)) >> 12 with SQRT (0x8005C7FC, 192 shorts) = floor(sqrt(i / 64) * 4096) (all 192
  // equal, read from the exe). Not floor(sqrt(a)): 71827792 gives 8444, not 8475 (the steam's v 63, not 62: VM 2/5).
  // a is d^2 in an int, so past 46340 units it wraps negative; the game then reads the words before the table
  // (events.js SQRT0_NEG, from the fork's VM read, 2026-10-05). The one copy is events.js sqrt0 (loaded first).
  const sqrt0 = a => window.sqrt0(a);
  // 0x80 - (|p - listener|_xz >> 7): the volume 800A039C (drip) and 800F1AA4 (steam) play bank 6 sounds at
  const vol6 = (dx, dz) => 0x80 - (sqrt0((Math.imul(dx, dx) + Math.imul(dz, dz)) | 0) >> 7);
  // rcos / rsin: the 4.12 table. ApplyMatrix (GTE MVMVA, sf = 1): (m * v) >> 12, an arithmetic shift.
  const rcos = a => Math.round(Math.cos((a & 0xFFF) * Math.PI / 2048) * 4096);
  const rsin = a => Math.round(Math.sin((a & 0xFFF) * Math.PI / 2048) * 4096);

  function apply(s, i, yaw) {                                     // 80093E84
    const seq = s.set.seq;
    if (i < 0 || i >= seq.length) return -1;
    const fr = seq[i], r = s.set.rects[fr[0]];
    s.t = fr[1]; s.ri = fr[0];
    let X = 0, Z = 0;
    if (s.fl & 0x400) {
      let y = yaw;
      if (s.fl & 0x800) y = s.f30;
      if (s.fl & 0x2000) y += s.f30;
      X = Math.floor(rcos(y & 0xFFF) * 1000 / 4096);
      Z = Math.floor(-rsin(y & 0xFFF) * 1000 / 4096);
    }
    const sx = s16((r[2] * s.sc) >> 8);
    if (s.fl & 0x400) {
      const q = tr(sx * X, 50);
      s.x = s16(s.bx + (tr(q - 160, 4)));
      s.z = s16(s.bz + tr(sx * Z, 800));
    } else s.x = s16((s.bx + sx - 160) * 16);
    const sy = s16((r[3] * s.sc) >> 8);
    s.y = s16((s.fl & 0x400) ? s.by + sy * 20 - 120 : (s.by + sy - 120) * 16);
    let W = r[4], H = r[5];
    if (s.fl & 8) { W = s16((r[4] * s.sc) >> 8); H = s16((r[5] * s.sc) >> 8); s.hw = W; s.hh = H; }
    if (s.fl & 0x20) { s.x = s16(s.x - W * 8); s.y = s16(s.y - H * 8); }
    return 0;
  }
  function start(s, set, yaw) {                                   // 80094F78
    s.set = set; s.fi = 0; s.bx = s.x; s.by = s.y; s.bz = s.z;
    apply(s, 0, yaw);
  }
  function step(s, yaw) {                                         // 800948F0
    s.t = s16(s.t - 1);
    if (s.t < 1) { s.fi = s16(s.fi + 1); if (apply(s, s.fi, yaw) === -1) s.dead = true; }
  }
  const STEP = {
    plain: step,
    bubble(s, yaw) {                                              // 800F8224
      step(s, yaw);
      if (s.dead) return;
      const nb = s16(s.by + s.f30);
      s.y = s16(nb + (s.y - s.by)); s.by = nb;
      s.sc = (s.sc + s.f2C) & 0xFFFF;
    }
  };
  // a new slot as 80094D58 leaves it: +0x14/+0x16 = the template's w, h (set.wh), +0x34 = 0x100
  function slot(set, fl, step) {
    const wh = set.wh || [0, 0];
    return {set, fl, step, sc: 0x100, hw: wh[0], hh: wh[1], x: 0, y: 0, z: 0, f30: 0, f2C: 0, fi: 0, t: 0, dead: false};
  }
  // 800F8298. co(k) -> [x, y, z] game world of coordinate k's origin; rootY = the root's t.y; rand() 0..0x7FFF
  function bubble(set, co, rootY, rand, yaw) {
    const s = slot(set, 0x41C, 'bubble');
    const k = ((rand() >> 4) % 11) + 1, p = co(k);
    s.x = s16(tr(p[0], 4)); s.y = s16(rootY); s.z = s16(tr(p[2], 16));
    s.sc = rand() % 32 + 32;
    s.f30 = -(rand() % 40 + 50);
    s.f2C = rand() % 16 + 16;
    start(s, set, yaw);
    return s;
  }
  // 800F8074. p = the flash point in game world: coordinate 9 x (-128, 1248, -32), where stage 5 adds 50 to x >> 2
  // (dx50); variant 1 = the root's t with y - 1500, no stage 5 term
  function gun(set, p, dx50, yaw) {
    const s = slot(set, 0x41C, 'plain');
    s.x = s16(tr(p[0], 4) + (dx50 ? 50 : 0)); s.y = s16(p[1]); s.z = s16(tr(p[2], 16));
    s.sc = 0x80;
    start(s, set, yaw);
    return s;
  }
  // 800991A8. p = the glint point in game world (item root t + (200, dy, 0))
  function glint(set, p, yaw) {
    const s = slot(set, 0x41C, 'plain');
    s.x = s16(tr(p[0], 4)); s.y = s16(p[1]); s.z = s16(tr(p[2], 16));
    start(s, set, yaw);
    return s;
  }
  // 80098DAC / 80098F9C: one bullet-hit cloud at p (game world), script set (blood / bloodB), sc 0xAA; y + 0x14
  function blood(set, p, yaw) {
    const s = slot(set, 0x41C, 'plain');
    s.x = s16(tr(p[0], 4)); s.y = s16(p[1] + 0x14); s.z = s16(tr(p[2], 16));
    s.sc = 0xAA;
    start(s, set, yaw);
    return s;
  }
  // 80098EE4: the CLUT row offset by the shot enemy. beh = +0x315 (behaviour), rec = the record type of its bank
  // (0x800B7DF0 + 4 * +0x84E)
  function bloodRow(beh, rec) {
    if (beh > 0x31) return Math.floor(beh / 10) === 11 ? (beh !== 0x6F ? 2 : 0) : 0;
    if ([0x1C, 0x10, 0x1E, 0x1A, 0x16, 0x1F, 0x20, 0x21].includes(rec)) return 2;
    return rec - 0x13 >= 0 && rec - 0x13 < 2 ? 1 : 0;
  }
  // 8009980C kind 0x1F (from the hit, 80070D10): rand() % 3 picks one or two clouds. sets = fx_common sets; p = the hit
  // point in game world (the game: the crosshair unprojected at the actor's depth, 8009BEC0)
  function hitBlood(sets, p, row, rand, yaw) {
    const k = ['', '_r1', '_r2'][row] || '', A = sets['blood' + k], B = sets['bloodB' + k];
    if (!A || !B) return [];
    const q = [p[0] - 8, p[1] - 8, p[2] - 8], r = (rand() % 3) | 0;
    if (r === 0) return [blood(A, p, yaw)];
    if (r === 1) return [blood(A, q, yaw), blood(B, p, yaw)];
    return [blood(B, q, yaw), blood(B, p, yaw)];
  }
  // 8009980C kind 2 = 80099AA8, the dust: gated by the (stage 0x800A8A5C, room 0x800B4218) table at 0x800A86A8, which
  // lists only 4/11 (y 0, CLUT row + 2) and 16/0 (y -300, row + 1); everywhere else it returns. mode = the call's 2nd
  // argument, row 0x800A86BC + 8 * mode: spread, scale range, period (-1 = every call), count (read from RAM).
  // 0x800C0704 counts the gated calls; a call spawns only when (0x800C0700 & period) == (count * 16) % period.
  // Each cloud: the bullet-hit blood template 0x800A734C and script 0x800A7968, x = (X + rand % spread) / 4,
  // y = the table's, z = (Z + rand % spread) / 16, scale 0x60 + rand % range. X, Z = actor +0x198 / +0x1A0.
  // Callers: record 0 800FC108 (mode 1 arm: 0 when the velocity or the yaw changed), 800FC2E0 (mode 2: 0 every tick),
  // 800FB30C (death: 1); record 0x10 800FCCDC / 800FCE60 / 800FD11C (3), 800FD300 (2, moving, not +0x320 & 0x200).
  // Neither room holds a record 0 / 0x10 actor (16/0: objects 0x38, 0x3D, 0x46; stage 4 has no room 11 on the disc),
  // so retail never reaches it: ported per the open-paths rule.
  const DUST_ROOMS = [[4, 11, 0, 2], [16, 0, -300, 1]];
  const DUST_MODE = [[300, 48, 31, 4], [600, 232, -1, 8], [800, 288, 7, 3], [1400, 232, -1, 16]];
  const dustN = {n: 0};
  function dust(sets, stage, room, mode, X, Z, frame, rand, yaw) {
    const R = DUST_ROOMS.find(e => e[0] === stage && e[1] === room), M = DUST_MODE[mode];
    if (!R || !M) return [];
    dustN.n = (dustN.n + 1) | 0;
    if (M[2] !== -1 && (frame & M[2]) !== (dustN.n * 16) % M[2]) return [];
    const set = sets['blood' + (['', '_r1', '_r2'][R[3]] || '')];
    if (!set) return [];
    const out = [];
    for (let i = 0; i < M[3]; i++) {
      const s = slot(set, 0x41C, 'plain');
      s.x = s16(tr(X + rand() % M[0], 4)); s.y = s16(R[2]); s.z = s16(tr(Z + rand() % M[0], 16));
      s.sc = s16(rand() % M[1] + 0x60);
      start(s, set, yaw);
      out.push(s);
    }
    return out;
  }
  // the faucet: 800A01E4's slot fields (x >> 2, y, z >> 4) -> an emitter that 800A02A4 ticks (fx.js rfxDripTick)
  function dripEmitter(x, y, z) { return {x: s16(x >> 2), y: s16(y), z: s16(z >> 4), c: 1}; }
  // 800A02A4, one tick: the forming drop, or null
  function dripTick(e, sets, yaw) {
    const c = e.c; e.c = s16(e.c - 1);
    if (c !== 1) return null;
    e.c = 0x96;
    const s = slot(sets.drip, 0x40C, 'drip');
    s.x = e.x; s.y = e.y; s.z = e.z; s.sc = 0x28; s.sets = sets;
    start(s, sets.drip, yaw);
    return s;
  }
  STEP.drip = (s, yaw) => {                                       // 800A039C
    if (s.f2C === 1) {
      s.f30 = s16(s.f30 + 8); s.y = s16(s.y + s.f30);
      if (s.y > -0x28B) {
        s.hitXZ = [s.x * 4, s.z * 16];                            // the drop's x, z for the sound's distance, before the base comes back
        s.x = s.bx; s.z = s.bz; s.y = s16(s.y + 0x1E);
        s.splashAt = [s.x, s.y, s.z];
        start(s, s.sets.splash, yaw); s.f2C = 2;
      }
      return;
    }
    step(s, yaw);
    if (s.dead && s.f2C === 0) {                                  // the falling drop, in the slot the forming one left
      const f = slot(s.sets.drop, 0x40C, 'drip');
      f.sets = s.sets; f.ri = 0; f.x = s.x; f.y = s.y; f.z = s.z; f.bx = s.bx; f.bz = s.bz;
      f.sc = 0x28; f.f30 = 0; f.f2C = 1; f.hw = 2; f.hh = (16 * 0x28) >> 8;
      s.spawn = f;
    }
  };
  // 0x800A476C, the item record's +0x10 by type
  const ITEM_FL = [6,6,6,6,6,6,6,6,6,0,6,6,6,6,6,6,6,0,0,0,4,4,4,4,0,0,0,0,0,0,0,0,2,6,6,6,6,6,6,6,0,6,0,6,6,6,6,6,6,6,
    0,0,6,6,0xE,6,0,0,0,0,0,0,0,0,4,4,4,4,4,4,4,4,4,4,4,4,4,0,0,0,0xA,0,0xFF,0xFF,0xA,0,0xFF,0xFF,6,0];
  // one item as the game sets it up and ticks it, nothing taken, player state 1. ev6 = bank-4 event flag 6.
  // -> {fl, drawn (+0x29), glint (spawns every 32 ticks), dy}
  function item(type, ev6) {
    let fl = type >= 0 && type < 0x5A ? ITEM_FL[type] : 0, drawn = !(fl & 8);
    if (type === 39) { if (ev6) fl |= 2; else { fl &= ~2; drawn = false; } }
    return {fl, drawn, glint: !!(fl & 2) && (type === 54 || drawn), dy: type >= 13 && type < 16 ? -250 : 0};
  }
  // Effect 0xE, a shot window's glass burst (STG12 800F0C34 on every hit: 8009980C(rec, 0, 0, 0, 0xE) -> 8009AAB4(rec, 0)).
  // 8009AAB4: M = trunc((A + B) / 2) of the window's corners (GsGetLw of both, super 0x800A8E3C = the world); the yaw
  // faces the burst away from the player (0x800A8A40 / 0x800A8A48): across x when |Ax - Bx| < |Az - Bz|, else across z.
  function glassYaw(a, b, M, px, pz) {
    if (Math.abs(a[0] - b[0]) < Math.abs(a[2] - b[2])) return M[0] < px ? 0x400 : 0xC00;
    return M[2] < pz ? 0 : 0x800;
  }
  // 8009A65C(M, glass = 1, yaw): 12 slots (stops early when 800935E0 has no free slot: the 180-slot list, not modelled),
  // each a 3D model record: flags | 0x424 (0x20 = drawn by 8009F5EC as model +0x22 of the loaded EFFECTX package,
  // 800C0760 + model * 0xEC), model (rand >> 3) & 1, the model's glass byte 800C070A = 1.
  //   x>>2, z>>4  M + RotMatrixY(yaw) x (rand % 2000 - 1000, 0, 0) (the first rand is 80011558's, the rest 8003A03C's)
  //   y           M.y + 0x230 - rand % 0x468;  sc +0x34 = rand % 0x38 + 0xC0 (0x100 = 1.0)
  //   vx +0x2E, vz +0x32 = RotMatrixY((yaw + rand % 0x3C - 0x1E) & 0xFFF) x (0, 0, -(rand % 0x4A) - 0x17); vy +0x30 =
  //   rand % 0xB4 - 0x78; rotation +0x24 / +0x26 = (rand >> 2) & 0xFFF (+0x28 untouched: 0); spin +0x2C = (rand % 7) * 2
  // RotMatrixY of the identity (0x80066320): (c, 0, s / 0, 1, 0 / -s, 0, c); ApplyMatrix (m * v) >> 12.
  const SHARD_SPIN = [[128, 128], [128, -64], [-128, -128], [-96, 96], [48, -80], [-144, -32], [80, 144]];   // 0x800A86EC, VM
  function glassBurst(M, yaw, rand, floor) {
    const out = [], c = rcos(yaw), sn = rsin(yaw);
    for (let k = 0; k < 12; k++) {
      const s = slot(floor, 0x424, 'shard');
      s.model = (rand() >> 3) & 1;
      const lat = s16(rand() % 2000 - 1000);
      s.x = s16(tr(M[0] + ((c * lat) >> 12), 4));
      s.y = s16(M[1] + 0x230 - rand() % 0x468);
      s.z = s16(tr(M[2] + ((-sn * lat) >> 12), 16));
      s.sc = rand() % 0x38 + 0xC0;
      const w = s16(-(rand() % 0x4A) - 0x17), vy = (yaw + rand() % 0x3C - 0x1E) & 0xFFF;
      s.vx = s16((rsin(vy) * w) >> 12); s.vz = s16((rcos(vy) * w) >> 12);
      s.f30 = s16(rand() % 0xB4 - 0x78);
      s.rx = (rand() >> 2) & 0xFFF; s.ry = (rand() >> 2) & 0xFFF; s.rz = 0;
      s.f2C = (rand() % 7) * 2;
      s.floor = floor;
      out.push(s);
    }
    return out;
  }
  // 8009AF78, a shard's tick: vy += 0x16; x>>2 += trunc(vx / 4), y += vy, z>>4 += trunc(vz / 16); rotation += the spin
  // pair (& 0xFFF). Landed (s16 y > 0): flags (| 0x41C) & ~0x20, | 0x800 for glass (model byte 800C070A); 80094D58 with
  // the floor template 0x800A73C4; y = 0; sc = floor(2 * old sc / 5) (mult 0x66666667, >> 1); 80094F78 with script
  // 0x800A7BE0 (the 'glass' set, fx_glass.py); step 800948F0. Flag 0x800 makes 80093E84 turn by the slot's own +0x30
  // (vy at the landing), and the 0x400 world branch's -160 / -120 put the sprite 160 to -x and 120 over the floor.
  STEP.shard = (s, yaw) => {
    s.f30 = s16(s.f30 + 0x16);
    s.x = s16(s.x + tr(s.vx, 4)); s.y = s16(s.y + s.f30); s.z = s16(s.z + tr(s.vz, 16));
    const p = SHARD_SPIN[s.f2C >> 1];
    s.rx = (s.rx + p[0]) & 0xFFF; s.ry = (s.ry + p[1]) & 0xFFF;
    if (s.y <= 0) return;
    s.fl = ((s.fl | 0x41C) & ~0x20) | 0x800;
    const sc = s.sc, wh = s.floor.wh || [0, 0];
    s.hw = wh[0]; s.hh = wh[1];                                   // 80094D58
    s.y = 0; s.sc = Math.floor(sc * 2 / 5);
    start(s, s.floor, yaw);
    s.step = 'plain'; s.swap = true;                              // fx.js: the model goes, the sprite comes
  };
  // room-placed emitters by room id (the catalog's ROOM_<stage>_<sector>): STG8 800EF9EC room 1
  const ROOM_DRIPS = {ROOM_8_04C: [[0x1422, -0x3D4, -0x280]]};
  // STG2's steam, rooms 5 and 7 with flag 0x6A (STG2 800EFAB0 case 5; case 7 and per frame 800F0520 case 7 through
  // 800F2034, latched by 800F2FA2). 800F194C(X, Y, Z, yaw, pitch, speed) makes an emitter slot (flags |= 0x400, no
  // sprite): x = X / 4, y = Y, z = Z / 16 (truncated), +0x22 k = 1, +0x24 yaw, +0x26 c = rand() % 60, +0x28 n =
  // rand() % 20 + 20, +0x2A pitch, +0x2C speed, +0x20 on = 0, step 800F1AA4.
  const STEAM = {5: [[-0x898, -500, 0xED8, 0x7F6, 0x200, 0x3C], [-0x9C4, -500, 0x1068, 0x936, 0x180, 100], [-0xED8, -100, 5000, 0x7A6, 0x600, 0x28]],
    7: [[-0x490, -0x5DC, 0x28E0, 0x7F6, 0x100, 0x78], [-0x684, -0x5DC, 0x28E0, 0x80A, 0xC0, 0x5A], [0x514, -0x708, -0x1F40, 0x400, 0x100, 0x5A],
      [3000, -0x708, -0x2198, 0xFC2, 0xE00, 0x78]]};
  // 0x800F2F7C[room]: the bank-6 sound a burst starts with, 0xFF = none (rooms 5: 2, 7: 1, 16: 5; 16 has no emitter)
  const STEAM_SND = [255, 255, 255, 255, 255, 2, 255, 1, 255, 255, 255, 255, 255, 255, 255, 255, 5];
  function steamEmitter(e, rand) {
    const c = rand() % 60, n = rand() % 20 + 20;
    return {x: s16(tr(e[0], 4)), y: s16(e[1]), z: s16(tr(e[2], 16)), k: 1, yaw: e[3], c, n, p: e[4], sp: e[5], on: 0};
  }
  // 800F1AA4, one tick of emitter e. all = the room's emitters in slot order (their +0x20 as of now), snd = STEAM_SND
  // [room], (lx, lz) = the listener 0x800A8A40 / 48. -> {puff: a new slot or null, vol: the burst sound's volume or 0}.
  // Burst start (c == n): when another emitter is bursting, c += 4 and no count down this tick; else the sound at
  // v = 0x80 - (|e - listener|_xz >> 7) when v > 0. Then c-- and, below 1, a new pause: n = rand() % 30 + 20,
  // c = n + rand() % 60 + 90. While c < n: on = 1 and a puff every 3rd tick (k), else on = 0.
  // The puff: flags |= 0x41C, template 0x800A739C (the bubble's), the emitter's x, y, z, sc 0x30, +0x2E speed = the
  // emitter's + rand() % 7, +0x32 yaw = (yaw + (rand() >> 3) % 0xD0 - 0x68) & 0xFFF, +0x30 rise = rand() % 20 + 30,
  // +0x2C pitch = (pitch + rand() % 32 - 16) & 0xFFF, script 0x800A7FD0, step 800F1E78.
  function steamTick(e, all, snd, lx, lz, set, yaw, rand) {
    const out = {puff: null, vol: 0};
    let hold = false;
    if (e.c === e.n && snd !== 0xFF) {
      if (all.some(o => o.on)) { e.c = s16(e.c + 4); hold = true; }
      else {
        const v = vol6(e.x * 4 - lx, e.z * 16 - lz);
        if (v > 0) out.vol = v;
      }
    }
    if (!hold) {
      e.c = s16(e.c - 1);
      if (e.c < 1) { e.n = rand() % 30 + 20; e.c = s16(e.n + rand() % 60 + 0x5A); }
    }
    if (e.c < e.n) {
      e.on = 1; e.k = s16(e.k - 1);
      if (e.k < 1) {
        e.k = 3;
        const s = slot(set, 0x41C, 'steam');
        s.x = e.x; s.y = e.y; s.z = e.z; s.sc = 0x30;
        s.f2E = s16(e.sp + rand() % 7);
        s.f32 = (e.yaw + ((rand() >> 3) % 0xD0) - 0x68) & 0xFFF;
        s.f30 = rand() % 20 + 0x1E;
        s.f2C = (e.p + rand() % 32 - 16) & 0xFFF;
        start(s, set, yaw);
        out.puff = s;
      }
    } else e.on = 0;
    return out;
  }
  // 800F1E78: 800948F0, then while alive: with speed > 0, h = (rcos(pitch) * speed) >> 12 moves the base by
  // ((rsin(yaw) * h) >> 12) / 4 in x and ((rcos(yaw) * h) >> 12) / 16 in z (truncated; skipped at h == 0), by -=
  // (rsin(pitch) * speed) >> 12 and speed -= 4; then by -= rise and sc += 10. The drawn point keeps its offset from the base.
  STEP.steam = (s, yaw) => {
    step(s, yaw);
    if (s.dead) return;
    if (s.f2E > 0) {
      const h = (rcos(s.f2C) * s.f2E) >> 12;
      if (h !== 0) {
        const nx = s16(s.bx + tr((rsin(s.f32) * h) >> 12, 4));
        s.x = s16(nx + (s.x - s.bx)); s.bx = nx;
        const nz = s16(s.bz + tr((rcos(s.f32) * h) >> 12, 16));
        s.z = s16(nz + (s.z - s.bz)); s.bz = nz;
      }
      const ny = s16(s.by - ((rsin(s.f2C) * s.f2E) >> 12));
      s.f2E = s16(s.f2E - 4);
      s.y = s16(ny + (s.y - s.by)); s.by = ny;
    }
    const ny = s16(s.by - s.f30);
    s.y = s16(ny + (s.y - s.by)); s.by = ny;
    s.sc = (s.sc + 10) & 0xFFFF;
  };
  return {apply, start, step, STEP, slot, bubble, gun, glint, blood, bloodRow, hitBlood, dust, DUST_ROOMS, item, dripEmitter, dripTick, ROOM_DRIPS, GUN_LOCAL: [-128, 1248, -32],
          glassYaw, glassBurst, SHARD_SPIN, STEAM, STEAM_SND, steamEmitter, steamTick, sqrt0, vol6};
})();
if (typeof module !== 'undefined') module.exports = FXS;
