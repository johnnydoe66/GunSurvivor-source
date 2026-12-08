// NOT THE GAME: anti-aliasing options for the 3D picture (user 2026-12-01: "Add antialiasing options for geometry in the
// F 10 settings"). The canvas always has the browser's 4x MSAA (viewer.js antialias: true; measured gl.SAMPLES 4, the
// card allows 8): it smooths polygon edges but nothing inside a face, and it cannot be changed without a new context.
// Two options on top:
//  - supersampling (#aaSS, off / 1.5x / 2x): the picture is drawn at that many times the pixels per side and the screen
//    shows it scaled down (viewer.js resize multiplies the pixel ratio; 2x = 4 samples per pixel, every edge incl.
//    cut-out texture edges and thin sub-pixel geometry, at 4x the fill cost). Ignored while FSR is on (FSR draws smaller).
//  - FXAA (#aaFxaa): one full-screen pass (Lottes' FXAA, console variant) before the colour grade (postfx.js), blends
//    along luma edges the MSAA left: cut-out texture edges, alpha-tested foliage and fences, shading steps. Cheap; softens
//    high-contrast texel edges a little too.
// Saved per browser (localStorage aaSS / aaFxaa). Off and off = the picture exactly as before.
(function () {
  const $ = id => document.getElementById(id);
  window.aaScale = () => { const s = $('aaSS'), v = s ? +s.value : 1; return v > 1 && v <= 4 ? v : 1; };
  addEventListener('DOMContentLoaded', () => {
    const s = $('aaSS'), f = $('aaFxaa');
    try { const v = localStorage.getItem('aaSS'); if (s && v && [...s.options].some(o => o.value === v)) s.value = v; } catch (e) {}
    try { const v = localStorage.getItem('aaFxaa'); if (f && v !== null) f.checked = v === '1'; } catch (e) {}
    if (s) s.addEventListener('change', () => { try { localStorage.setItem('aaSS', s.value); } catch (e) {} if (typeof resize === 'function') resize(); });
    if (f) f.addEventListener('change', () => { try { localStorage.setItem('aaFxaa', f.checked ? '1' : '0'); } catch (e) {} });
    if (typeof resize === 'function') resize();
  });
  if (typeof POSTFX === 'undefined') return;
  const fxaa = new THREE.ShaderMaterial({uniforms: {tIn: {value: null}, res: {value: new THREE.Vector2(1, 1)}},
    depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 u; void main() { u = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: [
      'uniform sampler2D tIn; uniform vec2 res; varying vec2 u;',
      'void main() {',
      '  vec2 p = 1.0 / res; const vec3 L = vec3(0.299, 0.587, 0.114);',
      '  vec3 cM = texture2D(tIn, u).rgb;',
      '  float lNW = dot(texture2D(tIn, u + vec2(-1.0, -1.0) * p).rgb, L), lNE = dot(texture2D(tIn, u + vec2(1.0, -1.0) * p).rgb, L);',
      '  float lSW = dot(texture2D(tIn, u + vec2(-1.0, 1.0) * p).rgb, L), lSE = dot(texture2D(tIn, u + vec2(1.0, 1.0) * p).rgb, L);',
      '  float lM = dot(cM, L);',
      '  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE))), lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));',
      '  if (lMax - lMin < max(0.0312, lMax * 0.125)) { gl_FragColor = vec4(cM, 1.0); return; }   // no edge: untouched',
      '  vec2 d = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));',
      '  float red = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);',
      '  d = clamp(d / (min(abs(d.x), abs(d.y)) + red), -8.0, 8.0) * p;',
      '  vec3 A = 0.5 * (texture2D(tIn, u + d * (1.0 / 3.0 - 0.5)).rgb + texture2D(tIn, u + d * (2.0 / 3.0 - 0.5)).rgb);',
      '  vec3 B = A * 0.5 + 0.25 * (texture2D(tIn, u - d * 0.5).rgb + texture2D(tIn, u + d * 0.5).rgb);',
      '  float lB = dot(B, L);',
      '  gl_FragColor = vec4((lB < lMin || lB > lMax) ? A : B, 1.0);',
      '}'].join('\n')});
  // first in the list: the edges are found on the picture as drawn, before the grade / CA move them
  POSTFX.passes.unshift({name: 'fxaa', material: fxaa, active: () => { const f = $('aaFxaa'); return !!(f && f.checked); }});
})();
