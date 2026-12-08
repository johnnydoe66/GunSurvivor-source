// Record 0x1A, ported from the game's MIPS function by function (the zombie.js method).
//
// Works on PSX-shaped memory through zombie.js's zMem (m.lw/m.sw at game addresses, m.call for game code).
// Checked by shadow testing: tools/vm/rshadow.js runs every ported function both ways from the same state and
// compares RAM + v0. Record-local addresses are written as bank-0 addresses and go through A(), which adds
// 0x8000 when the record sits in bank 1 (0x80100000), as it does in stage 3 room 12.
// Source: re-decomp/decomp/enemprog/enem1a.c, widths checked against `redb dis` (player hp 0x800A8974 is lh,
// the crosshair words are lw, the push timer 0x800FA74C is a short and is also the push length in a2).
(function () {
  let OFF = 0x8000;
  const A = x => (x + OFF) >>> 0;
  const s16 = x => (x << 16) >> 16;
  const PORT = {};
  const P = (a, f) => { PORT[a.toString(16)] = f; return f; };
  const rc = (m, a, ...x) => { const f = PORT[a.toString(16)]; return f ? f(m, ...x) : m.call(A(a), ...x); };
  // an absolute address from a jump table in RAM: the port if there is one, the game's code if not
  const jt = (m, fn, ...x) => { const f = PORT[((fn >>> 0) - OFF >>> 0).toString(16)]; return f ? f(m, ...x) : m.call(fn >>> 0, ...x); };
  const E = { rotv: 0x8006FE90, side: 0x8007C740, snd: 0x80081010, rand: 0x80011558, atk: 0x8008566C, atk2: 0x80084D44,
    fx: 0x80081B74, die: 0x8008063C, hitEnd: 0x80081E94, hitFx: 0x800809D8, push: 0x8007D290, hp: 0x800832D0 };
  const SC = m => m.lw(A(0x800FA748));            // this actor's 0x16-byte scratch slot (set by the tick 800F9D64)
  const PH = 0x31C;
  const inc = (m, a, n = 1) => m.sh(a + PH, m.lh(a + PH) + n);
  // the engine's request block: byte +0 = 1, sub-state request +0x31A, clip +0x860, +0x85C = 1, +0x8B0, flags &= ~0x800C
  function go(m, a, sub, x8b0 = 0x40) {
    m.sb(a, 1); m.sh(a + 0x31A, sub); m.sh(a + 0x860, sub); m.sh(a + 0x85C, 1); m.sw(a + 0x8B0, x8b0);
    m.sw(a + 0x320, m.lw(a + 0x320) & 0xFFFF7FF3);
  }
  // part 1's clip still has frames to play (+0x14 != +0xE)
  const playing = (m, a) => { const c = m.lw(a + 0x1D8); return m.lh(c + 0x14) !== m.lh(c + 0xE); };
  // the next keyframe word of part 1's clip; its sign bit is a cue
  function cue(m, a) {
    const c = m.lw(a + 0x1D8), t = (m.lw(m.lw(a + 0x88C) + 8) + 4) | 0;
    return m.lb(c + 0xD) < 0 ? m.lw(t + m.lhu(c + 0x14) * 4 - 4) : m.lw(m.lhu(c + 0x16) * 4 + t + 4);
  }
  // the y velocity step shared by the fall/leap handlers: +0xB0 of the coordinate and the actor's y both move by v
  function fall(m, a, v) {
    const k = m.lw(a + 0x8BC);
    m.sw(k + 0xB0, m.lw(k + 0xB0) + v); m.sw(a + 0x19C, m.lw(a + 0x19C) + v);
  }
  // the shot trio 800635D0 / 8006356C / 80063570, or the player within 6000
  function alerted(m, a) {
    if (m.lbu(0x800635D0) === 0 || m.lw(0x8006356C) < 0 || m.lw(0x80063570) < 0) return (m.lw(a + 0x868) >>> 0) < 0x1771;
    return true;
  }
  const facing = (m, a) => { let d = m.lh(0x800A89F6) - m.lh(a + 0x1C6); if (d < 0) d = -d; return ((d - 0x47D) & 0xFFFF) < 0x707; };
  // The game's own stack frame, for functions whose locals' addresses escape into memory (8007D290 stores its
  // vector argument's address in 0x800B63C8): callees then see the game's sp, and local o sits at base + o.
  // zMem.call gives a callee m.sp - 0x20, so the frame is base = caller sp - size, m.sp = base + 0x20.
  const frame = (m, size) => { m.push(size - 0x20); return (m.sp - 0x20) >>> 0; };

  // ---- 800F803C(p, q): the first wall segment the step p -> q crosses (from inside), or -1
  P(0x800F803C, (m, p, q) => {
    const n = m.lbu(0x800B63D8); let s = m.lw(0x800B63DC);
    const px = m.lw(p), pz = m.lw(p + 8), qx = m.lw(q), qz = m.lw(q + 8), dz = (qz - pz) | 0, dx = (qx - px) | 0;
    for (let i = 0; i < n; i++, s = (s + 16) | 0) {
      const x0 = m.lw(s), z0 = m.lw(s + 4), x1 = m.lw(s + 8), z1 = m.lw(s + 12);
      const ex = (x1 - x0) | 0, ez = (z1 - z0) | 0;
      const c6 = (Math.imul(ez, (px - x0) | 0) - Math.imul(ex, (pz - z0) | 0)) | 0;
      const a3 = c6 > 0 ? 1 : -1;
      const a8 = ((Math.imul(ez, (qx - x0) | 0) - Math.imul(ex, (qz - z0) | 0)) | 0) < 1 ? -1 : 1;
      const a4 = ((Math.imul(dz, (x0 - px) | 0) - Math.imul(dx, (z0 - pz) | 0)) | 0) < 1 ? -1 : 1;
      const a9 = ((Math.imul(dz, (x1 - px) | 0) - Math.imul(dx, (z1 - pz) | 0)) | 0) < 1 ? -1 : 1;
      if (a3 * a8 < 0 && a4 * a9 < 0 && c6 < 1) return i;
    }
    return -1;
  });

  // ---- 800F81E4(actor, k): turn 0x20 toward a point k*1000 ahead of the player (k 0 = the player) unless it is
  // already between the rays at yaw +-0x22; returns the turn, 0 when already facing
  P(0x800F81E4, (m, a, k) => {
    const sp = m.push(0x50), T = sp, V = sp + 0x10, O1 = sp + 0x18, O2 = sp + 0x28, O3 = sp + 0x38;
    let tx, tz;
    if (k === 0) { tx = m.lw(0x800A89C8); tz = m.lw(0x800A89D0); }
    else {
      m.call(E.rotv, 0x800A89F4, T, -100);
      tx = (Math.imul(Math.imul(m.lw(T), 10), k) + m.lw(0x800A89C8)) | 0;
      tz = (Math.imul(Math.imul(m.lw(T + 8), 10), k) + m.lw(0x800A89D0)) | 0;
    }
    m.sh(V + 4, 0); m.sh(V, 0); m.sh(V + 2, m.lh(a + 0x1C6) + 0x22);
    m.call(E.rotv, V, O1, 100);
    m.sw(O1, m.lw(O1) + m.lw(a + 0x198)); m.sh(V + 2, m.lh(V + 2) - 0x44); m.sw(O1 + 8, m.lw(O1 + 8) + m.lw(a + 0x1A0));
    m.call(E.rotv, V, O2, 100);
    m.sw(O2, m.lw(O2) + m.lw(a + 0x198)); m.sw(O2 + 8, m.lw(O2 + 8) + m.lw(a + 0x1A0));
    let inside = false;
    if (m.call(E.side, a + 0x198, O1, tx, tz) > 0) inside = m.call(E.side, a + 0x198, O2, tx, tz) < 0;
    let r = 0;
    if (!inside) {
      m.call(E.rotv, a + 0x1C4, O3, -100);
      m.sw(O3, m.lw(O3) + m.lw(a + 0x198)); m.sw(O3 + 8, m.lw(O3 + 8) + m.lw(a + 0x1A0));
      r = m.call(E.side, a + 0x198, O3, tx, tz) >= 0 ? 0x20 : -0x20;
      m.sh(a + 0x1C6, (m.lh(a + 0x1C6) + r) & 0xFFF);
    }
    m.pop(0x50);
    return r;
  });

  // ---- 800F83E4: hanging (scratch state 0): settle, then drop or leap once alerted
  P(0x800F83E4, (m, a) => {
    const ph = m.lh(a + PH);
    if (ph === 0) {
      if (m.lw(a + 0x19C) < -0x5DB) m.sh(a + 0x1C4, m.lh(a + 0x1C4) + 0xC00);
      else if (m.lw(a + 0x19C) >= 0) { m.sw(a + 0x19C, 0); m.sw(m.lw(a + 0x8BC) + 0xB0, 0); }
      inc(m, a); return;
    }
    if (ph !== 1 || !alerted(m, a)) return;
    if (m.lw(a + 0x19C) < 0) go(m, a, 1);
    else { m.sb(SC(m) + 2, 2); go(m, a, 2); }
  });

  // ---- 800F8510: righten the pitch, then fall to the floor
  P(0x800F8510, (m, a) => {
    const step = () => {
      const S = SC(m), v = m.lh(S + 0xC);
      fall(m, a, v); m.sh(S + 0xC, m.lh(S + 0xC) + 5);
      if (m.lw(a + 0x19C) >= 0) { const s = m.lh(a + PH); m.sw(a + 0x19C, 0); m.sh(a + PH, s + 1); }
    };
    const unpitch = () => { if (m.lh(a + 0x1C4) !== 0) m.sh(a + 0x1C4, (m.lh(a + 0x1C4) + 0x28) & 0xFFF); };
    switch (m.lhu(a + PH)) {
      case 0: m.sh(SC(m) + 0xC, 0); inc(m, a);   // falls through
      case 1:
        unpitch();
        if (m.lh(a + 0x1C4) < 0x30) { m.sh(a + 0x1C4, 0); inc(m, a); }
        m.call(E.rotv, a + 0x1C4, a + 0x87C, 0x1E); m.sw(a + 0x880, 0);
        step(); break;
      case 2: step(); break;
      case 3: {
        unpitch();
        if (m.lh(a + 0x1C4) > 0x2F) return;
        const s = m.lh(a + PH); m.sh(a + 0x1C4, 0); m.sh(a + PH, s + 1); break;
      }
      case 4: m.sb(SC(m) + 2, 2); go(m, a, 2); break;
    }
  });

  // ---- 800F86B0: the leap (rise, arc, land), and the bite when it lands facing the player
  P(0x800F86B0, (m, a) => {
    let S = SC(m); const ph = m.lh(a + PH);
    const arc = (add) => {
      m.call(E.rotv, a + 0x1C4, a + 0x87C, -0xDC); S = SC(m); m.sw(a + 0x880, 0);
      fall(m, a, m.lh(S + 0xC)); const u = (m.lh(S + 0xC) + add) & 0xFFFF; m.sh(S + 0xC, u); return u;
    };
    let rise = false;
    if (ph !== 1) {
      if (ph > 1) {
        let land = ph === 3;
        if (ph === 2) { if (s16(arc(5)) < 0) land = null; else { inc(m, a); land = true; } }
        if (land) {
          arc(10);
          if (m.lw(a + 0x19C) >= 0) {
            m.sw(a + 0x19C, 0); m.sw(m.lw(a + 0x8BC) + 0xB0, 0); m.call(E.snd, a, 7);
            m.sb(SC(m) + 2, 2); go(m, a, 2);
          }
        }
      } else if (ph === 0) { m.sh(SC(m) + 10, 0x1E); m.sh(S + 0xC, 0xFF88); inc(m, a); rise = true; }
    } else rise = true;
    if (rise) {
      m.call(E.rotv, a + 0x1C4, a + 0x87C, -0x14); m.sw(a + 0x880, 0); fall(m, a, -0x14);
      if (rc(m, 0x800F81E4, a, 0) === 0) inc(m, a);
      const s = s16(m.lh(SC(m) + 10) - 1); m.sh(SC(m) + 10, s);
      if (s === -1) inc(m, a);
    }
    // 800F8900
    if (m.lb(SC(m) + 2) === 3 && m.lh(0x800A8974) > 0 && m.lh(a + PH) > 1 && (m.lw(a + 0x868) >>> 0) < 0x708 &&
        (m.lw(a + 0x320) & 0x40) && m.lw(0x800B7F6C) !== 3 && facing(m, a)) {
      if (m.lw(a + 0x19C) < -0x577) go(m, a, 7);
      else {
        m.sh(A(0x800FA74C), 100);
        if (m.lw(0x800B7F6C) === 1 && m.lw(0x800B87C8) === 0 && m.lw(0x800A3040) === 0) { m.call(E.atk, a, 7, 0); m.call(E.atk2, a); }
        m.sb(SC(m) + 2, 5); go(m, a, 1); m.call(E.snd, a, 6);
      }
    }
  });

  // ---- 800F8AAC: the swipe: hit on the first cue, then wait out the clip
  P(0x800F8AAC, (m, a) => {
    const ph = m.lh(a + PH);
    if (ph !== 1) {
      if (ph > 1) {
        if (ph === 4) { if (m.lh(0x800A8974) > 0) m.sb(0x8006357C, 1); m.sb(SC(m) + 2, 5); go(m, a, 1); return; }
        if (ph !== 3) return;
        if (cue(m, a) >= 0) return;
        inc(m, a); return;
      }
      if (ph !== 0) return;
      if (m.lw(0x800B7F6C) === 1 && m.lw(0x800B87C8) === 0 && m.lw(0x800A3040) === 0) { m.call(E.atk, a, 6, 0); m.call(E.atk2, a); }
      m.call(E.snd, a, 0); inc(m, a);
    }
    if (cue(m, a) < 0) inc(m, a, 3);
  });

  // ---- 800F8CA0: the long jump at the player
  P(0x800F8CA0, (m, a) => {
    let S = SC(m); const ph = m.lh(a + PH);
    const fly = () => {
      m.call(E.rotv, a + 0x1C4, a + 0x87C, m.lh(SC(m) + 0xE)); S = SC(m); m.sw(a + 0x880, 0);
      fall(m, a, m.lh(S + 0xC));
    };
    const landed = () => {
      if (m.lw(a + 0x19C) >= 0) {
        m.sw(a + 0x19C, 0); m.sw(m.lw(a + 0x8BC) + 0xB0, 0); m.call(E.snd, a, 7);
        m.sb(SC(m) + 2, 2); go(m, a, 2);
      }
    };
    if (ph === 0) {
      if (rc(m, 0x800F81E4, a, 8) === 0) inc(m, a);
      if (!(m.lw(a + 0x320) & 0x40)) return;
      m.sb(SC(m) + 2, 3); m.sh(a + PH, 0); return;
    }
    if (ph === 3) { fly(); m.sh(S + 0xC, m.lh(S + 0xC) + 5); landed(); return; }
    if (ph !== 1 && ph !== 2) return;
    if (ph === 1) {
      m.sh(S + 0xC, 0xFF6A);
      const v = (0xFF9C - Math.floor((m.lw(a + 0x868) >>> 0) / 100)) | 0;
      m.sh(S + 0xE, v);
      if (s16(v) < 0xC9) m.sh(S + 0xE, 0xFF38);
      inc(m, a);
    }
    const sp = m.push(0x10), T = sp;
    m.call(E.rotv, a + 0x1C4, T, -0x19);
    m.sw(T, (Math.imul(m.lw(T), 0x14) + m.lw(a + 0x198)) | 0);
    m.sw(T + 4, (Math.imul(m.lw(T + 4), 0x14) + m.lw(a + 0x19C)) | 0);
    m.sw(T + 8, (Math.imul(m.lw(T + 8), 0x14) + m.lw(a + 0x1A0)) | 0);
    const w = rc(m, 0x800F803C, a + 0x198, T);
    m.pop(0x10);
    if (w !== -1) { m.sb(SC(m) + 2, 5); go(m, a, 1); }
    fly();
    const u = (m.lh(S + 0xC) + 5) & 0xFFFF; m.sh(S + 0xC, u);
    if (s16(u) < 0) return;
    inc(m, a);
    fly(); m.sh(S + 0xC, m.lh(S + 0xC) + 5); landed();
  });

  // ---- 800F8FD0: drop to the floor after a hit; then react (6/7) or die (5)
  P(0x800F8FD0, (m, a) => {
    if (m.lh(a + PH) !== 0) return;
    fall(m, a, 100);
    if (m.lh(a + 0x1C4) !== 0) { const u = (m.lh(a + 0x1C4) + 0x28) & 0xFFF; m.sh(a + 0x1C4, u); if (u < 0x30) m.sh(a + 0x1C4, 0); }
    if (m.lw(a + 0x19C) < 0) return;
    m.sw(a + 0x19C, 0); m.sw(m.lw(a + 0x8BC) + 0xB0, 0);
    if (m.lh(a + 0x1C4) !== 0) return;
    m.call(E.snd, a, 7);
    const S = SC(m); let u;
    if (m.lh(a + 0x31E) < 1) {
      if (m.lw(a + 0x19C) < -199) return;
      m.sw(a + 0x19C, -200);
      if (m.lh(a + 0x1C4) !== 0) return;
      m.sb(a, 1); u = 5;
    } else {
      if (m.lh(S + 4) < 0x78) m.sb(SC(m) + 2, 6); else { m.sb(SC(m) + 2, 7); m.sh(S + 4, 0); }
      m.sb(a, 1); u = 2;
    }
    m.sh(a + 0x31A, u); m.sh(a + 0x860, u); m.sh(a + 0x85C, 1); m.sw(a + 0x8B0, 0x40);
    m.sw(a + 0x320, m.lw(a + 0x320) & 0xFFFF7FF3);
  });

  // ---- 800F9150: a quarter turn (0x400 in steps of 0x40), side chosen by whether it faces the player
  P(0x800F9150, (m, a) => {
    if (m.lh(a + PH) === 0) {
      m.sb(SC(m) + 1, facing(m, a) ? 0 : 1); m.sh(SC(m) + 10, 0x400); inc(m, a);
    } else if (m.lh(a + PH) !== 1) return;
    m.sh(a + 0x1C6, m.lb(SC(m) + 1) === 0 ? m.lh(a + 0x1C6) + 0x40 : m.lh(a + 0x1C6) - 0x40);
    const u = (m.lh(SC(m) + 10) - 0x40) & 0xFFFF; m.sh(SC(m) + 10, u);
    if (s16(u) >= 0) return;
    go(m, a, 1);
  });

  // ---- 800F9278: climb back up (scratch state 7)
  P(0x800F9278, (m, a) => {
    const S = SC(m), ph = m.lh(a + PH);
    if (ph !== 1) {
      if (ph > 1) {
        if (ph === 2) {
          if (m.lh(S + 10) > 0) {
            m.sh(a + 0x1C4, m.lh(a + 0x1C4) - 0x28); m.sh(S + 10, m.lh(S + 10) - 0x28);
            m.sh(a + 0x1C4, m.lhu(a + 0x1C4) & 0xFFF); return;
          }
          inc(m, a); return;
        }
        if (ph !== 3) return;
        m.sb(SC(m) + 2, 1); go(m, a, 0); return;
      }
      if (ph !== 0) return;
      m.sh(SC(m) + 0xC, 0xFF6A); m.sh(S + 0xE, 0xFF88); m.sh(S + 10, 0x400); inc(m, a);
    }
    if (m.lw(a + 0x19C) < -0x5DB) {
      const sp = m.push(0x10), T = sp;
      m.call(E.rotv, a + 0x1C4, T, -10);
      m.sw(T, (Math.imul(m.lw(T), 0x14) + m.lw(a + 0x198)) | 0);
      m.sw(T + 4, (Math.imul(m.lw(T + 4), 0x14) + m.lw(a + 0x19C)) | 0);
      m.sw(T + 8, (Math.imul(m.lw(T + 8), 0x14) + m.lw(a + 0x1A0)) | 0);
      const w = rc(m, 0x800F803C, a + 0x198, T);
      m.pop(0x10);
      if (w !== -1) inc(m, a);
    } else fall(m, a, m.lh(SC(m) + 0xC));
    m.call(E.rotv, a + 0x1C4, a + 0x87C, m.lh(SC(m) + 0xE)); m.sw(a + 0x880, 0);
  });

  // ---- 800F94A8: sub-state 0 (idle / hang)
  P(0x800F94A8, (m, a) => {
    if (!playing(m, a)) return;
    const b = m.lbu(SC(m) + 2);
    if (b === 1) {
      if (m.lh(a + PH) !== 0 || !alerted(m, a)) return;
      if (m.lw(a + 0x19C) < 0) { m.sb(SC(m) + 2, 0); go(m, a, 1); }
      else { m.sb(SC(m) + 2, 2); go(m, a, 2); }
      return;
    }
    if (b === 0) { rc(m, 0x800F83E4, a); return; }
    if (b !== 2) return;
    if (!(m.lw(a + 0x320) & 0x40)) { m.sb(SC(m) + 2, 4); go(m, a, 3); }
    else { m.sb(SC(m) + 2, 3); go(m, a, 1); }
  });

  // ---- 800F9670: sub-state 1
  P(0x800F9670, (m, a) => {
    if (!playing(m, a)) return;
    switch (m.lbu(SC(m) + 2)) {
      case 0: rc(m, 0x800F8510, a); break;
      case 3: {
        if (m.lh(a + PH) === 0) { m.sh(SC(m) + 10, 0x2D); inc(m, a); }
        else if (m.lh(a + PH) !== 1) return;
        const s = s16(m.lh(SC(m) + 10) - 1); m.sh(SC(m) + 10, s);
        if (s !== -1) return;
        go(m, a, 3); break;
      }
      case 4: if (rc(m, 0x800F81E4, a, 8) !== 0) return; go(m, a, 3, 0x10); break;
      case 5: rc(m, 0x800F8FD0, a); break;
      case 6: if (m.lh(a + PH) === 0) { m.sh(SC(m) + 0xC, 0xFF9C); m.sh(a + PH, 2); } rc(m, 0x800F86B0, a); break;
      case 7: rc(m, 0x800F9278, a); break;
    }
  });

  // ---- 800F9828: sub-state 2
  P(0x800F9828, (m, a) => {
    if (!playing(m, a)) return;
    const t = m.lh(SC(m) + 0x10);
    if (t === 8 || t === 0x10) m.call(E.fx, a, 10, 5);
    const b = m.lbu(SC(m) + 2);
    if (b === 3) { if (m.lh(a + PH) !== 0) return; m.sb(SC(m) + 2, 2); return; }
    if (b < 4) {
      if (b !== 2) return;
      if (rc(m, 0x800F81E4, a, 0) !== 0) return;
      if (!(m.lw(a + 0x320) & 0x40)) { m.sb(SC(m) + 2, 4); go(m, a, 3); return; }
      m.sb(SC(m) + 2, 3);
    } else {
      if (b !== 6) { if (b !== 7) return; rc(m, 0x800F9150, a); return; }
      if (m.lh(a + PH) === 0) {
        const r = m.call(E.rand);
        m.sb(SC(m) + 1, Math.imul(r, m.lh(SC(m) + 0x14)) & 1); m.sh(SC(m) + 10, 0x400); inc(m, a);
      } else if (m.lh(a + PH) !== 1) return;
      m.sh(a + 0x1C6, m.lb(SC(m) + 1) === 0 ? m.lh(a + 0x1C6) + 0x40 : m.lh(a + 0x1C6) - 0x40);
      const u = (m.lh(SC(m) + 10) - 0x40) & 0xFFFF; m.sh(SC(m) + 10, u);
      if (s16(u) >= 0) return;
    }
    go(m, a, 1);
  });

  // ---- 800F9A78: sub-state 5, the death: sink 0x10 per frame, on the cue freeze every part and retire
  P(0x800F9A78, (m, a) => {
    if (!playing(m, a)) return;
    if (m.lh(a + PH) === 0) { m.call(E.snd, a, 4); inc(m, a); }
    else if (m.lh(a + PH) !== 1) return;
    m.sw(a + 0x174, m.lw(a + 0x174) - 0x10);
    if (cue(m, a) >= 0) return;
    const n = m.lw(a + 0x1D0);
    for (let i = 0; i < n; i++) { const c = m.lw(a + 0x1D4 + 4 * i); m.sb(c + 0xD, 0); m.sh(c + 0x10, 0); }
    m.sw(a + 0x320, m.lw(a + 0x320) | 0x10007);
  });

  // ---- 800F9BB0: take the pending hits (flag 0x10)
  P(0x800F9BB0, (m, a) => {
    m.sw(a + 0x320, m.lw(a + 0x320) & 0xFFFFFFEF);
    m.call(E.snd, a, 3);
    let S = SC(m);
    if (m.lh(a + 0x31E) > 0) {
      for (let i = 0; i <= m.lh(a + 0x324); i++) {
        const d = m.lh(a + 0x330 + 2 * i);
        m.sh(a + 0x31E, m.lh(a + 0x31E) - d); m.sh(S + 4, m.lh(S + 4) + d); m.sh(S + 6, m.lh(S + 6) + d);
      }
      if (m.lh(a + 0x31E) < 1) m.call(E.die, a, m.lh(a + 0x850));
      S = SC(m);
      let req = null;
      if (m.lw(a + 0x19C) === 0 && m.lh(S + 4) < 0x78 && m.lh(a + 0x31E) > 0) { m.sb(SC(m) + 2, 3); req = 3; }
      else if (!(m.lh(S + 6) < m.lh(S + 8) && m.lh(a + 0x31E) > 0)) { m.sb(SC(m) + 2, 5); m.sh(S + 6, 0); req = 1; }
      if (req !== null) go(m, a, req);
    }
    m.sh(a + 0x324, 0xFFFF);
    m.call(E.hitEnd, a);
  });

  // ---- 800F9D64: the per-frame tick
  P(0x800F9D64, (m, a) => {
    const i = m.lbu(a + 0x314) * 0x16, S0 = (A(0x800FA6AC) + i) | 0;
    m.sw(A(0x800FA748), S0);
    m.sh(A(0x800FA6C0) + i, m.lh(A(0x800FA6C0) + i) + 1);
    if (m.lb(S0) === 0) { m.sb(S0, 1); m.sh(SC(m) + 8, Math.trunc(m.lh(a + 0x31E) / 5)); }
    const S = SC(m), c = m.lw(a + 0x1D8);
    if (m.lhu(c + 0x16) < m.lhu(c + 0x14)) m.sh(S + 0x10, 0);
    else { m.sh(S + 0x12, m.lhu(S + 0x10)); if (m.lh(S + 0x10) !== m.lhu(c + 0x14)) m.sh(S + 0x10, m.lhu(S + 0x10) + 1); }
    jt(m, m.lw(A(0x800FA698) + m.lh(a + 0x316) * 4), a);
    if (m.lw(a + 0x320) & 0x10) { rc(m, 0x800F9BB0, a); m.call(E.hitFx, a); }
    const len = m.lh(A(0x800FA74C));
    if (len !== 0) {
      const V = frame(m, 0x28) + 0x10;    // 800F9D64's frame is 0x28 bytes, the vector at sp+16
      m.call(E.rotv, 0x800A89F4, V, len);
      if (m.call(E.push, 0x800A89C8, V, 0) === 0) {
        m.sw(0x800A89C8, m.lw(0x800A89C8) + m.lw(V)); m.sw(0x800A89D0, m.lw(0x800A89D0) + m.lw(V + 8));
      } else { m.sw(0x800A89C8, m.lw(V)); m.sw(0x800A89D0, m.lw(V + 8)); }
      m.pop(0x28 - 0x20);
      const u = (m.lhu(A(0x800FA74C)) - 4) & 0xFFFF; m.sh(A(0x800FA74C), u);
      if (s16(u) < 0) m.sh(A(0x800FA74C), 0);
    }
  });

  // ---- 800F9F48(slot, actor): spawn init
  P(0x800F9F48, (m, p, a) => {
    const b = m.lbu(a + 0x314);
    m.sw((Math.imul(m.lw(p), 4) + 0x800B87F0) | 0, A(0x800FA610));
    m.sw(a + 0x840, A(0x800FA51C)); m.sw(a + 0x844, A(0x800FA3EC));
    m.sh(a + 0x866, m.call(E.hp, a, 0));
    const i = b * 0x16;
    m.sb(A(0x800FA6AC) + i, 0); m.sb(A(0x800FA6AE) + i, 0); m.sh(A(0x800FA6B0) + i, 0); m.sh(A(0x800FA6B2) + i, 0);
    m.sh(A(0x800FA74C), 0);
  });

  // ---- sub-states 3 and 4 and their wrappers
  P(0x800F9FF4, (m, a) => {
    if (!playing(m, a)) return;
    if (m.lh(SC(m) + 0x10) === 0) m.call(E.fx, a, 8, 1);
    const b = m.lb(SC(m) + 2);
    if (b === 3) rc(m, 0x800F86B0, a); else if (b === 4) rc(m, 0x800F8CA0, a);
  });
  P(0x800FA098, (m, a) => { if (playing(m, a) && m.lh(SC(m) + 0x10) === 0) m.call(E.fx, a, 8, 1); });
  P(0x800FA0F4, (m, a) => { if (playing(m, a)) rc(m, 0x800F8AAC, a); });
  // the three mode handlers: dispatch the sub-state table on +0x318
  for (const h of [0x800FA144, 0x800FA180, 0x800FA1BC]) P(h, (m, a) => { jt(m, m.lw(A(0x800FA674) + m.lh(a + 0x318) * 4), a); });
  P(0x800FA1F8, () => {});
  P(0x800FA0EC, () => {}); P(0x800FA130, () => {});     // jr ra stubs in the sub-state table
  P(0x800FA138, (m, a) => { m.sh(a + 0x316, 1); });     // mode 0: become mode 1

  const api = { PORT, setBank(off) { OFF = off; }, bank: () => OFF };
  if (typeof module !== 'undefined') module.exports = api; else self.PORT1A = api;
})();
