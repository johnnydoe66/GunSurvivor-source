// Room-load cache (2026-11-25, user: 8/0BF and 8/124 "loading pretty long ... with a sound skip or hiccups upon loading
// the location"). Pure, deterministic load steps keep their results here instead of computing them on every first visit:
//   ts  - seamfix.js sfTSplit: which triangles split, on which edge, at which corner (replayed, no candidate search)
//   fit - envlights.js envLightFit: the fitted lights before the casters / per-room lamps (those still run live)
//   ps  - fps.js envPropSplit: which triangles are props and the pieces (the cube-pass geometry is still built live)
// A key is a 64-bit hash of the step's exact input numbers plus the step's own source text, so a changed room, option or
// function misses and computes as before; nothing here changes a result. Baked files: mods/loadcache/<room>.json (lcBake,
// a dev tool) listed in mods/loadcache/index.json; results computed on this page are kept in memory too.
// ?nolc (or window.LC_OFF = true): every step computed (A/B).
'use strict';
const LC = {mem: new Map(), byRoom: new Map(), cur: null, index: null, hits: 0, miss: 0, off: /[?&]nolc\b/.test(location.search)};
LC.ready = fetch('mods/loadcache/index.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : {}).catch(() => ({})).then(j => { LC.index = j || {}; });
const LC_F = new Float64Array(1), LC_U = new Uint32Array(LC_F.buffer);
// two 32-bit hashes (FNV-1a and a multiply-xorshift) over numbers and strings
function lcHasher() {
  let a = 0x811c9dc5, b = 0x9747b28c;
  const w = x => { a = Math.imul(a ^ x, 16777619); b = Math.imul(b ^ x, 0x5bd1e995); b ^= b >>> 15; };
  return {
    num(v) { LC_F[0] = v; w(LC_U[0]); w(LC_U[1]); },
    arr(A) { for (let i = 0; i < A.length; i++) { LC_F[0] = A[i]; w(LC_U[0]); w(LC_U[1]); } w(A.length); },
    str(s) { for (let i = 0; i < s.length; i++) w(s.charCodeAt(i)); w(s.length); },
    key(kind) { return kind + ':' + (a >>> 0).toString(16) + (b >>> 0).toString(16); },
  };
}
const LC_SRC = new Map();
function lcSrc(fn) { if (!LC_SRC.has(fn)) { const h = lcHasher(); h.str(fn.toString()); LC_SRC.set(fn, h.key('')); } return LC_SRC.get(fn); }
function lcOn() { return !LC.off && window.LC_OFF !== true; }
// loadCat: the room's baked file (awaited beside the model's fetches)
function lcGet(id) {
  LC.cur = id;
  if (!lcOn()) return null;
  return (LC.ready || Promise.resolve()).then(() => {
    if (LC.baking || !LC.index || !LC.index[id] || LC.byRoom.has(id)) return;   // lcBake: fresh entries only (no stale keys)
    return fetch(`mods/loadcache/${id}.json`, {cache: 'no-store'}).then(r => r.ok ? r.json() : null).catch(() => null).then(j => {
      if (!j || !j.e) return;
      LC.byRoom.set(id, new Set(Object.keys(j.e)));
      for (const [k, v] of Object.entries(j.e)) LC.mem.set(k, v);
    });
  });
}
function lcFind(key) {
  if (!lcOn()) return null; const v = LC.mem.get(key); if (v === undefined) { LC.miss++; return null; }
  LC.hits++; if (LC.cur) { if (!LC.byRoom.has(LC.cur)) LC.byRoom.set(LC.cur, new Set()); LC.byRoom.get(LC.cur).add(key); }   // lcBake lists it
  return v;
}
function lcPut(key, v) {
  if (!lcOn()) return;
  LC.mem.set(key, v);
  if (LC.cur) { if (!LC.byRoom.has(LC.cur)) LC.byRoom.set(LC.cur, new Set()); LC.byRoom.get(LC.cur).add(key); }
}
// dev tool: load every room (ROOM_ / LOC_), fit its lights, PUT its entries to captures/loadcache/<id>.json
// (tools/lc_install.py moves them to mods/loadcache/ and writes the index)
async function lcBake(filter = /^(ROOM|LOC)_/) {
  const ids = catIndex.filter(e => filter.test(e.id)).map(e => e.id), out = {n: 0, entries: 0, fail: []};
  LC.baking = true; LC.mem.clear(); LC.byRoom.clear();
  for (const id of ids) {
    try {
      LC.byRoom.delete(id);
      await loadCat(id);
      if (typeof envLightFit === 'function') envLightFit(8);
      if (typeof envPropSplit === 'function') envPropSplit();   // fps.js: its analysis (ps)
      const keys = LC.byRoom.get(id) || new Set(), e = {};
      for (const k of keys) e[k] = LC.mem.get(k);
      const r = await fetch(`/captures/loadcache/${id}.json`, {method: 'PUT', body: JSON.stringify({id, e})});
      if (!r.ok) out.fail.push(id); else { out.n++; out.entries += keys.size; }
    } catch (x) { out.fail.push(id + ' ' + x); }
    await new Promise(r => setTimeout(r, 20));
  }
  LC.baking = false;
  return out;
}
