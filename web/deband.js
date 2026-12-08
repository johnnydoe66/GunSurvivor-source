// NOT THE GAME (option texDeband "smooth texture gradients", default OFF since 2026-12-01; user 2026-11-30: "can you create reduced
// color banding filter or shader to make the harsh color transitions more refined and hd looking?").
// The game's textures are 5 bits per channel (32 levels) and magnified texels show as big blocks with hard steps.
// Shader: catalog_view.js SEAM_BLEND map_fragment (WebGL2), never across a 256-texel atlas tile, cut-outs left out.
// v1 (bilateral 4x4) and v2 (soft bilateral 6x6) smoothed by AVERAGING: the user rejected the look ("I don't want it to
// look like smeared blurred texture with occasional sharp spots", 19B floor, 2026-12-01). v1 also decided per texel
// (compared with the one texel the pixel sat on) -> blotches on the texel grid.
// v4 modes (texDebandMode), none of them a blur:
//  1 = 2x2 sub-pixels (user: "split each pixel in four parts, taking surrounding pixel colors to average the new 4
//      subpixels"): each quarter of a texel = 9/16 itself + 3/16 + 3/16 + 1/16 of the neighbours towards its corner;
//      a neighbour more than 2..6 levels away (strength) is an edge and is left out; where both side neighbours agree
//      and differ from the texel (a diagonal edge) the quarter takes their colour (Scale2x rule, soft). Flat inside a
//      quarter, so it reads as twice the texture resolution, not as blur.
//  0 = step smoothing (dequantize): each pixel moves at most 0.5..1 level (strength) toward its 6x6 tent average. The
//      5-bit rounding error is at most half a level, so one-level bands become ramps while any detail of 2+ levels keeps
//      its edge.
//  2 = both. Default 1.
//  v5 (user 2026-12-01: "any other subpixel modes that can give sharp bicubic look but way less pixelation as if there are
//  more pixels packed into textures?", "in other words, high texel density shader or filter"):
//  3 = sharp bicubic: Catmull-Rom over the 4x4 texels, only those alike the nearest texel (2..6 levels by strength), result
//      clamped to the nearest 2x2 alike texels' range: smooth gradients, edges stay hard, no ringing halo.
//  4 = 4x4 bicubic sub-pixels: the same curve sampled at the centre of a 4x4 grid inside each texel, so a texel shows as
//      16 small flat pixels (texture density x4) instead of a smooth ramp.
// Plus +-0.5/255 screen noise so the result does not band again in the 8-bit frame. Off = the texel exactly as drawn.
const DB_U = {value: 0};          // on / off (default OFF since 2026-12-01, user: "turn the debanding mode off by default")
const DB_T = {value: 2.0 / 31};   // 2 levels of the 5-bit texture
const DB_S = {value: 0.5};        // strength 0..1 (slider 0..100)
const DB_M = {value: 1};          // mode (default 2x2 sub-pixels: user 2026-12-01 rejected smeared + sharp islands, which step smoothing leaves on the 19B floor)
(function () {
  if (typeof document === 'undefined') return;
  const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (x) {} return null; };
  const e = document.getElementById('texDeband');
  if (e) {
    const v = ls('texDebandOn'); if (v !== null) e.checked = v === '1';
    DB_U.value = e.checked ? 1 : 0;
    e.addEventListener('change', () => { DB_U.value = e.checked ? 1 : 0; ls('texDebandOn', e.checked ? '1' : '0'); });
  }
  const m = document.getElementById('texDebandMode');
  if (m) {
    const v = ls('texDebandMode'); if (v !== null) m.value = v;
    const set = () => { DB_M.value = +m.value; };
    set();
    m.addEventListener('change', () => { set(); ls('texDebandMode', m.value); });
  }
  const s = document.getElementById('texDebandStr'), sv = document.getElementById('texDebandStrVal');
  if (s) {
    const v = ls('texDebandStr'); if (v !== null) s.value = v;
    const set = () => { DB_S.value = Math.max(0, Math.min(100, +s.value)) / 100; if (sv) sv.textContent = s.value; };
    set();
    s.addEventListener('input', () => { set(); ls('texDebandStr', s.value); });
    s.addEventListener('change', set);
  }
})();
