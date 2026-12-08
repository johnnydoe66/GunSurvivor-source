// Record 0x1F (the melee brute singleton: notes/enemies/1F.md; placed only in stage 2 room 13, spawn groups 3..5,
// id 266), ported from the game's MIPS function by function (the zombie.js / port1c.js method).
//
// Works on PSX-shaped memory through zombie.js's zMem. Checked by shadow testing (tools/vm/rshadow.js, PORT=port1f.js).
// Record-local addresses are bank-0 addresses through A().
// Source: re-decomp/decomp/enemprog/enem1f.c, with every width, sign and immediate checked against the disassembly of
// the record image (scratchpad r1ff.dis).
// The only record compiled without optimisation: every function keeps s8 as a frame pointer, every local in its frame,
// and stores its register arguments into the caller's frame (entry sp + 0..12). rshadow compares that area, so every
// port function opens the game's frame (D: size, argument count, ra / s8 save slots) and writes the same arguments and
// saves; calls leave with the game's sp, s8 and ra (cl: record code, ec: engine code through the MIPS). The stack then
// holds what the game's does, which matters: 9A34 (the footstep arguments) and A620 (the swing sound, the hit type and
// range) read frame slots they never wrote on some paths, and those hold the previous tick's 8824 callees' frames
// (81B0 / 8640 / rotv: saved s8 and ra, argument homes). Locals only mirrored where a frame slot is read back.
// Scratch: one block for the whole record (0x800FB3C0; the tick points 0x800FB3CC at it, both unrelocated: see SC),
// so only one actor works:
//   +0 h turn bits this frame (1 turned, 3 turned positive), +2 h last frame's, +4 h timer, +6 b locomotion clip,
//   +7 b swing sound played, +8 h damage accumulator.
// Clip request 8004 does not write +0x31A; the callers set the state +792 themselves. The current clip is +2142.
(function () {
  let OFF = 0;
  const A = x => (x + OFF) >>> 0;
  const s16 = x => (x << 16) >> 16;
  const PORT = {};
  const P = (a, f) => { PORT[a.toString(16)] = f; return f; };
  let RA = null;     // return address of a call made from record code (cl / jt); null = entered from a hook
  // D(addr, frame, args, ra slot (-1: leaf), s8 slot, body(m, sp, ...args))
  const D = (a, N, k, ro, so, f) => P(a, (m, ...x) => {
    const r = m.vm.r, ra = RA !== null ? RA : r[31], s8 = r[30];
    RA = null;
    for (let i = 0; i < k; i++) m.sw(m.sp + 4 * i, x[i] | 0);
    const sp = m.push(N);
    if (ro >= 0) m.sw(sp + ro, ra);
    m.sw(sp + so, s8);
    r[30] = sp | 0;
    const v = f(m, sp, ...x);
    r[30] = s8;
    m.pop(N);
    return v;
  });
  const cl = (m, site, a, ...x) => { RA = A(site + 8); return PORT[a.toString(16)](m, ...x); };
  // a jal into engine code: sp and s8 = this frame, ra = the site + 8 (the run stops there)
  const ec = (m, site, fn, ...x) => {
    const v = m.vm, r = v.r, ra = A(site + 8);
    r[29] = m.sp | 0; r[31] = ra | 0;
    x.forEach((y, i) => { if (i < 4) r[4 + i] = y | 0; else v.sw((m.sp + 16 + 4 * (i - 4)) >>> 0, y | 0); });
    v.pc = fn >>> 0; v.delay = null;
    v.run(ra, 5e6);
    return r[2] | 0;
  };
  const jt = (m, site, fn, ...x) => {
    const f = PORT[((fn >>> 0) - OFF >>> 0).toString(16)];
    if (!f) return ec(m, site, fn, ...x);
    RA = A(site + 8);
    return f(m, ...x);
  };
  const E = { rotv: 0x8006FE90, side: 0x8007C740, segdist: 0x8007C53C, rand: 0x80011558, foot: 0x80081B74,
    snd: 0x80081010, atk: 0x8008566C, atk2: 0x80084D44, rotm: 0x8002B1FC, setRot: 0x8002AF0C, setTrans: 0x8002AF3C,
    rotTrans: 0x8002B0EC, hitFx: 0x80081E94, hitEnd: 0x800809D8, die: 0x8008063C, stat: 0x800832D0 };
  const PX = 0x800A89C8, PY = 0x800A89CC, PZ = 0x800A89D0, PROT = 0x800A89F4, PYAW = 0x800A89F6, F = 800;
  // The scratch block's addresses (800FB3C0..800FB3CC) are not in the record's relocation table: every one of the 37
  // references keeps its bank-0 address when the record runs in bank 1 (checked against the bank-1 code in s2_13f;
  // the 13 references to the tables at 800FB154..800FB3A8 are relocated). So in bank 1 the record keeps its scratch
  // inside bank 0's image (the game's bug, kept: it overwrites bank 0's record there). No A() on these.
  const SC = m => m.lw(0x800FB3CC);
  const req = (m, site, a, clip) => cl(m, site, 0x800F8004, a, clip, 16);
  const end = (m, site, a, n) => cl(m, site, 0x800F8088, a, 1, n);
  // v / |v| as the code divides (0 counts as -1; |-2^31| wraps, so -2^31 / -2^31 = 1)
  const sgn = v => v === 0 ? -1 : v === -2147483648 ? 1 : (v < 0 ? -1 : 1);
  const half = v => s16((v + (v < 0 ? 1 : 0)) >> 1);
  const addv = (m, p, q) => { m.sw(p, (m.lw(p) + m.lw(q)) | 0); m.sw(p + 8, (m.lw(p + 8) + m.lw(q + 8)) | 0); };

  // ---- 800F8004(a, clip, t): request a clip: byte 0 = 1, flags &= ~0x800C, +2144 = clip, +2140 = 1, +2224 = t
  D(0x800F8004, 8, 3, -1, 0, (m, sp, a, clip, t) => {
    m.sb(a, 1);
    m.sw(a + F, m.lw(a + F) & 0xFFFF7FF3);
    m.sh(a + 2144, clip);
    m.sh(a + 2140, 1);
    m.sw(a + 2224, t);
  });
  // ---- 800F8088(a, child, n): the end flag (bit 31) of key n from the end of the child's track (from the start
  //      when the child plays backward, +13 < 0)
  D(0x800F8088, 16, 3, -1, 8, (m, sp, a, c, n) => {
    const base = (m.lw(m.lw(a + 2188) + 8) + 4) | 0, ch = m.lw(a + 468 + 4 * c);
    const p = m.lb(ch + 13) < 0 ? (m.lhu(ch + 20) * 4 + base - n * 4) : (n * 4 + m.lhu(ch + 22) * 4 + base);
    return m.lw(p | 0) >>> 31;
  });
  // ---- 800F81B0(p, q): the first wall of list 1 (800B63DC, 16-byte records x0 z0 x1 z1, count byte 800B63D8) that
  //      p->q crosses: p on or behind the wall, q in front, and the wall's ends on both sides of p->q. -1 if none
  D(0x800F81B0, 96, 2, 92, 88, (m, sp, p, q) => {
    for (let i = 0; i < m.lbu(0x800B63D8); i++) {
      const w = (m.lw(0x800B63DC) + 16 * i) | 0;
      m.sw(sp + 16, m.lw(w)); m.sw(sp + 24, m.lw(w + 4)); m.sw(sp + 32, m.lw(w + 8)); m.sw(sp + 40, m.lw(w + 12));
      const s1 = ec(m, 0x800F8278, E.side, sp + 16, sp + 32, m.lw(p), m.lw(p + 8));
      if (s1 > 0) continue;
      const s2 = ec(m, 0x800F82BC, E.side, sp + 16, sp + 32, m.lw(q), m.lw(q + 8));
      if (Math.imul(sgn(s1), sgn(s2)) >= 0) continue;
      const s3 = ec(m, 0x800F83A0, E.side, p, q, m.lw(sp + 16), m.lw(sp + 24));
      const s4 = ec(m, 0x800F83BC, E.side, p, q, m.lw(sp + 32), m.lw(sp + 40));
      if (Math.imul(sgn(s3), sgn(s4)) < 0) return i;
    }
    return -1;
  });
  // ---- 800F84EC(a, k): the wall crossed by a step of k x 1000 along the facing (y scaled too, as the code)
  D(0x800F84EC, 48, 2, 44, 40, (m, sp, a, k) => {
    ec(m, 0x800F8530, E.rotv, a + 452, sp + 24, -100);
    for (let i = 0; i < 3; i++) m.sw(sp + 24 + 4 * i, Math.imul(Math.imul(m.lw(sp + 24 + 4 * i), 10), k));
    for (let i = 0; i < 3; i++) m.sw(sp + 24 + 4 * i, (m.lw(sp + 24 + 4 * i) + m.lw(a + 408 + 4 * i)) | 0);
    return cl(m, 0x800F8610, 0x800F81B0, a + 408, sp + 24);
  });
  // ---- 800F8640(rot, p, s): p = rotate (0, 0, s x 32) by rot, then each axis >> 5, +1 where bit 4 was set
  //      (record 0x1C's 8240 rounds on bit 7 instead)
  D(0x800F8640, 72, 3, 68, 64, (m, sp, rot, p, s) => {
    for (let i = 0; i < 8; i++) m.sw(sp + 16 + 4 * i, m.lw(0x80066320 + 4 * i));
    m.sh(sp + 48, 0); m.sh(sp + 50, 0); m.sh(sp + 52, s << 5);
    ec(m, 0x800F86C8, E.rotm, rot, sp + 16);
    ec(m, 0x800F86D4, E.setRot, sp + 16);
    ec(m, 0x800F86E0, E.setTrans, sp + 16);
    ec(m, 0x800F86FC, E.rotTrans, sp + 48, p, sp + 56);
    const b = [0, 4, 8].map(o => (m.lw(p + o) >> 4) & 1);
    for (let i = 0; i < 3; i++) m.sw(p + 4 * i, m.lw(p + 4 * i) >> 5);
    for (let i = 0; i < 3; i++) m.sw(p + 4 * i, (m.lw(p + 4 * i) + b[i]) | 0);
  });
  // ---- 800F8824(a): wall separation: four probes 400 out from +440 / +448 (facing + 512, then + 1024 each); a
  //      probe whose line from the actor crosses a wall adds 30 along that direction to the velocity +2172 / +2180
  D(0x800F8824, 56, 1, 52, 48, (m, sp, a) => {
    const yaw = m.lh(a + 454);
    m.sh(a + 454, (m.lhu(a + 454) + 512) & 4095);
    for (let i = 0; i < 4; i++) {
      cl(m, 0x800F88AC, 0x800F8640, a + 452, sp + 24, -400);
      m.sw(sp + 24, (m.lw(sp + 24) + m.lw(a + 440)) | 0);
      m.sw(sp + 32, (m.lw(sp + 32) + m.lw(a + 448)) | 0);
      if (cl(m, 0x800F88FC, 0x800F81B0, a + 408, sp + 24) !== -1) {
        ec(m, 0x800F892C, E.rotv, a + 452, sp + 24, 30);
        m.sw(a + 2172, (m.lw(a + 2172) + m.lw(sp + 24)) | 0);
        m.sw(a + 2180, (m.lw(a + 2180) + m.lw(sp + 32)) | 0);
      }
      m.sh(a + 454, (m.lhu(a + 454) + 1024) & 4095);
    }
    m.sh(a + 454, yaw);
  });
  // ---- 800F89D8(a, k): walls k x 1000 to the two sides: bit 0 the +1024 side, bit 1 the +3072 side
  D(0x800F89D8, 40, 2, 36, 32, (m, sp, a, k) => {
    const yaw = m.lhu(a + 454);
    m.sh(a + 454, m.lhu(a + 454) + 1024); m.sh(a + 454, m.lhu(a + 454) & 4095);
    const r1 = cl(m, 0x800F8A44, 0x800F84EC, a, k);
    m.sh(a + 454, m.lhu(a + 454) + 2048); m.sh(a + 454, m.lhu(a + 454) & 4095);
    const r2 = cl(m, 0x800F8A90, 0x800F84EC, a, k);
    let b = 0;
    if (r1 !== -1) b |= 1;
    if (r2 !== -1) b |= 2;
    m.sh(a + 454, yaw);
    return b;
  });
  // ---- 800F8B1C(a): a wall between the actor and the player
  D(0x800F8B1C, 32, 1, 28, 24, (m, sp, a) => cl(m, 0x800F8B54, 0x800F81B0, a + 408, PX) === -1 ? 0 : 1);
  // ---- 800F8BA0(a, k): the player inside the actor's cone: rays 100 long at yaw + w and yaw - w (w = 113 for k 0,
  //      1017 for k 1, 34 otherwise); the player in front of the first and behind the second
  D(0x800F8BA0, 64, 2, 60, 56, (m, sp, a, k) => {
    const w = k === 0 ? 113 : k === 1 ? 1017 : 34;
    m.sh(sp + 52, 0); m.sh(sp + 48, 0);
    m.sh(sp + 50, m.lhu(a + 454) + w);
    ec(m, 0x800F8C48, E.rotv, sp + 48, sp + 32, 100);
    m.sw(sp + 32, (m.lw(sp + 32) + m.lw(a + 408)) | 0);
    m.sw(sp + 40, (m.lw(sp + 40) + m.lw(a + 416)) | 0);
    m.sh(sp + 50, m.lhu(sp + 50) - 2 * w);
    ec(m, 0x800F8CF0, E.rotv, sp + 48, sp + 16, 100);
    m.sw(sp + 16, (m.lw(sp + 16) + m.lw(a + 408)) | 0);
    m.sw(sp + 24, (m.lw(sp + 24) + m.lw(a + 416)) | 0);
    if (ec(m, 0x800F8D50, E.side, a + 408, sp + 32, m.lw(PX), m.lw(PZ)) <= 0) return 0;
    return ec(m, 0x800F8D84, E.side, a + 408, sp + 16, m.lw(PX), m.lw(PZ)) < 0 ? 1 : 0;
  });
  // ---- 800F8DC4(a): 1 unless the player and the actor face each other (|dyaw| as a halfword in [1149, 2948))
  D(0x800F8DC4, 16, 1, -1, 8, (m, sp, a) => {
    let d = (m.lh(PYAW) - m.lh(a + 454)) | 0;
    if (d < 0) d = -d;
    m.sh(sp, d);
    d = m.lhu(sp);
    return d < 1149 || d >= 2948 ? 1 : 0;
  });
  // ---- 800F8E5C(a) / 800F8ED4(a): side tests against an unoffset facing vector (the player's -> the actor, the
  //      actor's -> the player). No caller in the image: kept as the code reads
  D(0x800F8E5C, 40, 1, 36, 32, (m, sp, a) => {
    ec(m, 0x800F8E80, E.rotv, PROT, sp + 16, -100);
    return ec(m, 0x800F8EA4, E.side, PX, sp + 16, m.lw(a + 408), m.lw(a + 416));
  });
  D(0x800F8ED4, 40, 1, 36, 32, (m, sp, a) => {
    ec(m, 0x800F8F00, E.rotv, a + 452, sp + 16, -100);
    return ec(m, 0x800F8F2C, E.side, a + 408, sp + 16, m.lw(PX), m.lw(PZ));
  });
  // ---- 800F8F5C(a, tgt, turn, yawOff, force on the stack): steer at the waypoint (tgt -1: 7368, 0, -1668), the
  //      player (0) or the player led tgt x 1000 along his yaw + yawOff (y not offset). Unless forced, no turn while the
  //      player is in the +-34 cone and the two face each other. One side test picks the direction (S+0 |= 1, or 3 for
  //      positive); while (+788 ^ 800C0700) & 1 the step is retried once, halved, when it overshot. The intermediate
  //      yaws are dropped: +454 = start + the final step. Returns the signed step
  D(0x800F8F5C, 72, 4, 68, 64, (m, sp, a, tgt, turn, yo) => {
    const force = m.lw(sp + 72 + 16);
    m.sh(sp + 56, 0);
    if (tgt === -1) { m.sw(sp + 24, 7368); m.sw(sp + 28, 0); m.sw(sp + 32, -1668); }
    else if (tgt === 0) { m.sw(sp + 24, m.lw(PX)); m.sw(sp + 28, m.lw(PY)); m.sw(sp + 32, m.lw(PZ)); }
    else {
      m.sh(sp + 16, m.lhu(PROT)); m.sh(sp + 18, (m.lhu(PYAW) + (yo & 0xFFFF)) & 4095); m.sh(sp + 20, m.lhu(0x800A89F8));
      ec(m, 0x800F9044, E.rotv, sp + 16, sp + 24, -100);
      m.sw(sp + 24, Math.imul(Math.imul(m.lw(sp + 24), 10), tgt));
      m.sw(sp + 32, Math.imul(Math.imul(m.lw(sp + 32), 10), tgt));
      m.sw(sp + 24, (m.lw(sp + 24) + m.lw(PX)) | 0);
      m.sw(sp + 32, (m.lw(sp + 32) + m.lw(PZ)) | 0);
    }
    if (force === 0 && cl(m, 0x800F90EC, 0x800F8BA0, a, 2) !== 0 && cl(m, 0x800F9100, 0x800F8DC4, a) === 0) return 0;
    const ahead = site => { ec(m, site, E.rotv, a + 452, sp + 40, -100); addv(m, sp + 40, a + 408); };
    const side = site => ec(m, site, E.side, a + 408, sp + 40, m.lw(sp + 24), m.lw(sp + 32));
    ahead(0x800F9134);
    m.sh(sp + 58, m.lhu(a + 454));
    m.sh(sp + 60, ((m.lbu(a + 788) ^ m.lw(0x800C0700)) & 1) !== 0 ? 1 : 0);
    const t = turn & 0xFFFF;
    if (side(0x800F91DC) >= 0) {
      m.sh(sp + 56, t);
      const S = SC(m); m.sh(S, m.lhu(S) | 3);
      while (m.lh(sp + 60) >= 0) {
        m.sh(a + 454, (m.lhu(a + 454) + t) & 4095);
        ahead(0x800F9278);
        if (side(0x800F92D0) >= 0) break;
        m.sh(sp + 56, half(m.lh(sp + 56)));
        m.sh(sp + 60, m.lhu(sp + 60) - 1);
      }
    } else {
      m.sh(sp + 56, -t);
      const S = SC(m); m.sh(S, m.lhu(S) | 1);
      while (m.lh(sp + 60) >= 0) {
        m.sh(a + 454, (m.lhu(a + 454) - t) & 4095);
        ahead(0x800F93BC);
        if (side(0x800F9414) < 0) break;
        m.sh(sp + 56, half(m.lh(sp + 56)));
        m.sh(sp + 60, m.lhu(sp + 60) - 1);
      }
    }
    m.sh(a + 454, m.lhu(sp + 58) + m.lhu(sp + 56));
    m.sh(a + 454, m.lhu(a + 454) & 4095);
    return m.lh(sp + 56);
  });
  // ---- 800F94DC(a, i): the distance from the actor to wall i of list 1
  D(0x800F94DC, 72, 2, 68, 64, (m, sp, a, i) => {
    const w = (m.lw(0x800B63DC) + (i << 4)) | 0;
    m.sw(sp + 24, m.lw(w)); m.sw(sp + 32, m.lw(w + 4)); m.sw(sp + 40, m.lw(w + 8)); m.sw(sp + 48, m.lw(w + 12));
    return ec(m, 0x800F9598, E.segdist, sp + 24, sp + 40, a + 408);
  });
  // ---- 800F95C8(a, turn): the wall turn. No wall 2000 ahead: 0. One side walled at 1000: turn away from it (the
  //      +1024 side walled -> negative). Both or neither: farther than 999 -> 0; else last frame's direction when it
  //      turned (bit 2 = positive), or rand() % 100 < 50 -> positive. Returns 1 when it turned
  D(0x800F95C8, 32, 2, 28, 24, (m, sp, a, turn) => {
    const w = cl(m, 0x800F95E8, 0x800F84EC, a, 2);
    if (w === -1) return 0;
    const b = cl(m, 0x800F960C, 0x800F89D8, a, 1);
    let pos;
    if (b === 0 || b === 3) {
      if (cl(m, 0x800F9648, 0x800F94DC, a, w) >= 1000) return 0;
      if ((m.lhu(SC(m) + 2) & 1) === 0) pos = ec(m, 0x800F9680, E.rand) % 100 < 50;
      else pos = (m.lhu(SC(m) + 2) & 2) !== 0;
    } else pos = b !== 1;
    const t = turn & 0xFFFF;
    if (pos) { m.sh(a + 454, (m.lhu(a + 454) + t) & 4095); const S = SC(m); m.sh(S, m.lhu(S) | 3); }
    else { m.sh(a + 454, (m.lhu(a + 454) - t) & 4095); const S = SC(m); m.sh(S, m.lhu(S) | 1); }
    return 1;
  });
  // ---- 800F9824(a, v): every animation track: +13 = v, +16 = 0
  D(0x800F9824, 24, 2, -1, 16, (m, sp, a, v) => {
    for (let i = 0; i < m.lw(a + 464); i++) { const c = m.lw(a + 468 + 4 * i); m.sb(c + 13, v); m.sh(c + 16, 0); }
  });
  // ---- 800F9900(a, type): the strike lands (player state 1, 800A3040 clear; 800B87C8 is not checked)
  D(0x800F9900, 24, 2, 20, 16, (m, sp, a, type) => {
    if (m.lw(0x800B7F6C) === 1 && m.lw(0x800A3040) === 0) {
      ec(m, 0x800F994C, E.atk, a, type, 0);
      ec(m, 0x800F9958, E.atk2, a);
    }
  });
  // ---- 800F9978(a): wander (state 0, clip 1): wall turn 16, walk 20, footstep (0, 8) on child 1's keys 2 / 10
  D(0x800F9978, 24, 1, 20, 16, (m, sp, a) => {
    cl(m, 0x800F9994, 0x800F95C8, a, 16);
    ec(m, 0x800F99C0, E.rotv, a + 452, a + 2172, -20);
    if (end(m, 0x800F99D4, a, 2) !== 0 || end(m, 0x800F99F0, a, 10) !== 0) ec(m, 0x800F9A14, E.foot, a, 0, 8);
  });
  // ---- 800F9A34(a): move (state 1): steer at the waypoint (turn 192) when a wall is between, else at the player
  //      (96); clip 1 walks 20 (footstep 0, 8), clip 2 runs 80 (2, 9). Any other clip showing: no move, and the
  //      footstep takes the frame's unwritten slots (sp+24 / sp+28)
  D(0x800F9A34, 40, 1, 36, 32, (m, sp, a) => {
    if (cl(m, 0x800F9A4C, 0x800F8B1C, a) !== 0) { m.sw(sp + 16, 0); cl(m, 0x800F9A70, 0x800F8F5C, a, -1, 192, 0); }
    else { m.sw(sp + 16, 0); cl(m, 0x800F9A94, 0x800F8F5C, a, 0, 96, 0); }
    const c = m.lh(a + 2142);
    if (c === 1) { ec(m, 0x800F9AEC, E.rotv, a + 452, a + 2172, -20); m.sw(sp + 24, 8); m.sw(sp + 28, 0); }
    else if (c === 2) { ec(m, 0x800F9B2C, E.rotv, a + 452, a + 2172, -80); m.sw(sp + 24, 9); m.sw(sp + 28, 2); }
    if (end(m, 0x800F9B58, a, 2) !== 0 || end(m, 0x800F9B74, a, 10) !== 0)
      ec(m, 0x800F9B98, E.foot, a, m.lw(sp + 28), m.lw(sp + 24));
  });
  // ---- 800F9BB8(a): the player in the wide (+-1017) cone
  D(0x800F9BB8, 24, 1, 20, 16, (m, sp, a) => cl(m, 0x800F9BD4, 0x800F8BA0, a, 1));
  // ---- 800F9C04(a): the attack test: within 1600 (or 2200 with rand() % 20 != 0), facing each other, the player
  //      in the +-113 cone and player state not 3
  D(0x800F9C04, 24, 1, 20, 16, (m, sp, a) => {
    const d = m.lw(a + 2152) >>> 0;
    if (d >= 1601) {
      if (d >= 2201) return 0;
      if (ec(m, 0x800F9C50, E.rand) % 20 === 0) return 0;
    }
    if (cl(m, 0x800F9C9C, 0x800F8DC4, a) !== 0) return 0;
    if (cl(m, 0x800F9CB4, 0x800F8BA0, a, 0) === 0) return 0;
    return m.lw(0x800B7F6C) === 3 ? 0 : 1;
  });
  // ---- 800F9D08(a, p): approach: unless walking or running, clip 1 (p 0 within 80000) or 2; state 1; S+6 = the
  //      clip still showing (+2142), not the one requested
  D(0x800F9D08, 24, 2, 20, 16, (m, sp, a, p) => {
    const c = m.lh(a + 2142);
    if (c !== 1 && c !== 2) {
      if (p !== 0 || (m.lw(a + 2152) >>> 0) > 80000) req(m, 0x800F9D94, a, 2); else req(m, 0x800F9DB0, a, 1);
    }
    m.sh(a + 792, 1);
    m.sb(SC(m) + 6, m.lbu(a + 2142));
  });
  // ---- 800F9DF8(a): walk, timer 4, state 0 (no caller in the image)
  D(0x800F9DF8, 24, 1, 20, 16, (m, sp, a) => {
    if (m.lh(a + 2142) !== 1) req(m, 0x800F9E30, a, 1);
    m.sh(SC(m) + 4, 4);
    m.sh(a + 792, 0);
  });
  // ---- 800F9E6C(a): pick the swing: r = (rand() >> 3) % 100 against the chance row by distance (< 1800, < 2000,
  //      else; all three rows are 50, 30, 20): clip 4, 3 or 5; state 2; S+7 = 0
  D(0x800F9E6C, 32, 1, 28, 24, (m, sp, a) => {
    m.sw(sp + 20, (ec(m, 0x800F9E80, E.rand) >> 3) % 100);
    const d = m.lw(a + 2152) >>> 0;
    m.sw(sp + 16, A(d < 1800 ? 0x800FB35C : d < 2000 ? 0x800FB362 : 0x800FB368));
    m.sw(sp + 20, (m.lw(sp + 20) - m.lh(m.lw(sp + 16))) | 0);
    if (m.lw(sp + 20) < 0) req(m, 0x800F9F6C, a, 4);
    else {
      m.sw(sp + 20, (m.lw(sp + 20) - m.lh(m.lw(sp + 16) + 2)) | 0);
      if (m.lw(sp + 20) < 0) req(m, 0x800F9FB4, a, 3); else req(m, 0x800F9FD0, a, 5);
    }
    m.sh(a + 792, 2);
    m.sb(SC(m) + 7, 0);
  });
  // ---- 800FA00C(a): recover: clip 0, timer 15, state 3
  D(0x800FA00C, 24, 1, 20, 16, (m, sp, a) => { req(m, 0x800FA02C, a, 0); m.sh(SC(m) + 4, 15); m.sh(a + 792, 3); });
  // ---- 800FA068(a): die: clip 10, state 5, mode 3, the pickup (+2128), sound 7
  D(0x800FA068, 24, 1, 20, 16, (m, sp, a) => {
    req(m, 0x800FA088, a, 10);
    m.sh(a + 792, 5); m.sh(a + 790, 3);
    ec(m, 0x800FA0BC, E.die, a, m.lh(a + 2128));
    ec(m, 0x800FA0CC, E.snd, a, 7);
  });
  // ---- 800FA0EC(a): the player is dead: clip 11, state 6
  D(0x800FA0EC, 24, 1, 20, 16, (m, sp, a) => { req(m, 0x800FA10C, a, 11); m.sh(a + 792, 6); });
  // ---- 800FA138(a): the hit (skipped in mode 3). Every queued damage (+816.., n = +804 + 1) comes off health and
  //      into S+8 (the sum at sp+16 is never used). Outside the swing (state 2): health < 1 -> die; S+8 >= 125 ->
  //      S+8 - 125 and flinch (state 4): the equipped weapon's id (0x800A8970 -> +0, not the player state) < 4 ->
  //      clip 6 facing each other else 7; otherwise 8 / 9 (all four forced, scratchpad force1f.js)
  D(0x800FA138, 32, 1, 28, 24, (m, sp, a) => {
    if (m.lh(a + 790) === 3) return;
    m.sw(sp + 16, 0);
    for (m.sw(sp + 20, 0); !(m.lh(a + 804) < m.lw(sp + 20)); m.sw(sp + 20, (m.lw(sp + 20) + 1) | 0)) {
      const h = a + 816 + 2 * m.lw(sp + 20);
      m.sw(sp + 16, (m.lw(sp + 16) + m.lh(h)) | 0);
      m.sh(a + 798, m.lhu(a + 798) - m.lhu(h));
      const S = SC(m);
      m.sh(S + 8, m.lhu(S + 8) + m.lhu(h));
    }
    m.sh(a + 804, -1);
    ec(m, 0x800FA260, E.hitFx, a);
    if (m.lh(a + 792) === 2) return;
    if (m.lh(a + 798) <= 0) { cl(m, 0x800FA2A4, 0x800FA068, a); return; }
    if (m.lhu(SC(m) + 8) < 125) return;
    const S = SC(m); m.sh(S + 8, m.lhu(S + 8) - 125);
    if (m.lh(m.lw(0x800A8970)) < 4) {
      if (cl(m, 0x800FA324, 0x800F8DC4, a) === 0) req(m, 0x800FA340, a, 6); else req(m, 0x800FA35C, a, 7);
    } else if (cl(m, 0x800FA370, 0x800F8DC4, a) === 0) req(m, 0x800FA38C, a, 8); else req(m, 0x800FA3A8, a, 9);
    m.sh(a + 792, 4);
  });
  // ---- 800FA3D4(a): state 0, wait: timer S+4 counts down; at 0 the player in the wide cone -> approach (walk).
  //      Clip 0: reachable (flags 0x40) -> clip 1. Clip 1: wander
  D(0x800FA3D4, 24, 1, 20, 16, (m, sp, a) => {
    if (m.lhu(SC(m) + 4) !== 0) { const S = SC(m); m.sh(S + 4, m.lhu(S + 4) - 1); }
    else if (cl(m, 0x800FA43C, 0x800F9BB8, a) !== 0) { cl(m, 0x800FA454, 0x800F9D08, a, 0); return; }
    const c = m.lh(a + 2142);
    if (c === 0) { if (m.lw(a + F) & 64) req(m, 0x800FA4B8, a, 1); }
    else if (c === 1) cl(m, 0x800FA4CC, 0x800F9978, a);
  });
  // ---- 800FA518(a): state 1, approach: player state 3 -> dead pose; the attack test -> swing; beyond 8000 and not
  //      running -> run (clip 2, S+6 = 2); then move
  D(0x800FA518, 24, 1, 20, 16, (m, sp, a) => {
    if (m.lw(0x800B7F6C) === 3) { cl(m, 0x800FA544, 0x800FA0EC, a); return; }
    if (cl(m, 0x800FA558, 0x800F9C04, a) !== 0) { cl(m, 0x800FA56C, 0x800F9E6C, a); return; }
    if ((m.lw(a + 2152) >>> 0) >= 8001 && m.lbu(SC(m) + 6) !== 2) { req(m, 0x800FA5C0, a, 2); m.sb(SC(m) + 6, 2); }
    cl(m, 0x800FA5DC, 0x800F9A34, a);
  });
  // ---- 800FA620(a): state 2, the swing (clips 3 / 4 / 5). Swing sound once on key 9 (clip 3) / 5 from the end:
  //      4 for clip 3, 5 for clips 4 and 5 (any other clip: the frame's unwritten slot sp+24). One key from the end:
  //      health < 1 -> die, else recover. Hit on key 9 (clip 3) / 7: damage type 7 / 8 / 6 for clips 3 / 4 / 5 within
  //      2200, reachable, facing each other, the player in the +-113 cone (another clip: the unwritten sp+16 / sp+20)
  D(0x800FA620, 48, 1, 44, 40, (m, sp, a) => {
    m.sw(sp + 32, m.lh(a + 2142) === 3 ? 9 : 5);
    if (end(m, 0x800FA670, a, m.lw(sp + 32)) !== 0 && m.lbu(SC(m) + 7) === 0) {
      const c = m.lh(a + 2142);
      if (c === 3) m.sw(sp + 24, 4); else if (c >= 3 && c < 6) m.sw(sp + 24, 5);
      ec(m, 0x800FA6FC, E.snd, a, m.lw(sp + 24));
      m.sb(SC(m) + 7, 1);
    }
    m.sw(sp + 28, m.lh(a + 2142) === 3 ? 9 : 7);
    if (end(m, 0x800FA750, a, 1) !== 0) {
      if (m.lh(a + 798) > 0) cl(m, 0x800FA790, 0x800FA00C, a); else cl(m, 0x800FA77C, 0x800FA068, a);
    } else if (end(m, 0x800FA7AC, a, m.lw(sp + 28)) !== 0) {
      const c = m.lh(a + 2142);
      if (c === 4) { m.sw(sp + 16, 8); m.sw(sp + 20, 2200); }
      else if (c === 3) { m.sw(sp + 16, 7); m.sw(sp + 20, 2200); }
      else if (c === 5) { m.sw(sp + 16, 6); m.sw(sp + 20, 2200); }
      if ((m.lw(a + 2152) >>> 0) < (m.lw(sp + 20) >>> 0) && (m.lw(a + F) & 64) !== 0 &&
          cl(m, 0x800FA890, 0x800F8DC4, a) === 0 && cl(m, 0x800FA8A8, 0x800F8BA0, a, 0) !== 0)
        cl(m, 0x800FA8C0, 0x800F9900, a, m.lw(sp + 16));
    }
  });
  // ---- 800FA904(a): state 3, recover: timer - 1 (as a halfword: 0 - 1 never fires); at 0 swing again if the
  //      attack test passes, else approach (run)
  D(0x800FA904, 24, 1, 20, 16, (m, sp, a) => {
    const S = SC(m), v = (m.lhu(S + 4) - 1) & 0xFFFF;
    m.sh(S + 4, v);
    if (v !== 0) return;
    if (cl(m, 0x800FA958, 0x800F9C04, a) !== 0) cl(m, 0x800FA96C, 0x800F9E6C, a); else cl(m, 0x800FA984, 0x800F9D08, a, 1);
  });
  // ---- 800FA9C8(a): state 4, flinch: key 20 (clip 6) / 2 from the end -> approach (run)
  D(0x800FA9C8, 32, 1, 28, 24, (m, sp, a) => {
    m.sw(sp + 16, m.lh(a + 2142) === 6 ? 20 : 2);
    if (end(m, 0x800FAA18, a, m.lw(sp + 16)) !== 0) cl(m, 0x800FAA30, 0x800F9D08, a, 1);
  });
  // ---- 800FAA74(a): state 5, death: one key from the end every track stops (+13 = 0) and flags |= 0x10007
  D(0x800FAA74, 24, 1, 20, 16, (m, sp, a) => {
    if (end(m, 0x800FAA94, a, 1) === 0) return;
    cl(m, 0x800FAAAC, 0x800F9824, a, 0);
    m.sw(a + F, m.lw(a + F) | 4); m.sw(a + F, m.lw(a + F) | 1);
    m.sw(a + F, m.lw(a + F) | 0x10000); m.sw(a + F, m.lw(a + F) | 2);
  });
  // state 6 (800FAB60), every body (second table 800FB38C) and mode 4 (800FAD7C) are empty
  for (const x of [0x800FA4F4, 0x800FA5FC, 0x800FA8E0, 0x800FA9A4, 0x800FAA50, 0x800FAB3C, 0x800FAB60, 0x800FAB84,
    0x800FAD7C]) D(x, 8, 1, -1, 0, () => {});

  // ---- modes (table 800FB3A8 by +790): 0 -> mode 1; 1..3 the state (800FB370) then its body (800FB38C, index
  //      re-read after the state ran)
  D(0x800FABA8, 8, 1, -1, 0, (m, sp, a) => { m.sh(a + 790, 1); });
  const mode = (s1, s2) => (m, sp, a) => {
    jt(m, s1, m.lw((A(0x800FB370) + 4 * m.lh(a + 792)) | 0), a);
    jt(m, s2, m.lw((A(0x800FB38C) + 4 * m.lh(a + 792)) | 0), a);
  };
  D(0x800FABD8, 24, 1, 20, 16, mode(0x800FAC14, 0x800FAC44));
  D(0x800FAC64, 24, 1, 20, 16, mode(0x800FACA0, 0x800FACD0));
  D(0x800FACF0, 24, 1, 20, 16, mode(0x800FAD2C, 0x800FAD5C));

  // ---- 800FADA0(info, a): init: the type's tick entry, +2112 / +2116 data, +2150 = 800832D0(a, 0), the timer and
  //      the accumulator cleared (halfwords at 800FB3C4 / 800FB3C8)
  D(0x800FADA0, 32, 2, 28, 24, (m, sp, info, a) => {
    m.sw((0x800B87F0 + 4 * m.lw(info)) | 0, A(0x800FB248));
    m.sw(a + 2112, A(0x800FB154));
    m.sw(a + 2116, A(0x800FB34C));
    m.sh(a + 2150, ec(m, 0x800FAE18, E.stat, a, 0));
    m.sh(0x800FB3C4, 0); m.sh(0x800FB3C8, 0);
  });
  // ---- 800FAE54(a): the tick: scratch pointer, last frame's turn bits, the mode, the hit (flags bit 4: hit, then
  //      800809D8 and sound 6), then the wall separation
  D(0x800FAE54, 32, 1, 28, 24, (m, sp, a) => {
    m.sw(0x800FB3CC, 0x800FB3C0);
    const S = SC(m);
    m.sh(S + 2, m.lhu(S));
    m.sh(SC(m), 0);
    jt(m, 0x800FAEDC, m.lw((A(0x800FB3A8) + 4 * m.lh(a + 790)) | 0), a);
    if (m.lw(a + F) & 16) {
      m.sw(a + F, m.lw(a + F) & -17);
      cl(m, 0x800FAF20, 0x800FA138, a);
      ec(m, 0x800FAF2C, E.hitEnd, a);
      ec(m, 0x800FAF3C, E.snd, a, 6);
    }
    cl(m, 0x800FAF48, 0x800F8824, a);
  });

  const api = { PORT, setBank(off) { OFF = off; }, bank: () => OFF };
  if (typeof module !== 'undefined') module.exports = api; else self.PORT1F = api;
})();
