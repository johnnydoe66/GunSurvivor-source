// NOT THE GAME (option windFx, user 2026-11-14: "can you add subtle foliage and grass animated shader", stage 5
// forest first): the Mountain Road's cut-out grass fringes, bushes and tree canopy sway in a light wind. The game draws
// them still. Which faces: mods/wind/stage5.json (tools/wind/label5.py), uv rectangles on the texture pages sorted by
// eye from the stage's 101 cut-out sprites (captures/wind/rects5.png); fences, logs, signs and bark strips stay still.
// How: catalog_view.js gives every room vertex a float attribute wnd (0 = still) via wndGeom(); the shared room vertex
// hook (otShader) moves a vertex sideways by wnd x a wind wave. The wave's phase comes from the vertex position, so
// two faces sharing a corner move it the same way (no cracks); grass and bushes have wnd 0 on their ground edge
// (the bottom of the sprite) and the full amount at the tip, the canopy moves more evenly. Minimal geometry: nothing
// is added, only the existing corners move. Viewer and game mode; off = exactly the game. Changing it reloads the
// room outside game mode (in game mode from the next room).
const WND = {t: {value: 0}, rules: null, re: null, ready: null,
  // sway at the tip in game units (a metre is about 1000): grass 5 cm, bush 3.5 cm, canopy 6 cm
  amp: {grass: 50, bush: 35, canopy: 60}};
// 7/1A9 (user 2026-11-16, the helicopter crash street: "ever so slightly moving foliage in the wind"): the tree crowns
// over the street are one canopy picture (tile 9, page 13 cx 432 cy 480 4bpp, uv 0..198) on 444 corners; they sway
// at a third less than stage 5's canopy. Sets are tried in order; a room uses the first set whose rooms match.
WND.sets = [{re: /^ROOM_7_1A9$/, rules: {'13_432_480_0': [{r: [0, 0, 199, 199], k: 'canopy'}]}, amp: {canopy: 40}}];
WND.ready = fetch('mods/wind/stage5.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : null).then(j => {
  if (!j) return;
  WND.rules = j.pages; WND.re = new RegExp(j.rooms);
  WND.sets.push({re: WND.re, rules: WND.rules, amp: WND.amp});
}).catch(() => {});
function wndOn() { const e = document.getElementById('windFx'); return e ? e.checked : true; }
// per corner of one material bucket: the sway weight (game units at the tip) or nothing when the bucket has no foliage
function wndGeom(id, A, cs, g) {
  const S = wndOn() && A && A.tiles && WND.sets.find(q => q.re.test(id)); if (!S) return;
  const n = cs.length; let w = null;
  for (let i = 0; i + 2 < n; i += 3) {
    const t = cs[i][8]; if (t < 0) continue;
    const T = A.tiles[t]; if (!T) continue;
    const R = S.rules[`${T.page}_${T.cx}_${T.cy}_${T.bpp}`]; if (!R) continue;
    const us = [cs[i][9], cs[i + 1][9], cs[i + 2][9]], vs = [cs[i][10], cs[i + 1][10], cs[i + 2][10]];
    const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
    const r = R.find(q => u0 >= q.r[0] - 4 && v0 >= q.r[1] - 4 && u1 <= q.r[2] + 4 && v1 <= q.r[3] + 4);
    if (!r) continue;
    if (!w) w = new Float32Array(n);
    const span = Math.max(1, r.r[3] - r.r[1]), a = S.amp[r.k] || 0;
    for (let k = 0; k < 3; k++) {
      const up = Math.max(0, Math.min(1, (r.r[3] - vs[k]) / span));   // 0 on the sprite's bottom (ground) edge, 1 at its top
      w[i + k] = a * (r.k === 'canopy' ? 0.4 + 0.6 * up : up * up);
    }
  }
  if (w) g.setAttribute('wnd', new THREE.BufferAttribute(w, 1));
}
// after the room's buckets are built: a corner shared by faces of different weights (canopy next to grass, a bush
// against a log, two sprites of different heights) would tear open. Give every corner position the smallest weight any
// face there has (a face without foliage counts 0), so whatever touches a still face stays anchored and all copies of
// a corner move together. Measured on LOC_5_05D-19C before this: 509 of 1867 moving corners split, up to 60 units.
function wndWeld(meshes) {
  if (!meshes.some(m => m.geometry.attributes.wnd)) return;
  const key = (p, i) => Math.round(p.getX(i)) + ',' + Math.round(p.getY(i)) + ',' + Math.round(p.getZ(i));
  const lo = new Map();
  for (const m of meshes) {
    const p = m.geometry.attributes.position, a = m.geometry.attributes.wnd;
    for (let i = 0; i < p.count; i++) {
      const k = key(p, i), w = a ? a.array[i] : 0, e = lo.get(k);
      lo.set(k, e === undefined ? w : Math.min(e, w));
    }
  }
  for (const m of meshes) {
    const p = m.geometry.attributes.position, a = m.geometry.attributes.wnd; if (!a) continue;
    for (let i = 0; i < p.count; i++) a.array[i] = lo.get(key(p, i));
    a.needsUpdate = true;
  }
}
// the vertex part, called from otShader for every room material: a mesh without the attribute reads 0 and stays put
function wndShader(sh) {
  sh.uniforms.wndT = WND.t;
  sh.vertexShader = 'attribute float wnd;\nuniform float wndT;\n' + sh.vertexShader.replace('#include <begin_vertex>',
    `#include <begin_vertex>
	if (wnd != 0.0) {
		float ph = dot(transformed.xz, vec2(0.00031, 0.00023)) * 6.2832;
		float s = sin(wndT * 1.7 + ph) * 0.65 + sin(wndT * 0.73 + ph * 0.37 + 1.3) * 0.35;
		float gust = 0.55 + 0.45 * sin(wndT * 0.21 + ph * 0.11);
		transformed.x += wnd * s * gust;
		transformed.z += wnd * s * gust * 0.45;
	}`);
}
(function wndTick() { WND.t.value = (typeof fxNow === 'function' ? fxNow() : performance.now()) / 1000; requestAnimationFrame(wndTick); })();
document.addEventListener('DOMContentLoaded', () => {
  const e = document.getElementById('windFx'); if (!e) return;
  e.addEventListener('change', () => {
    // the weights are baked into the room's geometry: reload the room (outside game mode; game mode from the next room)
    const gm = typeof GVM !== 'undefined' && GVM && GVM.on;
    const s = document.getElementById('model');
    if (!gm && s && (/^cat:(ROOM|LOC)_5_/.test(s.value) || s.value === 'cat:ROOM_7_1A9') && typeof loadCat === 'function') loadCat(s.value.slice(4));
  });
});
