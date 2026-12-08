// gte.js - PSX GTE (COP2) for mipsvm.js, following psx-spx "Geometry Transformation Engine".
// Registers are kept as the hardware stores them; reads apply the documented sign/zero extension.
// Commands: RTPS RTPT MVMVA SQR OP NCLIP AVSZ3 AVSZ4 GPF GPL. Others throw (added when code needs them).
'use strict';

const UNR = (() => { const t = new Uint8Array(0x101);
  for (let i = 0; i < 0x101; i++) t[i] = Math.max(0, (0x40000 / (i + 0x100) + 1) / 2 - 0x101) | 0; return t; })();

// pushColor on a local flag word: RGB FIFO shift, MAC>>4 saturated to 0..255 (flags 21/20/19), CODE from RGBC (bug 38)
function pushColorF(d, fl) {
  let r = d[25] >> 4, g = d[26] >> 4, b = d[27] >> 4;
  if (r > 0xFF) { r = 0xFF; fl |= 1 << 21; } else if (r < 0) { r = 0; fl |= 1 << 21; }
  if (g > 0xFF) { g = 0xFF; fl |= 1 << 20; } else if (g < 0) { g = 0; fl |= 1 << 20; }
  if (b > 0xFF) { b = 0xFF; fl |= 1 << 19; } else if (b < 0) { b = 0; fl |= 1 << 19; }
  d[20] = d[21]; d[21] = d[22]; d[22] = r | (g << 8) | (b << 16) | (((d[6] >>> 24) & 0xFF) << 24);
  return fl;
}
class GTE {
  constructor() { this.d = new Int32Array(32); this.c = new Int32Array(32); }
  // ---------- register access ----------
  get(k) {
    const d = this.d;
    switch (k) {
      case 1: case 3: case 5: case 8: case 9: case 10: case 11: return (d[k] << 16) >> 16;
      case 7: case 16: case 17: case 18: case 19: return d[k] & 0xFFFF;
      case 15: return d[14];
      case 28: case 29: {
        const c = v => Math.min(0x1F, Math.max(0, (v >> 7)));
        return c(d[9] << 16 >> 16) | (c(d[10] << 16 >> 16) << 5) | (c(d[11] << 16 >> 16) << 10);
      }
      case 31: { const x = d[30] < 0 ? ~d[30] : d[30]; return x === 0 ? 32 : Math.clz32(x); }
      default: return d[k];
    }
  }
  set(k, v) {
    const d = this.d;
    switch (k) {
      case 15: d[12] = d[13]; d[13] = d[14]; d[14] = v; return;
      case 28: d[28] = v & 0x7FFF;
        d[9] = (v & 0x1F) << 7; d[10] = ((v >> 5) & 0x1F) << 7; d[11] = ((v >> 10) & 0x1F) << 7; return;
      case 29: case 31: return;
      default: d[k] = v;
    }
  }
  getc(k) {
    const c = this.c;
    if (k === 4 || k === 12 || k === 20 || k === 26 || k === 27 || k === 29 || k === 30) return (c[k] << 16) >> 16;
    if (k === 26) return c[k] & 0xFFFF;
    return c[k];
  }
  setc(k, v) {
    if (k === 31) { v &= 0x7FFFF000; if (v & 0x7F87E000) v |= 0x80000000; }
    this.c[k] = v;
  }
  // ---------- helpers ----------
  s16(x) { return (x << 16) >> 16; }
  mat(base) {                          // 3x3 s16 matrix stored in control regs base..base+4
    const c = this.c, h = i => (c[base + (i >> 1)] << (i & 1 ? 0 : 16)) >> 16;
    const e = [h(0), h(1), h(2), h(3), h(4), h(5), h(6), h(7), h(8)];
    return [[e[0], e[1], e[2]], [e[3], e[4], e[5]], [e[6], e[7], e[8]]];
  }
  vec(n) {                             // V0..V2 (n 0..2), IR (n 3)
    const d = this.d;
    if (n === 3) return [this.s16(d[9]), this.s16(d[10]), this.s16(d[11])];
    return [this.s16(d[n * 2]), d[n * 2] >> 16, this.s16(d[n * 2 + 1])];
  }
  flag(b) { this.flagv |= (1 << b) >>> 0; }
  mac(i, x) {                          // x is a BigInt 44-bit-checked sum, returns MACi after shift
    if (x > 0x7FFFFFFFFFF) this.flag(31 - i); else if (x < -0x80000000000) this.flag(28 - i);   // BigInt or Number (exact below 2^53)
    return x;
  }
  setMac(i, x) { this.d[24 + i] = typeof x === 'bigint' ? Number(BigInt.asIntN(32, x >> BigInt(this.sf))) : (this.sf ? Math.floor(x / 4096) : x) | 0; }   // Number path: |0 wraps mod 2^32 like asIntN
  ir(i, v, lm) {
    const lo = lm ? 0 : -0x8000;
    if (v > 0x7FFF) { v = 0x7FFF; this.flag(25 - i); } else if (v < lo) { v = lo; this.flag(25 - i); }
    this.d[8 + i] = v;
  }
  mac0(x) {
    if (x > 0x7FFFFFFF) this.flag(16); else if (x < -0x80000000) this.flag(15);
    this.d[24] = Math.trunc(x) | 0;
  }
  pushZ(z) {
    if (z > 0xFFFF) { z = 0xFFFF; this.flag(18); } else if (z < 0) { z = 0; this.flag(18); }
    const d = this.d; d[16] = d[17]; d[17] = d[18]; d[18] = d[19]; d[19] = z;
  }
  pushXY(x, y) {
    let X = x, Y = y;
    if (X > 0x3FF) { this.flag(14); X = 0x3FF; } else if (X < -0x400) { this.flag(14); X = -0x400; }
    if (Y > 0x3FF) { this.flag(13); Y = 0x3FF; } else if (Y < -0x400) { this.flag(13); Y = -0x400; }
    const d = this.d; d[12] = d[13]; d[13] = d[14]; d[14] = (X & 0xFFFF) | (Y << 16);
  }
  div() {                              // unsigned Newton-Raphson reciprocal, psx-spx
    const H = this.c[26] & 0xFFFF, sz3 = this.d[19] & 0xFFFF;
    if (H >= sz3 * 2) { this.flag(17); return 0x1FFFF; }
    const z = Math.clz32(sz3) - 16;
    let n = H * (1 << z), dd = sz3 << z;   // z <= 16 (sz3 > 0 here); ** was 40 % of RTPT (bug 38)
    let u = UNR[(dd - 0x7FC0) >> 7] + 0x101;
    dd = ((0x2000080 - dd * u) >> 8) | 0;
    dd = ((0x0000080 + dd * u) >> 8) | 0;
    let r = Math.floor((n * dd + 0x8000) / 65536);   // < 2^49, exact as a Number
    if (r > 0x1FFFF) { this.flag(17); r = 0x1FFFF; }
    return r;
  }
  // ---------- commands ----------
  cmd(op) {
    if (this.ops) this.ops[op & 0x3F]++;   // debugging: per-command counts
    this.flagv = 0; this.sf = (op >> 19) & 1 ? 12 : 0; const lm = (op >> 10) & 1, f = op & 0x3F;
    switch (f) {
      case 0x01: this.rtp(0, true); break;
      case 0x30: this.rtp(0, false); this.rtp(1, false); this.rtp(2, true); break;
      case 0x12: this.mvmva(op, lm); break;
      case 0x28: { const v = this.vec(3); for (let i = 0; i < 3; i++) { const x = this.mac(i + 1, v[i] * v[i]); this.setMac(i + 1, x); this.ir(i + 1, this.d[25 + i], lm); } break; }
      case 0x0C: { const m = this.mat(0), D = [m[0][0], m[1][1], m[2][2]], I = this.vec(3);
        const r = [I[2] * D[1] - I[1] * D[2], I[0] * D[2] - I[2] * D[0], I[1] * D[0] - I[0] * D[1]];
        for (let i = 0; i < 3; i++) { this.setMac(i + 1, this.mac(i + 1, r[i])); this.ir(i + 1, this.d[25 + i], lm); } break; }
      case 0x06: { const d = this.d, x0 = (d[12] << 16) >> 16, y0 = d[12] >> 16, x1 = (d[13] << 16) >> 16, y1 = d[13] >> 16, x2 = (d[14] << 16) >> 16, y2 = d[14] >> 16;
        this.mac0(x0 * y1 + x1 * y2 + x2 * y0 - x0 * y2 - x1 * y0 - x2 * y1); break; }
      case 0x2D: { const s = (this.d[17] & 0xFFFF) + (this.d[18] & 0xFFFF) + (this.d[19] & 0xFFFF);
        const m = (this.c[29] << 16 >> 16) * s; this.mac0(m); this.otz(m >> 12); break; }
      case 0x2E: { const s = (this.d[16] & 0xFFFF) + (this.d[17] & 0xFFFF) + (this.d[18] & 0xFFFF) + (this.d[19] & 0xFFFF);
        const m = (this.c[30] << 16 >> 16) * s; this.mac0(m); this.otz(m >> 12); break; }
      case 0x3D: case 0x3E: { const d = this.d, I0 = (d[9] << 16) >> 16, I1 = (d[10] << 16) >> 16, I2 = (d[11] << 16) >> 16, ir0 = (d[8] << 16) >> 16;
        for (let i = 0; i < 3; i++) {
          let x = ir0 * (i === 0 ? I0 : i === 1 ? I1 : I2);
          if (f === 0x3E) x += this.d[25 + i] * (this.sf ? 4096 : 1);
          this.setMac(i + 1, this.mac(i + 1, x)); this.ir(i + 1, this.d[25 + i], lm);
        } this.pushColor(); break; }
      case 0x1E: this.nc(0, 0, lm, 0); break;                              // NCS
      case 0x20: for (let v = 0; v < 3; v++) this.nc(v, 0, lm, 0); break;   // NCT
      case 0x1B: this.nc(0, 1, lm, 0); break;                              // NCCS
      case 0x3F: for (let v = 0; v < 3; v++) this.nc(v, 1, lm, 0); break;   // NCCT
      case 0x13: this.nc(0, 1, lm, 1); break;                              // NCDS
      case 0x16: for (let v = 0; v < 3; v++) this.nc(v, 1, lm, 1); break;   // NCDT
      case 0x1C: this.light2(lm); this.colorStage(lm, 0); break;           // CC
      case 0x14: this.light2(lm); this.colorStage(lm, 1); break;           // CDP
      case 0x10: this.dpc(this.d[6], lm); break;                           // DPCS
      case 0x2A: for (let i = 0; i < 3; i++) this.dpc(this.d[20], lm); break; // DPCT (always reads RGB0)
      case 0x11: { const d = this.d; this.depthCue(((d[9] << 16) >> 16) * 4096, ((d[10] << 16) >> 16) * 4096, ((d[11] << 16) >> 16) * 4096, lm); break; } // INTPL
      default: throw new Error(`gte: command 0x${(op >>> 0).toString(16)} not modelled`);
    }
    if (this.flagv & 0x7F87E000) this.flagv |= 0x80000000;
    this.c[31] = this.flagv | 0;
  }
  // --- lighting helpers (psx-spx). MAC values are handled unshifted as Numbers (< 2^53), then shifted by sf.
  setMacN(i, x) { this.mac(i, Math.trunc(x)); this.d[24 + i] = (this.sf ? Math.floor(x / 4096) : Math.trunc(x)) | 0; }  // sf: arithmetic >>12
  me(base, e) { return (this.c[base + (e >> 1)] << (e & 1 ? 0 : 16)) >> 16; }   // element e (row * 3 + column) of mat(base)
  mulMV(base, v0, v1, v2, t0, t1, t2, lm) {   // MAC = T*4096 + M*V, IR = MAC (saturated); M = mat(base), V and T read before
    // setMacN / ir inline on locals (bug 38: 3/4 of NCCT's time); the same values and flags
    const c = this.c, d = this.d, sf = this.sf, a0 = c[base], a1 = c[base + 1], a2 = c[base + 2], a3 = c[base + 3], a4 = c[base + 4];
    const x1 = t0 * 4096 + ((a0 << 16) >> 16) * v0 + (a0 >> 16) * v1 + ((a1 << 16) >> 16) * v2;
    const x2 = t1 * 4096 + (a1 >> 16) * v0 + ((a2 << 16) >> 16) * v1 + (a2 >> 16) * v2;
    const x3 = t2 * 4096 + ((a3 << 16) >> 16) * v0 + (a3 >> 16) * v1 + ((a4 << 16) >> 16) * v2;
    let fl = this.flagv;
    if (x1 > 0x7FFFFFFFFFF) fl |= 1 << 30; else if (x1 < -0x80000000000) fl |= 1 << 27;
    if (x2 > 0x7FFFFFFFFFF) fl |= 1 << 29; else if (x2 < -0x80000000000) fl |= 1 << 26;
    if (x3 > 0x7FFFFFFFFFF) fl |= 1 << 28; else if (x3 < -0x80000000000) fl |= 1 << 25;
    const m1 = (sf ? Math.floor(x1 / 4096) : x1) | 0, m2 = (sf ? Math.floor(x2 / 4096) : x2) | 0, m3 = (sf ? Math.floor(x3 / 4096) : x3) | 0, lo = lm ? 0 : -0x8000;
    d[25] = m1; d[26] = m2; d[27] = m3;
    if (m1 > 0x7FFF) { d[9] = 0x7FFF; fl |= 1 << 24; } else if (m1 < lo) { d[9] = lo; fl |= 1 << 24; } else d[9] = m1;
    if (m2 > 0x7FFF) { d[10] = 0x7FFF; fl |= 1 << 23; } else if (m2 < lo) { d[10] = lo; fl |= 1 << 23; } else d[10] = m2;
    if (m3 > 0x7FFF) { d[11] = 0x7FFF; fl |= 1 << 22; } else if (m3 < lo) { d[11] = lo; fl |= 1 << 22; } else d[11] = m3;
    this.flagv = fl;
  }

  light2(lm) {                            // IR = BK + LCM*IR
    const d = this.d, c = this.c;
    this.mulMV(16, (d[9] << 16) >> 16, (d[10] << 16) >> 16, (d[11] << 16) >> 16, c[13], c[14], c[15], lm);
  }
  depthCue(m0, m1, m2, lm) {              // m0..m2: unshifted MAC1..3 before the far-colour interpolation
    // IR = (FC - MAC) >> sf (lm 0); MAC = IR*IR0 + MAC; IR = MAC (lm); push colour. Channels are independent, so each runs
    // through all three steps in turn; ir/setMacN/pushColor inline on a local flag word (bug 38), the same values and flags
    const c = this.c, d = this.d, ir0 = (d[8] << 16) >> 16, sf = this.sf, lo = lm ? 0 : -0x8000;
    let fl = this.flagv;
    for (let i = 0; i < 3; i++) {
      const m = i === 0 ? m0 : i === 1 ? m1 : m2;
      let v = c[21 + i] * 4096 - m; if (sf) v = Math.floor(v / 4096);
      if (v > 0x7FFF) { v = 0x7FFF; fl |= 1 << (24 - i); } else if (v < -0x8000) { v = -0x8000; fl |= 1 << (24 - i); }
      const x = v * ir0 + m;
      if (x > 0x7FFFFFFFFFF) fl |= 1 << (30 - i); else if (x < -0x80000000000) fl |= 1 << (27 - i);
      const mm = (sf ? Math.floor(x / 4096) : x) | 0; d[25 + i] = mm;
      if (mm > 0x7FFF) { d[9 + i] = 0x7FFF; fl |= 1 << (24 - i); } else if (mm < lo) { d[9 + i] = lo; fl |= 1 << (24 - i); } else d[9 + i] = mm;
    }
    this.flagv = pushColorF(d, fl);
  }
  colorStage(lm, cue) {                   // MAC = RGB * IR << 4, optional depth cue, push colour
    const d = this.d, rgb = d[6];
    const m0 = ((rgb & 0xFF) * ((d[9] << 16) >> 16)) * 16, m1 = (((rgb >> 8) & 0xFF) * ((d[10] << 16) >> 16)) * 16, m2 = (((rgb >> 16) & 0xFF) * ((d[11] << 16) >> 16)) * 16;
    if (cue) return this.depthCue(m0, m1, m2, lm);
    // |m| < 2^28: no MAC overflow flag is possible; setMacN/ir/pushColor inline (bug 38)
    const sf = this.sf, lo = lm ? 0 : -0x8000;
    let fl = this.flagv;
    for (let i = 0; i < 3; i++) {
      const m = i === 0 ? m0 : i === 1 ? m1 : m2, mm = (sf ? Math.floor(m / 4096) : m) | 0; d[25 + i] = mm;
      if (mm > 0x7FFF) { d[9 + i] = 0x7FFF; fl |= 1 << (24 - i); } else if (mm < lo) { d[9 + i] = lo; fl |= 1 << (24 - i); } else d[9 + i] = mm;
    }
    this.flagv = pushColorF(d, fl);
  }
  nc(v, colour, lm, cue) {
    const d = this.d, a = d[v * 2], b = d[v * 2 + 1];
    this.mulMV(8, (a << 16) >> 16, a >> 16, (b << 16) >> 16, 0, 0, 0, lm);   // IR = LLM * V
    this.light2(lm);
    if (!colour) { this.pushColor(); return; }
    this.colorStage(lm, cue);
  }
  dpc(rgb, lm) {
    this.depthCue((rgb & 0xFF) * 65536, ((rgb >> 8) & 0xFF) * 65536, ((rgb >> 16) & 0xFF) * 65536, lm);
  }
  otz(v) { if (v > 0xFFFF) { v = 0xFFFF; this.flag(18); } else if (v < 0) { v = 0; this.flag(18); } this.d[7] = v; }
  chc(v, b) { v >>= 4; if (v > 0xFF) { this.flag(b); return 0xFF; } if (v < 0) { this.flag(b); return 0; } return v; }
  pushColor() { this.flagv = pushColorF(this.d, this.flagv); }
  rtp(n, last) {
    const c = this.c, d = this.d, vxy = d[n * 2], v0 = (vxy << 16) >> 16, v1 = vxy >> 16, v2 = (d[n * 2 + 1] << 16) >> 16;
    const r0 = c[0], r1 = c[1], r2 = c[2], r3 = c[3], r4 = c[4];   // RT11 RT12 | RT13 RT21 | RT22 RT23 | RT31 RT32 | RT33 (mat(0))
    // < 2^46: exact as a Number
    // mac / setMac / ir inline on locals (bug 38: rtp was the GTE's top function, ~8.5k a frame in 3/1); the same flags
    const x1 = c[5] * 4096 + ((r0 << 16) >> 16) * v0 + (r0 >> 16) * v1 + ((r1 << 16) >> 16) * v2;
    const x2 = c[6] * 4096 + (r1 >> 16) * v0 + ((r2 << 16) >> 16) * v1 + (r2 >> 16) * v2;
    const x3 = c[7] * 4096 + ((r3 << 16) >> 16) * v0 + (r3 >> 16) * v1 + ((r4 << 16) >> 16) * v2;
    let fl = this.flagv;
    if (x1 > 0x7FFFFFFFFFF) fl |= 1 << 30; else if (x1 < -0x80000000000) fl |= 1 << 27;
    if (x2 > 0x7FFFFFFFFFF) fl |= 1 << 29; else if (x2 < -0x80000000000) fl |= 1 << 26;
    if (x3 > 0x7FFFFFFFFFF) fl |= 1 << 28; else if (x3 < -0x80000000000) fl |= 1 << 25;
    const sf = this.sf, m1 = (sf ? Math.floor(x1 / 4096) : x1) | 0, m2 = (sf ? Math.floor(x2 / 4096) : x2) | 0, z3 = (sf ? Math.floor(x3 / 4096) : x3) | 0;
    d[25] = m1; d[26] = m2; d[27] = z3;
    if (m1 > 0x7FFF) { d[9] = 0x7FFF; fl |= 1 << 24; } else if (m1 < -0x8000) { d[9] = -0x8000; fl |= 1 << 24; } else d[9] = m1;
    if (m2 > 0x7FFF) { d[10] = 0x7FFF; fl |= 1 << 23; } else if (m2 < -0x8000) { d[10] = -0x8000; fl |= 1 << 23; } else d[10] = m2;
    // IR3 saturation flag uses MAC3 >> 12 (hardware quirk)
    const zs = sf ? z3 : z3 >> 12;
    if (zs > 0x7FFF || zs < -0x8000) fl |= 1 << 22;
    d[11] = z3 > 0x7FFF ? 0x7FFF : z3 < -0x8000 ? -0x8000 : z3;
    let z = zs; if (z > 0xFFFF) { z = 0xFFFF; fl |= 1 << 18; } else if (z < 0) { z = 0; fl |= 1 << 18; }   // pushZ
    d[16] = d[17]; d[17] = d[18]; d[18] = d[19]; d[19] = z;
    this.flagv = fl;
    const q = this.div();                               // may set flag 17
    fl = this.flagv;
    const ofx = c[24], ofy = c[25], i1 = d[9], i2 = d[10];   // IR1/IR2: already saturated to s16
    const px = q * i1 + ofx, py = q * i2 + ofy;         // < 2^34: exact
    const sx = Math.floor(px / 65536), sy = Math.floor(py / 65536);
    if (px > 0x7FFFFFFF) fl |= 1 << 16; else if (px < -0x80000000) fl |= 1 << 15;   // mac0 twice: MAC0 = the second
    if (py > 0x7FFFFFFF) fl |= 1 << 16; else if (py < -0x80000000) fl |= 1 << 15;
    d[24] = py | 0;
    let X = sx, Y = sy;                                 // pushXY
    if (X > 0x3FF) { fl |= 1 << 14; X = 0x3FF; } else if (X < -0x400) { fl |= 1 << 14; X = -0x400; }
    if (Y > 0x3FF) { fl |= 1 << 13; Y = 0x3FF; } else if (Y < -0x400) { fl |= 1 << 13; Y = -0x400; }
    d[12] = d[13]; d[13] = d[14]; d[14] = (X & 0xFFFF) | (Y << 16);
    if (last) {
      const dqa = c[27] << 16 >> 16, dqb = c[28];
      const m = dqa * q + dqb;
      if (m > 0x7FFFFFFF) fl |= 1 << 16; else if (m < -0x80000000) fl |= 1 << 15;
      d[24] = m | 0;
      let ir0 = m >> 12; if (ir0 > 0x1000) { ir0 = 0x1000; fl |= 1 << 12; } else if (ir0 < 0) { ir0 = 0; fl |= 1 << 12; }
      d[8] = ir0;
    }
    this.flagv = fl;
  }
  mvmva(op, lm) {
    const mx = (op >> 17) & 3, vx = (op >> 15) & 3, tx = (op >> 13) & 3;
    if (mx === 3) throw new Error('gte: MVMVA garbage matrix not modelled');
    if (tx === 2) throw new Error('gte: MVMVA FC translation quirk not modelled');
    const B = mx * 8, c = this.c, d = this.d;   // scalars, no arrays (bug 38): mat(0/8/16), vec(vx), the translation
    let v0, v1, v2;
    if (vx === 3) { v0 = (d[9] << 16) >> 16; v1 = (d[10] << 16) >> 16; v2 = (d[11] << 16) >> 16; }
    else { const a = d[vx * 2]; v0 = (a << 16) >> 16; v1 = a >> 16; v2 = (d[vx * 2 + 1] << 16) >> 16; }
    const T0 = tx === 0 ? c[5] : tx === 1 ? c[13] : 0, T1 = tx === 0 ? c[6] : tx === 1 ? c[14] : 0, T2 = tx === 0 ? c[7] : tx === 1 ? c[15] : 0;
    this.mulMV(B, v0, v1, v2, T0, T1, T2, lm);   // the same sums, flags and saturation (< 2^47: exact as a Number)
  }
}

if (typeof module !== 'undefined') module.exports = { GTE };
if (typeof window !== 'undefined') window.GTE = GTE;
