// Post-process passes on the final frame (NOT THE GAME; user 2026-11-02). F10 > Picture: highlights / midtones / shadows
// brightness (-100..+100, 0 = neutral), gamma (0.50..2.00, 1.00 = neutral), chromatic aberration (0..100, 0 = off).
// Saved per browser (localStorage pfHi / pfMid / pfLo / pfGamma / pfCa), live.
//
// Where it runs: viewer.js, once a render frame after the 3D draw, the motion blur and the game's fills (fpsFillPass),
// so a fade is graded with the picture. The 2D overlays (HUD, menus, text: DOM) are not part of the frame.
// Neutral = no pass at all (postFxPass returns before touching the frame), so the output is the frame as drawn, bit for
// bit (measured: pixel diff 0, see the report / NOTES).
//
// THE HOOK (for later passes, e.g. a CRT shader): POSTFX.passes is the ordered pass list. Each entry is
//   {name, active: () => bool, material: THREE.ShaderMaterial with a sampler2D uniform 'tIn' (and optionally a vec2
//    uniform 'res' = buffer size in px), update?: (size) => void}
// Append with POSTFX.add(pass) (or POSTFX.passes.push). Every active pass reads the previous one's output (the first the
// frame copied from the canvas) and the last draws to the canvas; nothing runs when none is active. 'grade' is first.
//
// The grade pass (one full-screen draw): chromatic aberration first (a lens effect: red sampled outward, blue inward,
// radial from the centre, up to 0.6% of the width at the corners at 100), then lift / gain / mid gamma per channel:
//   x = c + L (1 - c)       shadows  L = lo * 0.25   (raises / crushes the dark end, white stays)
//   x = x (1 + H 0.5)       highlights               (scales: black stays)
//   x = x ^ (2^-M / gamma)  midtones M = mid, then the gamma slider (both keep black and white)
//   x = x * (1 + bal * 0.25)  colour balance per channel (pfR / pfG / pfB, -100..+100; user 2026-11-24)
//   x = x + B * 0.2           brightness (pfBri, -100..+100: an offset over the whole range; user 2026-11-24)
// POSTFX.histCb (settings.js F10 histogram): called once a frame after the last pass (viewer.js), reads the canvas.
const POSTFX = {passes: [], rt: [null, null], copy: null, w: 0, h: 0, ms: 0, histCb: null, IDS: null};
(function () {
  const $ = id => document.getElementById(id);
  const IDS = {pfHi: 0, pfMid: 0, pfLo: 0, pfGamma: 100, pfCa: 0, pfBri: 0, pfR: 0, pfG: 0, pfB: 0};
  try {
    for (const id of Object.keys(IDS)) {
      const el = $(id); if (!el) continue;
      const v = localStorage.getItem(id); if (v !== null && +v >= +el.min && +v <= +el.max) el.value = v;
      el.addEventListener('input', () => { try { localStorage.setItem(id, el.value); } catch (e) {} });
    }
  } catch (e) {}
  POSTFX.IDS = IDS;
  const val = id => { const el = $(id); return el ? +el.value : IDS[id]; };
  const vs = 'varying vec2 u; void main() { u = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const grade = new THREE.ShaderMaterial({
    uniforms: {tIn: {value: null}, res: {value: new THREE.Vector2(1, 1)}, lo: {value: 0}, hi: {value: 0}, ex: {value: 1}, ca: {value: 0}, bri: {value: 0}, bal: {value: new THREE.Vector3(1, 1, 1)}},
    depthTest: false, depthWrite: false, toneMapped: false, vertexShader: vs,
    fragmentShader: [
      'uniform sampler2D tIn; uniform vec2 res; uniform float lo, hi, ex, ca, bri; uniform vec3 bal; varying vec2 u;',
      'void main() {',
      '  vec2 d = (u - 0.5) * ca * vec2(1.0, res.y / res.x);',
      '  vec3 c = ca > 0.0 ? vec3(texture2D(tIn, u + d).r, texture2D(tIn, u).g, texture2D(tIn, u - d).b) : texture2D(tIn, u).rgb;',
      '  c = c + lo * (1.0 - c);',
      '  c = max(c * (1.0 + hi), 0.0);',
      '  c = pow(c, vec3(ex));',
      '  c = c * bal + bri;',
      '  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);',
      '}'].join('\n')});
  POSTFX.add = p => { POSTFX.passes.push(p); return p; };
  POSTFX.add({name: 'grade', material: grade,
    active: () => Object.keys(IDS).some(id => val(id) !== IDS[id]),
    update: () => {
      const U = grade.uniforms, g = Math.max(0.5, Math.min(2, val('pfGamma') / 100));
      U.lo.value = val('pfLo') / 100 * 0.25; U.hi.value = val('pfHi') / 100 * 0.5;
      U.ex.value = Math.pow(2, -val('pfMid') / 100) / g; U.ca.value = val('pfCa') / 100 * 0.012;
      U.bri.value = val('pfBri') / 100 * 0.2; U.bal.value.set(1 + val('pfR') / 400, 1 + val('pfG') / 400, 1 + val('pfB') / 400);
    }});
})();
// once a render frame, after fpsFillPass (viewer.js)
function postFxPass() {
  const P = POSTFX, on = P.passes.filter(p => { try { return p.active(); } catch (e) { return false; } });
  if (!on.length) return;
  const t0 = performance.now();
  const size = renderer.getDrawingBufferSize(postFxPass.v || (postFxPass.v = new THREE.Vector2()));
  if (!(size.x > 0 && size.y > 0)) return;
  if (!P.copy || P.w !== size.x || P.h !== size.y) {
    if (P.copy) { P.copy.dispose(); for (const r of P.rt) if (r) r.dispose(); }
    P.w = size.x; P.h = size.y;
    P.copy = new THREE.DataTexture(new Uint8Array(size.x * size.y * 3), size.x, size.y, THREE.RGBFormat);   // RGB: the canvas has no alpha (RGBA copy = GL error, black)
    P.copy.unpackAlignment = 1; P.copy.minFilter = P.copy.magFilter = THREE.LinearFilter; P.copy.generateMipmaps = false; P.copy.needsUpdate = true;
    const o = {minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false};
    P.rt = [new THREE.WebGLRenderTarget(size.x, size.y, o), new THREE.WebGLRenderTarget(size.x, size.y, o)];
  }
  if (!P.quad) {
    P.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); P.quad.frustumCulled = false;
    P.scene = new THREE.Scene(); P.scene.add(P.quad); P.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }
  renderer.copyFramebufferToTexture(postFxPass.z || (postFxPass.z = new THREE.Vector2(0, 0)), P.copy);
  const prevRT = renderer.getRenderTarget(), ac = renderer.autoClear;
  renderer.autoClear = false;
  let src = P.copy;
  on.forEach((p, i) => {
    if (p.update) p.update(size);
    const U = p.material.uniforms; U.tIn.value = src; if (U.res) U.res.value.set(size.x, size.y);
    P.quad.material = p.material;
    const last = i === on.length - 1;
    renderer.setRenderTarget(last ? prevRT : P.rt[i & 1]);
    renderer.render(P.scene, P.cam);
    if (!last) src = P.rt[i & 1].texture;
  });
  renderer.setRenderTarget(prevRT);
  renderer.autoClear = ac;
  P.ms = performance.now() - t0;
}
