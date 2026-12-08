// Record 0x0C (the flyer: 9/2, four actors), ported from the game's MIPS function by function
// (the zombie.js / port12.js / port0f.js / port0b.js method).
//
// Works on PSX-shaped memory through zombie.js's zMem. Checked by shadow testing (tools/vm/rshadow.js, PORT=port0c.js).
// Record-local addresses are bank-0 addresses through A().
// Source: the disassembly of the loaded record (scratchpad r0cdis.py); every width and sign read off it.
// The per-actor scratch slot S (0x2C bytes at 0x800FC44C + 0x2C * slot, current one in 0x800FC580):
//   +0 b avoid side (0 none, 1 left, 2 right), +1 b clip-end bit, +2 b dive style, +3 b perched, +4 b flight mode
//   (0 wander, 1 hunt, 2 -> hunt, 3 circle), +5 b dead, +6 b idle hold, +7 b idle choice, +8 b counted, +9 b wake
//   (0 asleep, 1 requested, 2 woken), +10 h timer, +12 h timer / dive rate / attack distance, +14 h idle count,
//   +16 h clip frame, +18 h previous, +20 h frames left, +22 h seed (init: 8003A03C, then +1 a tick),
//   +24 h flight timer, +28..+43 previous position
// Record-wide: 0x800FC588 live count, 0x800FC584 woken count, 0x800FC58C placed (9/2 room hook).
(function () {
  let OFF = 0;
  const A = x => (x + OFF) >>> 0;
  const s16 = x => (x << 16) >> 16;
  const PORT = {};
  const P = (a, f) => { PORT[a.toString(16)] = f; return f; };
  const rc = (m, a, ...x) => { const f = PORT[a.toString(16)]; return f ? f(m, ...x) : m.call(A(a), ...x); };
  const jt = (m, fn, ...x) => { const f = PORT[((fn >>> 0) - OFF >>> 0).toString(16)]; return f ? f(m, ...x) : m.call(fn >>> 0, ...x); };
  const E = { rotv: 0x8006FE90, side: 0x8007C740, segdist: 0x8007C53C, d2: 0x8007C4D0, rand: 0x80011558, seed: 0x8003A03C,
    snd: 0x80081010, snd3: 0x80081B74, fx: 0x8009980C, atk: 0x8008566C, atk2: 0x80084D44, die: 0x8008063C,
    hitEnd: 0x800809D8, hitFx: 0x80081E94, stat: 0x800832D0, flagGet: 0x8008FDF0, flagSet: 0x8008FD9C, bgm: 0x80080EEC };
  const PH = 0x31C, PX = 0x800A89C8, PZ = 0x800A89D0, Y = 0x19C, YAW = 0x1C6, ROLL = 0x1C8, PST = 0x800B7F6C;
  const SC = m => m.lw(A(0x800FC580));
  const LIVE = () => A(0x800FC588), WOKEN = () => A(0x800FC584), PLACED = () => A(0x800FC58C);
  const dist = (m, a) => m.lw(a + 0x868) >>> 0;
  const req = (m, a, n, t) => {                      // request sub-state n (no +0 write: this record's idiom)
    m.sh(a + 0x31A, n); m.sh(a + 0x860, n); m.sh(a + 0x85C, 1); m.sw(a + 0x8B0, t);
    m.sw(a + 0x320, m.lw(a + 0x320) & 0xFFFF7FF3);
  };
  const playerOk = m => m.lw(PST) === 1 && m.lw(0x800B87C8) === 0 && m.lw(0x800A3040) === 0;
  // the clip frame counter (S+16/18/20) off the animation record at a+o (0x1D8, or 0x1E4 for the takeoff)
  const frames = (m, a, o) => {
    let c = m.lw(a + o);
    if (m.lhu(c + 22) < m.lhu(c + 20)) m.sh(SC(m) + 16, 0);
    else {
      const S = SC(m), f = m.lh(S + 16);
      m.sh(S + 18, f);
      if (f !== m.lhu(m.lw(a + o) + 20)) m.sh(S + 16, f + 1);
    }
    c = m.lw(a + o);
    m.sh(SC(m) + 20, m.lh(c + 22) - 1 - m.lh(c + m.lbu(c + 12) * 4 + 20));
  };
  // the clip's last keyframe word (k = 1) or the one before it (k = 2)
  const lastWord = (m, a, o, k) => {
    const c = m.lw(a + o), t = (m.lw(m.lw(a + 0x88C) + 8) + 4) | 0;
    if (m.lb(c + 13) < 0) return m.lw((t + m.lhu(c + 20) * 4 - 4 * k) | 0);
    return m.lw((m.lhu(c + 22) * 4 + t + 4 * k) | 0);
  };
  const endBit = (m, a, o) => m.sb(SC(m) + 1, lastWord(m, a, o, 1) >>> 31);
  // the flight timer S+24: re-rolled when >= 500, counted down, the chooser at 0
  const flightTimer = (m, a) => {
    if (m.lhu(SC(m) + 24) >= 500) m.sh(SC(m) + 24, m.call(E.rand) % 300);
    const t = s16(m.lhu(SC(m) + 24) - 1);
    m.sh(SC(m) + 24, t);
    if (t === 0) rc(m, 0x800F9650, a);
  };
  // the side of the player relative to the actor's facing: rotv(facing, -100) + actor, side(actor, that, player)
  const playerSide = (m, a) => {
    const sp = m.push(40), B = sp + 16;
    m.call(E.rotv, a + 0x1C4, B, -100);
    m.sw(B, (m.lw(B) + m.lw(a + 0x198)) | 0); m.sw(B + 8, (m.lw(B + 8) + m.lw(a + 0x1A0)) | 0);
    const r = m.call(E.side, a + 0x198, B, m.lw(PX), m.lw(PZ));
    m.pop(40); return r;
  };
  // wall ahead at 200: none -> side 0, roll 0; else turn 0x30 toward the player's side, roll +-0x38
  const wallTurn = (m, a) => {
    if (rc(m, 0x800F8380, a, 200) === -1) { m.sb(SC(m), 0); m.sh(a + ROLL, 0); return; }
    if (playerSide(m, a) < 0) { m.sh(a + ROLL, -56); m.sh(a + YAW, m.lhu(a + YAW) - 48); }
    else { m.sh(a + ROLL, 56); m.sh(a + YAW, m.lhu(a + YAW) + 48); }
    m.sh(a + YAW, m.lhu(a + YAW) & 4095);
  };
  const sg = c => c > 0 ? 1 : -1;                    // c / |c| on the R3000: 0 / 0 gives -1

  // ---- 800F809C: hit. Damage off; dead -> drop; clips 0..8, 10, 12 -> sound 1, effect, sub 9; dead -> flags 2, S+5
  P(0x800F809C, (m, a) => {
    for (let i = 0; i <= m.lh(a + 0x324); i++) m.sh(a + 0x31E, m.lhu(a + 0x31E) - m.lhu(a + 0x330 + 2 * i));
    if (m.lh(a + 0x31E) < 1) m.call(E.die, a, m.lh(a + 0x850));
    const c = m.lh(a + 0x85E);
    if ((c >= 0 && c <= 8) || c === 10 || c === 12) {
      m.call(E.snd, a, 1);
      m.call(E.fx, a + 0x180, 0, 0, 0, 11);
      req(m, a, 9, 16);
    }
    if (m.lh(a + 0x31E) < 1) { m.sw(a + 0x320, m.lw(a + 0x320) | 2); m.sb(SC(m) + 5, 1); }
  });

  // ---- 800F81D0: a list-1 wall between the actor and the player
  P(0x800F81D0, (m, a) => {
    const n = m.lbu(0x800B63D8);
    let w = m.lw(0x800B63DC);
    const sp = m.push(80), W1 = sp + 16, W2 = sp + 32;
    let hit = false;
    for (let i = 0; i < n; i++, w = (w + 16) | 0) {
      m.sw(W1, m.lw(w)); m.sw(W1 + 8, m.lw(w + 4)); m.sw(W2, m.lw(w + 8)); m.sw(W2 + 8, m.lw(w + 12));
      const c1 = m.call(E.side, W1, W2, m.lw(a + 0x198), m.lw(a + 0x1A0));
      const c2 = m.call(E.side, W1, W2, m.lw(PX), m.lw(PZ));
      const c3 = m.call(E.side, a + 0x198, PX, m.lw(W1), m.lw(W1 + 8));
      const c4 = m.call(E.side, a + 0x198, PX, m.lw(W2), m.lw(W2 + 8));
      if (sg(c1) * sg(c2) < 0 && sg(c3) * sg(c4) < 0) { hit = true; break; }
    }
    m.pop(80); return hit ? 1 : 0;
  });

  // ---- 800F8380(a, d): index of the list-1 wall crossed by a step of d x 20 along the facing, else -1
  P(0x800F8380, (m, a, d) => {
    const sp = m.push(96), B = sp + 16, W1 = sp + 32, W2 = sp + 48;
    m.call(E.rotv, a + 0x1C4, B, -d);
    m.sw(B, (Math.imul(m.lw(B), 20) + m.lw(a + 0x198)) | 0);
    m.sw(B + 4, (Math.imul(m.lw(B + 4), 20) + m.lw(a + 0x19C)) | 0);
    m.sw(B + 8, (Math.imul(m.lw(B + 8), 20) + m.lw(a + 0x1A0)) | 0);
    const n = m.lbu(0x800B63D8);
    let w = m.lw(0x800B63DC), r = -1;
    for (let i = 0; i < n; i++, w = (w + 16) | 0) {
      m.sw(W1, m.lw(w)); m.sw(W1 + 8, m.lw(w + 4)); m.sw(W2, m.lw(w + 8)); m.sw(W2 + 8, m.lw(w + 12));
      const c1 = m.call(E.side, W1, W2, m.lw(a + 0x198), m.lw(a + 0x1A0));
      const c2 = m.call(E.side, W1, W2, m.lw(B), m.lw(B + 8));
      const c3 = m.call(E.side, a + 0x198, B, m.lw(W1), m.lw(W1 + 8));
      const c4 = m.call(E.side, a + 0x198, B, m.lw(W2), m.lw(W2 + 8));
      if (sg(c1) * sg(c2) < 0 && sg(c3) * sg(c4) < 0) { r = i; break; }
    }
    m.pop(96); return r;
  });

  // ---- 800F8594(a, d, turn): wall avoid. Side picked once (S+0) by probing +-0x400 at d/2; turn 0 -> seeded 40..139
  P(0x800F8594, (m, a, d, t) => {
    t = s16(t);
    if (t === 0) { const r = m.call(E.seed); t = s16(Math.imul(r, m.lhu(SC(m) + 22)) % 100 + 40); }
    const w = rc(m, 0x800F8380, a, d);
    if (w === -1) { m.sb(SC(m), 0); m.sh(a + ROLL, 0); return; }
    if (m.lbu(SC(m)) === 0) {
      const y0 = m.lh(a + YAW);
      m.sh(a + YAW, (y0 + 1024) & 4095);
      const l = rc(m, 0x800F8380, a, d >> 1);
      m.sh(a + YAW, (m.lh(a + YAW) + 2048) & 4095);
      const r = rc(m, 0x800F8380, a, d >> 1);
      const S = SC(m);
      if (w === l) m.sb(S, 1);
      else if (w === r) m.sb(S, 2);
      else if (l === -1) m.sb(S, r !== -1 ? 2 : (m.lbu(S + 22) & 1) + 1);
      else if (r === -1) m.sb(S, 1);
      else {
        const sp = m.push(56), W1 = sp + 16, W2 = sp + 32, q = (m.lw(0x800B63DC) + w * 16) | 0;
        m.sw(W1, m.lw(q)); m.sw(W1 + 8, m.lw(q + 4)); m.sw(W2, m.lw(q + 8)); m.sw(W2 + 8, m.lw(q + 12));
        const dd = m.call(E.segdist, W1, W2, a + 0x198);
        m.pop(56);
        m.sb(SC(m), dd < 1000 ? (m.lbu(SC(m) + 22) & 1) + 1 : 0);
      }
      m.sh(a + YAW, y0);
    }
    const s = m.lbu(SC(m));
    if (s === 1) { m.sh(a + ROLL, -56); m.sh(a + YAW, m.lh(a + YAW) - t); }
    else if (s === 2) { m.sh(a + ROLL, 56); m.sh(a + YAW, m.lh(a + YAW) + t); }
    m.sh(a + YAW, m.lhu(a + YAW) & 4095);
  });

  // ---- 800F87FC(a, mode): player inside the +-0x2C cone -> 0 (roll 0); else mode 1 returns the side (-1 / 1),
  // mode 0 turns 8 (0x30 when reachable, flag 0x40) and rolls +-0x38, returning the turn
  P(0x800F87FC, (m, a, mode) => {
    const sp = m.push(80), R = sp + 64, O1 = sp + 48, O2 = sp + 32, B = sp + 16;
    m.sh(R + 4, 0); m.sh(R, 0); m.sh(R + 2, m.lhu(a + YAW) + 44);
    m.call(E.rotv, R, O1, 100);
    m.sw(O1, (m.lw(O1) + m.lw(a + 0x198)) | 0);
    m.sh(R + 2, m.lhu(R + 2) - 88);
    m.sw(O1 + 8, (m.lw(O1 + 8) + m.lw(a + 0x1A0)) | 0);
    m.call(E.rotv, R, O2, 100);
    m.sw(O2, (m.lw(O2) + m.lw(a + 0x198)) | 0); m.sw(O2 + 8, (m.lw(O2 + 8) + m.lw(a + 0x1A0)) | 0);
    let inCone = false;
    if (m.call(E.side, a + 0x198, O1, m.lw(PX), m.lw(PZ)) > 0) inCone = m.call(E.side, a + 0x198, O2, m.lw(PX), m.lw(PZ)) < 0;
    let r = 0;
    if (inCone) m.sh(a + ROLL, 0);
    else {
      m.call(E.rotv, a + 0x1C4, B, -100);
      m.sw(B, (m.lw(B) + m.lw(a + 0x198)) | 0); m.sw(B + 8, (m.lw(B + 8) + m.lw(a + 0x1A0)) | 0);
      const fast = (m.lw(a + 0x320) & 0x40) !== 0;
      if (m.call(E.side, a + 0x198, B, m.lw(PX), m.lw(PZ)) < 0) {
        if (mode !== 0) { m.pop(80); return -1; }
        m.sh(a + ROLL, -56); r = fast ? -48 : -16;
      } else {
        if (mode !== 0) { m.pop(80); return 1; }
        m.sh(a + ROLL, 56); r = fast ? 48 : 16;
      }
      m.sh(a + YAW, (m.lhu(a + YAW) + (fast ? (r < 0 ? -48 : 48) : (r < 0 ? -8 : 8))) & 4095);
    }
    m.pop(80); return r;
  });

  // ---- 800F89DC: the idle choice (perched cleared). Player dead and S+14 < 2: hold sub 0; else rand % 10
  P(0x800F89DC, (m, a) => {
    m.sb(SC(m) + 3, 0);
    const hold = () => { m.sh(SC(m) + 10, 0); const r = m.call(E.rand); m.sb(SC(m) + 7, 1); m.sh(SC(m) + 12, Math.imul(r % 4 + 1, 15)); };
    if (m.lw(PST) === 3 && m.lh(SC(m) + 14) < 2) {
      hold(); req(m, a, 0, 64); m.sh(SC(m) + 14, m.lhu(SC(m) + 14) + 1); return;
    }
    const r = m.call(E.rand) % 10;
    if (r === 0 || r === 1) { m.sb(SC(m) + 7, 0); req(m, a, 1, 64); }
    else if (r >= 2 && r <= 4) { hold(); req(m, a, 0, 64); }
    else if (r === 5 || r === 6) { m.sb(SC(m) + 7, 2); req(m, a, 2, 64); }
    else if (r === 7 || r === 8) { m.sb(SC(m) + 7, 3); req(m, a, 0, 64); }
    else if (r === 9) { m.sb(SC(m) + 7, 4); req(m, a, 10, 64); m.sh(a + 0x862, 7); }
    else { m.sb(SC(m) + 7, 5); req(m, a, 8, 64); }   // r < 0: rand x the frame counter 0x800635A0 wrapped (forced, exact)
  });

  // ---- 800F8C7C: perch / wake
  P(0x800F8C7C, (m, a) => {
    let wake = 0;
    if (m.lb(SC(m) + 9) === 1) { m.sb(SC(m) + 9, 2); wake = 1; }
    else if (m.lw(a + 0x170) !== 0) {
      const d = dist(m, a);
      if (d < 3000) wake = 1;
      else if (d < 12000 && m.lw(0x800B4058) <= -116) wake = 1;
      else if (m.lbu(0x800635D0) !== 0 && m.lw(0x8006356C) >= 0) wake = (~m.lw(0x80063570)) >>> 31;
    }
    if (wake && m.lw(PST) !== 3) {
      if (m.lbu(SC(m) + 9) < 2) req(m, a, 7, 128);
      else {
        m.sw(a + 0x170, 4096); m.sw(a + 0x174, 4096); m.sw(a + 0x178, 4096);
        m.sb(SC(m) + 4, 0);
        m.sh(a + 0x31A, 7); m.sh(a + 0x860, 4); m.sh(a + 0x85C, 1); m.sw(a + 0x8B0, 0);
        m.sw(a + 0x320, m.lw(a + 0x320) & 0xFFFF7FF3);
      }
      m.sh(SC(m) + 10, 0); m.sb(SC(m) + 6, 0); m.sb(a, 1);
      return;
    }
    const ph = m.lh(a + PH);
    const ph3 = () => {
      const t = s16(m.lhu(SC(m) + 10) + 1); m.sh(SC(m) + 10, t);
      if (m.lh(SC(m) + 12) <= t) {
        m.sh(SC(m) + 10, 0); m.sh(a + PH, 0); m.sb(a, 1);
        const n = m.lw(a + 0x1D0);
        for (let i = 0; i < n; i++) { const p = m.lw(a + 0x1D4 + 4 * i); m.sh(p + 22, m.lhu(p + 20)); }
        rc(m, 0x800F89DC, a);
        return;
      }
      m.sb(a, 0);
    };
    const step2 = () => {                            // wait for the clip end, roll the hold, then phase 3 at once
      m.sb(SC(m) + 6, 0);
      if (lastWord(m, a, 0x1D8, 1) >= 0) return;
      const r = m.call(E.rand);
      m.sh(SC(m) + 12, Math.imul(r % 4 + 1, 15));
      m.sb(a, 0); m.sh(a + PH, m.lhu(a + PH) + 1);
      ph3();
    };
    const step1 = () => {                            // count 15 frames
      const t = s16(m.lhu(SC(m) + 10) + 1); m.sh(SC(m) + 10, t);
      if (t < 15) { m.sb(a, 0); return; }
      m.sb(a, 1); m.sh(a + PH, m.lhu(a + PH) + 1); m.sh(SC(m) + 10, 0);
      step2();
    };
    if (ph === 1) return step1();
    if (ph === 0) {
      const c = m.lw(a + 0x1E4);
      if (m.lhu(c + 22) <= m.lhu(c + 20)) { m.sb(SC(m) + 6, 1); return; }
      m.sh(SC(m) + 10, 0); m.sh(a + PH, m.lhu(a + PH) + 1);
      if (m.lb(SC(m) + 6) === 0) m.sh(SC(m) + 10, 15);
      return step1();
    }
    if (ph === 2) return step2();
    if (ph === 3) ph3();
  });

  // ---- sub 0 (800F9024): idle / perch: re-request its own clip when the model's is another; idle choice 1 after
  // frame 1 -> phase 3; frame 22: stage 9 with flag 0x3D clear -> 80080EEC(6, 3, 127, 127), else sound (7, 0)
  P(0x800F9024, (m, a) => {
    frames(m, a, 0x1D8);
    if (m.lh(a + 0x85E) !== m.lh(a + 0x318)) {
      m.sh(a + 0x85C, 1); m.sw(a + 0x8B0, 2);
      const c = m.lhu(a + 0x85E); m.sh(a + 0x31A, c); m.sh(a + 0x860, c);
      m.sw(a + 0x320, m.lw(a + 0x320) & 0xFFFF7FF3);
      return;
    }
    if (m.lb(SC(m) + 7) === 1 && m.lh(SC(m) + 16) > 1) { m.sh(a + PH, 3); m.sb(a, 0); }
    if (m.lh(SC(m) + 16) === 22) {
      if (m.lw(0x800A8A5C) === 9 && m.call(E.flagGet, 0x80063750, 0x3D) === 0) m.call(E.bgm, 6, 3, 127, 127);
      else m.call(E.snd3, a, 7, 0);
    }
    rc(m, 0x800F8C7C, a);
    endBit(m, a, 0x1D8);
  });

  // ---- subs 1, 2 (800F9228, 800F9358): perch only
  const perchOnly = (m, a) => { frames(m, a, 0x1D8); rc(m, 0x800F8C7C, a); endBit(m, a, 0x1D8); };
  P(0x800F9228, perchOnly); P(0x800F9358, perchOnly);

  // ---- sub 3 (800F9488): drop: frame 4 sound (11, 11); push 85 unless the player is dead; y += 40 to the floor -> sub 10
  P(0x800F9488, (m, a) => {
    frames(m, a, 0x1D8);
    if (m.lh(SC(m) + 16) === 4) m.call(E.snd3, a, 11, 11);
    if (m.lw(PST) !== 3) m.call(E.rotv, a + 0x1C4, a + 0x87C, -85);
    const k = m.lw(a + 0x8BC);
    m.sw(k + 0xB0, (m.lw(k + 0xB0) + 40) | 0);
    const y = (m.lw(a + Y) + 40) | 0;
    m.sw(a + Y, y);
    if (y >= 0) {
      if (y > 0) { m.sw(a + Y, 0); m.sw(m.lw(a + 0x8BC) + 0xB0, 0); }
      req(m, a, 10, 128);
    }
    endBit(m, a, 0x1D8);
  });

  // ---- 800F9650: flight chooser. r = (seed + rand) % 10 against thresholds by the live count
  P(0x800F9650, (m, a) => {
    const r = ((m.lhu(SC(m) + 22) + m.call(E.rand)) | 0) % 10;
    const n = m.lw(LIVE());
    let lo = 1, mid = 4, span = 300;
    if (n > 0 && n < 3) { lo = 0; mid = 0; span = 10; }
    else if (n > 0 && n < 5) { lo = 1; mid = 2; span = 50; }
    if (r < lo) req(m, a, 3, 128);
    else if (r < mid) { m.sb(SC(m) + 4, 0); m.sh(SC(m) + 24, m.call(E.rand) % span); }
    else { m.sb(SC(m) + 4, 1); m.sh(SC(m) + 24, m.call(E.rand) % 300 + 400); }
  });

  // ---- 800F97BC: hunt (flight mode 1)
  P(0x800F97BC, (m, a) => {
    flightTimer(m, a);
    if (rc(m, 0x800F81D0, a) !== 0) { rc(m, 0x800F8594, a, 20, 0); return; }
    wallTurn(m, a);
    const ph = m.lh(a + PH), S = SC(m);
    if (ph === 0) {
      const sd = m.lhu(S + 22);
      if ((sd & 1) === 0) { m.sb(S + 2, 0); m.sh(S + 12, Math.imul(sd % 6 + 8, 1000)); }
      else { m.sb(S + 2, 1); m.sh(S + 12, Math.imul(sd % 3 + 6, 1000)); }
      m.sh(a + PH, m.lhu(a + PH) + 1);
    } else if (ph === 1) {
      if (rc(m, 0x800F87FC, a, 0) === 0 && dist(m, a) < (m.lh(SC(m) + 12) >>> 0)) req(m, a, 6, 8);
      else if (dist(m, a) < 1000) { const r = m.call(E.rand); m.sb(SC(m) + 4, 0); m.sh(SC(m) + 24, r % 100); }
    }
  });

  // ---- 800F9AD0: circle (flight mode 3): turn 0x100 a frame for 0x800, then back to hunt on a wall at 200 or > 6000
  P(0x800F9AD0, (m, a) => {
    flightTimer(m, a);
    rc(m, 0x800F8594, a, 20, 0);
    let ph = m.lh(a + PH);
    if (ph === 0) { m.sh(SC(m) + 12, 0x800); m.sh(a + PH, m.lhu(a + PH) + 1); ph = 1; }
    if (ph === 1) {
      m.sh(a + YAW, m.lhu(a + YAW) + 256);
      const v = s16(m.lhu(SC(m) + 12) - 256); m.sh(SC(m) + 12, v);
      if (v > 0) return;
      m.sh(a + PH, m.lhu(a + PH) + 1);
    } else if (ph !== 2) return;
    if (rc(m, 0x800F8380, a, 200) !== 0 || dist(m, a) > 6000) { m.sh(a + PH, 0); m.sb(SC(m) + 4, 1); }
  });

  // ---- sub 4 (800F9C58): fly
  P(0x800F9C58, (m, a) => {
    frames(m, a, 0x1D8);
    if (m.lh(SC(m) + 16) === 3) m.call(E.snd3, a, 9, 2);
    if (m.lw(SC(m) + 28) === m.lw(a + 0x198) && m.lw(SC(m) + 36) === m.lw(a + 0x1A0)) m.sh(a + YAW, m.lhu(a + YAW) + 32);
    m.call(E.rotv, a + 0x1C4, a + 0x87C, (m.lw(a + 0x320) & 0x40) ? -170 : -240);
    const k = () => m.lw(a + 0x8BC);
    if (m.lw(a + Y) > -1950) { m.sw(k() + 0xB0, (m.lw(k() + 0xB0) - 42) | 0); m.sw(a + Y, (m.lw(a + Y) - 42) | 0); }
    if (m.lw(a + Y) < -2000) { m.sw(k() + 0xB0, (m.lw(k() + 0xB0) + 42) | 0); m.sw(a + Y, (m.lw(a + Y) + 42) | 0); }
    const f = m.lbu(SC(m) + 4);
    if (f === 1) rc(m, 0x800F97BC, a);
    else if (f === 0) { rc(m, 0x800F8594, a, 20, 0); flightTimer(m, a); }
    else if (f === 2) { flightTimer(m, a); rc(m, 0x800F8594, a, 20, 0); m.sh(a + PH, 0); m.sb(SC(m) + 4, 1); }
    else if (f === 3) rc(m, 0x800F9AD0, a);
    endBit(m, a, 0x1D8);
  });

  // ---- sub 5 (800FA028): strike: phase 0 sound 4, effect, damage type 6; phases 1-3 wait for the clip end; phase 4
  // at the end: player dead -> sub 3, else sub 4 wander with timer rand % 80
  P(0x800FA028, (m, a) => {
    frames(m, a, 0x1D8);
    const ph = m.lh(a + PH);
    if (ph === 0) {
      m.call(E.snd, a, 4); m.call(E.fx, a + 0x180, 0, 0, 0, 11);
      m.sh(a + PH, m.lhu(a + PH) + 1);
      if (playerOk(m)) { m.call(E.atk, a, 6, 0); m.call(E.atk2, a); }
    }
    if (ph >= 0 && ph <= 3) { if (lastWord(m, a, 0x1D8, 1) < 0) m.sh(a + PH, m.lhu(a + PH) + 1); }
    else if (ph === 4 && lastWord(m, a, 0x1D8, 1) < 0) {
      if (m.lw(PST) === 3) req(m, a, 3, 32);
      else { m.sb(SC(m) + 4, 0); m.sh(SC(m) + 24, m.call(E.rand) % 80); req(m, a, 4, 32); }
    }
    endBit(m, a, 0x1D8);
  });

  // ---- sub 6 (800FA3E4): dive. Phase 0 picks the long glide (10: descend at S+12 a frame, 11: pull up 80 a frame)
  // or the short drop (20: drop 40 a frame to -1400, 21: strike window); inside 800 at -1400..-1300 it hits itself
  P(0x800FA3E4, (m, a) => {
    frames(m, a, 0x1D8);
    wallTurn(m, a);
    m.call(E.rotv, a + 0x1C4, a + 0x87C, -170);
    const st = rc(m, 0x800F87FC, a, 0);
    let d = (m.lh(0x800A89F6) - m.lh(a + YAW)) | 0; if (d < 0) d = -d;
    const away = ((d - 1025) & 0xFFFF) > 2046;
    const k = () => m.lw(a + 0x8BC);
    const fast = () => (m.lw(a + 0x320) & 0x40) !== 0;
    if (m.lh(a + PH) > 9 && dist(m, a) > 3000 && away) {
      const r = m.call(E.rand); m.sb(SC(m) + 4, 3); m.sh(SC(m) + 24, r % 100); req(m, a, 4, 32); return;
    }
    const ph = m.lh(a + PH);
    const fin = () => endBit(m, a, 0x1D8);
    if (ph === 0) {
      if (m.lb(SC(m) + 2) === 0 && dist(m, a) >= 6000) {
        const dd = m.call(E.d2, a + 0x198, PX);
        m.sw(a + 0x868, dd);
        const q = Math.floor(((dd - 3000) >>> 0) / 170);   // divu by 0 (dd 3000..3169) gives 0xFFFFFFFF on the R3000
        m.sh(SC(m) + 12, (q ? Math.floor(1500 / q) : 0xFFFFFFFF) << 1);
        m.sh(a + PH, 10);
      } else m.sh(a + PH, 20);
      return fin();
    }
    if (ph === 20 || ph === 21) {
      if (ph === 20) {
        m.sw(k() + 0xB0, (m.lw(k() + 0xB0) + 40) | 0);
        const y = (m.lw(a + Y) + 40) | 0; m.sw(a + Y, y);
        if (y > -1400) m.sh(a + PH, m.lhu(a + PH) + 1);
      }
      if (dist(m, a) >= 800 || m.lw(a + Y) < -1679) return fin();
      if (away || !fast() || m.lw(PST) === 3) { const r = m.call(E.rand); m.sb(SC(m) + 4, 2); m.sh(SC(m) + 24, r % 300); req(m, a, 4, 32); }
      else req(m, a, 5, 32);
      return fin();
    }
    if (ph !== 10 && ph !== 11) return fin();
    if (ph === 10) {
      if (m.lw(a + Y) < -500) {
        const v = m.lh(SC(m) + 12);
        m.sw(k() + 0xB0, (m.lw(k() + 0xB0) + v) | 0); m.sw(a + Y, (m.lw(a + Y) + v) | 0);
      }
      if (dist(m, a) < 3000) m.sh(a + PH, m.lhu(a + PH) + 1);
    }
    if (m.lh(a + PH) === 11) { m.sw(k() + 0xB0, (m.lw(k() + 0xB0) - 80) | 0); m.sw(a + Y, (m.lw(a + Y) - 80) | 0); }
    if (dist(m, a) < 800) {
      const y = m.lw(a + Y);
      if (y < -1300 && y > -1400) {
        if (playerOk(m)) { m.call(E.atk, a, 6, 0); m.call(E.atk2, a); }
        rc(m, 0x800F809C, a);
        return fin();
      }
      if (st !== 0 || away || !fast() || m.lw(PST) === 3) {
        m.sb(SC(m) + 4, 2); const r = m.call(E.rand); m.sh(SC(m) + 24, r % 300); req(m, a, 4, 32);
      } else req(m, a, 5, 8);
    } else if (m.lw(a + Y) <= -1651 && m.lh(a + PH) === 11) req(m, a, 4, 32);
    return fin();
  });

  // ---- sub 7 (800FAAFC): takeoff, on the second animation record (+0x1E4)
  P(0x800FAAFC, (m, a) => {
    frames(m, a, 0x1E4);
    m.sb(SC(m) + 3, 1);
    const f = m.lh(SC(m) + 16);
    if (f === 12 || f === 23) m.call(E.snd3, a, 9, 2);
    const ph = m.lh(a + PH);
    const adv = () => { const c = m.lw(a + 0x1E4); if (m.lhu(c + 20) < m.lhu(c + 22)) m.sh(a + PH, m.lhu(a + PH) + 1); };
    if (ph === 0) { m.sh(SC(m) + 24, m.call(E.rand) % 100); m.sh(a + PH, m.lhu(a + PH) + 1); adv(); }
    else if (ph === 1) adv();
    else if (ph === 2) {
      const k = m.lw(a + 0x8BC);
      m.sw(k + 0xB0, (m.lw(k + 0xB0) - 65) | 0); m.sw(a + Y, (m.lw(a + Y) - 65) | 0);
      m.call(E.rotv, a + 0x1C4, a + 0x87C, -170);
      if (m.lb(SC(m) + 1) !== 0) req(m, a, 4, 16);
    }
    if (m.lhu(SC(m) + 24) >= 500) m.sh(SC(m) + 24, m.call(E.rand) % 300);
    m.sh(SC(m) + 24, m.lhu(SC(m) + 24) - 1);
    endBit(m, a, 0x1E4);
  });

  // ---- 800FAE04: perched turn: player in the cone -> sub 7; frames 5..11 turn +-0x93; frame 15 twice -> sub 7
  P(0x800FAE04, (m, a) => {
    const f = m.lh(SC(m) + 16);
    const s = rc(m, 0x800F87FC, a, 1);
    if (s === 0) { m.sh(a + 0x31A, 7); m.sh(a + 0x860, 7); m.sh(a + 0x85C, 1); }
    else {
      if (((f - 5) & 0xFFFF) < 7) m.sh(a + YAW, m.lhu(a + YAW) + (s < 1 ? -147 : 147));
      const ph = m.lh(a + PH);
      if (ph === 0) { m.sh(SC(m) + 10, 0); m.sh(a + PH, m.lhu(a + PH) + 1); return; }
      if (ph !== 1 || f !== 15) return;
      const t = s16(m.lhu(SC(m) + 10) + 1); m.sh(SC(m) + 10, t);
      if (t !== 2) return;
      m.sh(a + 0x31A, 7); m.sh(a + 0x860, 7); m.sh(a + 0x85C, 1);
    }
    m.sw(a + 0x8B0, 128); m.sw(a + 0x320, m.lw(a + 0x320) & 0xFFFF7FF3);
  });

  // ---- sub 8 (800FAF50): perched: not perched -> perch / wake, else the perched turn
  P(0x800FAF50, (m, a) => {
    frames(m, a, 0x1D8);
    if (m.lb(SC(m) + 3) === 0) rc(m, 0x800F8C7C, a); else rc(m, 0x800FAE04, a);
    endBit(m, a, 0x1D8);
  });

  // ---- sub 9 (800FB08C): hit stun: clip end -> sub 13 (fall)
  P(0x800FB08C, (m, a) => {
    frames(m, a, 0x1D8);
    if (lastWord(m, a, 0x1D8, 1) < 0) req(m, a, 13, 16);
    endBit(m, a, 0x1D8);
  });

  // ---- sub 10 (800FB218): landed: at the end (2-key lookahead) perched, < 19001 and player alive -> sub 8, else idle choice
  P(0x800FB218, (m, a) => {
    frames(m, a, 0x1D8);
    const ph = m.lh(a + PH);
    if (ph === 0) { const c = m.lw(a + 0x1D8); if (m.lhu(c + 20) < m.lhu(c + 22)) m.sh(a + PH, m.lhu(a + PH) + 1); }
    else if (ph === 1 && lastWord(m, a, 0x1D8, 2) < 0) {
      let done = false;
      if (m.lb(SC(m) + 3) !== 0) {
        if (dist(m, a) < 19001 && m.lw(PST) !== 3) { req(m, a, 8, 16); done = true; }
        else m.sh(SC(m) + 14, 0);
      }
      if (!done) rc(m, 0x800F89DC, a);
    }
    endBit(m, a, 0x1D8);
  });

  // ---- sub 11 (800FB458): death / hit landing
  P(0x800FB458, (m, a) => {
    frames(m, a, 0x1D8);
    if (m.lh(a + 0x31E) < 1) {
      let ph = m.lh(a + PH);
      if (ph === 0) {
        const S = SC(m);
        if (m.lb(S + 5) !== 0) {
          m.sw(a + 0x320, m.lw(a + 0x320) | 0x4000); m.sb(S + 5, 0);
          m.sw(LIVE(), (m.lw(LIVE()) - 1) | 0);
          m.sh(SC(m) + 10, m.lhu(SC(m) + 22) % 10);
        }
        m.sh(a + PH, m.lhu(a + PH) + 1); ph = 1;
      }
      if (ph === 1) {
        if (m.lh(SC(m) + 10) !== 0) {
          if (m.lh(SC(m) + 16) !== 2) { endBit(m, a, 0x1D8); return; }
          m.sh(SC(m) + 10, m.lhu(SC(m) + 10) - 1);
          req(m, a, 11, 160); endBit(m, a, 0x1D8); return;
        }
        m.sh(a + PH, m.lhu(a + PH) + 1); ph = 2;
      }
      if (ph === 2) {
        const c = m.lw(a + 0x1D8);
        if (m.lhu(c + 22) <= m.lhu(c + 20)) { endBit(m, a, 0x1D8); return; }
        m.sh(a + PH, m.lhu(a + PH) + 1);
      } else if (ph !== 3) { endBit(m, a, 0x1D8); return; }
      const n = m.lw(a + 0x1D0);
      for (let i = 0; i < n; i++) m.sb(m.lw(a + 0x1D4 + 4 * i) + 13, 0);
      m.sw(a + 0x320, m.lw(a + 0x320) | 5);
    } else if (lastWord(m, a, 0x1D8, 1) < 0) req(m, a, 8, 16);
    endBit(m, a, 0x1D8);
  });

  // ---- sub 12 (800FB794): clip-end bit only
  P(0x800FB794, (m, a) => { frames(m, a, 0x1D8); endBit(m, a, 0x1D8); });

  // ---- sub 13 (800FB898): fall: flags |= 0x8000, speed 10 + 2 a frame; on the floor -> sub 11
  P(0x800FB898, (m, a) => {
    frames(m, a, 0x1D8);
    let ph = m.lh(a + PH);
    if (ph === 0) { m.sw(a + 0x320, m.lw(a + 0x320) | 0x8000); m.sh(SC(m) + 12, 10); m.sh(a + PH, m.lhu(a + PH) + 1); ph = 1; }
    if (ph === 1) {
      const v = m.lh(SC(m) + 12), k = m.lw(a + 0x8BC);
      m.sw(k + 0xB0, (m.lw(k + 0xB0) + v) | 0); m.sw(a + Y, (m.lw(a + Y) + v) | 0);
      m.sh(SC(m) + 12, m.lhu(SC(m) + 12) + 2);
      if (m.lw(a + Y) < 0) { endBit(m, a, 0x1D8); return; }
      if (m.lw(a + Y) > 0) { m.sw(a + Y, 0); m.sw(m.lw(a + 0x8BC) + 0xB0, 0); }
      m.sh(a + PH, m.lhu(a + PH) + 1);
    } else if (ph !== 3) { endBit(m, a, 0x1D8); return; }
    req(m, a, 11, 16);
    endBit(m, a, 0x1D8);
  });

  // ---- 800FBA9C: 9/2 room hook. Flag 6 clear: hidden. Flag 0x3D clear: hidden until 0x800B6390 & 3 (wake request,
  // woken count + 1); the fourth woken sets flag 0x3D and 0x800AB834 = 0. Flag 0x3D set: first actor placed once
  P(0x800FBA9C, (m, a) => {
    if (m.lw(0x800A8A5C) !== 9 || m.lw(0x800B4218) !== 2) return;
    const hide = () => { m.sw(a + 0x170, 0); m.sw(a + 0x174, 0); m.sw(a + 0x178, 0); m.sb(SC(m) + 9, 0); };
    if (m.call(E.flagGet, 0x80063750, 6) === 0) { hide(); m.sw(0x800AB834, 1); return; }
    if (m.call(E.flagGet, 0x80063750, 0x3D) === 0) {
      const w = m.lb(SC(m) + 9);
      if (w === 0) {
        if ((m.lw(0x800B6390) & 3) === 0) { m.sw(0x800AB834, 1); hide(); }
        else { m.sb(SC(m) + 9, 1); m.sw(WOKEN(), (m.lw(WOKEN()) + 1) | 0); }
      } else if (w === 2 && m.lw(WOKEN()) === 4) { m.sw(0x800AB834, 0); m.call(E.flagSet, 0x80063750, 0x3D); }
      return;
    }
    if (m.lw(PLACED()) !== 0) return;
    const i = m.lbu(a + 0x314), T = A(0x800FC3B0);
    m.sw(a + 0x198, m.lw(T + i * 8));
    const z = m.lw(T + (i * 8 | 4));
    m.sw(PLACED(), 1); m.sw(a + Y, 0); m.sw(a + 0x1A0, z); m.sw(m.lw(a + 0x8BC) + 0xB0, 0);
  });

  // ---- 800FBC38: the per-frame tick
  P(0x800FBC38, (m, a) => {
    const o = m.lbu(a + 0x314) * 0x2C;
    m.sw(A(0x800FC580), (A(0x800FC44C) + o) | 0);
    m.sh(A(0x800FC462) + o, m.lhu(A(0x800FC462) + o) + 1);
    rc(m, 0x800FBA9C, a);
    if (m.lb(SC(m) + 8) === 0) {
      m.sb(SC(m) + 8, 1); m.sw(LIVE(), (m.lw(LIVE()) + 1) | 0);
      m.sw(m.lw(a + 0x8BC) + 0xB0, m.lw(a + Y));
    }
    jt(m, m.lw(A(0x800FC408) + m.lh(a + 0x316) * 4), a);
    if (m.lw(a + 0x320) & 0x10) {
      m.sw(a + 0x320, m.lw(a + 0x320) & 0xFFFFFFEF);
      rc(m, 0x800F809C, a);
      m.sh(a + 0x324, -1);
      m.call(E.hitFx, a); m.call(E.hitEnd, a);
    }
    const S = SC(m);
    for (let i = 0; i < 16; i += 4) m.sw(S + 28 + i, m.lw(a + 0x198 + i));
  });

  // ---- 800FBD68(slot, actor): spawn init
  P(0x800FBD68, (m, p, a) => {
    const i = m.lbu(a + 0x314);
    m.sw((Math.imul(m.lw(p), 4) + 0x800B87F0) | 0, A(0x800FC2FC));
    m.sw(a + 0x840, A(0x800FC208)); m.sw(a + 0x844, A(0x800FC0D8));
    m.sh(a + 0x866, m.call(E.stat, a, 0));
    const S = (A(0x800FC44C) + i * 0x2C) | 0;
    m.sb(S + 6, 0);
    m.sh(S + 22, m.call(E.seed));
    m.sb(S + 8, 0);
    m.sw(LIVE(), 0); m.sw(WOKEN(), 0); m.sw(PLACED(), 0);
  });

  // ---- modes 1..3: run the sub-state body (+0x318); mode 4 empty
  for (const h of [0x800FBE30, 0x800FBE6C, 0x800FBEA8]) P(h, (m, a) => { jt(m, m.lw(A(0x800FC3D0) + m.lh(a + 0x318) * 4), a); });
  P(0x800FBEE4, () => {});

  const api = { PORT, setBank(off) { OFF = off; }, bank: () => OFF };
  if (typeof module !== 'undefined') module.exports = api; else self.PORT0C = api;
})();
