// NOT THE GAME (option ventVapour, user 2026-11-11: "also needs some kind of vapor coming out of the vent, barely
// visible, you can use existing smoke and vapor textures, for example from stage 2 room 206 (vapor coming from
// machinery)"). 8/3 freezer (ROOM_8_124): cold vapour drifts out of the duct grille along the left wall (room tile 8,
// the x -1696 face, y -3496..-2996, z -5992..8) into the room, sinking slowly as it spreads and fades.
// The puffs are the game's own steam frames, the ones STG2's machinery steam draws (fxscr.js STEAM / STEP.steam:
// models/fx_common.json set "bubble", 7 frames, template 800F8298), played once over each puff's life, at low opacity
// (peak VV.alpha), depth-tested against the room so walls and actors hide them. Own timer (requestAnimationFrame), so
// viewer mode and game mode alike; nothing of the game's state is read or written. Off = exactly the game.
const VV = {
  rooms: {ROOM_8_124: {x: -1696, y: [-3420, -3080], z: [-5900, -100], dir: [1, 0.12, 0], rate: 5}},   // game coords; dir: +x into the room, +y = down
  alpha: 0.45, life: [3.2, 4.6], speed: [220, 340], size: [200, 850], max: 40, out: 160,   // out: spawn this far off the grille (a camera-facing quad half inside the wall is cut by it)
  tex: null, set: null, list: [], grp: null, room: null, last: 0, acc: 0,
};
function vvOn() { const e = document.getElementById('ventVapour'); return e ? e.checked : true; }
// option ventVapourFog (user 2026-12-06 "keep white, show vapour" / "make sure to have current pre-fix darkened room available as
// option"): under the game's white freezer depth fog (fps.js PSX_FOG on, frzClear off) the near-white puffs (#dfe8ee) fogged
// to the fog colour and vanished. On: in that fog the puffs skip the fog and are drawn grey-blue and denser, so they read
// against the white. Off (or the room fog-free) = the vapour as before.
const VV_FOG = {color: 0x8e9aa4, alpha: 0.6};
function vvFogOn() { const e = document.getElementById('ventVapourFog'); return e ? e.checked : true; }
function vvInFog() { return vvFogOn() && typeof PSX_FOG !== 'undefined' && scene.fog === PSX_FOG && (PSX_FOG.near !== 0 || PSX_FOG.far !== 0) && !(window.frzClear && frzClear()); }
(async () => {
  try {
    const d = await (await fetch('models/fx_common.json')).json();
    VV.set = d.sets.bubble; VV.W = d.atlas_w; VV.H = d.atlas_h;
    VV.tex = await new Promise(res => new THREE.TextureLoader().load('models/' + d.atlas, t => { t.magFilter = t.minFilter = THREE.NearestFilter; res(t); }));
  } catch (e) { /* no atlas: no vapour */ }
})();
function vvClear() { for (const p of VV.list) { p.sp.material.map.dispose(); p.sp.material.dispose(); if (p.sp.parent) p.sp.parent.remove(p.sp); } VV.list = []; }
function vvFrame(p, i) {
  if (p.fi === i) return;
  const uv = VV.set.uv[i], t = p.sp.material.map;
  t.offset.set(uv[0] / VV.W, 1 - (uv[1] + uv[3]) / VV.H); t.repeat.set(uv[2] / VV.W, uv[3] / VV.H); p.fi = i;
}
function vvSpawn(R) {
  const r = (a) => a[0] + Math.random() * (a[1] - a[0]);
  const t = VV.tex.clone(); t.needsUpdate = true;
  const M = new THREE.SpriteMaterial({map: t, transparent: true, depthWrite: false, depthTest: true, opacity: 0, color: 0xdfe8ee});
  const sp = new THREE.Sprite(M); sp.renderOrder = 11; sp.frustumCulled = false; sp.userData.notTheGame = 'ventvapour';
  M.rotation = Math.random() * Math.PI * 2;
  const p = {sp, age: 0, life: r(VV.life), v: r(VV.speed), x: R.x + VV.out, y: r(R.y), z: r(R.z), dz: (Math.random() - 0.5) * 40, fi: -1, R};
  VV.grp.add(sp); VV.list.push(p); vvFrame(p, 0);
}
function vvTick(now) {
  requestAnimationFrame(vvTick);
  if (typeof fxNow === 'function') now = fxNow(now);   // NOT THE GAME: the effects clock, held in photo mode (photomode.js)
  const dt = Math.min(0.1, (now - VV.last) / 1000 || 0); VV.last = now;
  const id = typeof cur !== 'undefined' && cur && cur.d && cur.d.id, R = vvOn() && VV.tex && VV.rooms[id];
  if (id !== VV.room || !R) { if (VV.list.length) vvClear(); VV.room = id; VV.acc = 0; if (!R) return; }
  if (!VV.grp || VV.grp.parent !== scene) { VV.grp = new THREE.Group(); scene.add(VV.grp); }
  VV.acc += dt * R.rate;
  while (VV.acc >= 1) { VV.acc -= 1; if (VV.list.length < VV.max) vvSpawn(R); }
  const n = VV.set.uv.length;
  VV.list = VV.list.filter(p => {
    p.age += dt;
    const k = p.age / p.life;
    if (k >= 1) { p.sp.material.map.dispose(); p.sp.material.dispose(); VV.grp.remove(p.sp); return false; }
    const slow = 1 - 0.7 * k;                                           // the puff slows as it spreads
    p.x += R.dir[0] * p.v * slow * dt; p.y += R.dir[1] * p.v * dt; p.z += p.dz * dt;
    p.sp.position.set(p.x, -p.y, -p.z);                                 // scene = (x, -y, -z) of the game
    const s = VV.size[0] + (VV.size[1] - VV.size[0]) * Math.sqrt(k);
    p.sp.scale.set(s, s * 0.85, 1);
    const fogd = vvInFog(), M = p.sp.material;
    if (M.fog === fogd) { M.fog = !fogd; M.color.setHex(fogd ? VV_FOG.color : 0xdfe8ee); M.needsUpdate = true; }
    M.opacity = (fogd ? VV_FOG.alpha : VV.alpha) * Math.min(1, k / 0.2) * Math.pow(1 - k, 1.5);   // in over the first fifth, then out
    p.sp.material.rotation += dt * 0.15;
    vvFrame(p, Math.min(n - 1, Math.floor(k * n)));
    return true;
  });
}
requestAnimationFrame(vvTick);
{
  const f = document.getElementById('ventVapourFog');
  if (f) { try { const v = localStorage.getItem('ventVapourFog'); if (v !== null) f.checked = v === '1'; } catch (x) {}
    f.addEventListener('change', () => { try { localStorage.setItem('ventVapourFog', f.checked ? '1' : '0'); } catch (x) {} }); }
}
{
  const e = document.getElementById('ventVapour');
  if (e) { try { const v = localStorage.getItem('ventVapour'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('ventVapour', e.checked ? '1' : '0'); } catch (x) {} }); }
}
