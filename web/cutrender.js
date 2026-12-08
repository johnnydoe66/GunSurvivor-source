// cutrender.js - every game cutscene as a frame-exact video for retiming subtitles in Aegisub (user 2026-10-18: "give
// me a timestamped video of all cutscenes, both fmv and in-engine so that I can fix the subtitles timing in aegisub";
// "don't forget the sound for the videos, I have to match the subs to the voicelines").
// Load on demand (never from index.html):
//   await new Promise(r => { const s = document.createElement('script'); s.src = '/cutrender.js?' + Date.now(); s.onload = r; document.head.append(s); });
//   await cutRender.one(index item)        // or: await cutRender.all({min: 30})
// Each scene is opened in the cutscene editor (cutedit.js, camera view), stepped frame by frame (ceSeek f, the async
// screen layer awaited, the movie seeked, then the next render), and the 4:3 view is composited with the overlays the
// user sees (fade, letterbox, screen stills / boxes, the op 0x24 movie; NOT the caption canvas: the .ass carries the
// captions) into a WebCodecs H.264 stream: video frame f = document frame f, no drops, time f / hz (the room's clock,
// gameclock.js gclkHz, as the editor plays it). PUT to captures/cutscenes_aegisub/engine/<name>.h264 + <name>.json (the
// scene's sound rows, hz, frames) + <name>.ass (its captions at the same time base: first frame = ceil(start x hz), last = ceil(end x hz) - 1).
// tools/aegisub_videos.py engine muxes the stream with the voice mixed from the sound rows.
(() => {
  const R = window.cutRender = {W: 640, H: 480, busy: false, log: []};
  const raf = () => new Promise(r => requestAnimationFrame(r));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const put = async (path, body) => { const r = await fetch('/captures/cutscenes_aegisub/engine/' + path, {method: 'PUT', body}); if (!r.ok) throw new Error('PUT ' + path + ': ' + r.status); return r.json(); };
  R.name = it => `st${String(it.stage).padStart(2, '0')}_rm${String(it.room).padStart(2, '0')}_e${String(it.entry).padStart(2, '0')}_${it.pc.toString(16)}`;
  function shown(e) {
    let a = 1;
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden') return 0; a *= +s.opacity; }
    return a;
  }
  function compose(g, rc) {
    const cv = renderer.domElement, kx = cv.width / cv.clientWidth, ky = cv.height / cv.clientHeight, W = R.W, H = R.H;
    const cb = cv.getBoundingClientRect();     // viewRect() is in page (client) px; the canvas source rect is canvas-relative
    g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.imageSmoothingEnabled = true;
    g.drawImage(cv, (rc.x - cb.left) * kx, (rc.y - cb.top) * ky, rc.w * kx, rc.h * ky, 0, 0, W, H);
    // bottom to top as the page paints them: #fade and the letterbox are z 1 (index.html), the op 0x24 movie sits in
    // #ceView (z 3), the screen stills are z 48 / 49 (events.js scrEls). The fade drawn last blacked out every movie.
    for (const id of ['fade', 'lboxT', 'lboxB', 'ceFmv', 'scrCv', 'scrBox']) {
      const e = document.getElementById(id); if (!e) continue;
      const a = shown(e); if (!a) continue;
      const r = e.getBoundingClientRect(), x = (r.left - rc.x) * W / rc.w, y = (r.top - rc.y) * H / rc.h, w = r.width * W / rc.w, h = r.height * H / rc.h;
      if (w <= 0 || h <= 0) continue;
      g.globalAlpha = a;
      if (e.tagName === 'VIDEO') { if (e.readyState >= 2) { const vw = e.videoWidth, vh = e.videoHeight, s = Math.min(w / vw, h / vh); g.fillStyle = '#000'; g.fillRect(x, y, w, h); g.drawImage(e, x + (w - vw * s) / 2, y + (h - vh * s) / 2, vw * s, vh * s); } }
      else if (e.tagName === 'CANVAS') { g.imageSmoothingEnabled = false; g.drawImage(e, x, y, w, h); g.imageSmoothingEnabled = true; }
      else { const bg = getComputedStyle(e).backgroundColor; if (bg && bg !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(bg)) { g.fillStyle = bg; g.fillRect(x, y, w, h); } }
    }
    g.globalAlpha = 1;
  }
  R.compose = compose;                         // for checking a single frame
  const assTime = t => { const cs = Math.round(t * 100), h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, s = Math.floor(cs / 100) % 60; return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`; };
  function ass(it, C, hz) {
    const head = `[Script Info]\n; ${it.model} stage ${it.stage} room ${it.room} entry ${it.entry} pc 0x${it.pc.toString(16)}: ${C.L} frames at ${hz} fps (the room's clock)\n` +
      `; captions as the game times them. A line shows on the frames whose time is in [start, end): first frame = ceil(start x ${hz}), last = ceil(end x ${hz}) - 1;\n` +
      `; times sit half a frame early, as Aegisub writes them from the video (its TimeAtFrame START/END). Name = ROOMENV message id. Import back: cutscene editor, Subtitles, Import\n` +
      `ScriptType: v4.00+\nPlayResX: ${R.W}\nPlayResY: ${R.H}\nWrapStyle: 0\nScaledBorderAndShadow: yes\nYCbCr Matrix: TV.601\n\n` +
      `[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n` +
      `Style: Default,Arial,26,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,40,1\n\n` +
      `[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;
    const caps = C.doc.subtitles.filter(c => c.kind === 'cap').sort((a, b) => a.f - b.f);
    const txt = c => { let t = ''; try { t = ceApi.capTextOf(c); } catch (e) {} return String(t || c.text || '').replace(/\r?\n/g, '\\N'); };
    return {text: head + caps.map(c => `Dialogue: 0,${assTime(Math.max(0, c.f - 0.5) / hz)},${assTime((c.f1 - 0.5) / hz)},Default,${c.msg},0,0,0,,${txt(c)}`).join('\n') + '\n', n: caps.length};
  }
  R.one = async (it, o = {}) => {
    if (o.pixelRatio) renderer.setPixelRatio(o.pixelRatio);   // more pixels for a cropped view; restored at the end
    try { return await R.one1(it, o); } finally { if (o.pixelRatio) renderer.setPixelRatio(devicePixelRatio || 1); }
  };
  R.one1 = async (it, o = {}) => {
    if (!CE_ON()) await ceToggle(true);
    await ceApi.openScene(it);
    const C = ceApi.state();
    if (!C.bake || C.item !== it) throw new Error('scene did not open: ' + R.name(it));
    if (o.need && !o.need(C, it)) { R.log.push({name: R.name(it), skipped: true}); return null; }   // e.g. only the scenes a fix touches
    const L = C.L, hz = C.hz, name = R.name(it) + (o.suffix || ""), t0 = performance.now();
    await sleep(300);
    const cv = document.createElement('canvas'); cv.width = R.W; cv.height = R.H; const g = cv.getContext('2d');
    const chunks = []; let err = null;
    const enc = new VideoEncoder({output: c => { const b = new Uint8Array(c.byteLength); c.copyTo(b); chunks.push(b); }, error: e => { err = e; }});
    enc.configure({codec: 'avc1.640028', width: R.W, height: R.H, bitrate: 8e6, framerate: hz, avc: {format: 'annexb'}, latencyMode: 'quality'});
    const fmv = document.getElementById('ceFmv');
    for (let f = 0; f < L; f++) {
      if (err) throw err;
      ceSeek(f);
      await ceApi.screen(f);                     // AEX stills / boxes: ceSeek does not wait for them
      if (fmv && fmv.style.display !== 'none' && fmv.src) {
        const want = fmv.currentTime;
        if (fmv.seeking || fmv.readyState < 2) await Promise.race([new Promise(r => fmv.addEventListener('seeked', r, {once: true})), sleep(1500)]);
        if (Math.abs(fmv.currentTime - want) > 0.05) await sleep(50);
      }
      await raf(); await raf();                  // the app's loop renders the posed frame, then we read it
      compose(g, o.rect ? o.rect(viewRect(), f) : viewRect());   // o.rect: a part of the view (the face close-up, faces.js faceRect)
      const vf = new VideoFrame(cv, {timestamp: Math.round(f * 1e6 / hz), duration: Math.round(1e6 / hz)});
      enc.encode(vf, {keyFrame: f % 60 === 0}); vf.close();
      while (enc.encodeQueueSize > 8) await sleep(1);
      if (o.progress && f % 100 === 0) o.progress(f, L);
    }
    await enc.flush(); enc.close();
    if (err) throw err;
    const meta = {name, model: it.model, stage: it.stage, room: it.room, entry: it.entry, pc: it.pc, frames: L, hz, w: R.W, h: R.H,
      voice: it.voice, subs: it.subs, line: it.line, snd: C.bake.snd.filter(r => ['xa', 'se57', 'se06', 'mus', 'fmv'].includes(r[1])), renderMs: Math.round(performance.now() - t0)};
    const a = ass(it, C, hz);
    meta.caps = a.n;
    await put(name + '.h264', new Blob(chunks, {type: 'application/octet-stream'}));
    await put(name + '.ass', new Blob([a.text], {type: 'text/plain'}));
    await put(name + '.json', new Blob([JSON.stringify(meta)], {type: 'application/json'}));
    R.log.push({name, frames: L, hz, caps: a.n, ms: meta.renderMs});
    return meta;
  };
  const CE_ON = () => document.body.classList.contains('cutedit');
  R.assOnly = async it => {                    // the captions file alone (no render), e.g. after a change to ass()
    if (!CE_ON()) await ceToggle(true);
    await ceApi.openScene(it);
    const C = ceApi.state();
    if (!C.bake || C.item !== it) throw new Error('scene did not open: ' + R.name(it));
    const a = ass(it, C, C.hz);
    await put(R.name(it) + '.ass', new Blob([a.text], {type: 'text/plain'}));
    return a.n;
  };
  R.list = async (min = 30) => (await fetch('cutscenes/INDEX.json', {cache: 'no-store'}).then(r => r.json())).filter(s => s.frames >= min);
  R.all = async (o = {}) => {
    if (R.busy) throw new Error('busy'); R.busy = true; R.stop = false;
    const L = (await R.list(o.min || 30)).filter(o.filter || (() => true)), done = [];
    try {
      for (const it of L) {
        if (R.stop) break;
        R.cur = R.name(it);
        try { const r = await R.one(it, o); if (r) done.push(r); } catch (e) { R.log.push({name: R.name(it), error: String(e && e.message || e)}); }
      }
    } finally { R.busy = false; R.cur = null; }
    return {n: L.length, done: done.length};
  };
})();
