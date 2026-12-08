// Shader pre-link before a room's first draw (2026-11-25, NOT THE GAME; user: 8/0BF and 8/124 "loading pretty long ...
// with a sound skip or hiccups upon loading the location"). A room whose materials need a program variant not seen yet
// (catalog_view.js otMask: which optional attributes a room mesh carries) compiled it inside its first draw, about
// 500 ms per program on this machine (8/124: two programs, one 1162 ms render), all while the worker held the game.
// Here the new programs are built by three without being linked (a dry renderer.compile), then linked all at once on
// the GPU process's own threads (KHR_parallel_shader_compile) while the page waits without drawing. three then keeps
// them: each gets a fresh uniform / attribute table (r128 reads both lazily, once linked) and its materials rebuild their
// uniform lists. Nothing drawn changes: the same programs from the same sources, linked earlier.
// window.PW_REDO = true: the older path, which dropped the dry programs and let the draw link the same sources again
// (Chrome's program cache answered, 559 -> 80 ms each). ?nopw (or window.PW_OFF = true): the draw compiles (A/B).
'use strict';
const PW = {hold: false, off: /[?&]nopw\b/.test(location.search), last: null};
// progPrewarmStart issues the links and returns at once (the page can go on with other load work meanwhile);
// progPrewarmWait waits for them. progPrewarm = both.
function progPrewarmStart(sc = scene, cam = camera, skip = null) {   // skip: an earlier start's handle
  if (PW.off || window.PW_OFF === true || typeof renderer === 'undefined') return null;
  const gl = renderer.getContext(), ext = gl.getExtension('KHR_parallel_shader_compile');
  if (!ext) return null;
  const t0 = performance.now(), info = renderer.info.programs, known = new Set(info), dry = [];
  // three's uniform table class (r128 WebGLUniforms is not exported): from any program it already has
  const ref = info.find(p => p.program);
  const UC = ref ? ref.getUniforms().constructor : null, redo = window.PW_REDO === true || !UC;
  const lp = gl.linkProgram, cse = renderer.debug.checkShaderErrors;
  // a dry compile: three builds every program the scene still needs, its sources and bindings, but nothing is linked
  // (it reads only the program's uniforms, none on an unlinked program; checkShaderErrors would wait for the link)
  gl.linkProgram = function (p) { dry.push(p); };
  renderer.debug.checkShaderErrors = false;
  let added = [];
  try { renderer.compile(sc, cam); }
  finally {
    gl.linkProgram = lp; renderer.debug.checkShaderErrors = cse;
    added = info.filter(p => !known.has(p));
    // PW_REDO: the dry programs leave three again and the draw acquires its own
    if (redo) pwDrop(sc, new Set(added));
  }
  // the real link, on the dry programs themselves (their shaders are still attached), all in parallel; programs an
  // earlier start is already linking are dropped
  const keys = new Set(added.map(p => p.cacheKey)), sk = skip && skip.keys, own = new Map(added.map(p => [p.program, p.cacheKey]));
  const go = dry.filter(p => !(sk && sk.has(own.get(p))));
  for (const p of dry) if (go.includes(p)) lp.call(gl, p); else if (redo) gl.deleteProgram(p);
  return {gl, ext, dry: go, keys, adopt: redo ? [] : added, UC, redo, sc, three: added.length, t0, dryMs: performance.now() - t0};
}
function pwDrop(sc, A) {
  const info = renderer.info.programs;
  for (let i = info.length - 1; i >= 0; i--) if (A.has(info[i])) info.splice(i, 1);
  if (A.size) pwMats(sc, A, (m, pr) => { for (const [k, p] of [...pr.programs]) if (A.has(p)) pr.programs.delete(k); });
}
// every material in sc holding one of the programs A: f(material, properties), then it builds its program state again
function pwMats(sc, A, f) {
  sc.traverse(o => {
    const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of ms) {
      const pr = renderer.properties.get(m);
      const hit = A.has(pr.currentProgram) || (pr.programs && [...pr.programs.values()].some(p => A.has(p)));
      if (!hit) continue;
      if (f) f(m, pr);
      pr.currentProgram = undefined; m.needsUpdate = true;   // three's getProgram: same program, uniform list rebuilt
    }
  });
}
async function progPrewarmWait(hs, maxMs = 4000) {
  hs = (Array.isArray(hs) ? hs : [hs]).filter(Boolean);
  if (!hs.length) return null;
  const {gl, ext} = hs[0], all = hs.flatMap(h => h.dry), end = performance.now() + maxMs;
  while (all.some(p => !gl.getProgramParameter(p, ext.COMPLETION_STATUS_KHR)) && performance.now() < end) await new Promise(r => setTimeout(r, 4));
  let adopted = 0;
  if (hs[0].redo) for (const p of all) gl.deleteProgram(p);
  else {
    // three keeps the linked programs: fresh lazy tables (the dry compile read the unlinked program's: empty)
    const A = new Set();
    for (const h of hs) for (const P of h.adopt) {
      const UC = h.UC, x = P.program; let U, At;
      P.getUniforms = function () { return U === undefined && (U = new UC(gl, x)), U; };
      P.getAttributes = function () {
        if (At === undefined) { At = {}; const n = gl.getProgramParameter(x, gl.ACTIVE_ATTRIBUTES); for (let i = 0; i < n; i++) { const a = gl.getActiveAttrib(x, i).name; At[a] = gl.getAttribLocation(x, a); } }
        return At;
      };
      A.add(P); adopted++;
    }
    pwMats(hs[0].sc, A, null);
  }
  PW.last = {programs: all.length, adopted, sets: hs.map(h => h.dry.length), dryMs: Math.round(hs.reduce((a, h) => a + h.dryMs, 0)), ms: Math.round(performance.now() - hs[0].t0)};
  return PW.last;
}
async function progPrewarm(sc = scene, cam = camera, maxMs = 4000) { return progPrewarmWait(progPrewarmStart(sc, cam), maxMs); }
