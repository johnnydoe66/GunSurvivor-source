// wcrec.js - live recording with NO dropped frames: every page frame is composited (base + layers + state strip, as
// vidrec.js does) and handed to a WebCodecs VideoEncoder with its own timestamp (frame index / fps). Nothing is real
// time on the encoder side: when it falls behind, frames queue instead of being dropped (MediaRecorder dropped 4 of 5
// frames on a busy 55 fps page: 909 source frames for 4851 page frames, Gun Survivor OTS 2026-10-25).
// Output: raw H.264 (Annex B) + a JSON log; mux with ffmpeg (-r <fps> -i x.h264 -c copy x.mp4), video frame N = page frame N.
//   await new Promise(r => { const s = document.createElement('script'); s.src = '/wcrec.js?' + Date.now(); s.onload = r; document.head.append(s); });
//   await wcrec.start({base: renderer.domElement, layers: ['#fpsHud'], state: () => ({...}), w: 960, fps: 60});
//   wcrec.mark('label'); ...; const r = await wcrec.stop();   // r.h264 (Blob), r.log, r.summary
// Keep w modest (960) to keep the CPU down; the encoder is asked for hardware first.
(() => {
  if (window.wcrec && window.wcrec.on) return;
  const R = window.wcrec = {on: false};
  let cv, g, enc, chunks, opt, log, marks, t0, last, dts, pending;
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
    if (!R.on) return;
    const now = performance.now();
    if (t0 === undefined) t0 = now;
    const base = el(opt.base), rc = base.getBoundingClientRect(), W = opt.w, H = opt.h;
    g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(0, 0, W, H + opt.strip);
    g.drawImage(base, 0, 0, W, H);
    for (const L of opt.layers) {
      const e = el(L); if (!e) continue;
      const a = shown(e); if (!a) continue;
      const r = e.getBoundingClientRect(), x = (r.left - rc.left) * W / rc.width, y = (r.top - rc.top) * H / rc.height,
        w = r.width * W / rc.width, h = r.height * H / rc.height;
      g.globalAlpha = a;
      if (/^(CANVAS|IMG|VIDEO)$/.test(e.tagName)) g.drawImage(e, x, y, w, h);
      else { const bg = getComputedStyle(e).backgroundColor; if (bg && bg !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(bg)) { g.fillStyle = bg; g.fillRect(x, y, w, h); } }
    }
    g.globalAlpha = 1;
    let st = null; try { st = opt.state ? opt.state() : null; } catch (e) { st = {stateErr: e.message}; }
    const i = log.length;
    log.push(Object.assign({i, t: +(now - t0).toFixed(2)}, st && typeof st === 'object' ? st : {s: st}, marks.length ? {mark: marks.splice(0).join(' | ')} : null));
    if (opt.strip) {
      g.font = Math.round(opt.strip * 0.62) + 'px Consolas, monospace'; g.textBaseline = 'middle';
      g.fillStyle = '#7cf'; g.fillText('p' + i, 8, H + opt.strip / 2);
      g.fillStyle = '#fff'; g.fillText(label(st), 8 + g.measureText('p00000 ').width, H + opt.strip / 2);
    }
    const vf = new VideoFrame(cv, {timestamp: Math.round(i * 1e6 / opt.fps), duration: Math.round(1e6 / opt.fps)});
    enc.encode(vf, {keyFrame: i % (opt.fps * 2) === 0}); vf.close();
    R.queue = enc.encodeQueueSize;
    if (last !== undefined) dts.push(now - last);
    last = now;
    requestAnimationFrame(frame);
  }
  R.mark = s => { if (R.on) marks.push(String(s)); };
  R.start = async o => {
    const base = el(o.base); if (!base) throw new Error('wcrec: no base element');
    const rc = base.getBoundingClientRect();
    opt = Object.assign({layers: [], strip: 24, fps: 60, bitrate: 12e6}, o);
    opt.w = (o.w || Math.round(rc.width)) & ~1; opt.h = (o.h || Math.round(opt.w * rc.height / rc.width)) & ~1;
    if (opt.strip) opt.strip = (opt.strip + 1) & ~1;
    cv = document.createElement('canvas'); cv.width = opt.w; cv.height = opt.h + opt.strip; g = cv.getContext('2d');
    chunks = []; log = []; marks = []; dts = []; t0 = undefined; last = undefined;
    const cfg = {codec: 'avc1.640028', width: opt.w, height: opt.h + opt.strip, bitrate: opt.bitrate, framerate: opt.fps, avc: {format: 'annexb'}};
    let ok = false;
    for (const hw of ['prefer-hardware', 'no-preference']) {
      const c = Object.assign({}, cfg, {hardwareAcceleration: hw});
      if ((await VideoEncoder.isConfigSupported(c)).supported) { Object.assign(cfg, c); ok = true; break; }
    }
    if (!ok) throw new Error('wcrec: H.264 encoder not supported');
    enc = new VideoEncoder({output: ch => { const b = new Uint8Array(ch.byteLength); ch.copyTo(b); chunks.push(b); }, error: e => { R.err = String(e); }});
    enc.configure(cfg); R.cfg = cfg;
    R.on = true; requestAnimationFrame(frame);
    return {w: opt.w, h: opt.h, strip: opt.strip, hw: cfg.hardwareAcceleration};
  };
  R.stop = async () => {
    R.on = false;
    await enc.flush(); enc.close();
    const d = [...dts].sort((a, b) => a - b), n = log.length;
    const h264 = new Blob(chunks, {type: 'video/h264'});
    const summary = {frames: n, fps: opt.fps, pageFps: n > 1 ? +(1000 * (n - 1) / log[n - 1].t).toFixed(2) : 0,
      medianMs: d.length ? +d[d.length >> 1].toFixed(2) : 0, over20ms: dts.filter(x => x > 20).length,
      worstMs: d.length ? +d[d.length - 1].toFixed(1) : 0, mb: +(h264.size / 1048576).toFixed(1), w: opt.w, h: opt.h, strip: opt.strip, err: R.err || null};
    R.h264 = h264; R.log = log; R.summary = summary;
    return {h264, log, summary};
  };
})();
