// Record 0x0F (the stage 3 room 13 crawler swarm, ten actors), ported from the game's MIPS function by function
// (the zombie.js / port12.js method).
//
// Works on PSX-shaped memory through zombie.js's zMem. Checked by shadow testing (tools/vm/rshadow.js, PORT=port0f.js).
// Record-local addresses are bank-0 addresses through A(); in 3/13 the record sits in bank 1 (0x80100000).
// Source: the disassembly of the loaded record (s3_13.bin, scratchpad r0fdis.py); every width and sign read off it.
// The per-actor scratch slot S (0x74 bytes at 0x800FAE20 + 0x74 * slot, current one in 0x800FB478):
//   +0 b live, +1 b hunt turn side, +2 b state (0 idle, 1 wander, 2 climb up, 3 climb down, 4 hunt, 5/6/7 leap from
//   floor/ceiling/wall, 8 latch, 9 drop), +3 b awake, +4 b wander turn side, +6 b wall index, +7 b visible,
//   +8 b checked, +9 b step sound counter, +10 h / +12 h timers, +14 h key count, +16 h last count, +18 h last key,
//   +20/+24/+28 this frame's velocity, +36 the actor's +0x1CC block (a copy of 0x80066320 at +40)
(function () {
  let OFF = 0x8000;
  const A = x => (x + OFF) >>> 0;
  const s16 = x => (x << 16) >> 16;
  const PORT = {};
  const P = (a, f) => { PORT[a.toString(16)] = f; return f; };
  const rc = (m, a, ...x) => { const f = PORT[a.toString(16)]; return f ? f(m, ...x) : m.call(A(a), ...x); };
  const jt = (m, fn, ...x) => { const f = PORT[((fn >>> 0) - OFF >>> 0).toString(16)]; return f ? f(m, ...x) : m.call(fn >>> 0, ...x); };
  const E = { rotv: 0x8006FE90, side: 0x8007C740, rand: 0x80011558, atk: 0x8008566C, atk2: 0x80084D44, snd: 0x80081010,
    die: 0x8008063C, hitEnd: 0x80081E94, stat: 0x800832D0, flagGet: 0x8008FDF0 };
  const PH = 0x31C, PX = 0x800A89C8, PZ = 0x800A89D0, Y = 0x19C;
  const SC = m => m.lw(A(0x800FB478));
  const inc = (m, a) => m.sh(a + PH, m.lhu(a + PH) + 1);
  const dist = (m, a) => m.lw(a + 0x868) >>> 0;
  const req = (m, a, n) => {                         // request sub n
    m.sb(a, 1); m.sh(a + 0x31A, n); m.sh(a + 0x860, n); m.sh(a + 0x85C, 1); m.sw(a + 0x8B0, 128);
    m.sw(a + 0x320, m.lw(a + 0x320) & 0xFFFF7FF3);
  };
  const keyHeld = (m, a) => { const c = m.lw(a + 0x1E0); return m.lhu(c + 20) === m.lhu(c + 14); };
  const lastKey = (m, a) => {                        // sign bit of the clip's last keyframe word (the 800F8078 idiom, n = 1)
    const c = m.lw(a + 0x1D8), t = (m.lw(m.lw(a + 0x88C) + 8) + 4) | 0;
    if (m.lb(c + 13) < 0) return m.lw((t + m.lhu(c + 20) * 4 - 4) | 0) >>> 31;
    return m.lw((m.lhu(c + 22) * 4 + t + 4) | 0) >>> 31;
  };
  const sdiv = (n, d) => d === 0 ? (n >= 0 ? -1 : 1) : (n / d) | 0;  // R3000 div, /0 included
  const lift = (m, a, d) => {                        // y and the model's +0xB0 by d, +0x880 cleared
    const k = m.lw(a + 0x8BC); m.sw(k + 0xB0, (m.lw(k + 0xB0) + d) | 0);
    m.sw(a + 0x880, 0); m.sw(a + Y, (m.lw(a + Y) + d) | 0);
  };
  const land = (m, a) => {                           // y += 80; 1 while still above the floor, else snapped to 0
    lift(m, a, 80);
    if (m.lw(m.lw(a + 0x8BC) + 0xB0) < 0) return 1;
    m.sw(a + Y, 0); m.sw(m.lw(a + 0x8BC) + 0xB0, 0); m.sw(a + 0x880, 0);
    return 0;
  };
  // the aggression check of wander / climbs: awake to the player, far, 60% and flag 0x40 -> state 4 (hunt)
  const aggr = (m, a) => {
    if (m.lbu(SC(m) + 7) === 0) return 0;
    if (dist(m, a) < 5000) return 0;
    if (m.call(E.rand) % 100 < 40) return 0;
    if (!(m.lw(a + 0x320) & 0x40)) return 0;
    m.sb(SC(m) + 2, 4); m.sh(a + PH, 0);
    return 1;
  };
  const vel = (m, a, s) => m.call(E.rotv, a + 0x1C4, SC(m) + 20, s);   // this frame's velocity along the facing

  // ---- 800F80AC(p, q): first room wall segment the move p->q crosses from its front side, else -1
  P(0x800F80AC, (m, p, q) => {
    const n = m.lbu(0x800B63E0);
    let s = m.lw(0x800B63E4);
    for (let i = 0; i < n; i++, s = (s + 20) | 0) {
      const x1 = m.lw(s), z1 = m.lw(s + 4), x2 = m.lw(s + 8), z2 = m.lw(s + 12);
      const ex = (x2 - x1) | 0, ez = (z2 - z1) | 0;
      const px = m.lw(p), pz = m.lw(p + 8), qx = m.lw(q), qz = m.lw(q + 8);
      const c1 = (Math.imul(ez, px - x1) - Math.imul(ex, pz - z1)) | 0;
      const c2 = (Math.imul(ez, qx - x1) - Math.imul(ex, qz - z1)) | 0;
      const dz = (qz - pz) | 0, dx = (qx - px) | 0;
      const c3 = (Math.imul(dz, x1 - px) - Math.imul(dx, z1 - pz)) | 0;
      const c4 = (Math.imul(dz, x2 - px) - Math.imul(dx, z2 - pz)) | 0;
      const sg = c => c > 0 ? 1 : -1;
      if (sg(c1) * sg(c2) >= 0) continue;
      if (sg(c3) * sg(c4) >= 0) continue;
      if (c1 <= 0) return i;
    }
    return -1;
  });

  // ---- 800F8254(actor, w): stick to wall w (0..3), 20 units off it; climbing up (state 2) faces up the wall
  P(0x800F8254, (m, a, w) => {
    const seg = (m.lw(0x800B63E4) + Math.imul(w, 20)) | 0, S = SC(m), up = m.lbu(S + 2) === 2;
    if (w < 0 || w > 3) return;
    if (w === 0 || w === 2) { m.sw(S + 28, 0); m.sw(a + 0x1A0, (m.lw(seg + 4) + (w === 0 ? -20 : 20)) | 0); }
    else { m.sw(S + 20, 0); m.sw(a + 0x198, (m.lw(seg) + (w === 1 ? 20 : -20)) | 0); }
    m.sh(a + 0x1C4, up ? 3072 : 1024);
    m.sh(a + 0x1C6, (up ? [2048, 1024, 0, 3072] : [0, 3072, 2048, 1024])[w]);
    m.sh(a + 0x1C8, 0);
  });

  // ---- 800F83FC(actor, lead, turn): 0 when the player is inside the +-113 cone; else turn toward the target
  // (the player, or `lead` x10 ahead of the player's facing) and return the signed step
  P(0x800F83FC, (m, a, lead, turn) => {
    const sp = m.push(112), T = sp + 16, F = sp + 32, O2 = sp + 48, O1 = sp + 64, R = sp + 80;
    if (lead === 0) { m.sw(T, m.lw(PX)); m.sw(T + 4, m.lw(0x800A89CC)); m.sw(T + 8, m.lw(PZ)); }
    else {
      m.call(E.rotv, 0x800A89F4, T, -100);
      m.sw(T, (Math.imul(Math.imul(m.lw(T), 10), lead) + m.lw(PX)) | 0);
      m.sw(T + 8, (Math.imul(Math.imul(m.lw(T + 8), 10), lead) + m.lw(PZ)) | 0);
    }
    m.sh(R + 4, 0); m.sh(R, 0); m.sh(R + 2, m.lhu(a + 0x1C6) - 113);
    m.call(E.rotv, R, O1, -100);
    m.sw(O1, (m.lw(O1) + m.lw(a + 0x198)) | 0); m.sw(O1 + 8, (m.lw(O1 + 8) + m.lw(a + 0x1A0)) | 0);
    m.sh(R + 2, m.lhu(R + 2) + 226);
    m.call(E.rotv, R, O2, -100);
    m.sw(O2, (m.lw(O2) + m.lw(a + 0x198)) | 0); m.sw(O2 + 8, (m.lw(O2 + 8) + m.lw(a + 0x1A0)) | 0);
    let r = 0;
    if (!(m.call(E.side, a + 0x198, O1, m.lw(PX), m.lw(PZ)) > 0 && m.call(E.side, a + 0x198, O2, m.lw(PX), m.lw(PZ)) < 0)) {
      m.call(E.rotv, a + 0x1C4, F, -100);
      m.sw(F, (m.lw(F) + m.lw(a + 0x198)) | 0); m.sw(F + 8, (m.lw(F + 8) + m.lw(a + 0x1A0)) | 0);
      const d = m.call(E.side, a + 0x198, F, m.lw(T), m.lw(T + 8)) >= 0 ? turn : -turn;
      m.sh(a + 0x1C6, (m.lhu(a + 0x1C6) + d) & 4095);
      r = s16(d);
    }
    m.pop(112);
    return r;
  });

  // ---- 800F860C: state 4, hunt: circle for 10-19 frames, steer until facing the player, pause; sub 2 when close
  P(0x800F860C, (m, a) => {
    let st = m.lh(a + PH);
    if (st === 0) {
      m.sb(SC(m) + 1, m.call(E.rand) & 1);
      m.sh(SC(m) + 10, m.call(E.rand) % 10 + 10); inc(m, a); st = 1;
    }
    if (st === 1) {
      m.sh(a + 0x1C6, m.lhu(a + 0x1C6) + (m.lbu(SC(m) + 1) === 0 ? 16 : -16));
      const S = SC(m);
      if (m.lh(S + 10) > 0) { m.sh(S + 10, m.lhu(S + 10) - 1); st = -1; }
      else { m.sh(SC(m) + 10, m.call(E.rand) % 10 + 10); inc(m, a); st = 2; }
    }
    if (st === 2) { if (rc(m, 0x800F83FC, a, 0, 160) !== 0) st = -1; else { inc(m, a); st = 3; } }
    if (st === 3) {
      const S = SC(m);
      if (m.lh(S + 10) > 0) m.sh(S + 10, m.lhu(S + 10) - 1);
      else { m.sh(SC(m) + 10, m.call(E.rand) % 10 + 10); m.sh(a + PH, 0); }
    }
    vel(m, a, -80);
    if (dist(m, a) < 6000) req(m, a, 2);
  });

  // ---- 800F88B8: state 1, wander: random arc, climb the first wall walked into, idle again at random
  P(0x800F88B8, (m, a) => {
    let ph = m.lh(a + PH);
    if (ph === 0) {
      m.sh(SC(m) + 10, 45);
      m.sh(SC(m) + 12, m.call(E.rand) % 16 + 16);
      m.sb(SC(m) + 4, m.call(E.rand) & 1); inc(m, a); ph = 1;
    }
    if (ph !== 1) return;
    if (aggr(m, a)) return;
    vel(m, a, -80);
    let S = SC(m);
    if (m.lh(S + 12) !== 0) {
      m.sh(a + 0x1C6, m.lhu(a + 0x1C6) + (m.lbu(S + 4) === 0 ? 32 : -32));
      S = SC(m); m.sh(S + 12, m.lhu(S + 12) - 1);
    }
    const sp = m.push(72), Pp = sp + 24, Q = sp + 40;
    S = SC(m);
    const x = m.lw(a + 0x198), y = m.lw(a + Y), z = m.lw(a + 0x1A0);
    m.sw(Pp, x); m.sw(Pp + 4, y); m.sw(Pp + 8, z);
    m.sw(Q, (x + m.lw(S + 20)) | 0); m.sw(Q + 4, (y + m.lw(S + 24)) | 0); m.sw(Q + 8, (z + m.lw(S + 28)) | 0);
    const r = rc(m, 0x800F80AC, Pp, Q);
    if (r !== -1) {
      m.sb(SC(m) + 2, m.lw(a + Y) === 0 ? 2 : 3);
      rc(m, 0x800F8254, a, r);
      m.sb(SC(m) + 6, r);
    } else {
      S = SC(m);
      if (m.lh(S + 10) !== 0) m.sh(S + 10, m.lhu(S + 10) - 1);
      else if (m.call(E.rand) % 100 < 20) req(m, a, 0);
      else m.sh(a + PH, 0);
    }
    m.pop(72);
  });

  const WALL_YAW = [0, 3072, 2048, 1024];
  // ---- 800F8C24: state 2, climb up the wall to the ceiling (y -3000), then lie on it facing away from the wall
  P(0x800F8C24, (m, a) => {
    if (((m.lw(a + Y) + 2700) >>> 0) < 1101 && aggr(m, a)) return;
    lift(m, a, -80);
    if (m.lw(a + Y) >= -3000) return;
    m.sw(a + Y, -3000); m.sw(m.lw(a + 0x8BC) + 0xB0, -3000);
    const w = m.lbu(SC(m) + 6);
    if (w <= 3) { m.sh(a + 0x1C4, 0); m.sh(a + 0x1C6, WALL_YAW[w]); m.sh(a + 0x1C8, 2048); }
    m.sb(SC(m) + 2, 1);
  });

  // ---- 800F8DE4: state 3, climb down the wall to the floor, then stand facing away from the wall
  P(0x800F8DE4, (m, a) => {
    if (((m.lw(a + Y) + 2700) >>> 0) < 1101 && aggr(m, a)) return;
    if (land(m, a)) return;
    const w = m.lbu(SC(m) + 6);
    m.sw(a + Y, 0); m.sw(m.lw(a + 0x8BC) + 0xB0, 0);
    if (w <= 3) { m.sh(a + 0x1C4, 0); m.sh(a + 0x1C6, WALL_YAW[w]); m.sh(a + 0x1C8, 0); }
    m.sb(SC(m) + 2, 1);
  });

  // the shared flight of the three leaps. fly: rise by S+10 along the facing; up = this leap's "reached the top" test
  const fly = (m, a, up) => {
    vel(m, a, -80);
    lift(m, a, -m.lh(SC(m) + 10));
    if (up(m.lw(a + Y))) inc(m, a);
  };
  const aim = (m, a) => {                            // close in until near; when S+12 runs out, phase 4
    if (dist(m, a) < 601) inc(m, a); else vel(m, a, -80);
    const S = SC(m);
    if (m.lh(S + 12) <= 0) m.sh(a + PH, 4);
    m.sh(S + 12, m.lhu(S + 12) - 1);
  };
  const latch = (m, a) => {                          // 1 when it latched on (state 8, sub 1); else phase on
    if ((m.lw(a + 0x320) & 0x40) && m.lw(a + Y) < -1399) { m.sb(SC(m) + 2, 8); req(m, a, 1); return 1; }
    inc(m, a); return 0;
  };
  const fall = (m, a) => { if (land(m, a)) return; m.sb(SC(m) + 2, 1); req(m, a, 1); };
  const launch = (m, a, n) => {                      // S+10 = the climb speed that reaches the player's height in time
    const r = m.call(E.rand) % 40, q = sdiv(n(r), Math.floor(dist(m, a) / 80));
    const S = SC(m); m.sh(S + 12, 500); m.sh(S + 10, -q); inc(m, a);
  };

  // ---- 800F8FBC: state 5, leap from the floor
  P(0x800F8FBC, (m, a) => {
    const d = rc(m, 0x800F83FC, a, 0, 128), ph = m.lh(a + PH);
    if ((ph >>> 0) >= 5) return;
    switch (ph) {
      case 0: lift(m, a, -8); if (d !== 0) return; launch(m, a, r => -1600 - r); return;
      case 1: fly(m, a, y => y < -1499);     // falls through
      case 2: aim(m, a); return;
      case 3: if (latch(m, a)) return;       // falls through
      case 4: fall(m, a); return;
    }
  });

  // ---- 800F9330: state 6, leap from the ceiling: roll off it, then the floor leap's flight
  // (its timeout sets phase 4 like the floor leap, but here phase 4 is the aim step: see enemy-ai.md)
  P(0x800F9330, (m, a) => {
    const d = rc(m, 0x800F83FC, a, 0, 128), ph = m.lh(a + PH);
    if ((ph >>> 0) >= 7) return;
    switch (ph) {
      case 0: { const S = SC(m); m.sh(S + 10, 0); m.sh(S + 12, 0); inc(m, a); }   // falls through
      case 1: {
        lift(m, a, 64); m.sh(a + 0x1C8, m.lhu(a + 0x1C8) - 128);
        const S = SC(m); m.sh(S + 10, m.lhu(S + 10) + 128);
        if (m.lh(S + 10) < 1024) return;
        m.sh(S + 10, 0); inc(m, a); m.sh(a + 0x1C8, 0); return;
      }
      case 2: if (d !== 0) { lift(m, a, 8); return; } launch(m, a, r => (r - 1600 - m.lw(a + Y)) | 0); return;
      case 3: fly(m, a, y => !(y < -1500));  // falls through
      case 4: aim(m, a); return;
      case 5: if (latch(m, a)) return;       // falls through
      case 6: fall(m, a); return;
    }
  });

  // ---- 800F9744: state 7, leap from a wall: turn off it, then the same flight
  P(0x800F9744, (m, a) => {
    const d = rc(m, 0x800F83FC, a, 0, 128), ph = m.lh(a + PH);
    if ((ph >>> 0) >= 7) return;
    switch (ph) {
      case 0: { const S = SC(m); m.sh(S + 10, 0); m.sh(S + 12, m.lh(a + 0x1C4) < 2049 ? -128 : 128); inc(m, a); }   // falls through
      case 1: {
        lift(m, a, 16);
        const S = SC(m); m.sh(a + 0x1C4, m.lhu(a + 0x1C4) + m.lhu(S + 12)); m.sh(S + 10, m.lhu(S + 10) + 128);
        if (m.lh(S + 10) < 1024) return;
        m.sh(S + 10, 0); inc(m, a); m.sh(a + 0x1C4, 0); return;
      }
      case 2: if (d !== 0) { lift(m, a, 8); return; } launch(m, a, r => { let n = (-1600 - m.lw(a + Y)) | 0; if (n < 0) n = -n; return (n + r) | 0; }); return;
      case 3: fly(m, a, y => !(y < -1500));  // falls through
      case 4: aim(m, a); return;
      case 5: if (latch(m, a)) return;       // falls through
      case 6: fall(m, a); return;
    }
  });

  // ---- 800F9B88: state 8, latched onto the player: flip over, bite (attack 7) when on the player's back, drop off
  P(0x800F9B88, (m, a) => {
    const ph = m.lh(a + PH);
    if ((ph >>> 0) >= 11) return;
    switch (ph) {
      case 0: {
        const S = SC(m); m.sh(S + 10, 0); m.sh(S + 12, 0); inc(m, a);
        if (m.lw(0x800A3040) !== 0) m.sh(a + PH, 10);
      }   // falls through
      case 1: {
        if (dist(m, a) >= 401) vel(m, a, -140);
        m.sh(a + 0x1C4, m.lhu(a + 0x1C4) - 128);
        const S = SC(m); m.sh(S + 10, m.lhu(S + 10) + 128);
        if (m.lh(S + 10) < 1024) return;
        m.sh(S + 10, 0); m.sh(S + 12, 0); inc(m, a); return;
      }
      case 2: {
        if ((m.lw(a + 0x320) & 0x40) && m.lw(0x800A3040) === 0 && dist(m, a) < 501) {
          let dy = (m.lh(0x800A89F6) - m.lh(a + 0x1C6)) | 0; if (dy < 0) dy = -dy;
          if (((dy - 1149) & 0xFFFF) < 1799) {
            const S = SC(m); m.sh(S + 12, m.lhu(S + 12) + 1);
            if (m.lh(S + 12) < 20) return;
            if (m.lw(0x800B7F6C) === 1 && m.lw(0x800B87C8) === 0) { m.call(E.atk, a, 7, 0); m.call(E.atk2, a); }
          }
        }
        const S = SC(m); m.sh(S + 10, 0); m.sh(S + 12, 0); inc(m, a); return;
      }
      case 3: {
        m.sh(a + 0x1C4, m.lhu(a + 0x1C4) + 128);
        const S = SC(m); m.sh(S + 10, m.lhu(S + 10) + 128);
        if (m.lh(S + 10) >= 1024) inc(m, a);
      }   // falls through
      case 4: {
        const S = SC(m);
        if (m.lh(S + 12) !== 0) {
          if (m.lh(S + 10) >= 1024) { m.sb(SC(m) + 2, 1); req(m, a, 1); return; }
          m.sh(a + 0x1C4, m.lhu(a + 0x1C4) + 128); m.sh(S + 10, m.lhu(S + 10) + 128); return;
        }
        if (land(m, a)) return;
        m.call(E.snd, a, 3); m.sh(SC(m) + 12, 1); return;
      }
      case 10:
        if (land(m, a)) return;
        m.call(E.snd, a, 3); m.sb(SC(m) + 2, 1); req(m, a, 1); return;
    }
  });

  // ---- 800F9F84: state 9, shot down: fall with doubling speed, then sub 4 (death)
  P(0x800F9F84, (m, a) => {
    const ph = m.lh(a + PH);
    if (ph === 0) { m.sh(SC(m) + 10, 128); inc(m, a); }
    else if (ph !== 1) return;
    lift(m, a, m.lh(SC(m) + 10));
    if (m.lw(m.lw(a + 0x8BC) + 0xB0) < 0) { const S = SC(m); m.sh(S + 10, m.lhu(S + 10) << 1); return; }
    m.sw(a + Y, 0); m.sw(m.lw(a + 0x8BC) + 0xB0, 0); m.sw(a + 0x880, 0);
    m.call(E.snd, a, 3); req(m, a, 4);
  });

  // ---- sub 0 (800FA0A8): idle; wakes (state 1) once awake, then waits 45 frames and walks 80% of the time
  P(0x800FA0A8, (m, a) => {
    if (keyHeld(m, a)) return;
    const S = SC(m), st = m.lbu(S + 2);
    if (st === 0) { if (m.lbu(S + 3) !== 0) m.sb(S + 2, 1); return; }
    if (st !== 1) return;
    const ph = m.lh(a + PH);
    if (ph === 0) { m.sh(S + 10, 45); inc(m, a); }
    else if (ph !== 1) return;
    const T = SC(m);
    if (m.lh(T + 10) !== 0) { m.sh(T + 10, m.lhu(T + 10) - 1); return; }
    if (m.call(E.rand) % 100 < 20) m.sh(a + PH, 0); else req(m, a, 1);
  });

  // ---- sub 1 (800FA1FC): move: step sound every 10th frame, then the state's handler
  P(0x800FA1FC, (m, a) => {
    if (keyHeld(m, a)) return;
    let S = SC(m);
    if (m.lbu(S + 2) !== 8) {
      if (m.lbu(S + 9) % 10 === 0) m.call(E.snd, a, 1);
      S = SC(m); m.sb(S + 9, m.lbu(S + 9) + 1);
    }
    switch (m.lbu(SC(m) + 2)) {
      case 1: rc(m, 0x800F88B8, a); return;
      case 2: rc(m, 0x800F8C24, a); return;
      case 3: rc(m, 0x800F8DE4, a); return;
      case 4: { const y = m.lw(a + Y); if (y === 0 || y < -2999) rc(m, 0x800F860C, a); else req(m, a, 2); return; }
      case 8: rc(m, 0x800F9B88, a); return;
    }
  });

  // ---- sub 2 (800FA384): crouch; at the clip's end pick the leap by where it sits (floor 5, ceiling 6, wall 7), sub 3
  P(0x800FA384, (m, a) => {
    if (keyHeld(m, a)) return;
    if (m.lbu(SC(m) + 2) === 9) { rc(m, 0x800F9F84, a); return; }
    if (!lastKey(m, a)) return;
    const y = m.lw(a + Y);
    m.sb(SC(m) + 2, y === 0 ? 5 : y < -2999 ? 6 : 7);
    req(m, a, 3);
  });

  // ---- sub 3 (800FA93C): leap; a sound on the clip's first key
  P(0x800FA93C, (m, a) => {
    if (keyHeld(m, a)) return;
    const S = SC(m);
    if (m.lh(S + 14) === 1 && m.lh(S + 16) !== 1) m.call(E.snd, a, 0);
    switch (m.lbu(SC(m) + 2)) {
      case 5: rc(m, 0x800F8FBC, a); return;
      case 6: rc(m, 0x800F9330, a); return;
      case 7: rc(m, 0x800F9744, a); return;
    }
  });

  // ---- sub 4 (800FA4BC): death; at the clip's end clear every part's +13/+16 and set flags 0x10007
  P(0x800FA4BC, (m, a) => {
    if (keyHeld(m, a)) return;
    if (!lastKey(m, a)) return;
    const n = m.lw(a + 0x1D0);
    for (let i = 0; i < n; i++) { const p = m.lw(a + 0x1D4 + i * 4); m.sb(p + 13, 0); m.sh(p + 16, 0); }
    m.sw(a + 0x320, m.lw(a + 0x320) | 0x10007);
  });

  // ---- mode handlers: 0 -> mode 1; 1..3 run the sub; 4 nothing
  P(0x800FAA18, (m, a) => { m.sh(a + 0x316, 1); });
  for (const h of [0x800FAA24, 0x800FAA60, 0x800FAA9C]) P(h, (m, a) => { jt(m, m.lw(A(0x800FADF8) + m.lh(a + 0x318) * 4), a); });
  P(0x800FAAD8, () => {});

  // ---- 800FA58C(slot, actor): spawn init
  P(0x800FA58C, (m, p, a) => {
    const i = m.lbu(a + 0x314);
    m.sw((Math.imul(m.lw(p), 4) + 0x800B87F0) | 0, A(0x800FADC0));
    m.sw(a + 0x840, A(0x800FACCC)); m.sw(a + 0x844, A(0x800FADE8));
    const v = m.call(E.stat, a, 0);
    const S = (A(0x800FAE20) + Math.imul(i, 116)) | 0;
    m.sh(a + 0x866, v); m.sw(a + 0x1CC, (S + 36) | 0); m.sw(a + 0x320, m.lw(a + 0x320) | 0x100);
    m.sw(S + 112, 0);
    for (let k = 0; k < 32; k += 4) m.sw(S + 40 + k, m.lw(0x80066320 + k));
    m.sb(S, 0); m.sb(S + 3, 0); m.sb(S + 7, 0); m.sb(S + 8, 0);
    m.sb(S + 9, m.call(E.rand)); m.sb(S + 2, 0);
  });

  // ---- 800FA6A8: the per-frame tick
  P(0x800FA6A8, (m, a) => {
    m.sw(A(0x800FB478), (A(0x800FAE20) + Math.imul(m.lbu(a + 0x314), 116)) | 0);
    let S = SC(m);
    if (m.lb(S) === 0) m.sb(S, 1);
    S = SC(m); m.sw(S + 28, 0); m.sw(S + 24, 0); m.sw(S + 20, 0);
    if (m.lbu(S + 8) === 0 && m.lw(0x800A8A5C) === 3) {
      m.sb(S + 3, 1);
      if (m.lw(0x800B4218) === 13) {
        // 3/13: hidden (scale 0) until story bit 122; then shown and awake to the player for good
        if (m.call(E.flagGet, 0x80063750, 122) !== 0) {
          m.sw(a + 0x170, 4096); m.sw(a + 0x174, 4096); m.sw(a + 0x178, 4096);
          m.sb(SC(m) + 7, 1); m.sb(SC(m) + 8, 1);
        } else { m.sw(a + 0x170, 0); m.sw(a + 0x174, 0); m.sw(a + 0x178, 0); }
      }
    }
    let c = m.lw(a + 0x1E0);
    if (m.lhu(c + 22) < m.lhu(c + 20)) m.sh(SC(m) + 14, 0);
    else {
      S = SC(m); m.sh(S + 16, m.lhu(S + 14));
      if (m.lh(S + 18) !== m.lhu(m.lw(a + 0x1E0) + 20)) m.sh(S + 14, m.lhu(S + 14) + 1);
      m.sh(SC(m) + 18, m.lhu(m.lw(a + 0x1E0) + 20));
    }
    jt(m, m.lw(A(0x800FAE0C) + m.lh(a + 0x316) * 4), a);
    S = SC(m);
    m.sw(a + 0x198, (m.lw(a + 0x198) + m.lw(S + 20)) | 0);
    m.sw(a + 0x1A0, (m.lw(a + 0x1A0) + m.lw(S + 28)) | 0);
    const f = m.lw(a + 0x320);
    if (f & 0x10) {                                  // hit: one shot kills (hp 0); falls (state 9) off walls/ceiling
      m.sw(a + 0x320, f & ~0x10);
      m.call(E.snd, a, 2);
      const y = m.lw(a + Y); m.sh(a + 0x31E, 0);
      req(m, a, y !== 0 ? 2 : 4);
      m.sb(SC(m) + 2, 9);
      if (m.lh(a + 0x31E) <= 0) m.call(E.die, a, m.lh(a + 0x850));
      m.sh(a + 0x324, 0xFFFF);
      m.call(E.hitEnd, a);
    }
  });

  const api = { PORT, setBank(off) { OFF = off; }, bank: () => OFF };
  if (typeof module !== 'undefined') module.exports = api; else self.PORT0F = api;
})();
