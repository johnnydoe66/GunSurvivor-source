// Game-code mode, the game side: the VM runs here, off the page's thread, so the page can draw at display rate
// while the game steps whole frames. Nothing about the frames changes - same savestate, same pad, same hooks, one
// main-loop pass (0x8006D3DC) per game frame, never faster than 30 per second. After each frame a snapshot of what
// the page draws is posted back (gamevm.js blends between the last two for display only).
//
// messages in:  start {slot, jsz, fps, walls, route, sel: {stage, room, entry}}   input {pad} | {fps: {g, p, keys, fire}}   door {index}   stop
// route: door record indices to go through one after another from the save's room, each a real game room change
//        (an entry that is an array is a transition record, replayed through warpRoom: any room from any save)
// (door script commit -> the game's transition machine 0x80090910 -> CD load -> the game's own arrival placement).
// messages out: started {room, n}   frame {...snapshot}   error {message}
'use strict';
importScripts('otsgore_w.js?v=' + (self.OTS_GV || 1796030100)); importScripts('otsloco_w.js?v=' + (self.OTS_GV || 1796545000)); importScripts('gte.js?v=1792550000', (self.location && new URLSearchParams(self.location.search).get('mv')) || 'mipsvm.js?v=1794300001',   // mv: a mipsvm copy for an A/B (window.GVMMV, gamevm.js)
  'zombie.js?v=1791340400', 'port1a.js?v=1791070001', 'port12.js?v=1791070013', 'port0f.js?v=1791070014', 'port0b.js?v=1791070015', 'port0c.js?v=1791080003', 'port0d.js?v=1791102100', 'port10.js?v=1791080005', 'port13.js?v=1791080006', 'port16.js?v=1791342800', 'port1c.js?v=1791080008', 'port1e.js?v=1791964773', 'port1f.js?v=1791080011', 'port20.js?v=1791080009', 'port21.js?v=1791351000', 'porttab.js?v=1794500101', 'engine.js?v=1795570301', 'controls.js', 'gvmfx.js?v=1796581200', 'gvmcd.js?v=1794990020', 'gvmspu.js?v=1794970057', 're2crawl.js?v=1796030100', 'gvmtitleen.js?v=1792910000', 'gvmsave_w.js?v=1794300001', 'roachsnd_w.js?v=1796000003');   // roachsnd_w.js: NOT THE GAME, positioned roach sounds   // gte.js first: mipsvm.js finds GTE as a global

// A frame ends at the top of main's loop (SLPS 80011084: task scheduler 800136A0, DrawSync, VSync). Every program is a
// task there (TEST.BIN's play loop 0x8006D3DC, the item menu, the title) that yields each frame through 80013880, so
// this boundary holds for all of them; ending at TEST.BIN's own loop head ran menus and the title into the step limit.
const HEAD = self.FRAME_AT || 0x80011084, STRIDE = 0x8C4, VBLANK = 1000 / 60;
let fx = null, vm = null, ram = null, dv = null, ACT = 0, NACT = 0, on = false, frames = 0, ms = 0, jsz = 0, jse = 0;
let slowMusic = false, spu = null, sync = 0, adopt = true, pad = 0xFFFF, fpsIn = null, fireT = 0, shotSeen = null, cd = null, route = [], warp = false, shotN = 0;

// Debug logging (NOT THE GAME; page side dbglog.js, user 2026-12-07): the state at a stop, posted before the 'error'
// message (the page terminates the worker on 'error'): CPU registers, the room, RAM and VRAM copies. Never throws.
function dbgState() {
  const o = {pc: vm ? vm.pc >>> 0 : null, regs: vm ? Array.from(vm.r, x => x >>> 0) : null, hi: vm ? vm.hi >>> 0 : null, lo: vm ? vm.lo >>> 0 : null,
    vblanks: vm ? vm.vblanks : null, steps: vm ? vm.steps : null, delay: vm ? vm.delay : null};
  try { o.rk = dv ? roomKey() : null; o.stage = dv ? dv.getInt16(0xA8A5C, true) : null; o.room = dv ? dv.getInt16(0xB4218, true) : null; o.trans = dv ? dv.getInt16(0xB403C, true) : null; } catch (e) {}
  try { o.title = title; o.inMenu = inMenu; o.fmvWait = !!fmvWait; o.warp = warp; o.stageSel = !!stageSel; o.route = route.length; } catch (e) {}
  return o;
}
function crashPost(e, where) {
  try {
    const o = Object.assign({type: 'crash', where: where || 'loop', message: String(e && e.message || e), stack: String(e && e.stack || '')}, dbgState());
    const bufs = [];
    if (ram) { o.ram = ram.slice(0); bufs.push(o.ram.buffer); }
    if (fx && fx.vram) { o.vram = fx.vram.slice(); bufs.push(o.vram.buffer); }
    postMessage(o, bufs);
  } catch (e2) { try { postMessage({type: 'crash', message: String(e && e.message || e), dumpErr: String(e2)}); } catch (e3) {} }
}

async function inflate(u8) {           // zlib stream (the .pst section flag bit 0)
  const s = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
// A file header of varying length comes first; the section chain starts at the offset whose chain ends
// exactly at the end of the file (the same scan as the scratch tool pst.py).
async function parsePst(buf) {         // sections: tag u32, flags u32, len u64, payload
  const d = new DataView(buf), L = buf.byteLength;
  for (let h = 8; h < 256; h += 4) {
    const list = [];
    let o = h;
    while (o + 16 <= L) {
      const len = Number(d.getBigUint64(o + 8, true));
      if (len > L) break;
      list.push([d.getUint32(o, true), d.getUint32(o + 4, true), o + 16, len]); o += 16 + len;
    }
    if (o !== L || !list.length) continue;
    const out = {};
    for (const [tag, fl, at, len] of list) {
      const body = new Uint8Array(buf, at, len);
      out[tag] = (fl & 1) && len > 4 ? await inflate(body.subarray(4)) : body;   // u32 raw length, then zlib
    }
    return out;
  }
  throw new Error('not a psxrecomp savestate');
}

// The game's crosshair: 80078418 places the GsSPRITE at 0x800B8808 (x-168, y-128: centred on the crosshair word) and
// 800716DC sorts it with GsSortSprite unless 0x800B3FF4 == 1. Its image is cut from the savestate's own VRAM (section 8)
// by the sprite's tpage/u/v/CLUT, so nothing from the disc is stored in the viewer. 4/8/16-bit per attribute bits 24-25;
// colour 0 is transparent (PSX rule for STP=0 black).
function crosshair(S, R) {
  const V = new DataView(S[8].buffer, S[8].byteOffset, S[8].byteLength), r = new DataView(R.buffer), a = 0xB8808;
  const att = r.getUint32(a, true), w = r.getUint16(a + 8, true), h = r.getUint16(a + 10, true), tp = r.getUint16(a + 12, true);
  const u = R[a + 14], v = R[a + 15], cx = r.getInt16(a + 16, true), cy = r.getInt16(a + 18, true), mode = (att >> 24) & 3;
  const px = (x, y) => V.getUint16(((y & 511) * 1024 + (x & 1023)) * 2, true);
  const bx = (tp & 15) * 64, by = (tp >> 4 & 1) * 256, rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const U = u + x, Y = by + v + y;
    let c;
    if (mode === 0) c = px(cx + (px(bx + (U >> 2), Y) >> ((U & 3) * 4) & 15), cy);
    else if (mode === 1) c = px(cx + (px(bx + (U >> 1), Y) >> ((U & 1) * 8) & 255), cy);
    else c = px(bx + U, Y);
    if (!c) continue;
    const o = (y * w + x) * 4;
    rgba[o] = (c & 31) * 255 / 31; rgba[o + 1] = (c >> 5 & 31) * 255 / 31; rgba[o + 2] = (c >> 10 & 31) * 255 / 31; rgba[o + 3] = 255;
  }
  return {w, h, rgba};
}

// Mixer channel of a voice at its key-on, from libsnd's voice table (0x800656A0, 0x38 per voice): +0x10 the owner (the
// sequence access number the sequencer keyed it for, 0x21 = SsUtKeyOn's one-shots, 0xFF free), +0x18 the VAB id.
// Sequence voices are music: the room's SEQ plays at the BGM volume (80012720). Voices 16/17 are the other thing the
// BGM volume scales (800811EC: SsUtSetVVol(0x10 / 0x11) while they sound): the room's looping ambience, keyed from the
// room bank. One-shots go by the bank slot whose VAB they use (slot -> VAB id at 0x80063F58 + slot * 12):
// slot 6 = room bank (stage base 0x800A2AD4 + room + 0x10E), 3-5 = enemy banks (80081320), 1 = package
// *0x800A8970 + 1 (8008EAC8; the player, by the measurement of what keys it: not confirmed), 2 = package 0x1A (common),
// 0 = package 0 (loaded at boot: the system / menu sounds, not confirmed). Channel 7 is the CD input (speech, XA).
// The tag also names what was keyed, for the mixer's track / instrument / sample rows. Fields (_SsVmKeyOn 8002201C and
// SsUtKeyOnV 8001FADC write them; measured on the 8/1 music): +0x00 VAG, +0x0C MIDI channel (sequence voices only; stale
// on one-shots), +0x0E note, +0x12 libsnd's internal program slot, +0x14 the program number, +0x16 the tone within it.
// Tag bits: 0-3 channel, 4-7 bank (slot 0-6, 7 = the music VAB at 0x8006360A, 15 = none of them), 8-15 program,
// 16-19 tone, 20-23 MIDI channel, 24-25 sequence (0 = the room's SEQ 0 at 0x80063600, 1 = SEQ 1 at 0x80063602,
// 2 = another sequence, 3 = a one-shot).
const SND_SLOT_CH = [6, 4, 5, 3, 3, 3, 2];
function sndChannel(d) {
  return i => {
    const b = 0x656A0 + i * 0x38, o = d.getUint16(b + 0x10, true) & 0xFF, vab = d.getInt16(b + 0x18, true);
    const prog = d.getUint16(b + 0x14, true) & 0xFF, tone = d.getUint16(b + 0x16, true) & 15;
    let bank = 15; for (let s = 0; s < 7; s++) if (d.getInt16(0x63F58 + s * 12, true) === vab) { bank = s; break; }
    if (bank === 15 && vab === d.getInt16(0x6360A, true)) bank = 7;
    const t = (bank << 4) | (prog << 8) | (tone << 16);
    if (o !== 0x21 && o !== 0xFF) {
      const sq = (d.getInt16(0x63600, true) & 0xFF) === o ? 0 : (d.getInt16(0x63602, true) & 0xFF) === o ? 1 : 2;
      return (t | ((d.getUint16(b + 0x0C, true) & 15) << 20) | (sq << 24)) >>> 0;
    }
    const c = i === 16 || i === 17 ? 1 : bank < 7 ? SND_SLOT_CH[bank] : bank === 7 ? 0 : 8;
    return (c | t | (3 << 24)) >>> 0;
  };
}
// Every instrument of the open banks, for the mixer's lists (not only what has sounded): per VAB id libsnd keeps the
// program table at 0x80065DE8[vab] (16 bytes per program: +0 its tone count, +8 its block in the tone table), the tone
// table at 0x80065E70[vab] (32 bytes per tone, block * 16 + tone; +6/+7 = the lowest / highest note it plays) and the
// open flag at 0x80065EF0[vab] (_SsVmVSetUp 8002470C, SsUtKeyOnV 8001FADC). progs: [program, [[lo, hi] per tone]].
function sndBanks() {
  const d = dv, out = [], R = a => a & 0x1FFFFF;
  const bank = (b, vab) => { if (vab < 0 || vab > 15 || ram[0x65EF0 + vab] !== 1) return;
    const pt = R(d.getUint32(0x65DE8 + vab * 4, true)), tt = R(d.getUint32(0x65E70 + vab * 4, true)), ps = [];
    for (let p = 0; p < 128; p++) { const n = ram[pt + p * 16]; if (n < 1 || n > 16) continue;
      const blk = ram[pt + p * 16 + 8], tn = [];
      for (let t = 0; t < n; t++) { const o = tt + (blk * 16 + t) * 32; tn.push([ram[o + 6], ram[o + 7]]); }
      ps.push([p, tn]); }
    out.push({bank: b, vab, progs: ps}); };
  for (let s = 0; s < 7; s++) bank(s, d.getInt16(0x63F58 + s * 12, true));
  const mv = d.getInt16(0x6360A, true); if (!out.some(x => x.vab === mv)) bank(7, mv);
  return out;
}
// The room's sequences, for the mixer's track rows: the music package is loaded at 0x80108000 (8008FE4C) and its SEQs
// stay there while they play. Each is scanned for its MIDI channels: the programs they select (Cn pp) and how many
// notes they key (9n kk vv, vv > 0). Sony SEQ: 'pQES', version, resolution, 3-byte tempo, 2-byte rhythm, then
// delta-timed events with running status; FF 51 (tempo) has no length byte, FF 2F ends. Taken in memory order as SEQ 0
// then SEQ 1 (inferred: the order 8008FE4C opens them in, not checked against the open handles).
function sndSeqs() {
  const out = [];
  for (let a = 0x108000; a < 0x1C0000 && out.length < 2; a += 4) {
    if (ram[a] !== 0x70 || ram[a + 1] !== 0x51 || ram[a + 2] !== 0x45 || ram[a + 3] !== 0x53) continue;
    const ch = new Map(), prog = new Array(16).fill(0), end = Math.min(a + 0x40000, 0x200000);
    let p = a + 15, st = 0, guard = 0;
    while (p < end && guard++ < 200000) {
      for (let n = 0; n < 4 && (ram[p++] & 0x80); n++);
      const x = ram[p];
      if (x === 0xFF) { const t = ram[p + 1]; if (t === 0x2F) break; p += t === 0x51 ? 5 : 2; continue; }
      if (x & 0x80) { st = x; p++; } else if (!st) break;
      const c = st & 15, k = st & 0xF0;
      if (k === 0xC0) { prog[c] = ram[p]; p++; if (!ch.has(c)) ch.set(c, {ch: c, progs: [], notes: 0}); const e = ch.get(c); if (!e.progs.includes(prog[c])) e.progs.push(prog[c]); }
      else if (k === 0xD0) p++;
      else { if (k === 0x90 && ram[p + 1] > 0) { if (!ch.has(c)) ch.set(c, {ch: c, progs: [prog[c]], notes: 0}); ch.get(c).notes++; } p += 2; }
    }
    out.push({addr: (0x80000000 + a) >>> 0, ch: [...ch.values()].filter(e => e.notes).sort((x, y) => x.ch - y.ch)});
  }
  return out;
}

async function start(m) {
  // m.state: one of the viewer's own savestates (F6 / F9, savemenu.js; gstSave below) instead of a recomp slot: the same
  // sections, then gstVm / gstWorker put back what the recomp's sections cannot carry exactly
  const [pst, bios] = await Promise.all([m.state ? null : fetch(`/recomp/save/${m.slot}`), fetch('/recomp/bios')]);
  if ((!m.state && !pst.ok) || !bios.ok) throw new Error(m.state ? 'BIOS not served (run serve.py)' : `recomp save ${m.slot} or BIOS not served (run serve.py)`);
  if (m.state && new TextDecoder().decode(new Uint8Array(m.state, 0, 8)) !== GST_MAGIC) throw new Error('not a viewer savestate');
  const S = await parsePst(m.state || await pst.arrayBuffer());
  const X = m.state && S[GST_EXT] ? JSON.parse(new TextDecoder().decode(S[GST_EXT])) : null;
  ram = new Uint8Array(0x200000); ram.set(S[2].subarray(0, 0x200000));
  vm = new MipsVM(ram);
  vm.spad.set(S[3].subarray(0, 0x400));
  fx = fxInstall(vm, new DataView(ram.buffer), new Uint16Array(S[8].slice(0, 1024 * 512 * 2).buffer));   // HUD + shot effects (gvmfx.js)
  fx.pre = fxPre;
  // The title flow (m.title) stands for a console switched on: VRAM starts cleared, as the hardware's after power-on
  // (and DuckStation's), not with the savestate's in-game pictures. The title uploads only what it draws, and its menu
  // font is 8bpp with a 16-entry CLUT at (320,255): the letters' edge texels index entries 17-22, black (transparent)
  // on a fresh console, junk 4-bit texture rows from the savestate here (red specks around NEW GAME / NORMAL / EASY,
  // user 2026-10-13). Measured: the title clears nothing there (no GP0 0x02 over it) and uploads that row 16 wide.
  if (m.title) fx.vram.fill(0);
  vm.rom = new Uint8Array(await bios.arrayBuffer());
  const c = new DataView(S[1].buffer, S[1].byteOffset, S[1].byteLength), u = i => c.getUint32(i * 4, true) | 0;
  for (let i = 0; i < 32; i++) vm.r[i] = u(i);
  vm.r[0] = 0; vm.pc = u(32) >>> 0; vm.hi = u(33); vm.lo = u(34);
  for (let i = 0; i < 32; i++) { vm.cop0[i] = u(35 + i); vm.gte.d[i] = u(67 + i); vm.gte.c[i] = u(99 + i); }
  const q = new DataView(S[4].buffer, S[4].byteOffset, S[4].byteLength);
  vm.io16[0x38] = q.getUint32(0, true); vm.io16[0x3A] = q.getUint32(4, true);           // I_STAT, I_MASK
  const t = new DataView(S[5].buffer, S[5].byteOffset, S[5].byteLength);                 // cnt[3] u16, mode[3] u32, tgt[3] u16
  for (let n = 0; n < 3; n++) {
    const T = vm.tim[n]; T.mode = t.getUint32(6 + n * 4, true); T.target = t.getUint16(18 + n * 2, true);
    T.base = vm.cycles - t.getUint16(n * 2, true) * vm._tdiv(n, T.mode);
  }
  if (S[12] && S[12].length >= 92) {                                                      // DMA: channels, DPCR, DICR (section 0x0C)
    const d = new DataView(S[12].buffer, S[12].byteOffset, S[12].byteLength);
    for (let i = 0; i < 7; i++) for (let k = 0; k < 3; k++) vm.iov.setUint32(0x80 + i * 16 + k * 4, d.getUint32((i * 3 + k) * 4, true), true);
    vm.iov.setUint32(0xF0, d.getUint32(84, true), true); vm._dicr = d.getUint32(88, true); vm.iov.setUint32(0xF4, vm._dicr, true);
  }
  cd = cdInstall(vm, sector); cd.discSectors = 178340; if (m.discRam !== false) discRamStart(178340); cd.fast = cd.fastUser = m.fastCd !== false ? 8 : 1;   // fast data reads (gvmcd.js) if (m.cdRestore !== false) cd.restore(S[11]);   // the drive as saved (gvmcd.js)
  spu = spuInstall(vm);                                  // the game's own sound driver on the recomp's SPU model (gvmspu.js)
  spu.onKon = sndChannel(new DataView(ram.buffer));      // mixer channel of each voice at its key-on (gvmspu.js vtag)
  if (typeof rsInstall === 'function') rsInstall();     // NOT THE GAME: roach sounds positioned (roachsnd_w.js)
  vm.jit = m.jit !== false;                              // compiled blocks (mipsvm.js jitBlock): identical state to the interpreter, frame for frame
  spu.hq = m.hq !== false; spu.enh = !!m.mix; spuRoom(m.walls); slowMusic = !!m.slowMusic; const spuOk = spu.load(S[9], S[10]); cd.xa = xaInstall(spu); if (cd.filt) [cd.xa.file, cd.xa.chan] = cd.filt; mirrorOn();
  fetch('audio/xa_gain.json').then(r => r.ok ? r.json() : null).then(j => { if (j && cd.xa) { cd.xa.lines = j.lines; cd.xa.level = xaLevelOn; } }).catch(() => {});
  // Glass shards into the hall (user request, not retail): 8009AAB4 aims a shot window's shards away from the camera
  // (effect 0xE; 0x11 = XOR 0x800, the unused break-in scene). Swap the x-branch constants and drop the z-branch's xori.
  if (m.shardsIn !== false && new DataView(ram.buffer).getUint32(0x09ABFC, true) === 0x24060C00) {
    const d = new DataView(ram.buffer); d.setUint32(0x09ABFC, 0x24060400, true); d.setUint32(0x09AC04, 0x24060C00, true); d.setUint32(0x09AC18, 0x38420000, true);
  }
  vm.vblankEvery = 400000;   // clock-driven: one VBlank lands mid-frame, where the game reads the pad (the IRQ)
  if (m.clock) { if (m.clock.base) CLOCK.base = +m.clock.base; Object.assign(CLOCK.room, m.clock.room || {}); }
  dv = new DataView(ram.buffer); roomSpeed = m.roomSpeed !== false; cpuSet(m.cpu);
  idleInstall();
  // every VBlank: the mirror gets that VBlank's SPU inputs (see mirrorOut); the PCM fallback only from inside a long pass
  vm.onVb = () => { if (!passT0) return; if (spu.log) { if (!warp) mirrorOut(); } else if (performance.now() - passT0 > 50) audioOut(); };
  if (X) gstVm(X, S);        // a viewer savestate: the exact clock, timers, I/O, drive and sound state
  vm.run(HEAD, 1e9);         // the savestate is mid-draw; finish that frame (a viewer savestate is at HEAD: returns at once)
  dv = new DataView(ram.buffer);
  jsz = m.jsz ? zombieHooks() : 0;
  fxmHook(); fxmDrawHook(); inMenu = false; fmvWait = null; playHook(); shotHook(); stillHook(); menuLblHook(); combHook(); loadTextHook(); titleEnHooks(); rstHook(); rumbleHook(); vrRlHook(); anaHook(); camHook(); drawCamHook(); shotFxHook(); stepHook(); vapourHook(); eshotHook(); RC.on = m.re2Crawl !== false; rcHooks(); goreHooks(); otsMvHook(); xaFull = m.xaFull !== false; diePace = m.diePace !== false; diePaceHook(); zFeet = m.zFeet !== false; readOver = !!m.readOver; msgEn = m.msgLang !== 'jp'; menuHD = !!m.menuHD; menuWide = m.menuWide !== false; mapHD = !!m.mapHD; menuNames = null; hp3d = m.hp3d !== false; titlePar = m.titlePar !== false; tparKey = ''; title = m.title ? 1 : 0; demoView = false; demoBtn = 0; stageSel = null; if (title) titleBootHook(); if (m.sel) selStart(m.sel);
  zjHooks(m.zjaw !== false);   // NOT THE GAME: the zombie jaw's drives (before engineHooks, which chains onto it)
  BW.vm = null; BW.on = !!m.betaWin02; BW.start = BW.glass = false; if (BW.on) bwHooks();   // beta content: 0/2 window break-in (off = no hooks at all)
  B74.on = !!m.beta74; B74.inner = false;   // beta content: the demo's crash site 7/4 (off = nothing written)
  BL.vm = null; BL.on = !!m.betaLayout; if (BL.on) blHooks();   // beta content: beta enemy layouts (off = no hook, retail sectors)
  KH.vm = null; KH.on = !!m.betaKeyHint; if (KH.on) khHooks();   // beta content: 0/4 Chapel Key hint (off = no hook)
  AL.vm = null; AL.on = !!m.betaAlarm; if (AL.on) alHooks();   // beta content: 0/2 alarm (off = no hook)
  M36.on = !!m.m36Fall; M36.vb0 = M36.h = M36.vab = -1; M36.save = null; M36.done = false;   // NOT THE GAME: unused music 36 in the 6/0 coast fall (off = no call)
  LK.vm = null; LK.on = !!m.betaLicker; if (LK.on) lkHooks();   // beta content: 7/2 Licker first visits (off = no hook)
  TH.on = !!m.betaTheater; TH.k = -1;   // beta content: theatre slideshow (off = nothing runs)
  bcStart(m.betaCode);   // beta content: beta stage code (betacode_w.js; off = no hook, nothing written)
  if (!!m.betaDocs !== docBeta) { docBeta = !!m.betaDocs; docMap = null; }   // beta content: beta documents
  VT.on = {}; for (const k in (m.betaVT || {})) if (m.betaVT[k]) VT.on[k] = true; if (Object.keys(VT.on).length) vtHooks();   // beta content: beta files by table
  jse = m.jse ? engineHooks() : 0;   // last: it chains onto the viewer's own hooks
  NR.inst = false; NR.prev.clear(); NR.force = !!m.nrForce; nrHooks(!!m.nativeRender);   // NOT THE GAME: native rendering (after the ports: chains onto them; off = no hook)
  nav.walls = m.walls || []; fpsIn = m.fps ? {g: 0, p: 0, keys: [], fire: false} : null;
  roomAck = null; roomHold = null; cardWait = null; cardN = cardVb = 0; doorSkip = false; holdMs = 0;
  route = (m.route || []).slice(); warp = route.length > 1; warpWait = null; fireT = 0; adopt = true; shotSeen = null; tapSeen = null; titleBtn = {n: 0, bits: 0}; backSeen = null; hush = null; frames = 0; pad = 0xFFFF;
  if (X) gstWorker(X.w);     // after every hook and reset above: the few worker variables that are game state
  postMessage({type: 'started', room: `stage ${dv.getInt16(0xA8A5C, true)} room ${dv.getInt16(0xB4218, true)}`, n: dv.getInt32(0xAF840, true), jsz, jse, xhair: crosshair(S, ram), spu: spuOk});
  on = true; loop();
}

// ---- The viewer's own savestates (F6 save / F9 load menus, savemenu.js; VIEWER.md "Savestates of game mode") ----
// Taken between two main-loop passes (msg 'saveState', answered 'state'): onmessage only runs between loop() calls, where
// run() has stopped at HEAD (pc = HEAD, no delay slot, no halted hook), the point every frame is posted from. The file is
// GST_MAGIC (8 bytes) and then a psxrecomp section chain (tag u32, flags u32, len u64, payload; flags bit 0 = u32 raw
// length + zlib), so start() reads it with parsePst like a recomp slot: 1 cpu (r, pc, hi, lo, cop0, gte data, gte
// control), 2 RAM, 3 scratchpad, 4 I_STAT/I_MASK, 5 timers, 8 VRAM, 9/10 SPU (spu.save), 11 CD (cd.save), 12 DMA. The
// recomp sections are lossy where the VM is exact (a timer's count, not its cycle base; the drive's read position only), so
// GST_EXT adds the rest as JSON and binary sections, put back by gstVm / gstWorker: the VM clock, the next VBlank, the
// timers, SIO, the whole I/O block, the drive and XA decoder (cd.snap), the SPU's sample clock, mixer tags and buffered
// CD audio. Measured headless (tools/vm/gstcheck.js): save at frame N, load, M frames = a straight N + M run.
const GST_MAGIC = 'RTGSAVE1', GST_EXT = 0x100, GST_IO = 0x101, GST_SEC = 0x102, GST_FIFO = 0x103, GST_XA = 0x104;
async function deflate(u8) {
  const s = new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
function gstWhyNot() {
  if (!vm || !on || !dv) return 'the game is not running';
  if ((vm.pc >>> 0) !== HEAD || vm.delay != null || vm._noHook != null) return 'the game is between frames only after a pass (try again)';
  if (fmvWait) return 'a movie is playing';
  if (cardWait !== null) return 'a loading line is on screen';
  if (roomHold) return 'the viewer is still loading the room';
  if (demoView) return 'the attract demo (save in play)';   // NOT THE GAME: the demo drawn as play (demoView) is still the title's
  if (title) return 'the title screen (save in play)';
  if (stageSel || route.length || warp || doorSkip || warpWait) return 'the game is on its way to a room';
  return null;
}
// Everything is copied synchronously (loop() can run between the awaits of the compression), then compressed.
async function gstSave() {
  const why = gstWhyNot();
  if (why) throw new Error(why);
  const u32 = n => new Uint32Array(n), cpu = u32(131);
  for (let i = 0; i < 32; i++) cpu[i] = vm.r[i];
  cpu[32] = vm.pc; cpu[33] = vm.hi; cpu[34] = vm.lo;
  for (let i = 0; i < 32; i++) { cpu[35 + i] = vm.cop0[i]; cpu[67 + i] = vm.gte.d[i]; cpu[99 + i] = vm.gte.c[i]; }
  const irq = u32(2); irq[0] = vm.io16[0x38]; irq[1] = vm.io16[0x3A];
  const tm = new DataView(new ArrayBuffer(24));                  // the count as the register reads it (mipsvm _ioRead)
  for (let n = 0; n < 3; n++) {
    const T = vm.tim[n], raw = vm._tRaw(n), tgt = T.target & 0xFFFF;
    tm.setUint16(n * 2, (T.mode & 8) && tgt ? raw % (tgt + 1) : raw & 0xFFFF, true); tm.setUint32(6 + n * 4, T.mode >>> 0, true); tm.setUint16(18 + n * 2, tgt, true);
  }
  const dma = new DataView(new ArrayBuffer(92));
  for (let i = 0; i < 7; i++) for (let k = 0; k < 3; k++) dma.setUint32((i * 3 + k) * 4, vm.iov.getUint32(0x80 + i * 16 + k * 4, true), true);
  dma.setUint32(84, vm.iov.getUint32(0xF0, true), true); dma.setUint32(88, vm._dicr >>> 0, true);
  const [s9, s10] = spu.save(), C = cd.snap(), cap = spu.cdRing.length >> 1, xa = new Int16Array(spu.cdN * 2);
  for (let i = 0; i < spu.cdN; i++) { const j = (spu.cdR + i) % cap; xa[i * 2] = spu.cdRing[j * 2]; xa[i * 2 + 1] = spu.cdRing[j * 2 + 1]; }
  const st = dv.getInt16(0xA8A5C, true), rm = dv.getInt16(0xB4218, true);
  const info = {stage: st, room: rm, rk: roomKey(), hp: dv.getInt16(0xA8974, true), menu: inMenu, trans: dv.getInt16(0xB403C, true)};
  if (typeof gsProg === 'function') Object.assign(info, gsProg());   // play time, walkthrough % (gvmsave_w.js)
  const ext = {v: 1, info,
    vm: {cycles: vm.cycles, nextVb: vm.nextVb, vblanks: vm.vblanks || 0, tim: vm.tim.map(T => ({base: T.base, mode: T.mode, target: T.target, seenT: T.seenT, seenO: T.seenO})),
         sio: Object.assign({}, vm.sio), dicr: vm._dicr >>> 0},
    cd: C.o,
    spu: {vb0: spu.vb0, pos: spu.pos, vtag: Array.from(spu.vtag), cdN: spu.cdN, cdHold: spu.cdHold, cdIdle: spu.cdIdle, cdLL: spu.cdLL, cdLR: spu.cdLR},
    w: {roomFile, fxmPkg, scPass, inMenu, rst, rstId, gs: typeof gsSnap === 'function' ? gsSnap() : undefined,
        rc: {where: RC.where, leg: [...RC.leg], pend: [...RC.pend],
             act: [...RC.act.values()].map(s => ({b: s.b, id: s.id, clip: s.clip, f: s.f, bi: s.bi, bit: s.bit, deadAt: s.deadAt, from: s.from ? Array.from(s.from) : null}))}}};
  const raw = [[1, new Uint8Array(cpu.buffer)], [2, ram.slice(), 1], [3, vm.spad.slice()], [4, new Uint8Array(irq.buffer)], [5, new Uint8Array(tm.buffer)],
    [8, new Uint8Array(fx.vram.buffer.slice(fx.vram.byteOffset, fx.vram.byteOffset + fx.vram.byteLength)), 1], [9, s9], [10, s10, 1], [11, cd.save()],
    [12, new Uint8Array(dma.buffer)], [GST_EXT, new TextEncoder().encode(JSON.stringify(ext))], [GST_IO, vm.io.slice()]];
  if (C.sec) raw.push([GST_SEC, C.sec]);
  if (C.fifo) raw.push([GST_FIFO, C.fifo]);
  if (xa.length) raw.push([GST_XA, new Uint8Array(xa.buffer), 1]);
  const secs = [];
  for (const [tag, b, z] of raw) {
    if (!z) { secs.push([tag, 0, b]); continue; }
    const c = await deflate(b), p = new Uint8Array(4 + c.length);
    new DataView(p.buffer).setUint32(0, b.length, true); p.set(c, 4); secs.push([tag, 1, p]);
  }
  const out = new Uint8Array(8 + secs.reduce((a, s) => a + 16 + s[2].length, 0)), d = new DataView(out.buffer);
  out.set(new TextEncoder().encode(GST_MAGIC));
  let o = 8;
  for (const [tag, fl, p] of secs) { d.setUint32(o, tag, true); d.setUint32(o + 4, fl, true); d.setBigUint64(o + 8, BigInt(p.length), true); out.set(p, o + 16); o += 16 + p.length; }
  return {buf: out.buffer, info};
}
// start(): after the recomp sections went in and the CD / SPU are installed, before run(HEAD) (which returns at once:
// the save was taken at HEAD with no delay slot pending, so there is no half-drawn frame to finish).
function gstVm(X, S) {
  if (S[GST_IO]) vm.io.set(S[GST_IO].subarray(0, vm.io.length));   // GPU status, DMA, timers' registers, SIO bytes as they were
  const V = X.vm;
  vm.cycles = V.cycles; vm.nextVb = V.nextVb; vm.vblanks = V.vblanks; vm._dicr = V.dicr; vm.iov.setUint32(0xF4, V.dicr, true);
  V.tim.forEach((t, n) => Object.assign(vm.tim[n], t));
  Object.assign(vm.sio, V.sio);
  cd.unsnap(X.cd, S[GST_SEC] ? S[GST_SEC].slice() : null, S[GST_FIFO] ? S[GST_FIFO].slice() : null);
  const P = X.spu;
  spu.vb0 = P.vb0; spu.pos = P.pos; spu.vtag.set(P.vtag);
  const xa = S[GST_XA] ? new Int16Array(S[GST_XA].slice().buffer) : new Int16Array(0), n = Math.min(xa.length >> 1, spu.cdRing.length >> 1);
  spu.cdRing.fill(0); spu.cdRing.set(xa.subarray(0, n * 2)); spu.cdR = 0; spu.cdN = n; spu.cdW = n % (spu.cdRing.length >> 1);
  spu.cdHold = P.cdHold; spu.cdIdle = P.cdIdle; spu.cdLL = P.cdLL; spu.cdLR = P.cdLR;
  for (let i = 0; i < spu.vtag.length; i++) if (spu.regain) spu.regain(i);
}
// The worker's own variables that are game state and cannot be read back from RAM (everything else start() resets is a
// page option or a per-start pacing flag):
//   roomFile  the STGBG entry taken at the room's load: the stage-2 rooms 13-15 change entry with a flag set later in the
//             room, so the rule read now (roomFileNow) can name the other model set than the one the game loaded
//   fxmPkg    the last effect-package load {address, entry}; without it fxmEntry guesses by sector matching
//   scPass    the scene clock of the edited subtitles (passes of the script runner)
//   inMenu    the item menu / reader flag of the last pass (loop() reads it before the first pass recomputes it)
//   rst/rstId the room objects' restarted timelines (rstHook), so a stopped door loop keeps its pose
//   rc        BUGS 31 crawlers (re2crawl.js RC): legs hit, falls pending, and each crawler's clip, frame and blend
function gstWorker(w) {
  if (!w) return;
  if (typeof gsUnsnap === 'function') gsUnsnap(w.gs);   // play time / progress (gvmsave_w.js)
  roomFile = w.roomFile; fxmPkg = w.fxmPkg; scPass = w.scPass | 0; inMenu = !!w.inMenu; rst = w.rst || {}; rstId = w.rstId | 0;
  const r = w.rc;
  if (r) {
    RC.where = r.where; RC.leg = new Map(r.leg); RC.pend = new Set(r.pend); RC.act.clear();
    for (const s of r.act) {
      const c = rcCoords(s.b);
      if (!c) continue;
      RC.act.set(s.b, {b: s.b, id: s.id, c, clip: s.clip, f: s.f, from: s.from ? Float64Array.from(s.from) : null, bi: s.bi, bit: s.bit, deadAt: s.deadAt});
    }
  }
}

// CPU speed (the page's CPU select): VM cycles between two clock VBlanks, 400000 at 100%. The VM's clock model (2 cycles
// an instruction, 400000 a VBlank = 200k instructions) was chosen to land one VBlank mid-frame for the pad read, not
// calibrated against a console (a PSX has 565k cycles a VBlank at 1-2 cycles an instruction). C/0AD's frames need
// 775-850k cycles of work against 800k for VSync(2), so at 100% they often take a third VBlank (20-25 frames/s).
// Per-room clock (user request 2026-10-04: the speed-up "must apply to only separate two rooms", C/10D and C/160, the
// two that "slow down very noticeably", BACKLOG 31): the CPU option times a room factor, re-read every pass from the
// stage and room ids (0x800A8A5C, 0x800B4218). CLOCK.base is every other room. The page's GVM.clockTest
// {base, room: {'stage/room': k}} overrides both, for calibration.
// Measured (pane, player idle at the entrance, 15 s): each room's frames cluster tightly, so a room runs either 3
// VBlanks a frame (20 fps) or 2 (30, the game's VSync(2) cap; the console's rate in C/0AD): 160 at 100/105/108/115%
// = 20.0/20.0/28.8/29.2 fps, 10D at 100/108/115% = 20.1/20.0/29.1. No stable middle exists; 125% keeps a margin
// over both thresholds (and cannot overshoot: the game never runs faster than 2 VBlanks a frame).
// 8/0 added 2026-11-02 (user approved): 455k instructions a frame against 0/0's 246k (5 actors, 24 large room polygons
// subdivided by the HMD drivers 800480c0 / 80045af0), so it ran 3 VBlanks a frame (20 fps, 18.4 with the RE2 code).
// Measured after (muted page, 1080p, enhanced lighting, planar glass medium): 28.2 fps (2.13 VBlanks a frame) with the RE2
// code off, 21.8 with it on (the worker over its budget: 33.9 ms a pass, wall-clock VBlanks). 8/1 at 100% runs 20.1 / 19.3
// (3 VBlanks a frame) too. Replays carry the clock they were recorded on (gvmrec_w.js clk).
const CLOCK = {base: 1, room: {'12/3': 1.25, '12/4': 1.25, '8/0': 1.25}};
let cpuOpt = 1, clockRoom = null;
// Room speed-up option (F10 > Controls and play "room speed-up", default on = the table above; user 2026-11-02 "I want
// both as options"): off = CLOCK.room is ignored, every room runs at CLOCK.base x the CPU option. Live (clockRoom reset).
// A recorded message like 'cpu'; a replay runs on its own clock, which carries it (gvmrec_w.js clk.rsp; older files: on).
let roomSpeed = true;
function cpuSet(v) { v = +v; cpuOpt = v >= 1 && v <= 4 ? v : 1; clockRoom = null; clockApply(); }
function clockApply() {
  const k = dv ? dv.getInt16(0xA8A5C, true) + '/' + dv.getInt16(0xB4218, true) : '';
  if (k === clockRoom) return;
  clockRoom = k;
  vm.vblankEvery = Math.round(400000 * cpuOpt * ((roomSpeed && CLOCK.room[k]) || CLOCK.base));
}

// Death pace (measured from console footage, not from the code; page checkbox "death pace", default on). The death
// (80083F84, player state 0x800B7F6C = 3, phase 0x800A303C) counts game passes: 1+18+1+91 to the swirl, phase 4 (the
// swirl and whiteout) 61, then the fade 1+16. The VM runs them all at the game's VSync(2), 2 VBlanks a pass. The EU
// disc in DuckStation (F:/2026-10-04 07-29-21.mkv, 1:41.77 death) runs phases 0-3 in 3.73 s and the fade in 0.49 s
// (2 VBlanks), but phase 4 in 4.05 s: 4 VBlanks a pass (61 x 4 / 59.94 = 4.07 s). The death code is the same on both
// discs (EU TEST.BIN 0x17730, word for word but addresses) and has no rate change, and the footage still shows a new
// picture every 2 VBlanks in phase 4. OPEN: why the console's phase 4 passes take 4 VBlanks. Here main's VSync(2)
// (SLPS 80025D8C) asks for 4 during phase 4; death to black 6.3 -> 8.3 s, as the footage.
let diePace = true;
// The file reader (user report 2026-10-12: "the text is displayed as a transparent background text, while in the game it
// takes you to a black screen where you can read the document with the image of a document"). Picking up an item with
// flag 0x08 (ids 64-79, 0x800A116C + 8 id, +6) makes 80087784 load STAGPROG.BIN entry 20 (sectors 0x43-0x51, LZSS,
// unpacked 0xBEE4 bytes at *(0x80010050) = 0x800C0AB8: module id 13, CONPAU's item-menu program) and start it as task 1
// (80013860(1, 0x800C0BC8)) with 0x800B4048 = 3 (the item menu runs with 1); its loop is 800C0D90, 800C0E88, 8007DEF4,
// 8007E42C, yield. The worker treated only 1 as a menu, so the page kept drawing the room under the reader's own picture.
// readOver = the old view (the room behind, the reader's packets on top), an option (user request: "make this unfixed and
// transparent background reading mode an additional option").
let readHide = false;   // (VR fork) the reader's document model off its text pages, on only in VR (vrapp.js)
function readHideOn() {
  // see-through reader background (readOver) too: in VR the reader must cover the picked-up document's model (user
  // 2026-12-06 "reader doesn't cover the 3d model of the book/paper I've picked up")
  return readHide && dv.getUint8(0xB4048) === 3 && dv.getUint32(0x10050, true) === 0x800C0AB8 && dv.getUint8(0xCC408) >= 2;
}
function readHideCut(L) {
  let tp = -1;
  return L.filter(w => {
    const c = w[0] >>> 24; if (c === 0xE1) tp = w[0] & 0x1FF;
    return !((c & 0xFC) === 0x64 && w.length >= 4 && (tp & 0x1F) === 9 && (w[3] & 0x3FF) === 128 && ((w[3] >>> 16) & 0x1FF) === 70);
  });
}
let readOver = false, msgEn = true;   // msgEn: the page's Messages option is an English one (not 'jp')
// hp3d (NOT THE GAME, page option, user 2026-10-21): the power-on warning / headphones cards are drawn without their
// backdrop still (gvmfx.js fx.hpBack), and the frame carries hp = {bd: the still's brightness, st: TITLE.BIN state
// 0x8007FAF4}; the page renders the room the still was made from (7/2) under the text (gamevm.js HP3D)
let hp3d = true;
// titlePar (NOT THE GAME, page option, user 2026-10-22: the title as depth layers with a mouse parallax): the title's
// background and logo are left out of the picture (gvmfx.js fx.tpBack); the frame carries tpar = {bg, logo: brightness
// 0..1 (the fades), x/y: each layer's screen corner}, and a 'tparTex' message their texels (320x240 / 279x104 RGBA from
// VRAM, 15-bit colour x 8 as gvmfx draws it, 0 = clear) once per title showing (titlepar.js)
let titlePar = true, tparKey = '';
function tparTex(list) {
  const V = fx.vram, out = {};
  for (const [name, clut] of [['bg', 0x7F54], ['logo', 0x7F94]]) {
    const Q = list.filter(q => q.clut === clut); if (!Q.length) continue;
    const x0 = Math.min(...Q.map(q => q.P[0][0])), y0 = Math.min(...Q.map(q => q.P[0][1]));
    const w = Math.max(...Q.map(q => q.P[3][0])) - x0, h = Math.max(...Q.map(q => q.P[3][1])) - y0, rgba = new Uint8Array(w * h * 4);
    for (const q of Q) {
      const bx = (q.tp & 15) * 64, by = (q.tp >> 4 & 1) * 256, mode = q.tp >> 7 & 3, cx = (q.clut & 63) * 16, cy = q.clut >> 6;
      for (let y = q.P[0][1]; y < q.P[3][1]; y++) for (let x = q.P[0][0]; x < q.P[3][0]; x++) {
        const u = (q.UV[0][0] + x - q.P[0][0]) & 255, v = (q.UV[0][1] + y - q.P[0][1]) & 255;
        let t;
        if (mode === 0) t = V[cy * 1024 + cx + ((V[(by + v) * 1024 + ((bx + (u >> 2)) & 1023)] >> ((u & 3) * 4)) & 15)];
        else if (mode === 1) t = V[cy * 1024 + cx + ((V[(by + v) * 1024 + ((bx + (u >> 1)) & 1023)] >> ((u & 1) * 8)) & 255)];
        else t = V[(by + v) * 1024 + ((bx + u) & 1023)];
        if (!t) continue;
        const o = ((y - y0) * w + (x - x0)) * 4;
        rgba[o] = (t & 31) * 8; rgba[o + 1] = (t >> 5 & 31) * 8; rgba[o + 2] = (t >> 10 & 31) * 8; rgba[o + 3] = 255;
      }
    }
    out[name] = {x: x0, y: y0, w, h, rgba};
  }
  return out;
}
// HD item menu (NOT THE GAME, option menuHD; user 2026-10-21): while CONPAU's item menu is up (0x800B4048 == 1) the
// picture leaves its frames, bars, labels, cursor and text lines out (gvmfx.js fxMenuKind) and the page draws them as
// vectors (gvmmenu.js). A text line goes to the page when it is an item's name (matched on the JP name table
// 0x800A7120, the page sets the English one) or the font's Latin letters and digits ("Return"); anything else stays the
// game's own glyphs. With Japanese messages only the Latin lines go.
let menuHD = false, menuNames = null, menuWide = true;
let hudSplit = false;   // NOT THE GAME (hudedit.js, F10 > HUD): the play HUD drawn apart (gvmfx.js fx.hudA / hudC) so the page can hide, scale and move it
// HD map text (NOT THE GAME, option mapHD, 2026-11-02): the pause map's place name, floor, N / S and EXIT letters are left
// out of the picture and drawn by the page in their typeface (gvmfx.js fxMapKind, maptext_data.js, gvmmenu.js mapHDDraw)
let mapHD = false;
const MENU_LAT = new Set([0, 1, 22, 23, 24, 25, 26, 27, 56, 58, 59]);
for (let c = 12; c <= 21; c++) MENU_LAT.add(c);
for (let c = 29; c <= 54; c++) MENU_LAT.add(c);
for (let c = 61; c <= 86; c++) MENU_LAT.add(c);
function menuText(codes) {
  if (codes.every(c => MENU_LAT.has(c))) return {codes};
  if (!msgEn) return null;
  if (!menuNames) {
    menuNames = new Map();
    for (let id = 0; id < 80; id++) {
      const q = dv.getUint32(0x0A7120 + id * 4, true) & 0x1FFFFF, w = [];
      if (!q || q >= 0x200000) continue;
      for (let i = 0; i < 40; i++) { const c = dv.getUint16(q + i * 2, true); if (c === 0xFFFF) break; w.push(c); }
      if (w.length && !menuNames.has(w.join(','))) menuNames.set(w.join(','), id);
    }
  }
  const id = menuNames.get(codes.join(','));
  return id === undefined ? null : {id};
}
// BUGS 3: voice lines whose script window (op 0x63 a2, VBlanks) mutes words the track still holds (tools/vm/xa_cutoff_sweep.js).
// 'track_channel': [the game's a2, the whole line: (wav end 4.11 s + 0.5 s) * 60]. 14/0 entry 5, XA_4_0's second phrase
// at 2.3-3.6 s; the game's 150 VBlanks (2.5 s) fade it out, on the console too.
const XA_RUN = {'4_0': [150, 277]};
let xaFull = true, scEntry = -1, scEntryP = -1;
// The item menu's action words in English (user 2026-11-29 "why there are japanese menu sections": 装備 組合せ 調べる
// CANCEL with the HD item menu off). The menu's sprite page 0x1B (704,256 64x112, CONPAU.BIN entry 13 TIM 48) reaches
// VRAM through LoadImage 80035DB4(rect, pixels); EU and JP pages differ only in the five label sprites (rows 80..111),
// so while English messages are on, those rows of the source are the EU disc's own (models/menu_lbl_eu.bin, import
// pipeline gs_menulbl_eu.py; the same CLUT 320,483). No file (no EU disc): the JP words stay. The unpacked source is
// rebuilt each time the menu loads the page, so Japanese messages get the JP rows back on the next opening.
// A file of rows 32..111 (gs_menulbl_eu.py since 2026-12-03) also carries the top tabs: the EU disc's equal the JP ones.
let menuLbl;
function menuLblHook() {
  const prev = vm.hooks.get(0x80035DB4);
  vm.hooks.set(0x80035DB4, v => {
    const R = (v.r[4] >>> 0) & 0x1FFFFC;
    if (msgEn && R && dv.getInt16(R, true) === 704 && dv.getInt16(R + 2, true) === 256 && dv.getInt16(R + 4, true) === 64 && dv.getInt16(R + 6, true) === 112) {
      if (menuLbl === undefined) {
        try { const x = new XMLHttpRequest(); x.open('GET', 'models/menu_lbl_eu.bin?v=1', false); x.responseType = 'arraybuffer'; x.send(); menuLbl = x.status === 200 && (x.response.byteLength === 4096 || x.response.byteLength === 10240) ? new Uint8Array(x.response) : null; }
        catch (e) { menuLbl = null; }
      }
      if (menuLbl) ram.set(menuLbl, ((v.r[5] >>> 0) & 0x1FFFFF) + (menuLbl.length === 10240 ? 32 : 80) * 128);   // 10240: rows 32..111, the tab strip too (the Russian disc translates Item/File/Map/Exit)
    }
    return prev ? prev(v) : true;
  });
}
// COMB -> COMBINE (NOT THE GAME, with option menuWide; user 2026-11-29 "also finish comb inscription to spell combine").
// The label is painted in the list box texture (page 0x1A = VRAM 640,256, 4bpp, CLUT 368/489; box at uv 0,120): COMB
// in rows v 128..133, letters C 169-174, O 176-181, M 183-191, B 193-198 (index f = white, c = edge, 8 = the bar's
// grey). This font has no I or N anywhere, so I is the 2-px stem every letter uses and N is built from M's strokes
// (left stem, M's diagonal, right stem); E is SELECT's E (rows 177..182, u 176-181). They go at u 200 (I), 203 (N),
// 211 (E) with the same 1 px gaps, written into the LoadImage source (libgpu LoadImage 80035DB4) that covers them.
const COMB_INE = [
  'ff8fff88ff8ffffff',
  'ff8fffc8ff8ff8888',
  'ff8ffcf8ff8fffff8',
  'ff8ff8fcff8ff8888',
  'ff8ff8cfff8ff8888',
  'ff8ff88fff8ffffff'];
function combHook() {
  const prev = vm.hooks.get(0x80035DB4);
  vm.hooks.set(0x80035DB4, v => {
    const R = (v.r[4] >>> 0) & 0x1FFFFC;
    if (menuWide && R) {
      const rx = dv.getInt16(R, true), ry = dv.getInt16(R + 2, true), rw = dv.getInt16(R + 4, true), rh = dv.getInt16(R + 6, true), src = (v.r[5] >>> 0) & 0x1FFFFF;
      if (rx <= 640 + 50 && rx + rw >= 640 + 54 && ry <= 256 + 128 && ry + rh >= 256 + 134 && dv.getUint16(((256 + 128 - ry) * rw + 640 + 42 - rx) * 2 + src, true) !== undefined) {
        for (let r = 0; r < 6; r++) for (let j = 0; j < 17; j++) {
          const u = 200 + j, a = src + ((256 + 128 + r - ry) * rw + 640 + (u >> 2) - rx) * 2, sh = (u & 3) * 4;
          dv.setUint16(a, (dv.getUint16(a, true) & ~(15 << sh)) | (parseInt(COMB_INE[r][j], 16) << sh), true);
        }
      }
    }
    return prev ? prev(v) : true;
  });
}
function diePaceHook() {
  const prev = vm.hooks.get(0x80025D8C);
  vm.hooks.set(0x80025D8C, v => {
    if (diePace && v.r[4] === 2 && dv.getInt32(0xB7F6C, true) === 3 && dv.getInt32(0xA303C, true) === 4) v.r[4] = 4;
    return prev ? prev(v) : true;
  });
}

// The VSync wait (libetc VSync's v_wait, SLPS 80025F04): 80025F2C-80025F88 spins on the VBlank counter 0x8005BA8C, one
// 14-instruction pass a turn (lw/addiu/sw the timeout word at 16(sp), compare it with v1 = -1, lw the counter, slt with
// a0 = the target count, bne back). Measured in C/0AD (tools/vm/prof.js): 97k of 487k steps a frame, a fifth of the
// worker's time, were these turns. Nothing in them touches a device and the root counters are read lazily from the
// cycle count, so whole turns are skipped up to the next clock VBlank or device event: the timeout word, cycles and
// steps advance as if they ran, and the last turns run normally, so the IRQ lands where it did (cycle-exact).
function idleInstall() {
  const m = vm.ram32;
  if (!m || m[0x25F2C >> 2] !== (0x8FA20010 | 0) || m[0x25F78 >> 2] !== (0x8C42BA8C | 0) || m[0x25F84 >> 2] !== (0x1440FFE9 | 0)) return;
  vm.idleAt = 0x80025F2C;
  vm.idleFn = (vm, maxSteps) => {
    const r = vm.r, d = vm.dv, w = (r[29] + 16) & 0x1FFFFF;
    if (r[3] !== -1 || d.getInt32(0x5BA8C, true) >= r[4]) return;          // not waiting (or not entered from 80025F28)
    const to = d.getInt32(w, true), lim = Math.min(vm.nextVb ?? Infinity, vm.evAt);
    const k = Math.min(Math.floor((lim - vm.cycles) / 28) - 2, to - 1, Math.floor((maxSteps - vm.steps) / 14) - 2);
    if (!(k > 0)) return;
    d.setInt32(w, to - k, true); vm.cycles += 28 * k; vm.steps += 14 * k; vm.idleN = (vm.idleN || 0) + 14 * k;
  };
}

// ---- Viewer-mode sound (sound box): the game's own sound library on the VM, without the game. A savestate gives RAM with
// libsnd initialised (SLPS 80011914) and TEST.BIN resident; nothing runs but the calls below, and the sequencer tick
// SsSeqCalledTbyT (8001A07C, the VSync callback SsStart installs: SsSetTickMode(0x1000)) once per 59.94 Hz tick.
//   music: TEST.BIN 8008FE4C, the room load's own music step: id = (0x800A49B8[stage])[room * 4] (s16, -1 none; the
//          second s16 is not read there, open), NOISE.BIN package 0xE6 + id, VAB id 7, one SEQ (or two for ids 0 1 3 4 6
//          10 11 14-17 19 20 28 31 33). The id unchanged keeps the music playing. Then 80012720(n) plays SEQ n looped
//          at the BGM volume; play starts SEQ 0 (8/1 measured), STAGPROG switches to SEQ 1 on its own events (open).
//   room bank: 80011F44(6, 0x800A2AD4[stage] + room + 0x10E, 0x800C0AC0) as 800818C4 does.
//   one-shot: 80080EEC(slot, id, l, r) (SsUtKeyOnV at the SE volume).
// Both loaders read NOISE.BIN through 800115A8(name, loc, table, index, dst) = CdRead of sectors [t[i], t[i+1]) from
// the file's CdlLOC: that call is done here from the served disc (no CD drive, no interrupts: SR IEc is cleared).
//   enemies: below sndRoom (the room's enemy banks, stand-in actors, 80081010 / 80081B74 and the positional channels).
// messages: snd {cmd: 'boot', slot} | {cmd: 'room', stage, room, seq, foes, hdr} | {cmd: 'foes', foes, hdr} | {cmd: 'seq', n} | {cmd: 'se', slot, id, l, r} | {cmd: 'step', surf, spd} |
//   {cmd: 'foe', k, beh, pos, p, id | set, slot} | {cmd: 'foevoice', k, beh, pos, p, id} | {cmd: 'foepos', p, a} | {cmd: 'stop'}
let snd = null;
const SND_RET = 0x80000080;            // the exception vector: never reached by a call, so run() stops there
function sndCall(fn, args) {
  const r = vm.r, keep = r.slice();
  args = args || [];
  for (let i = 0; i < 4; i++) r[4 + i] = args[i] | 0;
  r[29] = snd.sp; for (let i = 4; i < args.length; i++) vm.dv.setUint32((snd.sp + 16 + (i - 4) * 4) & 0x1FFFFC, args[i] >>> 0, true);
  r[31] = SND_RET; vm.pc = fn >>> 0; vm.delay = null;
  vm.run(SND_RET, 2e7);
  const v = r[2]; r.set(keep); return v;
}
function sndRead(v) {                  // 800115A8: the package into RAM, v0 = its length in words
  const r = v.r, d = vm.dv, bcd = x => (x >> 4) * 10 + (x & 15);
  if (VT.saved || Object.keys(VT.on).length) vtCall(v);   // beta content (VT): a beta bank by its table entry (F10 Music preview)
  const loc = (r[5] >>> 0) & 0x1FFFFF, tab = ((r[6] >>> 0) & 0x1FFFFF) + r[7] * 4, dst = d.getUint32((r[29] + 16) & 0x1FFFFC, true) & 0x1FFFFF;
  const lba = (bcd(ram[loc]) * 60 + bcd(ram[loc + 1])) * 75 + bcd(ram[loc + 2]) - 150;
  const t0 = d.getUint32(tab, true), t1 = d.getUint32(tab + 4, true);
  for (let k = t0; k < t1; k++) ram.set(sector(lba + k).subarray(24, 24 + 2048), (dst + (k - t0) * 2048) & 0x1FFFFF);
  r[2] = ((t1 - t0) << 11) >> 2;
  vtRestore();
}
async function sndBoot(m) {
  const [pst, bios] = await Promise.all([fetch(`/recomp/save/${m.slot}`), fetch('/recomp/bios')]);
  if (!pst.ok || !bios.ok) throw new Error(`recomp save ${m.slot} or BIOS not served (run serve.py)`);
  const S = await parsePst(await pst.arrayBuffer());
  ram = new Uint8Array(0x200000); ram.set(S[2].subarray(0, 0x200000));
  vm = new MipsVM(ram); vm.spad.set(S[3].subarray(0, 0x400)); vm.rom = new Uint8Array(await bios.arrayBuffer());
  const c = new DataView(S[1].buffer, S[1].byteOffset, S[1].byteLength), u = i => c.getUint32(i * 4, true) | 0;
  for (let i = 0; i < 32; i++) vm.r[i] = u(i);
  vm.r[0] = 0; for (let i = 0; i < 32; i++) vm.cop0[i] = u(35 + i);
  vm.cop0[12] &= ~1;                   // interrupts off: only the calls below run
  if (S[12] && S[12].length >= 92) {
    const d = new DataView(S[12].buffer, S[12].byteOffset, S[12].byteLength);
    for (let i = 0; i < 7; i++) for (let k = 0; k < 3; k++) vm.iov.setUint32(0x80 + i * 16 + k * 4, d.getUint32((i * 3 + k) * 4, true), true);
    vm.iov.setUint32(0xF0, d.getUint32(84, true), true);
  }
  dv = new DataView(ram.buffer);
  vm.nextVb = null; vm.rtVb = false; vm.vbWall = false; vm.jit = true;
  spu = spuInstall(vm); spu.onKon = sndChannel(dv); spu.hq = m.hq !== false; spu.enh = !!m.mix; spuRoom(m.walls);
  spu.load(S[9], S[10]);
  vm.hooks.set(0x800115A8, sndRead);
  // SpuIsTransferCompleted: the DMA here is synchronous; its wait polls a BIOS event an interrupt would set. Its completion
  // store _spu_inTransfer (0x80059F18) = 1 is kept: without it the flag stayed 0 after every SsVabTransBody and the next
  // SsVabOpenHead returned -1 (the church's room bank 6 failed to open once it was closed before the music loaded).
  vm.hooks.set(0x80019BCC, v => { v.dv.setUint32(0x59F18, 1, true); v.r[2] = 1; });
  // the calls' stack: just under the save's own (0x801FF7F0 in play). Not lower: libsnd's bank headers sit at 0x801F8300 +
  // up to 0x64E0 (80011914), and a stack 8 KB down was overwritten by the room bank's header
  snd = {sp: ((vm.r[29] >>> 0) - 0x200) & ~7, next: performance.now(), id: -2, stage: -1, room: -1, seq: 0, foes: '', bank: {}, vb: 0};
  sndCall(0x8001E8AC, [0]); spu.silence();   // SsUtAllKeyOff: whatever the save was playing, and its reverb, does not ring on
  mirrorOn(); on = true; sndLoop();
  postMessage({type: 'sndReady'});
}
// The room load's music calls, in order (sndRoom m.ops: sound.js sndLoadOps, from controls.js navMusLoadSet or
// models/music.json). keep = 8008FE4C kept the music (below).
//   ['normal', i, v]  each stage module's copy of one function (STG3 800EFED0, STG0 800F0154, ...; STG5 800EF9D0 has
//                     i = v = 1): 0x80063608 != 0, or the loaded music 0x8006360C != 800902E4(the room left) -> 0x80063608
//                     = v, 80012720(i). On a kept door neither holds, so it calls nothing; else it plays
//   ['stop', i]       80012914(i); i < 0 = the index in 0x80063608     ['stopm'] the same, only when 0x80063608 != 0
//   ['m608', v]       0x80063608 = v                                  ['play', i] 80012720(i)
//   ['vol', i, v, n]  SsSeqSetVol(handle i, v, v) + SsSeqPlay(handle i, 1, n) (STG0 0/2: sequence 0 at 70, 3 times)
//   ['keyv', voice, prog, tone, note, fine, l, r]  8001FADC(voice, the music VAB 0x8006360A, prog, ...) (STG12 12/8)
// A sequence whose handle (0x80063600 + 2i) is -1 is not started (80012720 checks only the VAB).
function sndOps(ops, keep) {
  const P = snd.play || (snd.play = []), add = i => { if (!P.includes(i)) P.push(i); }, del = i => { const k = P.indexOf(i); if (k >= 0) P.splice(k, 1); };
  const m608 = () => dv.getInt16(0x63608, true), h = i => i === 0 || i === 1 ? dv.getInt16(0x63600 + 2 * i, true) : -1;
  const play = i => { if (h(i) >= 0) { sndCall(0x80012720, [i]); add(i); } };
  for (const o of ops) {
    const c = o[0], a = o[1] | 0;
    if (c === 'normal') { if (!keep || m608() !== 0) { dv.setInt16(0x63608, o[2] | 0, true); play(a); } }
    else if (c === 'stop' || (c === 'stopm' && m608() !== 0)) { const s = c === 'stopm' || a < 0 ? m608() : a; sndCall(0x80012914, [s]); del(s); }
    else if (c === 'm608') dv.setInt16(0x63608, a, true);
    else if (c === 'play') play(a);
    else if (c === 'vol') { if (h(a) >= 0) { sndCall(0x8001E53C, [h(a), o[2] | 0, o[2] | 0]); sndCall(0x8001D8AC, [h(a), 1, o[3] | 0]); add(a); } }
    else if (c === 'keyv') sndCall(0x8001FADC, [a, dv.getInt16(0x6360A, true), o[2] | 0, o[3] | 0, o[4] | 0, o[5] | 0, o[6] | 0, o[7] | 0]);
  }
}
function sndRoom(m) {
  const foes = (m.foes || []).join(',') + '/' + (m.hdr | 0), door = m.stage !== snd.stage || m.room !== snd.room, moved = door || foes !== snd.foes;
  // seq -1: the room load's own music calls (m.ops, sndOps above; the module's normal music without a table entry), else
  // the one sequence picked in the panel
  const game = (m.seq | 0) < 0, ops = game ? (Array.isArray(m.ops) ? m.ops : [['normal', 0, 0]]) : [['play', m.seq | 0]], key = JSON.stringify(ops);
  if (!moved && key === snd.seqKey) return;
  // The banks are closed before the music bank opens, as the game orders it (stage load 80090910: 800812AC closes banks
  // 2-6 at step 3, the music 8008FE4C at step 8, bank 6 at step 9). A door does the same (VM, tools/vm/bankdoor.js:
  // 800812AC, the music, then the spawner 80074980 loads the enemy banks, then bank 6).
  // The other way round the music's SpuMalloc ran while the old room bank still held the free block before the top one,
  // and the church music (0x27080 bytes) went to 0x54450..0x7B4D0, over the reverb work area from 0x79020: the echo
  // played sample data as noise on a cold start (0.1 s rms 1697 with no voice sounding).
  if (moved) sndCall(0x800812AC);
  const tab = dv.getUint32((0x800A49B8 + 4 * m.stage) & 0x1FFFFF, true) & 0x1FFFFF, id = m.stage >= 0 && m.stage < 18 ? dv.getInt16(tab + 4 * m.room, true) : -1;
  // 8008FE4C's own test: the same music with 0x80063608 == 0 keeps the bank and whatever plays (a door inside one stage,
  // or a room picked in the same stage). The room's load calls still run after it: a room with none (music.json []: 0/3,
  // 3/16, 12/8 ...) goes on with the last room's music, as the game does through a door. Cold arrivals (music.json
  // was measured so) and any other door reload it.
  const keep = game && door && snd.stage >= 0 && id >= 0 && id === snd.id && dv.getInt16(0x63608, true) === 0;
  const run = door || key !== snd.seqKey || id !== snd.id;
  if (run && !keep) {
    for (let a = 0; a < 2; a++) { const h = dv.getInt16(0x63600 + a * 2, true); if (h >= 0) sndCall(0x8001DFCC, [h]); }   // SsSeqStop
    // A cut to a room with other music stands for a door: in the game the old notes release (~1.5 s after SsSeqStop) and
    // the old room's effects end during the door animation, before the new music starts. Here the cut is instant, so that
    // time is taken as passed: every voice silenced. Without it the previous music's release tail played over the new
    // room (church 0/0 after 1/0: first 0.1 s rms 4082 / peak 15581 against 1697 / 9173 from a cold start). A kept door
    // leaves everything sounding, as in the game.
    if (snd.stage >= 0 && door) { sndCall(0x8001E8AC, [0]); spu.silence(); }
    snd.play = []; snd.fade = null;
    if (id >= 0) {
      dv.setUint32(0xB4EB0, m.stage, true); dv.setUint32(0xB4130, m.room, true);
      if (id !== snd.id || door) { dv.setInt16(0x6360C, -2, true); sndCall(0x8008FE4C); }
    }
  }
  snd.id = id; snd.seq = m.seq | 0; snd.seqKey = key;
  if (moved) {
    sndFoeBanks(m);
    const base = dv.getInt32((0x800A2AD4 + 4 * m.stage) & 0x1FFFFF, true);
    sndCall(0x80011F44, [6, base + m.room + 0x10E, 0x800C0AC0]);
    snd.stage = m.stage; snd.room = m.room; snd.foes = foes;
  }
  // the stage module's load switch runs after the banks (80090910), so its calls come last
  if (run && id >= 0) sndOps(ops, keep);
  postMessage({type: 'sndRoom', stage: m.stage, room: m.room, music: id, seqs: dv.getInt16(0x63602, true) >= 0 ? 2 : id >= 0 ? 1 : 0, seq: snd.seq, play: snd.play || [], foeBank: snd.bank, keep, m608: dv.getInt16(0x63608, true)});
}
// The stage modules' positional sounds share one body (STG0 800F0DA4, STG7 800EFD90, STG12 800F15E8): the distance
// 8007C4D0(the player 0x800A89C8, point) - 1000, over 0x80063598, clamped to 255 only from above (as a short), then
// 80012AD8(0, 255 - it) -> the pair / 64 (toward zero) = l, r
function sndPosLR(x, y, z) {
  const b = snd.sp + 0x40, o = b & 0x1FFFFF, q = (snd.sp + 0x50) & 0x1FFFFF, s16 = v => (v << 16) >> 16;
  dv.setInt32(o, x | 0, true); dv.setInt32(o + 4, y | 0, true); dv.setInt32(o + 8, z | 0, true);
  let v = Math.trunc((s16(sndCall(0x8007C4D0, [0x800A89C8, b])) - 1000) / dv.getInt32(0x63598, true)) | 0;
  if (s16(v) > 255) v = 255;
  sndCall(0x80012AD8, [0, s16(255 - v), snd.sp + 0x50]);
  return [Math.trunc(dv.getInt16(q, true) / 64), Math.trunc(dv.getInt16(q + 2, true) / 64)];
}
// m: {p, at: [x, y, z], op}. op 'seqvol' {i}: handle i >= 0 -> SsSeqSetVol(handle, l, r) (STG0 800F0DA4, 0/4);
// 'vvol' {v, gate}: gate 'vab' = the music VAB 0x8006360A >= 0 (STG12 800F15E8, 12/8), 'kon' = 80019A7C(1 << v) == 1
// (STG7 800EFD90(1), 7/1) -> 80020E48(v, l, r); 'se' {slot, id, v}: 80080F68(slot, id, l, r, v) (800EFD90(0)).
// The every-4th-frame gate (0x800635A0 & 3) is the caller's.
function sndPos(m) {
  sndListener(m.p);
  const q = m.at || [0, 0, 0];
  if (m.op === 'seqvol') { const h = dv.getInt16(0x63600 + 2 * (m.i & 1), true); if (h >= 0) { const [l, r] = sndPosLR(q[0], q[1], q[2]); sndCall(0x8001E53C, [h, l, r]); } }
  else if (m.op === 'vvol') {
    if (m.gate === 'vab' ? dv.getInt16(0x6360A, true) >= 0 : sndCall(0x80019A7C, [1 << (m.v | 0)]) === 1) { const [l, r] = sndPosLR(q[0], q[1], q[2]); sndCall(0x80020E48, [m.v | 0, l, r]); }
  } else if (m.op === 'se') { const [l, r] = sndPosLR(q[0], q[1], q[2]); sndCall(0x80080F68, [m.slot | 0, m.id | 0, l, r, m.v | 0]); }
}
// ---- Enemy sounds in viewer mode: the records' 80081010 / 80081B74 calls on the game's own code.
// Banks: the spawner 80074980, per entry of the chosen spawn group in list order (m.foes = their behaviours; an entry
// after the first reads 0x22 / 0x23 as 0x10): 8008E440 binds the record to an ENEMPROG bank (0x11 -> 0x10, 0x0E ->
// 0x0D, 0x17 -> 0x16, < 0x0B -> 0, the zombie record; >= 0x32 is no enemy). A type already bound keeps its bank; a new
// one takes bank 1 if free, else bank 0 (table 0x800B7DF0, cleared per room: VM 9/2 door, zombies alone -> bank 1).
// Then 80081320(bank, behaviour): zombies get the common bank (slot 2, package 0x1A) and two voice banks (slots
// bank+3 / bank+4, the variant from the high / low nibble of *0x800B87F8 = byte 0 of the chosen group's header, which
// 8007467C leaves it pointing at; 0xF = random by the weights at 0x800A2AB4); any other record slot bank*2+3 =
// package 0x800A2A2C[behaviour] + 0x14, if that is >= 0. Behaviour > 0x21 loads nothing.
// Actors: 80081010 and 80081B74 read the actor's bank +0x84E, its distance +0x868 (8007FDEC: the player at
// 0x800A89C8/D0 to the actor +0x198/+0x1A0 plus its root coordinate's t x / z, +0x388 -> +0x18/+0x20) and, for the
// positional channels, +0x198 and the player's rotation +0x44 / yaw +0x46 (800852B8). Each viewer actor gets a
// stand-in record in ENEMPROG's code area (0x800F8000, never run here; 29 of them), indexed by its spawn entry.
const SND_FOE = 0x800F8000, SND_FOE_ST = 0x8C4, SND_FOE_N = 29, SND_HDR = SND_FOE + SND_FOE_N * SND_FOE_ST;
function sndFoeBeh(b, i) {
  if (i > 0 && (b === 0x22 || b === 0x23)) b = 0x10;
  return b === 0x11 ? 0x10 : b === 0x0E ? 0x0D : b === 0x17 ? 0x16 : b < 0x0B ? 0 : b;
}
function sndFoeBanks(m) {
  const bank = {}, used = [-1, -1];
  (m.foes || []).forEach((b0, i) => {
    if (b0 >= 0x32) return;
    const b = sndFoeBeh(b0, i);
    if (b in bank) return;
    const k = used[1] < 0 ? 1 : used[0] < 0 ? 0 : -1;
    if (k < 0) return;
    used[k] = b; bank[b] = k;
    dv.setUint16(SND_HDR & 0x1FFFFF, (m.hdr | 0) & 0xFFFF, true); dv.setUint32(0xB87F8, SND_HDR, true);
    sndCall(0x80081320, [k, b]);
  });
  snd.bank = bank; snd.used = used; snd.foeList = (m.foes || []).slice();
}
// A spawn group switch inside the room (sound.js sndFoeGroup): 80075FE8 per spawn record of type < 0x32, from STG17's
// spawn state machine (0x800A1460), runs only 8008E440's pick - a bank already holding the type, else bank 1 if its used
// flag 0x800B7DF6 is clear, else bank 0 if 0x800B7DF2 is, else -1 - and writes the used flag, the type and +0x84E. No
// flag clear and no 80081320 (its only caller is 80074980): the sound banks stay as the room entry loaded them, so a new
// type rides the slot of the bank it was given (0x21 given bank 0 -> its rule's slot 5, which holds the entry's bank 1).
// -1 (both banks used): +0x84E = -1 and the table write lands at 0x800B7DEC / EE (not modelled; OPEN which slot the
// actor's sounds then reach). From the fork (re-demo, 2026-10-05).
function sndFoesMid(m) {
  const bank = snd.bank || (snd.bank = {}), used = snd.used || (snd.used = [-1, -1]);
  (m.foes || []).forEach((b0, i) => {
    if (b0 >= 0x32) return;
    const b = sndFoeBeh(b0, i);
    if (b in bank) return;
    const k = used[1] < 0 ? 1 : used[0] < 0 ? 0 : -1;
    if (k >= 0) used[k] = b;
    bank[b] = k;
  });
  snd.foes = (m.foes || []).join(',') + '/' + (m.hdr | 0); snd.foeList = (m.foes || []).slice();
}
// the player (the listener): position and yaw in game units
function sndListener(p) {
  if (snd) snd.earUp = p[4] | 0;                       // Steam Audio's ear height above p (spuSa), not the game's
  dv.setInt32(0xA89C8, p[0] | 0, true); dv.setInt32(0xA89CC, p[1] | 0, true); dv.setInt32(0xA89D0, p[2] | 0, true);
  dv.setInt16(0xA89F4, 0, true); dv.setInt16(0xA89F6, p[3] & 0xFFF, true); dv.setInt16(0xA89F8, 0, true);
}
// stand-in k at (x, y, z) for behaviour b (its spawn behaviour), root coordinate offset (tx, tz); returns its address,
// or 0 (no bank, or past 29)
function sndFoeRec(k, b, x, y, z, tx, tz) {
  const bk = snd.bank && snd.bank[sndFoeBeh(b, 1)];
  if (bk === undefined || !(k >= 0 && k < SND_FOE_N)) return 0;
  const A = SND_FOE + k * SND_FOE_ST, o = A & 0x1FFFFF;
  dv.setInt32(o + 0x18, tx | 0, true); dv.setInt32(o + 0x20, tz | 0, true); dv.setUint32(o + 0x388, A, true);   // its own root coordinate
  dv.setInt32(o + 0x198, x | 0, true); dv.setInt32(o + 0x19C, y | 0, true); dv.setInt32(o + 0x1A0, z | 0, true);
  dv.setInt16(o + 0x84E, bk, true);
  sndCall(0x8007FDEC, [A]);
  return A;
}
// m: {k, beh, pos: [x, y, z, tx, tz], p: [x, y, z, yaw], id} = 80081010(actor, id), or set: [a1, a2] = 80081B74(actor, a1, a2).
// slot: the explicit-slot forms 80081104(actor, slot, id) / 80081990(actor, slot, a1, a2); slot -1 = record 0x21's
// rule: 3, or 5 when +0x84E is 0 (its MIPS 800F8B44 / 800F8B64; 80081010 itself plays slot +0x84E * 2 + 3); -2 / -3 =
// record 0x00's voice, slot +0x84E + 3 + parity (0 / 1: the spawn entry's +0x314 & 1; 800F8560 / 800F85BC)
function sndFoe(m) {
  sndListener(m.p);
  const q = m.pos, A = sndFoeRec(m.k, m.beh, q[0], q[1], q[2], q[3], q[4]);
  if (!A) return;
  if (m.slot != null) {
    const bk = dv.getInt16((A + 0x84E) & 0x1FFFFF, true);
    const slot = m.slot >= 0 ? m.slot : m.slot === -1 ? (bk === 0 ? 5 : 3) : bk + 3 + (-2 - m.slot);
    if (m.set) sndCall(0x80081990, [A, slot, m.set[0], m.set[1]]); else sndCall(0x80081104, [A, slot, m.id]);
  } else if (m.set) sndCall(0x80081B74, [A, m.set[0], m.set[1]]); else sndCall(0x80081010, [A, m.id]);
}
// m: {k, beh, pos, p, id, frames}: record 0x1E's looping voice 800F8460(id, frames, actor) (port1e.js): stop the
// previous one (8001F994), take voice 16 or 17, whichever is free (80019A7C), volume from the distance (8007FDE0) past
// 1000, and 80080F68(slot +0x84E * 2 + 3, id, l, r, voice). id -1 = 800F8688 / 800F862C at 0 (8001FE38(voice)); the
// frame count stays in the record (rec1e.js VoiceTick). snd.voice[k] = the actor's +876 / +884.
function sndFoeVoice(m) {
  const L = snd.voice || (snd.voice = {}), st = L[m.k] || (L[m.k] = {v: -1, p: 0});
  if (m.id < 0) { if (st.v !== -1) { sndCall(0x8001FE38, [st.v]); st.v = -1; } return; }
  sndListener(m.p);
  const q = m.pos, A = sndFoeRec(m.k, m.beh, q[0], q[1], q[2], q[3], q[4]);
  if (!A) return;
  const s2 = dv.getInt16((A + 0x84E) & 0x1FFFFF, true) * 2 + 3, s16 = x => (x << 16) >> 16;
  if (st.v !== -1) sndCall(0x8001F994, [st.v, dv.getInt16(0x63F58 + s2 * 12, true), (st.p & 0xFF) >> 4, st.p & 15, 60]);
  st.v = sndCall(0x80019A7C, [0x10000]) === 0 ? 16 : sndCall(0x80019A7C, [0x20000]) === 0 ? 17 : -1;
  if (st.v < 0) return;
  let l, r;
  if (sndCall(0x8007FDE0, [A]) < 1001) l = r = Math.trunc(dv.getInt16(0x63546, true) * 127 / 100);
  else {
    let v = Math.trunc((sndCall(0x8007FDE0, [A]) - 1000) / dv.getInt32(0x63598, true)) | 0;
    if (!(s16(v) < 255)) v = 255;
    const o = (snd.sp + 24) & 0x1FFFFF;
    sndCall(0x80012AD8, [0, s16(255 - v), snd.sp + 24]);
    l = Math.trunc(dv.getInt16(o, true) / 64); r = Math.trunc(dv.getInt16(o + 2, true) / 64);
  }
  sndCall(0x80080F68, [s2, m.id, l, r, st.v]);
  st.p = m.id;
}
// m: {p, a: [[k, beh, x, y, z, tx, tz], ..]}: every frame, so the positional channels follow (80081D5C reads +0x868 and the yaw)
function sndFoePos(m) {
  sndListener(m.p);
  for (const e of m.a) sndFoeRec(e[0], e[1], e[2], e[3], e[4], e[5], e[6]);
}
function sndLoop() {
  if (!on || !snd) return;
  const now = performance.now(); let n = 0;
  try {
    while (snd.next <= now && n < 30) {
      vm.vblanks = (vm.vblanks || 0) + 1; spu.sync();
      // the game's VBlank handler 80010F20 in stereo (0x800634C5): 80012A18 checks one of the 3 positional channels a
      // VBlank (round robin) and frees it when its voice has ended; 800135E4 returns the busy mask, stored to 0x8006359E
      // (80010F84) for 80081B74's free-channel search. Without it the 3 channels fill and stay full.
      if (ram[0x634C5]) { sndCall(0x80012A18); dv.setUint16(0x6359E, sndCall(0x800135E4) & 0xFFFF, true); }
      sndCall(0x8001A07C);
      // 80081D5C, once a game frame (the main loop 800807B4; VSync(2) = every second VBlank): the busy channels' volume
      // from the actor's distance and their pan from the player's turn since the key-on
      if ((snd.vb = (snd.vb + 1) & 1) === 0) {
        if (dv.getUint16(0x6359E, true)) sndCall(0x80081D5C);
        // viewer mode only (game mode runs the whole loop): a stage switch's wait on the fade (STG0 800F09A4 room 2:
        // 800124F0() == 0 -> 80012914(1), 0x80063608 = 0, 80012720(0)), then 800123D8, the fade's step once a frame
        // (8006F8CC; 0x800635F0 / F2 = the volume, F6 the counter, F8 the step: a no-op at volume 0)
        if (snd.fade && sndCall(0x800124F0) === 0) {
          const F = snd.fade; snd.fade = null;
          const P = snd.play || (snd.play = []), s = F[0] < 0 ? dv.getInt16(0x63608, true) : F[0];
          sndCall(0x80012914, [s]); snd.play = P.filter(x => x !== s);
          if (F[2] >= 0) { dv.setInt16(0x63608, F[1] | 0, true); sndCall(0x80012720, [F[2] | 0]); if (!snd.play.includes(F[2] | 0)) snd.play.push(F[2] | 0); }
          postMessage({type: 'sndMusic', play: snd.play, m608: dv.getInt16(0x63608, true)});
        }
        sndCall(0x800123D8);
      }
      snd.next += 1000 / 59.94; n++;
    }
    if (now - snd.next > 500) snd.next = now;
    if (n) { spu.sync(); if (spu.log) mirrorOut(); else { const p = spu.take(); if (p) postMessage({type: 'pcm', pcm: p}, [p.buffer]); } }
  } catch (e) { on = false; crashPost(e); postMessage({type: 'error', message: e.message}); return; }
  setTimeout(sndLoop, Math.max(1, snd.next - performance.now()));
}
// F10 Music preview (NOT the game; musicpick.js runs a sound box of its own for it, never the game's worker): retail
// music m.id from its own bank, or the demo's bank in its place (VT betaMus<id>), as the room load plays it: banks
// closed (800812AC), 8008FE4C loads bank 0xE6 + id (stage 0 room 0's table entry stands in for the id while it runs),
// then 80012720(0) = SEQ 0 looped at the BGM volume m.bgm (0x80063544, the game's music volume; < 0 keeps the save's).
// m.id < 0 stops. The 3-part beta banks take the 3-part case as in the game (vtHooks).
function sndPreview(m) {
  VT.on = {betaMusPer: true}; if (m.beta) VT.on['betaMus' + (m.id | 0)] = true; vtHooks();
  for (let a = 0; a < 2; a++) { const h = dv.getInt16(0x63600 + a * 2, true); if (h >= 0) sndCall(0x8001DFCC, [h]); }
  sndCall(0x8001E8AC, [0]); spu.silence(); snd.play = []; snd.fade = null;
  if ((m.id | 0) < 0) { postMessage({type: 'sndPreview', id: -1}); return; }
  sndCall(0x800812AC);
  const tab = dv.getUint32(0xA49B8, true) & 0x1FFFFF, keep = dv.getInt16(tab, true);
  dv.setInt16(tab, m.id | 0, true); dv.setUint32(0xB4EB0, 0, true); dv.setUint32(0xB4130, 0, true); dv.setInt16(0x6360C, -2, true);
  if ((m.bgm | 0) >= 0 && m.bgm !== undefined) dv.setUint16(0x63544, m.bgm | 0, true);
  try { sndCall(0x8008FE4C); } finally { dv.setInt16(tab, keep, true); }
  dv.setInt16(0x63608, 0, true); sndCall(0x80012720, [0]); snd.play = [0];
  snd.id = -2; snd.stage = -1; snd.room = -1; snd.seqKey = null;   // a later 'room' message loads its room afresh
  const d = VT.defs.betaSounds;
  postMessage({type: 'sndPreview', id: m.id | 0, beta: !!(m.beta && d && d.sw && d.sw.has(0xE6 + (m.id | 0))), seqs: dv.getInt16(0x63602, true) >= 0 ? 2 : 1});
}
function sndMsg(m) {
  try {
    if (m.cmd === 'room') sndRoom(m);
    else if (m.cmd === 'preview') sndPreview(m);   // F10 Music preview (musicpick.js)
    else if (m.cmd === 'foes') sndFoesMid(m);
    else if (m.cmd === 'se') sndCall(0x80080EEC, [m.slot, m.id, m.l, m.r]);
    // room script op 0x57 (80086EA0 = op 0x06's 80086CB0, then returns 2) by sub-code: 0 -> 80080EEC(0, n), 2 -> 80080EEC(6, n), 4 -> 80080F68(6, 0, 0, 0, n)
    // and 8001FE38(n) (voice n silenced and keyed off), 5 -> 80080F68(6, n, 0x7F, 0x7F, 16) (a held sound on voice 16),
    // 6 -> 80080EEC(2, n) when 0x80063F70 >= 0. Sub 2's handle store (0x800B81F0 + n * 4) is not kept here.
    else if (m.cmd === 'op57') {
      // 80086CB0, shared by ops 0x06 and 0x57. sub 0x8000 | b: the first actor in 0x800AB820 (0x800AF840 of them, 0x8C4
      // each) with +0x2A == 1 and behaviour +0x315 == b (< 0x32) plays from its bank, slot +0x84E * 2 + 3. Here: the
      // first spawn entry of the room's foe list with behaviour b (sndFoeBanks); OPEN: +0x2A (an actor killed before the
      // scene is still taken)
      const n = m.arg | 0;
      if (m.sub & 0x8000) {
        const b = m.sub & 0x7FFF, L = snd.foeList || [], i = b < 0x32 ? L.indexOf(b) : -1;
        const bk = i >= 0 && snd.bank ? snd.bank[sndFoeBeh(b, i)] : undefined;
        if (bk !== undefined && bk >= 0) sndCall(0x80080EEC, [bk * 2 + 3, n, 0x7F, 0x7F]);
      }
      else if (m.sub === 0) sndCall(0x80080EEC, [0, n, 0x7F, 0x7F]);
      else if (m.sub === 2) sndCall(0x80080EEC, [6, n, 0x7F, 0x7F]);
      else if (m.sub === 4) { sndCall(0x80080F68, [6, 0, 0, 0, n]); sndCall(0x8001FE38, [n]); }
      else if (m.sub === 5) sndCall(0x80080F68, [6, n, 0x7F, 0x7F, 0x10]);
      else if (m.sub === 6 && dv.getInt32(0x63F70, true) >= 0) sndCall(0x80080EEC, [2, n, 0x7F, 0x7F]);
    }
    // voice n silenced (SsUtSetVVol(n, 0, 0) = 80020E48) and keyed off (8001FE38): STG2 hook 0 state 4 (800F1384)
    else if (m.cmd === 'voff') { sndCall(0x80020E48, [m.v | 0, 0, 0]); sndCall(0x8001FE38, [m.v | 0]); }
    else if (m.cmd === 'step') {                // 800853EC reads the surface 800B7F64 and the speed 800B4058
      vm.dv.setInt32(0x0B7F64, m.surf | 0, true); vm.dv.setInt32(0x0B4058, m.spd | 0, true); sndCall(0x800853EC, []);
    }
    else if (m.cmd === 'music') {             // an event's music start: 0x80063608 = m608, then 80012720(i) (rec0d crash-in)
      if (snd.id >= 0) { dv.setInt16(0x63608, m.m608 | 0, true); sndCall(0x80012720, [m.i | 0]); snd.play = snd.play || []; if (!snd.play.includes(m.i | 0)) snd.play.push(m.i | 0); postMessage({type: 'sndMusic', play: snd.play, m608: dv.getInt16(0x63608, true)}); }
    }
    else if (m.cmd === 'mswap') {             // a stage switch (STG3 800F027C 3/11): 80012914(stop) = SsSeqStop of that index, then as 'music'
      if (snd.id >= 0) {
        const s = m.stop < 0 ? dv.getInt16(0x63608, true) : m.stop | 0;
        sndCall(0x80012914, [s]); snd.play = (snd.play || []).filter(x => x !== s);
        if (m.i >= 0) { dv.setInt16(0x63608, m.m608 | 0, true); sndCall(0x80012720, [m.i | 0]); if (!snd.play.includes(m.i | 0)) snd.play.push(m.i | 0); }
        postMessage({type: 'sndMusic', play: snd.play, m608: dv.getInt16(0x63608, true)});
      }
    }
    else if (m.cmd === 'op22') {              // room script op 0x22 (0x80089010): a stop and / or a start, each only when >= 0
      if (snd.id >= 0) {
        snd.play = snd.play || [];
        if ((m.stop | 0) >= 0) { sndCall(0x80012914, [m.stop | 0]); snd.play = snd.play.filter(x => x !== (m.stop | 0)); }
        if ((m.seq | 0) >= 0) { dv.setInt16(0x63608, m.seq | 0, true); sndCall(0x80012720, [m.seq | 0]); if (!snd.play.includes(m.seq | 0)) snd.play.push(m.seq | 0); }
        postMessage({type: 'sndMusic', play: snd.play, m608: dv.getInt16(0x63608, true)});
      }
    }
    else if (m.cmd === 'pos') sndPos(m);
    else if (m.cmd === 'fade') {              // 80012324(i, t): the music fade (STG0 0/2); m.then = [stop, m608, i] once 800124F0() == 0
      if (snd.id >= 0 && dv.getInt16(0x63600 + 2 * (m.i & 1), true) >= 0) { sndCall(0x80012324, [m.i | 0, m.t | 0]); snd.fade = m.then || null; }
    }
    else if (m.cmd === 'foe') sndFoe(m);
    else if (m.cmd === 'foevoice') sndFoeVoice(m);
    else if (m.cmd === 'foepos') sndFoePos(m);
    else if (m.cmd === 'stop') { sndCall(0x8001E8AC, [0]); for (let a = 0; a < 2; a++) { const h = dv.getInt16(0x63600 + a * 2, true); if (h >= 0) sndCall(0x8001DFCC, [h]); } snd.id = -2; snd.stage = snd.room = -1; snd.foes = ''; }
  } catch (e) { postMessage({type: 'error', message: 'sound: ' + e.message}); }
}

// Enemy records through their JS ports (zombie.js = record 0x00, port1a.js = 0x1A, port12.js = 0x12, port0f.js = 0x0F,
// port0b.js = 0x0B, port0c.js = 0x0C, port0d.js = 0x0D,
// port10.js = 0x10, port13.js = 0x13/0x14, port16.js = 0x16, port1c.js = 0x1C, port1e.js = 0x1E, port1f.js = 0x1F, port20.js = 0x20, port21.js = 0x21). The record list, the live test and the hook table are porttab.js, shared with the ImGui viewer.
function zombieHooks() {
  vm.hooks.clear();
  const mods = {Z: {PORT: ZPORT, setBank: zSetBank}};
  for (const R of PORT_RECS) if (R.mod !== 'Z' && self[R.mod]) mods[R.mod] = self[R.mod];
  const H = portHooks(a => vm.lw(a >>> 0) | 0, a => vm.lh(a >>> 0), mods);
  for (const [k, list] of H.at)
    vm.hooks.set(k, v => {
      const c = list.find(c => c.live());
      if (!c) return true;
      c.set();
      const r = v.r, ra = r[31], sp = r[29];
      const x = c.fn(zMem(v, sp >>> 0), r[4], r[5], r[6], r[7]);
      if (x !== undefined) r[2] = x | 0;
      r[29] = sp; r[31] = ra;
    });
  return H.live();   // functions live in the room it starts in
}
// The engine routines (TEST.BIN and the boot EXE's rand: engine.js EPORT, absolute addresses) through their JS ports, the
// page's 'engine JS ports' box (off by default). Installed after every viewer hook: where a viewer hook only watches an
// address (returns true) the port runs after it; where it replaces the code or ends the run there, the port is skipped.
// End to end (tools/vm/portrun.js ENGINE=1 VBPOLL=1): the AI state equal to pure MIPS in 150 of 150 frames in s3_7 and
// s12_12, RAM differing only in dead stack bytes. Ported code costs no VM cycles, so under the cycle-clocked VBlank
// the game has more CPU, as the record ports give it.
function engineHooks() {
  const EP = self.ENGINE && self.ENGINE.EPORT;
  if (!EP) return 0;
  let n = 0;
  // look(vm): the port to run now; a STAGPROG port (engine.js SPORT) only in its own stage's module, else the game's code
  for (const [k, look] of self.ENGINE.entries()) {
    const at = parseInt(k, 16) >>> 0, prev = vm.hooks.get(at);
    const run = v => {
      const fn = look(v);
      if (!fn) return true;
      const r = v.r, ra = r[31], sp = r[29];
      const x = fn(zMem(v, sp >>> 0), r[4], r[5], r[6], r[7]);
      if (x !== undefined) r[2] = x | 0;
      r[29] = sp; r[31] = ra;
    };
    vm.hooks.set(at, prev ? v => { const q = prev(v); if (q !== true || v.halt) return q; return run(v); } : run);
    n++;
  }
  return n;
}
// The Licker's steps on its limb contacts instead of the game's frame-counter timer (port0d.js 800F83CC, opt.steps 'anim';
// user report 2026-10-04: "the step sound for licker plays at equal intervals instead of contact points in animation").
// Hooked whether the enemy JS ports run or not (the page's box is off by default): with them on, the port's 800FE7E0
// calls the port's 800F83CC directly; with them off, the record's own MIPS calls 800F83CC (+0x8000 in bank 1) and this
// hook runs the port's function there. Live only where porttab's test says record 0x0D is (bank slot + sub-state table).
// The cleaner's death vapour with the deflate (port1e.js opt.vapour; NOT THE GAME, the page's box, BUGS 13): 800FC838 (the
// dying state, +0x8000 in bank 1) runs the port's function whether the enemy JS ports run or not; with opt 'game' that
// function is the game's (shadow-tested), so the hook stays put when the box goes off.
let cvVapour = true;
// 'Stage props hit from any side' (NOT THE GAME, the page's box propSide, BUGS 32): the shot's side test 80071890(i) puts
// entry i's A / B (0x800B88D8 + i * 24, +8 / +0xC and +0x10 / +0x14) into its two rays as world coordinates, but the
// box test after it adds the record's position: 3/5's cans (A / B = +-40) pass only while the room origin is in front of
// the player as well (measured: from 5600,-92 facing the can 10 shots, no mark; from 7500,-3500 with the origin behind
// the can, the second shot knocked it). On: A / B shifted by the record's position for the call, put back at its return.
let propSide = false, propSave = null;
// NOT THE GAME: 'No enemies' (cheats.js, testing; user 2026-11-30 "disable enemies for testing"). The placement
// 80076E78 tests each list-1 entry's bit in 0x800636F0 (the killed-enemy bits) and builds a set one as an inactive actor
// (+0x29 = 0, +0x2B = 0). With the cheat on, the bits of every list-1 entry are set for that call only and the ones that
// were clear are cleared again at its return: no enemy is placed, and nothing is left in the saved kill bits.
let noFoes = false, noFoesSave = null;
function noFoesHook() {
  vm.hooks.set(0x80076E78, v => {
    if (!noFoes || noFoesSave) return true;
    const set = [], bit = i => [0x636F0 + ((i >>> 5) << 2), 0x80000000 >>> (i & 31)];
    for (let p = (dv.getUint32(0xB87F8, true) & 0x1FFFFF) + 4, n = 0; (dv.getInt16(p, true) & 0xF000) !== 0xF000 && n < 64; p += 24, n++) {
      const [a, b] = bit(dv.getInt16(p + 2, true) & 0x7FF), w = dv.getUint32(a, true);
      if (!(w & b)) { dv.setUint32(a, (w | b) >>> 0, true); set.push([a, b]); }
    }
    noFoesSave = set;
    const ra = v.r[31] >>> 0, prev = vm.hooks.get(ra);
    vm.hooks.set(ra, q => {
      if (noFoesSave) { for (const [a, b] of noFoesSave) dv.setUint32(a, (dv.getUint32(a, true) & ~b) >>> 0, true); noFoesSave = null; }
      if (prev) return prev(q); vm.hooks.delete(ra); return true;
    });
    return true;
  });
}
function propSideHook() {
  vm.hooks.set(0x80071890, v => {
    if (!propSide) return true;
    const e = 0xB88D8 + (v.r[4] | 0) * 24, rec = dv.getInt32(e, true);
    if (rec < 0 || rec > 64) return true;
    const r = 0xBD648 + rec * 0x44, ox = dv.getInt16(r + 0x10, true) * 4, oz = dv.getInt16(r + 0x18, true) * 16;
    const at = [8, 0xC, 0x10, 0x14], o = [ox, oz, ox, oz];
    propSave = {e, w: at.map(k => dv.getInt16(e + k, true))};
    at.forEach((k, i) => dv.setInt16(e + k, Math.max(-32768, Math.min(32767, propSave.w[i] + o[i])), true));
    const ra = v.r[31] >>> 0;
    if (!vm.hooks.has(ra)) vm.hooks.set(ra, () => { if (propSave) { const s = propSave; propSave = null; [8, 0xC, 0x10, 0x14].forEach((k, i) => dv.setInt16(s.e + k, s.w[i], true)); } return true; });
    return true;
  });
}
function vapourHook() {
  const P1 = self.PORT1E, fn = P1 && P1.PORT['800fc838'];
  if (!fn) return;
  P1.opt.vapour = cvVapour ? 'deflate' : 'game';
  const H = portHooks(a => vm.lw(a >>> 0) | 0, a => vm.lh(a >>> 0), {PORT1E: {PORT: {'800fc838': fn}, setBank: P1.setBank}});
  for (const [k, list] of H.at) {
    const prev = vm.hooks.get(k);
    vm.hooks.set(k, v => {
      const c = list.find(c => c.live());
      if (!c) return prev ? prev(v) : true;
      c.set();
      const r = v.r, ra = r[31], sp = r[29];
      c.fn(zMem(v, sp >>> 0), r[4], r[5], r[6], r[7]);
      r[29] = sp; r[31] = ra;
    });
  }
}
// The cleaners' shot sprite (port1e.js 800F8074, the ranged attack's muzzle sprite; the state 7 shot of the road
// cleaners and the tree snipers alike) runs as the port's function whether the enemy JS ports run or not, the vapour
// hook's way: the port counts the shots and keeps each sprite's world point (PORT1E.SHOTS), which the frame message
// carries (eshot) for the page's enemy muzzle light (fps.js envEnemyFlash; NOT THE GAME, only a light). The function
// itself is the game's (shadow-tested), so the game's state is the same with or without the hook.
function eshotHook() {
  const P1 = self.PORT1E, fn = P1 && P1.PORT['800f8074'];
  if (!fn) return;
  const H = portHooks(a => vm.lw(a >>> 0) | 0, a => vm.lh(a >>> 0), {PORT1E: {PORT: {'800f8074': fn}, setBank: P1.setBank}});
  for (const [k, list] of H.at) {
    const prev = vm.hooks.get(k);
    vm.hooks.set(k, v => {
      const c = list.find(c => c.live());
      if (!c) return prev ? prev(v) : true;
      c.set();
      const r = v.r, ra = r[31], sp = r[29];
      c.fn(zMem(v, sp >>> 0), r[4], r[5], r[6], r[7]);
      r[29] = sp; r[31] = ra;
    });
  }
}
let lkSteps = true;                 // the page's 'Licker steps on its feet (not the game)'; off = the game's timer
function stepHook() {
  const P0 = self.PORT0D, fn = P0 && P0.PORT['800f83cc'];
  if (!fn) return;
  P0.opt.steps = lkSteps ? 'anim' : 'game';
  const H = portHooks(a => vm.lw(a >>> 0) | 0, a => vm.lh(a >>> 0), {PORT0D: {PORT: {'800f83cc': fn}, setBank: P0.setBank}});
  for (const [k, list] of H.at) {
    const prev = vm.hooks.get(k);
    vm.hooks.set(k, v => {
      const c = list.find(c => c.live());
      if (!c) return prev ? prev(v) : true;
      c.set();
      const r = v.r, ra = r[31], sp = r[29];
      c.fn(zMem(v, sp >>> 0), r[4], r[5], r[6], r[7]);
      r[29] = sp; r[31] = ra;
    });
  }
}

// The user's own disc image, read on demand from serve.py (/recomp/disc), 64 sectors per request. Synchronous: the
// CD drive has to answer inside the running frame, and a worker may block on a sync XHR.
// The next chunks are fetched ahead, asynchronously: the game streams (door animations, XA) while it plays, and a blocking
// request in the middle of a frame stalled the door animation. Oldest chunks leave the cache first.
const secCache = new Map(), secPend = new Set(), secStat = {n: 0, ms: 0};
function secPut(blk, b) { secCache.delete(blk); secCache.set(blk, b); while (secCache.size > 96) secCache.delete(secCache.keys().next().value); }
function secAhead(blk) {
  for (let k = blk + 1; k <= blk + 2; k++) {
    if (secCache.has(k) || secPend.has(k)) continue;
    secPend.add(k);
    fetch(`/recomp/disc?lba=${k << 6}&n=64`).then(r => r.ok ? r.arrayBuffer() : null)
      .then(ab => { if (ab && !secCache.has(k)) secPut(k, new Uint8Array(ab)); }).catch(() => {}).finally(() => secPend.delete(k));
  }
}
// English documents (BUGS 6, NOT THE GAME, the page's box docEN): the reader (pause module, STAGPROG 20 at 0x800C0AB8)
// loads record i with 800115A8("\CD\CONFFILE.BIN", loc, 0x800CBA98, i, dst): sectors [t[i], t[i+1]) of CONFFILE, each
// record an LZSS pack of TIM pages with the text painted in. Document item k uses records 3k, 3k+1, 3k+2; the module's
// byte table at 0x800CBED0 holds [total pages incl. the title, first page of record 3k+1, of record 3k+2] (255 = none).
// On: the pages are our English translated from the Japanese, drawn in the EU font (tools/docs_en/build.py):
// models/conffile_en.bin + conffile_en.json {starts: 40 sector starts, counts: 39 table bytes}. The call's two
// entries are pointed past the end of the disc (DOC_V) and sector() serves those LBAs from the file; the count table
// is rewritten on every call (the module is unpacked afresh each time the reader opens).
const DOC_TAB = 0x800CBA98, DOC_CNT = 0x800CBED0, DOC_V = 200000;
// docSrc 'en' = ours, 'eu' = the EU disc's own English pages (models/conffile_eu.bin + .json, for A/B).
let docEN = true, docSrc = 'en', docBin = null, docMap = null;
// Beta content 'beta documents' (F10, msg 'betaDocs', off by default; docBeta): the demo disc's own document pages, Japanese,
// from models/demo/conffile_beta.bin + .json (pipeline gs_betafiles.py: demo CONFFILE.BIN). The demo keeps a document in
// one record (its reader FUN_800C6E1C reads record doc-1 through table 0x800CEBF8, 20 records); retail splits it over
// three (3k..3k+2, page counts at 0x800CBED0). Demo documents 1-12 carry retail documents 0-11 (matched by shared pages;
// 13-20 are copies of 1/2), so retail record 3k gets the demo record k+1 whole, 3k+1 / 3k+2 keep retail's one-section
// placeholders and the count bytes become [pages, 255, 255]. Retail document 12 has no demo counterpart and stays retail.
// Same pack format both builds ([n][offs], LZSS sections); the largest demo record is 43 sectors (retail 42), whose
// buffer 0x800D7D20 has room for 47 up to STAGPROG. Off = the switch below is never taken.
let docBeta = false;
function docLoad() {
  if (docMap) return docMap;
  // beta documents with English documents on (docEN; user 2026-11-29 "Translate demo pages"): the demo's pages in our
  // English, models/demo/conffile_beta_en (tools/docs_en/build.py BETA=..., docs/documents_beta_en.json); without that
  // file, or with documents in Japanese, the demo's own Japanese pages
  let src = docBeta ? (docEN ? 'beta_en' : 'beta') : docSrc;
  const path = s => s === 'beta' || s === 'beta_en' ? 'models/demo/conffile_' + s : 'models/conffile_' + s;
  const j = new XMLHttpRequest(); j.open('GET', path(src) + '.json?v=' + Date.now(), false); j.send();
  docMap = j.status === 200 ? JSON.parse(j.responseText) : {starts: null};
  if (!docMap.starts && src === 'beta_en') {
    src = 'beta'; j.open('GET', path(src) + '.json?v=' + Date.now(), false); j.send();
    docMap = j.status === 200 ? JSON.parse(j.responseText) : {starts: null};
  }
  if (!docMap.starts && src === 'beta') {           // no demo import: the page says so, the reader keeps its own pages
    postMessage({type: 'blay', ok: false}); src = docSrc;
    j.open('GET', path(src) + '.json?v=' + Date.now(), false); j.send();
    docMap = j.status === 200 ? JSON.parse(j.responseText) : {starts: null};
  }
  if (!docMap.starts && src === 'en') {            // the standalone app makes no conffile_en: the EU disc's own pages
    src = 'eu'; j.open('GET', 'models/conffile_eu.json?v=' + Date.now(), false); j.send();
    if (j.status === 200) docMap = JSON.parse(j.responseText);
  }
  const x = new XMLHttpRequest(); x.open('GET', path(src) + '.bin?v=' + Date.now(), false); x.responseType = 'arraybuffer'; x.send();
  docBin = x.status === 200 ? new Uint8Array(x.response) : new Uint8Array(0);
  return docMap;
}
// ---- Beta content: beta files by loader table (VT). The generic loader 800115A8(name, loc, tab, i, dst) reads sectors
// [tab[i], tab[i+1]) of a file, synchronously (it reads both words, starts the read 80016558 and polls 80015328 until it
// is done). An option here owns one table: while it is on, a call on that table for an entry the demo disc has in a
// different form gets tab[i], tab[i+1] pointed past the disc (V + the entry's sectors in models/demo/<name>_beta.bin,
// made at import by pipeline gs_betafiles.py from the player's demo disc: {starts, swap}); the two words go back at
// 80011610 (the poll, after the read was started), so the table in RAM is retail again before the loader returns. Off: no
// word is written. Entries the builder left out of swap (the same bytes, or not usable) stay the disc's.
// A def with loc only takes calls for that file (its location word; overlays share addresses). A def with opt is one
// of several tables of the same option (VT.on[opt]). A def with stage is a room table (the room
// loader 800929EC and the streamer 80093150 -> 80077208, both into 0x80108000): see vtRoomShown and the hooks below.
// A def with mus (betaSounds: NOISE.BIN music banks mus + n, n < 40) takes each song by its own key: betaMus<n> (F10
// Music rows, musicpick.js) once the start map or a message carries betaMusPer; without betaMusPer (recordings and
// saves from before 2026-11-02) betaSounds still swaps every song, as it did. betaSounds itself = the other banks
// (system tone 18, crawler voices 37).
const VT = {on: {}, defs: {}, saved: null, vm: null, endFix: null, snd3: false, mus3: false, rooms: {}};
function vtOnFor(d, k, i) {
  if (d.mus !== undefined && i >= d.mus && i < d.mus + 40) return VT.on.betaMusPer ? !!VT.on['betaMus' + (i - d.mus)] : !!VT.on[k];
  return !!VT.on[d.opt || k];
}
VT.defs.betaMap = {tab: 0x800CBF48, n: 39, path: 'models/demo/maptim_beta', V: 300000};
VT.defs.betaItems = {tab: 0x800CB9B4, n: 56, path: 'models/demo/bigtim_beta', V: 320000};
VT.defs.betaRooms0 = {tab: 0x800A5CB4, n: 7, path: 'models/demo/stgbg0_beta', V: 340000, opt: 'betaRooms', stage: 0};
VT.defs.betaRooms7 = {tab: 0x800A5F10, n: 5, path: 'models/demo/stgbg7_beta', V: 360000, opt: 'betaRooms', stage: 7};
VT.defs.betaRooms8 = {tab: 0x800A5F28, n: 4, path: 'models/demo/stgbg8_beta', V: 380000, opt: 'betaRooms', stage: 8};
VT.defs.betaRooms9 = {tab: 0x800A5F3C, n: 4, path: 'models/demo/stgbg9_beta', V: 400000, opt: 'betaRooms', stage: 9};
VT.defs.betaSounds = {tab: 0x800594BC, n: 412, path: 'models/demo/noise_beta', V: 420000, mus: 0xE6};
VT.defs.betaTitle = {tab: 0x8007E688, n: 3, path: 'models/demo/tittim_beta', V: 440000, loc: 0x80058CD8};
function vtData(d) {
  if (d.map || d.miss) return d.map;
  try {
    const j = new XMLHttpRequest(); j.open('GET', d.path + '.json?v=' + Date.now(), false); j.send();
    const x = new XMLHttpRequest(); x.open('GET', d.path + '.bin?v=' + Date.now(), false); x.responseType = 'arraybuffer'; x.send();
    if (j.status === 200 && x.status === 200) { d.map = JSON.parse(j.responseText); d.bin = new Uint8Array(x.response); d.sw = new Set(d.map.swap); }
    else d.miss = true;
  } catch (e) { d.miss = true; }
  if (d.miss) postMessage({type: 'blay', ok: false});   // the page says the option needs the demo disc
  return d.map;
}
function vtRestore() {
  if (!VT.saved) return;
  for (const [a, w] of VT.saved) dv.setUint32(a, w, true);
  VT.saved = null;
}
// (locp, tab, i): the file's location pointer (3 BCD bytes min:sec:frame), the table, the entry; fit(n) = the caller
// takes n sectors (the streamer's buffer check)
function vtSwap(locp, tab, i, fit) {
  for (const k in VT.defs) {
    const d = VT.defs[k];
    if (d.tab !== tab || !vtOnFor(d, k, i) || (d.loc && d.loc !== locp)) continue;
    if (d.stage !== undefined) VT.rooms[d.stage + '/' + i] = 0;   // the last load of each room (vtRoomShown)
    const M = vtData(d);
    if (!M || i < 0 || i >= d.n || !d.sw.has(i) || (fit && !fit(M.starts[i + 1] - M.starts[i]))) return null;
    const loc = locp & 0x1FFFFF, bcd = x => (x >> 4) * 10 + (x & 15), ram = new Uint8Array(dv.buffer);
    const lba = (bcd(ram[loc]) * 60 + bcd(ram[loc + 1])) * 75 + bcd(ram[loc + 2]) - 150, t = (tab & 0x1FFFFF) + i * 4;
    VT.saved = [[t, dv.getUint32(t, true)], [t + 4, dv.getUint32(t + 4, true)]];
    dv.setUint32(t, d.V - lba + M.starts[i], true); dv.setUint32(t + 4, d.V - lba + M.starts[i + 1], true);
    if (d.stage !== undefined) VT.rooms[d.stage + '/' + i] = 1;
    return {d, i};
  }
  return null;
}
// 800115A8 entry (a1 loc, a2 tab, a3 entry). The room loader 800929EC reads the table again after the call (80092A98:
// 0x800B4064 = 0x80108000 + the entry's length, the free pointer after the room): with a demo room of another length
// that is put right at 80092ABC (vtHooks)
function vtCall(v) {
  vtRestore(); VT.endFix = null;
  const h = vtSwap(v.r[5] >>> 0, v.r[6] >>> 0, v.r[7] | 0);
  if (h && h.d.stage !== undefined && (v.r[31] >>> 0) === 0x80092A98)
    VT.endFix = (0x80108000 + (h.d.map.starts[h.i + 1] - h.d.map.starts[h.i]) * 2048) | 0;
  VT.snd3 = !!(h && h.d.map.three && h.d.map.three.includes(h.i - 0xE6));   // a 3-part beta bank at a 4-part music number
  return h || undefined;
}
// the room the game has loaded at 0x80108000 is the demo's (gamevm.js gvmRoomModel -> its model): the room's sig windows
// (pipeline gs_betafiles.py rooms) read back from RAM, so a savestate shows the room it holds. The buffer does not keep
// the room: after a door the room music loader puts the next bank at 0x80108000 too (measured 8/0 -> 7/1: a VAB over the
// first 0x28813 bytes), and the streamer loads the room behind the door there (8/0 again, 300 frames after arriving in
// 7/1). So when the windows do not match, the last load the hooks saw of this stage/room decides (VT.rooms; it is in
// the recorder's keyframes, not in a savestate).
function vtRoomShown() {
  if (!dv) return null;
  const st = dv.getInt16(0xA8A5C, true), rm = dv.getInt16(0xB4218, true);
  for (const k in VT.defs) {
    const d = VT.defs[k];
    if (d.stage !== st) continue;
    if (!d.map && !(VT.on[d.opt || k] && vtData(d))) return null;
    const g = d.map.sig && d.map.sig[rm];
    if (!g || !d.sw.has(rm)) return null;
    const last = VT.on[d.opt || k] && VT.rooms[st + '/' + rm] === 1;
    for (const [o, hx] of g) for (let j = 0; j < 16; j++) if (dv.getUint8(0x108000 + o + j) !== parseInt(hx.substr(j * 2, 2), 16)) return last ? d.map.models[rm] : null;
    return d.map.models[rm];
  }
  return null;
}
function vtSector(lba) {
  for (const k in VT.defs) {
    const d = VT.defs[k];
    if (lba < d.V || lba >= d.V + 20000 || !d.bin) continue;
    const n = lba - d.V, s = new Uint8Array(2352), a = lba + 150, b = q => ((q / 10 | 0) << 4) | (q % 10);
    s.fill(0xFF, 1, 11); s[12] = b(a / 4500 | 0); s[13] = b((a / 75 | 0) % 60); s[14] = b(a % 75); s[15] = 2; s[18] = s[22] = 8;
    if ((n + 1) * 2048 <= d.bin.length) s.set(d.bin.subarray(n * 2048, (n + 1) * 2048), 24);
    return s;
  }
  return null;
}
function vtHooks() {
  if (VT.vm === vm) return; VT.vm = vm;
  const prev = vm.hooks.get(0x80011610);
  vm.hooks.set(0x80011610, v => { if (VT.saved) vtRestore(); return prev ? prev(v) : true; });
  const hook = (a, f) => { const p = vm.hooks.get(a); vm.hooks.set(a, v => { f(v); return p ? p(v) : true; }); };
  // 80092ABC sw v0, 0x800B4064: the room's end as the table gave it before the restore -> the demo room's end
  hook(0x80092ABC, v => { if (VT.endFix !== null) { v.r[2] = VT.endFix; VT.endFix = null; } });
  // the streamer's start 80077208(loc, tab, i, dst): it reads tab[i], tab[i + 1] once, here (start, length into
  // 0x800B4164 / 0x800B4168), and returns at 80077258; the read itself runs later from those two. Only when it is idle
  // (0x800B4150 = 0) and the demo room fits its buffer as 80093150 checks it (0x80108000 + 0x800B8948 + n sectors <= 0x80150000)
  hook(0x80077208, v => {
    vtRestore();
    if ((v.r[7] >>> 0) !== 0x80108000) return;
    if (dv.getInt32(0xB4150, true) !== 0) { const t = v.r[5] >>> 0; for (const k in VT.defs) if (VT.defs[k].tab === t && VT.defs[k].stage !== undefined && VT.on[VT.defs[k].opt || k]) VT.rooms[VT.defs[k].stage + '/' + (v.r[6] | 0)] = 0; return; }
    vtSwap(v.r[4] >>> 0, v.r[5] >>> 0, v.r[6] | 0, n => 0x108000 + dv.getInt32(0xB8948, true) + n * 2048 <= 0x150000);
  });
  hook(0x80077258, () => { if (VT.saved) vtRestore(); });
  // beta sound banks: the room music loader 8008FE4C loads bank 0xE6 + music into 0x80108000 (8008FF70) and then
  // switches four times on the music number (jump tables 0x8006CE68 / CEF0 / CF78 / D000; 4-part case = two SEQs,
  // 3-part = one, 8 = 2-part). The beta versions of 3, 10, 11, 14, 16 have one SEQ (json three): with such a bank just
  // loaded (word 0 = 3 parts) each switch takes the 3-part case, as the game does for its own 3-part tracks (the second
  // SEQ handle stays -1, 80012278).
  for (const [a, t] of [[0x8008FFC8, 0x6CE68], [0x80090074, 0x6CEF0], [0x800901E8, 0x6CF78], [0x80090278, 0x6D000]])
    hook(a, v => {
      if (a === 0x8008FFC8) { VT.mus3 = VT.snd3 && dv.getUint32(0x108000, true) === 3; VT.snd3 = false; }
      if (VT.mus3 && (v.r[2] >>> 0) === dv.getUint32(t + 12, true)) v.r[2] = dv.getUint32(t + 8, true) | 0;
    });
}
// Reader exit (NOT THE GAME, option readExit, default on; user 2026-11-29 "play the sound in sync with cancelling /
// finishing the reading, the message staying on screen until you press one more time and it exits the reader
// immediately"). The reader (STAGPROG 20 at 0x800C0AB8) shows the "... wo tojita" box (8007DDD8 from 800c2aac, state
// 0xA) in silence; its state 0xA handler (800c2ac4) plays the close sound (SE 3, 80080EEC from 800c2c0c) only after a
// press has closed the box. Here SE 3 is called as the box opens (from 800c2ab4, returning there) and the game's own
// call at 800c2c0c is skipped; the press that closes the box exits, as in the game (headless readexit2.js: EXIT and
// cross-cancel both, SE at the box, none after, reader gone 19 VB after that press).
let readExit = true, rxSe = 0;
function readExitHook() {
  const inReader = () => dv.getUint8(0xB4048) === 3 && dv.getUint32(0x10050, true) === 0x800C0AB8 && dv.getUint32(0x0C2AAC, true) === 0x0C01F776;
  const prevAt = vm.hooks.get(0x800C2AB4);
  vm.hooks.set(0x800C2AB4, v => {
    if (rxSe === 1) rxSe = 2;   // back from our call
    else if (readExit && inReader()) {
      rxSe = 1; v.r[4] = 0; v.r[5] = 3; v.r[6] = v.r[7] = 0x7F; v.r[31] = 0x800C2AB4;
      const h = vm.hooks.get(0x80080EEC), q = h ? h(v) : true;   // its hooks run here: the jump below skips them
      if (q !== true) { rxSe = 2; return prevAt ? prevAt(v) : true; }
      v.pc = 0x80080EEC; return true;
    }
    return prevAt ? prevAt(v) : true;
  });
  const prev = vm.hooks.get(0x80080EEC);
  vm.hooks.set(0x80080EEC, v => {
    if (rxSe === 2 && (v.r[31] >>> 0) === 0x800C2C14) { rxSe = 0; return; }   // the game's own close sound: played already
    return prev ? prev(v) : true;
  });
}
function docHook() {
  vm.hooks.set(0x800115A8, v => {
    // the item menu's Check (CONPAU 0x800C7CC8): 800115A8("..\..\CD\B\BIGTIM.BIN" 0x800C0B38, loc, 0x800CB9B4, k, 0x800CF520)
    // reads 5 sectors from sector [0x800CB9B4 + 4k] of the file, so the record is that / 5 (k is the menu's own index:
    // k 24, the Green + Red mix, is sector 100 = record 20; items share records). Its text goes to 0x800CC104 and slot 0
    // (msgState e.desc; tools/item_desc_eu.py)
    if ((v.r[4] >>> 0) === 0x800C0B38) descRec = dv.getUint32((v.r[6] & 0x1FFFFF) + 4 * (v.r[7] | 0), true) / 5 | 0;
    if (VT.saved || Object.keys(VT.on).length) { const h = vtCall(v); if (h && h.d.map.nodesc && h.d.map.nodesc.includes(h.i)) descRec = -1; }   // beta content: beta files by table (off = nothing)
    if ((!docEN && !docBeta) || (v.r[6] >>> 0) !== DOC_TAB) return true;
    const i = v.r[7] | 0, loc = (v.r[5] >>> 0) & 0x1FFFFF, bcd = x => (x >> 4) * 10 + (x & 15), M = docLoad();
    if (i < 0 || i > 38 || !M.starts) return true;
    const lba = (bcd(ram[loc]) * 60 + bcd(ram[loc + 1])) * 75 + bcd(ram[loc + 2]) - 150, t = (DOC_TAB & 0x1FFFFF) + i * 4;
    dv.setUint32(t, DOC_V - lba + M.starts[i], true); dv.setUint32(t + 4, DOC_V - lba + M.starts[i + 1], true);
    for (let k = 0; k < 39; k++) ram[(DOC_CNT & 0x1FFFFF) + k] = M.counts[k];
    return true;
  });
}
// HD reader (docSrc 'hd', NOT THE GAME; user 2026-10-20 "hd reader mode where you use font directly"): the pages of
// models/conffile_hd.bin carry no text, only an invisible page id in row 223, x 0..5 = indices 15, 9, id as 3 octal
// digits (+8), 15 (CLUT 8-15 are transparent; tools/docs_en/build.py HD=1). Every frame the reader draws one, the page
// gets {id, the page quad's texel->screen map, its brightness} and draws that page's text from conffile_hd_text.json
// with the font itself at screen resolution (gvmmsg.js docHDDraw). The reader draws a page as one raw 256x224 quad at
// 32,8 (measured, tools/vm/docprobe.js PRIMS=1).
function docHDInfo(fx) {
  if (!docEN || docBeta || docSrc !== 'hd' || !fx.docPr || !fx.docPr.length) return null;
  const V = fx.vram, nib = (u, v) => (V[v * 1024 + 512 + (u >> 2)] >> ((u & 3) * 4)) & 15;
  const q = fx.docPr.reduce((a, b) => Math.abs((b.P[3][0] - b.P[0][0]) * (b.P[3][1] - b.P[0][1])) > Math.abs((a.P[3][0] - a.P[0][0]) * (a.P[3][1] - a.P[0][1])) ? b : a);
  const v = 223, u0 = 0;   // the page sits at VRAM 512,0: texel (u, v) = the page's pixel
  if (nib(u0, v) !== 15 || nib(u0 + 1, v) !== 9 || nib(u0 + 5, v) !== 15) return null;
  const id = ((nib(u0 + 2, v) - 8) << 6) | ((nib(u0 + 3, v) - 8) << 3) | (nib(u0 + 4, v) - 8);
  const du = q.UV[3][0] - q.UV[0][0] || 1, dw = q.UV[3][1] - q.UV[0][1] || 1;
  const sx = (q.P[3][0] - q.P[0][0]) / du, sy = (q.P[3][1] - q.P[0][1]) / dw;
  return {id, sx, sy, ox: q.P[0][0] - q.UV[0][0] * sx, oy: q.P[0][1] - q.UV[0][1] * sy, k: q.raw ? 1 : Math.min(2, q.C[0] / 128), semi: q.semi};
}
function docSector(lba) {
  docLoad();
  const k = lba - DOC_V, s = new Uint8Array(2352), a = lba + 150, b = n => ((n / 10 | 0) << 4) | (n % 10);
  s.fill(0xFF, 1, 11); s[12] = b(a / 4500 | 0); s[13] = b((a / 75 | 0) % 60); s[14] = b(a % 75); s[15] = 2; s[18] = s[22] = 8;
  if ((k + 1) * 2048 <= docBin.length) s.set(docBin.subarray(k * 2048, (k + 1) * 2048), 24);
  return s;
}
// The whole disc in memory (user 2026-11-24: "I'm okay with loading disc data into memory"; option discRam, on by
// default): at the worker's start the image is read in the background, 256 sectors a request, one at a time, into one
// buffer (178340 x 2352 = 419 MB); sector() reads from it once its 64-sector block is in. Until then the on-demand path
// above serves (and its chunks are copied in too), so the game never waits for the fill. Each worker reads it again
// (a localhost read; the OS keeps the file cached).
const DR = {buf: null, have: null, done: false, ms: 0};
function discRamStart(n) {
  if (DR.buf) return;
  try { DR.buf = new Uint8Array(n * 2352); DR.have = new Uint8Array((n + 63) >> 6); } catch (e) { DR.buf = null; return; }
  const t0 = performance.now();
  (async () => {
    for (let blk = 0; blk < DR.have.length; blk += 4) {
      if (DR.have[blk] && DR.have[blk + 1] && DR.have[blk + 2] && DR.have[blk + 3]) continue;
      let ab;
      try { const r = await fetch(`/recomp/disc?lba=${blk << 6}&n=256`); if (!r.ok) break; ab = new Uint8Array(await r.arrayBuffer()); } catch (e) { break; }
      if (!DR.buf) return;
      const at = blk * 64 * 2352; DR.buf.set(ab.subarray(0, Math.min(ab.length, DR.buf.length - at)), at);
      for (let k = 0; k < 4 && blk + k < DR.have.length; k++) if ((k + 1) * 64 * 2352 <= ab.length || at + ab.length >= DR.buf.length) DR.have[blk + k] = 1;
      if (ab.length < 256 * 2352) break;
    }
    DR.done = DR.have.every(x => x); DR.ms = performance.now() - t0;
    postMessage({type: 'discRam', done: DR.done, ms: Math.round(DR.ms), mb: Math.round(DR.buf.length / 1048576)});
  })();
}
function sector(lba) {
  if (lba >= 300000) { const o = vtSector(lba); if (o) return o; }   // beta content: beta files by table (VT)
  if (lba >= DOC_V) return docSector(lba);
  if (BL.on && lba >= BL.ENV0 && lba < BL.ENV0 + BL.N && !B74.inner) {   // beta content: beta enemy layouts (BL)
    B74.inner = true; try { const o = blSector(lba, sector); if (o) return o; } finally { B74.inner = false; }
  }
  if (!B74.inner && (lba === B74.TAB ? B74.on : lba >= B74.S0 && lba < B74.S0 + B74.N)) {   // beta content: the demo's 7/4 room (B74)
    B74.inner = true; try { const o = b74Sector(lba, sector); if (o) return o; } finally { B74.inner = false; }
  }
  const blk = lba >> 6;
  if (DR.buf && DR.have[blk]) { const o = lba * 2352; return DR.buf.subarray(o, o + 2352); }
  let b = secCache.get(blk);
  if (!b) {
    const tx = performance.now(); secStat.n++;
    const x = new XMLHttpRequest(); x.open('GET', `/recomp/disc?lba=${blk << 6}&n=64`, false); x.responseType = 'arraybuffer'; x.send();
    if (x.status !== 200) throw new Error('disc sector ' + lba + ' not served');
    b = new Uint8Array(x.response); secPut(blk, b); secStat.ms += performance.now() - tx;
    if (DR.buf && b.length === 64 * 2352 && !DR.have[blk]) { DR.buf.set(b, blk * 64 * 2352); DR.have[blk] = 1; }
  }
  secAhead(blk);
  const o = (lba & 63) * 2352;
  return o + 2352 <= b.length ? b.subarray(o, o + 2352) : new Uint8Array(2352);
}

// Go through door record `index` of the current room exactly as the door script's commit does (opcode 0x13 state 5,
// re-decomp/notes/door-transitions.md 4): clear the 5 entries ending at 0x800B41E8, set the door's event flag through
// the game's own 8008FD9C, then hand the record to the transition machine (state 1). Locks and keys are not asked.
// The event script interpreter (8008D9E4): 10 slots of 88 bytes at 0x800B8450, +8 bit 0 = running. A room's entry
// script runs for seconds after arrival (9/3: 340 frames), and the player cannot use a door until it ends; a door
// committed earlier loads the next room's header over the running script (0x801F5980) and it walks into garbage.
let warpWait = null;   // a page warp (warpRoom) or door message asked for while a script ran: done once they end (loop)
function scriptsIdle() {
  for (let i = 0; i < 10; i++) if (dv.getUint16(0xB8458 + i * 88, true) & 1) return false;
  return true;
}
// A room warp (page PgUp/PgDn): the transition record of a real door into the target room, written over entry 0 of
// the current room's transition table (reloaded with the next room) and committed exactly as a door does (door()):
// fade out, door animation, FUN_80090738 takes the destination (a negative one changes stage), the room/stage load,
// and arrival placement at the record's trigger zone. The lock word is left 0: a warp is never refused.
function warpRoom(q) {
  const base = dv.getUint32(0xB4040, true) >>> 0;
  if ((base >>> 24) !== 0x80 || (base & 0x1FFFFF) + 0x18 > 0x200000) return false;
  const a = base & 0x1FFFFF;
  for (let i = 0; i < 0x18; i += 4) dv.setUint32(a + i, 0, true);
  dv.setUint8(a, q[0] & 0xFF); dv.setInt16(a + 2, q[1], true); dv.setInt16(a + 4, q[2], true); dv.setInt16(a + 6, q[3], true);
  dv.setUint32(a + 0x0C, q[4] >>> 0, true);
  if (dv.getInt16(0xB4046, true) < 1) dv.setInt16(0xB4046, 1, true);
  door(0);
  return true;
}
function door(index) {
  const base = dv.getUint32(0xB4040, true), n = dv.getInt16(0xB4046, true);
  if (index < 0 || index >= n) return;
  const r = (base + index * 0x18) >>> 0, a = r & 0x1FFFFF;
  for (let p = 0xB41E8, i = 4; i >= 0; i--, p -= 12) dv.setInt16(p, -1, true);
  const flag = dv.getUint32(a + 0x10, true) & 0xFFFFFF;
  if (flag) {                                                     // a call between frames: keep the loop's registers
    const R = vm.r.slice(), pc = vm.pc, hi = vm.hi, lo = vm.lo, d = vm.delay;
    vm.call(0x8008FD9C, [0x80063770 | 0, flag], ((vm.r[29] >>> 0) - 0x800) >>> 0);   // below the loop's own stack
    vm.r.set(R); vm.pc = pc; vm.hi = hi; vm.lo = lo; vm.delay = d;
  }
  const t = dv.getInt16(a + 2, true);
  dv.setInt16(0xB403C, 1, true); dv.setInt16(0xB403E, dv.getInt16(a + 4, true), true);
  dv.setInt16(0xB4044, t < 0 ? (-t) & 0xFF : t, true); dv.setUint32(0xB4040, r, true);
}

// The door animation as the game plays it, for the page to draw with its own model (states 4-11 of 0x80090910):
// type 0x800B403E, frame = model +0x16 - +0x18 of the script's model (0x800A5118 + type*16, +0x0E; pointers at
// work + 0x2D73C + 0x1D4), the world-screen matrix GsWSMATRIX 0x80066340 (set by GsSetRefView2 0x8003476C: 3x3 s16,
// then t[3] s32 at +0x14), and the fade level 0x800B8950 (255 = black). Measured on 7/0 -> 7/4: frame 1..301,
// the matrix a 180-degree turn at t = (0, 1300, 2700) dollying in to z -70 over the last 120 frames.
function doorState() {
  const st = dv.getInt16(0xB403C, true);
  const fade = dv.getInt16(0xB8950, true);
  if (st < 4 || st > 11) return st ? {fade} : null;
  const type = dv.getInt16(0xB403E, true), mi = dv.getUint16(0xA5118 + type * 16 + 14, true);
  const W = (dv.getUint32(0x10050, true) + 0x2D73C) & 0x1FFFFF, o = dv.getUint32(W + 0x1D4 + 4 * mi, true) & 0x1FFFFF;
  const ws = [];
  for (let i = 0; i < 9; i++) ws.push(dv.getInt16(0x66340 + i * 2, true) / 4096);
  for (let i = 0; i < 3; i++) ws.push(dv.getInt32(0x66354 + i * 4, true));
  // frame is the handle's key (ti - start), one per frame on a plain door; mi / rf / tf (sequence index, GsSEQ +0x10
  // rframe, +0x12 tframe) let the page find the baked frame inside a longer key (the lifts: 2/10 DOOR_A0 runs 19
  // keys of 1..68 frames, BUGS 15; gamevm.js gvmDoorFrame)
  return {type, frame: o ? dv.getInt16(o + 0x16, true) - dv.getInt16(o + 0x18, true) : -1, mi, rf: o ? dv.getInt16(o + 0x10, true) : 0,
          tf: o ? dv.getInt16(o + 0x12, true) : 0, ws, fade, h: vm.gte.c[26] & 0xFFFF};   // GTE H: 400 in the door scene (270 in play), measured
}

// The game's camera every frame: GsWSMATRIX 0x80066340 and GTE H. `own` = the game has the view, not the mouse:
// cutscenes and doors (0x800A8A00 = 0), item pickup (0x8006357C = 0), and every player state but 1 (free) at
// 0x800B7F6C: 2 hit reaction (flash, camera tilt), 3 death (camera fall), 5 flash, 6 game over (enemy-ai.md).
// The eye itself: GsRVIEW2 0x800B41F8's viewpoint (vpx/vpy/vpz at +0, all 0) in its super coordinate (+0x1C, the player's
// head 0x800A8A08), whose workm (+0x24: 3x3 at 4.12, t at +0x38) is what GsSetRefView2's GsGetLw used (the game writes
// it with flg = the frame count: 7/4, workm t = player + (0, -1600, 0), coord t (0, -1600, 0)). The eye used to be read
// back out of GsWSMATRIX, -R^T t: R is 4.12 fixed point and t ~ -R x 6000, so the read-back eye was off by up to ~21 units
// (7/4 at pitch +3.5 deg: x 5821.3 for 5800) and changed with every look angle, a few game frames after the mouse:
// the picture shook and settled after each stop (user, 2026-10-12: "the whole render does a little shake and all the
// geometry is trying to readjust after stopping the mouse"; measured: eye y 1597.8 .. 1605.2, steps of 3-7 units).
function rvEye() {
  const sp = dv.getUint32(0xB4214, true) >>> 0;
  if (sp >>> 21 !== 0x400) return null;                               // in main RAM 0x80000000..0x801FFFFF
  const o = sp & 0x1FFFFF, vp = [0, 4, 8].map(k => dv.getInt32(0xB41F8 + k, true));
  const R = i => dv.getInt16(o + 0x24 + i * 2, true) / 4096;
  const e = [0, 1, 2].map(i => dv.getInt32(o + 0x38 + i * 4, true) + R(i * 3) * vp[0] + R(i * 3 + 1) * vp[1] + R(i * 3 + 2) * vp[2]);
  return e.every(Number.isFinite) ? e : null;
}
// A script's fixed view: op 0x27 (800898EC) points the view's super 0x800B4214 at 0x800B8400, op 0x28 / 0x37 give it
// back to the player's head 0x800A8A08. 0x800A8A00 stays set through it (only op 0x46 and the door primitive clear it),
// so game mode drew the mouse view over 9/3's film-insert shot (user 2026-10-21: "wrong frame and angle").
const scriptView = () => { const sp = dv.getUint32(0xB4214, true) >>> 0; return sp >>> 21 === 0x400 && sp !== 0x800A8A08; };
function gameCam() {
  const ws = [];
  for (let i = 0; i < 9; i++) ws.push(dv.getInt16(0x66340 + i * 2, true) / 4096);
  for (let i = 0; i < 3; i++) ws.push(dv.getInt32(0x66354 + i * 4, true));
  const ps = dv.getInt32(0xB7F6C, true);
  // fog: s16 0x800B3FD2, the stage module's switch that the light setup 8006E30C turns into libgs's fog light mode (fps.js psxFogTick)
  return {ws, eye: crouchEye(rvEye()), h: vm.gte.c[26] & 0xFFFF, ps, lgt: Array.from(vm.gte.c.slice(8, 32)), fog: dv.getInt16(0xB3FD2, true), own: dv.getUint8(0xA8A00) === 0 || dv.getUint8(0x6357C) === 0 || scriptView() || (ps !== 1 && ps !== 0) || demoView || (!!fpsIn && typeof fpsIn.nat === 'number')};   // native pad: the game's own view   // demoView: the demo's view is the game's (NOT THE GAME, 2026-10-22)
}

// FPS input, applied before the frame runs (fps.js has the reasoning and the measurements):
// facing 0x800A89F6 and position 0x800A89C8/D0 from the controller, the engine's wall slide for movement,
// R1 held so the game's own walk stays still, circle to fire, crosshair 0x8006356C/70 from the pitch.
// A / D strafe (NOT THE GAME: it turns on Left / Right) at the game's own forward walk and run, 0x50 and 0x96 (user
// 2026-10-18: "strafe a bit faster" for dodging dogs and the Tyrant's dash; was 52 / 104).
const FPS_H = 270, FPS_T0 = Math.atan2(500, 3000), FPS_WALK = 80, FPS_RUN = 150, FPS_FWD = 80, FPS_BACK = 60, FPS_DASH = 150;
// NOT THE GAME (option fpsCrouch, user 2026-11-02: "create ctrl crouch for game mode"): Ctrl held lowers the eye
// CROUCH_DY game units (the head sits 1600 above the floor) in about a quarter second (0.2 a play pass, two VBlanks)
// and halves the A/D strafe. The eye goes into GsWSMATRIX with the mouse view (wsOurs), so the game's shot test and
// shot effects use the crouched view too; the page's camera takes the same eye (gameCam eye). W/S are the game's own
// walk and keep its speed. Only while the mouse has the view; the game's cameras (doors, scenes, hits) are as they were.
const CROUCH_DY = 700;
let crouchK = 0;
// NOT THE GAME (user 2026-11-24: "strafing should also give off sounds just like walking and running"): a move the
// game's own walk does not make (A/D, and W/S while firing) gets the game's footstep 800853EC at the game's own pace.
// 80078CB4 advances the step table 0x800B50F4 one short a play pass and plays the step at its -1 end; the table is
// picked by the speed 0x800B4058: < -0x8B 0x800A1A58 (run), else (<= 0) 0x800A1A30 (walk). The same tables are read
// here for the pace, and 800853EC is called with 0x800B4058 at the game's walk / run speed (-0x50 / -0x96; it picks the
// run variant of the sound below -80), then the game's value put back. Not while the game's walk runs (0x800B6390
// bits 0/1: it plays its own). Queued to the end of the pass (stepQ), where the page's one-shot sounds are keyed.
let stfK = -1, stepQ = 0;
function stepTabLen(tb) { const a = tb & 0x1FFFFF; let n = 1; while (n < 64 && dv.getInt16(a + (n << 1), true) !== -1) n++; return n; }
function strafeStep(moving, run) {
  if (!moving || (dv.getInt32(0xB6390, true) & 3)) { stfK = -1; return; }
  const n = stepTabLen(run ? 0x800A1A58 : 0x800A1A30);
  if (stfK < 0) stfK = n >> 1;                 // the first step half a stride after the start, as a walk's first
  if (++stfK >= n) { stfK = 0; stepQ = run ? -0x96 : -0x50; }
}
const crouchEye = e => e && camOurs && crouchK > 0 ? [e[0], e[1] + CROUCH_DY * crouchK, e[2]] : e;   // game y is down
// The game's view reference point, GsRVIEW2 0x800B41F8 vr (0, 500, -3000) in the player's head coordinate: set once at
// init (TEST.BIN 8006E444) and read by GsSetRefView2 every frame (80078CB4). Only the reaction handler 800839F0 moves
// vry (500 -> -1000 -> 500, resetting 500 at its phase 5). fpsFrame writes vry from the pitch so the game's camera looks
// where ours does: its shot test (800703E0 projects each body part into ITS camera, 800713DC tests the crosshair) then
// meets the screen centre at every pitch, and its per-actor draw flags match our view (BACKLOG 30: the crosshair used to
// stop at y 16..223, pitch +11.6 to -30 degrees, so a shot beyond that hit at the screen edge). camVry = what fpsFrame
// last wrote; any other value than that or the game's 500 is the game animating it, left alone.
const RV_VRY = 0xB4208;
let camVry = null;
// An event that only freezes the player (command 0x02 80086AB0: 0x8006357C = 0; examine messages, documents) with the
// view still the plain head view: GsRVIEW2's super the head 0x800A8A08 (no op 0x27 fixed view, no op 0x37 scripted
// view: camera mode 0x800B87E0 = 0), no cutscene (0x800A8A00 set), no look-at turn 0x800A89A8 and head pitch
// 0x800A8A4C 0. The game's camera then is the head looking along GsRVIEW2 vr, so the mouse's vry is kept: the view
// stays where the player looked (user 2026-11-03: examining the 9/3 projector tilted the view up, the 9/1 screen down,
// to the game's fixed 9.46 deg). NOT THE GAME only in that its view has no pitch of its own to keep.
const headHold = () => dv.getUint8(0xA8A00) !== 0 && !scriptView() && dv.getInt32(0xB87E0, true) === 0 &&
  dv.getInt32(0xA89A8, true) === 0 && dv.getInt16(0xA8A4C, true) === 0;
function fpsFrame() {
  const f = fpsIn;
  camOurs = null;
  // Native pad (NOT THE GAME's port feature; user 2026-11-29: "a native game controls mode for gamepad so that people who
  // are used to old gamepad controls could play the game the way it was originally"): keymap.js kpNative sends the pad as a
  // PSX DualShock word (f.nat). The game gets it as is - its own walk/turn, R1 aim, crosshair, key config - and its own
  // view (cam.own, below): no mouse facing, no strafe, no pitch. Leaving it (option off, pad gone) adopts the game's facing.
  if (typeof f.nat === 'number') {
    if (camVry !== null && dv.getInt32(RV_VRY, true) === camVry) dv.setInt32(RV_VRY, 500, true);
    camVry = null; adopt = true; fireT = 0; crouchK = 0; tapSeen = null; shotSeen = null; titleBtn.n = 0; tSeq = [];
    return f.nat & 0xFFFF;
  }
  // NOT THE GAME (user 2026-10-22, demoView): the attract demo plays its own recording; the page's pad is START only, the
  // one button the game reads in a demo (80071C6C: START quits to the title, the rest is ignored). A click is START here
  // as on PRESS START (fpsButtons), Tab / Enter as everywhere; held 4 passes (the play pass is two VBlanks). No facing,
  // no position, no aim, no mouse view.
  if (demoView) {
    adopt = true; fireT = 0; titleBtn.n = 0; tSeq = [];
    const taps = f.taps || {}; if (tapSeen === null) tapSeen = Object.assign({}, taps);
    const tapped = ['tab', 'enter'].some(k => (tapSeen[k] || 0) !== (taps[k] || 0)); tapSeen = Object.assign({}, taps);
    const clicked = shotSeen !== null && (f.shots || 0) !== shotSeen; shotSeen = f.shots || 0; backSeen = f.back || 0;
    if (clicked || tapped || f.keys.includes('tab') || f.keys.includes('enter')) demoBtn = 4;
    if (demoBtn > 0) { demoBtn--; return 0xFFFF & ~PAD_START; }
    return 0xFFFF;
  }
  if (title) { adopt = true; return fpsButtons(f, false); }                 // logo, title and its menus: the pad as is
  // A room change or a stage select start is running: the game has the player. Clicks and taps made now are spent
  // here: the game reads no pad through a load, and left pending they became a shot on the first frame after
  // arrival - which is one of the two things that release the 7/2 crash-in Licker (800FCEF4 step 1: a shot this
  // frame, 800635D0, or 800B6390 & 3 = a step forward/back), so it jumped at once instead of waiting.
  if (dv.getInt16(0xB403C, true) !== 0 || route.length || stageSel) {
    adopt = true; fireT = 0;
    // the game's own pitch back at once: a cutscene that starts under the room fade-in (7/3: cam.own from state 14)
    // drew its first frame at the player's mouse pitch and snapped to the game's 500 when the state reached 0 (user 2026-11-24)
    if (camVry !== null && dv.getInt32(RV_VRY, true) === camVry && !headHold()) dv.setInt32(RV_VRY, 500, true);
    if (shotSeen !== null) shotSeen = f.shots || 0;
    if (tapSeen !== null) {
      const st = dv.getInt16(0xB403C, true), taps = f.taps || {};
      if (!route.length && !stageSel && st > 0 && st < 13 && ['tab', 'enter'].some(k => (taps[k] || 0) !== (tapSeen[k] || 0))) doorSkip = true;
      tapSeen = Object.assign({}, taps);
    }
    return 0xFFFF;
  }
  // The game has the player (re-recomp SESSION-2026-08-11, measured): 0x800A8A00 is 1 in play and 0 in cutscenes and
  // door transitions; 0x8006357C is 1 in play and 0 through a whole item pickup. Either at 0: no facing, no position.
  // The game has the view: our pitch goes back out of vry (the game's own 500), else a script's fixed view (op 0x27,
  // the same GsRVIEW2 vr in 0x800B8400's frame) looked up or down by the player's last pitch (9/3's film scene).
  if (dv.getUint8(0xA8A00) === 0 || dv.getUint8(0x6357C) === 0 || scriptView()) {
    const hold = headHold();   // the head view held: the mouse's pitch and facing stay, nothing to adopt after
    if (camVry !== null && dv.getInt32(RV_VRY, true) === camVry && !hold) dv.setInt32(RV_VRY, 500, true);
    if (!hold) adopt = true;
    return fpsButtons(f, false);
  }
  // After a start or an arrival the facing is the game's; the page is told (sync) and until its input carries that
  // sync number the game's own facing stands (the page's older g would turn the player on arrival).
  if (adopt) {
    adopt = false; sync++;
    if (camVry !== null && dv.getInt32(RV_VRY, true) === camVry) dv.setInt32(RV_VRY, 500, true);   // a held mouse pitch (headHold) goes
    camVry = null;
  }
  if (f.sync !== sync) f.g = dv.getInt16(0xA89F6, true) & 0xFFF;
  crouchK = Math.max(0, Math.min(1, crouchK + Math.max(-0.2, Math.min(0.2, (f.keys.includes('control') ? 1 : 0) - crouchK))));
  let x = dv.getInt32(0xA89C8, true), z = dv.getInt32(0xA89D0, true);
  const a = f.g * Math.PI / 2048, fx = -Math.sin(a), fz = -Math.cos(a), rx = fz, rz = -fx;   // right hand of forward (measured: the other sign strafed left on D)
  let mx = 0, mz = 0;
  // W/S are the game's own walk (pad Up/Down): its collision, floor triggers and item pickups run on it. Firing holds
  // R1 (aim mode), which stops that walk dead, so while a shot is on W/S move through the wall slide like A/D, at the
  // game's own walk speeds (800778A0: 0x50 forward, 0x96 with X held, 0x3C back; measured 80 and 60 in play).
  const shooting = f.fire || fireT > 0 || (shotSeen !== null && (f.shots || 0) !== shotSeen);
  if (f.keys.includes('d')) { mx += rx; mz += rz; }
  if (f.keys.includes('a')) { mx -= rx; mz -= rz; }
  const ana = f.ana > 0 && f.ana < 1 ? f.ana : 1;   // anaHook: the left stick's speed
  const l = Math.hypot(mx, mz), sp = ana * (f.keys.includes('shift') ? (self.OTS_MV && self.OTS_MV[3] || FPS_RUN) : self.OTS_MV ? self.OTS_MV[1] : FPS_WALK) * (1 - 0.5 * crouchK);
  let dx = l ? mx / l * sp : 0, dz = l ? mz / l * sp : 0;
  const fw = !shooting ? 0 : f.keys.includes('w') ? (f.keys.includes('shift') ? (self.OTS_MV && self.OTS_MV[3] || FPS_DASH) : self.OTS_MV ? self.OTS_MV[0] : FPS_FWD) : f.keys.includes('s') ? -(self.OTS_MV ? self.OTS_MV[2] : FPS_BACK) : 0;
  dx += fx * fw * ana; dz += fz * fw * ana;
  self.OTS_SIDE = !!(self.OTS_MV && l && !shooting && (f.keys.includes('w') || f.keys.includes('s')));   // NOT THE GAME (OTS): a diagonal at the straight speed
  if (self.OTS_SIDE) { dx -= fx * fw * ana; dz -= fz * fw * ana; dx *= Math.SQRT1_2; dz *= Math.SQRT1_2; dx += fx * fw * ana; dz += fz * fw * ana; }
  strafeStep(!!(dx || dz), f.keys.includes('shift'));
  if (dx || dz) {
    const r = navSlide(x, z, Math.round(dx), Math.round(dz));
    dv.setInt32(0xA89C8, r.x, true); dv.setInt32(0xA89D0, r.z, true);
  }
  dv.setInt16(0xA89F6, Math.round(f.g) & 0xFFF, true);
  const vry = dv.getInt32(RV_VRY, true);
  if (vry === 500 || vry === camVry) { camVry = Math.round(3000 * Math.tan(-f.p)); dv.setInt32(RV_VRY, camVry, true); }
  // the crosshair: the centre when the game's camera is ours (camHook), else where our centre falls in its camera
  const ps = dv.getInt32(0xB7F6C, true);
  if (ps === 1 || ps === 0) { camOurs = {g: f.g, p: f.p}; wsOurs(); }     // the page draws fpsCamera (gameCam own = false)
  const a0 = Math.atan2(dv.getInt32(RV_VRY, true), 3000);
  const ax = f.aim ? +f.aim[0] || 0 : 0, ay = f.aim ? +f.aim[1] || 0 : 0;   // VR: the barrel's aim (bodycam.js)
  dv.setInt32(0x6356C, Math.max(0, Math.min(319, Math.round(160 + ax))), true);
  // at the game's H (GTE H persists from an HMD camera's GsSetProjection until the next room load: 6/0's first visit, 16/9)
  const gh = (vm.gte.c[26] & 0xFFFF) || FPS_H;
  dv.setInt32(0x63570, camOurs ? Math.max(0, Math.min(239, Math.round(120 + ay))) : Math.max(16, Math.min(223, Math.round(120 + ay + gh * Math.tan(-f.p - a0)))), true);
  return ladPhysPad(fpsButtons(f, true));
}

// Pad word, active low. The game's key config: Up forward/dash, Down back, R1 ready (aim), circle confirm/attack.
// R1 is held only while standing or firing: walking and the action key need the game out of aim mode.
// E = confirm without aim: examine, pick up, doors. Shift = X: with Up it is the game's run (800778A0 reads X held
// with Up as speed 0x96), in menus it is cancel. Tab = Start, which opens the item menu (8007A484, on the press).
// While the game has the player (menus, pickups) A/D are pad Left/Right so the item menu can be walked.
const PAD_UP = 0x0010, PAD_DOWN = 0x0040, PAD_LEFT = 0x0080, PAD_RIGHT = 0x0020, PAD_START = 0x0008,
  PAD_R1 = 0x0800, PAD_CIRCLE = 0x2000, PAD_X = 0x4000;
// A key pressed and released between two game frames still counts once: every keydown bumps f.taps[key] (the menu
// reads Start, cursor moves and confirm on the press edge, and a quick tap was lost between frames).
let tapSeen = null, titleBtn = {n: 0, bits: 0}, backSeen = null;                                              // null: adopt the page's counts (a new start)
// NOT THE GAME: VR physical ladder climbing (vr/web/xrclimb.js; user 2026-11-30: "when the player in vr grabs the ladder,
// climbs it and reaches a certain trigger with his head, the transition cutscene happens, as an option (physical
// climbing) if disabled usual trigger happens"). The page sends the room's ladders (the game x / z of their climb
// segments' ends) and whether the option is on. A trigger zone of the room (the 0x800AB83C rows of kind 2 / 3, the
// ones 800880B4 tests) within LP_NEAR of a ladder belongs to that ladder. With the option on, the action button
// (circle without R1; with R1 circle is the shot) is held off while the player is within that zone's radius + LP_PAD:
// walking up + action no longer starts it. When the page says the head reached the ladder's trigger (fire = ladder
// index), the player is put on the zone's approach point (LP_BACK in front of it, facing its yaw +0x12) and up + circle
// are held for up to LP_FRAMES play passes: the game's own walk-in runs the zone's script (door and transition, or its
// message) exactly as the pad would. A request older than LP_VB VBlanks is dropped (the transition has taken over).
const LP_NEAR = 900, LP_PAD = 300, LP_UPPAD = 300, LP_BACK = 700, LP_FRAMES = 30, LP_VB = 90;
let ladPhys = {on: false, lads: [], fire: null};
function ladZones() {
  const out = []; if (!dv) return out;
  const t = dv.getInt32(0xAB83C, true) & 0x1FFFFF; if (!t) return out;
  const n = dv.getInt16(t + 28, true);
  for (let i = 0; i < n && i < 64; i++) {
    const r = t + i * 36, k = dv.getUint16(r, true);
    if (k < 2 || k > 4) continue;   // 2 / 3 triggers (messages), 4 the doors (measured 4/077: both ladder doors are kind 4)
    const x = dv.getInt32(r + 4, true), z = dv.getInt32(r + 12, true), rad = dv.getInt16(r + 30, true), g = dv.getInt16(r + 18, true) & 0xFFF, half = dv.getInt16(r + 24, true), k4 = k === 4;
    let lad = -1, best = LP_NEAR;
    ladPhys.lads.forEach((L, j) => { for (const p of L) { const d = Math.hypot(p[0] - x, p[1] - z); if (d < best) { best = d; lad = j; } } });
    if (lad >= 0) out.push({i, x, z, rad, g, half, k4, lad});
  }
  return out;
}
function ladPhysMsg(m) {
  if (m.lads) ladPhys.lads = m.lads;
  if (m.on !== undefined) ladPhys.on = !!m.on;
  if (typeof m.fire === 'number') {
    const zs = ladZones().filter(z => z.lad === m.fire);
    ladPhys.fire = zs.length && ladPhys.on ? {z: zs[0], n: 0, vb: vm ? vm.vblanks : 0} : null;
    postMessage({type: 'ladPhys', lad: m.fire, zone: ladPhys.fire ? ladPhys.fire.z.i : -1});
  }
  if (m.ask) postMessage({type: 'ladPhys', zones: ladZones(), on: ladPhys.on, n: ladPhys.lads.length});
}
// fpsFrame's play pad, last: the held-off action near a ladder zone, or the walk-in of a fired one
function ladPhysPad(p) {
  const F = ladPhys.fire;
  if (F && (!ladPhys.on || F.n >= LP_FRAMES || (vm && vm.vblanks - F.vb > LP_VB))) ladPhys.fire = null;
  else if (F) {
    const a = F.z.g * Math.PI / 2048, fx = -Math.sin(a), fz = -Math.cos(a);
    if (F.n++ === 0) { dv.setInt32(0xA89C8, Math.round(F.z.x - fx * LP_BACK), true); dv.setInt32(0xA89D0, Math.round(F.z.z - fz * LP_BACK), true); }
    dv.setInt16(0xA89F6, F.z.g, true);
    return 0xFFFF & ~PAD_UP & ~PAD_CIRCLE;
  }
  if (!ladPhys.on || !ladPhys.lads.length) return p;
  const x = dv.getInt32(0xA89C8, true), z = dv.getInt32(0xA89D0, true), gp = dv.getInt16(0xA89F6, true) & 0xFFF;
  for (const Z of ladZones()) {
    const d = Math.hypot(Z.x - x, Z.z - z);
    // kind 4 (doors) fire on the walk-in alone (measured 4/077: w only, door state 10): up is held off while the
    // player faces the zone's way inside its radius + LP_UPPAD; kinds 2 / 3 need the action (circle without R1)
    if (Z.k4) { const da = Math.abs(((gp - Z.g + 2048) & 0xFFF) - 2048); if (d < Z.rad + LP_UPPAD && da < Z.half + 256) p |= PAD_UP; }
    else if (d < Z.rad + LP_PAD && (p & PAD_R1) !== 0 && (p & PAD_CIRCLE) === 0) p |= PAD_CIRCLE;
  }
  return p;
}
function fpsButtons(f, aim) {
  let p = 0xFFFF;
  const taps = f.taps || {}; if (tapSeen === null) tapSeen = Object.assign({}, taps);
  const tapped = new Set(Object.keys(taps).filter(k => (tapSeen[k] || 0) !== taps[k]));
  tapSeen = Object.assign({}, taps);
  const held = k => f.keys.includes(k) || tapped.has(k);
  const walk = held('w') || held('s'), act = held('e');
  if (held('w')) p &= ~PAD_UP;
  if (held('s')) p &= ~PAD_DOWN;
  // a click shorter than a game frame still fires once: every mousedown bumps f.shots
  const clicked = shotSeen !== null && (f.shots || 0) !== shotSeen; shotSeen = f.shots || 0;
  // Outside play (title, item menu, pickups, cutscenes) the mouse button is the circle button as is: held while held, one
  // frame for a click shorter than a frame. The play auto-fire (4 frames on, 4 off while held) turned one long click
  // into a confirm every 8 frames there, and its tail ran on into the next menu or into play (user report: menus
  // fired clicks later).
  if (!aim) { fireT = 0; if (f.fire || clicked || act) p &= ~PAD_CIRCLE; }
  const firing = aim && (f.fire || clicked || fireT > 0);
  if (aim && (firing || (!walk && !act))) p &= ~PAD_R1;
  if (firing) { if (fireT % 8 < 4) p &= ~PAD_CIRCLE; fireT = (fireT + 1) % 8; }
  else if (aim && act) p &= ~PAD_CIRCLE;
  if (held('shift') && (!aim || (walk && !firing))) p &= ~PAD_X;
  if (held('tab') || held('enter')) p &= ~PAD_START;
  // NOT THE GAME (user 2026-10-22: "click my mouse [on] press start in the main menu ... not only enter", "mouse cursor
  // and mouse selection in the main menu", "active zones on left and right, the green arrows"). TITLE.BIN (notes/
  // TITLE_MENU_INPUT.md): PRESS START and the menu are both state 0x8007FAF4 = 0xA, the menu once 0x800803F4 & 4 (START
  // accepted; & 8 = its labels faded in, input on); the NEW GAME submenu is state 0xC. Both menus are one-label carousels with green arrows at x 96..109 and
  // 216..229, y 137..150, moved by a fresh LEFT / RIGHT press and confirmed by a fresh START. f.cur = the page's mouse
  // cursor in game pixels (titlemouse.js). A click: on PRESS START, Start; on an arrow, Left / Right; elsewhere in a menu,
  // Start (confirm); a right click (f.back), X (back). Each held 4 passes (a one-pass press could be missed) and never
  // with circle (Start with circle held was ignored: measured, a 300 ms click left state 0xA, Enter went on to 0xC).
  if (title === 2) {
    const st = dv.getInt32(0x7FAF4, true), menu = (st === 0xA && (dv.getUint32(0x803F4, true) & 4)) || st === 0xC;
    const backed = backSeen !== null && (f.back || 0) !== backSeen; backSeen = f.back || 0;
    if (st === 0xA || st === 0xC) {
      if (clicked) {
        const c = f.cur, inY = c && c[1] >= 131 && c[1] <= 156;
        titleBtn = {n: 4, bits: !menu ? PAD_START : inY && c[0] >= 88 && c[0] <= 117 ? PAD_LEFT : inY && c[0] >= 208 && c[0] <= 237 ? PAD_RIGHT : PAD_START};
      } else if (backed && menu) titleBtn = {n: 4, bits: PAD_X};
      if (f.fire || titleBtn.n) p |= PAD_CIRCLE;
      tSeq = [];
    } else { titleBtn.n = 0; if (st === 0xF || st === 0x10) p = titleOptLoad(f, p, st, clicked, backed, act); else tSeq = []; }
    if (titleBtn.n > 0) { p &= ~titleBtn.bits; titleBtn.n--; }
  }
  if (!aim && held('a')) p &= ~PAD_LEFT;
  if (!aim && held('d')) p &= ~PAD_RIGHT;
  return p;
}

// NOT THE GAME (user 2026-10-22: "I cannot select anything in the options menu. Can you add active zones in there?").
// The OPTION screen (state 0x10) and LOAD GAME (state 0xF) by mouse: notes/TITLE_MENU_INPUT.md "OPTION and LOAD GAME
// screens for mouse input". A click becomes a short script of pad presses (each held 4 passes, released 4) and, where
// the notes show the game redraws from the cursor every frame, a direct cursor write; each step waits for its page to
// take input. Confirm / cancel are the raw buttons that the button config 0x80063564 turns into 0x20 / 0x40.
const PAD_SQUARE = 0x8000;
let tSeq = [], tPh = 0, wheelSeen = null, spaceSeen = null;
const tStep = (o, when) => Object.assign(o, {when, wait: 0, tries: 0});
const tPress = (bits, when) => tStep({bits}, when);                       // one press
const tUntil = (done, bits, when) => tStep({done, bits}, when);           // presses until done()
const tDo = (fn, when) => tStep({fn}, when);                              // a write
function tRun(p) {
  const h = tSeq[0]; if (!h) return p;
  if (tPh === 0 && h.when && !h.when()) { if (++h.wait > 300) tSeq = []; return p; }
  if (h.fn) { h.fn(); tSeq.shift(); return p; }
  if (h.done && tPh === 0 && (h.done() || ++h.tries > 8)) { tSeq.shift(); return tRun(p); }
  if (++tPh <= 4) p &= ~h.bits;
  if (tPh >= 8) { tPh = 0; if (!h.done) tSeq.shift(); }
  return p;
}
// the zone under game-pixel point c (the ADJUST SCREEN offset taken off): a list of steps, or {hold: bits} for a value
// arrow (pressed while the mouse button is held; the game's own accelerating repeat does the rest)
function tZone(c, st) {
  const u32 = a => dv.getUint32(a, true), s16 = a => dv.getInt16(a, true);
  const cfg = dv.getUint16(0x63564, true), OK = cfg === 1 ? PAD_X : PAD_CIRCLE;
  if (!c) return null;
  const x = c[0] - 2 * s16(0x7FB30), y = c[1] - 2 * s16(0x7FB32);
  const In = (x0, x1, y0, y1) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  const w32 = (a, v) => () => dv.setUint32(a, v, true);
  if (st === 0xF) {
    const sub = u32(0x81994), EC = () => u32(0x818EC), F0 = u32(0x818F0);
    const on = () => dv.getUint8(0x7FB54) === 0x80 && u32(0x81994) === sub && u32(0x803F8) !== 0;   // the page's first pass done
    // prev / next here are the game's 0x800 / 0x40 = pad Left / Right (measured on the yes / no dialog: A / D toggle it,
    // W / S do nothing); Up / Down go along for the lists, where the notes read them as Up / Down
    const PREV = PAD_LEFT | PAD_UP, NEXT = PAD_RIGHT | PAD_DOWN;
    if (sub === 4) {                                   // "end loading?" yes / no (cursor 0 yes, 1 no; Left/Right toggle)
      // English (gvmtitleen.js) moves the words: Yes x 122..148, No x 162..184, y 185..195 (notes/TITLE_TEXT_EN.md)
      const t = msgEn ? (In(120, 150, 180, 200) ? 0 : In(160, 186, 180, 200) ? 1 : -1)
                      : (In(136, 177, 178, 200) ? 0 : In(178, 240, 178, 200) ? 1 : -1);
      return t < 0 ? null : [tUntil(() => EC() === t, PAD_RIGHT, on), tPress(OK, on)];
    }
    if (sub === 5) {
      const t = In(69, 236, 53, 66) ? 0 : In(69, 236, 68, 81) ? 1 : In(104, 187, 83, 96) ? 2 : -1;
      if (t < 0) return null;
      return [tUntil(() => EC() === t, (t - EC() + 3) % 3 === 2 ? PREV : NEXT, on), tPress(OK, on)];
    }
    if (sub === 7) {
      if (!In(16, 303, 37, 186)) return null;
      const k = Math.floor((y - 37) / 30), t = (F0 + k) & 15, d = k - ((EC() - F0) & 15);
      return [tUntil(() => EC() === t, d < 0 ? PREV : NEXT, on), tPress(OK, on)];
    }
    return [tPress(OK, on)];                          // messages (no card, errors): confirm
  }
  const page = u32(0x81998), step = () => u32(0x8199C), fade = () => dv.getUint8(0x7FB54) === 0x80;
  const rdy = s => () => fade() && step() === s, B4 = 0x819B4, B8 = 0x819B8;
  if (page === 1) {                                    // the carousel: front = confirm, side panel / arrow = turn
    const t = u32(0x819DC), six = t === 0x400000 || t === 0x200000, sv = six ? 0x2AA : 0x333;
    const settled = () => rdy(2)() && u32(B4) % sv === 0;
    if (In(99, 220, 106, 147)) return [tPress(OK, settled)];
    if ((six ? In(-3, 114, 100, 139) : In(-12, 102, 97, 135)) || In(208, 221, 160, 173)) return [tPress(PAD_RIGHT, settled)];
    if ((six ? In(206, 322, 99, 138) : In(217, 331, 97, 135)) || In(96, 109, 160, 173)) return [tPress(PAD_LEFT, settled)];
    return null;
  }
  if (page === 3) {                                    // ADJUST SCREEN: a diamond of 4 boxes; editing: value arrows
    if (step() === 3) {
      const r = u32(B4), ax = r === 1 ? 61 : 125, ay = r === 1 ? 119 : 79;
      if (In(ax - 3, ax + 16, ay - 3, ay + 16)) return {hold: PAD_LEFT};
      if (In(ax + 53, ax + 72, ay - 3, ay + 16)) return {hold: PAD_RIGHT};
      return [tPress(OK, rdy(3))];
    }
    const boxes = [[116, 144], [52, 104], [116, 64], [180, 104]], i = boxes.findIndex(([bx, by]) => In(bx, bx + 87, by, by + 31));
    return i < 0 ? null : [tDo(w32(B4, i), rdy(2)), tPress(OK, rdy(2))];
  }
  if (page === 4) {                                    // KEY CONFIG: A / B / C-TYPE, EXIT in one row
    const ready = () => fade() && [3, 4].includes(u32(0x819B0)) && u32(0x819A8) === 0;
    if (!In(16, 303, 48, 63)) return null;
    return [tDo(w32(B8, Math.floor((x - 16) / 72)), ready), tPress(OK, ready)];
  }
  if (page === 6 || page === 7) {                      // SOUND (4 rows) / VIBRATION (2 rows); editing: value boxes, arrows
    const snd = page === 6, y0 = snd ? 48 : 80, n = snd ? 4 : 2;
    if (step() === 3) {
      const open = () => rdy(3)() && (!snd || dv.getInt32(0x819A8, true) === 0x93), r = u32(B4);
      const pick = want => [tUntil(() => u32(B8) === want, PAD_LEFT, open), tPress(OK, open)];
      if (snd && r === 0 && In(129, 197, 56, 71)) return pick(0);
      if (snd && r === 0 && In(199, 267, 56, 71)) return pick(1);
      if (!snd && In(133, 201, 88, 103)) return pick(1);
      if (!snd && In(203, 271, 88, 103)) return pick(0);
      const ay = r === 1 ? 89 : 120;
      if (snd && r && In(141, 160, ay - 3, ay + 16)) return {hold: PAD_LEFT};
      if (snd && r && In(237, 256, ay - 3, ay + 16)) return {hold: PAD_RIGHT};
      return [tPress(OK, open)];
    }
    if (In(32, 45, snd ? 40 : 70, snd ? 53 : 83)) return [tPress(PAD_UP, rdy(2))];
    if (In(32, 45, snd ? 168 : 140, snd ? 181 : 153)) return [tPress(PAD_DOWN, rdy(2))];
    if (!In(48, snd ? 124 : 128, y0, y0 + 32 * n - 1)) return null;
    return [tDo(w32(B4, Math.floor((y - y0) / 32)), rdy(2)), tPress(OK, rdy(2))];
  }
  return [tPress(OK, fade)];                           // MONITOR TUNING (any click leaves), the rest: confirm
}
function titleOptLoad(f, p, st, clicked, backed, act) {
  if (!act) p |= PAD_CIRCLE;                           // the mouse button is not the circle button here
  const cfg = dv.getUint16(0x63564, true), NO = cfg === 0 ? PAD_X : cfg === 1 ? PAD_CIRCLE : PAD_SQUARE;
  const z = (clicked || f.fire) ? tZone(f.cur, st) : null;
  if (clicked && z && !z.hold && tSeq.length < 4) tSeq.push(...z);
  if (z && z.hold) p &= ~z.hold;
  if (backed && tSeq.length < 4) tSeq.push(tPress(NO));
  // the wheel: Up / Down on the lists (LOAD file list and card slots, SOUND, VIBRATION)
  const wh = f.wheel || 0, dw = wheelSeen === null ? 0 : wh - wheelSeen; wheelSeen = wh;
  if (dw && tSeq.length < 4) tSeq.push(tPress(dw < 0 ? PAD_UP | (st === 0xF ? PAD_LEFT : 0) : PAD_DOWN | (st === 0xF ? PAD_RIGHT : 0)));
  // Space on the LOAD screen (app.js 'space' taps; user 2026-11-02 "spacebar support as confirming button"): one press of
  // the confirm bit after the button-config remap (OK as in tZone), once the page is settled (tZone's on())
  const sp = (f.taps || {}).space || 0, dsp = spaceSeen === null ? 0 : sp - spaceSeen; spaceSeen = sp;
  if (st === 0xF && dsp > 0 && tSeq.length < 4) {
    const sub = dv.getUint32(0x81994, true);
    tSeq.push(tPress(cfg === 1 ? PAD_X : PAD_CIRCLE, () => dv.getUint8(0x7FB54) === 0x80 && dv.getUint32(0x81994, true) === sub && dv.getUint32(0x803F8, true) !== 0));
  }
  return tRun(p);
}

// Part i's GsCOORDINATE2 pointer is at +0x2C + 8*i; chaining coord up the super links to the actor's own
// coordinate (+0x180) gives the part in model space. Viewer bone b is game part b + 1 (part 0 has no coordinate).
// A coordinate under a super is composed by GsGetLws (8003444C -> 8002D8A8) with ApplyMatrixLV (8002DADC), which splits
// t into t >> 15 and t & 0x7FFF and passes the high part through a 16-bit GTE register: what the draw uses is lvEff(t).
// Only an out-of-range t differs: the Licker tongue's coordinates hold 0x7FFFFFFF (OBJ_71 as loaded), drawn as -1.
// The top coordinate (super 0) is copied as it is.
function lvEff(v) {
  const a = Math.abs(v), hi = (((v < 0 ? -1 : 1) * Math.floor(a / 32768)) << 16) >> 16;
  return hi * 32768 + (v < 0 ? -(a & 0x7FFF) : a & 0x7FFF);
}
function coord(c, o) {
  const p = c & 0x1FFFFF, top = !dv.getUint32(p + 0x4C, true);
  for (let i = 0; i < 9; i++) o[i] = dv.getInt16(p + 4 + i * 2, true) / 4096;
  for (let i = 0; i < 3; i++) { const v = dv.getInt32(p + 0x18 + i * 4, true); o[9 + i] = top ? v : lvEff(v); }
}
function mul(P, M) {        // M = P * M (parent applied after the child), rows m[0..8], translation m[9..11]
  const r = new Float64Array(12);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) r[i * 3 + j] = P[i * 3] * M[j] + P[i * 3 + 1] * M[3 + j] + P[i * 3 + 2] * M[6 + j];
    r[9 + i] = P[i * 3] * M[9] + P[i * 3 + 1] * M[10] + P[i * 3 + 2] * M[11] + P[9 + i];
  }
  M.set(r);
}
// Object-list 3D models: the stage modules' props (STG0 room 1's dartboard) and effect models. TEST.BIN 800983B8(entry)
// loads EFFECTX.BIN package `entry` (sector offsets 0x800A730C, disc position 0x80058CD4) at 0x800B4064 into 0x800C06F8
// and links its model i into slot i (base 0x800C06F8 + 0xEC*i: +0x10 part count, +0x14 (coord, object) pairs, +0x54 the
// model's coordinate list, stride 0x50, +0x68 the slot's own GsCOORDINATE2, which the list's root is linked under).
// 80093638 walks the 180 object records (0x44 bytes at 0x800BD648) while 0x800B87E0 == 2 or 0x800A8A00 != 0, and
// 80099304 draws a record's slot (+0x22) through 8009F5EC when f = +0x1C has !(f & 1), f & m, f & 4, f & 0x400,
// f & m & 0xE7BF and f & 0x20 (m = 0x800BD644). Sent per slot: the viewer model (FX_ + the package's byte offset in
// EFFECTX.BIN, the catalog's id), whether the game draws it this frame, and each coordinate's world matrix.
// The item menu (Start) is CONPAU.BIN's task, entry 0x800C0BC8 (80013860(1, ...)), looping 800C0D90 (OT clear, state
// handler), 800C0E88 (object walk + menu sprites), 8007DEF4, 8007E42C, yield 80013880(1). 0x800B4048 is 1 while it runs
// (8007A484 sets it on Start, 80087784 clears it); the frame shown then is the game's own full picture.
let inMenu = false;
let fxmPkg = null;                                              // {at, entry} of the last package load
let descRec = -1;                                               // the item menu's last Check record (docHook)
let roomFile = null;                                            // the last room load's roomFileNow() (fxmHook)
function roomFileNow() {
  const st = dv.getInt16(0xB4EB0, true), rm = dv.getInt32(0xB4130, true), pos = dv.getUint16(0xA8A04, true);
  const bit = (b, i) => (dv.getUint32((b & 0x1FFFFF) + ((i >>> 5) << 2), true) & (0x80000000 >>> (i & 31))) !== 0;
  let fi = pos || (rm & 0xFFFF);
  if (st === 2) { if (bit(0x80063750, 0x70) && rm - 13 >= 0 && rm - 13 < 2) fi += 4; if (bit(0x80063730, 0x3C) && rm === 15) fi += 4; }
  if (st === 6 && !pos) fi = 14;
  const tab = st >= 0 && st < 18 ? dv.getUint32(0xA629C + 4 * st, true) & 0x1FFFFF : 0;
  return {sr: st + '/' + rm, fi, sec: tab ? dv.getUint32(tab + 4 * fi, true) : -1};
}
// The entry of the room on screen: the one taken at its load, or (a savestate start: no load seen) the rule now.
function roomFileOf() { const k = dv.getInt16(0xA8A5C, true) + '/' + dv.getInt16(0xB4218, true); return roomFile && roomFile.sr === k ? roomFile : roomFileNow(); }
const fxmIds = new Map();                                       // package address -> entry (a savestate's own package)
let scPass = 0, scXa = [];
// the thread each room-entry start took (BUGS 6 follow-up 2026-11-29: a revisit starts the scene's entry again and its
// thread ends 2-3 passes later through the revisit branch; tools/vm/bugs06/revisit_all.js): scStPend = starts this pass
// with the live mask before each, resolved on the next pass to scThrP[thread] = its start pass (-1 = not live / not an
// entry's); snapshot sce[4] = scThrP, sce[5] = every start resolved since the last snapshot, [entry, pass, thread]
// (a scene's entry starts its child entries a few passes later, so the page tracks each one, not just the last)
const scStPend = [], scThrP = new Array(10).fill(-1), scStarts = [];
const scLiveMask = () => { let m = 0; for (let i = 0; i < 10; i++) m |= (dv.getUint16(0xB8450 + i * 88 + 8, true) & 1) << i; return m; };
function scThreads() {
  const m = scLiveMask();
  for (let i = 0; i < 10; i++) if (!((m >> i) & 1)) scThrP[i] = -1;
  let taken = 0;
  for (const p of scStPend) {
    const nb = m & ~p.M & ~taken, t = nb ? 31 - Math.clz32(nb & -nb) : -1;
    if (t >= 0) { taken |= 1 << t; scThrP[t] = p.P; }
    scStarts.push([p.e, p.P, t]);
  }
  scStPend.length = 0;
}
function fxmHook() {
  vm.hooks.set(0x800983B8, v => { fxmPkg = {at: dv.getUint32(0xB4064, true) >>> 0, entry: v.r[4]}; return true; });
  // The room's STGBG entry, taken at the load (80092908, from 800929EC / 80093150) by the function's own rule: the
  // stream position 0x800A8A04, else the room; stage 2 adds 4 for rooms 13 / 14 once flag 0x70 (bank 0x80063750) is set
  // and for room 15 once flag 0x3C (bank 0x80063730) is: 2/15 after Hypnos 1 is entry 19, sector 0x729, not 0x5F5
  // (BUGS 26); stage 6 with no stream position is 14. roomFile = [entry, sector of 0x800A629C[stage][entry]].
  vm.hooks.set(0x80092908, () => { roomFile = roomFileNow(); return true; });
  propSideHook(); noFoesHook();
  docHook(); readExitHook();
  // The scene clock for the page's edited subtitles (BUGS 6, gvmmsg.js msgEdit): script-runner passes (8008DDD4, one a
  // main-loop pass; engine.js ports 8008D7E8, so its own address never hooks) and the voice starts (op 0x63, 8008CB90:
  // track, channel) at the pass they ran in. Measured headless (tools/vm/bugs06/sceneclock.js 7/0 3): a scene's bake
  // frame = pass since its thread went live + 8 for the voice starts, + 7 for the captions, in all 3 + 6 of 7/0 e3.
  vm.hooks.set(0x8008DDD4, () => { scPass++; scThreads(); return true; });
  // a cutscene skip (8008D7E8: each waiting thread jumps to its next 0x5A, the call to 80088B38 returns to 8008D9A8): a
  // count in sce[3], so the page's edited subtitles stop with the scene (gvmmsg.js msgEditFrame). The JS port of 8008D7E8
  // (engine.js) counts the same jumps in self.scSkip.
  vm.hooks.set(0x8008D9A8, () => { self.scSkip = (self.scSkip | 0) + 1; return true; });
  // the room script entry last started (8008DB3C(first, i)), for the page's per-scene camera framing (gamevm.js CAM_FRAME)
  // (snapshot sce: [entry, 1 while GsRVIEW2 0x800B41F8's super is not the player's head 0x800A8A08 = a script's camera])
  // sce[2]: scPass when that entry was started (the edited cameras' clock, gvmmsg.js msgEditFrame)
  { const prev = vm.hooks.get(0x8008DB3C); vm.hooks.set(0x8008DB3C, v => { scEntry = v.r[5] | 0; scEntryP = scPass;
    scStPend.push({e: scEntry, P: scPass, M: scLiveMask()}); return prev ? prev(v) : true; }); }
  vm.hooks.set(0x8008CB90, v => { const p = dv.getUint32(v.r[4] & 0x1FFFFF, true) & 0x1FFFFF; scXa.push([scPass, dv.getInt16(p + 2, true), dv.getInt16(p + 4, true)]);
    // NOT THE GAME (BUGS 3, option xaFull): the script's own window +6 (a2 VBlanks) cut the line short; raised to the whole line
    const w = xaFull && XA_RUN[dv.getInt16(p + 2, true) + '_' + dv.getUint8(p + 4)];
    if (w && dv.getInt16(p + 6, true) === w[0]) dv.setInt16(p + 6, w[1], true);
    return true; });
  // Movies: script op 0x24 (TEST.BIN 800891A4) fills the STR descriptor at 0x800B8230 from the movie table 0x800A3740
  // (stride 12: +0 BCD disc position, +4 frame count, +8 last frame) and calls the resident player 80014948(desc, last,
  // ...), which decodes the whole movie before it returns. The VM skips the player (returns at once, pc = ra), stops the
  // frame there and waits: the page plays fmv/MOV_n.mp4 and answers 'fmvDone'. Any other caller (a disc position not in
  // the table) is reported as n = -1 with its frame count, and the page holds black for its length at 15 fps.
  vm.hooks.set(0x80014948, v => {
    const pos = dv.getUint32(v.r[4] & 0x1FFFFF, true) >>> 0; let n = -1;
    for (let i = 0; i < 16; i++) if ((dv.getUint32(0x0A3740 + i * 12, true) >>> 0) === pos) { n = i; break; }
    fmvWait = {n, frames: n >= 0 ? dv.getUint32(0x0A3744 + n * 12, true) : v.r[5] >>> 0, fps: 15};
    // TITLE.BIN mode 0 (power-on) state 1 plays M/CAPCOM30.STR (8006DD40 -> 80014948(0x800803B8, 2, 1, 1) from 8006DED0):
    // its descriptor's +0 is the SLPS file-table entry's address (0x80058E58 = BCD 30:19:22, 1125 sectors), not the BCD
    // position TEST.BIN's 0x800B8230 holds, +0x0C the frame count (224); a1 = 2 (double speed, not checked in code): 30 frames/s
    // (DuckStation 2026-10-12: on screen VBlanks 1236-1674, 2.02 VBlanks a frame), where TEST.BIN's MOV_n are 15. The
    // page plays fmv/CAPCOM30.mp4 (encoded at 30 fps).
    if (n < 0 && pos === 0x80058E58) fmvWait = {n: -1, file: 'CAPCOM30', frames: dv.getUint32((v.r[4] & 0x1FFFFF) + 12, true) || 224, fps: 30};
    // The player owns the drive: it seeks to the movie and streams it, and the drive is idle when it returns. Skipped,
    // the drive kept streaming what was on before (the typewriter's XA music) and the SPU kept its buffered XA, so the
    // music came back for a moment after the movie until the game's next CD command (user 2026-11-11: "when I press
    // enter during first fmv cutscene, it abruptly plays the intro music fragment then switches to the "I can't
    // remember" screen"). Now the drive pauses and the XA buffer empties here, as after the real player.
    fmvWait.cd = {reading: !!(cd && cd.reading), mode: cd ? cd.mode : 0, xa: spu ? spu.cdN : 0};
    if (cd) { cd.reading = false; cd.q = cd.q.filter(e => !e.sector); cd.stat = 0x02; }
    if (spu) { spu.cdN = spu.cdR = spu.cdW = 0; spu.cdHold = true; spu.cdIdle = 0; spu.cdLL = spu.cdLR = 0; }
    if (stageSel) { v.r[2] = 0; return; }                 // a stage select start runs unshown: its movies are skipped
    v.r[2] = 0; v.pc = v.r[31] >>> 0; v.halt = true; return true;
  });
}
let fmvWait = null;
function dieShown() { return dv.getInt32(0xB7F6C, true) === 3 && dv.getInt32(0xA303C, true) >= 7; }
// The sound is made on the audio thread (gamevm.js's worklet) by a mirror of this SPU: this one keeps answering the VM's
// register reads and logs every input that changes the sound (register and DMA writes, CD audio, settings) stamped with
// its sample clock; each VBlank's log goes to the mirror, which replays it on its own clock ~40 ms behind. Mixing here
// and sending PCM starved the output whenever this thread stalled (a slow frame, CPU load elsewhere, GC): the music
// broke up and slowed. Now a stall only delays the next key-ons, as a stalled CPU does on hardware; notes already
// playing go on. Measured headless: replaying the log gives the same samples, bit for bit (85 s, 4228 ops).
let mirrorSync = true, xaLevelOn = true;
function mirrorOn() {
  if (!spu || !audioPort || spu.log) return;
  spu.log = {buf: new Uint32Array(1 << 14), n: 0, side: []}; spu.silent = true; spu.take(); mirrorSync = true;
}
// hush: the attract demo runs unshown and unheard, but when it quits to the logo its voices' release and the reverb still
// ring (measured headless: rms 4273 at the first shown frame, 241 after 1 s, 14 after 2 s, then silence through the
// logo). After a silent demo that is a stray sound before the title, so nothing is played from the switch until the game
// keys on its next sound (spu.kons moves); the mirror then starts from that frame's state.
let hush = null;
// The hush's end (2026-11-11, user: the first click on the title "produces abrupt sound effect that is cut", the second
// plays fully): the mirror used to start from the snapshot taken after the VBlank that keyed the sound on, so its first
// ~16 ms were already rendered here, never heard, and the worklet's start pad (40 ms) came before the rest. Measured in
// the app's page: the first click's sound peaked 0.24 with no attack block, the second 0.34 after a 0.056 attack. Now the
// state at the end of each silent VBlank is kept (copied in place, no new buffers) and, when the hush ends, the mirror
// starts from it and replays that VBlank's inputs: the key-on lands at its own sample, attack included.
let hushSt = null, hushP = 0;
function hushKeep() {
  const o = hushSt;
  if (!o || !o.ram || !o.ram.byteLength) { hushSt = spu.state(); hushP = spu.pos; return; }
  o.v = spu.v.map(x => Object.assign({}, x, {s: x.s.slice(), prev: x.prev.slice()})); o.sw = spu.sw.map(e => ({level: e.level, div: e.div}));
  for (const k of SPU_STATE) { const x = spu[k]; if (ArrayBuffer.isView(x)) { if (o[k] && o[k].length === x.length && o[k].byteLength) o[k].set(x); else o[k] = x.slice(); } else o[k] = x; }
  hushP = spu.pos;
}
// Steam Audio (NOT the game; gvmspu.js saPost): each VBlank, where the game's 3D sounds are, read from its own state.
// In stereo (0x800634C5) 80081B74 plays an actor's sound on one of 3 positional channels (busy mask 0x8006359E); channel
// c's actor is the word at 0x800B7DF8 + c * 8, its voices are the halfword at 0x800634D8 + c * 2 and the next one (18/19,
// 20/21, 22/23: 80012D38 keys the bank's tone s8 on the first, s8 + 1 on the second). The source is the actor's
// position (+0x198, what 800852B8 aims the pan at); the listener is 0x800A89B0's position (+0x18) and yaw (+0x46), the
// game's camera in game mode and the viewer's ear in the sound box (sndListener). Only changes are logged (op 6).
function spuSa() {
  if (!dv || !spu.saSet) return;
  const busy = ram[0x634C5] ? dv.getUint16(0x6359E, true) : 0;
  for (let c = 0; c < 3; c++) {
    const a = dv.getUint32(0xB7DF8 + c * 8, true), v = dv.getUint16(0x634D8 + c * 2, true);
    const ok = ((busy >> c) & 1) && (a >>> 24) === 0x80 && (a & 0x1FFFFF) < 0x1FF000;
    if (v < 23) { spu.saSet(64 + v, ok ? c : -1); spu.saSet(65 + v, ok ? c : -1); }
    if (ok) { const o = a & 0x1FFFFF; spu.saSet(c * 3, dv.getInt32(o + 0x198, true)); spu.saSet(c * 3 + 1, dv.getInt32(o + 0x19C, true)); spu.saSet(c * 3 + 2, dv.getInt32(o + 0x1A0, true)); }
  }
  // the listener's height for the simulation's rays (y is down): the ear, 1600 above the player's feet in game mode; the
  // sound box's ear is the viewer's camera (sndEar's p[4] = 0) or an actor's feet (p[4] = 1600)
  const lift = snd ? snd.earUp || 0 : 1600;
  spu.saSet(48, dv.getInt32(0xA89C8, true)); spu.saSet(49, dv.getInt32(0xA89CC, true) - lift); spu.saSet(50, dv.getInt32(0xA89D0, true));
  spu.saSet(51, dv.getUint16(0xA89F6, true) & 0xFFF);
}
function mirrorOut() {
  spu.sync();
  if (typeof rsTick === 'function') rsTick();          // NOT THE GAME: roach voices steered to their place (roachsnd_w.js)
  spuSa();
  const hushed = hush !== null;
  if (hush !== null && (spu.kons || 0) !== hush) hush = null;
  if (warp || fmvWait || hush !== null) {   // unshown: the mirror restarts from a snapshot after
    spu.logTake(); mirrorSync = true;
    if (hush !== null && !warp && !fmvWait) hushKeep(); else hushSt = null;
    return;
  }
  if (mirrorSync && hushed && hushSt) {   // the hush ended in this VBlank: from the state before it, then its inputs
    mirrorSync = false; const st = hushSt; hushSt = null;
    audioPort.postMessage({state: st, p: hushP}, [st.ram.buffer, st.cdRing.buffer]);
    const L = spu.logTake();
    if (L) audioPort.postMessage({p: spu.pos, ops: L.ops, side: L.side}, [L.ops.buffer, ...L.side.map(x => x.buffer)]);
    else audioPort.postMessage({p: spu.pos});
    return;
  }
  hushSt = null;
  if (mirrorSync) {
    mirrorSync = false; spu.logTake(); const st = spu.state();
    audioPort.postMessage({state: st, p: spu.pos}, [st.ram.buffer, st.cdRing.buffer]); return;
  }
  const L = spu.logTake();
  if (L) audioPort.postMessage({p: spu.pos, ops: L.ops, side: L.side}, [L.ops.buffer, ...L.side.map(x => x.buffer)]);
  else audioPort.postMessage({p: spu.pos});
}
// Title start (page 'title screen'): slot 2 is the attract demo, which quits to the Capcom logo and TITLE.BIN when its
// recording ends (~60 frames). title 1 = the demo, run unshown; 2 = logo, title, its menus and the new game's prologue,
// the game's full picture; 0 = back in TEST.BIN's play loop (8006D3DC runs this frame, checked against its code word
// so TITLE.BIN's code at the same address never counts), where the viewer takes the room over as usual.
const CARD_HOLD_MS = 3000; let cardT = 0, cardS = 0;
let title = 0, playHit = false, playWord = 0, noPlay = 0;   // noPlay: passes in a row without the play loop
// NOT THE GAME (user 2026-10-22: "I don't know why, but a track demo plays in the PlayStation quality, in software
// mode"). demoView: the title's attract demo (title 2, demo byte 0x80063584 = 3, TEST.BIN's play loop running) drawn
// with the viewer's re-render like play - the room, actors, effects and HUD at the game's own camera - while title stays
// 2 in here, so the demo is never adopted as a new game (no sync, no mouse view, no cheats, no page warps, no F6). The
// frame message reports title 0 + demo 1 so the page loads the demo's room (gvmRoom, roomHold/roomAck) and draws it;
// cam.own is set, so the page draws the game's camera (gvmGameCam) and camHook never writes the mouse view. The demo's
// recorded pad drives it (80071C6C copies record words into 0x800B4EA4; the VSync handler 80010F20 forces pad type
// 0x80000 then): the page's pad is only START, which is what the game reads during a demo (80071C6C: real pad & 0x800,
// GunCon & 0x860 -> program change 1 = TITLE.BIN, the console's demo quit). Off as soon as the demo byte or a program
// change says the demo is over; the title then runs on as before (title 2, its menu and mouse zones).
let demoView = false, demoBtn = 0;
let fxDumpN = 0, traceLog = [];
let fxForce = false;
// The view the game drew this pass with: GsWSMATRIX, the eye and GTE H as the actor loop 8006D874 starts (it updates
// and draws every actor, the room is drawn with the same view). The cutscene script changes the camera later in the
// pass, after the draw, so the matrix at the pass's end is the NEXT pass's view (measured 10/4, the Umbrella cutscene:
// the loop of pass N always ran with the end-of-pass matrix of N-1; and pass 655 ended on a matrix no pass ever drew
// with). Sending the end-of-pass matrix put each cut one game frame early, beside actors not yet updated for it: the
// player's hands under the ground shot (fr 326, the game hides him in pass 327 before its first draw with that view),
// his face in front of the doors camera (fr 654) and the unused 655 view, all frames the console never shows
// (user report 2026-10-18, A/B against the game's own picture, stray-frame-video skill). Taken at the loop's first call
// in the pass; a pass without the loop (doors, menus, loads) sends the end-of-pass view as before.
let dcCam = null, dcCamPass = null;
function drawCamHook() {
  const prev = vm.hooks.get(0x8006D874);
  vm.hooks.set(0x8006D874, v => {
    if (!dcCam) { const c = gameCam(); dcCam = {ws: c.ws, eye: c.eye, h: c.h}; }
    return prev ? prev(v) : true;
  });
}
function camOut() { const c = gameCam(); if (dcCamPass) Object.assign(c, dcCamPass); return c; }          // debug (msg fxFull): the game's own software picture on every frame, the A/B ground truth for the viewer's render
// The title start shows the power-on sequence (user report 2026-10-12: "the headphones card was skipped", "the first FMV
// showing the Capcom logo being assembled was skipped"). The attract demo (slot 2) quits through the kernel's request 5,
// which the task-0 stub turns into 80013808(8): TITLE.BIN mode 3, the Capcom still and the title. A power-on runs program
// 2 instead: TITLE.BIN mode 0 (0x8007FB40), state 1 the CAPCOM30 movie, state 0 / 3-6 the violence warning crossfading
// into the headphones notice (strings 0x8007E950 / 0x8007E990), then the title (states 9, A). The first 80013808(8)
// after a title start is made 80013808(2). DuckStation, power-on (2026-10-12): state 1 at VBlank 962, 0 at 1682, 3 at
// 1739, 4 at 1757, 5 at 1863, 6 at 1895, 9 at 2196, the title (A) at 2384.
function titleBootHook() {
  let done = false;
  // (the demo's savestate stands mid-message in the Movie Theater; cut short, its show word 0x800B7B84 stayed set under
  // TITLE.BIN, which never touches it, and the box drew over the title: cleared as TEST.BIN goes)
  vm.hooks.set(0x80013808, v => { if (!done && title && (v.r[4] | 0) === 8) { v.r[4] = 2; done = true; dv.setUint32(0xB7B84, 0, true); } return true; });
  // NOT THE GAME (user 2026-10-22: "it takes a long time to load ... after clicking start"): the demo ran its whole
  // recording unshown first, ~2100 passes, 19 s of black screen (measured: TITLE.BIN mode 0 began 19-20 s after the
  // click). The kernel's program-change request 5, the one the demo's own end makes, is set at once instead.
  dv.setUint8(0x06358C, 5);
}
// Start skips a door transition (NOT THE GAME: the door machine 80090910 reads no pad; retail's only skip is the event
// scripts', 8008D7E8: a Start press jumps every thread armed by command 0x59 to its next command 0x5A, which reaches the
// game as is through fpsButtons). A press during the door states 1-12 (out, load, the door animation, the wait for the
// door sound) runs the game unpaced and unshown, like a route hop, until state 13 (the fade-in, shown) or 0 (user
// request, 2026-10-12: "make the cutscenes and door transitions skippable upon pressing start"). Measured 7/0 -> 0/0:
// 9.9 s as played, the skip reached state 11 in 4.0 s with 13 ms a frame (setTimeout's clamp; warpTick below).
let doorSkip = false;
// Stage select (page 'stage select', and game mode for a room with no save): the game's own debug start, from any save.
// DEBUG.BIN's menu (shipped on the disc, program 0) keeps the stage in 0x80063548 and the room in 0x8006352C (and
// 0x80063560 = room ? -1 : 0, read by nothing in retail), clears the demo byte 0x80063584 and starts TEST.BIN with
// 80013808(1). The switch is made through the kernel's own program-change request instead (byte 0x8006358C, polled
// every frame by 800116B4: stops the sound, kills tasks 0-2, clears its flags, then task 0 runs a stub that calls
// 80013808(n)); calling 80013808 straight from the play task left TEST.BIN's CD and sound work queued and the load
// hung. The request's stub is for TITLE.BIN; a watch on 80013808 turns its n into 1. Retail TEST.BIN's init 8006E530
// then writes 7/4 (the new game) over the selection, which the dev build evidently did not: the selection is captured
// at 8006E530 and put back right after those two stores (8006E558). Arrival: the init leaves 0x800B4044 (the trigger id
// a room load places the player by, as the demo starts set it) at 0xFFFF, which puts the player at a default outside
// the room (5800, 0, 1000 in 12/0 and 2/16); the trigger of a door into the room is written there once the init
// returns (8006D1C0), so the game's own arrival places the player at that entrance. Runs unshown until play.
// Streamed outdoor stages (1, 5, 6: LOC_*) also need the stream position 0x800A8A04: the chunk the streamer 80091578
// loads around. A door sets it (80090780: trigger word < 0 -> 0x800A8A04 = 0x800B4054 = (-trig) >> 8), the save/retry
// starts set a per-stage default (80084EBC, 80073B24, 800723E8's save branch: stage 5 -> 2, stage 1 rooms 1-4 ->
// 12/17/18/19, else 0), and the new-game init zeroes it (8006E648), which made stage 5 ask for chunk -2 and crash on
// the garbage model (unaligned lw at 800339A8). pos = the door's (-trig) >> 8, or -1 for the stage default.
// Not mirrored (no LOC room lacks a door in): the stage 6 default also puts the player at (11000, -12000, 84000).
// A door also loads its animation file (state 9: 80081830(anim) = kernel file 60 + anim into 0x80108000) before the
// stage's chunk preload (80093150 after a door; a start from TEST.BIN's entry runs 800929EC). Stage 6 at a nonzero
// position skips that preload (800930E0) and builds its area (80092AE0) from what the door left there, so the
// 2/0 -> 6/0 door (anim 1, pos 13) faulted on a cold start. The selection runs the same call in the game's own flow
// when a preload is first entered: pc -> 80081830 with ra = the preload, and the real ra is put back when it returns
// there (a nested vm.call's CD load never completed).
const selPosDefault = (st, rm) => st === 5 ? 2 : st === 1 && rm >= 1 && rm <= 4 ? [0, 12, 17, 18, 19][rm] : 0;
let stageSel = null;
// enabled spawn-list entries, counted the way the door path (800751CC) counts them: list 1 from [0x800B87F8]+4 until
// type & 0xF000 == 0xF000, disabled by bit id in 0x800636F0; list 2 from [0x800B87E8] until -1, disabled in 0x80063730
function selSpawnCount() {
  const bit = (b, i) => (dv.getUint32((b + ((i >>> 5) << 2)) & 0x1FFFFF, true) & (0x80000000 >>> (i & 31))) !== 0;
  let n = 0;
  for (let p = (dv.getUint32(0x0B87F8, true) & 0x1FFFFF) + 4; (dv.getInt16(p, true) & 0xF000) !== 0xF000; p += 24)
    if (!bit(0x800636F0, dv.getInt16(p + 2, true))) n++;
  for (let p = dv.getUint32(0x0B87E8, true) & 0x1FFFFF; dv.getInt16(p, true) !== -1; p += 24)
    if (!bit(0x80063730, dv.getInt16(p + 2, true))) n++;
  return n;
}
function selStart(m) {
  // m.set (debugging): [[addr, byte, or]] RAM bytes written with the entry, before the room loads (arrive.js SET), e.g. a
  // story flag that the room's load switch reads
  stageSel = {st: m.stage, rm: m.room, entry: m.entry ?? -1, pos: m.pos ?? -1, anim: m.anim ?? -1, pend: 1, keep: null, door: 0, ra: 0, set: m.set || []};
  vm.hooks.set(0x80013808, v => { if (stageSel && stageSel.pend === 1) { v.r[4] = 1; stageSel.pend = 2; } return true; });
  vm.hooks.set(0x8006E530, () => {
    if (stageSel && stageSel.pend === 2 && dv.getUint32(0x06E548, true) === 0xAC623548) stageSel.keep = [dv.getInt32(0x063548, true), dv.getInt32(0x06352C, true)];
    return true;
  });
  vm.hooks.set(0x8006E558, () => {
    if (stageSel && stageSel.keep) { dv.setInt32(0x063548, stageSel.keep[0], true); dv.setInt32(0x06352C, stageSel.keep[1], true); stageSel.keep = null; stageSel.pend = 3; }
    return true;
  });
  vm.hooks.set(0x8006D1C0, () => {
    if (stageSel && stageSel.pend === 3 && dv.getUint32(0x06D1B8, true) === 0x0C01B94C) {
      const S = stageSel;
      if (S.entry >= 0) dv.setInt16(0x0B4044, S.entry, true);
      if (S.pos >= 0) { dv.setInt32(0x0A8A04, S.pos, true); dv.setInt32(0x0B4054, S.pos, true); }
      else dv.setInt32(0x0A8A04, selPosDefault(S.st, S.rm), true);
      for (const [a, v, or] of S.set) { const p = a & 0x1FFFFF; ram[p] = or ? ram[p] | v : v; }
      S.pend = 4;
    }
    return true;
  });
  // Actor table size. A stage start (80074980, the path the selection takes) reserves a fixed 7 actors below the room
  // block (0xF57 = 7 * 0x231 words); a door (800751CC) counts the enabled entries of both spawn lists. A room with more
  // than 7 (3/13: ten 0x0F) overran its own placement list on the stage-start path and ran off the end of RAM. After
  // the group picker (8007467C) has chosen the list, the table is re-sized the way the door path sizes it. Rooms of 7
  // or fewer keep the stage-start layout untouched.
  vm.hooks.set(0x80074ADC, () => {
    if (!stageSel || dv.getUint32(0x074ADC, true) !== 0x0000A021) return true;
    const n = selSpawnCount();
    if (n > 7) {
      const top = dv.getUint32(0x0B8940, true), base = (top - n * 0x8C4) >>> 0;
      for (let a = base & 0x1FFFFF; a < (top & 0x1FFFFF); a += 4) dv.setUint32(a, 0, true);
      dv.setUint32(0x0AB820, base, true); dv.setUint32(0x0AF87C, n * 0x231, true);
    }
    return true;
  });
  for (const [at, word] of [[0x800929EC, 0x27BDFFD0], [0x80093150, 0x27BDFFD8]])
    vm.hooks.set(at, v => {
      const S = stageSel;
      if (!S || S.pend !== 4 || S.anim < 0 || dv.getUint32(at & 0x1FFFFF, true) !== word) return true;
      if (S.door === 0) { S.door = at; S.ra = v.r[31]; v.r[4] = S.anim; v.r[31] = at | 0; v.pc = 0x80081830; }
      else if (S.door === at) { S.door = -1; v.r[31] = S.ra; }
      return true;
    });
  dv.setInt32(0x063548, m.stage, true); dv.setInt32(0x06352C, m.room, true); dv.setInt32(0x063560, m.room ? -1 : 0, true);
  dv.setUint8(0x063584, 0); dv.setUint8(0x06358C, 5);
}
// The pass that reaches the play loop from the title (new game or load) is the first one the viewer draws: its display
// list (DrawOTag, later in the same pass) is walked as play, with the fade box in the fills. title flips only after the
// pass (loop), so that frame went out as the game's opaque full picture with no fills (measured 2026-10-12, new game:
// frame 4110, fade level 247, fills none), one frame of the 4:3 game picture where the viewer's room belongs.
function playHook() {
  playWord = dv.getUint32(0x06D3DC, true);
  vm.hooks.set(0x8006D3DC, v => {
    if (dv.getUint32(0x06D3DC, true) !== playWord) return true;
    playHit = true;
    if (cheatDoc >= 0 && !title && !inMenu && dv.getInt16(0xB403C, true) === 0 && cheatInPlay() && dv.getUint32(0x087F08, true) === 0x32020008) {   // andi v0, s0, 8
      const r = v.r, sp = (r[29] - 0x30) | 0, S = sp & 0x1FFFFF;     // cheatApply's file: 80087784's file branch, its frame
      dv.setUint32(S + 0x18, r[16], true); dv.setUint32(S + 0x1C, r[17], true); dv.setUint32(S + 0x20, r[18], true); dv.setUint32(S + 0x24, r[19], true);
      dv.setUint32(S + 0x28, 0x8006D3D8, true);
      r[29] = sp; r[16] = 8; r[17] = cheatDoc; v.pc = 0x80087F08; cheatDoc = -1;
      postMessage({type: 'cheatGot', doc: true});
      return true;
    }
    // (the idle demo too, demo byte 3: demoView, drawn as play from its first play pass; NOT THE GAME, user 2026-10-22)
    if (title === 2 && fx && !inMenu && !fxForce && dv.getInt16(0xB403C, true) === 0 && !dieShown()) fx.full = false;
    return true;
  });
}
// The same frame at the end of the item menu or the file reader (user report 2026-10-12: "a little blink for a frame when
// you pressed exit"): inMenu is read after a pass, and the pass that closes the menu (80087784 clears 0x800B4048 and sets
// 0x8006357C late in the play loop's pass, after 8006D3DC) then draws the room: its display list was kept whole as the
// full picture (measured, diary 0/1: frame 926, menu 0, picture opaque, mean 47 = the game's own room) while the page was
// already showing its room. gvmfx.js asks fx.pre() as each display list goes out; menuNow() is the inMenu test made then.
// And the other way (user report 2026-10-12: "upon entering the reading mode the HUD doesn't disappear right away"): the
// pass that starts the reader (diary 0/1, frame 920) went out effects-only as play while the frame said menu, so the page
// put that pass's HUD packets (the gun icon and the ammo box) on black and held them 242 ms, the next pass being the
// reader's load. picMenu is the menu state when the pass's picture went out; the frame reports that one (msg menu).
const menuNow = () => { const g = dv.getUint8(0xB4048); return (g === 1 || (g === 3 && !readOver)) && dv.getUint8(0x6357C) === 0; };
let picMenu = null;
function fxPre() {
  const m = menuNow(); picMenu = m;
  if (fxForce || title !== 0 || dv.getInt16(0xB403C, true) !== 0 || dieShown()) return;
  if (inMenu && fx.full && !m) fx.full = false;
  else if (!inMenu && !fx.full && m) fx.full = true;
}
// Rounds the game really fired (frame msg shot): 80078B08 (TEST.BIN; its first word 0x3C02800B, lui v0 0x800B for the
// weapon pointer 0x800A8970) is called only by the shot 800703E0, right after it spent a round (weapon +2 minus one,
// 0x800AFFC0 |= 1). A click with an empty gun (|= 2 instead), during a reload, in a cutscene, a menu or a door fires
// nothing and is not counted - the page's own click count (fps.shots) counts them all, so the enhanced-lighting shot
// light lit on clicks that fired nothing (user report 2026-10-04).
// DualShock rumble (rumble.js): 80013DBC(port, motor, VBlanks, strength) is where every 800738B0 call lands. The worker's
// pad is no DualShock, so the MIPS returns early; the hook stands in for one and the page plays it on a gamepad. The
// port's enable byte 0x80063648 is honoured. A permanent hook (set once per start).
function rumbleHook() {
  vm.hooks.set(0x80013DBC, v => {
    const port = (v.r[4] & 0xFF) ? 1 : 0;                         // the page drives port 0 only
    if (port === 0 && ram[0x063648] && dv.getUint32(0x013DBC, true) === 0x27BDFFE8)
      postMessage({type: 'rumble', k: (v.r[5] & 0xFF) ? 1 : 0, s: v.r[7] & 0xFF, n: v.r[6] & 0xFFFF});
    return true;
  });
}
// Room-object restarts, for the page's baked room clips: 80092D68 (a0 = room object i, 0x800A8CD0 + i * 0x318) sends
// every handle of the object back to its start key, and the first room draw 8006DBB8 after it shows the bake's frame 0
// (VIEWER.md "Restart leads": the start key is drawn first, for key start + 1's frame count - 1 at a script stage
// hook's restart, so frame 0 at F + 1; 2/9's per-frame switch runs before the draw and is drawn on its own frame). rst[i] = {n: room draws since, id: restart serial, k: the room}; frame
// msg rst [[i, n, id], ...] (gamevm.js gvmRoomObj -> catalog_view.js catLoadPose: bake frame n - 1 of the section's
// clip). A room change drops them. Permanent hooks (set once per start).
// 80092DF8 (script op 0x2A with dir 1) runs the object's handles backwards from where they are (ti = ci, ci - 1, speed
// -16, the frame counter kept): rst[i] = {n: 0, id, k, from: the entry it replaced as [its n, its from], or null when
// the object had none}, sent as [i, n, id, from]; catalog_view.js catOncePos turns that into a timeline position.
let rst = {}, rstId = 0;
function rstHook() {
  rst = {};
  vm.hooks.set(0x80092D68, v => {
    const i = ((v.r[4] >>> 0) - 0x800A8CD0) / 0x318;
    if (dv.getUint32(0x092D68, true) === 0x00003021 && Number.isInteger(i) && i >= 0 && i < 14)
      rst[i] = {n: 0, id: ++rstId, k: dv.getInt16(0xA8A5C, true) + '/' + dv.getInt16(0xB4218, true)};
    return true;
  });
  vm.hooks.set(0x80092DF8, v => {
    const i = ((v.r[4] >>> 0) - 0x800A8CD0) / 0x318;
    if (dv.getUint32(0x092DFC, true) === 0x8C8701D0 && Number.isInteger(i) && i >= 0 && i < 14) {
      const k = dv.getInt16(0xA8A5C, true) + '/' + dv.getInt16(0xB4218, true), o = rst[i] && rst[i].k === k ? rst[i] : null;
      rst[i] = {n: 0, id: ++rstId, k, from: o ? [o.n, o.from] : null};
    }
    return true;
  });
  vm.hooks.set(0x8006DBB8, () => { if (dv.getUint32(0x06DBB8, true) === 0x27BDFFA8) for (const i in rst) rst[i].n++; return true; });
}
function rstList() {
  const k = dv.getInt16(0xA8A5C, true) + '/' + dv.getInt16(0xB4218, true), out = [];
  for (const i in rst) { if (rst[i].k !== k) delete rst[i]; else out.push(rst[i].from === undefined ? [+i, rst[i].n, rst[i].id] : [+i, rst[i].n, rst[i].id, rst[i].from]); }
  return out.length ? out : undefined;
}
// 6/0's first visit: STG6's load 800EF8FC leaves the streamer 0x800A8CC0 off (flag 0x89 clear) and the game draws the
// intro set until the arrival hook's case 3 turns it on (controls.js navIntro60; gamevm.js gvmRoomModel)
// The room the page must have on screen to draw the game (gamevm.js gvmRoom answers 'roomAck' with it once its model is
// loaded, or at once when it needs none). The VM holds after a frame whose room the page has not answered while the
// viewer draws the picture (play, no door states, no menu): the page's room load (1-3 s, measured 3.2 s for 7/4) ran
// alongside the game, so the first second of the room went by under the page's black loading screen. The new game's
// fade-in from black (80091334(0, 8): 32 frames) was lost whole (user, 2026-10-12: "the very first in-engine cutscene
// starts without hiding the transition, it's supposed to quickly fade in from black").
let roomAck = null, roomHold = null, holdMs = 0;
const HOLD_MUTE = 1500;   // was 600 (2026-11-24): a first visit's room compile holds ~800 ms (4/1 -> 4/2 measured 803), which muted = a cut
function roomKey() { return dv.getInt16(0xA8A5C, true) + '/' + dv.getInt16(0xB4218, true) + (intro60() ? 'i' : '') + (roomAlt() ? '#' + roomFileOf().fi : '') + (b74Shown() ? '#b' : '') + (vtRoomShown() ? '#v' : ''); }   // + beta content: a demo room (VT)
// stage 2's +4 entries (roomFileNow): the room shows another set, so the page loads another model (gamevm.js gvmRoomModel)
function roomAlt() { const st = dv.getInt16(0xA8A5C, true), f = st === 2 ? roomFileOf() : null; return f && f.fi !== dv.getInt16(0xB4218, true) ? f : null; }
function intro60() {
  return dv.getInt16(0xA8A5C, true) === 6 && dv.getInt16(0xB4218, true) === 0 && dv.getUint32(0xA8CC0, true) === 0 && !((dv.getUint32(0x63760, true) >>> 22) & 1);
}
// The cutscene stills (room script ops 0x43 load an AEX.DAT TIM, 0x4D 8008D60C shows it: block 0x800B7FB0 bit 1; the
// polaroid in 3/15, the memories in 10/4, the factory in 11/4): 8008D23C (from 8006DBB8) sorts one or two GsSPRITEs
// (256 + 64 wide, 8bpp, B+0x2C + buffer * 0x48) through GsSortFastSprite 8002CC4C at 8008D3D0 into the world OT 0x800B4EC8,
// outside the object-list buffer, so gvmfx.js never kept them. Taken at that call and drawn into the game-frame overlay
// after fxRender. GsSPRITE: attr +0 (bits 24-25 colour mode, bit 6 brightness off), x +4, y +6, w +8, h +0xA, tpage +0xC,
// u +0xE, v +0xF, cx +0x10, cy +0x12, r g b +0x14..16; on screen at (x + 160, y + 120), texel 0 transparent.
let stills = [];
function stillHook() {
  stills = [];
  vm.hooks.set(0x8002CC4C, v => {
    if ((v.r[31] >>> 0) !== 0x8008D3D8 || title || dv.getUint32(0x08D3D0, true) !== 0x0C00B313) return true;   // jal 8002CC4C
    const a = v.r[4] & 0x1FFFFF;
    stills.push({attr: dv.getUint32(a, true), x: dv.getInt16(a + 4, true), y: dv.getInt16(a + 6, true), w: dv.getUint16(a + 8, true),
      h: dv.getUint16(a + 10, true), tp: dv.getUint16(a + 12, true), u: dv.getUint8(a + 14), v: dv.getUint8(a + 15),
      cx: dv.getInt16(a + 16, true), cy: dv.getInt16(a + 18, true), r: dv.getUint8(a + 20), g: dv.getUint8(a + 21), b: dv.getUint8(a + 22)});
    return true;
  });
}
function stillDraw(img, V) {
  for (const s of stills) {
    const mode = (s.attr >>> 24) & 3, bx = (s.tp & 15) * 64, by = (s.tp >> 4 & 1) * 256, lit = !(s.attr & 0x40);
    for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) {
      const X = s.x + 160 + i, Y = s.y + 120 + j; if (X < 0 || Y < 0 || X >= 320 || Y >= 240) continue;
      const u = (s.u + i) & 255, vv = (s.v + j) & 255, row = ((by + vv) & 511) * 1024;
      let c;
      if (mode === 0) c = V[(s.cy & 511) * 1024 + ((s.cx + ((V[row + ((bx + (u >> 2)) & 1023)] >> ((u & 3) * 4)) & 15)) & 1023)];
      else if (mode === 1) c = V[(s.cy & 511) * 1024 + ((s.cx + ((V[row + ((bx + (u >> 1)) & 1023)] >> ((u & 1) * 8)) & 255)) & 1023)];
      else c = V[row + ((bx + u) & 1023)];
      if (!c) continue;
      const o = (Y * 320 + X) * 4;
      img[o] = lit ? Math.min(255, ((c & 31) * 8 * s.r / 128) | 0) : (c & 31) * 8;
      img[o + 1] = lit ? Math.min(255, ((c >> 5 & 31) * 8 * s.g / 128) | 0) : (c >> 5 & 31) * 8;
      img[o + 2] = lit ? Math.min(255, ((c >> 10 & 31) * 8 * s.b / 128) | 0) : (c >> 10 & 31) * 8;
      img[o + 3] = 255;
    }
  }
  stills = [];
}
// The prologue typewriter (TYPEW.BIN, loaded at 0x8006C8A8; its text at 0x8006F83C, file 0x2F94): halfwords, letters =
// index into TYPE_TIM.BIN's typewriter font "a-z A-Z 0-9 , .", 0x7F space, 0x80 new line, 0x101.. page marks, 0x200 end.
// The game's own text lacks three spaces: "a disasterstruck the quiet", "spreading,Umbrella", "However,this" (both discs;
// user, 2026-10-06: "need this to be fixed in prologue intro"). NOT THE GAME: once the overlay is in, the spaces go in,
// taken from the three trailing spaces before 0x200 ("occurred..." + 3), so the text keeps its length and place.
const TYPEW_TXT = 0x6F83C, TYPEW_A = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890,.';
function typewFix() {
  if (dv.getUint16(TYPEW_TXT, true) !== 0x101) return;
  const t = []; for (let a = TYPEW_TXT; a < TYPEW_TXT + 0x400; a += 2) { const v = dv.getUint16(a, true); t.push(v); if (v === 0x200) break; }
  if (t[t.length - 1] !== 0x200) return;
  const str = t.map(v => v < 64 ? TYPEW_A[v] : v === 0x7F ? ' ' : '\u0001').join('');
  const fixes = ['disaster', 'spreading,', 'However,'].map(w => str.indexOf(w)).filter(i => i >= 0);
  const n = t.length;
  if (fixes.length !== 3 || t[n - 2] !== 0x7F || t[n - 3] !== 0x7F || t[n - 4] !== 0x7F) return;   // patched already, or not this text
  const ends = fixes.map((i, k) => i + ['disaster', 'spreading,', 'However,'][k].length);
  if (ends.some(e => t[e] === 0x7F)) return;
  const out = [];
  for (let i = 0; i < n - 4; i++) { if (ends.includes(i)) out.push(0x7F); out.push(t[i]); }
  out.push(0x200);
  if (out.length !== n) return;
  out.forEach((v, i) => dv.setUint16(TYPEW_TXT + i * 2, v, true));
}
// The loading lines between the intro movie and the first scene ("My head aches and / I can't remember", "anything...",
// "My only hope is / this gun.", "I must remember. / I must survive..."): TEST.BIN's start (8006D1F4..) runs 8008F994
// (ITEMDAT.DAT record 0x51, a 4-bit 256 x 224 TIM -> VRAM 512,0, CLUT 320,497; two POLY_FT4 at 0x800B8830) and then,
// between the first room's loads, 8008FB60(k, n): band k (v = 40k .. 40k + 40) as a 256 x 40 quad at (0x800635A8 + 80,
// 0x800635AA + 180) on a cleared black screen, both buffers, then n VSyncs: (0, 120), (1, 60), (2, 120), (3, 180). The
// picture stays while the load goes on, to the next band. All inside one main-loop pass, so no frame reaches the page
// meanwhile: the hook tells the page (gamevm.js gvmLoadText), which holds the band until the next one or the next frame.
// Each band stays for its n VSyncs of real time: the VM stops before the call (cardWait, mipsvm runs the call without
// the hook when it resumes) and no frame goes to the page meanwhile. The VM's own VSync waits are cycle-paced (JIT) or
// skipped to the next VBlank (idle), so the four bands (8 s on hardware) went by in under a frame, and a title start
// (title 2) did not send them at all (user, 2026-10-12: "the black screen with the text cards about having a gun as the
// last hope"). Only the unshown attract demo (title 1) is skipped.
// The band's VSyncs are waited here in real time, before the call; the call's own VSync(n) then runs at VM speed and
// the JIT pacing (loop, vbWall) would sleep those n VBlanks a second time after the pass: measured 2026-10-12, the last
// band (n 180) held the first play frame 3.0 s past the page's room answer (hw 3688 ms, the answer after 150 ms).
// cardVb credits them back.
let cardWait = null, cardN = 0, cardVb = 0, cardMute = 0, cardMuted = false;
function loadTextHook() {
  vm.hooks.set(0x8008FB60, v => {
    if (title === 1 || stageSel || dv.getUint32(0x08FB60, true) !== 0x27BDFFD0) return true;   // addiu sp, -0x30
    postMessage({type: 'loadText', k: v.r[4] & 0xFF, n: v.r[5] | 0, ox: dv.getInt16(0x635A8, true), oy: dv.getInt16(0x635AA, true), stage: dv.getInt16(0xA8A5C, true), room: dv.getInt16(0xB4218, true), rk: roomKey()});
    cardN = Math.max(0, v.r[5] | 0); cardWait = performance.now() + cardN * 1000 / 59.94;
    // NOT an instant mute any more (user 2026-12-01: "check continue screen sound when you press LMB to continue, the sound
    // doesn't ring out fully"): the continue's reload shows band 3 (180 VSyncs) 1.95 s after the press and the mute here
    // cut the gunshot's tail to 0 in 40 ms. The voices ring on (as on hardware, the SPU plays through VSync waits);
    // only a wait past HOLD_MUTE mutes (loop), so no sequenced chord hangs for seconds.
    cardMute = performance.now() + HOLD_MUTE; cardMuted = false;
    v.halt = true; return true;
  });
  // After the last band (3, 180) the start runs 800734BC, its only caller (8006D2AC): VSync(0), display and drawing both on
  // 0,0, then 12 times VSync(3) and the screen drawn onto itself as two opaque modulated SPRTs (16-bit texture page of the
  // frame buffer, colour 123 = 123/128 per pass), then VSync(0) and SetDispMask(0): the line darkens in 12 steps over
  // 0.6 s and the screen goes black, and the room fades in from 255 later (80091334(0, 8)). The page's own band was cut
  // by the room's first frame instead (user, 2026-10-12: the last line "has a special fade out"). The page plays the steps
  // (gamevm.js gvmLoadDim) while the VM is held for them like a band (cardWait; cardVb credits them back).
  vm.hooks.set(0x800734BC, v => {
    if (title === 1 || stageSel || dv.getUint32(0x0734BC, true) !== 0x27BDFFC8 || dv.getUint32(0x0734D4, true) !== 0x2415007B) return true;
    postMessage({type: 'loadDim', rgb: 123, steps: 12, every: 3, first: 1, off: 1});
    cardN = 1 + 12 * 3 + 1; cardWait = performance.now() + cardN * 1000 / 59.94;
    // NOT an instant mute any more (user 2026-12-01: "check continue screen sound when you press LMB to continue, the sound
    // doesn't ring out fully"): the continue's reload shows band 3 (180 VSyncs) 1.95 s after the press and the mute here
    // cut the gunshot's tail to 0 in 40 ms. The voices ring on (as on hardware, the SPU plays through VSync waits);
    // only a wait past HOLD_MUTE mutes (loop), so no sequenced chord hangs for seconds.
    cardMute = performance.now() + HOLD_MUTE; cardMuted = false;
    v.halt = true; return true;
  });
}
function shotHook() {
  vm.hooks.set(0x80078B08, () => { if (!title && dv.getUint32(0x078B08, true) === 0x3C02800B) shotN++; return true; });
}
// The game's camera is ours while the mouse has the view (user report 2026-10-04: "make sure the shot lands exactly where
// the shot spark is, because sometimes it is off the center"). vry from our pitch (fpsFrame) made the game's camera ours
// only while the player's head was level: the head coordinate 0x800A8A08 is GsRVIEW2's super, so its pitch 0x800A8A4C
// tilts the game's camera on top. An attacking enemy calls the look-at 8007914C (via 8007942C, e.g. ENEMPROG rec 0x00
// with the actor's distance; 800795A8 for a scripted target): 0x800A89A8 = 1/2 turns the facing, 0x800B512C steps the
// head pitch toward the target's height (80079758, run from 80078CB4 while 89A8 is set), and the pitch only goes back
// (800790EC, 0x10 a frame) once the turn is over. The mouse sets the facing every frame, so the turn never ended and the
// pitch stayed: measured 0x800A8A4C = 387 (34 deg) on 7/2 after the Licker's attack, held at every mouse pitch, with 89A8
// = 1. The game's camera then looked 34 deg below ours, and its shot test (800703E0 / 800713DC: body parts projected
// into GsWSMATRIX against the crosshair) and its shot effects followed that camera, not the screen. Now, while the page
// draws fpsCamera (the game has the player, player state 0/1), GsWSMATRIX is replaced by our camera: the game's eye
// (the head's origin, -R^T t of the matrix the game built; the head's rotation does not move it) and the mouse's
// direction, rows right / down / forward in the game's axes (y down; right = (-cos a, 0, sin a) as fpsFrame strafes,
// forward = (-sin a cos p, -sin p, -cos a cos p) as fpsCamera looks, down = forward x right). Written at the frame's start
// (fpsFrame, with the last frame's eye) and again each time GsSetRefView2 (8003476C) rebuilds it from GsRVIEW2 0x800B41F8,
// so everything the game projects in the frame - actors, the shot test, effects - uses the view on the screen. Not the
// game: the look-at turn and its head pitch run on in RAM, but they no longer move the view, as the facing never did.
// In cutscenes, doors, pickups and the hit reaction (gameCam own) the game's camera is drawn and left alone.
const GS_REFVIEW2 = 0x8003476C, GS_WS = 0x066340;
let camOurs = null, wsOk = false;   // camOurs: this frame's mouse view {g, p}, else null; wsOk: GsWSMATRIX is ours now
let wsLast = null, wsDbg = {ref: 0, ours: 0, after: 0, ra: []};   // debugging: the last matrix written, call counts
function wsOurs() {
  const R = [], t = [];
  for (let i = 0; i < 9; i++) R.push(dv.getInt16(GS_WS + i * 2, true) / 4096);
  for (let i = 0; i < 3; i++) t.push(dv.getInt32(GS_WS + 0x14 + i * 4, true));
  const E0 = [0, 1, 2].map(j => -(R[j] * t[0] + R[3 + j] * t[1] + R[6 + j] * t[2]));
  if (!E0.every(Number.isFinite) || R.every(v => !v)) { wsOk = false; return; }
  // the eye from the head coordinate (rvEye), not read back out of the 4.12 matrix (off by up to ~21 units, by angle,
  // and by 522 on the coast: below)
  // Always the head's eye when there is one: it is the eye the page draws from (gameCam eye), so the game's shot test
  // and shot effects meet the picture. The read-back is only the fallback. It had been taken whenever it lay 200 or more
  // from the head, and on the coast it does: the game's own GsSetRefView2 puts the eye 522 units from the head in the
  // user's 6/0 save (head (-4426, -21108, 151457), matrix (-4333, -21125, 151971), 488 behind and 165 aside, every
  // frame), so the sparks sat on that eye's ray, about 280 px right of the crosshair at 1080p (user 2026-11-24: "the shots
  // are pulled to the side").
  const X = rvEye(), E = crouchEye(X || E0);   // option fpsCrouch
  const a = camOurs.g * Math.PI / 2048, ca = Math.cos(a), sa = Math.sin(a), cp = Math.cos(camOurs.p), sp = Math.sin(camOurs.p);
  const f = [-sa * cp, -sp, -ca * cp], r = [-ca, 0, sa], d = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
  const M = [r, d, f];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) dv.setInt16(GS_WS + (i * 3 + j) * 2, Math.round(M[i][j] * 4096), true);
  for (let i = 0; i < 3; i++) dv.setInt32(GS_WS + 0x14 + i * 4, Math.round(-(M[i][0] * E[0] + M[i][1] * E[1] + M[i][2] * E[2])), true);
  wsOk = true; wsLast = ram.slice(GS_WS, GS_WS + 32); wsDbg.cam = [camOurs.g, camOurs.p];
}
// After GsSetRefView2 returns: a hook at each return address it was called from, set once and kept (every hooks.set or
// delete bumps hooks.gen, which throws away the whole compiled-block cache, so a hook set and removed per frame made
// the VM recompile everything every frame). wsDue: the call that just ran was our view's, with the mouse in charge.
let wsDue = false;
const wsRa = new Set();
// The two return addresses the mouse view is met at (TEST.BIN, every room so far), hooked up front: hooked lazily, the
// first mouse-view pass (6/0 coast: when the HUD comes up after the landing) threw the whole JIT cache away (2507 blocks,
// kernel and BIOS too) and the next passes took 490 / 340 / 270 ms: the picture froze at the end of the fade-in
// (measured 2026-11-02, tools/vm/walk/coastpms.js). Any other caller is still hooked when first met.
const WS_RA = [0x800790DC, 0x8008D450];
function wsRetHook(ra) {
  wsRa.add(ra);
  const prev = vm.hooks.get(ra);
  vm.hooks.set(ra, w => { if (wsDue) { wsDue = false; if (camOurs) { wsOurs(); wsDbg.after++; } } return prev ? prev(w) : true; });
}
function camHook() {
  camOurs = null; wsOk = false; wsDue = false; wsRa.clear();
  vm.hooks.set(GS_REFVIEW2, v => {
    wsOk = false; wsDbg.ref++;
    wsDue = (v.r[4] >>> 0) === 0x800B41F8 && !!camOurs && !title;
    const ra = v.r[31] >>> 0;
    if (wsDue && !wsRa.has(ra)) { wsDbg.ra.push(ra.toString(16)); wsRetHook(ra); }
    if (wsDue) wsDbg.ours++;
    return true;
  });
  for (const ra of WS_RA) wsRetHook(ra);
}
// Shot effects on our crosshair (user reports 2026-10-04: "the shooting sprites are gone", "the shots should align with the
// crosshair position independent of its visibility", "basically work like any modern fps shooter"). 8009BEC0(sx, sy - 60,
// depth, out, refine) (TEST.BIN) puts a point on the crosshair ray (sx, sy = crosshair - (160, 120)) where it reaches
// head z = -depth, i.e. that far ahead of the player's head, measured level: the hit burst and the miss spark (8009A4A4,
// 80098AD4: depth 2000), a hit's blood (80070D10: 5/6 of the actor's distance, actor +0x868, so it draws over the body),
// and with refine 0 two depth-500 effects (8009C394, 8009F874: the second casts head -> point through the walls, 80082BBC).
// The game finds it by a guess - the crosshair offset at the 1000-unit scale for that depth, turned by the head - and with
// refine 4 half steps (8 when 0x800A8A4E is set) that project the guess through GsWSMATRIX and move it toward the
// crosshair. The guess assumes the game's own camera, vry 500 (9.46 deg down) with the crosshair moving; fpsFrame pitches
// the camera instead (vry from our pitch, crosshair centred), so at a steep pitch the guess was tens of degrees off and the
// half steps never got there: at 49.5 deg down the burst sat at world y +1091, under the floor and off the screen. A first
// fix ran the game's code under a camera turned back to vry 500, which held inside the game's aim range and overshot past
// it (at 69 deg up the spark went to world y -14836, half a screen off). Now the point is computed outright, on the ray
// through our crosshair in GsWSMATRIX, which is our view (camHook above; the handgun's shot itself leaves the head pitch
// 0x800A8A4C at 0, measured): the eye
// is GsWSMATRIX's, the direction R^T (sx, sy, h), and the distance the game's level-depth rule, L = depth / (cos a * cos b)
// with a the ray's angle below level and b its angle aside. Inside the game's aim range (+11.6 up to -30.3 down, the
// crosshair's y 16..223 under vry 500) that is the game's own point; beyond it the sparks keep the distance of the range's
// edge, so they stay near the eye and in front of it at any pitch (level depth would put them under the floor), while the
// blood keeps the exact level depth, since its depth is the actor's and that is where the ray meets the body (capped at 80
// deg so straight down stays finite). The point is always on the ray, so it lands on the crosshair whether the crosshair
// is drawn or not, and the game's hit test (800713DC) uses the same crosshair in the same camera.
// When GsWSMATRIX is the game's own (cutscenes, doors, the hit reaction: wsOk false) the game's code runs untouched.
const SFX_FN = 0x8009BEC0, SFX_BLOOD = [0x80070D10, 0x80070E54];
// the aim range's edges at H h (the crosshair's y 16..223 under vry 500; h is the GTE's, 270 unless an HMD camera left 400)
const SFX_UP = h => Math.atan2(104, h) - FPS_T0, SFX_DN = h => Math.atan2(103, h) + FPS_T0, SFX_CAP = 80 * Math.PI / 180;
let shotFxLast = null, shotFxOff = false, shotFxWhy = '';   // debugging: shotFxOff (msg shotfx) = the game's own guess; shotFxWhy = why the last call went to it
function shotFxHook() {
  vm.hooks.set(SFX_FN, v => {
    shotFxWhy = title ? 'title' : shotFxOff ? 'off' : !wsOk ? 'camera' : dv.getUint32(SFX_FN & 0x1FFFFF, true) !== 0x27BDFF00 ? 'code' : '';   // prologue: addiu sp, -256
    if (shotFxWhy) return true;
    const h = vm.gte.c[26] & 0xFFFF, sx = v.r[4], sy = v.r[5] - 60, depth = (v.r[6] << 16) >> 16, out = v.r[7] >>> 0;   // out: on the stack, which is the scratchpad
    if (!(h > 0) || !(depth > 0) || (out & 3)) { shotFxWhy = 'args'; return true; }
    const R = [], t = [];
    for (let i = 0; i < 9; i++) R.push(dv.getInt16(GS_WS + i * 2, true) / 4096);
    for (let i = 0; i < 3; i++) t.push(dv.getInt32(GS_WS + 0x14 + i * 4, true));
    const E = [0, 1, 2].map(j => -(R[j] * t[0] + R[3 + j] * t[1] + R[6 + j] * t[2]));   // the eye, world (y down)
    const r = [sx, sy, h], d = [0, 1, 2].map(j => R[j] * r[0] + R[3 + j] * r[1] + R[6 + j] * r[2]);
    const dl = Math.hypot(d[0], d[1], d[2]); d[0] /= dl; d[1] /= dl; d[2] /= dl;
    const fl = Math.hypot(R[6], R[8]); if (!(fl > 1e-3)) { shotFxWhy = 'vertical'; return true; }   // looking straight up or down: no level
    const u = [R[6] / fl, R[8] / fl];                                                     // the view's forward, level (x, z)
    const F = d[0] * u[0] + d[2] * u[1], Dn = d[1], cb = Math.hypot(F, Dn);             // ahead, down; cos of the angle aside
    if (!(F > 1e-3) || !(cb > 1e-3)) { shotFxWhy = 'behind'; return true; }
    const ra = v.r[31] >>> 0, blood = ra > SFX_BLOOD[0] && ra < SFX_BLOOD[1];
    const ang = Math.atan2(Dn, F), ac = blood ? Math.max(-SFX_CAP, Math.min(SFX_CAP, ang)) : Math.max(-SFX_UP(h), Math.min(SFX_DN(h), ang));
    const L = depth / (Math.cos(ac) * cb);
    for (let j = 0; j < 3; j++) vm.sw(out + j * 4, Math.round(E[j] + d[j] * L));
    const ow = camOurs ? (a => [-Math.sin(a) * Math.cos(camOurs.p), -Math.sin(camOurs.p), -Math.cos(a) * Math.cos(camOurs.p)])(camOurs.g * Math.PI / 2048) : null;
    shotFxLast = {cam: camOurs && [camOurs.g, camOurs.p], fwd: [R[6], R[7], R[8]], wsSame: wsLast ? ram.slice(GS_WS, GS_WS + 32).every((x, i) => x === wsLast[i]) : null, wsDbg: Object.assign({}, wsDbg, {ra: wsDbg.ra.slice(), cam: wsDbg.cam && wsDbg.cam.slice()}), wsErr: ow ? Math.acos(Math.min(1, (ow[0] * R[6] + ow[1] * R[7] + ow[2] * R[8]) / Math.hypot(R[6], R[7], R[8]))) * 180 / Math.PI : null, R, t, sx, sy, h, depth, ref: vm.lw((v.r[29] + 16) >>> 0), ra, ang, ac, L, E, d};
    return false;                                                                          // skipped: pc = ra
  });
}
function fxmEntry(P) {
  if (fxmPkg && fxmPkg.at === P) return fxmPkg.entry;
  if (fxmIds.has(P)) return fxmIds.get(P);
  // loaded before the savestate: the package's first sector against each HMD entry's (0x800A864C, 0xFF-terminated).
  // Word by word, not exact: GsMapUnit (80033C9C) has relocated the offsets in place. Measured on 0/1: entry 8 matches
  // 420 of 512 words, every other entry 27 or fewer.
  let e = -1, best = 256;
  try {
    const bcd = x => (x >> 4) * 10 + (x & 15), L = 0x058CD4;
    const lba0 = (bcd(dv.getUint8(L)) * 60 + bcd(dv.getUint8(L + 1))) * 75 + bcd(dv.getUint8(L + 2)) - 150;
    for (let i = 0; i < 16; i++) {
      const k = dv.getUint8(0x0A864C + i); if (k === 0xFF) break;
      const s = sector(lba0 + dv.getUint32(0x0A730C + k * 4, true));
      let w = 0;
      for (let j = 0; j < 2048; j += 4) if ((s[24 + j] | s[25 + j] << 8 | s[26 + j] << 16 | s[27 + j] << 24) === dv.getInt32((P & 0x1FFFFF) + j, true)) w++;
      if (w > best) { best = w; e = k; }
    }
  } catch (err) { e = -1; }
  fxmIds.set(P, e);
  return e;
}
// One slot's model is drawn once per object record that names it, each at the record's own transform: 8009F5EC
// writes the slot's GsCOORDINATE2 from the record (translation +0x10*4, +0x12, +0x18*16; rotation +0x24/+0x26/+0x28;
// scale +0x34*16, through 8006FD84) and then sorts every part. The freezer (8/3) hangs two carcasses from one slot
// this way (effect records 25 / 26; the eight "Frozen meat" zones are four sides of each, ROOM_8_3_FREEZER.md), and the stage code swings a hit one by turning its record. So the pose is taken at each draw (0x8009F6B0,
// just after 8006FD84 returns, the slot matrix complete), not once per slot at the end of the frame: that showed at
// most one copy, at the last record's place.
let fxmSlotIds = null;                                             // every slot's model of the package (the page prefetches them)
let fxmDraws = new Map();                                       // record index -> {s, mats}, this game frame
function fxmMats(s) {
  const M = new Float64Array(12), T = new Float64Array(12), mats = [];
  const sc = (0x800C0760 + s * 0xEC) >>> 0, base = dv.getUint32(0xC074C + s * 0xEC, true) >>> 0;
  for (let i = 0; base && i < 16; i++) {                      // the coordinate list: every entry chains up to the slot
    let c = (base + i * 0x50) >>> 0, ok = false;
    coord(c, M);
    for (let g = 0; g < 16; g++) {
      c = dv.getUint32((c & 0x1FFFFF) + 0x4C, true) >>> 0;
      if ((c >>> 24) !== 0x80) break;
      coord(c, T); mul(T, M);
      if (c === sc) { ok = true; break; }
    }
    if (!ok) break;
    mats.push(...M);
  }
  return mats;
}
function fxmDrawHook() {
  vm.hooks.set(0x8009F6B0, () => {
    if (dv.getUint32(0x09F6A8, true) !== 0x0C01BF61) return true;          // TEST.BIN's code, not another overlay's
    const rec = dv.getUint32(0xC0618, true) & 0x1FFFFF, s = dv.getInt16(rec + 0x22, true);
    if (s >= 0 && s < 4) fxmDraws.set(Math.round((rec - 0xBD648) / 0x44), {s, mats: fxmMats(s)});
    return true;
  });
}
function fxmState() {
  const P = dv.getUint32(0xC06F8, true) >>> 0;
  if ((P >>> 24) !== 0x80) return null;
  // up to four models: 800983B8 links model i into slot i with no limit, but the fifth slot struct (0x800C0708 + 4 *
  // 0xEC) would run into 0x800C0AC0; package 9 (3/5) has four (was 2: its props were not drawn)
  const n = dv.getInt32(P & 0x1FFFFF, true); if (n < 1 || n > 4) return null;
  const e = fxmEntry(P); if (e < 0) return null;
  const ids = [];
  for (let s = 0; s < n; s++) ids.push('FX_' + (dv.getUint32(0x0A730C + e * 4, true) * 0x800 + dv.getUint32((P & 0x1FFFFF) + 4 + 4 * s, true)).toString(16).toUpperCase().padStart(5, '0'));
  fxmSlotIds = ids;
  const out = [];
  for (const [r, q] of fxmDraws) if (q.s < n && q.mats.length) out.push({s: q.s, k: r, id: ids[q.s], drawn: true, pose: new Float32Array(q.mats)});
  return out;
}

// NOT THE GAME (zFeet, user queue 2026-11-11: "the feet must stay planted"): a zombie's non-kill headshot sets +0x368 =
// +-0x180 (800F9474 row 4; 800FAD74 clip 23: -0x180), decayed 0x20 a tick, and the record's part callback 800FC6F4
// (actor +0x894, called per model part with id 1 + 20 * part) adds it to part 1's (torso, pivot at the hip) rz, takes it
// off part 5's (the legs' root, a child of part 1) rz and adds part 1's ry (saved in +0x36C) to part 5's ry. The game's
// part matrices are Rx * Ry * Rz (tools/vm/twistorder.js: fit error 0.0006, the other orders 0.01-0.9), so the two do not
// cancel: the legs tilt and the feet lift (tools/vm/twist4.js on s3_7). On: part 5's local matrix is replaced so the legs'
// world matrices are what they would be with no twist; the torso, arms and head keep the game's twist.
let zFeet = true;
function zEul(x, y, z) {   // Rx(x) * Ry(y) * Rz(z), angles in 4096 = 360 degrees, rows
  const a = x * Math.PI / 2048, b = y * Math.PI / 2048, c = z * Math.PI / 2048;
  const cx = Math.cos(a), sx = Math.sin(a), cy = Math.cos(b), sy = Math.sin(b), cz = Math.cos(c), sz = Math.sin(c);
  return [cy * cz, -cy * sz, sy,
    sx * sy * cz + cx * sz, -sx * sy * sz + cx * cz, -sx * cy,
    -cx * sy * cz + sx * sz, cx * sy * sz + sx * cz, cx * cy];
}
function zFeetFix(b, parts) {
  if (!zFeet || parts < 15) return null;
  const cb = dv.getUint32(b + 0x894, true) >>> 0;
  if (cb !== 0x800FC6F4 && cb !== 0x801046F4) return null;   // record 0x00 (bank 0 or 0x8000)
  const t = dv.getInt16(b + 0x368, true); if (!t) return null;
  const c1 = dv.getUint32(b + 0x2C + 8 * 2, true) & 0x1FFFFF, c5 = dv.getUint32(b + 0x2C + 8 * 6, true) & 0x1FFFFF;
  if (!c1 || !c5 || c1 > 0x1FFF00 || c5 > 0x1FFF00 || (dv.getUint32(c5 + 0x4C, true) & 0x1FFFFF) !== c1) return null;
  const r = (c, o) => dv.getInt16(c + o, true);
  const L1 = new Float64Array(12), L5 = new Float64Array(12); coord(c1, L1); coord(c5, L5);
  const U1 = zEul(r(c1, 0x44), r(c1, 0x46), r(c1, 0x48) - t), U5 = zEul(r(c5, 0x44), r(c5, 0x46) - r(c1, 0x46), r(c5, 0x48) + t);
  const D = new Float64Array(9);   // L1^T * U1: the torso's twist taken back off the legs
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) D[i * 3 + j] = L1[i] * U1[j] + L1[3 + i] * U1[3 + j] + L1[6 + i] * U1[6 + j];
  const m = new Float64Array(12);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) m[i * 3 + j] = D[i * 3] * U5[j] + D[i * 3 + 1] * U5[3 + j] + D[i * 3 + 2] * U5[6 + j];
    m[9 + i] = D[i * 3] * L5[9] + D[i * 3 + 1] * L5[10] + D[i * 3 + 2] * L5[11];
  }
  return {c: c5, m};
}
function pose(b) {
  const parts = dv.getUint8(b + 0x28), n = Math.max(0, parts - 1), root = (b + 0x180) | 0x80000000;
  const out = new Float32Array(n * 12), M = new Float64Array(12), T = new Float64Array(12);
  const zf = zFeetFix(b, parts), loc = (c, o) => { if (zf && (c & 0x1FFFFF) === zf.c) o.set(zf.m); else coord(c, o); };
  for (let k = 0; k < n; k++) {
    let c = dv.getUint32(b + 0x2C + 8 * (k + 1), true);
    if (!c || (c & 0x1FFFFF) > 0x1FFF00) continue;             // outside play (title, a program change) the list is stale
    loc(c, M);
    for (let g = 0; g < 32; g++) {
      c = dv.getUint32((c & 0x1FFFFF) + 0x4C, true);
      if (!c || (c >>> 0) === (root >>> 0) || (c & 0x1FFFFF) > 0x1FFF00) break;
      loc(c, T); mul(T, M);
    }
    out.set(M, k * 12);
  }
  return out;
}

// The message box (TEST.BIN 8007DDD8 -> 8007D53C): 8 slots of 16 bytes at 0x800B7A78 (+0 text pointer, +4 x, +6 y,
// +0xA line limit), shown while 0x800B7B84 != 0, style 0x800B7B88. The game is Japanese, so the page draws the European
// text for the slot instead (msg_eu.json + the EU font). Here only WHICH text it is:
//   room block (0x800B87EC: u16 count, u16 offsets at +4 step 4) -> {room: i, page: 0xFF00s already passed}
//   0x800A8BD8 composite -> {item: id} (pickup, ends 0xFE10) or {used: id} (door key, ends 0xFE20); the id is the JP
//     name table entry (0x800A7120) equal to the codes after 0xFC01
//   0x800A361C locked, 0x800A35F4 other_side, 0x800A3644 unlocked (door-transitions.md 4.2)
const MSG_FIXED = {0x0A361C: 'locked', 0x0A35F4: 'other_side', 0x0A3644: 'unlocked'};
function msgWords(a, max) { const o = []; for (let i = 0; i < max; i++) { const v = dv.getUint16((a + 2 * i) & 0x1FFFFF, true); if (v === 0xFFFF) break; o.push(v); } return o; }
function msgState() {
  const show = dv.getUint32(0xB7B84, true); if (!show) return null;
  const slots = [];
  for (let k = 0; k < 8; k++) {
    const b = 0xB7A78 + k * 16, p = dv.getUint32(b, true) & 0x1FFFFF; if (!p) continue;
    const e = {x: dv.getInt16(b + 4, true), y: dv.getInt16(b + 6, true), lines: dv.getInt16(b + 10, true)};
    const blk = dv.getUint32(0xB87EC, true) & 0x1FFFFF, n = blk ? dv.getUint16(blk, true) : 0;
    if (MSG_FIXED[p]) e.fixed = MSG_FIXED[p];
    else if (descRec >= 0 && dv.getUint8(0xB4048) === 1 && p === (dv.getUint32(0xCC104, true) & 0x1FFFFF)) e.desc = descRec;
    // the reader's "closed" box (user 2026-10-21: "upon finishing reading japanese text still seen"): STAGPROG entry 20
    // (loaded at 0x800C0AB8) builds 0x800EC9E0 = 0xFC01, the title (0x800CBE7C[doc - 1], breaks dropped), 0xFC00,
    // "...wo tojita" (0x800CBE48); doc = 0x800CC438, 1..13. The EU module's own: "You closed the" 0xFFFE 0xFC01 title
    // '.' (gvmmsg.js, msg_eu.json closed). The same module's other composite there starts with 3, not 0xFC01.
    else if (p === 0x0EC9E0 && dv.getUint16(p, true) === 0xFC01) e.closed = dv.getInt32(0xCC438, true);
    // the File binder's name box (user 2026-11-29 "The documents are still in Japanese"): the same module's other
    // composite, 3 (the JP open bracket), the title (0x800CBE7C[doc - 1]), 4 (close bracket); matched against the title
    // table (breaks and spaces ignored) -> {ftitle: doc 1..13}, drawn in English by gvmmsg.js.
    else if (p === 0x0EC9E0 && dv.getUint16(p, true) === 3) {
      const nz = a => a.filter(v => v !== 0xFFFE && v !== 0).join(','), w = msgWords(p, 80), j = w.indexOf(4), t = nz(w.slice(1, j < 0 ? w.length : j));
      for (let d = 1; d <= 13; d++) { const q = dv.getUint32(0x0CBE7C + (d - 1) * 4, true) & 0x1FFFFF; if (q && q < 0x1FFF00 && nz(msgWords(q, 64)) === t) { e.ftitle = d; break; } }
    }
    else if (p >= 0x0A8BD8 && p < 0x0A8BD8 + 0x200) {
      // the name ends at the pickup's line break 0xFFFE, or at the used key's 0xFC00 (800884C4 writes no break: name,
      // 0xFC00, "...wo tsukatta" 0x800A3638; BUGS 5: the used-key box was blank, its name never matched)
      const w = msgWords(0x0A8BD8, 256), i = w.indexOf(0xFC01), j = w.findIndex((v, k) => k > i && (v === 0xFFFE || v === 0xFC00));
      const name = w.slice(i + 1, j).join(',');
      for (let id = 0; id < 80; id++) {
        const q = dv.getUint32(0x0A7120 + id * 4, true) & 0x1FFFFF;
        if (q && msgWords(q, 64).join(',') === name) { if (w.includes(0xFE20)) e.used = id; else e.item = id; break; }
      }
    } else if (n && p >= blk && p < blk + 0x8000) {
      let best = -1, bo = 0;
      for (let i = 0; i < n && i < 200; i++) { const o = blk + dv.getUint16(blk + 4 + 4 * i, true); if (o <= p && o >= bo) { best = i; bo = o; } }
      if (best >= 0) { e.room = best; e.page = 0; for (let a = bo; a < p; a += 2) if (dv.getUint16(a, true) === 0xFF00) e.page++; }
    }
    slots.push(e);
  }
  return {style: dv.getInt32(0xB7B88, true), slots, jp: msgJP()};
}
// The Japanese box as the game itself lays it out (viewer option "Messages: Japanese"): 8007DEF4 has 8007D724 write
// one 36-byte GsSPRITE per glyph at 0x800B63F8 + buffer (0x800634AC) * 2880, 0x800B7AF8 of them (+4 x, +6 y, +8 w,
// +0xA h, +0xC tpage 21 / 22, +0xE u, +0xF v, +0x10 CLUT x, +0x12 CLUT y), and sorts them into OT 0x800AFF98 / 0x800B5050,
// which the fx picture does not walk; plus the blinking page prompt 0x800B7B08 + buffer * 36 in modes 1 / 6 (0x800B7AFA,
// shown while 0x800B7B50 < 20). The glyphs come from VRAM as the game has it (tpage 21 / 22 = x 320 / 384, y 256,
// 4bpp; an event scene swaps page B for its own, AEX.DAT 0x1D800), sent as `font` (x 320..447, y 256..511, then the
// CLUT block x 368..383, y 480..511) whenever it changes.
let jpFontKey = -1;
function msgJP() {
  const b = dv.getUint8(0x634AC) & 1, n = Math.min(80, Math.max(0, dv.getInt16(0xB7AF8, true))), g = [];
  const spr = a => [dv.getInt16(a + 4, true), dv.getInt16(a + 6, true), dv.getUint16(a + 8, true), dv.getUint16(a + 10, true),
    dv.getUint16(a + 12, true), dv.getUint8(a + 14), dv.getUint8(a + 15), dv.getInt16(a + 16, true), dv.getInt16(a + 18, true)];
  for (let i = 0; i < n; i++) g.push(spr(0xB63F8 + b * 2880 + i * 36));
  const md = dv.getInt16(0xB7AFA, true);
  if ((md === 1 || md === 6) && dv.getInt32(0xB7B50, true) < 20) g.push(spr(0xB7B08 + b * 36));
  return jpFont({g});
}
function jpFont(out) {
  if (fx && fx.vram) {
    const V = fx.vram; let h = 0;
    for (let y = 256; y < 512; y++) for (let x = 320; x < 448; x++) h = (Math.imul(h, 31) + V[y * 1024 + x]) | 0;
    for (let y = 480; y < 512; y++) for (let x = 368; x < 384; x++) h = (Math.imul(h, 31) + V[y * 1024 + x]) | 0;
    if (h !== jpFontKey) {
      jpFontKey = h; const f = new Uint16Array(128 * 256 + 16 * 32);
      for (let y = 0; y < 256; y++) f.set(V.subarray((256 + y) * 1024 + 320, (256 + y) * 1024 + 448), y * 128);
      for (let y = 0; y < 32; y++) f.set(V.subarray((480 + y) * 1024 + 368, (480 + y) * 1024 + 384), 128 * 256 + y * 16);
      out.font = f; out.fontKey = h;
    }
  }
  return out;
}

// The cutscene subtitle: script ops 0x42 (8008B7E4) and 0x56 (8008B804) -> 8008B520(ip, 0 / 1), args +2 the room
// message, +4 x, +6 y, +8 frames. State 0 copies the message to 0x800B8340, a page break (0xFFFF) at every second
// 0xFFFE; then each frame the page (frames spread evenly over the pages) goes to 0x800B7B78, x/y to 0x800B7B7C/80 and
// the mode (1 = op 0x42, 2 = op 0x56) to 0x800B7B70, which the script runner (8008D7E8) clears every frame. JP draws
// mode 1 as a column of 14x14 glyphs (8007E784, x 130 = the right edge) - the prologue's "where am I". Here: which
// message and page; the page draws the European text the way the EU opcode lays it out (gvmmsg.js msgSub).
function subState() {
  const mode = dv.getInt32(0xB7B70, true); if (mode !== 1 && mode !== 2) return null;
  const p = dv.getUint32(0xB7B78, true) & 0x1FFFFF; if (p < 0xB8340 || p >= 0xB83E0) return null;
  const jp = jpFont({g: subJP(mode, p)});
  let page = 0; for (let a = 0xB8340; a < p; a += 2) if (dv.getUint16(a, true) === 0xFFFF) page++;
  const blk = dv.getUint32(0xB87EC, true) & 0x1FFFFF, n = blk ? dv.getUint16(blk, true) : 0;
  for (let i = 0; i < n && i < 200; i++) {
    let s = blk + dv.getUint16(blk + 4 + 4 * i, true), d = 0xB8340, nl = 0, ok = true;
    for (let k = 0; k < 80; k++, s += 2, d += 2) {
      let w = dv.getUint16(s, true); if (w === 0xFFFF) break;
      if (w === 0xFFFE && ++nl > 1) { w = 0xFFFF; nl = 0; }
      if (dv.getUint16(d, true) !== w) { ok = false; break; }
    }
    if (ok) return {mode, msg: i, page, jp};
  }
  return {mode, msg: -1, page, jp};
}
// The subtitle's glyph sprites as 8007E784 lays them out (engine.js), for "Messages: Japanese": from (0x800B7B7C,
// 0x800B7B80), 14 px a glyph, 0xFFFE a new line; mode 1 writes columns right to left and first remaps the punctuation
// to its vertical forms. Same sprite rows as msgJP: [x, y, w, h, tpage, u, v, CLUT x, CLUT y].
function subJP(mode, p) {
  const X = dv.getInt32(0xB7B7C, true), Y = dv.getInt32(0xB7B80, true), vert = mode === 1, g = [];
  let x = 0, y = 0;
  for (let a = p, k = 0; k < 160; k++, a += 2) {
    const c = dv.getUint16(a, true);
    if (c === 0xFFFE) { if (vert) { x -= 14; y = 0; } else { x = 0; y += 14; } continue; }
    if (c === 0xFFFF) break;
    if (c !== 0) {
      let q = c;
      if (vert) {
        if (((q - 0x9E) >>> 0) < 9) q += 0x82;
        if (((q - 0xEE) & 0xFFFF) < 9) q += 0x3B;
        if ((q & 0xFFFF) === 1) q = 0x132;
        if (((q - 3) & 0xFFFF) < 8) q += 0x130;
        if (((q - 0x17) & 0xFFFF) < 3) q += 0x124;
        if (((q - 0x3A) & 0xFFFF) < 2) q += 0x104;
      }
      q &= 0xFFFF;
      const r = Math.floor(q / 18), hi = q >= 0x120;
      g.push([(X + x) << 16 >> 16, (Y + y) << 16 >> 16, 14, 14, hi ? 22 : 21, ((q - r * 18) * 14) & 255, (r * 14 + (hi ? 32 : 0)) & 255, 368, 483]);
    }
    if (vert) y += 14; else x += 14;
  }
  return g;
}

// The actor's root coordinate (+0x180) is what 8006FD84 builds: RotMatrix(rot +0x1C4) then ScaleMatrix by the vector
// +0x170/+0x174/+0x178 (4.12, 0x1000 at spawn: 80076E78), i.e. R * S. The pose above stops below it and the page
// rebuilds R from the yaw, so the scale is sent on its own: each column's length of the matrix the game draws with.
// Record 0x1E's death squashes +0x174 by 0x40 a frame (port1e.js 800FC838); script op 8008C210 by 0x400.
function rootScale(b) {
  const p = b + 0x184, o = [];
  for (let j = 0; j < 3; j++) {
    const x = dv.getInt16(p + j * 2, true), y = dv.getInt16(p + 6 + j * 2, true), z = dv.getInt16(p + 12 + j * 2, true);
    o.push(Math.round(Math.hypot(x, y, z)) / 4096);
  }
  return o;
}
// The root's world matrix as the draw sees it (GsGetLw): the root coordinate (+0x180, R * S and t) under every super link
// +0x4C up to WORLD (0). An actor's root normally has none, but a pickup hangs the item under the player's view
// coordinate 0x800A8A08 (80087784 sub-state 0: +0x1CC = 0x800A8A08, t = (0, 0, -1500) or the id's (y, z) from
// 0x800A34A0, scale 0x100 growing 0x180 a tick, spin +20 a tick), so x/y/z/yaw alone left it near the room's origin.
// Also carries the root's own X and Z turns (items lie tilted: RotMatrix of +0x1C4), which the yaw dropped.
// Returned as 12 numbers, rows of the 3x3 then t, plus the first super (a change of parent is not blended).
function rootWorld(b) {
  const M = new Float64Array(12), T = new Float64Array(12);
  coord(b + 0x180, M);
  const sup = dv.getUint32(b + 0x1CC, true) >>> 0;
  let c = sup;
  for (let g = 0; g < 8 && c && (c & 0x1FFFFF) <= 0x1FFF00; g++) { coord(c, T); mul(T, M); c = dv.getUint32((c & 0x1FFFFF) + 0x4C, true); }
  return {rw: Array.from(M), sup};
}
// 8006D874 draws an actor's part entry j (coord +0x2C + 8j, object +0x30 + 8j) only when the byte at actor + j is not 0.
// Entry j is HMD block j, whose faces are on coordinate j - 1 (survivor.py), the pose's index j - 1. Returned: the
// pose indices whose byte is 0 (record 0x1E's death blinks every part every second frame; 0x0D hides parts 1..n).
function hiddenParts(b) {
  const n = dv.getUint8(b + 0x28), o = [];
  for (let j = 1; j < n; j++) if (dv.getUint8(b + j) === 0) o.push(j - 1);
  return o;
}

// The drop shadow / death pool record (actor +0x8BC) as 8006DF9C last placed it (dropshadow.js): translation
// +0x68/6C/70, yaw +0x96, scale +0xA0/+0xA8, CLUT word +0xE (row = word >> 6), hide +0xD4, half extents from the
// corner (-hx, 0, -hz) at +0xB4. Drawn when +0xD4 == 0 and the actor passes the draw test.
function shadowRec(b) {
  const S = dv.getUint32(b + 0x8BC, true) & 0x1FFFFF; if (!S || S + 0xDC > 0x200000) return null;
  return {t: [dv.getInt32(S + 0x68, true), dv.getInt32(S + 0x6C, true), dv.getInt32(S + 0x70, true)], rot: dv.getInt16(S + 0x96, true),
    sx: dv.getInt32(S + 0xA0, true), sz: dv.getInt32(S + 0xA8, true), row: dv.getUint16(S + 0xE, true) >> 6,
    hx: -dv.getInt16(S + 0xB4, true), hz: -dv.getInt16(S + 0xB8, true),
    on: dv.getInt16(S + 0xD4, true) === 0 && dv.getUint8(b + 0x29) !== 0 && (dv.getUint8(b + 0x2B) & 1) === 0};
}
// The second draw list: after the actor table 8006D874 draws the actors whose pointers 8006D840 appended to 0x800A8B60
// (count 0x800AB82C, cleared by 8006D868). They are not in the table (80077738 / 8007747C copy the actor template
// 0x800B45E0 into the heap) and are drawn the same way: +0x29 != 0, +0x2B bit 0 clear, part entry j when its object
// (+0x30 + 8j) and byte j are not 0. Which is which comes from the owner record's own scratch slot (slot = owner
// +0x314, in the bank 0x8000 apart whose binder halfword 0x800B7DF0 + 4 * bank names the record):
//   0x0D/0x0E the Licker's tongue: scratch 0x800FF7E4 + 0x74 * slot, +0x38 (80077738 always loads OBJ.DAT 0x71)
//   0x16/0x17 the Tyrant's legs: 0x800FDF30 + 0x1E8 * slot, +40 (800FCB34: OBJ 0x72, 0x76 when scratch +0 = 1, 16/10)
//   0x13/0x14 the three part actors at +432 + 0x8C4 * i of 0x800FABF8 + 0x1B4 * slot (800F9DB0: OBJ.DAT 0x77, one copy
//             of the file per part at scratch +0x1A4 + 4 * i, hung on owner coordinate 4 / 10 / 15)
// Verified in the VM: 7/2's two tongues and 2/4's two legs are exactly the list's entries.
function attOwners() {
  const own = new Map();
  for (let k = 0; k < NACT; k++) {
    const b = ACT + k * STRIDE, beh = dv.getUint8(b + 0x315), slot = dv.getUint8(b + 0x314);
    const rec = beh === 0x0E ? 0x0D : beh === 0x17 ? 0x16 : beh === 0x14 ? 0x13 : beh;
    if (rec !== 0x0D && rec !== 0x16 && rec !== 0x13) continue;
    for (const bank of [0, 0x8000]) {
      const bt = dv.getInt16(0xB7DF0 + (bank ? 4 : 0), true);
      if (bt !== beh && bt !== rec) continue;
      if (rec === 0x0D) own.set(dv.getUint32(0xFF7E4 + bank + 0x74 * slot + 0x38, true) & 0x1FFFFF, {k, beh, obj: 0x71});
      else if (rec === 0x16) { const S = 0xFDF30 + bank + 0x1E8 * slot; own.set(dv.getUint32(S + 40, true) & 0x1FFFFF, {k, beh, obj: ram[S] === 1 ? 0x76 : 0x72, S}); }
      else {
        const S = 0xFABF8 + bank + 0x1B4 * slot, q = dv.getUint32(S + 432, true) & 0x1FFFFF;
        for (let i = 0; i < 3; i++) own.set(q + 0x8C4 * i, {k, beh, obj: 0x77, part: i, mh: (dv.getUint32(S + 0x1A4 + 4 * i, true) & 0x1FFFFF) + 0xB4});
      }
    }
  }
  return own;
}
// The legs' shape: GsU_04010020 adds key * diff >> 12 to the vertex section (HMD +0xB00, 156 SVECTORs in both TAIRANT
// 0x72 and TAIRANTB 0x76, tyrant.py) for each of 16 channels while drawing, and the section is back to the original
// after the frame (read: two Tyrants walking differently held identical sections). The channels as the draw reads
// them: keys at scratch +52 (800F8160 writes them), diff offsets in the list at scratch +476 (800F82F0 rewrites it),
// the diff header 8 bytes before it (+4 = the channel mask), each diff [start u32, u16, count u16, count x 4 s16].
function mimeLegs(m, S) {
  const V = new Int16Array(156 * 3), lst = dv.getUint32(S + 476, true) & 0x1FFFFF, top = lst - 8;
  if (!m || m + 0xB00 + 156 * 8 > 0x200000 || !lst || lst > 0x1FFFC0) return null;
  for (let i = 0; i < 156; i++) for (let a = 0; a < 3; a++) V[i * 3 + a] = dv.getInt16(m + 0xB00 + i * 8 + a * 2, true);
  const bits = dv.getUint32(top + 4, true);
  for (let k = 0; k < 16; k++) {
    const key = dv.getInt32(S + 52 + 4 * k, true); if (!key || !((bits >>> k) & 1)) continue;
    const r = top + dv.getUint32(lst + 4 * k, true) * 4; if (r + 8 > 0x200000) continue;
    const st = dv.getUint32(r, true), cnt = dv.getUint16(r + 6, true);
    for (let i = 0; i < cnt && st + i < 156; i++) for (let a = 0; a < 3; a++) V[(st + i) * 3 + a] += (key * dv.getInt16(r + 8 + i * 8 + a * 2, true)) >> 12;
  }
  return V;
}
// GsU_04010020 (8003215C) off a mapped MIMe primitive header H (record 0x13's part copies: OBJ.DAT 0x77 +0xB4):
// +4 keys, +8 key count, +16 diff set, +24 / +28 vertex / normal sections. Key k with its bit set in the diff set's mask
// adds key * diff >> 12 (GsVNMIMeFunc, GTE GPF) through list entry j, j counting only the set bits; the polygons are
// drawn, and 0x04010028 (800304EC) restores the section, so at the frame boundary it holds the original. Measured
// (tools/vm/p13.js, 2/8, two walkers): 3600 part draws over 600 frames, this == the section at 800304EC entry, exact.
function mimeHdr(H) {
  if (!H || H + 32 > 0x200000) return null;
  const K = dv.getUint32(H + 4, true) & 0x1FFFFF, cnt = dv.getUint32(H + 8, true), D = dv.getUint32(H + 16, true) & 0x1FFFFF;
  const Vt = dv.getUint32(H + 24, true) & 0x1FFFFF, nv = ((dv.getUint32(H + 28, true) & 0x1FFFFF) - Vt) >> 3;
  if (!K || !D || !Vt || nv <= 0 || nv > 1024 || cnt > 32 || K + 4 * cnt > 0x200000 || Vt + nv * 8 > 0x200000) return null;
  const V = new Int16Array(nv * 3), nd = dv.getUint16(D + 2, true), bits = dv.getUint32(D + 4, true);
  for (let i = 0; i < nv; i++) for (let a = 0; a < 3; a++) V[i * 3 + a] = dv.getInt16(Vt + i * 8 + a * 2, true);
  for (let k = 0, j = 0; k < cnt && j < nd; k++) {
    if (!((bits >>> k) & 1)) continue;
    const key = dv.getInt32(K + 4 * k, true);
    if (key) {
      const r = D + dv.getUint32(D + 8 + 4 * j, true) * 4; if (r + 8 > 0x200000) return null;
      const st = dv.getUint32(r, true), c = dv.getUint16(r + 6, true);
      for (let i = 0; i < c && st + i < nv; i++) for (let a = 0; a < 3; a++) V[(st + i) * 3 + a] += (key * dv.getInt16(r + 8 + i * 8 + a * 2, true)) >> 12;
    }
    j++;
  }
  return V;
}
// One record per list entry: each part's world matrix (root world x the part's pose, 12 floats, zeros = no coordinate),
// which parts the game draws, and for the legs the vertex section as drawn.
const attHip = new Map();   // legs actor -> its owner's coord 1 workm translation last frame (attState)
function attState(bufs) {
  const n = dv.getInt32(0xAB82C, true), out = [];
  if (n <= 0 || n > 16) return out;
  const own = attOwners();
  for (let i = 0; i < n; i++) {
    const t = dv.getUint32(0xA8B60 + 4 * i, true) & 0x1FFFFF; if (!t || t + STRIDE > 0x200000) continue;
    const o = own.get(t), np = dv.getUint8(t + 0x28), on = [];
    for (let j = 1; j < np; j++) on.push(dv.getUint8(t + j) !== 0 && dv.getUint32(t + 0x30 + 8 * j, true) !== 0 ? 1 : 0);
    const R = new Float64Array(rootWorld(t).rw), P = pose(t), M = new Float64Array(12);
    for (let j = 0; j + 12 <= P.length; j += 12) {
      let z = true; for (let q = 0; q < 9; q++) if (P[j + q]) { z = false; break; }
      if (z) continue;                                                // no coordinate (pose() left it 0)
      for (let q = 0; q < 12; q++) M[q] = P[j + q];
      mul(R, M); P.set(M, j);
    }
    const e = {i, a: t, k: o ? o.k : -1, beh: o ? o.beh : -1, obj: o ? o.obj : -1, part: o ? o.part : undefined, on, wp: P, sup: dv.getUint32(t + 0x1CC, true) >>> 0,
      drawn: dv.getUint8(t + 0x29) !== 0 && (dv.getUint8(t + 0x2B) & 1) === 0};
    bufs.push(P.buffer);
    if (o && o.S) {
      const V = mimeLegs(dv.getUint32(t + 0x890, true) & 0x1FFFFF, o.S); if (V) { e.lv = V; bufs.push(V.buffer); }
      // The Tyrant's hip this frame (body coord 1 in the world), and whether the legs stand on last frame's: 800FBB08
      // puts unparented legs at coord 1's translation as last computed, one game frame behind the body (measured 2/4:
      // the legs' translation equals the previous frame's hip to the unit, up to 96 apart in a lunge). gamevm.js
      // gvmAttBlend's one-body option (not the game) puts them on this frame's hip where e.lag is set; a planted (x/z
      // held, sub 11) or parented leg pair is left as drawn.
      // The copy is of coord 1's workm (GsGetLw's fixed-point world matrix from the body's draw, t at +0x38): equal to the
      // unit; the float hip below (as the page draws the body) differs from it by 2 - 3 in a walk, too much to test on.
      const b = ACT + o.k * STRIDE, H = new Float64Array(12), P1 = pose(b), c1 = dv.getUint32(b + 0x2C + 8, true) & 0x1FFFFF;
      if (P1.length >= 12 && c1 && c1 < 0x1FFF00) {
        H.set(P1.subarray(0, 12)); mul(new Float64Array(rootWorld(b).rw), H);
        const wk = [dv.getInt32(c1 + 0x38, true), dv.getInt32(c1 + 0x3C, true), dv.getInt32(c1 + 0x40, true)], pv = attHip.get(t);
        e.hip = [H[9], H[10], H[11]]; e.wk = wk;
        // within a few units of last frame's (the legs' own matrix rounds: 1.7 in a 2/4 walk) and well nearer it than this
        // frame's; a body that stands still, planted legs (x/z held) or parented ones read false and stay as drawn
        const dp = pv ? Math.hypot(P[9] - pv[0], P[10] - pv[1], P[11] - pv[2]) : 1e9, dc = Math.hypot(P[9] - wk[0], P[10] - wk[1], P[11] - wk[2]);
        e.lag = dp < 6 && dp * 2 < dc;
        attHip.set(t, wk);
      }
    }
    if (o && o.mh) { const V = mimeHdr(o.mh); if (V) { e.lv = V; bufs.push(V.buffer); } }
    out.push(e);
  }
  return out;
}
// The stage code's room objects (0x800A8CD0 + i * 0x318: scale VECTOR +0x170, GsCOORDINATE2 +0x180, its t +0x198) that
// the page poses on the room model itself (controls.js navRoomObjPose): STG12 room 10's sliding door, objects 2 and 3
// (load switch 800EF9B4 case 10, per frame 800F1374: its scale.z is _DAT_800A9478 = object 2 + 0x178, redb). Each:
// [object, t.x, t.y, t.z, scale.z]. From the fork (re-demo, 2026-10-05).
// STG12 room 2 (ROOM_C_0AD): the CT scanner's bed, objects 2 and 3, slid out along z by script command 800F16DC when the
// control panel is used (flag 150; 0 -> -2300 / -2700, measured in the pane 2026-11-01), or already out at the load
// (800EF9B4 case 2). It never moved on screen before (user 2026-11-01: "one time animation of MRI machine doesn't work").
const ROBJ = {'12/10': [2, 3], '12/2': [2, 3]};
// The room draw 8006DBB8 walks the 14 room objects and skips object i (the room model's section i + 1) unless its
// coordinate count +0x28 is set, +0x29 == 0 and (+0x2B & 5) == 0. Bit i of the mask = object i not drawn.
function roomVis() {
  let m = 0;
  for (let i = 0; i < 14; i++) { const b = 0xA8CD0 + i * 0x318; if (ram[b + 0x28] && (ram[b + 0x29] || (ram[b + 0x2B] & 5))) m |= 1 << i; }
  return m;
}
// The streamed outdoor rooms (1/0, 1/1, 5/0, 6/0: the page's LOC_ assemblies) hold only a window of their chunks. The
// streamer (outdoor_stream_load 80091578 / _advance / _retreat, test_3.c) keeps header +6 chunks around the player's
// cell 0x800A8A04 in the room-object slots, each slot's chunk number at +0x314, and hides a slot being swapped out
// (+0x2B |= 4). The page drew the whole assembly, so the far chunks, faded to black by the fog and drawn in the room OT
// without depth, painted black shapes over the near rock (user 2026-11-24, 6/0: "wrong depth testing, wrong drawing
// order"). Measured in the user's 6/0: window 3 (cells 7, 8, 9 drawn at cell 8, chunk 6's slot +0x2B = 6 while
// swapped). [lo, hi, drawn chunks...] (header +4 / +5 = first / last chunk), or null with the streamer off.
function locChunks() {
  const hp = dv.getUint32(0xA8CC0, true) >>> 0;
  if (hp >>> 21 !== 0x400) return null;
  const o = hp & 0x1FFFFF, lo = ram[o + 4], hi = ram[o + 5], out = [lo, hi];
  for (let i = 0; i < 14; i++) {
    const b = 0xA8CD0 + i * 0x318;
    if (!ram[b + 0x28] || ram[b + 0x29] || (ram[b + 0x2B] & 5)) continue;
    const c = dv.getInt32(b + 0x314, true);
    if (c >= lo && c <= hi && out.indexOf(c, 2) < 0) out.push(c);
  }
  return out;
}
// Room objects in the room OT (+0x2A == 0; stage code moves some there at run time: 2/7's door panel with flag 0xA6,
// controls.js navRobjOt)
function roomOt() {
  let m = 0;
  for (let i = 0; i < 14; i++) { const b = 0xA8CD0 + i * 0x318; if (ram[b + 0x28] && ram[b + 0x2A] === 0) m |= 1 << i; }
  return m;
}
// The story flags (bank 0x80063750, 8 words = flags 0..255, bit n = 0x80000000 >>> (n & 31) of word n >> 5): the page's
// room clips read them in game mode (catalog_view.js catLoadPose: CAT_LOAD_POSE, the opened-on-load one-shots)
function storyFlags() {
  const f = []; for (let i = 0; i < 8; i++) f.push(dv.getUint32(0x063750 + i * 4, true) >>> 0);
  return f;
}
// Room objects whose GsSEQ handle never ran (+0x1D0 count, +0x1D4 array; handle 0: aframe +0xA = 0, ci +0x14 = ti +0x16
// = 0, as every handle comes off the disc): tyrant.py Anim.tick skips them, so they show the HMD's stored pose
// (catalog_view.js CAT_STORED; VM tools/vm/hdl.js / vmpose.js). A stopped one-shot reads ci = its end key, ti -1.
function roomIdle() {
  let m = 0;
  for (let i = 0; i < 14; i++) {
    const b = 0xA8CD0 + i * 0x318, p = dv.getUint32(b + 0x1D4, true) & 0x1FFFFF;
    if (dv.getInt32(b + 0x1D0, true) > 0 && p && !dv.getUint16(p + 0xA, true) && !dv.getUint16(p + 0x14, true) && !dv.getUint16(p + 0x16, true)) m |= 1 << i;
  }
  return m;
}
// NOT THE GAME (user 2026-11-01, C/0AD: "move the key so it floats just above the bed and more to the left of it, not
// over the edge"). The game puts the key (actor id 0x51, ITEM_37) at x 2600, y -900: the bed's +x edge (bed top x
// 1393..2606, top surface y -830, measured on the room model), so the key, spinning with a radius of about 325 and
// 172 below its centre, hangs over the edge with its bottom under the top. Moved to x 2250, y -1042: the whole spin inside
// the bed, its bottom 40 above the top. z is left to the game (script 800F16DC slides it with the bed), and the move is
// made in RAM, so the game's own pickup test and sparkle use the new place. Only the game's own value is replaced (x
// 2600 / y -900, whether the bed is in or already out at the load), and the coordinate's flg +0x180 is cleared so
// GsGetLw recomputes it. The pickup is the room's trigger box / target point of type 1 with flag 81 (the list
// [0x800AB83C], 36-byte rows, count +0x1C: row 6, x +4 2600, y +8 -700, z +12 (the stage code sets -100 when the bed is
// out: 800EF9B4 case 2 / 800F16DC step 3), radius +30 600; 8007A11C: active within 1000 on both axes and closer than the
// radius): moved by the same amount (x 2250, y -842), so the pickup and the aim point stay on the key (200 under it, as
// the game has it). The box fires as the player walks in (no button). Measured 2026-11-01: the bed stops the player at
// x 2848 on its +x side, x 1120 on its -x side (1130 from the point, past the 1000 axis limit) and z -1700 at its end
// (1600 off): the key is reached only from the +x side, where the game's box (2600, radius 600) fires at x 3200. With the
// point at 2250 and radius 600 it fired at 2848 (598, only because the bed stops him there). Radius 950: fires at x 3200
// again, the game's spot, and the -x side and the end stay out of reach. msg keyBed {on: false} = the game's place again.
const KEYBED = {stage: 12, room: 2, id: 0x51, x0: 2600, y0: -900, x: 2250, y: -1042, px0: 2600, py0: -700, px: 2250, py: -842, r0: 600, r: 950};
let keyBedOff = false;
function keyOnBed() {
  const K = KEYBED;
  if (keyBedOff || !dv || dv.getInt16(0xA8A5C, true) !== K.stage || dv.getInt16(0xB4218, true) !== K.room) return;
  const A = dv.getUint32(0xAB820, true) & 0x1FFFFF, N = dv.getInt32(0xAF840, true);
  if (N < 0 || N > 64 || A + N * STRIDE > 0x200000) return;
  for (let k = 0; k < N; k++) {
    const b = A + k * STRIDE;
    if (dv.getUint16(b + 0x850, true) !== K.id) continue;
    let ch = false;
    if (dv.getInt32(b + 0x198, true) === K.x0) { dv.setInt32(b + 0x198, K.x, true); ch = true; }
    if (dv.getInt32(b + 0x19C, true) === K.y0) { dv.setInt32(b + 0x19C, K.y, true); ch = true; }
    if (ch) dv.setInt32(b + 0x180, 0, true);
  }
  const P = dv.getUint32(0xAB83C, true) & 0x1FFFFF, n = P ? dv.getInt16(P + 0x1C, true) : 0;
  for (let i = 0; i < n && i < 32 && P + i * 36 + 36 < 0x200000; i++) {
    const t = P + i * 36;
    if (dv.getInt16(t, true) !== 1 || dv.getInt16(t + 2, true) !== K.id) continue;
    if (dv.getInt32(t + 4, true) === K.px0) dv.setInt32(t + 4, K.px, true);
    if (dv.getInt32(t + 8, true) === K.py0) dv.setInt32(t + 8, K.py, true);
    if (dv.getInt16(t + 30, true) === K.r0 && dv.getInt32(t + 4, true) === K.px) dv.setInt16(t + 30, K.r, true);
  }
}
function roomObjs() {
  const L = ROBJ[dv.getInt16(0xA8A5C, true) + '/' + dv.getInt16(0xB4218, true)];
  if (!L) return undefined;
  return L.map(i => { const b = 0xA8CD0 + i * 0x318; return [i, dv.getInt32(b + 0x198, true), dv.getInt32(b + 0x19C, true), dv.getInt32(b + 0x1A0, true), dv.getInt32(b + 0x178, true)]; });
}
// ---- NOT THE GAME, speed only: native rendering (F10 'native rendering (skip PS1 drawing)', start m.nativeRender, msg
// 'nativeRender'; default off; 2026-11-02). While the page draws the HD room and actors (fpsIn, not a full software
// picture) the game's own polygon work is left out, so the VM spends its budget on the game. Only the HMD polygon
// drivers GsSortUnit (80033B6C) calls from the three draw loops are skipped: the actor table (ra 8006DA20), the second
// list (8006DB60) and the room objects (8006DE68). Everything else GsSortUnit runs is the game's and stays: the
// animation sequencer 8007EC74 (an HMD driver too), MIMe, GsGetLws / GsGetLw (workm, read by 800FBB08's Tyrant legs),
// 8006D874's +0x898 callback and +0x1B clear, the drop shadows, the object list / boards / HUD / fills, the effect models.
// The room drivers 0x40049 / 4D / 51 / 55 also find the floors (player 0x800A8A64 -> 0x800B507A, actor rows
// 0x800B41B8 armed by 8006DBB8; VIEWER.md "Stage 6 Tyrants: the floor by drawing"), per polygon BEFORE its transform:
// with no floor armed at entry the driver is skipped whole; with one armed the MIPS runs and the back-face branch after
// the floor tests is always taken (the next polygon's pipelined indices are stored by then), so the floor test stays
// the game's own code and only RTPT / NCLIP run per polygon. A skipped driver does what every driver's tail does:
// scratch[0] = header + 4, v0 = header + 8. Skipped: the packets, the OT entries, the packet pointer 0x80066398's
// advance, scratch and GTE data registers. Measured: NOTES.md (GunSurvivor-App) "Native rendering".
const NR = {on: false, force: false, pass: false, ra: 0, cur: false, inst: false, n: [0, 0, 0], prev: new Map()};
const NR_RA = new Set([0x8006DA20, 0x8006DB60, 0x8006DE68]);
const NR_WHOLE = [0x8003F57C, 0x8003ECC4, 0x80049DF8, 0x800489D4];                      // types 0x15, 0x0D, 0x240051, 0x240049
const NR_FLOOR = [[0x80047014, 0x80047D6C, 0x80048054], [0x80044AC4, 0x800457E8, 0x80045A84],   // 0x40055, 0x40051
  [0x800427EC, 0x800434BC, 0x800436D8], [0x80040DFC, 0x800419F0, 0x80041BDC],                 // 0x4004D, 0x40049: [entry, cull branch, next polygon]
  [0x8004E084, 0x8004EC30, 0x8004EE30], [0x8004F580, 0x80050250, 0x80050678],   // set 1 (0x800B3FD2 = 1: stages 1/5/6)
  [0x80051A20, 0x800526D8, 0x80052974], [0x8005410C, 0x80054E4C, 0x80055370]];
function nrSkip(v) { const h = v.lw(v.r[4] >>> 0) >>> 0; v.sw(v.r[4] >>> 0, (h + 4) | 0); v.r[2] = (h + 8) | 0; }
function nrHooks(on) {
  NR.on = !!on;
  if (!vm) return;
  const H = vm.hooks, put = (a, f) => { const p = H.get(a); NR.prev.set(a, p); H.set(a, p ? x => { const r = f(x); return r === true ? p(x) : r; } : f); };
  if (NR.on && !NR.inst) {
    NR.inst = true; NR.prev.clear();
    put(0x80033B6C, x => { NR.ra = x.r[31] >>> 0; return true; });
    for (const a of NR_WHOLE) put(a, x => { if (!NR.pass || !NR_RA.has(NR.ra)) return true; nrSkip(x); NR.n[0]++; return false; });
    for (const [a, b, c] of NR_FLOOR) {
      put(a, x => {
        NR.cur = false;
        if (!NR.pass || !NR_RA.has(NR.ra)) return true;
        const pl = dv.getInt16(0xA8A64, true) !== 0 && dv.getInt16(0xAF87A, true) === 0, ac = dv.getInt16(0xAB824, true) !== 0;
        if (!pl && !ac) { nrSkip(x); NR.n[0]++; return false; }
        NR.cur = true; NR.n[1]++; return true;                                   // the floor test runs, the draw part not
      });
      put(b, x => { if (NR.cur && NR.pass) { x.pc = c; NR.n[2]++; } return true; });
    }
  } else if (!NR.on && NR.inst) {
    NR.inst = false;
    for (const [a, p] of NR.prev) { if (p) H.set(a, p); else H.delete(a); }
    NR.prev.clear();
  }
}
// ---- NOT THE GAME, draw only: the zombie jaw (zjaw.js; F10 'Zombie jaw', msg 'zjaw'). Per zombie (record 0x00:
// behaviour +0x315 < 0x0B) two drives go out in the frame message (a.zj = [voice, bite, clip, key]):
// voice: the level of the SPU voices that zombie's own voice keyed (gvmspu.js vlev: |sample| after ADSR, before the
//   volume, mean over the frame / 32768). Its voice call is 800F8560 / 800F85BC -> 80081104 / 80081990(actor, slot, ..)
//   on slot +0x84E + 3 + parity (zombie.js); the call that keys it is SsUtKeyOnV 8001F63C(vab, prog, tone, ..). libsnd may
//   write the key-on later, so the voice is claimed at its key-on (spu.onKon) by matching libsnd's voice table
//   (0x800656A0 + 0x38 i: +0x18 vab, +0x14 prog, +0x16 tone; as sndChannel reads it) against the pending calls.
// bite: 1 while a bite clip plays (0x1B: sub 5, the lunge at the player's face after the touch grab of sub 4, which
//   deals its damage 8008566C first - measured 12/2: every hit at sub 4 / clip 2 or 4, then 0x1B; 0x1E: the bite in the
//   lunge-grab, B[11] step 5/6; 0x24: the lunging bite, B[12]) until that zombie's contact (8008566C attack or 80084E80
//   hold, its a0) inside the clip, then 0; a new pass of the clip opens again. A clip whose damage came before it closes
//   on the head's furthest reach instead (zjaw.js zjDrive).
const ZJ = {on: false, ctx: 0, pend: [], p3: [null, null, null], own: new Uint32Array(24), hit: new Map(), bs: new Map(), log: null};
const ZJ_BITE = new Set([0x1B, 0x1E, 0x24]);
function zjHooks(on) {
  ZJ.on = !!on; ZJ.ctx = 0; ZJ.pend = []; ZJ.p3 = [null, null, null]; ZJ.own.fill(0); ZJ.hit.clear(); ZJ.bs.clear();
  if (spu) { spu.vlev = ZJ.on ? new Float64Array(24) : null; spu.vlevN = 0; }
  const pre = (at, f) => { const prev = vm.hooks.get(at); vm.hooks.set(at, prev ? v => { f(v); return prev(v); } : v => { f(v); return true; }); };
  const zomb = a => { const p = a & 0x1FFFFF; return ACT && NACT > 0 && p >= ACT && p < ACT + NACT * STRIDE && (p - ACT) % STRIDE === 0 && dv.getUint8(p + 0x315) < 0x0B; };
  const voice = v => {
    if (!ZJ.on) return;
    const a = v.r[4] >>> 0; if (!zomb(a)) return;
    const bk = dv.getInt16((a & 0x1FFFFF) + 0x84E, true), sl = v.r[5] | 0;
    if (sl === bk + 3 || sl === bk + 4) ZJ.ctx = a;
    if (ZJ.log) ZJ.log.push(['call', vm.vblanks, a.toString(16), sl, bk]);
  };
  pre(0x80081104, voice); pre(0x80081990, voice);
  pre(0x8001F63C, v => {
    if (!ZJ.ctx) return;
    ZJ.pend.push([(v.r[4] << 16) >> 16, v.r[5] & 0xFF, v.r[6] & 15, ZJ.ctx, vm.vblanks]); ZJ.ctx = 0;
    if (ZJ.log) ZJ.log.push(['utkon', vm.vblanks, (v.r[4] << 16) >> 16, v.r[5], v.r[6], v.r[7], (v.r[31] >>> 0).toString(16)]);
    if (ZJ.pend.length > 16) ZJ.pend.shift();
  });
  const hit = v => { if (ZJ.on && zomb(v.r[4] >>> 0)) { ZJ.hit.set(v.r[4] & 0x1FFFFF, vm.vblanks); if (ZJ.log) { const p = v.r[4] & 0x1FFFFF, cp = dv.getUint32(p + 0x1D8, true) & 0x1FFFFF; ZJ.log.push(['hit', vm.vblanks, (v.r[4] >>> 0).toString(16), (v.pc >>> 0).toString(16), 'clip', dv.getInt16(p + 0x85E, true), 'sub', dv.getUint8(p + 0x318), 'key', cp ? dv.getUint16(cp + 0x16, true) : -1]); } } };
  pre(0x8008566C, hit); pre(0x80084E80, hit);
  // farther than 1000 the voice goes out as a 3D sound: 80012D38(channel k, angle, volume, block) keys SPU voices 18 + 2k
  // and 19 + 2k itself (no SsUtKeyOnV; measured 12/2: k 0 -> voices 18, 19), so those two are claimed at their key-on
  pre(0x80012D38, v => {
    if (ZJ.log) ZJ.log.push(['d38', vm.vblanks, v.r[4], v.r[5], v.r[6], ZJ.ctx.toString(16)]);
    const k = v.r[4] | 0; if (!ZJ.ctx || k < 0 || k > 2) return;
    ZJ.p3[k] = [ZJ.ctx, vm.vblanks]; ZJ.ctx = 0;
  });
  const ok = spu.onKon;
  spu.onKon = i => {
    if (ZJ.on) {
      const b = 0x656A0 + i * 0x38, vab = dv.getInt16(b + 0x18, true), prog = dv.getUint16(b + 0x14, true) & 0xFF, tone = dv.getUint16(b + 0x16, true) & 15;
      let k = -1; for (let j = ZJ.pend.length - 1; j >= 0; j--) { const q = ZJ.pend[j]; if (q[0] === vab && q[1] === prog && q[2] === tone && vm.vblanks - q[4] < 8) { k = j; break; } }
      ZJ.own[i] = k >= 0 ? ZJ.pend[k][3] & 0x1FFFFF : 0;
      if (k >= 0) ZJ.pend.splice(k, 1);
      const q3 = i >= 18 ? ZJ.p3[(i - 18) >> 1] : null;
      if (q3 && vm.vblanks - q3[1] < 8) ZJ.own[i] = q3[0] & 0x1FFFFF;
      if (ZJ.log) ZJ.log.push(['kon', vm.vblanks, i, vab, prog, tone, ZJ.own[i].toString(16)]);
    }
    return ok(i);
  };
}
// per zombie at the snapshot: [voice level, bite 0/1, clip, key] (null for anyone else)
function zjSnap(b) {
  if (!ZJ.on || dv.getUint8(b + 0x315) >= 0x0B) return null;
  let lev = 0;
  const VL = spu && spu.vlev, n = spu ? spu.vlevN : 0;
  // the loudest of its voices (a 3D sound plays the moan on two voices at once, front and rear tone: max, not sum)
  if (VL && n) for (let i = 0; i < 24; i++) if (ZJ.own[i] === b) { if (spu.v[i].active || VL[i]) lev = Math.max(lev, VL[i] / n / 32768); else ZJ.own[i] = 0; }
  const clip = dv.getInt16(b + 0x85E, true), cp = dv.getUint32(b + 0x1D8, true) & 0x1FFFFF, key = cp ? dv.getUint16(cp + 0x16, true) : 0;
  let st = ZJ.bs.get(b); if (!st) ZJ.bs.set(b, st = {clip: -1, key: 0, t0: 0});
  if (clip !== st.clip || key < st.key) st.t0 = vm.vblanks;
  st.clip = clip; st.key = key;
  const h = ZJ.hit.get(b), bite = ZJ_BITE.has(clip) && !(h !== undefined && h >= st.t0) ? 1 : 0;
  return [Math.round(lev * 1e4) / 1e4, bite, clip, key];
}
// ---- Beta content: the 0/4 Chapel Key hint (F10 'Beta content: 0/4 Chapel Key hint', msg 'betaKeyHint', off by default).
// 0/4 script entry 4 is cut: `02 06[0, 2] 0B[16] 0C[33, 0, 1, 79] 0E[4, 60, 0] 17[3, 78] 03 18 01 27[view] 1F[4] 0B[16]
// 28 20 19 03` = the Chapel Key pickup (kind 33, id 79, the same 0C the generic pickup script runs), then, while the Clock
// Winder (78) is not taken, a cutscene with a view and STG0 hook 4 (800F1654: bank 6 sound 1, three times 90 frames
// apart). Nothing starts it: the room's type-1 zone 79 runs the generic pickup script 0x800A38A0 instead (8008E0E8 ->
// 8008DCC8(0, 0x800A38A0, item)). The starter here (INFERRED: the entry gives exactly that item, so its pickup is the
// natural slot): in 0/4, that one call for item 79 becomes 8008DB3C(0, 4) (its own call, redirected; the handler's
// 8007D5A8 and its zone +0x1E clear on success stay). Everything the entry does is the game's. Off = no hook at all.
const KH = {on: false, vm: null};
function khHooks() {
  if (KH.vm === vm) return; KH.vm = vm;
  const prev = vm.hooks.get(0x8008DCC8);
  vm.hooks.set(0x8008DCC8, v => {
    if (KH.on && (v.r[31] >>> 0) === 0x8008E174 && (v.r[5] >>> 0) === 0x800A38A0 && dv.getInt16(0xA8A5C, true) === 0 &&
        dv.getInt16(0xB4218, true) === 4 && dv.getInt16(((v.r[6] >>> 0) & 0x1FFFFF) + 2, true) === 79) {
      v.r[4] = 0; v.r[5] = 4; v.pc = 0x8008DB3C; return true;
    }
    return prev ? prev(v) : true;
  });
}
// ---- NOT THE GAME: the unused retail music 36 in the 6/0 coast intro (F10 Sound 'm36Fall', msg 'm36Fall', default off).
// Music 36 (NOISE.BIN package 0xE6 + 36: VH 0x1620, SEQ 0xD8, VB 0x2D3E0 in 8 VAGs; one SEQ, 120 BPM, 6.04 s, 27 notes,
// program 5 only: a drum that speeds up and swells, a hit at 3.21 s, a falling figure to 5.84 s) is named by no room
// table, script or code (GunSurvivor-App/research/UNUSED_CONTENT.md). User 2026-11-02: it is the falling stones' sound,
// played WITH the coast music, which stays exactly as retail. 6/0's first visit (flag 0x89 clear, streamer off) plays
// music 26 from the arrival; STG6's hook 800EFAD8 counts 0x800EFF8E (c = pass - 34; the tick before pass P sees P - 35):
// rumble 0x40 pulses from pass 35, 0x70 from 214, 0xC0 at 344; the first stone falls at 295, the last is down at 374;
// the view turns up from 317 (looking up from 328, highest at 344); the fall 389 .. 434, a still view to 451, a hard cut
// to the coast at 452 (no screen fade in the scene). On: 36 starts at pass 199, so its swell starts with the rumble
// growth (214), the hit with the first stone (295), its last note with the last stone (374), and it is silent (-60 dB)
// by 448, just before the cut (VM, NOTES.md "music 36 in the coast fall").
// How: a second VAB + SEQ on the game's own libsnd, beside music 26's (handles 0x80063600 / VAB 0x8006360A untouched).
// SPU RAM is the limit: free from 0x586D0 to the reverb at 0x79020 is 0x20950 bytes; all 8 VAGs (0x2D3E0) do not fit,
// program 5's two (VAG 7 0x24D0 + VAG 8 0x5A00 = 0x7ED0) do. So the VH copy keeps every table but sizes the other six
// VAGs 0 (libsnd lays a VAB's samples out by that size table) and the VB holds only those two. Program 5's tone priority
// is 126 (over 26's 4..7); kept at 126 the shared voice allocator took 3 of 26's notes (passes 352, 355, 359), so the
// copy sets it to 1: 26's notes always win a voice, as if 36 were not there. SsVabOpenHead(vh, -1) (SpuMalloc),
// SsVabTransBody / SsVabTransCompleted, SsSeqOpen(seq, vab), SsSeqSetVol at the BGM level (s16 0x80063544 * 127 / 100,
// as 80012720 sets music), SsSeqPlay(h, 1, 1) = once. VH / SEQ / VB live in RAM 0x801E0000.. (zero and never written
// from pass 190 to 900 of this scene, VM) and are put back when it closes: SsSeqStop + SsSeqClose + SsVabClose after
// M36_TAIL VBlanks (pass ~499), at a door, or off the room. Off = no call at all.
const M36 = {on: false, done: false, vb0: -1, h: -1, vab: -1, save: null};
const M36_ID = 36, M36_PRIOR = 1, M36_C = 164, M36_TAIL = 600, M36_PROGS = [5], M36_RAM = 0x1E0000;
function m36Intro() {
  return dv.getInt16(0xA8A5C, true) === 6 && dv.getInt16(0xB4218, true) === 0 && dv.getUint32(0xA8CC0, true) === 0 && !((dv.getUint32(0x63760, true) >>> 22) & 1);
}
// gameCall that also returns v0 (the libsnd ids / handles); same register save, return address 0x80000000 = CALL_RET
function m36Call(fn, args) {
  const r = vm.r, keep = r.slice(), pc = vm.pc, hi = vm.hi, lo = vm.lo, dl = vm.delay;
  r[29] = (r[29] - 0x400) | 0;
  args.forEach((x, i) => { r[4 + i] = x | 0; });
  r[31] = 0x80000000 | 0; vm.pc = fn >>> 0; vm.delay = null;
  try { vm.run(0x80000000, 2e8); return r[2] << 16 >> 16; } finally { r.set(keep); vm.pc = pc; vm.hi = hi; vm.lo = lo; vm.delay = dl; }
}
function m36Close() {
  if (M36.h >= 0) { gameCall(0x8001DFCC, [M36.h]); gameCall(0x8001B048, [M36.h]); }   // SsSeqStop, SsSeqClose
  if (M36.vab >= 0) gameCall(0x800247EC, [M36.vab]);                                   // SsVabClose (frees its SPU block)
  if (M36.save) ram.set(M36.save, M36_RAM);
  M36.h = M36.vab = -1; M36.save = null; M36.vb0 = -1;
}
function m36Open() {
  const loc = 0x58CA0, bcd = x => (x >> 4) * 10 + (x & 15);                            // NOISE.BIN's CdlLOC + sector table 0x800594BC
  const lba = (bcd(ram[loc]) * 60 + bcd(ram[loc + 1])) * 75 + bcd(ram[loc + 2]) - 150;
  const nt = 0x594BC + 4 * (0xE6 + M36_ID), s0 = dv.getUint32(nt, true), s1 = dv.getUint32(nt + 4, true);
  const pk = new Uint8Array((s1 - s0) * 2048);
  for (let k = 0; k < s1 - s0; k++) pk.set(sector(lba + s0 + k).subarray(24, 24 + 2048), k * 2048);
  const pv = new DataView(pk.buffer), o0 = pv.getUint32(4, true), o1 = pv.getUint32(8, true), o2 = pv.getUint32(12, true);   // VH, SEQ, VB
  const vh = pk.slice(o0, o1), seq = pk.slice(o1, o2), vv = new DataView(vh.buffer);
  const ps = vv.getUint16(0x12, true), tones = 0x20 + 128 * 16, sizes = tones + ps * 16 * 32;
  const keep = new Set(); let blk = 0;
  for (let p = 0; p < 128; p++) { const n = vh[0x20 + p * 16]; if (!n) continue; if (M36_PROGS.includes(p)) for (let t = 0; t < n; t++) { const o = tones + (blk * 16 + t) * 32; keep.add(vv.getUint16(o + 22, true)); vh[o] = M36_PRIOR; } blk++; }
  const parts = []; let off = o2;
  for (let i = 1; i < 256; i++) { const z = vv.getUint16(sizes + i * 2, true) << 3; if (keep.has(i)) parts.push(pk.subarray(off, off + z)); else vv.setUint16(sizes + i * 2, 0, true); off += z; }
  const vbLen = parts.reduce((a, b) => a + b.length, 0);
  vv.setUint32(0xC, vh.length + vbLen, true);                                           // fsize = VH + the VB kept
  const aVh = M36_RAM, aSeq = aVh + ((vh.length + 15) & ~15), aVb = aSeq + ((seq.length + 15) & ~15), end = aVb + vbLen;
  M36.save = ram.slice(M36_RAM, end);
  ram.set(vh, aVh); ram.set(seq, aSeq); let w = aVb; for (const q of parts) { ram.set(q, w); w += q.length; }
  M36.vab = m36Call(0x80024C1C, [0x80000000 | aVh, -1]);                       // SsVabOpenHead
  if (M36.vab < 0) { m36Close(); return false; }
  gameCall(0x800253EC, [0x80000000 | aVb, M36.vab]);                                    // SsVabTransBody
  gameCall(0x800254DC, [1]);                                                            // SsVabTransCompleted(SS_WAIT_COMPLETED)
  M36.h = m36Call(0x8001B4FC, [0x80000000 | aSeq, M36.vab]);                   // SsSeqOpen
  if (M36.h < 0) { m36Close(); return false; }
  const v = Math.trunc(dv.getInt16(0x63544, true) * 127 / 100);
  gameCall(0x8001E53C, [M36.h, v, v]); gameCall(0x8001D8AC, [M36.h, 1, 1]);            // SsSeqSetVol, SsSeqPlay(h, play, once)
  M36.vb0 = vm.vblanks;
  return true;
}
function m36Tick() {
  if (!vm || !dv) return;
  if (M36.vab >= 0) {                                                                   // ours is open: close it after its tail, at a door, off the room
    if (vm.vblanks - M36.vb0 >= M36_TAIL || dv.getInt16(0xB403C, true) !== 0 || dv.getInt16(0xA8A5C, true) !== 6 || dv.getInt16(0xB4218, true) !== 0) m36Close();
    return;
  }
  if (!M36.on || !m36Intro()) return;
  const c = dv.getInt16(0xEFF8E, true);
  if (c < M36_C) { M36.done = false; return; }
  if (M36.done || c > M36_C + 30) return;
  M36.done = true;
  m36Open();
}
// ---- end M36

// ---- Beta content: the 0/2 alarm (F10 'Beta content: 0/2 alarm', msg 'betaAlarm', off by default).
// 0/2 script entry 3 is cut: `02 05[0, 2] 06[2, 6] 01 0B[64] 06[2, 6] 0B[16] 1F[3] 27[view] 1F[1] 0E[4, 35, 0] 0B[64] 28
// 1F[2] 20 03` = STG0 hooks 3/1/2: room object 2's 231-frame one-shot, rumble, battle music (80012720(1)), bank 6 sound 5
// every 60 frames, then up to four actors in x >= 3041, z >= -10431 moved to the points 0x800F1E70 and woken; and progress
// flag 35. Flag 35 is the target of the room's three type-4 zones with id 3 = door record 3, the wide door to 0/5
// (x 3656..4504, z -10216): 8008E220 runs a door only when its target flag is set, and nothing else sets 35, so in retail
// that door never opens. The starter here (INFERRED: the zones carry id 3 like the entry, as the zone starter 8008E1AC
// takes entry = zone +2, and the entry sets their own gate flag): walking into one of those zones while flag 35 is clear
// runs 8008DB3C(0, 3) in place of the do-nothing 8008E220 (the zone loop 8007A198 calls it once per walk-in, latch
// 0x800A1AD0; its result is not read). After the scene the door works as the game's. Off = no hook at all.
const AL = {on: false, vm: null};
function alHooks() {
  if (AL.vm === vm) return; AL.vm = vm;
  const prev = vm.hooks.get(0x8008E220);
  vm.hooks.set(0x8008E220, v => {
    const z = (v.r[4] >>> 0) & 0x1FFFFF;
    if (AL.on && dv.getInt16(0xA8A5C, true) === 0 && dv.getInt16(0xB4218, true) === 2 && dv.getInt16(z + 2, true) === 3 &&
        dv.getInt16(z + 0x22, true) === 35 && !(dv.getUint32(0x63754, true) & 0x10000000)) {   // flag 35 = word 1 bit 0x10000000
      v.r[4] = 0; v.r[5] = 3; v.pc = 0x8008DB3C; return true;
    }
    return prev ? prev(v) : true;
  });
}
// ---- Beta content: the 7/2 Licker's first visits (F10 'Beta content: 7/2 Licker first visits', msg 'betaLicker', off).
// Record 0x0D sub 20 (port0d.js 800FD504; in RAM at the record's load base, 0x80105504 in 7/2) places the Licker with
// id 0x6D by story flags: 0x3B clear -> state 0x5001 (hanging on its spot) and set 0x3B; 0x34 clear -> at (-500, 0,
// 2000); 0x3E clear -> hanging at (5000, 2500, -382) for the drop-in (sub 18 sets 0x3E); else at (-500, 0, -384). Sub 12
// (the climb out of a hang) is the one other setter of 0x34. Retail sets 0x3B and 0x34 right before testing them
// (`jal 8008FD9C a1 0x3B; jal 8008FD9C a1 0x34; jal 8008FDF0 a1 0x3B`), so the first two arms never run. On: those two
// calls are skipped (matched by that code sequence, not by address); the rest is the game's: first visit the hang on
// the spot, whose climb sets 0x34, then the retail drop-in. Reading which arm was meant first is INFERRED from the code
// order. Off = no hook at all.
const LK = {on: false, vm: null, SIG: [0x0C023F67, 0x2405003B, 0x02002021, 0x0C023F67, 0x24050034, 0x02002021, 0x0C023F7C, 0x2405003B]};
function lkHooks() {
  if (LK.vm === vm) return; LK.vm = vm;
  const at = j => { for (let i = 0; i < 8; i++) if ((dv.getUint32(((j + i * 4) & 0x1FFFFF), true) >>> 0) !== LK.SIG[i]) return false; return true; };
  const prev = vm.hooks.get(0x8008FD9C);
  vm.hooks.set(0x8008FD9C, v => {
    if (LK.on) {
      const ra = v.r[31] >>> 0, a1 = v.r[5] | 0;
      if ((a1 === 0x3B && at(ra - 8)) || (a1 === 0x34 && at(ra - 0x14))) return false;   // the two leading sets: skipped
    }
    return prev ? prev(v) : true;
  });
}
// ---- Beta content: the theatre slideshow (F10 'Beta content: theatre slideshow', msg 'betaTheater', off by default).
// The demo disc's STGBG9 holds a room-10 package (sectors 289-418, models/demo/STGBG9_10.bin from the demo import) of 8
// TIMs, 4bpp 256x256 to VRAM (768, 0), CLUT (448, 482): 0-5 are greyscale pictures (Umbrella logo, a man, virus cells,
// a gas-mask soldier, a burning street, a presentation hall), 6-7 grey screen textures. Demo S9 FUN_800F46E8 uploads
// picture n+6 stepping a duration table cut to [1, -1], so even the demo only ever shows the grey 6. Retail S9 puts
// the screen there by MoveImage (0x2C0, 0, 64x256) -> (0x300, 0); in 9/1 it is the one 4bpp tile on page 12, CLUT
// (512, 482), which no other face of the room uses. On (NOT THE GAME's timing - the durations are cut, INFERRED: each
// picture 300 VBlanks = 5 s, pictures 0-5 in order, while in 9/1): picture k's pixels into VRAM (768, 0, 64x256) and
// its 16 colours into the screen's CLUT (512, 482). VRAM only, game RAM untouched. Off = nothing runs.
const TH = {on: false, act: false, pics: null, miss: false, k: -1, N: 0x8040, PER: 300};
function thData() {
  if (TH.pics || TH.miss) return TH.pics;
  try {
    const x = new XMLHttpRequest(); x.open('GET', 'models/demo/STGBG9_10.bin', false); x.responseType = 'arraybuffer'; x.send();
    if (x.status === 200 && x.response.byteLength >= 8 * TH.N) {
      const b = new DataView(x.response), pics = [];
      for (let i = 0; i < 6; i++) {
        const o = b.getUint32(4 + i * 4, true);                     // package offsets; TIM: id 0x10, flags 8 (4bpp + CLUT)
        if (b.getUint32(o, true) !== 0x10 || b.getUint32(o + 4, true) !== 8) throw new Error('tim ' + i);
        const cl = o + 8, pl = cl + b.getUint32(cl, true);
        pics.push({clut: new Uint16Array(x.response.slice(cl + 12, cl + 12 + 32)), pix: new Uint16Array(x.response.slice(pl + 12, pl + 12 + 64 * 256 * 2))});
      }
      TH.pics = pics;
    } else TH.miss = true;
  } catch (e) { TH.miss = true; }
  if (TH.miss) postMessage({type: 'blay', ok: false});   // the page says the option needs the demo disc
  return TH.pics;
}
// the game's own screen pixels + CLUT, kept at the first swap and put back when the slides stop (option off, room
// left, cut changed), so off shows the retail picture again without a room reload (user 2026-11-29)
function thRestore() {
  const s = TH.save; TH.save = null; if (!s || !fx || s.vram !== fx.vram) return;
  for (let y = 0; y < 256; y++) s.vram.set(s.pix.subarray(y * 64, y * 64 + 64), y * 1024 + 768);
  s.vram.set(s.clut, 482 * 1024 + 512);
  fx.dirty.push([768, 0, 64, 256], [512, 482, 16, 1]); fx.tex.clear();
}
function thTick() {
  const was = TH.act;
  TH.act = false;   // the page hides the retail film (section 2 of ROOM_9_040) only while the slides show (user 2026-11-29)
  if (!TH.on || !fx) { if (was) thRestore(); TH.save = null; return; }
  if (dv.getInt16(0xA8A5C, true) !== 9 || dv.getInt16(0xB4218, true) !== 1 || dv.getInt16(0xB403C, true) !== 0) { TH.k = -1; TH.save = null; return; }
  // only once the film runs (user 2026-11-29: "Theatre beta slideshow is active even before activating the cutscene, should
  // be inactive"): story flag 6, set when the projector is started in 9/3 (projbeam.js, the game's own film gate); before
  // it the screen keeps the game's texture
  if (!(dv.getUint32(0x063750, true) & (0x80000000 >>> 6))) { TH.k = -1; if (was) thRestore(); return; }
  const P = thData(); if (!P) return;
  TH.act = true;
  const k = Math.floor(vm.vblanks / TH.PER) % 6;
  if (k === TH.k) return;
  TH.k = k;
  const v = fx.vram, p = P[k];
  if (!TH.save || TH.save.vram !== v) { const pix = new Uint16Array(64 * 256); for (let y = 0; y < 256; y++) pix.set(v.subarray(y * 1024 + 768, y * 1024 + 832), y * 64);
    TH.save = {vram: v, pix, clut: v.slice(482 * 1024 + 512, 482 * 1024 + 528)}; }
  for (let y = 0; y < 256; y++) v.set(p.pix.subarray(y * 64, y * 64 + 64), y * 1024 + 768);
  v.set(p.clut, 482 * 1024 + 512);
  fx.dirty.push([768, 0, 64, 256], [512, 482, 16, 1]); fx.tex.clear();
}
// ---- Beta content: beta enemy layouts (F10 'Beta content: beta enemy layouts', msg 'betaLayout', off by default).
// A data swap on the game's own code: ROOMENV.DAT (LBA 17284, 148 sectors) is served from models/demo/ROOMENV_BLAY.bin,
// which is retail ROOMENV.DAT where 55 rooms' record header word +0x08 (spawn list 1: the placement chain the loader
// 8008E27C puts in 0x800B87F8, the group pick 8007467C and the placement 80076E78 read) points at the demo disc's
// chain, written in the record's own zero tail. Walls, items (list 2), zones, doors and scripts stay retail, so the
// story and the retail room geometry keep working (the whole demo record, re-demo demoroom.js, puts 12/0's doors off the
// retail floor and runs retail STAGPROG's script numbers on other scripts). Made at import from the player's own demo
// disc + JP disc by pipeline gs_betalayout.py (rules there: demo ids mapped onto the room's retail ids, Tyrant rooms,
// event scenes and empty beta lists left retail; 7/0 = the demo's start room: a zombie rising from a body + one walking).
// A sector is served only while the option is on and only when it differs from the disc, so a room loaded with it off
// reads retail bytes; it takes effect at the next room load (the record is read once per load).
// One guard (NOT THE GAME, the fork's demoroom.js): beta 11/8 places zombies in a branch; retail's zombie init has an
// 11/8 case that looks the actor's stream area up through *0x800A8CC0, which retail STG11 sets to 0 (no retail 11/8
// branch has zombies), so it would read a table at RAM 0. With no table 800835C8 answers "not inside", as the demo
// (whose zombie code has no 11/8 case) leaves the area unset. Installed only with the option on; off = no hook.
const BL = {on: false, env: null, miss: false, vm: null, ENV0: 17284, N: 148};
function blData() {
  if (BL.env || BL.miss) return BL.env;
  try {
    const x = new XMLHttpRequest(); x.open('GET', 'models/demo/ROOMENV_BLAY.bin', false); x.responseType = 'arraybuffer'; x.send();
    if (x.status === 200 && x.response.byteLength === BL.N * 2048) BL.env = new Uint8Array(x.response); else BL.miss = true;
  } catch (e) { BL.miss = true; }
  if (BL.miss) postMessage({type: 'blay', ok: false});   // the page says the option needs the demo disc
  return BL.env;
}
function blSector(lba, read) {
  if (!BL.on || lba < BL.ENV0 || lba >= BL.ENV0 + BL.N || !blData()) return null;
  const k = lba - BL.ENV0, src = BL.env.subarray(k * 2048, k * 2048 + 2048), s0 = read(lba);
  let i = 0; while (i < 2048 && s0[24 + i] === src[i]) i++;
  if (i === 2048) return null;                      // the same bytes as retail: the disc's own sector
  const s = s0.slice(); s.set(src, 24); s.fill(0, 2072);   // no EDC/ECC for the new data (the drive model does not check them)
  return s;
}
function blHooks() {
  if (BL.vm === vm) return; BL.vm = vm;
  const prev = vm.hooks.get(0x800835C8);
  vm.hooks.set(0x800835C8, v => {
    if (BL.on && dv.getUint32(0x0A8CC0, true) === 0) { v.r[2] = 0; return false; }
    return prev ? prev(v) : true;
  });
}
// ---- Beta content: the demo disc's crash site 7/4 (F10 'Beta content: beta crash site (7/4)', msg 'beta74', off by default).
// A data swap, nothing else: the room the game loads for 7/4 is the demo disc's STGBG7 room 4 (sector 0x199, 111 sectors,
// 1011 faces: the beta helicopter with the long main-rotor blade; retail's is 0x1A9, 105 sectors, 980 faces), served
// through the CD reads; models/demo/STGBG7_4.bin = those 111 sectors (made at import from the player's own demo disc,
// pipeline gs_demo74.py, or shipped in the personal build). Everything else stays retail, the room record included:
// field by field the beta ROOMENV 7/4 record equals retail's in the walls (21 + 12 sight lines, C 1), spawns (none),
// the door zone (type 4 id 0 at -5946, -6700) and all bytes up to +0x284; retail only ADDS the two gate zones (type 2
// id 4), message 8 and script entries 1-4 (the crash cutscene STG7 starts at the load, and the gate message). So the
// retail record runs the opening and the story on the beta room; the beta record would lose both (re-demo VIEWER.md
// "The demo's own crash site": its entry 1 walks off the record and puts the player at 0, 0, 0).
// How: the stage-7 room sector table (0x800A5F10 = TEST.BIN 0x2668: 0, 117, 226, 298, 425, 530; room i = sectors
// [row i, row i + 1) of STGBG7, so row 4 is ALSO room 3's end and must stay 425) gets row 5 = 425 + 111 = 536: the loader
// 800929EC -> 800115A8 (and the streamer's 80093150 -> 80077208) read 111 sectors from STGBG7 + 425, which sector()
// serves from the file only while the game is in 7/4 with that table (b74Shown); 7/3 and every other read stay retail.
// Row 5 is rewritten in RAM between frames whenever the game is NOT in 7/4 (so a 7/4 load always uses the option as it
// is then, and the room on screen never changes under the game), and in TEST.BIN's own sector when it is re-read (new
// game). Off: nothing is written; a table left patched by a savestate taken with it on goes back to retail outside 7/4.
// From re-demo viewer/demoroom.js (2026-10-05), without its ROOMENV swap and entry-1 skip.
const B74 = {on: false, room: null, miss: false, STG7: 29653, N: 111, TAB: 8602 + 4, TABO: 0x668, RT: 0x0A5F10, R: [0, 117, 226, 298, 425, 530]};
B74.S0 = B74.STG7 + 425; B74.END = 425 + B74.N;
function b74Data() {
  if (B74.room || B74.miss) return B74.room;
  try {
    const x = new XMLHttpRequest(); x.open('GET', 'models/demo/STGBG7_4.bin', false); x.responseType = 'arraybuffer'; x.send();
    if (x.status === 200 && x.response.byteLength === B74.N * 2048) B74.room = new Uint8Array(x.response); else B74.miss = true;
  } catch (e) { B74.miss = true; }
  if (B74.miss) postMessage({type: 'b74', ok: false});   // the page says the option needs the demo disc
  return B74.room;
}
// is the stage-7 table as retail has it (rows 0..4 retail and row 5 = 530) / as the option writes it (row 5 = 536)
function b74Tab(dw, o, mode) {
  for (let i = 0; i < 5; i++) if (dw(o + 4 * i) !== B74.R[i]) return false;
  return dw(o + 20) === (mode ? B74.END : 530);
}
function b74Sector(lba, read) {
  const b = n => ((n / 10 | 0) << 4) | (n % 10);
  if (lba >= B74.S0 && lba < B74.S0 + B74.N) {
    if (!b74Load() || !b74Tab(i => dv.getInt32(B74.RT + i, true), 0, 1) || !b74Data()) return null;
    const k = lba - B74.S0, s = read(lba).slice();
    s.set(B74.room.subarray(k * 2048, k * 2048 + 2048), 24);
    s[18] = s[22] = k === B74.N - 1 ? 0x89 : 0x08;   // submode: the room's last sector ends the record (EOR|EOF), as on the demo disc
    s.fill(0, 2072);                                  // no EDC/ECC for the new data (the drive model does not check them)
    return s;
  }
  if (lba === B74.TAB && B74.on && b74Data()) {
    const s = read(lba).slice(), d = new DataView(s.buffer, 24 + B74.TABO, 24);
    if (b74Tab(i => d.getInt32(i, true), 0, 0)) d.setInt32(20, B74.END, true);
    return s;
  }
  return null;
}
function b74In() { return !!dv && dv.getInt16(0xA8A5C, true) === 7 && dv.getInt16(0xB4218, true) === 4; }
// the room the loader reads (800929EC: stage 0x800B4EB0, entry 80092908 = 0x800A8A04 if set, else 0x800B4130) is 7/4;
// it is set before the load, the room vars above only after it
function b74Load() { return !!dv && dv.getInt16(0xB4EB0, true) === 7 && (dv.getInt16(0xA8A04, true) || dv.getInt16(0xB4130, true)) === 4; }
// the room on screen is the beta one (gamevm.js gvmRoomModel -> ROOM_7_DEMO_199): in 7/4 with the table as it loaded it
function b74Shown() { return b74In() && b74Tab(i => dv.getInt32(B74.RT + i, true), 0, 1); }
// between frames (loop, next to bwTick): outside 7/4 the table follows the option
function b74Tick() {
  if (b74In() || b74Load()) return;
  const dw = i => dv.getInt32(B74.RT + i, true);
  if (B74.on) { if (b74Tab(dw, 0, 0) && b74Data()) dv.setInt32(B74.RT + 20, B74.END, true); }
  else if (b74Tab(dw, 0, 1)) dv.setInt32(B74.RT + 20, 530, true);
}
// ---- Beta content: the 0/2 window break-in (F10 'Beta content: 0/2 window break-in', msg 'betaWin02', off by default).
// The cut scene runs on the game's own code: script entry 1 of 0/2 (`18 01 1F[0] 20 19 | 0E[4,3,0]`: cutscene, fade, STG0
// hook 0 = 800F0E98, end, set progress flag 3) and the hook's seven cases. Nothing in retail (or the demo's 0/2) starts
// entry 1, and the hook's case 0 starts entry 2, which in retail became the clock's message, so case 1 then waited
// forever on SpuGetKeyStatus(voice 16) == 3 (key on, envelope done). Voice 16 is the script's room-bank voice: op 0x06 /
// 0x57 sub 5 = 80080F68(6, n, 127, 127, 16) (engine.js kind 5), and 0/2's bank sound 2 is the pane break that the
// window-hit handler 800F0868 plays (6/2 + 6/3). Supplied here (NOT THE GAME parts, each the smallest the code allows):
//  1. first visit (flag 3 clear, 0x80063584 != 3, as STG0's room-1 starter): placement's group pick (rand at 8007482C)
//     returns 0 = the corner three 0x11A..0x11C, which the load's flag-3 branch names as the scene's actors 0..2;
//  2. those three spawn dormant (+0x14 bit 15) in clip 0 at x -3900 (just outside window 9 at x -3800; the hook's push of
//     0x4B a frame and the flag-3 branch's x -1500 put the start outside that wall), z = window 9's centre + their own
//     spread, facing +x - positions are in no data, the one invented part;
//  3. 8008DB3C(0, 1) between frames after the room load (entry 1 has no starter);
//  4. case 0's 8008DB3C(0, 2) becomes 80080F68(6, 2, 127, 127, voice 16) (its own call, redirected), then the glass
//     effect on window 9's record 800F1F98 (kind 0x11 = shards into the room; 0xE when the worker's shardsIn patch has
//     swapped 8009AAB4's directions);
//  5. at case 3 (wait until all three are past key 0x402) the three wake with clip 16 requested the way case 4 requests
//     0x11 (+0x860 / +0x85C / +0x8B0 0x100 / +0x320 &= ~0x800C). The rest - pane move, OT switch, event music, the push,
//     clip 0x11, flag 3, the revisit load - is the game's. Measured headless: tools/vm/stg0beta.js.
const BW = {on: false, vm: null, start: false, glass: false, ids: [0x11A, 0x11B, 0x11C], x: -3900, zc: 450, yaw: 3072};
function bwHooks() {
  if (BW.vm === vm) return; BW.vm = vm;
  const room = () => dv.getInt16(0xA8A5C, true) === 0 && dv.getInt16(0xB4218, true) === 2;
  const first = () => BW.on && room() && !(dv.getUint32(0x63750, true) & 0x10000000) && dv.getUint8(0x63584) !== 3;   // flag 3 = word 0 bit 0x10000000
  const chain = (at, f) => { const prev = vm.hooks.get(at); vm.hooks.set(at, v => { if (f(v) === 'own') return true; return prev ? prev(v) : true; }); };
  // 8007467C: the random group's rand -> group 0. It runs mid-load (0x800A8A5C = -1), so the room is told by the node
  // itself: 0/2's random node (0x800B87F8) opens with spawn 0x11A
  chain(0x8007482C, v => { if (BW.on && dv.getInt16((dv.getUint32(0xB87F8, true) & 0x1FFFFF) + 6, true) === BW.ids[0] && !(dv.getUint32(0x63750, true) & 0x10000000) && dv.getUint8(0x63584) !== 3) v.r[2] = 0; });
  chain(0x80076E78, () => {                                                 // placement: the scene's three, as it would read them
    if (!first()) return;
    for (let p = (dv.getUint32(0xB87F8, true) & 0x1FFFFF) + 4, n = 0; (dv.getInt16(p, true) & 0xF000) !== 0xF000 && n < 64; p += 24, n++) {
      const id = dv.getInt16(p + 2, true);
      if (BW.ids.indexOf(id) < 0 || dv.getInt16(p, true) >= 0x32 || (dv.getUint16(p + 20, true) & 0x8000)) continue;
      const z = dv.getInt32(p + 12, true);
      dv.setInt32(p + 4, BW.x, true); dv.setInt32(p + 12, BW.zc + z + 9048, true); dv.setInt16(p + 16, BW.yaw, true); dv.setUint16(p + 20, 0x8000, true);
    }
  });
  chain(0x800EF958, () => { if (first()) BW.start = true; });               // STG0 load: start entry 1 at the next frame
  chain(0x8008DB3C, v => {                                                  // hook 0 case 0's entry 2 -> the voice-16 key-on
    if (!BW.on || (v.r[31] >>> 0) !== 0x800F0F08 || (v.r[5] | 0) !== 2 || !room()) return;
    v.r[4] = 6; v.r[5] = 2; v.r[6] = 0x7F; v.r[7] = 0x7F; vm.sw(((v.r[29] >>> 0) + 0x10) >>> 0, 0x10); v.pc = 0x80080F68; BW.glass = true;
    return 'own';
  });
  chain(0x800F0F08, v => {                                                  // back in case 0: the glass, then case 0 goes on
    if (!BW.glass || !room()) return;
    BW.glass = false;
    const kind = dv.getUint32(0x09ABFC, true) === 0x24060400 ? 0xE : 0x11;
    v.r[4] = 0x800F1F98 | 0; v.r[5] = v.r[6] = v.r[7] = 0; vm.sw(((v.r[29] >>> 0) + 0x10) >>> 0, kind); v.r[31] = 0x800F0F08 | 0; v.pc = 0x8009980C;
    return 'own';
  });
  chain(0x800F0E98, v => {                                                  // case 3: the three wake and fall in (clip 16)
    if (!BW.on || !room() || dv.getInt16((v.r[4] & 0x1FFFFF) + 4, true) !== 3) return;
    const A = dv.getUint32(0xAB820, true) & 0x1FFFFF;
    for (let i = 0; i < 3; i++) {
      const a = A + i * STRIDE;
      if (dv.getUint8(a + 0x29) !== 0 || BW.ids.indexOf(dv.getInt16(a + 0x850, true)) < 0) continue;
      dv.setUint8(a + 0x29, 1); dv.setInt16(a + 0x860, 16, true); dv.setInt16(a + 0x85C, 1, true); dv.setInt32(a + 0x8B0, 0x100, true);
      dv.setUint32(a + 0x320, (dv.getUint32(a + 0x320, true) & 0xFFFF7FF3) >>> 0, true);
    }
  });
}
// between frames: entry 1 of 0/2, as the room-1 starter 800EF9FC does in its load (only if actors 0..2 are the three)
function bwTick() {
  if (!BW.start) return;
  BW.start = false;
  if (!BW.on || dv.getInt16(0xA8A5C, true) !== 0 || dv.getInt16(0xB4218, true) !== 2 || (dv.getUint32(0x63750, true) & 0x10000000)) return;
  const A = dv.getUint32(0xAB820, true) & 0x1FFFFF;
  if (dv.getInt32(0xAF840, true) < 3) return;
  for (let i = 0; i < 3; i++) if (dv.getInt16(A + i * STRIDE + 0x850, true) !== BW.ids[i]) return;
  const R = vm.r.slice(), pc = vm.pc, hi = vm.hi, lo = vm.lo, d = vm.delay;
  vm.call(0x8008DB3C, [0, 1], ((vm.r[29] >>> 0) - 0x800) >>> 0);
  vm.r.set(R); vm.pc = pc; vm.hi = hi; vm.lo = lo; vm.delay = d;
}
function zjFrameEnd() { if (spu && spu.vlev) { spu.vlev.fill(0); spu.vlevN = 0; } ZJ.ctx = 0; }
// The tree snipers' beams (stage 5): object records with f & 0x8000 that 80099304 hands to STG5 800EFA58 (a LINE_F2
// between two world points), with the same gates as the record walk 80093638 / 80099304. [x0,y0,z0, x1,y1,z1, r,g,b].
function laserList() {
  if (dv.getInt16(0xA8A5C, true) !== 5 || !(dv.getInt32(0xB87E0, true) === 2 || dv.getUint8(0xA8A00) !== 0)) return undefined;
  const m = dv.getUint16(0xBD644, true), out = [];
  for (let i = 0; i < 180; i++) {
    const r = 0xBD648 + i * 0x44, f = dv.getUint16(r + 0x1C, true);
    if ((f & 1) || !(f & 0x8000) || !(f & 4) || !(f & 0x400) || !(f & m) || !(f & m & 0xE7BF)) continue;
    out.push([dv.getInt16(r + 0x10, true) * 4, dv.getInt16(r + 0x12, true), dv.getInt16(r + 0x18, true) * 16,
      dv.getInt16(r + 0x22, true) * 4, dv.getInt16(r + 0x24, true), dv.getInt16(r + 0x26, true) * 16, ram[r + 0x28], ram[r + 0x2A], ram[r + 0x2C]]);
  }
  return out.length ? out : undefined;
}
let watch = null;   // debugging (msg watch): {a, n} bytes copied every frame into the frame msg (wat: [[vb, bytes]...])
function snapshot() {
  const actors = [], bufs = [];
  if (RC.on && RC.ready) rcRefresh();   // BUGS 31: the crawlers' frame over the sequencer's (re2crawl.js)
  if (watch && ram) watch.log.push([vm.vblanks, Array.from(ram.slice(watch.a & 0x1FFFFF, (watch.a & 0x1FFFFF) + watch.n))]);
  ACT = dv.getUint32(0xAB820, true) & 0x1FFFFF; NACT = dv.getInt32(0xAF840, true);
  if (NACT < 0 || NACT > 64 || ACT + NACT * STRIDE > 0x200000) NACT = 0;
  // the item table 0x800B8888 (4 records of 0x14: +0 type, +4 actor): an item actor's type is the game's, which for a
  // Tyrant drop (behaviour 0x11) is the load-time roll (80076468), so the page swaps the model when its own roll differs
  const ITY = new Map();
  for (let i = 0; i < 4; i++) { const a = dv.getUint32(0xB888C + i * 0x14, true); if (a) ITY.set(a & 0x1FFFFF, dv.getInt16(0xB8888 + i * 0x14, true)); }
  for (let k = 0; k < NACT; k++) {
    const b = ACT + k * STRIDE, p = pose(b), W = rootWorld(b);
    // v: record 0x1E's variant (+848; 1 = stage 5's tree snipers, fps.js envLightTick keeps the game's light on them)
    actors.push({k, it: ITY.get(b), rw: W.rw, sup: W.sup, id: dv.getUint16(b + 0x850, true), beh: dv.getUint8(b + 0x315), v: dv.getUint8(b + 0x315) === 0x1E ? dv.getInt32(b + 848, true) : undefined, x: dv.getInt32(b + 0x198, true), y: dv.getInt32(b + 0x19C, true),
      z: dv.getInt32(b + 0x1A0, true), yaw: dv.getInt16(b + 0x1C6, true), awake: dv.getUint8(b + 0x29),
      clip: dv.getInt16(b + 0x85E, true), sub: dv.getUint8(b + 0x318), fl: dv.getUint32(b + 0x320, true),
      dist: dv.getInt32(b + 0x868, true), hp: dv.getInt16(b + 0x31E, true), ot: dv.getInt32(b + 0x8B4, true), pose: p, sc: rootScale(b), hide: hiddenParts(b),
      // the draw loop 8006D874 skips an actor when +0x29 == 0 (dormant) or +0x2B bit 0 is set
      drawn: dv.getUint8(b + 0x29) !== 0 && (dv.getUint8(b + 0x2B) & 1) === 0, sh: shadowRec(b), cr: rcFlag(b), zj: zjSnap(b)});
    bufs.push(p.buffer);
  }
  zjFrameEnd();
  fxmSlotIds = null; const fxm = fxmState(); if (fxm) for (const q of fxm) bufs.push(q.pose.buffer);
  const w = dv.getUint32(0xA8970, true) & 0x1FFFFF;
  const att = attState(bufs);
  const out = {msg: {type: 'frame', frames, ms, actors, att, robj: roomObjs(), rvis: roomVis(), lch: locChunks(), ridle: roomIdle(), rot: roomOt(), sfl: storyFlags(), tha: TH.act, rst: rstList(), intro60: intro60(),
    fxm, fxmIds: fxmSlotIds, player: [dv.getInt32(0xA89C8, true), dv.getInt32(0xA89CC, true), dv.getInt32(0xA89D0, true)], pyaw: dv.getInt16(0xA89F6, true),
    hp: dv.getUint8(0xA8974), ammo: w ? dv.getInt16(w + 2, true) : 0, wpn: w ? dv.getUint16(w, true) : -1, ots: (q => [dv.getInt32(0xB7F6C, true), dv.getInt32(0xA303C, true), q, dv.getUint8(0xA8A00) !== 0 && !scriptView() ? 1 : 0, q >>> 21 === 0x400 ? dv.getInt32((q & 0x1FFFFF) + 0x198, true) : 0, q >>> 21 === 0x400 ? dv.getInt32((q & 0x1FFFFF) + 0x1A0, true) : 0, q >>> 21 === 0x400 ? dv.getUint8((q & 0x1FFFFF) + 0x315) : -1])(dv.getUint32(0xB7F68, true) >>> 0),
    stage: dv.getInt16(0xA8A5C, true), room: dv.getInt16(0xB4218, true), rk: roomKey(), ralt: roomAlt(), b74: b74Shown() ? 1 : 0, vtRoom: vtRoomShown() || undefined, trans: dv.getInt16(0xB403C, true), menu: picMenu === null ? inMenu : picMenu, die: dieShown(), dph: dv.getInt32(0xB7F6C, true) === 3 ? dv.getInt32(0xA303C, true) : -1, title: demoView ? 0 : title, demo: demoView ? 1 : 0, xh: demoView || (!!fpsIn && typeof fpsIn.nat === 'number') ? [dv.getInt32(0x6356C, true), dv.getInt32(0x63570, true)] : undefined, tst: title && !demoView ? dv.getInt32(0x7FAF4, true) : -1, tmenu: title && !demoView && ((dv.getInt32(0x7FAF4, true) === 0xA && (dv.getUint32(0x803F4, true) & 4)) || [0xC, 0xF, 0x10].includes(dv.getInt32(0x7FAF4, true))) ? 1 : 0, sel: !!stageSel, route: route.length, warp, sync, adopt: adopt ? 1 : 0, vb: vm.vblanks, vbEvery: vm.vblankEvery, door: doorState(), cam: camOut(), text: msgState(), sub: subState(), scn: [scPass, scXa.splice(0)], sce: [scEntry, (dv.getUint32(0xB4214, true) >>> 0) !== 0x800A8A08 ? 1 : 0, scEntryP, self.scSkip | 0, scThrP.slice(), scStarts.splice(0)], wt: performance.now(), sec: [secStat.n, Math.round(secStat.ms)], jc: vm._jcN || 0, jms: Math.round(vm._jcMs || 0), hg: vm.hooks.gen, au: spu ? [spu.padN || 0, spu.resets || 0, spu.pos, Math.round(performance.now()), spu.vb0 || 0] : null, kon: spu && spu.konLog ? spu.konLog.splice(0) : undefined, wat: watch && watch.log.length ? watch.log.splice(0) : undefined, shot: shotN, ammo: vrRl.gate ? vrRlAmmo() : undefined, eshot: self.PORT1E ? [PORT1E.SHOTS.n, PORT1E.SHOTS.at.slice()] : null, lasers: laserList()}, bufs};
  // the page draws the door scene with its own door model (gamevm.js gvmDoor) and hides the game's picture then, so the
  // full-frame software render (15-22 ms a frame, measured) is skipped; the fills (fades) are still sent
  const skip = fx && fx.full && door3d && out.msg.door && out.msg.door.frame >= 0;
  if (skip) out.msg.fills = fx.fills || [];
  else if ((fpsIn || fx.full) && fx) try {                                         // effects are optional: a failure here never stops the game
    // a message box the page draws in English (gvmmsg.js) leaves the game's own glyph sprites out of a full picture
    // (the reader's closing box, user screenshot 2026-10-21: JP and English drawn over each other)
    const T = out.msg.text; fx.msgHide = msgEn && !!T && T.slots.some(e => e.closed !== undefined || e.ftitle !== undefined || e.desc !== undefined || e.fixed || e.item !== undefined || e.used !== undefined || e.room !== undefined)
      || (msgEn && !!out.msg.sub && out.msg.sub.msg >= 0);   // the cutscene subtitle the page draws in English (gvmmsg.js msgSub), e.g. the start's vertical "where am I"
    fx.menuHD = menuHD && dv.getUint8(0xB4048) === 1 && dv.getUint8(0x6357C) === 0; fx.menuText = menuText; fx.mapHD = mapHD;
    fx.menuNames = !menuHD && msgEn && dv.getUint8(0xB4048) === 1 && dv.getUint8(0x6357C) === 0;   // gvmfx.js: English item names, HD menu off
    fx.hudSplit = hudSplit && !out.msg.menu && !out.msg.title && !out.msg.die && !fx.full;   // hudedit.js: play only
    fx.menuWide = menuWide ? 32 : 0;   // NOT THE GAME: item list widened 32 px to the left (aligned with CONDITION/GUN) so long English names fit (gvmfx.js)
    const t0 = performance.now(), boards = fxBoards(fx, dv), shells = fxShells(fx, dv);
    // TITLE.BIN mode 0: the power-on cards (hp3d), states 0 / 3-6 and 9: mode is 0 on OPTION (0x10) too, where KEY
    // CONFIG's pad picture is also a tall CLUT 0x7ED4 quad and was swapped for the canal walk (2026-10-22). State 9 opens
    // with the headphones card's fade out to black (~37 frames, before the title's own layers come in): with the gate at
    // <= 6 those frames drew the 2D still again (user 2026-11-02: "shows a few frames of older picture ... before fading
    // out"; frame mean luminance 8 -> 38 at the switch). The quad test (gvmfx.js) still picks only the tall 0x7ED4 still.
    fx.hpBack = hp3d && title && !demoView && dv.getInt32(0x7FB40, true) === 0 && dv.getInt32(0x7FAF4, true) <= 9 ? [] : null;
    fx.tpBack = titlePar && title && !demoView ? [] : null;   // (not the demo: TEST.BIN's display list, demoView)
    const rhL = fx.list && readHideOn() ? fx.list : null; if (rhL) fx.list = readHideCut(rhL);   // (VR fork) readHide
    const im0 = fxRender(fx, fpsIn && !demoView ? -fpsIn.p : 0);
    if (rhL) fx.list = rhL;
    if (fx.tpBack && fx.tpBack.length) {
      const L = fx.tpBack, br = c => Math.max(0, ...L.filter(q => q.clut === c).map(q => q.b));
      out.msg.tpar = {bg: br(0x7F54), logo: br(0x7F94)};
      const key = L.map(q => [q.clut, q.tp, q.P[0], q.UV[0]].join()).join('|');
      if (key !== tparKey) { tparKey = key; const T = tparTex(L); postMessage({type: 'tparTex', ...T}, Object.values(T).map(t => t.rgba.buffer)); }
    } else if (fx.tpBack) tparKey = '';
    if (fx.hpBack && fx.hpBack.length) out.msg.hpc = {bd: Math.max(...fx.hpBack), st: dv.getInt32(0x7FAF4, true)}; if (stills.length) stillDraw(im0, fx.vram);   // the cutscene stills on top
    const im = im0.slice();
    out.msg.fx = im; out.bufs.push(im.buffer); out.msg.boards = boards; out.msg.fills = fx.fills || []; out.msg.fxms = performance.now() - t0;
    out.msg.shells = shells;
    const dh = docHDInfo(fx); if (dh) out.msg.docHD = dh;
    if (fx.mapPr && fx.mapPr.length) out.msg.mapHD = fx.mapPr;                                                   // gvmmenu.js mapHDDraw
    if (fx.menuPr) out.msg.menuHD = fx.menuPr;                                                                     // gvmmenu.js                                                         // the page draws them blended (gvmfx.js fxShells)
    if (fx.outU) { const u = fx.outU.slice(); out.msg.fxU = u; out.bufs.push(u.buffer); }   // the 2D picture under them
    if (fx.hudSplit && fx.hudA) { const a = fx.hudA.slice(FX_HUD_Y * 1280), c = fx.hudC.slice(FX_HUD_Y * 1280); out.msg.hud = {y: FX_HUD_Y, a, c}; out.bufs.push(a.buffer, c.buffer); }   // hudedit.js: the band from FX_HUD_Y down
  } catch (e) { fx.err = e.message; }
  stills = [];                                                                       // drawn this frame or not, the next frame sorts its own
  if (fxDropLog) out.msg.dropped = fxDropLog.splice(0);                              // debug: gvmfx.js fxDropNote
  if (fxDumpN > 0 && fx && fx.list) { fxDumpN--; postMessage({type: 'fxDump', vb: vm.vblanks, full: fx.full, ofs: fx.ofs, org: fx.org, fills: fx.fills, list: fx.list.map(w => ({w: Array.from(w), o: w.o})), vram: fx.vram.slice(), ups: fx.upAll}); }   // debug: one frame's display list + VRAM
  if (fx && fx.err) { out.msg.fxerr = fx.err; fx.err = null; }
  // VRAM the game rewrote this frame (uploads, MoveImage): the page re-samples the room atlas tiles it touches
  // not during a room transition (trans != 0): the room load's own uploads are what the exported atlas already holds,
  // and sending 1 MB + re-sampling ~100 tiles on each of those frames made the door transition lag. The MoveImages of
  // those frames are kept (fx.held) and sent with the first frame after (and the ClearImages: 13/4's shot chandelier
  // clears its CLUT rows at every load with flag 0x39, STG13 800F11BC; dropped, the chandelier hung again on a return): a stage module's load switch copies a set
  // window flag's broken pane over the window then (STG9 800F0540 room 2, STG11/12/13/15/16), and the exported atlas
  // holds the intact one - a re-entered room showed its shot windows whole (BACKLOG 17).
  // The death screens' own pictures (2026-11-25, user: "the viewer sometimes glitches and shows 'you died' the texture
  // across the room"): from the unload (dieShown) the game loads the YOU DIED pack into VRAM pages 13-15 (8007ABEC),
  // the pages the room's tiles read; sent, the page re-sampled them into the room atlas (8/124: 657305 texels in 11 tiles),
  // and the continue's room reload is a transition, whose uploads are not sent, so the room kept the YOU DIED texels.
  // The page shows the game's own picture then (fx.full), so those writes are dropped, not sent nor held.
  // self.DIE_VRAM_SEND = true: sent as before (A/B).
  if (fx && dieShown() && self.DIE_VRAM_SEND !== true) { fx.dirty = []; fx.mdirty = []; }
  if (fx) {
    const hold = warp || out.msg.trans !== 0;
    if (hold) { for (const r of fx.mdirty) if (!fx.held.some(q => q[0] === r[0] && q[1] === r[1] && q[2] === r[2] && q[3] === r[3])) fx.held.push(r); }
    else if (fx.dirty.length || fx.held.length) { const v = fx.vram.slice(); out.msg.vram = {rects: fx.dirty.concat(fx.held), v}; out.bufs.push(v.buffer); fx.held = []; }
    fx.dirty = []; fx.mdirty = [];
  }
  return out;
}

// One game frame per tick, paced by the VBlanks the game itself waited for in that pass (play runs at 30 per second, the
// door animation at 60 - measured); a frame that takes longer just runs late, so every frame-counted timer stays the
// game's own (the game is slower in real time, never different). A load's many VBlanks are capped at 4.
// the enhanced mix's room reverb is sized from the room's walls (the larger side of their bounding box, game units)
function spuRoom(walls) {
  if (!spu || !walls || !walls.length) return;
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const w of walls) { x0 = Math.min(x0, w[0], w[2]); x1 = Math.max(x1, w[0], w[2]); z0 = Math.min(z0, w[1], w[3]); z1 = Math.max(z1, w[1], w[3]); }
  spu.setting(2, Math.round(Math.max(x1 - x0, z1 - z0) / 500) * 500 || 8000);
}
let next = 0, spent = 2, door3d = false, audioPort = null, passT0 = 0, vbPass = 0;
const warpTick = new MessageChannel(); warpTick.port1.onmessage = () => loop();
const aud = {q: 0, t: 0, sent: 0};                              // the output's last reported queue, and what went since
let menuPause = null;   // settings menu (BUGS 41): {t} while open (the VM, its VBlanks and the SPU wait), false once to resync
let userPause = false;  // NOT THE GAME: the pause key (gamevm.js gvmPause); kept apart from menuPause so closing F10 does not resume
function loop() {
  if (!on) return;
  if (self.RECW && RECW.pre()) { setTimeout(loop, 16); return; }   // gameplay recorder (gvmrec_w.js): its messages, keyframes, holds
  if (fmvWait) { if (!fmvWait.sent) { fmvWait.sent = true; postMessage({type: 'fmv', n: fmvWait.n, frames: fmvWait.frames, file: fmvWait.file || null, fps: fmvWait.fps || 15, cd: fmvWait.cd}); if (spu && spu.log) audioPort.postMessage({hold: true}); } setTimeout(loop, 50); return; }
  if (cardWait !== null) {                                       // a loading line on screen (loadTextHook): hold for its VSyncs
    if (performance.now() < cardWait) {
      if (!cardMuted && cardMute && performance.now() > cardMute && spu && spu.log && audioPort) { cardMuted = true; audioPort.postMessage({hold: true}); }
      setTimeout(loop, 16); return;
    }
    cardWait = null; cardVb += cardN; cardN = 0; next = performance.now(); spu && (spu.wall0 = null); if (cardMuted) mirrorSync = true; cardMute = 0; cardMuted = false;
  }
  if (userPause) { setTimeout(loop, 16); return; }               // the page's pause key (gamevm.js gvmPause)
  if (menuPause) { setTimeout(loop, 16); menuPause.ms = performance.now() - menuPause.t; return; }   // the settings menu is open (settings.js, BUGS 41)
  if (menuPause === false) { menuPause = null; next = performance.now(); if (vm && vm.rtVb) vm.nextVbT = next + 1000 / 59.94; spu && (spu.wall0 = null); mirrorSync = true; }   // resumed: clocks restart from now
  // The sound plays on through a short hold: the mirror keeps rendering the voices it has (notes ring on, as on hardware
  // when the CPU stalls) and re-anchors on the next batch (worklet 'late'). Muting it at once cut the music for the
  // whole hold, ~240 ms at the coast cut 6/0i -> 6/0 (user 2026-11-02: "It stops for a second when the map changes").
  // Only a hold over HOLD_MUTE ms (a fresh page compiling the room, up to 2.1 s) mutes, so no chord hangs for seconds,
  // and then the mirror restarts from a snapshot as before.
  if (roomHold) {                                                // the page loads the room the game is in (roomKey): hold
    const hms = performance.now() - roomHold.t;
    if (!roomHold.muted && hms > HOLD_MUTE && spu && spu.log && audioPort) { roomHold.muted = true; audioPort.postMessage({hold: true}); }
    if (roomHold.rk !== roomAck && hms < 20000) { setTimeout(loop, 16); return; }
    holdMs += hms; next = performance.now(); spu && (spu.wall0 = null); if (roomHold.muted) mirrorSync = true; roomHold = null;
    // the real-time VBlank restarts from now too (as after the settings menu): it caught up on up to 200 ms of the hold
    // in the next pass, so the game counted ~10 VBlanks for a 2-VBlank pass (6/0 coast after the page's load: vb 2063 -> 2073)
    if (vm && vm.rtVb) vm.nextVbT = next + 1000 / 59.94;
  }
  const t0 = performance.now();
  try {
    if (route.length && dv.getInt16(0xB403C, true) === 0 && scriptsIdle()) { const h = route.shift(); if (Array.isArray(h)) warpRoom(h); else door(h); }   // an array: a door record to replay (warpRoom)
    // a page warp / door message (below), only right after a pass of the play loop (playHit: the previous pass). BUGS 37: a door
    // committed while the game was at the title (the demo save 2 ends 35 records in, 1.2 s) sat at state 1, since only the play
    // loop runs the door machine 80090910 (8006D5D0), and fired in whatever demo the title started next.
    else if (warpWait && !route.length && playHit && dv.getInt16(0xB403C, true) === 0 && scriptsIdle()) {
      const w = warpWait; warpWait = null;
      if (w.rec) postMessage({type: 'warped', ok: warpRoom(w.rec), to: w.to}); else door(w.index);
    }
    if (doorSkip) { const st = dv.getInt16(0xB403C, true); if (!(st > 0 && st < 13)) doorSkip = false; }
    warp = route.length > 0 || title === 1 || !!stageSel || doorSkip;          // hops before the last one run unpaced and unshown
    // During the room load (transition states 1-10: out, load, door animation) the picture is the game's own. From 11 (state 9 loaded the room;
    // 11-14 wait for the door sound, fade in) the viewer draws the room at the game's camera: showing the
    // software picture there made every room start pixelated and held it through the entry cutscene.
    // + the death screens: from phase 7 of the player's death (0x800B7F6C == 3, phase 0x800A303C, handler 80083F84) the
    // room is unloaded and the game draws YOU DIED (8007AF68: the rippling, dripping sheet) and the continue screen itself
    { const st = dv.getInt16(0xB403C, true); fx.full = fxForce || (title > 0 && !demoView) || inMenu || (st > 0 && st < 11) || dieShown(); }   // demoView: as play
    NR.pass = NR.on && (!!fpsIn || NR.force) && !fx.full;
    fx.line3d = !!fpsIn && !fx.full;                                              // the page draws stage 5's beams in 3D (laserList)                        // native rendering: this pass's 3D is the page's
    if (!fpsIn && camVry !== null) { if (dv.getInt32(RV_VRY, true) === camVry) dv.setInt32(RV_VRY, 500, true); camVry = null; }   // the game's own view back
    if (title) typewFix();                                                       // the prologue's missing spaces (NOT THE GAME)
    keyOnBed();                                                                  // 12/2's key on the CT bed + its pickup (NOT THE GAME)
    m36Tick();                                                                   // NOT THE GAME: unused music 36 in the 6/0 coast fall (off = returns)
    bwTick();                                                                    // beta content: 0/2 window break-in starts entry 1 (NOT THE GAME)
    thTick();                                                                    // beta content: theatre slideshow (VRAM only)
    b74Tick();                                                                   // beta content: 7/4's room table follows the option outside 7/4
    titleEnTick();                                                               // English title/save texts follow msgEn (gvmtitleen.js)
    vm.pad = fpsIn ? fpsFrame() : pad;
    clockApply();
    // Real-time VBlank (default): on hardware VBlank is wall-clock, 59.94 per second however long a game frame takes, and
    // the sound sequencer is a VBlank callback (every key-on is written inside the VBlank interrupt; I_MASK 0x0D, no
    // timers), so the music keeps its tempo while a slow frame just spans more VBlanks. mipsvm raises it from
    // performance.now() and the game's own VSync wait paces the loop. slowMusic (and warping) keep the VM-cycle VBlank
    // (400000 cycles), where the music slows down with the VM.
    // With the block compiler the VM outruns the hardware, and wall-clock VBlank then lets more game work fit between two
    // VBlanks than a PSX can: play ran 39-51 frames/s instead of its fixed 30 and the ordering-table double buffer
    // looped (measured, 2026-09-29). So the JIT keeps the VM-cycle VBlank, the hardware's own relation between work and
    // VBlanks, and the loop below paces those VBlanks to the wall clock (the music keeps tempo while the VM keeps up).
    // When the VM falls behind real time (a frame over its 33 ms), a VM-cycle VBlank alone slowed the music with it
    // (measured 79% tempo, 2026-09-30). vbWall raises each VBlank at its cycle count or its wall-clock time, whichever
    // comes first: ahead of real time nothing changes, behind it the VBlanks keep 59.94 Hz as on hardware, where a slow
    // frame just spans more of them. The schedule restarts from the pacing below (next = where this pass should start).
    const rt = !slowMusic && !warp && !vm.jit;
    if (rt && !vm.rtVb) vm.nextVbT = performance.now() + 1000 / 59.94;
    vm.rtVb = rt;
    if (!rt && vm.nextVb != null && vm.nextVb < vm.cycles) vm.nextVb = vm.cycles + vm.vblankEvery;
    vm.vbWall = vm.jit && !slowMusic && !warp;
    if (vm.vbWall) vm.nextVbT = next + VBLANK * (vm.nextVb == null ? 1 : Math.max(0, Math.min(1, (vm.nextVb - vm.cycles) / vm.vblankEvery)));
    if (self.RECW) RECW.clock();   // gameplay recorder: a replay's VBlanks at their recorded cycles, checkpoints
    passT0 = t0;
    const vb0 = vm.vblanks, c0 = vm.cycles; vbPass = vb0;
    playHit = false; fxmDraws = new Map(); picMenu = null;
    // A pass is one iteration of main's loop, which counts itself at gp+0xF4 (SLPS 800110B4). A VBlank pending when the
    // pass starts is taken at once, and its handler returns to HEAD: run() stopped there and that interrupt alone was
    // posted as a frame. Measured on the YOU DIED screen (deathshot2.js PASSLOG): 3 of 4 passes were 10093-step handler
    // runs with no scheduler call, so the screen ran at a quarter speed. Run on until the loop has gone round (or a
    // hook halted elsewhere: a movie).
    { const gpc = () => dv.getUint32((vm.r[28] + 0xF4) & 0x1FFFFF, true), c0 = gpc();
      for (let g = 0; g < 16; g++) { vm.run(HEAD, 1e9, true); if (gpc() !== c0 || (vm.pc >>> 0) !== HEAD || fmvWait) break; } }
    // the game leaves play before the request could run: the kernel's program-change request (demo end, title, debug start;
    // set for a pass or two only) or the demo byte 0x80063584 changed since the request (the demo save 2 ending to the title)
    if (warpWait && (dv.getUint8(0x06358C) !== 0 || dv.getUint8(0x063584) !== warpWait.demo)) {
      postMessage({type: 'warped', ok: false, to: warpWait.to || 'door ' + warpWait.index, why: dv.getUint8(0x063584) !== warpWait.demo ? 'the demo ended (the game went to its title)' : 'the game left play (program change ' + dv.getUint8(0x06358C) + ')'});
      warpWait = null;
    }
    if (stageSel && stageSel.pend === 4 && playHit && dv.getInt16(0xB403C, true) === 0) { stageSel = null; adopt = true; }
    if (typeof gsPass === 'function') gsPass();   // play time, progress, memory card swaps / writes (gvmsave_w.js)
    noPlay = playHit ? 0 : noPlay + 1;
    if (title === 1 && !playHit) { title = 2; hush = spu ? spu.kons || 0 : null; }
    // (not while the demo byte 0x80063584 is 3: the title's own attract demo after 30 s idle on PRESS START reached the
    // play loop and was taken over as a new game, the player left facing a wall in the demo's room; measured 2026-10-22,
    // state 0xA at 24 s, 0x12 / demo byte 3 at 54 s. It goes back to the title. The byte is 0 for NEW GAME and 2 for
    // LOAD GAME (TITLE.BIN state 0xE; TEST.BIN never clears a 2), so only 3 is the demo.)
    else if (title === 2 && playHit && dv.getInt16(0xB403C, true) === 0 && dv.getUint8(0x063584) !== 3) { title = 0; adopt = true; demoView = false; }
    // NOT THE GAME (user 2026-10-22, see demoView): the demo is drawn as play from its first play pass, until the demo
    // byte or a program change (record end 5, START 1) says it is over
    if (title === 2 && dv.getUint8(0x063584) === 3 && dv.getUint8(0x06358C) === 0 && (playHit || demoView)) { if (!demoView) { demoView = true; demoBtn = 0; } }
    // NOT THE GAME (user 2026-11-25: "A demo with the projector started, and when I pressed start, a message saying a
    // well-used projector, no film is loaded in it, stayed on screen, even in the main menu"): the idle attract demo's save
    // stands mid-message in the Movie Theater; ended by START (program change 1) or its record end (5), the message's
    // show word 0x800B7B84 stayed set under TITLE.BIN, which never touches it, and the box drew over the title. Cleared as
    // the demo ends, as titleBootHook does for the power-on run.
    else if (demoView) { demoView = false; demoBtn = 0; dv.setUint32(0xB7B84, 0, true); }
    // The power-on cards keep the drive's own rate (user 2026-11-24: "the violence card runs shorter ... matching the
    // duckstation or the game code"). TITLE.BIN mode 0 (0x8007FB40), states 0 and 2-6 (0x8007FAF4): the warning holds
    // 61 frames (title_state_warning_hold) but loads TITTIM.BIN part 1 on its 3rd frame, a blocking read the real drive
    // stretches; the headphones card is a plain 301 frames (title_state_pre_menu_wait). With fastCd's 8x data reads
    // the hold took 1140 ms against DuckStation's 1767 ms (VBlank 1757 -> 1863); at the drive's rate 1728 ms. The
    // option's own speed comes back from state 9 (the title) on.
    if (cd && cd.fastUser > 1) { const st = dv.getInt32(0x7FAF4, true); cd.fast = title && dv.getInt32(0x7FB40, true) === 0 && st !== 1 && st <= 6 ? 1 : cd.fastUser; }
    // NOT THE GAME (user 2026-11-24: "keep them both each for 3 seconds"): both warning cards are shown in full for
    // CARD_HOLD_MS, timed from the start of their state: the violence card's hold (state 4, the game's 61 frames + the
    // TITTIM load, ~1.7 s) and the headphones card's (state 6, the game's 301 frames, ~5 s). The cross-fade between them
    // (state 5, 32 frames) is the game's. The hold counter 0x8008040C is kept under the state's limit (0x3D / 0x12D)
    // until then and set one short of it after (0 = the game's own timing for both).
    { const st = dv.getInt32(0x7FAF4, true);
      if (title && dv.getInt32(0x7FB40, true) === 0 && (st === 4 || st === 6) && CARD_HOLD_MS > 0) {
        const now = performance.now(); if (!cardT || cardS !== st) { cardT = now; cardS = st; }
        const lim = st === 4 ? 0x3D : 0x12D, c = dv.getInt32(0x8040C, true);
        if (now - cardT < CARD_HOLD_MS) { if (c >= lim - 1) dv.setInt32(0x8040C, lim - 2, true); }
        else if (c < lim - 1) dv.setInt32(0x8040C, lim - 1, true);
      } else { cardT = 0; cardS = 0; } }
    inMenu = menuNow();
    cheatApply();
    if (stepQ) {                                                                 // strafe footstep (strafeStep, NOT THE GAME)
      const sp = dv.getInt32(0xB4058, true); dv.setInt32(0xB4058, stepQ, true);
      try { gameCall(0x800853EC, []); } catch (e) { crashPost(e, 'step'); postMessage({type: 'error', message: 'step: ' + e.message}); }
      dv.setInt32(0xB4058, sp, true); stepQ = 0;
    }
    while (gseQ.length) { const q = gseQ.shift(); try { gameCall(0x80080EEC, q); } catch (e) { postMessage({type: 'error', message: 'gse: ' + e.message}); } }
    dcCamPass = dcCam; dcCam = null;
    if (fx) { if (fx.lists && !fx.got) fx.list = []; fx.lists = 0; fx.got = false; }   // drew, but no effect packets: nothing
    spent = Math.max(1, Math.min(4, vm.vblanks - vb0));          // VBlanks this pass waited for: 2 in play, 1 in a door animation
    frames++;
    ms = ms ? ms * 0.9 + (performance.now() - t0) * 0.1 : performance.now() - t0;
    // NOT A FRAME (user 2026-11-30, B/19B: "a full brightness frame with Answer me! pops for a second before in engine
    // cutscene fades in"): a pass the movie hook (80014948) halted mid-frame never reached its DrawOTag, so it has no fade
    // box (fills []) and the real display never shows it: the game resumes that same pass after the movie. Not posted; the
    // page keeps the last whole frame until the resumed pass posts with its fills.
    if (cardWait === null && !fmvWait && (!warp || frames % 30 === 0)) {        // not under a loading line
      const pms = performance.now() - t0, s = snapshot();
      s.msg.pms = Math.round(pms); s.msg.hw = Math.round(holdMs); holdMs = 0;
      if (RC.log.length) s.msg.rc = RC.log.splice(0);
      if (GORE.log.length) s.msg.gore = GORE.log.splice(0);   // BUGS 31 events (fall / dies / bite), for the page's console
      postMessage(s.msg, s.bufs);
      if (fpsIn && !warp && (!title || demoView) && !stageSel && !inMenu && !dieShown() && (s.msg.trans === 0 || s.msg.trans >= 13) && s.msg.rk !== roomAck) {
        roomHold = {rk: s.msg.rk, t: performance.now(), muted: false};   // muted after HOLD_MUTE ms (loop)
      }
    }
    audioOut();
  } catch (e) { on = false; crashPost(e); postMessage({type: 'error', message: e.message}); return; }
  const vbC = cardVb; cardVb = 0;                               // a loading line's VBlanks, already waited (cardWait)
  if (warp || (self.RECW && RECW.fast)) { next = performance.now(); warpTick.port2.postMessage(0); return; }   // RECW.fast: a replay seeking   // unclamped (setTimeout(0) nests to 4 ms)
  if (vm.rtVb) { next = performance.now(); setTimeout(loop, 0); return; }   // paced by the game's VSync on real-time VBlanks
  if (vm.vbWall) {                                              // the VBlank schedule is the clock: a pass behind it starts at once
    next += Math.max(0, vm.vblanks - vbPass - vbC) * VBLANK;
    if (next < performance.now() - 200) next = performance.now();   // a stall (a load, a hidden tab): restart the clock
  } else next = Math.max(performance.now(), next + spent * VBLANK);
  setTimeout(loop, Math.max(0, next - performance.now()));
}
// Cheats (cheats.js, the viewer's menu; not the game; from the re-demo fork, 2026-10-05): written into the game's own RAM after a pass, as the game itself
// keeps these values (redb, retail TEST.BIN):
//   0x800A8974 s16 player HP (player_hp: 200 at the three init sites, apply_player_damage 8008580C reads lh)
//   0x800A8970 pointer to the equipped weapon's inventory slot: +0 u16 item id (0..8 = the guns), +2 s16 magazine,
//              +4 s16 ammo item id, +6 s16 reserve (-1 = unlimited); 80095E9C reloads when the magazine is 0
//   0x800A1170 + id * 8 s16 magazine size (17 15 15 8 8 6 6 1 1); 0x800A116C + id * 8 the slot's +4 word
//   0x800AFB10 + slot * 8 the 64 inventory slots (empty id 0x1E), 0x800A8B90 u8[64] the shown order -> slot,
//   0x800A8BD0 s16 the count. A weapon pickup (80087784, item flag 0x10) fills slot order[count] with the id, the
//   full magazine and that +4 word, then count + 1; the game's item menu equips it.
//   Weapon switch (cheats.js, kept in the page): the chosen gun goes in as above and is equipped: 0x800A8970 = its slot
//   and 8008EAC8 (the main loop's per-room load of the gun's data, 80011F44(1, id + 1, ..)) run here through the VM.
//   Done once per choice and again when a load or a new game took the gun out of the items. (0x800AFFC0 bit 0 is NOT a
//   weapon change: 800964E8 takes it as a shot - the gun sound 8008EB0C and one bullet off the HUD list 0x800C0630.)
//   The HUD's gun picture is loaded as the menu's equip leaves it (cheatHudGun below).
let gseQ = [];   // page-asked one-shot sounds (gse), keyed between frames by gameCall
let cheat = {hp: false, ammo: false, gun: -1, all: false}, cheatGive = [], cheatEquip = false, cheatRes = new Map();
// The headset's hand reload (NOT THE GAME; xr.js xrReload, user 2026-11-25 "implement the reloading mechanic, like putting
// in the mags, sliding the slide"): with vrRl.gate on, the game's own reload 80095E9C (called by the reload driver
// 80095C24 every pass while the magazine +2 is 0 and 0x800AFFC0 bit 3 is clear: magazine size from the reserve +6, or
// from the gun's ammo item in the list; -1 = unlimited) is held back - returns 0 as for "not empty" - until the page
// sends go (the hands finished the reload). Then it runs once, with its own HUD and timing. tac: the magazine was not
// empty: its rounds go back to the reserve (+6, when not unlimited) and +2 is zeroed first, so the game's reload fills a
// full magazine and no round is lost (HL2VR keeps an ejected magazine's rounds).
let vrRl = {gate: false, go: 0, tac: false, n: 0};
// Analog walk (NOT THE GAME; user 2026-11-29: "left stick sensitivity so that slight press is slow movement, moderate is
// walking and full tilt is running"). The game's own walk: 80078CB4 calls vec_from_rot 8006FE90(&0x800A89F4, rot,
// speed 0x800B4058: -0x50 walk, -0x96 run, 0x3C back) for the player's step. With the page's fpsIn.ana in (0, 1) (the
// left stick's speed, keymap.js) that call's speed is scaled; every other caller (stairs, knock-backs, enemies) is not.
const ANA_FN = 0x80078CB4, ANA_END = 0x8007914C;
function anaHook() {
  const prev = vm.hooks.get(0x8006FE90);
  vm.hooks.set(0x8006FE90, v => {
    if (prev) { const q = prev(v); if (q !== true) return q; }
    const k = fpsIn && fpsIn.ana;
    if (k > 0 && k < 1 && (v.r[4] >>> 0) === 0x800A89F4) {
      const ra = v.r[31] >>> 0;
      if (ra >= ANA_FN && ra < ANA_END) v.r[6] = Math.round((v.r[6] << 16 >> 16) * k) | 0;
    }
    return true;
  });
}
function vrRlHook() {
  const prev = vm.hooks.get(0x80095E9C);
  vm.hooks.set(0x80095E9C, v => {
    if (prev) { const q = prev(v); if (q !== true) return q; }
    if (!vrRl.gate) return true;
    const w = dv.getUint32(0xA8970, true) & 0x1FFFFF;
    if (vrRl.go && w && vrRl.tac) {
      const mag = dv.getInt16(w + 2, true), res = dv.getInt16(w + 6, true);
      if (mag > 0) { if (res >= 0) dv.setInt16(w + 6, Math.min(0x7FFF, res + mag), true); dv.setInt16(w + 2, 0, true); vrRlHudFree(); }
      vrRl.tac = false;
    }
    if (!w || dv.getInt16(w + 2, true) !== 0) return true;          // not empty: the game's own early return
    if (vrRl.go) { vrRl.go = 0; vrRl.n++; return true; }
    v.r[2] = 0; return false;
  });
}
// The BULLET panel's rounds for a magazine emptied without shots (the tac reload above). The game's reload 80095E9C
// sets the shown count 0x800C0632 = 0 and its loaders (800977CC etc.) write new sprite ids over the list 0x800C0634
// (17 s16, -1 = none) without freeing: in the game the list is already empty then, every shot removes its round
// (800973A8). Zeroing +2 with rounds still shown leaked one row of the 180-slot HUD sprite pool 0x800BD648 (0x44 each)
// per reload (measured 2026-11-30: 25 -> 42 -> 59 live after two HgA reloads; full pool = no rounds drawn, the user's
// "a bug?" screenshot). Freed here as the game's own 80096480 does (pool +0x1C = 1, entry = -1), counts to 0.
function vrRlHudFree() {
  for (let i = 0; i < 17; i++) {
    const id = dv.getInt16(0xC0634 + i * 2, true);
    if (id >= 0 && id < 0xB4) dv.setUint16(0xBD648 + id * 0x44 + 0x1C, 1, true);
    dv.setInt16(0xC0634 + i * 2, -1, true);
  }
  dv.setInt16(0xC0630, 0, true); dv.setInt16(0xC0632, 0, true);
}
// [gun id, magazine, magazine size, reserve, 0x800AFFC0, reloads let through] for the page (frame msg ammo)
function vrRlAmmo() {
  const w = dv.getUint32(0xA8970, true) & 0x1FFFFF; if (!w) return null;
  const id = dv.getUint16(w, true);
  return [id, dv.getInt16(w + 2, true), id <= 8 ? dv.getInt16(0xA1170 + id * 8, true) : 0, dv.getInt16(w + 6, true), dv.getUint16(0xAFFC0, true), vrRl.n];
}
// A game function run to its return on the live machine, registers kept. The return address is 0x80000000, not
// SND_RET: 0x80000080 is the exception vector, so an interrupt during a CD wait "returned" the call half way (the gun
// load 8008EAC8 stopped there and the ammo picture never changed). Arguments past 4 go on the stack at sp + 0x10.
// The first CD read of a run can take ~66M steps (the drive seeks from where the save left it).
const CALL_RET = 0x80000000;
function gameCall(fn, args) {
  const r = vm.r, keep = r.slice(), pc = vm.pc, hi = vm.hi, lo = vm.lo, dl = vm.delay;
  args = args || [];
  r[29] = (r[29] - 0x400) | 0;
  args.forEach((x, i) => { if (i < 4) r[4 + i] = x | 0; else dv.setUint32((r[29] + i * 4) & 0x1FFFFC, x >>> 0, true); });
  r[31] = CALL_RET | 0; vm.pc = fn >>> 0; vm.delay = null;
  try { vm.run(CALL_RET, 2e8); } finally { r.set(keep); vm.pc = pc; vm.hi = hi; vm.lo = lo; vm.delay = dl; }
}
// The HUD's gun picture, as the item menu's equip 800C44E4 sets it (80095288(id, 0x44): two MoveImages of the menu's
// own copy). Out of the menu that copy is not in VRAM (room textures are there), so the picture comes from where the
// HUD init 800950E0 / 800951D4 takes it: CONPAU.BIN entry 13 (an LZ pack of the item TIMs) read with 800115A8 into
// 0x800C0AC0, picture `id` unpacked by 8001778C to 0x800CB000, then LoadImage 80035DB4 straight into the HUD rects of
// table entry 0x44 (0x800A6300 + 0x44 * 0x14: picture (544,384,20,32) - the table's width 80 / 4 - and CLUT
// (432,494,16,1)), DrawSync. Measured (node, slot 0, the Magnum): the HUD picture, its CLUT, the ammo picture and its
// CLUT equal the pad-driven menu equip's VRAM; nothing else in VRAM changes. Buffers: what the menu overwrites in play.
function cheatHudGun(id) {
  const PACK = 0x800C0AC0, TIM = 0x800CB000, RA = 0x800CB800, P = PACK & 0x1FFFFF;
  gameCall(0x800115A8, [0x8006D0DC, 0x80058CCC, 0x800A1418, 13, PACK]);         // "\CD\CONPAU.BIN" entry 13
  gameCall(0x8001778C, [PACK + dv.getInt32(P + 4 + id * 4, true), TIM]);
  const T = TIM & 0x1FFFFF, pb = T + 8 + dv.getUint32(T + 8, true), R = RA & 0x1FFFFF, e = 0xA6300 + 0x44 * 0x14;
  dv.setUint32(R, dv.getUint32(e, true), true); dv.setInt16(R + 4, dv.getInt16(e + 4, true) >> 2, true); dv.setInt16(R + 6, dv.getInt16(e + 6, true), true);
  for (let k = 0; k < 8; k++) ram[R + 8 + k] = ram[e + 8 + k];
  gameCall(0x80035DB4, [RA, (0x80000000 | (pb + 12)) >>> 0]);                   // LoadImage: the picture
  gameCall(0x80035DB4, [RA + 8, (0x80000000 | (T + 20)) >>> 0]);                // and its CLUT
  gameCall(0x80035B08, [0]);                                                     // DrawSync(0)
  dv.setUint16(0xAFFC0, dv.getUint16(0xAFFC0, true) & 0xFFF7, true);           // the menu's fire-held latches
  dv.setUint16(0x6354C, dv.getUint16(0x6354C, true) & 0x7FFF, true);
}
function cheatInv() {
  const n = Math.max(0, Math.min(64, dv.getInt16(0xA8BD0, true))), out = [];
  for (let i = 0; i < n; i++) { const sl = ram[0xA8B90 + i] & 63; out.push(dv.getUint16(0xAFB10 + sl * 8, true)); }
  const w = dv.getUint32(0xA8970, true) & 0x1FFFFF;
  return Object.assign({inv: out, eq: w ? dv.getUint16(w, true) : -1}, cheatHeld());
}
// Every other item (cheats.js sections, user 2026-10-21 "cheat menu with all items and weapons, each having their own
// section"): stored as the pickup 80087784 stage 2 stores it, by the item table's flags (0x800A116C + id * 8, +6):
//   bit 0 recovery (20..29): a new entry in 0x800B40B0 (count +80, slots 0x800AF890: item, 0, 0)
//   bit 4 weapon: cheatGive above
//   bit 5 ammo (10..16): the amount (+0 short; the word doubled when 0x80063588 == 1) added to an entry of that item,
//     clamped 0..255 (a negative count stays); 13..15 else into a Grenade Launcher slot loaded with that round (+4),
//     its +6 reserve (with +2 == 0 one goes into +2); else a new weapon-list entry (item, the amount, 0)
//   bit 3 file (64..76): no list; the pickup opens the reader. cheatDoc enters 80087784's own file branch (0x80087F08:
//     s0 = flags, s1 = item, its 0x30 frame) from the play loop head with the return at 0x8006D3D8 (its lui t0 is the
//     only register the head reads), so the game's own load (STAGPROG entry 20), reader 80073CE8 and stage 2 room 14
//     reload run, and the loop goes on as after a pickup.
//   else key items (32..55): a new entry in 0x800B4EF8 (count +80, slots 0x800AFD10: item, 0, bit 2 ? the table's word : 0);
//     one that is already held is not given twice.
// Each is followed by 0x800AFFC0 bit 3 cleared (800874E0 after every pickup) and the pickup sound 80080EEC(0, 3, 127, 127).
let cheatItems = [], cheatDoc = -1;
function cheatItem(id) {
  const row = 0xA116C + id * 8, fl = ram[row + 6], amt = () => dv.getInt32(0x63588, true) === 1 ? dv.getInt32(row, true) << 1 : dv.getUint16(row, true);
  const list = (L, base) => { const n = dv.getInt16(L + 80, true), out = []; for (let i = 0; i < n; i++) out.push(base + (ram[L + i] << 3)); return out; };
  const add = (L, base, cnt, max) => { const n = dv.getInt16(L + cnt, true); if (n >= max) return 0; dv.setInt16(L + cnt, n + 1, true); return base + (ram[L + n] << 3); };
  const clamp = a => { const v = dv.getInt16(a, true); if (v < 0) dv.setInt16(a, 0, true); else if (v > 255) dv.setInt16(a, 255, true); };
  if (fl & 8) return false;
  if (fl & 1) { const a = add(0xB40B0, 0xAF890, 80, 80); if (!a) return false; dv.setInt16(a, id, true); dv.setInt16(a + 2, 0, true); dv.setUint32(a + 4, 0, true); }
  else if (fl & 32) {
    const W = 0xA8B90, n = dv.getInt16(W + 64, true); let done = false;
    for (let i = 0; i < n && !done; i++) { const a = 0xAFB10 + (ram[W + i] << 3); if (dv.getInt16(a, true) !== id) continue;
      done = true; if (dv.getInt16(a + 2, true) >= 0) { dv.setInt16(a + 2, dv.getUint16(a + 2, true) + amt(), true); clamp(a + 2); } }
    if (!done && id >= 13 && id <= 15) for (let i = 0; i < n && !done; i++) { const a = 0xAFB10 + (ram[W + i] << 3);
      if (dv.getInt16(a, true) !== 8 || dv.getInt16(a + 4, true) !== id) continue;
      done = true; if (dv.getInt16(a + 6, true) >= 0) { dv.setInt16(a + 6, dv.getUint16(a + 6, true) + amt(), true);
        if (dv.getInt16(a + 2, true) === 0) { dv.setInt16(a + 2, 1, true); dv.setInt16(a + 6, dv.getUint16(a + 6, true) - 1, true); } clamp(a + 6); } }
    if (!done) { const a = add(W, 0xAFB10, 64, 64); if (!a) return false; dv.setInt16(a, id, true); dv.setInt16(a + 2, amt(), true); dv.setUint32(a + 4, 0, true); }
  } else if (fl & 6) {
    if (list(0xB4EF8, 0xAFD10).some(a => dv.getInt16(a, true) === id)) return false;
    const a = add(0xB4EF8, 0xAFD10, 80, 80); if (!a) return false;
    dv.setInt16(a, id, true); dv.setInt16(a + 2, 0, true); dv.setUint32(a + 4, fl & 4 ? dv.getUint32(row, true) : 0, true);
  } else return false;
  dv.setUint16(0xAFFC0, dv.getUint16(0xAFFC0, true) & 0xFFF7, true);
  return true;
}
// the held items of the menu's sections: weapons list ids (+ count), recovery ids, key ids
function cheatHeld() {
  const L = (Lst, base, cnt) => { const n = Math.max(0, Math.min(80, dv.getInt16(Lst + cnt, true))), o = [];
    for (let i = 0; i < n; i++) { const a = base + (ram[Lst + i] << 3); o.push([dv.getInt16(a, true), dv.getInt16(a + 2, true), dv.getInt16(a + 6, true), dv.getInt16(a + 4, true)]); } return o; };
  return {wl: L(0xA8B90, 0xAFB10, 64), rec: L(0xB40B0, 0xAF890, 80).map(e => e[0]), key: L(0xB4EF8, 0xAFD10, 80).map(e => e[0])};
}
const cheatInPlay = () => dv.getUint8(0xA8A00) === 1 && dv.getUint8(0x6357C) === 1 && dv.getUint32(0xB4048, true) === 0;
function cheatApply() {
  if (!dv || title || dv.getInt16(0xB403C, true) !== 0) return;
  if (cheatItems.length && !inMenu && cheatInPlay()) {
    const got = [], no = [];
    for (const id of cheatItems.splice(0)) (cheatItem(id) ? got : no).push(id);
    if (got.length) gseQ.push([0, 3, 127, 127]);
    postMessage(Object.assign({type: 'cheatGot', items: got, refused: no}, cheatInv()));
  }
  if (cheat.hp && dv.getInt16(0xA8974, true) > 0) dv.setInt16(0xA8974, 200, true);   // a dead player (0) stays dead
  // Infinite ammo the game's way: the equipped gun's reserve (+6) is held at -1, which the reload 80095E9C takes as
  // unlimited (magazine size in, reserve untouched), so the game's own reload refills the magazine with its animation
  // and time. Topping up the magazine itself skipped every reload (BUGS 34, measured with the game's shot counter
  // 0x80063BD8): the Rocket Launcher (magazine 1: a shot sets 0x8006354C to the reload latch 0x8000, no cooldown) fired
  // every 20 passes, and the Shotgun never paused after 8 shells; held fire without the cheat is the game's cooldown
  // (0x800A43BC[id] passes, Shotgun 20: shots 20-23 passes apart). Each slot's own reserve is put back when it goes off.
  // A gun already out of ammo has 0x800AFFC0 bit 3 set, and the reload driver 80095C24 never calls 80095E9C while it is:
  // cleared with the reserve, as the item pickup 800874E0 clears it after every pickup (measured: an empty Shotgun
  // stayed at 0 with the cheat turned on until then).
  const w = dv.getUint32(0xA8970, true) & 0x1FFFFF;
  if (cheat.ammo && w) {
    const id = dv.getUint16(w, true);
    if (id <= 8 && dv.getInt16(w + 6, true) !== -1) {
      if (!cheatRes.has(w)) cheatRes.set(w, {id, res: dv.getInt16(w + 6, true)});
      dv.setInt16(w + 6, -1, true); dv.setUint16(0xAFFC0, dv.getUint16(0xAFFC0, true) & 0xFFF7, true);
    }
  } else if (!cheat.ammo && cheatRes.size) {
    for (const [s, o] of cheatRes) if (dv.getUint16(s, true) === o.id && dv.getInt16(s + 6, true) === -1) dv.setInt16(s + 6, o.res, true);
    cheatRes.clear();
  }
  // the weapon switch: a chosen gun missing from the items is given again (and the chosen one equipped). Checked on
  // every pass in play, not on a room change: the item rebuild (800723E8 from the list at 0x80063D78, a continue / load
  // / new game) can run in the same room or a pass after the room number changed, and the gun stayed out until it was
  // picked again in the menu (BUGS 36). In play = 0x800A8A00 and 0x8006357C both 1: not in a cutscene, a door or a pickup.
  if ((cheat.gun >= 0 || cheat.all) && !inMenu && dv.getUint8(0xA8A00) === 1 && dv.getUint8(0x6357C) === 1) {
    const have = cheatInv().inv;
    for (const id of (cheat.all ? [0, 1, 2, 3, 4, 5, 6, 7, 8] : [cheat.gun]))
      if (!have.includes(id) && !cheatGive.includes(id)) { cheatGive.push(id); if (id === cheat.gun) cheatEquip = true; }
  }
  if (cheatGive.length && !inMenu) {
    const got = [];
    for (const id of cheatGive.splice(0)) {
      const have = cheatInv().inv, n = have.length;
      if (id > 8 || have.includes(id) || n >= 64) continue;
      const sl = ram[0xA8B90 + n] & 63, b = 0xAFB10 + sl * 8;
      dv.setUint16(b, id, true); dv.setInt16(b + 2, dv.getInt16(0xA1170 + id * 8, true), true);
      dv.setUint32(b + 4, dv.getUint32(0xA116C + id * 8, true), true);
      dv.setInt16(0xA8BD0, n + 1, true); got.push(id);
    }
    postMessage(Object.assign({type: 'cheatGot', got}, cheatInv()));
  }
  if (cheatEquip && !inMenu && cheat.gun >= 0 && dv.getUint32(0x08EAC8, true) === 0x27BDFFE8) {   // 8008EAC8: addiu sp, -0x18
    cheatEquip = false;
    const n = Math.max(0, Math.min(64, dv.getInt16(0xA8BD0, true)));
    for (let i = 0; i < n; i++) {
      const sl = ram[0xA8B90 + i] & 63, b = 0xAFB10 + sl * 8;
      if (dv.getUint16(b, true) !== cheat.gun) continue;
      if ((dv.getUint32(0xA8970, true) & 0x1FFFFF) !== b) {
        dv.setUint32(0xA8970, (0x80000000 | b) >>> 0, true);
        try { cheatHudGun(cheat.gun); gameCall(0x8008EAC8); } catch (e) { postMessage({type: 'error', message: 'weapon load: ' + e.message}); }
      }
      postMessage(Object.assign({type: 'cheatGot', got: []}, cheatInv()));
      break;
    }
  }
}
// This frame's sound, 44100 Hz stereo (dropped while warping). Also sent from inside a long pass (vm.onVb, on a
// wall-clock VBlank): a 280 ms frame emptied the 150 ms output queue before any of its sound was posted.
function audioOut() {
  if (spu.log) { mirrorOut(); return; }
  if (vm && vm.recDet) {                                         // gameplay recorder: no wall-clock padding (it is SPU state)
    spu.sync(); if (hush !== null && (spu.kons || 0) !== hush) hush = null;
    const pcm = spu.take();
    if (pcm && !warp && hush === null) { if (audioPort) { aud.sent += pcm.length >> 1; audioPort.postMessage(pcm, [pcm.buffer]); } else postMessage({type: 'pcm', pcm}, [pcm.buffer]); }
    return;
  }
  {
    spu.sync();
    // The VM runs a little under real time (a frame costs ~32 ms of a 33 ms budget, plus posting): the SPU keeps playing
    // its own state past the VM's clock so the output never starves, exactly what it does on hardware between two
    // register writes; the VM's later syncs render nothing until its clock has caught up. Only the sequencer's writes
    // land later, as every game-frame event does in this mode. A stall over 0.5 s (a load, a hidden tab) is not
    // padded: the wall clock restarts.
    const now = performance.now(), wall = spu.wall0 == null ? null : (now - spu.wall0) * 44.1;
    if (audioPort && aud.t && !warp) {
      // The audio output is the clock: it reports its queue, and the SPU plays on past the VM's clock to hold 150 ms
      // queued (the VM's VBlanks run ~1.5% under 59.94 Hz, and a wall-clock target drifted from what the output had
      // really buffered after it dropped an overfull start: it ran dry every few seconds)
      const est = aud.q + aud.sent - (now - aud.t) * 44.1;
      if (est < 6615) spu.render(Math.ceil(6615 - est));
    } else if (wall == null || warp || wall - spu.pos > 22050) { spu.wall0 = now - spu.pos / 44.1; spu.resets = (spu.resets || 0) + 1; }
    else if (wall + 8820 > spu.pos) { const k = Math.ceil(wall + 8820 - spu.pos); spu.padN = (spu.padN || 0) + k; spu.render(k); }   // 200 ms ahead: worker hitches (disc reads, JIT compiles, GC) reach 100 ms
    if (hush !== null && (spu.kons || 0) !== hush) hush = null;
    const pcm = spu.take();
    if (pcm && !warp && hush === null) { if (audioPort) { aud.sent += pcm.length >> 1; audioPort.postMessage(pcm, [pcm.buffer]); } else postMessage({type: 'pcm', pcm}, [pcm.buffer]); }
  }
}

onmessage = async e => {
  const m = e.data;
  if (typeof m.type === 'string' && m.type.startsWith('gs') && typeof gsMsg === 'function' && gsMsg(m)) return;   // gvmsave_w.js
  if (m.type === 'start') { lkSteps = m.lkSteps !== false; cvVapour = m.cvVapour !== false; propSide = !!m.propSide; docEN = m.docEN !== false; readExit = m.readExit !== false; rxSe = 0; docSrc = ['eu', 'hd'].includes(m.docSrc) ? m.docSrc : 'en'; try { await start(m); } catch (err) { crashPost(err, 'start'); postMessage({type: 'error', message: err.message}); } }
  else if (m.type === 'snd') { if (m.cmd === 'boot') { try { await sndBoot(m); } catch (err) { postMessage({type: 'error', message: err.message}); } } else if (m.cmd === 'banks') { if (dv) postMessage({type: 'sndBanks', banks: sndBanks(), seqs: sndSeqs()}); } else if (snd) sndMsg(m); }
  else if (m.type === 'input') { if (m.fps && fpsIn) fpsIn = m.fps; if (m.pad !== undefined) pad = m.pad; }
  else if (m.type === 'stop') on = false;
  else if (m.type === 'userPause') { if (m.on) userPause = true; else if (userPause) { userPause = false; if (!menuPause) menuPause = false; } }   // off: resync the clocks as menuPause does
  else if (m.type === 'menuPause') menuPause = m.on ? (menuPause || {t: performance.now()}) : (menuPause ? false : null);
  else if (m.type === 'saveState') { try { const r = await gstSave(); postMessage({type: 'state', id: m.id, buf: r.buf, info: r.info}, [r.buf]); } catch (err) { postMessage({type: 'state', id: m.id, err: err.message}); } }   // F6 (savemenu.js)
  else if (m.type === 'fmvDone') { fmvWait = null; next = performance.now(); spu && (spu.wall0 = null); mirrorSync = true; }
  else if (m.type === 'hq' && spu) spu.setting(0, !!m.on);
  else if (m.type === 'mix' && spu) spu.setting(1, !!m.on);
  else if (m.type === 'door3d') door3d = !!m.on;
  else if (m.type === 'vrReload') { if (m.gate !== undefined) vrRl.gate = !!m.gate; if (m.go) { vrRl.go = 1; vrRl.tac = !!m.tac; } }   // xr.js xrReload
  else if (m.type === 'xaLevel') { xaLevelOn = !!m.on; if (cd && cd.xa) cd.xa.level = xaLevelOn; }   // sound.js: voice levels on / off
  else if (m.type === 'audioPort') { audioPort = m.port; audioPort.onmessage = e => { aud.q = e.data; aud.t = performance.now(); aud.sent = 0; }; mirrorOn(); }
  else if (m.type === 'slowMusic') slowMusic = !!m.on;
  else if (m.type === 'diePace') diePace = !!m.on;
  else if (m.type === 'zFeet') zFeet = !!m.on;   // NOT THE GAME: zombie twist keeps the feet planted
  else if (m.type === 'readOver') readOver = !!m.on;
  else if (m.type === 'readHide') readHide = !!m.on;
  else if (m.type === 'msgLang') msgEn = m.lang !== 'jp';
  else if (m.type === 'hp3d') hp3d = !!m.on;
  else if (m.type === 'titlePar') { titlePar = !!m.on; tparKey = ''; }
  else if (m.type === 'menuHD') menuHD = !!m.on;
  else if (m.type === 'menuWide') menuWide = !!m.on;
  else if (m.type === 'hudSplit') hudSplit = !!m.on;
  else if (m.type === 'mapHD') mapHD = !!m.on;
  else if (m.type === 'propSide') propSide = !!m.on;
  else if (m.type === 'xaFull') xaFull = !!m.on;
  else if (m.type === 'fastCd') { if (cd) cd.fast = cd.fastUser = m.on ? (m.n || 8) : 1; }
  else if (m.type === 'betaKeyHint') { KH.on = !!m.on; if (KH.on && vm) khHooks(); }   // beta content: 0/4 Chapel Key hint
  else if (m.type === 'betaAlarm') { AL.on = !!m.on; if (AL.on && vm) alHooks(); }   // beta content: 0/2 alarm
  else if (m.type === 'm36Fall') M36.on = !!m.on;   // NOT THE GAME: unused music 36 in the coast fall
  else if (m.type === 'betaLicker') { LK.on = !!m.on; if (LK.on && vm) lkHooks(); }   // beta content: 7/2 Licker
  else if (m.type === 'betaCode') bcMsg(m.key, m.on);   // beta content: beta stage code (next load of that stage)
  else if (m.type === 'betaTheater') { TH.on = !!m.on; TH.k = -1; if (!TH.on && TH.act) { thRestore(); TH.act = false; } }   // beta content: theatre slideshow
  else if (m.type === 'betaDocs') { if (!!m.on !== docBeta) { docBeta = !!m.on; docMap = null; } }   // beta content: beta documents (next time the reader opens)
  else if (m.type === 'betaVT') { if (m.on) { VT.on[m.key] = true; vtHooks(); } else delete VT.on[m.key]; }   // beta content: beta files by table (next load)
  else if (m.type === 'betaLayout') { BL.on = !!m.on; if (BL.on && vm) blHooks(); }   // beta content: beta enemy layouts (next room load)
  else if (m.type === 'beta74') B74.on = !!m.on;   // beta content: the demo's crash site 7/4 (next 7/4 load)
  else if (m.type === 'betaWin02') { BW.on = !!m.on; if (BW.on && vm) bwHooks(); }   // beta content: 0/2 window break-in (next 0/2 load)
  else if (m.type === 'nativeRender') { NR.force = !!m.force; nrHooks(!!m.on); if (m.get) postMessage({type: 'nativeRender', on: NR.on, n: NR.n.slice()}); }   // the native rendering option
  else if (m.type === 'zjaw') { if (vm && spu) { ZJ.on = !!m.on; spu.vlev = ZJ.on ? new Float64Array(24) : null; spu.vlevN = 0; ZJ.own.fill(0); } }   // zjaw.js option
  else if (m.type === 'zjLog') { if (m.get) { postMessage({type: 'zjLog', log: ZJ.log || []}); } ZJ.log = m.on ? [] : m.get ? ZJ.log && [] : null; }   // debug
  else if (m.type === 'otsMv') self.OTS_MV = m.v || null;
  else if (m.type === 'otsGore') { if (m.cfg) Object.assign(GORE.cfg, m.cfg); postMessage({type: 'otsGore', cfg: GORE.cfg, err: GORE.err, hw: [...GORE.hw].map(([b, s]) => [b.toString(16), s.t, s.hp]), log: GORE.hwLog.slice(-20), kb: GORE.kbLog.slice(-20), dec: GORE.decLog.slice(-20)}); }
  else if (m.type === 're2Crawl') { RC.on = !!m.on; if (!RC.on) RC.act.clear(); }
  else if (m.type === 're2CrawlForce') RC.pend.add(m.b & 0x1FFFFF);   // test: put actor m.b down as if shot in the legs
  else if (m.type === 're2CrawlState') postMessage({type: 're2CrawlState', on: RC.on, ready: RC.ready, err: RC.err || null, leg: [...RC.leg].map(([b, t]) => [b.toString(16), t]), pend: [...RC.pend].map(b => b.toString(16)), act: [...RC.act.values()].map(s => [s.b.toString(16), s.clip, s.f]), hits: RC.hits.slice(-20)});
  else if (m.type === 'readExit') readExit = !!m.on;
  else if (m.type === 'docEN') { if (!!m.on !== docEN) docMap = null; docEN = !!m.on; if (m.src && m.src !== docSrc) { docSrc = ['eu', 'hd'].includes(m.src) ? m.src : 'en'; docMap = null; } }
  else if (m.type === 'cvVapour') { cvVapour = !!m.on; if (self.PORT1E) self.PORT1E.opt.vapour = cvVapour ? 'deflate' : 'game'; }
  else if (m.type === 'lkSteps') { lkSteps = !!m.on; if (self.PORT0D) self.PORT0D.opt.steps = lkSteps ? 'anim' : 'game'; }
  else if (m.type === 'cpu') cpuSet(m.v);
  else if (m.type === 'roomSpeed') { roomSpeed = !!m.on; clockRoom = null; if (vm) clockApply(); }   // the room speed-up option (CLOCK above)
  else if (m.type === 'gse' && vm && gseQ.length < 8) gseQ.push([m.slot | 0, m.id | 0, m.l ?? 0x7F, m.r ?? 0x7F]);   // a one-shot SE in game mode (80080EEC), run between frames (cuthits.js)
  else if (m.type === 'walls') { nav.walls = m.walls || []; spuRoom(nav.walls); }
  else if (m.type === 'roomAck') roomAck = m.rk;
  // both wait while a room script runs (scriptsIdle): a PgUp warp right after arriving in 9/3 (entry script 8, ~340
  // frames) walked the stale script into 9/2's data and faulted at pc 0x68 (8008DA1C jalr through 0x800A32FC)
  // not in play for a second (the title after the demo save 2 ended, a movie): refused now, not held until play comes back
  else if ((m.type === 'door' || m.type === 'warpRoom') && vm && noPlay > 30) postMessage({type: 'warped', ok: false, to: m.to || 'door ' + m.index, why: 'the game is not in play (title screen or a movie)'});
  else if ((m.type === 'door' || m.type === 'warpRoom') && vm && demoView) postMessage({type: 'warped', ok: false, to: m.to || 'door ' + m.index, why: 'the attract demo is playing (it goes back to the title)'});   // NOT THE GAME (demoView, 2026-10-22)
  else if (m.type === 'door' && vm && dv.getInt16(0xB403C, true) === 0) warpWait = {index: m.index, demo: dv.getUint8(0x063584)};
  else if (m.type === 'warpRoom' && vm && !title && dv.getInt16(0xB403C, true) === 0) warpWait = Object.assign({}, m, {demo: dv.getUint8(0x063584)});
  else if (m.type === 'dbgDrop') fxDropLog = m.on ? [] : null;
  else if (m.type === 'trace' && vm) {                                 // debug: log the calls to m.at (a0-a3, ra, sp, 4 words at a0, 96 stack words); get: post and clear
    if (m.get) { postMessage({type: 'trace', log: traceLog}); traceLog = []; }
    else { const prev = vm.hooks.get(m.at); vm.hooks.set(m.at, v => { const d = v.dv, sp = v.r[29] & 0x1FFFFC, a = v.r[4] & 0x1FFFFC;
      traceLog.push({vb: vm.vblanks, r: [4, 5, 6, 7, 31, 29].map(i => (v.r[i] >>> 0).toString(16)), a0: [0, 1, 2, 3].map(k => d.getUint32(a + 4 * k, true).toString(16)),
        stk: Array.from({length: 96}, (_, k) => d.getUint32(sp + 4 * k, true).toString(16))}); if (traceLog.length > 400) traceLog.shift();
      return prev ? prev(v) : true; }); }
  }
  else if (m.type === 'jpFont') jpFontKey = -1;                                                      // the page lost its copy: send the font again
  else if (m.type === 'fxDump') { fxDumpN = m.n || 1; if (m.log && fx) fx.upAll = fx.upAll || []; }                               // debug: see the frame code
  else if (m.type === 'cheat') {
    const g = m.gun === undefined ? cheat.gun : m.gun | 0, all = m.all === undefined ? cheat.all : !!m.all;
    if (g !== cheat.gun || all !== cheat.all || m.equip) { if (g >= 0) cheatEquip = true; }   // a new choice: give (cheatApply, every pass) and equip on the next pass
    cheat = {hp: !!m.hp, ammo: !!m.ammo, gun: g, all}; if (m.foes !== undefined) noFoes = !!m.foes; if (m.give) cheatGive.push(...m.give);
    if (m.items) cheatItems.push(...m.items.filter(i => i > 8 && i < 64)); if (m.doc >= 64 && m.doc <= 76) cheatDoc = m.doc | 0; if (m.ask && dv) postMessage(Object.assign({type: 'cheatGot', got: []}, cheatInv())); }
  else if (m.type === 'poke' && ram) { if (m.w) dv.setUint32(m.a & 0x1FFFFC, m.v >>> 0, true); else ram[m.a & 0x1FFFFF] = m.or ? ram[m.a & 0x1FFFFF] | m.v : m.v; }   // debugging (w: one aligned word; or: set bits, e.g. a story flag)
  else if (m.type === 'fxFull') fxForce = !!m.on;    // debug: show the game's own picture (stray-frame A/B)
  else if (m.type === 'shotfx') shotFxOff = !m.on;   // debugging: off = the game's guess under our camera (the old miss)
  else if (m.type === 'dbg') postMessage({type: 'dbg', wsOk, camOurs, camVry, shotFxLast, shotFxWhy, vry: dv && dv.getInt32(RV_VRY, true)});   // debugging
  else if (m.type === 'jcwhy' && vm) { const W = vm._jcWhy; vm._jcWhy = m.on ? {pc: new Map()} : null; if (W) postMessage({type: 'jcwhy', why: Object.fromEntries(Object.entries(W).filter(([k]) => k !== 'pc')), top: [...W.pc].sort((x, y) => y[1] - x[1]).slice(0, 40)}); }   // debugging: why JIT blocks recompile (mipsvm.js jitBlock)
  else if (m.type === 'konlog' && spu) spu.konLog = m.on ? [] : null;   // debugging: key-ons per frame (frame msg kon)
  else if (m.type === 'konget') postMessage({type: 'kon', a: spu && spu.konLog ? spu.konLog.splice(0) : null});   // debugging: the key-on list without game frames (the sound box)
  else if (m.type === 'trace' && vm) { for (const k of (m.a || [])) { const prev = vm.hooks.get(k); vm.hooks.set(k, v => { if (spu && spu.konLog) spu.konLog.push(-1, k, v.r[31] >>> 0, v.r[4], v.r[5], v.r[6], v.r[7]); return prev ? prev(v) : true; }); } }   // debugging: calls at m.a logged into the key-on list (-1, pc, ra, a0-a3)
  else if (m.type === 'gteops' && vm) { const o = vm.gte.ops; postMessage({type: 'gteops', ops: o ? Array.from(o) : null}); vm.gte.ops = new Float64Array(64); }   // debugging
  else if (m.type === 'keyBed') keyBedOff = !m.on;   // KEYBED: false = the game's place (from the next room load)
  else if (m.type === 'watch') watch = m.a ? {a: m.a, n: m.n || 32, log: []} : null;   // debugging: see snapshot()
  else if (m.type === 'ladPhys') ladPhysMsg(m);   // NOT THE GAME: VR physical ladder climbing (xrclimb.js)
  else if (m.type === 'peek' && ram) postMessage({type: 'peek', a: m.a, bytes: ram.slice(m.a & 0x1FFFFF, (m.a & 0x1FFFFF) + m.n)});   // debugging
  else if (m.type === 'dbgDump') {   // debug logging (dbglog.js): VRAM (and RAM when asked) + the CPU state, now
    const o = Object.assign({type: 'dbgDump', id: m.id}, dbgState()), bufs = [];
    if (fx && fx.vram) { o.vram = fx.vram.slice(); bufs.push(o.vram.buffer); }
    if (m.ram && ram) { o.ram = ram.slice(0); bufs.push(o.ram.buffer); }
    postMessage(o, bufs);
  }
  else if (m.type === 'calls' && vm) {   // debugging: count the calls of m.a (and their ra) until a second 'calls' with the same a reports them
    const W = self.gvmWatch || (self.gvmWatch = {});
    if (W[m.a]) { postMessage({type: 'calls', a: m.a, n: W[m.a].n, ra: [...W[m.a].ra], pc: (vm.pc >>> 0).toString(16), loop: !!on}); if (W[m.a].prev) vm.hooks.set(m.a, W[m.a].prev); else vm.hooks.delete(m.a); delete W[m.a]; }
    else { const w = W[m.a] = {n: 0, ra: new Map(), prev: vm.hooks.get(m.a)}; vm.hooks.set(m.a, v => { w.n++; const k = (v.r[31] >>> 0).toString(16); w.ra.set(k, (w.ra.get(k) || 0) + 1); return w.prev ? w.prev(v) : true; }); }   // chained onto a hook already there
  }
};
// the gameplay recorder (gvmrec_w.js): last, it wraps onmessage and postMessage
importScripts('betacode_data.js?v=1794500101', 'betacode_w.js?v=1794500101');   // beta content: beta stage code
importScripts('gvmrec_w.js?v=1795523300');
importScripts('maptext_data.js?v=1794400101');   // HD map text: the fitted letters (gvmfx.js fxMapKind)
