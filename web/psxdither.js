// The game's GPU dithering (checkbox "GPU dithering", viewer and game mode; default off, as an extra effect).
//
// Where the game turns it on: TITLE.BIN calls GsInitGraph(320, 240, 4, 1, 0) (file offset 0x530: addiu a3,zero,1, the
// dith argument). libgs (GS_001_OBJ_74 8002CE40, sb s0 at 8002CEC0) keeps it in the DRAWENV's dtd byte 0x800661B6, and
// every PutDrawEnv after that sends a DR_ENV whose E1 word has bit 9 set. The main program's own GsInitGraph (80010CF4)
// and DEBUG.BIN pass 0, and nothing else writes the byte (tools/vm/storescan.js over RAM and all disc modules), so a game
// started from the title dithers to the end. Measured in the VM (tools/vm/dither.js, 30 frames each in 0/0, 2/5, 7/0,
// 12/2): every room and actor polygon is drawn under E1 bit 9 (the DR_ENV at 0x800661BC); the HUD sends E1 0x018 first,
// so its raw rectangles and bars are not dithered; the fade fill is a rectangle (never dithered). The recomp's GPU does
// not dither at all (psxrecomp gpu_gl_renderer.c), so its captures cannot be used to check this.
//
// The PSX GPU (GP0 E1h bit 9) dithers Gouraud-shaded and texture-blended polygons and shaded lines, never flat
// untextured or raw-textured ones or rectangles: the colour after shading and texture modulation, in 8 bits, plus the
// matrix entry at (VRAM y & 3, x & 3), clamped to 0..255, then >> 3 into the 15-bit frame buffer, before any
// semi-transparent blend. Here the same sum runs at the end of the fragment shader of every built-in material (the
// dithering_fragment chunk), on game pixels: the 320 x 240 picture scaled to the drawing buffer's height and centred, as
// fps.js places the game's frame. Only materials with a texture or vertex colours dither (a plain-colour material is
// a flat untextured prim: the game's fills and the viewer's markers and lines); labels and frame copies set the define
// PSX_NODITHER.
const PSXD = new Float32Array(4);   // on, scale (buffer pixels per game pixel), x of game pixel 0, buffer height
(function psxDitherInstall() {
  const C = THREE.ShaderChunk, L = THREE.ShaderLib;
  C.dithering_pars_fragment += '\nuniform vec4 psxD;\n';
  C.dithering_fragment += [
    '',
    '#if !defined(PSX_NODITHER) && (defined(USE_MAP) || defined(USE_COLOR))',
    'if (psxD.x > 0.5) {',
    '  vec2 q = floor(vec2(gl_FragCoord.x - psxD.z, psxD.w - gl_FragCoord.y) / psxD.y);',
    '  vec2 m = q - 4.0 * floor(q / 4.0);',
    '  vec4 r = m.y < 0.5 ? vec4(-4.0, 0.0, -3.0, 1.0) : m.y < 1.5 ? vec4(2.0, -2.0, 3.0, -1.0) : m.y < 2.5 ? vec4(-3.0, 1.0, -4.0, 0.0) : vec4(3.0, -1.0, 2.0, -2.0);',
    '  float d = m.x < 0.5 ? r.x : m.x < 1.5 ? r.y : m.x < 2.5 ? r.z : r.w;',
    '  gl_FragColor.rgb = floor(clamp(floor(gl_FragColor.rgb * 255.0 + 0.5) + d, 0.0, 255.0) / 8.0) * 8.0 / 255.0;',
    '}',
    '#endif',
    ''].join('\n');
  // sprites (the game's boards) have no dithering chunk in r128: add both
  const sp = L.sprite.fragmentShader;
  if (sp.indexOf('#include <fog_pars_fragment>') >= 0 && sp.lastIndexOf('#include <fog_fragment>') >= 0) {
    const i = sp.lastIndexOf('#include <fog_fragment>');
    L.sprite.fragmentShader = (sp.slice(0, i) + '#include <fog_fragment>\n#include <dithering_fragment>' + sp.slice(i + '#include <fog_fragment>'.length))
      .replace('#include <fog_pars_fragment>', '#include <fog_pars_fragment>\n#include <dithering_pars_fragment>');
  }
  // one shared value: UniformsUtils.clone keeps a typed array by reference, so every material reads PSXD
  for (const k of ['basic', 'lambert', 'phong', 'standard', 'physical', 'toon', 'matcap', 'sprite']) if (L[k]) L[k].uniforms.psxD = {value: PSXD};
})();
// the checkbox and the scale are remembered per browser (a convenience only)
try {
  const cb = document.getElementById('psxDither'), sc = document.getElementById('psxDitherScale');
  if (cb) { cb.checked = localStorage.getItem('psxDither') === '1'; cb.addEventListener('change', () => { try { localStorage.setItem('psxDither', cb.checked ? '1' : '0'); } catch (e) {} }); }
  if (sc) {
    const v = localStorage.getItem('psxDitherScale');
    if (v !== null && [...sc.options].some(o => o.value === v)) sc.value = v;
    sc.addEventListener('change', () => { try { localStorage.setItem('psxDitherScale', sc.value); } catch (e) {} });
  }
} catch (e) {}
// a material that never dithers (labels, frame copies)
function psxNoDither(m) { m.defines = Object.assign(m.defines || {}, {PSX_NODITHER: ''}); return m; }
// per frame, before the draw: the switch and the dither grid of the drawing buffer. Scale 1 = one cell per game pixel
// (the game); 0 = one per screen pixel; other values multiply the game pixel (not the game). The grid starts at the game
// picture's top-left corner whatever the scale.
function psxDitherFrame() {
  const cb = psxDitherFrame.cb || (psxDitherFrame.cb = document.getElementById('psxDither'));
  const sc = psxDitherFrame.sc || (psxDitherFrame.sc = document.getElementById('psxDitherScale'));
  const on = !!(cb && cb.checked);
  PSXD[0] = on ? 1 : 0;
  if (!on) return;
  const s = renderer.getDrawingBufferSize(psxDitherFrame.v || (psxDitherFrame.v = new THREE.Vector2()));
  const k = s.y / 240, m = sc ? +sc.value : 1;
  PSXD[1] = m > 0 ? k * m : 1; PSXD[2] = s.x / 2 - 160 * k; PSXD[3] = s.y;
}
