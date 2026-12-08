// Debug logging for playtesters (NOT THE GAME; user 2026-12-07: "a complete and exhaustive logger of the gameplay sessions
// for debugging purposes ... F10 options ... = key ... a timestamped folder in the debug_info folder in the game root folder
// ... In case of crash everything saves there ... = again, the logging stops and everything is packed into a zip").
// F10 > DEBUGGING (end of the main page):
//   turn complete logging on            all four below on / off at once (the = key does the same)
//   record screen video capture         the game window as seen (Edge tab capture: picture, HUD, menus, movies, sound),
//                                       video_NN.webm, written every 4 s, a new part every 30 min; without tab capture the
//                                       3D picture + the game's sound
//   record input replay                 the gameplay recorder (key 8, gvmrec.js): every input from now on, replayable bit
//                                       for bit (rec_*.gsrec, copied in at the end); starting it restarts the game from
//                                       this exact moment once (about a second)
//   take screenshots                    shot_NNNN_<room>.jpg every 20 s, on every room change and on a stop
//   record hardware and tech report     system.txt (launcher: CPU, RAM, GPU drivers, displays, Windows, VR runtime),
//                                       browser.json (Edge, WebGL, screen, gamepads, script versions),
//                                       VRAM dumps (vram_NNN_<room>.bin + .png) at the start, on room changes, on a stop
// Always in a session: settings_NN_<start/crash/end>.txt/.json (every F10 setting as shown + all stored options), log.txt (console, page errors, worker messages, keys, option changes, a status line every 5 s)
// and events.jsonl (rooms, crashes, XR, recorders); on a game stop ("stopped: mipsvm ...") crash_NN.json with the CPU
// registers, ram_crash_NN.bin, vram_crash_NN.bin/.png, a screenshot, everything flushed at once.
// A session runs while any of the four is on; turning the last one off (or = ) stops it and the launcher packs
// debug_info\<session>.zip (app\debuglog.c). The window closing mid-session (crash, Alt+F4) is packed by the launcher.
// The choice is kept (localStorage dbgVideo / dbgInput / dbgShots / dbgHw): the next start of the game opens a new session.
(function () {
  const ITEMS = [['dbgVideo', 'record screen video capture', 'The game window as you see it, with sound: video_NN.webm in the session folder.'],
    ['dbgInput', 'record input replay', 'Every input from now on (the gameplay recorder, key 8): Claude can replay your session bit for bit. Starting it restarts the game from this exact moment once (about a second).'],
    ['dbgShots', 'take screenshots', 'A screenshot every 20 seconds, on every room change and on a crash.'],
    ['dbgHw', 'record hardware and tech report', 'Your PC (CPU, memory, graphics card and driver, displays, Windows, VR runtime), the browser and graphics details, your options, and dumps of the game\'s video memory.']];
  const LS = k => { try { return localStorage.getItem(k) === '1'; } catch (e) { return false; } };
  const D = window.DBG = {s: null, dir: '', t0: 0, ring: [], buf: [], ev: [], q: Promise.resolve(), shotN: 0, vramN: 0, crashN: 0, vidN: 0,
    rec: null, stream: null, streamKind: '', video: null, recSess: null, rk: '', frame: 0, lastShot: 0, lastVram: 0, fpsN: 0, stopping: false, busy: false,
    on: k => LS(k), counts: {log: 0, shots: 0, vram: 0, crashes: 0, videoBytes: 0}};
  const now = () => performance.now();
  const stamp = () => { const d = new Date(), z = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`; };
  const ts = () => { const d = new Date(), z = (n, k = 2) => String(n).padStart(k, '0'); return `${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}.${z(d.getMilliseconds(), 3)}`; };
  const pad = (n, k) => String(n).padStart(k, '0');
  const safeRk = () => (D.rk || 'none').replace(/[^0-9A-Za-z]+/g, '-');

  // ---- the log (always kept: the last 3000 lines before a session go into it too) ----
  function str(a) {
    if (typeof a === 'string') return a;
    if (a instanceof Error) return a.stack || a.message;
    try { const s = JSON.stringify(a, (k, v) => ArrayBuffer.isView(v) ? `[${v.constructor.name} ${v.length}]` : v instanceof ArrayBuffer ? `[ArrayBuffer ${v.byteLength}]` : v); return s && s.length > 2000 ? s.slice(0, 2000) + '...' : s; } catch (e) { return String(a); }
  }
  function line(kind, text) {
    const l = `${ts()} [${kind}] ${text}`;
    D.ring.push(l); if (D.ring.length > 3000) D.ring.splice(0, D.ring.length - 3000);
    if (D.s) { D.buf.push(l); D.counts.log++; }
  }
  function ev(type, o) { const e = Object.assign({t: new Date().toISOString(), ms: Math.round(now()), type, rk: D.rk, frame: D.frame}, o || {}); if (D.s) D.ev.push(JSON.stringify(e)); line('event', type + ' ' + str(o || {})); }
  D.line = line; D.ev = D.ev; D.event = ev;
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) {
    const f = console[k].bind(console);
    console[k] = (...a) => { try { line(k, a.map(str).join(' ')); } catch (e) {} return f(...a); };
  }
  addEventListener('error', e => { line('page error', `${e.message} at ${e.filename}:${e.lineno}:${e.colno} ${e.error && e.error.stack || ''}`); if (D.s) shot('pageerror', 5000); });
  addEventListener('unhandledrejection', e => line('unhandled rejection', str(e.reason)));
  try { new PerformanceObserver(l => { for (const x of l.getEntries()) if (x.duration > 200) line('long task', Math.round(x.duration) + ' ms'); }).observe({entryTypes: ['longtask']}); } catch (e) {}
  addEventListener('keydown', e => { if (!e.repeat) line('key', (e.code || e.key) + (e.ctrlKey ? '+ctrl' : '') + (e.altKey ? '+alt' : '') + (e.shiftKey ? '+shift' : '')); }, true);
  addEventListener('gamepadconnected', e => ev('gamepad', {id: e.gamepad.id, on: true}));
  addEventListener('gamepaddisconnected', e => ev('gamepad', {id: e.gamepad.id, on: false}));
  addEventListener('visibilitychange', () => line('page', 'visibility ' + document.visibilityState));
  try {
    const si = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { try { if (this === localStorage && String(localStorage.getItem(k)) !== String(v) && !/^(reTyrantSettingsMenu2|gsrec|lsCache)/.test(k)) line('option', `${k} = ${String(v).slice(0, 200)}`); } catch (e) {} return si.call(this, k, v); };
  } catch (e) {}

  // ---- the worker: its messages, the page's messages to it, crash dumps ----
  const NOISY = new Set(['frame', 'pcm', 'sndMusic', 'recStat', 'konlog', 'cpuStat', 'mirror', 'audio', 'spu']);
  const rate = {};
  const W0 = window.Worker;
  function Wrapped(url, opt) {
    const w = new W0(url, opt);
    if (/gvmworker\.js/.test(String(url))) {
      line('worker', 'start ' + url);
      const pm = w.postMessage.bind(w);
      w.postMessage = (m, t) => { try { if (m && m.type && m.type !== 'input' && m.type !== 'fmvPos') line('to worker', m.type + ' ' + str(Object.fromEntries(Object.entries(m).filter(([k, v]) => k !== 'type' && !(v && (v.byteLength > 256 || v.length > 64)))))); } catch (e) {} return t !== undefined ? pm(m, t) : pm(m); };
      w.addEventListener('message', e => onWorker(w, e.data));
      w.addEventListener('error', e => { line('worker error', e.message); ev('workerError', {message: e.message}); });
    }
    return w;
  }
  Wrapped.prototype = W0.prototype;
  window.Worker = Wrapped;
  function onWorker(w, m) {
    if (!m || !m.type) return;
    if (m.type === 'frame') {
      D.frame = m.vb != null ? m.vb : D.frame;
      if (m.rk && m.rk !== D.rk) { const was = D.rk; D.rk = m.rk; ev('room', {from: was, to: m.rk, stage: m.stage, room: m.room, vtRoom: m.vtRoom}); if (D.s) roomChanged(); }
      return;
    }
    if (m.type === 'crash') return crash(m);
    if (m.type === 'dbgDump') { const f = D.dumpWait && D.dumpWait[m.id]; if (f) { delete D.dumpWait[m.id]; f(m); } return; }
    if (m.type === 'error') { line('worker stop', m.message); ev('stop', {message: m.message}); if (!D.crashAt || now() - D.crashAt > 3000) crash({message: m.message, noDump: true}); return; }
    if (NOISY.has(m.type)) return;
    const r = rate[m.type] || (rate[m.type] = {t: 0, n: 0}); const t = Math.floor(now() / 1000);
    if (r.t !== t) { if (r.n > 20) line('worker', `${m.type}: ${r.n - 20} more in that second`); r.t = t; r.n = 0; }
    if (++r.n > 20) return;
    line('worker', m.type + ' ' + str(Object.fromEntries(Object.entries(m).filter(([k, v]) => k !== 'type' && !(v && (v.byteLength > 256 || (Array.isArray(v) && v.length > 64)))))));
  }

  // ---- the server (app\debuglog.c) ----
  const put = (name, body, append) => { if (!D.s) return Promise.resolve(false); const s = D.s;
    D.q = D.q.then(() => fetch(`/dbg/${s}/${name}${append ? '?append=1' : ''}`, {method: 'PUT', body}).then(r => r.ok).catch(() => false)); return D.q; };
  function flush(keepalive) {
    if (!D.s) return;
    if (D.buf.length) { const b = D.buf.splice(0).join('\r\n') + '\r\n'; keepalive ? fetch(`/dbg/${D.s}/log.txt?append=1`, {method: 'PUT', body: b, keepalive: true}).catch(() => {}) : put('log.txt', b, true); }
    if (D.ev.length) { const b = D.ev.splice(0).join('\n') + '\n'; keepalive ? fetch(`/dbg/${D.s}/events.jsonl?append=1`, {method: 'PUT', body: b, keepalive: true}).catch(() => {}) : put('events.jsonl', b, true); }
  }
  addEventListener('pagehide', () => { line('page', 'closing'); flush(true); });

  // ---- the picture source: Edge tab capture (the launcher passes --auto-accept-this-tab-capture), else the 3D canvas ----
  async function source(gesture) {
    if (D.stream && D.stream.active && (D.streamKind === 'tab' || !gesture)) return D.stream;
    if (gesture && navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) {
      try {
        const st = await navigator.mediaDevices.getDisplayMedia({video: {frameRate: {ideal: 30, max: 30}, width: {max: 1920}, height: {max: 1080}}, audio: {suppressLocalAudioPlayback: false},
          preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude', systemAudio: 'exclude'});
        dropSource(); D.stream = st; D.streamKind = 'tab';
        st.getVideoTracks()[0].addEventListener('ended', () => { line('capture', 'tab capture ended'); if (D.streamKind === 'tab') { D.stream = null; if (D.s && LS('dbgVideo')) videoRestart(); } });
        ev('capture', {kind: 'tab', audio: st.getAudioTracks().length > 0, settings: st.getVideoTracks()[0].getSettings()});
        return st;
      } catch (e) { line('capture', 'tab capture refused: ' + e.message); }
    }
    if (D.stream && D.stream.active) return D.stream;
    const cv = typeof renderer !== 'undefined' && renderer.domElement; if (!cv || !cv.captureStream) return null;
    const st = cv.captureStream(30); D.stream = st; D.streamKind = 'canvas';
    try { const n = typeof GVM !== 'undefined' && GVM.au && GVM.au.node; if (n) { const dest = n.context.createMediaStreamDestination(); n.connect(dest); D.audioTap = () => { try { n.disconnect(dest); } catch (e) {} }; st.addTrack(dest.stream.getAudioTracks()[0]); } } catch (e) {}
    ev('capture', {kind: 'canvas (3D picture only; tab capture needs a key press or click)', audio: st.getAudioTracks().length > 0});
    return st;
  }
  function dropSource() { if (D.stream) { for (const t of D.stream.getTracks()) t.stop(); } if (D.audioTap) { D.audioTap(); D.audioTap = null; } D.stream = null; D.streamKind = ''; if (D.video) { D.video.srcObject = null; } }
  // the next key press or click upgrades a canvas source to tab capture (getDisplayMedia needs a user gesture)
  const upgrade = async () => { if (!D.s || D.streamKind === 'tab' || D.upgrading || !(LS('dbgVideo') || LS('dbgShots'))) return; D.upgrading = true;
    try { const wasRec = !!D.rec; const st = await source(true); if (st && D.streamKind === 'tab' && wasRec) videoRestart(); } finally { D.upgrading = false; } };
  addEventListener('keydown', upgrade, true); addEventListener('pointerdown', upgrade, true);

  // ---- video ----
  function mime() { return ['video/webm;codecs=h264,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'].find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)); }
  async function videoStart() {
    if (D.rec || !D.s) return;
    const st = await source(false); if (!st || !D.s || D.rec) return;
    const mt = mime(), name = `video_${pad(++D.vidN, 2)}.${/matroska|h264|avc1/.test(mt || "") ? "mkv" : "webm"}`;   // Chrome writes H.264 in Matroska
    let rec; try { rec = new MediaRecorder(st, {mimeType: mt, videoBitsPerSecond: 3000000, audioBitsPerSecond: 96000}); } catch (e) { line('video', 'MediaRecorder failed: ' + e.message); return; }
    D.rec = rec; D.recName = name; D.recT0 = now();
    rec.ondataavailable = e => { if (e.data && e.data.size) { D.counts.videoBytes += e.data.size; put(name, e.data, true); } };
    rec.onstop = () => { ev('video', {stop: name}); if (D.recStopRes) { const f = D.recStopRes; D.recStopRes = null; D.q.then(f); } };
    rec.start(4000);
    ev('video', {start: name, mime: mt, source: D.streamKind});
  }
  function videoStop() { return new Promise(res => { const r = D.rec; D.rec = null; if (!r || r.state === 'inactive') return res(); D.recStopRes = res; try { r.stop(); } catch (e) { res(); } setTimeout(res, 3000); }); }
  async function videoRestart() { await videoStop(); if (D.s && LS('dbgVideo')) videoStart(); }

  // ---- screenshots ----
  async function grab() {
    const st = await source(false); if (!st) return null;
    const v = D.video || (D.video = Object.assign(document.createElement('video'), {muted: true, playsInline: true}));
    if (v.srcObject !== st) { v.srcObject = st; try { await v.play(); } catch (e) {} }
    for (let i = 0; i < 20 && !v.videoWidth; i++) await new Promise(r => setTimeout(r, 50));
    if (!v.videoWidth) return null;
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0);
    return new Promise(r => c.toBlob(r, 'image/jpeg', 0.88));
  }
  async function shot(why, minGap) {
    if (!D.s || !LS('dbgShots')) return;
    if (minGap && now() - D.lastShot < minGap) return;
    D.lastShot = now();
    const b = await grab(); if (!b) return;
    const n = `shot_${pad(++D.shotN, 4)}_${safeRk()}_${why}.jpg`; D.counts.shots++;
    put(n, b);
  }

  // ---- VRAM / RAM dumps ----
  let did = 0;
  function dump(ram) {
    const w = typeof GVM !== 'undefined' && GVM.on && GVM.worker; if (!w) return Promise.resolve(null);
    return new Promise(res => { const id = 'd' + (++did); (D.dumpWait || (D.dumpWait = {}))[id] = res; w.postMessage({type: 'dbgDump', id, ram: !!ram}); setTimeout(() => { if (D.dumpWait[id]) { delete D.dumpWait[id]; res(null); } }, 3000); });
  }
  function vramPng(v) {
    if (!v || v.length < 1024 * 512) return Promise.resolve(null);
    const c = document.createElement('canvas'); c.width = 1024; c.height = 512; const g = c.getContext('2d'), im = g.createImageData(1024, 512), p = im.data;
    for (let i = 0; i < 1024 * 512; i++) { const x = v[i]; p[i * 4] = (x & 31) << 3; p[i * 4 + 1] = (x >> 5 & 31) << 3; p[i * 4 + 2] = (x >> 10 & 31) << 3; p[i * 4 + 3] = 255; }
    g.putImageData(im, 0, 0);
    return new Promise(r => c.toBlob(r, 'image/png'));
  }
  async function vram(why, ram) {
    if (!D.s || !LS('dbgHw')) return;
    D.lastVram = now();
    const m = await dump(ram); if (!m || !D.s) return;
    const base = `vram_${pad(++D.vramN, 3)}_${safeRk()}_${why}`; D.counts.vram++;
    if (m.vram) { put(base + '.bin', m.vram); const p = await vramPng(m.vram); if (p) put(base + '.png', p); }
    if (m.ram) put(`ram_${pad(D.vramN, 3)}_${safeRk()}_${why}.bin`, m.ram);
    const o = Object.assign({}, m); delete o.vram; delete o.ram; put(base + '.json', JSON.stringify(o, null, 1));
  }

  // ---- room changes, the 5 s status line ----
  let roomT = 0;
  function roomChanged() {
    clearTimeout(roomT);
    roomT = setTimeout(() => { shot('room'); if (now() - D.lastVram > 15000) vram('room'); }, 1500);   // after the fade-in
  }
  let rafN = 0; (function raf() { rafN++; requestAnimationFrame(raf); })();
  setInterval(() => {
    const fps = rafN / 5; rafN = 0; D.fps = fps;
    if (!D.s) return;
    const g = typeof GVM !== 'undefined' ? GVM : null, mem = performance.memory;
    const info = (document.getElementById('gvmInfo') || {}).textContent || '';
    line('status', `room ${D.rk || '-'} vb ${D.frame} page ${fps.toFixed(1)} fps; game ${g && g.on ? 'on' : 'off'}; ${info.slice(0, 300)}` +
      (mem ? `; js heap ${(mem.usedJSHeapSize / 1048576).toFixed(0)}/${(mem.jsHeapSizeLimit / 1048576).toFixed(0)} MB` : '') +
      `; xr ${typeof XR !== 'undefined' && XR.on ? 'on' : 'off'}; rec ${window.REC ? window.REC.state : '-'}; video ${D.rec ? D.streamKind : 'off'}`);
    flush();
    if (LS('dbgShots') && now() - D.lastShot > 20000) shot('timer');
    if (D.rec && now() - D.recT0 > 30 * 60 * 1000) videoRestart();   // a new part every 30 min
    // the game came up after the session started: its sound into a canvas recording, its first VRAM dump
    const gOn = g && g.on && g.au && g.au.node;
    if (gOn && D.rec && D.streamKind === "canvas" && D.stream && !D.stream.getAudioTracks().length) { dropSource(); videoRestart(); }
    if (g && g.on && LS("dbgHw") && !D.counts.vram) vram("start");
    if (LS('dbgInput') && window.REC && window.REC.state === 'idle' && g && g.on && !D.stopping && now() - (D.recTry || 0) > 15000) { D.recTry = now(); inputStart(); }
  }, 5000);

  // ---- a stop of the game ----
  async function crash(m) {
    D.crashAt = now();
    line('CRASH', `${m.message} (${m.where || ''}) pc ${m.pc != null ? '0x' + (m.pc >>> 0).toString(16) : '?'} ra ${m.regs ? '0x' + (m.regs[31] >>> 0).toString(16) : '?'}`);
    if (!D.s) return;
    const n = pad(++D.crashN, 2); D.counts.crashes++;
    const o = Object.assign({}, m); delete o.ram; delete o.vram;
    if (o.regs) o.regsHex = o.regs.map((x, i) => `r${i}=${(x >>> 0).toString(16).padStart(8, '0')}`).join(' ');
    o.page = {rk: D.rk, frame: D.frame, info: (document.getElementById('gvmInfo') || {}).textContent, xr: typeof XR !== 'undefined' && XR.on, rec: window.REC && window.REC.state, time: new Date().toISOString()};
    o.lastLog = D.ring.slice(-400);
    ev('crash', {n, message: m.message, pc: m.pc, ra: m.regs && m.regs[31]});
    put(`crash_${n}.json`, JSON.stringify(o, null, 1)); settings('crash');
    if (m.ram) put(`ram_crash_${n}.bin`, m.ram);
    if (m.vram) { put(`vram_crash_${n}.bin`, m.vram); vramPng(m.vram).then(p => p && put(`vram_crash_${n}.png`, p)); }
    D.lastShot = 0; shot('crash');
    if (D.rec) try { D.rec.requestData(); } catch (e) {}
    flush();
  }

  // ---- input replay ----
  async function inputStart() {
    if (!window.REC_API || !D.s || window.REC.state !== 'idle' || D.inputBusy) return;
    if (!(typeof GVM !== 'undefined' && GVM.on)) return;   // starts with the game (the status tick tries again)
    D.inputBusy = true;
    try { await REC_API.start(); const c = window.REC.cur; if (c) { (D.recSessions || (D.recSessions = new Set())).add(c.session); ev('input', {start: c.session}); } }
    catch (e) { line('input', 'recorder start failed: ' + e.message); } finally { D.inputBusy = false; }
  }
  async function inputStop(copy) {
    if (window.REC && window.REC.state === 'rec' && window.REC.cur && D.recSessions && D.recSessions.has(window.REC.cur.session)) { try { await REC_API.stop(); } catch (e) { line('input', 'stop failed: ' + e.message); } }
    if (!copy || !D.recSessions || !D.recSessions.size || !window.REC_API) return;
    const ix = await REC_API.list();
    for (const f of ix) {
      if (![...D.recSessions].some(s => f.name.startsWith(s))) continue;
      try { const r = await fetch('/saves/' + f.name, {cache: 'no-store'}); if (r.ok) await put(f.name, await r.blob()); } catch (e) { line('input', 'copy failed ' + f.name); }
    }
    put('input_replays.json', JSON.stringify(ix.filter(f => [...D.recSessions].some(s => f.name.startsWith(s))), null, 1));
  }

  // ---- the hardware / tech report (the launcher wrote system.txt) ----
  async function report() {
    const o = {time: new Date().toISOString(), url: location.href, ua: navigator.userAgent, platform: navigator.platform, lang: navigator.languages,
      cpuThreads: navigator.hardwareConcurrency, deviceMemoryGB: navigator.deviceMemory,
      screen: {w: screen.width, h: screen.height, availW: screen.availWidth, availH: screen.availHeight, dpr: devicePixelRatio, depth: screen.colorDepth, inner: [innerWidth, innerHeight]},
      gamepads: [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter(Boolean).map(g => ({id: g.id, mapping: g.mapping, buttons: g.buttons.length})),
      scripts: [...document.scripts].map(s => s.getAttribute('src')).filter(Boolean)};
    try { o.uaData = await navigator.userAgentData.getHighEntropyValues(['fullVersionList', 'platformVersion', 'architecture', 'bitness', 'model']); } catch (e) {}
    try {
      const gl = renderer.getContext(), x = gl.getExtension('WEBGL_debug_renderer_info');
      o.webgl = {version: gl.getParameter(gl.VERSION), vendor: x ? gl.getParameter(x.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR), renderer: x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE), maxSamples: gl.getParameter(gl.MAX_SAMPLES), drawingBuffer: [gl.drawingBufferWidth, gl.drawingBufferHeight], extensions: gl.getSupportedExtensions()};
    } catch (e) { o.webglErr = String(e); }
    try { if (navigator.gpu) { const a = await navigator.gpu.requestAdapter(); if (a) o.webgpu = a.info ? {vendor: a.info.vendor, architecture: a.info.architecture, device: a.info.device, description: a.info.description} : 'adapter'; } } catch (e) {}
    try { o.xrVR = navigator.xr ? await navigator.xr.isSessionSupported('immersive-vr') : false; } catch (e) { o.xrVR = 'error ' + e.message; }
    try { if (performance.memory) o.jsHeapLimitMB = Math.round(performance.memory.jsHeapSizeLimit / 1048576); } catch (e) {}
    put('browser.json', JSON.stringify(o, null, 1));
  }

  // ---- the game settings at the time (user 2026-12-07: "the exact game settings report at the time of play so that you
  // can analyze which settings led to issues later"): always in a session, at its start, at every game stop and at the
  // end; every change between them is a timestamped [option] line in log.txt.
  //   settings_NN_<why>.txt   every F10 row as the menu shows it: page, group, label, value, (control id)
  //   settings_NN_<why>.json  the same rows + every other page control + all stored options (localStorage) as they are
  let setN = 0;
  function ctlVal(el) {
    if (!el) return null;
    if (el.type === 'checkbox') return el.checked ? 'ON' : 'OFF';
    if (el.tagName === 'SELECT') { const o = el.options[el.selectedIndex]; return o ? o.textContent.trim() + (o.value !== o.textContent.trim() ? ` [${o.value}]` : '') : el.value; }
    if (el.tagName === 'BUTTON') return el.dataset.v || '(button)';
    return el.value;
  }
  function settings(why) {
    if (!D.s) return;
    const n = pad(++setN, 2), rows = [], txt = [`Gun Survivor settings at ${new Date().toString()} (${why}); room ${D.rk || '-'}, VR ${typeof XR !== 'undefined' && XR.on ? 'on' : 'off'}`, ''];
    const seen = new Set();
    try {
      for (const [page, groups] of (window.SET_ROWS ? SET_ROWS() : [])) {
        txt.push('== ' + page + ' ==');
        for (const [g, items] of groups) {
          if (!Array.isArray(items)) continue;
          const have = items.filter(r => document.getElementById(r[0])); if (!have.length) continue;
          txt.push('  ' + g);
          for (const [id, label] of have) {
            if (page === 'EXTRA OPTIONS' && seen.has(id)) continue; seen.add(id);
            const v = ctlVal(document.getElementById(id)); rows.push({page, group: g, label, id, value: v});
            txt.push(`    ${label}: ${v}   (${id})`);
          }
        }
        txt.push('');
      }
    } catch (e) { txt.push('F10 list failed: ' + e.message); }
    const other = {};
    for (const el of document.querySelectorAll('input[id], select[id]')) if (!seen.has(el.id) && !/^dbg/.test(el.id)) other[el.id] = ctlVal(el);
    const ls = {}; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i), v = localStorage.getItem(k); ls[k] = v && v.length > 4000 ? v.slice(0, 4000) + '...' : v; } } catch (e) {}
    txt.push('== other page controls ==', ...Object.entries(other).map(([k, v]) => `  ${k}: ${v}`));
    put(`settings_${n}_${why}.txt`, txt.join('\r\n') + '\r\n');
    put(`settings_${n}_${why}.json`, JSON.stringify({time: new Date().toISOString(), why, rk: D.rk, f10: rows, otherControls: other, stored: ls}, null, 1));
  }
  D.settings = settings;

  // ---- the session ----
  const anyOn = () => ITEMS.some(([id]) => LS(id));
  async function start() {
    if (D.s || D.busy) return; D.busy = true;
    try {
      const s = 'dbg_' + stamp();
      let r; try { r = await fetch('/app/dbg/start?s=' + s, {method: 'POST'}); } catch (e) {}
      if (!r || !r.ok) { note('debug logging needs the Gun Survivor app (no debug_info folder here)'); return; }
      const j = await r.json(); D.s = s; D.dir = j.dir; D.t0 = Date.now(); D.shotN = D.vramN = D.crashN = D.vidN = 0; D.recSessions = new Set(); setN = 0;
      D.counts = {log: 0, shots: 0, vram: 0, crashes: 0, videoBytes: 0};
      D.buf.push('Gun Survivor debug log ' + s, '--- the last lines before the session ---', ...D.ring.slice(-3000), '--- session start ---');
      ev('session', {start: s, items: Object.fromEntries(ITEMS.map(([id]) => [id, LS(id)]))});
      settings('start');
      note('DEBUG LOGGING ON - recording into debug_info\\' + s + ' (= stops it)');
      apply();
    } finally { D.busy = false; ui(); }
  }
  async function apply(changed) {   // the items' recorders follow their options
    if (!D.s) return;
    if (LS('dbgVideo')) { if (!D.rec) videoStart(); } else if (D.rec) videoStop();
    if (LS('dbgInput')) inputStart(); else if (changed === 'dbgInput') inputStop(false);
    if (LS('dbgHw') && (changed === undefined || changed === 'dbgHw')) { report(); vram('start'); }
    if (LS('dbgShots') && (changed === undefined || changed === 'dbgShots')) { D.lastShot = 0; setTimeout(() => shot('start'), 500); }
    if (!LS('dbgVideo') && !LS('dbgShots') && D.stream) dropSource();
    ui();
  }
  async function stop() {
    if (!D.s || D.stopping) return; D.stopping = true; ui();
    const s = D.s;
    note('debug logging stopping - saving the session...');
    try {
      ev('session', {stop: s});
      settings('end');
      D.lastShot = 0; await shot('end').catch(() => {});
      if (LS('dbgHw') || D.counts.vram) await vram('end', true).catch(() => {});
      await inputStop(true).catch(() => {});
      await videoStop(); dropSource();
      const dur = Math.round((Date.now() - D.t0) / 1000);
      put('summary.txt', `session ${s}\r\nlength ${Math.floor(dur / 60)} min ${dur % 60} s\r\nlog lines ${D.counts.log}, screenshots ${D.counts.shots}, VRAM dumps ${D.counts.vram}, game stops ${D.counts.crashes}, video ${(D.counts.videoBytes / 1048576).toFixed(1)} MB in ${D.vidN} part(s)\r\ninput replays ${[...(D.recSessions || [])].join(', ') || 'none'}\r\n`);
      flush(); await D.q;
      D.s = null;
      await fetch('/app/dbg/stop?s=' + s, {method: 'POST'}).catch(() => {});
      for (let i = 0; i < 600; i++) {
        const j = await fetch('/app/dbg/status', {cache: 'no-store'}).then(r => r.json()).catch(() => null);
        if (!j || !j.zipping) { note(j && j.zip ? 'debug logging stopped - packed: ' + j.zip.replace(/\//g, '\\') : 'debug logging stopped' + (j && j.err ? ' - ' + j.err : ''), 8000); break; }
        await new Promise(r => setTimeout(r, 500));
      }
    } finally { D.s = null; D.stopping = false; ui(); }
  }
  D.start = start; D.stop = stop;
  async function sync(changed) { if (anyOn()) { if (!D.s) await start(); else apply(changed); } else if (D.s) await stop(); ui(); }
  function setAll(on) { for (const [id] of ITEMS) try { localStorage.setItem(id, on ? '1' : '0'); } catch (e) {} }

  // ---- the = key ----
  addEventListener('keydown', e => {
    if (!(e.code === 'Equal' || (!e.code && e.key === '=')) || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
    const t = document.activeElement; if (t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !/^(checkbox|range|button|radio)$/.test(t.type)) || t.isContentEditable)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (D.busy || D.stopping) return;
    setAll(!D.s); sync();
  }, true);

  // ---- F10 > DEBUGGING ----
  function note(t, ms) {
    let n = document.getElementById('dbgNote');
    if (!n) { n = document.createElement('div'); n.id = 'dbgNote'; n.style.cssText = 'position:fixed;left:50%;top:18%;transform:translateX(-50%);z-index:10001;padding:6px 14px;background:rgba(0,0,0,.75);color:#e8e8e8;font:14px sans-serif;border:1px solid #a33;pointer-events:none;max-width:80vw'; document.body.appendChild(n); }
    n.textContent = t; n.style.display = 'block'; clearTimeout(n._t); n._t = setTimeout(() => { n.style.display = 'none'; }, ms || 4000);
    line('note', t);
  }
  // top left: a small blinking red dot + REC while the screen video records or gameplay (input replay, key 8) is recorded
  // (user 2026-12-07: "add small blinking red dot and REC inscription at the top left corner when the video recording is
  // on or gameplay recording is being logged")
  function recBadge() {
    let b = document.getElementById('dbgRec');
    if (!b) {
      const css = document.createElement('style');
      css.textContent = '@keyframes dbgBlink{0%,55%{opacity:1}56%,100%{opacity:.15}}#dbgRec{position:fixed;left:8px;top:6px;z-index:10001;pointer-events:none;display:none;font:bold 13px/16px sans-serif;color:#e33;letter-spacing:1px;text-shadow:0 0 2px #000,0 0 3px #000}#dbgRec i{display:inline-block;width:9px;height:9px;border-radius:50%;background:#e22;box-shadow:0 0 3px #000;margin-right:5px;vertical-align:0;animation:dbgBlink 1s steps(1) infinite}';
      document.head.appendChild(css);
      b = document.createElement('div'); b.id = 'dbgRec'; b.innerHTML = '<i></i>REC'; document.body.appendChild(b);
    }
    // the gameplay recorder has its own blinking "● REC m:ss" in the same corner (gvmrec.js #recMark): one mark, never two
    const rm = document.getElementById('recMark'), recShown = !!(rm && rm.isConnected && getComputedStyle(rm).display !== 'none');
    const on = !!(D.rec && D.rec.state === 'recording') && !recShown;
    b.style.display = on ? 'block' : 'none';
  }
  setInterval(() => { if (document.body) recBadge(); }, 500);
  function ui() {
    const all = document.getElementById('dbgAll'); if (!all) return;
    all.checked = ITEMS.every(([id]) => LS(id));
    for (const [id] of ITEMS) { const c = document.getElementById(id); if (c) c.checked = LS(id); }
    const st = document.getElementById('dbgState');
    if (st) st.value = D.stopping ? 'saving...' : D.s ? 'recording: debug_info\\' + D.s : 'off';
    recBadge();
  }
  function rows() {
    const box = document.createElement('div'); box.style.display = 'none';
    box.innerHTML = '<label title="Turns all four below on or off at once (the = key does the same). Everything goes into the debug_info folder in the game folder, one folder per session; turning it off packs that folder into a zip to send."><input type="checkbox" id="dbgAll"></label>' +
      ITEMS.map(([id, , h]) => `<label title="${h.replace(/"/g, '&quot;')}"><input type="checkbox" id="${id}"></label>`).join('') +
      '<label title="Where this session is being written."><input id="dbgState" readonly value="off"></label>';
    document.body.appendChild(box);
    document.getElementById('dbgAll').addEventListener('change', e => { setAll(e.target.checked); sync(); });
    for (const [id] of ITEMS) document.getElementById(id).addEventListener('change', e => { try { localStorage.setItem(id, e.target.checked ? '1' : '0'); } catch (x) {} sync(id); });
    ui();
    if (anyOn()) setTimeout(() => sync(), 1500);   // kept on from the last time: a new session
  }
  (window.SET_MAIN_END = window.SET_MAIN_END || []).push(['DEBUGGING', [['dbgAll', 'turn complete logging on (=)'], ...ITEMS.map(([id, l]) => [id, l]), ['dbgState', 'status', 1]]]);
  if (document.readyState !== 'loading') rows(); else addEventListener('DOMContentLoaded', rows);
})();
