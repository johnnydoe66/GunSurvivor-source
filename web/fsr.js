// FSR 1 upscaler (NOT THE GAME; user 2026-11-24: "Can we add FSR, Xess, DLSS?" -> "ok, FSR1 for now"). DLSS / XeSS need
// native DX12 / Vulkan SDKs and cannot run in a WebGL page; FSR 1 is AMD's open spatial upscaler (FidelityFX FSR 1.0,
// MIT): EASU (edge-adaptive spatial upsampling, 12 taps round the 2x2 quad, lanczos-like lobe stretched along the local
// gradient, clamped to the quad's min / max against ringing) then RCAS (robust contrast-adaptive sharpening, 5 taps,
// lobe limited so it never rings past the neighbours). Ported here from ffx_fsr1.h's FsrEasuF / FsrRcasF formulas
// (texelFetch taps, fp32; the noise-detect option of RCAS left out).
//
// How it plugs in: options upscaler (off / fsr1), fsrScale (render scale) and fsrSharp (0..100), F10 > Picture.
// With it on, viewer.js resize() renders the 3D frame at output x scale (the output = the "resolution" option, or the
// window at the screen's density), every pass of the frame (AO, blur, fills, postfx, CRT) runs at that size as before,
// and fsrPass() (end of the render loop) takes the finished frame (the canvas has preserveDrawingBuffer) into a second
// WebGL2 canvas at the output size: EASU -> texture, RCAS -> screen. The game canvas stays where it was, on top and
// invisible (opacity 0), so pointer lock, clicks and every getBoundingClientRect user see no change; the HUD and the
// DOM overlays are drawn at full resolution as before (they are not part of the frame). Off = no second canvas, no
// cost, the frame exactly as before.
var FSR = {cv: null, gl: null, ok: null, ms: 0, inW: 0, inH: 0, outW: 0, outH: 0};
(function () {
  const $ = id => document.getElementById(id);
  const SCALES = [['0.77', 'Ultra Quality (77%)'], ['0.67', 'Quality (67%)'], ['0.59', 'Balanced (59%)'], ['0.5', 'Performance (50%)']];
  function addUi() {
    const vr = $('viewRes'); if (!vr || $('upscaler')) return;
    const at = vr.closest('label') || vr;
    const mk = (html) => { const s = document.createElement('span'); s.innerHTML = html; return s.firstChild; };
    const tip = 'NOT THE GAME (user 2026-11-24): AMD FSR 1 (EASU upscale + RCAS sharpen). The 3D picture is drawn at the render scale of the resolution and upscaled to it.';
    const l1 = mk(`<label title="${tip}"> upscaler <select id="upscaler"><option value="off">off</option><option value="fsr1">FSR 1</option></select></label>`);
    const l2 = mk(`<label title="${tip} Lower = faster, softer."> FSR render scale <select id="fsrScale">${SCALES.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>`);
    const l3 = mk(`<label title="${tip} RCAS sharpening: 0 = none, 100 = the most (0 stops)."> FSR sharpness <input id="fsrSharp" type="range" min="0" max="100" step="1" value="80"></label>`);
    at.after(l1, l2, l3);
    for (const [id, def] of [['upscaler', 'off'], ['fsrScale', '0.67'], ['fsrSharp', '80']]) {
      const el = $(id);
      try { const v = localStorage.getItem(id); if (v !== null && (el.tagName !== 'SELECT' || [...el.options].some(o => o.value === v))) el.value = v; else el.value = def; } catch (e) { el.value = def; }
      const save = () => { try { localStorage.setItem(id, el.value); } catch (e) {} if (id !== 'fsrSharp' && typeof resize === 'function') resize(); };
      el.addEventListener('change', save); el.addEventListener('input', save);
    }
    if (typeof resize === 'function') resize();
  }
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', addUi); else addUi();

  FSR.on = () => { const u = $('upscaler'); return !!(u && u.value === 'fsr1' && FSR.ok !== false); };
  FSR.scale = () => { const s = $('fsrScale'), k = s ? +s.value : 0.67; return k > 0.2 && k <= 1 ? k : 0.67; };

  const VS = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;
  // EASU: one output pixel from the 12 input texels round it (ffx_fsr1.h FsrEasuF)
  const EASU = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D tIn; uniform vec2 inSize, outSize; out vec4 o;
vec3 T(ivec2 q) { return texelFetch(tIn, clamp(q, ivec2(0), ivec2(inSize) - 1), 0).rgb; }
float L(vec3 c) { return c.g + 0.5 * (c.r + c.b); }
void setF(inout vec2 dir, inout float len, float w, float lA, float lB, float lC, float lD, float lE) {
  float lenX = max(abs(lD - lC), abs(lC - lB)), dirX = lD - lB;
  dir.x += dirX * w; lenX = lenX > 0.0 ? clamp(abs(dirX) / lenX, 0.0, 1.0) : 0.0; len += lenX * lenX * w;
  float lenY = max(abs(lE - lC), abs(lC - lA)), dirY = lE - lA;
  dir.y += dirY * w; lenY = lenY > 0.0 ? clamp(abs(dirY) / lenY, 0.0, 1.0) : 0.0; len += lenY * lenY * w;
}
void tap(inout vec3 aC, inout float aW, vec2 off, vec2 dir, vec2 len2, float lob, float clp, vec3 c) {
  vec2 v = vec2(dot(off, dir), dot(off, vec2(-dir.y, dir.x))) * len2;
  float d2 = min(dot(v, v), clp), wB = 0.4 * d2 - 1.0, wA = lob * d2 - 1.0;
  wB *= wB; wA *= wA; wB = 1.5625 * wB - 0.5625;
  float w = wB * wA; aW += w; aC += w * c;
}
void main() {
  vec2 op = vec2(gl_FragCoord.x, outSize.y - gl_FragCoord.y);          // output pixel centre, y down (top row first)
  vec2 pp = op * (inSize / outSize) - 0.5;                              // input texel space, centres on integers
  vec2 fp = floor(pp); pp -= fp;
  ivec2 f0 = ivec2(fp);                                                 // the canvas upload has its top row at texel row 0
  #define S(x, y) T(f0 + ivec2(x, y))
  vec3 b = S(0, -1), c = S(1, -1), e = S(-1, 0), f = S(0, 0), g = S(1, 0), h = S(2, 0),
       i = S(-1, 1), j = S(0, 1), k = S(1, 1), l = S(2, 1), n = S(0, 2), oo = S(1, 2);
  float bL = L(b), cL = L(c), eL = L(e), fL = L(f), gL = L(g), hL = L(h), iL = L(i), jL = L(j), kL = L(k), lL = L(l), nL = L(n), oL = L(oo);
  vec2 dir = vec2(0.0); float len = 0.0;
  setF(dir, len, (1.0 - pp.x) * (1.0 - pp.y), bL, eL, fL, gL, jL);
  setF(dir, len, pp.x * (1.0 - pp.y), cL, fL, gL, hL, kL);
  setF(dir, len, (1.0 - pp.x) * pp.y, fL, iL, jL, kL, nL);
  setF(dir, len, pp.x * pp.y, gL, jL, kL, lL, oL);
  float dirR = dot(dir, dir); bool zro = dirR < 1.0 / 32768.0;
  dirR = zro ? 1.0 : inversesqrt(dirR); dir = zro ? vec2(1.0, 0.0) : dir * dirR;
  len = len * 0.5; len *= len;
  float stretch = dot(dir, dir) / max(abs(dir.x), abs(dir.y));
  vec2 len2 = vec2(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
  float lob = 0.5 + ((1.0 / 4.0 - 0.04) - 0.5) * len, clp = 1.0 / lob;
  vec3 aC = vec3(0.0); float aW = 0.0;
  tap(aC, aW, vec2( 0.0, -1.0) - pp, dir, len2, lob, clp, b);
  tap(aC, aW, vec2( 1.0, -1.0) - pp, dir, len2, lob, clp, c);
  tap(aC, aW, vec2(-1.0,  1.0) - pp, dir, len2, lob, clp, i);
  tap(aC, aW, vec2( 0.0,  1.0) - pp, dir, len2, lob, clp, j);
  tap(aC, aW, vec2( 0.0,  0.0) - pp, dir, len2, lob, clp, f);
  tap(aC, aW, vec2(-1.0,  0.0) - pp, dir, len2, lob, clp, e);
  tap(aC, aW, vec2( 1.0,  1.0) - pp, dir, len2, lob, clp, k);
  tap(aC, aW, vec2( 2.0,  1.0) - pp, dir, len2, lob, clp, l);
  tap(aC, aW, vec2( 2.0,  0.0) - pp, dir, len2, lob, clp, h);
  tap(aC, aW, vec2( 1.0,  0.0) - pp, dir, len2, lob, clp, g);
  tap(aC, aW, vec2( 1.0,  2.0) - pp, dir, len2, lob, clp, oo);
  tap(aC, aW, vec2( 0.0,  2.0) - pp, dir, len2, lob, clp, n);
  vec3 mn = min(min(f, g), min(j, k)), mx = max(max(f, g), max(j, k));
  o = vec4(min(mx, max(mn, aC / aW)), 1.0);
}`;
  // RCAS: sharpen the upscaled picture (ffx_fsr1.h FsrRcasF, no noise detect)
  const RCAS = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D tIn; uniform vec2 outSize; uniform float sharp; out vec4 o;
vec3 T(ivec2 q) { return texelFetch(tIn, clamp(q, ivec2(0), ivec2(outSize) - 1), 0).rgb; }
void main() {
  ivec2 q = ivec2(gl_FragCoord.xy);
  vec3 b = T(q + ivec2(0, 1)), d = T(q + ivec2(-1, 0)), e = T(q), f = T(q + ivec2(1, 0)), h = T(q + ivec2(0, -1));
  vec3 mn4 = min(min(b, d), min(f, h)), mx4 = max(max(b, d), max(f, h));
  vec3 hitMin = min(mn4, e) / (4.0 * mx4 + 1e-5);
  vec3 hitMax = (1.0 - max(mx4, e)) / (4.0 * mn4 - 4.0 - 1e-5);
  vec3 lobeRGB = max(-hitMin, hitMax);
  float lobe = max(-(0.25 - 1.0 / 16.0), min(max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b)), 0.0)) * sharp;
  o = vec4(clamp((lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0), 0.0, 1.0), 1.0);
}`;

  let P = null;
  function init() {
    const cv = document.createElement('canvas'); cv.id = 'fsrOut';
    cv.style.cssText = 'position:absolute;pointer-events:none';
    const gl = cv.getContext('webgl2', {antialias: false, alpha: false, depth: false, stencil: false, preserveDrawingBuffer: true});
    if (!gl) { FSR.ok = false; console.warn('FSR 1: no WebGL2'); return false; }
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const prog = fs => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
      gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; };
    try { P = {easu: prog(EASU), rcas: prog(RCAS)}; } catch (e) { FSR.ok = false; console.warn('FSR 1 shader:', e.message); return false; }
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const tex = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      return t; };
    P.src = tex(); P.mid = tex(); P.fb = gl.createFramebuffer(); P.midW = 0; P.midH = 0;
    P.U = {};
    for (const n of ['easu', 'rcas']) for (const u of ['tIn', 'inSize', 'outSize', 'sharp']) P.U[n + u] = gl.getUniformLocation(P[n], u);
    cv.addEventListener('webglcontextlost', e => { e.preventDefault(); FSR.ok = false; FSR.lost = true; });
    FSR.cv = cv; FSR.gl = gl; FSR.ok = true;
    return true;
  }

  // viewer.js resize(): place the output canvas over the picture rect at w x h device pixels, or hide it
  FSR.place = (r, w, h) => {
    if (!FSR.on() || !(w > 0 && h > 0)) { if (FSR.cv) FSR.cv.style.display = 'none'; renderer.domElement.style.opacity = ''; return; }
    if (!FSR.cv && !init()) return;
    const cv = FSR.cv, base = renderer.domElement;
    if (cv.parentNode !== base.parentNode || cv.nextSibling !== base) base.parentNode.insertBefore(cv, base);   // just under the game canvas
    if (cv.width !== w) cv.width = w; if (cv.height !== h) cv.height = h;
    Object.assign(cv.style, {display: '', left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px', zIndex: base.style.zIndex || ''});
    FSR.outW = w; FSR.outH = h;
  };

  // once a render frame, after postFxPass (viewer.js)
  window.fsrPass = function () {
    const base = renderer.domElement;
    if (!FSR.on() || !FSR.cv || FSR.cv.style.display === 'none') { if (base.style.opacity === '0') base.style.opacity = ''; return; }
    const t0 = performance.now(), gl = FSR.gl, W = FSR.outW, H = FSR.outH, iw = base.width, ih = base.height;
    if (!(iw > 0 && ih > 0 && W > 0 && H > 0)) return;
    FSR.inW = iw; FSR.inH = ih;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, P.src);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, base);   // the finished frame (preserveDrawingBuffer)
    if (P.midW !== W || P.midH !== H) { gl.bindTexture(gl.TEXTURE_2D, P.mid); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, P.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, P.mid, 0); P.midW = W; P.midH = H; }
    // EASU: input -> mid (output size). A canvas uploaded with no flip has its top row at texel row 0, so EASU reads
    // input rows y-down; it writes bottom-up GL rows (op.y = H - fragCoord.y), as the screen shows them.
    gl.bindFramebuffer(gl.FRAMEBUFFER, P.fb); gl.viewport(0, 0, W, H);
    gl.useProgram(P.easu); gl.bindTexture(gl.TEXTURE_2D, P.src);
    gl.uniform1i(P.U.easutIn, 0); gl.uniform2f(P.U.easuinSize, iw, ih); gl.uniform2f(P.U.easuoutSize, W, H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // RCAS: mid -> screen
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
    gl.useProgram(P.rcas); gl.bindTexture(gl.TEXTURE_2D, P.mid);
    const s = $('fsrSharp'), v = s ? +s.value : 80;
    gl.uniform1i(P.U.rcastIn, 0); gl.uniform2f(P.U.rcasoutSize, W, H); gl.uniform1f(P.U.rcassharp, v > 0 ? Math.pow(2, -(100 - v) / 50) : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (base.style.opacity !== '0') base.style.opacity = '0';
    FSR.ms = performance.now() - t0;
  };
  // capture.js: the picture as shown
  window.fsrOut = () => (FSR.on() && FSR.cv && FSR.cv.style.display !== 'none' && FSR.inW ? FSR.cv : null);
})();
