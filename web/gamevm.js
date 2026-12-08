// Game-code mode: the enemies are driven by the game's own MIPS, not by a port.
//
// mipsvm.js interprets the retail executable from a recomp savestate (RAM, scratchpad, CPU/COP0/GTE,
// I_STAT/I_MASK, root counters; the OpenBIOS ROM behind the BIOS calls) and runs the real main loop
// head to head, 0x8006D3DC, once per game frame. Measured against the recomp's own frame ring
// (re-decomp/notes/enemy-ai.md, "Running the game's own code"): every compared actor field is exact for
// 239 frames of a natural walk-in (wake, approach, grab, release) and 69 frames of a chase.
//
// The VM runs in a Web Worker (gvmworker.js). A frame costs ~40 ms of interpretation; on the page's own thread
// that left no time to draw between frames. The worker steps whole game frames (never faster than 30 per second,
// so every frame-counted timer and reaction is the game's) and posts a snapshot after each:
//   actor +0x198/+0x19C/+0x1A0  position (world units, the viewer's own)      +0x1C6  facing (4096 = turn)
//   actor +0x85E               committed clip (the exporter's clip number)   +0x29   awake
//   each part's GsCOORDINATE2 chain (the game's pose, after its own sequencer 8007EC74 has run)
//   0x800A89C8/CC/D0, 0x800A89F6  player position and facing; HP 0x800A8974, ammo
// The page only DRAWS, blending between the last two snapshots at display rate (gvmBlend), so the picture is
// smooth and one game frame behind the game. The player moves by the PSX pad: I/K/J/L = up/down/left/right,
// U = R1 aim, O = circle fire; or by fps.js.
//
// Everything runs from the recomp's own files through serve.py (/recomp/save/<n>, /recomp/bios);
// nothing from the disc is copied into the viewer.
const GVM = {on: false, worker: null, n: 0, frames: 0, ms: 0, room: '', map: new Map(), jsz: 0,
             A: null, B: null, L: null, H: [], ck: null, alpha: 1, tB: 0, dt: 0, pad: -1};

function gvmStart(slot, fpsMode, route, title, sel, state) {   // state: a viewer savestate (ArrayBuffer, savemenu.js) instead of the recomp slot
  gvmStopWorker();
  // The sound output is made now, before the game runs (user 2026-11-24: the first click on PRESS START played its sound
  // cut, the next ones in full). It used to be made by the first sound the worker sent: in the app nothing else makes it
  // (the viewer's sound box does), so PRESS START's own sound waited for the context and the worklet module, and its
  // start was lost (measured: 160 ms at peak 0.25 against 220 ms at 0.34 with the output made beforehand).
  if (!GVM.au) gvmAudio(new Int16Array(0));   // the node calls gvmAudioPort once it exists
  return new Promise((res, rej) => {
    const w = new Worker('gvmworker.js?v=1796581200' + (window.GVMMV ? '&mv=' + encodeURIComponent(window.GVMMV) : ''));
    GVM.worker = w; GVM.rkAck = null; GVM.A = GVM.B = GVM.L = GVM.P = null; GVM.H = []; GVM.ck = null; GVM.dt = 0; GVM.map.clear(); GVM.pad = -1;
    GVM.rst = null; GVM.rstB = {}; GVM.want = null; GVM.vramPend = null;   // a new worker numbers its room-object restarts from 1 again
    w.onmessage = e => {
      const m = e.data;
      if (m.type === 'started') { Object.assign(GVM, {on: true, room: m.room, n: m.n, jsz: m.jsz, jse: m.jse, frames: 0, xhair: m.xhair}); gvmInfo(); res(); }
      else if (m.type === 'frame') { gvmFrame(m); gvmLoadTextOff(); }
      else if (m.type === 'pcm') gvmAudio(m.pcm);
      else if (m.type === 'sndBanks') { if (typeof mixBanks === 'function') mixBanks(m); }
      else if (m.type === 'rumble') { if (typeof padMotor === 'function') padMotor(m.k, m.s, m.n); }   // rumble.js
      else if (m.type === 'tparTex') { if (typeof tparTexIn === 'function') tparTexIn(m); }   // titlepar.js
      else if (m.type === 'fmv') gvmMovie(m.n, m.frames, m.file, m.fps);
      else if (m.type === 'loadText') gvmLoadText(m);
      else if (m.type === 'state') { if (GVM.onState) GVM.onState(m); }   // F6: the savestate asked for (savemenu.js)
    else if (m.type === 'loadDim') gvmLoadDim(m);
      else if (m.type === 'blay') gvmInfo('beta enemy layouts: no demo disc data (models/demo/ROOMENV_BLAY.bin), the rooms stay retail');
      else if (m.type === 'b74') gvmInfo('beta crash site (7/4): no demo disc data (models/demo/STGBG7_4.bin), 7/4 stays retail');
      else if (m.type === 'warped' && !m.ok) gvmInfo('room warp to ' + m.to + ' failed: ' + (m.why || 'this room has no transition table'));
      else if (m.type === 'error') { const was = GVM.on; gvmStopWorker(); if (was) { gvmInfo('stopped: ' + m.message); if (window.uiFold) uiFold(false); } else rej(new Error(m.message)); }
    };
    w.onerror = e => { gvmStopWorker(); rej(new Error(e.message || 'worker failed')); };
    GVM.sr = null; GVM.loading = false; gvmAudioPort();
    const box = document.getElementById('gvmJsZ'), boxE = document.getElementById('gvmJsE');
    w.postMessage({type: 'start', hq: gvmHq(), mix: gvmOpt('gvmMix', false), slowMusic: gvmOpt('gvmSlow', false), diePace: gvmOpt('gvmDiePace', true), readOver: gvmOpt('gvmReadOver', false), readExit: gvmOpt('readExit', true), menuHD: gvmOpt('menuHD', true), menuWide: gvmOpt('menuWide', true), mapHD: gvmOpt('mapHD', gvmOpt('menuHD', true)), msgLang: (() => { try { return localStorage.getItem('msgLang'); } catch (e) { return null; } })(), cpu: gvmCpu(), roomSpeed: gvmOpt('roomSpeed', true), clock: GVM.clockTest || null, jit: gvmOpt('gvmJit', true), slot, jsz: !!(box && box.checked), jse: !!(boxE && boxE.checked), fps: !!fpsMode, lkSteps: gvmOpt('lkSteps', true), propSide: gvmOpt('propSide', true), docEN: gvmOpt('docEN', true), docSrc: (() => { try { return localStorage.getItem('docSrc') || 'en'; } catch (e) { return 'en'; } })(), cvVapour: gvmOpt('cvVapour', true), re2Crawl: gvmOpt('re2Crawl', false), zjaw: gvmOpt('zJaw', true), zFeet: gvmOpt('zFeet', true), nativeRender: gvmOpt('gvmNative', false), betaWin02: gvmOpt('betaWin02', false), beta74: gvmOpt('beta74', false), betaLayout: gvmOpt('betaLayout', false), betaKeyHint: gvmOpt('betaKeyHint', false), betaAlarm: gvmOpt('betaAlarm', false), m36Fall: gvmOpt('m36Fall', false), betaLicker: gvmOpt('betaLicker', false), betaTheater: gvmOpt('betaTheater', false), betaDocs: gvmOpt('betaDocs', false), betaCode: window.betaCodeOn ? betaCodeOn() : {}, betaVT: Object.fromEntries((window.GVM_VT || []).map(k => [k, gvmOpt(k, false)])), xaFull: gvmOpt('xaFull', true), fastCd: gvmOpt('fastCd', true), hp3d: gvmOpt('hp3d', true), titlePar: gvmOpt('titlePar', true), walls: nav.walls, route: route || [], title: !!title, sel: sel || null, state: state || null}, state ? [state] : []);
  });
}
// A movie the game started (worker hook on 80014948): fmv/MOV_n.mp4 full screen, or black for its length (15 fps) if it
// is missing. Space, Enter, Esc or a click skips it; the game resumes when it ends. The keys are taken by one window
// capture listener installed before every other script's (gamevm.js loads before fps.js), on keydown and keyup both:
// a per-movie listener came after fps.js's, which swallows Enter, and a focused button turned Space's keyup into a click.
// The loading lines (worker loadTextHook, TEST.BIN 8008FB60(k, n)): band k of the game's own ITEMDAT.DAT record 0x51
// (models/loadtext.png, its CLUT 320,497) on black, 256 x 40 at (ox + 80, oy + 180) of the 320 x 240 picture, held until
// the next band or until the worker's next frame (the load pass is over and the game draws again).
const LOAD_TEXT = {img: null, c: null};
function gvmLoadText(m) {
  const L = LOAD_TEXT;
  if (!L.img) { L.img = new Image(); L.img.src = 'models/loadtext.png?v=1791335000'; }
  if (!L.c) {
    L.c = document.createElement('canvas'); L.c.width = 320; L.c.height = 240;
    L.c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;background:#000;z-index:59;object-fit:contain;image-rendering:pixelated;pointer-events:none';
  }
  const draw = () => {
    const g = L.c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 320, 240);
    if (L.img.naturalWidth) g.drawImage(L.img, 0, m.k * 40, 256, 40, (m.ox | 0) + 80, (m.oy | 0) + 180, 256, 40);
  };
  if (L.img.complete) draw(); else L.img.onload = draw;
  if (!L.c.parentNode) document.body.appendChild(L.c);
  L.f = GVM.frames;
}
function gvmLoadTextOff() { const L = LOAD_TEXT; if (L.c && L.c.parentNode && GVM.frames !== L.f) { L.c.remove(); clearTimeout(L.dim); } }
// The last line's fade (worker hook on 800734BC): after `first` VBlanks, every `every` VBlanks the whole screen is drawn
// onto itself through an opaque SPRT of colour rgb, i.e. each 15-bit pixel c (5 bits a channel) becomes c * rgb >> 7, and
// a texel of 0 (the black around the line) is not drawn. Then `off` VBlank later SetDispMask(0): black until the room.
function gvmLoadDim(m) {
  const L = LOAD_TEXT; if (!L.c || !L.c.parentNode) return;
  // timed from the message, not chained (chained timeouts drifted: 12 steps took 0.74 s instead of 0.6 s, measured)
  const vb = 1000 / 59.94, g = L.c.getContext('2d'), t0 = performance.now(); let k = 0;
  const at = i => t0 + (i < m.steps ? m.first + m.every * (i + 1) : m.first + m.every * m.steps + m.off) * vb;
  clearTimeout(L.dim);
  const step = () => {
    if (!L.c.parentNode) return;
    if (k < m.steps) {
      const id = g.getImageData(0, 0, 320, 240), d = id.data;
      for (let o = 0; o < d.length; o += 4) {
        const r = d[o] >> 3, gg = d[o + 1] >> 3, b = d[o + 2] >> 3;
        if (!(r | gg | b)) continue;
        for (let j = 0; j < 3; j++) { const c = (d[o + j] >> 3) * m.rgb >> 7; d[o + j] = c << 3 | c >> 2; }
      }
      g.putImageData(id, 0, 0); k++;
      L.dim = setTimeout(step, Math.max(0, at(k) - performance.now()));
    } else { g.fillStyle = '#000'; g.fillRect(0, 0, 320, 240); }
  };
  L.dim = setTimeout(step, Math.max(0, at(0) - performance.now()));
}
// The power-on Capcom movie (CAPCOM30) is shown as the Capcom still instead (user 2026-10-13: "replace the very first FMV
// with Capcom logo with a static image of Capcom logo that is used in the demo branch"). The still is the game's own:
// TITLE.BIN mode 3 (the attract demo's exit, the only boot path the demo branch has) draws it; fmv/CAPCOM_STILL.png is
// that frame from the VM (gvmworker.js, titleBootHook off, tools/vm/capstill_pre.js, 2026-10-13), 320x240, white with the two
// right columns black as the game leaves them. Its timing is mode 3's, measured in VBlanks on the same run: a 4-step fade
// in over 6, held 503, a 16-step fade out over 16 (525 = 8.76 s). The game's own sequence then goes on as before:
// the violence warning, the headphones notice, the title. localStorage gvmCapMovie = 1 plays the movie again.
// NOT THE GAME: on a wider screen the sides are the still's own white (248), not black pillars (user 2026-10-23: "make
// white extensions at the sides of it to accommodate for 16:9"), and the two black right columns the game leaves are
// painted that white too, or they stood as a black line between the picture and the side. The fades take the sides along.
// NOT THE GAME (user 2026-11-24: "hold Capcom title card for 2 seconds"): hold 120 VBlanks (2.0 s) instead of the
// game's 503; 503 = the game's own timing. The fades stay the game's. Then (user 2026-11-24: "the initial Capcom white
// screen should be 2 seconds long"): 98 so the whole white screen, fades included, is 120 VBlanks = 2.0 s.
const CAPSTILL = {in: 6, hold: 98, out: 16, white: 'rgb(248,248,248)'};
function gvmCapStill() {
  const w = GVM.worker, vb = 1000 / 59.94, c = CAPSTILL; let done = false, tm = null;
  const im = document.createElement('canvas'); im.width = 320; im.height = 240;
  const src = new Image(); src.src = 'fmv/CAPCOM_STILL.png';
  im.style.cssText = `position:fixed;inset:0;width:100%;height:100%;background:${c.white};z-index:60;object-fit:contain;image-rendering:pixelated;cursor:none;opacity:0;transition:opacity ${c.in * vb}ms steps(4,end)`;
  const end = () => {
    if (done) return; done = true; clearTimeout(tm); im.remove(); GVM.movie = null; GVM.movieEnd = null;
    if (w && GVM.worker === w) w.postMessage({type: 'fmvDone'});
  };
  const run = () => {
    im.style.opacity = '1';
    tm = setTimeout(() => { im.style.transition = `opacity ${c.out * vb}ms steps(16,end)`; im.style.opacity = '0'; tm = setTimeout(end, c.out * vb); }, (c.in + c.hold) * vb);
  };
  im.onclick = end;
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  document.body.appendChild(im); GVM.movie = im; GVM.movieEnd = end;
  src.decode().then(() => { const g = im.getContext('2d'); g.drawImage(src, 0, 0); g.fillStyle = c.white; g.fillRect(318, 0, 2, 240); },
                    () => { im.style.background = '#000'; })
    .then(() => requestAnimationFrame(() => requestAnimationFrame(run)));
}
// NOT THE GAME (BUGS 6): English subtitles over a movie (the discs burn Japanese in, vertically), timed by the user in
// Aegisub (captures/cutscenes_aegisub/fmv, tools/fmv_subs.py -> fmv/subs.json, seconds of the movie's own clock). Drawn
// in the EU font as the cutscene captions are (msgEncode / msgSub: centred, two lines a page); a line wider than 38
// glyphs wraps at a space, and a text of more than one page turns its pages evenly over the line's time. A 320-wide
// canvas over the video, as wide as the movie's picture (object-fit contain; MOV_1 is 320x192), the text as far from
// its foot as from a 240-line screen's. Option gvmFmvSubs, on by default. Returns a stop.
const FMV_SUBS = {p: null, j: null}, FMV_EU = {};
function fmvSubsLoad() {
  if (!FMV_SUBS.p) FMV_SUBS.p = fetch('fmv/subs.json?v=1793950001').then(r => r.ok ? r.json() : {}).catch(() => ({})).then(j => (FMV_SUBS.j = j));
  return FMV_SUBS.p;
}
// Double subtitles (user 2026-11-01: "fix double subtitles in fmv"). The JP disc's movies have the Japanese lines burned
// into the picture, so an English line drawn over them showed both. The EU disc carries the same ten movies with the
// same frames and the same sound (measured 2026-11-01: equal length, audio correlation 1.0, frames differ only where
// the JP text is burned in) and no text at all. Rule: when an English line will be drawn over a movie (fmv/subs.json
// with the movie subtitles on, or a scene copy's lines with the edited subtitles on), the movie comes from fmv_eu/ (the
// EU disc's copy, made by the import's "[EU] movies without burned-in text" step); otherwise, or when that copy is not
// there, the game's own movie. Inside a movie fmv/subs.json wins over the scene copy (gvmmsg.js msgEditMovie draws
// nothing while fmvSubs has lines for it: the same lines, timed twice). NOT THE GAME.
function fmvEnglish(name, n) {
  const j = FMV_SUBS.j;
  if (gvmOpt('gvmFmvSubs', true) && j && (j[name] || []).length) return true;
  return n >= 0 && typeof msgEditMovieLines === 'function' && msgEditMovieLines(n);
}
// The import writes the movies as VP9 WebM (pipeline gs_movies.py, user 2026-11-24 "lossy but high quality": CRF 8,
// worst frame 44.8 dB against the old MP4's 32.9); a .webm is played where it exists, else the .mp4 (an older import).
const FMV_HAVE = {};
function fmvHave(u) {
  if (!(u in FMV_HAVE)) FMV_HAVE[u] = fetch(u, {headers: {Range: 'bytes=0-1'}}).then(r => { try { if (r.body) r.body.cancel(); } catch (e) {} return r.ok; }).catch(() => false);
  return FMV_HAVE[u];
}
async function fmvFile(mp4) { const w = mp4.replace(/\.mp4$/, '.webm'); return (await fmvHave(w)) ? w : mp4; }
async function fmvPick(name, n) { return fmvFile(await fmvPickMp4(name, n)); }
async function fmvPickMp4(name, n) {
  const base = 'fmv/' + name + '.mp4', eu = 'fmv_eu/' + name + '.mp4';
  if (name === 'CAPCOM30') return base;
  await fmvSubsLoad();
  if (!fmvEnglish(name, n)) return base;
  if (!(name in FMV_EU)) FMV_EU[name] = fmvHave(eu.replace(/\.mp4$/, '.webm')).then(ok => ok || fmvHave(eu));
  return (await FMV_EU[name]) ? eu : base;
}
function fmvSubs(v, name, z) {
  if (!gvmOpt('gvmFmvSubs', true) || typeof msgSub !== 'function') return () => {};
  if (typeof msgLoad === 'function') msgLoad();
  fmvSubsLoad();
  const cv = document.createElement('canvas'), g = cv.getContext('2d'); cv.width = 320; cv.height = 240;
  cv.style.cssText = `position:fixed;inset:0;width:100%;height:100%;z-index:${z};object-fit:contain;image-rendering:pixelated;pointer-events:none`;
  document.body.appendChild(cv);
  let rows = null, key = '', live = true;
  FMV_SUBS.p.then(j => { rows = j[name] || []; if (rows.length) v.dataset.fmvSubs = '1'; });   // msgEditMovie / events.js leave it to us
  const wrap = s => s.split('\n').flatMap(l => { const o = []; let c = ''; for (const w of l.trim().split(/\s+/)) { if (c && (c + ' ' + w).length > 38) { o.push(c); c = w; } else c = c ? c + ' ' + w : w; } return o.concat(c ? [c] : []); });
  const tick = () => {
    if (!live) return;
    if (!v.isConnected) { cv.remove(); return; }
    const t = v.currentTime, r = rows && rows.find(q => t >= q[0] && t < q[1]);
    let k = '', L = [];
    if (r) { L = wrap(r[2]); const P = Math.ceil(L.length / 2), pg = Math.min(P - 1, Math.floor((t - r[0]) / (r[1] - r[0]) * P)); L = L.slice(2 * pg, 2 * pg + 2); k = L.join('\n'); }
    const H = v.videoWidth ? Math.round(320 * v.videoHeight / v.videoWidth) : 240;
    if (cv.height !== H) { cv.height = H; key = ''; }
    if (k + !!MSG.font !== key) {
      key = k + !!MSG.font; g.clearRect(0, 0, 320, H);
      if (k && MSG.font) for (const q of msgSub({codes: msgEncode(k).codes, page: 0}, 0, 0)) msgGlyph(g, Object.assign(q, {y: q.y + H - 240}));
      else if (k) { g.font = '12px sans-serif'; g.textAlign = 'center'; g.fillStyle = '#fff'; L.forEach((l, i) => g.fillText(l, 160, H - 35 + 14 * (i - L.length + 1))); }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return () => { live = false; cv.remove(); };
}
function gvmMovie(n, frames, file, fps) {
  if (file === 'CAPCOM30' && !gvmOpt('gvmCapMovie', false)) return gvmCapStill();
  fps = fps || 15; file = file || (n >= 0 ? 'MOV_' + n : null);
  const v = document.createElement('video'), w = GVM.worker; let done = false, tm = null, subs = () => {};
  v.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;background:#000;z-index:60;object-fit:contain;cursor:none';
  const end = () => {
    if (done) return; done = true; clearTimeout(tm); v.remove(); subs(); GVM.movie = null; GVM.movieEnd = null;
    if (w && GVM.worker === w) w.postMessage({type: 'fmvDone'});
  };
  const hold = () => { v.removeAttribute('src'); clearTimeout(tm); tm = setTimeout(end, Math.max(1, frames) / fps * 1000); };
  v.onclick = end; v.onended = end; v.onerror = hold;
  // The player stops after the table's frame count (0x800A3744 + 12n), not at the end of the file: every extracted
  // MOV_n.mp4 has 5 frames more than its count, and MOV_4 (the ending, 1884 frames = 125.6 s) runs on into the Capcom
  // logo from frame 1889 to 2114 (140.9 s), which the game never shows - it goes to the staff roll (user report
  // 2026-10-12). Checked per video frame (requestVideoFrameCallback), timeupdate as the fallback.
  const cap = Math.max(1, frames) / fps, past = t => { if (t >= cap - 0.5 / fps) end(); };
  if (file && v.requestVideoFrameCallback) { const f = (now, md) => { if (done) return; past(md.mediaTime); if (!done) v.requestVideoFrameCallback(f); }; v.requestVideoFrameCallback(f); }
  else v.ontimeupdate = () => past(v.currentTime);
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  if (file) fmvPick(file, n).then(u => { if (done) return; v.src = u; v.autoplay = true; v.play().catch(() => { v.muted = true; v.play().catch(hold); }); }); else hold();   // fmvPick: the copy without burned-in text under English lines
  document.body.appendChild(v); GVM.movie = v; GVM.movieEnd = end;
  if (file) subs = fmvSubs(v, file, 61);
  if (n >= 0 && typeof msgEditMovie === 'function') { const s0 = subs, s1 = msgEditMovie(n, v); subs = () => { s0(); s1(); }; }
}
for (const t of ['keydown', 'keyup'])
  addEventListener(t, e => {
    if (!GVM.movieEnd || (window.LV && LV.open) || (e.code !== 'Space' && e.code !== 'Enter' && e.code !== 'Escape')) return;   // the level select's keys over a movie
    e.preventDefault(); e.stopImmediatePropagation();
    if (t === 'keydown' && !e.repeat) GVM.movieEnd();
  }, true);
// Pause (NOT THE GAME, user 2026-10-22: "pause button to pause the game and all the sounds that it makes"): Pause/Break,
// or P in game mode, holds the VM (gvmworker.js userPause), suspends the sound output (the mirror SPU with XA and Steam
// Audio all play in GVM.au.ctx) and any playing movie, and shows PAUSED; the key again or a click resumes, and the
// worker's clocks restart from then as after the F10 menu.
const GVM_PAUSE = {on: false, el: null, media: [], menu: false, mmedia: []};
// The F10 / F6 / F9 menus hold the VM (gvmworker.js menuPause) but used to leave the sound output running: the mirror SPU
// in the audio worklet keeps playing every voice that was keyed on (no key-off comes while the VM waits), so a held note
// or the music's current samples looped under the menu (user 2026-11-01: "When I press F10, stop the sound, it loops
// now"). gvmAudioHold suspends the same outputs as the pause key while a menu is open (settings.js / savemenu.js pause);
// closing resumes them unless the pause key still holds the game. The worker restarts its clocks as before.
function gvmAudioHold(on) {
  const P = GVM_PAUSE; on = !!on; if (on === P.menu) return; P.menu = on;
  if (P.on) return;                                                  // the pause key holds the sound already
  if (typeof padRumbleHold === 'function') padRumbleHold(on);        // rumble.js: the pads too (user 2026-11-29)
  for (const ctx of [GVM.au && GVM.au.ctx, typeof XA_CTX !== 'undefined' && XA_CTX])
    if (ctx) (on ? ctx.suspend() : ctx.resume()).catch(() => {});
  if (on) { P.mmedia = [...document.querySelectorAll('video, audio')].filter(v => !v.paused); P.mmedia.forEach(v => v.pause()); }
  else { P.mmedia.forEach(v => v.play().catch(() => {})); P.mmedia = []; }
}
function gvmPause(on) {
  const P = GVM_PAUSE; if (on === P.on || (on && !(GVM.on && GVM.worker))) return;
  P.on = on; if (GVM.worker) GVM.worker.postMessage({type: 'userPause', on});
  if (typeof padRumbleHold === 'function' && (on || !P.menu)) padRumbleHold(on);   // rumble.js: the pads pause with the sound
  for (const ctx of [GVM.au && GVM.au.ctx, typeof XA_CTX !== 'undefined' && XA_CTX])   // XA_CTX: events.js voice lines
    if (ctx && (on || !P.menu)) (on ? ctx.suspend() : ctx.resume()).catch(() => {});   // a menu still open keeps it held (gvmAudioHold)
  if (on) {
    P.media = [...document.querySelectorAll('video, audio')].filter(v => !v.paused); P.media.forEach(v => v.pause());
    if (document.pointerLockElement) document.exitPointerLock();
  } else { P.media.forEach(v => v.play().catch(() => {})); P.media = []; }
  if (!P.el) {
    P.el = document.createElement('div');
    P.el.style.cssText = 'position:fixed;inset:0;z-index:70;display:none;flex-direction:column;align-items:center;justify-content:center;background:rgba(0,0,0,.55);' +
      'color:#ddd;font:600 32px/1.4 sans-serif;letter-spacing:.3em;text-align:center;cursor:pointer;user-select:none';
    P.el.innerHTML = 'PAUSED<div style="font-size:13px;letter-spacing:.05em;font-weight:400;color:#999">P or Pause to resume</div>';
    P.el.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); gvmPause(false); });
    document.body.appendChild(P.el);
  }
  P.el.style.display = on ? 'flex' : 'none';
}
addEventListener('keydown', e => {
  if (e.code !== 'Pause' && e.code !== 'KeyP') return;
  if (!GVM.on || /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName)) return;
  e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) gvmPause(!GVM_PAUSE.on);
}, true);
// CPU speed (gvmworker.js cpuSet), 100% by default (150% was the default for a day; the user found the game unnaturally
// fast at it, 2026-10-04): measured in C/0AD 24.1 frames/s at 100%, 29.6 at 150%, 29.5 at 200%
function gvmCpu() { try { const v = +localStorage.getItem('gvmCpu'); return v >= 1 && v <= 4 ? v : 1; } catch (e) { return 1; } }
// NOT THE GAME (option coastFade, default on; user 2026-11-02: "the transition to the coast could be a little bit longer,
// like a second or two longer with slow fade in"). After the fall (6/0 first visit, room key 6/0i) the game holds black
// ~66 VBlanks, cuts straight to the shore (the first frame keyed 6/0) and opens its letterbox bands in 62 VBlanks.
// Here a black layer over everything (HUD and text too) stays on COAST_FADE.hold VBlanks of drawn game time after the cut,
// then fades out over COAST_FADE.len (smoothstep). Game time, so a pause or a hold stops it with the picture.
// The HUD layer (#fpsHud: HUD, bands, crosshair, text) stays hidden until the fade has finished (user 2026-11-02:
// "don't show the hud until fade in finishes, and make fade in slower + 2 seconds": len 110 -> 230).
const COAST_FADE = {hold: 40, len: 230, prev: null, vb0: null, el: null, hid: false};
function gvmCoastFade() {
  const F = COAST_FADE, A = GVM.A, B = GVM.B || A, P = GVM.P;
  let a = 0;
  if (P && P.rk) {
    if (F.prev === '6/0i' && P.rk === '6/0' && document.getElementById('coastFade')?.checked !== false) F.vb0 = P.vb;
    if (P.rk !== '6/0') F.vb0 = null;
    F.prev = P.rk;
  }
  if (F.vb0 !== null && A) {
    const d = A.vb + (B.vb - A.vb) * (GVM.alpha || 0) - F.vb0, t = Math.max(0, Math.min(1, (d - F.hold) / F.len));
    a = 1 - t * t * (3 - 2 * t);
    if (t >= 1) F.vb0 = null;
  }
  const hide = F.vb0 !== null;
  if (hide !== F.hid) { F.hid = hide; const h = document.getElementById('fpsHud'); if (h) h.style.visibility = hide ? 'hidden' : ''; }
  if (!F.el) {
    if (!a) return;
    F.el = document.createElement('div'); F.el.id = 'coastFadeLayer';
    F.el.style.cssText = 'position:fixed;inset:0;background:#000;pointer-events:none;z-index:60;opacity:0';
    document.body.appendChild(F.el);
  }
  F.el.style.opacity = a ? a.toFixed(3) : '0';
  F.el.style.display = a ? '' : 'none';
}
function gvmOpt(k, def) { try { const v = localStorage.getItem(k); return v === null ? def : v === '1'; } catch (e) { return def; } }
function gvmHq() { try { return localStorage.getItem('gvmHq') !== '0'; } catch (e) { return true; } }
function gvmStopWorker() {
  if (GVM_PAUSE.on) gvmPause(false);
  GVM.on = false;
  // the game's root scale and part bytes go; an item also goes back to its spawn (a pickup hung it in front of the view)
  // with its own turns, since the game's root matrix also turned it about X and Z
  for (const a of evActors) {
    a.gvmHide = null; if (!a.o) continue;
    a.o.scale.set(1, 1, 1);
    if (a.e.rot) { a.o.position.set(a.e.x, a.e.y, a.e.z); evRootRot(a.o, a.e.rot); a.o.visible = !a.e.hidden; }
    else { a.o.updateMatrix(); const m = a.o.matrix.elements; a.o.rotation.set(0, Math.atan2(m[8], m[0]), 0); }   // the yaw of R
    if (a.revPose === a.gvmPose) a.revPose = null;                     // the viewer's own pose takes over again
  }
  if (GVM.att) for (const o of GVM.att.values()) o.visible = false;
  if (GVM.worker) { GVM.worker.terminate(); GVM.worker = null; }
  // a movie or the Capcom still on screen ends with the game (user 2026-11-25: the level select started during the first
  // FMV and the movie went on playing over the new level, on the page and in the headset). After the worker is gone, so
  // its end() posts no fmvDone; removing the <video> pauses it.
  { const mv = GVM.movie; if (GVM.movieEnd) GVM.movieEnd(); if (mv && mv.pause) try { mv.pause(); } catch (e) {} }
  if (GVM.au && GVM.au.node) GVM.au.node.port.postMessage('flush');
}

// Sound: a mirror of the worker's SPU (gvmspu.js) runs here, on the audio thread, and makes the output itself. The
// worker logs every SPU input with its sample clock and posts the log each VBlank ('ops'); the mirror replays it a little
// behind. The audio thread runs at real-time priority, so CPU load or a stalled VM no longer starves the output.
// The lead (how early a VBlank's inputs arrive) swings ~35 ms by itself: the VM runs a pass's two VBlanks in a few ms and
// then waits, so the floor of the lead over the last second is what is held: at 20 ms (LAT), moved at most 3% of the
// worker's time (key-ons run 3% early or late while it moves). A batch that comes late anyway plays at once (its key-ons
// late by that much): after a worker stall under 200 ms (GC, a JIT compile) its VBlanks catch up with the wall clock
// (mipsvm nextVbT) and the batches are on time again, so the mapping stays. It re-anchors only when the worker's clock
// really fell behind: a batch over 200 ms late (mipsvm drops the VBlanks of a longer stall) or late for 250 ms running.
// The other way, when the output itself paused (the audio thread or device stopped, seen once for ~1 s at a time in
// the app's browser pane: no underrun is counted, the output just resumes behind), the floor of the last quarter- to
// half-second sits far above the target; over 100 ms above, the mapping jumps back at once (the skipped inputs apply
// together: notes that ended in the gap key on and off in one go) instead of trailing the picture for ~20 s at 3%.
// Before (2026-10-13): every batch under 5 ms re-anchored to a 40 ms lead, and the 3% catch-up pinned the swing's top,
// so its bottom sat at ~14 ms: a re-anchor every 10-15 s in steady play, each moving all later key-ons ~40 ms at once
// (an audible stumble in the music), mostly for batches that were still on time. Until the worker's direct port is up,
// plain PCM chunks play from a queue.
const GVM_WORKLET = `const FADE = 1764, LAT = 882, LO = 220, RE = 1764, LATE = 8820, CATCH = 4410, LMAX = 44100, WIN = 11025;   // floor 5-20 ms; re-anchor to 40 ms over 200 ms late or 100 ms over the floor
class P extends AudioWorkletProcessor {
  constructor() { super(); this.spu = null; this.q = []; this.off = 0; this.pPrev = 0; this.pad = 0; this.hold = true; this.wb = []; this.lateP = null;
    this.st = {late: 0, shrink: 0, stretch: 0, slip: 0, slipMax: 0, skip: 0, skipMs: 0, floor: 0, big: 0, batches: 0, lead: 0, lateMs: 0, leadMax: 0,
      cdW: 0, cdWs: 0, cdM: 0, cdMs: 0, cdMmax: 0};                                                // CD/XA ring gaps (cdGap)
    this.pq = []; this.pn = 0; this.po = 0; this.go = false;                                      // PCM queue (before the mirror)
    this.F = null; this.saOn = false; this.saBlk = 0; this.saPort = null;                          // Steam Audio (not the game)
    const take = e => { const d = e.data;
      if (d === 'flush') { this.spu = null; this.q = []; this.hold = true; this.pq = []; this.pn = this.po = 0; this.go = false; return; }
      if (d === 'stat') { const S = this.spu, ch = new Array(9).fill(0); const tags = []; if (S && !this.hold) for (let i = 0; i < 24; i++) if (S.v[i].active) { ch[S.vtag[i] & 15]++; tags.push(S.vtag[i]); }
        const F = this.F, sa = F ? {on: this.saOn, simOk: F.simOk, rt: F.rt.map(x => +x.toFixed(3)), live: Array.from(F.live.subarray(0, F.ns)), pos: S ? Array.from(S.saPos.subarray(0, 9)).concat(Array.from(S.saPos.subarray(48, 52))) : null, vox: S ? Array.from(S.saVox) : null, occ: [0, 1, 2].map(k => +F.sim[k * 8].toFixed(3)), simMs: F.simMs} : null;
        this.port.postMessage(Object.assign({mirror: !!S && !this.hold, q: this.q.length, fr: currentFrame, sr: sampleRate, ch, tags, pr: S && !this.hold ? S.pos - this.off : null, sa}, this.st)); return; }   // pr: the worker clock rendered at frame fr
      if (d && d.port) { d.port.onmessage = take; return; }                                    // the worker's direct line (skips the main thread)
      if (d instanceof Int16Array) { this.pq.push(d); this.pn += d.length >> 1; while (this.pn - this.po > 22050 && this.pq.length > 1) { this.pn -= this.pq[0].length >> 1; this.pq.shift(); this.po = 0; } return; }
      if (d.saMod) { this.saInit(d.saMod); return; }
      if (d.saOn !== undefined) { this.saOn = !!d.saOn; if (this.saOn) this.saReset(); return; }
      if (d.saPort) { this.saPort = d.saPort; this.saPort.onmessage = ev => this.saSim(ev.data); return; }
      if (d.gain) { this.gain = d.gain; if (this.spu) { this.spu.lim = d.gain.lim !== false; this.spu.setGain(d.gain.ch, d.gain.rules, d.gain.solo); this.spu.setEq(d.gain.eq, d.gain.meq); this.spu.setShape(d.gain.w, d.gain.mw, d.gain.dyn, d.gain.mdyn); } return; }   // the mixer's channel gains (sound.js)
      // a hold fades the mirror out over FADE samples instead of cutting it (user 2026-11-24: "abrupt sound cuts" on room
      // changes): the voices it has ring on with a falling gain, then silence; the next snapshot fades back in
      if (d.hold) { this.q = []; if (this.spu && !this.hold && !(this.fo > 0)) this.fo = FADE; else if (!(this.fo > 0)) this.hold = true; return; }
      if (d.state) {                                                // a snapshot of the worker's SPU at its clock p
        if (!this.spu) this.spu = new SPU(() => {});
        if (this.gain) { this.spu.lim = this.gain.lim !== false; this.spu.setGain(this.gain.ch, this.gain.rules, this.gain.solo); this.spu.setEq(this.gain.eq, this.gain.meq); this.spu.setShape(this.gain.w, this.gain.mw, this.gain.dyn, this.gain.mdyn); } else this.spu.setGain(null, []);
        this.spu.setState(d.state); this.spu.pos = 0; this.off = -d.p; this.pPrev = d.p; this.pad = RE; this.q = []; this.hold = false; this.fo = 0; this.fi = FADE; this.wb = []; this.lateP = null; this.cdt = null;
        this.pq = []; this.pn = this.po = 0; return;
      }
      if (!this.spu || this.hold) return;
      if (d.ops) this.q.push({ops: d.ops, side: d.side, i: 0});
      const lead = this.pPrev + this.off - this.spu.pos + this.pad, st = this.st;   // how early this VBlank's first input arrived
      st.batches++; st.lead = lead; if (lead > st.leadMax) st.leadMax = lead;
      if (lead < -LATE || (lead < 0 && this.lateP !== null && d.p - this.lateP > WIN)) {   // the worker's clock fell behind: re-anchor
        this.off += RE - lead; st.late++; st.lateMs = Math.round((RE - lead) / 44.1); this.wb = []; this.lateP = null; }
      else if (lead > LMAX) { this.off -= lead - RE; st.big++; this.wb = []; this.lateP = null; }
      else {
        if (lead < 0) { st.slip++; if (-lead > st.slipMax) st.slipMax = -lead; if (this.lateP === null) this.lateP = this.pPrev; }   // late: its inputs apply at once (process)
        else this.lateP = null;
        // the floor: the lowest lead in the last 4 quarter-seconds of the worker's clock (a late batch counts as 0, so
        // one stall does not stretch the next second), kept without off so a move of off moves it too
        const e = Math.max(lead, 0) - this.off, b = Math.floor(d.p / WIN), W = this.wb, w = W[W.length - 1];
        if (w && w[0] === b) { if (e < w[1]) w[1] = e; } else { W.push([b, e]); if (W.length > 4) W.shift(); }
        let m = Infinity; for (const x of W) if (x[1] < m) m = x[1];
        m += this.off; st.floor = m;
        const m2 = W.length >= 2 ? Math.min(W[W.length - 1][1], W[W.length - 2][1]) + this.off : -Infinity;
        const r = Math.max(1, Math.round((d.p - this.pPrev) * 0.03));   // 3% of the worker's time since the last batch
        if (m2 > LAT + CATCH) { this.off -= m2 - RE; st.skip++; st.skipMs = Math.round((m2 - RE) / 44.1); this.wb = []; }   // the output paused: catch up
        else if (m > LAT) { const k = Math.min(r, m - LAT); this.off -= k; st.shrink += k; }
        else if (m < LO) { const k = Math.min(r, LO - m); this.off += k; st.stretch += k; }
      }
      this.pPrev = d.p; };
    this.port.onmessage = take; }
  // The CD input ring (XA voice, cutscene audio) gets one decoded sector (~53 ms) per push and runs nearly dry before
  // the next, so a push replayed even a little later than the worker made it leaves the ring empty: a click or a gap.
  // Counted on both clocks at each push: cdW/cdWs = gaps (count, samples) in the worker's own timing, cdM/cdMs/cdMmax =
  // in the mirror's. A gap over 0.5 s is a new stream, not a gap.
  cdGap(tw, frames) {
    const S = this.spu, st = this.st, c = this.cdt || (this.cdt = {w: null, wl: 0, m: 0, ml: 0});
    if (c.w !== null) {
      const ew = tw - c.w, gw = ew - c.wl, em = S.pos - c.m, gm = em - c.ml;
      if (gw > 0 && gw < 22050) { st.cdW++; st.cdWs += gw; }
      if (gm > 0 && gm < 22050) { st.cdM++; st.cdMs += gm; if (gm > st.cdMmax) st.cdMmax = gm; }
      c.wl = Math.max(0, c.wl - ew); c.ml = Math.max(0, c.ml - em);
    }
    c.w = tw; c.wl += frames; c.m = S.pos; c.ml += frames;
  }
  // Steam Audio (NOT the game): phonon (phonon.js, in this blob) instantiated here from the module the main thread
  // compiled; the SPU mirror's saF (gvmspu.js) then routes the game's positioned voices through it
  saInit(mod) {
    if (this.F || this.saBusy) return; this.saBusy = true;
    const fail = e => { this.saBusy = false; this.port.postMessage({saErr: String(e && e.message || e)}); };
    if (typeof PhononModule !== 'function' || !(mod instanceof ArrayBuffer)) { fail('no PhononModule / bytes: ' + typeof PhononModule + ' ' + Object.prototype.toString.call(mod)); return; }
    // the wasm's bytes, compiled here: a WebAssembly.Module posted to this port never arrived (Chromium, 2026-10-05; the
    // simulation worker takes one)
    try { PhononModule({instantiateWasm: (imp, ok) => { WebAssembly.instantiate(mod, imp).then(r => ok(r.instance), fail); return {}; }}).then(M => {
      const r = M._sa_init(sampleRate, 128);
      if (r) { this.port.postMessage({saErr: 'init ' + r}); return; }
      const A = () => new Float32Array(128);
      const F = {M, ns: 3, used: 0, live: new Uint8Array(16), rv: new Uint8Array([0, 0, 1, 1, 1, 1, 0, 0, 0]),
        vl: A(), vr: A(), cl: A(), cr: A(), wl: A(), wr: A(), ml: A(), mr: A(),
        sim: new Float32Array(128).fill(1), simOk: false, rt: [0, 0, 0], rtT: [0, 0, 0], simMs: 0,
        send: 1, wet: 1, hg: 1.41, occFloor: 0.3, lift: -1000, buf: null};
      F.views = () => { const B = M.HEAPF32.buffer; F.buf = B; F.b = [];
        for (let k = 0; k < 16; k++) F.b.push(new Float32Array(B, M._sa_src_buf(k), 128));
        F.out = new Float32Array(B, M._sa_out(), 256); F.rin = new Float32Array(B, M._sa_rev_in(), 256); F.rout = new Float32Array(B, M._sa_rev_out(), 256); };
      F.views(); this.F = F; this.saReset(); this.port.postMessage({saReady: 1});
    }).catch(fail); } catch (e) { fail(e); }
  }
  saReset() { const F = this.F; if (!F) return; for (let k = 0; k < 16; k++) F.M._sa_src_reset(k); F.M._sa_rev_reset(); F.live.fill(0); F.used = 0;
    if (F.buf !== F.M.HEAPF32.buffer) F.views(); F.rin.fill(0); F.M._sa_out_clear(); }
  saSim(d) { const F = this.F; if (!F) return; if (d.d) { F.sim.set(d.d); F.simOk = true; } if (d.rt) { F.rtT = d.rt; F.simMs = d.rms; if (!(F.rt[0] > 0)) F.rt = d.rt.slice(); } }
  process(inp, out) {
    const L = out[0][0], R = out[0][1] || out[0][0], N = L.length, S = this.spu;
    const I = inp && inp[0];                                        // the viewer's cutscene voice (events.js xaStart), mixed before the limiter
    if (S) { S.xL = I && I.length ? I[0] : null; S.xR = I && I.length ? I[1] || I[0] : null; }
    if (!S || this.hold) {                                          // the PCM queue, or silence
      for (let i = 0; i < N; i++) {
        if (!this.go && this.pn - this.po >= 2205) this.go = true;
        if (!this.go || !this.pq.length) { L[i] = R[i] = 0; this.go = false; continue; }
        const c = this.pq[0]; L[i] = c[this.po * 2] / 32768; R[i] = c[this.po * 2 + 1] / 32768;
        if (++this.po * 2 >= c.length) { this.pq.shift(); this.pn -= c.length >> 1; this.po = 0; }
      }
      return true;
    }
    let i = 0;
    if (this.pad > 0) { const k = Math.min(this.pad, N); for (; i < k; i++) L[i] = R[i] = 0; this.pad -= k; }
    S.dL = L; S.dR = R; S.dI = i;
    const i0 = i, F = this.saOn && this.F ? this.F : null; S.saF = F;
    while (S.dI < N) {
      let next = Infinity;
      while (this.q.length) {                                       // apply what is due, then render up to the next input
        const b = this.q[0]; if (b.i >= b.ops.length) { this.q.shift(); continue; }
        const t = b.ops[b.i + 1] + this.off; if (t > S.pos) { next = t; break; }
        if (b.ops[b.i] === 3) this.cdGap(b.ops[b.i + 1], b.ops[b.i + 3]);
        S.apply(b.ops, b.i, b.side); b.i += 4;
      }
      S.render(Math.min(N - S.dI, next - S.pos));
    }
    if (F) {
      for (let k = 0; k < 3; k++) F.rt[k] += (F.rtT[k] - F.rt[k]) * 0.05;   // a new RT60 glides in over ~60 ms
      S.saPost(i0, N);
      if (this.saPort && ++this.saBlk >= 8) {                       // the simulation worker: listener and live sources, ~20 a second
        this.saBlk = 0; const P = S.saPos, s = [];
        for (let k = 0; k < F.ns; k++) if (F.live[k]) s.push([k, P[k * 3], P[k * 3 + 1] + F.lift, P[k * 3 + 2]]);
        this.saPort.postMessage({l: [P[48], P[49], P[50], P[51]], s});
      }
    }
    S.saF = null; S.dL = S.dR = null;
    if (this.fo > 0) { for (let k = 0; k < N; k++) { const g = Math.max(0, this.fo - k) / FADE; L[k] *= g; if (R !== L) R[k] *= g; } this.fo -= N; if (this.fo <= 0) { this.fo = 0; this.hold = true; } }
    else if (this.fi > 0) { for (let k = 0; k < N; k++) { const g = Math.min(1, 1 - (this.fi - k) / FADE); L[k] *= g; if (R !== L) R[k] *= g; } this.fi = Math.max(0, this.fi - N); }
    return true;
  }
}
registerProcessor('gvm-pcm', P);`;
// Headset audio over a link (user 2026-12-07: "My sound is buffering in VR. It works perfectly when I switch to my PC
// sound card"): the app's launcher names Windows' playback device (/app/audiodev, xrrt.c); for Quest Link / Air Link,
// Steam streaming, Virtual Desktop and the like the context opens with an 80 ms buffer instead of 'interactive' (10 ms).
const GVM_AUDEV = {name: '', link: 0};
fetch('/app/audiodev').then(r => r.ok ? r.json() : null).then(j => { if (j) Object.assign(GVM_AUDEV, j); }).catch(() => {});
// VR audio log (user 2026-12-07: headset sound "buffering", "lagging"): while a VR session runs, every 5 s the mirror's
// counters, the context's latencies and the worker's VBlank rate go to data\saves\vr_audio_log.json (last 240 rows,
// app only). Tells a starved mirror (late/slip/skip climbing, VM under 60 VBlanks/s) from a device-side problem.
setInterval(() => {
  if (!window.GS_APP || typeof XR === 'undefined' || !XR.on) return;
  const A = GVM.au, c = A && A.ctx, s = (A && A.stat) || {}, L = GVM_AUDEV.log || (GVM_AUDEV.log = []), t = performance.now();
  const ts = c && c.getOutputTimestamp ? c.getOutputTimestamp() : {};
  const fr = GVM.frames, prev = GVM_AUDEV.prev; GVM_AUDEV.prev = {t, fr};
  if (A && A.node) A.node.port.postMessage('stat');
  L.push({t: Math.round(t), dev: GVM_AUDEV.name, state: c && c.state, base: c && c.baseLatency, out: c && c.outputLatency, ct: c && +c.currentTime.toFixed(3),
    otsLag: ts.performanceTime ? +(t - ts.performanceTime).toFixed(1) : null, vbps: prev && t > prev.t ? +((fr - prev.fr) * 1000 / (t - prev.t)).toFixed(1) : null,
    start: (document.getElementById('appStart') || {style: {}}).style.display, fpsOn: typeof fps !== 'undefined' && fps.on, mirErr: XR.mirErr || 0, mirT: XR.mirT ? Math.round(t - XR.mirT) : null,
    tm: XR.tm || null, hapt: XR.hapt || null, haptErr: XR.haptErr || null, pads: (() => { try { return [...renderer.xr.getSession().inputSources].filter(s => s.gamepad).map(s => s.handedness + ':' + (s.gamepad.hapticActuators ? 'H' : '') + (s.gamepad.vibrationActuator ? 'V' + (s.gamepad.vibrationActuator.effects || []).join('/') : '-')); } catch (e) { return null; } })(),
    mir: XR.mirDbg, hud: XR.hud ? {fade: XR.hud.fade.material.opacity, pd: XR.mcam ? +new THREE.Vector3().setFromMatrixPosition(XR.mcam.matrixWorld).distanceTo(XR.hud.panel.getWorldPosition(new THREE.Vector3())).toFixed(3) : null, mw: XR.mcam ? XR.mcam.matrixWorld.elements.slice(12, 15).map(v => +v.toFixed(2)) : null, pw: XR.hud.panel.getWorldPosition(new THREE.Vector3()).toArray().map(v => +v.toFixed(2))} : null,
    ps: c && c.playbackStats ? JSON.parse(JSON.stringify(c.playbackStats)) : null, sr: c && c.sampleRate, xrFps: XR.ft && XR.ft.length ? XR.ft.length : null,
    room: GVM.room, mirror: s.mirror, q: s.q, late: s.late, lateMs: s.lateMs, slip: s.slip, slipMax: s.slipMax, skip: s.skip, skipMs: s.skipMs, big: s.big,
    floor: s.floor, lead: s.lead, shrink: s.shrink, stretch: s.stretch, cdM: s.cdM, cdMmax: s.cdMmax, simMs: s.sa && s.sa.simMs});
  if (L.length > 240) L.shift();
  fetch('/saves/vr_audio_log.json', {method: 'PUT', body: JSON.stringify(L)}).catch(() => {});
}, 5000);
function gvmAudio(pcm) {
  const A = GVM.au || (GVM.au = {ctx: null, node: null, pending: []});
  if (!A.ctx) {
    A.ctx = new AudioContext({sampleRate: 44100, latencyHint: 'interactive'});   // 0.08 for link devices made the headset sound worse (user 2026-12-07), reverted
    console.log('[audio] device', GVM_AUDEV.name || '(unknown)', 'latency', GVM_AUDEV.link ? '80 ms' : 'interactive', 'base', A.ctx.baseLatency);
    Promise.all(['gvmspu.js?v=1792560000', 'phonon.js?v=1791150000'].map(u => fetch(u).then(r => r.text()))).then(([src, ph]) => A.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([src, ';', ph, ';', GVM_WORKLET], {type: 'text/javascript'})))).then(() => {
      A.node = new AudioWorkletNode(A.ctx, 'gvm-pcm', {outputChannelCount: [2]}); A.node.connect(A.ctx.destination);
      // PCM goes worker -> worklet on its own channel: through the main thread, every room load or long render
      // delayed the chunks, the queue ran dry and the music stuttered
      gvmAudioPort();
      A.node.port.onmessage = e => { const d = e.data; if (d && (d.saReady || d.saErr)) { SA.state = d; if (d.saErr) console.warn('Steam Audio:', d.saErr); } else A.stat = d; };
      for (const p of A.pending) A.node.port.postMessage(p, [p.buffer]); A.pending = [];
      gvmGain(); saApply();
    });
    const wake = () => { if (A.ctx.state !== 'running' && !GVM_PAUSE.on && !GVM_PAUSE.menu) A.ctx.resume(); };   // not while paused (gvmPause)
    addEventListener('pointerdown', wake); addEventListener('keydown', wake); wake();
  }
  if (A.node) A.node.port.postMessage(pcm, [pcm.buffer]); else if (A.pending.length < 8) A.pending.push(pcm);
}
// Music / effects mute (ribbon rbMus / rbSfx): gains on the mirror SPU's mixer channels (gvmspu.js vtag: music and
// ambience = what the game's BGM volume scales, the rest = SE), sounds still run and key on as on the console; the
// game's own BGM/SE levels (0x80063544 / 0x80063546) stay untouched. sound.js replaces gvmGain with the mixer's.
function gvmGainGet(k) { try { return localStorage.getItem(k) === '0' ? 0 : 1; } catch (e) { return 1; } }
function gvmGain() {
  const mus = gvmGainGet('gvmMus'), sfx = gvmGainGet('gvmSfx');
  for (const [id, on] of [['rbMus', mus], ['rbSfx', sfx]]) { const b = document.getElementById(id); if (b) b.classList.toggle('off', !on); }
  const A = GVM.au; if (A && A.node) A.node.port.postMessage({gain: {ch: [mus, mus, sfx, sfx, sfx, sfx, sfx, sfx, sfx]}});
}
(function () {
  for (const [id, k] of [['rbMus', 'gvmMus'], ['rbSfx', 'gvmSfx']]) {
    const b = document.getElementById(id); if (!b) continue;
    b.onclick = () => { try { localStorage.setItem(k, gvmGainGet(k) ? '0' : '1'); } catch (e) {} gvmGain(); };
  }
  gvmGain();
})();
function gvmAudioPort() {        // a fresh channel for each worker (the audio node outlives them); the game's, else the viewer's sound box
  const A = GVM.au, w = GVM.worker || (typeof SND !== 'undefined' && SND.worker); if (!A || !A.node || !w) return;
  const ch = new MessageChannel(); A.node.port.postMessage({port: ch.port1}, [ch.port1]); w.postMessage({type: 'audioPort', port: ch.port2}, [ch.port2]);
}
function gvmSend(m) { if (GVM.worker) GVM.worker.postMessage(Object.assign({type: 'input'}, m)); }

// Steam Audio (NOT the game; checkbox "Steam Audio (not the game)", on by default as the viewer's enhancements are):
// Valve's phonon (Apache-2.0; tools/steamaudio/sa_web.cpp, built to phonon.js / phonon.wasm with Emscripten) gives
// the game's own 3D sounds an HRTF, occlusion by the room's walls and a reverb simulated from the room's triangles.
// The audio thread runs the effects (gvmspu.js saPost), a worker the ray tracing (steamaudio_sim.js); this thread
// compiles the module once, hands it to both, and sends each room's triangles. Off = the game's own pan, bit for bit.
const SA = {on: gvmOpt('gvmSa', true), mod: null, sim: null, cur: null, state: null, timer: 0, sent: null};
function saApply() {
  const A = GVM.au; if (!A || !A.node) return;
  if (SA.on && !SA.mod && !SA.loading) {
    SA.loading = true;
    fetch('phonon.wasm?v=1791150000').then(r => r.arrayBuffer()).then(b => { const c = b.slice(0); A.node.port.postMessage({saMod: c}, [c]); return WebAssembly.compile(b); }).then(mod => {
      SA.mod = mod;
      SA.sim = new Worker('steamaudio_sim.js?v=1791150600'); SA.sim.postMessage({mod});
      SA.sim.onmessage = e => { SA.simState = e.data; if (e.data.err) console.warn('Steam Audio sim:', e.data.err); };
      const ch = new MessageChannel(); A.node.port.postMessage({saPort: ch.port1}, [ch.port1]); SA.sim.postMessage({port: ch.port2}, [ch.port2]);
      SA.cur = null; saScene();
    }).catch(e => { SA.loading = false; console.warn('Steam Audio:', e); });
  }
  A.node.port.postMessage({saOn: SA.on});
  clearInterval(SA.timer); SA.timer = SA.on ? setInterval(saScene, 500) : 0;
}
// the room's triangles (catalog_view.js meshes: root's children, positions in game units once posed) to the simulation
// The rooms carry no ceiling where the game's camera never looks: the church (0/0) has 11 m2 of it over an 84 m2 floor,
// and 70% of the rays sent upward from its nave leave the room, so the simulated RT60 came out 0.45 s. Places the pause
// map names as open ground keep their open top; every other room is closed by its bounding box (lid and four sides,
// ten triangles, the same generic material): with the lid alone the RT60 only reached 0.79 s, as the walls stop short
// of the top in places and rays left sideways under it (a diffuse trace: 11% of bounces escaped). The game itself does not say which rooms are under the sky: one SPU reverb is
// used everywhere, and its map types do not help (the Cavern and the sewers are "outdoor" single maps, the Heli Port
// and the Ropeway Area building pages).
const SA_OPEN = /^(Street Area|City Area|Coastline|Mountain Road|Mansion|Gutter|Ropeway Area|Heli Port)/;
function saScene() {
  if (!SA.sim || typeof cur === 'undefined' || !cur || cur.kind !== 'cat' || cur === SA.cur || !meshes.length) return;
  const id = cur.d && cur.d.id, place = (typeof MAP_NAMES !== 'undefined' && id && MAP_NAMES.models[id]) || '', lid = !SA_OPEN.test(place);
  let n = lid ? 30 : 0; for (const m of meshes) { const P = m.geometry.attributes.position; if (P) n += m.geometry.index ? m.geometry.index.count : P.count; }
  const v = new Float32Array(n * 3), tri = new Int32Array(n), w = new THREE.Vector3(); let o = 0, any = false;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const m of meshes) {
    const P = m.geometry.attributes.position; if (!P) continue; m.updateMatrix();
    const I = m.geometry.index, nc = I ? I.count : P.count;   // per corner (the mod's welded rooms are indexed)
    for (let i = 0; i < nc; i++, o++) {
      w.fromBufferAttribute(P, I ? I.array[i] : i).applyMatrix4(m.matrix); v[o * 3] = w.x; v[o * 3 + 1] = w.y; v[o * 3 + 2] = w.z; tri[o] = o; if (w.x || w.z) any = true;
      x0 = Math.min(x0, w.x); x1 = Math.max(x1, w.x); y0 = Math.min(y0, w.y); y1 = Math.max(y1, w.y); z0 = Math.min(z0, w.z); z1 = Math.max(z1, w.z);
    }
  }
  if (!any) return;                                                 // not posed yet: next tick
  if (lid) {                                                        // y0 = the top (y down), y1 = the lowest floor
    const C = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], q = (a, b, c, d) => { for (const P of [a, b, c, a, c, d]) { v[o * 3] = P[0]; v[o * 3 + 1] = P[1]; v[o * 3 + 2] = P[2]; tri[o] = o; o++; } };
    q(...C.map(c => [c[0], y0, c[1]]));
    for (let i = 0; i < 4; i++) { const a = C[i], b = C[(i + 1) & 3]; q([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]); }
  }
  SA.cur = cur; SA.sent = {tris: n / 3, id, place, lid};
  SA.sim.postMessage({scene: {v, t: tri}}, [v.buffer, tri.buffer]);
}

// VM actor slot -> viewer actor, by the spawn flag id (+0x850 == the viewer's `flag` label).
// The room atlas follows the game's VRAM: every atlas tile is one (page, bpp, CLUT) as the GPU reads it (export_all.py
// sample_tile, c555), so a tile whose texels or CLUT row the game rewrote is sampled again from the live VRAM. This is
// how a shot window shows its broken pane (a MoveImage in the stage program). Models that hold several rooms' VRAMs
// (locations.py, tile.vram > 0) are left alone: which of them is live is not known here.
// The rects wait while the model on screen is not the game's room yet (gvmRoom still loading it after a door): the
// first frame after a room load carries the load's MoveImages (gvmworker.js fx.held), e.g. the shot windows' panes.
// Kept with the newest VRAM copy; a model that never takes them (no atlas, several rooms' VRAMs) drops them.
// gvmVram's c555 -> RGBA table, packed for a little-endian Uint32 view of the texels (R in the low byte); null on a
// big-endian host (the per-texel path then)
const GVM_C5 = (() => { if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) return null;
  const T = new Uint32Array(65536);
  for (let w = 0; w < 65536; w++) T[w] = ((w & 31) * 255 / 31 | 0) | ((w >> 5 & 31) * 255 / 31 | 0) << 8 | ((w >> 10 & 31) * 255 / 31 | 0) << 16 | (w === 0 ? 0 : (w & 0x8000) ? 128 : 255) << 24;
  return T; })();
function gvmVramPend(u) {
  const p = GVM.vramPend;
  if (u) { const seen = new Set(); GVM.vramPend = {rects: (p ? p.rects.concat(u.rects) : u.rects).filter(r => { const k = r.join(); return !seen.has(k) && !!seen.add(k); }), v: u.v}; }
  if (gvmVram(GVM.vramPend) !== false) GVM.vramPend = null;
}
function gvmVram(u) {
  const c = typeof cur !== 'undefined' && cur, A = c && c.d && c.d.atlas, tx = c && (c.srcTex || c.tex);   // srcTex: the mod's packed rooms (roomopt.js)
  if (!c || GVM.loading) return false;
  if (!A || !tx || !tx.image || A.tiles.some(t => t.vram)) return;
  // A room model that is not the game's room is left alone: its tiles share (page, CLUT) keys with the live room's and
  // took the other room's texels, which stayed after the stop (fork: 7/4 retail and demo share page 12 CLUT 368,481;
  // here the old room on screen while the next one loads). GVM.want: the model gvmRoom shows for the game's room.
  if (/^(ROOM|LOC)_/.test(c.d.id) && c.d.id !== GVM.want) return GVM.want ? false : undefined;
  const V = u.v, px = tx.image.data, cols = A.w / 256, hit = (x, y, w, h) => u.rects.some(r => r[0] < x + w && x < r[0] + r[2] && r[1] < y + h && y < r[1] + r[3]);
  const c5 = w => [(w & 31) * 255 / 31 | 0, (w >> 5 & 31) * 255 / 31 | 0, (w >> 10 & 31) * 255 / 31 | 0, w === 0 ? 0 : (w & 0x8000) ? 128 : 255];
  if (typeof glrHoleBase === 'function') glrHoleBase();   // glassrefl.js: the room's glass tiles before the rewrite
  let n = 0;
  // 2026-11-25 (8/0BF load, user "loading pretty long ... with a sound skip"): the per-texel loop below took ~2.7 s of
  // the room's first second (a new [r, g, b, a] per texel, every tile the load's rects touch). The same texels from a
  // 64K table of packed colours, the tile's CLUT row looked up once, one 32-bit store per texel.
  // window.GVM_VRAM_SLOW = true: the old loop (A/B)
  const fast = window.GVM_VRAM_SLOW !== true && GVM_C5 && px.byteOffset % 4 === 0;
  const P32 = fast ? new Uint32Array(px.buffer, px.byteOffset, px.length >> 2) : null, clut = fast ? new Uint32Array(256) : null;
  A.tiles.forEach((t, i) => {
    const bx = (t.page & 15) * 64, by = (t.page >> 4) * 256, tw = t.bpp === 0 ? 64 : t.bpp === 1 ? 128 : 256;
    if (!hit(bx, by, tw, 256) && !(t.bpp < 2 && hit(t.cx, t.cy, t.bpp === 0 ? 16 : 256, 1))) return;
    const ox = (i % cols) * 256, oy = Math.floor(i / cols) * 256;
    const cy = t.bpp < 2 && typeof swcRow === 'function' ? swcRow(c.d.id, t.cx, t.cy, V) : t.cy;   // option swColor (swcolor.js, NOT THE GAME)
    if (fast) {
      if (t.bpp < 2) { const cr = (cy % 512) * 1024; for (let k = 0, nk = t.bpp === 0 ? 16 : 256; k < nk; k++) clut[k] = GVM_C5[V[cr + (t.cx + k) % 1024]]; }
      for (let v = 0; v < 256; v++) {
        const row = ((by + v) % 512) * 1024, o = (oy + v) * A.w + ox;
        if (t.bpp === 2) for (let uu = 0; uu < 256; uu++) P32[o + uu] = GVM_C5[V[row + (bx + uu) % 1024]];
        else if (t.bpp === 0) for (let uu = 0; uu < 256; uu++) P32[o + uu] = clut[(V[row + (bx + (uu >> 2)) % 1024] >> ((uu & 3) * 4)) & 15];
        else for (let uu = 0; uu < 256; uu++) P32[o + uu] = clut[(V[row + (bx + (uu >> 1)) % 1024] >> ((uu & 1) * 8)) & 255];
      }
      n++; return;
    }
    for (let v = 0; v < 256; v++) {
      const row = ((by + v) % 512) * 1024;
      for (let uu = 0; uu < 256; uu++) {
        let w;
        if (t.bpp === 2) w = V[row + (bx + uu) % 1024];
        else if (t.bpp === 0) w = V[(cy % 512) * 1024 + (t.cx + ((V[row + (bx + (uu >> 2)) % 1024] >> ((uu & 3) * 4)) & 15)) % 1024];
        else w = V[(cy % 512) * 1024 + (t.cx + ((V[row + (bx + (uu >> 1)) % 1024] >> ((uu & 1) * 8)) & 255)) % 1024];
        const o = ((oy + v) * A.w + ox + uu) * 4, q = c5(w);
        px[o] = q[0]; px[o + 1] = q[1]; px[o + 2] = q[2]; px[o + 3] = q[3];
      }
    }
    n++;
  });
  if (n) { tx.needsUpdate = true; GVM.vramTiles = (GVM.vramTiles || 0) + n; if (typeof glrHoleClear === 'function') glrHoleClear(); if (typeof cgApply === 'function') cgApply(); if (typeof scApply === 'function') scApply(); if (typeof tcApply === 'function') tcApply(); if (typeof m3Apply === 'function') m3Apply(); if (typeof t3Apply === 'function') t3Apply(); if (typeof tw3Apply === 'function') tw3Apply(); if (typeof rfPaintApply === 'function') rfPaintApply(); if (typeof dsVramApply === 'function') dsVramApply(); }   // re-grey the ceiling pools (ceilgrey.js), repaint the room fill's texels (roomfill.js)
}

// Object-list 3D models (gvmworker.js fxmState): a stage module's props, e.g. STG0 room 1's dartboard (EFFECTX entry 8
// = FX_13808). The catalog's model posed by the game's own coordinates (world matrices, game space), shown only on the
// frames the game draws it. Lit faces take the GTE lighting of actorPose with no yaw.
// One mesh per drawn copy (object record k): a slot's model is drawn once per record that names it (the freezer's eight
// carcasses are one slot), each posed by the game at that draw (gvmworker.js fxmDrawHook).
GVM.fxm = new Map();                                            // record index -> {id, o, mesh, meta, revPose, grp}
GVM.fxmFiles = new Map();                                       // id -> promise of [meta, bin]
// NOT THE GAME (option roomFill, user 2026-11-22: "make dartboard 24 sided"): our corners for a model, same .bin (atlas,
// clips); tools/dart24.py. Off = the game's models/<id>.json.
const GVM_FXM_MOD = {FX_13808: 'mods/roomfill/FX_13808.json'};
function gvmFxmFetch(id) {
  const mod = GVM_FXM_MOD[id] && typeof rfOn === 'function' && rfOn() ? GVM_FXM_MOD[id] : null, key = mod ? id + '+mod' : id;
  if (!GVM.fxmFiles.has(key)) GVM.fxmFiles.set(key, Promise.all([fetch(mod || `models/${id}.json`, mod ? {cache: 'no-store'} : undefined).then(r => r.json()), fetch(`models/${id}.bin`).then(r => r.arrayBuffer())]));
  return GVM.fxmFiles.get(key);
}
// prevE: the record's previous model's entry, kept beside this one: the newest arrival names the new model a few game
// frames before the drawn pair does, and gvmFxmDraw draws whichever of the two the drawn frame names (a record that
// changes model, 3/5's can -> its dented copy, blinked out for ~0.2 s; BUGS 32)
function gvmFxmLoad(s, id, place, prevE = null) {
  const grp = evGroup, e = {id, loading: true, grp, place, prevE};
  GVM.fxm.set(s, e);
  gvmFxmFetch(id).then(([meta, bin]) => {
    if (GVM.fxm.get(s) !== e || grp !== evGroup || !grp) return;
    const A = meta.atlas, cols = A.w / 256, px = new Uint8Array(bin.slice(0, A.w * A.h * 4)); px.fill(255, px.length - 4);
    const tx = new THREE.DataTexture(px, A.w, A.h, THREE.RGBAFormat);
    tx.magFilter = tx.minFilter = THREE.NearestFilter; tx.flipY = false; tx.needsUpdate = true;
    if (typeof tpModel === 'function') tpModel(id, A, px, tx);   // HD texture pack (roomopt.js)
    const C = meta.corners, n = C.length, g = new THREE.BufferGeometry(), uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
    C.forEach((c, i) => {
      if (c[8] >= 0) { uv[i * 2] = ((c[8] % cols) * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(c[8] / cols) * 256 + c[10] + 0.5) / A.h; }
      else { uv[i * 2] = (A.w - 0.5) / A.w; uv[i * 2 + 1] = (A.h - 0.5) / A.h; }
      col.set(c[14] & 1 ? [1, 1, 1] : [c[11] / 128, c[12] / 128, c[13] / 128], i * 3);
    });
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    // Ordering table, not a depth buffer: 8009F5EC sorts the slot into OT 0x800B4EC8 (slot +0x0A == 0), the layer that
    // paints over the room's ot 0 walls (rooms-ordering-table.md). The dartboard is tilted a few degrees and half of it
    // lies behind its wall's plane; the game's own frame shows it whole. Drawn after the room and pulled 120 units
    // toward the camera along the view ray (same screen position), as the dog tag in events.js.
    // roomOt: a slot with its struct's +2 set (13/4's drop, 800F0FC0) goes into the room OT 0x800B4080 instead and is
    // depth-tested like the room.
    const mat = actorDepthCue(new THREE.MeshBasicMaterial({map: tx, vertexColors: true, alphaTest: 0.01, side: THREE.DoubleSide})), dq = mat.onBeforeCompile;
    if (!e.roomOt) {
      mat.onBeforeCompile = sh => { dq(sh); sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>',
        '#include <project_vertex>\n mvPosition.xyz *= max(0.05, 1.0 - 120.0 / max(length(mvPosition.xyz), 1.0));\n gl_Position = projectionMatrix * mvPosition;'); };
      mat.customProgramCacheKey = () => 'fxmOnTop';
    }
    e.mesh = new THREE.Mesh(g, mat); e.mesh.renderOrder = e.roomOt ? 0 : 2;
    e.mesh.frustumCulled = false; actorStp(e.mesh, C);   // semi-transparent faces' STP texels blend (events.js)
    e.o = new THREE.Group(); e.o.add(e.mesh); e.o.visible = false; e.o.userData.gvmFxm = true; (place ? evProps : grp).add(e.o);   // fps.js fpsMarkers leaves it to gvmFxm
    e.meta = meta; e.bin = bin; e.W = null; e.clip = null; e.f = 0; e.loading = false;
    if (place && !(typeof fps !== 'undefined' && fps.on)) {                // viewer mode: the model's rest pose moved to the record's place
      e.revPose = new Float32Array(meta.coords * 12);
      for (let i = 0; i < meta.coords; i++) { const r = meta.rest[i]; for (let j = 0; j < 12; j++) e.revPose[i * 12 + j] = r[j] + (j >= 9 ? place[j - 9] : 0); }
      actorPose(e); e.o.visible = !e.hide;       // hide: shown by its driver (3/5's second model, 13/4's drop)
    }
  }).catch(() => { e.failed = true; });
}
// Viewer mode: the stage programs' props, which only the stage code places (no room or event data holds them). Each is
// a spawner call in the room's init: the record gets x >> 2, y, z >> 4 (stored at +0x10/+0x12/+0x18, drawn as *4, *16
// by 8009F5EC), rotation 0 and scale 0x100, and the slot's model from the EFFECTX package the same init loads.
//   8/3 freezer: STG8 800EF9EC loads package 5, then 800F0FB4(0x140, -0xAF0, -0x6FE) and (0x140, -0xAF0, 0x4BA):
//       two carcasses on hooks (FX_0E008; the game draws exactly these two, measured: records 25 and 26).
//   0/1: STG0 800EF958 loads package 8, then 800F1760(8, -0x40, 0x40): the dartboard (FX_13808).
//   3/5: STG3 800EF9C0 loads package 9 (four models: FX_16014, FX_16ACC, FX_17584, FX_1803C = slots 0..3), then
//       800F0768(0x15E0, -0x352, -0xA28, 0) unless flag 0x37 and (0xD48, -0x352, -0xA78, 1) unless flag 0x38: two
//       props at y -850 by the table (records 25 and 26, VM tools/vm/pkg.js); a shot knocks them (gvmFallTick).
//   13/4: STG13 800EF97C case 4 loads package 0xB (one model, FX_19008) and calls 800F0FC0(0, 0, 0) unless flag 0x39
//       (set: 800F11BC instead, the CLUT clear). Record 25, a copy of the room's hanging object (same box as its faces
//       on the CLUTs 800F11BC clears), not drawn while it hangs: the record loop draws only +0x1C & 4 (VM drawmask.js:
//       no 8009F5EC call before the shot). A shot drops it into the pit (gvmDropTick).
// Game mode draws them from the game itself (gvmFxm), where they swing and animate; these are hidden there.
const STAGE_PROPS = {
  '8/3': [['FX_0E008', 320, -2800, -1776], ['FX_0E008', 320, -2800, 1200]],
  '0/1': [['FX_13808', 8, -64, 64]],
  '3/5': [['FX_16014', 5600, -850, -2592], ['FX_16ACC', 3400, -850, -2672]],
  '13/4': [['FX_19008', 0, 0, 0]],
};
const STAGE_SWING = new Set(['8/3']);   // the rooms whose props run 800F10A4 (gvmSwingTick)
// the rooms whose props run STG3 800F0854 (gvmFallTick): per prop the flag that stops its spawn and the model of slot + 2
const STAGE_FALL = {'3/5': {flags: [0x37, 0x38], alt: ['FX_17584', 'FX_1803C']}};
const STAGE_DROP = {'13/4': 0x39};      // the rooms whose prop runs STG13 800F10C8 (gvmDropTick): the flag that stops it
// STG13 800F11BC: ClearImage (80035C8C, colour 0) of three CLUT rows, at the shot and on every load of 13/4 with flag
// 0x39 (800EF97C case 4): every room texel drawn through them reads word 0 = transparent, so the room's own copy of
// the hanging object vanishes (atlas tiles 12, 11 and 9 of ROOM_D_0E0).
const STG13_CLEAR = [[0x170, 0x1E0, 0x10, 1], [400, 0x1E0, 0x10, 1], [0x150, 0x1E1, 0x10, 1]];
function gvmStg13Clear() { if (typeof vopClear === 'function') for (const r of STG13_CLEAR) vopClear(...r); }
let evProps = null;
function gvmStageProps(d) {
  if (evProps && evProps.parent) evProps.parent.remove(evProps);
  for (const k of [...GVM.fxm.keys()]) if (typeof k === 'string' && k[0] === 'v') GVM.fxm.delete(k);
  evProps = new THREE.Group(); root.add(evProps);
  const rm = (d && d.rooms || []).find(r => (r.zones || []).length || (r.spawns || []).length || (r.transitions || []).length) || (d && d.rooms || [])[0];
  if (!rm) return;
  const key = rm.stage + '/' + rm.room, fall = STAGE_FALL[key], drop = STAGE_DROP[key];
  const flagOn = n => (typeof evFlag === 'function' && evFlag(n)) || (typeof r16Flags !== 'undefined' && !!r16Flags['80063750:' + n]);
  for (const ent of (typeof BODY_STAGE !== 'undefined' && BODY_STAGE[key]) || []) {   // a knocked prop's entry moved with it
    if (ent.x0 === undefined) { ent.x0 = ent.x; ent.y0 = ent.y; ent.z0 = ent.z; } else { ent.x = ent.x0; ent.y = ent.y0; ent.z = ent.z0; }
  }
  (STAGE_PROPS[key] || []).forEach((p, i) => {
    if (fall && flagOn(fall.flags[i])) return;     // 800EF9C0: the flag set (knocked before) -> not spawned at all
    if (drop !== undefined && flagOn(drop)) return;   // 800EF97C: dropped before -> no record (the clear: navStageLoad)
    gvmFxmLoad('v' + i, p[0], p.slice(1));
    if (drop !== undefined) {                      // 800F0FC0, room 4: slot struct +2 = 1 (room OT), st 0, not drawn
      const e = GVM.fxm.get('v' + i);
      e.hide = true; e.roomOt = true; e.drop = {st: 0, y: p[2], vy: 0, hit: false, on: false, drawn: ''};
    }
    if (fall) {                                    // 800F0768: the record keeps x >> 2, y, z >> 4; rotation, velocity, state 0
      gvmFxmLoad('v' + i + 'b', fall.alt[i], p.slice(1)); GVM.fxm.get('v' + i + 'b').hide = true;
      GVM.fxm.get('v' + i).fall = {st: 0, x: p[1] >> 2, y: p[2], z: p[3] >> 4, rx: 0, ry: 0, v: [0, 0, 0], slot: i, hit: false, drawn: ''};
    }
    if (STAGE_SWING.has(key)) GVM.fxm.get('v' + i).swing = {r: [0, 0, 0], v: [0, 0, 0], a: [0, 0, 0], hit: false, drawn: ''};   // 800F0FB4 zeroes them
    if (key === STAGE_DART) {                        // 800F1760: flag 0x27 set = the board already down (the end pose)
      const down = (typeof evFlag === 'function' && evFlag(0x27)) || (typeof r16Flags !== 'undefined' && !!r16Flags['80063750:' + 0x27]);
      GVM.fxm.get('v' + i).dart = {n: down ? 1e9 : -1, st: down ? 2 : 0, hit: false, drawn: -2};
    }
  });
}
// STG0 800F18BC, the 0/1 dartboard's handler (+0x3C, set by the spawner 800F1760). With flag 0x27 clear and +0x1C &
// 0x4000 (the shot's mark): 0x800C068C = 0x70 (8009F5EC then starts the slot's three sequences, +0xD = 0x70), flag
// 0x27 set (8008FD9C), the bit cleared. The sequences run one key a frame, 2 -> 0x38, 0x3C -> 0x72, 0x76 -> 0xAC (the
// board and its darts); the handler plays 80080EEC(6, 2, 0x7F, 0x7F) when the first reaches 0x12 (state +0x2A 0 -> 1)
// and again past 0x22 (1 -> 2). With flag 0x27 set at the load the spawner presets the counters to their ends and
// +0x2A = 2, and adds no 0x800B88D8 entry: the board is down and silent. A hit after that changes nothing.
// VM (tools/vm/dart.js, the bit set on f8): the counters go 3, 4, .. from f9, the sounds on f24 and f41, the end keys
// on f62. The bake (FX_13808 clip 0, survivor.py run_clip: 55 ticks, then 30 held) shows frame n - 1 on the n-th frame
// after the hit (n = 0: the rest pose, key 2).
const STAGE_DART = '0/1';
gameEvery(() => {
  if (GVM.on) return;
  const e = GVM.fxm.get('v0');
  if (!e || !e.dart) return;
  const d = e.dart, c = e.meta && e.meta.clips && e.meta.clips[0];
  if (d.hit) {
    d.hit = false;
    const down = (typeof evFlag === 'function' && evFlag(0x27)) || (typeof r16Flags !== 'undefined' && !!r16Flags['80063750:' + 0x27]);
    if (!down && d.n < 0) { d.n = 0; if (typeof navFlagSet === 'function') navFlagSet(0x27); }
  } else if (d.n >= 0 && d.n < 1e9) d.n++;
  const key = 2 + Math.min(d.n, 0x36);                                   // the first sequence's key
  if (d.st === 0 && d.n >= 0 && key >= 0x12) { d.st = 1; if (typeof sndSe === 'function') sndSe(6, 2, 0x7f, 0x7f); }
  else if (d.st === 1 && key > 0x22) { d.st = 2; if (typeof sndSe === 'function') sndSe(6, 2, 0x7f, 0x7f); }
  if (!c || !e.revPose || !e.bin) return;
  const fr = d.n < 1 ? -1 : Math.min(d.n - 1, c.frames - 1);
  if (fr === d.drawn) return;
  d.drawn = fr;
  const n = e.meta.coords, P = e.place;
  if (fr < 0) { for (let i = 0; i < n; i++) { const r = e.meta.rest[i]; for (let j = 0; j < 12; j++) e.revPose[i * 12 + j] = r[j] + (j >= 9 ? P[j - 9] : 0); } }
  else {
    const W = new Float32Array(e.bin, c.off + fr * c.n * 48, c.n * 12);
    for (let i = 0; i < n && i < c.n; i++) for (let j = 0; j < 12; j++) e.revPose[i * 12 + j] = W[i * 12 + j] + (j >= 9 ? P[j - 9] : 0);
  }
  actorPose(e);
});
// STG8 800F10A4, the 8/3 carcasses' handler (record +0x3C, set by the spawner 800F0FB4), once a frame. s = {r, v, a}:
// rotation +0x24/+0x26/+0x28, velocity +0x2E/+0x30/+0x32, step +0x2A (x) / +0x1E (y) / +0x2C (z), all s16.
//   1. r += v >> 4 on all three axes.
//   2. Each axis: a step of 0 zeroes r and v. Else v takes the step toward 0 (r < 0: v += a; r >= 0: v -= a); when that
//      move would reach 0 (r + (v >> 4) >= 0, resp. < 1) it takes two steps back instead, and the new step is |v| >> 4;
//      if v then has the wrong sign (or is 0) r, v and a stop at 0. Quirk kept: x's stop on the r >= 0 side clears z's
//      velocity +0x32, not its own +0x2E (the store in 800F1178's delay slot); +0x2E is zeroed on the next frame.
//   3. A hit (+0x1C & 0x4000, which the shot 800703E0 sets): k = (s + 1) * 0x80 / 6 for the slab s struck (gvmSwingKick).
// VM (tools/vm/swing.js, record 26 kicked on two frames): every value equal to this port frame for frame (VIEWER.md).
function gvmSwingTick(s) {
  const S = x => (x << 16) >> 16;
  for (let i = 0; i < 3; i++) s.r[i] = S(s.r[i] + (s.v[i] >> 4));
  for (let i = 0; i < 3; i++) {
    const a = s.a[i];
    if (a === 0) { s.r[i] = 0; s.v[i] = 0; continue; }
    if (s.r[i] < 0) {
      s.v[i] = S(s.v[i] + a);
      if (s.r[i] + (s.v[i] >> 4) < 0) continue;
      s.v[i] = S(s.v[i] - 2 * a);
      if (s.v[i] < 1) { s.v[i] = 0; s.r[i] = 0; s.a[i] = 0; } else s.a[i] = s.v[i] >> 4;
    } else {
      s.v[i] = S(s.v[i] - a);
      if (s.r[i] + (s.v[i] >> 4) >= 1) continue;
      s.v[i] = S(s.v[i] + 2 * a);
      if (s.v[i] < 0) s.a[i] = S(-(s.v[i] >> 4));
      else { s.v[i === 0 ? 2 : i] = 0; s.r[i] = 0; s.a[i] = 0; }
    }
  }
}
// The kick, after the swing step on the hit's frame. slab: the first of the six boxes -447,411 s,-405 .. 443,411 (s + 1),
// 419 (from the hook down) that 80071018 + 800713DC (the shot's screen test) put on the crosshair, none = 5. ang = the
// ratan2 of ((z << 4) - camZ) << 12 and (camX - (x << 2)) << 12, the camera 0x800A8A40 / 0x800A8A48; rnd = rand().
// x: -(k rsin|ang| >> 12), its step + |that >> 4|; z: k rcos|ang| >> 12, its step + |k rcos >> 16|; y: (rnd % k) * 2 - k,
// its step + |that >> 4|. An axis takes the kick only while its step is below 16 (y: 8); a step past that takes 16 x
// the excess off the kick (toward 0).
function gvmSwingKick(s, slab, ang, rnd) {
  const S = x => (x << 16) >> 16, k = (((slab + 1) * 0x80) / 6) | 0;
  if (ang < 0) ang = -ang;
  const sn = evRsin(S(ang)), cs = evRcos(S(ang)), dx = -((k * sn) >> 12), dz = (k * cs) >> 12, dy = (rnd % k) * 2 - k;
  const add = (i, d, n, lim) => {
    if (s.a[i] >= lim) return;
    s.a[i] = S(s.a[i] + n); s.v[i] = S(s.v[i] + d);
    if (s.a[i] > lim - 1) s.v[i] = S(s.v[i] + (d < 1 ? 16 : -16) * (s.a[i] - lim));
  };
  add(0, dx, Math.abs(dx >> 4), 0x10);
  add(2, dz, Math.abs((k * cs) >> 16), 0x10);
  add(1, dy, Math.abs(dy >> 4), 8);
}
// RotMatrix 8002B1FC = Rx Ry Rz (the PSX single-axis matrices), row-major, as floats
function gvmRotMat(r) {
  const k = Math.PI / 2048, sx = Math.sin(r[0] * k), cx = Math.cos(r[0] * k), sy = Math.sin(r[1] * k), cy = Math.cos(r[1] * k);
  const sz = Math.sin(r[2] * k), cz = Math.cos(r[2] * k);
  return [cy * cz, -cy * sz, sy,
          sx * sy * cz + cx * sz, -sx * sy * sz + cx * cz, -sx * cy,
          -cx * sy * cz + sx * sz, cx * sy * sz + sx * cz, cx * cy];
}
// a stage entry's drawn prop and its rotation (null: not turned)
function gvmPropOf(ent) { return ent && ent.prop !== undefined && GVM.fxm.get('v' + ent.prop) || null; }
function gvmPropRot(ent) {
  const e = gvmPropOf(ent), r = e && (e.swing ? e.swing.r : e.fall ? [e.fall.rx, e.fall.ry, 0] : null);
  return r && (r[0] || r[1] || r[2]) ? gvmRotMat(r) : null;
}
// the shot struck the entry's box: 800703E0's +0x1C |= 0x4000 (8/3 swing, 0/1 dartboard)
function gvmPropHit(ent) {
  const e = gvmPropOf(ent);
  if (e && e.swing) e.swing.hit = true; if (e && e.dart) e.dart.hit = true; if (e && e.fall) e.fall.hit = true; if (e && e.drop) e.drop.hit = true;
}
// 80082BBC(p, q): the index of the first row of collision list B (0x800B63E4, count 0x800B63E0; the viewer's nav.sight,
// heights nav.sightH) that p -> q crosses, both pairs of sides strictly opposite (a side value < 1 counts as -1), with
// its top above q (h < q.y), else -1. play.js playShotBlocked is the same test as a yes / no.
function gvmLineRow(px, pz, qx, qz, qy, S, H) {
  const side = (x1, z1, x2, z2, x, z) => ((Math.imul(z2 - z1, x - x1) - Math.imul(x2 - x1, z - z1)) | 0) < 1 ? -1 : 1;
  for (let i = 0; i < S.length; i++) {
    const s = S[i];
    if (side(s[0], s[1], s[2], s[3], px, pz) * side(s[0], s[1], s[2], s[3], qx, qz) < 0 &&
        side(px, pz, qx, qz, s[0], s[1]) * side(px, pz, qx, qz, s[2], s[3]) < 0 && (H[i] | 0) < qy) return i;
  }
  return -1;
}
// STG3 800F0854, 3/5's props (the record's +0x3C handler, set by the spawner 800F0768). s = the record as it keeps it:
// st +0x2C, x +0x10 (x >> 2), y +0x12, z +0x18 (z >> 4), rx +0x24, ry +0x26, v = +0x2E / +0x30 / +0x32, slot +0x22.
// The shot's mark (+0x1C & 0x4000) with st < 2 (also in flight): slot 0 / 1 -> flag 0x37 / 0x38 and slot + 2 (the other
// model); vy -80, st 1, ry = the player's facing 0x800A89F6, (vx, vz) = ApplyMatrix(RotMatrixY(facing, GsIDMATRIX),
// (0, 0, -40)) = (rsin * -40 >> 12, rcos * -40 >> 12); 80080EEC(6, 1, 0x7F, 0x7F). Then in the same call, while st is 1:
// vy += 6; a list-B row between p and q = p + v that rises above q: retested with q.y = -1000, a clear retest is a low
// wall: y = -880, vy = -(vy / 2), and over -20 it rests at once (st 0, rx 0x400, no move this frame); a row still
// there reflects vx, vz with 80080EEC(6, 2, 0x7F, 0x7F). Then rx += 0x60, x += vx / 4, y += vy, z += vz / 16 (C
// division); y >= 1: the floor: y = 0, vy = -(vy / 2), 800F0BBC = 80080EEC(6, 2, v, v) with v = |vy| * 2 (0x7E past 63),
// and from -19 up it rests (st 0, rx 0x400, on its side). VM: tools/vm/fall.js (KICKS) against this port in node
// (scratchpad fall_chk.js): all frames of four traces equal, incl. both wall branches.
// yaw: the game's facing; snd(id, vol) plays 80080EEC(6, id, vol, vol). Returns the flag to set, or 0.
function gvmFallTick(s, S, H, yaw, snd) {
  const S16 = v => (v << 16) >> 16, half = v => S16(-((v - (v >> 31)) >> 1));
  let flag = 0;
  if (s.st < 2 && s.hit) {
    if (s.slot < 2) { flag = s.slot === 0 ? 0x37 : 0x38; s.slot += 2; }
    s.v[1] = -80; s.st = 1; s.hit = false; s.ry = S16(yaw);
    s.v[0] = S16((evRsin(yaw & 0xfff) * -40) >> 12); s.v[2] = S16((evRcos(yaw & 0xfff) * -40) >> 12);
    snd(1, 0x7f);
  }
  if (s.st !== 1) return flag;
  const px = s.x * 4, pz = s.z * 16;
  s.v[1] = S16(s.v[1] + 6);
  const qx = px + s.v[0], qy = s.y + s.v[1], qz = pz + s.v[2];
  if (gvmLineRow(px, pz, qx, qz, qy, S, H) !== -1) {
    if (gvmLineRow(px, pz, qx, qz, -1000, S, H) === -1) {
      s.y = -880; s.v[1] = half(s.v[1]);
      if (-20 < s.v[1]) { s.st = 0; s.rx = 0x400; return flag; }
    } else { s.v[0] = S16(-s.v[0]); s.v[2] = S16(-s.v[2]); snd(2, 0x7f); }
  }
  s.rx = (s.rx + 0x60) & 0xfff;
  s.x = S16(s.x + Math.trunc(s.v[0] / 4)); s.y = S16(s.y + s.v[1]); s.z = S16(s.z + Math.trunc(s.v[2] / 16));
  if (s.y < 1) return flag;
  s.y = 0; s.v[1] = half(s.v[1]);
  const a = Math.abs(s.v[1]); snd(2, a > 0x3f ? 0x7e : a * 2);
  if (s.v[1] < -0x13) return flag;
  s.st = 0; s.rx = 0x400;
  return flag;
}
// STG13 800F10C8, 13/4's hanging object (the record's +0x3C handler, set by 800F0FC0). s: st +0x2C, y +0x12, vy +0x30,
// on = +0x1C & 4 (drawn), hit = the shot's mark +0x1C & 0x4000 (never cleared here). st 0 and the mark: st 1, vy 0,
// +0x1C |= 4, flag 0x39 (8008FD9C), 800F11BC (the CLUT clear, gvmStg13Clear); then, in the same call, while st is 1:
// vy += 0x16, y += vy, and past 12000 (into the pit): +0x1C &= ~4, st 2, 80080EEC(6, 1) and (6, 2) at 0x7F. Returns the
// flag to set, or 0. VM tools/vm/drawmask.js 13/4 (KICK 8:25): drawn f8..f39, y 22, 66, 132 .. 11616, 12342 at f40 with
// both sounds; this port in node (scratchpad drop_chk.js): all 70 frames equal.
function gvmDropTick(s, snd) {
  const S16 = v => (v << 16) >> 16;
  let flag = 0;
  if (s.st === 0 && s.hit) { s.st = 1; s.vy = 0; s.on = true; flag = 0x39; }
  if (s.st === 1) {
    s.vy = S16(s.vy + 0x16); s.y = S16(s.y + s.vy);
    if (12000 < s.y) { s.on = false; s.st = 2; snd(1); snd(2); }
  }
  return flag;
}
// drawn as 8009F5EC does: the slot coordinate = RotMatrix(r) at the record's position (8006FD84, scale 0x100 << 4 = 1),
// the model's rest coordinates under it
function gvmSwingPose(e) {
  const s = e.swing, key = s.r.join(',');
  if (key === s.drawn || !e.revPose || !e.meta) return;
  s.drawn = key;
  gvmPoseAt(e, s.r, e.place);
}
function gvmPoseAt(e, r, P) {
  if (!e || !e.revPose || !e.meta) return;
  const R = gvmRotMat(r);
  for (let i = 0; i < e.meta.coords; i++) {
    const m = e.meta.rest[i], o = e.revPose, b = i * 12;
    for (let row = 0; row < 3; row++) {
      for (let c = 0; c < 3; c++) o[b + row * 3 + c] = R[row * 3] * m[c] + R[row * 3 + 1] * m[3 + c] + R[row * 3 + 2] * m[6 + c];
      o[b + 9 + row] = R[row * 3] * m[9] + R[row * 3 + 1] * m[10] + R[row * 3 + 2] * m[11] + P[row];
    }
  }
  actorPose(e);
  gvmSeat(e);
}
// NOT THE GAME (user 2026-11-12, 3/149: "the cans are floating"). The stage data stands 3/149's two cans at y -850 over
// a table top at -800 (the can model's foot is its origin): 50 units in the air, unseen from the game's camera but
// plain in the free one. A stage-code object whose foot is 1..100 above a room surface under it is drawn standing on
// it (the drawn vertices only; the record, its box and the fall code keep the game's numbers). A hanging carcass, the
// dartboard on its wall, a can on the floor: nothing within 100 under them, unchanged. window.GVM_SEAT = false: as the game.
// Only the rooms listed (user 2026-11-12: "better not to make universal fixes like with the cans because other rooms
// might have intentional positions"): an object elsewhere keeps the stage data's height.
const GVM_SEAT_ROOMS = {ROOM_3_149: true};
function gvmSeat(e) {
  if (window.GVM_SEAT === false || !(typeof cur !== 'undefined' && cur && cur.d && GVM_SEAT_ROOMS[cur.d.id]) || !e || !e.mesh || typeof envShadowRoom !== 'function') return;
  const A = e.mesh.geometry.attributes.position; if (!A) return;
  const p = A.array; let foot = -1e9, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (let i = 0; i < p.length; i += 3) { foot = Math.max(foot, p[i + 1]); x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 2]); z1 = Math.max(z1, p[i + 2]); }
  if (!(x1 > x0) || x1 - x0 > 600 || z1 - z0 > 600) return;
  const x = (x0 + x1) / 2, z = (z0 + z1) / 2, key = Math.round(x) + ',' + Math.round(foot) + ',' + Math.round(z);
  if (e.seatKey !== key) {
    e.seatKey = key; e.seatD = 0;
    let R = null; try { R = envShadowRoom(); } catch (er) { R = null; }
    const P = R && R.geo && R.geo.attributes.position && R.geo.attributes.position.array;
    let best = Infinity;
    for (let o = 0; P && o + 8 < P.length; o += 9) {
      const ax = P[o], ay = P[o + 1], az = P[o + 2], ux = P[o + 3] - ax, uy = P[o + 4] - ay, uz = P[o + 5] - az, vx = P[o + 6] - ax, vy = P[o + 7] - ay, vz = P[o + 8] - az;
      const d = ux * vz - uz * vx; if (!d) continue;
      const s = ((x - ax) * vz - (z - az) * vx) / d, t = (ux * (z - az) - uz * (x - ax)) / d;
      if (s < 0 || t < 0 || s + t > 1) continue;
      const y = ay + s * uy + t * vy;                          // game y is down: a surface under the foot has y >= foot
      if (y >= foot - 2 && y < best) best = y;
    }
    const gap = best - foot;
    if (gap >= 1 && gap <= 100) e.seatD = gap;
  }
  if (!e.seatD) return;
  for (let i = 1; i < p.length; i += 3) p[i] += e.seatD;
  A.needsUpdate = true; e.mesh.geometry.computeBoundingSphere();
}
// Viewer mode only (game mode draws the game's own records). The slab and the camera are read on the swing's frame,
// as the handler does; the shot sets the bit in play.js playFire (the order of the two in one game frame: unmeasured).
gameEvery(() => {
  if (GVM.on) return;
  for (const [k, e] of GVM.fxm) {
    if (!e.swing || typeof k !== 'string' || k[0] !== 'v') continue;
    const s = e.swing;
    gvmSwingTick(s);
    if (s.hit) {
      s.hit = false;
      const ent = (typeof bodyStageEntries === 'function' ? bodyStageEntries() : []).find(x => 'v' + x.prop === k);
      if (ent) {
        const c = root.worldToLocal(camera.position.clone());
        const slab = typeof playEntSlab === 'function' ? playEntSlab(ent) : 5;
        gvmSwingKick(s, slab, evRatan2((ent.z - Math.trunc(c.z)) * 0x1000, (Math.trunc(c.x) - ent.x) * 0x1000), Math.floor(Math.random() * 0x8000));
      }
    }
    gvmSwingPose(e);
  }
});
// 3/5's props on the game clock (viewer mode only): the shot marks them (play.js playFire -> gvmPropHit); the kick reads
// the player's facing (play mode's evPlayer.yaw is the facing + 0x800). Slot + 2 shows the second model ('v<i>b'); the
// 0x800B88D8 entry follows the record (its box is the record's position + A..B, turned by the record's rotation).
gameEvery(() => {
  if (GVM.on) return;
  for (const [k, e] of GVM.fxm) {
    if (!e.fall || typeof k !== 'string' || k[0] !== 'v') continue;
    const s = e.fall, alt = GVM.fxm.get(k + 'b');
    const yaw = typeof evPlayer !== 'undefined' && evPlayer ? ((evPlayer.yaw | 0) - 0x800) & 0xfff : 0;
    const S = typeof nav !== 'undefined' && nav.sight || [], H = typeof nav !== 'undefined' && nav.sightH || [];
    const flag = gvmFallTick(s, S, H, yaw, (id, vol) => { if (typeof sndSe === 'function') sndSe(6, id, vol, vol); });
    if (flag && typeof navFlagSet === 'function') navFlagSet(flag);
    const ent = (typeof bodyStageEntries === 'function' ? bodyStageEntries() : []).find(x => 'v' + x.prop === k);
    if (ent) { ent.x = s.x * 4; ent.y = s.y; ent.z = s.z * 16; }
    const on = s.slot >= 2 && alt ? alt : e;
    if (e.o) e.o.visible = on === e;
    if (alt && alt.o) alt.o.visible = on === alt;
    const key = [s.x, s.y, s.z, s.rx, s.ry, on === e ? 0 : 1].join(',');
    if (key !== s.drawn && on.revPose && on.meta) { s.drawn = key; gvmPoseAt(on, [s.rx, s.ry, 0], [s.x * 4, s.y, s.z * 16]); }
  }
});
// 13/4's hanging object on the game clock (viewer mode only): the shot marks it (play.js playFire -> gvmPropHit); it is
// drawn only while it falls, and its 0x800B88D8 box falls with it (800703E0 reads the record's +0x12).
gameEvery(() => {
  if (GVM.on) return;
  for (const [k, e] of GVM.fxm) {
    if (!e.drop || typeof k !== 'string' || k[0] !== 'v') continue;
    const s = e.drop;
    const flag = gvmDropTick(s, id => { if (typeof sndSe === 'function') sndSe(6, id, 0x7f, 0x7f); });
    if (flag) { if (typeof navFlagSet === 'function') navFlagSet(flag); gvmStg13Clear(); }
    const ent = (typeof bodyStageEntries === 'function' ? bodyStageEntries() : []).find(x => 'v' + x.prop === k);
    if (ent) ent.y = s.y;
    if (e.o) e.o.visible = s.on;
    if (s.on && String(s.y) !== s.drawn && e.revPose && e.meta) { s.drawn = String(s.y); gvmPoseAt(e, [0, 0, 0], [e.place[0], s.y, e.place[2]]); }
  }
});
// On arrival: load what the newest frame lists. Drawn per render frame from the pair gvmClock draws (gvmFxmDraw), as
// the actors are: shown and posed from the newest arrival, they ran a few game frames ahead of everything else.
// ids: every slot model of the package (the worker's fxmIds), fetched ahead so a record's model change (3/5's can is
// shot -> slot + 2) is built on the frame it arrives
function gvmFxm(list, ids) {
  for (const id of ids || []) gvmFxmFetch(id).catch(() => {});
  for (const q of list || []) {
    const key = q.k ?? q.s;
    let e = GVM.fxm.get(key);
    if (!e || e.id !== q.id || e.grp !== evGroup) {
      const keep = e && e.grp === evGroup ? (e.o ? e : e.prevE || null) : null;    // the last built model stays beside the new one
      for (const x of [e, e && e.prevE]) if (x && x !== keep) { x.prevE = null; if (x.o && x.o.parent) x.o.parent.remove(x.o); }
      if (keep) keep.prevE = null;
      gvmFxmLoad(key, q.id, undefined, keep);
    }
  }
}
function gvmFxmDraw(t) {
  if (!GVM.fxm) return;
  const seen = new Set(), LA = GVM.A && GVM.A !== GVM.B && GVM.A.fxm ? new Map(GVM.A.fxm.map(q => [q.k ?? q.s, q])) : null;
  for (const q of (GVM.B && GVM.B.fxm) || []) {
    const key = q.k ?? q.s, e0 = GVM.fxm.get(key), e = e0 && [e0, e0.prevE].find(x => x && x.id === q.id && x.o);
    if (!e) continue;
    seen.add(e);
    e.o.visible = q.drawn && q.pose.length >= e.meta.coords * 12;
    if (!e.o.visible) continue;
    const a = LA && LA.get(key), A = a && a.id === q.id && a.drawn && a.pose.length === q.pose.length ? a.pose : null;
    if (!A || t >= 1) e.revPose = q.pose;
    else {
      const out = e.gvmPose && e.gvmPose.length === q.pose.length ? e.gvmPose : (e.gvmPose = new Float32Array(q.pose.length));
      gvmPoseMix(out, A, q.pose, t); e.revPose = out;
    }
    actorPose(e);
    gvmSeat(e);
  }
  for (const [s, e] of GVM.fxm) for (const x of [e, e.prevE]) if (x && !seen.has(x) && x.o) x.o.visible = false;   // viewer-mode props (keys v0..) too: the game's own copies replace them
}
// 12-float coordinate matrices (rows, then t) between two frames: rotation slerped (lerped where not a rotation),
// translation lerped
function gvmPoseMix(out, A, B, t) {
  const e = GVM_M.elements;
  for (let o = 0; o + 12 <= Math.min(out.length, B.length); o += 12) {
    if (Math.abs(gvmDet(A, o) - 1) > 0.05 || Math.abs(gvmDet(B, o) - 1) > 0.05) {
      for (let i = 0; i < 9; i++) out[o + i] = A[o + i] + (B[o + i] - A[o + i]) * t;
    } else {
      gvmQuat(A, o, GVM_Q[0]).slerp(gvmQuat(B, o, GVM_Q[1]), t);
      GVM_M.makeRotationFromQuaternion(GVM_Q[0]);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[o + i * 3 + j] = e[j * 4 + i];
    }
    for (let i = 9; i < 12; i++) out[o + i] = A[o + i] + (B[o + i] - A[o + i]) * t;
  }
}

// Viewer mode's clock follows game mode (gameclock.js): play's frames a second in each room model, kept per model in
// localStorage gvmPace. Counted only in play (no transition, warp or stage select) over steps of 1-4 VBlanks (a load
// or stall is not a frame time); written every 150 frames as the mean of the last 600.
function gvmPaceNote(m) {
  const P = GVM.pace || (GVM.pace = {key: null, steps: [], last: null, n: 0});
  const g = GVM.rooms && GVM.rooms[m.stage + '/' + m.room], key = g && g.model, prev = P.last;
  P.last = m;
  if (!key || key !== P.key) { P.key = key; P.steps = []; P.n = 0; return; }
  if (!prev || m.trans !== 0 || m.warp || m.sel || m.vb == null || prev.vb == null) return;
  const st = m.vb - prev.vb; if (!(st >= 1 && st <= 4)) return;
  P.steps.push(st); if (P.steps.length > 600) P.steps.shift();
  if (++P.n % 150 || P.steps.length < 150) return;
  const fps = 1000 / GVM_VB / (P.steps.reduce((s, x) => s + x, 0) / P.steps.length);
  try { const all = JSON.parse(localStorage.getItem('gvmPace') || '{}'); all[key] = +fps.toFixed(2); localStorage.setItem('gvmPace', JSON.stringify(all)); } catch (e) {}
  if (typeof GCLK !== 'undefined' && GCLK.model === key) GCLK.model = undefined;    // gameclock.js re-reads it
}
// The stage code's room objects the worker reads (gvmworker.js roomObjs): GVM.robj for controls.js navRoomObjPose; the
// room is re-posed only when one of them moves. From the fork (re-demo, 2026-10-05).
function gvmRoomObj(m) {
  // room-object restarts (gvmworker.js rstHook), each tied to the model game mode wants for the room when it first comes
  // (gvmRoomModel; 6/0's restart at t 34 belongs to the intro set even if the load is still running)
  const R = m.rst || null, B = GVM.rstB || (GVM.rstB = {}), d = cur && cur.kind === 'cat' && cur.d;
  if (R) for (const q of R) if (!(q[2] in B)) B[q[2]] = GVM.want || (d && d.id);
  GVM.rst = R;
  const rk = R && d ? R.map(([i, n, id]) => { const s = B[id] === d.id && d.sections && d.sections[i], c = s && s.kind && d.clips[s.clip];
    // a one-shot (or a reverse) is over within its lead + bake (catalog_view.js catLeadMax: up to 146 at 2/6)
    return c ? i + ':' + (s.kind === 'loop' ? n : Math.min(n, c.frames + catLeadMax(d, s) + 40)) : ''; }).join(',') : '';
  const k = (m.robj ? m.robj.join(';') : '') + '|' + (m.rvis | 0) + '|' + (m.ridle | 0) + '|' + (m.rot | 0) + '|' + (m.sfl || []).join(',') + '|' + rk + '|' + (m.lch ? m.lch.join(',') : '') + '|' + (m.tha ? 1 : 0);
  if (k === GVM.robjK) return;
  GVM.robj = m.robj || null; GVM.robjK = k; GVM.rvis = m.rvis | 0; GVM.ridle = m.ridle | 0; GVM.rot = m.rot | 0;   // gvmworker.js roomVis / roomIdle / roomOt
  GVM.sfl = m.sfl || null;                                                                                  // gvmworker.js storyFlags
  GVM.thAct = !!m.tha;   // NOT THE GAME: beta theatre slides on screen (gvmworker.js thTick; controls.js navRobjHide)
  GVM.lch = m.lch || null;                                                                                  // gvmworker.js locChunks
  if (cur && cur.kind === 'cat' && cur.d && /^(ROOM|LOC)_/.test(cur.d.id)) catShowFrame();
}
// NOT THE GAME, draw only - the foot lock in game mode (the "foot-locked zombie walk" box; events.js zFootCum has the
// table and the reasons). The game's positions, yaw and clip stay as they are; only a zombie on a walk clip (ZKEEP_CLIP)
// is drawn from the baked clip at a steady pace set by the ground the game moved it along its facing (plus
// ZFOOT.turnR per radian turned), with the mesh shifted along the facing by the clip's dev (actorPose a.fzo), instead
// of the game's own pose. It starts at the baked frame nearest the game's pose once that is within GVM_FOOT_ERR (mean
// coordinate distance; a request's commit blend is drawn as the game draws it). Each switch between the game's pose and
// the lock's fades over GVM_FOOT_FADE game frames (events.js pfadeStart), and the offset eases out (ZFOOT_EASE a frame).
// A zombie that covers little ground (walking into a wall: 0/000's #21 sat at (32, -1335) on clip 38 for minutes, moving
// 0 - 2 a frame) is drawn with the game's own pose, which walks in place: a.gtrav = the ground covered along the facing,
// averaged (x 0.75 a frame); the lock leaves under GVM_FOOT_STALL and comes back from GVM_FOOT_GO (a walk is 13 - 25).
// User 2026-10-11: "the game mode should match original game for now, turn on footlocked gamespeed version in game mode
// if the checkbox is on"; then "the animations became jerky, some movements snap into place"; "zombies became slow in
// game mode when some animations are played" (the lock had frozen the stuck zombie's legs).
const GVM_FOOT_ERR = 12, GVM_FOOT_FADE = 4, GVM_FOOT_STALL = 4, GVM_FOOT_GO = 8;
function gvmFootMatch(a, pose, end) {
  const nc = a.clip.n, W = a.W;
  let best = {f: 0, err: Infinity};
  if (!pose || pose.length < nc * 12) return best;
  for (let f = 0; f < end; f++) {
    let e = 0;
    for (let k = 0; k < nc; k++) { const o = (f * nc + k) * 12, q = k * 12; e += Math.hypot(W[o + 9] - pose[q + 9], W[o + 10] - pose[q + 10], W[o + 11] - pose[q + 11]); }
    e /= nc;
    if (e < best.err) best = {f, err: e};
  }
  return best;
}
// per game frame m: s = the slot this frame, p = last frame's. Record 0x00's behaviours are 0x00..0x0A (the zombies).
// The phase is in frames (unwrapped; zFootSet wraps it into the loop), kept per game frame in a.gfh (keyed by the
// frame's vb): the picture shows a pair of game frames gvmClock picks, up to a few behind the newest (the 'smooth'
// motion), and gvmFootDraw takes the phase of that pair. Taken from the newest pair, the legs ran one or two frames
// ahead of the body: measured in 0/000, the lower foot slid 14 a game frame against 10 with the lock off.
function gvmFootFrame(a, s, p, m) {
  gvmFootFrame0(a, s, p);
  const H = a.gfh || (a.gfh = new Map()), g = a.gfoot;
  H.set(m.vb, g ? {pf: g.pf1, g} : null);
  if (H.size > 12) H.delete(H.keys().next().value);
}
function gvmFootFrame0(a, s, p) {
  pfadeStep(a);
  const ph = s.yaw * Math.PI / 2048;
  const along = p ? -((s.x - p.x) * Math.sin(ph) + (s.z - p.z) * Math.cos(ph)) : 0;   // the model faces -Z
  a.gtrav = a.gtrav === undefined || !p ? 20 : a.gtrav * 0.75 + Math.max(0, along) * 0.25;
  const on = typeof zFootLock !== 'undefined' && zFootLock && s.beh <= 0x0A && s.drawn !== false && !s.cr && ZKEEP_CLIP.has(s.clip) &&
    !!a.clip && a.clip.clip === s.clip && !!a.W && !!zFootCum(a) && a.gtrav >= (a.gfoot ? GVM_FOOT_STALL : GVM_FOOT_GO);
  let g = a.gfoot;
  if (on && g && (g.clip !== a.clip || !p || p.clip !== s.clip || p.drawn === false)) g = null;   // a break: match again
  if (!on || !g) {
    if (a.gfoot) { pfadeStart(a, GVM_FOOT_FADE); a.fze = a.fzo || 0; a.gfoot = null; }   // leaving: fade into the game's pose
    else a.fze = (a.fze || 0) * ZFOOT_EASE;
    if (Math.abs(a.fze) < 0.25) a.fze = 0;
    a.fzo = a.fze;
    if (a.fxc || a.fzc || a.fpin) zFootPin(a, 1, false);   // the pin's correction eases out
    if (!on) return;
    const T = zFootCum(a), mt = gvmFootMatch(a, s.pose, T.end);
    if (mt.err > GVM_FOOT_ERR) return;
    if (a.revPose) pfadeStart(a, GVM_FOOT_FADE);      // entering: from the game's pose drawn last
    a.gfoot = {clip: a.clip, pf0: mt.f, pf1: mt.f, yaw: s.yaw, err: mt.err, rate: 0};
    zFootSet(a, mt.f); a.fze = (a.fzo || 0) - a.fzoT;
    return;
  }
  let dy = (s.yaw - g.yaw) & 0xfff; if (dy > 0x800) dy -= 0x1000;
  g.yaw = s.yaw;
  // a stop eases the pace down by ZFOOT_STOP a frame, as in viewer mode (zFootStep)
  g.rate = Math.max((Math.max(0, along) + Math.abs(dy) * Math.PI / 2048 * ZFOOT.turnR) / zFootCum(a).mean, g.rate * ZFOOT_STOP);
  g.pf0 = g.pf1; g.pf1 += g.rate;
  a.fze = (a.fze || 0) * ZFOOT_EASE; if (Math.abs(a.fze) < 0.25) a.fze = 0;
}
// per render frame (t: between the drawn pair GVM.A -> GVM.B; k: game frames since the last render frame, for the pin's
// leak); false = draw the game's pose (the drawn frame B was not locked)
function gvmFootDraw(a, t, k) {
  const H = a.gfh, hB = H && GVM.B && H.get(GVM.B.vb);
  if (!hB || hB.g.clip !== a.clip || !a.W) return false;
  const hA = GVM.A && GVM.A !== GVM.B ? H.get(GVM.A.vb) : null;
  a.revPose = null; a.xb = null; a.blend = null;
  zFootSet(a, hA && hA.g === hB.g ? hA.pf + (hB.pf - hA.pf) * t : hB.pf);
  a.fzo = a.fzoT + (a.fze || 0);
  zFootPin(a, k, true, a._gpin !== hB.g); a._gpin = hB.g;
  actorPose(a);
  return true;
}
function gvmFrame(m) {
  if (GVM.log) GVM.log.push([m.frames, m.wt, performance.now(), m.trans, m.door && m.door.frame, m.vb, m.sec, m.jc, m.jms, m.hg]);
  if (typeof msgJPFont === 'function') msgJPFont(m);   // the game's font block rides on one frame only: take it on arrival
  if (typeof msgEditFrame === 'function') msgEditFrame(m);   // edited subtitles' clock (gvmmsg.js, BUGS 6)
  if (typeof faceGvmFrame === 'function') faceGvmFrame(m);   // NOT THE GAME: the animated faces' voice clock (faces.js)
  if (m.rc) { console.log('[re2crawl]', m.frames, ...m.rc); (GVM.rcLog || (GVM.rcLog = [])).push([m.frames, ...m.rc]); }   // BUGS 31
  GVM.A = GVM.L; GVM.B = GVM.L = m;   // the newest two while this frame is taken in; gvmClock picks the pair drawn
  gvmClockPush(m);
  gvmPaceNote(m);
  const now = performance.now(); if (GVM.tB) GVM.dt = GVM.dt ? GVM.dt * 0.8 + (now - GVM.tB) * 0.2 : now - GVM.tB; GVM.tB = now;
  GVM.frames = m.frames; GVM.ms = m.ms;
  gvmRoom(m);
  gvmRoomObj(m);
  if (m.vram || GVM.vramPend) gvmVramPend(m.vram);
  gvmDoor(m);
  const d3 = !!(GVM.door && GVM.doorReady); if (d3 !== GVM.d3 && GVM.worker) { GVM.d3 = d3; GVM.worker.postMessage({type: 'door3d', on: d3}); }
  if (typeof fpsAdopt === 'function' && m.trans === 0 && !m.route) fpsAdopt(m);
  if (typeof fpsHoldView === 'function') fpsHoldView(m);   // the game holds the facing until it hands the player back (fps.js)
  const live = new Set();
  for (const s of m.actors) {
    let a = GVM.map.get(s.k);
    // A slot bound while a room was loading (GVM.loading: the old room's actors are still listed) or to an actor since
    // replaced (evItemRetype) is dropped: such a binding outlived the room and drew nothing - the 8/2 herb vanished
    // on its pickup after arriving on foot (the slot held 8/1's id-47 actor). Rebound once the room's actors are in.
    // Also a slot the game has given to another spawn id in the same room: 17/2's movie 8 (entry 9, after the first
    // Tyrant's kill flag H244) frees Ark's slot (id 1) and spawns the second form there (id 281, record 0x21), which
    // was drawn as Ark (EV_071) with the Tyrant's motion (user report 2026-10-12). Every bind needs the slot's id.
    if (a && (a.grp !== evGroup || !evActors.includes(a) || (a.id !== s.id && a.gvmSelfId !== s.id))) { GVM.map.delete(s.k); a = null; }
    if (!a) { if (GVM.loading) continue; a = gvmBind(s, m); if (!a) continue; GVM.map.set(s.k, a); }   // viewer actors load asynchronously
    // an item whose type the game rolled differently (a Tyrant drop): reload it with the game's model, join next frame
    if (s.it != null && a.e && a.e.item && a.e.item.type !== s.it && typeof evItemRetype === 'function') { GVM.map.delete(s.k); evItemRetype(a, s.it); continue; }
    // the game decides: drawn by its render pass or not, always opaque (the viewer's dormant 0.45 fade is off)
    a.o.visible = s.drawn !== false || (a.e && a.e.behaviour === 0x0F && typeof roachShowOn === 'function' && roachShowOn()); a.awake = s.awake !== 0;   // option roachShow (roachfx.js)
    if (a.mesh && a.mesh.material.opacity !== 1) { a.mesh.material.transparent = false; a.mesh.material.opacity = 1; }
    if (a.gvmClip !== s.clip) { a.gvmClip = s.clip; zClip(a, s.clip); a.f = 0; }
    gvmFootFrame(a, s, GVM.A ? GVM.A.actors[s.k] : null, m);   // NOT THE GAME, draw only: the foot lock (events.js zFootCum)
    a.gvm = {sub: s.sub, fl: s.fl, dist: s.dist, hp: s.hp, sh: s.sh, ot: s.ot};   // fl & 0x2000 / ot: the draw table (otlActors)   // sh: the drop shadow record (dropshadow.js)
    a.gvmHide = s.hide && s.hide.length ? new Set(s.hide) : null;      // parts the game skips this frame (actorPose)
    live.add(a);
  }
  // only what the game runs is drawn: spawn previews (the faded branch alternatives too) are hidden in game mode
  for (const a of evActors) if (!live.has(a) && a.o) a.o.visible = false;
  if (evPlayer) {
    evPlayer.x = m.player[0]; evPlayer.y = m.player[1]; evPlayer.z = m.player[2];
    evPlayer.yaw = (m.pyaw + 0x800) & 0xfff;
  }
  gvmFxm(m.fxm, m.fxmIds);
  gvmBoards(m.boards);
  gvmShellTex(m.shells);
  gvmAtt(m.att);
  if (m.frames % 10 === 0) gvmInfo();
}

// A game actor slot -> one viewer actor of its own. The spawn id (+0x850) alone is not unique: every placed enemy of
// 3/0AF and 2/206 has id 0, so all their slots took the first viewer actor - one zombie drawn, posed by each slot in
// turn, the rest invisible (user report 2026-10-04). Now, in this order: an actor no other slot holds with the slot's
// id and behaviour (+0x315); an item slot takes a free actor with its id; else a new viewer actor from the room's
// spawn record with that id and behaviour (any spawn group: the viewer loads one, the game may run another), bound once
// it has loaded; else any free actor with the id. The ImGui viewer binds the same way (module.cpp gmBind).
function gvmBind(s, m) {
  const held = new Set(GVM.map.values());
  const free = x => x.id === s.id && !held.has(x) && x.grp === evGroup;
  // items share id 0 too (3/043's three 5A/5B/5C pickups): the item type (the worker ITY table -> ITEM_<hex>) first
  if (s.it != null) { const mdl = 'ITEM_' + s.it.toString(16).toUpperCase().padStart(2, '0');
    return evActors.find(x => free(x) && x.e && x.e.model === mdl) || evActors.find(free) || null; }
  const a = evActors.find(x => free(x) && x.e && (x.e.behaviour === s.beh || x.e.spawnBehaviour === s.beh));
  if (a) return a;
  const pk = s.k + ':' + s.id + ':' + s.beh + ':' + m.stage + '/' + m.room;
  GVM.spawning = GVM.spawning || new Set(); GVM.spawned = GVM.spawned || new Set();
  if (GVM.spawning.has(pk)) return null;
  const rm = typeof evData !== 'undefined' && evData ? evData.rooms.find(r => r.stage === m.stage && r.room === m.room) : null;
  if (rm && !GVM.spawned.has(pk)) {
    const groups = rm.spawn_groups && rm.spawn_groups.length ? rm.spawn_groups.map((g, gi) => [g.spawns, gi]) : [[rm.spawns || [], 0]];
    for (const [sp, gi] of groups) {
      const e = sp.find(e => e.model && e.id === s.id && e.behaviour === s.beh);
      if (!e) continue;
      GVM.spawning.add(pk); GVM.spawned.add(pk);
      evActor(e, rm, gi).finally(() => GVM.spawning.delete(pk));
      return null;
    }
  }
  // Beta enemy layouts (gvmworker.js BL): the game placed an enemy from the demo disc's spawn chain, which the room's
  // events.json (retail) has not got with this id and type (the beta ids are mapped onto the room's retail ids,
  // so a retail actor of that id can be another enemy). The actor is built from the slot itself: the model the spawn loader 80074980
  // loads for its type +0x315 (re-tyrant interactions.spawn_model; from the fork's gvmBind), at the slot's position;
  // the game poses it from then on. Only enemy types (< 0x32: the beta lists keep retail's event actors).
  // Not marked GVM.spawned: an actor built for an evGroup the viewer has since replaced (the same room reloaded) is
  // built again; the first find above takes it once it is in.
  if (gvmOpt('betaLayout', false) && rm && s.it == null && s.beh < 0x32) {
    const t = s.beh, mdl = t >= 0x1F && t <= 0x21 ? 'EV_' + (t + 0x171).toString(16).toUpperCase() : t === 0x1E ? 'EV_196' : 'OBJ_' + t.toString(16).toUpperCase().padStart(2, '0');
    GVM.spawning.add(pk);
    evActor({behaviour: t, id: s.id, x: s.x, y: s.y, z: s.z, yaw: s.yaw, f12: 0, f14: s.clip & 0x7FFF, f16: 0, model: mdl, beta: true}, rm, 0)
      .catch(() => {}).finally(() => GVM.spawning.delete(pk));
    return null;
  }
  const b = evActors.find(free);
  if (b) return b;
  // An id no spawn record of the room carries is one the record wrote into its own actor: stage 6's Tyrants (record
  // 0x16, 800FC280) park their body in one slot of the table 0x800FDAA2 and take the next one's id (101..104) as the
  // player walks the coast. The slot is the same actor with the same model; binding by id left the swapped-in
  // Tyrants (ids 103 / 104, 6/024 and the bridge 6/02A) with no viewer actor, so only the game's legs (the attached
  // list, gvmAtt) were drawn (BUGS 21, user 2026-10-18, game mode). Such a slot takes a free actor of its behaviour.
  if (rm && !gvmSpawnHas(rm, s.id)) {
    const c = evActors.find(x => !held.has(x) && x.grp === evGroup && x.e && (x.e.behaviour === s.beh || x.e.spawnBehaviour === s.beh));
    if (c) { c.gvmSelfId = s.id; return c; }
  }
  return null;
}
function gvmSpawnHas(rm, id) {
  const groups = rm.spawn_groups && rm.spawn_groups.length ? rm.spawn_groups.map(g => g.spawns) : [rm.spawns || []];
  return groups.some(sp => sp.some(e => e.id === id));
}

// The game changes rooms by itself (a door, or the route to the room chosen on entry): once its transition machine
// has loaded the new room (state 13+ or back to 0), the viewer loads its own model of that room and re-joins the actors.
// Until then the page shows the game's own frames (fps.js fpsFx: the door animation from the display list).
// The model game mode draws for a room: /recomp/rooms' (LOC_ assemblies for the streamed areas), except 6/0's first
// visit while the streamer is off (gvmworker.js intro60): the intro set ROOM_6_03C, whose object 2 carries the HMD camera
// the game's view follows (gameCam own: 0x800A8A00 = 0 t 0..451) and its 72 moving faces (catLoadPose, from the restart).
function gvmRoomModel(sr, m) {
  if (m.vtRoom) return m.vtRoom;   // beta content: the game loaded a demo room (gvmworker.js VT vtRoomShown)
  if (sr === '7/4' && m.b74) return 'ROOM_7_DEMO_199';   // beta content: the worker loaded the demo disc's 7/4 room (gvmworker.js B74)
  if (sr === '6/0' && m.intro60) return 'ROOM_6_03C';
  // the game loaded another STGBG entry for the room (gvmworker.js roomAlt: stage 2 rooms 13 / 14 after flag 0x70, 15
  // after flag 0x3C = 2/15 after Hypnos 1 -> ROOM_2_729, BUGS 26)
  if (m.ralt && m.ralt.sec > 0) return 'ROOM_' + m.stage.toString(16).toUpperCase() + '_' + m.ralt.sec.toString(16).toUpperCase().padStart(3, '0');
  const g = GVM.rooms && GVM.rooms[sr];
  return g ? g.model : null;
}
// Each room the game enters is answered with its key (m.rk) once its model is on screen, or at once when there is none
// to load: the worker holds the game until then while the viewer draws it (gvmworker.js roomHold). Nothing is loaded
// while the game shows its own picture (title, menus, prologue, loading lines): the first room comes with the first
// play frame, or under the last loading line (gvmLoadText).
// The answer goes once the page has DRAWN a frame with the room (two animation frames: the viewer's loop renders in the
// first, the second runs after that render is done), not when its files are parsed: the first draw of a new model
// compiles its shaders and uploads its textures (up to 2.1 s measured on a fresh page, 6/0's intro set -> the coast).
// The worker ran on through that draw, so the page's first picture of the coast came after the letterbox opening (31
// passes) with the HUD already up (user 2026-11-02: "the fade out and fade in transition is pretty quick, with the HUD
// appearing too early"). A hidden page (no animation frames) answers after 1 s.
function gvmAck(m) {
  if (!GVM.worker || m.rk === undefined || GVM.rkAck === m.rk) return;
  GVM.rkAck = m.rk;
  const w = GVM.worker, rk = m.rk; let sent = false;
  const go = () => { if (sent) return; sent = true; if (GVM.worker === w) w.postMessage({type: 'roomAck', rk}); };
  requestAnimationFrame(() => requestAnimationFrame(go)); setTimeout(go, 1000);
}
async function gvmRoom(m) {
  const sr = m.stage + '/' + m.room, want = gvmRoomModel(sr, m);
  // the first frame names the room: after a stage select start it is not the base save's (the info line said 0/2)
  // the first frame names the room. The model on screen is the room's only when the start was from a save of the room
  // on screen; after a level-select start (or a save of another room) the viewer still showed the old room and sent
  // its walls to the game: the new room's actors in the old room's geometry, and the old room's collision.
  if (GVM.sr === null) {
    GVM.sr = sr; GVM.room = `stage ${m.stage} room ${m.room}`;
    if (!want || m.title || (cur && cur.d && cur.d.id === want) || GVM.loading) {   // title: the game's picture is shown
      GVM.want = want; if (!GVM.loading) gvmAck(m);
      // a title start names the room its savestate was in (slot 2's), which is not loaded: when play or the attract demo
      // (gvmworker.js demoView, NOT THE GAME 2026-10-22) then ran in that same room, the check below took it as shown,
      // never loaded nor answered it, and the worker held the game for 20 s on an empty view
      if (m.title && want && !(cur && cur.d && cur.d.id === want)) GVM.sr = '';
      return;
    }
    GVM.sr = '';                                           // not shown yet: fall through and load it
  }
  if (m.title) return;
  if (sr === GVM.sr && want === GVM.want) { if (!GVM.loading && (!want || (cur && cur.d && cur.d.id === want))) gvmAck(m); return; }   // not while a door model is up (gvmDoor reloads the room)
  if (GVM.loading || (m.trans > 0 && m.trans < 11) || m.warp) return;
  const same = sr === GVM.sr;   // the same room, another model (6/0's intro set -> the streamed coastline)
  GVM.sr = sr; GVM.want = want; GVM.room = `stage ${m.stage} room ${m.room}`;
  if (!same) { GVM.map.clear(); if (GVM.spawned) GVM.spawned.clear(); }
  if (!want) { gvmInfo('game moved to stage ' + m.stage + ' room ' + m.room + ': the viewer has no model of it'); gvmAck(m); return; }
  GVM.loading = true;
  // NOT THE GAME: the page draws nothing until the room's new shader programs are linked (progwarm.js; the worker holds
  // the game meanwhile), so its first draw does not compile them one by one
  const pw = typeof progPrewarm === 'function' && !PW.off && window.PW_OFF !== true;
  if (pw) PW.hold = true;
  try {
    await loadCat(want); if (GVM.worker) GVM.worker.postMessage({type: 'walls', walls: nav.walls});
    // the room's light build (fps.js envLightTick: probes, fitted lights, prop split; its first frame otherwise) runs
    // while the first links run, then the programs it added are linked too
    if (pw) {
      try {
        const h1 = progPrewarmStart();
        if (typeof envLightTick === 'function') envLightTick();
        // and the OT layer pass the draw starts with (catalog_view.js), which sets the materials' last state
        if (typeof otlActors === 'function') otlActors();
        if (typeof otlSweep === 'function') otlSweep(scene);
        await progPrewarmWait([h1, progPrewarmStart(scene, camera, h1)]);
      } catch (e) { gvmInfo('shader pre-link: ' + e.message); }
    }
  }
  catch (e) { gvmInfo('room load failed: ' + e.message); }
  finally { if (pw) PW.hold = false; GVM.loading = false; gvmAck(m); if (GVM.on && GVM.L && GVM.L !== m) gvmRoom(GVM.L); }   // the game may have moved on meanwhile
}

// The door animation, drawn with the viewer's own door model (DOOR_<type hex>) at the game's frame and through the
// game's own camera (worker doorState); where the viewer has no model of that door type, the game's picture is shown.
async function gvmDoor(m) {
  const d = m.door && m.door.ws && m.door.frame >= 0 && !m.warp ? m.door : null;   // warp hops are not shown (fps.js fpsFx)
  GVM.fade = m.door ? m.door.fade : 0;
  GVM.cam = m.cam || null;
  if (!d) {
    GVM.door = null;
    // the door model can still be on screen when the door ends: the room switch (gvmRoom) may have happened while
    // the door was playing, and then nothing else brings the room back
    const g = GVM.rooms && GVM.rooms[GVM.sr], gm = GVM.want || (g && g.model);
    if (gm && !GVM.loading && cur && cur.d && /^DOOR_/.test(cur.d.id)) {
      GVM.loading = true; GVM.map.clear();
      loadCat(gm).then(() => { if (GVM.worker) GVM.worker.postMessage({type: 'walls', walls: nav.walls}); })
        .catch(e => gvmInfo('room load failed: ' + e.message)).finally(() => { GVM.loading = false; if (GVM.on && GVM.L) gvmRoom(GVM.L); });   // answers the room (gvmAck)
    }
    return;
  }
  const name = 'DOOR_' + d.type.toString(16).toUpperCase().padStart(2, '0');
  GVM.doorFail = GVM.doorFail || {};
  if (GVM.doorFail[name]) { GVM.door = null; return; }
  GVM.door = d;
  if (cur && cur.d && cur.d.id === name) {
    GVM.doorReady = true; playing = false;
    const A = GVM.A && GVM.A.door, fb = gvmDoorFrame(d);
    GVM.doorF = {a: A && A.frame >= 0 && A.type === d.type ? gvmDoorFrame(A) : fb, b: fb};   // gvmBlend shows between them
    frame = fb; catShowFrame(); return;
  }
  GVM.doorReady = false;
  if (GVM.loading) return;
  GVM.loading = true; GVM.map.clear();
  try { await loadCat(name); } catch (e) { GVM.doorFail[name] = true; }
  finally { GVM.loading = false; }
}
// NOT THE GAME (user 2026-11-24: "must be a clean fade out before showing the next room"): the game cuts its door
// animation to black on the sequence's last key (fade 0 to the end; 7/2 DOOR_20 stairs: p99 110 -> 0 in one frame).
// The viewer fades its own door picture to black over the n baked frames before the sequence's last key: every door
// and lift ends there (measured DOOR_20 361 = last key; lift 2/6 -> 2/10 DOOR_A1 last shown 582, last key 583).
function gvmDoorOut(d, n = 24) {
  const c = cur && cur.d && cur.d.clips && cur.d.clips[0], ks = c && c.seqkeys && c.seqkeys[d.mi];
  if (!ks || ks.length < 2) return 0;
  const L = ks[ks.length - 1][1];
  const left = L - gvmDoorFrame(d);
  return left >= n ? 0 : Math.min(1, 1 - left / n);
}
// The baked frame of a door state. The game's door frame is a GsSEQ handle: key ti - start, and rframe / tframe
// (x16) inside that key. A plain door has one key per frame, so the key was used as the frame; the lifts' keys run
// 1..68 frames (2/10 DOOR_A0 sequence 5: 19 keys over ~345 frames), and the page showed the first 19 frames of a
// 584-frame clip, the cabin never moving (BUGS 15). The export's seqkeys give each key's first baked frame; the bake's
// first tick is rframe = tframe - 16, the frame where the key starts.
function gvmDoorFrame(d) {
  const c = cur && cur.d && cur.d.clips && cur.d.clips[0], ks = c && c.seqkeys && c.seqkeys[d.mi];
  let f = d.frame;
  if (ks && d.tf > 0) {
    const e = ks.find(x => x[0] === d.frame);
    if (e) f = e[1] + Math.max(0, ((d.tf - d.rf) >> 4) - 1);
    else if (d.frame > ks[ks.length - 1][0]) f = clipData.n - 1;
  }
  return Math.max(0, Math.min(f, clipData.n - 1));
}
// Camera from GsWSMATRIX: view = R p + t (x right, y down, z forward), so the eye is -R^T t, forward is R's third row
// and up is minus its second row; root.localToWorld takes game coordinates into the viewer's.
function gvmDoorCam() {                // the drawn pair's door cameras (gvmClock), else the newest
  const ok = d => d && d.ws && d.frame >= 0 && !d.ws.every(v => !v), A = GVM.A && GVM.A.door, B = GVM.B && GVM.B.door;
  if (ok(B)) gvmGameCam(B, ok(A) ? A : null); else gvmGameCam(GVM.door, null);
}
// Blended between the last two game frames at display rate, like the actors and the player's eye: the game moves its
// camera 30 times a second (unevenly) and the page draws at 60, so the unblended pan stepped. A cut (eye moves over
// 1500 units or the view turns over ~37 degrees in one frame) is shown as a cut.
function gvmCamPose(w) {
  return {e: [0, 1, 2].map(j => -(w[j] * w[9] + w[3 + j] * w[10] + w[6 + j] * w[11])), f: [w[6], w[7], w[8]], u: [-w[3], -w[4], -w[5]]};
}
// A cut between two game cameras: the eye moves over 1500 units or the view turns over ~37 degrees in one frame.
function gvmCamCut(Ac, Bc) {
  if (!Ac || !Bc || !Ac.ws || !Bc.ws || Ac.ws.every(v => !v) || Bc.ws.every(v => !v)) return false;
  const P = gvmCamPose(Bc.ws), Q = gvmCamPose(Ac.ws), n = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return v.map(x => x / l); };
  const dot = n(Q.f).reduce((s, x, i) => s + x * n(P.f)[i], 0), d = Math.hypot(...P.e.map((x, i) => x - Q.e[i]));
  return !(d < 1500 && dot > 0.8);
}
// NOT THE GAME (option camFrame, user 2026-10-19): scenes whose shot crops the subject get a wider view while the view
// rides a script's coordinate (GsRVIEW2 super != the player's head 0x800A8A08; the worker's sce): key 'stage/room:entry'
// (the entry last started, 8008DB3C) -> h = factor on GTE H (smaller = wider), back = world units the eye steps back
// along its view. 4/5 entry 9 (walking to z 2100): the crocodile comes at the camera and only its jaw and belly fit.
const CAM_FRAME = {'4/5:9': {h: 0.62, back: 900}};
function gvmCamFrame() {
  const B = GVM.B; if (!B || !B.sce || !B.sce[1] || !gvmOpt('camFrame', true)) return null;
  return (GVM.camFrameTest !== undefined ? GVM.camFrameTest : CAM_FRAME[B.rk + ':' + B.sce[0]]) || null;
}
// NOT THE GAME (user 2026-11-13: "make edited cameras play in game mode too"; option gvmEditCams, default on): where the
// room's edit copy (cutscenes/remake/*_edit.cut.json) moves the camera away from the game's (gvmmsg.js msgEditCam: per
// frame, the copy's camera fields against the bake's), the page draws the copy's script camera (events.js camPose /
// fixPose, the cutscene player's own) at the copy's frame on the scene clock, blended from its previous frame as the
// game camera is (gvmAlpha), no blend over a cut. HMD-block frames (mode 2) and frames the copy leaves as the game's
// keep the game's camera. The script still runs the game's camera underneath (culling, the room's own camera work).
function gvmEditCam() {
  if (!gvmOpt('gvmEditCams', true) || typeof msgEditCam !== 'function') return false;
  const c = msgEditCam(GVM.B); if (!c) return false;
  const O = [0, 0, 0], P = f => f[13] ? fixPose(f[13], O) : f[9] === 1 ? camPose(f, O) : null;
  let q = P(c.fr); if (!q) return false;
  const p = c.prev && P(c.prev);
  if (p && p[0].distanceTo(q[0]) < 1500) { const t = gvmAlpha(); q = q.map((v, i) => p[i].clone().lerp(v, t)); }
  const eye = root.localToWorld(q[0].clone()), ref = root.localToWorld(q[1].clone());
  const up = root.localToWorld(q[2].clone()).sub(root.localToWorld(new THREE.Vector3()));
  camera.fov = 2 * Math.atan(120 / 270) * 180 / Math.PI; camera.updateProjectionMatrix();
  camera.up.copy(up.normalize()); camera.position.copy(eye); controls.target.copy(ref); camera.lookAt(ref);
  return true;
}
function gvmGameCam(g, prev) {         // prev: the same camera one game frame earlier (default: the game camera's)
  if (gvmEditCam()) return;            // NOT THE GAME: the cutscene editor's camera (gvmmsg.js msgEditCam)
  let P = gvmCamPose(g.ws);
  const Bc = GVM.B && GVM.B.cam, Ac = prev !== undefined ? prev : Bc === g && GVM.A && GVM.A.cam && GVM.A.cam.own ? GVM.A.cam : null;
  if (Ac && Ac.ws && !Ac.ws.every(v => !v) && !gvmCamCut(Ac, g)) {
    const Q = gvmCamPose(Ac.ws), t = gvmAlpha(), mix = (a, b) => a.map((x, i) => x + (b[i] - x) * t);
    P = {e: mix(Q.e, P.e), f: mix(Q.f, P.f), u: mix(Q.u, P.u)};
  }
  gvmCamSet(P, g.h || 270);
}
function gvmCamSet(P, h) {             // a pose {e: eye, f: forward, u: up} in game coordinates, h: the GTE projection distance
  const e = P.e, w = [0, 0, 0, P.u[0], P.u[1], P.u[2], P.f[0], P.f[1], P.f[2]];
  const eye = root.localToWorld(new THREE.Vector3(e[0], e[1], e[2]));
  const ref = root.localToWorld(new THREE.Vector3(e[0] + w[6] * 1000, e[1] + w[7] * 1000, e[2] + w[8] * 1000));
  const up = root.localToWorld(new THREE.Vector3(w[3], w[4], w[5])).sub(root.localToWorld(new THREE.Vector3()));
  const tw = gvmCamFrame();                                    // NOT THE GAME: a scene's wider framing (CAM_FRAME)
  if (tw) { h *= tw.h; eye.sub(ref.clone().sub(eye).normalize().multiplyScalar(tw.back)); }
  camera.fov = 2 * Math.atan(120 / h) * 180 / Math.PI; camera.updateProjectionMatrix();   // the game's projection distance
  camera.up.copy(up.normalize()); camera.position.copy(eye); controls.target.copy(ref); camera.lookAt(ref);
}

// NOT THE GAME (option hp3d, user 2026-10-21: "for the headphones use screen I want you to use real location with the
// same camera angle, slight handheld effect, text over the 3d view"; "stage 7"). The power-on violence warning and
// headphones notice (TITLE.BIN mode 0, states 0 / 3-6) are text over a 2D still of 7/2, the canal walk (two quads, CLUT
// 0x7ED4). The worker leaves the still out (gvmfx.js fx.hpBack) and sends its brightness (hpc.bd: the fade in from
// black and out to the title); the page renders the room under the text from the camera that reproduces the still,
// with a slow hand-held sway. The text keeps the game's crossfades: it is the game's picture with the still removed,
// drawn additively (its brightness as coverage), as the cards' glyphs are bright on the dark still.
// ws (GsWSMATRIX form, gvmCamPose): matched 2026-10-22 by rendering this room in the page against the still
// (tools/vm/hp/ref320.png, the text band masked; 0.5 luminance + 0.5 gradient correlation): a grid over the walkway
// (x/z 500, yaw 15 deg, eye 1400/1800 above the floor, pitch 0/8 deg; best 0.784, next 0.692), then coordinate descent:
// 0.819 at eye (-1977, -1381, 9156), yaw 165.1 deg, level. The VM search over player poses (tools/vm/hpmatch.js)
// never found it (flat at ~16.8). Was null until then, so the cards showed black.
const HP3D = {model: 'ROOM_7_0E2', ws: [-0.96638, 0, -0.25711, -0.00096, 0.99999, 0.00362, 0.25711, 0.00375, -0.96638, 444.1, 1346.2, 9361.8], h: 256,
  sway: {rot: 0.0045, pos: 7}};                // radians (~0.26 degrees) and game units at the peak, both small
// hpc, not hp: hp is the player's health (a number, 200 in play), and while the cards used that name a set HP3D.ws
// turned the card room on in play: 7/4 drew ROOM_7_0E2 from the card camera (2026-10-22)
function hp3dOn(B) { return !!(B && B.hpc && HP3D.ws && gvmOpt('hp3d', true)); }
function hp3dReady() { return !!(cur && cur.d && cur.d.id === HP3D.model && !GVM.loading); }
// The room for the cards: loaded on their first frame (the worker sends no room while the title runs, gvmRoom). Its
// own events are not loaded (_loadCat, not loadCat): no actors stand in it.
function hp3dTick(B) {
  if (!hp3dOn(B)) return false;
  if (!hp3dReady()) {
    if (!GVM.loading && !HP3D.fail) {
      GVM.loading = true; GVM.map.clear();
      _loadCat(HP3D.model).catch(e => { HP3D.fail = true; gvmInfo('hp3d: room load failed: ' + e.message); }).finally(() => { GVM.loading = false; });
    }
    return false;
  }
  // hand-held: a sum of slow sines at unrelated rates (0.1-0.45 Hz) per axis, never a repeating loop to the eye
  const t = performance.now() / 1000, S = HP3D.sway;
  const n = (a, b, c) => 0.55 * Math.sin(t * a * 6.2832 + c) + 0.3 * Math.sin(t * b * 6.2832 + c * 1.7) + 0.15 * Math.sin(t * (a + b) * 3.1 + c * 2.3);
  const P = gvmCamPose(HP3D.ws), f = P.f, u = P.u;
  const r = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
  const yaw = S.rot * n(0.11, 0.31, 0.4), pit = S.rot * 0.8 * n(0.17, 0.43, 2.1), rol = S.rot * 0.6 * n(0.13, 0.27, 4.0);
  const F = f.map((x, i) => x + r[i] * yaw - u[i] * pit), U = u.map((x, i) => x + r[i] * rol + f[i] * pit);
  const E = P.e.map((x, i) => x + r[i] * S.pos * n(0.09, 0.23, 1.2) + u[i] * S.pos * 0.7 * n(0.15, 0.37, 3.3));
  gvmCamSet({e: E, f: F, u: U}, HP3D.h);
  return true;
}

// The game's world billboards (muzzle flash, blood, moths, fire; gvmfx.js fxBoards): one sprite per object-list record,
// at its world point. PSX blend per tpage: 1 = 0.5B+0.5F, 2 = B+F, 3 = B-F, 4 = B+0.25F; 0 = opaque.
// Layered as the game's ordering tables draw them (80099304; OTs set up in 8006d750, sorted into the top OT by
// 8006dbb8): the room OT (org 0x800AB840) at point 20 first, the actor OT (org 0x800AFFC8) at point 10 after it, the
// HUD last. Without flag 0x800 a record goes to the actor OT at otz>>3, sorted with the ot 2 room sections and the
// actors: an ot 2 wall in front hides it (2/6 item glint), ot 0 geometry never does (7/1 lamp moths). 0x800 = the
// room OT at otz>>3. 0x1000 = the layer's entry 0, its front. catalog_view.js otlBoard does it with the stencil.
// Within a layer far to near: three sorts transparent sprites of one renderOrder back to front.
// gvmBoards takes each arriving frame's textures in (the worker sends one once, again after a VRAM upload changed it);
// gvmBoardsDraw shows the sprites of the pair gvmClock draws.
function gvmBoards(list) {
  const tex = GVM.btex || (GVM.btex = new Map());
  for (const b of list || []) {
    if (b.rgba) {                                    // (re)sent after a VRAM upload changed it
      const old = tex.get(b.key); if (old) old.dispose();
      const f = new Uint8Array(b.rgba.length), row = b.w * 4;                  // rows bottom-up for the texture
      for (let y = 0; y < b.h; y++) f.set(b.rgba.subarray((b.h - 1 - y) * row, (b.h - y) * row), y * row);
      // PSX blends a textured primitive only where the texel's STP bit is set (alpha 254 from the worker): those texels
      // get 50% in mode 1, the rest stay opaque. The additive modes blend the whole sprite (blending can't be per texel).
      for (let i = 3; i < f.length; i += 4) if (f[i]) f[i] = b.semi === 1 && f[i] === 254 ? 128 : 255;
      const t = new THREE.DataTexture(f, b.w, b.h, THREE.RGBAFormat); t.magFilter = t.minFilter = THREE.NearestFilter;
      // 80099304 maps u right-to-left: the quad's screen-right corner gets u+1, the left u+w-1 (stage 7 room 1 moth
      // packets, tools/vm/mothcap.js); fx.js mirrors the viewer-mode copies the same way
      t.repeat.set(-1, 1); t.offset.set(1, 0);
      t.needsUpdate = true; tex.set(b.key, t);
      // the cleaners' shot flash drawn additive (eflashAdd, NOT THE GAME): a copy with every drawn texel at full alpha
      if (b.semi === 1 && gvmEflashKey(b.key)) {
        const old2 = tex.get(b.key + '|add'); if (old2) old2.dispose();
        const f2 = f.slice(); for (let i = 3; i < f2.length; i += 4) if (f2[i]) f2[i] = 255;
        const t2 = new THREE.DataTexture(f2, b.w, b.h, THREE.RGBAFormat); t2.magFilter = t2.minFilter = THREE.NearestFilter;
        t2.repeat.set(-1, 1); t2.offset.set(1, 0); t2.needsUpdate = true; tex.set(b.key + '|add', t2);
      }
      if (typeof sprBoardSeen === 'function') sprBoardSeen(b);         // the sprite library's entry (spritelib.js)
    }
  }
}
// Per render frame (gvmBlend), from the drawn pair: which sprite a record shows, its picture, blend and layer are
// GVM.B's; position and size glide from GVM.A's record when it held the same sprite (same texture key) nearby. All of it
// used to be set on arrival from the newest frame, a few game frames ahead of the pair, while the position glided
// between the pair: a record the game had reused (a shot's muzzle flash -> the item glint) showed the new picture at
// the old sprite's place, and sprites came and went frames early (user 2026-10-12: "sometimes the bullet or the shot
// sprite gets replaced with the glint sprite").
const GVM_BOARD_JUMP = 800;
// The cleaners' shot flash (record 0x1E 800F8074: template 0x800A743C, CLUT 0x7B58, flags | 0x41C): the game draws it
// semi-transparent, blend mode 0 (0.5 back + 0.5 front on the STP texels), so its pale centre looks dull against the dark
// (BUGS 44). The player's hit spark is the same picture drawn opaque (800A05D0, no flag 0x10), so semi 1 with that
// CLUT is the cleaners'. Option eflashAdd (NOT THE GAME): the whole sprite additive (back + front), as a glow.
function gvmEflashKey(key) { return key.split(',')[4] === '31576'; }
function gvmEflashAdd(b) { const c = document.getElementById('eflashAdd'); return !!(c && c.checked) && b.semi === 1 && gvmEflashKey(b.key); }
function gvmBoardsDraw(t) {
  const O = gvmOwn(), PA = O ? O.A : GVM.A, PB = O ? O.B : GVM.B; if (O) t = O.alpha;   // low input lag: the view's pair
  const L = PB && PB.boards, pool = GVM.boards || (GVM.boards = new Map()), tex = GVM.btex || (GVM.btex = new Map());
  const bA = PA && PA !== PB ? gvmBoardAt(PA) : null, seen = new Set();
  for (const b of L || []) {
    // tx, not t: a `const t` here shadowed the blend factor t, so every board position below came out NaN and no world
    // billboard (muzzle flash, hit burst, blood, moths) was drawn in game mode (found 2026-10-13)
    const add = gvmEflashAdd(b), tx = (add && tex.get(b.key + '|add')) || tex.get(b.key); if (!tx || !evGroup) continue;
    let sp = pool.get(b.r);
    if (!sp) {
      sp = new THREE.Sprite(new THREE.SpriteMaterial({depthWrite: false, transparent: true, alphaTest: 0.01}));
      if (typeof sprClamp === 'function') sprClamp(sp.material);       // spritelib.js: opacity may pass 1
      sp.renderOrder = 10; sp.userData.gvmBoard = true; pool.set(b.r, sp);   // fpsMarkers leaves these alone
    }
    if (sp.parent !== evGroup) evGroup.add(sp);
    const M = sp.material, k = b.shade / 128;
    sp.renderOrder = 10 + ((b.fl & 0x800) ? 0 : 2) + ((b.fl & 0x1000) ? 1 : 0);   // room, room front, actor, actor front
    if (M.map !== tx) { M.map = tx; M.needsUpdate = true; }
    const bl = add || b.semi === 2 || b.semi === 4 ? THREE.AdditiveBlending : b.semi === 3 ? THREE.SubtractiveBlending : THREE.NormalBlending;
    if (M.blending !== bl) { M.blending = bl; M.needsUpdate = true; }
    // not the game: fx.js blood boost times the sprite library's slider (spritelib.js; sprApply keeps it live)
    if (b._blood === undefined) b._blood = typeof bloodBoard === 'function' && bloodBoard(b.key);
    sp.userData.sprBase = b._blood ? bloodOpacity() : 1;
    if (typeof sprBoardKey === 'function') { sp.userData.sprKey = b._sk || (b._sk = sprBoardKey(b.key)); sprApply(sp); } else M.opacity = sp.userData.sprBase;
    M.color.setScalar(b.semi === 4 ? k * 0.25 : k);
    otlBoard(sp, b.fl);                        // depth and stencil for its ordering table (catalog_view.js)
    const a0 = bA && bA.get(b.r);
    const a = a0 && a0.key === b.key && Math.hypot(a0.x - b.x, a0.y - b.y, a0.z - b.z) < GVM_BOARD_JUMP ? a0 : b;
    sp.position.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
    sp.scale.set((a.hw + (b.hw - a.hw) * t) * 2, (a.hh + (b.hh - a.hh) * t) * 2, 1);
    if (typeof vrbFlashBoard === 'function') vrbFlashBoard(b, sp);
    sp.visible = true; seen.add(b.r);
  }
  for (const [r, sp] of pool) if (!seen.has(r)) sp.visible = false;
  if (typeof cutHitsTick === 'function') cutHitsTick(L);   // cuthits.js: cutscene gunfire hits (NOT THE GAME, BUGS 14)
}

// The spent shells' textures (gvmfx.js fxShells), kept as they arrive: the worker sends a texture once (again after a
// VRAM upload); fps.js fpsShells draws the frames on screen from here.
function gvmShellTex(list) {
  const T = GVM.stex || (GVM.stex = new Map());
  for (const s of list || []) {
    if (!s.rgba) continue;
    const c = document.createElement('canvas'); c.width = s.uw; c.height = s.vh;
    const d = new Uint8ClampedArray(s.rgba);
    for (let i = 3; i < d.length; i += 4) if (d[i]) d[i] = 255;   // 254 = STP set: only a semi record blends those (fpsShells)
    c.getContext('2d').putImageData(new ImageData(d, s.uw, s.vh), 0, 0);
    T.set(s.key, c);
  }
}

// The game's attached actors (gvmworker.js attState: the second draw list 0x800A8B60): the Licker's tongue (OBJ 0x71, one
// mesh per coordinate, part j + 1 drawn when its byte is set), the Tyrant's legs (TAIRANT 0x72 / TAIRANTB 0x76: one
// mesh on coordinate 0, its vertices the MIMe shape the game drew). Each part sits at the world matrix the game drew
// it with, blended between the last two game frames like the actors (gvmBlend). Record 0x13's three part actors
// (OBJ.DAT 0x77, rec13.js r13PartMesh): one mesh on coordinate 0, its 23 vertices the MIMe shape the game drew.
function gvmAttBuild(e) {
  let o = null, meshes = [];
  if (e.obj === 0x71 && typeof r0dTongueMeta !== 'undefined' && r0dTongueMeta) {
    o = r0dTongueMeshes(); meshes = o.children.slice(); o.userData.tongue = true;   // lit in gvmAttBlend (rec0d.js r0dTongueLight)
    for (const m of meshes) m.userData.tl.otl = true;                  // its enhanced-lighting material gets otlMark too
  }
  else if ((e.obj === 0x72 || e.obj === 0x76) && typeof r16LegsMesh === 'function') {
    const G = r16LegsMesh(e.beh === 0x17, e.obj === 0x76);                // the owner's behaviour: 0x17 wears the coat
    if (G) { o = new THREE.Group(); o.add(G.mesh); meshes = [G.mesh]; o.userData.legs = G; }
  } else if (e.obj === 0x77 && typeof r13PartMesh === 'function') {
    const m = r13PartMesh();                                            // null until OBJ_77 has loaded: built next frame
    if (m) { o = new THREE.Group(); o.add(m); meshes = [m]; o.userData.part13 = m; }
  }
  if (!o) return null;
  for (const m of meshes) {
    m.matrixAutoUpdate = true; m.frustumCulled = false;
    if (typeof otlMark === 'function') otlMark(m.material, 0);        // actor-OT geometry (catalog_view.js)
  }
  o.matrixAutoUpdate = true; o.matrix.identity(); o.userData.meshes = meshes; o.userData.gvmAtt = true;   // fps.js fpsMarkers leaves it alone
  return o;
}
function gvmAttKey(e) { return e.a + ':' + e.obj + ':' + e.beh; }
function gvmAtt(list) {
  const pool = GVM.att || (GVM.att = new Map()), seen = new Set();
  for (const e of list || []) {
    if (e.obj < 0 || !evGroup) continue;
    const key = gvmAttKey(e);                                            // the owner too: a heap address recurs across rooms
    let o = pool.get(key);
    if (!o) { o = gvmAttBuild(e); if (!o) continue; pool.set(key, o); }
    if (o.parent !== evGroup) { evGroup.add(o); o.visible = false; }   // shown by gvmAttBlend, from the drawn pair
    seen.add(key);
  }
}
// Option r16OneBody (NOT THE GAME, default on; user 2026-10-12: "I would love for both parts to act as a single body"):
// the Tyrant's legs drawn on the body's hip of the same game frame (gvmAttBlend)
function gvmOneBody() { const el = document.getElementById('r16OneBody'); return !el || el.checked; }
function gvmAttAt(m) { return m && m.att ? m._ai || (m._ai = new Map(m.att.map(e => [gvmAttKey(e), e]))) : null; }
const GVM_I12 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], GVM_LM = new THREE.Matrix4();
// The pair drawn is the actors' (gvmClock: GVM.A -> GVM.B, a few game frames behind the newest arrival) and so is the
// rule for a break: the owner's (gvmBlend: no blend across its clip change, nor from a frame it was not drawn in). Taken
// from the newest arrival (gvmAtt's list) at the pair's alpha, the Tyrant's legs ran 4 - 5 game frames ahead of his
// body and jumped when the pair stepped (user 2026-10-12: "his upper half and lower half ... get offset during
// animations ... the lower part slightly comes off"). The owner's draw-only offsets (floorfollow.js ffApply,
// handtouch.js htApply: a.gvmD) move the attachment with it: floor-follow lifted the body onto the floor and left the
// legs at the game's height. Called after the actors are placed.
function gvmAttBlend(t) {
  if (!GVM.att) return;
  const byA = gvmAttAt(GVM.A), byB = gvmAttAt(GVM.B);
  for (const [k, o] of GVM.att) {
    const B = byB && byB.get(k);
    o.visible = !!(B && B.drawn);
    if (!o.visible) continue;
    o.userData.e = B;
    const oA = GVM.A && B.k >= 0 ? GVM.A.actors[B.k] : null, oB = B.k >= 0 ? GVM.B.actors[B.k] : null;
    const brk = !!oB && (!oA || oA.drawn === false || oA.clip !== oB.clip);
    const A0 = brk || !byA ? null : byA.get(k), A = A0 && A0.drawn && A0.sup === B.sup && A0.wp.length === B.wp.length ? A0 : B;
    const own = B.k >= 0 && GVM.map ? GVM.map.get(B.k) : null, D = own && own.o && own.o.visible ? own.gvmD : null;
    // one body (not the game, option r16OneBody): the legs on this frame's hip instead of the game's copy of last
    // frame's (gvmworker.js attState e.hip / e.lag)
    const one = !!o.userData.legs && gvmOneBody(), onHip = (E, w) => {
      if (!one || !E.lag || !E.hip) return w;
      const c = new Float32Array(w); c[9] = E.hip[0]; c[10] = E.hip[1]; c[11] = E.hip[2]; return c;
    };
    o.userData.meshes.forEach((m, j) => {
      const b = onHip(B, B.wp.subarray(j * 12, j * 12 + 12)), a = onHip(A, A.wp.subarray(j * 12, j * 12 + 12));
      // no coordinate, a part byte of 0, or a zero scale (the legs' +0x170 at 0: "LegsHidden") draws nothing
      const det = b.length === 12 ? Math.abs(gvmDet(b, 0)) : 0;
      m.visible = !!B.on[j] && det > 1e-6;
      if (!m.visible) return;
      gvmRoot(m, Math.abs(gvmDet(a, 0)) > 1e-6 ? a : b, b, t);
      if (D) m.position.set(m.position.x + D[0], m.position.y + D[1], m.position.z + D[2]);
    });
    const G = o.userData.legs;
    if (G && B.lv) {
      const n = B.lv.length, V = o.userData.lv || (o.userData.lv = new Float32Array(n)), La = A.lv && A.lv.length === n ? A.lv : B.lv;
      for (let i = 0; i < n; i++) V[i] = La[i] + (B.lv[i] - La[i]) * t;
      pose(G.mesh, [GVM_I12], V, () => 0);
      // lit like the body (rec16.js r16LegsLight): the rotation is the drawn world matrix's (gvmRoot), the owner the
      // actor slot that loaded the legs (gvmworker.js attOwners)
      const e = GVM_LM.makeRotationFromQuaternion(G.mesh.quaternion).elements;
      r16LegsLight(G, [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]], GVM.map && B.k >= 0 ? GVM.map.get(B.k) : null);
    }
    if (o.userData.tongue) {
      // option r0dBake toggled: drop it, gvmAtt builds the other mesh set on the next arrival
      if (o.userData.bake !== (typeof r0dBakeOn === 'function' && r0dBakeOn())) { o.removeFromParent(); GVM.att.delete(k); continue; }
      // lit like the body (BUGS 12, rec0d.js r0dTongueLight): each mesh from its own drawn rotation (gvmRoot)
      const own2 = GVM.map && B.k >= 0 ? GVM.map.get(B.k) : null;
      for (const m of o.userData.meshes) if (m.visible) {
        const e = GVM_LM.makeRotationFromQuaternion(m.quaternion).elements;
        r0dTongueLight(m, [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]], own2);
      }
    }
    const P13 = o.userData.part13;
    if (P13 && B.lv) {
      const n = B.lv.length, V = o.userData.lv || (o.userData.lv = new Float32Array(n)), La = A.lv && A.lv.length === n ? A.lv : B.lv;
      for (let i = 0; i < n; i++) V[i] = La[i] + (B.lv[i] - La[i]) * t;
      r13PartPose(P13, V);
    }
  }
}

function gvmPad() {       // raw PSX word, active low: UP bit 4, RIGHT 5, DOWN 6, LEFT 7
  let w = 0xFFFF;
  if (evKeys['i']) w &= ~0x10;
  if (evKeys['l']) w &= ~0x20;
  if (evKeys['k']) w &= ~0x40;
  if (evKeys['j']) w &= ~0x80;
  if (evKeys['u']) w &= ~0x0800;                     // R1: aim
  if (evKeys['o']) w &= ~0x2000;                     // circle: fire (the aim code's fire bit 0x20, byte-swapped)
  return w;
}
setInterval(() => {                                  // pad changes go to the worker (not used while fps.js drives)
  if (!GVM.on || (typeof fps !== 'undefined' && fps.on)) return;
  const p = gvmPad(); if (p !== GVM.pad) { GVM.pad = p; gvmSend({pad: p}); }
}, 1000 / 60);

// Display smoothing. The game advances in whole frames in the worker; only the DRAWING is blended between the last
// two snapshots at display rate, the way the baked clips play smoothly outside game-code mode. Bones: rotation
// slerped (quaternion of the 3x3), translation lerped; a part whose matrix is not a pure rotation
// (|det - 1| > 0.05) is lerped element-wise instead.
const GVM_Q = [new THREE.Quaternion(), new THREE.Quaternion()], GVM_M = new THREE.Matrix4();
function gvmAlpha() { return GVM.alpha ?? 1; }

// Display clock (BACKLOG 41: moving targets were hard to follow). The game makes a frame every 2 VBlanks (3 when one
// spills), but frames reach the page unevenly: a pass's work varies (20-33 ms) and the page takes the message between
// two renders (arrival gaps in C/0AD at 150%: median 33 ms, 90th percentile 41, max 114). Blending by arrival time
// (mode 'arrival', the old one) restarted the blend at each arrival: an early frame jumped the picture forward, a late
// one held it, so the speed on screen changed from frame to frame. Mode 'smooth' draws on the game's own timeline:
// each snapshot sits at its VBlank count (m.vb) and the picture shows game time G = now / VBLANK - D. D is the delay
// that kept recent frames in time: frame i had to arrive before G passed the frame before it, so it needed
// D >= arrival / VBLANK - vb + its VBlank step; the target is the 95th percentile of that over the last 90 frames,
// + 0.25. D eases toward it (at most 15% slower or 3% faster than real time; more than 3 VBlanks off snaps), so the
// speed on screen is the game's own. A frame after a stall (a step over 4 VBlanks) is not counted: the picture holds
// through it and jumps, as the PSX freezes and jumps. Mode 'none' shows each game frame as it arrives (30 fps steps).
const GVM_VB = 1000 / 60;                      // gvmworker.js VBLANK
function gvmClockPush(m) {
  const now = performance.now(), H = GVM.H, P = H[H.length - 1], step = P ? m.vb - P.vb : 0;
  if (!P || !(step > 0) || step > 60 || P.stage !== m.stage || P.room !== m.room) { H.length = 0; GVM.ck = null; }   // a new timeline
  H.push(m); if (H.length > 8) H.shift();
  // a hold (gvmworker.js roomHold, m.hw ms: the page loaded and drew the room) is time the game did not run: the clock
  // moves by it, so the picture goes on from the frame it held. Before, the frames after it were drawn as late ones and
  // the picture skipped ahead (6/0 coast: vb 2039 -> 2063 -> 2073 -> 2085, three letterbox steps never shown)
  if (m.hw > 0 && GVM.ck) { const s = m.hw / GVM_VB, ck = GVM.ck; ck.D += s; ck.T += s; for (let i = 0; i < ck.need.length; i++) ck.need[i] += s; }
  const need = now / GVM_VB - m.vb + (step > 0 && step <= 4 ? step : 2);
  if (!GVM.ck) { GVM.ck = {need: [], D: need + 0.25, T: need + 0.25, t: now, holds: 0, frames: 0, lag: 0}; return; }
  const ck = GVM.ck;
  if (step <= 4) { ck.need.push(need); if (ck.need.length > 90) ck.need.shift(); }
  const s = ck.need.slice().sort((a, b) => a - b);
  if (s.length) ck.T = s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] + 0.25;   // none yet (only stall steps): keep the first
  // A/V: the picture waits for the sound (user report 2026-10-04: the Licker's hand and foot sounds came after its steps).
  // A sound keyed in a game frame is heard ~105-140 ms after the frame reaches the page (the worklet's lead, 40 ms then
  // (a 20 ms floor since 2026-10-13, GVM_WORKLET), up to a pass of 33 ms because a pass's SPU log goes as one batch at
  // its end, and the output's own base + output latency,
  // 66 ms measured here), while the picture showed the frame ~40 ms after it arrived: the sound trailed by ~100 ms. On
  // the PSX a key-on is heard at once and a pass's picture is shown from the VBlank that ends it, so the sound comes
  // first, by up to two VBlanks. The picture now shows game time G = (the VBlank being heard) - 1: the worklet reports
  // the worker clock it rendered at a context frame (stat pr / fr), the context's output timestamp says which frame is
  // being heard now, and the SPU clock is VBlanks since spu.vb0 (gvmspu.js spu.sync: 44100 / 59.94 samples each). At
  // most GVM_AVCAP VBlanks are added, so an audio backlog after a stall (lead up to 640 ms, caught up at 3%) never drags
  // the picture with it. Mouse look turns the camera at once either way (fpsCamera). localStorage gvmAvSync = '0' is off.
  // the target without the wait for the sound (gvmLowLag: the player's own view). Not the 95th percentile + 0.25 the
  // picture uses: the picture also has the sound wait on top, so it never ran out of frames, but the view alone held on
  // the 5% of late frames and then jumped (measured 8/2: game-time speed per render frame sd 0.42 against the picture's
  // 0.07, 3.3% of frames still; user 2026-11-11: "it feels like the game has lost its smooth fps and smooth motion").
  // The latest frame of the last 90 + 0.75 VBlank (one render frame of the page's own timing) covers them all.
  ck.Tb = s.length ? s[s.length - 1] + 0.75 : ck.T;
  if (gvmOpt('gvmAvSync', true)) {
    if (!(now - (GVM.avT || 0) < 250)) { GVM.avT = now; const A = GVM.au; if (A && A.node) A.node.port.postMessage('stat'); }
    const vb = gvmHeardVb(now);
    ck.av = 0;
    if (vb !== null) { const T = now / GVM_VB - (vb - (gvmPicSync() ? 0 : 1)); if (T > ck.T) { ck.av = Math.min(T, ck.T + GVM_AVCAP) - ck.T; ck.T += ck.av; } }
  }
}
// Picture with the sound (NOT THE GAME; BUGS 4, user 2026-10-19 "2 yes, synced option"): the console shows a pass's
// picture a flip after its sound is keyed, so the sound leads by ~70 ms at a 3-VBlank pace (measured 3/1: drawn game
// time = heard - 4.25 VBlanks). With the box gvmPicSync (on by default) game frame k is drawn at its own VBlank (the
// pair H[k] -> H[k + 1] at G, not H[k - 1] -> H[k]) and G = the VBlank being heard, no 1-VBlank margin.
// The player's own pair (gvmLowLag), or null when the picture's pair applies: only in play, with the player's view (no
// script camera, pickup, hand-back, menu, title or door). Used for the eye (fpsCamera) and the player's own shot
// feedback: the 2D layer (gun, HUD, shells: fpsFx / fpsShells / fpsHud), the world billboards (muzzle flash, sparks,
// blood: gvmBoardsDraw) and the muzzle flash light (fps.js envLight). User 2026-11-11: "shooting laggy too": the 2D
// layer showed a shot ~230 ms after the click (the game fires at ~110 ms; the sound wait and the one-flip hold the rest).
function gvmOwn() {
  const V = GVM.V, L = GVM.L || GVM.B;
  if (!V || !V.A || !V.B || !gvmLowLag() || !L || L.adopt || L.menu || L.title || L.trans || GVM.door || GVM.loading) return null;
  return [V.A, V.B, GVM.A, GVM.B].every(m => m && m.cam && !m.cam.own) ? V : null;
}
function gvmLowLag() { const c = document.getElementById('gvmLowLag'); return c ? c.checked : gvmOpt('gvmLowLag', true); }
function gvmPicSync() { const c = document.getElementById('gvmPicSync'); return c ? c.checked : gvmOpt('gvmPicSync', true); }
const GVM_AVCAP = 12;                          // VBlanks (200 ms)
function gvmHeardVb(now) {                     // the game VBlank whose sound is coming out of the speakers now, or null
  const A = GVM.au, s = A && A.stat, L = GVM.L;
  if (!s || s.pr == null || !s.mirror || !A.ctx || A.ctx.state !== 'running' || !L || !L.au || L.au.length < 5) return null;
  const ts = A.ctx.getOutputTimestamp && A.ctx.getOutputTimestamp();
  if (!ts || !ts.performanceTime) return null;
  const f = (ts.contextTime + (now - ts.performanceTime) / 1000) * s.sr - s.fr;   // context frames since the report
  if (!(f > -s.sr && f < s.sr)) return null;                                      // a stale report
  return L.au[4] + (s.pr + f) / (44100 / 59.94);
}
// The PSX shows a pass's picture one flip late: the VSync callback 8006F8CC draws the list the pass made into the half
// not on screen and shows the half the previous flip drew (measured in the VM, 0/1: the display start GP1 05h goes
// y 256 / 0 / 256.. while each list's E3h draw area is y 0 / 256 / 0..). So frame k (stamped vb at the flip that ends
// it) is on screen from the next flip, H[k + 1].vb, and through a long pass the screen keeps the frame before. The
// pair drawn at game time G in [H[k].vb, H[k + 1].vb) is H[k - 1] -> H[k]; the game's own 2D picture, its backdrop,
// the fills and the text (fpsFx, fpsFillPass, gvmMsg) take the frame on screen, GVM.P = A. Before, the newest frame
// showed at once: the reader's start (diary 0/1) is a pass whose list holds only the play pass's queued HUD sprites
// (the weapon icon, the ECG) on black, and the next pass loads the reader for 242 ms; the PSX keeps the room on
// screen through the load and shows that list for one frame, the page held it for the whole load (user report
// 2026-10-12: "upon entering the reading mode the HUD doesn't disappear right away"). The sound now leads the picture
// by that flip, as on the console. motion 'none' (an option) shows the newest frame.
function gvmClock() {                          // this render frame's pair of game frames and the blend between them
  const H = GVM.H, n = H.length, mode = GVM.motion || 'smooth', now = performance.now();
  if (!n) return;
  if (mode === 'none' || n < 2) { GVM.A = GVM.B = H[n - 1]; GVM.alpha = 1; }
  else if (mode === 'arrival' || !GVM.ck) { GVM.A = H[Math.max(0, n - 3)]; GVM.B = H[n - 2]; GVM.alpha = GVM.dt ? Math.min(1, (now - GVM.tB) / GVM.dt) : 1; }
  else {
    const ck = GVM.ck, dv = Math.min(6, (now - ck.t) / GVM_VB), e = ck.T - ck.D;
    if (!(Math.abs(e) <= 3)) ck.D = ck.T; else ck.D += e > 0 ? Math.min(e, 0.15 * dv) : Math.max(e, -0.03 * dv);
    const G = now / GVM_VB - ck.D;
    let k = n - 2; while (k > 0 && H[k].vb > G) k--;
    if (gvmPicSync()) { GVM.A = H[k]; GVM.B = H[k + 1]; GVM.alpha = Math.max(0, Math.min(1, (G - H[k].vb) / (H[k + 1].vb - H[k].vb))); }
    else { GVM.A = H[Math.max(0, k - 1)]; GVM.B = H[k]; GVM.alpha = k ? Math.max(0, Math.min(1, (G - H[k].vb) / (H[k + 1].vb - H[k].vb))) : 1; }
    // NOT THE GAME (gvmLowLag, user 2026-11-11: "there is noticeable input lag during gameplay"): the wait for the
    // sound above holds the whole picture back by what the audio path takes (measured 8/2: 60-100 ms on a 15-35 ms
    // base), so a step or a turn of the body showed ~0.1 s after the key. The player's own view (fps.js fpsCamera: the
    // eye) is drawn from its own clock without that wait, eased the same way; actors, effects and the 2D layer keep the
    // sound's. GVM.V is that pair.
    const tb = ck.Tb ?? ck.T; if (ck.Db === undefined) ck.Db = tb;
    const eb = tb - ck.Db; if (!(Math.abs(eb) <= 3)) ck.Db = tb; else ck.Db += eb > 0 ? Math.min(eb, 0.15 * dv) : Math.max(eb, -0.03 * dv);
    const Gv = now / GVM_VB - Math.min(ck.Db, ck.D);
    let kv = n - 2; while (kv > 0 && H[kv].vb > Gv) kv--;
    if (gvmPicSync()) GVM.V = {A: H[kv], B: H[kv + 1], alpha: Math.max(0, Math.min(1, (Gv - H[kv].vb) / (H[kv + 1].vb - H[kv].vb)))};
    else GVM.V = {A: H[Math.max(0, kv - 1)], B: H[kv], alpha: kv ? Math.max(0, Math.min(1, (Gv - H[kv].vb) / (H[kv + 1].vb - H[kv].vb))) : 1};
    ck.vlag = (Gv - G) * GVM_VB;                                   // ms the view leads the rest of the picture
    ck.frames++; if (G > H[n - 1].vb) ck.holds++;
    ck.lag = ck.lag * 0.95 + (H[n - 1].vb - G) * GVM_VB * 0.05;    // ms the picture runs behind the newest game frame
  }
  if (mode === 'none' || n < 2 || mode === 'arrival' || !GVM.ck) GVM.V = null;
  GVM.P = GVM.A || GVM.B;
  if (GVM.ck) GVM.ck.t = now;
  gvmCoastFade();
  // GVM.mlog = []: the game time drawn per render frame, for a smoothness check (gvmMotionStat in the console)
  if (GVM.mlog && GVM.A) GVM.mlog.push([now, GVM.A.vb + (GVM.B.vb - GVM.A.vb) * GVM.alpha, GVM.L.vb]);
}
// The drawn game time's speed per render frame relative to real time (1 = the game's own pace): mean, spread, the
// share of render frames that stood still or jumped (over 1.5x), and how far the picture ran behind the newest frame
function gvmMotionStat(L = GVM.mlog) {
  const r = []; for (let i = 1; i < L.length; i++) { const dt = L[i][0] - L[i - 1][0]; if (dt > 0) r.push((L[i][1] - L[i - 1][1]) * GVM_VB / dt); }
  const mean = r.reduce((s, x) => s + x, 0) / r.length, sd = Math.sqrt(r.reduce((s, x) => s + (x - mean) ** 2, 0) / r.length);
  return {frames: r.length, mean: +mean.toFixed(3), sd: +sd.toFixed(3), still: +(r.filter(x => x < 0.05).length / r.length).toFixed(3),
    jump: +(r.filter(x => x > 1.5).length / r.length).toFixed(3), lagMs: +(L.reduce((s, x) => s + (x[2] - x[1]), 0) / L.length * GVM_VB).toFixed(1)};
}
function gvmBoardAt(m) { return m && m.boards ? m._bi || (m._bi = new Map(m.boards.map(b => [b.r, b]))) : null; }
function gvmQuat(m, o, q) {
  GVM_M.set(m[o], m[o + 1], m[o + 2], 0, m[o + 3], m[o + 4], m[o + 5], 0, m[o + 6], m[o + 7], m[o + 8], 0, 0, 0, 0, 1);
  return q.setFromRotationMatrix(GVM_M);
}
function gvmDet(m, o) {
  return m[o] * (m[o + 4] * m[o + 8] - m[o + 5] * m[o + 7]) - m[o + 1] * (m[o + 3] * m[o + 8] - m[o + 5] * m[o + 6]) + m[o + 2] * (m[o + 3] * m[o + 7] - m[o + 4] * m[o + 6]);
}
// An actor's root from the game's world matrix M = R * S (rows, then t): S = the column lengths, R = M / S. Rotation
// slerped, scale and position lerped between the last two game frames.
// A zero column is a real scale 0, not a missing one: 12/5's Tyrant waits in the shaft at +0x170 = 0 (800FBECC, VM:
// root matrix all 0 from the second frame of sub 22) and the game draws him as a point. Read as scale 1 he hung in
// the shaft at full size, posed by a clip push that never runs there (BACKLOG 23). Such a matrix has no rotation to
// take: the other frame's is used, or the last one kept.
const GVM_RQ = [new THREE.Quaternion(), new THREE.Quaternion()], GVM_RS = [[1, 1, 1], [1, 1, 1]];
function gvmRootSplit(m, k) {
  const S = GVM_RS[k];
  for (let j = 0; j < 3; j++) S[j] = Math.hypot(m[j], m[3 + j], m[6 + j]);
  if (!(S[0] > 1e-9 && S[1] > 1e-9 && S[2] > 1e-9)) return null;
  GVM_M.set(m[0] / S[0], m[1] / S[1], m[2] / S[2], 0, m[3] / S[0], m[4] / S[1], m[5] / S[2], 0, m[6] / S[0], m[7] / S[1], m[8] / S[2], 0, 0, 0, 0, 1);
  return GVM_RQ[k].setFromRotationMatrix(GVM_M);
}
function gvmRoot(o, A, B, t) {
  const qa = gvmRootSplit(A, 0), qb = gvmRootSplit(B, 1);
  if (qa && qb) o.quaternion.copy(qa.slerp(qb, t)); else if (qa || qb) o.quaternion.copy(qa || qb);
  const SA = GVM_RS[0], SB = GVM_RS[1];
  o.scale.set(SA[0] + (SB[0] - SA[0]) * t, SA[1] + (SB[1] - SA[1]) * t, SA[2] + (SB[2] - SA[2]) * t);
  o.position.set(A[9] + (B[9] - A[9]) * t, A[10] + (B[10] - A[10]) * t, A[11] + (B[11] - A[11]) * t);
}
// NOT THE GAME, draw only (user 2026-11-01, C/0AD's CT scanner: "the last frame before cutting to ct machine camera
// despawns zombies, I want them stay until the camera switches so that they don't pop out of frame"). A script that takes
// the camera clears the actors it does not want in the shot in the same game frame as it moves the view, but the game
// drew that frame with the matrix GsSetRefView2 had already made (GsWSMATRIX changes one game frame later): measured
// 12/2, the scanner's control panel, VM 2026-11-01: vb n-2 zombies ab/ac/ad drawn, eye (-4000,-1614,-2316) ws row 1,0,0;
// vb n zombies not drawn, eye already (-1290,-1620,-3053), ws still 1,0,0 (the old view); vb n+2 ws 0.64,0,-0.77 (the
// new shot). So for one game frame the old view shows the room with the zombies gone. Here, when the frame shown
// (GVM.B) hides an actor that the frame before it drew, the camera did not cut between those two and does cut to the
// frame after, the actor is drawn as that earlier frame had it (no blend) until the cut. GVM_PRECUT = false: the game's.
function gvmPreCutHold() {
  const out = new Map(), H = GVM.H, S = GVM.B;
  if (window.GVM_PRECUT === false || !S || !H) return (gvmRideHold(out), out);
  const i = H.indexOf(S), P = i > 0 ? H[i - 1] : null, N = i >= 0 && i + 1 < H.length ? H[i + 1] : null;
  if (!P || !N || !S.cam || !P.cam || !N.cam || !(S.cam.own || N.cam.own) || gvmCamCut(P.cam, S.cam) || !gvmCamCut(S.cam, N.cam)) return (gvmRideHold(out), out);
  for (const k in S.actors) {
    const s = S.actors[k], p = P.actors && P.actors[k];
    if (s && p && s.drawn === false && p.drawn !== false && p.id === s.id) out.set(+k == k ? +k : k, p);
  }
  GVM.preCut = out.size ? (GVM.preCut | 0) + 1 : GVM.preCut;
  gvmRideHold(out);
  return out;
}
// Actors the stage code carries on a room object (user 2026-11-01, C/0AD: "the key position is not how the game has it
// when bed slides out"). The room objects are posed from the newest game frame (gvmRoomObj on arrival: GVM.robj), the
// actors from the drawn pair (gvmClock), which runs behind it by the A/V lag (ck.lag, ~3-6 game frames): the CT bed led
// the key it carries by up to ~140 units while sliding (23 a game frame; the script 800F16DC moves both by the same
// step in the same frame: bed object 2 z 0 -> -2300, the key's record z 2200 -> -100). At rest both are the game's
// (key (2600, -900, -100), the game's own picture agrees, vb 12255). Such an actor is drawn from the same newest frame
// as its room object, unblended. Key: 'stage/room' -> actor ids.
const GVM_RIDE = {'12/2': [0x51]};
function gvmRideHold(out) {
  const L = GVM.L, ids = L && GVM_RIDE[L.stage + '/' + L.room];
  if (!ids || !GVM.B || GVM.B.stage !== L.stage || GVM.B.room !== L.room || window.GVM_RIDE_OFF) return;
  L.actors.forEach((s, k) => { if (s && ids.includes(s.id) && !out.has(k)) out.set(k, s); });
}
function gvmBlend() {
  if (!GVM.on || !GVM.L) return;
  gvmClock();
  // Across a cut of the game's camera nothing is blended: one frame is shown whole, its camera (gvmGameCam), actors,
  // boards and attachments. 7/0, the alley scene after Ark's "Wha...?": the game places the zombie in
  // front of him and turns it from yaw 1024 to 2048 in the frame its camera jumps to Ark's eye (game frames 3310 ->
  // 3321, 11 VBlanks apart, a load stall); the zombie was slerped between the two under the new camera, so it was seen
  // turning to face him for up to ~180 ms (user, 2026-10-05: "the zombie has to be already facing me by the time
  // camera switches so it's a clean cut"). Only a camera the game owns on either side counts: the mouse camera turns
  // the game's matrix too, and a fast flick is not a cut.
  const A0c = GVM.A && GVM.A.cam, B0c = GVM.B && GVM.B.cam;
  // And the cut comes when the newer frame is on screen, not one game frame before: the pair H[k-1] -> H[k] is drawn while
  // the PSX still shows H[k-1] (gvmClock), and the 2D picture, fills and text already take that one (GVM.P = A). Showing
  // B's camera and actors at once put every cut a game frame ahead of the console and of its own subtitles and effects
  // (10/4, the Umbrella cutscene, A/B against the game's picture 2026-10-18: each cut one frame early). So across a cut
  // the whole render frame takes the older frame (B = A): camera, actors, visibility, boards, still no blend.
  const cut = !!(GVM.A && GVM.A !== GVM.B && A0c && B0c && (A0c.own || B0c.own) && gvmCamCut(A0c, B0c));
  GVM.cut = cut;
  if (cut) GVM.B = GVM.A;
  const t = GVM.A && !cut ? gvmAlpha() : 1, e = GVM_M.elements;
  gvmRstBlend(t);
  // the door model between the drawn pair's clip frames (catalog_view.js catShowFrame blends toward catBlendTo)
  if (GVM.door && GVM.doorReady && cur && cur.d && /^DOOR_/.test(cur.d.id) && clipData) {
    const dA = GVM.A && GVM.A.door, dB = GVM.B && GVM.B.door;
    let a, b;
    if (dB && dB.frame >= 0 && dB.type === GVM.door.type) { b = gvmDoorFrame(dB); a = dA && dA.frame >= 0 && dA.type === dB.type ? gvmDoorFrame(dA) : b; }
    else if (GVM.doorF) ({a, b} = GVM.doorF);
    if (b > a && b - a <= 4) { frame = a; catBlendTo = {f: b, t}; catShowFrame(); catBlendTo = null; }
    else if (b != null && frame !== b) { frame = b; catShowFrame(); }
  }
  gvmBoardsDraw(t);                                             // billboards: the drawn pair's, same blend as actors
  gvmFxmDraw(t);
  // Every render frame, not only per game frame: viewer-side code (a cutscene preview's group switch, a 0x33 wake row,
  // a script track) could show an actor the game is not running, or fade a bound one to the dormant 0.45, between two
  // game frames - a see-through copy flickering at the render rate that no shot could hit (user report 2026-10-04:
  // 4/000's killed Hunter, 3/043's prisoners). Only what the game draws is drawn, opaque.
  const bound = new Set(), hold = gvmPreCutHold();
  for (const [k, a] of GVM.map) {
    const s = hold.get(k) || GVM.B.actors[k]; if (!s) continue;
    // a root scale of 0 (gvmRoot) draws a point: nothing to see, and no lamp shadow or contact blob either
    bound.add(a); a.o.visible = s.drawn !== false && !(s.sc && !s.sc[0] && !s.sc[1] && !s.sc[2]);
    if (a.mesh && a.mesh.material.opacity !== 1) { a.mesh.material.transparent = false; a.mesh.material.opacity = 1; }
  }
  for (const a of evActors) {
    if (a.o && !bound.has(a)) a.o.visible = false;
    // the viewer ports' own attachments: the game's are drawn from its list instead (gvmAtt)
    if (a.tongue) a.tongue.visible = false;
    if (a.r16legs) a.r16legs.mesh.visible = false;
    if (a.r13parts) for (const g of a.r13parts) g.visible = false;
  }
  const now = performance.now(), ffDt = Math.min(4, (now - (GVM.ffT || now)) / (1000 / 30)); GVM.ffT = now;
  if (typeof faceGvmPose === 'function') faceGvmPose([...GVM.map.values()]);   // NOT THE GAME: animated faces (faces.js)
  for (const [k, a] of GVM.map) {
    const hk = hold.get(k), B = hk || GVM.B.actors[k], A0 = hk || (GVM.A ? GVM.A.actors[k] : null);
    if (!B) continue;
    // no blend across a clip change, nor from a frame the game did not draw the actor in (it is placed, then shown)
    const A = A0 && A0.drawn !== false && A0.clip === B.clip && A0.pose.length === B.pose.length ? A0 : B;
    if (B.rw) gvmRoot(a.o, A.rw && A.sup === B.sup ? A.rw : B.rw, B.rw, t);   // the root's world matrix (gvmworker.js rootWorld)
    else {
      a.o.position.set(A.x + (B.x - A.x) * t, A.y + (B.y - A.y) * t, A.z + (B.z - A.z) * t);
      let d = ((B.yaw - A.yaw) & 0xFFF); if (d > 0x800) d -= 0x1000;
      a.o.rotation.y = ((A.yaw & 0xFFF) + d * t) * Math.PI / 2048;
      // the root's scale (gvmworker.js rootScale): local to the yaw, as the game's R * S
      if (B.sc) { const S = A.sc || B.sc; a.o.scale.set(S[0] + (B.sc[0] - S[0]) * t, S[1] + (B.sc[1] - S[1]) * t, S[2] + (B.sc[2] - S[2]) * t); }
    }
    if (B.it != null) gvmItemOpt(a, B);                           // NOT THE GAME, draw only: the two item options
    if (typeof zjDrive === 'function') zjDrive(a, B);             // NOT THE GAME, draw only: the zombie jaw (zjaw.js)
    if (!gvmFootDraw(a, t, ffDt)) {
      const n = (a.clip ? a.clip.n : a.meta.coords) * 12;
      // a buffer of our own: a viewer port's revPose can be a view into a shared baked graph (rec0d.js r0dRev), and
      // writing the game's pose through it corrupted that graph for every Licker using it
      const out = a.gvmPose && a.gvmPose.length === n ? a.gvmPose : (a.gvmPose = new Float32Array(n));
      a.revPose = out;
      for (let o = 0; o + 12 <= Math.min(n, B.pose.length); o += 12) {
        if (Math.abs(gvmDet(A.pose, o) - 1) > 0.05 || Math.abs(gvmDet(B.pose, o) - 1) > 0.05) {
          for (let i = 0; i < 9; i++) out[o + i] = A.pose[o + i] + (B.pose[o + i] - A.pose[o + i]) * t;
        } else {
          gvmQuat(A.pose, o, GVM_Q[0]).slerp(gvmQuat(B.pose, o, GVM_Q[1]), t);
          GVM_M.makeRotationFromQuaternion(GVM_Q[0]);
          for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[o + i * 3 + j] = e[j * 4 + i];
        }
        for (let i = 9; i < 12; i++) out[o + i] = A.pose[o + i] + (B.pose[o + i] - A.pose[o + i]) * t;
      }
      actorPose(a);
    }
    const px = a.o.position.x, py = a.o.position.y, pz = a.o.position.z;
    if (typeof snDropApply === 'function') snDropApply(a, B, t);         // NOT THE GAME, draw only: snipedrop.js (stage 5 snipers fall at once)
    if (typeof ffApply === 'function') ffApply(a, ffDt);         // NOT THE GAME, draw only: floorfollow.js (off = the game's Y)
    if (typeof htApply === 'function' && !B.cr) htApply(a);               // NOT THE GAME, draw only: handtouch.js (zombies' hands out of the walls)
    const D = a.gvmD || (a.gvmD = [0, 0, 0]);                    // those offsets, for its attachments (gvmAttBlend)
    D[0] = a.o.position.x - px; D[1] = a.o.position.y - py; D[2] = a.o.position.z - pz;
    if (a.lb) a.lb.position.set(a.o.position.x, a.o.position.y - 2400, a.o.position.z);
  }
  if (typeof rdApply === 'function') rdApply([...GVM.map.values()]);   // NOT THE GAME, draw only: ragdoll.js (bodies out of each other)
  gvmAttBlend(t);
  if (typeof cbTick === 'function') cbTick();                  // NOT THE GAME, draw only: cutscene blood (cutblood.js)
}
// NOT THE GAME, draw only (BUGS 8 / 9; user 2026-10-18: "yes, add both as labelled options"). The game draws both as the
// viewer does by default (A/B against its own picture: captures/bug08_handgunC_ab.jpg).
// - "items on their surface" (gvmItemLift): an item at rest (no super coordinate) is placed with its model origin at its
//   y, and the weapon models are centred on their origin (ITEM_00..08: y -96..96 to -151..151), so half of each sinks
//   into what it lies on (14/4's Handgun C into its crate, 3/1AC's Shotgun into the floor). With the option the item is
//   raised until its lowest vertex, after the root's own turns and scale, is at its y. Items modelled from their base
//   (ITEM_0D..0F, 14..17: y -n..0) do not move; nothing is ever lowered.
// - "centre the picked-up item" (gvmItemCentre): the pickup 80087784 hangs the item under the view coordinate 0x800A8A08
//   at t = (0, 0, -1500), moved by the item's row of 0x800A34A0 (item, y, z: most items y 100..600 below the view axis,
//   Handgun C 100), and spins it about its model origin (ITEM_15..17's origin is at their base). The view coordinate is
//   not the camera: on its axis Handgun C sat higher still (pane 14/4: 100 units up, away from the centre). With the
//   option the item is moved, at its own depth from the drawn camera, until its model's box centre is on the camera's
//   axis (the middle of the picture); turn, spin and scale stay the game's. The camera is the one the previous render
//   frame drew with (the game holds it still through a pickup).
function gvmItemOn(k) { return GVM.iopt ? GVM.iopt[k] : false; }
function gvmItemVerts(a) {
  if (a.iverts !== undefined) return a.iverts;
  const C = a.meta && a.meta.corners; if (!C || !C.length) return (a.iverts = null);
  const v = [], seen = new Set();
  for (const q of C) { const key = q[0] + ',' + q[1] + ',' + q[2]; if (!seen.has(key)) { seen.add(key); v.push(q[0], q[1], q[2]); } }
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < v.length; i += 3) { x0 = Math.min(x0, v[i]); x1 = Math.max(x1, v[i]); y0 = Math.min(y0, v[i + 1]); y1 = Math.max(y1, v[i + 1]); z0 = Math.min(z0, v[i + 2]); z1 = Math.max(z1, v[i + 2]); }
  return (a.iverts = {v, c: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2]});
}
function gvmItemOpt(a, B) {
  if (!gvmItemOn('lift') && !gvmItemOn('centre')) return;
  const V = gvmItemVerts(a), W = B.rw; if (!V || !W) return;
  if (!B.sup) {
    if (!gvmItemOn('lift')) return;
    let lo = 0;                                                        // y grows downward: the lowest vertex has the largest y
    for (let i = 0; i < V.v.length; i += 3) lo = Math.max(lo, W[3] * V.v[i] + W[4] * V.v[i + 1] + W[5] * V.v[i + 2]);
    a.o.position.y -= lo;
  } else if (gvmItemOn('centre') && typeof camera !== 'undefined' && a.o.parent) {
    const o = a.o; o.updateMatrixWorld(true); camera.updateMatrixWorld();
    const P = o.localToWorld(GVM_IV[0].set(V.c[0], V.c[1], V.c[2])), Q = GVM_IV[1].copy(P).applyMatrix4(camera.matrixWorldInverse);
    Q.x = 0; Q.y = 0; Q.applyMatrix4(camera.matrixWorld);             // the same depth, on the camera's axis
    o.parent.worldToLocal(P); o.parent.worldToLocal(Q);
    o.position.add(Q.sub(P));
  }
}
const GVM_IV = [new THREE.Vector3(), new THREE.Vector3()];
function gvmPlayerPos() {              // the player's position as drawn (blended the same way), game units
  if (!GVM.B) return null;
  const B = GVM.B.player, A = GVM.A ? GVM.A.player : B, t = gvmAlpha();
  return [0, 1, 2].map(i => A[i] + (B[i] - A[i]) * t);
}
// Room-object restarts between the drawn pair (BUGS 23, user 2026-10-18: "2/261 three panels rise choppy (stepped)").
// catLoadPose posed a restarted section at the newest frame's room-draw count n, re-posed per game frame only: the
// panels stood still every other render frame and ran a game frame or two ahead of the actors (the drawn pair is
// H[k-1] -> H[k], gvmClock). GVM.rstF = the pair's entries with n blended by the actors' t (an entry new in B, or one
// whose count went back or jumped over 4, is drawn at B's own n); the room is re-posed when a position changes.
function gvmRstBlend(t) {
  const R = GVM.B && GVM.B.rst, d = cur && cur.kind === 'cat' && cur.d;
  if (!R || !d || !/^ROOM_/.test(d.id)) { GVM.rstF = null; GVM.rstK = ''; return; }
  const A = new Map(((GVM.A && GVM.A.rst) || []).map(q => [q[2], q[1]])), on = (GVM.motion || 'smooth') !== 'none', B = GVM.rstB || {};
  let key = '';
  GVM.rstF = R.map(([i, n, id, from]) => {
    const a = A.get(id), s = B[id] === d.id && d.sections && d.sections[i], c = s && s.kind && d.clips[s.clip];
    const f = on && a != null && n > a && n - a <= 4 ? a + (n - a) * t : n;
    if (c) key += i + ':' + (s.kind === 'loop' || (c.cper && c.cper[s.base]) ? f : Math.min(f, c.frames + catLeadMax(d, s) + 40)) + ',';   // cper: cycles forever (9/1's film)
    return from === undefined ? [i, f, id] : [i, f, id, from];
  });
  if (key !== GVM.rstK) { GVM.rstK = key; catShowFrame(); }
}
{ const navTick1 = navTick; navTick = dt => { gvmBlend(); catTween(); navTick1(dt); }; }   // runs first thing in the render loop

function gvmInfo(msg) {
  const el = document.getElementById('gvmInfo'); if (!el) return;
  if (msg) { el.textContent = msg; return; }
  if (!GVM.on) { el.textContent = ''; return; }
  const rows = [...GVM.map].map(([k, a]) => `#${a.id} sub ${a.gvm ? a.gvm.sub : '?'} clip ${a.gvmClip} d ${a.gvm ? a.gvm.dist : '?'}`);
  const place = GVM.sr ? mapNameOf(GVM.sr) : '';
  const ck = GVM.ck, mo = (GVM.motion || 'smooth') === 'smooth' && ck ? `, drawn ${ck.lag.toFixed(0)} ms behind${ck.av ? ` (${(ck.av * GVM_VB).toFixed(0)} for the sound)` : ''}, ${ck.holds} held` : '';
  el.textContent = `game code: ${GVM.room}${place ? ' (' + place + ')' : ''}, frame ${GVM.frames}, ${GVM.ms.toFixed(1)} ms/frame${mo}, ${GVM.map.size}/${GVM.n} actors bound` +
    (GVM.jsz ? ` | enemy JS ports: ${GVM.jsz} functions` : '') + (GVM.jse ? ` | engine JS ports: ${GVM.jse} functions` : '') + ` | ${rows.join(' | ')}`;
}

(function gvmUi() {
  const go = document.getElementById('gvmGo'), stop = document.getElementById('gvmStop'), slot = document.getElementById('gvmSlot');
  if (!go) return;
  go.onclick = async () => {
    if (typeof fpsStart === 'function') fpsStart(false);
    gvmInfo('loading...');
    try { await gvmStart(+slot.value, false); } catch (e) { gvmInfo('failed: ' + e.message); }
  };
  stop.onclick = () => { gvmStopWorker(); gvmInfo('stopped'); };
  const cp = document.getElementById('gvmCpu');
  if (cp) { cp.value = String(gvmCpu()); cp.onchange = () => { try { localStorage.setItem('gvmCpu', cp.value); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'cpu', v: +cp.value}); }; }
  { const c = document.getElementById('fastCd'); if (c) { c.checked = gvmOpt('fastCd', true); c.onchange = () => { try { localStorage.setItem('fastCd', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'fastCd', on: c.checked}); }; } }   // gvmcd.js cd.fast (live)
  { const c = document.getElementById('roomSpeed'); if (c) { c.checked = gvmOpt('roomSpeed', true); c.onchange = () => { try { localStorage.setItem('roomSpeed', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'roomSpeed', on: c.checked}); }; } }   // gvmworker.js roomSpeed (live)
  const mo = document.getElementById('gvmMotion');
  if (mo) { try { mo.value = localStorage.getItem('gvmMotion') || 'smooth'; } catch (e) {} GVM.motion = mo.value;
    mo.onchange = () => { GVM.motion = mo.value; try { localStorage.setItem('gvmMotion', mo.value); } catch (e) {} }; }
  const sl = document.getElementById('gvmSlow');
  if (sl) { sl.checked = gvmOpt('gvmSlow', false); sl.onchange = () => { try { localStorage.setItem('gvmSlow', sl.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'slowMusic', on: sl.checked}); }; }
  const qt = document.getElementById('fpsQuickTurn');
  if (qt) { qt.checked = gvmOpt('fpsQuickTurn', true); qt.onchange = () => { try { localStorage.setItem('fpsQuickTurn', qt.checked ? '1' : '0'); } catch (e) {} }; }
  { const c = document.getElementById('fpsCrouch'); if (c) { c.checked = gvmOpt('fpsCrouch', true); c.onchange = () => { try { localStorage.setItem('fpsCrouch', c.checked ? '1' : '0'); } catch (e) {} }; } }   // Ctrl crouch
  const ro = document.getElementById('gvmReadOver');
  { const c = document.getElementById('menuHD'); if (c) { c.checked = gvmOpt('menuHD', true); c.onchange = () => { try { localStorage.setItem('menuHD', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'menuHD', on: c.checked});
    const m = document.getElementById('mapHD'); let free = false; try { free = localStorage.getItem('mapHD') === null; } catch (e) {}
    if (m && free) { m.checked = c.checked; if (GVM.worker) GVM.worker.postMessage({type: 'mapHD', on: c.checked}); } }; } }
  // HD map text (NOT THE GAME, 2026-11-02): its own switch; until it is set it follows HD item menu (one look for the pause screens)
  { const c = document.getElementById('menuWide'); if (c) { c.checked = gvmOpt('menuWide', true); c.onchange = () => { try { localStorage.setItem('menuWide', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'menuWide', on: c.checked}); }; } }
  { const c = document.getElementById('mapHD'); if (c) { c.checked = gvmOpt('mapHD', gvmOpt('menuHD', true)); c.onchange = () => { try { localStorage.setItem('mapHD', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'mapHD', on: c.checked}); }; } }
  { const c = document.getElementById('camFrame'); if (c) { c.checked = gvmOpt('camFrame', true); c.onchange = () => { try { localStorage.setItem('camFrame', c.checked ? '1' : '0'); } catch (e) {} }; } }
  { const c = document.getElementById('hp3d'); if (c) { c.checked = gvmOpt('hp3d', true); c.onchange = () => { try { localStorage.setItem('hp3d', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'hp3d', on: c.checked}); }; } }
  { const c = document.getElementById('titlePar'); if (c) { c.checked = gvmOpt('titlePar', true); c.onchange = () => { try { localStorage.setItem('titlePar', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'titlePar', on: c.checked}); }; } }
  { const c = document.getElementById('xaFull'); if (c) { c.checked = gvmOpt('xaFull', true); c.onchange = () => { try { localStorage.setItem('xaFull', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'xaFull', on: c.checked}); }; } }
  { const c = document.getElementById('beta74'); if (c) { c.checked = gvmOpt('beta74', false); c.onchange = () => { try { localStorage.setItem('beta74', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'beta74', on: c.checked}); }; } }   // beta content (gvmworker.js B74)
  { const c = document.getElementById('betaLayout'); if (c) { c.checked = gvmOpt('betaLayout', false); c.onchange = () => { try { localStorage.setItem('betaLayout', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'betaLayout', on: c.checked}); }; } }   // beta content (gvmworker.js BL)
  { const c = document.getElementById('betaKeyHint'); if (c) { c.checked = gvmOpt('betaKeyHint', false); c.onchange = () => { try { localStorage.setItem('betaKeyHint', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'betaKeyHint', on: c.checked}); }; } }   // beta content (gvmworker.js BL)
  { const c = document.getElementById('m36Fall'); if (c) { c.checked = gvmOpt('m36Fall', false); c.onchange = () => { try { localStorage.setItem('m36Fall', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'm36Fall', on: c.checked}); }; } }   // NOT THE GAME: unused music 36 in the coast fall (gvmworker.js M36)
  { const c = document.getElementById('coastFade'); if (c) { c.checked = gvmOpt('coastFade', true); c.onchange = () => { try { localStorage.setItem('coastFade', c.checked ? '1' : '0'); } catch (e) {} }; } }   // NOT THE GAME: slow fade-in after the coast fall (gvmCoastFade)
  { const c = document.getElementById('betaAlarm'); if (c) { c.checked = gvmOpt('betaAlarm', false); c.onchange = () => { try { localStorage.setItem('betaAlarm', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'betaAlarm', on: c.checked}); }; } }   // beta content (gvmworker.js BL)
  { const c = document.getElementById('betaLicker'); if (c) { c.checked = gvmOpt('betaLicker', false); c.onchange = () => { try { localStorage.setItem('betaLicker', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'betaLicker', on: c.checked}); }; } }   // beta content (gvmworker.js BL)
  { const c = document.getElementById('betaTheater'); if (c) { c.checked = gvmOpt('betaTheater', false); c.onchange = () => { try { localStorage.setItem('betaTheater', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'betaTheater', on: c.checked}); }; } }   // beta content (gvmworker.js BL)
  { const c = document.getElementById('betaDocs'); if (c) { c.checked = gvmOpt('betaDocs', false); c.onchange = () => { try { localStorage.setItem('betaDocs', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'betaDocs', on: c.checked}); }; } }   // beta content: beta documents (gvmworker.js docBeta)
  { const b = document.getElementById('betaTrailerB'); if (b) b.onclick = () => gvmTrailer(); }   // extras: beta trailer
  { const c = document.getElementById('betaWin02'); if (c) { c.checked = gvmOpt('betaWin02', false); c.onchange = () => { try { localStorage.setItem('betaWin02', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'betaWin02', on: c.checked}); }; } }   // beta content (gvmworker.js BW)
  { const c = document.getElementById('zJaw'); if (c) { c.checked = gvmOpt('zJaw', true); c.onchange = () => { try { localStorage.setItem('zJaw', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'zjaw', on: c.checked}); }; } }
  { const c = document.getElementById('zFeet'); if (c) { c.checked = gvmOpt('zFeet', true); c.onchange = () => { try { localStorage.setItem('zFeet', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'zFeet', on: c.checked}); }; } }   // NOT THE GAME: headshot twist keeps the feet planted
  { const c = document.getElementById('gvmNative'); if (c) { c.checked = gvmOpt('gvmNative', false); c.onchange = () => { try { localStorage.setItem('gvmNative', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'nativeRender', on: c.checked}); }; } }   // native rendering: skip the PS1 room/actor draw (gvmworker.js NR)
  { const c = document.getElementById('re2Crawl'); if (c) { c.checked = gvmOpt('re2Crawl', false); c.onchange = () => { try { localStorage.setItem('re2Crawl', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 're2Crawl', on: c.checked}); }; } }
  for (const k of ['gvmEditSubs', 'gvmEditCams', 'gvmFmvSubs', 'gvmFaces']) { const c = document.getElementById(k); if (c) { c.checked = gvmOpt(k, true); c.onchange = () => { try { localStorage.setItem(k, c.checked ? '1' : '0'); } catch (e) {} }; } }
  if (ro) { ro.checked = gvmOpt('gvmReadOver', false); ro.onchange = () => { try { localStorage.setItem('gvmReadOver', ro.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'readOver', on: ro.checked}); }; }
  { const c = document.getElementById('readExit'); if (c) { c.checked = gvmOpt('readExit', true); c.onchange = () => { try { localStorage.setItem('readExit', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'readExit', on: c.checked}); }; } }
  GVM.iopt = {lift: gvmOpt('gvmItemLift', false), centre: gvmOpt('gvmItemCentre', false)};
  for (const [id, k] of [['gvmItemLift', 'lift'], ['gvmItemCentre', 'centre']]) {
    const el = document.getElementById(id);
    if (el) { el.checked = GVM.iopt[k]; el.onchange = () => { GVM.iopt[k] = el.checked; try { localStorage.setItem(id, el.checked ? '1' : '0'); } catch (e) {} }; }
  }
  const dp = document.getElementById('gvmDiePace');
  if (dp) { dp.checked = gvmOpt('gvmDiePace', true); dp.onchange = () => { try { localStorage.setItem('gvmDiePace', dp.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'diePace', on: dp.checked}); }; }
  const mx = document.getElementById('gvmMix');
  if (mx) { mx.checked = gvmOpt('gvmMix', false); mx.onchange = () => { try { localStorage.setItem('gvmMix', mx.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'mix', on: mx.checked}); }; }
  const sa = document.getElementById('gvmSa');
  const lvl = document.getElementById('sndLevel');   // sound.js mixLevel: room music levels, voice levels, master limiter
  if (lvl) { lvl.checked = gvmOpt('sndLevel', true); lvl.onchange = () => { try { localStorage.setItem('sndLevel', lvl.checked ? '1' : '0'); } catch (e) {} if (typeof mixApply === 'function') mixApply(); }; }
  if (sa) { sa.checked = SA.on; sa.onchange = () => { SA.on = sa.checked; try { localStorage.setItem('gvmSa', sa.checked ? '1' : '0'); } catch (e) {} saApply(); }; }
  const hq = document.getElementById('gvmHq');
  if (hq) { hq.checked = gvmHq(); hq.onchange = () => { try { localStorage.setItem('gvmHq', hq.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'hq', on: hq.checked}); }; }
})();

// ---- Extras: beta trailer (F10 'Beta content' row / panel button betaTrailerB). The demo disc's STR/BIO.STR, the Gun
// Survivor trailer on the demo's menu (480 frames 272x176 at 15 fps + XA stereo, 32.0 s), decoded by the demo import
// (gs_betafiles.py trailer) to models/demo/BIO_trailer.mp4. A page overlay over everything; the game holds while it
// plays (as under F10). Esc / Enter / click / pad cross or circle closes it. Not the game: the retail disc has no trailer.
function gvmTrailer() {
  if (window.GVM_TRAILER) return;
  const menu = !!(window.SM && SM.open), w = GVM.worker;
  if (!menu && w) { w.postMessage({type: 'menuPause', on: true}); gvmAudioHold(true); }
  if (document.pointerLockElement) document.exitPointerLock();
  const o = document.createElement('div');
  o.style.cssText = 'position:fixed;inset:0;z-index:1005;background:#000;display:flex;align-items:center;justify-content:center;cursor:pointer';
  const v = document.createElement('video');
  v.src = 'models/demo/BIO_trailer.mp4'; v.autoplay = true; v.playsInline = true;
  v.style.cssText = 'max-width:100%;max-height:100%;width:100%;height:100%;object-fit:contain;image-rendering:auto';
  const msg = document.createElement('div');
  msg.style.cssText = 'position:absolute;bottom:16px;left:0;right:0;text-align:center;color:#aaa;font:14px sans-serif;pointer-events:none';
  msg.textContent = 'Beta trailer (demo disc) - Esc to close';
  o.append(v, msg); document.body.appendChild(o);
  const T = window.GVM_TRAILER = {pads: true};
  const close = () => {
    if (window.GVM_TRAILER !== T) return;
    window.GVM_TRAILER = null; removeEventListener('keydown', key, true); v.pause(); v.removeAttribute('src'); v.load(); o.remove();
    if (!menu && GVM.worker) { GVM.worker.postMessage({type: 'menuPause', on: false}); gvmAudioHold(false); }
  };
  const key = e => { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat && ['Escape', 'Enter', 'Backspace', ' ', 'F10'].includes(e.key)) close(); };
  addEventListener('keydown', key, true);
  o.addEventListener('click', close);
  v.addEventListener('ended', close);
  v.addEventListener('error', () => { msg.style.color = '#e88'; msg.textContent = 'The beta trailer needs the demo disc import (models/demo/BIO_trailer.mp4 is missing) - Esc to close'; });
  const poll = () => {                      // pad: after the opening press is let go, cross (0) or circle (1) closes on its release
    if (window.GVM_TRAILER !== T) return;    // (on release, so the F10 menu underneath never sees that press)
    const down = [...(navigator.getGamepads ? navigator.getGamepads() : [])].some(p => p && p.buttons.some((b, i) => i < 2 && b && b.pressed));
    if (T.pads) { if (!down) T.pads = false; } else if (down) T.hit = true; else if (T.hit) { close(); return; }
    requestAnimationFrame(poll);
  };
  requestAnimationFrame(poll);
}

// ---- Beta content: beta files by loader table (gvmworker.js VT): one box per option, message {type: 'betaVT', key, on}
var GVM_VT = [];
function gvmVTWire() {
  for (const k of GVM_VT) {
    const c = document.getElementById(k); if (!c || c.dataset.vt) continue; c.dataset.vt = 1;
    c.checked = gvmOpt(k, false);
    c.onchange = () => { try { localStorage.setItem(k, c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'betaVT', key: k, on: c.checked}); };
  }
}
GVM_VT.push('betaMap'); gvmVTWire();
GVM_VT.push('betaItems'); gvmVTWire();
GVM_VT.push('betaRooms'); gvmVTWire();
GVM_VT.push('betaSounds'); gvmVTWire();
GVM_VT.push('betaTitle'); gvmVTWire();
