// roachsnd_w.js - NOT THE GAME, game mode (gvmworker.js): the roaches' sounds as positioned 3D sounds (user 2026-11-29,
// 3/2E1 roach attack: "roach flying sound should be 30% of its volume, they get too loud overlapping each other" and
// "make the roach emit their sounds with 3D positional audio so I can hear which one is where when they fly to attack
// me, also the ones further from me should be quieter (camera distance based positional volume)").
// The game (record 0x0F, enem0f.c): every roach sound is 80081010(actor, id) - 0 the leap (the flying buzz), 1 the
// crawl step, 2 the hit, 3 the landing. Within 1000 of the player it plays 80080EEC(slot, id, 0x7F, 0x7F): full and
// centred; farther 80012AD8(0, 0xFF - falloff) gives a centred pair at a distance level. No direction at all, and a
// roach leaps from close, so every leap is full volume in both ears (engine.js 80081010 model).
// Here, for actors of behaviour 0x0F only:
//   claim   80081010 marks the call's actor; its SsUtKeyOn 8001F63C (ra 80080D38, from 80080C84) gets the full centred
//           level (voll = volr = 0x7F * master / 100, the near path's) on the stack, and the voice it keys is claimed for
//           that actor at the key-on (spu.onKon, matched on libsnd's voice table as gvmworker.js zjHooks). The level the
//           driver wrote for that key-on is the voice's base (its own tone / program volume included).
//   steer   at the key-on and then every VBlank while the voice still belongs to it: L/R volume = base x gain x pan,
//           gain = RS_VOL[id] (the leap 0.3) x min(1, RS_R0 / distance), distance in 3D from the ear (the camera:
//           0x800A89B0's position, 1600 up = eye height, as gvmworker.js spuSa), the actor at +0x198; pan from the
//           horizontal angle in the camera's frame (constant power, both 1 ahead), behind x RS_BACK. Written through
//           spu.write, so the audio thread's mirror gets the same register writes.
// RS.on = false: exactly the game.
'use strict';
const RS = {on: true, ctx: 0, ctxId: 0, pend: [], own: new Int32Array(24).fill(0), id: new Int8Array(24), base: new Int32Array(48), log: null, err: null, n: 0};
const RS_VOL = [0.3, 1, 1, 1], RS_R0 = 1500, RS_BACK = 0.8, RS_MIN = 0.02;
function rsInstall() {
  if (!vm || !spu || rsInstall.done === vm) return;
  rsInstall.done = vm;
  const pre = (at, f) => { const prev = vm.hooks.get(at); vm.hooks.set(at, prev ? v => { f(v); return prev(v); } : v => { f(v); return true; }); };
  const roach = a => { const p = a & 0x1FFFFF; return (a >>> 24) === 0x80 && ACT && NACT > 0 && p >= ACT && p < ACT + NACT * STRIDE && (p - ACT) % STRIDE === 0 && dv.getUint8(p + 0x315) === 0x0F; };
  pre(0x80081010, v => {
    RS.ctx = 0;
    if (!RS.on) return;
    const a = v.r[4] >>> 0;
    if (roach(a)) { RS.ctx = a; RS.ctxId = v.r[5] | 0; RS.ctxVb = vm.vblanks; }
  });
  pre(0x8001F63C, v => {
    if (!RS.ctx) return;
    const a = RS.ctx; RS.ctx = 0;
    if ((v.r[31] >>> 0) !== 0x80080D38 || vm.vblanks - RS.ctxVb > 1) return;
    const sp = (v.r[29] >>> 0) & 0x1FFFFF, m = dv.getInt16(0x63546, true), full = ((0x7F * m) / 100) | 0;
    dv.setInt16(sp + 0x14, full, true); dv.setInt16(sp + 0x18, full, true);   // voll, volr: the near path's centred level
    RS.pend.push([(v.r[4] << 16) >> 16, v.r[5] & 0xFF, v.r[6] & 15, a, RS.ctxId, vm.vblanks]);
    if (RS.pend.length > 16) RS.pend.shift();
    if (RS.log) RS.log.push(['utkon', vm.vblanks, (a & 0x1FFFFF).toString(16), RS.ctxId, full]);
  });
  RT.pre = pre; RT.roach = roach; RT.hooked = new Set();   // the death-fall hook goes in when the overlay is found (rtFind)
  const ok = spu.onKon;
  spu.onKon = i => {
    RS.own[i] = 0;
    if (RS.on && RS.pend.length) {
      const b = 0x656A0 + i * 0x38, vab = dv.getInt16(b + 0x18, true), prog = dv.getUint16(b + 0x14, true) & 0xFF, tone = dv.getUint16(b + 0x16, true) & 15;
      for (let j = RS.pend.length - 1; j >= 0; j--) { const q = RS.pend[j];
        if (q[0] === vab && q[1] === prog && q[2] === tone && vm.vblanks - q[5] < 8) {
          RS.pend.splice(j, 1);
          const L = spu.regs[i * 8], R = spu.regs[i * 8 + 1];
          if (!(L & 0x8000) && !(R & 0x8000)) {   // fixed volumes (a sweep: left to the driver)
            RS.own[i] = q[3] | 0; RS.id[i] = q[4]; RS.base[i * 2] = L; RS.base[i * 2 + 1] = R; RS.n++;
            rsSteer(i, true);                      // before the key-on lands: no full-level first samples
            if (RS.log) RS.log.push(['kon', vm.vblanks, i, (q[3] & 0x1FFFFF).toString(16), q[4], L, R, spu.regs[i * 8], spu.regs[i * 8 + 1]]);
          }
          break;
        } }
    }
    return ok(i);
  };
}
// one voice's L/R from its actor's place against the ear now
function rsSteer(i, kon) {
  const a = RS.own[i] & 0x1FFFFF; if (!a) return;
  if (!kon && (!spu.v[i].active || dv.getUint8(a + 0x315) !== 0x0F)) { RS.own[i] = 0; return; }
  const ex = dv.getInt32(0xA89C8, true), ey = dv.getInt32(0xA89CC, true) - 1600, ez = dv.getInt32(0xA89D0, true);
  const th = (dv.getUint16(0xA89F6, true) & 0xFFF) * Math.PI / 2048, sn = Math.sin(th), cs = Math.cos(th);
  const dx = dv.getInt32(a + 0x198, true) - ex, dy = dv.getInt32(a + 0x19C, true) - ey, dz = dv.getInt32(a + 0x1A0, true) - ez;
  const d = Math.hypot(dx, dy, dz), h = Math.hypot(dx, dz);
  // the game's frame: ahead (-sin, 0, -cos), right (-cos, 0, sin) of the yaw (gvmspu.js saPost)
  const rx = -dx * cs + dz * sn, ra = -dx * sn - dz * cs;
  const p = h > 1 ? Math.max(-1, Math.min(1, rx / h)) : 0;
  let g = (RS_VOL[RS.id[i]] ?? 1) * Math.min(1, RS_R0 / Math.max(1, d));
  if (h > 1 && ra < 0) g *= 1 - (1 - RS_BACK) * Math.min(1, -ra / h);
  const gl = g * Math.min(1, Math.sqrt(1 - p)), gr = g * Math.min(1, Math.sqrt(1 + p));   // ahead 1 / 1, hard right 0 / 1
  const L = Math.round(RS.base[i * 2] * (gl < RS_MIN ? 0 : gl)) & 0x7FFF, R = Math.round(RS.base[i * 2 + 1] * (gr < RS_MIN ? 0 : gr)) & 0x7FFF;
  const ra0 = 0x1F801C00 + i * 16;
  if (spu.regs[i * 8] !== L) spu.write(ra0, L);
  if (spu.regs[i * 8 + 1] !== R) spu.write(ra0 + 2, R);
}
// ---- the throw (NOT THE GAME, user 2026-11-29: "the roaches that get stuck on your face and shot should be thrown away
// by the impact so they get realistically hit by bullets"). The game: any hit kills; the dead roach's death fall
// 800F9F84 (record 0x0F stage 9, scratch 0x800FAE20 + slot(+0x314) * 0x74, +0xA = fall step) drops it straight down
// from where it was, the step 0x80 doubling every frame, until the floor (coord +0x8BC +0xB0 >= 0), then the dead pose.
// Here a roach that dies in the air near the player (>= RT_UP above the floor, within RT_NEAR) flies away along the
// camera's facing instead: per call of 800F9F84 the fall step is set to the arc's own (up first, then gravity), X/Z move
// with air drag (stopped by the room's walls, list 0x800B63E4: x1 z1 x2 z2, 20 bytes, count byte 0x800B63E0), and it
// tumbles (pose +0x1C4 pitch / +0x1C8 roll) until the floor, where it lies flat again. The game lands it itself.
const RT = {on: true, m: new Map(), n: 0, err: null, last: null};
const RT_UP = 300, RT_NEAR = 1200, RT_V = 140, RT_DRAG = 0.88, RT_VY = -30, RT_G = 9, RT_SPIN = [0x50, 0x90], RT_WALL = 120;
function rtWallHit(x0, z0, x1, z1) {
  const n = dv.getUint8(0xB63E0); let w = dv.getUint32(0xB63E4, true) & 0x1FFFFF;
  if (!w || n > 64) return false;
  const sg = v => v > 0 ? 1 : v < 0 ? -1 : 0;
  for (let i = 0; i < n; i++, w += 20) {
    const ax = dv.getInt32(w, true), az = dv.getInt32(w + 4, true), bx = dv.getInt32(w + 8, true), bz = dv.getInt32(w + 12, true);
    const ex = bx - ax, ez = bz - az, dx = x1 - x0, dz = z1 - z0;
    const p = sg(ez * (x0 - ax) - ex * (z0 - az)), q = sg(ez * (x1 - ax) - ex * (z1 - az));
    const r = sg(dz * (ax - x0) - dx * (az - z0)), s = sg(dz * (bx - x0) - dx * (bz - z0));
    if (p !== q && r !== s) return true;
  }
  return false;
}
// The record's overlay is not at the decomp's 0x800F8000 (measured 0x80100000 in 3/13): its base comes from a roach's
// parent coordinate +0x1CC, which 800FA58C sets to scratch + 0x24 + slot * 0x74 (scratch = base + 0x2E20).
function rtFind() {
  if (!RT.on || !RT.pre || !ACT || !(NACT > 0) || (vm.vblanks & 31)) return;
  for (let k = 0; k < NACT; k++) {
    const b = ACT + k * STRIDE; if (dv.getUint8(b + 0x315) !== 0x0F) continue;
    const sup = dv.getUint32(b + 0x1CC, true) >>> 0, base = (sup - 0x24 - dv.getUint8(b + 0x314) * 0x74 - 0x2E20) >>> 0;
    if ((base & 0xFFF) || (base >>> 24) !== 0x80) return;
    RT.base = base;
    if (!RT.hooked.has(base)) { RT.hooked.add(base); RT.pre((base + 0x1F84) >>> 0, v => { try { rtFall(v.r[4] >>> 0, RT.roach); } catch (e) { RT.err = String(e); } }); }
    return;
  }
}
function rtFall(a, roach) {
  RT.calls = (RT.calls | 0) + 1;
  if (!RT.on || !roach(a)) { RT.notRoach = (RT.notRoach | 0) + 1; return; }
  const p = a & 0x1FFFFF, step = dv.getInt16(p + 0x31C, true), sc = ((RT.base + 0x2E20) & 0x1FFFFF) + dv.getUint8(p + 0x314) * 0x74;
  const co = dv.getUint32(p + 0x8BC, true) & 0x1FFFFF;
  if (step === 0) {                      // the first call: the hit
    RT.m.delete(p);
    const px = dv.getInt32(0xA89C8, true), pz = dv.getInt32(0xA89D0, true), x = dv.getInt32(p + 0x198, true), z = dv.getInt32(p + 0x1A0, true);
    const up = co ? -dv.getInt32(co + 0xB0, true) : -dv.getInt32(p + 0x19C, true);
    RT.seen = [up, Math.hypot(x - px, z - pz) | 0, dv.getInt32(p + 0x19C, true)];
    if (up < RT_UP || Math.hypot(x - px, z - pz) > RT_NEAR) return;
    const th = (dv.getUint16(0xA89F6, true) & 0xFFF) * Math.PI / 2048;
    RT.m.set(p, {vx: -Math.sin(th) * RT_V, vz: -Math.cos(th) * RT_V, vy: RT_VY, sx: !!co && dv.getInt32(co + 0xAC, true) === x && dv.getInt32(co + 0xB4, true) === z});
    RT.n++; RT.last = [p.toString(16), up, x, z];
    return;                              // this call the game drops it 0x80 (its own first step)
  }
  const s = RT.m.get(p); if (!s || step !== 1) { RT.m.delete(p); return; }
  const dy = Math.max(-0x7FFF, Math.min(0x7FFF, Math.round(s.vy))); s.vy += RT_G;
  dv.setInt16(sc + 0xA, dy, true);       // the game adds it to +0x19C and +0x8BC +0xB0, then lands it at the floor
  const x = dv.getInt32(p + 0x198, true), z = dv.getInt32(p + 0x1A0, true), vx = Math.round(s.vx), vz = Math.round(s.vz);
  const k = RT_WALL / Math.max(1, Math.hypot(vx, vz));
  if ((vx || vz) && !rtWallHit(x, z, x + vx + vx * k, z + vz + vz * k)) {
    dv.setInt32(p + 0x198, x + vx, true); dv.setInt32(p + 0x1A0, z + vz, true);
    if (s.sx) { dv.setInt32(co + 0xAC, x + vx, true); dv.setInt32(co + 0xB4, z + vz, true); }
  } else { s.vx = 0; s.vz = 0; }
  s.vx *= RT_DRAG; s.vz *= RT_DRAG;
  const y = co ? dv.getInt32(co + 0xB0, true) : dv.getInt32(p + 0x19C, true);
  if (y + dy >= 0) { dv.setInt16(p + 0x1C4, 0, true); dv.setInt16(p + 0x1C8, 0, true); RT.m.delete(p); }   // lands this call: flat
  else { dv.setInt16(p + 0x1C4, (dv.getInt16(p + 0x1C4, true) + RT_SPIN[0]) << 16 >> 16, true); dv.setInt16(p + 0x1C8, (dv.getInt16(p + 0x1C8, true) + RT_SPIN[1]) << 16 >> 16, true); }
}
// debugging: {type: 'rsq', log: true} starts a log, {type: 'rsq'} answers the state ({type: 'rsq', on: false}: off)
self.addEventListener('message', e => { const m = e.data; if (!m || m.type !== 'rsq') return;
  if (m.log) RS.log = []; if (m.on !== undefined) RS.on = !!m.on; if (m.throw !== undefined) RT.on = !!m.throw;
  postMessage({type: 'rsq', on: RS.on, rt: {on: RT.on, base: RT.base && RT.base.toString(16), calls: RT.calls, notRoach: RT.notRoach, seen: RT.seen, n: RT.n, err: RT.err, last: RT.last, fly: RT.m.size}, n: RS.n, err: RS.err, own: Array.from(RS.own, a => a & 0x1FFFFF), log: RS.log && RS.log.slice(-80)}); });
function rsTick() {   // once per VBlank, before the mirror takes the VBlank's writes (gvmworker.js mirrorOut)
  if (!RS.on || !spu || !dv) return;
  try { for (let i = 0; i < 24; i++) if (RS.own[i]) rsSteer(i, false); } catch (e) { RS.err = String(e); }
  try { rtFind(); } catch (e) { RT.err = String(e); }
}
