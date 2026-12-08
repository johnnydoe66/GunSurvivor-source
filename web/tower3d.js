// NOT THE GAME (option tower3d "real watchtower top", F10 Lighting and effects, default on; user 2026-11-15 on 3/207
// Prison yard: "add the top part of the tower on top of the 3/207, it looks fake against the sky now").
// What the game does (measured): 3/207 models only the watchtower's shaft, tile 2 (page 12 CLUT 400,480), x 10000..13000
// z -6000..-3000 (file coords), top at y -9000, its ladder painted on the x 10000 face (z -4250..-4750). Above it floats
// a stand-in searchlight, tile 8 (page 11 CLUT 384,482): 2 lens faces (flags 2) and a 16-face light shaft (flags 22 =
// semi-transparent, abr 1 = B+F additive, vertex colour 193..217 at the lens fading to 0), lens centre (10634,-10672,-3039),
// shaft 4000 long towards (7011,-9045,-2563). The cab on top is modelled in ROOM_3_241 (Prison 2F): floor y 0,
// x -2000..2000 z -2000..2000, walls y -3000..0 (outer plane 2200), its own searchlight on the -x side with a short
// 870-unit light shaft (tile 15, flags 22) for the camera inside.
// Placement: the cab's -z side (the ladder doorway, 3/241 zone 0 at x 0 z -1968) faces the shaft's ladder side -x
// (3/207 zone 2, the ladder foot, x 9936 z -4612): turned 90 degrees and scaled by 1500/2200 so the cab's outer walls
// (2200) are flush with the 3000 shaft (user 2026-11-15: "scale the tower a bit down to level with the main vertical
// base so that ladder can be climbed from the bottom"): (x, y, z) -> (z s + 11500, y s - 9000, -x s - 4500), s = 0.682.
// The cab's own 3D ladder (posts x +-350..400 z -2350..-2400, down to y 330 under the floor) then stands 100..140 off
// the shaft face over the painted ladder (rails z -4300/-4700 vs posts at z -4500 +-240..270): the user accepted a
// small gap. (History, all rejected or superseded: zone-pair anchoring; ladder-anchored 850 off centre; centred at
// full size with a floor hatch over the painted ladder.)
// Kept from 3/241: every face but its sky shell (tile 10, page 15 CLUT 448,480), the far ground seen below (tile 13,
// page 14 CLUT 320,480) and its short light shaft (tile 15). 3/241's own atlas, vertex colours and OT classes;
// double-sided (the game faces the cab for a camera inside it).
// The stand-in searchlight's texels go to alpha 0 while on (the cab brings its own lamp), and the game's own 16-face
// light shaft is redrawn from 3/207's untouched atlas, keeping the game's own aim (user: "where's the original light
// shaft from projector on top?"); the cab's lit lamp is turned on its post to that aim (user: "aim the lamp along the
// game's original direction") and the shaft starts at its lens, drawn the way the room draws flags 22: texels with the
// STP bit (alpha 128) additive without depth write, the rest opaque. Its width is scaled with the cab, its length kept.
// Added (not in 3/241 either): the cab's outer shell, tw3Shell below (user: "the top of the tower has internal polygons
// but no external ones for its outer shell"), and a concrete underside (user: "cover the underside with concrete"),
// both dark: the room lights the cab from inside only (user: "darken the outer tower walls").
// Both light cones of the room are redrawn 12-sided (tw3Gon; user: "now make lights 12 sided"): the tower shaft and the
// yard wall lamp's 6-sided glow (tile 9, hidden like the stand-in while on).
// Off: the group is removed and the stand-in's texels go back (exactly the game).
const TW3 = {room: 'ROOM_3_207', src: 'ROOM_3_241', at: [11500, -9000, -4500], scale: 1500 / 2200, slab: 40,
  drop: [{page: 15, bpp: 0, cx: 448, cy: 480}, {page: 14, bpp: 0, cx: 320, cy: 480}],
  hide: [{page: 11, bpp: 0, cx: 384, cy: 482}, {page: 11, bpp: 0, cx: 336, cy: 480}], sides: 12, edge: 0.75,
  shell: {wall: 3, roof: 3, under: 2, outK: 0.08}};   // outer shell vertex colours (128 = 1.0); outK: 3/241's outside faces
const TW3S = {grp: null, load: null, saved: null, px: null};
function tw3On() { const e = typeof document !== 'undefined' && document.getElementById('tower3d'); return e ? e.checked : true; }
const tw3Is = (t, h) => t && t.page === h.page && t.bpp === h.bpp && t.cx === h.cx && t.cy === h.cy;
const tw3Rest = d => { const I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  return c => { const m = d.rest[c[3]] || I;
    return [m[0] * c[0] + m[1] * c[1] + m[2] * c[2] + m[9], m[3] * c[0] + m[4] * c[1] + m[5] * c[2] + m[10], m[6] * c[0] + m[7] * c[1] + m[8] * c[2] + m[11]]; }; };
const tw3Tex = (bin, A) => { const tx = new THREE.DataTexture(new Uint8Array(bin, 0, A.w * A.h * 4), A.w, A.h, THREE.RGBAFormat);
  tx.magFilter = THREE.NearestFilter; tx.minFilter = THREE.NearestFilter; tx.flipY = false; tx.needsUpdate = true; return tx; };
const tw3Sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const tw3Dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const tw3Nrm = a => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
const tw3Cen = P => [0, 1, 2].map(k => P.reduce((s, p) => s + p[k], 0) / P.length);

const tw3Cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const tw3Hid = t => TW3.hide.some(h => tw3Is(t, h));

// A flags-22 light cone of the room rebuilt with TW3.sides sides (user 2026-11-15: "now make lights 12 sided"; the game's
// are 4-sided (tower shaft) and 6-sided (yard wall lamp)). The texture is a gradient along the cone and flat across it
// (measured: tile 8 u 64..190 = 180..0 for any v, tile 9 v 192..254 = 255..0 for any u), so a side's across-uv is free.
// Rings: corners with colour >= 100 are the lit (lens) end. Each colour layer of the original (the tower shaft is two
// overlapping 8-face layers, near colour 193 and 217) becomes its own N-sided layer: near colour = the layer's mean,
// far colour = the layer's mean far colour (the shaft's one side with far colour 63 spread round), ring radii = mean
// corner distance, phase from the first near corner. Returns [[pos, corner] x 3] in the room's file coords.
function tw3Gon(faces, C, posed, N) {
  const pts = [], lay = new Map();
  for (const i of faces) { const cs = [0, 1, 2].map(k => C[i + k]), key = Math.max(...cs.map(c => c[11]));
    if (!lay.has(key)) lay.set(key, []); lay.get(key).push(...cs);
    for (const c of cs) pts.push([posed(c), c[11] >= 100]); }
  const uniq = P => [...new Map(P.map(p => [p.map(Math.round).join(), p])).values()];
  const nr = uniq(pts.filter(q => q[1]).map(q => q[0])), fr = uniq(pts.filter(q => !q[1]).map(q => q[0]));
  const Cn = tw3Cen(nr), Cf = tw3Cen(fr), ax = tw3Nrm(tw3Sub(Cf, Cn));
  const rad = (R, c) => R.reduce((s, p) => s + Math.hypot(...tw3Sub(p, c)), 0) / R.length, rn = rad(nr, Cn), rf = rad(fr, Cf);
  const d0 = tw3Sub(nr[0], Cn), e1 = tw3Nrm(tw3Sub(d0, ax.map(v => v * tw3Dot(d0, ax)))), e2 = tw3Cross(ax, e1);
  const at = (c, r, a) => [0, 1, 2].map(q => c[q] + r * (Math.cos(a) * e1[q] + Math.sin(a) * e2[q]));
  const mean = (L, f) => L.reduce((s, c) => s + f(c), 0) / L.length, tris = [];
  const rd = a => [0, 1, 2].map(q => Math.cos(a) * e1[q] + Math.sin(a) * e2[q]);
  for (const cs of lay.values()) {
    const ncs = cs.filter(c => c[11] >= 100), fcs = cs.filter(c => c[11] < 100);
    const al = Math.abs(mean(ncs, c => c[9]) - mean(fcs, c => c[9])) > Math.abs(mean(ncs, c => c[10]) - mean(fcs, c => c[10])) ? 9 : 10, ac = 19 - al;
    const across = Math.round((Math.min(...fcs.map(c => c[ac])) + Math.max(...fcs.map(c => c[ac]))) / 2);
    const mk = (tp, along, col) => { const c = tp.slice(); c[al] = Math.round(along); c[ac] = across; c[11] = c[12] = c[13] = Math.round(col); return c; };
    const nC = mk(ncs[0], mean(ncs, c => c[al]), mean(ncs, c => c[11])), fC = mk(fcs[0], mean(fcs, c => c[al]), mean(fcs, c => c[11]));
    if (!tris.run) tris.run = {tile: ncs[0][8], al, a0: nC[al], a1: fC[al], x0: Math.min(...fcs.map(c => c[ac])), x1: Math.max(...fcs.map(c => c[ac]))};
    for (let j = 0; j < N; j++) {
      const a0 = 2 * Math.PI * j / N, a1 = 2 * Math.PI * (j + 1) / N;
      const n0 = [at(Cn, rn, a0), nC, 0, rd(a0)], n1 = [at(Cn, rn, a1), nC, 0, rd(a1)], f0 = [at(Cf, rf, a0), fC, 1, rd(a0)], f1 = [at(Cf, rf, a1), fC, 1, rd(a1)];
      tris.push([n0, f0, n1], [n1, f0, f1]);
    }
  }
  return tris;
}

// The cone's brightness along its length, from its own texels (the run the uv covers, averaged across), box-blurred
// three times (about gaussian, width 1/5 of the length): the 4bpp CLUT ramp has 6..8 steps that showed as rings
// (user 2026-11-15: "blend the gradient better until its soft"). 32 samples, 0 = lens.
function tw3Ramp(A, bin, run) {
  const cols = A.w / 256, ox = (run.tile % cols) * 256, oy = Math.floor(run.tile / cols) * 256, px = new Uint8Array(bin), M = 128;
  let r = []; for (let j = 0; j < M; j++) { const a = Math.round(run.a0 + (run.a1 - run.a0) * j / (M - 1)); let sm = 0, n = 0;
    for (let x = run.x0; x <= run.x1; x++) { const u = run.al === 9 ? a : x, v = run.al === 9 ? x : a, i = ((oy + v) * A.w + ox + u) * 4;
      sm += px[i + 3] ? px[i] / 255 : 0; n++; }
    r.push(sm / n); }
  const W = Math.round(M / 10);
  for (let p = 0; p < 3; p++) r = r.map((_, j) => { let sm = 0; for (let k = -W; k <= W; k++) sm += r[Math.min(M - 1, Math.max(0, j + k))]; return sm / (2 * W + 1); });
  return Array.from({length: 32}, (_, j) => r[Math.round(j * (M - 1) / 31)]);
}
// The cone drawn soft: additive (abr 1, B+F) like the room, vertex colour x the smoothed ramp, and faded towards its
// silhouette (|n.v| from the cone's own radial normals, no facets), so the edges melt (user: "softer at the edges").
function tw3Cone(tris, ramp) {
  const n = tris.length * 3, P = new Float32Array(n * 3), N = new Float32Array(n * 3), vc = new Float32Array(n * 3), tc = new Float32Array(n);
  tris.forEach((t, s) => t.forEach(([p, c, tt, rd], j) => { const i = s * 3 + j;
    P.set(p, i * 3); N.set(rd, i * 3); vc.set([c[11] / 128, c[12] / 128, c[13] / 128], i * 3); tc[i] = tt; }));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('vc', new THREE.BufferAttribute(vc, 3)); g.setAttribute('tc', new THREE.BufferAttribute(tc, 1));
  const m = new THREE.ShaderMaterial({uniforms: {ramp: {value: ramp}, edge: {value: TW3.edge}},
    // the viewer's renderer has a logarithmic depth buffer: without these chunks the cone's depth is wrong and every
    // fragment fails the depth test (the cones vanished, 2026-11-15)
    vertexShader: '#include <common>\n#include <logdepthbuf_pars_vertex>\nattribute vec3 vc; attribute float tc; varying vec3 vC; varying float vT; varying vec3 vN; varying vec3 vP;\n' +
      'void main() { vC = vc; vT = tc; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vP = mv.xyz; gl_Position = projectionMatrix * mv;\n#include <logdepthbuf_vertex>\n}',
    fragmentShader: '#include <common>\n#include <logdepthbuf_pars_fragment>\nuniform float ramp[32]; uniform float edge; varying vec3 vC; varying float vT; varying vec3 vN; varying vec3 vP;\n' +
      'void main() {\n#include <logdepthbuf_fragment>\n  float x = clamp(vT, 0.0, 1.0) * 31.0; int i = int(floor(x)); float r = mix(ramp[i], ramp[min(i + 1, 31)], fract(x));\n' +
      '  float e = abs(dot(normalize(vN), normalize(-vP))); float s = smoothstep(0.0, edge, e);\n' +
      '  gl_FragColor = vec4(vC * r * s, 1.0); }',
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide});
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 1; return mesh;
}

const tw3Dim = (c, k) => { c = c.slice(); c[11] *= k; c[12] *= k; c[13] *= k; return c; };

// Rodrigues: the rotation taking unit vector a onto unit vector b, as a function of a vector
function tw3RotTo(a, b) {
  const w = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const sn = Math.hypot(...w), cs = tw3Dot(a, b), u = sn > 1e-9 ? w.map(v => v / sn) : [1, 0, 0];
  return v => { const c2 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], dd = tw3Dot(u, v) * (1 - cs);
    return [0, 1, 2].map(q => v[q] * cs + c2[q] * sn + u[q] * dd); };
}

// one mesh from corner lists: tris = [[pos, corner] x 3]; semi = the room's flags-22 drawing (opaque + additive twin)
function tw3Mesh(tris, tx, A, otOf, otMin, semi) {
  const cols = A.w / 256, n = tris.length * 3, Pp = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3), otb = new Float32Array(n);
  tris.forEach((t, s) => t.forEach(([p, c], j) => { const i = s * 3 + j;
    Pp[i * 3] = p[0]; Pp[i * 3 + 1] = p[1]; Pp[i * 3 + 2] = p[2];
    if (c[8] >= 0) { uv[i * 2] = ((c[8] % cols) * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(c[8] / cols) * 256 + c[10] + 0.5) / A.h; }
    col[i * 3] = c[11] / 128; col[i * 3 + 1] = c[12] / 128; col[i * 3 + 2] = c[13] / 128;
    const ot = otOf[c[3]]; otb[i] = ot === undefined ? 0 : ot - otMin; }));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(Pp, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('otb', new THREE.BufferAttribute(otb, 1));
  g.computeVertexNormals();
  const otv = typeof otShader === 'function' ? otShader(true) : (() => {});
  const base = {map: tx, vertexColors: true, side: THREE.DoubleSide};
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial(Object.assign({}, base, {alphaTest: semi ? 0.75 : 0.01,
    onBeforeCompile: otv, customProgramCacheKey: () => 'otbc1'})));
  mesh.frustumCulled = false;
  if (semi) {   // the STP texels: additive (abr 1, B+F), no depth write, after the opaque pass (catalog_view.js ABR)
    const bm = new THREE.MeshBasicMaterial(Object.assign({}, base, {transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, alphaTest: 0}));
    bm.onBeforeCompile = sh => { otv(sh); sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>',
      'if (diffuseColor.a < 0.25 || diffuseColor.a > 0.75) discard; diffuseColor.a = opacity;'); };
    bm.customProgramCacheKey = () => 'stpc1';
    const twin = new THREE.Mesh(g, bm); twin.frustumCulled = false; twin.renderOrder = 1; mesh.add(twin);
  }
  return mesh;
}

async function tw3Build() {
  const get = id => Promise.all([fetch(`models/${id}.json`).then(r => r.json()), fetch(`models/${id}.bin`).then(r => r.arrayBuffer())]);
  const [[d, bin], [r, rbin]] = await Promise.all([get(TW3.src), get(TW3.room)]);
  const A = d.atlas, C = d.corners, posed = tw3Rest(d), S = TW3.scale, at = TW3.at;
  const place = p => [p[2] * S + at[0], p[1] * S + at[1], -p[0] * S + at[2]];
  const turn = v => [v[2], v[1], -v[0]];   // the placement's rotation alone
  const otOf = {}; (d.sections || []).forEach(s => { for (let c = s.base; c < s.base + s.n; c++) otOf[c] = s.ot; });
  const otMin = Math.min.apply(null, Object.values(otOf).concat([0]));
  const ring = (P, lit) => { const m = new Map(); for (const [p, c] of P) if ((c > 0) === lit) m.set(p.map(Math.round).join(), p); return [...m.values()]; };
  // the game's light shaft (3/207 tile 8, flags 22): lens = its far end from the colour-0 ring (some far corners carry
  // colour 63, so split by distance), axis ax0 in 3/207 file coords
  const RA = r.atlas, RC = r.corners, rposed = tw3Rest(r), beam = [];
  for (let i = 0; i < RC.length; i += 3) if (tw3Is(RA.tiles[RC[i][8]], TW3.hide[0]) && (RC[i][14] & 4)) beam.push(i);
  const bP = []; for (const i of beam) for (let k = 0; k < 3; k++) bP.push([rposed(RC[i + k]), RC[i + k][11]]);
  const F0 = tw3Cen(ring(bP, false));
  const near0 = [...new Map(bP.filter(([p]) => Math.hypot(...tw3Sub(p, F0)) > 3000).map(([p]) => [p.map(Math.round).join(), p])).values()];
  const A0 = tw3Cen(near0), ax0 = tw3Nrm(tw3Sub(F0, A0)), r0 = near0.reduce((s, p) => s + Math.hypot(...tw3Sub(p, A0)), 0) / near0.length;
  // the cab's lit lamp (the -z one of its two, user: "aim the lamp along the game's original direction"): its axis from
  // its own short shaft (tile 15, flags 22: lit ring at the lens, colour-0 far ring); drum (tile 6) + lens (tile 12)
  // pitch about the yoke pin, they and the post/yoke (tile 5) yaw about the post's vertical axis through the turntable
  // disc (tile 9) centre; the disc and the other lamp stay as 3/241 has them
  const cenF = i => tw3Cen([0, 1, 2].map(k => posed(C[i + k])));
  const isLamp = i => { const c = cenF(i); return c[0] < -2150 && c[2] < -350; };
  const lamp = [], disc = [];
  for (let i = 0; i < C.length; i += 3) {
    if (C[i][14] & 4) for (let k = 0; k < 3; k++) lamp.push([posed(C[i + k]), C[i + k][11]]);
    else if (C[i][8] === 9 && isLamp(i)) for (let k = 0; k < 3; k++) disc.push(posed(C[i + k]));
  }
  const nearL = ring(lamp, true), A1c = tw3Cen(nearL), L = tw3Nrm(tw3Sub(tw3Cen(ring(lamp, false)), A1c));
  const D = tw3Cen(disc), tP = ((D[0] - A1c[0]) * L[0] + (D[2] - A1c[2]) * L[2]) / (L[0] * L[0] + L[2] * L[2]);
  const P = [0, 1, 2].map(q => A1c[q] + L[q] * tP);   // the pin: the lamp axis over the post
  const T = [-ax0[2], ax0[1], ax0[0]];                 // the game's axis in cab coords (inverse of turn)
  const hz = v => tw3Nrm([v[0], 0, v[2]]), hL = hz(L), hT = hz(T), cT = Math.hypot(T[0], T[2]);
  const pitch = tw3RotTo(L, [hL[0] * cT, T[1], hL[2] * cT]), yaw = tw3RotTo(hL, hT);
  const aim = (p, tilt) => { const v = tw3Sub(p, P), w = yaw(tilt ? pitch(v) : v); return [P[0] + w[0], P[1] + w[1], P[2] + w[2]]; };
  const partOf = i => C[i][8] === 6 || C[i][8] === 12 ? 2 : C[i][8] === 5 ? 1 : 0;
  const tris = []; let moved = 0, outN = 0;
  for (let i = 0; i < C.length; i += 3) {
    if (C[i][14] & 4) continue;   // its short light shaft: the game's long one replaces it
    if (TW3.drop.some(h => tw3Is(A.tiles[C[i][8]], h))) continue;
    const part = isLamp(i) ? partOf(i) : 0; if (part) moved++;
    // outside the cab's inner walls (reveals, sills, lintels, jambs, balcony, ladder top): lit for the camera inside,
    // darkened to the shaft top's colour (0 at y -9000) so the tower reads as one dark body (user: "make the outer faces
    // of the tower top dark to match the transition from the lower part"); the lamp head keeps its light
    const T3 = [0, 1, 2].map(k => posed(C[i + k])), ext = q => Math.max(Math.abs(q[0]), Math.abs(q[2]));
    const out = !part && T3.every(q => ext(q) >= 1999) && T3.some(q => ext(q) > 2001); if (out) outN++;
    tris.push([0, 1, 2].map(k => { const q = T3[k], c = out ? tw3Dim(C[i + k], TW3.shell.outK) : C[i + k];
      return [place(part ? aim(q, part === 2) : q), c]; }));
  }
  const shell = tw3Shell();
  for (const t of shell) tris.push(t.map(c => [place(c), c]));
  const grp = new THREE.Group(); grp.name = 'tower3d';
  const cab = tw3Mesh(tris, tw3Tex(bin, A), A, otOf, otMin, false); cab.name = 'tower3d cab'; grp.add(cab);
  // the game's shaft onto the turned lamp's lens: same axis, width scaled with the cab, length kept
  const A1 = place(aim(A1c, true)), ax1 = tw3Nrm(turn(yaw(pitch(L))));
  const r1 = nearL.reduce((s, p) => s + Math.hypot(...tw3Sub(p, A1c)), 0) / nearL.length * S, k = r1 / r0;
  const rot = tw3RotTo(ax0, ax1);
  const xf = p => { const v = tw3Sub(p, A0), a = tw3Dot(v, ax0), pr = rot(tw3Sub(v, ax0.map(x => x * a)));
    return [0, 1, 2].map(m => A1[m] + ax1[m] * a + pr[m] * k); };
  const bg = tw3Gon(beam, RC, rposed, TW3.sides), btris = bg.map(t => t.map(([p, c, tt, rd]) => [xf(p), c, tt, rot(rd)]));
  // the yard wall lamp's 6-sided glow cone (3/207 tile 9, flags 22, its own tile: nothing else samples it), in place
  const glow = []; for (let i = 0; i < RC.length; i += 3) if (tw3Is(RA.tiles[RC[i][8]], TW3.hide[1]) && (RC[i][14] & 4)) glow.push(i);
  const gtris = tw3Gon(glow, RC, rposed, TW3.sides);
  const bR = tw3Ramp(RA, rbin, bg.run), gR = tw3Ramp(RA, rbin, gtris.run);
  const gm = tw3Cone(gtris, gR); gm.name = 'tower3d yard lamp glow'; grp.add(gm);
  const bm = tw3Cone(btris, bR); bm.name = 'tower3d light shaft'; grp.add(bm);
  grp.userData = {faces: tris.length - shell.length, of: C.length / 3, shell: shell.length, ramps: {beam: bR.map(v => +v.toFixed(2)), glow: gR.map(v => +v.toFixed(2))}, beam: btris.length, beamOf: beam.length, glow: gtris.length, glowOf: glow.length, lampFaces: moved, darkened: outN,
    pin: P.map(Math.round), lens: A1.map(Math.round), axis: ax1.map(v => +v.toFixed(3)), gameAxis: ax0.map(v => +v.toFixed(3)), width: +k.toFixed(3)};
  return grp;
}

// The cab's outer shell. 3/241 is an interior: its walls exist only as inner faces at |x|,|z| = 2000 (plus the
// window/door reveals and lintel undersides out to 2200), the outside at 2200 and the roof top were never modelled.
// Measured from 3/241: walls 200 thick (outer plane 2200), floor y 0, ceiling y -3000; windows y -2500..-999 across
// -1750..1750 on the -x, +z and -z sides, the -z side's doorway x -499..499 from the floor up into its window, the +x
// side solid. Rebuilt as 22 quads on the cab's own concrete tile 3 (page 15 CLUT 384,480, u 0..126 v 112..239),
// planar mapped, in cab file coords, each corner [x, y, z, coord 0, .., .., .., .., tile, u, v, r, g, b, flags].
function tw3Shell() {
  const O = 2200, Y = TW3.slab, K = TW3.shell, tris = [];
  const corner = (p, u, v, c) => [p[0], p[1], p[2], 0, 0, 0, 0, 0, 3, Math.round(u), Math.round(v), c, c, c, 2];
  const quad = (P, out, uvOf, c) => {   // P: 4 corners in loop order; wound so (b-a)x(c-a) points along out
    const C4 = P.map(p => corner(p, ...uvOf(p), c)), t1 = [C4[0], C4[1], C4[2]], t2 = [C4[0], C4[2], C4[3]];
    const nx = (a, b, c) => { const u = [0, 1, 2].map(k => b[k] - a[k]), w = [0, 1, 2].map(k => c[k] - a[k]);
      return [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; };
    for (const t of [t1, t2]) { const nn = nx(t[0], t[1], t[2]); if (nn[0] * out[0] + nn[1] * out[1] + nn[2] * out[2] < 0) t.reverse(); tris.push(t); }
  };
  const wallUV = a => p => [63 + a(p) * 0.0286, 239 + p[1] * 0.0423];
  const sides = [{k: 0, s: -1, win: true}, {k: 2, s: 1, win: true}, {k: 2, s: -1, win: true, door: true}, {k: 0, s: 1}];
  for (const sd of sides) {
    const P = (a, y) => sd.k === 0 ? [sd.s * O, y, a] : [a, y, sd.s * O], out = sd.k === 0 ? [sd.s, 0, 0] : [0, 0, sd.s];
    const along = p => sd.k === 0 ? p[2] : p[0];
    const R = !sd.win ? [[-O, O, -3000, 0]] : [[-O, O, -3000, -2500], [-O, -1750, -2500, -999], [1750, O, -2500, -999]]
      .concat(sd.door ? [[-O, -499, -999, 0], [499, O, -999, 0]] : [[-O, O, -999, 0]]);
    R.push([-O, O, 0, Y]);   // the slab edge under the wall
    for (const [a0, a1, y0, y1] of R) quad([P(a0, y0), P(a1, y0), P(a1, y1), P(a0, y1)], out, wallUV(along), K.wall);
  }
  const flatUV = p => [63 + p[0] * 0.0286, 175 + p[2] * 0.0286];
  const flat = (y, out, c) => quad([[-O, y, -O], [O, y, -O], [O, y, O], [-O, y, O]], out, flatUV, c);
  flat(-3000, [0, -1, 0], K.roof);    // roof top
  flat(Y, [0, 1, 0], K.under);        // concrete underside
  return tris;
}

// the stand-in searchlight's texels in the current room's atlas: alpha 0 while on, the saved alpha back when off
function tw3Stand(on) {
  const A = cur && cur.d && cur.d.atlas, tx = cur && (cur.srcTex || cur.tex); if (!A || !tx || !tx.image || !tx.image.data) return;
  const px = tx.image.data;
  if (TW3S.px !== px) { TW3S.px = px; TW3S.saved = null; }
  if (!on) { if (TW3S.saved) { for (const [i, a] of TW3S.saved) px[i * 4 + 3] = a; TW3S.saved = null; tx.needsUpdate = true; } return; }
  const cols = A.w / 256, sv = TW3S.saved || new Map(); let n = 0;
  A.tiles.forEach((t, ti) => {
    if (!tw3Hid(t)) return;
    const ox = (ti % cols) * 256, oy = Math.floor(ti / cols) * 256;
    for (let v = 0; v < 256; v++) for (let u = 0; u < 256; u++) {
      const i = (oy + v) * A.w + ox + u; if (!px[i * 4 + 3]) continue;
      if (!sv.has(i)) sv.set(i, px[i * 4 + 3]); px[i * 4 + 3] = 0; n++;
    }
  });
  TW3S.saved = sv; if (n) tx.needsUpdate = true;
}

function tw3Apply() {
  if (typeof cur === 'undefined' || typeof root === 'undefined') return;
  const here = cur && cur.kind === 'cat' && cur.d && cur.d.id === TW3.room, on = here && tw3On();
  if (here) tw3Stand(on);
  if (!on) { if (TW3S.grp && TW3S.grp.parent) TW3S.grp.parent.remove(TW3S.grp); return; }
  if (TW3S.grp) { if (TW3S.grp.parent !== root) root.add(TW3S.grp); return; }
  if (!TW3S.load) TW3S.load = tw3Build().then(g => { TW3S.grp = g; tw3Apply(); }).catch(e => { console.warn('tower3d', e); TW3S.load = null; });
}
if (typeof modelLeaveRoom !== 'undefined') modelLeaveRoom.push(() => { if (TW3S.grp && TW3S.grp.parent) TW3S.grp.parent.remove(TW3S.grp); });
if (typeof document !== 'undefined') {
  const e = document.getElementById('tower3d');
  if (e) { try { const v = localStorage.getItem('tower3d'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('tower3d', e.checked ? '1' : '0'); } catch (x) {} tw3Apply(); }); }
}
