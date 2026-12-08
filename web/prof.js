// Profiler (BUGS 38, 2026-10-19; NOT THE GAME, a tool). The user switches it on where the game slows down (2/206 with
// many enemies, the hospital) and plays; it writes what each second cost to ../captures/prof/<start time>.json for me
// to read, so a slowdown is a measured row, not a description.
// Per second: render frames and their interval (p50 / p95 / max), main-thread time in each part of the render loop
// (inclusive: gvmClock runs inside navTick), draw calls and triangles, the game-mode worker's pass time (VM ms, the
// VBlanks each game frame took: 2 = 30 fps, 3 = 20, which the game itself does on a PSX too), its effect build, the
// actors bound, long tasks (> 50 ms, from the browser) and the JS heap. Frames over 50 ms are kept with their split.
// Wrapping a function replaces its global binding; every wrapped name is a top-level function in a classic script,
// so the callers in other scripts reach the wrapper. Off puts the originals back.
const PROF = {on: false, rows: [], long: [], cur: null, orig: {}, file: '', saveT: 0, lt: null, el: null, lastRaf: 0};
const PROF_FNS = ['navTick', 'gvmBlend', 'actorPose', 'gvmFrame', 'gvmClock', 'envLightTick', 'tyModTick', 'otlActors', 'otlSweep', 'psxDitherFrame',
  'fpsFillPass', 'mblurPass', 'catAmbBlend', 'gclkStep'];
const PROF_MAXROWS = 3600, PROF_MAXLONG = 500;

function profNewSec(t) {
  return {t0: t, n: 0, iv: [], sec: {}, calls: 0, tris: 0, pass: {}, gpu: [], vm: [], vb: [], fxms: [], fr: 0, lt: 0, ltMs: 0};
}
function profWrap(name) {
  const f = window[name];
  if (typeof f !== 'function' || f._prof) return;
  PROF.orig[name] = f;
  const w = function () {
    if (name === 'gvmFrame') profFrameMsg(arguments[0]);
    const t = performance.now();
    try { return f.apply(this, arguments); }
    finally { const c = PROF.cur; if (c) { const d = performance.now() - t; c.sec[name] = (c.sec[name] || 0) + d; if (PROF.fr) PROF.fr[name] = (PROF.fr[name] || 0) + d; } }
  };
  w._prof = true;
  window[name] = w;
}
function profWrapRender() {
  if (PROF.orig.render || typeof renderer === 'undefined') return;
  const r = renderer.render.bind(renderer); PROF.orig.render = renderer.render;
  renderer.render = function (s, c) {
    const t = performance.now(), q = profGpuBegin();
    try { return r(s, c); }
    finally {
      const P = PROF.cur, d = performance.now() - t;
      if (q) profGpuEnd(q);
      if (P) {
        P.sec.render = (P.sec.render || 0) + d; P.calls += renderer.info.render.calls; P.tris += renderer.info.render.triangles;
        // per pass: which scene, to a target or the screen, so a high triangle count names the pass that drew it
        const k = (s.name || (s.children.length + ' children')) + (renderer.getRenderTarget() ? ' > target' : ''), e = P.pass[k] || (P.pass[k] = [0, 0, 0]);
        e[0]++; e[1] += renderer.info.render.calls; e[2] += renderer.info.render.triangles;
      }
      if (PROF.fr) PROF.fr.render = (PROF.fr.render || 0) + d;
    }
  };
}
function profFrameMsg(m) {                                        // gvmFrame's message: the worker's own timing
  const c = PROF.cur; if (!c) return;
  if (m.pms != null) c.vm.push(m.pms);
  if (m.vb != null) { if (PROF.vb0 != null && m.vb >= PROF.vb0) c.vb.push(m.vb - PROF.vb0); PROF.vb0 = m.vb; }
  if (m.fxms != null) c.fxms.push(m.fxms);
}
// GPU time of each render call (EXT_disjoint_timer_query_webgl2). Results arrive a frame or more later and are counted
// in the second they arrive in, so a row's GPU time lags its frames by a few frames.
function profGpuBegin() {
  if (PROF.gx === undefined) { try { PROF.gl = renderer.getContext(); PROF.gx = PROF.gl.getExtension('EXT_disjoint_timer_query_webgl2'); } catch (e) { PROF.gx = null; } PROF.gq = []; }
  if (!PROF.gx || PROF.gbusy) return null;
  const q = PROF.gl.createQuery(); PROF.gl.beginQuery(PROF.gx.TIME_ELAPSED_EXT, q); PROF.gbusy = true; return q;
}
function profGpuEnd(q) { PROF.gl.endQuery(PROF.gx.TIME_ELAPSED_EXT); PROF.gbusy = false; PROF.gq.push(q); }
function profGpuPoll() {
  if (!PROF.gq || !PROF.gq.length) return;
  const gl = PROF.gl, bad = gl.getParameter(PROF.gx.GPU_DISJOINT_EXT);
  while (PROF.gq.length && gl.getQueryParameter(PROF.gq[0], gl.QUERY_RESULT_AVAILABLE)) {
    const q = PROF.gq.shift();
    if (!bad && PROF.cur) PROF.cur.gpu.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
    gl.deleteQuery(q);
  }
  if (PROF.gq.length > 600) { for (const q of PROF.gq) gl.deleteQuery(q); PROF.gq = []; }
}
function profOpts() {                                             // every checkbox that is on, and the canvas size
  const on = []; for (const b of document.querySelectorAll('input[type=checkbox]')) if (b.checked && b.id) on.push(b.id);
  const c = typeof renderer !== 'undefined' ? renderer.domElement : null;
  return {canvas: c ? [c.width, c.height] : null, dpr: window.devicePixelRatio, on};
}
function profPct(a, p) { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2); }
function profMean(a) { return a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) : null; }
function profRow(c, t) {
  const n = Math.max(1, c.n), sec = {};
  for (const k in c.sec) sec[k] = +(c.sec[k] / n).toFixed(2);
  const vbHist = {}; for (const v of c.vb) vbHist[v] = (vbHist[v] || 0) + 1;
  const id = typeof cur !== 'undefined' && cur && cur.d ? cur.d.id : null;
  const mem = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null;
  return {t: Math.round(t - PROF.start), room: id, game: typeof GVM !== 'undefined' && GVM.on ? GVM.room || true : false,
    fps: +(c.n * 1000 / (t - c.t0)).toFixed(1), frameMs: {p50: profPct(c.iv, 0.5), p95: profPct(c.iv, 0.95), max: profPct(c.iv, 1)},
    msPerFrame: sec, drawCalls: Math.round(c.calls / n), tris: Math.round(c.tris / n),
    passes: Object.fromEntries(Object.entries(c.pass).map(([k, e]) => [k, {perFrame: +(e[0] / n).toFixed(2), calls: Math.round(e[1] / n), tris: Math.round(e[2] / n)}])),
    gpuMsPerFrame: c.gpu.length ? +(c.gpu.reduce((x, y) => x + y, 0) / n).toFixed(2) : null,
    vm: c.vm.length ? {passes: c.vm.length, ms50: profPct(c.vm, 0.5), ms95: profPct(c.vm, 0.95), max: profPct(c.vm, 1), vbPerFrame: vbHist, fxms: profMean(c.fxms)} : null,
    actors: typeof GVM !== 'undefined' && GVM.map ? GVM.map.size : null, longTasks: c.lt, longTaskMs: Math.round(c.ltMs), heapMB: mem};
}
function profRaf(t) {
  if (!PROF.on) return;
  const c = PROF.cur;
  if (PROF.lastRaf) {
    const d = t - PROF.lastRaf; c.iv.push(d); c.n++;
    if (d > 50 && PROF.fr && PROF.long.length < PROF_MAXLONG) {
      const s = {}; for (const k in PROF.fr) s[k] = +PROF.fr[k].toFixed(1);
      PROF.long.push({t: Math.round(t - PROF.start), ms: +d.toFixed(1), split: s, room: typeof cur !== 'undefined' && cur && cur.d ? cur.d.id : null});
    }
  }
  PROF.lastRaf = t; PROF.fr = {}; profGpuPoll();
  if (t - c.t0 >= 1000) {
    PROF.rows.push(profRow(c, t)); if (PROF.rows.length > PROF_MAXROWS) PROF.rows.shift();
    PROF.cur = profNewSec(t);
    const r = PROF.rows[PROF.rows.length - 1];
    if (PROF.el) PROF.el.textContent = `prof ${r.fps} fps | frame p95 ${r.frameMs.p95} ms | render ${r.msPerFrame.render || 0} ms | ` +
      (r.vm ? `VM ${r.vm.ms50}/${r.vm.ms95} ms | ` : '') + `${r.drawCalls} calls | saved ${PROF.saved || 0}`;
    if (t - PROF.saveT > 10000) { PROF.saveT = t; profSave(); }
  }
  requestAnimationFrame(profRaf);
}
function profSave() {
  const body = JSON.stringify({started: PROF.file, ua: navigator.userAgent, hw: navigator.hardwareConcurrency,
    gpu: profGpu(), opts: profOpts(), rows: PROF.rows, long: PROF.long});
  return fetch('/captures/prof/' + PROF.file + '.json', {method: 'PUT', body}).then(r => { if (r.ok) PROF.saved = PROF.rows.length; }).catch(() => {});
}
function profGpu() {
  try { const gl = renderer.getContext(), x = gl.getExtension('WEBGL_debug_renderer_info'); return x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : null; } catch (e) { return null; }
}
function profOn(on) {
  if (on === PROF.on) return;
  PROF.on = on;
  if (on) {
    const d = new Date(), p = v => String(v).padStart(2, '0');
    PROF.file = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    PROF.rows = []; PROF.long = []; PROF.saved = 0; PROF.start = performance.now(); PROF.saveT = PROF.start; PROF.lastRaf = 0; PROF.vb0 = null;
    PROF.cur = profNewSec(PROF.start);
    for (const n of PROF_FNS) profWrap(n);
    profWrapRender();
    if (window.PerformanceObserver && !PROF.lt) {
      try { PROF.lt = new PerformanceObserver(l => { const c = PROF.cur; if (c) for (const e of l.getEntries()) { c.lt++; c.ltMs += e.duration; } }); PROF.lt.observe({entryTypes: ['longtask']}); } catch (e) { PROF.lt = null; }
    }
    if (!PROF.el) { PROF.el = document.createElement('div'); PROF.el.style.cssText = 'position:fixed;left:4px;bottom:4px;z-index:99;font:11px monospace;color:#9f9;background:rgba(0,0,0,.6);padding:2px 5px;pointer-events:none'; document.body.appendChild(PROF.el); }
    PROF.el.textContent = 'prof: starting'; PROF.el.style.display = '';
    requestAnimationFrame(profRaf);
  } else {
    profSave();
    for (const n in PROF.orig) { if (n === 'render') renderer.render = PROF.orig.render; else window[n] = PROF.orig[n]; }
    PROF.orig = {}; PROF.cur = null; PROF.fr = null;
    if (PROF.lt) { PROF.lt.disconnect(); PROF.lt = null; }
    if (PROF.el) PROF.el.style.display = 'none';
  }
}
(function profInit() {
  const go = () => {
    const cb = document.getElementById('profOn'); if (!cb) return;
    let keep = false; try { keep = localStorage.getItem('reTyrantProf') === '1'; } catch (e) {}
    cb.checked = keep;
    cb.addEventListener('change', () => { try { localStorage.setItem('reTyrantProf', cb.checked ? '1' : '0'); } catch (e) {} profOn(cb.checked); });
    if (keep) profOn(true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
})();
