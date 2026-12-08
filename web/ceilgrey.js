// NOT THE GAME (option ceilGrey "grey ceilings", F10 Lighting and effects, default on; user 2026-11-01: "make blue
// ceilings the same grey colour as textured ceiling surfaces so that they smoothly transition between darker and lighter
// areas while keeping the ceiling light as it is now").
// What the blue is (measured 12/1 = ROOM_C_056): every ceiling face is textured (997 faces, 0 untextured). The ceiling
// at y -3000 is grey tile 4 quads (CLUT 336,482: a grey ramp 40..168) between light pools drawn with tile 36, whose CLUT
// (384,482, models/ROOM_C_056.clut.json row 482 = the game's own VRAM) is a teal ramp, G = B = R + 8 (0/8/8 ..
// 72/80/80). So the blue is the disc's texture, not our renderer: the pool's dark rim draws (0,7,7) beside the grey
// tile's (10,10,10) and the hue jumps at the seam (the user's screenshot).
// What this does: per room, ceiling faces (horizontal, a horizontal face >= 1200 below, opaque, textured) whose texels
// are blue/teal (B - R >= 4 on most texels) get those texels greyed IN THE ATLAS (so every renderer - catalog, fps,
// roomopt packed/upscaled - shows it, and the game's VRAM sync is re-greyed after each write: gamevm.js gvmVram).
// Target: the adjacent grey ceiling faces as rendered (texel luma x vertex colour / 128, averaged over their texels), per
// atlas tile. Each teal texel's luma L maps linearly [Lmin..Lmax] -> [target x 128 / V .. Lmax] (V = the pool faces'
// mean vertex colour): the pool's rim draws the neighbour's grey, its bright centre under the lamp keeps its brightness.
// Semi-transparent faces (the lamp glow, flags & 4) and texels any other face samples are left as they are.
// Off: the saved original texels go back.
const CG = {plans: {}, saved: null, id: null};
function cgOn() { const e = typeof document !== 'undefined' && document.getElementById('ceilGrey'); return e ? e.checked : true; }
const cgLuma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const cgBlue = (r, g, b) => b - r >= 4 && b >= g - 6;   // blue / teal, not green
// texels of a face's uv triangle (inclusive edges), as atlas offsets / 4, each once, scan order v then u; fn(offset).
// Inlined edge tests, no allocation per texel: the Set-per-face version took 54 ms of a 100-120 ms cgPlan on 13/5
// (76 ceiling faces, 96k texels), a hitch on every first arrival in a room (measured 2026-11-05).
const CG_S = [0.5, 0.5, 0, 0, 1, 0, 0, 1, 1, 1];
function cgEach(c, A, fn) {
  const cols = A.w / 256, t = c[0][8], ox = (t % cols) * 256, oy = Math.floor(t / cols) * 256;
  const x0 = c[0][9], y0 = c[0][10], x1 = c[1][9], y1 = c[1][10], x2 = c[2][9], y2 = c[2][10];
  const u0 = Math.max(0, Math.floor(Math.min(x0, x1, x2))), u1 = Math.min(255, Math.ceil(Math.max(x0, x1, x2)));
  const v0 = Math.max(0, Math.floor(Math.min(y0, y1, y2))), v1 = Math.min(255, Math.ceil(Math.max(y0, y1, y2)));
  const ar = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
  for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
    let inside = ar === 0;
    // sample the texel centre and its corners: a texel any part of which the triangle covers
    for (let s = 0; !inside && s < 10; s += 2) {
      const x = u + CG_S[s] - 0.5, y = v + CG_S[s + 1] - 0.5;
      if (((x1 - x0) * (y - y0) - (y1 - y0) * (x - x0)) * ar >= -1e-6 && ((x2 - x1) * (y - y1) - (y2 - y1) * (x - x1)) * ar >= -1e-6 &&
          ((x0 - x2) * (y - y2) - (y0 - y2) * (x - x2)) * ar >= -1e-6) inside = true;
    }
    if (inside) fn((oy + v) * A.w + ox + u);
  }
}
function cgTexels(c, A, out) { cgEach(c, A, i => out.add(i)); return out; }
// The room's plan: {tiles: {tile: {set: [texel offsets], L0, L1, T}}, faces, rows} or null
function cgPlan(meta, px) {
  const C = meta.corners, A = meta.atlas, nf = C.length / 3;
  if (!A || !C || !nf || A.tiles.some(t => t.vram)) return null;
  const F = [];
  for (let f = 0; f < nf; f++) {
    const c = [C[f * 3], C[f * 3 + 1], C[f * 3 + 2]];
    const ax = c[1][0] - c[0][0], ay = c[1][1] - c[0][1], az = c[1][2] - c[0][2], bx = c[2][0] - c[0][0], by = c[2][1] - c[0][1], bz = c[2][2] - c[0][2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx, nl = Math.hypot(nx, ny, nz) || 1;
    F.push({f, c, hor: Math.abs(ny) / nl > 0.97, y: (c[0][1] + c[1][1] + c[2][1]) / 3,
            cx: (c[0][0] + c[1][0] + c[2][0]) / 3, cz: (c[0][2] + c[1][2] + c[2][2]) / 3});
  }
  const H = F.filter(o => o.hor);
  const inXZ = (o, x, z) => {
    const p = o.c, s = (a, b) => (b[0] - a[0]) * (z - a[2]) - (b[2] - a[2]) * (x - a[0]);
    const d0 = s(p[0], p[1]), d1 = s(p[1], p[2]), d2 = s(p[2], p[0]);
    return (d0 >= 0 && d1 >= 0 && d2 >= 0) || (d0 <= 0 && d1 <= 0 && d2 <= 0);
  };
  // ceiling: horizontal, opaque, textured, with a horizontal face at least 1200 below (y grows down) under its centre
  // (semi-transparent ceiling faces are kept: 12/1 draws an additive copy of the same pool texture over the opaque one
  // at the lamp, faces 993-996; they never set the target and their texels are greyed only when they are blue too)
  const ceil = H.filter(o => o.c[0][8] >= 0 && H.some(q => q.y > o.y + 1200 && inXZ(q, o.cx, o.cz)));
  if (!ceil.length) return null;
  const P = px, colOf = o => (o.c[0][14] & 1) ? 1 : (o.c.reduce((s, v) => s + cgLuma(v[11], v[12], v[13]), 0) / 3) / 128;
  for (const o of ceil) {
    const S = []; cgEach(o.c, A, i => S.push(i));   // one face's texels are distinct: an array, not a Set
    let n = 0, nb = 0, sl = 0;
    for (const i of S) { const k = i * 4; if (!P[k + 3]) continue; n++; if (cgBlue(P[k], P[k + 1], P[k + 2])) nb++; sl += cgLuma(P[k], P[k + 1], P[k + 2]); }
    o.S = S; o.n = n; o.blue = n > 0 && nb / n >= 0.7; o.L = n ? sl / n : 0;
    // grey: no texel leans blue / teal and the face is not tinted by its vertex colours
    let grey = n > 0;
    if (grey) for (const i of S) { const k = i * 4; if (P[k + 3] && Math.max(P[k], P[k + 1], P[k + 2]) - Math.min(P[k], P[k + 1], P[k + 2]) > 12) { grey = false; break; } }
    o.abr = !!(o.c[0][14] & 4);
    o.grey = grey && !o.blue && !o.abr;
  }
  // a tile is greyed when an opaque blue ceiling face uses it; semi-transparent blue ceiling faces on that tile join it
  const opT = new Set(ceil.filter(o => o.blue && !o.abr).map(o => o.c[0][8]));
  const blue = ceil.filter(o => o.blue && opT.has(o.c[0][8]));
  cgPlan.why = {ceil: ceil.length, blueOpaque: ceil.filter(o => o.blue && !o.abr).length, grey: ceil.filter(o => o.grey).length, rej: []};
  if (!blue.length) return null;
  // texels any other (not blue-ceiling) face samples: never touched
  // (only faces on the blue faces' tiles: a face's texels stay inside its own tile, and only those tiles' texels are
  // looked up. Rasterising every face of the room took most of cgPlan's 340 ms on 8/0BF, 2026-11-25;
  // window.CG_OTHER_ALL = true: every face, as before)
  const other = new Set(), mine = new Set(blue.map(o => o.f)), bt = new Set(blue.map(o => o.c[0][8]));
  for (const o of F) if (!mine.has(o.f) && o.c[0][8] >= 0 && (window.CG_OTHER_ALL === true || bt.has(o.c[0][8]))) cgTexels(o.c, A, other);
  const vk = v => Math.round(v[0]) + ',' + Math.round(v[1]) + ',' + Math.round(v[2]);
  const greyAt = new Map();   // vertex key -> grey ceiling faces there
  for (const o of ceil) if (o.grey) for (const v of o.c) { const k = vk(v); if (!greyAt.has(k)) greyAt.set(k, []); greyAt.get(k).push(o); }
  const byTile = {};
  for (const o of blue) (byTile[o.c[0][8]] = byTile[o.c[0][8]] || []).push(o);
  const tiles = {}; let faces = 0;
  for (const [t, os] of Object.entries(byTile)) {
    // the grey neighbours (sharing a corner at the same height) of this tile's pools, as rendered
    const nb = new Set();
    for (const o of os) for (const v of o.c) for (const q of greyAt.get(vk(v)) || []) if (Math.abs(q.y - o.y) < 60) nb.add(q);
    // T-junctions: a grey face's corner on a pool face's edge (or the other way round), within 20 units, same height
    if (!nb.size) {
      const onEdge = (p, a, b) => { const ex = b[0] - a[0], ez = b[2] - a[2], l2 = ex * ex + ez * ez || 1;
        const s = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[2] - a[2]) * ez) / l2));
        return Math.hypot(a[0] + ex * s - p[0], a[2] + ez * s - p[2]) < 20; };
      const touch = (o, q) => o.c.some(v => q.c.some((a, j) => onEdge(v, a, q.c[(j + 1) % 3])));
      for (const o of os) for (const q of ceil) if (q.grey && Math.abs(q.y - o.y) < 60 && (touch(o, q) || touch(q, o))) nb.add(q);
    }
    if (!nb.size) { cgPlan.why.rej.push('t' + t + ': no grey neighbour'); continue; }
    let tw = 0, tn = 0;
    for (const q of nb) { tw += q.L * colOf(q) * q.n; tn += q.n; }
    const op = os.filter(o => !o.abr), T = tw / tn, V = op.reduce((s, o) => s + colOf(o), 0) / op.length;
    const set = [];
    let L0 = 1e9, L1 = -1, shared = 0, all = 0;
    for (const o of os) for (const i of o.S) {
      all++;
      if (other.has(i)) { shared++; continue; }
      const k = i * 4; if (!P[k + 3] || !cgBlue(P[k], P[k + 1], P[k + 2])) continue;
      set.push(i); const L = cgLuma(P[k], P[k + 1], P[k + 2]); if (L < L0) L0 = L; if (L > L1) L1 = L;
    }
    if (!set.length) continue;
    // every texel of the pool greyed or none: texels other faces also sample stay blue, and a pool that keeps some
    // (11/x B_19B: 15% shared with its bevels) came out patchy grey-and-teal
    if (shared > 0.05 * all) { cgPlan.why.rej.push('t' + t + ': shared ' + (shared / all * 100).toFixed(1) + '%'); continue; }
    // a shading pool fades into the ceiling: its darkest texel, drawn, is near the neighbours' grey. A lamp does not
    // (2/x 2F9 tube strips: rim 39 drawn vs ceiling 68; 12/0 C_000 panels: 70 vs 124; 17/0 11_000 trims: 56 vs 35):
    // those stay blue-white, they are the lights. 12/1 C_056 pool: 4.0 vs 9.8; 11/x B_19B panel: 10.3 vs 7.7.
    // and its blue texels are a dark ramp: a lamp's blue-white tube / panel texels reach 150-242 (10/x 344, 11/x 0DC,
    // 12/x 269), the pools 80 (12/1) and 116 (11/x 19B)
    if (L1 > 130) { cgPlan.why.rej.push('t' + t + ': bright ' + L1.toFixed(1)); continue; }
    if (Math.abs(L0 * V - T) > Math.max(8, 0.35 * T)) { cgPlan.why.rej.push('t' + t + ': rim ' + (L0 * V).toFixed(1) + ' vs ' + T.toFixed(1)); continue; }
    const uniq = Array.from(new Set(set));
    tiles[t] = {set: uniq, L0, L1, T, V, rim: Math.min(255, T / Math.max(V, 1e-3)), faces: os.length, nb: nb.size, fi: os.map(o => o.f)};
    faces += os.length;
  }
  return faces ? {tiles, faces} : null;
}
// grey the plan's texels in px (only texels still blue: a second call after the game's VRAM sync redoes just those)
function cgPaint(plan, px, saved) {
  let n = 0;
  for (const p of Object.values(plan.tiles)) {
    const rim = Math.min(p.rim, p.L1), k1 = p.L1 > p.L0 ? (p.L1 - rim) / (p.L1 - p.L0) : 0;
    for (const i of p.set) {
      const k = i * 4, r = px[k], g = px[k + 1], b = px[k + 2];
      if (!px[k + 3] || !cgBlue(r, g, b)) continue;
      if (saved) saved.set(i, [r, g, b]);
      const L = cgLuma(r, g, b), y = Math.max(0, Math.min(255, Math.round(rim + (L - p.L0) * k1)));
      px[k] = px[k + 1] = px[k + 2] = y; n++;
    }
  }
  return n;
}
// the live room: plan once per model id, paint after the load and after every VRAM write (gamevm.js gvmVram)
function cgApply() {
  if (typeof cur === 'undefined' || !cur || cur.kind !== 'cat' || !cur.d || !/^(ROOM|LOC)_/.test(cur.d.id)) return;
  const tx = cur.srcTex || cur.tex; if (!tx || !tx.image) return;
  const px = tx.image.data, id = cur.d.id;
  if (CG.id !== id || CG.px !== px) { CG.id = id; CG.px = px; CG.saved = new Map(); }
  if (!(id in CG.plans)) {
    // planned on the original texels: put back whatever this page greyed first
    for (const [i, q] of CG.saved) { px[i * 4] = q[0]; px[i * 4 + 1] = q[1]; px[i * 4 + 2] = q[2]; }
    try { CG.plans[id] = cgPlan(cur.d, px); } catch (e) { CG.plans[id] = null; console.warn('ceilGrey', e); }
  }
  const plan = CG.plans[id]; if (!plan) return;
  if (cgOn()) { if (cgPaint(plan, px, CG.saved)) tx.needsUpdate = true; }
  else if (CG.saved.size) {
    for (const [i, q] of CG.saved) { px[i * 4] = q[0]; px[i * 4 + 1] = q[1]; px[i * 4 + 2] = q[2]; }
    CG.saved.clear(); tx.needsUpdate = true;
  }
}
if (typeof document !== 'undefined') {
  const e = document.getElementById('ceilGrey');
  if (e) { try { const v = localStorage.getItem('ceilGrey'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('ceilGrey', e.checked ? '1' : '0'); } catch (x) {} cgApply(); }); }
}
if (typeof module !== 'undefined') module.exports = {cgPlan, cgPaint, cgLuma};
