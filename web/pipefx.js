// NOT THE GAME (option pipeFx). Round pipes and a ceiling where the game leaves them half built.
// 12/12 Hospital B1F ROOM_C_3E0 (user 2026-11-24):
//  - "add ceiling here, use the concrete texture from the wall or make one": the room has no ceiling (black above the
//    walls' top y -3000); the two lamp housings hang up to y -3231. A ceiling at y -3232 in the wall's own concrete
//    (tile 24, a 100-texel patch mirrored cell to cell so no seam shows), the colour of the wall tops x 0.75; the walls
//    and the elevator-side bulkhead rise 232 to meet it (walltop.js WT.rooms.ROOM_C_3E0, gated by this option too).
//  - "make the pipe complete, 12 sides. don't mess up UV, you can make it more round if its ellipse": the duct along the
//    x -3000 wall and over to the bulkhead (tile 1) is three faces of a 375 x 313 rounded corner; it becomes a 12-sided
//    round duct, r 170, on the same centre line (x -2575, y -2691 / z 3530), one 3-segment 90 degree bend (r 400).
//    Its texture as the game maps it: u 0..78 along every 1500 (the band repeats, the joint seams stay where the game
//    has them), v 240..254 over the visible half, mirrored over the hidden half (no seam round the duct).
//  - "the lower pipes should also be complete, 8 sided, better bends but don't put too many polys into the 90 bends":
//    the five wall pipes (tile 0, two-face prisms r 51 against the wall) become 8-sided pipes r 50 just off the wall,
//    their 90 degree bends 3 segments (r 150): the two long runs with their S-bends up to the elevator wall, the three
//    risers under the left box (one turning into it). Texture: u 224..238 over the front half (as the game's two faces),
//    mirrored behind; v 184..247 along, ping-pong at the game's density (63 texels per 1321).
//  The game's own faces of those tiles are folded away (degenerate) while the option is on, every pose (pfRepose).
//  Colours: each new corner takes the vertex colour of the nearest game corner of the face it replaces.
//  Drawn with walltop.js's material (texel x colour / 0x80, 5-bit steps, the room's OT pull). Off = exactly the game.
const PF = {
  rooms: {
    ROOM_C_3E0: {
      hide: [0, 1],
      // y -3000: the walls' top and the line the spiders crawl on (OBJ_10 at y -3000, rotation x = pi); was -3232 (over the
      // lamps) with the walls raised to it, and the spiders floated 232 under it (user 2026-11-24, spider shadows). The two
      // lamp housings (tiles 7, 8: x +-200, z -2800..-1200 / 1199..2799, y -3231..-3081) sit in recessed bays up to -3232.
      ceiling: {y: -3000, x: [-3000, 3000], z: [-4500, 4500], cell: 1500, tile: 24, uv: [30, 137, 130, 237], colTile: 22, colY: -3000, k: 0.75,
                bays: [[-250, 250, -2850, -1150], [-250, 250, 1150, 2850]], bayTop: -3232, bayK: 0.6},
      pipes: [
        {tile: 1, sides: 12, r: 170, bend: 400, back: [-1, -1, 0], around: [10, 240, 254], along: [9, 0, 78, 1500, 'repeat'],
         path: [[-2575, -2691, -4300], [-2575, -2691, 3530], [760, -2691, 3530]]},
        ...[[[-2948, -1448, -2550], [-2948, -1448, 2249], [-2948, -2248, 2249], [-2948, -2248, 4499]],
            [[-2948, -1648, -2550], [-2948, -1648, 2050], [-2948, -2448, 2050], [-2948, -2448, 4499]],
            [[-2948, 10, -2849], [-2948, -1250, -2849]],
            [[-2948, 10, -2649], [-2948, -1250, -2649]],
            [[-2948, 10, -3249], [-2948, -1649, -3249], [-2948, -1649, -2950]]].map(path =>
          ({tile: 0, sides: 8, r: 50, bend: 150, back: [-1, 0, 0], around: [9, 224, 238], along: [10, 184, 247, 1321, 'ping'], path}))]}},
  grp: null, sig: '', cut: [], stat: {}};
function pfOn() { const e = document.getElementById('pipeFx'); return !e || e.checked; }
// walltop.js gate for the 12/12 wall raise (walls up 232 to the old ceiling at -3232): off since the ceiling moved down
// to the walls' own top (-3000); kept switchable (PF.raise = true + a ceiling y of -3232 brings it back)
function pfRaiseOn() { return pfOn() && !!PF.raise; }
const pfV = {add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k], dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]};
// centre line with rounded corners: [{p, t, s}] (arc length s); a corner of angle th gets round(th / 90deg x 3) segments
function pfCentre(path, rb) {
  const V = pfV, out = [], push = (p, t) => { const s = out.length ? out[out.length - 1].s + Math.hypot(...V.sub(p, out[out.length - 1].p)) : 0; out.push({p, t, s}); };
  push(path[0], V.norm(V.sub(path[1], path[0])));
  for (let i = 1; i + 1 < path.length; i++) {
    const P = path[i], d0 = V.norm(V.sub(P, path[i - 1])), d1 = V.norm(V.sub(path[i + 1], P));
    const th = Math.acos(Math.max(-1, Math.min(1, V.dot(d0, d1)))); if (th < 1e-3) continue;
    const l0 = Math.hypot(...V.sub(P, path[i - 1])), l1 = Math.hypot(...V.sub(path[i + 1], P));
    const t = Math.min(rb * Math.tan(th / 2), 0.45 * Math.min(l0, l1)), r = t / Math.tan(th / 2);
    const n = V.norm(V.sub(d1, V.mul(d0, V.dot(d0, d1)))), T0 = V.sub(P, V.mul(d0, t)), Cc = V.add(T0, V.mul(n, r));
    const m = Math.max(1, Math.round(th / (Math.PI / 2) * 3));
    for (let j = 0; j <= m; j++) { const f = th * j / m;
      push(V.add(Cc, V.mul(V.add(V.mul(n, -Math.cos(f)), V.mul(d0, Math.sin(f))), r)), V.norm(V.add(V.mul(d0, Math.cos(f)), V.mul(n, Math.sin(f))))); }
  }
  push(path[path.length - 1], V.norm(V.sub(path[path.length - 1], path[path.length - 2])));
  return out;
}
// rotation of v about the axis taking a to b (Rodrigues), for the parallel-transport frame
function pfTransport(v, a, b) {
  const V = pfV, ax = V.cross(a, b), s = Math.hypot(...ax), c = V.dot(a, b); if (s < 1e-9) return v;
  const k = V.mul(ax, 1 / s);
  return V.add(V.add(V.mul(v, c), V.mul(V.cross(k, v), s)), V.mul(k, V.dot(k, v) * (1 - c)));
}
function pfTube(S, A, near, P, U, Cl) {
  const V = pfV, cl = pfCentre(S.path, S.bend), [, a0, a1, L, mode] = S.along;
  // stations: the centre samples plus the texture's turn points (k x L), a repeat seam as two stations
  const st = [], L1 = cl[cl.length - 1].s;
  const at = s => { let k = 0; while (k + 2 < cl.length && cl[k + 1].s < s) k++; const A0 = cl[k], B0 = cl[k + 1], f = (s - A0.s) / ((B0.s - A0.s) || 1);
    return {p: V.lerp(A0.p, B0.p, f), t: V.norm(V.lerp(A0.t, B0.t, f)), s}; };
  const cuts = []; for (let s = L; s < L1 - 1; s += L) cuts.push(s);
  const all = cl.map(c => ({...c})); for (const s of cuts) all.push({...at(s), cut: 1});
  all.sort((p, q) => p.s - q.s || (p.cut ? 1 : -1));
  const val = (s, end) => { const q = s / L;
    if (mode === 'ping') { const r = q % 2; return r <= 1 ? a0 + (a1 - a0) * r : a1 - (a1 - a0) * (r - 1); }
    const fr = q - Math.floor(q); return end && fr < 1e-6 && q > 0.5 ? a1 : a0 + (a1 - a0) * fr; };
  for (const x of all) if (x.cut && mode === 'repeat') { st.push({...x, v: a1, brk: 0}); st.push({...x, v: a0, brk: 1}); }
    else st.push({...x, v: val(x.s, false)});
  // frames
  let N = V.norm(V.sub(S.back, V.mul(st[0].t, V.dot(S.back, st[0].t))));
  for (let i = 0; i < st.length; i++) { if (i) N = V.norm(pfTransport(N, st[i - 1].t, st[i].t)); st[i].N = N; st[i].B = V.cross(st[i].t, N); }
  const n = S.sides, half = n / 2, ring = st.map(x => [...Array(n).keys()].map(j => {
    const a = Math.PI / 2 + 2 * Math.PI * j / n, d = V.add(V.mul(x.N, Math.cos(a)), V.mul(x.B, Math.sin(a)));
    const p = V.add(x.p, V.mul(d, S.r)), f = j <= half ? j / half : (n - j) / half, ar = S.around[1] + (S.around[2] - S.around[1]) * f;
    const uv = S.around[0] === 9 ? [ar, x.v] : [x.v, ar];
    return {p, uv, c: near(p, S.tile)}; }));
  let tris = 0;
  for (let i = 0; i + 1 < st.length; i++) {
    if (st[i + 1].brk) continue;   // the repeat seam: two stations at one place, not joined
    if (Math.hypot(...V.sub(st[i + 1].p, st[i].p)) < 1e-3) continue;
    for (let j = 0; j < n; j++) {
      const q = [ring[i][j], ring[i][(j + 1) % n], ring[i + 1][j], ring[i + 1][(j + 1) % n]];
      for (const k of [0, 1, 2, 2, 1, 3]) { const v = q[k]; P.push(v.p[0], -v.p[1], -v.p[2]); U.push(...wtUv(A, S.tile, v.uv[0], v.uv[1])); Cl.push(...v.c); }
      tris += 2;
    }
  }
  return tris;
}
function pfBuild(id) {
  const R = PF.rooms[id], C = cur.d.corners, A = cur.d.atlas; if (!R || !C || !A || typeof wtMesh !== 'function') return null;
  let rm = null; scene.traverse(o => { if (!rm && o.isMesh && o.geometry.attributes.otb && o.material.map) rm = o; });
  if (!rm) return null;
  const src = {}; for (const c of C) if (R.hide.includes(c[8])) (src[c[8]] = src[c[8]] || []).push(c);
  const near = (p, tile) => { let b = null, bd = 1e18; for (const c of src[tile] || []) { const d = (c[0] - p[0]) ** 2 + (c[1] - p[1]) ** 2 + (c[2] - p[2]) ** 2; if (d < bd) { bd = d; b = c; } }
    return b ? [b[11] / 128, b[12] / 128, b[13] / 128] : [0.5, 0.5, 0.5]; };
  const P = [], U = [], Cl = []; let tris = 0;
  for (const S of R.pipes || []) tris += pfTube(S, A, near, P, U, Cl);
  const Ce = R.ceiling;
  if (Ce) {
    const tc = C.filter(c => c[8] === Ce.colTile && Math.abs(c[1] - Ce.colY) < 1), col = [11, 12, 13].map(k => {
      const v = tc.map(c => c[k]).sort((p, q) => p - q); return (v.length ? v[v.length >> 1] : 64) / 128 * Ce.k; });
    const [u0, v0, u1, v1] = Ce.uv, B = Ce.bays || [];
    // texel of a ceiling point: the 100-texel patch mirrored cell to cell (s: position along, o: the grid origin; the cell
    // of the piece's centre decides the mirror, so a piece split at a bay edge keeps the cell's mapping)
    const tx = (s, o, mid, a0, a1) => { const c = Math.floor((mid - o) / Ce.cell), f = (s - o) / Ce.cell - c; return c % 2 ? a1 - (a1 - a0) * f : a0 + (a1 - a0) * f; };
    const quad = (q, y, colK) => { for (const k of [0, 1, 2, 2, 1, 3]) { const v = q[k]; P.push(v[0], -v[1], -v[2]); U.push(...wtUv(A, Ce.tile, v[3], v[4])); Cl.push(...col.map(c => c * colK)); } tris += 2; };
    const brk = (lo, hi, extra) => { const b = new Set([lo, hi]); for (let v = lo; v < hi; v += Ce.cell) b.add(v); for (const e of extra) if (e > lo && e < hi) b.add(e); return [...b].sort((p, q) => p - q); };
    const XB = brk(Ce.x[0], Ce.x[1], B.flatMap(b => [b[0], b[1]])), ZB = brk(Ce.z[0], Ce.z[1], B.flatMap(b => [b[2], b[3]]));
    const flat = (x, x1, z, z1, y, colK) => { const mx = (x + x1) / 2, mz = (z + z1) / 2, U_ = s => tx(s, Ce.x[0], mx, u0, u1), V_ = s => tx(s, Ce.z[0], mz, v0, v1);
      quad([[x, y, z, U_(x), V_(z)], [x1, y, z, U_(x1), V_(z)], [x, y, z1, U_(x), V_(z1)], [x1, y, z1, U_(x1), V_(z1)]], y, colK); };
    for (let i = 0; i + 1 < XB.length; i++) for (let j = 0; j + 1 < ZB.length; j++) {
      const x = XB[i], x1 = XB[i + 1], z = ZB[j], z1 = ZB[j + 1], mx = (x + x1) / 2, mz = (z + z1) / 2;
      if (B.some(b => mx > b[0] && mx < b[1] && mz > b[2] && mz < b[3])) continue;   // the bay opening
      flat(x, x1, z, z1, Ce.y, 1);
    }
    for (const b of B) {   // each bay: four sides from the ceiling up to bayTop, and its top, a little darker (in the recess)
      const y0 = Ce.y, y1 = Ce.bayTop, k = Ce.bayK || 1, hv = (y0 - y1) / Ce.cell * (v1 - v0);
      flat(b[0], b[1], b[2], b[3], y1, k);
      for (const [ax, az, bx, bz] of [[b[0], b[2], b[1], b[2]], [b[1], b[2], b[1], b[3]], [b[1], b[3], b[0], b[3]], [b[0], b[3], b[0], b[2]]]) {
        const L = Math.hypot(bx - ax, bz - az), ua = u0, ub = u0 + (u1 - u0) * Math.min(1, L / Ce.cell);
        quad([[ax, y0, az, ua, v0], [bx, y0, bz, ub, v0], [ax, y1, az, ua, v0 + hv], [bx, y1, bz, ub, v0 + hv]], y0, k);
      }
    }
  }
  const otMin = (() => { const a = rm.geometry.attributes.otb.array; let mn = 1e9; for (const v of a) mn = Math.min(mn, v); return mn; })();
  // per vertex: the game coord (submesh) of the nearest face it replaces / the wall it tops, for the submesh wash (geomodes.js)
  const ref = Object.values(src).flat().concat(Ce ? C.filter(c => c[8] === Ce.colTile) : []), Pc = [];
  for (let i = 0; i < P.length; i += 3) { let b = 0, bd = 1e18; for (const c of ref) { const d = (c[0] - P[i]) ** 2 + (c[1] + P[i + 1]) ** 2 + (c[2] + P[i + 2]) ** 2; if (d < bd) { bd = d; b = c[3]; } } Pc.push(b); }
  const m = wtMesh(P, U, Cl, rm, otMin, Pc); m.userData.notTheGame = 'pipefx';
  const grp = new THREE.Group(); grp.add(m); grp.userData.notTheGame = 'pipefx';
  pfHide(R); PF.stat = {room: id, tris, folded: PF.cut.reduce((n, c) => n + c.list.length, 0)};
  return grp;
}
// fold the game faces of R.hide tiles (every room mesh: its corners cs[i][8] = atlas tile); repeated after every pose
function pfHide(R) {
  PF.cut = [];
  for (const m of meshes) {
    const cs = m.userData.cs, g = m.geometry; if (!cs) continue;
    const list = []; for (let i = 0; i + 2 < cs.length; i += 3) if (R.hide.includes(cs[i][8])) list.push(i);
    if (!list.length) continue;
    const X = g.index; PF.cut.push({g, list, idx: X ? list.map(i => [X.array[i], X.array[i + 1], X.array[i + 2]]) : null});
  }
  pfRepose();
}
function pfRepose() {
  for (const c of PF.cut) {
    const X = c.g.index, A = c.g.attributes.position.array;
    if (X) { for (const i of c.list) X.array[i + 1] = X.array[i + 2] = X.array[i]; X.needsUpdate = true; }
    else { for (const i of c.list) for (let k = 3; k < 9; k++) A[i * 3 + k] = A[i * 3 + (k % 3)]; c.g.attributes.position.needsUpdate = true; }
  }
}
function pfClear() {
  for (const c of PF.cut) if (c.idx) { const X = c.g.index; c.list.forEach((i, j) => X.array.set(c.idx[j], i)); X.needsUpdate = true; }
  const hadNonIdx = PF.cut.some(c => !c.idx); PF.cut = [];
  if (hadNonIdx && typeof cur !== 'undefined' && cur && typeof catApplyFrame === 'function') try { catApplyFrame(); } catch (e) {}
  if (!PF.grp) return;
  PF.grp.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  if (PF.grp.parent) PF.grp.parent.remove(PF.grp);
  PF.grp = null;
}
function pfTick() {
  requestAnimationFrame(pfTick);
  if (PF.grp) {
    const on = typeof OT_BIAS_UNITS !== 'undefined' && (!document.getElementById('otbias') || document.getElementById('otbias').checked);
    PF.grp.traverse(o => { if (o.isMesh && o.material.uniforms && o.material.uniforms.uPull) o.material.uniforms.uPull.value = on ? o.userData.otMin * OT_BIAS_UNITS : 0; });
  }
  const id = typeof cur !== 'undefined' && cur && cur.d && cur.d.id, R = pfOn() && id && PF.rooms[id];
  const sig = R ? id + '|' + (cur.d.corners ? cur.d.corners.length : 0) + '|' + (typeof meshes !== 'undefined' && meshes[0] ? meshes[0].geometry.id : 0) : '';
  if (sig !== PF.sig || (PF.grp && PF.grp.parent !== scene)) {
    pfClear(); PF.sig = sig;
    if (R && typeof scene !== 'undefined') { PF.grp = pfBuild(id); if (PF.grp) scene.add(PF.grp); }
  }
}
requestAnimationFrame(pfTick);
{
  const e = document.getElementById('pipeFx');
  if (e) { try { const v = localStorage.getItem('pipeFx'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('pipeFx', e.checked ? '1' : '0'); } catch (x) {} }); }
}
