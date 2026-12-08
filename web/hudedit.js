// NOT THE GAME - HUD editor (user 2026-12-07: "add HUD editor to F10 menu ... HUD enabled ON/OFF; Bullet and reload HUD
// enabled ON/OFF (leaves only cardiogram if is in OFF position)" / "leaves either all HUD or hides weapon and bullet boxes
// leaving condition only"; "HUD scale and position (add scale slider, X position slider, Y position slider)").
// F10 > HUD: on / off, the WEAPON + BULLET boxes on / off (off: CONDITION alone), scale 50..200 %, X and Y -50..+50 % of
// the window. At the defaults nothing changes: the game's HUD stays in its 2D picture as before. Changed, the worker draws
// the play HUD apart (gvmworker.js hudSplit, gvmfx.js FX_HUD_Y: hudA = WEAPON/BULLET, hudC = CONDITION) and this file puts
// it on its own canvas #fpsHudL over the picture, scaled about the HUD's bottom middle and moved. Menus, the title,
// messages and deaths keep the game's own whole picture.
// VR: the headset shows CONDITION on the sleeve only (xr.js xrWatch), and keeps doing so: #fpsHudL is in XR_HUD_SRC, drawn
// unscaled at the game's place (CSS moves it on the PC only), and the watch reads it whatever these switches say.
(function () {
  const DEF = {on: true, ammo: true, s: 100, x: 0, y: 0};
  const H = window.HUDED = Object.assign({}, DEF, (() => { try { return JSON.parse(localStorage.getItem('gsHud') || '{}'); } catch (e) { return {}; } })());
  const split = () => !H.on || !H.ammo || +H.s !== 100 || +H.x !== 0 || +H.y !== 0;
  let sentW = null, sentOn = null;
  function send(force) {
    const w = typeof GVM !== 'undefined' ? GVM.worker : null; if (!w) return;
    const on = split();
    if (!force && w === sentW && on === sentOn) return;
    try { w.postMessage({type: 'hudSplit', on}); sentW = w; sentOn = on; } catch (e) {}
  }
  setInterval(send, 500);                                   // every new game worker gets it again
  function save() { try { localStorage.setItem('gsHud', JSON.stringify({on: H.on, ammo: H.ammo, s: +H.s, x: +H.x, y: +H.y})); } catch (e) {} send(true); last = null; }

  // the canvas: the game's 320x240 picture size, laid exactly over #fpsFx, then moved by CSS
  let cv = null, g = null, last = null, tmp = null;
  function canvas() {
    if (cv) return cv;
    const hud = document.getElementById('fpsHud'); if (!hud) return null;
    cv = document.createElement('canvas'); cv.id = 'fpsHudL'; cv.width = 320; cv.height = 240;
    cv.style.cssText = 'position:absolute;image-rendering:pixelated;transform-origin:50% 96.7%;pointer-events:none';
    const fx = document.getElementById('fpsFx'); hud.insertBefore(cv, fx ? fx.nextSibling : null);
    g = cv.getContext('2d');
    return cv;
  }
  function tick() {
    requestAnimationFrame(tick);
    if (typeof GVM === 'undefined' || typeof fps === 'undefined') return;
    const c = canvas(); if (!c) return;
    const O = typeof gvmOwn === 'function' ? gvmOwn() : null, B = (O && O.A) || GVM.P || GVM.B, F = document.getElementById('fpsFx');
    const hud = fps.on && B && B.hud;
    if (!hud) { if (last) { g.clearRect(0, 0, 320, 240); last = null; } c.style.visibility = 'hidden'; return; }
    if (hud !== last) {
      last = hud; g.clearRect(0, 0, 320, 240);
      const h = 240 - hud.y, put = (px) => { const t = tmp || (tmp = document.createElement('canvas')); t.width = 320; t.height = h; t.getContext('2d').putImageData(new ImageData(px, 320, h), 0, 0); g.drawImage(t, 0, hud.y); };
      if (H.ammo) put(hud.a);
      put(hud.c);
    }
    // the PC: off = hidden (display none: the VR panel skips it, the sleeve watch still reads it)
    c.style.display = H.on ? '' : 'none';
    c.style.visibility = F ? F.style.visibility : '';
    if (F) for (const k of ['left', 'top', 'width', 'height']) if (c.style[k] !== F.style[k]) c.style[k] = F.style[k];
    const tf = `translate(${(H.x / 100 * innerWidth).toFixed(1)}px,${(H.y / 100 * innerHeight).toFixed(1)}px) scale(${(H.s / 100).toFixed(3)})`;
    if (c.style.transform !== tf) c.style.transform = tf;
  }
  requestAnimationFrame(tick);

  // F10 > HUD (settings.js reads SET_EXTRA at load; hidden inputs it draws as rows)
  (window.SET_EXTRA = window.SET_EXTRA || []).push(['HUD', [['hudOn', 'HUD'], ['hudAmmo', 'weapon and bullet boxes'], ['hudScale', 'HUD scale'], ['hudScaleReset', 'HUD scale back to 100 %'], ['hudX', 'HUD position left / right'], ['hudY', 'HUD position up / down'], ['hudReset', 'HUD back to the game\'s']]]);
  addEventListener('DOMContentLoaded', () => {
    const box = document.createElement('div'); box.style.display = 'none';
    const chk = (id, key, tip) => { const e = document.createElement('input'); e.type = 'checkbox'; e.id = id; e.checked = !!H[key]; e.title = tip; e.onchange = () => { H[key] = e.checked; save(); }; return e; };
    const rng = (id, key, min, max, step, def, fmt, tip) => {
      const e = document.createElement('input'); e.type = 'range'; e.id = id; e.min = min; e.max = max; e.step = step; e.defaultValue = def; e.value = H[key]; e.title = tip;
      if (fmt) e.dataset.fmt = fmt;
      e.oninput = e.onchange = () => { H[key] = +e.value; save(); };
      return e;
    };
    const rs = document.createElement('button'); rs.id = 'hudReset'; rs.textContent = 'reset'; rs.title = 'HUD on, all boxes, 100 %, in the game\'s place';
    const rsS = document.createElement('button'); rsS.id = 'hudScaleReset'; rsS.textContent = 'reset'; rsS.title = 'HUD scale back to 100 %; position and boxes stay';
    rsS.onclick = () => { H.s = DEF.s; save(); document.getElementById('hudScale').value = H.s; rsS.dataset.v = 'done'; document.dispatchEvent(new Event('settingsRefresh')); };
    const els = [
      chk('hudOn', 'on', 'NOT the game: the HUD (WEAPON, BULLET, CONDITION) on the PC. In VR CONDITION stays on the sleeve.'),
      chk('hudAmmo', 'ammo', 'NOT the game: off = the WEAPON and BULLET boxes hidden, CONDITION alone'),
      rng('hudScale', 's', 50, 200, 5, 100, '', 'NOT the game: the HUD\'s size, about its bottom middle'),
      rsS,
      rng('hudX', 'x', -50, 50, 1, 0, 'signed', 'NOT the game: the HUD moved left (-) or right (+), in % of the window'),
      rng('hudY', 'y', -50, 50, 1, 0, 'signed', 'NOT the game: the HUD moved up (-) or down (+), in % of the window'),
      rs];
    rs.onclick = () => {
      Object.assign(H, DEF); save();
      for (const [id, k] of [['hudOn', 'on'], ['hudAmmo', 'ammo']]) document.getElementById(id).checked = H[k];
      for (const [id, k] of [['hudScale', 's'], ['hudX', 'x'], ['hudY', 'y']]) document.getElementById(id).value = H[k];
      rs.dataset.v = 'done'; document.dispatchEvent(new Event('settingsRefresh'));
    };
    box.append(...els); document.body.appendChild(box);
  });
})();
