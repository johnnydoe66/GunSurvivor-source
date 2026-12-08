// NOT THE GAME (option candle3d "3D candles", user 2026-11-02: "can you make candles proper cylindrical 3d models?").
// The church altar's five candles (and their holders) are one flat cut-out quad (CANDLE_ROOMS in fps.js: x -580..580,
// 500 tall, z 4500), so from the side they are a sheet. Here that quad is taken out of the room and each candle is
// turned on a lathe from its own picture: per texel row the opaque run around the candle's centre column gives the
// radius (left and right kept apart), rows with the same run make one band, steps between bands get flat rings, the top
// a lid. The texture is the picture projected straight through the candle (u = centre + sin(angle) x radius), so seen
// head-on it is the game's picture texel for texel; the colours are the quad's own. The new triangles are ordinary room
// corners (same tile, coord, flags, colour): posing, shadows, the candle light and every room option treat them as room.
// meta.cd3 keeps each candle's tip / wax / texel width / facing for the flames (fps.js envCandleBuild).
// Off = the flat quad exactly as the game (the option reloads the room).
const CD3 = {seg: 16, stats: null};
const cd3On = () => { const e = typeof document !== 'undefined' && document.getElementById('candle3d'); return e ? e.checked : false; };

function cd3Patch(meta, bin, id, force) {
  if (!force && !cd3On()) return null;
  const cfg = typeof CANDLE_ROOMS !== 'undefined' && CANDLE_ROOMS[id];
  const C = meta && meta.corners, A = meta && meta.atlas;
  if (!cfg || !C || !A || !bin) return null;
  const AP = A.packed, cols = A.w / 256;
  const px = AP ? new Uint8Array(bin, 0, AP.S * AP.S * 4) : new Uint8Array(bin, 0, A.w * A.h * 4);
  // alpha of texel (u, v) of tile t, in the layout the bin holds
  const alpha = (t, u, v) => {
    if (AP) { const r = roRect(AP, t, u, v); if (!r) return 0; return px[((r[6] + v - r[2]) * AP.S + r[5] + u - r[1]) * 4 + 3]; }
    return px[(((Math.floor(t / cols) * 256 + v) * A.w) + (t % cols) * 256 + u) * 4 + 3];
  };
  const out = [], found = [];
  let keep = C;
  for (const c of cfg) {
    const b = c.box, inb = q => q[0] >= b[0] && q[0] <= b[3] && q[1] >= b[1] && q[1] <= b[4] && q[2] >= b[2] && q[2] <= b[5];
    const Q = [], rest = [];
    for (let f = 0; f < keep.length; f += 3) { const tri = [keep[f], keep[f + 1], keep[f + 2]]; (tri.every(inb) && tri[0][8] >= 0 ? Q : rest).push(...tri); }
    if (!Q.length) continue;
    const t = Q[0][8];
    if (Q.some(q => q[8] !== t)) continue;
    // game position = affine in the corner's (u, v); a texel k spans u k - 0.5 .. k + 0.5 (loadCat samples u + 0.5)
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], r = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const q of Q) { const a = [q[9], q[10], 1]; for (let x = 0; x < 3; x++) { for (let y = 0; y < 3; y++) M[x][y] += a[x] * a[y]; for (let k = 0; k < 3; k++) r[k][x] += a[x] * q[k]; } }
    const det = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const D = det(M); if (Math.abs(D) < 1e-9) continue;
    const f = r.map(rk => [0, 1, 2].map(x => { const m = M.map(row => row.slice()); for (let y = 0; y < 3; y++) m[y][x] = rk[y]; return det(m) / D; }));
    const at = (u, v) => f.map(c3 => c3[0] * u + c3[1] * v + c3[2]);
    const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]], nrm = p => { const l = Math.hypot(...p) || 1; return p.map(x => x / l); };
    const ru = sub(at(1, 0), at(0, 0)), rv = sub(at(0, 1), at(0, 0)), wt = Math.hypot(...ru);
    const R = nrm(ru);
    // the drawn side: the quad's own normal
    // (the plane's normal from the texel axes, turned to the corners' normal where they have one: 0/0's are all zero)
    const cn = [Q.reduce((a, q) => a + q[4], 0), Q.reduce((a, q) => a + q[5], 0), Q.reduce((a, q) => a + q[6], 0)];
    let n0 = nrm([ru[1] * rv[2] - ru[2] * rv[1], ru[2] * rv[0] - ru[0] * rv[2], ru[0] * rv[1] - ru[1] * rv[0]]);
    if (n0[0] * cn[0] + n0[1] * cn[1] + n0[2] * cn[2] < 0 || !Math.hypot(...cn)) n0 = n0.map(x => -x);   // u right x v down points away from the viewer
    const col = [11, 12, 13].map(i => Math.round(Q.reduce((a, q) => a + q[i], 0) / Q.length));
    const u0 = Math.round(Math.min(...Q.map(q => q[9])) + 0.5), u1 = Math.round(Math.max(...Q.map(q => q[9])) + 0.5);
    const v0 = Math.round(Math.min(...Q.map(q => q[10])) + 0.5), v1 = Math.round(Math.max(...Q.map(q => q[10])) + 0.5);
    const op = (u, v) => alpha(t, u, v) >= 128;
    const colOp = []; for (let u = u0; u < u1; u++) { let any = false; for (let v = v0; v < v1 && !any; v++) any = op(u, v); colOp.push(any); }
    const tmpl = Q[0];
    const corner = (p, nn, u, v) => { const c2 = tmpl.slice(); c2[0] = p[0]; c2[1] = p[1]; c2[2] = p[2]; c2[4] = nn[0]; c2[5] = nn[1]; c2[6] = nn[2];
      c2[9] = u - 0.5; c2[10] = v - 0.5; c2[11] = col[0]; c2[12] = col[1]; c2[13] = col[2]; c2[14] = tmpl[14] | 8; c2[15] = -1; c2.cd3 = 1; return c2; };   // cd3: own mesh in loadCat (flag 8 made the whole room bucket double-sided)
    const tri = (a, b2, c3) => out.push(a, b2, c3);
    const S = CD3.seg, ang = i => 2 * Math.PI * i / S;
    for (let i = 0; i < colOp.length; i++) {
      if (!colOp[i] || (i && colOp[i - 1])) continue;
      let j = i; while (j + 1 < colOp.length && colOp[j + 1]) j++;
      const ga = u0 + i, gb = u0 + j + 1;   // the candle's columns, texels ga .. gb - 1
      let top = v1; for (let u = ga; u < gb; u++) for (let v = v0; v < v1; v++) if (op(u, v)) { top = Math.min(top, v); break; }
      let su = 0, sn = 0; for (let v = top; v < top + 3; v++) for (let u = ga; u < gb; u++) if (op(u, v)) { su += u + 0.5; sn++; }
      const uc = su / sn;
      // per row: the opaque run's reach left and right of the centre (texels), 0 = nothing in this row
      const rows = [];
      for (let v = top; v < v1; v++) {
        let lo = Infinity, hi = -Infinity; for (let u = ga; u < gb; u++) if (op(u, v)) { lo = Math.min(lo, u); hi = Math.max(hi, u + 1); }
        rows.push(lo === Infinity ? null : {v, L: Math.max(0.5, uc - lo), Rr: Math.max(0.5, hi - uc)});
      }
      // bands: rows with the same reach
      const bands = [];
      for (const w of rows) { const last = bands[bands.length - 1];
        if (w && last && last.v1 === w.v && last.L === w.L && last.Rr === w.Rr) last.v1 = w.v + 1;
        else if (w) bands.push({v0: w.v, v1: w.v + 1, L: w.L, Rr: w.Rr}); }
      const E = 0.02;
      // a point on the lathe: angle a (0 = towards the drawn side), reach rho (texels; left/right scaled), height v
      const P = (a, rho, v, L, Rr) => { const s = Math.sin(a), k = rho * (s < 0 ? L : Rr), ax = at(uc - 0.5, v - 0.5);
        return [0, 1, 2].map(x => ax[x] + (s * R[x] + Math.cos(a) * n0[x]) * k * wt); };
      const U = (a, rho, L, Rr) => { const s = Math.sin(a); return uc + s * rho * (s < 0 ? L : Rr); };
      const radial = a => nrm([0, 1, 2].map(x => Math.sin(a) * R[x] + Math.cos(a) * n0[x]));
      const up = nrm(rv.map(x => -x));   // towards the candle's top (texel v grows downwards)
      for (const B of bands) {
        for (let s = 0; s < S; s++) {
          const a0 = ang(s), a1 = ang(s + 1);
          const p00 = P(a0, 1, B.v0, B.L, B.Rr), p10 = P(a1, 1, B.v0, B.L, B.Rr), p01 = P(a0, 1, B.v1, B.L, B.Rr), p11 = P(a1, 1, B.v1, B.L, B.Rr);
          const ua = U(a0, 1, B.L, B.Rr), ub = U(a1, 1, B.L, B.Rr);
          const c00 = corner(p00, radial(a0), ua, B.v0 + E), c10 = corner(p10, radial(a1), ub, B.v0 + E);
          const c01 = corner(p01, radial(a0), ua, B.v1 - E), c11 = corner(p11, radial(a1), ub, B.v1 - E);
          tri(c00, c01, c10); tri(c10, c01, c11);
        }
      }
      // rings where the reach changes (and the lid on top, the foot below): the wider band's picture row, seen from
      // above or below. Between band k-1 (above) and band k at row boundary v.
      const ring = (v, inner, outer, faceUp, texRow) => {
        for (let s = 0; s < S; s++) {
          const a0 = ang(s), a1 = ang(s + 1), nn = faceUp ? up : up.map(x => -x);
          const pi0 = P(a0, 1, v, inner.L, inner.Rr).map((x, k) => inner.z ? at(uc - 0.5, v - 0.5)[k] : x), pi1 = P(a1, 1, v, inner.L, inner.Rr).map((x, k) => inner.z ? at(uc - 0.5, v - 0.5)[k] : x);
          const po0 = P(a0, 1, v, outer.L, outer.Rr), po1 = P(a1, 1, v, outer.L, outer.Rr);
          const vt = texRow + 0.5;
          const ci0 = corner(pi0, nn, inner.z ? uc : U(a0, 1, inner.L, inner.Rr), vt), ci1 = corner(pi1, nn, inner.z ? uc : U(a1, 1, inner.L, inner.Rr), vt);
          const co0 = corner(po0, nn, U(a0, 1, outer.L, outer.Rr), vt), co1 = corner(po1, nn, U(a1, 1, outer.L, outer.Rr), vt);
          if (faceUp) { tri(ci0, co1, co0); if (!inner.z) tri(ci0, ci1, co1); }
          else { tri(ci0, co0, co1); if (!inner.z) tri(ci0, co1, ci1); }
        }
      };
      const Z = {z: true, L: 0, Rr: 0};
      bands.forEach((B, k) => {
        const above = k && bands[k - 1].v1 === B.v0 ? bands[k - 1] : null;
        if (!above) ring(B.v0, Z, B, true, B.v0);
        else { const wide = B.L + B.Rr >= above.L + above.Rr;
          if (B.L + B.Rr !== above.L + above.Rr) ring(B.v0, wide ? above : B, wide ? B : above, wide, wide ? B.v0 : above.v1 - 1); }
        const below = bands[k + 1] && bands[k + 1].v0 === B.v1 ? bands[k + 1] : null;
        if (!below) ring(B.v1, Z, B, false, B.v1 - 1);
      });
      const tipP = at(uc - 0.5, top - 0.5), waxP = at(uc - 0.5, top + 0.5);
      found.push({tip: tipP, wax: waxP, wtex: wt, n: n0, bands: bands.length});
    }
    keep = rest;
  }
  if (!found.length) return null;
  meta.corners = keep.concat(out);
  if (meta.faces !== undefined) meta.faces = meta.corners.length / 3;
  // the flames' order: from the left as seen from the drawn side (as envCandleFind)
  found.sort((p, q) => { const n = p.n, r2 = [-n[2], 0, n[0]];   // (-n) x (0, -1, 0)
    return (p.tip[0] * r2[0] + p.tip[2] * r2[2]) - (q.tip[0] * r2[0] + q.tip[2] * r2[2]); });
  meta.cd3 = found;
  CD3.stats = {candles: found.length, tris: out.length / 3};
  (meta.patchNote = meta.patchNote || []).push(`3D candles: ${found.length} candles, ${out.length / 3} triangles (NOT THE GAME)`);
  return CD3.stats;
}
if (typeof document !== 'undefined') {
  const e = document.getElementById('candle3d');
  if (e) { try { const v = localStorage.getItem('candle3d'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => {
      try { localStorage.setItem('candle3d', e.checked ? '1' : '0'); } catch (x) {}
      if (typeof cur !== 'undefined' && cur && cur.kind === 'cat' && cur.d && !(typeof GVM !== 'undefined' && GVM.on)) loadCat(cur.d.id);
    }); }
}
if (typeof module !== 'undefined') module.exports = {cd3Patch, CD3};
