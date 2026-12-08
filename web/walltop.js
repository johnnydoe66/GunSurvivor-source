// NOT THE GAME (option wallTop, 7/12A Street Area). User 2026-11-16: the buildings stopped in a hard line against
// the black sky. A first pass carried every wall 6000 units up into the dark; the user then (2026-11-17) said "revert
// the changes and extend just a bit adding building roof trim as Entrepot building should be original height and
// Hospital and Library are both 2 storey buildings". So now: per building (tile -> roof), the wall goes up 'up' units
// in one row of its own texture (mirrored about the old top, so the picture meets itself) and colour, and a roof trim
// (coping) runs along the new top: a strip th high, standing out 'out' over the street and reaching 'back' over the
// roof, its ends run past the edge by 'out' so corners close. Trim faces: front, underside, top, back = 8 triangles
// per edge, in the wall's own texture (a band of its top) and colour, the underside darker. The room's top edges are
// the upright triangles with two corners on the top and no face continuing above.
// Drawn texel x colour / 0x80 (the room's measured rule) in the game's 5-bit steps. Off = exactly the game.
const WT = {
  rooms: {
    // tiles: {wall tile: [the highest top (game y) that counts as its roof line, up]}; lamps, signs and lower ledges are
    // other tiles or lower tops. 0/1/14 Entrepot brick row (z 3000): original height; 9 hospital (z -3000) and 4/25 the
    // library (x -19000), two storeys: a parapet. inside = a street point (x, z): the trim stands out towards it.
    // A tile's value is [highest top, up] (every top edge at or above it) or a list of [exact top, up, borrow tile]:
    // the library (user 2026-11-17: "revert it to its original state, but with extended top floor and the trim on the
    // roof, as well as the properly trimmed central entrance section"): only its roof line (-8000) rises (a little,
    // 300), the windows that reach the roof get their parapet in the plain stone of tile 4 (not the window picture
    // mirrored up), the entrance block (front tile 5 + sides, top -5000) gets a trim and no rise; window heads and
    // lower ledges get nothing.
    // 7/0 alley end wall (user 2026-11-24: "extend the wall up, darkened so that ceiling height and building roof trim are
    // realistic", then "not one square": the whole facade). The z 6000 facade x -10500..9500 (tiles 44/47, every top at
    // -6000; the door wall is its x 6500..9500 part) and its right return (x 9500, z 6000..9000) rise 2000 in mirrored rows,
    // fading to R.dim colour at the top, with a dark coping. R.box keeps it off other -6000 walls (z 2000 facade, x -10500).
    // 2026-11-24 (user: "add roof trims", the L of tile 29 brick marked): the z 2000 facade x -10500..6500 and the x 6500
    // wall z 2000..-10500 (top -6000) get the trim only, no rise. box is a list: a top edge counts inside any of them.
    ROOM_7_000: {tiles: {44: [[-6000, 2000]], 47: [[-6000, 2000]], 29: [[-6000, 0]]}, box: [[-10500, 9500, 6000, 9000], [-10500, 6500, -10500, 2000]], dim: 0.45, trim: {th: 160, out: 110, back: 260}, inside: [8218, -8808]},
    // 7/1A9 brick wall (user 2026-11-24: "create a trim here, take into account broken gap in the wall"): the wall exists
    // only with the wallFix rebuild (wallfix.js; its gap fill and top are added faces), so these are explicit runs
    // (segs) built only while wallFix is on. Top y -9000; the wall is 360 thick behind its face (z -6499 -> -6859; the
    // side return x -4500 -> -4140), so back 470 covers the thickness + the same overhang as the front. Front x -4500 ..
    // 8395 (where wallFix's own thickness strip stops), side return z -6499 .. -19000 (sideFill + sideExt), and past the
    // breach the panel top x 9595 .. 14425: the wall top points at least WF breach (600) from the hole outline, where
    // no brick can break (measured on WF_CFG.hole; the outline crosses the top at x 8995 and 16500).
    // 12/12 Hospital B1F (user 2026-11-24 "add ceiling here"): the walls (tile 22) and the elevator-side bulkhead (tiles
    // 3, 4), all topping out at y -3000, rise 232 to the ceiling pipefx.js lays at -3232 (over the lamp housings, -3231).
    // gate: built only while that option (pipeFx) is on too.
    ROOM_C_3E0: {tiles: {22: [[-3000, 232]], 3: [[-3000, 232]], 4: [[-3000, 232]]}, gate: 'pfRaiseOn'},   // off since 2026-11-24: the ceiling moved down to -3000 (pipefx.js pfRaiseOn)
    ROOM_7_1A9: {tiles: {}, need: 'wfOn', trim: {th: 160, out: 110, back: 470},
                 segs: [{p: [[-4500, -6499], [8395, -6499]], y: -9000, out: [0, 1], tile: 10, k: 0.06, ov: [110, 0]},   // flush at the breach
                        {p: [[-4500, -6499], [-4500, -19000]], y: -9000, out: [-1, 0], tile: 10, k: 0.06},
                        {p: [[9595, -6499], [14425, -6499]], y: -9000, out: [0, 1], tile: 10, k: 0.06, ov: [0, 0]}]},
    ROOM_7_12A: {tiles: {0: [-5000, 0], 1: [-5000, 0], 14: [-5000, 0], 9: [-5000, 450],
                         4: [[-8000, 1200], [-5000, 0]], 25: [[-8000, 1200, 4]], 5: [[-5000, 0]]},
                 trim: {th: 160, out: 110, back: 260}, inside: [0, 0], medOf: {14: 0},
                 // the hospital's east corner (user 2026-11-29, screenshot 191: "fade out this corner, it pops out against dark
                 // trim"): its side wall (x 11500, z -6000..-3000) fades like the town blocks beside it (nearroom.js blocks.fade:
                 // from y -3550 to black at the top -6450, the rise included), and the street front (z -3000) the same, ramping
                 // in over x 10000..11500 so it carries round the corner. need: with the blocks (nearRooms) only.
                 fadeOv: {need: 'nrOn', list: [
                   {plane: ['x', 11500], out: 1, h: [-6000, -3000], y0: -3550, y1: -6450, k: 0.4},
                   {plane: ['z', -3000], out: 1, h: [10000, 11500], ramp: [10000, 11500], y0: -3550, y1: -6450, k: 0.4}]},
                 // the slot front fill (x -7500..-7000, top -6000) had no coping, so the garage's trim stopped 500 short of the
                 // hospital block (user 2026-11-24 "extend the trim to connect with the wall"): a run over the fill, joined
                 // to the garage's at -7500, flush against the block at -7000. k = the face colour 127/128.
                 segs: [{p: [[-7500, 3000], [-7000, 3000]], y: -6000, out: [0, -1], tile: 0, k: 127 / 128, ov: [110, 0]},
                        // 2026-11-29: the hospital side's coping (x 11500, z -3000..-6000, -6450) run on along the town blocks
                        // nearroom.js raises to the same top (user: "rework the trim to be on top of the evened wall");
                        // need: only with nearRooms on. k = the faded wall top's colour (fade.to 0.08 / tile 9 median)
                        {p: [[11500, -6000], [11500, -31000]], y: -6450, out: [1, 0], tile: 9, k: 0.2, need: 'nrOn', like: 'set'}],   // k 0.06 -> 0.2 (user 2026-11-29 "make the trim 20% brighter": at 0.06 it drew 0,0,0, and x1.2 still rounds to 0 in the 5-bit step; 0.2 = the first steps that show)   // user 2026-11-29 "the trim should be dark": near-black k 0.06 (as 7/1A9), and the hospital side coping it continues takes the same (like 'set'; like: true = copy the hospital's 0.074 instead)
                 // wall thickness (user 2026-11-17): the garage block's side (x -7500) and the porch's left wall (x -7000)
                 // leave a 500 slot with no front and no wall under the canopy, so the street looked into the void.
                 // Each fill copies a rectangle of a source wall plane (its own texture + vertex colour, cut at the
                 // source's triangle edges) onto a new place: src plane x = -7500, u = game z, rect u0..u1 x y0..y1;
                 // dest point = at + dir * (u - u0).
                 fills: [
                   {plane: ['z', 3000], u: [-8000, -7500], y: [0, -6000], at: [-7000, 3000], dir: [-1, 0], tiles: [0]},   // slot front: the garage front's own last 500 (tile 0), mirrored about x -7500 so texture + colour run on seamlessly (user 2026-11-17)
                   {plane: ['x', -7500], u: [3000, 5000], y: [-500, -3500], at: [-7000, 3000], dir: [0, 1]},   // porch left wall, under the canopy
                 ],
                 // room faces the fills box in (user 2026-11-24, a vertical line between the garage block and the hospital):
                 // the garage's side wall x -7500, z 3000..4104 stands edge-on behind the slot front fill and won the depth
                 // tie on the facade's edge pixels (147 -> 125). The PSX draws it first by OT and covers it; here it is
                 // dropped while the option is on (wtHide; put back by wtClear). plane: [axis, value], ranges in game units.
                 hide: [{plane: ['x', -7500], z: [3000, 4104], y: [-6000, -1500]}],
                 // upper-floor windows (user 2026-11-17: "add windows on top floor", then "the upper row ... at the same depth
                 // as the bottom row"): each lower window's recess (glass tile 13 at z 3250 + four tile-1 reveals, z 3000..3250)
                 // copied dy up, into an opening cut in the wall. The game's own upper window (x 8500..10500) is flat on the
                 // wall; it gets the same recess over it.
                 recess: {y: [-1250, -2750], z: [3000, 3250], tiles: [1, 13], dy: -3500, xs: [[-2500, -1500], [2500, 4500], [8500, 10500]]},
                 // wall-foot dirt (user 2026-11-17: "a subtle layer to mark how the transition to the pavement blends with the
                 // wall"): every upright face standing on y 0 gets a band h up the wall and w out over the ground, darkest in
                 // the corner, broken up by noise, its top edge wandering; open ends fade over 'fade'. a = strongest alpha.
                 grime: {h: 520, w: 300, a: 0.8, fade: 250, skip: [11, 13], minH: 600},
                 // the library's flat windows (tile 25 on the x -19000 front) sunk into the wall like the hospital's:
                 // the window moved 'depth' in, four reveals in the wall tile's flat colour, an opening cut in front
                 sink: [{plane: ['x', -19000], tiles: [25], depth: 250, wall: 4}]},
  },
  grp: null, sig: '', stat: null,
};
function wtOn() { const e = document.getElementById('wallTop'); return !e || e.checked; }
function wtUv(A, t, u, v) {
  const AP = A.packed;
  if (AP && typeof roUv === 'function') { const a = roUv(AP, t, u, v); return [a[0] - 0.5 / AP.S, a[1] - 0.5 / AP.S]; }
  const cols = A.w / 256;
  return [((t % cols) * 256 + u) / A.w, (Math.floor(t / cols) * 256 + v) / A.h];
}
// solve uv = alpha*s + beta*y + gamma through three (s, y, uv) points
function wtAffine(p) {
  const [a, b, c] = p, d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
  if (Math.abs(d) < 1e-6) return null;
  const f = k => { const ab = b[2 + k] - a[2 + k], ac = c[2 + k] - a[2 + k];
    const al = (ab * (c[1] - a[1]) - ac * (b[1] - a[1])) / d, be = (ac * (b[0] - a[0]) - ab * (c[0] - a[0])) / d;
    return [al, be, a[2 + k] - al * a[0] - be * a[1]]; };
  return [f(0), f(1)];
}
// per channel median (0..1) of the opaque texels over a triangle's uv (66 samples)
function wtMedian(img, A, tile, ts) {
  const ch = [[], [], []];
  for (const t of ts) for (let a = 0; a <= 10; a++) for (let b = 0; b <= 10 - a; b++) {
    const w0 = a / 10, w1 = b / 10, w2 = 1 - w0 - w1;
    const uv = wtUv(A, tile, w0 * t[0][9] + w1 * t[1][9] + w2 * t[2][9], w0 * t[0][10] + w1 * t[1][10] + w2 * t[2][10]);
    const x = Math.min(img.width - 1, Math.floor(uv[0] * img.width)), y = Math.min(img.height - 1, Math.floor(uv[1] * img.height));
    const k = (y * img.width + x) * 4; if (img.data[k + 3] < 128) continue;
    for (let i = 0; i < 3; i++) ch[i].push(img.data[k + i] / 255);
  }
  return ch.map(v => { if (!v.length) return 0.5; v.sort((p, q) => p - q); return v[v.length >> 1]; });
}
function wtBuild(id) {
  const R = WT.rooms[id], C = cur.d.corners, A = cur.d.atlas; if (!R || !C || !A) return null;
  let rm = null; scene.traverse(o => { if (!rm && o.isMesh && o.geometry.attributes.otb && o.material.map) rm = o; });
  if (!rm) return null;
  const img = rm.material.map.image;
  const tris = []; for (let i = 0; i + 2 < C.length; i += 3) tris.push([C[i], C[i + 1], C[i + 2]]);
  const key = c => Math.round(c[0]) + ',' + Math.round(c[2]) + ',' + Math.round(c[1]);
  // every edge, and the lowest y (highest point) of the triangles on it
  const edgeTop = new Map();
  for (const t of tris) for (let k = 0; k < 3; k++) {
    const a = t[k], b = t[(k + 1) % 3], c = t[(k + 2) % 3], e = [key(a), key(b)].sort().join('|');
    edgeTop.set(e, Math.min(edgeTop.has(e) ? edgeTop.get(e) : 1e9, c[1]));
  }
  const P = [], U = [], Cl = []; let faces = 0;
  // per vertex: the game coord (submesh) of the face it was made from, for the viewer's submesh wash
  const Pc = [], pad = k => { while (Pc.length * 3 < P.length) Pc.push(k); };
  const TR = [];   // trims, built after all faces so their joints can be resolved (wtTrims)
  const T = R.trim, tileMed = {};
  for (const t of tris) {
    const top = Math.min(t[0][1], t[1][1], t[2][1]), ce = R.tiles[t[0][8]]; if (!ce) continue;
    const cf = typeof ce[0] === 'number' ? (top <= ce[0] ? ce : null) : ce.find(e => Math.abs(top - e[0]) < 5); if (!cf) continue;
    const up = t.filter(c => Math.abs(c[1] - top) < 1), lo = t.filter(c => Math.abs(c[1] - top) >= 1);
    if (up.length !== 2 || lo.length !== 1) continue;
    if (R.box && !(typeof R.box[0] === 'number' ? [R.box] : R.box).some(B => up.every(q => q[0] >= B[0] - 1 && q[0] <= B[1] + 1 && q[2] >= B[2] - 1 && q[2] <= B[3] + 1))) continue;   // R.box: x0, x1, z0, z1 (top corners), or a list of them
    const [a, b] = up, c = lo[0], H = c[1] - top;
    const dx = b[0] - a[0], dz = b[2] - a[2], L = Math.hypot(dx, dz); if (L < 50 || H < 200) continue;
    // upright: the third corner sits on the edge's vertical plane
    const off = Math.abs((c[0] - a[0]) * dz - (c[2] - a[2]) * dx) / L; if (off > H * 0.1) continue;
    if (edgeTop.get([key(a), key(b)].sort().join('|')) < top - 1) continue;   // a face continues above this edge
    const s = q => ((q[0] - a[0]) * dx + (q[2] - a[2]) * dz) / L;
    const M = wtAffine([a, b, c].map(q => [s(q), q[1], q[9], q[10]])); if (!M) continue;
    const uvAt = (sv, yv) => [M[0][0] * sv + M[0][1] * yv + M[0][2], M[1][0] * sv + M[1][1] * yv + M[1][2]];
    const tile = a[8], ux = dx / L, uz = dz / L;
    // outward normal (game x, z) from the face's own winding ((b-a)x(c-a) points out of the building in this room's
    // data, measured: hospital fronts -z/+z, recess sides +-x, floor -y). A "towards the street centre" rule put the
    // entrance block's side trims inside its walls (user 2026-11-17: "trims inside the wall, not on its perimeter").
    let nx, nz; { const t0 = t[0], t1 = t[1], t2 = t[2], u1 = [t1[0] - t0[0], t1[1] - t0[1], t1[2] - t0[2]], u2 = [t2[0] - t0[0], t2[1] - t0[1], t2[2] - t0[2]];
      nx = u1[1] * u2[2] - u1[2] * u2[1]; nz = u1[0] * u2[1] - u1[1] * u2[0]; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l; }
    const colA = [a[11] / 128, a[12] / 128, a[13] / 128], colB = [b[11] / 128, b[12] / 128, b[13] / 128];
    const quad = (V) => { for (const k of [0, 1, 2, 2, 1, 3]) { const v = V[k]; P.push(v[0], -v[1], -v[2]); U.push(...(v[3] === null ? [-1, -1] : wtUv(A, tile, v[3], v[4]))); Cl.push(...v[5]); } };
    // the parapet: one row 'up' high, the face's texture mirrored about the old top
    const rise = cf[1], newTop = top - rise;
    if (rise > 0) {
      const src = d => top + Math.min(d, H);
      let pUv = uvAt, pTile = tile;
      if (cf[2] !== undefined) {   // borrow a roof face of another tile on the same wall plane (plain wall above a window)
        const al = tris.find(q => q[0][8] === cf[2] && Math.abs(Math.min(q[0][1], q[1][1], q[2][1]) - top) < 5 &&
                                  q.every(c => Math.abs((c[0] - a[0]) * nx + (c[2] - a[2]) * nz) < 5));
        if (al) {
          const aTop = al.filter(c => Math.abs(c[1] - top) < 5);
          if (aTop.length === 2) {
            const [a2, b2] = aTop, L2 = Math.hypot(b2[0] - a2[0], b2[2] - a2[2]);
            const s2 = q => ((q[0] - a2[0]) * (b2[0] - a2[0]) + (q[2] - a2[2]) * (b2[2] - a2[2])) / L2;
            const M2 = wtAffine(al.map(q => [s2(q), q[1], q[9], q[10]]));
            if (M2) { pTile = cf[2]; pUv = (sv, yv) => { const v = Math.min(sv, L2); return [M2[0][0] * v + M2[0][1] * yv + M2[0][2], M2[1][0] * v + M2[1][1] * yv + M2[1][2]]; }; }
          }
        }
      }
      // a rise taller than the face goes up in rows of the face's height, the texture mirrored at every row edge
      // (ping-pong), so it never stretches (user 2026-11-24: library "extend the top")
      const rows = H > 1 ? Math.ceil(rise / H - 1e-6) : 1;
      for (let r = 0; r < rows; r++) {
        const d0 = r * H, d1 = Math.min(rise, (r + 1) * H), at = d => top + (r % 2 ? (r + 1) * H - d : d - r * H);
        const V = [];
        for (const [q, d, cl] of [[a, d0, colA], [b, d0, colB], [a, d1, colA], [b, d1, colB]]) {
          const uv = pUv(s(q), rows > 1 ? at(d) : src(d)), f = R.dim ? 1 - (1 - R.dim) * d / rise : 1;   // R.dim: colour at the new top (fades up)
          V.push([q[0], top - d, q[2], uv[0], uv[1], cl.map(v => v * f)]);
        }
        for (const k of [0, 1, 2, 2, 1, 3]) { const v = V[k]; P.push(v[0], -v[1], -v[2]); U.push(...wtUv(A, pTile, v[3], v[4])); Cl.push(...v[5]); }
      }
    }
    // the trim: a strip T.th high round the new top; texture = the band of the face just under its top
    if (T) {
      // one flat colour: the median texel of the face (a sign or a stain at the face's top would otherwise be copied
      // onto the coping: user 2026-11-17, red marks at a 7/12A corner; one face's median still came out pink under the
      // hospital sign) - so the median of all the tile's faces in the room - x the face's colour. Texture only from
      // inside the face was the earlier rule (extrapolated uv read the atlas neighbour); the coping is untextured now.
      // R.medOf: a tile whose own texture is tinted takes another tile's median (7/12A tile 14, the hospital's central
      // block x -7000..-3000: median 115,106,106 put a pink run in the grey 123 coping of the same roof line; user
      // 2026-11-24 "fix the trim pink color")
      const mt = R.medOf && R.medOf[tile] !== undefined ? R.medOf[tile] : tile;
      const med = tileMed[mt] || (tileMed[mt] = wtMedian(img, A, mt, tris.filter(q => q[0][8] === mt)));
      const shade = (k) => [0, 1, 2].map(i => (colA[i] + colB[i]) * 0.5 * k * med[i] * (rise > 0 && R.dim ? R.dim : 1));
      TR.push({A: [a[0], a[2]], ux, uz, nx, nz, L, yT: newTop - T.th, yB: newTop, sh: [1.0, 0.55, 0.85, 0.7].map(shade), k: t[0][3]});
    }
    pad(t[0][3]);
    faces++;
  }
  // explicit trim runs (WT.rooms[].segs): [x, z] points along a wall top at y, out = the air side (game x, z); colour =
  // the tile's median texel x k
  const needOk = n => !n || (typeof window[n] === 'function' && window[n]());
  for (const S of needOk(R.need) ? R.segs || [] : []) {
    if (!needOk(S.need)) continue;   // a run belonging to another option
    // S.like: take the colours of the face trim already built that ends at the run's first point (same top), so a run
    // continuing a face's coping has no brightness step at the joint (user 2026-11-29 "brightness difference in the trim")
    const lk = S.like && TR.find(r => Math.abs(r.yB - S.y) < 1 && [r.A, [r.A[0] + r.ux * r.L, r.A[1] + r.uz * r.L]].some(q => Math.hypot(q[0] - S.p[0][0], q[1] - S.p[0][1]) < 2));
    const med = tileMed[S.tile] || (tileMed[S.tile] = wtMedian(img, A, S.tile, tris.filter(q => q[0][8] === S.tile)));
    for (let i = 0; i + 1 < S.p.length; i++) {
      const [a, b] = [S.p[i], S.p[i + 1]], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      TR.push({A: a, ux: (b[0] - a[0]) / L, uz: (b[1] - a[1]) / L, nx: S.out[0], nz: S.out[1], L, yT: S.y - T.th, yB: S.y,
               sh: lk && S.like !== 'set' ? lk.sh.map(c => c.slice()) : [1.0, 0.55, 0.85, 0.7].map(f => med.map(v => v * S.k * f)), k: S.coord || 0,
               ov: S.ov && [i === 0 ? S.ov[0] : T.out, i + 2 === S.p.length ? S.ov[1] : T.out]});   // ov: end overhangs (0 = flush)
      faces++;
    }
    // like 'set': the other way round, the face coping takes this run's colours (both dark, no step)
    if (lk && S.like === 'set') lk.sh = TR[TR.length - 1].sh.map(c => c.slice());
  }
  if (T) wtTrims(TR, T, P, U, Cl, pad);
  // fills: copies of a source wall's rectangle (see WT.rooms[].fills)
  for (const F of R.fills || []) {
    const ax = F.plane[0] === 'x' ? 0 : 2, ou = ax === 0 ? 2 : 0;               // plane axis, in-plane horizontal axis
    const src = tris.filter(t => t.every(c => Math.abs(c[ax] - F.plane[1]) < 1) && (!F.tiles || F.tiles.includes(t[0][8])));
    const cuts = (lo, hi, k) => { const v = new Set([lo, hi]); for (const t of src) for (const c of t) if (c[k] > Math.min(lo, hi) && c[k] < Math.max(lo, hi)) v.add(Math.round(c[k])); return [...v].sort((p, q) => p - q); };
    const us = cuts(F.u[0], F.u[1], ou), ys = cuts(F.y[0], F.y[1], 1);
    const inTri = (t, u, y) => { const d = (p, q, r) => (q[ou] - p[ou]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[ou] - p[ou]); const P0 = [], m = []; m[ou] = u; m[1] = y;
      const s0 = d(t[0], t[1], m), s1 = d(t[1], t[2], m), s2 = d(t[2], t[0], m); return (s0 >= 0 && s1 >= 0 && s2 >= 0) || (s0 <= 0 && s1 <= 0 && s2 <= 0); };
    for (let i = 0; i + 1 < us.length; i++) for (let j = 0; j + 1 < ys.length; j++) {
      const um = (us[i] + us[i + 1]) / 2, ym = (ys[j] + ys[j + 1]) / 2, t = src.find(q => inTri(q, um, ym)); if (!t) continue;
      const M = wtAffine(t.map(c => [c[ou], c[1], c[9], c[10]])); if (!M) continue;
      const K = [11, 12, 13].map(k => wtAffine(t.map(c => [c[ou], c[1], c[k] / 128, 0])));        // vertex colour, linear over the triangle
      const V = [[us[i], ys[j]], [us[i + 1], ys[j]], [us[i], ys[j + 1]], [us[i + 1], ys[j + 1]]].map(([u, y]) => {
        const w = (u - F.u[0]) * (F.k || 1);
        return [F.at[0] + F.dir[0] * w, y, F.at[1] + F.dir[1] * w, M[0][0] * u + M[0][1] * y + M[0][2], M[1][0] * u + M[1][1] * y + M[1][2],
                K.map(k => k ? k[0][0] * u + k[0][1] * y + k[0][2] : 1)];
      });
      for (const k of [0, 1, 2, 2, 1, 3]) { const v = V[k]; P.push(v[0], -v[1], -v[2]); U.push(...wtUv(A, t[0][8], v[3], v[4])); Cl.push(...v[5]); }
      pad(t[0][3]);
      faces++;
    }
  }
  if (!P.length) return null;
  const otMin = (() => { const a = rm.geometry.attributes.otb.array; let mn = 1e9; for (const v of a) mn = Math.min(mn, v); return mn; })();
  const m = wtMesh(P, U, Cl, rm, otMin, Pc); m.userData.wtMain = 1;
  WT.stat = {faces, tris: P.length / 9};
  const grp = new THREE.Group(); grp.add(m); grp.userData.notTheGame = 'walltop';
  wtHide(R);
  if (R.grime) { const gm = wtGrime(R.grime, tris, otMin); if (gm) grp.add(gm); }
  if (R.fadeOv && needOk(R.fadeOv.need)) grp.add(wtFadeOv(R.fadeOv.list, otMin));
  if (!R.recess && !R.sink) return grp;
  // recessed upper windows: copies of the lower windows' recess geometry, moved dy
  const W = R.recess || {xs: []}, P2 = [], U2 = [], C2 = [], H = [];
  // CS2: the game corner each recess vertex copies (null = our reveal quads), so the glass reflections (glassrefl.js
  // GLASS_PAINT) can treat the copied window glass like the room's own; WT.glassCover: the openings, in game units,
  // so the room's window faces they hide get no reflection of their own (user 2026-11-29 "add reflections to windows")
  const CS2 = []; WT.glassCover = [];
  // the last 6 positions in H = one opening quad: wind it so it faces nS (scene space, out of the building). The
  // openings are drawn front side only, like the room's walls: seen from behind the wall (camera inside or past the
  // building, the wall itself culled) they must not cut windows into whatever is behind (user 2026-11-17: hospital
  // windows drawn over the club's brick, library windows the same).
  const faceOut = nS => {
    const o = H.length - 18, v = i => [H[o + i * 3], H[o + i * 3 + 1], H[o + i * 3 + 2]];
    const a = v(0), b = v(1), c = v(2), u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    if (n[0] * nS[0] + n[1] * nS[1] + n[2] * nS[2] >= 0) return;
    for (const t of [0, 3]) for (let k = 0; k < 3; k++) { const i1 = o + (t + 1) * 3 + k, i2 = o + (t + 2) * 3 + k; const q = H[i1]; H[i1] = H[i2]; H[i2] = q; }
  };
  const inR = (v, r) => v >= Math.min(...r) - 1 && v <= Math.max(...r) + 1;
  const segs = [];   // one entry per window: its slice of H (opening) and of P2/U2/C2 (recess)
  for (const [x0, x1] of W.xs) {
    const sg = {h: H.length, p: P2.length, u: U2.length}; segs.push(sg);
    for (const t of tris) {
      if (!W.tiles.includes(t[0][8]) || !t.every(c => inR(c[0], [x0, x1]) && inR(c[1], W.y) && inR(c[2], W.z))) continue;
      for (const c of t) { P2.push(c[0], -(c[1] + W.dy), -c[2]); U2.push(...wtUv(A, c[8], c[9], c[10])); C2.push(c[11] / 128, c[12] / 128, c[13] / 128); CS2.push(c); }
    }
    // the opening: a quad on the wall face, 3 units proud (the room is drawn at the same pull)
    const ya = W.y[0] + W.dy, yb = W.y[1] + W.dy, z = W.z[0] - 3;
    WT.glassCover.push({ax: 2, v: W.z[0], u: [x0, x1], y: [ya, yb]});
    for (const [x, y] of [[x0, ya], [x1, ya], [x0, yb], [x0, yb], [x1, ya], [x1, yb]]) H.push(x, -y, -z);
    faceOut([0, 0, -Math.sign(W.z[0] - W.z[1])]);   // game outward = towards W.z[0] (the wall face); scene z = -game z
    Object.assign(sg, {h1: H.length, p1: P2.length, u1: U2.length});
  }
  // sunk flat windows
  for (const K of R.sink || []) {
    const ax = K.plane[0] === 'x' ? 0 : 2, ou = 2 - ax;
    const win = tris.filter(t => K.tiles.includes(t[0][8]) && t.every(c => Math.abs(c[ax] - K.plane[1]) < 1));
    // windows = clusters of touching triangles (bbox in u, y)
    const bb = t => [Math.min(...t.map(c => c[ou])), Math.max(...t.map(c => c[ou])), Math.min(...t.map(c => c[1])), Math.max(...t.map(c => c[1]))];
    const cl = [];
    for (const t of win) {
      const b = bb(t), hit = cl.filter(c => b[0] <= c.b[1] + 5 && b[1] >= c.b[0] - 5 && b[2] <= c.b[3] + 5 && b[3] >= c.b[2] - 5);
      const c = {b, t: [t]};
      for (const h of hit) { c.t.push(...h.t); c.b = [Math.min(c.b[0], h.b[0]), Math.max(c.b[1], h.b[1]), Math.min(c.b[2], h.b[2]), Math.max(c.b[3], h.b[3])]; cl.splice(cl.indexOf(h), 1); }
      cl.push(c);
    }
    const wmed = tileMed[K.wall] || (tileMed[K.wall] = wtMedian(img, A, K.wall, tris.filter(q => q[0][8] === K.wall)));
    for (const c of cl) {
      const sg = {h: H.length, p: P2.length, u: U2.length}; segs.push(sg);
      const t0 = c.t[0], u1 = [0, 1, 2].map(i => t0[1][i] - t0[0][i]), u2 = [0, 1, 2].map(i => t0[2][i] - t0[0][i]);
      let n = [u1[1] * u2[2] - u1[2] * u2[1], u1[2] * u2[0] - u1[0] * u2[2], u1[0] * u2[1] - u1[1] * u2[0]]; const nl = Math.hypot(...n); n = n.map(q => q / nl);
      const dep = [-n[0] * K.depth, 0, -n[2] * K.depth];
      for (const t of c.t) for (const v of t) { P2.push(v[0] + dep[0], -v[1], -(v[2] + dep[2])); U2.push(...wtUv(A, v[8], v[9], v[10])); C2.push(v[11] / 128, v[12] / 128, v[13] / 128); CS2.push(v); }
      WT.glassCover.push({ax, v: K.plane[1], u: [c.b[0], c.b[1]], y: [c.b[2], c.b[3]]});
      const avg = [11, 12, 13].map(i => c.t.reduce((s1, t) => s1 + t.reduce((s2, v) => s2 + v[i], 0), 0) / (c.t.length * 3 * 128));
      const pt = (u, y, d) => { const q = [0, y, 0]; q[ax] = K.plane[1] + n[ax] * d; q[ou] = u; return q; };
      const [u0, u1b, y0, y1] = c.b, D = -K.depth;
      const rev = (A4, k) => { const col = [0, 1, 2].map(i => avg[i] * wmed[i] * k);
        for (const j of [0, 1, 2, 2, 1, 3]) { const q = A4[j]; P2.push(q[0], -q[1], -q[2]); U2.push(-1, -1); C2.push(...col); CS2.push(null); } };
      rev([pt(u0, y0, 0), pt(u1b, y0, 0), pt(u0, y0, D), pt(u1b, y0, D)], 0.55);   // head (top, y0 = highest)
      rev([pt(u0, y1, 0), pt(u1b, y1, 0), pt(u0, y1, D), pt(u1b, y1, D)], 0.95);   // sill
      rev([pt(u0, y0, 0), pt(u0, y1, 0), pt(u0, y0, D), pt(u0, y1, D)], 0.75);     // sides
      rev([pt(u1b, y0, 0), pt(u1b, y1, 0), pt(u1b, y0, D), pt(u1b, y1, D)], 0.75);
      const h = (u, y) => pt(u, y, 3);
      for (const q of [h(u0, y0), h(u1b, y0), h(u0, y1), h(u0, y1), h(u1b, y0), h(u1b, y1)]) H.push(q[0], -q[1], -q[2]);
      faceOut([n[0], -n[1], -n[2]]);
      Object.assign(sg, {h1: H.length, p1: P2.length, u1: U2.length});
    }
    WT.stat.sunk = (WT.stat.sunk || 0) + cl.length;
  }
  if (!P2.length) return grp;
  // Per window, in its own run of render orders: 1) mark (stencil bit 0x80, free: the room uses 1/2/6) where its
  // opening is the front surface (front side only); 2) there, reset the depth to far; 3) draw that window's recess only
  // there, depth-tested normally; 4) clear the bit. One shared bit for all windows let a window's recess draw inside
  // another window's opening (a library opening seen through the open back of the hospital showed a hospital window
  // floating in the air): user 2026-11-17 "fix the drawing order of the windows".
  const SB = 0x80;
  const hole = (Hs, pass, ro) => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Hs), 3));
    const M = new THREE.ShaderMaterial({uniforms: {uPull: {value: 0}}, side: THREE.FrontSide, colorWrite: false,
      vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
uniform float uPull;
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  mvPosition.xyz -= normalize(mvPosition.xyz) * uPull;
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}`,
      fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  ${pass === 2 ? 'gl_FragDepthEXT = 1.0;' : ''}
  gl_FragColor = vec4(0.0);
}`});
    // userData.otl: catalog_view.js otlSweep re-marks the stencil of every material without it (room/actor OT, write 0
    // with mask 0xFF, Always): that wiped all four passes, so each recess drew unmasked and showed from behind its wall
    M.userData.otl = 1;
    M.stencilWrite = true; M.stencilWriteMask = SB; M.stencilRef = SB;
    if (pass === 1) { M.depthWrite = false; M.stencilFunc = THREE.AlwaysStencilFunc; M.stencilZPass = THREE.ReplaceStencilOp; }
    else if (pass === 2) { M.depthFunc = THREE.AlwaysDepth; M.depthWrite = true; M.stencilWriteMask = 0; M.stencilFunc = THREE.EqualStencilFunc; M.stencilFuncMask = SB; }
    else { M.depthTest = false; M.depthWrite = false; M.side = THREE.DoubleSide; M.stencilFunc = THREE.EqualStencilFunc; M.stencilFuncMask = SB;
           M.stencilZPass = THREE.ZeroStencilOp; }   // pass 4: clear the bit wherever this window set it
    const o = new THREE.Mesh(g, M); o.renderOrder = ro; o.frustumCulled = false; o.userData.otMin = otMin; return o;
  };
  segs.forEach((sg, i) => {
    if (sg.p1 === sg.p || sg.h1 === sg.h) return;
    const Hs = H.slice(sg.h, sg.h1), ro = 20 + i * 4;
    grp.add(hole(Hs, 1, ro), hole(Hs, 2, ro + 1));
    const r = wtMesh(P2.slice(sg.p, sg.p1), U2.slice(sg.u, sg.u1), C2.slice(sg.p, sg.p1), rm, otMin); r.renderOrder = ro + 2;
    r.material.userData.otl = 1;
    r.material.stencilWrite = true; r.material.stencilWriteMask = 0; r.material.stencilRef = SB;
    r.material.stencilFunc = THREE.EqualStencilFunc; r.material.stencilFuncMask = SB;
    // for glassrefl.js (glrSetup takes WT.glass as extra glass meshes): the copied corners, the atlas uv under the name
    // its materials read, and the room's OT pull as otb (otShader), so the reflection sits on this recess in depth
    const cs = CS2.slice(sg.p / 3, sg.p1 / 3).map(c => c || WT_NOGLASS);
    r.geometry.setAttribute('uv', r.geometry.attributes.wUv);
    r.geometry.setAttribute('otb', new THREE.BufferAttribute(new Float32Array(cs.length).fill(otMin), 1));
    Object.assign(r.userData, {cs, tex: 1, bl: 'o', glrW: 1});
    WT.glass.push(r);
    grp.add(r, hole(Hs, 4, ro + 3));
  });
  WT.stat.windows = segs.length;
  WT.stat.recessTris = P2.length / 9;
  return grp;
}
// wall-foot dirt: one strip per wall bottom edge (wall row, corner row, ground row), alpha-blended dark tone x the wall's
// own vertex colour, so it is lit like the wall it sits on
// The copings as boxes with proper joints (user 2026-11-24, 7/0: "you can't just overlay two boxes at 90 degrees").
// Each trim = a strip along its face's top edge, from -T.back (inside) to +T.out (outside), T.th high, overhanging
// each end by T.out. Joints: collinear neighbours (same line, same side) butt at the shared corner with no overhang;
// at a right-angle corner the strip of the longer run (its collinear chain) keeps its front and overhang, and the
// shorter one is cut back to the longer strip's face (its back or front plane, whichever side it comes from), so the
// two never pass through each other. Ends left free get a cap.
function wtTrims(TR, T, P, U, Cl, pad) {
  const pt = (r, sv) => [r.A[0] + r.ux * sv, r.A[1] + r.uz * sv];
  const same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 2;
  for (const r of TR) { r.B = pt(r, r.L); r.e = (r.ov || [T.out, T.out]).slice(); r.cap = [true, true]; r.par = r; }
  const root = r => r.par === r ? r : (r.par = root(r.par));
  for (let i = 0; i < TR.length; i++) for (let j = i + 1; j < TR.length; j++) {
    const p = TR[i], q = TR[j];
    if (Math.abs(p.yB - q.yB) > 1 || Math.abs(p.ux * q.ux + p.uz * q.uz) < 0.99 || p.nx * q.nx + p.nz * q.nz < 0.99) continue;
    for (const [ei, P0] of [[0, p.A], [1, p.B]]) for (const [ej, Q0] of [[0, q.A], [1, q.B]]) if (same(P0, Q0)) {
      p.e[ei] = 0; q.e[ej] = 0; p.cap[ei] = false; q.cap[ej] = false; root(p).par = root(q);
    }
  }
  const run = new Map(); for (const r of TR) run.set(root(r), (run.get(root(r)) || 0) + r.L);
  const rank = r => [run.get(root(r)), r.L];
  for (const p of TR) for (const q of TR) {
    if (p === q || Math.abs(p.yB - q.yB) > 1 || Math.abs(p.ux * q.ux + p.uz * q.uz) > 0.1) continue;
    const [rp, rq] = [rank(p), rank(q)];
    if (rp[0] > rq[0] + 1 || (Math.abs(rp[0] - rq[0]) <= 1 && (rp[1] > rq[1] || (rp[1] === rq[1] && TR.indexOf(p) < TR.indexOf(q))))) continue;  // p is the longer: it stays
    for (const [ei, E, O] of [[0, p.A, p.B], [1, p.B, p.A]]) {
      const dx = E[0] - q.A[0], dz = E[1] - q.A[1], sq = dx * q.ux + dz * q.uz, wq = dx * q.nx + dz * q.nz;
      if (Math.abs(wq) > 2 || sq < -2 || sq > q.L + 2) continue;       // this end of p is not on q's edge
      const side = (O[0] - E[0]) * q.nx + (O[1] - E[1]) * q.nz;        // p runs off to q's outside (+) or inside (-)
      p.e[ei] = -(side > 0 ? T.out : T.back); p.cap[ei] = false;
    }
  }
  for (const r of TR) {
    const s0 = -r.e[0], s1 = r.L + r.e[1], yT = r.yT, yB = r.yB;
    const P3 = (sv, w, y) => [r.A[0] + r.ux * sv + r.nx * w, y, r.A[1] + r.uz * sv + r.nz * w];
    const quad = (V, c) => { for (const k of [0, 1, 2, 2, 1, 3]) { const v = V[k]; P.push(v[0], -v[1], -v[2]); U.push(-1, -1); Cl.push(...c); } };
    quad([P3(s0, T.out, yT), P3(s1, T.out, yT), P3(s0, T.out, yB), P3(s1, T.out, yB)], r.sh[0]);      // front
    quad([P3(s0, 0, yB), P3(s1, 0, yB), P3(s0, T.out, yB), P3(s1, T.out, yB)], r.sh[1]);              // underside (outside of the wall)
    quad([P3(s0, -T.back, yT), P3(s1, -T.back, yT), P3(s0, T.out, yT), P3(s1, T.out, yT)], r.sh[2]);  // top
    quad([P3(s0, -T.back, yT), P3(s1, -T.back, yT), P3(s0, -T.back, yB), P3(s1, -T.back, yB)], r.sh[3]); // back
    for (const [on, sv] of [[r.cap[0], s0], [r.cap[1], s1]]) if (on)
      quad([P3(sv, -T.back, yT), P3(sv, T.out, yT), P3(sv, -T.back, yB), P3(sv, T.out, yB)], r.sh[3]);  // end cap
    pad(r.k);
  }
}
function wtGrime(G, tris, otMin) {
  const E = [], ends = new Map(), k = (x, z) => Math.round(x) + ',' + Math.round(z);
  const nrm = t => { const [a, b, c] = t, u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n); return l ? n.map(q => q / l) : null; };
  // walkable faces (normal up = -y in game): the wall foot must rest on one of them, at its own height (street y 0,
  // pavement -250, steps ...)
  const floors = tris.filter(t => { const n = nrm(t); return n && n[1] < -0.9; });
  const onFloor = (x, y, z) => floors.some(t => {
    if (Math.abs(t[0][1] - y) > 3) return false;
    const d = (a, b) => (b[0] - a[0]) * (z - a[2]) - (b[2] - a[2]) * (x - a[0]);
    const s0 = d(t[0], t[1]), s1 = d(t[1], t[2]), s2 = d(t[2], t[0]);
    return (s0 >= 0 && s1 >= 0 && s2 >= 0) || (s0 <= 0 && s1 <= 0 && s2 <= 0); });
  for (const t of tris) {
    if (G.skip.includes(t[0][8])) continue;
    const [a, b, c] = t, u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const nl = Math.hypot(...n); if (!nl) continue;
    n = n.map(q => q / nl); if (Math.abs(n[1]) > 0.1) continue;                          // upright only (normal = game winding, outward)
    const yb = Math.max(a[1], b[1], c[1]), lo = t.filter(q => Math.abs(q[1] - yb) < 2); if (lo.length !== 2) continue;
    if (yb - Math.min(a[1], b[1], c[1]) < G.minH) continue;   // walls only: kerbs and steps (250 high) would carry the band up into the air
    const [p, q] = lo, L = Math.hypot(q[0] - p[0], q[2] - p[2]); if (L < 50) continue;
    const hn = Math.hypot(n[0], n[2]);
    if (!onFloor((p[0] + q[0]) / 2 + n[0] / hn * 40, yb, (p[2] + q[2]) / 2 + n[2] / hn * 40)) continue;   // a floor right outside it
    E.push({p, q, L, nx: n[0] / hn, nz: n[2] / hn});
    for (const e of [p, q]) { const key = k(e[0], e[2]); ends.set(key, (ends.get(key) || 0) + 1); }
  }
  if (!E.length) return null;
  const P = [], D = [], S = [], W = [], F = [], Cl = [];
  for (const e of E) {
    const {p, q, L, nx, nz} = e, ux = (q[0] - p[0]) / L, uz = (q[2] - p[2]) / L;
    const open0 = ends.get(k(p[0], p[2])) < 2, open1 = ends.get(k(q[0], q[2])) < 2, f = Math.min(G.fade, L / 2);
    const st = [0]; if (open0) st.push(f); if (open1) st.push(L - f); st.push(L);
    const col = sv => [11, 12, 13].map(i => (p[i] + (q[i] - p[i]) * sv / L) / 128);
    const fadeAt = sv => (open0 && sv < f - 1 ? 0 : 1) * (open1 && sv > L - f + 1 ? 0 : 1);
    const row = (sv, r) => {   // r 0 wall top, 1 corner, 2 ground edge
      const x = p[0] + ux * sv, z = p[2] + uz * sv;
      const o = r === 2 ? G.w : 3, y = p[1] + (r === 0 ? -G.h : -3);
      return [x + nx * o, y, z + nz * o, r === 1 ? 0 : 1, Math.abs(ux) * x + Math.abs(uz) * z, r === 0 ? 1 : 0, fadeAt(sv), col(sv)];
    };
    for (let i = 0; i + 1 < st.length; i++) for (const [r0, r1] of [[0, 1], [1, 2]]) {
      const V = [row(st[i], r0), row(st[i + 1], r0), row(st[i], r1), row(st[i + 1], r1)];
      // the corner row is the wall side for the upper quad, the ground side for the lower: its W follows the quad
      if (r0 === 0) { V[2][5] = 1; V[3][5] = 1; }
      for (const j of [0, 1, 2, 2, 1, 3]) { const v = V[j]; P.push(v[0], -v[1], -v[2]); D.push(v[3]); S.push(v[4]); W.push(v[5]); F.push(v[6]); Cl.push(...v[7]); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  for (const [nm, a, sz] of [['gD', D, 1], ['gS', S, 1], ['gW', W, 1], ['gF', F, 1], ['gCol', Cl, 3]]) g.setAttribute(nm, new THREE.BufferAttribute(new Float32Array(a), sz));
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: {uPull: {value: 0}, uA: {value: G.a}, uH: {value: G.h}}, side: THREE.DoubleSide, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
attribute float gD, gS, gW, gF; attribute vec3 gCol; uniform float uPull;
varying float vD, vS, vW, vF; varying vec3 vCol;
void main() {
  vD = gD; vS = gS; vW = gW; vF = gF; vCol = gCol;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  mvPosition.xyz -= normalize(mvPosition.xyz) * uPull;
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uA, uH;
varying float vD, vS, vW, vF; varying vec3 vCol;
float h1(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h1(i), h1(i + vec2(1, 0)), f.x), mix(h1(i + vec2(0, 1)), h1(i + vec2(1, 1)), f.x), f.y); }
void main() {
  #include <logdepthbuf_fragment>
  float d = vD * uH;
  float n = vn(vec2(vS, d) / 170.0) * 0.6 + vn(vec2(vS, d) / 55.0) * 0.4;
  float reach = mix(1.0, 0.45 + 0.9 * vn(vec2(vS / 260.0, 3.7)), vW);          // the dirt line wanders up and down the wall
  float k = 1.0 - smoothstep(0.0, reach, vD);
  float a = uA * k * k * (0.45 + 1.1 * n) * vF;
  if (a < 0.004) discard;
  // multiply what is already on screen (lamp light, fog, mood light all kept): white = untouched, at full strength
  // a brown-grey 0.55; an alpha blend towards a dark colour x vertex colour went black on the lamp-lit hospital wall
  // (user 2026-11-17)
  gl_FragColor = vec4(mix(vec3(1.0), vec3(0.58, 0.54, 0.48), clamp(a, 0.0, 1.0)), 1.0);
}`,
  }));
  m.renderOrder = 5; m.frustumCulled = false; m.userData.otMin = otMin; m.userData.notTheGame = 'walltop-grime';
  WT.grimeStat = {edges: E.length, tris: P.length / 9};
  return m;
}
// R.fadeOv (user 2026-11-29, 7/12A hospital corner "fade out this corner, it pops out against dark trim"): a darkening
// laid over a wall (its room faces and our rise alike): one rectangle per entry, 3 units out from the wall plane, that
// multiplies what is drawn by f = 1 - (1 - k) * s * r: s = 0 at y0 rising to 1 at y1 (the top), r = 0 at ramp[0] rising
// to 1 at ramp[1] along the wall (no ramp: 1). plane [axis, value], h = the in-plane horizontal range, out = +1/-1 side.
function wtFadeOv(L, otMin) {
  const P = [], G = [], Q = [];
  for (const F of L) {
    const ax = F.plane[0] === 'x' ? 0 : 2, ou = 2 - ax, rp = F.ramp || [F.h[0] - 1, F.h[0]];
    for (const [hv, y] of [[F.h[0], F.y0], [F.h[1], F.y0], [F.h[0], F.y1], [F.h[0], F.y1], [F.h[1], F.y0], [F.h[1], F.y1]]) {
      const g = [0, y, 0]; g[ax] = F.plane[1] + F.out * 3; g[ou] = hv;
      P.push(g[0], -g[1], -g[2]); G.push(hv, y); Q.push(F.y0, F.y1, rp[0], rp[1], F.k);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('fG', new THREE.BufferAttribute(new Float32Array(G), 2));
  g.setAttribute('fA', new THREE.BufferAttribute(new Float32Array(Q.filter((_, i) => i % 5 < 4)), 4));
  g.setAttribute('fK', new THREE.BufferAttribute(new Float32Array(Q.filter((_, i) => i % 5 === 4)), 1));
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: {uPull: {value: 0}}, side: THREE.DoubleSide, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec2 fG; attribute vec4 fA; attribute float fK; uniform float uPull;
varying vec2 vG; varying vec4 vA; varying float vK;
void main() {
  vG = fG; vA = fA; vK = fK;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  mvPosition.xyz -= normalize(mvPosition.xyz) * uPull;
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
varying vec2 vG; varying vec4 vA; varying float vK;
void main() {
  #include <logdepthbuf_fragment>
  float s = clamp((vA.x - vG.y) / (vA.x - vA.y), 0.0, 1.0), r = clamp((vG.x - vA.z) / (vA.w - vA.z), 0.0, 1.0);
  gl_FragColor = vec4(vec3(1.0 - (1.0 - vK) * s * r), 1.0);
}`,
  }));
  m.renderOrder = 5; m.frustumCulled = false; m.userData.otMin = otMin; m.userData.notTheGame = 'walltop-fade';
  return m;
}
const WT_NOGLASS = [0, 0, 0, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0];   // a corner of our own reveals: tile -1, never glass
function wtMesh(P, U, Cl, rm, otMin, Pc) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  if (Pc) {   // for the viewer overlays (wtTick): submesh colours + the room's OT pull as an otb attribute
    const pc = new Float32Array(Pc.length * 3), col = new THREE.Color();
    Pc.forEach((k, i) => { col.set(typeof PARTCOL !== 'undefined' ? PARTCOL[k % PARTCOL.length] : 0x808080); pc[i * 3] = col.r; pc[i * 3 + 1] = col.g; pc[i * 3 + 2] = col.b; });
    g.userData.pcol = pc; g.setAttribute('otb', new THREE.BufferAttribute(new Float32Array(Pc.length).fill(otMin), 1));
  }
  g.setAttribute('wUv', new THREE.BufferAttribute(new Float32Array(U), 2));
  g.setAttribute('wCol', new THREE.BufferAttribute(new Float32Array(Cl), 3));
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    // uPull: the room is drawn pulled towards the eye by its OT bias (otb x OT_BIAS_UNITS, 2..2.5 x 4 in 7/12A); we take
    // the room's base pull so our pieces sit in the same depth frame (a window 6 units proud was hidden behind the wall)
    uniforms: {map: {value: rm.material.map}, uPull: {value: 0}}, side: THREE.DoubleSide,
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec2 wUv; attribute vec3 wCol; uniform float uPull;
varying vec2 vUv; varying vec3 vCol;
void main() {
  vUv = wUv; vCol = wCol;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  mvPosition.xyz -= normalize(mvPosition.xyz) * uPull;
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D map;
varying vec2 vUv; varying vec3 vCol;
void main() {
  #include <logdepthbuf_fragment>
  vec4 t = vUv.x < 0.0 ? vec4(1.0) : texture2D(map, vUv);
  if (t.a < 0.5) discard;
  gl_FragColor = vec4(floor(t.rgb * vCol * 31.0 + 0.5) / 31.0, 1.0);   // the game's 5-bit colour steps
}`,
  }));
  m.frustumCulled = false; m.userData.notTheGame = 'walltop'; m.userData.otMin = otMin;
  return m;
}
// R.hide: collapse the room triangles lying in a hidden box (all three corners), remembering them for wtClear
function wtHide(R) {
  WT.hid = WT.hid || [];
  if (!R.hide) return;
  const ax = {x: 0, y: 1, z: 2}, inR = (v, r) => v >= Math.min(r[0], r[1]) - 1 && v <= Math.max(r[0], r[1]) + 1;
  const seen = new Set();   // the room's overlay meshes share its attributes: each one once
  scene.traverse(o => {
    if (!o.isMesh || !o.geometry.attributes.otb || o.userData.notTheGame) return;
    // a welded room (mods/roomopt: indexed, corners share vertices): the triangle's index goes to one vertex instead
    const g = o.geometry, p = g.attributes.position, a = p.array, X = g.index, tgt = X || p;
    if (seen.has(tgt)) return; seen.add(tgt);
    const nT = X ? X.count : p.count, vi = j => X ? X.array[j] : j;
    let n = 0;
    for (let t = 0; t + 2 < nT; t += 3) {
      const ok = H => [0, 1, 2].every(k => { const q = vi(t + k) * 3, v = [a[q], a[q + 1], a[q + 2]];
        return Math.abs(v[ax[H.plane[0]]] - H.plane[1]) < 1 && (!H.x || inR(v[0], H.x)) && (!H.y || inR(v[1], H.y)) && (!H.z || inR(v[2], H.z)); });
      if (!R.hide.some(ok)) continue;
      if (X) { WT.hid.push([X, t, [X.array[t], X.array[t + 1], X.array[t + 2]], 1]); X.array[t + 1] = X.array[t + 2] = X.array[t]; }
      else { WT.hid.push([p, t * 3, Array.from(a.slice(t * 3, t * 3 + 9))]); wtFlat(a, t * 3); }
      n++;
    }
    if (n) tgt.needsUpdate = true;
  });
}
const wtFlat = (a, i) => { for (let k = 3; k < 9; k++) a[i + k] = a[i + (k % 3)]; };   // all three corners on the first
// after every room pose (catalog_view.js rewrites the positions from the corners each frame): collapse them again
function wtRepose() {
  for (const [p, i, , ix] of WT.hid || []) if (!ix) { wtFlat(p.array, i); p.needsUpdate = true; }
}
function wtClear() {
  for (const [p, i, v] of WT.hid || []) { p.array.set(v, i); p.needsUpdate = true; }
  WT.hid = []; WT.glass = []; WT.glassCover = [];
  if (!WT.grp) return;
  WT.grp.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  if (WT.grp.parent) WT.grp.parent.remove(WT.grp);
  WT.grp = null;
}
function wtTick() {
  requestAnimationFrame(wtTick);
  if (WT.grp) {   // follow the room's OT-bias switch
    const on = typeof OT_BIAS_UNITS !== 'undefined' && (!document.getElementById('otbias') || document.getElementById('otbias').checked);
    WT.grp.traverse(o => { if (o.isMesh && o.material.uniforms && o.material.uniforms.uPull) o.material.uniforms.uPull.value = on ? o.userData.otMin * OT_BIAS_UNITS : 0; });
    // the viewer's display modes on our own walls too (user 2026-11-24): wireframe (textured lines), wire overlay, submesh wash
    const ck = i => { const e = document.getElementById(i); return !!(e && e.checked); }, wire = ck('wire');
    for (const m of WT.grp.children) if (m.userData.wtMain) {
      m.userData.otb = true; m.userData.both = true;
      if (m.material.wireframe !== wire) m.material.wireframe = wire;
      if (typeof catPartsOverlay === 'function' && m.geometry.userData.pcol) catPartsOverlay(m, ck('parts'));
      if (typeof wireOverlay === 'function') wireOverlay(m, ck('wireov') && !wire);
    }
  }
  const id = typeof cur !== 'undefined' && cur && cur.d && cur.d.id, R0 = wtOn() && id && WT.rooms[id];
  const R = R0 && (!R0.gate || (typeof window[R0.gate] === 'function' && window[R0.gate]()));   // gate: another option it belongs to
  const sig = R ? id + '|' + (cur.d.corners ? cur.d.corners.length : 0) : '';
  if (sig !== WT.sig || (WT.grp && WT.grp.parent !== scene)) {
    wtClear(); WT.sig = sig;
    if (R && typeof scene !== 'undefined') { WT.grp = wtBuild(id); if (WT.grp) scene.add(WT.grp); }
    // the window copies and their cover rectangles changed: the glass masks are rebuilt (glassrefl.js)
    if (typeof glrSetup === 'function' && typeof meshes !== 'undefined') { for (const m of meshes) m.geometry.userData.glr = undefined; try { glrSetup(); } catch (e) { console.warn('glass', e); } }
  }
}
requestAnimationFrame(wtTick);
{
  const e = document.getElementById('wallTop');
  if (e) { try { const v = localStorage.getItem('wallTop'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('wallTop', e.checked ? '1' : '0'); } catch (x) {} }); }
}
