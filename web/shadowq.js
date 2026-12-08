// NOT THE GAME: shadow map resolution and edge blur (options envShadowRes / envShadowBlur; user 2026-12-01: "I think we
// should have a few slider options to lower shadow resolution and apply blur on top of lowres shadows to hide the
// aliasing"). fps.js reads SHQ:
//  res  = factor on both shadow map sizes: actor maps (SH_RES 256) and prop cube maps (PSH_RES 512 a face; the moving
//         props' cubes half that). Steps x1/8, x1/4, x1/2, x1 (default, the old look), x2.
//  blur = the smallest edge blur, in map texels (default 1 = the old 0.004 rad). Above 1 the 13 blur taps are also turned
//         by a per-pixel angle so a wide blur reads as a soft edge, not as rings of copies.
// Changing either redraws the actor maps and rebuilds + re-bakes the prop shadow light map (applied on release).
// Actors' own (user 2026-12-01: "add actor shadow resolution slider", "and their shadow edge blur"): envShadowActorRes /
// envShadowActorBlur override res / blur for the actor maps only; the first step ("same") follows the two sliders
// above, so the default is the old look. Changing them redraws the actor maps only (the prop light map is not re-baked).
//  ares = factor on SH_RES 256: x1/8 .. x8 (2048);  ablur = edge blur in actor map texels 0.5 .. 4.
const SHQ = {res: 1, blur: 1, ares: 0, ablur: 0};
const SHQ_RES = [0.125, 0.25, 0.5, 1, 2];
const SHQ_ARES = [0, 0.125, 0.25, 0.5, 1, 2, 4, 8];   // 0 = same as envShadowRes
(function () {
  if (typeof document === 'undefined') return;
  const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (x) {} return null; };
  const r = document.getElementById('envShadowRes'), rv = document.getElementById('envShadowResVal');
  if (r) {
    const v = ls('envShadowRes'); if (v !== null) r.value = v;
    const show = () => { const f = SHQ_RES[+r.value] || 1; if (rv) rv.textContent = Math.round(256 * f) + ' / ' + Math.round(512 * f); };
    const set = () => { SHQ.res = SHQ_RES[+r.value] || 1; show(); };
    set();
    r.addEventListener('input', show);
    r.addEventListener('change', () => { set(); ls('envShadowRes', r.value); });
  }
  const b = document.getElementById('envShadowBlur'), bv = document.getElementById('envShadowBlurVal');
  if (b) {
    const v = ls('envShadowBlur'); if (v !== null) b.value = v;
    const show = () => { if (bv) bv.textContent = (+b.value / 100).toFixed(2); };
    const set = () => { SHQ.blur = Math.max(0.5, Math.min(4, +b.value / 100)); show(); };
    set();
    b.addEventListener('input', show);
    b.addEventListener('change', () => { set(); ls('envShadowBlur', b.value); aShow(); });
  }
  // actors only: 'same' shows what the shared slider gives them
  const ar = document.getElementById('envShadowActorRes'), arv = document.getElementById('envShadowActorResVal');
  const ab = document.getElementById('envShadowActorBlur'), abv = document.getElementById('envShadowActorBlurVal');
  function aShow() {
    if (ar && arv) { const f = SHQ_ARES[+ar.value] || 0; arv.textContent = f ? String(Math.round(256 * f)) : 'same (' + Math.round(256 * SHQ.res) + ')'; }
    if (ab && abv) { const v = +ab.value; abv.textContent = v < 50 ? 'same (' + SHQ.blur.toFixed(2) + ')' : (v / 100).toFixed(2); }
  }
  if (r) r.addEventListener('change', aShow);
  if (ar) {
    const v = ls('envShadowActorRes'); if (v !== null) ar.value = v;
    const set = () => { SHQ.ares = SHQ_ARES[+ar.value] || 0; aShow(); };
    set();
    ar.addEventListener('input', aShow);
    ar.addEventListener('change', () => { set(); ls('envShadowActorRes', ar.value); });
  }
  if (ab) {
    const v = ls('envShadowActorBlur'); if (v !== null) ab.value = v;
    const set = () => { const x = +ab.value; SHQ.ablur = x < 50 ? 0 : Math.min(4, x / 100); aShow(); };
    set();
    ab.addEventListener('input', aShow);
    ab.addEventListener('change', () => { set(); ls('envShadowActorBlur', ab.value); });
  }
  aShow();
})();
