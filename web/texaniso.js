// Anisotropic filtering option (NOT THE GAME; user 2026-11-02 "also add vsync and anisotropic filtering to options").
// F10 > Picture "anisotropic filtering", select #texAniso: off / 2x / 4x / 8x / 16x, saved as localStorage texAniso; the
// levels above the GPU's renderer.capabilities.getMaxAnisotropy() are removed. Live: every 500 ms the scene's textures
// are given the level (a texture re-uploads once when its level changes; three.js sets TEXTURE_MAX_ANISOTROPY_EXT then).
// Which textures: only those already smooth-filtered (magFilter Linear and a linear minFilter). The game's own look is
// point-sampled with no mipmaps (rooms, also the 4x ESRGAN atlas: catalog_view.js; actors, sprites, effects: NearestFilter),
// and anisotropy is not a filter of its own: on Windows (ANGLE on D3D11) any level above 1 makes the sampler
// D3D11_FILTER_ANISOTROPIC, which filters linearly, so a NearestFilter texture comes out blurred - measured, see
// TEXANISO.all. Those keep exactly the game's sampling. A mipmapped atlas is not an option either: the room alpha is a
// code (0 cut-out / 128 STP / 255 opaque, catalog_view.js 0.25..0.75 band), which averaging would break.
// TEXANISO.all = true (console): every texture with image data takes the level, for that measurement only.
(function () {
  const A = window.TEXANISO = {lvl: 1, max: 1, all: false, n: 0, t: 0};
  const F = THREE;
  const NEAR = new Set([F.NearestFilter, F.NearestMipmapNearestFilter, F.NearestMipmapLinearFilter]);
  const smooth = t => A.all || (t.magFilter === F.LinearFilter && !NEAR.has(t.minFilter));
  const hasImg = t => { const i = t.image; return !!i && (!!i.data || (typeof HTMLElement !== 'undefined' && i instanceof HTMLElement) ||
    (typeof ImageBitmap !== 'undefined' && i instanceof ImageBitmap) || (typeof OffscreenCanvas !== 'undefined' && i instanceof OffscreenCanvas)); };
  function texOf(m, out) {
    for (const k in m) { const v = m[k]; if (v && v.isTexture) out.add(v); }
    if (m.uniforms) for (const k in m.uniforms) { const v = m.uniforms[k] && m.uniforms[k].value; if (v && v.isTexture) out.add(v); }
  }
  function apply() {
    if (typeof scene === 'undefined') return;
    const t0 = performance.now(), T = new Set();
    scene.traverse(o => { const M = o.material; if (!M) return; if (Array.isArray(M)) for (const m of M) texOf(m, T); else texOf(M, T); });
    let n = 0;
    for (const t of T) {
      if (t.isCubeTexture || t.isDepthTexture || t.isCompressedTexture || !hasImg(t)) continue;   // render targets have no image data
      const want = smooth(t) ? A.lvl : 1;
      if (want > 1) n++;
      if ((t.anisotropy || 1) !== want) { t.anisotropy = want; t.needsUpdate = true; }
    }
    A.n = n; A.t = performance.now() - t0;
  }
  function set(v) {
    A.lvl = Math.max(1, Math.min(+v || 1, A.max));
    try { localStorage.setItem('texAniso', String(A.lvl)); } catch (e) {}
    apply();
  }
  function init() {
    try { A.max = Math.max(1, renderer.capabilities.getMaxAnisotropy() | 0); } catch (e) { A.max = 1; }
    let v = 1; try { v = +localStorage.getItem('texAniso') || 1; } catch (e) {}
    const s = document.getElementById('texAniso');
    if (s) {
      for (const o of [...s.options]) if (+o.value > A.max) o.remove();
      if (![...s.options].some(o => +o.value === v)) v = 1;
      s.value = String(v);
      s.addEventListener('change', () => set(s.value));
    }
    set(v);
    setInterval(apply, 500);
  }
  Object.assign(A, {apply, set});
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', init); else init();
})();
