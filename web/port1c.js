// Record 0x1C (the leaping pack hunter: notes/enemies/1C.md; stages 1, 2, 4 and 16), ported from the game's MIPS
// function by function (the zombie.js / port16.js method).
//
// Works on PSX-shaped memory through zombie.js's zMem. Checked by shadow testing (tools/vm/rshadow.js, PORT=port1c.js).
// Record-local addresses are bank-0 addresses through A(). Data tables the code reads hold pointers that are already
// relocated in RAM, so their values are used as read.
// Source: re-decomp/decomp/enemprog/enem1c.c, with every width, sign and immediate checked against the disassembly of
// the record image (scratchpad r1cf.dis). 8574 / 8518 / 88C0 are instruction-for-instruction record 0x16's
// 8774 / 8718 / 891C; 8B70 is 0x16's 89F8 with the seed at S+32; 9464 is 0x16's 8E0C.
// Read as the code does even where it looks unintended: the jump speeds use slot 0's seed (800FDB68) and the hit
// test slot 0's loop count (800FDB60) whatever the current slot; the hit handler's damage while side-stepping is the
// tick's s1 (0x80100000, low half 0); FAC54's loop clears the first actor's +41 every pass.
// The per-actor scratch slot S (0x34 bytes at 0x800FDB48 + 0x34 * slot, current one in 0x800FDCB4):
//   +0 b initialised, +1 b avoid side, +2 b plan, +3 b spawn behaviour, +5 b side-step direction, +7 b 30-frame timer,
//   +8 b last clip, +9 b stagger count, +10 b room hook done, +11 b script step, +12 b recent-hit window, +13 b last hit
//   airborne, +14 b hits ignored, +16 h half health, +18 / +20 / +22 h timers (jump speed / step / divisor), +24 h loop
//   count, +26 h previous, +28 h last total, +30 h player state at death, +32 h seed (+1 every tick), +36..+48 the
//   previous position (four words).
// Pack globals: 800FDCB8 one-shot latch, 800FDCB9 attack cooldown, 800FDCC0 feeding token, 800FDCC4 feed count.
(function () {
  let OFF = 0;
  const A = x => (x + OFF) >>> 0;
  const s16 = x => (x << 16) >> 16;
  const PORT = {};
  const P = (a, f) => { PORT[a.toString(16)] = f; return f; };
  const rc = (m, a, ...x) => { const f = PORT[a.toString(16)]; return f ? f(m, ...x) : m.call(A(a), ...x); };
  const jt = (m, fn, ...x) => { const f = PORT[((fn >>> 0) - OFF >>> 0).toString(16)]; return f ? f(m, ...x) : m.call(fn >>> 0, ...x); };
  const E = { rotv: 0x8006FE90, side: 0x8007C740, segdist: 0x8007C53C, d4: 0x8007C4D0, rand: 0x80011558,
    rand2: 0x8003A03C, sfx: 0x80080EEC, foot: 0x80081B74, atk: 0x8008566C, atk2: 0x80084D44, rotm: 0x8002B1FC,
    setRot: 0x8002AF0C, setTrans: 0x8002AF3C, rotTrans: 0x8002B0EC };
  const PX = 0x800A89C8, PY = 0x800A89CC, PZ = 0x800A89D0, PROT = 0x800A89F4, PYAW = 0x800A89F6, F = 800;
  const STAGE = 0x800A8A5C, ROOM = 0x800B4218;
  const SC = m => m.lw(A(0x800FDCB4));
  const dist = (m, a) => m.lw(a + 2152) >>> 0;
  const req = (m, a, clip, t) => rc(m, 0x800F95A0, a, clip, t);
  const plan = (m, v) => m.sb(SC(m) + 2, v);

  // ---- 800F8128(a, n): 1 when the actor moved at most n since the last frame (S+36.. against +408..)
  P(0x800F8128, (m, a, n) => {
    const sp = m.push(56), S = SC(m);
    for (let i = 0; i < 4; i++) m.sw(sp + 16 + 4 * i, m.lw(S + 36 + 4 * i));
    for (let i = 0; i < 4; i++) m.sw(sp + 32 + 4 * i, m.lw(a + 408 + 4 * i));
    const d = m.call(E.d4, sp + 16, sp + 32);
    m.pop(56);
    return n < d ? 0 : 1;
  });
  // ---- 800F81A4(a, total): turn in place 32 a frame (side by the seed's parity, picked when S+20 is 0) until total
  P(0x800F81A4, (m, a, total) => {
    let S = SC(m);
    if (m.lw(S + 20) === 0) m.sh(S + 22, (m.lhu(S + 32) & 1) + 1);
    S = SC(m);
    m.sh(a + 454, m.lhu(a + 454) + (m.lh(S + 22) === 1 ? 32 : -32));
    const T = SC(m), v = (m.lhu(T + 20) + 32) & 0xFFFF;
    m.sh(T + 20, v);
    if (!((v << 16) < (total << 16))) m.sh(T + 20, 0);
  });
  // ---- 800F8240(rot, vel, s): vel = rotate (0, 0, s x 32) by rot, then >> 5, +1 where the low byte was >= 0x80
  P(0x800F8240, (m, rot, p, s) => {
    const sp = m.push(80);
    for (let i = 0; i < 8; i++) m.sw(sp + 16 + 4 * i, m.lw(0x80066320 + 4 * i));
    m.sh(sp + 48, 0); m.sh(sp + 50, 0); m.sh(sp + 52, s << 5);
    m.call(E.rotm, rot, sp + 16);
    m.call(E.setRot, sp + 16);
    m.call(E.setTrans, sp + 16);
    m.call(E.rotTrans, sp + 48, p, sp + 56);
    m.sh(sp + 48, m.lbu(p) >> 4); m.sh(sp + 50, m.lbu(p + 4) >> 4); m.sh(sp + 52, m.lbu(p + 8) >> 4);
    m.sw(p, m.lw(p) >> 5); m.sw(p + 8, m.lw(p + 8) >> 5); m.sw(p + 4, m.lw(p + 4) >> 5);
    if (m.lh(sp + 48) >= 8) m.sw(p, (m.lw(p) + 1) | 0);
    if (m.lh(sp + 50) >= 8) m.sw(p + 4, (m.lw(p + 4) + 1) | 0);
    if (m.lh(sp + 52) >= 8) m.sw(p + 8, (m.lw(p + 8) + 1) | 0);
    m.pop(80);
  });
  // ---- 800F83AC(a): the strike lands (damage type 7), then within 2300 push the actor back min(2300 - dist, 1000)
  P(0x800F83AC, (m, a) => {
    if (m.lw(0x800B7F6C) === 1 && m.lw(0x800B87C8) === 0 && m.lw(0x800A3040) === 0) {
      m.call(E.atk, a, 7, 0);
      m.call(E.atk2, a);
    }
    const d = dist(m, a);
    if (d < 2300) { let k = (2300 - d) | 0; if (k >= 1001) k = 1000; rc(m, 0x800F8240, a + 452, a + 2172, k); }
  });
  // ---- 800F8440(a): which side of the player's facing line the actor is on: 0 on it, 1 / 2
  P(0x800F8440, (m, a) => {
    const sp = m.push(48);
    m.call(E.rotv, PROT, sp + 16, -100);
    m.sw(sp + 16, (m.lw(sp + 16) + m.lw(PX)) | 0);
    m.sw(sp + 20, (m.lw(sp + 20) + m.lw(PY)) | 0);
    m.sw(sp + 24, (m.lw(sp + 24) + m.lw(PZ)) | 0);
    const r = m.call(E.side, PX, sp + 16, m.lw(a + 408), m.lw(a + 416));
    m.pop(48);
    return r === 0 ? 0 : (r > 0 ? 1 : 2);
  });
  // ---- 800F84E4(a): 1 unless the player and the actor face each other (|dyaw| - 1149 in [0, 1799))
  P(0x800F84E4, (m, a) => {
    let d = (m.lh(PYAW) - m.lh(a + 454)) | 0;
    if (d < 0) d = -d;
    return ((d - 1149) & 0xFFFF) < 1799 ? 0 : 1;
  });
  // ---- 800F8518(a, i): distance from the actor to wall i (list 1)
  P(0x800F8518, (m, a, i) => {
    const sp = m.push(56), w = (m.lw(0x800B63DC) + (i << 4)) | 0;
    m.sw(sp + 16, m.lw(w)); m.sw(sp + 24, m.lw(w + 4)); m.sw(sp + 32, m.lw(w + 8)); m.sw(sp + 40, m.lw(w + 12));
    const r = m.call(E.segdist, sp + 16, sp + 32, a + 408);
    m.pop(56);
    return r;
  });
  // ---- 800F8574(p, q) / 800F871C(p, q): first wall of list 1 (16-byte records; crossed from its front side) or
  //      list 2 (20-byte records, either side) that p->q crosses, -1 if none
  const cross = (m, n, w, step, front, p, q) => {
    for (let i = 0; i < n; i++, w = (w + step) | 0) {
      const x1 = m.lw(w), z1 = m.lw(w + 4), x2 = m.lw(w + 8), z2 = m.lw(w + 12);
      const px = m.lw(p), pz = m.lw(p + 8), qx = m.lw(q), qz = m.lw(q + 8);
      const dx = (x2 - x1) | 0, dz = (z2 - z1) | 0, ex = (qx - px) | 0, ez = (qz - pz) | 0;
      const c1 = (Math.imul(dz, (px - x1) | 0) - Math.imul(dx, (pz - z1) | 0)) | 0;
      const c2 = (Math.imul(dz, (qx - x1) | 0) - Math.imul(dx, (qz - z1) | 0)) | 0;
      const e1 = (Math.imul(ez, (x1 - px) | 0) - Math.imul(ex, (z1 - pz) | 0)) | 0;
      const e2 = (Math.imul(ez, (x2 - px) | 0) - Math.imul(ex, (z2 - pz) | 0)) | 0;
      if ((c1 > 0 ? 1 : -1) * (c2 > 0 ? 1 : -1) < 0 && (e1 > 0 ? 1 : -1) * (e2 > 0 ? 1 : -1) < 0 && (!front || c1 <= 0)) return i;
    }
    return -1;
  };
  P(0x800F8574, (m, p, q) => cross(m, m.lbu(0x800B63D8), m.lw(0x800B63DC), 16, true, p, q));
  P(0x800F871C, (m, p, q) => cross(m, m.lbu(0x800B63E0), m.lw(0x800B63E4), 20, false, p, q));
  // ---- 800F88C0(a, k): wall crossed by a step of k x 1000 along the facing
  P(0x800F88C0, (m, a, k) => {
    const sp = m.push(48);
    m.call(E.rotv, a + 452, sp + 16, -100);
    const f = o => Math.imul(Math.imul(m.lw(sp + o), 10), k);
    const x = (f(16) + m.lw(a + 408)) | 0, y = (f(20) + m.lw(a + 412)) | 0, z = (f(24) + m.lw(a + 416)) | 0;
    m.sw(sp + 16, x); m.sw(sp + 20, y); m.sw(sp + 24, z);
    const r = rc(m, 0x800F8574, a + 408, sp + 16);
    m.pop(48);
    return r;
  });
  // ---- 800F899C(k): walls k x 1000 to the player's two sides (bit 1: +1024 side, bit 0: +3072 side); the player's
  //      yaw is swung and restored
  P(0x800F899C, (m, k) => {
    const sp = m.push(56);
    const y0 = m.lhu(PYAW);
    const probe = () => {
      m.call(E.rotv, PROT, sp + 16, -100);
      const f = o => Math.imul(Math.imul(m.lw(sp + o), 10), k);
      const x = (f(16) + m.lw(PX)) | 0, y = (f(20) + m.lw(PY)) | 0, z = (f(24) + m.lw(PZ)) | 0;
      m.sw(sp + 16, x); m.sw(sp + 20, y); m.sw(sp + 24, z);
      return rc(m, 0x800F8574, PX, sp + 16);
    };
    m.sh(PYAW, (y0 + 1024) & 4095);
    const l = probe();
    m.sh(PYAW, (m.lhu(PYAW) + 2048) & 4095);
    const r = probe();
    m.sh(PYAW, y0);
    m.pop(56);
    return ((l !== -1 ? 1 : 0) << 1) | (r !== -1 ? 1 : 0);
  });
  // ---- 800F8B70(a, k, turn): wall avoidance; turn 0 = (rand2 x seed) % 100 + 51. Returns v0 as the code leaves it
  //      (the scratch pointer when no wall, else the new yaw). Turn 0 has no caller: 9C94 / 9DA0 pass 56 / 161
  //      (jal's at 800F9D6C / 800F9DF4); shadow-tested by direct calls (force1c.js)
  P(0x800F8B70, (m, a, k, turn) => {
    let t = turn;
    if ((turn << 16) === 0) t = ((Math.imul(m.call(E.rand2), m.lhu(SC(m) + 32)) % 100) + 51) | 0;
    const w = rc(m, 0x800F88C0, a, k);
    if (w === -1) { const S = SC(m); m.sb(S + 1, 0); return S; }
    if (m.lbu(SC(m) + 1) === 0) {
      const y0 = m.lhu(a + 454);
      m.sh(a + 454, (y0 + 1024) & 4095);
      const l = rc(m, 0x800F88C0, a, k);
      m.sh(a + 454, (m.lhu(a + 454) + 2048) & 4095);
      const r = rc(m, 0x800F88C0, a, k);
      let s;
      if (w === l) s = 1;
      else if (w === r) s = 2;
      else if (l === -1) s = r === -1 ? -1 : 2;
      else if (r === -1) s = 1;
      else s = rc(m, 0x800F8518, a, w) < 1000 ? -1 : 0;
      if (s === -1) s = (m.lbu(SC(m) + 32) & 1) + 1;          // the seed's low bit
      m.sb(SC(m) + 1, s);
      m.sh(a + 454, y0);
    }
    const s = m.lbu(SC(m) + 1);
    if (s === 1) m.sh(a + 454, m.lhu(a + 454) - t);
    else if (s === 2) m.sh(a + 454, m.lhu(a + 454) + t);
    const y = m.lhu(a + 454) & 4095;
    m.sh(a + 454, y);
    return y;
  });
  // ---- 800F8D90(a): the actor is in the player's rear cone (between player yaw + 2598 and + 1498)
  P(0x800F8D90, (m, a) => {
    const sp = m.push(80);
    m.sh(sp + 48, m.lhu(PROT));
    const y = m.lhu(PYAW);
    m.sh(sp + 50, y + 2048); m.sh(sp + 52, m.lhu(PROT + 4)); m.sh(sp + 50, (y + 2598) & 4095);
    m.call(E.rotv, sp + 48, sp + 32, 100);
    m.sw(sp + 32, (m.lw(sp + 32) + m.lw(PX)) | 0);
    m.sw(sp + 40, (m.lw(sp + 40) + m.lw(PZ)) | 0);
    m.sh(sp + 50, m.lhu(sp + 50) - 1100);
    m.call(E.rotv, sp + 48, sp + 16, 100);
    m.sw(sp + 16, (m.lw(sp + 16) + m.lw(PX)) | 0);
    m.sw(sp + 24, (m.lw(sp + 24) + m.lw(PZ)) | 0);
    let r = 0;
    if (m.call(E.side, PX, sp + 32, m.lw(a + 408), m.lw(a + 416)) > 0 &&
        m.call(E.side, PX, sp + 16, m.lw(a + 408), m.lw(a + 416)) < 0) r = 1;
    m.pop(80);
    return r;
  });
  // ---- 800F8EAC(a, w): the player is inside the actor's +-w cone (two points 100 out at yaw - w and yaw + w)
  P(0x800F8EAC, (m, a, w) => {
    const sp = m.push(80);
    m.sh(sp + 52, 0); m.sh(sp + 48, 0); m.sh(sp + 50, m.lhu(a + 454) - w);
    m.call(E.rotv, sp + 48, sp + 32, -100);
    m.sw(sp + 32, (m.lw(sp + 32) + m.lw(a + 408)) | 0);
    m.sw(sp + 40, (m.lw(sp + 40) + m.lw(a + 416)) | 0);
    m.sh(sp + 50, m.lhu(sp + 50) + ((w << 16) >> 15));
    m.call(E.rotv, sp + 48, sp + 16, -100);
    m.sw(sp + 16, (m.lw(sp + 16) + m.lw(a + 408)) | 0);
    m.sw(sp + 24, (m.lw(sp + 24) + m.lw(a + 416)) | 0);
    let r = 0;
    if (m.call(E.side, a + 408, sp + 32, m.lw(PX), m.lw(PZ)) > 0 &&
        m.call(E.side, a + 408, sp + 16, m.lw(PX), m.lw(PZ)) < 0) r = 1;
    m.pop(80);
    return r;
  });
  // ---- 800F8FC0(a, k, t): outside the +-113 cone, turn t toward the player (led k x 1000 along his facing).
  //      Returns the turn (sign-extended), 0 when inside the cone
  P(0x800F8FC0, (m, a, k, t) => {
    const sp = m.push(72);
    if (k === 0) { m.sw(sp + 16, m.lw(PX)); m.sw(sp + 20, m.lw(PY)); m.sw(sp + 24, m.lw(PZ)); }
    else {
      m.call(E.rotv, PROT, sp + 16, -100);
      m.sw(sp + 16, (Math.imul(Math.imul(m.lw(sp + 16), 10), k) + m.lw(PX)) | 0);
      m.sw(sp + 24, (Math.imul(Math.imul(m.lw(sp + 24), 10), k) + m.lw(PZ)) | 0);
    }
    let r = 0;
    if (rc(m, 0x800F8EAC, a, 113) === 0) {
      m.call(E.rotv, a + 452, sp + 32, -100);
      m.sw(sp + 32, (m.lw(sp + 32) + m.lw(a + 408)) | 0);
      m.sw(sp + 40, (m.lw(sp + 40) + m.lw(a + 416)) | 0);
      const d = m.call(E.side, a + 408, sp + 32, m.lw(sp + 16), m.lw(sp + 24)) < 0 ? (-t | 0) : t;
      m.sh(a + 454, (m.lhu(a + 454) + d) & 4095);
      r = s16(d);
    }
    m.pop(72);
    return r;
  });
  // ---- 800F9118(a): a wall between the actor and the player (list 2 in stage 16 room 9)
  P(0x800F9118, (m, a) => {
    const r = (m.lw(STAGE) === 16 && m.lw(ROOM) === 9) ? rc(m, 0x800F871C, a + 408, PX) : rc(m, 0x800F8574, a + 408, PX);
    return r !== -1 ? 1 : 0;
  });
  // ---- 800F9180(a): 1 when the player can be pushed back: 3000 along his facing, or at one of the four yaw
  //      offsets in 800FDAD4, no wall between the actor and that point
  P(0x800F9180, (m, a) => {
    const sp = m.push(64);
    const at = () => {
      m.sw(sp + 16, (Math.imul(m.lw(sp + 16), 30) + m.lw(PX)) | 0);
      m.sw(sp + 20, (Math.imul(m.lw(sp + 20), 30) + m.lw(PY)) | 0);
      m.sw(sp + 24, (Math.imul(m.lw(sp + 24), 30) + m.lw(PZ)) | 0);
      return rc(m, 0x800F8574, a + 408, sp + 16);
    };
    m.call(E.rotv, PROT, sp + 16, -100);
    let r = 0;
    if (at() === -1) r = 1;
    else for (let i = 0; i < 4; i++) {
      m.sh(sp + 36, 0); m.sh(sp + 32, 0);
      m.sh(sp + 34, m.lhu(PYAW) + m.lhu((A(0x800FDAD4) + 2 * i) | 0));
      m.call(E.rotv, sp + 32, sp + 16, -100);
      if (at() === -1) { r = 1; break; }
    }
    m.pop(64);
    return r;
  });
  // ---- 800F9310(a): bit 0 dist < 2000, bit 2 not in the player's rear cone, bit 3 the player not in the +-113 cone,
  //      bit 4 the player cannot be pushed back; stage 2 room 12 clears bit 0
  P(0x800F9310, (m, a) => {
    let r = dist(m, a) < 2000 ? 1 : 0;
    if (rc(m, 0x800F8D90, a) === 0) r |= 4;
    if (rc(m, 0x800F8EAC, a, 113) === 0) r |= 8;
    if (rc(m, 0x800F9180, a) === 0) r |= 16;
    if (m.lw(STAGE) === 2 && m.lw(ROOM) === 12) r &= -2;
    return r;
  });
  // ---- 800F93A8(a): the mid-air strike: y >= -1700, within 2000, facing each other, in view
  P(0x800F93A8, (m, a) => {
    if (m.lw(a + 412) < -1700) return;
    if (dist(m, a) >= 2001) return;
    if (rc(m, 0x800F84E4, a) !== 0) return;
    if (!(m.lw(a + F) & 64)) return;
    rc(m, 0x800F83AC, a, 1, 1);
  });
  // ---- 800F9420(a, v): every animation track: +13 = v, +16 = 0
  P(0x800F9420, (m, a, v) => {
    const n = m.lw(a + 464);
    for (let i = 0; i < n; i++) { const t = m.lw(a + 468 + 4 * i); m.sb(t + 13, v); m.sh(t + 16, 0); }
  });
  // ---- 800F9464(a, i, j): the end flag (bit 31) of key j from track i's end (or start when playing backward)
  P(0x800F9464, (m, a, i, j) => {
    const t = m.lw((a + 468 + i * 4) | 0), k = (m.lw(m.lw(a + 2188) + 8) + 4) | 0;
    if (m.lb(t + 13) >= 0) return m.lw((k + m.lhu(t + 22) * 4 + j * 4) | 0) >>> 31;
    return m.lw((k + m.lhu(t + 20) * 4 - j * 4) | 0) >>> 31;
  });
  // ---- 800F94C8(a, x, y): footstep when the loop count (S+24) just became x or y; 94D0 is the same body with the
  //      scratch passed in a3 (no caller)
  const step = (m, a, x, y, S) => {
    const c = m.lh(S + 24);
    if (!((c === x && m.lh(S + 26) !== c) || (c === y && m.lh(S + 26) !== y))) return;
    if (m.lw(STAGE) === 16 && m.lw(ROOM) === 1 && m.lw(a + 412) === 0) {
      let v = Math.floor(dist(m, a) / 80);
      if (v >= 127) v = 127;
      m.call(E.sfx, 6, 0, 127 - v, 127 - v);
    } else m.call(E.foot, a, 8, 2);
  };
  P(0x800F94C8, (m, a, x, y) => step(m, a, x, y, SC(m)));
  P(0x800F94D0, (m, a, x, y, S) => step(m, a, x, y, S));
  // ---- 800F95A0(a, clip, t): request a clip
  P(0x800F95A0, (m, a, clip, t) => {
    const f = m.lw(a + F);
    m.sb(a, 1);
    m.sh(a + 794, clip); m.sh(a + 2144, clip); m.sh(a + 2140, 1); m.sw(a + 2224, t);
    m.sw(a + F, f & 0xFFFF7FF3);
  });
  // ---- 800F95D4: the 30-frame timer (S+7): 1 (and a rand() call) when it runs out
  P(0x800F95D4, (m) => {
    const S = SC(m), v = m.lbu(S + 7);
    if (v !== 0) { m.sb(S + 7, v - 1); return 0; }
    m.sb(S + 7, 30);
    m.call(E.rand);
    return 1;
  });
  // ---- 800F9620(a): the attack test (plan 5): clip 5 (cooldown 29 or 21) or, wounded with the player at <= 100 HP,
  //      clip 4 (cooldown 24). 1 when it attacked
  P(0x800F9620, (m, a) => {
    if (!(m.lw(a + F) & 64)) return 0;
    if (dist(m, a) >= 2500) return 0;
    if (rc(m, 0x800F84E4, a) !== 0) return 0;
    if (rc(m, 0x800F8EAC, a, 113) === 0) return 0;
    if (m.lw(0x800B7F6C) === 2) return 0;
    if (m.lw(0x800A3040) !== 0) return 0;
    const CD = A(0x800FDCB9);
    if (m.lbu(CD) !== 0) return 0;
    plan(m, 5);
    if (!(m.lh(SC(m) + 16) < m.lh(a + 798)) && m.lh(0x800A8974) < 101) { req(m, a, 4, 64); m.sb(CD, 24); return 1; }
    if (m.lhu(m.lw(0x800A8970)) < 2) { req(m, a, 5, 64); m.sb(CD, 29); return 1; }
    const v = Math.imul(m.call(E.rand, a), m.lhu(SC(m) + 32));
    if (v % 9 === 0) { req(m, a, 5, 64); m.sb(CD, 29); }
    else { req(m, a, 5, 64); m.sb(A(0x800FDCB9), 21); }
    return 1;
  });
  P(0x800F97D0, () => {});
  // ---- 800F97E0(a): the side-step chooser: 1 when both sides of the player are walled (no side-step); else S+5,
  //      plan 6, clip 2 and 0
  P(0x800F97E0, (m, a) => {
    const w = rc(m, 0x800F899C, 1);
    let d = -1;                                           // -1: leave S+5
    if (w === 1) d = 2;
    else if (w === 2) d = 1;
    else if (w !== 0) return 1;
    else {
      const s = rc(m, 0x800F8440, a);
      if (s === 1) d = rc(m, 0x800F84E4, a) === 0 ? 1 : 2;
      else if (s === 0) d = ((m.call(E.rand) + m.lhu(SC(m) + 32)) | 0) === 0 ? 2 : 1;
      else if (s === 2) d = rc(m, 0x800F84E4, a) !== 0 ? 1 : 2;
    }
    if (d !== -1) m.sb(SC(m) + 5, d);
    plan(m, 6);
    req(m, a, 2, 2);
    return 0;
  });
  // ---- 800F9940(a, d): raise by d (the shadow box +176 too)
  P(0x800F9940, (m, a, d) => {
    const q = m.lw(a + 2236);
    m.sw(q + 176, (m.lw(q + 176) - d) | 0);
    m.sw(a + 2176, 0);
    m.sw(a + 412, (m.lw(a + 412) - d) | 0);
  });
  // ---- 800F996C(a): 1 while the shadow box is below 0, else land (y, box, fall speed 0, landing sound) and 0
  P(0x800F996C, (m, a) => {
    if (m.lw(m.lw(a + 2236) + 176) < 0) return 1;
    m.sw(a + 412, 0); m.sw(m.lw(a + 2236) + 176, 0); m.sw(a + 2176, 0);
    if (m.lw(STAGE) === 16 && m.lw(ROOM) === 1) m.call(E.sfx, 6, 1, 127, 127);
    else m.call(E.foot, a, 8, 2);
    return 0;
  });
  // ---- 800F99FC(a): noticed: (seed % 10 == 0, the player in the +-1024 cone, no wall between) or the hit flag
  P(0x800F99FC, (m, a) => {
    if (m.lhu(SC(m) + 32) % 10 === 0 && rc(m, 0x800F8EAC, a, 1024) !== 0 && rc(m, 0x800F9118, a) === 0) return 1;
    return (m.lw(a + F) & 16) ? 1 : 0;
  });
  P(0x800F9A88, (m, a) => dist(m, a) < 15001 ? 1 : 0);
  // ---- 800F9A94(a): clip 0 plan 0: wake within 15000 or when noticed (plan 1, clip 1)
  P(0x800F9A94, (m, a) => {
    if (rc(m, 0x800F9A88, a) !== 0) { plan(m, 1); req(m, a, 1, 128); }
    if (rc(m, 0x800F99FC, a) !== 0) { plan(m, 1); req(m, a, 1, 128); }
  });
  // ---- 800F9B08(a): clip 1 plan 0: spawn behaviour 1 / 2 turns 1024 / 2048 in place while a wall is 2000 ahead,
  //      else walk 26; noticed -> plan 2, clip 2
  P(0x800F9B08, (m, a) => {
    const b = m.lbu(SC(m) + 3);
    if (b === 1 || b === 2) {
      if (m.lh(SC(m) + 20) !== 0 || rc(m, 0x800F88C0, a, 2) !== -1) rc(m, 0x800F81A4, a, b === 1 ? 1024 : 2048);
      else { m.call(E.rotv, a + 452, a + 2172, -26); m.sh(SC(m) + 22, 0); }
    }
    if (rc(m, 0x800F99FC, a) !== 0) { plan(m, 2); req(m, a, 2, 2); }
    m.sh(a + 796, 1);
  });
  // ---- 800F9C14(a): clip 0 plans 1 / 2: the attack test, else plan 1 and clip 2 (no wall between) or 1
  P(0x800F9C14, (m, a) => {
    if (rc(m, 0x800F9620, a) !== 0) { plan(m, 2); return; }
    const w = rc(m, 0x800F9118, a);
    plan(m, 1);
    req(m, a, w === 0 ? 2 : 1, 128);
  });
  // ---- 800F9C94(a): clip 1 plans 1 / 2: seen (or the equipment condition) -> plan 2, clip 2; steer when in view;
  //      with a wall between: stuck (moved <= 80) -> wall avoid, else yaw + 256; walk 26
  P(0x800F9C94, (m, a) => {
    const w = rc(m, 0x800F9118, a);
    if (w === 0) {
      if (rc(m, 0x800F8EAC, a, 1024) !== 0 ||
          (m.lbu(0x800635D0) !== 0 && m.lw(0x8006356C) >= 0 && m.lw(0x80063570) >= 0)) { plan(m, 2); req(m, a, 2, 2); }
    }
    if (w === 0 && (m.lw(a + F) & 64)) rc(m, 0x800F8FC0, a, 0, 128);
    else if (rc(m, 0x800F8128, a, 80) !== 0) rc(m, 0x800F8B70, a, 1, 56);
    else m.sh(a + 454, m.lhu(a + 454) + 256);
    m.call(E.rotv, a + 452, a + 2172, -26);
    m.sh(a + 796, 1);
  });

  // ---- shared pieces of the plans and clips below
  // R3000 div (no break check here): / 0 leaves lo = -1 (n >= 0) or 1; otherwise truncates toward zero. In retail only
  // the plain divide runs: n is the constant 800 / 1300 / 2000 and S+22 starts at 1, grows only while the step is
  // >= 101 and shrinks to 1 (the / 0 arm was forced: lo = -1, exact; the n < 0 and -2^31 arms are dead)
  const sdiv = (n, d) => d === 0 ? (n >= 0 ? -1 : 1) : ((n | 0) === -0x80000000 && d === -1 ? (n | 0) : (n / d) | 0);
  const BITS = 0x80063750, bitTest = 0x8008FDF0, bitSet = 0x8008FD9C;
  const T = (m, a) => m.lw(a + 472);
  const gate = (m, a) => { const t = T(m, a); return m.lhu(t + 22) < m.lhu(t + 20); };    // the clip bodies skip the frame
  const rising = (m, a) => { const t = T(m, a); return m.lhu(t + 20) < m.lhu(t + 22); };
  const inc = (m, a) => m.sh(a + 796, m.lhu(a + 796) + 1);
  const seed0 = m => m.lhu(A(0x800FDB68));                     // slot 0's seed, whatever the current slot
  const jumpSpeed = m => ((Math.imul(m.call(E.rand), seed0(m)) % 5) + 25) * 20;
  // up by n / S+22 (S+22 grows by 1 a frame) until that drops under 101, then the next step
  const rise = (m, a, n) => {
    let S = SC(m); const q = sdiv(n, m.lh(S + 22));
    m.sh(S + 20, q); rc(m, 0x800F9940, a, q);
    S = SC(m);
    if (m.lh(S + 20) < 101) inc(m, a); else m.sh(S + 22, m.lhu(S + 22) + 1);
  };
  // down by n / S+22 (S+22 shrinks to 1); returns 996C: 1 while still in the air
  const fall = (m, a, n) => {
    let S = SC(m); const q = sdiv(n, m.lh(S + 22));
    m.sh(S + 20, q); rc(m, 0x800F9940, a, -q | 0);
    S = SC(m);
    if (!(m.lh(S + 22) < 2)) m.sh(S + 22, m.lhu(S + 22) - 1);
    return rc(m, 0x800F996C, a);
  };
  // ---- 800F9DA0(a): clip 2 plans 1 / 2. Within 8000 plan 2 -> 1. A wall between: wall avoid, walk 156. In view:
  //      steer; past 2500 walk 156, then at 6000+ the 30-frame timer starts the leap (plan 3, clip 6), at 4500..5999
  //      inside the +-10 cone too; else the attack test. Out of view, by 9310: 0 -> plan 4, clip 6; near and not
  //      behind -> steer or walk back 100; else steer (led 3 or 0) and move 400. Then within 2500 with 800A3040 set:
  //      plan 6, clip 6
  P(0x800F9DA0, (m, a) => {
    if (dist(m, a) < 8001) { const S = SC(m); if (m.lbu(S + 2) === 2) m.sb(S + 2, 1); }
    if (rc(m, 0x800F9118, a) !== 0) { rc(m, 0x800F8B70, a, 1, 161); m.call(E.rotv, a + 452, a + 2172, -156); }
    else if (m.lw(a + F) & 64) {
      rc(m, 0x800F8FC0, a, 0, 128);
      if (dist(m, a) >= 2501) {
        m.call(E.rotv, a + 452, a + 2172, -156);
        const d = dist(m, a);
        if (d >= 6000) { if (rc(m, 0x800F95D4, a) !== 0) { req(m, a, 6, 16); plan(m, 3); return; } }
        else if (d >= 4500 && rc(m, 0x800F8EAC, a, 10) !== 0) { plan(m, 3); req(m, a, 6, 64); return; }
      }
      if (rc(m, 0x800F9620, a) !== 0) return;
    } else {
      const r = rc(m, 0x800F9310, a);
      if (r === 0) { plan(m, 4); req(m, a, 6, 64); }
      else if ((r & 5) === 1) { if (rc(m, 0x800F8FC0, a, 0, 128) === 0) m.call(E.rotv, a + 452, a + 2172, 100); }
      else { rc(m, 0x800F8FC0, a, (r & 4) ? 3 : 0, 128); rc(m, 0x800F8240, a + 452, a + 2172, -400); }
    }
    if (dist(m, a) >= 2500) return;
    if (m.lw(0x800A3040) === 0) return;
    plan(m, 6); req(m, a, 6, 128);
  });
  // ---- 800F9FCC(a): clip 6 plan 3, the leap at the player: face the player's yaw + 2048 (stored before the foot
  //      call, in its delay slot), rise 800 / n, fall with the mid-air strike, moving 300; landed -> plan 2, clip 2
  P(0x800F9FCC, (m, a) => {
    let st = m.lh(a + 796);
    if (st === 0) {
      m.sh(a + 454, (m.lhu(PYAW) + 2048) & 4095);
      m.call(E.foot, a, 10, 0);
      const S = SC(m); m.sh(S + 22, 1); m.sb(S + 14, 0);
      inc(m, a); st = 1;
    }
    if (st === 1) { rc(m, 0x800F8240, a + 452, a + 2172, -300); rise(m, a, 800); return; }
    if (st !== 2) return;
    rc(m, 0x800F8240, a + 452, a + 2172, -300);
    rc(m, 0x800F93A8, a);
    if (fall(m, a, 800) !== 0) return;
    plan(m, 2); req(m, a, 2, 128);
  });
  // ---- 800FA17C(a): clip 6 plan 4: the same leap moving +speed (backward; speed from slot 0's seed), yaw stored
  //      after the foot call, no mid-air strike. The first landing in stage 16 room 9 sets story bit 69 and calls
  //      800738B0(255, 255, 22, 9); the latch 800FDCB8 is set on every landing
  P(0x800FA17C, (m, a) => {
    let st = m.lh(a + 796);
    if (st === 0) {
      m.call(E.foot, a, 10, 0);
      m.sh(a + 454, (m.lhu(PYAW) + 2048) & 4095);
      m.sh(SC(m) + 22, 1);
      const v = jumpSpeed(m); m.sh(SC(m) + 18, v);
      inc(m, a); st = 1;
    }
    if (st === 1) { rc(m, 0x800F8240, a + 452, a + 2172, m.lh(SC(m) + 18)); rise(m, a, 800); return; }
    if (st !== 2) return;
    rc(m, 0x800F8240, a + 452, a + 2172, m.lh(SC(m) + 18));
    if (fall(m, a, 800) !== 0) return;
    if (m.call(bitTest, BITS, 69) === 0 && m.lbu(A(0x800FDCB8)) === 0 && m.lw(STAGE) === 16 && m.lw(ROOM) === 9) {
      m.call(bitSet, BITS, 69, 32); m.call(0x800738B0, 255, 255, 22, 9);
    }
    m.sb(A(0x800FDCB8), 1);
    plan(m, 2); req(m, a, 2, 32);
  });
  // ---- 800FA404(a): clip 0 plan 5, after an attack: S+18 frames (0 in game mode 1, else 20), then the side-step
  //      chooser; both sides walled -> plan 3, clip 6; else S+20 = rand % 30 + 30
  P(0x800FA404, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) { m.sh(SC(m) + 18, m.lw(0x800B7F6C) === 1 ? 0 : 20); inc(m, a); }
    else if (st !== 1) return;
    const S = SC(m), v = (m.lhu(S + 18) - 1) & 0xFFFF;
    m.sh(S + 18, v);
    if (s16(v) > 0) return;
    if (rc(m, 0x800F97E0, a) !== 0) { plan(m, 3); req(m, a, 6, 128); return; }
    const r = m.call(E.rand);
    m.sh(SC(m) + 20, (r % 30) + 30);
  });
  // ---- 800FA528(a): clip 2 plan 6, the side-step: turn 512 to the S+5 side, then until a wall 1000 ahead, out of
  //      view or S+20 frames: back to plan 1. Walks 200 every frame
  P(0x800FA528, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) { m.sh(a + 454, m.lhu(a + 454) + (m.lbu(SC(m) + 5) === 1 ? 512 : -512)); inc(m, a); }
    if (st === 0 || st === 1) {
      let reset = rc(m, 0x800F88C0, a, 1) >= 0 || !(m.lw(a + F) & 64);
      if (!reset) { const S = SC(m), v = (m.lhu(S + 20) - 1) & 0xFFFF; m.sh(S + 20, v); reset = s16(v) === -1; }
      if (reset) { const S = SC(m); m.sb(S + 5, 0); m.sh(S + 20, 0); m.sb(SC(m) + 2, 1); }
    }
    m.call(E.rotv, a + 452, a + 2172, -200);
  });
  // ---- 800FA634(a): clip 6 plan 6: the leap with the seed's speed set and no turn, then 9FCC from step 1
  P(0x800FA634, (m, a) => {
    if (m.lh(a + 796) === 0) {
      m.call(E.foot, a, 10, 0); m.sh(SC(m) + 22, 1);
      const v = jumpSpeed(m); m.sh(SC(m) + 18, v); inc(m, a);
    }
    rc(m, 0x800F9FCC, a);
  });
  // ---- 800FA6F4(a): clip 0 plan 7: 15 frames, then take the pack's feeding token (800FDCC0) when it is free, fewer
  //      than 3 have taken it (800FDCC4) and the player is in view -> clip 8
  P(0x800FA6F4, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 2) {
      if (m.lw(A(0x800FDCC0)) !== 0) return;
      const n = m.lw(A(0x800FDCC4));
      if (!(n < 3) || !(m.lw(a + F) & 64)) return;
      m.sw(A(0x800FDCC4), (n + 1) | 0); m.sw(A(0x800FDCC0), 1);
      req(m, a, 8, 128); return;
    }
    if (st === 0) { m.sh(SC(m) + 18, 15); inc(m, a); }
    else if (st !== 1) return;
    const S = SC(m), v = (m.lhu(S + 18) - 1) & 0xFFFF;
    m.sh(S + 18, v);
    if (s16(v) <= 0) inc(m, a);
  });
  // ---- 800FA7EC(a): clip 0 plan 10 (spawned in the air): steer (cone 96); within 6000 in view drop (40, +20 a
  //      frame); landed -> plan 1, clip 0
  P(0x800FA7EC, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) {
      rc(m, 0x800F8FC0, a, 0, 96);
      if (dist(m, a) < 6000 && (m.lw(a + F) & 64)) { inc(m, a); m.sh(SC(m) + 20, 40); }
    } else if (st === 1) {
      rc(m, 0x800F9940, a, -m.lh(SC(m) + 20) | 0);
      const S = SC(m); m.sh(S + 20, m.lhu(S + 20) + 20);
      if (rc(m, 0x800F996C, a) !== 0) return;
      plan(m, 1); req(m, a, 0, 128);
    }
  });
  // ---- 800FA8E8 / 800FA9EC(a): plan 11, a half turn: 32 a frame walking 20 (clip 1) / 160 a frame walking 156
  //      (clip 2), then plan 1 (8E8 also starts clip 2 when no wall is between)
  const spin = (m, a, walk, d, fin) => {
    m.call(E.rotv, a + 452, a + 2172, walk);
    let st = m.lh(a + 796);
    if (st === 0) { m.sh(SC(m) + 20, d); inc(m, a); st = 1; }
    if (st === 1) {
      m.sh(a + 454, m.lhu(a + 454) + d);
      const S = SC(m);
      if (m.lh(S + 20) < 2048) { m.sh(S + 20, m.lhu(S + 20) + d); return; }
      inc(m, a); st = 2;
    }
    if (st === 2) fin();
  };
  P(0x800FA8E8, (m, a) => spin(m, a, -20, 32, () => {
    if (rc(m, 0x800F9118, a) !== 0) plan(m, 1); else { plan(m, 1); req(m, a, 2, 128); }
  }));
  P(0x800FA9EC, (m, a) => spin(m, a, -156, 160, () => plan(m, 1)));
  // ---- 800FAAC4(a): clip 0 plan 12 (stage 16 room 7, spawn id 231): story bit 66 set -> placed at (2200, 0, -12500)
  //      facing 1024, plan 1, done. Else within 8000: 80092D68(800A9300), set bit 66, wall list counts 14 / 13 / 4;
  //      5 frames later two sounds and 800738B0(255, 255, 22, 9), done, plan 3, clip 6
  P(0x800FAAC4, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) {
      if (m.call(bitTest, BITS, 66) !== 0) {
        m.sb(SC(m) + 10, 1); m.sb(SC(m) + 2, 1);
        m.sw(a + 408, 2200); m.sw(a + 416, -12500); m.sw(a + 412, 0); m.sh(a + 454, 1024);
        return;
      }
      if (dist(m, a) >= 8000) return;
      m.call(0x80092D68, 0x800A9300);
      m.call(bitSet, BITS, 66);
      m.sb(0x800B63D8, 14); m.sb(0x800B63E0, 13); m.sb(0x800B63E8, 4);
      inc(m, a); m.sh(SC(m) + 20, 0);
    } else if (st === 1) {
      const S = SC(m);
      if (m.lh(S + 20) < 5) { m.sh(S + 20, m.lhu(S + 20) + 1); return; }
      m.call(E.sfx, 6, 2, 127, 127); m.call(E.sfx, 6, 3, 127, 127);
      m.call(0x800738B0, 255, 255, 22, 9);
      m.sb(SC(m) + 10, 1);
      plan(m, 3); req(m, a, 6, 128);
    }
  });
  // ---- 800FAC54(a): clip 0 plan 13 (stage 16 room 7, id 232): wait for 800B4208 == -700, then +41 off for the
  //      actors (the loop writes the FIRST actor's byte every pass, as the code: a kept retail bug, 800FCDE0's loop
  //      strides), this one on at scale 4096; clip 6
  P(0x800FAC54, (m, a) => {
    const base = m.lw(0x800AB820), st = m.lh(a + 796);
    if (st === 2) { req(m, a, 6, 128); return; }
    if (st === 0) inc(m, a); else if (st !== 1) return;
    if (m.lw(0x800B4208) !== -700) return;
    for (let i = 0; i < m.lw(0x800AF840); i++) m.sb(base + 41, 0);
    const v = m.lhu(a + 796);
    m.sb(a + 41, 1); m.sw(a + 376, 4096); m.sw(a + 372, 4096); m.sw(a + 368, 4096);
    m.sh(a + 796, v + 1);
  });
  // ---- 800FAD24(a): clip 6 plan 13: the leap; once clip 2 is requested, a sound, 800738B0(255, 255, 22, 9), +41 off
  //      and the actor count 800AF840 zeroed
  P(0x800FAD24, (m, a) => {
    if (m.lh(a + 796) === 0) { m.call(E.foot, a, 10, 0); m.sh(SC(m) + 22, 1); inc(m, a); }
    rc(m, 0x800F9FCC, a);
    if (m.lh(a + 2144) === 2) {
      m.call(E.sfx, 6, 6, 127, 127); m.call(0x800738B0, 255, 255, 22, 9);
      m.sb(a + 41, 0); m.sw(0x800AF840, 0);
    }
  });
  // ---- 800FADC4(a): clip 6 plan 17, the leap up from 2000 below the floor (stage 1 room 3): no turn, rise 1300 / n,
  //      fall 2000 / n with the mid-air strike, moving 160; landed -> plan 2, clip 2
  P(0x800FADC4, (m, a) => {
    let st = m.lh(a + 796);
    if (st === 0) {
      m.call(E.foot, a, 10, 0); m.sh(SC(m) + 22, 1);
      const v = jumpSpeed(m); m.sh(SC(m) + 18, v); inc(m, a); st = 1;
    }
    if (st === 1) { rc(m, 0x800F8240, a + 452, a + 2172, -160); rise(m, a, 1300); return; }
    if (st !== 2) return;
    rc(m, 0x800F8240, a + 452, a + 2172, -160);
    rc(m, 0x800F93A8, a);
    if (fall(m, a, 2000) !== 0) return;
    plan(m, 2); req(m, a, 2, 128);
  });
  P(0x800FAFB0, (m, a) => req(m, a, 1, 128));                  // clip 0 plan 15
  // ---- 800FAFD4(a): clip 1 plan 15 (stage 16 room 1, id 222): walk 20 to a wall 1000 ahead, turn 64 a frame
  //      through 2048, again; the player at z >= -8000 -> plan 3, hits ignored (S+14), clip 6
  P(0x800FAFD4, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) {
      m.call(E.rotv, a + 452, a + 2172, -20);
      if (rc(m, 0x800F88C0, a, 1) !== -1) { m.sh(SC(m) + 20, 0); inc(m, a); }
    } else if (st === 1) {
      const S = SC(m);
      m.sh(a + 454, m.lhu(a + 454) + 64);
      const v = (m.lhu(S + 20) + 64) & 0xFFFF; m.sh(S + 20, v);
      if (!(s16(v) < 2048)) m.sh(a + 796, 0);
    }
    if (m.lw(PZ) < -8000) return;
    plan(m, 3); m.sb(SC(m) + 14, 1); req(m, a, 6, 128);
  });
  // ---- 800FB0D8(a): clip 6 plan 15: steer, then the leap
  P(0x800FB0D8, (m, a) => {
    if (m.lh(a + 796) === 0) { m.call(E.foot, a, 10, 0); m.sh(SC(m) + 22, 1); inc(m, a); }
    rc(m, 0x800F8FC0, a, 0, 128);
    rc(m, 0x800F9FCC, a);
  });
  // ---- 800FB148(a): clip 2 plan 18 (stage 4 room 1): steer at the player with his x swapped for the actor's own
  //      (restored after), then clip 6 at a wall 1000 ahead; walks 80
  P(0x800FB148, (m, a) => {
    const b = m.lbu(SC(m) + 11);
    if (b === 0) {
      const x = m.lw(PX);
      m.sw(PX, m.lw(a + 408));
      if (rc(m, 0x800F8FC0, a, 0, 128) === 0) { const S = SC(m); m.sb(S + 11, m.lbu(S + 11) + 1); }
      m.sw(PX, x);
    } else if (b === 1) { if (rc(m, 0x800F88C0, a, 1) !== -1) req(m, a, 6, 128); }
    m.call(E.rotv, a + 452, a + 2172, -80);
  });
  // ---- 800FB228(a): clip 6 plan 18: carried 5 x the 90 step along the facing every frame, flag 0x8000 held; up 800
  //      halving below 11, down doubling; landed -> plan 2, clip 2
  P(0x800FB228, (m, a) => {
    const sp = m.push(48);
    m.call(E.rotv, a + 452, sp + 16, -90);
    const x = Math.imul(m.lw(sp + 16), 5), z = Math.imul(m.lw(sp + 24), 5);
    m.sw(sp + 16, x); m.sw(sp + 24, z);
    m.sw(a + 408, (m.lw(a + 408) + x) | 0);
    m.sw(a + 416, (m.lw(a + 416) + m.lw(sp + 24)) | 0);
    (() => {
      let st = m.lh(a + 796);
      if (st === 0) {
        m.sw(a + F, m.lw(a + F) | 0x8000); m.call(E.foot, a, 10, 0);
        m.sh(SC(m) + 20, 800); inc(m, a); st = 1;
      }
      if (st === 1) {
        rc(m, 0x800F9940, a, m.lh(SC(m) + 20));
        const S = SC(m), v = s16(m.lhu(S + 20)), h = (v + (v < 0 ? 1 : 0)) >> 1;
        m.sh(S + 20, h);
        if (h < 11) inc(m, a);
        return;
      }
      if (st !== 2) return;
      rc(m, 0x800F9940, a, -m.lh(SC(m) + 20) | 0);
      const S = SC(m); m.sh(S + 20, m.lh(S + 20) << 1);
      if (rc(m, 0x800F996C, a) !== 0) return;
      m.sw(a + F, m.lw(a + F) & 0xFFFF7FFF);
      plan(m, 2); req(m, a, 2, 16);
    })();
    m.pop(48);
  });

  // ---- the clip bodies (table 800FDAE8 by clip; switch tables 800F8004 / 804C / 808C / 80D4 / 8114 checked).
  //      Clips 0..6 skip the frame while the track's +22 < +20 (the gate)
  P(0x800FB3E0, (m, a) => {                                    // clip 0
    if (gate(m, a)) return;
    switch (m.lbu(SC(m) + 2)) {
      case 0: rc(m, 0x800F9A94, a); break;  case 1: case 2: rc(m, 0x800F9C14, a); break;
      case 5: rc(m, 0x800FA404, a); break;  case 7: rc(m, 0x800FA6F4, a); break;
      case 10: rc(m, 0x800FA7EC, a); break; case 12: rc(m, 0x800FAAC4, a); break;
      case 13: rc(m, 0x800FAC54, a); break; case 15: rc(m, 0x800FAFB0, a); break;
    }
  });
  P(0x800FB4C8, (m, a) => {                                    // clip 1
    if (gate(m, a)) return;
    if (m.lh(a + 796) === 0) m.sh(SC(m) + 22, 0);
    rc(m, 0x800F94C8, a, 1, 8);
    switch (m.lbu(SC(m) + 2)) {
      case 0: rc(m, 0x800F9B08, a); break;  case 1: case 2: rc(m, 0x800F9C94, a); break;
      case 11: rc(m, 0x800FA8E8, a); break; case 15: rc(m, 0x800FAFD4, a); break;
    }
  });
  P(0x800FB5A8, (m, a) => {                                    // clip 2
    if (gate(m, a)) return;
    rc(m, 0x800F94C8, a, 2, 9);
    switch (m.lbu(SC(m) + 2)) {
      case 1: case 2: rc(m, 0x800F9DA0, a); break; case 6: rc(m, 0x800FA528, a); break;
      case 11: rc(m, 0x800FA9EC, a); break;        case 18: rc(m, 0x800FB148, a); break;
    }
  });
  // the attack clips end on key 1 of track 1: clip 0 (plan 7 first in game mode 3)
  const back = (m, a) => {
    if (rc(m, 0x800F9464, a, 1, 1) === 0) return;
    if (m.lw(0x800B7F6C) === 3) plan(m, 7);
    req(m, a, 0, 128);
  };
  P(0x800FB668, (m, a) => { if (gate(m, a)) return; const st = m.lh(a + 796); if (st === 0 || st === 1) back(m, a); });
  P(0x800FB704, (m, a) => {                                    // clip 4: lands on loop 14, within 2800 in view
    if (gate(m, a)) return;
    const st = m.lh(a + 796);
    if (st === 0) {
      const S = SC(m), c = m.lh(S + 24);
      if (c === 14 && m.lh(S + 26) !== 14) {
        m.call(0x80081010, a, 3);
        if (dist(m, a) < 2800 && (m.lw(a + F) & 64)) { rc(m, 0x800F83AC, a, 1, 0); inc(m, a); }
      }
    } else if (st !== 1) return;
    back(m, a);
  });
  P(0x800FB81C, (m, a) => {                                    // clip 5: sound on loop 8, lands from 8 within 2600
    if (gate(m, a)) return;
    const st = m.lh(a + 796);
    if (st === 0) {
      const S = SC(m), c = m.lh(S + 24);
      if (c === 8 && m.lh(S + 26) !== 8) m.call(0x80081010, a, 1);
      if (m.lh(SC(m) + 24) >= 8 && dist(m, a) < 2600 && (m.lw(a + F) & 64)) { rc(m, 0x800F83AC, a, 2, 0); inc(m, a); }
    } else if (st !== 1) return;
    back(m, a);
  });
  P(0x800FB954, (m, a) => {                                    // clip 6: the leaps
    if (gate(m, a)) return;
    switch (m.lbu(SC(m) + 2)) {
      case 3: rc(m, 0x800F9FCC, a); break;  case 4: rc(m, 0x800FA17C, a); break;
      case 6: rc(m, 0x800FA634, a); break;  case 13: rc(m, 0x800FAD24, a); break;
      case 15: rc(m, 0x800FB0D8, a); break; case 17: rc(m, 0x800FADC4, a); break;
      case 18: rc(m, 0x800FB228, a); break;
    }
  });
  P(0x800FBA30, () => {});                                     // clip 7
  P(0x800FBA38, (m, a) => {                                    // clip 8: feeding; frees the token at its end
    const st = m.lh(a + 796);
    if (st === 0) { if (rising(m, a)) { m.call(E.foot, a, 6, 5); inc(m, a); } }
    else if (st === 1) { if (rc(m, 0x800F9464, a, 1, 1) !== 0) { m.sw(A(0x800FDCC0), 0); inc(m, a); } }
    else if (st === 2) { if (m.lw(0x800B7F6C) === 3) plan(m, 8); req(m, a, 0, 128); }
  });
  // clips 9 / 10: pushed 20 along the player's facing, then plan 1 / 11 and clip 2
  const turnClip = (m, a, j, fin) => {
    m.call(E.rotv, PROT, a + 2172, -20);
    const st = m.lh(a + 796);
    if (st === 0) { if (rising(m, a)) inc(m, a); }
    else if (st === 1) { if (rc(m, 0x800F9464, a, 1, j) !== 0) inc(m, a); }
    else if (st === 2) { plan(m, fin); req(m, a, 2, 128); }
  };
  P(0x800FBB24, (m, a) => turnClip(m, a, 1, 1));
  P(0x800FBC04, (m, a) => turnClip(m, a, 4, 11));
  const hold = (m, a) => {                                     // clips 11 / 12
    const st = m.lh(a + 796);
    if (st === 0) { if (rising(m, a)) inc(m, a); }
    else if (st === 1) { if (rc(m, 0x800F9464, a, 1, 2) !== 0) req(m, a, 0, 128); }
  };
  P(0x800FBCE8, hold); P(0x800FBD70, hold);
  P(0x800FBDF8, (m, a) => {                                    // clip 13: getting up
    const st = m.lh(a + 796);
    if (st === 0) { if (rising(m, a)) inc(m, a); }
    else if (st === 1) { if (rc(m, 0x800F9464, a, 1, 2) !== 0) { plan(m, 1); req(m, a, 2, 4); } }
  });
  // dead (plan 9): tracks stopped, flags |= 0x10007, and when off the ground the shadow's +214 = 0
  const dead = (m, a, chk) => {
    rc(m, 0x800F9420, a, 0);
    m.sw(a + F, m.lw(a + F) | 0x10007);
    if (chk && m.lw(a + 412) !== 0) m.sh(m.lw(a + 2236) + 214, 0);
  };
  const countdown = (m, a, chk) => {
    const S = SC(m), v = (m.lhu(S + 18) - 1) & 0xFFFF;
    m.sh(S + 18, v);
    if (s16(v) !== -1) return;
    if (m.lbu(S + 2) !== 9) { rc(m, 0x800F9420, a, 16); req(m, a, 13, 128); } else dead(m, a, chk);
  };
  P(0x800FBE94, (m, a) => {                                    // clip 14: knocked down; footfalls on loops 20 / 50
    const S = SC(m);                                           // when it died in player states 7, 8 or 15
    if (m.lbu(S + 2) === 9) {
      const v = m.lh(S + 30);
      if (v >= 7 && (v < 9 || v === 15)) {
        const c = m.lh(S + 24), p = m.lh(S + 26);
        if ((c === 20 && p !== 20) || (c === 50 && p !== 50)) m.call(E.foot, a, 6, 5);
      }
    }
    const st = m.lh(a + 796);
    if (st === 0) { if (rising(m, a)) inc(m, a); return; }
    if (st === 1) { if (rc(m, 0x800F9464, a, 1, 2) !== 0) { rc(m, 0x800F9420, a, 1); inc(m, a); } return; }
    if (st === 2) {
      if (rc(m, 0x800F9464, a, 1, 1) === 0) return;
      rc(m, 0x800F9420, a, 0); inc(m, a); m.sh(SC(m) + 18, 4);
    } else if (st !== 3) return;
    const U = SC(m);
    if (m.lbu(U + 2) === 9) { dead(m, a, true); return; }
    const v = (m.lhu(U + 18) - 1) & 0xFFFF; m.sh(U + 18, v);
    if (s16(v) !== -1) return;
    rc(m, 0x800F9420, a, 16); req(m, a, 13, 128);
  });
  P(0x800FC0A8, (m, a) => {                                    // clip 15: knocked back (S+13: hit in the air)
    m.call(E.rotv, PROT, a + 2172, -48);
    const st = m.lh(a + 796);
    if (m.lbu(SC(m) + 13) === 0) {
      if (st === 0) { if (rising(m, a)) inc(m, a); return; }
      if (st === 1) {
        if (rc(m, 0x800F9464, a, 1, 4) === 0) return;
        rc(m, 0x800F9420, a, 0); inc(m, a); m.sh(SC(m) + 18, 4);
      } else if (st !== 2) return;
      countdown(m, a, true); return;
    }
    switch (st) {                                              // table 800F8114
      case 0: if (rising(m, a)) { rc(m, 0x800F9420, a, 64); inc(m, a); } return;
      case 1: { const S = SC(m), c = m.lh(S + 24);
        if (c !== 16 || m.lh(S + 26) === 16) return;
        m.sh(S + 20, -300); rc(m, 0x800F9420, a, 0); inc(m, a); return; }
      case 2: { rc(m, 0x800F9940, a, m.lh(SC(m) + 20));
        const S = SC(m); m.sh(S + 20, m.lhu(S + 20) << 1);
        if (rc(m, 0x800F996C, a) !== 0) return;
        inc(m, a); rc(m, 0x800F9420, a, 16); return; }
      case 3:
        if (rc(m, 0x800F9464, a, 1, 4) === 0) return;
        rc(m, 0x800F9420, a, 0); inc(m, a); m.sh(SC(m) + 18, 4);
      // falls through
      case 4: countdown(m, a, false); return;
    }
  });
  // clip 16: 800FC3C0 loads the scratch pointer before the prologue; 800FC3C8 takes it in v0 and has no other caller,
  // so only the lead-in is hooked
  P(0x800FC3C0, (m, a) => {
    const dead9 = m.lbu(SC(m) + 2) === 9, st = m.lh(a + 796);
    if (st === 0) { if (rising(m, a)) inc(m, a); return; }
    if (st !== 1 || rc(m, 0x800F9464, a, 1, 2) === 0) return;
    if (dead9) dead(m, a, true); else req(m, a, 13, 128);
  });
  P(0x800FC4B8, () => {}); P(0x800FC4C0, () => {});            // clips 17 / 18

  // ---- 800FC4C8(a): the hit (flags bit 4; only caller the tick at FD4EC, where s1 = 0x80100000 in both banks).
  //      Plans 9 / 18 or S+14 ignore it. Damage = the sum of the hit list (+816, n = +804). Surviving it: stagger count
  //      +1 (+2 at player states >= 4); with the recent-hit window open and 3 counted: wall 6000 ahead -> plan 6,
  //      clip 6, else the side-step or a 30..59 wait. Side-stepping (plan 6) the damage is the tick's s1, whose low
  //      half is 0: no damage
  P(0x800FC4C8, (m, a) => {
    m.sw(a + F, m.lw(a + F) & -17);
    const S = SC(m), p = m.lbu(S + 2);
    let s1 = 0;
    if (p === 6) s1 = (A(0x800FDCB4) + 0x8000) & 0xFFFF0000;
    else {
      if (p === 9 || p === 18 || m.lbu(S + 14) !== 0) { m.sh(a + 804, -1); return; }
      const n = m.lh(a + 804);
      for (let i = 0; i <= n; i++) s1 = (s1 + m.lhu(a + 816 + 2 * i)) | 0;
      if (((m.lh(a + 798) - s16(s1)) | 0) > 0) {
        if (m.lw(m.lw(a + 2236) + 176) !== 0) m.sb(SC(m) + 9, 0);
        else {
          const V = SC(m);
          m.sb(V + 9, m.lbu(V + 9) + (m.lhu(m.lw(0x800A8970)) < 4 ? 1 : 2));
          const U = SC(m);
          if (m.lbu(U + 12) !== 0 && !(m.lbu(U + 9) < 3)) {
            m.sb(U + 9, 0);
            if (rc(m, 0x800F88C0, a, 6) === -1) {
              plan(m, 6); req(m, a, 6, 64); m.sh(a + 804, -1); m.sb(SC(m) + 12, 0); return;
            }
            if (rc(m, 0x800F97E0, a) === 0) {
              const r = m.call(E.rand), W = SC(m);
              m.sh(W + 20, (r % 30) + 30); m.sh(a + 804, -1); m.sb(W + 12, 0); return;
            }
          }
        }
      }
    }
    let s2 = 0;
    m.sb(SC(m) + 12, 100);
    const n = m.lh(a + 804);
    m.sh(a + 798, (m.lhu(a + 798) - s1) | 0);
    if (n > 0) { const b = m.lbu(a + 806); if (b === 0 || b === 4) s2 = 1; m.sh(a + 804, -1); }
    const hp = () => m.lh(a + 798);
    if (hp() <= 0) { m.sh(SC(m) + 30, m.lhu(m.lw(0x800A8970))); m.call(0x8008063C, a, m.lh(a + 2128)); }
    m.sh(a + 804, -1);
    m.call(0x80081E94, a);
    const S2 = SC(m), q = m.lbu(S2 + 2);
    if (q === 15) {
      if (hp() > 0) { m.sb(S2 + 2, 3); m.sb(SC(m) + 14, 1); req(m, a, 6, 64); }
      else { m.sh(m.lw(a + 2236) + 214, 0); m.sb(S2 + 2, 9); req(m, a, 14, 64); }
      return;
    }
    if (hp() <= 0) m.sb(S2 + 2, 9);
    else {
      if (q === 6) return;
      m.sb(S2 + 2, 1);
      const c = m.lbu(SC(m) + 8);
      if (c === 9 && m.lhu(T(m, a) + 22) === 226) return;
      if (c === 10 && m.lhu(T(m, a) + 22) === 232) return;
    }
    if (m.lw(m.lw(a + 2236) + 176) !== 0) {                   // hit in the air
      m.sb(SC(m) + 13, 1);
      if (((m.lhu(a + 2142) - 14) >>> 0) < 2) return;
      const f = rc(m, 0x800F84E4, a);
      m.call(0x80081010, a, 4); req(m, a, f === 0 ? 15 : 14, 8);
      return;
    }
    m.sb(SC(m) + 13, 0);
    const k = m.lh(a + 2142);
    if (k === 15 || (k === 13 && m.lh(A(0x800FDB60)) < 7)) { m.call(0x80081010, a, 4); req(m, a, 16, 64); return; }
    const die = () => { m.call(E.foot, a, 6, 5); req(m, a, 14, 64); };
    const stagger = () => {
      if (hp() <= 0) { die(); return; }
      m.call(0x80081010, a, 4); req(m, a, 9, 64);
      let U = SC(m);
      if (m.lbu(U + 8) === 9 && m.lh(U + 24) < 8) m.sh(a + 2146, 1);
      U = SC(m);
      if (m.lbu(U + 8) === 10 && m.lh(U + 24) < 6) m.sh(a + 2146, 1);
    };
    if (rc(m, 0x800F84E4, a) !== 0) { if (hp() <= 0) die(); else { m.call(0x80081010, a, 4); req(m, a, 10, 64); } return; }
    if ((m.lh(m.lw(0x800A8970)) >>> 0) < 4) { stagger(); return; }
    if (hp() <= 0) { die(); return; }
    if (s2 === 0) { stagger(); return; }
    m.call(0x80081010, a, 4); req(m, a, 15, 64);
  });

  // ---- room scripts (run by the tick until the slot's S+10 is set)
  // 800FCAB4(a, bit, k): stage 1 room 3: story bit set -> x = 0, done. Else scale 0 and 2000 below the floor as
  // plan 16; once the player is at z <= 800FDADC[k]: scale 4096, plan 17, clip 6; landed -> set the bit, done
  P(0x800FCAB4, (m, a, bit, k) => {
    if (m.call(bitTest, BITS, bit) !== 0) { const S = SC(m); m.sw(a + 408, 0); m.sb(S + 10, 1); return; }
    let b = m.lbu(SC(m) + 11);
    if (b === 0) {
      m.sw(a + 368, 0); m.sw(a + 372, 0); m.sw(a + 376, 0);
      rc(m, 0x800F9940, a, -2000);
      m.sb(SC(m) + 2, 16);
      const S = SC(m); m.sb(S + 11, m.lbu(S + 11) + 1);
      b = 1;
    }
    if (b === 1) {
      if (m.lw((A(0x800FDADC) + 4 * k) | 0) < m.lw(PZ)) return;
      m.sw(a + 368, 4096); m.sw(a + 372, 4096); m.sw(a + 376, 4096);
      plan(m, 17); req(m, a, 6, 8);
      const S = SC(m); m.sb(S + 11, m.lbu(S + 11) + 1);
      return;
    }
    if (b !== 2 || m.lbu(SC(m) + 2) === 17) return;
    m.call(bitSet, BITS, bit);
    m.sb(SC(m) + 10, 1);
  });
  P(0x800FCC44, (m, a) => {                                    // stage 1 room 3: spawn ids 35..37 -> bits 118..120
    const v = m.lh(a + 2128);
    if (v === 35) rc(m, 0x800FCAB4, a, 118, 0);
    else if (v === 36) rc(m, 0x800FCAB4, a, 119, 1);
    else if (v === 37) rc(m, 0x800FCAB4, a, 120, 2);
  });
  // 800FCCB8(a): stage 4 room 1: across z = 0 from the player while in clip 2 -> plan 18 (never done: every frame)
  P(0x800FCCB8, (m, a) => {
    if (Math.imul(m.lw(a + 416), m.lw(PZ)) >= 0 || m.lh(a + 2142) !== 2) return;
    const S = SC(m);
    if (m.lbu(S + 2) === 18) return;
    m.sb(S + 2, 18); m.sh(a + 796, 0); m.sb(SC(m) + 11, 0);
  });
  P(0x800FCD18, (m, a) => { if (m.lh(a + 2128) !== 222) return; m.sb(SC(m) + 2, 15); m.sb(SC(m) + 10, 1); });
  // 800FCD48(a): stage 16 room 7: id 231 -> plan 12 WITHOUT done (forced again every frame until FAAC4 sets it);
  // id 232 -> story bit 68 ? scale 0, plan 13 : +41 off; done
  P(0x800FCD48, (m, a) => {
    const v = m.lh(a + 2128);
    if (v === 231) { m.sb(SC(m) + 2, 12); return; }
    if (v !== 232) return;
    if (m.call(bitTest, BITS, 68) === 0) m.sb(a + 41, 0);
    else { const S = SC(m); m.sw(a + 376, 0); m.sw(a + 372, 0); m.sw(a + 368, 0); m.sb(S + 2, 13); }
    m.sb(SC(m) + 10, 1);
  });
  // 800FCDE0(a): stage 16 room 9, id 237: bit 69 -> placed at (2662, 0, -2648) facing 1024, done; bit 65 clear ->
  // plan 14, scale 0, every actor's +41 off and this one on (WITHOUT done: every frame); else plan 4, clip 6,
  // scale 4096, done, every actor's +41 on
  P(0x800FCDE0, (m, a) => {
    if (m.lh(a + 2128) !== 237) return;
    if (m.call(bitTest, BITS, 69) !== 0) {
      m.sw(a + 408, 2662); m.sw(a + 416, -2648); m.sh(a + 454, 1024);
      const S = SC(m); m.sw(a + 412, 0); m.sb(S + 10, 1); return;
    }
    const all = v => { for (let i = 0; i < m.lw(0x800AF840); i++) m.sb((m.lw(0x800AB820) + i * 2244 + 41) | 0, v); };
    if (m.call(bitTest, BITS, 65) === 0) {
      m.sb(SC(m) + 2, 14);
      const q = m.lw(a + 2236);
      m.sw(a + 376, 0); m.sw(a + 372, 0); m.sw(a + 368, 0); m.sh(q + 212, 1);
      all(0); m.sb(a + 41, 1); return;
    }
    plan(m, 4); req(m, a, 6, 128);
    m.sw(a + 376, 4096); m.sw(a + 372, 4096); m.sw(a + 368, 4096);
    m.sb(SC(m) + 10, 1);
    m.sh(m.lw(a + 2236) + 212, 0);
    all(1);
  });
  P(0x800FCF64, (m, a) => { if (m.lw(ROOM) === 3) rc(m, 0x800FCC44, a); });
  P(0x800FCF94, (m, a) => { if (m.lw(ROOM) === 1) rc(m, 0x800FCCB8, a); });
  P(0x800FCFC4, (m, a) => {
    const r = m.lw(ROOM);
    if (r === 7) rc(m, 0x800FCD48, a); else if (r === 1) rc(m, 0x800FCD18, a); else if (r === 9) rc(m, 0x800FCDE0, a);
  });
  P(0x800FD044, (m, a) => {                                    // by stage 4 / 1 / 16; any other stage: done at once
    const s = m.lw(STAGE);
    if (s === 4) rc(m, 0x800FCF94, a); else if (s === 1) rc(m, 0x800FCF64, a);
    else if (s === 16) rc(m, 0x800FCFC4, a); else m.sb(SC(m) + 10, 1);
  });

  // ---- modes (table 800FDB34 by +790): 0 -> mode 1; 1..3 run the clip body (table 800FDAE8 by +792); 4 nothing
  P(0x800FD0D8, (m, a) => { m.sh(a + 790, 1); });
  const clip = (m, a) => jt(m, m.lw((A(0x800FDAE8) + 4 * m.lh(a + 792)) | 0), a);
  P(0x800FD0E4, clip); P(0x800FD120, clip); P(0x800FD15C, clip);
  P(0x800FD198, () => {});
  // ---- 800FD1A0(a): the first tick (lead-in of 800FD1AC, which takes the scratch in a register: not hooked).
  //      Spawn behaviour S+3 = +792 (+792 cleared; < 4 -> clip 0, 8 -> clip 11); spawned in the air (y < 0) ->
  //      shadow box y, clip 0, behaviour 0, plan 10. Then 8006E228 (void, reads globals only)
  P(0x800FD1A0, (m, a) => {
    m.sb(SC(m) + 3, m.lbu(a + 792));
    const S = SC(m);
    m.sh(a + 792, 0);
    const b = m.lbu(S + 3);
    if (b < 4) m.sh(a + 2144, 0); else if (b === 8) m.sh(a + 2144, 11);
    const y = m.lw(a + 412);
    if (y < 0) { const q = m.lw(a + 2236), U = SC(m); m.sw(q + 176, y); m.sh(a + 2144, 0); m.sb(U + 3, 0); m.sb(SC(m) + 2, 10); }
    m.call(0x8006E228);
  });
  // ---- 800FD244: the pack reset (slot 0's init; lead-in of 800FD24C, count in a register: not hooked). Every
  //      slot's +0 / +2 cleared and a rand() seed; feed count 0, the feeding token rand() & 1
  P(0x800FD244, (m) => {
    for (let i = 0, s = A(0x800FDB48); i < m.lw(0x800AF840); i++, s = (s + 52) >>> 0) {
      m.sb(s, 0); m.sb(s + 2, 0); m.sh(s + 32, m.call(E.rand));
    }
    m.sw(A(0x800FDCC4), 0);
    m.sw(A(0x800FDCC0), m.call(E.rand) & 1);
  });
  // ---- 800FD2C8(info, a): init: the type's tick, the actor's two data pointers, +2150 = 800832D0(a, 0), the slot's
  //      room-script bytes cleared; slot 0 resets the pack; the landing latch cleared
  P(0x800FD2C8, (m, info, a) => {
    const b = m.lbu(a + 788);
    m.sw((0x800B87F0 + m.lw(info) * 4) | 0, A(0x800FD9D0));
    m.sw(a + 2112, A(0x800FD8DC));
    m.sw(a + 2116, A(0x800FD77C));
    m.sh(a + 2150, m.call(0x800832D0, a, 0));
    const s = A(0x800FDB48) + b * 52;
    m.sb(s + 10, 0); m.sb(s + 11, 0); m.sb(s + 14, 0);
    if (b === 0) rc(m, 0x800FD244);
    m.sb(A(0x800FDCB8), 0);
  });
  // ---- 800FD37C(a): the tick. Slot by +788 into 800FDCB4, seed +1; first tick: half health, 800FD1A0. S+24 counts
  //      the track's wraps (0 while it runs backward; S+28 compared lh against lhu, as the code). The room script
  //      until done, 97D0 in game mode 3, the mode, the hit, last clip, hit window - 1, the previous position, and
  //      the attack cooldown - 1 whenever the byte at 800634AC changes
  P(0x800FD37C, (m, a) => {
    const S = (A(0x800FDB48) + m.lbu(a + 788) * 52) >>> 0, h = m.lhu(S + 32);
    m.sw(A(0x800FDCB4), S);
    const init = m.lb(S);
    m.sh(S + 32, h + 1);
    if (init === 0) { m.sb(S, 1); m.sh(S + 16, m.lh(a + 798) >> 1); rc(m, 0x800FD1A0, a); }
    const t = T(m, a);
    if (m.lhu(t + 22) < m.lhu(t + 20)) m.sh(SC(m) + 24, 0);
    else {
      const U = SC(m);
      m.sh(U + 26, m.lhu(U + 24));
      if (m.lh(U + 28) !== m.lhu(T(m, a) + 20)) m.sh(U + 24, m.lhu(U + 24) + 1);
      m.sh(SC(m) + 28, m.lhu(T(m, a) + 20));
    }
    if (m.lbu(SC(m) + 10) === 0) rc(m, 0x800FD044, a);
    if (m.lw(0x800B7F6C) === 3) rc(m, 0x800F97D0, a);
    jt(m, m.lw((A(0x800FDB34) + 4 * m.lh(a + 790)) | 0), a);
    if (m.lw(a + F) & 16) { m.call(0x80081010, a, 12); rc(m, 0x800FC4C8, a); m.call(0x800809D8, a); }
    m.sb(SC(m) + 8, m.lbu(a + 2142));
    let U = SC(m); const w = m.lbu(U + 12);
    if (w !== 0) m.sb(U + 12, w - 1);
    U = SC(m);
    const c = m.lbu(0x800634AC), last = m.lw(A(0x800FDCBC));
    m.sw(U + 36, m.lw(a + 408)); m.sw(U + 40, m.lw(a + 412)); m.sw(U + 44, m.lw(a + 416)); m.sw(U + 48, m.lw(a + 420));
    if (last !== c) { const cd = m.lbu(A(0x800FDCB9)); m.sw(A(0x800FDCBC), c); if (cd !== 0) m.sb(A(0x800FDCB9), cd - 1); }
  });

  const api = { PORT, setBank(off) { OFF = off; }, bank: () => OFF };
  if (typeof module !== 'undefined') module.exports = api; else self.PORT1C = api;
})();
