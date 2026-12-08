// Screenshots. Three of them, because they answer different questions: the render alone (for a
// note or a diff), the whole program (for a report that needs the panel state visible), and the
// whole program straight to the clipboard (for pasting into a chat without touching disk).
//
// The renderer is built with preserveDrawingBuffer, so the WebGL canvas can be read back after
// the frame has been presented - without it toDataURL comes back blank on most drivers.

function capName(ext) {
  const id = (typeof cur !== 'undefined' && cur && cur.d && cur.d.id) || 'view';
  const clip = ($('clip') && $('clip').value) || '0';
  const f = (typeof frame === 'number') ? frame : 0;
  const t = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);   // yyyymmddhhmmss (15 kept the '.')
  return `${id}_clip${clip}_f${f}_${t}.${ext}`;
}

function capSave(blobOrUrl, name) {
  const a = document.createElement('a');
  a.download = name;
  a.href = typeof blobOrUrl === 'string' ? blobOrUrl : URL.createObjectURL(blobOrUrl);
  a.click();
  if (typeof blobOrUrl !== 'string') setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// The picture as shown: the canvas holds the loop's finished frame (viewer.js: the scene pass, then aoPass, mblurPass,
// fpsFillPass, postFxPass incl. CRT), so it is read as it is, never rendered again (a render here was the bare scene
// pass: every post effect and option on the picture was missing, user 2026-11-02). On top go the overlay canvases the
// page shows over it (the play HUD #fpsHud, fixed canvas / video / img layers at z 41..68: the layers crt.js folds
// into its frame, so with CRT on they are already in it and hidden by .crtHide), at their opacity and place.
// out: draw into that canvas at its size (the video recorder's 720p frame), else a new one at the canvas' size
function capFrameCanvas(out) {
  const base = (window.fsrOut && fsrOut()) || renderer.domElement, c = out || document.createElement('canvas'), g = c.getContext('2d');
  if (!out) { c.width = base.width; c.height = base.height; }
  g.globalAlpha = 1; g.imageSmoothingEnabled = true; g.drawImage(base, 0, 0, c.width, c.height);
  const rc = base.getBoundingClientRect(), sx = c.width / rc.width, sy = c.height / rc.height;
  const media = e => /^(CANVAS|VIDEO|IMG)$/.test(e.tagName);
  const alpha = e => { let a = 1; for (let n = e; n && n.nodeType === 1; n = n.parentElement) { const s = getComputedStyle(n);
    if (s.display === 'none' || n.classList.contains('crtHide')) return 0; if (n === e && s.visibility === 'hidden') return 0; a *= +s.opacity; } return a; };
  const fill = (e, a) => { const bg = e.style.backgroundColor; if (!a || !bg || bg === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(bg) || e.classList.contains('crtBg')) return;
    const r = e.getBoundingClientRect(); g.globalAlpha = a; g.fillStyle = bg; g.fillRect((r.left - rc.left) * sx, (r.top - rc.top) * sy, r.width * sx, r.height * sy); };
  const draw = e => { const a = alpha(e); fill(e, a); if (!a || !media(e) || (e.tagName === 'VIDEO' && e.readyState < 2) || (e.tagName === 'IMG' && !e.complete)) return;
    let r = e.getBoundingClientRect();
    if (getComputedStyle(e).objectFit === 'contain') { const iw = e.videoWidth || e.naturalWidth || e.width, ih = e.videoHeight || e.naturalHeight || e.height;
      if (!(iw > 0 && ih > 0)) return; const k = Math.min(r.width / iw, r.height / ih); r = {left: r.left + (r.width - iw * k) / 2, top: r.top + (r.height - ih * k) / 2, width: iw * k, height: ih * k}; }
    if (!(r.width > 0 && r.height > 0)) return;
    g.globalAlpha = a; g.imageSmoothingEnabled = getComputedStyle(e).imageRendering !== 'pixelated';
    try { g.drawImage(e, (r.left - rc.left) * sx, (r.top - rc.top) * sy, r.width * sx, r.height * sy); } catch (x) {} };
  const top = [], kids = document.body.children, box = typeof SCR !== 'undefined' && SCR && SCR.box;
  for (let i = 0; i < kids.length; i++) { const e = kids[i];
    if (e.id === 'fpsHud') { top.push({z: 50, i, e, hud: true}); continue; }
    if (e === base || !(media(e) || e === box) || e.style.position !== 'fixed') continue;
    const z = parseInt(e.style.zIndex, 10); if (z >= 41 && z <= 68) top.push({z, i, e}); }
  top.sort((a, b) => a.z - b.z || a.i - b.i);
  for (const L of top) {
    if (!L.hud) { draw(L.e); continue; }
    const a = alpha(L.e); if (!a) continue; fill(L.e, a);
    for (const k of L.e.children) if (media(k)) draw(k);
  }
  g.globalAlpha = 1;
  return c;
}

// the 3D view only
function capShot() {
  capSave(capFrameCanvas().toDataURL('image/png'), capName('png'));
}

// the whole window, panels included. html2canvas walks the DOM; the WebGL canvas is copied as an
// image because a live canvas cannot be cloned.
function capPage() {
  return capPageCanvas().then(c => capSave(c.toDataURL('image/png'), capName('ui.png')));
}

function capPageCanvas() {
  if (typeof html2canvas !== 'function') return Promise.reject(new Error('html2canvas did not load'));   // the canvas as shown (capFrameCanvas)
  return html2canvas(document.body, {backgroundColor: '#1b1d22', logging: false,
                                     scale: window.devicePixelRatio || 1, useCORS: true});
}

// Clipboard copies (user 2026-11-08: "stopped working normally"). clipboard.write is called at once, inside the click,
// with the PNG still being made (a pending Blob in the ClipboardItem): Chrome checks focus when write() is called, not
// when the picture is ready. The old order (encode, html2canvas ~2 s, then write) failed with "Document is not focused"
// whenever the user switched to the chat to paste before it finished, and said so only in the bottom status line.
// Refused anyway: the PNG is saved as a file instead, and the toast says which happened.
function capToClip(what, mkCanvas) {
  const t0 = performance.now();
  let blobP;
  try { blobP = Promise.resolve().then(mkCanvas).then(c => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('empty picture')), 'image/png'))); }
  catch (e) { blobP = Promise.reject(e); }
  let wr;
  try {
    if (!(navigator.clipboard && navigator.clipboard.write && typeof ClipboardItem === 'function')) throw new Error('no clipboard API');
    wr = navigator.clipboard.write([new ClipboardItem({'image/png': blobP})]);
  } catch (e) { wr = Promise.reject(e); }
  capFlash(what + ': copying...', 0);
  return wr.then(() => capFlash(`${what} copied to clipboard (${Math.round(performance.now() - t0)} ms)`))
    .catch(e => blobP.then(b => { capSave(b, capName('png')); capFlash(`clipboard refused (${e.message}): saved as a file instead`, 6000); })
                     .catch(e2 => capFlash('screenshot failed: ' + e2.message, 6000)));
}
// the 3D view only, straight to the clipboard (user request): the render, no panels or ribbon
function capViewClipboard() { return capToClip('3D view', () => capFrameCanvas()); }
function capClipboard() { return capToClip('whole program', capPageCanvas); }

// The video button (user 2026-11-02: "I need video record button, optimal size to post on discord, under 9 megabytes"):
// the 3D view as shown (capFrameCanvas: the graded frame + the HUD canvases) at 720p (never upscaled), 30 fps, with
// every sound the page plays (recbus.js taps each AudioContext's speakers; the buses are mixed into one track). MP4
// (H.264 + AAC) where the browser records it, else WebM (VP9 + Opus); Discord plays both inline. 2.0 Mbit/s video +
// 96 kbit/s audio = about 32 s per file; it stops by itself at 8.3 MiB (8.7 MB, the last 250 ms chunk on top stays
// under 9 MB), or on a second click. The red badge (a DOM div, not in the video) shows the time and size.
const REC = {on: false, CAP: 8.3 * 1048576, VBPS: 2000000, ABPS: 96000, FPS: 30};
function recMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const m of ['video/mp4;codecs=avc1.4D401F,mp4a.40.2', 'video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4',
                   'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'])
    if (MediaRecorder.isTypeSupported(m)) return m;
  return null;
}
function recBadge(txt) {
  let b = $('recBadge');
  if (!b) { b = document.createElement('div'); b.id = 'recBadge';
    b.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:200;padding:4px 10px;border-radius:4px;background:rgba(160,0,0,.85);color:#fff;font:13px/1.3 monospace;pointer-events:none';
    document.body.appendChild(b); }
  b.style.display = txt ? '' : 'none'; if (txt) b.textContent = txt;
}
function capRecStart() {
  const mime = recMime(); if (!mime) { capFlash('this browser cannot record video'); return; }
  const base = (window.fsrOut && fsrOut()) || renderer.domElement, k = Math.min(1, 720 / base.height, 1280 / base.width);
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.round(base.width * k / 2) * 2); c.height = Math.max(2, Math.round(base.height * k / 2) * 2);
  capFrameCanvas(c);
  const tracks = c.captureStream(REC.FPS).getVideoTracks();
  // the sound: every context's bus into one mixing context (one audio track; a recorder keeps only the first)
  let mix = null;
  if (typeof RECBUS !== 'undefined' && RECBUS.map.size) {
    try {
      // 48 kHz, never the default: that is the output device's rate (192 kHz here), which the AAC and Opus
      // encoders refuse (EncodingError, a 0-byte file); the buses are resampled into it
      mix = new AudioContext({sampleRate: 48000}); const out = mix.createMediaStreamDestination();
      for (const b of RECBUS.map.values()) if (b.stream.getAudioTracks().length) mix.createMediaStreamSource(b.stream).connect(out);
      mix.resume(); tracks.push(...out.stream.getAudioTracks());
    } catch (e) { mix = null; }
  }
  const mr = new MediaRecorder(new MediaStream(tracks), {mimeType: mime, videoBitsPerSecond: REC.VBPS, audioBitsPerSecond: REC.ABPS});
  const R = {mr, c, mix, mime, parts: [], size: 0, t0: performance.now(), raf: 0};
  const tick = () => {
    if (!REC.on) return;
    capFrameCanvas(c);
    const s = (performance.now() - R.t0) / 1000;
    recBadge(`● REC ${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}  ${(R.size / 1048576).toFixed(1)} / ${(REC.CAP / 1048576).toFixed(1)} MiB`);
    R.raf = requestAnimationFrame(tick);
  };
  mr.ondataavailable = e => { if (e.data && e.data.size) { R.parts.push(e.data); R.size += e.data.size; if (R.size >= REC.CAP && mr.state === 'recording') capRecStop(); } };
  mr.onstop = () => {
    cancelAnimationFrame(R.raf); recBadge(''); if (R.mix) R.mix.close();
    const blob = new Blob(R.parts, {type: R.mime.split(';')[0]});
    capSave(blob, capName(R.mime.startsWith('video/mp4') ? 'mp4' : 'webm'));
    capFlash(`video saved: ${(blob.size / 1048576).toFixed(1)} MiB, ${((performance.now() - R.t0) / 1000).toFixed(1)} s`);
  };
  REC.on = true; REC.r = R; if ($('rbRec')) $('rbRec').classList.add('on');
  mr.start(250); tick();
}
function capRecStop() {
  if (!REC.on) return;
  REC.on = false; if ($('rbRec')) $('rbRec').classList.remove('on');
  const mr = REC.r.mr; if (mr.state !== 'inactive') mr.stop();
}
function capRec() { if (REC.on) capRecStop(); else capRecStart(); }

// the clipboard write is silent when it works and silent when the page is not focused, so say
// which happened rather than leaving the button looking dead
// A toast under the ribbon (the bottom status line was easy to miss, and is covered in some modes). Kept out of the
// copies: capFrameCanvas draws only media layers, and html2canvas skips it (data-html2canvas-ignore).
function capFlash(msg, ms) {
  let el = $('capToast');
  if (!el) { el = document.createElement('div'); el.id = 'capToast'; el.setAttribute('data-html2canvas-ignore', '1');
    el.style.cssText = 'position:fixed;top:52px;right:12px;z-index:300;padding:5px 10px;border-radius:4px;background:rgba(20,22,28,.92);color:#e8e8e8;border:1px solid #556;font:13px/1.3 sans-serif;pointer-events:none';
    document.body.appendChild(el); }
  el.textContent = msg; el.style.display = '';
  clearTimeout(el._t); if (ms !== 0) el._t = setTimeout(() => { el.style.display = 'none'; }, ms || 2500);
}

addEventListener('DOMContentLoaded', () => {
  if ($('rbShot')) $('rbShot').onclick = capShot;
  if ($('rbShotUi')) $('rbShotUi').onclick = capPage;
  if ($('rbShotClip')) $('rbShotClip').onclick = capClipboard;
  if ($('rbShotViewClip')) $('rbShotViewClip').onclick = capViewClipboard;
  if ($('rbRec')) $('rbRec').onclick = capRec;   // video (capRecStart)
  // hide the interface (user request): ribbon, panel, info text; H or the corner button restores it
  const noUi = on => { document.body.classList.toggle('noui', on); try { localStorage.setItem('reTyrantNoUi', on ? '1' : '0'); } catch (e) {} };
  if ($('rbNoUi')) $('rbNoUi').onclick = () => noUi(true);
  if ($('uiShow')) $('uiShow').onclick = () => noUi(false);
  try { if (localStorage.getItem('reTyrantNoUi') === '1') noUi(true); } catch (e) {}
  document.addEventListener('keydown', e => {
    const t = document.activeElement, k = typeof keyOf === 'function' ? keyOf(e) : e.key.toLowerCase();
    if (k !== 'h' || e.repeat || document.body.classList.contains('game') || (window.LV && LV.open)) return;
    if (t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && /^(text|number|search)$/.test(t.type)))) return;
    noUi(!document.body.classList.contains('noui'));
  });
  // Print Screen = the 3D view as shown (game picture + HUD, no panels) to the clipboard (user 2026-11-24: "make print
  // screen button do a screenshot to clipboard for you to analyze"; Claude reads it back with PowerShell Get-Clipboard
  // -Format Image). Windows takes the key's keydown for its own full-screen copy and the page gets only the keyup,
  // so this runs on keyup and its picture replaces the desktop one. Works in viewer and game mode alike.
  document.addEventListener('keyup', e => {
    if (e.code !== 'PrintScreen' && e.key !== 'PrintScreen') return;
    e.preventDefault(); capViewClipboard();
  }, true);
  // the game from its title screen (fps.js fpsTitle, the panel's 'title screen' button)
  if ($('rbTitle')) $('rbTitle').onclick = () => { if (window.fpsTitle) fpsTitle(); };
});
