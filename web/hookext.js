// NOT THE GAME (option roomFill "fill room holes", user 2026-11-11: "maybe extend the hooks to compensate the height").
// 8/3 freezer: the two carcasses (stage prop FX_0E008, STG8 800F0FB4) hang from a flat hook picture whose top (model
// y 0, the swing pivot, game y -2800) ends 625 under the rails' height, in the air. Here each hook's stem runs on
// straight up to the cross rail at the rails' height (freezerfill.py, game y -3500..-3425): a strip from the hook
// picture's top edge, as posed this frame, up to y -3450, with the picture's own top texel row (v 136: the 6-texel
// stem, the rest transparent) stretched along it. It follows the swing and turn (bottom = the posed top edge), stays
// vertical. Same material as the carcass, so the same depth cue and draw order. Off = exactly the game.
(function () {
  const HOOK = {FX_0E008: {top: [240, 241], y: 3450}};   // corners of the hook picture's top edge; world y of the strip top
  const on = () => { const e = typeof document !== 'undefined' && document.getElementById('roomFill'); return e ? e.checked : true; };
  const ap0 = typeof window !== 'undefined' && window.actorPose;
  if (!ap0) return;
  const V = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  function hookExt(a) {
    const h = a.meta && HOOK[a.meta.id];
    if (!h || !a.mesh) return;
    let x = a.hookExt;
    if (!on()) { if (x) x.visible = false; return; }
    const G = a.mesh.geometry, P = G.attributes.position, [i0, i1] = h.top;
    if (!x) {
      const g = new THREE.BufferGeometry(), U = G.attributes.uv, C = G.attributes.color;
      const ord = [i0, i0, i1, i1, i0, i1];                // b0 t0 b1 / b1 t0 t1: uv and colour of the edge corner below
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(18), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(ord.flatMap(i => [U.getX(i), U.getY(i)])), 2));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(ord.flatMap(i => [C.getX(i), C.getY(i), C.getZ(i)])), 3));
      x = a.hookExt = new THREE.Mesh(g, a.mesh.material);
      x.frustumCulled = false; x.renderOrder = a.mesh.renderOrder; x.userData.notTheGame = 'hookext';
      a.mesh.add(x);
    }
    x.visible = true;
    a.mesh.updateWorldMatrix(true, false);
    V[0].fromBufferAttribute(P, i0); V[2].fromBufferAttribute(P, i1);
    for (const k of [0, 2]) { V[k + 1].copy(V[k]); a.mesh.localToWorld(V[k + 1]); V[k + 1].y = h.y; a.mesh.worldToLocal(V[k + 1]); }
    const o = x.geometry.attributes.position, seq = [0, 1, 2, 2, 1, 3];
    seq.forEach((k, j) => o.setXYZ(j, V[k].x, V[k].y, V[k].z));
    o.needsUpdate = true;
  }
  window.actorPose = function (a) { ap0(a); hookExt(a); };
  if (typeof document !== 'undefined') {
    const e = document.getElementById('roomFill');
    if (e) e.addEventListener('change', () => { if (typeof GVM !== 'undefined' && GVM.fxm) for (const [, q] of GVM.fxm) for (const r of [q, q && q.prevE]) if (r && r.mesh && r.meta) hookExt(r); });
  }
})();
