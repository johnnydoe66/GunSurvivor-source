// Record 0x00 (the zombie), ported from the game's MIPS function by function.
//
// Every function here is checked against the game's own code by shadow testing
// (re-tyrant/tools/vm/zshadow.js): each time the game calls the function during a recorded run,
// the port runs from the same RAM/GTE state and the two resulting memory images and return values
// must be identical. The port therefore works on a PSX-shaped memory (m.lw/m.sw at game
// addresses), not on viewer objects - the actor is the game's 0x8C4-byte record.
//
// Record-local addresses are written as bank-0 addresses (the record image at 0x800F8000) and go
// through A(), which adds ZB - 0x8000 when the record was loaded into bank 1 (0x80100000), as it is
// in stage 0 room 2. ZPORT maps a bank-0 address to its port; a port takes (m, a0, a1, a2, a3) and
// returns v0. Engine helpers shared by every record (animation, sound, collision, rand) stay MIPS
// and are reached through m.call.

// A PSX memory view over a MipsVM's RAM + scratchpad. `call` runs game code on the same memory.
function zMem(vm, sp) {
  return {
    vm, sp: sp >>> 0,
    lw: a => vm.lw(a >>> 0) | 0, lh: a => vm.lh(a >>> 0), lhu: a => vm.lhu(a >>> 0), lb: a => vm.lb(a >>> 0), lbu: a => vm.lbu(a >>> 0),
    sw: (a, v) => vm.sw(a >>> 0, v | 0), sh: (a, v) => vm.sh(a >>> 0, v), sb: (a, v) => vm.sb(a >>> 0, v),
    // Stack locals: the game passes pointers to stack buffers into engine helpers, so the port does too.
    push(n) { this.sp = (this.sp - ((n + 7) & ~7)) >>> 0; return this.sp; },
    pop(n) { this.sp = (this.sp + ((n + 7) & ~7)) >>> 0; },
    // Registers other than a0..a3/sp/ra keep whatever they hold: some engine helpers read a register
    // the caller never set (a leftover), and zeroing it changes their path.
    // The step limit is the frame pass's own (1e9): a helper may load from CD (record 0x0D's spawn init calls
    // 80077738, OBJ.DAT file 0x71) and waits in VSync until the read is done, which took more than the old 5e6 steps
    // (~0.3 s of PSX time): the call threw 'step limit' at VSync 80025F3C and stopped the game in 1/0 and stage 2.
    call(fn, ...args) {
      const r = vm.r, sp = (this.sp - 0x20) >>> 0;
      r[29] = sp | 0; r[31] = 0x0BADC0DE | 0;
      args.forEach((x, i) => { if (i < 4) r[4 + i] = x | 0; else vm.sw((sp + 16 + 4 * (i - 4)) >>> 0, x | 0); });
      vm.pc = fn >>> 0; vm.delay = null;
      vm.run(0x0BADC0DE, 1e9);
      return r[2] | 0;
    },
  };
}

let ZB = 0x8000;
const A = x => (x + ZB) >>> 0;
const s16 = x => (x << 16) >> 16;
const SCR = m => m.lw(A(0x800FDFBC));            // this actor's slot in the record's scratch block (set by 800FD180)
const PX = 0x800A89C8, PZ = 0x800A89D0;          // player position x / z

// Engine helpers the record calls.
const E = {
  snd: 0x80081104, snd3d: 0x80081990, rotv: 0x8006FE90, side: 0x8007C740, rotlen: 0x80083164, segdist: 0x8007C53C,
  rand: 0x80011558, dist: 0x8007FDE0, dist2: 0x8007FDEC, prm: 0x80083530,
  clipB60: 0x80080B60, clipBC0: 0x80080BC0, clipC2C: 0x80080C2C, clipC54: 0x80080C54,
};

const ZPORT = {};
const P = (a, f) => { ZPORT[a.toString(16)] = f; return f; };
// call a record function by its bank-0 address: the port if there is one, the game's code if not
const zc = (m, a, ...x) => { const f = ZPORT[a.toString(16)]; return f ? f(m, ...x) : m.call(A(a), ...x); };

// ---- sound wrappers
P(0x800F8560, (m, a, b) => { m.call(E.snd, a, m.lh(a + 0x84E) + m.lw(SCR(m) + 0x90) + 3, b); });
P(0x800F8598, (m, a, b) => { m.call(E.snd, a, 2, b); });
P(0x800F85BC, (m, a, b, c) => { m.call(E.snd3d, a, m.lh(a + 0x84E) + m.lw(SCR(m) + 0x90) + 3, b, c); });
P(0x800F85FC, (m, a, b, c) => { m.call(E.snd3d, a, 2, b, c); });

// ---- 800F8628, the attack token: no global gate is up and nobody else living holds bit 0x20000
P(0x800F8628, (m, a) => {
  if (m.lw(0x800B87C8) !== 0 || (m.lw(a + 0x320) & 0x10) || m.lw(0x800B7F6C) >= 2 || m.lw(0x800A3040) !== 0) return 0;
  const n = m.lw(0x800AF840);
  for (let i = 0, o = m.lw(0x800AB820); i < n; i++, o = (o + 0x8C4) | 0)
    if (o !== (a | 0) && m.lh(o + 0x31E) > 0 && (m.lw(o + 0x320) & 0x20000)) return 0;
  return 1;
});

// ---- 800F86E4: every part's coordinate: byte +0xD = v, +0x10 = 0
P(0x800F86E4, (m, a, v) => {
  const n = m.lw(a + 0x1D0);
  for (let i = 0; i < n; i++) { const c = m.lw(a + 0x1D4 + 4 * i); m.sb(c + 0xD, v); m.sh(c + 0x10, 0); }
});

// ---- 800F8728(actor, part, k): the sign bit of keyframe word k of the part's current clip (a cue bit)
P(0x800F8728, (m, a, part, k) => {
  const c = m.lw(a + part * 4 + 0x1D4), t = m.lw(m.lw(a + 0x88C) + 8) + 4;
  if (m.lb(c + 0xD) >= 0) return m.lw(k * 4 + m.lhu(c + 0x16) * 4 + t) >>> 31;
  return m.lw(t + m.lhu(c + 0x14) * 4 - k * 4) >>> 31;
});

// ---- 800F878C(actor, h, keep): is the player between two 100-unit rays at yaw + 11h and yaw - 11h?
// With keep set (and h != 0x5A) the answer is cached in scratch +0xA0 and reused while it is >= 0.
P(0x800F878C, (m, a, h, keep) => {
  if (keep !== 0 && h !== 0x5A) { const v = m.lw(SCR(m) + 0xA0); if (v >= 0) return v; }
  const f = m.push(0x28), sv = f, o1 = f + 8, o2 = f + 0x18;
  m.sh(sv, 0); m.sh(sv + 4, 0);
  m.sh(sv + 2, m.lh(a + 0x1C6) + s16(h) * 0xB);
  m.call(E.rotv, sv, o1, 100);
  m.sw(o1, m.lw(o1) + m.lw(a + 0x198)); m.sw(o1 + 8, m.lw(o1 + 8) + m.lw(a + 0x1A0));
  m.sh(sv + 2, m.lh(sv + 2) + s16(h) * -0x16);
  m.call(E.rotv, sv, o2, 100);
  m.sw(o2, m.lw(o2) + m.lw(a + 0x198)); m.sw(o2 + 8, m.lw(o2 + 8) + m.lw(a + 0x1A0));
  let res;
  if (m.call(E.side, a + 0x198, o1, m.lw(PX), m.lw(PZ)) < 1 || m.call(E.side, a + 0x198, o2, m.lw(PX), m.lw(PZ)) >= 0) res = 0;
  else res = 1;
  m.pop(0x28);
  if (keep !== 0 && h !== 0x5A) m.sw(SCR(m) + 0xA0, res);
  return res;
});
P(0x800F8924, (m, a, h) => zc(m, 0x800F878C, a, h, 1));

// ---- segment-crossing tests against the room's two blocker lists
function zCross(m, p, q, list, n, stride, oneSided) {
  const px = m.lw(p), pz = m.lw(p + 8), qx = m.lw(q), qz = m.lw(q + 8);
  const sg = v => v < 1 ? -1 : 1;
  for (let i = 0; i < n; i++) {
    const w = list + i * stride, x1 = m.lw(w), z1 = m.lw(w + 4), x2 = m.lw(w + 8), z2 = m.lw(w + 12);
    const dz = qz - pz | 0, dx = qx - px | 0;
    const c0 = Math.imul(z2 - z1, px - x1) - Math.imul(x2 - x1, pz - z1) | 0;
    const s0 = oneSided ? (c0 > 0 ? 1 : -1) : sg(c0);
    const s1 = sg(Math.imul(z2 - z1, qx - x1) - Math.imul(x2 - x1, qz - z1) | 0);
    const s2 = sg(Math.imul(dz, x1 - px) - Math.imul(dx, z1 - pz) | 0);
    const s3 = sg(Math.imul(dz, x2 - px) - Math.imul(dx, z2 - pz) | 0);
    if (s0 * s1 < 0 && s2 * s3 < 0 && (!oneSided || c0 < 1)) return i;
  }
  return -1;
}
P(0x800F8944, (m, p, q) => zCross(m, p, q, m.lw(0x800B63E4), m.lhu(0x800B63E0), 20, false));   // sight blockers
P(0x800F8AE8, (m, p, q) => zCross(m, p, q, m.lw(0x800B63DC), m.lhu(0x800B63D8), 16, true));    // walls

// ---- 800F8C90(actor, len): probe 20*len ahead along the actor's rotation; the wall it crosses or -1
P(0x800F8C90, (m, a, len) => {
  const v = m.push(0x10);
  m.call(E.rotlen, a + 0x1C4, v, -len | 0);
  for (let i = 0; i < 3; i++) m.sw(v + 4 * i, Math.imul(m.lw(v + 4 * i), 0x14) + m.lw(a + 0x198 + 4 * i));
  const r = zc(m, 0x800F8AE8, a + 0x198, v);
  m.pop(0x10); return r;
});
// ---- 800F8D40: which side of the actor's 100-unit forward line the player is on
P(0x800F8D40, (m, a) => {
  const v = m.push(0x10);
  m.call(E.rotlen, a + 0x1C4, v, -100);
  for (let i = 0; i < 3; i++) m.sw(v + 4 * i, m.lw(v + 4 * i) + m.lw(a + 0x198 + 4 * i));
  const r = m.call(E.side, a + 0x198, v, m.lw(PX), m.lw(PZ));
  m.pop(0x10); return r;
});
// ---- 800F8DC8(actor, wall): distance from the actor to that wall segment
P(0x800F8DC8, (m, a, w) => {
  const f = m.push(0x20), s = m.lw(0x800B63DC) + w * 16;
  m.sw(f, m.lw(s)); m.sw(f + 8, m.lw(s + 4)); m.sw(f + 0x10, m.lw(s + 8)); m.sw(f + 0x18, m.lw(s + 12));
  const r = m.call(E.segdist, f, f + 0x10, a + 0x198);
  m.pop(0x20); return r;
});

// ---- 800F922C(actor, dflt): the reaction-code clip remap
P(0x800F922C, (m, a, d) => {
  switch (s16(m.lhu(a + 0x85E) - 8)) {
    case 0: return 0x800E;
    case 1: return 0xE;
    case 4: return (m.lw(a + 0x320) & 0x80) ? 0x2F : 0x8010;
    case 5: case 0xB: case 0xD: return 0x10;
    case 6: case 8: return m.lh(a + 0x85E);
    case 0xF: return 0x11;
    case 0x10: return 0xF;
    case 0x27: return 0x2F;
    default: return d;
  }
});
// ---- 800F9CE4(actor, dflt): keep the current clip if it is one of ten that must not be cut
P(0x800F9CE4, (m, a, d) => {
  const c = m.lh(m.lw(a + 0x848) + 0x14);
  switch (s16(c - 1)) { case 0: case 1: case 2: case 3: case 4: case 0x15: case 0x25: case 0x26: case 0x27: case 0x28: return c; }
  return d;
});
// ---- 800FA3C8(actor, &dmg): count parts in state 3/4; the damage is cut to 135/100 per missing one (down to 2)
P(0x800FA3C8, (m, a, pd) => {
  let u = m.lhu(pd), n = 0;
  for (let p = a; m.lh(p + 0x392) >= 0; p += 0x5C) if (((m.lhu(p + 0x39A) - 3) >>> 0) < 2) n++;
  for (let i = n; i < 2; i++) u = Math.trunc(s16(u) * 0x87 / 100) & 0xFFFF;
  m.sh(pd, u);
  return s16(n);
});

// ---- 800FC660(actor, oldYaw): the groan every 32 frames
P(0x800FC660, (m, a, y) => {
  const st = m.lh(a + 0x318), fc = m.lw(0x800635A0);
  if (st === 0 || st === 10 || (fc & 0x1F)) return;
  let b, c;
  if (!(fc & 0x20)) { b = 0x11; if (m.lh(a + 0x1C6) === s16(y)) { b = 0x13; c = 10; } else c = 9; }
  else { b = 0x11; c = 9; }
  zc(m, 0x800F85FC, a, b, c);
});
// ---- per-frame housekeeping called from the tick 800FD180
P(0x800FCBE8, (m, a) => {
  const st = m.lw(0x800A8A5C), rm = m.lw(0x800B4218);
  if ((st === 0xB && rm === 8) || (st === 8 && rm === 2)) zc(m, 0x800FCADC, a);
});
P(0x800FCC50, (m, a) => {
  if (m.lw(0x800A8A5C) !== 0xB || m.lw(0x800B4218) !== 8) return;
  for (let i = m.lh(a + 0x856) - 1; i <= m.lh(a + 0x856) + 1; i++)
    if (m.call(0x800835C8, m.lw(a + 0x198), m.lw(a + 0x1A0), i) !== 0) { m.sh(a + 0x856, i); return; }
});
P(0x800FCCEC, (m, a) => {
  const s = SCR(m), k = m.lw(s + 0x1C);
  if (k === 0) return;
  if (k === 1) m.sb(a + 3, 0);
  m.sb(m.lw(a + 0x1DC) + 0xD, 0);
  m.call(0x80083058, s + 0x20, 0);
});
P(0x800FD160, (m) => { const g = A(0x800FDFC0), v = m.lw(g); if (v !== 0) m.sw(g, v - 1); });
// ---- 800FCD5C: walk speed = the rolled speed, ramped up with distance, capped at 127
P(0x800FCD5C, (m, a) => {
  m.sh(a + 0x866, m.lh(SCR(m) + 4));
  if (m.call(E.dist, a) > 5000) {
    const v = m.lh(a + 0x866);
    if (m.call(E.dist, a) < 0x2711) m.sh(a + 0x866, Math.trunc(v * 6 / 5));
    else if (m.call(E.dist, a) < 0x3A99) m.sh(a + 0x866, Math.trunc(v * 3 / 2));
    else if (m.call(E.dist, a) < 0x4E21) { let t = v * 7; if (t < 0) t += 3; m.sh(a + 0x866, t >> 2); }
    else m.sh(a + 0x866, v << 1);
  }
  if (m.lh(a + 0x866) < -0x7F) m.sh(a + 0x866, -0x7F);
});
// ---- 800FCE78: the footstep-cue state machine at scratch +0x84
P(0x800FCE78, (m, a) => {
  const s = SCR(m), k = m.lw(s + 0x84), c8 = m.lw(a + 0x1D8);
  const done = () => { m.sh(a + 0x860, -1); m.sw(s + 0x84, 0); };
  if (k === 1) {
    if (m.lh(a + 0x85C) !== 0) return;
    const c = m.lh(a + 0x860);
    if (c < 1 || (c > 5 && (c > 0x29 || c < 0x26))) { m.sw(s + 0x84, 0); return; }
    if (m.lhu(c8 + 0x16) <= m.lhu(c8 + 0x14)) return;
    let d = m.lw(s + 4) - m.lw(A(0x800FDABC)); if (d < 0) d = -d;
    let n = 0; for (; d > 0; d -= 4) n++;
    zc(m, 0x800F86E4, a, (n + 1) * 0x10 & 0xFF);
    done();
  } else if (k === 0) {
    const c = m.lh(a + 0x860);
    if (c < 0) return;
    m.sw(s + 0x84, (c > 0 && (c < 6 || (c < 0x2A && c > 0x25))) ? 1 : 2);
  } else if (k === 2) {
    if (m.lh(a + 0x85C) !== 0) return;
    if (m.lhu(c8 + 0x16) <= m.lhu(c8 + 0x14)) return;
    zc(m, 0x800F86E4, a, 0x10);
    done();
  }
});

// call through one of the record's jump tables: the entry is a relocated (absolute) address
const zjump = (m, abs, ...x) => { const f = ZPORT[((abs >>> 0) - ZB).toString(16)]; return f ? f(m, ...x) : m.call(abs, ...x); };
const rnd = (m, a) => m.call(E.rand, a) & 0xFF;
const dist = (m, a) => m.call(E.dist, a);
const prm = (m, a, k) => s16(m.call(E.prm, a, k));    // 80083530: the placement's parameter slot k

// ---- 800FD180, the record's per-frame tick
P(0x800FD180, (m, a) => {
  const i = m.lbu(a + 0x314) * 0xAC, s = (A(0x800FDB08) + i) | 0;
  m.sw(s + 0xA0, -1);                                 // the cone answer is recomputed every frame
  const h = m.lw(A(0x800FDAA8) + 4 * m.lh(a + 0x316));
  m.sw(A(0x800FDFBC), s);
  zjump(m, h, a, h);                                  // mode handler (a1 is left holding its address)
  if (m.lw(a + 0x320) & 0x10) { zc(m, 0x800F8598, a, 7); zc(m, 0x800F92CC, a); m.call(0x800809D8, a); }
  zc(m, 0x800FCCEC, a); zc(m, 0x800FCBE8, a); zc(m, 0x800FCC50, a);
  zc(m, 0x800FD160, a); zc(m, 0x800FCD5C, a); zc(m, 0x800FCE78, a);
  const v = m.lw(a + 0x368);
  if (v !== 0) m.sw(a + 0x368, v < 1 ? v + 0x20 : v - 0x20);
});

// ---- 800FC108, mode 1: the sub-state dispatcher
function zStateTail(m, a) {
  const c = m.lw(a + 0x1D8);
  if (m.lh(c + 0x14) === m.lh(c + 0xE)) { m.sw(a + 0x884, 0); m.sw(a + 0x87C, 0); }
}
function zRunState(m, a) {
  const st = m.lh(a + 0x318);
  zjump(m, m.lw(A(0x800FDA30) + 4 * st), a);
  if (m.lh(a + 0x31A) < 0) zjump(m, m.lw(A(0x800FDA6C) + 4 * m.lh(a + 0x318)), a);
}
P(0x800FC108, (m, a) => {
  let u;
  switch (s16(m.lhu(a + 0x85E) - 10)) {
    case 0: case 1: u = zc(m, 0x800F8728, a, 1, 1); break;
    case 4:
      if (!(m.lw(a + 0x320) & 8)) { zStateTail(m, a); return; }
      m.call(E.clipC2C, a, 0xF, 2);
      // falls through
    case 6:
      if (m.lw(a + 0x320) & 8) m.call(E.clipC2C, a, 0x11, 2);
      zStateTail(m, a); return;
    case 5: case 7: u = m.lw(a + 0x320) & 8; break;
    default: {
      const y = m.lh(a + 0x1C6);
      zRunState(m, a);
      if (m.lw(a + 0x87C) !== 0 || m.lw(a + 0x880) !== 0 || m.lw(a + 0x884) !== 0 || m.lh(a + 0x1C6) !== y)
        m.call(0x8009980C, a, 0, 0, 0, 2);
      zc(m, 0x800FC660, a, y);
      zStateTail(m, a); return;
    }
  }
  if (u !== 0) m.call(E.clipB60, a, zc(m, 0x800F9CE4, a, 2));
  zStateTail(m, a);
});
// ---- 800FC2E0, the other mode's dispatcher: same, but always moves
P(0x800FC2E0, (m, a) => {
  zRunState(m, a);
  m.call(0x8009980C, a, 0, 0, 0, 2);
  zStateTail(m, a);
});
// ---- 800FC398, mode 3 (dead/dying, table 0x800FDAA8): no knock-back tilt; by clip (table 0x800F84E4, cases clip - 8)
// run the sub-state, or wait for the clip's cue bit and chain the next death clip (0x10 -> 0xD, 0xE -> 9, others
// -> 0xC). Clip 0xB with hp <= 0 switches to clip 0xC (80080C2C, blend 8) once the frame passes the clip's mark
// (scratch +0x94 table) + 15. (The cue cases, clips 0xE / 0x10 / others, are reached only by forced calls: shadow-exact,
// VIEWER.md "record 0x00".)
P(0x800FC398, (m, a) => {
  m.sw(a + 0x368, 0);
  const cue = c => { if (zc(m, 0x800F8728, a, 1, 1) !== 0) m.call(E.clipB60, a, c); };
  switch (s16(m.lhu(a + 0x85E) - 8)) {
    case 3:
      if (m.lh(a + 0x31E) <= 0) {
        const t = m.lw(m.lw(SCR(m) + 0x94) + m.lh(a + 0x85E) * 4);
        if (((t + 0xF) | 0) < m.lhu(m.lw(a + 0x1D8) + 0x16)) m.call(E.clipC2C, a, 0xC, 8);
        break;
      }
      // falls through
    case 0: case 1: case 4: case 5: case 0xA: case 0xB: case 0xD: case 0x12: zRunState(m, a); break;
    case 8: cue(0xD); break;
    case 6: cue(9); break;
    default: cue(0xC); break;
  }
  zStateTail(m, a);
});

// ---- 800FA468: sub-state 0, dormant: run the wake test
P(0x800FA468, (m, a) => zc(m, 0x800F99F0, a));
// ---- 800FA490, sub-states 1..3 (table 0x800FDA30): the wake test, then the head relaxes (v0 = 800F90EC's)
P(0x800FA490, (m, a) => { zc(m, 0x800F99F0, a); return zc(m, 0x800F90EC, a); });
// ---- 800FA4BC, sub-state 1's second handler (table 0x800FDA6C): with flag 0x20 the actor turns away from walls.
// Phase 0 probes the walk distance at yaw +0x400 and -0x400 (800F8C90 with -speed); one side blocked: turn 0x400
// toward the open one (phase 1 = +0x2C a frame, phase 2 = -0x2C), both or neither: 0x7E8 a random way. Without the
// flag it just walks (83164 into +0x87C). Phases 1/2 turn until +0x350 runs out, then clear the flag and phase.
// (Play reaches only the walk path; the flag-0x20 turn is shadow-exact through forced calls, VIEWER.md "record 0x00".)
P(0x800FA4BC, (m, a) => {
  const ph = m.lh(a + 0x31C);
  if (ph === 0) {
    if (!(m.lw(a + 0x320) & 0x20)) { m.call(E.rotlen, a + 0x1C4, a + 0x87C, m.lh(a + 0x866)); return; }
    const y = m.lhu(a + 0x1C6);
    m.sh(a + 0x1C6, (y + 0x400) & 0xFFF);
    const l = zc(m, 0x800F8C90, a, -m.lh(a + 0x866) | 0);
    m.sh(a + 0x1C6, (m.lhu(a + 0x1C6) - 0x800) & 0xFFF);
    const r = zc(m, 0x800F8C90, a, -m.lh(a + 0x866) | 0);
    m.sh(a + 0x1C6, y);
    if ((l < 0) === (r < 0)) { m.sw(a + 0x350, 0x7E8); m.sh(a + 0x31C, (m.call(E.rand) & 1) + 1); }
    else { m.sw(a + 0x350, 0x400); m.sh(a + 0x31C, l < 0 ? 1 : 2); }
  } else if (ph === 1 || ph === 2) {
    const v = m.lw(a + 0x350);
    if (v > 0) { m.sw(a + 0x350, v - 0x2C); m.sh(a + 0x1C6, m.lhu(a + 0x1C6) + (ph === 1 ? 0x2C : -0x2C)); }
    else { m.sh(a + 0x31C, 0); m.sw(a + 0x320, m.lw(a + 0x320) & ~0x20); }
  }
});

// ---- 800F99F0, the wake test over the placement's mask (parameter slot 1)
P(0x800F99F0, (m, a) => {
  for (let bit = 0; bit < 8; bit++) {
    if (!((prm(m, a, 1) >> bit) & 1)) continue;
    const gate = () => (m.lw(0x800635A0) & 7) === m.lw(SCR(m) + 0x98);   // one frame in eight, per actor
    let fire = false;
    switch (bit) {
      case 0: fire = (m.lw(a + 0x320) & 0x10) !== 0; break;                          // hit
      case 1: fire = m.lbu(0x800635D0) !== 0 && m.lw(0x8006356C) >= 0 && m.lw(0x80063570) >= 0; break;   // a shot
      case 2: { const t = m.lhu(a + 0x852); m.sh(a + 0x852, t + 1);                  // timer
        fire = (prm(m, a, 5) << 16) <= (t << 16); break; }
      case 3: if (gate()) { const d = dist(m, a); fire = d < prm(m, a, 4); } break; // near
      case 4: fire = gate() && (m.lw(a + 0x320) & 0x40) !== 0 && zc(m, 0x800F8944, a + 0x198, PX) < 0; break;   // seen
      case 5: fire = gate(); break;
      case 6: fire = gate() && m.lw(0x800B4058) < -0x50; break;                     // running
      case 7: fire = m.call(0x8008FDF0, 0x80063750, 0xB8) !== 0; break;
    }
    if (!fire) continue;
    if (m.lh(a + 0x85E) === 0x17) zc(m, 0x800F85BC, a, 10, 3);
    if (m.lh(a + 0x85E) === 0) {
      const v = zc(m, 0x800F9CE4, a, (m.call(E.rand) & 1) | 2);
      m.call(E.clipC54, a, 4, v, 4);
    } else {
      let v = zc(m, 0x800F9CE4, a, (m.call(E.rand) & 1) | 2);
      v = zc(m, 0x800F922C, a, v);
      m.call(E.clipBC0, a, 4, v);
    }
    m.sh(a + 0x852, 0);
    m.sw(a + 0x370, (m.call(E.rand) & 0xFF) + 0x96);
    return 1;
  }
  return 0;
});

// ---- 800F9D44, the give-up test over parameter slot 2; firing hands the actor to mode slot 3
P(0x800F9D44, (m, a) => {
  let fire = false;
  for (let bit = 0; bit < 3 && !fire; bit++) {
    if (!((prm(m, a, 2) >> bit) & 1)) continue;
    if (bit === 1) { const t = m.lhu(a + 0x852); m.sh(a + 0x852, t + 1); fire = (prm(m, a, 6) << 16) <= (t << 16); }
    else if (bit === 0) fire = !(m.lw(a + 0x320) & 0x40);
    else { const d = dist(m, a); fire = prm(m, a, 4) < d; }
  }
  if (!fire && !(m.lw(a + 0x320) & 0x800)) return 0;
  const g = prm(m, a, 3);
  if (g === 0) m.call(E.clipBC0, a, 0, zc(m, 0x800F922C, a, 0));
  else if (g > 0 && g <= 3) {
    let r;
    if (m.lb(a + 0x315) === 9) {
      const k = m.call(E.rand, a) & 3;
      r = k === 1 ? 0x27 : k === 0 ? 0x26 : 0x28;
    } else r = (m.call(E.rand, a) & 1) | 2;
    const v = zc(m, 0x800F922C, a, zc(m, 0x800F9CE4, a, r));
    m.call(E.clipBC0, a, g, v);
  }
  m.sh(a + 0x852, 0);
  return 1;
});

// ---- 800F90DC: a stub that returns 0 (only an addiu sp pair around v0 = 0); 800FB2CC's phase 0 tests it
P(0x800F90DC, () => 0);
// ---- 800F90EC: relax the head-turn offset (+0x364) toward 0 by 20 a frame, clamped at 0. v0 is the value after
// the step (before the clamp), or 0 when it already was 0.
P(0x800F90EC, (m, a) => {
  let v = m.lw(a + 0x364);
  if (v > 0) { v = (v - 20) | 0; m.sw(a + 0x364, v); if (v <= 0) m.sw(a + 0x364, 0); }
  else if (v < 0) { v = (v + 20) | 0; m.sw(a + 0x364, v); if (v >= 0) m.sw(a + 0x364, 0); }
  return v;
});

// ---- 800F9130: the head-turn offset (+0x364), 20 per frame toward the player, clamped to +-0x400
P(0x800F9130, (m, a) => {
  const off = m.lw(a + 0x364), f = m.push(0x18), sv = f, o = f + 8;
  for (let i = 0; i < 8; i++) m.sb(sv + i, m.lbu(a + 0x1C4 + i));
  m.sh(sv + 2, m.lhu(sv + 2) + off);
  m.call(E.rotv, sv, o, 20);
  m.sw(o, m.lw(o) + m.lw(a + 0x198)); m.sw(o + 8, m.lw(o + 8) + m.lw(a + 0x1A0));
  const st = m.call(E.side, a + 0x198, o, m.lw(PX), m.lw(PZ)) > 0 ? -20 : 20;
  m.pop(0x18);
  if ((st < 0 && off > -0x400) || (st > 0 && off < 0x400)) m.sw(a + 0x364, m.lw(a + 0x364) + st);
});

// ---- 800F9948: the lunge from outside the player's view, one at a time, 240-frame cooldown
P(0x800F9948, (m, a) => {
  if (m.lw(0x800B87C8) !== 0 || m.lw(0x800B7F6C) !== 1) return;
  if (dist(m, a) >= 0x3E9) return;
  if ((m.lw(a + 0x320) & 0x40) || m.lw(A(0x800FDFC0)) !== 0) return;
  if (zc(m, 0x800F8628, a) === 0) return;
  m.call(E.clipC54, a, 0xE, m.lh(a + 0x85E), 4);
  m.sw(A(0x800FDFC0), 0xF0);
});

// ---- 800FA7C0, the awake tick: steer at the player if the line to them is clear, else avoid
P(0x800FA7C0, (m, a) => {
  if (zc(m, 0x800F8AE8, a + 0x198, PX) < 0) m.call(0x8007FB08, a);
  else zc(m, 0x800F8E24, a);
  zc(m, 0x800F9D44, a); zc(m, 0x800F9130, a); zc(m, 0x800F9948, a);
});

// ---- 800F8E24, obstacle avoidance: scratch +0 = mode (0 walk, 1 turn left, 2 turn right), +2 = target
P(0x800F8E24, (m, a) => {
  let md = 0;
  const S = SCR(m);
  decide: if (m.lh(S) === 0) {
    const f = zc(m, 0x800F8C90, a, 100);
    if (f === -1 && zc(m, 0x800F8924, a, 0x5A) !== 0) break decide;        // clear and facing: md = 0
    const y = m.lh(a + 0x1C6);
    m.sh(a + 0x1C6, (y + 0x400) & 0xFFF);
    const l = zc(m, 0x800F8C90, a, 100);
    m.sh(a + 0x1C6, (m.lh(a + 0x1C6) - 0x800) & 0xFFF);
    const r = zc(m, 0x800F8C90, a, 100);
    m.sh(a + 0x1C6, y);
    const s = zc(m, 0x800F8D40, a);
    // the decision tree, as the branches run
    const T1 = 1, T2 = 2;
    let res = null;
    const tail = () => {                                  // LAB_800F8EFC onwards
      if (f === l && f !== -1) return T2;
      if (f === r && f !== -1) return T1;
      if (l === -1) {
        if (r !== -1 && s >= 0) return T1;
        if (r === -1) return s >= 0 ? T1 : T2;
      } else {
        if (r === -1 && s < 0) return T2;
      }
      const d = zc(m, 0x800F8DC8, a, f);
      if (d < 500) { if (s < 0) { if (f !== -1) return T2; } else if (f !== -1) return T1; return 0; }
      return 0;
    };
    if (s < 0) res = r !== -1 ? tail() : T2;
    else if (l === -1) res = T1;
    else res = tail();
    md = res;
  } else { md = null; }
  if (md !== null) {
    m.sh(S, md);
    if (md === 1 || md === 2) {
      const u = m.lhu(a + 0x1C6) & 0xFFF;
      m.sh(a + 0x1C6, u + 0x1000);
      m.sh(S + 2, u + (md === 1 ? 0x1400 : 0xC00));
    }
  }
  const k = m.lh(SCR(m));
  if (k === 0) { m.call(E.rotlen, a + 0x1C4, a + 0x87C, m.lh(a + 0x866)); return; }
  if (k !== 1 && k !== 2) return;
  m.sh(a + 0x1C6, m.lh(a + 0x1C6) + (k === 1 ? 0x16 : -0x16));
  if (zc(m, 0x800F8C90, a, 100) === -1) { m.sh(a + 0x1C6, m.lhu(a + 0x1C6) & 0xFFF); m.sh(SCR(m), 0); }
});

// ---- 800FA828, sub-state 4: the approach. Distance bands 5000/3000, 1600/1400, 1400/1000, 1000,
// each rolled once per entry (the 0x35C bits); the closest band counts 16 frames in view, then attacks.
P(0x800FA828, (m, a) => {
  const t = m.lw(a + 0x370) - 1; m.sw(a + 0x370, t);
  if (t < 0) {
    if (!(m.lw(a + 0x320) & 0x40) || (m.call(E.rand, a, 10) & 0xFF) < 0x7F) zc(m, 0x800F85BC, a, 10, 3);
    m.sw(a + 0x370, (m.call(E.rand) & 0xFF) + 0xB4);
  }
  if (dist(m, a) < 0x5DD) {
    // scratch +0x18: the once-per-actor 25% roll for snapping into clip 4 (the decompile shows +0xC: it typed
    // the scratch pointer as short* in this one function)
    if (m.lw(SCR(m) + 0x18) === 0) m.sw(SCR(m) + 0x18, (m.call(E.rand) & 0xFF) < 0x3F ? 1 : 2);
    if (m.lw(SCR(m) + 0x18) === 1) {
      const c = m.lh(a + 0x85E);
      if (c >= 0 && (c < 4 || (c < 0x2A && c > 0x25))) m.call(E.clipB60, a, 4);
    }
  }
  const ph = m.lh(a + 0x31C);
  if (ph === 0) {
    m.sh(SCR(m), 0);
    m.sw(a + 0x358, 0); m.sw(a + 0x35C, 0); m.sw(a + 0x360, 0);
    m.sh(a + 0x31C, 1);
  } else if (ph !== 1) return;
  let band = 0, mask = 0;
  if (dist(m, a) < 0x1389 && dist(m, a) > 3000) { band = 1; mask = -0x18; }
  else if (dist(m, a) < 0x641 && dist(m, a) > 0x578) { band = 2; mask = -0x1C; }
  else if (dist(m, a) < 0x579 && dist(m, a) > 1000) { band = 3; mask = -0x1E; }
  else if (!(dist(m, a) > 1000)) { band = 4; mask = -0x1F; }
  if (band) { m.sw(a + 0x358, band); m.sw(a + 0x35C, m.lw(a + 0x35C) & mask); }
  const b = m.lw(a + 0x358);
  let roll;
  if (b === 2) {
    if (m.lw(a + 0x35C) & 4) return;
    m.sw(a + 0x35C, m.lw(a + 0x35C) | 4);
    roll = (m.call(E.rand) & 0xFF) < 0x14;
  } else if (b === 1) {
    if (m.lw(a + 0x35C) & 8) return;
    m.sw(a + 0x35C, m.lw(a + 0x35C) | 8);
    if ((m.call(E.rand) & 0xFF) > 0xB) return;
    if (zc(m, 0x800F8924, a, 0x28) === 0) return;
    m.call(E.clipC54, a, 0xC, 0x23, 4);
    return;
  } else if (b === 4) {
    if (!(m.lw(a + 0x320) & 0x40)) m.sw(a + 0x360, 0);
    const n = m.lw(a + 0x360) + 1; m.sw(a + 0x360, n);
    if (n < 0x10) return;
    if (zc(m, 0x800F8628, a) !== 0) {
      m.call(0x8008566C, a, 6, 0);
      m.call(0x80084D44, a);
      zc(m, 0x800F8560, a, 2);
      zc(m, 0x800F8598, a, 8);
      m.call(E.clipBC0, a, 5, m.lh(a + 0x85E));
    }
    if (m.lw(0x800B7F6C) !== 3) return;
    m.sh(a + 0x316, 4);
    m.call(E.clipBC0, a, 0, 0x17);
    return;
  } else if (b === 3) {
    if (m.lw(a + 0x35C) & 2) return;
    m.sw(a + 0x35C, m.lw(a + 0x35C) | 2);
    roll = (m.call(E.rand) & 0xFF) < 0x33;
  } else return;
  if (roll && zc(m, 0x800F8924, a, 0x28) !== 0) m.call(E.clipC54, a, 0xB, 0x1C, 2);
});

// ---- 800FAC38, sub-state 5: the swing. Claim the token, play the clip, push off the player, face them.
P(0x800FAC38, (m, a) => {
  const ph = m.lh(a + 0x31C);
  if (ph === 1) {
    const v = s16(m.call(0x800852B8, a + 0x180, PX));
    m.sh(a + 0x1C6, m.lh(a + 0x1C6) - v);
    m.sh(a + 0x31C, m.lh(a + 0x31C) + 1);
  } else if (ph === 0) {
    m.sw(a + 0x320, m.lw(a + 0x320) | 0x20000);
    if (m.lh(a + 0x85E) === 0x2F) m.call(E.clipB60, a, 0x24); else m.call(E.clipC2C, a, 0x1B, 2);
    const f = m.push(0x20), p = f, o = f + 0x10;
    m.sw(p, m.lw(a + 0x198)); m.sw(p + 4, m.lw(a + 0x19C)); m.sw(p + 8, m.lw(a + 0x1A0));
    if (m.call(0x800828E8, PX, p, o) !== 0) {
      m.sw(a + 0x87C, m.lw(a + 0x87C) + m.lw(o));
      m.sw(a + 0x884, m.lw(a + 0x884) + m.lw(o + 8));
    }
    m.pop(0x20);
    m.sh(a + 0x31C, m.lh(a + 0x31C) + 1);
  }
});

// ---- 800FBFA4: the grab's hand-off: freeze the player (8007942C), face them, then release
P(0x800FBFA4, (m, a) => {
  const ph = m.lh(a + 0x31C);
  if (ph === 0) {
    m.sb(0x8006357C, 0);
    m.sw(a + 0x320, m.lw(a + 0x320) | 0x20000);
    m.call(0x80080EEC, 0, 8, 0x7F, 0x7F);
    zc(m, 0x800F8598, a, 2);
    const v = s16(m.call(0x800852B8, a + 0x180, PX));
    m.sw(A(0x800FDFC4), v);
    m.sh(a + 0x1C6, m.lh(a + 0x1C6) - v);
    m.call(E.clipC2C, a, 4, 2);
    m.call(0x8007942C, a, 0, m.lw(a + 0x868), 2, 1);
    m.sh(a + 0x31C, m.lh(a + 0x31C) + 1);
  } else if (ph === 1 && m.lw(0x800A8A60) === 0) {
    m.sh(a + 0x1C6, (m.lhu(0x800A89F6) + 0x800) & 0xFFF);
    const v = zc(m, 0x800F9CE4, a, (m.call(E.rand) & 1) | 2);
    m.call(E.clipC54, a, 4, v, 4);
    m.sb(0x8006357C, 1);
    m.sw(a + 0x320, m.lw(a + 0x320) & ~0x20000);
  }
});

// ---- 800FC6F4(coord, n): the per-part animation callback. Parts 21..40 add the head-turn offset
// (+0x364) to their Y rotation, 41..60 the knock-back tilt (+0x368), and 101..120 undo it.
P(0x800FC6F4, (m, c, n) => {
  const k = Math.floor(((n - 1) >>> 0) / 20);
  if (k === 2) m.sh(c + 0x46, m.lhu(c + 0x46) + m.lhu(m.lw(0x800AB828) + 0x364));
  if (k === 1) {
    const cur = m.lw(0x800AB828), y = m.lh(c + 0x46);
    m.sh(c + 0x48, m.lhu(c + 0x48) + m.lhu(cur + 0x368));
    m.sw(cur + 0x36C, y);
  }
  if (k === 5) {
    const cur = m.lw(0x800AB828);
    m.sh(c + 0x48, m.lhu(c + 0x48) - m.lhu(cur + 0x368));
    if (m.lw(cur + 0x368) !== 0) m.sh(c + 0x46, m.lhu(c + 0x46) + m.lhu(cur + 0x36C));
  }
  return 0;
});

// ---- 800F92CC, a pending hit (flags 0x10), called from the tick: clear the flag, apply the damage and pick
// the reaction. The hit list is +0x324 (index of the last hit, -1 none), part ids +0x326.., zones +0x32B..,
// damage +0x330..; the parts are 0x5C-byte records from +0x392 with their state at +0x39A.
P(0x800F92CC, (m, a) => {
  m.sw(a + 0x320, m.lw(a + 0x320) & ~0x10);
  m.call(0x80081E94, a);
  const c = m.lh(a + 0x85E);
  if (c < 0xD && c > 10 && m.lbu(0x8006357C) === 0) m.sb(0x8006357C, 1);
  if (m.lh(a + 0x31E) > 0) {
    const md = m.lhu(a + 0x316), st = m.lhu(a + 0x318);
    m.sh(a + 0x316, 2); m.sh(a + 0x318, 6);
    let u, s;
    if (zc(m, 0x800FA224, a) === 0) {
      u = zc(m, 0x800F9700, a);
      if (u & 0x8000) { s = m.lh(a + 0x318); m.call(E.clipC54, a, s, u & 0x7FFF, 4); }
      else m.call(E.clipBC0, a, m.lh(a + 0x318), u);        // a2 still holds the reaction code
    } else {
      if ((m.call(E.rand) & 0xFF) < 0x99) zc(m, 0x800F8560, a, 0);
      u = zc(m, 0x800F9474, a);
      if (!(u & 0x8000)) {
        if (u === m.lh(a + 0x85E)) m.call(E.clipBC0, a, m.lh(a + 0x318), u);
        else m.call(E.clipC54, a, m.lh(a + 0x318), u, 4);
      } else { m.sh(a + 0x316, md); m.sh(a + 0x318, st); }
    }
  }
  let t = null;
  switch (m.lbu(a + 0x315)) {
    case 0: case 1: case 2: case 8: case 9: t = A(0x800FD9D4); break;
    case 4: case 5: case 6: t = A(0x800FD9D8); break;
    case 10: t = A(0x800FD9DC); break;
  }
  if (t !== null) zc(m, 0x800FA054, a, t);
});

// ---- 800F9474, the reaction for a hit that did not kill: a clip code, or code|0x8000 = "knock-back only"
// (+0x368 = +-0x180 tilt). The row is picked by the current clip and a roll, then shifted by the struck
// part's state (+2) and zone (+1): table 0x800FD9E0.
P(0x800F9474, (m, a) => {
  if (m.lw(a + 0x320) & 0x1000) return 0x20;
  let row, u;
  const c = m.lh(a + 0x85E);
  switch (m.lhu(a + 0x85E)) {
    case 0: case 1: case 2: case 3: case 4: case 5: case 0x14: case 0x1B: case 0x1C: case 0x1F:
    case 0x26: case 0x27: case 0x28: case 0x29: {
      const b = m.call(E.rand) & 0xFF;
      if (b === 0) row = 4;
      else { row = 0; if (b > 0x14) { row = 2; if (b > 0x19) { row = 4; if (b < 0x1F) row = 3; } } }
      u = 2; break;
    }
    case 6: case 8: case 0xC: case 0x15: return c;
    case 7: case 10: case 0xB: row = 4; u = 0; break;
    case 0xD: return 0x19;
    default: row = 4; u = c; break;
  }
  let k = row * 4, hi = 0;
  const n = m.lh(a + 0x324);
  for (let i = 0; i + 1 <= n - 0 && i < n; i++) {          // as written: compares each entry with the next
    hi = i;
    if (m.lh(a + (i + 1) * 2 + 0x33A) < m.lh(a + i * 2 + 0x33A)) hi = i + 1;
  }
  m.sw(A(0x800FDAF8), hi);
  const ps = m.lh(a + m.lbu(a + hi + 0x326) * 0x5C + 0x39A);
  if (ps >= 0 && ps > 4 && ps < 0xB && ps > 6) k += 2;
  switch (m.lbu(a + hi + 0x32B)) { case 2: case 3: case 4: case 5: k += 1; }
  const S = SCR(m);
  if ((k >>> 0) < 0x10) {
    m.sw(S + 0x10, 0);
    if (m.call(E.dist2, a) < 0x2711) m.sw(S + 0xC, m.call(E.dist2, a) > 5000 ? 500 : 1000);
    else m.sw(S + 0xC, 200);
    m.sw(a + 0x368, 0);
    return m.lw(k * 4 + A(0x800FD9E0));
  }
  m.sw(S + 0xC, 0);
  m.sw(a + 0x368, m.lw(k * 4 + A(0x800FD9E0)) === 0 ? -0x180 : 0x180);
  return (u | 0x8000) >>> 0;
});

// ---- 800F9700, the reaction for the hit that killed (800FA224 returned 0): a clip code, or code|0x8000 (800F92CC
// then plays it with 80080C54). The current clip picks first (table 0x800F819C, cases clip - 8); for the rest the
// struck part (of the last two queued hits, the smaller +0x33A, the first on a tie, as in 800F9474, kept in
// 0x800FDAF8) decides by its state (table
// 0x800F823C) and zone (+0x32B; tables 0x800F826C / 0x800F828C: zones 2..5 are one side, 0,1,6,7 the other).
// (The state-3/4 roll < 0x20 branch, with sound 0xE and a second roll, is reached only by forced calls: shadow-exact.)
P(0x800F9700, (m, a) => {
  switch (s16(m.lhu(a + 0x85E) - 8)) {
    case 0: case 0xA: case 0xB: case 0x1D: case 0x27: return 0x8009;
    case 1: case 0xD: return m.lh(a + 0x85E);
    case 4: case 8: case 9: case 0xF: return 0xD;
    case 5: return 0x1A;
    case 6: case 7: case 0x10: return 9;
    case 0x1B: case 0x1C: return 0x800D;
  }
  const n = m.lh(a + 0x324);
  let hi = 0;
  for (let i = 0; i < n; i++) hi = m.lh(a + (i + 1) * 2 + 0x33A) < m.lh(a + i * 2 + 0x33A) ? i + 1 : i;
  m.sw(A(0x800FDAF8), hi);
  const side = z => z >= 2 && z <= 5;                    // zone < 8 here; >= 8 keeps the clip
  switch (m.lh(a + m.lbu(a + hi + 0x326) * 0x5C + 0x39A)) {
    case 0: m.sh(a + 0x316, 1); m.sh(a + 0x318, 9); return 3;
    case 1: { const z = m.lbu(a + hi + 0x32B); return z >= 8 ? m.lh(a + 0x85E) : side(z) ? 0xC : 8; }
    case 3: case 4: {
      if ((m.call(E.rand) & 0xFF) >= 0x20) return 0x800B;
      const z = m.lbu(a + hi + 0x32B);
      if (z >= 8) return m.lh(a + 0x85E);
      zc(m, 0x800F8598, a, 0xE);
      const lo = (m.call(E.rand) & 0xFF) < 0xCC;
      return side(z) ? (lo ? 0x800A : 0x8006) : (lo ? 0x8006 : 0x800A);
    }
    case 2: case 7: case 8: case 9: case 0xA: return 0x800B;
    default: return m.lh(a + 0x85E);                     // states 5, 6, negative or >= 11
  }
});

// ---- 800F9F88(actor, part, kind, list): sever/break effects. list = 12-byte rows {kind, byte offset, arg} ended by a
// negative kind; each row of this kind clears the actor byte at the offset, plays sound 0xE and calls 8009980C on the
// part's object (+0x3BC) with arg as the 5th argument. Returns the number of rows that matched.
// The three lists this record passes (0x800FD9D4/D8/DC) hold only the terminator, so the row body never runs in
// this data; the row body is shadow-exact on forced lists (VIEWER.md "record 0x00").
P(0x800F9F88, (m, a, part, kind, t) => {
  let n = 0;
  for (; m.lw(t) >= 0; t = (t + 12) | 0) {
    if (m.lw(t) !== (kind | 0)) continue;
    n++;
    m.sb(a + m.lw(t + 4), 0);
    zc(m, 0x800F8598, a, 0xE);
    m.call(0x8009980C, m.lw(a + part * 0x5C + 0x3BC), 0, 0, 0, m.lw(t + 8));
  }
  return n;
});

// ---- 800FA054(actor, table): per struck part, a roll may sever or break it (800F9F88); the list is then reset
P(0x800FA054, (m, a, tbl) => {
  if (m.lh(a + 0x324) >= 0) {
    for (let i = 0; i <= m.lh(a + 0x324); i++) {
      if (m.lh(a + i * 2 + 0x330) === 0) continue;
      const part = m.lbu(a + i + 0x326), pr = a + part * 0x5C, ps = m.lh(pr + 0x39A);
      const hit = (kind, field, val) => {
        if (zc(m, 0x800F9F88, a, part, kind, tbl) !== 0) m.sh(pr + field, val);
        zc(m, 0x800F8598, a, 0xE);
      };
      if (ps === 3) {
        if ((m.call(E.rand) & 0xFF) < 0x20) hit(5, 0x396, 0x140);
        else if ((m.call(E.rand, a) & 0xFF) < 0x10) hit(3, 0x39A, -1);
      } else if (ps < 4) {
        if (ps === 0 && m.lw(SCR(m) + 0x1C) === 0) hit(0, 0x39A, -1);
      } else if (ps === 4) {
        if ((m.call(E.rand) & 0xFF) < 0x20) hit(6, 0x396, 0x140);
        else if ((m.call(E.rand, a) & 0xFF) < 0x10) hit(4, 0x39A, -1);
      }
    }
  }
  m.sh(a + 0x324, -1);
});

// ---- 800FA224, damage: subtract each hit from hp (+0x31E); 0 = died (mode 3 / sub-state 7), 1 = alive
P(0x800FA224, (m, a) => {
  const n = m.lh(a + 0x324);
  if (n < 0) return 1;
  const dead = () => { zc(m, 0x800F85BC, a, 6, 1); m.sh(a + 0x316, 3); m.sh(a + 0x318, 7); return 0; };
  const f = m.push(8);
  for (let i = 0; i <= m.lh(a + 0x324); i++) {
    const part = m.lbu(a + i + 0x326), ps = a + part * 0x5C;
    if (m.lh(ps + 0x39A) === 0) {
      zc(m, 0x800F8598, a, 0xE); zc(m, 0x800F85BC, a, 6, 1);
      m.sh(a + 0x31E, -1); m.sh(a + 0x316, 3); m.sh(a + 0x318, 7);
      m.pop(8); return 0;
    }
    m.sh(f, m.lhu(a + i * 2 + 0x330));
    const k = zc(m, 0x800FA3C8, a, f);
    m.sh(a + i * 2 + 0x330, m.lhu(f));
    if (m.lh(ps + 0x39A) === 1 && k === 0) { m.sh(a + 0x31E, -1); m.pop(8); return dead(); }
    const hp = (m.lhu(a + 0x31E) - m.lhu(f)) | 0;
    m.sh(a + 0x31E, hp);
    if ((hp << 16) < 1) {
      if (m.lh(a + part * 0x5C + 0x39A) === 1) m.sh(a + 0x31E, -1);
      m.pop(8); return dead();
    }
  }
  m.pop(8);
  return 1;
});

// ---- 800FAD74, sub-state 6: the knock-back. Phase 0 sets the push (scratch +0x10 speed, +0x14 decay 20),
// phase 1 slides and decays by 2 a frame, phase 2 waits for the clip's cue bit and goes back to walking.
P(0x800FAD74, (m, a) => {
  const push = () => {
    const S = SCR(m);
    m.sw(a + 0x87C, m.lw(a + 0x87C) + Math.imul(m.lw(a + 0x378), m.lw(S + 0x14)));
    m.sw(a + 0x884, m.lw(a + 0x884) + Math.imul(m.lw(a + 0x380), m.lw(S + 0x14)));
    const v = m.lw(S + 0x14) - 2; m.sw(S + 0x14, v);
    return v;
  };
  const back = () => {                                  // LAB_800FB0C0
    const S = SCR(m);
    m.sw(S + 0x14, 0); m.sw(S + 0x10, 0);
    if (m.lh(a + 0x85E) === 0x20 &&
        m.lhu(m.lw(a + 0x1D8) + 0x16) === ((m.lw(m.lw(S + 0x94) + 0x80) + 10) >>> 0) &&
        (m.call(E.rand, a) & 0xFF) < 0xCC) {
      m.call(E.clipC2C, a, 8, 4);
      m.sw(SCR(m) + 0x14, 0x14);
      m.sh(a + 0x31C, m.lh(a + 0x31C) + 1);
      return;
    }
    if (zc(m, 0x800F8728, a, 1, 1) === 0) return;
    m.sw(a + 0x374, 0);
    m.sw(a + 0x320, m.lw(a + 0x320) & ~0x1000);
    if (m.lh(a + 0x85E) !== 0x19 && m.lh(a + 0x85E) !== 0x2F) {
      m.sw(a + 0x374, 1);
      m.sh(a + 0x316, 1);
      const v = zc(m, 0x800F922C, a, zc(m, 0x800F9CE4, a, (m.call(E.rand) & 1) | 2));
      m.call(E.clipBC0, a, 4, v);
      return;
    }
    m.sh(a + 0x316, 1);
    m.call(E.clipBC0, a, 4, 0x10);
    zc(m, 0x800F8598, a, 2);
  };
  const ph = m.lh(a + 0x31C);
  if (ph === 1) {
    if (push() < 1) {
      const S = SCR(m);
      m.sw(S + 0x14, 0); m.sw(S + 0x10, 0); m.sw(a + 0x884, 0); m.sw(a + 0x87C, 0);
      m.sh(a + 0x31C, m.lh(a + 0x31C) + 1);
    }
    if (zc(m, 0x800F8728, a, 1, 1) === 0) return;
    back(); return;
  }
  if (ph === 2) { back(); return; }
  if (ph === 3) {
    if (zc(m, 0x800F8728, a, 1, 1) !== 0) {
      m.sh(a + 0x316, 1);
      m.sw(a + 0x320, m.lw(a + 0x320) & ~0x1000);
      m.call(E.clipBC0, a, 4, 0xE);
      zc(m, 0x800F8598, a, 2);
    }
    if (push() > 0) return;
    const S = SCR(m); m.sw(S + 0x14, 0); m.sw(S + 0x10, 0);
    return;
  }
  if (ph !== 0) return;
  const S = SCR(m);
  let nx;
  const tilt = () => { m.sw(a + 0x368, -0x180); };
  switch (s16(m.lhu(a + 0x85E) - 6)) {
    case 0: case 4: m.sw(S + 0x10, m.lw(S + 0x10) + Math.trunc(m.lw(S + 0xC) / 2)); nx = m.lh(a + 0x31C) + 1; break;
    case 1: case 5: m.sw(S + 0x10, m.lw(S + 0x10) + m.lw(S + 0xC)); nx = m.lh(a + 0x31C) + 1; break;
    case 2: case 6: m.sw(S + 0x10, m.lw(S + 0x10) + Math.trunc(m.lw(S + 0xC) * 6 / 5)); nx = m.lh(a + 0x31C) + 1; break;
    case 9: case 0xB: {
      const c = m.lw(a + 0x1D4), lim = s16(m.lhu(a + 0x85E) - 6) === 9 ? 0x78 : 0x98;
      const near = (m.lhu(c + 0x16) - m.lhu(c + 0x18)) < lim;
      nx = 2;
      if (!near && m.lw(a + 0x368) === 0) tilt();
      break;
    }
    case 0xF: nx = 2; break;
    case 0x11: tilt(); nx = 2; break;
    case 0x1A: m.sw(S + 0x10, 500); nx = m.lh(a + 0x31C) + 1; break;
    default: nx = 2; break;
  }
  m.sh(a + 0x31C, nx);
  if (m.lw(SCR(m) + 0x14) === 0) m.sw(SCR(m) + 0x14, 0x14);
  let sp = null;
  switch (m.lbu(a + m.lw(A(0x800FDAF8)) + 0x32B)) {
    case 0: case 1: case 6: case 7: sp = Math.trunc(m.lw(SCR(m) + 0x10) / 100); break;
    case 2: case 3: case 4: case 5: sp = -Math.trunc(m.lw(SCR(m) + 0x10) / 100); break;
  }
  if (sp !== null) m.call(E.rotlen, a + 0x1C4, a + 0x378, sp);
  m.sh(a + 0x852, 0);
});

// ---- 800FB2AC, sub-state 7 (dying, table 0x800FDA30): the head relaxes (v0 = 800F90EC's)
P(0x800FB2AC, (m, a) => zc(m, 0x800F90EC, a));
// ---- 800FB2CC, sub-state 7's second handler (table 0x800FDA6C), the death; phases (table 0x800F843C):
// 0 hp = -1, the drop (8008063C, unless scratch +0xA8 is set), one move step, flag 4; 1 at the clip's cue bit: clip
// 0x19 goes on to 0x1A, any other plays sound 0; 2 the fall clips 8/0x12 and 0xC/0x13 may (50%) switch to their
// partner, flag 2; 3 flags 0x4001; 4 done.
P(0x800FB2CC, (m, a) => {
  const next = () => m.sh(a + 0x31C, m.lhu(a + 0x31C) + 1);
  switch (m.lh(a + 0x31C)) {
    case 0:
      if (zc(m, 0x800F90DC, a) === 0) {
        m.sh(a + 0x31E, -1);
        if (m.lw(SCR(m) + 0xA8) === 0) m.call(0x8008063C, a, m.lh(a + 0x850));
        m.call(0x8009980C, a, 1, 0, 0, 2);
      }
      m.sw(a + 0x320, m.lw(a + 0x320) | 4); next(); break;
    case 1:
      if (zc(m, 0x800F8728, a, 1, 1) === 0) break;
      if (m.lh(a + 0x85E) === 0x19) m.call(E.clipB60, a, 0x1A); else zc(m, 0x800F8598, a, 0);
      next(); break;
    case 2: {
      next();
      const c = m.lh(a + 0x85E);
      if (c === 8 || c === 0x12) { if ((m.call(E.rand) & 0xFF) < 0x7F) m.call(E.clipC2C, a, 0x12, 2); }
      else if (c === 0xC || c === 0x13) { if ((m.call(E.rand) & 0xFF) < 0x7F) m.call(E.clipC2C, a, 0x13, 2); }
      m.sw(a + 0x320, m.lw(a + 0x320) | 2); break;
    }
    case 3: m.sw(a + 0x320, m.lw(a + 0x320) | 0x4001); next(); break;
  }
});

// empty handlers in the jump tables (jr ra) and the head-turn wrapper of the swing table
P(0x800FA488, () => {});
P(0x800FAC30, () => {});
P(0x800FBF9C, () => {});
P(0x800FAD54, (m, a) => { zc(m, 0x800F9130, a); });
// A[8], A[9], A[11], A[12], A[13] (table 0x800FDA30): jr ra
P(0x800FB498, () => {});
P(0x800FB510, () => {});
P(0x800FB860, () => {});
P(0x800FBC64, () => {});
P(0x800FBF6C, () => {});
// A[10]: 800F99F0
P(0x800FB5F4, (m, a) => { zc(m, 0x800F99F0, a); });

// ---- 800FA648, B[2] (table 0x800FDA6C): a turn of +-0x2C a tick for 0x800 / 0x2C ticks, started (50 / 50 side) when
// +0x320 & 0x20 is set; otherwise the walk vector. Port of the game's arithmetic: 0x800 is not a multiple of 0x2C, so
// +0x350 runs 24, -20, -64 ... and never reaches 0 (the turn does not end by itself; a retail bug, UNUSED.md). No state
// reaches it in play; shadow-exact through forced calls.
P(0x800FA648, (m, a) => {
  const k = m.lh(a + 0x31C);
  if (k === 1 || k === 2) {
    const t = m.lw(a + 0x350);
    if (t !== 0) { m.sw(a + 0x350, t - 0x2C); m.sh(a + 0x1C6, m.lh(a + 0x1C6) + (k === 1 ? 0x2C : -0x2C)); return; }
    m.sh(a + 0x31C, 0); m.sw(a + 0x320, m.lw(a + 0x320) & ~0x20); return;
  }
  if (k !== 0) return;
  if (!(m.lw(a + 0x320) & 0x20)) { m.call(E.rotlen, a + 0x1C4, a + 0x87C, m.lh(a + 0x866)); return; }
  const r = m.call(E.rand);
  m.sw(a + 0x350, 0x800); m.sh(a + 0x31C, (r & 1) === 0 ? 1 : 2);
});
// ---- 800FA770, B[3]: 800F8AE8 to the player >= 0 -> 800F8E24 (avoid), else 8007FB08 (800FA7C0 without the rest)
P(0x800FA770, (m, a) => {
  if (zc(m, 0x800F8AE8, a + 0x198, PX) < 0) m.call(0x8007FB08, a);
  else zc(m, 0x800F8E24, a);
});
// ---- 800FB4A0, B[8], the placed corpse: step 0 +0x316 = 3; step 1 hp -1, flags 0x4003, the model's +0xA0 / A4 / A8
// = its +0xD6 - 1, byte +0 = 0. v0: the new step, or -1 past step 1.
P(0x800FB4A0, (m, a) => {
  const k = m.lh(a + 0x31C);
  if (k === 0) m.sh(a + 0x316, 3);
  else if (k === 1) {
    m.sh(a + 0x31E, -1);
    m.sw(a + 0x320, m.lw(a + 0x320) | 0x4003);
    const o = m.lw(a + 0x8BC), v = m.lh(o + 0xD6) - 1;
    m.sw(o + 0xA8, v); m.sw(o + 0xA4, v); m.sw(o + 0xA0, v);
    m.sb(a, 0);
  } else return -1;
  const n = m.lhu(a + 0x31C) + 1; m.sh(a + 0x31C, n);
  return n;
});
// ---- 800FB518, B[9]: killed in place (8008063C, scratch +0xA8 = 1, hp -1, 60 ticks), then 80080BC0(7, 0x15 / 8 by
// +0x35C); the walk vector every tick
P(0x800FB518, (m, a) => {
  const k = m.lh(a + 0x31C);
  if (k === 0) {
    m.call(0x8008063C, a, m.lh(a + 0x850));
    m.sw(SCR(m) + 0xA8, 1);
    m.sh(a + 0x31E, -1); m.sh(a + 0x852, 0x3C); m.sw(a + 0x35C, 0);
    m.sh(a + 0x31C, k + 1);
  } else if (k !== 1) return;
  const s = m.lh(a + 0x852);
  m.sh(a + 0x852, s - 1);
  if (s === 1) { m.sh(a + 0x316, 3); m.call(E.clipBC0, a, 7, m.lw(a + 0x35C) === 0 ? 0x15 : 8); }
  m.call(E.rotlen, a + 0x1C4, a + 0x87C, m.lh(a + 0x866));
});
// ---- 800FB614, B[10], feeding: clip 0x14 for (rand & 3) + 1 more loops (scratch +0x88), then clip 0 and a pause of
// (rand & 3) * 60 (+0x8C), then 0x14 again. The 0x44C key at rframe 0 plays 80080EEC(6, 6, 0x7F, 0x7F). Every tick:
// with flag 0x2A clear, actors 0x72 / 0x73 wake on flags 0x13 / 0x14 (sub 4 via 80080BC0(4, 2), +0x370 = 150 + rand).
P(0x800FB614, (m, a) => {
  const S = () => SCR(m);
  tick: {
    const k = m.lh(a + 0x31C);
    if (k === 1) {
      if (zc(m, 0x800F8728, a, 1, 1) === 0) {
        const c = m.lw(a + 0x1D8);
        if (m.lh(c + 0x14) === 0x44C && m.lh(c + 0x10) === 0) m.call(0x80080EEC, 6, 6, 0x7F, 0x7F);
        break tick;
      }
      const n = m.lw(S() + 0x88);
      if (-2 < n) { m.sw(S() + 0x88, n - 1); m.call(E.clipC2C, a, 0x14, 4); break tick; }
      m.call(E.clipB60, a, 0);
      const r = m.call(E.rand);
      m.sw(S() + 0x8C, (r & 3) * 0x3C);
    } else if (k > 1) {
      if (k === 2) {
        const w = m.lw(S() + 0x8C);
        if (w < 0) { m.call(E.clipB60, a, 0x14); m.sh(a + 0x31C, 0); }
        else m.sw(S() + 0x8C, w - 1);
      }
      break tick;
    } else {
      if (k !== 0) break tick;
      if (m.lh(a + 0x85E) !== 0x14) {
        const r = m.call(E.rand);
        m.sw(S() + 0x8C, (r & 3) * 0x3C); m.sh(a + 0x31C, 2);
        break tick;
      }
      const r = m.call(E.rand);
      m.sw(S() + 0x88, (r & 3) + 1);
    }
    m.sh(a + 0x31C, m.lh(a + 0x31C) + 1);
  }
  if (m.call(0x8008FDF0, 0x80063750, 0x2A) !== 0) return;
  const id = m.lh(a + 0x850);
  if (id !== 0x72 && id !== 0x73) return;
  if (m.call(0x8008FDF0, 0x80063750, id === 0x72 ? 0x13 : 0x14) !== 0) {
    m.sh(a + 0x316, 1);
    m.call(E.clipBC0, a, 4, 2);
    m.sh(a + 0x852, 0);
    const r = m.call(E.rand);
    m.sw(a + 0x370, (r & 0xFF) + 0x96);
  }
});
// ---- 800FB868, B[11], the lunge and the grab: step 0 waits for the clip's end, then grabs (0x1D, steps 2..8) when
// +0x868 < 0x340, in view, +0x35C & 2 and the attack token, else misses (0x1F, step 1); 2 the side from 800852B8;
// 3 / 4 turn round the player (-20 at 0x23 from his position) by 0x37 a tick; 5 clip 0x1E and sound 8; 6 the bite at
// the key (8008566C(6, 0), 80084D44); 7 frees the hold flag; 8 lets go when the player state is 3.
P(0x800FB868, (m, a) => {
  const k = m.lhu(a + 0x31C);
  const walk = v => { if (v < -0x7F) v = -0x7F; m.call(E.rotlen, a + 0x1C4, a + 0x87C, v); };
  switch (k) {
    case 0: {
      if (zc(m, 0x800F8728, a, 1, 1) !== 0) {
        let u;
        if (m.call(E.dist2, a) < 0x340 && (m.lw(a + 0x320) & 0x40) && (m.lw(a + 0x35C) & 2) && zc(m, 0x800F8628, a, 0x1F) !== 0) {
          m.sb(0x8006357C, 0);
          m.sw(a + 0x320, m.lw(a + 0x320) | 0x20000);
          m.call(E.clipC2C, a, 0x1D, 2);
          u = 2;
        } else { m.call(E.clipC2C, a, 0x1F, 2); u = 1; }
        m.sh(a + 0x31C, u);
      }
      walk(m.lh(a + 0x866) << 2);
      break;
    }
    case 1:
      if (zc(m, 0x800F8728, a, 1, 1) !== 0) m.call(E.clipBC0, a, 4, 4);
      walk(m.lh(a + 0x866) << 1);
      break;
    case 2: {
      m.sw(a + 0x320, m.lw(a + 0x320) | 0x8000);
      const s = s16(m.call(0x800852B8, 0x800A89B0, a + 0x198));
      if (s < 0x400) { m.sw(a + 0x35C, s); m.sh(a + 0x31C, 3); }
      else { m.sw(a + 0x35C, -s & 0xFFF); m.sh(a + 0x31C, 4); }
      break;
    }
    case 3: case 4: {
      if (m.lw(a + 0x35C) === 0) { m.sh(a + 0x31C, 5); return; }
      const y = s16(m.lh(0x800A89F6) + (k === 3 ? -m.lh(a + 0x35C) : m.lh(a + 0x35C)));
      const sv = m.push(0x18), vec = sv + 8;
      m.sh(sv, 0); m.sh(sv + 2, y); m.sh(sv + 4, 0);
      m.call(E.rotlen, sv, vec, -20);
      m.sw(a + 0x198, (m.lw(0x800A89C8) + Math.imul(m.lw(vec), 0x23)) | 0);
      m.sw(a + 0x19C, m.lw(0x800A89CC));
      m.sw(a + 0x1A0, (m.lw(0x800A89D0) + Math.imul(m.lw(vec + 8), 0x23)) | 0);
      m.pop(0x18);
      const n = (m.lw(a + 0x35C) - 0x37) | 0;
      m.sw(a + 0x35C, n);
      m.sh(a + 0x1C6, (y + 0x800) & 0xFFF);
      if (n < 1) m.sw(a + 0x35C, 0);
      break;
    }
    case 5:
      if (zc(m, 0x800F8728, a, 1, 1) === 0) return;
      zc(m, 0x800F8598, a, 8);
      m.call(E.clipC2C, a, 0x1E, 2);
      m.sw(a + 0x35C, 0);
      m.sh(a + 0x31C, m.lh(a + 0x31C) + 1);
      break;
    case 6: {
      if (zc(m, 0x800F8728, a, 1, 1) === 0) {
        const key = (m.lw((Math.imul(m.lh(a + 0x85E), 4) + m.lw(SCR(m) + 0x94)) | 0) + 4) >>> 0;
        if (m.lhu(m.lw(a + 0x1D8) + 0x16) !== key) return;
        if (m.lw(0x800B7F6C) !== 1) return;
        m.call(0x8008566C, a, 6, 0);
        m.call(0x80084D44, a);
        return;
      }
      const n = (m.lw(a + 0x35C) + 1) | 0;
      m.sw(a + 0x35C, n);
      if (n < 1) { m.call(E.clipC2C, a, 0x1E, 2); return; }
      m.sh(a + 0x31C, m.lh(a + 0x31C) + 1);
      break;
    }
    case 7:
      m.sw(a + 0x320, m.lw(a + 0x320) & 0xFFFF7FFF);
      m.sh(a + 0x31C, m.lh(a + 0x31C) + 1);
      break;
    case 8:
      if (m.lw(0x800B7F6C) === 3) {
        m.sw(a + 0x374, 1); m.sh(a + 0x316, 1);
        const r = m.call(E.rand);
        const v = zc(m, 0x800F922C, a, zc(m, 0x800F9CE4, a, (r & 1) | 2));
        m.call(E.clipBC0, a, 4, v);
      }
      break;
  }
});
// ---- 800FBC6C, B[12], the bite: step 0 bites (0x24, step 2) on the key at +8 of the clip's mark when +0x868 < 0x380,
// in view and the attack token, else step 1 (back to sub 4 with 0x10); the walk vector x8 between keys +2 and +7;
// 2 holds the player (placed -20 at 0x23 from him, facing him; 8007942C, 80084E80); 3 bites again until +0x358 >= 3
// (types 0-2 / 8-10 count up, 4-6 stop at once), then 80080C54(4, 0xD, 2); 4 back to sub 7 at the clip's end.
P(0x800FBC6C, (m, a) => {
  const mark = () => m.lw((Math.imul(m.lh(a + 0x85E), 4) + m.lw(SCR(m) + 0x94)) | 0);
  switch (m.lhu(a + 0x31C)) {
    case 0: {
      if (mark() + 8 <= m.lhu(m.lw(a + 0x1D8) + 0x16)) {
        let u = 1;
        if (m.call(E.dist2, a) < 0x380 && (m.lw(a + 0x320) & 0x40)) {
          if (zc(m, 0x800F8628, a) !== 0) {
            m.sb(0x8006357C, 0);
            m.sw(a + 0x320, m.lw(a + 0x320) | 0x20000);
            m.call(E.clipC2C, a, 0x24, 2);
            u = 2;
            m.sw(a + 0x358, 0);
          }
        }
        m.sh(a + 0x31C, u);
      }
      const t = mark(), ti = m.lhu(m.lw(a + 0x1D8) + 0x16);
      if (ti < t + 2 || t + 7 < ti) return;
      let v = m.lh(a + 0x866) << 3;
      if (v < -0x7F) v = -0x7F;
      m.call(E.rotlen, a + 0x1C4, a + 0x87C, v);
      return;
    }
    case 1: m.call(E.clipBC0, a, 4, 0x10); return;
    case 2: {
      m.sw(a + 0x320, m.lw(a + 0x320) | 0x8000);
      const vec = m.push(0x10);
      m.call(E.rotlen, 0x800A89F4, vec, -20);
      m.sw(a + 0x198, (m.lw(0x800A89C8) + Math.imul(m.lw(vec), 0x23)) | 0);
      m.sw(a + 0x19C, m.lw(0x800A89CC));
      m.sw(a + 0x1A0, (m.lw(0x800A89D0) + Math.imul(m.lw(vec + 8), 0x23)) | 0);
      m.pop(0x10);
      m.sh(a + 0x1C6, (m.lh(0x800A89F6) + 0x800) & 0xFFF);
      m.call(E.dist2, a);
      m.call(0x8007942C, a, 0, m.lw(a + 0x868), 1, 1);
      m.call(0x80084E80, a);
      m.sh(a + 0x31C, m.lh(a + 0x31C) + 1);
      return;
    }
    case 3: {
      if (zc(m, 0x800F8728, a, 1, 1) === 0) return;
      const ty = m.lbu(a + 0x315);
      if (ty <= 2 || (ty >= 8 && ty <= 10)) m.sw(a + 0x358, m.lw(a + 0x358) + 1);
      else if (ty >= 4 && ty <= 6) m.sw(a + 0x358, 4);
      if (m.lw(a + 0x358) < 3) { m.call(E.clipC2C, a, 0x24, 2); return; }
      m.call(E.clipC54, a, 4, 0xD, 2);
      m.sh(a + 0x31C, m.lh(a + 0x31C) + 1);
      return;
    }
    case 4:
      if (zc(m, 0x800F8728, a, 1, 1) === 0) return;
      m.call(E.clipBC0, a, 7, m.lh(a + 0x85E));
      return;
  }
});
// ---- 800FBF74, B[13]: 80080C54(actor, 4, 4, 4)
P(0x800FBF74, (m, a) => { m.call(E.clipC54, a, 4, 4, 4); });
// ---- modes (table 0x800FDAA8): mode 0 800FC0FC sets +0x316 = 1 (v0 1)
P(0x800FC0FC, (m, a) => { m.sh(a + 0x316, 1); return 1; });
// ---- mode 4 800FC534 (NOT reached in play): with hp >= 300, a pad-driven test zombie - pad word 0x800B4EA8 bits
// 0x1000 / 0x4000 forward / back, 0x2000 / 0x8000 sideways (+-0x400); hp >= 0x1F5 reads 0x10 / 0x40 / 0x20 / 0x80
P(0x800FC534, (m, a) => {
  const hp = m.lh(a + 0x31E);
  if (hp < 300) return;
  const [fw, bk, l, r] = hp < 0x1F5 ? [0x1000, 0x4000, 0x2000, 0x8000] : [0x10, 0x40, 0x20, 0x80];
  const pad = m.lw(0x800B4EA8), y = m.lh(a + 0x1C6);
  let yy = y, len;
  if (pad & fw) len = m.lh(a + 0x866);
  else if (pad & bk) len = -m.lh(a + 0x866);
  else if (pad & l) { yy = y + 0x400; len = m.lh(a + 0x866); }
  else if (pad & r) { yy = y - 0x400; len = m.lh(a + 0x866); }
  else return;
  const sv = m.push(8);
  m.sh(sv, m.lhu(a + 0x1C4)); m.sh(sv + 2, yy); m.sh(sv + 4, m.lhu(a + 0x1C8));
  m.call(E.rotlen, sv, a + 0x87C, len);
  m.pop(8);
});

// ---- 800FC7B4, the spawn init (engine table 0x800A4204, a0 = the slot index's word, a1 = the actor): handlers +0x894
// 800FC6F4 / +0x840 800FD728 / +0x844 800FD478, the walk vector from 800832D0; the scratch slot (+0x314 * 0xAC) is
// cleared, +0x98 = rand & 7; the clip-set table 0x800B87F0[index] and the mark table (+0x94) by type +0x315 (0-2 / 8 / 9,
// 4-6, 10; 3 / 7 keep theirs); the walk speed rolled from 0x800FDADC (cumulative x 51 / 20 against rand & 0xFF) into
// 0x800FDABC (-13 .. -25); in stage 11 room 8 the floor-table slot from 80083000 and the floor 800835C8 finds, in
// stage 8 room 2 the slot only. Verified by crafted calls (zprobe.js), not by a recorded spawn.
P(0x800FC7B4, (m, ix, a) => {
  m.sw(a + 0x894, A(0x800FC6F4)); m.sw(a + 0x840, A(0x800FD728));
  m.sw(a + 0x364, 0); m.sw(a + 0x368, 0);
  m.sw(a + 0x844, A(0x800FD478));
  m.sh(a + 0x866, m.call(0x800832D0, a, 0));
  const s = (m.lbu(a + 0x314) * 0xAC + A(0x800FDB08)) | 0;
  m.sw(A(0x800FDFBC), s);
  for (let o = 0xC; o <= 0x1C; o += 4) m.sw(s + o, 0);
  m.sw(s + 0x84, 0);
  const r = m.call(E.rand);
  m.sw(A(0x800FDFC0), 0);
  m.sw(SCR(m) + 0x98, r & 7); m.sw(SCR(m) + 0x9C, 0); m.sw(SCR(m) + 0xA8, 0);
  let set = 0, mark = 0;
  switch (m.lbu(a + 0x315)) {
    case 0: case 1: case 2: case 8: case 9: set = 0x800FD81C; mark = 0x800FD5E8; break;
    case 4: case 5: case 6: set = 0x800FD8E4; mark = 0x800FD690; break;
    case 10: set = 0x800FD9AC; mark = 0x800FD5E8; break;
  }
  if (set) { m.sw((0x800B87F0 + Math.imul(m.lw(ix), 4)) | 0, A(set)); m.sw(SCR(m) + 0x94, A(mark)); }
  const q = m.call(E.rand) & 0xFF;
  let i = 0;
  for (; i < 7; i++) if (q <= Math.trunc(Math.imul(m.lw(A(0x800FDADC) + 4 * i), 0x33) / 0x14)) break;
  const v = m.lw(A(0x800FDABC) + 4 * i), S = SCR(m);
  m.sw(S + 8, v); m.sw(S + 4, v);
  m.sh(a + 0x866, m.lhu(S + 4));
  m.sw(S + 0x90, m.lbu(a + 0x314) & 1);
  const st = m.lw(0x800B4EB0), rm = m.lw(0x800B4130);
  if (st === 11 && rm === 8) {
    const f = m.call(0x80083000, a);
    m.sw(a + 0x354, f);
    if (f < 0) { m.sw(a + 0x354, -1); return; }
    for (let k = m.lbu(m.lw(0x800A8CC0) + 4); k <= m.lbu(m.lw(0x800A8CC0) + 5); k++)
      if (m.call(0x800835C8, m.lw(a + 0x198), m.lw(a + 0x1A0), k) !== 0) { m.sh(a + 0x854, k); m.sh(a + 0x856, k); break; }
    m.sw(SCR(m) + 0xA4, m.lw(a + 0x354));
  } else if (st === 8 && rm === 2) {
    m.sw(a + 0x354, m.call(0x80083000, a));
    m.sh(a + 0x856, -1);
  }
});
// ---- 800FCADC (from 800FCBE8 in stage 11 room 8 / stage 8 room 2): the floor-table entry +0x354 (12 bytes at
// 0x800B41B8: flag, x, y, z, yaw) - flag 1 puts y on the actor, then x / z / yaw are written back and the flag cleared
// (with +0x354 = -1 the clear lands on 0x800B41AC, as the game does); then the slot is kept (scratch +0xA4) only
// while x < -0x145F and z > 0x1E13, else -1
P(0x800FCADC, (m, a) => {
  const T = 0x800B41B8, e = () => (T + Math.imul(m.lw(a + 0x354), 0xC)) | 0;
  if (m.lw(a + 0x354) >= 0) {
    if (m.lh(e()) === 1) m.sw(a + 0x19C, m.lh(e() + 4));
    m.sh(e() + 2, m.lhu(a + 0x198));
    m.sh(e() + 6, m.lhu(a + 0x1A0));
    m.sh(e() + 8, m.lhu(a + 0x1C6));
  }
  m.sh(e(), 0);
  if (m.lw(a + 0x198) < -0x145F && m.lw(a + 0x1A0) > 0x1E13) { m.sw(a + 0x354, m.lw(SCR(m) + 0xA4)); return; }
  m.sw(a + 0x354, -1);
});
// ---- 800FD030 (NOT called: no jal, table word or pointer build in the record image refers to it): a speed burst -
// every 60 ticks, in view, within 6000 and 800F8924(0x28), a 27 / 256 chance sets the walk speed (scratch +4) to -50;
// back to the rolled speed (+8) out of view, past 6000 or in sub 5 / 11 / 12 / 13. Ported as the game has it.
P(0x800FD030, (m, a) => {
  if (m.lw(SCR(m) + 4) === -50) {
    if (!(m.lw(a + 0x320) & 0x40) || m.call(E.dist, a) > 6000 || [5, 11, 12, 13].includes(m.lh(a + 0x318)))
      m.sw(SCR(m) + 4, m.lw(SCR(m) + 8));
    return;
  }
  const S = SCR(m), n = (m.lw(S + 0x9C) + 1) | 0;
  m.sw(S + 0x9C, n);
  if (n < 60) return;
  m.sw(S + 0x9C, 0);
  if (!(m.lw(a + 0x320) & 0x40)) return;
  if (m.call(E.dist, a) > 6000) return;
  if (zc(m, 0x800F8924, a, 0x28) === 0) return;
  if ((m.call(E.rand) & 0xFF) < 229) return;
  m.sw(SCR(m) + 4, -50);
});

function zSetBank(b) { ZB = b; }
if (typeof module !== 'undefined') module.exports = {ZPORT, mem: zMem, setBank: zSetBank};
