// Record 0x16 (Tyrant T-002 upper body + legs actor: notes/enemies/16.md; rooms s2r4, s2r11, s2r16, s6r0, s10r0,
// s11r4, s11r7, s12r5, s15r1-3, s16r10), ported from the game's MIPS function by function (the zombie.js /
// port13.js method).
//
// Works on PSX-shaped memory through zombie.js's zMem. Checked by shadow testing (tools/vm/rshadow.js, PORT=port16.js).
// Record-local addresses are bank-0 addresses through A(). Data tables the code reads (sub/mode tables, pose lists)
// hold pointers that are already relocated in RAM, so their values are used as read.
// Source: re-decomp/decomp/enemprog/enem16.c, with every width, sign and immediate checked against the disassembly of
// the record image (scratchpad r16f.dis). 8604 / 8718 / 8774 / 891C are instruction-for-instruction record 0x13's
// 84B8 / 85CC / 8628 / 87D0; 89F8 is 0x13's 88AC with the side byte at S+1 and the seed at S+32.
// The per-actor scratch slot S (0x1E8 bytes at 0x800FDF30 + 0x1E8 * slot, current one in 0x800FE6D0; slot + 2 is the
// stage 6 swap copy):
//   +0 b scripted (s16r10), +1 b avoid side, +2 b stage, +3 b lunge tried, +4 b hunt step, +5 b first frame done,
//   +6 b pose flag, +7 b side swipe, +8 b room hook done, +9 b room step, +10 b waypoint area (s6), +12 b hit flash,
//   +14 h picked pose, +20 h timer, +22 h clip frame counter, +24 h previous, +26 h last clip frame, +28 h damage
//   accumulator, +30 h blend tick, +32 h seed (counts frames), +34 h, +36 h, +40 the legs actor, +44 blend weights,
//   +48 channels, +52.. 16 blend outputs, +468 blend buffer, +472, +476 pose ring, +480/482/484 h ring base / ring
//   index / push count.
(function () {
  let OFF = 0;
  const A = x => (x + OFF) >>> 0;
  const s16 = x => (x << 16) >> 16;
  const PORT = {};
  const P = (a, f) => { PORT[a.toString(16)] = f; return f; };
  const rc = (m, a, ...x) => { const f = PORT[a.toString(16)]; return f ? f(m, ...x) : m.call(A(a), ...x); };
  const jt = (m, fn, ...x) => { const f = PORT[((fn >>> 0) - OFF >>> 0).toString(16)]; return f ? f(m, ...x) : m.call(fn >>> 0, ...x); };
  const srem = (n, d) => d === 0 ? n : (n % d) | 0;                  // R3000 div remainder, /0 included
  const E = { stat: 0x800832D0, rotv: 0x8006FE90, side: 0x8007C740, segdist: 0x8007C53C, rand: 0x80011558,
    rand2: 0x8003A03C, snd: 0x80081010, snd3d: 0x80081990, foot: 0x80081B74, die: 0x8008063C, hitFx: 0x80081E94,
    hitEnd: 0x800809D8, atk: 0x8008566C, atk2: 0x80084D44, bit: 0x8008FDF0, bitSet: 0x8008FD9C, part: 0x8006FD84,
    show: 0x8006D840, rig: 0x8007747C, fade: 0x800738B0, sfx: 0x80080EEC, area: 0x80083000, inArea: 0x800835C8,
    vram: 0x80035E74, vsync: 0x80035B08, fx: 0x8009AC64 };
  const PX = 0x800A89C8, PY = 0x800A89CC, PZ = 0x800A89D0, F = 800;
  const STAGE = 0x800A8A5C, ROOM = 0x800B4218, BITS = 0x80063750;
  const SC = m => m.lw(A(0x800FE6D0));
  const inc = (m, a) => m.sh(a + 796, m.lhu(a + 796) + 1);
  const empty = () => {};
  const dist = (m, a) => m.lw(a + 2152) >>> 0;

  // ---- 800F8160: the 16-channel, 40-tap pose blend (record 0x13's 8018 with one output set). The div by a channel's
  //      tap count (+4) has no zero check (HI = the dividend: srem's /0 arm); FCB34 sets 40 for every channel
  P(0x800F8160, (m) => {
    const S = SC(m), buf = m.lw(S + 468), ch = m.lw(S + 48), t = m.lhu(S + 30);
    for (let i = 15; i >= 0; i--) m.sw((ch + 16 * i + 8) | 0, 0);
    for (let i = 0; i < 16; i++) {
      const q = 0x800B7BC0 + 4 * i, v = m.lw(q);
      if (v !== -1) { const c = (ch + (v << 4)) | 0; m.sw(c + 8, (m.lw(c + 8) + 4096) | 0); m.sw(q, -1); }
    }
    for (let i = 0; i < 16; i++) {
      const c = (ch + 16 * i) | 0;
      m.sw((buf + 160 * i + srem(t, m.lw(c + 4)) * 4) | 0, m.lw(c + 8));
      m.sw(c + 12, 0);
      for (let j = 0; j < 40; j++) {
        const w = m.lw((buf + (((t - j) % 40) + 40 * i) * 4) | 0);
        if (w !== 0) m.sw(c + 12, (m.lw(c + 12) + Math.imul(w, m.lw((m.lw(c) + j * 4) | 0))) | 0);
      }
      m.sw(c + 12, m.lw(c + 12) >> 12);
    }
    for (let i = 0; i < 16; i++) m.sw(SC(m) + 52 + 4 * i, m.lw((ch + 16 * i + 12) | 0));
    m.sw(0x800B7C00, 0);
  });

  // ---- 800F82F0(k, n): push n pose ids from table 800FE6E0[k..] into the ring; returns the old ring index
  P(0x800F82F0, (m, k, n) => {
    let p = (A(0x800FE6E0) + k * 2) | 0;
    const old = m.lh(SC(m) + 482);
    for (let i = 0; i < n; i++, p = (p + 2) | 0) {
      const S = SC(m);
      m.sw((m.lw(S + 476) + m.lh(S + 482) * 4) | 0, m.lh(p));
      const v = (m.lhu(S + 482) + 1) & 0xFFFF;
      m.sh(S + 482, v);
      if (s16(v) >= 16) m.sh(S + 482, 0);
    }
    const S = SC(m);
    m.sh(S + 484, m.lhu(S + 484) + 1);
    return old;
  });

  // ---- 800F839C(a): pick the pose for the clip frame from the sub-state's byte list, queue it, set the weights.
  //      No pose picked (S+14 = -1: an empty list, or the clip frame past the last entry) stores the weights pointer
  //      in "channel -1", 16 bytes before the channel block *(S+48): a retail stray store, kept (UNUSED.md)
  P(0x800F839C, (m, a) => {
    const S = SC(m);
    m.sh(S + 14, -1);
    const sub = m.lh(a + 792);
    const list = m.lw((A(0x800FDE4C) + sub * 4) | 0), n = m.lbu((A(0x800FDE34) + sub) | 0);
    if (n !== 0) {
      const f = m.lh(S + 22);
      for (let i = 0; i < n; i++)
        if ((m.lbu((list + i) | 0) >> 1) >= f) { m.sh(S + 14, (m.lhu(S + 480) + i) & 15); i = n; }
    }
    const v = m.lh(SC(m) + 14);
    if (v >= 0) { const k = m.lw(0x800B7C00); m.sw((0x800B7BC0 + k * 4) | 0, v); m.sw(0x800B7C00, (k + 1) | 0); }
    const T = SC(m), q = (m.lh(T + 14) * 16 + m.lw(T + 48)) | 0, w = m.lw(T + 44);
    if (m.lw(q) !== w) m.sw(q, w);
  });

  // ---- 800F849C: 1 when the attack is allowed (player dead and FE7B2 clear, or the equipment / player state test)
  P(0x800F849C, (m) => {
    if (m.lh(m.lw(0x800A8970) + 2) <= 0 && m.lbu(A(0x800FE7B2)) === 0) return 1;
    const e = m.lw(0x800635C8);
    let r;
    if (e === 0x200000) {
      r = 1;
      if (m.lbu(0x800635D0) !== 0 && m.lw(0x8006356C) >= 0) r = m.lw(0x80063570) >>> 31;
    } else if (e > 0x200000) r = e === 0x400000 ? (m.lbu(0x800635D0) === 0 ? 1 : 0) : 1;
    else r = e === 0x80000 ? (m.lbu(0x800635D0) === 0 ? 1 : 0) : 1;
    if (r !== 0) return r;
    const ps = m.lh(m.lw(0x800A8970));
    return ps >= 9 ? 1 : (ps < 7 ? 1 : 0);
  });

  // ---- 800F857C(a, v): the blow lands: sound 0, FD904 = v, damage type 6, the hit report
  P(0x800F857C, (m, a, v) => {
    if (m.lw(0x800B7F6C) !== 1 || m.lw(0x800B87C8) !== 0 || m.lw(0x800A3040) !== 0) return;
    m.call(E.snd, a, 0);
    m.sh(A(0x800FD904), v);
    m.call(E.atk, a, 6, 0);
    m.call(E.atk2, a);
  });

  // ---- 800F8604(a, d): the player is inside the +-d cone (two points 100 out at yaw + d and yaw - d)
  P(0x800F8604, (m, a, d) => {
    const sp = m.push(80);
    m.sh(sp + 52, 0); m.sh(sp + 48, 0); m.sh(sp + 50, m.lhu(a + 454) + d);
    m.call(E.rotv, sp + 48, sp + 32, 100);
    m.sw(sp + 32, (m.lw(sp + 32) + m.lw(a + 408)) | 0);
    m.sw(sp + 40, (m.lw(sp + 40) + m.lw(a + 416)) | 0);
    m.sh(sp + 50, m.lhu(sp + 50) - ((d << 16) >> 15));
    m.call(E.rotv, sp + 48, sp + 16, 100);
    m.sw(sp + 16, (m.lw(sp + 16) + m.lw(a + 408)) | 0);
    m.sw(sp + 24, (m.lw(sp + 24) + m.lw(a + 416)) | 0);
    let r = 0;
    if (m.call(E.side, a + 408, sp + 32, m.lw(PX), m.lw(PZ)) > 0 &&
        m.call(E.side, a + 408, sp + 16, m.lw(PX), m.lw(PZ)) < 0) r = 1;
    m.pop(80);
    return r;
  });

  // ---- 800F8718(a, i): distance from the actor to wall i (list 1)
  P(0x800F8718, (m, a, i) => {
    const sp = m.push(56), w = (m.lw(0x800B63DC) + (i << 4)) | 0;
    m.sw(sp + 16, m.lw(w)); m.sw(sp + 24, m.lw(w + 4)); m.sw(sp + 32, m.lw(w + 8)); m.sw(sp + 40, m.lw(w + 12));
    const r = m.call(E.segdist, sp + 16, sp + 32, a + 408);
    m.pop(56);
    return r;
  });

  // ---- 800F8774(p, q): first wall of list 1 that p->q crosses from its front side, -1 if none
  P(0x800F8774, (m, p, q) => {
    const n = m.lbu(0x800B63D8);
    let w = m.lw(0x800B63DC);
    for (let i = 0; i < n; i++, w = (w + 16) | 0) {
      const x1 = m.lw(w), z1 = m.lw(w + 4), x2 = m.lw(w + 8), z2 = m.lw(w + 12);
      const px = m.lw(p), pz = m.lw(p + 8), qx = m.lw(q), qz = m.lw(q + 8);
      const dx = (x2 - x1) | 0, dz = (z2 - z1) | 0, ex = (qx - px) | 0, ez = (qz - pz) | 0;
      const c1 = (Math.imul(dz, (px - x1) | 0) - Math.imul(dx, (pz - z1) | 0)) | 0;
      const c2 = (Math.imul(dz, (qx - x1) | 0) - Math.imul(dx, (qz - z1) | 0)) | 0;
      const e1 = (Math.imul(ez, (x1 - px) | 0) - Math.imul(ex, (z1 - pz) | 0)) | 0;
      const e2 = (Math.imul(ez, (x2 - px) | 0) - Math.imul(ex, (z2 - pz) | 0)) | 0;
      if ((c1 > 0 ? 1 : -1) * (c2 > 0 ? 1 : -1) < 0 && (e1 > 0 ? 1 : -1) * (e2 > 0 ? 1 : -1) < 0 && c1 <= 0) return i;
    }
    return -1;
  });

  // ---- 800F891C(a, k): wall crossed by a step of k x 1000 along the facing
  P(0x800F891C, (m, a, k) => {
    const sp = m.push(48);
    m.call(E.rotv, a + 452, sp + 16, -100);
    const f = o => Math.imul(Math.imul(m.lw(sp + o), 10), k);
    const x = (f(16) + m.lw(a + 408)) | 0, y = (f(20) + m.lw(a + 412)) | 0, z = (f(24) + m.lw(a + 416)) | 0;
    m.sw(sp + 16, x); m.sw(sp + 20, y); m.sw(sp + 24, z);
    const r = rc(m, 0x800F8774, a + 408, sp + 16);
    m.pop(48);
    return r;
  });

  // ---- 800F89F8(a, k, turn): wall avoidance; turn 0 = (rand2 x seed) % 100 + 51. Returns the wall ahead or -1.
  //      Turn 0 is unused in retail: both callers (jal at 800F9154 / 800F9A7C) pass 56
  P(0x800F89F8, (m, a, k, turn) => {
    let t = turn;
    if ((turn << 16) === 0) t = ((Math.imul(m.call(E.rand2), m.lhu(SC(m) + 32)) % 100) + 51) | 0;
    const w = rc(m, 0x800F891C, a, k);
    if (w === -1) { m.sb(SC(m) + 1, 0); return -1; }
    if (m.lbu(SC(m) + 1) === 0) {
      const y0 = m.lhu(a + 454);
      m.sh(a + 454, (y0 + 1024) & 4095);
      const l = rc(m, 0x800F891C, a, k);
      m.sh(a + 454, (m.lhu(a + 454) + 2048) & 4095);
      const r = rc(m, 0x800F891C, a, k);
      let s;
      if (w === l) s = 1;
      else if (w === r) s = 2;
      else if (l === -1) s = r === -1 ? -1 : 2;
      else if (r === -1) s = 1;
      else s = rc(m, 0x800F8718, a, w) < 1000 ? -1 : 0;
      if (s === -1) s = (m.lbu(SC(m) + 32) & 1) + 1;        // the frame counter's low bit
      m.sb(SC(m) + 1, s);
      m.sh(a + 454, y0);
    }
    const s = m.lbu(SC(m) + 1);
    if (s === 1) m.sh(a + 454, m.lhu(a + 454) - t);
    else if (s === 2) m.sh(a + 454, m.lhu(a + 454) + t);
    m.sh(a + 454, m.lhu(a + 454) & 4095);
    return w;
  });

  // ---- 800F8C1C(a, k): outside the +-113 cone, turn 48 toward the player (led k x 1000 along his facing).
  //      The lead (k != 0) is unused in retail: all three callers (jal at 800F90E4 / 800F96D8 / 800F9824) pass 0
  P(0x800F8C1C, (m, a, k) => {
    const sp = m.push(64);
    if (k === 0) {
      m.sw(sp + 16, m.lw(PX)); m.sw(sp + 20, m.lw(PY)); m.sw(sp + 24, m.lw(PZ));
    } else {
      m.call(E.rotv, 0x800A89F4, sp + 16, -100);
      m.sw(sp + 16, (Math.imul(Math.imul(m.lw(sp + 16), 10), k) + m.lw(PX)) | 0);
      m.sw(sp + 24, (Math.imul(Math.imul(m.lw(sp + 24), 10), k) + m.lw(PZ)) | 0);
    }
    let r = 0;
    if (rc(m, 0x800F8604, a, 113) === 0) {
      m.call(E.rotv, a + 452, sp + 32, -100);
      m.sw(sp + 32, (m.lw(sp + 32) + m.lw(a + 408)) | 0);
      m.sw(sp + 40, (m.lw(sp + 40) + m.lw(a + 416)) | 0);
      const t = m.call(E.side, a + 408, sp + 32, m.lw(sp + 16), m.lw(sp + 24)) < 0 ? -48 : 48;
      m.sh(a + 454, (m.lhu(a + 454) + t) & 4095);
      r = t;
    }
    m.pop(64);
    return r;
  });

  // ---- 800F8D68(a): 1 unless the player and the actor face each other (|dyaw| - 1149 in [0, 1799))
  P(0x800F8D68, (m, a) => {
    let d = (m.lh(0x800A89F6) - m.lh(a + 454)) | 0;
    if (d < 0) d = -d;
    return ((d - 1149) & 0xFFFF) < 1799 ? 0 : 1;
  });
  // ---- 800F8D9C(a): a wall between the actor and the player
  P(0x800F8D9C, (m, a) => rc(m, 0x800F8774, a + 408, PX) !== -1 ? 1 : 0);
  // ---- 800F8DC8(a, b): every animation track of the actor: +13 = b, +16 = 0
  P(0x800F8DC8, (m, a, b) => {
    const n = m.lw(a + 464);
    for (let i = 0; i < n; i++) { const t = m.lw(a + 468 + 4 * i); m.sb(t + 13, b); m.sh(t + 16, 0); }
  });
  // ---- 800F8E0C(a, i, j): the end flag (bit 31) of key j from track i's end (or start when playing backward)
  P(0x800F8E0C, (m, a, i, j) => {
    const t = m.lw((a + 468 + i * 4) | 0), k = (m.lw(m.lw(a + 2188) + 8) + 4) | 0;
    if (m.lb(t + 13) >= 0) return m.lw((k + m.lhu(t + 22) * 4 + j * 4) | 0) >>> 31;
    return m.lw((k + m.lhu(t + 20) * 4 - j * 4) | 0) >>> 31;
  });
  // ---- 800F8E70(a, d): lower by d (the collision box +176 too)
  P(0x800F8E70, (m, a, d) => {
    const q = m.lw(a + 2236);
    m.sw(q + 176, (m.lw(q + 176) - d) | 0);
    m.sw(a + 2176, 0);
    m.sw(a + 412, (m.lw(a + 412) - d) | 0);
  });
  // ---- 800F8E9C(a): 1 while the box is below 0, else land (y, box and fall speed 0)
  P(0x800F8E9C, (m, a) => {
    if (m.lw(m.lw(a + 2236) + 176) < 0) return 1;
    m.sw(a + 412, 0); m.sw(m.lw(a + 2236) + 176, 0); m.sw(a + 2176, 0);
    return 0;
  });
  // ---- 800F8ED0(a, sub, t): request a sub-state
  P(0x800F8ED0, (m, a, sub, t) => {
    m.sh(SC(m) + 484, 0);
    m.sb(a, 1);
    m.sh(a + 794, sub); m.sh(a + 2144, sub); m.sh(a + 2140, 1); m.sw(a + 2224, t);
    m.sw(a + F, m.lw(a + F) & 0xFFFF7FF3);
  });
  // ---- 800F8F10(a): the lunge test, once per approach (S+3): within 6000, 25%, in view, not running, in the cone
  P(0x800F8F10, (m, a) => {
    const S = SC(m);
    if (m.lbu(S + 3) !== 0) return 0;
    m.sb(S + 3, 1);
    if (dist(m, a) >= 6001) return 0;
    if (srem(m.call(E.rand), 100) >= 25) return 0;
    if (!(m.lw(a + F) & 64)) return 0;
    if (m.lb(m.lw(a + 472) + 13) === 16) return 0;
    return rc(m, 0x800F8604, a, 113);
  });
  // ---- 800F8FE8(a): the player's side of the facing: 0 on it, 1 one side, 2 the other
  P(0x800F8FE8, (m, a) => {
    const sp = m.push(48);
    m.call(E.rotv, a + 452, sp + 16, -100);
    m.sw(sp + 16, (m.lw(sp + 16) + m.lw(a + 408)) | 0);
    m.sw(sp + 20, (m.lw(sp + 20) + m.lw(a + 412)) | 0);
    m.sw(sp + 24, (m.lw(sp + 24) + m.lw(a + 416)) | 0);
    const r = m.call(E.side, a + 408, sp + 16, m.lw(PX), m.lw(PZ));
    m.pop(48);
    return r === 0 ? 0 : (r > 0 ? 1 : 2);
  });
  // ---- 800F9088(a): three-step steer (S+4): 0 turn to the player, 1 probe the wall 2000 ahead, 2 avoid it
  P(0x800F9088, (m, a) => {
    const s = m.lbu(SC(m) + 4);
    if (s === 1) {
      if (rc(m, 0x800F891C, a, 2) !== -1) m.sb(SC(m) + 4, rc(m, 0x800F8604, a, 910) !== 0 ? 2 : 0);
    } else if (s === 0) {
      if (rc(m, 0x800F8C1C, a, 0) === 0) { const T = SC(m); m.sb(T + 4, m.lbu(T + 4) + 1); }
    } else if (s === 2) {
      if (rc(m, 0x800F89F8, a, 1, 56) === -1) m.sb(SC(m) + 4, 1);
    }
  });
  // ---- 800F918C(a, k): steer toward waypoint k (800FDAA0 + 28 k) instead of the player
  P(0x800F918C, (m, a, k) => {
    const e = (A(0x800FDAA0) + 28 * k) | 0, x = m.lw(PX), z = m.lw(PZ);
    m.sw(PX, m.lw(e + 20)); m.sw(PZ, m.lw(e + 24));
    rc(m, 0x800F9088, a);
    m.call(E.rotv, a + 452, a + 2172, -26);
    rc(m, 0x800F839C, a);
    m.sw(PX, x); m.sw(PZ, z);
  });
  // ---- 800F9228(a): stage 6 only: dead -> stage 10, sub 9; 1 when the player is in the actor's area (S+10),
  //      else walk to that area's waypoint and 0
  P(0x800F9228, (m, a) => {
    if (m.lw(STAGE) !== 6) return 1;
    if (m.lh(a + 798) <= 0) { m.sb(SC(m) + 2, 10); rc(m, 0x800F8ED0, a, 9, 16); return 1; }
    const s = m.lbu(SC(m) + 10), ar = m.lw(0x800A8A04);
    if (s === 0) { if (ar < 5) return 1; }
    else if (s === 1) { if ((ar - 4) >>> 0 < 4) return 1; }
    else if (s === 2) { if (ar >= 7 && m.lw(PZ) <= 0x2AB34) return 1; }
    else if (s === 3) { if (m.lw(PZ) > 0x2C04B) return 1; }
    rc(m, 0x800F918C, a, m.lbu(SC(m) + 10));
    return 0;
  });
  // ---- 800F9368(a): attack pick: 10% sub 2, 10% sub 16, 40% sub 5, 40% sub 11
  P(0x800F9368, (m, a) => {
    m.sb(SC(m) + 2, 2);
    const r = srem(m.call(E.rand), 100);
    rc(m, 0x800F8ED0, a, r < 10 ? 2 : r < 20 ? 16 : r >= 60 ? 11 : 5, 64);
  });
  // ---- 800F9404(a): walk / hunt
  P(0x800F9404, (m, a) => {
    let s4 = 0, s3 = -26;
    if (m.lh(a + 796) === 0) { m.sh(a + 796, m.lhu(a + 796) + 1); m.sb(SC(m) + 4, 0); }
    if (rc(m, 0x800F9228, a) === 0) return;
    const run = () => m.lb(m.lw(a + 472) + 13);
    if (rc(m, 0x800F8D9C, a) !== 0) {
      if (dist(m, a) >= 3001 && run() !== 32) { m.sb(SC(m) + 3, 0); rc(m, 0x800F8DC8, a, 32); }
      rc(m, 0x800F9088, a);
      s4 = 1;
    } else {
      m.sb(SC(m) + 4, 0);
      if (rc(m, 0x800F849C) === 0) { rc(m, 0x800F8ED0, a, 19, 8); return; }
      if (dist(m, a) < 1501 && rc(m, 0x800F8604, a, 113) !== 0) {
        if (m.lw(a + F) & 64) rc(m, 0x800F9368, a);
        return;
      }
      if (dist(m, a) >= 3001 && run() !== 32) { m.sb(SC(m) + 3, 0); rc(m, 0x800F8DC8, a, 32); }
      else if (m.lbu(SC(m) + 3) === 0 && rc(m, 0x800F8F10, a) !== 0) {
        m.sb(SC(m) + 2, 2); rc(m, 0x800F8ED0, a, 17, 64); return;
      } else if (dist(m, a) < 3001) {
        if (run() !== 16) rc(m, 0x800F8DC8, a, 16);
        else if (rc(m, 0x800F8D68, a) === 0 && (m.lw(0x800B6390) & 1)) {
          m.sb(SC(m) + 7, 1);
          const r = rc(m, 0x800F8FE8, a);
          if (r === 1) { m.sb(SC(m) + 2, 2); rc(m, 0x800F8ED0, a, 5, 64); }
          else if (r === 2) { m.sb(SC(m) + 2, 2); rc(m, 0x800F8ED0, a, 21, 64); }
        }
      }
    }
    if (run() === 32) { s3 = -52; m.sw(SC(m) + 44, A(0x800FDBB0)); } else m.sw(SC(m) + 44, A(0x800FDB10));
    m.call(E.rotv, a + 452, a + 2172, s3);
    if (s4 === 0) rc(m, 0x800F8C1C, a, 0);
    rc(m, 0x800F839C, a);
  });
  // ---- 800F9708(a): stand 15 frames, then attack if close and in the cone, else back to stage 0
  P(0x800F9708, (m, a) => {
    let st = m.lh(a + 796);
    if (st === 0) { m.sh(SC(m) + 20, 15); m.sh(a + 796, m.lhu(a + 796) + 1); st = 1; }
    if (st !== 1) return;
    if (m.lh(SC(m) + 20) === 0) {
      if (dist(m, a) < 1501 && rc(m, 0x800F8604, a, 113) !== 0) {
        if (m.lw(a + F) & 64) rc(m, 0x800F9368, a); else rc(m, 0x800F8ED0, a, 0, 64);
      } else { m.sb(SC(m) + 2, 0); m.sh(a + 796, 0); }
    }
    const S = SC(m);
    m.sh(S + 20, m.lhu(S + 20) - 1);
  });
  // ---- 800F9810(a): the lunge (sub 17, stage 2): turn, run in, strike within 1500
  P(0x800F9810, (m, a) => {
    rc(m, 0x800F8C1C, a, 0);
    const rot = () => m.call(E.rotv, a + 452, a + 2172, m.lh(SC(m) + 20));
    const strike = () => { if (dist(m, a) < 1501) { rc(m, 0x800F857C, a, 25); rc(m, 0x800F8ED0, a, 0, 64); } };
    switch (m.lh(a + 796)) {
      case 0: { const S = SC(m); if (m.lh(S + 22) >= 12) { m.sh(S + 20, -80); inc(m, a); } break; }
      case 1: { rot(); const S = SC(m); if (m.lh(S + 22) >= 15) { m.sh(S + 20, -50); inc(m, a); } break; }
      case 2: {
        rot();
        const S = SC(m), v = (m.lhu(S + 20) - 40) & 0xFFFF;
        m.sh(S + 20, v);
        if (s16(v) < -249) m.sh(S + 20, -250);
        if (m.lh(SC(m) + 22) >= 23) inc(m, a);
        strike();
        break;
      }
      case 3: {
        rot();
        const S = SC(m);
        m.sh(S + 20, m.lhu(S + 20) + 20);
        if (m.lh(S + 22) >= 29) inc(m, a);
        strike();
        break;
      }
      case 4: if (rc(m, 0x800F8E0C, a, 1, 1)) { inc(m, a); rc(m, 0x800F8ED0, a, 0, 64); } break;
      case 5: rc(m, 0x800F8ED0, a, 0, 64); break;
    }
  });
  P(0x800F99F4, (m, a) => { rc(m, 0x800F8ED0, a, 18, 16); });
  // ---- 800F9A18(a): stage 8 walk (after sub 18): steer around walls only
  P(0x800F9A18, (m, a) => {
    if (m.lh(a + 796) === 0) {
      m.sh(a + 796, m.lhu(a + 796) + 1);
      m.sb(SC(m) + 4, 0);
      rc(m, 0x800F8DC8, a, 16);
      m.sw(SC(m) + 44, A(0x800FDB10));
    }
    m.call(E.rotv, a + 452, a + 2172, -26);
    rc(m, 0x800F89F8, a, 2, 56);
    rc(m, 0x800F839C, a);
  });
  P(0x800F9AA0, (m, a) => { rc(m, 0x800F8ED0, a, 17, 64); });
  // ---- 800F9AC4(a): sub 17 at stage 12: wait for the player in the 512 cone, charge 250 a frame
  P(0x800F9AC4, (m, a) => {
    switch (m.lh(a + 796)) {
      case 0: if (m.lh(SC(m) + 22) >= 20) { rc(m, 0x800F8DC8, a, 0); inc(m, a); } break;
      case 1: if (rc(m, 0x800F8604, a, 512) !== 0) { rc(m, 0x800F8DC8, a, 16); inc(m, a); } break;
      case 2: m.call(E.rotv, a + 452, a + 2172, -250); if (m.lh(SC(m) + 22) >= 27) inc(m, a); break;
      case 3: if (rc(m, 0x800F8E0C, a, 1, 1)) inc(m, a); break;
      case 4: m.sb(SC(m) + 2, 0); rc(m, 0x800F8ED0, a, 0, 64); break;
    }
  });
  P(0x800F9BE8, (m, a) => { rc(m, 0x800F8ED0, a, 17, 16); });
  // ---- 800F9C0C(a): sub 17 at stage 13: wait for S+8, then step 400 a frame along z
  P(0x800F9C0C, (m, a) => {
    switch (m.lh(a + 796)) {
      case 0: if (m.lh(SC(m) + 22) >= 20) { rc(m, 0x800F8DC8, a, 0); inc(m, a); } break;
      case 1: if (m.lbu(SC(m) + 8) !== 0) { m.sw(a + 2228, 0); rc(m, 0x800F8DC8, a, 16); inc(m, a); } break;
      case 2: m.sw(a + 416, (m.lw(a + 416) + 400) | 0); if (m.lh(SC(m) + 22) >= 27) inc(m, a); break;
      case 3: if (rc(m, 0x800F8E0C, a, 1, 1)) inc(m, a); break;
      case 4: m.sb(SC(m) + 2, 0); rc(m, 0x800F8ED0, a, 0, 64); break;
    }
  });
  // ---- 800F9D34(a): stage 15 run (s16r10): until the yaw / x window opens, then stage 1
  P(0x800F9D34, (m, a) => {
    let st = m.lh(a + 796);
    if (st === 0) {
      m.sb(SC(m) + 3, 0);
      rc(m, 0x800F8DC8, a, 32);
      m.sw(SC(m) + 44, A(0x800FDBB0));
      inc(m, a);
      st = 1;
    }
    if (st === 1) {
      const y = m.lh(a + 454), x = m.lw(a + 408);
      if ((y >= 3001 && x >= -1500) || (y < 3000 && x < 1501)) { m.sh(a + 796, 0); m.sb(SC(m) + 2, 1); }
    }
    m.call(E.rotv, a + 452, a + 2172, -52);
    rc(m, 0x800F839C, a);
  });

  // ================= sub-states (table 800FDEC0) =================
  // Prologue: the first frame of a sub pushes its pose list (k = start in 800FE6E0) into the ring; the legs actor's
  // +460 is cleared (legs: lw(a+364) + 80 instead), and S+6 = flag.
  const pro = (m, a, k, legs, flag) => {
    if (m.lh(SC(m) + 484) !== 0) return;
    const v = rc(m, 0x800F82F0, k, m.lbu((A(0x800FDE34) + m.lh(a + 792)) | 0));
    const S = SC(m);
    m.sh(S + 480, v);
    m.sw(m.lw(S + 40) + 460, legs ? (m.lw(a + 364) + 80) | 0 : 0);
    m.sb(S + 6, flag);
  };
  const gate = (m, a) => { const p = m.lw(a + 472); return m.lhu(p + 20) === m.lhu(p + 14); };
  const sndAt = (m, a, f, n) => { const S = SC(m); if (m.lh(S + 22) === f && m.lh(S + 24) !== f) m.call(E.snd, a, n); };
  const tail = (m, a, w) => { m.sw(SC(m) + 44, A(w)); rc(m, 0x800F839C, a); };
  const hitAt = (m, a, f, v, need64) => {
    if (m.lh(SC(m) + 22) === f && (!need64 || (m.lw(a + F) & 64)) && dist(m, a) < 2001) rc(m, 0x800F857C, a, v);
  };

  // sub 0: idle / dispatcher on the stage byte
  P(0x800F9E24, (m, a) => {
    pro(m, a, 0, 0, 0);
    if (gate(m, a)) return;
    const S = SC(m);
    switch (m.lbu(S + 2)) {
      case 0: m.sb(S + 2, 1); rc(m, 0x800F8ED0, a, 1, 64); break;
      case 2: rc(m, 0x800F9708, a); break;
      case 7: rc(m, 0x800F99F4, a); break;
      case 8: rc(m, 0x800F8ED0, a, 1, 64); break;
      case 10: m.sb(S + 2, 10); rc(m, 0x800F8ED0, a, 9, 16); break;
      case 12: rc(m, 0x800F9AA0, a); break;
      case 13: rc(m, 0x800F9BE8, a); break;
      case 16:
        m.sw(m.lw(S + 40) + 460, (m.lw(a + 364) + 80) | 0);
        m.sh(a + 452, 1024);
        m.sw(a + F, m.lw(a + F) | 0x8002);
        break;
    }
  });
  // sub 1: walk (footsteps at clip frames 14 and 34)
  P(0x800F9FB0, (m, a) => {
    pro(m, a, 0, 0, 0);
    if (gate(m, a)) return;
    const S = SC(m), f = m.lh(S + 22);
    if ((f === 14 && m.lh(S + 24) !== 14) || (f === 34 && m.lh(S + 24) !== 34)) m.call(E.foot, a, 3, 8);
    const T = SC(m);
    switch (m.lbu(T + 2)) {
      case 0: m.sb(T + 2, 1); rc(m, 0x800F9404, a); break;
      case 1: rc(m, 0x800F9404, a); break;
      case 8: rc(m, 0x800F9A18, a); break;
      case 10: m.sb(T + 2, 10); rc(m, 0x800F8ED0, a, 9, 16); break;
      case 15: rc(m, 0x800F9D34, a); break;
    }
  });
  // sub 2: overhead blow (sound 1 at 28, lands at 28 for 40)
  P(0x800FA128, (m, a) => {
    pro(m, a, 5, 0, 0);
    if (gate(m, a)) return;
    sndAt(m, a, 28, 1);
    const st = m.lh(a + 796);
    if (st === 0) { hitAt(m, a, 28, 40, 1); if (rc(m, 0x800F8E0C, a, 1, 1)) inc(m, a); }
    else if (st === 1) rc(m, 0x800F8ED0, a, 0, 64);
    tail(m, a, 0x800FDCF0);
  });
  // subs 3 / 4 / 7: play the clip once, then walk
  const once = k => (m, a) => {
    pro(m, a, k, 0, 0);
    if (gate(m, a)) return;
    const st = m.lh(a + 796);
    if (st === 0) { if (rc(m, 0x800F8E0C, a, 1, 1)) inc(m, a); }
    else if (st === 1) { m.sb(SC(m) + 2, 1); rc(m, 0x800F8ED0, a, 1, 64); }
    tail(m, a, 0x800FDC50);
  };
  P(0x800FA2A4, once(13));
  P(0x800FA3AC, once(16));
  P(0x800FA688, once(26));
  // sub 5: side swipe (sound 1 at 6; lands at 7 when in view, or at 5 after the hunt's side pick S+7)
  P(0x800FA4B4, (m, a) => {
    pro(m, a, 20, 0, 0);
    if (gate(m, a)) return;
    sndAt(m, a, 6, 1);
    const st = m.lh(a + 796);
    if (m.lbu(SC(m) + 7) === 0) {
      if (st === 0) { hitAt(m, a, 7, 15, 1); if (rc(m, 0x800F8E0C, a, 1, 1)) inc(m, a); }
      else if (st === 1) rc(m, 0x800F8ED0, a, 0, 64);
    } else {
      if (st === 0) { hitAt(m, a, 5, 15, 0); if (rc(m, 0x800F8E0C, a, 1, 1)) inc(m, a); }
      else if (st === 1) { m.sb(SC(m) + 7, 0); rc(m, 0x800F8ED0, a, 0, 64); }
    }
    tail(m, a, 0x800FDC50);
  });
  // sub 8: hold the pose
  P(0x800FA790, (m, a) => {
    pro(m, a, 33, 0, 0);
    if (gate(m, a)) return;
    tail(m, a, 0x800FDC50);
  });
  // sub 9: down (sound 5 at 63); alive again -> walk; at stage 10 the body stays down (flag 4, 5 off stage 6)
  P(0x800FA830, (m, a) => {
    pro(m, a, 43, 0, 0);
    if (m.lh(a + 798) > 0) { m.sb(SC(m) + 2, 1); rc(m, 0x800F8ED0, a, 1, 16); return; }
    if (gate(m, a)) return;
    sndAt(m, a, 63, 5);
    const st = m.lh(a + 796);
    if (st === 0) {
      const S = SC(m);
      if (m.lh(S + 22) >= 45) { m.sw(m.lw(S + 40) + 460, (m.lw(a + 364) + 80) | 0); inc(m, a); }
    } else if (st === 1) {
      if (rc(m, 0x800F8E0C, a, 1, 1)) { const v = m.lhu(a + 796); m.sb(a, 0); m.sh(a + 796, v + 1); }
    } else if (st === 2) {
      if (m.lbu(SC(m) + 2) === 10) {
        rc(m, 0x800F8DC8, a, 0);
        const f = m.lw(a + F);
        m.sw(a + F, f | 4);
        if (m.lw(STAGE) !== 6) m.sw(a + F, f | 5);
        m.sw(a + F, m.lw(a + F) | 0x8002);
      }
    }
    tail(m, a, 0x800FDC50);
  });
  // sub 11: two-handed blow (sound 2 at 30, lands at 31 for 30); the legs' +456 cleared at the end
  P(0x800FAA40, (m, a) => {
    pro(m, a, 50, 0, 1);
    if (gate(m, a)) return;
    sndAt(m, a, 30, 2);
    const st = m.lh(a + 796);
    if (st === 0) { hitAt(m, a, 31, 30, 1); if (rc(m, 0x800F8E0C, a, 1, 8)) inc(m, a); }
    else if (st === 1) { m.sh(m.lw(SC(m) + 40) + 456, 0); rc(m, 0x800F8ED0, a, 0, 64); }
    tail(m, a, 0x800FDC50);
  });
  // sub 16: jab (sound 1 at 7, lands at 8 for 20); the legs follow the body
  P(0x800FABF0, (m, a) => {
    pro(m, a, 60, 1, 0);
    if (gate(m, a)) return;
    sndAt(m, a, 7, 1);
    const st = m.lh(a + 796);
    if (st === 0) { hitAt(m, a, 8, 20, 1); if (rc(m, 0x800F8E0C, a, 1, 1)) inc(m, a); }
    else if (st === 1) rc(m, 0x800F8ED0, a, 0, 64);
    tail(m, a, 0x800FDC50);
  });
  // sub 17: lunge / charge by stage (12 -> 9AC4, 2 -> 9810, 13 -> 9C0C)
  P(0x800FAD74, (m, a) => {
    pro(m, a, 66, 0, 0);
    if (gate(m, a)) return;
    const s = m.lbu(SC(m) + 2);
    if (s === 12) rc(m, 0x800F9AC4, a);
    else if (s === 2) rc(m, 0x800F9810, a);
    else if (s === 13) rc(m, 0x800F9C0C, a);
    tail(m, a, 0x800FDC50);
  });
  // sub 18: roar (sound 6 at 38), then stage 8
  P(0x800FAE88, (m, a) => {
    pro(m, a, 72, 0, 0);
    if (gate(m, a)) return;
    sndAt(m, a, 38, 6);
    const st = m.lh(a + 796);
    if (st === 0) { if (rc(m, 0x800F8E0C, a, 1, 1)) inc(m, a); }
    else if (st === 1) { m.sb(SC(m) + 2, 8); rc(m, 0x800F8ED0, a, 0, 128); }
    tail(m, a, 0x800FDC50);
  });
  // sub 19: stand still 30 frames (the attack was not allowed), then walk
  P(0x800FAFC8, (m, a) => {
    pro(m, a, 0, 0, 0);
    if (gate(m, a)) return;
    const st = m.lh(a + 796);
    if (st === 0) { rc(m, 0x800F8DC8, a, 0); m.sh(SC(m) + 20, 30); inc(m, a); }
    else if (st === 1) {
      const S = SC(m), v = (m.lhu(S + 20) - 1) & 0xFFFF;
      m.sh(S + 20, v);
      if (s16(v) === -1) { rc(m, 0x800F8DC8, a, 16); rc(m, 0x800F8ED0, a, 1, 128); }
    }
    tail(m, a, 0x800FDC50);
  });
  // sub 21: the other side swipe (sound 1 at 6, lands at 5 for 15)
  P(0x800FB10C, (m, a) => {
    pro(m, a, 82, 0, 0);
    if (gate(m, a)) return;
    sndAt(m, a, 6, 1);
    const st = m.lh(a + 796);
    if (st === 0) { hitAt(m, a, 5, 15, 0); if (rc(m, 0x800F8E0C, a, 1, 1)) inc(m, a); }
    else if (st === 1) { m.sb(SC(m) + 7, 0); rc(m, 0x800F8ED0, a, 0, 64); }
    tail(m, a, 0x800FDC50);
  });
  // ---- 800FB280(a): stage 12 scripted drop through the floor (VRAM clear, shake, landing, the camera bob table)
  const bob = (m) => {
    const S = SC(m), i = m.lhu(S + 20);
    m.sh(S + 20, i + 1);
    m.sw(PY, m.lbu((A(0x800FDEAC) + s16(i)) | 0));
    return m.lbu((A(0x800FDEAC) + m.lh(S + 20)) | 0) === 0;
  };
  P(0x800FB280, (m, a) => {
    const st = m.lh(a + 796);
    if ((st >>> 0) >= 7) return;
    if (st === 0) { if (m.lh(SC(m) + 22) !== 31) return; rc(m, 0x800F8DC8, a, 0); inc(m, a); return; }
    if (st === 5) {
      if (bob(m)) inc(m, a);
      if (rc(m, 0x800F8E0C, a, 1, 2)) { m.sb(SC(m) + 2, 1); rc(m, 0x800F8ED0, a, 1, 16); }
      return;
    }
    if (st === 6) {
      if (rc(m, 0x800F8E0C, a, 1, 2)) { m.sb(SC(m) + 2, 1); rc(m, 0x800F8ED0, a, 1, 16); }
      return;
    }
    if (st === 1) { if (m.lh(SC(m) + 20) === 0) return; inc(m, a); }
    if (st <= 2) {
      if (m.lw(a + 412) >= -3000) {
        const sp = m.push(40);
        m.sh(sp + 16, 880); m.sh(sp + 18, 64); m.sh(sp + 20, 16); m.sh(sp + 22, 64);
        m.call(E.vram, sp + 16, 880, 0);
        m.call(E.vsync, 0);
        m.call(E.sfx, 6, 7, 127, 127);
        m.call(E.fx, m.lw(a + 408), m.lw(a + 412), m.lw(a + 416));
        m.call(E.fade, 255, 255, 22, 9);
        m.pop(40);
        m.sw(a + 368, 4096); m.sw(a + 372, 4096); m.sw(a + 376, 4096);
        m.sh(m.lw(a + 2236) + 212, 0);
        inc(m, a);
      }
    }
    if (st <= 3) {
      if (m.lw(a + 412) >= -2500) {
        const L = m.lw(SC(m) + 40);
        m.sw(L + 368, 4096); m.sw(m.lw(SC(m) + 40) + 372, 4096); m.sw(m.lw(SC(m) + 40) + 376, 4096);
      }
      if (m.lw(a + 412) >= -1500) { rc(m, 0x800F8DC8, a, 16); inc(m, a); }
    }
    const y = (m.lw(a + 412) + m.lh(SC(m) + 20)) | 0;
    m.sw(a + 412, y);
    if (y < 0) return;
    m.call(E.sfx, 6, 6, 127, 127);
    m.sw(a + 412, 0);
    m.sh(SC(m) + 20, 0);
    inc(m, a);
  });
  // ---- 800FB53C(a): stage 16 scripted rise (s16r10): climb the clip frames 27-31, then sink, land, bob
  P(0x800FB53C, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) {
      m.sh(m.lw(a + 2236) + 212, 1);
      m.sw(a + 412, 1700);
      if (m.lh(SC(m) + 22) === 10) inc(m, a);
    } else if (st === 1) {
      const k = s16(m.lhu(SC(m) + 22) - 27);
      if (k === 0) m.sw(a + 412, 1450);
      else if (k === 1) m.sw(a + 412, 1000);
      else if (k === 2) m.sw(a + 412, 600);
      else if (k === 3) m.sw(a + 412, 200);
      else if (k === 4) { m.sh(m.lw(a + 2236) + 212, 0); m.sw(a + 412, 0); rc(m, 0x800F8E70, a, 1500); inc(m, a); }
    } else if (st === 2) {
      rc(m, 0x800F8E70, a, -200);
      if (rc(m, 0x800F8E9C, a) !== 0) return;
      m.call(E.sfx, 6, 3, 127, 127);
      m.call(E.fade, 255, 255, 22, 9);
      m.sh(SC(m) + 20, 0);
      inc(m, a);
    } else if (st === 3) {
      if (bob(m)) inc(m, a);
    } else if (rc(m, 0x800F8E0C, a, 1, 2)) { m.sb(SC(m) + 2, 0); rc(m, 0x800F8ED0, a, 0, 160); }
  });
  // sub 22: scripted entrance (stage 12 drop / stage 16 rise while byte 0 is set)
  P(0x800FB750, (m, a) => {
    pro(m, a, 82, 0, 0);
    if (gate(m, a)) return;
    if (m.lbu(a) !== 0) {
      const s = m.lw(STAGE);
      if (s === 12) rc(m, 0x800FB280, a);
      else if (s === 16) rc(m, 0x800FB53C, a);
    }
    tail(m, a, 0x800FDCF0);
  });
  for (const x of [0x800FA680, 0x800FAA38, 0x800FABD0, 0x800FABD8, 0x800FABE0, 0x800FABE8, 0x800FB104]) P(x, empty);

  // ---- 800FB85C(a): hit: damage from every hit part; dead -> sub 9 + die; else after 300 damage a flinch (3 / 4 by
  //      the parts hit) when facing the player, or a 25% stagger (7) when not
  P(0x800FB85C, (m, a) => {
    m.sw(a + F, m.lw(a + F) & -17);
    const out = () => { m.sh(a + 804, -1); m.call(E.hitFx, a); };
    if (m.lh(a + 798) <= 0) return out();
    if (m.lh(a + 792) === 19) { const p = m.lw(a + 472); if (m.lhu(p + 20) !== m.lhu(p + 14)) return out(); }
    const S = SC(m);
    let s0 = 0;
    if (m.lbu(m.lw(S + 40) + 41) === 0) return out();
    for (let i = 0; i <= m.lh(a + 804); i++) {
      const d = m.lhu(a + 816 + 2 * i);
      m.sh(a + 798, m.lhu(a + 798) - d);
      m.sh(S + 28, m.lhu(S + 28) + m.lhu(a + 816 + 2 * i));
      const part = m.lbu(a + 806 + i);
      if (part === 0 || part === 2) s0 |= 1;
      else if (part === 1 || part === 3) s0 |= 2;
      else if (part === 5) s0 |= 3;
    }
    if (m.lh(a + 798) <= 0) {
      m.sb(SC(m) + 2, 10);
      rc(m, 0x800F8ED0, a, 9, 16);
      m.call(E.die, a, m.lh(a + 2128));
      return out();
    }
    if (rc(m, 0x800F8D68, a) !== 0) {
      if (m.lh(SC(m) + 28) < 300) return out();
      if (srem(m.call(E.rand), 100) < 25) { rc(m, 0x800F8ED0, a, 7, 16); m.sh(SC(m) + 28, 0); }
      return out();
    }
    if (m.lh(SC(m) + 28) < 300) return out();
    const v = s0 & 255;
    if (v === 0) return out();
    let k;
    if (v === 1) k = 0; else if (v === 2) k = 1; else k = (m.call(E.rand) >> 2) & 1;
    rc(m, 0x800F8ED0, a, k === 0 ? 3 : 4, 16);
    m.sh(SC(m) + 28, 0);
    return out();
  });

  // ---- 800FBB08(part): the part-transform callback (+0x894): the body's part pins the legs actor under it
  P(0x800FBB08, (m, p) => {
    const X = m.lw(0x800AB828);
    if (p === m.lw(X + 364)) { m.sw(p + 32, 0); if (m.lh(X + 798) <= 0) m.sw(p + 24, 0); }
    const a = m.lw(0x800AB828), base = m.lw(a + 364);
    if (p !== ((base + 160) | 0)) return 0;
    const L = m.lw((A(0x800FDF30) + Math.imul(m.lbu(a + 788), 0x1E8) + 40) | 0);
    if (m.lw(L + 460) !== 0) {
      m.sw(L + 408, 0); m.sw(L + 412, 0); m.sw(L + 416, 0); m.sh(L + 454, 0);
    } else {
      if (m.lbu(SC(m) + 6) === 0) { m.sw(L + 408, m.lw(base + 136)); m.sw(L + 416, m.lw(m.lw(a + 364) + 144)); }
      if (m.lbu(A(0x800FE7B0)) === 0) m.sw(L + 412, m.lw(m.lw(a + 364) + 140));
      m.sh(L + 454, m.lhu(a + 454) + m.lhu(SC(m) + 36) + 1024);
    }
    m.call(E.part, L + 384, L + 368);
    return 0;
  });

  // ================= room hooks (800FC940 by stage) =================
  // ---- 800FBC40(a): stage 2 room 16: wait for bit 114, else appear at one of five z positions (two slots never
  //      share one), stage 14 until bit 114, then stage 15 run
  P(0x800FBC40, (m, a) => {
    const s = m.lbu(SC(m) + 9);
    let st = s;
    if (s === 0) {
      if (m.call(E.bit, BITS, 114)) { m.sb(SC(m) + 2, 0); m.sb(SC(m) + 8, 1); return; }
      const S = SC(m);
      m.sw(m.lw(S + 40) + 368, 0); m.sw(m.lw(S + 40) + 372, 0); m.sw(m.lw(S + 40) + 376, 0);
      m.sb(S + 9, m.lbu(S + 9) + 1);
      st = 1;
    }
    if (st === 1) {
      if (m.lbu(a + 788) === 0) m.sw(A(0x800FE7B4), srem(m.call(E.rand2), 5));
      else {
        const s2 = m.lw(A(0x800FE7B4));
        let n = m.call(E.rand);
        if (m.lw(A(0x800FE7B4)) === s2) {
          while (n !== 0) {
            const r = srem(m.call(E.rand2), 5);
            n = (n - 1) | 0;
            m.sw(A(0x800FE7B4), r);
            if (r !== s2) break;
          }
        }
      }
      if (m.lbu(a + 788) === 0) { m.sw(a + 408, 3500); m.sh(a + 454, 1024); }
      else { m.sw(a + 408, -3500); m.sh(a + 454, 3072); }
      m.sw(a + 416, m.lh((A(0x800FDEB4) + m.lw(A(0x800FE7B4)) * 2) | 0));
      m.sb(SC(m) + 2, 14);
      const S = SC(m);
      m.sb(S + 9, m.lbu(S + 9) + 1);
      st = 2;
    }
    if (st === 2) {
      if (m.call(E.bit, BITS, 114)) {
        m.sb(SC(m) + 2, 15);
        rc(m, 0x800F8ED0, a, 1, 16);
        const S = SC(m);
        m.sb(S + 9, m.lbu(S + 9) + 1);
      }
    } else if (st === 3) {
      const S = SC(m);
      m.sw(m.lw(S + 40) + 368, 4096); m.sw(m.lw(S + 40) + 372, 4096); m.sw(m.lw(S + 40) + 376, 4096);
      m.sb(S + 8, 1);
    }
  });
  // ---- 800FBECC(a): stage 12 room 5: hidden (stage 14) until bit 31 of 63730; then the drop (sub 22), bit 38
  P(0x800FBECC, (m, a) => {
    if (m.call(E.bit, BITS, 38)) { m.sb(SC(m) + 8, 1); return; }
    const S = SC(m), s = m.lbu(S + 9);
    if (s === 0) {
      m.sw(a + 368, 0); m.sw(a + 372, 0); m.sw(a + 376, 0);
      m.sh(m.lw(a + 2236) + 212, 1);
      m.sw(m.lw(S + 40) + 368, 0); m.sw(m.lw(S + 40) + 372, 0); m.sw(m.lw(S + 40) + 376, 0);
      m.sb(S + 2, 14);
      const T = SC(m); m.sb(T + 9, m.lbu(T + 9) + 1);
    } else if (s === 1) {
      rc(m, 0x800F8ED0, a, 22, 16);
      const T = SC(m); m.sb(T + 9, m.lbu(T + 9) + 1);
    } else if (s === 2) {
      if (m.call(E.bit, BITS - 32, 31) && m.lh(0x800A5CAE) !== 4) {
        m.call(E.bitSet, BITS, 38);
        const T = SC(m); m.sh(T + 20, 300); m.sb(T + 8, 1);
      } else m.sh(SC(m) + 20, 0);
    }
  });
  // ---- 800FC034(a): stage 16 room 10: the rise (sub 22) with the camera script; bit 107 when done
  P(0x800FC034, (m, a) => {
    if (m.call(E.bit, BITS, 107)) {
      m.sw(a + 408, 2080); m.sw(a + 412, 0); m.sw(a + 416, -2416);
      m.sb(SC(m) + 2, 0);
      rc(m, 0x800F8ED0, a, 0, 160);
      m.sb(SC(m) + 8, 1);
      return 0;
    }
    const S = SC(m), s = m.lbu(S + 9);
    if (s === 1) {
      if (m.lh(S + 22) !== 30) return 1;
      m.call(E.bitSet, BITS, 107);
      m.sw(0x800B41F8 + 16, 500); m.sw(0x800B41F8 + 4, 0); m.sw(0x800B41F8 + 28, 0x800A8A08);
      m.sh(0x800A89F6, 2048);
      m.sw(a + 2228, 0);
      m.sw(m.lw(SC(m) + 40) + 2228, 0);
      m.sw(a + 408, 2078); m.sh(a + 454, 0);
      m.sb(SC(m) + 8, s);
      return 1;
    }
    if (s !== 0) return 1;
    const L = A(0x800FDE4C);
    m.sw(L + 88, A(0x800FDD90)); m.sw(L + 92, A(0x800FDD90));   // 800FC0E4: lui 0x8010 + addiu -8816 (was 0x800FDC90)
    const c = 0x800B8400;
    m.sw(c + 24, 3200); m.sw(c + 32, -3000); m.sh(c + 70, 1392);
    m.sw(c + 28, 0); m.sh(c + 68, 0); m.sh(c + 72, 0);
    m.sw(0x800B41F8 + 4, -3340); m.sw(0x800B41F8 + 16, 560); m.sw(0x800B41F8 + 28, c);
    m.sw(a + 2228, 1);
    m.sw(m.lw(S + 40) + 2228, 1);
    rc(m, 0x800F8ED0, a, 22, 64);
    const T = SC(m); m.sb(T + 9, m.lbu(T + 9) + 1);
    return 0;
  });
  // ---- 800FC1F8(a): stage 2: room 4 keeps 800AB82C across the hook, room 16 runs BC40
  P(0x800FC1F8, (m, a) => {
    const r = m.lw(ROOM);
    if (r === 4) {
      if (m.lw(0x800B87C8) === 0) m.sw(0x800AB82C, m.lw(A(0x800FE7B8)));
      else { const v = m.lw(0x800AB82C); if (v !== 0) { m.sw(A(0x800FE7B8), v); m.sw(0x800AB82C, 0); } }
    } else if (r === 16) rc(m, 0x800FBC40, a);
  });
  // ---- 800FC280(a, to, from): stage 6 area change: park the actor in waypoint `from`, take `to`'s place, and swap
  //      the scratch slot with slot + 2 through the scratchpad (0x1F800000); hidden until it walks in
  P(0x800FC280, (m, a, to, from) => {
    const base = A(0x800FDAA0), e2 = (base + 28 * from) | 0, e1 = (base + 28 * to) | 0;
    m.sw(e2 + 4, m.lw(a + 408)); m.sw(e2 + 8, m.lw(a + 416));
    m.sh(e2 + 12, m.lhu(a + 454)); m.sh(e2 + 18, m.lhu(a + 798));
    m.sh(a + 2128, m.lhu(e1 + 2));
    m.sw(a + 408, m.lw(e1 + 4)); m.sw(a + 416, m.lw(e1 + 8));
    m.sh(a + 454, m.lhu(e1 + 12));
    m.sh(a + 796, 0);
    m.sh(a + 798, m.lhu(e1 + 18));
    const S = SC(m);
    m.sh(S + 484, 0);
    for (let i = 0; i < 488; i += 4) m.sw(0x1F800000 + i, m.lw(S + i));
    for (let i = 0; i < 488; i += 4) m.sw(S + i, m.lw(S + 976 + i));
    for (let i = 0; i < 488; i += 4) m.sw(S + 976 + i, m.lw(0x1F800000 + i));
    const n = (m.lw(a + 464) - 1) | 0;
    for (let i = 0; i < n; i++) m.sb(a + 2 + i, 0);
    m.sb(m.lw(SC(m) + 40) + 41, 0);
    m.sh(m.lw(a + 2236) + 212, 1);
    m.sw(a + 368, 0); m.sw(a + 372, 0); m.sw(a + 376, 0);
    const T = SC(m);
    m.sw(m.lw(T + 40) + 368, 0); m.sw(m.lw(T + 40) + 372, 0); m.sw(m.lw(T + 40) + 376, 0);
    if (m.lh(a + 798) <= 0) {
      m.sw(a + F, m.lw(a + F) | 0x8002);
      m.sb(T + 2, 16);
      rc(m, 0x800F8ED0, a, 0, 2);
    } else {
      m.sw(a + F, m.lw(a + F) & -3 & 0xFFFF7FFF);
      m.sb(T + 2, 1);
      rc(m, 0x800F8ED0, a, 1, 2);
      m.sh(a + 452, 0);
    }
  });
  // ---- 800FC510(a): stage 6: 1 while the player stays in the actor's half (z split 0x1F798 / 0x2620A by the
  //      area's parity), else hand over to the other waypoint (C280) and 0
  P(0x800FC510, (m, a) => {
    const S = SC(m);
    let to, from;
    if ((m.lbu(S + 10) & 1) === 0) {
      const k = m.lw(PZ) > 0x1F798 ? 2 : 0;
      if (m.lbu(S + 10) === k) return 1;
      if (k === 0) { to = 0; from = 2; } else { to = 2; from = 0; }
    } else {
      const k = m.lw(PZ) > 0x2620A ? 3 : 1;
      if (m.lbu(S + 10) === k) return 1;
      if (k === 1) { to = 1; from = 3; } else { to = 3; from = 1; }
    }
    rc(m, 0x800FC280, a, to, from);
    return 0;
  });
  // ---- 800FC604(a): stage 11: room 4 (bit 71: placed at z -4888, else stage 13 until within 5700), room 7 (bit 72)
  P(0x800FC604, (m, a) => {
    const r = m.lw(ROOM);
    if (r === 4) {
      if (m.call(E.bit, BITS, 71)) {
        m.sb(SC(m) + 2, 0);
        m.sw(a + 416, -4888);
        rc(m, 0x800F8ED0, a, 0, 16);
        m.sb(SC(m) + 8, 1);
        m.sb(SC(m) + 5, 1);
        return;
      }
      m.sb(SC(m) + 2, 13);
      m.sw(a + 2228, 1);
      if (dist(m, a) < 5700) { m.sb(SC(m) + 8, 1); m.call(E.bitSet, BITS, 71); }
    } else if (r === 7) {
      if (m.call(E.bit, BITS, 72)) {
        m.sw(a + 408, 1344); m.sw(a + 416, -1412); m.sh(a + 454, 1024);
        m.sb(SC(m) + 2, 0);
        rc(m, 0x800F8ED0, a, 0, 16);
      } else {
        m.call(E.bitSet, BITS, 72);
        m.call(E.snd3d, a, 6, 1, 1);
        m.call(E.fade, 255, 255, 22, 9);
      }
      m.sb(SC(m) + 8, 1);
    }
  });
  P(0x800FC778, (m, a) => { if (m.lw(ROOM) === 5) rc(m, 0x800FBECC, a); });
  // ---- 800FC7A8(a): stage 15: rooms 1 / 2 show the actor only once bit 30 of 63730 is set
  P(0x800FC7A8, (m, a) => {
    const r = m.lw(ROOM), B2 = BITS - 32;
    if (r === 1) {
      m.sb(SC(m) + 8, 1);
      if (m.call(E.bit, B2, 30) !== 0) return;
      m.sb(a + 41, 0);
      m.sb(m.lw(SC(m) + 40) + 41, 0);
    } else if (r === 2) {
      const s = m.lbu(SC(m) + 9);
      if (s === 0) {
        if (m.call(E.bit, B2, 30) === 0) { m.sb(a + 41, 0); m.sb(m.lw(SC(m) + 40) + 41, 0); }
        else {
          m.sw(a + 408, -1904); m.sw(a + 416, -554); m.sh(a + 454, 0);
          m.sb(m.lw(SC(m) + 40) + 41, 1);
          m.sb(SC(m) + 8, 1);
        }
        const S = SC(m); m.sb(S + 9, m.lbu(S + 9) + 1);
      } else if (s === 1) {
        if (m.call(E.bit, B2, 30) !== 0) { m.sb(m.lw(SC(m) + 40) + 41, 1); m.sb(SC(m) + 8, 1); }
      }
    }
  });
  P(0x800FC910, (m, a) => m.lw(ROOM) === 10 ? rc(m, 0x800FC034, a) : 10);
  // ---- 800FC940(a): the room hook by stage; 0 holds the actor this frame
  P(0x800FC940, (m, a) => {
    switch (m.lw(STAGE)) {
      case 2: rc(m, 0x800FC1F8, a); return 1;
      case 6: return rc(m, 0x800FC510, a);
      case 11: rc(m, 0x800FC604, a); return 1;
      case 12: rc(m, 0x800FC778, a); return 1;
      case 15: rc(m, 0x800FC7A8, a); return 1;
      case 16: return rc(m, 0x800FC910, a);
    }
    return 1;
  });

  // ================= modes (table 800FDF1C) =================
  const body = (m, a) => jt(m, m.lw((A(0x800FDEC0) + m.lh(a + 792) * 4) | 0), a);
  P(0x800FC9F0, (m, a) => { m.sh(a + 790, 1); });
  P(0x800FC9FC, body);
  P(0x800FCA38, body);
  P(0x800FCA74, body);
  P(0x800FCAB0, empty);

  // ---- 800FCAB8(slot): the pose id table 800FE6E0 and the ring from the legs actor's model header
  P(0x800FCAB8, (m, slot) => {
    const S = (A(0x800FDF30) + Math.imul(slot, 0x1E8)) | 0;
    const t = m.lw(m.lw(m.lw(m.lw(S + 40) + 860) - 8) + 16);
    m.sw(S + 476, (t + 8) | 0);
    const n = m.lhu(t + 2);
    for (let i = 0; i < n; i++) m.sh((A(0x800FE6E0) + 2 * i) | 0, m.lhu((t + 8 + 4 * i) | 0));
  });
  // ---- 800FCB34(info, actor): spawn init: the legs actor (8007747C, model 114, 118 in s16r10), scratch, handlers
  P(0x800FCB34, (m, p, a) => {
    const slot = m.lbu(a + 788), S = (A(0x800FDF30) + Math.imul(slot, 0x1E8)) | 0;
    m.sw(a + 2196, A(0x800FBB08));
    m.sh(S + 34, m.lhu(0x800B7BB8));
    let model = 114;
    if (m.lw(STAGE) === 16 && m.lw(ROOM) === 10) { model = 118; m.sb(S, 1); } else m.sb(S, 0);
    const sp = m.push(72);
    const L = m.call(E.rig, a, model, sp + 32, A(0x800FDB10), 40, S + 52, S + 472, S + 468);
    const ch = m.lw(sp + 32);
    m.pop(72);
    m.sw(S + 40, L);
    m.sw(S + 44, A(0x800FDB10));
    m.sb(S + 2, 0); m.sb(S + 5, 0); m.sb(S + 6, 0);
    m.sh(S + 480, 0); m.sh(S + 482, 0); m.sh(S + 484, 0);
    m.sb(S + 8, 0); m.sb(S + 9, 0);
    m.sh(S + 30, 160);
    m.sb(S + 12, 0);
    m.sw(S + 48, ch);
    for (let i = 0; i < 104; i++) m.sw(S + 52 + 4 * i, 0);
    m.sw((0x800B87F0 + m.lw(p) * 4) | 0, A(0x800FD9EC));
    m.sw(a + 2112, A(0x800FD8F8));
    m.sw(a + 2116, A(0x800FD7C8));
    m.sh(a + 2150, m.call(E.stat, a, 0));
    rc(m, 0x800FCAB8, slot);
    m.call(E.show, m.lw(S + 40));
    m.sw(A(0x800FE7B8), m.lw(0x800AB82C));
    m.sw(A(0x800FE7BC), m.lw(0x800A8A04));
    if (m.lw(STAGE) === 6) {
      const w = (A(0x800FDAA0) + 28 * slot) | 0;
      m.sh(w + 18, 1000); m.sh(w + 74, 1000);
    }
  });
  // ---- 800FCDB0(a): stages 5 / 6: the area record (+852) follows the actor; shown (fading in part by part) only
  //      within one area of the player's
  P(0x800FCDB0, (m, a) => {
    const T = 0x800B41B8;
    const v = m.lw(a + 852);
    if (v >= 0) {
      const e = (T + 12 * v) | 0;
      if (m.lh(e) === 1) m.sw(a + 412, m.lh(e + 4));
      m.sh((T + 12 * m.lw(a + 852) + 2) | 0, m.lhu(a + 408));
      m.sh((T + 12 * m.lw(a + 852) + 6) | 0, m.lhu(a + 416));
      m.sh((T + 12 * m.lw(a + 852) + 8) | 0, m.lhu(a + 454));
    }
    m.sh((T + 12 * m.lw(a + 852)) | 0, 0);
    for (let s = m.lbu(m.lw(0x800A8CC0) + 4); s <= m.lbu(m.lw(0x800A8CC0) + 5); s++)
      if (m.call(E.inArea, m.lw(a + 408), m.lw(a + 416), s) !== 0) { m.sh(a + 2134, s); break; }
    const n = (m.lw(a + 464) - 1) | 0, ar = m.lw(0x800A8A04), h = m.lh(a + 2134);
    const L = () => m.lw(SC(m) + 40);
    if (h < ar - 1 || ar + 1 < h) {
      for (let i = 0; i < n; i++) m.sb(a + 2 + i, 0);
      m.sb(L() + 41, 0);
      m.sh(m.lw(a + 2236) + 212, 1);
      m.sw(a + 368, 0); m.sw(a + 372, 0); m.sw(a + 376, 0);
      m.sw(L() + 368, 0); m.sw(L() + 372, 0); m.sw(L() + 376, 0);
      return;
    }
    if (m.lbu(a + 2) === 0) {
      for (let i = 0; i < n; i++) m.sb(a + 2 + i, 1);
      m.sb(L() + 41, 1);
      return;
    }
    if (m.lw(a + 368) === 0) { m.sw(a + 368, 4096); return; }
    if (m.lw(a + 372) === 0) { m.sw(a + 372, 4096); return; }
    if (m.lw(a + 376) === 0) { m.sw(a + 376, 4096); return; }
    m.sw(L() + 368, 4096); m.sw(L() + 372, 4096); m.sw(L() + 376, 4096);
    m.sh(m.lw(a + 2236) + 212, 0);
  });
  // ---- 800FD080(a): first frame: request 17 -> stage 12; stages 5 / 6: the area record and area; slot >= 3 gets
  //      bit 2 of +43; the slot is copied to slot + 2 and both get their area byte. The slot is the actor index and the
  //      table has 4 slots (0x800FE6D0 = the current-slot word), so index >= 2 copies past it; the only stage 5 / 6
  //      room with the record (6/0) has its Tyrants at 0 and 1, so the >= 3 arm and the overrun are unused in retail
  P(0x800FD080, (m, a) => {
    const s2 = m.lbu(a + 788);
    if (m.lh(a + 2142) === 17) { m.sb(SC(m) + 2, 12); rc(m, 0x800F8ED0, a, 0, 64); return 1; }
    if ((m.lw(STAGE) - 5) >>> 0 >= 2) return 0;
    const r = m.call(E.area, a);
    m.sw(a + 852, r);
    if (r < 0) m.sw(a + 852, -1);
    else {
      for (let s = m.lbu(m.lw(0x800A8CC0) + 4); s <= m.lbu(m.lw(0x800A8CC0) + 5); s++)
        if (m.call(E.inArea, m.lw(a + 408), m.lw(a + 416), s) !== 0) { m.sh(a + 2132, s); m.sh(a + 2134, s); break; }
    }
    if (m.lbu(a + 788) >= 3) m.sb(a + 43, m.lbu(a + 43) | 2);
    const src = (A(0x800FDF30) + Math.imul(s2, 0x1E8)) | 0, dst = (A(0x800FDF30) + Math.imul(s2 + 2, 0x1E8)) | 0;
    for (let i = 0; i < 488; i += 4) m.sw(dst + i, m.lw(src + i));
    m.sb(src + 10, s2);
    m.sb(dst + 10, s2 + 2);
    return 0;
  });

  // ---- 800FD270: tick
  P(0x800FD270, (m, a) => {
    m.sb(A(0x800FE7B0), 0);
    const S = (A(0x800FDF30) + Math.imul(m.lbu(a + 788), 0x1E8)) | 0;
    m.sw(A(0x800FE6D0), S);
    m.sh(S + 36, 0);
    if (m.lbu(S + 5) === 0) {
      m.sb(S + 5, 1);
      m.sw(m.lw(SC(m) + 40) + 460, (m.lw(a + 364) + 80) | 0);
      m.call(E.part, a + 384, 0);
      m.call(E.part, m.lw(SC(m) + 40) + 384, 0);
      m.sb(m.lw(SC(m) + 40) + 41, m.lbu(a + 41));
      rc(m, 0x800FD080, a);
      return;
    }
    if (m.lbu(S + 8) === 0 && rc(m, 0x800FC940, a) === 0) return;
    if ((m.lw(STAGE) - 5) >>> 0 < 2) rc(m, 0x800FCDB0, a);
    const c = m.lw(a + 472);
    if (m.lhu(c + 22) < m.lhu(c + 20)) m.sh(SC(m) + 22, 0);
    else {
      const T = SC(m);
      m.sh(T + 24, m.lhu(T + 22));
      if (m.lh(T + 26) !== m.lhu(m.lw(a + 472) + 20)) m.sh(T + 22, m.lhu(T + 22) + 1);
      m.sh(SC(m) + 26, m.lhu(m.lw(a + 472) + 20));
    }
    jt(m, m.lw((A(0x800FDF1C) + m.lh(a + 790) * 4) | 0), a);
    rc(m, 0x800F8160, a);
    { const T = SC(m); m.sh(T + 30, m.lhu(T + 30) + 1); }
    if (m.lw(a + F) & 16) { m.call(E.snd, a, 7); rc(m, 0x800FB85C, a); m.sb(SC(m) + 12, 1); }
    if (m.lbu(SC(m) + 12) !== 0) {
      if (m.lw(0x800B6390) & 63) m.sb(SC(m) + 12, 0);
      else if (m.lh(0x800A1AC8) === 2) m.call(E.hitEnd, a);
    }
    if (m.lh(0x800A8974) <= 0) {
      const s = m.lbu(SC(m) + 2);
      if (s !== 7 && s !== 8) {
        const sp = m.push(48);
        m.call(E.rotv, a + 452, sp + 16, -10);
        const x = Math.imul(m.lw(sp + 16), 200), y = Math.imul(m.lw(sp + 20), 200), z = Math.imul(m.lw(sp + 24), 200);
        m.sw(sp + 16, x); m.sw(sp + 20, y); m.sw(sp + 24, z);
        m.sw(PX, (m.lw(a + 408) + x) | 0);
        m.sw(PY, (m.lw(a + 412) + y) | 0);
        m.sw(PZ, (m.lw(a + 416) + z) | 0);
        m.pop(48);
        m.sb(SC(m) + 2, 7);
        rc(m, 0x800F8ED0, a, 0, 64);
      }
    }
    { const T = SC(m); m.sh(T + 32, m.lhu(T + 32) + 1); }
    m.sb(A(0x800FE7B2), m.lbu(m.lw(0x800A8970) + 2));
  });

  const api = { PORT, setBank(off) { OFF = off; }, bank: () => OFF };
  if (typeof module !== 'undefined') module.exports = api; else self.PORT16 = api;
})();
