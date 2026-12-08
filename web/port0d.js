// Record 0x0D (16/8 and the other rooms that place it), ported from the game's MIPS function by function
// (the zombie.js / port12.js / port0f.js / port0b.js / port0c.js method).
//
// Works on PSX-shaped memory through zombie.js's zMem. Checked by shadow testing (tools/vm/rshadow.js, PORT=port0d.js).
// Record-local addresses are bank-0 addresses through A().
// Source: re-decomp/decomp/enemprog/enem0d.c, with every width, sign and dropped argument checked against the
// disassembly of the loaded record (scratchpad r0ddis.py). Ghidra types the scratch pointer 0x800FF8CC as int* in
// some functions (so "+ n" there is +4n bytes) and as int in others; the offsets below are bytes.
// The per-actor scratch slot S (0x74 bytes at 0x800FF7E4 + 0x74 * slot, current one in 0x800FF8CC):
//   +0 speed (stat), +4 wing phase / circle side, +8 timer, +0xC flags, +0x10 avoid side, +0x14 avoid yaw,
//   +0x18/+0x1C step and count, +0x20 turn, +0x24 wall index, +0x28 wall height, +0x2C wall distance,
//   +0x30/+0x32 h target yaw / remaining, +0x34 lead distance (600), +0x38 attached actor (80077738),
//   +0x3C/+0x40 tongue sequence and index, +0x44/+0x48 damage window, +0x4C counter, +0x50..+0x58 hop step,
//   +0x60..+0x68 saved point, +0x70 count
// Record-wide: FF670 clip time, FF674 strike frame, FF678 clip frame, FF67C/FF680 hop frames, FF684 byte table,
//   FF6B8, FF6DC, FF7CC/7CE/7D0 h rotation, FF7D4 hit part index, FF8D0 pair flag (0xEB/0xEC).
(function () {
  let OFF = 0;
  const A = x => (x + OFF) >>> 0;
  const s16 = x => (x << 16) >> 16;
  const PORT = {};
  const P = (a, f) => { PORT[a.toString(16)] = f; return f; };
  const rc = (m, a, ...x) => { const f = PORT[a.toString(16)]; return f ? f(m, ...x) : m.call(A(a), ...x); };
  const jt = (m, fn, ...x) => { const f = PORT[((fn >>> 0) - OFF >>> 0).toString(16)]; return f ? f(m, ...x) : m.call(fn >>> 0, ...x); };
  const sdiv = (n, d) => d === 0 ? (n >= 0 ? -1 : 1) : (n / d) | 0;  // R3000 div, /0 included
  const E = { c54: 0x80080C54, bc0: 0x80080BC0, c2c: 0x80080C2C, b60: 0x80080B60, fdec: 0x8007FDEC, fde0: 0x8007FDE0,
    rotv2: 0x80083164, rotv: 0x8006FE90, stat: 0x800832D0, snd3: 0x80081B74, snd: 0x80081010, die: 0x8008063C,
    hitFx: 0x80081E94, hitEnd: 0x800809D8, ang: 0x800852B8, part: 0x80082A64, sqrt: 0x8002AB6C, atan: 0x8002C2DC,
    segdist: 0x8007C53C, side: 0x8007C740, d2: 0x8007C4D0, atk: 0x8008566C, atk2: 0x80084D44, bgm: 0x80080EEC,
    flagSet: 0x8008FD9C, flagGet: 0x8008FDF0, rand: 0x80011558 };
  const FL = 0x80063750, PX = 0x800A89C8, PZ = 0x800A89D0, PROT = 0x800A89F4, YAW = 0x1C6, F = 0x320;
  const SC = m => m.lw(A(0x800FF8CC));
  const sub = (m, a) => m.lh(a + 0x31C);
  const inc = (m, a) => m.sh(a + 0x31C, m.lh(a + 0x31C) + 1);
  const orF = (m, a, v) => m.sw(a + F, m.lw(a + F) | v);
  const andF = (m, a, v) => m.sw(a + F, m.lw(a + F) & v);
  const orS = (m, v) => { const S = SC(m); m.sw(S + 12, m.lw(S + 12) | v); };
  const andS = (m, v) => { const S = SC(m); m.sw(S + 12, m.lw(S + 12) & v); };
  const sC = m => m.lw(SC(m) + 12) >>> 0;
  const rnd = m => m.call(E.rand) & 0xFF;
  const clip = (m, a) => m.lw(a + 0x1D8);
  const yawAdd = (m, a, d) => m.sh(a + YAW, (m.lh(a + YAW) + d) & 0xFFF);
  const c54 = (m, a, s, c, t) => m.call(E.c54, a, s, c, t);
  const bc0 = (m, a, s, c) => m.call(E.bc0, a, s, c);
  const c2c = (m, a, c, t) => m.call(E.c2c, a, c, t);
  const advance = (m, a) => rc(m, 0x800F84E8, a, 1, 1);
  // back to flight: clip 3/0x11, wing bits off, perch bit on, mode 1
  const toFly = (m, a, t, keep) => {
    c54(m, a, 3, 0x11, t);
    m.sw(SC(m) + 12, (m.lw(SC(m) + 12) & keep) | 2);
    m.sh(a + 0x316, 1);
  };
  const trunc8 = v => (v < 0 ? v + 7 : v) >> 3;

  // ---- 800F81CC: wall ahead dropping below -2975 -> sub 8 (rand < 0xB2), unless perched/hanging
  P(0x800F81CC, (m, a) => {
    if (m.lw(a + F) & 0x40) return 0;
    if (rc(m, 0x800F8F10, a) < 0 && m.lw(SC(m) + 0x28) < -0xB9F) {
      if (rnd(m) < 0xB2 && (m.lw(a + F) & 0x200) === 0 && (sC(m) & 0x4000) === 0) { bc0(m, a, 8, m.lh(a + 0x85E)); return 1; }
    }
    return 0;
  });

  // ---- 800F8294: far (> 5000) and a deep wall ahead within 3000 -> sub 1 or 8
  P(0x800F8294, (m, a) => {
    const d = m.call(E.fdec, a);
    if (m.lw(a + F) & 0x40) return 0;
    if (d < 5001) return 0;
    if (rc(m, 0x800F8F10, a) === 0) return 0;
    const S = SC(m);
    if (m.lw(S + 0x2C) > 3000) return 0;
    if (m.lw(S + 0x28) >= -0xB9F) return 0;
    if (m.lw(S + 8) % 90 === 0) return 0;
    let n;
    if (rnd(m) < 0x4C) n = 1;
    else {
      if (m.lw(a + F) & 0x200) return 0;
      if (sC(m) & 0x4000) return 0;
      n = 8;
    }
    bc0(m, a, n, m.lh(a + 0x85E));
    return 1;
  });

  // ---- 800F83CC: the step sound. The game's own rule (opt.steps 'game', the default here, so shadow tests compare the
  // MIPS): a key-on every 32 frames on clip 1 (crawl) and every 16 on clips 2 and 0x11 (run), off the global frame
  // counter 0x800635A0 - not the animation, so the steps drift through the cycle (clip 1 is 91 frames, clip 0x11 14).
  // 80081B74(actor, 12, 5): note 12 on one of 3 positional channels past 1000 units (volume and pan by distance,
  // 80081D5C moves them each frame), else note 5 through 80081010.
  // opt.steps 'anim' (the web viewer's worker sets it; user report 2026-10-04: "the step sound for licker plays at equal
  // intervals instead of contact points in animation", "I would use animation as a basis for contact"): the same call,
  // fired when the animation reaches a limb's contact. The playback state is the seq-0 control block *(actor + 0x1D4):
  // +0x10 frames left of the key, +0x12 frames per key, +0x14 from-key, +0x16 to-key, +0xD speed (0x10 a frame); the
  // pose of a frame is interpolated before the countdown, so the state after the frame names it: 16e>16f with 0 left at
  // 1 frame a key draws key 16e. The from-key runs up the clip and jumps back at the seam (clip 1: 5>6 .. 0x32>5).
  // A state's phase is from-key + (frames per key - frames left) / frames per key, less the clip's first key, modulo the
  // cycle's length (a label for the state; the contacts below are in the same labels). A clip's first key is the short
  // at clip * 4 in the actor's clip table (*(actor + 0x274)); its cycle ends 3 words before the next clip's first key
  // (clip 1: keys 5..0x32, then its loop jump 0x81000005 and clip 2's reverse-loop word 0x8000003D).
  // The record runs before this frame's animation step, so the step that comes is predicted from the last one and the
  // sound fires in the frame whose drawn state is the contact; contacts are handled once each, up to the phase the
  // coming step lands on. Measured live (7/2, trace of 80081B74): every key-on in the frame whose state is a contact.
  // Contacts: a limb tip (coords 11 Lleg, 12 Rleg, 17 Larm, 18 Rarm; the highest corner) crossing the floor plane (model
  // y 0) downward, measured from the game's own poses in game mode (clips 1 and 0x11) and from survivor.py's player,
  // which gives the same states and poses since its control-table fix (clip 2). Clip 1, the crawl (2 frames a key,
  // 91-frame cycle): Rarm 0x17 + .5, Lleg 0x1B + 1, Larm 0x2F + .5, Rleg 0x31 + 1. Clip 2 (2 frames a key, 0x35..0x3D,
  // 17 frames): Lleg + Rarm together at 0x38 + 1, Rleg + Larm together at 0x35 + .5. Clip 0x11, the run (1 frame a key,
  // 0x16E..0x17B, 14 frames): Lleg at 0x16E + 1, Rleg 2 frames later (0x170 + 1, not sounded: one sound for the hind
  // pair), Larm at 0x179 + 1; the right claw never rises above the floor plane, so it has no contact. OPEN: the run's
  // sounds (one per pair, Rleg merged) are to be confirmed frame by frame with the user (catalog OBJ_0D clip 17
  // frames 0 / 2 / 11; clip 1 frames 36 / 45 / 84 / 89; clip 2 frames 0 / 7).
  // s: first key, n: keys in the cycle, at: contacts (key + fraction).
  // Clip 1, chosen by the user frame by frame (2026-10-04, catalog OBJ_0D clip 1 = two identical 91-frame cycles,
  // "48 and 93, there are two sounds so these are good"): two sounds a cycle, the hind legs landing - frame 48 (Lleg,
  // its joint lowest at 48..50) and frame 93 = cycle frame 2 (Rleg, lowest at 0..1). Catalog frame j draws state
  // 5 + (j + 1) / 2: 48 -> 0x1D + .5, 2 -> 6 + .5. The four geometric crossings above (Rarm/Lleg/Larm/Rleg at
  // frames 36/45/84/89) sounded every limb and are replaced.
  const STEPS = {1: {s: 5, n: 46, at: [0x1D + 0.5, 0x06 + 0.5]},
    2: {s: 0x35, n: 9, at: [0x35 + 0.5, 0x38 + 1]}, 0x11: {s: 0x16E, n: 14, at: [0x16E + 1, 0x179 + 1]}};
  const opt = { steps: 'game' }, stepAt = new Map();   // stepAt: actor -> {c: clip, q: phase, d: last step, e: handled to}
  P(0x800F83CC, (m, a) => {
    const c = m.lh(a + 0x85E);
    if (opt.steps === 'anim') {
      const R = STEPS[c], k = m.lw(a + 0x1D4) >>> 0;
      if (!R || k < 0x80000000) { stepAt.delete(a); return; }
      const ci = m.lhu(k + 0x14), rf = m.lhu(k + 0x10), tf = m.lhu(k + 0x12);
      if (ci < R.s || ci >= R.s + R.n || !tf || rf > tf) { stepAt.delete(a); return; }   // the blend in (0x29C2 > start)
      const ph = x => ((x - R.s) % R.n + R.n) % R.n, q = ph(ci + (tf - rf) / tf), s = stepAt.get(a);
      if (!s || s.c !== c) { stepAt.set(a, {c, q, d: 0, e: q}); return; }
      let d = ph(q - s.q + R.s);
      if (!(d > 0 && d < R.n / 2)) d = s.d;                 // held, or a jump: keep the last step
      const end = ph(q + d + R.s), len = ph(end - s.e + R.s);
      let e = s.e;
      if (len > 0 && len < R.n / 2) {
        if (R.at.some(x => { const o = ph(ph(x) - s.e + R.s); return o > 0 && o <= len; })) m.call(E.snd3, a, 12, 5);
        e = end;
      }
      stepAt.set(a, {c, q, d, e});
      return;
    }
    let u;
    if (c === 2 || c === 0x11) u = m.lw(0x800635A0) & 0xF;
    else if (c === 1) u = m.lw(0x800635A0) & 0x1F;
    else return;
    if (u === 0) m.call(E.snd3, a, 12, 5);
  });

  // ---- 800F844C: back to flight (clip 3/0x11 mode 2), speed stat 1
  P(0x800F844C, (m, a) => {
    c54(m, a, 3, 0x11, 2);
    const v = s16(m.call(E.stat, a, 1));
    const S = SC(m), f = m.lw(S + 12);
    m.sw(S, v); m.sw(S + 8, 0); m.sw(S + 12, (f & 0xFFFFFC7F) | 2);
  });

  // ---- 800F84B4(a, v): bytes a+1 .. a+count-1 = v (part visibility)
  P(0x800F84B4, (m, a, v) => {
    for (let i = 1; i < m.lbu(a + 0x28); i++) m.sb(a + i, v);
  });

  // ---- 800F84E8(a, i, k): the end bit of animation track i (keyword k from the end)
  P(0x800F84E8, (m, a, i, k) => {
    const c = m.lw(a + i * 4 + 0x1D4), t = (m.lw(m.lw(a + 0x88C) + 8) + 4) | 0;
    if (m.lb(c + 13) >= 0) return m.lw((k * 4 + m.lhu(c + 0x16) * 4 + t) | 0) >>> 31;
    return m.lw((t + m.lhu(c + 0x14) * 4 - k * 4) | 0) >>> 31;
  });

  // ---- 800F854C(a, v): every track's direction byte = v, frame 0
  P(0x800F854C, (m, a, v) => {
    const n = m.lw(a + 0x1D0);
    for (let i = 0; i < n; i++) { const p = m.lw(a + 0x1D4 + 4 * i); m.sb(p + 13, v); m.sh(p + 0x10, 0); }
  });

  // ---- 800F8590(rot, out, d): out = rot-matrix x (0, 0, d << 5), each word >> 5 rounded on bit 4
  P(0x800F8590, (m, r, o, d) => {
    const sp = m.push(80), M = sp + 16, V = sp + 48;
    for (let i = 0; i < 32; i += 4) m.sw(M + i, m.lw(0x80066320 + i));
    m.sh(V, 0); m.sh(V + 2, 0); m.sh(V + 4, d << 5);
    m.call(0x8002B62C, r, M); m.call(0x8002AF0C, M); m.call(0x8002AF3C, M);
    m.call(0x8002B0EC, V, o, sp + 56);
    const b = [m.lbu(o) >> 4, m.lbu(o + 4) >> 4, m.lbu(o + 8) >> 4];
    m.sw(o, m.lw(o) >> 5); m.sw(o + 8, m.lw(o + 8) >> 5); m.sw(o + 4, m.lw(o + 4) >> 5);
    for (let i = 0; i < 3; i++) if (b[i] >= 8) m.sw(o + 4 * i, (m.lw(o + 4 * i) + 1) | 0);
    m.pop(80);
  });

  // ---- 800F86FC(p, q): planar distance
  P(0x800F86FC, (m, p, q) => {
    const dx = (m.lw(p) - m.lw(q)) | 0, dz = (m.lw(p + 8) - m.lw(q + 8)) | 0;
    return m.call(E.sqrt, (Math.imul(dx, dx) + Math.imul(dz, dz)) | 0);
  });

  // ---- 800F874C(a, w): distance from the actor to list-1 wall w
  P(0x800F874C, (m, a, w) => {
    const f = m.push(0x20), s = (m.lw(0x800B63DC) + w * 16) | 0;
    m.sw(f, m.lw(s)); m.sw(f + 8, m.lw(s + 4)); m.sw(f + 0x10, m.lw(s + 8)); m.sw(f + 0x18, m.lw(s + 12));
    const r = m.call(E.segdist, f, f + 0x10, a + 0x198);
    m.pop(0x20); return r;
  });

  // ---- 800F87A8: side of the player relative to the facing
  P(0x800F87A8, (m, a) => {
    const sp = m.push(40), B = sp + 16;
    m.call(E.rotv2, a + 0x1C4, B, -100);
    for (let i = 0; i < 12; i += 4) m.sw(B + i, (m.lw(B + i) + m.lw(a + 0x198 + i)) | 0);
    const r = m.call(E.side, a + 0x198, B, m.lw(PX), m.lw(PZ));
    m.pop(40); return r;
  });

  // ---- 800F8830(a, w): the player is inside the +-w x 11 cone ahead (upside-down actors mirror the yaw)
  P(0x800F8830, (m, a, w) => {
    const sp = m.push(80), V = sp + 48, B1 = sp + 32, B2 = sp + 16;
    m.sh(V + 4, 0); m.sh(V, 0);
    const y = m.lhu(a + YAW);
    m.sh(V + 2, y);
    if (m.lw(a + F) & 0x200) {
      if (m.lhu(a + 0x1C4) & 0x800) m.sh(V + 2, y - 0x800);
    } else if ((m.lhu(a + 0x1C4) & 0xFFF) === 0x800 && (m.lhu(a + 0x1C8) & 0xFFF) === 0x800) m.sh(V + 2, y - 0x800);
    const k = Math.imul(w, 11);
    m.sh(V + 2, m.lhu(V + 2) + k);
    m.call(E.rotv, V, B1, 100);
    m.sw(B1, (m.lw(B1) + m.lw(a + 0x198)) | 0); m.sw(B1 + 8, (m.lw(B1 + 8) + m.lw(a + 0x1A0)) | 0);
    m.sh(V + 2, m.lhu(V + 2) - 2 * k);
    m.call(E.rotv, V, B2, 100);
    m.sw(B2, (m.lw(B2) + m.lw(a + 0x198)) | 0); m.sw(B2 + 8, (m.lw(B2 + 8) + m.lw(a + 0x1A0)) | 0);
    let r = 0;
    if (m.call(E.side, a + 0x198, B1, m.lw(PX), m.lw(PZ)) > 0 && m.call(E.side, a + 0x198, B2, m.lw(PX), m.lw(PZ)) < 0) r = 1;
    m.pop(80); return r;
  });

  // ---- 800F89B8(p, q): index of the list-1 wall the segment p->q crosses from its front, else -1
  P(0x800F89B8, (m, p, q) => {
    const n = m.lbu(0x800B63D8);
    let w = m.lw(0x800B63DC);
    for (let i = 0; i < n; i++, w = (w + 16) | 0) {
      const x1 = m.lw(w), z1 = m.lw(w + 4), x2 = m.lw(w + 8), z2 = m.lw(w + 12);
      const px = m.lw(p), pz = m.lw(p + 8), dz = (m.lw(q + 8) - pz) | 0, dx = (m.lw(q) - px) | 0;
      const c6 = (Math.imul((z2 - z1) | 0, (px - x1) | 0) - Math.imul((x2 - x1) | 0, (pz - z1) | 0)) | 0;
      const s3 = c6 > 0 ? 1 : -1;
      const s8 = ((Math.imul((z2 - z1) | 0, (m.lw(q) - x1) | 0) - Math.imul((x2 - x1) | 0, (m.lw(q + 8) - z1) | 0)) | 0) < 1 ? -1 : 1;
      const s4 = ((Math.imul(dz, (x1 - px) | 0) - Math.imul(dx, (z1 - pz) | 0)) | 0) < 1 ? -1 : 1;
      const s9 = ((Math.imul(dz, (x2 - px) | 0) - Math.imul(dx, (z2 - pz) | 0)) | 0) < 1 ? -1 : 1;
      if (s3 * s8 < 0 && s4 * s9 < 0 && c6 < 1) return i;
    }
    return -1;
  });

  // step of d x 20 along the facing from the actor into B (stack)
  const ahead = (m, a, B, d) => {
    m.call(E.rotv2, a + 0x1C4, B, -d);
    for (let i = 0; i < 12; i += 4) m.sw(B + i, (Math.imul(m.lw(B + i), 20) + m.lw(a + 0x198 + i)) | 0);
  };
  // ---- 800F8B60(a, d, out): the wall crossed by a step of d x 20; *out = distance from the player to the step end
  P(0x800F8B60, (m, a, d, o) => {
    const sp = m.push(40), B = sp + 16;
    ahead(m, a, B, d);
    m.sw(o, m.call(E.d2, PX, B));
    const r = rc(m, 0x800F89B8, a + 0x198, B);
    m.pop(40); return r;
  });
  // ---- 800F8C34(a, d): the wall crossed by a step of d x 20
  P(0x800F8C34, (m, a, d) => {
    const sp = m.push(40), B = sp + 16;
    ahead(m, a, B, d);
    const r = rc(m, 0x800F89B8, a + 0x198, B);
    m.pop(40); return r;
  });

  // ---- 800F8CE4(p, q): index of the list-2 wall (stride 0x14) the segment p->q crosses, else -1
  P(0x800F8CE4, (m, p, q) => {
    const n = m.lbu(0x800B63E0);
    let w = m.lw(0x800B63E4);
    for (let i = 0; i < n; i++, w = (w + 20) | 0) {
      const x1 = m.lw(w), z1 = m.lw(w + 4), x2 = m.lw(w + 8), z2 = m.lw(w + 12);
      const px = m.lw(p), pz = m.lw(p + 8), dz = (m.lw(q + 8) - pz) | 0, dx = (m.lw(q) - px) | 0;
      const s3 = ((Math.imul((z2 - z1) | 0, (px - x1) | 0) - Math.imul((x2 - x1) | 0, (pz - z1) | 0)) | 0) < 1 ? -1 : 1;
      const s7 = ((Math.imul((z2 - z1) | 0, (m.lw(q) - x1) | 0) - Math.imul((x2 - x1) | 0, (m.lw(q + 8) - z1) | 0)) | 0) < 1 ? -1 : 1;
      const s4 = ((Math.imul(dz, (x1 - px) | 0) - Math.imul(dx, (z1 - pz) | 0)) | 0) < 1 ? -1 : 1;
      const s8 = ((Math.imul(dz, (x2 - px) | 0) - Math.imul(dx, (z2 - pz) | 0)) | 0) < 1 ? -1 : 1;
      if (s3 * s7 < 0 && s4 * s8 < 0) return i;
    }
    return -1;
  });

  // ---- 800F8E88(a, w): distance from the actor to list-2 wall w
  P(0x800F8E88, (m, a, w) => {
    const f = m.push(0x20), s = (m.lw(0x800B63E4) + w * 20) | 0;
    m.sw(f, m.lw(s)); m.sw(f + 8, m.lw(s + 4)); m.sw(f + 0x10, m.lw(s + 8)); m.sw(f + 0x18, m.lw(s + 12));
    const r = m.call(E.segdist, f, f + 0x10, a + 0x198);
    m.pop(0x20); return r;
  });
  // ---- 800F8EEC(w): list-2 wall w's height word
  P(0x800F8EEC, (m, w) => m.lw((m.lw(0x800B63E4) + w * 20 + 16) | 0));

  // ---- 800F8F10: list-2 wall 100 x 20 ahead -> S+0x24 index, S+0x2C distance, S+0x28 height (returned), else 0
  P(0x800F8F10, (m, a) => {
    const sp = m.push(40), B = sp + 16;
    ahead(m, a, B, 100);
    const w = rc(m, 0x800F8CE4, a + 0x198, B);
    m.pop(40);
    m.sw(SC(m) + 0x24, w);
    if (w < 0) return 0;
    m.sw(SC(m) + 0x2C, rc(m, 0x800F8E88, a, w));
    const v = rc(m, 0x800F8EEC, m.lw(SC(m) + 0x24));
    m.sw(SC(m) + 0x28, v);
    return v;
  });

  // ---- 800F9004: the first quadrant yaw (yaw & 0xC00, +0x400, -0x400) with no list-2 wall ahead, else -1
  P(0x800F9004, (m, a) => {
    const y = m.lhu(a + YAW), S0 = SC(m), w0 = m.lw(S0 + 0x24), h0 = m.lw(S0 + 0x28);
    const tries = [y & 0xC00, (y + 0x400) & 0xC00, (y - 0x400) & 0xC00];
    let i = 0;
    for (; i < 3; i++) {
      m.sh(a + YAW, tries[i]);
      if (!(rc(m, 0x800F8F10, a) >= 0 || w0 !== m.lw(SC(m) + 0x24))) break;
    }
    if (i === 3) m.sh(a + YAW, 0xFFFF);
    const S = SC(m), r = m.lh(a + YAW);
    m.sw(S + 0x24, w0); m.sw(S + 0x28, h0);
    m.sh(a + YAW, y);
    return r;
  });

  // ---- 800F9100: turn 0x20 a frame toward S+0x30 while S+0x32 lasts (flag 0x400 left, 0x800 right)
  P(0x800F9100, (m, a) => {
    let S = SC(m);
    if (m.lw(S + 12) & 0x400) {
      const u = (m.lhu(S + 0x32) - 0x20) & 0xFFFF;
      m.sh(S + 0x32, u);
      if (s16(u) < 0) { m.sh(a + YAW, m.lhu(S + 0x30)); m.sw(S + 12, m.lw(S + 12) & 0xFFFFFBFF); }
      else m.sh(a + YAW, m.lh(a + YAW) + 0x20);
    }
    S = SC(m);
    if (m.lw(S + 12) & 0x800) {
      const u = (m.lhu(S + 0x32) - 0x20) & 0xFFFF;
      m.sh(S + 0x32, u);
      if (s16(u) < 0) { m.sh(a + YAW, m.lhu(S + 0x30)); m.sw(S + 12, m.lw(S + 12) & 0xFFFFF7FF); return; }
      m.sh(a + YAW, m.lh(a + YAW) - 0x20);
    }
  });

  // ---- 800F91E0(a, pt): steer the velocity toward pt; the turn rate falls with the cosine (table 0x28 .. 6)
  const TURN = [0x28, 0x24, 0x20, 0x1C, 0x18, 0x14, 0x10, 0xC, 8, 6];
  P(0x800F91E0, (m, a, pt) => {
    m.call(E.rotv2, a + 0x1C4, a + 0x87C, m.lh(a + 0x866));
    const vx = m.lw(a + 0x87C), vz = m.lw(a + 0x884);
    const s0 = s16(m.lhu(pt) - m.lhu(a + 0x198)), s1 = s16(m.lhu(pt + 8) - m.lhu(a + 0x1A0));
    const l1 = m.call(E.sqrt, (Math.imul(vx, vx) + Math.imul(vz, vz)) | 0);
    const l2 = m.call(E.sqrt, (Math.imul(s0, s0) + Math.imul(s1, s1)) | 0);
    const c = sdiv((Math.imul(m.lw(a + 0x87C), s0) + Math.imul(m.lw(a + 0x884), s1)) << 12, Math.imul(l1, l2));
    if (c >= 4097) return;
    const k = (Math.imul(c, 10)) >> 12;
    let t = (k >>> 0) < 10 && k !== 0 ? TURN[k] : 0x28;
    const sp = m.push(40), B = sp + 16;
    m.sw(B + 4, 0);
    m.sw(B, (m.lw(a + 0x198) + m.lw(a + 0x87C)) | 0); m.sw(B + 8, (m.lw(a + 0x1A0) + m.lw(a + 0x884)) | 0);
    if (m.call(E.side, a + 0x198, B, m.lw(pt), m.lw(pt + 8)) < 1) t = -t;
    m.pop(40);
    m.sh(a + YAW, (m.lh(a + YAW) + t) & 0xFFF);
  });

  // ---- 800F93C8: cruise. Wall-avoid steer +-0x2C when hugging a wall (flag 0x20), else straight on
  P(0x800F93C8, (m, a) => {
    let iS = SC(m), t = 0;
    const tail = () => { m.sw(iS + 12, m.lw(iS + 12) | 0x40000); };
    if ((m.lw(a + F) & 0x20) === 0) {
      if ((m.lw(a + F) & 0x80000) === 0) {
        m.call(E.rotv2, a + 0x1C4, a + 0x87C, m.lh(a + 0x866));
        m.sh(a + YAW, m.lh(a + YAW) + t); return;
      }
      m.sw(SC(m) + 4, 2);
      t = 0; tail();
      m.sh(a + YAW, m.lh(a + YAW) + t); return;
    }
    const d = m.call(E.fdec, a);
    const y = m.lh(a + YAW);
    const sp = m.push(40), O1 = sp + 16, O2 = sp + 20;
    m.sh(a + YAW, (y + 0x400) & 0xFFF);
    let w1 = rc(m, 0x800F8B60, a, -m.lh(a + 0x866), O1);
    m.sh(a + YAW, (m.lh(a + YAW) - 0x800) & 0xFFF);
    let w2 = rc(m, 0x800F8B60, a, -m.lh(a + 0x866), O2);
    const d1 = m.lw(O1), d2 = m.lw(O2);
    m.pop(40);
    iS = SC(m);
    m.sh(a + YAW, y);
    t = 0;
    if ((m.lw(iS + 12) & 0x4000) === 0) {
      if (w1 === -1 && d1 < d) w1 = 0;
      if (w2 === -1 && d2 < d) w2 = 0;
    }
    if (w1 === -1) t = 0x2C;
    else if (w2 === -1) t = -0x2C;
    else {
      const w = rc(m, 0x800F8F10, a);
      if (!(w >= 0 || m.lw(SC(m) + 0x28) > -0xBA0 || (m.lw(a + F) & 0x200))) {
        if ((sC(m) & 0x4000) === 0) bc0(m, a, 8, m.lh(a + 0x85E));
        else {
          const e = m.call(E.fde0, a);
          iS = SC(m);
          if (e <= 3000) { m.sw(iS + 4, 2); t = 0; tail(); }
        }
      }
    }
    m.sh(a + YAW, m.lh(a + YAW) + t);
  });

  // ---- 800F95D0(a, pt): turn 0x60 toward pt's side
  P(0x800F95D0, (m, a, pt) => {
    const sp = m.push(48), B = sp + 16, V = sp + 32;
    m.sh(V, m.lhu(a + 0x1C4)); m.sh(V + 2, m.lhu(a + YAW)); m.sh(V + 4, m.lhu(a + 0x1C8));
    m.call(E.rotv2, V, B, -100);
    m.sw(B, (m.lw(B) + m.lw(a + 0x198)) | 0); m.sw(B + 8, (m.lw(B + 8) + m.lw(a + 0x1A0)) | 0);
    const s = m.call(E.side, a + 0x198, B, m.lw(pt), m.lw(pt + 8)) < 0 ? -0x60 : 0x60;
    m.pop(48);
    m.sh(a + YAW, (m.lh(a + YAW) + s) & 0xFFF);
    return s;
  });

  // ---- 800F9680(a, pt): pt outside the 12 x 11 cone -> turn toward it
  P(0x800F9680, (m, a, pt) => rc(m, 0x800F8830, a, 12) === 0 ? rc(m, 0x800F95D0, a, pt) : 0);

  // ---- 800F96C8: take off / perch decision while sitting
  P(0x800F96C8, (m, a) => {
    const c = (m.lw(a + F) & 0x10) !== 0
      || (m.lbu(0x800635D0) !== 0 && m.lw(0x8006356C) >= 0 && m.lw(0x80063570) >= 0)
      || m.call(E.fde0, a) < 0x7D1
      || ((sC(m) & 0x2000) !== 0 && m.call(E.fde0, a) < 0x1389)
      || ((sC(m) & 0x1000) === 0 && m.lw(0x800B4058) < -0x50);
    if (!c) return;
    if ((sC(m) & 0x3000) !== 0 && m.lw(a + 0x19C) !== 0) {
      c54(m, a, 12, 0x12, 2); m.sh(a + 0x862, 6); m.sh(a + 0x316, 2); return;
    }
    if (sC(m) & 1) {
      c54(m, a, 1, 0x16, 4);
      const S = SC(m); m.sw(S + 12, ((m.lw(S + 12) | 8) & ~1) | 2);
      m.sh(a + 0x862, 6); return;
    }
    if (m.lw(a + F) & 0x10) { rc(m, 0x800F844C, a); return; }
    const r = m.call(E.rand, a) & 1;
    const S = SC(m);
    m.sw(S + 8, r * 30 + 2);
    m.sw(S + 12, m.lw(S + 12) | 5);
    c54(m, a, 1, 0x16, 4);              // a3 = 4 (Ghidra drops it: the register doubles as a shift amount)
  });

  // ---- 800F98C0 (falls into 98C8 with S): sit timer; at 0 -> sub 1/4
  P(0x800F98C0, (m, a) => {
    const S = SC(m);
    if ((m.lw(S + 12) & 0x3000) !== 0 && m.lw(a + 0x19C) !== 0) return;
    const t = m.lw(S + 8);
    if (t === 0) return;
    m.sw(S + 8, t - 1);
    if (t - 1 >= 1) return;
    m.sw(S + 12, m.lw(S + 12) & 0xFFFFFFFA);
    bc0(m, a, 1, 4);
  });

  // ---- 800F9940: attack choice by distance: -1 none, 0 swoop, 1 bite, 2 grab, 3 dive
  P(0x800F9940, (m, a) => {
    const d = m.call(E.fdec, a);
    if (d > 6000) { andS(m, 0xFFFFFC7F); return -1; }
    if (((d - 3000) >>> 0) < 3000 && (sC(m) & 0x80) === 0) {
      orS(m, 0x80);
      if (rnd(m) > 0xFE) return -1;
      if (m.lw(a + F) & 0x200) return -1;
      if (rc(m, 0x800F89B8, a + 0x198, PX) >= 0) return -1;
      return 0;
    }
    if (((d - 1000) >>> 0) > 1999 || (sC(m) & 0x100) !== 0) {
      if (d > 999) return -1;
      if ((sC(m) & 0x200) === 0) { orS(m, 0x200); return 3; }
      return -1;
    }
    orS(m, 0x100);
    const r = rnd(m), S = SC(m);
    let f = m.lw(S + 12);
    if ((f & 0x200000) === 0) {
      if (r < 0x80) return 2;
      if (r < 0x72) return 3;
    } else {
      f &= 0xFFDFFFFF; m.sw(S + 12, f);
      if (r < 0xB3) return 2;
      if (r < 0x7A) return 3;
    }
    if (d > 0x5DB) return 3;
    if (m.lw(S + 0x70) > 0) { m.sw(S + 12, f & 0xFF7FFFFF); return 2; }
    return 1;
  });

  // ---- 800F9B18 (v0 = 0x800B4058, falls into 9B20): idle 600 frames without a trigger -> sub 2
  P(0x800F9B18, (m, a) => {
    const g = m.lw(0x800B6390);
    const c = (m.lw(0x800B4058) < -0x50 && m.call(E.fde0, a) < 0x1F41)
      || (g & 1) !== 0 || ((g >> 1 & 1) !== 0 && m.call(E.fde0, a) < 0xBB9)
      || (m.lbu(0x800635D0) !== 0 && m.lw(0x8006356C) >= 0 && m.lw(0x80063570) >= 0)
      || (m.lw(a + F) & 0x40000) !== 0;
    const S = SC(m);
    if (c) { m.sw(S + 8, 0); return 0; }
    const t = (m.lw(S + 8) + 1) | 0;
    m.sw(S + 8, t);
    if (t <= 599) return 0;
    m.sw(S + 12, m.lw(S + 12) & 0xFFFFFFF9);
    c54(m, a, 2, m.lh(a + 0x85E), 2);
    const v = s16(m.call(E.stat, a, 0));
    m.sw(SC(m), v);
    return 1;
  });

  // ---- 800F9C68: hanging, player in the cone and above ground -> run the attack choice
  P(0x800F9C68, (m, a) => {
    if (!((m.lw(a + F) & 0x40) && rc(m, 0x800F8830, a, 12) !== 0 && m.lw(a + 0x19C) >= 0)) return;
    orS(m, 0x800000);
    const r = rc(m, 0x800F9940, a);
    if (r === 1) { m.sw(SC(m) + 0x70, (m.lw(SC(m) + 0x70) + 1) | 0); c54(m, a, 5, 13, 4); }
    else if (r === 0) {
      orS(m, 0x14); c54(m, a, 1, 0x16, 4);
      m.sw(SC(m) + 0x20, s16(m.call(E.ang, 0x800A89B0, a + 0x198)));
    } else if (r === 2) { orS(m, 0x24); c54(m, a, 1, 0x16, 4); }
    else if (r === 3) {
      bc0(m, a, rnd(m) < 0x80 ? 4 : 0x18, m.lh(a + 0x85E));
      andS(m, 0xFFFAFFFF);
    }
  });

  // ---- 800F9E18 (v0 = S, falls into 9E20): walk around list-1 walls (S+0x10 side, S+0x14 target)
  P(0x800F9E18, (m, a) => {
    if (m.lw(SC(m) + 0x10) === 0) {
      const decide = () => {
        const w0 = rc(m, 0x800F8C34, a, 100);
        if (w0 === -1 && rc(m, 0x800F8830, a, 0x5A) !== 0) return 0;
        const y = m.lh(a + YAW);
        m.sh(a + YAW, (y + 0x400) & 0xFFF);
        const w1 = rc(m, 0x800F8C34, a, 0x32);
        m.sh(a + YAW, (m.lh(a + YAW) - 0x800) & 0xFFF);
        const w2 = rc(m, 0x800F8C34, a, 0x32);
        m.sh(a + YAW, y);
        const sd = rc(m, 0x800F87A8, a);
        if (sd < 0) { if (w2 === -1) return 2; }
        else if (w1 === -1) return 1;
        if (w0 === w1 && w0 !== -1) return 2;
        if (w0 === w2 && w0 !== -1) return 1;
        let f30 = false;
        if (w1 === -1) f30 = true;
        else { if (w2 === -1 && sd < 0) return 2; if (w1 === -1) f30 = true; }
        if (f30) {
          if (w2 !== -1 && sd >= 0) return 1;
          if (w1 === -1 && w2 === -1) return sd >= 0 ? 1 : 2;
        }
        if (rc(m, 0x800F874C, a, w0) >= 500) return 0;
        const y2 = m.lh(a + YAW);
        m.sh(a + YAW, (y2 + 0x200) & 0xFFF);
        const v1 = rc(m, 0x800F8C34, a, 100);
        m.sh(a + YAW, (m.lh(a + YAW) - 0x400) & 0xFFF);
        const v2 = rc(m, 0x800F8C34, a, 100);
        m.sh(a + YAW, y2);
        if (v1 === -1) { if (v2 !== -1) return 1; }
        else if (v2 === -1) return 2;
        const e2 = rc(m, 0x800F874C, a, w2), e1 = rc(m, 0x800F874C, a, w1);
        if (e1 < e2) return w0 !== -1 ? 2 : 0;
        return w0 !== -1 ? 1 : 0;
      };
      const r = decide(), S = SC(m);
      m.sw(S + 0x10, r);
      if (r === 1 || r === 2) {
        const u = m.lhu(a + YAW) & 0xFFF;
        m.sh(a + YAW, u + 0x1000);
        m.sw(S + 0x14, u + (r === 1 ? 0x1400 : 0xC00));
      }
    }
    const r = m.lw(SC(m) + 0x10);
    if (r === 1) m.sh(a + YAW, m.lh(a + YAW) + 0x58);
    else if (r === 2) m.sh(a + YAW, m.lh(a + YAW) - 0x58);
    else { if (r === 0) m.call(E.rotv2, a + 0x1C4, a + 0x87C, m.lh(a + 0x866)); return; }
    if (rc(m, 0x800F8C34, a, 100) === -1) {
      const S = SC(m);
      m.sh(a + YAW, m.lhu(a + YAW) & 0xFFF);
      m.sw(S + 0x10, 0);
    }
  });

  // ---- 800FA14C: the player is in control
  P(0x800FA14C, m => m.lw(0x800B7F6C) === 1 && m.lw(0x800A3040) === 0 ? 1 : 0);

  const partByte = (m, a) => m.lbu((a + m.lw(A(0x800FF7D4)) + 0x32B) | 0);

  // ---- 800FA174: hit reaction (alive)
  P(0x800FA174, (m, a) => {
    if (m.lw(a + F) & 0x200) {
      if ((sC(m) & 0x8000) === 0) return;
      c54(m, a, 14, 11, 4); m.sh(a + 0x862, 5); m.sh(a + 0x316, 2); return;
    }
    if (m.lw(a + 0x19C) < 0) { c54(m, a, 12, 0x12, 2); m.sh(a + 0x862, 6); m.sh(a + 0x316, 2); return; }
    const c = m.lh(a + 0x85E);
    if (c === 14 || c === 8) {
      const md = m.lh(a + 0x316);
      if (md === 2 || md === 3) return;
    } else if (c >= 0x14 && c <= 0x15) {
      if ((m.call(E.rand) & 7) === 0) { c54(m, a, 0x10, 14, 0x10); m.sh(a + 0x862, 8); m.sh(a + 0x316, 2); }
    } else {
      const b = partByte(m, a);
      if (b === 1 || b === 2 || b === 5 || b === 6) return;
      if (b === 0 || b === 7) {
        if (rnd(m) <= 11) { c54(m, a, 0x10, 14, 0x10); m.sh(a + 0x862, 8); m.sh(a + 0x316, 2); }
      } else if (b === 3 || b === 4) {
        if (rnd(m) <= 11) { c54(m, a, 0x11, 8, m.lw(A(0x800FF670))); m.sh(a + 0x862, 2); m.sh(a + 0x316, 2); }
      }
    }
    andS(m, 0xFFFF7FFF);
  });

  // ---- 800FA374: death reaction
  P(0x800FA374, (m, a) => {
    if (m.lh(a + 0x316) === 3) return;
    m.call(E.die, a, m.lh(a + 0x850));
    if (m.lw(a + F) & 0x200) { c54(m, a, 15, 15, 2); m.sh(a + 0x862, 0); m.sh(a + 0x316, 3); return; }
    if (m.lw(a + 0x19C) < 0) { c54(m, a, 12, 0x12, 2); m.sh(a + 0x862, 6); m.sh(a + 0x316, 3); return; }
    const b = partByte(m, a);
    if (b === 0 || b === 1 || b === 6 || b === 7) { c54(m, a, 0x10, 14, 0x10); m.sh(a + 0x862, 8); }
    else if (b >= 2 && b <= 5) { c54(m, a, 0x11, 8, m.lw(A(0x800FF670))); m.sh(a + 0x862, 2); }
    m.sh(a + 0x316, 3);
  });

  // ---- 800FA49C: damage tally. FF7D4 = i or i+1 (adjacent compare, as the code does); 1 = still alive
  P(0x800FA49C, (m, a) => {
    andS(m, 0xFFFF7FFF);
    const n = m.lh(a + 0x324);
    let k = 0;
    for (let i = 0; i < n; i++) {
      k = i;
      if (m.lh(a + 0x33A + 2 * (i + 1)) < m.lh(a + 0x33A + 2 * i)) k = i + 1;
    }
    m.sw(A(0x800FF7D4), k);
    const S = SC(m);
    if (m.lh(a + 0x324) < 0) return m.lh(a + 0x31E) > 0 ? 1 : 0;
    for (let i = 0; ; i++) {
      const p = a + 2 * i;
      if (m.lw(a + F) & 0x200) {
        if (m.lw(S + 0x44) === 0) { m.sw(S + 0x44, 60); m.sw(S + 0x48, 0); }
        else {
          const v = (m.lw(S + 0x48) + m.lh(p + 0x330)) | 0;
          m.sw(S + 0x48, v);
          if (v >= 100) { m.sw(S + 0x44, 0); m.sw(S + 12, m.lw(S + 12) | 0x8000); }
        }
      }
      if (m.lh(p + 0x330) >= 31) m.sw(S + 12, m.lw(S + 12) | 0x8000);
      const h = (m.lhu(a + 0x31E) - m.lhu(p + 0x330)) & 0xFFFF;
      m.sh(a + 0x31E, h);
      if (s16(h) <= 0) return 0;
      if (m.lh(a + 0x324) < i + 1) break;
    }
    return m.lh(a + 0x31E) > 0 ? 1 : 0;
  });

  // ---- 800FA600: hit. Tally; alive -> sound 1 + reaction, dead -> sound 2 + death (held at 1 hp while 0x1000000)
  P(0x800FA600, (m, a) => {
    andF(m, a, 0xFFFFFFEF);
    const r = rc(m, 0x800FA49C, a), S = SC(m);
    if (r === 0) {
      if ((m.lw(S + 12) & 0x1000000) === 0) { m.call(E.snd, a, 2); rc(m, 0x800FA374, a); }
      else { m.sh(a + 0x31E, 1); m.sw(S + 12, m.lw(S + 12) | 0x2000000); }
    } else { m.call(E.snd, a, 1); rc(m, 0x800FA174, a); }
    m.sh(a + 0x324, -1);
    m.call(E.hitFx, a);
    rc(m, 0x800FEC78, a);
  });

  // ---- second table (run every frame before the sub body)
  P(0x800FA6B8, (m, a) => { if (sC(m) & 1) { rc(m, 0x800F98C0, a); if (sC(m) & 1) rc(m, 0x800F96C8, a); } });
  P(0x800FA7D4, (m, a) => { rc(m, 0x800F81CC, a); });
  P(0x800FAA34, (m, a) => { if (rc(m, 0x800F81CC, a) === 0) rc(m, 0x800F96C8, a); });
  P(0x800FACF8, (m, a) => { if (rc(m, 0x800F81CC, a) === 0 && rc(m, 0x800F9B18, a) === 0) rc(m, 0x800F9C68, a); });
  P(0x800FB0F0, (m, a) => { if (m.lw(a + F) & 0x40) rc(m, 0x800F9C68, a); });
  P(0x800FBCA8, (m, a) => { rc(m, 0x800F9100, a); });
  for (const e of [0x800FB4CC, 0x800FB6F0, 0x800FBB64, 0x800FBDF0, 0x800FC0A0, 0x800FC12C, 0x800FC494, 0x800FC888,
    0x800FC890, 0x800FC898, 0x800FC9E0, 0x800FCB44, 0x800FCDD4, 0x800FCEEC, 0x800FD324, 0x800FD4FC, 0x800FD714,
    0x800FDBA8, 0x800FE1F8, 0x800FE200, 0x800FE208, 0x800FE564, 0x800FE6F8, 0x800FE9C4]) P(e, () => {});

  // wing flap: direction flips on clip frames 0x1AF / 0x1AA
  const flap = (m, a) => {
    const S = SC(m), f = m.lh(clip(m, a) + 0x14);
    if (m.lw(S + 4) === 0) { if (f === 0x1AF) { rc(m, 0x800F854C, a, -16); m.sw(SC(m) + 4, 1); } }
    else if (m.lw(S + 4) === 1 && f === 0x1AA) { rc(m, 0x800F854C, a, 16); m.sw(SC(m) + 4, 0); }
  };
  // ---- sub 0 800FA724: sitting (clip 0) wing flap
  P(0x800FA724, (m, a) => { if (m.lh(a + 0x85E) === 0) flap(m, a); });

  // ---- sub 1 800FA7F4: landing / takeoff sequencer
  P(0x800FA7F4, (m, a) => {
    const joined = f => {
      if ((f & 2) === 0) bc0(m, a, 2, 1);
      else { c54(m, a, 3, 0x11, 4); andS(m, 0xFFFFFC7F); }
    };
    switch (m.lh(a + 0x31C)) {
      case 0: {
        if (m.lh(clip(m, a) + 0x10) > 0) return;
        const f = sC(m);
        if ((f & 4) === 0) {
          if (f & 8) { m.sw(SC(m) + 12, f & 0xFFFFFFF7); m.sh(a + 0x31C, 4); return; }
          m.sh(a + 0x31C, 3); return;
        }
        m.sw(SC(m) + 12, f & 0xFFFFFFFB);
      }
      // falls through
      case 1: inc(m, a); break;
      case 2: {
        if (rc(m, 0x800F84E8, a, 1, 2) === 0) return;
        const f = sC(m);
        if (f & 0x100000) c54(m, a, 0x19, 0, 4);
        else if (f & 0x10) c54(m, a, 6, 0x13, 4);
        else if (f & 0x20) c54(m, a, 7, 5, 4);
        else if (f & 0x20000) c54(m, a, 0x15, 0x13, 4);
        else { c54(m, a, 0, 0, 4); m.sw(SC(m) + 4, 0); }
        break;
      }
      case 3: if (advance(m, a) === 0) return; joined(sC(m)); break;
      case 4: rc(m, 0x800F854C, a, -16); m.sh(a + 0x31C, 5); break;
      case 5: if (rc(m, 0x800F84E8, a, 1, 2) === 0) return; joined(sC(m)); break;
    }
  });

  // ---- sub 2 800FAA68: perched idle (turn in place, look around)
  P(0x800FAA68, (m, a) => {
    andS(m, 0xFFBFFFFF);
    const s = m.lh(a + 0x31C);
    const stop = () => { m.sh(a + 0x31C, 0); andF(m, a, 0xFFFFFFDF); };
    if (s === 1) {
      if (m.lw(a + 0x350) > 0) { m.sw(a + 0x350, m.lw(a + 0x350) - 11); m.sh(a + YAW, m.lh(a + YAW) + 11); return; }
      stop(); return;
    }
    if (s === 2) {
      if (m.lw(a + 0x350) > 0) { m.sw(a + 0x350, m.lw(a + 0x350) - 11); m.sh(a + YAW, m.lh(a + YAW) - 11); return; }
      stop(); return;
    }
    if (s === 0) {
      if (m.lw(a + F) & 0x20) {
        const y = m.lh(a + YAW);
        m.sh(a + YAW, (y + 0x400) & 0xFFF);
        const w1 = rc(m, 0x800F8C34, a, -m.lh(a + 0x866));
        m.sh(a + YAW, (m.lh(a + YAW) - 0x800) & 0xFFF);
        const w2 = rc(m, 0x800F8C34, a, -m.lh(a + 0x866));
        m.sh(a + YAW, y);
        if (w1 < 0) { if (w2 >= 0) { m.sw(a + 0x350, 0x400); m.sh(a + 0x31C, 1); return; } }
        else if (w2 < 0) { m.sw(a + 0x350, 0x400); m.sh(a + 0x31C, 2); return; }
        m.sw(a + 0x350, 0x7E8);
        m.sh(a + 0x31C, (m.call(E.rand) & 1) + 1);
        return;
      }
      if (advance(m, a) === 0) { m.call(E.rotv2, a + 0x1C4, a + 0x87C, m.lh(a + 0x866)); return; }
      if (rnd(m) > 0x32) return;
      if (m.lh(a + 0x85E) === 0x11) c2c(m, a, 3, 2); else m.call(E.b60, a, 3);
      m.call(E.snd, a, 6);
      m.sh(a + 0x31C, 3);
      return;
    }
    if (s === 3) {
      if (advance(m, a) === 0) return;
      const r = rnd(m);
      if (r > 0x18) m.call(E.b60, a, 1); else c2c(m, a, 0x11, 4);
      m.sh(a + 0x31C, 0);
      m.sw(SC(m), s16(m.call(E.stat, a, r <= 0x18 ? 1 : 0)));
    }
  });

  // ---- sub 3 800FAD3C: flying. Pursue / lead the player when hanging (0x200), else approach
  P(0x800FAD3C, (m, a) => {
    orS(m, 0x400000);
    const s = m.lh(a + 0x31C);
    if (s === 0) {
      const c = clip(m, a);
      if (m.lhu(c + 0x16) <= m.lhu(c + 0x14)) return;
      const v = s16(m.call(E.stat, a, 1)), S = SC(m);
      m.sw(S, v); m.sw(S + 8, 0); m.sw(S + 0x34, 600);
      inc(m, a);
      m.sw(S + 12, m.lw(S + 12) & 0xFEFFFFFF);
      return;
    }
    if (s !== 1) return;
    if (rc(m, 0x800F8294, a) !== 0) return;
    if (rc(m, 0x800F89B8, a + 0x198, PX) >= 0) { rc(m, 0x800F9E18, a); return; }
    m.call(E.rotv2, a + 0x1C4, a + 0x87C, m.lh(a + 0x866));
    if (m.lw(a + F) & 0x200) {
      const sp = m.push(64), L = sp + 16, T = sp + 32;
      m.call(E.rotv2, PROT, L, -10);
      let k = m.lw(SC(m) + 0x34);
      for (let i = 0; i < 12; i += 4) m.sw(T + i, (Math.imul(m.lw(L + i), k) + m.lw(PX + i)) | 0);
      if (rc(m, 0x800F89B8, PX, T) >= 0 && m.lw(SC(m) + 0x34) !== 0) m.sw(SC(m) + 0x34, m.lw(SC(m) + 0x34) - 100);
      k = m.lw(SC(m) + 0x34);
      for (let i = 0; i < 12; i += 4) m.sw(L + i, (Math.imul(m.lw(L + i), k) + m.lw(PX + i)) | 0);
      if (rc(m, 0x800F86FC, a + 0x198, L) > 1000 && Math.imul(m.lw(SC(m) + 0x34), 10) < m.call(E.fde0, a)) {
        rc(m, 0x800F9680, a, L); m.pop(64); return;
      }
      m.pop(64);
      const u = m.call(E.part, a) & 0xFF;
      if (u === 3 || u === 4) {
        if (rnd(m) > 0x7E) { orS(m, 0x24); c54(m, a, 1, 0x16, 4); return; }
      } else if (u > 7) return;
      c54(m, a, 14, 11, 4); m.sh(a + 0x862, 5); m.sh(a + 0x316, 2);
      return;
    }
    if (m.lw(a + F) & 0x40) { rc(m, 0x800F9680, a, PX); return; }
    if (m.call(E.fde0, a) > 2999) {
      if (m.call(E.fde0, a) > 5999) return;
      m.sw(a + 0x87C, 0); m.sw(a + 0x880, 0); m.sw(a + 0x884, 0);
      return;
    }
    bc0(m, a, 4, m.lh(a + 0x85E));
    andS(m, 0xFFFEFFFF & 0xFFFBFFFF);
  });

  // ---- sub 4 800FB124: circling the player (S+4 picks the offset), give up after 150 frames / 60 close
  P(0x800FB124, (m, a) => {
    const s = m.lh(a + 0x31C);
    if (s === 1) { m.sw(SC(m) + 4, m.call(E.rand) & 1); inc(m, a); }
    else if (s === 0) {
      const c = clip(m, a);
      if (m.lhu(c + 0x16) <= m.lhu(c + 0x14)) return;
      const v = s16(m.call(E.stat, a, 1)), S = SC(m);
      m.sw(S, v); m.sw(S + 8, 0); inc(m, a); m.sw(S + 0x4C, 0);
      return;
    } else if (s !== 2) return;
    const f = sC(m);
    if ((m.lw(a + F) & 0x40) === 0 && (f & 0x40000) === 0) {
      if ((f & 0x10000) === 0) m.sw(SC(m) + 12, f | 0x10000);
      rc(m, 0x800F93C8, a);
    } else {
      if ((sC(m) & 0x10000) === 0 || rc(m, 0x800F89B8, a + 0x198, PX) >= 0) {
        const sp = m.push(48), B = sp + 16, V = sp + 32, py = m.lhu(0x800A89F6);
        m.sh(V + 4, 0); m.sh(V, 0);
        const k = m.lw(SC(m) + 4);
        if (k === 0) m.sh(V + 2, py - 0x5CD);
        else if (k === 1) m.sh(V + 2, py + 0x5CD);
        else if (k === 2) m.sh(V + 2, py);
        else if (k === 3) m.sh(V + 2, py - 0x1EF);
        else if (k === 4) m.sh(V + 2, py + 0x1EF);
        m.call(E.rotv2, V, B, -100);
        m.sw(B, (Math.imul(m.lw(B), 0x50) + m.lw(PX)) | 0);
        m.sw(B + 8, (Math.imul(m.lw(B + 8), 0x50) + m.lw(PZ)) | 0);
        m.call(E.rotv2, a + 0x1C4, a + 0x87C, m.lh(a + 0x866));
        rc(m, 0x800F91E0, a, B);
        m.pop(48);
      } else if (m.call(E.fde0, a) < 0x1F41) rc(m, 0x800F844C, a);
      else { orS(m, 0x20004); c54(m, a, 1, 0x16, 4); }
      if ((m.lw(a + F) & 0x80020) === 0x80020) {
        orS(m, 0x40000);
        m.sw(SC(m) + 4, (m.call(E.rand) & 1) + 3);
      }
    }
    if (m.call(E.fde0, a) > 4999) rc(m, 0x800F844C, a);
    else { const t = (m.lw(SC(m) + 8) + 1) | 0; m.sw(SC(m) + 8, t); if (t > 0x95) rc(m, 0x800F844C, a); }
    if (m.lw(a + F) & 0x10) rc(m, 0x800F844C, a);
    if (m.call(E.fde0, a) < 5000) {
      const t = (m.lw(SC(m) + 0x4C) + 1) | 0; m.sw(SC(m) + 0x4C, t);
      if (t > 0x3B) rc(m, 0x800F844C, a);
    } else m.sw(SC(m) + 0x4C, 0);
  });

  // ---- sub 5 800FB4D4: bite (hit on frame FF674 within 1500)
  P(0x800FB4D4, (m, a) => {
    const s = m.lh(a + 0x31C);
    if (s === 0) { m.call(E.snd, a, 8); m.sw(a + 0x354, 0); inc(m, a); }
    else if (s !== 1) return;
    if (m.lw(a + 0x354) === m.lw(A(0x800FF674)) && (m.lw(a + F) & 0x40) && m.call(E.fdec, a) < 0x5DD
      && rc(m, 0x800FA14C, a) !== 0) { m.call(E.atk, a, 6, 0); m.call(E.atk2, a); }
    m.sw(a + 0x354, (m.lw(a + 0x354) + 1) | 0);
    if (rc(m, 0x800F84E8, a, 1, 2) !== 0) {
      c54(m, a, 3, 0x11, 2);
      m.sw(SC(m) + 12, (m.lw(SC(m) + 12) & 0xFFFFFC7F) | 2);
    }
  });

  // ---- 800FB5E8(p, pt): signed turn toward pt for the swoop (p = actor + 0x180)
  P(0x800FB5E8, (m, p, pt) => {
    const sp = m.push(40), B = sp + 16;
    m.call(E.rotv, p + 0x44, B, -80);
    const dx = s16(m.lhu(pt) - m.lhu(p + 0x18)), dz = s16(m.lhu(pt + 8) - m.lhu(p + 0x20));
    const bx = m.lw(B), bz = m.lw(B + 8);
    let r = m.call(E.atan, (Math.imul(bz, dx) - Math.imul(bx, dz)) | 0, (Math.imul(bx, dx) + Math.imul(bz, dz)) | 0) | 0;
    m.sw(B, (bx + m.lw(p + 0x18)) | 0); m.sw(B + 8, (bz + m.lw(p + 0x20)) | 0);
    if (r < 0) r = -r;
    const s = m.call(E.side, p + 0x18, B, m.lw(pt), m.lw(pt + 8));
    m.pop(40);
    return s < 0 ? s16(r - 100) : s16(0x1063 - r);
  });

  // swoop launch: aim at 20 ahead of the player, turn S+0x20, step S+0x18 (<= 0x3FF), 0x12 frames
  const swoopAim = (m, a, useFB5E8) => {
    const sp = m.push(40), B = sp + 16;
    m.call(E.rotv2, PROT, B, -100);
    m.sw(B, (Math.imul(m.lw(B), 0x14) + m.lw(PX)) | 0);
    m.sw(B + 8, (Math.imul(m.lw(B + 8), 0x14) + m.lw(PZ)) | 0);
    const v = useFB5E8 ? s16(rc(m, 0x800FB5E8, a + 0x180, PX)) : s16(m.call(E.ang, a + 0x180, PX));
    m.sw(SC(m) + 0x20, v);
    if (v > 0x800) m.sw(SC(m) + 0x20, -v & 0xFFF);
    const d = (m.call(E.d2, a + 0x198, B) / 0x14) | 0;
    m.pop(40);
    m.sw(SC(m) + 0x18, d);
    if (d > 0x3FF) m.sw(SC(m) + 0x18, 0x3FF);
  };
  const swoopStep = (m, a) => {
    if (m.lw(SC(m) + 0x1C) !== 0) {
      rc(m, 0x800F8590, a + 0x1C4, a + 0x87C, -m.lw(SC(m) + 0x18));
      m.sw(SC(m) + 0x1C, m.lw(SC(m) + 0x1C) - 1);
    }
  };
  const swoopHit = (m, a, far) => {
    if ((sC(m) & 0x40) === 0 && m.lh(clip(m, a) + 0x14) === 0x3DD && (m.lw(a + F) & 0x40)
      && m.call(E.fdec, a) < far && rc(m, 0x800FA14C, a) !== 0) {
      m.call(E.snd, a, 3); m.call(E.atk, a, 7, 0); m.call(E.atk2, a);
    }
  };
  // ---- sub 6 800FB6F8: swoop
  P(0x800FB6F8, (m, a) => {
    const s = m.lh(a + 0x31C);
    if (s === 1) {
      if (rc(m, 0x800F84E8, a, 1, 3) !== 0) { c2c(m, a, 0x15, 2); inc(m, a); }
      swoopStep(m, a);
    } else if (s < 2) {
      if (s === 0 && rc(m, 0x800F84E8, a, 1, 2) !== 0) {
        m.call(E.snd3, a, 10, 0); m.call(E.snd, a, 2); c2c(m, a, 0x14, 2); inc(m, a);
        if ((m.lw(a + F) & 0x40) === 0) swoopAim(m, a, false);
        else { andS(m, 0xFFFFFFBF); swoopAim(m, a, true); }
        orF(m, a, 0x8000);
        m.sw(SC(m) + 0x1C, 0x12);
        m.sh(a + YAW, m.lh(a + YAW) + m.lh(SC(m) + 0x20));
      }
    } else if (s === 2) {
      if (advance(m, a) !== 0) {
        andF(m, a, 0xFFFF7FFF);
        const S = SC(m);
        m.sw(S + 12, (m.lw(S + 12) & 0xFFFFFFEB) | 0x200000);
        c54(m, a, 3, 0x11, 4);
        andS(m, 0xFFFFFC7F);
      }
      swoopStep(m, a);
      swoopHit(m, a, 0xBB9);
    }
  });

  // ---- sub 7 800FBB6C: grab (frame FF678 sets the tongue going: S+0x3C = 1)
  P(0x800FBB6C, (m, a) => {
    const s = m.lh(a + 0x31C);
    if (s === 1) { const c = clip(m, a); if (m.lhu(c + 0x16) <= m.lhu(c + 0x14)) return; inc(m, a); return; }
    if (s === 0) m.sw(SC(m) + 0x70, 0);
    else if (s === 2) {
      if (m.lhu(clip(m, a) + 0x14) < m.lw(A(0x800FF678))) return;
      m.call(E.snd, a, 4); m.sw(SC(m) + 0x3C, 1);
    } else if (s === 3) {
      if (advance(m, a) === 0) return;
      c54(m, a, 3, 0x11, 2);
      m.sw(SC(m) + 12, (m.lw(SC(m) + 12) & 0xFFFFFC5F) | 2);
      return;
    } else return;
    inc(m, a);
  });

  // ---- sub 8 800FBCC8: turn to a clear quadrant, then sub 9 (hop)
  P(0x800FBCC8, (m, a) => {
    const s = m.lh(a + 0x31C);
    if (s !== 0) {
      if (s !== 1) return;
      if (sC(m) & 0xC00) return;
      orF(m, a, 0x8000);
      bc0(m, a, 9, m.lh(a + 0x85E));
      return;
    }
    andS(m, 0xFFFFF3FF);
    const v = rc(m, 0x800F9004, a) & 0xFFFF, S = SC(m);
    m.sh(S + 0x30, v);
    if (s16(v) < 0) { rc(m, 0x800F844C, a); m.sh(a + 0x31C, -1); return; }
    const u5 = ((v & 0xFFF) + 0x1000) & 0xFFFF, u4 = m.lhu(a + YAW) & 0xFFF;
    if ((u4 | 0x1000) < u5) { m.sh(S + 0x32, v - u4); m.sw(S + 12, m.lw(S + 12) | 0x400); }
    else if ((u4 | 0x1000) > u5) { m.sh(S + 0x32, u4 - v); m.sw(S + 12, m.lw(S + 12) | 0x800); }
    inc(m, a);
  });

  // hop launch: step = rotv2(facing, -(S+0x2C / (FF680 - (FF67C - 16)))) x 2 into S+0x50
  const hopLaunch = (m, a) => {
    c2c(m, a, 10, 4);
    const S = SC(m);
    m.call(E.rotv2, a + 0x1C4, S + 0x50, -sdiv(m.lw(S + 0x2C), (m.lw(A(0x800FF680)) - (m.lw(A(0x800FF67C)) - 16)) | 0));
    const T = SC(m);
    m.sw(T + 0x50, m.lw(T + 0x50) << 1); m.sw(T + 0x58, m.lw(T + 0x58) << 1); m.sw(T + 0x54, m.lw(T + 0x54) << 1);
  };
  const hopTilt = (m, a) => {
    const g = m.lw(A(0x800FF67C));
    m.sh(a + 0x1C4, m.lh(a + 0x1C4) - m.lbu((m.lhu(clip(m, a) + 0x14) - g + A(0x800FF684)) | 0));
    return g;
  };
  // ---- sub 9 800FBDF8: hop over a list-2 wall
  P(0x800FBDF8, (m, a) => {
    const S0 = SC(m);
    switch (m.lh(a + 0x31C)) {
      case 0: {
        hopLaunch(m, a);
        const T = SC(m);
        m.sw(T + 0x60, m.lw(a + 0x198)); m.sw(T + 0x64, m.lw(a + 0x19C)); m.sw(T + 0x68, m.lw(a + 0x1A0));
        inc(m, a); break;
      }
      case 1: {
        const c = clip(m, a);
        if (m.lhu(c + 0x14) < m.lhu(c + 0x16)) { inc(m, a); m.sh(SC(m) + 0x30, m.lh(a + 0x1C4) - 0x400); }
        break;
      }
      case 2:
        if (advance(m, a) === 0) {
          const g = hopTilt(m, a), S = SC(m);
          m.sw(a + 0x198, (m.lw(a + 0x198) + m.lw(S + 0x50)) | 0);
          m.sw(a + 0x1A0, (m.lw(a + 0x1A0) + m.lw(S + 0x58)) | 0);
          if (g + 16 <= m.lhu(clip(m, a) + 0x14)) m.sw(a + 0x19C, m.lw(a + 0x19C) - 0x1C);
        } else {
          c2c(m, a, 0x11, 2);
          const v = m.lw(SC(m) + 0x30);
          inc(m, a); m.sh(a + 0x1C4, v);
        }
        break;
      case 3: { const c = clip(m, a); if (m.lhu(c + 0x16) <= m.lhu(c + 0x14)) return; inc(m, a); break; }
      case 4: bc0(m, a, 10, m.lh(a + 0x85E)); m.sw(SC(m), s16(m.call(E.stat, a, 1))); break;
      case 6:
        m.sh(a + 0x31C, 1); m.sh(a + 0x1C4, 0);
        m.sw(a + 0x198, m.lw(S0 + 0x60)); m.sw(a + 0x19C, m.lw(S0 + 0x64)); m.sw(a + 0x1A0, m.lw(S0 + 0x68));
        break;
    }
  });

  // ---- sub 10 800FC0A8: drop to the wall top (S+0x28 + 600), then sub 11
  P(0x800FC0A8, (m, a) => {
    if (m.lh(a + 0x31C) !== 0) return;
    m.call(E.rotv2, a + 0x1C4, a + 0x87C, m.lh(a + 0x866));
    const S = SC(m);
    if (m.lw(a + 0x19C) <= (m.lw(S + 0x28) + 600) | 0) {
      m.sw(a + 0x884, 0); m.sw(a + 0x880, 0); m.sw(a + 0x87C, 0);
      m.sw(a + 0x19C, (m.lw(S + 0x28) + 600) | 0);
      bc0(m, a, 11, m.lh(a + 0x85E));
    }
  });

  // ---- sub 11 800FC134: hop down to the hanging side (0x200)
  P(0x800FC134, (m, a) => {
    const S0 = SC(m);
    switch (m.lh(a + 0x31C)) {
      case 0: inc(m, a);
      // falls through
      case 1: {
        hopLaunch(m, a);
        const sp = m.push(24), V = sp + 16;
        m.sh(V + 4, 0); m.sh(V, 0); m.sh(V + 2, m.lhu(a + YAW));
        m.call(E.rotv2, V, SC(m) + 0x60, 0x1C);
        m.pop(24);
        inc(m, a); break;
      }
      case 2: {
        const c = clip(m, a);
        if (m.lhu(c + 0x14) < m.lhu(c + 0x16)) {
          orF(m, a, 0x200); inc(m, a); m.sh(SC(m) + 0x30, m.lh(a + 0x1C4) - 0x400);
        }
        break;
      }
      case 3:
        if (advance(m, a) === 0) {
          const S = SC(m), g = hopTilt(m, a);
          m.sw(a + 0x198, (m.lw(a + 0x198) + m.lw(S + 0x50)) | 0);
          m.sw(a + 0x19C, (m.lw(a + 0x19C) + m.lw(S + 0x54)) | 0);
          m.sw(a + 0x1A0, (m.lw(a + 0x1A0) + m.lw(S + 0x58)) | 0);
          if (g + 16 <= m.lhu(clip(m, a) + 0x14)) {
            m.sw(a + 0x198, (m.lw(a + 0x198) + m.lw(S + 0x60)) | 0);
            m.sw(a + 0x1A0, (m.lw(a + 0x1A0) + m.lw(S + 0x68)) | 0);
          }
          if (m.lw(a + 0x19C) < m.lw(SC(m) + 0x28)) m.sw(a + 0x19C, m.lw(SC(m) + 0x28));
        } else {
          c2c(m, a, 0x11, 2);
          const v = m.lw(SC(m) + 0x30);
          inc(m, a); m.sh(a + 0x1C4, v);
        }
        break;
      case 4: { const c = clip(m, a); if (m.lhu(c + 0x16) <= m.lhu(c + 0x14)) return; inc(m, a); break; }
      case 5: {
        const S = SC(m), f = m.lw(S + 12);
        m.sw(S + 12, f & 0xFFFFFFFC);
        if ((f & 0x400000) === 0) { c54(m, a, 2, 1, 2); m.sw(SC(m), s16(m.call(E.stat, a, 0))); }
        else { rc(m, 0x800F844C, a); andS(m, 0xFFBFFFFF); }
        break;
      }
      case 6:
        m.sh(a + 0x31C, 1); m.sh(a + 0x1C4, 0);
        m.sw(a + 0x198, m.lw(S0 + 0x60)); m.sw(a + 0x19C, m.lw(S0 + 0x64)); m.sw(a + 0x1A0, m.lw(S0 + 0x68));
        break;
    }
  });

  // ---- sub 12 800FC49C: scripted climb out (hang 0x1000 -> up to 2500, story flag 0x34, BGM 6/1)
  P(0x800FC49C, (m, a) => {
    switch (m.lh(a + 0x31C)) {
      case 0:
        if (rc(m, 0x800F84E8, a, 1, 2) === 0) return;
        m.sb(a, 0); inc(m, a); break;
      case 1: {
        if (sC(m) & 0x1000) {
          const y = (m.lw(a + 0x19C) + 800) | 0;
          m.sw(a + 0x19C, y);
          if (y > 0x9C3) {
            m.sw(a + 0x19C, 0x9C4); m.sb(a, 1); andF(m, a, 0xFFFF7DFF);
            c2c(m, a, 15, 2); m.sh(a + 0x862, 2); inc(m, a);
            m.call(E.bgm, 6, 1, 0x7F, 0x7F);
            m.call(E.flagSet, FL, 0x34);
          }
          if (m.lw(a + 0x19C) < 0x3E9) return;
          rc(m, 0x800F84B4, a, 0);
          return;
        }
        const y = (m.lw(a + 0x19C) + 800) | 0;
        m.sw(a + 0x19C, y);
        if (y < 0) return;
        m.sb(a, 1); m.sw(a + 0x19C, 0); andF(m, a, 0xFFFF7DFF);
        c2c(m, a, 15, 2); m.sh(a + 0x862, 2); inc(m, a);
        break;
      }
      case 2: inc(m, a); break;
      case 3: {
        m.sh(a + 0x1C4, 0);
        const sp = m.push(32), B = sp + 16;
        m.call(E.rotv2, a + 0x1C4, B, 10);
        m.sw(a + 0x198, (m.lw(a + 0x198) + Math.imul(m.lw(B), 0x50)) | 0);
        inc(m, a);
        m.sw(a + 0x1A0, (m.lw(a + 0x1A0) + Math.imul(m.lw(B + 8), 0x50)) | 0);
        m.pop(32);
        break;
      }
      case 4:
        if (advance(m, a) === 0) return;
        m.call(E.snd, a, 9);
        if (m.lh(a + 0x31E) < 1) { c2c(m, a, 9, 2); m.sh(a + 0x31C, 7); orF(m, a, 2); return; }
        if (sC(m) & 0x1000) { c54(m, a, 0x12, 0x13, 2); return; }
        c2c(m, a, 14, 2);
        inc(m, a); break;
      case 5:
        if (m.lh(clip(m, a) + 0x10) > 0) return;
        inc(m, a); break;
      case 6:
        if (rc(m, 0x800F84E8, a, 1, 2) !== 0) {
          const sp = m.push(32), B = sp + 16;
          m.call(E.rotv2, a + 0x1C4, B, 1);
          let x = m.lw(B), z = m.lw(B + 8);
          const k = m.lw(SC(m) + 0x2C);
          if (x === 0) { if (z !== 0) z = Math.imul(z, k); } else x = Math.imul(x, k);
          m.pop(32);
          m.sw(a + 0x198, (m.lw(a + 0x198) + x) | 0); m.sw(a + 0x1A0, (m.lw(a + 0x1A0) + z) | 0);
          toFly(m, a, 2, 0xFFFFFC7F);
        }
        break;
      case 7:
        if (advance(m, a) !== 0) { m.sb(a, 0); orF(m, a, 0x4001); inc(m, a); }
        break;
    }
  });

  // ---- sub 14 800FC8A0: turn round and drop (clip 12)
  P(0x800FC8A0, (m, a) => {
    const s = m.lh(a + 0x31C);
    if (s === 1) m.call(E.snd, a, 7);
    else if (s > 1) {
      if (s === 2) {
        m.sh(a + YAW, (m.lh(a + YAW) + 0x800) & 0xFFF);
        m.sw(a + 0x19C, 0); m.sh(a + 0x1C4, 0); andF(m, a, 0xFFFF7DFF); inc(m, a); return;
      }
      if (s !== 3) return;
      if (advance(m, a) === 0) return;
      toFly(m, a, 2, 0xFFFFFC7F); return;
    } else {
      if (s !== 0) return;
      if (rc(m, 0x800F84E8, a, 1, 7) === 0) return;
      c2c(m, a, 12, 2);
    }
    inc(m, a);
  });

  // ---- sub 15 800FC9E8: climb out from -1600 and die (clip 9)
  P(0x800FC9E8, (m, a) => {
    switch (m.lh(a + 0x31C)) {
      case 0: inc(m, a); return;
      case 1: m.sw(a + 0x19C, -0x640); m.sh(a + 0x1C4, 0); inc(m, a); return;
      case 2: if (rc(m, 0x800F84E8, a, 1, 6) === 0) return; m.sb(a, 0); inc(m, a); return;
      case 3: {
        const y = (m.lw(a + 0x19C) + 800) | 0;
        m.sw(a + 0x19C, y);
        if (y < 0) return;
        m.sb(a, 1); m.sw(a + 0x19C, 0); andF(m, a, 0xFFFF7DFF); inc(m, a); return;
      }
      case 4: if (advance(m, a) === 0) return; c2c(m, a, 9, 2); inc(m, a); orF(m, a, 2); return;
      case 5: if (advance(m, a) === 0) return; m.sb(a, 0); inc(m, a); orF(m, a, 0x4001); return;
    }
  });

  // ---- sub 16 800FCB4C: shot down while hanging (fall, then die or recover)
  P(0x800FCB4C, (m, a) => {
    switch (m.lh(a + 0x31C)) {
      case 0: case 4: if (m.lh(clip(m, a) + 0x10) < 1) inc(m, a); break;
      case 1: {
        rc(m, 0x800F854C, a, -0x30); inc(m, a);
        const S = SC(m); m.sw(S + 0x18, 0x14); m.sw(S + 0x1C, 0x10);
        break;
      }
      case 2:
        if (m.lhu(clip(m, a) + 0x14) < 0x337) {
          if (m.lh(a + 0x31E) < 1) { c2c(m, a, 9, m.lw(A(0x800FF6B8))); m.sh(a + 0x31C, 6); orF(m, a, 2); }
          else { m.sb(a, 0); m.sw(SC(m) + 8, 4); inc(m, a); }
        }
        if (m.lhu(clip(m, a) + 0x14) < 0x33C && m.lw(SC(m) + 0x1C) !== 0) {
          rc(m, 0x800F8590, a + 0x1C4, a + 0x87C, Math.imul(m.lw(SC(m) + 0x18), m.lw(SC(m) + 0x1C)));
          const S = SC(m), t = m.lw(S + 0x1C) - 2;
          m.sw(S + 0x1C, t);
          if (t < 0) m.sw(S + 0x1C, 0);
        }
        break;
      case 3:
        if (m.lw(SC(m) + 8) < 1) { m.sb(a, 1); c2c(m, a, 14, 2); inc(m, a); }
        m.sw(SC(m) + 8, m.lw(SC(m) + 8) - 1);
        break;
      case 5: if (rc(m, 0x800F84E8, a, 1, 2) !== 0) toFly(m, a, 2, 0xFFFFFC7F); break;
      case 6: if (advance(m, a) !== 0) { m.sb(a, 0); orF(m, a, 0x4001); inc(m, a); } break;
    }
  });

  // ---- sub 17 800FCDDC: knocked off (die: clip 0x10 hold 0xB4, else fly)
  P(0x800FCDDC, (m, a) => {
    const s = m.lh(a + 0x31C);
    if (s === 0) {
      if (m.lh(a + 0x31E) < 1) {
        if (rc(m, 0x800F84E8, a, 1, 4) !== 0) { c2c(m, a, 0x10, 0xB4); m.sh(a + 0x862, 0x31); m.sh(a + 0x31C, 1); orF(m, a, 2); }
      } else if (advance(m, a) !== 0) toFly(m, a, 2, 0xFFFFFC7F);
    } else if (s === 1 && advance(m, a) !== 0) { m.sb(a, 0); orF(m, a, 0x4001); inc(m, a); }
  });

  // rise: S+0x1C frames of (velocity -100 x 2, y -= S+0x18, S+0x18 -= /8); parts shown under 1500
  const rise = (m, a) => {
    const S = SC(m);
    if (m.lw(S + 0x1C) === 0) {
      m.sw(S + 0x1C, 10); m.sw(S + 0x18, 0x14); m.sb(a, 1); inc(m, a); m.call(E.snd, a, 2);
      return;
    }
    m.sw(S + 0x1C, m.lw(S + 0x1C) - 1);
    m.call(E.rotv2, a + 0x1C4, a + 0x87C, -100);
    const T = SC(m);
    m.sw(a + 0x87C, m.lw(a + 0x87C) << 1); m.sw(a + 0x884, m.lw(a + 0x884) << 1); m.sw(a + 0x880, m.lw(a + 0x880) << 1);
    m.sw(a + 0x19C, (m.lw(a + 0x19C) - m.lw(T + 0x18)) | 0);
    const v = m.lw(T + 0x18);
    m.sw(T + 0x18, v - trunc8(v));
    if (m.lw(a + 0x19C) < 0x5DC) rc(m, 0x800F84B4, a, 1);
  };
  // fall back: y += S+0x18 growing by /8 until 0; clip 0x15 at its end, parts hidden on frame 0x3D3
  const fall = (m, a) => {
    if (m.lw(SC(m) + 0x1C) !== 0) {
      m.sw(SC(m) + 0x1C, m.lw(SC(m) + 0x1C) - 1);
      m.call(E.rotv2, a + 0x1C4, a + 0x87C, -100);
    }
    const S = SC(m);
    m.sw(a + 0x19C, (m.lw(a + 0x19C) + m.lw(S + 0x18)) | 0);
    const v = m.lw(S + 0x18);
    m.sw(S + 0x18, (v + trunc8(v)) | 0);
    if (m.lw(a + 0x19C) < 0) {
      if (m.lh(a + 0x85E) !== 0x15) { if (rc(m, 0x800F84E8, a, 1, 3) !== 0) c2c(m, a, 0x15, 2); return; }
      if (m.lh(clip(m, a) + 0x14) !== 0x3D3) return;
      m.sb(a, 0); return;
    }
    m.sw(a + 0x19C, 0); m.sb(a, 1); inc(m, a);
  };
  const triggered = m => !(((m.lbu(0x800635D0) === 0 || m.lw(0x8006356C) < 0 || m.lw(0x80063570) < 0))
    && (m.lw(0x800B6390) & 1) === 0 && (m.lw(0x800B6390) >> 1 & 1) === 0);

  // ---- sub 18 800FCEF4: scripted emergence at (5000, -382): waits for the trigger, story flag 0x3E, BGM 6/2+6/3
  P(0x800FCEF4, (m, a) => {
    switch (m.lh(a + 0x31C)) {
      case 0:
        orS(m, 0x1000000);
        m.sw(a + 0x198, 5000); m.sw(a + 0x1A0, -0x17E); m.sh(a + YAW, 0x400); m.sh(a + 0x1C8, 0);
        inc(m, a);
      // falls through
      case 1:
        if (!triggered(m)) return;
        inc(m, a); break;
      case 2:
        if (rc(m, 0x800F84E8, a, 1, 2) === 0) return;
        c2c(m, a, 0x14, 2); inc(m, a); break;
      case 3:
        if (m.lh(clip(m, a) + 0x14) === 0x3D0) {
          m.sb(a, 0);
          const S = SC(m); m.sw(S + 0x18, 400); m.sw(S + 0x1C, 0x14);
          inc(m, a);
          m.call(E.bgm, 6, 2, 0x7F, 0x7F); m.call(E.bgm, 6, 3, 0x7F, 0x7F);
          m.call(0x800738B0, 0xFF, 0xFF, 0x20, 9);
          m.call(E.flagSet, FL, 0x3E);
          m.sh(0x80063608, 0);
          m.call(0x80012720, 0);
        }
        break;
      case 4:
        if (m.lw(a + 0x198) < 0x960) { andS(m, 0xFFFFEFFF); m.sh(m.lw(a + 0x8BC) + 0xD4, 0); }
        rise(m, a); break;
      case 5: fall(m, a); break;
      case 6: if (advance(m, a) !== 0) toFly(m, a, 2, 0xFEFFFC7F); break;
    }
  });

  // ---- sub 19 800FD32C: drop in from above (clip 12), then fly
  P(0x800FD32C, (m, a) => {
    const S0 = SC(m);
    switch (m.lh(a + 0x31C)) {
      case 0:
        c2c(m, a, 12, 2); m.sh(m.lw(a + 0x8BC) + 0xD4, 0); m.sh(a + 0x316, 1); inc(m, a); orS(m, 0x1000000);
        break;
      case 1: {
        const c = clip(m, a);
        if (m.lhu(c + 0x14) < m.lhu(c + 0x16)) { rc(m, 0x800F84B4, a, 1); inc(m, a); m.sw(SC(m) + 8, 100); }
        break;
      }
      case 2:
        if (m.lhu(clip(m, a) + 0x14) < m.lw(A(0x800FF6DC))) return;
        m.sb(a, 0); inc(m, a); break;
      case 3:
        if (m.lw(a + 0x19C) < 0) {
          m.sw(a + 0x19C, (m.lw(a + 0x19C) + m.lw(SC(m) + 8)) | 0);
          const v = m.lw(S0 + 8);
          m.sw(S0 + 8, (v + trunc8(v)) | 0);
          return;
        }
        m.sw(a + 0x19C, 0); m.sb(a, 1); inc(m, a); break;
      case 4:
        if (advance(m, a) !== 0) { rc(m, 0x800F844C, a); andF(m, a, 0xFFFF7DFF); andS(m, 0xFEFFFFFF); }
        break;
    }
  });

  // ---- sub 20 800FD504: placement by actor id 0x6D / 0x6E and story flags 0x3B, 0x34, 0x3E
  P(0x800FD504, (m, a) => {
    const id = m.lh(a + 0x850);
    if (id === 0x6D) {
      m.call(E.flagSet, FL, 0x3B); m.call(E.flagSet, FL, 0x34);
      if (m.call(E.flagGet, FL, 0x3B) === 0) {
        orS(m, 0x5001); m.call(E.flagSet, FL, 0x3B); bc0(m, a, 0, m.lh(a + 0x85E));
        return;
      }
      orS(m, 0x4000);
      let z;
      if (m.call(E.flagGet, FL, 0x34) === 0) { m.sw(a + 0x198, -500); z = 2000; }
      else {
        if (m.call(E.flagGet, FL, 0x3E) === 0) {
          orS(m, 0x1000);
          rc(m, 0x800F84B4, a, 0);
          m.sw(a + 0x198, 5000); m.sw(a + 0x19C, 0x9C4); m.sw(a + 0x1A0, -0x17E);
          m.sh(a + 0x1C8, 0); m.sh(a + 0x1C4, 0); m.sh(a + YAW, 0x400);
          bc0(m, a, 0x12, 0x13);
          return;
        }
        m.sw(a + 0x198, -500); z = -0x180;
      }
      m.sw(a + 0x19C, 0); m.sw(a + 0x1A0, z);
      m.sh(a + 0x1C8, 0); m.sh(a + YAW, 0); m.sh(a + 0x1C4, 0);
      bc0(m, a, 2, 1);
    } else if (id === 0x6E) {
      if (m.call(E.flagGet, FL, 0x3B) === 0) m.call(E.flagSet, FL, 0x3B);
      else { m.sw(a + 0x198, -1000); m.sw(a + 0x19C, 0); m.sw(a + 0x1A0, 5000); }
      bc0(m, a, 2, m.lh(a + 0x85E));
      orS(m, 0x4000);
    }
  });

  // ---- sub 21 800FD71C: swoop from the hang (turns away by S+0x20)
  P(0x800FD71C, (m, a) => {
    const s = m.lh(a + 0x31C);
    if (s !== 1) {
      if (s > 1) {
        if (s === 2) {
          if (rc(m, 0x800F84E8, a, 1, 3) !== 0) { c2c(m, a, 0x15, 2); inc(m, a); }
          swoopStep(m, a);
          return;
        }
        if (s !== 3) return;
        if (advance(m, a) !== 0) {
          if (m.call(E.fdec, a) < 0x1771) {
            andF(m, a, 0xFFFF7FFF); andS(m, 0xFFFDFFFB); bc0(m, a, 1, 4);
          } else { c2c(m, a, 0x13, 4); m.sh(a + 0x31C, 1); }
        }
        swoopStep(m, a);
        swoopHit(m, a, 3001);
        return;
      }
      if (s !== 0) return;
      inc(m, a);
    }
    if (rc(m, 0x800F84E8, a, 1, 2) !== 0) {
      m.call(E.snd3, a, 10, 0); m.call(E.snd, a, 2); c2c(m, a, 0x14, 2); inc(m, a);
      if ((m.lw(a + F) & 0x40) !== 0) andS(m, 0xFFFFFFBF);
      swoopAim(m, a, false);
      orF(m, a, 0x8000);
      m.sw(SC(m) + 0x1C, 0x12);
      m.sh(a + YAW, m.lh(a + YAW) - m.lh(SC(m) + 0x20));
    }
  });

  // ---- sub 22 800FDBB0: scripted pair (ids 0x97/0x98/0xEB/0xEC): wait for a story flag, emerge, set flags
  P(0x800FDBB0, (m, a) => {
    const id = () => m.lh(a + 0x850);
    switch (m.lh(a + 0x31C)) {
      case 0:
        if (id() === 0xEB) m.sw(A(0x800FF8D0), 0);
        else if (id() === 0xEC) orF(m, a, 0x8000);
        rc(m, 0x800F84B4, a, 0);
        m.sh(m.lw(a + 0x8BC) + 0xD4, 1);
        m.sw(a + 0x8B4, 1);
        inc(m, a); orS(m, 0x1000000);
        m.sw(a + 0x170, 0);
        break;
      case 1: {
        const c = id();
        if (c === 0xEB) { if (m.call(E.flagGet, FL, 0x44) === 0) return; }
        else if (c < 0xEC) { if (c > 0x98 || c < 0x97) return; if (m.call(E.flagGet, FL, 0x60) === 0) return; }
        else { if (c !== 0xEC) return; if (m.lw(A(0x800FF8D0)) === 0) return; }
        inc(m, a); break;
      }
      case 2:
        if (rc(m, 0x800F84E8, a, 1, 2) === 0) return;
        c2c(m, a, 0x14, 2); m.sw(a + 0x170, 0x1000); inc(m, a); break;
      case 3: {
        if (m.lh(clip(m, a) + 0x14) !== 0x3D0) return;
        m.sb(a, 0);
        const S = SC(m); m.sw(S + 0x18, 400); m.sw(S + 0x1C, 0x14);
        inc(m, a); break;
      }
      case 4: {
        const c = id(), n = () => m.lw(SC(m) + 0x1C);
        const hide = () => { m.sh(m.lw(a + 0x8BC) + 0xD4, 0); m.sw(a + 0x8B4, 0); };
        if (c === 0x98 || c === 0x97) {
          if (n() === 5) hide();
          if (n() === 10) {
            if (m.call(E.flagGet, FL, c === 0x98 ? 0x4F : 0x4E) === 0) m.call(E.flagSet, FL, c === 0x98 ? 0x66 : 0x65);
            m.call(E.flagSet, FL, 0xB0);
          }
        } else if (c === 0xEB) {
          if (n() === 5) hide();
          if (n() === 10) {
            if (m.call(E.flagGet, FL, 0x4A) === 0) { m.call(E.flagSet, FL, 100); m.call(0x800738B0, 0xFF, 0xFF, 0x16, 9); }
            else m.call(E.flagSet, FL, 100);
          }
        } else if (c === 0xEC) {
          if (n() === 5) { andF(m, a, 0xFFFF7FFF); hide(); }
        } else if (n() === 5) hide();
        rise(m, a); break;
      }
      case 5: fall(m, a); break;
      case 6:
        if (advance(m, a) !== 0) {
          toFly(m, a, 2, 0xFEFFFC7F);
          if (id() === 0xEB) m.sw(A(0x800FF8D0), 1);
        }
        break;
    }
  });

  // ---- sub 24 800FE210: fly to the point 60 ahead of the player, then sub 4-like circling (0x100004)
  P(0x800FE210, (m, a) => {
    const s = m.lh(a + 0x31C);
    if (s === 1) {
      const sp = m.push(32), B = sp + 16;
      m.call(E.rotv2, a + 0x1C4, B, -100);
      const z = (Math.imul(m.lw(B + 8), 0x3C) + m.lw(PZ)) | 0, S = SC(m);
      m.sw(S + 0x60, (Math.imul(m.lw(B), 0x3C) + m.lw(PX)) | 0);
      m.sw(S + 0x68, z);
      m.pop(32);
      inc(m, a);
    } else if (s < 2) {
      if (s === 0) {
        const c = clip(m, a);
        if (m.lhu(c + 0x14) < m.lhu(c + 0x16)) {
          const v = s16(m.call(E.stat, a, 1)), S = SC(m);
          m.sw(S, v); m.sw(S + 8, 0); inc(m, a); m.sw(S + 0x4C, 0);
        }
      }
    } else if (s === 2) {
      rc(m, 0x800F91E0, a, SC(m) + 0x60);
      if ((m.lw(0x800635A0) & 3) === 0 && m.call(E.d2, a + 0x198, SC(m) + 0x60) < 2000) inc(m, a);
      if (m.lw(a + F) & 0x20) {
        m.call(E.fdec, a);
        const y = m.lh(a + YAW);
        const sp = m.push(32), O1 = sp + 16, O2 = sp + 20;
        m.sh(a + YAW, (y + 0x400) & 0xFFF);
        let w1 = rc(m, 0x800F8B60, a, -m.lh(a + 0x866), O1);
        m.sh(a + YAW, (m.lh(a + YAW) - 0x800) & 0xFFF);
        let w2 = rc(m, 0x800F8B60, a, -m.lh(a + 0x866), O2);
        m.pop(32);
        m.sh(a + YAW, y);
        let t = 0;
        if ((m.lw(SC(m) + 12) & 0x4000) === 0 && ((w1 !== -1 && w2 !== -1) || rnd(m) < 0xB2)) { w1 = 0; w2 = 0; }
        if (w1 === -1) t = 0x2C;
        else if (w2 === -1) t = -0x2C;
        else {
          if (rc(m, 0x800F8F10, a) >= 0) { rc(m, 0x800F844C, a); return; }
          if (m.lw(SC(m) + 0x28) < -0xB9F && (m.lw(a + F) & 0x200) === 0) {
            if ((sC(m) & 0x4000) === 0) bc0(m, a, 8, m.lh(a + 0x85E));
            else inc(m, a);
          }
        }
        m.sh(a + YAW, m.lh(a + YAW) + t);
      }
    } else if (s === 3) {
      orS(m, 0x100004);
      c54(m, a, 1, 0x16, 4);
    }
  });

  // ---- sub 25 800FE56C: hover 150 frames then dive (rand < 0x7F) or fly
  P(0x800FE56C, (m, a) => {
    const s = m.lh(a + 0x31C);
    if (s === 0) {
      const S = SC(m);
      m.sw(S + 8, 0x96); m.sw(S + 12, m.lw(S + 12) & 0xFFEFFFFF); inc(m, a);
    } else if (s !== 1) return;
    let go = true;
    if ((m.lw(a + F) & 0x40) === 0) {
      const t = (m.lw(SC(m) + 8) - 1) | 0;
      m.sw(SC(m) + 8, t);
      if (t > 0) go = false;
      else if (rnd(m) < 0x7F) { c54(m, a, 4, 0x11, 4); andS(m, 0xFFFAFFFF); go = false; }
    }
    if (go) rc(m, 0x800F844C, a);
    flap(m, a);
  });

  // ---- sub 26 800FE700: hidden respawn (parts off, then sub 0x13)
  P(0x800FE700, (m, a) => {
    const s = m.lh(a + 0x31C);
    if (s === 0) {
      m.sh(a + 0x1C4, 0); m.sh(a + YAW, 0); m.sh(a + 0x1C8, 0);
      m.sh(m.lw(a + 0x8BC) + 0xD4, 1);
      for (let i = 1; i < m.lbu(a + 0x28); i++) m.sb(a + i, 0);
      m.sw(a + 0x170, 0); orF(m, a, 2); inc(m, a);
    } else if (s === 2) {
      m.sw(a + 0x170, 0x1000); andF(m, a, 0xFFFFFFFD);
      bc0(m, a, 0x13, m.lh(a + 0x85E));
    }
  });

  // ---- modes (0x800FF7B8): 0 -> mode 1; 1 wing sound + run; 2 hit-locked run; 3 run; 4 empty
  const run = (m, a) => {
    jt(m, m.lw(A(0x800FF6E0) + m.lh(a + 0x318) * 4), a);
    if (m.lh(a + 0x31A) < 0) jt(m, m.lw(A(0x800FF74C) + m.lh(a + 0x318) * 4), a);
    const c = clip(m, a);
    if (m.lh(c + 0x14) === m.lh(c + 0xE)) { m.sw(a + 0x884, 0); m.sw(a + 0x87C, 0); }
  };
  P(0x800FE7D4, (m, a) => { m.sh(a + 0x316, 1); });
  P(0x800FE7E0, (m, a) => { rc(m, 0x800F83CC, a); run(m, a); });
  P(0x800FE87C, (m, a) => { m.sh(a + 0x324, -1); andF(m, a, 0xFFFFFFEF); run(m, a); });
  P(0x800FE92C, (m, a) => { run(m, a); });

  // ---- 800FE9CC (v0 = S, falls into 9D4): the tongue on the attached actor (S+0x38): extend, hold, bite, retract
  P(0x800FE9CC, (m, a) => {
    let S = SC(m);
    const r0 = m.lhu(A(0x800FF7CC)), r1 = m.lhu(A(0x800FF7CE)), r2 = m.lhu(A(0x800FF7D0));
    const t = m.lw(S + 0x38);
    let bump = false;
    const hit = () => { m.call(E.atk, a, 8, 0); m.call(E.atk2, a); };
    switch (m.lw(S + 0x3C)) {
      case 1:
        m.sw(t + 0x1CC, (m.lw(a + 0x16C) + 0x500) | 0);
        m.sh(t + 0x1C4, r0); m.sh(t + 0x1C6, r1); m.sh(t + 0x1C8, r2);
        bump = true; break;
      case 2: {
        const n = m.lw(t + 0x1D0);
        m.sw(SC(m) + 0x40, n); m.sb(t + n, 1);
        S = SC(m); bump = true; break;
      }
      case 3:
        if ((m.lw(a + F) & 0x10) === 0) {
          const i = m.lw(SC(m) + 0x40);
          m.sb(t + i, 0);
          m.sw(S + 0x40, i - 1);
          if (m.lw(SC(m) + 0x40) === 4 && (m.lw(a + F) & 0x40) && rc(m, 0x800F8830, a, 12) !== 0
            && m.call(E.fdec, a) < 0x9C5 && rc(m, 0x800FA14C, a) !== 0) hit();
          const T = SC(m);
          if (m.lw(T + 0x40) === 0) { m.sw(T + 0x40, 1); m.sw(T + 0x3C, m.lw(T + 0x3C) + 1); }
          m.sb(t + m.lw(SC(m) + 0x40), 1);
        } else {
          const T = SC(m);
          m.sw(T + 0x3C, 6); m.sw(S + 0x40, m.lw(T + 0x40) - 1);
        }
        break;
      case 4: case 5: S = SC(m); bump = true; break;
      case 6:
        if (m.lw(a + F) & 0x40) {
          const c = rc(m, 0x800F8830, a, 12);
          S = SC(m);
          if (c === 0) { bump = true; break; }
          const d = m.call(E.fdec, a);
          S = SC(m);
          if (d > 0xDAC) { bump = true; break; }
          if (rc(m, 0x800FA14C, a) !== 0) hit();
        }
        S = SC(m); bump = true; break;
      case 7: {
        const i = m.lw(SC(m) + 0x40);
        m.sb(t + i, 0);
        const T = SC(m);
        m.sw(S + 0x40, i + 1);
        const j = m.lw(T + 0x40);
        if (j === m.lw(t + 0x1D0)) m.sw(T + 0x3C, 0); else m.sb(t + j, 1);
        break;
      }
    }
    if (bump) m.sw(S + 0x3C, m.lw(S + 0x3C) + 1);
    m.call(0x8006FD84, t + 0x180, t + 0x170);
  });

  // ---- 800FEC78: hide every part of the attached actor
  P(0x800FEC78, m => {
    const p = m.lw(SC(m) + 0x38);
    for (let i = 0; i < m.lbu(p + 0x28); i++) m.sb(p + i, 0);
  });

  // ---- 800FECC0 (v0 = S, falls into ECC8): speed = S+0 scaled up with distance (6/5, 3/2, 7/4, 2), floor -127
  P(0x800FECC0, (m, a) => {
    m.sh(a + 0x866, m.lw(SC(m)));
    if (m.call(E.fde0, a) > 5000) {
      const v = m.lh(a + 0x866);
      if (m.call(E.fde0, a) < 0x2711) m.sh(a + 0x866, (v * 6 / 5) | 0);
      else if (m.call(E.fde0, a) < 0x3A99) m.sh(a + 0x866, (v * 3 / 2) | 0);
      else if (m.call(E.fde0, a) < 0x4E21) { const w = v * 7; m.sh(a + 0x866, (w < 0 ? w + 3 : w) >> 2); }
      else m.sh(a + 0x866, v << 1);
    }
    if (m.lh(a + 0x866) < -0x7F) m.sh(a + 0x866, -0x7F);
  });

  // ---- 800FEDDC: shadow height on the attached record (+0x8BC); damage window countdown while hanging
  P(0x800FEDDC, (m, a) => {
    const g = m.lw(a + 0x8BC);
    if ((sC(m) & 0x1000) === 0) {
      m.sw(g + 0xB0, 0);
      if (m.lh(a + 0x1C4) !== 0x800) m.sw(g + 0xB0, m.lw(a + 0x19C));
    } else { m.sw(g + 0xB0, (m.lw(a + 0x19C) - 3000) | 0); m.sh(g + 0xD4, 1); }
    const S = SC(m);
    if (m.lw(a + F) & 0x200) {
      const v = m.lw(S + 0x44);
      if (v !== 0) { m.sw(S + 0x44, v - 1); if (v - 1 < 0) m.sw(S + 0x44, 0); }
    }
  });

  // ---- 800FEE88(slot, actor): spawn init
  P(0x800FEE88, (m, p, a) => {
    m.sw((Math.imul(m.lw(p), 4) + 0x800B87F0) | 0, A(0x800FF544));
    m.sw(a + 0x840, m.lb(a + 0x315) === 14 ? A(0x800FF450) : A(0x800FF35C));
    m.sw(a + 0x844, A(0x800FF620));
    if (m.lw(a + 0x19C) < -2999) { m.sh(a + 0x1C4, 0x800); orF(m, a, 0x8200); }
    else if (m.lw(a + 0x19C) < 0) { m.sh(a + 0x1C4, 0xFC00); m.sh(a + 0x1C8, 0x400); orF(m, a, 0x8000); }
    m.sw(A(0x800FF8CC), (A(0x800FF7E4) + m.lbu(a + 0x314) * 0x74) | 0);
    const v = s16(m.call(E.stat, a, 0));
    let S = SC(m);
    m.sw(S, v);
    for (let o = 4; o <= 0x2C; o += 4) m.sw(S + o, 0);
    m.sh(S + 0x30, 0); m.sh(S + 0x32, 0); m.sw(S + 0x34, 0);
    m.sw(S + 0x44, 0); m.sw(S + 0x48, 0); m.sw(S + 0x4C, 0);
    const t = m.call(0x80077738);
    S = SC(m);
    m.sw(S + 0x38, t); m.sw(S + 0x40, 0); m.sw(S + 0x3C, 0); m.sw(S + 0x70, 0);
    m.call(0x8006D840, t);
    const st = m.lw(0x800A8A5C), rm = m.lw(0x800B4218);
    if ((st === 1 && rm === 0) || (st === 2 && (rm === 6 || rm === 9)) || (st === 11 && rm === 0) || (st === 13 && rm === 2)) orS(m, 0x4000);
  });

  // ---- 800FF088: tick
  P(0x800FF088, (m, a) => {
    m.sw(A(0x800FF8CC), (A(0x800FF7E4) + m.lbu(a + 0x314) * 0x74) | 0);
    jt(m, m.lw(A(0x800FF7B8) + m.lh(a + 0x316) * 4), a);
    rc(m, 0x800FE9CC, a);
    rc(m, 0x800FECC0, a);
    const S = SC(m);
    let hit = (m.lw(a + F) & 0x10) !== 0;
    if (!hit && (m.lw(S + 12) & 0x3000000) === 0x2000000) {
      m.sh(a + 0x31E, 0);
      m.sw(S + 12, m.lw(S + 12) & 0xFDFFFFFF);
      hit = true;
    }
    if (hit) { rc(m, 0x800FA600, a); m.call(E.hitEnd, a); }
    rc(m, 0x800FEDDC, a);
  });

  const api = { PORT, opt, setBank(off) { OFF = off; }, bank: () => OFF };
  if (typeof module !== 'undefined') module.exports = api; else self.PORT0D = api;
})();
