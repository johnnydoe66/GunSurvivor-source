// Record 0x1E (the respawning pack enemy with the ranged attack and four variants: notes/enemies/1E.md; stages 2, 5,
// 10, 14 and 17), ported from the game's MIPS function by function (the zombie.js / port1c.js method).
//
// Works on PSX-shaped memory through zombie.js's zMem. Checked by shadow testing (tools/vm/rshadow.js, PORT=port1e.js).
// Record-local addresses are bank-0 addresses through A(). Data tables the code reads hold pointers that are already
// relocated in RAM, so their values are used as read.
// Source: re-decomp/decomp/enemprog/enem1e.c, with every width, sign and immediate checked against the disassembly of
// the record image (scratchpad r1ef.dis).
// The per-actor scratch slot S (0x28 bytes at 0x800FE558 + 0x28 * slot, current one in 0x800FE670): see 1E.md.
(function () {
  let OFF = 0;
  const A = x => (x + OFF) >>> 0;
  const s16 = x => (x << 16) >> 16;
  const PORT = {};
  // the ranged attack's sprites (8074) as they are placed: a count and the last few world points, for the page's
  // enemy muzzle light (NOT THE GAME, fps.js envFlashEnemy). Read only; the game's state is untouched.
  const SHOTS = {n: 0, at: []};
  const P = (a, f) => { PORT[a.toString(16)] = f; return f; };
  const rc = (m, a, ...x) => { const f = PORT[a.toString(16)]; return f ? f(m, ...x) : m.call(A(a), ...x); };
  const jt = (m, fn, ...x) => { const f = PORT[((fn >>> 0) - OFF >>> 0).toString(16)]; return f ? f(m, ...x) : m.call(fn >>> 0, ...x); };
  // fr(n, f): f run inside an n-byte frame, the MIPS function's own. Needed on the path to the shot (8074): it hands a
  // stack GsCOORDUNIT to GsGetLsUnit (8003417C), which keeps its address in 800663C0, so the frames above it must sit
  // where the game's do (modes 24, state 7 40, 8074 144)
  const fr = (n, f) => (m, ...x) => { m.push(n); const r = f(m, ...x); m.pop(n); return r; };
  // R3000 div (these divides have no break check): / 0 leaves lo = -1 (n >= 0) or 1; otherwise truncates
  const sdiv = (n, d) => d === 0 ? (n >= 0 ? -1 : 1) : ((n | 0) === -0x80000000 && d === -1 ? (n | 0) : (n / d) | 0);
  const E = { rotv: 0x8006FE90, side: 0x8007C740, segdist: 0x8007C53C, rand: 0x80011558, rand2: 0x8003A03C,
    sfx: 0x80080EEC, foot: 0x80081B74, atk: 0x8008566C, atk2: 0x80084D44, rotm: 0x8002B1FC, setRot: 0x8002AF0C,
    setTrans: 0x8002AF3C, rotTrans: 0x8002B0EC, sprAlloc: 0x800935E0, sprSet: 0x80094D58, sprAnim: 0x80094F78,
    sprStep: 0x800948F0, dist: 0x8007FDE0, snd: 0x80081010, die: 0x8008063C, hitFx: 0x80081E94, stat: 0x800832D0,
    hitEnd: 0x800809D8, bit: 0x8008FDF0 };
  const PX = 0x800A89C8, PY = 0x800A89CC, PZ = 0x800A89D0, PROT = 0x800A89F4, PYAW = 0x800A89F6, F = 800;
  const STAGE = 0x800A8A5C, ROOM = 0x800B4218, BITS = 0x80063750, SPR = 0x800C0618;
  const SC = m => m.lw(A(0x800FE670));
  const dist = (m, a) => m.lw(a + 2152) >>> 0;
  const spr = i => (Math.imul(i, 68) + 0x800BD648) | 0;     // sprite record i

  // ---- 800F8004: take a sprite slot (-1 when none): alpha 128, size 16 x 16, flags | 0x8500
  P(0x800F8004, (m) => {
    const i = s16(m.call(E.sprAlloc));
    if (i === -1) return i;
    const v = spr(i);
    m.sh(v + 40, 128);
    const f = m.lhu(v + 28);
    m.sw(SPR, v);
    m.sh(v + 42, 16); m.sh(v + 44, 16);
    m.sh(v + 28, f | 0x8500);
    return i;
  });
  // ---- 800F8074(a): the ranged attack's sprite: at the hand bone (offset -128, 1248, -32 through 8003417C), or for
  //      variant 1 at the body 1500 up; stage 5 adds 50 to x / 4
  P(0x800F8074, (m, a) => {
    const sp = m.push(144);
    const i = s16(m.call(E.sprAlloc));
    if (i !== -1) {
      const v = spr(i);
      const f = m.lhu(v + 28);
      m.sw(SPR, v);
      m.sh(v + 28, f | 1052);
      m.call(E.sprSet, v, 0x800A743C);
      let S = m.lw(SPR);
      m.sh(S + 14, m.lhu(S + 14) + 2);
      if (m.lw(a + 848) !== 1) {
        m.sw(sp + 40, -128); m.sw(sp + 44, 1248); m.sw(sp + 48, -32);
        m.sh(sp + 88, 0); m.sh(sp + 86, 0); m.sh(sp + 84, 0);
        const b = m.lw(a + 364);
        m.sw(sp + 16, 0);
        m.sw(sp + 92, (b + 720) | 0);
        m.call(0x8003417C, sp + 16, sp + 96);
        const x = (m.lw(sp + 72) / 4) | 0;
        S = m.lw(SPR);
        m.sh(S + 16, x);
        if (m.lw(STAGE) === 5) m.sh(S + 16, x + 50);
        S = m.lw(SPR);
        m.sh(S + 18, m.lhu(sp + 76));
        m.sh(S + 24, (m.lw(sp + 80) / 16) | 0);
      } else {
        m.sh(S + 16, (m.lw(a + 408) / 4) | 0);
        m.sh(S + 18, m.lhu(a + 412) - 1500);
        m.sh(S + 24, (m.lw(a + 416) / 16) | 0);
      }
      m.sh(m.lw(SPR) + 52, 128);
      m.call(E.sprAnim, 0x800A74D4);
      m.sw(m.lw(SPR) + 60, 0x800948F0);
      const T = m.lw(SPR);
      SHOTS.n++; SHOTS.at.push([SHOTS.n, m.lh(T + 16) * 4, m.lh(T + 18), m.lh(T + 24) * 16]);
      if (SHOTS.at.length > 6) SHOTS.at.shift();
    }
    m.pop(144);
  });
  // ---- 800F8224: the particle sprite's step callback (sprite +60): 800948F0, then unless flag bit 0: y += +48,
  //      +40 += +48, +52 += +44
  P(0x800F8224, (m) => {
    m.call(E.sprStep);
    const s = m.lw(SPR);
    if (m.lhu(s + 28) & 1) return;
    const y = m.lh(s + 18), o = m.lhu(s + 40), v = m.lhu(s + 48), oo = m.lh(s + 40);
    const n = (o + v) | 0;
    m.sh(s + 40, n);
    const r = m.lhu(s + 52), q = m.lhu(s + 44);
    m.sh(s + 18, (n + ((y - oo) | 0)) | 0);
    m.sh(s + 52, (r + q) | 0);
  });
  // opt.vapour (NOT THE GAME, the page's 'Cleaner vapour with the deflate'; BUGS 13, user 2026-10-19): 'game' (the
  // default, shadow tests) or 'deflate'. The game deflates first (64 a frame, 63 frames) and sheds its bubbles only
  // after, one a frame in phases 11..20 while the body blinks; the burst outlives the body by ~19 frames (VM
  // tools/vm/bugs13/deflate.js). 'deflate': a bubble every second frame of the deflate and of phases 1..8, none in
  // 11..20, so the vapour rises with the deflate and ends ~4 frames after the body (bubbles live ~16 frames). The extra bubbles draw the page's
  // own random numbers (xrand), and phases 11..20 still make the game's 4 rand calls, so every AI keeps the game's stream.
  const opt = { vapour: 'game' };
  let xr = 0x2545F491;
  const xrand = () => ((xr = (Math.imul(xr, 1103515245) + 12345) | 0) >>> 16) & 0x7FFF;
  // ---- 800F8298(a): a death particle at a random bone 1..11 (bone array +364, 80 bytes each: workm.t at +56 / +64)
  P(0x800F8298, (m, a) => shed(m, a, () => m.call(E.rand)));
  function shed(m, a, rand) {
    const i = s16(m.call(E.sprAlloc));
    if (i === -1) return;
    const v = spr(i);
    const f = m.lhu(v + 28);
    m.sw(SPR, v);
    m.sh(v + 28, f | 1052);
    m.call(E.sprSet, v, 0x800A739C);
    const k = Math.imul(((rand() >> 4) % 11) + 1, 80);
    let S = m.lw(SPR);
    m.sh(S + 16, (m.lw((k + m.lw(a + 364) + 56) | 0) / 4) | 0);
    m.sh(S + 18, m.lhu(a + 412));
    m.sh(S + 24, (m.lw((m.lw(a + 364) + k + 64) | 0) / 16) | 0);
    let r = rand();
    S = m.lw(SPR);
    m.sh(S + 52, (r % 32) + 32);
    r = rand();
    S = m.lw(SPR);
    m.sh(S + 48, -((r % 40) + 50));
    r = rand();
    S = m.lw(SPR);
    m.sh(S + 44, (r % 16) + 16);
    m.call(E.sprAnim, 0x800A7FD0);
    m.sw(m.lw(SPR) + 60, A(0x800F8224));
  }
  // ---- 800F8460(snd, frames, a): start the looping positional sound (voice 16 or 17, the first free of the two),
  //      stopping the previous one; volume by distance past 1000 (/ 80063598, capped 255) through 80012AD8, or the
  //      master volume x 127 / 100 when near. +876 voice, +880 frames, +884 sound
  P(0x800F8460, (m, p, t, a) => {
    const sp = m.push(56);
    const s2 = (m.lh(a + 2126) * 2 + 3) | 0;
    let s0 = -1;
    if (m.lw(a + 876) !== -1) {
      const e = (Math.imul(s2, 12) + 0x80063F50) | 0;
      m.call(0x8001F994, m.lh(a + 876), m.lh(e + 8), m.lbu(a + 884) >> 4, m.lhu(a + 884) & 15, 60);   // 5th: stack
    }
    if (m.call(0x80019A7C, 0x10000) === 0) s0 = 16;
    else if (m.call(0x80019A7C, 0x20000) === 0) s0 = 17;
    else { m.sw(a + 876, s0); m.pop(56); return; }
    let a2, a3;
    if (m.call(E.dist, a) < 1001) {
      m.sw(a + 876, s0);
      a2 = a3 = (Math.imul(m.lh(0x80063546), 127) / 100) | 0;
    } else {
      const d = m.call(E.dist, a);
      let v = sdiv((d - 1000) | 0, m.lw(0x80063598));
      if (!(s16(v) < 255)) v = 255;
      m.call(0x80012AD8, 0, s16(255 - v), sp + 24);
      m.sw(a + 876, s0);
      a2 = (m.lh(sp + 24) / 64) | 0;
      a3 = (m.lh(sp + 26) / 64) | 0;
    }
    m.call(0x80080F68, s2, p, a2, a3, s0);   // 5th argument on the callee's stack (m.call writes it)
    m.sw(a + 880, t);
    m.sw(a + 884, p);
    m.pop(56);
  });
  // ---- 800F862C(a): count the looping sound's frames down; stop it at 0
  P(0x800F862C, (m, a) => {
    if (m.lw(a + 876) === -1) return;
    const v = (m.lw(a + 880) - 1) | 0;
    m.sw(a + 880, v);
    if (v > 0) return;
    m.call(0x8001FE38, m.lh(a + 876));
    m.sw(a + 876, -1);
  });
  // ---- 800F8688(a): stop the looping sound
  P(0x800F8688, (m, a) => {
    if (m.lw(a + 876) === -1) return;
    m.call(0x8001FE38, m.lh(a + 876));
    m.sw(a + 876, -1);
  });
  // ---- 800F86D0(a, clip, t): request a clip (no +794 store in this record)
  P(0x800F86D0, (m, a, clip, t) => {
    const f = m.lw(a + F);
    m.sb(a, 1);
    m.sh(a + 2144, clip); m.sh(a + 2140, 1); m.sw(a + 2224, t);
    m.sw(a + F, f & 0xFFFF7FF3);
  });
  // ---- 800F8700(a, i, j): the end flag (bit 31) of key j from track i's end (or start when playing backward)
  P(0x800F8700, (m, a, i, j) => {
    const t = m.lw((a + 468 + i * 4) | 0), k = (m.lw(m.lw(a + 2188) + 8) + 4) | 0;
    if (m.lb(t + 13) >= 0) return m.lw((k + m.lhu(t + 22) * 4 + j * 4) | 0) >>> 31;
    return m.lw((k + m.lhu(t + 20) * 4 - j * 4) | 0) >>> 31;
  });

  // ---- 800F8764(a, x): the actor's height from the record's (x, y) table at 800FE374 (pairs, -1 ends it): below the
  //      first x 0, past the last 800A8A44, else linear between the two points around x
  P(0x800F8764, (m, a, x) => {
    x |= 0;
    let p = A(0x800FE374);
    if (x < m.lw(p)) { m.sw(a + 412, 0); return; }
    for (;;) {
      const x1 = m.lw(p + 8);
      if (x1 === -1) { m.sw(a + 412, m.lw(0x800A8A44)); return; }
      if (x < x1) break;
      p = (p + 8) >>> 0;
    }
    const x0 = m.lw(p), y0 = m.lw(p + 4);
    m.sw(a + 412, (sdiv(Math.imul((m.lw(p + 12) - y0) | 0, (x - x0) | 0), (m.lw(p + 8) - x0) | 0) + y0) | 0);
  });
  // ---- 800F87FC(a): stage 5's shared position slot (800B41B8 + 12 * (+852), skipped when negative): a pending
  //      height (flag 1 at +0) is taken and cleared; then x, z and yaw are written to it
  const POS5 = 0x800B41B8;
  P(0x800F87FC, (m, a) => {
    if (m.lw(a + 852) < 0) return;
    const e = (Math.imul(m.lw(a + 852), 12) + POS5) | 0;
    if (m.lh(e) === 1) {
      m.sw(a + 412, m.lh(e + 4));
      m.sh((Math.imul(m.lw(a + 852), 12) + POS5) | 0, 0);
    }
    m.sh((Math.imul(m.lw(a + 852), 12) + POS5 + 2) | 0, m.lhu(a + 408));
    m.sh((Math.imul(m.lw(a + 852), 12) + POS5 + 6) | 0, m.lhu(a + 416));
    m.sh((Math.imul(m.lw(a + 852), 12) + POS5 + 8) | 0, m.lhu(a + 454));
  });
  // ---- 800F88B8(a): write x, z and yaw to the slot and clear its flag (no sign test)
  P(0x800F88B8, (m, a) => {
    m.sh((Math.imul(m.lw(a + 852), 12) + POS5 + 2) | 0, m.lhu(a + 408));
    m.sh((Math.imul(m.lw(a + 852), 12) + POS5 + 6) | 0, m.lhu(a + 416));
    m.sh((Math.imul(m.lw(a + 852), 12) + POS5 + 8) | 0, m.lhu(a + 454));
    m.sh((Math.imul(m.lw(a + 852), 12) + POS5) | 0, 0);
  });
  // ---- 800F893C(a): 87FC on stage 5 only
  P(0x800F893C, (m, a) => { if (m.lw(STAGE) === 5) rc(m, 0x800F87FC, a); });
  // ---- 800F896C(a): stage 5: find the area holding the actor among +2134 - 1 .. +2134 + 1 (800835C8), keep it in +2134
  P(0x800F896C, (m, a) => {
    if (m.lw(STAGE) !== 5) return;
    let s0 = (m.lh(a + 2134) - 1) | 0;
    do {
      if (m.call(0x800835C8, m.lw(a + 408), m.lw(a + 416), s0) !== 0) { m.sh(a + 2134, s0); return; }
      s0 = (s0 + 1) | 0;
    } while (!(((m.lh(a + 2134) + 1) | 0) < s0));
  });
  // ---- 800F89F4(a): the area holding the actor among the room's areas lbu(+4) .. lbu(+5) of the table at 800A8CC0,
  //      into +2132 and +2134. Lead-in: the table pointer is loaded before the stack prologue (hook 89F4, not 89FC).
  P(0x800F89F4, (m, a) => {
    let s0 = m.lbu(m.lw(0x800A8CC0) + 4);
    if (m.lbu(m.lw(0x800A8CC0) + 5) < s0) return;
    do {
      if (m.call(0x800835C8, m.lw(a + 408), m.lw(a + 416), s0) !== 0) { m.sh(a + 2132, s0); m.sh(a + 2134, s0); return; }
      s0 = (s0 + 1) | 0;
    } while (!(m.lbu(m.lw(0x800A8CC0) + 5) < s0));
  });
  // ---- 800F8A84(p, q): the first wall of the room list (800B63D8 count, 800B63DC segments x0 z0 x1 z1) that the move
  //      p -> q crosses from its back side (p not in front, q strictly in front, the ends on both sides of p-q), or -1
  const sgn0 = v => v === 0 ? -1 : sdiv(v, v < 0 ? (-v | 0) : v);
  P(0x800F8A84, (m, p, q) => {
    const n = m.lbu(0x800B63D8);
    let s = m.lw(0x800B63DC);
    for (let i = 0; i < n; i++, s = (s + 16) | 0) {
      const x0 = m.lw(s), z0 = m.lw(s + 4), x1 = m.lw(s + 8), z1 = m.lw(s + 12);
      const dx = (x1 - x0) | 0, dz = (z1 - z0) | 0;
      const cp = (Math.imul(dz, (m.lw(p) - x0) | 0) - Math.imul(dx, (m.lw(p + 8) - z0) | 0)) | 0;
      if (cp > 0) continue;
      const cq = (Math.imul(dz, (m.lw(q) - x0) | 0) - Math.imul(dx, (m.lw(q + 8) - z0) | 0)) | 0;
      if (Math.imul(sgn0(cp), sgn0(cq)) >= 0) continue;
      const px = m.lw(p), pz = m.lw(p + 8), ex = (m.lw(q) - px) | 0, ez = (m.lw(q + 8) - pz) | 0;
      const c0 = (Math.imul(ez, (x0 - px) | 0) - Math.imul(ex, (z0 - pz) | 0)) | 0;
      const c1 = (Math.imul(ez, (x1 - px) | 0) - Math.imul(ex, (z1 - pz) | 0)) | 0;
      if (Math.imul(c0 > 0 ? 1 : -1, c1 > 0 ? 1 : -1) < 0) return i;
    }
    return -1;
  });
  // ---- 800F8C54(a, k): does the probe 10 * k * (the facing unit at 100) from the actor cross a wall (8A84)?
  P(0x800F8C54, (m, a, k) => {
    const sp = m.push(48);
    m.call(E.rotv, a + 452, sp + 16, -100);
    const x = Math.imul(Math.imul(m.lw(sp + 16), 10), k), y = Math.imul(Math.imul(m.lw(sp + 20), 10), k),
      z = Math.imul(Math.imul(m.lw(sp + 24), 10), k);
    m.sw(sp + 16, (x + m.lw(a + 408)) | 0);
    m.sw(sp + 20, (y + m.lw(a + 412)) | 0);
    m.sw(sp + 24, (z + m.lw(a + 416)) | 0);
    const r = rc(m, 0x800F8A84, a + 408, sp + 16);
    m.pop(48);
    return r;
  });
  // ---- 800F8D30(rot, out, d): out = the rotation of (0, 0, 32 d) through the GTE (matrix from 80066320), / 32 rounded
  P(0x800F8D30, (m, rot, out, d) => {
    const sp = m.push(80);
    for (let i = 0; i < 32; i += 4) m.sw(sp + 16 + i, m.lw(0x80066320 + i));
    m.sh(sp + 48, 0); m.sh(sp + 50, 0); m.sh(sp + 52, d << 5);
    m.call(E.rotm, rot, sp + 16);
    m.call(E.setRot, sp + 16);
    m.call(E.setTrans, sp + 16);
    m.call(E.rotTrans, sp + 48, out, sp + 56);
    m.sh(sp + 48, (m.lw(out) >> 4) & 1);
    m.sh(sp + 50, (m.lw(out + 4) >> 4) & 1);
    m.sh(sp + 52, (m.lw(out + 8) >> 4) & 1);
    const x = m.lw(out), z = m.lw(out + 8);
    m.sw(out, x >> 5); m.sw(out + 8, z >> 5); m.sw(out + 4, m.lw(out + 4) >> 5);
    m.sw(out, (m.lw(out) + m.lh(sp + 48)) | 0);
    m.sw(out + 4, (m.lw(out + 4) + m.lh(sp + 50)) | 0);
    m.sw(out + 8, (m.lw(out + 8) + m.lh(sp + 52)) | 0);
    m.pop(80);
  });
  // ---- 800F8E78(a): push out of walls: four probes 600 out at yaw + 512 + 1024 i from +440 / +448; each that crosses
  //      a wall adds the facing unit at 100 to the push (+2172, +2180). The yaw is restored.
  P(0x800F8E78, (m, a) => {
    const sp = m.push(56);
    const s3 = m.lh(a + 454);
    m.sh(a + 454, (m.lhu(a + 454) + 512) & 4095);
    for (let i = 0; i < 4; i++) {
      rc(m, 0x800F8D30, a + 452, sp + 16, -600);
      m.sw(sp + 16, (m.lw(sp + 16) + m.lw(a + 440)) | 0);
      m.sw(sp + 24, (m.lw(sp + 24) + m.lw(a + 448)) | 0);
      if (rc(m, 0x800F8A84, a + 408, sp + 16) !== -1) {
        m.call(E.rotv, a + 452, sp + 16, 100);
        m.sw(a + 2172, (m.lw(a + 2172) + m.lw(sp + 16)) | 0);
        m.sw(a + 2180, (m.lw(a + 2180) + m.lw(sp + 24)) | 0);
      }
      m.sh(a + 454, (m.lhu(a + 454) + 1024) & 4095);
    }
    m.sh(a + 454, s3);
    m.pop(56);
  });
  // ---- 800F8F6C(a, k): probes at yaw + 1024 and yaw + 3072 (8C54): bit 0 = the first crosses a wall, bit 1 = the second
  P(0x800F8F6C, (m, a, k) => {
    const s2 = m.lhu(a + 454);
    m.sh(a + 454, (s2 + 1024) & 4095);
    const r0 = rc(m, 0x800F8C54, a, k);
    m.sh(a + 454, (m.lhu(a + 454) + 2048) & 4095);
    const r1 = rc(m, 0x800F8C54, a, k);
    let s0 = r0 !== -1 ? 1 : 0;
    if (r1 !== -1) s0 |= 2;
    m.sh(a + 454, s2);
    return s0;
  });
  // ---- 800F8FF4(a, k): is the player inside the actor's sector k (rays at yaw + 113 / 1017 / 34 / 339 and that minus
  //      226 / 2034 / 68 / 678, for k 0 / 1 / 2 / other)? 1 when left of the first and right of the second
  P(0x800F8FF4, (m, a, k) => {
    const sp = m.push(72);
    m.sh(sp + 52, 0); m.sh(sp + 48, 0);
    const y = m.lhu(a + 454);
    m.sh(sp + 50, y);
    m.sh(sp + 50, k === 0 ? y + 113 : k === 1 ? y + 1017 : k === 2 ? y + 34 : y + 339);
    m.call(E.rotv, sp + 48, sp + 32, 100);
    m.sw(sp + 32, (m.lw(sp + 32) + m.lw(a + 408)) | 0);
    m.sw(sp + 40, (m.lw(sp + 40) + m.lw(a + 416)) | 0);
    const b = m.lhu(sp + 50);
    m.sh(sp + 50, k === 0 ? b - 226 : k === 1 ? b - 2034 : k === 2 ? b - 68 : b - 678);
    m.call(E.rotv, sp + 48, sp + 16, 100);
    m.sw(sp + 16, (m.lw(sp + 16) + m.lw(a + 408)) | 0);
    m.sw(sp + 24, (m.lw(sp + 24) + m.lw(a + 416)) | 0);
    let r = 0;
    if (m.call(E.side, a + 408, sp + 32, m.lw(PX), m.lw(PZ)) > 0)
      r = m.call(E.side, a + 408, sp + 16, m.lw(PX), m.lw(PZ)) < 0 ? 1 : 0;
    m.pop(72);
    return r;
  });
  // ---- 800F9168(a, k): is the actor inside the player's view sector (rays from 800A8A40 at player yaw + 341 / 910,
  //      then that minus 682 / 1820, for k 0 / other)?
  const EYE = 0x800A8A40;
  P(0x800F9168, (m, a, k) => {
    const sp = m.push(72);
    m.sh(sp + 52, 0); m.sh(sp + 48, 0);
    m.sh(sp + 50, k !== 0 ? m.lhu(PYAW) + 910 : m.lhu(PYAW) + 341);
    m.call(E.rotv, sp + 48, sp + 32, 100);
    m.sw(sp + 32, (m.lw(sp + 32) + m.lw(EYE)) | 0);
    m.sw(sp + 40, (m.lw(sp + 40) + m.lw(EYE + 8)) | 0);
    m.sh(sp + 50, k === 0 ? m.lhu(sp + 50) - 682 : m.lhu(sp + 50) - 1820);
    m.call(E.rotv, sp + 48, sp + 16, 100);
    m.sw(sp + 16, (m.lw(sp + 16) + m.lw(EYE)) | 0);
    m.sw(sp + 24, (m.lw(sp + 24) + m.lw(EYE + 8)) | 0);
    let r = 0;
    if (m.call(E.side, EYE, sp + 32, m.lw(a + 408), m.lw(a + 416)) > 0)
      r = m.call(E.side, EYE, sp + 16, m.lw(a + 408), m.lw(a + 416)) < 0 ? 1 : 0;
    m.pop(72);
    return r;
  });
  // ---- 800F9294(a): 1 unless the player's yaw is within 1149 .. 2947 of the actor's (andi 0xFFFF on the difference)
  P(0x800F9294, (m, a) => {
    let d = (m.lh(PYAW) - m.lh(a + 454)) | 0;
    if (d < 0) d = -d;
    return ((d - 1149) & 0xFFFF) < 1799 ? 0 : 1;
  });
  // ---- 800F92C8(a, k, step, yo, [sp+16] free): turn toward a target (the player, or 10 k ahead of him at his yaw +
  //      yo) by step, halving the step on each failed try (1 or 2 tries, by actor slot ^ the frame counter at 800C0700).
  //      Unless free: needs the player inside sector 2 (8FF4) or not facing the actor (9294), else 0. Returns the step.
  const hv = s => (((s16(s) + (s16(s) < 0 ? 1 : 0)) >>> 0) >>> 1) | 0;   // sll/sra/srl/addu/srl: the halfword halved
  P(0x800F92C8, (m, a, k, step, yo, fl) => {
    if (fl === undefined) fl = m.lw(m.sp + 16);
    const sp = m.push(88);
    if (k === 0) {
      m.sw(sp + 24, m.lw(PX)); m.sw(sp + 28, m.lw(PY)); m.sw(sp + 32, m.lw(PZ));
    } else {
      m.sh(sp + 16, m.lhu(PROT));
      m.sh(sp + 18, (m.lhu(PYAW) + yo) & 4095);
      m.sh(sp + 20, m.lhu(PROT + 4));
      m.call(E.rotv, sp + 16, sp + 24, -100);
      const x = Math.imul(Math.imul(m.lw(sp + 24), 10), k), z = Math.imul(Math.imul(m.lw(sp + 32), 10), k);
      m.sw(sp + 24, x); m.sw(sp + 32, z);
      m.sw(sp + 24, (x + m.lw(PX)) | 0); m.sw(sp + 32, (z + m.lw(PZ)) | 0);
    }
    if (fl === 0 && rc(m, 0x800F8FF4, a, 2) !== 0 && rc(m, 0x800F9294, a) === 0) { m.pop(88); return 0; }
    const look = () => {
      m.call(E.rotv, a + 452, sp + 40, -100);
      m.sw(sp + 40, (m.lw(sp + 40) + m.lw(a + 408)) | 0);
      m.sw(sp + 48, (m.lw(sp + 48) + m.lw(a + 416)) | 0);
    };
    look();
    const s0 = (m.lbu(a + 788) ^ m.lw(0x800C0700)) & 1, s6 = m.lhu(a + 454);
    let s3 = s0, s2, v;
    if (m.call(E.side, a + 408, sp + 40, m.lw(sp + 24), m.lw(sp + 32)) >= 0) {
      s2 = step;
      if (s0 < 0) v = s6 + s2;
      else for (;;) {
        m.sh(a + 454, (m.lhu(a + 454) + step) & 4095);
        look();
        if (m.call(E.side, a + 408, sp + 40, m.lw(sp + 24), m.lw(sp + 32)) >= 0) { v = s6 + s2; break; }
        s2 = hv(s2);
        s3 = (s3 - 1) | 0;
        if (s16(s3) < 0) { v = s6 + s2; break; }
      }
    } else {
      s2 = -step | 0;
      if (s0 < 0) v = s6 + s2;
      else for (;;) {
        m.sh(a + 454, (m.lhu(a + 454) - step) & 4095);
        look();
        if (m.call(E.side, a + 408, sp + 40, m.lw(sp + 24), m.lw(sp + 32)) < 0) { v = s6 + s2; break; }
        s2 = hv(s2);
        s3 = (s3 - 1) | 0;
        if (s16(s3) < 0) { v = s6 + s2; break; }
      }
    }
    m.sh(a + 454, v & 4095);
    m.pop(88);
    return s16(s2);
  });
  // ---- 800F95A0(a, w): distance from the actor to wall w of the room list
  P(0x800F95A0, (m, a, w) => {
    const sp = m.push(56), s = (m.lw(0x800B63DC) + (w << 4)) | 0;
    m.sw(sp + 16, m.lw(s)); m.sw(sp + 24, m.lw(s + 4)); m.sw(sp + 32, m.lw(s + 8)); m.sw(sp + 40, m.lw(s + 12));
    const r = m.call(E.segdist, sp + 16, sp + 32, a + 408);
    m.pop(56);
    return r;
  });
  // ---- 800F95FC(a): side of the actor against the player's facing (the facing unit is not offset by his position)
  P(0x800F95FC, (m, a) => {
    const sp = m.push(48);
    m.call(E.rotv, PROT, sp + 16, -100);
    const r = m.call(E.side, PX, sp + 16, m.lw(a + 408), m.lw(a + 416));
    m.pop(48);
    return r;
  });
  // ---- 800F9650(a): side of the player against the actor's facing (the unit is not offset either)
  P(0x800F9650, (m, a) => {
    const sp = m.push(40);
    m.call(E.rotv, a + 452, sp + 16, -100);
    const r = m.call(E.side, a + 408, sp + 16, m.lw(PX), m.lw(PZ));
    m.pop(40);
    return r;
  });
  // ---- 800F969C(a, step, k, w): steer along walls: probes k ahead at yaw +- 1024 (8C54); one side blocked turns away
  //      from it by step; both or neither: within 1000 of wall w, turn by the player's side (nearer than 3000) or a coin
  P(0x800F969C, (m, a, step, k, w) => {
    const s2 = m.lhu(a + 454);
    m.sh(a + 454, (s2 + 1024) & 4095);
    const r0 = rc(m, 0x800F8C54, a, k);
    m.sh(a + 454, (s2 - 1024) & 4095);
    const r1 = rc(m, 0x800F8C54, a, k);
    m.sh(a + 454, s2);
    let v;
    if (r0 === -1 && r1 !== -1) v = s2 + step;
    else if (r0 !== -1 && r1 === -1) v = s2 - step;
    else {
      if (!(rc(m, 0x800F95A0, a, w) < 1001)) return 0;
      if (dist(m, a) < 3000) v = rc(m, 0x800F9650, a) > 0 ? s2 - step : s2 + step;
      else v = (m.call(E.rand) % 100) < 50 ? s2 - step : s2 + step;
    }
    m.sh(a + 454, v & 4095);
    return v & 4095;
  });
  // ---- 800F97E0(a): 1 when a wall lies between the actor and the player
  P(0x800F97E0, (m, a) => rc(m, 0x800F8A84, a + 408, PX) !== -1 ? 1 : 0);
  // ---- 800F980C(a, dir): every track's direction byte (+13) to dir and its frame (+16) to 0
  P(0x800F980C, (m, a, dir) => {
    const n = m.lw(a + 464);
    if (n <= 0) return (a + 468) | 0;
    for (let i = 0; i < n; i++) {
      m.sb(m.lw(a + 468 + i * 4) + 13, dir);
      m.sh(m.lw(a + 468 + i * 4) + 16, 0);
    }
    return 0;
  });
  // ---- 800F9850(a, x0, x1, z0, [sp+16] z1, [sp+20] h): is the actor hidden from the eye (800A8A40) by the block
  //      x0..x1 / z0..z1 of height h? x side: the sight line's height over the near x face against 800A8A44 + h;
  //      z side: the same against 800A8A24 + 1800 (the code reads 8A24 there, not 8A44). 1 = hidden
  P(0x800F9850, (m, a, x0, x1, z0, z1, h) => {
    if (z1 === undefined) { z1 = m.lw(m.sp + 16); h = m.lw(m.sp + 20); }
    const t1 = (h + m.lw(0x800A8A44)) | 0, ex = m.lw(EYE);
    let d, n;
    if (ex < x0) { d = (x0 - ex) | 0; n = (m.lw(a + 408) - ex) | 0; }
    else if (x1 < ex) { d = (ex - x1) | 0; n = (ex - m.lw(a + 408)) | 0; }
    if (d !== undefined && t1 < sdiv(Math.imul((m.lw(0x800A8A44) - m.lw(a + 412) + 1800) | 0, d), n)) return 0;
    const ez = m.lw(EYE + 8);
    if (ez < z0) { d = (z0 - ez) | 0; n = (m.lw(a + 416) - ez) | 0; }
    else if (z1 < ez) { d = (ez - z1) | 0; n = (ez - m.lw(a + 416)) | 0; }
    else return 1;
    return sdiv(Math.imul((m.lw(0x800A8A24) - m.lw(a + 412) + 1800) | 0, d), n) < t1 ? 1 : 0;
  });
  // ---- 800F9980(a): flag bit 1 (+800 & 2) = the actor is hidden: variant 2 within 2000 of the eye's x; variant 3
  //      behind the block 0..6100 / 2300..4100 of height 2450 (9850). Other variants leave it.
  P(0x800F9980, (m, a) => {
    const v = m.lw(a + 848);
    let on;
    if (v === 2) on = ((m.lw(a + 408) - m.lw(EYE) + 1999) >>> 0) < 3999;
    else if (v === 3) on = rc(m, 0x800F9850, a, 0, 6100, 2300, 4100, 2450) !== 0;
    else return;
    m.sw(a + F, on ? m.lw(a + F) | 2 : m.lw(a + F) & -3);
  });
  // ---- 800F9A2C(o, n): a bone callback: for n 1..20 add the word at (800AB828) + 872 to o +72; returns 0
  P(0x800F9A2C, (m, o, n) => {
    if (((n - 1) >>> 0) < 20) m.sh(o + 72, m.lhu(o + 72) + m.lhu(m.lw(0x800AB828) + 872));
    return 0;
  });
  // ---- 800F9A6C(a, k): the attack (8008566C with k passed through, then 80084D44) while the player state is 1 and
  //      800A3040 is 0
  P(0x800F9A6C, (m, a, k) => {
    if (m.lw(0x800B7F6C) !== 1 || m.lw(0x800A3040) !== 0) return;
    m.call(E.atk, a, k, 0);
    m.call(E.atk2, a);
  });
  // ---- 800F9AC0(a): variant 0, S+4 = 61, +856 and +872 cleared
  P(0x800F9AC0, (m, a) => {
    const S = SC(m);
    m.sw(a + 848, 0); m.sh(S + 4, 61); m.sw(a + 856, 0); m.sw(a + 872, 0);
  });
  // ---- 800F9AE0(a): state 1, clip 1
  P(0x800F9AE0, (m, a) => { m.sh(a + 792, 1); rc(m, 0x800F86D0, a, 1, 16); });
  // ---- 800F9B0C(a, t): state 2 (walk), clip 2 blended over t; +856 bit 0 cleared; +860 = a random turn
  //      ((rand % 120) << 12) / 360 - 682
  P(0x800F9B0C, (m, a, t) => {
    m.sh(a + 792, 2);
    rc(m, 0x800F86D0, a, 2, t);
    m.sw(a + 856, m.lw(a + 856) & -2);
    const r = m.call(E.rand);
    m.sw(a + 860, ((((r % 120) << 12) / 360) | 0) - 682);
  });
  // ---- 800F9BB0(a): state 4, clip 2; +860 = +-600 by the side of the player's facing (95FC); +864 = 0, +856 bit 2 cleared
  P(0x800F9BB0, (m, a) => {
    m.sh(a + 792, 4);
    m.sw(a + 860, rc(m, 0x800F95FC, a) >= 0 ? 600 : -600);
    rc(m, 0x800F86D0, a, 2, 16);
    m.sw(a + 864, 0);
    m.sw(a + 856, m.lw(a + 856) & -5);
  });
  // ---- 800F9C10(a): state 5, clip 19, +864 = the yaw
  P(0x800F9C10, (m, a) => {
    const y = m.lh(a + 454);
    m.sh(a + 792, 5);
    m.sw(a + 864, y);
    rc(m, 0x800F86D0, a, 19, 16);
  });
  // ---- 800F9C44(a): face the player's yaw + 824 + rand % 400; if the probe 2 ahead is clear, state 5 (9C10) and 1,
  //      else the yaw back and 0
  P(0x800F9C44, (m, a) => {
    const s1 = m.lh(a + 454);
    const r = m.call(E.rand);
    m.sh(a + 454, (m.lhu(PYAW) + (r % 400) + 824) & 4095);
    if (rc(m, 0x800F8C54, a, 2) !== -1) { m.sh(a + 454, s1); return 0; }
    rc(m, 0x800F9C10, a);
    return 1;
  });
  // ---- 800F9CF0(a): state 6, clip 20, +864 = the yaw
  P(0x800F9CF0, (m, a) => {
    m.sh(a + 792, 6);
    rc(m, 0x800F86D0, a, 20, 16);
    m.sw(a + 864, m.lh(a + 454));
  });
  // ---- 800F9D30(a): face the player's yaw - 1224 + rand % 400; clear probe -> state 6 (9CF0) and 1, else 0
  P(0x800F9D30, (m, a) => {
    const s1 = m.lh(a + 454);
    const r = m.call(E.rand);
    m.sh(a + 454, (m.lhu(PYAW) + (r % 400) - 1224) & 4095);
    if (rc(m, 0x800F8C54, a, 2) !== -1) { m.sh(a + 454, s1); return 0; }
    rc(m, 0x800F9CF0, a);
    return 1;
  });
  // ---- 800F9DDC(a): state 5 or 6 by a coin (rand % 100 < 50)
  P(0x800F9DDC, (m, a) => {
    if ((m.call(E.rand) % 100) < 50) rc(m, 0x800F9C10, a); else rc(m, 0x800F9CF0, a);
  });
  // ---- 800F9E58(a): state 7, clip 3; +868 = 0, +856 bits 1-2 cleared, sound 4, S+0 = 6
  P(0x800F9E58, (m, a) => {
    m.sh(a + 792, 7);
    rc(m, 0x800F86D0, a, 3, 16);
    const v = m.lw(a + 856);
    m.sw(a + 868, 0);
    m.sw(a + 856, v & -7);
    m.call(E.snd, a, 4);
    m.sh(SC(m), 6);
  });
  // ---- 800F9EBC(a): state 8, clip 23, S+36 = 0
  P(0x800F9EBC, (m, a) => {
    rc(m, 0x800F86D0, a, 23, 16);
    const S = SC(m);
    m.sh(a + 792, 8);
    m.sw(S + 36, 0);
  });
  // ---- 800F9EFC(a): state 14, clip 16 (+856 bit 3) or 15
  P(0x800F9EFC, (m, a) => {
    m.sh(a + 792, 14);
    rc(m, 0x800F86D0, a, (m.lw(a + 856) & 8) ? 16 : 15, 16);
  });
  // ---- 800F9F38(a): state 16: rand bit 10 picks clip 18 / 22 (+856 bit 4 cleared) or 17 / 21 (bit 4 set), by +856
  //      bit 3; +860 = the clip, +864 = rand % 4
  P(0x800F9F38, (m, a) => {
    m.sh(a + 792, 16);
    const r = m.call(E.rand), v1 = m.lw(a + 856);
    let k, v;
    if (r & 1024) { k = (v1 & 8) ? 18 : 22; v = v1 & -17; }
    else { k = (v1 & 8) ? 17 : 21; v = v1 | 16; }
    m.sw(a + 856, v);
    m.sw(a + 860, k);
    rc(m, 0x800F86D0, a, k, 16);
    m.sw(a + 864, m.call(E.rand) % 4);
  });
  // ---- 800F9FEC(a): death: tracks reset (980C, not variant 1), state 15, flags | 6 | 0x8000 (ori zero-extends),
  //      sound 12, +868 = 0, +804 = -1, looping sound stopped
  P(0x800F9FEC, (m, a) => {
    if (m.lw(a + 848) !== 1) rc(m, 0x800F980C, a, 0);
    m.sh(a + 792, 15);
    const v = m.lw(a + F) | 6;
    m.sw(a + F, v);
    m.sw(a + F, v | 0x8000);
    m.call(E.snd, a, 12);
    m.sw(a + 868, 0);
    m.sh(a + 804, -1);
    rc(m, 0x800F8688, a);
  });
  // ---- 800FA060(a): state 17 (gone): every part byte cleared, +790 = 2; variant 1 hides its sprite (S+14 > 0:
  //      sprite flags = 1, S+14 = -1); the shadow's +212 = 1
  P(0x800FA060, (m, a) => {
    for (let i = 0; i < m.lbu(a + 40); i++) m.sb(a + i, 0);
    const v = m.lw(a + 848);
    m.sh(a + 792, 17);
    m.sh(a + 790, 2);
    if (v === 1) {
      const S = SC(m), k = m.lh(S + 14);
      if (k > 0) { m.sh(spr(k) + 28, v); m.sh(S + 14, -1); }
    }
    m.sh(m.lw(a + 2236) + 212, 1);
  });
  // ---- 800FA0F4(a): state 18, clip 2; +860 = ((rand % 30) << 12) / 360 - 170; S+0 = 5
  P(0x800FA0F4, (m, a) => {
    m.sh(a + 792, 18);
    rc(m, 0x800F86D0, a, 2, 16);
    const r = m.call(E.rand);
    m.sw(a + 860, ((((r % 30) << 12) / 360) | 0) - 170);
    m.sh(SC(m), 5);
  });
  // ---- 800FA19C(a): state 19, the variant-1 swoop: clip 0, hidden (+0 = 0, shadow +212 = 1), variant 1, raised
  //      1000 + rand % 200, a sprite (S+14), +864 = a random yaw, +868 = 3000, S+2 = rand % 75, +2196 = 0
  P(0x800FA19C, (m, a) => {
    rc(m, 0x800F86D0, a, 0, 16);
    const sh = m.lw(a + 2236);
    m.sb(a, 0);
    m.sh(sh + 212, 1);
    m.sh(a + 792, 19);
    let r = m.call(E.rand);
    m.sw(a + 848, 1);
    m.sw(a + 412, (m.lw(a + 412) - 1000 - (r % 200)) | 0);
    const i = rc(m, 0x800F8004);
    m.sh(SC(m) + 14, i);
    r = m.call(E.rand);
    m.sw(a + 864, (r >> 2) & 4095);
    m.sw(a + 868, 3000);
    r = m.call(E.rand);
    m.sh(SC(m) + 2, r % 75);
    m.sw(a + 2196, 0);
  });
  // ---- 800FA2A4(a): state 20, S+2 = 8
  P(0x800FA2A4, (m, a) => { m.sh(a + 792, 20); m.sh(SC(m) + 2, 8); });
  // ---- 800FA2C0(a): state 22, +860 = 0, clip 1 (variant 2) or 0
  P(0x800FA2C0, (m, a) => {
    const v = m.lw(a + 848);
    m.sh(a + 792, 22);
    m.sw(a + 860, 0);
    rc(m, 0x800F86D0, a, v === 2 ? 1 : 0, 16);
  });
  // ---- 800FA300(a): state 23, clip 10; part bytes 1.. set to 1, S+8 = 0, +2228 = 1, flags | 2
  P(0x800FA300, (m, a) => {
    m.sh(a + 792, 23);
    rc(m, 0x800F86D0, a, 10, 16);
    for (let i = 1; i < m.lbu(a + 40); i++) m.sb(a + i, 1);
    m.sh(SC(m) + 8, 0);
    m.sw(a + 2228, 1);
    m.sw(a + F, m.lw(a + F) | 2);
  });
  // ---- 800FA38C(a): state 22, variant 3
  P(0x800FA38C, (m, a) => { m.sh(a + 792, 22); m.sw(a + 848, 3); });
  // ---- 800FA3A0(a): reset for a (re)spawn: scale 4096, state / mode 0, variant 0 (9AC0), flags & 0xFFFE7FF8, clip 0,
  //      +798 = 800832D0(a, 2), 80074300; parts shown and the shadow on except on stage 5 (shadow off)
  P(0x800FA3A0, (m, a) => {
    m.sw(a + 376, 4096); m.sw(a + 372, 4096); m.sw(a + 368, 4096);
    m.sh(a + 792, 0); m.sh(a + 790, 0);
    rc(m, 0x800F9AC0, a);
    m.sw(a + F, m.lw(a + F) & 0xFFFE7FF8);
    rc(m, 0x800F86D0, a, 0, 16);
    m.sh(a + 798, 4);
    const v = m.call(E.stat, a, 2);
    m.sh(a + 798, v);
    m.call(0x80074300, a);
    if (m.lw(STAGE) !== 5) {
      for (let i = 0; i < m.lbu(a + 40); i++) m.sb(a + i, 1);
      m.sh(m.lw(a + 2236) + 212, 0);
    } else m.sh(m.lw(a + 2236) + 212, 1);
    m.sh(a + 790, 0);
    m.sw(a + 2228, 0);
  });
  // ---- 800FA484(a): respawn: up to 4 tries of a random z from the record's table at 800FE408 (5 entries) and
  //      x = +-3000 (rand bit 11, facing 3072 / 1024); a try needs z 8000+ from the eye and no actor (slots 0..6
  //      but this one) within 3800 in z and 2500 in x. The scan tests THIS actor's +789 == 30 and +1, not the other
  //      actor's (read as the code does). Found: placed, reset (A3A0), state 24, clip 2
  P(0x800FA484, (m, a) => {
    let s2 = 0, s0 = 0, x = 0;
    for (; s2 < 4; s2++) {
      s0 = m.lh(A(0x800FE408) + (m.call(E.rand) % 5) * 2);
      if (m.call(E.rand) & 2048) { x = -3000; m.sh(a + 454, 3072); } else { x = 3000; m.sh(a + 454, 1024); }
      let d = (s0 - m.lw(EYE + 8)) | 0;
      if (d < 0) d = -d;
      if (d < 8000) continue;
      const me = m.lbu(a + 788);
      let o = m.lw(0x800AB820), k = 0;
      for (; k < 7; k++, o = (o + 2244) | 0) {
        if (k === me || m.lbu(a + 789) !== 30 || m.lbu(a + 1) === 0) continue;
        let e = (m.lw(o + 416) - s0) | 0;
        if (e < 0) e = -e;
        if (!(e < 3800)) continue;
        e = (m.lw(o + 408) - x) | 0;
        if (e < 0) e = -e;
        if (e < 2500) break;
      }
      if (k === 7) break;
    }
    if (s2 === 4) return;
    m.sw(a + 408, x);
    m.sw(a + 416, s0);
    rc(m, 0x800FA3A0, a);
    m.sh(a + 792, 24);
    rc(m, 0x800F86D0, a, 2, 16);
  });
  // ---- 800FA648(a): clip 24, state 9
  P(0x800FA648, (m, a) => { rc(m, 0x800F86D0, a, 24, 16); m.sh(a + 792, 9); });
  // ---- 800FA67C(a): waiting to come back (every 4th frame by +868): with the eye's z in 92981..103529 at a random
  //      point of the line x 9217 + r, z 98530 - 1471 r / 2194 (r = rand % 2194), y -3300, reset, +856 | 1024; else
  //      70..79 units out at the player's yaw - 1024 + 0..2047, 500 above his y, only past z 84999, and only when a
  //      probe in one of four turns meets a wall and the player sees the spot (8A84): facing back (+2048), reset.
  //      Either way: flags | 0x8000, 8007FDEC, the area (89F4), the budget at 800FE676 minus 1
  P(0x800FA67C, (m, a) => {
    const v = (m.lw(a + 868) + 1) | 0;
    m.sw(a + 868, v);
    if (v & 3) return;
    if (((m.lw(EYE + 8) + 0xFFFE94CB) >>> 0) < 10549) {
      const r = m.call(E.rand) % 2194;
      m.sw(a + 412, -3300);
      m.sw(a + 408, r + 9217);
      m.sw(a + 416, 98530 - ((Math.imul(r, 1471) / 2194) | 0));
      rc(m, 0x800FA3A0, a);
      m.sw(a + 856, m.lw(a + 856) | 1024);
    } else {
      const sp = m.push(56);
      m.sh(a + 456, 0); m.sh(a + 452, 0);
      let r = m.call(E.rand);
      m.sh(a + 454, (m.lhu(PYAW) + ((r >> 2) & 2047) - 1024) & 4095);
      m.call(E.rotv, a + 452, sp + 16, -100);
      r = m.call(E.rand);
      const k = (r % 10) + 70;
      m.sw(a + 408, (Math.imul(m.lw(sp + 16), k) + m.lw(PX)) | 0);
      m.sw(a + 412, (m.lw(PY) - 500) | 0);
      const s3 = m.lh(a + 454), z = (Math.imul(m.lw(sp + 24), k) + m.lw(PZ)) | 0;
      m.sw(a + 416, z);
      m.pop(56);
      if (!(84999 < z)) return;
      let i = 0;
      for (; i < 4; i++) {
        if (rc(m, 0x800F8C54, a, 1) !== -1) break;
        m.sh(a + 454, (m.lhu(a + 454) + 1024) & 4095);
      }
      if (i === 4) return;
      if (rc(m, 0x800F8A84, PX, a + 408) !== -1) return;
      m.sh(a + 454, (s3 + 2048) & 4095);
      rc(m, 0x800FA3A0, a);
    }
    m.sw(a + F, m.lw(a + F) | 0x8000);
    m.call(0x8007FDEC, a);
    rc(m, 0x800F89F4, a);
    const b = A(0x800FE674);
    m.sh(b + 2, m.lhu(b + 2) - 1);
  });
  // ---- 800FA904(a): coming back on stage 5 (every 4th frame by +868): a bearing from the player's yaw (rand bit 7:
  //      rand % 1800 - 900, else rand >> 2), 30..49 units out when the bearing is in 900..3196, else 80..83; only
  //      up to z 84999 and where the player sees it (8A84); height from the table (8764); facing the player +-624
  //      (in front) or away (+2048); reset, the bone callback 9A2C in +2196, 88B8, area, 8007FDEC, budget 800FE674 - 1
  P(0x800FA904, (m, a) => {
    const v = (m.lw(a + 868) + 1) | 0;
    m.sw(a + 868, v);
    if (v & 3) return;
    const sp = m.push(56);
    m.sh(sp + 20, 0); m.sh(sp + 16, 0);
    const s1 = ((m.call(E.rand) & 128) ? (m.call(E.rand) % 1800) - 900 : m.call(E.rand) >> 2) & 4095;
    m.sh(sp + 18, (m.lhu(PYAW) + s1) & 4095);
    m.call(E.rotv, sp + 16, sp + 24, -100);
    const front = ((s1 - 900) >>> 0) < 2297;
    const k = front ? (m.call(E.rand) % 20) + 30 : (m.call(E.rand) % 4) + 80;
    const x = Math.imul(m.lw(sp + 24), k), z = Math.imul(m.lw(sp + 32), k);
    m.sw(sp + 28, m.lw(PY));
    m.sw(sp + 24, (x + m.lw(PX)) | 0);
    const zz = (z + m.lw(PZ)) | 0;
    m.sw(sp + 32, zz);
    if (84999 < zz || rc(m, 0x800F8A84, PX, sp + 24) !== -1) { m.pop(56); return; }
    m.sw(a + 408, m.lw(sp + 24));
    rc(m, 0x800F8764, a, m.lw(sp + 32));
    m.sw(a + 416, m.lw(sp + 32));
    let y;
    if (front) {
      const d = (m.lh(sp + 18) - m.lh(PYAW)) & 4095;
      y = d < 2048 ? m.lhu(sp + 18) - 624 : m.lhu(sp + 18) + 624;
    } else y = m.lhu(sp + 18) + 2048;
    m.sh(a + 454, y & 4095);
    m.pop(56);
    rc(m, 0x800FA3A0, a);
    m.sw(a + 2196, A(0x800F9A2C));
    rc(m, 0x800F88B8, a);
    rc(m, 0x800F89F4, a);
    m.call(0x8007FDEC, a);
    m.sh(A(0x800FE674), m.lhu(A(0x800FE674)) - 1);
  });
  // ---- 800FAB78(a): may act (1): on stage 5, with 800B4058 < -115, flag bit 6, the player in sector 1 (8FF4), or
  //      800635D0 set with 8006356C >= 0 and 80063570 >= 0
  P(0x800FAB78, (m, a) => {
    if (m.lw(STAGE) === 5 || m.lw(0x800B4058) < -115) return 1;
    if (m.lw(a + F) & 64) return 1;
    if (rc(m, 0x800F8FF4, a, 1) !== 0) return 1;
    if (m.lbu(0x800635D0) === 0 || m.lw(0x8006356C) < 0) return 0;
    return m.lw(0x80063570) >= 0 ? 1 : 0;
  });
  // ---- 800FAC1C(a): nearer than the variant's range (table 800FE414, unsigned)
  P(0x800FAC1C, (m, a) => (dist(m, a) < (m.lw((A(0x800FE414) + m.lw(a + 848) * 4) | 0) >>> 0)) ? 1 : 0);
  // ---- 800FAC40(a): the attack choice, only with flag bit 6 (else +856 bit 0 cleared, 0): no wall to the player
  //      (97E0), the player in sector 0 (8FF4), and nearer than 2201 or +856 bit 0 clear. Then +856 | 1 and
  //      rand % 100: 10..49 state 3; else a second roll < 50 -> 9DDC (state 5 / 6). Returns 1 once past the tests
  P(0x800FAC40, (m, a) => {
    if (!(m.lw(a + F) & 64)) { m.sw(a + 856, m.lw(a + 856) & -2); return 0; }
    if (rc(m, 0x800F97E0, a) !== 0) return 0;
    if (rc(m, 0x800F8FF4, a, 0) === 0) return 0;
    if (!(dist(m, a) < 2201) && (m.lw(a + 856) & 1)) return 0;
    m.sw(a + 856, m.lw(a + 856) | 1);
    const v = m.call(E.rand) % 100;
    if (v >= 10 && v < 50) { m.sh(a + 792, 3); return 1; }
    if ((m.call(E.rand) % 100) < 50) rc(m, 0x800F9DDC, a);
    return 1;
  });
  // ---- 800FAD90(a): the hit. Ignored with +856 bit 5 (+804 = -1) or in mode 3. Sound 11, flag bit 15 cleared;
  //      the damage of each hit part (+816..) comes off +798 (not for variant 1 or state 21: +798 = -1) and adds up;
  //      a part of kind 7..10 (+922 + 92 * part) marks a weak spot. Then 80081E94; states 16 and 9 stop there.
  //      Dead (+798 <= 0): mode 3; variant 1 drops its sprite, A300 (+856 bit 10) or A060, S+6 = (rand % 30) * 4,
  //      sound 12, flags | 2, 8008063C(a, 0), sound stopped; variant 2: state 12 + clip 9 / 10, 8008063C, sound stopped;
  //      else states 12 / 13 keep their clip, state 11 under 41 damage -> 13, others -> 12 (clips 9 / 10 by 9294),
  //      8008063C(a, +2128 when +856 bit 11, else 0). Alive: variant 1 S+2 = 151; variants 2 / 3 and pick 3 push
  //      +872 = +-384; else the pick from the table by damage (800FE420 / 428 / 430) gives state and clip from
  //      800FE438 (a weak spot flips the side), +856 bit 3 = the side
  P(0x800FAD90, (m, a) => {
    if (m.lw(a + 856) & 32) { m.sh(a + 804, -1); return; }
    if (m.lh(a + 790) === 3) return;
    m.call(E.snd, a, 11);
    let s0 = 0, s3 = 0;
    m.sw(a + F, m.lw(a + F) & 0xFFFF7FFF);
    if (m.lw(a + 848) === 1 || m.lh(a + 792) === 21) m.sh(a + 798, -1);
    else {
      const n = m.lh(a + 804);
      for (let i = 0; i <= n; i++) {
        const h = m.lhu(a + 816 + i * 2);
        m.sh(a + 798, m.lhu(a + 798) - h);
        s0 = (s0 + m.lh(a + 816 + i * 2)) | 0;
        const k = m.lh(a + m.lbu(a + i + 806) * 92 + 922);
        if (k === 7 || k === 9 || k === 8 || k === 10) s3 = 1;
      }
    }
    m.sh(a + 804, -1);
    m.call(E.hitFx, a);
    const st = m.lh(a + 792);
    if (st === 16 || st === 9) return;
    const fc = () => rc(m, 0x800F9294, a) !== 0 ? 9 : 10;
    if (!(m.lh(a + 798) > 0)) {
      const v = m.lw(a + 848);
      m.sh(a + 790, 3);
      if (v === 1) {
        const S = SC(m), k = m.lh(S + 14);
        if (k > 0) { m.sh(spr(k) + 28, v); m.sh(S + 14, -1); }
        if (m.lw(a + 856) & 1024) rc(m, 0x800FA300, a); else rc(m, 0x800FA060, a);
        const r = m.call(E.rand);
        m.sh(SC(m) + 6, (r % 30) * 4);
        m.call(E.snd, a, 12);
        m.sw(a + F, m.lw(a + F) | 2);
        m.call(E.die, a, 0);
        rc(m, 0x800F8688, a);
        return;
      }
      const s = m.lhu(a + 792);
      if (!(((s - 12) >>> 0) < 2)) {
        if (v === 2) {
          m.sh(a + 792, 12);
          m.call(E.die, a, 0);
          rc(m, 0x800F86D0, a, fc(), 16);
          rc(m, 0x800F8688, a);
          return;
        }
        m.sh(a + 792, s16(s) === 11 && s0 < 41 ? 13 : 12);
        rc(m, 0x800F86D0, a, fc(), 16);
      }
      if (m.lw(a + 856) & 2048) m.call(E.die, a, m.lh(a + 2128)); else m.call(E.die, a, 0);
      return;
    }
    const v = m.lw(a + 848);
    if (v === 1) { m.sh(SC(m) + 2, 151); return; }
    let s1 = 3;
    if (!(((v - 2) >>> 0) < 2)) {
      let t = s0 < 41 ? A(0x800FE420) : s0 < 121 ? A(0x800FE428) : A(0x800FE430);
      s1 = 0;
      let r = m.call(E.rand) % 100;
      for (;;) {
        const q = m.lh(t);
        if (r < q) break;
        r = (r - q) | 0;
        s1++; t = (t + 2) >>> 0;
      }
    }
    let side = rc(m, 0x800F9294, a);
    if (s3 !== 0 && s1 !== 0) side ^= 1;
    if (s1 === 3) { m.sw(a + 872, side === 0 ? -384 : 384); return; }
    const e = (A(0x800FE438) + s1 * 6) >>> 0;
    m.sh(a + 792, m.lhu(e));
    if (side === 0) { rc(m, 0x800F86D0, a, m.lh(e + 2), 16); m.sw(a + 856, m.lw(a + 856) & -9); }
    else { rc(m, 0x800F86D0, a, m.lh(e + 4), 16); m.sw(a + 856, m.lw(a + 856) | 8); }
  });
  // ---- 800FB268(a): state 0 (placed, waiting): 8008063C(a, +2128) with 80063BE0 kept. Stage 17 room 0: story
  //      bit 116 clear -> hidden once (flag 0x8000, parts off, shadow off, hp kept in S+16, +798 = -1, +856 bit 12);
  //      set -> shown again (hp back). Stage 2 room 16: bit 114 set and 800B87C8 = 0 -> respawn (A484), else
  //      nothing. Stage 10 room 3 inside x -649..6499, z 1351..4599 -> A38C. Stage 17 below y -3000: bit 172 clear
  //      -> variant 2, the spot in S+24 / S+28, state 21, clip 2, shadow off. Stage 5 past z 84999 -> the swoop
  //      (A19C). Else walk (AB78 -> 9B0C) or idle (AC1C -> 9AE0); on stage 5 also +2224 = 0, +856 bit 9 cleared,
  //      parts 1.. shown, shadow on, 8007FDEC, +2208..2216 = 0
  P(0x800FB268, (m, a) => {
    const keep = m.lw(0x80063BE0);
    m.call(E.die, a, m.lh(a + 2128));
    m.sw(0x80063BE0, keep);
    const stage = () => m.lw(STAGE), room = () => m.lw(ROOM);
    if (stage() === 17 && room() === 0) {
      if (m.call(E.bit, BITS, 116) === 0) {
        if (m.lw(a + 856) & 4096) return;
        m.sw(a + F, m.lw(a + F) | 0x8000);
        for (let i = 0; i < m.lbu(a + 40); i++) m.sb(a + i, 0);
        m.sh(m.lw(a + 2236) + 212, 1);
        m.sh(SC(m) + 16, m.lhu(a + 798));
        m.sh(a + 798, -1);
        m.sw(a + 856, m.lw(a + 856) | 4096);
        return;
      }
      if (m.lw(a + 856) & 4096) {
        m.sw(a + F, m.lw(a + F) & 0xFFFF7FFF);
        for (let i = 0; i < m.lbu(a + 40); i++) m.sb(a + i, 1);
        m.sh(m.lw(a + 2236) + 212, 0);
        m.sh(a + 798, m.lhu(SC(m) + 16));
        m.sw(a + 856, m.lw(a + 856) & -4097);
      }
    }
    if (stage() === 2 && room() === 16) {
      if (m.call(E.bit, BITS, 114) === 0 || m.lw(0x800B87C8) !== 0) return;
      rc(m, 0x800FA484, a);
      return;
    }
    if (stage() === 10 && room() === 3) {
      const x = m.lw(a + 408), z = m.lw(a + 416);
      if (!(x < -649) && x < 6500 && !(z < 1351) && z < 4600) { rc(m, 0x800FA38C, a); return; }
    }
    if (stage() === 17) {
      if (m.lw(a + 412) < -3000) {
        if (m.call(E.bit, BITS, 172) !== 0) return;
        const S = SC(m);
        m.sw(a + 848, 2);
        m.sw(S + 24, m.lw(a + 408));
        m.sw(S + 28, m.lw(a + 416));
        m.sh(a + 792, 21);
        rc(m, 0x800F86D0, a, 2, 16);
        m.sh(m.lw(a + 2236) + 212, 1);
        return;
      }
    } else if (stage() === 5 && 84999 < m.lw(a + 416)) { rc(m, 0x800FA19C, a); return; }
    if (rc(m, 0x800FAB78, a) !== 0) rc(m, 0x800F9B0C, a, 16);
    else if (rc(m, 0x800FAC1C, a) !== 0) rc(m, 0x800F9AE0, a);
    if (stage() !== 5) return;
    m.sw(a + 2224, 0);
    m.sw(a + 856, m.lw(a + 856) & -513);
    for (let i = 1; i < m.lbu(a + 40); i++) m.sb(a + i, 1);
    m.sh(m.lw(a + 2236) + 212, 0);
    m.call(0x8007FDEC, a);
    m.sw(a + 2216, 0); m.sw(a + 2212, 0); m.sw(a + 2208, 0);
  });
  // ---- 800FB620(a): state 1 (idle drift): walk when it may (AB78 -> 9B0C); stage 5 past z 90000 -> 9BB0. A wall 1
  //      ahead (8C54): both sides open or shut (8F6C 0 / 3) and within 1000 of it -> keep the last turn side (+856
  //      bit 6, side in bit 7) or a coin; one side shut -> turn 32 away; the facing x 80 is the push (+2172), foot
  //      sound on clip track 1 key 1
  P(0x800FB620, (m, a) => {
    if (rc(m, 0x800FAB78, a) !== 0) { rc(m, 0x800F9B0C, a, 16); return; }
    if (m.lw(STAGE) === 5 && 90000 < m.lw(a + 416)) { rc(m, 0x800F9BB0, a); return; }
    const left = () => { m.sh(a + 454, (m.lhu(a + 454) - 32) & 4095); m.sw(a + 856, m.lw(a + 856) | 192); };
    const right = () => { m.sh(a + 454, (m.lhu(a + 454) + 32) & 4095); m.sw(a + 856, (m.lw(a + 856) | 64) & -129); };
    const w = rc(m, 0x800F8C54, a, 1);
    if (w === -1) m.sw(a + 856, m.lw(a + 856) & -65);
    else {
      const v = rc(m, 0x800F8F6C, a, 1);
      if (v === 0 || v === 3) {
        if (rc(m, 0x800F95A0, a, w) < 1000) {
          const f = m.lw(a + 856);
          if (f & 64) { if (f & 128) left(); else right(); }
          else if ((m.call(E.rand) % 100) < 50) right(); else left();
        }
      } else if (v === 1) left(); else right();
    }
    m.call(E.rotv, a + 452, a + 2172, -80);
    if (rc(m, 0x800F8700, a, 1, 1) !== 0) m.call(E.foot, a, 1, 0);
  });
  // ---- 800FB7F8(a): state 2 (chase). Game mode 3 (800B7F6C) -> A0F4 only. AC40 (the attack pick) can take the frame.
  //      In range (+800 bit 6) and under 2200 with a clear line -> 9EBC (the lunge). The push speed: -160, -80 when a
  //      wall is near and 969C turns off it, -20 under 1401 when in range, -240 out of range; in range at 1401..2500
  //      with +43 bit 6 set the push is the CALLER's s1 (never set here: Ghidra's unaff_s1; the engine loop's value).
  //      Then the stuck test every other frame (slot parity vs 800C0700): moved 79 or less since the last check ->
  //      turn 64 to the side kept in +856 bit 7 (picked once by 9650, flipped under 2200); S+18 / S+20 = x, z
  P(0x800FB7F8, (m, a) => {
    let s1 = m.vm.r[17];
    const d = () => m.lw(a + 2152) >>> 0;
    if (m.lw(0x800B7F6C) === 3) rc(m, 0x800FA0F4, a);
    else if (rc(m, 0x800FAC40, a) === 0) {
      if ((m.lw(a + F) & 64) && d() < 2200 && rc(m, 0x800F9294, a) === 0 && rc(m, 0x800F8FF4, a, 0) !== 0) {
        rc(m, 0x800F9EBC, a);
        return;
      }
      if (!(d() < 2501) || !(m.lbu(a + 43) & 64)) {
        s1 = -160;
        const w = rc(m, 0x800F8C54, a, rc(m, 0x800F97E0, a) === 0 ? 1 : 2);
        if (w !== -1) { rc(m, 0x800F969C, a, 113, 1, w); s1 = -80; }
      }
      if (m.lw(a + F) & 64) {
        const v = d();
        if (v < 1401) { rc(m, 0x800F92C8, a, 0, 128, 0, 0); s1 = -20; }
        else {
          const odd = (m.lbu(a + 788) ^ m.lw(0x800C0700)) & 1;
          rc(m, 0x800F92C8, a, 0, v < 2801 ? (odd ? 256 : 128) : (odd ? 192 : 128), 0, 0);
        }
      } else {
        if (d() < 3000 || rc(m, 0x800F8FF4, a, 1) !== 0) {
          m.sh(a + 454, rc(m, 0x800F9650, a) > 0 ? m.lhu(a + 454) - 96 : m.lhu(a + 454) + 96);
          m.sh(a + 454, m.lhu(a + 454) & 4095);
        } else rc(m, 0x800F92C8, a, 8, 32, m.lw(a + 860), 0);
        s1 = -240;
      }
      m.call(E.rotv, a + 452, a + 2172, s1);
    }
    if (rc(m, 0x800F8700, a, 1, 1) !== 0) m.call(E.foot, a, 1, 0);
    if ((m.lw(a + F) & 64) && ((m.lw(0x800C0700) ^ m.lbu(a + 788)) & 1)) {
      const S = SC(m);
      const dx = (m.lw(a + 408) - m.lh(S + 18)) | 0, dz = (m.lw(a + 416) - m.lh(S + 20)) | 0;
      const r = m.call(0x8002AB6C, (Math.imul(dx, dx) + Math.imul(dz, dz)) | 0);
      if (((0 - r) | 0) < -79) m.sw(a + 856, m.lw(a + 856) & -65);
      else {
        if (!(m.lw(a + 856) & 64)) {
          m.sw(a + 856, rc(m, 0x800F9650, a) < 0 ? m.lw(a + 856) | 128 : m.lw(a + 856) & -129);
          if (d() < 2200) m.sw(a + 856, m.lw(a + 856) ^ 128);
          m.sw(a + 856, m.lw(a + 856) | 64);
        }
        if (m.lw(a + 856) & 128) { m.sh(a + 454, m.lhu(a + 454) + 64); m.sw(a + 856, m.lw(a + 856) & -129); }
        else { m.sh(a + 454, m.lhu(a + 454) - 64); m.sw(a + 856, m.lw(a + 856) | 128); }
        m.sh(a + 454, m.lhu(a + 454) & 4095);
      }
    }
    const S = SC(m);
    m.sh(S + 18, m.lhu(a + 408));
    m.sh(S + 20, m.lhu(a + 416));
  });
  // ---- 800FBC04: empty (jr ra)
  P(0x800FBC04, () => {});
  // ---- 800FBC0C(a): state 3 (close in): game mode 3 -> A0F4. 97E0 or out of range (+800 bit 6 clear) -> walk
  //      (9B0C 16). Facing (9294 = 0), under 2200, clear line -> 9EBC (lunge). Facing off -> 92C8(0, 32) and push 160;
  //      past 5999 with a clear line -> 9E58 (no push); else push 160
  P(0x800FBC0C, (m, a) => {
    if (m.lw(0x800B7F6C) === 3) rc(m, 0x800FA0F4, a);
    else if (rc(m, 0x800F97E0, a) !== 0 || !(m.lw(a + F) & 64)) rc(m, 0x800F9B0C, a, 16);
    else {
      if (rc(m, 0x800F9294, a) === 0 && dist(m, a) < 2200 && rc(m, 0x800F8FF4, a, 0) !== 0) { rc(m, 0x800F9EBC, a); return; }
      let push = true;
      if (rc(m, 0x800F9294, a) !== 0) rc(m, 0x800F92C8, a, 0, 32, 0, 0);
      else if (!(dist(m, a) < 6000) && rc(m, 0x800F8FF4, a, 0) !== 0) { rc(m, 0x800F9E58, a); push = false; }
      if (push) m.call(E.rotv, a + 452, a + 2172, -160);
    }
    if (rc(m, 0x800F8700, a, 1, 1) !== 0) m.call(E.foot, a, 1, 0);
  });
  // ---- 800FBD58: empty (jr ra)
  P(0x800FBD58, () => {});
  // ---- 800FBD60(a): state 4 (hold off): +864 counts frames (not in game mode 3): past 8 out of range or past 16 ->
  //      walk (9B0C 16). A wall 2 ahead (8C54) -> 969C turn, push 80; else 92C8 (6, 32, 0, 1) under 4400 or
  //      (4, 64, +860, 1), push 160. Under 2800 the push is 160 unless game mode 3. Under 2000 the push (+2172 / +2180)
  //      gets 300 away from 800A8A40 / 800A8A48 on each axis
  P(0x800FBD60, (m, a) => {
    let go = true;
    if (m.lw(0x800B7F6C) !== 3) {
      const n = (m.lw(a + 864) + 1) | 0;
      m.sw(a + 864, n);
      if ((n > 8 && !(m.lw(a + F) & 64)) || n > 16) { rc(m, 0x800F9B0C, a, 16); go = false; }
    }
    if (go) {
      let s1 = -160;
      const w = rc(m, 0x800F8C54, a, 2);
      if (w !== -1) { rc(m, 0x800F969C, a, 113, 1, w); s1 = -80; }
      else if (dist(m, a) < 4400) rc(m, 0x800F92C8, a, 6, 32, 0, 1);
      else rc(m, 0x800F92C8, a, 4, 64, m.lw(a + 860), 1);
      if (dist(m, a) < 2800 && m.lw(0x800B7F6C) !== 3) s1 = -160;
      m.call(E.rotv, a + 452, a + 2172, s1);
    }
    if (rc(m, 0x800F8700, a, 1, 1) !== 0) m.call(E.foot, a, 1, 0);
    if (dist(m, a) < 2000) {
      m.sw(a + 2172, m.lw(0x800A8A40) < m.lw(a + 408) ? m.lw(a + 2172) + 300 : m.lw(a + 2172) - 300);
      m.sw(a + 2180, m.lw(0x800A8A48) < m.lw(a + 416) ? m.lw(a + 2180) + 300 : m.lw(a + 2180) - 300);
    }
  });
  // ---- 800FBF44(a) / 800FC00C(a): states 6 and 5 (two copies of the same code): at the clip's end (track 1 key 1),
  //      in range with a clear line (8FF4 2) and facing -> clip 2, state 3; else walk (9B0C 16). No wall 1 ahead and
  //      past 2000 -> push 100
  const st56 = (m, a) => {
    if (rc(m, 0x800F8700, a, 1, 1) !== 0) {
      if (!(m.lw(a + F) & 64) || rc(m, 0x800F8FF4, a, 2) === 0 || rc(m, 0x800F9294, a) !== 0) rc(m, 0x800F9B0C, a, 16);
      else { rc(m, 0x800F86D0, a, 2, 16); m.sh(a + 792, 3); }
    }
    if (rc(m, 0x800F8C54, a, 1) === -1 && !(dist(m, a) < 2001)) m.call(E.rotv, a + 452, a + 2172, -100);
  };
  P(0x800FBF44, st56);
  P(0x800FC00C, st56);
  // ---- 800FC0D4(a): state 7 (the ranged attack); +868 is the phase. Phase 0 at the wind-up key (track 1 key 2):
  //      clip 4 (game mode 3, variant 2, or variant 3 under 5000) or 5, +856 bit 1, looping sound 3 for 48 frames.
  //      Phase 1 at the key: S+0 counts the shots down (at 0: clip 3, +2146 = 6, +856 bit 5; else phase stays 1). In
  //      range, facing, +800 bit 1 clear, variant 3 outside the box (9850), rand % 100 <= 30 (variant 1 or under
  //      6000) / 15 (under 10000) / 5 (signed dist), no 97E0 and a clear line (8FF4 3) -> 9A6C 8 and sound 5. Then
  //      the shot (8074). Phase 2+ at the key: leave by variant (1 -> A2A4, 2 / 3 -> A2C0, else 9BB0). Phase 2 first
  //      waits for the clip (track 1 +20 < +22), then 980C(-16), phase 3, +856 bit 5 cleared. Off the key in phase 1
  //      the shot fires on key 8
  P(0x800FC0D4, fr(40, (m, a) => {
    rc(m, 0x800F9980, a);
    if (m.lw(a + 868) === 2) {
      const t = m.lw(a + 472);
      if (!(m.lhu(t + 20) < m.lhu(t + 22))) return;
      rc(m, 0x800F980C, a, -16);
      m.sw(a + 868, (m.lw(a + 868) + 1) | 0);
      m.sw(a + 856, m.lw(a + 856) & -33);
      return;
    }
    if (rc(m, 0x800F8700, a, 1, 2) === 0) {
      if (m.lw(a + 868) !== 1) return;
      if (rc(m, 0x800F8700, a, 1, 8) !== 0) rc(m, 0x800F8074, a);
      return;
    }
    const ph = m.lw(a + 868);
    if (ph === 0) {
      const v = m.lw(a + 848);
      const clip = (m.lw(0x800B7F6C) === 3 || v === 2 || (v === 3 && dist(m, a) < 5000)) ? 4 : 5;
      rc(m, 0x800F86D0, a, clip, 2);
      m.sw(a + 856, m.lw(a + 856) | 2);
      rc(m, 0x800F8460, 3, 48, a);
    } else if (ph === 1) {
      const S = SC(m);
      const n = (m.lhu(S) - 1) & 0xFFFF;
      m.sh(S, n);
      if (s16(n) > 0) m.sw(a + 868, (m.lw(a + 868) - 1) | 0);
      else { rc(m, 0x800F86D0, a, 3, 2); m.sh(a + 2146, 6); m.sw(a + 856, m.lw(a + 856) | 32); }
      if (m.lw(0x800B7F6C) !== 3 && (m.lw(a + F) & 64) && rc(m, 0x800F9294, a) === 0) {
        const d = m.lw(a + 2152);
        const lim = (m.lw(a + 848) === 1 || d < 6000) ? 30 : d < 10000 ? 15 : 5;
        if (!(m.lw(a + F) & 2) && (m.lw(a + 848) !== 3 || rc(m, 0x800F9850, a, 0, 6100, 2300, 4100, 2850) === 0)
          && !(lim < m.call(E.rand) % 100) && rc(m, 0x800F97E0, a) === 0 && rc(m, 0x800F8FF4, a, 3) !== 0) {
          rc(m, 0x800F9A6C, a, 8);
          m.call(E.snd, a, 5);
        }
      }
      rc(m, 0x800F8074, a);
    } else {
      const v = m.lw(a + 848);
      if (v === 1) rc(m, 0x800FA2A4, a);
      else if (((v - 2) >>> 0) < 2) rc(m, 0x800FA2C0, a);
      else rc(m, 0x800F9BB0, a);
    }
    m.sw(a + 868, (m.lw(a + 868) + 1) | 0);
  }));
  // ---- 800FC41C(a): state 8 (the swipe): clip end (track 1 key 1) -> A648. Key 16, in range, under 2401 and the
  //      swing count S+36 at 1 -> 9A6C 6 and sound 8; else S+36 at 0 and key 18 -> sound 6. Each sound counts S+36 up
  P(0x800FC41C, (m, a) => {
    if (rc(m, 0x800F8700, a, 1, 1) !== 0) { rc(m, 0x800FA648, a); return; }
    let s;
    if (rc(m, 0x800F8700, a, 1, 16) !== 0) {
      if (!(m.lw(a + F) & 64) || !(dist(m, a) < 2401) || m.lw(SC(m) + 36) !== 1) return;
      rc(m, 0x800F9A6C, a, 6);
      s = 8;
    } else {
      if (m.lw(SC(m) + 36) !== 0 || rc(m, 0x800F8700, a, 1, 18) === 0) return;
      s = 6;
    }
    m.call(E.snd, a, s);
    const S = SC(m);
    m.sw(S + 36, (m.lw(S + 36) + 1) | 0);
  });
  // ---- 800FC528(a): state 9 (recoil): until the clip's end push 100 back; then hp 0 or less -> clip 9, state 12;
  //      else a coin: walk off (9BB0) or, with a clear line (8FF4 1), 9E58
  P(0x800FC528, (m, a) => {
    if (rc(m, 0x800F8700, a, 1, 1) === 0) { m.call(E.rotv, a + 452, a + 2172, 100); return; }
    if (!(m.lh(a + 798) > 0)) { rc(m, 0x800F86D0, a, 9, 16); m.sh(a + 792, 12); return; }
    if (m.call(E.rand) % 100 < 50 || rc(m, 0x800F8FF4, a, 1) === 0) rc(m, 0x800F9BB0, a);
    else rc(m, 0x800F9E58, a);
  });
  // ---- 800FC610(a): state 10: at the clip's end variant 2 / 3 -> A2C0, else walk (9B0C 16); then 9980 (hidden flag)
  P(0x800FC610, (m, a) => {
    if (rc(m, 0x800F8700, a, 1, 1) !== 0) {
      if (((m.lw(a + 848) - 2) >>> 0) < 2) rc(m, 0x800FA2C0, a);
      else rc(m, 0x800F9B0C, a, 16);
    }
    rc(m, 0x800F9980, a);
  });
  // ---- 800FC684(a): state 11: at the clip's end walk (9B0C 16)
  P(0x800FC684, (m, a) => { if (rc(m, 0x800F8700, a, 1, 1) !== 0) rc(m, 0x800F9B0C, a, 16); });
  // ---- 800FC6C8(a): state 12 (down): key 3 -> sound 9; key 2 -> hp 0 or less: die (9FEC); else rand bit 5 -> 9F38,
  //      else 9EFC (get up)
  P(0x800FC6C8, (m, a) => {
    if (rc(m, 0x800F8700, a, 1, 3) !== 0) m.call(E.snd, a, 9);
    if (rc(m, 0x800F8700, a, 1, 2) === 0) return;
    if (!(m.lh(a + 798) > 0)) rc(m, 0x800F9FEC, a);
    else if (m.call(E.rand) & 32) rc(m, 0x800F9F38, a);
    else rc(m, 0x800F9EFC, a);
  });
  // ---- 800FC770(a): state 13: key 3 -> sound 9; at the clip's end hp 0 or less -> 9FEC, else 9EFC
  P(0x800FC770, (m, a) => {
    if (rc(m, 0x800F8700, a, 1, 3) !== 0) m.call(E.snd, a, 9);
    if (rc(m, 0x800F8700, a, 1, 1) === 0) return;
    if (!(m.lh(a + 798) > 0)) rc(m, 0x800F9FEC, a);
    else rc(m, 0x800F9EFC, a);
  });
  // ---- 800FC7F4(a): state 14: key 2 -> walk (9B0C 16)
  P(0x800FC7F4, (m, a) => { if (rc(m, 0x800F8700, a, 1, 2) !== 0) rc(m, 0x800F9B0C, a, 16); });
  // ---- 800FC838(a): state 15 (dying): +372 above 65 drops by 64 and that is all. Phase +868 10 -> foot sound
  //      (13, 10). +860 counts frames: every even frame the parts blink (on when bit 1 is clear) and the shadow the
  //      other way. Phases 11..20 shed a particle (8298); from 21: shadow off, A060, S+6 = (rand % 30) * 4
  P(0x800FC838, (m, a) => {
    const g = m.lw(a + 372), V = opt.vapour === 'deflate';
    if (!(g < 66)) { if (V && !(((4096 - g) >> 6) & 1)) shed(m, a, xrand); m.sw(a + 372, (g - 64) | 0); return; }
    if (m.lw(a + 868) === 10) m.call(E.foot, a, 13, 10);
    const t = (m.lw(a + 860) + 1) | 0;
    m.sw(a + 860, t);
    if (!(t & 1)) {
      const k = (t & 2) === 0 ? 1 : 0;
      for (let i = 0; i < m.lbu(a + 40); i++) m.sb(a + i, k);
      m.sh(m.lw(a + 2236) + 212, k ^ 1);
    }
    const p = (m.lw(a + 868) + 1) | 0;
    m.sw(a + 868, p);
    if (V) { if (p <= 8 && !(p & 1)) shed(m, a, xrand); else if (p >= 11 && p < 21) for (let j = 0; j < 4; j++) m.call(E.rand); }
    else if (!(p < 11)) {
      if (p < 21) rc(m, 0x800F8298, a);
    }
    if (m.lw(a + 868) < 21) return;
    m.sh(m.lw(a + 2236) + 212, 1);
    rc(m, 0x800FA060, a);
    const r = m.call(E.rand);
    m.sh(SC(m) + 6, (r % 30) * 4);
  });
  // ---- 800FC98C(a): state 16 (spun round): off the key (track 1 key 2) +864 bit 7 is cleared; on it, the first
  //      time (bit 7 clear) +864 counts down and below 0 -> die (9FEC) at hp 0 or less, else get up (9EFC); bit 7 is
  //      set. Pushed 83 along the facing turned 1024 away (+856 bit 4 picks the side), facing restored
  P(0x800FC98C, (m, a) => {
    if (rc(m, 0x800F8700, a, 1, 2) === 0) m.sw(a + 864, m.lw(a + 864) & -129);
    else {
      const v = m.lw(a + 864);
      if (!(v & 128)) {
        const n = (v - 1) | 0;
        m.sw(a + 864, n);
        if (n < 0) {
          if (!(m.lh(a + 798) > 0)) rc(m, 0x800F9FEC, a);
          else rc(m, 0x800F9EFC, a);
          return;
        }
      }
      m.sw(a + 864, m.lw(a + 864) | 128);
    }
    const y = m.lhu(a + 454), keep = m.lh(a + 454);
    m.sh(a + 454, ((m.lw(a + 856) & 16) ? y - 1024 : y + 1024) & 4095);
    m.call(E.rotv, a + 452, a + 2172, -83);
    m.sh(a + 454, keep);
  });
  // ---- 800FCA74(a): state 17 (gone, waiting to come back). Nothing while both counts 800FE674 / 800FE676 are 0.
  //      Stage 2 room 16: S+6 counts down; at 0 back through A484, 800FE674 - 1. Variant 2: S+6 counts down to 0,
  //      then A3A0 and back at the spot in S+24 / S+28 facing 0 (2048 when z <= 0), state 21, clip 2, shadow off.
  //      Stage 5: eye z (800A8A48) under 84000 -> A904 while 800FE674 > 0; 85001..131999 -> S+6 counts below 0,
  //      then A67C while 800FE676 > 0. Variant 3: S+6 counts down while positive, then unless 9168(1): A3A0, A38C.
  //      Others every 4th frame (+868): a spot 30..49 x 100 from the player at the angle PYAW + 950 + (rand % 948,
  //      past 474 + 1248); if the line from the player is clear (8A84 -1) it is placed there facing 624 off the
  //      angle (toward the player's side), A3A0. Every comeback except stage 5 takes 1 from 800FE674
  P(0x800FCA74, (m, a) => {
    const N1 = A(0x800FE674), N2 = A(0x800FE676);
    if (m.lh(N1) === 0 && m.lh(N2) === 0) return;
    const dec1 = () => m.sh(N1, m.lhu(N1) - 1);
    if (m.lw(STAGE) === 2 && m.lw(ROOM) === 16) {
      const S = SC(m);
      if (m.lh(S + 6) !== 0) { m.sh(S + 6, m.lhu(S + 6) - 1); return; }
      rc(m, 0x800FA484, a);
      dec1();
      return;
    }
    const v = m.lw(a + 848);
    if (v === 2) {
      let S = SC(m);
      const n = (m.lhu(S + 6) - 1) & 0xFFFF;
      m.sh(S + 6, n);
      if (s16(n) > 0) return;
      rc(m, 0x800FA3A0, a);
      S = SC(m);
      m.sw(a + 848, 2);
      m.sw(a + 408, m.lw(S + 24));
      const z = m.lw(S + 28);
      m.sw(a + 416, z);
      m.sh(a + 454, z > 0 ? 0 : 2048);
      m.sh(a + 792, 21);
      rc(m, 0x800F86D0, a, 2, 16);
      m.sh(m.lw(a + 2236) + 212, 1);
      dec1();
      return;
    }
    if (m.lw(STAGE) === 5) {
      const ez = m.lw(0x800A8A48);
      if (!(83999 < ez)) { if (m.lh(N1) > 0) rc(m, 0x800FA904, a); return; }
      if (((ez - 85001) >>> 0) > 46998) return;
      const S = SC(m);
      const n = (m.lhu(S + 6) - 1) & 0xFFFF;
      m.sh(S + 6, n);
      if (s16(n) >= 0) return;
      if (m.lh(N2) > 0) rc(m, 0x800FA67C, a);
      return;
    }
    if (v === 3) {
      const S = SC(m);
      if (m.lh(S + 6) > 0) {
        const n = (m.lhu(S + 6) - 1) & 0xFFFF;
        m.sh(S + 6, n);
        if (s16(n) > 0) return;
      }
      if (rc(m, 0x800F9168, a, 1) !== 0) return;
      rc(m, 0x800FA3A0, a);
      rc(m, 0x800FA38C, a);
      dec1();
      return;
    }
    const t = (m.lw(a + 868) + 1) | 0;
    m.sw(a + 868, t);
    if (t & 3) return;
    const sp = m.push(56);
    m.sh(sp + 20, 0);
    m.sh(sp + 16, 0);
    let k = m.call(E.rand) % 948;
    if (!(k < 475)) k += 1248;
    m.sh(sp + 18, (m.lhu(PYAW) + k + 950) & 4095);
    m.call(E.rotv, sp + 16, sp + 24, -100);
    const f = (m.call(E.rand) % 20) + 30;
    const vx = Math.imul(m.lw(sp + 24), f), vz = Math.imul(m.lw(sp + 32), f);
    m.sw(sp + 28, m.lw(PY));
    m.sw(sp + 24, (vx + m.lw(PX)) | 0);
    m.sw(sp + 32, (vz + m.lw(PZ)) | 0);
    if (rc(m, 0x800F8A84, PX, sp + 24) !== -1) { m.pop(56); return; }
    m.sw(a + 408, m.lw(sp + 24));
    m.sw(a + 416, m.lw(sp + 32));
    const y = m.lhu(sp + 18);
    m.sh(a + 454, ((((m.lh(sp + 18) - m.lh(PYAW)) & 4095) < 2048) ? y - 624 : y + 624) & 4095);
    rc(m, 0x800FA3A0, a);
    m.pop(56);
    dec1();
  });
  // ---- 800FCE64(a): state 18 (circle in): under 3000, facing, clear line (8FF4 0) -> 9E58. 97E0 and a wall 2 ahead
  //      -> 969C turn; else 92C8 (0, 32, 0) under 3000 or (3, 32, +860); push 160
  P(0x800FCE64, (m, a) => {
    if (dist(m, a) < 3000 && rc(m, 0x800F9294, a) === 0 && rc(m, 0x800F8FF4, a, 0) !== 0) { rc(m, 0x800F9E58, a); return; }
    let w = -1;
    if (rc(m, 0x800F97E0, a) !== 0) w = rc(m, 0x800F8C54, a, 2);
    if (w !== -1) rc(m, 0x800F969C, a, 113, 1, w);
    else if (dist(m, a) < 3000) rc(m, 0x800F92C8, a, 0, 32, 0, 0);
    else rc(m, 0x800F92C8, a, 3, 32, m.lw(a + 860), 0);
    m.call(E.rotv, a + 452, a + 2172, -160);
  });
  // ---- 800FCF5C(a): state 19 (the projected form: body parts hidden, a sprite orbits). Gone (A060, hp -1,
  //      800FE676 + 1) beyond 10000 or when the body is above the player's y - 1000. Else 92C8(0, 4); S+2 counts
  //      frames (181 -> 0 and radius +868 = 3000). With a sprite (S+14 > 0): from frame 150 it is hidden (flag bit 2
  //      off); before, it sits at the body 1500 up, the orbit angle +864 steps 64, the radius +868 eases by 20 toward
  //      dist - 500 (cap 7000), and the orbit point (facing + sin(+864) / 8, through the matrix at 80066320) goes to
  //      the sprite (+34 / +36 / +38, y from the POS5 slot when it is live, else the player's y) and to the POS5
  //      slot. In range with the point within 1000 of the eye (8007C4D0) -> 9E58, sprite flag 1, S+14 = -1
  P(0x800FCF5C, (m, a) => {
    const sp = m.push(112);
    const run = () => {
      if (m.lbu(a) === 1) for (let i = 0; i < m.lbu(a + 40); i++) m.sb(a + i, 0);
      if (!(dist(m, a) < 10001) || (m.lw(PY) - 1000) < m.lw(a + 412)) {
        rc(m, 0x800FA060, a);
        m.sh(a + 798, -1);
        m.sh(A(0x800FE676), m.lhu(A(0x800FE676)) + 1);
        return;
      }
      rc(m, 0x800F92C8, a, 0, 4, 0, 0);
      let S = SC(m);
      const c = (m.lhu(S + 2) + 1) & 0xFFFF;
      m.sh(S + 2, c);
      if (!(s16(c) < 181)) { m.sh(S + 2, 0); m.sw(a + 868, 3000); }
      S = SC(m);
      const si = m.lh(S + 14);
      if (si <= 0) return;
      const s2 = spr(si);
      if (!(m.lh(S + 2) < 150)) { m.sh(s2 + 28, m.lhu(s2 + 28) & 0xFFFB); return; }
      m.sh(s2 + 28, m.lhu(s2 + 28) | 4);
      m.sh(s2 + 16, (m.lw(a + 408) / 4) | 0);
      m.sh(s2 + 18, m.lhu(a + 412) - 1500);
      m.sh(s2 + 24, (m.lw(a + 416) / 16) | 0);
      let lim = (m.lw(a + 2152) - 500) | 0;
      m.sw(a + 864, (m.lw(a + 864) + 64) | 0);
      if (!(lim < 7001)) lim = 7000;
      const r = m.lw(a + 868);
      if (r < lim) { if (!(((lim - r) | 0) < 21)) m.sw(a + 868, (r + 20) | 0); }
      else if (!(((r - lim) | 0) < 21)) m.sw(a + 868, (r - 20) | 0);
      for (let i = 0; i < 32; i += 4) m.sw(sp + 64 + i, m.lw(0x80066320 + i));
      const sn = m.call(0x8002A78C, m.lw(a + 864) & 4095);
      m.call(0x8002B48C, (m.lh(a + 454) + ((sn / 8) | 0)) & 4095, sp + 64);
      m.sh(sp + 24, 0); m.sh(sp + 26, 0);
      m.sh(sp + 28, -m.lhu(a + 868));
      m.call(0x8002AD4C, sp + 64, sp + 24, sp + 32);
      m.sh(s2 + 34, (((m.lw(a + 408) + m.lw(sp + 32)) | 0) / 4) | 0);
      const e = () => (Math.imul(m.lw(a + 852), 12) + 0x800B41B8) | 0;
      m.sh(s2 + 36, m.lh(e()) === 1 ? m.lhu(e() + 4) : m.lhu(PY));
      m.sh(s2 + 38, (((m.lw(a + 416) + m.lw(sp + 40)) | 0) / 16) | 0);
      m.sh(e() + 2, m.lhu(a + 408) + m.lhu(sp + 32));
      m.sh(e() + 6, m.lhu(a + 416) + m.lhu(sp + 40));
      m.sh(e() + 8, m.lhu(a + 454));
      m.sh(e(), 0);
      m.sw(sp + 48, m.lh(s2 + 34) << 2);
      m.sw(sp + 52, m.lw(0x800A8A44));
      m.sw(sp + 56, m.lh(s2 + 38) << 4);
      if ((m.lw(a + F) & 64) && m.call(0x8007C4D0, 0x800A8A40, sp + 48) < 1001) {
        rc(m, 0x800F9E58, a);
        m.sh(s2 + 28, 1);
        m.sh(SC(m) + 14, -1);
      }
    };
    run();
    m.pop(112);
  });
  // ---- 800FD3A8(a): state 20 (lead-in: S is loaded before the prologue, Ghidra starts it at D3B0): S+2 counts
  //      down; at 0 hp -1 (stored before A060 runs), A060, 800FE676 + 1
  P(0x800FD3A8, (m, a) => {
    const S = SC(m);
    const n = (m.lhu(S + 2) - 1) & 0xFFFF;
    m.sh(S + 2, n);
    if (s16(n) > 0) return;
    m.sh(a + 798, -1);
    rc(m, 0x800FA060, a);
    m.sh(A(0x800FE676), m.lhu(A(0x800FE676)) + 1);
  });
  // ---- 800FD40C(a): state 21 (walking in from the spot, stage 17 / variant 2): nothing while story bit 172 is
  //      set. Foot sound on the clip end; +2228 = 1. Facing south (yaw < 2048): z under 1000 -> A2C0, 1000..1499 ->
  //      A2C0 one time in 12 (rand % 12 == 0); facing north: z from -1999 up -> A2C0, -2499..-2000 one in 12. Else
  //      push 160. Then 9980
  P(0x800FD40C, (m, a) => {
    if (m.call(E.bit, BITS, 172) !== 0) return;
    if (rc(m, 0x800F8700, a, 1, 1) !== 0) m.call(E.foot, a, 1, 0);
    m.sw(a + 2228, 1);
    const z = m.lw(a + 416);
    let go;
    if (m.lh(a + 454) < 2048) go = z < 1000 ? 1 : !(z < 1500) ? 0 : 2;
    else go = !(z < -1999) ? 1 : z < -2499 ? 0 : 2;
    if (go === 2) go = m.call(E.rand) % 12 === 0 ? 1 : 0;
    if (go) rc(m, 0x800FA2C0, a);
    else m.call(E.rotv, a + 452, a + 2172, -160);
    rc(m, 0x800F9980, a);
  });
  // ---- 800FD534(a): state 22 (variant 2 on watch): 92C8(0, 32). Variant 2 with the eye's x from -293 up and the
  //      body x under 700 -> walk facing 3072; eye x under -293 and body x from -699 up -> walk facing 1024 (clip 1
  //      unless playing, push 80 along that facing); else clip 0 (unless playing). Not walking, not hidden (+800
  //      bit 1) and (rand >> 5) % 13 == 0, facing, clear line (8FF4 0), no 97E0 -> 9E58. Then 9980
  P(0x800FD534, (m, a) => {
    const sp = m.push(48);
    rc(m, 0x800F92C8, a, 0, 32, 0, 0);
    let s1 = 0;
    if (m.lw(a + 848) === 2) {
      if (!(m.lw(0x800A8A40) < -293)) { if (m.lw(a + 408) < 700) { m.sh(sp + 26, 3072); s1 = 1; } }
      else if (!(m.lw(a + 408) < -699)) { m.sh(sp + 26, 1024); s1 = 1; }
      if (s1) {
        if (m.lh(a + 2142) !== 1) rc(m, 0x800F86D0, a, 1, 16);
        m.sh(sp + 28, 0); m.sh(sp + 24, 0);
        m.call(E.rotv, sp + 24, a + 2172, -80);
      } else if (m.lh(a + 2142) !== 0) rc(m, 0x800F86D0, a, 0, 16);
    }
    if (!s1 && !(m.lw(a + F) & 2) && ((m.call(E.rand) >> 5) % 13) === 0 && rc(m, 0x800F9294, a) === 0
      && rc(m, 0x800F8FF4, a, 0) !== 0 && rc(m, 0x800F97E0, a) === 0) rc(m, 0x800F9E58, a);
    rc(m, 0x800F9980, a);
    m.pop(48);
  });
  // ---- 800FD6D4(a): state 23 (the drop): S+8 is the phase. 0: at the clip's end 980C(0), +800 bit 2, phase 1,
  //      88B8 (POS5 slot), S+32 (fall speed) = 0. 1: the floor is the POS5 slot's y when it is live (lh == 1), else
  //      8764 at z (it writes +412; the y is put back); fall speed + 80; at the floor y = floor and the speed is
  //      minus half of it; when that bounce is -79 or slower -> 9FEC. Then 88B8; +2228 = 0 unless y < -1999
  P(0x800FD6D4, (m, a) => {
    let S = SC(m);
    const ph = m.lh(S + 8);
    if (ph === 0) {
      if (rc(m, 0x800F8700, a, 1, 1) === 0) return;
      rc(m, 0x800F980C, a, 0);
      m.sw(a + F, m.lw(a + F) | 4);
      S = SC(m);
      m.sh(S + 8, m.lhu(S + 8) + 1);
      rc(m, 0x800F88B8, a);
      m.sw(SC(m) + 32, 0);
      return;
    }
    if (ph !== 1) return;
    const e = (Math.imul(m.lw(a + 852), 12) + 0x800B41B8) | 0;
    let fl;
    if (m.lh(e) === 1) fl = m.lh(e + 4);
    else {
      const y = m.lw(a + 412);
      rc(m, 0x800F8764, a, m.lw(a + 416));
      fl = m.lw(a + 412);
      m.sw(a + 412, y);
    }
    S = SC(m);
    const v = (m.lw(S + 32) + 80) | 0;
    m.sw(S + 32, v);
    const ny = (m.lw(a + 412) + v) | 0;
    m.sw(a + 412, ny);
    if (fl < ny) {
      m.sw(a + 412, fl);
      const b = -((m.lw(S + 32) / 2) | 0) | 0;
      m.sw(S + 32, b);
      if (!(b < -79)) rc(m, 0x800F9FEC, a);
    }
    rc(m, 0x800F88B8, a);
    if (!(m.lw(a + 412) < -1999)) m.sw(a + 2228, 0);
  });
  // ---- 800FD858(a): state 24: x within -1199..1199 -> 9AE0 (idle), else push 160
  P(0x800FD858, (m, a) => {
    if ((((m.lw(a + 408) + 1199) | 0) >>> 0) < 2399) rc(m, 0x800F9AE0, a);
    else m.call(E.rotv, a + 452, a + 2172, -160);
  });
  // ---- 800FD8B4(a): state 25 (lead-in: S is loaded before the prologue, Ghidra starts it at D8BC): S+10 = 0,
  //      +856 bit 11, then state 0's code (B268)
  P(0x800FD8B4, (m, a) => {
    m.sh(SC(m) + 10, 0);
    m.sw(a + 856, m.lw(a + 856) | 2048);
    rc(m, 0x800FB268, a);
  });
  // ---- 800FD8EC(a): state 25's second-table entry: calls the empty B618
  P(0x800FD8EC, (m, a) => { rc(m, 0x800FB618, a); });
  // ---- the second table's other entries (and B618): all `jr ra`
  for (const x of [0x800FB618, 0x800FB7F0, 0x800FBF3C, 0x800FC004, 0x800FC0CC, 0x800FC414, 0x800FC520, 0x800FC608,
    0x800FC67C, 0x800FC6C0, 0x800FC768, 0x800FC7EC, 0x800FC830, 0x800FC984, 0x800FCA6C, 0x800FCE5C, 0x800FCF54,
    0x800FD3A0, 0x800FD404, 0x800FD52C, 0x800FD6CC, 0x800FD850, 0x800FD8AC]) P(x, () => {});
  // ---- the modes (800FE520 by +790): 0 -> mode 1; 1 -> the state (800FE450 by +792), then the second table's entry
  //      (800FE4B8) for the state as it is after that, unless story bit 172 is set; 2 / 3 -> the same without the bit
  //      test; 4 -> nothing
  P(0x800FD90C, (m, a) => { m.sh(a + 790, 1); });
  const runSub = (m, a) => {
    jt(m, m.lw((A(0x800FE450) + 4 * m.lh(a + 792)) | 0), a);
    jt(m, m.lw((A(0x800FE4B8) + 4 * m.lh(a + 792)) | 0), a);
  };
  P(0x800FD918, fr(24, (m, a) => { if (m.call(E.bit, BITS, 172) === 0) runSub(m, a); }));
  P(0x800FD994, fr(24, runSub));
  P(0x800FD9FC, fr(24, runSub));
  P(0x800FDA64, () => {});
  // ---- 800FDA6C(info, a): init. S slot by +788; the type's entry 800B87F0[info] = 800FE298; data pointers +2112 =
  //      800FE1A4, +2116 = 800FE184; +2150 = 800832D0(a, 0); the bone callback +2196 = 9A2C; 9AC0; looping voice
  //      +876 = -1. Stage 5: the POS5 slot (80083000) in +852 (-1 when none) and the area +2132 / +2134: the first of
  //      the table at 800A8CC0 (+4 .. +5) that holds x, z (800835C8). S+10 = 3, but 0 in stage 14 rooms 0 / 2 (room
  //      0 also sets +856 bit 11). The comeback counts 800FE674 / 800FE676 from the (stage, room, n1, n2) table at
  //      800FE534 (stage 255 ends it and is the default)
  P(0x800FDA6C, (m, info, a) => {
    m.sw(A(0x800FE670), (A(0x800FE558) + m.lbu(a + 788) * 40) | 0);
    m.sw((0x800B87F0 + m.lw(info) * 4) | 0, A(0x800FE298));
    m.sw(a + 2112, A(0x800FE1A4));
    m.sw(a + 2116, A(0x800FE184));
    m.sh(a + 2150, m.call(E.stat, a, 0));
    m.sw(a + 2196, A(0x800F9A2C));
    rc(m, 0x800F9AC0, a);
    m.sw(a + 876, -1);
    if (m.lw(STAGE) === 5) {
      m.sw(A(0x800FE670), (A(0x800FE558) + m.lbu(a + 788) * 40) | 0);
      const v = m.call(0x80083000, a);
      m.sw(a + 852, v);
      if (v < 0) m.sw(a + 852, -1);
      else {
        for (let k = m.lbu(m.lw(0x800A8CC0) + 4); !(m.lbu(m.lw(0x800A8CC0) + 5) < k); k++)
          if (m.call(0x800835C8, m.lw(a + 408), m.lw(a + 416), k) !== 0) { m.sh(a + 2132, k); m.sh(a + 2134, k); break; }
      }
    }
    if (m.lw(STAGE) === 14 && m.lw(ROOM) === 2) m.sh(SC(m) + 10, 0);
    else if (m.lw(STAGE) === 14 && m.lw(ROOM) === 0) { m.sh(SC(m) + 10, 0); m.sw(a + 856, m.lw(a + 856) | 2048); }
    else m.sh(SC(m) + 10, 3);
    const st = m.lw(STAGE), rm = m.lw(ROOM);
    for (let e = A(0x800FE534); ; e += 4) {
      const s0 = m.lbu(e);
      if ((st === s0 && rm === m.lbu(e + 1)) || s0 === 255) {
        m.sh(A(0x800FE674), m.lbu(e + 2));
        m.sh(A(0x800FE676), m.lbu(e + 3));
        break;
      }
    }
  });
  // ---- 800FDCB0(a): the tick. S slot by +788 (S+4 counts frames, up to 60); the mode (800FE520 by +790); the hit
  //      (+800 bit 4: cleared, AD90, 800809D8; +856 bit 2 when it came within 60 frames of the last; S+4 = 0). Stage
  //      5 beyond 8500: a live actor not in state 17 is dropped (hp -1, 800FE676 + 1 for variant 1 else 800FE674 + 1,
  //      A060). Stage 5, not variant 1 and not state 17: 893C, 896C, +856 bit 9; variant 1 or state 17, alive: 88B8.
  //      +872 eases to 0 by 32. 862C (the looping sound). Variant 0 not in state 24, every other frame (slot parity
  //      vs 800C0700): 8E78. Variant 1 alive: each part (+44, 8 bytes) with a flag word and a pointer -> 8003417C
  P(0x800FDCB0, (m, a) => {
    const sp = m.push(64);
    const S = (A(0x800FE558) + m.lbu(a + 788) * 40) | 0;
    m.sw(A(0x800FE670), S);
    if (m.lh(S + 4) < 60) m.sh(S + 4, m.lhu(S + 4) + 1);
    jt(m, m.lw((A(0x800FE520) + 4 * m.lh(a + 790)) | 0), a);
    const f = m.lw(a + F);
    if (f & 16) {
      m.sw(a + F, f & -17);
      rc(m, 0x800FAD90, a);
      m.call(E.hitEnd, a);
      if (m.lh(SC(m) + 4) < 60) m.sw(a + 856, m.lw(a + 856) | 4);
      m.sh(SC(m) + 4, 0);
    }
    if (m.lw(STAGE) === 5 && !(dist(m, a) < 8501) && m.lh(a + 792) !== 17 && m.lh(a + 798) > 0) {
      m.sh(a + 798, -1);
      if (m.lw(a + 848) === 1) m.sh(A(0x800FE676), m.lhu(A(0x800FE676)) + 1);
      else m.sh(A(0x800FE674), m.lhu(A(0x800FE674)) + 1);
      rc(m, 0x800FA060, a);
    }
    if (m.lw(a + 848) !== 1 && m.lh(a + 792) !== 17) {
      if (m.lw(STAGE) === 5) { rc(m, 0x800F893C, a); rc(m, 0x800F896C, a); m.sw(a + 856, m.lw(a + 856) | 512); }
    } else if (m.lw(STAGE) === 5 && m.lh(a + 798) > 0) rc(m, 0x800F88B8, a);
    const k = m.lw(a + 872);
    if (k !== 0) m.sw(a + 872, k > 0 ? (k - 32) | 0 : (k + 32) | 0);
    rc(m, 0x800F862C, a);
    if (m.lw(a + 848) === 0 && m.lh(a + 792) !== 24 && ((m.lw(0x800C0700) ^ m.lbu(a + 788)) & 1)) rc(m, 0x800F8E78, a);
    if (m.lw(a + 848) === 1 && m.lh(a + 798) > 0) {
      for (let i = 0, p = a + 44; i < m.lbu(a + 40); i++, p += 8)
        if (m.lw(p + 4) !== 0 && m.lw(p) !== 0) m.call(0x8003417C, m.lw(p), sp + 16);
    }
    m.pop(64);
  });

  const api = { PORT, opt, SHOTS, setBank(off) { OFF = off; }, bank: () => OFF };
  if (typeof module !== 'undefined') module.exports = api; else self.PORT1E = api;
})();
