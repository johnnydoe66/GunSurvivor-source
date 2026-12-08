// aoroom.js - ambient occlusion on the rooms (NOT THE GAME; user 2026-11-02: "create customizable AO shader for rooms").
// F10 > Picture: "room AO" on/off, strength, radius, contrast, quality, resolution, view (picture / AO only); saved per
// browser (localStorage aoOn / aoStr / aoRad / aoPow / aoSamp / aoRes / aoDbg), live. Off (the default) = no pass at all.
//
// Screen-space, from the room alone. Once a render frame, after the main draw (viewer.js, before the motion blur and
// the game's fills, so a fade covers it as it covers the room):
//   1 gbuffer  the room copy the lamp shadows use (fps.js envShadowRoom: every room triangle in game space, kept in step
//              with moving room objects) drawn at aoRes of the window: view-space normal (flat, from the triangle, toward
//              the camera) and depth along the view axis. Cut-out texels are left out, as the room draws them.
//   2 ao       per pixel, aoSamp points in the normal's hemisphere, up to aoRad game units away (more of them close by);
//              a point is occluded when the room's surface in front of it is nearer the camera. Points whose occluder lies
//              much farther than the radius from the pixel count less (no dark halo round a pillar against a far wall).
//              The kernel is turned per pixel by a 4x4 pattern; ao = (1 - occluded share) ^ aoPow.
//   3 blur     4x4 box (the pattern's own period) weighted by depth, so edges stay sharp.
//   4 apply    the room copy drawn again over the frame as a multiply overlay at exactly the room's depth (log depth,
//              OT pull, polygon offset: the lamp-shadow overlay's recipe), so an actor in front of a wall is not
//              darkened, and cut-out texels are skipped. colour *= mix(1, ao, aoStr).
// The room colours are the game's own baked vertex light, so the occlusion darkens the lit colour (one multiply).
// Effects stay out (user 2026-11-12, 3/207: "fix AO not to touch effects"): the room's blended faces (envShadowRoom's
// tr = 1: additive lamp glows, semi-transparent beams) are neither darkened by the AO nor drawn into its gbuffer as
// occluders; 3/207's hexagonal lamp glow (blend 1, 28 triangles) was dimmed like the wall behind it.
const AOR = {ms: 0, w: 0, h: 0, stats: null};
(function () {
  const $ = id => document.getElementById(id);
  const IDS = {aoOn: false, aoStr: 100, aoRad: 400, aoPow: 100, aoSamp: '16', aoRes: '0.5', aoDbg: '0'};
  try {
    for (const id of Object.keys(IDS)) {
      const el = $(id); if (!el) continue;
      const v = localStorage.getItem(id);
      if (v !== null) { if (el.type === 'checkbox') el.checked = v === '1'; else el.value = v; }
      el.addEventListener(el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input', () => {
        try { localStorage.setItem(id, el.type === 'checkbox' ? (el.checked ? '1' : '0') : el.value); } catch (e) {} });
    }
  } catch (e) {}
  AOR.val = id => { const el = $(id); if (!el) return IDS[id]; return el.type === 'checkbox' ? el.checked : el.value; };
})();

function aoMats() {
  if (aoMats.m) return aoMats.m;
  const LOGV = '#include <common>\n#include <logdepthbuf_pars_vertex>\n', LOGF = '#include <logdepthbuf_pars_fragment>\n';
  // 1 gbuffer: rgb = view normal toward the camera, a = depth along the view axis (game units)
  const gbuf = new THREE.ShaderMaterial({side: THREE.DoubleSide, uniforms: {map: {value: null}},
    vertexShader: LOGV + 'attribute float tex; attribute float tr; varying vec3 vV; varying vec3 vN; centroid varying vec2 vUv; varying float vT; varying float vR;\n' +
      'void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = mv.xyz; vN = normalMatrix * normal; vUv = uv; vT = tex; vR = tr;\n' +
      '  gl_Position = projectionMatrix * mv;\n#include <logdepthbuf_vertex>\n}',
    fragmentShader: LOGF + 'uniform sampler2D map; varying vec3 vV; varying vec3 vN; centroid varying vec2 vUv; varying float vT; varying float vR;\n' +
      'void main() {\n#include <logdepthbuf_fragment>\n  if (vR > 0.5) discard;\n  if (vT > 0.5 && texture2D(map, vUv).a < 0.5) discard;\n' +
      '  vec3 n = normalize(vN); if (dot(n, vV) > 0.0) n = -n;\n  gl_FragColor = vec4(n, -vV.z); }'});
  const vsq = 'varying vec2 u; void main() { u = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const MAXS = 32;
  // 2 ao: view position from depth, P the camera projection (the general perspective form: an off-centre view too)
  const ao = new THREE.ShaderMaterial({depthTest: false, depthWrite: false,
    uniforms: {g: {value: null}, P: {value: new THREE.Matrix4()}, res: {value: new THREE.Vector2(1, 1)}, rad: {value: 400}, pw: {value: 1},
      n: {value: 16}, K: {value: Array.from({length: MAXS}, () => new THREE.Vector3())}},
    vertexShader: vsq,
    fragmentShader: `uniform sampler2D g; uniform mat4 P; uniform vec2 res; uniform float rad, pw; uniform int n; uniform vec3 K[${MAXS}]; varying vec2 u;
vec3 vpos(vec2 t, float d) { vec2 c = t * 2.0 - 1.0; return vec3(d * (c.x + P[2][0]) / P[0][0], d * (c.y + P[2][1]) / P[1][1], -d); }
void main() {
  vec4 G = texture2D(g, u); if (G.a <= 0.0) { gl_FragColor = vec4(1.0); return; }
  vec3 p = vpos(u, G.a), N = normalize(G.xyz);
  // the 4x4 turn of the kernel about the normal
  vec2 q = mod(floor(u * res), 4.0); float a = (q.x * 4.0 + q.y) * 0.3926991 + 0.37;
  vec3 r = vec3(cos(a), sin(a), 0.0), T = normalize(r - N * dot(r, N)), B = cross(N, T);
  float occ = 0.0, tot = 0.0, bias = 0.015 * rad + 0.002 * G.a;
  for (int i = 0; i < ${MAXS}; i++) {
    if (i >= n) break;
    vec3 s = p + (T * K[i].x + B * K[i].y + N * K[i].z) * rad;
    vec4 c = P * vec4(s, 1.0); if (c.w <= 0.0) continue;
    vec2 t = c.xy / c.w * 0.5 + 0.5; if (t.x < 0.0 || t.y < 0.0 || t.x > 1.0 || t.y > 1.0) continue;
    float d = texture2D(g, t).a; tot += 1.0; if (d <= 0.0) continue;
    float range = smoothstep(0.0, 1.0, rad / max(1.0, abs(G.a - d)));
    occ += (d < -s.z - bias ? 1.0 : 0.0) * range;
  }
  float v = tot > 0.0 ? pow(clamp(1.0 - occ / tot, 0.0, 1.0), pw) : 1.0;
  gl_FragColor = vec4(v, G.a, 0.0, 1.0);
}`});
  // 3 blur: 4x4 box over the pattern, weighted by depth
  const blur = new THREE.ShaderMaterial({depthTest: false, depthWrite: false, uniforms: {a: {value: null}, res: {value: new THREE.Vector2(1, 1)}},
    vertexShader: vsq,
    fragmentShader: `uniform sampler2D a; uniform vec2 res; varying vec2 u;
void main() { vec2 c = texture2D(a, u).rg; if (c.g <= 0.0) { gl_FragColor = vec4(1.0); return; }
  float s = 0.0, w = 0.0;
  for (int j = -2; j < 2; j++) for (int i = -2; i < 2; i++) {
    vec2 o = texture2D(a, u + (vec2(float(i), float(j)) + 0.5) / res).rg;
    float k = o.g > 0.0 ? exp(-abs(o.g - c.g) / (0.01 * c.g + 1.0)) : 0.0; s += o.r * k; w += k; }
  gl_FragColor = vec4(w > 0.0 ? s / w : c.r, 0.0, 0.0, 1.0); }`});
  // 4 apply: over the room at its own depth (fps.js envShadowInit's recipe), multiply
  const apply = new THREE.ShaderMaterial({uniforms: {a: {value: null}, res: {value: new THREE.Vector2(1, 1)}, str: {value: 1}, otBias: {value: 0},
      cmap: {value: null}, dbg: {value: 0}},
    blending: THREE.MultiplyBlending, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    vertexShader: LOGV + `attribute float otb; uniform float otBias; attribute float tex; attribute float tr; centroid varying vec2 vUv; varying float vT; varying float vR;
void main() { vUv = uv; vT = tex; vR = tr; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  mvPosition.xyz -= normalize(mvPosition.xyz) * (otb * otBias); gl_Position = projectionMatrix * mvPosition;
#include <logdepthbuf_vertex>
}`,
    fragmentShader: LOGF + `uniform sampler2D a, cmap; uniform vec2 res; uniform float str, dbg; centroid varying vec2 vUv; varying float vT; varying float vR;
void main() {
#include <logdepthbuf_fragment>
  if (vR > 0.5) discard;
  if (vT > 0.5 && texture2D(cmap, vUv).a < 0.5) discard;
  float v = mix(1.0, texture2D(a, gl_FragCoord.xy / res).r, str);
  gl_FragColor = vec4(vec3(v), 1.0); }`});
  // AO only: the same draw, replacing the colour
  const show = apply.clone(); show.blending = THREE.NoBlending; show.transparent = false; show.uniforms = apply.uniforms;
  return aoMats.m = {gbuf, ao, blur, apply, show, MAXS};
}

// hemisphere kernel, n points: z up, more of them near the centre (scale 0.1 .. 1, squared), fixed (no flicker)
function aoKernel(n, out) {
  let s = 12345; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < out.length; i++) {
    let x, y, z, l; do { x = rnd() * 2 - 1; y = rnd() * 2 - 1; z = rnd(); l = Math.hypot(x, y, z); } while (l > 1 || l < 0.1 || z < 0.15);
    const k = i / Math.max(1, n), sc = 0.1 + 0.9 * k * k;
    out[i].set(x / l * sc, y / l * sc, z / l * sc);
  }
}

function aoPass() {
  const V = AOR.val;
  if (!V('aoOn') || typeof cur === 'undefined' || !cur || cur.kind !== 'cat' || typeof envShadowRoom !== 'function' || !meshes.length) return;
  if (window.aoBakedPass && aoBakedPass()) { AOR.ms = 0; return; }   // the room's bake, mods/roomao (aobake.js)
  const t0 = performance.now();
  const R = envShadowRoom(); if (!R || !R.geo.attributes.position.count) return;
  const M = aoMats(), size = renderer.getDrawingBufferSize(aoPass.v || (aoPass.v = new THREE.Vector2()));
  if (!(size.x > 0 && size.y > 0)) return;
  const sc = Math.min(1, Math.max(0.25, +V('aoRes') || 0.5)), w = Math.max(1, Math.round(size.x * sc)), h = Math.max(1, Math.round(size.y * sc));
  const S = aoPass.s || (aoPass.s = {});
  if (S.w !== w || S.h !== h) {
    if (S.g) { S.g.dispose(); S.a.dispose(); S.b.dispose(); }
    const o = {minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: THREE.FloatType, depthBuffer: true, stencilBuffer: false};
    S.g = new THREE.WebGLRenderTarget(w, h, o);
    S.a = new THREE.WebGLRenderTarget(w, h, Object.assign({}, o, {depthBuffer: false}));
    S.b = new THREE.WebGLRenderTarget(w, h, Object.assign({}, o, {depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter}));
    S.w = w; S.h = h;
    S.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); S.quad.frustumCulled = false;
    S.qs = new THREE.Scene(); S.qs.add(S.quad); S.qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }
  // the room copy in game space under the room's own parent transform
  const base = (meshes[0] && meshes[0].parent) || root; base.updateMatrixWorld();
  if (!S.room) {
    S.gm = new THREE.Mesh(R.geo, M.gbuf); S.om = new THREE.Mesh(R.geo, M.apply);
    for (const m of [S.gm, S.om]) { m.matrixAutoUpdate = false; m.frustumCulled = false; }
    S.room = new THREE.Scene(); S.room.add(S.gm); S.over = new THREE.Scene(); S.over.add(S.om);
  }
  S.gm.geometry = S.om.geometry = R.geo;
  S.gm.matrix.copy(base.matrixWorld); S.om.matrix.copy(base.matrixWorld); S.gm.matrixWorldNeedsUpdate = S.om.matrixWorldNeedsUpdate = true;
  const prevRT = renderer.getRenderTarget(), ac = renderer.autoClear, cc = renderer.getClearColor(aoPass.cc || (aoPass.cc = new THREE.Color())), ca = renderer.getClearAlpha();
  // 1 gbuffer
  M.gbuf.uniforms.map.value = cur.tex || null;
  renderer.setRenderTarget(S.g); renderer.setClearColor(0x000000, 0); renderer.autoClear = true; renderer.render(S.room, camera);
  renderer.autoClear = false;
  // 2 ao
  const n = Math.min(M.MAXS, Math.max(4, +V('aoSamp') || 16)), U = M.ao.uniforms;
  if (S.n !== n) { aoKernel(n, U.K.value); S.n = n; }
  U.g.value = S.g.texture; U.P.value.copy(camera.projectionMatrix); U.res.value.set(w, h); U.n.value = n;
  // strength over 100%: the darkening is full and deepens through the exponent
  const st = Math.max(0, Math.min(200, +V('aoStr') || 0)) / 100;
  U.rad.value = Math.max(10, +V('aoRad') || 400); U.pw.value = Math.max(0.1, (+V('aoPow') || 100) / 100) * Math.max(1, st);
  S.quad.material = M.ao; renderer.setRenderTarget(S.a); renderer.render(S.qs, S.qc);
  // 3 blur
  M.blur.uniforms.a.value = S.a.texture; M.blur.uniforms.res.value.set(w, h);
  S.quad.material = M.blur; renderer.setRenderTarget(S.b); renderer.render(S.qs, S.qc);
  // 4 apply over the frame
  const A = M.apply.uniforms, dbg = V('aoDbg') === '1';
  A.a.value = S.b.texture; A.res.value.set(size.x, size.y); A.str.value = dbg ? 1 : Math.min(1, st);
  A.otBias.value = (typeof OT_BIAS_UNITS !== 'undefined' && (!$('otbias') || $('otbias').checked)) ? OT_BIAS_UNITS : 0;
  A.cmap.value = cur.tex || null;
  S.om.material = dbg ? M.show : M.apply;
  renderer.setRenderTarget(prevRT); renderer.render(S.over, camera);
  renderer.setClearColor(cc, ca); renderer.autoClear = ac;
  AOR.w = w; AOR.h = h; AOR.ms = performance.now() - t0;
}
if (typeof module !== 'undefined') module.exports = {aoKernel};
