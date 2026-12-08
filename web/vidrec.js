// vidrec.js - record exactly what a web page shows, one video frame per page frame, with the app's state burned
// into a strip under the picture and logged per frame. For stray-frame hunts: the user names video frame numbers,
// the strip and the log say which app/game frame and state each one was.
//
// Load on demand (never from the app's index.html), from the project's served folder:
//   await new Promise(r => { const s = document.createElement('script'); s.src = '/vidrec.js?' + Date.now(); s.onload = r; document.head.append(s); });
// Then:
//   vidrec.start({name: 'umbrella_cut', base: renderer.domElement,
//                 layers: ['#fpsHud', '#fpsFxU', '#fpsFx', '#fpsShell', '#fpsMsg'],      // bottom to top, over base
//                 state: () => ({fr: GVM.B && GVM.B.frames, rk: GVM.B && GVM.B.rk})});
//   ... let the sequence play ...
//   const r = await vidrec.stop();      // PUT /captures/<name>.webm and /captures/<name>.json, returns the summary
//
// A layer is a selector, an element, or a function returning one. Canvas/img/video layers are drawn at their screen
// rectangle; any other element contributes its background colour over its rectangle (an overlay div's black backdrop
// is part of the picture: leaving it out shows frames the user never saw). Hidden, display:none and opacity 0 layers
// are skipped; opacity is applied. DOM text is NOT captured: list a canvas for it, or note it.
// audio: an AudioNode (or an array of them, or a function returning that) is tapped into the recording as well as
// still playing to the speakers: e.g. audio: () => GVM.au.node. Nodes in a second AudioContext are bridged into the
// first one's stream. vidrec.mark('label') writes a marker into the log at the current frame (cut starts, warps).
(() => {
  if (window.vidrec && window.vidrec.on) return;
  const V = window.vidrec = {on: false};
  let cv, g, track, rec, chunks, opt, t0, log, last, taps, marks;
  const el = L => typeof L === 'function' ? L() : typeof L === 'string' ? document.querySelector(L) : L;
  function shown(e) {
    let a = 1;
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.display === 'none') return 0;
      if (n === e && s.visibility === 'hidden') return 0;
      a *= +s.opacity;
    }
    return a;
  }
  function label(s) {
    if (s == null) return '';
    if (typeof s === 'string') return s;
    return Object.entries(s).map(([k, v]) => k + ' ' + (v === true ? 'y' : v === false ? 'n' : v == null ? '-' : typeof v === 'number' ? +v.toFixed(2) : v)).join('  ');
  }
  function frame() {
    if (V.on) {
      const now = performance.now();
      if (t0 === undefined) t0 = now;
      const base = el(opt.base), rc = base.getBoundingClientRect(), W = opt.w, H = opt.h;
      g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(0, 0, W, H + opt.strip);
      g.imageSmoothingEnabled = true;
      g.drawImage(base, 0, 0, W, H);
      for (const L of opt.layers) {
        const e = el(L); if (!e) continue;
        const a = shown(e); if (!a) continue;
        const r = e.getBoundingClientRect(), x = (r.left - rc.left) * W / rc.width, y = (r.top - rc.top) * H / rc.height,
          w = r.width * W / rc.width, h = r.height * H / rc.height;
        g.globalAlpha = a;
        if (/^(CANVAS|IMG|VIDEO)$/.test(e.tagName)) { g.imageSmoothingEnabled = !opt.pixelated; g.drawImage(e, x, y, w, h); }
        else {
          const bg = getComputedStyle(e).backgroundColor;
          if (bg && bg !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(bg)) { g.fillStyle = bg; g.fillRect(x, y, w, h); }
        }
      }
      g.globalAlpha = 1;
      let st = null; try { st = opt.state ? opt.state() : null; } catch (e) { st = {stateErr: e.message}; }
      const i = log.length, t = +(now - t0).toFixed(2);
      log.push(Object.assign({i, t}, st && typeof st === 'object' ? st : {s: st}, marks.length ? {mark: marks.splice(0).join(' | ')} : null));
      if (opt.strip) {
        g.font = Math.round(opt.strip * 0.62) + 'px Consolas, monospace'; g.textBaseline = 'middle';
        g.fillStyle = '#7cf'; g.fillText('p' + i, 8, H + opt.strip / 2);
        g.fillStyle = '#fff'; g.fillText(label(st), 8 + g.measureText('p00000 ').width, H + opt.strip / 2);
      }
      track.requestFrame();
      if (last !== undefined) { const d = now - last; V.dt.push(d); }
      last = now;
    }
    requestAnimationFrame(frame);
  }
  V.start = o => {
    const base = el(o.base); if (!base) throw new Error('vidrec: no base element');
    const rc = base.getBoundingClientRect();
    opt = Object.assign({layers: [], strip: 28, bitrate: 24e6, pixelated: true}, o);
    opt.w = (o.w || Math.round(rc.width)) & ~1; opt.h = (o.h || Math.round(rc.height)) & ~1;
    if (opt.strip) opt.strip = (opt.strip + 1) & ~1;
    cv = document.createElement('canvas'); cv.width = opt.w; cv.height = opt.h + opt.strip; g = cv.getContext('2d');
    const ms = cv.captureStream(0); track = ms.getVideoTracks()[0];
    taps = [];
    let an = typeof o.audio === 'function' ? o.audio() : o.audio; an = (Array.isArray(an) ? an : [an]).filter(Boolean);
    if (an.length) {
      const ctx = an[0].context, dest = ctx.createMediaStreamDestination(), bridge = new Map();
      for (const n of an) {
        if (n.context === ctx) { n.connect(dest); taps.push(() => n.disconnect(dest)); continue; }
        let b = bridge.get(n.context);      // another context: its own stream destination, read back as a source in ctx
        if (!b) { const d2 = n.context.createMediaStreamDestination(), src = ctx.createMediaStreamSource(d2.stream); src.connect(dest);
          bridge.set(n.context, b = d2); taps.push(() => src.disconnect()); }
        n.connect(b); taps.push(() => n.disconnect(b));
      }
      ms.addTrack(dest.stream.getAudioTracks()[0]);
    }
    const mime = (taps.length ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus'] : []).concat(['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm']).find(m => MediaRecorder.isTypeSupported(m));
    chunks = []; log = []; marks = []; V.dt = []; t0 = undefined; last = undefined;
    rec = new MediaRecorder(ms, {mimeType: mime, videoBitsPerSecond: opt.bitrate});
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.start(1000); V.on = true; V.name = opt.name; V.startedAt = new Date().toISOString();
    if (!V.loop) { V.loop = true; requestAnimationFrame(frame); }
    return {w: opt.w, h: opt.h, strip: opt.strip, mime, audio: taps.length > 0};
  };
  V.mark = s => { if (V.on) marks.push(String(s)); };
  V.stop = async (upload = true) => {
    V.on = false;
    const blob = await new Promise(res => { rec.onstop = () => res(new Blob(chunks, {type: 'video/webm'})); rec.stop(); });
    for (const f of taps) try { f(); } catch (e) {}
    const d = [...V.dt].sort((a, b) => a - b), n = log.length;
    const sum = {name: opt.name, startedAt: V.startedAt, frames: n, w: opt.w, h: opt.h, strip: opt.strip,
      fps: n > 1 ? +(1000 * (n - 1) / log[n - 1].t).toFixed(2) : 0, medianMs: d.length ? +d[d.length >> 1].toFixed(2) : 0,
      audio: taps.length > 0, over20ms: V.dt.filter(x => x > 20).length, worstMs: d.length ? +d[d.length - 1].toFixed(1) : 0, mb: +(blob.size / 1048576).toFixed(1)};
    V.blob = blob; V.log = log;
    if (upload) {
      const put = async (ext, body) => { const r = await fetch(`/captures/${opt.name}.${ext}`, {method: 'PUT', body}); if (!r.ok) throw new Error(`PUT ${ext}: ${r.status}`); return r.json(); };
      sum.webm = (await put('webm', blob)).file;
      sum.json = (await put('json', new Blob([JSON.stringify({summary: sum, log})], {type: 'application/json'}))).file;
    }
    return sum;
  };
})();
