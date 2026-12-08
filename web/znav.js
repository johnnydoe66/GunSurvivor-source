// NOT THE GAME - zombie navigation (user, 2026-10-04: "create the most intelligent AI for them to navigate"; "I wanted
// for them to see that the path is blocked, turn around, go patrol some other area, hit a collision, turn the other
// way and navigate further"; "they also start attacking for no reason").
//
// The game's record 0x00 has no map of the room. A wanderer (sub 1/2, 800FA4BC / 800FA648) walks its facing until the
// mover clamps it on a collision line, then turns in place; an awake zombie whose line to the player crosses a wall
// runs 800F8E24, a turn-until-the-probe-clears loop. So they press into walls, spin, and queue behind each other.
// On (checkbox zNav):
//  - the room: a ZN_C grid over the collision lines (nav.walls): per cell the distance to the nearest line, and the 8
//    steps to its neighbours that the mover's own crossing test (navCross) lets through; flooded from the spawns and
//    the arrival point, so the inside of a closed block (pillar, counter) is never walkable.
//  - patrol (sub 1/2, in place of zWander): pick a goal elsewhere - far, away from the other patrollers' goals and from
//    where zombies walked lately (a shared heat map), with a floor under it - and walk an A* path that keeps off the
//    lines (the cost rises inside ZN_GOOD of one), string-pulled into straight legs. Steering is the game's own
//    8007FB08 (zSteer) toward the next corner; a corner more than 90 degrees off is turned to on the spot at the
//    wander's 0x2C a frame.
//  - seeing: every ZN_SEE frames a patroller looks ZN_LOOK along its path. Another body on it (not walking the same
//    way) is passed round - a path with that body's ground closed and the ground on its left dearer, so two walking
//    at each other both keep right - when the detour costs under ZN_DETOUR more; otherwise the way is blocked: it
//    turns round and patrols somewhere behind it.
//  - bumping: a frame the mover clamped it (+0x320 & 0x20) or a hand is in a wall (handtouch.js), with under 40% of
//    the step made, or ZN_STUCK frames of crawling: the spot is remembered as dear for 20 s and it turns the other
//    way - a new goal on the far side of the contact.
//  - hunting (sub 3, and sub 4's blocked-line branch in zAwakeTick): when the straight line to the player crosses a
//    collision line, the zombie walks the A* path to the player instead of 800F8E24's turn loop / the straight 0x28.
//  - in viewer mode there is no player unless the lure box is on (events.js evTarget): woken or awake zombies are put
//    in sub 1, so they patrol here.
// Movement is always the game's mover (bodySlide -> navSlide), so collision lines and the body test hold. Off = the
// game. Debug: ZN.show = true draws each zombie's path.
const ZN = {on: true, show: false, g: null, plans: 0, fails: 0, detours: 0, blocks: 0, bumps: 0, goals: 0,
  vel: new WeakMap(), pos: new WeakMap(), lines: new Map()};
const ZN_C = 200, ZN_CAP = 1000, ZN_BUCKET = 1000, ZN_WALK = 100, ZN_GOOD = 650, ZN_GOAL = 450, ZN_LEG = 250,
  ZN_TURN = 0x2C, ZN_TURNSTOP = 0x400, ZN_LOOK = 1600, ZN_SEE = 6, ZN_DETOUR = 3000, ZN_MEM = 600, ZN_STUCK = 40,
  ZN_REPLAN = 150, ZN_RETRY = 60, ZN_MAXN = 60000;
const ZN_DIR = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
function znSeg(px, pz, s) {
  const x1 = s[0], z1 = s[1], dx = s[2] - x1, dz = s[3] - z1, l2 = dx * dx + dz * dz;
  let t = l2 ? ((px - x1) * dx + (pz - z1) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - x1 - dx * t, pz - z1 - dz * t);
}
function znCell(g, x, z) {
  const i = Math.round((x - g.x0) / ZN_C), j = Math.round((z - g.z0) / ZN_C);
  return i < 0 || j < 0 || i >= g.nx || j >= g.nz ? -1 : i + j * g.nx;
}
function znXY(g, c) { const i = c % g.nx; return [g.x0 + i * ZN_C, g.z0 + (c - i) / g.nx * ZN_C]; }
function znBucket(g, x, z) {
  const i = Math.floor((x - g.x0) / ZN_BUCKET), j = Math.floor((z - g.z0) / ZN_BUCKET);
  return i < 0 || j < 0 || i >= g.bx || j >= g.bz ? null : g.B[i + j * g.bx];
}
// the room's grid, rebuilt when the wall list changes
function znGrid() {
  const W = typeof nav !== 'undefined' && nav.walls;
  if (!W || !W.length || !evData) return null;
  if (ZN.g && ZN.g.W === W && ZN.g.nw === W.length && ZN.g.data === evData) return ZN.g;
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const s of W) {
    x0 = Math.min(x0, s[0], s[2]); x1 = Math.max(x1, s[0], s[2]);
    z0 = Math.min(z0, s[1], s[3]); z1 = Math.max(z1, s[1], s[3]);
  }
  x0 -= 400; z0 -= 400; x1 += 400; z1 += 400;
  const nx = Math.ceil((x1 - x0) / ZN_C) + 1, nz = Math.ceil((z1 - z0) / ZN_C) + 1, N = nx * nz;
  const bx = Math.ceil((x1 - x0) / ZN_BUCKET) + 1, bz = Math.ceil((z1 - z0) / ZN_BUCKET) + 1;
  const g = {W, nw: W.length, data: evData, x0, z0, nx, nz, N, bx, bz, B: Array.from({length: bx * bz}, () => []),
    clr: new Float32Array(N), em: new Uint8Array(N), reach: new Uint8Array(N), heat: new Float32Array(N), open: [], t0: performance.now()};
  // each line into every bucket within ZN_CAP of it: a cell's bucket then holds every line near enough to matter
  W.forEach((s, w) => {
    const a0 = Math.max(0, Math.floor((Math.min(s[0], s[2]) - ZN_CAP - x0) / ZN_BUCKET)), a1 = Math.min(bx - 1, Math.floor((Math.max(s[0], s[2]) + ZN_CAP - x0) / ZN_BUCKET));
    const b0 = Math.max(0, Math.floor((Math.min(s[1], s[3]) - ZN_CAP - z0) / ZN_BUCKET)), b1 = Math.min(bz - 1, Math.floor((Math.max(s[1], s[3]) + ZN_CAP - z0) / ZN_BUCKET));
    for (let j = b0; j <= b1; j++) for (let i = a0; i <= a1; i++) g.B[i + j * bx].push(w);
  });
  for (let c = 0; c < N; c++) {
    const [cx, cz] = znXY(g, c), b = znBucket(g, cx, cz);
    let m = ZN_CAP;
    if (b) for (const w of b) { const d = znSeg(cx, cz, W[w]); if (d < m) m = d; }
    g.clr[c] = m;
  }
  // flood from the spawns and the arrival point through the steps the mover allows; each seed not yet reached starts a
  // new component (comp, 1-based): a zombie only picks goals in its own (ROOM_2_206: every failed plan was a goal in
  // another one)
  const q = new Int32Array(N), seeds = [];
  let qh = 0, qt = 0, id = 0;
  g.comp = new Int32Array(N);
  for (const v of evActors) if (v.e && v.e.behaviour < 0x32 && v.o) seeds.push([v.o.position.x, v.o.position.z]);
  for (const rm of evData.rooms) for (const s of rm.spawns || []) if (s.behaviour < 0x32) seeds.push([s.x, s.z]);
  if (evPlayer) seeds.push([evPlayer.x, evPlayer.z]);
  for (const [sx, sz] of seeds) {
    const c0 = znCell(g, sx, sz);
    if (c0 < 0 || g.reach[c0]) continue;
    g.reach[c0] = 1; g.comp[c0] = ++id; q[qt++] = c0;
    while (qh < qt) {
      const c = q[qh++], i = c % nx, j = (c - i) / nx, [cx, cz] = znXY(g, c);
      for (let k = 0; k < 8; k++) {
        const ni = i + ZN_DIR[k][0], nj = j + ZN_DIR[k][1];
        if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) { g.em[c] |= 1 << k; continue; }
        const n = ni + nj * nx;
        // a line crossing the step has a point within the step's length (<= 283) of c, so clr[c] > 290 needs no test
        let cut = g.clr[n] < ZN_WALK;
        if (!cut && g.clr[c] <= 290) {
          const [ex, ez] = znXY(g, n), b = znBucket(g, cx, cz);
          if (b) for (const w of b) if (navCross(cx, cz, ex, ez, W[w])) { cut = true; break; }
        }
        if (cut) { g.em[c] |= 1 << k; continue; }
        if (!g.reach[n]) { g.reach[n] = 1; g.comp[n] = id; q[qt++] = n; }
      }
    }
  }
  g.comps = id;
  for (let c = 0; c < N; c++) if (g.reach[c] && g.clr[c] >= ZN_GOAL) g.open.push(c);
  g.cells = qt; g.ms = Math.round(performance.now() - g.t0);
  ZN.g = g;
  return g;
}
// the reached cell nearest (x, z) whose centre the mover can walk to in a straight line, or -1
function znNear(g, x, z) {
  const c0 = znCell(g, x, z);
  if (c0 >= 0 && g.reach[c0]) return c0;
  const i0 = Math.round((x - g.x0) / ZN_C), j0 = Math.round((z - g.z0) / ZN_C);
  let best = -1, bd = Infinity;
  for (let r = 1; r <= 6 && best < 0; r++)
    for (let j = j0 - r; j <= j0 + r; j++) for (let i = i0 - r; i <= i0 + r; i++) {
      if (i < 0 || j < 0 || i >= g.nx || j >= g.nz || (Math.abs(i - i0) !== r && Math.abs(j - j0) !== r)) continue;
      const c = i + j * g.nx;
      if (!g.reach[c]) continue;
      const [cx, cz] = znXY(g, c), d = Math.hypot(cx - x, cz - z);
      if (d < bd && znWallFree(x, z, cx, cz)) { bd = d; best = c; }
    }
  // a body clamped onto a line (the mover leaves it exactly on one) can see no centre "without crossing": the nearest
  // reached cell then, and the mover takes the first step
  if (best < 0) for (let r = 1; r <= 3; r++) for (let j = j0 - r; j <= j0 + r; j++) for (let i = i0 - r; i <= i0 + r; i++) {
    if (i < 0 || j < 0 || i >= g.nx || j >= g.nz) continue;
    const c = i + j * g.nx;
    if (!g.reach[c]) continue;
    const [cx, cz] = znXY(g, c), d = Math.hypot(cx - x, cz - z);
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}
function znWallFree(ax, az, bx, bz) {
  for (const w of nav.walls) if (navCross(ax, az, bx, bz, w)) return false;
  return true;
}
// a straight leg: every sample on a reached cell at least minClr off the lines, and no line crossed
function znLine(g, ax, az, bx, bz, minClr) {
  const L = Math.hypot(bx - ax, bz - az), n = Math.ceil(L / (ZN_C / 2));
  for (let k = 1; k < n; k++) {
    const t = k / n, c = znCell(g, ax + (bx - ax) * t, az + (bz - az) * t);
    if (c < 0 || !g.reach[c] || g.clr[c] < minClr) return false;
  }
  return znWallFree(ax, az, bx, bz);
}
// A* over the reached cells; extra(c) adds a cost (Infinity = closed). {cells, cost} or null
function znAstar(g, sc, tc, extra) {
  if (!g.gs) { g.gs = new Float32Array(g.N); g.par = new Int32Array(g.N); g.st = new Uint32Array(g.N); g.gen = 0; }
  const OPEN = (g.gen += 2), CLOSED = OPEN + 1, nx = g.nx, gs = g.gs, par = g.par, st = g.st;
  const ti = tc % nx, tj = (tc - ti) / nx;
  const H = c => { const i = c % nx, a = Math.abs(i - ti), b = Math.abs((c - i) / nx - tj); return (Math.max(a, b) + 0.4142 * Math.min(a, b)) * ZN_C; };
  const hc = [], hf = [];
  const push = (c, f) => {
    let k = hc.length; hc.push(c); hf.push(f);
    while (k) { const p = (k - 1) >> 1; if (hf[p] <= f) break; hc[k] = hc[p]; hf[k] = hf[p]; k = p; }
    hc[k] = c; hf[k] = f;
  };
  const pop = () => {
    const top = hc[0], c = hc.pop(), f = hf.pop(), n = hc.length;
    if (n) {
      let k = 0;
      for (;;) {
        let m = 2 * k + 1; if (m >= n) break;
        if (m + 1 < n && hf[m + 1] < hf[m]) m++;
        if (hf[m] >= f) break;
        hc[k] = hc[m]; hf[k] = hf[m]; k = m;
      }
      hc[k] = c; hf[k] = f;
    }
    return top;
  };
  gs[sc] = 0; par[sc] = -1; st[sc] = OPEN; push(sc, H(sc));
  let n = 0;
  while (hc.length) {
    const c = pop();
    if (st[c] === CLOSED) continue;
    st[c] = CLOSED;
    if (c === tc) {
      const cells = [];
      for (let k = c; k >= 0; k = par[k]) cells.push(k);
      return {cells: cells.reverse(), cost: gs[c]};
    }
    if (++n > ZN_MAXN) break;
    const i = c % nx, j = (c - i) / nx;
    for (let k = 0; k < 8; k++) {
      if (g.em[c] & (1 << k)) continue;
      const nb = i + ZN_DIR[k][0] + (j + ZN_DIR[k][1]) * nx;
      if (!g.reach[nb] || st[nb] === CLOSED) continue;
      const e = extra ? extra(nb) : 0;
      if (e === Infinity) continue;
      const w = 1 - Math.min(g.clr[nb], ZN_GOOD) / ZN_GOOD;
      const ng = gs[c] + (k < 4 ? ZN_C : ZN_C * Math.SQRT2) * (1 + 4 * w * w) + e;
      if (st[nb] === OPEN && ng >= gs[nb]) continue;
      gs[nb] = ng; par[nb] = c; st[nb] = OPEN; push(nb, ng + H(nb));
    }
  }
  return null;
}
// string-pull the cell path into straight legs from (x, z)
function znSmooth(g, x, z, cells) {
  const pts = cells.map(c => znXY(g, c)), out = [];
  let px = x, pz = z, k = 0;
  while (k < pts.length) {
    let far = k;
    for (let m = Math.min(pts.length - 1, k + 40); m > k; m--) if (znLine(g, px, pz, pts[m][0], pts[m][1], ZN_LEG)) { far = m; break; }
    out.push(pts[far]); px = pts[far][0]; pz = pts[far][1]; k = far + 1;
  }
  return out;
}
// the extra cost for one zombie's search: its remembered bumps, and a body to go round (closed, left side dearer)
function znExtra(g, s, block) {
  const mem = s ? (s.mem = s.mem.filter(m => m.until > zFrame)) : [];
  if (!mem.length && !block) return null;
  return c => {
    const [cx, cz] = znXY(g, c);
    let e = 0;
    for (const m of mem) if (Math.hypot(cx - m.x, cz - m.z) < ZN_MEM) e += 1500;
    if (block) {
      const dx = cx - block.x, dz = cz - block.z, d = Math.hypot(dx, dz);
      if (d < block.R) return Infinity;
      if (d < block.R + 700 && dx * block.fz - dz * block.fx < 0) e += 800;   // its left as we see it: keep right
    }
    return e;
  };
}
function znPlan(a, s, gx, gz, block) {
  const g = ZN.g, x = a.o.position.x, z = a.o.position.z, sc = znNear(g, x, z), tc = znNear(g, gx, gz);
  ZN.plans++;
  if (sc < 0 || tc < 0 || g.comp[sc] !== g.comp[tc]) { ZN.fails++; return null; }
  // a body already against us would close our own cell: shrink its closed disc to stop short of us (all 20 failed
  // plans in a 20 s ROOM_2_206 run were this)
  if (block) { const d = Math.hypot(x - block.x, z - block.z) - ZN_C; block = {...block, R: Math.max(0, Math.min(block.R, d))}; }
  const r = znAstar(g, sc, tc, znExtra(g, s, block));
  if (!r) { ZN.fails++; return null; }
  return {pts: znSmooth(g, x, z, r.cells), cost: r.cost};
}
// a patrol goal: far, toward `away` when given, off the heat and the other patrollers' goals, with a floor
function znGoal(a, s, away) {
  const g = ZN.g, x = a.o.position.x, z = a.o.position.z, cand = [], c0 = znNear(g, x, z);
  if (c0 < 0) return null;
  const open = g.open.filter(c => g.comp[c] === g.comp[c0]);
  if (!open.length) return null;
  for (let n = 0; n < 48; n++) {
    const c = open[Math.floor(Math.random() * open.length)], [cx, cz] = znXY(g, c), dx = cx - x, dz = cz - z, d = Math.hypot(dx, dz);
    if (d < 1500) continue;
    if (away && (dx * away[0] + dz * away[1]) / d < 0.25) continue;
    let sc = Math.min(d, 9000) / 1000 - g.heat[c] * 0.02 + Math.random() * 2;
    for (const o of evActors) {
      const t = o !== a && o.ai && o.ai.zn && o.ai.zn.goal;
      if (t && Math.hypot(t[0] - cx, t[1] - cz) < 2000) sc -= 3;
    }
    cand.push({c, cx, cz, sc});
  }
  cand.sort((p, q) => q.sc - p.sc);
  // the floor is searched from FF_UP above the body, as floorfollow does: from the body's own Y every goal on the
  // 200-high ends of ROOM_3_1AC read as "no floor", and those far goals score highest - every pick failed there
  let tries = 0;
  for (const k of cand) {
    if (typeof ffFloor === 'function' && ffFloor(k.cx, k.cz, a.o.position.y - FF_UP) === null) continue;
    const r = znPlan(a, s, k.cx, k.cz, s.block && s.block.until > zFrame ? s.block : null);
    if (r) { ZN.goals++; return {goal: [k.cx, k.cz], ...r}; }
    if (++tries >= 6) break;
  }
  return away ? znGoal(a, s, null) : null;
}
function znSet(s, r) { s.goal = r.goal || s.goal; s.pts = r.pts; s.cost = r.cost; s.i = 0; s.pt = zFrame; }
// the body nearest along the path ahead, within ZN_LOOK: {o, along, x, z, R} or null
function znBlocker(a, s) {
  const x = a.o.position.x, z = a.o.position.z, pts = [[x, z], ...s.pts.slice(s.i)];
  let best = null;
  for (const o of evActors) {
    if (o === a || !bodySolid(o) || Math.abs(o.o.position.y - a.o.position.y) >= BODY_DY) continue;
    const ox = o.o.position.x, oz = o.o.position.z, R = bodyR(a) + bodyR(o);
    if (Math.hypot(ox - x, oz - z) > ZN_LOOK + R) continue;
    let acc = 0;
    for (let k = 0; k + 1 < pts.length && acc < ZN_LOOK; k++) {
      const [ax, az] = pts[k], [bx, bz] = pts[k + 1], L = Math.hypot(bx - ax, bz - az) || 1;
      const t = Math.max(0, Math.min(1, ((ox - ax) * (bx - ax) + (oz - az) * (bz - az)) / (L * L)));
      const d = Math.hypot(ox - ax - (bx - ax) * t, oz - az - (bz - az) * t), along = acc + t * L;
      if (d < R + 40 && along < ZN_LOOK) { if (!best || along < best.along) best = {o, along, x: ox, z: oz, R}; break; }
      acc += L;
    }
  }
  return best;
}
// the nearest collision line's normal toward (x, z)
function znNormal(x, z) {
  let best = null, bd = Infinity;
  for (const s of nav.walls) { const d = znSeg(x, z, s); if (d < bd) { bd = d; best = s; } }
  if (!best) return null;
  const dx = best[2] - best[0], dz = best[3] - best[1], l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - best[0]) * dx + (z - best[1]) * dz) / l2));
  const nx = x - best[0] - dx * t, nz = z - best[1] - dz * t, l = Math.hypot(nx, nz);
  return l ? [nx / l, nz / l] : null;
}
// table B for sub 1/2 while zNav is on (events.js zTick): sets yaw and velocity; zTick's zMove moves. false = zWander.
function znPatrol(a) {
  if (!ZN.on || !znGrid()) return false;
  const ai = a.ai, x = a.o.position.x, z = a.o.position.z;
  const s = ai.zn || (ai.zn = {goal: null, pts: null, i: 0, pt: 0, cost: 0, px: x, pz: z, fx: 0, fz: 0, ask: 0, slow: 0, bumpT: -999, seeT: 0, mem: [], block: null, seen: new Map()});
  ai.ph = 0;
  // 1. what last frame's step did: a clamp or a hand in a wall with the step not made = a bump
  const prog = (x - s.px) * s.fx + (z - s.pz) * s.fz;
  s.px = x; s.pz = z;
  const ht = a.ht && a.ht.depth > 20 ? a.ht : null;
  let bump = null;
  if (s.ask > 0) {
    s.slow = prog < s.ask * 0.3 ? s.slow + 1 : 0;
    if (prog < s.ask * 0.4 && (ai.wall || ht)) bump = ht ? [ht.nx, ht.nz] : znNormal(x, z);
    if (!bump && s.slow > ZN_STUCK) bump = [-s.fx, -s.fz];
  }
  if (bump && zFrame - s.bumpT > 30 && s.pts) {
    s.bumpT = zFrame; s.slow = 0; ZN.bumps++;
    s.mem.push({x: x + s.fx * 300, z: z + s.fz * 300, until: zFrame + 600});
    let ax = bump[0] - s.fx * 0.6, az = bump[1] - s.fz * 0.6;
    const l = Math.hypot(ax, az) || 1;
    const r = znGoal(a, s, [ax / l, az / l]);
    if (r) znSet(s, r);
  }
  // 2. a goal, and a fresh plan now and then (pushes and slides drift the body off the legs). A search that finds
  // nothing waits ZN_RETRY frames before the next (ROOM_3_1AC: 717 of 764 searches in 20 s were the same failed
  // replan, every frame), and with no path at all the game's wander walks meanwhile.
  if (!s.pts) {
    if (zFrame < (s.retry || 0)) return false;
    const r = znGoal(a, s, null);
    if (!r) { s.retry = zFrame + ZN_RETRY; return false; }
    znSet(s, r);
  } else if (zFrame - s.pt > ZN_REPLAN) {
    const r = znPlan(a, s, s.goal[0], s.goal[1], null) || znGoal(a, s, null);
    if (r) znSet(s, r); else s.pt = zFrame;
  }
  // 3. seeing: a body on the way
  if (zFrame - s.seeT >= ZN_SEE) {
    s.seeT = zFrame;
    const b = znBlocker(a, s);
    if (b && !(s.seen.get(b.o) > zFrame)) {
      const y = ai.yaw * Math.PI / 2048, fx = Math.sin(y), fz = Math.cos(y);
      const v = ZN.vel.get(b.o) || [0, 0], sp = zWalk(a);
      if (v[0] * fx + v[1] * fz < sp * 0.6) {                      // not walking ahead of us the same way
        const block = {x: b.x, z: b.z, R: b.R, fx, fz, until: zFrame + 300};
        const plain = znPlan(a, s, s.goal[0], s.goal[1], null), det = znPlan(a, s, s.goal[0], s.goal[1], block);
        s.seen.set(b.o, zFrame + 45);
        if (det && (!plain || det.cost - plain.cost < ZN_DETOUR)) { znSet(s, det); ZN.detours++; }
        else {
          ZN.blocks++; s.block = block;
          const dx = x - b.x, dz = z - b.z, l = Math.hypot(dx, dz) || 1, r = znGoal(a, s, [dx / l, dz / l]);
          if (r) znSet(s, r);
        }
      }
    }
  }
  // 4. steer: the next corner; one more than 90 degrees off is turned to on the spot. The wall flag is ours from here
  // (cleared only now: the fallback above is zWander, which needs it to turn - cleared earlier, three zombies in
  // ROOM_3_1AC walked into the outer line and stayed on it)
  const g = ZN.g;
  ai.wall = false;
  while (s.i < s.pts.length - 1 && Math.hypot(s.pts[s.i][0] - x, s.pts[s.i][1] - z) < 300) s.i++;
  if (s.i < s.pts.length - 1 && zFrame % 10 === 0 && znLine(g, x, z, s.pts[s.i + 1][0], s.pts[s.i + 1][1], ZN_LEG)) s.i++;
  const [wx, wz] = s.pts[s.i];
  if (s.i === s.pts.length - 1 && Math.hypot(wx - x, wz - z) < 350) { s.pts = null; s.ask = 0; ai.vx = ai.vz = 0; return true; }
  const want = Math.round(Math.atan2(wx - x, wz - z) * 2048 / Math.PI) & 0xfff, dy = ((want - ai.yaw + 0x800) & 0xfff) - 0x800;
  // 8007FB08 turns at most 0x28 a frame, so a walker's turning circle has radius sp * 4096 / (2 pi 0x28) (~390 at 24):
  // a corner inside it (closer than 2 R sin|dy|) is never reached, and the zombie orbits it for good (church 0/0,
  // 2026-10-06: zombie 0 circled a corner 330 away, a full turn every ~100 frames). Turn to it on the spot instead -
  // but only once it has turned half a circle walking toward this corner (s.turned). Pivoting on every corner inside
  // the circle (the cloud's first form) pivoted the walk clip in place 3x as often: 0/0 zombie 0, 134 of 203 pivots in
  // 700 ticks came from that test alone, and with no target zSp866 doubles the speed and so the circle (user,
  // 2026-10-11: "slide on one foot while trying to step onto another foot", turns with "more sway and tilt").
  if (s.oi !== s.i || s.opts !== s.pts) { s.oi = s.i; s.opts = s.pts; s.turned = 0; s.pivot = false; }
  const D = Math.hypot(wx - x, wz - z), R = Math.abs(zSp866(a) || zWalk(a)) * 4096 / (2 * Math.PI * 0x28);
  if (s.pivot && Math.abs(dy) <= ZN_TURN) s.pivot = false;   // facing it: walk straight in
  else if (!s.pivot && s.turned >= 0x800 && D < 2 * R * Math.abs(Math.sin(dy * Math.PI / 2048))) { s.pivot = true; ZN.orbits = (ZN.orbits | 0) + 1; }
  if (Math.abs(dy) > ZN_TURNSTOP || s.pivot) {
    ai.yaw = (ai.yaw + (dy > 0 ? ZN_TURN : -ZN_TURN)) & 0xfff;
    ai.vx = ai.vz = 0; s.ask = 0;
  } else {
    const y0 = ai.yaw;
    zSteer(a, {x: wx, z: wz});
    s.turned += Math.abs(((ai.yaw - y0 + 0x800) & 0xfff) - 0x800);
    s.ask = Math.hypot(ai.vx, ai.vz);
  }
  const y = ai.yaw * Math.PI / 2048;
  s.fx = Math.sin(y); s.fz = Math.cos(y);
  return true;
}
// a hunter's next corner when the straight line to the target crosses a collision line; null = the line is open
function znWay(a, p) {
  if (!ZN.on || !znGrid()) return null;
  const ai = a.ai, x = a.o.position.x, z = a.o.position.z;
  const s = ai.zc || (ai.zc = {t: -999, open: true, pts: null, i: 0, tx: 0, tz: 0, pt: -999});
  if (zFrame - s.t >= ZN_SEE) {
    s.t = zFrame;
    s.open = znWallFree(x, z, p.x, p.z);
    if (!s.open && (!s.pts || Math.hypot(p.x - s.tx, p.z - s.tz) > 600 || zFrame - s.pt > 90)) {
      const r = znPlan(a, null, p.x, p.z, null);
      s.pts = r ? r.pts : null; s.i = 0; s.tx = p.x; s.tz = p.z; s.pt = zFrame;
    }
  }
  if (s.open || !s.pts) return null;
  while (s.i < s.pts.length - 1 && Math.hypot(s.pts[s.i][0] - x, s.pts[s.i][1] - z) < 300) s.i++;
  return {x: s.pts[s.i][0], z: s.pts[s.i][1]};
}
// after the enemy ticks: the bodies' velocities (for "walking the same way"), the heat, the debug paths
function znTick() {
  if (typeof evActors === 'undefined' || !evGroup || gameDrives()) return;
  const g = ZN.on ? ZN.g : null;
  for (const o of evActors) {
    if (!o.o) continue;
    const p = ZN.pos.get(o), x = o.o.position.x, z = o.o.position.z;
    if (p) { const v = ZN.vel.get(o) || [0, 0]; ZN.vel.set(o, [v[0] * 0.7 + (x - p[0]) * 0.3, v[1] * 0.7 + (z - p[1]) * 0.3]); }
    ZN.pos.set(o, [x, z]);
    if (g && o.ai && o.ai.zn && o.ai.zn.pts) { const c = znCell(g, x, z); if (c >= 0) g.heat[c] += 1; }
  }
  if (g && zFrame % 120 === 0) for (let c = 0; c < g.N; c++) g.heat[c] *= 0.9;
  znDraw();
}
function znDraw() {
  const live = new Set();
  if (ZN.show && ZN.on) for (const a of evActors) {
    const s = a.ai && (a.ai.sub === 1 || a.ai.sub === 2 ? a.ai.zn : a.ai.zc);
    if (!s || !s.pts || (s.open === true) || !a.o.visible) continue;
    live.add(a);
    let ln = ZN.lines.get(a);
    if (!ln) { ln = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({color: 0xff40ff, depthTest: false})); ln.renderOrder = 10; ZN.lines.set(a, ln); }
    if (ln.parent !== evGroup) evGroup.add(ln);
    const y = a.o.position.y - 60, v = [a.o.position.x, y, a.o.position.z];
    for (const q of s.pts.slice(s.i)) v.push(q[0], y, q[1]);
    ln.geometry.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    ln.geometry.computeBoundingSphere();
  }
  for (const [a, ln] of ZN.lines) if (!live.has(a)) { if (ln.parent) ln.parent.remove(ln); ln.geometry.dispose(); ZN.lines.delete(a); }
}
gameEvery(znTick);
{ const el = document.getElementById('zNav');
  if (el) { ZN.on = el.checked; el.addEventListener('change', () => { ZN.on = el.checked; }); } }
