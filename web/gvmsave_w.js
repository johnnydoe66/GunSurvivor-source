// gvmsave_w.js - worker side of the savestate extras and the virtual memory card (gvmworker.js imports it; NOT THE GAME
// except the card itself, which is the console's own device: mipsvm.js answers the card protocol, this file only
// decides which 128 KiB image sits in each slot). User request 2026-11-02.
//
// Progress (stored in every viewer savestate: gstSave ext.w.gs and the 'state' info; gsUnsnap puts it back on a load):
//   pt   play time in VBlanks (59.94 a second): every VBlank the VM runs while the game is in play (worker `title` 0 and
//        not the attract demo). The game's own frame counter 0x80063BE4 (+1 a main-loop pass, measured 2026-11-02) is
//        zeroed by every TEST.BIN start (8006E530: new game, card load, continue, save-screen exit), so it is not a
//        total; this counter is ours and carries across savestate loads.
//   rank the furthest room reached in game order (models/scenario.json `order`, 121 rooms from 7/4 to 17/2, the level
//        select's list), max over the run; ended = the staff roll / results were reached (program request 3 / 4).
//   pct  walkthrough percent = ended ? 100 : floor(99 * rank / (N - 1)). A new game (TEST start with 0x80063584 == 0)
//        or a card load (== 2: the retail load restarts at 7/4) resets pt and rank to 0.
// Card (vm.mcd = slot 1 bu00, vm.mcd2 = slot 2 bu10): the page sends {type:'gsCard', port, id, buf|null}; the change is
//   applied between passes when no transfer is open (vm.sio.mc null). A change of card is a real swap: the slot stays
//   empty for SWAP_PASSES passes first, so the game's libcard sees the card go and a new one (flag 0x08) arrive.
//   Writes: after the last sector write the card is posted back ({type:'gsCardData'}) once no write came for QUIET
//   passes (the game's 66-sector save is over).
//   Card full: when the game asks for the save screen (request byte 0x8006358C == 2, TEST.BIN, before TITLE mode 2
//   loads) or TITLE's state 0x8007FAF4 turns 0x11 (save card UI), a slot whose card has no free directory frame gets a
//   fresh formatted card ({type:'gsCardNew'}; the page names it as the next iteration and writes it).
'use strict';
const GS = {pt: 0, rank: 0, ended: false, lastVb: null, lastBe4: null, order: null, orderN: 0,
  card: [null, null], pend: [null, null], swap: [0, 0], lastW: 0, quiet: -1, snap: [null, null], tst: -1, req: 0};
const GS_SWAP_PASSES = 20, GS_QUIET = 15;
(function gsOrder() {
  try {
    fetch('models/scenario.json').then(r => r && r.ok ? r.json() : null).then(j => {
      if (!j || !Array.isArray(j.order)) return;
      GS.order = new Map(); j.order.forEach(([k], i) => { if (!GS.order.has(k)) GS.order.set(k, i); }); GS.orderN = j.order.length;
    }).catch(() => {});
  } catch (e) {}
})();
function gsPct() { return GS.ended ? 100 : GS.orderN > 1 ? Math.floor(99 * GS.rank / (GS.orderN - 1)) : 0; }
function gsProg() { return {pt: GS.pt, pct: gsPct(), rank: GS.rank, ended: GS.ended}; }
function gsSnap() { return {pt: GS.pt, rank: GS.rank, ended: GS.ended}; }
function gsUnsnap(g) { if (!g) return; GS.pt = +g.pt || 0; GS.rank = +g.rank || 0; GS.ended = !!g.ended; }

// a formatted, empty card (psx-spx "Memory Card Data Format"; the layout DuckStation / MemcardRex write): frame 0 "MC",
// directory frames 1..15 free (0xA0, next 0xFFFF), broken-sector list frames 16..35 empty (sector 0xFFFFFFFF), frames
// 36..62 zero (replacement data, read only for a listed broken sector), frame 63 = frame 0 (write test); each frame's
// byte 127 = XOR of bytes 0..126. Data blocks 1..15 zero. Same bytes as tools/vm/mcard.js blankCard.
function gsBlankCard() {
  const c = new Uint8Array(0x20000), fr = (i, f) => { const o = i * 128; f(o); let x = 0; for (let k = 0; k < 127; k++) x ^= c[o + k]; c[o + 127] = x; };
  fr(0, o => { c[o] = 0x4D; c[o + 1] = 0x43; });
  for (let i = 1; i < 16; i++) fr(i, o => { c[o] = 0xA0; c[o + 8] = 0xFF; c[o + 9] = 0xFF; });
  for (let i = 16; i < 36; i++) fr(i, o => { c.fill(0xFF, o, o + 4); c[o + 8] = 0xFF; c[o + 9] = 0xFF; });
  c.set(c.subarray(0, 128), 63 * 128);
  return c;
}
// free directory frames (0xA0 free, 0xA1..0xA3 deleted: the BIOS reuses both)
function gsFree(c) { let n = 0; for (let i = 1; i < 16; i++) if ((c[i * 128] & 0xF0) === 0xA0) n++; return n; }
function gsSlotGet(p) { return p ? vm.mcd2 : vm.mcd; }
function gsSlotSet(p, buf) { if (p) { vm.mcd2 = buf; vm.mcdFlag2 = 0x08; } else { vm.mcd = buf; vm.mcdFlag = 0x08; } }

function gsMsg(m) {
  if (m.type === 'gsCard') {   // {port, id, buf (ArrayBuffer) | null, now: insert without the swap gap (worker start)}
    const p = m.port ? 1 : 0;
    GS.pend[p] = {id: m.id || null, buf: m.buf ? new Uint8Array(m.buf) : null, now: !!m.now};
    if (vm) gsApply();
    return true;
  }
  if (m.type === 'gsCardId') { const p = m.port ? 1 : 0; if (GS.card[p]) GS.card[p].id = m.id; return true; }
  if (m.type === 'gsCardQuery') { postMessage({type: 'gsCardInfo', ids: GS.card.map(c => c && c.id), busy: gsBusy(), pend: GS.pend.map(x => !!x)}); return true; }
  if (m.type === 'gsExit') { gsExit(m); return true; }
  return false;
}
// the card is being written (the save's sectors) or a transfer is open: a swap now would break the save, as on hardware
function gsBusy() { return !!(vm && (vm.sio.mc || GS.quiet >= 0)); }
function gsApply() {
  for (let p = 0; p < 2; p++) {
    const P = GS.pend[p];
    if (!P || !vm || (vm.sio.mc && (vm.sio.mc.p | 0) === p)) continue;
    const cur = gsSlotGet(p);
    if (cur && P.buf && !P.now && GS.swap[p] === 0) { gsSlotSet(p, null); GS.card[p] = null; GS.swap[p] = GS_SWAP_PASSES; continue; }   // out first
    if (GS.swap[p] > 0) continue;   // counting down in gsPass
    if (cur && GS.card[p] && GS.quiet >= 0) gsFlush(true);   // unsent writes of the card leaving
    GS.pend[p] = null;
    gsSlotSet(p, P.buf);
    GS.card[p] = P.buf ? {id: P.id} : null; GS.snap[p] = P.buf ? P.buf.slice() : null;
    postMessage({type: 'gsCardIn', port: p, id: P.id});
  }
}
function gsFlush(force) {
  for (let p = 0; p < 2; p++) {
    const c = gsSlotGet(p), s = GS.snap[p];
    if (!c || !GS.card[p]) continue;
    let same = !!s && s.length === c.length;
    for (let i = 0; same && i < c.length; i += 4) if (c[i] !== s[i] || c[i + 1] !== s[i + 1] || c[i + 2] !== s[i + 2] || c[i + 3] !== s[i + 3]) same = false;
    if (same) continue;
    GS.snap[p] = c.slice();
    const out = c.slice();
    postMessage({type: 'gsCardData', port: p, id: GS.card[p].id, buf: out.buffer, writes: vm.mcdWrites}, [out.buffer]);
  }
  GS.quiet = -1;
}
// called by gvmworker.js loop() after every main-loop pass
function gsPass() {
  if (!vm || !dv) return;
  // play time
  const vb = vm.vblanks || 0;
  if (GS.lastVb !== null && title === 0 && !demoView) { const d = vb - GS.lastVb; if (d > 0 && d < 600) GS.pt += d; }
  GS.lastVb = vb;
  // new game / card load: TEST.BIN's start zeroes 0x80063BE4, then counts it up a pass at a time
  const be4 = dv.getUint32(0x63BE4, true), mode = dv.getUint8(0x63584);
  if (GS.lastBe4 !== null && be4 < GS.lastBe4 && (mode === 0 || mode === 2)) { GS.pt = 0; GS.rank = 0; GS.ended = false; }
  GS.lastBe4 = be4;
  const req = dv.getUint8(0x6358C);
  if (req === 3 || req === 4) GS.ended = true;   // STAFF / SCORE (the ending)
  if (title === 0 && !demoView && GS.order && typeof playHit !== 'undefined' && playHit && dv.getInt16(0xB403C, true) === 0) {
    const r = GS.order.get(dv.getInt16(0xA8A5C, true) + '/' + dv.getInt16(0xB4218, true));
    if (r !== undefined && r > GS.rank) GS.rank = r;
  }
  // card: swaps, flush, full
  for (let p = 0; p < 2; p++) if (GS.swap[p] > 0 && --GS.swap[p] === 0) gsApply();
  if (GS.pend[0] || GS.pend[1]) gsApply();
  if (vm.mcdWrites !== GS.lastW) { GS.lastW = vm.mcdWrites; GS.quiet = 0; }
  else if (GS.quiet >= 0 && !vm.sio.mc && ++GS.quiet >= GS_QUIET) gsFlush(false);
  const tl = dv.getUint8(0x6C994) === 0x62 && dv.getUint8(0x6C995) === 0x75 && dv.getUint8(0x6C998) === 0x3A;   // "bu00:" = TITLE.BIN is loaded
  const tst = tl ? dv.getInt32(0x7FAF4, true) : -1;
  if ((req === 2 && GS.req !== 2) || (tst === 0x11 && GS.tst !== 0x11)) gsFull();
  GS.req = req; GS.tst = tst;
}
function gsFull() {
  for (let p = 0; p < 2; p++) {
    const c = gsSlotGet(p);
    if (!c || !GS.card[p] || gsFree(c) > 0 || GS.pend[p]) continue;
    if (GS.quiet >= 0) gsFlush(true);
    const n = gsBlankCard(), prev = GS.card[p].id;
    gsSlotSet(p, n); GS.card[p] = {id: null}; GS.snap[p] = n.slice();
    const out = n.slice();
    postMessage({type: 'gsCardNew', port: p, prev, buf: out.buffer}, [out.buffer]);   // the page names it (gsCardId) and writes it
  }
}
// The exit save (the page may be blocked by the browser's leave-page dialog, so the worker writes it itself): unsent card
// writes first, then the savestate + picture + meta through the app server (PUT, meta last = the save is complete), then
// optionally POST /app/quit?now=1. m = {id, name, meta, thumb (ArrayBuffer | null), quit, tries}
async function gsExit(m) {
  const put = (u, b, t) => fetch(u, {method: 'PUT', body: b, headers: {'Content-Type': t || 'application/octet-stream'}}).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); });
  let ok = false, why = null;
  try {
    for (let p = 0; p < 2; p++) {   // the card as the game left it (a save just made counts more than the exit state)
      const c = gsSlotGet(p);
      if (c && GS.card[p] && GS.card[p].id && (GS.quiet >= 0 || !GS.snap[p] || c.some((v, i) => v !== GS.snap[p][i]))) {
        GS.snap[p] = c.slice(); await put('/memcards/' + GS.card[p].id, c.slice()); postMessage({type: 'gsCardSaved', port: p, id: GS.card[p].id});
      }
    }
    GS.quiet = -1;
    why = typeof gstWhyNot === 'function' ? gstWhyNot() : 'no savestates in this worker';
    // a movie, a loading line or a room load ends in a moment: wait for it (m.tries x 50 ms), the title never
    for (let k = 0; why && k < (m.tries | 0) && !/title|demo|not running/.test(why); k++) { await new Promise(r => setTimeout(r, 50)); why = gstWhyNot(); }
    if (!why) {
      const r = await gstSave(), meta = Object.assign({}, m.meta || {}, r.info, {size: r.buf.byteLength});
      await put('/saves/' + m.name + '.gst', r.buf);
      if (m.thumb) await put('/saves/' + m.name + '.jpg', m.thumb, 'image/jpeg');
      meta.thumb = !!m.thumb;
      await put('/saves/' + m.name + '.json', JSON.stringify(meta), 'application/json');
      ok = true;
    }
  } catch (e) { why = e && e.message || String(e); }
  postMessage({type: 'gsExitDone', id: m.id, ok, why});
  if (m.quit) try { await fetch('/app/quit?now=1', {method: 'POST'}); } catch (e) {}
}
