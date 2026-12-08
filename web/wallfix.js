// NOT THE GAME: option wallFix "brick wall rebuild" (user 2026-11-16, 7/1A9 Street Area, the brick wall behind the plaster
// wall: "wall needs uniform texel density and good UV's also some depth for the hole in the wall. Can you rebuild that
// wall using right side UV and texture as example with gradual coloring change closer to fire?" + "also fill in the hole
// that is not part of crashed helicopter damage").
// The game's wall (file z -6499, x -4500..16500, tile 10 brick, uv 0..126) is quads of different sizes each stretching
// the whole brick picture once: the right block 126 texels per 3000 units, the tall slab 125 per 3986 high, its bottom
// row 126 per 2015, the side return 63 per 3000. Between x -1499 and 1499 there is no wall at all (sky), and the
// helicopter's hole (x ~10200..14000 above y -5014) and the wall top are paper thin.
// 1. uv: every wall face samples the brick picture per pixel from its place on the wall (planar, 126 texels / 3000
//    units, the right block's own density and phase; wrapped in the shader, so no face is split: attributes wfP = planar
//    texel coords, wfR = the picture's atlas origin and texel size).
// 2. added faces (the game's are kept as they are): the gap and the strip above the right block up to the slab's top
//    (y -9000), the side return above its top, and a strip of wall thickness (WF depth) along the wall top.
// 4. the helicopter's breach (WF_CFG hole/breach/room): whole bricks break away per pixel by their distance to the hole
//    outline (wfCut), on the game wall and on a detached panel over the hole (2 tris); a darker layer one wall thickness
//    behind keeps more bricks (2 tris); an open-topped dark room behind (10 tris) fades to black with depth. Face kinds go
//    in tcw (2 wall, 3 panel, 4 back layer, 5 room); roomopt.js roWeld keys on the kind; the free-camera depth pre-pass
//    (catalog_view.js otPreMat) runs the same wfCut, or its depth hides the room.
// 3. colour: per pixel, from the distance to the room's fires (models/<room>.fx.json): fire glow near them fading to
//    the night ambient, in place of the game's per-corner colours (0,0,0 next to 255,200,130 on one quad).
const WF_CFG = {
  ROOM_7_1A9: {
    tile: 10, box: [0, 0, 126, 126], per: 126, unit: 3000, z: -6499, x: [-4600, 16600], sideX: -4500, sideZ: [-12600, -6400],
    // planar phase: front u = (u0x - x) / unit * per, side u continues round the corner; v = (y - v0y) / unit * per
    u0x: -1499, v0y: -5999, depth: 360, top: -9000,
    fill: [   // [x, y] polygons on the front plane (z), outlines only
      [[-1499, -2999], [1499, -2999], [1499, -9000], [-1499, -9000]],
      // removed 2026-11-22 (user: "you have replaced a corner and a church building roof with a wall ... remove a
      // section you made that covers them"): the extension x -15000..-4500, which hid the church roof (tiles 15/18, x
      // -10338..-7500, ridge y -4774) and the trim/wall x -7500..-4500.
      // brought back the same day (user: "bring back two squares of wall, one to extend the corner up and make them fade
      // to black"): the raise over the corner block and its side return (sideFill), both fading to black upward (upFade)
      [[-4500, -5999], [-1499, -5999], [-1499, -9000], [-4500, -9000]],
    ],
    upFade: [-4510, -1499, -5999, -8300],   // file x range, y where the fade starts (the block top), y where it is black
    fade: [-4500, -12500, 0.0],   // file x where the wall starts to fade, where it is gone, the colour factor there
    sideFill: [[-6499, -5999], [-12500, -5999], [-12500, -9000], [-6499, -9000]],   // [z, y] on x = sideX
    // the block's side wall carried on back (user 2026-11-24: "extend the wall length in 1A9 to match the wall length in
    // 000, darken the rest of it"): 7/000's matching side wall (x 6500) runs 12500 back from its corner (z 2000 ->
    // -10500), 1A9's only 6000 (z -6499 -> -12500); full height, brick, darkening along z (sideFade)
    sideExt: [[-12500, -5999], [-19000, -5999], [-19000, -9000], [-12500, -9000]],   // above the block top only (2026-11-24: the lower part showed through the gate)
    sideFade: [-9000, -15000, 0.04],   // file z where it starts to darken, where it is darkest, the factor there (2nd pass 2026-11-24: "darken this part", the near end of the extension and the return above the block)
    // edges that get wall thickness (front plane, extruded to z - depth); out = which side of the edge is air
    // (the wall top only; it stops a breach width short of the helicopter's hole, whose bricks break away)
    edges: [
      {p: [[-4500, -9000], [1499, -9000], [4500, -9000], [7500, -9000], [8395, -9000]], out: [0, -1]},
    ],
    sideTop: true,   // the side return's top gets its thickness too (towards +x)
    // the helicopter's breach (user 2026-11-16: "a seamless transition into the main wall but detached from the main
    // wall ... imitate broken bricks and damage from helicopter with some brick depth and a part of a dark room behind
    // the broken wall ... going into darkness further away"): whole bricks drop out per pixel by their distance to the
    // hole outline (game wall + a detached panel in the hole), a darker second layer one wall thickness behind keeps more
    // bricks, and an open dark room behind fades out with depth
    hole: [[8995, -8985], [10195, -6664], [10500, -5014], [13500, -5014], [14047, -6118], [14556, -8405], [16500, -9000], [16500, -9900], [8995, -9900]],
    breach: 600,                  // units: bricks within this of the outline may break
    brick: [12.6, 7, 6.75],       // texels: brick length, course height, the first mortar line (measured on the picture)
    room: {x: [8395, 16500], y: [-5014, -9000], z: -9700, dark: 1.0, fall: 2000},
    amb: [66, 60, 54], fire: [255, 186, 112], near: 7000, far: 16000,   // colour bytes (0x80 = 1.0); fire distance (units)
    // firelight flicker on every room face near the fires (user 2026-11-24 on the plaster wall by the wreck: "add some
    // light flickering here to imitate fire going"): brightness x (1 + amp x noise), full within near, gone by far
    flicker: [0.25, 4000, 12000],   // 0.25 x the Darkside curve's swing (-0.39..+0.52 of its mean, measured) = -10%..+13%
    // 3rd pass (user 2026-11-24 "try darkside flicker"): the curve Darkside Chronicles R101 keys on its two fire lights
    // (.sanm, 60-frame loop, see WF_DSC). 'random' = the 2nd pass (occasional 5% bursts, flicker[0] 0.05) kept as is.
    flickerCurve: 'dsc',
    // the upper wall darkens with height above the fires (user 2026-11-16: "don't forget the change of lighting across
    // the wall, darken this area", the top of the slab and the filled gap): file y from where it starts, where it is
    // full, and the colour factor there
    high: [-3500, -8600, 0.04],   // ("the top part should be more of a silhouette against the sky")
  },
};
const WF = {fires: {}, n: 0, added: 0,
  U: {wfFire: {value: new Float32Array(16)}, wfAmb: {value: new Float32Array(3)}, wfCol: {value: new Float32Array(3)}, wfRng: {value: new Float32Array(2)},
    wfRect: {value: new Float32Array(4)}, wfMap: {value: new Float32Array(4)}, wfPK: {value: new Float32Array(2)},
    wfH: {value: new Float32Array(20)}, wfB: {value: new Float32Array(4)}, wfI: {value: new Float32Array(4)}, wfS: {value: new Float32Array([0, -1, 1])}, wfUF: {value: new Float32Array([0, -1, 0, -1])}, wfZ: {value: new Float32Array([-1e9, -1e9 - 1, 1])}, wfFl: {value: new Float32Array([0, 1, 2])}, wfT: {value: 0}, wfX: {value: new Float32Array([0, -1, 1])}}};
const WF_HN = 10;   // hole outline points in the shader (closed: the first point repeated, padded with the last)
function wfOn() { const e = typeof document !== 'undefined' && document.getElementById('wallFix'); return e ? e.checked : true; }
WF.ready = typeof window === 'undefined' ? Promise.resolve() : Promise.all(Object.keys(WF_CFG).map(id =>
  fetch(`models/${id}.fx.json`, {cache: 'no-store'}).then(r => r.ok ? r.json() : null).catch(() => null)
    .then(j => { WF.fires[id] = j ? j.instances.filter(e => e.kind === 'fire').map(e => [e.x, e.y, e.z]) : []; })));

// after sfPatch / tcPatch: mark the wall faces, append the added ones
function wfPatch(id, meta) {
  WF.U.wfFl.value[0] = 0;   // no flicker unless this room sets it (the uniforms are shared by every room)
  const j = WF_CFG[id]; if (!j || !meta || !meta.corners) return;
  const C = meta.corners;
  for (const c of C) delete c.wf;
  if (!wfOn()) { WF.n = 0; return; }
  const [bu0, bv0, bu1, bv1] = j.box, k = j.per / j.unit;
  const inB = c => c[8] === j.tile && c[9] >= bu0 && c[9] <= bu1 && c[10] >= bv0 && c[10] <= bv1;
  // 50: face 903 (the hole's right edge) has a corner 37 off the plane; at 20 it kept the stretched game uv
  const front = c => Math.abs(c[2] - j.z) < 50 && c[0] >= j.x[0] && c[0] <= j.x[1];
  const side = c => Math.abs(c[0] - j.sideX) < 20 && c[2] >= j.sideZ[0] && c[2] <= j.sideZ[1];
  const fu = x => (j.u0x - x) * k, sideU = z => (j.u0x - j.sideX) * k + (j.z - z) * k, vv = y => (y - j.v0y) * k;
  let tmpl = null, n = 0;
  for (let f = 0; f + 2 < C.length; f += 3) {
    const fc = [C[f], C[f + 1], C[f + 2]]; if (!fc.every(inB)) continue;
    if (fc.every(front)) { for (const c of fc) c.wf = [fu(c[0]), vv(c[1])]; tmpl = tmpl || fc[0]; n++; }
    else if (fc.every(side)) { for (const c of fc) c.wf = [sideU(c[2]), vv(c[1])]; n++; }
  }
  if (!tmpl) return;
  // a corner like the game's wall corners (same coord, flags, texture), at p with planar texel coords w
  const mk = (p, w, kind) => { const c = tmpl.slice(); c.wfK = kind || 2; c[0] = Math.round(p[0]); c[1] = Math.round(p[1]); c[2] = Math.round(p[2]);
    c[9] = Math.min(bu1 - 1, Math.max(0, Math.round(((w[0] % j.per) + j.per) % j.per))); c[10] = Math.min(bv1 - 1, Math.max(0, Math.round(((w[1] % j.per) + j.per) % j.per)));
    c[11] = c[12] = c[13] = 128; c.wf = w; return c; };
  const add = [];
  // a triangle facing nrm (file coords; the room's front faces have (b-a)x(c-a) along their outside)
  const tri = (a, b, c, nrm) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    if (x[0] * nrm[0] + x[1] * nrm[1] + x[2] * nrm[2] < 0) add.push(a, c, b); else add.push(a, b, c);
  };
  const quad = (q, nrm) => { tri(q[0], q[1], q[2], nrm); tri(q[0], q[2], q[3], nrm); };
  const yard = [0, 0, 1];   // the front plane faces +z (the yard)
  for (const P of j.fill) quad(P.map(([x, y]) => mk([x, y, j.z], [fu(x), vv(y)])), yard);
  if (j.sideFill) quad(j.sideFill.map(([z, y]) => mk([j.sideX, y, z], [sideU(z), vv(y)])), [-1, 0, 0]);
  if (j.sideExt) quad(j.sideExt.map(([z, y]) => mk([j.sideX, y, z], [sideU(z), vv(y)])), [-1, 0, 0]);
  // thickness strips: u along the edge (arc length), v across the depth
  const D = j.depth;
  for (const E of j.edges) {
    let s = fu(E.p[0][0]);
    for (let i = 0; i + 1 < E.p.length; i++) {
      const [ax, ay] = E.p[i], [bx, by] = E.p[i + 1], L = Math.hypot(bx - ax, by - ay) * k;
      let nx = by - ay, ny = -(bx - ax); if (nx * E.out[0] + ny * E.out[1] < 0) { nx = -nx; ny = -ny; }
      quad([mk([ax, ay, j.z], [s, 0]), mk([bx, by, j.z], [s + L, 0]), mk([bx, by, j.z - D], [s + L, D * k]), mk([ax, ay, j.z - D], [s, D * k])], [nx, ny, 0]);
      s += L;
    }
  }
  if (j.sideTop) {   // the side return's top: x sideX..sideX + depth, z from the front's back face to its far end
    const z0 = j.z - D, z1 = j.sideFill[1][0], y = j.top;
    quad([mk([j.sideX, y, z0], [sideU(z0), 0]), mk([j.sideX + D, y, z0], [sideU(z0), D * k]),
          mk([j.sideX + D, y, z1], [sideU(z1), D * k]), mk([j.sideX, y, z1], [sideU(z1), 0])], [0, -1, 0]);
  }
  WF.U.wfB.value.fill(0);
  if (j.hole) {
    // kind 3: the detached panel over the hole (draws only inside the outline); kind 4: the back layer one thickness
    // behind (darker, more bricks kept); kind 5: the dark room behind, open towards the wall
    const B = j.breach, xs = j.hole.map(p => p[0]), ys = j.hole.map(p => p[1]);
    const hx0 = Math.min(...xs), hx1 = Math.max(...xs), hy1 = Math.max(...ys), wt = j.top;
    const pq = (x0, x1, y0, y1, z, kind) => quad([[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => mk([x, y, z], [fu(x), vv(y)], kind)), yard);
    pq(hx0, hx1, wt, hy1, j.z, 3);
    pq(hx0 - B, hx1, wt, hy1 + B, j.z - D, 4);
    const R = j.room, [x0, x1] = R.x, [y0, y1] = R.y, z0 = j.z - D, z1 = R.z;
    const box = (P, nrm) => quad(P.map(p => mk(p, [0, 0], 5)), nrm);
    box([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0]);   // floor (inside: up)
    // no ceiling or roof: the breach is open to the sky (user 2026-11-16: "remove the top strip over the breach")
    box([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1]);    // back
    box([[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]], [1, 0, 0]);    // left
    box([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], [-1, 0, 0]);   // right
    box([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], [1, 0, 0]);    // right (outside, past the wall's end)
    const H = WF.U.wfH.value, P = j.hole.concat([j.hole[0]]);
    for (let i = 0; i < WF_HN; i++) H.set(P[Math.min(i, P.length - 1)], i * 2);
    WF.U.wfB.value.set([B, j.brick[0], j.brick[1], j.brick[2]]);
    WF.U.wfI.value.set([z0, R.fall, R.dark, 0]);
  }
  for (const c of add) C.push(c);
  WF.n = n; WF.added = add.length / 3;
  // the shader's fires and colours for this room
  const F = WF.fires[id] || [];
  WF.U.wfFire.value.fill(0);
  F.slice(0, 4).forEach((p, i) => { WF.U.wfFire.value.set([p[0], p[1], p[2], 1], i * 4); });
  WF.U.wfAmb.value.set(j.amb.map(v => v / 128)); WF.U.wfCol.value.set(j.fire.map(v => v / 128)); WF.U.wfRng.value.set([j.near, j.far]);
  WF.U.wfS.value.set(j.high || [0, -1, 1]);
  WF.U.wfX.value.set(j.fade || [0, -1, 1]);
  WF.U.wfUF.value.set(j.upFade || [0, -1, 0, -1]);
  WF.U.wfZ.value.set(j.sideFade || [-1e9, -1e9 - 1, 1]);
  if (j.flicker && F.length) { WF.U.wfFl.value.set(j.flicker); WF.flCurve = j.flickerCurve || 'random'; wfTick(); }
  WF.U.wfMap.value.set([j.u0x, j.v0y, j.sideX, j.z]); WF.U.wfPK.value.set([j.per, j.per / j.unit]);
}
// per bucket: the wall faces get tcw = 2 (treecrown.js's attribute; WebGL has 16 attributes and the room shader uses
// them all but one, so no attribute of our own), vertex colour 1 (the colour comes from the shader); the brick picture's
// atlas origin and texel size go in a uniform (one wall per room)
function wfGeom(id, A, cs, g) {
  const j = WF_CFG[id]; if (!j || !wfOn() || !cs.some(c => c.wf)) return;
  const AP = A && A.packed;
  if (AP && typeof roUv === 'function') {
    const a = roUv(AP, j.tile, 0, 0), b = roUv(AP, j.tile, j.per - 1, j.per - 1), o = [a[0] - 0.5 / AP.S, a[1] - 0.5 / AP.S];
    if (Math.abs(b[0] - (o[0] + (j.per - 0.5) / AP.S)) > 1e-6 || Math.abs(b[1] - (o[1] + (j.per - 0.5) / AP.S)) > 1e-6) return;   // picture split in the pack: keep the game uv
    WF.U.wfRect.value.set([o[0], o[1], 1 / AP.S, 1 / AP.S]);
  } else {
    const cols = A.w / 256;
    WF.U.wfRect.value.set([((j.tile % cols) * 256) / A.w, (Math.floor(j.tile / cols) * 256) / A.h, 1 / A.w, 1 / A.h]);
  }
  let w = g.attributes.tcw ? g.attributes.tcw.array : null;
  if (!w) { w = new Float32Array(cs.length); g.setAttribute('tcw', new THREE.BufferAttribute(w, 1)); }
  const col = g.attributes.color;
  cs.forEach((c, i) => { if (!c.wf) return; w[i] = c.wfK || 2; if (col) col.array.set([1, 1, 1], i * 3); });
  g.attributes.tcw.needsUpdate = true;
  if (col) { if (g.userData && g.userData.col) g.userData.col.set(col.array); col.needsUpdate = true; }
}
// the brick texel: catalog_view.js SEAM_BLEND has already expanded map_fragment into its own texelColor line; take
// that line (else three's chunk) and let a wall face read the planar texel instead
const WF_TEX = `
	if ( vTcw > 1.5 ) {
		vec3 wfN = abs( normalize( cross( dFdx( vWfX ), dFdy( vWfX ) ) ) );
		vec2 wfQ = wfN.z >= max( wfN.x, wfN.y ) ? vec2( wfMap.x - vWfX.x, vWfX.y - wfMap.y ) :
			wfN.x >= wfN.y ? vec2( wfMap.x - wfMap.z + wfMap.w - vWfX.z, vWfX.y - wfMap.y ) : vec2( wfMap.x - vWfX.x, wfMap.w - vWfX.z );
		vec2 wfT = floor( mod( wfQ * wfPK.y, wfPK.x ) ) + 0.5;
		texelColor = texture2D( map, wfRect.xy + wfT * wfRect.zw );
		if ( wfCut( vWfX, vTcw, wfN ) ) discard;
	}`;
// signed distance (file units) to the hole outline, < 0 inside; and a per-brick hash
const WF_FN = `
float wfHole( vec2 p ) {
	float d = 1e18; bool c = false;
	for ( int i = 0; i < ${WF_HN - 1}; i ++ ) {
		vec2 a = wfH[ i ], b = wfH[ i + 1 ], e = b - a, w = p - a;
		if ( dot( e, e ) < 1.0 ) continue;
		vec2 q = w - e * clamp( dot( w, e ) / dot( e, e ), 0.0, 1.0 );
		d = min( d, dot( q, q ) );
		if ( ( a.y > p.y ) != ( b.y > p.y ) && p.x < a.x + ( p.y - a.y ) * e.x / e.y ) c = ! c;
	}
	return ( c ? - 1.0 : 1.0 ) * sqrt( d );
}
float wfHash( vec2 c ) { return fract( sin( dot( c, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
// the breach: true when this pixel's brick has broken away (X = file position, k = face kind, n = |face normal|);
// kinds 2 (the wall), 3 (the panel in the hole: only inside the outline), 4 (the back layer: keeps more)
bool wfCut( vec3 X, float k, vec3 n ) {
	if ( k < 1.5 || k > 4.5 || wfB.x <= 0.0 || n.z < max( n.x, n.y ) ) return false;
	vec2 T = vec2( wfMap.x - X.x, X.y - wfMap.y ) * wfPK.y;
	float r = floor( ( T.y - wfB.w ) / wfB.z ), sh = 0.5 * wfB.y * mod( r, 2.0 );
	float cx = floor( ( T.x + sh ) / wfB.y );
	vec2 Tc = vec2( ( cx + 0.5 ) * wfB.y - sh, ( r + 0.5 ) * wfB.z + wfB.w );
	float D = wfHole( vec2( wfMap.x - Tc.x / wfPK.y, wfMap.y + Tc.y / wfPK.y ) );
	float t = wfB.x * ( 0.8 * wfHash( vec2( cx, r ) ) + 0.5 * wfHash( floor( vec2( cx, r ) / 3.0 ) + 17.0 ) - 0.8 );
	if ( k > 3.5 ) t -= 0.5 * wfB.x;
	if ( D < t ) return true;
	return k > 2.5 && k < 3.5 && wfHole( X.xy ) > 0.0;
}
`;
const WF_DECL = 'uniform vec4 wfMap;\nuniform vec2 wfPK;\nuniform vec2 wfH[' + WF_HN + '];\nuniform vec4 wfB, wfI;\n';
// catalog_view.js otPreMat: the free-camera depth pre-pass draws the same faces with no colour; without the breach it
// wrote depth over the whole hole and hid the room behind it
function wfPreShader(sh) {
  Object.assign(sh.uniforms, WF.U);
  sh.vertexShader = 'attribute float tcw;\nvarying float vTcw;\nvarying vec3 vWfX;\n' +
    sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvTcw = tcw; vWfX = position;');
  sh.fragmentShader = 'varying float vTcw;\nvarying vec3 vWfX;\n' + WF_DECL + WF_FN + sh.fragmentShader.replace('#include <clipping_planes_fragment>',
    '#include <clipping_planes_fragment>\n\tif ( vTcw > 1.5 && wfCut( vWfX, vTcw, abs( normalize( cross( dFdx( vWfX ), dFdy( vWfX ) ) ) ) ) ) discard;');
}
function wfMapHook(fs) {
  const seam = '	vec4 texelColor = texture2D( map, vUv );';
  if (fs.includes(seam)) return fs.replace(seam, seam + WF_TEX);
  return fs.replace('#include <map_fragment>', THREE.ShaderChunk.map_fragment.replace('vec4 texelColor = texture2D( map, vUv );', 'vec4 texelColor = texture2D( map, vUv );' + WF_TEX));
}
// brick texel from the position (file coords), planar by the face's own normal: front faces (z) u from x, side faces
// (x) u running on round the corner from z, top faces (y) u from x and v from z; 126 texels per 3000 units, wrapped
// The flicker signal. Second pass (user 2026-11-24: "not realistic enough, I want the general light to be original with
// occasional 5% light flickers"; the first, a constant random wobble, replaced a sine one): 0 = the original light most
// of the time; every 0.4-2.5 s a short burst (80-350 ms) of a few uneven jumps, mostly dimmer, some brighter, eased in
// and out so a burst never snaps. Frame-rate independent. flicker[0] = the size of a jump (0.05).
const WFF = {wait: 0, left: 0, len: 1, tgt: 0, next: 0, v: 0, last: 0};
// Darkside Chronicles' fire light (R101 .sanm lights 0 and 1, read from darkside_viewer/viewer/models/scenes.json):
// colour keys [frame, % of peak] with zero slopes (Hermite, so each key is eased in and out), looping every 60 scene
// frames (the viewer's DS_SCENE_FPS 60 = 1 s; that rate is not confirmed from the game code). Returned as the change
// from the curve's mean, so the average light stays the original.
const WF_DSC = {keys: [[0, 60], [15, 40], [30, 100], [35, 60], [45, 80], [60, 60]], len: 60, fps: 60, mean: 0};
function wfDscAt(f) {
  const K = WF_DSC.keys; f = ((f % WF_DSC.len) + WF_DSC.len) % WF_DSC.len;
  let i = 0; while (i < K.length - 2 && K[i + 1][0] <= f) i++;
  const [f0, v0] = K[i], [f1, v1] = K[i + 1], t = (f - f0) / (f1 - f0);
  return v0 + (v1 - v0) * t * t * (3 - 2 * t);
}
WF_DSC.mean = (() => { let a = 0; for (let i = 0; i < 600; i++) a += wfDscAt(i / 10); return a / 600; })();
function wfDsc(now) { return wfDscAt(now / 1000 * WF_DSC.fps) / WF_DSC.mean - 1; }
function wfFlame(now) {
  const F = WFF, dt = Math.min(0.1, F.last ? (now - F.last) / 1000 : 0.016); F.last = now;
  if (F.left > 0) {
    F.left -= dt;
    if (now >= F.next) { F.tgt = Math.random() < 0.7 ? -(0.4 + 0.6 * Math.random()) : 0.3 + 0.7 * Math.random(); F.next = now + 30 + Math.random() * 70; }
    const env = Math.min(1, Math.min(F.len - F.left, F.left) / 0.04);   // ease in and out over 40 ms
    F.v += (F.tgt * env - F.v) * (1 - Math.exp(-30 * dt));
  } else {
    F.v += (0 - F.v) * (1 - Math.exp(-20 * dt));
    F.wait -= dt;
    if (F.wait <= 0) { F.len = F.left = 0.08 + Math.random() * 0.27; F.wait = 0.4 + Math.random() * 2.1; F.next = 0; }
  }
  return Math.max(-1, Math.min(1, F.v));
}
function wfTick() {
  if (WF.tick) return;
  const f = now => { if (!(WF.U.wfFl.value[0] > 0)) { WF.tick = 0; return; } WF.U.wfT.value = WF.flCurve === 'dsc' ? wfDsc(now) : wfFlame(now); WF.tick = requestAnimationFrame(f); };
  WF.tick = requestAnimationFrame(f);
}
function wfShader(sh) {
  Object.assign(sh.uniforms, WF.U);
  sh.vertexShader = 'varying vec3 vWfX;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWfX = position;');
  sh.fragmentShader = 'uniform vec4 wfFire[4];\nuniform vec3 wfAmb, wfCol;\nuniform vec2 wfRng;\nuniform vec3 wfS, wfX, wfZ, wfFl;\nuniform float wfT;\nuniform vec4 wfRect, wfUF;\nvarying vec3 vWfX;\n' +
    WF_DECL + WF_FN +
    wfMapHook(sh.fragmentShader).replace('#include <color_fragment>', `#include <color_fragment>
	if ( wfFl.x > 0.0 ) {   // firelight flicker, every face near a fire (three detuned waves per fire)
		// one shared flicker (per-fire phases averaged each other out on a wall between fires: +-2.5% measured), its
		// strength by the nearest fire's reach
		float wfW = 0.0;
		for ( int i = 0; i < 4; i ++ ) if ( wfFire[i].w > 0.5 ) wfW = max( wfW, 1.0 - smoothstep( wfFl.y, wfFl.z, distance( vWfX, wfFire[i].xyz ) ) );
		float wfN = wfW * wfW * wfT;   // wfT: the flicker value, a random fire signal made per frame in wfTick (-1..1)
		diffuseColor.rgb *= 1.0 + wfFl.x * wfN * vec3( 1.0, 0.96, 0.9 );   // near-neutral: brightness, not hue (user: "keep the colors more or less the same")
	}
	if ( vTcw > 1.5 ) {
		float wfD = 1e9;
		for ( int i = 0; i < 4; i ++ ) if ( wfFire[i].w > 0.5 ) wfD = min( wfD, distance( vWfX, wfFire[i].xyz ) );
		float wfG = 1.0 - smoothstep( wfRng.x, wfRng.y, wfD );
		diffuseColor.rgb *= mix( wfAmb, wfCol, wfG * wfG ) * mix( 1.0, wfS.z, smoothstep( 0.0, 1.0, ( wfS.x - vWfX.y ) / ( wfS.x - wfS.y ) ) )
			* mix( 1.0, wfX.z, smoothstep( 0.0, 1.0, ( wfX.x - vWfX.x ) / ( wfX.x - wfX.y ) ) );
		// upFade: the added corner raise and its side return go to black upward
		if ( vWfX.x >= wfUF.x && vWfX.x <= wfUF.y ) diffuseColor.rgb *= 1.0 - smoothstep( 0.0, 1.0, ( wfUF.z - vWfX.y ) / ( wfUF.z - wfUF.w ) );
		// sideFade: the side wall's extension darkens going back (z below wfZ.x)
		if ( vWfX.z < wfZ.x ) diffuseColor.rgb *= mix( 1.0, wfZ.z, smoothstep( 0.0, 1.0, ( wfZ.x - vWfX.z ) / ( wfZ.x - wfZ.y ) ) );
		if ( vTcw > 3.5 ) diffuseColor.rgb *= vTcw > 4.5 ? wfI.z * exp( -max( 0.0, wfI.x - vWfX.z ) / wfI.y ) : 0.5;
	}`);
}
if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => {
  const e = document.getElementById('wallFix'); if (!e) return;
  try { const s = localStorage.getItem('wallFix'); if (s !== null) e.checked = s === '1'; } catch (x) {}
  e.addEventListener('change', () => {
    try { localStorage.setItem('wallFix', e.checked ? '1' : '0'); } catch (x) {}
    const gm = typeof GVM !== 'undefined' && GVM && GVM.on;   // game mode: from the next room load
    if (!gm && typeof cur !== 'undefined' && cur && cur.d && WF_CFG[cur.d.id] && typeof loadCat === 'function') loadCat(cur.d.id);
  });
});
