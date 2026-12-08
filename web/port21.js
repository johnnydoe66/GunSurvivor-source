// Record 0x21 (the jumping hunter with the grab: notes/enemies/21.md; record 0x20's code family), ported from the
// game's MIPS function by function (the zombie.js / port16.js / port1c.js / port20.js method).
//
// Works on PSX-shaped memory through zombie.js's zMem. Checked by shadow testing (tools/vm/rshadow.js, PORT=port21.js).
// Record-local addresses are bank-0 addresses through A(). Data tables the code reads hold pointers that are already
// relocated in RAM, so their values are used as read.
// Source: re-decomp/decomp/enemprog/enem21.c, with every width, sign and immediate checked against the disassembly of
// the record image (scratchpad r21f.dis). Most helpers are record 0x20's with other constants (port20.js):
// 805C / 8250 / 83B4 / 8588 / 869C / 8910 / 8A54 / 8A98 / 8AFC / 8C34 / 8DA0 / 921C / 92C0 / 941C / 94D4 / 965C /
// 9C60 / BF94 = 0x20's 8004 / 81F8 / 82D4 / 84A8 / 85BC / 8840 / 8AA8 / 8AEC / 8B50 / 8C48 / 8D0C / 8F5C / 9000 /
// 915C / 9214 / 92E4 / 97E0 / AC38.
// Lead-ins (work before the prologue, then a body that takes a value in a register and has no other caller): 805C
// (wall count / list -> 8068), 8B90 (scratch in t0 -> 8B98), BCCC (scratch in v0 -> BCD4) and the table entries
// B57C / B5D4 / B688 / B6C0 (-> B584 / B5DC / B690 / B6C8). Only the lead-ins are hooked.
// Two jump tables sit at the head of the record: 0x800F8004 (the tackle's steps) and 0x800F801C (the hit handler, by
// sub - 3). They are switched on directly here.
// Read as the code does: the hit handler's flag loop looks at +806 of the first hit only; during the grab (sub 23) the
// "flag" that forces the flinch is the rand % 100 left in a1 by the counter-dodge test; the death clip (sub 8) step 2
// stops the tracks every frame and never advances; 95D8 and BFD8 have no caller (kept).
// The per-actor scratch slot S (0x1C bytes at 0x800FC89C + 0x1C * slot, current one in 0x800FC8F0):
//   +1 b plan, +2 b checked by the tick (0 -> first tick C01C), +3 b first tick done, +4 b leap flag, +6 b tackle
//   flag, +7 b dash flag, +8 b grab active, +9 b strafe side, +10 b hit counter, +11 b roar sound played (cleared by
//   every request), +12 h timer / vertical speed, +14 h counter, +16 h loop count, +18 h previous, +20 h last frame.
(function () {
  let OFF = 0;
  const A = x => (x + OFF) >>> 0;
  const s16 = x => (x << 16) >> 16;
  const PORT = {};
  const P = (a, f) => { PORT[a.toString(16)] = f; return f; };
  const rc = (m, a, ...x) => { const f = PORT[a.toString(16)]; return f ? f(m, ...x) : m.call(A(a), ...x); };
  const jt = (m, fn, ...x) => { const f = PORT[((fn >>> 0) - OFF >>> 0).toString(16)]; return f ? f(m, ...x) : m.call(fn >>> 0, ...x); };
  // fr(n, f): f run inside an n-byte frame, the MIPS function's own. 8007D290 (the push, E.push) keeps its vector
  // argument's address in 800B63C8, so every frame between the tick and the push must sit where the game's does
  // (shadow: 800B63C8 game 1F800380, port +0x18 from C0A4 and +0x38 from C220 before the wrapper)
  const fr = (n, f) => (m, ...x) => { m.push(n); const r = f(m, ...x); m.pop(n); return r; };
  // frame(m, n): the game's own n-byte frame for a body that calls the push itself. zMem.call enters a callee at
  // m.sp - 0x20, so the frame's base (the game's sp) is m.sp - 0x20 after m.push(n - 0x20): the push is entered at
  // the game's sp and the vector at base + 16 sits where the game's does. Undo with m.pop(n - 0x20). The push's sp
  // is visible: entered on a RAM stack it moves to the scratchpad stack (8003A1BC, top 1F800400) and 8007D080 spills
  // the old sp (s1) at 1F8003E4. (Forced B9D0 step 2, 2026-10-12: with m.push(48) the push ran 0x20 low and
  // 1F8003E4 read 0x30 against the game's 0x50; port1a.js / port12.js use the same frame.)
  const frame = (m, n) => { m.push(n - 0x20); return (m.sp - 0x20) >>> 0; };
  const E = { rotv: 0x8006FE90, side: 0x8007C740, rand: 0x80011558, snd2: 0x80081990, snd3: 0x80081104,
    atk: 0x8008566C, atk2: 0x80084D44, die: 0x8008063C, hitFx: 0x80081E94, hitEnd: 0x800809D8, stat: 0x800832D0,
    push: 0x8007D290 };
  const PB = 0x800A89B0, PX = 0x800A89C8, PY = 0x800A89CC, PZ = 0x800A89D0, PROT = 0x800A89F4, PYAW = 0x800A89F6;
  const F = 800;
  const SC = m => m.lw(A(0x800FC8F0));
  const dist = (m, a) => m.lw(a + 2152) >>> 0;
  const req = (m, a, sub, t) => rc(m, 0x800F8C34, a, sub, t);
  const plan = (m, v) => m.sb(SC(m) + 1, v);
  const pl = m => m.lbu(SC(m) + 1);
  const st = (m, a) => m.lh(a + 796);
  const inc = (m, a) => m.sh(a + 796, m.lhu(a + 796) + 1);
  const gate = (m, a) => { const t = m.lw(a + 472); return !(m.lhu(t + 22) < m.lhu(t + 20)); };
  const vel = (m, a, s) => m.call(E.rotv, a + 452, a + 2172, s);
  const x4 = (m, a) => { m.sw(a + 2180, m.lw(a + 2180) << 2); m.sw(a + 2172, m.lw(a + 2172) << 2); };
  const x3 = (m, a) => { m.sw(a + 2172, Math.imul(m.lw(a + 2172), 3)); m.sw(a + 2180, Math.imul(m.lw(a + 2180), 3)); };
  const bank = (m, a) => m.lh(a + 2126) !== 0 ? 3 : 5;
  const sgn = v => v === 0 ? -1 : v === -2147483648 ? 1 : (v < 0 ? -1 : 1);
  const end = (m, a) => rc(m, 0x800F8A98, a, 1, 1) !== 0;
  const cnt = (m, o, d) => { const S = SC(m); m.sh(S + o, m.lhu(S + o) + d); };

  // ---- 800F805C(p, q): first wall of list 1 (16-byte records at 800B63DC, count byte 800B63D8) that p->q crosses
  //      from its front side, -1 if none (lead-in of 8068). The wall's ends go to the frame (sp+16 / sp+32) and
  //      8007C740 does the four side tests; sign = v / |v| (0 -> -1)
  P(0x800F805C, (m, p, q) => {
    const sp = m.push(96);
    const n = m.lbu(0x800B63D8);
    let w = m.lw(0x800B63DC), r = -1;
    for (let i = 0; i < n; i++, w = (w + 16) | 0) {
      m.sw(sp + 16, m.lw(w)); m.sw(sp + 24, m.lw(w + 4)); m.sw(sp + 32, m.lw(w + 8)); m.sw(sp + 40, m.lw(w + 12));
      const c1 = m.call(E.side, sp + 16, sp + 32, m.lw(p), m.lw(p + 8)) | 0;
      const c2 = m.call(E.side, sp + 16, sp + 32, m.lw(q), m.lw(q + 8)) | 0;
      const e1 = m.call(E.side, p, q, m.lw(sp + 16), m.lw(sp + 24)) | 0;
      const e2 = m.call(E.side, p, q, m.lw(sp + 32), m.lw(sp + 40)) | 0;
      if (sgn(c1) * sgn(c2) < 0 && sgn(e1) * sgn(e2) < 0 && !(c1 > 0)) { r = i; break; }
    }
    m.pop(96);
    return r;
  });
  // ---- 800F8250(a, k): wall crossed by a step of k x 1000 along the facing
  P(0x800F8250, (m, a, k) => {
    const sp = m.push(48);
    m.call(E.rotv, a + 452, sp + 16, -100);
    const f = o => Math.imul(Math.imul(m.lw(sp + o), 10), k);
    const x = (f(16) + m.lw(a + 408)) | 0, y = (f(20) + m.lw(a + 412)) | 0, z = (f(24) + m.lw(a + 416)) | 0;
    m.sw(sp + 16, x); m.sw(sp + 20, y); m.sw(sp + 24, z);
    const r = rc(m, 0x800F805C, a + 408, sp + 16);
    m.pop(48);
    return r;
  });
  // ---- 800F832C(a, k): walls k x 1000 to the actor's two sides (bit 0: yaw + 1024, bit 1: yaw + 3072); the yaw is
  //      swung and restored
  P(0x800F832C, (m, a, k) => {
    const y0 = m.lhu(a + 454);
    m.sh(a + 454, (y0 + 1024) & 4095);
    const l = rc(m, 0x800F8250, a, k);
    m.sh(a + 454, (m.lhu(a + 454) + 2048) & 4095);
    const r = rc(m, 0x800F8250, a, k);
    m.sh(a + 454, y0);
    return (l !== -1 ? 1 : 0) | (r !== -1 ? 2 : 0);
  });
  // ---- 800F83B4(k): walls k x 1000 to the player's two sides (bit 1: +1024 side, bit 0: +3072 side); the player's
  //      yaw is swung and restored
  P(0x800F83B4, (m, k) => {
    const sp = m.push(56);
    const y0 = m.lhu(PYAW);
    const probe = () => {
      m.call(E.rotv, PROT, sp + 16, -100);
      const f = o => Math.imul(Math.imul(m.lw(sp + o), 10), k);
      const x = (f(16) + m.lw(PX)) | 0, y = (f(20) + m.lw(PY)) | 0, z = (f(24) + m.lw(PZ)) | 0;
      m.sw(sp + 16, x); m.sw(sp + 20, y); m.sw(sp + 24, z);
      return rc(m, 0x800F805C, PX, sp + 16);
    };
    m.sh(PYAW, (y0 + 1024) & 4095);
    const l = probe();
    m.sh(PYAW, (m.lhu(PYAW) + 2048) & 4095);
    const r = probe();
    m.sh(PYAW, y0);
    m.pop(56);
    return ((l !== -1 ? 1 : 0) << 1) | (r !== -1 ? 1 : 0);
  });
  // ---- 800F8588(a, w): the player is inside the actor's +-w cone (two points 100 out at yaw - w and yaw + w)
  P(0x800F8588, (m, a, w) => {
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
  // ---- 800F869C(a, k, t): outside the +-113 cone, turn t toward the player (led k x 1000 along his facing).
  //      Returns the turn (sign-extended), 0 when inside the cone
  P(0x800F869C, (m, a, k, t) => {
    const sp = m.push(72);
    if (k === 0) { m.sw(sp + 16, m.lw(PX)); m.sw(sp + 20, m.lw(PY)); m.sw(sp + 24, m.lw(PZ)); }
    else {
      m.call(E.rotv, PROT, sp + 16, -100);
      m.sw(sp + 16, (Math.imul(Math.imul(m.lw(sp + 16), 10), k) + m.lw(PX)) | 0);
      m.sw(sp + 24, (Math.imul(Math.imul(m.lw(sp + 24), 10), k) + m.lw(PZ)) | 0);
    }
    let r = 0;
    if (rc(m, 0x800F8588, a, 113) === 0) {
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
  // ---- 800F87F4(a): the actor is behind the player: inside the sector player yaw + 1498 .. + 2598 (two points 100
  //      out from the player)
  P(0x800F87F4, (m, a) => {
    const sp = m.push(80);
    m.sh(sp + 48, m.lhu(PROT));
    m.sh(sp + 50, (m.lhu(PYAW) + 1498) & 4095);
    m.sh(sp + 52, m.lhu(PROT + 4));
    m.call(E.rotv, sp + 48, sp + 32, -100);
    m.sw(sp + 32, (m.lw(sp + 32) + m.lw(PX)) | 0);
    m.sw(sp + 40, (m.lw(sp + 40) + m.lw(PZ)) | 0);
    m.sh(sp + 50, m.lhu(sp + 50) + 1100);
    m.call(E.rotv, sp + 48, sp + 16, -100);
    m.sw(sp + 16, (m.lw(sp + 16) + m.lw(PX)) | 0);
    m.sw(sp + 24, (m.lw(sp + 24) + m.lw(PZ)) | 0);
    let r = 0;
    if (m.call(E.side, PX, sp + 32, m.lw(a + 408), m.lw(a + 416)) > 0 &&
        m.call(E.side, PX, sp + 16, m.lw(a + 408), m.lw(a + 416)) < 0) r = 1;
    m.pop(80);
    return r;
  });
  // ---- 800F8910(a): which side of the player's facing line the actor is on: 0 on it, 1 / 2
  P(0x800F8910, (m, a) => {
    const sp = m.push(48);
    m.call(E.rotv, PROT, sp + 16, -100);
    m.sw(sp + 16, (m.lw(sp + 16) + m.lw(PX)) | 0);
    m.sw(sp + 20, (m.lw(sp + 20) + m.lw(PY)) | 0);
    m.sw(sp + 24, (m.lw(sp + 24) + m.lw(PZ)) | 0);
    const r = m.call(E.side, PX, sp + 16, m.lw(a + 408), m.lw(a + 416));
    m.pop(48);
    return r === 0 ? 0 : (r > 0 ? 1 : 2);
  });
  // ---- 800F89B4(a): 0 when the player and the actor face each other (|dyaw| - 1249 in [0, 1599)), else 1
  P(0x800F89B4, (m, a) => {
    let d = (m.lh(PYAW) - m.lh(a + 454)) | 0;
    if (d < 0) d = -d;
    return ((d - 1249) & 0xFFFF) < 1599 ? 0 : 1;
  });
  // ---- 800F89E8(a, p): the hit lands (damage type 6, parameter p in 800FC62C) when the player can be hurt
  P(0x800F89E8, (m, a, p) => {
    if (m.lw(0x800B7F6C) === 1 && m.lw(0x800B87C8) === 0 && m.lw(0x800A3040) === 0) {
      m.sh(A(0x800FC62C), p);
      m.call(E.atk, a, 6, 0);
      m.call(E.atk2, a);
    }
  });
  // ---- 800F8A54(a, v): every animation track: +13 = v, +16 = 0
  P(0x800F8A54, (m, a, v) => {
    const n = m.lw(a + 464);
    for (let i = 0; i < n; i++) { const t = m.lw(a + 468 + 4 * i); m.sb(t + 13, v); m.sh(t + 16, 0); }
  });
  // ---- 800F8A98(a, i, j): the end flag (bit 31) of key j from track i's end (or start when playing backward)
  P(0x800F8A98, (m, a, i, j) => {
    const t = m.lw((a + 468 + i * 4) | 0), k = (m.lw(m.lw(a + 2188) + 8) + 4) | 0;
    if (m.lb(t + 13) >= 0) return m.lw((k + m.lhu(t + 22) * 4 + j * 4) | 0) >>> 31;
    return m.lw((k + m.lhu(t + 20) * 4 - j * 4) | 0) >>> 31;
  });
  // ---- 800F8AFC(a, d): raise by d (the shadow box +176 too)
  P(0x800F8AFC, (m, a, d) => {
    const q = m.lw(a + 2236);
    m.sw(q + 176, (m.lw(q + 176) - d) | 0);
    m.sw(a + 2176, 0);
    m.sw(a + 412, (m.lw(a + 412) - d) | 0);
  });
  // ---- 800F8B28(a): 1 while the shadow box is below 0, else land (y, box, fall speed 0, landing sound 27 / 35) and 0
  P(0x800F8B28, (m, a) => {
    if (m.lw(m.lw(a + 2236) + 176) < 0) return 1;
    m.sw(a + 412, 0); m.sw(m.lw(a + 2236) + 176, 0);
    const b = bank(m, a);
    m.sw(a + 2176, 0);
    m.call(E.snd2, a, b, 27, 35);
    return 0;
  });
  // ---- 800F8B90(a, x, y, run): footstep when the loop count (S+16) just became x or y: (16, 30) walking, (18, 31)
  //      running (lead-in of 8B98, scratch in t0). Both gaits pass run = 0
  P(0x800F8B90, (m, a, x, y, run) => {
    const S = SC(m), c = m.lh(S + 16);
    if (!((c === x && m.lh(S + 18) !== c) || (c === y && m.lh(S + 18) !== y))) return;
    if (run === 0) m.call(E.snd2, a, bank(m, a), 16, 30); else m.call(E.snd2, a, bank(m, a), 18, 31);
  });
  // ---- 800F8C34(a, sub, t): request a sub-state (S+16 and the roar flag S+11 cleared)
  P(0x800F8C34, (m, a, sub, t) => {
    const S = SC(m);
    m.sh(S + 16, 0); m.sb(S + 11, 0);
    const f = m.lw(a + F);
    m.sb(a, 1);
    m.sh(a + 794, sub); m.sh(a + 2144, sub); m.sh(a + 2140, 1); m.sw(a + 2224, t);
    m.sw(a + F, f & 0xFFFF7FF3);
  });
  // ---- 800F8C78(a): 0 when there is room to grab: closer than 2001, no wall 1000 ahead (2) and neither side walled
  //      (3); 1 when too far
  P(0x800F8C78, (m, a) => {
    if (!(dist(m, a) < 2001)) return 1;
    if (rc(m, 0x800F8250, a, 1) !== -1) return 2;
    return rc(m, 0x800F832C, a, 1) !== 0 ? 3 : 0;
  });
  // ---- 800F8CE8(a): attack chosen, plan 2: room and r < 40 -> grab (22); closer than 2501 and r < 70 -> sub 3;
  //      else sub 4
  P(0x800F8CE8, (m, a) => {
    const r = m.call(E.rand) % 100;
    let sub;
    if (rc(m, 0x800F8C78, a) === 0 && r < 40) sub = 22;
    else if (dist(m, a) < 2501 && r < 70) sub = 3;
    else sub = 4;
    plan(m, 2);
    req(m, a, sub, 64);
  });
  // ---- 800F8DA0(a): engage. 0 when it attacked; 4 outside the +-113 cone, 3 unreachable, 2 not facing, 1 >= 2000
  P(0x800F8DA0, (m, a) => {
    if (rc(m, 0x800F8588, a, 113) === 0) return 4;
    if (!(m.lw(a + F) & 64)) return 3;
    if (rc(m, 0x800F89B4, a) !== 0) return 2;
    if (!(dist(m, a) < 2000)) return 1;
    rc(m, 0x800F8CE8, a);
    return 0;
  });
  // ---- the range tests: cone (c), facing (1), reachable (2), [running (3)], then the band. Beyond hi: flag 0 and
  //      ret; at or below lo: ret + 1; rand % 100 < pct: ret + 2; else flag 1, [plan], sub (0)
  const band = (m, a, o) => {
    if (rc(m, 0x800F8588, a, 113) === 0) return o.c;
    if (rc(m, 0x800F89B4, a) !== 0) return 1;
    if (!(m.lw(a + F) & 64)) return 2;
    if (o.run && m.lh(a + 792) !== 2) return 3;
    const d = dist(m, a), b = o.run ? 4 : 3;
    if (!(d < o.hi)) { m.sb(SC(m) + o.f, 0); return b; }
    if (d < o.lo) return b + 1;
    if ((m.call(E.rand) % 100) < o.pct) return b + 2;
    m.sb(SC(m) + o.f, 1);
    if (o.plan) plan(m, o.plan);
    req(m, a, o.sub, 32);
    return 0;
  };
  // ---- 800F8E14(a): high leap (running): 8000..9000, 40 % -> leap flag, plan 6, sub 5
  P(0x800F8E14, (m, a) => band(m, a, { c: 7, run: true, hi: 9000, lo: 8001, pct: 60, f: 4, plan: 6, sub: 5 }));
  // ---- 800F8F24(a): forward jump (running): 6000..8000, 40 % -> leap flag, sub 5
  P(0x800F8F24, (m, a) => band(m, a, { c: 7, run: true, hi: 8000, lo: 6001, pct: 60, f: 4, plan: 0, sub: 5 }));
  // ---- 800F9028(a): tackle: 5000..6000, 70 % -> tackle flag, sub 9
  P(0x800F9028, (m, a) => band(m, a, { c: 6, run: false, hi: 6000, lo: 5001, pct: 30, f: 6, plan: 0, sub: 9 }));
  // ---- 800F911C(a): dash: 4000..5000, 40 % -> dash flag, plan 9, sub 5
  P(0x800F911C, (m, a) => band(m, a, { c: 6, run: false, hi: 5000, lo: 4001, pct: 60, f: 7, plan: 9, sub: 5 }));
  // ---- 800F921C(a, range, p): melee hit: reachable, facing, closer than range (unsigned) and in the +-113 cone
  P(0x800F921C, (m, a, range, p) => {
    if (!(m.lw(a + F) & 64)) return 1;
    if (rc(m, 0x800F89B4, a) !== 0) return 2;
    if (!(dist(m, a) < (range >>> 0))) return 3;
    if (rc(m, 0x800F8588, a, 113) === 0) return 4;
    rc(m, 0x800F89E8, a, s16(p));
    return 0;
  });
  // ---- 800F92C0(a, w): strafe setup. Both player sides walled: sub 6 (w == -1) or 16, returns 1. Else the side
  //      (S+9: 1 / 2, left alone when the actor's side is out of range), sub 2 (t = 2), returns 0
  P(0x800F92C0, (m, a, w) => {
    const v = rc(m, 0x800F83B4, 1);
    let side = -1;
    if (v === 1) side = 2;
    else if (v === 2) side = 1;
    else if (v !== 0) { req(m, a, w !== -1 ? 16 : 6, 32); return 1; }
    else {
      const s = rc(m, 0x800F8910, a);
      if (s === 1) side = rc(m, 0x800F89B4, a) === 0 ? 1 : 2;
      else if (s === 0) side = (m.call(E.rand) & 1) === 0 ? 2 : 1;
      else if (s === 2) side = rc(m, 0x800F89B4, a) !== 0 ? 1 : 2;
    }
    if (side !== -1) m.sb(SC(m) + 9, side);
    req(m, a, 2, 2);
    return 0;
  });
  // ---- 800F941C(a): evade choice. r = rand % 100; the wall 5000 ahead: none -> r < 30 side jump (6); a wall ->
  //      r < 60 back jump (16); otherwise strafe (92C0 with the wall index)
  P(0x800F941C, (m, a) => {
    const r = m.call(E.rand) % 100;
    const w = rc(m, 0x800F8250, a, 5);
    if (w === -1) { if (r < 30) req(m, a, 6, 32); else rc(m, 0x800F92C0, a, w); }
    else { if (r < 60) req(m, a, 16, 32); else rc(m, 0x800F92C0, a, w); }
    return 0;
  });
  // ---- 800F94D4(a): reachable -> sub 2 (1), else sub 1 (0)
  P(0x800F94D4, (m, a) => {
    if (m.lw(a + F) & 64) { req(m, a, 2, 16); return 1; }
    req(m, a, 1, 16);
    return 0;
  });
  // ---- 800F9520(a): backflip: closer than 5001 (1), behind the player (2), the player in the actor's cone (3) ->
  //      plan 8, sub 6 (0)
  P(0x800F9520, (m, a) => {
    if (!(dist(m, a) < 5001)) return 1;
    if (rc(m, 0x800F87F4, a) === 0) return 2;
    if (rc(m, 0x800F8588, a, 113) === 0) return 3;
    plan(m, 8);
    req(m, a, 6, 16);
    return 0;
  });
  // ---- 800F95A4(a): reachable -> roar (sub 11)
  P(0x800F95A4, (m, a) => { if (m.lw(a + F) & 64) req(m, a, 11, 128); });
  // ---- 800F95D8(a): no caller (kept as read): roar end -> plan 1, sub 2
  P(0x800F95D8, (m, a) => { if (end(m, a)) { plan(m, 1); req(m, a, 2, 128); } });
  // ---- 800F9628(a): plan 1 and the roar requested again
  P(0x800F9628, (m, a) => { plan(m, 1); req(m, a, 11, 128); });
  // ---- 800F965C(a): stand: wait rand % 20 + 20 frames, then engage, else 94D4
  P(0x800F965C, (m, a) => {
    const s = st(m, a);
    if (s === 0) {
      const r = m.call(E.rand);
      m.sh(SC(m) + 12, (r % 20) + 20);
      inc(m, a);
    } else if (s !== 1 && s !== 2) return;
    if (s !== 2) {
      const S = SC(m), v = (m.lhu(S + 12) - 1) & 0xFFFF;
      m.sh(S + 12, v);
      if (s16(v) !== -1) return;
      inc(m, a);
    }
    if (rc(m, 0x800F8DA0, a) !== 0) rc(m, 0x800F94D4, a);
  });
  // ---- 800F9764(a): walk (velocity 80): forward jump, tackle, backflip, engage; else steer at the player led 6000
  //      (turn 32); reachable -> sub 2
  P(0x800F9764, (m, a) => {
    vel(m, a, -80);
    for (const f of [0x800F8F24, 0x800F9028, 0x800F9520, 0x800F8DA0]) if (rc(m, f, a) === 0) return;
    rc(m, 0x800F869C, a, 6, 32);
    if (m.lw(a + F) & 64) req(m, a, 2, 128);
  });
  // ---- 800F9800(a): run (velocity 180): high leap, forward jump, tackle, dash, engage; else steer at the player
  //      (128); unreachable -> sub 1
  P(0x800F9800, (m, a) => {
    vel(m, a, -180);
    for (const f of [0x800F8E14, 0x800F8F24, 0x800F9028, 0x800F911C, 0x800F8DA0]) if (rc(m, f, a) === 0) return;
    rc(m, 0x800F869C, a, 0, 128);
    if (!(m.lw(a + F) & 64)) req(m, a, 1, 16);
  });
  // ---- rise (forward 98AC / side 9DC4 / back 9FE8): speed 400 - 50 a frame (S+12) until <= 0, then the fall
  const rise = (m, a, next) => {
    const s = st(m, a);
    if (s === 2) { req(m, a, next, 0); return; }
    if (s === 0) { m.sh(SC(m) + 12, 400); inc(m, a); }
    else if (s !== 1) return;
    rc(m, 0x800F8AFC, a, m.lh(SC(m) + 12));
    const S = SC(m), v = (m.lhu(S + 12) - 50) & 0xFFFF;
    m.sh(S + 12, v);
    if (!((v << 16) > 0)) inc(m, a);
  };
  // ---- 800F98AC(a): forward jump rise: forward 560, steer 128 -> sub 14
  P(0x800F98AC, (m, a) => {
    vel(m, a, -140);
    rc(m, 0x800F869C, a, 0, 128);
    x4(m, a);
    rise(m, a, 14);
  });
  // ---- the landing hit (forward fall 99C0, high leap fall A39C, lunge B7D0): counter S+14 at 5 -> sound 20 and hit
  //      (range, p); at 6 -> hit; then the counter + 1
  const strike = (m, a, range, p) => {
    const c = m.lh(SC(m) + 14);
    if (c === 5) { m.call(E.snd3, a, bank(m, a), 20); rc(m, 0x800F921C, a, range, p); }
    else if (c === 6) rc(m, 0x800F921C, a, range, p);
    cnt(m, 14, 1);
  };
  // ---- 800F99C0(a): forward jump fall: forward 420, speed 400 + 50 a frame until landing; clip end; engage else
  //      sub 2. Landing hit (2300, 20)
  P(0x800F99C0, (m, a) => {
    const s = st(m, a);
    let fall = false;
    if (s === 0) { const S = SC(m); m.sh(S + 12, 400); m.sh(S + 14, 0); inc(m, a); fall = true; }
    else if (s === 1) fall = true;
    else if (s === 2) { if (end(m, a)) inc(m, a); }
    else if (s === 3) { if (rc(m, 0x800F8DA0, a) !== 0) req(m, a, 2, 128); }
    if (fall) {
      vel(m, a, -140);
      m.sw(a + 2172, Math.imul(m.lw(a + 2172), 3));
      m.sw(a + 2180, Math.imul(m.lw(a + 2180), 3));
      rc(m, 0x800F8AFC, a, -m.lh(SC(m) + 12) | 0);
      cnt(m, 12, 50);
      if (rc(m, 0x800F8B28, a) === 0) inc(m, a);
    }
    strike(m, a, 2300, 20);
  });
  // ---- 800F9B7C(a): brace (plan 1 in sub 9): 5 frames or the clip end, then sub 10
  P(0x800F9B7C, (m, a) => {
    const s = st(m, a);
    if (s === 2) { req(m, a, 10, 0); return; }
    if (s === 0) { m.sh(SC(m) + 12, 5); inc(m, a); }
    else if (s !== 1) return;
    const S = SC(m), v = (m.lhu(S + 12) - 1) & 0xFFFF;
    m.sh(S + 12, v);
    if (s16(v) === -1 || end(m, a)) inc(m, a);
  });
  P(0x800F9C58, () => {});
  // ---- 800F9C60(a): strafe (plan 4 in sub 2). Step 0: yaw +-512 by S+9, timer rand % 10 + 10. Step 1: a wall 1000
  //      ahead, unreachable or the timer out -> step 0, side 0, timer 0, plan 1. Velocity facing x 400 throughout
  P(0x800F9C60, (m, a) => {
    const s = st(m, a);
    if (s === 0) {
      m.sh(a + 454, m.lbu(SC(m) + 9) === 1 ? m.lhu(a + 454) + 512 : m.lhu(a + 454) - 512);
      const r = m.call(E.rand);
      m.sh(SC(m) + 12, (r % 10) + 10);
      inc(m, a);
    }
    if (s === 0 || s === 1) {
      let reset = true;
      if (rc(m, 0x800F8250, a, 1) < 0 && (m.lw(a + F) & 64)) {
        const S = SC(m), v = (m.lhu(S + 12) - 1) & 0xFFFF;
        m.sh(S + 12, v);
        reset = s16(v) === -1;
      }
      if (reset) {
        const S = SC(m);
        m.sh(a + 796, 0); m.sb(S + 9, 0); m.sh(S + 12, 0); m.sb(SC(m) + 1, 1);
      }
    }
    vel(m, a, -100);
    m.sw(a + 2172, m.lw(a + 2172) << 2);
    m.sw(a + 2180, m.lw(a + 2180) << 2);
  });
  // ---- 800F9DC4(a): side jump rise: forward 400 -> sub 15
  P(0x800F9DC4, (m, a) => { vel(m, a, -100); x4(m, a); rise(m, a, 15); });
  // ---- fall (side 9EC8 / back A0EC): speed 400 + 50 until landing, clip end, engage; step 3 -> sub 2 (A0EC plan 1)
  const fall = (m, a, back) => {
    const s = st(m, a);
    if (s === 3) { if (back) plan(m, 1); req(m, a, 2, 128); return; }
    if (s === 0) { m.sh(SC(m) + 12, 400); inc(m, a); }
    else if (s !== 1 && s !== 2) return;
    if (s !== 2) {
      rc(m, 0x800F8AFC, a, -m.lh(SC(m) + 12) | 0);
      cnt(m, 12, 50);
      if (rc(m, 0x800F8B28, a) === 0) inc(m, a);
    }
    if (!end(m, a)) return;
    if (rc(m, 0x800F8DA0, a) === 0) return;
    inc(m, a);
  };
  // ---- 800F9EC8(a): side jump fall
  P(0x800F9EC8, (m, a) => fall(m, a, false));
  // ---- 800F9FE8(a): back jump rise: backward 400 -> sub 18
  P(0x800F9FE8, (m, a) => { vel(m, a, 100); x4(m, a); rise(m, a, 18); });
  // ---- 800FA0EC(a): back jump fall
  P(0x800FA0EC, (m, a) => fall(m, a, true));
  // ---- 800FA218(a): high leap rise (plan 6): forward 300, steer 128 then 32. Speed 600 - 40 a frame; at the apex
  //      speed 400 and it sinks (+30) until Y >= -3600, then sub 14
  P(0x800FA218, (m, a) => {
    vel(m, a, -100);
    rc(m, 0x800F869C, a, 0, 128);
    x3(m, a);
    rc(m, 0x800F869C, a, 0, 32);
    const s = st(m, a);
    if (s === 3) { req(m, a, 14, 0); return; }
    if (s === 2) {
      rc(m, 0x800F8AFC, a, -m.lh(SC(m) + 12) | 0);
      cnt(m, 12, 30);
      if (!(m.lw(a + 412) < -3600)) inc(m, a);
      return;
    }
    if (s === 0) { m.sh(SC(m) + 12, 600); inc(m, a); }
    else if (s !== 1) return;
    rc(m, 0x800F8AFC, a, m.lh(SC(m) + 12));
    const S = SC(m), v = (m.lhu(S + 12) - 40) & 0xFFFF;
    m.sh(S + 12, v);
    if ((v << 16) > 0) return;
    m.sh(S + 12, 400);
    inc(m, a);
  });
  // ---- 800FA39C(a): high leap fall (plan 6): forward 300, steer 32, speed + 30 until landing (the counter S+14
  //      reset every falling frame); clip end; plan 1, engage else sub 2. Landing hit (2300, 20)
  P(0x800FA39C, (m, a) => {
    const s = st(m, a);
    if (s === 0) {
      vel(m, a, -100);
      x3(m, a);
      rc(m, 0x800F869C, a, 0, 32);
      rc(m, 0x800F8AFC, a, -m.lh(SC(m) + 12) | 0);
      const S = SC(m);
      m.sh(S + 14, 0);
      m.sh(S + 12, m.lhu(S + 12) + 30);
      if (rc(m, 0x800F8B28, a) === 0) inc(m, a);
    } else if (s === 1) { if (end(m, a)) inc(m, a); }
    else if (s === 2) {
      plan(m, 1);
      if (rc(m, 0x800F8DA0, a) !== 0) req(m, a, 2, 128);
    }
    strike(m, a, 2300, 20);
  });
  // ---- 800FA550(a): counter-dodge brace (plan 7 in sub 9): 10 frames, then plan 1, engage else sub 2
  P(0x800FA550, (m, a) => {
    const s = st(m, a);
    if (s === 0) { m.sh(SC(m) + 12, 10); inc(m, a); }
    else if (s !== 1) return;
    const S = SC(m), v = (m.lhu(S + 12) - 1) & 0xFFFF;
    m.sh(S + 12, v);
    if (s16(v) !== -1) return;
    m.sb(S + 1, 1);
    if (rc(m, 0x800F8DA0, a) !== 0) req(m, a, 2, 128);
  });
  // ---- 800FA5FC(a): backflip (plan 8 in sub 13). Step 0: yaw = player yaw + 2048 (not masked), speed 600. Rise
  //      at - 50 moving backward 400; at the apex speed 200, fall (+ 50) until Y >= -1000, then clip 15 / sub 15
  //      written straight into the tracks (no request)
  P(0x800FA5FC, (m, a) => {
    const s = st(m, a);
    if (s === 0) {
      m.sh(SC(m) + 12, 600);
      m.sh(a + 454, m.lhu(PYAW) + 2048);
      inc(m, a);
    } else if (s === 2) {
      vel(m, a, 100);
      m.sw(a + 2172, m.lw(a + 2172) << 2);
      m.sw(a + 2180, m.lw(a + 2180) << 2);
      rc(m, 0x800F8AFC, a, -m.lh(SC(m) + 12) | 0);
      cnt(m, 12, 50);
      if (m.lw(a + 412) < -1000) return;
      m.sh(a + 796, 0); m.sh(a + 2144, 15); m.sh(a + 792, 15);
      const n = m.lw(a + 464);
      for (let i = 0; i < n; i++) {
        const o = a + 4 * i;
        let t = m.lw(o + 468);
        const v = m.lhu(a + 2224);
        m.sh(t + 16, v); m.sh(t + 18, v);
        m.sh(m.lw(o + 468) + 8, 0xFFFF);
        t = m.lw(o + 468);
        m.sh(t + 20, m.lhu(t + 14));
        let e = (m.lw(o + 628) + m.lh(a + 2144) * 4) | 0;
        m.sh(m.lw(o + 468) + 22, m.lhu(e) + m.lhu(a + 2146));
        e = (m.lw(o + 628) + m.lh(a + 2144) * 4) | 0;
        m.sb(m.lw(o + 468) + 12, m.lbu(e + 2));
      }
      const c = m.lhu(a + 2144);
      m.sh(a + 2146, 0);
      m.sh(a + 2142, c);
      return;
    } else if (s !== 1) return;
    vel(m, a, 100);
    m.sw(a + 2172, m.lw(a + 2172) << 2);
    m.sw(a + 2180, m.lw(a + 2180) << 2);
    rc(m, 0x800F8AFC, a, m.lh(SC(m) + 12));
    const S = SC(m), v = (m.lhu(S + 12) - 50) & 0xFFFF;
    m.sh(S + 12, v);
    if ((v << 16) > 0) return;
    m.sh(S + 12, 200);
    inc(m, a);
  });
  // ---- 800FA820(a): backflip landing (plan 8 in sub 15): backward 400, speed 200 + 50 until landing, clip end,
  //      engage; step 3: plan 1, sub 2
  P(0x800FA820, (m, a) => {
    const s = st(m, a);
    if (s === 3) { plan(m, 1); req(m, a, 2, 128); return; }
    if (s === 2) { if (end(m, a) && rc(m, 0x800F8DA0, a) !== 0) inc(m, a); return; }
    if (s === 0) { m.sh(SC(m) + 12, 200); inc(m, a); }
    else if (s !== 1) return;
    vel(m, a, 100);
    m.sw(a + 2172, m.lw(a + 2172) << 2);
    m.sw(a + 2180, m.lw(a + 2180) << 2);
    rc(m, 0x800F8AFC, a, -m.lh(SC(m) + 12) | 0);
    cnt(m, 12, 50);
    if (rc(m, 0x800F8B28, a) === 0) inc(m, a);
  });

  // ---- sub-state bodies (table 0x800FC828)
  // ---- 800FA968(a): sub 0 stand. Plan 0: 95A4; plan 2 -> 1; plan 1: 965C
  P(0x800FA968, (m, a) => {
    if (!gate(m, a)) return;
    const S = SC(m), p = m.lbu(S + 1);
    if (p === 1) rc(m, 0x800F965C, a);
    else if (p === 0) rc(m, 0x800F95A4, a);
    else if (p === 2) { m.sb(S + 1, 1); rc(m, 0x800F965C, a); }
  });
  // ---- 800FAA00(a): sub 1 walk. Footstep (3, 7); plan 1: 9764
  P(0x800FAA00, (m, a) => {
    if (!gate(m, a)) return;
    rc(m, 0x800F8B90, a, 3, 7, 0);
    if (pl(m) === 1) rc(m, 0x800F9764, a);
  });
  // ---- 800FAA70(a): sub 2 run. Footstep (3, 7) as walking; plan 2 -> 1; plan 1: 9800; plan 4: 9C60
  P(0x800FAA70, (m, a) => {
    if (!gate(m, a)) return;
    rc(m, 0x800F8B90, a, 3, 7, 0);
    const S = SC(m), p = m.lbu(S + 1);
    if (p === 2) { m.sb(S + 1, 1); rc(m, 0x800F9800, a); }
    else if (p === 1) rc(m, 0x800F9800, a);
    else if (p === 4) rc(m, 0x800F9C60, a);
  });
  // ---- 800FAB24(a): sub 3 attack A. Timer S+12 from 0; from 17 on hit (2500, 25), at 16 sound 20; clip end ->
  //      plan 1, sub 0
  P(0x800FAB24, (m, a) => {
    if (!gate(m, a)) return;
    const s = st(m, a);
    if (s === 0) { m.sh(SC(m) + 12, 0); inc(m, a); }
    else if (s === 1) inc(m, a);
    else if (s === 2) { if (end(m, a)) { plan(m, 1); req(m, a, 0, 128); } }
    if (!(m.lh(SC(m) + 12) < 17)) rc(m, 0x800F921C, a, 2500, 25);
    if (m.lh(SC(m) + 12) === 16) m.call(E.snd3, a, bank(m, a), 20);
    cnt(m, 12, 1);
  });
  // ---- 800FAC78(a): sub 4 attack B. 17: sound 21, hit (1700, 20); 18: (2200, 15); 19..23: (2900, 12)
  P(0x800FAC78, (m, a) => {
    if (!gate(m, a)) return;
    const s = st(m, a);
    if (s === 0) { m.sh(SC(m) + 12, 0); inc(m, a); }
    else if (s === 1) inc(m, a);
    else if (s === 2) { if (end(m, a)) { plan(m, 1); req(m, a, 0, 128); } }
    const t = m.lh(SC(m) + 12);
    if (t === 18) rc(m, 0x800F921C, a, 2200, 15);
    else if (t === 17) { m.call(E.snd3, a, bank(m, a), 21); rc(m, 0x800F921C, a, 1700, 20); }
    else if (t > 18 && t < 24) rc(m, 0x800F921C, a, 2900, 12);
    cnt(m, 12, 1);
  });
  // ---- 800FADFC(a): sub 5 jump wind-up. Sound (24, 34) once; clip end: plan 9 -> sub 20 (dash), else sub 12
  P(0x800FADFC, (m, a) => {
    if (!gate(m, a)) return;
    if (st(m, a) === 0) { m.call(E.snd2, a, bank(m, a), 24, 34); inc(m, a); }
    if (pl(m) === 9) { if (end(m, a)) req(m, a, 20, 128); }
    else if (end(m, a)) req(m, a, 12, 0);
  });
  // ---- 800FAEE0(a): sub 6 crouch: clip end -> sub 13
  P(0x800FAEE0, (m, a) => { if (gate(m, a) && end(m, a)) req(m, a, 13, 0); });
  // ---- 800FAF3C(a): sub 7 flinch: clip end: plan 4 -> evade choice; else engage, or plan 1, sub 2
  P(0x800FAF3C, (m, a) => {
    if (!gate(m, a) || !end(m, a)) return;
    if (pl(m) === 4) { rc(m, 0x800F941C, a); return; }
    if (rc(m, 0x800F8DA0, a) !== 0) { plan(m, 1); req(m, a, 2, 16); }
  });
  // ---- 800FAFE4(a): sub 8 death. Step 0: sound 23; step 1 at clip end: sound 26; step 2 (every frame, never
  //      advances): tracks stopped, flags |= 7
  P(0x800FAFE4, (m, a) => {
    if (!gate(m, a)) return;
    const s = st(m, a);
    if (s === 2) { rc(m, 0x800F8A54, a, 0); m.sw(a + F, m.lw(a + F) | 7); return; }
    if (s === 0) { m.call(E.snd3, a, bank(m, a), 23); inc(m, a); }
    else if (s !== 1) return;
    if (end(m, a)) { m.call(E.snd3, a, bank(m, a), 26); inc(m, a); }
  });
  // ---- 800FB0F4(a): sub 9 brace. Plan 0: 9628; plan 1: 9B7C; plan 7: A550
  P(0x800FB0F4, (m, a) => {
    if (!gate(m, a)) return;
    const p = pl(m);
    if (p === 1) rc(m, 0x800F9B7C, a);
    else if (p === 0) rc(m, 0x800F9628, a);
    else if (p === 7) rc(m, 0x800FA550, a);
  });
  // ---- 800FB198(a): sub 10 tackle (steps by the table 0x800F8004). 0: timer 0; 1: wait until timer >= 6; 2:
  //      velocity facing x 400, steer 128, timer >= 20 -> step 3, hit (2000, 20) each frame (sound 29 on a hit);
  //      3: clip end; 4: engage, else plan 1, sub 2. Timer + 1 every frame
  P(0x800FB198, (m, a) => {
    if (!gate(m, a)) return;
    const s = st(m, a);
    if (s === 0 || s === 1) {
      if (s === 0) { m.sh(SC(m) + 12, 0); inc(m, a); }
      if (!(m.lh(SC(m) + 12) < 6)) inc(m, a);
    } else if (s === 2) {
      vel(m, a, -100);
      rc(m, 0x800F869C, a, 0, 128);
      m.sw(a + 2172, m.lw(a + 2172) << 2);
      m.sw(a + 2180, m.lw(a + 2180) << 2);
      if (!(m.lh(SC(m) + 12) < 20)) inc(m, a);
      if (rc(m, 0x800F921C, a, 2000, 20) === 0) m.call(E.snd3, a, bank(m, a), 29);
    } else if (s === 3) { if (end(m, a)) inc(m, a); }
    else if (s === 4) { if (rc(m, 0x800F8DA0, a) !== 0) { plan(m, 1); req(m, a, 2, 16); } }
    cnt(m, 12, 1);
  });
  // ---- 800FB364(a): sub 11 roar. Sound (24, 34) once per request (S+11); plan 0: 9628; plan 1: clip end -> sub 2;
  //      plan 3: 9C58
  P(0x800FB364, (m, a) => {
    if (!gate(m, a)) return;
    const S = SC(m);
    if (m.lbu(S + 11) === 0) { m.sb(S + 11, 1); m.call(E.snd2, a, bank(m, a), 24, 34); }
    const p = pl(m);
    if (p === 1) { if (end(m, a)) { plan(m, p); req(m, a, 2, 128); } }
    else if (p === 0) rc(m, 0x800F9628, a);
    else if (p === 3) rc(m, 0x800F9C58, a);
  });
  // ---- 800FB48C(a): sub 12 jump rise. Plan 1: 98AC; plan 6: A218
  P(0x800FB48C, (m, a) => {
    if (!gate(m, a)) return;
    const p = pl(m);
    if (p === 1) rc(m, 0x800F98AC, a); else if (p === 6) rc(m, 0x800FA218, a);
  });
  // ---- 800FB504(a): sub 13 side rise / backflip. Plan 4: 9DC4; plan 8: A5FC
  P(0x800FB504, (m, a) => {
    if (!gate(m, a)) return;
    const p = pl(m);
    if (p === 4) rc(m, 0x800F9DC4, a); else if (p === 8) rc(m, 0x800FA5FC, a);
  });
  // ---- 800FB57C(a): sub 14 jump fall, no clip gate (lead-in of B584). Plan 1: 99C0; plan 6: A39C
  P(0x800FB57C, (m, a) => {
    const p = pl(m);
    if (p === 1) rc(m, 0x800F99C0, a); else if (p === 6) rc(m, 0x800FA39C, a);
  });
  // ---- 800FB5D4(a): sub 15 side fall / backflip landing, no clip gate (lead-in of B5DC). Plan 4: 9EC8; plan 8: A820
  P(0x800FB5D4, (m, a) => {
    const p = pl(m);
    if (p === 4) rc(m, 0x800F9EC8, a); else if (p === 8) rc(m, 0x800FA820, a);
  });
  // ---- 800FB62C(a): sub 16 back-jump crouch: clip end -> sub 17
  P(0x800FB62C, (m, a) => { if (gate(m, a) && end(m, a)) req(m, a, 17, 16); });
  // ---- 800FB688(a): sub 17 back rise (plan 4), no clip gate (lead-in of B690)
  P(0x800FB688, (m, a) => { if (pl(m) === 4) rc(m, 0x800F9FE8, a); });
  // ---- 800FB6C0(a): sub 18 back fall (plan 4), no clip gate (lead-in of B6C8)
  P(0x800FB6C0, (m, a) => { if (pl(m) === 4) rc(m, 0x800FA0EC, a); });
  // ---- 800FB6F8: sub 19, empty
  P(0x800FB6F8, () => {});
  // ---- 800FB700(a): sub 20 dash: velocity 200, steer 128. Step 0: steer again; at the gate timer 200; step 1:
  //      < 4001 -> sub 21
  P(0x800FB700, (m, a) => {
    vel(m, a, -200);
    rc(m, 0x800F869C, a, 0, 128);
    const s = st(m, a);
    if (s === 0) {
      rc(m, 0x800F869C, a, 0, 128);
      if (gate(m, a)) { m.sh(SC(m) + 12, 200); inc(m, a); }
    } else if (s === 1) { if (dist(m, a) < 4001) req(m, a, 21, 32); }
  });
  // ---- 800FB7D0(a): sub 21 lunge: steer 64. Step 0: velocity 200; at the gate counter 0. Step 1: clip end, engage,
  //      else plan 1, sub 2. Hit (2700, 25) at counter 5 (sound 20) and 6
  P(0x800FB7D0, (m, a) => {
    rc(m, 0x800F869C, a, 0, 64);
    const s = st(m, a);
    if (s === 0) {
      vel(m, a, -200);
      if (gate(m, a)) { m.sh(SC(m) + 12, 0); inc(m, a); }
    } else if (s === 1) {
      if (end(m, a) && rc(m, 0x800F8DA0, a) !== 0) { plan(m, s); req(m, a, 2, 128); }
    }
    const c = m.lh(SC(m) + 12);
    if (c === 5) { m.call(E.snd3, a, bank(m, a), 20); rc(m, 0x800F921C, a, 2700, 25); }
    else if (c === 6) rc(m, 0x800F921C, a, 2700, 25);
    cnt(m, 12, 1);
  });
  // ---- 800FB92C(a): sub 22 grab reach: 2000 or farther and engage declines -> plan 1, sub 2; clip end -> sub 23
  P(0x800FB92C, (m, a) => {
    if (!gate(m, a)) return;
    if (!(dist(m, a) < 2000) && rc(m, 0x800F8DA0, a) !== 0) { plan(m, 1); req(m, a, 2, 128); }
    if (end(m, a)) req(m, a, 23, 16);
  });
  // ---- 800FB9D0(a): sub 23 grab hold and throw. 800809D8 every frame. Step 0: sound (24, 34), timer 0, grab flag,
  //      the player block 800A89B0 (80 bytes) saved to 800FCDAC, tracks mode 4. Step 1: the player pinned to the
  //      node (+364 -> +1336, +1340 + 1000, +1344), yaw = actor + 2048; timer 24: tracks 1; 44: 16; >= 57: sound 20,
  //      hit 50, step 2. Step 2: the player pushed 200 along his facing (8007D290), clip end: grab off, Y 0, engage
  //      else plan 1, sub 2. Every frame: player Y >= 0 -> 0, timer + 1
  P(0x800FB9D0, (m, a) => {
    if (!gate(m, a)) return;
    m.call(E.hitEnd, a);
    const s = st(m, a);
    if (s === 0) {
      m.call(E.snd2, a, bank(m, a), 24, 34);
      const S = SC(m);
      inc(m, a);
      m.sh(S + 12, 0); m.sb(S + 8, 1);
      const d = A(0x800FCDAC);
      for (let i = 0; i < 80; i += 4) m.sw(d + i, m.lw(PB + i));
      rc(m, 0x800F8A54, a, 4);
    }
    if (s === 0 || s === 1) {
      m.sw(PX, m.lw(m.lw(a + 364) + 1336));
      m.sw(PY, (m.lw(m.lw(a + 364) + 1340) + 1000) | 0);
      m.sw(PZ, m.lw(m.lw(a + 364) + 1344));
      m.sh(PYAW, (m.lhu(a + 454) + 2048) & 4095);
      if (m.lh(SC(m) + 12) === 24) rc(m, 0x800F8A54, a, 1);
      if (m.lh(SC(m) + 12) === 44) rc(m, 0x800F8A54, a, 16);
      if (!(m.lh(SC(m) + 12) < 57)) {
        inc(m, a);
        m.call(E.snd3, a, bank(m, a), 20);
        rc(m, 0x800F89E8, a, 50);
      }
    } else if (s === 2) {
      const sp = frame(m, 48);
      m.call(E.rotv, PROT, sp + 16, 200);
      m.sw(PY, (m.lw(m.lw(a + 364) + 1340) + 1000) | 0);
      m.sh(PYAW, (m.lhu(a + 454) + 2048) & 4095);
      if (m.call(E.push, PX, sp + 16, 0) === 0) {
        m.sw(PX, (m.lw(PX) + m.lw(sp + 16)) | 0); m.sw(PZ, (m.lw(PZ) + m.lw(sp + 24)) | 0);
      } else { m.sw(PX, m.lw(sp + 16)); m.sw(PZ, m.lw(sp + 24)); }
      m.pop(48 - 0x20);
      if (end(m, a)) {
        m.sb(SC(m) + 8, 0);
        m.sw(PY, 0);
        if (rc(m, 0x800F8DA0, a) !== 0) { plan(m, 1); req(m, a, 2, 128); }
      }
    }
    if (!(m.lw(PY) < 0)) m.sw(PY, 0);
    cnt(m, 12, 1);
  });

  // ---- 800FBCCC(a): the hit (lead-in of BCD4, scratch in v0). Ignored in plan 4. By sub (table 0x800F801C, sub -
  //      3): 3 / 4 take damage; 5, 6, 9, 10, 12..18 ignore it; the rest first test the counter-dodge: r = rand % 100,
  //      weapon id 4 and r < 60, or above 4 and r < 20 -> plan 7, +2146 = 2, sub 9, no damage. Sub 23 skips the
  //      damage. Health -= each queued damage; the flag loop reads +806 of the first hit only and sets +804 = -1.
  //      Health < 1: drop (8008063C), plan 5, sub 8. Weapon id 0..3 (lh at lw(0x800A8970), the equipped slot; not
  //      the player state): counter S+10 + 1, at 6 the evade choice, plan 4. Else counter + 2, sub 7 when 6 or the
  //      flag; at 6 plan 4. Counter 0 after plan 4
  P(0x800FBCCC, (m, a) => {
    if (pl(m) === 4) return;
    const sub = s16(m.lhu(a + 792) - 3);
    const T = 'DDRRCCRRCRRRRRRR';
    const k = (sub >>> 0) < 16 ? T[sub] : 'C';
    if (k === 'R') return;
    let fl = 0;
    if (k === 'C') {
      const r = m.call(E.rand) % 100;
      const ps = m.lh(m.lw(0x800A8970));
      if ((ps === 4 && (r & 255) < 60) || (ps >= 4 && (r & 255) < 20)) {
        plan(m, 7);
        m.sh(a + 2146, 2);
        req(m, a, 9, 2);
        return;
      }
      fl = r;
    }
    if (m.lh(a + 792) !== 23) {
      const n = m.lh(a + 804);
      for (let i = 0; i <= n; i++) m.sh(a + 798, m.lhu(a + 798) - m.lhu(a + 816 + 2 * i));
      fl = 0;
      if (m.lh(a + 804) > 0) {
        if (m.lbu(a + 806) === 0) fl = 1;
        m.sh(a + 804, -1);
      }
      if (!(m.lh(a + 798) > 0)) {
        m.call(E.die, a, m.lh(a + 2128));
        plan(m, 5);
        req(m, a, 8, 128);
        return;
      }
    }
    const ps = m.lh(m.lw(0x800A8970));
    if (ps < 4 && ps >= 0) {
      cnt8(m, 1);
      if (m.lbu(SC(m) + 10) < 6) return;
      rc(m, 0x800F941C, a);
    } else {
      cnt8(m, 2);
      if (!(m.lbu(SC(m) + 10) < 6) || (fl & 255) !== 0) req(m, a, 7, 32);
    }
    const S = SC(m);
    if (m.lbu(S + 10) < 6) return;
    m.sb(S + 1, 4);
    m.sb(SC(m) + 10, 0);
  });
  const cnt8 = (m, d) => { const S = SC(m); m.sb(S + 10, m.lbu(S + 10) + d); };
  // ---- 800FBF94(a): hit flag cleared, the hit, +804 = -1, 80081E94
  P(0x800FBF94, (m, a) => {
    m.sw(a + F, m.lw(a + F) & -17);
    rc(m, 0x800FBCCC, a);
    m.sh(a + 804, -1);
    m.call(E.hitFx, a);
  });
  // ---- 800FBFD8(o, n): no caller and no table entry (kept as read): when (n - 1) / 20 (unsigned) is 5,
  //      o+70 += the halfword at (800AB828)+868; returns 0
  P(0x800FBFD8, (m, o, n) => {
    if (Math.floor(((n - 1) >>> 0) / 20) === 5) m.sh(o + 70, m.lhu(o + 70) + m.lhu(m.lw(0x800AB828) + 868));
    return 0;
  });
  // ---- 800FC01C(a): first tick (while S+2 is 0), its body once (S+3): 80074350, tracks stopped, +792 = +2142 (the
  //      spawn clip as the state), plan 0. Returns 0
  P(0x800FC01C, fr(32, (m, a) => {
    if (m.lbu(SC(m) + 3) === 0) {
      m.call(0x80074350, a);
      rc(m, 0x800F8A54, a, 0);
      m.sh(a + 792, m.lhu(a + 2142));
      m.sb(SC(m) + 1, 0);
      const S = SC(m);
      m.sb(S + 3, m.lbu(S + 3) + 1);
    }
    return 0;
  }));
  // ---- modes (table 0x800FC888): 0 leaf (+790 = 1, returns 1); 1..3 dispatch the body table 0x800FC828 by +792;
  //      4 empty
  P(0x800FC098, (m, a) => { m.sh(a + 790, 1); return 1; });
  const body = (m, a) => { jt(m, m.lw((A(0x800FC828) + 4 * m.lh(a + 792)) | 0), a); };
  P(0x800FC0A4, fr(24, body));
  P(0x800FC0E0, fr(24, body));
  P(0x800FC11C, fr(24, body));
  P(0x800FC158, () => {});
  // ---- 800FC160(info, a): init: the two data pointers, +2150 = 800832D0(a, 0), the type's handler 0x800FC714, the
  //      slot's bytes +2..+11 cleared (not the plan)
  P(0x800FC160, fr(32, (m, info, a) => {
    m.sw(a + 2112, A(0x800FC620));
    const b = m.lbu(a + 788);
    m.sw(a + 2116, A(0x800FC818));
    m.sh(a + 2150, m.call(E.stat, a, 0));
    m.sw((0x800B87F0 + m.lw(info) * 4) | 0, A(0x800FC714));
    const s = (A(0x800FC89C) + b * 28) >>> 0;
    for (const o of [3, 2, 4, 5, 6, 7, 8, 9, 10, 11]) m.sb(s + o, 0);
  }));
  // ---- 800FC220(a): the tick. Slot by +788 into 800FC8F0; S+16 counts the track's wraps (S+20 compared lh against
  //      lhu, as the code), S+20 = the frame; S+2 == 0 -> C01C; the mode; player HP < 1 -> plan 3, sub 11; the hit:
  //      sound 22, BF94, 800809D8; grab flag set outside sub 23 -> flag 0 and the player block restored; health < 1
  //      outside sub 8 -> plan 5, sub 8
  P(0x800FC220, fr(32, (m, a) => {
    const S = (A(0x800FC89C) + m.lbu(a + 788) * 28) >>> 0;
    m.sw(A(0x800FC8F0), S);
    if (m.lhu(m.lw(a + 472) + 20) < m.lh(S + 20)) m.sh(S + 16, 0);
    else {
      m.sh(S + 18, m.lhu(S + 16));
      if (m.lh(S + 20) !== m.lhu(m.lw(a + 472) + 20)) m.sh(S + 16, m.lhu(S + 16) + 1);
    }
    const U = SC(m);
    m.sh(U + 20, m.lhu(m.lw(a + 472) + 20));
    if (m.lbu(U + 2) === 0) rc(m, 0x800FC01C, a);
    jt(m, m.lw((A(0x800FC888) + 4 * m.lh(a + 790)) | 0), a);
    if (!(m.lh(0x800A8974) > 0)) {
      const V = SC(m);
      if (m.lbu(V + 1) !== 3) { m.sb(V + 1, 3); req(m, a, 11, 128); }
    }
    if (m.lw(a + F) & 16) { m.call(E.snd3, a, bank(m, a), 22); rc(m, 0x800FBF94, a); m.call(E.hitEnd, a); }
    const W = SC(m);
    if (m.lbu(W + 8) !== 0 && m.lh(a + 792) !== 23) {
      m.sb(W + 8, 0);
      const s = A(0x800FCDAC);
      for (let i = 0; i < 80; i += 4) m.sw(PB + i, m.lw(s + i));
    }
    if (!(m.lh(a + 798) > 0) && m.lh(a + 792) !== 8) { plan(m, 5); req(m, a, 8, 128); }
  }));

  const api = { PORT, setBank(off) { OFF = off; }, bank: () => OFF };
  if (typeof module !== 'undefined') module.exports = api; else self.PORT21 = api;
})();
