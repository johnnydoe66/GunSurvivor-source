// crt.js - CRT picture presets (NOT THE GAME; user 2026-11-02). F10 > Picture > "CRT (not the game)", saved per browser
// (localStorage crtMode). Off (the default) = no pass at all: the frame is exactly what is drawn today.
//
// What it recreates: the six predefined models of UltimateCRT by b005t3r (Unity Asset Store package 80048, demo https://b005t3r.github.io/UltimateCRT/screenshots/index.html). LICENCE: a commercial Asset Store package
// (Unity Asset Store EULA); there is no public source repository and no open licence, so NO code of it is used here.
// The effect is reimplemented from the maths, which was measured off the public WebGL demo (its compiled shaders and the
// preset numbers its code sets), and checked numerically against frames captured from that demo (NOTES.md "CRT").
// Our names differ on purpose: Cabinet = Arcade Display, Studio Monitor = High End Monitor, Living Room Set = Old TV
// Colour Set = Color TV, Portable = Mini CRT, Counter Set = Kitchen TV. ALL are flat, edge to edge, no bezel: UltimateCRT's
// screen curvature, the black outside its tube and its curved-tube corner vignette are left out of every preset: each is a
// flat-screen CRT (flat Trinitron / PVM glass), user 2026-11-02; the rest (scanlines, masks, bloom, noise, colour, band) is as it has it.
//
// Pipeline (one frame, after postfx.js' own grade pass, through its POSTFX hook; nothing of postfx.js is changed):
//   1 compose  the frame (downsampled) + the game's own 2D layers (HUD, menus, messages, movies, loading/title screens:
//              DOM canvases/videos, not part of the WebGL frame) into the CRT source at min(768, window height) lines,
//              as UltimateCRT renders into a 768-line texture ("downscale only"). The DOM copies are hidden meanwhile
//              (class crtHide = filter:opacity(0); visibility is the game's own switch, never touched). App overlays
//              (F10, F6/F9 lists, F4 cards, pause box, mouse cursor, recorder mark) are not part of it and stay sharp on top.
//   2 blur     3x3 gaussian.
//   3 post     blur / bleed maxima with chromatic aberration, colour + white noise, RGB phosphor triad, interference,
//              colour matrix (brightness, contrast, saturation), levels and black/white points.
//   4 final    at window resolution: overscan zoom (Living Room Set 1.4%), the shadow mask / scanlines (no curvature, no vignette).
// The mask is laid out in the game's own lines: one mask period per PS1 line (240 over the picture height), cells square,
// and it is area-sampled (exact box coverage of each window pixel), so 720p..4K show the same pattern without moire.
const CRT = (function () {
  const lerp = (a, b, t) => a + (b - a) * Math.min(1, Math.max(0, t));
  // UltimateCRT's field values per model (BaseCRTEffect), as its demo sets them
  const PRESETS = {
    cabinet: {name: 'Cabinet', src: 'Arcade Display', blurSize: .5, blurStrength: .7, bleedingSize: .65, bleedingStrength: .8, aber: .9,
      rgbInt: .4, rgbStr: .4, rgbBleed: .2, cnMode: 4, cnStr: .15, wnMode: 4, wnStr: .1, lvLo: [0, 0, 0], lvHi: [1, 1, 1], colLo: [0, 0, 0], colHi: [1, 1, 1],
      bright: .1, contrast: .1, sat: .1, inter: [25, 3, 0, .25], mask: 4, maskStr: .75, curv: [0, 0], over: 0, vig: [.3, .2]},
    studio: {name: 'Studio Monitor', src: 'High End Monitor', blurSize: .35, blurStrength: .5, bleedingSize: .5, bleedingStrength: .8, aber: .5,
      rgbInt: .4, rgbStr: .4, rgbBleed: .1, cnMode: 4, cnStr: .15, wnMode: 4, wnStr: .1, lvLo: [0, 0, 0], lvHi: [1, 1, 1], colLo: [0, 0, 0], colHi: [1, 1, 1],
      bright: .1, contrast: 0, sat: .05, inter: [25, 3, 0, .25], mask: 0, maskStr: .3, curv: [0, 0], over: 0, vig: [0, 0]},
    living: {name: 'Living Room Set', src: 'Old TV', blurSize: .9, blurStrength: .8, bleedingSize: .95, bleedingStrength: .95, aber: 1.9,
      rgbInt: .7, rgbStr: .7, rgbBleed: .3, cnMode: 0, cnStr: .5, wnMode: 5, wnStr: .55, lvLo: [0, 0, 0], lvHi: [.921569, .921569, .921569],
      colLo: [.137255, .137255, .137255], colHi: [.960784, 1, 1], bright: 0, contrast: -.1, sat: -.05, inter: [35, 2, .075, .25], mask: 0, maskStr: .75,
      curv: [.625, .625], over: .1, vig: [.4, .5]},
    colour: {name: 'Colour Set', src: 'Color TV', blurSize: .9, blurStrength: .6, bleedingSize: .85, bleedingStrength: .75, aber: 1.75,
      rgbInt: .4, rgbStr: .4, rgbBleed: .1, cnMode: 0, cnStr: .3, wnMode: 4, wnStr: .2, lvLo: [0, 0, 0], lvHi: [.921569, .921569, .921569],
      colLo: [.137255, .137255, .137255], colHi: [.960784, 1, 1], bright: 0, contrast: .2, sat: .1, inter: [25, 3, 0, .25], mask: 2, maskStr: .2,
      curv: [.5, .5], over: .1, vig: [.4, .5]},
    portable: {name: 'Portable', src: 'Mini CRT', blurSize: .8, blurStrength: .8, bleedingSize: .5, bleedingStrength: 1, aber: 2.5,
      rgbInt: .8, rgbStr: .8, rgbBleed: .3, cnMode: 0, cnStr: .25, wnMode: 4, wnStr: .25, lvLo: [0, 0, 0], lvHi: [.882353, .882353, .882353],
      colLo: [.137255, .137255, .137255], colHi: [1, 1, 1], bright: .3, contrast: .3, sat: -.1, inter: [25, 3, 0, .25], mask: 2, maskStr: 1,
      curv: [.7, .7], over: 0, vig: [.5, .425]},
    counter: {name: 'Counter Set', src: 'Kitchen TV', blurSize: .7, blurStrength: .6, bleedingSize: .75, bleedingStrength: .5, aber: 1.25,
      rgbInt: .4, rgbStr: .4, rgbBleed: .1, cnMode: 0, cnStr: .15, wnMode: 4, wnStr: .15, lvLo: [0, 0, 0], lvHi: [.921569, .921569, .921569],
      colLo: [.098039, .098039, .098039], colHi: [1, 1, 1], bright: .1, contrast: .1, sat: -.05, inter: [25, 3, 0, .25], mask: 1, maskStr: .25,
      curv: [.3, .3], over: 0, vig: [.35, .1]},
    // our own balanced presets (user 2026-11-02: "more of nice balanced not washed out ones, maybe different vibrancy,
    // contrast, blurriness levels, RF static noise"): full range (black stays black, white white: lvHi / colHi 1, colLo 0),
    // light noise, the mask's darkening paid back with brightness. rf = RF static (snow, ghost, line jitter, hum bar).
    pvm: {name: 'Clean PVM', blurSize: .3, blurStrength: .35, bleedingSize: .3, bleedingStrength: .35, aber: .25,
      rgbInt: .3, rgbStr: .3, rgbBleed: .1, cnMode: 4, cnStr: .05, wnMode: 4, wnStr: .04, lvLo: [0, 0, 0], lvHi: [1, 1, 1], colLo: [0, 0, 0], colHi: [1, 1, 1],
      bright: .15, contrast: .12, sat: .1, inter: [25, 3, 0, 0], mask: 3, maskStr: 1.6, curv: [0, 0], over: 0, vig: [0, 0], rf: 0},
    trinitron: {name: 'Vivid Trinitron', blurSize: .4, blurStrength: .45, bleedingSize: .45, bleedingStrength: .5, aber: .4,
      rgbInt: .5, rgbStr: .5, rgbBleed: .1, cnMode: 4, cnStr: .06, wnMode: 4, wnStr: .05, lvLo: [0, 0, 0], lvHi: [1, 1, 1], colLo: [0, 0, 0], colHi: [1, 1, 1],
      bright: .2, contrast: .22, sat: .3, inter: [25, 3, 0, 0], mask: 0, maskStr: 1.2, curv: [0, 0], over: 0, vig: [0, 0], rf: 0},
    soft: {name: 'Soft Consumer', blurSize: .85, blurStrength: .75, bleedingSize: .7, bleedingStrength: .6, aber: .9,
      rgbInt: .35, rgbStr: .35, rgbBleed: .2, cnMode: 4, cnStr: .08, wnMode: 4, wnStr: .08, lvLo: [0, 0, 0], lvHi: [1, 1, 1], colLo: [0, 0, 0], colHi: [1, 1, 1],
      bright: .15, contrast: .15, sat: .12, inter: [25, 3, 0, 0], mask: 2, maskStr: .8, curv: [0, 0], over: 0, vig: [0, 0], rf: 0},
    composite: {name: 'Composite Warm', blurSize: .7, blurStrength: .6, bleedingSize: .95, bleedingStrength: .85, aber: 1.3,
      rgbInt: .4, rgbStr: .4, rgbBleed: .2, cnMode: 4, cnStr: .1, wnMode: 4, wnStr: .08, lvLo: [0, 0, 0], lvHi: [1, 1, 1], colLo: [0, 0, 0], colHi: [1, .97, .9],
      bright: .18, contrast: .18, sat: .2, inter: [30, 2, 0, .06], mask: 1, maskStr: .9, curv: [0, 0], over: 0, vig: [0, 0], rf: 0},
    arcade: {name: 'Punchy Arcade', blurSize: .5, blurStrength: .5, bleedingSize: .6, bleedingStrength: .7, aber: .6,
      rgbInt: .5, rgbStr: .5, rgbBleed: .15, cnMode: 4, cnStr: .06, wnMode: 4, wnStr: .05, lvLo: [0, 0, 0], lvHi: [1, 1, 1], colLo: [0, 0, 0], colHi: [1, 1, 1],
      bright: .3, contrast: .32, sat: .35, inter: [25, 3, 0, 0], mask: 4, maskStr: 2.2, curv: [0, 0], over: 0, vig: [0, 0], rf: 0},
    rf: {name: 'RF Antenna', blurSize: .75, blurStrength: .65, bleedingSize: .9, bleedingStrength: .8, aber: 1.5,
      rgbInt: .4, rgbStr: .4, rgbBleed: .2, cnMode: 4, cnStr: .1, wnMode: 4, wnStr: .1, lvLo: [0, 0, 0], lvHi: [1, 1, 1], colLo: [0, 0, 0], colHi: [1, 1, 1],
      bright: .15, contrast: .15, sat: .1, inter: [30, 2, 0, .08], mask: 2, maskStr: .8, curv: [0, 0], over: 0, vig: [0, 0], rf: .35},
    rfweak: {name: 'RF Weak Signal', blurSize: .9, blurStrength: .8, bleedingSize: 1, bleedingStrength: .9, aber: 2,
      rgbInt: .4, rgbStr: .4, rgbBleed: .25, cnMode: 4, cnStr: .15, wnMode: 4, wnStr: .15, lvLo: [0, 0, 0], lvHi: [1, 1, 1], colLo: [0, 0, 0], colHi: [1, 1, 1],
      bright: .12, contrast: .1, sat: -.05, inter: [35, 2, 0, .12], mask: 2, maskStr: .8, curv: [0, 0], over: 0, vig: [0, 0], rf: .85}};
  // the six mask modes: [rows per period, row lit in column group A (x mod 6 < 3), in group B (null = no column groups)]
  const MASKS = [
    [4, [1, 1, 1, 0, 0, 0], [1, 0, 1, 1, 0, 0]],   // 0 thin
    [6, [0, 1, 1, 1, 1, 0], [1, 1, 0, 0, 1, 1]],   // 1 dense
    [5, [1, 1, 1, 0, 0, 0], [0, 0, 1, 1, 1, 0]],   // 2 denser
    [4, [0, 1, 1, 1, 0, 0], null],                 // 3 thin scanline
    [4, [0, 0, 1, 1, 0, 0], null],                 // 4 scanline
    [5, [1, 1, 0, 0, 0, 0], null]];                // 5 dense scanline

  const VS = 'varying vec2 u; void main() { u = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const mat = (uniforms, fs) => new THREE.ShaderMaterial({uniforms, vertexShader: VS, fragmentShader: fs, depthTest: false, depthWrite: false, toneMapped: false});
  const C = {};   // GPU objects, made on first use
  function make() {
    if (C.comp) return;
    const V2 = () => ({value: new THREE.Vector2()}), F = v => ({value: v || 0}), V3 = () => ({value: new THREE.Vector3()});
    C.comp = mat({tIn: {value: null}, tOv: {value: null}, ds: V2(), ovOn: F()}, [
      'uniform sampler2D tIn, tOv; uniform vec2 ds; uniform float ovOn; varying vec2 u;',
      'void main() {',
      '  vec3 c = ds.x > 0.0 ? 0.25 * (texture2D(tIn, u + ds).rgb + texture2D(tIn, u - ds).rgb + texture2D(tIn, u + vec2(ds.x, -ds.y)).rgb + texture2D(tIn, u + vec2(-ds.x, ds.y)).rgb)',
      '                      : texture2D(tIn, u).rgb;',
      '  if (ovOn > 0.5) { vec4 o = texture2D(tOv, u); c = c * (1.0 - o.a) + o.rgb; }',   // the 2D layers, premultiplied
      '  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);',
      '}'].join('\n'));
    C.blur = mat({tIn: {value: null}, px: V2(), k0: F(), k1: F(), z: F()}, [
      'uniform sampler2D tIn; uniform vec2 px; uniform float k0, k1, z; varying vec2 u;',
      'vec3 t(float x, float y) { return texture2D(tIn, u + vec2(x, y) * px).rgb; }',
      'void main() {',
      '  vec3 s = (t(-1.0, -1.0) + t(1.0, -1.0) + t(-1.0, 1.0) + t(1.0, 1.0)) * (k0 * k0)',
      '         + (t(0.0, -1.0) + t(-1.0, 0.0) + t(1.0, 0.0) + t(0.0, 1.0)) * (k0 * k1) + t(0.0, 0.0) * (k1 * k1);',
      '  gl_FragColor = vec4(s / z, 1.0);',
      '}'].join('\n'));
    C.post = mat({tIn: {value: null}, tBlur: {value: null}, px: V2(), seconds: F(), bleedDist: F(), bleedStr: F(), blurStr: F(),
      rgbSub: F(), rgbSep: F(), rgbStr: F(), cnMode: F(), cnStr: F(), wnMode: F(), wnStr: F(), iW: F(1), iS: F(), iStr: F(), iSp: F(), aber: F(),
      colorMat: {value: new THREE.Matrix4()}, minL: V3(), maxL: V3(), blackP: V3(), whiteP: V3(), rf: F()}, [
      'uniform sampler2D tIn, tBlur; uniform vec2 px;',
      'uniform float seconds, bleedDist, bleedStr, blurStr, rgbSub, rgbSep, rgbStr, cnMode, cnStr, wnMode, wnStr, iW, iS, iStr, iSp, aber, rf;',
      'uniform mat4 colorMat; uniform vec3 minL, maxL, blackP, whiteP; varying vec2 u;',
      'vec3 B(vec2 p) {',   // the blurred picture, red and blue pulled apart sideways
      '  if (aber == 0.0) return texture2D(tBlur, p).rgb;',
      '  return vec3(texture2D(tBlur, p - vec2(px.x * aber, 0.0)).r, texture2D(tBlur, p).g, texture2D(tBlur, p + vec2(px.x * aber, 0.0)).b);',
      '}',
      'vec3 op(float m, vec3 a, vec3 n) { return m < 0.5 ? a + n : m < 1.5 ? a - n : m < 2.5 ? a * n : m < 3.5 ? a / n : m < 4.5 ? max(n, a) : min(n, a); }',
      'void main() {',
      // RF static (rf 0..1, our own): each of the game's 240 lines jitters sideways now and then, a ghost of the picture
      // trails to the right, a hum bar rolls slowly up, and snow (grey per-pixel noise, changing every frame)
      '  float ln = floor(u.y * 240.0), tk = floor(seconds * 30.0);',
      '  float jr = fract(sin(ln * 12.9898 + tk * 78.233) * 43758.5453), jt = fract(sin(tk * 3.17) * 917.3);',
      '  vec2 v = u + vec2(rf * (jr - 0.5) * 6.0 * px.x * (jt > 0.85 ? 4.0 : 1.0), 0.0);',
      '  vec3 base = texture2D(tIn, v).rgb, b0 = B(v);',
      '  if (rf > 0.0) { b0 = mix(b0, B(v - vec2(px.x * 14.0, 0.0)), 0.18 * rf); base = mix(base, b0, 0.5 * rf); }',
      '  vec3 r = mix(b0, max(base, b0), blurStr);',
      '  vec2 dy = vec2(0.0, bleedDist * px.y), dx = vec2(bleedDist * px.x, 0.0);',
      '  vec3 t = max(max(B(u + dy), B(u - dy)), max(B(u + dx), B(u - dx)));',
      '  r = mix(r, max(t, r), bleedStr);',
      '  float T = mod(seconds, 60.0), X = u.x / px.x, Y = u.y / px.y;',
      '  vec3 n = fract(cos((vec3(sin(X) * Y, sin(Y) * X, sin(X) * sin(Y)) + T) * 89.42) * 343.42);',
      '  r = mix(r, clamp(op(cnMode, r, n), 0.0, 1.0), cnStr);',
      '  r = mix(r, clamp(op(wnMode, r, vec3(n.x)), 0.0, 1.0), wnStr);',
      '  float ph = floor(fract(X / 3.0) * 3.0), s = rgbSub * rgbSep;',   // phosphor triad, one column each
      '  vec3 sub = ph < 0.5 ? vec3(0.0, s, 2.0 * s) : ph < 1.5 ? vec3(s, 0.0, s) : vec3(2.0 * s, s, 0.0);',
      '  r = mix(r, r - sub, rgbStr);',
      '  float w = u.y / (iW * px.y), sp = seconds * iS;',
      '  r = clamp(r + vec3(sin(iSp * px.y + w + sp), sin(w + sp), sin(-iSp + w + sp)) * iStr, 0.0, 1.0);',
      '  vec3 o = (colorMat * vec4(r, 1.0)).rgb;',
      '  o = o / (maxL - minL) + minL;',
      '  if (rf > 0.0) {',
      '    float hb = 0.5 + 0.5 * sin((u.y + seconds * 0.07) * 6.2832);',
      '    float sn = fract(sin(dot(floor(u / px) + fract(seconds * 7.13) * 431.0, vec2(12.9898, 78.233))) * 43758.5453);',
      '    o = o * (1.0 - 0.1 * rf * hb) + (sn - 0.5) * 0.32 * rf;',
      '  }',
      '  gl_FragColor = vec4(clamp(o, blackP, whiteP), 1.0);',
      '}'].join('\n'));
    // the final pass: tIn is a getter/setter (see the hook below); its value is the post pass' output
    C.fin = mat({tIn: {value: null}, maskStr: F(), vigStr: F(), vigIn: F(), bendX: F(7), bendY: F(7), over: F(.1), noBend: F(),
      tMx: {value: null}, tMy: {value: null}, res: V2()}, [
      'uniform sampler2D tIn, tMx, tMy; uniform float maskStr, vigStr, vigIn, bendX, bendY, over, noBend; uniform vec2 res; varying vec2 u;',
      'void main() {',
      '  vec2 c = (u - 0.5) * 2.0 / (over + 1.0) * 1.1;',
      '  if (noBend < 0.5) { float a = abs(c.y) / bendX; c.x *= 1.0 + a * a * a; a = abs(c.x) / bendY; c.y *= 1.0 + a * a * a; }',
      '  c = c / 2.0 + 0.5;',
      '  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }',
      '  vec3 col = texture2D(tIn, c).rgb;',
      // the mask, baked per window size (maskTex): per row the lit share of column groups A and B, per column the share of A
      '  vec2 ab = texture2D(tMy, vec2(0.5, gl_FragCoord.y / res.y)).rg; float g = texture2D(tMx, vec2(gl_FragCoord.x / res.x, 0.5)).r;',
      '  col = mix(col, col * (g * ab.x + (1.0 - g) * ab.y), maskStr);',
      '  float v = clamp((1.0 - length(0.5 - c) * 1.414213) / max(1.0 - vigIn, 1e-5), 0.0, 1.0);',
      '  col = mix(col, col * v, vigStr);',
      '  gl_FragColor = vec4(col, 1.0);',
      '}'].join('\n'));
    C.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); C.quad.frustumCulled = false;
    C.scene = new THREE.Scene(); C.scene.add(C.quad); C.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }
  function rts(w, h) {
    if (C.w === w && C.h === h) return;
    if (C.rt) for (const r of C.rt) r.dispose();
    const o = {minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false};
    C.rt = [0, 1, 2].map(() => new THREE.WebGLRenderTarget(w, h, o));
    C.w = w; C.h = h;
  }
  // a preset's uniforms (UltimateCRT's host code: the same field -> uniform mapping)
  // the four sliders (user 2026-11-02), -100..100 each, 0 = the preset as it is: vibrancy = saturation, contrast,
  // blur = picture softness, RF = static added (or taken off an RF preset)
  const adj = () => { const v = id => { const e = document.getElementById(id); return e ? (+e.value || 0) / 100 : 0; }; return {vib: v('crtVib'), con: v('crtCon'), blur: v('crtBlur'), rf: v('crtRf')}; };
  function setPreset(p0, o) {
    make();
    const a = o && o.raw ? {vib: 0, con: 0, blur: 0, rf: 0} : adj(), cl = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
    const p = Object.assign({}, p0, {sat: cl(p0.sat + a.vib * .6, -1, 1), contrast: cl(p0.contrast + a.con * .5, -1, 1),
      blurSize: cl(p0.blurSize + a.blur * .5, 0, 1), blurStrength: cl(p0.blurStrength + a.blur * .4, 0, 1), bleedingStrength: cl(p0.bleedingStrength + a.blur * .3, 0, 1),
      rf: cl((p0.rf || 0) + a.rf, 0, 1)});
    const sg = lerp(1e-5, 1.99999, p.blurSize), g = d => Math.exp(-0.5 * d * d / (sg * sg)) * 0.39894 / sg;
    const B = C.blur.uniforms; B.k0.value = g(1); B.k1.value = g(0); B.z.value = Math.pow(g(0) + 2 * g(1), 2);
    const U = C.post.uniforms;
    U.blurStr.value = 1 - p.blurStrength; U.bleedDist.value = p.bleedingSize; U.bleedStr.value = p.bleedingStrength;
    U.rgbStr.value = lerp(0, .3, p.rgbStr); U.rgbSub.value = p.rgbInt; U.rgbSep.value = 1 - p.rgbBleed;
    U.cnStr.value = lerp(0, .4, p.cnStr); U.cnMode.value = p.cnMode; U.wnStr.value = lerp(0, .4, p.wnStr); U.wnMode.value = p.wnMode;
    U.minL.value.fromArray(p.lvLo); U.maxL.value.fromArray(p.lvHi); U.blackP.value.fromArray(p.colLo); U.whiteP.value.fromArray(p.colHi);
    [U.iW.value, U.iS.value, U.iStr.value, U.iSp.value] = p.inter; U.aber.value = -p.aber; U.rf.value = p.rf;
    // colour matrix = brightness * contrast * saturation: out = c S(rgb) + (b - 1.5) + (1 - contrast) / 2
    const bo = lerp(.8, 1.2, (p.bright + 1) / 2) - 1.5, c = lerp(.5, 1.5, (p.contrast + 1) / 2), co = (1 - p.contrast) * .5, s = lerp(0, 2, (p.sat + 1) / 2);
    const L = [.3086, .6094, .082].map(x => (1 - s) * x), off = bo + co;
    U.colorMat.value.set(c * (L[0] + s), c * L[1], c * L[2], off,  c * L[0], c * (L[1] + s), c * L[2], off,  c * L[0], c * L[1], c * (L[2] + s), off,  0, 0, 0, 1);
    const F = C.fin.uniforms, M = MASKS[p.mask];
    // flat-screen CRT (user 2026-11-02 "all for flat screen crt in mind"): the vignette is UltimateCRT's curved-tube corner falloff,
    // so it is off in the game; the harness (o.curved) keeps it to compare with the demo
    F.vigStr.value = o && o.curved ? p.vig[1] : 0;
    F.vigIn.value = 1 - p.vig[0]; F.maskStr.value = p.maskStr / 10;
    const bend = k => { const t = lerp(.25, .45, k); return lerp(1, 100, (1 - t) / Math.exp(t * 10)); };
    F.bendX.value = bend(p.curv[0]); F.bendY.value = bend(p.curv[1]); F.over.value = lerp(.1, .25, p.over);
    // all presets flat, edge to edge, no bezel (user 2026-11-02: "not black areas imitating bezel", "curved presets no curve too");
    // o.curved = UltimateCRT's own curved screen, only for the comparison harness against its demo
    F.noBend.value = o && o.curved ? 0 : 1;
    C.mask = M; C.mk = '';
  }
  // the mask as two small textures: exact box coverage of each window pixel by the periodic 0/1 pattern.
  // scale = mask cells per window pixel (game: 240 lines x rows per period / window height; 1 = UltimateCRT's own 1:1)
  function cov(x, P, ind) { const n = Math.floor(x / P), r = x - n * P; let t = 0, s = 0; for (let k = 0; k < P; k++) { t += ind[k]; s += ind[k] * Math.min(1, Math.max(0, r - k)); } return n * t + s; }
  function maskTex(W, H, scale) {
    const key = W + 'x' + H + ':' + scale + ':' + C.mask[0] + C.mask[1] + C.mask[2]; if (C.mk === key) return; C.mk = key;
    const M = C.mask, h = scale / 2, A = M[1], Bm = M[2] || M[1], G = [1, 1, 1, 0, 0, 0];
    const y = new Uint8Array(H * 4), x = new Uint8Array(W * 4);
    for (let j = 0; j < H; j++) { const m = (j + 0.5) * scale; y[j * 4] = Math.round(255 * (cov(m + h, M[0], A) - cov(m - h, M[0], A)) / scale);
      y[j * 4 + 1] = Math.round(255 * (cov(m + h, M[0], Bm) - cov(m - h, M[0], Bm)) / scale); y[j * 4 + 3] = 255; }
    for (let i = 0; i < W; i++) { const m = (i + 0.5) * scale; x[i * 4] = M[2] ? Math.round(255 * (cov(m + h, 6, G) - cov(m - h, 6, G)) / scale) : 255; x[i * 4 + 3] = 255; }
    const tex = (d, w, hh) => { const t = new THREE.DataTexture(d, w, hh, THREE.RGBAFormat); t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true; return t; };
    const F = C.fin.uniforms; if (F.tMx.value) { F.tMx.value.dispose(); F.tMy.value.dispose(); }
    F.tMx.value = tex(x, W, 1); F.tMy.value = tex(y, 1, H); F.res.value.set(W, H);
  }
  function draw(renderer, m, target) { C.quad.material = m; renderer.setRenderTarget(target); renderer.render(C.scene, C.cam); }
  // passes 1-3 into C.rt[2]; o = {vw, vh, ds: [x, y] downsample tap offset in uv (0 = 1:1), ov: overlay texture or null, seconds}
  function prep(renderer, src, o) {
    make(); rts(o.vw, o.vh);
    const ac = renderer.autoClear; renderer.autoClear = false;
    const px = [1 / o.vw, 1 / o.vh];
    const A = C.comp.uniforms; A.tIn.value = src; A.ds.value.set(o.ds[0], o.ds[1]); A.tOv.value = o.ov || null; A.ovOn.value = o.ov ? 1 : 0;
    draw(renderer, C.comp, C.rt[0]);
    const B = C.blur.uniforms; B.tIn.value = C.rt[0].texture; B.px.value.set(px[0], px[1]);
    draw(renderer, C.blur, C.rt[1]);
    const U = C.post.uniforms; U.tIn.value = C.rt[0].texture; U.tBlur.value = C.rt[1].texture; U.px.value.set(px[0], px[1]); U.seconds.value = o.seconds;
    draw(renderer, C.post, C.rt[2]);
    renderer.autoClear = ac;
    return C.rt[2].texture;
  }

  // ---- the game's 2D layers (DOM) into the CRT source ----
  const HUD_SKIP = {titleCursor: 1, fpsStat: 1};
  const tagged = new Set();
  let ovCv = null, ovG = null, ovTex = null;
  function tag(e, cls) { if (!e.classList.contains(cls)) e.classList.add(cls); tagged.add(e); }
  function untagAll() { for (const e of tagged) e.classList.remove('crtHide', 'crtBg'); tagged.clear(); }
  function shown(e) {
    let a = 1;
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.display === 'none') return 0;
      if (n === e && s.visibility === 'hidden') return 0;
      a *= +s.opacity;
    }
    return a;
  }
  const media = e => /^(CANVAS|VIDEO|IMG)$/.test(e.tagName);
  // the layers bottom to top: [{el, hud}] (z-index, then page order, as the browser stacks them)
  function layers() {
    const top = [], kids = document.body.children, base = typeof renderer !== 'undefined' ? renderer.domElement : null;
    const box = typeof SCR !== 'undefined' && SCR && SCR.box;
    for (let i = 0; i < kids.length; i++) {
      const e = kids[i];
      if (e.id === 'fpsHud') { top.push({z: 50, i, el: e, hud: true}); continue; }
      if (e === base || !(media(e) || e === box) || e.style.position !== 'fixed') continue;
      const z = parseInt(e.style.zIndex, 10);
      if (z >= 41 && z <= 68) top.push({z, i, el: e});
    }
    top.sort((a, b) => a.z - b.z || a.i - b.i);
    return top;
  }
  function fit(e, r) {
    if (getComputedStyle(e).objectFit !== 'contain') return r;
    const iw = e.videoWidth || e.naturalWidth || e.width, ih = e.videoHeight || e.naturalHeight || e.height;
    if (!(iw > 0 && ih > 0)) return null;
    const k = Math.min(r.width / iw, r.height / ih), w = iw * k, h = ih * k;
    return {left: r.left + (r.width - w) / 2, top: r.top + (r.height - h) / 2, width: w, height: h};
  }
  function compose(vw, vh) {
    if (!ovCv) { ovCv = document.createElement('canvas'); ovG = ovCv.getContext('2d'); }
    if (ovCv.width !== vw || ovCv.height !== vh) { ovCv.width = vw; ovCv.height = vh; if (ovTex) { ovTex.dispose(); ovTex = null; } }
    const rc = renderer.domElement.getBoundingClientRect(), sx = vw / rc.width, sy = vh / rc.height, g = ovG;
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.clearRect(0, 0, vw, vh);
    let any = false;
    const fill = (bg, r, a) => {
      if (!bg || bg === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(bg)) return;
      g.globalAlpha = a; g.fillStyle = bg; g.fillRect((r.left - rc.left) * sx, (r.top - rc.top) * sy, r.width * sx, r.height * sy); any = true;
    };
    const one = (e, a) => {
      const r = e.getBoundingClientRect();
      fill(e.style.backgroundColor, r, a);   // inline colour: the crtBg / crtHide classes do not change it
      if (!media(e)) return;
      if (e.tagName === 'VIDEO' && e.readyState < 2) return;
      const f = fit(e, r); if (!f || !(f.width > 0 && f.height > 0)) return;
      if (e.tagName === 'IMG' && !e.complete) return;
      g.globalAlpha = a; g.imageSmoothingEnabled = getComputedStyle(e).imageRendering !== 'pixelated';
      try { g.drawImage(e, (f.left - rc.left) * sx, (f.top - rc.top) * sy, f.width * sx, f.height * sy); any = true; } catch (x) {}
    };
    for (const L of layers()) {
      if (L.hud) {
        tag(L.el, 'crtBg');
        for (const k of L.el.children) if (!HUD_SKIP[k.id] && media(k)) tag(k, 'crtHide');
        const a = shown(L.el); if (!a) continue;
        fill(L.el.style.backgroundColor, L.el.getBoundingClientRect(), a);
        for (const k of L.el.children) { if (HUD_SKIP[k.id] || !media(k)) continue; const b = shown(k); if (b) one(k, b); }
      } else {
        tag(L.el, 'crtHide');
        const a = shown(L.el); if (a) one(L.el, a);
      }
    }
    g.globalAlpha = 1;
    if (!any) return null;
    if (!ovTex) { ovTex = new THREE.CanvasTexture(ovCv); ovTex.premultiplyAlpha = true; ovTex.minFilter = ovTex.magFilter = THREE.LinearFilter; ovTex.generateMipmaps = false; }
    ovTex.needsUpdate = true;
    return ovTex;
  }

  // ---- the option + the POSTFX hook ----
  const $ = id => document.getElementById(id);
  const mode = () => { const el = $('crtMode'); return el ? el.value : 'off'; };
  const T0 = performance.now(), WRAP = 2 * Math.PI * 100;   // seconds wrap where both interference speeds (2, 3) are whole turns
  const st = {o: null, ms: 0};
  function init() {
    const el = $('crtMode'); if (!el) return;
    try { const v = localStorage.getItem('crtMode'); if (v && PRESETS[v]) el.value = v; } catch (e) {}
    el.addEventListener('change', () => { try { localStorage.setItem('crtMode', el.value); } catch (e) {} });
    for (const id of ['crtVib', 'crtCon', 'crtBlur', 'crtRf']) { const s = $(id); if (!s) continue;
      try { const v = localStorage.getItem(id); if (v !== null) s.value = v; } catch (e) {}
      s.addEventListener('input', () => { try { localStorage.setItem(id, s.value); } catch (e) {} }); }
    if (!document.getElementById('crtCss')) {
      const s = document.createElement('style'); s.id = 'crtCss';
      s.textContent = '.crtHide{filter:opacity(0)!important}#fpsHud.crtBg{background:transparent!important}';
      document.head.appendChild(s);
    }
    if (typeof POSTFX === 'undefined' || !POSTFX.add) return;
    make();
    const tIn = {};
    Object.defineProperty(tIn, 'value', {get: () => (C.rt ? C.rt[2].texture : null), set: v => { if (v && st.o) prep(renderer, v, st.o); }});
    C.fin.uniforms.tIn = tIn;
    let last = null;
    POSTFX.add({name: 'crt', material: C.fin,
      active: () => { const m = mode(), on = !!PRESETS[m]; if (!on && tagged.size) untagAll(); return on; },
      update: size => {
        const t0 = performance.now(), m = mode(), p = PRESETS[m];
        const key = m + ':' + ['crtVib', 'crtCon', 'crtBlur', 'crtRf'].map(i => { const e = $(i); return e ? e.value : 0; }).join(',');
        if (key !== last) { setPreset(p); last = key; }
        const W = size.x, H = size.y, vh = Math.min(768, H), vw = Math.max(1, Math.round(vh * W / H));
        const ov = compose(vw, vh);
        st.o = {vw, vh, ds: vh < H ? [0.25 / vw, 0.25 / vh] : [0, 0], ov, seconds: ((performance.now() - T0) / 1000) % WRAP};
        maskTex(W, H, 240 * MASKS[p.mask][0] / H);   // one mask period per game line
        st.ms = performance.now() - t0;
      }});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  return {PRESETS, MASKS, setPreset, prep, maskTex, get fin() { make(); return C.fin; }, st, compose};
})();
