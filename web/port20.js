// Record 0x20 (the agile jumping hunter: notes/enemies/20.md; placed only in the stage 17 room 2 arena, id 244), ported
// from the game's MIPS function by function (the zombie.js / port16.js / port1c.js method).
//
// Works on PSX-shaped memory through zombie.js's zMem. Checked by shadow testing (tools/vm/rshadow.js, PORT=port20.js).
// Record-local addresses are bank-0 addresses through A(). Data tables the code reads hold pointers that are already
// relocated in RAM, so their values are used as read.
// Source: re-decomp/decomp/enemprog/enem20.c, with every width, sign and immediate checked against the disassembly of
// the record image (scratchpad r20f.dis). 81F8 / 82D4 / 84A8 / 85BC / 8840 / 8AA8 / 8AEC / 8B50 are instruction-for-
// instruction record 0x1C's 88C0 / 899C / 8EAC / 8FC0 / 8440 / 9420 / 9464 / 9940 (port1c.js).
// Lead-ins (work before the prologue, then a body that takes a value in a register and has no other caller): 8004
// (wall count / list in v0 / v1 -> 8010), 8BD0 (scratch in t0 -> 8BD8), AA24 (scratch in v0 -> AA2C) and the table
// entries A704 / A73C / A7D0 / A808 (-> A70C / A744 / A7D8 / A810). Only the lead-ins are hooked.
// Read as the code does: 915C passes 81F8 a lead of 5 and hands the wall index on to 9000 (Ghidra drops both); the hit
// handler's flag loop looks at +806 of the first hit only; 8E84's rand % 100 < 0 (-> 4) fires when rand is negative
// (BIOS rand x the frame counter wraps after a long session; forced with seed 1, counter 0x7FFFFFFF: -16838 -> -38).
// The per-actor scratch slot S (0x18 bytes at 0x800FB448 + 0x18 * slot, current one in 0x800FB478):
//   +1 b plan, +2 b checked by the tick (0 -> stub ACC0), +4 b lunge flag, +6 b strafe side, +7 b hit counter,
//   +8 b leap flag, +9 b roar sound played, +10 h timer / vertical speed, +12 h counter, +14 h loop count, +16 h previous,
//   +18 h last frame.
(function () {
  let OFF = 0;
  const A = x => (x + OFF) >>> 0;
  const s16 = x => (x << 16) >> 16;
  const PORT = {};
  const P = (a, f) => { PORT[a.toString(16)] = f; return f; };
  const rc = (m, a, ...x) => { const f = PORT[a.toString(16)]; return f ? f(m, ...x) : m.call(A(a), ...x); };
  const jt = (m, fn, ...x) => { const f = PORT[((fn >>> 0) - OFF >>> 0).toString(16)]; return f ? f(m, ...x) : m.call(fn >>> 0, ...x); };
  const E = { rotv: 0x8006FE90, side: 0x8007C740, rand: 0x80011558, foot: 0x80081B74, snd: 0x80081010,
    atk: 0x8008566C, atk2: 0x80084D44, die: 0x8008063C, hitFx: 0x80081E94, hitEnd: 0x800809D8, stat: 0x800832D0 };
  const PX = 0x800A89C8, PY = 0x800A89CC, PZ = 0x800A89D0, PROT = 0x800A89F4, PYAW = 0x800A89F6, F = 800;
  const SC = m => m.lw(A(0x800FB478));
  const dist = (m, a) => m.lw(a + 2152) >>> 0;
  const req = (m, a, sub, t) => rc(m, 0x800F8C48, a, sub, t);
  const plan = (m, v) => m.sb(SC(m) + 1, v);
  const st = (m, a) => m.lh(a + 796);
  const inc = (m, a) => m.sh(a + 796, m.lhu(a + 796) + 1);
  const gate = (m, a) => { const t = m.lw(a + 472); return !(m.lhu(t + 22) < m.lhu(t + 20)); };
  const vel = (m, a, s) => m.call(E.rotv, a + 452, a + 2172, s);
  const sgn = v => v === 0 ? -1 : v === -2147483648 ? 1 : (v < 0 ? -1 : 1);

  // ---- 800F8004(p, q): first wall of list 1 (16-byte records at 800B63DC, count byte 800B63D8) that p->q crosses
  //      from its front side, -1 if none (lead-in of 8010). The wall's ends go to the frame (sp+16 / sp+32) and
  //      8007C740 does the four side tests; sign = v / |v| (0 -> -1)
  P(0x800F8004, (m, p, q) => {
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
  // ---- 800F81F8(a, k): wall crossed by a step of k x 1000 along the facing
  P(0x800F81F8, (m, a, k) => {
    const sp = m.push(48);
    m.call(E.rotv, a + 452, sp + 16, -100);
    const f = o => Math.imul(Math.imul(m.lw(sp + o), 10), k);
    const x = (f(16) + m.lw(a + 408)) | 0, y = (f(20) + m.lw(a + 412)) | 0, z = (f(24) + m.lw(a + 416)) | 0;
    m.sw(sp + 16, x); m.sw(sp + 20, y); m.sw(sp + 24, z);
    const r = rc(m, 0x800F8004, a + 408, sp + 16);
    m.pop(48);
    return r;
  });
  // ---- 800F82D4(k): walls k x 1000 to the player's two sides (bit 1: +1024 side, bit 0: +3072 side); the player's
  //      yaw is swung and restored
  P(0x800F82D4, (m, k) => {
    const sp = m.push(56);
    const y0 = m.lhu(PYAW);
    const probe = () => {
      m.call(E.rotv, PROT, sp + 16, -100);
      const f = o => Math.imul(Math.imul(m.lw(sp + o), 10), k);
      const x = (f(16) + m.lw(PX)) | 0, y = (f(20) + m.lw(PY)) | 0, z = (f(24) + m.lw(PZ)) | 0;
      m.sw(sp + 16, x); m.sw(sp + 20, y); m.sw(sp + 24, z);
      return rc(m, 0x800F8004, PX, sp + 16);
    };
    m.sh(PYAW, (y0 + 1024) & 4095);
    const l = probe();
    m.sh(PYAW, (m.lhu(PYAW) + 2048) & 4095);
    const r = probe();
    m.sh(PYAW, y0);
    m.pop(56);
    return ((l !== -1 ? 1 : 0) << 1) | (r !== -1 ? 1 : 0);
  });
  // ---- 800F84A8(a, w): the player is inside the actor's +-w cone (two points 100 out at yaw - w and yaw + w)
  P(0x800F84A8, (m, a, w) => {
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
  // ---- 800F85BC(a, k, t): outside the +-113 cone, turn t toward the player (led k x 1000 along his facing).
  //      Returns the turn (sign-extended), 0 when inside the cone
  P(0x800F85BC, (m, a, k, t) => {
    const sp = m.push(72);
    if (k === 0) { m.sw(sp + 16, m.lw(PX)); m.sw(sp + 20, m.lw(PY)); m.sw(sp + 24, m.lw(PZ)); }
    else {
      m.call(E.rotv, PROT, sp + 16, -100);
      m.sw(sp + 16, (Math.imul(Math.imul(m.lw(sp + 16), 10), k) + m.lw(PX)) | 0);
      m.sw(sp + 24, (Math.imul(Math.imul(m.lw(sp + 24), 10), k) + m.lw(PZ)) | 0);
    }
    let r = 0;
    if (rc(m, 0x800F84A8, a, 113) === 0) {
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
  // ---- 800F8714(a, w): the actor is inside the player's rear cone (player yaw + 2048 -+ w; two points 100 out)
  P(0x800F8714, (m, a, w) => {
    const sp = m.push(80);
    m.sh(sp + 48, m.lhu(PROT));
    m.sh(sp + 50, (m.lhu(PYAW) + 2048 - w) & 4095);
    m.sh(sp + 52, m.lhu(PROT + 4));
    m.call(E.rotv, sp + 48, sp + 32, -100);
    m.sw(sp + 32, (m.lw(sp + 32) + m.lw(PX)) | 0);
    m.sw(sp + 40, (m.lw(sp + 40) + m.lw(PZ)) | 0);
    m.sh(sp + 50, m.lhu(sp + 50) + (w << 1));
    m.call(E.rotv, sp + 48, sp + 16, -100);
    m.sw(sp + 16, (m.lw(sp + 16) + m.lw(PX)) | 0);
    m.sw(sp + 24, (m.lw(sp + 24) + m.lw(PZ)) | 0);
    let r = 0;
    if (m.call(E.side, PX, sp + 32, m.lw(a + 408), m.lw(a + 416)) > 0 &&
        m.call(E.side, PX, sp + 16, m.lw(a + 408), m.lw(a + 416)) < 0) r = 1;
    m.pop(80);
    return r;
  });
  // ---- 800F8840(a): which side of the player's facing line the actor is on: 0 on it, 1 / 2
  P(0x800F8840, (m, a) => {
    const sp = m.push(48);
    m.call(E.rotv, PROT, sp + 16, -100);
    m.sw(sp + 16, (m.lw(sp + 16) + m.lw(PX)) | 0);
    m.sw(sp + 20, (m.lw(sp + 20) + m.lw(PY)) | 0);
    m.sw(sp + 24, (m.lw(sp + 24) + m.lw(PZ)) | 0);
    const r = m.call(E.side, PX, sp + 16, m.lw(a + 408), m.lw(a + 416));
    m.pop(48);
    return r === 0 ? 0 : (r > 0 ? 1 : 2);
  });
  // ---- 800F88E4(a, k, t): 85BC with the player's yaw swung 1024 away from a walled side (or, neither walled, away
  //      from the actor's side): aims beside the player. The 8 bytes at 800A89F4 are saved and restored
  P(0x800F88E4, (m, a, k, t) => {
    const s0 = m.lw(PROT), s1 = m.lw(PROT + 4);
    const w = rc(m, 0x800F82D4, 1);
    let y = null;
    if (w === 1) y = m.lhu(PYAW) - 1024;
    else if (w === 0) y = rc(m, 0x800F8840, a) < 2 ? m.lhu(PYAW) + 1024 : m.lhu(PYAW) - 1024;
    else if (w === 2) y = m.lhu(PYAW) + 1024;
    if (y !== null) m.sh(PYAW, y);
    rc(m, 0x800F85BC, a, k, t);
    m.sw(PROT, s0); m.sw(PROT + 4, s1);
    return 0;
  });
  // ---- 800F8A08(a): 0 when the player and the actor face each other (|dyaw| - 1649 in [0, 799)), else 1
  P(0x800F8A08, (m, a) => {
    let d = (m.lh(PYAW) - m.lh(a + 454)) | 0;
    if (d < 0) d = -d;
    return ((d - 1649) & 0xFFFF) < 799 ? 0 : 1;
  });
  // ---- 800F8A3C(a, p): the hit lands (damage type 6, parameter p in 800FB1E8) when the player can be hurt
  P(0x800F8A3C, (m, a, p) => {
    if (m.lw(0x800B7F6C) === 1 && m.lw(0x800B87C8) === 0 && m.lw(0x800A3040) === 0) {
      m.sh(A(0x800FB1E8), p);
      m.call(E.atk, a, 6, 0);
      m.call(E.atk2, a);
    }
  });
  // ---- 800F8AA8(a, v): every animation track: +13 = v, +16 = 0
  P(0x800F8AA8, (m, a, v) => {
    const n = m.lw(a + 464);
    for (let i = 0; i < n; i++) { const t = m.lw(a + 468 + 4 * i); m.sb(t + 13, v); m.sh(t + 16, 0); }
  });
  // ---- 800F8AEC(a, i, j): the end flag (bit 31) of key j from track i's end (or start when playing backward)
  P(0x800F8AEC, (m, a, i, j) => {
    const t = m.lw((a + 468 + i * 4) | 0), k = (m.lw(m.lw(a + 2188) + 8) + 4) | 0;
    if (m.lb(t + 13) >= 0) return m.lw((k + m.lhu(t + 22) * 4 + j * 4) | 0) >>> 31;
    return m.lw((k + m.lhu(t + 20) * 4 - j * 4) | 0) >>> 31;
  });
  // ---- 800F8B50(a, d): raise by d (the shadow box +176 too)
  P(0x800F8B50, (m, a, d) => {
    const q = m.lw(a + 2236);
    m.sw(q + 176, (m.lw(q + 176) - d) | 0);
    m.sw(a + 2176, 0);
    m.sw(a + 412, (m.lw(a + 412) - d) | 0);
  });
  // ---- 800F8B7C(a): 1 while the shadow box is below 0, else land (y, box, fall speed 0, landing sound 11 / 11) and 0
  P(0x800F8B7C, (m, a) => {
    if (m.lw(m.lw(a + 2236) + 176) < 0) return 1;
    m.sw(a + 412, 0); m.sw(m.lw(a + 2236) + 176, 0); m.sw(a + 2176, 0);
    m.call(E.foot, a, 11, 11);
    return 0;
  });
  // ---- 800F8BD0(a, x, y, run): footstep when the loop count (S+14) just became x or y: (0, 14) walking, (2, 15)
  //      running (lead-in of 8BD8, scratch in t0)
  P(0x800F8BD0, (m, a, x, y, run) => {
    const S = SC(m), c = m.lh(S + 14);
    if (!((c === x && m.lh(S + 16) !== c) || (c === y && m.lh(S + 16) !== y))) return;
    if (run === 0) m.call(E.foot, a, 0, 14); else m.call(E.foot, a, 2, 15);
  });
  // ---- 800F8C48(a, sub, t): request a sub-state (S+14 cleared)
  P(0x800F8C48, (m, a, sub, t) => {
    m.sh(SC(m) + 14, 0);
    const f = m.lw(a + F);
    m.sb(a, 1);
    m.sh(a + 794, sub); m.sh(a + 2144, sub); m.sh(a + 2140, 1); m.sw(a + 2224, t);
    m.sw(a + F, f & 0xFFFF7FF3);
  });
  // ---- 800F8C88(a): attack chosen: plan 2, sub 4 (r % 100 < 50) or 3
  P(0x800F8C88, (m, a) => {
    const r = m.call(E.rand);
    const sub = (r % 100) < 50 ? 4 : 3;
    plan(m, 2);
    req(m, a, sub, 64);
  });
  // ---- 800F8D0C(a): engage. 0 when it attacked; 4 outside the +-113 cone, 3 unreachable, 2 not facing, 1 >= 2000
  P(0x800F8D0C, (m, a) => {
    if (rc(m, 0x800F84A8, a, 113) === 0) return 4;
    if (!(m.lw(a + F) & 64)) return 3;
    if (rc(m, 0x800F8A08, a) !== 0) return 2;
    if (!(dist(m, a) < 2000)) return 1;
    rc(m, 0x800F8C88, a);
    return 0;
  });
  // ---- 800F8D80(a): mid range (running only). >= 8000 -> 4 (lunge flag 0); (5000, 8000): 60 % -> 6, else lunge
  //      flag 1 and sub 5 (0); <= 5000 -> 5
  P(0x800F8D80, (m, a) => {
    if (rc(m, 0x800F84A8, a, 113) === 0) return 7;
    if (rc(m, 0x800F8A08, a) !== 0) return 1;
    if (!(m.lw(a + F) & 64)) return 2;
    if (m.lh(a + 792) !== 2) return 3;
    const d = dist(m, a);
    if (!(d < 8000)) { m.sb(SC(m) + 4, 0); return 4; }
    if (d < 5001) return 5;
    const r = m.call(E.rand);
    if ((r % 100) < 60) return 6;
    m.sb(SC(m) + 4, 1);
    req(m, a, 5, 32);
    return 0;
  });
  // ---- 800F8E84(a): close range, only after 8D80 said 5. >= 3000 -> 2 (leap flag 0); (2500, 3000): leap flag 1,
  //      plan 6, sub 5 (0); <= 2500 -> 3
  P(0x800F8E84, (m, a) => {
    if (rc(m, 0x800F8D80, a) !== 5) return 1;
    const d = dist(m, a);
    if (!(d < 3000)) { m.sb(SC(m) + 8, 0); return 2; }
    if (d < 2501) return 3;
    const r = m.call(E.rand);
    if ((r % 100) < 0) return 4;
    m.sb(SC(m) + 8, 1);
    plan(m, 6);
    req(m, a, 5, 32);
    return 0;
  });
  // ---- 800F8F5C(a, range, p): melee hit: reachable, facing, closer than range (unsigned) and in the +-113 cone
  P(0x800F8F5C, (m, a, range, p) => {
    if (!(m.lw(a + F) & 64)) return 1;
    if (rc(m, 0x800F8A08, a) !== 0) return 2;
    if (!(dist(m, a) < (range >>> 0))) return 3;
    if (rc(m, 0x800F84A8, a, 113) === 0) return 4;
    rc(m, 0x800F8A3C, a, s16(p));
    return 0;
  });
  // ---- 800F9000(a, w): strafe setup. Both player sides walled: sub 6 (w == -1) or 14, returns 1. Else the side
  //      (S+6: 1 / 2, left alone when the actor's side is out of range), sub 2 (t = 2), returns 0
  P(0x800F9000, (m, a, w) => {
    const v = rc(m, 0x800F82D4, 1);
    let side = -1;
    if (v === 1) side = 2;
    else if (v === 2) side = 1;
    else if (v !== 0) { req(m, a, w !== -1 ? 14 : 6, 32); return 1; }
    else {
      const s = rc(m, 0x800F8840, a);
      if (s === 1) side = rc(m, 0x800F8A08, a) === 0 ? 1 : 2;
      else if (s === 0) side = (m.call(E.rand) & 1) === 0 ? 2 : 1;
      else if (s === 2) side = rc(m, 0x800F8A08, a) !== 0 ? 1 : 2;
    }
    if (side !== -1) m.sb(SC(m) + 6, side);
    req(m, a, 2, 2);
    return 0;
  });
  // ---- 800F915C(a): evade choice. r = rand % 100; the wall 5000 ahead: none -> r < 30 side jump (6); a wall ->
  //      r < 60 back jump (14); otherwise strafe (9000 with the wall index)
  P(0x800F915C, (m, a) => {
    const r = m.call(E.rand) % 100;
    const w = rc(m, 0x800F81F8, a, 5);
    if (w === -1) { if (r < 30) req(m, a, 6, 32); else rc(m, 0x800F9000, a, w); }
    else { if (r < 60) req(m, a, 14, 32); else rc(m, 0x800F9000, a, w); }
    return 0;
  });
  // ---- 800F9214(a): reachable -> sub 2 (1), else sub 1 (0)
  P(0x800F9214, (m, a) => {
    if (m.lw(a + F) & 64) { req(m, a, 2, 16); return 1; }
    req(m, a, 1, 16);
    return 0;
  });
  // ---- 800F9260(a): reachable -> roar (sub 9)
  P(0x800F9260, (m, a) => { if (m.lw(a + F) & 64) req(m, a, 9, 128); });
  // ---- 800F9294(a): roar end -> plan 1, sub 2
  P(0x800F9294, (m, a) => {
    if (rc(m, 0x800F8AEC, a, 1, 1) !== 0) { plan(m, 1); req(m, a, 2, 128); }
  });
  // ---- 800F92E4(a): stand: wait rand % 20 + 20 frames, then engage, else 9214
  P(0x800F92E4, (m, a) => {
    const s = st(m, a);
    if (s === 0) {
      const r = m.call(E.rand);
      m.sh(SC(m) + 10, (r % 20) + 20);
      inc(m, a);
    } else if (s !== 1 && s !== 2) return;
    if (s !== 2) {
      const S = SC(m), v = (m.lhu(S + 10) - 1) & 0xFFFF;
      m.sh(S + 10, v);
      if (s16(v) !== -1) return;
      inc(m, a);
    }
    if (rc(m, 0x800F8D0C, a) !== 0) rc(m, 0x800F9214, a);
  });
  // ---- 800F93EC(a): walk (velocity 80): unless mid range or engage acts, steer beside the player when behind him
  //      (+-910 rear cone; 88E4) or at him led 6000 (85BC), turn 32; reachable -> sub 2
  P(0x800F93EC, (m, a) => {
    vel(m, a, -80);
    if (rc(m, 0x800F8D80, a) === 0) return;
    if (rc(m, 0x800F8D0C, a) === 0) return;
    if (rc(m, 0x800F8714, a, 910) === 0) rc(m, 0x800F85BC, a, 6, 32);
    else rc(m, 0x800F88E4, a, 6, 32);
    if (m.lw(a + F) & 64) req(m, a, 2, 128);
  });
  // ---- 800F948C(a): run (velocity 180): unless mid range, close or engage acts, steer at the player (128);
  //      unreachable -> sub 1
  P(0x800F948C, (m, a) => {
    vel(m, a, -180);
    if (rc(m, 0x800F8D80, a) === 0) return;
    if (rc(m, 0x800F8E84, a) === 0) return;
    if (rc(m, 0x800F8D0C, a) === 0) return;
    rc(m, 0x800F85BC, a, 0, 128);
    if (!(m.lw(a + F) & 64)) req(m, a, 1, 16);
  });
  // ---- rise (forward 9518 / side 9944 / back 9B68): velocity, then speed 400 - 50 a frame until <= 0, then the fall
  const rise = (m, a, next) => {
    const s = st(m, a);
    if (s === 2) { req(m, a, next, 0); return; }
    if (s === 0) { m.sh(SC(m) + 10, 400); inc(m, a); }
    else if (s !== 1) return;
    rc(m, 0x800F8B50, a, m.lh(SC(m) + 10));
    const S = SC(m), v = (m.lhu(S + 10) - 50) & 0xFFFF;
    m.sh(S + 10, v);
    if (!((v << 16) > 0)) inc(m, a);
  };
  const x4 = (m, a) => { m.sw(a + 2180, m.lw(a + 2180) << 2); m.sw(a + 2172, m.lw(a + 2172) << 2); };
  // ---- 800F9518(a): forward jump rise: forward 480, steer 128 -> sub 12
  P(0x800F9518, (m, a) => {
    vel(m, a, -120);
    rc(m, 0x800F85BC, a, 0, 128);
    x4(m, a);
    rise(m, a, 12);
  });
  // ---- 800F962C(a): forward jump fall: forward 360, speed 400 + 50 a frame until landing; clip end; engage else
  //      sub 2. Counter S+12: 5 -> sound 4, from 5 on hit (2300, 15)
  P(0x800F962C, (m, a) => {
    const s = st(m, a);
    let fall = false;
    if (s === 0) { const S = SC(m); m.sh(S + 10, 400); m.sh(S + 12, 0); inc(m, a); fall = true; }
    else if (s === 1) fall = true;
    else if (s === 2) { if (rc(m, 0x800F8AEC, a, 1, 1) !== 0) inc(m, a); }
    else if (s === 3) { if (rc(m, 0x800F8D0C, a) !== 0) req(m, a, 2, 128); }
    if (fall) {
      vel(m, a, -120);
      m.sw(a + 2172, Math.imul(m.lw(a + 2172), 3));
      m.sw(a + 2180, Math.imul(m.lw(a + 2180), 3));
      rc(m, 0x800F8B50, a, -m.lh(SC(m) + 10) | 0);
      const S = SC(m);
      m.sh(S + 10, m.lhu(S + 10) + 50);
      if (rc(m, 0x800F8B7C, a) === 0) inc(m, a);
    }
    if (m.lh(SC(m) + 12) === 5) m.call(E.snd, a, 4);
    if (!(m.lh(SC(m) + 12) < 5)) rc(m, 0x800F8F5C, a, 2300, 15);
    const S = SC(m);
    m.sh(S + 12, m.lhu(S + 12) + 1);
  });
  P(0x800F97D8, () => {});
  // ---- 800F97E0(a): strafe (plan 4 in sub 2). Step 0: yaw +-512 by S+6, timer rand % 10 + 10. Step 1: a wall 1000
  //      ahead, unreachable or the timer out -> step 0, side 0, timer 0, plan 1. Velocity facing x 400 throughout
  P(0x800F97E0, (m, a) => {
    const s = st(m, a);
    if (s === 0) {
      m.sh(a + 454, m.lbu(SC(m) + 6) === 1 ? m.lhu(a + 454) + 512 : m.lhu(a + 454) - 512);
      const r = m.call(E.rand);
      m.sh(SC(m) + 10, (r % 10) + 10);
      inc(m, a);
    }
    if (s === 0 || s === 1) {
      let reset = true;
      if (rc(m, 0x800F81F8, a, 1) < 0 && (m.lw(a + F) & 64)) {
        const S = SC(m), v = (m.lhu(S + 10) - 1) & 0xFFFF;
        m.sh(S + 10, v);
        reset = s16(v) === -1;
      }
      if (reset) {
        const S = SC(m);
        m.sh(a + 796, 0); m.sb(S + 6, 0); m.sh(S + 10, 0); m.sb(SC(m) + 1, 1);
      }
    }
    vel(m, a, -100);
    m.sw(a + 2172, m.lw(a + 2172) << 2);
    m.sw(a + 2180, m.lw(a + 2180) << 2);
  });
  // ---- 800F9944(a): side jump rise: forward 400 -> sub 13
  P(0x800F9944, (m, a) => { vel(m, a, -100); x4(m, a); rise(m, a, 13); });
  // ---- fall (side 9A48 / back 9C6C): speed 400 + 50 until landing, clip end, engage; step 3 -> sub 2 (9C6C plan 1)
  const fall = (m, a, back) => {
    const s = st(m, a);
    if (s === 3) { if (back) plan(m, 1); req(m, a, 2, 128); return; }
    if (s === 0) { m.sh(SC(m) + 10, 400); inc(m, a); }
    else if (s !== 1 && s !== 2) return;
    if (s !== 2) {
      rc(m, 0x800F8B50, a, -m.lh(SC(m) + 10) | 0);
      const S = SC(m);
      m.sh(S + 10, m.lhu(S + 10) + 50);
      if (rc(m, 0x800F8B7C, a) === 0) inc(m, a);
    }
    if (rc(m, 0x800F8AEC, a, 1, 1) === 0) return;
    if (rc(m, 0x800F8D0C, a) === 0) return;
    inc(m, a);
  };
  // ---- 800F9A48(a): side jump fall
  P(0x800F9A48, (m, a) => fall(m, a, false));
  // ---- 800F9B68(a): back jump rise: backward 400 -> sub 16
  P(0x800F9B68, (m, a) => { vel(m, a, 100); x4(m, a); rise(m, a, 16); });
  // ---- 800F9C6C(a): back jump fall
  P(0x800F9C6C, (m, a) => fall(m, a, true));
  // ---- 800F9D98(a): death turn (plan 5 in sub 1): velocity 80; facing the player (85BC 0) -> sub 9
  P(0x800F9D98, (m, a) => {
    vel(m, a, -80);
    if (st(m, a) === 0 && rc(m, 0x800F85BC, a, 0, 128) === 0) req(m, a, 9, 128);
  });
  // ---- 800F9DF8(a): death end: at clip end, tracks stopped, flags |= 7, the corpse transform (+2652.., +2696..).
  //      Those are past the 0x8C4-byte actor: the NEXT actor's +0x198 / +0x1C4 (in 17/2 the 0x21 hunter is moved onto
  //      the dead one's spot; a retail bug, kept: UNUSED.md "Retail bugs")
  P(0x800F9DF8, (m, a) => {
    if (rc(m, 0x800F8AEC, a, 1, 1) === 0) return;
    inc(m, a);
    rc(m, 0x800F8AA8, a, 0);
    m.sw(a + F, m.lw(a + F) | 7);
    m.sw(a + 2652, m.lw(a + 408)); m.sw(a + 2656, m.lw(a + 412)); m.sw(a + 2660, m.lw(a + 416));
    m.sh(a + 2696, m.lhu(a + 452)); m.sh(a + 2698, m.lhu(a + 454)); m.sh(a + 2700, m.lhu(a + 456));
  });

  // ---- sub-state bodies (table 0x800FB3E4)
  // ---- 800F9E7C(a): sub 0 stand. Plan 0: 9260; plan 2 -> 1; plan 1: 92E4
  P(0x800F9E7C, (m, a) => {
    if (!gate(m, a)) return;
    const S = SC(m), p = m.lbu(S + 1);
    if (p === 0) rc(m, 0x800F9260, a);
    else if (p === 1) rc(m, 0x800F92E4, a);
    else if (p === 2) { m.sb(S + 1, 1); rc(m, 0x800F92E4, a); }
  });
  // ---- 800F9F14(a): sub 1 walk. Footstep (3, 7); plan 1: 93EC; plan 5: 9D98
  P(0x800F9F14, (m, a) => {
    if (!gate(m, a)) return;
    rc(m, 0x800F8BD0, a, 3, 7, 0);
    const p = m.lbu(SC(m) + 1);
    if (p === 1) rc(m, 0x800F93EC, a);
    else if (p === 5) rc(m, 0x800F9D98, a);
  });
  // ---- 800F9FA4(a): sub 2 run. Footstep (4, 8); plan 2 -> 1; plan 1: 948C; plan 4: 97E0
  P(0x800F9FA4, (m, a) => {
    if (!gate(m, a)) return;
    rc(m, 0x800F8BD0, a, 4, 8, 1);
    const S = SC(m), p = m.lbu(S + 1);
    if (p === 2) { m.sb(S + 1, 1); rc(m, 0x800F948C, a); }
    else if (p === 1) rc(m, 0x800F948C, a);
    else if (p === 4) rc(m, 0x800F97E0, a);
  });
  // ---- 800FA058(a): sub 3 attack A. Timer S+10 from 0; from 17 on hit (2200, 20), at 17 sound 4; clip end -> plan 1,
  //      sub 0
  P(0x800FA058, (m, a) => {
    if (!gate(m, a)) return;
    const s = st(m, a);
    if (s === 0) { m.sh(SC(m) + 10, 0); inc(m, a); }
    else if (s === 1) inc(m, a);
    else if (s === 2) { if (rc(m, 0x800F8AEC, a, 1, 1) !== 0) { plan(m, 1); req(m, a, 0, 128); } }
    if (!(m.lh(SC(m) + 10) < 17)) rc(m, 0x800F8F5C, a, 2200, 20);
    if (m.lh(SC(m) + 10) === 17) m.call(E.snd, a, 4);
    const S = SC(m);
    m.sh(S + 10, m.lhu(S + 10) + 1);
  });
  // ---- 800FA190(a): sub 4 attack B. 17: sound 5, hit (1600, 15); 18: (2300, 10); 19..23: (2500, 7)
  P(0x800FA190, (m, a) => {
    if (!gate(m, a)) return;
    const s = st(m, a);
    if (s === 0) { m.sh(SC(m) + 10, 0); inc(m, a); }
    else if (s === 1) inc(m, a);
    else if (s === 2) { if (rc(m, 0x800F8AEC, a, 1, 1) !== 0) { plan(m, 1); req(m, a, 0, 128); } }
    const t = m.lh(SC(m) + 10);
    if (t === 18) rc(m, 0x800F8F5C, a, 2300, 10);
    else if (t === 17) { m.call(E.snd, a, 5); rc(m, 0x800F8F5C, a, 1600, 15); }
    else if (t > 18 && t < 24) rc(m, 0x800F8F5C, a, 2500, 7);
    const S = SC(m);
    m.sh(S + 10, m.lhu(S + 10) + 1);
  });
  // ---- 800FA300(a): sub 5 leap wind-up. Sound (8, 32) once; clip end: plan 6 -> sub 18 (dash), else sub 10
  P(0x800FA300, (m, a) => {
    if (!gate(m, a)) return;
    if (st(m, a) === 0) { m.call(E.foot, a, 8, 32); inc(m, a); }
    if (m.lbu(SC(m) + 1) === 6) { if (rc(m, 0x800F8AEC, a, 1, 1) !== 0) req(m, a, 18, 128); }
    else if (rc(m, 0x800F8AEC, a, 1, 1) !== 0) req(m, a, 10, 0);
  });
  // ---- 800FA3CC(a): sub 6 side-jump crouch: clip end -> sub 11
  P(0x800FA3CC, (m, a) => {
    if (gate(m, a) && rc(m, 0x800F8AEC, a, 1, 1) !== 0) req(m, a, 11, 0);
  });
  // ---- 800FA428 / 800FA4D0(a): subs 7 / 8 flinch: clip end: plan 4 -> evade choice; else engage, or plan 1, sub 2
  const flinch = (m, a) => {
    if (!gate(m, a) || rc(m, 0x800F8AEC, a, 1, 1) === 0) return;
    if (m.lbu(SC(m) + 1) === 4) { rc(m, 0x800F915C, a); return; }
    if (rc(m, 0x800F8D0C, a) !== 0) { plan(m, 1); req(m, a, 2, 16); }
  };
  P(0x800FA428, flinch);
  P(0x800FA4D0, flinch);
  // ---- 800FA578(a): sub 9 roar. Sound (8, 32) once per actor (S+9); plan 0: 9294; plan 3: 97D8; plan 5: 9DF8
  P(0x800FA578, (m, a) => {
    if (!gate(m, a)) return;
    const S = SC(m), v = m.lbu(S + 9);
    if (v === 0) { m.sb(S + 9, v + 1); m.call(E.foot, a, 8, 32); }
    const p = m.lbu(SC(m) + 1);
    if (p === 3) rc(m, 0x800F97D8, a);
    else if (p === 0) rc(m, 0x800F9294, a);
    else if (p === 5) rc(m, 0x800F9DF8, a);
  });
  // ---- 800FA654(a): sub 10 forward jump rise (plan 1)
  P(0x800FA654, (m, a) => { if (gate(m, a) && m.lbu(SC(m) + 1) === 1) rc(m, 0x800F9518, a); });
  // ---- 800FA6AC(a): sub 11 side jump rise (plan 4)
  P(0x800FA6AC, (m, a) => { if (gate(m, a) && m.lbu(SC(m) + 1) === 4) rc(m, 0x800F9944, a); });
  // ---- 800FA704(a): sub 12 forward jump fall (plan 1), no clip gate (lead-in of A70C)
  P(0x800FA704, (m, a) => { if (m.lbu(SC(m) + 1) === 1) rc(m, 0x800F962C, a); });
  // ---- 800FA73C(a): sub 13 side jump fall (plan 4), no clip gate (lead-in of A744)
  P(0x800FA73C, (m, a) => { if (m.lbu(SC(m) + 1) === 4) rc(m, 0x800F9A48, a); });
  // ---- 800FA774(a): sub 14 back-jump crouch: clip end -> sub 15
  P(0x800FA774, (m, a) => {
    if (gate(m, a) && rc(m, 0x800F8AEC, a, 1, 1) !== 0) req(m, a, 15, 16);
  });
  // ---- 800FA7D0(a): sub 15 back jump rise (plan 4), no clip gate (lead-in of A7D8)
  P(0x800FA7D0, (m, a) => { if (m.lbu(SC(m) + 1) === 4) rc(m, 0x800F9B68, a); });
  // ---- 800FA808(a): sub 16 back jump fall (plan 4), no clip gate (lead-in of A810)
  P(0x800FA808, (m, a) => { if (m.lbu(SC(m) + 1) === 4) rc(m, 0x800F9C6C, a); });
  // ---- 800FA840: sub 17, empty
  P(0x800FA840, () => {});
  // ---- 800FA848(a): sub 18 dash: velocity 200, steer 128. Step 0 at the gate: timer 200; step 1: < 3001 -> sub 19
  P(0x800FA848, (m, a) => {
    vel(m, a, -200);
    rc(m, 0x800F85BC, a, 0, 128);
    const s = st(m, a);
    if (s === 0) { if (gate(m, a)) { m.sh(SC(m) + 10, 200); inc(m, a); } }
    else if (s === 1) { if (dist(m, a) < 3001) req(m, a, 19, 32); }
  });
  // ---- 800FA908(a): sub 19 lunge: steer 64. Step 0 at the gate: timer 0; step 1 at clip end: hit (1900, 15), then
  //      engage, else plan 1 and sub 2. Sound 4 at timer 3
  P(0x800FA908, (m, a) => {
    rc(m, 0x800F85BC, a, 0, 64);
    const s = st(m, a);
    if (s === 0) { if (gate(m, a)) { m.sh(SC(m) + 10, 0); inc(m, a); } }
    else if (s === 1 && rc(m, 0x800F8AEC, a, 1, 1) !== 0) {
      rc(m, 0x800F8F5C, a, 1900, 15);
      if (rc(m, 0x800F8D0C, a) !== 0) { plan(m, 1); req(m, a, 2, 128); }
    }
    if (m.lh(SC(m) + 10) === 3) m.call(E.snd, a, 4);
    const S = SC(m);
    m.sh(S + 10, m.lhu(S + 10) + 1);
  });

  // ---- 800FAA24(a): the hit (lead-in of AA2C, scratch in v0). Ignored in plans 4 / 5 and subs 5, 6, 10..16.
  //      Health -= each queued damage; the flag loop reads +806 of the first hit only and sets +804 = -1 once.
  //      Health < 1: drop (8008063C), plan 5, sub 1. Weapon id 0..3 (lh at lw(0x800A8970), the equipped slot;
  //      not the player state): counter + 1, at 4 plan 4 and the evade
  //      choice. Else counter + 2, sub 7 when 4 or the flag; at 4 plan 4. Counter 0 after plan 4
  P(0x800FAA24, (m, a) => {
    const p = m.lbu(SC(m) + 1);
    if (p === 4 || p === 5) return;
    const sub = m.lh(a + 792);
    if (!(sub < 5) && (sub < 7 || (sub < 17 && !(sub < 10)))) return;
    const n = m.lh(a + 804);
    for (let i = 0; i <= n; i++) m.sh(a + 798, m.lhu(a + 798) - m.lhu(a + 816 + 2 * i));
    let flag = 0;
    if (m.lh(a + 804) > 0) {
      if (m.lbu(a + 806) === 0) flag = 1;
      m.sh(a + 804, -1);
    }
    if (!(m.lh(a + 798) > 0)) {
      m.call(E.die, a, m.lh(a + 2128));
      plan(m, 5);
      req(m, a, 1, 128);
      return;
    }
    const ps = m.lh(m.lw(0x800A8970));
    if (ps < 4 && ps >= 0) {
      const S = SC(m);
      m.sb(S + 7, m.lbu(S + 7) + 1);
      const U = SC(m);
      if (m.lbu(U + 7) < 4) return;
      m.sb(U + 1, 4);
      rc(m, 0x800F915C, a);
    } else {
      const S = SC(m);
      m.sb(S + 7, m.lbu(S + 7) + 2);
      if (flag === 0 && m.lbu(SC(m) + 7) < 4) return;
      req(m, a, 7, 32);
      const U = SC(m);
      if (m.lbu(U + 7) < 4) return;
      m.sb(U + 1, 4);
    }
    m.sb(SC(m) + 7, 0);
  });
  // ---- 800FAC38(a): hit flag cleared, the hit, +804 = -1, 80081E94
  P(0x800FAC38, (m, a) => {
    m.sw(a + F, m.lw(a + F) & -17);
    rc(m, 0x800FAA24, a);
    m.sh(a + 804, -1);
    m.call(E.hitFx, a);
  });
  // ---- 800FAC7C(o, n): no caller and no table entry (kept as read): when (n - 1) / 20 (unsigned) is 5,
  //      o+70 += the halfword at (800AB828)+868; returns 0
  P(0x800FAC7C, (m, o, n) => {
    if (Math.floor(((n - 1) >>> 0) / 20) === 5) m.sh(o + 70, m.lhu(o + 70) + m.lhu(m.lw(0x800AB828) + 868));
    return 0;
  });
  // ---- 800FACC0: the stub the tick calls while S+2 is 0; returns 0
  P(0x800FACC0, () => 0);
  // ---- modes (table 0x800FB434): 0 leaf (+790 = 1, returns 1); 1..3 dispatch the body table 0x800FB3E4 by +792;
  //      4 empty
  P(0x800FACC8, (m, a) => { m.sh(a + 790, 1); return 1; });
  const body = (m, a) => { jt(m, m.lw((A(0x800FB3E4) + 4 * m.lh(a + 792)) | 0), a); };
  P(0x800FACD4, body);
  P(0x800FAD10, body);
  P(0x800FAD4C, body);
  P(0x800FAD88, () => {});
  // ---- 800FAD90(a): the +2200 hook: while the shadow box +160 is not 4096, 80074350(a) and the hook cleared
  P(0x800FAD90, (m, a) => {
    if (m.lw(m.lw(a + 2236) + 160) !== 4096) { m.call(0x80074350, a); m.sw(a + 2200, 0); }
  });
  // ---- 800FADD4(info, a): init: the two data pointers, +2150 = 800832D0(a, 0), the +2200 hook, the type's
  //      handler 0x800FB2D0, the slot's bytes +1..+8 cleared
  P(0x800FADD4, (m, info, a) => {
    m.sw(a + 2112, A(0x800FB1DC));
    const b = m.lbu(a + 788);
    m.sw(a + 2116, A(0x800FB3D4));
    m.sh(a + 2150, m.call(E.stat, a, 0));
    m.sw(a + 2200, A(0x800FAD90));
    m.sw((0x800B87F0 + m.lw(info) * 4) | 0, A(0x800FB2D0));
    const s = (A(0x800FB448) + b * 24) >>> 0;
    for (const o of [3, 2, 1, 4, 5, 6, 7, 8]) m.sb(s + o, 0);
  });
  // ---- 800FAE98(a): the tick. Slot by +788 into 800FB478; S+14 counts the track's wraps (0 while it runs
  //      backward; S+18 compared lh against lhu, as the code), S+18 = the frame; S+2 == 0 -> ACC0; the mode;
  //      player HP < 1 -> plan 3, sub 9; the hit: sound 6, AC38, 800809D8
  P(0x800FAE98, (m, a) => {
    const S = (A(0x800FB448) + m.lbu(a + 788) * 24) >>> 0;
    m.sw(A(0x800FB478), S);
    if (m.lhu(m.lw(a + 472) + 20) < m.lh(S + 18)) m.sh(S + 14, 0);
    else {
      m.sh(S + 16, m.lhu(S + 14));
      if (m.lh(S + 18) !== m.lhu(m.lw(a + 472) + 20)) m.sh(S + 14, m.lhu(S + 14) + 1);
    }
    const U = SC(m);
    m.sh(U + 18, m.lhu(m.lw(a + 472) + 20));
    if (m.lbu(U + 2) === 0) rc(m, 0x800FACC0, a);
    jt(m, m.lw((A(0x800FB434) + 4 * m.lh(a + 790)) | 0), a);
    if (!(m.lh(0x800A8974) > 0)) {
      const V = SC(m);
      if (m.lbu(V + 1) !== 3) { m.sb(V + 1, 3); req(m, a, 9, 128); }
    }
    if (m.lw(a + F) & 16) { m.call(E.snd, a, 6); rc(m, 0x800FAC38, a); m.call(E.hitEnd, a); }
  });

  const api = { PORT, setBank(off) { OFF = off; }, bank: () => OFF };
  if (typeof module !== 'undefined') module.exports = api; else self.PORT20 = api;
})();
