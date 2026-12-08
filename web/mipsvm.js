// mipsvm.js - R3000A interpreter that runs the game's own MIPS code on a modelled PSX RAM image.
// Purpose: enemy AI exact by construction (the viewer executes ENEMPROG/TEST.BIN code instead of a port).
// Scope: the integer ISA with branch delay slots, unaligned loads/stores, mult/div + HI/LO.
// Anything not modelled (COP0/COP2, syscalls, MMIO, jumps outside RAM) throws with the pc, so a gap
// is never silently papered over.
'use strict';

// High word of a 32x32 -> 64-bit product, exact, without BigInt (16-bit limbs keep every partial below 2^53).
function mulhi(a, b, signed) {
  const ua = a >>> 0, ub = b >>> 0;
  const al = ua & 0xFFFF, ah = ua >>> 16, bl = ub & 0xFFFF, bh = ub >>> 16;
  const mid = ah * bl + al * bh + ((al * bl) >>> 16);                // < 2^34
  let hi = ah * bh + Math.floor(mid / 65536);                        // unsigned high word, < 2^32
  if (signed) { if (a < 0) hi -= ub; if (b < 0) hi -= ua; }
  return hi | 0;
}

// The hook table: a Map (address -> fn) that also keeps one flag per RAM word, so run() looks a pc up only where a hook
// may be. Addresses above 2^31 are heap numbers to V8, and a Map lookup per block on them was a measurable share of a
// game frame. gen counts every change: compiled blocks end before a hook address, so any change retires them.
class HookMap extends Map {
  constructor() { super(); this.flag = new Uint8Array(0x80000); this.gen = 0; }
  set(k, v) { const p = k & 0x1FFFFFFF; if (p < 0x200000) this.flag[p >> 2] = 1; this.gen++; return super.set(k, v); }
  delete(k) { this.gen++; return super.delete(k); }                  // the flag stays: a stale flag only costs a lookup
  clear() { this.flag.fill(0); this.gen++; super.clear(); }
}

// Guest registers as JS locals inside a block (bug 38, 2026-10-20): r[k] -> rk, loaded once at entry, every register the
// block writes stored back before each way out (return, the end) and before each device accessor call (a device handler
// sees the same r[] as before); around exec() (div, lwl/lwr, the rare paths) all of them are stored and reloaded, since
// exec reads and writes r[] itself. r0 reads as 0 (nothing ever writes it: set() skips rd 0).
// The general registers exec(i) can write (MIPS I encodings): rd for SPECIAL ALU ops and jalr, ra for jal/bltzal/bgezal,
// rt for immediates, loads and mfc/cfc; none for stores, branches, mult/div, mthi/mtlo, cop moves to the coprocessor and
// lwc/swc. null when unsure.
function mipsExecWrites(i) {
  const op = i >>> 26, rs = (i >>> 21) & 31, rt = (i >>> 16) & 31, rd = (i >>> 11) & 31, f = i & 63;
  if (op === 0) return [0x08, 0x0C, 0x0D, 0x11, 0x13, 0x18, 0x19, 0x1A, 0x1B].includes(f) ? [] : [rd];
  if (op === 1) return rt & 0x10 ? [31] : [];
  if (op === 2 || (op >= 4 && op <= 7)) return [];
  if (op === 3) return [31];
  if (op >= 8 && op <= 15) return [rt];
  if (op >= 16 && op <= 19) return rs === 0 || rs === 2 ? [rt] : rs === 4 || rs === 6 ? [] : null;
  if (op >= 32 && op <= 38) return [rt];
  if ((op >= 40 && op <= 46) || (op >= 48 && op <= 51) || (op >= 56 && op <= 59)) return [];
  return null;
}
function mipsJitLocals(body, shared, trim) {
  const used = new Set(), wr = new Set();
  body.replace(/(?<![\w.$])r\[(\d+)\](=(?!=))?/g, (m, k, w) => { k = +k; if (k) { used.add(k); if (w) wr.add(k); } return m; });
  if (!used.size) return {body, pro: ''};
  const flush = [...wr].map(k => 'r[' + k + ']=r' + k + ';').join(''), all = [...used].map(k => 'r[' + k + ']=r' + k + ';').join(''),
    reload = [...used].map(k => 'r' + k + '=r[' + k + '];').join('');
  body = body.replace(/vm\.exec\((-?\d+)\);/g, (m, i) => '\u0001vm.exec(' + i + ');\u0004');
  body = body.replace(/((?:(?<![\w.$])r\[\d+\]=)?vm\.(?:lb|lh|lw|lbu|lhu|sb|sh|sw)\()/g, '\u0002$1');
  body = body.replace(/return;/g, '\u0003');
  body = body.replace(/(?<![\w.$])r\[(\d+)\]/g, (m, k) => k === '0' ? '0' : 'r' + k);
  // shared (bug 38): every way out breaks to one store-back after the block instead of carrying its own copy of it (a
  // block with 25 live registers repeated them at each store's two exits: ~30 KB of JS for one hot block); and a device
  // call or exec() stores only the registers written earlier in the block's text (it runs in text order with forward exits
  // only, so a local not written above still equals r[]; the set only grows, since the store-backs and reloads above sit
  // on conditional paths)
  // After exec() only the register its encoding writes is reloaded (mipsExecWrites; null = unknown: all of them).
  if (shared) {
    const parts = body.split(/([\u0001-\u0004])/), out = [], dirty = new Set(), rl = [];
    body.replace(/vm\.exec\((-?\d+)\);/g, (m, i) => { const w = mipsExecWrites(+i >>> 0);
      rl.push(w === null || !trim ? reload : w.filter(k => k && used.has(k)).map(k => 'r' + k + '=r[' + k + '];').join('')); return m; });
    const st = e => !trim ? (e ? all : flush) : [...dirty].map(k => 'r[' + k + ']=r' + k + ';').join('');   // trim off: as before
    for (const pt of parts) {
      if (pt === '\u0001' || pt === '\u0002') out.push(st(pt === '\u0001'));
      else if (pt === '\u0004') out.push(rl.shift());
      else if (pt === '\u0003') out.push('{q=1;break X;}');
      else { pt.replace(/(?<![\w.$])r(\d+)=(?!=)/g, (m, k) => { dirty.add(+k); return m; }); out.push(pt); }
    }
    return {body: 'X:{' + out.join('') + '}' + flush + 'if(q)return;', pro: 'let q=0,' + [...used].map(k => 'r' + k + '=r[' + k + ']').join(',') + ';'};
  }
  body = body.split('\u0001').join(all).split('\u0004').join(reload).split('\u0002').join(flush);
  body = body.split('\u0003').join(flush + 'return;') + flush;
  return {body, pro: 'let ' + [...used].map(k => 'r' + k + '=r[' + k + ']').join(',') + ';'};
}

class MipsVM {
  constructor(ram) {                       // ram: Uint8Array of 2 MB (0x80000000 image)
    this.ram = ram; this.dv = new DataView(ram.buffer, ram.byteOffset, ram.byteLength);
    this.ram32 = (ram.byteOffset & 3) === 0 ? new Int32Array(ram.buffer, ram.byteOffset, ram.byteLength >> 2) : null;
    this.spad = new Uint8Array(0x400); this.sv = new DataView(this.spad.buffer);
    this.io = new Uint8Array(0x2000); this.iov = new DataView(this.io.buffer); this.io16 = new Uint16Array(this.io.buffer);   // 0x1F801000 I/O: plain storage, touches counted
    this.ioTouch = new Map(); this.iov.setUint32(0x814, 0x1C000000, true);
    this.cycles = 0; this.tim = [0, 1, 2].map(() => ({ base: 0, mode: 0, target: 0, seenT: false, seenO: false }));
    this.sio = { seq: 0, sel: false, port: 0, rx: null, irq: false, ackDue: false, mc: null }; this.pad = 0xFFFF;
    this.mcd = null; this.mcdFlag = 0x08; this.mcdWrites = 0; this._sioAt = Infinity; this.mcd2 = null; this.mcdFlag2 = 0x08;   // mcd2: the card in slot 2 (bu10), same rules   // _sioAt: cycle of the card's pending /ACK (IRQ7)
    this.loadDelay = true; this._ldR = 0; this._ldOld = 0; this._jhz = 0;   // R3000 load delay (run, _jitCompile): _ldR = register a load just wrote, _ldOld = its value before   // memory card in slot 1 (bu00): a 128 KB image or null (no card); flag bit 3 = not written since power-on
    this.cop0 = new Int32Array(32); this.exc = null; this.inDelay = false;
    this.rom = null;                       // optional BIOS image (Uint8Array 512 KB) mapped at 0x1FC00000, read-only
    this.r = new Int32Array(32); this.hi = 0; this.lo = 0; this.pc = 0; this.steps = 0;
    this.hooks = new HookMap();            // address -> fn(vm), called instead of running the code there (a hook that returns true only watches: the code runs after it; one that sets vm.halt ends run() there)
    // Every field exists from the start: fields added later change the object's hidden class and make V8 deoptimise run/exec.
    this.delay = null; this._delaySlot = false; this.romv = null; this.prof = null;
    this.vblankPc = 0; this.vblankEvery = 0; this.nextVb = null; this._vbArmed = false; this.vblanks = 0;
    this.evAt = Infinity; this.evFn = null; this._dicr = 0; this.biu = null;   // one timed device event (gvmcd.js: CD-ROM responses and sectors), by cycle
    this.jit = false; this._jc = new Map(); this._jh = -1; this._rtNext = 0;   // block compiler (jitBlock), off unless the owner turns it on
    this._ja = new Array(0x80000).fill(null); this._jt = new Uint8Array(0x80000); this._cold = false; this.jitTier = 4;   // _jt: entries seen per RAM word before its block compiles (jitTier); _cold: interpreting a cold block, ask again after the next branch
    this._jcode = new Uint8Array(0x80000); this._jw = 0;   // _jcode: RAM words holding compiled code (per word: a store next to code, e.g. data in the same 256 bytes, no longer moves the epoch); _jw: code-write epoch (jitBlock)   // compiled blocks by RAM word (pc & 0x1FFFFF) >> 2; _jc keeps the rest
    this.idleAt = -1; this.idleFn = null;  // an idle loop the owner can fast-forward (idleFn(vm, maxSteps)) on clock VBlanks
    this.gte = new (typeof GTE !== 'undefined' ? GTE : require('./gte.js').GTE)();
  }
  gteSet(k, v) { this.gte.set(k, v); }
  gteGet(k) { return this.gte.get(k); }
  _m(a) {
    a >>>= 0;
    const p = a & 0x1FFFFFFF;
    if (p < 0x200000) return [this.dv, p];
    // the 2 MB of RAM repeats through the first 8 MB (RAM_SIZE 0x1F801060 = 0xB88, set by the BIOS): 4/0's arrival
    // uploads from 0x80200000 (fork tools/vm/arrcrash.js), which the console reads as 0x80000000
    if (p < 0x800000) return [this.dv, p & 0x1FFFFF];
    if (p >= 0x1F800000 && p < 0x1F800400) return [this.sv, p - 0x1F800000];
    if (this.rom && p >= 0x1FC00000 && p < 0x1FC80000) { if (!this.romv) this.romv = new DataView(this.rom.buffer, this.rom.byteOffset, this.rom.byteLength); return [this.romv, p - 0x1FC00000]; }
    if (p >= 0x1F801000 && p < 0x1F803000) { const k = p & ~0xF; this.ioTouch.set(k, (this.ioTouch.get(k) || 0) + 1); return [this.iov, p - 0x1F801000]; }
    if (a >= 0xFFFE0000 && a < 0xFFFE0200) { if (!this.biu) this.biu = new DataView(new ArrayBuffer(0x200)); return [this.biu, a - 0xFFFE0000]; }   // cache control (BIU 0xFFFE0130): plain storage, the BIOS writes it on FlushCache
    throw new Error(`mipsvm: access outside RAM 0x${a.toString(16)} at pc 0x${this.pc.toString(16)}`);
  }
  // RAM (the common case) goes straight to the DataView; everything else through _m and the I/O model.
  lw(a) { if (a & 3) throw new Error('unaligned lw'); const p = a & 0x1FFFFFFF; if (p < 0x200000) return this.dv.getInt32(p, true);
    const [d, o] = this._m(a); if (d === this.iov) this._ioRead(o); return d.getInt32(o, true); }
  lh(a) { const p = a & 0x1FFFFFFF; if (p < 0x200000) return this.dv.getInt16(p, true); const [d, o] = this._m(a); if (d === this.iov) this._ioRead(o); return d.getInt16(o, true); }
  lhu(a) { const p = a & 0x1FFFFFFF; if (p < 0x200000) return this.dv.getUint16(p, true); const [d, o] = this._m(a); if (d === this.iov) this._ioRead(o); return d.getUint16(o, true); }
  lb(a) { const p = a & 0x1FFFFFFF; if (p < 0x200000) return this.dv.getInt8(p); const [d, o] = this._m(a); if (d === this.iov) this._ioRead(o); return d.getInt8(o); }
  lbu(a) { const p = a & 0x1FFFFFFF; if (p < 0x200000) return this.ram[p]; const [d, o] = this._m(a); if (d === this.iov) this._ioRead(o); return d.getUint8(o); }
  sw(a, v) {
    if (this.cop0[12] & 0x10000) return;   // SR IsC: cache isolated, stores hit the cache, not RAM (BIOS FlushCache)
    const p = a & 0x1FFFFFFF; if (p < 0x200000) { this.dv.setInt32(p, v, true); return; }
    const [d, o] = this._m(a);
    if (d === this.iov && o === 0x70) v &= d.getInt32(o, true);          // I_STAT: writing 0 acknowledges
    d.setInt32(o, v, true);
    if (d === this.iov) this._ioWrite(o);
  }
  // Hardware the AI never observes except through "is it done yet": DMA transfers complete at once,
  // the GPU always reports ready. Picture output is not modelled.
  _ioWrite(o) {
    if (o >= 0x100 && o < 0x130) {
      const n = (o - 0x100) >> 4, r = o & 0xC, T = this.tim[n], v = this.iov.getUint16(o & ~3, true);
      if (r === 0) T.base = this.cycles - v * this._tdiv(n, T.mode);
      if (r === 4) { T.mode = v; T.base = this.cycles; T.seenT = T.seenO = false; }
      if (r === 8) { T.target = v; }
      return;
    }
    if (o >= 0x40 && o < 0x50) { this._sioWrite(o & ~1); return; }
    if (o >= 0x80 && o < 0xF0 && (o & 0xF) === 8) {                                                                   // DMA CHCR: start/busy clear
      const was = this.iov.getUint32(o, true);
      this.iov.setUint32(o, was & ~0x11000000, true);
      // Completion interrupt (DICR 0x1F8010F4) when the channel's enable and the master enable are set: libspu's
      // SpuIsTransferCompleted waits on it (the SPU sound bank upload of a room change). Only transfers that were
      // actually started raise it.
      const ch = (o - 0x88) >> 4, d = this.iov.getUint32(0xF4, true);
      if ((was & 0x01000000) && (d & (1 << (16 + ch))) && (d & 0x800000)) { this._dicr = (d | (1 << (24 + ch)) | 0x80000000) >>> 0; this.iov.setUint32(0xF4, this._dicr, true); this.irq(3); }
    }
    if (o === 0xF4) {                                                                                                  // DICR: writing 1 to a flag acknowledges it
      const v = this.iov.getUint32(0xF4, true), f = (this._dicr >>> 24) & ~(v >>> 24) & 0x7F;
      const nv = (v & 0x00FFFFFF) | (f << 24); this._dicr = nv;
      this.iov.setUint32(0xF4, (nv | ((nv & 0x8000) || ((nv & 0x800000) && (f & (nv >>> 16) & 0x7F)) ? 0x80000000 : 0)) >>> 0, true);
    }
    if (o === 0x814) this.iov.setUint32(o, 0x1C000000, true);                                                            // GPUSTAT: ready
  }
  sh(a, v) {
    if (this.cop0[12] & 0x10000) return;   // SR IsC: cache isolated, stores hit the cache, not RAM (BIOS FlushCache)
    const p = a & 0x1FFFFFFF; if (p < 0x200000) { this.dv.setInt16(p, v, true); return; }
    const [d, o] = this._m(a);
    if (d === this.iov && o === 0x70) v &= d.getInt16(o, true);
    d.setInt16(o, v, true);
    if (d === this.iov) this._ioWrite(o & ~3);
  }
  // Raise an interrupt line (0 = VBlank). It is taken at the next instruction boundary outside a
  // delay slot when I_MASK and SR allow it, through the kernel's own exception handler.
  irq(bit) { this.iov.setUint16(0x70, this.iov.getUint16(0x70, true) | (1 << bit), true); }
  // a device store that cannot write RAM, so cannot change code (pad/SIO, I_STAT/I_MASK, timers, GPU GP0/GP1, SPU
  // registers; the SPU's RAM transfer is DMA 4): the generated stores move the code epoch only for the rest (DMA,
  // CD, the RAM mirrors, memory control), bug 38
  _devSafe(a) { const p = (a & 0x1FFFFFFF) - 0x1F801000; return (p >= 0x40 && p < 0x50) || (p >= 0x70 && p < 0x78) || (p >= 0x100 && p < 0x130) || (p >= 0x810 && p < 0x818) || (p >= 0xC00 && p < 0x1000); }
  _jx(a) { const p = a & 0x1FFFFFFF; if (p >= 0x200000 ? (p & 0x1FFFFC00) !== 0x1F800000 : this._jcode[p >> 2] !== 0) this._jw++; return a; }   // exec's memory access at a: device / code word -> epoch (the scratchpad never holds code: lwc2/swc2 there were 8k bumps a frame)
  _irqPending() {
    return (this.io16[0x38] & this.io16[0x3A]) !== 0 && (this.cop0[12] & 0x401) === 0x401;   // I_STAT & I_MASK (little-endian host)
  }
  sb(a, v) { if (this.cop0[12] & 0x10000) return; const p = a & 0x1FFFFFFF; if (p < 0x200000) { this.ram[p] = v; return; } const [d, o] = this._m(a); d.setInt8(o, v); if (d === this.iov) this._ioWrite(o); }

  // SIO0 with a digital pad on port 1 (buttons in this.pad, raw active-low word) and nothing on port 2.
  // Enough of the protocol for the libetc/libapi pad reader: 01 42 00 00 00 -> FF 41 5A lo hi, /ACK + IRQ7
  // after every byte but the last.
  // Root counters 0-2 driven by this.cycles (2 per instruction). Only the sources the code has used
  // are rated: sysclock, sysclock/8 (T2 bit 9), hblank (T1, 2146 cycles).
  _tdiv(n, m) { return n === 2 ? ((m & 0x200) ? 8 : 1) : n === 1 && (m & 0x100) ? 2146 : 1; }
  _tRaw(n) { const T = this.tim[n]; return Math.floor((this.cycles - T.base) / this._tdiv(n, T.mode)); }
  _ioRead(o) {
    if ((o & ~3) === 0x70 && this.sio.ackDue) { this.sio.ackDue = false; this.irq(7); }
    if (o >= 0x40 && o < 0x50) return this._sioRead(o);
    if (o >= 0x100 && o < 0x130) {
      const n = (o - 0x100) >> 4, r = o & 0xC, T = this.tim[n], v = this.iov;
      const raw = this._tRaw(n), tgt = T.target & 0xFFFF;
      let val, reached, over;
      if ((T.mode & 8) && tgt) { val = raw % (tgt + 1); reached = raw >= tgt; over = false; }
      else { val = raw & 0xFFFF; reached = tgt > 0 && raw >= tgt; over = raw > 0xFFFF; }
      if (r === 0) v.setUint16(o & ~3, val, true);
      if (r === 4) { v.setUint16(o & ~3, (T.mode & 0x3FF) | 0x400 | (reached && !T.seenT ? 0x800 : 0) | (over && !T.seenO ? 0x1000 : 0), true);
        if (reached) T.seenT = true; if (over) T.seenO = true; }
    }
  }
  _sioRead(o) {
    const v = this.iov, S = this.sio;
    if (o === 0x44 || o === 0x45) v.setUint16(0x44, 0x5 | (S.rx !== null ? 2 : 0) | (S.irq ? 0x200 : 0), true);
    if (o === 0x40) { v.setUint32(0x40, S.rx === null ? 0xFF : S.rx, true); S.rx = null; }
  }
  _sioWrite(o) {
    const v = this.iov, S = this.sio;
    if (o === 0x4A || o === 0x48) {
      const c = v.getUint16(0x4A, true);
      if (c & 0x40) { S.seq = 0; S.irq = false; S.rx = null; S.mc = null; this._sioAt = Infinity; }
      if (c & 0x10) S.irq = false;
      S.sel = (c & 2) !== 0; S.port = (c >> 13) & 1; if (!S.sel) { S.seq = 0; S.mc = null; this._sioAt = Infinity; }
    } else if (o === 0x40) {
      const b = v.getUint8(0x40);
      let rx = 0xFF, ack = false, card = false;
      if (S.sel && S.mc !== null && (S.mc.p | 0) === S.port) { const a = this._mcByte(S.mc, b); rx = a & 0xFF; ack = a > 0xFF; card = true; }
      else if (S.sel && S.port === 0 && S.seq === 0 && b === 0x81) { if (this.mcd !== null) { S.mc = {k: 1, cmd: 0, msb: 0, lsb: 0, chk: 0, last: 0, buf: null}; ack = card = true; } S.seq = -2; }
      else if (S.sel && S.port === 1 && b === 0x81 && S.mc === null && this.mcd2 !== null) { S.mc = {k: 1, cmd: 0, msb: 0, lsb: 0, chk: 0, last: 0, buf: null, p: 1}; ack = card = true; }   // slot 2: a card only (no pad there)
      else if (S.sel && S.port === 0 && S.seq >= 0) {
        const btn = this.pad & 0xFFFF;
        switch (S.seq) {
          case 0: if (b === 0x01) { ack = true; } else S.seq = -2; break;
          case 1: if (b === 0x42) { rx = 0x41; ack = true; } else S.seq = -2; break;
          case 2: rx = 0x5A; ack = true; break;
          case 3: rx = btn & 0xFF; ack = true; break;
          case 4: rx = btn >> 8; break;
        }
        S.seq++;
      }
      S.rx = rx;
      // /ACK lands a few us later: on the next I_STAT poll. It raises IRQ7 only with JOY_CTRL bit 12 (ACK interrupt enable):
      // libcard's patched handler (kernel 0x3554) returns without acknowledging an IRQ7 its driver state did not ask for
      // A card's /ACK comes on the clock instead, one byte time later (8 bits at 250 kHz, run()): OpenBIOS's card handler
      // reads I_STAT after sending and acknowledges IRQ7 itself before returning, so an /ACK raised by that read is lost and
      // the transfer stalls until the VBlank watchdog (firstStageCardAction) aborts it with EvSpTIMOUT
      if (ack && (v.getUint16(0x4A, true) & 0x1000)) { if (card) this._sioAt = this.cycles + 1100; else { S.irq = true; S.ackDue = true; } }
    }
  }

  // One byte of a memory-card transfer (psx-spx "Memory Card Read/Write Commands"): returns the reply byte, + 0x100 when
  // the card pulls /ACK (every byte but the last). Sector = 128 bytes, 1024 sectors; checksum = MSB ^ LSB ^ data.
  _mcByte(M, b) {
    const k = M.k++, A = 0x100, last = M.last, P2 = M.p === 1, D = P2 ? this.mcd2 : this.mcd; M.last = b;
    if (D === null) return 0xFF;   // pulled out mid-transfer: no reply, no /ACK (as a real card)
    if (k === 1) { M.cmd = b; const F = P2 ? this.mcdFlag2 : this.mcdFlag; return b === 0x52 || b === 0x57 || b === 0x53 ? F | A : F; }
    if (k === 2) return 0x5A | A;
    if (k === 3) return 0x5D | A;
    if (M.cmd === 0x53) return [0x5C, 0x5D, 0x04, 0x00, 0x00, 0x80][k - 4] | (k < 9 ? A : 0);
    if (k === 4) { M.msb = b; return 0x00 | A; }
    if (k === 5) { M.lsb = b; M.chk = M.msb ^ b; return M.msb | A; }
    const sec = (M.msb << 8 | M.lsb), bad = sec > 0x3FF, o = (sec & 0x3FF) * 128;
    if (M.cmd === 0x52) {
      if (k === 6) return 0x5C | A;
      if (k === 7) return 0x5D | A;
      if (bad) return 0xFF;                                                 // bad sector: the card stops after the acks
      if (k === 8) return M.msb | A;
      if (k === 9) return M.lsb | A;
      if (k < 138) { const d = D[o + k - 10]; M.chk ^= d; return d | A; }
      if (k === 138) return M.chk | A;
      return 0x47;
    }
    // write
    if (k < 134) { (M.buf ??= new Uint8Array(128))[k - 6] = b; M.chk ^= b; return last | A; }
    if (k === 134) { M.ok = b === M.chk; return last | A; }
    if (k === 135) return 0x5C | A;
    if (k === 136) return 0x5D | A;
    if (bad) return 0xFF;
    if (!M.ok) return 0x4E;
    D.set(M.buf, o); if (P2) this.mcdFlag2 = 0; else this.mcdFlag = 0; this.mcdWrites++; return 0x47;
  }

  // Load delay. The instruction after a load (lb/lh/lwl/lw/lbu/lhu/lwr) still reads the register's old value; lwl/lwr
  // there merge with the new one, and an instruction that writes the register itself wins over the load. GCC never relies
  // on it, the kernel does: libcard's card handler (kernel 0x35B4: lw k0,0x4C38(k0); move at,k0 needs the old k0 = 0).
  // The interpreter does it exactly (run); the block compiler leaves the kernel to it and never compiles a load whose
  // next instruction touches its register (_jitCompile).
  _gprDst(i) {
    const op = i >>> 26;
    if (op === 0) { const f = i & 63; return f === 0x08 || (f >= 0x0C && f <= 0x0D) || f === 0x11 || f === 0x13 || (f >= 0x18 && f <= 0x1B) ? 0 : (i >>> 11) & 31; }
    if (op === 1) return ((i >>> 16) & 0x1E) === 0x10 ? 31 : 0;
    if (op === 3) return 31;
    if ((op >= 8 && op <= 15) || (op >= 32 && op <= 38)) return (i >>> 16) & 31;
    if ((op === 16 || op === 18) && (((i >>> 21) & 31) === 0 || ((i >>> 21) & 31) === 2)) return (i >>> 16) & 31;
    return 0;
  }
  _gprSrc(i, g) {   // does instruction i read register g (g != 0)
    const op = i >>> 26, rs = (i >>> 21) & 31, rt = (i >>> 16) & 31;
    if (op === 0) { const f = i & 63; if (f <= 3) return rt === g; if (f === 0x0C || f === 0x0D || f === 0x10 || f === 0x12) return false; if (f === 0x08 || f === 0x09 || f === 0x11 || f === 0x13) return rs === g; return rs === g || rt === g; }
    if (op === 1 || op === 6 || op === 7 || (op >= 8 && op <= 14) || op === 50 || op === 58) return rs === g;
    if (op === 4 || op === 5 || (op >= 40 && op <= 46)) return rs === g || rt === g;
    if (op >= 32 && op <= 38) return rs === g || ((op === 34 || op === 38) && rt === g);
    if ((op === 16 || op === 18) && (rs === 4 || rs === 6)) return rt === g;
    return false;
  }
  _ldHaz(i, j) {    // load i followed by j: j reads or writes the loaded register (lwl/lwr after it excepted)
    const op = i >>> 26; if (op < 32 || op > 38 || op === 34 || op === 38) return false;
    const g = (i >>> 16) & 31; if (g === 0) return false;
    const oj = j >>> 26; if ((oj === 34 || oj === 38) && ((j >>> 16) & 31) === g) return false;
    return this._gprSrc(j, g) || this._gprDst(j) === g;
  }

  // Call a game function: a0..a3 = args, extra args go on the stack. Returns v0.
  call(fn, args = [], sp = 0x801FFF00, maxSteps = 5e6) {
    const r = this.r; r.fill(0);
    r[29] = sp; r[31] = 0x0BADC0DE | 0;    // $ra sentinel: returning there ends the call
    args.forEach((v, i) => { if (i < 4) r[4 + i] = v; else this.sw(sp + 16 + 4 * (i - 4), v); });
    this.pc = fn >>> 0; this.delay = null; this._rtNext = 0;
    this.run(0x0BADC0DE, maxSteps);
    return r[2];
  }

  // Resume from the current pc/registers until pc reaches stopPc (not executed). Hooks replace the
  // function at their address: the hook runs, then execution returns to $ra.
  run(stopPc, maxSteps = 5e6, leave = false) {   // leave: start at stopPc and run until it comes round again
    const r = this.r; stopPc >>>= 0; this.steps = 0; this._rtNext = 0; let hold = 0; this._jw++;   // the host may have written RAM between runs
    let skip = this._noHook ?? null; this._noHook = null;                // resuming at a hook that halted: not again
    let delayTarget = this.delay ?? null; this._cold = false; this._ldR = 0;
    while (true) {
      if (this.pc === stopPc && delayTarget === null && !leave) { this.delay = null; return; }
      leave = false; if (this.prof) this.prof(this.pc);                  // optional per-instruction profiler callback
      if (delayTarget === null) {
        if (this.rtVb) {                                                  // wall-clock VBlank, 59.94 Hz, checked every 1024 steps; one per check, a backlog over 200 ms is dropped
          if (this.steps >= this._rtNext) { this._rtNext = this.steps + 1024; const t = performance.now(); if (t >= this.nextVbT) { if (t - this.nextVbT > 200) this.nextVbT = t; this.irq(0); this.vblanks = (this.vblanks || 0) + 1; this.nextVbT += 1000 / 59.94; if (this.onVb) { this.onVb(); this._jw++; } } }
        } else if (this.vblankEvery) {                                           // clock-driven VBlank (cycles), instead of at the VSync poll
          if (this.cycles >= (this.nextVb ??= this.cycles + this.vblankEvery)) {
            this.irq(0); this.vblanks = (this.vblanks || 0) + 1; this.nextVb += this.vblankEvery;
            if (this.vbWall) this.nextVbT += 1000 / 59.94;
            if (this.onVb) { this.onVb(); this._jw++; }                                // an optional per-VBlank callback (gvmworker: the sound)
          } else if (this.vbWall && this.steps >= this._rtNext) {        // vbWall: or at its wall-clock time, whichever comes first
            this._rtNext = this.steps + 1024; const t = performance.now();
            if (t >= this.nextVbT) {
              if (t - this.nextVbT > 200) this.nextVbT = t;
              this.irq(0); this.vblanks = (this.vblanks || 0) + 1; this.nextVb = this.cycles + this.vblankEvery; this.nextVbT += 1000 / 59.94;
              if (this.onVb) { this.onVb(); this._jw++; }
            }
          }
        } else if (this.pc === this.vblankPc) {                                  // the game is waiting for VBlank: let one arrive
          if (this._vbArmed && !this._irqPending()) { this.irq(0); this.vblanks = (this.vblanks || 0) + 1; this._vbArmed = false;
            if (this.onVb) { this.onVb(); this._jw++; } }                               // (was missing: VBPAD runs under VBPOLL never set the pad, 2026-10-11)
          else this._vbArmed = true;                                      // next visit (after one poll) raises it
        }
        if (this.cycles >= this.evAt) { this.evFn(); this._jw++; }
        if (this.cycles >= this._sioAt) { this._sioAt = Infinity; this.sio.irq = true; this.irq(7); }
        if (this._irqPending()) { this._cold = false; this._ldR = 0; this.inDelay = false; this.exception(0); this.pc = this.exc; this.exc = null; continue; }
        if (this.pc === this.idleAt && this.vblankEvery && !this.rtVb) { this.idleFn(this, maxSteps); this._jw++; }
      }
      const hp = this.pc & 0x1FFFFFFF;
      const h = this.hooks.size === 0 || (hp < 0x200000 && this.hooks.flag[hp >> 2] === 0) ? undefined : this.hooks.get(this.pc);
      if (h !== undefined && delayTarget === null) {
        if (skip === this.pc) skip = null;
        else {
          const hr = h(this); this._jw++;
          // a hook may end the run here (v.halt): a second frame boundary, e.g. a menu's own loop head
          if (this.halt) { this.halt = false; this._noHook = this.pc; this.delay = null; return; }
          if (hr !== true) { this.pc = r[31] >>> 0; this._cold = false; this._ldR = 0; continue; }
        }
      }
      // hold: after a block is refused, interpret past it before asking again; asking at every following pc compiled a new
      // block at each instruction of it (~7 a frame, 6 % of 12/10's VM time, bug 38). Same state either way.
      if (this.jit && delayTarget === null && this.prof === null && this.steps >= hold && !this._cold && this._ldR === 0) {   // a compiled block (jitBlock), when nothing can land inside it
        const b = this.jitBlock(this.pc);
        if (b !== null) {
          const n = b.n, c = this.cycles + 2 * n, ds = (stopPc - this.pc) >>> 0, dv = (this.vblankPc - this.pc) >>> 0;
          if (this.steps + n <= maxSteps && c < this.evAt && c < this._sioAt && !(this.cop0[12] & 0x10000) &&
              (this.rtVb || !this.vblankEvery || c < (this.nextVb ?? Infinity)) &&
              !(ds > 0 && ds <= b.span) &&
              !(this.vblankPc && !this.rtVb && !this.vblankEvery && dv > 0 && dv <= b.span)) {
            b.fn(this, r, this.dv, mulhi, this.sv);
            // chain (bug 38): straight on to the next block while the top of this loop would do nothing there. Every test
            // below that could matter breaks out to it instead, so a break is always safe; the successor is cached per block
            // (cb.nx/cb.nb) and trusted only at the current code epoch and hook generation, else jitBlock decides as before.
            if (this.jitChain !== false) {
              let cb = b;
              // the run's mode in locals (nothing a block runs changes them: they move in hooks, onVb, evFn, idleFn and
              // the host, all at the loop top); the clocks, epoch, hook table and pending irq are read live as before
              const idleAt = this.idleAt, rt = this.rtVb, rtw = rt || this.vbWall, vbe = this.vblankEvery, vpc = this.vblankPc,
                vpoll = vpc && !rt && !vbe, hk = this.hooks, io16 = this.io16, c0 = this.cop0, dv = this.dv, sv = this.sv;
              for (;;) {
                const pc = this.pc, cyc = this.cycles, ev = this.evAt;
                if (pc === stopPc || pc === idleAt || cyc >= ev || cyc >= this._sioAt || ((io16[0x38] & io16[0x3A]) !== 0 && (c0[12] & 0x401) === 0x401)) break;
                if (rtw) { if (this.steps >= this._rtNext) break; }
                if (vbe) { if (!(cyc < this.nextVb)) break; }
                else if (!rt && pc === vpc) break;
                const hq = pc & 0x1FFFFFFF;
                if (hk.size !== 0 && (hq >= 0x200000 || hk.flag[hq >> 2] !== 0)) break;
                let nb = cb.nx === pc ? cb.nb : null;
                if (nb === null || nb.ep !== this._jw || nb.g !== hk.gen) { nb = this.jitBlock(pc); if (nb === null) break; cb.nx = pc; cb.nb = nb; }
                const m = nb.n, c2 = cyc + 2 * m, ds2 = (stopPc - pc) >>> 0, dv2 = (vpc - pc) >>> 0;
                if (!(this.steps + m <= maxSteps && c2 < ev && !(c0[12] & 0x10000) &&
                    (rt || !vbe || c2 < this.nextVb) &&
                    !(ds2 > 0 && ds2 <= nb.span) &&
                    !(vpoll && dv2 > 0 && dv2 <= nb.span))) break;
                nb.fn(this, r, dv, mulhi, sv); cb = nb;
              }
            }
            continue;
          }
          hold = this.steps + n;
        }
      }
      // A caller that catches the step limit and runs on (census.js slices) resumes here: keep a pending branch, or the
      // delay slot runs and the jump is lost (2/12's LZSS decode of rec 0x1C dropped a bne at 800177D4 this way; fork fix).
      if (++this.steps > maxSteps) { this.delay = delayTarget; throw new Error('mipsvm: step limit at pc 0x' + (this.pc >>> 0).toString(16) + ' ra 0x' + (r[31] >>> 0).toString(16) + ' I_STAT ' + this.io16[0x38].toString(16) + ' I_MASK ' + this.io16[0x3A].toString(16) + ' SR ' + (this.cop0[12] >>> 0).toString(16)); }
      this.cycles += 2;
      const pp = this.pc & 0x1FFFFFFF;
      // an instruction outside RAM: a device read could write RAM (epoch); the RAM mirrors and the BIOS ROM cannot (2254 of
      // 3/1's 2480 epoch moves a frame were these, each one revalidating every block run after it: bug 38)
      const ins = (this.ram32 !== null && pp < 0x200000 ? this.ram32[pp >> 2] : ((pp < 0x800000 || (pp >= 0x1FC00000 && pp < 0x1FC80000) ? 0 : this._jw++), this.lw(this.pc))) >>> 0;
      const next = delayTarget !== null ? delayTarget : (this.pc + 4) >>> 0;
      delayTarget = null;
      this.inDelay = this._delaySlot === true; this._delaySlot = false;
      let lr = this._ldR, lnv = 0, ldt = 0, pre = 0;
      if (lr !== 0) { lnv = r[lr]; this._ldR = 0; const o = ins >>> 26; if (!((o === 34 || o === 38) && ((ins >>> 16) & 31) === lr)) r[lr] = this._ldOld; }
      if (this.loadDelay !== false) { const o = ins >>> 26; if (o >= 32 && o <= 37 && o !== 34) { ldt = (ins >>> 16) & 31; pre = ldt === lr ? lnv : r[ldt]; } }
      const br = this.exec(ins);           // returns branch target (taken) or undefined
      if (lr !== 0 && this._gprDst(ins) !== lr) r[lr] = lnv;                      // the earlier load lands now
      if (ldt !== 0) { this._ldR = ldt; this._ldOld = pre; }
      if (this.exc !== null) { this.pc = this.exc; this.exc = null; delayTarget = null; this._cold = false; this._ldR = 0; continue; }
      if (br !== undefined) {
        this._delaySlot = true;              // run the delay slot, then jump
        this.pc = (this.pc + 4) >>> 0; delayTarget = br >>> 0; continue;
      }
      this.pc = next; if (this.inDelay) this._cold = false;   // a branch has landed: a block start again
    }
  }

  // ---- block compiler ----
  // A block is a straight run of RAM instructions up to and including a branch and its delay slot (or 96 instructions),
  // translated to one JS function that V8 compiles to machine code. It does exactly what run() + exec() do for those
  // instructions: the same register and memory effects, cycles += 2 and steps += 1 per instruction (written back before
  // every device access, so timers and the SPU see the interpreter's clock). run() only enters a block when no boundary
  // inside it can matter: no device event, clock VBlank, stop pc, VBlank-poll pc or hook falls inside, the cache is not
  // isolated and the step limit is not crossed. A device access that raises an interrupt or pulls the next device event
  // inside the block, or a store into the block's own code, leaves at the next boundary. Stoppers (COP0, syscall, break,
  // anything exec() would throw on) end the block before them and run in the interpreter. Blocks are keyed by pc and
  // compared word by word with RAM on every entry, so code loaded later (overlays, CD loads) is recompiled.
  jitBlock(pc) {
    const g = this.hooks.gen;
    if (g !== this._jh) { this._jc.clear(); this._jh = g; }           // blocks of an older hook table are not reused (b.g)
    const pp = pc & 0x1FFFFFFF, ram = pp < 0x200000;
    let b = ram ? this._ja[pp >> 2] : this._jc.get(pc);
    if (b !== null && b !== undefined && b.pc === pc && b.g === g) {
      if (b.fn === null) return null;
      if (b.ep === this._jw) return b;                                  // nothing could have written its code since the last check
      const w = b.w, o = b.o, m = this.ram32;
      let k = 0; for (; k < w.length; k++) if (m[o + k] !== w[k]) break;
      if (k === w.length) { b.ep = this._jw; return b; }
    }
    // tier: a block compiles at its jitTier-th entry; until then the interpreter runs it (same state either way). Most
    // blocks first met after the warm-up run a handful of times, and a compile costs ~1.7 ms (new Function ~1.2 of it).
    if (ram && this.jitTier > 1) { const k = pp >> 2, t = this._jt[k] + 1; if (t < this.jitTier) { this._jt[k] = t; this._cold = true; return null; } this._jt[k] = 0; }
    if (this._jcWhy) { const W = this._jcWhy, r = b == null ? 'empty' : b.pc !== pc ? 'alias' : b.g !== g ? 'gen' : 'code'; W[r] = (W[r] || 0) + 1; const kk = r + ' ' + (pc >>> 0).toString(16) + (r === 'alias' ? '<' + (b.pc >>> 0).toString(16) : ''); W.pc.set(kk, (W.pc.get(kk) || 0) + 1); }   // debugging (gvmworker 'jcwhy')
    const tc = performance.now(); b = this._jitCompile(pc); this._jcMs = (this._jcMs || 0) + performance.now() - tc; this._jcN = (this._jcN || 0) + 1;
    const e = b === null ? {fn: null, n: 0, span: 0, o: 0, w: null, pc, g, ep: -1, nx: -1, nb: null} : (b.pc = pc, b.g = g, b.ep = this._jw, b);
    if (ram) this._ja[pp >> 2] = e; else this._jc.set(pc, e);
    return b;
  }
  _jitCompile(pc) {
    const p0 = pc & 0x1FFFFFFF, m = this.ram32;
    if (m === null || p0 >= 0x200000 || (pc & 3)) return null;
    if (this.loadDelay !== false && p0 < 0x10000) return null;              // the kernel: interpreted (load delay, see _ldHaz)
    const out = [], words = [];
    const hz = (i, a) => this.loadDelay !== false && this._ldHaz(i, m[((a + 4) & 0x1FFFFF) >> 2] >>> 0);
    let n = 0, a = pc >>> 0, ended = false, span = 0;
    while (n < 96) {
      const pp = a & 0x1FFFFFFF;
      if (pp >= 0x200000) break;
      if (n > 0 && this.hooks.has(a)) break;
      const i = m[pp >> 2] >>> 0;
      const br = this._jitBranch(i, a);
      if (br !== null) {                       // the branch, its delay slot, then the jump
        const pd = (a + 4) & 0x1FFFFFFF;
        if (pd >= 0x200000) break;
        const di = m[pd >> 2] >>> 0;
        if (this._jitBranch(di, (a + 4) >>> 0) !== null) break;
        // a load in the delay slot: the instruction it lands before is the target's (static targets checked) or the next
        if (this.loadDelay !== false && (hz(di, a + 4) || (br.tgt !== undefined && this._ldHaz(di, m[(br.tgt & 0x1FFFFF) >> 2] >>> 0)) ||
            ((i >>> 26) === 2 || (i >>> 26) === 3) && this._ldHaz(di, m[((((a & 0xF0000000) | ((i & 0x3FFFFFF) << 2)) >>> 0) & 0x1FFFFF) >> 2] >>> 0))) { this._jhz++; break; }
        const dcode = this._jitIns(di, (a + 4) >>> 0, n + 1, true);
        if (dcode === null) break;
        words.push(i | 0, di | 0);
        // a conditional branch whose delay slot touches no memory and no device: leave only when it is taken and carry
        // on with the fall-through in the same block (fewer trips through run() per instruction, bug 38). A delay slot
        // with a load/store/exec ends the block as before (its device and own-code exits assume the block ends there).
        if (br.cond && this.jitSuper !== false && this._jitPure(di) && n + 2 < 96) {
          out.push(br.pre, dcode, 'if(x){vm.cycles=c0+' + 2 * (n + 2) + ';vm.steps=s0+' + (n + 2) + ';vm.pc=' + br.tgt + ';return;}');
          span = (a + 4 - pc) >>> 0; n += 2; a = (a + 8) >>> 0; continue;
        }
        out.push(br.pre, dcode, br.post);
        span = (a - pc) >>> 0; n += 2; ended = true; break;
      }
      if (hz(i, a)) { this._jhz++; break; }                                // a load whose next instruction touches its register
      const code = this._jitIns(i, a, n, false);
      if (code === null) break;
      words.push(i | 0); out.push(code);
      span = (a - pc) >>> 0; n++; a = (a + 4) >>> 0;
    }
    if (n === 0) return null;
    if (!ended) out.push('vm.pc=' + a + ';');
    let body = out.join('\n').split('%P0%').join(String(p0)).split('%LEN%').join(String(4 * n)), pro = '';
    if (this.jitLocals !== false) ({body, pro} = mipsJitLocals(body, this.jitExit !== false, this.jitTrim !== false));
    const src = 'const c0=vm.cycles,s0=vm.steps,E=c0+' + 2 * n + (this.jitJc !== false ? ',jc=vm._jcode' : '') + ';let t=0,x=0,j=0;' + pro + '\n' + body + '\nvm.cycles=E;vm.steps=s0+' + n + ';';
    let fn;
    try { fn = new Function('vm', 'r', 'dv', 'mulhi', 'sv', src); } catch (e) { throw new Error('mipsjit: ' + e.message + ' at 0x' + pc.toString(16) + '\n' + src); }
    this._jcode.fill(1, p0 >> 2, (p0 >> 2) + n);
    return {fn, n, span, o: p0 >> 2, w: Int32Array.from(words), pc: 0, g: 0, ep: -1, nx: -1, nb: null};
  }
  // An instruction a block may run in a delay slot it carries on past: register-only ALU work (no memory, device, GTE,
  // COP0, mult/div side paths through exec). Anything else keeps the old rule (the block ends after the branch).
  _jitPure(i) {
    const op = i >>> 26;
    if (op === 0) { const f = i & 63; return f <= 0x07 && f !== 0x01 && f !== 0x05 || f >= 0x20 && f <= 0x2B && f !== 0x28 && f !== 0x29 || f === 0x10 || f === 0x12; }
    return op >= 8 && op <= 15;
  }
  // A branch or jump at a as {pre, post}: pre runs where exec() would (before the delay slot: condition, target, link),
  // post sets vm.pc after it. null when i is not a branch.
  _jitBranch(i, a) {
    const op = i >>> 26, rs = (i >>> 21) & 31, rt = (i >>> 16) & 31, rd = (i >>> 11) & 31, imm = (i << 16) >> 16;
    const tgt = (a + 4 + (imm << 2)) >>> 0, nx = (a + 8) >>> 0, link = (a + 8) | 0;
    const cond = (c, pre = '') => ({pre: 'x=(' + c + ')?1:0;' + pre, post: 'vm.pc=x?' + tgt + ':' + nx + ';', cond: true, tgt});
    switch (op) {
      case 0:
        if ((i & 63) === 0x08) return {pre: 'j=r[' + rs + ']>>>0;', post: 'vm.pc=j;'};
        if ((i & 63) === 0x09) return {pre: 'j=r[' + rs + ']>>>0;' + (rd ? 'r[' + rd + ']=' + link + ';' : ''), post: 'vm.pc=j;'};
        return null;
      case 1: return cond((rt & 1) ? 'r[' + rs + ']>=0' : 'r[' + rs + ']<0', (rt & 0x10) ? 'r[31]=' + link + ';' : '');
      case 2: case 3: { const j = ((a & 0xF0000000) | ((i & 0x3FFFFFF) << 2)) >>> 0; return {pre: op === 3 ? 'r[31]=' + link + ';' : '', post: 'vm.pc=' + j + ';'}; }
      case 4: return cond('r[' + rs + ']===r[' + rt + ']');
      case 5: return cond('r[' + rs + ']!==r[' + rt + ']');
      case 6: return cond('r[' + rs + ']<=0');
      case 7: return cond('r[' + rs + ']>0');
    }
    return null;
  }
  // One non-branch instruction at a (index k in the block) as JS, or null for a stopper.
  _jitIns(i, a, k, delay) {
    const op = i >>> 26, rs = (i >>> 21) & 31, rt = (i >>> 16) & 31, rd = (i >>> 11) & 31;
    const sh = (i >>> 6) & 31, imm = (i << 16) >> 16, uimm = i & 0xFFFF;
    const R = n => 'r[' + n + ']', set = (d, e) => d ? R(d) + '=' + e + ';' : '';
    const clk = 'vm.cycles=c0+' + 2 * (k + 1) + ';vm.steps=s0+' + (k + 1) + ';', nxt = (a + 4) >>> 0;
    // after a device access, leave at the next boundary when it matters there; never from a delay slot (the jump goes first
    // and the block ends right after it anyway)
    const chk = delay ? '' : 'if(vm._irqPending()||vm.evAt<=E){vm.pc=' + nxt + ';return;}';
    // a RAM store into this block's own code: leave after it, the rest of the block may be stale
    // a block's own words are always marked in _jcode (filled when it compiles, never cleared), so the own-code exit
    // nests inside the code-word test; jc = vm._jcode read once in the prologue (jitJc, bug 38)
    const own = this.jitJc !== false
      ? e => 'if(jc[((' + e + ')&0x1FFFFF)>>2]!==0){vm._jw++;' + (delay ? '' : 'if((((' + e + ')&0x1FFFFF)-%P0%)>>>0<%LEN%){' + clk + 'vm.pc=' + nxt + ';return;}') + '}'
      : e => 'if(vm._jcode[((' + e + ')&0x1FFFFF)>>2]!==0)vm._jw++;' + (delay ? '' : 'if((((' + e + ')&0x1FFFFF)-%P0%)>>>0<%LEN%){' + clk + 'vm.pc=' + nxt + ';return;}');
    const ea = '((' + R(rs) + '+' + imm + ')|0)';
    const viaExec = () => clk + 'vm.pc=' + a + ';vm.exec(' + (i | 0) + ');' + chk;   // exec() itself, for the rare ones
    // GTE register moves with the register number known: gte.js get/set/getc/setc written out for it (bug 38); the
    // special ones (IRGB/ORGB/LZCS/LZCR/SXYP, FLAG) still call them
    const c2i = this.jitC2i !== false;
    const gg = k => !c2i || k === 15 || k >= 28 && k !== 30 ? 'vm.gteGet(' + k + ')' : k === 1 || k === 3 || k === 5 || (k >= 8 && k <= 11) ? '(vm.gte.d[' + k + ']<<16>>16)'
      : k === 7 || (k >= 16 && k <= 19) ? '(vm.gte.d[' + k + ']&65535)' : 'vm.gte.d[' + k + ']';
    const gs = (k, e) => !c2i || k === 15 || k === 28 || k === 29 || k === 31 ? 'vm.gteSet(' + k + ',' + e + ');' : 'vm.gte.d[' + k + ']=' + e + ';';
    const gc = k => !c2i ? 'vm.gte.getc(' + k + ')' : k === 4 || k === 12 || k === 20 || k === 26 || k === 27 || k === 29 || k === 30 ? '(vm.gte.c[' + k + ']<<16>>16)' : 'vm.gte.c[' + k + ']';
    const gsc = (k, e) => !c2i || k === 31 ? 'vm.gte.setc(' + k + ',' + e + ');' : 'vm.gte.c[' + k + ']=' + e + ';';
    switch (op) {
      case 0: switch (i & 63) {
        case 0x00: return set(rd, R(rt) + '<<' + sh);
        case 0x02: return set(rd, R(rt) + '>>>' + sh);
        case 0x03: return set(rd, R(rt) + '>>' + sh);
        case 0x04: return set(rd, R(rt) + '<<(' + R(rs) + '&31)');
        case 0x06: return set(rd, R(rt) + '>>>(' + R(rs) + '&31)');
        case 0x07: return set(rd, R(rt) + '>>(' + R(rs) + '&31)');
        case 0x10: return set(rd, 'vm.hi');
        case 0x11: return 'vm.hi=' + R(rs) + ';';
        case 0x12: return set(rd, 'vm.lo');
        case 0x13: return 'vm.lo=' + R(rs) + ';';
        case 0x18: return 'vm.lo=Math.imul(' + R(rs) + ',' + R(rt) + ');vm.hi=mulhi(' + R(rs) + ',' + R(rt) + ',true);';
        case 0x19: return 'vm.lo=Math.imul(' + R(rs) + ',' + R(rt) + ');vm.hi=mulhi(' + R(rs) + ',' + R(rt) + ',false);';
        case 0x1A: case 0x1B: return 'vm.exec(' + (i | 0) + ');';          // div/divu: exec's own edge cases, no device access
        case 0x20: case 0x21: return set(rd, '(' + R(rs) + '+' + R(rt) + ')|0');
        case 0x22: case 0x23: return set(rd, '(' + R(rs) + '-' + R(rt) + ')|0');
        case 0x24: return set(rd, R(rs) + '&' + R(rt));
        case 0x25: return set(rd, R(rs) + '|' + R(rt));
        case 0x26: return set(rd, R(rs) + '^' + R(rt));
        case 0x27: return set(rd, '~(' + R(rs) + '|' + R(rt) + ')');
        case 0x2A: return set(rd, '(' + R(rs) + '<' + R(rt) + ')?1:0');
        case 0x2B: return set(rd, '((' + R(rs) + '>>>0)<(' + R(rt) + '>>>0))?1:0');
      } return null;
      case 8: case 9: return set(rt, '(' + R(rs) + '+' + imm + ')|0');
      case 10: return set(rt, '(' + R(rs) + '<' + imm + ')?1:0');
      case 11: return set(rt, '((' + R(rs) + '>>>0)<' + (imm >>> 0) + ')?1:0');
      case 12: return set(rt, R(rs) + '&' + uimm);
      case 13: return set(rt, R(rs) + '|' + uimm);
      case 14: return set(rt, R(rs) + '^' + uimm);
      case 15: return set(rt, String((uimm << 16) | 0));
      // loads: RAM straight from the DataView (what lb/lh/lw/lbu/lhu do for it), the scratchpad straight from its own (what
      // _m maps it to: plain storage, no device; through vm.lw it cost an array per access plus the SPU's accessor wrap,
      // ~4% of a frame in C/0AD), everything else through the vm's accessor
      // loads outside RAM and the scratchpad leave the code-write epoch alone: no device read handler writes RAM
      // (mipsvm _ioRead/_sioRead, gvmcd and gvmfx _ioRead: registers and FIFOs only); 1.4k bumps a frame in 12/10
      case 32: return rt ? 't=' + ea + ';if((t&0x1FE00000)===0)' + R(rt) + '=dv.getInt8(t&0x1FFFFF);else if((t&0x1FFFFC00)===0x1F800000)' + R(rt) + '=sv.getInt8(t&0x3FF);else{' + clk + R(rt) + '=vm.lb(t);' + chk + '}' : '';
      case 33: return rt ? 't=' + ea + ';if((t&0x1FE00000)===0)' + R(rt) + '=dv.getInt16(t&0x1FFFFF,true);else if((t&0x1FFFFC00)===0x1F800000)' + R(rt) + '=sv.getInt16(t&0x3FF,true);else{' + clk + R(rt) + '=vm.lh(t);' + chk + '}' : '';
      case 35: return rt ? 't=' + ea + ';if((t&0x1FE00003)===0)' + R(rt) + '=dv.getInt32(t&0x1FFFFF,true);else if((t&0x1FFFFC03)===0x1F800000)' + R(rt) + '=sv.getInt32(t&0x3FF,true);else{' + clk + R(rt) + '=vm.lw(t);' + chk + '}' : '';
      case 36: return rt ? 't=' + ea + ';if((t&0x1FE00000)===0)' + R(rt) + '=dv.getUint8(t&0x1FFFFF);else if((t&0x1FFFFC00)===0x1F800000)' + R(rt) + '=sv.getUint8(t&0x3FF);else{' + clk + R(rt) + '=vm.lbu(t);' + chk + '}' : '';
      case 37: return rt ? 't=' + ea + ';if((t&0x1FE00000)===0)' + R(rt) + '=dv.getUint16(t&0x1FFFFF,true);else if((t&0x1FFFFC00)===0x1F800000)' + R(rt) + '=sv.getUint16(t&0x3FF,true);else{' + clk + R(rt) + '=vm.lhu(t);' + chk + '}' : '';
      case 34: case 38: return viaExec();                                 // lwl/lwr
      // stores: RAM straight to the DataView, everything else through the vm's accessor
      case 40: return 't=' + ea + ';if((t&0x1FE00000)===0){dv.setInt8(t&0x1FFFFF,' + R(rt) + ');' + own('t') + '}else if((t&0x1FFFFC00)===0x1F800000)sv.setInt8(t&0x3FF,' + R(rt) + ');else{' + clk + (this.jitDevSafe !== false ? 'if(!vm._devSafe(t))vm._jw++;' : 'vm._jw++;') + 'vm.sb(t,' + R(rt) + ');' + chk + '}';
      case 41: return 't=' + ea + ';if((t&0x1FE00000)===0){dv.setInt16(t&0x1FFFFF,' + R(rt) + ',true);' + own('t') + '}else if((t&0x1FFFFC00)===0x1F800000)sv.setInt16(t&0x3FF,' + R(rt) + ',true);else{' + clk + (this.jitDevSafe !== false ? 'if(!vm._devSafe(t))vm._jw++;' : 'vm._jw++;') + 'vm.sh(t,' + R(rt) + ');' + chk + '}';
      case 43: return 't=' + ea + ';if((t&0x1FE00000)===0){dv.setInt32(t&0x1FFFFF,' + R(rt) + ',true);' + own('t') + '}else if((t&0x1FFFFC00)===0x1F800000)sv.setInt32(t&0x3FF,' + R(rt) + ',true);else{' + clk + (this.jitDevSafe !== false ? 'if(!vm._devSafe(t))vm._jw++;' : 'vm._jw++;') + 'vm.sw(t,' + R(rt) + ');' + chk + '}';
      case 42: case 46: return 't=' + ea + ';' + viaExec() + 'if((t&0x1FFFFC00)!==0x1F800000){' + own('t') + '}';   // swl/swr (not into the scratchpad: masked, 0x1F8000xx hit low-RAM code words, 934 false epoch moves a frame)
      // lwc2/swc2 an aligned word in RAM or the scratchpad straight between the DataView and the GTE (what exec does there:
      // lw/sw plus gteSet/gteGet); anything else through exec as before. Six of them per vertex in the HMD/TMD sorters,
      // each a full exec decode and a clock write (bug 38, 2026-10-20)
      case 58: if (this.jitC2 === false) return 't=' + ea + ';' + viaExec() + 'if((t&0x1FFFFC00)!==0x1F800000){' + own('t') + '}';
        return 't=' + ea + ';if((t&0x1FE00003)===0){dv.setInt32(t&0x1FFFFF,' + gg(rt) + ',true);' + own('t') + '}else if((t&0x1FFFFC03)===0x1F800000)sv.setInt32(t&0x3FF,' + gg(rt) + ',true);else{' + viaExec() + 'if((t&0x1FFFFC00)!==0x1F800000){' + own('t') + '}}';
      case 50: if (this.jitC2 === false) return viaExec();
        return 't=' + ea + ';if((t&0x1FE00003)===0)' + gs(rt, 'dv.getInt32(t&0x1FFFFF,true)') + 'else if((t&0x1FFFFC03)===0x1F800000)' + gs(rt, 'sv.getInt32(t&0x3FF,true)') + 'else{' + viaExec() + '}';
      case 18:                                                            // COP2 (GTE): no device access
        if (i & 0x02000000) return 'vm.gte.cmd(' + (i & 0x1FFFFFF) + ');';
        if (rs === 0) return rt ? R(rt) + '=' + gg(rd) + ';' : '';
        if (rs === 2) return rt ? R(rt) + '=' + gc(rd) + ';' : '';
        if (rs === 4) return gs(rd, R(rt));
        if (rs === 6) return gsc(rd, R(rt));
        return null;
    }
    return null;
  }

  // Enter the exception vector the way the R3000A does (EPC, CAUSE, SR mode stack, BEV).
  exception(code) {
    this._jw++;
    const c = this.cop0, bd = this.inDelay;
    c[14] = bd ? (this.pc - 4) | 0 : this.pc | 0;
    c[13] = (c[13] & ~0x8000007C) | (code << 2) | (bd ? 0x80000000 : 0);
    c[12] = (c[12] & ~0x3F) | ((c[12] << 2) & 0x3F);
    this.exc = (c[12] & 0x400000) ? 0xBFC00180 : 0x80000080;
  }

  exec(i) {
    const r = this.r, op = i >>> 26, rs = (i >>> 21) & 31, rt = (i >>> 16) & 31, rd = (i >>> 11) & 31;
    const sh = (i >>> 6) & 31, imm = (i << 16) >> 16, uimm = i & 0xFFFF, pc = this.pc;
    switch (op) {
      case 0: switch (i & 63) {
        case 0x00: if (rd) r[rd] = r[rt] << sh; return;
        case 0x02: if (rd) r[rd] = r[rt] >>> sh; return;
        case 0x03: if (rd) r[rd] = r[rt] >> sh; return;
        case 0x04: if (rd) r[rd] = r[rt] << (r[rs] & 31); return;
        case 0x06: if (rd) r[rd] = r[rt] >>> (r[rs] & 31); return;
        case 0x07: if (rd) r[rd] = r[rt] >> (r[rs] & 31); return;
        case 0x08: return r[rs] >>> 0;                                   // jr
        case 0x09: { const t = r[rs] >>> 0; if (rd) r[rd] = (pc + 8) | 0; return t; }   // jalr
        case 0x10: if (rd) r[rd] = this.hi; return;
        case 0x11: this.hi = r[rs]; return;
        case 0x12: if (rd) r[rd] = this.lo; return;
        case 0x13: this.lo = r[rs]; return;
        case 0x18: this.lo = Math.imul(r[rs], r[rt]); this.hi = mulhi(r[rs], r[rt], true); return;
        case 0x19: this.lo = Math.imul(r[rs], r[rt]); this.hi = mulhi(r[rs], r[rt], false); return;
        case 0x1A: { const a = r[rs], b = r[rt];                           // div: R3000 results for /0 and overflow
          if (b === 0) { this.lo = a >= 0 ? -1 : 1; this.hi = a; }
          else if (a === -0x80000000 && b === -1) { this.lo = a; this.hi = 0; }
          else { this.lo = (a / b) | 0; this.hi = (a % b) | 0; } return; }
        case 0x1B: { const a = r[rs] >>> 0, b = r[rt] >>> 0;
          if (b === 0) { this.lo = -1; this.hi = a | 0; } else { this.lo = Math.floor(a / b) | 0; this.hi = (a % b) | 0; } return; }
        case 0x20: case 0x21: if (rd) r[rd] = (r[rs] + r[rt]) | 0; return;       // add traps on overflow on hardware; not modelled
        case 0x22: case 0x23: if (rd) r[rd] = (r[rs] - r[rt]) | 0; return;
        case 0x24: if (rd) r[rd] = r[rs] & r[rt]; return;
        case 0x25: if (rd) r[rd] = r[rs] | r[rt]; return;
        case 0x26: if (rd) r[rd] = r[rs] ^ r[rt]; return;
        case 0x27: if (rd) r[rd] = ~(r[rs] | r[rt]); return;
        case 0x2A: if (rd) r[rd] = r[rs] < r[rt] ? 1 : 0; return;
        case 0x0C: this.exception(8); return;                            // syscall
        case 0x0D: this.exception(9); return;                            // break
        case 0x2B: if (rd) r[rd] = (r[rs] >>> 0) < (r[rt] >>> 0) ? 1 : 0; return;
      } break;
      case 1: {                                                           // bltz/bgez/bltzal/bgezal
        const lt = r[rs] < 0, tgt = (pc + 4 + (imm << 2)) >>> 0;
        if (rt & 0x10) r[31] = (pc + 8) | 0;
        if ((rt & 1) ? !lt : lt) return tgt; return;
      }
      case 2: return ((pc & 0xF0000000) | ((i & 0x3FFFFFF) << 2)) >>> 0;
      case 3: r[31] = (pc + 8) | 0; return ((pc & 0xF0000000) | ((i & 0x3FFFFFF) << 2)) >>> 0;
      case 4: if (r[rs] === r[rt]) return (pc + 4 + (imm << 2)) >>> 0; return;
      case 5: if (r[rs] !== r[rt]) return (pc + 4 + (imm << 2)) >>> 0; return;
      case 6: if (r[rs] <= 0) return (pc + 4 + (imm << 2)) >>> 0; return;
      case 7: if (r[rs] > 0) return (pc + 4 + (imm << 2)) >>> 0; return;
      case 8: case 9: if (rt) r[rt] = (r[rs] + imm) | 0; return;
      case 10: if (rt) r[rt] = r[rs] < imm ? 1 : 0; return;
      case 11: if (rt) r[rt] = (r[rs] >>> 0) < (imm >>> 0) ? 1 : 0; return;
      case 12: if (rt) r[rt] = r[rs] & uimm; return;
      case 13: if (rt) r[rt] = r[rs] | uimm; return;
      case 14: if (rt) r[rt] = r[rs] ^ uimm; return;
      case 15: if (rt) r[rt] = uimm << 16; return;
      case 32: this._jx((r[rs] + imm) | 0); if (rt) r[rt] = this.lb(((r[rs] + imm) | 0)); return;
      case 33: this._jx((r[rs] + imm) | 0); if (rt) r[rt] = this.lh(((r[rs] + imm) | 0)); return;
      case 34: { const a = this._jx((r[rs] + imm) | 0), w = this.lw(a & ~3), s = (a & 3) * 8;   // lwl
        if (rt) r[rt] = (r[rt] & (0x00FFFFFF >>> s)) | (w << (24 - s)); return; }
      case 35: this._jx((r[rs] + imm) | 0); if (rt) r[rt] = this.lw(((r[rs] + imm) | 0)); return;
      case 36: this._jx((r[rs] + imm) | 0); if (rt) r[rt] = this.lbu(((r[rs] + imm) | 0)); return;
      case 37: this._jx((r[rs] + imm) | 0); if (rt) r[rt] = this.lhu(((r[rs] + imm) | 0)); return;
      case 38: { const a = this._jx((r[rs] + imm) | 0), w = this.lw(a & ~3), s = (a & 3) * 8;   // lwr
        if (rt) r[rt] = (r[rt] & ~(0xFFFFFFFF >>> s)) | (w >>> s); return; }
      case 16: {                                                          // COP0
        if (rs === 0) { if (rt) r[rt] = this.cop0[rd]; return; }                 // mfc0
        if (rs === 4) { this.cop0[rd] = r[rt]; return; }                  // mtc0
        if (rs === 16 && (i & 63) === 0x10) {                             // rfe
          const sr = this.cop0[12]; this.cop0[12] = (sr & ~0xF) | ((sr >> 2) & 0xF); return; }
        break;
      }
      case 18: {                                                          // COP2 (GTE)
        if (i & 0x02000000) { this.gte.cmd(i & 0x1FFFFFF); return; }       // GTE command (gte.js)
        if (rs === 0) { if (rt) r[rt] = this.gteGet(rd); return; }               // mfc2
        if (rs === 2) { if (rt) r[rt] = this.gte.getc(rd); return; }                 // cfc2
        if (rs === 4) { this.gteSet(rd, r[rt]); return; }                 // mtc2
        if (rs === 6) { this.gte.setc(rd, r[rt]); return; }                  // ctc2
        break;
      }
      case 50: this._jx((r[rs] + imm) | 0); this.gteSet(rt, this.lw(((r[rs] + imm) | 0))); return;                    // lwc2
      case 58: this._jx((r[rs] + imm) | 0); this.sw(((r[rs] + imm) | 0), this.gteGet(rt)); return;                    // swc2
      case 40: this._jx((r[rs] + imm) | 0); this.sb(((r[rs] + imm) | 0), r[rt]); return;
      case 41: this._jx((r[rs] + imm) | 0); this.sh(((r[rs] + imm) | 0), r[rt]); return;
      case 42: { const a = this._jx((r[rs] + imm) | 0), w = this.lw(a & ~3), s = (a & 3) * 8;   // swl
        this.sw(a & ~3, (w & ~(0xFFFFFFFF >>> (24 - s))) | (r[rt] >>> (24 - s))); return; }
      case 43: this._jx((r[rs] + imm) | 0); this.sw(((r[rs] + imm) | 0), r[rt]); return;
      case 46: { const a = this._jx((r[rs] + imm) | 0), w = this.lw(a & ~3), s = (a & 3) * 8;   // swr
        this.sw(a & ~3, (w & ~(0xFFFFFFFF << s)) | (r[rt] << s)); return; }
    }
    throw new Error(`mipsvm: unmodelled instruction 0x${(i >>> 0).toString(16)} at pc 0x${pc.toString(16)}`);
  }
}

if (typeof module !== 'undefined') module.exports = { MipsVM };
if (typeof window !== 'undefined') window.MipsVM = MipsVM;
