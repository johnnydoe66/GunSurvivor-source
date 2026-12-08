// NOT THE GAME: VR mode in the personal build (user 2026-10-22: "borrow VR mode from the VR branch ... the mechanics and
// control, not the content ... this version, but with the VR mode, the extra mode"). The VR fork's own code (xr.js
// headset loop and controls, xrhands.js hands, bodycam.js barrel aiming, vrbody.js the gun in the hand) runs on this
// game unchanged except where it met the app (GS_APP branches there); vr/apply_vr.py puts it into the personal build.
// Here: the "play in VR" entries (start screen, F10 Game group), the start of the game from inside the session, and
// the way back to the flat game when the session ends (barrel aiming off, the enhanced lighting as it was).
(function () {
  const VA = {ok: null, why: '', light: null};
  window.VA = VA;

  // a message where the player can see it: the start screen's line and the game's info line
  function say(t) {
    const d = document.getElementById('appStartVr'); if (d) d.textContent = t;
    if (typeof gvmInfo === 'function') gvmInfo(t);
  }
  // xr.js writes its state into XR.btn.textContent ('VR failed: ...', 'In VR', 'Enter VR')
  function btnProxy() {
    let t = '';
    return {get textContent() { return t; }, set textContent(v) { t = v; if (/failed/.test(v)) say(v); }};
  }

  async function enter() {
    if (typeof xrEnter !== 'function') return;
    // asked again on every click: the answer from page load goes stale when Link / SteamVR starts after the game
    if (!VA.ok && navigator.xr) {
      const ok = await navigator.xr.isSessionSupported('immersive-vr').catch(() => false);
      if (ok) window.vrAppReady(); else VA.why = 'VR: no headset found (start Quest Link / Air Link or SteamVR, put the headset on, then click again)';
    }
    if (!VA.ok && navigator.xr && typeof xrEnter === 'function') {
      say('VR: the browser did not see a headset - trying anyway...'); VA.ok = null; if (typeof XR !== 'undefined') XR.btn = btnProxy();
    } else if (!VA.ok) { say(VA.why || 'VR: no headset found'); return; }
    const l = document.getElementById('envLight'); VA.light = l ? l.checked : null;   // xrStartGame turns it off
    if (window.SM && SM.open && window.smClose) smClose();
    // one request at a time: WebXR refuses a second while the first still waits for the headset (user 2026-11-25:
    // 'There is already an active, immersive XRSession' after a second click while Link was not up yet)
    if (VA.pending) { say('VR: still waiting for the headset - put it on, open Quest Link (or start SteamVR); restart the game if nothing comes'); return; }
    VA.pending = true; say('VR: starting - put the headset on');
    Promise.resolve(xrEnter()).finally(() => { VA.pending = false; });   // inside the click / Enter: WebXR needs the gesture
  }
  window.vrAppEnter = enter;

  // xr.js, when the session ends: the flat game again
  window.vrAppEnd = function () {
    const set = (id, on) => { const c = document.getElementById(id); if (c && c.checked !== on) { c.checked = on; c.dispatchEvent(new Event('change', {bubbles: true})); } };
    set('bodycam', false);
    if (VA.light !== null) set('envLight', VA.light);
    say('VR ended');
    backArm();
  };

  // Back into VR after Alt+Tab (user 2026-12-08: "people complain the game doesn't automatically return to vr if alt
  // tabbed or switched windows"): a session that ended while the game window was in the background (or within 2 s of
  // it losing focus) is the window switch, not the player leaving VR (headset off / its menu end it with the window in
  // front, and stay ended). When the window is in front again the launcher presses F24 in it (POST /app/xrkick: no
  // window is pulled forward, it is already in front), the real key press WebXR's requestSession wants; without the
  // launcher, or if that press does not come, the player's next click or key in the window goes back into VR.
  const BK = {blurT: 0, armed: false, tries: 0, triesT: 0, kickT: 0};
  const backOn = () => { const c = document.getElementById('xrBackAuto'); return c ? c.checked : true; };
  addEventListener('blur', () => { BK.blurT = performance.now(); }, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) BK.blurT = performance.now(); else backKick(); });
  addEventListener('focus', () => backKick(), true);
  function backArm() {
    const away = document.hidden || !document.hasFocus() || performance.now() - BK.blurT < 2000;
    if (!away || !backOn()) return;
    const t = performance.now();
    if (t - BK.triesT > 60000) { BK.tries = 0; BK.triesT = t; }
    if (++BK.tries > 5) { say('VR ended - click VR to go back in'); return; }   // the headset keeps refusing: stop asking
    BK.armed = true;
    say('VR paused - back into VR when the game window is in front again');
    console.log('[xr] session ended with the window in the background: back into VR on return');
    if (!document.hidden && document.hasFocus()) setTimeout(backKick, 500);   // already back (a short switch)
  }
  function backGo(why) {
    if (!BK.armed || !backOn() || (typeof XR !== 'undefined' && XR.on)) { BK.armed = false; return; }
    BK.armed = false; console.log('[xr] back into VR (' + why + ')');
    enter();
  }
  function backKick() {
    if (!BK.armed || document.hidden || !document.hasFocus()) return;
    const t = performance.now(); if (t - BK.kickT < 1500) return; BK.kickT = t;
    say('Going back into VR - put the headset on');
    fetch('/app/xrkick', {method: 'POST'}).then(r => r.ok ? r.json() : {ok: false}).then(j => {
      if (!j.ok && BK.armed) say('VR paused - click the game window to go back into VR');
    }).catch(() => { if (BK.armed) say('VR paused - click the game window to go back into VR'); });
  }
  addEventListener('keydown', e => {            // the launcher's F24, or any key the player presses: a gesture
    if (!BK.armed) return;
    if (e.code === 'F24') { e.preventDefault(); e.stopImmediatePropagation(); }
    backGo(e.code === 'F24' ? 'launcher key' : 'key ' + e.code);
  }, true);
  addEventListener('pointerdown', () => { if (BK.armed) backGo('click'); }, true);

  // readHide (VR fork v4, apply_vr.py's worker hook): the reader's document model off its text pages, only while the
  // headset runs; sent again to every new game worker
  const RH = {w: null, on: null};
  setInterval(() => {
    const w = typeof GVM !== 'undefined' && GVM.worker ? GVM.worker : null;
    const on = typeof XR !== 'undefined' && !!XR.on;
    if (!w || (w === RH.w && on === RH.on)) return;
    try { w.postMessage({type: 'readHide', on}); RH.w = w; RH.on = on; } catch (e) {}
  }, 500);

  // xr.js, once it knows immersive VR exists (it no longer adds its own floating button in the app)
  window.vrAppReady = function () { VA.ok = true; if (typeof XR !== 'undefined') XR.btn = btnProxy(); };
  if (!navigator.xr) { VA.ok = false; VA.why = 'VR: this browser has no WebXR'; }
  else navigator.xr.isSessionSupported('immersive-vr').then(ok => {
    if (!ok) { VA.ok = false; VA.why = 'VR: no headset found (start Quest Link / Air Link or SteamVR, then reopen the game)'; }
  }, () => { VA.ok = false; VA.why = 'VR: WebXR not available'; });

  // F10, group Game: "play in VR"
  if (window.SET_EXTRA && SET_EXTRA[0]) SET_EXTRA[0][1].splice(1, 0, ['vrEnterB', 'play in VR (headset)'], ['xrHandsOn', 'VR: tracked hands (Edge asks once on the PC screen)'], ['xrBackAuto', 'VR: back into VR after Alt+Tab / a window switch'], ['xrSleeve', 'VR: hands stay on the sleeves (the arms stretch to reach)']);
  // the start screen: two buttons, "play" (the flat game: the screen's own click) and "play in VR", the VR one below the
  // help text, away from the middle where the player clicks to start (user 2026-10-22: a click there did not start the game)
  window.appStartHook = function (d) {
    const css = 'padding:10px 28px;border:1px solid #c22;color:#eee;font-size:18px;cursor:pointer;background:rgba(160,20,20,.25)';
    const p = document.createElement('div'); p.textContent = 'play'; p.style.cssText = 'margin-top:18px;' + css;
    d.insertBefore(p, d.querySelector('small'));                    // the click goes on to the screen's own start
    const b = document.createElement('div');
    b.textContent = 'play in VR'; b.style.cssText = 'margin-top:28px;' + css.replace('rgba(160,20,20,.25)', 'transparent');
    b.addEventListener('click', e => { e.stopPropagation(); enter(); });
    const m = document.createElement('div'); m.id = 'appStartVr'; m.style.cssText = 'margin-top:8px;font-size:14px;color:#c99;min-height:1.2em';
    m.addEventListener('click', e => e.stopPropagation());
    d.appendChild(b); d.appendChild(m);
  };
  addEventListener('DOMContentLoaded', () => {
    const box = document.createElement('div'); box.style.display = 'none';
    box.innerHTML = '<label title="NOT the game: plays in a PC VR headset (Quest over Link / Air Link, or SteamVR) - head look, ' +
      'controllers or tracked hands, the gun in your hand aims where its barrel points. Take the headset off or press its ' +
      'menu to come back."><button id="vrEnterB"></button></label>' +
      '<input type="checkbox" id="bodycam">' +
      '<label title="NOT the game: VR with tracked hands as well as controllers. Edge asks for permission once, on the PC screen ' +
      '(take the headset off and click Allow); while that question is open the headset waits."><input type="checkbox" id="xrHandsOn"> VR: tracked hands</label>' +
      '<label title="NOT the game: when Alt+Tab or another window ends the headset session, the game goes back into VR as soon as its window is in front again."><input type="checkbox" id="xrBackAuto"> VR: back into VR after Alt+Tab</label>' +
      '<label title="NOT the game: the arms lengthen as far as the hands reach, so a hand never leaves its sleeve. Off: the arm stops at 1.12 x its length and a far hand floats off the cuff."><input type="checkbox" id="xrSleeve"> VR: hands stay on the sleeves</label>';      // vrbody.js / bodycam.js read it: on only while in VR
    document.body.appendChild(box);
    document.getElementById('vrEnterB').onclick = enter;
    const hb = document.getElementById('xrHandsOn');
    try { hb.checked = localStorage.getItem('xrHandsOn') === '1'; } catch (e) {}
    hb.addEventListener('change', () => { try { localStorage.setItem('xrHandsOn', hb.checked ? '1' : '0'); } catch (e) {} });
    const ba = document.getElementById('xrBackAuto');
    try { ba.checked = localStorage.getItem('xrBackAuto') !== '0'; } catch (e) { ba.checked = true; }
    ba.addEventListener('change', () => { try { localStorage.setItem('xrBackAuto', ba.checked ? '1' : '0'); } catch (e) {} });
    const sl = document.getElementById('xrSleeve'), slApply = () => { if (typeof XR !== 'undefined' && XR.cfg) XR.cfg.sleeve = sl.checked; };
    try { sl.checked = localStorage.getItem('gsVr_sleeve') !== '0'; } catch (e) { sl.checked = true; }
    sl.addEventListener('change', () => { try { localStorage.setItem('gsVr_sleeve', sl.checked ? '1' : '0'); } catch (e) {} slApply(); });
    slApply();
  });
})();
