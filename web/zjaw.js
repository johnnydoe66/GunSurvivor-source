// zjaw.js - NOT THE GAME, draw only: the zombies' jaws drop a little with their own moans and open on their bites
// (user 2026-11-01: "zombie small jaw drop synced to moans and bites"). Option zJaw ("zombie jaw", F10 Enemies), on by
// default; off = the game's still heads. No texture change: the chin's corners turn about a hinge in the head piece
// (events.js actorPose, as the cutscene faces' jaw: faces.js faceJaw), so first person, OTS and VR all draw it.
//
// Drives (gvmworker.js zjSnap, per zombie in each frame message: a.zj = [voice, bite, clip, key]):
//   voice: the mean |sample| of the SPU voices that zombie's own voice call keyed (after the ADSR envelope, before the
//          volume, so a far zombie's moan opens its jaw as wide as a near one's), / 32768; ZJAW.lv0..lv1 map it to 0..1.
//   bite:  1 while a bite clip (0x1B lunge at the face, 0x1E, 0x24) plays, until that zombie's contact: its own hit call
//          (8008566C / 80084E80) inside the clip, or (zjDrive) the head's reach from the hips turning back; then 0.
// Measured 12/2 (3 zombies, 1523 game frames): open vs voice level r 0.985..0.994 at lag 0; 0 open frames in 1153..1328
// quiet frames per zombie (no own voice and no bite in the last 10 frames).
// Heads: the zombie record's models OBJ_00..0A (behaviour < 0x0B) share the RE2-origin head on coordinate 2 in five
// cuts (geometry checksums). Head-local x forward, y down (as the EV faces); the chin's corners per cut below, found from
// the head's unique vertices (shots/20261101/zjaw/head_OBJ_*.png): the front chin pair and the under-jaw pair turn fully,
// the cheek corners half. The hinge sits by the ear (x 0, y -100).
'use strict';
const ZJAW = {
  deg: 8,                                  // the cap (user: "small, a few degrees"; then "a bit bigger": 5 -> 8. Checked
                                           // on all five cuts at 8 (and up to 15): no seams, no flipped or poking faces)
  lv0: 0.01, lv1: 0.25,                   // voice level (mean |s| / 32768) for closed / fully open (measured: FACES_LIPSYNC.md 7)
  tOpen: 0.05, tClose: 0.09, tSnap: 0.03,  // smoothing time constants, s (snap: a bite's contact shuts it)
  hinge: [0, -100],
  reach: 60, back: 8,                      // bite contact: the head reached >= 60 units forward and came back 8 (12/2: 0x1B reaches ~250)
  // [x, y, |z|, weight] per chin corner (z both sides), +-3 units
  cuts: {
    a: {models: ['OBJ_00', 'OBJ_01', 'OBJ_02', 'OBJ_0A'], v: [[117, -48, 16, 1], [55, -46, 29, 1], [68, -65, 51, 0.5]]},
    b: {models: ['OBJ_04', 'OBJ_05', 'OBJ_06'], v: [[121, -52, 23, 1], [57, -57, 24, 1], [68, -61, 51, 0.5]]},
    c: {models: ['OBJ_08'], v: [[121, -60, 17, 1], [61, -58, 30, 1], [57, -67, 51, 0.5]]},
    d: {models: ['OBJ_09'], v: [[121, -57, 33, 1], [104, -15, 28, 1], [68, -65, 55, 0.5], [33, -42, 56, 0.5]]},
  },
  stat: null,                              // debugging: {k: [[t, lev, bite, open, deg]...]} while set to {}
};
// Bosses (user 2026-11-09: "add animated jaw and face animations to hypnos and tyrants too"; "kinda lame that the second
// form always has his mouth open statically, needs more movement like breathing"). Hypnos phase 2 (EV_191, behaviour
// 0x20) has its own jaw bone, coordinate 22 (child of the head, 3; 60 corners, y 38..83 below the joint, z -57..14, so
// forward is -z); the game's clips turn it 0..3 deg except the roars (clips 3, 9, 17: up to 18 deg), and the jaw is
// modelled open, so it hangs still. Here the whole bone breathes on top of the game's pose: a slow open / close about
// its own joint (no texture change, the bone's own geometry only).
//   coord: the jaw bone; fwd: [axis, sign] of head-local forward (down is +y); breath: [closed deg, open deg, period s]
// The Tyrant (OBJ_16/17, head coordinate 3) and Hypnos phase 1 (EV_190, head 4) have no jaw bone and a painted mouth: as
// the zombies, the chin's corners turn about a hinge by the ear (v: [x, y, |z|, weight], head-local x forward, y down),
// found from the head's unique vertices (scratchpad headview.py side / front views): chin front and under-jaw pairs
// fully, the cheeks half. Their breath only parts the lips a little.
ZJAW.boss = {
  EV_191: {coord: 22, fwd: [2, -1], hinge: [0, 0], breath: [-3, 5, 3.4]},
  OBJ_16: {coord: 3, fwd: [0, 1], hinge: [10, -40], breath: [0, 3, 4.2],
           v: [[133, 20, 16, 1], [116, 26, 22, 1], [73, 23, 44, 1], [121, 0, 44, 0.5], [84, 7, 65, 0.5]]},
  EV_190: {coord: 4, fwd: [0, 1], hinge: [20, -10], breath: [0, 4, 3.8],
           v: [[121, 70, 16, 1], [108, 76, 16, 1], [91, 69, 35, 1], [124, 28, 17, 0.5], [102, 29, 45, 0.5], [63, 31, 61, 0.5]]},
};
ZJAW.boss.OBJ_17 = ZJAW.boss.OBJ_16;
const zjOn = () => typeof gvmOpt !== 'function' || gvmOpt('zJaw', true);
// a boss jaw: every corner of its jaw bone turns fully
function zjBossBind(a, B) {
  const d = a.meta; if (d._zjb !== undefined) return d._zjb;
  const jw = new Float32Array(d.corners.length); let n = 0;
  d.corners.forEach((c, i) => {
    if (c[3] !== B.coord) return;
    if (!B.v) { jw[i] = 1; n++; return; }
    for (const [x, y, z, w] of B.v) if (Math.abs(c[0] - x) <= 2 && Math.abs(c[1] - y) <= 2 && Math.abs(Math.abs(c[2]) - z) <= 2) { jw[i] = w; n++; break; }
  });
  return (d._zjb = n ? jw : null);
}
function zjBossDrive(a, s, B) {
  const jw = zjBossBind(a, B); if (!jw) return;
  const J = a.zjaw || (a.zjaw = {jw, open: 0, ang: 0, t: performance.now(), ph: Math.random() * 6.283});
  J.jw = jw; J.boss = B;
  const now = performance.now(), dt = Math.min(0.1, Math.max(0, (now - J.t) / 1000)); J.t = now;
  // a breath: slow in, a short hold open, out; the period wanders +-12% breath to breath so it never looks like a metronome
  const [d0, d1, T] = B.breath;
  J.ph += dt * 6.283 / (T * (J.k || 1));
  if (J.ph > 6.283) { J.ph -= 6.283; J.k = 0.88 + Math.random() * 0.24; }
  const w = 0.5 - 0.5 * Math.cos(J.ph), e = w * w * (3 - 2 * w);
  J.ang = (d0 + (d1 - d0) * e) * Math.PI / 180 || 1e-6;
}

function zjCut(id) { for (const k in ZJAW.cuts) if (ZJAW.cuts[k].models.includes(id)) return ZJAW.cuts[k]; return null; }
// per model: the chin weight of every corner (head coordinate 2), or null when the model has no zombie head
function zjBind(a) {
  const d = a.meta; if (!d || !d.corners) return null;
  if (d._zj !== undefined) return d._zj;
  const cut = zjCut(d.id); let jw = null, n = 0;
  if (cut) {
    jw = new Float32Array(d.corners.length);
    d.corners.forEach((c, i) => {
      if (c[3] !== 2) return;
      for (const [x, y, z, w] of cut.v) if (Math.abs(c[0] - x) <= 3 && Math.abs(c[1] - y) <= 3 && Math.abs(Math.abs(c[2]) - z) <= 3) { jw[i] = w; n++; break; }
    });
    if (!n) jw = null;
  }
  d._zj = jw; d._zjN = n;
  return jw;
}
// the chin corner turned about the hinge (head-local x forward, y down; + opens), or null
function zjawCorner(a, i, c) {
  const J = a.zjaw; if (!J || !J.ang) return null;
  const w = J.jw[i]; if (!w) return null;
  const B = J.boss, f = B ? B.fwd[0] : 0, sg = B ? B.fwd[1] : 1, [hx, hy] = B ? B.hinge : ZJAW.hinge;
  const t = J.ang * w, cs = Math.cos(t), sn = Math.sin(t), dx = sg * c[f] - hx, dy = c[1] - hy;
  const q = c.slice(); q[f] = sg * (hx + dx * cs - dy * sn); q[1] = hy + dx * sn + dy * cs;
  return q;
}
// game mode, every render frame before the actor is posed (gamevm.js): s = the actor's state in the newest frame
function zjDrive(a, s) {
  if (!a || !a.meta) return;
  const BS = ZJAW.boss[a.meta.id];
  if (BS) { if (zjOn()) zjBossDrive(a, s, BS); else if (a.zjaw) a.zjaw.ang = 0; return; }
  const zj = s && s.zj;
  if (!zj || !zjOn()) { if (a.zjaw && a.zjaw.ang) { a.zjaw.ang = 0; a.zjaw.open = 0; } return; }
  const jw = zjBind(a); if (!jw) return;
  const J = a.zjaw || (a.zjaw = {jw, open: 0, ang: 0, t: performance.now(), bite: 0});
  J.jw = jw;
  const now = performance.now(), dt = Math.min(0.1, Math.max(0, (now - J.t) / 1000)); J.t = now;
  const vo = Math.max(0, Math.min(1, (zj[0] - ZJAW.lv0) / (ZJAW.lv1 - ZJAW.lv0)));
  // a bite clip's own contact: the head's furthest reach from the hips (horizontal, model space: the game's pose of
  // coordinate 2, a.revPose) - past it by ZJAW.back after a reach of ZJAW.reach, the teeth are in; a new pass (clip
  // changed or its key went back) opens again. The worker's 0 (a contact call by this zombie) closes it as well.
  let bite = zj[1];
  if (bite) {
    const P = a.revPose, ext = P && P.length >= 36 ? Math.hypot(P[33], P[35]) : 0;
    if (!J.bp || J.bp.clip !== zj[2] || zj[3] < J.bp.key) J.bp = {clip: zj[2], key: zj[3], e0: ext, max: ext, done: false};
    const B = J.bp; B.key = zj[3];
    if (ext > B.max) B.max = ext;
    if (!B.done && B.max - B.e0 >= ZJAW.reach && ext <= B.max - ZJAW.back) B.done = true;
    if (B.done) bite = 0;
  } else J.bp = null;
  const target = Math.max(vo, bite ? 1 : 0);
  const snap = J.bite && !bite;                       // the bite just made contact (or its clip ended)
  J.bite = bite;
  const tau = target > J.open ? ZJAW.tOpen : snap || (J.snap && J.open > 0.05) ? ZJAW.tSnap : ZJAW.tClose;
  J.snap = snap || (J.snap && J.open > 0.05);
  J.open += (target - J.open) * (1 - Math.exp(-dt / tau));
  if (J.open < 1e-3) J.open = 0;
  J.ang = J.open * ZJAW.deg * Math.PI / 180;
  if (ZJAW.stat) { const k = s.k, P = a.revPose; (ZJAW.stat[k] || (ZJAW.stat[k] = [])).push([Math.round(now), zj[0], bite, +J.open.toFixed(3), zj[2], zj[3], P && P.length >= 36 ? Math.round(Math.hypot(P[33], P[35])) : -1, GVM.B ? GVM.B.frames : 0]); }
}
function zjReset(list) { for (const a of list || []) if (a && a.zjaw) { a.zjaw.ang = 0; a.zjaw.open = 0; } }
if (typeof window !== 'undefined') Object.assign(window, {ZJAW, zjDrive, zjawCorner, zjBind, zjReset});
