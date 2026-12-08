// Game mode's message box in English: the Japanese game decides WHAT shows and WHEN (its slot table, reported by the
// worker's msgState), and this draws the European game's text for it with the European font, laid out the way the
// EU drawer does it (EU TEST.BIN 0x8007D038.., the counterpart of JP 8007D724):
//   glyph      GsSPRITE 8x14 at (160 + x + col, 120 + y + row), u = (code % 18) * 8, v = (code / 18) * 14, advance 8
//   0x0000     a space (advance 8)
//   0xFCxx     palette row xx (CLUT y 0x1E3 + xx): 0xFC01 = the highlighted item name, 0xFC00 back to normal
//   0xFBxx     typewriter: one more glyph every xx + 1 frames (none = the whole page at once)
//   0xFFFE     new line while under the slot's line limit (+0xA); a limit under 3 pushes the lines above up 14 px,
//              otherwise the next line goes 14 px lower; past the limit the text runs on on the same line
//   0xFF00     page break (the worker counts the pages already passed), 0xFE00 end, other 0xFExx/0xFDxx/0xFF01 = waits
// Composites are built as the EU composers build them: pickup (0x80087268) = "You've obtained" 0xFFFE 0xFC01 name '.'
// 0xFC00, box x = -56, or -(len / 2) * 8 for a name of 15+ glyphs; used key (0x80087EF8) = "You've used the" ... the
// same, 16+ glyphs. Font: models/font_eu.png (font_eu.py: EU EV_OBJ.DAT 0x75A800, six palette rows of 224 lines).
'use strict';

// Viewer option "Messages" (index.html #msgLang, localStorage msgLang): jp = the game's own Japanese box (the glyph
// sprites 8007D724 wrote, drawn from the game's VRAM: worker msgJP), eu = the EU disc's English (msg_eu.json), en = our
// English translated from the Japanese (msg_en.json, the same layout as msg_eu.json, made by node tools/msg_en.js; EU text
// stands in for anything it lacks). Both English choices are NOT THE GAME. The cutscene editor keeps MSG.data (EU).
const MSG = {font: null, data: null, en: null, key: '', t0: 0, jpV: null, jpAsk: 0,
  get lang() { try { const v = localStorage.getItem('msgLang'); return v === 'jp' || v === 'eu' ? v : 'en'; } catch (e) { return 'en'; } }};
function msgLoad() {
  if (MSG.font !== null) return;
  MSG.font = false;
  const im = new Image(); im.onload = () => { MSG.font = im; }; im.src = 'models/font_eu.png?v=1791050001';
  fetch('models/msg_eu.json?v=1792710000').then(r => r.ok ? r.json() : null).then(d => { MSG.data = d; }).catch(() => {});
  fetch('models/msg_en.json?v=' + Date.now()).then(r => r.ok ? r.json() : null).then(d => { MSG.en = d; }).catch(() => {});
}
// the text for the game-mode box and subtitles in the chosen English: ours per message where we have it, else the EU
function msgSrc() {
  const D = MSG.data, E = MSG.en;
  if (!D) return E;                      // no EU disc (the standalone app without it): ours alone
  if (MSG.lang !== 'en' || !E) return D;
  return {rooms: new Proxy(D.rooms, {get: (t, k) => {
            const a = t[k], b = E.rooms && E.rooms[k]; if (!b) return a; if (!a) return b;
            return a.map((v, i) => b[i] || v).concat(b.slice(a.length));
          }}),
          items: Object.assign({}, D.items, E.items || {}), obtained: E.obtained || D.obtained, used: E.used || D.used,
          fixed: Object.assign({}, D.fixed, E.fixed || {}), descs: E.descs || D.descs, closed: D.closed};
}

const MSG_DOC_ITEM = [65, 64, 66, 72, 67, 70, 75, 68, 69, 71, 73, 74, 76];   // reader doc 1..13 -> its item (msg items)
function msgCodes(s, stage, room, D = MSG.data) {
  const comp = (pre, id, lim) => {
    const name = D.items[id] || [];
    return {codes: pre.concat([0xFFFE, 0xFC01], name, [0x79, 0xFC00]), x: name.length < lim ? -56 : -(name.length >> 1) * 8};
  };
  if (s.item !== undefined) return comp(D.obtained, s.item, 15);
  if (s.used !== undefined) return comp(D.used, s.used, 16);
  if (s.fixed) return {codes: D.fixed[s.fixed] || []};
  if (s.desc !== undefined) return msgDesc(D, s.desc);
  // the reader's closing box, as the EU reader (STAGPROG entry 20, 0x800C5F88..) builds it: "You closed the" 0xFFFE
  // 0xFC01 title (0xFFFE dropped, up to 42 glyphs) '.' 0xFC00, x = -4 * min(title length, 14), y 48, a 4-line slot.
  // The title: ours (msg_en items, the document's item) for English from the JP, else the EU reader's own.
  if (s.closed !== undefined) {
    const C = MSG.data && MSG.data.closed; if (!C) return null;
    const k = s.closed - 1, it = MSG_DOC_ITEM[k];
    const own = D !== MSG.data && D.items && D.items[it], t = (own || C.titles[k] || []).filter(c => c !== 0xFFFE).slice(0, 42);
    return {codes: C.prefix.concat([0xFFFE, 0xFC01], t, [0x79, 0xFC00]), x: -4 * Math.min(t.length, 14), y: 48, lines: 4};
  }
  // the File binder's name box (worker ftitle = doc 1..13): the JP game shows the title in brackets in slot 0 (x -56,
  // y 42); here the title in quotes (0x78 .. 0x19), ours for English from the JP, else the EU reader's own; longer than
  // 18 glyphs (the box's width) it breaks at the last space that fits.
  if (s.ftitle !== undefined) {
    const C = MSG.data && MSG.data.closed, k = s.ftitle - 1, it = MSG_DOC_ITEM[k];
    const own = D !== MSG.data && D.items && D.items[it], t = (own || (C && C.titles[k]) || []).filter(c => c !== 0xFFFE);
    if (!t.length) return null;
    const q = [120, ...t, 25]; let b = -1;
    if (q.length > 18) for (let i = 1; i <= 18 && i < q.length; i++) if (q[i] === 0) b = i;
    return {codes: b > 0 ? q.slice(0, b).concat([0xFFFE], q.slice(b + 1)) : q, lines: 3};
  }
  if (s.room !== undefined) {
    const c = (D.rooms[stage + '_' + room] || [])[s.room];
    if (!c) return null;
    let p = 0, a = 0;                                           // the page the game is on
    for (let i = 0; i < c.length && p < s.page; i++) if (c[i] === 0xFF00) { p++; a = i + 1; }
    let b = c.indexOf(0xFF00, a); if (b < 0) b = c.length;
    return {codes: c.slice(a, b)};
  }
  return null;
}

// The item menu's Check (worker msgState desc = BIGTIM.BIN record): the JP game shows one page of at most four lines in
// slot 0 (x -56, y 42). Ours fits that as written. Eight EU records need five lines: seven page (0xFF00 0xFFFE after
// three or four lines), record 6 (the 6-inch M19) runs five lines in one. Re-wrapping to 25 glyphs (the box's 200 px)
// still left five lines in all of them, so they show the disc's own pages, four lines at most, 4 s each in turn (NOT
// THE GAME: the JP Check has no second page to turn to).
function msgDesc(D, i) {
  const c = D.descs && D.descs[i]; if (!c) return null;
  const pages = [];
  for (const p of c.join(',').split(String(0xFF00))) {          // the disc's pages, the break's own 0xFFFE and a line's
    const L = [[]];                                             // leading space dropped, then four lines a page at most
    for (const v of p.split(',').filter(v => v !== '').map(Number)) {
      if (v === 0xFFFE) L.push([]); else if (v || L[L.length - 1].length) L[L.length - 1].push(v);
    }
    while (L.length && !L[0].length) L.shift();
    for (let k = 0; k < L.length; k += 4) pages.push([].concat(...L.slice(k, k + 4).map((l, j) => j ? [0xFFFE, ...l] : l)));
  }
  return {codes: pages[pages.length > 1 ? Math.floor(performance.now() / 4000) % pages.length : 0] || [], lines: 3};
}
// glyph placements [{code, pal, x, y}] for one slot, up to `shown` glyphs
function msgLayout(codes, x0, y0, lines, shown) {
  const out = [];
  let pal = 0, cx = 0, cy = 0, line = 0, speed = -1, n = 0;
  for (const c of codes) {
    if (c === 0xFE00) break;
    if (c === 0xFFFE) {
      if (line < lines && out.length) {
        line++; cx = 0;
        if (lines < 3) for (const g of out) g.y -= 14; else cy += 14;
      }
      continue;
    }
    if ((c & 0xFF00) === 0xFC00) { pal = c & 0xFF; continue; }
    if ((c & 0xFF00) === 0xFB00) { speed = c & 0xFF; continue; }
    if (c >= 0xFD00) continue;
    if (c === 0) { cx += 8; continue; }
    if (n >= shown(speed)) break;
    out.push({code: c, pal, x: 160 + x0 + cx, y: 120 + y0 + cy}); n++; cx += 8;
  }
  return out;
}

// NOT THE GAME (BUGS 6): game mode shows the user's retimed subtitles - the cutscene editor's saved copies
// cutscenes/remake/<s>_<r>_e<n>_edit.cut.json (CUTSCENE_EDITOR.md section 17) - in place of the game's own, in English.
// The worker runs the retail script, so the scene's frame is taken from the sound (user 2026-10-19: "my recommendation
// would be matching to the sound"): a voice start (worker scn: op 0x63 track / channel at its script pass) that one of the
// room's edit copies plays at frame fx fixes frame = fx - 1 + (pass - its pass) (the bake puts captions 7 passes and
// voice starts 8 passes after the thread starts; tools/vm/bugs06/sceneclock.js); a movie of the copy (events 'fmv',
// [n, frames at 30]) gives frame = its f + movie time x 30 while it plays (drawn over it, msgEditMovie) and its f +
// frames after it. Past the copy's length, in another room or with no anchor yet, the game's own subtitle shows.
// Option gvmEditSubs, on by default.
const MED = {list: null, room: "", docs: [], at: null, ent: []};
const MED_F0 = 6, MED_LIVE = 10;
const msgEditOn = () => typeof gvmOpt !== 'function' || gvmOpt('gvmEditSubs', true);
function msgEditRoom(st, rm) {
  const k = st + '/' + rm;
  if (MED.room === k) return;
  MED.room = k; MED.docs = []; MED.at = null; MED.ent = [];
  if (!MED.list) MED.list = fetch('cutscenes/remake/INDEX.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : []).catch(() => []);
  MED.list.then(L => Promise.all(L.filter(r => /_edit$/.test(r.id) && r.stage === st && r.room === rm)
    .map(r => fetch(`cutscenes/remake/${r.id}.cut.json?v=${r.mtime || 0}`).then(x => x.json()))))
    .then(D => { if (MED.room === k) MED.docs = D; }).catch(() => {});
}
// every worker frame on arrival (gamevm.js gvmFrame): the room, the voice anchors, a pending after-movie anchor's pass
function msgEditFrame(m) {
  if (!m || !m.scn) return;
  msgEditRoom(m.stage, m.room);
  const [pass, xa] = m.scn;
  // a new worker (a save loaded, the level select) counts passes from 0 again: an anchor from the last one would replay
  // its lines in the same room (2026-11-29, found with the revisit test)
  if (MED.lp !== undefined && pass < MED.lp) { MED.at = null; MED.ent = []; }
  MED.lp = pass;
  if (MED.at && MED.at.P === null) MED.at.P = pass;
  // the scene's start (gvmworker.js sce[2]: the pass its entry was started, 8008DB3C): a copy of that entry is at frame
  // MED_F0 there (thread live one pass later = bake frame 7: the voice / caption rule above), so a scene with no voice
  // yet, and the edited cameras (msgEditCam), have a clock from its first frame; a voice start re-anchors it
  const se = m.sce;
  // a skipped scene (Start / Select: engine.js 8008D7E8 jumps each waiting thread to its 0x5A, sce[3] counts those jumps):
  // the copy's clock stops with it, so its lines end where the game's own do (user 2026-11-24, 7/3 "skipped with Enter but
  // the subtitles kept going"). A later entry or voice start anchors a new clock as usual.
  if (se && se[3] !== undefined) { if (MED.sk !== undefined && se[3] !== MED.sk) MED.at = null; MED.sk = se[3]; }
  // A start only anchors once its thread has lived MED_LIVE (10) passes (user 2026-11-29: "After they have played, if the
  // player goes to another room and comes back, the subtitles start playing again"): a revisit or a door load starts the
  // scene's entry again and the thread leaves through the revisit branch 2-3 passes later (tools/vm/bugs06/revisit_all.js,
  // every copy). sce[4] = start pass per thread, sce[5] = the starts since the last frame, [entry, pass, thread]
  // (gvmworker.js scThreads); every start is pending on its own, since a scene starts child entries a few passes in
  // (10/4 e1: entries 2-4 at pass 6). The clock is still counted from the start pass, so a confirmed scene has the
  // same frames as before.
  if (se && se[4] && Array.isArray(se[5])) {
    for (const [e, P, t] of se[5]) if (t >= 0) MED.ent.push({e, P, t});
    MED.ent = MED.ent.filter(E => {
      if (se[4][E.t] !== E.P) return false;                           // its thread ended: the revisit branch
      if (pass - E.P < MED_LIVE || !MED.docs.length) return true;
      const d = MED.docs.find(x => x.source.entry === E.e);
      if (d) MED.at = {d, f: MED_F0, P: E.P};
      return false;
    });
  }
  for (const [P, t, c] of xa) for (const d of MED.docs) {
    const a = d.audio.find(q => q.kind === 'xa' && q.a[0] === t && q.a[1] === c);
    if (a) { MED.at = {d, f: a.f - 1, P}; break; }
  }
}
// a movie the game started (gamevm.js gvmMovie): the copy that plays movie n carries the clock through it
function msgEditMovie(n, v) {
  if (!msgEditOn()) return () => {};
  const hit = MED.docs.map(d => [d, (d.events || []).find(e => e.kind === 'fmv' && e.a[0] === n)]).find(q => q[1]);
  if (!hit) return () => {};
  const [d, e] = hit, cv = document.createElement('canvas'), g = cv.getContext('2d'); cv.width = 320; cv.height = 240;
  cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:62;object-fit:contain;image-rendering:pixelated;pointer-events:none';
  document.body.appendChild(cv);
  MED.at = {d, mov: v, f: e.f};
  let live = true, key = '';
  const tick = () => {
    if (!live) return;
    // the canvas is the movie's picture (MOV_1 is 320x192), which the game centres in its 240 lines: rows move up by half
    const H = v.videoWidth ? Math.round(320 * v.videoHeight / v.videoWidth) : 240;
    if (cv.height !== H) { cv.height = H; key = ''; }
    // the movie's own subtitle file has these lines too (gamevm.js fmvSubs sets fmvSubs): draw them once, from there
    const f = e.f + Math.floor(v.currentTime * 30), on = v.dataset.fmvSubs === '1' ? [] : d.subtitles.filter(c => f >= c.f && f < c.f1), k = on.map(c => d.subtitles.indexOf(c)) + ':' + !!MSG.font;
    if (k !== key) {
      key = k; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 320, H); g.translate(0, (H - 240) / 2);
      for (const c of on) msgCapDraw(g, d.source.stage, d.source.room, [c.f, 'cap'].concat(c.a), f);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return () => { live = false; cv.remove(); if (MED.at && MED.at.mov === v) MED.at = {d, f: e.f + e.a[1], P: null, m: [e.f, e.f + e.a[1]]}; };
}
// whether a copy of this room draws lines over movie n (gamevm.js fmvPick then plays the movie without burned-in text)
function msgEditMovieLines(n) {
  if (!msgEditOn()) return false;
  return MED.docs.some(d => (d.events || []).some(e => e.kind === 'fmv' && e.a[0] === n && (d.subtitles || []).some(c => c.f1 > e.f && c.f < e.f + e.a[1])));
}
// the edit copy's frame for frame B, or null
function msgEditAt(B) {
  const A = MED.at;
  if (!A || A.mov || A.P === null || !B || !B.scn || MED.room !== B.stage + '/' + B.room) return null;
  const f = A.f + B.scn[0] - A.P;
  return f >= 0 && f < A.d.length ? {d: A.d, f, m: A.m} : null;
}

// NOT THE GAME (option gvmEditCams, gamevm.js gvmEditCam): the edit copy's camera at frame B's scene frame, where the
// copy's camera differs from the game's: {fr, prev} bake-style frames [x, y, z, pitch, yaw, hx, hy, hz, fade, mode, obj,
// t46, lbox, fix] (cutdoc.js cutToScene), or null. Compared per frame with the room's bake (evData, the game's scene):
// position, angles, head, mode, HMD object and fixed view; fade and letterbox are not the camera.
const MCAM = new Map();
function msgEditCamOf(d) {
  if (MCAM.has(d)) return MCAM.get(d);
  let r = null;
  try {
    const rm = typeof evData !== 'undefined' && evData ? evData.rooms.find(x => x.stage === d.source.stage && x.room === d.source.room) : null;
    const c = rm && (rm.cutscenes || []).find(x => x.entry === d.source.entry && (d.source.pc === undefined || x.pc === d.source.pc));
    if (c && typeof cutToScene === 'function') {
      const F = cutToScene(d).frames, K = [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 13], diff = new Uint8Array(F.length);
      let n = 0;
      for (let f = 0; f < F.length; f++) { const a = F[f], b = c.frames[f]; if (!b || K.some(i => JSON.stringify(a[i]) !== JSON.stringify(b[i]))) { diff[f] = 1; n++; } }
      r = n ? {F, diff, n} : null;
    }
  } catch (e) { console.warn('edited camera', e); }
  if (r || (typeof evData !== 'undefined' && evData)) MCAM.set(d, r);   // no evData yet: try again next frame
  return r;
}
function msgEditCam(B) {
  const E = msgEditAt(B); if (!E) return null;
  const C = msgEditCamOf(E.d); if (!C || !C.diff[E.f]) return null;
  return {fr: C.F[E.f], prev: E.f > 0 && C.diff[E.f - 1] ? C.F[E.f - 1] : null};
}

// HD reader (NOT THE GAME, docSrc 'hd'): the worker finds which page of models/conffile_hd.bin the reader shows and
// where (gvmworker.js docHDInfo); this draws its text from conffile_hd_text.json at the display's own resolution, in the
// font the EU pages were set in (MS Mincho, identified 2026-10-20: tools/docs_en/fontcanon.py), on a fixed 8 px pitch
// like the pages: char k's ink centre at x0 + 8k + 5.5, baseline y. Light ink with the pages' dark rim. The font is the
// user's own installed copy, never shipped.
const DOCHD = {text: null, ask: 0};
function docHDDraw(B, r) {
  let c = document.getElementById('fpsDoc');
  const d = B && B.docHD, dpr = window.devicePixelRatio || 1;
  if (!d) { if (c) c.style.display = 'none'; return; }
  if (!DOCHD.text) {
    if (performance.now() - DOCHD.ask > 3000) { DOCHD.ask = performance.now(); fetch('models/conffile_hd_text.json?v=' + Date.now()).then(x => x.json()).then(j => DOCHD.text = j).catch(() => {}); }
    return;
  }
  const L = DOCHD.text[d.id]; if (!L) { if (c) c.style.display = 'none'; return; }
  if (!c) {
    c = document.createElement('canvas'); c.id = 'fpsDoc';
    c.style.cssText = 'position:absolute;pointer-events:none';
    document.getElementById('fpsHud').appendChild(c);
  }
  const k = r.height / 240, W = Math.round(320 * k * dpr), H = Math.round(r.height * dpr);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  c.style.display = ''; c.style.width = 320 * k + 'px'; c.style.height = r.height + 'px';
  c.style.left = r.left + (r.width - 320 * k) / 2 + 'px'; c.style.top = r.top + 'px';
  const x = c.getContext('2d'), s = k * dpr;                    // game pixel -> canvas pixel
  x.clearRect(0, 0, W, H);
  const em = 13.75 * d.sy * s, b = Math.round(Math.min(255, 255 * d.k));
  x.font = `${em}px "MS Mincho","ＭＳ 明朝",SimSun,serif`; x.textBaseline = 'alphabetic'; x.textAlign = 'center';
  // The pages' letter effect (CONFFILE page CLUT, measured 2026-10-21 on "Restaurant owner's diary"): index 1 = 0x1483,
  // a dark blue-grey slab about 2 px round the ink; 2/6 (0x18C6, 0x0842) a near-black shade right of and under the
  // strokes; ink 3..7 grey to white (0x35AD..0x7FFF). Scaled by the page's own brightness like the page.
  const sc = (r_, g_, b_) => `rgb(${Math.round(r_ * Math.min(1, d.k))},${Math.round(g_ * Math.min(1, d.k))},${Math.round(b_ * Math.min(1, d.k))})`;
  const g = s * d.sy, rim = sc(24, 32, 40), shade = sc(16, 16, 16);
  const ink = x.createLinearGradient(0, -em * 0.8, 0, em * 0.1);
  ink.addColorStop(0, `rgb(${b},${b},${b})`); ink.addColorStop(1, sc(208, 208, 208));
  x.lineJoin = 'miter'; x.miterLimit = 2;
  const atl = typeof minchoAtlas === 'function' && minchoAtlas();  // no MS Mincho here: its picture atlas (gvmmincho.js)
  for (const pass of [0, 1, 2]) for (const [x0, y0, t] of L) {
    for (let i = 0; i < t.length; i++) {
      const ch = t[i]; if (ch === ' ') continue;
      const px = (d.ox + (x0 + 8 * i + 5.5) * d.sx) * s, py = (d.oy + y0 * d.sy) * s;
      if (atl) minchoGlyph(x, ch, px + (pass === 1 ? 0.9 * g : 0), py + (pass === 1 ? 0.9 * g : 0), em,
        {layer: ['rim', 'shade', 'fill'][pass], style: [rim, shade, ink][pass], key: pass === 2 ? 'ink' + b + '/' + d.k : null, align: 'center'});
      else if (pass === 0) { x.strokeStyle = x.fillStyle = rim; x.lineWidth = 4.2 * g; x.strokeText(ch, px, py); x.fillText(ch, px, py); }
      else if (pass === 1) { x.fillStyle = shade; x.strokeStyle = shade; x.lineWidth = 0.8 * g; x.fillText(ch, px + 0.9 * g, py + 0.9 * g); x.strokeText(ch, px + 0.9 * g, py + 0.9 * g); }
      else if (pass === 2) { x.save(); x.translate(px, py); x.fillStyle = ink; x.fillText(ch, 0, 0); x.restore(); }
    }
  }
}
function gvmMsg() {
  msgLoad();
  let c = document.getElementById('fpsMsg');
  if (!c) {
    c = document.createElement('canvas'); c.id = 'fpsMsg'; c.width = 320; c.height = 240;
    c.style.cssText = 'position:absolute;image-rendering:pixelated;pointer-events:none';
    document.getElementById('fpsHud').appendChild(c);
  }
  // title 1 = the attract demo run unshown before the Capcom logo (gvmworker.js): its savestate stands in the Movie
  // Theater mid-message ("A well-used projector..."), which drew over the black start (user report 2026-10-22)
  const B = GVM.P || GVM.B, hide = B && B.title === 1, T = fps.on && B && !hide && B.text, S = fps.on && B && !hide && B.sub, x = c.getContext('2d');
  const key = T ? JSON.stringify([T.style, T.slots]) : '';
  if (key !== MSG.key) { MSG.key = key; MSG.t0 = B ? B.frames : 0; }
  x.clearRect(0, 0, 320, 240);
  const r = renderer.domElement.getBoundingClientRect(), k = r.height / 240;
  c.style.width = 320 * k + 'px'; c.style.height = r.height + 'px';
  c.style.left = r.left + (r.width - 320 * k) / 2 + 'px'; c.style.top = r.top + 'px';
  docHDDraw(fps.on && !hide && B, r);
  if (typeof menuHDDraw === 'function') menuHDDraw(fps.on && !hide && B, r);
  if (typeof mapHDDraw === 'function') mapHDDraw(fps.on && !hide && B, r);
  const lang = MSG.lang, D = msgSrc();
  if (lang === 'jp') {                                           // the game's own box and subtitles (worker msgJP / subJP)
    const G = [].concat(S && S.jp ? S.jp.g : [], T && T.jp ? T.jp.g : []);
    if (!G.length) return;
    if (!MSG.jpV) { if (performance.now() - MSG.jpAsk > 1000 && GVM.worker) { MSG.jpAsk = performance.now(); GVM.worker.postMessage({type: 'jpFont'}); } return; }
    msgJPDraw(x, G);
    return;
  }
  const E = msgEditOn() && MSG.font && msgEditAt(B);
  // NOT THE GAME (user 2026-11-30, B/19B: "so that Answer me! doesn't show second time"): a line that started inside the
  // movie (E.m, msgEditMovie) was shown over the movie; its tail past the movie's end is not drawn again over the room
  if (E) { for (const c of E.d.subtitles) if (E.f >= c.f && E.f < c.f1 && !(E.m && c.f >= E.m[0] && c.f < E.m[1])) msgCapDraw(x, B.stage, B.room, [c.f, 'cap'].concat(c.a), E.f); }
  else if (S && S.msg >= 0 && MSG.font && D) for (const g of msgSub(S, B.stage, B.room, D)) msgGlyph(x, g);
  if (!T || !MSG.font || !D) return;
  const age = B.frames - MSG.t0;
  for (const s of T.slots) {
    if (s.desc !== undefined && B.menuHD && B.menuHD.length) continue;   // the HD menu sets it (gvmmenu.js)
    const m = msgCodes(s, B.stage, B.room, D); if (!m) continue;
    const gl = msgLayout(m.codes, m.x !== undefined ? m.x : s.x, m.y !== undefined ? m.y : s.y, m.lines || s.lines, sp => sp < 0 ? 1e9 : Math.floor(age / (sp + 1)) + 1);
    for (const g of gl) msgGlyph(x, g);
  }
}
// The game's glyph sprites [x, y, w, h, tpage, u, v, CLUTx, CLUTy] (worker msgJP), drawn as the GPU draws a 4bpp
// GsSPRITE at rgb 128 (the texel as it is, colour 0 transparent) from MSG.jpV: VRAM x 320..447, y 256..511 (128 words a
// row), then the CLUT block x 368..383, y 480..511.
// The worker sends the font block only on the frame it changed, and the page may draw an older frame (GVM.P): gamevm.js
// hands every frame here as it arrives.
function msgJPFont(m) {
  const f = (m.text && m.text.jp && m.text.jp.font) || (m.sub && m.sub.jp && m.sub.jp.font);
  if (f) MSG.jpV = f;
}
function msgJPDraw(x, G) {
  const V = MSG.jpV, im = x.getImageData(0, 0, 320, 240), P = im.data, C0 = 128 * 256;
  for (const [sx, sy, w, h, tp, u0, v0, cx, cy] of G) {
    const bx = (tp & 15) * 64 - 320, by = (tp >> 4 & 1) * 256 - 256, cb = C0 + (cy - 480) * 16 + (cx - 368);
    if (bx < 0 || bx > 64 || cy < 480 || cy > 511) continue;
    for (let yy = 0; yy < (h || 14); yy++) for (let xx = 0; xx < (w || 14); xx++) {
      const X = 160 + sx + xx, Y = 120 + sy + yy; if (X < 0 || Y < 0 || X >= 320 || Y >= 240) continue;
      const u = (u0 + xx) & 255, v = (v0 + yy) & 255, row = by + v; if (row < 0 || row > 255) continue;
      const wd = V[row * 128 + bx + (u >> 2)], t = V[cb + ((wd >> ((u & 3) * 4)) & 15)];
      if (!t) continue;
      const o = (Y * 320 + X) * 4;
      P[o] = (t & 31) * 255 / 31; P[o + 1] = (t >> 5 & 31) * 255 / 31; P[o + 2] = (t >> 10 & 31) * 255 / 31; P[o + 3] = 255;
    }
  }
  x.putImageData(im, 0, 0);
}
function msgGlyph(x, g) {
  const row = g.code >= 0x120 ? g.code - 0x120 : g.code;          // codes past 0x120 live on the next page (+32 lines)
  x.drawImage(MSG.font, (row % 18) * 8, Math.floor(row / 18) * 14 + (g.code >= 0x120 ? 32 : 0) + g.pal * 224, 8, 14, g.x, g.y, 8, 14);
}

// The cutscene subtitle (worker subState) in English, as the EU opcode (EU 8008AED4) pages and places it: a page break
// at every second 0xFFFE, x = -4 * the longer line's glyph count (centred, spaces counted), y = 63 when a second line
// follows, else 77; the EU drawer (EU 8007E05C) puts 8x14 glyphs at (x + 8 col, y + 14 row), code 0 = a space.
// Open: the EU drawer as read draws only mode 2 (op 0x56) and returns on mode 1, the op every cutscene uses; shown for
// both here.
function msgSub(S, stage, room, D = MSG.data) {
  const c = S.codes || (D.rooms[stage + '_' + room] || [])[S.msg];
  if (!c) return [];
  const pg = [[]]; let nl = 0;
  for (const w of c) { if (w === 0xFFFE && ++nl > 1) { pg.push([]); nl = 0; } else pg[pg.length - 1].push(w); }
  const p = pg[S.page]; if (!p) return [];
  const len = [0, 0]; let li = 0;
  for (const w of p) { if (w === 0xFFFE) li++; else if (li < 2) len[li]++; }
  const x0 = -4 * Math.max(len[0], len[1]), y0 = p.some((w, i) => w === 0xFFFE && i < p.length - 1) ? 63 : 77, out = [];
  let cx = 0, cy = 0;
  for (const w of p) {
    if (w === 0xFFFE) { cx = 0; cy += 14; continue; }
    if (w !== 0 && w < 0xFD00) out.push({code: w, pal: 0, x: 160 + x0 + cx, y: 120 + y0 + cy});
    cx += 8;
  }
  return out;
}
// A cutscene caption row [f, 'cap', msg, x, y, n, (pg run, pg length), (dx, dy), (text)] (cutdoc.js capRow) drawn on
// scene frame f into a 320x240 context as msgSub places it, moved by the row's placement and, when the row carries its
// own text (the cutscene editor's, never the game's), that text in the EU font (msgEncode) instead of message msg.
// The page turns over the row's count (capPage, 8008B520) through the EU text's own pages. Returns the drawn glyphs'
// box {x0, y0, x1, y1} in 320x240 pixels, or null when the EU text or the font is not there (the caller falls back).
function msgCapDraw(g, stage, room, r, f) {
  const MD = MSG.data || MSG.en;
  if (!MSG.font || !MD) return null;
  const codes = typeof r[10] === 'string' ? msgEncode(r[10]).codes : (MD.rooms[stage + '_' + room] || [])[r[2]];
  if (!codes || typeof capPage !== 'function') return null;
  let P = 1, nl = 0;
  for (const w of codes) if (w === 0xFFFE && ++nl > 1) { P++; nl = 0; }
  const dx = r.length > 8 ? r[8] : 0, dy = r.length > 8 ? r[9] : 0, b = {x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9};
  for (const q of msgSub({msg: r[2], codes, page: capPage(r, f, P)}, stage, room)) {
    const x = q.x + dx, y = q.y + dy;
    msgGlyph(g, {code: q.code, pal: 0, x, y});
    b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x + 8); b.y1 = Math.max(b.y1, y + 14);
  }
  return b.x1 > b.x0 ? b : {x0: 160 + dx - 4, y0: 120 + 77 + dy, x1: 160 + dx + 4, y1: 120 + 91 + dy};
}

// The EU font's characters (models/font_eu.png: code = row * 18 + column, 8x14; read glyph by glyph 2026-10-13 from a
// labelled sheet, the same table as messages.py GLYPH). msgEncode turns an edited subtitle's text into glyph codes: a
// new line is 0xFFFE (every second one starts a page, msgSub), '"' opens (0x78) after a space, a line start or '(' and
// closes (0x19) otherwise (the curly quotes force either), "S.T.A.R." is the game's four-glyph ligature, '⁉' the "!?"
// glyph 0x1C (the game spells "!?" as two glyphs too), {L2} {R2} {L1} {R1} {TRIANGLE} {CIRCLE} {CROSS} {SQUARE} the pad
// glyphs and {#hhhh} any other code as it stands (0xFF00 page break, 0xFCxx colour, 0xFBxx speed). Characters the font
// lacks are left out and listed in `bad`. msgDecode is the way back: msgEncode(msgDecode(c)).codes equals c for every
// room message on the EU disc (scratchpad enc_rt.js, 430/430).
const MSG_CH = (() => {
  const m = {' ': 0, ':': 22, ';': 23, ',': 24, '!': 26, '?': 27, '\u2049': 28, '(': 55, '/': 56, ')': 57, "'": 58, '\u2019': 58,
    '\u2018': 58, '-': 59, '\u2013': 59, '\u00b7': 60, '\u201c': 120, '\u201d': 25, '.': 121, '\u2026': 122, '\u2014': 123,
    '\u2015': 124, '+': 125, '=': 126, '&': 127, '\u25b8': 1, '\u25be': 10};
  for (let i = 0; i < 10; i++) m[String(i)] = 12 + i;
  for (let i = 0; i < 26; i++) { m[String.fromCharCode(65 + i)] = 29 + i; m[String.fromCharCode(97 + i)] = 61 + i; }
  [...'\u00c4\u00e4\u00d6\u00f6\u00dc\u00fc\u00df\u00c0\u00e0\u00c2\u00e2\u00c8\u00e8\u00c9\u00e9\u00ca\u00ea\u00cf\u00ef\u00ce\u00ee\u00d4\u00f4\u00d9\u00f9\u00db\u00fb\u00c7\u00e7'].forEach((c, i) => { m[c] = 87 + i; });
  return m;
})();
const MSG_TOK = [['S.T.A.R.', [116, 117, 118, 119]], ['{L2}', [2]], ['{R2}', [3]], ['{L1}', [4]], ['{R1}', [5]],
  ['{TRIANGLE}', [6]], ['{CIRCLE}', [7]], ['{CROSS}', [8]], ['{SQUARE}', [9]]];
const msgOpens = p => p === undefined || p === 0 || p === 0xFFFE || p === 0xFF00 || p === 55;   // a '"' here opens
function msgEncode(s) {
  const out = [], bad = [];
  for (let i = 0; i < s.length;) {
    const t = MSG_TOK.find(([k]) => s.startsWith(k, i));
    if (t) { out.push(...t[1]); i += t[0].length; continue; }
    const h = /^\{#([0-9a-fA-F]{1,4})\}/.exec(s.slice(i, i + 7));
    if (h) { out.push(parseInt(h[1], 16)); i += h[0].length; continue; }
    const c = s[i++];
    if (c === '\r') continue;
    if (c === '\n') { out.push(0xFFFE); continue; }
    if (c === '"') { out.push(msgOpens(out[out.length - 1]) ? 120 : 25); continue; }
    if (c in MSG_CH) out.push(MSG_CH[c]); else if (!bad.includes(c)) bad.push(c);
  }
  return {codes: out, bad};
}
function msgDecode(codes) {
  const inv = {};
  for (const [c, v] of Object.entries(MSG_CH)) if (!(v in inv)) inv[v] = c;
  for (const [t, v] of MSG_TOK) if (v.length === 1) inv[v[0]] = t;
  Object.assign(inv, {58: "'", 59: '-', 116: 'S.', 117: 'T.', 118: 'A.', 119: 'R.'});
  let s = '', p;
  for (const w of codes || []) {
    if (w === 0xFFFE) s += '\n';
    else if (w === 25 || w === 120) s += (w === 120) === msgOpens(p) ? '"' : w === 120 ? '\u201c' : '\u201d';
    else s += w < 0xF000 && w in inv ? inv[w] : `{#${w.toString(16).toUpperCase().padStart(4, '0')}}`;
    p = w;
  }
  return s;
}
