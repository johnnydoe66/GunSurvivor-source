// NOT THE GAME (user 2026-11-30: "when it comes to ladder transition animations, I need a separation between PC and VR. PC
// keeps their original transition ladders, VR gets smaller, grabbable size version").
// The game's ladder transition (DOOR_25 / 26 / 54 / 55, one mesh, four textures; the camera moves, the ladder stands) is a
// 15 m ladder 1.9 m wide with 23 x 26 cm rails and a rung every 1.2 m: fine on a monitor, a giant's ladder in a headset.
// In the headset (xr.js XR.on) the model is rebuilt at real size, the same as the room ladders (tools/ladders3d.py): two
// 6 cm pipes 44 cm apart (centres), a 6 cm rung every 30 cm, the game's own rail / rung texels, same centre and height.
// On PC (XR off) nothing changes. window.LADVR_FORCE = true shows the VR version on a monitor (testing).
// Was `const LV`: a top-level const shadows levelsel.js window.LV for every classic script, so each
// "window.LV && LV.open" read this object (open undefined) and app.js opened F10 when key 2 dropped the
// mouse lock in play (user 2026-12-01 "pressing 2 calls F10 menu instead of level select"). NOT THE GAME.
const LDV = {ids: new Set(['DOOR_25', 'DOOR_26', 'DOOR_54', 'DOOR_55']), R: 30, HALF: 220, STEP: 300, SIDES: 8, last: null};

function lvOn() {
  return (typeof window !== 'undefined' && window.LADVR_FORCE === true) || (typeof XR !== 'undefined' && !!XR.on);
}

function lvPatch(meta, id) {
  if (!LDV.ids.has(id) || !lvOn()) return 0;
  const C = meta.corners;
  // the game ladder: rails = tile 1 faces (u 0..15 one rail, 79..94 the other; v 0..254 over each 3000 high section),
  // rungs = tile 0 faces (u 64..127 along, v 0..15 around). Read the boxes from the faces themselves.
  const box = t => { let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9, n = 0, tpl = null;
    for (const c of C) if (c[8] === t) { tpl = tpl || c; n++; u0 = Math.min(u0, c[9]); u1 = Math.max(u1, c[9]); v0 = Math.min(v0, c[10]); v1 = Math.max(v1, c[10]); }
    return n ? {u0, u1, v0, v1, tpl} : null; };
  const rail = box(1), rung = box(0);
  if (!rail || !rung) return 0;
  rail.u1 = Math.min(rail.u1, rail.u0 + 15);   // one rail's strip
  rung.v1 = Math.min(rung.v1, rung.v0 + 15);
  let ys = C.map(c => c[1]), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const zs = C.map(c => c[2]), zc = (Math.min(...zs) + Math.max(...zs)) / 2;
  // the game's winding: a face on the rails' front (min z) faces -z; learn which cross-product sign that is
  let sgn = 1;
  { const zmin = Math.min(...zs);
    for (let i = 0; i < C.length; i += 3) if (C[i][2] === zmin && C[i + 1][2] === zmin && C[i + 2][2] === zmin) {
      const a = C[i], b = C[i + 1], c = C[i + 2];
      const cz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(cz) > 1) { sgn = cz < 0 ? 1 : -1; break; } } }   // sgn * cross . outward > 0 = the game's order
  const out = [], tpl = rail.tpl;
  const V = (p, t, u, v, T) => { const q = T.slice(); q[0] = p[0]; q[1] = p[1]; q[2] = p[2]; q[8] = t; q[9] = u; q[10] = v; return q; };
  const tri = (a, b, c, o) => {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (sgn * (n[0] * o[0] + n[1] * o[1] + n[2] * o[2]) >= 0) out.push(a, b, c); else out.push(a, c, b);
  };
  const S = LDV.SIDES, ang = k => (k + 0.5) * 2 * Math.PI / S;
  // rails: vertical pipes, one quad strip per 3000 (the rail texture repeats every 3000 as in the game)
  for (const x of [-LDV.HALF, LDV.HALF]) {
    for (let ya = y0; ya < y1 - 1; ya += 3000) {   // one section per texture repeat (fewest triangles)
      const yb = Math.min(y1, ya + 3000);
      const va = rail.v0 + (((ya - y0) % 3000) / 3000) * (rail.v1 - rail.v0), vb = va + ((yb - ya) / 3000) * (rail.v1 - rail.v0);
      for (let k = 0; k < S; k++) {
        const p = j => [x + LDV.R * Math.cos(ang(j)), 0, zc + LDV.R * Math.sin(ang(j))];
        const u = j => rail.u0 + (rail.u1 - rail.u0) * (j / S);
        const P = (j, y) => { const q = p(j); q[1] = y; return q; };
        const am = (ang(k) + ang(k + 1)) / 2, o = [Math.cos(am), 0, Math.sin(am)];
        const a = V(P(k, ya), 1, u(k), va, tpl), b = V(P(k + 1, ya), 1, u(k + 1), va, tpl);
        const c = V(P(k, yb), 1, u(k), vb, tpl), d = V(P(k + 1, yb), 1, u(k + 1), vb, tpl);
        tri(a, b, c, o); tri(b, d, c, o);
      }
    }
  }
  // rungs: horizontal pipes between the rails' centre lines, every 300, centred on the ladder's middle
  const ym = (y0 + y1) / 2, nr = Math.floor((y1 - y0) / 2 / LDV.STEP - 0.5);
  for (let r = -nr; r <= nr; r++) {
    const y = ym + r * LDV.STEP;
    for (let k = 0; k < S; k++) {
      const am = (ang(k) + ang(k + 1)) / 2, o = [0, Math.cos(am), Math.sin(am)];
      const P = (j, x) => [x, y + LDV.R * Math.cos(ang(j)), zc + LDV.R * Math.sin(ang(j))];
      const v = j => rung.v0 + (rung.v1 - rung.v0) * (j / S);
      const a = V(P(k, -LDV.HALF), 0, rung.u0, v(k), rung.tpl), b = V(P(k + 1, -LDV.HALF), 0, rung.u0, v(k + 1), rung.tpl);
      const c = V(P(k, LDV.HALF), 0, rung.u1, v(k), rung.tpl), d = V(P(k + 1, LDV.HALF), 0, rung.u1, v(k + 1), rung.tpl);
      tri(a, b, c, o); tri(b, d, c, o);
    }
  }
  LDV.last = {id, game: C.length / 3, vr: out.length / 3, rungs: 2 * nr + 1, height: y1 - y0};
  meta.corners = out;
  (meta.patchNote = meta.patchNote || []).push(`VR ladder: ${LDV.last.vr} tris (6 cm pipes, ${LDV.HALF * 2} wide, a rung every ${LDV.STEP}) for the game's ${LDV.last.game} (NOT THE GAME, ladvr.js)`);
  return out.length / 3;
}
