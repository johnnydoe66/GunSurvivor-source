// gvmcd.js - the CD-ROM controller and DMA3 for mipsvm.js, so the game's own code can load rooms and door animations.
//
// Register model per the PSX CD controller (psx-spx "CDROM Controller I/O Ports"): 0x1F801800 index/status, 1801
// command / response FIFO, 1802 parameter FIFO / data FIFO / interrupt enable, 1803 request / interrupt flag + ack.
// Responses are queued with a due cycle and delivered one at a time: the next one waits until the game acknowledges
// the current interrupt, as on the real drive. Sectors are read from the user's own disc image through a callback
// (readSector(lba) -> Uint8Array(2352)); nothing from the disc is stored in the viewer.
//
// Audio: XA-ADPCM sectors read with mode bit 6 set raise no data interrupt and go to cd.xa (gvmspu.js xaInstall),
// which decodes them onto the SPU's CD input; Setfilter, Mute/Demute and the CD volume matrix (index 2/3 of
// 1801-1803, latched by 1803 index 3 bit 5) feed it. CD-DA play is acknowledged and ignored (one data track).
//
// Timing is in VM cycles (2 per instruction; a VBlank is 400000 there, 564480 on hardware, so hardware cycle counts
// are scaled by 0.71): first response 3000, second response 20000, a sector every 160000 at double speed.
'use strict';

function cdInstall(vm, readSector) {
  const cd = {idx: 0, par: [], res: [], resPos: 0, IE: 0x1F, IF: 0, q: [], mode: 0, loc: -1, lba: 0, reading: false,
              stat: 0x02, sec: null, fifo: null, fpos: 0, head: new Uint8Array(8), sectors: 0, err: null, fast: 1};
  const io = vm.io, iov = vm.iov;
  const ACK = 3000, DONE = 20000, SECT = 160000;
  const bcd = b => (b >> 4) * 10 + (b & 15), tobcd = n => ((n / 10 | 0) << 4) | (n % 10);

  function arm() {                                  // next device event: the earliest queued response or sector
    let t = Infinity;
    for (const e of cd.q) if (e.t < t) t = e.t;
    vm.evAt = t;
  }
  function push(dt, int, bytes) { cd.q.push({t: vm.cycles + dt, int, bytes}); arm(); }
  function deliver(e) {
    cd.IF = e.int; cd.res = e.bytes; cd.resPos = 0;
    if (cd.IE & cd.IF) vm.irq(2);
  }
  // Due events fire only while no interrupt is outstanding; the earliest first.
  vm.evFn = () => {
    if (!cd.IF) {
      let k = -1;
      for (let i = 0; i < cd.q.length; i++) if (cd.q[i].t <= vm.cycles && (k < 0 || cd.q[i].t < cd.q[k].t)) k = i;
      if (k >= 0) {
        const e = cd.q.splice(k, 1)[0];
        if (e.sector) sectorArrives(); else deliver(e);
      }
    }
    // an event held back by an unacknowledged interrupt is re-tried at the acknowledge (write 1803 index 1)
    let t = Infinity;
    for (const e of cd.q) if (e.t < t) t = e.t;
    vm.evAt = cd.IF ? Infinity : (t <= vm.cycles ? vm.cycles + 1 : t);
  };
  function nextSector(dt) { cd.q.push({t: vm.cycles + dt, sector: true}); arm(); }
  function sectorArrives() {
    if (!cd.reading) return;
    // fastCd: a sector the game has not taken yet (no BFRD since it came) is not overwritten before the drive's own
    // interval: the next one waits for the take, the way the drive's buffer holds it. At 8x the next sector came one
    // cycle after the acknowledge, before the handler's BFRD + DMA3: libcd saw the wrong header, re-read, and every
    // door load hung at step 12 (0x800A1460 = 3, request 0x800B4150 = 3: 46 sectors of 12/10 -> 12/5 never done).
    if (cd.fast > 1 && cd.fresh && vm.cycles - cd.tArr < (cd.mode & 0x80 ? SECT : SECT * 2)) { cd.q.push({t: vm.cycles + ACK, sector: true}); arm(); return; }
    cd.tArr = vm.cycles;
    const s = readSector(cd.lba++); cd.sectors++;
    cd.head.set(s.subarray(12, 20));
    const sub = s[18];
    // cd.fast (option fastCd, NOT THE GAME): after a plain data sector (mode 1, or mode 2 with no audio 0x04, video 0x02
    // or real-time 0x40 submode bit) the next comes cd.fast times sooner; XA lines and STR movies keep the drive's rate
    nextSector((cd.mode & 0x80 ? SECT : SECT * 2) / (!(cd.mode & 0x40) && (s[15] === 1 || (s[15] === 2 && !(sub & 0x46))) ? cd.fast : 1));   // never while XA streams (mode bit 6)
    if ((cd.mode & 0x40) && s[15] === 2 && (sub & 0x04)) { if (cd.xa) cd.xa.sector(s, cd.mode, cd.lba - 1); return; }   // XA audio: to the SPU
    cd.sec = s; cd.fresh = true;
    deliver({int: 1, bytes: [cd.stat]});
  }
  function msf(lba) { lba += 150; return [tobcd(lba / 4500 | 0), tobcd((lba / 75 | 0) % 60), tobcd(lba % 75)]; }

  function command(c) {
    const p = cd.par; cd.par = [];
    const st = () => cd.stat;
    switch (c) {
      case 0x01: push(ACK, 3, [st()]); break;                                                  // Getstat
      case 0x02: cd.loc = bcd(p[0]) * 4500 + bcd(p[1]) * 75 + bcd(p[2]) - 150; push(ACK, 3, [st()]); break;   // Setloc
      case 0x03: push(ACK, 3, [st()]); break;                                                  // Play (CD-DA): silent
      case 0x06: case 0x1B: if (cd.xa) cd.xa.eof = false;   // a new read: XA plays again after a line's EOF (gvmspu.js)                                                                    // ReadN / ReadS
        if (cd.loc >= 0) { cd.lba = cd.loc; cd.loc = -1; }
        cd.q = cd.q.filter(e => !e.sector);
        cd.reading = true; cd.stat = 0x22; push(ACK, 3, [0x02]); nextSector(SECT); break;
      case 0x07: cd.stat = 0x02; push(ACK, 3, [st()]); push(DONE, 2, [st()]); break;             // MotorOn
      case 0x08: cd.reading = false; cd.q = cd.q.filter(e => !e.sector); push(ACK, 3, [st()]); cd.stat = 0x00; push(DONE, 2, [0x00]); break;   // Stop
      case 0x09: push(ACK, 3, [st()]); cd.reading = false; cd.q = cd.q.filter(e => !e.sector); cd.stat = 0x02; push(DONE, 2, [0x02]); break;  // Pause
      case 0x0A: cd.reading = false; cd.q = cd.q.filter(e => !e.sector); cd.mode = 0x20; cd.stat = 0x02;   // Init
        push(ACK, 3, [st()]); push(DONE, 2, [st()]); break;
      case 0x0B: case 0x0C: if (cd.xa) cd.xa.mute = c === 0x0B; push(ACK, 3, [st()]); break;   // Mute, Demute
      case 0x0D: if (cd.xa) { cd.xa.file = p[0] | 0; cd.xa.chan = p[1] | 0; cd.xa.eof = false; } push(ACK, 3, [st()]); break;   // Setfilter
      case 0x0E: cd.mode = p[0] | 0; push(ACK, 3, [st()]); break;                              // Setmode
      case 0x0F: push(ACK, 3, [st(), cd.mode, 0, 0, 0]); break;                                // Getparam
      case 0x10: push(ACK, 3, Array.from(cd.head)); break;                                     // GetlocL
      case 0x11: { const m = msf(cd.lba), r = msf(cd.lba - 150 + 150); push(ACK, 3, [1, 1, r[0], r[1], r[2], m[0], m[1], m[2]]); break; }   // GetlocP
      case 0x13: push(ACK, 3, [st(), 1, 1]); break;                                            // GetTN: one track
      case 0x14: { const end = msf(cd.discSectors - 150); push(ACK, 3, p[0] ? [st(), 0x00, 0x02] : [st(), end[0], end[1]]); break; }  // GetTD
      case 0x15: case 0x16:                                                                    // SeekL / SeekP
        if (cd.loc >= 0) { cd.lba = cd.loc; cd.loc = -1; }
        cd.reading = false; cd.q = cd.q.filter(e => !e.sector); push(ACK, 3, [0x42]); push(DONE, 2, [0x02]); break;
      case 0x19: push(ACK, 3, p[0] === 0x20 ? [0x94, 0x09, 0x19, 0xC0] : [st()]); break;         // Test
      case 0x1A: push(ACK, 3, [st()]); push(DONE, 2, [0x02, 0x00, 0x20, 0x00, 0x53, 0x43, 0x45, 0x49]); break;   // GetID: licensed, "SCEI" (Japan)
      case 0x1E: push(ACK, 3, [st()]); push(DONE, 2, [st()]); break;                           // ReadTOC
      default: cd.err = 'CD command 0x' + c.toString(16); push(ACK, 5, [st() | 1, 0x40]);
    }
  }

  // DMA3: CD data FIFO -> RAM, BCR words (x blocks), completes at once.
  function dma3() {
    const madr = iov.getUint32(0xB0, true) & 0x1FFFFC, bcr = iov.getUint32(0xB4, true);
    const n = ((bcr & 0xFFFF) || 0x10000) * Math.max(1, bcr >>> 16) * 4;
    for (let i = 0; i < n; i++) vm.ram[(madr + i) & 0x1FFFFF] = cd.fifo && cd.fpos < cd.fifo.length ? cd.fifo[cd.fpos++] : 0;
  }

  const w0 = vm._ioWrite.bind(vm), r0 = vm._ioRead.bind(vm);
  vm._ioWrite = o => {
    if (o >= 0x800 && o < 0x804) {
      const v = io[o], i = cd.idx;
      if (o === 0x800) cd.idx = v & 3;
      else if (o === 0x801) { if (i === 0) command(v); else if (i === 3 && cd.xa) cd.xa.pend[1][1] = v; }
      else if (o === 0x802) { if (i === 0) { if (cd.par.length < 16) cd.par.push(v); } else if (i === 1) cd.IE = v & 0x1F; else if (cd.xa) cd.xa.pend[i === 2 ? 0 : 1][0] = v; }   // L->L (2), R->L (3)
      else if (i === 2) { if (cd.xa) cd.xa.pend[0][1] = v; }
      else if (i === 3) { if (cd.xa && (v & 0x20)) cd.xa.vol = cd.xa.pend.map(r => r.slice()); }
      else if (i === 0) {                                              // 1803 request: BFRD moves the sector to the data FIFO
        if (v & 0x80) { if (cd.sec && (cd.fresh || !cd.fifo)) { cd.fresh = false; cd.fifo = cd.mode & 0x20 ? cd.sec.subarray(12, 2352) : cd.sec.subarray(24, 24 + 2048); cd.fpos = 0; } }
        else { cd.fifo = null; }
      } else if (i === 1) {                                            // 1803 acknowledge
        cd.IF &= ~(v & 0x1F);
        if (v & 0x40) cd.par = [];
        if (!cd.IF) arm();
      }
      return;
    }
    if (o === 0xB8 && (iov.getUint32(0xB8, true) & 0x01000000)) dma3();   // then the common completion (busy clear, DICR interrupt) in mipsvm
    w0(o);
  };
  vm._ioRead = o => {
    if (o >= 0x800 && o < 0x804) {
      const i = cd.idx;
      if (o === 0x800) io[o] = i | 0x18 | (cd.resPos < cd.res.length ? 0x20 : 0) | (cd.fifo && cd.fpos < cd.fifo.length ? 0x40 : 0);
      else if (o === 0x801) io[o] = cd.resPos < cd.res.length ? cd.res[cd.resPos++] : 0;
      else if (o === 0x802) io[o] = cd.fifo && cd.fpos < cd.fifo.length ? cd.fifo[cd.fpos++] : 0;
      else io[o] = (i & 1 ? cd.IF : cd.IE) | 0xE0;
      return;
    }
    return r0(o);
  };
  // The drive as the save left it (recomp savestate section 0x0B, cdrom.c cdrom_snap_emit; fields counted from the end,
  // mode_reg = len - 112, measured on all saves: 0xA8 in play, 0xE8 in slot 11 mid-XA). Without it the drive started at
  // mode 0 (2048-byte sectors, single speed) while the game's libcd still believed 0xA8: the first load after a save
  // asked for 2340-byte sectors, took their 12-byte header (MSF check), never matched, read on for 300 VBlanks, then
  // its timeout re-initialised the drive (Init, LBA 16, SeekL, Setmode a8) and read again. Measured (tools/vm/cddoor.js,
  // slot 2 door 0 -> 9/3): door state 3 334 -> 25 VBlanks, the whole door 730 -> 411 (12.2 s -> 6.9 s), same RAM.
  cd.restore = c => {
    if (!c || c.length < 200) return false;
    const d = new DataView(c.buffer, c.byteOffset, c.byteLength), M = c.length - 112;
    cd.mode = c[M]; cd.stat = c[1]; cd.IE = c[3] & 0x1F; cd.filt = [c[M + 6], c[M + 7]];
    if (d.getInt32(M - 16, true)) {                                   // a read in progress: carry on from its position
      cd.lba = d.getInt32(M - 12, true) * 4500 + d.getInt32(M - 8, true) * 75 + d.getInt32(M - 4, true) - 150; cd.reading = true;
      const dl = d.getInt32(M + 2, true); nextSector(dl > 0 ? Math.min(Math.round(dl * 0.71), SECT * 2) : SECT);
    } else cd.stat &= ~0xE0;
    return true;
  };
  // The inverse of cd.restore (the viewer's own savestates, gvmworker.js gstSave): a 312-byte section with exactly the
  // fields restore reads (mode at len - 112, stat, IE, the XA filter, a read in progress as its MSF and the time to its
  // next sector in hardware cycles); every other byte 0. Lossy by design, as restore is: snap/unsnap below carry the rest.
  cd.save = () => {
    const c = new Uint8Array(312), d = new DataView(c.buffer), M = c.length - 112, f = cd.xa ? [cd.xa.file, cd.xa.chan] : cd.filt || [0, 0];
    c[M] = cd.mode; c[1] = cd.stat; c[3] = cd.IE; c[M + 6] = f[0]; c[M + 7] = f[1];
    if (cd.reading) {
      const a = cd.lba + 150, e = cd.q.find(e => e.sector);
      d.setInt32(M - 16, 1, true); d.setInt32(M - 12, a / 4500 | 0, true); d.setInt32(M - 8, (a / 75 | 0) % 60, true); d.setInt32(M - 4, a % 75, true);
      d.setInt32(M + 2, e ? Math.max(1, Math.round((e.t - vm.cycles) / 0.71)) : 0, true);
    }
    return c;
  };
  // The whole drive, exactly (gvmworker.js gstSave / gstApply): queued responses and sectors as cycles from now, the
  // response and parameter FIFOs, the sector in the data FIFO (its own copy: a newer sector can replace cd.sec while the
  // FIFO still reads the old one), the XA decoder's filter, matrix and ADPCM history, and the device event's due time.
  cd.snap = () => ({
    o: {idx: cd.idx, par: cd.par.slice(), res: Array.from(cd.res), resPos: cd.resPos, IE: cd.IE, IF: cd.IF, mode: cd.mode, loc: cd.loc, lba: cd.lba,
        reading: cd.reading, stat: cd.stat, fpos: cd.fpos, head: Array.from(cd.head), sectors: cd.sectors, fresh: !!cd.fresh,
        q: cd.q.map(e => ({dt: e.t - vm.cycles, int: e.int, bytes: e.bytes ? Array.from(e.bytes) : undefined, sector: e.sector || undefined})),
        ev: vm.evAt === Infinity ? null : vm.evAt - vm.cycles,
        xa: cd.xa ? {hl: cd.xa.hl.slice(), hr: cd.xa.hr.slice(), key: cd.xa.key, vol: cd.xa.vol.map(r => r.slice()), pend: cd.xa.pend.map(r => r.slice()),
                     mute: cd.xa.mute, file: cd.xa.file, chan: cd.xa.chan} : null},
    sec: cd.sec ? cd.sec.slice() : null, fifo: cd.fifo ? cd.fifo.slice() : null});
  cd.unsnap = (o, sec, fifo) => {
    Object.assign(cd, {idx: o.idx, par: o.par.slice(), res: o.res.slice(), resPos: o.resPos, IE: o.IE, IF: o.IF, mode: o.mode, loc: o.loc, lba: o.lba,
      reading: o.reading, stat: o.stat, fpos: o.fpos, sectors: o.sectors, fresh: o.fresh, sec: sec || null, fifo: fifo || null});
    cd.head.set(o.head);
    cd.q = o.q.map(e => e.sector ? {t: vm.cycles + e.dt, sector: true} : {t: vm.cycles + e.dt, int: e.int, bytes: e.bytes});
    vm.evAt = o.ev === null ? Infinity : vm.cycles + o.ev;
    if (o.xa && cd.xa) { const X = cd.xa; X.hl = o.xa.hl.slice(); X.hr = o.xa.hr.slice(); X.key = o.xa.key; X.vol = o.xa.vol.map(r => r.slice());
      X.pend = o.xa.pend.map(r => r.slice()); X.mute = o.xa.mute; X.file = o.xa.file; X.chan = o.xa.chan; }
  };
  cd.discSectors = 0;
  return cd;
}

if (typeof module !== 'undefined') module.exports = {cdInstall};
