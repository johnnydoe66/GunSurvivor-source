// Record 0x10 (the wall/ceiling crawler: s0_5 bank 1, s12_12 bank 0), ported from the game's MIPS function by function
// (the zombie.js / port12.js / port0f.js / port0b.js / port0c.js / port0d.js method).
//
// Works on PSX-shaped memory through zombie.js's zMem. Checked by shadow testing (tools/vm/rshadow.js, PORT=port10.js).
// Record-local addresses are bank-0 addresses through A().
// Source: re-decomp/decomp/enemprog/enem10.c, with every width, sign and immediate checked against the disassembly of
// the loaded record (scratchpad r10.dis). andi/ori immediates are zero-extended: "ori -15360" is | 0xC400.
// The per-actor scratch slot S (0x4C bytes at 0x800FDC90 + 0x4C * slot, current one in 0x800FDEA4):
//   +0 list-2 wall index, +4 wall height, +8 wall distance, +12 timer, +16 timer / fall speed, +20 timer / count,
//   +24 follow side (0 none, 1 left, 2 right), +28 follow target yaw, +32 h target yaw, +34 h remaining turn,
//   +36 h bits (0x8000 turn +, 0x4000 turn -, 0x2000/0x1000/0x800/0x400/0x200/0x100/0x80/0x40/0x20), +38 h,
//   +40 h saved pitch, +42 h zig-zag counter (bit 15 = side), +44/48/52 leap step, +60/64/68 leap drift
// Record-wide: FDEB0..FDEBC segment start copy, FDEC0..FDEC8 segment end, FDED0 velocity pointer, FDED4 hit count
//   (the wall-slide test 841C/820C/8078).
(function () {
  let OFF = 0;
  const A = x => (x + OFF) >>> 0;
  const s16 = x => (x << 16) >> 16;
  const PORT = {};
  const P = (a, f) => { PORT[a.toString(16)] = f; return f; };
  const rc = (m, a, ...x) => { const f = PORT[a.toString(16)]; return f ? f(m, ...x) : m.call(A(a), ...x); };
  const jt = (m, fn, ...x) => { const f = PORT[((fn >>> 0) - OFF >>> 0).toString(16)]; return f ? f(m, ...x) : m.call(fn >>> 0, ...x); };
  const sdiv = (n, d) => d === 0 ? (n >= 0 ? -1 : 1) : (n / d) | 0;  // R3000 div, /0 included
  const half = v => (v + (v >>> 31)) >> 1;                           // v / 2 rounded toward zero (srl 31, addu, sra 1)
  const E = { c54: 0x80080C54, bc0: 0x80080BC0, c2c: 0x80080C2C, b60: 0x80080B60, fde0: 0x8007FDE0,
    rotv2: 0x80083164, rotv: 0x8006FE90, stat: 0x800832D0, snd: 0x80081010, die: 0x8008063C, hitFx: 0x80081E94,
    hitEnd: 0x800809D8, sqrt: 0x8002AB6C, segdist: 0x8007C53C, side: 0x8007C740, atk: 0x8008566C, atk2: 0x80084D44,
    rand: 0x80011558, fx: 0x8009980C, chase: 0x8007FB08, proj: 0x8007C6E4, partA: 0x800A05B8, partB: 0x800A05C8 };
  const PX = 0x800A89C8, PZ = 0x800A89D0, F = 800;
  const SC = m => m.lw(A(0x800FDEA4));
  const s36 = m => m.lhu(SC(m) + 36);
  const or36 = (m, v) => { const S = SC(m); m.sh(S + 36, m.lhu(S + 36) | v); };
  const and36 = (m, v) => { const S = SC(m); m.sh(S + 36, m.lhu(S + 36) & v); };
  const turning = m => (m.lh(SC(m) + 36) & 0xC000) !== 0;
  const inc = (m, a) => m.sh(a + 796, m.lhu(a + 796) + 1);
  const rnd = m => m.call(E.rand) & 0xFF;
  const clip = (m, a) => m.lh(a + 2142);
  const c54 = (m, a, s, c, t) => m.call(E.c54, a, s, c, t);
  const bc0 = (m, a, s, c) => m.call(E.bc0, a, s, c);
  const c2c = (m, a, c, t) => m.call(E.c2c, a, c, t);
  const fx = (m, p, b, c, d, t) => m.call(E.fx, p, b, c, d, t);
  const zeroVel = (m, a) => { m.sw(a + 2180, 0); m.sw(a + 2176, 0); m.sw(a + 2172, 0); };
  const zeroT = m => { const S = SC(m); m.sw(S + 20, 0); m.sw(S + 16, 0); m.sw(S + 12, 0); };
  const sndTick = (m, a) => { if ((m.lw(0x800635A0) & 15) === 0) m.call(E.snd, a, 2); };
  // rotation word 452/454 is one of the eight upright / upside-down / wall poses with no tilt
  const aligned = (m, a) => {
    const w = m.lw(a + 452);
    if ((w & 0x04000400) === 0x04000000) return true;
    const u = w & 0x0FFF0FFF;
    return u === 0 || u === 0x800 || u === 0x08000000 || u === 0x08000800;
  };

  // ---- 800F8030(p): count of the part records from p (stride 92, ends at a negative +914) in state 3 or 4
  P(0x800F8030, (m, p) => {
    let n = 0;
    while (m.lh(p + 914) >= 0) { if (((m.lhu(p + 922) - 3) >>> 0) < 2) n++; p = (p + 92) | 0; }
    return n;
  });

  // ---- 800F8078(seg, p, o): project o onto the wall, step it off the wall's front one unit at a time,
  // then o and the velocity pointer's x/z = that point (y = 0), and one more hit
  P(0x800F8078, (m, s, p, o) => {
    const sp = m.push(72);
    m.sw(sp + 20, 0); m.sw(sp + 16, m.lw(s)); m.sw(sp + 24, m.lw(s + 4));
    m.sw(sp + 36, 0); m.sw(sp + 32, m.lw(s + 8)); m.sw(sp + 40, m.lw(s + 12));
    m.sw(sp + 48, m.lw(o)); m.sw(sp + 52, m.lw(o + 8));
    m.call(E.proj, sp + 16, sp + 32, sp + 48, sp + 52);
    const t0 = (m.lw(s + 8) - m.lw(s)) | 0, a0 = (m.lw(s + 12) - m.lw(s + 4)) | 0;
    let d = (t0 >> 31) & 2;
    if (a0 < 0) d |= 1;
    for (;;) {
      const x = m.lw(sp + 48), z = m.lw(sp + 52);
      if (((Math.imul(a0, (x - m.lw(s)) | 0) - Math.imul(t0, (z - m.lw(s + 4)) | 0)) | 0) <= 0) break;
      m.sw(sp + 16, (x - m.lw(o)) | 0); m.sw(sp + 24, (z - m.lw(o + 8)) | 0);
      m.sw(sp + 48, (x + (d === 0 || d === 2 ? -1 : 1)) | 0);
      m.sw(sp + 52, (z + (d < 2 ? 1 : -1)) | 0);
    }
    const x = m.lw(sp + 48), z = m.lw(sp + 52), v = m.lw(A(0x800FDED0)), n = m.lw(A(0x800FDED4));
    m.sw(o + 4, 0); m.sw(o, x); m.sw(o + 8, z);
    m.sw(v, x); m.sw(v + 8, z);
    m.sw(A(0x800FDED4), (n + 1) | 0);
    m.pop(72);
  });

  // ---- 800F820C: every list-2 wall (stride 20) within 60000 in z that the move FDEB0 -> FDEC0 reaches from the
  // front gets 8078; stops after two
  P(0x800F820C, (m) => {
    m.sw(A(0x800FDED4), 0);
    const n = m.lbu(0x800B63E0), P0 = A(0x800FDEB0), Q = A(0x800FDEC0);
    let s = m.lw(0x800B63E4);
    for (let i = 0; i < n; i++, s = (s + 20) | 0) {
      const ez = m.lw(Q + 8), s1 = m.lw(s + 4), t7 = (ez - s1) | 0;
      if (60000 < (t7 < 0 ? (-t7) | 0 : t7)) continue;
      const px = m.lw(P0), pz = m.lw(P0 + 8), ex = m.lw(Q), s0 = m.lw(s), s2 = m.lw(s + 8), s3 = m.lw(s + 12);
      const t5 = (Math.imul((ez - pz) | 0, (s0 - px) | 0) - Math.imul((ex - px) | 0, (s1 - pz) | 0)) | 0;
      const t2 = (Math.imul((ez - pz) | 0, (s2 - px) | 0) - Math.imul((ex - px) | 0, (s3 - pz) | 0)) | 0;
      const a0 = (Math.imul((s3 - s1) | 0, (ex - s0) | 0) - Math.imul((s2 - s0) | 0, t7)) | 0;
      if (a0 < 0) continue;
      const v1 = (Math.imul((s3 - s1) | 0, (px - s0) | 0) - Math.imul((s2 - s0) | 0, (pz - s1) | 0)) | 0;
      const pass1 = !((t5 < 0 && t2 < 0) || (t5 > 0 && t2 > 0));
      const pass2 = v1 < 0 || a0 === 0 || v1 === 0;
      if (pass1 && pass2 && ((t5 + t2 + a0 + v1) | 0) !== 0) rc(m, 0x800F8078, s, P0, Q);
      if (m.lw(A(0x800FDED4)) >= 2) return;
    }
  });

  // ---- 800F841C(p, v): wall-slide test of the move p -> p + v; returns the number of walls hit
  P(0x800F841C, (m, p, v) => {
    const T = A(0x800FDEB0), Q = A(0x800FDEC0);
    for (let i = 0; i < 16; i += 4) m.sw(T + i, m.lw(p + i));
    m.sw(Q, (m.lw(p) + m.lw(v)) | 0); m.sw(Q + 4, (m.lw(p + 4) + m.lw(v + 4)) | 0);
    const z = (m.lw(p + 8) + m.lw(v + 8)) | 0;
    m.sw(A(0x800FDED0), v);
    m.sw(Q + 8, z);
    rc(m, 0x800F820C);
    return m.lw(A(0x800FDED4));
  });

  // ---- 800F84AC: a wall hit stops the actor: velocity 0, bit 0x40, 853C, mode 4
  P(0x800F84AC, (m, a) => {
    if ((rc(m, 0x800F841C, a + 408, a + 2172) << 16) === 0) return;
    zeroVel(m, a); or36(m, 0x40);
    rc(m, 0x800F853C, a);
    m.sh(a + 790, 4);
  });

  // ---- 800F8510: velocity = facing x speed
  P(0x800F8510, (m, a) => { m.call(E.rotv2, a + 452, a + 2172, m.lh(a + 2150)); });

  // ---- 800F853C: wall-hit or close-range reaction clips (14 on the ceiling, 25 / 15 otherwise)
  P(0x800F853C, (m, a) => {
    let S = SC(m), v = m.lhu(S + 36);
    if (v & 0x40) {
      m.sh(S + 36, v & 0xFFBF);
      if (m.lw(a + F) & 0x200) c54(m, a, 14, 0, 4); else c54(m, a, 25, clip(m, a), 4);
      return;
    }
    if (m.call(E.fde0, a) >= 4001) { and36(m, 0xF7FF); return; }
    S = SC(m); v = m.lhu(S + 36);
    if (v & 0x800) return;
    m.sh(S + 36, v | 0x800);
    if (rnd(m) >= 76) return;
    if (m.lw(a + F) & 0x200) { c54(m, a, 14, 0, 4); return; }
    if (aligned(m, a)) return;
    c54(m, a, 15, clip(m, a), 4);
  });

  // ---- 800F8684: the player in the 40 cone: lunge (19) when close with bit 0x2000, else spit (18) within 6000
  P(0x800F8684, (m, a) => {
    if (!(m.lw(a + F) & 0x40)) return;
    if (rc(m, 0x800F9D3C, a, 40) === 0) return;
    const v = s36(m);
    if (v & 0x2000) {
      if (m.call(E.fde0, a) >= 1001) return;
      bc0(m, a, 19, clip(m, a) === 3 ? 4 : 6);
    } else {
      if (v & 0x20) return;
      if (m.call(E.fde0, a) >= 6001) return;
      if (clip(m, a) === 3) bc0(m, a, 18, 3); else c54(m, a, 18, 2, 2);
    }
  });

  // ---- 800F8798: zig-zag step (S+42 counts 17 on the floor, 65 on walls, bit 15 = side); wall walkers keep
  // their height between -600 and the wall top + 600. The rotated vector goes to an unused stack buffer.
  P(0x800F8798, (m, a) => {
    const sp = m.push(56), R = sp + 16, B = sp + 24;
    let S = SC(m);
    const sg = (m.lh(S + 42) & 0x8000) ? 1024 : -1024;
    const spd = () => (64 - (m.lhu(S + 42) & 0x7FFF)) | 0;
    m.sh(R, m.lhu(a + 452));
    if (m.lw(a + 412) !== 0 && !(m.lw(a + F) & 0x200)) {
      m.sh(R + 2, m.lhu(a + 454)); m.sh(R + 4, m.lhu(a + 456) + sg);
      m.call(E.rotv2, R, B, spd());
      const y = (m.lw(a + 412) + m.lw(a + 2176)) | 0;
      if (y >= -599) { m.sw(a + 412, -600); m.sw(a + 2176, 0); }
      else {
        const h = (m.lw(SC(m) + 4) + 600) | 0;
        if (y < h) { m.sw(a + 412, h); m.sw(a + 2176, 0); }
      }
    } else {
      m.sh(R + 2, m.lhu(a + 454) + sg); m.sh(R + 4, m.lhu(a + 456));
      m.call(E.rotv2, R, B, (m.lw(a + F) & 0x200) ? spd() : 64);
    }
    const lim = m.lw(a + 412) !== 0 ? 65 : 17;
    S = SC(m);
    const n = (m.lhu(S + 42) + 1) | 0;
    m.sh(S + 42, n);
    if ((n & 0x7FFF) >= lim) m.sh(S + 42, (n ^ 0x8000) & 0x8000);
    m.pop(56);
  });

  // ---- 800F8AE0: idle -> crawl decision (16 on the floor, 17 off it); flag 0x10 (hit) may drop to 18 instead
  P(0x800F8AE0, (m, a) => {
    let go = false;
    if (s36(m) & 0x100) go = true;
    else if (m.lw(a + F) & 0x10) {
      if (rnd(m) < 127) go = true;
      else {
        const S = SC(m);
        m.sw(S + 12, 0); m.sh(S + 36, (m.lhu(S + 36) & 0xFDFF) | 0xC400);
        bc0(m, a, 18, clip(m, a));
        return;
      }
    } else if (m.lbu(0x800635D0) !== 0 && m.call(E.fde0, a) < 8001) go = true;
    else if (m.lw(0x800B4058) < -80 && m.call(E.fde0, a) < 8001) go = true;
    else {
      const S = SC(m), n = (m.lw(S + 12) + 1) | 0;
      m.sw(S + 12, n);
      if (n >= 150) { m.sw(S + 12, 0); if (rnd(m) < 127) go = true; }
      if (!go && !(m.lw(a + F) & 0x40)) return;
    }
    const S = SC(m);
    m.sw(S + 12, 0); m.sh(S + 36, (m.lhu(S + 36) | 0x400) & 0x3CFF);
    if (m.lw(a + 412) >= 0) bc0(m, a, 16, clip(m, a));
    else { bc0(m, a, 17, clip(m, a)); and36(m, 0xD7FF); }
  });

  // ---- 800F8C80: after 600 frames, far from the player (> 3000): bit 0x200 and walk speed
  P(0x800F8C80, (m, a) => {
    const n = (m.lw(SC(m) + 12) + 1) | 0;
    if (n < 600) { m.sw(SC(m) + 12, n); return; }
    if (m.call(E.fde0, a) < 3001) return;
    const S = SC(m);
    m.sw(S + 12, 0); m.sh(S + 36, m.lhu(S + 36) | 0x200);
    m.sh(a + 2150, m.call(E.stat, a, 0));
  });

  // turn 32 a step on rotation halfword `o` while S+34 lasts (bit 0x8000 +, 0x4000 -); the end snaps to & 0xE00
  const turn = (m, a, o) => {
    let S = SC(m);
    if (m.lh(S + 36) & 0x8000) {
      const v = (m.lhu(S + 34) - 32) | 0;
      m.sh(S + 34, v);
      if (s16(v) < 0) { m.sh(a + o, m.lhu(a + o) & 0xE00); m.sh(S + 36, m.lhu(S + 36) & 0x7FFF); }
      else m.sh(a + o, m.lhu(a + o) + 32);
    }
    S = SC(m);
    if (m.lhu(S + 36) & 0x4000) {
      const v = (m.lhu(S + 34) - 32) | 0;
      m.sh(S + 34, v);
      if (s16(v) < 0) { m.sh(a + o, m.lhu(a + o) & 0xE00); m.sh(S + 36, m.lhu(S + 36) & 0xBFFF); }
      else m.sh(a + o, m.lhu(a + o) - 32);
    }
  };
  // ---- 800F8D08: turn on 454 (8E20 instead when on a wall, 452 & 0x400)
  P(0x800F8D08, (m, a) => { if (m.lhu(a + 452) & 0x400) { rc(m, 0x800F8E20, a); return; } turn(m, a, 454); });
  // ---- 800F8E20: turn on 456 (8D08 instead when not on a wall)
  P(0x800F8E20, (m, a) => { if (!(m.lhu(a + 452) & 0x400)) { rc(m, 0x800F8D08, a); return; } turn(m, a, 456); });

  // ---- 800F8F38: random wall turn: 40% -1024, 40% +1024, 20% +2048 on 456
  P(0x800F8F38, (m, a) => {
    const r = rnd(m), S = SC(m);
    let bit = 0x8000, d = 1024;
    if (r < 103) { bit = 0x4000; d = -1024; } else if (r >= 205) d = 2048;
    m.sh(S + 36, m.lhu(S + 36) | bit);
    m.sh(S + 34, d < 0 ? -d : d);
    m.sh(S + 32, m.lhu(a + 456) + d);
  });

  // ---- 800F8FFC(p, q): index of the list-1 wall the segment p->q crosses from its front, else -1
  P(0x800F8FFC, (m, p, q) => {
    const n = m.lbu(0x800B63D8);
    let w = m.lw(0x800B63DC);
    for (let i = 0; i < n; i++, w = (w + 16) | 0) {
      const x1 = m.lw(w), z1 = m.lw(w + 4), x2 = m.lw(w + 8), z2 = m.lw(w + 12);
      const px = m.lw(p), pz = m.lw(p + 8), qx = m.lw(q), qz = m.lw(q + 8), dz = (qz - pz) | 0, dx = (qx - px) | 0;
      const c6 = (Math.imul((z2 - z1) | 0, (px - x1) | 0) - Math.imul((x2 - x1) | 0, (pz - z1) | 0)) | 0;
      const s3 = c6 > 0 ? 1 : -1;
      const s8 = ((Math.imul((z2 - z1) | 0, (qx - x1) | 0) - Math.imul((x2 - x1) | 0, (qz - z1) | 0)) | 0) > 0 ? 1 : -1;
      const s4 = ((Math.imul(dz, (x1 - px) | 0) - Math.imul(dx, (z1 - pz) | 0)) | 0) > 0 ? 1 : -1;
      const s9 = ((Math.imul(dz, (x2 - px) | 0) - Math.imul(dx, (z2 - pz) | 0)) | 0) > 0 ? 1 : -1;
      if (s3 * s8 < 0 && s4 * s9 < 0 && c6 <= 0) return i;
    }
    return -1;
  });

  // ---- 800F91A4(p, q): index of the list-2 wall (stride 20) the segment p->q crosses, else -1. The game tests
  // the raw products' signs (32-bit wrapped, so wrong at room scale: a retail bug, kept), not the factors' signs.
  P(0x800F91A4, (m, p, q) => {
    const n = m.lbu(0x800B63E0);
    let w = m.lw(0x800B63E4);
    for (let i = 0; i < n; i++, w = (w + 20) | 0) {
      const x1 = m.lw(w), z1 = m.lw(w + 4), x2 = m.lw(w + 8), z2 = m.lw(w + 12);
      const px = m.lw(p), pz = m.lw(p + 8), qx = m.lw(q), qz = m.lw(q + 8);
      const c1 = (Math.imul((z2 - z1) | 0, (px - x1) | 0) - Math.imul((x2 - x1) | 0, (pz - z1) | 0)) | 0;
      const c2 = (Math.imul((z2 - z1) | 0, (qx - x1) | 0) - Math.imul((x2 - x1) | 0, (qz - z1) | 0)) | 0;
      if (Math.imul(c1, c2) >= 0) continue;
      const e1 = (Math.imul((qz - pz) | 0, (x1 - px) | 0) - Math.imul((qx - px) | 0, (z1 - pz) | 0)) | 0;
      const e2 = (Math.imul((qz - pz) | 0, (x2 - px) | 0) - Math.imul((qx - px) | 0, (z2 - pz) | 0)) | 0;
      if (Math.imul(e1, e2) < 0) return i;
    }
    return -1;
  });

  // ---- 800F9310(w): list-2 wall w's height word
  P(0x800F9310, (m, w) => m.lw((m.lw(0x800B63E4) + Math.imul(w, 20) + 16) | 0));

  // ---- 800F9334(a, w): distance from the actor to list-2 wall w
  P(0x800F9334, (m, a, w) => {
    const sp = m.push(56), s = (m.lw(0x800B63E4) + Math.imul(w, 20)) | 0;
    m.sw(sp + 16, m.lw(s)); m.sw(sp + 24, m.lw(s + 4)); m.sw(sp + 32, m.lw(s + 8)); m.sw(sp + 40, m.lw(s + 12));
    const r = m.call(E.segdist, sp + 16, sp + 32, a + 408);
    m.pop(56); return r;
  });

  // step of d x 20 along the facing from the actor into B (stack)
  const ahead = (m, a, B, d) => {
    m.call(E.rotv2, a + 452, B, -d | 0);
    for (let i = 0; i < 12; i += 4) m.sw(B + i, (Math.imul(m.lw(B + i), 20) + m.lw(a + 408 + i)) | 0);
  };
  // ---- 800F9398: list-2 wall 100 x 20 ahead -> S+0 index, S+8 distance, S+4 height (returned), else 0
  P(0x800F9398, (m, a) => {
    const sp = m.push(48), B = sp + 16;
    ahead(m, a, B, 100);
    const w = rc(m, 0x800F91A4, a + 408, B);
    m.sw(SC(m), w);
    let r = 0;
    if (w >= 0) {
      m.sw(SC(m) + 8, rc(m, 0x800F9334, a, w));
      r = rc(m, 0x800F9310, m.lw(SC(m)));
      m.sw(SC(m) + 4, r);
    }
    m.pop(48); return r;
  });

  // ---- 800F948C: velocity = facing x speed; a list-2 wall in the way zeroes it and returns 1
  P(0x800F948C, (m, a) => {
    const sp = m.push(48), B = sp + 16;
    m.call(E.rotv2, a + 452, a + 2172, m.lh(a + 2150));
    for (let i = 0; i < 12; i += 4) m.sw(B + i, (m.lw(a + 408 + i) + m.lw(a + 2172 + i)) | 0);
    const w = rc(m, 0x800F91A4, a + 408, B);
    m.pop(48);
    if (w < 0) return 0;
    zeroVel(m, a); return 1;
  });

  // ---- 800F9524: the first quadrant yaw (& 0xC00, +0x400, -0x400) facing the same list-2 wall with a negative
  // height, else -1; S+0/S+4 and 454 restored
  P(0x800F9524, (m, a) => {
    const y = m.lh(a + 454), S0 = SC(m), w0 = m.lw(S0), h0 = m.lw(S0 + 4);
    const tries = [y & 0xC00, (y + 1024) & 0xC00, (y - 1024) & 0xC00];
    let i = 0;
    for (; i < 3; i++) {
      m.sh(a + 454, tries[i]);
      if (rc(m, 0x800F9398, a) < 0 && m.lw(SC(m)) === w0) break;
    }
    if (i === 3) m.sh(a + 454, -1);
    const S = SC(m), r = m.lh(a + 454);
    m.sw(S, w0); m.sw(S + 4, h0); m.sh(a + 454, y);
    return r;
  });

  // ---- 800F9620 / 800F963C: 0x800 when 452 & 0xFFF is (is not) 0x400, else 0
  P(0x800F9620, (m, a) => (m.lhu(a + 452) & 0xFFF) === 0x400 ? 0x800 : 0);
  P(0x800F963C, (m, a) => (m.lhu(a + 452) & 0xFFF) !== 0x400 ? 0x800 : 0);

  // ---- 800F9658(a, b): snap 454 to & 0xEE0 and turn the rest off (& 0xE00); 1 when done (or b != 0: no caller passes it)
  P(0x800F9658, (m, a, b) => {
    if (b !== 0) return 1;
    const v = m.lhu(a + 454), lo = v & 0xEE0;
    m.sh(a + 454, lo);
    const S = SC(m), d = s16((v & 0xE00) - lo);
    m.sh(S + 34, d);
    if ((d < 0 ? -d : d) < 32 || d === 0) { m.sh(S + 36, m.lhu(S + 36) & 0x3FFF); return 1; }
    m.sh(S + 36, m.lhu(S + 36) | (d < 0 ? 0x4000 : 0x8000));
    const T = SC(m), x = m.lh(T + 34);
    m.sh(T + 34, x < 0 ? -x : x);
    return 0;
  });

  // ---- 800F9718: pick the wall turn (on 456) that faces the step 100 x 1 ahead closer to the player
  P(0x800F9718, (m, a) => {
    const sp = m.push(56), B = sp + 16;
    const y = m.lh(a + 456);
    m.sh(a + 456, y);
    const dist = () => {
      m.call(E.rotv2, a + 452, B, -100);
      const dx = (m.lw(PX) - ((m.lw(a + 408) + m.lw(B)) | 0)) | 0, dz = (m.lw(PZ) - ((m.lw(a + 416) + m.lw(B + 8)) | 0)) | 0;
      return m.call(E.sqrt, (Math.imul(dx, dx) + Math.imul(dz, dz)) | 0);
    };
    const d1 = dist();
    m.sh(a + 456, y + 2048);
    const d2 = dist();
    m.sh(a + 456, y);
    const S = SC(m), lo = y & 0xFFF, side = lo === 0x400 || lo === 0xC00;
    if (side) {
      m.sh(S + 34, 2048);
      m.sh(S + 36, d1 < d2 ? m.lhu(S + 36) & 0x3FFF : m.lhu(S + 36) | 0x8000);
    } else {
      const v = ((y & 2048) - ((lo - (d1 < d2 ? 1024 : 3072)) | 0)) | 0;
      m.sh(S + 34, v);
      m.sh(S + 36, m.lhu(S + 36) | ((v << 16) >= 0 ? 0x8000 : 0x4000));
    }
    const T = SC(m);
    m.sh(T + 34, m.lhu(T + 34) & 0xFFF);
    m.pop(56);
  });

  // ---- 800F9918: apply the hit list (parts: 3 -> 800A05C8(slot, 6, 14), 4 -> (10, 18), 2 -> 800A05B8(slot, 5) and
  // HP -1); HP 0 -> mode 3 and the death clip (23 on the floor, 24 off it), returns 0; else 1
  P(0x800F9918, (m, a) => {
    if (m.lh(a + 804) < 0) return 1;
    for (let i = 0; ; i++) {
      const p = (a + Math.imul(m.lbu(a + 806 + i), 92)) | 0, st = m.lh(p + 922), D = a + 816 + 2 * i;
      if (st === 2) {
        const hp = m.lh(a + 798), dmg = m.lh(D);
        if (((hp - dmg) | 0) <= 0 || dmg >= 100 || (hp < 200 && rnd(m) >= 178)) {
          m.call(E.partA, m.lbu(a + 788), 5);
          m.sh(a + 798, -1);
        }
      } else if (st === 3 || st === 4) {
        if (m.lh(D) >= 100 || (rc(m, 0x800F8030, a) >= 2 && rnd(m) >= 153)) {
          const r = st === 3 ? m.call(E.partB, m.lbu(a + 788), 6, 14) : m.call(E.partB, m.lbu(a + 788), 10, 18);
          if (r === 0) m.sh(p + 922, -1);
        }
      }
      const hp = (m.lhu(a + 798) - m.lhu(D)) | 0;
      m.sh(a + 798, hp);
      if ((hp << 16) <= 0) {
        m.sh(a + 790, 3);
        if (m.lw(a + 412) !== 0) c54(m, a, 24, 0, 2); else c54(m, a, 23, 8, 2);
        return 0;
      }
      if (m.lh(a + 804) < i + 1) break;
    }
    return 1;
  });

  // ---- 800F9B48: hit: flag 0x10 off, 9918 (bit 0x40 when still alive), the hit effect (type 4) at the first hit
  // part. The effect's header word at sp+24 is never written by the game (a leftover stack word); not written here.
  P(0x800F9B48, (m, a) => {
    const sp = m.push(112);
    m.sw(a + F, m.lw(a + F) & -17);
    if (rc(m, 0x800F9918, a) !== 0) or36(m, 0x40);
    const k = m.lbu(a + 806);
    for (let i = 0; i < 32; i += 4) m.sw(sp + 28 + i, m.lw(0x80066320 + i));
    const pp = m.lw((a + Math.imul(k, 92) + 956) | 0);
    m.sw(sp + 48, m.lw(pp + 56)); m.sw(sp + 52, m.lw(pp + 60)); m.sw(sp + 56, m.lw(pp + 64));
    fx(m, sp + 24, 0, 0, 0, 4);
    m.sh(a + 804, -1);
    m.call(E.hitFx, a);
    m.pop(112);
  });

  // ---- 800F9C58(a, w): distance from the actor to list-1 wall w
  P(0x800F9C58, (m, a, w) => {
    const sp = m.push(56), s = (m.lw(0x800B63DC) + (w << 4)) | 0;
    m.sw(sp + 16, m.lw(s)); m.sw(sp + 24, m.lw(s + 4)); m.sw(sp + 32, m.lw(s + 8)); m.sw(sp + 40, m.lw(s + 12));
    const r = m.call(E.segdist, sp + 16, sp + 32, a + 408);
    m.pop(56); return r;
  });

  // ---- 800F9CB4: side of the player relative to the facing
  P(0x800F9CB4, (m, a) => {
    const sp = m.push(48), B = sp + 16;
    m.call(E.rotv2, a + 452, B, -100);
    for (let i = 0; i < 12; i += 4) m.sw(B + i, (m.lw(B + i) + m.lw(a + 408 + i)) | 0);
    const r = m.call(E.side, a + 408, B, m.lw(PX), m.lw(PZ));
    m.pop(48); return r;
  });

  // ---- 800F9D3C(a, w): the player is inside the +-w x 11 cone ahead (upside-down actors mirror the yaw)
  P(0x800F9D3C, (m, a, w) => {
    const sp = m.push(80), V = sp + 48, B1 = sp + 32, B2 = sp + 16;
    m.sh(V + 4, 0); m.sh(V, 0);
    const y = m.lhu(a + 454);
    m.sh(V + 2, y);
    if (m.lw(a + F) & 0x200) {
      if (m.lhu(a + 452) & 0x800) m.sh(V + 2, y - 2048);
    } else if ((m.lhu(a + 452) & 0xFFF) === 0x800 && (m.lhu(a + 456) & 0xFFF) === 0x800) m.sh(V + 2, y - 2048);
    const k = Math.imul(w, 11);
    m.sh(V + 2, m.lhu(V + 2) + k);
    m.call(E.rotv, V, B1, 100);
    m.sw(B1, (m.lw(B1) + m.lw(a + 408)) | 0); m.sw(B1 + 8, (m.lw(B1 + 8) + m.lw(a + 416)) | 0);
    m.sh(V + 2, m.lhu(V + 2) - 2 * k);
    m.call(E.rotv, V, B2, 100);
    m.sw(B2, (m.lw(B2) + m.lw(a + 408)) | 0); m.sw(B2 + 8, (m.lw(B2 + 8) + m.lw(a + 416)) | 0);
    let r = 0;
    if (m.call(E.side, a + 408, B1, m.lw(PX), m.lw(PZ)) > 0 && m.call(E.side, a + 408, B2, m.lw(PX), m.lw(PZ)) < 0) r = 1;
    m.pop(80); return r;
  });

  // ---- 800F9EC4(a, d): the list-1 wall crossed by a step of d x 20 ahead
  P(0x800F9EC4, (m, a, d) => {
    const sp = m.push(48), B = sp + 16;
    ahead(m, a, B, d);
    const r = rc(m, 0x800F8FFC, a + 408, B);
    m.pop(48); return r;
  });

  // ---- 800F9F74: wall following. S+24 = side (0 none, 1 left, 2 right) picked from the walls straight ahead,
  // 90 degrees left and right, the player's side and the wall distance; then step forward or turn 22 a frame
  // along the wall until it is gone.
  P(0x800F9F74, (m, a) => {
    if (m.lw(SC(m) + 24) === 0) {
      let s3 = 0;
      const s2 = rc(m, 0x800F9EC4, a, 100);
      if (!(s2 === -1 && rc(m, 0x800F9D3C, a, 40) !== 0)) {
        const y0 = m.lhu(a + 454);
        m.sh(a + 454, (y0 + 1024) & 0xFFF);
        const sP = rc(m, 0x800F9EC4, a, 100);
        m.sh(a + 454, (m.lhu(a + 454) - 2048) & 0xFFF);
        const sM = rc(m, 0x800F9EC4, a, 100);
        m.sh(a + 454, y0);
        const s4 = rc(m, 0x800F9CB4, a);
        const near = () => {
          if (rc(m, 0x800F9C58, a, s2) >= 500) return 0;
          if (s2 === -1) return 0;
          return s4 < 0 ? 2 : 1;
        };
        const pick = () => {
          if (s4 < 0) { if (sM === -1) return 2; } else if (sP === -1) return 1;
          if (s2 === sP && s2 !== -1) return 2;
          if (s2 === sM && s2 !== -1) return 1;
          if (sP !== -1) {
            if (sM === -1 && s4 < 0) return 2;
            return near();
          }
          if (sM !== -1 && s4 >= 0) return 1;
          if (sM !== -1) return near();
          return s4 < 0 ? 2 : 1;
        };
        s3 = pick();
      }
      const S = SC(m);
      m.sw(S + 24, s3);
      if (s3 === 1 || s3 === 2) {
        const v = (m.lhu(a + 454) & 0xFFF) + 4096;
        m.sh(a + 454, v);
        m.sw(S + 28, s3 === 1 ? v + 1024 : v - 1024);
      }
    }
    const k = m.lw(SC(m) + 24);
    if (k === 0) m.call(E.rotv2, a + 452, a + 2172, m.lh(a + 2150));
    else if (k === 1 || k === 2) {
      m.sh(a + 454, m.lhu(a + 454) + (k === 1 ? 22 : -22));
      if (rc(m, 0x800F9EC4, a, 100) === -1) { m.sh(a + 454, m.lhu(a + 454) & 0xFFF); m.sw(SC(m) + 24, 0); }
    }
  });

  // ================= per-sub-state "pro" functions (table 800FDBAC), run before the body =================
  const empty = () => {};
  P(0x800FA230, (m, a) => { rc(m, 0x800F8AE0, a); });
  P(0x800FA2A0, (m, a) => { rc(m, 0x800F8D08, a); rc(m, 0x800F8AE0, a); });
  P(0x800FA56C, (m, a) => { rc(m, 0x800F8D08, a); });
  P(0x800FA6AC, sndTick);
  P(0x800FA95C, (m, a) => { rc(m, 0x800F8E20, a); rc(m, 0x800F8AE0, a); });
  P(0x800FAE84, (m, a) => { rc(m, 0x800F8E20, a); });
  P(0x800FAFB0, sndTick);
  P(0x800FB2C4, (m, a) => { rc(m, 0x800F8E20, a); });
  P(0x800FB3F0, sndTick);
  P(0x800FB75C, (m, a) => { rc(m, 0x800F8D08, a); });
  P(0x800FB890, sndTick);
  P(0x800FBB48, (m, a) => { rc(m, 0x800F8D08, a); });
  P(0x800FBB8C, sndTick);
  for (const x of [0x800FBEE8, 0x800FBF84, 0x800FC0F4, 0x800FC5DC, 0x800FCCC4, 0x800FCCD4, 0x800FCE58, 0x800FD114]) P(x, empty);
  // pro 16: crawl; give up (clip 13) when 8C80 set bit 0x200 during steps 1..3
  P(0x800FC328, (m, a) => {
    sndTick(m, a);
    rc(m, 0x800F8C80, a);
    const st = m.lh(a + 796);
    if (st < 4 && st > 0 && (s36(m) & 0x200)) { and36(m, 0xFBFF); bc0(m, a, 13, clip(m, a)); }
  });
  P(0x800FC63C, (m, a) => { rc(m, 0x800F8C80, a); });
  P(0x800FC828, (m, a) => { rc(m, 0x800F8C80, a); });
  P(0x800FC9F0, (m, a) => {
    sndTick(m, a);
    rc(m, 0x800F8C80, a); rc(m, 0x800F853C, a);
    if (m.lh(a + 796) === 0 && (s36(m) & 0x200)) { and36(m, 0xFBFF); bc0(m, a, 13, clip(m, a)); }
  });
  P(0x800FCAC0, (m, a) => {
    sndTick(m, a);
    rc(m, 0x800F8C80, a); rc(m, 0x800F853C, a);
    if (s36(m) & 0x200) { and36(m, 0xFBFF); bc0(m, a, 4, 1); }
  });

  // ================= sub-state bodies (table 800FDC14) =================
  // weighted pick (table 800FDB94, thresholds w x 51 / 20 against rand & 255): 0 -> wait 150..153 (step 1),
  // 1/2 -> turn -512/-1024 on rotation halfword o, 3/4 -> turn +512/+1024
  const pick = (m, a, o) => {
    const r = rnd(m);
    let i = 0;
    for (; i < 4; i++) if (!(sdiv(Math.imul(m.lw(A(0x800FDB94) + 4 * i), 51), 20) < r)) break;
    if (i === 0) { const v = ((m.call(E.rand) & 3) + 150) | 0; m.sw(SC(m) + 20, v); inc(m, a); return; }
    const S = SC(m);
    if (i <= 2) { m.sh(S + 36, m.lhu(S + 36) | 0x4000); m.sh(S + 34, i << 9); m.sh(S + 32, m.lhu(a + o) - (i << 9)); }
    else { m.sh(S + 36, m.lhu(S + 36) | 0x8000); m.sh(S + 34, (i - 2) << 9); m.sh(S + 32, m.lhu(a + o) + ((i - 2) << 9)); }
  };
  const wait = (m, a) => {
    const S = SC(m), n = (m.lw(S + 20) - 1) | 0;
    m.sw(S + 20, n);
    if (n === 0) m.sh(a + 796, 0);
  };
  // 948C blocked: count 60 frames before trying again
  const blocked = m => { const S = SC(m), n = (m.lw(S + 16) + 1) | 0; m.sw(S + 16, n); return n < 60; };

  // sub 0: wake within 8000 -> sub 1
  P(0x800FA250, (m, a) => {
    if (m.call(E.fde0, a) >= 8001) return;
    bc0(m, a, 1, 1);
    const S = SC(m); m.sw(S + 12, 0); m.sw(S + 16, 0);
  });

  // sub 1: floor crawl
  P(0x800FA2CC, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 1) { wait(m, a); return; }
    if (st !== 0) return;
    if (turning(m)) return;
    if (m.lw(a + F) & 0x20) {
      if (m.lbu(a + 789) === 16 && rnd(m) < 127 && rc(m, 0x800F9398, a) < 0 && m.lw(SC(m) + 4) < -2975) {
        bc0(m, a, (m.lw(a + F) & 0x200) ? 9 : 2, clip(m, a));
        return;
      }
      rc(m, 0x800F8F38, a);
      return;
    }
    if (rc(m, 0x800F948C, a) === 0 && blocked(m)) return;
    m.sw(SC(m) + 16, 0);
    pick(m, a, 454);
  });

  // subs 2 / 9: face the free quadrant (9524), then clip n (sub 2 also sets flag 0x8000)
  const face = (m, a, n, f8000) => {
    const st = m.lh(a + 796);
    if (st === 0) {
      and36(m, 0x3FFF);
      const v = rc(m, 0x800F9524, a);
      const S = SC(m);
      m.sh(S + 32, v);
      const t = s16(v);
      if (t < 0) { bc0(m, a, 1, clip(m, a)); return; }
      const y = m.lhu(a + 454) & 0xFFF;
      if (y < t) { m.sh(S + 34, v - y); m.sh(S + 36, m.lhu(S + 36) | 0x8000); }
      else if (t < y) { m.sh(S + 34, y - v); m.sh(S + 36, m.lhu(S + 36) | 0x4000); }
      m.sh(a + 796, 1);
    } else if (st === 1) {
      if (turning(m)) return;
      if (f8000) m.sw(a + F, m.lw(a + F) | 0x8000);
      bc0(m, a, n, clip(m, a));
    }
  };
  P(0x800FA58C, (m, a) => face(m, a, 3, true));
  P(0x800FB77C, (m, a) => face(m, a, 10, false));

  // subs 3 / 6 / 8 / 10 / 12: the jump onto a wall (clip 10, pitch 99 a frame to -1024, then clip 1).
  // three: drift along S+60 (subs 6, 8, 12) instead of 24 a frame up/down (dy: sub 3 -24, sub 10 +24);
  // clamp: height capped at 0 after step 2 (subs 8, 12); fin: step 3
  const leap = (m, a, three, dy, clamp, fin) => {
    const st = m.lh(a + 796);
    if (st === 0) { return 1; }
    if (st === 1) {
      const c = m.lw(a + 472);
      if (!(m.lhu(c + 20) < m.lhu(c + 22))) return 0;
      m.sh(a + 796, m.lhu(a + 796) + 1);
    } else if (st !== 2) { if (st === 3) fin(); return 0; }
    if (m.lhu(m.lw(a + 472) + 22) >= 180) {
      if (m.lw(a + 852) < 1024) { m.sh(a + 452, m.lhu(a + 452) - 99); m.sw(a + 852, (m.lw(a + 852) + 99) | 0); }
      else m.sh(a + 452, m.lhu(SC(m) + 40) - 1024);
    }
    if (m.lw(a + F) & 8) {
      c2c(m, a, 1, 4); inc(m, a);
    } else {
      if (m.lhu(m.lw(a + 472) + 22) >= 180) {
        const S = SC(m);
        if (m.lw(S + 20) < 25) {
          if (three) for (let i = 0; i < 12; i += 4) m.sw(a + 408 + i, (m.lw(a + 408 + i) + m.lw(S + 60 + i)) | 0);
          else m.sw(a + 412, (m.lw(a + 412) + dy) | 0);
          m.sw(S + 20, (m.lw(S + 20) + 1) | 0);
        }
      }
      if (m.lhu(m.lw(a + 472) + 22) < 183) {
        const S = SC(m);
        m.sw(a + 408, (m.lw(a + 408) + (m.lw(S + 44) << 2)) | 0);
        if (three) m.sw(a + 412, (m.lw(a + 412) + (m.lw(S + 48) << 2)) | 0);
        m.sw(a + 416, (m.lw(a + 416) + (m.lw(S + 52) << 2)) | 0);
      }
      if (!clamp) return 0;
    }
    if (clamp && m.lw(a + 412) > 0) m.sw(a + 412, 0);
    return 0;
  };
  // step 0 of the jumps: S+44 = the step (S+8 / k), S+60 = the drift (-16 or -(S+8 / k2) along pitch - 1024)
  const leap0 = (m, a, k, drift) => {
    const sp = m.push(40), V = sp + 16;
    m.sw(a + 852, 0);
    let S = SC(m);
    m.call(E.rotv2, a + 452, S + 44, k ? (-sdiv(m.lw(S + 8), k)) | 0 : -16);
    if (drift !== null) {
      m.sh(V, m.lhu(a + 452) - 1024); m.sh(V + 2, m.lhu(a + 454)); m.sh(V + 4, m.lhu(a + 456));
      S = SC(m);
      m.call(E.rotv2, V, S + 60, drift === 0 ? (-sdiv(m.lw(S + 8), 25)) | 0 : drift);
    }
    m.sh(SC(m) + 40, m.lhu(a + 452));
    inc(m, a);
    m.pop(40);
  };
  // sub 3: off the floor onto a wall (up)
  P(0x800FA6DC, (m, a) => {
    if (leap(m, a, false, -24, false, () => {
      const S = SC(m);
      m.sw(S + 20, 0); m.sw(S + 16, 0); m.sw(S + 12, 0); m.sh(S + 38, 0);
      m.sh(S + 36, m.lhu(S + 36) & 0x3FFF);
      bc0(m, a, 4, clip(m, a));
    }) !== 1) return;
    m.sw(SC(m) + 20, 0);
    if (rc(m, 0x800F9398, a) >= 0) { m.sh(a + 796, 4); return; }
    c2c(m, a, 10, 4);
    m.sw(a + 852, 0);
    const S = SC(m);
    m.call(E.rotv2, a + 452, S + 44, (-sdiv(m.lw(S + 8), 48)) | 0);
    m.sh(SC(m) + 40, m.lhu(a + 452));
    inc(m, a);
  });
  // sub 10: off the ceiling onto a wall (down)
  P(0x800FB8C0, (m, a) => {
    if (leap(m, a, false, 24, false, () => {
      m.sw(a + F, m.lw(a + F) & -513);
      const S = SC(m);
      m.sw(S + 20, 0); m.sw(S + 16, 0); m.sw(S + 12, 0);
      m.sh(S + 36, m.lhu(S + 36) & 0x3FFF);
      bc0(m, a, 4, clip(m, a));
    }) !== 1) return;
    m.sw(SC(m) + 20, 0);
    if (rc(m, 0x800F9398, a) >= 0) { m.sh(a + 796, 4); return; }
    c2c(m, a, 10, 4);
    m.sw(a + 852, 0);
    const S = SC(m);
    m.call(E.rotv2, a + 452, S + 44, (-sdiv(m.lw(S + 8), 48)) | 0);
    m.sh(SC(m) + 40, m.lhu(a + 452));
    inc(m, a);
  });
  // sub 6: wall onto the ceiling (flag 0x200), then sub 1
  P(0x800FAFE0, (m, a) => {
    if (leap(m, a, true, 0, false, () => {
      zeroT(m); and36(m, 0x3FFF);
      bc0(m, a, 1, clip(m, a));
    }) !== 1) return;
    m.sw(SC(m) + 20, 0);
    m.sw(a + F, m.lw(a + F) | 0x200);
    c2c(m, a, 10, 4);
    leap0(m, a, 0, 0);
  });
  // sub 8: wall down to the floor, then sub 16 (bit 0x80) or sub 1
  P(0x800FB420, (m, a) => {
    if (leap(m, a, true, 0, true, () => {
      m.sw(a + F, m.lw(a + F) & 0xFFFF7FFF & -513);
      zeroT(m);
      const S = SC(m), v = m.lhu(S + 36) & 0x3FFF;
      m.sh(S + 36, v);
      if (v & 0x80) { m.sh(S + 36, v & 0xFF7F); bc0(m, a, 16, clip(m, a)); }
      else bc0(m, a, 1, clip(m, a));
    }) !== 1) return;
    m.sw(SC(m) + 20, 0);
    c2c(m, a, 10, 4);
    leap0(m, a, 0, 0);
  });
  // sub 12: floor jump at the player, then sub 21 (bit 0x400) or sub 4
  P(0x800FBBBC, (m, a) => {
    if (leap(m, a, true, 0, true, () => {
      const S = SC(m), v = m.lhu(S + 36);
      m.sh(S + 36, v & 0x3FFF);
      m.sw(S + 20, 0); m.sw(S + 16, 0); m.sw(S + 12, 0);
      bc0(m, a, (v & 0x400) ? 21 : 4, clip(m, a));
    }) !== 1) return;
    m.sw(SC(m) + 20, 0);
    c2c(m, a, 10, 4);
    leap0(m, a, 48, -24);
  });

  // sub 4: wall crawl (up/down along the wall, list-2 height limits)
  P(0x800FA988, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 1) { wait(m, a); return; }
    if (st !== 0) return;
    if (turning(m)) return;
    m.call(E.rotv2, a + 452, a + 2172, m.lh(a + 2150));
    const v = m.lw(a + 2176);
    const land = (y, n) => {
      const S = SC(m);
      m.sw(a + 412, y);
      m.sw(S + 20, 0); m.sw(S + 16, 0); m.sw(S + 12, 0);
      m.sh(S + 36, m.lhu(S + 36) & 0x3FFF);
      bc0(m, a, n, clip(m, a));
    };
    if (v < 0) {
      if (((m.lw(SC(m) + 4) + 600) | 0) < m.lw(a + 412)) return;
      zeroVel(m, a);
      if (rnd(m) < 127 || aligned(m, a)) land((m.lw(SC(m) + 4) + 600) | 0, 5);
      else rc(m, 0x800F8F38, a);
      return;
    }
    if (v > 0) {
      if (m.lw(a + 412) < -599) return;
      zeroVel(m, a);
      if (rnd(m) < 127 || (s36(m) & 0x80) || aligned(m, a)) land(-600, 7);
      else rc(m, 0x800F8F38, a);
      return;
    }
    if (m.lw(a + F) & 0x20) {
      zeroVel(m, a);
      if (rc(m, 0x800F9398, a) >= 0) { rc(m, 0x800F8F38, a); return; }
      zeroT(m); and36(m, 0x3FFF);
      bc0(m, a, 11, clip(m, a));
      return;
    }
    if (s36(m) & 0x80) return;
    if (rc(m, 0x800F948C, a) === 0 && blocked(m)) return;
    zeroVel(m, a);
    m.sw(SC(m) + 16, 0);
    if (aligned(m, a)) return;
    pick(m, a, 456);
  });

  // subs 5 / 7: on a wall, turn to pitch 0x800 / away from 0x400 (on 456), then clip n
  const face2 = (m, a, fn, n) => {
    const st = m.lh(a + 796);
    if (st === 0) {
      and36(m, 0x3FFF);
      const v = rc(m, fn, a);
      const S = SC(m);
      m.sh(S + 32, v);
      const t = s16(v);
      if (t < 0) { m.sh(a + 796, 2); return; }
      const y = m.lhu(a + 456) & 0xFFF;
      if (y < t) { m.sh(S + 34, v - y); m.sh(S + 36, m.lhu(S + 36) | 0x8000); }
      else if (t < y) { m.sh(S + 34, y - v); m.sh(S + 36, m.lhu(S + 36) | 0x4000); }
      m.sh(a + 796, 1);
    } else if (st === 1) {
      if (turning(m)) return;
      bc0(m, a, n, clip(m, a));
    }
  };
  P(0x800FAEA4, (m, a) => face2(m, a, 0x800F9620, 6));
  P(0x800FB2E4, (m, a) => face2(m, a, 0x800F963C, 8));

  // sub 11: -> sub 12
  P(0x800FBB68, (m, a) => { bc0(m, a, 12, clip(m, a)); });

  // sub 13: snap the yaw, finish the turn, -> sub 1
  P(0x800FBEF0, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) { rc(m, 0x800F9658, a, 0); inc(m, a); }
    else if (st === 1) { rc(m, 0x800F8D08, a); if (!turning(m)) bc0(m, a, 1, 1); }
  });

  // sub 14: drop off the ceiling (fall speed 80, x 1.5 a frame, flip 256 a frame on 456), land -> c54 16
  P(0x800FBF8C, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) {
      const S = SC(m);
      m.sw(S + 16, 80); m.sh(S + 34, 2048); m.sh(S + 32, (m.lhu(a + 456) + 2048) & 0xFFF);
      inc(m, a);
    } else if (st === 1) {
      const S = SC(m), y = (m.lw(a + 412) + m.lw(S + 16)) | 0;
      if (y >= 0) { m.sw(a + 412, 0); m.sh(a + 456, m.lhu(S + 32)); c2c(m, a, 5, 4); inc(m, a); return; }
      m.sw(a + 412, y);
      const v = m.lw(S + 16);
      m.sw(S + 16, (v + half(v)) | 0);
      if (((m.lh(S + 34) - 256) | 0) >= 0) { m.sh(S + 34, m.lhu(S + 34) - 256); m.sh(a + 456, m.lhu(a + 456) + 256); }
    } else if (st === 2) {
      const f = m.lw(a + F);
      if (!(f & 8)) return;
      m.sw(a + F, f & 0xFFFF7FFF & -513);
      and36(m, 0x3FFF);
      c54(m, a, 16, 1, 2);
    }
  });

  // sub 15: roll upright (456 to 0 or 2048, whichever side the pitch-0 / pitch-2048 vectors say is up), -> sub 4
  P(0x800FC0FC, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) {
      const sp = m.push(72), V = sp + 48;
      let S = SC(m);
      m.sh(S + 36, (m.lhu(S + 36) | 0x80) & 0x3FFF);
      m.sh(a + 456, m.lhu(a + 456) & 0xEE0);
      m.sh(V, m.lhu(a + 452)); m.sh(V + 2, m.lhu(a + 454)); m.sh(V + 4, 0);
      m.call(E.rotv2, V, sp + 16, -32);
      m.sh(V + 4, 2048);
      m.call(E.rotv2, V, sp + 32, -32);
      const y0 = m.lw(sp + 20), y1 = m.lw(sp + 36);
      S = SC(m);
      const abs34 = () => { const T = SC(m), x = m.lh(T + 34); m.sh(T + 34, x < 0 ? -x : x); };
      if (y1 < y0) {
        m.sh(S + 32, 0); m.sh(S + 34, m.lhu(a + 456) & 0xFFF);
        m.sh(S + 36, m.lhu(S + 36) | 0x4000); abs34(); inc(m, a);
      } else if (y0 < y1) {
        m.sh(S + 32, 2048);
        const v = ((m.lhu(a + 456) & 0xFFF) - 2048) | 0;
        m.sh(S + 34, v);
        m.sh(S + 36, m.lhu(S + 36) | (s16(v) < 0 ? 0x4000 : (m.lhu(a + 456) & 0xFFF) < 2049 ? 0x8000 : 0x4000));
        abs34(); inc(m, a);
      } else { and36(m, 0xFF7F); m.sh(a + 796, 2); }
      m.pop(72);
    } else if (st === 1) {
      rc(m, 0x800F8E20, a);
      if (!turning(m)) inc(m, a);
    } else if (st === 2) bc0(m, a, 4, clip(m, a));
  });

  // sub 16: hunt (bit 0x2000 = may lunge): follow walls (9F74) while a list-1 wall is between it and the player,
  // else chase (7FB08) zig-zagging (8798); attacks from 8684
  P(0x800FC3B4, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) {
      const r = rnd(m);
      if (rnd(m) < 76) or36(m, 0x2000); else and36(m, 0xDFFF);
      if (r < 127) m.sh(a + 796, 1);
      else { m.call(E.b60, a, 2); m.sh(a + 796, 2); }
      m.sh(a + 2150, m.call(E.stat, a, 1));
    } else if (st === 1) {
      if (rc(m, 0x800F8FFC, a + 408, PX) >= 0) { or36(m, 0x1000); rc(m, 0x800F9F74, a); }
      else {
        if (s36(m) & 0x1000) m.sh(SC(m) + 42, 0);
        and36(m, 0xEFFF);
        m.call(E.chase, a);
        rc(m, 0x800F8798, a);
      }
      rc(m, 0x800F8684, a);
    } else if (st === 2) {
      if (m.lw(a + F) & 8) { c2c(m, a, 3, 4); m.sh(a + 796, 3); }
    } else if (st === 3) {
      if (rc(m, 0x800F8FFC, a + 408, PX) < 0) m.call(E.chase, a); else rc(m, 0x800F9F74, a);
      rc(m, 0x800F8684, a);
    }
  });

  // sub 17: -> sub 20 on the ceiling, 21 otherwise
  P(0x800FC5E4, (m, a) => {
    if (m.lh(a + 796) !== 0) return;
    bc0(m, a, (m.lw(a + F) & 0x200) ? 20 : 21, clip(m, a));
  });

  // sub 18: spit (effect 9, sound 3), 15 frames, then back to 16/20/21 (13 when 8C80 set bit 0x200)
  P(0x800FC65C, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) {
      if (clip(m, a) !== 2) { m.sh(a + 796, 1); return; }
      if (m.lw(a + F) & 8) { c2c(m, a, 3, 2); m.sh(a + 796, 1); }
    } else if (st === 1) {
      fx(m, a, 0, 0, 0, 9);
      m.call(E.snd, a, 3);
      m.sw(SC(m) + 20, 0);
      m.call(E.b60, a, 1);
      m.sh(a + 796, 2);
    } else if (st === 2) {
      const S = SC(m), n = (m.lw(S + 20) + 1) | 0;
      m.sw(S + 20, n);
      if (n < 15) return;
      const giveUp = (m.lhu(S + 36) & 0x200) !== 0;
      if (giveUp) m.sh(S + 36, m.lhu(S + 36) & 0xFBFF);
      if (m.lw(a + 412) >= 0) { if (giveUp) bc0(m, a, 13, clip(m, a)); else bc0(m, a, 16, 1); }
      else if (m.lw(a + F) & 0x200) { if (giveUp) bc0(m, a, 13, clip(m, a)); else bc0(m, a, 20, 1); }
      else bc0(m, a, giveUp ? 4 : 21, 1);
    }
  });

  // sub 19: lunge; the hit lands on clip end within 1000 in the cone (player state 1, 800A3040 clear)
  P(0x800FC848, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) {
      if (clip(m, a) !== 4) { m.sh(a + 796, 1); return; }
      if (m.lw(a + F) & 8) { m.call(E.b60, a, 6); m.sh(a + 796, 1); }
    } else if (st === 1) {
      const f = m.lw(a + F);
      if (!(f & 8)) return;
      if ((f & 0x40) && rc(m, 0x800F9D3C, a, 40) !== 0 && m.call(E.fde0, a) < 1001 &&
          m.lw(0x800B7F6C) === 1 && m.lw(0x800A3040) === 0) {
        m.call(E.atk, a, 6, 0);
        m.call(E.atk2, a);
      }
      m.sw(SC(m) + 20, 0);
      m.sh(a + 796, 2);
    } else if (st === 2) {
      const S = SC(m), n = (m.lw(S + 20) + 1) | 0;
      m.sw(S + 20, n);
      if (n < 15) return;
      m.sh(a + 2150, m.call(E.stat, a, 0));
      const T = SC(m), v = m.lhu(T + 36);
      if (v & 0x200) { m.sh(T + 36, v & 0xFBFF); bc0(m, a, 13, clip(m, a)); }
      else bc0(m, a, 16, 1);
    }
  });

  // sub 20: ceiling chase
  P(0x800FCA78, (m, a) => {
    if (m.lh(a + 796) !== 0) return;
    m.call(E.chase, a);
    rc(m, 0x800F8798, a);
    rc(m, 0x800F8684, a);
  });

  // sub 21: wall chase (turn toward the player first unless aligned)
  P(0x800FCB3C, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) {
      if (aligned(m, a)) { m.sh(a + 796, 2); return; }
      rc(m, 0x800F9718, a);
      inc(m, a);
    } else if (st === 1) {
      rc(m, 0x800F8E20, a);
      if (!turning(m)) inc(m, a);
    } else if (st === 2 || st === 3) {
      if (m.lw(a + F) & 0x20) {
        or36(m, 0x200);
        m.sh(a + 2150, m.call(E.stat, a, 0));
        return;
      }
      rc(m, 0x800F8510, a);
      if (!aligned(m, a)) rc(m, 0x800F8798, a);
      rc(m, 0x800F8684, a);
    }
  });

  // sub 22: empty
  P(0x800FCCCC, empty);

  // death burst at the actor: two effects (5, then 4 raised 256) from the model's 80-byte block at +80
  const burst = (m, a, B) => {
    const src = (m.lw(a + 364) + 80) | 0;
    for (let i = 0; i < 80; i += 4) m.sw(B + i, m.lw(src + i));
    for (let i = 0; i < 12; i += 4) m.sw(B + 24 + i, (m.lw(B + 24 + i) + m.lw(a + 408 + i)) | 0);
    fx(m, B, 0, 0, 0, 5);
    for (let i = 0; i < 12; i += 4) m.sw(B + 24 + i, (m.lw(B + 24 + i) + 256) | 0);
    fx(m, B, 0, 0, 0, 4);
  };
  // sub 23: death on the floor
  P(0x800FCCDC, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) {
      const sp = m.push(112);
      burst(m, a, sp + 24);
      m.call(E.die, a, m.lh(a + 2128));
      m.sw(a + F, m.lw(a + F) | 0x10006);
      inc(m, a);
      fx(m, a, 3, 0, 0, 2);
      m.pop(112);
    } else if (st === 1) {
      const f = m.lw(a + F);
      if (f & 8) { m.sw(a + F, f | 1); inc(m, a); }
    }
  });
  // fall with speed S+16 (x 1.5 a frame) and drift S+12 / S+20 until y reaches `floor`
  const fall = (m, a, floor) => {
    const S = SC(m), y = (m.lw(a + 412) + m.lw(S + 16)) | 0;
    if (y >= floor) return false;
    m.sw(a + 412, y);
    const v = m.lw(S + 16);
    m.sw(S + 16, (v + half(v)) | 0);
    m.sw(a + 408, (m.lw(a + 408) + m.lw(S + 12)) | 0);
    m.sw(a + 416, (m.lw(a + 416) + m.lw(S + 20)) | 0);
    return true;
  };
  // drift = facing (pitch - 1024) x speed x 8
  const drift = (m, a, sp) => {
    m.sh(sp + 24, m.lhu(a + 452) - 1024); m.sh(sp + 26, m.lhu(a + 454)); m.sh(sp + 28, m.lhu(a + 456));
    m.call(E.rotv2, sp + 24, sp + 32, m.lh(a + 2150));
    const S = SC(m);
    m.sw(S + 12, m.lw(sp + 32) << 3);
    m.sw(S + 20, m.lw(sp + 40) << 3);
  };
  // sub 24: death off the floor: fall to -300, lie flat (452 2048, 456 0, byte 0 cleared), die
  P(0x800FCE60, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) {
      const sp = m.push(144);
      burst(m, a, sp + 48);
      const S = SC(m);
      m.sw(S + 16, 128);
      if (m.lw(a + F) & 0x200) { m.sw(S + 12, 0); m.sw(S + 20, 0); }
      else drift(m, a, sp);
      inc(m, a);
      m.pop(144);
    } else if (st === 1) {
      if (fall(m, a, -300)) return;
      m.sw(a + 412, -300); m.sh(a + 452, 2048); m.sh(a + 456, 0); m.sb(a, 0);
      m.sw(a + F, m.lw(a + F) | 0x10000);
      inc(m, a);
      fx(m, a, 3, 0, 0, 2);
    } else if (st === 2) {
      m.call(E.die, a, m.lh(a + 2128));
      m.sw(a + F, (m.lw(a + F) & 0xFFFF7FFF) | 3);
      inc(m, a);
    }
  });
  // sub 25: knocked off a wall/ceiling: fall to 0, upright, clip 5, then c54 16
  P(0x800FD11C, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) {
      const sp = m.push(64);
      m.sw(SC(m) + 16, 128);
      drift(m, a, sp);
      inc(m, a);
      m.pop(64);
    } else if (st === 1) {
      if (fall(m, a, 0)) return;
      m.sw(a + 412, 0); m.sh(a + 452, 0); m.sh(a + 456, 0);
      inc(m, a);
      fx(m, a, 3, 0, 0, 2);
      c2c(m, a, 5, 4);
    } else if (st === 2) {
      const f = m.lw(a + F);
      if (!(f & 8)) return;
      m.sw(a + F, f & 0xFFFF7FFF & -513);
      and36(m, 0x3FFF);
      c54(m, a, 16, 1, 2);
    }
  });

  // ================= modes (table 800FDC7C) =================
  const pro = (m, a) => jt(m, m.lw((A(0x800FDBAC) + m.lh(a + 792) * 4) | 0), a);
  const body = (m, a) => jt(m, m.lw((A(0x800FDC14) + m.lh(a + 792) * 4) | 0), a);
  const clipEnd = (m, a) => {
    const c = m.lw(a + 472);
    if (m.lhu(c + 20) === m.lhu(c + 14)) { m.sw(a + 2180, 0); m.sw(a + 2172, 0); }
  };
  P(0x800FD2F8, empty);
  // mode 1: pro, body when 794 < 0, the dust effect while moving off the ceiling, velocity x/z 0 at clip end / clip 0
  P(0x800FD300, (m, a) => {
    const y0 = m.lhu(a + 454);
    pro(m, a);
    if (m.lh(a + 794) < 0) body(m, a);
    if ((m.lw(a + 2172) !== 0 || m.lw(a + 2176) !== 0 || m.lw(a + 2180) !== 0 || m.lh(a + 454) !== s16(y0)) &&
        !(m.lw(a + F) & 0x200)) fx(m, a, 2, 0, 0, 2);
    clipEnd(m, a);
    if (clip(m, a) === 0) { m.sw(a + 2180, 0); m.sw(a + 2172, 0); }
  });
  P(0x800FD424, (m, a) => { pro(m, a); body(m, a); clipEnd(m, a); });
  P(0x800FD4B0, (m, a) => { pro(m, a); body(m, a); });
  // mode 4 (set by 84AC on a wall hit): nothing
  P(0x800FD518, empty);

  // ---- 800FD520: the model's +176 = height
  P(0x800FD520, (m, a) => { m.sw((m.lw(a + 2236) + 176) | 0, m.lw(a + 412)); });

  // ---- 800FD530(slot, actor): spawn init
  P(0x800FD530, (m, p, a) => {
    m.sw((Math.imul(m.lw(p), 4) + 0x800B87F0) | 0, A(0x800FDB20));
    m.sw(a + 2200, 0);
    m.sw(a + 2112, m.lbu(a + 789) === 17 ? A(0x800FDA2C) : A(0x800FD938));
    m.sw(a + 2116, A(0x800FDB84));
    m.sh(a + 2150, m.call(E.stat, a, 0));
    if (m.lw(a + 412) < 0) { m.sh(a + 452, 2048); m.sw(a + F, m.lw(a + F) | 0x8200); }
    const S = (A(0x800FDC90) + Math.imul(m.lbu(a + 788), 76)) | 0;
    m.sw(A(0x800FDEA4), S);
    for (const o of [0, 4, 12, 16, 20, 24, 28]) m.sw(S + o, 0);
    m.sh(S + 32, 0); m.sh(S + 36, 0);
    const st = m.lw(0x800A8A5C), rm = m.lw(0x800B4218);
    if (st === 0 && rm === 5) m.sh(S + 36, 32);
    if (st === 3 && rm === 7 && (m.lbu(a + 788) & 1)) or36(m, 32);
  });

  // ---- 800FD69C: tick
  P(0x800FD69C, (m, a) => {
    m.sw(A(0x800FDEA4), (A(0x800FDC90) + Math.imul(m.lbu(a + 788), 76)) | 0);
    jt(m, m.lw((A(0x800FDC7C) + m.lh(a + 790) * 4) | 0), a);
    if (m.lw(a + F) & 0x10) { m.call(E.snd, a, 1); rc(m, 0x800F9B48, a); m.call(E.hitEnd, a); }
    rc(m, 0x800FD520, a);
    rc(m, 0x800F84AC, a);
  });

  const api = { PORT, setBank(off) { OFF = off; }, bank: () => OFF };
  if (typeof module !== 'undefined') module.exports = api; else self.PORT10 = api;
})();
