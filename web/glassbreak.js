// NOT THE GAME (user 2026-11-24, hospital ward rooms): breakable window panes and an animated TV static screen.
//  - Breakable panes ("make window pane breakable on being shot"; "the example of the broken pane is to the right on
//    screen 2" = the game's own broken window in 12/7, tile page 10 CLUT 448,482 u 0-63 v 168-231, saved as
//    models/glass/broken_window.png, its clear texels = the hole). A round the game fires (the worker's shot count, as
//    fps.js envFlash) is a ray from the camera through the crosshair against the room meshes; when the first surface it
//    meets is a listed pane, inside the pane rectangle, that pane shows the broken picture from then on: the jagged glass
//    at the edges (lit by the face's own vertex colour) and black where the glass is gone, as the game's broken window.
//    Its painted-glass reflection (glassrefl.js GLASS_PAINT) is switched off on those faces. One pane = one rectangle
//    of one window; the other pane of the window stays whole. Broken panes stay broken for the page session.
//  - TV static (12/8: "make the tv static screen animated TV white noise texture so it looks realistic"): the game's
//    TV texture is one still frame of noise. Over the noise rectangle (rounded corners, measured from the texels) a
//    shader draws analogue snow over the whole glass up to the bezel lip (u 87..168, v 6..55): soft round grains stretched along
//    64 scan lines, a new field 60 times a second, a slow rolling band (2026-11-25: was square half-texel cells, "looks bad").
//  Both are overlays: a child mesh per room mesh sharing its geometry, drawing only the tagged faces (polygon offset,
//  the room's OT depth bias). The game's faces and textures are untouched. window.GLASSBREAK = false turns both off.
//  Per room: the window tile (page, bpp, CLUT), the texel box the window faces lie in and the pane rectangles
//  (inclusive texels; frames and mullion outside them), measured from the room atlases (captures/atlas_<room>.json).
//    12/7 ROOM_C_269: two windows on the z 4575 wall (x -3975..-2025 and -975..974), tile 26.
//    12/8 ROOM_C_2D2: one window (x -975..975), page 13 CLUT 320,482 u 64-127 v 64-127 (top and bottom halves).
//    12/9 ROOM_C_32A: one window, the same picture at u 0-63 v 0-63.
//    12/5 ROOM_C_1C2 (user 2026-11-24 "hospital 2F add glass reflections to the ceiling glass, take into account the
//      breakability of the panes"): the skylight over the elevator hall, tile 28 = page 13 CLUT 432,481, a 4 x 2 grid of
//      64-texel panes (u 0-255 v 0-127; glass texels STP alpha 128 u 2-61 v 3-60, frame opaque); the game's own broken
//      pane is the cell u 192-255 v 64-127 (no face uses it in this room: clear texels = the hole), saved as
//      models/glass/broken_skylight.png. This glass is the game's blended glass, so a shot pane cannot just be painted
//      over: 'open' panes have their faces folded away (degenerate, the game's twin with them) and a copy of the pane
//      draws the broken cell, blended at the cell's own alpha (clear = the hole, 128 = half glass, 255 = frame).
//      'cell' = the pane's picture origin is its own 64-texel cell (else the box origin).
const GB_ROOMS = {
  ROOM_C_1C2: [{page: 13, bpp: 0, cx: 432, cy: 481, box: [0, 0, 255, 127], cell: 64, open: 'broken_skylight.png',
    panes: [[2, 3, 61, 60], [66, 3, 125, 60], [130, 3, 189, 60], [194, 3, 253, 60], [2, 67, 61, 124], [66, 67, 125, 124], [130, 67, 189, 124]]}],
  ROOM_C_269: [{page: 10, bpp: 0, cx: 464, cy: 482, box: [64, 168, 127, 231], panes: [[67, 171, 91, 229], [97, 171, 124, 229]]}],
  ROOM_C_2D2: [{page: 13, bpp: 0, cx: 320, cy: 482, box: [64, 64, 127, 127], panes: [[67, 67, 91, 125], [97, 67, 124, 125]]}],
  ROOM_C_32A: [{page: 13, bpp: 0, cx: 320, cy: 482, box: [0, 0, 63, 63], panes: [[3, 3, 27, 61], [33, 3, 60, 61]]}],
  // C/3 ROOM_C_10D hospital 1F (user 2026-12-01, tris 746-749 tile 30: "make window breakable, you can find similar windows
  // in other rooms that have broken version" / "hospital 2f windows only"): the z 4577 window, page 12 CLUT 480,482,
  // 48 x 64 texels u 96-143 v 96-159, panes u 97-117 / 121-141 v 98-155 (frame u 96 / 142-143, mullion 118-120, from the
  // texel column/row means). No broken picture of it on the disc: 'pic' = the 2F broken window (12/7) shard mask
  // resampled onto these panes, shards in this window's own glass texels (+18), frame and mullion its own
  // (models/glass/broken_window_c10d.png, scratchpad c10d_broken.py). One 'pic' per room (the overlay's material).
  ROOM_C_10D: [{page: 12, bpp: 0, cx: 480, cy: 482, box: [96, 96, 143, 159], pic: 'broken_window_c10d.png',
    panes: [[97, 98, 117, 155], [121, 98, 141, 155]]}]};
// 12/8 TV on its ceiling arm (x -700..-996, z 1969..2580): page 12 CLUT 720,248; its faces lie in u 80-175 v 0-63
// (front face u 104-152 v 15-47 and the four bevel faces); the noise is u 95-162 v 11-51 with ~6-texel round corners.
const GB_TV = {ROOM_C_2D2: {page: 12, bpp: 0, cx: 720, cy: 248, box: [80, 0, 175, 63], rect: [87, 6, 168, 55], r: 3}};
const GB = {broken: new Map(), ids: new Map(), uT: {value: 0}, uB: {value: new Float32Array(32)}, tex: null, room: null,
            shotSrc: undefined, shots: null, raw: null, stat: {}};
const gbOn = () => window.GLASSBREAK !== false;
function gbTexture(name = 'broken_window.png') {
  GB.texs = GB.texs || {}; if (GB.texs[name]) return GB.texs[name];
  const t = new THREE.TextureLoader().load('models/glass/' + name);
  t.flipY = false; t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
  return GB.texs[name] = t;
}
const gbMatch = (t, e) => t && t.page === e.page && t.bpp === e.bpp && t.cx === e.cx && t.cy === e.cy;
const gbIn = (F, b) => F.every(q => q[9] >= b[0] && q[9] <= b[2] && q[10] >= b[1] && q[10] <= b[3]);
// the pane a face belongs to: the rectangle nearest the face's centre texel (u and v), and where that rectangle's centre
// lies in the room (the face's texel -> room affine map), so the two quads of one pane get the same key
function gbPaneKey(F, e, ei, rf) {
  const cu = (F[0][9] + F[1][9] + F[2][9]) / 3, cv = (F[0][10] + F[1][10] + F[2][10]) / 3; let r = 0, best = 1e9;
  const dd = (x, a, b) => x < a ? a - x : x > b ? x - b : 0;
  if (rf !== undefined) r = rf;
  else e.panes.forEach((p, k) => { const d = dd(cu, p[0], p[2]) + dd(cv, p[1], p[3]); if (d < best) { best = d; r = k; } });
  const p = e.panes[r], tu = (p[0] + p[2]) / 2, tv = (p[1] + p[3]) / 2;
  const [a, b, c] = F, d1u = b[9] - a[9], d1v = b[10] - a[10], d2u = c[9] - a[9], d2v = c[10] - a[10], det = d1u * d2v - d2u * d1v;
  if (Math.abs(det) < 1e-6) return null;
  const s = ((tu - a[9]) * d2v - d2u * (tv - a[10])) / det, t = (d1u * (tv - a[10]) - (tu - a[9]) * d1v) / det;
  const w = [0, 1, 2].map(k => a[k] + s * (b[k] - a[k]) + t * (c[k] - a[k]));
  return {r, key: `${ei}:${r}:${w.map(x => Math.round(x / 100)).join(',')}`};
}
function gbVertexShader(ot) {
  return `attribute vec4 gbA;\nattribute vec4 gbR;\nattribute vec2 gbO;\nattribute vec4 gbR2;\nattribute float gbP2;\n${ot ? 'attribute float otb;\n' : ''}
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec4 vA; varying vec4 vR; varying vec2 vO; varying vec3 vC; varying vec4 vR2; varying float vP2;
void main() {
  vA = gbA; vR = gbR; vO = gbO; vR2 = gbR2; vP2 = gbP2;
#ifdef USE_COLOR
  vC = color;
#else
  vC = vec3(1.0);
#endif
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  ${ot ? `mvPosition.xyz -= normalize(mvPosition.xyz) * (otb * ${OT_BIAS_UNITS.toFixed(1)});` : ''}
  gl_Position = projectionMatrix * mvPosition;
#include <logdepthbuf_vertex>
}`;   // the renderer runs a logarithmic depth buffer: without these chunks the overlay fails the depth test
}
const GB_FRAG = `#include <logdepthbuf_pars_fragment>
uniform sampler2D gbTex; uniform float gbT; uniform float gbB[32];
varying vec4 vA; varying vec4 vR; varying vec2 vO; varying vec3 vC; varying vec4 vR2; varying float vP2;
float gbH(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
// sine-free hash (Hoskins hash13) for the TV grains: the sin hash bands diagonally at large inputs, and a field made by
// shifting the last one by (71, 37) cells crawled diagonally (user 2026-11-25 "I can see diagonal loop of the noise")
float gbH3(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
// one texel of a broken pane picture: rgb + coverage (0 = not ours: outside both pane rectangles or the pane is whole)
// The rectangles arrive as interpolated varyings: a constant comes out as 116.99998 at some pixels, and an exact
// 't <= 117' test then dropped the pane's edge texel column at random as the view moved (user 2026-12-01 "broken
// window shimmering in motion": ~550 pixels flipping hole/glass per frame on C/10D u 117). Half-texel margins
bool gbIn(vec2 t, vec4 r) { return t.x > r.x - 0.5 && t.y > r.y - 0.5 && t.x < r.z + 0.5 && t.y < r.w + 0.5; }
vec4 gbTap(vec2 t) {
  float pid = -1.0;
  if (gbIn(t, vR)) pid = vA.w;
  else if (vP2 > -0.5 && gbIn(t, vR2)) pid = vP2;
  if (pid < 0.0) return vec4(0.0);
  bool br = false;
  for (int i = 0; i < 32; i++) if (abs(float(i) - pid) < 0.5 && gbB[i] > 0.5) br = true;
  if (!br) return vec4(0.0);
  vec4 s = texture2D(gbTex, (t - vO + 0.5) / 64.0);
  return vec4(s.a < 0.5 ? vec3(0.0) : s.rgb * vC, 1.0);
}
void main() {
#include <logdepthbuf_fragment>
  if (vA.z < 0.5 || vA.z > 2.5) discard;   // 3 = an 'open' pane: drawn by its own copy once broken (gbOpen)
  if (vA.z < 1.5) {   // a pane: drawn only once broken (the game's nearest texels)
    vec4 c = gbTap(floor(vA.xy));
    if (c.a < 0.5) discard;
    gl_FragColor = c;
    return;
  }
  vec2 tx = floor(vA.xy);
  if (!gbIn(tx, vR)) discard;
  // TV static: rounded rectangle, faded into the game's glass over its outer 6 texels (user 2026-11-25 "no sharp edges,
  // the image has to smoothly blend into original material")
  vec2 c = (vR.xy + vR.zw + 1.0) * 0.5, hs = (vR.zw - vR.xy + 1.0) * 0.5, q = abs(vA.xy - c) - hs + 3.0;
  float fa = smoothstep(0.0, 6.0, 3.0 - length(max(q, 0.0)) - min(max(q.x, q.y), 0.0));
  if (fa <= 0.0) discard;
  // analogue snow (user 2026-11-25: "I want something like second image", images 163.webp; earlier square cells and
  // fine streak noise both rejected): soft round grains of light on a dark tube, each one a blob stretched along its
  // scan line. 64 lines x 72 grains, every grain a random brightness, position and size; a pixel sums its 3x3
  // neighbouring grains as gaussians, so they merge into the clumps and worms of real snow. A new field 60 times a
  // second, faint gap between lines, slow rolling band, cool blue-grey phosphor, darker at the rim
  float fr = mod(floor(gbT * 60.0), 4093.0);
  vec2 uv = (vA.xy - vR.xy) / (vR.zw - vR.xy + 1.0);
  vec2 gp = uv * vec2(72.0, 64.0), gc = floor(gp);
  float acc = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 cc = gc + vec2(float(i), float(j));
    float br = gbH3(vec3(cc, fr)), ox = gbH3(vec3(cc, fr + 4099.0)) - 0.5, oy = (gbH3(vec3(cc, fr + 8209.0)) - 0.5) * 0.3,
          sz = 0.55 + 0.45 * gbH3(vec3(cc, fr + 12301.0));
    vec2 d = (gp - cc - 0.5 - vec2(ox, oy)) / vec2(0.78 * sz, 0.46 * sz);
    acc += br * exp(-dot(d, d));
  }
  float n = clamp(acc * 1.7, 0.0, 1.0);
  float scan = 0.9 + 0.1 * sin(fract(gp.y) * 3.14159);
  float roll = 1.0 + 0.15 * exp(-pow((fract(uv.y * 0.5 - gbT * 0.23) - 0.5) * 6.0, 2.0));
  float edge = 1.0 - 0.3 * smoothstep(0.6, 1.0, length((vA.xy - c) / hs));
  float g = (0.14 + 0.86 * n) * scan * roll * edge;
  gl_FragColor = vec4(g * vec3(0.88, 0.93, 1.0), fa);
}`;
// the broken copy of an 'open' pane: the game's broken cell at its own alpha (clear = the hole)
const GB_FRAG_OPEN = `#include <logdepthbuf_pars_fragment>
uniform sampler2D gbTex;
varying vec4 vA; varying vec4 vR; varying vec2 vO; varying vec3 vC;
void main() {
#include <logdepthbuf_fragment>
  vec2 tx = floor(vA.xy);
  vec4 s = texture2D(gbTex, (tx - vO + 0.5) / 64.0);
  if (s.a < 0.05) discard;
  gl_FragColor = vec4(s.rgb * vC, s.a > 0.9 ? 1.0 : 0.5);
}`;
function gbOpenMaterial(ot, tex) {
  return new THREE.ShaderMaterial({uniforms: {gbTex: {value: tex}}, vertexShader: gbVertexShader(ot), fragmentShader: GB_FRAG_OPEN,
    vertexColors: true, side: THREE.DoubleSide, transparent: true, depthWrite: false});
}
function gbMaterial(ot, pic) {
  return new THREE.ShaderMaterial({uniforms: {gbTex: {value: gbTexture(pic)}, gbT: GB.uT, gbB: GB.uB},
    vertexShader: gbVertexShader(ot), fragmentShader: GB_FRAG, vertexColors: true, side: THREE.DoubleSide,
    transparent: true, depthWrite: false,   // the TV static fades out at its rim; panes stay alpha 1
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4});
}
// the faces gbSetup tags keep their own corners when the room optimiser welds the room (roomopt.js roWeld, called from
// catalog_view.js): the two panes of a window share the mullion corner (same place, same texel), so welded, that corner
// carried the last pane's id and rectangle and both panes' triangles blended between them; a shot pane broke as a
// diagonal triangle (user 2026-12-06 "breaking them leaves a triangle", C/8: pane 0 corners read pid 1, rect u0 97)
function gbWeldApart(id, A, cs) {
  const W = GB_ROOMS[id]; if (!W || !gbOn() || !A || !A.tiles) return null;
  const s = new Set();
  for (let i = 0; i + 2 < cs.length; i += 3) {
    const c = cs[i]; if (c[8] < 0) continue;
    const t = A.tiles[c[8]], F = [cs[i], cs[i + 1], cs[i + 2]];
    if (W.some(e => gbMatch(t, e) && gbIn(F, e.box))) s.add(i / 3);
  }
  return s.size ? s : null;
}
function gbClear() {
  for (const m of (typeof meshes !== 'undefined' ? meshes : [])) { const o = m.userData.gbOv; if (o) { m.remove(o); o.material.dispose(); m.userData.gbOv = null; }
    for (const h of m.userData.gbHoles || []) { m.remove(h); h.material.dispose(); h.geometry.dispose(); } m.userData.gbHoles = null; }
}
// tag the room's faces and attach the overlays
function gbSetup() {
  gbClear(); GB.room = null; GB.stat = {};
  if (!gbOn() || typeof cur === 'undefined' || !cur || cur.kind !== 'cat' || !cur.d || !cur.d.atlas) return;
  const id = cur.d.id, W = GB_ROOMS[id] || [], TV = GB_TV[id]; GB.room = id;
  if (!W.length && !TV) return;
  if (!GB.ids.has(id)) GB.ids.set(id, new Map());
  const ids = GB.ids.get(id), T = cur.d.atlas.tiles, otBias = !$('otbias') || $('otbias').checked;
  let panes = 0, tv = 0;
  for (const m of meshes) {
    const u = m.userData, g = m.geometry, cs = u.cs; if (!cs) continue;
    const n = cs.length, A = new Float32Array(n * 4), R = new Float32Array(n * 4), O = new Float32Array(n * 2), faces = [];
    const R2 = new Float32Array(n * 4), P2 = new Float32Array(n).fill(-1);
    for (let i = 0; i < n; i += 3) {
      const c = cs[i]; if (c[8] < 0) continue;
      const t = T[c[8]], F = [cs[i], cs[i + 1], cs[i + 2]];
      let kind = 0, rect = null, o = [0, 0], pid = 0, rect2 = [0, 0, -1, -1], pid2 = -1;
      W.forEach((e, ei) => { if (kind || !gbMatch(t, e) || !gbIn(F, e.box)) return;
        const k = gbPaneKey(F, e, ei); if (!k) return;
        if (!ids.has(k.key)) ids.set(k.key, ids.size);
        const p = e.panes[k.r];
        o = e.cell ? [Math.floor(p[0] / e.cell) * e.cell, Math.floor(p[1] / e.cell) * e.cell] : [e.box[0], e.box[1]];
        kind = e.open ? 3 : 1; rect = e.open ? [o[0], o[1], o[0] + e.cell - 1, o[1] + e.cell - 1] : p;
        pid = ids.get(k.key); const keys = [{key: k.key, r: k.r}];
        // a face whose texels reach a second pane (C/10D: the game cuts its window into two quads diagonally across both
        // panes): that pane is tested per texel in the shader (gbR2 / gbP2). Up to two panes per face; 'open' panes never
        if (!e.open) {
          const u0 = Math.min(F[0][9], F[1][9], F[2][9]), u1 = Math.max(F[0][9], F[1][9], F[2][9]);
          const v0 = Math.min(F[0][10], F[1][10], F[2][10]), v1 = Math.max(F[0][10], F[1][10], F[2][10]);
          const r2 = e.panes.findIndex((q, r) => r !== k.r && q[0] <= u1 && q[2] >= u0 && q[1] <= v1 && q[3] >= v0);
          const k2 = r2 >= 0 ? gbPaneKey(F, e, ei, r2) : null;
          if (k2) { if (!ids.has(k2.key)) ids.set(k2.key, ids.size); rect2 = e.panes[r2]; pid2 = ids.get(k2.key); keys.push({key: k2.key, r: r2}); }
        }
        faces.push({f: i / 3, pid, key: k.key, keys, ei, open: e.open || null}); panes++; });
      if (!kind && TV && gbMatch(t, TV) && gbIn(F, TV.box)) { kind = 2; rect = TV.rect; tv++; }
      if (!kind) continue;
      for (let k = 0; k < 3; k++) { const j = i + k;
        A.set([F[k][9] + 0.5, F[k][10] + 0.5, kind, pid], j * 4); R.set(rect, j * 4); O.set(o, j * 2); R2.set(rect2, j * 4); P2[j] = pid2; }
    }
    if (!faces.length && !A.some((v, j) => j % 4 === 2 && v === 2)) continue;
    u.gbOt = otBias && u.otb && !!g.attributes.otb; u.gbCut = new Set();
    let a = A, r = R, oo = O, r2 = R2, p2 = P2;
    if (g.index) {   // welded rooms (roomopt mod): corner -> vertex, as glassrefl.js glrMask
      const I = g.index.array, nv = g.attributes.position.count; a = new Float32Array(nv * 4); r = new Float32Array(nv * 4); oo = new Float32Array(nv * 2);
      r2 = new Float32Array(nv * 4); p2 = new Float32Array(nv).fill(-1);
      for (let i = 0; i < I.length; i++) { a.set(A.subarray(i * 4, i * 4 + 4), I[i] * 4); r.set(R.subarray(i * 4, i * 4 + 4), I[i] * 4); oo.set(O.subarray(i * 2, i * 2 + 2), I[i] * 2);
        r2.set(R2.subarray(i * 4, i * 4 + 4), I[i] * 4); p2[I[i]] = P2[i]; }
    } else if (A.length / 4 !== g.attributes.position.count) continue;
    g.setAttribute('gbA', new THREE.BufferAttribute(a, 4)); g.setAttribute('gbR', new THREE.BufferAttribute(r, 4)); g.setAttribute('gbO', new THREE.BufferAttribute(oo, 2));
    g.setAttribute('gbR2', new THREE.BufferAttribute(r2, 4)); g.setAttribute('gbP2', new THREE.BufferAttribute(p2, 1));
    u.gbFaces = faces;
    const ov = new THREE.Mesh(g, gbMaterial(otBias && u.otb && !!g.attributes.otb, (W.find(e => e.pic) || {}).pic));
    ov.frustumCulled = false; ov.renderOrder = 1.6; ov.userData.gb = 1; u.gbOv = ov; m.add(ov);
  }
  gbUniform(); GB.stat = {room: id, paneFaces: panes, tvFaces: tv, panes: ids.size};
}
function gbUniform() {
  const ids = GB.ids.get(GB.room), set = GB.broken.get(GB.room) || new Set(), B = GB.uB.value; B.fill(0);
  if (ids) for (const [k, v] of ids) if (set.has(k) && v < 32) B[v] = 1;
  gbGlass(); gbOpen(set);
}
// after every room pose (catalog_view.js rewrites the positions from the corners each frame): fold them again
function gbRepose() {
  if (typeof meshes === 'undefined') return;
  for (const m of meshes) { const u = m.userData; if (!u.gbCut || !u.gbCut.size || m.geometry.index) continue;
    const P = m.geometry.attributes.position, A = P.array;
    for (const f of u.gbCut) for (let k = 1; k < 3; k++) for (let c = 0; c < 3; c++) A[(f * 3 + k) * 3 + c] = A[f * 9 + c];
    P.needsUpdate = true; }
}
// broken 'open' panes: fold the pane's faces (the game's glass and its blended twin share the geometry) and draw a
// copy of them with the broken cell. Welded rooms (roomopt mod: indexed, corners shared): the face's index triplet is
// made degenerate instead (moving a shared vertex would drag the neighbours); 2026-12-01 fix, before this a welded
// room's shot pane only lost its reflection ("leaves flat color pane", C/1C2 with the mod on)
function gbOpen(set) {
  for (const m of meshes) {
    const u = m.userData, g = m.geometry; if (!u.gbFaces || !u.gbCut) continue;
    const fs = u.gbFaces.filter(f => f.open && set.has(f.key) && !u.gbCut.has(f.f)); if (!fs.length) continue;
    const I = g.index ? g.index.array : null, vi = (f, k) => I ? I[f * 3 + k] : f * 3 + k;
    const P = g.attributes.position, names = ['position', 'color', 'gbA', 'gbR', 'gbO', 'gbR2', 'gbP2'].concat(u.gbOt ? ['otb'] : []);
    const ng = new THREE.BufferGeometry();
    for (const nm of names) { const a = g.attributes[nm]; if (!a) continue; const w = a.itemSize, out = new Float32Array(fs.length * 3 * w);
      fs.forEach((f, j) => { for (let k = 0; k < 3; k++) for (let c = 0; c < w; c++) out[(j * 3 + k) * w + c] = a.array[vi(f.f, k) * w + c]; });
      if (nm === 'gbA') for (let j = 0; j < fs.length * 3; j++) out[j * 4 + 2] = 1;
      ng.setAttribute(nm, new THREE.BufferAttribute(out, w)); }
    for (const f of fs) { u.gbCut.add(f.f);
      if (I) { I[f.f * 3 + 1] = I[f.f * 3 + 2] = I[f.f * 3]; }
      else for (let k = 1; k < 3; k++) for (let c = 0; c < 3; c++) P.array[(f.f * 3 + k) * 3 + c] = P.array[f.f * 9 + c]; }
    if (I) g.index.needsUpdate = true; else P.needsUpdate = true;
    g.computeBoundingSphere();
    const hm = new THREE.Mesh(ng, gbOpenMaterial(u.gbOt, gbTexture(fs[0].open)));
    hm.frustumCulled = false; hm.renderOrder = 1.6; hm.userData.gb = 1; m.add(hm); (u.gbHoles = u.gbHoles || []).push(hm);
  }
}
// a broken pane reflects nothing: its faces leave the painted glass (glassrefl.js 'glass' 9 -> 0, repacked)
function gbGlass() {
  const set = GB.broken.get(GB.room); if (!set || !set.size) return;
  for (const m of meshes) {
    const u = m.userData, g = m.geometry, G = g.attributes.glass; if (!G || !u.gbFaces) continue;
    let ch = 0;
    // a face across two panes keeps its reflection until both are broken (the broken overlay covers the reflection)
    for (const f of u.gbFaces) if ((f.keys || [f]).every(q => set.has(q.key))) for (let k = 0; k < 3; k++) {
      const v = g.index ? g.index.array[f.f * 3 + k] : f.f * 3 + k; if (G.array[v] !== 0) { G.array[v] = 0; ch++; } }
    if (ch) { G.needsUpdate = true; if (typeof glrPack === 'function') glrPack(g); }
  }
}
// NOT THE GAME (user 2026-11-25: "when the glass is broken, it disables its collision so that the blood splatters don't
// stick to the openings of broken panes"): a broken pane is no surface for our effect rays. An ordinary pane's face stays
// in the room mesh (the broken picture is only the overlay above it), so bcTargets still returns it; the callers drop
// hits on it (otsgore.js ogDecalHit, otsshell.js oshStep) and the ray goes on behind. Folded 'open' faces are degenerate
// and never hit. gbPaneOf: the pane key of a Raycaster hit, with gbShot's own face lookup and texel test (a hit on the
// frame or mullion part of the face is no pane: it stays a surface), else null.
function gbPaneOf(h) {
  if (!h || !h.object || !GB.room || !GB_ROOMS[GB.room]) return null;
  const m = h.object, u = m.userData, f = u && u.gbFaces && u.gbFaces.find(q => q.f === h.faceIndex);
  if (!f || !u.cs) return null;
  const g = m.geometry, cs = u.cs, P = g.attributes.position, vi = k => g.index ? g.index.array[f.f * 3 + k] : f.f * 3 + k;
  const tri = [0, 1, 2].map(k => new THREE.Vector3().fromBufferAttribute(P, vi(k)));
  const bc = new THREE.Triangle(tri[0], tri[1], tri[2]).getBarycoord(m.worldToLocal(h.point.clone()), new THREE.Vector3());
  const C = [cs[f.f * 3], cs[f.f * 3 + 1], cs[f.f * 3 + 2]];
  const tu = bc.x * C[0][9] + bc.y * C[1][9] + bc.z * C[2][9], tv = bc.x * C[0][10] + bc.y * C[1][10] + bc.z * C[2][10];
  return gbKeyAt(f, tu, tv);
}
// the pane key of face entry f holding texel (tu, tv), else null (the frame or mullion)
function gbKeyAt(f, tu, tv) {
  const e = GB_ROOMS[GB.room][+f.key.split(':')[0]]; if (!e) return null;
  for (const q of f.keys || [{key: f.key, r: +f.key.split(':')[1]}]) {
    const p = e.panes[q.r]; if (p && tu >= p[0] && tu <= p[2] + 1 && tv >= p[1] && tv <= p[3] + 1) return q.key; }
  return null;
}
function gbBrokenFace(h) {
  const set = GB.room && GB.broken.get(GB.room); if (!set || !set.size) return false;
  const k = gbPaneOf(h); return k !== null && set.has(k);
}
// the decal tag of a hit: room and pane (pane keys repeat between rooms), else null
function gbPaneTag(h) { const k = gbPaneOf(h); return k === null ? null : GB.room + '|' + k; }
// a round fired: the first room surface on the crosshair ray
function gbShot(cam) {   // cam: tests only (a camera aimed at a pane); else the view's camera
  cam = cam || camera; if (!GB.room || !cam) return;
  const rc = new THREE.Raycaster(); rc.setFromCamera({x: 0, y: 0}, cam);
  const hits = rc.intersectObjects(meshes.filter(m => m.visible), false);
  GB.stat.lastShot = hits.length ? Math.round(hits[0].distance) : -1;
  for (const h of hits) {
    const m = h.object, u = m.userData, f = u.gbFaces && u.gbFaces.find(q => q.f === h.faceIndex);
    if (f) {
      const g = m.geometry, cs = u.cs, P = g.attributes.position, vi = k => g.index ? g.index.array[f.f * 3 + k] : f.f * 3 + k;
      const tri = [0, 1, 2].map(k => new THREE.Vector3().fromBufferAttribute(P, vi(k)));
      const bc = new THREE.Triangle(tri[0], tri[1], tri[2]).getBarycoord(m.worldToLocal(h.point.clone()), new THREE.Vector3());
      const C = [cs[f.f * 3], cs[f.f * 3 + 1], cs[f.f * 3 + 2]];
      const tu = bc.x * C[0][9] + bc.y * C[1][9] + bc.z * C[2][9], tv = bc.x * C[0][10] + bc.y * C[1][10] + bc.z * C[2][10];
      GB.stat.lastTexel = [Math.round(tu), Math.round(tv)];
      const key = gbKeyAt(f, tu, tv); if (key === null) return;   // the frame or mullion
      if (!GB.broken.has(GB.room)) GB.broken.set(GB.room, new Set());
      const fresh = !GB.broken.get(GB.room).has(key);
      GB.broken.get(GB.room).add(key); GB.stat.broke = key; gbUniform();
      if (fresh) gbBurst(C, f, key, cam);   // the game's window-shot effect 0xE + its sound, at this pane
      if (typeof ogDecalPane === 'function') ogDecalPane(GB.room + '|' + key);   // NOT THE GAME: blood painted on this pane goes with the glass
      return;
    }
    if (!m.material.transparent) return;   // a wall, a prop: the round stops there
  }
}
// ---- Flying shards + sound on a pane breaking (NOT THE GAME's placement; user 2026-12-01 "don't forget flying glass
// shards effect upon shooting the glass", "sound effect too"). The game has these for its own shootable windows only
// (STG12 / 0/2 / 8/0 ...: controls.js STG_WIN): on a hit, effect 0xE (8009AAB4 -> 8009A65C, fxscr.js glassBurst) throws
// 12 spinning shard models (EFFECTX package 0: models FX_0000C / FX_006B8, additive) from the window's centre away from
// the player; each falls with gravity 0x16 per tick (STEP.shard) and on the floor (y > 0) turns into a 6-frame glint
// sprite ('glass' set, 3 ticks a frame, half blended), and the room bank plays sounds 2 + 3 together (12/2: tones 2 / 3
// of program 0 = one glass-crash sample, vol 120, panned hard left / hard right, centre notes 84 / 84 fine 15 = a slight
// detune). Here the same maths runs on the host at 30 ticks a second from the broken pane's centre (the pane rectangle
// mapped to the world through the hit face's uv), drawn with the same models / sprites, and the same sample (ripped from
// NOISE.BIN package 369, models/glass/glass_break.wav) plays the same two ways. The game's worker is not touched.
// window.GB_FX = false: no shards, no sound.
const GBF = {list: [], grp: null, last: 0, acc: 0, tex: null, buf: null, bufP: null, models: [],
  set: {seq: [[0, 3], [1, 3], [2, 3], [3, 3], [4, 3], [5, 3]], rects: [[0, 0, 0, 0, 32, 32], [32, 0, 0, 0, 32, 32], [64, 0, 0, 0, 32, 32],
        [96, 0, 0, 0, 32, 32], [128, 0, 0, 0, 32, 32], [160, 0, 0, 0, 32, 32]], wh: [192, 32],
        uv: [[0, 0, 32, 32], [32, 0, 32, 32], [64, 0, 32, 32], [96, 0, 32, 32], [128, 0, 32, 32], [160, 0, 32, 32]]}, stat: {bursts: 0, sounds: 0}};
const gbfOn = () => window.GB_FX !== false;
function gbfModels() {   // fx.js loads the two shard models at startup (rfxShardM); in the app they are ours to draw
  if (typeof rfxShardM !== 'undefined') for (let k = 0; k < 2; k++) if (rfxShardM[k]) GBF.models[k] = rfxShardM[k];
  if (!GBF.tex) { GBF.tex = new THREE.TextureLoader().load('models/glass/fx_glass.png'); GBF.tex.magFilter = GBF.tex.minFilter = THREE.NearestFilter; }
}
function gbfSound() {
  const A = typeof GVM !== 'undefined' && GVM.au, ctx = (A && A.ctx) || (typeof XA_CTX !== 'undefined' && XA_CTX);
  if (!ctx) return;
  const play = b => {
    const g0 = typeof gvmGainGet === 'function' ? gvmGainGet('gvmSfx') : 1; if (!g0) return;
    // tone 2: pan 0 (left only), note 60 on centre 84 fine 0; tone 3: pan 127 (right only), centre 84 fine 15
    for (const [pan, fine] of [[-1, 0], [1, 15]]) {
      const s = ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = Math.pow(2, -fine / (12 * 128));
      const g = ctx.createGain(); g.gain.value = g0 * 120 / 127;
      const p = ctx.createStereoPanner(); p.pan.value = pan;
      s.connect(g); g.connect(p); p.connect(ctx.destination); s.start();
    }
    GBF.stat.sounds++;
  };
  if (GBF.buf && GBF.buf.ctx === ctx) { play(GBF.buf.b); return; }
  if (!GBF.bufP) GBF.bufP = fetch('models/glass/glass_break.wav').then(r => r.arrayBuffer()).then(a => ctx.decodeAudioData(a))
    .then(b => { GBF.buf = {ctx, b}; GBF.bufP = null; return b; }).catch(e => { GBF.bufP = null; GBF.stat.err = String(e); });
  GBF.bufP && GBF.bufP.then(b => b && play(b));
}
// C = the hit face's three corners (game x, y, z ... u +9, v +10), f its entry, key the pane
function gbBurst(C, f, key, cam) {
  if (!gbfOn() || typeof FXS === 'undefined') return;
  gbfSound();
  const e = GB_ROOMS[GB.room][+f.key.split(':')[0]], q = (f.keys || [{key: f.key, r: +f.key.split(':')[1]}]).find(o => o.key === key);
  const p = e && q && e.panes[q.r]; if (!p) return;
  // uv -> game world, affine on the hit triangle
  const d1 = [C[1][9] - C[0][9], C[1][10] - C[0][10]], d2 = [C[2][9] - C[0][9], C[2][10] - C[0][10]], det = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(det) < 1e-6) return;
  const at = (u, v) => { const du = u - C[0][9], dv = v - C[0][10], a = (du * d2[1] - dv * d2[0]) / det, b = (d1[0] * dv - d1[1] * du) / det;
    return [0, 1, 2].map(k => C[0][k] + a * (C[1][k] - C[0][k]) + b * (C[2][k] - C[0][k])); };
  const A = at(p[0], p[1]), B = at(p[2] + 1, p[3] + 1), M = [0, 1, 2].map(k => Math.trunc((A[k] + B[k]) / 2));
  const c = cam || camera, P = [c.position.x, -c.position.z];   // three -> game: (x, -y, -z); the eye = the player's x, z
  gbfModels();
  // into the room, toward the shooter: the app's worker patches the game's own 8009AAB4 the same way (gvmworker.js
  // shardsIn, user request): yaw XOR 0x800
  const yaw = FXS.glassYaw(A, B, M, P[0], P[1]) ^ 0x800;
  const list = FXS.glassBurst(M, yaw,typeof rfxRand === 'function' ? rfxRand : () => Math.floor(Math.random() * 0x8000), GBF.set);
  for (const s of list) { s.room = GB.room; GBF.list.push(s); gbfPlace(s); }
  GBF.stat.bursts++; GBF.stat.M = M; GBF.stat.yaw = yaw;
}
function gbfGroup() {
  if (!GBF.grp) { GBF.grp = new THREE.Group(); GBF.grp.name = 'gbShards (NOT THE GAME)'; }
  const parent = typeof root !== 'undefined' && root ? root : scene;
  if (GBF.grp.parent !== parent) parent.add(GBF.grp);
  return GBF.grp;
}
function gbfPlace(s) {
  if (s.fl & 0x20) {                                         // a flying shard: the model (fx.js rfxShardPlace's pose)
    if (!s.o) { const M = GBF.models[s.model]; if (!M) return;
      s.o = new THREE.Mesh(M.g, M.m); s.o.renderOrder = 10; s.o.frustumCulled = false; gbfGroup().add(s.o); }
    const K = Math.PI / 2048;
    s.o.position.set(s.x * 4, s.y, s.z * 16); s.o.rotation.set(s.rx * K, s.ry * K, s.rz * K, 'XYZ'); s.o.scale.setScalar(s.sc / 256);
    return;
  }
  if (!s.o) {                                                // landed: the glint sprite (fx.js rfxCAdd / rfxCPlace)
    const t = GBF.tex.clone(); t.needsUpdate = true;
    const m = new THREE.SpriteMaterial({map: t, transparent: true, depthWrite: false, depthTest: true, alphaTest: 0.01});
    s.o = new THREE.Sprite(m); s.o.renderOrder = 10; s.o.frustumCulled = false; s.shown = -1;
    scene.add(s.o);                                          // scene axes, as fx.js rfxCGroup
  }
  s.o.position.set(s.x * 4, -s.y, -s.z * 16); s.o.scale.set(20 * s.hw, 20 * s.hh, 1);
  if (s.shown !== s.ri && s.set.uv[s.ri]) { const uv = s.set.uv[s.ri], t = s.o.material.map;
    t.offset.set((uv[0] + uv[2]) / 192, 1 - (uv[1] + uv[3]) / 32); t.repeat.set(-uv[2] / 192, uv[3] / 32); s.shown = s.ri; }
}
function gbfDrop(s) { if (!s.o) return; if (s.o.parent) s.o.parent.remove(s.o); if (s.o.isSprite) { s.o.material.map.dispose(); s.o.material.dispose(); } s.o = null; }
function gbfClear() { for (const s of GBF.list) gbfDrop(s); GBF.list = []; }
function gbfTick(now) {
  if (!GBF.list.length) { GBF.last = now; GBF.acc = 0; return; }
  if (!gbfOn() || GBF.list[0].room !== GB.room) { gbfClear(); return; }
  GBF.acc = Math.min(GBF.acc + (now - GBF.last), 200); GBF.last = now;
  const yaw = typeof rfxCamYaw === 'function' ? rfxCamYaw() : 0;
  while (GBF.acc >= 1000 / 30) {
    GBF.acc -= 1000 / 30;
    for (let i = GBF.list.length - 1; i >= 0; i--) {
      const s = GBF.list[i];
      FXS.STEP[s.step](s, yaw);
      if (s.swap) { s.swap = false; gbfDrop(s); }
      if (s.dead) { gbfDrop(s); GBF.list.splice(i, 1); }
    }
  }
  for (const s of GBF.list) gbfPlace(s);
}
function gbTick() {
  requestAnimationFrame(gbTick);
  gbfTick(typeof fxNow === 'function' ? fxNow() : performance.now());
  GB.uT.value = (typeof fxNow === 'function' ? fxNow() : performance.now()) / 1000;
  if (typeof cur === 'undefined' || typeof meshes === 'undefined') return;
  const id = cur && cur.kind === 'cat' && cur.d ? cur.d.id : null, g0 = meshes[0] && meshes[0].geometry;
  if (!gbOn()) { if (GB.room) { gbClear(); GB.room = null; GB.key = null; } return; }
  if (GB.key !== id || GB.g0 !== g0 || GB.n !== meshes.length) { GB.key = id; GB.g0 = g0; GB.n = meshes.length; gbSetup(); }
  else if (GB.room) gbGlass();   // glassrefl.js may (re)build its glass attribute after us
  if (!GB.room || !(GB_ROOMS[GB.room] || []).length) return;
  const on = typeof GVM !== 'undefined' && GVM.on, S = on ? ((typeof gvmOwn === 'function' && gvmOwn()) || GVM) : null;
  const shotNow = on ? (S && S.B && S.B.shot != null ? S.B.shot : null) : (typeof fps !== 'undefined' ? fps.shots : null);
  const src = on ? GVM.worker : null;
  if (GB.shotSrc !== src || GB.shots == null) { GB.shotSrc = src; GB.shots = shotNow; }
  else if (shotNow !== null && shotNow !== GB.shots) { const more = shotNow > GB.shots; GB.shots = shotNow; if (more) gbShot(); }
}
requestAnimationFrame(gbTick);
