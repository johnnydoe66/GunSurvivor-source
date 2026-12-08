// Enhanced mode (NOT the game): light sources recovered from the room's baked vertex lighting, and soft actor shadows
// cast away from them.
//
// The game has no lamps at run time; each room ships pre-lit vertex colours (rgb/128). Those colours are modelled as
//   L(v) = ambient + sum_i I_i * |n_v . d_i| / (1 + (dist_i / r_i)^2)
// (d_i = unit vector from the vertex to light i, n_v the face normal; |.| because a face's winding does not say which
// side faces the room). Lights are added greedily: seed at the vertex with the largest unexplained brightness, lifted
// off its face, then a local search over position and falloff radius with the intensity solved in closed form (least
// squares). A light is kept only if it cuts the squared error by at least 3%. envLightFit reports the explained
// variance per room, so a room whose light is painted rather than cast shows up as a poor fit.
'use strict';

function envLightSamples() {
  const S = [];
  for (const m of meshes) {
    const u = m.userData, g = m.geometry;
    if (!u || u.lit || !g.userData.col || !g.attributes.position) continue;
    const P = catFlat(g, g.attributes.position.array, 3), C = catFlat(g, g.userData.col, 3);   // per corner (mod rooms are welded)
    for (let t = 0; t + 8 < P.length; t += 9) {
      const ux = P[t + 3] - P[t], uy = P[t + 4] - P[t + 1], uz = P[t + 5] - P[t + 2];
      const vx = P[t + 6] - P[t], vy = P[t + 7] - P[t + 1], vz = P[t + 8] - P[t + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz); if (!l) continue; nx /= l; ny /= l; nz /= l;
      for (let k = 0; k < 3; k++) {
        const o = t + k * 3, r = C[o], gg = C[o + 1], b = C[o + 2];
        S.push({x: P[o], y: P[o + 1], z: P[o + 2], nx, ny, nz, L: (r + gg + b) / 3, r, g: gg, b});
      }
    }
  }
  return S;
}

// The fit runs on the distinct samples, each weighted by how often it occurs, in flat typed arrays: a room repeats
// most corners (ROOM_0_0A4: 2733 samples, 1037 distinct), Math.hypot is ~5x slower than Math.sqrt, and the fit runs on
// the first frame of every room load (it took 142 ms in ROOM_0_0A4, 242 in ROOM_0_000). Same sums, same lights.
// The distinct samples are found by a numeric hash of the nine values with an exact compare on a collision (2026-11-25,
// 8/0BF load: the string key per sample cost most of this step); the same groups in the same first-seen order as the
// string key (0 and -0 alike, as there). window.ELP_STR = true: the string key (A/B).
const ELP_F = new Float64Array(1), ELP_U = new Uint32Array(ELP_F.buffer);
function envLightPack(S) {
  const idx = new Map(), first = [], cnt = [];
  if (window.ELP_STR === true) for (let i = 0; i < S.length; i++) {
    const s = S[i], k = s.x + ',' + s.y + ',' + s.z + ',' + s.nx + ',' + s.ny + ',' + s.nz + ',' + s.r + ',' + s.g + ',' + s.b;
    const j = idx.get(k);
    if (j === undefined) { idx.set(k, first.length); first.push(i); cnt.push(1); } else cnt[j]++;
  }
  else {
    const same = (a, b) => a.x === b.x && a.y === b.y && a.z === b.z && a.nx === b.nx && a.ny === b.ny && a.nz === b.nz && a.r === b.r && a.g === b.g && a.b === b.b;
    for (let i = 0; i < S.length; i++) {
      const s = S[i]; let h = 0x811c9dc5;
      for (const v of [s.x, s.y, s.z, s.nx, s.ny, s.nz, s.r, s.g, s.b]) { ELP_F[0] = v + 0; h = Math.imul(h ^ ELP_U[0], 16777619); h = Math.imul(h ^ ELP_U[1], 16777619); }
      const L = idx.get(h);
      if (L === undefined) { idx.set(h, [first.length]); first.push(i); cnt.push(1); continue; }
      let hit = -1; for (const j of L) if (same(S[first[j]], s)) { hit = j; break; }
      if (hit < 0) { L.push(first.length); first.push(i); cnt.push(1); } else cnt[hit]++;
    }
  }
  const m = first.length, F = () => new Float64Array(m);
  const P = {m, X: F(), Y: F(), Z: F(), NX: F(), NY: F(), NZ: F(), L: F(), R: F(), G: F(), B: F(), W: Float64Array.from(cnt)};
  for (let j = 0; j < m; j++) {
    const s = S[first[j]];
    P.X[j] = s.x; P.Y[j] = s.y; P.Z[j] = s.z; P.NX[j] = s.nx; P.NY[j] = s.ny; P.NZ[j] = s.nz;
    P.L[j] = s.L; P.R[j] = s.r; P.G[j] = s.g; P.B[j] = s.b;
  }
  return P;
}

// contribution shape of one light at every distinct sample (intensity 1)
function envLightShape(P, lx, ly, lz, r0, out) {
  const X = P.X, Y = P.Y, Z = P.Z, NX = P.NX, NY = P.NY, NZ = P.NZ;
  for (let i = 0; i < P.m; i++) {
    const dx = lx - X[i], dy = ly - Y[i], dz = lz - Z[i], d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    out[i] = Math.abs((NX[i] * dx + NY[i] * dy + NZ[i] * dz) / d) / (1 + (d / r0) * (d / r0));
  }
  return out;
}

function envLightFit(maxLights = 8) {
  const S = envLightSamples(), n = S.length;
  if (n < 30) return {lights: [], ambient: 1, r2: 0, n};
  const Ls = S.map(s => s.L).sort((a, b) => a - b), ambient = Ls[Math.floor(n * 0.1)];
  const mean = S.reduce((a, s) => a + s.L, 0) / n, tot = S.reduce((a, s) => a + (s.L - mean) ** 2, 0) || 1;
  const P = envLightPack(S), m = P.m, W = P.W;
  const res = new Float64Array(m); for (let i = 0; i < m; i++) res[i] = P.L[i] - ambient;
  const sse = () => { let e = 0; for (let i = 0; i < m; i++) e += W[i] * res[i] * res[i]; return e; };
  const best = new Float64Array(m);
  let lights = [];
  // the load cache (loadcache.js): the lights depend on the packed samples only; a hit skips the search below
  let lkey = null, hitL = null;
  if (typeof lcFind === 'function' && lcOn()) {
    const h = lcHasher(); h.str(lcSrc(ENVLIGHTFIT_SELF)); h.str(lcSrc(ENVLIGHTSHAPE_SELF)); h.num(maxLights); h.num(ambient); h.num(tot);
    for (const A of [P.X, P.Y, P.Z, P.NX, P.NY, P.NZ, P.L, P.R, P.G, P.B, P.W]) h.arr(A);
    lkey = h.key('fit'); hitL = lcFind(lkey);
  }
  // closed-form intensity (>= 0) and the error it leaves, sum W (res - I s)^2 = e0 - 2 I a + I^2 b, in one pass
  let e0 = 0;
  const X = P.X, Y = P.Y, Z = P.Z, NX = P.NX, NY = P.NY, NZ = P.NZ;
  const tryFit = (lx, ly, lz, r0) => {
    let a = 0, b = 0;
    for (let i = 0; i < m; i++) {
      const dx = lx - X[i], dy = ly - Y[i], dz = lz - Z[i], d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const s = Math.abs((NX[i] * dx + NY[i] * dy + NZ[i] * dz) / d) / (1 + (d / r0) * (d / r0)), ws = W[i] * s;
      a += ws * res[i]; b += ws * s;
    }
    const I = b ? Math.max(0, a / b) : 0;
    return {I, e: e0 - 2 * I * a + I * I * b};
  };
  if (!hitL) for (let li = 0; li < maxLights; li++) {
    e0 = sse();
    let si = 0; for (let i = 1; i < m; i++) if (res[i] > res[si]) si = i;
    const s = {x: P.X[si], y: P.Y[si], z: P.Z[si], nx: P.NX[si], ny: P.NY[si], nz: P.NZ[si]};
    let cur = null;
    for (const h of [200, 500, 1000, 1800]) for (const sg of [1, -1]) for (const r0 of [600, 1200, 2500, 5000]) {
      const x = s.x + s.nx * h * sg, y = s.y + s.ny * h * sg, z = s.z + s.nz * h * sg, f = tryFit(x, y, z, r0);
      if (!cur || f.e < cur.e) cur = {x, y, z, r0, I: f.I, e: f.e};
    }
    for (let step = 800; step >= 50; step /= 2) {  // coordinate descent on x, y, z, r0
      // capped: on flat lighting the error keeps falling by crumbs as the light walks off or r0 grows without end,
      // which hung the page (door models, some rooms); a move must cut the error by 1e-4 of it, and at most 40 rounds
      let moved = true, rounds = 0;
      while (moved && rounds++ < 40) {
        moved = false;
        for (const [dx, dy, dz, dr] of [[1,0,0,1],[-1,0,0,1],[0,1,0,1],[0,-1,0,1],[0,0,1,1],[0,0,-1,1],[0,0,0,1.3],[0,0,0,1/1.3]]) {
          const c = {x: cur.x + dx * step, y: cur.y + dy * step, z: cur.z + dz * step, r0: Math.max(150, cur.r0 * dr)};
          const f = tryFit(c.x, c.y, c.z, c.r0);
          if (c.r0 <= 40000 && f.e < cur.e * (1 - 1e-4)) { Object.assign(cur, c, {I: f.I, e: f.e}); moved = true; }
        }
      }
    }
    if (cur.I <= 0 || cur.e > e0 * 0.97) break;
    envLightShape(P, cur.x, cur.y, cur.z, cur.r0, best);
    let cr = 0, cg = 0, cb = 0, w = 0;                // colour: brightness-weighted mean over what this light explains
    for (let i = 0; i < m; i++) {
      res[i] -= cur.I * best[i];
      const k = best[i] * cur.I * W[i]; if (best[i] * cur.I > 0.05) { cr += P.R[i] * k; cg += P.G[i] * k; cb += P.B[i] * k; w += k * P.L[i]; }
    }
    lights.push({x: cur.x, y: cur.y, z: cur.z, r0: cur.r0, I: cur.I, col: w ? [cr / w, cg / w, cb / w] : [1, 1, 1], gain: 1 - cur.e / e0});
  }
  let r2;
  if (hitL) { lights = hitL.lights.map(l => Object.assign({}, l, {col: l.col.slice()})); r2 = hitL.r2; }
  else { r2 = 1 - sse() / tot; if (lkey) lcPut(lkey, {lights: lights.map(l => Object.assign({}, l, {col: l.col.slice()})), r2}); }
  envLightCasters(S, lights);
  const id = typeof cur !== 'undefined' && cur && cur.d && cur.d.id;
  return envRoomLampsApply(id, {lights, ambient, r2, n});
}

// Per-room lamps placed by hand (enhanced lighting, NOT THE GAME). Where the fit cannot find the room's lamps (its light
// is painted, not cast), the lamps the user marked go here instead: game coordinates (y down), r0 / I as a fitted lamp
// (the casters' weights: I / (1 + (d / r0)^2)), col the light's colour (0..1). Each lamp casts the actors' and the props'
// shadows (envShadow, envPropShadow) and, with `actor` set, lights the actors as a point light (envRoomLights; the
// viewer's sun is scaled by `sun` while in the room so the shading falls from the lamps). mode 'replace' drops the fitted
// lights (they still feed nothing else: the probe grid stays the baked colours); 'add' keeps them. `haze` scales the
// game's own full-screen additive box of that colour (fpsFillPass) while enhanced lighting is on.
// window.ENV_ROOM_LAMPS_OFF = true: the fit alone, the game's haze as is (A/B; then envRoomLampsReset()).
const ENV_ROOM_LAMPS = {
  // 8/3, the freezer (ROOM_8_124; ROOM_8_3_FREEZER.md). Three fluorescent fixtures hang on the centre line, x 0, at
  // z -3000 / 0 / 3000 (mesh 0: housing x -250..250, z -3600..-2400 etc., y -3500..-3300; the diffuser is the face at
  // y -3300, vertex colour 1.74, the brightest in the room). The user marked the two seen from the door (z 3000 overhead,
  // z 0 behind the near carcass); the third is the same fixture further in. The fit (r2 -0.19) put its one caster in mid
  // air at (-450, -1700, -3400), below the carcasses' hooks (y -2800), so each carcass threw a long smear toward the door.
  // The source sits 100 under the diffuser. Cool white. The game's +96 grey box (STG8 800EF9A4) stays whole: it was
  // halved here (haze k 0.5, "with it the floor read 225 of 255 and no shadow showed" - said of the old fit's shadows),
  // which took 48 off every pixel and with it the freezer's white-out, the fog's far end read 175 where the game reads
  // 223 (user 2026-11-02: "new freezer lighting broke the fog effect"). With the whole box the lamps' carcass shadows
  // still show (measured, NOTES.md "Freezer fog + pools"). The haze entry stays possible for other rooms (envRoomHaze).
  ROOM_8_124: {mode: 'replace', sun: 0.35,
    lamps: [[0, -3200, -3000], [0, -3200, 0], [0, -3200, 3000]].map(([x, y, z]) => ({x, y, z, r0: 2500, I: 1, col: [0.86, 0.95, 1.0], actor: 0.7, dist: 7000}))},
  // 0/03C, the church rec room (user 2026-11-11: "work on the prop shadows in this room ... the benches, the tables, the
  // bookcase, the arcade machines", "like we did in the prison room with the enhanced lighting"). Its light is one square
  // ceiling panel at x 0, z -3000 (ceiling y -3000, vertex colour 178/255 at the panel, the brightest ceiling corners;
  // the twin panel at z 3000 is dark). The fit cast from four lamps: one 880 above the ceiling (1402, -3880, -2315), one
  // inside the pinball's back box (-2150, -1536, 5250, I 15.5, r0 162: it dominated the weights round the pinball) and one
  // at the floor (y -160), so the props threw faint shadows in odd directions. One source 200 under the lit panel; the
  // wide r0 keeps the arcades at the far end (z 2150..5500 game) lit enough to cast.
  // shade 0.8: the prop shadows at full strength (fps.js; the room's dark probe held them at 0.4, invisible on its floor).
  ROOM_0_03C: {mode: 'replace', shade: 0.8,
    lamps: [{x: 0, y: -2800, z: -3000, r0: 3500, I: 1, col: [1.0, 0.97, 0.9]}]},
  // 3/0AF (Prison 1F office; user 2026-11-12: "the shadows are not connected with their props, the light falls from the
  // ceiling lamp", circling the lit tube). The fit's one caster sat at (100, -2800, -1639): 400 off the lit tube and
  // up in the ceiling plane, so the chairs' shadows landed 500-1300 away from them. The lit tube (tile 20, the faces the
  // floor's brightest colours sit under) hangs at x -473..496, z -2171..-1919, bottom y -2728: the one caster is put
  // just under it, the fit's own strength and reach kept (r0 5000, I 1.31).
  // 0/0FF, the pink office (user's game-mode recording 2026-11-17, snapshot 00.08.48: hard polygonal wedges on the wall
  // by the table lamp). The fit's caster (3000, -1350, -5700, I 0.83, r0 600) sat 50 outside the side of the lamp's
  // rebuilt shade (mods/roomfill: x 2550..2950, z -5950..-5550, y -1480..-1230; stand at x 2750, z -5750), so the shade
  // threw its 12-sided outline over the wall. The source goes to the shade's centre, the fit's strength and reach kept;
  // fps.js envLampOwn then leaves the shade out of its cube map. The fit's wide fill light stays (it casts nothing).
  ROOM_0_0FF: {mode: 'replace', lamps: [
    {x: 2750, y: -1360, z: -5750, r0: 600, I: 0.83, col: [1.0, 1.0, 0.99]},
    {x: 2200, y: -6350, z: -63, r0: 31374, I: 0.79, col: [1.0, 1.0, 1.0], type: 'light'}]},
  // 12/3, the hospital office ROOM_C_10D (user's game-mode recording 2026-11-17, snapshots 00.30.17-18: "zombie shadows
  // being cut off"). The fit's caster sat at (-1150, -1400, -1600, r0 780, I 2.43): 1400 above the floor, under a
  // zombie's head (1760), standing in for the tube 1550 above it. A zombie walking past it threw its shadow up the wall
  // to the ceiling, and within ~750 of it a corner of the body lay behind the lamp, which no single shadow view can
  // hold, so the shadow ended in a straight cut. The room's four tubes (mesh coords: 240 x 1200, x 1629..1870 and
  // -1870..-1629, z 1648..2851 and -2851..-1648, y -2950..-2804) get one source each just under the diffuser.
  // The fit's wide fill (under the floor, r0 3846) stays as light only.
  ROOM_C_10D: {mode: 'replace', lamps: [
    ...[[-1750, -2250], [-1750, 2250], [1750, -2250], [1750, 2250]].map(([x, z]) => ({x, y: -2760, z, r0: 3000, I: 1, col: [0.97, 1.0, 1.0]})),
    {x: -1078, y: 1168, z: 1671, r0: 3846, I: 1.71, col: [1.0, 1.0, 1.0], type: 'light'}]},
  // The other hospital rooms with the same fault as C/10D (survey 2026-11-22: a 720 x 1840 zombie box on a 100-unit floor
  // grid, the view half angle its corners need from each casting lamp; > 80 deg = the shadow is cut). Each culprit was
  // a fitted caster 1300-1900 above the floor on a bare wall or among pipes, standing in for the ceiling lights; the
  // fixtures were found by rendering straight up from the floor and raycasting the brightest texels. Sources go 50-60
  // under each fixture (r0 3000, I 1, as C/10D); the fits' wide fills stay as light only.
  // 12/0 C_000 (reception + corridor): (-4350, -1900, -5300, r0 162, I 156) cut on 86 points; the corridor's ceiling
  // strip runs x -4250..-3300, z -6250..-1800 at y -3000. Its two casters above the ceiling (4800 / 6000) kept as fitted.
  ROOM_C_000: {mode: 'replace', lamps: [
    ...[-5800, -4000, -2200].map(z => ({x: -3950, y: -2940, z, r0: 3000, I: 1, col: [1.0, 1.0, 1.0]})),
    {x: -3800, y: -4800, z: 100, r0: 210, I: 117.94, col: [1.0, 1.0, 1.0]},
    {x: -1600, y: -6000, z: 7000, r0: 273, I: 84.63, col: [1.0, 1.0, 1.0]},
    {x: -609, y: -1700, z: 3671, r0: 8450, I: 1.12, col: [1.0, 1.0, 1.0], type: 'light'}]},
  // 12/6 C_21B (the room with the gun on the table): (-1800, -1600, 600, r0 249, I 19.8) cut on 205 points; four
  // ceiling tubes, x -2750..-1800 and 1750..2700, z -100..0 and 2900..3000, bottom y -2935.
  ROOM_C_21B: {mode: 'replace', lamps: [
    ...[[-2250, -50], [2250, -50], [-2250, 2950], [2250, 2950]].map(([x, z]) => ({x, y: -2880, z, r0: 3000, I: 1, col: [1.0, 1.0, 0.98]})),
    {x: 1800, y: -3100, z: 1400, r0: 8450, I: 1.13, col: [1.0, 1.0, 0.98], type: 'light'}]},
  // 12/12 C_3E0 (pipe corridor): (-3624, -1559, 1746) cut on 22 points, (-4000, -1300, -2600) at 67.6 deg; both outside
  // the room's walls (x -3000..3000), a third at 1080 casting on nothing. Two tubes at x -50..50, z -2800..-1200 and
  // 1199..2799, bottom y -3081.
  ROOM_C_3E0: {mode: 'replace', lamps: [
    ...[-2000, 2000].map(z => ({x: 0, y: -3030, z, r0: 3000, I: 1, col: [1.0, 1.0, 1.0]})),
    {x: 374, y: -1880, z: 543, r0: 5000, I: 0.92, col: [1.0, 1.0, 1.0], type: 'light'}]},
  // 12/13 C_42A (boiler room): three casters 1300-1776 high cut on 152 / 241 / 244 points; two lamps hang from the
  // ceiling (y -4000) to y -2900 at x -2300..-1700 and 1700..2300, z -1759..-1240.
  ROOM_C_42A: {mode: 'replace', lamps: [-2000, 2000].map(x => ({x, y: -2850, z: -1500, r0: 3000, I: 1, col: [1.0, 1.0, 0.99]}))},
  ROOM_3_0AF: {mode: 'replace', lamps: [{x: 12, y: -2700, z: -2045, r0: 5000, I: 1.31, col: [1.0, 1.0, 0.99]}]},
  // 3/149 (Prison 1F guard room + corridor; user 2026-11-12 screenshot of the table and chairs: "create better prop
  // shadows"). The only shadow lamp was the light editor's default, stood at (0, 0, 0) by a NaN (lightedit.js ledStart),
  // on the floor: nothing cast. The room's own fixtures (envPropSplit rejects, mesh coords): two tube lamps over the
  // table (252 x 49 x 1230, centres x 2255 / 6244, z -2998, bottom y -2628, each on two cords from the ceiling) and three
  // round shades along the corridor (370 x 100 x 369, centre x -1500, z -3000 / 1500 / 6000, bottom y -2506). One source
  // just under each. shade 0.7: the dark floor's probe would hold the shadows near 0.4.
  ROOM_3_149: {mode: 'replace', shade: 0.7,
    lamps: [{x: 2255, y: -2580, z: -2998, r0: 3000, I: 1, col: [0.95, 1.0, 1.0]}, {x: 6244, y: -2580, z: -2998, r0: 3000, I: 1, col: [0.95, 1.0, 1.0]},
            {x: -1500, y: -2450, z: -3000, r0: 3000, I: 1, col: [1.0, 0.97, 0.9]}, {x: -1500, y: -2450, z: 1500, r0: 3000, I: 1, col: [1.0, 0.97, 0.9]},
            {x: -1500, y: -2450, z: 6000, r0: 3000, I: 1, col: [1.0, 0.97, 0.9]}]},
};
function envRoomLampsCfg(id) { return window.ENV_ROOM_LAMPS_OFF ? null : ENV_ROOM_LAMPS[id] || null; }
function envRoomLampsApply(id, F) {
  const cfg = envRoomLampsCfg(id); if (!cfg) return F;
  const mine = cfg.lamps.map(q => Object.assign({}, q, {cx: q.x, cy: q.y, cz: q.z, cast: q.type !== 'light', fill: false, room: true, gain: 0}));
  F.lights = cfg.mode === 'add' ? F.lights.concat(mine) : mine;
  F.room = true;
  return F;
}
// drop the cached fits and prop maps (after changing ENV_ROOM_LAMPS / ENV_ROOM_LAMPS_OFF in a session)
function envRoomLampsReset() {
  if (ENVL.byRoom) ENVL.byRoom.clear(); ENVL.id = null; if (typeof PSH !== 'undefined') PSH.key = null;
  for (const a of (typeof evActors !== 'undefined' ? evActors : [])) a.shA = null;   // lamp indices into the old list
}
// the lamps as point lights on the actors (Lambert), the viewer's sun scaled down while the room's entry is in force
const ERL = {pl: [], sun0: null};
function envRoomLights(on) {
  const id = typeof cur !== 'undefined' && cur && cur.d && cur.d.id, cfg = on ? envRoomLampsCfg(id) : null;
  const L = cfg ? cfg.lamps.filter(q => q.actor) : [];
  if (typeof sun !== 'undefined') {
    if (ERL.sun0 === null) ERL.sun0 = sun.intensity;
    sun.intensity = cfg && cfg.sun != null ? ERL.sun0 * cfg.sun : ERL.sun0;
  }
  while (ERL.pl.length < L.length) { const p = new THREE.PointLight(0xffffff, 0, 7000, 1); p.layers.enableAll(); ERL.pl.push(p); }
  if (L.length) root.updateMatrixWorld();
  ERL.pl.forEach((p, i) => {
    const q = L[i]; p.visible = !!q;
    if (!q) { p.intensity = 0; return; }
    if (p.parent !== scene) scene.add(p);
    p.color.setRGB(q.col[0], q.col[1], q.col[2]); p.intensity = q.actor; p.distance = q.dist || 7000; p.decay = 1;
    p.position.set(q.x, q.y, q.z).applyMatrix4(root.matrixWorld);
  });
}
// the factor on a game fill (fpsFillPass): the room's haze entry while enhanced lighting is on, else 1
function envRoomHaze(f) {
  if (!ENVL.on || !f || !f.semi || f.mode !== 1 || f.y0 !== undefined) return 1;
  const id = typeof cur !== 'undefined' && cur && cur.d && cur.d.id, cfg = envRoomLampsCfg(id), h = cfg && cfg.haze;
  return h && f.r === h.rgb[0] && f.g === h.rgb[1] && f.b === h.rgb[2] ? h.k : 1;
}

// The lights that cast shadows (actors and props): l.cast, the source at (l.cx, l.cy, l.cz). Fixture lamps (r0 < 3000)
// cast from where they were fitted. A room whose fit has no fixture - lit by broad fills only - casts from its fills
// whose plan position lies inside the room (300 in from its outline), each lowered to 200 under the ceiling: a lamp
// above the ceiling lights nothing in the room. ROOM_3_0AF's only light (r0 5000) was fitted 777 above its ceiling
// (y -3777, ceiling -3000), over its one working tube (x -180..290, y -2777, z about -2090; the other tube, z 2033, is
// dark), so its actors got only the contact blob and no prop cast anything (user, 2026-10-04: "one overhead light
// working", "didn't see any prop and interior object shadows"). A fill outside the room (the church's, past its wall)
// still casts nothing.
// A room left with no caster at all (all its fills fitted outside, or below the floor: 10/0's y 22600, 4/0's 7800, the
// coast 6/0's z past its end; BUGS 30, 2026-10-19 "yes, both") casts from its strongest fill moved into the room: its
// plan position clamped 300 in from the outline, 200 under the ceiling (l.fill). Not where the light is, only a lamp
// overhead so the props and actors there are grounded at all. The fit itself (l.x, l.y, l.z) stays as fitted.
function envLightCasters(S, lights) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, z0 = Infinity, z1 = -Infinity;
  for (const s of S) { if (s.x < x0) x0 = s.x; if (s.x > x1) x1 = s.x; if (s.y < y0) y0 = s.y; if (s.z < z0) z0 = s.z; if (s.z > z1) z1 = s.z; }
  const lamps = lights.some(l => l.r0 < 3000);
  for (const l of lights) {
    l.cx = l.x; l.cy = l.y; l.cz = l.z; l.fill = false;
    if (lamps) l.cast = l.r0 < 3000;
    else { l.cast = l.x > x0 + 300 && l.x < x1 - 300 && l.z > z0 + 300 && l.z < z1 - 300; l.cy = Math.max(l.y, y0 + 200); }
  }
  if (lights.length && !lights.some(l => l.cast) && window.ENV_FILL_CAST !== false) {
    const l = lights.reduce((a, b) => (b.I > a.I ? b : a)), cl = (v, a, b) => a > b ? (a + b) / 2 : Math.min(b, Math.max(a, v));
    l.cast = l.fill = true; l.cx = cl(l.x, x0 + 300, x1 - 300); l.cz = cl(l.z, z0 + 300, z1 - 300); l.cy = y0 + 200;
  }
}

// lights reaching a point: contribution at the point (no normal term), strongest first
function envLightsAt(x, y, z) {
  const F = ENVL.fit; if (!F) return [];
  // Fixtures only: the fitted lights fall in two groups (12 rooms surveyed 2026-10-02): lamps with a falloff radius of
  // 150-700 (now and then up to ~2500) and broad fills of 3800-31000, often placed outside the room (the church's at
  // x 4200, past its wall at 3500). A fill says how bright the area is, not where light comes from, so it casts no
  // directed shadow (it drew every church shadow toward the left wall, away from a point outside). Also only lamps
  // 300 units or more above the point (the waist, y - 300): one at or below it casts nothing downward. A room with no
  // fixture casts from its fills inside the room instead (envLightCasters).
  return F.lights.filter(l => l.cast && l.cy < y - 300).map(l => { const d = Math.hypot(l.cx - x, l.cy - y, l.cz - z); return {l, w: l.I / (1 + (d / l.r0) ** 2), d}; })
                 .sort((a, b) => b.w - a.w);
}

// A fixed point-light count (2026-11-25, user: 8/0BF and 8/124 "loading pretty long ... with a sound skip or hiccups").
// three.js r128 keys every material's shader program on the scene's count of visible point lights, so any light that
// comes or goes (8/124's three lamps here, the muzzle flash, an enemy's shot flash, a lit candle) recompiled every room
// and actor material at once: entering 8/124 linked 26 programs, 950 ms in getProgramInfoLog, the main thread blocked
// and the audio relay (worker pcm -> AudioWorklet) ran dry. Before each render of the scene, unlit zero-intensity point
// lights pad the visible ones up to LPAD.n (8: three room lamps, the muzzle flash, four enemy shot flashes), so the count, and with it every program, stays the same. A light at
// intensity 0 adds exactly 0 (its colour x 0), so the picture is unchanged; only Lambert's per-vertex loop sees them.
// More than LPAD.n real lights still work (the count then grows; LPAD.over records it). ?lpad=0 = the old behaviour (A/B).
const LPAD = {n: 8, pool: [], over: 0, on: !/[?&]lpad=0/.test(location.search)};
function lpadCount(o, cam) {
  let n = 0; if (!o.visible) return 0;
  if (o.isPointLight && o.layers.test(cam.layers) && !LPAD.pool.includes(o)) n++;
  for (const c of o.children) n += lpadCount(c, cam);
  return n;
}
if (typeof scene !== 'undefined' && LPAD.on) {
  for (let i = 0; i < LPAD.n; i++) { const p = new THREE.PointLight(0x000000, 0, 1, 1); p.layers.enableAll(); p.name = 'lpad'; LPAD.pool.push(p); scene.add(p); }
  const _obr = scene.onBeforeRender;
  scene.onBeforeRender = function (r, sc, cam) {
    if (_obr) _obr.apply(this, arguments);
    const n = lpadCount(scene, cam); if (n > LPAD.n) LPAD.over = Math.max(LPAD.over, n);
    for (let i = 0; i < LPAD.n; i++) { const p = LPAD.pool[i]; p.intensity = 0; p.visible = i < LPAD.n - n; }
  };
}
// the load cache keys on these functions' own source (loadcache.js lcSrc), not on whatever the global names hold later (a wrapper)
const ENVLIGHTFIT_SELF = envLightFit;
const ENVLIGHTSHAPE_SELF = envLightShape;
