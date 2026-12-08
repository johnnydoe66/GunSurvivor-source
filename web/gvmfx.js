// The game's own HUD and shot effects, drawn from its display list (loaded by gvmworker.js).
//
// mipsvm has no GPU, but every frame's display list is in RAM. The DMA2 linked-list start (CHCR bits 9-10 = 2) hands
// us its head; DMA6, the ordering-table clear, has to be done here because the VM only marks DMA complete - without
// it every OT keeps last frame's links and the walk loops after a few packets (re-decomp/notes/enemy-ai.md, "Shot
// effects and HUD").
//
// Only packets inside the object list's packet buffer are kept: 80093638 draws the whole object list (HUD panels,
// bullet row, weapon icon, the ejected shell, the muzzle flash at the crosshair, blood clouds) into
// 0x800B9C98 + 0x1C20 * buffer (two buffers). The 3D world, the actors and the crosshair GsSPRITE are elsewhere, so
// the viewer's own 3D and crosshair stay in charge.
//
// Rasterised into a 320x240 RGBA image at the game's draw offset (160, 120): flat/gouraud/textured polygons (4/8/15bpp
// with CLUT, colour 0 transparent), sprites and tiles, and the tpage's semi-transparency mode mapped onto alpha (the
// overlay is composited over the viewer, which has no PSX frame buffer to blend against).
// The 3D billboards (muzzle flash, blood) are NOT rasterised here: the game sorts them into the world OT at their
// depth, so walls hide them, and they sit at the hit point. fxBoards hands them to the page as world sprites instead.

const FX_BUF0 = 0x0B9C98, FX_BUF1 = 0x0B9C98 + 2 * 0x1C20;
const FX_3D = new Set([0x7B58, 0x791B]);                 // CLUTs of the 3D billboards (muzzle flash, blood)
const FX_H = 270, FX_T0 = Math.atan2(500, 3000);
// NOT THE GAME (hudedit.js, F10 > HUD; user 2026-12-07): the play HUD apart from the rest of the 2D picture. Measured in
// 7/4 (fxDump): every HUD piece is a SPRT in CLUT rows 480..494 starting at y >= 184 - the WEAPON + BULLET frame 0,184
// 255x48, the bullets 98..226,204 8x16, the gun 6,192 80x32 (hudA: x < 248); the CONDITION frame 248,184 72x48, the ECG
// 256,192 56x32, its word 272,216 40x8 (hudC: x >= 248). The message font shares those rows at CLUT x 368..383: left in.
const FX_HUD_Y = 176;

function fxInstall(vm, dv, vram) {
  const fx = {full: false, list: null, img: new Uint8ClampedArray(320 * 240 * 4), vram, tex: new Map(), dirty: [], mdirty: [], held: []};
  // VRAM uploads (LoadImage: GP0 0xA0, xy, wh, then pixels by GP0 port or DMA2 block mode). The savestate's VRAM is
  // only the start: the game rewrites palettes at run time (the blood CLUT 0x791B is near-black in the savestate and
  // bright red once the game has uploaded it). Any upload drops the cached billboard textures.
  let cmd = [], up = null;
  const feed = w => {
    if (up) {
      for (let k = 0; k < 2 && up.i < up.w * up.h; k++, up.i++) {
        const x = (up.x + up.i % up.w) & 1023, y = (up.y + Math.floor(up.i / up.w)) & 511;
        vram[y * 1024 + x] = k ? w >>> 16 : w & 0xFFFF;
      }
      if (up.i >= up.w * up.h) { fx.ups = (fx.ups || []).concat([[up.x, up.y, up.w, up.h]]).slice(-20); if (fx.upAll) { fx.upAll.push([up.x, up.y, up.w, up.h, vm.vblanks | 0, vram[up.y * 1024 + up.x], fx.upSrc]); if (fx.upAll.length > 4000) fx.upAll.shift(); } fx.dirty.push([up.x, up.y, up.w, up.h]); up = null; fx.tex.clear(); }
      return;
    }
    if (!cmd.length) env(w);
    if (!cmd.length && (w >>> 24) !== 0xA0 && (w >>> 24) !== 0xC0 && (w >>> 24) !== 0x80 && (w >>> 24) !== 0x02) return;
    cmd.push(w);
    if ((cmd[0] >>> 24) === 0x02) { if (cmd.length < 3) return; fill(cmd[0], cmd[1], cmd[2]); cmd = []; return; }
    // MoveImage (GP0 0x80: src xy, dst xy, wh): VRAM to VRAM. The stage programs swap textures with it - a shot window
    // (STG0 800F0868 copies the broken pane at (0x3E0,0x80) 31x127 over the window's texture)
    if ((cmd[0] >>> 24) === 0x80) { if (cmd.length < 4) return; move(cmd[1], cmd[2], cmd[3]); cmd = []; return; }
    if (cmd.length === 3) {
      const r = {x: cmd[1] & 0x3FF, y: (cmd[1] >>> 16) & 0x1FF, w: ((cmd[2] & 0xFFFF) - 1 & 0x3FF) + 1, h: (((cmd[2] >>> 16) & 0xFFFF) - 1 & 0x1FF) + 1, i: 0};
      if ((cmd[0] >>> 24) === 0xA0) up = r; else rd = r;
      cmd = [];
    }
  };
  // VRAM read-back (StoreImage: GP0 0xC0, xy, wh, then pixels by GPUREAD or DMA2 block mode to RAM). The game needs it:
  // the enemy data loader parks both enemy code banks (0x800F8000-0x80108000) in spare VRAM at (512,0) while it uses
  // them as a CD scratch buffer, then reads them back. Without this the banks stay overwritten and the next enemy
  // handler call jumps into image data.
  // libgpu queues MoveImage as a one-packet DMA2 linked list, not through the GP0 port (measured: a direct call of
  // STG0 800F0868 made no port write and one DMA2 0x01000401), so the list walk below applies these too
  const move = (a, b, c) => {
    if (((a ^ b) & 0x1FF03FF) === 0) return;                          // onto itself: nothing changes (libgpu issues a 2x1 one every frame)
    const sx = a & 0x3FF, sy = (a >>> 16) & 0x1FF, dx = b & 0x3FF, dy = (b >>> 16) & 0x1FF;
    const ww = ((c & 0xFFFF) - 1 & 0x3FF) + 1, hh = (((c >>> 16) & 0xFFFF) - 1 & 0x1FF) + 1;
    if (fx.upAll) fx.upAll.push([dx, dy, ww, hh, vm.vblanks | 0, 'mv', sx, sy]);   // debug (fxDump log)
    const tmp = new Uint16Array(ww * hh);
    for (let y = 0; y < hh; y++) for (let x = 0; x < ww; x++) tmp[y * ww + x] = vram[((sy + y) & 511) * 1024 + ((sx + x) & 1023)];
    for (let y = 0; y < hh; y++) for (let x = 0; x < ww; x++) vram[((dy + y) & 511) * 1024 + ((dx + x) & 1023)] = tmp[y * ww + x];
    fx.moves = (fx.moves || 0) + 1; fx.dirty.push([dx, dy, ww, hh]); fx.mdirty.push([dx, dy, ww, hh]); fx.tex.clear();
  };
  // Fill rectangle in VRAM (GP0 0x02: colour, xy, wh; libgpu ClearImage): x in 16-pixel steps, width rounded up to 16,
  // the 24-bit colour cut to 15 bits with the mask bit clear, no clipping to the drawing area, wrapping at the VRAM edges.
  // It was not applied before 2026-10-13, so a region the game clears kept the savestate's pixels: the title menu's font
  // (8bpp, CLUT 320,255 of which the title uploads 16 entries) showed red specks around the letters (entries 17-22).
  const fill = (c, a, b) => {
    const x0 = a & 0x3F0, y0 = (a >>> 16) & 0x1FF, ww = ((b & 0x3FF) + 15) & 0x7F0, hh = (b >>> 16) & 0x1FF;
    const v = ((c & 0xFF) >> 3) | (((c >>> 8) & 0xFF) >> 3) << 5 | (((c >>> 16) & 0xFF) >> 3) << 10;
    if (!ww || !hh) return;
    // only a fill that changes something marks VRAM dirty (the page then gets the whole VRAM): the frame-buffer clear
    // at the head of every display list writes the same black each frame
    let ch = false;
    for (let y = 0; y < hh; y++) {
      const r = ((y0 + y) & 511) * 1024;
      for (let x = 0; x < ww; x++) { const o = r + ((x0 + x) & 1023); if (vram[o] !== v) { vram[o] = v; ch = true; } }
    }
    fx.fills2 = (fx.fills2 || 0) + 1;
    if (ch) { fx.dirty.push([x0, y0, ww, hh]); fx.mdirty.push([x0, y0, ww, hh]); fx.tex.clear(); }   // mdirty: kept through a room load (gvmworker.js fx.held)
  };
  // An opaque flat rectangle drawn into VRAM (the ClearImage form above): offset E5, clipped to the drawing area,
  // 24-bit colour cut to 15 bits with the mask bit clear.
  const rectV = (c, xy, wh) => {
    const ox = fx.ofs ? fx.ofs[0] : 0, oy = fx.ofs ? fx.ofs[1] : 0;
    const x0 = (((xy & 0x7FF) << 21) >> 21) + ox, y0 = ((((xy >>> 16) & 0x7FF) << 21) >> 21) + oy, w = wh & 0x3FF, h = (wh >>> 16) & 0x1FF;
    const v = ((c & 0xFF) >> 3) | (((c >>> 8) & 0xFF) >> 3) << 5 | (((c >>> 16) & 0xFF) >> 3) << 10;
    const X0 = Math.max(x0, fx.org[0]), Y0 = Math.max(y0, fx.org[1]), X1 = Math.min(x0 + w - 1, fx.end[0]), Y1 = Math.min(y0 + h - 1, fx.end[1]);
    if (X1 < X0 || Y1 < Y0) return;
    for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) vram[y * 1024 + x] = v;
    fx.vdraws = (fx.vdraws || 0) + 1; if (fx.upAll) fx.upAll.push([X0, Y0, X1 - X0 + 1, Y1 - Y0 + 1, vm.vblanks | 0, 'rect', v]);
    fx.dirty.push([X0, Y0, X1 - X0 + 1, Y1 - Y0 + 1]); fx.mdirty.push([X0, Y0, X1 - X0 + 1, Y1 - Y0 + 1]); fx.tex.clear();
  };
  // Drawing area origin (E3) and draw offset (E5), by port or inside a list: TEST.BIN draws centred (offset = origin +
  // 160,120) but TITLE.BIN draws from the top-left (offset = origin), so the renderer uses offset - origin, not a constant
  const env = w => {
    const c = w >>> 24;
    if (c === 0xE3) fx.org = [w & 0x3FF, (w >>> 10) & 0x1FF];
    else if (c === 0xE4) fx.end = [w & 0x3FF, (w >>> 10) & 0x1FF];
    else if (c === 0xE5) fx.ofs = [((w & 0x7FF) << 21) >> 21, (((w >>> 11) & 0x7FF) << 21) >> 21];
  };
  let rd = null;
  const read = () => {
    let v = 0;
    for (let k = 0; k < 2; k++) {
      if (!rd) break;
      const x = (rd.x + rd.i % rd.w) & 1023, y = (rd.y + Math.floor(rd.i / rd.w)) & 511;
      v |= vram[y * 1024 + x] << (k * 16);
      if (++rd.i >= rd.w * rd.h) rd = null;
    }
    return v >>> 0;
  };
  const w0 = vm._ioWrite.bind(vm);
  vm._ioWrite = o => {
    try { fxIo(o); } catch (e) { fx.err = e.message; }                // the overlay must never stop the game
    return w0(o);
  };
  const r0 = vm._ioRead.bind(vm);
  vm._ioRead = o => {
    if (o === 0x810 && rd) { vm.iov.setUint32(0x810, read(), true); return; }
    return r0(o);
  };
  const fxIo = o => {
    if (o === 0x814) {                                   // GP1: display on/off (03), reset (00), display start (05)
      const g = vm.iov.getUint32(0x814, true), c = g >>> 24;
      if (c === 0x03) fx.dispOff = g & 1; else if (c === 0x00) fx.dispOff = 1; else if (c === 0x05) fx.dispAt = [g & 0x3FF, (g >> 10) & 0x1FF];
    }
    if (o === 0x810) feed(vm.iov.getUint32(0x810, true));
    else if (o === 0xA8 && (vm.iov.getUint32(0xA8, true) & 0x01000201) === 0x01000201 && ((vm.iov.getUint32(0xA8, true) >> 9) & 3) === 1) {
      const bcr = vm.iov.getUint32(0xA4, true), n = (bcr & 0xFFFF) * ((bcr >>> 16) || 1);
      let a = vm.iov.getUint32(0xA0, true) & 0x1FFFFC;
      if (fx.upAll) { const o = [], sp = vm.r[29] & 0x1FFFFC; for (let k = 0; k < 0x400 && o.length < 10; k += 4) { const w = dv.getUint32(sp + k, true); if (w >= 0x80010000 && w < 0x80100000 && !(w & 3)) o.push(w.toString(16)); } fx.upSrc = [(0x80000000 | a).toString(16), n, (vm.r[31] >>> 0).toString(16)].concat(o); }   // debug (fxDump log)
      for (let i = 0; i < n && a + 4 <= 0x200000; i++, a += 4) feed(dv.getUint32(a, true));
    } else if (o === 0xA8 && (vm.iov.getUint32(0xA8, true) & 0x01000201) === 0x01000200 && ((vm.iov.getUint32(0xA8, true) >> 9) & 3) === 1) {
      const bcr = vm.iov.getUint32(0xA4, true), n = (bcr & 0xFFFF) * ((bcr >>> 16) || 1);
      let a = vm.iov.getUint32(0xA0, true) & 0x1FFFFC;
      for (let i = 0; i < n && a + 4 <= 0x200000; i++, a += 4) dv.setUint32(a, read(), true);
    }
    if (o === 0xE8) {                                    // DMA6 OT clear: entry i -> entry i-1, the last = end marker
      const ch = vm.iov.getUint32(0xE8, true);
      if (ch & 0x01000000) {
        let a = vm.iov.getUint32(0xE0, true) & 0x1FFFFC; const n = (vm.iov.getUint32(0xE4, true) & 0xFFFF) || 0x10000;
        for (let i = 0; i < n && a >= 0; i++, a -= 4) dv.setUint32(a, i === n - 1 ? 0x00FFFFFF : ((a - 4) & 0xFFFFFF), true);
      }
    } else if (o === 0xA8) {                             // DMA2 linked list: the frame's display list
      const ch = vm.iov.getUint32(0xA8, true);
      if ((ch & 0x01000000) && ((ch >> 9) & 3) === 2) {
        if (fx.pre) fx.pre();                            // the worker's last word on full / effects-only (a menu closed this pass)
        let a = vm.iov.getUint32(0xA0, true) & 0x1FFFFC; const keep = [], fills = []; let dm = 0;
        // visited words: a stamp per RAM word instead of a Set (bug 38: the Set was most of fxIo); a is always a word in RAM
        const sm = fx.seenM || (fx.seenM = new Uint32Array(0x80000)), sg = fx.seenG = ((fx.seenG || 0) + 1) >>> 0 || (sm.fill(0), 1);
        let seenN = 0;
        while (sm[a >> 2] !== sg && seenN < 200000) {
          sm[a >> 2] = sg; seenN++;
          const h = dv.getUint32(a, true), len = h >>> 24;
          if (a + 4 > 0x200000) break;
          let j = 0, vd = false;
          for (; j < len; j++) { const c = dv.getUint32(a + 4 + j * 4, true) >>> 24; if (c >= 0xE3 && c <= 0xE5) env(dv.getUint32(a + 4 + j * 4, true)); else if (c < 0xE0 || c > 0xE6) break; }
          // libgpu ClearImage (SLPS 800370A0) off a 64-pixel grid is not a GP0 0x02 fill: it draws an opaque flat
          // rectangle (0x60) with the drawing area opened to the whole VRAM (E3 0,0 / E4 1023,511, E5 0), i.e. the GPU
          // draws into VRAM outside any frame. The save prompt after GAME OVER clears CLUT entries 14-15 that way
          // (RECT 382,483 2x4, after its kanji sheet's CLUT was overwritten by the kana sheet's, whose entry 15 is
          // green); without it the kanji cells showed green boxes (user, 2026-10-13).
          if (j + 3 <= len && (dv.getUint32(a + 4 + j * 4, true) >>> 24) === 0x60 && fx.org && fx.end && !fx.org[0] && !fx.org[1] && fx.end[0] === 1023 && fx.end[1] === 511) {
            rectV(dv.getUint32(a + 4 + j * 4, true), dv.getUint32(a + 8 + j * 4, true), dv.getUint32(a + 12 + j * 4, true)); vd = true;
          }
          for (let i = 0; i + 3 <= len; ) {                              // MoveImage / VRAM fill commands anywhere in the list
            const c = dv.getUint32(a + 4 + i * 4, true);
            if ((c >>> 24) === 0x80) { move(dv.getUint32(a + 8 + i * 4, true), dv.getUint32(a + 12 + i * 4, true), dv.getUint32(a + 16 + i * 4, true)); i += 4; }
            else if ((c >>> 24) === 0x02 && i + 3 <= len) { fill(c, dv.getUint32(a + 8 + i * 4, true), dv.getUint32(a + 12 + i * 4, true)); i += 3; }
            else if ((c >>> 24) === 0xA0 && !up) {                       // DR_LOAD (SetDrawLoad): a VRAM upload inside the list, e.g. a CLUT
              const wh = dv.getUint32(a + 12 + i * 4, true), n = Math.min(len - i - 3, ((((wh & 0xFFFF) || 0x10000) * ((wh >>> 16) || 0x10000)) + 1) >> 1);
              for (let k = 0; k < 3 + n; k++) feed(dv.getUint32(a + 4 + (i + k) * 4, true));
              if (up) up = null;                                          // a short packet: drop the rest, as a new command would
              fx.loads = (fx.loads || 0) + 1; i += 3 + n;
            }
            else break;
          }
          // Line packets (GP0 0x40-0x5F) are kept from anywhere in the list: the 3D world never draws lines, but 5/0's tree
          // snipers' laser (record 0x1E state 19) is one, sorted into the world OT outside the object-list buffer (BUGS 16)
          // ... except while the page draws the world: then the beam is drawn in 3D from its record (gvmworker.js laserList)
          const isLine = len >= 3 && ((dv.getUint32(a + 4, true) >>> 29) === 2) && !fx.line3d;
          if (len && !vd && (fx.full || isLine || (a >= FX_BUF0 && a < FX_BUF1))) {
            const w = new Uint32Array(len); for (let i = 0; i < len; i++) w[i] = dv.getUint32(a + 4 + i * 4, true);
            // the drawing offset this packet is drawn with: the E3 / E5 in force at its place in the list. A frame-wide
            // last value drew the whole HUD with a later packet's offset (user, 2026-10-06: "gun / health hud go
            // sideways sometimes, to the center and left side of the screen")
            if (fx.ofs && fx.org) w.o = [fx.ofs[0] - fx.org[0], fx.ofs[1] - fx.org[1]];
            keep.push(w);
            // A whole game frame (title, menus) is drawn as one 4:3 picture, its full-screen boxes inside it: the flash
            // after NORMAL (an additive white box fading out over the title, 55 game frames) lit only the 4:3 middle
            // (user 2026-11-11: "the flash that follows after starting the game to be 16:9, it's 4:3 now"). Its
            // whole-screen boxes go to the page as well, marked full: there the screen beside the picture is the black
            // backdrop #fpsHud, and fps.js gives it the colour these boxes make over black, in list order, as the box
            // does over the title's own black. Never feedback sprites or bands (fxRender keeps those in the picture).
            if (fx.full && !isLine) {
              const t = []; dm = fxFill(dv, a + 4, len, dm, t);
              for (const f of t) if (!f.fb && f.y0 === undefined) { f.at = 0; f.full = 1; fills.push(f); }
            }
          }
          else if (len && !vd) { const n0 = fills.length; dm = fxFill(dv, a + 4, len, dm, fills); for (let k = n0; k < fills.length; k++) fills[k].at = keep.length; }
          const nx = h & 0xFFFFFF; if (nx === 0xFFFFFF) break; a = nx & 0x1FFFFC;
        }
        // A game frame sends several lists (measured 4 in play, only the last carrying packets): an empty one keeps the
        // list so far, but never a full-frame one (that left the first cutscene frame on screen while the HUD was off).
        // A whole game frame with no packets clears it (gvmworker.js fxFrameEnd): the entry pan draws no HUD at all.
        fx.lists = (fx.lists || 0) + 1; if (keep.length) fx.got = true;
        if (keep.length || !fx.list || fx.listFull) { fx.list = keep; fx.listFull = fx.full; }
        fx.fills = fills;
      }
    }
  };
  return fx;
}

// Full-screen screen effects, found anywhere in the display list: an untextured tile or flat quad covering the whole
// 320x240 screen. The hit reaction's red flash is one (80082F00: GsBOXF attribute 0x70000000 = semi-transparent,
// rate 3 = B + 0.25F, colour (255,0,0), box -160,-120 320x240, sorted into the world OT 0x800B4EC8, so outside the
// object-list buffer); fades and the death screen's darkening go the same way. Returned as {rgb, semi, mode} in draw
// order; the page lays them over the WHOLE view (widescreen included), not just the 4:3 HUD area. dm = current E1.
// Each fill carries .at = the kept (object-list buffer) packets before it in the list: fxRender lays it over those.
// Debug (off unless the worker sets it, message 'dbgDrop'): the textured packets the list walk drops, for finding what
// the game draws outside the object-list buffer: {c, a, x, y, w, h, tp, clut} per packet with a side of 32 or more.
let fxDropLog = null;
function fxDropNote(dv, a, len, dm) {
  for (let i = 0; i < len && fxDropLog.length < 400; ) {
    const w = dv.getUint32(a + i * 4, true), c = w >>> 24, W = k => dv.getUint32(a + (i + k) * 4, true), s16 = v => (v << 16) >> 16;
    if (c === 0xE1) { dm = w & 0x7FF; i++; continue; }
    if (c >= 0xE0 && c <= 0xE6) { i++; continue; }
    if ((c & 0xE4) === 0x64 && i + 3 < len) {                       // textured sprite
      const xy = W(1), uv = W(2), wh = W(3), sz = (c >> 3) & 3, ww = sz === 0 ? wh & 0x3FF : sz === 1 ? 1 : sz === 2 ? 8 : 16, hh = sz === 0 ? wh >>> 16 & 0x1FF : ww;
      if (ww >= 32 || hh >= 32) fxDropLog.push({c, a, x: s16(xy & 0xFFFF), y: s16(xy >>> 16), w: ww, h: hh, tp: dm & 0x1FF, clut: uv >>> 16, u: uv & 255, v: uv >> 8 & 255});
      i += sz === 0 ? 4 : 3; continue;
    }
    if ((c & 0xE4) === 0x24) {                                       // textured polygon: its bounding box
      const n = c & 8 ? 4 : 3, st = c & 0x10 ? 3 : 2, xs = [], ys = [];   // vertex k: xy at 1 + st * k, uv (+ clut / tpage) after it
      for (let k = 0; k < n; k++) { const v = W(1 + st * k); xs.push(s16(v & 0xFFFF)); ys.push(s16(v >>> 16)); }
      const x0 = Math.min(...xs), y0 = Math.min(...ys), w0 = Math.max(...xs) - x0, h0 = Math.max(...ys) - y0;
      if (w0 >= 32 || h0 >= 32) fxDropLog.push({c, a, x: x0, y: y0, w: w0, h: h0, tp: (W(2 + st) >>> 16) & 0x1FF, clut: W(2) >>> 16});
      i += c & 0x10 ? 3 * n : 1 + 2 * n; continue;
    }
    i++;
  }
}
function fxFill(dv, a, len, dm, out) {
  if (fxDropLog) fxDropNote(dv, a, len, dm);
  for (let i = 0; i < len; ) {
    const w = dv.getUint32(a + i * 4, true), c = w >>> 24;
    if (c === 0xE1) { dm = w & 0x7FF; i++; continue; }
    if (c >= 0xE0 && c <= 0xE6) { i++; continue; }
    const s16 = v => (v << 16) >> 16;
    let x0, y0, x1, y1, n;
    if ((c & 0xFC) === 0x60 && i + 2 < len) {                      // variable-size tile
      const xy = dv.getUint32(a + i * 4 + 4, true), wh = dv.getUint32(a + i * 4 + 8, true);
      x0 = s16(xy & 0xFFFF); y0 = s16(xy >>> 16); x1 = x0 + (wh & 0xFFFF); y1 = y0 + (wh >>> 16); n = 3;
    } else if ((c & 0xFC) === 0x64 && i + 3 < len) {               // textured sprite: frame-buffer feedback?
      // The prologue's daze (7/4 after the first FMV, from f949 of the slot-2 new game) blends the PREVIOUS frame back
      // as two sprites 0x66 (256 + 64 wide, 240 high, at x -160 and +96) on the displayed buffer's pages (E1 0x310/0x314
      // and 0x300/0x304: 16bpp, y 256 / 0), mode 0 = B/2 + F/2: the picture smears. Same entry as the quads below.
      const tp = dm & 0x1FF;
      if ((tp & 15) <= 5 && ((tp >> 7) & 3) === 2) {
        const W = k => dv.getUint32(a + (i + k) * 4, true), xy = W(1), uv = W(2), wh = W(3);
        const x = s16(xy & 0xFFFF), y = s16(xy >>> 16), u = (tp & 15) * 64 + (uv & 255), v = uv >> 8 & 255, sw = wh & 0x3FF, sh = wh >>> 16 & 0x1FF;
        out.push({fb: true, q: [[x, y, u, v], [x + sw, y + sh, u + sw, v + sh]], r: w & 255, g: w >> 8 & 255, b: w >> 16 & 255,
          semi: !!(c & 2), mode: tp >> 5 & 3, raw: !!(c & 1), by: (tp >> 4 & 1) * 256});
      }
      i += 4; continue;
    } else if ((c & 0xFC) === 0x2C && i + 8 < len) {               // textured quad: frame-buffer feedback?
      // The death sequence (80083F84 -> 800860FC) draws the PREVIOUS frame back over the new one: two sprites
      // (256 + 64 wide) whose texture page is the displayed buffer (tpage x 0/256, 16bpp), scaled by 0x800B7F34
      // (0x1140 +0xE per frame), attribute 0x52000000 = rate 1 (B+F), brightness 0x800B7F28 (0x28 -> 0x7F).
      const W = k => dv.getUint32(a + (i + k) * 4, true);
      const tp = (W(4) >>> 16) & 0x1FF;
      if ((tp & 15) <= 5 && ((tp >> 7) & 3) === 2) {
        const bx = (tp & 15) * 64, by = (tp >> 4 & 1) * 256, q = [];
        for (const [p, t] of [[1, 2], [3, 4], [5, 6], [7, 8]]) {
          const xy = W(p), uv = W(t);
          q.push([s16(xy & 0xFFFF), s16(xy >>> 16), bx + (uv & 255), (uv >> 8 & 255)]);
        }
        const tw = W(0);
        out.push({fb: true, q, r: tw & 255, g: tw >> 8 & 255, b: tw >> 16 & 255, semi: !!(c & 2), mode: tp >> 5 & 3, raw: !!(c & 1), by});
      }
      i += 9; continue;
    } else if ((c & 0xFC) === 0x28 && i + 4 < len) {               // flat quad
      const P = [1, 2, 3, 4].map(k => dv.getUint32(a + (i + k) * 4, true));
      const X = P.map(p => s16(p & 0xFFFF)), Y = P.map(p => s16(p >>> 16));
      x0 = Math.min(...X); x1 = Math.max(...X); y0 = Math.min(...Y); y1 = Math.max(...Y); n = 5;
    } else return dm;
    if (x1 - x0 >= 300 && y1 - y0 >= 220)
      out.push({r: w & 255, g: w >> 8 & 255, b: w >> 16 & 255, semi: !!(c & 2), mode: dm >> 5 & 3});
    // Full-width bands: the cutscene letterbox. STG0 room 1's entry pan draws two tiles 0x62 (semi, mode 2 = B-F) colour
    // F8F8F8 at y -120..-96 and 96..120 (screen-centred), fading out with the colour. y is kept centred on the screen.
    else if (x1 - x0 >= 300) { const oy = x0 < -100 ? 0 : -120;
      out.push({r: w & 255, g: w >> 8 & 255, b: w >> 16 & 255, semi: !!(c & 2), mode: dm >> 5 & 3, y0: y0 + oy, y1: y1 + oy}); }
    i += n;
  }
  return dm;
}

// A fill that follows kept packets in the list covers them on the console: the door's fade box comes after the HUD
// (0/1 -> 0/2, state 14: 'room polys, HUD sprites, FILL 7f7f7f subtract', tools/vm/doorprobe.js), so the first frames
// of the new room are black HUD included. The page draws fills over the 3D view (fps.js fpsFillPass), under this
// picture, so the HUD stayed lit on the black (user, 2026-10-12: "a stray frame in between the door animation finish
// and the appearance of location ... keep it black"). Here the fill is applied to what is drawn so far, by its mode.
function fxFillOver(img, f) {
  if (f.fb) return;                                                  // feedback sprites: the page composes those
  const r0 = f.y0 === undefined ? 0 : Math.max(0, f.y0 + 120), r1 = f.y0 === undefined ? 240 : Math.min(240, f.y1 + 120);
  const k = f.semi && f.mode === 3 ? 0.25 : 1, F = [f.r * k, f.g * k, f.b * k];
  for (let o = r0 * 1280; o < r1 * 1280; o += 4) {
    if (!img[o + 3]) continue;
    for (let j = 0; j < 3; j++) {
      const B = img[o + j], c = F[j];
      img[o + j] = !f.semi ? c : f.mode === 0 ? (B + c) / 2 : f.mode === 2 ? Math.max(0, B - c) : Math.min(255, B + c);
    }
  }
}
function fxRender(fx, pitch) {
  const V = fx.vram; let img = fx.img; img.fill(0);
  if (fx.hudSplit) { (fx.hudA || (fx.hudA = new Uint8ClampedArray(320 * 240 * 4))).fill(0); (fx.hudC || (fx.hudC = new Uint8ClampedArray(320 * 240 * 4))).fill(0); }
  // HD reader (NOT THE GAME, gvmworker.js docHDInfo): every primitive drawn from the reader's page (4bpp tpage at VRAM
  // 512,0) with its screen corners, texel corners and colour, so the page can be overlaid with sharp text
  fx.docPr = [];
  // fx.menuNames: the HD menu off, English messages: only the item names leave the picture (the page writes them)
  fx.menuPr = fx.menuHD || fx.menuNames ? [] : null; fx.menuGl = fx.menuHD || fx.menuNames ? [] : null;
  fx.mapPr = fx.mapHD && typeof MAPTEXT !== 'undefined' ? [] : null;   // HD map text (fxMapKind)
  const docTp = tp => (tp & 15) === 8 && !(tp & 16) && !(tp >> 7 & 3);
  if (fx.full) for (let o = 3; o < img.length; o += 4) img[o] = 255;   // a room change: the whole game frame, on black
  // Spent shells (fxShells) are left out and the page draws them between game frames. What the GPU draws before the
  // first shell packet goes into a second picture under them (fx.outU), the rest stays on top: the layering the
  // console has (the object list is added at one OT depth, so a later record is drawn first, under the earlier ones;
  // the shell flies under the CONDITION panel).
  const sk = !fx.full && fx.skeys && fx.skeys.size ? fx.skeys : null;
  const under = sk ? fx.imgU || (fx.imgU = new Uint8ClampedArray(320 * 240 * 4)) : null;
  if (under) { under.fill(0); img = under; }
  fx.outU = under;
  let tpage = 0;
  const s16 = v => (v << 16) >> 16;
  const OX0 = fx.ofs && fx.org ? fx.ofs[0] - fx.org[0] : 160, OY0 = fx.ofs && fx.org ? fx.ofs[1] - fx.org[1] : 120;
  // Wide item list (NOT THE GAME, option menuWide, HD menu off + English; user 2026-11-29 "you have widescreen
  // resolution, use it to extend the UI and fit the text"): the list box, its cursor, scroll bar and COMB / SELECT are
  // one 255x112 sprite (page 0x1A uv 0,120, drawn at 32,40; menushot.js PRIMS=1). It is split at WL.c (100 px in, inside
  // the list field): the left part moves WH left, the right part stays where the game draws it, and the gap repeats the
  // list's own column at the split (the field's horizontal row stripes). The cursor bar the same; every other primitive
  // inside the list's rectangle left of the split moves with it (names, the Check picture). WH 32 (user 2026-11-29
  // "reposition the item list to the left to be aligned with condition and gun windows so that combine and select
  // windows + scroll stay at their original"): the box's left edge 32 -> 0 = the CONDITION / GUN frame's; the field
  // grows 146 -> 178 px. Then WR 25 to the right ("reposition the number counter and combine, select windows to the
  // right to get more space" / "align them with description window right side"): the right part (scroll bar, COMB /
  // SELECT, the item picture and its count) moves 25, the box's right edge 287 -> 312 = the description box's (288+24).
  // Field 146 -> 203 px; names start at x 10, Rocket Launcher Rounds (176) ends at 186, the scroll bar starts at 213.
  // The list box is found before drawing: the SELECT count (16x16 at 200,128) and picture come earlier in the packet
  // order than the box, so a box found on the way left them in place ("the numbers are covered by UI").
  // Primitives bigger than the list (the wall) stay.
  const WH = fx.menuNames && fx.menuWide ? fx.menuWide : 0, WR = WH ? 25 : 0; let WL = null;
  if (WH) for (const w of fx.list || []) {                             // the list box: GP0 0x64-0x67 255x112 uv 0,120
    const OX = w.o ? w.o[0] : OX0, OY = w.o ? w.o[1] : OY0;
    for (let i = 0; i + 3 < w.length && !WL; i++) {
      const c = w[i] >>> 24;
      if (c >= 0x64 && c <= 0x67 && w[i + 3] === (112 << 16 | 255) && (w[i + 2] & 0xFFFF) === (120 << 8)) {
        const x = ((w[i + 1] & 0xFFFF) << 16 >> 16) + OX, y = (w[i + 1] >> 16) + OY;
        WL = {x, y, w: 255, h: 112, c: x + 100};
      }
    }
    if (WL) break;
  }
  // Wide top bars (NOT THE GAME, option menuWide, user 2026-11-29 "resize the item / file / map / exit and Equip,
  // Combine, Check, Cancel windows to be evenly distributed from the left edge to the right one"): the bar is one
  // 255x32 frame at 40,16 (page 0x1B, CLUT 320/483; uv 0,0 the tabs, uv 0,48 the action bar) with its four cells
  // baked in, and a label sprite per cell at y 24. Frame columns (texture rows, bartex.js): tabs outer 4..234, cells
  // 9-62 65-118 121-174 177-230; actions outer 24..214, cells 29-66 69-114 117-162 165-210 (5 px left cap, 2 px
  // dividers, 4 px right cap). Stretched to 4..297 (the CONDITION frame's left; 306, the description box's right, left no room for the
  // plug) every cell is 69-70 px: the column next to each cell edge is repeated (labels are plain there: every label's first and
  // last columns are background, its word in the middle), so the words keep their pixels and centre. Everything in
  // the band y 16..48 no taller than 32 (frame, labels, the cable at 294) goes through the same column map.
  let BAR = null;
  if (fx.menuWide && !fx.menuHD) for (const w of fx.list || []) {
    const OX = w.o ? w.o[0] : OX0, OY = w.o ? w.o[1] : OY0;
    for (let i = 0; i + 3 < w.length && !BAR; i++) {
      const c = w[i] >>> 24;
      if (c >= 0x64 && c <= 0x67 && w[i + 3] === (32 << 16 | 255) && (w[i + 2] >>> 16) === (483 << 6 | 20) && ((w[i + 2] & 0xFFFF) === 0 || (w[i + 2] & 0xFFFF) === 48 << 8)) {
        const x = ((w[i + 1] & 0xFFFF) << 16 >> 16) + OX, y = (w[i + 1] >> 16) + OY, act = (w[i + 2] & 0xFFFF) !== 0;
        const cells = act ? [[29, 66], [69, 114], [117, 162], [165, 210]] : [[9, 62], [65, 118], [121, 174], [177, 230]];
        const ins = [];                                                  // [frame-relative column, extra copies]
        // cells 70 70 70 69 (outer 4..297): the game picture ends at 320 and the plug + wire right of the bar keep 23 px
        // (user 2026-11-29 "try to fit a little bit more of this part" / "up to here"); the repeated columns are each
        // cell's first and last inside column (the English action words start at column 2: "Combine" smeared at a + 1)
        cells.forEach(([a, b], j) => { const add = (j < 3 ? 70 : 69) - (b - a + 1); ins.push([a, add >> 1], [b, add - (add >> 1)]); });
        BAR = {y, ins: ins.map(([u, n]) => [x + u, n]), dx: 4 - (x + (act ? 24 : 4))};
      }
    }
    if (BAR) break;
  }
  // Description box (NOT THE GAME, with the wide bars; user 2026-11-29 "resize the description box to align on bottom,
  // right side, and to align on top side with the condition box upper edge"): three sprites at y 152, 80 tall (page
  // 0x1A, CLUT 416/483: left cap 88 uv 152,0; middles 112..272 uv 176,0; right cap 288 uv 192,0). Its outer edges in
  // the game picture are top 157, bottom 226, right 306; the CONDITION frame's top is 149, the GUN box's bottom 227, the
  // widened list box's right 308 (283 + 25). Inside row 12 is drawn 8 more times (top -> 149), row 60 once more
  // (bottom -> 227); the right cap's column 2 (inside, plain dark) twice more (right -> 308).
  const DROWS = [[12, 8, -8], [60, 1, 0]], DCOLS = [[290, 2]];       // [row, extra, the rows above it move], [x, extra]
  const descSprite = (x, y, ww, hh, u, v, clut, tpage, col, tex, raw, semi) => {
    const xs = [];                                                       // [src col, width, dst x]
    let a = x, dx = 0;
    for (const [c, n] of DCOLS) if (c >= x && c < x + ww) { if (c > a) xs.push([a, c - a, a + dx]); for (let j = 0; j <= n; j++) xs.push([c, 1, c + dx + j]); dx += n; a = c + 1; }
    for (const [c, n] of DCOLS) if (c < x) dx += n;
    if (a < x + ww) xs.push([a, x + ww - a, a + dx]);
    const ys = [];
    let b = 0, dy = DROWS[0][2];
    for (const [r, n] of DROWS) { if (r > b) ys.push([b, r - b, y + b + dy]); for (let j = 0; j <= n; j++) ys.push([r, 1, y + r + dy + j]); dy += n; b = r + 1; }
    if (b < hh) ys.push([b, hh - b, y + b + dy]);
    for (const [sx, sw, X] of xs) for (const [sy, sh, Y] of ys) sprite(X, Y, sw, sh, u + sx - x, v + sy, clut, tpage, col, tex, raw, semi);
  };
  const barMap = X => { let m = X + BAR.dx; for (const [c, n] of BAR.ins) if (c < X) m += n; return m; };
  const barSprite = (x, y, ww, hh, u, v, clut, tpage, col, tex, raw, semi) => {
    let a = x;                                                           // draw [a, b) in one piece, repeat columns
    for (const [c, n] of BAR.ins) {
      if (c < x || c >= x + ww) continue;
      if (c > a) sprite(barMap(a), y, c - a, hh, u + a - x, v, clut, tpage, col, tex, raw, semi);
      for (let j = 0; j <= n; j++) sprite(barMap(c) + j, y, 1, hh, u + c - x, v, clut, tpage, col, tex, raw, semi);
      a = c + 1;
    }
    if (a < x + ww) sprite(barMap(a), y, x + ww - a, hh, u + a - x, v, clut, tpage, col, tex, raw, semi);
  };
  // centre inside the list box and no bigger than it: the SELECT count digit hangs below the box edge (user 2026-11-29 "the numbers are covered by UI"); the wall picture behind (176x192) stays
  const wideX = (x0, x1, y0, y1) => { if (!WL || x1 - x0 > WL.w || y1 - y0 > WL.h) return 0; const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2; return cx >= WL.x && cx <= WL.x + WL.w && cy >= WL.y && cy <= WL.y + WL.h ? (cx < WL.c ? -WH : WR) : 0; };
  const texel = (tp, clut, u, v) => {
    const bx = (tp & 15) * 64, by = (tp >> 4 & 1) * 256, mode = tp >> 7 & 3, cx = (clut & 63) * 16, cy = clut >> 6;
    u &= 255; v &= 255;
    if (mode === 0) { const w = V[(by + v) * 1024 + ((bx + (u >> 2)) & 1023)]; return V[cy * 1024 + cx + ((w >> ((u & 3) * 4)) & 15)]; }
    if (mode === 1) { const w = V[(by + v) * 1024 + ((bx + (u >> 1)) & 1023)]; return V[cy * 1024 + cx + ((w >> ((u & 1) * 8)) & 255)]; }
    return V[(by + v) * 1024 + ((bx + u) & 1023)];
  };
  const put = (x, y, r, g, b, semi, tp, stp) => {
    if (x < 0 || y < 0 || x >= 320 || y >= 240) return;
    const o = (y * 320 + x) * 4;
    let a = 255;
    if (semi && stp) {
      const m = tp >> 5 & 3;
      // Over an opaque pixel of this picture (a whole game frame starts opaque black) the GPU's own blend with what is
      // there: the overlay's coverage alphas below replaced that pixel, so the title's flash after NORMAL (an additive
      // box fading out over the title) showed flat grey with no title under it, and the title popped back when it ended
      // (user, 2026-10-12: the flash after NORMAL must blend into the dimmed title).
      if (img[o + 3] === 255) {
        const B0 = img[o], B1 = img[o + 1], B2 = img[o + 2];
        if (m === 0) { r = (B0 + r) / 2; g = (B1 + g) / 2; b = (B2 + b) / 2; }
        else if (m === 1) { r = B0 + r; g = B1 + g; b = B2 + b; }
        else if (m === 2) { r = B0 - r; g = B1 - g; b = B2 - b; }
        else { r = B0 + r / 4; g = B1 + g / 4; b = B2 + b / 4; }
        img[o] = r; img[o + 1] = g; img[o + 2] = b; return;              // the buffer clamps to 0..255
      }
      if (m === 0) a = 128;                                          // 0.5B + 0.5F
      else if (m === 1 || m === 3) {                                 // additive: brightness becomes coverage
        const k = m === 3 ? 0.25 : 1, mx = Math.max(r, g, b) * k;
        if (mx < 1) return;
        a = Math.min(255, mx); r = r * k * 255 / a; g = g * k * 255 / a; b = b * k * 255 / a;
      } else { a = 160; r = 0; g = 0; b = 0; }                       // subtractive: darken
    }
    img[o] = r; img[o + 1] = g; img[o + 2] = b; img[o + 3] = a;
  };
  const sprite = (x, y, ww, hh, u, v, clut, tp, col, tex, raw, semi, skip) => {
    const r0 = col & 255, g0 = col >> 8 & 255, b0 = col >> 16 & 255;
    for (let yy = 0; yy < hh; yy++) for (let xx = 0; xx < ww; xx++) {
      let r = r0, g = g0, b = b0, stp = true;
      if (skip && skip(u + xx, v + yy)) continue;                     // HD map text: the letters the page draws
      if (tex) {
        const t = texel(tp, clut, u + xx, v + yy); if (!t) continue;
        stp = (t & 0x8000) !== 0;
        const tr = (t & 31) * 8, tg = (t >> 5 & 31) * 8, tb = (t >> 10 & 31) * 8;
        if (raw) { r = tr; g = tg; b = tb; } else { r = Math.min(255, tr * r0 / 128); g = Math.min(255, tg * g0 / 128); b = Math.min(255, tb * b0 / 128); }
      }
      put(x + xx, y + yy, r, g, b, semi, tp, stp);
    }
  };
  const tri = (P, C, UV, tp, clut, tex, semi, raw) => {
    const [x0, y0] = P[0], [x1, y1] = P[1], [x2, y2] = P[2];
    const d = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2); if (!d) return;
    const minx = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxx = Math.min(319, Math.ceil(Math.max(x0, x1, x2)));
    const miny = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxy = Math.min(239, Math.ceil(Math.max(y0, y1, y2)));
    if (maxx - minx > 400 || maxy - miny > 300) return;
    // barycentrics stepped per pixel (same values as solving each pixel: a, b linear in x and y). Coverage is decided
    // on the integer edge functions with the GPU's fill rule: a pixel on an edge belongs to the triangle only when that
    // edge is a top or left one, so the right and bottom edges are left out and a quad's two triangles share their
    // diagonal instead of both drawing it. With all three edges inclusive (before 2026-10-13) a semi-transparent quad
    // blended its diagonal twice: a bright line across the screen in the flash after NORMAL / EASY (user 2026-10-13:
    // "diagonal line when starting the game"), and every quad came out one pixel wider and taller than the console's.
    const id = 1 / d, dax = (y1 - y2) * id, dbx = (y2 - y0) * id, sg = d > 0 ? 1 : -1;
    const E = [[y1 - y2, x2 - x1, x2, y2], [y2 - y0, x0 - x2, x2, y2], [y0 - y1, x1 - x0, x0, y0]].map(([A, B, ex, ey]) =>
      [A * sg, B * sg, ex, ey, A * sg > 0 || (A === 0 && B * sg > 0) ? 0 : 1]);   // inside: A x + B y + .. >= bias (0 on a top / left edge)
    for (let y = miny; y <= maxy; y++) {
      const a0 = ((y1 - y2) * (minx - x2) + (x2 - x1) * (y - y2)) * id, b0 = ((y2 - y0) * (minx - x2) + (x0 - x2) * (y - y2)) * id;
      let lo = 0, hi = maxx - minx;
      for (const [A, B, ex, ey, bias] of E) {                                      // each edge: e0 + A*k >= bias
        const e0 = A * (minx - ex) + B * (y - ey);
        if (A === 0) { if (e0 < bias) { lo = 1; hi = 0; } continue; }
        if (A > 0) lo = Math.max(lo, Math.ceil((bias - e0) / A)); else hi = Math.min(hi, Math.floor((e0 - bias) / -A));
      }
    for (let kx = lo; kx <= hi; kx++) {
      const x = minx + kx, a = a0 + dax * kx, b = b0 + dbx * kx, c = 1 - a - b;
      let r = a * C[0][0] + b * C[1][0] + c * C[2][0], g = a * C[0][1] + b * C[1][1] + c * C[2][1], bl = a * C[0][2] + b * C[1][2] + c * C[2][2];
      let stp = true;
      if (tex) {
        const t = texel(tp, clut, Math.floor(a * UV[0][0] + b * UV[1][0] + c * UV[2][0] + 0.001), Math.floor(a * UV[0][1] + b * UV[1][1] + c * UV[2][1] + 0.001));
        if (!t) continue;
        stp = (t & 0x8000) !== 0;
        const tr = (t & 31) * 8, tg = (t >> 5 & 31) * 8, tb = (t >> 10 & 31) * 8;
        if (raw) { r = tr; g = tg; bl = tb; } else { r = Math.min(255, tr * r / 128); g = Math.min(255, tg * g / 128); bl = Math.min(255, tb * bl / 128); }
      }
      put(x, y, r, g, bl, semi, tp, stp);
    }
    }
  };
  const over = fx.full ? [] : (fx.fills || []).filter(f => f.at > 0);
  let bi = 0;
  for (const w of fx.list || []) {
    if (bi++) for (const f of over) if (f.at === bi - 1) { fxFillOver(fx.img, f); if (under) fxFillOver(under, f); }   // covers both layers
    let i = 0;
    const OX = w.o ? w.o[0] : OX0, OY = w.o ? w.o[1] : OY0;          // the packet's own drawing offset
    while (i < w.length) {
      const c = w[i] >>> 24;
      if (c >= 0xE0 && c <= 0xE6) { if (c === 0xE1) tpage = w[i] & 0x1FF; i++; continue; }
      if (c < 0x20) { i++; continue; }
      const semi = !!(c & 2), raw = !!(c & 1), tex = !!(c & 4);
      if ((c >> 5) === 1) {                                           // polygon
        const quad = !!(c & 8), gour = !!(c & 0x10), n = quad ? 4 : 3;
        let k = i, col = w[k++] & 0xFFFFFF, clut = 0, tp = tpage; const P = [], C = [], UV = [];
        for (let v = 0; v < n; v++) {
          if (v > 0 && gour) col = w[k++] & 0xFFFFFF;
          const xy = w[k++]; P.push([s16(xy & 0xFFFF) + OX, s16(xy >>> 16) + OY]);
          C.push([col & 255, col >> 8 & 255, col >> 16 & 255]);
          if (tex) { const t = w[k++]; UV.push([t & 255, t >> 8 & 255]); if (v === 0) clut = t >>> 16; if (v === 1) tp = (t >>> 16) & 0x1FF; }
        }
        if (tex) tpage = tp;
        if (WH && WL) { const xs = P.map(p => p[0]), ys = P.map(p => p[1]), d = wideX(Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)); if (d) for (const p of P) p[0] += d; }   // wide list: the scroll thumb
        if (sk && tex && quad) {                                       // a shell: drawn by the page (fxShells)
          const sh = sk.get('q:' + clut + ':' + (P[0][0] - OX) + ':' + (P[0][1] - OY));
          if (sh) { sh.ox = OX; sh.oy = OY; img = fx.img; i = k; continue; }
        }
        // world billboards: drawn in 3D (fxBoards). 80093638 puts every 0x400 record's quad into this same buffer, so
        // each one fxBoards draws is skipped here by its (CLUT, tpage); otherwise it shows twice, the second time flat
        // over everything (stage 7 room 1: the street-lamp moths, CLUT 0x7AD7 tpage 6, both measured in packet and record)
        if (tex && !fx.full && (FX_3D.has(clut) || (fx.bkeys && fx.bkeys.has(clut * 512 + tp)))) { i = k; continue; }
        // NOT THE GAME (gvmworker.js hp3d): the power-on warning / headphones cards' backdrop, two full-height quads of
        // the 7/2 canal still (CLUT 0x7ED4), left out so the page shows the real room under the text; their brightness
        // (0..1, the fade in / out) is kept for the page
        // NOT THE GAME (gvmworker.js titlePar): the title's background (CLUT 0x7F54: floor, pistol, cartridges) and logo
        // (CLUT 0x7F94) left out; the page draws them as depth layers. Kept: each quad's corners, texels and brightness
        if (fx.tpBack && tex && quad && (clut === 0x7F54 ? P[0][1] === 16 : clut === 0x7F94 && P[0][1] === 0) && P[3][1] - P[0][1] >= 60) {
          fx.tpBack.push({clut, tp, P: P.map(p => [p[0], p[1]]), UV, b: raw ? 1 : Math.min(1, C[0][0] / 128)}); i = k; continue;
        }
        if (fx.hpBack && tex && quad && clut === 0x7ED4 && P[3][1] - P[0][1] >= 150) { fx.hpBack.push(raw ? 1 : Math.min(1, C[0][0] / 128)); i = k; continue; }
        if (fx.menuHD && tex && quad) {                               // the menu's stretched scroll thumb
          const mk = fxMenuKind(tp, clut, UV[0][0], UV[0][1], UV[3][0] - UV[0][0], UV[3][1] - UV[0][1]);
          if (mk === 'thumb') { fxMenuTake(fx, mk, {x: P[0][0], y: P[0][1], w: P[3][0] - P[0][0], h: P[3][1] - P[0][1], clut, tp}, put); i = k; continue; }
        }
        // a picture the game draws over the list box after it (Check's item preview: one 112x72 quad, page 0x1E, at
        // 56,60; menushot.js PRIMS=1). The page draws the list box on its own canvas above the picture, so it hid the
        // preview (user 2026-11-29 "the item preview window with blue background gets covered by the list overlay"):
        // kept in the game order as 'over', where the page clears what it drew so far and the game's pixels show
        if (fx.menuHD && tex && quad && fx.menuPr) {
          const ls = fx.menuPr.find(o => o.k === 'list');
          if (ls) {
            const xs = P.map(p => p[0]), ys = P.map(p => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
            if (x0 >= ls.x && y0 >= ls.y && x1 <= ls.x + ls.w && y1 <= ls.y + ls.h && x1 - x0 >= 16 && y1 - y0 >= 16) fx.menuPr.push({k: 'over', x: x0, y: y0, w: x1 - x0, h: y1 - y0});
          }
        }
        if (tex && docTp(tp)) fx.docPr.push({P: P.map(p => [p[0], p[1]]), UV, C: C[0], raw, semi});
        // hudedit.js: the CONDITION box's dark screen and green trace are polygons (gouraud, no texture) in the band
        const keepP = img;
        if (fx.hudSplit && (!tex || (clut >> 6) >= 480) && Math.min(...P.map(p => p[1])) >= FX_HUD_Y + 8 && Math.max(...P.map(p => p[1])) <= 240) img = Math.min(...P.map(p => p[0])) >= 248 ? fx.hudC : fx.hudA;
        tri(P.slice(0, 3), C, UV.slice(0, 3), tp, clut, tex, semi, raw);
        if (quad) tri(P.slice(1, 4), C.slice(1, 4), UV.slice(1, 4), tp, clut, tex, semi, raw);
        img = keepP;
        i = k; continue;
      }
      if ((c >> 5) === 3) {                                           // sprite / tile
        let k = i; const col = w[k++] & 0xFFFFFF, xy = w[k++];
        const x = s16(xy & 0xFFFF) + OX, y = s16(xy >>> 16) + OY;
        let u = 0, v = 0, clut = 0;
        if (tex) { const t = w[k++]; u = t & 255; v = t >> 8 & 255; clut = t >>> 16; }
        const sz = (c >> 3) & 3; let ww, hh;
        if (sz === 0) { ww = w[k] & 0xFFFF; hh = w[k] >>> 16; k++; } else ww = hh = [0, 1, 8, 16][sz];
        if (tex && docTp(tpage)) fx.docPr.push({P: [[x, y], [x + ww, y], [x, y + hh], [x + ww, y + hh]], UV: [[u, v], [u + ww, v], [u, v + hh], [u + ww, v + hh]], C: [col & 255, col >> 8 & 255, col >> 16 & 255], raw, semi});
        // the message drawer's glyphs (8007D724: tpage 21 / 22 = x 320 / 384, y 256; CLUT x 368..383, y 480..511) when
        // the page draws that box in English (gvmworker.js fx.msgHide)
        if (fx.msgHide && tex && ((tpage & 0x1F) === 0x15 || (tpage & 0x1F) === 0x16) && (clut >> 6) >= 480 && ((clut & 63) * 16) >= 368 && ((clut & 63) * 16) < 384) { i = k; continue; }
        if (sk && tex) {                                               // a shell as a SPRT (fxShells)
          const sh = sk.get('s:' + clut + ':' + (x - OX) + ':' + (y - OY));
          if (sh) { sh.ox = OX; sh.oy = OY; img = fx.img; i = k; continue; }
        }
        if (fx.mapPr && tex) {                                         // HD map text (NOT THE GAME): letters drawn by the page
          const mk = fxMapKind(tpage, clut, u, v, ww, hh), sk = mk && fxMapTake(fx, mk, {x, y, u, v, clut, tp: tpage, col});
          if (sk === true) { i = k; continue; }
          if (sk) { sprite(x, y, ww, hh, u, v, clut, tpage, col, tex, raw, semi, sk); i = k; continue; }
        }
        if (BAR && tex && y === 152 && hh === 80 && v === 0 && (u === 152 || u === 176 || u === 192) && clut === (483 << 6 | 26) && (tpage & 0x1F) === 0x1A) { descSprite(x, y, ww, hh, u, v, clut, tpage, col, tex, raw, semi); i = k; continue; }   // description box (DROWS above)
        if (BAR && y >= BAR.y && y + hh <= BAR.y + 32 && hh <= 32) { barSprite(x, y, ww, hh, u, v, clut, tpage, col, tex, raw, semi); i = k; continue; }   // wide top bars (BAR above)
        let wd = 0;                                                    // wide list (WH above): this sprite's move
        if (WH) {
          const mk = tex ? fxMenuKind(tpage, clut, u, v, ww, hh) : null;
          if (mk === 'list') WL = {x, y, w: ww, h: hh, c: x + 100};
          const c = WL ? WL.c - x : 0;
          if ((mk === 'list' || mk === 'cursor') && c > 0 && c < ww) {
            sprite(x - WH, y, c, hh, u, v, clut, tpage, col, tex, raw, semi);
            for (let j = 0; j < WH + WR; j++) sprite(x - WH + c + j, y, 1, hh, u + c - 1, v, clut, tpage, col, tex, raw, semi);
            sprite(x + c + WR, y, ww - c, hh, u + c, v, clut, tpage, col, tex, raw, semi);
            i = k; continue;
          }
          wd = wideX(x, x + ww, y, y + hh);
        }
        if (fx.menuHD && tex) {                                        // HD item menu (NOT THE GAME): drawn by the page
          const mk = fxMenuKind(tpage, clut, u, v, ww, hh);
          if (mk) { fxMenuTake(fx, mk, {x, y, w: ww, h: hh, u, v, clut, tp: tpage, col, raw, semi}, put); i = k; continue; }
        }
        // the HD menu off (NOT THE GAME's language; user 2026-11-29 "still japanese names left in item list"): the list's
        // glyphs only; the lines that are an item's name go to the page in English (fxMenuLines), the rest are drawn back
        else if (fx.menuNames && tex && fxMenuKind(tpage, clut, u, v, ww, hh) === 'g') { fx.menuGl.push({x, wd, y, w: ww, h: hh, u, v, clut, tp: tpage, col, raw, semi}); i = k; continue; }
        if (fx.hudSplit && tex && y >= FX_HUD_Y + 8 && y + hh <= 240 && (clut >> 6) >= 480 && (clut >> 6) <= 495 && !(((clut & 63) * 16) >= 368 && ((clut & 63) * 16) < 384)) {
          const keep = img; img = x >= 248 ? fx.hudC : fx.hudA;          // FX_HUD_Y above: the play HUD on its own pictures
          sprite(x, y, ww, hh, u, v, clut, tpage, col, tex, raw, semi);
          img = keep; i = k; continue;
        }
        sprite(x + wd, y, ww, hh, u, v, clut, tpage, col, tex, raw, semi);
        i = k; continue;
      }
      if ((c >> 5) === 2) {                                           // lines (GP0 0x40-0x5F): flat / gouraud, single or poly
        // The HUD has none, but 5/0's tree snipers (record 0x1E state 19, 800FCF5C) aim a red laser line from the tree
        // to the ground point that walks onto the player (BUGS 16, user screenshots 2026-10-19); it was skipped here.
        const gour = !!(c & 0x10), poly = !!(c & 8);
        let k = i, col = w[k++] & 0xFFFFFF, xy = w[k++];
        let x0 = s16(xy & 0xFFFF) + OX, y0 = s16(xy >>> 16) + OY, c0 = col;
        for (let seg = 0; k < w.length; seg++) {
          if (poly && seg > 0 && (w[k] & 0xF000F000) === 0x50005000) { k++; break; }
          let c1 = c0;
          if (gour) { if (poly && seg > 0 && (w[k] & 0xF000F000) === 0x50005000) { k++; break; } c1 = w[k++] & 0xFFFFFF; }
          xy = w[k++];
          const x1 = s16(xy & 0xFFFF) + OX, y1 = s16(xy >>> 16) + OY;
          const dx = x1 - x0, dy = y1 - y0, n = Math.max(Math.abs(dx), Math.abs(dy));
          if (n < 1024) for (let t = 0; t <= n; t++) {
            const f = n ? t / n : 0;
            const r = (c0 & 255) + ((c1 & 255) - (c0 & 255)) * f, g = (c0 >> 8 & 255) + ((c1 >> 8 & 255) - (c0 >> 8 & 255)) * f, bl = (c0 >> 16 & 255) + ((c1 >> 16 & 255) - (c0 >> 16 & 255)) * f;
            put(Math.round(x0 + dx * f), Math.round(y0 + dy * f), r | 0, g | 0, bl | 0, semi, tpage, true);
          }
          x0 = x1; y0 = y1; c0 = c1;
          if (!poly) break;
        }
        i = k; continue;
      }
      i++;
    }
  }
  for (const f of over) if (f.at >= bi) { fxFillOver(fx.img, f); if (under) fxFillOver(under, f); }
  if (fx.menuGl && fx.menuGl.length) { img = fx.img; fxMenuLines(fx, V, g => sprite(g.x, g.y, g.w, g.h, g.u, g.v, g.clut, g.tp, g.col, true, g.raw, g.semi)); }
  return fx.img;
}

// HD item menu (NOT THE GAME; user 2026-10-21 "create HD inventory menu ... in HD with vector and matching fonts").
// CONPAU's menu (8007A484 -> 0x800C0BC8) is built from sprites cut out of three 4bpp pages: 0x1B (tab bars, labels,
// digits; CLUT 320,483 normal / 484 chosen (red) / 485 chosen while a list is open (grey)), 0x1A (frames: CLUT 416,483
// the CONDITION + GUN frame and the description box; CLUT 368,489 the list box with its scroll bar and COMB / SELECT,
// the cursor, the scroll thumb and arrows) and the font pages 0x15 / 0x16 (14x14 cells, 18 a row, page B = codes
// 0x120 up). Measured from the game's own frames (tools/vm/menushot.js PRIMS=1, 2026-10-21). fxMenuKind names a sprite
// by its page and texture rectangle; the page (gvmmenu.js) draws those as vectors at screen resolution. What is not
// named (the gun picture, the ECG, item pictures, the file binder, the map) stays the game's own pixels.
const MENU_LBL = {'0,32': 'Item', '64,32': 'File', '120,32': 'Map', '176,32': 'Exit', '28,80': 'Use', '28,96': 'Equip',
  '68,80': 'Combine', '116,80': 'Check', '164,80': 'Cancel'};
function fxMenuKind(tp, clut, u, v, w, h) {
  const p = tp & 0x1F, cx = (clut & 63) * 16, cy = clut >> 6;
  if (p === 0x1B && cx === 320 && cy >= 483 && cy <= 485) {
    if (u === 0 && (v === 0 || v === 48) && w === 255 && h === 32) return 'bar';
    if (h === 16 && MENU_LBL[u + ',' + v]) return 'lbl';
    if (u === 72 && v === 96 && w === 40 && h === 16) return 'cable';
  }
  if (p === 0x1B && cx === 352 && v === 208 && w === 8 && h === 16 && u < 80) return 'digit';
  // the ECG's status word (Fine / Caution / Danger / Poison: page 0x18 CLUT 464,494, 40x8, a 4-colour group each; Fine
  // measured at uv 72,80, the others read off the page beside it): traced by the page (gvmtrace.js gtSprite 'status')
  if (p === 0x18 && cx === 464 && cy === 494 && w === 40 && h === 8 && (u === 72 || u === 112) && (v === 80 || v === 88)) return 'status';
  if (p === 0x1A && cx === 416 && cy === 483) {
    if (u === 56 && v === 0 && w === 96 && h === 88) return 'condgun';
    if (v === 0 && h === 80 && (u === 152 || u === 176 || u === 192)) return 'desc';
  }
  if (p === 0x1A && cx === 368 && (cy === 489 || cy === 490)) {
    if (u === 0 && v === 120 && w === 255 && h === 112) return 'list';
    if (u === 0 && v === 232 && w === 152 && h === 18) return 'cursor';
    if (u === 160 && v === 232) return 'thumb';
    if (u === 176 && v === 232 && w === 8 && h === 6) return 'up';
    if (u === 184 && v === 241 && w === 8 && h === 6) return 'down';
  }
  // a glyph cell, whole or cut by the list's edge while it scrolls (user 2026-11-29 "ever time the item menu scrolls, it
  // shows japanese underneath it": rows 14x4 / 14x7 at the top and bottom, measured with menushot.js PRIMS=1)
  if ((p === 0x15 || p === 0x16) && w === 14 && h >= 1 && h <= 14 && cx === 368 && cy >= 480) return 'g';
  return null;
}
// a CLUT's brightest and darkest visible entries: a glyph's ink and its shade
function fxClutInk(V, clut) {
  const cx = (clut & 63) * 16, cy = clut >> 6; let hi = null, lo = null, lh = -1, ll = 1e9;
  for (let i = 1; i < 16; i++) {
    const t = V[cy * 1024 + cx + i]; if (!t) continue;
    const c = [(t & 31) * 8, (t >> 5 & 31) * 8, (t >> 10 & 31) * 8], l = c[0] + c[1] + c[2];
    if (l > lh) { lh = l; hi = c; }
    if (l < ll) { ll = l; lo = c; }
  }
  return [hi || [255, 255, 255], lo || [0, 0, 0]];
}
function fxMenuTake(fx, k, e, put) {
  const fill = (x, y, w, h, r, g, b) => { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) put(xx, yy, r, g, b, false, 0, true); };
  if (k === 'g') { fx.menuGl.push(e); return; }
  const o = {k, x: e.x, y: e.y, w: e.w, h: e.h};
  if (k === 'lbl') { o.t = MENU_LBL[e.u + ',' + e.v]; o.sel = (e.clut >> 6) - 483; }
  if (k === 'bar') o.sub = e.v === 48;
  if (k === 'digit') { o.d = e.u >> 3; o.c = fxClutInk(fx.vram, e.clut)[0]; }
  // the sprite's own pixels and CLUT for the page's HD trace (gvmtrace.js gtSprite: the game's digits and status words)
  if (k === 'digit' || k === 'status') Object.assign(o, fxSpritePx(fx.vram, e.tp, e.clut, e.u, e.v, e.w, e.h));
  if (k === 'up' || k === 'down') o.c = fxClutInk(fx.vram, e.clut)[0];
  // interiors the game draws its own pictures on, filled here under them as the frame sprite did (index 1 / 7: 8,8,8)
  if (k === 'condgun') fill(e.x + 9, e.y + 49, 80, 32, 8, 8, 8);
  // the ECG's grid (rows 11..35 every 4, cols 8..63), in the picture where the frame sprite drew it, so the trace and
  // the status word the game draws after it stay in front (drawn on the HD canvas they were crossed by it; user
  // 2026-10-21 "Fine should be in front of lines")
  if (k === 'condgun') for (let j = 11; j <= 35; j += 4) fill(e.x + 8, e.y + j, 56, 1, 24, 40, 48);
  // the description box's interior only: left cap cols 8..23, a tile whole, right cap cols 0..15; rows 8..71
  if (k === 'desc') { const [x0, x1] = e.u === 152 ? [8, 24] : e.u === 192 ? [0, 16] : [0, 16]; fill(e.x + x0, e.y + 8, x1 - x0, 64, 8, 8, 8); }
  fx.menuPr.push(o);
}
// a 4bpp sprite's CLUT indices (row-major) and its 16 colours, for the page's traces
function fxSpritePx(V, tp, clut, u, v, w, h) {
  const bx = (tp & 15) * 64, by = (tp >> 4 & 1) * 256, cx = (clut & 63) * 16, cy = clut >> 6, px = [], pal = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.push((V[(by + v + y) * 1024 + ((bx + ((u + x) >> 2)) & 1023)] >> (((u + x) & 3) * 4)) & 15);
  for (let i = 0; i < 16; i++) { const t = V[cy * 1024 + cx + i]; pal.push([(t & 31) * 8, (t >> 5 & 31) * 8, (t >> 10 & 31) * 8]); }
  return {px, pal};
}
// glyph sprites -> text lines (same y and CLUT, cells 14 apart); fx.menuText(codes) says whether the page can set the
// line (an item's name, or the font's Latin letters and digits); otherwise its glyphs are drawn here as the game's pixels
function fxMenuLines(fx, V, draw) {
  const G = fx.menuGl.slice().sort((a, b) => a.y - b.y || a.x - b.x), lines = [];
  for (const g of G) {
    const L = lines[lines.length - 1];
    if (L && L.y === g.y && L.clut === g.clut && g.x - L.g[L.g.length - 1].x <= 16) L.g.push(g); else lines.push({y: g.y, clut: g.clut, g: [g]});
  }
  for (const L of lines) {
    const codes = L.g.map(g => ((g.tp & 0x1F) === 0x16 ? 0x120 : 0) + ((g.v / 14) | 0) * 18 + ((g.u / 14) | 0));
    const t = fx.menuText ? fx.menuText(codes) : null;
    // names-only mode (English) sends the game's Latin lines ("Return", "NO ITEM") to the page too, so they are set in
    // the same EU font and 8 px pitch as the names (user 2026-11-29 "Make Return the same font and spacing as other text")
    if (!t || (!fx.menuHD && !fx.menuNames && t.id === undefined)) { for (const g of L.g) draw(g.wd ? Object.assign({}, g, {x: g.x + g.wd}) : g); continue; }   // wd: the wide-list move (grouped by the game x)
    const [ink, sh] = fxClutInk(V, L.clut);
    // a cut row (scrolling): y = the cell's top (the sprite starts v % 14 rows into its cell), clip = the rows shown
    const g0 = L.g[0], off = g0.v % 14, cut = g0.h < 14 || off;
    // pal: the line's own 16 CLUT colours (index 1 = the outline, 2..8 the fill shades), for the names-only EU font
    const pal = []; for (let i = 0; i < 16; i++) { const c = V[(L.clut >> 6) * 1024 + (L.clut & 63) * 16 + i]; pal.push([(c & 31) * 8, (c >> 5 & 31) * 8, (c >> 10 & 31) * 8]); }
    fx.menuPr.push(Object.assign({k: 't', x: g0.x + (g0.wd || 0), y: L.y - off, n: L.g.length, ink, sh, pal}, cut ? {clip: [L.y, g0.h]} : {}, t));
  }
}

// World billboards straight from the object list, the way 80099304 reads them (TEST.BIN; 80093638 walks 180 records of
// 0x44 bytes from 0x800BD648 and calls it for flag 0x400). Record as s16 s[]: world x = s[8]*4, y = s[9],
// z = s[12]*16; half size s[10]*10 x s[11]*10; u,v s[2],s[3]; w,h s[4],s[5]; CLUT (s[6]>>4 & 63) | (s[7] & 511) << 6;
// tpage s[1] | s[0] << 7. Flags +0x1C: drawn when !(1) && (& mask 0x800BD644) && (4); 0x20 and 0x8000 go elsewhere;
// 0x10 = semi-transparent; 0x200 = shaded by s[22] (else raw texture).
const FX_REC = 0x0BD648, FX_NREC = 180, FX_RSZ = 0x44;
function fxBoards(fx, dv) {
  const out = [], mask = dv.getUint16(0x0BD644, true), bkeys = fx.bkeys = new Set();   // fxRender skips these in 2D
  for (let r = 0; r < FX_NREC; r++) {
    const b = FX_REC + r * FX_RSZ, s = i => dv.getInt16(b + i * 2, true), fl = dv.getUint16(b + 0x1C, true);
    if ((fl & 1) || !(fl & mask) || !(fl & 4) || !(fl & 0x400) || (fl & 0x8020)) continue;
    const u = s(2) & 255, v = s(3) & 255, w = s(4), h = s(5), clut = ((s(6) >> 4) & 63) | ((s(7) & 511) << 6), tp = (s(1) | s(0) << 7) & 0x1FF;
    if (w <= 0 || h <= 0 || w > 256 || h > 256) continue;
    const key = [u, v, w, h, clut, tp].join(',');
    let rgba = null;
    if (!fx.tex.has(key)) {
      rgba = new Uint8ClampedArray(w * h * 4);
      const V = fx.vram, bx = (tp & 15) * 64, by = (tp >> 4 & 1) * 256, mode = tp >> 7 & 3, cx = (clut & 63) * 16, cy = clut >> 6;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const U = (u + x) & 255, Y = by + ((v + y) & 255);
        const t = mode === 0 ? V[cy * 1024 + cx + ((V[Y * 1024 + ((bx + (U >> 2)) & 1023)] >> ((U & 3) * 4)) & 15)]
                : mode === 1 ? V[cy * 1024 + cx + ((V[Y * 1024 + ((bx + (U >> 1)) & 1023)] >> ((U & 1) * 8)) & 255)]
                : V[Y * 1024 + ((bx + U) & 1023)];
        if (!t) continue;
        const o = (y * w + x) * 4;
        rgba[o] = (t & 31) * 8.23; rgba[o + 1] = (t >> 5 & 31) * 8.23; rgba[o + 2] = (t >> 10 & 31) * 8.23;
        rgba[o + 3] = (t & 0x8000) ? 254 : 255;                   // 254 = STP set: blended when the record is semi
      }
      fx.tex.set(key, true);
    }
    bkeys.add(clut * 512 + tp);
    out.push({r, key, rgba, w, h, x: s(8) * 4, y: s(9), z: s(12) * 16, hw: s(10) * 10, hh: s(11) * 10,
      semi: (fl & 0x10) ? (tp >> 5 & 3) + 1 : 0, shade: (fl & 0x200) ? (s(22) & 255) : 128, fl});
  }
  return out;
}

// The spent shell flying out after a shot (TEST.BIN 800964E8 on a shot -> 80096724(0x62, 0xCC) -> 80096854: a record from
// the template 0x800A6860, flags |= 0x20C, handler +0x3C = 0x80096774 that moves it each game frame). A 2D record, so it
// stepped at the game's 30 frames a second while everything 3D is blended at display rate; the page now draws it
// between the last two game frames (user, 2026-10-12: "interpolate the shell too"; gamevm.js gvmShellTex, fps.js
// fpsShells). The packet is the one 80093638 builds for the record (engine.js port): bit 8 a POLY_FT4 from
// (+0x10 >> 4, +0x12 >> 4), screen size +0x14 / +0x16, uv +4 / +6 over +8 / +0xA (an edge past 0x100 trims one, both
// screen and texture; scale +0x34 >= 0x200 trims the texture), else a SPRT of the texture size; raw texture (SetShadeTex
// 1), semi with +0x1C & 0x10. fx.skeys maps each to its packet for fxRender, which leaves it out.
const FX_SHELL = 0x80096774;
function fxShells(fx, dv) {
  const out = [], keys = fx.skeys = new Map(), mask = dv.getInt16(0x0BD644, true);
  if (fx.full) return out;
  for (let r = 0; r < FX_NREC; r++) {
    const b = FX_REC + r * FX_RSZ, fl = dv.getUint16(b + 0x1C, true);
    if ((fl & 1) || !(fl & mask) || !(fl & 4) || (fl & 0xA400) || dv.getUint32(b + 0x3C, true) !== FX_SHELL) continue;   // 0x400 / 0x8000 / 0x2000 draw otherwise
    const h = i => dv.getUint16(b + i, true), s = i => dv.getInt16(b + i, true), quad = !!(fl & 8);
    let w = h(0x14), hh = h(0x16), uw = s(8), vh = s(0xA);
    const u = h(4) & 255, v = h(6) & 255, tp = (h(2) | h(0) << 7) & 0x1FF, clut = ((h(0xC) >>> 4) & 63) | ((h(0xE) & 511) << 6);
    if (s(4) + uw >= 0x100) { uw--; if (quad) w--; }
    if (s(6) + vh >= 0x100) { vh--; if (quad) hh--; }
    if (quad && h(0x34) >= 0x200) { uw--; vh--; }
    if (!quad) { w = uw; hh = vh; }
    if (!(uw > 0 && vh > 0 && uw <= 256 && vh <= 256 && w > 0 && hh > 0 && w <= 512 && hh <= 512)) continue;
    const x = s(0x10) >> 4, y = s(0x12) >> 4, key = 's:' + [u, v, uw, vh, clut, tp].join(',');
    let rgba = null;
    if (!fx.tex.has(key)) {
      rgba = new Uint8ClampedArray(uw * vh * 4);
      const V = fx.vram, bx = (tp & 15) * 64, by = (tp >> 4 & 1) * 256, mode = tp >> 7 & 3, cx = (clut & 63) * 16, cy = clut >> 6;
      for (let yy = 0; yy < vh; yy++) for (let xx = 0; xx < uw; xx++) {
        const U = (u + xx) & 255, Y = by + ((v + yy) & 255);
        const t = mode === 0 ? V[cy * 1024 + cx + ((V[Y * 1024 + ((bx + (U >> 2)) & 1023)] >> ((U & 3) * 4)) & 15)]
                : mode === 1 ? V[cy * 1024 + cx + ((V[Y * 1024 + ((bx + (U >> 1)) & 1023)] >> ((U & 1) * 8)) & 255)]
                : V[Y * 1024 + ((bx + U) & 1023)];
        if (!t) continue;
        const o = (yy * uw + xx) * 4;
        rgba[o] = (t & 31) * 8; rgba[o + 1] = (t >> 5 & 31) * 8; rgba[o + 2] = (t >> 10 & 31) * 8; rgba[o + 3] = (t & 0x8000) ? 254 : 255;
      }
      fx.tex.set(key, true);
    }
    const rec = {r, key, rgba, uw, vh, x, y, w, h: hh, semi: (fl & 0x10) ? (tp >> 5 & 3) + 1 : 0, ox: 160, oy: 120};
    keys.set((quad ? 'q:' : 's:') + clut + ':' + x + ':' + y, rec); out.push(rec);
  }
  return out;
}

// HD map text (NOT THE GAME, option mapHD; user 2026-11-02 "can you find hd fonts for map text?"). The pause module's
// MAP screen (STAGPROG record 20) draws a building page as ONE 8bpp sprite of the MAPTIM page (tpage 0x88 = VRAM 512,0,
// uv 0,0 255x255, CLUT 320,496), and an outdoor map as 16x16 tile quads plus two sprites from the same TIM: the place
// name (uv 160,240 95x15) and the compass (uv 224,192 31x48); the building pages' EXIT is a 4bpp sprite (tpage 0x1F,
// uv 0,192 40x32, CLUT 448,485). The lettering is painted in the pictures (CLUT 1..15: a grey ramp, 3 5 9 12 the
// compass needle). It was set in Times New Roman Italic (place names, floors, N / S; fonts_test/maptext/fit.py: pixel
// difference 0.13 against 0.29+ for every other italic) stretched per word, and EXIT in a Palatino-style bold
// (closest Book Antiqua Bold, 0.29; not proven). maptext_data.js (fonts_test/maptext/build_maptext.py) holds, per
// lettering block keyed by an FNV-1a signature of its CLUT indices, the fitted letters and the boxes to leave out;
// a block whose signature is unknown (another disc) stays the game's own pixels; the demo pages of option betaMap have
// their own entries (build_maptext.py --beta).
const FXMAP_GREY = new Uint8Array(256);
for (const i of [1, 2, 4, 6, 7, 8, 10, 11, 13, 14, 15]) FXMAP_GREY[i] = 1;
const FXMAP_BOX = {page: [[0, 20, 128, 58], [200, 18, 250, 76]], oname: [[160, 240, 255, 255]], ocomp: [[224, 192, 255, 240]]};
function fxMapKind(tp, clut, u, v, w, h) {
  if ((tp & 0x19F) === 0x88) {                                   // 8bpp, VRAM 512,0
    if (u === 0 && v === 0 && w === 255 && h === 255) return 'page';
    if (u === 160 && v === 240 && w === 95 && h === 15) return 'oname';
    if (u === 224 && v === 192 && w === 31 && h === 48) return 'ocomp';
  }
  if ((tp & 0x19F) === 0x1F && u === 0 && v === 192 && w === 40 && h === 32 && (clut & 63) * 16 === 448) return 'exit';
  return null;
}
function fxMapTake(fx, k, e) {
  const V = fx.vram, tp = e.tp, bx = (tp & 15) * 64, by = (tp >> 4 & 1) * 256, cx = (e.clut & 63) * 16, cy = e.clut >> 6;
  const ink = i => { const t = V[cy * 1024 + cx + i], m = c => Math.min(255, Math.round(c * 8 * (e.col & 255) / 128)); return [m(t & 31), m(t >> 5 & 31), m(t >> 10 & 31)]; };
  if (k === 'exit') { fx.mapPr.push({k, x: e.x, y: e.y, u: e.u, v: e.v, ink: ink(4)}); return true; }
  const idx = (u, v) => (V[(by + v) * 1024 + ((bx + (u >> 1)) & 1023)] >> ((u & 1) * 8)) & 255, M = [];
  for (const [x0, y0, x1, y1] of FXMAP_BOX[k]) {
    let h = 0x811C9DC5;
    for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) h = Math.imul(h ^ idx(u, v), 0x01000193) >>> 0;
    const D = MAPTEXT[('0000000' + h.toString(16)).slice(-8)];
    if (!D) continue;
    fx.mapPr.push({k, x: e.x, y: e.y, u: e.u, v: e.v, ink: ink(15), lines: D.lines, clip: D.clip || []});
    M.push(...D.mask);
  }
  if (!M.length) return null;
  return (u, v) => { for (const m of M) if (u >= m[0] && u < m[2] && v >= m[1] && v < m[3]) return FXMAP_GREY[idx(u, v)] === 1; return false; };
}

if (typeof module !== 'undefined') module.exports = {fxInstall, fxRender, fxBoards, fxShells, fxMenuKind, fxMapKind};
