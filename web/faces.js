// NOT THE GAME: animated faces (user 2026-11-01, GunSurvivor-App/research/FACES_LIPSYNC.md). The game's cutscene
// heads are one painted texture with no face animation; this blinks, looks around, lip-syncs to the voice line and
// shows a per-line expression, at the game's own texture size (no HD face), and drops the jaw in 3D.
//  - Frames are generated at load from the model's own texels (faces/rigs.json says where the brows, eyes and mouth
//    are; no pixels ship). A model whose head corners do not checksum to the rig's sum is never touched.
//  - Mouth: audio/lipsync/XA_<t>_<c>.json per voice line (tools/faces_lipsync.py: Rhubarb Lip Sync's shapes when it
//    ran, else the voice's own loudness), one entry per 30 Hz cutscene frame from the line's op 0x63 frame.
//  - Who talks: faces/lines.json who (the rig's name: ark, lott, lily, andy, vincent; or a voice with no face: mother,
//    pa, ...), else the caption on screen during the line (x > 0 = the right side = Ark).
//  - Expression per line: faces/lines.json (emo, k); the cutscene editor's Face tracks (one per face) override it.
//  - Blink / gaze timing ported from Dino Crisis Modern Edition (ROTMILL, MIT; licenses/DinoCrisisME-faces-MIT.txt):
//    a blink every 3-7 s, 8 % doubled at +0.34 s, half 1 frame / closed 2 / half 1; a gaze every 0.7-2.2 s, 35 % ahead,
//    20 % blink on a large gaze change. Seeded per scene, so the editor scrubs to the same face every time.
// Clocks: the viewer's cutscene player (events.js evCutscene -> faceCutFrame), the cutscene editor (cutedit.js
// cePuppet -> faceCutFrame) and game mode (gamevm.js gvmFrame -> faceGvmFrame: the worker's voice starts, as gvmmsg.js).
// Option gvmFaces ("animated faces", F10), on by default; off puts every face back to the game's texels.
const FACE = {rigs: null, lines: {}, ls: new Map(), ready: null, lead: 1, gm: {room: '', xa: [], pass: 0}, ov: null};
const faceOn = () => typeof gvmOpt !== 'function' || gvmOpt('gvmFaces', true);
function faceLoad() {
  if (FACE.ready) return FACE.ready;
  const j = u => fetch(u, {cache: 'no-store'}).then(r => r.ok ? r.json() : null).catch(() => null);
  FACE.ready = Promise.all([j('faces/rigs.json'), j('faces/lines.json')]).then(([r, l]) => { FACE.rigs = r || {}; FACE.lines = l || {}; });
  return FACE.ready;
}
faceLoad();
// the lip sync track of voice line t_c: undefined while it loads, null when there is none
function faceTrack(key) {
  if (FACE.ls.has(key)) return FACE.ls.get(key);
  FACE.ls.set(key, undefined);
  fetch(`audio/lipsync/XA_${key}.json`, {cache: 'no-store'}).then(r => r.ok ? r.json() : null).catch(() => null)
    .then(d => FACE.ls.set(key, d && d.open ? d : null));
  return undefined;
}

// ------------------------------------------------------------------ rig binding
function faceSum(C, first, count) {
  const M = 1000000007; let s = 0;
  for (let i = first; i < first + count && i < C.length; i++) {
    const c = C[i];
    s = (s * 31 + c[0] * 7 + c[1] * 13 + c[2] * 17 + c[9] * 3 + c[10] * 5) % M;
    if (s < 0) s += M;
  }
  return s;
}
// a.face = {rig, jw (per corner jaw weight), ang} or false; meta._face = the texture work (one per model: meta._tx is shared)
function faceBind(a) {
  if (a.face !== undefined || !FACE.rigs) return a.face;
  a.face = false;
  const id = a.meta && a.meta.id;
  for (const k in FACE.rigs) {
    const r = FACE.rigs[k];
    if (!r || !r.models || !r.models.includes(id)) continue;
    const C = a.meta.corners, sums = [].concat(r.sum);   // sum: one checksum, or a list (variants with the same face layout)
    if (!sums.includes(faceSum(C, r.first, r.count))) { console.warn('[faces]', id, 'head checksum differs: left alone'); return false; }
    const jw = new Float32Array(C.length);
    for (let i = r.first; i < r.first + r.count; i++) {
      const c = C[i];
      if (c[3] !== r.coord) continue;
      for (const v of r.jaw.verts) if (Math.abs(c[0] - v[0]) <= 2 && Math.abs(c[1] - v[1]) <= 2 && Math.abs(c[2] - v[2]) <= 2) { jw[i] = v[3]; break; }
    }
    a.face = {rig: r, name: r.as || k, jw, ang: 0, key: ''};   // r.as: a second rig of the same person (andy_hood = EV_07A, 2026-11-29)
    faceTexInit(a.meta, r);
    return a.face;
  }
  return false;
}

// ------------------------------------------------------------------ texel frames
// meta._face: the rig's box of the head tile copied once (orig), generated frames cached by state key.
// r.flip 'v': the face is painted upside down on the tile (Lott, Vincent): the rig is written in face space (the face
// upright), where row v is tile row v0 + v1 - v inside the box; the box itself is the same rows in both
function faceTexInit(meta, r) {
  if (meta._face || !meta._tx) return;
  const A = meta.atlas, cols = A.w / 256, t = r.tile, ox = (t % cols) * 256, oy = Math.floor(t / cols) * 256;
  const [u0, v0, u1, v1] = r.box, W = u1 - u0 + 1, H = v1 - v0 + 1, img = meta._tx.image.data, orig = new Uint8Array(W * H * 4);
  for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
    const s = ((oy + v0 + v) * A.w + ox + u0 + u) * 4;
    orig.set(img.subarray(s, s + 4), (v * W + u) * 4);
  }
  meta._face = {ox, oy, u0, v0, W, H, orig, cache: new Map(), key: '', flip: r.flip === 'v'};
}
// a working copy of the box with texel access in tile coordinates (u, v)
function faceBuf(F) {
  const d = F.orig.slice();
  const at = (u, v) => { const r = Math.max(0, Math.min(F.H - 1, v - F.v0)); return ((F.flip ? F.H - 1 - r : r) * F.W + Math.max(F.u0, Math.min(F.u0 + F.W - 1, u)) - F.u0) * 4; };
  return {d, at,
    get: (u, v) => { const i = at(u, v); return [d[i], d[i + 1], d[i + 2], d[i + 3]]; },
    set: (u, v, p) => { const i = at(u, v); d[i] = p[0]; d[i + 1] = p[1]; d[i + 2] = p[2]; d[i + 3] = p[3]; }};
}
const fMul = (p, k) => [Math.min(255, Math.round(p[0] * k)), Math.min(255, Math.round(p[1] * k)), Math.min(255, Math.round(p[2] * k)), p[3]];
const fMix = (p, q, t) => [Math.round(p[0] + (q[0] - p[0]) * t), Math.round(p[1] + (q[1] - p[1]) * t), Math.round(p[2] + (q[2] - p[2]) * t), p[3]];
// column u, rows va..vb: content moves s rows (s > 0 down); the rows it uncovers repeat the edge row
function fColShift(B, u, va, vb, s) {
  if (!s) return;
  const col = []; for (let v = va; v <= vb; v++) col.push(B.get(u, v));
  for (let v = va; v <= vb; v++) B.set(u, v, col[Math.max(0, Math.min(col.length - 1, v - va - s))]);
}
// the expression's texel moves, from faces/lines.json emo: brows (inner end down / up, whole brow up), lids, mouth corners
const FACE_EMO = {
  calm: {},
  anger: {brow: 'in-', bn: 3, lid: 1, corner: 1},
  pain: {brow: 'in+', bn: 2, lid: 1, corner: 1},
  sadness: {brow: 'in+', bn: 3, corner: 1},
  joy: {corner: -1, lid: 1},
  determination: {brow: 'in-', bn: 2},
  fear: {brow: 'up', inner: 1},
  anxiety: {brow: 'in+', bn: 2},
  surprise: {brow: 'up'},
  smirk: {corner: -1, side: 1, brow: 'one'},
  confused: {brow: 'one'}   // one brow raised (user 2026-11-29, library 5_5 "Cleaners? What do you mean?")
};
// k 0..1 grades it (the ease in / out): the brows move a column at a time, then the lids and mouth corners join.
// emph: a stressed word lifts the brows a row (whole brow, or only the outer part when the expression lowers them)
function faceEmoApply(B, r, emo, k, emph) {
  const E = FACE_EMO[emo] || {};
  const brow = k >= 0.2 ? E.brow : null;
  for (let s = 0; s < r.brows.length; s++) {
    const b = r.brows[s], inn = b.inner > 0 ? b.u1 : b.u0, dir = b.inner > 0 ? -1 : 1;   // dir: from the inner end outward
    const va = b.v0 - 2, vb = b.v1, w = b.u1 - b.u0 + 1;
    const down = new Set();
    if (brow === 'up' || (brow === 'one' && s === 0)) {
      const n = Math.max(1, Math.round(w * Math.min(1, k * 1.5)));   // from the inner end out, then the whole brow
      for (let j = 0; j < n; j++) fColShift(B, inn + dir * j, va, vb - 1, -1);
      if (E.inner && k >= 0.65) for (let j = 0; j < 2; j++) fColShift(B, inn + dir * j, va, vb - 1, -1);
      if (k >= 1.2) for (let j = 0; j < w; j++) fColShift(B, inn + dir * j, va, vb - 1, -1);   // strong tier (rig emoK > 1): a second row up
    } else if (brow === 'in-' || brow === 'in+') {
      const n = Math.max(1, Math.round(E.bn * k)), sh = brow === 'in-' ? 1 : -1;
      for (let j = 0; j < n; j++) { fColShift(B, inn + dir * j, va, sh > 0 ? vb : vb - 1, sh); if (sh > 0) down.add(j); }
      if (k >= 1.2) for (let j = 0; j < 2; j++) fColShift(B, inn + dir * j, va, sh > 0 ? vb : vb - 1, sh);   // strong tier: the inner end a row further
    }
    if (emph && brow !== 'up') for (let j = 0; j < w; j++) if (!down.has(j) && (brow !== 'in-' || j >= 3)) fColShift(B, inn + dir * j, va, vb - 1, -1);
  }
  if (!FACE_EMO[emo] || k < 0.35) return 0;
  const strong = k >= 0.65;
  if (E.corner && strong) {
    const m = r.mouth, cs = [[m.corners[0], m.corners[1]], [m.corners[3], m.corners[2]]];   // [outer, inner] per side
    cs.forEach(([o, i], s) => {
      if (E.side !== undefined && E.side !== s) return;
      fColShift(B, o, m.seam - 2, m.lip[0] + 1, E.corner * (k >= 1.2 ? 2 : 1));   // strong tier: the outer corner two rows
      if (k >= 0.9) fColShift(B, i, m.seam - 2, m.lip[0] + 1, E.corner);
    });
  }
  return strong ? (E.lid ? E.lid + (k >= 1.2 ? 1 : 0) : 0) : 0;   // strong tier: the lids a row lower
}
// lids: L rows of the eye covered from the top (0 open .. 3 shut); gaze: the iris rows slide dx texels
function faceEyes(B, r, L, gx) {
  for (const e of r.eyes) {
    if (gx) for (let v = e.v0; v <= e.v1; v++) {
      const row = []; for (let u = e.u0; u <= e.u1; u++) row.push(B.get(u, v));
      for (let u = e.u0 + 1; u < e.u1; u++) B.set(u, v, row[Math.max(1, Math.min(row.length - 2, u - e.u0 - gx))]);
    }
    if (!L) continue;
    const n = Math.min(L, e.v1 - e.v0 + 1);
    // the lid: skin from under the eye, a little darker; its edge: the lash row above the eye, softened toward the skin
    for (let u = e.u0; u <= e.u1; u++) {
      const skin = fMul(B.get(u, e.skin - 1), 0.86), lash = fMix(B.get(u, e.v0 - 1), skin, 0.35);
      for (let j = 0; j < n; j++) B.set(u, e.v0 + j, j === n - 1 ? lash : fMix(skin, lash, j === 0 ? 0.3 : 0));
    }
  }
}
// mouth shape (Rhubarb letters). Open shapes put K rows of mouth below the seam, elliptical across the lips; the lower
// lip moves down whole and the chin rows under it are squeezed into what is left (the jaw drops in 3D as well)
// Subtle only (user 2026-11-01: "no wide mouth opening, subtle"): at most one row of opening, two only in the middle
// columns of D (the loudest vowel); never wider than the lips
const FACE_SHAPES = {X: null, A: {close: 1}, B: {K: 1, hw: 0.6}, C: {K: 1, hw: 0.85, teeth: 1}, D: {K: 2, hw: 0.7, teeth: 1},
  E: {K: 1, hw: 0.65}, F: {K: 1, hw: 0.45}, G: {K: 0, teethLip: 1}, H: {K: 1, hw: 0.85, tongue: 1}};
// big: a rig with mouthK (andy, user 2026-11-29: "andy's mouth doesn't open even when he screams") opens 1-2 rows more and
// wider with the voice's loudness (faceState st.big); every other face stays subtle
function faceMouth(B, r, shape, big = 0) {
  const S0 = FACE_SHAPES[shape], m = r.mouth; if (!S0) return;
  const S = big && S0.K ? Object.assign({}, S0, {K: S0.K + big, hw: Math.min(1, S0.hw * (1 + 0.15 * big))}) : S0;
  const ua = Math.floor(m.cx - m.hw), ub = Math.ceil(m.cx + m.hw);
  // the mouth's own colours: inside = the seam darkened, teeth = the lower lip's brightest texel dimmed
  let seam = [0, 0, 0, 255], sh = [0, 0, 0, 255], hi = [0, 0, 0, 255], ns = 0;
  for (let u = ua + 1; u < ub; u++) {
    const p = B.get(u, m.seam), q = B.get(u, m.lip[1] - 1); seam = seam.map((x, i) => i < 3 ? x + p[i] : 255); sh = sh.map((x, i) => i < 3 ? x + q[i] : 255); ns++;
    for (let v = m.lip[0]; v <= m.lip[0] + 1; v++) { const q = B.get(u, v); if (q[0] + q[1] + q[2] > hi[0] + hi[1] + hi[2]) hi = q; }
  }
  seam = seam.map((x, i) => i < 3 ? x / ns : 255); sh = sh.map((x, i) => i < 3 ? x / ns : 255);
  // inside: the seam and the shadow under the lower lip, darkened (a warm dark, not black); tongue: the lip shadow
  const inside = fMix(fMul(seam, 0.42), fMul(sh, 0.42), 0.5), teeth = fMul(hi, 0.88), tongue = fMix(inside, fMul(sh, 0.8), 0.6);
  if (S.close) { for (let u = ua + 1; u < ub; u++) B.set(u, m.seam, fMul(B.get(u, m.seam), 0.72)); return; }
  if (S.teethLip) { for (let u = ua + 2; u < ub - 1; u++) B.set(u, m.lip[0], fMix(B.get(u, m.lip[0]), teeth, 0.7)); return; }
  const hw = m.hw * S.hw, cx = m.cx;
  for (let u = ua - 1; u <= ub + 1; u++) {
    const x = (u - cx) / hw, kk = Math.abs(x) >= 1 ? 0 : Math.round(S.K * Math.sqrt(1 - x * x));
    if (!kk) continue;
    const col = []; for (let v = m.seam + 1; v <= m.chin[1]; v++) col.push(B.get(u, v));   // lip rows then chin rows
    const nl = m.lip[1] - m.lip[0] + 1, nc = m.chin[1] - m.chin[0] + 1, nc2 = nc - kk;
    let v = m.seam + 1;
    for (let j = 0; j < kk; j++, v++) B.set(u, v, S.teeth && j === 0 && Math.abs(x) < 0.8 ? teeth : S.tongue && j === kk - 1 ? tongue : inside);
    for (let j = 0; j < nl; j++, v++) B.set(u, v, col[j]);
    for (let j = 0; j < nc2; j++, v++) B.set(u, v, col[nl + Math.min(nc - 1, Math.round(j * (nc - 1) / Math.max(1, nc2 - 1)))]);
  }
}
// the face state's texels into the shared texture (one model: one upload when the state changes)
function faceTexApply(meta, r, st) {
  const F = meta._face; if (!F) return;
  const key = st ? `${st.emo}|${st.k}|${st.lid}|${st.gx}|${st.gy || 0}|${st.emph || 0}|${st.shape}|${st.big || 0}` : 'orig';
  if (F.key === key) return;
  F.key = key;
  let d = F.cache.get(key);
  if (!d) {
    if (!st) d = F.orig;
    else {
      const B = faceBuf(F);
      const lid = faceEmoApply(B, r, st.emo, st.k, st.emph);
      faceMouth(B, r, st.shape, st.big || 0);
      faceEyes(B, r, Math.max(st.lid, lid, st.gy < 0 ? 1 : 0), st.gx);   // looking down: the upper lid follows a row
      d = B.d;
    }
    if (F.cache.size > 400) F.cache.clear();
    F.cache.set(key, d);
  }
  const A = meta.atlas, img = meta._tx.image.data;
  for (let v = 0; v < F.H; v++) img.set(d.subarray(v * F.W * 4, (v + 1) * F.W * 4), ((F.oy + F.v0 + v) * A.w + F.ox + F.u0) * 4);
  meta._tx.needsUpdate = true;
}

// ------------------------------------------------------------------ the jaw (actorPose: events.js)
// head-local x forward, y down: the chin turns about the hinge (z axis) by ang x weight; returns the moved corner or null
function faceJaw(a, i, c) {
  const F = a.face; if (!F || !F.ang) return null;
  const w = F.jw[i]; if (!w) return null;
  const [hx, hy] = F.rig.jaw.hinge, t = F.ang * w, cs = Math.cos(t), sn = Math.sin(t), dx = c[0] - hx, dy = c[1] - hy;
  const q = c.slice(); q[0] = hx + dx * cs - dy * sn; q[1] = hy + dx * sn + dy * cs;   // the rest (coordinate, normal, uv) kept
  return q;
}

// ------------------------------------------------------------------ blink and gaze (Dino Crisis ME numbers, MIT)
function faceRand(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// per seed: blink starts and gaze events up to frame f, extended as needed (deterministic: the editor scrubs to the same
// face, a replay looks the same). Gaze events [frame, kind, x, y, until]: kind 'att' = toward the scene's attention
// target (the other speaker, the listener, or the camera; faceAttFn), 'rnd' = a random look (DC ME f2_look_now: x in
// [-1, 1], y in [-0.5, 0.4]), 'away' = a short glance off (6-15 frames) that comes back to the look before it.
// Intervals are random (0.7-2.2 s between looks, 3-7 s between blinks), never regular; a large change blinks with the
// saccade 20 % of the time (DC ME), a small one 10 % (user 2026-11-01: blinks paired with looks).
const FACE_SCHED = new Map();
function faceSched(seed, f) {
  let S = FACE_SCHED.get(seed);
  if (!S) {
    S = {rnd: faceRand(seed), blinks: [], gaze: [[0, 'att', 0, 0, 0]], tb: 0, tg: 0, px: 0};
    FACE_SCHED.set(seed, S); if (FACE_SCHED.size > 64) FACE_SCHED.delete(FACE_SCHED.keys().next().value);
    S.tb = Math.round(30 * (1 + 2.5 * S.rnd())); S.tg = Math.round(30 * (0.3 + 1.2 * S.rnd()));
  }
  const R = S.rnd;
  while (S.tb <= f + 300 || S.tg <= f + 300) {
    if (S.tb <= S.tg) {
      S.blinks.push(S.tb);
      if (R() < 0.08) S.blinks.push(S.tb + 10);                            // doubled, +0.34 s
      S.tb += Math.round(30 * (3 + 4 * R()));                              // every 3-7 s
    } else {
      const t = S.tg, q = R();
      let ev;
      if (q < 0.35) ev = [t, 'att', 0, 0, 0];                               // DC ME: 35 % "ahead" (here: at the target)
      else if (q < 0.5) { const d = 6 + Math.round(9 * R()); ev = [t, 'away', R() < 0.5 ? -1 : 1, R() < 0.3 ? -1 : 0, t + d]; }
      else { const x = R() * 2 - 1, y = R() * 0.9 - 0.5; ev = [t, 'rnd', Math.abs(x) < 0.4 ? 0 : Math.sign(x), y < -0.3 ? -1 : 0, 0]; }
      S.gaze.push(ev);
      const big = ev[1] === 'away' || Math.abs(ev[2] - S.px) >= 2 || ev[3] !== 0;
      if (R() < (big ? 0.2 : 0.1)) S.blinks.push(t);                       // a blink with the saccade
      if (ev[1] !== 'away') S.px = ev[2];
      S.tg += Math.round(30 * (0.7 + 1.5 * R()));                          // every 0.7-2.2 s
    }
  }
  S.blinks.sort((x, y) => x - y);
  return S;
}
// lid rows at frame f: half 1 frame, shut 2, half 1 (the rig's eye is 3 texels tall: 3 rows = shut, 2 = half; 1 = a squint)
function faceBlinkAt(S, f) {
  let L = 0;
  for (const b of S.blinks) { if (b > f) break; const d = f - b; L = Math.max(L, d === 0 || d === 3 ? 2 : d === 1 || d === 2 ? 3 : 0); }
  return L;
}
// the look at frame f: [x, y] in texels (x -1..1 across the tile, y -1 = down: the upper lid drops a row); att = the
// attention target's side now (-1, 0, 1)
function faceGazeAt(S, f, att) {
  let cur = null, base = null;
  for (const q of S.gaze) { if (q[0] > f) break; if (q[1] === 'away') cur = f < q[4] ? q : null; else { base = q; cur = null; } }
  const q = cur || base;
  if (!q || q[1] === 'att') return [att, 0];
  return [q[2], q[3]];
}

// ------------------------------------------------------------------ who speaks, and the line's expression
// the caption rows of scene c that start while voice row x plays: [[f0, f1, side]] relative to the line's start
function faceSpk(c, x) {
  const f0 = x[0], f1 = x[0] + Math.ceil(x[4] / 2), out = [];
  for (const q of c.snd || []) if (q[1] === 'cap' && q[0] >= f0 - 2 && q[0] < f1) out.push([q[0] - f0, q[0] - f0 + q[5] + 1, q[3] > 0 ? 1 : -1]);
  return out;
}
// the rig talking at line frame j: the lines.json override, else the caption showing (or the last one shown)
function faceWho(key, spk, j) {
  const L = FACE.lines[key]; if (L && L.who) return L.who;
  let s = 0; for (const q of spk) { if (q[0] > j) break; s = q[2]; }
  if (!s && spk.length) s = spk[0][2];
  return s > 0 ? 'ark' : s < 0 ? 'other' : '';
}
// smoothstep 0..1 between frames a and b
const fEase = (f, a, b) => { const t = Math.max(0, Math.min(1, (f - a) / Math.max(1, b - a))); return t * t * (3 - 2 * t); };
// the face state of actor a at scene frame f: lines = [{key, f (start), n (frames), spk}], seed = the scene's;
// att(talk) = the side the eyes go to (faceAttFn). Expressions ease in over 10 frames and out over 15 (the brows move a
// column at a time: faceEmoApply grades by strength); stressed words lift the brows a row for a moment (st.emph).
function faceState(a, f, lines, seed, ovr, att) {
  const F = a.face, S = faceSched(seed ^ (a.id * 2654435761 >>> 0), Math.max(0, f));
  const st = {emo: 'calm', k: 1, lid: faceBlinkAt(S, f), gx: 0, gy: 0, shape: 'X', open: 0, emph: 0};
  let last = null, lastAt = 0, talk = 0;   // talk: 1 = this face speaks now, -1 = someone else does
  for (const l of lines) {
    if (l.f > f) break;
    const jl = f - l.f, L = FACE.lines[l.key];
    // a line this face speaks in (the override, or a caption on its side shown by now): its expression
    let mine = -1;
    if (L && L.who) mine = L.who === F.name ? 0 : -1;
    else l.spk.forEach((q, n) => { if (mine < 0 && (n === 0 || q[0] <= jl) && (q[2] > 0 ? 'ark' : 'other') === F.name) mine = n ? q[0] : 0; });   // his first caption: from the voice
    if (mine >= 0) { last = l; lastAt = l.f + mine; }
    if (jl >= l.n) continue;
    const who = faceWho(l.key, l.spk, jl);
    if (who !== F.name) { if (who) talk = -1; continue; }
    talk = 1;
    const T = faceTrack(l.key), j = jl + FACE.lead;
    if (T && j >= 0 && j < T.n) {
      st.shape = T.shape[j] || 'X'; st.open = T.open[j] / 100;
      if (F.rig.mouthK) st.big = st.open >= 0.6 ? 2 : st.open >= 0.3 ? 1 : 0;   // loud: the mouth opens further (andy)
      // emphasis: a loud onset (the envelope 40+ above its low over the 6 frames before, and 70+) lifts the brows for
      // 5 frames; at most once a second
      if (T.env && !T._emph) {
        T._emph = new Uint8Array(T.n); let lastE = -99;
        for (let k = 6; k < T.n; k++) { let m = 100; for (let q = k - 6; q < k; q++) m = Math.min(m, T.env[q]);
          if (T.env[k] >= 70 && T.env[k] - m >= 40 && k - lastE >= 30) { lastE = k; for (let q = k; q < Math.min(T.n, k + 5); q++) T._emph[q] = 1; } }
      }
      if (T._emph) st.emph = T._emph[j];
    }
  }
  const g = faceGazeAt(S, f, att ? att(talk) : 0);
  st.gx = g[0]; st.gy = g[1];
  // the expression: the scene's Face track (cutscene editor) at f, else the face's newest line's tag, held 3 s past
  // the line's end; eased
  const o = ovr && ovr.filter(q => (q.who || 'ark') === F.name && q.f <= f && f < q.f1).pop();   // the Face track rows for this face
  if (o) { st.emo = o.emo; st.k = (o.k === undefined ? 1 : o.k) * fEase(f, o.f, o.f + 10) * (1 - fEase(f, o.f1 - 15, o.f1)); }
  else if (last) {
    const t = FACE.lines[last.key], end = last.f + last.n + 90;
    if (t && t.emo && f < end) { st.emo = t.emo; st.k = (t.k === undefined ? 1 : t.k) * fEase(f, lastAt - 4, lastAt + 10) * (1 - fEase(f, end - 15, end)); }
    // seg [[frame offset, emo, k?]]: the expression changes inside one voice line (library 5_4: surprised, then angry; 2026-11-29)
    const sg = t && t.seg && f < end ? t.seg.filter(q => q[0] <= f - last.f).pop() : null;
    if (sg && sg[0] > 0) { st.emo = sg[1]; st.k = (sg[2] === undefined ? 1 : sg[2]) * fEase(f, last.f + sg[0], last.f + sg[0] + 10) * (1 - fEase(f, end - 15, end)); }
    else if (sg) { st.emo = sg[1]; if (sg[2] !== undefined) st.k *= sg[2]; }
  }
  st.k = Math.round(st.k * (F.rig.emoK || 1) * 10) / 10;   // rig emoK: a more expressive face (andy 1.4, user 2026-11-29)
  return st;
}
// which way (texture u: -1, 0, +1) the eyes turn to look at world point T: the eye corners' world positions give the
// head's across axis; within ~75 degrees of straight ahead the eyes stay centred
const FACE_V = typeof THREE !== 'undefined' ? [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] : null;
function faceSide(a, T) {
  const F = a.face, P = a.mesh.geometry.attributes.position.array, [L, R, D] = FACE_V;
  if (F.eu === undefined) {
    // the face corners with the lowest and highest u on the eyes' rows
    const C = a.meta.corners, r = F.rig, e0 = r.eyes[0], e1 = r.eyes[1];
    let lo = -1, hi = -1;
    for (let i = r.first; i < r.first + r.count; i++) { const c = C[i]; if (c[8] !== r.tile) continue;
      const fv = r.flip === 'v' ? r.box[1] + r.box[3] - c[10] : c[10];   // face space
      if (fv >= e0.v0 - 2 && fv <= e0.v1 + 2 && c[9] >= e0.u0 - 4 && c[9] <= e1.u1 + 4) { if (lo < 0 || c[9] < C[lo][9]) lo = i; if (hi < 0 || c[9] > C[hi][9]) hi = i; } }
    F.eu = [lo, hi];
  }
  const [lo, hi] = F.eu; if (lo < 0 || hi < 0) return 0;
  a.mesh.updateMatrixWorld();
  L.fromArray(P, lo * 3).applyMatrix4(a.mesh.matrixWorld); R.fromArray(P, hi * 3).applyMatrix4(a.mesh.matrixWorld);
  D.copy(L).add(R).multiplyScalar(0.5);
  const ax = R.sub(L).normalize(), c = ax.dot(T.clone().sub(D).normalize());
  return c > 0.25 ? 1 : c < -0.25 ? -1 : 0;
}
// the attention target for face actor a among acts: the nearest other drawn actor (the one he talks to or listens to);
// with nobody else in the scene, the camera
function faceAttFn(a, acts, cam) {
  let best = null, bd = Infinity;
  const me = new THREE.Vector3().setFromMatrixPosition(a.o.matrixWorld);
  for (const b of acts) { if (b === a || !b.o || !b.o.visible) continue; const p = new THREE.Vector3().setFromMatrixPosition(b.o.matrixWorld), d = p.distanceTo(me); if (d < bd) { bd = d; best = p; } }
  let side;
  return () => side !== undefined ? side : (side = best || cam ? faceSide(a, best || cam) : 0);
}
function faceApply(a, st) {
  const F = a.face;
  faceTexApply(a.meta, F.rig, st);
  const ang = st ? st.open * F.rig.jaw.deg * (F.rig.mouthK || 1) * Math.PI / 180 : 0;   // mouthK: the jaw drops further too
  if (Math.abs(ang - F.ang) > 1e-6) { F.ang = ang; return true; }
  return false;
}
// every face back to the game's texels (the option off, a scene's end)
function faceReset(list) {
  for (const a of list || (typeof evActors !== 'undefined' ? evActors : [])) if (a.face) { a.face.key = ''; if (faceApply(a, null)) actorPose(a); }
}

// ------------------------------------------------------------------ clocks
// a baked scene c (events.json cutscene or the editor's bake) at frame f; repose: pose the actor now (a jaw change)
function faceCutFrame(c, rm, f, actors, repose = true) {
  if (!FACE.rigs) return;
  const acts = (actors || evActors).filter(a => a && a.meta && faceBind(a));
  if (!acts.length) return;
  if (!faceOn()) { faceReset(acts); return; }
  if (c._faceLines === undefined) {
    c._faceLines = (c.snd || []).filter(x => x[1] === 'xa').map(x => ({key: x[2] + '_' + x[3], f: x[0], n: Math.ceil(x[4] / 2), spk: faceSpk(c, x)}));
    for (const l of c._faceLines) faceTrack(l.key);
  }
  const seed = ((rm ? rm.stage * 977 + rm.room * 131 : 0) + (c.entry || 0) * 7919) >>> 0;
  const all = (actors || evActors).filter(a => a && a.o);
  for (const a of acts) if (faceApply(a, faceState(a, f, c._faceLines, seed, c.faceTrack || null, faceAttFn(a, all, camera.position))) && repose) actorPose(a);
}
// game mode: the worker's voice starts [pass, track, channel] give each line's frame, as the edited subtitles' clock
// (gvmmsg.js); the speaker from whichever of the room's scenes plays that line
function faceGvmFrame(m) {
  if (!m || !m.scn || !FACE.rigs) return;
  const G = FACE.gm, rk = m.stage + '/' + m.room;
  // a new worker in the same room (a save, the level select) counts passes from 0 again: start over (2026-11-29)
  if (G.room !== rk || m.scn[0] < (G.lp || 0)) { G.room = rk; G.xa = []; G.p0 = m.scn[0]; G.rm = null; G.st = m.stage; G.ro = m.room; }
  const [pass, xa] = m.scn;
  G.lp = pass;
  G.pass = pass - G.p0;   // frames since the room came in (the blink schedule starts there)
  for (const [P, t, c] of xa) {
    const key = t + '_' + c; faceTrack(key);
    G.xa.push({key, t, c, f: P - G.p0, n: 300, spk: [], row: false});
    if (G.xa.length > 16) G.xa.shift();
  }
  // the room's events (evData) can arrive after the room's first frames: the speaker and length are looked up until found
  if (!G.rm && typeof evData !== 'undefined' && evData) G.rm = evData.rooms.find(r => r.stage === G.st && r.room === G.ro) || null;
  if (G.rm) for (const l of G.xa) if (!l.row) {
    for (const s of G.rm.cutscenes || []) { const row = (s.snd || []).find(x => x[1] === 'xa' && x[2] === l.t && x[3] === l.c); if (row) { l.row = true; l.n = Math.ceil(row[4] / 2); l.spk = faceSpk(s, row); break; } }
  }
}
// game mode draw: the bound actors at the current pass (gamevm.js poses them right after)
function faceGvmPose(list) {
  if (!FACE.rigs) return;
  const G = FACE.gm, acts = list.filter(a => a && a.meta && faceBind(a));
  if (!acts.length) return;
  if (!faceOn()) { faceReset(acts); return; }
  const seed = (G.room.length * 7919 + G.room.charCodeAt(0)) >>> 0;
  for (const a of acts) faceApply(a, faceState(a, G.pass, G.xa, seed, null, faceAttFn(a, list, camera.position)));
}
// the face of actor a on screen, for a close-up crop of the picture the camera already shows (cutrender.js o.rect): the
// rig's corners projected with the current camera, in page px, or null when it is off screen or behind the camera
function faceRect(a) {
  if (!a || !a.face || !a.mesh || !a.o || !a.o.visible) return null;
  const P = a.mesh.geometry.attributes.position.array, r = a.face.rig, v = FACE_V[0], cv = renderer.domElement.getBoundingClientRect();
  a.mesh.updateMatrixWorld(true);
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let i = r.first; i < r.first + r.count; i++) {
    v.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).applyMatrix4(a.mesh.matrixWorld).project(camera);
    if (v.z > 1 || v.z < -1) return null;
    const x = cv.left + (v.x + 1) / 2 * cv.width, y = cv.top + (1 - v.y) / 2 * cv.height;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return {x: x0, y: y0, w: x1 - x0, h: y1 - y0};
}
if (typeof window !== 'undefined') Object.assign(window, {FACE, faceCutFrame, faceRect, faceGvmFrame, faceGvmPose, faceReset, faceBind, faceJaw, faceTexApply});
