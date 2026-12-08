// Gameplay recorder, worker side (NOT THE GAME; page side gvmrec.js; VIEWER.md "Gameplay recorder").
// A recording is a TAS-style movie: a start (a viewer savestate, gstSave, or the title start) and then every message the
// page sent that changes the game, stamped with the pass it was applied before, plus the VM cycle of every VBlank. A
// replay starts a fresh worker from the same start, puts the messages in before the same passes and raises each VBlank
// at its recorded cycle, so every pass runs the same instructions on the same state.
// The sources that made two runs differ, each removed or recorded while a recording or replay runs (det mode):
//   VBlank time   vbWall / rtVb raise a VBlank at the wall-clock time when the VM is behind it, checked every 1024 steps,
//                 so where it lands depends on the wall clock and the block layout: the cycle of every VBlank is
//                 recorded (vm.onVb) and the replay sets vm.nextVb to it (JIT blocks never cross nextVb, idleFn stops
//                 at it: the VBlank lands on the same instruction)
//   SPU clock     gvmspu.js spu.sync rendered up to a wall-clock fraction of the VBlank: det mode uses the cycles since
//                 the last VBlank (vm.recDet, vm.lastVbC)
//   PCM padding   audioOut / vm.onVb rendered the SPU ahead by wall time when no audio port mirrors it: det mode only
//                 syncs, at every VBlank and at the end of a pass
//   Math.random   otsgore_w.js's headless walk (OTS builds): a seeded generator, its state in every keyframe
//   async loads   re2crawl.js's clips (RC.ready flips at a network-timed pass): the first pass waits for them;
//                 audio/xa_gain.json (CD voice gain, lands in the SPU capture buffers): read synchronously first
//   messages      arrive between arbitrary passes: recorded with the pass number and replayed before that pass
//   keyframes     a seek starts a fresh worker from a savestate plus the worker's top-level variables (globSnap). One of
//                 them is bookkeeping of hooks set in the old VM: wsRa (GsSetRefView2 return addresses already hooked).
//                 Restored, the new VM never set those hooks, the mouse view stopped replacing GsWSMATRIX and the seek
//                 left the recording 1 pass after the keyframe (measured: camera pitch, then RAM/cycles). Left out (NOSNAP).
//                 Values are copied in again on restore (this realm's Maps/Sets; the keyframe stays untouched).
// What stays live in a replay (pacing and display only, measured not to change the state): pause keys, menus, the room
// load hold (roomAck), movies (fmvDone), the loading lines' real-time wait, the audio output.
(() => {
  const G = (0, eval);                                   // global scope: reads and writes the worker's top-level lets
  const VER = 1;
  // never recorded: control, the page's pacing and read-only debugging (they stay live in a replay)
  const NOREC = new Set(['start', 'stop', 'userPause', 'menuPause', 'saveState', 'fmvDone', 'audioPort', 'roomAck', 'jpFont', 'snd',
    'peek', 'dbg', 'konget', 'gteops', 're2CrawlState', 'trace', 'calls', 'watch', 'jcwhy', 'konlog', 'zjLog', 'fxDump', 'dbgDrop']);
  // worker variables a keyframe does not carry: the VM and its devices (the savestate), pacing, the page's caches
  const NOSNAP = new Set(['fx', 'vm', 'ram', 'dv', 'spu', 'cd', 'snd', 'audioPort', 'on', 'frames', 'ms', 'next', 'spent', 'passT0', 'vbPass',
    'menuPause', 'userPause', 'roomHold', 'roomAck', 'holdMs', 'cardWait', 'cardN', 'cardVb', 'fmvWait', 'traceLog', 'watch', 'wsDbg', 'wsLast',
    'jpFontKey', 'tparKey', 'fxmDraws', 'picMenu', 'mirrorSync', 'secCache', 'secPend', 'secStat', 'DR', 'cardT', 'cardS', 'aud', 'warpTick', 'RC', 'docBin', 'docMap',
    'menuNames', 'fxDumpN', 'fxDropLog', 'stills', 'RECW', 'wsRa', 'hush']);
  const R = self.RECW = {mode: null, det: false, fast: false, started: false};
  const orig = self.onmessage, post0 = self.postMessage.bind(self);

  // ---- hashes (FNV-1a over 32-bit words) ----
  const h32 = (a, h) => { for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i], 16777619); return h; };
  const w32 = u => new Uint32Array(u.buffer, u.byteOffset, u.byteLength >> 2);
  function dbgGlob() {
    const g = globSnap(), o = {}, J = v => JSON.stringify(v, (k, x) => x instanceof Map || x instanceof Set ? [...x] : ArrayBuffer.isView(x) ? Array.from(x) : x);
    for (const n of Object.keys(g.lets)) o[n] = J(g.lets[n]);
    for (const n of Object.keys(g.objs)) o[n + '{}'] = J(g.objs[n]);
    return o;
  }
  function dbgObjs() {   // the primitive and small-array fields of the VM's devices (RECDBG desync diffs)
    const o = {}, take = (name, v, d) => {
      if (!v || typeof v !== 'object' || d > 2) return;
      for (const k of Object.keys(v)) {
        const x = v[k];
        if (x === null || typeof x === 'number' || typeof x === 'boolean' || typeof x === 'string') o[name + '.' + k] = x;
        else if (ArrayBuffer.isView(x) && x.length <= 64) o[name + '.' + k] = Array.from(x).join(',');
        else if (Array.isArray(x) && x.length <= 64 && x.every(y => y === null || typeof y !== 'object')) o[name + '.' + k] = x.join(',');
        else if (x && typeof x === 'object' && !ArrayBuffer.isView(x) && !(x instanceof ArrayBuffer)) take(name + '.' + k, x, d + 1);
      }
    };
    take('vm', vm, 0); take('fx', fx, 1); take('cd', cd, 0); take('spu', spu, 1);
    return o;
  }
  function hashes() {
    let h = 2166136261 | 0;
    h = h32(w32(ram), h); h = h32(w32(vm.spad), h); h = h32(vm.r, h); h = h32(vm.cop0, h); h = h32(vm.gte.d, h); h = h32(vm.gte.c, h);
    h = h32([vm.pc, vm.hi, vm.lo, vm.cycles % 4294967296, Math.floor(vm.cycles / 4294967296), vm.vblanks | 0], h);
    let s = 2166136261 | 0;
    if (spu) { s = h32(w32(spu.ram), s); s = h32([spu.pos | 0, Math.floor(spu.pos / 4294967296)], s); }
    let v = 2166136261 | 0;
    if (fx && fx.vram) v = h32(w32(fx.vram), v);
    return [h >>> 0, s >>> 0, v >>> 0];
  }

  // ---- seeded Math.random (mulberry32), state in R.rs ----
  const rand0 = Math.random;
  const rng = () => { let t = (R.rs = (R.rs + 0x6D2B79F5) | 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  // ---- the worker's own state for keyframes: every top-level let (and plain const objects) of the worker's scripts ----
  let names = null;
  function scanNames() {
    if (names) return names;
    const lets = new Set(), objs = new Set();
    const src = f => { try { const x = new XMLHttpRequest(); x.open('GET', f, false); x.send(); return x.status === 200 ? x.responseText : ''; } catch (e) { return ''; } };
    const main = src(self.location && self.location.href ? self.location.href : 'gvmworker.js');
    const files = [main];
    for (const m of main.matchAll(/importScripts\(([^;]*?)\)\s*;/g)) for (const q of m[1].matchAll(/'([A-Za-z0-9_.\-]+\.js)(?:\?[^']*)?'/g)) files.push(src(q[1]));
    for (const t of files) {
      for (const m of t.matchAll(/^(let|var|const)\s+([^;]*)/gm)) {
        // split the declaration at its top-level commas: name [= value], ...
        const s = m[2]; let d = 0, q = null, part = '', parts = [];
        for (let i = 0; i < s.length; i++) {
          const c = s[i];
          if (q) { part += c; if (c === q && s[i - 1] !== '\\') q = null; continue; }
          if (c === "'" || c === '"' || c === '`') { q = c; part += c; continue; }
          if ('([{'.includes(c)) d++; else if (')]}'.includes(c)) d--;
          if (c === ',' && d === 0) { parts.push(part); part = ''; } else part += c;
          if (c === '\n' && d === 0) break;
        }
        parts.push(part);
        for (const p of parts) { const n = (p.match(/^\s*([A-Za-z_$][\w$]*)\s*(=|$)/) || [])[1]; if (n && !NOSNAP.has(n)) (m[1] === 'const' ? objs : lets).add(n); }
      }
    }
    return (names = {lets: [...lets], objs: [...objs]});
  }
  // a deep copy that refuses what a keyframe cannot carry (functions, class instances, views on the VM's memory)
  const big = () => [ram && ram.buffer, fx && fx.vram && fx.vram.buffer, spu && spu.ram && spu.ram.buffer];
  function copy(v, B, depth = 0) {
    if (v === null || typeof v !== 'object') { if (typeof v === 'function' || typeof v === 'symbol') throw 0; return v; }
    if (depth > 12) throw 0;
    if (ArrayBuffer.isView(v)) { if (B.includes(v.buffer) || v.byteLength > (1 << 20)) throw 0; return v.slice(); }
    if (v instanceof ArrayBuffer) { if (B.includes(v) || v.byteLength > (1 << 20)) throw 0; return v.slice(0); }
    if (Array.isArray(v)) return v.map(x => copy(x, B, depth + 1));
    const tag = Object.prototype.toString.call(v);       // by tag, not instanceof: a keyframe may come from another realm (a test harness)
    if (tag === '[object Map]') return new Map([...v].map(([k, x]) => [copy(k, B, depth + 1), copy(x, B, depth + 1)]));
    if (tag === '[object Set]') return new Set([...v].map(x => copy(x, B, depth + 1)));
    const p = Object.getPrototypeOf(v);
    if (p !== Object.prototype && p !== null && !(Object.getPrototypeOf(p) === null && p.constructor && p.constructor.name === 'Object')) throw 0;   // a plain object of another realm (a test harness) too
    const o = {}; for (const k of Object.keys(v)) o[k] = copy(v[k], B, depth + 1); return o;
  }
  function globSnap() {
    const N = scanNames(), B = big(), out = {lets: {}, objs: {}, skip: []};
    for (const n of N.lets) { let v; try { v = G(n); } catch (e) { continue; } try { out.lets[n] = copy(v, B); } catch (e) { out.skip.push(n); } }
    for (const n of N.objs) {
      let v; try { v = G(n); } catch (e) { continue; }
      if (!v || typeof v !== 'object' || ArrayBuffer.isView(v) || Array.isArray(v) || Object.isFrozen(v)) continue;
      if (v instanceof Map || v instanceof Set) { try { out.objs[n] = copy(v, B); } catch (e) { out.skip.push(n); } continue; }
      if (Object.getPrototypeOf(v) !== Object.prototype) continue;
      const o = {}; let any = false;
      for (const k of Object.keys(v)) { try { o[k] = copy(v[k], B); any = true; } catch (e) { out.skip.push(n + '.' + k); } }
      if (any) out.objs[n] = o;
    }
    return out;
  }
  function globRestore(S) {
    // copied again on the way in: this realm's Maps / Sets / arrays, and the keyframe itself stays untouched (a second seek)
    for (const n of Object.keys(S.lets)) { try { self.__recV = copy(S.lets[n], []); } catch (e) { continue; } try { G(n + ' = self.__recV'); } catch (e) {} }
    for (const n of Object.keys(S.objs)) {
      let t; try { t = G(n); } catch (e) { continue; }
      let v; try { v = copy(S.objs[n], []); } catch (e) { continue; }
      if (t instanceof Map) { t.clear(); for (const [k, x] of v) t.set(k, x); }
      else if (t instanceof Set) { t.clear(); for (const x of v) t.add(x); }
      else for (const k of Object.keys(v)) { try { t[k] = v[k]; } catch (e) {} }
    }
    delete self.__recV;
  }

  // ---- the VM clock (gvmworker.js cpuSet / clockApply): VM cycles a VBlank = 400000 x CPU option x room factor ----
  // The replay's VBlanks come at their recorded cycles, but the SPU's det-mode clock (gvmspu.js spu.sync: the cycles since
  // the last VBlank over vm.vblankEvery) and the VBlank schedule after the replay read vm.vblankEvery, which the replaying
  // page set from ITS CPU option: a recording made at 125% replayed at 100% rendered the SPU 7 samples ahead in the first
  // pass and failed every checkpoint after (spu, measured 2026-11-02). The recording keeps its clock (clk) and the
  // replay runs on it; the player's own clock comes back when the replay ends.
  const clkGet = () => { try { const C = G('CLOCK'); return {cpu: G('cpuOpt'), base: C.base, room: Object.assign({}, C.room), rsp: G('roomSpeed') !== false}; } catch (e) { return null; } };
  const clkPut = c => {
    if (!c) return;
    self.__recV = c;
    try { G('cpuOpt = self.__recV.cpu; CLOCK.base = self.__recV.base; for (const k of Object.keys(CLOCK.room)) delete CLOCK.room[k]; Object.assign(CLOCK.room, self.__recV.room); roomSpeed = self.__recV.rsp !== false'); } catch (e) {}
    delete self.__recV;
  };
  const clkRe = () => { try { G('clockRoom = null; clockApply()'); } catch (e) {} };   // vm.vblankEvery from cpuOpt / CLOCK now

  // ---- det mode on / off ----
  function detOn() {
    R.det = true; vm.recDet = true; vm.lastVbC = R.lastVbC0 ?? vm.cycles;
    R.idleAt = vm.idleAt; Math.random = rng;
    const o = R.onVb0 = vm.onVb;
    vm.onVb = () => {
      vm.lastVbC = vm.cycles;
      if (R.mode === 'rec') R.vb.push(vm.cycles);
      else if (R.mode === 'play') { const i = (vm.vblanks | 0) - R.vb0; vm.nextVb = i < R.vb.length ? R.vb[i] : Infinity; }
      if (spu) spu.sync();                               // every VBlank, mirrored or not: the same sync points everywhere
      if (spu && spu.log && o) o();                      // the mirror's per-VBlank log (no wall-clock PCM padding)
    };
    // the CD voice gain table (start() fetches it; it reaches the SPU's capture buffers): synchronously, before the first pass
    if (cd && cd.xa && cd.xa.lines === undefined) {
      try { const x = new XMLHttpRequest(); x.open('GET', 'audio/xa_gain.json', false); x.send(); if (x.status === 200) { const j = JSON.parse(x.responseText); cd.xa.lines = j.lines; cd.xa.level = xaLevelOn; } } catch (e) {}
    }
  }
  function detOff() {
    if (!R.det) return;
    R.det = false; R.fast = false;
    if (R.clkLive) { clkPut(R.clkLive); R.clkLive = null; clkRe(); }   // a replay's end: the player's clock again
    if (vm) { vm.recDet = false; if (R.onVb0) vm.onVb = R.onVb0; if (R.idleAt !== undefined) vm.idleAt = R.idleAt; if (vm.nextVb === Infinity || vm.nextVb < vm.cycles) vm.nextVb = vm.cycles + vm.vblankEvery; }
    Math.random = rand0;
    try { mirrorSync = true; } catch (e) {}
  }

  // ---- keyframes: a savestate + the worker's variables at a pass boundary (taken in pre, after the pass's messages) ----
  function keyframe(why) {
    if (gstWhyNot() !== null) return null;
    const k = {frame: frames, li: R.log.length, vblanks: vm.vblanks | 0, lastVbC: vm.lastVbC, rs: R.rs, rk: roomKey(), why, glob: globSnap(), buf: null, clk: clkGet()};
    k.p = gstSave().then(r => { k.buf = r.buf; k.p = null; }, e => { k.err = e.message; k.p = null; });
    R.lastKf = frames;
    return k;
  }

  // ---- recording ----
  function recBegin(m) {
    const r = m.rec;
    Object.assign(R, {mode: 'rec', id: r.id || null, seed: r.seed >>> 0 || 1, rs: r.seed >>> 0 || 1, started: false, early: [], log: [], vb: [], ck: [], rooms: [], rt: [],
      kf: [], ckEvery: r.ckEvery || 30, kfGap: r.kfGap || 600, kfMax: r.kfMax || 1800, lastKf: 0, kfWant: false, lastRk: null, lastRt: null,
      cut: false, segs: 0, base: 0, blocked: 0, glob0: null, lastVbC0: null, clk0: null, clkLive: null});
  }
  function recData(peek) {
    const vb = Float64Array.from(R.vb);
    const d = {v: VER, seg: R.segs, base: R.base, end: frames, vb0: R.vb0, lastVbC0: R.lastVbC0, rs0: R.seed, ckEvery: R.ckEvery, vb, clk: R.clk0,
      log: R.log, ck: R.ck, rooms: R.rooms, rt: R.rt, startGlob: R.glob0, startBuf: R.startBuf || null,
      kf: R.kf.filter(k => k.buf).map(k => ({frame: k.frame, li: k.li, vblanks: k.vblanks, lastVbC: k.lastVbC, rs: k.rs, rk: k.rk, why: k.why, glob: k.glob, buf: peek ? k.buf.slice(0) : k.buf})),
      skip: R.kf.length ? R.kf[R.kf.length - 1].glob.skip : []};
    return d;
  }
  // ---- replay ----
  function playBegin(m) {
    const p = m.rec;
    Object.assign(R, {mode: 'play', started: false, early: [], log: p.log, li: p.li || 0, vb: p.vb, vb0: p.vb0, end: p.end, ck: new Map(p.ck.map(c => [c[0], c])),
      rt: p.rt || [], rti: 0, rs: p.rs >>> 0 || 1, glob0: p.glob || null, base: p.frame || 0, seekTo: p.seekTo ?? null, stopAt: p.stopAt ?? null,
      fast: p.seekTo != null && p.seekTo > (p.frame || 0), cont: p.cont !== false, lastVbC0: p.lastVbC ?? null, ckN: 0, ckBad: 0, desync: null, blocked: 0, lastRk: null, rooms: [],
      clk0: p.clk || null, clkLive: null});
  }

  // the first pass of a recording or replay (start() has run; nothing of the game ran since)
  function first() {
    R.started = true;
    if (R.mode === 'play') {   // the recording's clock (a keyframe's variables carry cpuOpt / CLOCK too), vblankEvery re-derived
      if (R.clk0) { R.clkLive = clkGet(); clkPut(R.clk0); }
      if (R.glob0) globRestore(R.glob0);
      clkRe(); frames = R.base;
    }
    if (R.mode === 'rec') { R.vb0 = vm.vblanks | 0; R.lastVbC0 = vm.cycles; R.base = frames; R.clk0 = clkGet(); }
    detOn();
    if (R.mode === 'play') { const i = (vm.vblanks | 0) - R.vb0; vm.nextVb = i < R.vb.length ? R.vb[i] : Infinity; }
    for (const m of R.early.splice(0)) deliver(m);
    if (R.mode === 'play') post0({type: 'recPlaying', frame: frames, end: R.end, fast: R.fast});
  }
  function deliver(m) {
    if (R.mode === 'rec') { let c; try { c = structuredClone(m); } catch (e) { c = null; } if (c) R.log.push([frames, c]); }
    orig.call(self, {data: m});
  }

  // loop() top, after `if (!on) return;`: true = hold this pass (setTimeout(loop, 16))
  R.pre = () => {
    if (!R.mode) return false;
    if (typeof RC !== 'undefined' && RC.loading && !RC.ready && !RC.err) return true;   // the crawler clips: before any pass
    if (!R.started) first();
    if (R.mode === 'play') {
      while (R.li < R.log.length && R.log[R.li][0] <= frames) { const m = R.log[R.li++][1]; orig.call(self, {data: m}); }
      if (R.fast) { fmvWait = null; if (cardWait !== null) { cardWait = null; cardN = 0; } roomHold = null; }
      if (R.seekTo != null && frames >= R.seekTo && R.fast) { R.fast = false; mirrorSync = true; post0({type: 'recAt', frame: frames, rk: roomKey(), why: 'seek'}); }
      if (R.stopAt != null && frames >= R.stopAt) { R.stopAt = null; userPause = true; post0({type: 'recAt', frame: frames, rk: roomKey(), why: 'stop'}); }
      if (frames >= R.end) {                       // the end of the recording: the game is the player's again
        const st = {type: 'recEnd', frame: frames, ck: R.ckN, bad: R.ckBad, desync: R.desync, blocked: R.blocked, cont: R.cont};
        R.mode = null; detOff(); post0(st);
        if (!R.cont) on = false;
      }
      return false;
    }
    // rec
    const age = frames - R.lastKf;
    if (R.cut || (R.kfWant && age >= R.kfGap) || age >= R.kfMax) {
      const k = keyframe(R.cut ? 'cut' : R.kfWant ? 'room' : 'time');
      if (k) { R.kf.push(k); R.kfWant = false; if (R.cut) cutNow(k); }
    }
    return false;
  };
  // after the loop's VBlank-mode lines (rtVb / vbWall / nextVb), right before the pass runs
  R.clock = () => {
    if (!R.mode || !R.started) return;
    if (R.mode === 'rec') {
      const rt = !!vm.rtVb; if (rt !== R.lastRt) { R.rt.push([frames, rt ? 1 : 0]); R.lastRt = rt; }
    } else {
      while (R.rti < R.rt.length && R.rt[R.rti][0] <= frames) R.curRt = !!R.rt[R.rti++][1];
      vm.rtVb = false; vm.vbWall = false;
      const i = (vm.vblanks | 0) - R.vb0; vm.nextVb = i < R.vb.length ? R.vb[i] : Infinity;
      vm.idleAt = R.curRt ? -1 : R.idleAt;               // a wall-clock VBlank pass ran no idle skips (mipsvm: not under rtVb)
    }
    const rk = roomKey();
    if (rk !== R.lastRk) { R.rooms.push([frames, rk]); if (R.mode === 'rec' && R.lastRk !== null) R.kfWant = true; R.lastRk = rk; post0({type: 'recRoom', frame: frames, rk, mode: R.mode}); }
    if (R.mode === 'rec' ? frames % R.ckEvery === 0 : R.ck.has(frames)) {
      const H = hashes();
      if (self.RECDBG && self.RECDBG.has(frames)) (R.dbgDump || (R.dbgDump = {}))[R.mode + frames] = {ram: ram.slice(), spad: vm.spad.slice(), r: Array.from(vm.r), cop0: Array.from(vm.cop0), gd: Array.from(vm.gte.d), gc: Array.from(vm.gte.c), pc: vm.pc, hi: vm.hi, lo: vm.lo, objs: dbgObjs(), glob: dbgGlob()};   // debugging (tools/vm/recdet.js RECDBG)
      if (R.mode === 'rec') R.ck.push([frames, H[0], H[1], H[2], vm.cycles, vm.vblanks | 0]);
      else {
        const c = R.ck.get(frames);
        if (c) {
          R.ckN++;
          const bad = [H[0] !== c[1] && 'ram', H[1] !== c[2] && 'spu', H[2] !== c[3] && 'vram', vm.cycles !== c[4] && 'cycles', (vm.vblanks | 0) !== c[5] && 'vblanks'].filter(Boolean);
          if (bad.length) { R.ckBad++; if (!R.desync) { R.desync = {frame: frames, bad, rec: c, got: [frames, ...H, vm.cycles, vm.vblanks | 0]}; post0(Object.assign({type: 'recDesync'}, R.desync)); } }
        }
      }
    }
  };

  // auto-split: the segment so far goes to the page, the next one starts at keyframe k (its start)
  function cutNow(k) {
    R.cut = false;
    const send = () => {
      const d = recData(false);
      post0({type: 'recData', id: R.id, cut: true, data: d}, [d.vb.buffer, ...d.kf.map(x => x.buf).filter(b => b !== k.buf)]);
      // the new segment: its start is k (state + variables), its log, VBlanks and checkpoints from here
      R.segs++; R.base = k.frame; R.startBuf = k.buf.slice(0); R.glob0 = k.glob; R.vb0 = k.vblanks; R.lastVbC0 = k.lastVbC; R.seed = k.rs; R.clk0 = k.clk || R.clk0;
      R.log = R.log.slice(k.li); R.vb = R.vb.slice(k.vblanks - d.vb0); R.ck = R.ck.filter(c => c[0] >= k.frame); R.rooms = R.rooms.filter(r => r[0] >= k.frame);
      const rt0 = R.rt.filter(r => r[0] <= k.frame).pop();
      R.rt = R.rt.filter(r => r[0] > k.frame); R.rt.unshift([k.frame, rt0 ? rt0[1] : 0]); R.kf = [];
    };
    if (k.buf) send(); else k.p && k.p.then(() => (k.buf ? send() : post0({type: 'recError', message: 'cut keyframe failed: ' + k.err})));
  }

  function ctl(m) {
    if (m.type === 'recStop' || m.type === 'recPeek') {
      if (R.mode !== 'rec') { post0({type: 'recData', id: m.id, err: 'not recording'}); return; }
      const ks = R.kf.filter(k => k.p).map(k => k.p);
      const stop = m.type === 'recStop';
      const end = frames;
      if (stop) { R.mode = null; detOff(); }
      Promise.all(ks).then(() => {
        const d = recData(!stop); d.end = end;
        const tr = stop ? [d.vb.buffer, ...d.kf.map(x => x.buf)] : [d.vb.buffer];
        post0({type: 'recData', id: m.id, stop, data: d}, tr);
      });
    }
    else if (m.type === 'recCut') { if (R.mode === 'rec') R.cut = true; }
    else if (m.type === 'recStat') {
      const kb = (R.kf || []).reduce((a, k) => a + (k.buf ? k.buf.byteLength : 0), 0);
      post0({type: 'recStat', id: m.id, mode: R.mode, frame: frames, det: R.det, fast: R.fast, log: R.log ? R.log.length : 0, vb: R.vb ? R.vb.length : 0, kf: R.kf ? R.kf.length : 0, kfBytes: kb,
        ck: R.mode === 'play' ? R.ckN : (R.ck || []).length, bad: R.ckBad || 0, desync: R.desync || null, blocked: R.blocked || 0, end: R.end || null, rk: dv ? roomKey() : null, rooms: R.rooms || []});
    }
    else if (m.type === 'recFast') R.fast = !!m.on && R.mode === 'play';
    else if (m.type === 'recHandover') { if (R.mode === 'play') { const st = {type: 'recEnd', frame: frames, ck: R.ckN, bad: R.ckBad, desync: R.desync, blocked: R.blocked, cont: true, handover: true}; R.mode = null; R.fast = false; userPause = false; detOff(); post0(st); } }
    else if (m.type === 'recHash') post0({type: 'recHash', id: m.id, frame: frames, h: vm ? hashes() : null, cycles: vm && vm.cycles, vblanks: vm && vm.vblanks});
  }

  self.onmessage = e => {
    const m = e.data;
    if (!m || typeof m !== 'object' || typeof m.type !== 'string') return orig.call(self, e);
    if (m.type === 'start') {
      R.mode = null; R.started = false;
      if (m.rec && m.rec.mode === 'rec') recBegin(m); else if (m.rec && m.rec.mode === 'play') playBegin(m);
      return orig.call(self, e);
    }
    if (m.type.startsWith('rec')) return ctl(m);
    if (!R.mode || NOREC.has(m.type)) return orig.call(self, e);
    if (R.mode === 'play') { R.blocked++; return; }      // the recording drives the game
    if (!R.started) { R.early.push(m); return; }          // before the first pass: put in at its start (frame 0)
    deliver(m);
  };
  // frame messages carry the recorder's position and, in a replay, the view the recorded input had
  self.postMessage = (m, t) => {
    if (R.mode && m && m.type === 'frame') m.rec = {mode: R.mode, f: frames, end: R.end || null, fast: R.fast, rp: fpsIn ? {g: fpsIn.g, p: fpsIn.p} : null};
    return t ? post0(m, t) : post0(m);
  };
})();
