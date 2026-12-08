// Esc-safe mouse re-lock after a menu closes (user 2026-11-29: "Esc doesn't immediately toggle F10 menu off, takes two
// presses to get back into the game"; the first press closed F10 and it came straight back). A pointer lock requested
// from the Esc keydown is taken while Esc is still down and the browser drops it again (Chromium's unlock key); in play a
// lost lock reads as Esc and opens F10 (app.js). So while Esc is held the lock waits for its release plus RELOCK_MS.
// The menus (settings.js, cheats.js, levelsel.js, appsave.js) call appRelock(); window.APP_RELOCK = false: at once, as before.
// Loads before every menu script so its key listeners see Esc first.
(function () {
  const RELOCK_MS = 50;
  let escDown = false, want = false;
  const menuOpen = () => (window.SM && SM.open) || (window.LV && LV.open) || (window.CH && window.CH.open) || (window.SV && SV.open) || (window.MC && MC.open);
  function go() {
    if (typeof fps === 'undefined' || !fps.on || menuOpen() || document.pointerLockElement) return;
    try { renderer.domElement.requestPointerLock(); } catch (e) {}
  }
  addEventListener('keydown', e => { if (e.code === 'Escape') escDown = true; }, true);
  addEventListener('keyup', e => { if (e.code !== 'Escape') return; escDown = false; if (want) { want = false; setTimeout(go, RELOCK_MS); } }, true);
  addEventListener('blur', () => { escDown = false; want = false; });
  window.appRelock = function () { if (escDown && window.APP_RELOCK !== false) want = true; else go(); };
})();
