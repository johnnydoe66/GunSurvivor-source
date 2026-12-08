// NOT THE GAME (option bevelOn "bevel hard edges", default off; user 2026-11-02: "geometry bevel shader to bevel hard
// edges on corners, sharp boxes, walls, etc."). The rooms are boxes with knife-sharp edges; a real beam, pew or door
// frame has its edges worn round, so they catch the light. This draws that without new geometry: near a hard edge the
// fragment's normal turns from the face's own towards the half-way normal of the two faces (what a small round bevel
// shows on the edge itself), and the shading changes by the light difference only. On a flat face, and anywhere further
// than the bevel radius from a hard edge, the picture is exactly as the game draws it.
//   * hard edge: two faces of the same part (coord) share both corners and meet at more than 25 degrees (and less than
//     about 135: a sheet folded back on itself is left alone); quad diagonals and coplanar seams are never hard;
//   * convex edges (a beam's corner) get a highlight on the side facing the light and a darker rim on the other;
//     concave ones (where a wall meets the floor) a little occlusion instead;
//   * radius: BV.size world units (a world metre is about 1000 here), at most 30% of the face's height over that edge.
// Light = a headlight from the camera plus some from above, so the rim reads the way the room's own baked light
// (vertex colours, which stay) already reads. Data per room load on meta.corners: c.bv = [bary 3, radius per edge 3 (a
// share of the face's height over it, 0 = no hard edge), signed angle to the neighbour per edge 3 (+ convex, - concave)].
// The shader takes the face normal and the in-plane direction of each edge from the posed position (derivatives), so
// animated coords need nothing more. loadCat makes the bvB / bvR / bvT attributes, catalog_view.js BEVEL shades them.
// Off = no attributes = exactly the game (the option reloads the room).
const BV = {stats: null, size: 30, amt: {value: 0.5}};
const bvOn = () => { const e = typeof document !== 'undefined' && document.getElementById('bevelOn'); return e ? e.checked : false; };

function bvPatch(meta, force) {
  if (!force && !bvOn()) return null;
  const C = meta && meta.corners; if (!C || !C.length) return null;
  const nf = C.length / 3, key = c => Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]);
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = a => Math.hypot(a[0], a[1], a[2]);
  const T = [];
  for (let f = 0; f < nf; f++) {
    const cs = [C[f * 3], C[f * 3 + 1], C[f * 3 + 2]], p = cs.map(c => [c[0], c[1], c[2]]);
    const n = cross(sub(p[1], p[0]), sub(p[2], p[0])), l = len(n);
    T.push({cs, p, k: cs.map(key), n: l > 1e-6 ? n.map(v => v / l) : null, area: l / 2, coord: cs[0][3]});
  }
  // edge i of a triangle = the edge opposite corner i
  const E = new Map();
  T.forEach((t, ti) => { if (!t.n) return; for (let i = 0; i < 3; i++) {
    const a = t.k[(i + 1) % 3], b = t.k[(i + 2) % 3], ek = (a < b ? a + '|' + b : b + '|' + a) + '|' + t.coord;
    (E.get(ek) || E.set(ek, []).get(ek)).push([ti, i]); } });
  let edges = 0, faces = 0;
  T.forEach((t, ti) => {
    // our own room-fill remakes (corners .rf: 12-sided lamps, sconces, desk tops) are modelled already: no bevel on them
    // (user 2026-11-24: dark lines along the 0/0FF 12-sided shade facets, 30 deg apart > the 25 deg rule; then ticks on its
    // top rim, where the rim radius, a share of each triangle's height, steps at every quad diagonal)
    if (!t.n || t.cs[0].rf) return;
    const h = [0, 0, 0], th = [0, 0, 0];
    let any = false;
    for (let i = 0; i < 3; i++) {
      const a = t.k[(i + 1) % 3], b = t.k[(i + 2) % 3], ek = (a < b ? a + '|' + b : b + '|' + a) + '|' + t.coord;
      const L = (E.get(ek) || []).filter(([u]) => u !== ti && T[u].k.some(k => !t.k.includes(k)));
      if (!L.length) continue;
      // the neighbour that turns the least away from this face (a closed box: the side, not a coincident copy)
      let best = null, bc = -2;
      for (const [u, j] of L) { const c = dot(t.n, T[u].n); if (c > bc && c < 0.9999) { bc = c; best = [u, j]; } }
      if (!best || bc > Math.cos(25 * Math.PI / 180) || bc < -0.7) continue;
      const N = T[best[0]], A = t.p[(i + 1) % 3], B = t.p[(i + 2) % 3];
      // height of this face over the edge (the altitude from corner i), the radius as a share of it
      const eL = len(sub(B, A)); if (eL < 1) continue;
      const alt = 2 * t.area / eL; if (alt < 2) continue;
      const r = Math.min(BV.size, 0.3 * alt) / alt;
      const opp = N.p[best[1]], convex = dot(t.n, sub(opp, A)) < 0;
      h[i] = r; th[i] = (convex ? 1 : -1) * Math.acos(Math.max(-1, Math.min(1, bc))); any = true; edges++;
    }
    if (!any) return;
    faces++;
    t.cs.forEach((c, i) => { c.bv = [i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0, ...h, ...th]; });
  });
  BV.stats = {faces, edges};
  (meta.patchNote = meta.patchNote || []).push(`bevel: ${edges} hard edges on ${faces} faces (NOT THE GAME)`);
  return BV.stats;
}
if (typeof document !== 'undefined') {
  const e = document.getElementById('bevelOn');
  if (e) { try { const v = localStorage.getItem('bevelOn'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => {
      try { localStorage.setItem('bevelOn', e.checked ? '1' : '0'); } catch (x) {}
      if (typeof cur !== 'undefined' && cur && cur.kind === 'cat' && cur.d && !(typeof GVM !== 'undefined' && GVM.on)) loadCat(cur.d.id);
    }); }
  const s = document.getElementById('bevelAmt');
  if (s) { try { const v = localStorage.getItem('bevelAmt'); if (v !== null) s.value = v; } catch (x) {}
    const set = () => { BV.amt.value = (+s.value || 0) / 100; try { localStorage.setItem('bevelAmt', s.value); } catch (x) {} };
    s.addEventListener('input', set); set(); }
}
if (typeof module !== 'undefined') module.exports = {bvPatch, BV};
