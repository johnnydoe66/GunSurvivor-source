// NOT THE GAME (option titlePar, user 2026-10-22: "split the title screen into layers and create a 3D parallax effect ...
// make sure we don't see any ghosting or double elements when moving the mouse"). The title's background is one baked
// picture (floor, pistol, nine pistol bullets; TITLE.BIN state 10, CLUT 0x7F54) and its logo another (CLUT 0x7F94). The
// worker leaves both out of the game's picture (gvmfx.js fx.tpBack) and sends their texels from VRAM (gvmworker.js
// tparTex); this page cuts them into layers with titlepar_data.js (tools/vm/title: segment.py + pack.py):
//   floor   - every pixel, the elements' pixels replaced by floor mirrored across their nearest edge, so a shift
//             reveals floor (with the pistol's shadow at its lower edge), never a second pistol or bullet;
//   pistol, three bullet heaps - their own pixels only (the pistol: the render left it exactly grey, the floor is
//             warm; the bullets: depth and darkness, with a soft coverage edge; all checked against the depth map);
//   logo    - BIOHAZARD and GUN SURVIVOR, split at row 70 of the logo image, in front and stationary.
// Each layer is a mesh displaced per vertex by its depth (Depth Anything V2 on the background: the floor a smooth fitted
// plane continuing under the elements, each element its own depth carried past its edge so it moves in one piece) times
// the mouse offset, about the pistol's depth (it stays put; the far floor moves against the mouse, the near floor and
// the logo with it). The game's own picture stays on top: PRESS START, the copyright, the menus, every fade and flash,
// and its brightness drives the layers (tpar.bg, tpar.logo). Off = the game's own flat picture.
const TP = {tex: null, data: null, dec: null, r: null, scene: null, cam: null, mats: [], built: false, mx: 0, my: 0, tx: 0, ty: 0, t: 0};
const TP_AMP = 10;          // game pixels of shift per 200 depth units at full mouse deflection
const TP_LOGO = [330, 300]; // the logo's depth (BIOHAZARD, GUN SURVIVOR): in front of the nearest floor (200)

function tparOn(B) { return !!(B && B.tpar && TP.tex && TP.tex.bg && gvmOpt('titlePar', true)); }

function tparTexIn(m) { TP.tex = {bg: m.bg, logo: m.logo}; TP.built = false; }

async function tparData() {
  if (TP.data || TP.dec) return TP.data;
  TP.dec = (async () => {
    const D = TITLEPAR_DATA, bin = Uint8Array.from(atob(D.z), ch => ch.charCodeAt(0));
    const s = new Blob([bin]).stream().pipeThrough(new DecompressionStream('deflate'));
    TP.data = new Uint8Array(await new Response(s).arrayBuffer());
  })();
  await TP.dec; return TP.data;
}

// mouse: the pointer's place in the window, or (pointer locked, as in game mode) its motion summed and held to the edge
addEventListener('mousemove', e => {
  if (document.pointerLockElement) { TP.tx = Math.max(-1, Math.min(1, TP.tx + e.movementX / 400)); TP.ty = Math.max(-1, Math.min(1, TP.ty + e.movementY / 400)); }
  else { TP.tx = e.clientX / innerWidth * 2 - 1; TP.ty = e.clientY / innerHeight * 2 - 1; }
});

function tparBuild() {
  const D = TITLEPAR_DATA, d = TP.data, W = D.w, H = D.h, CH = D.ch, T = TP.tex, bg = T.bg;
  if (!TP.r) {
    const cv = document.createElement('canvas'); cv.id = 'titleParCv';
    cv.style.cssText = 'position:absolute;pointer-events:none;image-rendering:pixelated';
    const hud = document.getElementById('fpsHud'); hud.insertBefore(cv, hud.firstChild);
    TP.r = new THREE.WebGLRenderer({canvas: cv, antialias: false, alpha: false});
    TP.r.setClearColor(0x000000, 1);
    TP.cam = new THREE.OrthographicCamera(0, 320, 0, 240, -10, 10);    // y down, game pixels
  }
  for (const m of TP.mats) { m.uniforms.map.value.dispose(); m.dispose(); }
  TP.mats = []; TP.scene = new THREE.Scene();
  const at = (x, y) => (y * W + x) * CH;
  // layer pictures from the player's texels
  const layer = (sel, srcOf) => {
    const px = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const s = srcOf(x, y, d[at(x, y)]); if (!s) continue;
      const i = (s[1] * bg.w + s[0]) * 4, o = (y * W + x) * 4;
      px[o] = bg.rgba[i]; px[o + 1] = bg.rgba[i + 1]; px[o + 2] = bg.rgba[i + 2]; px[o + 3] = 255;
    }
    return px;
  };
  // the floor without the pistol's soft shadow (texel / S, channel 5: shadow.py); the shadow is a layer of its own that
  // moves with the pistol, multiplied over the floor (at rest floor x S = the game's pixel exactly)
  const floor = layer(null, (x, y, l) => l === 0 ? [x, y] : [x + d[at(x, y) + 4] - 128, y + d[at(x, y) + 3] - 128]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const l = d[at(x, y)], sx = l === 0 ? x : x + d[at(x, y) + 4] - 128, sy = l === 0 ? y : y + d[at(x, y) + 3] - 128, s = l >= 2 ? 255 : d[at(sx, sy) + 5];   // (under a bullet: the fill as segment.py unmixed against)
    const dl = CH > 6 ? d[at(x, y) + 6] - 128 : 0;   // a bullet hole's fill brought to the floor's brightness there
    if (s < 255 || dl) { const o = (y * W + x) * 4; for (let c = 0; c < 3; c++) floor[o + c] = Math.max(0, Math.min(255, Math.round(floor[o + c] * 255 / s) + dl)); }
  }
  const shade = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) { const s = d[i * CH + 5]; if (s < 255) { shade[i * 4] = shade[i * 4 + 1] = shade[i * 4 + 2] = s; shade[i * 4 + 3] = 255; } }
  const mesh = (px, w, h, x0, y0, depthAt, ord, which, mul) => {
    const tex = new THREE.DataTexture(px, w, h, THREE.RGBAFormat); tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.flipY = false; tex.needsUpdate = true;
    const sx = Math.ceil(w / 2), sy = Math.ceil(h / 2), g = new THREE.PlaneGeometry(w, h, sx, sy);
    const P = g.attributes.position, U = g.attributes.uv, dep = new Float32Array(P.count);
    for (let i = 0; i < P.count; i++) {
      const lx = P.getX(i) + w / 2, ly = h / 2 - P.getY(i);         // plane space -> picture space (y down)
      P.setXY(i, x0 + lx, y0 + ly); U.setXY(i, lx / w, ly / h);
      dep[i] = depthAt(Math.min(w - 1, Math.round(lx)), Math.min(h - 1, Math.round(ly)));
    }
    g.setAttribute('dep', new THREE.BufferAttribute(dep, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: {map: {value: tex}, par: {value: new THREE.Vector2()}, d0: {value: 0}, bright: {value: 1}},
      vertexShader: 'attribute float dep; uniform vec2 par; uniform float d0; varying vec2 vUv; void main() { vUv = uv; vec3 p = position; p.xy += par * (dep - d0) / 200.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }',
      fragmentShader: 'uniform sampler2D map; uniform float bright; varying vec2 vUv; void main() { vec4 c = texture2D(map, vUv); if (c.a < 0.002) discard; gl_FragColor = vec4(c.rgb * bright, c.a); }',
      depthTest: false, depthWrite: false, transparent: true});
    if (mul) Object.assign(m, {blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor});
    m.which = mul ? 'shade' : which;
    const o = new THREE.Mesh(g, m); o.renderOrder = ord; o.frustumCulled = false; TP.scene.add(o); TP.mats.push(m);
  };
  mesh(floor, W, H, bg.x + 1, bg.y + 1, (x, y) => d[at(x, y) + 1], 0, 'bg');
  mesh(shade, W, H, bg.x + 1, bg.y + 1, (x, y) => d[at(x, y) + 2], 0.5, 'bg', true);
  for (let k = 1; k <= D.labels; k++) {
    const px = layer(null, (x, y, l) => l === k ? [x, y] : null);
    // a bullet's outline pixels are part floor: alpha = its coverage (channel 7, segment.py), colour unmixed from the
    // floor under it, C = (P - (1 - a) F) / a, so at rest a C + (1 - a) F is the game's pixel and a shift leaves no fringe
    if (k >= 2 && CH > 7) for (let i = 0; i < W * H; i++) if (d[i * CH] === k) {
      const a = d[i * CH + 7] / 255, o = i * 4;
      for (let c = 0; c < 3; c++) px[o + c] = a > 0 ? Math.max(0, Math.min(255, Math.round((px[o + c] - (1 - a) * floor[o + c]) / a))) : 0;
      px[o + 3] = d[i * CH + 7];
    }
    mesh(px, W, H, bg.x + 1, bg.y + 1, (x, y) => d[at(x, y) + 2], k, 'bg');
  }
  // (positions + 1: the game's rasteriser draws a quad 1 px right and down of its vertices; measured against the
  // game's own picture, the logo matches at 25,1 and the background at 1,17)
  const L = T.logo;
  if (L) for (const [i, y0, y1] of [[0, 0, D.logoSplit], [1, D.logoSplit, L.h]]) {
    const h = y1 - y0, px = L.rgba.slice(y0 * L.w * 4, y1 * L.w * 4);
    mesh(px, L.w, h, L.x + 1, L.y + 1 + y0, () => TP_LOGO[i], 10 + i, 'logo');
  }
  // the pistol stays put: its median depth is the pivot
  const pd = []; for (let i = 0; i < W * H; i++) if (d[i * CH] === 1) pd.push(d[i * CH + 2]);
  pd.sort((a, b) => a - b); TP.d0 = pd.length ? pd[pd.length >> 1] : 128;
  TP.built = true;
}

// called every page frame from fpsFx (fps.js); true = the layers are drawn under the game's picture
function tparTick(B, rect) {
  const cv = TP.r && TP.r.domElement;
  if (!tparOn(B) || !fps.on) { if (cv) cv.style.display = 'none'; return false; }
  if (!TP.data) { tparData(); return false; }
  if (!TP.built) tparBuild();
  const now = performance.now(), dt = Math.min(0.1, (now - (TP.t || now)) / 1000); TP.t = now;
  const e = 1 - Math.exp(-dt / 0.25); TP.mx += (TP.tx - TP.mx) * e; TP.my += (TP.ty - TP.my) * e;   // eased, a camera with weight
  const c = TP.r.domElement, dpr = TP.r.getPixelRatio(), pw = Math.round(rect.w * (window.devicePixelRatio || 1));
  if (Math.abs(dpr - pw / 320) > 1e-3) TP.r.setPixelRatio(pw / 320);
  if (c.width !== pw) TP.r.setSize(320, 240, false);
  c.style.display = ''; c.style.left = rect.x + 'px'; c.style.top = rect.y + 'px'; c.style.width = rect.w + 'px'; c.style.height = rect.h + 'px';
  const par = [-TP.mx * TP_AMP, -TP.my * TP_AMP * 0.6];
  // the logo stays put (user 2026-10-22: "keep the words biohazard, gun survivor stationary"): no shift, still drawn in front
  for (const m of TP.mats) { if (m.which === 'logo') m.uniforms.par.value.set(0, 0); else m.uniforms.par.value.set(par[0], par[1]); m.uniforms.d0.value = TP.d0; m.uniforms.bright.value = m.which === 'logo' ? B.tpar.logo : m.which === 'shade' ? 1 : B.tpar.bg; }
  TP.r.render(TP.scene, TP.cam);
  return true;
}
