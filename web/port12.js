// Record 0x12 (the stage 4 room 5 pair, spawn ids 99 / 100), ported from the game's MIPS function by function
// (the zombie.js / port1a.js method).
//
// Works on PSX-shaped memory through zombie.js's zMem. Checked by shadow testing (tools/vm/rshadow.js, PORT=port12.js).
// Record-local addresses are bank-0 addresses through A(); in 4/5 the record sits in bank 1 (0x80100000).
// Source: re-decomp/decomp/enemprog/enem12.c, every width and sign read off the disassembly of the loaded record
// (tools/vm/disram.py on s4_5.bin). Where the C and the code disagree the code wins: 800F828C is the whole function
// (Ghidra split it at 800F8294), 800F85B4 returns the wall index it got, 800F9A8C is missing from the C listing.
(function () {
  let OFF = 0x8000;
  const A = x => (x + OFF) >>> 0;
  const s16 = x => (x << 16) >> 16;
  const PORT = {};
  const P = (a, f) => { PORT[a.toString(16)] = f; return f; };
  const rc = (m, a, ...x) => { const f = PORT[a.toString(16)]; return f ? f(m, ...x) : m.call(A(a), ...x); };
  const jt = (m, fn, ...x) => { const f = PORT[((fn >>> 0) - OFF >>> 0).toString(16)]; return f ? f(m, ...x) : m.call(fn >>> 0, ...x); };
  const E = { rotv: 0x8006FE90, side: 0x8007C740, polar: 0x80083164, dist: 0x8007FDE0, rand: 0x80011558, atk: 0x8008566C,
    atk2: 0x80084D44, snd: 0x80081010, die: 0x8008063C, hitEnd: 0x80081E94, hitFx: 0x800809D8, step: 0x80081B74,
    stat: 0x800832D0, sub3: 0x80080BC0, sub4: 0x80080C54, clip3: 0x80080C2C, clip: 0x80080B60, flagSet: 0x8008FD9C,
    flagGet: 0x8008FDF0, scr: 0x8008DB3C, dmg: 0x8008E88C };
  const PH = 0x31C, PX = 0x800A89C8, PZ = 0x800A89D0;
  const SC = m => m.lw(A(0x800FA128));            // this actor's 0xC-byte scratch slot: +0 flags (bit 0 fast), +4 timer, +8 damage
  const inc = (m, a) => m.sh(a + PH, m.lhu(a + PH) + 1);
  const key = m => (a) => m.lhu(m.lw(a + 0x1D8) + 0x16);
  const frame = (m, size) => { m.push(size - 0x20); return (m.sp - 0x20) >>> 0; };
  const walkClip = m => (m.lw(SC(m)) & 1) ? 2 : 1;

  // ---- 800F8078(actor, part, n): sign bit of the keyframe word n keys from the end of part's clip
  P(0x800F8078, (m, a, p, n) => {
    const c = m.lw(a + p * 4 + 0x1D4), t = (m.lw(m.lw(a + 0x88C) + 8) + 4) | 0;
    if (m.lb(c + 0xD) >= 0) return m.lw((n * 4 + m.lhu(c + 0x16) * 4 + t) | 0) >>> 31;
    return m.lw((t + m.lhu(c + 0x14) * 4 - n * 4) | 0) >>> 31;
  });

  // ---- 800F80DC: may attack (game mode 1, no cooldown)
  P(0x800F80DC, m => m.lw(0x800B7F6C) === 1 ? (m.lw(0x800A3040) === 0 ? 1 : 0) : 0);

  // ---- 800F8104(actor, k): is the player between the rays at facing +-11k (facing = yaw, or yaw - 0x800 when flipped)
  P(0x800F8104, (m, a, k) => {
    const sp = m.push(0x50), O2 = sp + 16, O1 = sp + 32, V = sp + 48;
    m.sh(V + 4, 0); m.sh(V, 0);
    const y = m.lhu(a + 0x1C6); m.sh(V + 2, y);
    if (m.lw(a + 0x320) & 0x200) { if (m.lhu(a + 0x1C4) & 0x800) m.sh(V + 2, y - 0x800); }
    else if ((m.lhu(a + 0x1C4) & 0xFFF) === 0x800 && (m.lhu(a + 0x1C8) & 0xFFF) === 0x800) m.sh(V + 2, y - 0x800);
    const d = Math.imul(k, 11);
    m.sh(V + 2, m.lhu(V + 2) + d);
    m.call(E.rotv, V, O1, 100);
    m.sw(O1, m.lw(O1) + m.lw(a + 0x198)); m.sh(V + 2, m.lhu(V + 2) - 2 * d); m.sw(O1 + 8, m.lw(O1 + 8) + m.lw(a + 0x1A0));
    m.call(E.rotv, V, O2, 100);
    m.sw(O2, m.lw(O2) + m.lw(a + 0x198)); m.sw(O2 + 8, m.lw(O2 + 8) + m.lw(a + 0x1A0));
    let r = 0;
    if (m.call(E.side, a + 0x198, O1, m.lw(PX), m.lw(PZ)) > 0) r = m.call(E.side, a + 0x198, O2, m.lw(PX), m.lw(PZ)) < 0 ? 1 : 0;
    m.pop(0x50);
    return r;
  });

  // ---- 800F828C: start an attack (sub 4 clip 3 or sub 5 clip 4, even odds) when the player is close and in front
  P(0x800F828C, (m, a) => {
    if (m.lw(0x800B87C8) !== 0 || m.lw(0x800A3040) !== 0) return;
    if (m.call(E.dist, a) >= 6001) return;
    if (!(m.lw(a + 0x320) & 0x40)) return;
    if (rc(m, 0x800F8104, a, 90) === 0) return;
    if ((m.call(E.rand) & 0xFF) < 127) m.call(E.sub4, a, 4, 3, 4); else m.call(E.sub4, a, 5, 4, 4);
  });

  // ---- 800F8338: the form switch: slow (clip 1) turns fast after 150 frames if under 300 damage; fast turns slow at 300
  P(0x800F8338, (m, a) => {
    const c = m.lh(a + 0x85E);
    if (c === 1) {
      let S = SC(m); const t = (m.lw(S + 4) + 1) | 0; m.sw(S + 4, t);
      if (t < 150 || m.lw(S + 8) >= 300) return;
      m.call(E.clip3, a, 2, 2); const v = m.call(E.stat, a, 1);
      S = SC(m); m.sh(a + 0x866, v); const w = m.lw(S); m.sw(S + 8, 0); m.sw(S, w | 1);
    } else if (c === 2) {
      if (m.lw(SC(m) + 8) < 300) return;
      m.call(E.clip3, a, 1, 2); const v = m.call(E.stat, a, 0);
      const S = SC(m); m.sh(a + 0x866, v); const w = m.lw(S); m.sw(S + 8, 0); m.sw(S + 4, 0); m.sw(S, w & ~1);
    }
  });

  // ---- 800F8440(p, q): the first wall segment the step p -> q crosses (from inside), or -1. All products are mflo:
  // the c1*c2 / c3*c4 products wrap at room scale (4/5: 0,18000 -> 0,17000 returns wall 1 at x -960, never crossed).
  P(0x800F8440, (m, p, q) => {
    const n = m.lbu(0x800B63D8); let s = m.lw(0x800B63DC);
    for (let i = 0; i < n; i++, s = (s + 16) | 0) {
      const x0 = m.lw(s), z0 = m.lw(s + 4), x1 = m.lw(s + 8), z1 = m.lw(s + 12);
      const px = m.lw(p), pz = m.lw(p + 8), qx = m.lw(q), qz = m.lw(q + 8);
      const ez = (z1 - z0) | 0, ex = (x1 - x0) | 0, dz = (qz - pz) | 0, dx = (qx - px) | 0;
      const c1 = (Math.imul(ez, (px - x0) | 0) - Math.imul(ex, (pz - z0) | 0)) | 0;
      const c2 = (Math.imul(ez, (qx - x0) | 0) - Math.imul(ex, (qz - z0) | 0)) | 0;
      if (Math.imul(c1, c2) >= 0) continue;
      const c3 = (Math.imul(dz, (x0 - px) | 0) - Math.imul(dx, (z0 - pz) | 0)) | 0;
      const c4 = (Math.imul(dz, (x1 - px) | 0) - Math.imul(dx, (z1 - pz) | 0)) | 0;
      if (Math.imul(c3, c4) >= 0) continue;
      if (c1 <= 0) return i;
    }
    return -1;
  });

  // ---- 800F85B4(actor, d): would a step of 20*d along the facing cross a wall. Retail-unused: no jal and no pointer
  // word to it (bank 0 or 1) anywhere in s4_5's RAM; it is 800F8440's only caller. Checked by direct calls (force12.js).
  P(0x800F85B4, (m, a, d) => {
    const T = m.push(0x10);
    m.call(E.polar, a + 0x1C4, T, -d | 0);
    m.sw(T, (Math.imul(m.lw(T), 20) + m.lw(a + 0x198)) | 0);
    m.sw(T + 4, (Math.imul(m.lw(T + 4), 20) + m.lw(a + 0x19C)) | 0);
    m.sw(T + 8, (Math.imul(m.lw(T + 8), 20) + m.lw(a + 0x1A0)) | 0);
    const r = rc(m, 0x800F8440, a + 0x198, T);
    m.pop(0x10); return r;
  });

  // ---- prologue leaves
  P(0x800F8664, () => {}); P(0x800F866C, () => {}); P(0x800F92E4, () => {}); P(0x800F935C, () => {});
  P(0x800F94C0, () => {}); P(0x800F94C8, () => {}); P(0x800F94D0, () => {}); P(0x800F9A84, () => {});
  const clearHit = (m, a) => { m.sh(a + 0x324, 0xFFFF); m.sw(a + 0x320, m.lw(a + 0x320) & ~0x10); };
  P(0x800F8674, clearHit); P(0x800F8AB8, clearHit);
  const holdX = (m, a) => { m.sw(a + 0x198, 0); m.sw(a + 0x87C, 0); };
  P(0x800F90E4, holdX); P(0x800F91E4, holdX);
  P(0x800F98AC, (m, a) => { m.sh(a + 0x316, 1); });     // mode 0: become mode 1

  // the landing clip, shared by both entrances: push along the facing on three key windows, then the next sub
  function landing(m, a) {
    const k = key(m);
    if (k(a) - 334 >>> 0 < 20) {
      m.call(E.polar, a + 0x1C4, a + 0x87C, -100);
      m.sw(a + 0x87C, m.lw(a + 0x87C) << 1); m.sw(a + 0x884, m.lw(a + 0x884) << 1); m.sw(a + 0x880, m.lw(a + 0x880) << 1);
    }
    if (k(a) - 395 >>> 0 < 24) m.call(E.polar, a + 0x1C4, a + 0x87C, m.lw(A(0x800FA00C)));
    if (k(a) >= 428) m.call(E.polar, a + 0x1C4, a + 0x87C, m.lw(A(0x800FA010)));
    if (rc(m, 0x800F8078, a, 1, 2) === 0) return;
    m.call(E.clip, a, 0); inc(m, a);
  }
  // turning on the spot with the turn clip, then the walk clip
  function turnIn(m, a) {
    const c = m.lw(a + 0x1D8);
    if (m.lhu(c + 0x16) < m.lhu(c + 0x14)) {
      if (m.lh(c + 0x10) < 0) return;
      m.sh(a + 0x1C6, m.lhu(a + 0x1C6) + m.lhu(A(0x800FA014)));
      m.call(E.polar, a + 0x1C4, a + 0x87C, m.lh(a + 0x866));
      return;
    }
    m.call(E.clip, a, 1); inc(m, a);
  }
  function arrive(m, a) {
    m.call(E.sub3, a, 3, m.lh(a + 0x85E));
    m.sw(a + 0x320, m.lw(a + 0x320) & 0xFFDFFFFF);
    const S = SC(m); m.sw(S + 4, 0); m.sw(S + 8, 0);
  }
  function drop(m, a) {
    const y = (m.lw(a + 0x19C) - m.lw(A(0x800FA018))) | 0; m.sw(a + 0x19C, y);
    if (y > 0) return;
    m.sb(a, 1); m.sw(a + 0x19C, 0); m.sw(a + 0x320, m.lw(a + 0x320) & 0xFFEFFFFF); inc(m, a);
  }
  function hide(m, a) { m.sb(a, 0); m.sw(a + 0x320, m.lw(a + 0x320) | 0x100000); inc(m, a); }
  function reach(m, a) { m.sh(a + 0x392, 2500); m.sh(a + 0x616, 2000); m.sh(a + 0x672, 2000); inc(m, a); }

  // ---- 800F8690: sub 1, entrance A (drops in at x -7500 z 12300 once the player crosses the first line)
  P(0x800F8690, (m, a) => {
    const ph = m.lh(a + PH);
    if ((ph >>> 0) >= 11) return;
    switch (ph) {
      case 0: inc(m, a);   // falls through
      case 1:
        m.call(E.clip3, a, 5, 2);
        m.sw(a + 0x198, -7500); m.sw(a + 0x19C, 1000); m.sw(a + 0x1A0, 12300); m.sh(a + 0x1C6, 0xC00);
        m.sb(0x800A9012, 2); m.sh(m.lw(a + 0x8BC) + 0xD4, 1); inc(m, a);
        m.sw(a + 0x320, m.lw(a + 0x320) | 0x200000); break;
      case 2: case 3: inc(m, a); break;
      case 4: hide(m, a); break;
      case 5:
        if (m.call(E.side, A(0x800F9FEC), A(0x800F9FFC), m.lw(PX), m.lw(PZ)) < 0) break;
        inc(m, a); m.call(E.flagSet, 0x80063750, 63); m.call(E.scr, 0, 8); break;
      case 6: drop(m, a); break;
      case 7:
        if (key(m)(a) === 340) {
          m.call(0x80092D68, 0x800A9300); m.call(0x80080EEC, 6, 3, 127, 127); m.call(0x80080EEC, 6, 4, 127, 127);
          m.call(0x800738B0, 255, 255, 22, 9); m.sh(0x80063608, 0); m.call(0x80012720, 0);
        }
        landing(m, a); break;
      case 8: turnIn(m, a); break;
      case 9: {
        if (m.lh(a + 0x1C6) !== 0) { const v = (m.lhu(a + 0x1C6) + m.lhu(A(0x800FA01C))) & 0xFFFF; m.sh(a + 0x1C6, v); if (s16(v) >= 4096) m.sh(a + 0x1C6, 0); }
        const x = m.lw(a + 0x198);
        if (x < 0) { const v = (x + m.lw(A(0x800FA020))) | 0; m.sw(a + 0x198, v); if (v >= 0) m.sw(a + 0x198, 0); }
        if (m.lh(a + 0x1C6) !== 0 || m.lw(a + 0x198) !== 0) break;
        reach(m, a); break;
      }
      case 10: arrive(m, a); break;
    }
  });

  // ---- 800F8AD4: sub 2, entrance B (x 7500 z -12300), after A has landed and the player crosses the second line
  // or has brought A to 300 hp or less
  P(0x800F8AD4, (m, a) => {
    const ph = m.lh(a + PH);
    if ((ph >>> 0) >= 11) return;
    switch (ph) {
      case 0: inc(m, a);   // falls through
      case 1:
        m.call(E.clip3, a, 5, 2);
        m.sw(a + 0x198, 7500); m.sw(a + 0x19C, 1000); m.sw(a + 0x1A0, -12300); m.sh(a + 0x1C6, 0x400);
        m.sh(m.lw(a + 0x8BC) + 0xD4, 1); inc(m, a);
        m.sw(a + 0x320, m.lw(a + 0x320) | 0x208000); break;
      case 2: case 3: inc(m, a); break;
      case 4: hide(m, a); break;
      case 5:
        if (m.call(E.flagGet, 0x80063750, 63) === 0) break;
        if (m.call(E.flagGet, 0x80063750, 64) !== 0) break;
        if (m.lw(0x800B7F6C) !== 1) break;
        if (m.call(E.side, A(0x800FA024), A(0x800FA034), m.lw(PX), m.lw(PZ)) < 0 && m.lh(m.lw(0x800AB820) + 0x31E) >= 301) break;
        m.sw(A(0x800FA044), 10); inc(m, a); m.call(E.scr, 0, 6); m.sw(0x800B7DE8, 0);
        m.sw(a + 0x320, m.lw(a + 0x320) & 0xFFFF7FFF); break;
      case 6: {
        const t = m.lw(A(0x800FA044));
        if (t > 0) { m.sw(A(0x800FA044), t - 1); break; }
        drop(m, a); break;
      }
      case 7:
        if (key(m)(a) === 340) {
          const R = frame(m, 0x28) + 16;      // the rect lives in the game's own frame (40 bytes, at sp+16)
          m.sh(R, 832); m.sh(R + 4, 48); m.sh(R + 2, 0); m.sh(R + 6, 128);
          m.call(0x80035E74, R, 768, 0);
          m.sh(R, 432); m.sh(R + 2, 482); m.sh(R + 4, 16); m.sh(R + 6, 1);
          m.call(0x80035E74, R, 432, 481);
          m.call(0x80035B08, 0);
          m.call(0x80080EEC, 6, 5, 127, 127); m.call(0x80080EEC, 6, 6, 127, 127);
          m.call(E.flagSet, 0x80063750, 64);
          m.pop(0x28 - 0x20);
        }
        landing(m, a); break;
      case 8: turnIn(m, a); break;
      case 9: {
        if (m.lh(a + 0x1C6) !== 0x800) { const v = (m.lhu(a + 0x1C6) + m.lhu(A(0x800FA01C))) & 0xFFFF; m.sh(a + 0x1C6, v); if (s16(v) >= 0x800) m.sh(a + 0x1C6, 0x800); }
        const x = m.lw(a + 0x198);
        if (x > 0) { const v = (x - m.lw(A(0x800FA020))) | 0; m.sw(a + 0x198, v); if (v <= 0) m.sw(a + 0x198, 0); }
        if (m.lh(a + 0x1C6) !== 0x800 || m.lw(a + 0x198) !== 0) break;
        m.sb(0x800A9012, 0); reach(m, a); break;
      }
      case 10: arrive(m, a); break;
    }
  });

  // ---- 800F8FD0: sub 3 prologue: attack test, then the form switch
  P(0x800F8FD0, (m, a) => { rc(m, 0x800F828C, a); rc(m, 0x800F8338, a); });

  // ---- 800F8FFC: sub 3, the walk: X held at 0, z clamped to its half of the corridor until the other one is down
  P(0x800F8FFC, (m, a) => {
    if (m.lh(a + PH) !== 0) return;
    if (m.call(E.dist, a) >= 6001) { m.call(E.polar, a + 0x1C4, a + 0x87C, m.lh(a + 0x866)); m.sw(a + 0x198, 0); }
    else { m.sw(a + 0x198, 0); m.sw(a + 0x884, 0); }
    m.sw(a + 0x87C, 0);
    const id = m.lh(a + 0x850);
    if (id === 99) {
      if (m.call(E.flagGet, 0x800636F0, 100) !== 0 || m.lw(a + 0x1A0) >= 3000) return;
      m.sw(a + 0x1A0, 3000);
    } else if (id === 100) {
      if (m.call(E.flagGet, 0x800636F0, 99) !== 0 || m.lw(a + 0x1A0) < -2999) return;
      m.sw(a + 0x1A0, -3000);
    } else return;
    m.sw(a + 0x884, 0);
  });

  // ---- 800F90F0 / 800F91F0: subs 4 and 5, the two blows: damage once past the hit key, back to the walk at the clip end
  const blow = (hitKey, tail) => (m, a) => {
    const ph = m.lh(a + PH);
    if (ph === 0) {
      if (key(m)(a) < hitKey) return;
      if (m.call(E.dist, a) < 6001 && rc(m, 0x800F80DC, a) !== 0) { m.call(E.atk, a, 6, 0); m.call(E.atk2, a); }
      inc(m, a);
    } else if (ph === 1) {
      if (rc(m, 0x800F8078, a, 1, tail) === 0) return;
      m.call(E.sub3, a, 3, walkClip(m));
    }
  };
  P(0x800F90F0, blow(238, 3)); P(0x800F91F0, blow(298, 2));

  // ---- 800F92EC: sub 8, the stagger: back to mode 1 and the walk at the clip end
  P(0x800F92EC, (m, a) => {
    if (rc(m, 0x800F8078, a, 1, 2) === 0) return;
    m.sh(a + 0x316, 1); m.call(E.sub3, a, 3, walkClip(m));
  });

  // ---- 800F9364: sub 9, the death: two shoves on key windows, then hide
  P(0x800F9364, (m, a) => {
    const ph = m.lh(a + PH);
    if (ph !== 1) {
      if (ph >= 2) { if (ph === 2) { m.sb(a, 0); m.sw(a + 0x320, m.lw(a + 0x320) | 0x4001); inc(m, a); } return; }
      if (ph !== 0) return;
      m.sw(a + 0x320, m.lw(a + 0x320) | 2); inc(m, a);
    }
    const shove = () => {
      m.call(E.polar, a + 0x1C4, a + 0x87C, m.lw(A(0x800FA048)));
      m.sw(a + 0x880, m.lw(a + 0x87C));
      const z = m.lw(a + 0x884), x = m.lw(a + 0x880);
      m.sw(a + 0x880, 0); m.sw(a + 0x87C, z); m.sw(a + 0x884, x);
    };
    if (key(m)(a) - 453 >>> 0 < 9) shove();
    if (key(m)(a) - 480 >>> 0 < 14) shove();
    if (rc(m, 0x800F8078, a, 1, 1) !== 0) inc(m, a);
  });

  // ---- 800F94D8: sub 13 (no transition requests it): scale in on a button, rise, land, retreat
  P(0x800F94D8, (m, a) => {
    const ph = m.lh(a + PH);
    if ((ph >>> 0) >= 5) return;
    switch (ph) {
      case 0: {
        const k = m.lw(a + 0x8BC);
        m.sw(a + 0x178, 0); m.sw(a + 0x174, 0); m.sw(a + 0x170, 0); m.sh(k + 0xD4, 1);
        m.sw(a + 0x8B4, 1); inc(m, a); break;
      }
      case 1:
        if (!(m.lw(0x800B4EA8) & 0x20) || (m.lw(0x800B3FF0) & 0x20)) break;
        m.sw(a + 0x178, 0x1000); m.sw(a + 0x174, 0x1000); m.sw(a + 0x170, 0x1000); inc(m, a); break;
      case 2: {
        const y = (m.lw(a + 0x19C) - m.lw(A(0x800FA04C))) | 0; m.sw(a + 0x19C, y);
        if (y >= 2200) break;
        m.sw(a + 0x19C, 2200); m.call(E.clip, a, 9); inc(m, a); break;
      }
      case 3: if (rc(m, 0x800F8078, a, 1, 2) === 0) break; m.call(E.clip, a, 0); inc(m, a); break;
      case 4: {
        const y = (m.lw(a + 0x19C) + m.lw(A(0x800FA04C))) | 0; m.sw(a + 0x19C, y);
        if (y >= 7001) { m.sw(a + 0x19C, 7000); m.sh(a + PH, 0); }
        break;
      }
    }
  });

  // ---- 800F9638: take the pending hits; 0 = dead (already requested sub 9), 1 = no reaction, 2 = stagger, 3 = form break
  P(0x800F9638, (m, a) => {
    let r = 1;
    for (let i = 0; i <= m.lh(a + 0x324); i++) {
      const part = m.lbu(a + 0x326 + i), D = a + 0x330 + 2 * i;
      if (m.lh(a + Math.imul(part, 0x5C) + 0x39A) === 0) { m.sb(a + 0x326 + i, 1); m.sh(D, m.call(E.dmg, a, i)); }
      const hp = (m.lhu(a + 0x31E) - m.lhu(D)) | 0; m.sh(a + 0x31E, hp);
      if ((hp << 16) <= 0) { m.call(E.snd, a, 3); m.sh(a + 0x316, 3); m.call(E.sub4, a, 9, 6, 2); return 0; }
      const S = SC(m); m.sw(S + 8, m.lw(S + 8) + m.lh(D));
      const d = m.lh(D);
      if (d >= 110) r = 2;
      else if ((m.call(E.rand) & 0xFF) < (d < 80 ? 12 : 127)) r = 2;
    }
    if (m.lw(SC(m) + 8) >= 300) r = 3;
    return r;
  });

  // ---- 800F97C0: the hit handler
  P(0x800F97C0, (m, a) => {
    m.sw(a + 0x320, m.lw(a + 0x320) & ~0x10);
    const r = rc(m, 0x800F9638, a);
    if (r === 0) m.call(E.die, a, m.lh(a + 0x850));
    else if (r === 2) { m.sh(a + 0x316, 2); m.call(E.sub3, a, 8, 3); }
    else if (r === 3) {
      m.sh(a + 0x316, 2); m.call(E.sub3, a, 8, 8);
      const S = SC(m), w = m.lw(S); m.sw(S + 8, 0); m.sw(S + 4, 0); m.sw(S, w & ~1);
    }
    m.sh(a + 0x324, 0xFFFF);
    m.call(E.hitEnd, a);
  });

  // ---- mode handlers. Mode 1: footsteps on the walk clips, prologue, body when no request is pending
  P(0x800F98B8, (m, a) => {
    const c = m.lh(a + 0x85E);
    if (c === 2 || c === 3) { if ((m.lw(0x800635A0) & (c === 2 ? 63 : 31)) === 0) m.call(E.step, a, 8, 5); }
    jt(m, m.lw(A(0x800FA050) + m.lh(a + 0x318) * 4), a);
    if (m.lh(a + 0x31A) < 0) jt(m, m.lw(A(0x800FA088) + m.lh(a + 0x318) * 4), a);
  });
  for (const h of [0x800F9984, 0x800F9A04]) P(h, (m, a) => {     // modes 2 and 3: drop the hit, prologue and body
    m.sh(a + 0x324, 0xFFFF); m.sw(a + 0x320, m.lw(a + 0x320) & ~0x10);
    jt(m, m.lw(A(0x800FA050) + m.lh(a + 0x318) * 4), a);
    jt(m, m.lw(A(0x800FA088) + m.lh(a + 0x318) * 4), a);
  });

  // ---- 800F9A8C(?, n): for n in 1..20, count down 0x800AB828's +0x350 and turn it by +0x354 when it reaches 0
  // (absent from the C listing). Retail-unused: no jal and no pointer word to it (bank 0 or 1) anywhere in s4_5's RAM;
  // 0x800F9F24 is a data block (0xF, 100, 900, ...: the word spawn init stores in 0x800B87F0[slot]), not code.
  P(0x800F9A8C, (m, p, n) => {
    if (((n - 1) >>> 0) < 20) {
      const o = m.lw(0x800AB828), v = m.lw(o + 0x350);
      if (v !== 0) { m.sw(o + 0x350, v - 1); if (v - 1 === 0) m.sh(o + 0x1C6, m.lhu(o + 0x1C6) + m.lhu(o + 0x354)); }
    }
    return 0;
  });

  // ---- 800F9AE8(slot, actor): spawn init
  P(0x800F9AE8, (m, p, a) => {
    m.sw((Math.imul(m.lw(p), 4) + 0x800B87F0) | 0, A(0x800F9F24));
    m.sw(a + 0x840, A(0x800F9E00)); m.sw(a + 0x844, A(0x800F9EF4));
    m.sh(a + 0x866, m.call(E.stat, a, 0));
    const S = (A(0x800FA0D4) + m.lbu(a + 0x314) * 12) | 0;
    m.sw(a + 0x894, 0); m.sw(a + 0x358, 0); m.sw(a + 0x360, 0);
    m.sw(S, 0); m.sw(A(0x800FA128), S);
  });

  // ---- 800F9B84: the per-frame tick
  P(0x800F9B84, (m, a) => {
    m.sw(A(0x800FA128), (A(0x800FA0D4) + m.lbu(a + 0x314) * 12) | 0);
    jt(m, m.lw(A(0x800FA0C0) + m.lh(a + 0x316) * 4), a);
    if (m.lw(a + 0x320) & 0x10) { m.call(E.snd, a, 10); rc(m, 0x800F97C0, a); m.call(E.hitFx, a); }
  });

  const api = { PORT, setBank(off) { OFF = off; }, bank: () => OFF };
  if (typeof module !== 'undefined') module.exports = api; else self.PORT12 = api;
})();
