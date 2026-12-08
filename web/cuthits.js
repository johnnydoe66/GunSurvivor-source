// Cutscene gunfire hits (NOT THE GAME; BUGS 14, user 2026-10-19 "yes"): in the E/060 arrival scene (game mode 14/1) Andy
// fires from the window while Ark ducks behind the desk, and the game draws only Andy's muzzle flash: no ricochets, no
// bullet holes (checked against the game's own picture, captures/b14). With the box 'cutHits' each of his shots lands
// near Ark: a ray from the flash toward Ark's chest with a random spread, against the room's meshes (catalog meshes);
// where it hits, a short spark (the flash's own picture, additive, ~120 ms, with a few chips flying off the surface) and
// a bullet hole on the surface (a small dark decal along the face normal) that stays until the room changes.
// A shot = a world billboard with the muzzle-flash CLUT 0x7B58 (gvmfx.js FX_3D) that was not in the frame drawn before,
// on a frame the game's camera has (a cutscene), in the rooms listed in CUTHIT_ROOMS. Called by gamevm.js gvmBoardsDraw
// with the drawn frame's boards (GVM.B), so a hit shows on the game frame that shows the flash.
// room -> who the shooter aims at, and the cover he dives behind: from game frame `from` the shots go at `cover` (game
// coordinates) instead. 14/1: Ark (EV_00E, root (695, 0, 645)); Andy (EV_07D) fires from the window at x -14200 over
// frames 487-547, Ark dives behind the desk at ~550 and ends there with his body at (-1207, -837, 175); the later shots
// (560-720) look at that desk, so the end of the burst peppers it and its box.
// roll: invented shots (user 2026-10-19, "1, add sparks on the desk corner during the roll"). Andy's burst ends at frame
// 547; the camera then watches Ark roll under the desk (static at game (124, -781, 619) looking -x over frames 569-601),
// and the game fires nothing there. On each listed frame a shot lands on the desk's near top corner (game (-1393, -960,
// -135), jittered by `jit` toward the desk): a ray from the camera to that point finds the surface the camera sees, the
// shot's direction is from Andy's window (`src`) to it, and the gunshot is Andy's own sound (the room script's
// 80080EEC(6, 4): gvmworker.js 'gse').
const CUTHIT_ROOMS = new Map([['14/1', {who: 'EV_00E', from: 528, cover: [-1150, -700, 175],
  roll: {frames: [571, 575, 578, 584, 589, 593], at: [-1393, -960, -135], jit: [-260, 230, -200], src: [-14200, -2666, 2688], se: [6, 4]}}]]);
const CH = {fr: 0, log: [], rk: null, prev: new Set(), holes: [], sparks: [], rc: null, holeTex: null, chipTex: null, vb: -1, roll: new Set()};
function cutHitsOn() { const c = document.getElementById('cutHits'); return !!(c && c.checked); }
function cutHitsClear() {
  for (const h of CH.holes) { if (h.parent) h.parent.remove(h); h.geometry.dispose(); h.material.dispose(); }
  for (const s of CH.sparks) for (const o of s.objs) if (o.parent) o.parent.remove(o);
  CH.holes = []; CH.sparks = []; CH.prev = new Set(); CH.roll = new Set();
}
// a bullet hole: dark core, a chipped lighter ring, soft rim (64 x 64)
function cutHoleTex() {
  if (CH.holeTex) return CH.holeTex;
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  g.fillStyle = 'rgba(70,64,58,0.55)';
  g.beginPath(); for (let i = 0; i <= 24; i++) { const a = i / 24 * Math.PI * 2, r = 20 + rnd() * 9; g.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r); } g.fill();
  const rg = g.createRadialGradient(32, 32, 2, 32, 32, 14); rg.addColorStop(0, 'rgba(8,6,5,1)'); rg.addColorStop(0.6, 'rgba(20,17,15,0.95)'); rg.addColorStop(1, 'rgba(30,26,22,0)');
  g.fillStyle = rg; g.beginPath(); g.arc(32, 32, 14, 0, Math.PI * 2); g.fill();
  CH.holeTex = new THREE.CanvasTexture(c); CH.holeTex.magFilter = THREE.NearestFilter;
  return CH.holeTex;
}
function cutChipTex() {
  if (CH.chipTex) return CH.chipTex;
  const c = document.createElement('canvas'); c.width = c.height = 8; const g = c.getContext('2d');
  g.fillStyle = '#fff3c0'; g.fillRect(2, 2, 4, 4); g.fillStyle = '#ffb040'; g.fillRect(3, 0, 2, 8); g.fillRect(0, 3, 8, 2);
  CH.chipTex = new THREE.CanvasTexture(c); CH.chipTex.magFilter = THREE.NearestFilter;
  return CH.chipTex;
}
function cutHitsTick(L) {
  const B = typeof GVM !== 'undefined' && GVM.on ? GVM.B : null;
  const rk = B ? B.rk : null;
  // a new room, or the same room started again (its frame count went back)
  if (rk !== CH.rk || (B && B.frames < CH.fr)) { cutHitsClear(); CH.rk = rk; }
  CH.fr = B ? B.frames : 0;
  const now = performance.now();
  for (const s of CH.sparks) {                       // sparks fade over their life; chips fly along their velocity
    const k = Math.max(0, 1 - (now - s.t) / s.life);
    for (const o of s.objs) {
      o.visible = k > 0;
      if (o.userData.v) { const dt = (now - s.t) / 1000; o.position.copy(o.userData.p0).addScaledVector(o.userData.v, dt); o.position.y -= 4000 * dt * dt; }
      o.material.opacity = k;
    }
  }
  CH.sparks = CH.sparks.filter(s => { if (now - s.t < s.life) return true; for (const o of s.objs) if (o.parent) o.parent.remove(o); return false; });
  for (const h of CH.holes) h.visible = cutHitsOn();
  if (!B || !L || !cutHitsOn() || !CUTHIT_ROOMS.has(rk) || !(B.cam && B.cam.own) || typeof evGroup === 'undefined' || !evGroup) { CH.prev = new Set(); return; }
  if (B.vb === CH.vb) return;                        // once per drawn game frame
  CH.vb = B.vb;
  const cur = new Set();
  for (const b of L) {
    if (b.key.split(',')[4] !== '31576') continue;
    const id = b.r + ':' + b.key; cur.add(id);
    if (!CH.prev.has(id)) cutHitsShot(b);
  }
  CH.prev = cur;
  const R = CUTHIT_ROOMS.get(rk);
  if (R.roll) for (const f of R.roll.frames) if (f <= B.frames && B.frames - f < 4 && !CH.roll.has(f)) { CH.roll.add(f); cutHitsRoll(R.roll, L); }
}
// one invented shot at the roll's corner (above)
function cutHitsRoll(q, L) {
  if (typeof meshes === 'undefined' || typeof camera === 'undefined') return;
  const j = Math.random, g = new THREE.Vector3(q.at[0] + j() * q.jit[0], q.at[1] + j() * q.jit[1], q.at[2] + j() * q.jit[2]);
  const t = evGroup.localToWorld(g), o = camera.getWorldPosition(new THREE.Vector3());
  const rc = CH.rc || (CH.rc = new THREE.Raycaster());
  rc.set(o, t.clone().sub(o).normalize()); rc.far = 60000;
  const room = meshes.filter(m => m.isMesh && m.visible && !m.userData.gvmBoard);
  const hit = rc.intersectObjects(room, false).find(h => h.face);
  CH.log.push({f: GVM.B.frames, roll: true, t: t.toArray(), hit: hit ? hit.point.toArray() : null});
  if (!hit) return;
  const src = evGroup.localToWorld(new THREE.Vector3(q.src[0], q.src[1], q.src[2]));
  const fl = (L || []).find(b => b.key.split(',')[4] === '31576') || [...(GVM.btex ? GVM.btex.keys() : [])].find(k => k.split(',')[4] === '31576' && !k.includes('|'));
  cutHitsMark(hit, hit.point.clone().sub(src).normalize(), GVM.btex && GVM.btex.get(typeof fl === 'string' ? fl : fl ? fl.key : ''), rc.ray.direction.clone());
  if (q.se && GVM.worker) GVM.worker.postMessage({type: 'gse', slot: q.se[0], id: q.se[1]});
}
function cutHitsShot(b) {
  const R = CUTHIT_ROOMS.get(GVM.B.rk);
  const A = [...GVM.map.values()].find(a => a.meta && a.meta.id === R.who && a.o);
  // the body where it is drawn now (its pose moves it well off the actor's root: Ark's root stays at (695, 0, 645) while
  // he runs and rolls to the desk), else the player
  let C = null;
  // (three r128's setFromObject keeps a geometry's first bounding box; the actor meshes are re-posed in place)
  if (A) { A.o.traverse(m => { if (m.geometry) m.geometry.computeBoundingBox(); }); const bb = new THREE.Box3().setFromObject(A.o); if (!bb.isEmpty()) C = bb.getCenter(new THREE.Vector3()); }
  if (!C && typeof gvmPlayerPos === 'function') { const q = gvmPlayerPos(); if (q) C = evGroup.localToWorld(new THREE.Vector3(q[0], q[1] - 900, q[2])); }
  if (R.cover && GVM.B.frames >= R.from) C = evGroup.localToWorld(new THREE.Vector3(R.cover[0], R.cover[1], R.cover[2]));
  const P = C ? [0] : null;
  if (!P || typeof meshes === 'undefined') return;
  const tx = GVM.btex && GVM.btex.get(b.key);
  // around Ark's body with a spread (world coordinates, y up): the shots go wide of him, onto the desk, the wall, and
  // two in five onto the floor at his feet (game y 0 = world 0)
  const r = () => Math.random() * 2 - 1;
  const t = new THREE.Vector3(C.x + r() * 650, Math.random() < 0.4 ? 0 : C.y + r() * 550, C.z + r() * 650);
  const o = evGroup.localToWorld(new THREE.Vector3(b.x, b.y, b.z));
  const dir = t.sub(o).normalize();
  const rc = CH.rc || (CH.rc = new THREE.Raycaster());
  rc.set(o, dir); rc.far = 60000;
  const room = meshes.filter(m => m.isMesh && m.visible && !m.userData.gvmBoard);
  let hit = null;
  for (const h of rc.intersectObjects(room, false)) { if (h.distance > 300 && h.face) { hit = h; break; } }
  CH.log.push({f: GVM.B.frames, b: [b.x, b.y, b.z], C: C.toArray(), hit: hit ? hit.point.toArray() : null});
  if (!hit) return;
  cutHitsMark(hit, dir, tx);
}
// a hole, a spark and chips where a shot along `dir` (world) hit `hit` (a Raycaster hit); tx = the flash's picture
// side: the ray that found the surface (its seen side); a shot from behind that face uses that ray for its chips too
function cutHitsMark(hit, dir, tx, side) {
  const r = () => Math.random() * 2 - 1;
  const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  if (n.dot(side || dir) > 0) n.negate();            // two-sided room faces: the side the shot came from
  if (side && dir.dot(n) > 0) dir = side;
  const scene0 = scene;
  // the hole
  const hole = new THREE.Mesh(new THREE.PlaneGeometry(45, 45), new THREE.MeshBasicMaterial({map: cutHoleTex(), transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4}));
  hole.position.copy(hit.point).addScaledVector(n, 1.5);
  hole.lookAt(hole.position.clone().add(n)); hole.rotateZ(Math.random() * Math.PI * 2);
  hole.renderOrder = 5; scene0.add(hole); CH.holes.push(hole);
  if (CH.holes.length > 48) { const h = CH.holes.shift(); if (h.parent) h.parent.remove(h); h.geometry.dispose(); h.material.dispose(); }
  // the spark: the flash's picture, additive, and chips off the surface (the reflected direction, scattered)
  const objs = [];
  if (tx) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({map: tx, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false}));
    sp.position.copy(hit.point).addScaledVector(n, 20); sp.scale.set(160, 160, 1); sp.renderOrder = 14; scene0.add(sp); objs.push(sp);
  }
  const refl = dir.clone().reflect(n);
  for (let i = 0; i < 6; i++) {
    const c = new THREE.Sprite(new THREE.SpriteMaterial({map: cutChipTex(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false}));
    c.scale.set(18, 18, 1); c.renderOrder = 14;
    c.userData.p0 = hit.point.clone().addScaledVector(n, 10);
    c.userData.v = refl.clone().add(new THREE.Vector3(r(), r(), r()).multiplyScalar(0.7)).normalize().multiplyScalar(2500 + Math.random() * 2500);
    c.position.copy(c.userData.p0); scene0.add(c); objs.push(c);
  }
  CH.sparks.push({t: performance.now(), life: 140, objs});
}
