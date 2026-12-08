// aobake_w.js - the ray caster of the baked room AO (aobake.js; NOT THE GAME). One worker per share of the texels.
// init: the room copy's triangles (game space), their texture uv, textured flags and the room texture's cut-out mask
//       (1 bit per texel, alpha >= 0.5); a BVH over them (median split, 4 triangles a leaf).
// run:  per texel (position, normal, own triangle) the live AO's kernel points, turned per texel: occluded share of the
//       points whose ray from the texel is blocked before it (cut-out texels let the ray through), ao = (1 - share) ^ pw.
let G = null;
onmessage = e => {
  const m = e.data;
  if (m.type === 'init') { G = build(m); postMessage({type: 'ready'}); }
  else if (m.type === 'run') run(m);
};

function build(m) {
  const P = m.P, n = P.length / 9, idx = new Uint32Array(n), cen = new Float32Array(n * 3);
  for (let t = 0; t < n; t++) { idx[t] = t; for (let k = 0; k < 3; k++) cen[t * 3 + k] = (P[t * 9 + k] + P[t * 9 + 3 + k] + P[t * 9 + 6 + k]) / 3; }
  const B = new Float32Array(Math.max(2, 2 * n) * 6), L = new Int32Array(Math.max(2, 2 * n)), C = new Int32Array(Math.max(2, 2 * n));
  let nn = 1;
  const work = [[0, n, 0]];
  while (work.length) {
    const [s, e, nd] = work.pop();
    let x0 = 1e30, y0 = 1e30, z0 = 1e30, x1 = -1e30, y1 = -1e30, z1 = -1e30, c0 = [1e30, 1e30, 1e30], c1 = [-1e30, -1e30, -1e30];
    for (let i = s; i < e; i++) {
      const o = idx[i] * 9;
      for (let v = 0; v < 9; v += 3) {
        const x = P[o + v], y = P[o + v + 1], z = P[o + v + 2];
        if (x < x0) x0 = x; if (y < y0) y0 = y; if (z < z0) z0 = z; if (x > x1) x1 = x; if (y > y1) y1 = y; if (z > z1) z1 = z;
      }
      for (let k = 0; k < 3; k++) { const c = cen[idx[i] * 3 + k]; if (c < c0[k]) c0[k] = c; if (c > c1[k]) c1[k] = c; }
    }
    B.set([x0, y0, z0, x1, y1, z1], nd * 6);
    if (e - s <= 4) { L[nd] = s; C[nd] = e - s; continue; }
    const ax = c1[0] - c0[0] >= c1[1] - c0[1] && c1[0] - c0[0] >= c1[2] - c0[2] ? 0 : c1[1] - c0[1] >= c1[2] - c0[2] ? 1 : 2;
    const sub = Array.from(idx.subarray(s, e)).sort((a, b) => cen[a * 3 + ax] - cen[b * 3 + ax]);
    idx.set(sub, s);
    const mid = (s + e) >> 1, l = nn; nn += 2;
    L[nd] = l; C[nd] = 0;
    work.push([s, mid, l], [mid, e, l + 1]);
  }
  // the triangles in leaf order: edges for Moller-Trumbore, uv, flags
  const T = new Float32Array(n * 9), U = new Float32Array(n * 6), X = new Uint8Array(n), ID = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const t = idx[i], o = t * 9;
    T[i * 9] = P[o]; T[i * 9 + 1] = P[o + 1]; T[i * 9 + 2] = P[o + 2];
    for (let k = 0; k < 3; k++) { T[i * 9 + 3 + k] = P[o + 3 + k] - P[o + k]; T[i * 9 + 6 + k] = P[o + 6 + k] - P[o + k]; }
    for (let k = 0; k < 6; k++) U[i * 6 + k] = m.UV[t * 6 + k];
    X[i] = m.TX[t]; ID[i] = t;
  }
  return {B, L, C, T, U, X, ID, mask: m.mask, mw: m.mw, mh: m.mh, stack: new Int32Array(256)};
}

function opaque(i, b1, b2) {
  if (!G.X[i] || !G.mask) return true;
  const U = G.U, o = i * 6, b0 = 1 - b1 - b2;
  const u = b0 * U[o] + b1 * U[o + 2] + b2 * U[o + 4], v = b0 * U[o + 1] + b1 * U[o + 3] + b2 * U[o + 5];
  const x = Math.min(G.mw - 1, Math.max(0, Math.floor(u * G.mw))), y = Math.min(G.mh - 1, Math.max(0, Math.floor(v * G.mh)));
  const p = y * G.mw + x;
  return (G.mask[p >> 3] >> (p & 7)) & 1;
}

// the nearest opaque hit in (1e-3, tmax), skipping the texel's own triangle; tmax when none
function cast(ox, oy, oz, dx, dy, dz, tmax, self) {
  const {B, L, C, T, ID, stack} = G;
  const ix = 1 / (dx || 1e-12), iy = 1 / (dy || 1e-12), iz = 1 / (dz || 1e-12);
  let best = tmax, sp = 0; stack[sp++] = 0;
  while (sp) {
    const nd = stack[--sp], o = nd * 6;
    let a = (B[o] - ox) * ix, b = (B[o + 3] - ox) * ix, tn = a < b ? a : b, tf = a < b ? b : a;
    a = (B[o + 1] - oy) * iy; b = (B[o + 4] - oy) * iy; if (a > b) { const s = a; a = b; b = s; } if (a > tn) tn = a; if (b < tf) tf = b;
    a = (B[o + 2] - oz) * iz; b = (B[o + 5] - oz) * iz; if (a > b) { const s = a; a = b; b = s; } if (a > tn) tn = a; if (b < tf) tf = b;
    if (tf < 0 || tn > tf || tn > best) continue;
    const c = C[nd];
    if (!c) { const l = L[nd]; stack[sp++] = l; stack[sp++] = l + 1; continue; }
    for (let i = L[nd], e = L[nd] + c; i < e; i++) {
      if (ID[i] === self) continue;
      const q = i * 9, e1x = T[q + 3], e1y = T[q + 4], e1z = T[q + 5], e2x = T[q + 6], e2y = T[q + 7], e2z = T[q + 8];
      const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (det > -1e-9 && det < 1e-9) continue;
      const inv = 1 / det, sx = ox - T[q], sy = oy - T[q + 1], sz = oz - T[q + 2];
      const u = (sx * px + sy * py + sz * pz) * inv; if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
      const v = (dx * qx + dy * qy + dz * qz) * inv; if (v < 0 || u + v > 1) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (t <= 1e-3 || t >= best) continue;
      if (!opaque(i, u, v)) continue;
      best = t;
    }
  }
  return best;
}

function run(m) {
  // the live AO pass's own test (aoroom.js), in world space: its kernel points (aoKernel: hemisphere, scale 0.1..1 with
  // more near the centre) at p + kernel * rad; a point counts as occluded when the room surface lies between p and it
  // (the screen pass asks "is a surface nearer the camera than the point"; here the ray from p to the point is cast)
  const X = m.tex, n = X.length / 7, out = new Float32Array(n), S = m.K.length / 3, rad = m.rad, pw = m.pw;
  const D = new Float32Array(S * 3), DL = new Float32Array(S);
  for (let i = 0; i < S; i++) {
    const l = Math.hypot(m.K[i * 3], m.K[i * 3 + 1], m.K[i * 3 + 2]) || 1;
    D[i * 3] = m.K[i * 3] / l; D[i * 3 + 1] = m.K[i * 3 + 1] / l; D[i * 3 + 2] = m.K[i * 3 + 2] / l; DL[i] = l * rad;
  }
  let last = performance.now();
  for (let k = 0; k < n; k++) {
    const o = k * 7, nx = X[o + 3], ny = X[o + 4], nz = X[o + 5], self = X[o + 6];
    const ox = X[o] + nx * m.bias, oy = X[o + 1] + ny * m.bias, oz = X[o + 2] + nz * m.bias;
    // tangent frame, turned by a per-texel angle (golden ratio sequence on the texel index)
    let ax = 0, ay = 1, az = 0; if (Math.abs(ny) > 0.9) { ax = 1; ay = 0; }
    let tx = ay * nz - az * ny, ty = az * nx - ax * nz, tz = ax * ny - ay * nx; const tl = Math.hypot(tx, ty, tz); tx /= tl; ty /= tl; tz /= tl;
    const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
    const an = ((m.base + k) * 0.6180339887 % 1) * 2 * Math.PI, ca = Math.cos(an), sa = Math.sin(an);
    let occ = 0;
    for (let i = 0; i < S; i++) {
      const lx = D[i * 3] * ca - D[i * 3 + 1] * sa, ly = D[i * 3] * sa + D[i * 3 + 1] * ca, lz = D[i * 3 + 2];
      const dx = tx * lx + bx * ly + nx * lz, dy = ty * lx + by * ly + ny * lz, dz = tz * lx + bz * ly + nz * lz;
      if (cast(ox, oy, oz, dx, dy, dz, DL[i], self) < DL[i]) occ++;
    }
    out[k] = Math.pow(Math.max(0, 1 - occ / S), pw);
    if ((k & 255) === 255 && performance.now() - last > 250) { last = performance.now(); postMessage({type: 'progress', done: k + 1}); }
  }
  postMessage({type: 'done', out}, [out.buffer]);
}
