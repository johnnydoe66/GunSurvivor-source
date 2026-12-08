// Records 0x13 / 0x14 (the three-part walker: s2r8 / s2r13 run 0x13, s2r10 runs 0x14; the images are byte-identical),
// ported from the game's MIPS function by function (the zombie.js / port0d.js / port10.js method).
//
// Works on PSX-shaped memory through zombie.js's zMem. Checked by shadow testing (tools/vm/rshadow.js, PORT=port13.js).
// Record-local addresses are bank-0 addresses through A(). Data tables the code reads (sub/mode tables, pose lists)
// hold pointers that are already relocated in RAM, so their values are used as read.
// Source: re-decomp/decomp/enemprog/enem13.c, with every width, sign and immediate checked against the disassembly of
// the record image (scratchpad r13f.dis).
// The per-actor scratch slot S (0x1B4 bytes at 0x800FABF8 + 0x1B4 * slot, current one in 0x800FAF60):
//   +0 avoid side (0 none, 1 left, 2 right), +1 stage, +2 wall-follow step (8D70, unreferenced), +3 roar counter,
//   +6 h next pose, +10 h roar timer, +12 h clip frame counter, +14 h previous, +16 h last clip frame, +18 h tick,
//   +20 h seed (never written), +28 move table, +32 b, +33 b room hook done, +36 colour mode, +40/44/48 colour,
//   +52.. three blend work pointers, +64 three 112-byte part records, +400 blend buffer, +404 actor link,
//   +408 pose ring buffer (null in retail, so every 800F81B0 push writes RAM 0x00..0x3C; nothing reads it back),
//   +412/414/416 h ring head / ring index / push flag, +420/424/428 CD_OBJ vertex copies,
//   +432 the three part actors (0x8C4 each).
(function () {
  let OFF = 0;
  const A = x => (x + OFF) >>> 0;
  const s16 = x => (x << 16) >> 16;
  const PORT = {};
  const P = (a, f) => { PORT[a.toString(16)] = f; return f; };
  const rc = (m, a, ...x) => { const f = PORT[a.toString(16)]; return f ? f(m, ...x) : m.call(A(a), ...x); };
  const jt = (m, fn, ...x) => { const f = PORT[((fn >>> 0) - OFF >>> 0).toString(16)]; return f ? f(m, ...x) : m.call(fn >>> 0, ...x); };
  const srem = (n, d) => d === 0 ? n : (n % d) | 0;                  // R3000 div remainder, /0 included
  const E = { stat: 0x800832D0, rotv: 0x8006FE90, side: 0x8007C740, segdist: 0x8007C53C, rand: 0x80011558,
    rand2: 0x8003A03C, snd: 0x80081010, foot: 0x80081B74, fx: 0x8009980C, die: 0x8008063C, hitFx: 0x80081E94,
    hitEnd: 0x800809D8, atk: 0x8008566C, atk2: 0x80084D44, light: 0x8002E5EC, bit: 0x8008FDF0, part: 0x8006FD84,
    heap: 0x80073C98, heapSet: 0x80073CA8, heapEnd: 0x80073CDC, cdLoad: 0x800115A8, link: 0x8007F430,
    model: 0x8006E9EC, inst: 0x80077374, blend: 0x800776F0, show: 0x8006D840 };
  const PX = 0x800A89C8, PZ = 0x800A89D0, F = 800;
  const SC = m => m.lw(A(0x800FAF60));
  const inc = (m, a) => m.sh(a + 796, m.lhu(a + 796) + 1);
  const empty = () => {};

  // ---- 800F8018: the 16-channel, 40-tap pose blend (the record 0x16 system)
  P(0x800F8018, (m) => {
    const S = SC(m), buf = m.lw(S + 400), ch = m.lw(S + 52), t = m.lhu(S + 18);
    for (let i = 15; i >= 0; i--) m.sw((ch + 16 * i + 8) | 0, 0);
    for (let i = 0; i < 16; i++) {
      const q = 0x800B7BC0 + 4 * i, v = m.lw(q);
      if (v !== -1) { const c = (ch + (v << 4)) | 0; m.sw(c + 8, (m.lw(c + 8) + 4096) | 0); m.sw(q, -1); }
    }
    for (let i = 0; i < 16; i++) {
      const c = (ch + 16 * i) | 0;
      m.sw((buf + 160 * i + srem(t, m.lw(c + 4)) * 4) | 0, m.lw(c + 8));
      m.sw(c + 12, 0);
      for (let j = 0; j < 40; j++) {
        const w = m.lw((buf + (((t - j) % 40) + 40 * i) * 4) | 0);
        if (w !== 0) m.sw(c + 12, (m.lw(c + 12) + Math.imul(w, m.lw((m.lw(c) + j * 4) | 0))) | 0);
      }
      m.sw(c + 12, m.lw(c + 12) >> 12);
    }
    for (let i = 0; i < 16; i++) {
      const v = m.lw((ch + 16 * i + 12) | 0);
      m.sw(S + 288 + 4 * i, v); m.sw(S + 176 + 4 * i, v); m.sw(S + 64 + 4 * i, v);
    }
    m.sw(0x800B7C00, 0);
  });

  // ---- 800F81B0(k, n): push n pose ids from table 800FAF68[k..] into the ring; returns the old ring index
  // (the ring pointer S+408 is 0 in retail: the ids land at RAM 0x00..0x3C, wrapping at 16; kept as the game does)
  P(0x800F81B0, (m, k, n) => {
    let p = (A(0x800FAF68) + k * 2) | 0;
    const old = m.lh(SC(m) + 414);
    for (let i = 0; i < n; i++, p = (p + 2) | 0) {
      const S = SC(m);
      m.sw((m.lw(S + 408) + m.lh(S + 414) * 4) | 0, m.lh(p));
      const v = (m.lhu(S + 414) + 1) & 0xFFFF;
      m.sh(S + 414, v);
      if (s16(v) >= 16) m.sh(S + 414, 0);
    }
    const S = SC(m);
    m.sh(S + 416, m.lhu(S + 416) + 1);
    return old;
  });

  // ---- 800F825C(a): pick the pose for the current clip frame from the sub-state's byte list and queue it
  P(0x800F825C, (m, a) => {
    const S = SC(m);
    m.sh(S + 6, -1);
    const sub = m.lh(a + 792);
    const list = m.lw((A(0x800FAB88) + sub * 4) | 0), n = m.lbu((A(0x800FAB70) + sub) | 0);
    if (n !== 0) {
      const f = m.lh(S + 12);
      for (let i = 0; i < n; i++)
        if ((m.lbu((list + i) | 0) >> 1) >= f) { m.sh(S + 6, (m.lhu(S + 412) + i) & 15); i = n; }
    }
    const v = m.lh(SC(m) + 6);
    if (v >= 0) { const k = m.lw(0x800B7C00); m.sw((0x800B7BC0 + k * 4) | 0, v); m.sw(0x800B7C00, (k + 1) | 0); }
  });

  // ---- 800F832C: colour mode (+36) while the player fires; returns 1 when not special. First the input word
  // 0x800635C8 (GunCon 0x200000: fired = trigger byte 0x800635D0 with the cursor 0x8006356C / 0x80063570 >= 0 on
  // screen; pad layouts 0x80000 / 0x400000: fired = 0x800635D0; any other word: return 1). Then the equipped weapon id
  // lh(lw(0x800A8970)) (not the player state): 7 -> mode 1; 8 with +4 = 14 -> 2, 13 / 15 -> 1, else kept; other ids
  // -> mode 0 and return 1.
  P(0x800F832C, (m) => {
    const e = m.lw(0x800635C8);
    let r;
    if (e === 0x200000) {
      r = 1;
      if (m.lbu(0x800635D0) !== 0 && m.lw(0x8006356C) >= 0) r = m.lw(0x80063570) >>> 31;
    } else if (e > 0x200000) r = e === 0x400000 ? (m.lbu(0x800635D0) === 0 ? 1 : 0) : 1;
    else r = e === 0x80000 ? (m.lbu(0x800635D0) === 0 ? 1 : 0) : 1;
    if (r !== 0) return r;
    const ps = m.lw(0x800A8970), st = m.lh(ps), S = SC(m);
    if (st === 7) { m.sw(S + 36, 1); return 0; }
    if (st !== 8) { m.sw(S + 36, 0); return 1; }
    const q = m.lhu(ps + 4);
    if (q === 14) m.sw(S + 36, 2);
    else if (q === 13 || q === 15) m.sw(S + 36, 1);
    return 0;
  });

  // ---- 800F8454(a, k): damage type 6 + k (unless 800A3040), then the hit report
  P(0x800F8454, (m, a, k) => {
    if (m.lw(0x800B7F6C) !== 1 || m.lw(0x800B87C8) !== 0) return;
    if (m.lw(0x800A3040) === 0) m.call(E.atk, a, (k + 6) | 0, 0);
    m.call(E.atk2, a);
  });

  // ---- 800F84B8(a, d): the player is inside the +-d cone (two points 100 out at yaw + d and yaw - d)
  P(0x800F84B8, (m, a, d) => {
    const sp = m.push(80);
    m.sh(sp + 52, 0); m.sh(sp + 48, 0); m.sh(sp + 50, m.lhu(a + 454) + d);
    m.call(E.rotv, sp + 48, sp + 32, 100);
    m.sw(sp + 32, (m.lw(sp + 32) + m.lw(a + 408)) | 0);
    m.sw(sp + 40, (m.lw(sp + 40) + m.lw(a + 416)) | 0);
    m.sh(sp + 50, m.lhu(sp + 50) - ((d << 16) >> 15));
    m.call(E.rotv, sp + 48, sp + 16, 100);
    m.sw(sp + 16, (m.lw(sp + 16) + m.lw(a + 408)) | 0);
    m.sw(sp + 24, (m.lw(sp + 24) + m.lw(a + 416)) | 0);
    let r = 0;
    if (m.call(E.side, a + 408, sp + 32, m.lw(PX), m.lw(PZ)) > 0 &&
        m.call(E.side, a + 408, sp + 16, m.lw(PX), m.lw(PZ)) < 0) r = 1;
    m.pop(80);
    return r;
  });

  // ---- 800F85CC(a, i): distance from the actor to wall i (list 1)
  P(0x800F85CC, (m, a, i) => {
    const sp = m.push(56), w = (m.lw(0x800B63DC) + (i << 4)) | 0;
    m.sw(sp + 16, m.lw(w)); m.sw(sp + 24, m.lw(w + 4)); m.sw(sp + 32, m.lw(w + 8)); m.sw(sp + 40, m.lw(w + 12));
    const r = m.call(E.segdist, sp + 16, sp + 32, a + 408);
    m.pop(56);
    return r;
  });

  // ---- 800F8628(p, q): first wall of list 1 that p->q crosses from its front side, -1 if none
  P(0x800F8628, (m, p, q) => {
    const n = m.lbu(0x800B63D8);
    let w = m.lw(0x800B63DC);
    for (let i = 0; i < n; i++, w = (w + 16) | 0) {
      const x1 = m.lw(w), z1 = m.lw(w + 4), x2 = m.lw(w + 8), z2 = m.lw(w + 12);
      const px = m.lw(p), pz = m.lw(p + 8), qx = m.lw(q), qz = m.lw(q + 8);
      const dx = (x2 - x1) | 0, dz = (z2 - z1) | 0, ex = (qx - px) | 0, ez = (qz - pz) | 0;
      const c1 = (Math.imul(dz, (px - x1) | 0) - Math.imul(dx, (pz - z1) | 0)) | 0;
      const c2 = (Math.imul(dz, (qx - x1) | 0) - Math.imul(dx, (qz - z1) | 0)) | 0;
      const e1 = (Math.imul(ez, (x1 - px) | 0) - Math.imul(ex, (z1 - pz) | 0)) | 0;
      const e2 = (Math.imul(ez, (x2 - px) | 0) - Math.imul(ex, (z2 - pz) | 0)) | 0;
      if ((c1 > 0 ? 1 : -1) * (c2 > 0 ? 1 : -1) < 0 && (e1 > 0 ? 1 : -1) * (e2 > 0 ? 1 : -1) < 0 && c1 <= 0) return i;
    }
    return -1;
  });

  // ---- 800F87D0(a, k): wall crossed by a step of k x 1000 along the facing
  P(0x800F87D0, (m, a, k) => {
    const sp = m.push(48);
    m.call(E.rotv, a + 452, sp + 16, -100);
    const f = o => Math.imul(Math.imul(m.lw(sp + o), 10), k);
    const x = (f(16) + m.lw(a + 408)) | 0, y = (f(20) + m.lw(a + 412)) | 0, z = (f(24) + m.lw(a + 416)) | 0;
    m.sw(sp + 16, x); m.sw(sp + 20, y); m.sw(sp + 24, z);
    const r = rc(m, 0x800F8628, a + 408, sp + 16);
    m.pop(48);
    return r;
  });

  // ---- 800F88AC(a, k, turn): wall avoidance; turn 0 = (rand2 x seed) % 100 + 51. Returns the wall ahead or -1
  P(0x800F88AC, (m, a, k, turn) => {
    let t = turn;
    if ((turn << 16) === 0) t = ((Math.imul(m.call(E.rand2), m.lhu(SC(m) + 20)) % 100) + 51) | 0;
    const w = rc(m, 0x800F87D0, a, k);
    if (w === -1) { m.sb(SC(m), 0); return -1; }
    if (m.lbu(SC(m)) === 0) {
      const y0 = m.lhu(a + 454);
      m.sh(a + 454, (y0 + 1024) & 4095);
      const l = rc(m, 0x800F87D0, a, k);
      m.sh(a + 454, (m.lhu(a + 454) + 2048) & 4095);
      const r = rc(m, 0x800F87D0, a, k);
      let s;
      if (w === l) s = 1;
      else if (w === r) s = 2;
      else if (l === -1) s = r === -1 ? -1 : 2;
      else if (r === -1) s = 1;
      else s = rc(m, 0x800F85CC, a, w) < 1000 ? -1 : 0;
      if (s === -1) s = (m.lbu(SC(m) + 20) & 1) + 1;        // "random": the seed byte is never written
      m.sb(SC(m), s);
      m.sh(a + 454, y0);
    }
    const s = m.lbu(SC(m));
    if (s === 1) m.sh(a + 454, m.lhu(a + 454) - t);
    else if (s === 2) m.sh(a + 454, m.lhu(a + 454) + t);
    m.sh(a + 454, m.lhu(a + 454) & 4095);
    return w;
  });

  // ---- 800F8AD0(a, k, turn): outside the +-56 cone, turn toward the player (led k x 1000 along his facing)
  P(0x800F8AD0, (m, a, k, turn) => {
    const sp = m.push(72);
    if (k === 0) {
      m.sw(sp + 16, m.lw(PX)); m.sw(sp + 20, m.lw(PX + 4)); m.sw(sp + 24, m.lw(PZ));
    } else {
      m.call(E.rotv, 0x800A89F4, sp + 16, -100);
      m.sw(sp + 16, (Math.imul(Math.imul(m.lw(sp + 16), 10), k) + m.lw(PX)) | 0);
      m.sw(sp + 24, (Math.imul(Math.imul(m.lw(sp + 24), 10), k) + m.lw(PZ)) | 0);
    }
    let r = 0;
    if (rc(m, 0x800F84B8, a, 56) === 0) {
      m.call(E.rotv, a + 452, sp + 32, -100);
      m.sw(sp + 32, (m.lw(sp + 32) + m.lw(a + 408)) | 0);
      m.sw(sp + 40, (m.lw(sp + 40) + m.lw(a + 416)) | 0);
      const t = m.call(E.side, a + 408, sp + 32, m.lw(sp + 16), m.lw(sp + 24)) >= 0 ? turn : -turn;
      m.sh(a + 454, (m.lhu(a + 454) + t) & 4095);
      r = s16(t);
    }
    m.pop(72);
    return r;
  });

  // ---- 800F8C28(a): 1 unless the player and the actor face each other (|dyaw| - 1149 in [0, 1799))
  P(0x800F8C28, (m, a) => {
    let d = (m.lh(0x800A89F6) - m.lh(a + 454)) | 0;
    if (d < 0) d = -d;
    return ((d - 1149) & 0xFFFF) < 1799 ? 0 : 1;
  });
  // ---- 800F8C5C(a): a wall between the actor and the player
  P(0x800F8C5C, (m, a) => rc(m, 0x800F8628, a + 408, PX) !== -1 ? 1 : 0);
  // ---- 800F8C88(a, b): every animation track of the actor: +13 = b, +16 = 0
  P(0x800F8C88, (m, a, b) => {
    const n = m.lw(a + 464);
    for (let i = 0; i < n; i++) { const t = m.lw(a + 468 + 4 * i); m.sb(t + 13, b); m.sh(t + 16, 0); }
  });
  // ---- 800F8CCC(a, i, j): the end flag (bit 31) of key j from track i's end (or start when playing backward)
  P(0x800F8CCC, (m, a, i, j) => {
    const t = m.lw((a + 468 + i * 4) | 0), k = (m.lw(m.lw(a + 2188) + 8) + 4) | 0;
    if (m.lb(t + 13) >= 0) return m.lw((k + m.lhu(t + 22) * 4 + j * 4) | 0) >>> 31;
    return m.lw((k + m.lhu(t + 20) * 4 - j * 4) | 0) >>> 31;
  });
  // ---- 800F8D30(a, sub, t): request a sub-state
  P(0x800F8D30, (m, a, sub, t) => {
    m.sh(SC(m) + 416, 0);
    m.sb(a, 1);
    m.sh(a + 794, sub); m.sh(a + 2144, sub); m.sh(a + 2140, 1); m.sw(a + 2224, t);
    m.sw(a + F, m.lw(a + F) & 0xFFFF7FF3);
  });
  // ---- 800F8D70(a): three-step wall follow; no caller in the image (kept as found)
  P(0x800F8D70, (m, a) => {
    const S = SC(m), s = m.lbu(S + 2);
    if (s === 1) {
      if (rc(m, 0x800F87D0, a, 2) !== -1) m.sb(SC(m) + 2, rc(m, 0x800F84B8, a, 910) !== 0 ? 2 : 0);
    } else if (s === 0) {
      if (rc(m, 0x800F8AD0, a, 0, 48) === 0) { const T = SC(m); m.sb(T + 2, m.lbu(T + 2) + 1); }
    } else if (s === 2) {
      if (rc(m, 0x800F88AC, a, 1, 56) === -1) m.sb(SC(m) + 2, 1);
    }
  });
  // ---- 800F8E78(a): player alive and (hit or nearer than 8001) -> stage 2
  P(0x800F8E78, (m, a) => {
    if (m.lh(0x800A8974) > 0 && ((m.lw(a + F) & 16) || (m.lw(a + 2152) >>> 0) < 8001)) m.sb(SC(m) + 1, 2);
  });
  // ---- 800F8EC8(a): 10000 or farther -> stage 1
  P(0x800F8EC8, (m, a) => { if ((m.lw(a + 2152) >>> 0) >= 10000) m.sb(SC(m) + 1, 1); });
  // ---- 800F8EF0(a): roar test, every 60 frames
  P(0x800F8EF0, (m, a) => {
    const S = SC(m);
    m.sb(S + 3, m.lbu(S + 3) + 1);
    if (m.lbu(SC(m) + 3) < 60) return 0;
    m.sb(SC(m) + 3, 0);
    if (m.call(E.rand) % 100 < 0) return 0;
    if (rc(m, 0x800F84B8, a, 512) === 0) return 0;
    if (!(m.lw(a + F) & 64)) return 0;
    if (rc(m, 0x800F8C5C, a) !== 0) return 0;
    m.sb(SC(m) + 1, 4);
    rc(m, 0x800F8D30, a, 0, 128);
    return 1;
  });
  // ---- 800F8FE4(a): attack test: grab (sub 9) on an even roll nearer than 1500, else swipe (sub 2)
  P(0x800F8FE4, (m, a) => {
    if (!(m.lw(a + F) & 64)) return 0;
    if (rc(m, 0x800F8C28, a) !== 0) return 0;
    if ((m.lw(a + 2152) >>> 0) >= 2501) return 0;
    if (rc(m, 0x800F8AD0, a, 0, 32) !== 0) return 0;
    if (m.lw(0x800A3040) !== 0) return 0;
    const sub = (m.call(E.rand) & 1) || (m.lw(a + 2152) >>> 0) >= 1500 ? 2 : 9;
    rc(m, 0x800F8D30, a, sub, 128);
    return 1;
  });
  // ---- 800F90A4(a): stage 0: reachable -> stage 1, walk
  P(0x800F90A4, (m, a) => {
    if (m.lw(a + F) & 64) { m.sb(SC(m) + 1, 1); rc(m, 0x800F8D30, a, 1, 128); }
  });
  // ---- 800F90E8(a): wander
  P(0x800F90E8, (m, a) => {
    m.call(E.rotv, a + 452, a + 2172, -30);
    rc(m, 0x800F88AC, a, 2, 56);
    rc(m, 0x800F8E78, a);
  });
  // ---- 800F9130(a): stage 2 standing: roar test, attack test, else walk
  P(0x800F9130, (m, a) => {
    const r = rc(m, 0x800F8EF0, a), t = rc(m, 0x800F8FE4, a);
    if ((r | t) === 0) rc(m, 0x800F8D30, a, 1, 128);
  });
  // ---- 800F9180(a): hunt
  P(0x800F9180, (m, a) => {
    if (m.lh(a + 796) === 0) { m.sb(SC(m) + 3, 0); inc(m, a); }
    m.call(E.rotv, a + 452, a + 2172, -30);
    rc(m, 0x800F8AD0, a, 0, 16);
    rc(m, 0x800F8EC8, a);
    rc(m, 0x800F8EF0, a);
    rc(m, 0x800F8FE4, a);
  });
  // ---- 800F9204(a): stage 4 roar: sound 7, effect 9, 20 frames, then stage 2
  P(0x800F9204, (m, a) => {
    const st = m.lh(a + 796);
    if (st === 0) {
      m.call(E.snd, a, 7);
      m.call(E.fx, a, 0, 0, 0, 9);
      m.sh(SC(m) + 10, 20);
      inc(m, a);
    } else if (st === 1) {
      const S = SC(m), v = (m.lhu(S + 10) - 1) & 0xFFFF;
      m.sh(S + 10, v);
      if (v === 0) m.sb(S + 1, 2);
    }
  });

  // ================= sub-states (table 800FABB4) =================
  const posePush = (m, a, k) => {
    if (m.lh(SC(m) + 416) !== 0) return;
    const v = rc(m, 0x800F81B0, k, m.lbu((A(0x800FAB70) + m.lh(a + 792)) | 0));
    const S = SC(m);
    m.sh(S + 412, v); m.sb(S + 32, 0);
  };
  const moved = (m, a) => { const c = m.lw(a + 472); return m.lhu(c + 20) !== m.lhu(c + 14); };
  const toWalkAtEnd = (m, a) => { if (rc(m, 0x800F8CCC, a, 2, 1)) rc(m, 0x800F8D30, a, 1, 128); };
  // sub 0: stand
  P(0x800F92B8, (m, a) => {
    posePush(m, a, 0);
    if (!moved(m, a)) return;
    const s = m.lbu(SC(m) + 1);
    if (s === 0) rc(m, 0x800F90A4, a); else if (s === 2) rc(m, 0x800F9130, a); else if (s === 4) rc(m, 0x800F9204, a);
    rc(m, 0x800F825C, a);
  });
  // sub 1: walk (footsteps at clip frames 16 and 46)
  P(0x800F93AC, (m, a) => {
    posePush(m, a, 6);
    if (!moved(m, a)) return;
    const f = m.lw(SC(m) + 12);
    if (f === 0x100010 || f === 0x2E002E) m.call(E.foot, a, 1, 0);
    const S = SC(m), s = m.lbu(S + 1);
    if (s === 1) rc(m, 0x800F90E8, a);
    else if (s === 2) rc(m, 0x800F9180, a);
    else if (s === 4) { m.sb(S + 1, 2); rc(m, 0x800F9180, a); }
    rc(m, 0x800F825C, a);
  });
  // sub 2: swipe (sound 6 at frame 57, the hit on the first passing frame in 58..66)
  P(0x800F94D0, (m, a) => {
    if (!moved(m, a)) return;
    const st = m.lh(a + 796);
    if (st === 0 || st === 1) {
      if (st === 0 && m.lh(SC(m) + 12) === 57) { m.call(E.snd, a, 6); inc(m, a); }
      const f = m.lh(SC(m) + 12);
      if (f >= 67) inc(m, a);
      else if (f >= 58 && (m.lw(a + F) & 64) && (m.lw(a + 2152) >>> 0) < 3000 && rc(m, 0x800F8C28, a) === 0) {
        rc(m, 0x800F8454, a, 1);
        inc(m, a);
      }
    }
    toWalkAtEnd(m, a);
    rc(m, 0x800F825C, a);
  });
  P(0x800F9604, empty);                                          // sub 3 (sub 7 is 800F989C, also empty)
  // sub 4: flinch (hit from behind or the side)
  P(0x800F960C, (m, a) => {
    posePush(m, a, 17);
    if (!moved(m, a)) return;
    toWalkAtEnd(m, a);
    rc(m, 0x800F825C, a);
  });
  // sub 5: flinch (hit from the front)
  P(0x800F96B8, (m, a) => {
    if (!moved(m, a)) return;
    toWalkAtEnd(m, a);
    rc(m, 0x800F825C, a);
  });
  // sub 6: death: sound 5, one colour step by mode, at the clip end stop the tracks and flag dead (0x10006)
  P(0x800F9718, (m, a) => {
    posePush(m, a, 20);
    if (!moved(m, a)) return;
    const st = m.lh(a + 796);
    if (st === 0) { m.call(E.snd, a, 5); inc(m, a); }
    else if (st === 1) {
      const S = SC(m), mode = m.lw(S + 36), r = m.lw(S + 40) >>> 0;
      if (mode === 1 && r >= 21) {
        m.sw(S + 40, r - 10); m.sw(S + 44, (m.lw(S + 44) - 10) | 0); m.sw(S + 48, (m.lw(S + 48) - 10) | 0);
        inc(m, a);
      } else if (mode === 2 && r < 240) {
        m.sw(S + 40, r + 10); m.sw(S + 44, (m.lw(S + 44) + 10) | 0); m.sw(S + 48, (m.lw(S + 48) - 10) | 0);
        inc(m, a);
      }
    }
    if (rc(m, 0x800F8CCC, a, 2, 1)) { rc(m, 0x800F8C88, a, 0); m.sw(a + F, m.lw(a + F) | 0x10006); }
    rc(m, 0x800F825C, a);
  });
  P(0x800F989C, empty);                                          // sub 7
  // subs 8 and 10: pose only
  P(0x800F98A4, (m, a) => { if (moved(m, a)) rc(m, 0x800F825C, a); });
  // sub 9: grab (damage on the first frame, sound 3, back to stand at frame 53)
  P(0x800F98E0, (m, a) => {
    if (!moved(m, a)) return;
    const st = m.lh(a + 796);
    if (st === 0 || st === 1) {
      if (st === 0) { rc(m, 0x800F8454, a, 2); m.call(E.snd, a, 3); inc(m, a); }
      if (m.lh(SC(m) + 12) === 53) rc(m, 0x800F8D30, a, 0, 128);
    } else if (st === 2) {
      if (rc(m, 0x800F8CCC, a, 2, 1)) rc(m, 0x800F8D30, a, 0, 128);
    }
    rc(m, 0x800F825C, a);
  });
  // sub 10: the same as sub 8
  P(0x800F99C4, (m, a) => { if (moved(m, a)) rc(m, 0x800F825C, a); });

  // ---- 800F9A00(a): hit: damage sum (capped 200, sound 4 when not capped), death / flinch requests
  P(0x800F9A00, (m, a) => {
    m.sw(a + F, m.lw(a + F) & -17);
    if (m.lh(a + 798) > 0) {
      let sum = 0;
      const n = m.lh(a + 804);
      for (let i = 0; i <= n; i++) sum = (sum + m.lh(a + 816 + 2 * i)) | 0;
      if (sum < 201) m.call(E.snd, a, 4); else sum = 200;
      const hp = (m.lhu(a + 798) - sum) & 0xFFFF;
      m.sh(a + 798, hp);
      if (s16(hp) <= 0) {
        m.sb(SC(m) + 1, 12);
        m.sh(m.lw(SC(m) + 432) + 456, 0);
        rc(m, 0x800F8D30, a, 6, 32);
      } else if (sum >= 100) rc(m, 0x800F8D30, a, rc(m, 0x800F8C28, a) !== 0 ? 4 : 5, 32);
      if (m.lh(a + 798) <= 0) m.call(E.die, a, m.lh(a + 2128));
    }
    m.sh(a + 804, -1);
    m.call(E.hitFx, a);
  });

  // ---- 800F9B34(a): draw callback: light colour of the slot of the actor being drawn
  P(0x800F9B34, (m, a) => {
    const S = (A(0x800FABF8) + Math.imul(m.lbu(m.lw(0x800AB828) + 788), 0x1B4)) | 0;
    m.call(E.light, m.lw(S + 40), m.lw(S + 44), m.lw(S + 48));
    m.sw(a + 2204, 0);
    return 0;
  });

  // ================= modes (table 800FABE0) =================
  const body = (m, a) => jt(m, m.lw((A(0x800FABB4) + m.lh(a + 792) * 4) | 0), a);
  P(0x800F9BA4, (m, a) => { m.sh(a + 790, 1); });
  P(0x800F9BB0, body);
  P(0x800F9BEC, body);
  P(0x800F9C28, body);
  P(0x800F9C64, empty);

  // ---- room hook: stage 2, room 6 (story bit 0x68) / room 13 (bit 0x6E): clear -> stage 15 (dormant), set -> 0
  const roomBit = (m, b) => {
    if (m.call(E.bit, 0x80063750, b)) { m.sb(SC(m) + 1, 0); m.sb(SC(m) + 33, 1); }
    else m.sb(SC(m) + 1, 15);
  };
  P(0x800F9C6C, (m) => roomBit(m, 104));
  P(0x800F9CC8, (m) => roomBit(m, 110));
  P(0x800F9D24, (m) => {
    const r = m.lw(0x800B4218);
    if (r === 6) rc(m, 0x800F9C6C); else if (r === 13) rc(m, 0x800F9CC8);
  });
  P(0x800F9D78, (m) => { if (m.lw(0x800A8A5C) === 2) rc(m, 0x800F9D24); });
  P(0x800F9DA8, empty);                    // jr ra; no jal and no pointer word to it in the image (retail-unused)

  // ---- 800F9DB0(slot, actor): spawn init: CD_OBJ load, three part actors, scratch
  P(0x800F9DB0, (m, p, a) => {
    const slot = m.lbu(a + 788), so = Math.imul(slot, 0x1B4), S = (A(0x800FABF8) + so) | 0;
    m.sw((Math.imul(m.lw(p), 4) + 0x800B87F0) | 0, A(0x800FA990));
    m.sw(a + 2112, A(0x800FA7A8));
    m.sw(a + 2116, A(0x800FA678));
    m.sh(a + 2150, m.call(E.stat, a, 0));
    const h = m.call(E.heap);
    m.sw(S + 420, h);
    const n = m.call(E.cdLoad, A(0x800F8004), 0x80058CC0, A(0x800FA48C), 119, h) >>> 0;
    const c1 = (h + n * 4) | 0;
    m.sw(S + 424, c1);
    for (let i = 0; i < n; i++) m.sw((c1 + 4 * i) | 0, m.lw((h + 4 * i) | 0));
    const c2 = (c1 + n * 4) | 0;
    m.sw(S + 428, c2);
    for (let i = 0; i < n; i++) m.sw((c2 + 4 * i) | 0, m.lw((h + 4 * i) | 0));
    m.sw(S + 432, (h + Math.imul(n * 3, 4)) | 0);
    m.call(E.heapSet, (n * 3 + 6732) | 0);
    let w = m.call(E.heap);
    for (let i = 0; i < 3; i++) {
      const o = 2244 * i;
      m.call(E.link, (S + 64 + 112 * i) | 0, (S + 404) | 0);
      const q = (m.lw(S + 432) + o) | 0;
      for (let k = 0; k < 2244; k += 4) m.sw(q + k, m.lw(0x800B45E0 + k));
      m.call(E.model, 0, m.lw(S + 420 + 4 * i), (m.lw(S + 432) + o) | 0);
      m.call(E.inst, (m.lw(S + 432) + o) | 0);
      m.sb(m.lw(S + 432) + o + 41, 1);
      m.sw(m.lw(S + 432) + o + 460, (m.lw(a + 364) + m.lbu((A(0x800FABF4) + i) | 0) * 80) | 0);
      m.sw(m.lw(S + 432) + o + 368, 4096);
      m.sw(m.lw(S + 432) + o + 372, 4096);
      m.sw(m.lw(S + 432) + o + 376, 4096);
      m.sw(S + 52 + 4 * i, w);
      m.sw((0x800B7BA0 + m.lw(0x800B7BB8) * 4) | 0, w);
      w = (w + 448) | 0;
      m.sw(S + 400, w);
      m.call(E.blend, A(0x800FAAA8), 40, (S + 400) | 0, 28);
      w = (w + 17920) | 0;
      m.sw(0x800B7BB8, (m.lw(0x800B7BB8) + 1) | 0);
    }
    m.sh(m.lw(S + 432) + 454, 2048);
    m.sh(m.lw(S + 432) + 456, 3500);
    m.sh(m.lw(S + 432) + 4942, 2048);                          // part 2's yaw
    m.call(E.heapEnd, w);
    m.sh(S + 18, 160);
    m.sw(S + 28, A(0x800FAAA8));
    m.sb(S + 32, 0);
    m.sh(S + 412, 0); m.sh(S + 414, 0); m.sh(S + 416, 0);
    m.sb(S + 1, 0); m.sb(S + 33, 0);
    m.sw(S + 48, 1024); m.sw(S + 44, 1024); m.sw(S + 40, 1024);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 28; j++) m.sw(S + 64 + 112 * i + 4 * j, 0);
      const q = (m.lw(S + 432) + 2244 * i) | 0;
      m.call(E.show, q);
      m.sb(q + 41, 1);
      m.sb(q + 2, 1); m.sb(q + 1, 1); m.sb(q, 1);
    }
  });

  P(0x800FA268, () => 0);                  // returns 0; no jal and no pointer word to it in the image (retail-unused)

  // ---- 800FA270: tick
  P(0x800FA270, (m, a) => {
    m.sw(A(0x800FAF60), (A(0x800FABF8) + Math.imul(m.lbu(a + 788), 0x1B4)) | 0);
    rc(m, 0x800F832C);
    const f = m.lw(a + F);
    if (f & 0x10000) m.sw(a + F, f | 0x8000);
    else {
      if (m.lbu(SC(m) + 33) === 0) rc(m, 0x800F9D78, a);
      const c = m.lw(a + 472);
      if (m.lhu(c + 22) < m.lhu(c + 20)) m.sh(SC(m) + 12, 0);
      else {
        const S = SC(m);
        m.sh(S + 14, m.lhu(S + 12));
        if (m.lh(S + 16) !== m.lhu(m.lw(a + 472) + 20)) m.sh(S + 12, m.lhu(S + 12) + 1);
        m.sh(SC(m) + 16, m.lhu(m.lw(a + 472) + 20));
      }
      jt(m, m.lw((A(0x800FABE0) + m.lh(a + 790) * 4) | 0), a);
      rc(m, 0x800F8018, a);
      const S = SC(m);
      m.sh(S + 18, m.lhu(S + 18) + 1);
      if (m.lw(a + F) & 16) { rc(m, 0x800F9A00, a); m.call(E.hitEnd, a); }
    }
    for (let i = 0; i < 3; i++) { const q = (m.lw(SC(m) + 432) + 2244 * i) | 0; m.call(E.part, q + 384, q + 368); }
    if (m.lh(0x800A8974) <= 0) {
      const S = SC(m);
      if (m.lbu(S + 1) !== 1) { m.sb(S + 1, 1); rc(m, 0x800F8D30, a, 1, 128); }
    }
    m.sw(a + 2204, A(0x800F9B34));
  });

  const api = { PORT, setBank(off) { OFF = off; }, bank: () => OFF };
  if (typeof module !== 'undefined') module.exports = api; else self.PORT13 = api;
})();
