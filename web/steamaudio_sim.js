// Steam Audio's simulation (NOT the game; the checkbox "Steam Audio (not the game)", gamevm.js): phonon (Valve, Apache-2.0,
// built for the web as tools/steamaudio/sa_web.cpp -> phonon.js / phonon.wasm) on its own worker, so ray tracing never
// touches the audio thread or the VM.
//   main thread  -> {mod}: the compiled phonon.wasm; {scene: {v, t}}: the room's triangles in game units (catalog_view.js
//                   meshes, rest pose); {port}: the line to the audio thread
//   audio thread -> {l: [x, y, z, yaw], s: [[k, x, y, z], ..]} about 20 times a second, game units; the source heights
//                   are already lifted to the body (gvmspu.js saPost uses the same lift)
//   audio thread <- {d: Float32Array(16 * 8)}: per source occlusion, transmission x3, air absorption x3; {rt: [3]}: the
//                   room's RT60 per band (s), from listener-centric reflections, rerun at once when the room changed
//                   and at most once a second when the listener has moved half a metre (a run is ~60 ms in the
//                   church, closed by its bounding box: gamevm.js saScene)
// Coordinates: game units / 1000 = metres (eye height 0x640 = 1.6 m). The game's frame (y down) is three.js's turned
// 180 degrees about x, so it is used as it is: listener up (0, -1, 0), ahead (-sin, 0, -cos) of the game's yaw.
// One generic material (Steam Audio's "generic" preset): the rooms carry no material data.
importScripts('phonon.js?v=1791150000');
let M = null, port = null, ready = false, scene = null, lis = null, lastRev = null, revT = 0, revDirty = true, srcN = 0;
const MAT = [0.10, 0.20, 0.30, 0.05, 0.100, 0.050, 0.030, 0, 0, 0, 0];
// 64 bounces: the RT60 is read off the energy decay, and 16 bounces cut it at a quarter of a second (church 0/000's
// closed bounding box: 0.72 / 0.69 / 0.60 s at 16, 1.83 / 1.00 / 0.67 at 64, Eyring 2.02 / 0.95 / 0.60); 1024 rays
// give the same as 4096 (35 ms against 154)
const RAYS = 1024, BOUNCES = 64, DUR = 3.0;
function boot(mod) {
  PhononModule({instantiateWasm: (imp, ok) => { ok(new WebAssembly.Instance(mod, imp)); return {}; }}).then(m => {
    M = m; const r = M._sa_sim_init(44100, 128, RAYS, BOUNCES, DUR);
    if (r) { postMessage({err: 'sim init ' + r}); return; }
    ready = true; if (scene) sceneSet(scene);
  }).catch(e => postMessage({err: String(e && e.message || e)}));
}
function sceneSet(s) {
  scene = s; if (!ready) return;
  const nv = s.v.length / 3, nt = s.t.length / 3;
  const pv = M._malloc(s.v.length * 4 + 4), pt = M._malloc(s.t.length * 4 + 4), pm = M._malloc(nt * 4 + 4), pmat = M._malloc(MAT.length * 4);
  const v = new Float32Array(s.v.length); for (let i = 0; i < v.length; i++) v[i] = s.v[i] / 1000;
  M.HEAPF32.set(v, pv >> 2); M.HEAP32.set(s.t, pt >> 2); M.HEAP32.fill(0, pm >> 2, (pm >> 2) + nt); M.HEAPF32.set(MAT, pmat >> 2);
  const t0 = performance.now(), r = M._sa_scene_set(pv, nv, pt, nt, pm, pmat, 1);
  M._free(pv); M._free(pt); M._free(pm); M._free(pmat);
  postMessage({scene: r, tris: nt, ms: Math.round(performance.now() - t0)});
  revDirty = true;
}
function listener(l) {
  const th = (l[3] & 0xFFF) * Math.PI / 2048;
  M._sa_listener(l[0] / 1000, l[1] / 1000, l[2] / 1000, -Math.sin(th), 0, -Math.cos(th), 0, -1, 0);
}
function step(m) {
  if (!ready || !scene || !port) return;
  lis = m.l; listener(lis);
  const on = new Uint8Array(16);
  for (const s of m.s) { on[s[0]] = 1; M._sa_sim_src(s[0], 1, s[1] / 1000, s[2] / 1000, s[3] / 1000, 0.3, 16); }
  for (let k = 0; k < srcN; k++) if (!on[k]) M._sa_sim_src(k, 0, 0, 0, 0, 0.3, 16);
  srcN = 16;
  const p = M._sa_sim_direct() >> 2, d = M.HEAPF32.slice(p, p + 16 * 8);
  const now = performance.now(), moved = !lastRev || Math.hypot(lis[0] - lastRev[0], lis[1] - lastRev[1], lis[2] - lastRev[2]) > 500;
  let rt = null;
  if (revDirty || (moved && now - revT > 1000)) {
    const q = M._sa_sim_reverb(RAYS, BOUNCES) >> 2; rt = Array.from(M.HEAPF32.slice(q, q + 3));
    revT = now; revDirty = false; lastRev = lis.slice();
  }
  port.postMessage(rt ? {d, rt, rms: Math.round(performance.now() - now)} : {d}, [d.buffer]);
}
onmessage = e => {
  const m = e.data;
  if (m.mod) boot(m.mod);
  else if (m.scene) sceneSet(m.scene);
  else if (m.port) { port = m.port; port.onmessage = ev => step(ev.data); revDirty = true; }
};
