// Gun Survivor app shell (GunSurvivor-App, play.html only; the viewer's index.html never loads it).
// The page is the viewer with its interface hidden: game mode only, started from the title screen (fpsTitle), and
// every option in the F10 menu (settings.js, which drives the hidden side-panel controls). Loaded before fps.js so its
// listeners run first:
//   Esc / losing the mouse lock   opens the F10 menu (paused) instead of leaving game mode
//   G, H                          viewer keys (leave game, show UI): swallowed
//   0 / F2, F10 > Level select    the level select (levelsel.js; user 2026-11-22 "add level select menu to final build")
//   the game stopping             (worker error, or anything that leaves game mode) shows the start screen again
//   F9 on the start screen        the load menu (savemenu.js); a loaded save starts the game from it
// The F10 menu gets two rows at the end: restart from the title, quit (POST /app/quit: the launcher closes the window).
(function () {
  window.GS_APP = 1;
  // shared-build defaults (user rule: RE2 beta animations are not this game's data and stay out of the app)
  try { localStorage.setItem('re2Crawl', '0'); } catch (e) {}
  // sound defaults (user 2026-11-01: "keep enhanced audio mix and steam audio off by default, leave only level loudness
  // fix in"): enhanced mix (gvmMix) and Steam Audio (gvmSa) off, level audio (sndLevel) on. Written once per profile
  // (marker appSndDef1) so values saved by earlier runs, when Steam Audio was on by default, give way to the new
  // defaults; after that the player's F10 choices are kept as before. Before gamevm.js reads them (app.js loads first).
  try {
    if (localStorage.getItem('appSndDef1') !== '1') {
      localStorage.setItem('gvmMix', '0'); localStorage.setItem('gvmSa', '0'); localStorage.setItem('sndLevel', '1');
      localStorage.setItem('appSndDef1', '1');
    }
  } catch (e) {}
  const css = document.createElement('style');
  css.textContent = '#ui,#ribbon,#uiShow,#evlog,#mapPanel,#uvPanel{display:none!important}' +
    '#appStart{position:fixed;inset:0;z-index:90;display:flex;flex-direction:column;align-items:center;justify-content:center;' +
    'background:#000;color:#ddd;font:20px system-ui,sans-serif;cursor:pointer;user-select:none}' +
    '#appStart b{font-size:34px;color:#c22;letter-spacing:2px;margin-bottom:18px}#appStart small{margin-top:26px;color:#888;font-size:14px;line-height:1.7;text-align:center}' +
    '#appStart.err i{display:block;color:#e88;font-size:14px;margin-top:10px;font-style:normal}';
  document.head.appendChild(css);
  // MS Mincho (the EU pages' face; HD reader, HD item menu, gvmmsg) from the folder when the build carries it (the
  // personal build only: Microsoft's font is not redistributable), so it works on a PC that does not have it installed.
  // Missing file: the load rejects and the canvas falls back to an installed MS Mincho / SimSun / serif as before.
  try {
    for (const w of ['normal', 'bold'])
      new FontFace('MS Mincho', 'url(models/fonts/MSMINCHO.TTF)', {weight: w}).load().then(f => document.fonts.add(f), () => {});
  } catch (e) {}

  let wanted = false;   // the player started the game; anything that stops it brings the start screen back
  function startScreen(err) {
    let d = document.getElementById('appStart');
    if (!d) {
      d = document.createElement('div'); d.id = 'appStart';
      // the styled start screen (startvid.js .sv) starts only from its buttons (user 2026-12-08: "make the clicking on
      // background to continue from where you left disabled, make a button to continue instead"); the plain one still on any click
      d.addEventListener('click', e => { if (d.classList.contains('sv') && !(e.target.closest && e.target.closest('#svPc'))) return; go(); });
      document.body.appendChild(d);
    }
    d.className = err ? 'err' : '';
    d.innerHTML = '<b>BIOHAZARD GUN SURVIVOR</b>click to start, or F9 to load a saved game' + (err ? '<i>' + String(err).replace(/</g, '&lt;') + '</i>' : '') +
      '<small>mouse aim, W/S/A/D move, left click fire, E action, Tab items, P pause<br>F10 options (Esc too), F6 save state, F9 load state, F4 memory cards, 2 level select, 3 cheats, 0 PSX picture, 8 record</small>';
    if (window.appStartHook) appStartHook(d);
    if (window.appStartHook2) appStartHook2(d);   // appsave.js: continue from the exit save   // vr/web/vrapp.js (personal build): the "play in VR" choice
    d.style.display = 'flex';
  }
  // #appCover (play.html, stage_web.py): black over the page from its first paint until the game has drawn a frame, so
  // the viewer's own scene (its startup model, the church) never shows between the start screen and the Capcom logo
  function cover() {
    const c = document.getElementById('appCover'); if (!c) return;
    c.style.display = 'block';
    let n = 0;
    const t = () => {
      if (c.style.display === 'none') return;
      const up = typeof fps !== 'undefined' && fps.on && typeof GVM !== 'undefined' && GVM.on && GVM.frames > 0 && !GVM.loading;
      if (up && ++n > 2) { c.style.display = 'none'; return; }
      if (!up) n = 0;
      requestAnimationFrame(t);
    };
    requestAnimationFrame(t);
  }
  function go() {
    const d = document.getElementById('appStart'); if (d) d.style.display = 'none';
    wanted = true;
    cover();
    window.fpsTitle();   // inside the click: the pointer lock needs the gesture
  }
  // quit: the exit save first (appsave.js gsQuit: the worker writes it, at most 5 s), then POST /app/quit
  function quitRaw() { fetch('/app/quit', {method: 'POST'}).catch(() => {}); setTimeout(() => window.close(), 300); }
  function quit() { if (typeof window.gsQuit === 'function') window.gsQuit(quitRaw); else quitRaw(); }
  window.appQuit = quit;
  window.appStartGame = go;   // xr.js (personal build's VR mode) starts the game from inside the headset session
  window.appRestart = () => { if (window.SM && SM.open) smClose(); go(); };

  // Double Esc = quit (user 2026-11-02: "also make double Esc press a quit"): a second Esc press within ESC2_MS (400 ms)
  // of one made while no menu was open quits like F10 > quit (POST /app/quit: launcher and Edge close); neither the game
  // nor a menu sees that second press (key down and up eaten here, before every other listener). The first press does what
  // it always did (opens F10, paused); the window closes over it. A press made inside F10 or F6/F9 never arms it, so
  // backing out of F10 with Esc Esc stays safe; every game screen counts (title, LOAD, save, play, aiming: user 2026-11-02
  // "double Esc must quit from everywhere in the game"), the level list and cheats included. Held Esc (leave full screen) only repeats, and
  // repeats do not count. Esc while the mouse is locked reaches the page only as the lost lock: that counts as the first
  // press when the window still has focus (Alt+Tab does not). The pad is not involved.
  const ESC2_MS = 400;
  let escAt = -1e9, escEat = false, escLost = -1e9;
  const escMenu = () => (window.SM && SM.open) || (window.SV && SV.open) || (window.MC && MC.open);
  addEventListener('keydown', e => {
    if (e.code !== 'Escape') return;
    if (escEat) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (e.repeat) return;
    const now = performance.now();
    if (now - escLost < 40) { e.preventDefault(); e.stopImmediatePropagation(); return; }   // the lost lock's own press
    if (now - escAt < ESC2_MS) { e.preventDefault(); e.stopImmediatePropagation(); escAt = -1e9; escEat = true; quit(); return; }
    escAt = escMenu() ? -1e9 : now;
  }, true);
  addEventListener('keyup', e => { if (e.code === 'Escape' && escEat) { escEat = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  addEventListener('pointerlockchange', () => {   // window capture: before app.js's own document listener opens F10
    if (!document.pointerLockElement && document.hasFocus() && !escMenu()) escAt = escLost = performance.now();
  }, true);

  // Esc arrives as a lost lock (the browser keeps the key while locked); without a lock it is a key. Both open F10.
  document.addEventListener('pointerlockchange', e => {
    // In a VR session a lost lock is never Esc: entering VR drops the lock the start click took, and that opened F10
    // unseen in the headset, so the game sat paused at frame 10 (Quest v7, 2026-12-03). Stopped here, before fps.js
    // would leave game mode on it.
    if (!document.pointerLockElement && typeof XR !== 'undefined' && XR.on) { e.stopImmediatePropagation(); return; }
    if (document.pointerLockElement || !wanted || (window.SM && SM.open) || (window.LV && LV.open) || (window.SV && SV.open) || (window.MC && MC.open) || (window.CH && window.CH.open)) return;
    if (typeof fps === 'undefined' || !fps.on) return;
    e.stopImmediatePropagation();
    if (window.smOpen) smOpen();
  });
  // No browser shortcuts in the game window (user 2026-10-23: "F5 refreshes the browser, man. Make sure the keys don't use
  // the browser shortcuts"): reload, find, print, save page, history, downloads, zoom, back/forward, caret browsing and
  // the like do nothing here. Only the browser's default action is cancelled; the game's own handlers still see the key.
  // F11 (full screen) stays. Ctrl+W / Ctrl+N / Ctrl+T are not cancellable from a page in Edge.
  const BROWSER_F = new Set(['F1', 'F3', 'F5', 'F7', 'F12', 'BrowserBack', 'BrowserForward', 'BrowserRefresh', 'BrowserSearch',
                             'BrowserHome', 'BrowserFavorites']);
  const BROWSER_CTRL = new Set(['KeyR', 'KeyF', 'KeyG', 'KeyP', 'KeyS', 'KeyO', 'KeyU', 'KeyH', 'KeyJ', 'KeyD', 'KeyE', 'KeyK', 'KeyL',
                                'KeyW', 'KeyN', 'KeyT', 'KeyI', 'KeyM', 'KeyB', 'KeyA', 'KeyC', 'KeyV', 'KeyX', 'KeyZ', 'KeyY',
                                'Equal', 'Minus', 'Digit0', 'NumpadAdd', 'NumpadSubtract', 'Numpad0', 'F5', 'Tab', 'PageUp', 'PageDown']);
  addEventListener('keydown', e => {
    // text fields (F10 menu, editors) keep select-all / copy / paste / cut / undo
    const t = e.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) &&
      (e.ctrlKey || e.metaKey) && /^Key[ACVXZY]$/.test(e.code);
    if (typing) return;
    if (BROWSER_F.has(e.code) || ((e.ctrlKey || e.metaKey) && BROWSER_CTRL.has(e.code)) ||
        (e.altKey && (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'Home'))) e.preventDefault();
  }, true);
  addEventListener('wheel', e => { if (e.ctrlKey) e.preventDefault(); }, {passive: false, capture: true});   // Ctrl+wheel zoom
  // P = the game's own pause (user 2026-11-01: "Pressing P should bring game's pause"): the pad's START, which the game
  // reads in play to open its pause screen (the CONPAU item / status menu, 8007A484 on the press). Fed as the Tab key's
  // START (gvmworker.js fpsButtons: held while P is down, and a tap shorter than a game frame still counts once), so the
  // game decides what Start does where it is pressed. The viewer's own PAUSED overlay stays on Pause/Break (gamevm.js);
  // this listener runs first (app.js loads before gamevm.js) and keeps P from it. Read by e.code (no Ctrl/Alt: Ctrl+P
  // is cancelled above as a browser shortcut and never reaches the game).
  let padStartP = false;
  const menuOpen = () => (window.SM && SM.open) || (window.LV && LV.open) || (window.SV && SV.open) || (window.MC && MC.open) || (window.CH && window.CH.open) ||
    (typeof OTS !== 'undefined' && OTS.PL && OTS.PL.on) || (typeof GVM_PAUSE !== 'undefined' && GVM_PAUSE.on);
  addEventListener('keydown', e => {
    if (e.code !== 'KeyP' || e.ctrlKey || e.altKey || e.metaKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName)) return;
    if (typeof fps === 'undefined' || !fps.on || typeof GVM === 'undefined' || !GVM.on || menuOpen()) return;
    e.stopImmediatePropagation(); e.preventDefault();
    if (e.repeat) return;
    padStartP = true; fps.keys.add('tab'); fps.taps.tab = (fps.taps.tab || 0) + 1; fpsSend();
  }, true);
  addEventListener('keyup', e => {
    if (e.code !== 'KeyP' || !padStartP) return;
    padStartP = false; e.stopImmediatePropagation();
    if (typeof fps !== 'undefined') { fps.keys.delete('tab'); if (fps.on) fpsSend(); }
  }, true);
  addEventListener('blur', () => { padStartP = false; });
  // Space = confirm on the title's LOAD screen (user 2026-11-02: "Add for that Yes/No loading screen spacebar support as
  // confirming button"): one 'space' tap per press; gvmworker.js titleOptLoad presses the game's confirm bit (after the
  // button-config remap) on whatever is highlighted. Space means nothing else there; elsewhere it is left alone.
  addEventListener('keydown', e => {
    if (e.code !== 'Space' || e.ctrlKey || e.altKey || e.metaKey || menuOpen()) return;
    const B = typeof GVM !== 'undefined' && GVM.on && (GVM.P || GVM.B);
    if (!B || typeof fps === 'undefined' || !fps.on || B.title !== 2 || B.tst !== 0xF) return;
    e.stopImmediatePropagation(); e.preventDefault();
    if (!e.repeat) { fps.taps.space = (fps.taps.space || 0) + 1; fpsSend(); }
  }, true);
  addEventListener('keydown', e => {
    const k = e.code;
    if (typeof OTS !== 'undefined' && OTS.PL) { if (OTS.PL.on) { if (otsPlaceKey(e)) e.stopImmediatePropagation(); return; } if (k === 'KeyG' && typeof fps !== 'undefined' && fps.on) return; }   // ots.js
    if (k === 'KeyG' || k === 'KeyH') { e.stopImmediatePropagation(); e.preventDefault(); return; }
    if (k === 'Escape' && !(window.SM && SM.open) && !(window.LV && LV.open) && !(window.SV && SV.open) && !(window.MC && MC.open) && !(window.CH && window.CH.open)) {
      e.stopImmediatePropagation(); e.preventDefault();
      if (wanted && window.smOpen) smOpen();
    }
  }, true);

  // the game stopped by itself (worker error) or never came up: back to the start screen with the reason
  setInterval(() => {
    if (!wanted || typeof GVM === 'undefined' || GVM.on) return;
    const info = document.getElementById('gvmInfo'), t = info ? info.textContent : '';
    if (/^(loading|starting)/.test(t)) return;
    if (/stopped|failed/.test(t)) { wanted = false; startScreen(t); }
  }, 1000);

  // Screen mode and resolution (user 2026-11-02: "Alt + Enter for Fullscreen toggle", "always start the build in borderless
  // window mode", resolution arrows "720p to 4K", then "add screen mode: windowed, borderless, fullscreen"). F10 > Picture:
  // "screen mode" (hidden select #appScreen) and "resolution" (the viewer's #viewRes render resolution, its sizes replaced
  // by 720p..4K here); both step with the title menu's green arrows and wrap at both ends (settings.js data-wrap).
  // The window part is the launcher's (app/screen.c, GET/POST /app/screen; saved in data\screen.txt, read at start):
  //   windowed    a framed window whose picture area is the resolution (made smaller to fit the screen, same shape)
  //   borderless  the browser's own frameless window over the whole monitor (Chromium's F11 state); the default
  //   fullscreen  the page's Fullscreen API with Esc kept by keyboard lock (hold Esc to leave); the window under it stays
  //               in the last other mode, so leaving returns there. It needs a click or key: at start (and after a pad
  //               change) it is entered on the next click / key, e.g. the start screen's click.
  // Resolution = the render resolution in every mode (black bars where its shape differs from the window); in windowed
  // mode it also sizes the window. Alt+Enter: fullscreen <-> the last other mode; the Enter never reaches the game.
  const RES = [['1280x720', '1280 × 720 · 720p'], ['1600x900', '1600 × 900'], ['1920x1080', '1920 × 1080 · 1080p'],
               ['2560x1440', '2560 × 1440 · 1440p'], ['3200x1800', '3200 × 1800'], ['3840x2160', '3840 × 2160 · 4K']];
  const SCR = {mode: 'borderless', last: 'borderless', fix: 0, sel: null, reply: null};
  window.APP_SCR = SCR;
  const resWH = () => { const s = document.getElementById('viewRes'), m = s && /^(\d+)x(\d+)$/.exec(s.value); return m ? [+m[1], +m[2]] : [0, 0]; };
  function scrPost(mode) {
    const [w, h] = resWH(), d = devicePixelRatio || 1;
    // the page's own size in device pixels: the launcher takes window size minus this as the frame + caption
    const q = 'mode=' + mode + '&last=' + SCR.last + '&w=' + w + '&h=' + h + (document.fullscreenElement ? '' : '&pw=' + Math.round(innerWidth * d) + '&ph=' + Math.round(innerHeight * d));
    return fetch('/app/screen?' + q, {method: 'POST'}).then(r => r.json()).then(j => (SCR.reply = j), () => null);
  }
  // windowed: the launcher sized the window from an estimated frame; check the page size and correct it (twice at most)
  function scrCheck(j) {
    if (!j || !j.cw) return;
    setTimeout(() => {
      const d = devicePixelRatio || 1;
      if (SCR.mode !== 'windowed' || document.fullscreenElement || SCR.fix >= 2) return;
      if (Math.abs(innerWidth * d - j.cw) > 1 || Math.abs(innerHeight * d - j.ch) > 1) { SCR.fix++; scrPost('windowed').then(scrCheck); }
    }, 500);
  }
  function scrFsEnter() {
    if (document.fullscreenElement) return;
    try {
      document.documentElement.requestFullscreen({navigationUI: 'hide'})
        .then(() => { try { if (navigator.keyboard) navigator.keyboard.lock(['Escape']); } catch (e) {} }, () => {});
    } catch (e) {}
  }
  function scrSet(mode, gesture) {   // gesture: inside a click or key, which the Fullscreen API needs
    if (mode === SCR.mode && (mode !== 'fullscreen' || document.fullscreenElement)) return;
    if (SCR.mode !== 'fullscreen' && mode === 'fullscreen') SCR.last = SCR.mode;
    if (mode !== 'fullscreen') SCR.last = mode;
    SCR.mode = mode; SCR.fix = 0;
    if (SCR.sel) SCR.sel.value = mode;
    if (window.smDraw) smDraw();
    if (mode === 'fullscreen') { if (gesture) scrFsEnter(); scrPost('fullscreen'); return; }
    const apply = () => scrPost(mode).then(scrCheck);
    if (document.fullscreenElement) document.exitFullscreen().then(() => setTimeout(apply, 150), apply);
    else apply();
  }
  window.appScreen = scrSet;
  // left by holding Esc (or any way but ours): back to the other mode, and the row shows it
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && SCR.mode === 'fullscreen') scrSet(SCR.last, false); });
  // fullscreen chosen without a gesture (the saved mode at start, a pad change): the next click or key enters it
  const scrArm = e => { if (SCR.mode === 'fullscreen' && !document.fullscreenElement && e.key !== 'Escape' && !e.altKey) scrFsEnter(); };
  addEventListener('pointerdown', scrArm, true);
  addEventListener('keydown', scrArm, true);
  let scrEat = false;
  addEventListener('keydown', e => {
    if (!e.altKey || (e.code !== 'Enter' && e.code !== 'NumpadEnter')) return;
    e.preventDefault(); e.stopImmediatePropagation(); scrEat = true;
    if (!e.repeat) scrSet(SCR.mode === 'fullscreen' || document.fullscreenElement ? SCR.last : 'fullscreen', true);
  }, true);
  addEventListener('keyup', e => {
    if (scrEat && (e.code === 'Enter' || e.code === 'NumpadEnter')) { scrEat = false; e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  addEventListener('DOMContentLoaded', () => {   // before viewer.js's own (app.js loads first), which then restores viewRes
    const s = document.getElementById('viewRes');
    if (s) {
      let v = null; try { v = localStorage.getItem('viewRes'); } catch (e) {}
      if (!RES.some(r => r[0] === v)) {   // default: the largest size within the screen's own pixels (1080p on a 1080p screen)
        const d = devicePixelRatio || 1, sw = screen.width * d + 1, sh = screen.height * d + 1;
        v = (RES.filter(r => { const [w, h] = r[0].split('x'); return +w <= sw && +h <= sh; }).pop() || RES[0])[0];
        try { localStorage.setItem('viewRes', v); } catch (e) {}
      }
      s.innerHTML = RES.map(r => '<option value="' + r[0] + '">' + r[1] + '</option>').join('');
      s.value = v; s.dataset.wrap = '1';
      const l = s.closest('label');
      if (l) l.title = 'NOT THE GAME: the resolution the 3D picture is drawn at, 720p to 4K (past 4K it goes round to 720p, and back). ' +
        'Borderless and fullscreen: the picture fills the screen at this resolution, with black bars where its shape differs from the screen\'s. ' +
        'Windowed: it is also the size of the window\'s picture area, made smaller to fit the screen when larger (still drawn at this resolution). Higher costs speed.';
      s.addEventListener('change', () => { if (SCR.mode === 'windowed') { SCR.fix = 0; scrPost('windowed').then(scrCheck); } });
    }
    const box = document.createElement('div'); box.style.display = 'none';
    box.innerHTML = '<label title="Windowed: a normal window with a frame, its picture area the resolution below. Borderless (default): a window with no frame covering the whole monitor. ' +
      'Fullscreen: the browser\'s real full screen; hold Esc to leave it. Alt+Enter switches between fullscreen and the last of the other two. The game starts in the mode chosen here.">' +
      '<select id="appScreen"><option value="windowed">windowed</option><option value="borderless">borderless</option><option value="fullscreen">fullscreen</option></select></label>';
    document.body.appendChild(box);
    SCR.sel = document.getElementById('appScreen'); SCR.sel.dataset.wrap = '1'; SCR.sel.value = SCR.mode;
    SCR.sel.addEventListener('change', () => scrSet(SCR.sel.value, !!(navigator.userActivation && navigator.userActivation.isActive)));
    fetch('/app/screen').then(r => r.json()).then(j => {
      SCR.mode = j.mode; SCR.last = j.last; SCR.sel.value = j.mode; if (window.smDraw) smDraw();
      if (j.mode !== 'fullscreen') scrPost(j.mode).then(scrCheck);   // the window as saved (windowed: sized to the resolution)
    }).catch(() => {});
  });

  // VSync-off frame cap (user 2026-11-02: off = at most 2x the monitor's refresh; uncapped ~600 frames/s is what hung the
  // NVIDIA driver that day). Every page loop draws on requestAnimationFrame, so the cap wraps it: with vsync off the queued
  // callbacks run together, at most once per 1000/(2*hz) ms. A real frame that comes too early is not drawn: a timer runs
  // the callbacks when the time is up (asking for another real frame instead gave 56 fps: with nothing drawn Edge waits a
  // whole 60 Hz tick for the next one). hz = the game window's monitor (launcher, EnumDisplaySettings: GET /app/vsync "hz").
  // With vsync on the calls go straight through. window.GS_FRAMECAP: {hz, maxFps, drawn} for checks.
  (function () {
    const raw = window.requestAnimationFrame.bind(window), rawCancel = window.cancelAnimationFrame.bind(window);
    const BASE = 1e9, cap = window.GS_FRAMECAP = {hz: 0, maxFps: 0, drawn: 0};
    let minMs = 0, next = -1e9, q = new Map(), nid = 1, pend = 0, timer = 0;
    const run = t => {   // wall clock, not the rAF time: with the limit off Edge hands out frame times bunched closer than they ran
      const now = performance.now();
      next = Math.max(next + minMs, now + 0.75 * minMs);   // on average at most 2*hz; no catch-up bursts (a late frame lets
      // only the next one come up to a quarter early; measured: back-to-back frames 0.2-0.8 ms apart without this)
      if (!q.size) return;
      cap.drawn++;
      const cbs = q; q = new Map();
      for (const f of cbs.values()) { try { f(t); } catch (e) { setTimeout(() => { throw e; }); } }
    };
    const fire = () => { timer = 0; run(performance.now()); };
    const tick = t => {
      pend = 0; const w = next - performance.now();
      if (w > 0) { if (!timer) timer = setTimeout(fire, w); return; }
      run(t);
    };
    window.requestAnimationFrame = cb => {
      if (!minMs) return raw(cb);
      const id = BASE + nid++; q.set(id, cb);
      if (!pend && !timer) pend = raw(tick);
      return id;
    };
    window.cancelAnimationFrame = id => { if (id >= BASE) q.delete(id); else rawCancel(id); };
    window.gsFrameCap = (vsyncStart, hz) => {
      hz = hz > 1 ? hz : 60; cap.hz = hz;
      minMs = vsyncStart ? 0 : 1000 / (2 * hz); cap.maxFps = minMs ? 2 * hz : 0;
    };
  })();

  // VSync (user 2026-11-02 "add vsync ... to options"; F10 > Picture "VSync (restart)", hidden checkbox #appVsync). The page
  // draws on requestAnimationFrame, which a browser always ties to the monitor; the switch is Edge's own launch flags
  // (--disable-gpu-vsync --disable-frame-rate-limit), so the launcher keeps it (app/server.c, GET/POST /app/vsync, saved in
  // data\vsync.txt, read when it starts Edge): a change applies at the next start. The game itself stays at its 30 frames
  // a second (the VM's VBlank clock); off draws more in-between frames (motion smoothing, camera) and may tear.
  addEventListener('DOMContentLoaded', () => {
    const box = document.createElement('div'); box.style.display = 'none';
    box.innerHTML = '<label title="On (default): the picture is drawn in step with the monitor, no tearing. Off: drawn as fast as the PC can '
      + '(at most twice the monitor refresh rate; smoother camera and motion between the game\'s 30 frames a second, more GPU work, may tear). Applies at the next start of Gun Survivor.">'
      + '<input type="checkbox" id="appVsync" checked></label>';
    document.body.appendChild(box);
    const c = document.getElementById('appVsync');
    const show = j => { if (j) { c.checked = !!j.on; c.dataset.start = j.start; window.gsFrameCap(j.start !== 0, j.hz); } if (window.smDraw) smDraw(); };
    fetch('/app/vsync').then(r => r.json()).then(show).catch(() => {});
    c.addEventListener('change', () => fetch('/app/vsync?on=' + (c.checked ? 1 : 0), {method: 'POST'}).then(r => r.json()).then(show).catch(() => {}));
  });

  // the F10 menu: a first group with restart and quit (settings.js lists controls by id; these two are hidden buttons)
  window.SET_EXTRA = [['Game', [['appLvlB', 'level select (2)'], ['appRestartB', 'restart from the title screen'], ['appQuitB', 'quit']]]];
  addEventListener('DOMContentLoaded', () => {
    for (const id of ['re2Crawl', 'profOn']) { const c = document.getElementById(id); if (c) { const l = c.closest('label'); (l || c).remove(); } }
    const box = document.createElement('div'); box.style.display = 'none';
    box.innerHTML = '<label title="Every stage and room of the disc: pick one and the game starts there (also the title screen and your saves). 2 opens it at any time; Esc closes it."><button id="appLvlB"></button></label>' +
      '<label title="Stops the game and starts again from the Capcom logo and title screen."><button id="appRestartB"></button></label>' +
      '<label title="Closes Gun Survivor. The game is saved first (F9 lists it as AUTO (EXIT)), and the start screen offers to continue from it."><button id="appQuitB"></button></label>';
    document.body.appendChild(box);
    document.getElementById('appLvlB').onclick = () => { if (window.SM && SM.open) smClose(); if (window.lvlOpen) lvlOpen(); };
    document.getElementById('appRestartB').onclick = () => window.appRestart();
    document.getElementById('appQuitB').onclick = () => quit();
    // F9 on the start screen: loading a save (savemenu.js -> fpsState) starts the game from it, so it counts as started
    const fpsState0 = window.fpsState;
    if (typeof fpsState0 === 'function') window.fpsState = function (buf, what) {
      const d = document.getElementById('appStart'); if (d) d.style.display = 'none';
      wanted = true;
      cover();
      return fpsState0.apply(this, arguments);
    };
    // the level select (0 key): a room, a savestate row or the title row starts the game too, so it counts as started
    for (const n of ['fpsStage', 'fpsSave', 'fpsTitle']) {
      const f0 = window[n]; if (typeof f0 !== 'function') continue;
      window[n] = function () {
        const d = document.getElementById('appStart'); if (d) d.style.display = 'none';
        wanted = true;
        cover();
        return f0.apply(this, arguments);
      };
    }
    startScreen();
  });
})();
