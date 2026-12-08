// NOT THE GAME (option lampShafts "dusty light cones under hanging lamps", F10 Lighting and effects, default on; user
// 2026-12-01 on F/000 with a screenshot of the bar's three pendant lamps and six strokes from each shade's rim down to
// the counter: "add some dusty cone light shafts here").
// The game draws no beam: under each shade only its glass (tile 30, colour 250/210/130) and, with enhanced lighting,
// the light pools on the counter. What this adds: per lamp a soft cone of light from the shade's rim (lamp000.py: rim
// y -2350, r 160, centres x -770 / 1650 / 3779, z -6230) widening down to the floor (y 0), ray-marched as a volume like
// projbeam.js: bright under the glass, fading downwards, soft at its edge, with slowly drifting dust in it (a 3D
// noise in the density plus a few small motes that drift and twinkle). Solids inside a cone are carved out exactly
// (the counter: top y -999, x -1500..5500, z -7499..-6000), so the light stops on the counter top and only the part
// past its front edge reaches the floor. Each cone's hull (16 sides, outward) is depth-tested, so what stands in front
// of a cone (stools, actors) hides it; with the camera inside a cone its far side is drawn instead.
// Off: nothing is drawn (exactly the game). Adding a room: one LSH entry (lamps, rim, spread, solids to carve out).
const LSH = {
  ROOM_F_000: {lamps: [[-770, -6230], [1650, -6230], [3779, -6230]], y0: -2350, r0: 160, yF: 0, s: 0.34,
    col: [1.0, 0.84, 0.58], k: 1.1, solid: [[-1500, 5500, -999, 1, -7499, -6000]], motes: 36},
};
// s 0.34 (about 19 deg, the user's strokes); k 1.1 = user 2026-12-01 "this intensity +10%" on the k 1 screenshot (k 5 was the first tuned value)
const LSS = {grp: null, room: null};
function lsOn() { const e = typeof document !== 'undefined' && document.getElementById('lampShafts'); return e ? e.checked : true; }

const LS_VS = '#include <common>\n#include <logdepthbuf_pars_vertex>\nvarying vec3 vF;\n' +
  'void main() { vF = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n#include <logdepthbuf_vertex>\n}';
const LS_NOISE =
  'float h3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }\n' +
  'float n3(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);\n' +
  '  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),\n' +
  '             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }\n';
// cone in file coords (y down = +): axis (cx, cz), radius R(y) = r0 + s (y - y0), y0..yF; solids = up to 2 boxes
const LS_CONE = 'uniform vec2 ctr; uniform float y0, yF, r0, sp; uniform vec3 b0a, b0b, b1a, b1b;\n' +
  'float coneIn(vec3 p) { float R = r0 + sp * (p.y - y0), q = length(p.xz - ctr) / R;\n' +
  '  float e = 1.0 - smoothstep(0.35, 1.0, q);\n' +
  '  if (all(greaterThan(p, b0a)) && all(lessThan(p, b0b))) e = 0.0;\n' +
  '  if (all(greaterThan(p, b1a)) && all(lessThan(p, b1b))) e = 0.0;\n' +
  '  return e * step(y0, p.y) * step(p.y, yF); }\n' +
  // brightness along the cone: full under the glass, a third at the counter, a sixth at the floor
  'float coneFade(float y) { float h = clamp((y - y0) / (yF - y0), 0.0, 1.0); return exp(-2.2 * h); }\n';

function lsMat(c, L) {
  const R = c.r0 + c.s * (c.yF - c.y0), B = (c.solid || []).concat([[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]]).slice(0, 2);
  const U = {camF: {value: new THREE.Vector3()}, time: {value: 0}, k: {value: c.k}, col: {value: new THREE.Vector3(...c.col)},
    ctr: {value: new THREE.Vector2(L[0], L[1])}, y0: {value: c.y0}, yF: {value: c.yF}, r0: {value: c.r0}, sp: {value: c.s},
    rMax: {value: R}, camIn: {value: 0},
    b0a: {value: new THREE.Vector3(B[0][0], B[0][2], B[0][4])}, b0b: {value: new THREE.Vector3(B[0][1], B[0][3], B[0][5])},
    b1a: {value: new THREE.Vector3(B[1][0], B[1][2], B[1][4])}, b1b: {value: new THREE.Vector3(B[1][1], B[1][3], B[1][5])}};
  const m = new THREE.ShaderMaterial({uniforms: U, vertexShader: LS_VS,
    fragmentShader: '#include <common>\n#include <logdepthbuf_pars_fragment>\n' + LS_NOISE + LS_CONE +
      'uniform vec3 camF, col; uniform float time, k, rMax, camIn; varying vec3 vF;\n' +
      'void main() {\n#include <logdepthbuf_fragment>\n' +
      '  vec3 o = camF, d = normalize(vF - camF);\n' +
      // from the hull point we see (or the eye, inside the cone) to where the ray leaves the bounding cylinder / slab
      '  float t0 = camIn > 0.5 ? 0.0 : length(vF - camF), t1 = 1e7;\n' +
      '  vec2 oc = o.xz - ctr; float a = dot(d.xz, d.xz), b = dot(oc, d.xz), cc = dot(oc, oc) - rMax * rMax, D = b * b - a * cc;\n' +
      '  if (D <= 0.0 || a < 1e-9) discard; t1 = (-b + sqrt(D)) / a;\n' +
      '  if (abs(d.y) > 1e-6) { float ta = (y0 - o.y) / d.y, tb = (yF - o.y) / d.y; t1 = min(t1, max(ta, tb)); }\n' +
      '  if (t1 <= t0) discard;\n' +
      '  float dt = (t1 - t0) / 20.0, j = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453); vec3 acc = vec3(0.0);\n' +
      '  for (int i = 0; i < 20; i++) { vec3 p = o + d * (t0 + dt * (float(i) + j));\n' +
      '    float e = coneIn(p); if (e <= 0.0) continue;\n' +
      '    float dust = 0.6 + 0.8 * n3(p / 260.0 + vec3(time * 0.05, time * 0.11, 0.0)) * n3(p / 900.0 - vec3(0.0, time * 0.04, time * 0.02));\n' +
      '    acc += col * e * coneFade(p.y) * dust; }\n' +
      '  gl_FragColor = vec4(acc * dt * k * 0.00042, 1.0); }',
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide});
  return {m, U};
}

// the hull: a 16-sided frustum round the cone, a little outside it (circumscribed), faces outward
function lsHull(c, L) {
  const N = 16, k = 1 / Math.cos(Math.PI / N), R = c.r0 + c.s * (c.yF - c.y0), P = [];
  const at = (a, y, r) => [L[0] + Math.cos(a) * r * k, y, L[1] + Math.sin(a) * r * k];
  for (let i = 0; i < N; i++) {
    const a0 = i / N * 2 * Math.PI, a1 = (i + 1) / N * 2 * Math.PI;
    const A = at(a0, c.y0, c.r0), B = at(a1, c.y0, c.r0), C = at(a1, c.yF, R), D = at(a0, c.yF, R);
    for (const t of [[A, B, C], [A, C, D]]) {
      const u = t[1].map((v, j) => v - t[0][j]), w = t[2].map((v, j) => v - t[0][j]);
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const m = [(t[0][0] + t[1][0] + t[2][0]) / 3 - L[0], 0, (t[0][2] + t[1][2] + t[2][2]) / 3 - L[1]];
      P.push(...(n[0] * m[0] + n[2] * m[2] >= 0 ? t : [t[0], t[2], t[1]]).flat());   // (b - a) x (c - a) outward
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  return g;
}

// dust motes: small points spread through the cone, drifting down and round slowly, twinkling, lit by the cone
function lsMotes(c, L, n) {
  const seed = new Float32Array(n * 4), pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const r = k => { const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
    seed.set([r(1), r(2), r(3), r(4)], i * 4); pos.set([L[0], c.y0, L[1]], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  const B = (c.solid || []).concat([[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]]).slice(0, 2);
  const U = {time: {value: 0}, k: {value: c.k}, col: {value: new THREE.Vector3(...c.col)}, ctr: {value: new THREE.Vector2(L[0], L[1])},
    y0: {value: c.y0}, yF: {value: c.yF}, r0: {value: c.r0}, sp: {value: c.s}, px: {value: 1},
    b0a: {value: new THREE.Vector3(B[0][0], B[0][2], B[0][4])}, b0b: {value: new THREE.Vector3(B[0][1], B[0][3], B[0][5])},
    b1a: {value: new THREE.Vector3(B[1][0], B[1][2], B[1][4])}, b1b: {value: new THREE.Vector3(B[1][1], B[1][3], B[1][5])}};
  const m = new THREE.ShaderMaterial({uniforms: U,
    vertexShader: '#include <common>\n#include <logdepthbuf_pars_vertex>\n' + LS_CONE +
      'uniform float time, px; attribute vec4 seed; varying float vB;\n' +
      'void main() { float h = fract(seed.x + time * (0.004 + 0.006 * seed.w));\n' +   // falls the cone's height in ~2-4 min, wraps
      '  float y = y0 + 60.0 + h * (yF - y0 - 60.0), R = r0 + sp * (y - y0), a = seed.y * 6.2832 + time * 0.05 * (seed.w - 0.5);\n' +
      '  vec3 p = vec3(ctr.x + cos(a) * R * sqrt(seed.z) * 0.85, y, ctr.y + sin(a) * R * sqrt(seed.z) * 0.85);\n' +
      '  p.x += sin(time * 0.3 + seed.w * 20.0) * 25.0; p.z += cos(time * 0.23 + seed.x * 20.0) * 25.0;\n' +
      '  vB = coneIn(p) * coneFade(y) * smoothstep(0.0, 0.08, h) * smoothstep(1.0, 0.9, h) * (0.5 + 0.5 * sin(time * (1.3 + 2.0 * seed.w) + seed.z * 30.0));\n' +
      '  vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;\n' +
      '  gl_PointSize = clamp(px * 9.0 / max(1.0, -mv.z), 1.0, 4.0);\n#include <logdepthbuf_vertex>\n}',
    fragmentShader: '#include <common>\n#include <logdepthbuf_pars_fragment>\nuniform vec3 col; uniform float k; varying float vB;\n' +
      'void main() {\n#include <logdepthbuf_fragment>\n vec2 q = gl_PointCoord * 2.0 - 1.0; float r = dot(q, q); if (r > 1.0 || vB <= 0.0) discard;\n' +
      ' gl_FragColor = vec4(col * vB * k * 0.5 * (1.0 - r), 1.0); }',
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false});
  const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.renderOrder = 5; pts.name = 'lampshaft-dust';
  return {pts, U};
}

function lsBuild(id) {
  const c = LSH[id], grp = new THREE.Group(); grp.name = 'lampshafts'; grp.userData.lamps = c.lamps.length;
  const ups = [], cam = new THREE.Vector3();
  for (const L of c.lamps) {
    const {m, U} = lsMat(c, L), mesh = new THREE.Mesh(lsHull(c, L), m); mesh.frustumCulled = false; mesh.renderOrder = 4; mesh.name = 'lampshaft';
    const D = lsMotes(c, L, c.motes || 0);
    mesh.onBeforeRender = (r, sc, camera) => {
      const now = (typeof fxNow === 'function' ? fxNow() : performance.now()) / 1000 % 1000;
      cam.setFromMatrixPosition(camera.matrixWorld); grp.worldToLocal(cam);   // not getWorldPosition (projbeam.js: headset eye)
      U.camF.value.copy(cam); U.time.value = D.U.time.value = now;
      const R = c.r0 + c.s * (cam.y - c.y0), inside = cam.y > c.y0 && cam.y < c.yF && Math.hypot(cam.x - L[0], cam.z - L[1]) < R * 1.03;
      U.camIn.value = inside ? 1 : 0;
      const side = inside ? THREE.BackSide : THREE.FrontSide; if (m.side !== side) { m.side = side; m.needsUpdate = true; }
      D.U.px.value = r.getSize(new THREE.Vector2()).y * camera.projectionMatrix.elements[5] * 0.5 / 60;
    };
    grp.add(mesh); if (c.motes) grp.add(D.pts); ups.push(U);
  }
  return grp;
}

function lsDrop() { if (LSS.grp && LSS.grp.parent) LSS.grp.parent.remove(LSS.grp); }
function lsApply() {
  if (typeof cur === 'undefined' || typeof root === 'undefined') return;
  const id = cur && cur.kind === 'cat' && cur.d && cur.d.id;
  if (!id || !LSH[id] || !lsOn()) { lsDrop(); return; }
  if (!LSS.grp || LSS.room !== id) { lsDrop(); LSS.grp = lsBuild(id); LSS.room = id; }
  if (LSS.grp.parent !== root) root.add(LSS.grp);
}
if (typeof modelLeaveRoom !== 'undefined') modelLeaveRoom.push(lsDrop);
if (typeof document !== 'undefined') {
  const e = document.getElementById('lampShafts');
  if (e) { try { const v = localStorage.getItem('lampShafts'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('lampShafts', e.checked ? '1' : '0'); } catch (x) {} lsApply(); }); }
}
