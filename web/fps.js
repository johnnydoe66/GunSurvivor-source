// FPS mode: a modern first-person controller on top of game-code mode (gamevm.js).
//
// The game still runs itself - enemies, hits, damage, ammo, death are its own MIPS (or the exact zombie port).
// Only the player's input layer is replaced: instead of tank controls and the arcade crosshair, the mouse turns
// and pitches, WASD walks and strafes, and the left button fires. Each game frame, before the VM runs:
//
//   player facing 0x800A89F6 and position 0x800A89C8/D0  <- the controller (the game rebuilds its matrix and the
//                                                            copies at 0x800A89D4/E8 from these; measured)
//   pad: R1 held (raw 0x0800) keeps the game in aim mode, so its own walk never moves the player; circle
//        (raw 0x2000) fires. 800780D0's button word is the pad word byte-swapped: aim = 0x08, fire = 0x20.
//   crosshair 0x8006356C/70 (screen 320x240, x 64..256, y 16..223) <- the point the view centre looks at
//
// The shot is then the game's own 800703E0: it projects every body part into ITS camera and tests the crosshair
// (800713DC), and registers the hit with 800717E4. For the crosshair to mean "the middle of our screen", our camera
// is the game's: GsSetRefView2 is called with the eye at the player's coordinate (0x800A8A08, 1600 above the feet),
// looking at (0, 500, -3000) - 9.46 degrees down - with projection distance H = 270 (measured in mipsvm). Facing is
// shared, so x is always the centre (160). The look range is +-72 degrees (user request, not the game); the game's
// aim only reaches crosshair y 16..223 (pitch +11.6 to -30 degrees), so the worker now pitches the game's own camera
// with ours instead (GsRVIEW2 vry 0x800B4208 = 3000 * tan(-p), gvmworker.js fpsFrame) and keeps the crosshair at the
// centre: the game's view forward then matches ours within 0.011 degrees from -72 to +72 (measured 2026-10-04), so a
// shot meets the screen centre at every pitch (BACKLOG 30). While the game animates vry itself (the reaction handler
// 800839F0) the crosshair falls back to y = 120 + 270 * tan(-p - atan(vry / 3000)).
//
// Movement uses the engine's wall slide (navSlide, FUN_8007D080 ported in controls.js) against the room's own wall
// list, at the player's walk speed. The game's forward for facing g is (-sin g, -cos g) in game XZ.

// the F10 field of view (vertical degrees; 0 = the game's 47.9 from H 270)
function fpsFovDeg() { const s = document.getElementById('fpsFov'); return s ? +s.value || 0 : 0; }
const FPS_H = 270, FPS_T0 = Math.atan2(500, 3000), FPS_EYE = 1600;
const FPS_PMIN = -0.8 * Math.PI / 2, FPS_PMAX = 0.8 * Math.PI / 2;   // 80% of vertical, both ways
const fps = {on: false, sync: -1, entry: {}, g: 0, p: -FPS_T0, keys: new Set(), taps: {}, fire: false, shots: 0, sens: 0.0022, zoom: 1, zt: 0};
const FPS_ADS = 1.3;   // the right-button zoom (fpsCamera)
// Z held: a smooth 1.5x zoom (NOT THE GAME; user request 2026-10-12: "button Z ... smooth fifty percent zoom, think
// Voices of the Void"). Eased with a 0.12 s time constant both ways (in ~0.35 s); window.fpsZoomKey sets the factor.
const FPS_ZKEY = 3.0, FPS_ZTAU = 0.12;   // 1.5 until 2026-11-03 (user: "2 times more")

function fpsLocked() { return document.pointerLockElement === renderer.domElement; }

// The per-frame writes (facing, position through the wall slide, crosshair, R1 + circle) happen in the worker
// before each game frame (gvmworker.js fpsFrame); this side only sends the controller state.
const psxSoft = {on: false, w: null};   // 0 key (below): the PSX software render
function psxSoftSet(on) { psxSoft.on = on; psxSoft.w = GVM.worker || null; if (psxSoft.w) psxSoft.w.postMessage({type: 'fxFull', on}); }
window.psxSoft = psxSoft; window.psxSoftSet = psxSoftSet;
function fpsSend() { gvmSend({fps: {g: fps.g, p: fps.p, keys: [...fps.keys].filter(k => !(fps.qtHold && k === 's')), fire: fps.fire, shots: fps.shots, taps: fps.taps, sync: fps.sync, ana: fps.ana || 1, nat: fps.nat ?? null}}); }   // ana: keymap.js left stick speed
// The 180 turn (NOT THE GAME: Survivor has none; Resident Evil 3's quick turn, back + run, user request 2026-10-12: "press
// back and run to turn you around in 180 so you can escape the enemies better"). S and Shift pressed together in play
// turn the view (and the game's facing, fpsFrame) half round in QT_MS, eased in and out; S reaches the game again only
// once it is let go, so there is no step back during or after the turn. The option 'fpsQuickTurn' (on by default).
// Key (user 2026-10-18: "rebind it to R for now, not back + shift"): R alone starts the turn; S + Shift no longer does.
const QT_MS = 350;
function fpsCrouchOn() { const c = document.getElementById('fpsCrouch'); return c ? c.checked : gvmOpt('fpsCrouch', true); }   // NOT THE GAME: Ctrl = crouch
function fpsQtOn() { const c = document.getElementById('fpsQuickTurn'); return c ? c.checked : gvmOpt('fpsQuickTurn', true); }
function fpsQtPlay() {                                           // play: the game has the player and its camera is ours
  const L = GVM.L;
  return !!L && !L.title && !L.menu && !L.trans && !L.die && !(L.dph >= 0) && !(L.cam && L.cam.own) && !GVM.door && !GVM.loading;
}
function fpsQtStart() {                                           // R pressed now, in play -> the turn starts
  if (fps.qt || !fpsQtOn() || !fpsQtPlay()) return false;
  fps.qt = {t0: performance.now(), done: 0}; return true;
}
function fpsQtTick() {
  const q = fps.qt; if (!q) return;
  const p = Math.min(1, (performance.now() - q.t0) / QT_MS), want = 2048 * (p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) * (1 - p));
  fps.g = (fps.g + want - q.done + 4096) % 4096; q.done = want;   // added to the mouse's own turning meanwhile
  if (p >= 1) fps.qt = null;
}

// Where the player stands and faces is always the game's: the save's own state, or wherever the game's arrival code
// put them after a room change. The worker hands the game's facing back (m.sync bumps) and the mouse carries on from it.
function fpsAdopt(m) {
  if (m.sync === undefined || m.sync === fps.sync) return;
  fps.sync = m.sync; fps.g = m.pyaw & 0xFFF; fps.p = -FPS_T0; fpsSend();   // the game's rest view: crosshair centred, camera 9.46 deg down
}
// Until the game hands the player back (worker adopt pending: cutscene, pickup, door, title) the view is the game's facing
// at the rest pitch, and the mouse does not turn it. The mouse used to keep turning fps.g / fps.p under a script camera,
// so the frames between the camera's release and the hand-back drew the page's own view at that drifted angle, then it
// snapped to the game's (user 2026-11-11: "a brief frame of misaligned camera appears before handing the controls to
// player"; "I moved the mouse during cutscene"). The hand-back (fpsAdopt) sets the same values, so nothing jumps.
function fpsHeld() { const L = GVM.L || GVM.B; return !!(L && L.adopt); }
function fpsHoldView(m) { if (m.adopt && m.pyaw !== undefined && !fps.qt) { fps.g = m.pyaw & 0xFFF; fps.p = -FPS_T0; } }

// Routes into room `here` from the rooms that have a savestate, over the rooms' door records (serve.py /recomp/rooms):
// breadth first, one shortest route per distinct entrance (the door record of the last hop). Each is {slot, doors[]}.
function fpsRoutes(saves, graph, here) {
  const out = new Map();
  for (const v of saves) {
    const from = v.stage + '/' + v.room, prev = new Map([[from, null]]), q = [from];
    while (q.length) {
      const k = q.shift(); const g = graph[k]; if (!g) continue;
      for (const [idx, ds, dr] of g.doors) {
        const n = ds + '/' + dr; if (prev.has(n)) continue;
        prev.set(n, [k, idx]); q.push(n);
      }
    }
    for (const k0 of Object.keys(graph)) {
      const g = graph[k0]; if (!prev.has(k0)) continue;
      for (const [idx, ds, dr] of g.doors) {
        if (ds + '/' + dr !== here) continue;
        const doors = [idx]; for (let k = k0; prev.get(k); k = prev.get(k)[0]) doors.unshift(prev.get(k)[1]);
        const key = k0 + '#' + idx, r = {slot: v.slot, doors, via: k0};
        if (!out.has(key) || out.get(key).doors.length > doors.length) out.set(key, r);
      }
    }
  }
  return [...out.values()].sort((a, b) => a.doors.length - b.doors.length || (a.via < b.via ? -1 : 1));
}

// Real door records into room `here` from every other room: {from, rec} with rec = the record fields warpRoom writes
// (byte 0, +2 trigger, +4 type, +6 destination, +0xC word). The trigger is what places the player on arrival.
function fpsInto(graph, here) {
  const out = [];
  for (const k in graph) for (const q of graph[k].doors || []) if (q.length >= 8 && q[1] + '/' + q[2] === here && k !== here) out.push({from: k, rec: q.slice(3)});
  return out;
}

// The camera is the game's eye: player position, 1600 up, facing g, our pitch. Viewer = game with Y and Z flipped.
// NOT THE GAME (user 2026-11-24, 7/3: "no look position jump when handing over to the player"): a letterboxed cutscene
// ends on its own last shot, then the game cuts its camera to the player's eye (7/3: 35 units aside, game frame 1593,
// still under cam.own) and hands over. From the bars' end until 2 frames after cam.own clears, a camera jump under
// 600 units is eased out over EASE ms instead of cut: the offset to the last shown eye decays (smoothstep), and the
// look direction is kept. The player cannot move in that window (the game has the pad), so no input lags.
function fpsHandEase(C, door) {
  const E = fpsHandEase, B = GVM.B, now = performance.now();
  if (door || !B || B.trans || GVM.loading || !fpsHandEase.EASE) { E.bars = false; E.off = null; E.last = null; E.raw = null; E.after = 0; return; }
  const own = !!(C && C.own), bars = (B.fills || []).some(f => f.y0 !== undefined && f.r > 0 && f.semi && f.mode === 2);
  if (own && bars) { E.bars = true; E.after = 0; }
  else if (!own && E.bars) { if (++E.after > 2) E.bars = false; }
  const win = E.bars && !bars;
  const pos = camera.position.clone();
  if (win && E.raw) {
    const n = E.raw.distanceTo(pos);                    // the camera's own move this frame (not the eased one)
    if (n > 2 && n < 600) { E.off = (E.last || E.raw).clone().sub(pos); E.t0 = now; }   // a cut: start from the eye shown last frame
  }
  E.raw = pos;
  if (E.off) {
    const t = (now - E.t0) / fpsHandEase.EASE, k = t >= 1 ? 0 : 1 - t * t * (3 - 2 * t);
    if (k <= 0) E.off = null;
    else { const o = E.off.clone().multiplyScalar(k); camera.position.add(o); controls.target.add(o); camera.lookAt(controls.target); }
  }
  E.last = camera.position.clone();
}
fpsHandEase.EASE = 400;   // ms; 0 = the game's cut
function fpsCamera() {
  const q = gvmPlayerPos(); if (!q) return;
  const [x, y, z] = q;                                           // blended between game frames, like the actors
  const a = fps.g * Math.PI / 2048;
  camera.up.set(0, 1, 0); camera.position.set(x, FPS_EYE - y, -z);
  // The eye is the game's: GsRVIEW2 0x800B41F8 puts the viewpoint at the origin of the player's head coordinate
  // (animated: 1636 above the floor and 18 aside in the 7/0 save, not a fixed 1600). Taken from the game's view
  // matrix of the last two frames, blended like the actors; the look direction stays the mouse's.
  // The eye is the head coordinate's own origin (gvmworker.js rvEye), exact: read back out of the 4.12 matrix it was off by
  // up to ~21 units, differently at every look angle, and the picture shook after each mouse stop (2026-10-12).
  const eyeOf = c => c && c.ws && !c.own && !c.ws.every(v => !v) ? (c.eye || [0, 1, 2].map(j => -(c.ws[j] * c.ws[9] + c.ws[3 + j] * c.ws[10] + c.ws[6 + j] * c.ws[11]))) : null;
  // Low input lag (gamevm.js gvmLowLag, NOT THE GAME): while the player owns the view, the eye comes from the pair drawn
  // without the wait for the sound (GVM.V); a script camera, a pickup or a hand-back keeps the picture's own pair.
  const O = typeof gvmOwn === 'function' ? gvmOwn() : null;
  const PA = O ? O.A : GVM.A, PB = O ? O.B : GVM.B, pt = O ? O.alpha : gvmAlpha();
  const eB = eyeOf(PB && PB.cam), eA = eyeOf(PA && PA.cam) || eB;
  if (eB) { const t = pt; camera.position.set(eA[0] + (eB[0] - eA[0]) * t, -(eA[1] + (eB[1] - eA[1]) * t), -(eA[2] + (eB[2] - eA[2]) * t)); }
  const f = new THREE.Vector3(-Math.sin(a) * Math.cos(fps.p), Math.sin(fps.p), Math.cos(a) * Math.cos(fps.p));
  controls.target.copy(camera.position).addScaledVector(f, 10000);   // the render loop sets near = distance / 1000
  // Right button held: a slight zoom, an iron-sight imitation (user experiment, NOT the game: its view never zooms).
  // Eased in about 0.1 s; the aim point stays the view centre, so shots land where they did. Hit sprites zoom with the
  // view: muzzle flash, blood and wall sparks are world billboards (object-list flag 0x400, gamevm.js gvmBoards, drawn
  // with this camera; measured 2/4: 0x7B58 flash, blood, the wall spark at the crosshair). Only the 2D layer stays
  // unzoomed (fpsFx: the HUD and the ejected shell, a screen-space record with flag 0x20). window.fpsAdsZoom sets the
  // magnification (1 = off).
  const now = performance.now(), dt = Math.min(0.1, (now - (fps.zt || now)) / 1000); fps.zt = now;
  const zk = fps.zkey ? (window.fpsZoomKey ?? FPS_ZKEY) : 1, za = fps.aim ? (window.fpsAdsZoom ?? FPS_ADS) : 1, zt = Math.max(zk, za);
  if (fps.zkey) fps.zsmooth = true; else if (Math.abs(zt - fps.zoom) < 0.002) fps.zsmooth = false;   // Z's ease until back
  fps.zoom += (zt - fps.zoom) * (1 - Math.exp(-dt / (fps.zsmooth ? FPS_ZTAU : 0.06)));
  // The game's vertical field of view is its GTE H: 270 (47.9 deg), except after an HMD camera block, which sets its own
  // h (GsU_07000100) every frame it runs and leaves it: nothing sets 270 again until the next room load (8002DFBC at the
  // arrival). VM (scratchpad h60.js): 6/0's first visit calls GsSetProjection(400) at t 1..451 and no more through
  // t 899, so the coastline is drawn at h 400 (33.4 deg) after the intro; 16/9 after its ride likewise. The shot test
  // projects through the same H, so the aim stays the screen centre.
  const H = GVM.B && GVM.B.cam && GVM.B.cam.h > 0 ? GVM.B.cam.h : FPS_H;
  // NOT THE GAME (option fpsFov, user 2026-10-22): a wider or narrower vertical field of view while the player owns the
  // view at the game's own H; an HMD camera's h (a scripted shot) keeps the game's framing. Hit sprites are world
  // billboards drawn with this camera (see the zoom note above), so they stay on target at any angle.
  const fv = H === FPS_H ? fpsFovDeg() : 0;
  camera.fov = fv ? 2 * Math.atan(Math.tan(fv * Math.PI / 360) / fps.zoom) * 180 / Math.PI : 2 * Math.atan(120 / (H * fps.zoom)) * 180 / Math.PI;
  if (evPlayer && evPlayer.m) evPlayer.m.material.visible = false;
  fpsMarkers(false);
}

// The room's editor markers (zones, doors, bubbles, labels) are hidden while playing; only the actors stay.
function fpsMarkers(show) {
  if (!evGroup) return;
  const actors = new Set(evActors.map(a => a.o));
  // shadows are not markers: the lamp-shadow overlays (envShadowInit) and the drop shadows (dropshadow.js) keep their
  // own visibility. Hidden here every game-mode frame before the render, game mode drew no actor shadow at all.
  for (const c of evGroup.children) if (!actors.has(c) && !c.userData.gvmBoard && !c.userData.gvmFxm && !c.userData.gvmAtt && !c.userData.shadow) c.visible = show && (c !== evAnno || evAnnoOn);
  for (const a of evActors) if (a.lb) a.lb.visible = show && evAnnoOn && a.o.visible;
  if (evPlayer && evPlayer.m) evPlayer.m.material.visible = show;   // the player marker cone
}

function fpsHud() {
  if (fps.on && !GVM.on) fpsStart(false);          // the game stopped some other way (run, error): leave FPS too
  const el = document.getElementById('fpsHud'); if (!el) return;
  el.style.display = fps.on ? 'block' : 'none';
  renderer.domElement.style.cursor = fps.on ? 'none' : '';
  if (!fps.on || !GVM.B) return;
  fpsCross();
  const O = gvmOwn(), P = (O && O.A) || GVM.P || GVM.B, hp = P.hp, ammo = P.ammo;   // low input lag: the view's frame (gamevm.js gvmOwn)
  // the logo, title and its menus have no player: the numbers there are the demo's, left in RAM; cutscenes and pickups
  // (the game owns the camera) show no HUD in the game, so no numbers either
  document.getElementById('fpsStat').textContent = (P.title || (P.cam && P.cam.own) ? '' : `HP ${hp}   ammo ${ammo}`) + (fpsLocked() ? '   - Esc releases the mouse' : '');
}

// The game's own crosshair sprite (read from the savestate VRAM by the worker), at the game's scale: its screen is
// 240 lines tall, so one game pixel is (canvas height / 240) of ours. It sits at the view centre, which is where the
// crosshair word points (see fpsFrame in gvmworker.js).
function fpsCross() {
  const c = document.getElementById('fpsCross'), x = GVM.xhair; if (!c || !x) return;
  if (c.width !== x.w) { c.width = x.w; c.height = x.h; c.getContext('2d').putImageData(new ImageData(x.rgba, x.w, x.h), 0, 0); }
  const k = renderer.domElement.clientHeight / 240;
  c.style.width = x.w * k + 'px'; c.style.height = x.h * k + 'px';
  const r = renderer.domElement.getBoundingClientRect();
  // NOT THE GAME (user 2026-10-22, gvmworker.js demoView): the attract demo is drawn through the game's camera, so the
  // crosshair is shown where the game's is (0x8006356C / 70, game pixels from the 320x240 centre), as the demo aims it
  // native pad (keymap.js kpNative): the game's own crosshair too, where the game aims it, while R1 is held in play
  const nat = typeof fps.nat === 'number', P = GVM.P || GVM.B, xh = P && (P.demo || nat) && P.xh;
  c.style.left = r.left + r.width / 2 + (xh ? (xh[0] - 160) * k : 0) + 'px'; c.style.top = r.top + r.height / 2 + (xh ? (xh[1] - 120) * k : 0) + 'px';
  c.style.opacity = (nat ? xh && !(fps.nat & 0x0800) && !(P.cam && P.cam.own && P.cam.ps !== 1 && P.cam.ps !== 0) && !P.menu && !P.title : fps.aim || xh) ? 1 : 0;
}

// The game's HUD panels, bullet row, muzzle flash, blood and ejected shell: the worker rasterises the game's own
// display-list packets (gvmfx.js) into its 320x240 screen, laid over the view at the game's scale and centred.
// The game's full-screen fills (gvmfx.js fxFill: red hit flash, fades), over the whole view at any aspect ratio,
// with the PSX blend as a CSS blend: 0 = 0.5B+0.5F, 1 = B+F, 2 = B-F, 3 = B+0.25F; opaque when not semi-transparent.
// Drawn as screen quads in WebGL straight after the 3D pass (viewer.js), so every PSX blend is exact on the frame
// buffer: 0 = 0.5B+0.5F, 1 = B+F, 2 = B-F (reverse subtract; the death fade), 3 = B+0.25F (the hit flash); opaque when
// not semi-transparent. The quad covers the whole view: a flat colour extends to any aspect ratio without stretching.
function fpsFills() {}

// Environment lighting for actors (NOT the game: the PSX lights actors with one fixed GTE light, so a zombie looks the
// same in a dark corner as under a lamp). A light probe from the room's own baked vertex colours: every unlit room
// vertex adds its colour (rgb/128, 1 = neutral) to a 2D grid cell; an actor takes the weighted average of the cells
// around its feet, and is shaded by the scene's key light over its own normals. Toggle: L in game mode.
const ENVL = {on: false, id: null, grid: null, cell: 400};
// The shader list (index.html #shaderBox): page-side options, so one setting covers viewer and game mode; kept per
// browser (localStorage), the master switch included.
const ENVL_OPTS = ['envLight', 'envSmooth', 'envShadow', 'envShadowOne', 'envPropShadow', 'envPropOne', 'envWindow', 'winShafts', 'winShaftMarch', 'envCandles', 'envPool', 'envPoolImg', 'envFlash', 'envFlashEnemy', 'eflashAdd', 'bloodBoost'];
function envOpt(id) { const c = document.getElementById(id); return c ? c.checked : id !== 'envLight'; }
for (const id of ENVL_OPTS) {
  const c = document.getElementById(id); if (!c) continue;
  try { const v = localStorage.getItem('reTyrant.' + id); if (v !== null) c.checked = v === '1'; } catch (e) {}
  c.addEventListener('change', () => { try { localStorage.setItem('reTyrant.' + id, c.checked ? '1' : '0'); } catch (e) {} if (window.ribbonSync) ribbonSync(); });
}
if (window.ribbonSync) ribbonSync();
// NOT THE GAME (user 2026-12-01, see dropshadow.js dshLiveOff): envShadow follows envLight - enhanced lighting on turns the
// lamp shadows on (and the game's round shadow off), off turns them off (the round shadow back). The lamp shadows box can
// still be unticked by itself (until the next page load, which syncs it again); then the round shadow stays, so an actor
// always has exactly one kind.
{ const L = document.getElementById('envLight'), S = document.getElementById('envShadow');
  const sync = () => { if (S.checked !== L.checked) { S.checked = L.checked; S.dispatchEvent(new Event('change')); } };
  if (L && S) { L.addEventListener('change', sync); sync(); } }
// A cell's key is a number (envCellKey): the string keys made the 64 x 64 probe map of envPropBuild cost 27 ms a room.
// The grid and the light fit depend on the room's geometry only, so each is kept per room for this page: going back
// to a room (prev / next) does not fit it again.
const envCellKey = (cx, cz) => (cx + 32768) * 65536 + (cz + 32768);
function envProbeBuild() {
  const id = cur && cur.d && cur.d.id;
  if (!ENVL.byRoom) ENVL.byRoom = new Map();
  const have = ENVL.byRoom.get(id);
  if (have && have.meshes === meshes.length) { ENVL.grid = have.grid; ENVL.fit = have.fit; ENVL.id = id; return; }
  const G = new Map(), c = ENVL.cell;
  for (const m of meshes) {
    const u = m.userData, g = m.geometry;
    if (!u || u.lit || !g.userData.col || !g.attributes.position) continue;
    const P = catFlat(g, g.attributes.position.array, 3), C = catFlat(g, g.userData.col, 3);   // per corner, as before the mod's weld
    for (let i = 0; i < P.length; i += 3) {
      const k = envCellKey(Math.floor(P[i] / c), Math.floor(P[i + 2] / c));
      const s = G.get(k) || (G.set(k, [0, 0, 0, 0]), G.get(k));
      s[0] += C[i]; s[1] += C[i + 1]; s[2] += C[i + 2]; s[3]++;
    }
  }
  ENVL.grid = G; ENVL.id = id;
  ENVL.fit = envLightFit(8);
  ENVL.byRoom.set(id, {meshes: meshes.length, grid: G, fit: ENVL.fit});
}
// Each cell weighs by its centre's distance from the point itself (sigma one cell), not by its index offset: weights
// counted from the cell the point is in jumped as it crossed a cell border (measured 0.116 in 10 units in the church).
function envProbe(x, z) {
  // no grid yet (enhanced lighting switched on over a model that is not a room, with the last room's actors still
  // listed): neutral. It used to throw here and stop the render loop for good.
  if (!ENVL.grid) return [1, 1, 1];
  const c = ENVL.cell, cx = Math.floor(x / c), cz = Math.floor(z / c), fx = x / c - 0.5, fz = z / c - 0.5, r = [0, 0, 0]; let w = 0;
  for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
    const s = ENVL.grid.get(envCellKey(cx + dx, cz + dz)); if (!s) continue;
    const ex = cx + dx - fx, ez = cz + dz - fz, k = Math.exp(-(ex * ex + ez * ez) / 2) * s[3];
    r[0] += s[0] / s[3] * k; r[1] += s[1] / s[3] * k; r[2] += s[2] / s[3] * k; w += k;
  }
  return w ? r.map(v => Math.max(0.12, Math.min(1.6, v / w))) : [1, 1, 1];
}
// Smooth normals on the unindexed actor mesh: face normals summed over every corner at the same position (area
// weighted by the unnormalised cross product), so the shading runs across polygon edges. The corner -> position group
// map is built once per geometry; the sums are redone per frame from the current pose.
function envSmoothNormals(g) {
  const P = g.attributes.position.array, n = P.length / 3;
  if (!g.attributes.normal || g.attributes.normal.count !== n) g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  const N = g.attributes.normal.array;
  let grp = g.userData.envGrp;
  if (!grp || grp.length !== n) {                    // group by the bind-pose position (rounded), stable across frames
    const key = new Map(); grp = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const k = Math.round(P[i * 3]) + ',' + Math.round(P[i * 3 + 1]) + ',' + Math.round(P[i * 3 + 2]);
      if (!key.has(k)) key.set(k, key.size); grp[i] = key.get(k);
    }
    g.userData.envGrp = grp; g.userData.envAcc = new Float32Array(key.size * 3);
  }
  const acc = g.userData.envAcc; acc.fill(0);
  // back-to-back faces (double-faced cards: OBJ_1A moth antennae bone 2 = 8 pairs, wings bones 4-7) sum to ~0 in a
  // group; normalising that left the rounding noise, a new direction every frame = the flicker (user 2026-11-30, dead
  // moths too). Such a corner (the group's sum under 0.3 of its summed face areas, or under 0.2 cos to its own face)
  // takes its own face's normal: the card is lit flat, both sides (DoubleSide Lambert lights the back by the flip).
  let fn = g.userData.envFN, mg = g.userData.envMag;
  if (!fn || fn.length !== n) { fn = g.userData.envFN = new Float32Array(n); mg = g.userData.envMag = new Float32Array(acc.length / 3); }
  mg.fill(0);
  for (let t = 0; t + 2 < n; t += 3) {
    const a = t * 3, b = a + 3, c = a + 6;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, nl = Math.hypot(nx, ny, nz);
    fn[t] = nx; fn[t + 1] = ny; fn[t + 2] = nz;
    for (let k = 0; k < 3; k++) { const q = grp[t + k] * 3; acc[q] += nx; acc[q + 1] += ny; acc[q + 2] += nz; mg[grp[t + k]] += nl; }
  }
  for (let i = 0; i < n; i++) {
    const g0 = grp[i], q = g0 * 3, l = Math.hypot(acc[q], acc[q + 1], acc[q + 2]);
    const f = i - i % 3, fl = Math.hypot(fn[f], fn[f + 1], fn[f + 2]);
    if (fl > 0 && (l < 0.3 * mg[g0] || acc[q] * fn[f] + acc[q + 1] * fn[f + 1] + acc[q + 2] * fn[f + 2] < 0.2 * l * fl)) {
      N[i * 3] = fn[f] / fl; N[i * 3 + 1] = fn[f + 1] / fl; N[i * 3 + 2] = fn[f + 2] / fl; continue;
    }
    const d = l || 1;
    N[i * 3] = acc[q] / d; N[i * 3 + 1] = acc[q + 1] / d; N[i * 3 + 2] = acc[q + 2] / d;
  }
  g.attributes.normal.needsUpdate = true;
}
// Enhanced mode's actor shadows: shadow mapping from the room's fitted lamps (envlights.js), done per actor.
// For each lamp that lights the actor, a camera at the lamp looks at the actor's waist with a field of view just wide
// enough for a sphere of SH_BODY around it, and renders two SH_RES square maps: the room's distance from the lamp
// (everything the lamp lights first) and the actor itself in black. Then the whole room is drawn once more as a
// multiply overlay whose fragment shader, per lamp, takes a point's place in that view: the point is darkened when it
// faces the lamp, the lamp reaches it (its distance is not beyond the room's at that texel, so a point behind a wall
// or round a corner stays clean), it lies beyond the actor along the ray, and the actor's mask covers it. So the
// floor, the wall or partition behind, a pew seat and back each get the part of the silhouette that really falls on
// them, at any length, exact per pixel. The mask is sampled over a disc that widens with the distance past the actor
// (a soft penumbra for a long shadow), and the darkening follows the lamp's own falloff from the actor to the point
// (a long shadow thins out as that lamp's light does). Each lamp darkens by its eased share of the light at the
// actor; where no lamp reaches, a soft contact blob on the floor at the feet.
const SH_RES = 256, SH_R = 5000, SH_BODY = 1000, SH_SLOTS = 3;
// The room's surfaces in root (game) space, once per room: one geometry with flat normals (a triangle's front is where
// (b-a)x(c-a) points), shared by every actor's overlay, and a scene holding it for the lamp-distance pass.
// The copy follows the room as drawn: room objects move (a wall breaking, a door, the cable car), and a copy taken once
// went on blocking the lamps and casting prop shadows where the object had been (BUGS 19, 16/7: after the Hunter breaks
// the wall its closed box's prop shadow still darkened 191633 px of the frame, 0 with a fresh copy). Every triangle is
// kept, zero-area ones (a parked object at the origin) with a zero normal, so the copy maps 1:1 onto the meshes and
// envShadowSync updates it in place (~1 ms per 1000 triangles to rebuild, a copy and compare to sync).
function envShadowRoom() {
  const id = cur && cur.d && cur.d.id;
  if (envShadowRoom.t && envShadowRoom.id === id && envShadowRoom.n === meshes.length) { envShadowSync(envShadowRoom.t); return envShadowRoom.t; }
  if (envShadowRoom.t) envShadowRoom.t.geo.dispose();
  const pos = [], nrm = [], otb = [], uvs = [], txs = [], trs = [], src = [];
  for (const m of meshes) {
    const u = m.userData, g = m.geometry;
    if (!u || u.lit || u.glow || !g.userData.col || !g.attributes.position) continue;   // a glowing lamp (clubGlow) neither casts nor takes a shadow
    const P = g.attributes.position.array, I = g.index ? g.index.array : null, n = I ? I.length : P.length / 3;
    src.push({g, n, off: pos.length, ver: g.attributes.position.version});
    const O = g.attributes.otb ? g.attributes.otb.array : null, UV = g.attributes.uv ? g.attributes.uv.array : null, cs = u.cs;
    for (let t = 0; t + 2 < n; t += 3) {
      const v = [], ob = [], uv = [], tx = [];
      for (let k = 0; k < 3; k++) { const q = (I ? I[t + k] : t + k); v.push(P[q * 3], P[q * 3 + 1], P[q * 3 + 2]); ob.push(O ? O[q] : 0);
        uv.push(UV ? UV[q * 2] : 0, UV ? UV[q * 2 + 1] : 0); tx.push(UV && (!cs || !cs[q] || cs[q][8] >= 0) ? 1 : 0); }
      const ux = v[3] - v[0], uy = v[4] - v[1], uz = v[5] - v[2], wx = v[6] - v[0], wy = v[7] - v[1], wz = v[8] - v[2];
      let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx; const l = Math.hypot(nx, ny, nz);
      if (l) { nx /= l; ny /= l; nz /= l; }
      pos.push(...v); nrm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz); otb.push(...ob); uvs.push(...uv); txs.push(...tx);
      const tr = u.bl !== 'o' ? 1 : 0; trs.push(tr, tr, tr);   // semi-transparent (2/15A's painted light beams): the window light skips them
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nrm), 3));
  geo.setAttribute('otb', new THREE.BufferAttribute(new Float32Array(otb), 1));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  geo.setAttribute('tex', new THREE.BufferAttribute(new Float32Array(txs), 1));
  geo.setAttribute('tr', new THREE.BufferAttribute(new Float32Array(trs), 1));
  const scene = new THREE.Scene();
  // both sides: a wall seen from behind still stops the lamp's light
  scene.add(new THREE.Mesh(geo, envShadowMats().dist));
  envShadowRoom.id = id; envShadowRoom.n = meshes.length;
  return envShadowRoom.t = {geo, scene, src, ver: 0, verT: 0};
}
// ver counts the changes, verT is the time of the last (envPropBuild redraws its maps once a change has settled)
function envShadowSync(T) {
  const now = performance.now();
  if (now - (T.syncT || 0) < 8) return;
  T.syncT = now;
  const G = T.geo.attributes.position.array, N = T.geo.attributes.normal.array;
  let ch = false;
  for (const s of T.src) {
    const A = s.g.attributes.position;
    if (!A || A.version === s.ver) continue;
    s.ver = A.version;
    const P = A.array, I = s.g.index ? s.g.index.array : null;
    for (let t = 0, o = s.off; t + 2 < s.n; t += 3, o += 9) {
      let d = false;
      for (let k = 0; k < 3; k++) {
        const q = (I ? I[t + k] : t + k) * 3;
        for (let j = 0; j < 3; j++) if (G[o + k * 3 + j] !== P[q + j]) { G[o + k * 3 + j] = P[q + j]; d = true; }
      }
      if (!d) continue;
      ch = true;
      const ux = G[o + 3] - G[o], uy = G[o + 4] - G[o + 1], uz = G[o + 5] - G[o + 2], wx = G[o + 6] - G[o], wy = G[o + 7] - G[o + 1], wz = G[o + 8] - G[o + 2];
      let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx; const l = Math.hypot(nx, ny, nz);
      if (l) { nx /= l; ny /= l; nz /= l; }
      for (let k = 0; k < 3; k++) { N[o + k * 3] = nx; N[o + k * 3 + 1] = ny; N[o + k * 3 + 2] = nz; }
    }
  }
  if (!ch) return;
  T.geo.attributes.position.needsUpdate = true; T.geo.attributes.normal.needsUpdate = true;
  T.geo.computeBoundingSphere(); T.ver++; T.verT = now;
}
function envShadowMats() {
  if (envShadowMats.m) return envShadowMats.m;
  // cut-out texels let the lamp through (the church's candles are one flat quad, clear between the candles)
  const dist = new THREE.ShaderMaterial({side: THREE.DoubleSide, uniforms: {L: {value: new THREE.Vector3()}, far: {value: 1}, map: {value: null}},
    vertexShader: 'attribute float tex; varying vec3 vP; centroid varying vec2 vUv; varying float vT; void main() { vP = position; vUv = uv; vT = tex; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 L; uniform float far; uniform sampler2D map; varying vec3 vP; centroid varying vec2 vUv; varying float vT;\n' +
      'void main() { if (vT > 0.5 && texture2D(map, vUv).a < 0.5) discard; gl_FragColor = vec4(length(vP - L) / far, 0.0, 0.0, 1.0); }'});
  // the actor's silhouette (r = 0 on a white clear) and its nearest distance from the lamp in g, over n0 .. n0 + rg (the
  // band SH_FRAG reads back: k.x -/+ 1.5 x SH_BODY), so only what lies beyond the actor takes its shadow (BUGS 19)
  const mask = new THREE.ShaderMaterial({side: THREE.DoubleSide, uniforms: {L: {value: new THREE.Vector3()}, n0: {value: 0}, rg: {value: 1}},
    vertexShader: 'varying vec3 vP; void main() { vP = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0); }',
    fragmentShader: 'uniform vec3 L; uniform float n0; uniform float rg; varying vec3 vP;\n' +
      'void main() { gl_FragColor = vec4(0.0, clamp((length(vP - L) - n0) / rg, 0.0, 1.0), 0.0, 1.0); }'});
  return envShadowMats.m = {dist, mask};
}
const SH_PCF = !/[?&]shnopcf\b/.test(location.search);
// shadow map size factor and smallest edge blur in map texels (shadowq.js SHQ, options envShadowRes / envShadowBlur, NOT THE GAME)
function shqRes() { return typeof SHQ !== 'undefined' ? SHQ.res : 1; }
function shqBlur() { return typeof SHQ !== 'undefined' ? SHQ.blur : 1; }
function shqARes() { return typeof SHQ !== 'undefined' && SHQ.ares ? SHQ.ares : shqRes(); }   // actors only (envShadowActorRes)
function shqABlur() { return typeof SHQ !== 'undefined' && SHQ.ablur ? SHQ.ablur : shqBlur(); }   // actors only (envShadowActorBlur)
function shqSig() { return '|q' + shqRes() + ',' + shqBlur(); }
const SH_FRAG = `
uniform mat4 lvp[3]; uniform vec3 lp[3]; uniform vec3 lf[3]; uniform vec4 lk[3]; uniform float lt[3];
uniform sampler2D dep0, dep1, dep2, msk0, msk1, msk2; uniform vec4 blob; uniform float body; uniform float shRes, shBlur;
uniform sampler2D cmap; centroid varying vec2 vUv; varying float vT;
varying vec3 vP; varying vec3 vN;
#include <common>
#include <logdepthbuf_pars_fragment>
// lk: x = distance lamp->waist, y = far, z = alpha, w = lamp falloff radius r0; lt = texel size per unit of distance
// A mask sample: the actor's share of the texel (1 - r), counted only when the actor's distance there (g over the
// cleared 1: dn = (g - r) / (1 - r)) is nearer the lamp than the point. Without it a wall or door between the lamp and
// the actor took the actor's shadow on its lamp-facing side (BUGS 19, 16/7: the Hunter's silhouette on the front of the
// closed door from the far lamp on the player's side).
float mskOcc(vec4 t, float lim) { float p = 1.0 - t.r; if (p < 0.004) return 0.0; return (t.g - t.r) / p < lim ? p : 0.0; }
float lampShade(mat4 m, vec3 L, vec3 f, vec4 k, float tx, sampler2D dep, sampler2D msk) {
  if (k.z <= 0.001) return 1.0;
  vec3 d = vP - L; float dist = length(d);
  float cosT = dot(vN, -d) / dist;
  if (cosT <= 0.0) return 1.0;                                  // faces away from the lamp: unlit by it anyway
  float z = dot(d, f);
  if (z < k.x - body) return 1.0;                               // between the lamp and the actor
  vec4 c = m * vec4(vP, 1.0);
  if (c.w <= 0.0) return 1.0;
  vec2 uv = c.xy / c.w * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 1.0;
  float bias = 30.0 + dist * tx * 2.0 / max(0.1, cosT);
  // the lamp does not reach this point: the distance test filtered, 3x3 texels with bilinear weights (weight 9), so an
  // edge where a table or a corner takes over is a ramp, not the map's nearest-texel stairs (2026-11-22, C/10D under
  // the table). ?shnopcf = the single nearest test (A/B).
  float reach = 0.0;
  ${SH_PCF ? `vec2 pp = uv * shRes - 0.5, b0 = floor(pp), fr = pp - b0;
  // 2x2 bilinear PCF, 4 taps (2026-11-23): the 4x4 version (16 taps x 3 lamps per pixel) is the suspect for the GTX 1050 Ti at 92 % at
  // 1080p; the ramp is one texel wide instead of three, still no nearest-texel stairs
  vec4 tz = vec4(texture2D(dep, (b0 + vec2(0.5, 0.5)) / shRes).r, texture2D(dep, (b0 + vec2(1.5, 0.5)) / shRes).r,
                 texture2D(dep, (b0 + vec2(0.5, 1.5)) / shRes).r, texture2D(dep, (b0 + vec2(1.5, 1.5)) / shRes).r);
  vec4 st = step(vec4(dist), tz * k.y + bias);
  reach = mix(mix(st.x, st.y, fr.x), mix(st.z, st.w, fr.x), fr.y);` : 'reach = step(dist, texture2D(dep, uv).r * k.y + bias);'}
  if (reach <= 0.0) return 1.0;
  float lim = (dist - 40.0 - (k.x - 1.5 * body)) / (3.0 * body);
  // edge blur: at least shBlur map texels (1 = the old 0.004); above 1 the taps turn per pixel (no rings of copies)
  float rb = shBlur * 1.024 / shRes, r = clamp(rb + 0.04 * max(0.0, z - k.x) / k.x, rb, 0.046 + rb), s = mskOcc(texture2D(msk, uv), lim);
  float ra = clamp(shBlur - 1.0, 0.0, 1.0) * 6.283185 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  for (int i = 0; i < 8; i++) { float a = float(i) * 0.785398 + ra; s += mskOcc(texture2D(msk, uv + r * vec2(cos(a), sin(a))), lim); }
  for (int i = 0; i < 4; i++) { float a = float(i) * 1.570796 + 0.392699 + ra; s += mskOcc(texture2D(msk, uv + 0.5 * r * vec2(cos(a), sin(a))), lim); }
  float occ = s / 13.0;
  float fall = (1.0 + (k.x / k.w) * (k.x / k.w)) / (1.0 + (dist / k.w) * (dist / k.w));
  return 1.0 - k.z * occ * reach * sqrt(min(1.0, fall));
}
void main() {
#include <logdepthbuf_fragment>
  if (vT > 0.5 && texture2D(cmap, vUv).a < 0.01) discard;     // a cut-out texel the room does not draw (BUGS 30)
  float sh = lampShade(lvp[0], lp[0], lf[0], lk[0], lt[0], dep0, msk0) * lampShade(lvp[1], lp[1], lf[1], lk[1], lt[1], dep1, msk1)
           * lampShade(lvp[2], lp[2], lf[2], lk[2], lt[2], dep2, msk2);
  if (blob.w > 0.001 && vN.y < -0.7 && abs(vP.y - blob.y) < 150.0) { vec2 q = vP.xz - blob.xz; sh *= 1.0 - blob.w * exp(-dot(q, q) / 156800.0); }
  gl_FragColor = vec4(vec3(sh), 1.0);
}`;
function envShadowInit(a) {
  const U = {lvp: {value: [0, 1, 2].map(() => new THREE.Matrix4())}, lp: {value: [0, 1, 2].map(() => new THREE.Vector3())},
    lf: {value: [0, 1, 2].map(() => new THREE.Vector3())}, lk: {value: [0, 1, 2].map(() => new THREE.Vector4(1, 1, 0, 1))},
    lt: {value: [0, 0, 0]}, shRes: {value: SH_RES}, shBlur: {value: 1}, blob: {value: new THREE.Vector4()}, body: {value: SH_BODY}, otBias: {value: 0}, cmap: {value: null}};
  a.shSlot = [];
  for (let i = 0; i < SH_SLOTS; i++) {
    // one channel (R32F): the shader reads .r only; the RGBA32F target cleared and wrote 4x the bytes for the same values
    const dep = new THREE.WebGLRenderTarget(SH_RES, SH_RES, {format: THREE.RedFormat, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter});
    const msk = new THREE.WebGLRenderTarget(SH_RES, SH_RES, {minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter});
    U['dep' + i] = {value: dep.texture}; U['msk' + i] = {value: msk.texture};
    a.shSlot.push({dep, msk, cam: new THREE.PerspectiveCamera(60, 1, 10, 10000)});
  }
  // front side only, as the room draws: a thin wall's back face (seen from outside the building) stays clean
  const m = new THREE.ShaderMaterial({uniforms: U, blending: THREE.MultiplyBlending, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    // It must land on exactly the room's depth: the viewer's depth buffer is logarithmic (the logdepthbuf chunks), and
    // with the OT-order option on, the room's vertices are pulled toward the camera by their OT step (catalog_view.js
    // otShader, attribute otb); without the same pull the overlay failed the depth test on every wall.
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
attribute float otb; uniform float otBias; attribute float tex;
varying vec3 vP; varying vec3 vN; centroid varying vec2 vUv; varying float vT;
void main() { vP = position; vN = normal; vUv = uv; vT = tex; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  mvPosition.xyz -= normalize(mvPosition.xyz) * (otb * otBias); gl_Position = projectionMatrix * mvPosition;
#include <logdepthbuf_vertex>
}`,
    fragmentShader: SH_FRAG});
  a.shadow = new THREE.Mesh(new THREE.BufferGeometry(), m); a.shadow.renderOrder = 2; a.shadow.frustumCulled = false; a.shadow.userData.shadow = true;
  a.o.parent.add(a.shadow);
  // the actor alone for the mask pass: its own geometry at its own matrix (actor local -> game space)
  a.shMask = new THREE.Scene(); a.shMaskMesh = new THREE.Mesh(a.mesh.geometry, envShadowMats().mask);
  a.shMaskMesh.matrixAutoUpdate = false; a.shMask.add(a.shMaskMesh);
}
// Which room triangles a shadow of this actor can land on (BUGS 38, 2026-10-20). SH_FRAG leaves a point at 1.0 when it
// lies outside every drawn lamp's view (the four side planes of its camera: uv outside 0..1) and out of the contact
// blob's reach, and the overlay multiplies, so drawing only the rest gives the same picture. The whole room drawn once
// per actor cost ~4 ms of GPU each at 1868x932 in 3/1 (7 actors). A triangle's box is tested, which keeps every
// triangle that might be touched. The near and far planes are left out: the shader has its own tests there.
function envShadowBoxes(R) {
  if (R.bb && R.bbGeo === R.geo && R.bbVer === R.ver) return R.bb;
  const P = R.geo.attributes.position.array, n = P.length / 9 | 0, bb = new Float32Array(n * 6);
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    for (let k = 0; k < 3; k++) {
      const x = P[o + k * 3], y = P[o + k * 3 + 1], z = P[o + k * 3 + 2];
      if (k === 0) { bb[t * 6] = bb[t * 6 + 3] = x; bb[t * 6 + 1] = bb[t * 6 + 4] = y; bb[t * 6 + 2] = bb[t * 6 + 5] = z; continue; }
      if (x < bb[t * 6]) bb[t * 6] = x; if (x > bb[t * 6 + 3]) bb[t * 6 + 3] = x;
      if (y < bb[t * 6 + 1]) bb[t * 6 + 1] = y; if (y > bb[t * 6 + 4]) bb[t * 6 + 4] = y;
      if (z < bb[t * 6 + 2]) bb[t * 6 + 2] = z; if (z > bb[t * 6 + 5]) bb[t * 6 + 5] = z;
    }
  }
  R.bb = bb; R.bbGeo = R.geo; R.bbVer = R.ver; return bb;
}
const SH_STAT = {dist: 0, kept: 0};
// render() clears its target itself while autoClear is on (the usual state here), so a clear() before it cleared the
// target twice: ~85 us per 256x256 float target, ~24 targets a frame
function shClear() { if (!renderer.autoClear) renderer.clear(); }   // distance maps drawn / kept from the cache (envShadow)
const SH_CULL = {fr: [0, 1, 2].map(() => new THREE.Frustum()), m: new THREE.Matrix4(), box: new THREE.Box3()};
function envShadowCull(a, R, U, nSlot) {
  if (!a.shGeo || a.shGeoSrc !== R.geo) {
    if (a.shGeo) a.shGeo.dispose();
    const g = a.shGeo = new THREE.BufferGeometry(); a.shGeoSrc = R.geo;
    for (const k in R.geo.attributes) g.setAttribute(k, R.geo.attributes[k]);
    const n = R.geo.attributes.position.count;
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(n), 1)); a.shIdxN = -1;
  }
  const bb = envShadowBoxes(R), n = bb.length / 6, I = a.shGeo.index.array, F = SH_CULL.fr, B = SH_CULL.box;
  for (let s = 0; s < nSlot; s++) {
    F[s].setFromProjectionMatrix(SH_CULL.m.copy(U.lvp.value[s]));
    F[s].planes[4].constant = F[s].planes[5].constant = 1e30;      // near and far: kept open
  }
  const bl = U.blob.value, bOn = bl.w > 0.001, BR = 1200;              // blob: < 1/510 past ~990 units (exp(-d^2/156800))
  let c = 0;
  for (let t = 0; t < n; t++) {
    const o = t * 6;
    let hit = bOn && bb[o + 1] < bl.y + 150 && bb[o + 4] > bl.y - 150 && bb[o] < bl.x + BR && bb[o + 3] > bl.x - BR && bb[o + 2] < bl.z + BR && bb[o + 5] > bl.z - BR;
    if (!hit && nSlot) {
      B.min.set(bb[o], bb[o + 1], bb[o + 2]); B.max.set(bb[o + 3], bb[o + 4], bb[o + 5]);
      for (let s = 0; s < nSlot && !hit; s++) hit = F[s].intersectsBox(B);
    }
    if (hit) { I[c++] = t * 3; I[c++] = t * 3 + 1; I[c++] = t * 3 + 2; }
  }
  a.shGeo.setDrawRange(0, c); a.shGeo.index.needsUpdate = true;
  a.shGeo.boundingSphere = R.geo.boundingSphere;
  return c;
}
function envShadow(a, on, probe) {
  if (!a.shadow) { if (!on) return; envShadowInit(a); }
  a.shadow.visible = on && a.o.visible;
  if (!a.shadow.visible) return;
  const o = a.o.position, fl = o.y;                            // feet (game y is down)
  // Every fitted lamp darkens by its share of the light reaching the actor, eased over ~0.25 s (a.shA, per lamp; -1 =
  // the contact blob used where no lamp reaches): a lamp that takes over or drops out fades instead of popping. The
  // three strongest are drawn.
  const now = performance.now(), ease = 1 - Math.exp(-Math.min(0.2, (now - (a.shT || now)) / 1000) / 0.25); a.shT = now;
  if (!a.shA || a.shAid !== ENVL.id) { a.shA = new Map(); a.shAid = ENVL.id; }
  const all = envLightsAt(o.x, fl - 900, o.z), tw = all.reduce((t, q) => t + q.w, 0);
  const l2 = (probe[0] + probe[1] + probe[2]) / 3, strength = Math.min(0.8, 0.4 + 0.45 * l2);
  const lit = Math.min(1, tw / 0.15), tgt = new Map([[-1, strength * (1 - lit)]]);
  for (const q of all) tgt.set(ENVL.fit.lights.indexOf(q.l), strength * lit * Math.pow(q.w / tw, 0.7));
  for (const [i] of a.shA) if (!tgt.has(i)) tgt.set(i, 0);
  for (const [i, v] of tgt) { const c = a.shA.has(i) ? a.shA.get(i) : (i === -1 || !a.shAinit ? v : 0); a.shA.set(i, c + (v - c) * (a.shAinit ? ease : 1)); }
  a.shAinit = true;
  let draw = [...a.shA].filter(([i, v]) => v > 0.01).sort((p, q) => q[1] - p[1]).slice(0, 3);
  // Option envShadowOne (NOT THE GAME, user 2026-11-25: "the zombie in shadow splits in multiple instances depending on
  // positions ... keep it to one shadow that changes its angle depending on the position"): the lamps' eased shares above
  // blended into one lamp (position and falloff weighted as below; darkness = the shares' sum, at most this spot's strength), so
  // one shadow turns as the actor walks between lamps. The blended position is rounded to 25 units so the cached distance
  // map is redrawn only when it moves that far. Off = a shadow per lamp, the three strongest.
  let one = null;
  if (envOpt('envShadowOne')) {
    const ls = [...a.shA].filter(([i, v]) => i >= 0 && v > 0.001 && ENVL.fit.lights[i]);
    // position weights: the light each lamp brings here, squared (share^(1/0.7) undoes the flattening above), so the
    // nearest lamp leads and the others only turn the shadow (8/124 between two lamps 3000 apart: equal pull halfway)
    const sv = ls.reduce((t, [, v]) => t + v, 0), wt = ls.map(([, v]) => Math.pow(v, 2 / 0.7)), sw = wt.reduce((t, v) => t + v, 0);
    if (sv > 0.01 && sw > 0) {
      let x = 0, y = 0, z = 0, r0 = 0;
      ls.forEach(([i], k) => { const l = ENVL.fit.lights[i], v = wt[k]; x += l.cx * v; y += l.cy * v; z += l.cz * v; r0 += l.r0 * v; });
      const q = v => Math.round(v / sw / 25) * 25;
      one = {cx: q(x), cy: q(y), cz: q(z), r0: r0 / sw};
      draw = draw.filter(([i]) => i < 0).concat([['one', Math.min(strength, sv)]]);
    }
  }
  const R = envShadowRoom(), U = a.shadow.material.uniforms, M = envShadowMats();
  U.otBias.value = (!$('otbias') || $('otbias').checked) ? OT_BIAS_UNITS : 0;
  U.cmap.value = cur && cur.tex || null;                         // the room's atlas: its cut-out texels take no shadow
  U.blob.value.set(o.x, fl, o.z, 0);
  a.o.updateMatrix(); a.shMaskMesh.geometry = a.mesh.geometry; a.shMaskMesh.matrix.copy(a.o.matrix); a.shMaskMesh.matrixWorldNeedsUpdate = true;
  // a mesh drawn with the actor (the Tyrant's legs, rec16.js r16LegsLight) joins its mask at its own matrix
  const X = a.shExtra, xOn = !!X && X.visible && !!X.parent && X.parent.visible;
  if (xOn && !a.shMaskX) { a.shMaskX = new THREE.Mesh(X.geometry, M.mask); a.shMaskX.matrixAutoUpdate = false; a.shMask.add(a.shMaskX); }
  if (a.shMaskX) {
    a.shMaskX.visible = xOn;
    if (xOn) {
      X.updateWorldMatrix(true, false); a.o.parent.updateWorldMatrix(true, false);
      a.shMaskX.geometry = X.geometry; a.shMaskX.matrix.copy(a.o.parent.matrixWorld).invert().multiply(X.matrixWorld); a.shMaskX.matrixWorldNeedsUpdate = true;
    }
  }
  // The body the lamp's view must hold: the actor's own box at this pose (with the extra mesh), as a sphere, centre and
  // radius rounded so the cached distance map survives small motion. A fixed sphere (1000 round a point 900 above the
  // feet) fits a zombie (1839 tall) but not the Tyrant: his head and shoulders fell outside the map's square and the
  // shadow ended in straight cuts across the walls (user 2026-11-12, 2/1A5).
  const g0 = a.mesh.geometry; g0.computeBoundingBox();
  const bx = (a.shBox || (a.shBox = new THREE.Box3())).copy(g0.boundingBox).applyMatrix4(a.o.matrix);
  if (a.shMaskX && a.shMaskX.visible) { const gx = a.shMaskX.geometry; gx.computeBoundingBox(); bx.union(gx.boundingBox.clone().applyMatrix4(a.shMaskX.matrix)); }
  const sph = bx.getBoundingSphere(new THREE.Sphere()), old = window.SHBODYOLD;   // A/B: the old fixed sphere
  const body = old ? SH_BODY : Math.max(600, Math.ceil((sph.radius + 60) / 100) * 100);
  const wc = sph.center, w = old ? new THREE.Vector3(o.x, fl - 900, o.z) : new THREE.Vector3(Math.round(wc.x / 50) * 50, Math.round(wc.y / 50) * 50, Math.round(wc.z / 50) * 50);
  U.body.value = body;
  // map size / edge blur (shadowq.js, NOT THE GAME): a new size redraws the slot's maps
  const shR = Math.max(16, Math.round(SH_RES * shqARes()));
  for (const S0 of a.shSlot) if (S0.dep.width !== shR) { S0.dep.setSize(shR, shR); S0.msk.setSize(shR, shR); S0.dKey = null; }
  if (U.shRes) { U.shRes.value = shR; U.shBlur.value = shqABlur(); }
  const prevRT = renderer.getRenderTarget(), cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
  let slot = 0;
  for (const [i, alpha] of draw) {
    if (i < 0) { U.blob.value.w = alpha; continue; }
    const l = i === 'one' ? one : ENVL.fit.lights[i], S = a.shSlot[slot], cam = S.cam;
    const L = new THREE.Vector3(l.cx, l.cy, l.cz), f = w.clone().sub(L), zc = f.length() || 1; f.divideScalar(zc);
    cam.position.copy(L); cam.up.set(Math.abs(f.y) > 0.99 ? 1 : 0, Math.abs(f.y) > 0.99 ? 0 : 1, 0); cam.lookAt(w); cam.updateMatrixWorld();
    // The view's width: fitted to the actor's box (+60) as the lamp sees it, not to the sphere round it (2026-11-22, user:
    // "zombie shadows being cut off in hospital", C/10D). The sphere's half angle was capped at asin(0.95) = 71.8 deg, so
    // a zombie nearer than 1158 to a low lamp (C/10D's sits 1400 above the floor) ran out of the map and its shadow
    // ended in straight cuts across the wall; and the 143 deg view spread 256 texels so thin that the distance test
    // stepped in 55-unit stairs. The box needs 68 deg there where the sphere took 72; the cap is now 80 deg, reached only
    // with the lamp beside the body. Rounded up to 0.02 in tan so the cached distance map survives small motion.
    // window.SHSPHERE = the old sphere fit (A/B).
    let tq;
    if (window.SHSPHERE) tq = Math.tan(Math.asin(Math.min(0.95, body / zc)));
    else {
      const V = cam.matrixWorldInverse, pc = new THREE.Vector3(); tq = 0;
      for (let k = 0; k < 8 && tq < 5.67; k++) {
        pc.set(k & 1 ? bx.max.x + 60 : bx.min.x - 60, k & 2 ? bx.max.y + 60 : bx.min.y - 60, k & 4 ? bx.max.z + 60 : bx.min.z - 60).applyMatrix4(V);
        const z = -pc.z; tq = z < 10 ? 5.67 : Math.max(tq, Math.abs(pc.x) / z, Math.abs(pc.y) / z);
      }
      tq = Math.min(5.67, Math.ceil(tq * 50) / 50);
    }
    const half = Math.atan(tq), far = zc + SH_R;
    // The view starts just before the actor: a fitted lamp approximates baked light and often sits 100-500 units inside
    // a wall or fixture (every lamp of ROOM_0_000 did), which then filled the whole distance map and shadowed nothing.
    // Only what lies past the actor can stop its shadow, so nearer surfaces are left out.
    cam.fov = half * 360 / Math.PI; cam.near = Math.max(10, zc - 1.5 * body); cam.far = far; cam.updateProjectionMatrix();
    M.dist.uniforms.L.value.copy(L); M.dist.uniforms.far.value = far; M.dist.uniforms.map.value = cur.tex;
    M.mask.uniforms.L.value.copy(L); M.mask.uniforms.n0.value = zc - 1.5 * body; M.mask.uniforms.rg.value = 3 * body;
    renderer.setClearColor(0xffffff, 1);
    // Static shadow caching (as engines cache the static casters' map): the distance map depends only on the lamp, the
    // waist point (which fix the camera), the room copy and its atlas, so with all of them unchanged the slot's map is
    // what a redraw would give and is kept. Only the actor's mask, which animates, is drawn every frame.
    const tx = cur.tex, dk = i + ',' + tq + ',' + L.x + ',' + L.y + ',' + L.z + ',' + w.x + ',' + w.y + ',' + w.z + ',' + R.ver + ',' + (tx ? tx.id + ':' + tx.version : '-');
    if (window.SHNOCACHE || S.dKey !== dk || S.dR !== R) { renderer.setRenderTarget(S.dep); shClear(); renderer.render(R.scene, cam); S.dKey = dk; S.dR = R; SH_STAT.dist++; }
    else SH_STAT.kept++;
    renderer.setRenderTarget(S.msk); shClear(); renderer.render(a.shMask, cam);
    U.lvp.value[slot].multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    U.lp.value[slot].copy(L); U.lf.value[slot].copy(f); U.lk.value[slot].set(zc, far, alpha, l.r0); U.lt.value[slot] = 2 * Math.tan(half) / shR;
    slot++;
  }
  const nSlot = slot;
  for (; slot < SH_SLOTS; slot++) U.lk.value[slot].z = 0;
  renderer.setRenderTarget(prevRT); renderer.setClearColor(cc, ca);
  if (window.SHNOCULL) { if (a.shadow.geometry !== R.geo) a.shadow.geometry = R.geo; return; }   // A/B: the whole room
  const tc = window.SHPROF ? performance.now() : 0;
  if (a.shadow.geometry !== a.shGeo || !a.shGeo) { envShadowCull(a, R, U, nSlot); a.shadow.geometry = a.shGeo; }
  else envShadowCull(a, R, U, nSlot);
  if (tc) SH_STAT.cullMs = (SH_STAT.cullMs || 0) + performance.now() - tc;
}

// Enhanced mode's prop shadows (not the game): the room's furniture - chairs, benches, tables, crates, and flat
// cut-out items such as plants and railings - cast shadows from the same fitted lamps as the actors, by the same
// rules: only fixture lamps (r0 < 3000; in a room with none, its fills, envLightCasters) at least 300 units above the point, darkening by the lamp's eased share of the
// light there, the strength from the probe brightness, a penumbra that widens past the caster, nothing on a face
// turned away from the lamp.
// The room is one or two HMD parts with no object list, so the furniture is found from the geometry: triangles welded
// by position into connected pieces (the floor's triangles left out of the welding), and non-flat pieces whose boxes
// touch merge into one object. The piece with the largest extent is the shell. An object is a prop when it stands 150 units or
// more tall, under min(0.85 x the room's height, 3000), at most 6000 across, does not hang from the ceiling (its foot
// within 0.6 x the height of the floor), and is not a decal: a piece in a single plane counts only when 5% or more of
// its texels are cut out (a plant, a fence) or it is semi-transparent. Surveyed over every room (2026-10-04): 1720
// pieces, 258 of them flat (before the floor and merge rules of 2026-10-04). Walls and ceilings stay out of the
// welding too (BUGS 30, 2026-10-19), so a prop standing against one is its own piece.
// The lamps are static and so are the props, so the shadow maps are drawn once per room: per lamp a distance cube
// (PSH_RES a face) of the room seen from the lamp, the props flagged in G (1 opaque, 0.5 semi-transparent, cut-out
// texels discarded, additive and subtractive faces skipped). Only faces turned toward the lamp are drawn: a fitted
// lamp often sits a few hundred units inside a wall, which a two-sided pass would see everywhere. A point is in a
// prop's shadow when the nearest thing toward the lamp is a prop and the point lies beyond it. One overlay of the room
// draws them all.
const PSH_RES = 512, PSH_MAX = 6;
// Room objects the stage code slides about that are furniture, so they cast prop shadows of their own and the shadow
// follows them while they move (user 2026-11-01, C/0AD: "proper nice dynamic shadow appear under the moving ct scanner
// bed switching to baked one when done"). Room model coords, = the room objects (controls.js ROBJ_POSE). ROOM_C_0AD:
// coord 2 is the CT scanner's bed top (42 triangles, 700 above the floor, object 2: z 0 -> -2300 by script command
// 800F16DC), coord 3 the game's own subtractive shadow quad under it (8 floor triangles, flags 38; object 3: -> -2700),
// left as the game draws it. Before, the bed's vertices welded it to the gantry it slides through and the group, 2700
// tall, fell under the 'tall' rule: the bed cast nothing at all. A mover is welded and grouped only with its own coord.
// While a mover moves (envPropBuild: the room copy changed within 0.3 s) the cube maps are redrawn every frame with the
// mover where it is drawn and the overlay runs the per-pixel shader (PSH.live); once it has held for 0.3 s the maps are
// rebuilt and baked into the light map as for any settled change: the same shader, so the hand-over shows no jump.
const PSH_MOVERS = {ROOM_C_0AD: [2]};
// Objects loaded apart from the room mesh cast too (BUGS 30, 2026-10-19 "yes, both"): the item pickups (events.js
// evActors with an item record: keys, ammo, herbs, files) and the stage code's object-list models (gamevm.js GVM.fxm: the
// dartboard, the freezer carcasses, 3/5's cans, 13/4's drop). Each drawn one goes into the cube pass at its current pose
// (root space), opaque, both windings, its cut-out texels tested against its own texture. They count as
// props. The maps are redrawn when one of them moves and then holds still for 0.3 s (a pickup taken, a can knocked over);
// a spinning item is drawn as it stood then. PSH_EXTRAS = false: the room's own furniture only.
function envPropExtras() {
  const out = [];
  if (window.PSH_EXTRAS === false) return out;
  const vis = o => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
  // A picked-up item casts nothing, in any room, for the whole pickup (user 2026-11-11: "make it a rule to disable the
  // dynamic shadow of an object when it's picked up and rotating in the center of the screen"). The pickup 80087784
  // hangs the item under the view coordinate (its record's +0x1CC parent, worker `sup`, nonzero; gvmItemOpt uses the
  // same test), so it spun in the lamps' cube maps and threw a moving shadow on the room. Before, only the text box /
  // item menu turned it off (and every other item's shadow with it); the spin before and after the text still cast.
  const held = gvmHeldItems();
  for (const a of (typeof evActors !== 'undefined' ? evActors : [])) {
    const item = !!((a.e && a.e.item) || (a.meta && a.meta.id && a.meta.id.startsWith('ITEM'))) || snipers.has(a);
    // No pickup casts a dynamic shadow (NOT THE GAME's port feature off; user 2026-11-29: "Remove all pickup dynamic shadows
    // from enhanced lighting, turn them off for herbs, keys and other pickups"). PSH_ITEMS = true: the old item shadows (A/B).
    if (item && window.PSH_ITEMS === true && !held.has(a) && a.mesh && a.mesh.geometry.attributes.position && vis(a.mesh)) out.push({m: a.mesh, kind: 'item'});
  }
  if (typeof GVM !== 'undefined' && GVM.fxm) for (const e of GVM.fxm.values()) if (e && e.mesh && vis(e.mesh)) out.push({m: e.mesh, kind: 'fxm'});
  return out;
}
// the viewer actors the game holds as a picked-up item now: their record hangs under a coordinate (sup != 0)
function gvmHeldItems() {
  const s = new Set();
  if (typeof GVM === 'undefined' || !GVM.on || !GVM.B || !GVM.map) return s;
  for (const [k, a] of GVM.map) { const r = GVM.B.actors[k]; if (r && r.sup && (r.it !== undefined || (a.meta && a.meta.id && a.meta.id.startsWith('ITEM')) || (a.e && a.e.item))) s.add(a); }
  return s;
}
function envPropExtraSig() {
  let s = '';
  for (const {m} of envPropExtras()) { m.updateWorldMatrix(true, false); const e = m.matrixWorld.elements; s += m.id + ':' + Math.round(e[12] / 20) + ',' + Math.round(e[13] / 20) + ',' + Math.round(e[14] / 20) + ';'; }
  return s;
}
function envPropSplit() {
  const tris = [];                                     // [mesh, first vertex]
  for (const m of meshes) {
    const u = m.userData, g = m.geometry;
    if (!u || u.lit || u.glow || !g.userData.col || !g.attributes.position || g.userData.w42) continue;
    const nc = g.index ? g.index.count : g.attributes.position.count;   // corners (the mod's welded rooms are indexed)
    const pa = g.attributes.position.array, ix = g.index && g.index.array, at = v => (ix ? ix[v] : v) * 3;
    for (let t = 0; t + 2 < nc; t += 3) {              // a room fill's hidden game triangle is collapsed to a point: not a piece
      const a = at(t), b = at(t + 1), c = at(t + 2);
      if (pa[a] === pa[b] && pa[a] === pa[c] && pa[a + 1] === pa[b + 1] && pa[a + 1] === pa[c + 1] && pa[a + 2] === pa[b + 2] && pa[a + 2] === pa[c + 2]) continue;
      tris.push([m, t]);
    }
  }
  const nf = tris.length;
  const vtx = (m, v) => m.geometry.index ? m.geometry.index.array[v] : v;   // corner -> vertex
  const pos = (m, v) => { const j = vtx(m, v); return m.geometry.attributes.position.array.subarray(j * 3, j * 3 + 3); };
  const mov = new Set(PSH_MOVERS[cur.d && cur.d.id] || []), mcOf = t => { const c = tris[t][0].userData.cs[tris[t][1]]; return c && mov.has(c[3]) ? c[3] : -1; };
  const mplane = mov.size > 0 && envMovPlaneOn();      // the movers' shadow is envMovPlane's: out of the cube maps and the bake
  const T0 = cur.srcTex || cur.tex, A = cur.d.atlas, px = T0 && T0.image && T0.image.data, cols = A ? A.w / 256 : 1;   // source layout
  // The analysis below (which triangles are props, the pieces) is a pure function of the room's triangles, their corner
  // records, the texture's alpha and the options, so it is kept in the room-load cache (loadcache.js; 8/0BF 250-400 ms,
  // user 2026-11-25 "loading pretty long"). The key hashes every input it reads and this function's own source.
  let lkey = null, rec = null;
  if (typeof lcFind === 'function' && lcOn() && window.PSH_NOLC !== true) {
    const h = lcHasher(); h.str(lcSrc(ENVPROPSPLIT_SELF)); h.num(nf);
    let lm = null;
    for (const [m, t] of tris) {
      if (m !== lm) { lm = m; const g = m.geometry; h.arr(g.attributes.position.array); if (g.index) h.arr(g.index.array); h.num(-1); }
      const cs = m.userData.cs; for (let k = 0; k < 3; k++) { const c = cs[t + k]; h.num(t); h.num(c[3]); h.num(c[8]); h.num(c[9]); h.num(c[10]); h.num(c[14]); }
    }
    h.num(window.PSH_WALLS !== false ? 1 : 0); h.num(window.PSH_HTOPS === false ? 1 : 0); h.num(window.PSH_HPIECE !== false ? 1 : 0); h.num(window.PSH_ONTOP !== false ? 1 : 0);
    h.num(mplane ? 1 : 0); for (const c of mov) h.num(c); h.num(-2);
    for (const sc of (cur.d && cur.d.sections) || []) { h.str(String(sc.kind || '')); h.num(sc.base); h.num(sc.n); }
    h.num(A ? A.w : -1); h.num(px ? 1 : 0);
    // the texture enters only through the analysis's own samples (below: alpha < 128 at 15 points per triangle)
    if (px) for (const [m, v0] of tris) {
      const cs = m.userData.cs; if (cs[v0][8] < 0) continue;
      let bits = 0, nb = 0;
      for (let i = 0; i <= 4; i++) for (let j = 0; i + j <= 4; j++) {
        const w0 = i / 4, w1 = j / 4, w2 = 1 - i / 4 - j / 4, tu = w0 * cs[v0][9] + w1 * cs[v0 + 1][9] + w2 * cs[v0 + 2][9], tv = w0 * cs[v0][10] + w1 * cs[v0 + 1][10] + w2 * cs[v0 + 2][10];
        const x = (cs[v0][8] % cols) * 256 + Math.floor(tu), y = Math.floor(cs[v0][8] / cols) * 256 + Math.floor(tv);
        if (px[(y * A.w + x) * 4 + 3] < 128) bits |= 1 << nb; nb++;
      }
      h.num(bits);
    }
    lkey = h.key('ps'); rec = lcFind(lkey);
  }
  let cls, tpc, props, rej, pcs, shellInfo, H, floor, rmn, rmx;
  if (rec) {
    const unrle = (R, n, C) => { const o = new C(n); let i = 0; for (let j = 0; j < R.length; j += 2) { o.fill(R[j], i, i + R[j + 1]); i += R[j + 1]; } return o; };
    cls = unrle(rec.cls, nf, Float32Array); tpc = unrle(rec.tpc, nf, Int32Array);
    const c = JSON.parse(JSON.stringify(rec));   // props gets the extras appended below
    props = c.props; rej = c.rej; pcs = c.pcs; shellInfo = c.shell; H = c.H; floor = c.floor; rmn = c.mn; rmx = c.mx;
  } else {
  const par = new Int32Array(nf).map((_, i) => i), vmap = new Map();
  const find = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  // Floor triangles (all three corners within 20 of the room's lowest level, game y down) are left out of the welding:
  // a chair base, a desk or a cabinet standing on the floor shares the floor's vertices, which welded it into the shell,
  // so it cast nothing and only its raised parts did (ROOM_3_0AF: a chair's back and post, 400-924 up, their shadows
  // landing 400-1200 away from the chair; user 2026-10-04: "prop shadows look weird, casting at distance from their
  // parents"). A floor triangle stays a piece of its own, too flat to count as a prop.
  let fy = -1e9;
  for (const [m, v0] of tris) for (let k = 0; k < 3; k++) fy = Math.max(fy, pos(m, v0 + k)[1]);
  const onFloor = t => { for (let k = 0; k < 3; k++) if (pos(tris[t][0], tris[t][1] + k)[1] < fy - 20) return false; return true; };
  // The same for every large flat surface (BUGS 30, 2026-10-19): a cabinet, a shelf or a crate stack against a wall, or
  // a lamp on the ceiling, shares the wall's vertices and was welded into the shell, so it cast nothing (3/1AC: 746 of
  // 896 triangles in the shell, no prop). Triangles are grouped by plane (unit normal to 0.02, offset to 20 units); a
  // plane holding 4,000,000 square units or more (2000 x 2000: a wall, a ceiling, a pit floor) is structure and stays
  // out of the welding, and a vertical one only when it is also taller than any prop may be (min(0.85 x the room's
  // height, 3000), the prop rule below): the side of a 2645-tall machine (C/056) or a row of glass panels in one plane
  // (2/567) are furniture. PSH_WALLS = false: the floor rule only.
  // A horizontal one is structure only at the room's floor or ceiling level (within 20) or where it meets a structural
  // wall (the vertical rule above, boxes within 20): a raised floor or a ledge. A free-standing table top is furniture
  // (user 2026-11-12, 3/0AF: "you don't treat some meshes on the floor like props, so gaps and weird shine through
  // happens"): the desk row's tops, one plane at y -850 of about 2000 x 5600, passed the area rule and went to the
  // shell, so the lamp's cube map saw them as room (prop flag 0 at x -1100..-900 and 700..900 under the lamp) and the
  // floor under the desk's overhang got no shadow; only the sides and pedestals cast. PSH_HTOPS = false: as before.
  const big = new Uint8Array(nf), walls = [];          // walls: the big vertical planes [n, d] (wall fixtures below)
  if (window.PSH_WALLS !== false) {
    const pk = new Array(nf), area = new Map(), ys = new Map(), vert = new Map(), hor = new Map(), bb = new Map();
    let y0 = 1e9, y1 = -1e9;
    for (const [m, v0] of tris) for (let k = 0; k < 3; k++) { const y = pos(m, v0 + k)[1]; y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const tallMax = Math.min(0.85 * (y1 - y0), 3000);
    for (let t = 0; t < nf; t++) {
      const a = pos(tris[t][0], tris[t][1]), b = pos(tris[t][0], tris[t][1] + 1), c = pos(tris[t][0], tris[t][1] + 2);
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
      let n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx]; const l = Math.hypot(...n);
      if (!l) continue;
      n = n.map(x => x / l); const j = Math.abs(n[0]) > Math.abs(n[1]) ? (Math.abs(n[0]) > Math.abs(n[2]) ? 0 : 2) : (Math.abs(n[1]) > Math.abs(n[2]) ? 1 : 2);
      if (n[j] < 0) n = n.map(x => -x);                 // one sign per plane, either winding
      const d = n[0] * a[0] + n[1] * a[1] + n[2] * a[2];
      pk[t] = n.map(x => Math.round(x * 50)).join(',') + ',' + Math.round(d / 20);
      area.set(pk[t], (area.get(pk[t]) || 0) + l / 2);
      const e = ys.get(pk[t]) || [1e9, -1e9]; for (const q of [a, b, c]) { e[0] = Math.min(e[0], q[1]); e[1] = Math.max(e[1], q[1]); } ys.set(pk[t], e);
      vert.set(pk[t], Math.abs(n[1]) < 0.1); hor.set(pk[t], Math.abs(n[1]) > 0.99);
      const B = bb.get(pk[t]) || [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
      for (const q of [a, b, c]) for (let k = 0; k < 3; k++) { B[k] = Math.min(B[k], q[k]); B[k + 3] = Math.max(B[k + 3], q[k]); }
      bb.set(pk[t], B);
      if (!walls[pk[t]]) walls[pk[t]] = [n, d];
    }
    const sWall = k => vert.get(k) && area.get(k) >= 4e6 && ys.get(k)[1] - ys.get(k)[0] > tallMax;
    const sw = [...area.keys()].filter(sWall).map(k => bb.get(k));
    const touch = (A, W) => [0, 1, 2].every(k => A[k] <= W[k + 3] + 20 && W[k] <= A[k + 3] + 20);
    const sHor = new Map(), hStruct = k => {                 // a big horizontal plane: structure?
      if (!sHor.has(k)) { const B = bb.get(k); sHor.set(k, window.PSH_HTOPS === false || B[4] >= y1 - 20 || B[1] <= y0 + 20 || sw.some(W => touch(B, W))); }
      return sHor.get(k);
    };
    // A horizontal plane is judged per connected piece (user 2026-11-12, 3/149: "make better prop shadows"): the table
    // top (y -800, 3500 x 1000, 3.5e6) shares its plane with a counter against the far wall (x -3000..-2050) and a box
    // top; together 5.4e6 and a box reaching the wall, so the table went to the shell and the floor under it got no
    // shadow (light map 255 there). Pieces are welded by corner position within the plane; each gets its own area and box.
    // PSH_HPIECE = false: the whole plane as before.
    if (window.PSH_HPIECE !== false) {
      const hp = new Int32Array(nf).fill(-1), hpar = [], hfind = i => { while (hpar[i] !== i) i = hpar[i] = hpar[hpar[i]]; return i; }, hv = new Map();
      for (let t = 0; t < nf; t++) {
        if (!pk[t] || !hor.get(pk[t]) || area.get(pk[t]) < 4e6) continue;
        hp[t] = hpar.length; hpar.push(hp[t]);
        for (let k = 0; k < 3; k++) { const q = pos(tris[t][0], tris[t][1] + k), vk = pk[t] + '|' + Math.round(q[0]) + ',' + Math.round(q[2]);
          if (hv.has(vk)) { const a = hfind(hv.get(vk)), b = hfind(hp[t]); if (a !== b) hpar[a] = b; } else hv.set(vk, hp[t]); }
      }
      const pa2 = new Map(), pb2 = new Map();
      for (let t = 0; t < nf; t++) if (hp[t] >= 0) {
        const r = hfind(hp[t]), a = pos(tris[t][0], tris[t][1]), b = pos(tris[t][0], tris[t][1] + 1), c = pos(tris[t][0], tris[t][1] + 2);
        pa2.set(r, (pa2.get(r) || 0) + Math.abs((b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0])) / 2);
        const B = pb2.get(r) || [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
        for (const q of [a, b, c]) for (let k = 0; k < 3; k++) { B[k] = Math.min(B[k], q[k]); B[k + 3] = Math.max(B[k + 3], q[k]); }
        pb2.set(r, B);
      }
      const ps = new Map();
      for (const [r, B] of pb2) ps.set(r, pa2.get(r) >= 4e6 && (B[4] >= y1 - 20 || B[1] <= y0 + 20 || sw.some(W => touch(B, W))));
      for (let t = 0; t < nf; t++) if (hp[t] >= 0) { if (ps.get(hfind(hp[t]))) big[t] = 1; }
      for (let t = 0; t < nf; t++) if (hp[t] < 0 && pk[t] && area.get(pk[t]) >= 4e6 && (vert.get(pk[t]) ? sWall(pk[t]) : (!hor.get(pk[t]) || hStruct(pk[t])))) big[t] = 1;
    } else
    for (let t = 0; t < nf; t++) if (pk[t] && area.get(pk[t]) >= 4e6 && (vert.get(pk[t]) ? sWall(pk[t]) : (!hor.get(pk[t]) || hStruct(pk[t])))) big[t] = 1;
    for (const [k2, a2] of area) if (a2 >= 4e6 && vert.get(k2)) walls.push(walls[k2]);
  }
  for (let t = 0; t < nf; t++) for (let k = 0; k < 3; k++) {
    if (big[t] || onFloor(t)) break;
    const p = pos(tris[t][0], tris[t][1] + k), mc = mov.size ? mcOf(t) : -1, key = Math.round(p[0]) + ',' + Math.round(p[1]) + ',' + Math.round(p[2]) + (mc >= 0 ? '|' + mc : '');
    if (vmap.has(key)) { const a = find(vmap.get(key)), b = find(t); if (a !== b) par[a] = b; } else vmap.set(key, t);
  }
  const comp = new Map(); rmn = [1e9, 1e9, 1e9]; rmx = [-1e9, -1e9, -1e9];
  for (let t = 0; t < nf; t++) {
    const r = find(t), [m, v0] = tris[t], cs = m.userData.cs;
    const o = comp.get(r) || {tris: [], mn: [1e9, 1e9, 1e9], mx: [-1e9, -1e9, -1e9], semi: 0, smp: 0, clear: 0, nrm: null, planar: true, mc: mov.size ? mcOf(t) : -1};
    o.tris.push(t); if (big[t]) o.big = true;          // a wall / ceiling triangle: structure, never a prop
    const a = pos(m, v0), b = pos(m, v0 + 1), c = pos(m, v0 + 2);
    for (const q of [a, b, c]) for (let j = 0; j < 3; j++) { o.mn[j] = Math.min(o.mn[j], q[j]); o.mx[j] = Math.max(o.mx[j], q[j]); rmn[j] = Math.min(rmn[j], q[j]); rmx[j] = Math.max(rmx[j], q[j]); }
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
    let n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx]; const l = Math.hypot(...n);
    if (l) { n = n.map(x => x / l); const d = n[0] * a[0] + n[1] * a[1] + n[2] * a[2];
      if (Math.abs(n[1]) > 0.99) { const yk = Math.round(a[1] / 10); (o.hz = o.hz || new Map()).set(yk, (o.hz.get(yk) || 0) + l / 2); }
      if (!o.nrm) o.nrm = [...n, d]; else if (Math.abs(Math.abs(n[0] * o.nrm[0] + n[1] * o.nrm[1] + n[2] * o.nrm[2]) - 1) > 1e-3 || Math.abs(Math.abs(d) - Math.abs(o.nrm[3])) > 5) o.planar = false; }
    const fl = cs[v0][14]; if (fl & 4) o.semi++;
    if (px && cs[v0][8] >= 0) for (let i = 0; i <= 4; i++) for (let j = 0; i + j <= 4; j++) {
      const w = [i / 4, j / 4, 1 - i / 4 - j / 4], tu = w[0] * cs[v0][9] + w[1] * cs[v0 + 1][9] + w[2] * cs[v0 + 2][9], tv = w[0] * cs[v0][10] + w[1] * cs[v0 + 1][10] + w[2] * cs[v0 + 2][10];
      const x = (cs[v0][8] % cols) * 256 + Math.floor(tu), y = Math.floor(cs[v0][8] / cols) * 256 + Math.floor(tv);
      o.smp++; if (px[(y * A.w + x) * 4 + 3] < 128) o.clear++;
    }
    comp.set(r, o);
  }
  H = rmx[1] - rmn[1]; floor = rmx[1];
  // The shell is the piece with the largest extent, not the most triangles: with the floor out of the welding, 3/0AF's
  // desk (302 triangles) outnumbered its walls and ceiling (221) and was skipped as the shell.
  const ext = o => Math.hypot(o.mx[0] - o.mn[0], o.mx[1] - o.mn[1], o.mx[2] - o.mn[2]);
  const pieces = [...comp.values()], shell = pieces.reduce((s, o) => (!s || ext(o) > ext(s) ? o : s), null);
  // Pieces that are not flat and whose boxes touch (within 20) are one object: a swivel chair is five pieces (base,
  // post, seat, back) with no shared vertex. On their own the seat (50 tall) and the base (93) fell under the 150 rule
  // and only the back and post cast, the back's shadow landing well away from the chair.
  // Only pieces that could be a prop themselves merge: with the walls out of the welding, a wall's leftovers (a 3452-tall
  // corner block in 10/3A6) touched the furniture and the merged group failed the size rule, so none of it cast.
  const H0 = rmx[1] - rmn[1], fits = o => o.mx[1] - o.mn[1] <= Math.min(0.85 * H0, 3000) && Math.max(o.mx[0] - o.mn[0], o.mx[2] - o.mn[2]) <= 6000;
  const solid = pieces.filter(o => o !== shell && !o.planar && !o.big && fits(o)), gp = solid.map((_, i) => i);
  const gfind = i => { while (gp[i] !== i) i = gp[i] = gp[gp[i]]; return i; };
  // An object standing on a table top is not part of the table (user 2026-11-12, 3/0EB: "detach the lamp, the notes and
  // the pen with its holder from the desk top", then "You can't merge the lamp back into the desk"): a piece whose bottom
  // lies on another piece's top (within 20), inside its footprint, where that piece has a horizontal top of at least 4x
  // the piece's footprint and 500 x 500, stays its own object (a lamp's stem on the lamp's base is one lamp). A chair's post on its hub, a seat on its post: the lower top is small,
  // they still merge. Such a piece casts from 40 tall up (the phone is 100) instead of 150, being off the floor.
  const topA = (o, y) => { let s = 0; if (o.hz) for (const [yk, ar] of o.hz) if (Math.abs(yk * 10 - y) <= 10) s += ar; return s; };
  const rests = (a, b) => Math.abs(a.mx[1] - b.mn[1]) <= 20 && [0, 2].every(k => a.mn[k] >= b.mn[k] - 20 && a.mx[k] <= b.mx[k] + 20) &&
    topA(b, b.mn[1]) >= Math.max(250000, 4 * (a.mx[0] - a.mn[0]) * (a.mx[2] - a.mn[2]));
  for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
    const a = solid[i], b = solid[j];
    if (window.PSH_ONTOP !== false && (rests(a, b) || rests(b, a))) { (rests(a, b) ? a : b).onTop = true; continue; }
    if (a.mc === b.mc && [0, 1, 2].every(k => a.mn[k] <= b.mx[k] + 20 && b.mn[k] <= a.mx[k] + 20)) gp[gfind(i)] = gfind(j);   // a mover: its own coord only
  }
  const groups = new Map();
  solid.forEach((o, i) => {
    const r = gfind(i), g = groups.get(r);
    if (!g) { groups.set(r, Object.assign({}, o, {tris: o.tris.slice(), mn: o.mn.slice(), mx: o.mx.slice()})); return; }
    g.tris.push(...o.tris); g.semi += o.semi; g.onTop = g.onTop || o.onTop; g.smp += o.smp; g.clear += o.clear;
    for (let k = 0; k < 3; k++) { g.mn[k] = Math.min(g.mn[k], o.mn[k]); g.mx[k] = Math.max(g.mx[k], o.mx[k]); }
  });
  const list = [...groups.values(), ...pieces.filter(o => o !== shell && !o.big && (o.planar || !fits(o)))];
  cls = new Float32Array(nf); props = []; rej = [];   // rej: the pieces left out and why (BUGS 30 sweep)
  // The room objects the stage code moves (sections with a once / flag clip: a breakable wall, a door, the cable car)
  // are the room's own geometry, lit by its baked colours, not furniture: the game draws no shadow for them (16/7, VM
  // frames with the wall closed and broken: no floor change), and as a prop the closed wall cast the lamp behind it onto
  // the floor in front, 206101 px of the frame (BUGS 19, user 2026-10-18: "so that's not game native shadow but ours?").
  const robj = new Set();
  for (const sc of (cur.d && cur.d.sections) || []) if (sc.kind) for (let c = sc.base; c < sc.base + sc.n; c++) robj.add(c);
  const isRobj = o => robj.size && o.tris.some(t => robj.has(tris[t][0].userData.cs[tris[t][1]][3]));
  for (const o of list) {
    const s = o.mx.map((v, j) => v - o.mn[j]), cf = o.smp ? o.clear / o.smp : 0;
    const no = w => { rej.push({w, n: o.tris.length, s: s.map(Math.round), y: Math.round(floor - o.mx[1]), flat: o.planar, mn: o.mn.map(Math.round), mx: o.mx.map(Math.round), nrm: o.nrm && o.nrm.slice(0, 3).map(v => +v.toFixed(2))}); };
    if (mplane && o.mc >= 0) { no('mover (plane)'); continue; }
    if (isRobj(o)) { no('room object'); continue; }
    if (s[1] < (o.onTop ? 40 : 150)) { no('low'); continue; }
    if (s[1] > Math.min(0.85 * H, 3000)) { no('tall'); continue; }
    if (Math.max(s[0], s[2]) > 6000) { no('wide'); continue; }
    if (o.mx[1] < floor - 0.6 * H) { no('hangs'); continue; }   // hangs from the ceiling (game y is down)
    // A wall fixture (user 2026-11-02, 0/0 "no lamp shadows please"): a small piece fixed to a wall well off the floor (the
    // church's wall lamps, 16 / 10 triangles at y -2700..-2300 on x +-3500 and z 4250) is a lamp, and the game casts
    // nothing from it; as a prop it threw long streaks up the wall from the other lamps.
    if (o.mx[1] < floor - 1500 && Math.max(s[0], s[2]) <= 800 && walls.some(([n, d]) => {
      const lo = n[0] * (n[0] > 0 ? o.mn[0] : o.mx[0]) + n[1] * (n[1] > 0 ? o.mn[1] : o.mx[1]) + n[2] * (n[2] > 0 ? o.mn[2] : o.mx[2]);
      const hi = n[0] * (n[0] > 0 ? o.mx[0] : o.mn[0]) + n[1] * (n[1] > 0 ? o.mx[1] : o.mn[1]) + n[2] * (n[2] > 0 ? o.mx[2] : o.mn[2]);
      return lo <= d + 20 && hi >= d - 20; })) { no('wall fixture'); continue; }
    if (o.planar && cf < 0.05 && !o.semi) { no('decal'); continue; }   // a decal
    props.push({n: o.tris.length, flat: o.planar, cut: cf, mn: o.mn, mx: o.mx});
    for (const t of o.tris) cls[t] = o.planar ? 2 : 1;  // 2: a flat piece, cast from both sides
  }
  tpc = new Int32Array(nf);   // piece number + 1 per corner (envLampOwn)
  pieces.forEach((o, i) => { if (o !== shell) for (const t of o.tris) tpc[t] = i + 1; });
  pcs = pieces.map(o => o === shell || o.big ? null : {mn: o.mn, mx: o.mx});
  shellInfo = shell && {n: shell.tris.length, of: nf};
  if (lkey) {
    const rle = a => { const o = []; for (let i = 0; i < a.length;) { let j = i + 1; while (j < a.length && a[j] === a[i]) j++; o.push(a[i], j - i); i = j; } return o; };
    lcPut(lkey, JSON.parse(JSON.stringify({cls: rle(cls), tpc: rle(tpc), props, rej, pcs, shell: shellInfo, H, floor, mn: rmn, mx: rmx})));
  }
  }
  // the cube pass geometry: every shell and prop triangle, with its uv, prop flag and texture flag. The pass draws
  // front faces only, so a prop face the game draws from both sides (flag 8), or any face of a flat piece, goes in
  // twice, the second time wound the other way.
  const P = new Float32Array(nf * 18), UV = new Float32Array(nf * 12), G = new Float32Array(nf * 6), T = new Float32Array(nf * 6);
  const PC = new Float32Array(nf * 6);
  const SM = mov.size ? new Array(nf * 6) : null, SV = mov.size ? new Int32Array(nf * 6) : null;   // corner k: mesh, vertex
  const movT = [];                                     // the movers' triangles (mesh, 3 vertices) for envMovPlane
  let k = 0;
  for (let t = 0; t < nf; t++) {
    const [m, v0] = tris[t], cs = m.userData.cs, fl = cs[v0][14], bl = (fl >> 4) & 3;
    if ((fl & 4) && bl) continue;                       // additive / subtractive: light, not matter
    if (mplane && mcOf(t) >= 0) { movT.push([m, vtx(m, v0), vtx(m, v0 + 1), vtx(m, v0 + 2)]); continue; }
    const g = cls[t] ? ((fl & 4) ? 0.5 : 1) : 0, uv = m.geometry.attributes.uv.array;
    const ord = cls[t] && (cls[t] === 2 || (fl & 8)) ? [[0, 1, 2], [0, 2, 1]] : [[0, 1, 2]];
    for (const o of ord) for (const j of o) {
      P.set(pos(m, v0 + j), k * 3); const vj = vtx(m, v0 + j); UV[k * 2] = uv[vj * 2]; UV[k * 2 + 1] = uv[vj * 2 + 1];
      G[k] = g; T[k] = cs[v0][8] >= 0 ? 1 : 0; PC[k] = tpc[t]; if (SM) { SM[k] = m; SV[k] = vj; } k++;
    }
  }
  // the separately loaded objects (envPropExtras), baked into the room's space at their pose now: one geometry each,
  // drawn in the cube pass with its own texture (exs[].map), so a plant's cut-out leaves cast leaf shapes
  const toRoom = new THREE.Matrix4(), v = new THREE.Vector3(), exs = [];
  (meshes[0] && meshes[0].parent || root).updateWorldMatrix(true, false);
  const inv = new THREE.Matrix4().copy((meshes[0] && meshes[0].parent || root).matrixWorld).invert();
  for (const {m, kind} of (envPropDynOn() ? [] : envPropExtras())) {   // live instead: envPropDyn
    const g = m.geometry, pa = g.attributes.position.array, ua = g.attributes.uv && g.attributes.uv.array, ix = g.index && g.index.array;
    const nc = g.index ? g.index.count : g.attributes.position.count, nt = Math.floor(nc / 3);
    const mat = Array.isArray(m.material) ? m.material[0] : m.material, map = mat && mat.map && ua && window.PSH_EXTEX !== false ? mat.map : null;   // PSH_EXTEX = false: solid, for A/B
    const EP = new Float32Array(nt * 18), EU = new Float32Array(nt * 12);
    toRoom.multiplyMatrices(inv, m.matrixWorld);
    let q = 0; const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    for (let t = 0; t + 2 < nc; t += 3) for (const o of [[0, 1, 2], [0, 2, 1]]) for (const j of o) {
      const vi = ix ? ix[t + j] : t + j; v.set(pa[vi * 3], pa[vi * 3 + 1], pa[vi * 3 + 2]).applyMatrix4(toRoom);
      EP[q * 3] = v.x; EP[q * 3 + 1] = v.y; EP[q * 3 + 2] = v.z;
      if (ua) { EU[q * 2] = ua[vi * 2]; EU[q * 2 + 1] = ua[vi * 2 + 1]; }
      q++;
      mn[0] = Math.min(mn[0], v.x); mn[1] = Math.min(mn[1], v.y); mn[2] = Math.min(mn[2], v.z);
      mx[0] = Math.max(mx[0], v.x); mx[1] = Math.max(mx[1], v.y); mx[2] = Math.max(mx[2], v.z);
    }
    if (!q) continue;
    const eg = new THREE.BufferGeometry();
    eg.setAttribute('position', new THREE.BufferAttribute(EP, 3)); eg.setAttribute('uv', new THREE.BufferAttribute(EU, 2));
    eg.setAttribute('cls', new THREE.BufferAttribute(new Float32Array(q).fill(1), 1));
    eg.setAttribute('tex', new THREE.BufferAttribute(new Float32Array(q).fill(map ? 1 : 0), 1));
    exs.push({geo: eg, map, kind});
    props.push({n: q / 6, flat: false, cut: 0, mn, mx, extra: kind});
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P.subarray(0, k * 3), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(UV.subarray(0, k * 2), 2));
  geo.setAttribute('cls', new THREE.BufferAttribute(G.subarray(0, k), 1));
  geo.setAttribute('tex', new THREE.BufferAttribute(T.subarray(0, k), 1));
  geo.setAttribute('pc', new THREE.BufferAttribute(PC.subarray(0, k), 1));
  return {geo, exs, props, rej, pcs, shell: shellInfo, H, floor, mn: rmn, mx: rmx, src: SM && {m: SM, v: SV.subarray(0, k), k}, mov: mplane ? movT : null};
}
const ENVPROPSPLIT_SELF = envPropSplit;   // loadcache.js key: this function's own source, not a wrapper's
const PSH_FADE = !/[?&]pshnofade\b/.test(location.search);
const PSH_FRAG = `
uniform samplerCube cub0, cub1, cub2, cub3, cub4, cub5; uniform vec4 lpo[6]; uniform vec4 lpa[6];
uniform sampler2D probe; uniform vec4 pb; uniform float dbg; uniform float pshTx, pshBlur;
uniform sampler2D cmap; centroid varying vec2 vUv; varying float vT;
varying vec3 vP; varying vec3 vN;
#include <common>
#include <logdepthbuf_pars_fragment>
// lpo: xyz = lamp, w = far; lpa: x = I, y = r0, z = on, w = over a floor (envLampOverFloor: lights every face turned to it)
float propOcc(samplerCube c, vec3 L, float far, vec3 d, float dist, float cosT) {
  vec3 dir = d / dist, t1 = normalize(cross(dir, abs(dir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))), t2 = cross(dir, t1);
  float bias = 30.0 + dist * pshTx * 2.0 / max(0.1, cosT);
  vec4 s0 = textureCube(c, dir);
  if (dbg > 0.5 && s0.g < 0.01) return abs(s0.r * far - dist) > bias ? -1.0 : 0.0;
  // edge blur: at least pshBlur cube texels (1 = the old 0.004 rad); above 1 the taps turn per pixel
  float rb = pshBlur * 1.024 * pshTx, r0 = s0.g > 0.01 ? s0.r * far : dist, r = clamp(rb + 0.04 * max(0.0, dist - r0) / max(r0, 1.0), rb, 0.046 + rb), occ = 0.0;
  float ra = clamp(pshBlur - 1.0, 0.0, 1.0) * 6.283185 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  for (int i = 0; i < 13; i++) {
    float a = float(i) * 0.785398 + ra, k = i == 0 ? 0.0 : (i < 9 ? 1.0 : 0.5);
    if (i >= 9) a = float(i - 9) * 1.570796 + 0.392699 + ra;
    vec4 s = i == 0 ? s0 : textureCube(c, normalize(dir + k * r * (cos(a) * t1 + sin(a) * t2)));
    if (s.g > 0.01 && dist > s.r * far + bias) occ += s.g;
  }
  return occ / 13.0;
}
#ifdef PSH_DYN
uniform vec4 exs[8]; uniform float exn;
#endif
void main() {
#include <logdepthbuf_fragment>
#ifdef PSH_DYN
  // exs: each extra's centre and radius (envPropDyn). A pixel can be shadowed by an extra only when its ray to a lamp
  // passes within that radius of it, plus the edge filter's spread (propOcc samples up to 0.05 rad round the ray: at
  // the extra, t from the lamp, that is 0.05 t; 0.06 t + 50 here)
  if (exn > 0.5) { bool near = false;
    for (int j = 0; j < 6; j++) { if (lpa[j].z < 0.5) continue;
      vec3 L = lpo[j].xyz, d = vP - L; float len = length(d); vec3 u = d / len;
      for (int i = 0; i < 8; i++) { if (float(i) >= exn) break;
        vec3 w = exs[i].xyz - L; float t = clamp(dot(w, u), 0.0, len); vec3 e = w - u * t;
        float m = exs[i].w + 0.06 * t + 50.0; if (dot(e, e) < m * m) { near = true; break; } }
      if (near) break; }
    if (!near) discard; }
#endif
  if (vT > 0.5 && texture2D(cmap, vUv).a < 0.01) discard;     // a cut-out texel the room does not draw (BUGS 30)
  vec4 pr = texture2D(probe, (vP.xz - pb.xy) * pb.zw);
  float strength = min(0.8, 0.4 + 0.45 * pr.r), tw = 0.0, w[6];
  w[0] = 0.0; w[1] = 0.0; w[2] = 0.0; w[3] = 0.0; w[4] = 0.0; w[5] = 0.0;
  for (int i = 0; i < 6; i++) {
    if (lpa[i].z < 0.5 || (lpa[i].w < 0.5 && lpo[i].y > vP.y - 300.0)) continue;    // above the point by 300 (game y is down), unless over a floor
    float d = length(vP - lpo[i].xyz); w[i] = lpa[i].x / (1.0 + (d / lpa[i].y) * (d / lpa[i].y)); tw += w[i];
  }
  if (tw <= 0.0) discard;
  float lit = min(1.0, tw / 0.15), sh = 1.0, bad = 0.0;
  for (int i = 0; i < 6; i++) {
    if (w[i] <= 0.0) continue;
    vec3 d = vP - lpo[i].xyz; float dist = length(d), cosT = dot(vN, -d) / dist;
    if (cosT <= 0.0) continue;
    float o = 0.0;
    if (i == 0) o = propOcc(cub0, lpo[0].xyz, lpo[0].w, d, dist, cosT);
    else if (i == 1) o = propOcc(cub1, lpo[1].xyz, lpo[1].w, d, dist, cosT);
    else if (i == 2) o = propOcc(cub2, lpo[2].xyz, lpo[2].w, d, dist, cosT);
    else if (i == 3) o = propOcc(cub3, lpo[3].xyz, lpo[3].w, d, dist, cosT);
    else if (i == 4) o = propOcc(cub4, lpo[4].xyz, lpo[4].w, d, dist, cosT);
    else o = propOcc(cub5, lpo[5].xyz, lpo[5].w, d, dist, cosT);
    if (o < 0.0) { bad = 1.0; continue; }
    // the shadow takes away light that falls at cosT: it fades out toward the terminator (2026-11-22, "AO brings out
    // facets on models"). It was all or nothing at cosT 0, so on a rounded prop (a sofa, a lamp base, a shade) the facets
    // just turned to the lamp were shadowed by the prop's own far side and their neighbours turned away were not: a
    // checkerboard of flat facets. ?pshnofade = the old switch (A/B).
    sh *= 1.0 - strength * lit * pow(w[i] / tw, 0.7) * o * ${PSH_FADE ? 'smoothstep(0.0, 0.35, cosT)' : '1.0'};
  }
  if (dbg > 0.5) { gl_FragColor = bad > 0.0 ? vec4(1.0, 0.3, 0.3, 1.0) : vec4(0.6, 1.0, 0.6, 1.0); return; }
  gl_FragColor = vec4(vec3(sh), 1.0);
}`;
const PSH = {key: null, cubes: [], ov: null, split: null};
// NOT THE GAME (user 2026-10-22: "did you see that lamp post shadow being incomplete"; "don't remove shadows, I want
// realistic shadows from props"). PSH_FRAG let a lamp light (and so shadow) only points 300 or more below it, the
// actors' rule (envLightsAt: a lamp at or below the waist casts nothing down). On a wall that cut a prop's shadow off
// flat at the lamp's height less 300: ROOM_7_0E2's street lamp is fitted at (-1399, -1180, 5741), beside its post
// (x -2670..-2310, 0..2699 up) and lower than its head (the fit has no occlusion and the baked light is brightest on the
// post, L 1.99 at 780-864 up), so the post's shadow on the wall behind it (x -3000) stopped at 880 up: the lower post
// shadowed the wall, the upper post and the head nothing (power-on cards, hp3d, and in play). A point light lights
// what lies above it as well, so a lamp that stands over a floor of the room (a face turning up, under the lamp in plan,
// 300 or more below it) now lights, and its props shadow, every face turned toward it at any height; the cube map
// decides what is hidden. The rule stays for a lamp with no floor under it (fitted below the room or outside it, e.g.
// 2/1A5's y 49800, 1/076's 20000): it still lights only what lies 300 below it, as before. PSH_OVERFLOOR = false: the
// old rule for every lamp (A/B). Measured in the baked light map on that wall (x -3000, z 5200-5700): before, shadow
// texels (56-57 of 255) at 300 and 600 up and none from 900 up; now the shaft's shadow runs on through 900-2700 (57-73)
// and the head's wider one at 3000-3300 (62-64). Over 61 rooms with props and lamps the shadowed light-map texels grow
// in 45 (shadows carried on up walls past their lamps' height: 7/000 x2.1, 9/0C8 x2.8, D/16E x3.8, 10/2D2 +60%); 16
// are unchanged (no lamp over a floor). One visible kind: a door hood over two wall lamps (7/000, 10080/-2010/3100)
// now shadows the facade above it, as a hood over a lamp does.
function envLampOverFloor(geo, l) {
  if (window.PSH_OVERFLOOR === false) return false;
  const P = geo.attributes.position.array, x = l.cx, z = l.cz;
  for (let o = 0; o + 8 < P.length; o += 9) {
    const ax = P[o], ay = P[o + 1], az = P[o + 2], bx = P[o + 3], by = P[o + 4], bz = P[o + 5], cx = P[o + 6], cy = P[o + 7], cz = P[o + 8];
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, nl = Math.hypot(nx, ny, nz);
    if (!nl || Math.abs(ny) < 0.7 * nl) continue;                  // not a floor-like face (either winding)
    const d = ux * vz - uz * vx; if (!d) continue;                 // plan barycentrics
    const s = ((x - ax) * vz - (z - az) * vx) / d, t = (ux * (z - az) - uz * (x - ax)) / d;
    if (s < 0 || t < 0 || s + t > 1) continue;
    if (ay + s * uy + t * vy > l.cy + 300) return true;            // under the lamp by 300 (game y is down)
  }
  return false;
}
// The lamps' cube maps of the prop pass (sc: the split's geometry and the extras): R = distance / far, G = prop.
// A lamp's own fixture casts nothing for that lamp (2026-11-22, user's game-mode recording: "AO brings out facets on
// models"). A table lamp's light sits inside its shade (0/0FF: the rebuilt 12-sided shade, mods/roomfill), so the
// shade's sides threw their outline onto the wall and desk as hard polygonal wedges; the game lights that wall (its
// vertex colours are brightest there): the shade is translucent. The piece whose box holds the lamp (within 30, at most
// 1500 across: a shade or a bulb housing, not a cabinet) is left out of that lamp's cube map; everything else still casts.
function envLampOwn(sp, l) {
  if (!sp.pcs || window.PSH_OWN === false) return 0;
  let best = 0, bs = Infinity;
  sp.pcs.forEach((o, i) => {
    if (!o) return;
    const L = [l.cx, l.cy, l.cz], e = Math.max(o.mx[0] - o.mn[0], o.mx[1] - o.mn[1], o.mx[2] - o.mn[2]);
    if (e > 1500 || e >= bs) return;
    for (let k = 0; k < 3; k++) if (L[k] < o.mn[k] - 30 || L[k] > o.mx[k] + 30) return;
    best = i + 1; bs = e;
  });
  return best;
}
function envPropCubes(sp, lamps, sc) {
  const U = PSH.ov.material.uniforms, M = PSH.cubeMat;
  const pres = Math.max(16, Math.round(PSH_RES * shqRes()));   // shadowq.js (NOT THE GAME)
  if (U.pshTx) { U.pshTx.value = 2 / pres; U.pshBlur.value = shqBlur(); }
  const prevRT = renderer.getRenderTarget(), cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
  renderer.setClearColor(0xff0000, 1);                  // R = far, G = no prop
  for (let i = 0; i < PSH_MAX; i++) {
    const l = lamps[i];
    if (!l) { U.lpa.value[i].z = 0; U['cub' + i].value = (PSH.cubes[0] && PSH.cubes[0].rt.texture) || null; continue; }
    if (PSH.cubes[i] && PSH.cubes[i].rt.width !== pres) { PSH.cubes[i].rt.dispose(); PSH.cubes[i] = null; }
    if (!PSH.cubes[i]) { const rt = new THREE.WebGLCubeRenderTarget(pres, {type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false});
      PSH.cubes[i] = {rt, cam: new THREE.CubeCamera(5, 100, rt)}; }
    const C = PSH.cubes[i], far = Math.hypot(sp.mx[0] - sp.mn[0], sp.mx[1] - sp.mn[1], sp.mx[2] - sp.mn[2]) + 2000;
    for (const c of C.cam.children) { c.far = far; c.updateProjectionMatrix(); }
    C.cam.position.set(l.cx, l.cy, l.cz); C.cam.updateMatrixWorld(true);
    M.uniforms.L.value.set(l.cx, l.cy, l.cz); M.uniforms.far.value = far; M.uniforms.own.value = envLampOwn(sp, l);
    C.cam.update(renderer, sc);
    U['cub' + i].value = C.rt.texture; U.lpo.value[i].set(l.cx, l.cy, l.cz, far); U.lpa.value[i].set(l.I, l.r0, 1, envLampOverFloor(sp.geo, l) ? 1 : 0);
  }
  renderer.setRenderTarget(prevRT); renderer.setClearColor(cc, ca);
}
// A mover is moving (PSH_MOVERS): the cube geometry takes the room meshes' corners as they are drawn now and the cube maps
// are redrawn; the overlay runs the per-pixel shader until the settled rebuild bakes the light map again.
function envPropMove() {
  const sp = PSH.split, S = sp.src, A = sp.geo.attributes.position, P = A.array;
  for (let k = 0; k < S.k; k++) { const a = S.m[k].geometry.attributes.position.array, j = S.v[k] * 3; P[k * 3] = a[j]; P[k * 3 + 1] = a[j + 1]; P[k * 3 + 2] = a[j + 2]; }
  A.needsUpdate = true; sp.geo.computeBoundingSphere();
  envPropCubes(sp, PSH.lampsL || [], PSH.cubeScene);
  PSH.live = true; PSH.liveN = (PSH.liveN | 0) + 1;
}
function envPropBuild() {
  // a moved room object redraws the maps once its pose has held for 0.3 s (a looping animation never redraws them)
  const R0 = envShadowRoom(), pv = performance.now() - R0.verT > 300 ? R0.ver : (PSH.pv === undefined ? R0.ver : PSH.pv);
  const now = performance.now(), es = envPropDynOn() ? '' : envPropExtraSig();
  if (es !== PSH.esCur) { PSH.esCur = es; PSH.esT = now; }
  if (PSH.esUse === undefined || now - PSH.esT > 300) PSH.esUse = PSH.esCur;
  const id = cur && cur.d && cur.d.id, key = id + '|' + meshes.length + '|' + ENVL.id + '|' + pv + '|' + PSH.esUse + shqSig();
  if (PSH.key === key) {
    if (R0.ver !== PSH.pv && PSH.split && PSH.split.src && !PSH.split.mov && PSH.cubeScene && PSH_MOVERS[id] && window.PSH_MOVE !== false) envPropMove();
    return PSH.ov;
  }
  PSH.key = key; PSH.pv = pv; PSH.live = false;
  const sp = PSH.split = envPropSplit();
  if (!PSH.cubeMat) PSH.cubeMat = new THREE.ShaderMaterial({side: THREE.FrontSide,
    uniforms: {L: {value: new THREE.Vector3()}, far: {value: 1}, map: {value: null}, ck: {value: 1}, own: {value: 0}},
    vertexShader: 'attribute float cls; attribute float tex; attribute float pc; uniform float ck; varying vec3 vP; centroid varying vec2 vUv; varying float vC; varying float vT; varying float vPc;\n' +
      'void main() { vP = (modelMatrix * vec4(position, 1.0)).xyz; vUv = uv; vC = cls * ck; vT = tex; vPc = pc; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 L; uniform float far; uniform sampler2D map; uniform float own; varying vec3 vP; centroid varying vec2 vUv; varying float vC; varying float vT; varying float vPc;\n' +
      'void main() { if (own > 0.5 && abs(vPc - own) < 0.5) discard; if (vT > 0.5 && texture2D(map, vUv).a < 0.5) discard; gl_FragColor = vec4(length(vP - L) / far, vC, 0.0, 1.0); }'});
  const M = PSH.cubeMat; M.uniforms.map.value = cur.tex;
  const sc = new THREE.Scene(); sc.add(new THREE.Mesh(sp.geo, M));
  // the extras' own textures: a copy of the cube material per object, its uniforms shared but map (envPropSplit exs)
  if (PSH.exGeos) for (const g of PSH.exGeos) g.dispose();
  if (PSH.exMats) for (const e of PSH.exMats) e.dispose();   // kept until now: envPropMove redraws with them
  PSH.exGeos = sp.exs.map(e => e.geo);
  for (const e of sp.exs) { const em = M.clone(); em.uniforms = {L: M.uniforms.L, far: M.uniforms.far, map: {value: e.map}}; sc.add(new THREE.Mesh(e.geo, em)); e.mat = em; }
  PSH.exMats = sp.exs.map(e => e.mat); PSH.cubeScene = sc;
  const lamps = PSH.lampsL = sp.props.length && ENVL.fit ? ENVL.fit.lights.filter(l => l.cast).sort((a, b) => b.I - a.I).slice(0, PSH_MAX) : [];
  if (!PSH.ov) {
    const U = {lpo: {value: [0, 1, 2, 3, 4, 5].map(() => new THREE.Vector4())}, lpa: {value: [0, 1, 2, 3, 4, 5].map(() => new THREE.Vector4())},
      probe: {value: null}, pb: {value: new THREE.Vector4()}, dbg: {value: 0}, otBias: {value: 0}, cmap: {value: null},
      pshTx: {value: 2 / PSH_RES}, pshBlur: {value: 1}};   // shadowq.js (NOT THE GAME)
    for (let i = 0; i < PSH_MAX; i++) U['cub' + i] = {value: null};
    const m = new THREE.ShaderMaterial({uniforms: U, blending: THREE.MultiplyBlending, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
attribute float otb; uniform float otBias; attribute float tex;
varying vec3 vP; varying vec3 vN; centroid varying vec2 vUv; varying float vT;
void main() { vP = position; vN = normal; vUv = uv; vT = tex; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  mvPosition.xyz -= normalize(mvPosition.xyz) * (otb * otBias); gl_Position = projectionMatrix * mvPosition;
#include <logdepthbuf_vertex>
}`, fragmentShader: PSH_FRAG});
    PSH.ov = new THREE.Mesh(new THREE.BufferGeometry(), m); PSH.ov.renderOrder = 2; PSH.ov.frustumCulled = false;
  }
  envPropCubes(sp, lamps, sc);
  const U = PSH.ov.material.uniforms;
  // (the cube maps: envPropCubes)
  // the probe brightness over the room, 64 x 64, for the strength
  // a room-lamp entry's `shade` (envlights.js ENV_ROOM_LAMPS, 0.4..0.8) fixes the prop shadows' strength over the whole room
  // (PSH_FRAG: strength = min(0.8, 0.4 + 0.45 * probe)); a dark room's probe kept them at 0.4, too faint on a dark floor
  const cfgS = typeof envRoomLampsCfg === 'function' && envRoomLampsCfg(cur && cur.d && cur.d.id), shade = cfgS && cfgS.shade ? (Math.min(0.8, Math.max(0.4, cfgS.shade)) - 0.4) / 0.45 : null;
  const N = 64, pd = new Float32Array(N * N * 4), x0 = sp.mn[0], z0 = sp.mn[2], sx = (sp.mx[0] - x0) || 1, sz = (sp.mx[2] - z0) || 1;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const p = ENVL.grid ? envProbe(x0 + (i + 0.5) / N * sx, z0 + (j + 0.5) / N * sz) : [1, 1, 1];
    pd[(j * N + i) * 4] = shade !== null ? shade : (p[0] + p[1] + p[2]) / 3; pd[(j * N + i) * 4 + 3] = 1;
  }
  if (U.probe.value) U.probe.value.dispose();
  U.probe.value = new THREE.DataTexture(pd, N, N, THREE.RGBAFormat, THREE.FloatType); U.probe.value.minFilter = U.probe.value.magFilter = THREE.LinearFilter; U.probe.value.needsUpdate = true;
  U.pb.value.set(x0, z0, 1 / sx, 1 / sz);
  PSH.lamps = lamps.length;
  if (lamps.length) envPropBake(R0);
  return PSH.ov;
}
// The prop shadows baked into a light map (BUGS 38, 2026-10-20). PSH_FRAG depends only on the point and its normal
// (static cube maps, lamps and probe), never on the camera, yet it ran up to 6 lamps x 13 cube taps on every pixel of
// every frame: 17.5 of 18.3 ms of GPU at 1868x932 in 3/1. Now the GPU runs it once per build (the same key as the cube
// maps: room, lamps, a moved object settled) into a texture, every room triangle its own cell (its plane, x along its
// first edge, one texel = D game units, a 2-texel border carrying the plane on so linear filtering never reads a
// neighbour), and each frame reads one texel. window.PSHLIVE = the per-pixel shader as before (A/B); PSHDBG uses it too.
const PSH_LM = 2048, PSH_LMG = 2;
function envPropLayout(geo, size) {
  const P = geo.attributes.position.array, n = P.length / 9 | 0, cell = new Float32Array(n * 13), lm = new Float32Array(n * 6);
  let sum = 0;
  for (let t = 0; t < n; t++) {
    const o = t * 9, ax = P[o], ay = P[o + 1], az = P[o + 2];
    let ex = P[o + 3] - ax, ey = P[o + 4] - ay, ez = P[o + 5] - az; const cx = P[o + 6] - ax, cy = P[o + 7] - ay, cz = P[o + 8] - az;
    let nx = ey * cz - ez * cy, ny = ez * cx - ex * cz, nz = ex * cy - ey * cx; const ln = Math.hypot(nx, ny, nz), le = Math.hypot(ex, ey, ez);
    if (!ln || !le) { cell[t * 13 + 12] = -1; continue; }
    nx /= ln; ny /= ln; nz /= ln; ex /= le; ey /= le; ez /= le;
    const fx = ny * ez - nz * ey, fy = nz * ex - nx * ez, fz = nx * ey - ny * ex;            // n x e1: toward C
    const qx = cx * ex + cy * ey + cz * ez, qy = cx * fx + cy * fy + cz * fz;
    const x0 = Math.min(0, qx), x1 = Math.max(le, qx), y1 = Math.max(0, qy), y0 = Math.min(0, qy);
    cell.set([ax, ay, az, ex, ey, ez, fx, fy, fz, x0, y0, x1 - x0, y1 - y0], t * 13);
    sum += (x1 - x0) * (y1 - y0);
  }
  // shelf packing, tallest first; D grows until every cell fits
  const ord = [...Array(n).keys()].filter(t => cell[t * 13 + 12] >= 0).sort((a, b) => cell[b * 13 + 12] - cell[a * 13 + 12]);
  const S = size || PSH_LM, G = PSH_LMG, pos = new Float32Array(n * 2);
  let D = Math.max(4, Math.sqrt(sum / (S * S * 0.8)));
  for (;;) {
    let x = 0, y = 0, row = 0, ok = true;
    for (const t of ord) {
      const w = Math.ceil(cell[t * 13 + 11] / D) + 2 * G + 1, h = Math.ceil(cell[t * 13 + 12] / D) + 2 * G + 1;
      if (x + w > S) { x = 0; y += row; row = 0; }
      if (y + h > S || w > S) { ok = false; break; }
      pos[t * 2] = x; pos[t * 2 + 1] = y; x += w; row = Math.max(row, h);
    }
    if (ok) break;
    D *= 1.1;
  }
  // the bake quads (each cell with its border) and every corner's light map uv
  const Q = [], QN = [], QL = [];
  for (let t = 0; t < n; t++) {
    const c = t * 13; if (cell[c + 12] < 0) { lm.fill(0, t * 6, t * 6 + 6); continue; }
    const px = pos[t * 2] + G, py = pos[t * 2 + 1] + G, x0 = cell[c + 9], y0 = cell[c + 10];
    const nx = cell[c + 4] * cell[c + 8] - cell[c + 5] * cell[c + 7], ny = cell[c + 5] * cell[c + 6] - cell[c + 3] * cell[c + 8], nz = cell[c + 3] * cell[c + 7] - cell[c + 4] * cell[c + 6];
    for (let k = 0; k < 3; k++) {
      const o = t * 9 + k * 3, dx = P[o] - cell[c], dy = P[o + 1] - cell[c + 1], dz = P[o + 2] - cell[c + 2];
      const u = dx * cell[c + 3] + dy * cell[c + 4] + dz * cell[c + 5], v = dx * cell[c + 6] + dy * cell[c + 7] + dz * cell[c + 8];
      lm[t * 6 + k * 2] = (px + (u - x0) / D) / S; lm[t * 6 + k * 2 + 1] = (py + (v - y0) / D) / S;
    }
    // the quad spans the cell plus its border; a corner at texel offset (i, j) from the border's corner lies on the plane
    const W2 = Math.ceil(cell[c + 11] / D) + 1 + 2 * G, H2 = Math.ceil(cell[c + 12] / D) + 1 + 2 * G, corner = (i, j) => {
      const u = x0 + (i - G) * D, v = y0 + (j - G) * D;
      Q.push(cell[c] + u * cell[c + 3] + v * cell[c + 6], cell[c + 1] + u * cell[c + 4] + v * cell[c + 7], cell[c + 2] + u * cell[c + 5] + v * cell[c + 8]);
      QN.push(nx, ny, nz); QL.push((px - G + i) / S, (py - G + j) / S);
    };
    corner(0, 0); corner(W2, 0); corner(W2, H2); corner(0, 0); corner(W2, H2); corner(0, H2);
  }
  return {lm, Q, QN, QL, D};
}
function envPropBake(R) {
  const U = PSH.ov.material.uniforms;
  const L = envPropLayout(R.geo);
  R.geo.setAttribute('lm', new THREE.BufferAttribute(L.lm, 2));
  if (!PSH.lmRT) PSH.lmRT = new THREE.WebGLRenderTarget(PSH_LM, PSH_LM, {minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false});
  if (!PSH.bakeMat) PSH.bakeMat = new THREE.ShaderMaterial({uniforms: U, side: THREE.DoubleSide, depthTest: false, depthWrite: false,
    vertexShader: 'attribute vec2 lm; varying vec3 vP; varying vec3 vN; centroid varying vec2 vUv; varying float vT;\n' +
      'void main() { vP = position; vN = normal; vUv = vec2(0.0); vT = 0.0; gl_Position = vec4(lm * 2.0 - 1.0, 0.0, 1.0); }',
    fragmentShader: PSH_FRAG.replace('#include <logdepthbuf_pars_fragment>', '').replace('#include <logdepthbuf_fragment>', '')});
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(L.Q), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(L.QN), 3));
  g.setAttribute('lm', new THREE.BufferAttribute(new Float32Array(L.QL), 2));
  const sc = new THREE.Scene(), mesh = new THREE.Mesh(g, PSH.bakeMat); mesh.frustumCulled = false; sc.add(mesh);
  const cam = new THREE.Camera(), prevRT = renderer.getRenderTarget(), cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
  const dbg = U.dbg.value; U.dbg.value = 0;
  renderer.setClearColor(0xffffff, 1); renderer.setRenderTarget(PSH.lmRT); shClear(); renderer.render(sc, cam);
  renderer.setRenderTarget(prevRT); renderer.setClearColor(cc, ca); U.dbg.value = dbg;
  g.dispose();
  if (!U.lmap) U.lmap = {value: null};
  U.lmap.value = PSH.lmRT.texture;
  PSH.lmD = L.D;
  if (!PSH.liveMat) PSH.liveMat = PSH.ov.material;
  if (!PSH.lmMat) PSH.lmMat = new THREE.ShaderMaterial({uniforms: U, blending: THREE.MultiplyBlending, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, vertexShader: PSH.liveMat.vertexShader
      .replace('attribute float tex;', 'attribute float tex; attribute vec2 lm; varying vec2 vLm;').replace('vT = tex;', 'vT = tex; vLm = lm;'),
    fragmentShader: `uniform sampler2D lmap; uniform sampler2D cmap; centroid varying vec2 vUv; varying float vT; varying vec2 vLm;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
#include <logdepthbuf_fragment>
  if (vT > 0.5 && texture2D(cmap, vUv).a < 0.01) discard;     // a cut-out texel the room does not draw (BUGS 30)
  gl_FragColor = vec4(texture2D(lmap, vLm).rgb, 1.0);
}`});
}
// Item and effect-model shadows, drawn live (user 2026-11-01: "also notice blue herb being animated while its shadows
// staying baked. Needs dynamic shadow or no shadow at all for herb object"). The pickups (evActors items) and the stage
// code's effect models (GVM.fxm) went into the prop pass as extras, baked at their pose of the moment into the cube maps
// and the light map; the rebuild key read only their translation (to 20 units), so an item that turns or sways where it
// lies (the herbs, the keys) kept the shadow of the pose it had when the maps were drawn. Now they stay out of the bake
// and get their own pass every frame: cube maps from the same lamps holding the room (as blockers, prop flag 0, so the
// baked prop shadows are not counted twice) and the extras at their current world matrix (prop flag 1), read by the same
// shader (PSH_FRAG) over the room's triangles near them only (PSH_DYN_R), multiplied over the frame like the baked overlay.
// PSH_DYN = false: the old baked extras (A/B).
const PSH_DYN_R = 3000;
const PSHD = {cubes: [], ov: null, sc: null, room: null, ex: new Map(), rk: null, key: null};
function envPropDynOn() { return window.PSH_DYN !== false; }
function envPropDyn(on) {
  const ex = on && envPropDynOn() ? envPropExtras() : [];
  const R = ex.length ? envShadowRoom() : null, sp = PSH.split;
  const lamps = ex.length && sp && ENVL.fit ? ENVL.fit.lights.filter(l => l.cast).sort((a, b) => b.I - a.I).slice(0, PSH_MAX) : [];
  if (!lamps.length || !PSH.ov) { if (PSHD.ov) PSHD.ov.visible = false; return; }
  if (!PSHD.cubeMat) {
    PSHD.cubeMat = PSH.cubeMat.clone(); PSHD.cubeMat.uniforms = {L: PSH.cubeMat.uniforms.L, far: PSH.cubeMat.uniforms.far, map: {value: null}, ck: {value: 0}, own: PSH.cubeMat.uniforms.own};
    PSHD.sc = new THREE.Scene();
  }
  // the room as blockers: the split's cube geometry (its corners follow a mover, envPropMove), prop flag 0
  if (PSHD.room !== sp.geo) {
    if (PSHD.roomMesh) PSHD.sc.remove(PSHD.roomMesh);
    PSHD.cubeMat.uniforms.map.value = cur.tex;
    PSHD.roomMesh = new THREE.Mesh(sp.geo, PSHD.cubeMat); PSHD.sc.add(PSHD.roomMesh); PSHD.room = sp.geo;
  }
  // the extras where they are drawn now: their own geometry (shared attributes, so skinned / animated corners follow),
  // placed by world -> room space, both sides, prop flag 1, cut out by their own texture
  const base = meshes[0] && meshes[0].parent || root; base.updateWorldMatrix(true, false);
  const inv = new THREE.Matrix4().copy(base.matrixWorld).invert(), seen = new Set(), BB = [];
  let sig = R.ver + '|' + lamps.map(l => [l.cx, l.cy, l.cz].map(Math.round).join(',')).join(';');
  // Option envPropOne (NOT THE GAME, user 2026-11-25: "do one shadow per meat slab in the freezer, room 124"): a stage-code
  // model (GVM.fxm: 8/124's carcasses, the dartboard, cans) goes into one lamp's cube map only, the lamp that brings the
  // most light (PSH_FRAG's w[i], its 300-below rule) to the floor under the model's centre, so it casts one shadow
  // instead of one per lamp (8/124: three lamps along z, each slab threw three). Items keep casting from every lamp.
  const one = envOpt('envPropOne'), yf = sp.floor;
  sig += one ? '|one' : '';
  for (const {m, kind} of ex) {
    const g = m.geometry; if (!g || !g.attributes.position) continue;
    let d = PSHD.ex.get(m);
    if (!d || d.src !== g) {
      if (d) PSHD.sc.remove(d.mesh);
      const dg = new THREE.BufferGeometry(), n = g.attributes.position.count;
      dg.setAttribute('position', g.attributes.position); if (g.attributes.uv) dg.setAttribute('uv', g.attributes.uv); if (g.index) dg.setIndex(g.index);
      dg.setAttribute('cls', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1));
      const mat = Array.isArray(m.material) ? m.material[0] : m.material, map = mat && mat.map && g.attributes.uv ? mat.map : null;
      dg.setAttribute('tex', new THREE.BufferAttribute(new Float32Array(n).fill(map ? 1 : 0), 1));
      const em = PSH.cubeMat.clone(); em.side = THREE.DoubleSide;
      em.uniforms = {L: PSH.cubeMat.uniforms.L, far: PSH.cubeMat.uniforms.far, map: {value: map}, ck: {value: 1}};
      const mesh = new THREE.Mesh(dg, em); mesh.matrixAutoUpdate = false; mesh.frustumCulled = false;
      PSHD.sc.add(mesh); PSHD.ex.set(m, d = {src: g, mesh, geo: dg, mat: em});
    }
    m.updateWorldMatrix(true, false); d.mesh.matrix.multiplyMatrices(inv, m.matrixWorld); d.mesh.matrixWorldNeedsUpdate = true;
    seen.add(m);
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox.clone().applyMatrix4(d.mesh.matrix); BB.push(bb);
    d.li = -1;
    if (one && kind === 'fxm') {
      const c = bb.getCenter(new THREE.Vector3()); let bw = 0;
      lamps.forEach((l, i) => {
        if (l.cy > yf - 300 && !(PSHD.lofOf === sp.geo && PSHD.lof && PSHD.lof.get(l))) return;
        const dd = Math.hypot(c.x - l.cx, yf - l.cy, c.z - l.cz), w = l.I / (1 + (dd / l.r0) ** 2);
        if (w > bw) { bw = w; d.li = i; }
      });
    }
    sig += '|' + d.li;
    sig += '|' + g.id + ':' + g.attributes.position.version + ':' + d.mesh.matrix.elements.map(x => Math.round(x * 100)).join(',');
  }
  for (const [m, d] of PSHD.ex) if (!seen.has(m)) { PSHD.sc.remove(d.mesh); d.geo.dispose(); d.mat.dispose(); PSHD.ex.delete(m); }
  if (!seen.size) { if (PSHD.ov) PSHD.ov.visible = false; return; }
  // the receivers (GPU, 2026-11-13: B/19B's two pickups stand 13600 apart, so one box round both took every floor
  // triangle of the room, 11 of 22 ms of GPU at 1080p): the room triangles whose box meets an extra's own box grown by
  // PSH_DYN_R (rebuilt when a box moves by 100 or the room copy changes), and per pixel the shader drops what lies
  // farther than that from every extra (exs); the cube maps are redrawn only when an extra, a lamp or the room moved
  const rk = R.ver + '|' + BB.map(b => [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z].map(v => Math.round(v / 100)).join(',')).join(';');
  if (PSHD.rk !== rk || PSHD.rgeoOf !== R.geo) {
    PSHD.rk = rk; PSHD.rgeoOf = R.geo;
    const A = R.geo.attributes, P = A.position.array, nt = P.length / 9 | 0, keep = [];
    for (let t = 0; t < nt; t++) {
      const o = t * 9, lo = [0, 1, 2].map(j => Math.min(P[o + j], P[o + 3 + j], P[o + 6 + j])), hi = [0, 1, 2].map(j => Math.max(P[o + j], P[o + 3 + j], P[o + 6 + j]));
      if (BB.some(b => [0, 1, 2].every(j => hi[j] >= b.min.getComponent(j) - PSH_DYN_R && lo[j] <= b.max.getComponent(j) + PSH_DYN_R))) keep.push(t);
    }
    const g = new THREE.BufferGeometry(), pick = (a, w) => { const o = new Float32Array(keep.length * 3 * w); keep.forEach((t, i) => o.set(a.array.subarray(t * 3 * w, t * 3 * w + 3 * w), i * 3 * w)); return new THREE.BufferAttribute(o, w); };
    for (const [k, w] of [['position', 3], ['normal', 3], ['otb', 1], ['uv', 2], ['tex', 1]]) if (A[k]) g.setAttribute(k, pick(A[k], w));
    if (PSHD.rgeo) PSHD.rgeo.dispose();
    PSHD.rgeo = g;
  }
  // the cube maps
  const U0 = PSH.ov.material.uniforms;
  if (!PSHD.ov) {
    const U = {lpo: {value: [0, 1, 2, 3, 4, 5].map(() => new THREE.Vector4())}, lpa: {value: [0, 1, 2, 3, 4, 5].map(() => new THREE.Vector4())},
      probe: U0.probe, pb: U0.pb, dbg: U0.dbg, otBias: U0.otBias, cmap: U0.cmap, pshTx: U0.pshTx, pshBlur: U0.pshBlur,
      exs: {value: [...Array(8)].map(() => new THREE.Vector4())}, exn: {value: 0}};
    for (let i = 0; i < PSH_MAX; i++) U['cub' + i] = {value: null};
    const lm = PSH.liveMat || PSH.ov.material;
    const m = new THREE.ShaderMaterial({uniforms: U, blending: THREE.MultiplyBlending, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, vertexShader: lm.vertexShader, fragmentShader: lm.fragmentShader, defines: {PSH_DYN: 1}});
    PSHD.ov = new THREE.Mesh(new THREE.BufferGeometry(), m); PSHD.ov.renderOrder = 2; PSHD.ov.frustumCulled = false;
    PSHD.ov.userData.shadow = true;
  }
  const U = PSHD.ov.material.uniforms, M = PSH.cubeMat;
  U.probe = U0.probe; U.pb = U0.pb; U.dbg = U0.dbg; U.otBias = U0.otBias; U.cmap = U0.cmap; U.pshTx = U0.pshTx; U.pshBlur = U0.pshBlur;
  U.exn.value = BB.length <= 8 ? BB.length : 0;   // more than 8: no per-pixel cut
  BB.slice(0, 8).forEach((b, i) => { const c = b.getCenter(new THREE.Vector3()); U.exs.value[i].set(c.x, c.y, c.z, b.getSize(new THREE.Vector3()).length() / 2); });
  const o = PSHD.ov;
  if (o.geometry !== PSHD.rgeo) o.geometry = PSHD.rgeo;
  if (o.parent !== root) root.add(o);
  o.visible = true;
  if (PSHD.sig === sig + shqSig() && !window.PSHD_EVERY) return;   // nothing moved: the cube maps hold (PSHD_EVERY: redraw every frame, A/B)
  PSHD.sig = sig + shqSig();
  const prevRT = renderer.getRenderTarget(), cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
  renderer.setClearColor(0xff0000, 1);
  const far = Math.hypot(sp.mx[0] - sp.mn[0], sp.mx[1] - sp.mn[1], sp.mx[2] - sp.mn[2]) + 2000;
  PSHD.sc.updateMatrixWorld(true);
  for (let i = 0; i < PSH_MAX; i++) {
    const l = lamps[i];
    if (!l) { U.lpa.value[i].z = 0; U['cub' + i].value = (PSHD.cubes[0] && PSHD.cubes[0].rt.texture) || null; continue; }
    const prs = Math.max(16, Math.round(PSH_RES * shqRes() / 2));
    if (PSHD.cubes[i] && PSHD.cubes[i].rt.width !== prs) { PSHD.cubes[i].rt.dispose(); PSHD.cubes[i] = null; }
    if (!PSHD.cubes[i]) { const rt = new THREE.WebGLCubeRenderTarget(prs, {type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false});
      PSHD.cubes[i] = {rt, cam: new THREE.CubeCamera(5, 100, rt)}; }
    const Cb = PSHD.cubes[i];
    for (const c of Cb.cam.children) { c.far = far; c.updateProjectionMatrix(); }
    Cb.cam.position.set(l.cx, l.cy, l.cz); Cb.cam.updateMatrixWorld(true);
    M.uniforms.L.value.set(l.cx, l.cy, l.cz); M.uniforms.far.value = far; M.uniforms.own.value = envLampOwn(sp, l);
    for (const d of PSHD.ex.values()) d.mesh.visible = d.li < 0 || d.li === i;   // envPropOne: its own lamp only
    Cb.cam.update(renderer, PSHD.sc);
    for (const d of PSHD.ex.values()) d.mesh.visible = true;
    if (PSHD.lofOf !== sp.geo) { PSHD.lofOf = sp.geo; PSHD.lof = new Map(); }
    if (!PSHD.lof.has(l)) PSHD.lof.set(l, envLampOverFloor(sp.geo, l) ? 1 : 0);
    U['cub' + i].value = Cb.rt.texture; U.lpo.value[i].set(l.cx, l.cy, l.cz, far); U.lpa.value[i].set(l.I, l.r0, 1, PSHD.lof.get(l));
  }
  renderer.setRenderTarget(prevRT); renderer.setClearColor(cc, ca);
}
// A mover's shadow as a plane on the floor (user 2026-11-01, C/0AD: "the dynamic shadow under bed is pretty messy during
// animation, maybe we should create a shadow plane that slides out together with bed to compensate for flickering").
// The live cube maps (envPropMove) redrew the bed into 512 cube faces every frame; the bed slid through their texels and
// the 13-tap edge filter, so the shadow's edges and inside shimmered from frame to frame. Now (PSH_MOVPLANE, on by
// default) a mover stays out of the prop pass altogether (envPropSplit: not a caster, not in the cube maps, not in the
// baked light map) and its shadow is this plane: its triangles projected from the lamp that lights the floor under it
// most onto the floor (game y down, the room's lowest level), filled into a coverage picture, blurred by about the
// shader's own penumbra (PMP_SOFT), and multiplied over the frame by the same darkness PSH_FRAG gives a fully hidden
// point there (strength from the probe, the lamps' weights; envPropShadow's uniforms, shared). Redrawn only when the
// mover's corners move; moving and at rest it is the same shadow, so there is no hand-over to a bake at the end.
const PMP = {mesh: null, c1: null, c2: null, tex: null, sig: null, n: 0}, PMP_N = 256, PMP_SOFT = 70;
function envMovPlaneOn() { return window.PSH_MOVPLANE !== false; }
function envMovPlane(on) {
  const sp = PSH.split, T = sp && sp.mov, U = PSH.ov && PSH.ov.material.uniforms;
  if (!(on && T && T.length && U && PSH.lamps > 0 && envMovPlaneOn())) { if (PMP.mesh) PMP.mesh.visible = false; return; }
  const yf = sp.floor, lp = U.lpo.value, la = U.lpa.value;
  // the mover's corners as drawn now (catShowFrame writes the room object's pose into its mesh)
  const C = new Float32Array(T.length * 9); let cx = 0, cz = 0;
  T.forEach(([m, a, b, c], i) => { const P = m.geometry.attributes.position.array; for (const [k, j] of [[0, a], [1, b], [2, c]]) { C[i * 9 + k * 3] = P[j * 3]; C[i * 9 + k * 3 + 1] = P[j * 3 + 1]; C[i * 9 + k * 3 + 2] = P[j * 3 + 2]; cx += P[j * 3]; cz += P[j * 3 + 2]; } });
  cx /= T.length * 3; cz /= T.length * 3;
  // the lamp: the one with the largest weight on the floor at the mover (PSH_FRAG's w[i])
  let li = -1, bw = 0;
  for (let i = 0; i < PSH_MAX; i++) {
    if (la[i].z < 0.5 || (la[i].w < 0.5 && lp[i].y > yf - 300)) continue;
    const d = Math.hypot(cx - lp[i].x, yf - lp[i].y, cz - lp[i].z), w = la[i].x / (1 + (d / la[i].y) ** 2);
    if (w > bw) { bw = w; li = i; }
  }
  if (li < 0) { if (PMP.mesh) PMP.mesh.visible = false; return; }
  const L = lp[li], sig = li + '|' + yf + '|' + C[0] + ',' + C[2] + ',' + C[C.length - 1] + ',' + C[C.length - 3] + '|' + U.probe.value?.uuid;
  if (!PMP.mesh) {
    PMP.c1 = document.createElement('canvas'); PMP.c1.width = PMP.c1.height = PMP_N;
    PMP.c2 = document.createElement('canvas'); PMP.c2.width = PMP.c2.height = PMP_N;
    PMP.tex = new THREE.CanvasTexture(PMP.c2); PMP.tex.minFilter = PMP.tex.magFilter = THREE.LinearFilter; PMP.tex.generateMipmaps = false;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(18), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]), 2));
    const m = new THREE.ShaderMaterial({uniforms: {lpo: U.lpo, lpa: U.lpa, probe: U.probe, pb: U.pb, cov: {value: PMP.tex}, li: {value: 0}},
      blending: THREE.MultiplyBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vP; varying vec2 vUv;
void main() { vP = position; vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
#include <logdepthbuf_vertex>
}`, fragmentShader: `uniform vec4 lpo[6]; uniform vec4 lpa[6]; uniform sampler2D probe; uniform vec4 pb; uniform sampler2D cov; uniform float li;
varying vec3 vP; varying vec2 vUv;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
#include <logdepthbuf_fragment>
  float c = texture2D(cov, vUv).r; if (c < 0.004) discard;
  vec4 pr = texture2D(probe, (vP.xz - pb.xy) * pb.zw);
  float strength = min(0.8, 0.4 + 0.45 * pr.r), tw = 0.0, wl = 0.0;
  for (int i = 0; i < 6; i++) {
    if (lpa[i].z < 0.5 || (lpa[i].w < 0.5 && lpo[i].y > vP.y - 300.0)) continue;
    float d = length(vP - lpo[i].xyz), w = lpa[i].x / (1.0 + (d / lpa[i].y) * (d / lpa[i].y)); tw += w;
    if (abs(float(i) - li) < 0.5) wl = w;
  }
  if (tw <= 0.0 || wl <= 0.0) discard;
  float lit = min(1.0, tw / 0.15);
  gl_FragColor = vec4(vec3(1.0 - strength * lit * pow(wl / tw, 0.7) * c), 1.0);
}`});
    PMP.mesh = new THREE.Mesh(g, m); PMP.mesh.renderOrder = 2; PMP.mesh.frustumCulled = false; PMP.mesh.userData.shadow = true;
  }
  if (PMP.mesh.parent !== root) root.add(PMP.mesh);
  PMP.mesh.visible = true; PMP.mesh.material.uniforms.li.value = li;
  if (PMP.sig === sig) return;
  PMP.sig = sig; PMP.n++;
  // project every corner from the lamp onto the floor
  const Q = new Float32Array(T.length * 6), ok = new Uint8Array(T.length);
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (let i = 0; i < T.length; i++) {
    let good = true;
    for (let k = 0; k < 3; k++) {
      const o = i * 9 + k * 3, dy = C[o + 1] - L.y, t = dy ? (yf - L.y) / dy : -1;
      if (!(t >= 1)) { good = false; break; }                       // above the lamp, or under the floor
      Q[i * 6 + k * 2] = L.x + (C[o] - L.x) * t; Q[i * 6 + k * 2 + 1] = L.z + (C[o + 2] - L.z) * t;
    }
    if (!good) continue;
    ok[i] = 1;
    for (let k = 0; k < 3; k++) { const x = Q[i * 6 + k * 2], z = Q[i * 6 + k * 2 + 1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  }
  if (!(x1 > x0)) { PMP.mesh.visible = false; return; }
  const M = PMP_SOFT * 4, S = Math.max(x1 - x0, z1 - z0) + 2 * M, ox = (x0 + x1) / 2 - S / 2, oz = (z0 + z1) / 2 - S / 2, k = PMP_N / S;
  const g1 = PMP.c1.getContext('2d'), g2 = PMP.c2.getContext('2d');
  g1.fillStyle = '#000'; g1.fillRect(0, 0, PMP_N, PMP_N); g1.fillStyle = '#fff';
  for (let i = 0; i < T.length; i++) {
    if (!ok[i]) continue;
    g1.beginPath();
    for (let j = 0; j < 3; j++) { const X = (Q[i * 6 + j * 2] - ox) * k, Y = PMP_N - (Q[i * 6 + j * 2 + 1] - oz) * k; j ? g1.lineTo(X, Y) : g1.moveTo(X, Y); }
    g1.closePath(); g1.fill(); g1.strokeStyle = '#fff'; g1.lineWidth = 0.75; g1.stroke();   // no hairline gaps between triangles
  }
  g2.filter = 'none'; g2.fillStyle = '#000'; g2.fillRect(0, 0, PMP_N, PMP_N);
  g2.filter = `blur(${(PMP_SOFT * k).toFixed(2)}px)`; g2.drawImage(PMP.c1, 0, 0); g2.filter = 'none';
  PMP.tex.needsUpdate = true;
  const y = yf - 1, A = PMP.mesh.geometry.attributes.position, p = A.array, X1 = ox + S, Z1 = oz + S;
  p.set([ox, y, oz, X1, y, oz, X1, y, Z1, ox, y, oz, X1, y, Z1, ox, y, Z1]); A.needsUpdate = true;
}
function envPropShadow(on) {
  if (!on && !PSH.ov) return;
  if (on) envPropBuild();
  try { envPropDyn(on); } catch (e) { PSHD.err = String(e); if (PSHD.ov) PSHD.ov.visible = false; }
  const o = PSH.ov; if (!o) return;
  o.visible = on && PSH.lamps > 0;
  try { envMovPlane(o.visible); } catch (e) { PMP.err = String(e); if (PMP.mesh) PMP.mesh.visible = false; }
  if (!o.visible) return;
  const R = envShadowRoom();
  if (o.geometry !== R.geo) o.geometry = R.geo;
  if (o.parent !== root) root.add(o);
  const U = o.material.uniforms;
  U.otBias.value = (!$('otbias') || $('otbias').checked) ? OT_BIAS_UNITS : 0;
  U.cmap.value = cur && cur.tex || null;                         // the room's atlas: its cut-out texels take no shadow
  U.dbg.value = window.PSHDBG ? 1 : 0;
  const want = PSH.lmMat && !window.PSHLIVE && !window.PSHDBG && !PSH.live ? PSH.lmMat : (PSH.liveMat || o.material);   // PSH.live: a mover moving
  if (o.material !== want) o.material = want;
}

// Window light (not the game): a window casts its own picture onto the room as a light cookie - the window texture is
// the alpha: the panes bright, the leading and tracery dark - like sun or moonlight through it (user 2026-10-04, the
// church: "make the window cast a light cookie onto floor ... front window only, the rest of the lights untouched";
// "you can use the window texture as alpha for casting"; "make it a bit more realistic in terms of perspective, shadow
// cascade blur"). Per room, a list of windows: the box that holds the window's faces in game space (y down), the
// light's position outside (a source at a finite distance, so the picture widens and stretches the farther it falls),
// the source's radius (its softness), colour and strength. The window's faces and their atlas texels give the cookie:
// every texel inside one of the faces, its brightness through a smoothstep (70..130 of 255: the church's panes are
// 102-127 and 230+, the leading and the stone round them 5-76), so the surround outside the arch is dark by its own
// picture. A point of the room is lit when it faces the light, lies on the room side of the window, its ray to the light
// crosses the window inside the cookie, and nothing stands between. Both are soft as an area light makes them: the
// cookie is averaged over the disc of the window through which the point sees the source (radius size x t / dist, t the
// ray's length past the window), so the tracery is crisp where the light first lands and blurs as it travels; the
// occluders (the room and the actors in a depth map from a camera at the light through the window, everything on the
// window's plane and outside it left out, redrawn every frame so an actor walking through the beam blocks it) by PCSS:
// the blockers found around the point, their mean distance db, and the shadow filtered over the penumbra
// size x (dist - db) / db, sharp at a pew's foot and softer away from it. The light adds albedo x colour x strength x
// cookie x cos(angle) x inverse square to the room (an additive overlay of the room, like the shadow overlays).
// The actors are lit by it too (2026-11-02, WINL_AVS). OPEN: no visible shaft in the air.
const WINL_ROOMS = {
  // The arched window above the altar, mesh 3 of the room (x -600..600, 2950..4500 above the nave floor, z 7200). The
  // light sits 20000 behind it and 12550 up: the sill's ray falls at 0.48 (25.6 degrees), under the 0.525 that clears
  // the altar (1400 tall, z 4250..4950, measured by raycasts), and lands at z 1054; the arch top's at 0.40, near the
  // door (z -3980), 1.6x as wide as the window. Size 40 (tuned by eye 2026-10-04: 90 washed the leading out past the
  // first metre): the tracery about 12 units soft where it lands, 22 at the door end.
  ROOM_0_000: [{box: [-610, -4510, 7190, 610, -2940, 7210], light: [0, -12550, 27200], size: 40, col: [0.82, 0.88, 1.0], k: 3.6}],
  // 2/15A (user 2026-11-12: "use window textures as light stencil and drop moonlight onto the floor"): the four windows high
  // in the x 7500 wall, tile 6 (page 13 CLUT 384,480, y -6100..-4600, 1000 wide at z +-3000 / +-6000). The night panes are
  // DARK (luminance 0-51) and the frames and bars bright (52-103): inv, the cookie open below lo..hi. Direction from the game's
  // own painted beams (tile 11, semi-transparent, x 7500 -> 4500 falling 1250: 22.6 degrees) put the light behind the far
  // stairs; set to 30 degrees from the user's sketch of the shafts (window centre to the floor at x -1600; source radius 260), 20000 back behind each window (moonlight: near
  // parallel). The painted beams are semi-transparent faces: they take no window light and cast no shadow in it (tr).
  ROOM_2_15A: [
    {box: [7490, -6110, 5490, 7510, -4590, 6510], light: [24820, -15350, 6000], size: 260, col: [0.72, 0.8, 1.0], k: 1.8, lo: 30, hi: 60, inv: true, shaft: 0.45, floorY: 0},
    {box: [7490, -6110, 2490, 7510, -4590, 3510], light: [24820, -15350, 3000], size: 260, col: [0.72, 0.8, 1.0], k: 1.8, lo: 30, hi: 60, inv: true, shaft: 0.45, floorY: 0},
    {box: [7490, -6110, -3510, 7510, -4590, -2490], light: [24820, -15350, -3000], size: 260, col: [0.72, 0.8, 1.0], k: 1.8, lo: 30, hi: 60, inv: true, shaft: 0.45, floorY: 0},
    {box: [7490, -6110, -6510, 7510, -4590, -5490], light: [24820, -15350, -6000], size: 260, col: [0.72, 0.8, 1.0], k: 1.8, lo: 30, hi: 60, inv: true, shaft: 0.45, floorY: 0}],
  // B/000 (user 2026-11-12, a sketch of beams from the glazing to the floor: "same treatment, lightweight light shafts and
  // light on the floor"): the slanted skylight, tile 23 (x 7000 at y -11300 to x 10000 at y -4000, z -10000..10000), 18
  // quads of 1500 x 3000 each showing the same 127 x 126 texels (1409..1535 x 897..1022): one pane between two dark
  // mullions (texel columns 15-20 and 104-106, measured column means 26-28 against 51-55 in the pane) and a sill in rows
  // 117-125. The pane is a sky gradient (row means 8 -> 124), no threshold separates it from the frame, so the cookie is
  // the pane rectangle itself (pane), drawn in the glazing's plane (one picture repeated 18 times breaks the affine fit).
  // One window for the whole glazing (GPU: one overlay, one shaft volume). Moonlight from +x at 50 degrees, 20000 back.
  // k 1.44 and shaft 0.048: 1.8 / 0.06 (user 2026-11-12: "darker version was better" than 0.12), then "20% darker", not 15A's 0.45: a view ray crosses up to 20000 of this volume (the march sums along the path); 60 fps.
  ROOM_B_000: [
    // light 10x farther along the same 50 degrees (user 2026-11-17: "fix the way the light falls in here", the top of the
    // end walls by the glazing must be in shadow): 20000 back, the rays fanned out sideways (+-10000 in z over 20000) and
    // lit the z +-10000 end walls at a grazing angle; moonlight is near parallel, so they now take ~0.05 of it. Size x10
    // too, so the source looks as wide and the penumbrae stay as soft.
    {box: [6990, -11310, -10010, 10010, -3990, 10010], light: [137060, -160860, 0], size: 2600, col: [0.72, 0.8, 1.0], k: 1.44,
      tile: [1409, 897], pane: [21, 0, 104, 117], res: 12, shaft: 0.048, floorY: 0, shaftCut: true,
      // shaftMode 'slab' (user 2026-11-30, a sketch of beams from the glazing down to the floor): the baked box only lit the air
      // under the glass here (its fade over a 20000-long volume), the slab polygons carry the streaks to the floor.
      shaftMode: 'slab'}],   // shaftCut: the room cuts the even shaft volume (user 2026-11-17, marked the haze above the inner block by the glazing: "has to have a shadow")
  // B/19B (user 2026-11-12, a sketch of beams from the x+ glass wall onto the floor: "add glass reflections, add window
  // lights using window as stencil, dust, subtle rays"): the curtain wall over the city, tile 26 (page 12 CLUT 480,480,
  // semi-transparent), its vertical part x 6000, y -2799..0, z -7000..8000: 40 triangles, every 1500 x 2800 quad the same
  // pane, texels u 163-213 x v 116-209 of the tile (90% STP) inside an opaque frame (u 160-162 / 214-215, v 112-115 /
  // 210-215). Cookie = that pane rectangle (pane, like B/000). Moonlight from outside, travelling -x and +z (the sketch:
  // beams toward the camera at the monitor bank) at 35 degrees down, 20000 back; the top edge lands at x ~2600. Shafts
  // subtle (0.04, a view ray crosses up to 15000 of the volume, as in B/000).
  ROOM_B_19B: [
    {box: [5990, -2810, -7010, 6010, 10, 8010], light: [45500, -38600, 4500], size: 260, col: [0.72, 0.8, 1.0], k: 1.5,
      tile: [1280, 768], pane: [163, 116, 214, 210], res: 12, shaft: 0.04, floorY: 0, dust: 0.3, dustN: 40},
    // the slanted glass above it (x 5500 at y -3500 to x 6000 at y -2799, same tile, its pane in texel rows 116..157):
    // "plus another strip from upper part of the window that fades out" (user 2026-11-13): the same light lands it at
    // x ~1500..2800, past the painted strip; faded out over 4400..5400 from the glass plane (the floor at x ~2500..1300)
    {box: [5490, -3510, -7010, 6010, -2790, 8010], light: [45500, -38600, 4500], size: 260, col: [0.72, 0.8, 1.0], k: 1.5,
      tile: [1280, 768], pane: [163, 116, 214, 157], res: 12, floorY: 0, fade: [4400, 5400]}],   // light from the floor texture's painted sun (user 2026-11-12: "the lit area should match game's diffuse texture pattern"): painted mullion stripes and the user's 7 floor strokes run dz/dx ~0.1 into the room; the strokes reach x 1100..2000 = 1.14 across per 1 down through the glass top (5500, -3500); far point (t 40000) so the mullion shadows stay parallel   // dust "less ... barely visible" (user 2026-11-12)
};
const WINL = {key: null, list: []}, WINL_SS = 4;
// a light overlay of the room (window, candles): the room's own vertex shader (log depth, OT bias), position in game space
const WINL_VS = `#include <common>
#include <logdepthbuf_pars_vertex>
attribute float otb; attribute float tex; attribute float tr; uniform float otBias;
varying vec3 vP; varying vec3 vN; centroid varying vec2 vUv; varying float vT; varying float vTr;
void main() { vP = position; vN = normal; vUv = uv; vT = tex; vTr = tr; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  mvPosition.xyz -= normalize(mvPosition.xyz) * (otb * otBias); gl_Position = projectionMatrix * mvPosition;
#include <logdepthbuf_vertex>
}`;
// the window light on an actor (NOT THE GAME, user 2026-11-02: "why zombies are not affected by window light from
// church?"): the room overlay's light as a term of the actor's own Lambert material (envMixPatch), the albedo its
// texture, the point in game space. One window (the church has one); WINL.au holds the uniforms.
// GPU (2026-11-13, the white-screen hang): was 16 cookie + 16 blocker + 16 PCSS taps per actor pixel; now the cookie
// (already box-blurred) once, the room's depth map (static, drawn once per room) as a 2x2 box, the actors' own map
// (redrawn when one moves) once with bias 60 (its pose in the map can be a frame apart from the one drawn): 6 taps.
const WINL_ACT_FS = `uniform float winOn; uniform sampler2D winCookie, winDep, winDepA; uniform mat4 winLvp;
uniform vec3 winLp, winWc, winWn, winE1, winE2, winSu, winSv, winCol; uniform float winFar, winTanH, winRS, winDref;
varying vec3 vWP; varying vec3 vWN;
vec3 winlAct(vec3 alb) {
  if (winOn < 0.5) return vec3(0.0);
  vec3 N = normalize(vWN), r = vWP - winLp; float dist = length(r); vec3 dir = r / dist;
  float cosT = dot(N, -dir), side = dot(vWP - winWc, winWn);
  if (cosT <= 0.0 || side < 10.0) return vec3(0.0);
  float s0 = dot(winWc - winLp, winWn) / dot(dir, winWn);
  vec3 q = winLp + dir * s0 - winWc; vec3 p = vec3(dot(q, winE1), dot(q, winE2), 1.0);
  vec2 st = vec2(dot(winSu, p), dot(winSv, p));
  if (st.x < 0.0 || st.y < 0.0 || st.x > 1.0 || st.y > 1.0) return vec3(0.0);
  float ck = texture2D(winCookie, st).r; if (ck <= 0.004) return vec3(0.0);
  vec4 c = winLvp * vec4(vWP, 1.0); vec2 uv = c.xy / c.w * 0.5 + 0.5;
  float wz = 2.0 * dist * winTanH, bias = 60.0 + 2.0 * wz / 512.0 / max(0.15, cosT), o = 0.75 / 512.0;
  float vis = 0.25 * (step(dist, texture2D(winDep, uv + vec2(-o, -o)).r * winFar + bias) + step(dist, texture2D(winDep, uv + vec2(o, -o)).r * winFar + bias)
    + step(dist, texture2D(winDep, uv + vec2(-o, o)).r * winFar + bias) + step(dist, texture2D(winDep, uv + vec2(o, o)).r * winFar + bias));
  if (texture2D(winDepA, uv).r * winFar + 60.0 < dist) vis = 0.0;
  return alb * winCol * ck * vis * cosT * winDref * winDref / (dist * dist);
}
`;
function winlAU() {
  if (!WINL.au) { WINL.au = {winOn: {value: 0}, winRootInv: {value: new THREE.Matrix4()}};
    for (const k of ['Cookie', 'Dep', 'DepA']) WINL.au['win' + k] = {value: null};
    WINL.au.winLvp = {value: new THREE.Matrix4()};
    for (const k of ['Lp', 'Wc', 'Wn', 'E1', 'E2', 'Su', 'Sv', 'Col']) WINL.au['win' + k] = {value: new THREE.Vector3()};
    for (const k of ['Far', 'TanH', 'RS', 'Dref']) WINL.au['win' + k] = {value: 0}; }
  return WINL.au;
}
// A glazing that repeats one tile (B/000's skylight): the cookie drawn in the window's plane, res units per cookie
// texel, each texel open when its triangle's atlas texel (barycentric) falls inside the tile's pane rectangle c.pane
// (x0, y0, x1, y1 relative to c.tile, the tile's first texel). Same layout as the texel cookie: a closed one-texel
// border, one 3x3 box blur, st = (su, sv) . (a, b, 1).
function winlPaneCookie(c, V, T, wc, e1, e2) {
  const A = V.map(v => { const q = v.clone().sub(wc); return [q.dot(e1), q.dot(e2)]; });
  let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
  for (const q of A) { a0 = Math.min(a0, q[0]); a1 = Math.max(a1, q[0]); b0 = Math.min(b0, q[1]); b1 = Math.max(b1, q[1]); }
  const res = c.res || 12, cw = Math.ceil((a1 - a0) / res) + 2, ch = Math.ceil((b1 - b0) / res) + 2, raw = new Float32Array(cw * ch);
  const [tx, ty] = c.tile, [px0, py0, px1, py1] = c.pane;
  for (let t = 0; t < A.length; t += 3) {
    const p0 = A[t], p1 = A[t + 1], p2 = A[t + 2], d = (p1[1] - p2[1]) * (p0[0] - p2[0]) + (p2[0] - p1[0]) * (p0[1] - p2[1]);
    if (Math.abs(d) < 1e-6) continue;
    const i0 = Math.max(1, Math.floor((Math.min(p0[0], p1[0], p2[0]) - a0) / res)), i1 = Math.min(cw - 2, Math.ceil((Math.max(p0[0], p1[0], p2[0]) - a0) / res) + 1);
    const j0 = Math.max(1, Math.floor((Math.min(p0[1], p1[1], p2[1]) - b0) / res)), j1 = Math.min(ch - 2, Math.ceil((Math.max(p0[1], p1[1], p2[1]) - b0) / res) + 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const a = a0 + (i - 0.5) * res, b = b0 + (j - 0.5) * res;
      const w0 = ((p1[1] - p2[1]) * (a - p2[0]) + (p2[0] - p1[0]) * (b - p2[1])) / d, w1 = ((p2[1] - p0[1]) * (a - p2[0]) + (p0[0] - p2[0]) * (b - p2[1])) / d, w2 = 1 - w0 - w1;
      if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
      const x = w0 * T[t][0] + w1 * T[t + 1][0] + w2 * T[t + 2][0] - tx, y = w0 * T[t][1] + w1 * T[t + 1][1] + w2 * T[t + 2][1] - ty;
      raw[j * cw + i] = x >= px0 && x < px1 && y >= py0 && y < py1 ? 1 : 0;
    }
  }
  const cd = new Uint8Array(cw * ch * 4); let lit = 0;
  for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
    let s = 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const jj = j + dj, ii = i + di; if (jj >= 0 && ii >= 0 && jj < ch && ii < cw) s += raw[jj * cw + ii]; }
    const v = Math.round(255 * s / 9), o = (j * cw + i) * 4; cd[o] = cd[o + 1] = cd[o + 2] = v; cd[o + 3] = 255; if (v > 127) lit++;
  }
  return {cd, cw, ch, lit: lit * res * res, su: [1 / (res * cw), 0, (1 - a0 / res) / cw], sv: [0, 1 / (res * ch), (1 - b0 / res) / ch]};
}
function envWindowBuild() {
  const id = cur && cur.d && cur.d.id, key = id + '|' + meshes.length;
  if (WINL.key === key) return WINL.list;
  for (const w of WINL.list) { w.dep.dispose(); w.depA.dispose(); w.cb.dispose(); w.cookie.dispose(); if (w.ov.parent) w.ov.parent.remove(w.ov); w.ov.material.dispose(); w.ov.geometry.index = null;
    if (w.sh && w.sh.box) w.sh.box.userData.rt.dispose();
    if (w.sh) for (const o of [w.sh.beam, w.sh.poly, w.sh.box, w.sh.dust].filter(Boolean)) { if (o.parent) o.parent.remove(o); o.geometry.dispose(); o.material.dispose(); } }
  if (WINL.ov) { if (WINL.ov.parent) WINL.ov.parent.remove(WINL.ov); WINL.ov.material.dispose(); WINL.ov.geometry.dispose(); WINL.ov = null; }
  if (WINL.lmRT) { WINL.lmRT.dispose(); WINL.lmRT = null; }
  WINL.key = key; WINL.list = [];
  const cfg = WINL_ROOMS[id], im = cur.tex && cur.tex.image;
  if (!cfg || !im || !im.data) return WINL.list;
  const R = envShadowRoom(), P = R.geo.attributes.position.array, UV = R.geo.attributes.uv.array, AW = im.width, AH = im.height;
  for (const c of cfg) {
    const b = c.box, tri = [];
    for (let t = 0; t < P.length / 9; t++) {
      let ok = true;
      for (let k = 0; k < 3 && ok; k++) for (let j = 0; j < 3; j++) { const x = P[t * 9 + k * 3 + j]; if (x < b[j] || x > b[j + 3]) { ok = false; break; } }
      if (ok) tri.push(t);
    }
    if (!tri.length) continue;
    const Lp = new THREE.Vector3(...c.light), V = [], T = [];
    for (const t of tri) for (let k = 0; k < 3; k++) { V.push(new THREE.Vector3(P[t * 9 + k * 3], P[t * 9 + k * 3 + 1], P[t * 9 + k * 3 + 2])); T.push([UV[t * 6 + k * 2] * AW, UV[t * 6 + k * 2 + 1] * AH]); }
    const n = new THREE.Vector3().subVectors(V[1], V[0]).cross(new THREE.Vector3().subVectors(V[2], V[0])).normalize();
    const wc = V.reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(V.length);
    if (n.dot(new THREE.Vector3().subVectors(wc, Lp)) < 0) n.negate();   // into the room: the way the light travels
    const e1 = new THREE.Vector3(Math.abs(n.y) < 0.9 ? 0 : 1, Math.abs(n.y) < 0.9 ? 1 : 0, 0).cross(n).normalize(), e2 = n.clone().cross(e1);
    // atlas pixel = affine in the plane coordinates (a, b): least squares over the window's corners
    const A = V.map(v => { const q = v.clone().sub(wc); return [q.dot(e1), q.dot(e2), 1]; });
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], ru = [0, 0, 0], rv = [0, 0, 0];
    A.forEach((r, i) => { for (let x = 0; x < 3; x++) { ru[x] += r[x] * T[i][0]; rv[x] += r[x] * T[i][1]; for (let y = 0; y < 3; y++) M[x][y] += r[x] * r[y]; } });
    const Mi = new THREE.Matrix3().set(...M[0], ...M[1], ...M[2]).invert().elements;  // column-major (symmetric)
    const sol = r => [0, 1, 2].map(x => Mi[x] * r[0] + Mi[3 + x] * r[1] + Mi[6 + x] * r[2]);
    const fu = sol(ru), fv = sol(rv);
    // the cookie: the window's texel rectangle with a dark one-texel border
    const u0 = Math.floor(Math.min(...T.map(q => q[0]))), u1 = Math.ceil(Math.max(...T.map(q => q[0])));
    const v0 = Math.floor(Math.min(...T.map(q => q[1]))), v1 = Math.ceil(Math.max(...T.map(q => q[1])));
    // Drawn at WINL_SS sub-texels per atlas texel: the brightness interpolated between texel centres and only then
    // put through the smoothstep, the face mask tested per sub-texel, then one 3x3 box blur. At one texel per texel
    // the 63 x 79 picture, stretched twice along the floor, showed every texel as a stair step on the tracery.
    const SS = WINL_SS, cw = (u1 - u0 + 2) * SS, ch = (v1 - v0 + 2) * SS, raw = new Float32Array(cw * ch), cd = new Uint8Array(cw * ch * 4);
    const inTri = (x, y, a, b2, c2) => {
      const s1 = (b2[0] - a[0]) * (y - a[1]) - (b2[1] - a[1]) * (x - a[0]), s2 = (c2[0] - b2[0]) * (y - b2[1]) - (c2[1] - b2[1]) * (x - b2[0]),
        s3 = (a[0] - c2[0]) * (y - c2[1]) - (a[1] - c2[1]) * (x - c2[0]);
      return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
    };
    const lum = (x, y) => { x = Math.max(0, Math.min(AW - 1, x)); y = Math.max(0, Math.min(AH - 1, y)); const q = (y * AW + x) * 4; return (im.data[q] + im.data[q + 1] + im.data[q + 2]) / 3; };
    if (!c.pane) for (let j = SS; j < ch - SS; j++) for (let i = SS; i < cw - SS; i++) {
      const x = u0 - 1 + (i + 0.5) / SS, y = v0 - 1 + (j + 0.5) / SS;
      let inside = false; for (let t = 0; t < T.length && !inside; t += 3) inside = inTri(x, y, T[t], T[t + 1], T[t + 2]);
      if (!inside) continue;
      const fx = x - 0.5, fy = y - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), ax = fx - ix, ay = fy - iy;
      const L = (lum(ix, iy) * (1 - ax) + lum(ix + 1, iy) * ax) * (1 - ay) + (lum(ix, iy + 1) * (1 - ax) + lum(ix + 1, iy + 1) * ax) * ay;
      const lo = c.lo === undefined ? 70 : c.lo, hi = c.hi === undefined ? 130 : c.hi;   // inv: dark panes let the light in
      const s0 = Math.min(1, Math.max(0, (L - lo) / (hi - lo))), s = c.inv ? 1 - s0 : s0; raw[j * cw + i] = s * s * (3 - 2 * s);
    }
    let lit = 0;
    for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
      let s = 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const jj = j + dj, ii = i + di; if (jj >= 0 && ii >= 0 && jj < ch && ii < cw) s += raw[jj * cw + ii]; }
      const v = Math.round(255 * s / 9), o = (j * cw + i) * 4; cd[o] = cd[o + 1] = cd[o + 2] = v; cd[o + 3] = 255; if (v > 127) lit++;
    }
    lit /= SS * SS;
    const PC = c.pane ? winlPaneCookie(c, V, T, wc, e1, e2) : null;
    if (PC) lit = PC.lit;
    const cookie = PC ? new THREE.DataTexture(PC.cd, PC.cw, PC.ch, THREE.RGBAFormat) : new THREE.DataTexture(cd, cw, ch, THREE.RGBAFormat);
    cookie.minFilter = cookie.magFilter = THREE.LinearFilter; cookie.wrapS = cookie.wrapT = THREE.ClampToEdgeWrapping; cookie.needsUpdate = true;
    // cookie st from (a, b, 1)
    const su = PC ? PC.su : fu.map((x, i) => (i === 2 ? x - u0 + 1 : x) * SS / cw), sv = PC ? PC.sv : fv.map((x, i) => (i === 2 ? x - v0 + 1 : x) * SS / ch);
    // the light's view: a camera at the light looking at the window, just wide enough for it
    const D0 = Lp.distanceTo(wc), cam = new THREE.PerspectiveCamera(10, 1, 10, 100);
    cam.position.copy(Lp); cam.up.set(0, -1, 0); cam.lookAt(wc); cam.updateMatrixWorld();
    let tm = 0;
    for (const v of V) { const q = v.clone().applyMatrix4(cam.matrixWorldInverse); tm = Math.max(tm, (Math.abs(q.x) + 80) / -q.z, (Math.abs(q.y) + 80) / -q.z); }
    const R0 = new THREE.Box3().setFromBufferAttribute(R.geo.attributes.position), far = D0 + R0.getSize(new THREE.Vector3()).length() + 2000;
    cam.fov = Math.atan(tm) * 360 / Math.PI; cam.near = D0 * 0.5; cam.far = far; cam.updateProjectionMatrix();
    // two maps (2026-11-13): dep = the room alone, drawn once here (the bake reads it); depA = the actors alone, redrawn
    // when one moves (envWindowLight), white (nothing) when none is in the light's view
    const dep = new THREE.WebGLRenderTarget(512, 512, {type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter});
    const depA = new THREE.WebGLRenderTarget(512, 512, {type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter});
    // Cut-out texels let the light through: the church's five candles are one flat quad on the altar (x -580..580, 500
    // tall, z 4500) whose clear texels blocked as a solid band (user 2026-10-04: "the candles didn't cast any shadow?").
    // The actors' geometry has no tex attribute (it reads 0): drawn solid.
    const dmat = new THREE.ShaderMaterial({side: THREE.DoubleSide, uniforms: {Lp: {value: Lp}, wc: {value: wc}, wn: {value: n}, far: {value: far}, map: {value: cur.tex}},
      vertexShader: 'attribute float tex; attribute float tr; varying vec3 vP; centroid varying vec2 vUv; varying float vT; varying float vTr;\n' +
        'void main() { vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; vUv = uv; vT = tex; vTr = tr; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: 'uniform vec3 Lp, wc, wn; uniform float far; uniform sampler2D map; varying vec3 vP; centroid varying vec2 vUv; varying float vT; varying float vTr;\n' +
        'void main() { if (vTr > 0.5 || dot(vP - wc, wn) < 10.0) discard; if (vT > 0.5 && texture2D(map, vUv).a < 0.5) discard;\n' +
        '  gl_FragColor = vec4(length(vP - Lp) / far, 0.0, 0.0, 1.0); }'});
    const dscene = new THREE.Scene(), dsceneA = new THREE.Scene(); dscene.add(new THREE.Mesh(R.geo, dmat));
    { const prevRT = renderer.getRenderTarget(), cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
      renderer.setClearColor(0xffffff, 1); for (const [rt, sc] of [[dep, dscene], [depA, null]]) { renderer.setRenderTarget(rt); renderer.clear(); if (sc) renderer.render(sc, cam); }
      renderer.setRenderTarget(prevRT); renderer.setClearColor(cc, ca); }
    const U = {map: {value: cur.tex}, cookie: {value: cookie}, dep: {value: dep.texture}, lvp: {value: new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)},
      Lp: {value: Lp}, wc: {value: wc}, wn: {value: n}, e1: {value: e1}, e2: {value: e2},
      su: {value: new THREE.Vector3(...su)}, sv: {value: new THREE.Vector3(...sv)}, far: {value: far}, tanH: {value: tm}, RS: {value: c.size},
      dref: {value: D0 + 6500}, col: {value: new THREE.Vector3(...c.col).multiplyScalar(c.k)}, otBias: {value: 0},
      fd: {value: new THREE.Vector2(...(c.fade || [0, 0]))}};   // c.fade [d0, d1]: fades out from d0 to d1 past the window's plane
    // Only the triangles the light can reach (GPU cost, user 2026-11-12: four windows in 2/15A, each a full-room overlay
    // of 48 texture taps per pixel, crashed a GTX 1050 Ti's driver): those facing the light whose box meets the box of
    // the window's light volume (the rectangle grown by the blur, along the rays down to the room's lowest point). The
    // index points into the room geometry's own attributes, so moving parts stay in step.
    const vb = winlVolume(c, V, wc, n, e1, e2, Lp, R0.max.y, c.size * 2 + 200), NA = R.geo.attributes.normal.array, sel = [];
    for (let t = 0; t < P.length / 9; t++) {
      let mnx = 1e9, mny = 1e9, mnz = 1e9, mxx = -1e9, mxy = -1e9, mxz = -1e9, face = false;
      for (let k = 0; k < 3; k++) { const x = P[t * 9 + k * 3], y = P[t * 9 + k * 3 + 1], z = P[t * 9 + k * 3 + 2];
        mnx = Math.min(mnx, x); mny = Math.min(mny, y); mnz = Math.min(mnz, z); mxx = Math.max(mxx, x); mxy = Math.max(mxy, y); mxz = Math.max(mxz, z);
        if (NA[t * 9] * (Lp.x - x) + NA[t * 9 + 1] * (Lp.y - y) + NA[t * 9 + 2] * (Lp.z - z) > 0) face = true; }
      if (face && mxx >= vb.min.x && mnx <= vb.max.x && mxy >= vb.min.y && mny <= vb.max.y && mxz >= vb.min.z && mnz <= vb.max.z) sel.push(t * 3, t * 3 + 1, t * 3 + 2);
    }
    const og = new THREE.BufferGeometry();
    for (const k in R.geo.attributes) og.setAttribute(k, R.geo.attributes[k]);
    og.setIndex(new THREE.BufferAttribute(new Uint32Array(sel), 1));
    const ov = new THREE.Mesh(og, new THREE.ShaderMaterial({uniforms: U, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      vertexShader: WINL_VS,
      fragmentShader: `uniform sampler2D map, cookie, dep; uniform mat4 lvp; uniform vec3 Lp, wc, wn, e1, e2, su, sv, col; uniform float far, tanH, RS, dref; uniform vec2 fd;
varying vec3 vP; varying vec3 vN; centroid varying vec2 vUv; varying float vT; varying float vTr;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
#include <logdepthbuf_fragment>
  vec3 r = vP - Lp; float dist = length(r); vec3 dir = r / dist;
  float cosT = dot(vN, -dir), side = dot(vP - wc, wn);
  if (vTr > 0.5 || cosT <= 0.0 || side < 10.0) discard;   // semi-transparent faces (2/15A's painted beams) take no window light
  float fo = fd.y > fd.x ? 1.0 - smoothstep(fd.x, fd.y, side) : 1.0; if (fo <= 0.0) discard;
  float s0 = dot(wc - Lp, wn) / dot(dir, wn);                   // the light to the window's plane along this ray
  vec3 q = Lp + dir * s0 - wc;
  vec2 ab = vec2(dot(q, e1), dot(q, e2));
  // the source (radius RS) is seen from here through a disc of radius RS * t / dist of the window: the cookie's average
  float rb = RS * (dist - s0) / dist, ck = 0.0;
  for (int i = 0; i < 16; i++) {
    float fi = float(i), rr = sqrt((fi + 0.5) / 16.0) * rb, an = fi * 2.399963;
    vec3 p = vec3(ab + rr * vec2(cos(an), sin(an)), 1.0);
    vec2 st = vec2(dot(su, p), dot(sv, p));
    if (st.x >= 0.0 && st.y >= 0.0 && st.x <= 1.0 && st.y <= 1.0) ck += texture2D(cookie, st).r;
  }
  ck /= 16.0;
  if (ck <= 0.004) discard;
  // occluders, PCSS: the blockers round the point (searched over the widest penumbra, a blocker at the window), then
  // the shadow filtered over the penumbra their mean distance gives
  vec4 c = lvp * vec4(vP, 1.0); vec2 uv = c.xy / c.w * 0.5 + 0.5;
  float wz = 2.0 * dist * tanH;                                 // the map's width at this distance
  float bias = 15.0 + 2.0 * wz / 512.0 / max(0.15, cosT);
  float sr = clamp(RS * (dist - s0) / s0 / wz, 1.5 / 512.0, 24.0 / 512.0), bsum = 0.0, bn = 0.0;
  for (int i = 0; i < 16; i++) {
    float fi = float(i), rr = sqrt((fi + 0.5) / 16.0) * sr, an = fi * 2.399963;
    float z = texture2D(dep, uv + rr * vec2(cos(an), sin(an))).r * far;
    if (z + bias < dist) { bsum += z; bn += 1.0; }
  }
  float vis = 1.0;
  if (bn > 0.0) {
    float db = bsum / bn, pr = clamp(RS * (dist - db) / db / wz, 1.0 / 512.0, 24.0 / 512.0);
    vis = 0.0;
    for (int i = 0; i < 16; i++) {
      float fi = float(i), rr = sqrt((fi + 0.5) / 16.0) * pr, an = fi * 2.399963 + 0.7;
      if (texture2D(dep, uv + rr * vec2(cos(an), sin(an))).r * far + bias >= dist) vis += 1.0 / 16.0;
    }
  }
  if (vis <= 0.0) discard;
  vec4 a = vT > 0.5 ? texture2D(map, vUv) : vec4(0.5);
  if (a.a < 0.5) discard;
  gl_FragColor = vec4(a.rgb * col * ck * vis * cosT * fo * dref * dref / (dist * dist), 1.0);
}`}));
    ov.renderOrder = 3; ov.frustumCulled = false; ov.visible = false;   // the per-pixel overlay: window.WINLLIVE (A/B), room map only
    const cb = winlCbBake(U, cookie, dep);
    U.cb = {value: cb.texture};
    const sh = c.shaft ? winlShaft(c, V, wc, n, e1, e2, Lp, U, R0) : null;
    WINL.list.push({cam, dep, depA, dscene, dsceneA, dmat, cookie, cb, ov, sel, lit, n: tri.length, nOv: sel.length / 3, proxies: new Map(), wc, Lp, U, sh});
  }
  if (WINL.list.length) winlBake(R);
  return WINL.list;
}
// The window light baked (GPU, 2026-11-13: the whole screen went white, the driver dead, with enhanced lighting on in
// B/19B; user: "Optimize the lighting ... the lowest load as possible. Bake something"). Everything the overlay computed
// per pixel per frame - the cookie's disc average (16 taps), the PCSS blocker search and filter on the room's depth map
// (32 taps), cos, the fade, the inverse square - depends on the room alone, so it is drawn once per room into a light
// map: the lit triangles of every window laid out by envPropLayout (the prop shadows' layout), one window per channel
// (RGBA: up to four; 2/15A has four), half float (the inverse square passes 1 near the window). Per frame the overlay
// reads that one texel, times the colour of each window and the texel's albedo; only where an actor stands in a
// window's view (act) does it test that window's actors' map, 2x2 taps. The actors' shadows are hard-ish (no PCSS).
const WINL_LM = 2048;
function winlBake(R) {
  const L = WINL.list.slice(0, 4), P = R.geo.attributes.position.array, nv = P.length / 3;
  if (WINL.list.length > 4) console.warn('window light: ' + WINL.list.length + ' windows, the bake holds 4');
  const tris = [...new Set(L.flatMap(w => { const t = []; for (let i = 0; i < w.sel.length; i += 3) t.push(w.sel[i] / 3); return t; }))].sort((a, b) => a - b);
  const sub = new Float32Array(tris.length * 9);
  tris.forEach((t, i) => sub.set(P.subarray(t * 9, t * 9 + 9), i * 9));
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sub, 3));
  const Ly = envPropLayout(sg, WINL_LM), lm = new Float32Array(nv * 2);
  tris.forEach((t, i) => lm.set(Ly.lm.subarray(i * 6, i * 6 + 6), t * 6));
  WINL.lmD = Ly.D;
  const rt = WINL.lmRT = new THREE.WebGLRenderTarget(WINL_LM, WINL_LM, {type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false});
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Ly.Q), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(Ly.QN), 3));
  g.setAttribute('lm', new THREE.BufferAttribute(new Float32Array(Ly.QL), 2));
  const sc = new THREE.Scene(), mesh = new THREE.Mesh(g); mesh.frustumCulled = false; sc.add(mesh);
  const cam = new THREE.Camera(), prevRT = renderer.getRenderTarget(), cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
  const ac = renderer.autoClear; renderer.autoClear = false;   // the windows add up in one target
  renderer.setClearColor(0x000000, 0); renderer.setRenderTarget(rt); renderer.clear();
  L.forEach((w, i) => {
    const ch = [0, 0, 0, 0]; ch[i] = 1;
    mesh.material = new THREE.ShaderMaterial({uniforms: {...w.U, chan: {value: new THREE.Vector4(...ch)}}, side: THREE.DoubleSide, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      vertexShader: 'attribute vec2 lm; varying vec3 vP; varying vec3 vN;\nvoid main() { vP = position; vN = normal; gl_Position = vec4(lm * 2.0 - 1.0, 0.0, 1.0); }',
      fragmentShader: WINL_BAKE_FS});
    renderer.render(sc, cam); mesh.material.dispose();
  });
  renderer.setRenderTarget(prevRT); renderer.setClearColor(cc, ca); renderer.autoClear = ac;
  g.dispose(); sg.dispose();
  const og = new THREE.BufferGeometry();
  for (const k in R.geo.attributes) og.setAttribute(k, R.geo.attributes[k]);
  og.setAttribute('lm', new THREE.BufferAttribute(lm, 2));
  og.setIndex(new THREE.BufferAttribute(new Uint32Array(tris.flatMap(t => [t * 3, t * 3 + 1, t * 3 + 2])), 1));
  const w0 = L[0], U = {map: {value: w0.U.map.value}, lmap: {value: rt.texture}, otBias: {value: 0}, act: {value: new THREE.Vector4(0, 0, 0, 0)}, far4: {value: new THREE.Vector4()}};
  for (let i = 0; i < 4; i++) { const w = L[i] || w0;
    U['depA' + i] = {value: w.depA.texture}; U['lvp' + i] = {value: w.U.lvp.value}; U['Lp' + i] = {value: w.U.Lp.value};
    U['col' + i] = {value: L[i] ? w.U.col.value : new THREE.Vector3()}; U.far4.value.setComponent(i, w.U.far.value); }
  const ov = WINL.ov = new THREE.Mesh(og, new THREE.ShaderMaterial({uniforms: U, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    vertexShader: WINL_VS.replace('attribute float tr;', 'attribute float tr; attribute vec2 lm; varying vec2 vLm;').replace('vTr = tr;', 'vTr = tr; vLm = lm;'),
    fragmentShader: WINL_LM_FS}));
  ov.renderOrder = 3; ov.frustumCulled = false;
  WINL.ovU = U;
}
// the bake: the old overlay's light without the albedo, into the window's channel
const WINL_BAKE_FS = `uniform sampler2D cookie, dep; uniform mat4 lvp; uniform vec3 Lp, wc, wn, e1, e2, su, sv; uniform float far, tanH, RS, dref; uniform vec2 fd; uniform vec4 chan;
varying vec3 vP; varying vec3 vN;
void main() {
  vec3 r = vP - Lp; float dist = length(r); vec3 dir = r / dist;
  float cosT = dot(normalize(vN), -dir), side = dot(vP - wc, wn);
  if (cosT <= 0.0 || side < 10.0) discard;
  float fo = fd.y > fd.x ? 1.0 - smoothstep(fd.x, fd.y, side) : 1.0; if (fo <= 0.0) discard;
  float s0 = dot(wc - Lp, wn) / dot(dir, wn);
  vec3 q = Lp + dir * s0 - wc; vec2 ab = vec2(dot(q, e1), dot(q, e2));
  float rb = RS * (dist - s0) / dist, ck = 0.0;
  for (int i = 0; i < 16; i++) {
    float fi = float(i), rr = sqrt((fi + 0.5) / 16.0) * rb, an = fi * 2.399963;
    vec3 p = vec3(ab + rr * vec2(cos(an), sin(an)), 1.0); vec2 st = vec2(dot(su, p), dot(sv, p));
    if (st.x >= 0.0 && st.y >= 0.0 && st.x <= 1.0 && st.y <= 1.0) ck += texture2D(cookie, st).r;
  }
  ck /= 16.0; if (ck <= 0.004) discard;
  vec4 c = lvp * vec4(vP, 1.0); vec2 uv = c.xy / c.w * 0.5 + 0.5;
  float wz = 2.0 * dist * tanH, bias = 15.0 + 2.0 * wz / 512.0 / max(0.15, cosT);
  float sr = clamp(RS * (dist - s0) / s0 / wz, 1.5 / 512.0, 24.0 / 512.0), bsum = 0.0, bn = 0.0;
  for (int i = 0; i < 16; i++) {
    float fi = float(i), rr = sqrt((fi + 0.5) / 16.0) * sr, an = fi * 2.399963;
    float z = texture2D(dep, uv + rr * vec2(cos(an), sin(an))).r * far;
    if (z + bias < dist) { bsum += z; bn += 1.0; }
  }
  float vis = 1.0;
  if (bn > 0.0) {
    float db = bsum / bn, pr = clamp(RS * (dist - db) / db / wz, 1.0 / 512.0, 24.0 / 512.0); vis = 0.0;
    for (int i = 0; i < 16; i++) {
      float fi = float(i), rr = sqrt((fi + 0.5) / 16.0) * pr, an = fi * 2.399963 + 0.7;
      if (texture2D(dep, uv + rr * vec2(cos(an), sin(an))).r * far + bias >= dist) vis += 1.0 / 16.0;
    }
  }
  gl_FragColor = chan * (ck * vis * cosT * fo * dref * dref / (dist * dist));
}`;
// per frame: one light-map texel; an actor's shadow (2x2 taps of that window's actors' map) only where one is in view
const WINL_LM_FS = `uniform sampler2D map, lmap, depA0, depA1, depA2, depA3; uniform mat4 lvp0, lvp1, lvp2, lvp3; uniform vec3 Lp0, Lp1, Lp2, Lp3, col0, col1, col2, col3;
uniform vec4 act, far4;
varying vec3 vP; varying vec3 vN; centroid varying vec2 vUv; varying float vT; varying float vTr; varying vec2 vLm;
#include <common>
#include <logdepthbuf_pars_fragment>
float winlAvis(sampler2D d, mat4 m, vec3 L, float f) {
  vec4 c = m * vec4(vP, 1.0); vec2 uv = c.xy / c.w * 0.5 + 0.5; float dist = length(vP - L) - 60.0, o = 0.75 / 512.0;
  return 0.25 * (step(dist, texture2D(d, uv + vec2(-o, -o)).r * f) + step(dist, texture2D(d, uv + vec2(o, -o)).r * f)
    + step(dist, texture2D(d, uv + vec2(-o, o)).r * f) + step(dist, texture2D(d, uv + vec2(o, o)).r * f));
}
void main() {
#include <logdepthbuf_fragment>
  if (vTr > 0.5) discard;   // semi-transparent faces (2/15A's painted beams) take no window light
  vec4 w = texture2D(lmap, vLm);
  if (w.r + w.g + w.b + w.a < 0.002) discard;
  vec4 a = vT > 0.5 ? texture2D(map, vUv) : vec4(0.5);
  if (a.a < 0.5) discard;
  if (act.x > 0.5 && w.r > 0.002) w.r *= winlAvis(depA0, lvp0, Lp0, far4.x);
  if (act.y > 0.5 && w.g > 0.002) w.g *= winlAvis(depA1, lvp1, Lp1, far4.y);
  if (act.z > 0.5 && w.b > 0.002) w.b *= winlAvis(depA2, lvp2, Lp2, far4.z);
  if (act.w > 0.5 && w.a > 0.002) w.a *= winlAvis(depA3, lvp3, Lp3, far4.w);
  gl_FragColor = vec4(a.rgb * (col0 * w.r + col1 * w.g + col2 * w.b + col3 * w.a), 1.0);
}`;
// The shafts' and the dust's sample baked (2026-11-13): over the cookie's own grid, the cookie (R) and the distance from
// the light to the first room surface along that texel's ray (G, / far: the room's depth map read where the ray crosses
// the window). winlLit = one fetch instead of a cookie fetch, a matrix and a depth fetch. The actors no longer cut the
// shafts (the room does).
function winlCbBake(U, cookie, dep) {
  const W = cookie.image.width, H = cookie.image.height;
  const rt = new THREE.WebGLRenderTarget(W, H, {type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false});
  const g = new THREE.PlaneGeometry(2, 2), m = new THREE.Mesh(g, new THREE.ShaderMaterial({depthTest: false, depthWrite: false,
    uniforms: {cookie: {value: cookie}, dep: {value: dep.texture}, tx: {value: new THREE.Vector2(1 / W, 1 / H)}, lvp: U.lvp, wc: U.wc, e1: U.e1, e2: U.e2, su: U.su, sv: U.sv},
    vertexShader: 'varying vec2 st; void main() { st = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D cookie, dep; uniform vec2 tx; uniform mat4 lvp; uniform vec3 wc, e1, e2, su, sv; varying vec2 st;
void main() {
  float det = su.x * sv.y - su.y * sv.x, x = st.x - su.z, y = st.y - sv.z;
  float a = (sv.y * x - su.y * y) / det, b = (su.x * y - sv.x * x) / det;
  vec4 c = lvp * vec4(wc + e1 * a + e2 * b, 1.0);
  // the cookie blurred for the shafts and the dust only (user 2026-11-13: the streaks looked too sharp): a 7 x 7
  // gaussian 2 texels apart (+-6 texels of the cookie), once per room; the room's own light map keeps the sharp cookie
  float ck = 0.0, ws = 0.0;
  for (int i = -3; i <= 3; i++) for (int j = -3; j <= 3; j++) { float g = exp(-float(i * i + j * j) / 4.5); ck += g * texture2D(cookie, st + vec2(float(i), float(j)) * 2.0 * tx).r; ws += g; }
  gl_FragColor = vec4(ck / ws, texture2D(dep, c.xy / c.w * 0.5 + 0.5).r, 0.0, 1.0);
}`}));
  m.frustumCulled = false;
  const sc = new THREE.Scene(); sc.add(m);
  const prevRT = renderer.getRenderTarget(); renderer.setRenderTarget(rt); renderer.render(sc, new THREE.Camera()); renderer.setRenderTarget(prevRT);
  g.dispose(); m.material.dispose();
  return rt;
}
// Light shafts and dust (NOT THE GAME, user 2026-11-12, 2/15A: "faint bluish light shafts from windows with dust
// particles flying in it"). Per window with `shaft` (its strength): the volume the window's light passes through, from
// the window's rectangle along the rays from the light down to the floor, drawn on the faces where the eye ray leaves it (both sides drawn, the exit found from its six planes) and ray-marched
// from the eye to that face: each step lit by the cookie where its ray from the light crosses the window (the bars
// make streaks) and by the light's depth map (the stairs cut the shaft), fading with the distance from the window.
// The dust: points spread through the same volume, drifting slowly down and sideways, each as bright as the cookie and
// the depth map make its spot, so motes only glint inside the light.
const WINL_SHAFT_VS = `#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vP;
void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
#include <logdepthbuf_vertex>
}`;
const WINL_SAMPLE = `uniform sampler2D cb; uniform vec3 Lp, wc, wn, e1, e2, su, sv, col; uniform float far, RS, time;
float winlLit(vec3 P) {
  vec3 r = P - Lp; float dist = length(r); vec3 dir = r / dist;
  if (dot(P - wc, wn) < 10.0) return 0.0;
  float s0 = dot(wc - Lp, wn) / dot(dir, wn); vec3 q = Lp + dir * s0 - wc;
  vec3 p = vec3(dot(q, e1), dot(q, e2), 1.0); vec2 st = vec2(dot(su, p), dot(sv, p));
  if (st.x < 0.0 || st.y < 0.0 || st.x > 1.0 || st.y > 1.0) return 0.0;
  vec2 k = texture2D(cb, st).rg;   // winlCbBake: cookie, the first room surface along this ray / far
  return k.x > 0.004 && k.y * far + 60.0 >= dist ? k.x : 0.0;
}
`;
// the window's light volume: its rectangle (grown by pad) along the rays from the light down to floorY
function winlVolume(c, V, wc, n, e1, e2, Lp, floorY, pad) {
  let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
  for (const v of V) { const q = v.clone().sub(wc), a = q.dot(e1), b = q.dot(e2); a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
  a0 -= pad; b0 -= pad; a1 += pad; b1 += pad;
  const near = [], farP = [];
  for (const [a, b] of [[a0, b0], [a1, b0], [a1, b1], [a0, b1]]) {
    const p = wc.clone().addScaledVector(e1, a).addScaledVector(e2, b), s = Math.max(1, (floorY - Lp.y) / (p.y - Lp.y));
    near.push(p.clone().addScaledVector(n, 12)); farP.push(Lp.clone().addScaledVector(p.clone().sub(Lp), s));
  }
  const bx = new THREE.Box3().setFromPoints([...near, ...farP]);
  return {a0, a1, b0, b1, near, farP, min: bx.min, max: bx.max};
}
function winlShaft(c, V, wc, n, e1, e2, Lp, U, R0) {
  const floorY = (c.floorY === undefined ? R0.max.y : c.floorY) - 20, vol = winlVolume(c, V, wc, n, e1, e2, Lp, floorY, 0);
  const {a0, a1, b0, b1, near, farP} = vol;
  const len = near.reduce((m, p, i) => Math.max(m, p.distanceTo(farP[i])), 0);
  const pos = [...near, ...farP].flatMap(p => [p.x, p.y, p.z]), idx = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6];
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; idx.push(i, 4 + i, 4 + j, i, 4 + j, j); }
  const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); bg.setIndex(idx);
  // the volume's six planes (outward normal, offset): the march runs only between where the eye ray enters and leaves it
  const all = [...near, ...farP], cen = all.reduce((m, p) => m.add(p), new THREE.Vector3()).divideScalar(8), planes = [];
  for (const f of [[0, 1, 2], [4, 5, 6], [0, 1, 5], [1, 2, 6], [2, 3, 7], [3, 0, 4]]) {
    const [p0, p1, p2] = f.map(i => all[i]), pn = p1.clone().sub(p0).cross(p2.clone().sub(p0)).normalize();
    if (pn.dot(cen.clone().sub(p0)) > 0) pn.negate();
    planes.push(new THREE.Vector4(pn.x, pn.y, pn.z, pn.dot(p0)));
  }
  const SU = {cb: U.cb, Lp: U.Lp, wc: U.wc, wn: U.wn, e1: U.e1, e2: U.e2, su: U.su, sv: U.sv, far: U.far, RS: U.RS,
    col: {value: new THREE.Vector3(...(c.shaftCol || [0.55, 0.68, 1.0]))}, time: {value: 0}, camL: {value: new THREE.Vector3()},
    len: {value: len}, k: {value: c.shaft}, shIn: {value: c.shaftIn || 500}, planes: {value: planes}, dustK: {value: c.dust === undefined ? 1 : c.dust}};
  const add = {transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor};
  const beam = new THREE.Mesh(bg, new THREE.ShaderMaterial({...add, uniforms: SU, side: THREE.DoubleSide, vertexShader: WINL_SHAFT_VS,
    fragmentShader: `${WINL_SAMPLE}uniform vec3 camL; uniform float len, k, shIn; uniform vec4 planes[6]; varying vec3 vP;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
#include <logdepthbuf_fragment>
  vec3 rd = vP - camL; float L = length(rd); rd /= L;
  float t0 = 0.0, t1 = 1e9;
  for (int i = 0; i < 6; i++) {
    float dn = dot(planes[i].xyz, rd), num = planes[i].w - dot(planes[i].xyz, camL);
    if (abs(dn) < 1e-6) { if (num < 0.0) discard; }
    else if (dn < 0.0) t0 = max(t0, num / dn); else t1 = min(t1, num / dn);
  }
  if (t1 <= t0 || abs(L - t1) > 4.0 + 0.002 * L) discard;   // drawn both sides: only the face where the eye ray leaves
  float dl = (t1 - t0) / 10.0, j = fract(sin(dot(gl_FragCoord.xy + time, vec2(12.9898, 78.233))) * 43758.5453), acc = 0.0;
  for (int i = 0; i < 10; i++) {
    vec3 P = camL + rd * (t0 + (float(i) + j) * dl); float side = dot(P - wc, wn);
    if (side < 10.0) continue;
    acc += winlLit(P) * smoothstep(10.0, shIn, side) * exp(-2.0 * side / len);   // c.shaftIn: fade-in depth below the glass (default 500)
  }
  vec3 o = col * acc * dl * k * 0.0005;
  if (dot(o, vec3(1.0)) < 0.0005) discard;
  gl_FragColor = vec4(o, 1.0);
}`}));
  // the dust: (a, b) across the window, t along the ray to the floor, a random phase
  const N = c.dustN || 64, dp = new Float32Array(N * 3), ds = new Float32Array(N * 4);   // c.dustN: count (default 64; 260 before 2026-11-13)
  let h = 1234567; const rnd = () => (h = (h * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < N; i++) ds.set([rnd(), rnd(), rnd(), rnd()], i * 4);
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(dp, 3)); dg.setAttribute('seed', new THREE.BufferAttribute(ds, 4));
  const DU = {...SU, ab: {value: new THREE.Vector4(a0, a1, b0, b1)}, floorY: {value: floorY}};
  const dust = new THREE.Points(dg, new THREE.ShaderMaterial({...add, uniforms: DU,
    vertexShader: `${WINL_SAMPLE}uniform vec4 ab; uniform float floorY, dustK; attribute vec4 seed; varying float vB;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  float ph = seed.w * 6.2832, sp = 0.6 + seed.w;
  float a = fract(seed.x + 0.03 * sin(time * 0.21 * sp + ph)), b = fract(seed.y + time * 0.006 * sp + 0.02 * sin(time * 0.17 + ph * 3.0)), t = fract(seed.z + time * 0.004 * sp);
  vec3 p = wc + e1 * mix(ab.x, ab.y, a) + e2 * mix(ab.z, ab.w, b) + wn * 12.0;
  float s = (floorY - Lp.y) / (p.y - Lp.y); vec3 P = Lp + (p - Lp) * (1.0 + t * (s - 1.0));
  P += vec3(sin(time * 0.37 * sp + ph), sin(time * 0.29 * sp + ph * 2.0), cos(time * 0.33 * sp + ph)) * 60.0;
  float side = dot(P - wc, wn);
  vB = dustK * winlLit(P) * smoothstep(0.0, 0.1, t) * smoothstep(1.0, 0.85, t) * (0.55 + 0.45 * sin(time * 2.3 * sp + ph * 5.0)) * exp(-1.5 * side / ${len.toFixed(1)});
  vec4 mv = modelViewMatrix * vec4(P, 1.0); gl_Position = projectionMatrix * mv;
  gl_PointSize = vB <= 0.0 ? 0.0 : clamp(24000.0 / -mv.z, 2.0, 6.0);
#include <logdepthbuf_vertex>
}`,
    fragmentShader: `uniform vec3 col; varying float vB;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
#include <logdepthbuf_fragment>
  vec2 d = gl_PointCoord - 0.5; float r = dot(d, d) * 4.0; if (r > 1.0 || vB <= 0.0) discard;
  gl_FragColor = vec4((col * 0.6 + 0.4) * vB * 0.9 * (1.0 - r), 1.0);
}`}));
  // Polygon shafts (user 2026-11-13: "polygonal shafts as they used to do in older games ... a series of low poly, one
  // polygon shafts per window"): flat slabs through the same volume, two crossed families, each plane holding the light
  // and one line of the window (fixed b: spanned by e1 and the rays; fixed a: by e2), so a pixel on a slab is lit by
  // the one cookie texel its ray from the light came through (the bars streak along the slab) and cut by the room the
  // same way (winlLit: one fetch). Each slab stands for the slice of volume between it and the next: weight
  // spacing / |cos| of the eye ray to its plane (capped), halved for the two families, so the sum matches the march
  // integral; slabs turned edge-on to the eye fade out. Default; the march stays as winShaftMarch.
  const nS = c.shaftN || 5, pp = [], pn = [], pt = [], pi = [];
  const onFloor = p => Lp.clone().addScaledVector(p.clone().sub(Lp), Math.max(1, (floorY - Lp.y) / (p.y - Lp.y)));
  const wpt = (a, b) => wc.clone().addScaledVector(e1, a).addScaledVector(e2, b);
  for (const fam of [0, 1]) for (let i = 0; i < nS; i++) {
    const u = (i + 0.5) / nS, sp = fam ? (a1 - a0) / nS : (b1 - b0) / nS;
    const ends = fam ? [[a0 + u * (a1 - a0), b0], [a0 + u * (a1 - a0), b1]] : [[a0, b0 + u * (b1 - b0)], [a1, b0 + u * (b1 - b0)]];
    const q0 = wpt(...ends[0]), q1 = wpt(...ends[1]), Nn = q1.clone().sub(q0).cross(q0.clone().sub(Lp)).normalize();
    const v0 = pp.length / 3;
    for (const [q, tt, x] of [[q0, 0, 0], [q1, 0, 1], [onFloor(q1), 1, 1], [onFloor(q0), 1, 0]]) {
      const p = tt ? q : q.clone().addScaledVector(n, 12);
      pp.push(p.x, p.y, p.z); pn.push(Nn.x, Nn.y, Nn.z); pt.push(tt, sp, x);
    }
    pi.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
  }
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3));
  pg.setAttribute('nrm', new THREE.Float32BufferAttribute(pn, 3)); pg.setAttribute('tw', new THREE.Float32BufferAttribute(pt, 3)); pg.setIndex(pi);
  const poly = new THREE.Mesh(pg, new THREE.ShaderMaterial({...add, uniforms: SU, side: THREE.DoubleSide,
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 nrm; attribute vec3 tw; varying vec3 vP, vN, vT;
void main() { vP = position; vN = nrm; vT = tw; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
#include <logdepthbuf_vertex>
}`,
    fragmentShader: `${WINL_SAMPLE}uniform vec3 camL; uniform float len, k; varying vec3 vP, vN, vT;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
#include <logdepthbuf_fragment>
  float side = dot(vP - wc, wn); if (side < 10.0) discard;
  float c = abs(dot(normalize(vN), normalize(camL - vP)));
  float w = smoothstep(0.04, 0.3, c) / max(c, 0.25) * smoothstep(1.0, 0.85, vT.x) * smoothstep(10.0, 500.0, side) * exp(-2.0 * side / len)
    * smoothstep(0.0, 0.12, vT.z) * smoothstep(1.0, 0.88, vT.z);   // soft side edges (vT.z: 0..1 across the slab)
  if (w < 0.001) discard;
  float l = winlLit(vP); if (l <= 0.0) discard;
  gl_FragColor = vec4(col * l * w * vT.y * 0.65 * k * 0.0005, 1.0);
}`}));
  // The baked box (user 2026-11-13: "a 4-sided box that starts at the window and finishes where the light shafts
  // touch the surface ... bake those nice blurry light shafts onto its 4 sides ... semi-transparent, double-sided so the
  // inner sides show too"). The volume's 4 side faces (window edge to the floor), each a 256 x 256 tile of one 512
  // half-float atlas. Baked once per room: per texel, the march's own sum (blurred cookie x room cut x the fade from the
  // window) across the volume from that face to the opposite one, 48 steps, halved (a view through the box crosses two
  // faces), its edges softened. Drawn: one fetch x colour; faces turned edge-on fade out. Default; window.WINL_SHAFT = 'slab' = the slab polygons, winShaftMarch = the march.
  const C4 = [[a0, b0], [a1, b0], [a1, b1], [a0, b1]], Es = [], Os = [];
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4;
    Es.push(new THREE.Vector4(...C4[i], ...C4[j])); Os.push(new THREE.Vector4(...C4[(i + 3) % 4], ...C4[(j + 1) % 4])); }
  const BXU = {...SU, Es: {value: Es}, Os: {value: Os}, floorY: {value: floorY}, bw: {value: c.shaftSpread === undefined ? (window.WINL_SPREAD || 0.35) : c.shaftSpread},
    flatK: {value: window.WINL_SHAFT_PATTERN ? 0 : window.WINL_SHAFT_CUT ? 1 : 2}};   // default 2 (user 2026-11-13: homogeneous): no pattern, no room cut; WINL_SHAFT_CUT = the room still cuts them   // WINL_SHAFT_PATTERN = the cookie's streaks (before 2026-11-13 evening)
  const brt = new THREE.WebGLRenderTarget(512, 512, {type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false});
  { const g = new THREE.PlaneGeometry(2, 2), m = new THREE.Mesh(g, new THREE.ShaderMaterial({depthTest: false, depthWrite: false, uniforms: BXU,
      vertexShader: 'varying vec2 st; void main() { st = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `${WINL_SAMPLE}uniform vec4 Es[4], Os[4]; uniform float floorY, len, k, bw; varying vec2 st;
// flat (user 2026-11-13: "perfectly blurred, homogeneous shafts ... remove all the shaft definition"): the window's
// whole opening lights evenly, no cookie pattern (no bars, no glass); only the room still cuts the light (cb's depth)
uniform float flatK;
float winlFlat(vec3 P) {
  vec3 r = P - Lp; float dist = length(r); vec3 dir = r / dist;
  if (dot(P - wc, wn) < 10.0) return 0.0;
  float s0 = dot(wc - Lp, wn) / dot(dir, wn); vec3 q = Lp + dir * s0 - wc;
  vec3 p = vec3(dot(q, e1), dot(q, e2), 1.0); vec2 st = vec2(dot(su, p), dot(sv, p));
  if (st.x < 0.0 || st.y < 0.0 || st.x > 1.0 || st.y > 1.0) return 0.0;
  return flatK > 1.5 || texture2D(cb, st).g * far + 60.0 >= dist ? 1.0 : 0.0;   // flatK 2: no room cut either
}
vec3 shP(vec2 ab, float t) {
  vec3 q = wc + e1 * ab.x + e2 * ab.y, nr = q + wn * 12.0;
  float s = max(1.0, (floorY - Lp.y) / (q.y - Lp.y));
  return mix(nr, Lp + (q - Lp) * s, t);
}
void main() {
  vec2 qd = floor(st * 2.0), uv = fract(st * 2.0); int fi = int(qd.x + 2.0 * qd.y);
  vec4 E = Es[0], O = Os[0];
  if (fi == 1) { E = Es[1]; O = Os[1]; } else if (fi == 2) { E = Es[2]; O = Os[2]; } else if (fi == 3) { E = Es[3]; O = Os[3]; }
  // spread (user 2026-11-13: the original shafts are an even glow with faint soft darker patches, not separate shafts):
  // each texel averages the light over +-bw (0.25) of the edge across the face (7 gaussian taps) and +-bw/4 along it, 24 steps
  // each through the volume (one-time: 336 lookups a texel)
  float acc = 0.0, wsum = 0.0, dl = 0.0;
  for (int j = -3; j <= 3; j++) for (int m = 0; m < 2; m++) {
    float u = clamp(uv.x + float(j) / 3.0 * bw, 0.0, 1.0), t = clamp(uv.y + (float(m) - 0.5) * 0.5 * bw, 0.0, 1.0), g = exp(-float(j * j) / 4.5);
    vec2 S = mix(E.xy, E.zw, u), T = mix(O.xy, O.zw, u);
    float d = distance(shP(S, t), shP(T, t)) / 24.0, a = 0.0;
    for (int i = 0; i < 24; i++) {
      vec3 P = shP(mix(S, T, (float(i) + 0.5) / 24.0), t); float side = dot(P - wc, wn);
      if (side < 10.0) continue;
      a += (flatK > 0.5 ? winlFlat(P) : winlLit(P)) * smoothstep(10.0, 500.0, side) * exp(-2.0 * side / len);
    }
    acc += g * a * d; wsum += g;
  }
  acc /= wsum; dl = 1.0;
  acc *= flatK > 1.5   // even look (user 2026-11-13 "perfectly blurred"): a full bell across each face, soft at both ends, no edge left
    ? smoothstep(0.0, 0.5, uv.x) * smoothstep(1.0, 0.5, uv.x) * smoothstep(0.0, 0.25, uv.y) * smoothstep(1.0, 0.55, uv.y)
    : smoothstep(0.0, 0.2, uv.x) * smoothstep(1.0, 0.8, uv.x) * smoothstep(1.0, 0.9, uv.y);   // soft box edges: sides and the floor end
  gl_FragColor = vec4(acc * dl * k * 0.0005 * 0.5, 0.0, 0.0, 1.0);
}`}));
    m.frustumCulled = false; const sc = new THREE.Scene(); sc.add(m);
    const prevRT = renderer.getRenderTarget(); renderer.setRenderTarget(brt); renderer.render(sc, new THREE.Camera()); renderer.setRenderTarget(prevRT);
    g.dispose(); m.material.dispose(); }
  // the faces: ONE quad each (4 sides = 8 triangles a window; user rule: no dense geometry). The sides are trapezoids,
  // so the texture place is not interpolated from the corners (that skews it) but worked out per pixel from the point
  // itself, the bake's own mapping: the ray from the light through it crosses the window at (a, b) -> u along the
  // face's window edge; t = how far the point is from the window end towards the floor end along that ray.
  const shP = (ab, t) => { const q = wpt(ab[0], ab[1]), nr = q.clone().addScaledVector(n, 12); return nr.lerp(onFloor(q), t); };
  const xp = [], xn = [], xe = [], xo = [], xi = [];
  for (let fi = 0; fi < 4; fi++) {
    const E = Es[fi], v0 = xp.length / 3;
    const fa = shP([E.x, E.y], 0.5), fb = shP([E.z, E.w], 0.5), ft = shP([(E.x + E.z) / 2, (E.y + E.w) / 2], 1), fn0 = shP([(E.x + E.z) / 2, (E.y + E.w) / 2], 0);
    const Nn = fb.clone().sub(fa).cross(ft.clone().sub(fn0)).normalize();
    for (const [ab, t] of [[[E.x, E.y], 0], [[E.z, E.w], 0], [[E.z, E.w], 1], [[E.x, E.y], 1]]) {
      const q = shP(ab, t); xp.push(q.x, q.y, q.z); xn.push(Nn.x, Nn.y, Nn.z); xe.push(E.x, E.y, E.z, E.w); xo.push(fi % 2, fi >> 1);
    }
    xi.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
  }
  for (const t of [0, 1]) { const v0 = xp.length / 3;
    for (const ab of [[a0, b0], [a1, b0], [a1, b1], [a0, b1]]) { const q = shP(ab, t); xp.push(q.x, q.y, q.z); xn.push(n.x, n.y, n.z); xe.push(0, 0, 1, 0); xo.push(-1, -1); }
    xi.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3); }
  const xg = new THREE.BufferGeometry(); xg.setAttribute('position', new THREE.Float32BufferAttribute(xp, 3));
  xg.setAttribute('nrm', new THREE.Float32BufferAttribute(xn, 3)); xg.setAttribute('fe', new THREE.Float32BufferAttribute(xe, 4));
  xg.setAttribute('fo', new THREE.Float32BufferAttribute(xo, 2)); xg.setIndex(xi);
  // even look (default): the box is a volume, not four painted faces. Each pixel takes the length of its eye ray inside the
  // box (cut by the 4 side planes, the window plane and the floor), at that chord's own falloff, so the light is
  // perfectly even and fades to nothing at the silhouettes by itself: no bake pattern, no face bells, no edges.
  const ic = shP([(a0 + a1) / 2, (b0 + b1) / 2], 0.5), N4 = [];
  const P4 = [];
  for (let fi = 0; fi < 4; fi++) { const E = Es[fi], p0 = shP([E.x, E.y], 0), p1 = shP([E.z, E.w], 0), p2 = shP([E.x, E.y], 1);
    const N = p1.clone().sub(p0).cross(p2.clone().sub(p0)).normalize();
    if (N.dot(ic.clone().sub(p0)) < 0) N.negate(); N4.push(N); P4.push(p0); }
  const even = !(window.WINL_SHAFT_PATTERN || window.WINL_SHAFT_CUT);
  const XU = {bake: {value: brt.texture}, col: SU.col, camL: SU.camL, boxK: {value: window.WINL_SHAFT_PATTERN || window.WINL_SHAFT_CUT ? 1.3 : 1.0},
    even: {value: even ? 1 : 0}, N4: {value: N4}, P4: {value: P4}, abR: {value: new THREE.Vector4(a0, a1, b0, b1)}, rim: {value: window.WINL_RIM || 0.35}, len: SU.len, k: SU.k, evenK: {value: window.WINL_EVEN_K || 1.6}, cutK: {value: c.shaftCut ? 1 : 0}, cb: SU.cb, far: SU.far, su: SU.su, sv: SU.sv, Lp: SU.Lp, wc: SU.wc, wn: SU.wn, e1: SU.e1, e2: SU.e2, floorY: {value: floorY}};
  const box = new THREE.Mesh(xg, new THREE.ShaderMaterial({...add, uniforms: XU, side: THREE.DoubleSide,
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 nrm; attribute vec4 fe; attribute vec2 fo; varying vec3 vP, vN; varying vec4 vE; varying vec2 vO;
void main() { vP = position; vN = nrm; vE = fe; vO = fo; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
#include <logdepthbuf_vertex>
}`,
    fragmentShader: `uniform sampler2D bake; uniform vec3 col, camL, Lp, wc, wn, e1, e2; uniform float boxK, floorY; varying vec3 vP, vN; varying vec4 vE; varying vec2 vO;
uniform float even, len, k, evenK, rim, cutK, far; uniform vec3 N4[4], P4[4], su, sv; uniform vec4 abR; uniform sampler2D cb;
float evDen(vec3 P) {   // the volume's density at P: 1 in the core, smooth to 0 at the four sides and both ends
  float side = dot(P - wc, wn); if (side < 10.0) return 0.0;
  vec3 rr = P - Lp, q = Lp + rr * (dot(wc - Lp, wn) / dot(rr, wn));
  vec2 ab = vec2(dot(q - wc, e1), dot(q - wc, e2)), w = (ab - abR.xz) / (abR.yw - abR.xz);
  vec3 nr = q + wn * 12.0, fr = Lp + (q - Lp) * max(1.0, (floorY - Lp.y) / (q.y - Lp.y));
  float t = clamp(distance(P, nr) / distance(fr, nr), 0.0, 1.0);
  // c.shaftCut (user 2026-11-17, B/000: "the marked area has to have a shadow"): the air the room shadows takes no light,
  // the floor light's own test (winlCbBake: first room surface along the ray from the light)
  if (cutK > 0.5) { vec3 pw = vec3(ab, 1.0); vec2 st = vec2(dot(su, pw), dot(sv, pw));
    if (st.x < 0.0 || st.y < 0.0 || st.x > 1.0 || st.y > 1.0 || texture2D(cb, st).g * far + 60.0 < length(rr)) return 0.0; }
  return smoothstep(0.0, rim, w.x) * smoothstep(1.0, 1.0 - rim, w.x) * smoothstep(0.0, rim, w.y) * smoothstep(1.0, 1.0 - rim, w.y)
    * smoothstep(10.0, 250.0, side) * exp(-2.0 * side / len) * smoothstep(1.0, 0.55, t);
}
#include <common>
#include <logdepthbuf_pars_fragment>
void clipPl(vec3 o, vec3 d, vec3 p0, vec3 N, float id, inout vec4 r) {   // r = tIn, tOut, in plane, out plane
  float f0 = dot(o - p0, N), dn = dot(d, N);
  if (abs(dn) < 1e-6) { if (f0 < 0.0) r.y = -1.0; return; }
  float t = -f0 / dn;
  if (dn > 0.0) { if (t > r.x) { r.x = t; r.z = id; } } else if (t < r.y) { r.y = t; r.w = id; }
}
void main() {
#include <logdepthbuf_fragment>
  if (even > 0.5) {
    vec3 d = vP - camL; float tf = length(d); d /= tf;
    vec4 r = vec4(0.0, 1e9, -1.0, -1.0);
    for (int i = 0; i < 4; i++) clipPl(camL, d, P4[i], N4[i], float(i), r);
    clipPl(camL, d, wc + wn * 12.0, wn, 4.0, r);
    clipPl(camL, d, vec3(0.0, floorY, 0.0), vec3(0.0, sign(Lp.y - floorY), 0.0), 5.0, r);
    float L = r.y - r.x; if (L <= 0.0) discard;
    float eps = max(4.0, tf * 0.003);
    // one fragment per pixel carries the chord: the exit face, or the entry face when the ray leaves through an open end
    if (abs(tf - r.y) >= eps) discard;   // closed box, drawn both sides: only the face where the eye ray leaves
    float dl = L / 12.0, acc = 0.0;
    for (int i = 0; i < 12; i++) acc += evDen(camL + d * (r.x + (float(i) + 0.5) * dl));
    float v = acc * dl * k * 0.0005 * evenK * boxK;
    if (v < 0.0004) discard;
    gl_FragColor = vec4(col * v, 1.0); return;
  }
  if (vO.x < 0.0) discard;
  float c = abs(dot(vN, normalize(camL - vP)));
  vec3 r = vP - Lp, q = Lp + r * (dot(wc - Lp, wn) / dot(r, wn));
  vec2 ab = vec2(dot(q - wc, e1), dot(q - wc, e2)), d = vE.zw - vE.xy;
  float u = clamp(dot(ab - vE.xy, d) / dot(d, d), 0.0, 1.0);
  vec3 nr = q + wn * 12.0, fr = Lp + (q - Lp) * max(1.0, (floorY - Lp.y) / (q.y - Lp.y));
  float t = clamp(distance(vP, nr) / distance(fr, nr), 0.0, 1.0);
  float v = texture2D(bake, (vO + 0.002 + vec2(u, t) * 0.996) * 0.5).r * smoothstep(0.0, 0.6, c) * boxK;
  if (v < 0.0004) discard;
  gl_FragColor = vec4(col * v, 1.0);
}`}));
  box.userData.rt = brt;
  beam.renderOrder = poly.renderOrder = box.renderOrder = 4; dust.renderOrder = 5; beam.frustumCulled = poly.frustumCulled = box.frustumCulled = dust.frustumCulled = false;
  return {beam, poly, box, dust, U: SU, XU, mode: c.shaftMode};
}
function envWindowLight(on) {
  const au = winlAU(), w0 = on ? envWindowBuild()[0] : null;
  au.winOn.value = w0 ? 1 : 0;
  if (w0) { const U = w0.U; root.updateMatrixWorld(); au.winRootInv.value.copy(root.matrixWorld).invert();
    au.winCookie.value = U.cookie.value; au.winDep.value = U.dep.value; au.winDepA.value = w0.depA.texture; au.winLvp.value.copy(U.lvp.value);
    for (const [k, u] of [['Lp', 'Lp'], ['Wc', 'wc'], ['Wn', 'wn'], ['E1', 'e1'], ['E2', 'e2'], ['Su', 'su'], ['Sv', 'sv'], ['Col', 'col']]) au['win' + k].value.copy(U[u].value);
    au.winFar.value = U.far.value; au.winTanH.value = U.tanH.value; au.winRS.value = U.RS.value; au.winDref.value = U.dref.value; }
  if (!on && !WINL.list.length) return;
  const list = on ? envWindowBuild() : WINL.list;
  const shOn = on && envOpt('winShafts'), camL = shOn ? root.worldToLocal(camera.getWorldPosition(new THREE.Vector3())) : null;
  const live = !!window.WINLLIVE;
  if (WINL.ov) { WINL.ov.visible = on && !live;
    if (on && !live) { if (WINL.ov.parent !== root) root.add(WINL.ov); WINL.ovU.otBias.value = (!$('otbias') || $('otbias').checked) ? OT_BIAS_UNITS : 0; } }
  for (const [i, w] of list.entries()) {
    w.ov.visible = on && live;
    if (w.sh) { const march = envOpt('winShaftMarch') && document.getElementById('winShaftMarch') !== null;
      const slab = !march && (window.WINL_SHAFT || w.sh.mode) === 'slab';   // c.shaftMode: per window default (B/000)
      w.sh.beam.visible = shOn && march; w.sh.poly.visible = shOn && slab; w.sh.box.visible = shOn && !march && !slab; w.sh.dust.visible = shOn;
      if (shOn) { if (w.sh.beam.parent !== root) root.add(w.sh.beam, w.sh.poly, w.sh.box, w.sh.dust); w.sh.U.camL.value.copy(camL); w.sh.U.time.value = (typeof fxNow === 'function' ? fxNow() : performance.now()) / 1000 % 10000; } }
    if (!on) continue;
    if (live && w.ov.parent !== root) root.add(w.ov);
    w.ov.material.uniforms.otBias.value = (!$('otbias') || $('otbias').checked) ? OT_BIAS_UNITS : 0;
    // the actors in the light's view, at their current pose (proxies sharing their geometry)
    const seen = new Set();
    for (const a of (typeof evActors !== 'undefined' ? evActors : [])) {
      if (!a.mesh || !a.o || !a.o.visible) continue;
      let p = w.proxies.get(a);
      if (!p) { p = new THREE.Mesh(a.mesh.geometry, w.dmat); p.matrixAutoUpdate = false; p.frustumCulled = false; w.proxies.set(a, p); w.dsceneA.add(p); }
      a.o.updateMatrix(); p.geometry = a.mesh.geometry; p.matrix.copy(a.o.matrix); p.matrixWorldNeedsUpdate = true; seen.add(a);
    }
    for (const [a, p] of w.proxies) if (!seen.has(a)) { w.dsceneA.remove(p); w.proxies.delete(a); }
    if (WINL.ovU && i < 4) WINL.ovU.act.value.setComponent(i, w.proxies.size ? 1 : 0);
    let sig = '';
    for (const p of w.proxies.values()) sig += p.geometry.id + ':' + p.matrix.elements.map(x => Math.round(x * 100)).join(',') + ':' + (p.geometry.attributes.position.version) + ';';
    if (w.depSig === sig) continue;
    w.depSig = sig;
    const prevRT = renderer.getRenderTarget(), cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
    renderer.setClearColor(0xffffff, 1); renderer.setRenderTarget(w.depA); renderer.clear(); if (w.proxies.size) renderer.render(w.dsceneA, w.cam);   // the actors alone (the room: w.dep, once)
    renderer.setRenderTarget(prevRT); renderer.setClearColor(cc, ca);
  }
}

// Candle flames (not the game): a candle drawn in a room texture gets a live flame - an upright flickering sprite on
// its wick with a soft glow - and, with enhanced lighting, the flame's warm light on the room (an additive overlay
// like the window light, with a shadow cube from the flame so the other candles and the altar's edges cast) and on the
// actors (a three.js point light: the actors are Lambert in enhanced mode). The flicker (height, sway, brightness) is
// one function of time per flame, shared by the sprite and the light. The candles are found in the picture: the
// room's triangles inside the box, an affine map from their texels to game space (least squares over the corners),
// the opaque columns (alpha >= 128) grouped into candles, each candle's top the first opaque row of its group, its
// centre the mean column of its top three rows. Ordered from the left as seen from the quad's drawn side; `lit` picks
// them. User 2026-10-04, the church: "isolate candle flame and light the first and fourth candles", then "now light all candles".
// OPEN: the actors do not cast in the candle light; the flame is not in the window light's depth pass.
const CANDLE_ROOMS = {
  // the altar's five candles: one flat cut-out quad (x -580..580, 500 tall, z 4500, texels 88..160 x 936..975), no
  // flame drawn; tops at texel row 943 (1815 above the nave floor), two texels (33 units) wide
  ROOM_0_000: [{box: [-590, -1910, 4490, 590, -1390, 4510], lit: [0, 1, 2, 3, 4]}],
};
const CNDL = {key: null, list: [], t0: performance.now()};
function envCandleFind(c, R, im) {
  const P = R.geo.attributes.position.array, UV = R.geo.attributes.uv.array, NN = R.geo.attributes.normal.array, AW = im.width, AH = im.height, b = c.box, V = [], T = [];
  let n = null;
  for (let t = 0; t < P.length / 9; t++) {
    let ok = true;
    for (let k = 0; k < 3 && ok; k++) for (let j = 0; j < 3; j++) { const x = P[t * 9 + k * 3 + j]; if (x < b[j] || x > b[j + 3]) { ok = false; break; } }
    if (ok && !n) n = new THREE.Vector3(NN[t * 9], NN[t * 9 + 1], NN[t * 9 + 2]).normalize();
    if (ok) for (let k = 0; k < 3; k++) { V.push([P[t * 9 + k * 3], P[t * 9 + k * 3 + 1], P[t * 9 + k * 3 + 2]]); T.push([UV[t * 6 + k * 2] * AW, UV[t * 6 + k * 2 + 1] * AH]); }
  }
  if (!V.length) return null;
  // game position = affine in the texel (u, v)
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], r = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  T.forEach((q, i) => { const a = [q[0], q[1], 1]; for (let x = 0; x < 3; x++) { for (let y = 0; y < 3; y++) M[x][y] += a[x] * a[y]; for (let k = 0; k < 3; k++) r[k][x] += a[x] * V[i][k]; } });
  const Mi = new THREE.Matrix3().set(...M[0], ...M[1], ...M[2]).invert().elements;
  const f = r.map(rk => [0, 1, 2].map(x => Mi[x] * rk[0] + Mi[3 + x] * rk[1] + Mi[6 + x] * rk[2]));
  const at = (u, v) => new THREE.Vector3(...f.map(c3 => c3[0] * u + c3[1] * v + c3[2]));
  const u0 = Math.floor(Math.min(...T.map(q => q[0]))), u1 = Math.ceil(Math.max(...T.map(q => q[0])));
  const v0 = Math.floor(Math.min(...T.map(q => q[1]))), v1 = Math.ceil(Math.max(...T.map(q => q[1])));
  const op = (u, v) => im.data[(v * AW + u) * 4 + 3] >= 128;
  const cols = [];
  for (let u = u0; u < u1; u++) { let any = false; for (let v = v0; v < v1 && !any; v++) any = op(u, v); cols.push(any); }
  const found = [];
  for (let i = 0; i < cols.length; i++) {
    if (!cols[i] || (i && cols[i - 1])) continue;
    let j = i; while (j + 1 < cols.length && cols[j + 1]) j++;
    let top = v1; for (let u = u0 + i; u <= u0 + j; u++) for (let v = v0; v < v1; v++) if (op(u, v)) { top = Math.min(top, v); break; }
    let su = 0, sn = 0; for (let v = top; v < top + 3; v++) for (let u = u0 + i; u <= u0 + j; u++) if (op(u, v)) { su += u + 0.5; sn++; }
    const uc = su / sn, w = at(uc + 0.5, top).distanceTo(at(uc - 0.5, top));   // world units per texel across
    found.push({tip: at(uc, top), wax: at(uc, top + 1), wtex: w});
  }
  const right = n.clone().negate().cross(new THREE.Vector3(0, -1, 0));        // the viewer facing the drawn side
  found.sort((p, q) => p.tip.dot(right) - q.tip.dot(right));
  for (const f2 of found) f2.n = n;
  return found;
}
const CNDL_VS = `#include <common>
#include <logdepthbuf_pars_vertex>
uniform vec3 base; uniform vec2 size; uniform float upright; varying vec2 vQ;
void main() { vQ = position.xy; vec4 c = modelViewMatrix * vec4(base, 1.0);
  vec3 U = normalize(mat3(modelViewMatrix) * vec3(0.0, -1.0, 0.0)), F = normalize(-c.xyz), Rr = normalize(cross(U, F));
  if (upright < 0.5) { Rr = vec3(1.0, 0.0, 0.0); U = vec3(0.0, 1.0, 0.0); }
  gl_Position = projectionMatrix * vec4(c.xyz + Rr * position.x * size.x + U * position.y * size.y, 1.0);
#include <logdepthbuf_vertex>
}`;
const CNDL_FLAME = `uniform float t, seed, flick; varying vec2 vQ;
#include <common>
#include <logdepthbuf_pars_fragment>
float wob(float x) { return sin(x) * 0.5 + sin(x * 2.31 + 1.7) * 0.3 + sin(x * 4.13 + 0.4) * 0.2; }
void main() {
#include <logdepthbuf_fragment>
  // A photographic flame: emission, not bands. A teardrop (round foot up to yw, sides narrowing to a rounded tip; the
  // tip sways, the foot stays, the edge ripples a little) whose brightness is tone-mapped per channel (1 - exp(-E c)),
  // so the dense middle burns out to warm white and the thinning edge falls off through yellow to orange by itself;
  // round it a faint translucent mantle, at the foot a dim blue cup and a darker zone at the wick.
  float y = vQ.y / flick;
  float x = vQ.x - (0.06 * wob(t * 3.1 + seed) + 0.025 * wob(t * 7.7 + seed * 3.0)) * y * y;
  float yw = 0.3, R = 0.4, tt = clamp((y - yw) / (1.0 - yw), 0.0, 1.0);
  float hw = y < yw ? R * sqrt(max(0.0, 1.0 - (yw - y) * (yw - y) / (yw * yw))) : R * pow(max(0.0, 1.0 - pow(tt, 1.8)), 0.65) * (1.0 - 0.45 * tt);
  float d = abs(x) / max(hw, 0.001) + 0.05 * y * sin(y * 17.0 - t * 9.0 + seed * 5.0) * sin(t * 2.3 + seed);
  float ins = y >= 0.0 && y <= 1.0 ? 1.0 : 0.0;
  float body = ins * exp(-1.6 * pow(max(d, 0.0) / 0.8, 3.0));
  float mant = exp(-pow(max(d - 0.7, 0.0) / 0.32, 2.0)) * smoothstep(-0.02, 0.1, y) * (1.0 - smoothstep(0.9, 1.15, y));
  float prof = smoothstep(0.1, 0.32, y) * (1.0 - 0.75 * smoothstep(0.55, 1.05, y));
  vec3 E = vec3(1.0, 0.6, 0.27) * (body * prof * 7.0 + mant * 0.45);
  E += vec3(0.18, 0.32, 1.0) * 0.55 * smoothstep(0.3, 0.06, y) * smoothstep(0.25, 0.8, d) * smoothstep(1.25, 0.9, d) * smoothstep(-0.02, 0.04, y);
  vec3 c = 1.0 - exp(-E);
  // the wick: a dark stub bending a little, a dull ember at its end, half hidden in the flame's dark zone
  float wq = clamp(vQ.y / 0.26, 0.0, 1.0), wick = smoothstep(0.032, 0.02, abs(vQ.x - 0.06 * wq * wq)) * step(vQ.y, 0.26) * step(0.0, vQ.y);
  vec3 wc = mix(vec3(0.04, 0.025, 0.02), vec3(0.75, 0.22, 0.04), smoothstep(0.2, 0.26, vQ.y));
  float a = clamp(max(c.r, max(c.g, c.b)), 0.0, 1.0);
  if (a < 0.004 && wick < 0.01) discard;
  gl_FragColor = vec4(mix(c, wc, wick * 0.9), max(a * 0.85, wick * 0.9));   // premultiplied; mostly light, a little cover
}`;
const CNDL_HALO = `uniform float flick; uniform vec3 hc; varying vec2 vQ;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
#include <logdepthbuf_fragment>
  float r2 = dot(vQ, vQ); if (r2 > 1.0) discard;
  gl_FragColor = vec4(hc * (exp(-r2 * 6.0) - 0.0025) * flick, 1.0);
}`;
const CNDL_LIGHT = `uniform sampler2D map; uniform samplerCube cube; uniform vec3 Lp, col; uniform float far, r0, range, inten;
varying vec3 vP; varying vec3 vN; centroid varying vec2 vUv; varying float vT;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
#include <logdepthbuf_fragment>
  vec3 r = vP - Lp; float dist = length(r);
  if (dist > range) discard;
  vec3 dir = r / dist; float cosT = dot(vN, -dir);
  if (cosT <= 0.0) discard;
  vec3 t1 = normalize(cross(dir, abs(dir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))), t2 = cross(dir, t1);
  float bias = 6.0 + dist * 0.015 / max(0.2, cosT), vis = 0.0, rr = 0.012;
  for (int i = 0; i < 9; i++) {
    float an = float(i) * 0.785398; vec3 dd = i == 0 ? dir : normalize(dir + rr * (cos(an) * t1 + sin(an) * t2));
    if (textureCube(cube, dd).r * far + bias >= dist) vis += 1.0 / 9.0;
  }
  if (vis <= 0.0) discard;
  vec4 a = vT > 0.5 ? texture2D(map, vUv) : vec4(0.5);
  if (a.a < 0.5) discard;
  float fall = inten / (1.0 + (dist / r0) * (dist / r0)) * smoothstep(range, range * 0.6, dist);
  gl_FragColor = vec4(a.rgb * col * fall * cosT * vis, 1.0);
}`;
// The flame from a photograph (user 2026-10-04: "use exact photo I sent you and cut out the flame"; "I want
// phototexture on that"): viewer/flame.png (or .jpg), a lit candle on a dark ground, cut out here once. The ground is
// the median of the top 4 rows, taken off every pixel: what is left is the flame's light, and that is also its cover
// (alpha = its brightest channel). The wax is the band of rows joined to the bottom with over 15% of the width at
// ground + 136; it is cut away (2-row fade at the foot) and its width at ground + 60 gives the scale: the photo's candle
// is as wide as the room's. The crop is set by the core, the blob over 200 holding the brightest pixel (the wax rim is
// as bright, not joined): centred on its lower half's mean column (the wick), twice its half-width each side, 12% of the
// flame's height above it. The camera's glow in the photo spans the whole frame, so it fades out over the crop's outer
// 40% and top 12 rows. The wick is dark, so would read as clear: a pixel darker than the flame within 9
// px on both sides is kept opaque (soft: by how much darker it is, and how dark). The light takes the flame's mean colour. Without the file the drawn flame stays.
// flame.png 100x260: ground (14,10,4), wax from row 187, 64 px wide; core x 33..70, rows 29..172; crop 81x176.
const CNDL_PHOTO = `uniform sampler2D ph; uniform float t, seed, flick, mir; varying vec2 vQ;
#include <common>
#include <logdepthbuf_pars_fragment>
float wob(float x) { return sin(x) * 0.5 + sin(x * 2.31 + 1.7) * 0.3 + sin(x * 4.13 + 0.4) * 0.2; }
void main() {
#include <logdepthbuf_fragment>
  float y = vQ.y / flick;
  vec2 st = vec2(mir * vQ.x - (0.06 * wob(t * 3.1 + seed) + 0.025 * wob(t * 7.7 + seed * 3.0)) * y * y + 0.5, y);
  if (st.x < 0.0 || st.x > 1.0 || st.y > 1.0) discard;
  vec4 c = texture2D(ph, st);
  if (c.a < 0.003) discard;
  gl_FragColor = c;                                             // premultiplied
}`;
function envFlamePhoto() {
  const P = CNDL.photo || (CNDL.photo = {state: 'loading'});
  if (P.started) return P;
  P.started = true;
  const next = names => {
    if (!names.length) { P.state = 'missing'; return; }
    const img = new Image();
    img.onload = () => { try { envFlameCut(P, img); P.state = 'ok'; P.src = names[0]; CNDL.key = null; } catch (e) { P.state = 'bad'; P.err = String(e); } };
    img.onerror = () => next(names.slice(1));
    img.src = names[0] + '?t=' + Date.now();
  };
  next(['flame.png', 'flame.jpg']);
  return P;
}
function envFlameCut(P, img) {
  const w = img.naturalWidth, h = img.naturalHeight, cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d'); g.drawImage(img, 0, 0);
  // a cut-out already (a PNG with its own alpha): its colour over black, no ground to take off, its alpha the cover
  const d = g.getImageData(0, 0, w, h).data; let hasA = false;
  for (let q = 3; q < d.length; q += 4) if (d[q] < 250) { hasA = true; break; }
  if (hasA) for (let q = 0; q < d.length; q += 4) for (let k = 0; k < 3; k++) d[q + k] = Math.round(d[q + k] * d[q + 3] / 255);
  const L = (x, y) => { const q = (y * w + x) * 4; return Math.max(d[q], d[q + 1], d[q + 2]); };
  const ps = []; for (let y = 0; y < Math.min(4, h); y++) for (let x = 0; x < w; x++) ps.push((y * w + x) * 4);
  const bg = hasA ? [0, 0, 0] : [0, 1, 2].map(k => { const v = ps.map(q => d[q + k]).sort((a, b) => a - b); return v[v.length >> 1]; }), bgL = Math.max(...bg);
  const lit = (y, th) => { let n = 0; for (let x = 0; x < w; x++) if (L(x, y) > bgL + th) n++; return n; };
  let yw = h, waxW = 0;
  for (let y = h - 1; y >= 0; y--) { if (lit(y, 136) > 0.15 * w) { yw = y; waxW = Math.max(waxW, lit(y, 60)); } else if (yw < h) break; }
  // the core: the blob over 200 holding the brightest pixel (the wax's rim is as bright, but not joined to it)
  let sy = -1, sx = -1, best = -1;
  for (let y = 0; y < yw; y++) for (let x = 0; x < w; x++) { const v = L(x, y); if (v > 200 && v > best) { best = v; sy = y; sx = x; } }
  if (sy < 0) throw new Error('no flame core (over 200) above the wax');
  const core = new Uint8Array(w * h), st = [[sy, sx]]; core[sy * w + sx] = 1;
  let cy0 = sy, cy1 = sy, cx0 = sx, cx1 = sx;
  while (st.length) {
    const [y, x] = st.pop(); cy0 = Math.min(cy0, y); cy1 = Math.max(cy1, y); cx0 = Math.min(cx0, x); cx1 = Math.max(cx1, x);
    for (const [yy, xx] of [[y - 1, x], [y + 1, x], [y, x - 1], [y, x + 1]])
      if (yy >= 0 && yy < yw && xx >= 0 && xx < w && !core[yy * w + xx] && L(xx, yy) > 200) { core[yy * w + xx] = 1; st.push([yy, xx]); }
  }
  let sxs = 0, sn = 0; const yh = (cy0 + cy1) >> 1;
  for (let y = yh; y <= cy1; y++) for (let x = cx0; x <= cx1; x++) if (core[y * w + x]) { sxs += x; sn++; }
  const ax = Math.round(sxs / sn), hw = Math.round(2 * Math.max(ax - cx0, cx1 - ax)) + 2, top = Math.max(0, cy0 - Math.floor(0.12 * (yw - cy0)));
  const cw = 2 * hw + 1, ch = yw - top, out = new Uint8Array(cw * ch * 4), mc = [0, 0, 0], Lr = new Float32Array(cw);
  for (let j = 0; j < ch; j++) {
    const y = yw - 1 - j, foot = Math.min(1, (j + 0.5) / 2), wt = Math.min(1, Math.max(0, (y - top) / 12));
    for (let i = 0; i < cw; i++) { const x = ax - hw + i; Lr[i] = x >= 0 && x < w ? L(x, y) : 0; }
    for (let i = 0; i < cw; i++) {
      const x = ax - hw + i, o = (j * cw + i) * 4; if (x < 0 || x >= w) continue;
      // the photo's glow fades out over the crop's outer 40%, and its top 12 rows
      let wx = Math.min(1, Math.max(0, (1 - Math.abs(x - ax) / hw) / 0.4)); wx = wx * wx * (3 - 2 * wx);
      const q = (y * w + x) * 4, f = hasA ? foot : wx * wt * foot, cut = hasA ? 0 : 8;
      const e = [0, 1, 2].map(k => Math.max(0, d[q + k] - bg[k] - cut) * 255 / (255 - bg[k] - cut) * f);
      // the wick: a dark pixel with the flame 25 brighter within 9 px on both sides stays opaque
      let lm = 0, rm = 0; for (let k = 1; k <= 9; k++) { if (i - k >= 0) lm = Math.max(lm, Lr[i - k]); if (i + k < cw) rm = Math.max(rm, Lr[i + k]); }
      const wick = y >= cy0 ? 0.92 * foot * Math.min(1, Math.max(0, (Math.min(lm, rm) - Lr[i] - 15) / 40)) * Math.min(1, Math.max(0, (110 - Lr[i]) / 40)) : 0;
      for (let k = 0; k < 3; k++) { out[o + k] = Math.round(e[k]); mc[k] += e[k]; }
      out[o + 3] = Math.round(hasA ? d[q + 3] * f : Math.max(Math.max(...e), wick * 255));
    }
  }
  const tex = new THREE.DataTexture(out, cw, ch, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
  const mx = Math.max(...mc) || 1;
  Object.assign(P, {tex, w: cw, h: ch, waxW, bg, hasA, img: [w, h], crop: [ax - hw, top, cw, ch], core: [cx0, cy0, cx1, cy1], col: mc.map(v => v / mx)});
}
// Crushed to the room's look (user 2026-10-04: "the flames should be more pixelated to match the rest of the
// environment, crush it a bit"): the cut-out box-averaged into square blocks of CNDL_PIX of the room's texel width
// (odd, so one block column sits on the wick), drawn nearest, each channel cut to 5 bits like the PSX's 15-bit colour.
let CNDL_PIX = 0.22;   // 0.5 and 0.33 tried: too crushed (user); 0.22 = 11x26 blocks of 3.6 units on flame.png
function envFlamePix(PH, bw) {
  PH.pix = PH.pix || {};
  if (PH.pix[bw]) return PH.pix[bw];
  const src = PH.tex.image.data, cw = PH.w, ch = PH.h, hw = (cw - 1) >> 1, hb = Math.ceil((hw - (bw >> 1)) / bw);
  const nbx = 2 * hb + 1, nby = Math.ceil(ch / bw), x0 = hw - (bw >> 1) - hb * bw, out = new Uint8Array(nbx * nby * 4);
  for (let by = 0; by < nby; by++) for (let bx = 0; bx < nbx; bx++) {
    const acc = [0, 0, 0, 0];
    for (let j = by * bw; j < by * bw + bw; j++) for (let i = x0 + bx * bw; i < x0 + bx * bw + bw; i++) {
      if (i < 0 || i >= cw || j >= ch) continue;
      const q = (j * cw + i) * 4; for (let k = 0; k < 4; k++) acc[k] += src[q + k];
    }
    const o = (by * nbx + bx) * 4;
    for (let k = 0; k < 4; k++) out[o + k] = Math.min(255, Math.round(acc[k] / (bw * bw) / 255 * 31) * 255 / 31);
  }
  const tex = new THREE.DataTexture(out, nbx, nby, THREE.RGBAFormat);
  tex.minFilter = tex.magFilter = THREE.NearestFilter; tex.generateMipmaps = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
  return (PH.pix[bw] = {tex, nbx, nby, bw});
}
function envCandleBuild() {
  const id = cur && cur.d && cur.d.id, key = id + '|' + meshes.length;
  if (CNDL.key === key) return CNDL.list;
  for (const c of CNDL.list) for (const o of [c.flame, c.halo, c.ov, c.pl]) { if (o.parent) o.parent.remove(o); if (o.material) o.material.dispose(); }
  for (const c of CNDL.list) c.rt.dispose();
  CNDL.key = key; CNDL.list = [];
  const cfg = CANDLE_ROOMS[id], im = cur.tex && cur.tex.image;
  if (!cfg || !im || !im.data) return CNDL.list;
  const PH = envFlamePhoto(), photo = PH.state === 'ok';
  const R = envShadowRoom(), quad = new THREE.BufferGeometry(), disc = new THREE.BufferGeometry();
  quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3)); quad.setIndex([0, 1, 2, 0, 2, 3]);
  disc.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); disc.setIndex([0, 1, 2, 0, 2, 3]);
  const depth = new THREE.ShaderMaterial({side: THREE.DoubleSide, uniforms: {L: {value: new THREE.Vector3()}, far: {value: 1}, map: {value: cur.tex}},
    vertexShader: 'attribute float tex; varying vec3 vP; centroid varying vec2 vUv; varying float vT; void main() { vP = position; vUv = uv; vT = tex; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 L; uniform float far; uniform sampler2D map; varying vec3 vP; centroid varying vec2 vUv; varying float vT;\n' +
      'void main() { if (vT > 0.5 && texture2D(map, vUv).a < 0.5) discard; gl_FragColor = vec4(length(vP - L) / far, 0.0, 0.0, 1.0); }'});
  const dsc = new THREE.Scene(); dsc.add(new THREE.Mesh(R.geo, depth));
  const prevRT = renderer.getRenderTarget(), cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
  renderer.setClearColor(0xffffff, 1);
  for (const c of cfg) {
    // option candle3d (candles3d.js): the flat quad is gone, the candles it held are on meta.cd3
    const c3 = cur.d.cd3 && cfg.length === 1 ? cur.d.cd3.map(q => ({tip: new THREE.Vector3(...q.tip), wax: new THREE.Vector3(...q.wax), wtex: q.wtex, n: new THREE.Vector3(...q.n)})) : null;
    const all = c3 || envCandleFind(c, R, im) || [], mirs = [];
    for (const k of c.lit) {
      const cd = all[k]; if (!cd) continue;
      // the flame stands on the wax (the drawn wick inside its foot), its light 0.4 up it and a little in front of the
      // picture, so the candle's own wax catches it
      const wt = cd.wtex, base = cd.wax.clone().addScaledVector(cd.n, 2), seed = k * 7.31 + 1.7;
      // one photo on every candle: mirrored or not, and 92..108% tall, by a hash of the candle's place (user 2026-10-04:
      // "mirror the flame horizontally in random to hide the same wicks"); the same each load, never three in a row alike
      const rnd = v => { const q = Math.sin(v * 12.9898 + 78.233) * 43758.5453; return q - Math.floor(q); };
      let mir = rnd(cd.tip.x) < 0.5 ? -1 : 1;
      if (mirs.length >= 2 && mirs[mirs.length - 1] === mir && mirs[mirs.length - 2] === mir) mir = -mir;
      mirs.push(mir);
      const hs = 0.92 + 0.16 * rnd(cd.tip.x * 1.7 + 3.1);
      const ps = (photo && PH.waxW ? 2 * wt / PH.waxW : photo ? 4 * wt / PH.h : 0) * hs;   // the photo's candle = the room's (2 texels)
      const PX = photo && CNDL_PIX > 0 ? envFlamePix(PH, Math.max(1, Math.round(CNDL_PIX * wt * hs / ps)) | 1) : null;
      const H = PX ? PX.nby * PX.bw * ps : photo ? PH.h * ps : 4 * wt, W = PX ? PX.nbx * PX.bw * ps : photo ? PH.w * ps : 2.2 * wt, Lp = base.clone().add(new THREE.Vector3(0, -0.4 * H, 0)).addScaledVector(cd.n, 25);
      const mk = (geo, fs, U, blend) => { const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({uniforms: U, vertexShader: CNDL_VS, fragmentShader: fs,
        transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor, blendDst: blend})); m.frustumCulled = false; m.renderOrder = 5; return m; };
      const FU = {base: {value: base}, size: {value: new THREE.Vector2(W, H)}, upright: {value: 1}, t: {value: 0}, seed: {value: seed}, flick: {value: 1}, mir: {value: mir}};
      if (photo) FU.ph = {value: PX ? PX.tex : PH.tex};
      const flame = mk(quad, photo ? CNDL_PHOTO : CNDL_FLAME, FU, THREE.OneMinusSrcAlphaFactor);
      const halo = mk(disc, CNDL_HALO, {base: {value: Lp}, size: {value: new THREE.Vector2(9 * wt, 9 * wt)}, upright: {value: 0}, flick: {value: 1}, hc: {value: new THREE.Vector3(0.35, 0.2, 0.07)}}, THREE.OneFactor);
      halo.renderOrder = 4;
      // the flame's shadow cube: the room from the light, drawn once (the room is static)
      const far = 6000, rt = new THREE.WebGLCubeRenderTarget(256, {type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false});
      const cam = new THREE.CubeCamera(5, far, rt); cam.position.copy(Lp); cam.updateMatrixWorld(true);
      depth.uniforms.L.value.copy(Lp); depth.uniforms.far.value = far; cam.update(renderer, dsc);
      const U = {map: {value: cur.tex}, cube: {value: rt.texture}, Lp: {value: Lp}, col: {value: photo ? new THREE.Vector3(...PH.col) : new THREE.Vector3(1.0, 0.62, 0.3)}, far: {value: far},
        r0: {value: 350}, range: {value: 2600}, inten: {value: 1.4}, otBias: {value: 0}};
      const ov = new THREE.Mesh(R.geo, new THREE.ShaderMaterial({uniforms: U, transparent: true, depthWrite: false,
        blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
        vertexShader: WINL_VS, fragmentShader: CNDL_LIGHT}));
      ov.renderOrder = 3; ov.frustumCulled = false;
      const pl = new THREE.PointLight(0xffa050, 0, 2600, 2);
      CNDL.list.push({flame, halo, ov, pl, rt, Lp, seed, k, tip: cd.tip, wt});
    }
  }
  renderer.setRenderTarget(prevRT); renderer.setClearColor(cc, ca);
  depth.dispose();
  return CNDL.list;
}
function envCandles(on, light) {
  if (!on && !CNDL.list.length) return;
  const list = on ? envCandleBuild() : CNDL.list, t = (performance.now() - CNDL.t0) / 1000;
  for (const c of list) {
    const f = 1 + 0.05 * Math.sin(t * 11.3 + c.seed) + 0.035 * Math.sin(t * 23.1 + c.seed * 2.1) + 0.025 * Math.sin(t * 5.7 + c.seed * 0.7);
    c.flame.visible = c.halo.visible = on; c.ov.visible = on && light; c.pl.visible = on && light;
    if (!on) continue;
    for (const o of [c.flame, c.halo, c.ov]) if (o.parent !== root) root.add(o);
    c.flame.material.uniforms.t.value = t; c.flame.material.uniforms.flick.value = 0.94 + 0.06 * f;
    c.halo.material.uniforms.flick.value = f;
    c.ov.material.uniforms.inten.value = 1.4 * f;
    c.ov.material.uniforms.otBias.value = (!$('otbias') || $('otbias').checked) ? OT_BIAS_UNITS : 0;
    if (light) { if (c.pl.parent !== scene) scene.add(c.pl); root.updateMatrixWorld(); c.pl.position.copy(c.Lp).applyMatrix4(root.matrixWorld); c.pl.intensity = 0.9 * f; }
  }
}

// The game's fog: a depth cue toward the far colour on everything libgs draws (rooms and actors). Each stage module's init
// sets s16 0x800B3FD2 = 1 with near / far in 0x800AF874 / 0x800A8B58 and the far colour 0x800B401C..E (all black):
// STG1 800EF8FC rooms 0 / 1 (0x800B4130 < 2) 6500 / 8500, STG5 5500 / 7500, STG6 800EF8FC 6500 / 9500. The light setup
// 8006E30C then runs SetFogNearFar 8002A8FC(near, far, 0x800A88FC = 270) and the light mode 8002E56C(1), so libgs draws
// the room's and the actors' TMDs with DPCS (VM tools/vm/gtecensus.js: 6/0 448 a frame, 5/0 726, every other state 0;
// tools/vm/fogstate.js lists the switch per state). IR0 = DQB + DQA * H / SZ (H = the GTE's H at the draw), clamped,
// colour -> far colour by IR0. Drawn through three.js's fog (scene.fog) with the fog chunk swapped for that curve:
// fogNear = DQB (1 = 2^24), fogFar = DQA * H (DQA 8.8). Game mode reads the switch and the live registers; viewer mode
// the stage table and SetFogNearFar's DQA / DQB, with H from the view, and only in play / walk / a scene camera.
// The far colour is not always black: STG8 800EF968 (room 3 only, the freezer, 0x800B4130 == 3) sets 128,128,128 with
// near 3500 / far 8500 (user report 2026-10-13: "the freezer ... dark fog ... the game doesn't have it" - it has fog, but
// toward 128, not black). DPCS moves the vertex colour toward the far colour, and the GPU then modulates the texel by it
// (128 = the texel as it is), so a textured face goes toward texel x FC / 128 (the freezer fades to its own pale, unlit
// texture) and an untextured one toward FC / 255. fogColor holds FC / 255; textured fragments scale it by 255 / 128.
// fogNear >= 50 (DQB + 100) = a plain colour instead (the fog mod's grey, NOT THE GAME).
THREE.ShaderChunk.fog_fragment = THREE.ShaderChunk.fog_fragment.replace('float fogFactor = smoothstep( fogNear, fogFar, fogDepth );',
  'bool fogPlain = fogNear >= 50.0;\n\t\tfloat fogFactor = clamp( ( fogPlain ? fogNear - 100.0 : fogNear ) + fogFar / max( fogDepth, 1.0 ), 0.0, 1.0 );   // PSX depth cue (fps.js psxFogTick)')
  .replace('gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
  '#ifdef USE_MAP\n\tvec3 fogTo = fogPlain ? fogColor : texelColor.rgb * fogColor * ( 255.0 / 128.0 );\n\t#else\n\tvec3 fogTo = fogColor;\n\t#endif\n\tgl_FragColor.rgb = mix( gl_FragColor.rgb, fogTo, fogFactor );');
// [near, far, rooms below (or a test of the room), far colour]
const PSX_FOG_STAGE = {1: [6500, 8500, 2], 5: [5500, 7500], 6: [6500, 9500], 8: [3500, 8500, r => r === 3, 128]};
const PSX_FOG = new THREE.Fog(0x000000, 0, 0);
// the viewer looks as the game does: play, walk or a scene camera (not the free orbit)
const psxFogView = () => (typeof play !== 'undefined' && play.on) || (typeof navView !== 'undefined' && !!navView) ||
  !!(document.getElementById('walk') && document.getElementById('walk').checked);
function psxFogTick(L) {
  let on = false, dqb = 0, dqa = 0, H = 270, fc = [0, 0, 0];
  if (typeof GVM !== 'undefined' && GVM.on && GVM.cam) {
    on = !!GVM.cam.fog && !!L && L.length >= 21 && (fps.on || psxFogView()) && !(window.frzClear && frzClear());   // option frzClear (frzclear.js)   // the game's view (FPS), not the debug orbit
    // far colour RFC / GFC / BFC = GTE control 21-23 (L[13..15]), 4 fraction bits: 2048 = 128
    if (on) { dqa = ((L[19] << 16) >> 16) / 256; dqb = L[20] / 16777216; H = L[18] & 0xFFFF; fc = [13, 14, 15].map(i => Math.max(0, Math.min(255, (L[i] | 0) / 16))); }
  } else if (cur && cur.d && cur.d.id && psxFogView()) {
    // only from the game's kind of view (play, walk, a scene camera): the free orbit looks from tens of thousands of units
    // out, where the whole room is past the far plane and black
    // the stage from the room's events (or the model id: ROOM_s_xxx / LOC_s_xxx), the room index only from the events
    const r = typeof evData !== 'undefined' && evData && typeof navRooms === 'function' ? navRooms(evData)[0] : null;
    const m = /^(?:ROOM|LOC)_(\d+)_/.exec(cur.d.id), st = r ? r.stage | 0 : m ? +m[1] : -1, t = PSX_FOG_STAGE[st];
    if (t && (t[2] === undefined || (r && (typeof t[2] === 'function' ? t[2](r.room | 0) : (r.room | 0) < t[2])))) {
      const [n, f] = t;                                           // SetFogNearFar(n, f, 270): DQA 8.8, DQB 8.24
      on = true; fc = [t[3] | 0, t[3] | 0, t[3] | 0]; dqa = Math.trunc(Math.trunc(-n * f / (f - n)) * 256 / 270) / 256; dqb = Math.trunc(f * 4096 / (f - n)) * 4096 / 16777216;
      H = 120 / Math.tan(camera.fov * Math.PI / 360);             // the view's H (fov = 2 atan(120 / H))
    }
  }
  // the fog mod (cheats.js "Fog everywhere", NOT THE GAME): the same curve from 3000 to 9000, black or grey, in every
  // room and both modes, the game's own fog of stages 1 / 5 / 6 kept where it is on
  const mod = typeof CH !== 'undefined' && CH.fog | 0;
  let plain = false;
  PSX_FOG.color.setRGB(fc[0] / 255, fc[1] / 255, fc[2] / 255);
  if (mod && !on && ((typeof GVM !== 'undefined' && GVM.on && fps.on) || psxFogView())) {
    const n = 3000, f = 9000; on = true; plain = true;
    PSX_FOG.color.setHex(mod === 2 ? 0x606060 : 0x000000);
    dqa = Math.trunc(Math.trunc(-n * f / (f - n)) * 256 / 270) / 256; dqb = Math.trunc(f * 4096 / (f - n)) * 4096 / 16777216;
    H = typeof GVM !== 'undefined' && GVM.on && L && L.length >= 21 ? L[18] & 0xFFFF : 120 / Math.tan(camera.fov * Math.PI / 360);
  }
  // off = near 0, far 0 (the factor above is then 0: mix(c, fogTo, 0) = c), never scene.fog = null (2026-11-25): three.js
  // keys every material's program on whether the scene has fog, so the game's depth cue coming on (8/124, the freezer)
  // or going off recompiled every room and actor material at once (8/1 -> 8/124: 21 programs, 1.1-2.4 s main-thread
  // block, the sound skipped). ?psxfognull = the old switch (A/B)
  if (on) { PSX_FOG.near = dqb + (plain ? 100 : 0); PSX_FOG.far = dqa * H; if (scene.fog !== PSX_FOG) scene.fog = PSX_FOG; }
  else if (PSX_FOG_NULL) { if (scene.fog === PSX_FOG) scene.fog = null; }
  else { PSX_FOG.near = 0; PSX_FOG.far = 0; if (!scene.fog) scene.fog = PSX_FOG; }
}
const PSX_FOG_NULL = /[?&]psxfognull/.test(location.search);
if (!PSX_FOG_NULL && typeof scene !== 'undefined' && !scene.fog) scene.fog = PSX_FOG;   // from the start (factor 0)
// The tree snipers' beams in 3D (gvmworker.js laserList): the game's LINE_F2 between two world points, depth-tested
// against the page's world like the game's OT sort, flat colour as the packet's (no fog, no light).
// 2026-12-03 (user, 5/0 by the log: "the lasers look wobbly, lowres", "the lasers also double in motion", "it looks like
// motion blur on lasers"; "original render shows two sharp lines, no smearing or doubling"): the game moves the beam ends
// once a game frame (30 a second, measured GVM.B.frames +30/s) while the page draws the camera at 60, so on screen every
// beam stood still for two page frames and then jumped: a doubled, smeared line while turning or walking. The original
// moves world and beams together at 30, so they stay sharp. Now each end is interpolated between the last two game
// frames (one game frame behind, as the page's actors), and the beam is a screen-space line one game pixel wide
// (drawing-buffer height / 240) with anti-aliased edges instead of a 6-sided tube that stair-stepped. window.LZR_TUBE =
// true: the old tube, no interpolation (A/B).
function gvmLaserLine() {
  const L = window.LZR || (window.LZR = {m: []});
  const E = typeof GVM !== 'undefined' && GVM.on && GVM.B && fps.on && typeof evGroup !== 'undefined' && evGroup ? GVM.B.lasers || [] : [];
  for (const o of L.m) o.visible = false;   // the tube path's meshes
  if (!L.line) {
    const g = new THREE.BufferGeometry();
    const mat = new THREE.ShaderMaterial({
      uniforms: {res: {value: new THREE.Vector2(1, 1)}, hw: {value: 1}},
      vertexShader: '#include <common>\n#include <logdepthbuf_pars_vertex>\nattribute vec3 pa; attribute vec3 pb; attribute vec2 s; attribute vec3 col;\n' +
        'uniform vec2 res; uniform float hw; varying float vD; varying vec3 vC;\nvoid main() {\n' +
        '  vec4 ca = projectionMatrix * vec4(pa, 1.0), cb = projectionMatrix * vec4(pb, 1.0);\n' +
        '  vec2 sa = ca.xy / ca.w * res * 0.5, sb = cb.xy / cb.w * res * 0.5, d = sb - sa;\n' +
        '  vec2 dir = length(d) > 1e-4 ? normalize(d) : vec2(1.0, 0.0), nrm = vec2(-dir.y, dir.x);\n' +
        '  vec4 c = s.x < 0.5 ? ca : cb;\n' +
        '  c.xy += (nrm * s.y * (hw + 1.0) + dir * (s.x < 0.5 ? -0.5 : 0.5)) * 2.0 / res * c.w;\n' +
        '  gl_Position = c; vD = s.y * (hw + 1.0); vC = col;\n#include <logdepthbuf_vertex>\n}',
      fragmentShader: '#include <common>\n#include <logdepthbuf_pars_fragment>\nuniform float hw; varying float vD; varying vec3 vC;\nvoid main() {\n' +
        '#include <logdepthbuf_fragment>\n  gl_FragColor = vec4(vC, clamp(hw + 0.5 - abs(vD), 0.0, 1.0));\n}',
      transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide});   // the quad's winding follows the beam's screen direction
    L.line = new THREE.Mesh(g, mat); L.line.frustumCulled = false; L.line.renderOrder = 4;
    L.cur = []; L.prev = []; L.t1 = 0; L.dt = 1000 / 30; L.fr = -1;
  }
  // the pair of game frames this render frame draws and the blend between them (gamevm.js gvmClock), as the actors: an
  // own timer beside that clock still stepped against the world (user: "lasers are doubling again"). A beam that is new,
  // gone or jumped (a respawn, the 181-frame cycle restart) is drawn from B alone.
  const EA = GVM.A && GVM.A.lasers || [], al = GVM.alpha === undefined ? 1 : GVM.alpha;
  L.cur = E; L.prev = E.map((e, i) => { const p = EA[i]; return p && Math.hypot(e[0] - p[0], e[1] - p[1], e[2] - p[2]) < 1500 &&
    Math.hypot(e[3] - p[3], e[4] - p[4], e[5] - p[5]) < 1500 ? p : e; });
  if (!E.length) { L.line.visible = false; return; }
  if (L.line.parent !== evGroup) evGroup.add(L.line);   // drawn with the world (the page renders evGroup; the shader ignores the model matrix)
  // this frame's camera: matrixWorldInverse is only refreshed by the render, after this tick (the last frame's view put the
  // beam a turn behind the world while turning)
  camera.updateMatrixWorld(); evGroup.updateMatrixWorld();
  const f = al, V = camera.matrixWorldInverse.clone().multiply(evGroup.matrixWorld), n = -camera.near * 1.001;
  const pa = [], pb = [], s = [], col = [], idx = [];
  L.cur.forEach((c, i) => {
    const p = L.prev[i] || c, at = k => p[k] + (c[k] - p[k]) * f;
    let a = new THREE.Vector3(at(0), at(1), at(2)).applyMatrix4(V), b = new THREE.Vector3(at(3), at(4), at(5)).applyMatrix4(V);
    if (a.z > n && b.z > n) return;   // behind the near plane
    if (a.z > n) a = b.clone().lerp(a, (n - b.z) / (a.z - b.z)); else if (b.z > n) b = a.clone().lerp(b, (n - a.z) / (b.z - a.z));
    const v0 = pa.length / 3;
    for (const [t, sd] of [[0, -1], [0, 1], [1, -1], [1, 1]]) { pa.push(a.x, a.y, a.z); pb.push(b.x, b.y, b.z); s.push(t, sd); col.push(c[6] / 255, c[7] / 255, c[8] / 255); }
    idx.push(v0, v0 + 1, v0 + 2, v0 + 2, v0 + 1, v0 + 3);
  });
  const g = L.line.geometry;
  g.setAttribute('position', new THREE.Float32BufferAttribute(pa, 3)); g.setAttribute('pa', new THREE.Float32BufferAttribute(pa, 3));
  g.setAttribute('pb', new THREE.Float32BufferAttribute(pb, 3)); g.setAttribute('s', new THREE.Float32BufferAttribute(s, 2));
  g.setAttribute('col', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  const sz = renderer.getDrawingBufferSize(new THREE.Vector2());
  L.line.material.uniforms.res.value.copy(sz); L.line.material.uniforms.hw.value = 0.5 * sz.y / 240;
  L.line.visible = idx.length > 0;
}
function gvmLaserTick() {
  if (!window.LZR_TUBE) return gvmLaserLine();
  if (window.LZR && LZR.line) LZR.line.visible = false;
  const L = window.LZR || (window.LZR = {m: []});
  const E = typeof GVM !== 'undefined' && GVM.on && GVM.B && fps.on && typeof evGroup !== 'undefined' && evGroup ? GVM.B.lasers || [] : [];
  while (L.m.length < E.length) { const o = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({fog: false})); o.frustumCulled = false; L.m.push(o); }
  const cam = E.length ? evGroup.worldToLocal(camera.getWorldPosition(new THREE.Vector3())) : null;
  L.m.forEach((o, i) => {
    const e = E[i];
    if (!e) { o.visible = false; return; }
    if (o.parent !== evGroup) evGroup.add(o);
    const a = new THREE.Vector3(e[0], e[1], e[2]), b = new THREE.Vector3(e[3], e[4], e[5]), len = a.distanceTo(b);
    if (len < 1) { o.visible = false; return; }
    const ra = Math.max(1, a.distanceTo(cam) / 540), rb = Math.max(1, b.distanceTo(cam) / 540);
    o.geometry.dispose(); o.geometry = new THREE.CylinderGeometry(rb, ra, len, 6, 1, true);
    o.position.copy(a).add(b).multiplyScalar(0.5);
    o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    o.material.color.setRGB(e[6] / 255, e[7] / 255, e[8] / 255); o.visible = true;
  });
}
function envLightTick() {
  const L = GVM.cam && GVM.cam.lgt;
  psxFogTick(L);
  // No depth cue: measured GTE ops per frame in 7/0 with the zombie on screen were NCCS 90, NCCT 154, GPF 56 and
  // no NCDS/NCDT/DPCS/DPCT at all, so the DQA/DQB registers are loaded but never applied to actors.
  ACTOR_DQ.on.value = 0;
  if (L && L.length >= 21) { ACTOR_DQ.dqa.value = ((L[19] << 16) >> 16) / 256; ACTOR_DQ.dqb.value = L[20] / 16777216; ACTOR_DQ.h.value = L[18] & 0xFFFF; }
  const cb = document.getElementById('envLight'); if (cb) ENVL.on = cb.checked;
  // The player's death builds its white out of the scene's light (VIEWER.md "The player death"). 7/0 zombie kill,
  // centre of the screen: enhanced lighting 125,22,12 before the swirl and never white; the game's light 200,85,45,
  // then 252 white held to the fade; console footage 205,90,55, then 248. So from the swirl (death phase 4, the
  // worker's dph) the actors crossfade to the game's own light over 0.8 s (user: "it has to be smooth"), and stay
  // there to the fade; phases 0-3 keep enhanced lighting. The room's enhanced parts (prop shadows, window, candles)
  // stay. ENVL.mix 0 = enhanced, 1 = the game's light; envMixPatch does the blend in the actor shader.
  {
    const dph = typeof GVM !== 'undefined' && GVM.on && GVM.B && GVM.B.dph != null ? GVM.B.dph : -1, tn = performance.now();
    const dt = Math.min(1, (tn - (ENVL.mixT || tn)) / 1000), to = ENVL.on && dph >= 4 ? 1 : 0;
    ENVL.mixT = tn;
    const m0 = ENVL.mix || 0;
    ENVL.mix = !ENVL.on ? 0 : to ? Math.min(1, m0 + dt / 0.8) : Math.max(0, m0 - dt / 0.8);
    if (!ENVL.mixU) ENVL.mixU = {value: 0};
    ENVL.mixU.value = ENVL.mix * ENVL.mix * (3 - 2 * ENVL.mix);
  }
  // viewer and game mode alike: the room's actors (events.js evActors) are the same objects in both
  const wantAll = ENVL.on && typeof evActors !== 'undefined', want = wantAll;
  const wSmooth = envOpt('envSmooth'), wShadow = envOpt('envShadow'), wFlash = envOpt('envFlash');
  const rid = cur && cur.d && cur.d.id;   // rooms only: the door model shown during a transition keeps the room's light
  // No model between loadModel's cur = null and the new room's load: the old room's actors are still listed (evLoad
  // replaces them later) but there is no room to light them from. envShadow read cur.tex here and threw, and an
  // exception in the animation loop stops three's loop for good (seen after a prev / next click).
  if (!cur) return;
  if (want && rid && rid.startsWith('ROOM') && ENVL.id !== rid) envProbeBuild();
  // Enhanced mode only (not the game): a muzzle flash lights nearby actors for a split second. A warm point light at
  // the camera, peak on the shot, gone after ~90 ms; it reaches only the Lambert actor materials (the room is baked).
  // In game mode only a round the game fired lights it (the worker's count, gvmworker.js shotHook), on the game frame
  // being drawn: a click while reloading, in a cutscene or with an empty gun fires nothing and showed a flash anyway.
  const shotNow = typeof GVM !== 'undefined' && GVM.on ? ((gvmOwn() || GVM).B && (gvmOwn() || GVM).B.shot != null ? (gvmOwn() || GVM).B.shot : null) : fps.shots;   // the view's frame with low input lag
  const shotSrc = typeof GVM !== 'undefined' && GVM.on ? GVM.worker : null;   // a new count per game start, the clicks outside
  if (!ENVL.flash) { ENVL.flash = new THREE.PointLight(0xffc27a, 0, 3500, 2); scene.add(ENVL.flash); ENVL.tShot = -1e9; }
  if (ENVL.shotSrc !== shotSrc || ENVL.shots == null) { ENVL.shotSrc = shotSrc; ENVL.shots = shotNow; }
  else if (shotNow !== null && shotNow !== ENVL.shots) { if (shotNow > ENVL.shots) ENVL.tShot = performance.now(); ENVL.shots = shotNow; }
  const fk = want && wFlash ? Math.max(0, 1 - (performance.now() - ENVL.tShot) / 90) : 0;
  ENVL.flash.intensity = 2.2 * fk * fk; ENVL.flash.visible = fk > 0;
  if (fk > 0) { if (!(typeof otsFlashPos === 'function' && otsFlashPos(ENVL.flash.position))) camera.getWorldPosition(ENVL.flash.position); if (ENVL.flash.parent !== scene) scene.add(ENVL.flash); }
  envEnemyFlash(want && envOpt('envFlashEnemy'));
  // Stage 5's tree snipers (record 0x1E variant 1) keep the game's own light: the game draws one only when it drops from
  // its tree after a kill (state 23), and it falls as a near-black shape in the dark (game render, 5/0 by the log, 2026-12-03:
  // captures/b5log_drop_1_gm.png); the road probe lit it bright grey (user: "cleaners appear although they shouldn't be
  // there, only an effect signifying a hit in the dark")
  const snipers = new Set();
  if (typeof GVM !== 'undefined' && GVM.on && GVM.B && GVM.B.actors && GVM.map) for (const s of GVM.B.actors) if (s.beh === 0x1E && s.v === 1) { const x = GVM.map.get(s.k); if (x) snipers.add(x); }
  for (const a of (typeof evActors !== 'undefined' ? evActors : [])) {
    const m = a.mesh; if (!m) continue;
    // Pickable items keep the game's own light (user, 2026-10-04: a key looked dark in the pickup view, where the
    // probe of the room around it is no measure of how the game shows it). They cast no lamp shadow either.
    const item = !!((a.e && a.e.item) || (a.meta && a.meta.id && a.meta.id.startsWith('ITEM')));
    const want = wantAll && !item;
    a.light = want ? 'flat' : 'game';
    a.gmix = want && ENVL.mix > 0;   // actorGteLight also writes the game's colours (attribute gcol) for the crossfade
    if (want && !m.geometry.attributes.gcol) m.geometry.setAttribute('gcol', new THREE.BufferAttribute(m.geometry.attributes.color.array.slice(), 3));
    if (want && !(m.material instanceof THREE.MeshLambertMaterial)) {
      const o = m.material; a.envBasic = o;
      m.material = envMixPatch(new THREE.MeshLambertMaterial({map: o.map, vertexColors: true, alphaTest: o.alphaTest, side: o.side}));
    } else if (!want && a.envBasic && m.material !== a.envBasic) { m.material.dispose(); m.material = a.envBasic; continue; }
    const tsh = window.SHPROF ? performance.now() : 0;
    if (a.shadow || want) envShadow(a, want && wShadow, want ? envProbe(a.o.position.x, a.o.position.z) : [1, 1, 1]);
    if (tsh) { SH_STAT.allMs = (SH_STAT.allMs || 0) + performance.now() - tsh; SH_STAT.calls = (SH_STAT.calls || 0) + 1; }
    if (!want || !a.o.visible) continue;
    // posed every frame: normals from the current pose; smooth off = each face's own normal (the mesh is unindexed,
    // so three's computeVertexNormals gives exactly that; r128's Lambert has no flatShading)
    if (wSmooth) envSmoothNormals(m.geometry); else m.geometry.computeVertexNormals();
    // eased over ~0.3 s: moving between a lit and a dark spot (or a cut) brightens and dims gradually
    const p = envProbe(a.o.position.x, a.o.position.z), now = performance.now();
    if (!a.envCol || a.envColId !== ENVL.id) { a.envCol = p.slice(); a.envColId = ENVL.id; }
    else { const e = 1 - Math.exp(-Math.min(0.2, (now - a.envColT) / 1000) / 0.3); for (let i = 0; i < 3; i++) a.envCol[i] += (p[i] - a.envCol[i]) * e; }
    a.envColT = now;
    m.material.color.setRGB(a.envCol[0], a.envCol[1], a.envCol[2]);
  }
  envPropShadow(want && wShadow && envOpt('envPropShadow') && !!rid && rid.startsWith('ROOM') && cur.kind === 'cat');
  // the window light and its shafts follow their own options (window light, window light shafts + dust), not the
  // actor-lighting switch (L / the bulb): with that off they vanished from B/000 (user 2026-12-06 "restore the light
  // shafts here"). NOT THE GAME
  envWindowLight(envOpt('envWindow') && !!rid && rid.startsWith('ROOM') && cur.kind === 'cat');
  // the flames whenever their box is ticked; their light on the room and the actors with enhanced lighting
  envCandles(envOpt('envCandles') && !!rid && rid.startsWith('ROOM') && cur.kind === 'cat', want);
  // the room's hand-placed lamps as point lights on the actors (envlights.js ENV_ROOM_LAMPS, NOT THE GAME)
  if (window.envRoomLights) envRoomLights(want && !!rid && rid.startsWith('ROOM'));
}
// Enhanced mode only (not the game, user 2026-10-19: "I want the muzzle flash for them too so when they shoot they get
// lit"): record 0x1E's ranged attack (the cleaners, port1e.js 800F8074) gets the player's flash light at its muzzle
// sprite: the same warm point light, peak on the shot, gone after ~90 ms. The worker sends port1e's shot count with the
// last few sprite points (frame field eshot = [n, [[n, x, y, z], ...]], game coordinates); a light starts when the drawn
// frame (GVM.B) holds a count past the last one seen, so it lands on the game frame that shows the flash sprite. The
// lights sit in evGroup (game coordinates, like the billboards) and reach only the Lambert actor materials, the
// shooter's own body included. Only where port1e runs (game mode with the record's port live).
function envEnemyFlash(on) {
  const L = ENVL.eflash || (ENVL.eflash = []), now = performance.now();
  const E = on && typeof GVM !== 'undefined' && GVM.on && GVM.B ? GVM.B.eshot : null;
  if (ENVL.eSrc !== (typeof GVM !== 'undefined' ? GVM.worker : null) || (E && ENVL.eN != null && E[0] < ENVL.eN)) {
    ENVL.eSrc = typeof GVM !== 'undefined' ? GVM.worker : null; ENVL.eN = E ? E[0] : null;
  } else if (E) {
    if (ENVL.eN == null) ENVL.eN = E[0];
    for (const [n, x, y, z] of E[1]) if (n > ENVL.eN && evGroup) {
      let l = L.find(o => now - o.t > 90);
      if (!l) { if (L.length >= 4) l = L.reduce((a, b) => a.t < b.t ? a : b); else { l = {p: new THREE.PointLight(0xffc27a, 0, 3500, 2), t: -1e9}; L.push(l); } }
      l.t = now; l.p.position.set(x, y, z); if (l.p.parent !== evGroup) evGroup.add(l.p);
    }
    ENVL.eN = E[0];
  }
  for (const l of L) {
    const k = on ? Math.max(0, 1 - (now - l.t) / 90) : 0;
    l.p.intensity = 2.2 * k * k; l.p.visible = k > 0 && !!l.p.parent;
  }
}
// The crossfade from enhanced lighting to the game's light (the death, envLightTick): the Lambert result mixed with
// texel x the game's GTE colour (attribute gcol, written by events.js actorGteLight and rec16.js r16LegsLight), which
// is exactly what the plain actor material draws (texel x vertex colour, white material colour). envMix 0 leaves the
// Lambert untouched; at 1 the Lambert's lights (probe colour, flash, candles, window) no longer reach the actor.
function envMixPatch(mat) {
  if (!ENVL.mixU) ENVL.mixU = {value: 0};
  mat.onBeforeCompile = sh => {
    sh.uniforms.envMix = ENVL.mixU; Object.assign(sh.uniforms, winlAU());   // + the window light (WINL_ACT_FS)
    sh.vertexShader = 'attribute vec3 gcol;\nvarying vec3 vGcol;\nuniform mat4 winRootInv;\nvarying vec3 vWP;\nvarying vec3 vWN;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vGcol = gcol;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n { mat4 wg = winRootInv * modelMatrix; vWP = (wg * vec4(transformed, 1.0)).xyz; vWN = mat3(wg) * objectNormal; }');
    sh.fragmentShader = 'uniform float envMix;\nvarying vec3 vGcol;\n' + WINL_ACT_FS + sh.fragmentShader.replace('gl_FragColor = vec4( outgoingLight, diffuseColor.a );',
      '#ifdef USE_MAP\n outgoingLight += winlAct(texelColor.rgb);\n vec3 envGame = texelColor.rgb * vGcol;\n#else\n vec3 envGame = vGcol;\n#endif\n gl_FragColor = vec4( mix( outgoingLight, envGame, envMix ), diffuseColor.a );');
    if (typeof moodShader === 'function') moodShader(sh, true);   // option moodLight: the room's light pools here too (moodfx.js)
  };
  mat.customProgramCacheKey = () => 'envMix';
  return mat;
}
addEventListener('keydown', e => { if (fps.on && keyOf(e) === 'l') { const cb = document.getElementById('envLight'); ENVL.on = cb ? !cb.checked : !ENVL.on; if (cb) { cb.checked = ENVL.on; cb.dispatchEvent(new Event('change')); } gvmInfo('environment lighting on actors: ' + (ENVL.on ? 'on (not the game)' : 'off (the game)')); } });
function fpsFillPass() {
  const S = GVM.P || GVM.B, all = (fps.on && S && S.fills) || [];             // the frame on screen (gvmClock)
  const list = all.filter(f => !f.fb && !f.full), fb = all.filter(f => f.fb);   // full: a full-frame screen's boxes colour #fpsHud instead
  // Display-list order (gvmfx.js fxFill walks it in GPU order): the death draws its red box and the subtractive box
  // 0x800B7F40 (colour 0x800B7F2C) before the two feedback sprites, and the fade box after them (tools/vm/deathfills.js).
  // The boxes before the first sprite go under the feedback, so the subtractive box darkens only the new scene and
  // the accumulated whiteout holds until the fade, as on the console (white 1:48.65-1:49.58 in the footage). All fills
  // used to go on top of the feedback, which darkened the white over the last 32 frames of the swirl.
  const iFb = all.findIndex(f => f.fb), nUnder = fb.length ? iFb : 0;
  const P = fpsFillPass.p || (fpsFillPass.p = {scene: new THREE.Scene(), cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), pool: []});
  // Frame-buffer feedback (the death zoom): the game adds its previous frame, scaled about the screen centre. The union
  // of the feedback sprites gives the scale (screen width / texture width) and the colour; it is applied to the whole
  // wide frame, so the effect extends past the 4:3 area without stretching. Once per GAME frame: the copy of the
  // finished picture is taken when a new game frame arrives, as the PSX shows one buffer per game frame.
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  if (!P.prev || P.prev.image.width !== size.x || P.prev.image.height !== size.y) {
    if (P.prev) P.prev.dispose();
    P.prev = new THREE.DataTexture(new Uint8Array(size.x * size.y * 3), size.x, size.y, THREE.RGBFormat);
    P.prev.minFilter = P.prev.magFilter = THREE.NearestFilter;   // the GPU scales sprites point-sampled
    P.prev.unpackAlignment = 1; P.prev.needsUpdate = true; P.prevOk = false;
  }
  while (P.pool.length < list.length) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({depthTest: false, depthWrite: false, toneMapped: false, transparent: true}));
    m.frustumCulled = false; P.scene.add(m); P.pool.push(m);
  }
  P.pool.forEach((m, i) => {
    let f = list[i]; m.visible = !!f; if (!f) return;
    if (f.y0 === undefined && f.semi && f.mode === 1 && window.frzClear && frzClear()) { m.visible = false; return; }   // option frzClear: the freezer's +96 box (frzclear.js)
    const mt = m.material, k = f.semi && f.mode === 3 ? 0.25 : 1;
    // NOT THE GAME (user 2026-11-24): 7/3's entry cutscene letterbox (op 0x01, level 0x800B7F7C rising to 248 over 32
    // frames) is drawn fully black from its first frame instead of fading in while the room comes up
    // ... and only until the game's level first reaches 248: after that its own fall (248 -> 0 over 31 frames at the
    // cutscene end) is passed through, so the bars fade out fully instead of snapping off at 248 (user 2026-11-24)
    if (f.y0 !== undefined && f.semi && f.mode === 2 && S.stage === 7 && S.room === 3) {
      if (S.trans) fpsFillPass.lb73 = false; else if (f.r >= 248) fpsFillPass.lb73 = true;
      if (f.r > 0 && !fpsFillPass.lb73) f = Object.assign({}, f, {r: 248, g: 248, b: 248});
    }
    // ... and the room comes up at full brightness: the entry fade's one half step (255 -> 127 -> 0, game frame 468)
    // is skipped while the bars are still rising, so black cuts to the full picture
    else if (f.y0 === undefined && f.semi && f.mode === 2 && f.r < 255 && S.stage === 7 && S.room === 3 && !fpsFillPass.lb73 && list.some(b => b && b.y0 !== undefined && b.r > 0)) { m.visible = false; return; }
    m.renderOrder = i;
    // a band (letterbox) covers its game rows at the game's vertical scale and the whole width; a fill the whole view
    if (f.y0 !== undefined) { m.scale.set(1, (f.y1 - f.y0) / 240, 1); m.position.set(0, -(f.y0 + f.y1) / 240, 0); }
    else { m.scale.set(1, 1, 1); m.position.set(0, 0, 0); }
    const hz = (window.envRoomHaze ? envRoomHaze(f) : 1) * (window.moodHaze ? moodHaze(f) : 1);   // + option moodLight (moodfx.js)   // enhanced lighting: a room's haze entry (envlights.js ENV_ROOM_LAMPS)
    mt.color.setRGB(f.r * k * hz / 255, f.g * k * hz / 255, f.b * k * hz / 255, THREE.SRGBColorSpace);
    mt.opacity = 1; mt.blending = THREE.CustomBlending; mt.blendEquation = THREE.AddEquation;
    if (!f.semi) { mt.blendSrc = THREE.OneFactor; mt.blendDst = THREE.ZeroFactor; }
    else if (f.mode === 0) { mt.opacity = 0.5; mt.blendSrc = THREE.SrcAlphaFactor; mt.blendDst = THREE.OneMinusSrcAlphaFactor; }
    else { mt.blendSrc = THREE.OneFactor; mt.blendDst = THREE.OneFactor; if (f.mode === 2) mt.blendEquation = THREE.ReverseSubtractEquation; }
    mt.needsUpdate = true;
  });
  // the fills a range [a, b) of list, in order
  const fillDraw = (a, b) => {
    if (b <= a) return;
    P.pool.forEach((m, i) => { m.visible = !!list[i] && i >= a && i < b; });
    const ac = renderer.autoClear; renderer.autoClear = false; renderer.render(P.scene, P.cam); renderer.autoClear = ac;
  };
  fillDraw(0, nUnder);
  // Feedback steps due this page frame. The console adds its previous picture once per picture it shows: one per game
  // frame, and with "death pace" on one per 2 VBlanks of wall time (it shows a new picture every 2 VBlanks through the
  // death's phase 4 while its logic steps every 4: footage lag-2 changes, never a repeat; gvmworker.js diePaceHook).
  // A page slower than that (a busy machine, a throttled window) owes several steps: each one composites the same
  // scene over the last result, so the whiteout builds at the console's rate whatever the page's frame rate. One step
  // per page frame left the death red at 1 page frame a second (pane, 2026-10-04: 244,0,0 where 60 fps gives 255,181,0).
  const gf = GVM.frames, now = performance.now(), dp = document.getElementById('gvmDiePace'), T = 2000 / 59.94;
  let steps = gf !== P.gf ? (P.gf === undefined || gf < P.gf ? 1 : gf - P.gf) : 0;
  const timed = !!(dp && dp.checked && fb.length);
  if (timed) {
    if (!(now - P.tq < 30 * T)) P.tq = now - T;   // the first step at once; never more than a second behind
    steps = Math.floor((now - P.tq + 2) / T);
  }
  steps = Math.min(30, steps);
  const fbOn = fb.length && P.prevOk;
  // the scene plus the fills under the feedback, kept for the extra steps
  if (steps > 1 && fbOn) {
    if (!P.base || P.base.image.width !== size.x || P.base.image.height !== size.y) {
      if (P.base) P.base.dispose();
      P.base = new THREE.DataTexture(new Uint8Array(size.x * size.y * 3), size.x, size.y, THREE.RGBFormat);
      P.base.minFilter = P.base.magFilter = THREE.NearestFilter; P.base.unpackAlignment = 1; P.base.needsUpdate = true;
      P.bm = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), psxNoDither(new THREE.MeshBasicMaterial({map: P.base, depthTest: false, depthWrite: false, toneMapped: false})));
      P.bm.frustumCulled = false; P.bScene = new THREE.Scene(); P.bScene.add(P.bm);
    }
    renderer.copyFramebufferToTexture(new THREE.Vector2(0, 0), P.base);
  }
  fpsFillFinish(P, size, list, fb, nUnder, fbOn, fillDraw);
  if ((fb.length || P.keep) && steps > 0) {
    for (let i = 0; ; i++) {
      renderer.copyFramebufferToTexture(new THREE.Vector2(0, 0), P.prev); P.prevOk = true;
      if (i + 1 >= steps || !fbOn) break;
      const ac = renderer.autoClear; renderer.autoClear = false; renderer.render(P.bScene, P.cam); renderer.autoClear = ac;
      fpsFillFinish(P, size, list, fb, nUnder, fbOn, fillDraw);
    }
    P.gf = gf;
    if (timed) P.tq += steps * T;
  }
  if (!timed) P.tq = undefined;
  P.keep = fb.length > 0;
  if (!fb.length) P.prevOk = P.prevOk && P.keep;
}
// one feedback step on top of the scene and the fills under it: the feedback sprites, the fills over them, the 15-bit pass
function fpsFillFinish(P, size, list, fb, nUnder, fbOn, fillDraw) {
  if (fbOn) {
    let sx0 = 1e9, sx1 = -1e9, sy0 = 1e9, sy1 = -1e9, u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (const f of fb) for (const [x, y, u, v] of f.q) { sx0 = Math.min(sx0, x); sx1 = Math.max(sx1, x); sy0 = Math.min(sy0, y); sy1 = Math.max(sy1, y); u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const kx = (sx1 - sx0) / Math.max(1, u1 - u0), ky = (sy1 - sy0) / Math.max(1, v1 - v0), f = fb[0];
    // The GPU's own texel arithmetic, per channel: the 15-bit buffer's 5-bit value expanded to 8 bits (t << 3 | t >> 2),
    // times the colour >> 7 (0x80 = 1), back to 5 bits; F/4 for rate 3. At colour 0x7F (the death's phase 4) that gives
    // the texel back exactly, so the feedback keeps all it has and the scene's light piles up to white, which then holds
    // (footage: white 1:48.65-1:49.58). A plain 127/128 multiply in 8 bits lost ~1% a pass and drained the white back
    // to red before the fade. The 5-bit value is rounded from the page's 8-bit frame, so the smooth 15-bit pass below
    // (2.5 levels off each frame) does not compound through the loop.
    if (!P.fbq) {
      P.fbq = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
        uniforms: {t: {value: null}, c: {value: new THREE.Vector3(128, 128, 128)}, q: {value: 1}, a: {value: 1}},
        depthTest: false, depthWrite: false, transparent: true,
        vertexShader: 'varying vec2 u; void main() { u = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform sampler2D t; uniform vec3 c; uniform float q; uniform float a; varying vec2 u; void main() {'
          + ' vec3 t5 = clamp(floor(texture2D(t, u).rgb * 31.0 + 0.5), 0.0, 31.0); vec3 e8 = t5 * 8.0 + floor(t5 / 4.0);'
          + ' vec3 o5 = floor(floor(e8 * c / 128.0) / 8.0); o5 = floor(min(o5, 31.0) * q);'
          + ' gl_FragColor = vec4((o5 * 8.0 + floor(o5 / 4.0)) / 255.0, a); }'}));
      P.fbq.frustumCulled = false; P.fbScene = new THREE.Scene(); P.fbScene.add(P.fbq);
    }
    const mt = P.fbq.material, U = mt.uniforms;
    U.t.value = P.prev; if (f.raw) U.c.value.set(128, 128, 128); else U.c.value.set(f.r, f.g, f.b);
    U.q.value = f.semi && f.mode === 3 ? 0.25 : 1; U.a.value = f.semi && f.mode === 0 ? 0.5 : 1;
    mt.blending = THREE.CustomBlending; mt.blendEquation = f.semi && f.mode === 2 ? THREE.ReverseSubtractEquation : THREE.AddEquation;
    if (!f.semi) { mt.blendSrc = THREE.OneFactor; mt.blendDst = THREE.ZeroFactor; }
    else if (f.mode === 0) { mt.blendSrc = THREE.SrcAlphaFactor; mt.blendDst = THREE.OneMinusSrcAlphaFactor; }
    else { mt.blendSrc = THREE.OneFactor; mt.blendDst = THREE.OneFactor; }
    mt.needsUpdate = true;
    // screen offset of the union's centre against the texture's centre (game pixels), scaled into the wide frame
    const kh = size.y / 240, cxs = (sx0 + sx1) / 2 - ((u0 + u1) / 2 - 160), cys = (sy0 + sy1) / 2 - ((v0 + v1) / 2 - 120);
    P.fbq.scale.set(kx, ky, 1);
    P.fbq.position.set(cxs * kh / (size.x / 2), -cys * kh / (size.y / 2), 0);
    const ac = renderer.autoClear; renderer.autoClear = false; renderer.render(P.fbScene, P.cam); renderer.autoClear = ac;
  }
  fillDraw(nUnder, list.length);
  // The game's frame buffer is 15-bit: every channel ends as a multiple of 8 (recomp capture of the 7/0 save: all
  // pixels mod 8 = 0). Truncating the finished frame the same way cut the room error against it from 3.38 to 2.11
  // levels and the room mean from 14.2 to 11.1 (game 11.8); PSX dithering fitted worse (2.90), but the recomp's GPU
  // never dithers (the retail game does, from the title on: psxdither.js), so that capture could not show it. Default
  // mode only.
  if (fps.on && !ENVL.on) {
    if (!P.q || P.q.image.width !== size.x || P.q.image.height !== size.y) {
      if (P.q) P.q.dispose();
      P.q = new THREE.DataTexture(new Uint8Array(size.x * size.y * 3), size.x, size.y, THREE.RGBFormat);
      P.q.minFilter = P.q.magFilter = THREE.NearestFilter; P.q.unpackAlignment = 1; P.q.needsUpdate = true;
    }
    if (!P.qm) {
      P.qm = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({uniforms: {t: {value: null}}, depthTest: false, depthWrite: false,
        vertexShader: 'varying vec2 u; void main() { u = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: 'uniform sampler2D t; uniform float uBand; varying vec2 u; void main() { vec3 c = floor(texture2D(t, u).rgb * 255.0 + 0.5);'
          + ' gl_FragColor = vec4((uBand > 0.5 ? floor(c / 8.0) * 8.0 : max(c - 2.5, 0.0)) / 255.0, 1.0); }'}));
      P.qm.material.uniforms.uBand = {value: 0};
      P.qm.frustumCulled = false; P.qScene = new THREE.Scene(); P.qScene.add(P.qm);
    }
    renderer.copyFramebufferToTexture(new THREE.Vector2(0, 0), P.q);
    P.qm.material.uniforms.t.value = P.q;
    // smooth by default: the truncation's measured average loss (2.5 levels: room 14.2 -> game 11.8) without its bands; the checkbox gives the exact 15-bit look
    // with GPU dithering on, the exact truncation (the dithered polygons already hold multiples of 8; the rest is cut like the game's)
    const bb = document.getElementById('band15'); P.qm.material.uniforms.uBand.value = (bb && bb.checked) || PSXD[0] ? 1 : 0;
    const ac = renderer.autoClear; renderer.autoClear = false; renderer.render(P.qScene, P.cam); renderer.autoClear = ac;
  }
}

// Every render frame, from the frame on screen (GVM.P, gvmClock: the older of the drawn pair). It ran on each frame's arrival (the newest
// frame) and on the 200 ms HUD timer (whatever GVM.B was then: the drawn frame, which runs behind the newest by the A/V
// sync), so the picture stepped back for a moment whenever the timer fell between an arrival and the next render frame
// (user reports 2026-10-12: "the stray frame happens when you press exit" - the reader's EXIT page again over its
// "closed" message; entering it, the room again after the reader's first black frame).
fpsFx.FIN = 0;   // ms, the page's room fade-in after a door (NOT THE GAME); 0 = off, the game's cut (user 2026-11-24: their "clean fade in" meant the door animation's start)
fpsFx.DIN = 400;   // ms, the page's linear fade-in of the door animation (NOT THE GAME)
function fpsFx() {
  const O = gvmOwn(), B = (O && O.A) || GVM.P || GVM.B, c = document.getElementById('fpsFx'), im = B && B.fx; if (!c) return;   // O: low input lag (gamevm.js gvmOwn)
  fpsFills();
  // During a room change the picture is the game's own (door animation); black around it, no crosshair.
  // With the viewer's own door model on screen, only the game's fade darkens it.
  // States 11-13 (door sound, new room loaded, camera set up) are black in the game's own frame (measured 0/2 -> 0/1: mean
  // 0.0 each); the viewer's room from the player's eye flashed there before the entry pan took the camera.
  const dark = !!(B && B.trans >= 11 && B.trans <= 13);
  const busy = !!(B && ((B.trans > 0 && B.trans < 11) || dark || B.menu || B.die || B.title || B.route || B.warp)) || GVM.loading, hud = document.getElementById('fpsHud');
  // The door scene is decided from the frame on screen (B = P), not from the newest arrival: GVM.door is set by gvmDoor
  // from L, ~7 frames ahead in a door, so when L had left the door P still showed its last frames with `own` false and
  // the last software picture on the canvas (the worker sends none while the viewer draws the door: door3d) came back
  // between the door's end and the room. Such a frame shows black: the door's last ~30 frames are black in the game too
  // ('clear' only lists before state 11, tools/vm/doorprobe.js). The page's own room load at the door's end (the worker
  // holds the first frame of the new room, ~370 ms) shows black: on the console that load ran under the black state-13
  // list (user, 2026-10-12: "a stray frame in between the door animation finish and the appearance of location"). So
  // does that first frame until the worker's next one arrives (GVM.L still the frame on screen; gvmClock starts a new
  // history at the room change): measured 400 ms of the 0/1 -> 0/2 fade-127 frame (dim HUD on black, the room not yet
  // drawn) where the console shows it for one flip, 2 VBlanks.
  const pd = !!(B && B.door && B.door.ws && B.door.frame >= 0 && !B.warp), held = !!(B && B.trans >= 13 && (GVM.loading || GVM.L === B));
  // A cutscene's opening under a near-black fade: from the frame the game takes the camera (no room change on) until its
  // full-screen subtractive box drops below 200, the viewer shows black. The game draws the room there at the camera it
  // had (10/4, the Umbrella flashback: the Heaven's Night sign under boxes 239..207 for 60 VBlanks, its passes slowed by a
  // load), max 12-23 of 255 over ~160 pixels of the 4:3 picture, black on a TV; the viewer's picture lit ~10x the pixels
  // and its taller view showed the sign's lit letters, a visible stray shot before the logo (user, 2026-10-18: "make
  // black frames"). Only the opening: later fades in the cutscene, door entries (trans 14) and play are untouched.
  const camOwn = !!(B && B.cam && B.cam.own) && !busy && !(B && B.trans);
  if (!camOwn) fpsFx.open = true;
  else if (fpsFx.open && !(B.fills || []).some(f => f.semi && f.mode === 2 && f.y0 === undefined && !f.fb && Math.min(f.r, f.g, f.b) >= 200)) fpsFx.open = false;
  const opening = camOwn && !!fpsFx.open;
  // the power-on cards over 7/2 (gamevm.js HP3D): the room shows through at the still's brightness, the text on top
  const hp = hp3dOn(B) && hp3dReady();
  // the title as depth layers under the picture (titlepar.js; the worker left its background and logo out of it)
  const r0 = renderer.domElement.getBoundingClientRect(), k0 = r0.height / 240;
  const tp = typeof tparTick === 'function' && tparTick(B, {x: r0.left + (r0.width - 320 * k0) / 2, y: r0.top, w: 320 * k0, h: r0.height});
  const add = hp || tp;
  // A full-frame screen (title, menus) is one 4:3 picture on this black backdrop; its whole-screen boxes (gvmfx.js, marked
  // full) also colour the backdrop as they would black on the console: the flash after NORMAL, an additive white box
  // fading out over the title, lit only the 4:3 middle (user 2026-11-11: "I also want the flash that follows after
  // starting the game to be 16:9, it's 4:3 now"). Modes as the GPU: 0 B/2+F/2, 1 B+F, 2 B-F, 3 B+F/4, opaque F.
  let blk = '#000';
  const ff = ((B && B.fills) || []).filter(f => f.full);
  if (ff.length) {
    const c = [0, 0, 0];
    for (const f of ff) [f.r, f.g, f.b].forEach((v, i) => {
      c[i] = !f.semi ? v : f.mode === 0 ? (c[i] + v) / 2 : f.mode === 1 ? c[i] + v : f.mode === 2 ? c[i] - v : c[i] + v / 4;
      c[i] = Math.max(0, Math.min(255, c[i]));
    });
    blk = `rgb(${c.map(Math.round).join(',')})`;
  }
  // NOT THE GAME (user 2026-11-24: "clean fade in, clean fade out, not jerks, snaps"): the game's room fade-in after a
  // door (state 14) steps its fade 1151 -> 0 by 128 a frame, black until 255, so the room snaps in over 2 game frames
  // (7/2 -> 7/3: p99 0 -> 36 -> 185). The page fades the room in from black over fpsFx.FIN ms from the first frame the
  // game shows it, armed only by a door's black states (11-13).
  if (B && B.trans >= 11 && B.trans <= 13) { fpsFx.finArm = true; fpsFx.fin = 0; }
  // the ramp starts on the first frame the page really shows the room: not under the page's own load hold (2/6 -> 2/10
  // lift: the timer ran 6 frames under the hold and the room came up at 60%, p99 67 -> 187)
  else if (fpsFx.FIN && fpsFx.finArm && !fpsFx.fin && B && (B.trans === 14 || !B.trans) && !(B.door && B.door.fade >= 256) && !busy && !held) { fpsFx.fin = performance.now(); fpsFx.finArm = false; }
  let fin = 0;
  if (fpsFx.fin) { fin = 1 - (performance.now() - fpsFx.fin) / fpsFx.FIN; if (fin <= 0) { fin = 0; fpsFx.fin = 0; } }
  const own = pd && !!(GVM.door && GVM.doorReady);
  // NOT THE GAME (user 2026-11-24: "clean fade in" of the door animation): the game fades the door scene in over ~7 game
  // frames in uneven steps (fade 239, 191, 127, 79, 47, 31, 0: p99 0 5 13 22 29 29 46 46 62 62 86 on the page, held pairs and
  // jumps). The page fades it in linearly over fpsFx.DIN ms from the first frame the game lifts its fade below 255; after
  // that the game's own fade (and the door-end fade-out, gvmDoorOut) apply as before.
  if (!own) fpsFx.din = 0;
  else if (!fpsFx.din && B.door.fade < 255) fpsFx.din = performance.now();
  const dinK = own && fpsFx.din && fpsFx.DIN ? 1 - (performance.now() - fpsFx.din) / fpsFx.DIN : 0;
  const dfade = own ? (B.door.fade >= 255 ? 1 : dinK > 0 ? dinK : (B.door.fade || 0) / 255) : 0;
  const bg = hp ? `rgba(0,0,0,${(1 - B.hpc.bd).toFixed(3)})` : own ? `rgba(0,0,0,${Math.max(dfade, typeof gvmDoorOut === 'function' ? gvmDoorOut(B.door) : 0).toFixed(3)})` : busy || held || opening ? blk : fin ? `rgba(0,0,0,${fin.toFixed(3)})` : '';
  if (window.psxSoft && psxSoft.on && GVM.worker && psxSoft.w !== GVM.worker) psxSoftSet(true);   // a new game / load: a new worker
  const bgS = psxSoft && psxSoft.on && !bg ? '#000' : bg;   // 0 key: black beside the 4:3 software picture
  if (hud.style.background !== bgS) hud.style.background = bgS;
  c.style.visibility = own || dark || held || (pd && !im) || (B && B.warp) ? 'hidden' : '';   // warp hops (route to the room) run unshown: 1 frame in 30 reaches the page
  document.getElementById('fpsCross').style.visibility = busy || (psxSoft && psxSoft.on) ? 'hidden' : '';
  if (B && B.demo) fpsCross();   // the demo's moving crosshair every drawn frame (fpsHud's 200 ms tick is too slow for it)
  // the 2D picture under the spent shells (gvmfx.js fxRender: what the GPU draws before them), updated with the one on top
  const cu = document.getElementById('fpsFxU'), cs = document.getElementById('fpsShell');
  if (im && (fpsFx.last !== im || fpsFx.hp !== add)) {
    fpsFx.last = im; fpsFx.hp = add;
    // the cards' text on black, drawn additively: brightness becomes coverage (the canvas is in the HUD's own stacking
    // context, so a CSS blend mode would not reach the 3D under it)
    let px = im;
    if (add) { px = new Uint8ClampedArray(im.length); for (let i = 0; i < im.length; i += 4) { const a = Math.max(im[i], im[i + 1], im[i + 2]); if (a) { const k = 255 / a; px[i] = im[i] * k; px[i + 1] = im[i + 1] * k; px[i + 2] = im[i + 2] * k; px[i + 3] = a; } } }
    c.getContext('2d').putImageData(new ImageData(px, 320, 240), 0, 0);
    if (cu && (B.fxU || fpsFx.u)) { const g = cu.getContext('2d'); if (B.fxU) g.putImageData(new ImageData(B.fxU, 320, 240), 0, 0); else g.clearRect(0, 0, 320, 240); fpsFx.u = !!B.fxU; }
  }
  const r = renderer.domElement.getBoundingClientRect(), k = r.height / 240;
  for (const e of [c, cu, cs]) {
    if (!e) continue;
    e.style.width = 320 * k + 'px'; e.style.height = r.height + 'px';
    e.style.left = r.left + (r.width - 320 * k) / 2 + 'px'; e.style.top = r.top + 'px';
    if (e !== c) e.style.visibility = c.style.visibility;
  }
  if (cs) fpsShells(cs, k);
}
// The spent shell after a shot, between the last two game frames (user, 2026-10-12: "interpolate the shell too"; gvmfx.js
// fxShells has the record). The pair and blend are the 3D's (gvmClock: A = the frame on screen, the 2D picture's, B
// the next): a shell in both is drawn at A + (B - A) x alpha, one only in A at A (the console still shows it there),
// one only in B not yet. A jump over 64 pixels is a record reused by a new shell: no blend. The canvas is at device
// resolution over the 4:3 picture, point-sampled, so the texels stay square and the shell moves by less than one.
function fpsShells(cs, k) {
  const O = gvmOwn(), A = O ? O.A : GVM.P || GVM.B, Bn = O ? O.B : GVM.B, t = A === Bn ? 1 : Math.max(0, Math.min(1, (O ? O.alpha : GVM.alpha) ?? 1)), L = A && A.shells, T = GVM.stex;
  const W = Math.max(1, Math.round(320 * k * devicePixelRatio)), H = Math.max(1, Math.round(240 * k * devicePixelRatio));
  if (cs.width !== W || cs.height !== H) { cs.width = W; cs.height = H; fpsShells.n = 1; }
  const g = cs.getContext('2d');
  if (fpsShells.n) { g.clearRect(0, 0, W, H); fpsShells.n = 0; }
  if (!L || !L.length || !T || !fps.on) return;
  g.imageSmoothingEnabled = false;
  const sx = W / 320, sy = H / 240, nb = new Map(((Bn && Bn.shells) || []).map(s => [s.r, s]));
  for (const s of L) {
    const tex = T.get(s.key); if (!tex) continue;
    const q = nb.get(s.r), b = q && Math.abs(q.x - s.x) <= 64 && Math.abs(q.y - s.y) <= 64 ? t : 0;
    const x = s.x + ((q ? q.x : s.x) - s.x) * b, y = s.y + ((q ? q.y : s.y) - s.y) * b;
    const w = s.w + ((q ? q.w : s.w) - s.w) * b, h = s.h + ((q ? q.h : s.h) - s.h) * b;
    g.globalCompositeOperation = s.semi === 2 || s.semi === 4 ? 'lighter' : 'source-over';
    g.globalAlpha = s.semi === 1 ? 0.5 : s.semi === 4 ? 0.25 : 1;
    g.drawImage(tex, 0, 0, s.uw, s.vh, (s.ox + x) * sx, (s.oy + y) * sy, w * sx, h * sy);
  }
  g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  fpsShells.n = 1;                                               // drawn: cleared next frame
}

function fpsStart(on) {
  fps.on = on; fps.keys.clear(); fps.fire = false; fpsFills();
  controls.enabled = !on;
  document.body.classList.toggle('game', on);       // game mode shows only the game: no ribbon, panel or info text
  if (typeof nav !== 'undefined') nav.keys.clear();
  renderer.domElement.style.cursor = on ? 'none' : '';
  if (!on) { grid.visible = $('gridShow').checked; envBlack(false); if (document.pointerLockElement) document.exitPointerLock(); camera.fov = 40; camera.updateProjectionMatrix();
    if (evPlayer && evPlayer.m) evPlayer.m.material.visible = true; fpsMarkers(true); }
  fpsHud();
}

(function fpsInit() {
  const el = renderer.domElement;
  // Mouse: pointer lock when the browser grants it. The Claude app's browser pane refuses it (pointerlockerror on
  // every request, measured), so without the lock plain mouse movement over the view turns (cursor hidden) and LMB
  // fires either way.
  el.addEventListener('mousedown', e => {
    if (!fps.on) return;
    if (!fpsLocked()) el.requestPointerLock();
    if (e.button === 0) { fps.fire = true; fps.shots++; fpsSend(); }
  }, true);
  addEventListener('mouseup', e => { if (e.button === 0 && fps.fire) { fps.fire = false; if (fps.on) fpsSend(); } });
  // A lock requested on entry can be granted late (after leaving again): drop a lock that arrives outside game mode,
  // but not one that arrives while the game is still starting - G asks for it then, and dropping it left the mouse
  // free, so it hit the screen edge.
  // Chrome keeps Esc for itself while the mouse is locked: the page only sees the lock go. A lock lost in game mode
  // therefore means Esc, and leaves game mode (only after a lock was actually held - a pane that never grants one
  // must not bounce straight out).
  let held = false;
  document.addEventListener('pointerlockchange', () => {
    const on = !!document.pointerLockElement;
    if (on && !fps.on && !starting) { document.exitPointerLock(); return; }
    if (!on && held && fps.on && !(window.LV && LV.open) && !(window.SM && SM.open) && !(window.SV && SV.open) && !(window.CH && window.CH.open) && !(window.MC && MC.open)) fpsLeave();   // the level select, the options menu (settings.js), the cheat menu (cheats.js) and the app's save menu (appsave.js) release the lock themselves (user 2026-11-29: the cheat menu's 3 restarted the game)
    held = on;
  });
  el.addEventListener('contextmenu', e => { if (fps.on) e.preventDefault(); });
  // reticle hidden by default, shown while the right mouse button is held (NOT the game: it always draws it)
  addEventListener('mousedown', e => { if (fps.on && e.button === 2) fps.aim = true; });
  addEventListener('mouseup', e => { if (e.button === 2) fps.aim = false; });
  // Z: the smooth zoom (FPS_ZKEY), held; the game never sees the key
  addEventListener('keydown', e => { if (fps.on && !(window.LV && LV.open) && !(window.SM && SM.open) && !(window.SV && SV.open) && !(window.CH && window.CH.open) && !(window.MC && MC.open) && keyOf(e) === 'z') { fps.zkey = true; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  addEventListener('keyup', e => { if (keyOf(e) === 'z') fps.zkey = false; }, true);
  addEventListener('mousemove', e => {
    if (!fps.on || !(fpsLocked() || e.target === el)) return;
    if (GVM.L && GVM.L.menu) return;                             // item menu / document reader: the view stays where it was
    if (fpsHeld()) return;                                       // the game holds the facing (fpsHoldView)
    const k = fps.sens / fps.zoom;                               // zoomed in, the mouse turns slower by the same factor
    fps.g = (fps.g + e.movementX * k * 2048 / Math.PI + 4096) % 4096;
    fps.p = Math.max(FPS_PMIN, Math.min(FPS_PMAX, fps.p - e.movementY * k));
  });
  addEventListener('keydown', e => { if (fps.on && !(window.LV && LV.open) && !(window.SM && SM.open) && !(window.SV && SV.open) && !(window.CH && window.CH.open) && !(window.MC && MC.open)) { const k = keyOf(e); if (k === 'r') { if (!e.repeat) fpsQtStart(); e.stopImmediatePropagation(); return; } if (k === 'control' && fpsCrouchOn()) { fps.keys.add(k); e.preventDefault(); e.stopImmediatePropagation(); return; }   // option fpsCrouch: Ctrl crouches (gvmworker.js CROUCH_DY)
    if ('wasde'.includes(k) || k === 'shift' || k === 'tab' || k === 'enter') { fps.keys.add(k); if (!e.repeat) { fps.taps[k] = (fps.taps[k] || 0) + 1; fpsSend(); } e.stopImmediatePropagation(); if (k === 'tab') e.preventDefault(); } } }, true);
  // Releases go to the game at once and every rendered frame sends the state again (navTick below). The send used to
  // live in fpsCamera only, which runs in play: in the item menu, pickups, cutscenes, doors and the title the game's
  // camera is drawn instead, so a release made there never reached the worker. A walk key let go in the item menu
  // stayed held, and the menu's own repeat (CONPAU 800C1DC8: a held direction moves the cursor every 10 menu frames,
  // wrapping, counter 0x800CC102) cycled the selection without end (user report 2026-10-02).
  addEventListener('keyup', e => { const k = keyOf(e); if (k === 's') fps.qtHold = false; if (fps.keys.delete(k) && fps.on) fpsSend(); }, true);
  // in VR the controllers own the input and the game keeps playing while the PC side uses other windows (user 2026-12-08:
  // "the game should stay in vr when switching windows or loses focus"): only the keyboard/mouse state is dropped
  addEventListener('blur', () => {
    if (typeof XR !== 'undefined' && XR.on) { for (const k of [...fps.keys]) if (!XR.keys.has(k)) fps.keys.delete(k); if (fps.on) fpsSend(); return; }
    fps.keys.clear(); fps.fire = false; fps.aim = false; fps.zkey = false; if (fps.on) fpsSend();
  });
  // the render loop's per-frame hook: in FPS mode the camera is ours and the fly/walk keys are off
  const navTick0 = navTick;
  navTick = dt => {
    if (!fps.on) { navTick0(dt); return; }
    fpsQtTick();
    fpsSend();
    gvmBlend();
    const door = !!(GVM.door && GVM.doorReady);                  // the game draws the door on black, no floor grid
    grid.visible = false; envBlack(true);   // the game clears to black behind the level: always black in game mode
    fpsMarkers(false);   // every game-mode frame: the door and cutscene cameras never reach fpsCamera, and a new room builds its markers visible
    const C = GVM.B && GVM.B.cam;                                  // the drawn frame's camera (gvmClock)
    if (door) gvmDoorCam(); else if (hp3dTick(GVM.P || GVM.B)) {} else if (C && C.own && C.ws && !C.ws.every(v => !v)) gvmGameCam(C); else fpsCamera();   // hp3dTick: the power-on cards over 7/2 (gamevm.js HP3D)
    fpsHandEase(C, door);
    if (GVM.B) { fpsFx(); gvmMsg(); }                              // the game's picture and text with this frame (fpsFx)
  };
  setInterval(fpsHud, 200);
  // The viewer starts free; G, Esc (leave only), the ribbon button or the panel button toggle game mode. Leaving always
  // works, even while a start is still loading (the start is cancelled by its token).
  let token = 0, starting = false;
  async function fpsLeave() {
    token++; starting = false;
    const was = fps.on || GVM.on;
    gvmStopWorker(); fpsStart(false); gvmInfo('stopped'); fpsRibbon();
    // The actors were the game's; left to the viewer's own AI a dead one plays on from a pose it has no state for and
    // slides. Reload the room's actors and events (evLoad, ~0.3 s) so every actor is back at its spawn. Not loadCat:
    // that re-frames the camera, and restoring it afterwards snapped back any flying done during the ~1 s reload,
    // which read as WASD not working.
    if (was && cur && cur.d) { try { await evLoad(cur.d.id); } catch (e) {} }
  }
  // via: a door record index of the room on screen to go through once there (double-clicking a door in viewer mode).
  async function fpsToggle(via) {
    if (via === undefined && (fps.on || GVM.on || starting)) return fpsLeave();
    if (via !== undefined && (fps.on || GVM.on || starting)) { await fpsLeave(); }
    const my = ++token; starting = true; gvmInfo('loading...');
    el.requestPointerLock();                           // inside the key/click gesture, or the browser refuses it
    try {
      // The game only runs from a savestate, and the player's place is always the game's own. A save of the room on
      // screen starts exactly as saved. Otherwise the game walks there itself: from a save, through the doors of a
      // route (the game's door commit, transition, CD load, door animation and arrival placement for every hop), so
      // the player arrives where and facing how the game puts them. Each press of G in the same room takes the next
      // entrance, so every door into the room can be arrived through.
      const sel = document.getElementById('gvmSlot');
      const [all0, graph] = await Promise.all([fetch('/recomp/list').then(r => r.json()), fetch('/recomp/rooms').then(r => r.json())]);
      // a save taken during the attract demo plays recorded input, ignores the pad and quits to the title when the
      // recording ends (serve.py pst_room): never a start point
      const saves = all0.filter(v => !v.demo);
      if (my !== token) return;
      GVM.rooms = graph;
      // the room's first record with content: ROOM_4_000 opens with an empty 4/0 the game never enters
      const rms = (evData && evData.rooms) || [];
      const rm = rms.find(r => (r.zones || []).length || (r.spawns || []).length || (r.transitions || []).length) || rms[0];
      const here = rm ? rm.stage + '/' + rm.room : '';
      // A save of this room is resumed only when no door leads in: resuming starts mid-fight (7/0's save has two
      // zombies dead and three awake), while entering through a door is the game's own fresh room load and spawn.
      // one door only: a longer route walks the rooms between unshown, a long black wait; resuming a save of this room
      // is preferred over that (user, 2026-09-29)
      const routes = here ? fpsRoutes(saves, graph, here).filter(r => r.doors.length === 1 || via !== undefined || window.fpsAnyRoute) : [];
      const pick = routes.length ? null
                 : saves.find(v => v.slot === +sel.value && v.stage + '/' + v.room === here) || saves.find(v => v.stage + '/' + v.room === here);
      let slot, route = [], note = '';
      if (pick) slot = pick.slot;
      else if (via !== undefined) {                      // a door of this room: route here first, then through it
        const all = routes;
        if (!all.length) throw new Error('no door route into this room from any savestate');
        slot = all[0].slot; route = all[0].doors;
      } else {
        const all = routes;
        if (all.length) {
          const n = fps.entry[here] = ((fps.entry[here] ?? -1) + 1) % all.length, r = all[n];
          slot = r.slot; route = r.doors;
          note = `entering through the door from stage ${r.via.replace('/', ' room ')} (${n + 1}/${all.length}; G again for the next)` +
                 (route.length > 1 ? `, ${route.length - 1} room(s) on the way` : '');
        } else if (here && fpsInto(graph, here).length && saves.some(v => v.stage === +here.split('/')[0])) {
          // no save here and no single door from a saved room, but a save of the same stage: start from it and replay
          // a real door record into this room as the game's own transition (warpRoom, the PgUp/PgDn path): one room load.
          const ins = fpsInto(graph, here), [ts, tr] = here.split('/').map(Number);
          const n = fps.entry[here] = ((fps.entry[here] ?? -1) + 1) % ins.length, w = ins[n];
          const v = saves.find(v => v.slot === +sel.value && v.stage === ts) || saves.find(v => v.stage === ts);
          const rec = w.rec.slice(); rec[3] = tr;
          slot = v.slot; route = [rec];
          note = `entering the way the door from stage ${w.from.replace('/', ' room ')} does, from slot ${v.slot} (stage ${v.stage} room ${v.room})` +
                 (ins.length > 1 ? ` (${n + 1}/${ins.length}; G again for the next)` : '');
        } else if (here) {
          // any other room: the game's own debug stage select from any save (gvmworker.js selStart), arriving at a door
          // into the room (G again for the next). Replaces replaying a cross-stage door from a save of another stage,
          // which took ~70 s from the church save, and the fallback that could not reach rooms no door leads into.
          await fpsStage(+here.split('/')[0], +here.split('/')[1], my, saves);
          return;
        } else throw new Error('no room on screen');
      }
      sel.value = slot;
      if (via !== undefined) { route = route.concat([via]); note = `going through door record ${via} the game's way`; }
      await gvmStart(slot, true, route);
      if (my !== token) { gvmStopWorker(); return; }
      fps.sync = -1; fpsStart(true); if (window.uiFold) uiFold(true);
      if (note) setTimeout(() => gvmInfo(note), 0);
    }
    catch (e) { if (my === token) gvmInfo('failed: ' + e.message); }
    finally { if (my === token) starting = false; fpsRibbon(); }
  }
  function fpsRibbon() { const b = document.getElementById('rbGame'); if (b) b.classList.toggle('on', fps.on); }
  window.fpsToggle = fpsToggle;
  // The game from its title screen: the attract demo's save (slot 2) runs unshown until the demo quits to the Capcom
  // logo; logo, title, menus and prologue are the game's own picture (W/S/A/D move, E or click confirm, Enter/Tab = Start),
  // and once the new game reaches the play loop the viewer takes the room over like any game-mode start.
  async function fpsTitle() {
    if (fps.on || GVM.on || starting) await fpsLeave();
    const my = ++token; starting = true; gvmInfo('loading...');
    el.requestPointerLock();
    try {
      GVM.rooms = await fetch('/recomp/rooms').then(r => r.json());
      if (my !== token) return;
      await gvmStart(2, true, [], true);
      if (my !== token) { gvmStopWorker(); return; }
      fps.sync = -1; fpsStart(true); if (window.uiFold) uiFold(true);
    }
    catch (e) { if (my === token) gvmInfo('failed: ' + e.message); }
    finally { if (my === token) starting = false; fpsRibbon(); }
  }
  window.fpsTitle = fpsTitle;
  // A savestate as it was saved (the level select's savestate rows): the game resumes in the saved room.
  async function fpsSave(slot) {
    if (fps.on || GVM.on || starting) await fpsLeave();
    const my = ++token; starting = true; gvmInfo('loading...');
    el.requestPointerLock();
    try {
      if (!GVM.rooms) GVM.rooms = await fetch('/recomp/rooms').then(r => r.json());
      if (my !== token) return;
      document.getElementById('gvmSlot').value = slot;
      await gvmStart(slot, true, []);
      if (my !== token) { gvmStopWorker(); return; }
      fps.sync = -1; fpsStart(true); if (window.uiFold) uiFold(true);
    }
    catch (e) { if (my === token) gvmInfo('failed: ' + e.message); }
    finally { if (my === token) starting = false; fpsRibbon(); }
  }
  window.fpsSave = fpsSave; window.fpsLeave = fpsLeave;
  // One of the viewer's own savestates (F9 load menu, savemenu.js): fpsSave's start with the state for the slot; the game
  // resumes at the frame it was saved (the page loads that room as for any start: the worker holds until roomAck).
  async function fpsState(buf, what) {
    if (fps.on || GVM.on || starting) await fpsLeave();
    const my = ++token; starting = true; gvmInfo('loading ' + (what || 'savestate') + '...');
    el.requestPointerLock();
    try {
      if (!GVM.rooms) GVM.rooms = await fetch('/recomp/rooms').then(r => r.json());
      if (my !== token) return;
      await gvmStart(0, true, [], false, null, buf);
      if (my !== token) { gvmStopWorker(); return; }
      fps.sync = -1; fpsStart(true); if (window.uiFold) uiFold(true);
      if (what) setTimeout(() => gvmInfo('loaded ' + what), 0);
    }
    catch (e) { if (my === token) gvmInfo('failed: ' + e.message); }
    finally { if (my === token) starting = false; fpsRibbon(); }
  }
  window.fpsState = fpsState;
  // How the scenario enters each room (models/scenario.json, re-tyrant/scenario_entry.py): ways[0] is the scenario's
  // own (the new game's start for 7/4, else the door the scenario first comes in through), the rest are the other doors
  // in. The game has no per-room start: entry -1 leaves the player on FUN_800723e8's (5800, 0, 1000), right only in 7/4.
  let scen = null;
  function fpsScen() { return scen || (scen = fetch('models/scenario.json').then(r => r.ok ? r.json() : null).catch(() => null).then(d => (window.fpsScenData = d))); }
  fpsScen();
  window.fpsScen = fpsScen;
  function fpsWays(here, sc) {
    if (sc && sc.rooms[here]) return sc.rooms[here].ways;
    return fpsInto(GVM.rooms, here).map(w => { const t = w.rec[1]; return {how: 'door', src: w.from, door: w.rec[0], trig: t, anim: w.rec[2],
      entry: t < 0 ? (-t) & 0xFF : t, pos: t < 0 ? ((-t) & 0xFFFF) >> 8 : 0}; });   // no scenario.json: the doors in, as found
  }
  window.fpsWays = fpsWays;
  // Stage select: the game's own debug start (DEBUG.BIN's stage/room select, gvmworker.js selStart) from any save, with
  // the entry the scenario's way into the room gives (`way`: an index into fpsWays, default 0 = the scenario's), so the
  // same room always starts at the same spot. The game places the player itself (FUN_80091080 for a door).
  async function fpsStage(st, rm, my, saves, way = 0) {
    if (my === undefined) { if (fps.on || GVM.on || starting) await fpsLeave(); my = ++token; starting = true; gvmInfo('loading...'); el.requestPointerLock(); }
    try {
      const sel = document.getElementById('gvmSlot');
      if (!saves) saves = (await fetch('/recomp/list').then(r => r.json())).filter(v => !v.demo);
      if (!GVM.rooms) GVM.rooms = await fetch('/recomp/rooms').then(r => r.json());
      const sc = await fpsScen();
      if (my !== token) return;
      // the app's server lists none (/recomp/list = []): its one boot state, the title's slot 2 (data\boot\slot02.pst,
      // the attract demo; selStart clears the demo byte 0x80063584, so the room plays as a normal start)
      const v = saves.find(v => v.slot === +sel.value) || saves[0] || {slot: 2};
      if (!v) throw new Error('no savestate');
      const here = st + '/' + rm, ways = fpsWays(here, sc), w = ways[Math.min(way, ways.length - 1)];
      let entry = -1, pos = -1, anim = -1, note = `stage ${st} room ${rm}: `;
      if (w && w.how === 'door') {
        ({entry, pos, anim} = w);
        note += `arriving through the door from stage ${w.src.replace('/', ' room ')}` + (way === 0 ? (w.tie ? ' (scenario way; order not confirmed)' : " (the scenario's way in)") : ` (way ${way + 1}/${ways.length})`);
      } else if (w && w.how === 'new game') note += "the new game's start (its opening scene plays)";
      else note += "no door leads in (off the map); the game's default spot, may be outside the room";
      gvmInfo('loading stage ' + st + ' room ' + rm + ' (debug start, from slot ' + v.slot + ')...');
      await gvmStart(v.slot, true, [], false, {stage: st, room: rm, entry, pos, anim});
      if (my !== token) { gvmStopWorker(); return; }
      fps.sync = -1; fpsStart(true); if (window.uiFold) uiFold(true);
      setTimeout(() => gvmInfo(note), 0);
    }
    catch (e) { if (my === token) gvmInfo('failed: ' + e.message); }
    finally { if (my === token) starting = false; fpsRibbon(); }
  }
  window.fpsStage = fpsStage;
  // The picker: the rooms TEST.BIN can load, from its own room table (0x800A39FC, read from the user's disc: TEST.BIN's
  // copy at LBA 8602 +0x154, recognised by its first words 0..7): sector offsets by stage*30+room, a room exists when its
  // size is not 0. DEBUG.BIN's limits (its +0x1C18) and its 'stage 5 -> room 10' rule are older than this data: 5/10 and
  // 4/0 are empty (both crashed the start), 4/5 is missing from them.
  (async () => {
    const ss = document.getElementById('selStage'), rs = document.getElementById('selRoom'), go = document.getElementById('selGo');
    if (!ss || !rs || !go) return;
    let tab = null;
    try {
      const b = new Uint8Array(await fetch('/recomp/disc?lba=8602&n=2').then(r => r.arrayBuffer()));
      const d = new Uint8Array(4096); d.set(b.subarray(24, 24 + 2048)); d.set(b.subarray(2352 + 24, 2352 + 24 + 2048), 2048);
      const dvv = new DataView(d.buffer), w = i => dvv.getInt32(0x154 + 4 * i, true);
      if ([0, 1, 2, 3, 4, 5, 6, 7].every(i => w(i) === i)) tab = w;
    } catch (e) {}
    const rooms = s => {
      if (tab) {   // the table runs while its offsets never fall (after stage 17's last room come other words)
        let end = 0; while (end < 18 * 30 && tab(end + 1) >= tab(end)) end++;
        const out = []; for (let r = 0; r < 30; r++) { const i = s * 30 + r; if (i < end && tab(i + 1) > tab(i)) out.push(r); } return out;
      }
      return Object.keys(GVM.rooms || {}).map(k => k.split('/').map(Number)).filter(([a]) => a === s).map(([, r]) => r).sort((a, b) => a - b);
    };
    const nm = k => (typeof mapNameOf === 'function' ? mapNameOf(k) : '') || '';
    for (let s = 0; s < 18; s++) { const o = document.createElement('option'); o.value = s; o.textContent = 'stage ' + s; ss.appendChild(o); }
    // the cut rooms (names.js CUT_ROOMS) are marked red; rooms() lists them already (this table is ROOMENV's, which keeps a
    // sector for each), cut_rooms.json adds any it would not. The game's own load is still tried (12/11, 15/0 fault in it)
    if (typeof cutReady !== 'undefined') await cutReady;
    const cutOf = (s, r) => typeof cutRoom === 'function' ? cutRoom(s, r) : null;
    const fill = () => {
      rs.innerHTML = ''; const s = +ss.value;
      const list = rooms(s).concat(Object.values(typeof CUT_ROOMS !== 'undefined' ? CUT_ROOMS : {}).filter(c => c.stage === s).map(c => c.room));
      for (const r of [...new Set(list)].sort((a, b) => a - b)) {
        const o = document.createElement('option'); o.value = r; o.textContent = 'room ' + r + '  ' + nm(s + '/' + r);
        const c = cutOf(s, r); if (c) { o.className = 'cut'; o.textContent = 'room ' + r + '  (cut)'; o.title = cutWhy(c); }
        rs.appendChild(o);
      }
      rs.classList.toggle('cut', !!cutOf(s, +rs.value));
    };
    rs.addEventListener('change', () => rs.classList.toggle('cut', !!cutOf(+ss.value, +rs.value)));
    ss.onchange = fill; fill();
    go.onclick = () => fpsStage(+ss.value, +rs.value);
  })();
  // PgUp / PgDn in game mode: the previous / next room (stage, then room order) the game's own way - the record of a
  // real door into it is replayed (gvmworker.js warpRoom), so the fade, door animation, stage and room load, spawns
  // and arrival placement are all the game's. Rooms no door leads into are skipped.
  function fpsWarp(d) {
    const B = GVM.B, g = GVM.rooms;
    if (!B || !g || B.title || B.demo || B.trans || B.route || GVM.loading) return;   // B.demo: the attract demo (gvmworker.js demoView)
    const into = {}, sc = window.fpsScenData;   // the scenario's door into each room first (models/scenario.json)
    for (const k in g) for (const q of g[k].doors || []) if (q.length >= 8) {
      const t = q[1] + '/' + q[2], w = sc && sc.rooms[t] && sc.rooms[t].ways.find(w => w.how === 'door');
      if (t !== k && (!into[t] || (w && w.src === k && w.door === q[3]))) into[t] = {from: k, rec: q.slice(3)};
    }
    const keys = Object.keys(into).sort((a, b) => { const [s1, r1] = a.split('/').map(Number), [s2, r2] = b.split('/').map(Number); return s1 - s2 || r1 - r2; });
    if (!keys.length) { gvmInfo('room warp: the server sent no door records (restart serve.py)'); return; }
    const here = B.stage + '/' + B.room;
    let i = keys.indexOf(here);
    if (i < 0) { const [s, r] = [B.stage, B.room]; i = keys.findIndex(k => { const [s2, r2] = k.split('/').map(Number); return s2 > s || (s2 === s && r2 > r); }); if (d > 0) i--; }
    const to = keys[((i + d) % keys.length + keys.length) % keys.length], w = into[to];
    GVM.worker.postMessage({type: 'warpRoom', rec: w.rec, to});
    gvmInfo('warping to stage ' + to.replace('/', ' room ') + ' (the door from ' + w.from.replace('/', ' room ') + ')');
  }
  document.addEventListener('keydown', e => {
    if (!fps.on || !GVM.on || (e.key !== 'PageUp' && e.key !== 'PageDown')) return;
    e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) fpsWarp(e.key === 'PageUp' ? -1 : 1);
  }, true);
  // The side panel folds to a tab (button, or Tab outside game mode - in it Tab is the item menu) and folds by itself on entering game mode.
  const ui = document.getElementById('ui'), fold = document.getElementById('uiFold');
  const uiFold = on => { ui.classList.toggle('fold', on); fold.innerHTML = on ? '&#9654;' : '&#9664;';
    try { localStorage.setItem('reTyrantUiFold', on ? '1' : '0'); } catch (e) {} };
  if (fold) { fold.onclick = () => uiFold(!ui.classList.contains('fold'));
    try { if (localStorage.getItem('reTyrantUiFold') === '1') uiFold(true); } catch (e) {} }
  addEventListener('keydown', e => {
    if (e.key !== 'Tab' || (window.SM && SM.open) || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
    e.preventDefault(); uiFold(!ui.classList.contains('fold'));
  }, true);
  window.uiFold = uiFold;
  // Handled on the document in the capture phase so no focused control (a dropdown, a checkbox, the fold button) can
  // swallow it; only typing into a text field is left alone.
  document.addEventListener('keydown', e => {
    const k = keyOf(e), t = document.activeElement;
    if (e.repeat || (t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && /^(text|number|search)$/.test(t.type))))) return;
    if (k === 'g') { e.preventDefault(); e.stopImmediatePropagation(); if (t && t.blur) t.blur(); fpsGo(); }
    else if (k === 'escape' && (fps.on || starting)) { e.preventDefault(); e.stopImmediatePropagation(); fpsLeave(); }
  }, true);
  // G / the game-mode buttons: outside the game the level select (levelsel.js) opens, in it G leaves the game
  function fpsGo() { if (!fps.on && !GVM.on && !starting && window.lvlOpen) lvlOpen(); else fpsToggle(); }
  for (const id of ['fpsGo', 'rbGame']) { const b = document.getElementById(id); if (b) b.onclick = () => fpsGo(); }
  // The level select at any time (user request): the ribbon button, or F2 - also inside game mode, where Esc leaves the
  // game and G is the way out. The game holds under it (levelsel.js pause, 2026-11-24) until a pick runs it; Esc / G / F2 there closes the menu.
  { const b = document.getElementById('rbLvl'); if (b) b.onclick = () => { if (window.lvlOpen) lvlOpen(); }; }
  document.addEventListener('keydown', e => {
    // F2 (0 on the top row did this until 2026-11-24: now the PSX software render, below)
    const t = e.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (e.code !== 'Digit2' || typing || e.ctrlKey || e.altKey || e.metaKey || e.repeat || !window.lvlOpen || (window.LV && LV.open)) return;   // 2 on the top row (user 2026-11-24 "move F2 and F3 menus to 2 and 3"; F2 until then)
    e.preventDefault(); e.stopImmediatePropagation(); lvlOpen();
  }, true);
  // 0 on the top row (user 2026-11-24 "Assign 0 key to psx software render toggle"): the game's own software picture
  // (the worker's fxFull: every frame drawn by the PSX GPU code at 320x240, from the same eye) over the HD view, and
  // back. By e.code so any layout works; not while typing; the level select keeps F2 (and 0 still closes it).
  document.addEventListener('keydown', e => {
    const t = e.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (e.code !== 'Digit0' || typing || e.ctrlKey || e.altKey || e.metaKey || e.repeat || (window.LV && LV.open)) return;
    if (!GVM.on) return;
    e.preventDefault(); e.stopImmediatePropagation(); psxSoftSet(!psxSoft.on);
    gvmInfo(psxSoft.on ? 'PSX software render (0: back to HD)' : 'HD render');
  }, true);
  { const b = document.getElementById('fpsTitleGo'); if (b) b.onclick = () => fpsTitle(); }
  const st = document.getElementById('gvmStop');
  if (st) st.addEventListener('click', () => { fpsStart(false); fpsRibbon(); });
  setInterval(fpsRibbon, 500);
})();
