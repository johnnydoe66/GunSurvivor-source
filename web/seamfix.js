// NOT THE GAME (option seamFix "match texture seams", default off; user 2026-11-02: "can you fix misalignments / seams
// here", the 0/0 chapel pews). The rooms' own texturing breaks at many polygon edges: two neighbouring quads cut by the
// modeller from the same texture sample unrelated texel runs, so the grain jumps at the shared edge. Measured on the 0/0
// pew back: the halves meet at x -2029, the left quad samples v 200.5 -> 167.5, the right one v 244.5 -> 189.5 (other
// texels, another scale: 33 against 55 texels over the same 1250 units); the seat and the floor planks the same.
//
// The fix is a seam BLEND: every face keeps its own texels (user: remapping a face to its neighbour's mirrored picture
// lost "the unique pew texturing"). Along a broken edge between Q and a neighbour P of the same texture, Q fades over a
// band into P's texture continued across the edge (the texel of the point's mirror image in P), 50/50 on the edge itself;
// P does the same towards Q, so both sides show the same colour on the edge and no line remains. Beyond the band (0.3 of
// the shallower face's depth from the edge, so every mirror point lies inside P) the face is exactly as the game draws it.
// Data per room load on meta.corners: c.sf = [u, v, w, ref u, ref v] per seam (two per face at most, the biggest jumps),
// texels in the face's tile plus the weight; loadCat makes the sfA / sfB attributes (atlas uv: the original atlas, the
// optimised-rooms mod via P's rect, the HD pack follows), catalog_view.js SEAM_BLEND mixes in the fragment shader.
// A seam is blended only when:
//   * P and Q meet at 95 degrees or flatter (a pillar's corner is blended too, P unfolded about the edge; only the
//     along-edge alignment is limited to one plane), share the edge's two corners exactly, same coord (part) and
//     tile, and their texel boxes overlap (one axis by half of the smaller run): the same picture, not a wall meeting a door;
//   * P's mapping is affine (a quad whose four texels fit one plane map within 0.75 texel);
//   * the texels differ on the edge (either end 1 texel or more apart).
// Off = the room exactly as the game draws it (no attributes: weight 0; the option reloads the room).
const SF = {stats: null, band: 0.3, cross: true};   // band: share of the shallower face's depth from the edge; cross: blend the listed seams between two pictures (SF.crossAt)
// Seams between two different pictures blended only where listed (user 2026-11-02: "apply the fix to wall seam area
// only, not the whole room"; blending all 211 such seams of 0/0 changed the whole room): room id -> edges, each a
// line in game units, both corners on it: x = one of xs (|x| for the mirrored walls), y = y (any y when left out), z within z
// when given, tiles = the two pictures.
SF.crossAt = {ROOM_0_000: [{xs: [3500], y: -3300, tiles: [7, 12]},   // church side walls: plaster over the wall
  {xs: [3500], z: [2000, 4250], tiles: [7, 18]}],   // the walls over the sanctuary doors: any edge between the two plasters (no y: diagonal edges)
  // 9/040 cinema (user 2026-11-25 "fix texture seam blending here"): the booth front (our tile 8, roomfill) against the
  // side walls (tiles 6 / 13, rebuilt in the booth's rows by tools/cinema9040.py), and above the doors tile 5 against tile 10
  ROOM_9_040: [{xs: [3333], z: [-6999, -6999], tiles: [6, 8, 13]}, {xs: [999], z: [-10000, -10000], tiles: [5, 10]}]};
const sfOn = () => { const e = typeof document !== 'undefined' && document.getElementById('seamFix'); return e ? e.checked : false; };

function sfPatch(meta, force, id) {
  if (!force && !sfOn()) return null;
  const C = meta && meta.corners; if (!C || !C.length) return null;
  const nf = C.length / 3, key = c => Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]);
  const vk = [];
  for (let f = 0; f < nf; f++) vk.push([0, 1, 2].map(k => key(C[f * 3 + k])));
  // polygons: a quad's two halves as loadCat pairs them ((v0, v1, v2) then (v2, v1, v3), same tile and flags)
  const polys = [], XL0 = (id && SF.cross && SF.crossAt[id]) || [];
  for (let f = 0; f < nf; f++) {
    const c0 = C[f * 3];
    if (c0[8] < 0 || (c0.rf && !XL0.length)) continue;   // room-fill faces only in rooms with listed seams, and there only on those (rf below)
    const pair = f + 1 < nf && vk[f + 1][0] === vk[f][2] && vk[f + 1][1] === vk[f][1] && vk[f + 1][2] !== vk[f][0] &&
                 C[f * 3 + 3][8] === c0[8] && C[f * 3 + 3][14] === c0[14];
    const cs = pair ? [C[f * 3], C[f * 3 + 1], C[f * 3 + 2], C[f * 3 + 5]] : [C[f * 3], C[f * 3 + 1], C[f * 3 + 2]];
    // every corner array that holds a vertex (a quad's shared corners appear twice): written together
    const refs = {};
    for (let k = 0; k < (pair ? 6 : 3); k++) { const c = C[f * 3 + k]; (refs[key(c)] = refs[key(c)] || []).push(c); }
    polys.push({cs, refs, keys: cs.map(key), t: c0[8], coord: c0[3], rf: !!c0.rf});
    if (pair) f++;
  }
  // plane frame + affine texel map per polygon
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const nrm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  for (const P of polys) {
    const p = P.cs.map(c => [c[0], c[1], c[2]]);
    P.o = p[0]; P.e1 = nrm(sub(p[1], p[0])); P.n = nrm(cross(sub(p[1], p[0]), sub(p[2], p[0]))); P.e2 = cross(P.n, P.e1);
    P.cen = [0, 1, 2].map(i => p.reduce((s, q) => s + q[i], 0) / p.length);
    P.xy = p.map(q => { const d = sub(q, P.o); return [dot(d, P.e1), dot(d, P.e2)]; });
    const ol = P.xy.length === 4 ? [0, 1, 3, 2] : [0, 1, 2];   // outline order, for the area (shoelace)
    P.area = Math.abs(ol.reduce((s, k, i) => { const a = P.xy[k], b = P.xy[ol[(i + 1) % ol.length]]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
    P.uv = {}; P.cs.forEach((c, i) => { P.uv[P.keys[i]] = [c[9], c[10]]; });
    fit(P);
  }
  // least squares uv = a x + b y + c over the polygon's corners (3 or 4), from P.uv (refitted after a remap)
  function fit(P) {
    const xy = P.xy, T = P.keys.map(k => P.uv[k]);
    // least squares uv = a x + b y + c (3 or 4 points)
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], ru = [0, 0, 0], rv = [0, 0, 0];
    xy.forEach((q, i) => { const r = [q[0], q[1], 1]; for (let a = 0; a < 3; a++) { for (let b = 0; b < 3; b++) M[a][b] += r[a] * r[b]; ru[a] += r[a] * T[i][0]; rv[a] += r[a] * T[i][1]; } });
    const det = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const D = det(M);
    if (Math.abs(D) < 1e-9) { P.bad = true; return; }
    const solve = r => [0, 1, 2].map(k => det(M.map((row, i) => row.map((v, j) => j === k ? r[i] : v))) / D);
    P.mu = solve(ru); P.mv = solve(rv);
    P.fit = Math.max(...xy.map((q, i) => Math.hypot(P.mu[0] * q[0] + P.mu[1] * q[1] + P.mu[2] - T[i][0], P.mv[0] * q[0] + P.mv[1] * q[1] + P.mv[2] - T[i][1])));
    P.box = [Math.min(...T.map(c => c[0])), Math.min(...T.map(c => c[1])), Math.max(...T.map(c => c[0])), Math.max(...T.map(c => c[1]))];
  }
  const mapAt = (P, x) => { const d = sub(x, P.o), a = dot(d, P.e1), b = dot(d, P.e2); return [P.mu[0] * a + P.mu[1] * b + P.mu[2], P.mv[0] * a + P.mv[1] * b + P.mv[2]]; };
  // same picture: same tile and the texel boxes overlap, one axis by at least half the smaller run, the other touching
  const ov = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);
  const family = (P, Q) => {
    if (P.t !== Q.t || P.coord !== Q.coord || P.bad || Q.bad) return false;
    const ou = ov(P.box[0], P.box[2], Q.box[0], Q.box[2]), ovv = ov(P.box[1], P.box[3], Q.box[1], Q.box[3]);
    const su = Math.min(P.box[2] - P.box[0], Q.box[2] - Q.box[0]), sv = Math.min(P.box[3] - P.box[1], Q.box[3] - Q.box[1]);
    return (ou >= su * 0.5 && ovv >= -4) || (ovv >= sv * 0.5 && ou >= -4);
  };
  // shared edges (both corners), coincident copies (same corner set) left out
  const E = {};
  polys.forEach((P, i) => { const n = P.keys.length; for (let k = 0; k < n; k++) {
    // quad corner order v0 v1 v2 v3 -> outline v0 v1 v3 v2
    const ord = n === 4 ? [0, 1, 3, 2] : [0, 1, 2], a = P.keys[ord[k]], b = P.keys[ord[(k + 1) % n]];
    const ek = a < b ? a + '|' + b : b + '|' + a; (E[ek] = E[ek] || []).push(i); } });
  const nb = polys.map(() => []);
  const XL = (id && SF.crossAt[id]) || [], pt = k => k.split(',').map(Number);
  const crossOk = (a, b, P, Q) => XL.some(L => [pt(a), pt(b)].every(q => (L.y === undefined || Math.abs(q[1] - L.y) <= 2) && (!L.z || (q[2] >= L.z[0] - 2 && q[2] <= L.z[1] + 2)) && L.xs.some(x => Math.abs(Math.abs(q[0]) - x) <= 2)) &&
    L.tiles.includes(P.t) && L.tiles.includes(Q.t));
  for (const [ek, L] of Object.entries(E)) {
    if (L.length < 2) continue;
    const [a, b] = ek.split('|');
    for (const i of L) for (const j of L) {
      if (i === j) continue;
      const P = polys[i], Q = polys[j];
      if (P.keys.length === Q.keys.length && P.keys.every(k => Q.keys.includes(k))) continue;
      // flat neighbours only: a corner (a pillar's sides, a box) is textured side by side on purpose, and mirroring
      // across it carried the front's picture onto the side (user 2026-11-02: "the texture positioning is bad now, look
      // at the wooden pillars")
      // The blend itself may cross a corner (user 2026-11-02: "better blending for the wooden pillars"): it keeps each
      // face's texels and only fades the edge, with P unfolded about the edge (seam() mirrors inside P's own plane).
      // The alignment pass stays flat-only (flat: true).
      const cn = dot(P.n, Q.n);
      // or a pair cut from two places of one tile with the same texel run along the edge (0/0 pillar front: u 1..13 above,
      // u 81..94 below, user 2026-11-02 "still a hard transition on the front of the pillar"); blend only, never aligned
      const run = R => Math.hypot(R.uv[b][0] - R.uv[a][0], R.uv[b][1] - R.uv[a][1]), rp = run(P), rq = run(Q);
      const fam = family(P, Q), alike = !fam && P.t === Q.t && P.coord === Q.coord && !P.bad && !Q.bad && Math.min(rp, rq) >= 4 && Math.abs(rp - rq) <= 0.2 * Math.max(rp, rq);
      if ((fam || alike) && cn > -0.1 && !P.rf && !Q.rf) nb[i].push({j, a, b, flat: fam && cn > 0.985, plane: cn > 0.985});
      // two pictures meeting in one upright plane (user 2026-11-02, 0/0 side walls at y -3300: plaster tile 7 over the
      // wall tile 12, "any way to blend the harsh seams?"): blend only, each side fading into the other's texels
      // mirrored inside the other face (seam() keeps the samples inside P), never aligned, never welded
      else if (SF.cross && crossOk(a, b, P, Q) && !fam && !alike && cn > 0.985 && Math.abs(P.n[1]) < 0.5 && P.coord === Q.coord && !P.bad && !Q.bad &&
               (P.t !== Q.t || ov(P.box[0], P.box[2], Q.box[0], Q.box[2]) < -4 || ov(P.box[1], P.box[3], Q.box[1], Q.box[3]) < -4)) nb[i].push({j, a, b, flat: false, plane: false, cross: true});
    }
  }
  const pos = {}; for (const P of polys) P.cs.forEach((c, i) => { pos[P.keys[i]] = [c[0], c[1], c[2]]; });
  const gap = (uP, uQ, e) => Math.max(Math.hypot(uP[e.a][0] - uQ[e.a][0], uP[e.a][1] - uQ[e.a][1]), Math.hypot(uP[e.b][0] - uQ[e.b][0], uP[e.b][1] - uQ[e.b][1]));
  // per seam of Q (with P across edge a-b): at each corner of Q, P's texel at the corner's mirror point and the blend
  // weight 1 - distance / band. Both are affine over Q's plane, so the GPU interpolates them exactly; the fragment uses
  // the texel only where the weight is above 0, inside the band, whose mirror points lie inside P (band < P's depth).
  function seam(P, Q, e) {
    const A = pos[e.a], d = nrm(sub(pos[e.b], A));
    const perp = (x, c) => { const v = sub(x, A), s = dot(v, d); return {s, h: Math.hypot(v[0] - d[0] * s, v[1] - d[1] * s, v[2] - d[2] * s)}; };
    let inP = sub(P.cen, A); const s0 = dot(inP, d); inP = nrm(sub(inP, [d[0] * s0, d[1] * s0, d[2] * s0]));
    const depth = R => Math.max(...R.keys.map(k => perp(pos[k]).h));
    const band = SF.band * Math.min(depth(P), depth(Q)); if (!(band > 1)) return null;
    const out = {};
    for (const k of Q.keys) {
      const {s, h} = perp(pos[k]);
      const uv = mapAt(P, [A[0] + d[0] * s + inP[0] * h, A[1] + d[1] * s + inP[1] * h, A[2] + d[2] * s + inP[2] * h]);
      out[k] = [uv[0], uv[1], 1 - h / band];
    }
    return {out, ref: [(P.box[0] + P.box[2]) / 2, (P.box[1] + P.box[3]) / 2]};
  }
  // Along-edge alignment first (user 2026-11-02: "the plank gaps don't align"): across a seam the plank gaps are rows of
  // texels running over the edge, and the two faces place those rows a texel or two apart (0/0 pew back: u 431.5..478.5
  // against 432.5..477.5 over the same height). Q keeps its own texels but slides along the edge's texel direction, so
  // on the edge its rows are P's rows: correction = the difference at the edge's two ends, projected on that direction,
  // run linearly along the edge and constant across it. Bigger faces settle first (P is always the bigger, already
  // settled); a shift over max(3, 10% of the edge's texel run) is not a misalignment but other texels, and is left.
  const order = polys.map((P, i) => i).sort((a, b) => polys[b].area - polys[a].area);
  const rank = new Int32Array(polys.length); order.forEach((i, r) => { rank[i] = r; });
  let aligned = 0;
  for (const qi of order) {
    const Q = polys[qi]; if (Q.bad) continue;
    // slivers stay as they are: moving a corner of the 0/0 floor triangle (-3500,700) (-3220,690) (-1750,-500) by half a
    // texel bent its whole mapping across its narrow width, a bright streak (thinness = 2 area / longest edge^2)
    const ed = Q.xy.flatMap((a, i) => Q.xy.slice(i + 1).map(b => Math.hypot(a[0] - b[0], a[1] - b[1])));
    if (2 * Q.area / Math.max(...ed) ** 2 < 0.1) continue;
    const L = nb[qi].filter(e => e.flat && rank[e.j] < rank[qi] && !polys[e.j].bad && polys[e.j].fit <= 0.75)
      .sort((x, y) => polys[y.j].area - polys[x.j].area);
    const uv = {}; for (const k of Q.keys) uv[k] = Q.uv[k].slice();
    const used = []; let moved = false;
    for (const e of L) {
      const P = polys[e.j], A = pos[e.a], d = sub(pos[e.b], A), Lw = Math.hypot(d[0], d[1], d[2]); if (Lw < 1) continue;
      const dq = [uv[e.b][0] - uv[e.a][0], uv[e.b][1] - uv[e.a][1]], dp = [P.uv[e.b][0] - P.uv[e.a][0], P.uv[e.b][1] - P.uv[e.a][1]];
      const lq = Math.hypot(dq[0], dq[1]), lp = Math.hypot(dp[0], dp[1]); if (lq < 16 || lp < 16) continue;
      const t = [dq[0] / lq, dq[1] / lq];
      if (Math.abs(t[0] * dp[0] / lp + t[1] * dp[1] / lp) < 0.9) continue;   // P's texture runs another way along the edge
      if (used.some(u => Math.abs(u[0] * t[0] + u[1] * t[1]) > 0.3)) continue;   // that direction is already set by a bigger seam
      const ea = (P.uv[e.a][0] - uv[e.a][0]) * t[0] + (P.uv[e.a][1] - uv[e.a][1]) * t[1];
      const eb = (P.uv[e.b][0] - uv[e.b][0]) * t[0] + (P.uv[e.b][1] - uv[e.b][1]) * t[1];
      if (Math.max(Math.abs(ea), Math.abs(eb)) > Math.max(3, 0.1 * lq)) continue;
      // a shift, not a rescale: the 0/0 pew feet (10..13 texels across, P 13 over the same 200 units) were stretched 30%
      // and pulled in texels from outside their own strip, bright streaks on the floor (user 2026-11-02 "fix the
      // artifacts on the floor"); hence edges of 16 texels and more, the run changed by 6% at most, and the moved
      // texels inside the two faces' own boxes (checked below)
      if (Math.abs(eb - ea) > 0.06 * lq) continue;
      used.push(t);
      if (Math.max(Math.abs(ea), Math.abs(eb)) < 0.125) continue;
      for (const k of Q.keys) {
        const s = Math.min(1, Math.max(0, dot(sub(pos[k], A), d) / (Lw * Lw))), c = ea * (1 - s) + eb * s;
        uv[k][0] += c * t[0]; uv[k][1] += c * t[1];
      }
      moved = true;
    }
    if (!moved) continue;
    const bx = [Q.box.slice()]; for (const e of L) bx.push(polys[e.j].box);
    // no tolerance: the 0/0 floor triangles at the texture's edge (u 64, v 0) moved to u 63.72 / v -0.44 sampled the atlas
    // outside their picture, streaks along the wall
    const inside = k => bx.some(b => uv[k][0] >= b[0] - 0.01 && uv[k][0] <= b[2] + 0.01 && uv[k][1] >= b[1] - 0.01 && uv[k][1] <= b[3] + 0.01);
    if (!Q.keys.every(inside)) continue;
    Q.uv = uv; fit(Q); aligned++;
    for (const k of Q.keys) for (const c of Q.refs[k]) { c[9] = uv[k][0]; c[10] = uv[k][1]; }
  }
  // Light weld (user 2026-11-02, the 0/0 pillar front): the game's baked corner colours jump at some of these edges
  // (pillar front: 47 below y -1250, 61 / 74 above at the same two corners), a hard line no texture blend can hide.
  // The corners two blended neighbours in one plane share get the mean of their colours; corners elsewhere keep theirs.
  const grp = new Map(); let welded = 0;
  // Upright faces only: on floors the corner colours are the props' baked shadows (the pews' shadow edges were averaged
  // away, user 2026-11-02 "pew shadows ... seem off now").
  polys.forEach((Q, qi) => { if (Math.abs(Q.n[1]) > 0.5) return; for (const e of nb[qi]) { if (!e.plane) continue; const P = polys[e.j];
    for (const k of [e.a, e.b]) { const g = grp.get(k) || new Set(); grp.set(k, g); for (const c of Q.refs[k].concat(P.refs[k])) g.add(c); } } });
  // Only colours already close are averaged (clusters by brightness, a gap over 30 splits them): the 0/0 wall panels'
  // tops (188) meet the dark strip under the beams (73..88) at one corner, a lighting edge the game means; averaging
  // them to 129 drew a grey smear over the panel tops (user 2026-11-02 "bad vertex shadow blending?"). Pillar: 47 / 74.
  const lum = c => (c[11] + c[12] + c[13]) / 3;
  for (const g of grp.values()) {
    const all = [...g].sort((a, b) => lum(a) - lum(b));
    for (let i = 0; i < all.length;) {
      let j = i + 1; while (j < all.length && lum(all[j]) - lum(all[j - 1]) <= 30) j++;
      const L = all.slice(i, j); i = j; if (L.length < 2) continue;
      const m = [11, 12, 13].map(i => L.reduce((a, c) => a + c[i], 0) / L.length);
      if (L.every(c => [11, 12, 13].every((i, n) => Math.abs(c[i] - m[n]) < 1))) continue;
      for (const c of L) { c[11] = Math.round(m[0]); c[12] = Math.round(m[1]); c[13] = Math.round(m[2]); }
      welded++;
    }
  }
  let seams = 0, faces = 0, xseams = 0;
  polys.forEach((Q, qi) => {
    // a picture change always counts, after the broken seams of one picture (g 1)
    const L = nb[qi].map(e => ({e, P: polys[e.j], g: e.cross ? 1 : gap(polys[e.j].uv, Q.uv, e)})).filter(x => x.g >= 1 && x.P.fit <= 0.75);
    L.sort((x, y) => y.g - x.g);
    const S = L.slice(0, 2).map(x => { const r = seam(x.P, Q, x.e); if (r) { r.t = x.P.t; r.c = !!x.e.cross; } return r; }).filter(Boolean);
    if (!S.length) return;
    seams += S.length; faces++;
    // c.sf = [u, v, w, ref u, ref v, tile] per seam (two at most): texels in P's tile, ref = a texel of P (the packed
    // atlas' rect is looked up from it, so every corner of the seam uses P's rect)
    for (const k of Q.keys) for (const c of Q.refs[k]) c.sf = S.map(x => [...x.out[k], ...x.ref, x.t]).flat();
    xseams += S.filter(x => x.c).length;
  });
  const smooth = sfSmoothShade(C, id);
  const tsplit = sfTSplit(C);
  const shades = sfShadeSeams(C, key);
  SF.stats = {polys: polys.length, aligned, faces, seams, cross: xseams, welded, tsplit, shades, smooth};
  (meta.patchNote = meta.patchNote || []).push(`seam blend: ${aligned} polygons aligned, ${seams} seams on ${faces} polygons (${xseams} between two pictures), ${welded} corner colours welded, ${tsplit} T-junctions split, ${shades} shade edges softened${smooth ? `, ${smooth} lamp-lit faces shaded smooth` : ''} (NOT THE GAME)`);
  return SF.stats;
}
// Smooth shading over listed walls (user 2026-11-02, 0/0: "create seam fix for this harsh line on the wall"): the side
// walls are fans of long triangles around each lamp (a corner of 204 at the lamp against 52..139 around it), so Gouraud,
// linear per triangle, bends the light at every fan edge: diagonal lines across the plaster. Here the faces listed in
// SF.smoothAt are cut into an even grid of small triangles (the same steps on both sides of a shared edge, so no new
// T-junctions) and every new corner takes its colour from the game's own shading blurred over the wall (Gaussian,
// SF.smoothSigma): the same light, the same lamp spots, without the bends. Towards the edge of the listed area the
// colour fades back to the game's, and corners on that edge keep it, so the faces next to it still meet them (a thin-
// plate spline through the corners was tried first: it left a cliff 165 -> 98 at the pillar edges). uv, normal and seam
// data are interpolated; positions stay on the face.
SF.smoothAt = {ROOM_0_000: [{axis: 0, at: [-3500, 3500], tiles: [12], y: [-3300, -1250]}, {axis: 2, at: [4250], tiles: [16], y: [-4715, -1250]},
  {axis: 0, at: [-3500, 3500], tiles: [7, 18], y: [-4000, -1250], z: [2000, 4250]}]};   // side walls; the altar wall; the walls over the sanctuary doors
SF.smoothStep = 200; SF.smoothCell = 25; SF.smoothSigma = 220;   // grid edge, raster cell and blur radius (game units)
function sfSmoothShade(C, id) {
  const L = id && SF.smoothAt[id]; if (!L) return 0;
  const nf = C.length / 3, key = c => Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]);
  let total = 0;
  const repl = new Map();   // face -> its pieces
  for (const W of L) for (const at of W.at) {
    const ax = W.axis, pl = [0, 1, 2].filter(k => k !== ax);
    const F = [];
    for (let f = 0; f < nf; f++) { const t = [C[f * 3], C[f * 3 + 1], C[f * 3 + 2]];
      if (!repl.has(f) && t.every(c => Math.abs(c[ax] - at) < 1 && W.tiles.includes(c[8]) && c[1] >= W.y[0] - 1 && c[1] <= W.y[1] + 1 && (!W.z || (c[2] >= W.z[0] - 1 && c[2] <= W.z[1] + 1)))) F.push(f); }
    if (!F.length) continue;
    // the game's own shading, rasterised over the area (cells of SF.smoothCell units), then blurred (Gaussian,
    // SF.smoothSigma, normalised over the area only); the blurred field fades back to the game's at the area's edge
    const ecount = new Map(), ek = (a, b) => a < b ? a + '|' + b : b + '|' + a;
    for (const f of F) for (let k = 0; k < 3; k++) { const e = ek(key(C[f * 3 + k]), key(C[f * 3 + (k + 1) % 3])); ecount.set(e, (ecount.get(e) || 0) + 1); }
    const X = c => c[pl[0]], Y = c => c[pl[1]], cs = SF.smoothCell;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const f of F) for (let k = 0; k < 3; k++) { const c = C[f * 3 + k]; x0 = Math.min(x0, X(c)); x1 = Math.max(x1, X(c)); y0 = Math.min(y0, Y(c)); y1 = Math.max(y1, Y(c)); }
    const GW = Math.ceil((x1 - x0) / cs) + 1, GH = Math.ceil((y1 - y0) / cs) + 1;
    const fld = [new Float32Array(GW * GH), new Float32Array(GW * GH), new Float32Array(GW * GH)], msk = new Float32Array(GW * GH);
    const bary = (T, x, y) => { const [a, b, c] = T, d = (Y(b) - Y(c)) * (X(a) - X(c)) + (X(c) - X(b)) * (Y(a) - Y(c)); if (!d) return null;
      const l1 = ((Y(b) - Y(c)) * (x - X(c)) + (X(c) - X(b)) * (y - Y(c))) / d, l2 = ((Y(c) - Y(a)) * (x - X(c)) + (X(a) - X(c)) * (y - Y(c))) / d;
      return [l1, l2, 1 - l1 - l2]; };
    for (const f of F) {
      const T = [C[f * 3], C[f * 3 + 1], C[f * 3 + 2]];
      const ia = Math.max(0, Math.floor((Math.min(...T.map(X)) - x0) / cs)), ib = Math.min(GW - 1, Math.ceil((Math.max(...T.map(X)) - x0) / cs));
      const ja = Math.max(0, Math.floor((Math.min(...T.map(Y)) - y0) / cs)), jb = Math.min(GH - 1, Math.ceil((Math.max(...T.map(Y)) - y0) / cs));
      for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) {
        const w = bary(T, x0 + i * cs, y0 + j * cs); if (!w || w.some(v => v < -1e-6) || msk[j * GW + i]) continue;
        msk[j * GW + i] = 1; for (let ch = 0; ch < 3; ch++) fld[ch][j * GW + i] = T[0][11 + ch] * w[0] + T[1][11 + ch] * w[1] + T[2][11 + ch] * w[2];
      }
    }
    const R = Math.ceil(2.5 * SF.smoothSigma / cs), ker = Array.from({length: 2 * R + 1}, (_, k) => Math.exp(-(((k - R) * cs) ** 2) / (2 * SF.smoothSigma ** 2)));
    const blur = src => { const t = new Float32Array(GW * GH), o = new Float32Array(GW * GH);
      for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) { let v = 0; for (let k = -R; k <= R; k++) { const a = i + k; if (a >= 0 && a < GW) v += src[j * GW + a] * ker[k + R]; } t[j * GW + i] = v; }
      for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) { let v = 0; for (let k = -R; k <= R; k++) { const b = j + k; if (b >= 0 && b < GH) v += t[b * GW + i] * ker[k + R]; } o[j * GW + i] = v; }
      return o; };
    const bm = blur(msk), bf = fld.map(ch => blur(ch.map((v, k) => v * msk[k])));
    const smp = (A, x, y) => { const fx = Math.min(GW - 1.001, Math.max(0, (x - x0) / cs)), fy = Math.min(GH - 1.001, Math.max(0, (y - y0) / cs)), i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
      return A[j * GW + i] * (1 - u) * (1 - v) + A[j * GW + i + 1] * u * (1 - v) + A[(j + 1) * GW + i] * (1 - u) * v + A[(j + 1) * GW + i + 1] * u * v; };
    // the smooth colour at a point whose game colour is g: the blur, faded to g towards the area's edge (blurred mask
    // 0.5 there, 1 well inside)
    const smooth = (x, y, g) => { const m0 = smp(bm, x, y); if (m0 < 1e-6) return g; const w = Math.min(1, Math.max(0, (m0 - 0.5) / 0.4));
      return g.map((v, ch) => Math.round(v + (smp(bf[ch], x, y) / m0 - v) * w)); };
    // one step count for every face of the area: a shared edge is cut at the same places from both sides
    let maxE = 0;
    for (const f of F) for (let k = 0; k < 3; k++) { const a = C[f * 3 + k], b = C[f * 3 + (k + 1) % 3]; maxE = Math.max(maxE, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])); }
    const m = Math.max(1, Math.min(24, Math.ceil(maxE / SF.smoothStep)));
    const mix = (A, B, Cc, wa, wb, wc) => { const o = A.slice();
      for (const i of [0, 1, 2, 4, 5, 6, 9, 10, 11, 12, 13]) o[i] = A[i] * wa + B[i] * wb + Cc[i] * wc;
      if (A.sf && B.sf && Cc.sf && A.sf.length === B.sf.length && A.sf.length === Cc.sf.length) o.sf = A.sf.map((v, i) => i % 6 < 3 ? v * wa + B.sf[i] * wb + Cc.sf[i] * wc : v);
      else if (A.sf || B.sf || Cc.sf) o.sf = (A.sf || B.sf || Cc.sf).slice();
      if (A.rf) o.rf = A.rf;
      o[15] = -1; return o; };
    const cp = c => { const o = c.slice(); if (c.sf) o.sf = c.sf.slice(); if (c.rf) o.rf = c.rf; return o; };   // one corner object per triangle
    for (const f of F) {
      const T = [C[f * 3], C[f * 3 + 1], C[f * 3 + 2]], kk = T.map(key);
      // the triangle's edges inside the area (two of its faces share them): off those edges, the smooth colour
      const inner = [0, 1, 2].map(k => ecount.get(ek(kk[k], kk[(k + 1) % 3])) === 2);
      const V = (i, j) => {   // grid corner (i, j): weights (m - i - j, i, j) / m on the corners 0, 1, 2
        const wa = (m - i - j) / m, wb = i / m, wc = j / m;
        const o = mix(T[0], T[1], T[2], wa, wb, wc), onE = [j === 0, i + j === m, i === 0];   // on edge 0-1, 1-2, 2-0
        if (onE.some((e, k) => e && !inner[k])) { for (const q of [11, 12, 13]) o[q] = Math.round(o[q]); return o; }
        const c3 = smooth(o[pl[0]], o[pl[1]], [o[11], o[12], o[13]]); o[11] = c3[0]; o[12] = c3[1]; o[13] = c3[2]; return o; };
      const G = [];
      for (let i = 0; i <= m; i++) { G.push([]); for (let j = 0; j <= m - i; j++) G[i].push(V(i, j)); }
      const out = [];
      for (let i = 0; i < m; i++) for (let j = 0; j < m - i; j++) {
        out.push(cp(G[i][j]), cp(G[i + 1][j]), cp(G[i][j + 1]));   // the original winding (0, 1, 2)
        if (i + j < m - 1) out.push(cp(G[i + 1][j]), cp(G[i + 1][j + 1]), cp(G[i][j + 1]));
      }
      repl.set(f, out);
    }
    total += F.length;
  }
  if (!repl.size) return 0;
  const R = [];
  for (let f = 0; f < nf; f++) { const o = repl.get(f); if (o) R.push(...o); else R.push(C[f * 3], C[f * 3 + 1], C[f * 3 + 2]); }
  C.length = 0; for (const c of R) C.push(c);
  return total;
}
// Shade edges (user 2026-11-02, 0/0: "we still have sharp edge where the soft shadow transition should be"): the game
// shades a wall in strips, and where a dark strip (under a beam, below the ceiling) meets a bright panel in one plane
// their corner colours jump (73..88 against 188), so Gouraud draws a hard line. Welding those corners smeared the panel
// tops grey; instead each side keeps its colours and, within a band of SF.shadeW units (at most the face's height over
// that edge), fades towards the mean of the two at the edge: one soft gradient across the line, nothing moved elsewhere.
// Upright, unlit faces only (floor colours are the props' shadows). c.cb = per edge of the triangle (opposite corner
// i): the neighbour's colour at this corner (/128, the opposite corner carries its own) and the weight, 1 on the edge
// falling to 0 at the band's end (catalog_view.js SEAM_BLEND mixes it into the vertex colour).
SF.shadeW = 250; SF.shadeMin = 6;
// T-junctions (user 2026-11-02, the 0/0 side walls: "we still have sharp edge where the soft shadow transition should
// be"): the walls are fans of long triangles, and a corner of one triangle often lies in the middle of its neighbour's
// edge (x 3500: rows -2300 207, -2700 81, -3000 54, but a triangle runs -2300 to -3000 past the -2700 corner). Gouraud
// then shades the two sides of that edge with different gradients: a hard line. Such a triangle is split at the corner
// on its edge (same plane, same coord, strictly inside the edge within 1 unit), the new corner taking that corner's own
// colour (the mean where its owners differ) and the uv / normal / seam data interpolated along the edge, so the colour
// field is continuous and the game's corner colours make the soft gradient they describe. Positions never move.
function sfTSplit(C) {
  const nf = C.length / 3, G = 256, grid = new Map(), cell = (x, y, z) => Math.floor(x / G) + ',' + Math.floor(y / G) + ',' + Math.floor(z / G);
  const nrmOf = t => { const a = t[0], b = t[1], c = t[2], u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n); return l > 1e-6 ? n.map(x => x / l) : null; };
  const tris = [];
  for (let f = 0; f < nf; f++) tris.push([C[f * 3], C[f * 3 + 1], C[f * 3 + 2]]);
  // the load cache (loadcache.js): the splits depend on the corners' place, group and colour only; a hit replays them
  // (rec: [pop, edge, s, x, y, z, r, g, b] per split, in pop order) without the grids or the candidate search
  let lkey = null, rec = null;
  if (typeof lcFind === 'function' && lcOn()) {
    const h = lcHasher(); h.str(lcSrc(SFTSPLIT_SELF));
    for (const c of C) { h.num(c[0]); h.num(c[1]); h.num(c[2]); h.num(c[3]); h.num(c[11]); h.num(c[12]); h.num(c[13]); }
    h.num(C.length); lkey = h.key('ts'); rec = lcFind(lkey);
  }
  const rout = rec ? null : [];
  // every corner by place, with the normal of its triangle (owners in the same plane only)
  if (!rec) tris.forEach(t => { const n = nrmOf(t); if (!n) return; for (const c of t) { const k = cell(c[0], c[1], c[2]); (grid.get(k) || grid.set(k, []).get(k)).push({c, n}); } });
  const lerp = (a, b, s) => { const o = a.slice(); for (const i of [0, 1, 2, 4, 5, 6, 9, 10]) o[i] = a[i] + (b[i] - a[i]) * s;
    if (a.sf && b.sf && a.sf.length === b.sf.length) o.sf = a.sf.map((v, i) => i % 6 < 3 ? v + (b.sf[i] - v) * s : v);
    else if (a.sf || b.sf) o.sf = (a.sf || b.sf).slice();
    o[15] = -1; return o; };
  // the corners an edge can meet (2026-11-25: 357-463 ms of 8/0BF's load, user "loading pretty long ... with a sound
  // skip"; 12713 triangles, ~200 corners per 256-unit cell, each edge tested ~600 of them). A second grid of 32-unit
  // cells, numeric keys, only the cells along the edge: a corner the test below accepts lies within 1 of the edge, and
  // samples every 16 along it with their cells 10 around cover every such corner. The accepted corners are then put in
  // the box scan's order (256-unit cell x, y, z ascending, then as listed), so the pick and its tie-breaks are the same.
  // window.SF_TSPLIT_BOX = true: the old whole-box scan (A/B)
  const boxScan = typeof window !== 'undefined' && window.SF_TSPLIT_BOX === true;
  const G2 = 32, fine = new Map(), coarse = new Map(), fk = (x, y, z) => ((x + 4096) * 8192 + (y + 4096)) * 8192 + (z + 4096);
  if (!boxScan && !rec) { let i = 0;
    for (const L of grid.values()) for (const o of L) {
      const c = o.c; o.i = i++; o.x = Math.floor(c[0] / G); o.y = Math.floor(c[1] / G); o.z = Math.floor(c[2] / G);
      const k = fk(Math.floor(c[0] / G2), Math.floor(c[1] / G2), Math.floor(c[2] / G2)); (fine.get(k) || fine.set(k, []).get(k)).push(o);
    }
    for (const L of grid.values()) { const o = L[0]; coarse.set(fk(o.x, o.y, o.z), L); }
    // o.i: the order within a 256-unit cell is the grid's own (its list order); across cells it is x, y, z
  }
  const cands = (a, d, L2, lo, hi) => {
    const R = [];
    if (boxScan) { for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) { const L = grid.get(x + ',' + y + ',' + z); if (L) for (const o of L) R.push(o); } return R; }
    // a sparse box (up to 256 corners; most rooms): the box itself, numeric keys. Measured over all 209 rooms the fine
    // search alone was 13.9 s against the box scan's 8.8 s: thousands of set lookups per long edge in an empty box
    const B = [];
    let nb = 0;
    if ((hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1) <= 64) {
      for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) { const L = coarse.get(fk(x, y, z)); if (L) { B.push(L); nb += L.length; } }
      if (nb <= 256) { for (const L of B) for (const o of L) R.push(o); return R; }
    }
    const n = Math.max(1, Math.ceil(Math.sqrt(L2) / (G2 / 2))), pad = G2 / 4 + 2, K = new Set();
    const flo = [0, 1, 2].map(i => Math.floor((Math.min(a[i], a[i] + d[i]) - 1) / G2)), fhi = [0, 1, 2].map(i => Math.floor((Math.max(a[i], a[i] + d[i]) + 1) / G2));
    // a short edge: its few cells straight (no duplicates, no set)
    if ((fhi[0] - flo[0] + 1) * (fhi[1] - flo[1] + 1) * (fhi[2] - flo[2] + 1) <= 48) {
      for (let x = flo[0]; x <= fhi[0]; x++) for (let y = flo[1]; y <= fhi[1]; y++) for (let z = flo[2]; z <= fhi[2]; z++) { const L = fine.get(fk(x, y, z)); if (L) for (const o of L) R.push(o); }
      return R;
    }
    for (let k = 0; k <= n; k++) {
      const px = a[0] + d[0] * k / n, py = a[1] + d[1] * k / n, pz = a[2] + d[2] * k / n;
      const x0 = Math.max(flo[0], Math.floor((px - pad) / G2)), x1 = Math.min(fhi[0], Math.floor((px + pad) / G2));
      const y0 = Math.max(flo[1], Math.floor((py - pad) / G2)), y1 = Math.min(fhi[1], Math.floor((py + pad) / G2));
      const z0 = Math.max(flo[2], Math.floor((pz - pad) / G2)), z1 = Math.min(fhi[2], Math.floor((pz + pad) / G2));
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
        const key = fk(x, y, z); if (K.has(key)) continue; K.add(key); const L = fine.get(key); if (L) for (const o of L) R.push(o);
      }
    }
    return R;
  };
  const order = (p, q) => p.x - q.x || p.y - q.y || p.z - q.z || p.i - q.i;
  const out = []; let splits = 0;
  const work = tris.slice();
  let pi = -1, ri = 0;
  while (work.length) {
    const t = work.pop(), n = nrmOf(t); pi++;
    if (!n || splits > 20000) { out.push(t); continue; }
    let hit = null;
    if (rec) { const d = rec[ri]; if (d && d[0] === pi) { ri++; hit = {e: d[1], best: {s: d[2], p: [d[3], d[4], d[5]], col: [d[6], d[7], d[8]]}}; } }
    else for (let e = 0; e < 3 && !hit; e++) {
      const a = t[e], b = t[(e + 1) % 3], d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
      if (L2 < 4) continue;
      const lo = [0, 1, 2].map(i => Math.floor((Math.min(a[i], b[i]) - 1) / G)), hi = [0, 1, 2].map(i => Math.floor((Math.max(a[i], b[i]) + 1) / G));
      let best = null;
      const ok = [];
      for (const o of cands(a, d, L2, lo, hi)) {
        const p = o.c; if (p[3] !== a[3] || n[0] * o.n[0] + n[1] * o.n[1] + n[2] * o.n[2] < 0.985) continue;
        const s = ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / L2;
        if (s * Math.sqrt(L2) < 1 || (1 - s) * Math.sqrt(L2) < 1) continue;
        const q = [a[0] + d[0] * s - p[0], a[1] + d[1] * s - p[1], a[2] + d[2] * s - p[2]];
        if (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] > 1) continue;
        ok.push([o, s]);
      }
      if (!boxScan && ok.length > 1) ok.sort((u, v) => order(u[0], v[0]));
      for (const [o, s] of ok) {
        const p = o.c;
        if (!best || Math.abs(s - 0.5) < Math.abs(best.s - 0.5)) best = {s, p, list: []};
        if (best.p === p || (Math.abs(best.p[0] - p[0]) < 1 && Math.abs(best.p[1] - p[1]) < 1 && Math.abs(best.p[2] - p[2]) < 1)) best.list.push(p);
      }
      if (best) hit = {e, best};
    }
    if (!hit) { out.push(t); continue; }
    const {e, best} = hit, a = t[e], b = t[(e + 1) % 3], c = t[(e + 2) % 3];
    const m = lerp(a, b, best.s), L = best.list;
    if (best.col) { m[11] = best.col[0]; m[12] = best.col[1]; m[13] = best.col[2]; }
    else for (const i of [11, 12, 13]) m[i] = Math.round(L.reduce((s, p) => s + p[i], 0) / L.length);
    m[0] = best.p[0]; m[1] = best.p[1]; m[2] = best.p[2];
    if (rout) rout.push([pi, e, best.s, m[0], m[1], m[2], m[11], m[12], m[13]]);
    const m2 = m.slice(); if (m.sf) m2.sf = m.sf.slice();
    // (a, b, c) -> (a, m, c) + (m, b, c): the same winding
    const c2 = c.slice(); if (c.sf) c2.sf = c.sf.slice(); if (c.rf) c2.rf = c.rf;   // one corner object per triangle
    if (m.rf === undefined && a.rf) { m.rf = m2.rf = a.rf; }
    work.push([a, m, c], [m2, b, c2]);
    splits++;
  }
  // keep the order: split pieces stay where their triangle was (loadCat's quad pairing only looks at untouched pairs)
  C.length = 0; for (const t of out.reverse()) C.push(...t);
  if (lkey && rout) lcPut(lkey, rout);
  return splits;
}
function sfShadeSeams(C, key) {
  const nf = C.length / 3, T = [], E = new Map();
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const lum = c => (c[11] + c[12] + c[13]) / 3;
  // corner keys only for the faces that can take part (wall faces, not lit): the others never reach an edge below
  // (2026-11-25, 8/0BF load time); window.SFS_ALLKEYS = true: keys for every face, as before (A/B)
  const allK = typeof window !== 'undefined' && window.SFS_ALLKEYS === true;
  for (let f = 0; f < nf; f++) {
    const cs = [C[f * 3], C[f * 3 + 1], C[f * 3 + 2]], n = cross(sub(cs[1], cs[0]), sub(cs[2], cs[0])), l = Math.hypot(...n);
    const nn = l > 1e-6 ? n.map(v => v / l) : null, skip = !nn || (cs[0][14] & 1) || Math.abs(nn[1]) > 0.5;
    T.push({cs, k: skip && !allK ? null : cs.map(key), n: nn, area: l / 2});
    const t = T[f]; if (skip) continue;
    for (let i = 0; i < 3; i++) { const a = t.k[(i + 1) % 3], b = t.k[(i + 2) % 3], ek = (a < b ? a + '|' + b : b + '|' + a) + '|' + cs[0][3];
      (E.get(ek) || E.set(ek, []).get(ek)).push([f, i]); }
  }
  let edges = 0;
  for (const L of E.values()) {
    if (L.length !== 2) continue;
    const [[f, i], [g, j]] = L, P = T[f], Q = T[g];
    if (P.n[0] * Q.n[0] + P.n[1] * Q.n[1] + P.n[2] * Q.n[2] < 0.985) continue;
    if (P.k.filter(k => Q.k.includes(k)).length !== 2) continue;
    const at = (t, k) => t.cs[t.k.indexOf(k)];
    const ka = P.k[(i + 1) % 3], kb = P.k[(i + 2) % 3];
    if (Math.max(Math.abs(lum(at(P, ka)) - lum(at(Q, ka))), Math.abs(lum(at(P, kb)) - lum(at(Q, kb)))) < SF.shadeMin) continue;
    for (const [A, B, e] of [[P, Q, i], [Q, P, j]]) {
      const ea = A.cs[(e + 1) % 3], eb = A.cs[(e + 2) % 3], eL = Math.hypot(...sub(eb, ea)); if (eL < 1) continue;
      const alt = 2 * A.area / eL, W = Math.min(SF.shadeW, alt);
      A.cs.forEach((c, m) => {
        const cb = c.cb || (c.cb = new Array(12).fill(0));
        const src = m === e ? c : at(B, A.k[m]);
        cb[e * 4] = src[11] / 128; cb[e * 4 + 1] = src[12] / 128; cb[e * 4 + 2] = src[13] / 128; cb[e * 4 + 3] = m === e ? 1 - alt / W : 1;
      });
    }
    edges++;
  }
  return edges;
}
if (typeof document !== 'undefined') {
  const e = document.getElementById('seamFix');
  if (e) { try { const v = localStorage.getItem('seamFix'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => {
      try { localStorage.setItem('seamFix', e.checked ? '1' : '0'); } catch (x) {}
      if (typeof cur !== 'undefined' && cur && cur.kind === 'cat' && cur.d && !(typeof GVM !== 'undefined' && GVM.on)) loadCat(cur.d.id);
    }); }
}
if (typeof module !== 'undefined') module.exports = {sfPatch, SF};
// the load cache keys on these functions' own source (loadcache.js lcSrc), not on whatever the global names hold later (a wrapper)
const SFTSPLIT_SELF = sfTSplit;
