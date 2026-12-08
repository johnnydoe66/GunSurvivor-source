// The cutscene editor's document (CUTSCENE_EDITOR.md section 3). Plain data, no three.js, so it ports to ImGui later.
//   cutFromScene(c, src) : a baked scene (roomscript.camera_tracks, a room's events.json `cutscenes` entry) -> document
//   cutToScene(doc)      : document -> the baked scene evCutscene plays
// Imported rows keep their position in the bake (`o`), so cutToScene(cutFromScene(c)) gives c back exactly: all 290 game
// scenes, tools/cut_roundtrip.js. Rows the editor adds have no `o` and sort after the game's rows on the same frame.
// Units are the game's: world units, angles 4096 = 360 degrees, integer frames, one frame = one game tick.
(function (G) {
  const camReplay = G.camReplay || (typeof require !== 'undefined' ? require('./camreplay.js') : null);

  // camera rows [f, kind, ...] (camreplay.js): a stepped op logs one row per frame with its count going down by one
  // (mv n at 9, la n at 2, mv2 n at 5); rot / at repeat the same row. A key is the first row of a run plus its length.
  const CNT = {mv: 9, la: 2, mv2: 5};
  const KIND_NAME = {set: 'cut to', mv: 'move + look', la0: 'look target', la: 'look', rot: 'rotate', mv2: 'move', at: 'turn to'};
  function camKeys(rows) {
    const keys = [];
    for (const r of rows) {
      const k = keys[keys.length - 1], ci = CNT[r[1]];
      if (k && k.kind === r[1] && r[0] === k.f + k.cnt && (ci === undefined ? r.slice(2).every((v, i) => v === k.a[i])
          : r[ci] === k.a[ci - 2] - k.cnt && r.slice(2).every((v, i) => i === ci - 2 || v === k.a[i]))) { k.cnt++; continue; }
      keys.push({f: r[0], kind: r[1], a: r.slice(2), cnt: 1});
    }
    return keys;
  }
  function camRows(keys) {
    const rows = [];
    for (const k of keys) {
      const ci = CNT[k.kind];
      for (let i = 0; i < k.cnt; i++) {
        const a = k.a.slice();
        if (ci !== undefined) a[ci - 2] -= i;
        rows.push([k.f + i, k.kind, ...a]);
      }
    }
    return rows;
  }

  // a per-frame value as keys [f, v]: straight between keys with a whole-number step, held after the last key.
  // Exact by construction: a key goes wherever the step changes (any value that is not a number is held).
  function curveKeys(vals) {
    const L = vals.length, same = (a, b) => JSON.stringify(a) === JSON.stringify(b), num = v => typeof v === 'number';
    if (!L) return [];
    const keys = [[0, vals[0]]];
    for (let i = 0; i < L - 1;) {
      let j = i + 1;
      if (num(vals[i]) && num(vals[j])) {
        const d = vals[j] - vals[i];
        while (j + 1 < L && num(vals[j + 1]) && vals[j + 1] - vals[j] === d) j++;
      } else if (same(vals[j], vals[i])) {
        while (j + 1 < L && same(vals[j + 1], vals[i])) j++;
      }
      keys.push([j, vals[j]]);
      i = j;
    }
    return keys;
  }
  function curveAt(keys, f) {
    let k = 0;
    while (k + 1 < keys.length && keys[k + 1][0] <= f) k++;
    const [f0, v0] = keys[k], nx = keys[k + 1];
    if (!nx || typeof v0 !== 'number' || typeof nx[1] !== 'number') return v0;
    return v0 + (nx[1] - v0) / (nx[0] - f0) * (f - f0);
  }

  // frame fields 5.. of the bake (roomscript.py emit): head offset, fade, camera mode (0 player, 1 script, 2 HMD
  // block), HMD object, frames since 0x46, letterbox level, fixed view (0x27)
  const FIELDS = ['hx', 'hy', 'hz', 'fade', 'mode', 'obj', 't46', 'lbox', 'fix'];

  // snd row kinds -> document lists
  const SND = {xa: 'audio', mus: 'audio', se57: 'audio', se5c: 'audio', se06: 'audio', cap: 'subtitles', aex: 'effects',
    box: 'effects', spr: 'effects', robj: 'objects', fmv: 'events', hold: 'actors', free: 'actors'};

  function shotsOf(frames, cam) {
    // a cut: a 0x3B set, a camera mode / HMD object / fixed view change, or a jump of more than 400 units in a frame
    const cuts = new Set([0]);
    for (const r of cam) if (r[1] === 'set' && r[0] > 0) cuts.add(r[0]);
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1], b = frames[i];
      if (a[9] !== b[9] || a[10] !== b[10] || JSON.stringify(a[13]) !== JSON.stringify(b[13]) ||
          Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) > 400) cuts.add(i);
    }
    const at = [...cuts].sort((a, b) => a - b);
    return at.map((s, i) => ({id: 'shot' + (i + 1), name: 'Shot ' + (i + 1), start: s, end: i + 1 < at.length ? at[i + 1] : frames.length}));
  }

  function cutFromScene(c, src = {}) {
    const L = c.frames.length, rm = src.rm || null;
    const doc = {
      v: 1, id: src.id || `${src.stage}_${src.room}_e${c.entry}`, title: src.title || `Room ${src.stage}/${src.room} entry ${c.entry}`,
      length: L, source: {file: src.file || null, stage: src.stage, room: src.room, entry: c.entry, pc: c.pc},
      // scene facts the game decides, kept as they are (the editor shows them)
      game: {start: c.start, from_player: c.from_player, group: c.group, assumes: c.assumes, waits: c.waits, other: c.other},
      shots: shotsOf(c.frames, c.cam),
      cameras: [{id: 'cam0', name: 'Game camera', kind: 'script', keys: camKeys(c.cam),
        curves: Object.fromEntries(FIELDS.map((n, i) => [n, curveKeys(c.frames.map(r => r[5 + i]))]))}],
      actors: [], audio: [], subtitles: [], effects: [], objects: [], events: [],
    };
    const actor = id => {
      let a = doc.actors.find(x => x.spawn === id);
      if (!a) {
        const sp = rm && (rm.spawns || []).find(s => s.id === id);
        doc.actors.push(a = {id: 'a' + id, spawn: id, model: sp ? sp.model : null, keys: [], wakes: [], hold: []});
      }
      return a;
    };
    c.actors.forEach((r, o) => actor(r[1]).keys.push({f: r[0], pos: r.slice(2, 5), yaw: r[5], clip: r[6], show: r[7], once: r[8], o}));
    c.wakes.forEach((r, o) => actor(r[1]).wakes.push({f: r[0], on: r[2], o}));
    c.fx.forEach((r, o) => doc.effects.push({f: r[0], kind: 'particles', pos: r.slice(1, 4), o, from: 'fx'}));
    c.doors.forEach((r, o) => doc.events.push({f: r[0], kind: 'door', op: r[1], rec: r[2], o, from: 'doors'}));
    c.snd.forEach((r, o) => {
      const f = r[0], k = r[1], a = r.slice(2), it = {f, kind: k, a, o, from: 'snd'};
      if (k === 'cap') Object.assign(it, {msg: a[0], x: a[1], y: a[2], n: a[3], f1: f + a[3] + 1,
        text: a.length > 8 ? a[8] : rm && rm.texts ? rm.texts[a[0]] : undefined},
        a.length > 4 && !(a[4] === 0 && a[5] === a[3]) ? {pg: a.slice(4, 6)} : {}, a.length > 6 && (a[6] || a[7]) ? {at: a.slice(6, 8)} : {},
        a.length > 8 ? {txt: a[8]} : {});
      if (k === 'hold' || k === 'free') { actor(a[0]).hold.push({f, on: k === 'hold' ? 1 : 0, o}); return; }
      doc[SND[k] || 'events'].push(it);
    });
    return doc;
  }

  // A caption's row: [f, 'cap', msg, x, y, n] as the game has it; an editor split adds the paging clock pg [run, length]
  // (cutSplit), a moved caption its placement at [dx, dy] in 320x240 pixels from where the EU game puts it (gvmmsg.js
  // msgSub), after a pg ([0, n] = the caption's own clock when it has none), and an edited caption its own text `txt`
  // after both ([0, 0] = not moved). The game's rows never carry any of them. Reading a row back, pg [0, n] and at
  // [0, 0] are those fillers, not values.
  function capRow(it) {
    const tx = typeof it.txt === 'string' ? it.txt : null;
    const at = it.at && (it.at[0] || it.at[1]) ? it.at.slice(0, 2) : tx !== null ? [0, 0] : null;
    return [it.f, 'cap', it.msg, it.x, it.y, it.n, ...(it.pg || (at ? [0, it.n] : [])), ...(at || []), ...(tx !== null ? [tx] : [])];
  }
  // retime a caption: shown from f for n + 1 frames (op 0x42's count), its fields kept in step
  function capSet(it, f, n) {
    it.f = Math.max(0, Math.round(f)); it.n = Math.max(0, Math.round(n)); it.f1 = it.f + it.n + 1;
    it.a = capRow(it).slice(2);
    return it;
  }
  function cutToScene(doc) {
    const L = doc.length, cam = doc.cameras[0], g = doc.game;
    const rows = camRows(cam.keys);
    const pose = camReplay({frames: {length: L}, cam: rows}, g.start);
    const frames = [];
    for (let f = 0; f < L; f++) frames.push([...pose[f], ...FIELDS.map(n => curveAt(cam.curves[n], f))]);
    const ord = (a, b) => a.f - b.f || (a.o ?? Infinity) - (b.o ?? Infinity);
    const acts = [], wakes = [], snd = [];
    for (const a of doc.actors) {
      // a remake's scaled actor (key.scale, CUTSCENE_EDITOR.md section 14) carries its scale on every row, so a key back at
      // 1 undoes the one before; an actor that is never scaled keeps the game's 9-field rows
      // key.tilt [x, z] (the same, 4096 = 360) rides after the scale as fields 11 and 12
      // key.pose {coordinate: [rx, ry, rz]} (per-coordinate turns, events.js poseAddAll) rides as field 13 after the tilt
      // key.cframe (the clip restarts at that frame) rides as field 14; it is never copied to a new or split key, which
      // must go on with the running clip
      const cfr = a.keys.some(k => typeof k.cframe === 'number');
      const ps = cfr || a.keys.some(k => k.pose && Object.keys(k.pose).length);
      const tl = ps || a.keys.some(k => k.tilt && (k.tilt[0] || k.tilt[1])), sc = tl || a.keys.some(k => k.scale !== undefined && k.scale !== 1);
      for (const k of a.keys) acts.push({f: k.f, o: k.o, r: [k.f, a.spawn, ...k.pos, k.yaw, k.clip, k.show, k.once, ...(sc ? [k.scale ?? 1] : []),
        ...(tl ? (k.tilt || [0, 0]).slice(0, 2) : []), ...(ps ? [k.pose || null] : []), ...(cfr ? [k.cframe ?? null] : [])]});
      for (const k of a.wakes) wakes.push({f: k.f, o: k.o, r: [k.f, a.spawn, k.on]});
      for (const k of a.hold) snd.push({f: k.f, o: k.o, r: [k.f, k.on ? 'hold' : 'free', a.spawn]});
    }
    const fx = [], doors = [];
    for (const list of [doc.audio, doc.subtitles, doc.effects, doc.objects, doc.events]) {
      for (const it of list) {
        if (it.from === 'fx' || it.kind === 'particles') fx.push({f: it.f, o: it.o, r: [it.f, ...it.pos]});
        else if (it.from === 'doors' || it.kind === 'door') doors.push({f: it.f, o: it.o, r: [it.f, it.op, it.rec]});
        else if (it.kind === 'cap') snd.push({f: it.f, o: it.o, r: capRow(it)});
        else snd.push({f: it.f, o: it.o, r: [it.f, it.kind, ...it.a]});
      }
    }
    const out = l => l.sort(ord).map(x => x.r);
    return {entry: doc.source.entry, pc: doc.source.pc, frames, other: g.other, from_player: g.from_player, actors: out(acts),
      group: g.group, fx: out(fx), snd: out(snd), doors: out(doors), assumes: g.assumes, waits: g.waits, wakes: out(wakes),
      start: g.start, cam: rows, faceTrack: doc.faces && doc.faces.length ? doc.faces : null};
  }

  // ---------------------------------------------------------------- editing (cutedit.js; tools/cut_splitcheck.js)
  // A split at frame f is lossless: the scene plays the same until one half is changed.
  //   camera move (a stepped op): two keys, the second the same op with its count lowered by the frames already run
  //   actor key: a copy at f with the same place and clip (actorSet keeps a running clip, events.js)
  //   caption: two captions of the same message. A caption longer than two lines turns its pages over its length
  //     (8008B520), so the halves carry the paging clock of the caption they came from: pg [frames already run,
  //     length] as two extra row values, which the viewer reads and the game's rows never have. In the game's form
  //     (phase 7) such a half is a new message holding the pages it shows.
  //   screen box 0x4C / still 0x4D: the second starts at the level / place the first reached
  //   shot: two shots (a marker; the camera is unchanged until a key is added)
  // Not splittable in the game's form: a voice line (0x63 starts its XA track at the beginning), an FMV (0x24).
  const LISTS = ['audio', 'subtitles', 'effects', 'objects', 'events'];
  const listOf = (doc, it) => LISTS.map(n => doc[n]).find(l => l.includes(it));
  const capPages = t => t == null ? 1 : Math.ceil(String(t).split('\n').length / 2);
  // the page a caption row shows on frame f (8008B520: page (n - left) / (n / pages) as the countdown runs)
  function capPage(r, f, P) {
    const pn = r.length > 6 ? r[7] : r[5], el = (r.length > 6 ? r[6] : 0) + f - r[0];
    const left = Math.max(pn - el, 0), per = Math.max(1, Math.trunc(pn / P));
    return Math.min(P - 1, Math.trunc((pn - left) / per));
  }
  function renumber(doc) {
    doc.shots.forEach((s, i) => { s.id = 'shot' + (i + 1); if (/^Shot( \d+)?$/.test(s.name)) s.name = 'Shot ' + (i + 1); });
  }
  // s: {type: 'shot', i} | {type: 'camkey', key} | {type: 'akey', key} | {type: 'item', key}, keys being objects of doc.
  // Returns a label, null (s is not under frame f) or {err}.
  function cutSplit(doc, s, f) {
    if (s.type === 'shot') {
      const sh = doc.shots[s.i];
      if (!sh || !(f > sh.start && f < sh.end)) return null;
      doc.shots.splice(s.i + 1, 0, {id: '', name: 'Shot', start: f, end: sh.end}); sh.end = f; renumber(doc);
      return 'shot';
    }
    if (s.type === 'camkey') {
      const keys = doc.cameras[0].keys, k = s.key, i = f - k.f, ci = CNT[k.kind];
      if (!keys.includes(k) || !(i > 0 && i < k.cnt)) return null;
      const a = k.a.slice(); if (ci !== undefined) a[ci - 2] -= i;
      keys.splice(keys.indexOf(k) + 1, 0, {f, kind: k.kind, a, cnt: k.cnt - i}); k.cnt = i;
      return 'camera ' + (KIND_NAME[k.kind] || k.kind);
    }
    if (s.type === 'akey') {
      const A = doc.actors.find(x => x.keys.includes(s.key)), k = s.key;
      if (!A) return null;
      const nx = A.keys[A.keys.indexOf(k) + 1], end = nx ? nx.f : doc.length;
      if (!(f > k.f && f < end)) return null;
      A.keys.splice(A.keys.indexOf(k) + 1, 0, {f, pos: k.pos.slice(), yaw: k.yaw, clip: k.clip, show: k.show, once: k.once, ...(k.scale !== undefined ? {scale: k.scale} : {}), ...(k.tilt ? {tilt: k.tilt.slice()} : {}), ...(k.pose ? {pose: JSON.parse(JSON.stringify(k.pose))} : {})});
      return `${A.id} clip ${k.clip}`;
    }
    if (s.type !== 'item') return null;
    const it = s.key, L = listOf(doc, it);
    if (!L) return null;
    const at = L.indexOf(it) + 1;
    if (it.kind === 'cap') {
      if (!(f > it.f && f < it.f1)) return null;
      const n1 = f - it.f - 1, n2 = it.f1 - f - 1, pg = it.pg || [0, it.n];
      const two = {f, kind: 'cap', a: [], msg: it.msg, x: it.x, y: it.y, n: n2, f1: it.f1, text: it.text, ...(it.at ? {at: it.at.slice()} : {}),
        ...(typeof it.txt === 'string' ? {txt: it.txt} : {})};
      it.n = n1; it.f1 = f;
      if (capPages(it.text) > 1 || it.pg) { it.pg = pg.slice(); two.pg = [pg[0] + f - it.f, pg[1]]; }
      it.a = capRow(it).slice(2); two.a = capRow(two).slice(2);
      L.splice(at, 0, two);
      return 'subtitle';
    }
    if (it.kind === 'box') {
      const n = Math.max(1, it.a[3]), k = f - it.f;
      if (!(k > 0 && k < n)) return null;
      L.splice(at, 0, {f, kind: 'box', a: [it.a[0], Math.min(255, Math.max(0, it.a[1] + k * it.a[2])), it.a[2], n - k]});
      it.a = it.a.slice(); it.a[3] = k;
      return 'screen box';
    }
    if (it.kind === 'spr') {
      const n = Math.max(1, it.a[9]), k = f - it.f;
      if (!(k > 0 && k < n)) return null;
      const a = it.a.slice(); a[2] += k * a[7]; a[3] += k * a[8]; a[9] = n - k;
      L.splice(at, 0, {f, kind: 'spr', a}); it.a = it.a.slice(); it.a[9] = k;
      return 'still';
    }
    if (it.kind === 'xa' && f > it.f && f < it.f + Math.ceil(it.a[2] / 2)) return {err: 'a voice line cannot be split: op 0x63 starts its XA track at the beginning (trim and new audio come with sound import, phase 3)'};
    if (it.kind === 'fmv' && f > it.f && f < it.f + it.a[1]) return {err: 'an FMV cannot be split: op 0x24 plays the whole movie'};
    return null;
  }
  // every element of doc as a selection (Shift+K splits all of them that span the playhead)
  function cutElements(doc) {
    const out = [];
    doc.shots.forEach((s, i) => out.push({type: 'shot', i}));
    doc.cameras[0].keys.forEach(k => out.push({type: 'camkey', key: k}));
    doc.actors.forEach(A => A.keys.forEach(k => out.push({type: 'akey', id: A.id, key: k})));
    [doc.audio, doc.subtitles, doc.effects, doc.events].forEach(l => l.forEach(it => out.push({type: 'item', key: it})));
    return out;
  }
  // delete the selections; a deleted shot merges into its neighbour (a scene keeps one). Returns the labels done.
  function cutDelete(doc, sels) {
    const done = [];
    for (const q of sels.slice().sort((a, b) => (b.i || 0) - (a.i || 0))) {
      if (q.type === 'shot') {
        const sh = doc.shots[q.i]; if (!sh || doc.shots.length < 2) continue;
        if (q.i > 0) doc.shots[q.i - 1].end = sh.end; else doc.shots[1].start = sh.start;
        doc.shots.splice(q.i, 1); renumber(doc); done.push('shot (merged)');
      } else if (q.type === 'camkey') {
        const K = doc.cameras[0].keys; if (K.includes(q.key)) { K.splice(K.indexOf(q.key), 1); done.push('camera key'); }
      } else if (q.type === 'akey' || q.type === 'wake') {
        for (const A of doc.actors) for (const n of ['keys', 'wakes', 'hold']) if (A[n].includes(q.key)) {
          A[n].splice(A[n].indexOf(q.key), 1); done.push(A.id + (q.type === 'akey' ? ' key' : ' wake'));
        }
      } else if (q.type === 'actor') {
        const A = doc.actors.find(x => x.id === q.id); if (A) { A.keys = []; A.wakes = []; A.hold = []; done.push(A.id + ' (all keys)'); }
      } else if (q.type === 'item') {
        const L = listOf(doc, q.key); if (L) { L.splice(L.indexOf(q.key), 1); done.push(q.key.kind); }
      }
    }
    return done;
  }

  // ---------------------------------------------------------------- authoring (remakes, CUTSCENE_EDITOR.md section 13)
  // The script camera (camPose, events.js): eye = body + Ry(head), looking along Ry(Rx(0, 500, -3000)), so the line of
  // sight sits atan(500 / 3000) = 9.46 degrees below the pitch the ops set. camSetArgs turns a wanted eye and direction
  // (game space) into a 0x3B set's args [body x, y, z, look x, y, z]: the body under the eye by the head offset, and a
  // look point 8192 units out that gives (camReplay look) the pitch / yaw putting the line of sight on dir.
  const TILT = Math.atan2(500, 3000);
  function camSetArgs(eye, dir, head = [0, 0, 0]) {
    const a = Math.atan2(dir[0], dir[2]) + Math.PI;                     // yaw: forward is (-sin a, -cos a)
    const b = Math.atan2(dir[1], Math.hypot(dir[0], dir[2])) - TILT;    // pitch of the ops
    const ca = Math.cos(a), sa = Math.sin(a);
    const body = [eye[0] - (ca * head[0] + sa * head[2]), eye[1] - head[1], eye[2] - (-sa * head[0] + ca * head[2])].map(Math.round);
    const D = 8192;
    return [...body, Math.round(body[0] - sa * Math.cos(b) * D), Math.round(body[1] + Math.sin(b) * D), Math.round(body[2] - ca * Math.cos(b) * D)];
  }
  // A camera key at frame f framing p (camSetArgs). A cut (0x3B set) when cut is true or no key runs before f; else a
  // move (op 0x3E: position straight, look turned, both spread over n frames) that starts where the previous key's run
  // ends and arrives at f. A key already on f is replaced. Keys stay in frame order (camReplay reads its rows in order).
  function cutKeyCamera(doc, f, p, cut) {
    const K = doc.cameras[0].keys, prev = K.filter(k => k.f < f).pop();
    if (prev && prev.f + prev.cnt > f + 1) return {err: `the ${KIND_NAME[prev.kind]} key at frame ${prev.f} runs until frame ${prev.f + prev.cnt - 1}: split it (K) or key after it`};
    let k;
    if (cut || !prev || prev.f + prev.cnt > f) k = {f, kind: 'set', a: p.slice(), cnt: 1};
    else { const s = prev.f + prev.cnt, n = f - s + 1; k = {f: s, kind: 'mv', a: [0x3E, ...p, n], cnt: n}; }
    for (let i = K.length - 1; i >= 0; i--) if (K[i].f >= k.f && K[i].f <= f) K.splice(i, 1);
    const at = K.findIndex(x => x.f > k.f);
    K.splice(at < 0 ? K.length : at, 0, k);
    return k.kind === 'set' ? `camera cut at ${f}` : `camera move ${k.f}-${f} (${k.cnt} frames)`;
  }
  // an actor the room's spawn group does not load (doc.cast; the viewer spawns it), shown from frame f at pos
  function cutAddActor(doc, model, behaviour, f, pos, yaw = 0, clip = 0) {
    const used = new Set([...doc.actors.map(a => a.spawn), ...(doc.cast || []).map(c => c.spawn)]);
    let spawn = 1000; while (used.has(spawn)) spawn++;
    (doc.cast = doc.cast || []).push({spawn, model, behaviour});
    const A = {id: 'c' + spawn, spawn, model, keys: [{f, pos: pos.slice(), yaw, clip, show: 1, once: 0}], wakes: [], hold: []};
    doc.actors.push(A);
    return A;
  }
  // a key at f carrying the actor's state there (the last key before it), or the key already on f
  function cutActorKey(doc, id, f, spawnState) {
    let A = doc.actors.find(x => x.id === id || x.spawn === id);
    if (!A) { if (!spawnState) return null; doc.actors.push(A = {id: 'a' + spawnState.spawn, spawn: spawnState.spawn, model: spawnState.model, keys: [], wakes: [], hold: []}); }
    const on = A.keys.find(k => k.f === f);
    if (on) return on;
    const prev = A.keys.filter(k => k.f < f).pop() || spawnState || A.keys[0];
    if (!prev) return null;
    const k = {f, pos: prev.pos.slice(), yaw: prev.yaw, clip: prev.clip, show: prev.show ?? 1, once: prev.once ?? 0};
    if (prev.scale !== undefined) k.scale = prev.scale;
    if (prev.tilt) k.tilt = prev.tilt.slice();
    if (prev.pose) k.pose = JSON.parse(JSON.stringify(prev.pose));
    const at = A.keys.findIndex(x => x.f > f);
    A.keys.splice(at < 0 ? A.keys.length : at, 0, k);
    return k;
  }
  // A remake of movie `mov` (MOV_n): the room, spawn group and head offset of the scene c that plays it, its length in
  // frames, no keys but one camera cut at frame 0 (p0, camSetArgs), and the movie's own cuts (frames) as shot markers.
  function cutRemake(c, src, mov, len, cuts, p0, head) {
    const at = [0, ...cuts.filter(f => f > 0 && f < len)];
    const marks = [...new Set(at)].sort((a, b) => a - b);
    const k0 = v => [[0, v]];
    return {
      v: 1, id: `${mov}_remake`, title: `${mov} remake`, length: len,
      source: {file: src.file || null, stage: src.stage, room: src.room, entry: c.entry, pc: c.pc},
      remake: {mov, at: src.at || 0, made: src.made || null},
      game: {start: c.start, from_player: 0, group: c.group, assumes: [], waits: [], other: []},
      shots: marks.map((s, i) => ({id: 'shot' + (i + 1), name: 'Shot ' + (i + 1), start: s, end: i + 1 < marks.length ? marks[i + 1] : len})),
      cameras: [{id: 'cam0', name: 'Remake camera', kind: 'script', keys: [{f: 0, kind: 'set', a: p0.slice(), cnt: 1}],
        curves: {hx: k0(head[0]), hy: k0(head[1]), hz: k0(head[2]), fade: k0(0), mode: k0(1), obj: k0(0), t46: k0(0), lbox: k0(0), fix: k0(0)}}],
      actors: [], cast: [], hide: [], audio: [], subtitles: [], effects: [], objects: [], events: [],
      ref: {name: mov, off: 0},
    };
  }

  const api = {cutFromScene, cutToScene, camKeys, camRows, curveKeys, curveAt, KIND_NAME, FIELDS, CAM_CNT: CNT,
    cutSplit, cutDelete, cutElements, capPage, capPages, capRow, capSet, camSetArgs, cutKeyCamera, cutAddActor, cutActorKey, cutRemake};
  if (typeof module !== 'undefined') module.exports = api; else Object.assign(G, api);
})(typeof window !== 'undefined' ? window : globalThis);
