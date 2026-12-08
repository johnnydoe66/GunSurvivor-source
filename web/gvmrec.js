// Gameplay recorder, page side (NOT THE GAME; worker side gvmrec_w.js; VIEWER.md "Gameplay recorder").
// The player plays; the recorder keeps the start (a savestate taken at once, or the title) and every input and option
// message with the pass it was applied before, and the worker's VBlank cycles, checkpoints and keyframes. A replay runs
// the same game again, bit for bit, from the start or from any keyframe (each room entry), fast to a chosen room or
// frame, so any room can be filmed later (REC_API.film, the stray-frame-video recorder vidrec.js).
// 8 starts / stops recording (any time in game mode). F10 > Gameplay recorder: the same, a status line, the
// recordings, where to start (beginning or a room) and replay. A replay that reaches its end hands the game back.
// Files (.gsrec): "GSREC001" + gzip(u32 header length, header JSON, u32 section count, [u32 length, bytes] ...).
//   header: version, build stamps, the options (localStorage), the start (kind state / title / kf, the worker's start
//   message, its section, keyframe variables, base frame, VBlank base, clocks), the message log, checkpoints, rooms,
//   keyframes (frame, log index, clocks, variables, section); sections: the start state, the VBlank cycles
//   (Float64Array), each keyframe's savestate (gvmworker.js RTGSAVE1).
// Where: the app (GunSurvivor-App) PUT /saves/rec_<stamp>_pNN.gsrec + rec_index.json (data\saves, flat names); the
// viewer IndexedDB 'gsRecordings' and, where serve.py takes it, PUT /captures/recordings/<name>.gsrec.
// One file per worker start (a load or a restart while recording closes the part and goes on recording the new start),
// and a new part before a file would pass 44 MB (the app's server takes 64 MB): the new part starts at a keyframe.
(() => {
  const REC = window.REC = {state: 'idle', pending: null, w: null, cur: null, files: null, sel: 0, from: 0, last: null, msg: '', desync: null, play: null};
  const STAMP = '1793900001';
  const SPLIT = 44 << 20;
  const now = () => performance.now();
  const say = t => { REC.msg = t; if (typeof gvmInfo === 'function') gvmInfo(t); ui(); };

  // ---- JSON that keeps Maps, Sets, typed arrays, ArrayBuffers, undefined and non-finite numbers ----
  const TA = {Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array};
  function enc(v) {
    return JSON.stringify(v, function (k, x) {
      const r = this[k];
      if (r === undefined) return {$u: 1};
      if (typeof r === 'number' && !isFinite(r)) return {$n: String(r)};
      if (r instanceof Map) return {$m: [...r]};
      if (r instanceof Set) return {$s: [...r]};
      if (ArrayBuffer.isView(r) && !(r instanceof DataView)) return {$t: r.constructor.name, a: Array.from(r)};
      if (r instanceof ArrayBuffer) return {$b: Array.from(new Uint8Array(r))};
      return x;
    });
  }
  function dec(s) {
    return JSON.parse(s, (k, x) => {
      if (!x || typeof x !== 'object' || Array.isArray(x)) return x;
      if (x.$u === 1 && Object.keys(x).length === 1) return undefined;
      if (typeof x.$n === 'string') return Number(x.$n);
      if (x.$m) return new Map(x.$m);
      if (x.$s) return new Set(x.$s);
      if (x.$t && TA[x.$t]) return TA[x.$t].from(x.a);
      if (x.$b) return Uint8Array.from(x.$b).buffer;
      return x;
    });
  }
  // JSON.parse's reviver drops keys whose value revives to undefined: put them back as undefined where needed
  // (a keyframe variable that was undefined stays as it is in the new worker; nothing reads those differently)

  async function gz(u8, way) {
    const s = new Blob([u8]).stream().pipeThrough(way ? new CompressionStream('gzip') : new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  async function pack(head, secs) {
    const j = new TextEncoder().encode(enc(head));
    let n = 8 + j.length; for (const s of secs) n += 4 + s.byteLength;
    const p = new Uint8Array(n), d = new DataView(p.buffer);
    d.setUint32(0, j.length, true); p.set(j, 4); let o = 4 + j.length;
    d.setUint32(o, secs.length, true); o += 4;
    for (const s of secs) { d.setUint32(o, s.byteLength, true); p.set(new Uint8Array(s), o + 4); o += 4 + s.byteLength; }
    const z = await gz(p, true), out = new Uint8Array(8 + z.length);
    out.set(new TextEncoder().encode('GSREC001')); out.set(z, 8);
    return out;
  }
  async function unpack(buf) {
    const u = new Uint8Array(buf);
    if (new TextDecoder().decode(u.subarray(0, 8)) !== 'GSREC001') throw new Error('not a gameplay recording (.gsrec)');
    const p = await gz(u.subarray(8), false), d = new DataView(p.buffer);
    const jl = d.getUint32(0, true), head = dec(new TextDecoder().decode(p.subarray(4, 4 + jl)));
    let o = 4 + jl; const n = d.getUint32(o, true); o += 4; const secs = [];
    for (let i = 0; i < n; i++) { const l = d.getUint32(o, true); secs.push(p.buffer.slice(o + 4, o + 4 + l)); o += 4 + l; }
    return {head, secs};
  }

  // ---- storage ----
  const APP = () => !!window.GS_APP && !window.OTS_NOSAVE;     // tests (OTS_NOSAVE) never write the app's data\saves
  function idb() {
    return new Promise((res, rej) => { const q = indexedDB.open('gsRecordings', 1); q.onupgradeneeded = () => { q.result.createObjectStore('files'); q.result.createObjectStore('index'); }; q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  }
  const idbDo = async (store, mode, f) => { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction(store, mode), r = f(t.objectStore(store)); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); }); };
  const STORE = {
    async put(name, bytes, info) {
      if (APP()) {
        const r = await fetch('/saves/' + name, {method: 'PUT', body: bytes});
        if (!r.ok) throw new Error('the app did not take ' + name + ' (' + r.status + ')');
        const ix = await STORE.index(); const i = ix.findIndex(x => x.name === name); if (i >= 0) ix[i] = info; else ix.push(info);
        await fetch('/saves/rec_index.json', {method: 'PUT', body: JSON.stringify(ix)});
        return 'data/saves/' + name;
      }
      await idbDo('files', 'readwrite', s => s.put(bytes, name));
      await idbDo('index', 'readwrite', s => s.put(info, name));
      let where = 'IndexedDB gsRecordings/' + name;
      try { const r = await fetch('/captures/recordings/' + name, {method: 'PUT', body: bytes}); if (r.ok) where += ' + captures/recordings/' + name; } catch (e) {}
      return where;
    },
    async get(name) {
      if (APP()) { const r = await fetch('/saves/' + name, {cache: 'no-store'}); if (!r.ok) throw new Error(name + ' not found'); return r.arrayBuffer(); }
      const b = await idbDo('files', 'readonly', s => s.get(name));
      if (b) return b instanceof ArrayBuffer ? b : b.buffer;
      const r = await fetch('/captures/recordings/' + name, {cache: 'no-store'}); if (!r.ok) throw new Error(name + ' not found'); return r.arrayBuffer();
    },
    async index() {
      if (APP()) { try { const r = await fetch('/saves/rec_index.json', {cache: 'no-store'}); return r.ok ? await r.json() : []; } catch (e) { return []; } }
      try { return (await idbDo('index', 'readonly', s => s.getAll())) || []; } catch (e) { return []; }
    },
  };

  // ---- the worker: the start message, and the recorder's answers ----
  const W0 = window.Worker;
  function Wrapped(url, opt) {
    const w = new W0(url, opt);
    if (/gvmworker\.js/.test(String(url))) attach(w, String(url));
    return w;
  }
  Wrapped.prototype = W0.prototype;
  window.Worker = Wrapped;
  function attach(w, url) {
    const pm = w.postMessage.bind(w);
    w.postMessage = (m, t) => {
      if (m && m.type === 'start') m = startMsg(w, m, url);
      return t !== undefined ? pm(m, t) : pm(m);
    };
    w.addEventListener('message', e => onMsg(w, e.data));
  }
  let sid = 0;
  const stampNow = () => { const d = new Date(), z = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`; };
  function opts() { const o = {}; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i), v = localStorage.getItem(k); if (v && v.length < 2048) o[k] = v; } } catch (e) {} return o; }
  function startMsg(w, m, url) {
    let P = REC.pending; REC.pending = null;
    // a start while recording (F9 load, restart, title) is recorded too: the session goes on with a new part
    if (!P && REC.state === 'cont') { clearTimeout(REC.contT); P = {mode: 'rec', session: REC.contS, t0: REC.contT0}; }
    if (!P) { if (REC.state === 'play') endPlay('another start'); return m; }
    if (P.mode === 'rec') {
      const msg = Object.assign({}, m); delete msg.state; delete msg.rec;
      const cur = REC.cur = {w, session: P.session || 'rec_' + stampNow(), partNo: null, t0: P.t0 || Date.now(), startMsg: structuredClone(msg), state: m.state ? m.state.slice(0) : null,
        kind: m.state ? 'state' : m.title ? 'title' : 'slot', id: 'r' + (++sid), stat: null, rooms: [], url, opts: opts()};
      REC.w = w; REC.state = 'rec';
      return Object.assign(m, {rec: {mode: 'rec', seed: (Math.random() * 4294967296) >>> 0 || 1, id: cur.id, kfGap: P.kfGap, kfMax: P.kfMax}});
    }
    // a replay: the recording's own start message, with the state the caller passed (start or keyframe)
    const out = Object.assign({}, P.startMsg, {type: 'start', state: m.state, rec: P.rec});
    if (!m.state) delete out.state;
    REC.w = w; REC.state = 'play'; REC.play = Object.assign(P, {w, t0: now(), frame: P.rec.frame || 0});
    return out;
  }
  function onMsg(w, m) {
    if (!m || typeof m.type !== 'string') return;
    if (m.type === 'frame' && m.rec) { if (w === REC.w) { REC.f = m.rec.f; REC.fast = m.rec.fast; } return; }
    if (!m.type.startsWith('rec')) return;
    if (m.type === 'recData') onData(w, m);
    else if (m.type === 'recStat') { if (REC.cur && w === REC.cur.w) { REC.cur.stat = m; if (REC.state === 'rec' && estimate(m) > SPLIT && !REC.cur.cutAsked) { REC.cur.cutAsked = true; w.postMessage({type: 'recCut'}); } } if (REC.play && w === REC.play.w) REC.play.stat = m; ui(); }
    else if (m.type === 'recRoom') { if (REC.cur && w === REC.cur.w) REC.cur.rooms.push([m.frame, m.rk]); ui(); }
    else if (m.type === 'recDesync') { REC.desync = m; say(`replay desync at frame ${m.frame} (${m.bad.join(', ')})`); console.warn('recDesync', m); }
    else if (m.type === 'recAt') { if (m.why === 'stop' && typeof gvmPause === 'function') gvmPause(true); if (REC.play) REC.play.at = m; ui(); if (REC.onAt) REC.onAt(m); }
    else if (m.type === 'recPlaying') { if (REC.play) REC.play.started = m; ui(); }
    else if (m.type === 'recEnd') { if (REC.play && w === REC.play.w) { REC.play.end = m; REC.last = {play: m}; } endPlay('end of the recording', m); if (REC.onEnd) REC.onEnd(m); }
    else if (m.type === 'recHash') { if (REC.onHash) REC.onHash(m); }
    else if (m.type === 'recError') say('recorder: ' + m.message);
  }
  const estimate = s => (s.kfBytes || 0) + (s.log || 0) * 160 + (s.vb || 0) * 8 + 2e6;

  // a segment from the worker -> one file
  async function onData(w, m) {
    const cur = REC.cur && REC.cur.w === w ? REC.cur : (REC.closing && REC.closing.w === w ? REC.closing : null);
    if (m.err) { if (cur && cur.onDone) cur.onDone(); if (REC.waitData) { const f = REC.waitData; REC.waitData = null; f(m); } return; }
    if (!cur) return;
    const D = m.data;
    if (cur.partNo == null) cur.partNo = REC.parts[cur.session] = (REC.parts[cur.session] || 0) + 1;   // an autosave keeps its part's name
    const part = cur.partNo;
    if (m.cut) cur.partNo = null;                 // the worker goes on from the cut keyframe as the next part
    const secs = [], head = {magic: 'GSREC', v: 1, made: new Date().toISOString(), session: cur.session, part,
      build: {page: location.pathname, worker: cur.url, recw: STAMP, app: !!window.GS_APP}, opts: cur.opts,
      start: {kind: D.seg === 0 ? cur.kind : 'kf', msg: cur.startMsg, sec: -1, glob: D.startGlob, frame: D.base, vb0: D.vb0, lastVbC: D.lastVbC0, rs: D.rs0, clk: D.clk || null},
      end: D.end, ckEvery: D.ckEvery, log: D.log, ck: D.ck, rooms: D.rooms, rt: D.rt, skip: D.skip, vbSec: -1, kf: []};
    const st = D.seg === 0 ? cur.state : D.startBuf;
    if (st) { head.start.sec = secs.length; secs.push(st); }
    head.vbSec = secs.length; secs.push(D.vb.buffer);
    for (const k of D.kf) { head.kf.push({frame: k.frame, li: k.li, vblanks: k.vblanks, lastVbC: k.lastVbC, rs: k.rs, rk: k.rk, why: k.why, glob: k.glob, sec: secs.length}); secs.push(k.buf); }
    const bytes = await pack(head, secs);
    const name = `${cur.session}_p${String(part).padStart(2, '0')}.gsrec`;
    const info = {name, session: cur.session, part, made: head.made, start: head.start.kind, frames: D.end - D.base, from: D.base, end: D.end, rooms: D.rooms, kf: head.kf.length, bytes: bytes.length};
    REC.lastFile = {name, bytes, head};
    let where = '';
    try { where = await STORE.put(name, bytes, info); } catch (e) { say('recording not saved: ' + e.message); }
    if (m.cut) cur.cutAsked = false;
    REC.files = null; refreshFiles();   // the F10 list shows it at once
    if (where) say(`recording saved: ${name} (${(bytes.length / 1048576).toFixed(1)} MB, ${D.end - D.base} passes, ${head.kf.length} keyframes) - ${where}`);
    if (m.stop) {
      if (cur.onDone) cur.onDone();
      if (REC.waitData && cur === REC.stopping) { const f = REC.waitData; REC.waitData = null; f({name, where, info, head}); }
    }
  }

  // ---- recording ----
  function askState(w) {
    return new Promise(res => {
      const id = 'recst' + (++sid);
      const f = e => { const m = e.data; if (m && m.type === 'state' && m.id === id) { w.removeEventListener('message', f); res(m); } };
      w.addEventListener('message', f); w.postMessage({type: 'saveState', id});
    });
  }
  async function recStart(o = {}) {
    if (REC.state === 'rec') return say('already recording (8 stops)');
    if (REC.starting) return;
    REC.starting = true; REC.stopAsked = false; ui();
    try { await recStart1(o); } finally { REC.starting = false; ui(); }
    if (REC.stopAsked && REC.state === 'rec') { REC.stopAsked = false; recStop(); }
  }
  // 8 is a toggle (user 2026-11-24: a second 8 while the start was still loading started a second recording, which
  // restarted the game: their 6/0 session = a 27-pass part 1 and a part 2). A press while starting asks for a stop once
  // the recording runs.
  async function recStart1(o) {
    if (REC.state === 'play') endPlay('recording');
    if (o.title) {
      REC.pending = {mode: 'rec', kind: 'title', kfGap: o.kfGap, kfMax: o.kfMax};
      try { await window.fpsTitle(); } finally { REC.pending = null; }
      return say('recording from the title screen (8 stops)');
    }
    if (typeof GVM === 'undefined' || !GVM.on || !GVM.worker) return say('start the game first, then 8 records');
    let s = null;
    for (let i = 0; i < 40; i++) {                      // a frame in a door or a loading line refuses a save: try again
      s = await askState(GVM.worker);
      if (!s.err) break;
      // the title screen only when the page is on it (a refusal mid-play never sends the player back to the menu)
      if (/title|attract/.test(s.err) && GVM.L && GVM.L.title) { return recStart1(Object.assign({}, o, {title: true})); }
      await new Promise(r => setTimeout(r, 250));
    }
    if (s.err) return say('cannot start recording now: ' + s.err);
    REC.pending = {mode: 'rec', kind: 'state', kfGap: o.kfGap, kfMax: o.kfMax};
    try { await window.fpsState(s.buf, 'recording start'); } finally { REC.pending = null; }
    if (REC.state === 'rec') say('recording (8 stops)');
  }
  REC.parts = {};
  function recStop() {
    if (REC.state !== 'rec' || !REC.cur) return Promise.resolve(null);
    const cur = REC.stopping = REC.cur;
    REC.state = 'closing'; ui();
    return new Promise(res => {
      REC.waitData = r => { REC.stopping = null; REC.state = 'idle'; REC.cur = null; REC.w = null; ui(); res(r); };
      cur.w.postMessage({type: 'recStop', id: cur.id});
    });
  }
  // gamevm.js / fps.js are later scripts: their functions are wrapped once all scripts have run
  function hook() {
    // a recording worker that the page stops (a load, a restart, the title, leaving game mode): it stays alive until
    // its data is in; a start within 3 s goes on recording as the session's next part
    const stop0 = window.gvmStopWorker;
    if (typeof stop0 === 'function') window.gvmStopWorker = function () {
      const cur = REC.cur;
      if (REC.state === 'rec' && cur && GVM.worker === cur.w) {
        const w = cur.w; w.onmessage = null; GVM.worker = null;          // stop0 then leaves this worker alone
        REC.closing = cur; REC.cur = null; REC.w = null;
        let t = 0; const fin = () => { clearTimeout(t); try { w.terminate(); } catch (e) {} if (REC.closing === cur) REC.closing = null; ui(); };
        t = setTimeout(fin, 15000); cur.onDone = fin;
        w.postMessage({type: 'recStop', id: cur.id});
        REC.state = 'cont'; REC.contS = cur.session; REC.contT0 = cur.t0;
        REC.contT = setTimeout(() => { if (REC.state === 'cont') { REC.state = 'idle'; say('recording over (the game stopped)'); } }, 3000);
      } else if (REC.state === 'play' && REC.play && GVM.worker === REC.play.w) endPlay('stopped');
      return stop0.apply(this, arguments);
    };
    // the view follows the recorded input (the page's own mouse is not the game's during a replay)
    const gf0 = window.gvmFrame;
    if (typeof gf0 === 'function') window.gvmFrame = function (m) {
      if (m && m.rec && m.rec.mode === 'play' && m.rec.rp && typeof fps !== 'undefined' && fps) { fps.g = m.rec.rp.g; fps.p = m.rec.rp.p; }
      return gf0.apply(this, arguments);
    };
  }

  // ---- replay ----
  async function load(name) {
    const buf = name instanceof ArrayBuffer || ArrayBuffer.isView(name) ? (name.buffer || name) : await STORE.get(name);
    const {head, secs} = await unpack(buf);
    head.vb = new Float64Array(secs[head.vbSec]);
    return {head, secs, name: typeof name === 'string' ? name : 'file'};
  }
  // play({name | file, room: 'stage/room' (nth: which entry, 1 = first), frame, stopAt, fast, film})
  async function play(o = {}) {
    if (REC.state === 'rec') await recStop();
    const F = o.file || await load(o.name);
    const H = F.head;
    let target = o.frame ?? null;
    if (o.room) {
      const hits = H.rooms.filter(r => r[1] === o.room || r[1].split('#')[0] === o.room);
      const h = hits[Math.max(0, (o.nth || 1) - 1)];
      if (!h) throw new Error(`room ${o.room} is not in ${F.name} (rooms: ${[...new Set(H.rooms.map(r => r[1]))].join(' ')})`);
      target = h[0];
    }
    // the last keyframe at or before the target (the start itself when none)
    const kfs = target == null ? [] : H.kf.filter(k => k.frame <= target);
    const k = o.fromStart ? null : kfs[kfs.length - 1] || null;
    const stateBuf = k ? F.secs[k.sec] : H.start.sec >= 0 ? F.secs[H.start.sec] : null;
    const rec = {mode: 'play', log: H.log, vb: H.vb, vb0: H.start.vb0, end: H.end, ck: H.ck, rt: H.rt,
      rs: k ? k.rs : H.start.rs, lastVbC: k ? k.lastVbC : H.start.lastVbC, glob: k ? k.glob : H.start.glob, frame: k ? k.frame : H.start.frame, li: k ? k.li : 0,
      seekTo: target != null && o.fast !== false ? target : null, stopAt: o.stopAt ?? (target != null && o.pause !== false ? target : null), cont: o.cont !== false,
      clk: H.start.clk || (H.start.msg && H.start.msg.cpu ? {cpu: +H.start.msg.cpu, base: 1, room: {'12/3': 1.25, '12/4': 1.25}} : null)};   // the recording's VM clock (older files: its start message's CPU option)
    REC.desync = null;
    REC.pending = {mode: 'play', startMsg: H.start.msg, rec, name: F.name, target, from: rec.frame};
    try {
      if (stateBuf) await window.fpsState(stateBuf.slice(0), 'replay ' + F.name);
      else await window.fpsTitle();
    } finally { REC.pending = null; }
    // the view is the recording's (gvmFrame below sets it every frame); the pointer lock stays: losing it leaves game mode
    say(`replay ${F.name} from frame ${rec.frame}` + (target != null ? `, ${rec.seekTo != null ? 'fast ' : ''}to ${target}` : ''));
    return {from: rec.frame, target, kf: k ? k.frame : null};
  }
  function endPlay(why, m) {
    if (REC.state !== 'play') return;
    REC.state = 'idle'; const P = REC.play; REC.play = null; REC.w = null;
    if (P && P.w && !m) { try { P.w.postMessage({type: 'recFast', on: false}); } catch (e) {} }
    say(`replay over (${why})` + (m ? `: ${m.ck} checkpoints compared, ${m.bad} differ` + (m.desync ? `, first at frame ${m.desync.frame}` : '') + ' - the game is yours' : ''));
  }

  // ---- film room: replay to a room, then record what the page shows (vidrec.js, the stray-frame-video recorder) ----
  async function film(o = {}) {
    if (!window.vidrec) await new Promise((r, j) => { const s = document.createElement('script'); s.src = 'vidrec.js?' + Date.now(); s.onload = r; s.onerror = j; document.head.append(s); });
    const at = new Promise(r => { REC.onAt = m => { if (m.why === 'stop') { REC.onAt = null; r(m); } }; });
    const p = await play(Object.assign({}, o, {pause: true}));
    const a = await at;
    await new Promise(r => setTimeout(r, o.settle ?? 1500));   // the room's models load while paused
    const name = o.out || ('film/' + (F_NAME(o) + '_' + String(a.rk).replace(/[^0-9A-Za-z]/g, '-')).slice(0, 60));
    vidrec.start({name, base: renderer.domElement, layers: o.layers || ['#fpsHud', '#fpsFxU', '#fpsFx', '#fpsShell', '#fpsMsg'],
      audio: () => GVM.au && GVM.au.node, state: () => ({f: REC.f, rk: GVM.B && GVM.B.rk, mode: REC.state})});
    vidrec.mark('replay ' + (o.name || 'file') + ' frame ' + a.frame + ' room ' + a.rk);
    if (typeof gvmPause === 'function') gvmPause(false);
    await new Promise(r => setTimeout(r, (o.seconds || 10) * 1000));
    const r = await vidrec.stop();
    return Object.assign({replay: p, at: a}, r);
  }
  const F_NAME = o => String(o.name || 'replay').replace(/\.gsrec$/, '').replace(/[^0-9A-Za-z_\-]/g, '_');

  // ---- status, 8, the REC mark, the F10 rows ----
  setInterval(() => {
    if (REC.state === 'rec' && REC.cur && REC.cur.w) REC.cur.w.postMessage({type: 'recStat', id: REC.cur.id});
    if (REC.state === 'play' && REC.play && REC.play.w) REC.play.w.postMessage({type: 'recStat', id: 'p'});
    ui();
  }, 2000);
  // autosave: every 5 minutes the part so far is written (the same name; the final stop overwrites it)
  setInterval(() => { if (REC.state === 'rec' && REC.cur && REC.cur.w && !REC.waitData) REC.cur.w.postMessage({type: 'recPeek', id: REC.cur.id}); }, 300000);

  addEventListener('keydown', e => {
    // 8 on the top row (user 2026-11-24: "reassign 8 to 8 for less issues"); by e.code so any layout works, not while typing
    const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.code !== 'Digit8' || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.repeat) return;
    if (REC.starting) { REC.stopAsked = !REC.stopAsked; say(REC.stopAsked ? 'recording starts, then stops (8 again: keep it)' : 'recording starts'); return; }
    if (REC.state === 'rec') recStop(); else if (REC.state === 'play') stopPlay(); else if (REC.state === 'idle' || !REC.state) recStart();
    else say('saving the recording...');
  }, true);
  function stopPlay() {   // 8 in a replay: the game is the player's from here (the worker's recording mode ends)
    if (REC.state !== 'play' || !REC.play) return;
    const w = REC.play.w; endPlay('8');
    try { w.postMessage({type: 'recFast', on: false}); w.postMessage({type: 'recHandover'}); } catch (e) {}
  }
  let mark = null;
  const fmt = s => { s = Math.max(0, Math.floor(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  function status() {
    if (REC.state === 'rec' && REC.cur) { const s = REC.cur.stat; return `recording ${fmt((Date.now() - REC.cur.t0) / 1000)}` + (s ? `, frame ${s.frame}, ${s.kf} keyframes, ${(estimate(s) / 1048576).toFixed(0)} MB` : '') + ((REC.parts[REC.cur.session] || 0) ? `, part ${(REC.parts[REC.cur.session] || 0) + (REC.cur.partNo ? 0 : 1)}` : ''); }
    if (REC.state === 'closing' || REC.state === 'cont') return 'saving the recording...';
    if (REC.state === 'play' && REC.play) { const s = REC.play.stat; return `replay ${REC.play.name}: frame ${REC.f ?? '?'} / ${REC.play.rec.end}` + (REC.fast ? ' (fast)' : '') + (REC.desync ? ` DESYNC at ${REC.desync.frame}` : s ? `, ${s.ck} checks ok` : ''); }
    return REC.msg && /saved|over|cannot|not/.test(REC.msg) ? REC.msg.slice(0, 90) : 'off';
  }
  function ui() {
    if (!document.body) return;
    if (!mark) {
      mark = document.createElement('div'); mark.id = 'recMark';
      mark.style.cssText = 'position:fixed;left:10px;top:8px;z-index:69;font:600 13px/1.3 "Courier New",monospace;color:#fff;background:#000a;padding:2px 8px;border-radius:3px;pointer-events:none;display:none;letter-spacing:1px';
      document.body.appendChild(mark);
      const css = document.createElement('style'); css.textContent = '@keyframes recBlink{50%{opacity:.25}}#recMark .d{color:#f33;animation:recBlink 1s steps(1) infinite}';
      document.head.appendChild(css);
    }
    if (REC.state === 'rec' || REC.state === 'closing' || REC.state === 'cont') { mark.style.display = 'block'; mark.innerHTML = `<span class="d">&#9679;</span> REC ${REC.cur ? fmt((Date.now() - REC.cur.t0) / 1000) : ''}`; }
    else if (REC.state === 'play') { mark.style.display = 'block'; mark.innerHTML = `&#9654; REPLAY ${REC.f ?? ''}${REC.play ? ' / ' + REC.play.rec.end : ''}${REC.fast ? ' &raquo;' : ''}${REC.desync ? ' <span style="color:#f66">desync</span>' : ''}`; }
    else mark.style.display = 'none';
    const st = document.getElementById('recState'); if (st) st.value = status();
  }
  // F10 rows (settings.js reads SET_EXTRA at load: this file loads before it). Controls are hidden panel elements.
  async function refreshFiles() {
    const ix = (await STORE.index()).sort((a, b) => String(b.made).localeCompare(String(a.made)));
    REC.files = ix; const sel = document.getElementById('recPick'), fr = document.getElementById('recFrom');
    if (!sel) return;
    sel.innerHTML = ix.length ? ix.map((f, i) => `<option value="${i}">${f.name.replace(/^rec_/, '').replace(/\.gsrec$/, '')} (${fmt(f.frames / 30)})</option>`).join('') : '<option value="-1">(no recordings yet)</option>';
    sel.selectedIndex = Math.min(REC.sel, Math.max(0, ix.length - 1));
    fillFrom();
  }
  function fillFrom() {
    const fr = document.getElementById('recFrom'), f = REC.files && REC.files[REC.sel]; if (!fr) return;
    const rooms = f && f.rooms ? f.rooms : [];
    const seen = {}; fr.innerHTML = '<option value="-1">the beginning</option>' + rooms.map((r, i) => { const n = seen[r[1]] = (seen[r[1]] || 0) + 1; return `<option value="${i}">${placeName(r[1])}${n > 1 ? ' (' + n + ')' : ''} at ${fmt((r[0] - (f.from || 0)) / 30)}</option>`; }).join('');
  }
  function placeName(rk) { const [s, r] = String(rk).split('#')[0].replace('i', '').split('/'); try { if (typeof mapPlace === 'function') { const p = mapPlace(+s, +r); if (p) return p + ' ' + rk; } } catch (e) {} return 'room ' + rk; }
  function rows() {
    const box = document.createElement('div'); box.style.display = 'none';
    box.innerHTML = '<label title="Records everything you do from now on (the game restarts from this exact moment once, about a second). 8 starts and stops it at any time. Claude can replay it later and film any room."><button id="recToggleB"></button></label>' +
      '<label title="What the recorder is doing."><input id="recState" readonly value="off"></label>' +
      '<label title="A recording (left / right to pick). Saved in data/saves (rec_*.gsrec) in the app."><select id="recPick"></select></label>' +
      '<label title="Where the replay starts: the beginning, or the first entry into a room (it runs fast to there and pauses: P resumes)."><select id="recFrom"></select></label>' +
      '<label title="Replays the picked recording. When it ends the game is yours again; 8 takes over at once."><button id="recPlayB"></button></label>';
    document.body.appendChild(box);
    document.getElementById('recToggleB').onclick = () => { if (REC.state === 'rec') recStop(); else if (REC.state === 'play') stopPlay(); else { if (window.smClose) smClose(); recStart(); } };
    document.getElementById('recPick').onchange = e => { REC.sel = +e.target.value | 0; fillFrom(); };
    document.getElementById('recFrom').onchange = e => { REC.from = +e.target.value; };
    document.getElementById('recPlayB').onclick = async () => {
      const f = REC.files && REC.files[REC.sel]; if (!f) return say('no recording picked');
      const fr = document.getElementById('recFrom'), i = fr ? +fr.value : -1, r = i >= 0 && f.rooms[i];
      if (window.smClose) smClose();
      try { await play(r ? {name: f.name, frame: r[0]} : {name: f.name}); } catch (e) { say('replay failed: ' + e.message); }
    };
    refreshFiles(); ui();
  }
  window.SET_EXTRA = window.SET_EXTRA || [];
  window.SET_EXTRA.push(['Gameplay recorder', [['recToggleB', 'record gameplay (8)', 1], ['recState', 'status', 1], ['recPick', 'recording', 1], ['recFrom', 'start at', 1], ['recPlayB', 'replay it', 1]]]);
  // the list is read again whenever the menu opens
  addEventListener('keydown', e => { if (e.key === 'F10') refreshFiles(); }, true);
  if (document.readyState !== 'loading') { hook(); rows(); } else addEventListener('DOMContentLoaded', () => { hook(); rows(); });

  // ---- the test API (javascript_tool) ----
  window.REC_API = {
    start: recStart, stop: recStop, play, load, film, list: () => STORE.index(), stopPlay,
    status: () => ({state: REC.state, f: REC.f, fast: REC.fast, msg: REC.msg, desync: REC.desync, cur: REC.cur && {session: REC.cur.session, part: REC.cur.partNo, parts: REC.parts[REC.cur.session] || 0, stat: REC.cur.stat, rooms: REC.cur.rooms},
      play: REC.play && {name: REC.play.name, target: REC.play.target, from: REC.play.from, stat: REC.play.stat, at: REC.play.at, end: REC.play.end}, last: REC.last, lastFile: REC.lastFile && {name: REC.lastFile.name, bytes: REC.lastFile.bytes.length}}),
    hash: () => new Promise(res => { REC.onHash = m => { REC.onHash = null; res(m); }; GVM.worker.postMessage({type: 'recHash', id: 'h'}); }),
    wait: (pred, ms = 60000) => new Promise((res, rej) => { const t0 = now(), i = setInterval(() => { let v; try { v = pred(); } catch (e) {} if (v) { clearInterval(i); res(v); } else if (now() - t0 > ms) { clearInterval(i); rej(new Error('timeout')); } }, 100); }),
    store: STORE, pack, unpack,
  };
})();
