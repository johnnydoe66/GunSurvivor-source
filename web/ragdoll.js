// NOT THE GAME, draw only - zombie bodies do not sink into each other (option zRagdoll; user 2026-11-25: "zombie ragdoll
// as they fall on ground so that they don't clip through each other's bodies"). The game has no body-body contact: a
// zombie that dies on top of another plays its fall through the other's body and lies inside it.
// Not a physics ragdoll: the game's own fall and lying pose are kept, and only where a body would go into another one it
// is bent away from it, the way a limp body drapes:
//   - every coordinate (body part) is a capsule fitted to its own corners (principal axis, RD.rq-quantile radius);
//   - bodies go down in order (death sub-state 7; with RD.lowDown also a pose whose top is under RD.lowTop); a body is solved against the
//     bodies that went down before it, as they are drawn (already solved), so the later one lies on top;
//   - top-down over the skeleton (meta.parents): a part that is inside another body is lifted out (binary search on the
//     height); the hip part (its parent has no geometry) lifts the whole body, any other part turns about its own joint
//     (its whole sub-tree with it) on a level axis, far end up;
//   - then each part that ended up higher than the game drew it turns back down about its joint ("settles") as far as
//     it can without going into a body or under the game's own height for it: an arm lifted with the chest hangs over
//     the other body down to the floor.
// The corrected pose is a.rdM (model-space matrices per coordinate) and actorPose draws it. Game and viewer hit tests,
// AI and positions are the game's. Off = exactly the game's pose.
const RD = {on: true, caps: new WeakMap(), kids: new WeakMap(), tol: 20, maxLift: 900, lowTop: 800, lowDown: false, maxTurn: 1.35, support: 0.55, rq: 0.6, limbLift: 250, tau: 90, snap: false,
            st: {bodies: 0, solved: 0, lifted: 0, settled: 0, ms: 0}, down: new Map(), clock: 0};

// per coordinate: [ax, ay, az, bx, by, bz, r] in the coordinate's own frame, or null (no geometry / too few corners)
function rdCaps(meta) {
  let c = RD.caps.get(meta);
  if (c) return c;
  const n = meta.coords, by = Array.from({length: n}, () => []);
  for (const q of meta.corners || []) if (q[3] >= 0 && q[3] < n) by[q[3]].push(q);
  c = by.map(P => {
    if (P.length < 6) return null;
    let mx = 0, my = 0, mz = 0;
    for (const p of P) { mx += p[0]; my += p[1]; mz += p[2]; }
    mx /= P.length; my /= P.length; mz /= P.length;
    let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
    for (const p of P) { const x = p[0] - mx, y = p[1] - my, z = p[2] - mz; xx += x * x; xy += x * y; xz += x * z; yy += y * y; yz += y * z; zz += z * z; }
    let v = [1, 1, 1];
    for (let i = 0; i < 40; i++) {
      const w = [xx * v[0] + xy * v[1] + xz * v[2], xy * v[0] + yy * v[1] + yz * v[2], xz * v[0] + yz * v[1] + zz * v[2]];
      const l = Math.hypot(w[0], w[1], w[2]) || 1; v = [w[0] / l, w[1] / l, w[2] / l];
    }
    let lo = Infinity, hi = -Infinity; const perp = [];
    for (const p of P) {
      const x = p[0] - mx, y = p[1] - my, z = p[2] - mz, t = x * v[0] + y * v[1] + z * v[2];
      lo = Math.min(lo, t); hi = Math.max(hi, t);
      perp.push(Math.hypot(x - t * v[0], y - t * v[1], z - t * v[2]));
    }
    perp.sort((a, b) => a - b);
    const r = Math.max(20, perp[Math.floor(perp.length * RD.rq)]);
    let t0 = lo + r, t1 = hi - r;
    if (t0 > t1) t0 = t1 = (lo + hi) / 2;
    return [mx + v[0] * t0, my + v[1] * t0, mz + v[2] * t0, mx + v[0] * t1, my + v[1] * t1, mz + v[2] * t1, r];
  });
  RD.caps.set(meta, c);
  return c;
}
// children per coordinate and a top-down order
function rdTree(meta) {
  let t = RD.kids.get(meta);
  if (t) return t;
  const n = meta.coords, P = meta.parents || [], kids = Array.from({length: n}, () => []), order = [], roots = [];
  for (let k = 0; k < n; k++) { const p = P[k]; if (p >= 0 && p < n && p !== k) kids[p].push(k); else roots.push(k); }
  const q = roots.slice();
  while (q.length) { const k = q.shift(); order.push(k); q.push(...kids[k]); }
  const sub = k => { const s = [k]; for (let i = 0; i < s.length; i++) s.push(...kids[s[i]]); return s; };
  t = {kids, order, subs: Array.from({length: n}, (_, k) => sub(k)), parents: P};
  RD.kids.set(meta, t);
  return t;
}
// the top of k's chain (the coordinate whose parent has no parent): moving it moves the whole body
function rdRootOf(T, k) { let j = k; while (T.parents[j] >= 0 && T.parents[T.parents[j]] >= 0) j = T.parents[j]; return j; }
// 3x4 row-major affine helpers: [r00 r01 r02 r10 r11 r12 r20 r21 r22 tx ty tz] (the pose layout)
function rdMul(A, B) {   // A * B
  return [A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
          A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
          A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8],
          A[0] * B[9] + A[1] * B[10] + A[2] * B[11] + A[9], A[3] * B[9] + A[4] * B[10] + A[5] * B[11] + A[10], A[6] * B[9] + A[7] * B[10] + A[8] * B[11] + A[11]];
}
function rdInv(A) {   // general 3x3 inverse + translation
  const [a, b, c, d, e, f, g, h, i] = A, det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g), s = 1 / (det || 1);
  const R = [(e * i - f * h) * s, (c * h - b * i) * s, (b * f - c * e) * s, (f * g - d * i) * s, (a * i - c * g) * s, (c * d - a * f) * s,
             (d * h - e * g) * s, (b * g - a * h) * s, (a * e - b * d) * s];
  return [...R, -(R[0] * A[9] + R[1] * A[10] + R[2] * A[11]), -(R[3] * A[9] + R[4] * A[10] + R[5] * A[11]), -(R[6] * A[9] + R[7] * A[10] + R[8] * A[11])];
}
const rdPt = (M, x, y, z) => [M[0] * x + M[1] * y + M[2] * z + M[9], M[3] * x + M[4] * y + M[5] * z + M[10], M[6] * x + M[7] * y + M[8] * z + M[11]];
// rotation by angle th about the unit axis u through the point p, as an affine
function rdRot(u, th, p) {
  const c = Math.cos(th), s = Math.sin(th), C = 1 - c, [x, y, z] = u;
  const R = [c + x * x * C, x * y * C - z * s, x * z * C + y * s, y * x * C + z * s, c + y * y * C, y * z * C - x * s, z * x * C - y * s, z * y * C + x * s, c + z * z * C];
  return [...R, p[0] - (R[0] * p[0] + R[1] * p[1] + R[2] * p[2]), p[1] - (R[3] * p[0] + R[4] * p[1] + R[5] * p[2]), p[2] - (R[6] * p[0] + R[7] * p[1] + R[8] * p[2])];
}
// squared distance between segments p1-q1 and p2-q2 (Ericson 5.1.9)
function rdSegD2(p1, q1, p2, q2) {
  const d1 = [q1[0] - p1[0], q1[1] - p1[1], q1[2] - p1[2]], d2 = [q2[0] - p2[0], q2[1] - p2[1], q2[2] - p2[2]], r = [p1[0] - p2[0], p1[1] - p2[1], p1[2] - p2[2]];
  const a = d1[0] * d1[0] + d1[1] * d1[1] + d1[2] * d1[2], e = d2[0] * d2[0] + d2[1] * d2[1] + d2[2] * d2[2], f = d2[0] * r[0] + d2[1] * r[1] + d2[2] * r[2];
  let s, t;
  if (a < 1e-6 && e < 1e-6) { s = t = 0; }
  else if (a < 1e-6) { s = 0; t = Math.min(1, Math.max(0, f / e)); }
  else {
    const c = d1[0] * r[0] + d1[1] * r[1] + d1[2] * r[2];
    if (e < 1e-6) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
    else {
      const b = d1[0] * d2[0] + d1[1] * d2[1] + d1[2] * d2[2], den = a * e - b * b;
      s = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  const x = r[0] + d1[0] * s - d2[0] * t, y = r[1] + d1[1] * s - d2[1] * t, z = r[2] + d1[2] * s - d2[2] * t;
  return x * x + y * y + z * z;
}
// how deep the capsule (p, q, r) is in any obstacle capsule (> 0 = inside), lifted by dy (y down: up is -dy)
function rdDepth(p, q, r, obs, dy = 0) {
  let worst = -Infinity;
  const P = [p[0], p[1] - dy, p[2]], Q = [q[0], q[1] - dy, q[2]];
  for (const o of obs) {
    const rr = r + o[2];
    if (Math.max(P[1], Q[1]) + r < o[3] - o[2] || Math.min(P[1], Q[1]) - r > o[4] + o[2]) continue;   // level bands apart
    const d = rr - Math.sqrt(rdSegD2(P, Q, o[0], o[1])) - RD.tol;
    if (d > worst) worst = d;
  }
  return worst;
}
// the base (game) pose of coordinate k in model space, as actorPose would draw it without the ragdoll
function rdBaseAll(a) {
  const n = a.clip ? a.clip.n : a.meta.coords;
  const PF = a.pfade ? pfadeAll(a) : a.poseAdd && a.poseAdd.size ? poseAddAll(a) : null;
  const out = [];
  for (let k = 0; k < n; k++) out.push(Array.from(PF ? PF.subarray(k * 12, k * 12 + 12) : actorCoordMat(a, k)));
  return out;
}
function rdObj(a) {   // a.o.matrix as a 3x4 row-major affine (the space actorCoordWorld works in: the root's, game y down)
  a.o.updateMatrix();
  const e = a.o.matrix.elements;
  return [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10], e[12], e[13], e[14]];
}
// the body's capsules in root space: [p, q, r, yTop, yBottom] per coordinate with geometry
function rdBody(caps, W) {
  const out = [];
  for (let k = 0; k < W.length; k++) {
    const c = caps[k]; if (!c || !W[k]) continue;
    const p = rdPt(W[k], c[0], c[1], c[2]), q = rdPt(W[k], c[3], c[4], c[5]);
    out.push([p, q, c[6], Math.min(p[1], q[1]), Math.max(p[1], q[1]), k]);
  }
  return out;
}
function rdIsZombie(a) {
  if (!a || !a.o || !a.o.visible || !a.meta || !a.meta.corners || !a.mesh) return false;
  if (a.gvm) return true;                                   // game mode: GVM.map's actors that htZombie would also take
  return !!(a.e && a.e.behaviour < 0x0B);
}
function rdIsDown(a, body, oy) {
  if (a.gvm ? a.gvm.sub === 7 : a.ai && a.ai.sub === 7) return true;
  // a low live pose (crawling, getting up, knocked down) is not a body to drape: in game mode zombie 114 knocked down
  // (sub 4, top 599 over its origin) was lifted onto the dead ones and stood up stiff on them. Off by default.
  if (!RD.lowDown) return false;
  let top = Infinity;
  for (const b of body) top = Math.min(top, b[3] - b[2]);
  return oy - top < RD.lowTop;                              // nothing higher than lowTop over its own origin: lying
}
// one actor against the obstacles: corrected model matrices, or null when nothing had to move
function rdSolve(a, B, O, obs) {
  const meta = a.meta, caps = rdCaps(meta), T = rdTree(meta), n = B.length;
  const W0 = B.map(m => rdMul(O, m)), W = W0.map(m => m.slice());
  let moved = false, bodyLift = 0;
  const apply = (k, G) => { for (const j of T.subs[k]) if (j < n) W[j] = rdMul(G, W[j]); moved = true; };
  const seg = k => { const c = caps[k]; return [rdPt(W[k], c[0], c[1], c[2]), rdPt(W[k], c[3], c[4], c[5]), c[6]]; };
  const hip = k => { const p = T.parents[k]; return !(p >= 0 && p < n && caps[p]); };
  for (const k of T.order) {
    if (k >= n || !caps[k]) continue;
    let [p, q, r] = seg(k);
    // 1. out of the other bodies
    if (rdDepth(p, q, r, obs) > 0) {
      let lo = 0, hi = RD.maxLift;
      if (rdDepth(p, q, r, obs, hi) > 0) lo = hi;
      else for (let i = 0; i < 11; i++) { const m = (lo + hi) / 2; if (rdDepth(p, q, r, obs, m) > 0) lo = m; else hi = m; }
      const L = lo === RD.maxLift ? lo : hi;
      // the hip, a trunk part (it branches: the pelvis), and a part that hangs down from its joint (a leg or arm the body is on: kneeling, standing, landing
      // on it) lift the whole body; a part lying out to the side turns about its joint
      const piv0 = [W[k][9], W[k][10], W[k][11]], len = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) + 2 * r;
      const down = Math.max(p[1], q[1]) - piv0[1] > RD.support * len;
      // a hanging limb lifts the body only so far (RD.limbLift in all): a knee landing on a body raises it a little,
      // a leg that would need more bends at its joint instead of floating the whole body
      const whole = hip(k) || T.kids[k].length > 1 || (down && bodyLift + L <= RD.limbLift);
      if (whole) { apply(rdRootOf(T, k), [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -L, 0]); if (!hip(k)) bodyLift += L; }
      else {
        // turn about the joint: the far end (the deeper of the two) rises by L
        const piv = [W[k][9], W[k][10], W[k][11]];
        const far = Math.hypot(q[0] - piv[0], q[2] - piv[2]) >= Math.hypot(p[0] - piv[0], p[2] - piv[2]) ? q : p;
        const dx = far[0] - piv[0], dz = far[2] - piv[2], s = Math.hypot(dx, dz);
        if (s > 60) {
          const u = [dz / s, 0, -dx / s];                   // (d x up) with up = (0, -1, 0): far end turns up
          let lo2 = 0, hi2 = RD.maxTurn;
          const depthAt = th => { const G = rdRot(u, th, piv); return rdDepth(rdPt(G, ...p), rdPt(G, ...q), r, obs); };
          if (depthAt(hi2) > 0) lo2 = hi2;
          else for (let i = 0; i < 10; i++) { const m = (lo2 + hi2) / 2; if (depthAt(m) > 0) lo2 = m; else hi2 = m; }
          apply(k, rdRot(u, lo2 === RD.maxTurn ? lo2 : hi2, piv));
        } else {
          // an upright part (a shin hanging down): swing it about its joint the way that clears soonest (8 level axes)
          let best = null;
          for (let i = 0; i < 8; i++) {
            const u = [Math.cos(i * Math.PI / 4), 0, Math.sin(i * Math.PI / 4)];
            const depthAt = th => { const G = rdRot(u, th, piv); return rdDepth(rdPt(G, ...p), rdPt(G, ...q), r, obs); };
            if (depthAt(RD.maxTurn) > 0) continue;
            let lo2 = 0, hi2 = RD.maxTurn;
            for (let j = 0; j < 10; j++) { const m = (lo2 + hi2) / 2; if (depthAt(m) > 0) lo2 = m; else hi2 = m; }
            if (!best || hi2 < best[1]) best = [u, hi2];
          }
          if (best) apply(k, rdRot(best[0], best[1], piv));
        }
      }
      RD.st.lifted++;
      if (RD.trace) RD.trace.push(['lift', k, hip(k) ? 'hip' : T.kids[k].length > 1 ? 'trunk' : whole ? 'down' : 'turn', Math.round(L)]);
      [p, q, r] = seg(k);
    }
    // 2. settle: a part now higher than the game drew it turns back down about its joint, not into a body and not under
    // its own height in the game's pose
    if (hip(k)) continue;
    const c = caps[k], p0 = rdPt(W0[k], c[0], c[1], c[2]), q0 = rdPt(W0[k], c[3], c[4], c[5]);
    const bot0 = Math.max(p0[1], q0[1]), bot = Math.max(p[1], q[1]);
    if (bot0 - bot < 15) continue;                          // not raised
    const piv = [W[k][9], W[k][10], W[k][11]];
    const far = Math.hypot(q[0] - piv[0], q[2] - piv[2]) >= Math.hypot(p[0] - piv[0], p[2] - piv[2]) ? q : p;
    const dx = far[0] - piv[0], dz = far[2] - piv[2], s = Math.hypot(dx, dz);
    if (s < 60) continue;
    const u = [-dz / s, 0, dx / s];                         // far end turns down
    const ok = th => { const G = rdRot(u, th, piv), P2 = rdPt(G, ...p), Q2 = rdPt(G, ...q);
      return Math.max(P2[1], Q2[1]) <= bot0 + 1 && rdDepth(P2, Q2, r, obs) <= 0; };
    // never past hanging straight down (turning further swings the far end out and up again: a kick)
    const fl = Math.hypot(dx, far[1] - piv[1], dz), tmax = Math.min(RD.maxTurn, Math.acos(Math.max(-1, Math.min(1, (far[1] - piv[1]) / (fl || 1)))));
    let lo = 0, hi = tmax;
    if (ok(hi)) lo = hi;
    else for (let i = 0; i < 10; i++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
    if (lo > 0.01) { apply(k, rdRot(u, lo, piv)); RD.st.settled++; if (RD.trace) RD.trace.push(['settle', k, +lo.toFixed(2)]); }
  }
  if (!moved) return null;
  const Oi = rdInv(O);
  return {M: W.map(m => rdMul(Oi, m)), W};
}
// the correction per coordinate (C = base^-1 * corrected, the part's own frame) eases toward the solve's target with time
// constant RD.tau, so a solve that changes from one frame to the next (a limb that clears an arm on one frame and not
// the next, a lift that switches parts) does not pop; null target = back to the game's pose. RD.snap = jump (tests).
function rdOrtho(C) {   // Gram-Schmidt on the 3x3 columns, translation kept
  const c0 = [C[0], C[3], C[6]], c1 = [C[1], C[4], C[7]];
  let l = Math.hypot(...c0) || 1; c0[0] /= l; c0[1] /= l; c0[2] /= l;
  const d = c0[0] * c1[0] + c0[1] * c1[1] + c0[2] * c1[2]; c1[0] -= d * c0[0]; c1[1] -= d * c0[1]; c1[2] -= d * c0[2];
  l = Math.hypot(...c1) || 1; c1[0] /= l; c1[1] /= l; c1[2] /= l;
  const c2 = [c0[1] * c1[2] - c0[2] * c1[1], c0[2] * c1[0] - c0[0] * c1[2], c0[0] * c1[1] - c0[1] * c1[0]];
  return [c0[0], c1[0], c2[0], c0[1], c1[1], c2[1], c0[2], c1[2], c2[2], C[9], C[10], C[11]];
}
function rdSmooth(a, B, M, now) {
  const n = B.length, I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  const tgt = M ? M.map((m, k) => rdMul(rdInv(B[k]), m)) : B.map(() => I);   // in the part's own frame: turns about its joint
  const dt = a.rdT ? Math.min(100, now - a.rdT) : 100; a.rdT = now;
  const f = RD.snap ? (M ? 1 : 0) : 1 - Math.exp(-dt / RD.tau);
  const prev = a.rdC && a.rdC.length === n ? a.rdC : B.map(() => I);
  const C = tgt.map((t, k) => rdOrtho(t.map((v, i) => prev[k][i] + (v - prev[k][i]) * f)));
  let off = 0;
  for (const c of C) for (let i = 0; i < 12; i++) off = Math.max(off, Math.abs(c[i] - I[i]) * (i >= 9 ? 0.05 : 1));
  if (!M && (off < 0.002 || RD.snap)) { a.rdC = null; if (a.rdM) { a.rdM = null; actorPose(a); } return; }
  a.rdC = C;
  a.rdM = Float32Array.from(C.flatMap((c, k) => rdMul(B[k], c)));
  actorPose(a);
}
// every render, after the actors are posed (game mode: gamevm.js gvmBlend; viewer mode: the frame loop)
function rdApply(list, now) {   // now: the clock for the easing (default performance.now(); tests pass frame times)
  const t0 = performance.now(), tn = now ?? t0;
  RD.clock++;
  const on = RD.on, bodies = [];
  for (const a of list) {
    if (!rdIsZombie(a)) { if (a && a.rdM) { a.rdM = null; actorPose(a); } continue; }
    if (!on) { a.rdC = null; if (a.rdM) { a.rdM = null; actorPose(a); } continue; }
    const B = rdBaseAll(a), O = rdObj(a), caps = rdCaps(a.meta), W = B.map(m => rdMul(O, m));
    const body = rdBody(caps, W), down = rdIsDown(a, body, O[10]);
    let d = RD.down.get(a);
    if (down && d === undefined) RD.down.set(a, d = RD.clock);
    else if (!down && d !== undefined) { RD.down.delete(a); d = undefined; }
    bodies.push({a, B, O, body, down: d});
  }
  RD.st.bodies = bodies.length;
  const ordered = bodies.filter(b => b.down !== undefined).sort((x, y) => x.down - y.down || x.a.id - y.a.id);
  const done = [];
  let solved = 0;
  for (const b of ordered) {
    const obs = [];
    for (const o of done) for (const c of o.body) obs.push([c[0], c[1], c[2], c[3], c[4]]);
    // quick reject: no other body near
    const r = obs.length ? rdSolve(b.a, b.B, b.O, obs) : null;
    if (r) { b.body = rdBody(rdCaps(b.a.meta), r.W); solved++; }
    rdSmooth(b.a, b.B, r ? r.M : null, tn);
    done.push(b);
  }
  for (const b of bodies) if (b.down === undefined && (b.a.rdM || b.a.rdC)) rdSmooth(b.a, b.B, null, tn);
  RD.st.solved = solved;
  RD.st.ms = performance.now() - t0;
}
{ const el = document.getElementById('zRagdoll');
  if (el) { RD.on = el.checked; el.addEventListener('change', () => { RD.on = el.checked; }); } }
