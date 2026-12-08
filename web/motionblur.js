// Motion blur (NOT THE GAME; checkbox "motion blur" + intensity slider, viewer and game mode; user 2026-10-11: "add a
// framebuffer motion blur effect as a separate option with intensity slider").
//
// A frame-buffer blur, the way PS2-era games did it: each picture is drawn over a fading copy of the last ones, so
// anything that moves leaves a short trail and anything still is unchanged. It runs on the finished 3D picture, after
// the scene draw and before the game's fills (fps.js fpsFillPass: fades, the death feedback, the 15-bit pass), so a fade
// keeps the game's timing and the HUD / crosshair (2D overlays) stay sharp.
//
// The history is kept in a half-float target, not copied back from the 8-bit canvas: an 8-bit feedback rounds a dim
// trail to itself (5 x 0.9 = 4.5 -> 5) and it never fades. The share kept is set per 60th of a second (the slider: 100%
// keeps 0.9) and raised to the frame time, so the trail lasts as long at any frame rate. A gap over 0.25 s (a room
// load, a hidden pane) or a new buffer size starts the history again.
const MBLUR = {max: 0.9, gap: 0.25, last: 0, ok: false};
// the checkbox and the intensity are remembered per browser (a convenience only). Off by default (user, 2026-10-12:
// "disable motion blur by default ... level loading and the movement has frame buffer doubling effects"); the key is
// 'mblurOn', so the old 'mblur' (stored on while it was the default) no longer turns it back on
try {
  const cb = document.getElementById('mblur'), sl = document.getElementById('mblurAmt'), lb = document.getElementById('mblurVal');
  if (cb) { const v = localStorage.getItem('mblurOn'); cb.checked = v === '1'; cb.addEventListener('change', () => { try { localStorage.setItem('mblurOn', cb.checked ? '1' : '0'); } catch (e) {} }); }
  if (sl) {
    const v = localStorage.getItem('mblurAmt'); if (v !== null && v >= 0 && v <= 100) sl.value = v;
    const show = () => { if (lb) lb.textContent = sl.value; };
    show();
    sl.addEventListener('input', () => { show(); try { localStorage.setItem('mblurAmt', sl.value); } catch (e) {} });
  }
} catch (e) {}
// once a render frame, right after renderer.render(scene, camera) (viewer.js)
function mblurPass() {
  const cb = mblurPass.cb || (mblurPass.cb = document.getElementById('mblur'));
  const sl = mblurPass.sl || (mblurPass.sl = document.getElementById('mblurAmt'));
  const now = performance.now() / 1000, dt = now - MBLUR.last; MBLUR.last = now;
  const amt = sl ? Math.max(0, Math.min(100, +sl.value)) / 100 : 0;
  if (!cb || !cb.checked || !(amt > 0)) { MBLUR.ok = false; return; }
  const size = renderer.getDrawingBufferSize(mblurPass.v || (mblurPass.v = new THREE.Vector2()));
  if (!(size.x > 0 && size.y > 0)) return;
  const B = MBLUR;
  if (!B.cur || B.cur.image.width !== size.x || B.cur.image.height !== size.y) {
    if (B.cur) { B.cur.dispose(); B.h[0].dispose(); B.h[1].dispose(); }
    B.cur = new THREE.DataTexture(new Uint8Array(size.x * size.y * 3), size.x, size.y, THREE.RGBFormat);
    B.cur.minFilter = B.cur.magFilter = THREE.NearestFilter; B.cur.unpackAlignment = 1; B.cur.needsUpdate = true;
    const o = {type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, stencilBuffer: false};
    B.h = [new THREE.WebGLRenderTarget(size.x, size.y, o), new THREE.WebGLRenderTarget(size.x, size.y, o)];
    B.ok = false;
  }
  if (!B.mix) {
    const vs = 'varying vec2 u; void main() { u = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
    B.mix = new THREE.ShaderMaterial({uniforms: {cur: {value: null}, prev: {value: null}, a: {value: 0}}, depthTest: false, depthWrite: false, vertexShader: vs,
      fragmentShader: 'uniform sampler2D cur, prev; uniform float a; varying vec2 u; void main() { gl_FragColor = vec4(mix(texture2D(cur, u).rgb, texture2D(prev, u).rgb, a), 1.0); }'});
    B.out = new THREE.ShaderMaterial({uniforms: {t: {value: null}}, depthTest: false, depthWrite: false, vertexShader: vs,
      fragmentShader: 'uniform sampler2D t; varying vec2 u; void main() { gl_FragColor = vec4(texture2D(t, u).rgb, 1.0); }'});
    B.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), B.mix); B.quad.frustumCulled = false;
    B.scene = new THREE.Scene(); B.scene.add(B.quad); B.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }
  const a = B.ok && dt > 0 && dt < B.gap ? Math.pow(B.max * amt, dt * 60) : 0;
  renderer.copyFramebufferToTexture(new THREE.Vector2(0, 0), B.cur);
  const prevRT = renderer.getRenderTarget(), ac = renderer.autoClear;
  renderer.autoClear = false;
  B.quad.material = B.mix; B.mix.uniforms.cur.value = B.cur; B.mix.uniforms.prev.value = B.h[0].texture; B.mix.uniforms.a.value = a;
  renderer.setRenderTarget(B.h[1]); renderer.render(B.scene, B.cam);
  renderer.setRenderTarget(prevRT);
  B.quad.material = B.out; B.out.uniforms.t.value = B.h[1].texture;
  renderer.render(B.scene, B.cam);
  renderer.autoClear = ac;
  B.h.reverse(); B.ok = true;
}
