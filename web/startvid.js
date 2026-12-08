// NOT THE GAME: the app's start screen (#appStart, app.js startScreen) on the looping menu video (user 2026-12-03:
// "put this as a start menu background, cover the press start button with solid rectangle button for PC version start
// and below should be VR mode start"; video LoopVideo/loop_x3_preview.mp4 -> startbg.mp4, 1280x720, muted, looped).
// The video carries the logo and a "PRESS START BUTTON" line (measured over all frames: x 183..590, y 433..456 in video
// pixels); the "play" button (vrapp.js appStartHook, the screen's own click) becomes a solid "PC VERSION START" rectangle
// laid exactly over that line, "play in VR" becomes "VR MODE START" below it. The video is drawn object-fit: cover, and
// the buttons follow the same cover transform on every resize. Title text and the "click to start" line are hidden (the
// video has the logo); help, continue and error lines move to the bottom. Loaded after vrapp.js / appsave.js or before:
// the hook is wrapped whenever it is assigned.
(function () {
  const VW = 1280, VH = 720;
  // the still picture (user 2026-12-07: "Use this picture as the launcher menu background", 2752x1536 Ark art, no logo) in place of
  // the menu video; '' = the video again. Same cover crop (object-position 25%): its aspect 1.79 is the video's 1.78, so the
  // buttons keep their place, on the dark smoke left of Ark.
  const BG_IMG = 'startbg.jpg';
  const PC = {x0: 166, y0: 419, x1: 607, y1: 470};          // the text box 183..590 x 433..456 plus a margin
  const GAP = 18;                                            // video pixels between the two buttons
  // narrower than 16:9 the crop keeps the logo side (object-position 25%), the same 0.25 below
  const css = document.createElement('style');
  css.textContent =
    '#appStart.sv{background:#000;justify-content:flex-end;padding-bottom:1.5vh;box-sizing:border-box;overflow:hidden}' +
    '#appStart.sv>.svBg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:25% 50%;z-index:-1;pointer-events:none}' +
    '#appStart.sv>b{display:none}' +
    '#appStart.sv .svBtn{position:absolute;margin:0!important;box-sizing:border-box;display:flex;align-items:center;justify-content:center;' +
    'background:#0b0b0b;border:2px solid #8a8a8a;color:#e8e4dc;font-family:"Times New Roman",Times,serif;letter-spacing:.12em;' +
    'white-space:nowrap;padding:0!important;cursor:pointer;box-shadow:0 0 0 1px #000,0 4px 18px rgba(0,0,0,.7)}' +
    '#appStart.sv .svBtn:hover{border-color:#c22;color:#fff;background:#1a0606}' +
    '#appStart.sv #appStartVr,#appStart.sv #svDiscMsg{position:absolute;margin:0;z-index:3;box-sizing:border-box;padding:7px 12px;' +
    'background:rgba(0,0,0,.85);border:1px solid #c22;border-radius:3px;text-shadow:0 1px 3px #000;font-size:16px;line-height:1.35;' +
    'color:#f2dcdc;white-space:normal}' +
    '#appStart.sv #appStartVr:empty,#appStart.sv #svDiscMsg:empty{display:none}' +
    '#appStart.sv small,#appStart.sv .appCont,#appStart.sv.err i{position:relative;background:rgba(0,0,0,.6);padding:4px 12px;border-radius:3px}' +
    '#appStart.sv small{margin-top:8px;color:#aaa}' +
    '#appStart.sv{cursor:default}#appStart.sv .appCont{pointer-events:none}';   // the green line only tells where; CONTINUE does it (user 2026-12-08)
  document.head.appendChild(css);

  function place(d) {
    const W = d.clientWidth, H = d.clientHeight, k = Math.max(W / VW, H / VH), ox = (W - VW * k) * 0.25, oy = (H - VH * k) / 2;
    const put = (el, y0) => {
      if (!el) return;
      Object.assign(el.style, {left: ox + PC.x0 * k + 'px', top: oy + y0 * k + 'px', width: (PC.x1 - PC.x0) * k + 'px',
        height: (PC.y1 - PC.y0) * k + 'px', fontSize: Math.max(11, 25 * k) + 'px'});
    };
    const h = PC.y1 - PC.y0;
    // CONTINUE (user 2026-12-08: "make a button to continue instead"): only while appsave.js offers the exit save (its
    // green .appCont line); above PC VERSION START. The click is the line's own (SV.load of the exit save).
    const ac = d.querySelector('.appCont');
    let cb = d.querySelector('#svCont');
    if (ac && !cb) {
      cb = document.createElement('div'); cb.id = 'svCont'; cb.className = 'svBtn'; cb.textContent = 'CONTINUE';
      cb.title = ac.textContent.replace(/^Enter:\s*/, '');
      // loads the exit save itself (appsave.js appContinue) and says so on the button; a failed load shows its reason
      // there instead of leaving the menu up with no word (user 2026-12-08: "continue didn't go into the game, it's stuck on the menu")
      cb.addEventListener('click', async e => {
        e.stopPropagation(); if (cb.dataset.busy) return; cb.dataset.busy = '1'; cb.textContent = 'LOADING...';
        let ok = false;
        try { ok = window.appContinue ? await appContinue() : (d.querySelector('.appCont') ? (d.querySelector('.appCont').click(), true) : false); }
        catch (err) { window.SV && (SV.msg = 'Load failed: ' + (err && err.message || err)); }
        delete cb.dataset.busy;
        if (!ok || d.style.display !== 'none') cb.textContent = (window.SV && SV.msg) || (ok ? 'CONTINUE' : 'NO SAVE TO CONTINUE');
      });
      d.appendChild(cb);
    } else if (!ac && cb) { cb.remove(); cb = null; }
    // One column, measured (user 2026-12-08: "fix the launcher overlapping buttons and messages, make space for
    // everything"): CONTINUE, PC, WEBXR, STEAMVR, OPTIONS, the sound row, then the VR / disc messages at their real
    // height (they wrap), each below the last with a gap. The column sits where the video's box is (PC VERSION START
    // on it) unless it would reach the start screen's own text at the bottom (continue line, keys help, error): then it
    // moves up, and if the window is too short for that too, the whole column scales down until it fits between the
    // top edge and that text. Nothing is placed over anything else.
    const col = [cb, d.querySelector('#svPc'), d.querySelector('#svVr'), d.querySelector('#svSteam') || d.querySelector('#svDisc'),
      d.querySelector('#svOpt')].filter(Boolean);
    const sa = d.querySelector('#svAud');
    const msgs = [d.querySelector('#appStartVr'), d.querySelector('#svDiscMsg')].filter(m => m && m.textContent.trim());
    for (const m of [d.querySelector('#appStartVr'), d.querySelector('#svDiscMsg')]) if (m && !msgs.includes(m)) m.style.top = '-9999px';
    const mine = new Set([...col, sa, d.querySelector('#appStartVr'), d.querySelector('#svDiscMsg')].filter(Boolean));
    const flow = [...d.children].filter(el => !mine.has(el) && !el.classList.contains('svBg') && el.offsetParent && el.getBoundingClientRect().height > 0);
    const dr = d.getBoundingClientRect();
    const textTop = flow.length ? Math.min(...flow.map(el => el.getBoundingClientRect().top)) - dr.top : d.clientHeight;
    const left = ox + PC.x0 * k, width = (PC.x1 - PC.x0) * k, top0 = 8, bottomMax = textTop - 10;
    const layout = s => {   // s = pixels per video pixel for the column; returns the column's height
      const bh = h * s, gap = GAP * s, ah = h * 0.75 * s;
      let y = 0;
      for (const el of col) { Object.assign(el.style, {left: left + 'px', width: width + 'px', height: bh + 'px', fontSize: Math.max(11, 25 * s) + 'px', top: y + 'px'}); y += bh + gap; }
      // the two pickers one under the other at the full width: device names are long ("Headphones (Oculus Virtual Audio Device)")
      if (sa) { Object.assign(sa.style, {left: left + 'px', width: width + 'px', height: 2 * ah + 6 + 'px', fontSize: Math.max(10, 15 * s) + 'px', top: y + 'px'}); y += 2 * ah + 6 + gap; }
      for (const m of msgs) {
        Object.assign(m.style, {left: left + 'px', width: width + 'px', textAlign: 'center', fontSize: Math.max(11, 16 * Math.min(1, s / k * 1)) + 'px', top: y + 'px'});
        y += m.offsetHeight + gap * 0.6;
      }
      return y - (msgs.length ? gap * 0.6 : gap);
    };
    let s = k, total = layout(s);
    for (let i = 0; i < 4 && total > bottomMax - top0 && s > 0.2; i++) { s *= Math.max(0.5, (bottomMax - top0) / total * 0.98); total = layout(s); }
    const natural = oy + (PC.y0 - (cb ? GAP + h : 0)) * k;       // PC VERSION START on the video's box
    const y0 = Math.max(top0, Math.min(natural, bottomMax - total));
    for (const el of [...col, sa, ...msgs].filter(Boolean)) el.style.top = (parseFloat(el.style.top) + y0) + 'px';
  }

  // "SELECT YOUR GAME COPY" (user 2026-12-03: "add a button to point to your game copy for future release"): the app's
  // server (app/server.c POST /app/pickdisc) closes the window and the launcher restarts with /pick-disc: the Windows
  // picker for the player's own Biohazard Gun Survivor (Japan) .cue/.bin, size + SHA-1 check, copy, import what is
  // missing, then the game starts. Cancelled with a good disc already in place, the game starts as before.
  function discButton(d) {
    if (d.querySelector('#svDisc')) return;
    const b = document.createElement('div'); b.id = 'svDisc'; b.className = 'svBtn'; b.textContent = 'SELECT YOUR GAME COPY';
    b.title = 'Point Gun Survivor at your own Biohazard Gun Survivor (Japan, SLPS-02553) disc image (.cue or .bin)';
    const m = document.createElement('div'); m.id = 'svDiscMsg';
    b.addEventListener('click', async e => {
      e.stopPropagation();
      m.textContent = 'Closing: pick your disc image in the window that opens...';
      let ok = false;
      try { ok = (await fetch('/app/pickdisc', {method: 'POST'})).ok; } catch (er) {}
      if (!ok) { m.textContent = 'Only in the Gun Survivor app: start "Gun Survivor.exe" /pick-disc'; return; }
      setTimeout(() => window.close(), 300);
    });
    m.addEventListener('click', e => e.stopPropagation());
    d.appendChild(b); d.appendChild(m);
  }

  // Two VR modes (user 2026-12-07: "add WebXR mode and SteamVR mode buttons in the main menu with separate paths", then
  // "replace the select your game copy button with Steam VR start"; discButton above is kept, not shown). Edge takes its
  // OpenXR runtime when it starts (app/xrrt.c): WEBXR = the PC's own runtime (Quest Link / Air Link, WMR), Edge with its
  // sandbox as before; STEAMVR = SteamVR, Edge without the sandbox. The button of the runtime this Edge already has enters
  // VR inside the click; the other one stores the mode (POST /app/xrmode), the launcher starts Edge again on it with
  // ?xrgo=1, and that page enters VR on the F24 press the launcher sends (POST /app/xrkick), the gesture WebXR wants.
  const XM = {mode: null};
  fetch('/app/xrrt').then(r => r.ok ? r.json() : null).then(j => { if (j && j.mode) XM.mode = j.mode; }).catch(() => {});
  const vrMsg = t => { const m = document.getElementById('appStartVr'); if (m) m.textContent = t; };
  // the headset's session is asked for first (WebXR wants the click's gesture), then the game starts on the desktop in the
  // same click (user 2026-12-07: "I want the desktop window to go in the game right away"): the menu no longer waits for
  // the headset; xr.js xrStartGame finds the game running and only turns the VR body on
  function vrGo() {
    if (window.vrAppEnter) vrAppEnter();
    if (window.appStartGame && !(typeof fps !== 'undefined' && fps.on)) appStartGame();
  }
  function vrMode(want) {
    if (!XM.mode || XM.mode === want) {      // this Edge has it (or no launcher: the viewer): in the click, for the gesture
      if (XM.mode) fetch('/app/xrmode?m=' + want, {method: 'POST'}).catch(() => {});
      vrGo();
      return;
    }
    vrMsg(want === 'steamvr' ? 'Switching to SteamVR: the game window restarts and goes into VR...' : 'Switching to WebXR (Quest Link): the game window restarts and goes into VR...');
    fetch('/app/xrmode?m=' + want, {method: 'POST'}).then(r => r.json()).then(j => { if (j.err) vrMsg('VR: ' + j.err); else if (!j.restart) vrGo(); }).catch(() => {});
  }
  if (/[?&]xrgo=1/.test(location.search)) {   // started again for a VR mode: enter on the launcher's key
    addEventListener('keydown', function go(e) {
      if (e.code !== 'F24') return;
      e.preventDefault(); removeEventListener('keydown', go, true);
      vrGo();
    }, true);
    const kick = (n) => {
      if (!window.vrAppEnter || !document.getElementById('appStart')) { if (n < 50) setTimeout(() => kick(n + 1), 200); return; }
      vrMsg('Going into VR - put the headset on');
      fetch('/app/xrkick', {method: 'POST'}).then(r => r.json()).then(j => { if (!j.ok) vrMsg('Click the VR button again to go into VR'); }).catch(() => {});
    };
    addEventListener('load', () => setTimeout(() => kick(0), 300));
  }
  // OPTIONS (user 2026-12-08: "Add F10 options menu button in the launcher that lets you change everything before starting
  // the game. Make sure there is back button to get back into main launcher window when done."): the F10 menu itself
  // (settings.js smOpen) over the start screen, with a BACK button that closes it (Esc / F10 close it too).
  function optButton(d) {
    if (d.querySelector('#svOpt')) return;
    const b = document.createElement('div'); b.id = 'svOpt'; b.className = 'svBtn'; b.textContent = 'OPTIONS';
    b.title = 'Every F10 option (presets, picture, sound output, controls, HUD, VR...) before the game starts';
    b.addEventListener('click', e => { e.stopPropagation(); optOpen(); });
    d.appendChild(b);
  }
  // sound output on the start screen too (user 2026-12-08: "add it to launcher too"): the F10 Sound output choices
  // (audiodev.js fills #svAudPc / #svAudVr with the same list and keeps them in step)
  function audRow(d) {
    if (d.querySelector('#svAud') || !window.audDevChoose) return;
    const row = document.createElement('div'); row.id = 'svAud';
    row.style.cssText = 'position:absolute;display:flex;flex-direction:column;gap:6px;box-sizing:border-box';
    const mk = (id, vr, lab) => {
      const w = document.createElement('label');
      w.style.cssText = 'flex:1;display:flex;align-items:center;gap:6px;background:#0b0b0b;border:2px solid #8a8a8a;color:#e8e4dc;' +
        'font-family:"Times New Roman",Times,serif;letter-spacing:.08em;padding:0 8px;box-sizing:border-box;min-width:0;cursor:pointer';
      const t = document.createElement('span'); t.textContent = lab; t.style.whiteSpace = 'nowrap';
      const s = document.createElement('select'); s.id = id;
      s.style.cssText = 'flex:1;min-width:0;background:#0b0b0b;color:#e8e4dc;border:0;font:inherit;letter-spacing:0;cursor:pointer;outline:none';
      s.title = vr ? 'Where the sound plays in VR ("the headset" finds the headset\'s own output by itself)' : 'Where the sound plays on the PC screen';
      s.addEventListener('click', e => e.stopPropagation()); s.addEventListener('mousedown', e => e.stopPropagation());
      s.addEventListener('change', e => { e.stopPropagation(); audDevChoose(vr, s.value);
        const f = document.getElementById(vr ? 'audDevVR' : 'audDev'); if (f) f.value = s.value; });
      w.addEventListener('click', e => e.stopPropagation());
      w.append(t, s); return w;
    };
    row.append(mk('svAudPc', false, 'PC SOUND'), mk('svAudVr', true, 'VR SOUND'));
    d.appendChild(row);
    if (window.audDevRefresh) audDevRefresh();
  }
  function optOpen() {
    if (!window.smOpen) return;
    smOpen();
    let bk = document.getElementById('svOptBack');
    if (!bk) {
      bk = document.createElement('div'); bk.id = 'svOptBack'; bk.textContent = 'BACK';
      bk.title = 'Back to the start screen (Esc / F10 do the same)';
      bk.style.cssText = 'position:fixed;left:24px;bottom:24px;z-index:1002;padding:10px 42px;background:#0b0b0b;border:2px solid #8a8a8a;' +
        'color:#e8e4dc;font:22px "Times New Roman",Times,serif;letter-spacing:.12em;cursor:pointer;box-shadow:0 0 0 1px #000,0 4px 18px rgba(0,0,0,.7)';
      bk.onmouseenter = () => { bk.style.borderColor = '#c22'; bk.style.background = '#1a0606'; };
      bk.onmouseleave = () => { bk.style.borderColor = '#8a8a8a'; bk.style.background = '#0b0b0b'; };
      bk.addEventListener('click', e => { e.stopPropagation(); if (window.smClose) smClose(); });
    }
    document.body.appendChild(bk);
    const t = setInterval(() => { if (!(window.smIsOpen && smIsOpen())) { clearInterval(t); bk.remove(); } }, 150);   // gone with the menu, however it closed
  }
  // "Gun Survivor PC.exe" (launcher.c start mode): ?go=pc = the PC start at once, no menu click
  if (/[?&]go=pc\b/.test(location.search)) {
    const goPc = (n) => {
      const d = document.getElementById('appStart');
      if (!window.appStartGame || !d || d.style.display === 'none') { if (n < 150) setTimeout(() => goPc(n + 1), 200); return; }
      if (!(typeof fps !== 'undefined' && fps.on)) appStartGame();
    };
    addEventListener('load', () => setTimeout(() => goPc(0), 300));
  }
  function steamButton(d) {
    if (d.querySelector('#svSteam')) return;
    const b = document.createElement('div'); b.id = 'svSteam'; b.className = 'svBtn'; b.textContent = 'STEAMVR MODE START';
    b.title = 'Play in VR through SteamVR (any SteamVR headset, or Quest over Link with SteamVR running)';
    b.addEventListener('click', e => { e.stopPropagation(); vrMode('steamvr'); });
    d.appendChild(b);
  }

  function style(d) {
    d.classList.add('sv');
    let v = d.querySelector('.svBg');
    if (!v && BG_IMG) {
      v = document.createElement('img'); v.className = 'svBg'; v.src = BG_IMG; v.alt = ''; v.decoding = 'async';
      v.play = () => Promise.resolve(); v.pause = () => {};   // the video's calls below
    } else if (!v) {
      v = document.createElement('video'); v.className = 'svBg';
      Object.assign(v, {src: 'startbg.mp4', muted: true, loop: true, autoplay: true, playsInline: true, preload: 'auto'});
      v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
    }
    d.insertBefore(v, d.firstChild);   // innerHTML is rewritten on every startScreen: put it back first
    for (const n of [...d.childNodes]) if (n.nodeType === 3 && /click to start/.test(n.textContent)) n.remove();
    for (const el of [...d.children]) {
      if (el.textContent === 'play') { el.id = 'svPc'; el.className = 'svBtn'; el.textContent = 'PC VERSION START'; el.style.cssText = ''; }
      else if (el.textContent === 'play in VR') {
        el.id = 'svVr'; el.className = 'svBtn'; el.textContent = 'WEBXR MODE START'; el.style.cssText = '';
        el.title = 'Play in VR through the PC\'s own VR runtime (Quest Link / Air Link, Windows Mixed Reality)';
        // before vrapp.js's own click (it enters on the current runtime): the WebXR path picks its runtime first
        if (!el._xm) { el._xm = 1; el.addEventListener('click', e => { e.stopImmediatePropagation(); vrMode('webxr'); }, true); }
      }
    }
    if (!d.querySelector('#svPc')) {   // no vrapp.js: make the PC button (its click is the screen's own start)
      const p = document.createElement('div'); p.id = 'svPc'; p.className = 'svBtn'; p.textContent = 'PC VERSION START'; d.appendChild(p);
    }
    steamButton(d);
    optButton(d);
    audRow(d);
    setTimeout(() => place(d), 500); setTimeout(() => place(d), 1500);   // the continue line arrives after the save list loads
    place(d);
    v.play().catch(() => {});
    if (!d._svObs) {
      d._svObs = new MutationObserver(() => { const on = d.style.display !== 'none'; if (on) { place(d); v.play().catch(() => {}); } else v.pause(); });
      d._svObs.observe(d, {attributes: true, attributeFilter: ['style']});
      // the continue line / keys help arrive later (save list): place again whenever the screen's own text changes
      let pt = 0; new MutationObserver(() => { clearTimeout(pt); pt = setTimeout(() => place(d), 50); }).observe(d, {childList: true, subtree: true, characterData: true});
      addEventListener('resize', () => place(d));
    }
  }

  const wrap = f => function (d) { const r = typeof f === 'function' ? f.apply(this, arguments) : undefined; try { style(d); } catch (e) { console.warn('startvid', e); } return r; };
  let cur = wrap(window.appStartHook);
  Object.defineProperty(window, 'appStartHook', {configurable: true, get: () => cur, set: f => { cur = wrap(f); }});
  // the screen may already be up (script loaded late)
  const d0 = document.getElementById('appStart'); if (d0 && d0.style.display !== 'none') style(d0);
})();
