// Record 0x0B (the ground hunter: 2/1, 7/1, 11/8, 13/6, 16/7, 16/10), ported from the game's MIPS function by function
// (the zombie.js / port12.js / port0f.js method).
//
// Works on PSX-shaped memory through zombie.js's zMem. Checked by shadow testing (tools/vm/rshadow.js, PORT=port0b.js).
// Record-local addresses are bank-0 addresses through A(); in 2/1 the record sits in bank 1 (0x80100000).
// Source: the disassembly of the loaded record (s2_1.bin, scratchpad r0bdis.py); every width and sign read off it.
// The per-actor scratch slot S (0x40 bytes at 0x800FC1FC + 0x40 * slot, current one in 0x800FC3BC):
//   +0 b avoid / strafe side (3 = memory wander), +1 b post-pounce, +2 b alert reason (0 heard, 1 seen), +3 b started,
//   +4 b memory side alternator, +5 b memory point active, +6 b pending dodge turn, +7 b dodge cooldown, +8 b appear
//   timer, +9 b drop-in (1 airborne, 2 falling), +10 b close mode, +11 b second wall list, +12 b no bite,
//   +14 h memory timer, +16 h clip frame, +18 h previous, +20 h wander turn timer, +22 h damage in window,
//   +24 h hit window, +26 h pounce / strafe timer, +28 h strafe re-roll, +30 h chase entry value, +32 w roared,
//   +36 w hits in window, +40/+44 remembered point, +48..+63 previous position
// The record-wide alert state is the word at 0x800FC3C0 (0 none, 1 spawned roaring, 2 alert).
(function () {
  let OFF = 0x8000;
  const A = x => (x + OFF) >>> 0;
  const s16 = x => (x << 16) >> 16;
  const PORT = {};
  const P = (a, f) => { PORT[a.toString(16)] = f; return f; };
  const rc = (m, a, ...x) => { const f = PORT[a.toString(16)]; return f ? f(m, ...x) : m.call(A(a), ...x); };
  const jt = (m, fn, ...x) => { const f = PORT[((fn >>> 0) - OFF >>> 0).toString(16)]; return f ? f(m, ...x) : m.call(fn >>> 0, ...x); };
  const E = { rotv: 0x8006FE90, rotv2: 0x80083164, side: 0x8007C740, segdist: 0x8007C53C, d2: 0x8007C4D0, rand: 0x80011558,
    snd: 0x80081010, snd3: 0x80081B74, atk: 0x8008566C, atk2: 0x80084D44, die: 0x8008063C, hitEnd: 0x800809D8,
    stat: 0x800832D0, spawnIdx: 0x80083000, flagGet: 0x8008FDF0, rotm: 0x8002B8BC, setRot: 0x8002AF0C, applyRot: 0x8002B0EC };
  const PH = 0x31C, PX = 0x800A89C8, PY = 0x800A89CC, PZ = 0x800A89D0, Y = 0x19C, YAW = 0x1C6, PST = 0x800B7F6C;
  const SC = m => m.lw(A(0x800FC3BC));
  const ALERT = () => A(0x800FC3C0);
  const RUN = m => m.lw(A(0x800FC188));                // -210
  const dist = (m, a) => m.lw(a + 0x868) >>> 0;
  const req = (m, a, n, t) => {                      // request clip n
    m.sb(a, 1); m.sh(a + 0x31A, n); m.sh(a + 0x860, n); m.sh(a + 0x85C, 1); m.sw(a + 0x8B0, t);
    m.sw(a + 0x320, m.lw(a + 0x320) & 0xFFFF7FF3);
  };
  const ended = (m, a) => (m.lw(a + 0x320) & 8) !== 0;
  const lastKey = (m, a) => {                        // sign bit of the clip's last keyframe word
    const c = m.lw(a + 0x1D8), t = (m.lw(m.lw(a + 0x88C) + 8) + 4) | 0;
    if (m.lb(c + 13) < 0) return m.lw((t + m.lhu(c + 20) * 4 - 4) | 0) >>> 31;
    return m.lw((m.lhu(c + 22) * 4 + t + 4) | 0) >>> 31;
  };
  const sdiv = (n, d) => d === 0 ? (n >= 0 ? -1 : 1) : (n / d) | 0;
  const heard = (m, a) => dist(m, a) < 15001 && (m.lw(0x800B6390) & 3) !== 0;
  const seen = (m, a) => (m.lbu(0x800635D0) !== 0 && m.lw(0x8006356C) >= 0 && m.lw(0x80063570) >= 0) || dist(m, a) < 6001;
  const steps = (m, a, f1, f2) => {                  // footstep sound on clip frames f1 / f2
    const S = SC(m), f = m.lh(S + 16);
    if ((f === f1 && m.lh(S + 18) !== f1) || (f === f2 && m.lh(S + 18) !== f2)) m.call(E.snd3, a, 12, 1);
  };
  const decay = (m, a) => {                          // head-track offset +0x364 back toward 0 by 128
    let v = m.lw(a + 0x364);
    if (v === 0) return;
    if (v > 0) { v -= 128; m.sw(a + 0x364, v < 0 ? 0 : v); } else { v += 128; m.sw(a + 0x364, v > 0 ? 0 : v); }
  };
  const track = (m, a, R, O) => {                    // head-track offset toward the player, clamped to +-0x300
    const s2 = m.lw(a + 0x364);
    m.sw(R, m.lw(a + 0x1C4)); m.sw(R + 4, m.lw(a + 0x1C8));
    m.sh(R + 2, m.lhu(R + 2) + s2);
    m.call(E.rotv, R, O, 20);
    m.sw(O, (m.lw(O) + m.lw(a + 0x198)) | 0); m.sw(O + 8, (m.lw(O + 8) + m.lw(a + 0x1A0)) | 0);
    const d = m.call(E.side, a + 0x198, O, m.lw(PX), m.lw(PZ)) > 0 ? -128 : 128;
    m.sh(R + 2, d);
    if (d < 0 ? s2 >= -767 : s2 < 768) m.sw(a + 0x364, (m.lw(a + 0x364) + d) | 0);
  };
  // the facing cone +-h: the target (tx, tz) is left of the +h edge and right of the -h edge
  const cone = (m, a, h, R, O1, O2, tgt) => {
    m.sh(R + 4, 0); m.sh(R, 0); m.sh(R + 2, m.lhu(a + YAW) + h);
    m.call(E.rotv, R, O1, 100);
    m.sw(O1, (m.lw(O1) + m.lw(a + 0x198)) | 0); m.sw(O1 + 8, (m.lw(O1 + 8) + m.lw(a + 0x1A0)) | 0);
    m.sh(R + 2, m.lhu(R + 2) - 2 * h);
    m.call(E.rotv, R, O2, 100);
    m.sw(O2, (m.lw(O2) + m.lw(a + 0x198)) | 0); m.sw(O2 + 8, (m.lw(O2 + 8) + m.lw(a + 0x1A0)) | 0);
    let [tx, tz] = tgt(m);
    if (m.call(E.side, a + 0x198, O1, tx, tz) <= 0) return 0;
    [tx, tz] = tgt(m);
    return m.call(E.side, a + 0x198, O2, tx, tz) < 0 ? 1 : 0;
  };
  const atPlayer = m => [m.lw(PX), m.lw(PZ)];
  const atPoint = m => { const S = SC(m); return [m.lw(S + 40), m.lw(S + 44)]; };
  // the point f x k ahead along the facing, from the actor
  const probe = (m, a, B, f, k) => {
    m.call(E.rotv, a + 0x1C4, B, -100);
    for (let i = 0; i < 12; i += 4) m.sw(B + i, Math.imul(Math.imul(m.lw(B + i), f), k));
    m.sw(B, (m.lw(B) + m.lw(a + 0x198)) | 0); m.sw(B + 4, (m.lw(B + 4) + m.lw(a + Y)) | 0); m.sw(B + 8, (m.lw(B + 8) + m.lw(a + 0x1A0)) | 0);
    return rc(m, 0x800F812C, a + 0x198, B);
  };
  const turnBy = (m, a, d) => m.sh(a + YAW, (m.lhu(a + YAW) + d) & 4095);
  const dodge = (m, a, cool) => {                    // a pending dodge turn (+6): +-0x100, cooldown +7
    const S = SC(m), v = m.lbu(S + 6);
    if (v === 1 || v === 2) { m.sh(a + YAW, m.lhu(a + YAW) + (v === 1 ? -256 : 256)); m.sb(S + 7, cool); }
    m.sb(SC(m) + 6, 0);
  };

  // ---- 800F801C: the remembered point (S+40/+44) inside the facing cone +-0x2C
  P(0x800F801C, (m, a) => {
    const sp = m.push(80), r = cone(m, a, 44, sp + 48, sp + 32, sp + 16, atPoint);
    m.pop(80); return r;
  });

  // ---- 800F812C(p, q): index of the first wall the move p->q crosses from its front side, else -1. List 1 (stride
  // 16); then, with S+11 set, the second list at 0x800B63F4 (stride 20, its own index)
  const cross = (m, s, n, st, p, q) => {
    for (let i = 0; i < n; i++, s = (s + st) | 0) {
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
  };
  P(0x800F812C, (m, p, q) => {
    const l1 = m.lw(0x800B63DC), n1 = m.lbu(0x800B63D8), l2 = m.lw(0x800B63F4);
    const r = cross(m, l1, n1, 16, p, q);
    if (r !== -1) return r;
    if (m.lbu(SC(m) + 11) === 0) return -1;
    return cross(m, l2, m.lbu(0x800B63F0), 20, p, q);
  });

  // ---- 800F8454(actor, d, turn): wall avoid. Probe d x 1000 ahead; clear -> S+0 = 0, -1. On first contact pick a side
  // from probes at +-0x400; then turn by S+0 (1 left, 2 right). turn 0 -> rand % 100 + 51 (no caller passes 0)
  P(0x800F8454, (m, a, d, turn) => {
    const sp = m.push(104), B = sp + 16;
    if (s16(turn) === 0) turn = m.call(E.rand) % 100 + 51;
    const r = probe(m, a, B, 10, d);
    if (r === -1) { m.sb(SC(m), 0); m.pop(104); return -1; }
    if (m.lbu(SC(m)) === 0) {
      const s8 = m.lhu(a + YAW);
      m.sh(a + YAW, (s8 + 1024) & 4095);
      const r1 = probe(m, a, B, 10, d);
      m.sh(a + YAW, (m.lhu(a + YAW) + 2048) & 4095);
      const r2 = probe(m, a, B, 10, d);
      let side;
      if (r === r1) side = 1;
      else if (r === r2) side = 2;
      else if (r1 === -1) side = r2 === -1 ? -1 : 2;
      else if (r2 !== -1) {
        const s = (m.lw(0x800B63DC) + r * 16) | 0;   // list 1 even when r came from the second list (retail bug, kept)
        m.sw(sp + 32, m.lw(s)); m.sw(sp + 40, m.lw(s + 4)); m.sw(sp + 48, m.lw(s + 8)); m.sw(sp + 56, m.lw(s + 12));
        side = m.call(E.segdist, sp + 32, sp + 48, a + 0x198) < 1000 ? -1 : 0;
      } else side = 1;
      if (side === -1) side = (m.call(E.rand) & 1) + 1;
      m.sb(SC(m), side);
      m.sh(a + YAW, s8);
    }
    const v = m.lbu(SC(m));
    if (v === 1) m.sh(a + YAW, m.lhu(a + YAW) - turn);
    else if (v === 2) m.sh(a + YAW, m.lhu(a + YAW) + turn);
    m.sh(a + YAW, m.lhu(a + YAW) & 4095);
    m.pop(104); return r;
  });

  // ---- 800F8870(actor, relax, lead, turn): steer to the player (lead 0) or to the point lead x 1000 ahead of the
  // player's facing. In the cone (lead 0: the player +-0x2C; lead != 0: the REMEMBERED point, a bug kept as is) -> 0.
  // Else head-track (relax 0) or relax it, and turn: +-turn when reachable (0x40) -> +-48, else +-turn/3 -> +-16
  P(0x800F8870, (m, a, relax, lead, turn) => {
    const sp = m.push(112), T = sp + 16, F = sp + 32;
    if (lead === 0) { m.sw(T, m.lw(PX)); m.sw(T + 4, m.lw(PY)); m.sw(T + 8, m.lw(PZ)); }
    else {
      m.call(E.rotv, 0x800A89F4, T, -100);
      m.sw(T, (Math.imul(m.lw(T) * 10, lead) + m.lw(PX)) | 0);
      m.sw(T + 8, (Math.imul(m.lw(T + 8) * 10, lead) + m.lw(PZ)) | 0);
    }
    const inCone = lead === 0 ? cone(m, a, 44, sp + 80, sp + 64, sp + 48, atPlayer) : rc(m, 0x800F801C, a);
    if (inCone !== 0) { decay(m, a); m.pop(112); return 0; }
    if (relax === 0) track(m, a, sp + 48, sp + 56); else decay(m, a);
    m.call(E.rotv2, a + 0x1C4, F, -100);
    m.sw(F, (m.lw(F) + m.lw(a + 0x198)) | 0); m.sw(F + 8, (m.lw(F + 8) + m.lw(a + 0x1A0)) | 0);
    const right = m.call(E.side, a + 0x198, F, m.lw(T), m.lw(T + 8)) >= 0;
    const fast = (m.lw(a + 0x320) & 0x40) !== 0, d = fast ? turn : sdiv(s16(turn), 3);
    m.sh(a + YAW, (m.lhu(a + YAW) + (right ? d : -d)) & 4095);
    m.pop(112);
    return right ? (fast ? 48 : 16) : (fast ? -48 : -16);
  });

  // ---- 800F8C7C(actor, x, z, relax, turn): steer to a point; 0 while the remembered point is in the cone (relax 0 unused)
  P(0x800F8C7C, (m, a, x, z, relax, turn) => {
    if (turn === undefined) turn = m.lhu(m.sp + 16);
    const sp = m.push(88), F = sp + 16;
    if (rc(m, 0x800F801C, a) !== 0) { decay(m, a); m.pop(88); return 0; }
    m.call(E.rotv2, a + 0x1C4, F, -100);
    m.sw(F, (m.lw(F) + m.lw(a + 0x198)) | 0); m.sw(F + 8, (m.lw(F + 8) + m.lw(a + 0x1A0)) | 0);
    if (relax === 0) track(m, a, sp + 32, sp + 40); else decay(m, a);
    const right = m.call(E.side, a + 0x198, F, x, z) >= 0;
    m.sh(a + YAW, (m.lhu(a + YAW) + (right ? turn : -turn)) & 4095);
    m.pop(88);
    return right ? 16 : -16;
  });

  // ---- 800F8EA4(actor, w): the actor inside the player's rear cone (+w / -w around the player's back); no caller (retail-unused)
  P(0x800F8EA4, (m, a, w) => {
    const sp = m.push(80), R = sp + 48, O1 = sp + 32, O2 = sp + 16;
    m.sh(R, m.lhu(0x800A89F4));
    m.sh(R + 2, m.lhu(0x800A89F6) + 2048);
    m.sh(R + 4, m.lhu(0x800A89F8));
    m.sh(R + 2, (m.lhu(0x800A89F6) + 2048 + w) & 4095);
    m.call(E.rotv, R, O1, 100);
    m.sw(O1, (m.lw(O1) + m.lw(PX)) | 0); m.sw(O1 + 8, (m.lw(O1 + 8) + m.lw(PZ)) | 0);
    m.sh(R + 2, m.lhu(R + 2) - s16(w) * 2);
    m.call(E.rotv, R, O2, 100);
    m.sw(O2, (m.lw(O2) + m.lw(PX)) | 0); m.sw(O2 + 8, (m.lw(O2 + 8) + m.lw(PZ)) | 0);
    let r = 0;
    if (m.call(E.side, PX, O1, m.lw(a + 0x198), m.lw(a + 0x1A0)) > 0)
      r = m.call(E.side, PX, O2, m.lw(a + 0x198), m.lw(a + 0x1A0)) < 0 ? 1 : 0;
    m.pop(80); return r;
  });

  // ---- 800F8FD4(actor, relax, turn): memory wander. No point (S+5 = 0): when the timer is out or a wall is 10 ahead,
  // remember the player's position rotated +-0x155 around the actor (under 30000 away), S+5 = 1, timer rand % 40.
  // With a point and a wall ahead: steer to the player. Otherwise steer to the point and count down
  P(0x800F8FD4, (m, a, relax, turn) => {
    const sp = m.push(128);
    const r = probe(m, a, sp + 24, 10, 1);
    let S = SC(m), go = false;
    if (m.lbu(S + 5) !== 0) {
      if (r !== -1) { rc(m, 0x800F8870, a, 0, 0, 128); m.pop(128); return; }
      go = true;
    } else if (m.lh(S + 14) !== 0 && r === -1) go = true;
    if (go) {
      m.sb(SC(m) + 5, 0);
      S = SC(m);
      rc(m, 0x800F8C7C, a, m.lw(S + 40), m.lw(S + 44), relax, s16(turn));
      S = SC(m); m.sh(S + 14, m.lhu(S + 14) - 1);
      m.pop(128); return;
    }
    if (dist(m, a) < 30000) {
      const R = sp + 40;
      m.sh(R, 0); m.sh(R + 4, 0);
      if (m.lbu(S + 4) === 0) { m.sh(R + 2, 341); m.sb(S + 4, 1); } else { m.sh(R + 2, -341); m.sb(S + 4, 0); }
      m.call(E.rotm, R, sp + 48);
      m.call(E.setRot, sp + 48);
      m.sh(R + 2, 0);
      m.sh(R, m.lhu(PX) - m.lhu(a + 0x198));
      m.sh(R + 4, m.lhu(PZ) - m.lhu(a + 0x1A0));
      m.call(E.applyRot, R, sp + 80, sp + 96);
      S = SC(m);
      m.sw(S + 40, (m.lw(sp + 80) + m.lw(a + 0x198)) | 0);
      m.sw(S + 44, (m.lw(sp + 88) + m.lw(a + 0x1A0)) | 0);
    }
    const v = m.call(E.rand);
    S = SC(m); m.sb(S + 5, 1); m.sh(S + 14, v % 40);
    m.pop(128);
  });

  // ---- 800F9248(actor, n): walls n x 1000 away at yaw +0x200 (bit 0) and -0x200 (bit 1)
  P(0x800F9248, (m, a, n) => {
    const sp = m.push(56), B = sp + 16, s4 = m.lhu(a + YAW);
    m.sh(a + YAW, (s4 + 512) & 4095);
    const r0 = probe(m, a, B, 10, n);
    m.sh(a + YAW, (m.lhu(a + YAW) - 1024) & 4095);
    const r1 = probe(m, a, B, 10, n);
    m.sh(a + YAW, s4);
    m.pop(56);
    return (r0 !== -1 ? 1 : 0) | (r1 !== -1 ? 2 : 0);
  });

  // ---- 800F941C: pounce check: timer S+26 out, player in the +-0x2C cone, 4000..6000 away, and in +-0x155
  // (800F9424 is the same body reached by falling through from here with v0 = S; nothing else enters it)
  P(0x800F941C, (m, a) => {
    if (m.lh(SC(m) + 26) !== 0) return 0;
    const sp = m.push(72);
    let r = 0;
    if (rc(m, 0x800F8870, a, 0, 0, 48) === 0) {
      const d = dist(m, a);
      if (d < 6001 && d >= 4000) r = cone(m, a, 341, sp + 48, sp + 32, sp + 16, atPlayer);
    }
    m.pop(72); return r;
  });

  // ---- 800F9568: strafe. Re-roll when S+28 is 0 or above 50: S+26 = rand % 10, S+28 = rand % 60 + 10, side by the
  // side probe at 2000 (bit 0 only -> 1, bit 1 only -> 0, none or both -> random). Then flag 0x40000: turn +-0x100;
  // else turn +-0x40 while S+26 runs, wall avoid (1, 0x100) when it is out
  P(0x800F9568, (m, a) => {
    let S = SC(m);
    const t = m.lh(S + 28);
    if (t === 0 || t >= 51) {
      const v = m.call(E.rand) % 10;
      m.sh(SC(m) + 26, v);
      const w = m.call(E.rand) % 60 + 10;
      m.sh(SC(m) + 28, w);
      const r = rc(m, 0x800F9248, a, 2);
      if (r === 1) m.sb(SC(m), 1);
      else if (r === 2) m.sb(SC(m), 0);
      else if (r === 0 || r === 3) { const b = m.call(E.rand) & 1; m.sb(SC(m), b); }
    } else m.sh(S + 28, m.lhu(S + 28) - 1);
    if (m.lw(a + 0x320) & 0x40000) { m.sh(a + YAW, m.lhu(a + YAW) + (m.lbu(SC(m)) === 0 ? 256 : -256)); return; }
    S = SC(m);
    if (m.lh(S + 26) !== 0) {
      m.sh(a + YAW, m.lhu(a + YAW) + (m.lbu(S + 0) === 0 ? 64 : -64));
      S = SC(m); m.sh(S + 26, m.lhu(S + 26) - 1);
    } else rc(m, 0x800F8454, a, 1, 256);
  });

  // ---- clip 1 (800F976C): wander
  P(0x800F976C, (m, a) => {
    if (m.lw(ALERT()) === 2 && m.lw(SC(m) + 32) === 0) rc(m, 0x800F8870, a, 0, 0, 48);
    else if (m.lh(SC(m) + 20) === 0) {
      const sp = m.push(48);
      const r = probe(m, a, sp + 16, 20, 1);
      m.pop(48);
      if (r !== -1) {
        const S = SC(m); m.sh(S + 14, 0);
        if (m.lbu(S) < 3) m.sh(S + 20, 10);
        else {
          m.sh(SC(m) + 20, (m.call(E.rand) & 31) + 51);
          m.sb(SC(m), m.call(E.rand) & 1);
        }
      } else if (m.lh(SC(m) + 20) === 0) { m.sb(SC(m), 3); rc(m, 0x800F8FD4, a, 1, 16); }
      else wTurn(m, a);
    } else wTurn(m, a);
    m.call(E.rotv, a + 0x1C4, a + 0x87C, -21);
    steps(m, a, 8, 42);
    if (seen(m, a)) {
      if (m.lw(PST) !== 3) { m.sb(SC(m), 0); req(m, a, 2, 16); return; }
    } else if (m.lw(PST) !== 3) return;
    if (dist(m, a) < 1000) { m.sb(SC(m), 0); req(m, a, 12, 16); }
  });
  const wTurn = (m, a) => {
    m.sh(a + YAW, m.lhu(a + YAW) + (m.lbu(SC(m)) === 0 ? 20 : -20));
    m.sh(a + YAW, m.lhu(a + YAW) & 4095);
    const S = SC(m); m.sh(S + 20, m.lhu(S + 20) - 1);
  };

  // ---- clip 2 (800F9ABC): chase
  P(0x800F9ABC, (m, a) => {
    if (m.lw(PST) === 3) { req(m, a, 1, 16); return; }
    if (m.lh(a + PH) === 0) {
      const v = m.call(E.rand) % 3 + 5;
      m.sh(SC(m) + 30, v * 1000);
      m.sh(a + PH, m.lhu(a + PH) + 1);
    }
    dodge(m, a, 10);
    if (dist(m, a) < 4001) m.sb(SC(m) + 10, 1);
    let S = SC(m);
    const cd = m.lbu(S + 7);
    if (cd !== 0) m.sb(S + 7, cd - 1);
    else {
      const s0 = m.lbu(S + 1);
      if (s0 === 0) {
        if (rc(m, 0x800F812C, a + 0x198, PX) !== -1) {
          const sp = m.push(64);
          S = SC(m);
          for (let i = 0; i < 16; i += 4) m.sw(sp + 16 + i, m.lw(S + 48 + i));
          for (let i = 0; i < 16; i += 4) m.sw(sp + 32 + i, m.lw(a + 0x198 + i));
          const moved = m.call(E.d2, sp + 16, sp + 32);
          m.pop(64);
          if (moved < 81) m.sh(a + YAW, m.lhu(a + YAW) + 128);
          else rc(m, 0x800F8454, a, 1, 288);
        } else if (m.lbu(SC(m) + 10) !== 0) {
          rc(m, 0x800F9568, a);
          if (dist(m, a) >= 6000) m.sb(SC(m) + 10, 0);
        } else if (!(m.lw(a + 0x320) & 0x40)) rc(m, 0x800F8870, a, 0, 10, 256);
        else {
          S = SC(m);
          const t = m.lh(S + 26);
          if (t !== 0) {
            m.sh(S + 26, m.lhu(S + 26) - 1);
            if (rc(m, 0x800F8870, a, 0, 0, 64) === 0) m.sh(SC(m) + 26, 0);
          } else if (dist(m, a) >= 6000) rc(m, 0x800F8FD4, a, 1, 64);
          else if (rc(m, 0x800F941C, a) !== 0) {
            req(m, a, 17, 16);
            m.call(E.snd, a, 4);
            m.sb(SC(m) + 1, 1);
            m.sh(SC(m) + 26, 30);
          } else rc(m, 0x800F8870, a, 0, 0, 64);
        }
      } else if (s0 === 1) {
        if (rc(m, 0x800F8454, a, 1, 288) !== -1) {
          const v = m.lbu(SC(m));
          if (v === 1) m.sh(a + YAW, m.lhu(a + YAW) - 16);
          else if (v === 2) m.sh(a + YAW, m.lhu(a + YAW) + 16);
        }
        S = SC(m);
        const t = (m.lhu(S + 26) - 1) & 0xFFFF;
        m.sh(S + 26, t);
        if (t === 0) { m.sb(S + 1, 0); m.sb(SC(m), 0); }
      }
    }
    m.call(E.rotv, a + 0x1C4, a + 0x87C, RUN(m));
    steps(m, a, 16, 5);
  });

  // ---- clip 4 (800F9F58): idle variant: heard -> clip 6 (S+2 = 0), seen -> clip 6 (S+2 = 1); both tested
  P(0x800F9F58, (m, a) => {
    if (heard(m, a)) { m.sb(SC(m) + 2, 0); req(m, a, 6, 16); }
    if (seen(m, a)) { m.sb(SC(m) + 2, 1); req(m, a, 6, 16); }
  });

  // ---- clip 12 (800FA070): feed: sound 6 at frame 60; player alive with hp: heard -> 1, seen -> 2 (both tested)
  // (the table entry is 8 bytes before the body: it loads S into v0 and falls into 800FA078)
  P(0x800FA070, (m, a) => {
    if (m.lh(SC(m) + 16) === 60) m.call(E.snd, a, 6);
    if (m.lw(PST) === 3 || m.lh(0x800A8974) <= 0) return;
    if (heard(m, a)) req(m, a, 1, 16);
    if (seen(m, a)) req(m, a, 2, 16);
  });

  // ---- clip 15 (800FA1BC): knockdown / death: pushed 80 along the player's facing; at the end alive -> clip 5,
  // dead -> every part's +13 cleared, flags |= 0x4007
  P(0x800FA1BC, (m, a) => {
    if (m.lh(SC(m) + 16) === 16) m.call(E.snd, a, 3);
    if (m.lh(a + 0x31E) > 0) rc(m, 0x800F8870, a, 1, 0, 48);
    m.call(E.rotv2, 0x800A89F4, a + 0x87C, -80);
    const f = m.lw(a + 0x320);
    if (!(f & 8)) return;
    if (m.lh(a + 0x31E) > 0) { m.sw(a + 0x320, f & 0xFFFF7FFF); req(m, a, 5, 128); return; }
    const n = m.lw(a + 0x1D0);
    for (let i = 0; i < n; i++) m.sb(m.lw(a + 0x1D4 + i * 4) + 13, 0);
    m.sw(a + 0x320, m.lw(a + 0x320) | 0x4007);
  });

  // ---- clip 17 (800FA2D4): pounce
  P(0x800FA2D4, (m, a) => {
    if (m.lbu(SC(m) + 8) !== 0) return;
    m.call(E.rotv, a + 0x1C4, a + 0x87C, RUN(m));
    steps(m, a, 2, 23);
    const k = m.lw(a + 0x8BC), y0 = m.lw(k + 0xB0);
    if (y0 < 0) {
      const v = m.lbu(SC(m) + 9);
      if (v === 1) m.sw(a + 0x320, m.lw(a + 0x320) | 0x8000);
      else if (v === 2) {                            // the stage 13 drop-in: fall 100 a frame to the floor
        m.sw(k + 0xB0, (y0 + 100) | 0);
        const k2 = m.lw(a + 0x8BC);
        m.sw(a + Y, (m.lw(a + Y) + 100) | 0);
        if (m.lw(k2 + 0xB0) >= 0) { m.sw(a + Y, 0); m.sw(k2 + 0xB0, 0); m.sb(SC(m) + 9, 0); }
      }
    }
    dodge(m, a, 20);
    let S = SC(m);
    const cd = m.lbu(S + 7);
    if (cd !== 0) m.sb(S + 7, cd - 1);
    S = SC(m);
    const f = m.lh(S + 16);
    if (f < 19) return;
    let side = false;
    if (dist(m, a) < 1500 && (m.lw(a + 0x320) & 0x40) && m.lw(PST) !== 3 && m.lbu(S + 12) === 0) {
      if (f < 27) { m.sb(S + 1, 1); req(m, a, 18, 16); } else side = true;
    } else if (m.lh(SC(m) + 16) >= 27) side = true;
    if (side) {
      m.sb(SC(m) + 12, 0);
      const r = rc(m, 0x800F9248, a, 1);
      if (r === 2) m.sh(a + YAW, m.lhu(a + YAW) + 128);
      else if (r === 0 || r === 1 || r === 3) m.sh(a + YAW, m.lhu(a + YAW) - 128);
    }
    const g = m.lw(a + 0x320);
    if (!(g & 8)) return;
    m.sw(a + 0x320, g & 0xFFFF7FFF);
    req(m, a, m.lw(PST) === 3 ? 1 : 2, 16);
  });

  // ---- clip 18 (800FA65C): bite: step 0 damage type 6; then turn 0x75 a frame; at the end pick the strafe side, clip 2
  P(0x800FA65C, (m, a) => {
    const ph = m.lh(a + PH);
    if (ph === 0) {
      m.sh(a + PH, m.lhu(a + PH) + 1);
      if (m.lw(PST) === 1 && m.lw(0x800B87C8) === 0 && m.lw(0x800A3040) === 0) {
        m.call(E.snd, a, 9); m.call(E.atk, a, 6, 0); m.call(E.atk2, a);
      }
      return;
    }
    if (ph !== 1) return;
    if (m.lw(PST) === 3) { req(m, a, 19, 16); return; }
    turnBy(m, a, 117);
    if (!ended(m, a)) return;
    const r = rc(m, 0x800F9248, a, 2);
    if (r === 1) m.sb(SC(m), 2);
    else if (r === 2) m.sb(SC(m), 1);
    else if (r === 0 || r === 3) {                   // by which side of the player's facing line (led 0x800B4058)
      const sp = m.push(48), B = sp + 16;
      m.call(E.rotv, 0x800A89F4, B, m.lw(0x800B4058));
      m.sw(B, (m.lw(B) + m.lw(PX)) | 0); m.sw(B + 8, (m.lw(B + 8) + m.lw(PZ)) | 0);
      const s = m.call(E.side, PX, B, m.lw(a + 0x198), m.lw(a + 0x1A0));
      m.pop(48);
      m.sb(SC(m), s >= 0 ? 2 : 1);
    }
    m.call(E.snd3, a, 12, 1);
    m.sh(a + 0x866, m.lhu(A(0x800FC188)));
    req(m, a, 2, 16);
  });

  // ---- clip 19 (800FA88C): grab: wait for the clip gate, then the clip end, then clip 20
  // ---- clip 20 (800FA99C): kill bite: the same, sound (14, 8) at frame 29, then clip 12
  const grab = (m, a, next, fx) => {
    const ph = m.lh(a + PH);
    if (ph === 0) { const c = m.lw(a + 0x1D8); if (m.lhu(c + 20) < m.lhu(c + 22)) m.sh(a + PH, m.lhu(a + PH) + 1); }
    else if (ph === 1) { if (fx) fx(); if (lastKey(m, a)) m.sh(a + PH, m.lhu(a + PH) + 1); }
    else if (ph === 2) req(m, a, next, 16);
  };
  P(0x800FA88C, (m, a) => grab(m, a, 20));
  P(0x800FA99C, (m, a) => grab(m, a, 12, () => { if (m.lh(SC(m) + 16) === 29) m.call(E.snd3, a, 14, 8); }));

  // ---- 800FAAE8: hit. Every third hit inside the window on the ground is dodged (damage discarded) when a side is open
  P(0x800FAAE8, (m, a) => {
    m.sw(a + 0x320, m.lw(a + 0x320) & ~0x10);
    let S = SC(m);
    if (m.lbu(S + 7) === 0) {
      if (m.lh(a + 0x31E) <= 0) return;
      m.sh(S + 22, 0); m.sb(S + 6, 0);
      const c = m.lh(a + 0x85E);
      if (!((c >= 13 && c <= 15) || c === 17 || c === 18)) {
        S = SC(m);
        if (m.lh(S + 24) !== 0 && m.lw(m.lw(a + 0x8BC) + 0xB0) === 0) {
          const n = (m.lw(S + 36) + 1) | 0;
          m.sw(S + 36, n);
          if (n === 3) {
            m.sw(S + 36, 0);
            const r = rc(m, 0x800F9248, a, 1);
            let d = -1;
            if (r === 1 || r === 2) d = r;
            else if (r === 0) d = (m.call(E.rand) & 1) ? 2 : 1;
            if (d > 0) { m.sb(SC(m) + 6, d); m.sh(a + 0x324, -1); return; }
            m.sb(SC(m) + 6, 0);
          }
        } else m.sw(SC(m) + 36, 0);
      }
    }
    S = SC(m);
    m.sh(S + 24, m.lhu(A(0x800FC18C)));
    for (let i = 0; i <= m.lh(a + 0x324); i++) {
      m.sh(a + 0x31E, m.lhu(a + 0x31E) - m.lhu(a + 0x330 + 2 * i));
      m.sh(S + 22, m.lhu(S + 22) + m.lhu(a + 0x330 + 2 * i));
    }
    if (m.lh(a + 0x31E) <= 0) {
      m.call(E.die, a, m.lh(a + 0x850));
      m.call(E.snd, a, 0);
      req(m, a, 15, 16);
    } else if (m.lbu(SC(m) + 7) === 0) {
      const c = s16(m.lhu(a + 0x85E) - 13);
      if (c === 2) { /* clip 15: no reaction */ }
      else if (c === 0 || c === 1 || c === 4 || c === 5) { m.call(E.snd, a, 2); req(m, a, 15, 16); }
      else {
        m.call(E.snd, a, 2);
        if (m.call(E.rand) % 100 < 8) req(m, a, 15, 16);
        else if (m.call(E.rand) % 100 < 20) req(m, a, 8, 16);
      }
    }
    m.sh(a + 0x324, -1);
  });

  // ---- 800FAEBC: first-tick room hook. 13/0: event 199 clear -> hidden (+0x29 = 0); flag 51 clear -> drop-in
  // (S+8 = 22, S+9 = 2, S+12 = 1, scale 0, raised 1000); both set -> z = -6336. 7/3 and 13/6 -> second wall list
  P(0x800FAEBC, (m, a) => {
    const st = m.lw(0x800A8A5C);
    if (st === 13 && m.lw(0x800B4218) === 0) {
      if (m.call(E.flagGet, 0x800636F0, 199) === 0) { m.sb(a + 41, 0); return; }
      if (m.call(E.flagGet, 0x80063750, 51) !== 0) { m.sw(a + 0x1A0, -6336); return; }
      m.sb(SC(m) + 8, 22); m.sb(SC(m) + 9, 2); m.sb(SC(m) + 12, 1);
      const k = m.lw(a + 0x8BC);
      m.sw(a + 0x170, 0); m.sw(a + 0x174, 0); m.sw(a + 0x178, 0);
      m.sw(k + 0xB0, (m.lw(k + 0xB0) - 1000) | 0);
      m.sw(a + Y, (m.lw(a + Y) - 1000) | 0);
      return;
    }
    const s2 = m.lw(0x800A8A5C);
    if ((s2 === 7 && m.lw(0x800B4218) === 3) || (s2 === 13 && m.lw(0x800B4218) === 6)) m.sb(SC(m) + 11, 1);
  });

  // ---- 800FAFF0: 11/8 only: sync with the 12-byte table at 0x800B41B8 indexed by +0x354 (purpose unknown)
  P(0x800FAFF0, (m, a) => {
    const T = 0x800B41B8, e = () => (T + m.lw(a + 0x354) * 12) | 0;
    if (m.lw(a + 0x354) >= 0) {
      if (m.lh(e()) === 1) m.sw(a + Y, m.lh(e() + 4));
      m.sh(e() + 2, m.lhu(a + 0x198));
      m.sh(e() + 6, m.lhu(a + 0x1A0));
      m.sh(e() + 8, m.lhu(a + YAW));
    }
    m.sh(e(), 0);                                    // also with +0x354 = -1: before the table
    m.sw(a + 0x354, m.lw(a + 0x198) < -5215 && m.lw(a + 0x1A0) >= 7700 ? m.lw(a + 0x358) : -1);
  });

  // ---- 800FB0F0(slot, actor): spawn init
  P(0x800FB0F0, (m, p, a) => {
    const i = m.lbu(a + 0x314);
    m.sw((Math.imul(m.lw(p), 4) + 0x800B87F0) | 0, A(0x800FC098));
    m.sw(a + 0x840, A(0x800FBFA4)); m.sw(a + 0x844, A(0x800FBE74));
    m.sh(a + 0x866, m.call(E.stat, a, 0));
    m.sw(a + 0x894, A(0x800FBB80));
    const S = (A(0x800FC1FC) + (i << 6)) | 0;
    m.sw(a + 0x364, 0); m.sb(S + 3, 0); m.sh(S + 14, 0);
    m.sb(S + 4, m.call(E.rand) & 1);
    m.sb(S + 8, 0); m.sb(S + 9, 0); m.sw(S + 32, 0); m.sb(S + 12, 0); m.sb(S + 11, 0);
    const v = m.call(E.spawnIdx, a);
    if (v >= 0) { m.sw(a + 0x354, v); m.sw(a + 0x358, v); } else m.sw(a + 0x354, -1);
    if (m.lbu(a + 0x314) >= 3) m.sb(a + 43, m.lbu(a + 43) | 2);
    m.sw(ALERT(), 0);
  });

  // ---- 800FB1FC: the per-frame tick
  P(0x800FB1FC, (m, a) => {
    m.sw(A(0x800FC3BC), (A(0x800FC1FC) + (m.lbu(a + 0x314) << 6)) | 0);
    if (m.lbu(SC(m) + 3) === 0) {
      rc(m, 0x800FAEBC, a);
      const S = SC(m); m.sb(S + 3, m.lbu(S + 3) + 1);
      if (m.lh(a + 0x85E) === 3) m.sw(ALERT(), 1);
      const c = m.lh(a + 0x85E);
      m.sb(a, 1); m.sh(a + 0x85C, 1); m.sw(a + 0x8B0, 2);
      m.sh(a + 0x318, c); m.sh(a + 0x31A, c);
      m.sw(a + 0x320, m.lw(a + 0x320) & 0xFFFF7FF3); m.sh(a + 0x860, c);
    }
    let c = m.lw(a + 0x1D8);
    if (m.lhu(c + 22) < m.lhu(c + 20)) m.sh(SC(m) + 16, 0);
    else {
      const S = SC(m), f = m.lhu(S + 16);
      m.sh(S + 18, f);
      if (s16(f) !== m.lhu(m.lw(a + 0x1D8) + 20)) m.sh(S + 16, m.lhu(S + 16) + 1);
    }
    let S = SC(m);
    if (m.lbu(S + 8) !== 0) m.sb(S + 8, m.lbu(S + 8) - 1);
    else if (m.lw(a + 0x170) === 0) { m.sw(a + 0x170, 4096); m.sw(a + 0x174, 4096); m.sw(a + 0x178, 4096); }
    jt(m, m.lw(A(0x800FC1E8) + m.lh(a + 0x316) * 4), a);
    if (m.lh(a + 0x316) !== 1) { S = SC(m); if (m.lbu(S) >= 3) m.sb(S, 0); }
    if (m.lw(a + 0x320) & 0x10) {
      rc(m, 0x800FAAE8, a);
      m.call(E.hitEnd, a);
      if (m.lbu(SC(m) + 6) !== 0) req(m, a, 2, 16);
    } else if (m.lw(ALERT()) === 2 && m.lh(a + 0x31E) > 0 && m.lh(a + 0x85E) !== 3 && m.lw(SC(m) + 32) === 0) {
      const sp = m.push(72);
      if (cone(m, a, 30, sp + 48, sp + 32, sp + 16, atPlayer)) { req(m, a, 3, 64); m.sw(SC(m) + 32, 1); }
      m.pop(72);
    }
    S = SC(m);
    if (m.lh(S + 24) !== 0) m.sh(S + 24, m.lhu(S + 24) - 1);
    if (m.lw(0x800A8A5C) === 11 && m.lw(0x800B4218) === 8) rc(m, 0x800FAFF0, a);
    S = SC(m);
    for (let i = 0; i < 16; i += 4) m.sw(S + 48 + i, m.lw(a + 0x198 + i));
  });

  // ---- clip 0 (800FB618): idle: heard -> clip 1, else seen -> clip 2
  P(0x800FB618, (m, a) => {
    if (heard(m, a)) { req(m, a, 1, 16); return; }
    if (seen(m, a)) req(m, a, 2, 16);
  });

  // ---- clip 3 (800FB6FC): roar: sound 11 at frame 4; at frame 20 alert 1 -> 2; at the end clip 2, run gait
  P(0x800FB6FC, (m, a) => {
    const ph = m.lh(a + PH);
    if (ph === 0) {
      if (m.lh(SC(m) + 16) !== 4) return;
      m.call(E.snd, a, 11); m.sh(a + PH, m.lhu(a + PH) + 1); return;
    }
    if (ph !== 1) return;
    if (m.lw(ALERT()) === 1 && m.lh(SC(m) + 16) === 20) m.sw(ALERT(), 2);
    if (!ended(m, a)) return;
    m.sh(a + 0x866, m.lhu(A(0x800FC188)));
    m.sb(SC(m) + 1, 0);
    req(m, a, 2, 16);
  });

  // ---- clip 5 (800FB800): get up: head-track; at the end roar again (clip 3)
  P(0x800FB800, (m, a) => { rc(m, 0x800F8870, a, 1, 0, 48); if (ended(m, a)) req(m, a, 3, 16); });

  // ---- clip 6 (800FB878): alert turn: at the end clip 1 (heard) or 2 (seen)
  P(0x800FB878, (m, a) => { if (ended(m, a)) req(m, a, m.lbu(SC(m) + 2) === 0 ? 1 : 2, 16); });

  // ---- clip 8 (800FB904): flinch: from frame 4, 5% or 100 damage in the window -> clip 15, else clip 2
  P(0x800FB904, (m, a) => {
    if (m.lh(SC(m) + 16) < 4) return;
    if (m.call(E.rand) % 100 < 5) { req(m, a, 15, 16); return; }
    req(m, a, m.lh(SC(m) + 22) < 100 ? 2 : 15, 16);
  });

  // ---- clips 10, 11 (800FB9F8, 800FBAAC): turn to face: steer, run; yaw off the player's by 0x401..0xBFF -> clip 2
  const face = (m, a) => {
    rc(m, 0x800F8870, a, 1, 0, 48);
    let d = (m.lh(0x800A89F6) - m.lh(a + YAW)) | 0; if (d < 0) d = -d;
    if (((d - 1025) & 0xFFFF) < 2047) req(m, a, 2, 16);
    m.call(E.rotv, a + 0x1C4, a + 0x87C, RUN(m));
  };
  P(0x800FB9F8, face); P(0x800FBAAC, face);

  // ---- empty clip bodies 7, 9, 13, 14, 16, 21 and modes 0, 4
  for (const h of [0x800FB8FC, 0x800FB9F0, 0x800FBB60, 0x800FBB68, 0x800FBB70, 0x800FBB78, 0x800FBBC4, 0x800FBC80]) P(h, () => {});

  // ---- 800FBB80(coord, n): the +0x894 hook: parts 101..120 turn by the CURRENT actor's (0x800AB828) head-track
  P(0x800FBB80, (m, c, n) => {
    if (Math.floor(((n - 1) >>> 0) / 20) === 5) m.sh(c + 70, m.lhu(c + 70) + m.lhu(m.lw(0x800AB828) + 0x364));
    return 0;
  });

  // ---- modes 1..3: run the clip body (+0x318)
  for (const h of [0x800FBBCC, 0x800FBC08, 0x800FBC44]) P(h, (m, a) => { jt(m, m.lw(A(0x800FC190) + m.lh(a + 0x318) * 4), a); });

  const api = { PORT, setBank(off) { OFF = off; }, bank: () => OFF };
  if (typeof module !== 'undefined') module.exports = api; else self.PORT0B = api;
})();
