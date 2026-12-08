// NOT THE GAME (option projBeam "projector beam in the cinema", F10 Lighting and effects, default on; user 2026-11-15 on
// 9/1 = ROOM_9_040: "add the projector beam through the port after projector cutscene is activated so when I come back
// I see the bacteria and other films projected and beam going").
// What the game does (measured): the film in 9/1 (section STG9_040_3) runs once story flag 6 is set (the projector
// started in 9/3, controls.js navStage9Load). 9/1 draws no beam; only 9/3 (ROOM_9_0C8, the booth) has one: tile 42
// (page 12, CLUT 768,252), 16 faces flags 22 (abr 1 additive), a rectangular frustum from the lens (x -524..-375,
// y -1401..-1198, z -2945, vertex colour 159 + 212 in two layers) to the booth window (x -773..-124, y -1599..-1000,
// z -3941, colour 31). Its texels run index 14 at the lens to 0 at the far end; the stored CLUT row 252 is all black:
// the beam is lit only by STG9's per-frame palette flip (800F0A84, controls.js navStage9Frame) copying row 254 / 255
// to it, every frame while flag 6 is set: index 14 = 224 grey (254) and 152 grey (255); mid indices bluish
// (254: index 10 = 176,184,192).
// Placement: 9/3 -> 9/1 by tools/cinema9040.py (x' = -450 - x, y' = y - 3000, z' = -9999 - z): the lens rectangle
// lands at x -75..74, y -4401..-4198, z -7054, behind the booth port (cinema9040.py: x -666..766, y -5050..-3750,
// z -6999). The screen (9/1 file coords): z 9800, x -1999..1999, y -3999..-1300.
// What this does: a frustum from that lens rectangle to the screen rectangle, ray-marched as a soft volume (edges fade,
// faint drifting dust), additive like the game's beam, in the game's colours (row 254 index 14 at the lens towards the
// bluish index 10 at the screen) and with the game's flip between rows 254 and 255 every 1/30 s. Shown while flag 6 is
// set (game mode: the game's story flags; viewer: the flag box), fading in over a second. Along the beam it fades out
// from 15% to 50% of the way (user 2026-11-15: "the beam should fade out halfway because it overpowers the screen").
// Off: nothing is drawn (exactly the game).
// The booth behind the port (user 2026-11-15: "make the central window show a part of projector and the room behind
// it, might be not whole room"): 9/0C8's faces wholly in its front part (z -2999..2200, the projector, its stand,
// walls, floor and ceiling there; 0C8's window wall at z -3000, its window frames tile 18 and its beam tile 42 left out; the projector's lens end is at z -2946) drawn with 0C8's own atlas
// and colours, placed as above, plus mods/projbooth.json (tools/booth9040.py, user 2026-11-15 "fill in missing
// polygons", "fill the control box and base too"): 82 triangles capping the projector's open sides (lamphouse front plate and lip, the two reel arms'
// rims, the box under the lower arm, the control box and the deck round it, the base's end, flat holes), each a flat patch of its neighbour face's texture and shade. It goes with the room fills (option roomFill): tools/cinema9040.py opens the port
// (no dark back) only there; the side windows keep their dark backs.
const PB = {room: 'ROOM_9_040', flag: 6,
  lens: {z: -7054, x: [-75, 74], y: [-4401, -4198]}, scr: {z: 9790, x: [-1999, 1999], y: [-3999, -1300]},
  near: [224, 224, 224], far: [176, 184, 192], dim: 152 / 224, k: 1.0};
const PBS = {mesh: null, amt: 0, t: 0};
function pbOn() { const e = typeof document !== 'undefined' && document.getElementById('projBeam'); return e ? e.checked : true; }
function pbFlag() {
  const n = PB.flag;
  if (typeof GVM !== 'undefined' && GVM.on) return !!(GVM.sfl && (GVM.sfl[n >> 5] & (0x80000000 >>> (n & 31))));
  return typeof evFlag === 'function' && evFlag(n);
}

function pbBuild() {
  const L = PB.lens, S = PB.scr;
  // the frustum hull: 8 corners; the index winding puts the faces' fronts inwards, so FrontSide draws the hull's far
  // side (the camera may stand in the beam) and the shader clips the whole eye ray against the 6 planes itself
  const c = [];
  for (const [z, R] of [[L.z, L], [S.z, S]]) for (const y of R.y) for (const x of R.x) c.push([x, y, z]);
  const P = new Float32Array(c.flat());
  const idx = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setIndex(idx);
  const v3 = a => new THREE.Vector3(a[0] / 255, a[1] / 255, a[2] / 255);
  const U = {camF: {value: new THREE.Vector3()}, amt: {value: 0}, flick: {value: 1}, time: {value: 0}, k: {value: PB.k},
    z0: {value: L.z}, z1: {value: S.z}, a0: {value: new THREE.Vector4(L.x[0], L.x[1], L.y[0], L.y[1])},
    a1: {value: new THREE.Vector4(S.x[0], S.x[1], S.y[0], S.y[1])}, cNear: {value: v3(PB.near)}, cFar: {value: v3(PB.far)}};
  const m = new THREE.ShaderMaterial({uniforms: U,
    // logarithmic depth buffer chunks: without them every fragment fails the depth test (tower3d.js, 2026-11-15)
    vertexShader: '#include <common>\n#include <logdepthbuf_pars_vertex>\nvarying vec3 vF;\n' +
      'void main() { vF = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n#include <logdepthbuf_vertex>\n}',
    fragmentShader: '#include <common>\n#include <logdepthbuf_pars_fragment>\n' +
      'uniform vec3 camF; uniform float amt, flick, time, k, z0, z1; uniform vec4 a0, a1; uniform vec3 cNear, cFar; varying vec3 vF;\n' +
      'float h3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }\n' +
      'float n3(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);\n' +
      '  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),\n' +
      '             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }\n' +
      // the 6 half-spaces as a.p <= b (w = (z - z0) / (z1 - z0); x >= lerp(a0.x, a1.x, w) etc.)
      'void clip(vec3 o, vec3 d, vec3 a, float b, inout float t0, inout float t1) { float ad = dot(a, d), ao = dot(a, o);\n' +
      '  if (abs(ad) < 1e-9) { if (ao > b) t1 = -1.0; return; } float t = (b - ao) / ad; if (ad > 0.0) t1 = min(t1, t); else t0 = max(t0, t); }\n' +
      'void main() {\n#include <logdepthbuf_fragment>\n' +
      '  if (amt <= 0.0) discard;\n' +
      '  vec3 o = camF, d = normalize(vF - camF); float t0 = 0.0, t1 = 1e7, dz = z1 - z0;\n' +
      '  clip(o, d, vec3(0, 0, -1), -z0, t0, t1); clip(o, d, vec3(0, 0, 1), z1, t0, t1);\n' +
      '  float sx0 = (a1.x - a0.x) / dz, sx1 = (a1.y - a0.y) / dz, sy0 = (a1.z - a0.z) / dz, sy1 = (a1.w - a0.w) / dz;\n' +
      '  clip(o, d, vec3(-1, 0, sx0), -a0.x + sx0 * z0, t0, t1); clip(o, d, vec3(1, 0, -sx1), a0.y - sx1 * z0, t0, t1);\n' +
      '  clip(o, d, vec3(0, -1, sy0), -a0.z + sy0 * z0, t0, t1); clip(o, d, vec3(0, 1, -sy1), a0.w - sy1 * z0, t0, t1);\n' +
      '  if (t1 <= t0) discard;\n' +
      '  float len = t1 - t0, A0 = (a0.y - a0.x) * (a0.w - a0.z); vec3 acc = vec3(0.0);\n' +
      '  for (int i = 0; i < 28; i++) { float t = t0 + (t1 - t0) * (float(i) + 0.5) / 28.0; vec3 p = o + d * t;\n' +
      '    float w = clamp((p.z - z0) / dz, 0.0, 1.0); vec4 r = mix(a0, a1, w);\n' +
      '    float u = (2.0 * p.x - r.x - r.y) / (r.y - r.x), v = (2.0 * p.y - r.z - r.w) / (r.w - r.z);\n' +
      '    float e = (1.0 - smoothstep(0.55, 1.0, abs(u))) * (1.0 - smoothstep(0.55, 1.0, abs(v)));\n' +
      '    float A = (r.y - r.x) * (r.w - r.z), dens = sqrt(A0 / A) * (1.0 + 2.0 * exp(-w * 14.0)) * (1.0 - smoothstep(0.15, 0.5, w));\n' +
      '    float dust = 0.55 + 0.9 * n3(p / 380.0 + vec3(0.0, time * 0.09, time * 0.04)) * n3(p / 1300.0 - vec3(time * 0.03, 0.0, 0.0));\n' +
      '    acc += mix(cNear, cFar, sqrt(w)) * e * dens * dust; }\n' +
      '  gl_FragColor = vec4(acc * (len / 28.0) * k * 0.0011 * amt * flick, 1.0); }',
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide});
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 2; mesh.name = 'projbeam';
  let last = 0;
  mesh.onBeforeRender = (r, sc, cam) => {
    const now = (typeof fxNow === 'function' ? fxNow() : performance.now()) / 1000, dt = Math.min(0.1, last ? now - last : 0); last = now;
    const want = pbOn() && pbFlag() ? 1 : 0;
    PBS.amt = want ? Math.min(1, PBS.amt + dt) : Math.max(0, PBS.amt - dt * 2);
    U.amt.value = PBS.amt; U.time.value = now % 1000;
    U.flick.value = PBS.flick = Math.floor(now * 30) % 2 ? PB.dim : 1;   // 800F0A84: CLUT row 254 / 255 on alternate frames
    U.camF.value.setFromMatrixPosition(cam.matrixWorld);   // not getWorldPosition: it recomposes a headset eye to the identity mesh.parent.worldToLocal(U.camF.value);
  };
  return mesh;
}

// 9/0C8's front part, placed in 9/1 (see the header); as sewer3d.js s3Build
const PBB = {src: 'ROOM_9_0C8', z: [-2999, 2200], skip: [42, 18]};   // 42 = its beam, 18 = its window frames (z -2920)
async function pbBoothBuild() {
  const [d, bin, capd] = await Promise.all([fetch(`models/${PBB.src}.json`).then(r => r.json()), fetch(`models/${PBB.src}.bin`).then(r => r.arrayBuffer()),
    fetch('mods/projbooth.json').then(r => r.ok ? r.json() : {caps: []}).catch(() => ({caps: []}))]);
  const A = d.atlas, cols = A.w / 256, I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  const tx = new THREE.DataTexture(new Uint8Array(bin, 0, A.w * A.h * 4), A.w, A.h, THREE.RGBAFormat);
  tx.magFilter = THREE.NearestFilter; tx.minFilter = THREE.NearestFilter; tx.flipY = false; tx.needsUpdate = true;
  const posed = c => { const m = d.rest[c[3]] || I;
    return [m[0] * c[0] + m[1] * c[1] + m[2] * c[2] + m[9], m[3] * c[0] + m[4] * c[1] + m[5] * c[2] + m[10], m[6] * c[0] + m[7] * c[1] + m[8] * c[2] + m[11]]; };
  const otOf = {}; (d.sections || []).forEach(s => { for (let c = s.base; c < s.base + s.n; c++) otOf[c] = s.ot; });
  const otMin = Math.min.apply(null, Object.values(otOf).concat([0]));
  const keep = [];
  for (let i = 0; i + 2 < d.corners.length; i += 3) {
    const cs = [0, 1, 2].map(k => d.corners[i + k]), ps = cs.map(posed);
    if (PBB.skip.includes(cs[0][8]) || !ps.every(p => p[2] > PBB.z[0] && p[2] < PBB.z[1])) continue;
    keep.push([cs, ps]);
  }
  // the projector's open sides capped (tools/booth9040.py: the window side 9/3's cameras never see)
  for (const t of capd.caps || []) keep.push([t, t.map(posed)]);
  const n = keep.length * 3, P = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3), otb = new Float32Array(n);
  keep.forEach(([cs, ps], f) => cs.forEach((c, j) => { const i = f * 3 + j, p = ps[j];
    P[i * 3] = -450 - p[0]; P[i * 3 + 1] = p[1] - 3000; P[i * 3 + 2] = -9999 - p[2];   // tools/cinema9040.py placement
    if (c[8] >= 0) { uv[i * 2] = ((c[8] % cols) * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(c[8] / cols) * 256 + c[10] + 0.5) / A.h; }
    col[i * 3] = c[11] / 128; col[i * 3 + 1] = c[12] / 128; col[i * 3 + 2] = c[13] / 128;
    const ot = otOf[c[3]]; otb[i] = ot === undefined ? 0 : ot - otMin; }));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('otb', new THREE.BufferAttribute(otb, 1));
  g.computeVertexNormals();
  const mat = new THREE.MeshBasicMaterial({map: tx, vertexColors: true, alphaTest: 0.01, side: THREE.FrontSide,
    onBeforeCompile: typeof otShader === 'function' ? otShader(true) : undefined, customProgramCacheKey: () => 'otbc1'});
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.name = 'projbooth'; mesh.userData.faces = keep.length;
  // the lens front (projbooth.json lens; user 2026-11-15 "black polygon where the light should shine, replace with
  // white"): unlit, the beam's lens colour (row 254 index 14) x its fade-in and flicker; near black while the beam is off
  const LT = capd.lens || [];
  if (LT.length) {
    const Q = new Float32Array(LT.length * 9);
    LT.forEach((t, f) => t.forEach((c, j) => { const p = posed(c), i = (f * 3 + j) * 3; Q[i] = -450 - p[0]; Q[i + 1] = p[1] - 3000; Q[i + 2] = -9999 - p[2]; }));
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(Q, 3));
    // round lens (user 2026-11-15 "the lens can't be square"): the same 2 triangles, a texture of a white disc on
    // black, uv from x/y on one scale so the disc stays round; the disc is 84% of the plate's short side
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let i = 0; i < Q.length; i += 3) { x0 = Math.min(x0, Q[i]); x1 = Math.max(x1, Q[i]); y0 = Math.min(y0, Q[i + 1]); y1 = Math.max(y1, Q[i + 1]); }
    const lcx = (x0 + x1) / 2, lcy = (y0 + y1) / 2, lsz = Math.min(x1 - x0, y1 - y0), UV = new Float32Array(Q.length / 3 * 2);
    for (let i = 0, j = 0; i < Q.length; i += 3, j += 2) { UV[j] = 0.5 + (Q[i] - lcx) / lsz; UV[j + 1] = 0.5 + (Q[i + 1] - lcy) / lsz; }
    lg.setAttribute('uv', new THREE.BufferAttribute(UV, 2));
    const lc = document.createElement('canvas'); lc.width = lc.height = 128; const l2 = lc.getContext('2d');
    l2.fillStyle = '#000'; l2.fillRect(0, 0, 128, 128);
    const lgr = l2.createRadialGradient(64, 64, 0, 64, 64, 54);
    lgr.addColorStop(0, '#fff'); lgr.addColorStop(0.85, '#fff'); lgr.addColorStop(1, '#000');
    l2.fillStyle = lgr; l2.beginPath(); l2.arc(64, 64, 54, 0, Math.PI * 2); l2.fill();
    const ltx = new THREE.CanvasTexture(lc); ltx.wrapS = ltx.wrapT = THREE.ClampToEdgeWrapping;
    const lm = new THREE.MeshBasicMaterial({color: 0x000000, map: ltx, side: THREE.DoubleSide});
    const lens = new THREE.Mesh(lg, lm); lens.frustumCulled = false; lens.name = 'projlens';
    lens.onBeforeRender = () => { const k = (pbOn() && PBS.mesh && PBS.mesh.parent ? PBS.amt * (PBS.flick || 1) : 0);
      lm.color.setRGB(0.03 + k * PB.near[0] / 255, 0.03 + k * PB.near[1] / 255, 0.03 + k * PB.near[2] / 255); };
    mesh.add(lens);
    // a soft halo round the lens (user 2026-11-15 "make the lens glow a bit with soft halo"): an additive camera-facing
    // sprite, a radial falloff texture, 900 units across, in front of the lens; strongest looking into the beam
    // (towards the screen axis), a third of that from the side; follows the lens brightness
    const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g2 = cv.getContext('2d');
    const gr = g2.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.15, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.12)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g2.fillStyle = gr; g2.fillRect(0, 0, 64, 64);
    const ht = new THREE.CanvasTexture(cv);
    const hm = new THREE.SpriteMaterial({map: ht, color: 0x000000, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false});
    const halo = new THREE.Sprite(hm); halo.name = 'projhalo'; halo.scale.set(900, 900, 1); halo.frustumCulled = false; halo.renderOrder = 3;
    const ctr = [0, 1, 2].map(k => Q.reduce((s, v, i) => i % 3 === k ? s + v : s, 0) / (Q.length / 3));
    halo.position.set(ctr[0], ctr[1], ctr[2] + 30);
    const ax = new THREE.Vector3(0, 1650, 16854).normalize(), cp = new THREE.Vector3();
    halo.onBeforeRender = (r, sc, cam) => {
      const k = (pbOn() && PBS.mesh && PBS.mesh.parent ? PBS.amt * (PBS.flick || 1) : 0);
      cp.setFromMatrixPosition(cam.matrixWorld); mesh.worldToLocal(cp); cp.sub(halo.position).normalize();
      const v = 0.33 + 0.67 * Math.pow(Math.max(0, cp.dot(ax)), 2), b = 0.6 * k * v;
      hm.color.setRGB(b * PB.near[0] / 255, b * PB.near[1] / 255, b * PB.near[2] / 255);
    };
    mesh.add(halo);
  }
  return mesh;
}

function pbDrop() { if (PBS.mesh && PBS.mesh.parent) PBS.mesh.parent.remove(PBS.mesh); if (PBS.booth && PBS.booth.parent) PBS.booth.parent.remove(PBS.booth); PBS.amt = 0; }
function pbApply() {
  if (typeof cur === 'undefined' || typeof root === 'undefined') return;
  const here = cur && cur.kind === 'cat' && cur.d && cur.d.id === PB.room;
  const booth = here && (typeof rfOn !== 'function' || rfOn());
  if (!booth) { if (PBS.booth && PBS.booth.parent) PBS.booth.parent.remove(PBS.booth); }
  else if (PBS.booth) { if (PBS.booth.parent !== root) root.add(PBS.booth); }
  else if (!PBS.bload) PBS.bload = pbBoothBuild().then(m => { PBS.booth = m; pbApply(); }).catch(e => { console.warn('projbooth', e); PBS.bload = null; });
  if (!here || !pbOn()) { if (PBS.mesh && PBS.mesh.parent) PBS.mesh.parent.remove(PBS.mesh); PBS.amt = 0; return; }
  if (!PBS.mesh) PBS.mesh = pbBuild();
  if (PBS.mesh.parent !== root) { root.add(PBS.mesh); PBS.amt = pbFlag() ? 1 : 0; }   // back in a running cinema: lit at once
}
if (typeof modelLeaveRoom !== 'undefined') modelLeaveRoom.push(pbDrop);
if (typeof document !== 'undefined') {
  const e = document.getElementById('projBeam');
  if (e) { try { const v = localStorage.getItem('projBeam'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('projBeam', e.checked ? '1' : '0'); } catch (x) {} pbApply(); }); }
}
