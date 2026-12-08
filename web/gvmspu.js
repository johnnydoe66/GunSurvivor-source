// gvmspu.js - the PSX SPU for mipsvm.js: a line-by-line port of the recomp's clean-room SPU model
// (re-recomp/psxrecomp/runtime/src/spu.c + spu_gauss.h), so the game's own sound driver makes the sound.
//   24 ADPCM voices: block decode (filters 0-4), Gaussian 4-tap interpolation, pitch 0x1000 = 44100 Hz, ADSR
//   (Beetle's CalcVCDelta rate machine), END/REPEAT/ENDX latches, noise (NON), volume sweeps, the 22050 Hz reverb
//   engine in its SPU-RAM work area, capture buffers, the SPU RAM IRQ compare (I_STAT bit 9), and the CD input bus
//   fed by the XA decoder (gvmcd.js). Register reads return what spu.c returns (ENDX, CURVOL, SPUSTAT, sweeps).
// The whole state is loaded from the savestate: section 0x09 (registers + voices + DSP tail, spu_snapshot_read's wire
// layout) and 0x0A (512 KB SPU RAM). Output is 44100 Hz stereo, clocked from the VM's VBlanks (735.7 samples each,
// 44100 / 59.94), and rendered up to "now" before every register access so a key-on lands at its place in the frame.
'use strict';

const SPU_GAUSS = new Int16Array([
  -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,0,0,0,0,0,0,0,1,1,1,1,2,2,2,3,3,3,4,4,5,5,6,7,7,8,9,9,10,11,12,13,14,
  15,16,17,18,19,21,22,24,25,27,28,30,32,33,35,37,39,41,44,46,48,51,53,56,58,61,64,67,70,73,77,80,84,87,91,95,99,103,107,111,
  116,120,125,130,135,140,145,150,156,161,167,173,179,186,192,199,205,212,219,227,234,242,250,257,266,274,283,291,300,309,319,328,
  338,348,358,369,379,390,401,412,424,436,448,460,473,485,498,512,525,539,553,567,582,597,612,627,643,659,675,692,708,726,743,761,
  779,797,816,835,854,874,894,914,935,956,977,999,1020,1043,1066,1089,1112,1136,1160,1184,1209,1234,1260,1286,1312,1339,1366,1394,1422,1450,1479,1508,
  1537,1567,1598,1628,1660,1691,1723,1756,1789,1822,1856,1890,1924,1959,1995,2031,2067,2104,2141,2179,2217,2256,2295,2334,2374,2415,2456,2497,2539,2582,2624,2668,
  2712,2756,2801,2846,2892,2938,2985,3032,3079,3128,3176,3225,3275,3325,3376,3427,3479,3531,3584,3637,3691,3745,3799,3855,3910,3967,4023,4081,4138,4197,4255,4315,
  4374,4435,4495,4557,4619,4681,4744,4807,4871,4935,5000,5065,5131,5197,5264,5332,5399,5468,5536,5606,5676,5746,5817,5888,5959,6032,6104,6177,6251,6325,6400,6475,
  6550,6626,6702,6779,6856,6934,7012,7091,7170,7249,7329,7409,7490,7571,7653,7735,7817,7900,7983,8066,8150,8234,8319,8404,8489,8575,8661,8748,8834,8922,9009,9097,
  9185,9273,9362,9451,9541,9630,9720,9811,9901,9992,10083,10174,10266,10358,10450,10542,10635,10727,10820,10913,11007,11100,11194,11288,11382,11476,11571,11665,11760,11855,11950,12045,
  12140,12236,12331,12427,12522,12618,12714,12809,12905,13001,13097,13193,13289,13385,13481,13577,13673,13769,13865,13961,14056,14152,14248,14343,14439,14534,14630,14725,14820,14915,15010,15104,
  15199,15293,15387,15481,15575,15669,15762,15855,15948,16041,16133,16226,16317,16409,16500,16592,16682,16773,16863,16953,17042,17131,17220,17308,17396,17484,17571,17658,17744,17830,17916,18001,
  18086,18170,18254,18337,18420,18502,18584,18665,18746,18826,18905,18985,19063,19141,19219,19295,19372,19447,19522,19597,19671,19744,19816,19888,19959,20030,20100,20169,20238,20306,20373,20439,
  20505,20570,20634,20698,20760,20822,20884,20944,21004,21063,21121,21178,21235,21290,21345,21399,21452,21505,21556,21607,21657,21706,21754,21801,21848,21893,21938,21982,22025,22066,22107,22148,
  22187,22225,22262,22299,22334,22369,22402,22435,22467,22498,22527,22556,22584,22611,22637,22662,22686,22709,22731,22752,22772,22791,22809,22826,22842,22857,22872,22885,22897,22908,22918,22927,
  22935,22942,22948,22953,22957,22960,22962,22963]);

const SPU_RAM_SIZE = 0x80000, SPU_NV = 24;
const SPU_STATE = ['ram', 'regs', 'transfer', 'endx', 'irqFlag', 'lfsr', 'ntimer', 'revCur', 'revPhase', 'holdL', 'holdR', 'outL', 'outR',
  'capture', 'cdRing', 'cdR', 'cdW', 'cdN', 'cdHold', 'cdIdle', 'cdLL', 'cdLR', 'hq', 'enh', 'roomSize', 'enhLvl', 'vtag', 'saVox', 'saPos'];
const spuC16 = v => v > 32767 ? 32767 : v < -32768 ? -32768 : v;
const spuS16 = v => (v << 16) >> 16;
const spuRI = a => (a - 0x1F801C00) >> 1;                         // register index of an SPU address
const SPU_ATTACK = 0, SPU_DECAY = 1, SPU_SUSTAIN = 2, SPU_RELEASE = 3;
const SPU_F0 = [0, 60, 115, 98, 122], SPU_F1 = [0, 0, -52, -55, -60];

const spuD = new Int32Array(2);                                    // calcVcDelta's result: [inc, div] (no array per sample)
function calcVcDelta(zs, speed, logMode, decMode, inv, current) {
  let inc = 7 - (speed & 3);
  if (inv) inc = ~inc;
  let div = 32768;
  if (speed < 0x2C) inc = inc << ((0x2F - speed) >> 2);
  if (speed >= 0x30) div >>= (speed - 0x2C) >> 2;
  if (logMode) {
    if (decMode) inc = (current * inc) >> 15;
    else if ((current & 0x7FFF) >= 0x6000) {
      if (speed < 0x28) inc >>= 2;
      else if (speed >= 0x2C) div >>= 2;
      else { inc >>= 1; div >>= 1; }
    }
  }
  if (div === 0 && speed < zs) div = 1;
  spuD[0] = inc; spuD[1] = div;
}

function spuMulV(vol, s) { const p = vol * s; return p >= -0x80000000 && p <= 0x7FFFFFFF ? p >> 15 : Math.floor(p / 32768); }   // integers: >> 15 = floor(/32768) inside int32 (bug 38)
// Master limiter (NOT THE GAME; user 2026-10-18 "make sure no peaking happens"): the last stage of every output (the
// worklet's render / saPost and the PCM chunks), on by default (spu.lim). 1.45 ms look-ahead: a sample that would pass
// the ceiling (-1 dBFS, 29204) starts the gain down LA samples before it leaves the delay line, linearly, so the gain
// is already low enough when it does; held LA samples, then back up over ~150 ms. Nothing reaches the 16-bit clamp
// behind it (spu.limHits counts samples that still would: 0 is the claim). With it on, the hardware's clamp of the voice
// sum before the main volume (spuC16(mix + wet)) is left out too, so a loud sum is turned down instead of squared off.
// frames: just over one decoded sector (2352 at 44.1 kHz), i.e. a line plays once its second sector is in: ~53 ms after
// the first. Measured (jittered pushes, 8 runs x 4 s, lateness 0-60 ms): no prebuffer 53-67 clicks, one sector 16-23
// (the ring still runs dry mid-line), two sectors 0; any value up to 2352 acts as one sector (a push is 2352 frames)
const CD_PRE = 2353;
const LIM_LA = 64, LIM_C = 29204, LIM_R = 1 - Math.exp(-1 / (0.15 * 44100));
// gain = the box average (LA long) of the smallest needed gain over the last 2 LA samples: every term of the average
// that is applied while a sample is in the delay's last stage has seen that sample, so the gain at its exit is never
// above what it needs. The release then only lifts slower (lower gain: still safe).
function spuLimNew() { return {bl: new Float32Array(LIM_LA), br: new Float32Array(LIM_LA), i: 0, k: 0,
  qi: new Float64Array(2 * LIM_LA + 1).fill(-1), qv: new Float32Array(2 * LIM_LA + 1).fill(1), qh: 0, qn: 1,   // the window's minimum queue; starts as the window of ones
  m: new Float32Array(LIM_LA).fill(1), mi: 0, sum: LIM_LA, g: 1}; }
function spuLim(S, l, r) {
  const M = S.limS || (S.limS = spuLimNew()), pk = Math.max(Math.abs(l), Math.abs(r));
  // the smallest of the last 2 LA needed gains (ones before the first): a monotonic queue instead of a scan of all
  // 2 LA a sample (12 % of the SPU, bug 38); the same float32 values, so the same minimum
  const t = Math.fround(pk > LIM_C ? LIM_C / pk : 1), Q = 2 * LIM_LA + 1, k = M.k++;
  while (M.qn && M.qv[(M.qh + M.qn - 1) % Q] >= t) M.qn--;
  M.qi[(M.qh + M.qn) % Q] = k; M.qv[(M.qh + M.qn) % Q] = t; M.qn++;
  while (M.qi[M.qh] <= k - 2 * LIM_LA) { M.qh = (M.qh + 1) % Q; M.qn--; }
  const mn = M.qv[M.qh];
  M.sum += mn - M.m[M.mi]; M.m[M.mi] = mn; M.mi = (M.mi + 1) % LIM_LA;
  const want = Math.min(1, M.sum / LIM_LA);
  M.g = want < M.g ? want : M.g + (want - M.g) * LIM_R;
  const ol = M.bl[M.i] * M.g, or = M.br[M.i] * M.g; M.bl[M.i] = l; M.br[M.i] = r; M.i = (M.i + 1) % LIM_LA;
  if (Math.abs(ol) > 32767 || Math.abs(or) > 32767) S.limHits++;
  S.oL = ol; S.oR = or;
}
function spuSoft(v) { const C = 32000; return Math.abs(v) < 24000 ? v : Math.sign(v) * (24000 + (C - 24000) * Math.tanh((Math.abs(v) - 24000) / (C - 24000))); }
function spuAt(v, k) { const o = v.si - k; return o >= 0 ? v.s[o] : v.prev[3 + o]; }   // decoded sample k back (the previous block's tail below 0)

// The mixer's equalizer: 5 bands (low shelf 80 Hz, peaks at 250 Hz / 1 kHz / 3.5 kHz with Q 1, high shelf 10 kHz),
// RBJ biquads at the SPU's 44100 Hz, +-12 dB each. A flat set is null, so no EQ costs nothing and stays bit-exact.
const SPU_EQ_BANDS = [[0, 80], [1, 250], [1, 1000], [1, 3500], [2, 10000]];
function spuEqMake(db, streams) {
  if (!db || !db.some(Boolean)) return null;
  const c = [];
  for (let k = 0; k < 5; k++) {
    const g = +db[k] || 0; if (!g) continue;
    const [t, f] = SPU_EQ_BANDS[k], A = Math.pow(10, g / 40), w = 2 * Math.PI * f / 44100, cs = Math.cos(w), sn = Math.sin(w);
    let b0, b1, b2, a0, a1, a2;
    if (t === 1) { const al = sn / 2; b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; }
    else {
      const sA = 2 * Math.sqrt(A) * sn / 2 * Math.SQRT2, P = A + 1, M = A - 1;
      if (t === 0) { b0 = A * (P - M * cs + sA); b1 = 2 * A * (M - P * cs); b2 = A * (P - M * cs - sA); a0 = P + M * cs + sA; a1 = -2 * (M + P * cs); a2 = P + M * cs - sA; }
      else { b0 = A * (P + M * cs + sA); b1 = -2 * A * (M + P * cs); b2 = A * (P + M * cs - sA); a0 = P - M * cs + sA; a1 = 2 * (M - P * cs); a2 = P - M * cs - sA; }
    }
    c.push(b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0);
  }
  const n = c.length / 5;
  return {db: db.map(x => +x || 0), n, c: Float64Array.from(c), s: new Float64Array(n * 4 * streams)};
}
// Dynamic range: d in -100..100. A stereo-linked level follower (5 ms attack, 120 ms release) and a gain that moves
// the level toward (narrow, d < 0: up to 4:1) or away from (wide, d > 0: up to 1:1.5) -18 dBFS, above and below it,
// clamped to -18..+12 dB and held at its -60 dBFS value below that (silence is not pumped up).
function spuDynMake(d) { return {d, k: d < 0 ? d / 100 * 0.75 : d / 100 * 0.5, env: 0}; }
const SPU_DYN_A = Math.exp(-1 / (0.005 * 44100)), SPU_DYN_R = Math.exp(-1 / (0.12 * 44100));
function spuDynRun(D, l, r) {
  const x = Math.max(Math.abs(l), Math.abs(r)), c = x > D.env ? SPU_DYN_A : SPU_DYN_R;
  D.env = c * D.env + (1 - c) * x;
  const lv = Math.max(20 * Math.log10(D.env / 32768 + 1e-9), -60);
  const g = Math.min(12, Math.max(-18, (lv + 18) * D.k));
  return Math.pow(10, g / 20);
}
function spuEqRun(e, st, x) {                                  // one sample through the set, stream st (0/1 = L/R, 2/3 = send)
  const c = e.c, s = e.s; let o = st * e.n * 4;
  for (let b = 0, j = 0; b < e.n; b++, j += 5, o += 4) {
    const y = c[j] * x + c[j + 1] * s[o] + c[j + 2] * s[o + 1] - c[j + 3] * s[o + 2] - c[j + 4] * s[o + 3];
    s[o + 1] = s[o]; s[o] = x; s[o + 3] = s[o + 2]; s[o + 2] = Math.abs(y) < 1e-12 ? 0 : y; x = y;
  }
  return x;
}

class SPU {
  constructor(irq) {
    this.irq = irq;                                            // raise I_STAT bit 9
    this.ram = new Uint8Array(SPU_RAM_SIZE);
    this.regs = new Uint16Array(256);
    this.v = [];
    for (let i = 0; i < SPU_NV; i++) this.v.push({active: 0, cur: 0, rep: 0, s: new Int16Array(28), prev: new Int16Array(3), si: 0, phase: 0,
      h1: 0, h2: 0, flags: 0, env: 0, div: 0, ph: SPU_ATTACK});
    this.sw = [];                                              // sweep envelopes: [voice*2 + ch], then main L/R at 48/49
    for (let i = 0; i < 50; i++) this.sw.push({level: 0, div: 0});
    this.transfer = 0; this.endx = 0; this.irqFlag = 0; this.lfsr = 0; this.ntimer = 0;
    this.revCur = 0; this.revPhase = 0; this.holdL = 0; this.holdR = 0; this.outL = 0; this.outR = 0; this.capture = 0;
    this.cdRing = new Int16Array(44100 * 8 * 2); this.cdR = 0; this.cdW = 0; this.cdN = 0; this.cdPre = true; this.cdHold = true; this.cdIdle = 0; this.cdLL = 0; this.cdLR = 0;
    // Mixer channels (viewer, NOT the hardware; all gains 1 = bit-exact). vtag[voice] & 15 = the channel of what that voice was
    // last keyed for, decided at each key-on by onKon(voice) from libsnd's voice table (the worker reads RAM; op 5 tells
    // the mirror). gCh[channel] = its gain. Channels (gvmworker.js sndChannel): 0 music (sequence voices), 1 ambience
    // (voices 16/17, which TEST.BIN's BGM volume 800811EC scales), 2 room effects (bank slot 6), 3 enemies (slots 3-5),
    // 4 player (slot 1), 5 common (slot 2), 6 system (slot 0), 7 speech / XA (the CD input), 8 other.
    // The rest of vtag names the bank / program / tone / MIDI channel / sequence (bit layout: gvmworker.js sndChannel).
    // gRule = the mixer's [mask, value, gain] rules (a track, an instrument, a sample), multiplied in for every voice
    // whose (tag & mask) === value. gV[voice] = the product, recomputed at each key-on and each gain change.
    this.vtag = new Uint32Array(SPU_NV); this.gCh = new Float32Array(9).fill(1); this.gRule = []; this.gV = new Float32Array(SPU_NV).fill(1);
    // Equalizer (the mixer's, not the hardware): eq[channel] = that channel's 5-band filter set (spuEqMake) or null,
    // run on the channel's summed voices, its reverb send filtered the same way; meq = the master EQ on the final mix.
    this.eq = new Array(9).fill(null); this.eqAny = false; this.meq = null; this.bus = new Float64Array(36);
    // Stereo width per channel (wCh: 0 mono, 1 as keyed, 2 wide; mid/side on each voice) and the master's (mw); dynamic
    // range per channel (dyn: spuDynMake, on the channel's bus like the EQ) and the master's (mdyn).
    this.wCh = new Float32Array(9).fill(1); this.lim = true; this.limS = null; this.limHits = 0; this.oL = 0; this.oR = 0; this.mw = 1; this.dyn = new Array(9).fill(null); this.mdyn = null;
    this.pos = 0;                                              // samples rendered since start
    this.out = []; this.chunk = null; this.chunkN = 0;
    // Steam Audio (NOT the game; the checkbox "Steam Audio (not the game)", gamevm.js). saVox[voice] = the positioned
    // source that voice belongs to (-1 none), saPos = each source's position (3 ints, game units) and the listener's
    // (x y z yaw at 48-51), both kept by the worker from the game's own 3D-sound state (gvmworker.js spuSa) and sent with
    // op 6. saF (the audio thread only, while the box is on and the module is up) routes those voices through phonon
    // instead of the game's pan; null = the mix above, untouched.
    this.saVox = new Int8Array(SPU_NV).fill(-1); this.saPos = new Int32Array(64); this.saF = null;
  }

  // ---- savestate: spu_snapshot_read wire layout (all little-endian, packed) ----
  load(sec9, secA) {
    if (secA) this.ram.set(secA.subarray(0, SPU_RAM_SIZE));
    if (!sec9 || sec9.length !== 512 + SPU_NV * 106 + 64) return false;
    const d = new DataView(sec9.buffer, sec9.byteOffset, sec9.byteLength);
    let o = 0;
    const u8 = () => d.getUint8(o++), u16 = () => { const x = d.getUint16(o, true); o += 2; return x; }, i16 = () => { const x = d.getInt16(o, true); o += 2; return x; };
    const u32 = () => { const x = d.getUint32(o, true); o += 4; return x; }, i32 = () => { const x = d.getInt32(o, true); o += 4; return x; };
    for (let i = 0; i < 256; i++) this.regs[i] = u16();
    for (let i = 0; i < SPU_NV; i++) {
      const v = this.v[i];
      v.active = i32(); v.cur = u32(); v.rep = u32();
      for (let k = 0; k < 28; k++) v.s[k] = i16();
      for (let k = 0; k < 3; k++) v.prev[k] = i16();
      v.si = i32(); v.phase = u32(); v.h1 = i16(); v.h2 = i16(); v.flags = u8(); v.env = u16(); v.div = u32(); v.ph = u8();
      for (let ch = 0; ch < 2; ch++) { this.sw[i * 2 + ch].level = i16(); this.sw[i * 2 + ch].div = u32(); }
    }
    this.transfer = u32(); u32(); this.endx = u32(); u32(); u32();
    this.irqFlag = u8(); this.lfsr = u16(); this.ntimer = i32(); this.revCur = u32(); this.revPhase = u8();
    this.holdL = i32(); this.holdR = i32(); this.outL = i32(); this.outR = i32(); this.capture = u32();
    for (let ch = 0; ch < 2; ch++) { this.sw[48 + ch].level = i16(); this.sw[48 + ch].div = u32(); }
    return o === sec9.length;
  }
  // The inverse of load (the viewer's own savestates, gvmworker.js gstSave): the same wire layout field for field; the
  // three words load skips (after transfer, two after endx) are written 0.
  save() {
    const sec9 = new Uint8Array(512 + SPU_NV * 106 + 64), d = new DataView(sec9.buffer);
    let o = 0;
    const u8 = x => d.setUint8(o++, x), u16 = x => { d.setUint16(o, x, true); o += 2; }, i16 = x => { d.setInt16(o, x, true); o += 2; };
    const u32 = x => { d.setUint32(o, x >>> 0, true); o += 4; }, i32 = x => { d.setInt32(o, x | 0, true); o += 4; };
    for (let i = 0; i < 256; i++) u16(this.regs[i]);
    for (let i = 0; i < SPU_NV; i++) {
      const v = this.v[i];
      i32(v.active); u32(v.cur); u32(v.rep);
      for (let k = 0; k < 28; k++) i16(v.s[k]);
      for (let k = 0; k < 3; k++) i16(v.prev[k]);
      i32(v.si); u32(v.phase); i16(v.h1); i16(v.h2); u8(v.flags); u16(v.env); u32(v.div); u8(v.ph);
      for (let ch = 0; ch < 2; ch++) { i16(this.sw[i * 2 + ch].level); u32(this.sw[i * 2 + ch].div); }
    }
    u32(this.transfer); u32(0); u32(this.endx); u32(0); u32(0);
    u8(this.irqFlag); u16(this.lfsr); i32(this.ntimer); u32(this.revCur); u8(this.revPhase);
    i32(this.holdL); i32(this.holdR); i32(this.outL); i32(this.outR); u32(this.capture);
    for (let ch = 0; ch < 2; ch++) { i16(this.sw[48 + ch].level); u32(this.sw[48 + ch].div); }
    if (o !== sec9.length) throw new Error('spu save: ' + o + ' of ' + sec9.length + ' bytes');
    return [sec9, this.ram.slice()];
  }

  R(a) { return this.regs[spuRI(a)]; }
  RV(a) { return spuS16(this.regs[spuRI(a)]); }

  irqCheck(addr, len) {
    if (!(this.R(0x1F801DAA) & 0x40) || !len) return;
    const target = this.R(0x1F801DA4), a = addr & (SPU_RAM_SIZE - 1);
    for (let u = a >> 3, last = (a + len - 1) >> 3; u <= last; u++) {
      if ((u & 0xFFFF) === target) { if (!this.irqFlag) { this.irqFlag = 1; this.irq(); } return; }
    }
  }

  // ---- envelopes ----
  adsrRun(idx, v) {
    // calcVcDelta inline on locals (bug 38: once per voice per sample); the same inc/div as before
    const lo = this.regs[idx * 8 + 4], hi = this.regs[idx * 8 + 5];
    if (v.ph === SPU_ATTACK && v.env === 0x7FFF) v.ph = SPU_DECAY;
    let zs, speed, logMode, decMode, inv, reset;
    switch (v.ph) {
      case SPU_ATTACK: zs = 0x7F; speed = (lo >> 8) & 0x7F; logMode = (lo >> 15) & 1; decMode = 0; inv = 0; reset = 0x7FFF; break;
      case SPU_DECAY: zs = 0x1F << 2; speed = ((lo >> 4) & 15) << 2; logMode = 1; decMode = 1; inv = 1; reset = 0; break;
      case SPU_SUSTAIN: { const susDec = (hi >> 14) & 1; zs = 0x7F; speed = (hi >> 6) & 0x7F; logMode = (hi >> 15) & 1; decMode = susDec; inv = susDec; reset = susDec ? 0 : 0x7FFF; break; }
      case SPU_RELEASE: zs = 0x1F << 2; speed = (hi & 0x1F) << 2; logMode = (hi >> 5) & 1; decMode = 1; inv = 1; reset = 0; break;
      default: return;
    }
    const current = (v.env << 16) >> 16;
    let inc = 7 - (speed & 3), div = 32768;
    if (inv) inc = ~inc;
    if (speed < 0x2C) inc = inc << ((0x2F - speed) >> 2);
    if (speed >= 0x30) div >>= (speed - 0x2C) >> 2;
    if (logMode) {
      if (decMode) inc = (current * inc) >> 15;
      else if ((current & 0x7FFF) >= 0x6000) {
        if (speed < 0x28) inc >>= 2;
        else if (speed >= 0x2C) div >>= 2;
        else { inc >>= 1; div >>= 1; }
      }
    }
    if (div === 0 && speed < zs) div = 1;
    v.div = (v.div + div) >>> 0;
    if (v.div & 0x8000) {
      const prev = v.env;
      v.div = 0;
      v.env = (v.env + inc) & 0xFFFF;
      if (v.ph === SPU_ATTACK) { if (((prev ^ v.env) & v.env) & 0x8000) v.env = reset; }
      else if (v.env & 0x8000) v.env = reset;
      if (v.ph === SPU_DECAY && v.env < (((lo & 15) + 1) << 11)) v.ph = SPU_SUSTAIN;
    }
  }
  sweepWrite(e, raw) { if (!(raw & 0x8000)) e.level = spuS16(raw << 1); e.div = 0; }
  sweepStep(e, raw) {
    if (!(raw & 0x8000)) return;
    const expMode = (raw >> 14) & 1, dec = (raw >> 13) & 1, neg = (raw >> 12) & 1;
    let w = e.level; if (neg) w = -w; if (w < 0) w = 0; if (w > 0x7FFF) w = 0x7FFF;
    calcVcDelta(0x7F, raw & 0x7F, expMode, dec, dec, w);
    e.div = (e.div + spuD[1]) >>> 0;
    if (e.div & 0x8000) { e.div = 0; w += spuD[0]; if (w < 0) w = 0; if (w > 0x7FFF) w = 0x7FFF; e.level = spuS16(neg ? -w : w); }
  }
  vol(raw, e) { return raw & 0x8000 ? e.level : spuS16(raw << 1); }

  // ---- voices ----
  decodeBlock(i, v) {
    let addr = v.cur & (SPU_RAM_SIZE - 1);
    if (addr + 16 > SPU_RAM_SIZE) addr = 0;
    this.irqCheck(addr, 16);
    const M = this.ram, hdr = M[addr], flags = M[addr + 1];
    let shift = hdr & 15, filter = (hdr >> 4) & 15;
    if (filter > 4) filter = 0;
    if (shift > 12) shift = 12;
    v.prev[0] = v.s[25]; v.prev[1] = v.s[26]; v.prev[2] = v.s[27];
    const f0 = SPU_F0[filter], f1 = SPU_F1[filter];
    let h1 = v.h1, h2 = v.h2, n = 0;
    for (let b = 0; b < 14; b++) {
      const p = M[addr + 2 + b];
      for (let k = 0; k < 2; k++) {
        let s4 = k ? p >> 4 : p & 15; if (s4 & 8) s4 -= 16;
        let s = (s4 << 12) >> shift;
        s += (h1 * f0 + h2 * f1 + 32) >> 6;
        s = spuC16(s); h2 = h1; h1 = s; v.s[n++] = s;
      }
    }
    v.h1 = h1; v.h2 = h2;
    if (flags & 4) { v.rep = addr; this.regs[i * 8 + 7] = addr >> 3; }
    v.flags = flags; v.si = 0; v.cur = (addr + 16) & (SPU_RAM_SIZE - 1);
    if (flags & 1) this.endx |= 1 << i;
  }
  gauss(v) {
    const g = (v.phase >> 4) & 0xFF, si = v.si;
    if (si >= 3) { const S = v.s; return (SPU_GAUSS[0xFF - g] * S[si - 3] + SPU_GAUSS[0x1FF - g] * S[si - 2] + SPU_GAUSS[0x100 + g] * S[si - 1] + SPU_GAUSS[g] * S[si]) >> 15; }
    return (SPU_GAUSS[0xFF - g] * spuAt(v, 3) + SPU_GAUSS[0x1FF - g] * spuAt(v, 2) + SPU_GAUSS[0x100 + g] * spuAt(v, 1) + SPU_GAUSS[g] * spuAt(v, 0)) >> 15;
  }
  // Enhancement (off = the hardware): the SPU's Gaussian 4-tap is a low-pass that dulls every sample above ~10 kHz
  // (it rolls off from well below Nyquist even at pitch 0x1000). With `hq` the same four decoded samples at the same
  // position (between the 2nd and 3rd oldest, where the Gaussian weights centre) are joined by a Catmull-Rom cubic,
  // which keeps the top octave. Which sample plays, when, and at what envelope/volume is unchanged.
  cubic(v) {
    const p0 = spuAt(v, 3), p1 = spuAt(v, 2), p2 = spuAt(v, 1), p3 = spuAt(v, 0), t = v.phase / 4096;
    return spuC16(Math.round(p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)))));
  }
  nextSample(i, non) {
    const v = this.v[i];
    if (!v.active) return 0;
    if (v.si >= 28) {
      if (v.flags & 1) {
        v.cur = v.rep & (SPU_RAM_SIZE - 1);
        if (!(v.flags & 2)) { v.ph = SPU_RELEASE; v.div = 0; v.env = 0; }
      }
      this.decodeBlock(i, v);
    }
    const raw = (non >>> i) & 1 ? spuS16(this.lfsr) : (this.hq ? this.cubic(v) : spuS16(this.gauss(v)));
    const shaped = spuC16((raw * v.env) >> 15);
    this.adsrRun(i, v);
    if (v.ph === SPU_RELEASE && v.env === 0) v.active = 0;
    let pitch = this.regs[i * 8 + 2] & 0x3FFF; if (pitch === 0) pitch = 0x1000;
    v.phase += pitch;
    while (v.phase >= 0x1000) { v.phase -= 0x1000; v.si++; if (v.si >= 28) break; }
    return shaped;
  }
  keyOn(mask) {
    if (mask) this.kons = (this.kons || 0) + 1;                // gvmworker.js: the demo's tail is held until the next key-on
    for (let i = 0; i < SPU_NV; i++) {
      if (!((mask >>> i) & 1)) continue;
      const v = this.v[i];
      v.s.fill(0); v.prev.fill(0); v.phase = 0; v.h1 = v.h2 = 0; v.flags = 0;
      v.active = 1; v.cur = (this.regs[i * 8 + 3] << 3) & (SPU_RAM_SIZE - 1); v.rep = (this.regs[i * 8 + 7] << 3) & (SPU_RAM_SIZE - 1);
      v.si = 28; v.env = 0; v.div = 0; v.ph = SPU_ATTACK;
      if (this.konLog) this.konLog.push(this.pos, i, v.cur);       // debugging (gvmworker.js 'konlog'): clock, voice, sample
      this.endx &= ~(1 << i);
    }
  }
  keyOff(mask) {
    for (let i = 0; i < SPU_NV; i++) if (((mask >>> i) & 1) && this.v[i].active) { this.v[i].ph = SPU_RELEASE; this.v[i].div = 0; }
  }
  noiseClock(ctrl) {
    const step = 4 + ((ctrl >> 8) & 3), reload = 0x20000 >> ((ctrl >> 10) & 15);
    this.ntimer -= step;
    if (this.ntimer < 0) {
      const L = this.lfsr, par = ((L >> 15) ^ (L >> 12) ^ (L >> 11) ^ (L >> 10) ^ 1) & 1;
      this.lfsr = ((L << 1) | par) & 0xFFFF;
      this.ntimer += reload; if (this.ntimer < 0) this.ntimer += reload;
    }
  }
  captureWrite(base, s) {
    const a = (base + this.capture) & (SPU_RAM_SIZE - 1);
    this.irqCheck(a, 2); this.ram[a] = s & 0xFF; this.ram[a + 1] = (s >> 8) & 0xFF;
  }

  // ---- reverb (22050 Hz) ----
  mbase() { return (this.R(0x1F801DA2) << 3) & 0x7FFFE; }
  // Time passed in silence (a door's worth, viewer-mode room cuts): every voice ended, the reverb work area and the
  // added room reverb's lines emptied, so nothing of the previous room rings on.
  silence() {
    for (const v of this.v) { v.active = 0; v.env = 0; }
    this.ram.fill(0, this.mbase(), SPU_RAM_SIZE);
    this.E = null;
    this.cdN = this.cdR = this.cdW = 0; this.cdHold = true; this.cdIdle = 0; this.cdLL = this.cdLR = 0;   // CD/XA audio buffered from the save
    this.outL = this.outR = this.holdL = this.holdR = 0; this.revPhase = 0;
  }
  ea(reg, bias) {
    const size = this._rs;                            // set once per reverbStep (the base cannot change inside one)
    let rel = this._rc + (this.regs[(reg - 0x1F801C00) >> 1] << 3) + bias; while (rel >= size) rel -= size; while (rel < 0) rel += size;   // = % size, wrapped up (no division: bug 38)
    return (this._rb + rel) & 0x7FFFE;
  }
  rr(reg, bias) { const a = this.ea(reg, bias); if (this._rirq) this.irqCheck(a, 2); return spuS16(this.ram[a] | (this.ram[a + 1] << 8)); }
  rw(reg, val, wren) { if (!wren) return; const a = this.ea(reg, 0), s = spuC16(val); if (this._rirq) this.irqCheck(a, 2); this.ram[a] = s & 0xFF; this.ram[a + 1] = (s >> 8) & 0xFF; }
  reverbStep(inL, inR, wren) {
    if ((this.regs[0xD5] & 0x40) !== 0) return this.reverbStepIrq(inL, inR, wren);   // SPU IRQ on: the checked path below
    // reverbStepIrq with rr/rw/ea/spuMulV inline (bug 38: the reverb was half the SPU's time); the same reads and writes in
    // the same order (an APF line is read back after its write: with a zero delay it is the same word)
    const regs = this.regs, M = this.ram, rb = this.mbase(), size = SPU_RAM_SIZE - rb, rc = this.revCur - rb;
    const d1 = -(regs[224] << 3), d2 = -(regs[225] << 3);
    const vIIR = ((regs[226] << 16) >> 16), vWALL = ((regs[231] << 16) >> 16), vAPF1 = ((regs[232] << 16) >> 16), vAPF2 = ((regs[233] << 16) >> 16);
    const Lin = spuMulV(((regs[254] << 16) >> 16), inL), Rin = spuMulV(((regs[255] << 16) >> 16), inR);
    let p, x, s;
    { let a1 = rc + (regs[234] << 3) + -2; while (a1 >= size) a1 -= size; while (a1 < 0) a1 += size; a1 = (rb + a1) & 0x7FFFE; p = (((M[a1] | (M[a1 + 1] << 8)) << 16) >> 16); let a2 = rc + (regs[240] << 3); while (a2 >= size) a2 -= size; while (a2 < 0) a2 += size; a2 = (rb + a2) & 0x7FFFE;
      x = spuMulV(vIIR, Lin + spuMulV(vWALL, (((M[a2] | (M[a2 + 1] << 8)) << 16) >> 16)) - p) + p;
      if (wren) { let a3 = rc + (regs[234] << 3); while (a3 >= size) a3 -= size; while (a3 < 0) a3 += size; a3 = (rb + a3) & 0x7FFFE; s = x > 32767 ? 32767 : x < -32768 ? -32768 : x; M[a3] = s & 0xFF; M[a3 + 1] = (s >> 8) & 0xFF; } }
    { let a4 = rc + (regs[235] << 3) + -2; while (a4 >= size) a4 -= size; while (a4 < 0) a4 += size; a4 = (rb + a4) & 0x7FFFE; p = (((M[a4] | (M[a4 + 1] << 8)) << 16) >> 16); let a5 = rc + (regs[241] << 3); while (a5 >= size) a5 -= size; while (a5 < 0) a5 += size; a5 = (rb + a5) & 0x7FFFE;
      x = spuMulV(vIIR, Rin + spuMulV(vWALL, (((M[a5] | (M[a5 + 1] << 8)) << 16) >> 16)) - p) + p;
      if (wren) { let a6 = rc + (regs[235] << 3); while (a6 >= size) a6 -= size; while (a6 < 0) a6 += size; a6 = (rb + a6) & 0x7FFFE; s = x > 32767 ? 32767 : x < -32768 ? -32768 : x; M[a6] = s & 0xFF; M[a6 + 1] = (s >> 8) & 0xFF; } }
    { let a7 = rc + (regs[242] << 3) + -2; while (a7 >= size) a7 -= size; while (a7 < 0) a7 += size; a7 = (rb + a7) & 0x7FFFE; p = (((M[a7] | (M[a7 + 1] << 8)) << 16) >> 16); let a8 = rc + (regs[249] << 3); while (a8 >= size) a8 -= size; while (a8 < 0) a8 += size; a8 = (rb + a8) & 0x7FFFE;
      x = spuMulV(vIIR, Lin + spuMulV(vWALL, (((M[a8] | (M[a8 + 1] << 8)) << 16) >> 16)) - p) + p;
      if (wren) { let a9 = rc + (regs[242] << 3); while (a9 >= size) a9 -= size; while (a9 < 0) a9 += size; a9 = (rb + a9) & 0x7FFFE; s = x > 32767 ? 32767 : x < -32768 ? -32768 : x; M[a9] = s & 0xFF; M[a9 + 1] = (s >> 8) & 0xFF; } }
    { let a10 = rc + (regs[243] << 3) + -2; while (a10 >= size) a10 -= size; while (a10 < 0) a10 += size; a10 = (rb + a10) & 0x7FFFE; p = (((M[a10] | (M[a10 + 1] << 8)) << 16) >> 16); let a11 = rc + (regs[248] << 3); while (a11 >= size) a11 -= size; while (a11 < 0) a11 += size; a11 = (rb + a11) & 0x7FFFE;
      x = spuMulV(vIIR, Rin + spuMulV(vWALL, (((M[a11] | (M[a11 + 1] << 8)) << 16) >> 16)) - p) + p;
      if (wren) { let a12 = rc + (regs[243] << 3); while (a12 >= size) a12 -= size; while (a12 < 0) a12 += size; a12 = (rb + a12) & 0x7FFFE; s = x > 32767 ? 32767 : x < -32768 ? -32768 : x; M[a12] = s & 0xFF; M[a12 + 1] = (s >> 8) & 0xFF; } }
    const c1 = ((regs[227] << 16) >> 16), c2 = ((regs[228] << 16) >> 16), c3 = ((regs[229] << 16) >> 16), c4 = ((regs[230] << 16) >> 16);
    let a13 = rc + (regs[236] << 3); while (a13 >= size) a13 -= size; while (a13 < 0) a13 += size; a13 = (rb + a13) & 0x7FFFE; let a14 = rc + (regs[238] << 3); while (a14 >= size) a14 -= size; while (a14 < 0) a14 += size; a14 = (rb + a14) & 0x7FFFE; let a15 = rc + (regs[244] << 3); while (a15 >= size) a15 -= size; while (a15 < 0) a15 += size; a15 = (rb + a15) & 0x7FFFE; let a16 = rc + (regs[246] << 3); while (a16 >= size) a16 -= size; while (a16 < 0) a16 += size; a16 = (rb + a16) & 0x7FFFE;
    let l = spuMulV(c1, (((M[a13] | (M[a13 + 1] << 8)) << 16) >> 16)) + spuMulV(c2, (((M[a14] | (M[a14 + 1] << 8)) << 16) >> 16)) + spuMulV(c3, (((M[a15] | (M[a15 + 1] << 8)) << 16) >> 16)) + spuMulV(c4, (((M[a16] | (M[a16 + 1] << 8)) << 16) >> 16));
    let a17 = rc + (regs[237] << 3); while (a17 >= size) a17 -= size; while (a17 < 0) a17 += size; a17 = (rb + a17) & 0x7FFFE; let a18 = rc + (regs[239] << 3); while (a18 >= size) a18 -= size; while (a18 < 0) a18 += size; a18 = (rb + a18) & 0x7FFFE; let a19 = rc + (regs[245] << 3); while (a19 >= size) a19 -= size; while (a19 < 0) a19 += size; a19 = (rb + a19) & 0x7FFFE; let a20 = rc + (regs[247] << 3); while (a20 >= size) a20 -= size; while (a20 < 0) a20 += size; a20 = (rb + a20) & 0x7FFFE;
    let r = spuMulV(c1, (((M[a17] | (M[a17 + 1] << 8)) << 16) >> 16)) + spuMulV(c2, (((M[a18] | (M[a18 + 1] << 8)) << 16) >> 16)) + spuMulV(c3, (((M[a19] | (M[a19 + 1] << 8)) << 16) >> 16)) + spuMulV(c4, (((M[a20] | (M[a20 + 1] << 8)) << 16) >> 16));
    { let a21 = rc + (regs[250] << 3) + d1; while (a21 >= size) a21 -= size; while (a21 < 0) a21 += size; a21 = (rb + a21) & 0x7FFFE; l = l - spuMulV(vAPF1, (((M[a21] | (M[a21 + 1] << 8)) << 16) >> 16));
      if (wren) { let a22 = rc + (regs[250] << 3); while (a22 >= size) a22 -= size; while (a22 < 0) a22 += size; a22 = (rb + a22) & 0x7FFFE; s = l > 32767 ? 32767 : l < -32768 ? -32768 : l; M[a22] = s & 0xFF; M[a22 + 1] = (s >> 8) & 0xFF; }
      l = spuMulV(vAPF1, spuC16(l)) + (((M[a21] | (M[a21 + 1] << 8)) << 16) >> 16); }
    { let a23 = rc + (regs[251] << 3) + d1; while (a23 >= size) a23 -= size; while (a23 < 0) a23 += size; a23 = (rb + a23) & 0x7FFFE; r = r - spuMulV(vAPF1, (((M[a23] | (M[a23 + 1] << 8)) << 16) >> 16));
      if (wren) { let a24 = rc + (regs[251] << 3); while (a24 >= size) a24 -= size; while (a24 < 0) a24 += size; a24 = (rb + a24) & 0x7FFFE; s = r > 32767 ? 32767 : r < -32768 ? -32768 : r; M[a24] = s & 0xFF; M[a24 + 1] = (s >> 8) & 0xFF; }
      r = spuMulV(vAPF1, spuC16(r)) + (((M[a23] | (M[a23 + 1] << 8)) << 16) >> 16); }
    { let a25 = rc + (regs[252] << 3) + d2; while (a25 >= size) a25 -= size; while (a25 < 0) a25 += size; a25 = (rb + a25) & 0x7FFFE; l = l - spuMulV(vAPF2, (((M[a25] | (M[a25 + 1] << 8)) << 16) >> 16));
      if (wren) { let a26 = rc + (regs[252] << 3); while (a26 >= size) a26 -= size; while (a26 < 0) a26 += size; a26 = (rb + a26) & 0x7FFFE; s = l > 32767 ? 32767 : l < -32768 ? -32768 : l; M[a26] = s & 0xFF; M[a26 + 1] = (s >> 8) & 0xFF; }
      l = spuMulV(vAPF2, spuC16(l)) + (((M[a25] | (M[a25 + 1] << 8)) << 16) >> 16); }
    { let a27 = rc + (regs[253] << 3) + d2; while (a27 >= size) a27 -= size; while (a27 < 0) a27 += size; a27 = (rb + a27) & 0x7FFFE; r = r - spuMulV(vAPF2, (((M[a27] | (M[a27 + 1] << 8)) << 16) >> 16));
      if (wren) { let a28 = rc + (regs[253] << 3); while (a28 >= size) a28 -= size; while (a28 < 0) a28 += size; a28 = (rb + a28) & 0x7FFFE; s = r > 32767 ? 32767 : r < -32768 ? -32768 : r; M[a28] = s & 0xFF; M[a28 + 1] = (s >> 8) & 0xFF; }
      r = spuMulV(vAPF2, spuC16(r)) + (((M[a27] | (M[a27 + 1] << 8)) << 16) >> 16); }
    this.outL = spuMulV(((regs[194] << 16) >> 16), spuC16(l)); this.outR = spuMulV(((regs[195] << 16) >> 16), spuC16(r));
    this.revCur = (this.revCur + 2) & 0x7FFFE; if (this.revCur < rb) this.revCur = rb;
  }
  reverbStepIrq(inL, inR, wren) {
    this._rb = this.mbase(); this._rs = SPU_RAM_SIZE - this._rb; this._rc = this.revCur - this._rb;
    this._rirq = (this.R(0x1F801DAA) & 0x40) !== 0;   // irqCheck's own first test, once a step (nothing inside one writes the SPU registers)
    const d1 = -(this.R(0x1F801DC0) << 3), d2 = -(this.R(0x1F801DC2) << 3);
    const vIIR = this.RV(0x1F801DC4), vWALL = this.RV(0x1F801DCE), vAPF1 = this.RV(0x1F801DD0), vAPF2 = this.RV(0x1F801DD2);
    const Lin = spuMulV(this.RV(0x1F801DFC), inL), Rin = spuMulV(this.RV(0x1F801DFE), inR);
    let p = this.rr(0x1F801DD4, -2); this.rw(0x1F801DD4, spuMulV(vIIR, Lin + spuMulV(vWALL, this.rr(0x1F801DE0, 0)) - p) + p, wren);
    p = this.rr(0x1F801DD6, -2); this.rw(0x1F801DD6, spuMulV(vIIR, Rin + spuMulV(vWALL, this.rr(0x1F801DE2, 0)) - p) + p, wren);
    p = this.rr(0x1F801DE4, -2); this.rw(0x1F801DE4, spuMulV(vIIR, Lin + spuMulV(vWALL, this.rr(0x1F801DF2, 0)) - p) + p, wren);
    p = this.rr(0x1F801DE6, -2); this.rw(0x1F801DE6, spuMulV(vIIR, Rin + spuMulV(vWALL, this.rr(0x1F801DF0, 0)) - p) + p, wren);
    const c1 = this.RV(0x1F801DC6), c2 = this.RV(0x1F801DC8), c3 = this.RV(0x1F801DCA), c4 = this.RV(0x1F801DCC);
    let l = spuMulV(c1, this.rr(0x1F801DD8, 0)) + spuMulV(c2, this.rr(0x1F801DDC, 0)) + spuMulV(c3, this.rr(0x1F801DE8, 0)) + spuMulV(c4, this.rr(0x1F801DEC, 0));
    let r = spuMulV(c1, this.rr(0x1F801DDA, 0)) + spuMulV(c2, this.rr(0x1F801DDE, 0)) + spuMulV(c3, this.rr(0x1F801DEA, 0)) + spuMulV(c4, this.rr(0x1F801DEE, 0));
    l = l - spuMulV(vAPF1, this.rr(0x1F801DF4, d1)); this.rw(0x1F801DF4, l, wren); l = spuMulV(vAPF1, spuC16(l)) + this.rr(0x1F801DF4, d1);
    r = r - spuMulV(vAPF1, this.rr(0x1F801DF6, d1)); this.rw(0x1F801DF6, r, wren); r = spuMulV(vAPF1, spuC16(r)) + this.rr(0x1F801DF6, d1);
    l = l - spuMulV(vAPF2, this.rr(0x1F801DF8, d2)); this.rw(0x1F801DF8, l, wren); l = spuMulV(vAPF2, spuC16(l)) + this.rr(0x1F801DF8, d2);
    r = r - spuMulV(vAPF2, this.rr(0x1F801DFA, d2)); this.rw(0x1F801DFA, r, wren); r = spuMulV(vAPF2, spuC16(r)) + this.rr(0x1F801DFA, d2);
    this.outL = spuMulV(this.RV(0x1F801D84), spuC16(l)); this.outR = spuMulV(this.RV(0x1F801D86), spuC16(r));
    const base = this._rb; this.revCur = (this.revCur + 2) & 0x7FFFE; if (this.revCur < base) this.revCur = base;
  }

  // ---- CD input bus ----
  cdPush(pcm, frames) {
    if (this.log) { this.log.side.push(pcm.slice(0, frames * 2)); this.logOp(3, this.log.side.length - 1, frames); }
    const cap = this.cdRing.length >> 1;
    if (this.cdN + frames > cap) { const drop = this.cdN + frames - cap; this.cdR = (this.cdR + drop) % cap; this.cdN -= drop; }
    for (let i = 0; i < frames; i++) { this.cdRing[this.cdW * 2] = pcm[i * 2]; this.cdRing[this.cdW * 2 + 1] = pcm[i * 2 + 1]; this.cdW = (this.cdW + 1) % cap; }
    this.cdN += frames;
  }

  // ---- mixer: n frames at 44100 Hz (spu_render; the no-voice fast path is the same arithmetic) ----
  render(n) {
    const F = this.saF, act = [], swp = [], regs = this.regs, sw = this.sw;
    // NOT THE GAME, a measurement only: each voice's level after its ADSR envelope and before its volume (|sample| summed,
    // vlevN samples), so the zombie jaw (gvmworker.js zjSnap) follows the sound's own envelope at any distance; null = off.
    // Reads the mix, never changes it.
    const VL = this.vlev || null; if (VL) this.vlevN += n;
    const ctrl = regs[0xD5], enabled = ctrl & 0x8000, cdOn = ctrl & 1, cdRev = cdOn && (ctrl & 4), wren = ctrl & 0x80;   // 1F801DAA
    const rmL = regs[0xC0], rmR = regs[0xC1];                                     // 1F801D80/82 main volume
    const eon = regs[0xCC] | (regs[0xCD] << 16), non = regs[0xCA] | (regs[0xCB] << 16);   // 1F801D98/9A, 1F801D94/96
    const cvL = spuS16(regs[0xD8]), cvR = spuS16(regs[0xD9]);                    // 1F801DB0/B2 CD volume   // voices active at the call (only these can sound in it); voice volumes with a sweep
    for (let i = 0; i < SPU_NV; i++) { if (this.v[i].active) act.push(i); if (this.regs[i * 8] & 0x8000) swp.push(i * 2); if (this.regs[i * 8 + 1] & 0x8000) swp.push(i * 2 + 1); }
    // per active voice, what cannot change inside one call (only register writes, host messages and key-ons change them, all
    // outside render): the voice, its pitch step, fixed volumes (even values; 1 = a sweep, read live), and whether its
    // sample goes straight into the mix (no gain, width, EQ, dynamics or Steam Audio). nextSample inline below (bug 38)
    const na = act.length, vo = act.map(i => this.v[i]), aP = new Int32Array(na), aL = new Int32Array(na), aR = new Int32Array(na), aPl = new Uint8Array(na), hq = this.hq;
    for (let k = 0; k < na; k++) { const i = act[k], rl = regs[i * 8], rr = regs[i * 8 + 1], ec = this.vtag[i] & 15;
      let pitch = regs[i * 8 + 2] & 0x3FFF; if (pitch === 0) pitch = 0x1000; aP[k] = pitch;
      aL[k] = rl & 0x8000 ? 1 : (rl << 17) >> 16; aR[k] = rr & 0x8000 ? 1 : (rr << 17) >> 16;
      aPl[k] = this.gV[i] === 1 && this.wCh[ec] === 1 && !F && !this.eq[ec] && !this.dyn[ec] ? 1 : 0; }
    for (let f = 0; f < n; f++) {
      if (!this.chunk && !this.dL && !this.silent) { this.chunk = new Int16Array(2048 * 2); this.chunkN = 0; }
      const main = sw;
      const mainL = this.vol(rmL, main[48]), mainR = this.vol(rmR, main[49]);
      let mixL = 0, mixR = 0;
      if (enabled) {
        let sendL = 0, sendR = 0, v1 = 0, v3 = 0, any = 0;
        for (let k = 0; k < act.length; k++) if (this.v[act[k]].active) { any = 1; break; }
        this.sweepStep(main[48], rmL); this.sweepStep(main[49], rmR);
        if (any) {
          for (let k = 0; k < swp.length; k++) { const e = swp[k]; this.sweepStep(this.sw[e], this.regs[(e >> 1) * 8 + (e & 1)]); }   // in voice order, L before R, as before
          for (let k = 0; k < act.length; k++) {
            const i = act[k], v = vo[k]; let s = 0;
            if (v.active) {                                                // nextSample(i, non), written out
              if (v.si >= 28) {
                if (v.flags & 1) { v.cur = v.rep & (SPU_RAM_SIZE - 1); if (!(v.flags & 2)) { v.ph = SPU_RELEASE; v.div = 0; v.env = 0; } }
                this.decodeBlock(i, v);
              }
              let raw;
              if ((non >>> i) & 1) raw = spuS16(this.lfsr);
              else if (hq) raw = this.cubic(v);
              else { const g = (v.phase >> 4) & 0xFF, si = v.si, S = v.s;
                raw = si >= 3 ? (((SPU_GAUSS[0xFF - g] * S[si - 3] + SPU_GAUSS[0x1FF - g] * S[si - 2] + SPU_GAUSS[0x100 + g] * S[si - 1] + SPU_GAUSS[g] * S[si]) >> 15) << 16) >> 16 : spuS16(this.gauss(v)); }
              s = (raw * v.env) >> 15; if (s > 32767) s = 32767; else if (s < -32768) s = -32768;
              this.adsrRun(i, v);
              if (v.ph === SPU_RELEASE && v.env === 0) v.active = 0;
              let ph = v.phase + aP[k], si = v.si;
              while (ph >= 0x1000) { ph -= 0x1000; si++; if (si >= 28) break; }
              v.phase = ph; v.si = si;
            }
            if (i === 1) v1 = s; if (i === 3) v3 = s;
            if (!s) continue;
            const fl = aL[k], fr = aR[k];
            if (VL) VL[i] += s < 0 ? -s : s;
            let cl = (s * (fl === 1 ? sw[i * 2].level : fl)) >> 15, cr = (s * (fr === 1 ? sw[i * 2 + 1].level : fr)) >> 15;
            if (aPl[k]) { mixL += cl; mixR += cr; if ((eon >>> i) & 1) { sendL += cl; sendR += cr; } continue; }
            const g = this.gV[i];
            if (g !== 1) { cl = Math.round(cl * g); cr = Math.round(cr * g); }
            const ec = this.vtag[i] & 15, wd = this.wCh[ec];
            if (wd !== 1) { const m = (cl + cr) * 0.5, sd = (cl - cr) * 0.5 * wd; cl = Math.round(m + sd); cr = Math.round(m - sd); }
            if (F) {
              const sl = this.saVox[i];
              // a positioned voice: one mono source at the game's distance volume. The game pans a 3D sound over two voices
              // (80012AD8 / 800132B8, four tables: the front tone, the rear tone with one ear's phase inverted, both at the
              // sides) whose |gains| sum to ~16384 at every angle, so half of |L| + |R| per voice is its share of the level
              if (sl >= 0) { F.b[sl][this.dI] += (s < 0 ? -0.5 : 0.5) * (Math.abs(cl) + Math.abs(cr)); F.used |= 1 << sl;
                if ((eon >>> i) & 1) { sendL += cl; sendR += cr; } continue; }
              if (F.rv[ec]) { F.rin[this.dI] += cl; F.rin[128 + this.dI] += cr; }   // effects: also into the room's reverb
            }
            if (this.eq[ec] || this.dyn[ec]) { this.bus[ec * 4] += cl; this.bus[ec * 4 + 1] += cr; if ((eon >>> i) & 1) { this.bus[ec * 4 + 2] += cl; this.bus[ec * 4 + 3] += cr; } continue; }
            mixL += cl; mixR += cr;
            if ((eon >>> i) & 1) { sendL += cl; sendR += cr; }
          }
        }
        if (this.eqAny) for (let c = 0; c < 9; c++) { const e = this.eq[c], D = this.dyn[c]; if ((!e && !D) || c === 7) continue; const B = this.bus, o = c * 4;
          let l = B[o], r = B[o + 1], sl = B[o + 2], sr = B[o + 3]; B[o] = B[o + 1] = B[o + 2] = B[o + 3] = 0;
          if (e) { l = spuEqRun(e, 0, l); r = spuEqRun(e, 1, r); sl = spuEqRun(e, 2, sl); sr = spuEqRun(e, 3, sr); }
          if (D) { const g = spuDynRun(D, l, r); l *= g; r *= g; sl *= g; sr *= g; }
          mixL += Math.round(l); mixR += Math.round(r); sendL += Math.round(sl); sendR += Math.round(sr); }
        let cdL = 0, cdR = 0, ccl0 = 0, ccr0 = 0;
        // CD start prebuffer (NOT THE GAME; bug list 2026-10-18 item 2, crackle at the start of cutscene voice): a
        // decoded sector (~53 ms) arrives per push and the ring ran nearly dry before the next, so the first ones of a
        // line, replayed a little late by the audio thread's mirror, underran into clicks. A new stream (the ring empty
        // for 0.5 s) now waits for its second sector (CD_PRE, ~53 ms) before it plays; a gap inside a stream decays from the
        // last sample instead of stepping to 0. cdPre = false: the hardware's own (play whatever is there).
        if (this.cdPre && this.cdHold && this.cdN >= CD_PRE) this.cdHold = false;
        if (this.cdN && !(this.cdPre && this.cdHold)) { const cap = this.cdRing.length >> 1; cdL = this.cdRing[this.cdR * 2]; cdR = this.cdRing[this.cdR * 2 + 1]; this.cdR = (this.cdR + 1) % cap; this.cdN--;
          this.cdIdle = 0; this.cdLL = cdL; this.cdLR = cdR; }
        else if (this.cdPre) { if (++this.cdIdle > 22050) this.cdHold = true;
          if (this.cdLL || this.cdLR) { this.cdLL = Math.trunc(this.cdLL * 0.995); this.cdLR = Math.trunc(this.cdLR * 0.995); cdL = this.cdLL; cdR = this.cdLR; } }
        if (cdOn) {
          let ccl = (cdL * cvL) >> 15, ccr = (cdR * cvR) >> 15;
          const gc = this.gCh[7]; if (gc !== 1) { ccl = Math.round(ccl * gc); ccr = Math.round(ccr * gc); }
          if (this.eq[7]) { ccl = Math.round(spuEqRun(this.eq[7], 0, ccl)); ccr = Math.round(spuEqRun(this.eq[7], 1, ccr)); }
          if (this.dyn[7]) { const g = spuDynRun(this.dyn[7], ccl, ccr); ccl = Math.round(ccl * g); ccr = Math.round(ccr * g); }
          if (this.wCh[7] !== 1) { const m = (ccl + ccr) * 0.5, sd = (ccl - ccr) * 0.5 * this.wCh[7]; ccl = Math.round(m + sd); ccr = Math.round(m - sd); }   // CD/XA = speech and movies
          mixL += ccl; mixR += ccr; ccl0 = ccl; ccr0 = ccr;
          if (cdRev) { sendL += ccl; sendR += ccr; }
        }
        if (ctrl & 0x40) { this.captureWrite(0x000, cdL); this.captureWrite(0x400, cdR); this.captureWrite(0x800, v1); this.captureWrite(0xC00, v3); }
        else { const M = this.ram, cp = this.capture, a0 = cp & 0x7FFFF, a1 = (0x400 + cp) & 0x7FFFF, a2 = (0x800 + cp) & 0x7FFFF, a3 = (0xC00 + cp) & 0x7FFFF;   // no SPU IRQ: captureWrite without its irqCheck (bug 38)
          M[a0] = cdL & 0xFF; M[a0 + 1] = (cdL >> 8) & 0xFF; M[a1] = cdR & 0xFF; M[a1 + 1] = (cdR >> 8) & 0xFF;
          M[a2] = v1 & 0xFF; M[a2 + 1] = (v1 >> 8) & 0xFF; M[a3] = v3 & 0xFF; M[a3 + 1] = (v3 >> 8) & 0xFF; }
        this.capture = (this.capture + 2) & 0x3FF;
        this.noiseClock(ctrl);
        let wetL, wetR;
        if (this.revPhase === 0) { this.holdL = sendL; this.holdR = sendR; wetL = this.outL; wetR = this.outR; this.revPhase = 1; }
        else {
          const pl = this.outL, pr = this.outR;
          this.reverbStep(spuC16((this.holdL + sendL) >> 1), spuC16((this.holdR + sendR) >> 1), wren);
          wetL = (pl + this.outL) >> 1; wetR = (pr + this.outR) >> 1; this.revPhase = 0;
        }
        if (this.silent) {}                                    // a mirror elsewhere makes the sound (below): state only
        else if (F) { const d = this.dI, c0 = cdOn ? ccl0 : 0, c1 = cdOn ? ccr0 : 0;   // Steam Audio: mixed in saPost
          F.vl[d] = mixL - c0; F.vr[d] = mixR - c1; F.cl[d] = c0; F.cr[d] = c1; F.wl[d] = wetL; F.wr[d] = wetR; }
        else if (this.enh) { this.enhMix(mixL - (cdOn ? ccl0 : 0), mixR - (cdOn ? ccr0 : 0), cdOn ? ccl0 : 0, cdOn ? ccr0 : 0, wetL, wetR, mainL, mainR); mixL = this.eL; mixR = this.eR; }
        else if (this.lim) { mixL = (mixL + wetL) * mainL / 32768; mixR = (mixR + wetR) * mainR / 32768; }
        else { mixL = (spuC16(mixL + wetL) * mainL) >> 15; mixR = (spuC16(mixR + wetR) * mainR) >> 15; }
      }
      if (F) { const d = this.dI; if (!enabled) F.vl[d] = F.vr[d] = F.cl[d] = F.cr[d] = F.wl[d] = F.wr[d] = 0; F.ml[d] = mainL; F.mr[d] = mainR; this.dI++; continue; }
      if (!this.silent) {                                      // the master: EQ, dynamic range, width
        if (this.meq) { mixL = Math.round(spuEqRun(this.meq, 0, mixL)); mixR = Math.round(spuEqRun(this.meq, 1, mixR)); }
        if (this.mdyn) { const g = spuDynRun(this.mdyn, mixL, mixR); mixL = Math.round(mixL * g); mixR = Math.round(mixR * g); }
        if (this.mw !== 1) { const m = (mixL + mixR) * 0.5, sd = (mixL - mixR) * 0.5 * this.mw; mixL = Math.round(m + sd); mixR = Math.round(m - sd); }
      }
      if (this.silent && !this.dL) continue;
      if (this.dL && this.xL) { mixL += this.xL[this.dI] * 32768; mixR += this.xR[this.dI] * 32768; }   // gamevm.js process: the viewer's voice input
      if (this.lim) { spuLim(this, mixL, mixR); mixL = this.oL; mixR = this.oR; }
      if (this.dL) { this.dL[this.dI] = spuC16(Math.round(mixL)) / 32768; this.dR[this.dI++] = spuC16(Math.round(mixR)) / 32768; continue; }
      this.chunk[this.chunkN * 2] = spuC16(Math.round(mixL)); this.chunk[this.chunkN * 2 + 1] = spuC16(Math.round(mixR));
      if (++this.chunkN === 2048) { this.out.push(this.chunk); this.chunk = null; }
    }
    this.pos += n;
  }
  // ---- Steam Audio (NOT the game): the audio thread's block i0..N, after render() filled F ----
  // Each positioned source: phonon's direct effect (occlusion, transmission, air absorption from the simulation worker,
  // steamaudio_sim.js) and its HRTF, toward the source in the listener's frame (the game's: yaw only, y down). Distance
  // stays the game's own volume. The binaural sum and the other effects feed two parametric reverbs (one per ear) with
  // the RT60s simulated from the room's triangles; both go into the voice sum, then the same output stage as render().
  saPost(i0, N) {
    const F = this.saF, M = F.M, P = this.saPos, sim = F.sim;
    if (F.buf !== M.HEAPF32.buffer) F.views();
    const th = (P[51] & 0xFFF) * Math.PI / 2048, sn = Math.sin(th), cs = Math.cos(th);
    for (let k = 0; k < F.ns; k++) {
      if ((F.used >> k) & 1) F.live[k] = 3; else if (F.live[k]) { if (--F.live[k] === 0) { M._sa_src_reset(k); continue; } } else continue;
      // horizontal, as the game's own pan (800852B8 uses x and z only; the listener is the player's feet in game mode)
      const dx = P[k * 3] - P[48], dz = P[k * 3 + 2] - P[50];
      // game frame: ahead (-sin, 0, -cos), up (0, -1, 0), right (-cos, 0, sin); phonon's listener space: (right, up, -ahead)
      const rx = -dx * cs + dz * sn, ra = -dx * sn - dz * cs, o = k * 8;
      const occ = F.occFloor + (1 - F.occFloor) * sim[o];
      M._sa_src_run(k, rx, 0, -ra, F.simOk ? 26 : 0, occ, sim[o + 1], sim[o + 2], sim[o + 3], sim[o + 4], sim[o + 5], sim[o + 6], 1);
    }
    F.used = 0;
    const out = F.out, rin = F.rin, rout = F.rout, rt = F.rt, rev = rt[0] > 0.05;
    // hg: phonon's default HRTF (no normalisation) came out 2.4-3.7 dB under the game's pan for the same sound at the
    // front, sides and back (tools/vm/steamaudio_check.js); +3 dB keeps the loudness the game's
    const hg = F.hg;
    if (rev) { for (let d = 0; d < 128; d++) { rin[d] += out[d] * hg * F.send; rin[128 + d] += out[128 + d] * hg * F.send; } M._sa_rev_run(rt[0], rt[1], rt[2]); }
    else rin.fill(0);
    for (let d = i0; d < N; d++) {
      let vL = F.vl[d] + out[d] * hg, vR = F.vr[d] + out[128 + d] * hg;
      if (rev) { vL += rout[d] * F.wet; vR += rout[128 + d] * F.wet; }
      const mainL = F.ml[d], mainR = F.mr[d];
      let mixL, mixR;
      if (this.enh) { this.enhMix(vL, vR, F.cl[d], F.cr[d], F.wl[d], F.wr[d], mainL, mainR); mixL = this.eL; mixR = this.eR; }
      else if (this.lim) { mixL = (vL + F.cl[d] + F.wl[d]) * mainL / 32768; mixR = (vR + F.cr[d] + F.wr[d]) * mainR / 32768; }
      else { mixL = (spuC16(Math.round(vL + F.cl[d] + F.wl[d])) * mainL) >> 15; mixR = (spuC16(Math.round(vR + F.cr[d] + F.wr[d])) * mainR) >> 15; }
      if (this.meq) { mixL = Math.round(spuEqRun(this.meq, 0, mixL)); mixR = Math.round(spuEqRun(this.meq, 1, mixR)); }
      if (this.mdyn) { const g = spuDynRun(this.mdyn, mixL, mixR); mixL = Math.round(mixL * g); mixR = Math.round(mixR * g); }
      if (this.mw !== 1) { const m = (mixL + mixR) * 0.5, sd = (mixL - mixR) * 0.5 * this.mw; mixL = Math.round(m + sd); mixR = Math.round(m - sd); }
      if (this.xL) { mixL += this.xL[d] * 32768; mixR += this.xR[d] * 32768; }
      if (this.lim) { spuLim(this, mixL, mixR); mixL = this.oL; mixR = this.oR; }
      this.dL[d] = spuC16(Math.round(mixL)) / 32768; this.dR[d] = spuC16(Math.round(mixR)) / 32768;
    }
    M._sa_out_clear();
  }
  saSet(idx, v) {                                              // the worker: a source / listener value or a voice's source (op 6)
    if (idx < 64) { if (this.saPos[idx] === (v | 0)) return; this.saPos[idx] = v; }
    else { if (this.saVox[idx - 64] === v) return; this.saVox[idx - 64] = v; }
    if (this.log) this.logOp(6, idx, v);
  }
  // ---- enhanced mix (NOT the hardware; off = bit-exact) ----
  // Applied after the SPU has done all its work (voices, envelopes, its own reverb, capture buffers), so the game's
  // state is untouched. The hardware sums everything in integers and clamps: loud scenes clip hard and bury each
  // other. Here, in floating point:
  //   voices + the game's reverb   -> an added room reverb (4-line feedback delay network, size from the room's walls)
  //   CD/XA input (speech, streams) -> its own level, kept out of the room reverb
  //   the sum x main volume         -> a peak limiter (1 ms attack, 150 ms release) instead of the clamp, with a soft
  //                                    (a safety net: three recorded sessions never reached the clamp, peak 31695)
  //                                    tanh ceiling for what the limiter's attack lets through
  // The music and the effects share one kind of source (sequenced VAB voices, measured: no XA music in play), so they
  // have no separate levels yet.
  enhInit() {
    const E = this.E = {g: 1, env: 0, lines: [], pos: [], lp: [0, 0, 0, 0], size: this.roomSize || 8000};
    const ms = Math.max(0.6, Math.min(2.2, E.size / 8000));     // delay scale from the room's extent
    for (const base of [29.7, 37.1, 41.1, 43.7]) { const n = Math.round(base * ms * 44.1); E.lines.push(new Float32Array(n)); E.pos.push(0); }
    E.fb = Math.min(0.82, 0.62 + 0.08 * ms);                    // bigger rooms ring longer
    E.aA = 1 - Math.exp(-1 / (0.001 * 44100)); E.aR = 1 - Math.exp(-1 / (0.15 * 44100));
  }
  enhMix(vL, vR, cL, cR, wL, wR, mainL, mainR) {
    if (!this.E || this.E.size !== (this.roomSize || 8000)) this.enhInit();
    const E = this.E, lvl = this.enhLvl || {voice: 1, cd: 1, room: 0.22};
    // FDN: in = mono voice sum; Householder mix; one-pole damping per line
    const L = E.lines, x = (vL + vR) * 0.5, o = E.o || (E.o = new Float64Array(4));
    for (let k = 0; k < 4; k++) o[k] = L[k][E.pos[k]];
    const s = (o[0] + o[1] + o[2] + o[3]) * 0.5;
    for (let k = 0; k < 4; k++) {
      E.lp[k] += 0.45 * ((o[k] - s) - E.lp[k]);                 // damping: highs die first
      L[k][E.pos[k]] = x * 0.35 + E.lp[k] * E.fb;
      if (++E.pos[k] >= L[k].length) E.pos[k] = 0;
    }
    const rL = (o[0] - o[2]) * lvl.room, rR = (o[1] - o[3]) * lvl.room;
    let l = ((vL + wL) * lvl.voice + cL * lvl.cd + rL) * mainL / 32768, r = ((vR + wR) * lvl.voice + cR * lvl.cd + rR) * mainR / 32768;
    const pk = Math.max(Math.abs(l), Math.abs(r));
    E.env += (pk > E.env ? E.aA : E.aR) * (pk - E.env);
    const T = 26000, g = E.env > T ? T / E.env : 1;
    l *= g; r *= g;
    this.eL = Math.round(spuSoft(l)); this.eR = Math.round(spuSoft(r));
  }
  // everything rendered so far, as one Int16Array (interleaved L R), or null
  take() {
    if (this.chunk && this.chunkN) { this.out.push(this.chunk.slice(0, this.chunkN * 2)); this.chunk = null; }
    if (!this.out.length) return null;
    let n = 0; for (const c of this.out) n += c.length;
    const r = new Int16Array(n); n = 0; for (const c of this.out) { r.set(c, n); n += c.length; }
    this.out = []; return r;
  }

  // ---- registers ----
  read(a) {
    const idx = spuRI(a);
    if (a === 0x1F801DAE) {
      const cnt = this.R(0x1F801DAA);
      return (cnt & 0x3F) | (((cnt >> 5) & 1) << 7) | (this.irqFlag ? 0x40 : 0) | (this.capture & 0x200 ? 0x800 : 0);
    }
    if (a === 0x1F801DB8) return this.vol(this.R(0x1F801D80), this.sw[48]) & 0xFFFF;
    if (a === 0x1F801DBA) return this.vol(this.R(0x1F801D82), this.sw[49]) & 0xFFFF;
    if (idx < SPU_NV * 8 && (idx & 7) <= 1 && (this.regs[idx] & 0x8000)) return this.sw[(idx >> 3) * 2 + (idx & 7)].level & 0xFFFF;
    if ((a === 0x1F801D80 || a === 0x1F801D82) && (this.regs[idx] & 0x8000)) return this.sw[48 + ((a >> 1) & 1)].level & 0xFFFF;
    if (a === 0x1F801D9C) return this.endx & 0xFFFF;
    if (a === 0x1F801D9E) return (this.endx >>> 16) & 0xFF;
    if (a < 0x1F801D80 && (idx & 7) === 6) return this.v[idx >> 3].env;
    if (a >= 0x1F801E00 && a < 0x1F801E60) { const h = (a - 0x1F801E00) >> 1; return this.vol(this.regs[(h >> 1) * 8 + (h & 1)], this.sw[h]) & 0xFFFF; }
    if (idx < 256) return this.regs[idx];
    return 0;
  }
  write(a, value) {
    const idx = spuRI(a); if (idx < 0 || idx >= 256) return;
    value &= 0xFFFF;
    if ((a === 0x1F801D88 || a === 0x1F801D8A) && this.onKon) {
      const k = a === 0x1F801D88 ? value : value << 16;
      for (let i = 0; i < SPU_NV; i++) if ((k >>> i) & 1) { const c = this.onKon(i) >>> 0; if (c !== this.vtag[i]) { this.vtag[i] = c; this.regain(i); if (this.log) this.logOp(5, i, c); } }
    }
    if (this.log) this.logOp(1, idx, value);
    this.regs[idx] = value;
    if (idx < SPU_NV * 8 && (idx & 7) === 7) this.v[idx >> 3].rep = (value << 3) & (SPU_RAM_SIZE - 1);
    if (idx < SPU_NV * 8 && (idx & 7) <= 1) this.sweepWrite(this.sw[(idx >> 3) * 2 + (idx & 7)], value);
    if (a === 0x1F801D80) this.sweepWrite(this.sw[48], value);
    if (a === 0x1F801D82) this.sweepWrite(this.sw[49], value);
    if (a === 0x1F801DA2) this.revCur = this.mbase();
    if (a === 0x1F801DA4) this.irqCheck(this.transfer, 2);
    if (a === 0x1F801D88) this.keyOn(value);
    if (a === 0x1F801D8A) this.keyOn(value << 16);
    if (a === 0x1F801D8C) this.keyOff(value);
    if (a === 0x1F801D8E) this.keyOff(value << 16);
    if (a === 0x1F801DA6) { this.transfer = value << 3; if (this.transfer >= SPU_RAM_SIZE) this.transfer = 0; this.irqCheck(this.transfer, 2); }
    if (a === 0x1F801DA8) {
      this.irqCheck(this.transfer, 2);
      this.ram[this.transfer] = value & 0xFF; this.ram[this.transfer + 1] = value >> 8;
      this.transfer = (this.transfer + 2) % SPU_RAM_SIZE;
    }
    if (a === 0x1F801DAA) { if (!(value & 0x40)) this.irqFlag = 0; else this.irqCheck(this.transfer, 2); }
  }
  dmaWrite(w) {
    if (this.log) this.logOp(2, w >>> 0, 0);
    this.irqCheck(this.transfer, 4);
    const t = this.transfer; this.ram[t] = w & 0xFF; this.ram[t + 1] = (w >> 8) & 0xFF; this.ram[t + 2] = (w >> 16) & 0xFF; this.ram[t + 3] = (w >>> 24) & 0xFF;
    this.transfer = (t + 4) % SPU_RAM_SIZE;
  }
  // ---- mirror: every input that changes the sound, stamped with this SPU's sample clock, so a copy on the audio thread
  // (gamevm.js) makes the output while this one answers the VM's reads. The sound then no longer stops when the VM's
  // thread does: a stalled VM only delays its next key-ons, as a stalled CPU does on hardware. ----
  logOp(t, a, b) {
    const L = this.log; if (L.n + 4 > L.buf.length) { const nb = new Uint32Array(L.buf.length * 2); nb.set(L.buf); L.buf = nb; }
    L.buf[L.n++] = t; L.buf[L.n++] = this.pos; L.buf[L.n++] = a; L.buf[L.n++] = b;
  }
  logTake() { const L = this.log; if (!L.n) return null; const r = {ops: L.buf.slice(0, L.n), side: L.side}; L.n = 0; L.side = []; return r; }
  setting(k, v) {                                              // hq / enh / roomSize, logged for the mirror
    if (k === 0) this.hq = !!v; else if (k === 1) this.enh = !!v; else this.roomSize = v;
    if (this.log) this.logOp(4, k, +v);
  }
  apply(ops, i, side) {                                        // the mirror: replay one logged op
    const t = ops[i], a = ops[i + 2], b = ops[i + 3];
    if (t === 1) this.write(0x1F801C00 + a * 2, b);
    else if (t === 2) this.dmaWrite(a);
    else if (t === 3) this.cdPush(side[a], b);
    else if (t === 4) this.setting(a, b);
    else if (t === 5) { this.vtag[a] = b; this.regain(a); }
    else if (t === 6) { if (a < 64) this.saPos[a] = b | 0; else this.saVox[a - 64] = b | 0; }
  }
  setGain(ch, rules, solo) { if (ch) this.gCh.set(ch); this.gRule = rules || []; this.gSolo = solo || []; for (let i = 0; i < SPU_NV; i++) this.regain(i); }
  setEq(ch, m) {                                               // dB per band per channel (null = flat) and the master's
    const same = (e, d) => e ? !!d && e.db.join() === d.join() : !d || !d.some(Boolean);
    for (let c = 0; c < 9; c++) { const d = ch && ch[c]; if (!same(this.eq[c], d)) this.eq[c] = spuEqMake(d, 4); }
    if (!same(this.meq, m)) this.meq = spuEqMake(m, 2);
    this.eqAny = this.eq.some(Boolean) || this.dyn.some(Boolean); this.bus.fill(0);
  }
  setShape(w, mw, dyn, mdyn) {                                 // stereo width and dynamic range (the mixer's)
    for (let c = 0; c < 9; c++) { this.wCh[c] = w && w[c] !== undefined ? +w[c] : 1; const d = dyn ? +dyn[c] || 0 : 0;
      if (!d) this.dyn[c] = null; else if (!this.dyn[c] || this.dyn[c].d !== d) this.dyn[c] = spuDynMake(d); }
    this.mw = mw === undefined || mw === null ? 1 : +mw; const md = +mdyn || 0;
    if (!md) this.mdyn = null; else if (!this.mdyn || this.mdyn.d !== md) this.mdyn = spuDynMake(md);
    this.eqAny = this.eq.some(Boolean) || this.dyn.some(Boolean); this.bus.fill(0);
  }
  regain(i) { const t = this.vtag[i]; let g = this.gCh[t & 15]; for (const r of this.gRule) if (((t & r[0]) >>> 0) === r[1]) g *= r[2];
    if (this.gSolo && this.gSolo.length && !this.gSolo.some(r => ((t & r[0]) >>> 0) === r[1])) g = 0;   // a soloed track / instrument / sample
    this.gV[i] = g; }
  state() {                                                    // everything that makes the sound (not the clock, not the output)
    const o = {v: this.v.map(x => Object.assign({}, x, {s: x.s.slice(), prev: x.prev.slice()})), sw: this.sw.map(e => ({level: e.level, div: e.div}))};
    for (const k of SPU_STATE) { const x = this[k]; o[k] = ArrayBuffer.isView(x) ? x.slice() : x; }
    return o;
  }
  setState(o) { for (const k in o) this[k] = o[k]; }
  dmaRead() {
    this.irqCheck(this.transfer, 4);
    const t = this.transfer, w = (this.ram[t] | (this.ram[t + 1] << 8) | (this.ram[t + 2] << 16) | (this.ram[t + 3] << 24)) >>> 0;
    this.transfer = (t + 4) % SPU_RAM_SIZE; return w;
  }
}

// Wire the SPU into a MipsVM: halfword/word register access at 0x1F801C00-0x1F801E5F, DMA4 (MADR 0xC0, BCR 0xC4,
// CHCR 0xC8) moving RAM <-> SPU RAM before mipsvm's common completion, IRQ 9, and the VBlank clock.
function spuInstall(vm) {
  const spu = new SPU(() => vm.irq(9));
  const PER_VB = 44100 / 59.94;
  spu.sync = () => {                                           // render up to the VM's present moment
    const every = vm.vblankEvery || 400000, clamp = x => Math.max(0, Math.min(1, x));
    const wall = () => 1 - clamp((vm.nextVbT - performance.now()) * 59.94 / 1000);
    let into = vm.rtVb ? wall() : vm.nextVb != null ? 1 - clamp((vm.nextVb - vm.cycles) / every) : 0;
    if (vm.vbWall && !vm.rtVb) into = Math.max(into, wall());      // the VBlank comes at whichever is first
    if (vm.recDet) into = clamp((vm.cycles - vm.lastVbC) / every);   // gameplay recorder (gvmrec_w.js): the VM's clock only
    const due = Math.floor(((vm.vblanks || 0) - spu.vb0 + into) * PER_VB) - spu.pos;
    if (due > 0) spu.render(Math.min(due, 44100));
  };
  spu.vb0 = vm.vblanks || 0;
  const inSpu = o => o >= 0xC00 && o < 0xE60;
  const lh0 = vm.lh.bind(vm), lhu0 = vm.lhu.bind(vm), lw0 = vm.lw.bind(vm), sh0 = vm.sh.bind(vm), sw0 = vm.sw.bind(vm);
  const off = a => { const p = a & 0x1FFFFFFF; return p >= 0x1F801C00 && p < 0x1F801E60 ? p - 0x1F801000 : -1; };
  vm.lhu = a => { const o = off(a); if (o < 0) return lhu0(a); spu.sync(); return spu.read(0x1F801000 + o); };
  vm.lh = a => { const o = off(a); if (o < 0) return lh0(a); spu.sync(); return spuS16(spu.read(0x1F801000 + o)); };
  vm.lw = a => { const o = off(a); if (o < 0) return lw0(a); spu.sync(); return (spu.read(0x1F801000 + o) | (spu.read(0x1F801002 + o) << 16)) | 0; };
  vm.sh = (a, v) => { const o = off(a); if (o < 0 || (vm.cop0[12] & 0x10000)) return sh0(a, v); spu.sync(); spu.write(0x1F801000 + o, v); };
  vm.sw = (a, v) => { const o = off(a); if (o < 0 || (vm.cop0[12] & 0x10000)) return sw0(a, v); spu.sync(); spu.write(0x1F801000 + o, v & 0xFFFF); spu.write(0x1F801002 + o, v >>> 16); };
  const w0 = vm._ioWrite.bind(vm);
  vm._ioWrite = o => {
    if (o === 0xC8) {
      const ch = vm.iov.getUint32(0xC8, true);
      if (ch & 0x01000000) {
        spu.sync();
        const madr = vm.iov.getUint32(0xC0, true) & 0x1FFFFC, bcr = vm.iov.getUint32(0xC4, true);
        const sync = (ch >> 9) & 3, n = sync === 0 ? ((bcr & 0xFFFF) || 0x10000) : (bcr & 0xFFFF) * (bcr >>> 16);
        for (let i = 0; i < n; i++) {
          const p = (madr + i * 4) & 0x1FFFFC;
          if (ch & 1) spu.dmaWrite(vm.dv.getUint32(p, true)); else vm.dv.setUint32(p, spu.dmaRead(), true);
        }
      }
    }
    w0(o);
  };
  return spu;
}

// XA-ADPCM (the recomp's cdrom.c): a real-time audio sector read with Setmode bit 6 goes to the SPU's CD input,
// filtered by Setfilter when mode bit 3 is set, 4-bit stereo/mono at 37800 or 18900 Hz, linearly resampled to 44100,
// then the CD volume matrix. Called by gvmcd.js for every audio sector it would otherwise skip.
// Voice levelling (NOT THE GAME; bug list 2026-10-18 item 1: the XA lines spread 15 dB, -23.5 to -8.7 LUFS, and the hot
// ones peak at -0.3 dBTP over the music): X.lines = audio/xa_gain.json (tools/xa_gain.py) [start LBA, end LBA, channel,
// gain], looked up from the sector being decoded; X.level = false plays the disc's own levels.
function xaInstall(spu) {
  const X = {hl: [0, 0], hr: [0, 0], key: -1, vol: [[0x80, 0], [0, 0x80]], pend: [[0x80, 0], [0, 0x80]], mute: false, file: 0, chan: 0,
    lines: null, level: true};
  const lineGain = (lba, chan) => { const T = X.lines; if (!T || !X.level || lba === undefined) return 1;
    for (const r of T) if (lba >= r[0] && lba < r[1] && chan === r[2]) return r[3]; return 1; };
  const K0 = [0, 60, 115, 98], K1 = [0, 0, -52, -55];
  const cl = v => v > 32767 ? 32767 : v < -32768 ? -32768 : v;
  X.sector = (s, mode, lba) => {
    if (X.mute) return;
    const file = s[16], chan = s[17], sub = s[18], coding = s[19];
    if ((sub & 0x44) !== 0x44) return;
    if ((mode & 0x08) && (file !== X.file || chan !== X.chan)) return;
    // the line's end-of-file sector (submode bit 7) ends it: what the drive reads on until the game's Pause is the next
    // file's line on the same channel (10/4: 23 sectors of 11/6's line, 1.2 s). gvmcd.js clears X.eof on ReadN/ReadS/Setfilter.
    if (X.eof) return;
    if (sub & 0x80) X.eof = true;
    const stereo = coding & 1, rate = (coding >> 2) & 3, depth = (coding >> 4) & 3;
    const sr = rate === 0 ? 37800 : rate === 1 ? 18900 : 0;
    if (depth || !sr) return;
    const key = (file << 16) | (chan << 8) | coding;
    if (key !== X.key) { X.hl = [0, 0]; X.hr = [0, 0]; X.key = key; }
    const nat = new Int16Array(18 * 8 * 28 * 2); let n = 0;
    for (let g = 0; g < 18; g++) {
      const G = 24 + g * 128;
      for (let blk = 0; blk < 4; blk++) {
        if (stereo) {
          const hL = s[G + 4 + blk * 2], hR = s[G + 5 + blk * 2];
          const shL = Math.max(0, 12 - (hL & 15)), shR = Math.max(0, 12 - (hR & 15)), fL = (hL >> 4) & 3, fR = (hR >> 4) & 3;
          for (let i = 0; i < 28; i++) {
            const b = s[G + 16 + blk + i * 4];
            let nl = b & 15, nr = b >> 4; if (nl >= 8) nl -= 16; if (nr >= 8) nr -= 16;
            const l = cl((nl << shL) + ((K0[fL] * X.hl[0] + K1[fL] * X.hl[1] + 32) >> 6));
            const r = cl((nr << shR) + ((K0[fR] * X.hr[0] + K1[fR] * X.hr[1] + 32) >> 6));
            X.hl[1] = X.hl[0]; X.hl[0] = l; X.hr[1] = X.hr[0]; X.hr[0] = r;
            nat[n * 2] = l; nat[n * 2 + 1] = r; n++;
          }
        } else {
          for (let nib = 0; nib < 2; nib++) {
            const h = s[G + 4 + blk * 2 + nib], sh = Math.max(0, 12 - (h & 15)), f = (h >> 4) & 3;
            for (let i = 0; i < 28; i++) {
              const b = s[G + 16 + blk + i * 4];
              let v = nib ? b >> 4 : b & 15; if (v >= 8) v -= 16;
              const o = cl((v << sh) + ((K0[f] * X.hl[0] + K1[f] * X.hl[1] + 32) >> 6));
              X.hl[1] = X.hl[0]; X.hl[0] = o;
              nat[n * 2] = o; nat[n * 2 + 1] = o; n++;
            }
          }
        }
      }
    }
    if (!stereo) X.hr = X.hl.slice();
    const out = new Int16Array(9408 * 2), lg = lineGain(lba, chan); let m = 0, pos = 0, ph = 0;
    while (pos < n && m < 9408) {
      const nx = pos + 1 < n ? pos + 1 : pos;
      let l = nat[pos * 2] + Math.trunc((nat[nx * 2] - nat[pos * 2]) * ph / 44100);
      let r = nat[pos * 2 + 1] + Math.trunc((nat[nx * 2 + 1] - nat[pos * 2 + 1]) * ph / 44100);
      const V = X.vol;
      if (!(V[0][0] === 0x80 && V[1][1] === 0x80 && !V[0][1] && !V[1][0])) {
        const lo = ((l * V[0][0]) >> 7) + ((r * V[1][0]) >> 7), ro = ((l * V[0][1]) >> 7) + ((r * V[1][1]) >> 7);
        l = cl(lo); r = cl(ro);
      }
      if (lg !== 1) { l = cl(Math.round(l * lg)); r = cl(Math.round(r * lg)); }
      out[m * 2] = l; out[m * 2 + 1] = r; m++;
      ph += sr; while (ph >= 44100) { ph -= 44100; pos++; }
    }
    spu.sync(); spu.cdPush(out, m);
  };
  return X;
}

if (typeof module !== 'undefined') module.exports = {SPU, spuInstall, xaInstall};
