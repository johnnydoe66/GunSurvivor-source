// NOT THE GAME: photo mode (user 2026-12-01: "create photomode for that", while comparing the shadow resolution / blur
// sliders in 8/124 with the zombies walking between shots).
//  F8         on / off. The game freezes (the worker's userPause, as the pause key, without its menu; the viewer's own
//             clip playback too); the picture keeps rendering, so every F10 option (shadows, deband, lighting) applies live
//             on the frozen frame.
//  mouse      look (click the picture to lock the pointer; Esc frees it)
//  W / S      forward / back, A / D strafe (never turn), E / Q up / down, Shift fast, Ctrl slow
//  wheel      field of view (zoom);  R  back to the game's camera
//  H          hide / show the page's panels;  P  save a PNG of the frame (download photo_<date>.png)
// Off: the game camera and everything else continue where they were.
const PHOTO = {on: false, pos: null, yaw: 0, pitch: 0, fov: 50, keys: {}, hid: [], save: null, t: 0, wasPlaying: true, fz0: 0, fzSum: 0};
// The effects clock. The add-on effects that run on their own page timer instead of the game clock (ventvapour, waterfx,
// streetfx, windfx, glassbreak, projbeam, skydome, fps.js light-shaft dust) read their time here: page time minus every
// photo-mode stretch, held still while photo mode is on, so a frozen frame is the same frame (measured 8/124: the vapour
// sprites changed 0.9-1.3% of the pixels between two frozen shots before this).
function fxNow(t) { return PHOTO.on ? PHOTO.fz0 - PHOTO.fzSum : (t === undefined ? performance.now() : t) - PHOTO.fzSum; }
(function () {
  if (typeof document === 'undefined') return;
  const KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyR', 'KeyH', 'KeyP', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'Space']);
  function gameFreeze(on) {
    if (typeof GVM !== 'undefined' && GVM.on && GVM.worker) {
      GVM.worker.postMessage({type: 'userPause', on: on || (typeof GVM_PAUSE !== 'undefined' && GVM_PAUSE.on)});
      const ctx = GVM.au && GVM.au.ctx; if (ctx && !(typeof GVM_PAUSE !== 'undefined' && GVM_PAUSE.on)) (on ? ctx.suspend() : ctx.resume()).catch(() => {});
    }
    if (typeof playing !== 'undefined') { if (on) { PHOTO.wasPlaying = playing; playing = false; } else playing = PHOTO.wasPlaying; }
    // viewer mode's game clock (gameclock.js): AI, enemy records, effects, items, the player (held as the cutscene editor does)
    if (typeof GCLK !== 'undefined') { if (on) { PHOTO.wasHold = GCLK.hold; GCLK.hold = true; } else GCLK.hold = !!PHOTO.wasHold; }
  }
  function fromCamera() {
    const d = new THREE.Vector3(); camera.getWorldDirection(d);
    PHOTO.pos = camera.position.clone(); PHOTO.yaw = Math.atan2(d.x, d.z); PHOTO.pitch = Math.asin(Math.max(-1, Math.min(1, d.y))); PHOTO.fov = camera.fov;
    PHOTO.up0 = camera.up.clone(); PHOTO.tgt0 = controls.target.clone(); PHOTO.pos0 = camera.position.clone(); PHOTO.fov0 = camera.fov;
  }
  function badge(on) {
    if (!PHOTO.el) {
      PHOTO.el = document.createElement('div');
      PHOTO.el.style.cssText = 'position:fixed;left:50%;top:8px;transform:translateX(-50%);z-index:10000;background:rgba(0,0,0,.55);color:#ddd;font:12px sans-serif;padding:3px 10px;border-radius:3px;pointer-events:none';
      document.body.appendChild(PHOTO.el);
    }
    PHOTO.el.textContent = 'PHOTO MODE (not the game) - F8 exit, WASD move, E/Q up/down, mouse look, wheel zoom, R game camera, H hide panels, P save';
    PHOTO.el.style.display = on ? '' : 'none';
    clearTimeout(PHOTO.elT); if (on) PHOTO.elT = setTimeout(() => { PHOTO.el.style.display = 'none'; }, 4000);
  }
  function hide(on) {
    if (on) {
      PHOTO.hid = ['ribbon', 'ui', 'evlog', 'ppk'].map(id => document.getElementById(id)).filter(e => e && e.style.display !== 'none');
      PHOTO.hid.forEach(e => { e.dataset.photoDisp = e.style.display; e.style.display = 'none'; });
    } else { PHOTO.hid.forEach(e => { e.style.display = e.dataset.photoDisp || ''; }); PHOTO.hid = []; }
  }
  function toggle() {
    PHOTO.on = !PHOTO.on;
    if (PHOTO.on) PHOTO.fz0 = performance.now(); else PHOTO.fzSum += performance.now() - PHOTO.fz0;
    if (PHOTO.on) { fromCamera(); gameFreeze(true); if (typeof controls !== "undefined") { PHOTO.ctlEn = controls.enabled; controls.enabled = false; } }
    else {
      gameFreeze(false); hide(false); PHOTO.keys = {};
      if (typeof controls !== "undefined") controls.enabled = PHOTO.ctlEn !== false;
      if (!(typeof GVM !== 'undefined' && GVM.on) && PHOTO.pos0) {   // the viewer: its own camera back as it was
        camera.position.copy(PHOTO.pos0); camera.up.copy(PHOTO.up0); controls.target.copy(PHOTO.tgt0); camera.fov = PHOTO.fov0; camera.updateProjectionMatrix(); camera.lookAt(controls.target);
      }
      if (document.pointerLockElement === renderer.domElement) document.exitPointerLock();
    }
    badge(PHOTO.on);
  }
  window.addEventListener('keydown', e => {
    if (e.code === 'F8') { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) toggle(); return; }
    if (!PHOTO.on) return;
    if (document.getElementById('setMenu') && document.getElementById('setMenu').offsetParent) return;   // F10 menu open: its keys
    if (!KEYS.has(e.code)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    PHOTO.keys[e.code] = true;
    if (e.repeat) return;
    if (e.code === 'KeyH') hide(!PHOTO.hid.length);
    else if (e.code === 'KeyP') PHOTO.save = true;
    else if (e.code === 'KeyR') { PHOTO.on = false; const k = PHOTO.keys; fromCamera(); PHOTO.on = true; PHOTO.keys = k; PHOTO.reset = true; }
  }, true);
  window.addEventListener('keyup', e => { if (!PHOTO.on || !KEYS.has(e.code)) return; e.preventDefault(); e.stopImmediatePropagation(); PHOTO.keys[e.code] = false; }, true);
  window.addEventListener('blur', () => { PHOTO.keys = {}; });
  const cv = () => typeof renderer !== 'undefined' && renderer.domElement;
  ['mousedown', 'mouseup', 'click', 'pointerdown', 'pointerup', 'contextmenu'].forEach(t => window.addEventListener(t, e => {
    if (!PHOTO.on || e.target !== cv()) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (t === 'mousedown' && document.pointerLockElement !== cv()) cv().requestPointerLock();
  }, true));
  window.addEventListener('mousemove', e => {
    if (!PHOTO.on) return;
    if (document.pointerLockElement !== cv()) { if (e.target === cv()) e.stopImmediatePropagation(); return; }
    e.stopImmediatePropagation();
    const k = 0.0022 * PHOTO.fov / 50;
    PHOTO.yaw -= e.movementX * k; PHOTO.pitch = Math.max(-1.5, Math.min(1.5, PHOTO.pitch - e.movementY * k));
  }, true);
  window.addEventListener('wheel', e => {
    if (!PHOTO.on || e.target !== cv()) return;
    e.preventDefault(); e.stopImmediatePropagation();
    PHOTO.fov = Math.max(5, Math.min(110, PHOTO.fov * Math.exp(e.deltaY * 0.001)));
  }, {capture: true, passive: false});
  // viewer.js render loop, after controls.update(): the photo camera replaces whatever set the camera this frame
  window.photoCam = function () {
    if (!PHOTO.on || !PHOTO.pos) return;
    const now = performance.now(), dt = Math.min(0.1, PHOTO.t ? (now - PHOTO.t) / 1000 : 0); PHOTO.t = now;
    const K = PHOTO.keys, f = new THREE.Vector3(Math.sin(PHOTO.yaw) * Math.cos(PHOTO.pitch), Math.sin(PHOTO.pitch), Math.cos(PHOTO.yaw) * Math.cos(PHOTO.pitch));
    const r = new THREE.Vector3(-Math.cos(PHOTO.yaw), 0, Math.sin(PHOTO.yaw));
    // speed in world units a second: a fraction of the room's size (the viewer's units are game units, 1 ~ 1 mm)
    const sp = 2000 * (K.ShiftLeft || K.ShiftRight ? 4 : 1) * (K.ControlLeft || K.ControlRight ? 0.2 : 1) * dt, m = new THREE.Vector3();
    if (K.KeyW) m.add(f); if (K.KeyS) m.sub(f); if (K.KeyD) m.sub(r); if (K.KeyA) m.add(r);
    if (K.KeyE || K.Space) m.y += 1; if (K.KeyQ) m.y -= 1;
    if (m.lengthSq()) PHOTO.pos.add(m.normalize().multiplyScalar(sp));
    camera.up.set(0, 1, 0); camera.position.copy(PHOTO.pos); controls.target.copy(PHOTO.pos).add(f.multiplyScalar(1000));
    camera.fov = PHOTO.fov; camera.near = 1; camera.updateProjectionMatrix(); camera.lookAt(controls.target);
  };
  // after the frame's last pass: the finished picture to a PNG
  window.photoShot = function () {
    if (!PHOTO.save) return; PHOTO.save = false;
    const d = new Date(), p = n => String(n).padStart(2, '0');
    const name = `photo_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.png`;
    renderer.domElement.toBlob(b => { if (!b) return; const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }, 'image/png');
  };
})();
