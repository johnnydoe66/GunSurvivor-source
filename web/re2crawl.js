// BUGS 31, NOT THE GAME (game mode, worker side): a zombie (record 0x00) shot in the legs falls, crawls at the player
// and bites at the feet, with the user's RE2 Beta 2 clips (em11 bank 1 clips 1 / 18 / 24) retargeted onto OBJ_00's
// 14 coordinates (tools/b31/re2_retarget.py -> mods/re2zombie/clips.json / .bin, the models/OBJ_*.bin clip layout).
// Option re2Crawl (the page's box; start message re2Crawl, message {type: 're2Crawl', on}).
//
// The game has no legless zombie: record 0x00's sever lists are empty, so a leg never comes off. What this adds:
// - Trigger: the record's hit routine 800F92CC (bank 0 / 1), entered with the queue the shot left: +0x324 = index of the
//   last hit, part ids +0x326.., damage +0x330 (s16). A part's state is +0x39A + part * 0x5C: 0 head, 1 body, 3 / 4 the
//   arms, 7..10 the legs. One shot queues every part its ray passes (up to 4 entries); the record's reaction chooser
//   800F9474 takes the entry with the lowest +0x33A as the hit and calls it a leg hit when that part's state is 7..10.
//   The same test counts leg hits here; at RC_LEG of them, with the zombie alive after the game's own damage, it goes
//   down at the next frame start (no head part in that queue). Measured 0/0: a zombie has 110 hp, a handgun shot does
//   16..52 by part.
// - Takeover: its record tick 800FD180 is skipped (the hook returns without running it), so its AI stops; the actor
//   update 800807B4 still runs the mover 8007FCFC with the velocity set here (the game's steer 8007FB08 / 80083164, so
//   walls, the body test and the floor are the game's), and hits still queue. A queued hit is applied here (hp -= its
//   damage, flag 0x10 and +0x324 cleared); a hit that would kill (or a head part) leaves the tick to the game for that
//   frame, so the kill, its flags and counters are the game's own. The body then stays drawn lying (the fall's last
//   frame) while the game's death runs.
// - Pose: the frame order is player update 80078CB4 (the shot test 800703E0 inside), actor manager, draw 8006D874, then
//   the sequencer 8007EC74 for every actor (tools/vm/bugs31/seqobj.js). The sequencer writes the game's clip into the
//   coordinates after the draw, so the clip frame is written into the actor's coordinate list (+0x2C + 8 (k + 1), local
//   matrix at +4 / +0x18, super +0x4C, flg +0 = 0) at the player update's entry and again before the snapshot: the shot's
//   boxes and the drawn body are the crawler's.
// - Bite: inside RC_BITE_R of the player the bite clip loops from its floor part; at its chomp frame the game's own
//   attack queue (8008566C(actor, 6, 0) + 80084D44, as the swing does) hurts the player.
const RC = {on: true, ready: false, clips: null, act: new Map(), leg: new Map(), pend: new Set(), where: '', log: [], hits: []};
const RC_LEG = 2, RC_BITE_R = 1050, RC_UNBITE_R = 1400, RC_CRAWL = 4, RC_BLEND = 10, RC_BITE0 = 20;

function rcLoad() {
  if (RC.ready || RC.loading) return;
  RC.loading = true;
  Promise.all([fetch('mods/re2zombie/clips.json', {cache: 'no-store'}).then(r => r.json()),
    fetch('mods/re2zombie/clips.bin', {cache: 'no-store'}).then(r => r.arrayBuffer())]).then(([j, b]) => {
    const C = {};
    for (const c of j.clips) C[c.name] = {n: c.frames, F: new Float32Array(b, c.off, c.frames * 14 * 12), disp: c.disp};
    // the chomp: the bite's floor part, the frame its head (coord 2) is lowest
    const B = C.bite; let best = RC_BITE0, y = -1e9;
    for (let f = RC_BITE0; f < B.n; f++) { const v = B.F[(f * 14 + 2) * 12 + 10]; if (v > y) { y = v; best = f; } }
    B.chomp = best;
    RC.clips = C; RC.ready = true;
  }).catch(e => { RC.err = String(e); });
}

const rcU8 = a => dv.getUint8(a & 0x1FFFFF), rcS16 = a => dv.getInt16(a & 0x1FFFFF, true), rcU32 = a => dv.getUint32(a & 0x1FFFFF, true) >>> 0;
const rcS32 = a => dv.getInt32(a & 0x1FFFFF, true);

// the actor's coordinate list against OBJ_00's parents; null when it is not that shape
const RC_PAR = [-1, 0, 1, 1, 1, 1, 3, 4, 5, 5, 6, 7, 8, 9];
function rcCoords(b) {
  if (rcU8(b + 0x28) < 15) return null;   // the count byte reads 16 on 0/0's zombies (14 coordinates + 2); the super chain below is the test
  const c = [];
  for (let k = 0; k < 14; k++) { const p = rcU32(b + 0x2C + 8 * (k + 1)); if (!p || (p & 0x1FFFFF) > 0x1FFF00) return null; c.push(p); }
  const root = ((b + 0x180) | 0x80000000) >>> 0;
  for (let k = 0; k < 14; k++) if (rcU32(c[k] + 0x4C) !== (k === 0 ? root : c[RC_PAR[k]])) return null;
  return c;
}

// quaternion slerp of two 12-float matrices (rows, then t) into o
function rcQ(m, o) {
  const t = m[o] + m[o + 4] + m[o + 8]; let w, x, y, z;
  if (t > 0) { const s = Math.sqrt(t + 1) * 2; w = s / 4; x = (m[o + 7] - m[o + 5]) / s; y = (m[o + 2] - m[o + 6]) / s; z = (m[o + 3] - m[o + 1]) / s; }
  else if (m[o] > m[o + 4] && m[o] > m[o + 8]) { const s = Math.sqrt(1 + m[o] - m[o + 4] - m[o + 8]) * 2; w = (m[o + 7] - m[o + 5]) / s; x = s / 4; y = (m[o + 1] + m[o + 3]) / s; z = (m[o + 2] + m[o + 6]) / s; }
  else if (m[o + 4] > m[o + 8]) { const s = Math.sqrt(1 + m[o + 4] - m[o] - m[o + 8]) * 2; w = (m[o + 2] - m[o + 6]) / s; x = (m[o + 1] + m[o + 3]) / s; y = s / 4; z = (m[o + 5] + m[o + 7]) / s; }
  else { const s = Math.sqrt(1 + m[o + 8] - m[o] - m[o + 4]) * 2; w = (m[o + 3] - m[o + 1]) / s; x = (m[o + 2] + m[o + 6]) / s; y = (m[o + 5] + m[o + 7]) / s; z = s / 4; }
  return [w, x, y, z];
}
function rcMix(A, B, u, out) {
  for (let o = 0; o < 168; o += 12) {
    const a = rcQ(A, o), b = rcQ(B, o);
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    if (d < 0) { for (let i = 0; i < 4; i++) b[i] = -b[i]; d = -d; }
    let ka = 1 - u, kb = u;
    if (d < 0.9995) { const th = Math.acos(d), s = Math.sin(th); ka = Math.sin((1 - u) * th) / s; kb = Math.sin(u * th) / s; }
    let [w, x, y, z] = [0, 1, 2, 3].map(i => a[i] * ka + b[i] * kb);
    const l = Math.hypot(w, x, y, z) || 1; w /= l; x /= l; y /= l; z /= l;
    out[o] = 1 - 2 * (y * y + z * z); out[o + 1] = 2 * (x * y - z * w); out[o + 2] = 2 * (x * z + y * w);
    out[o + 3] = 2 * (x * y + z * w); out[o + 4] = 1 - 2 * (x * x + z * z); out[o + 5] = 2 * (y * z - x * w);
    out[o + 6] = 2 * (x * z - y * w); out[o + 7] = 2 * (y * z + x * w); out[o + 8] = 1 - 2 * (x * x + y * y);
    for (let i = 9; i < 12; i++) out[o + i] = A[o + i] + (B[o + i] - A[o + i]) * u;
  }
  return out;
}

// the model-space pose an actor shows now (clip frame, blended out of the last one after a switch)
function rcPose(st) {
  const C = RC.clips[st.clip === 'dead' ? 'fall' : st.clip], f = Math.min(st.f, C.n - 1), cur = C.F.subarray(f * 168, f * 168 + 168);
  const out = st.out || (st.out = new Float64Array(168));
  if (st.from && st.bi < RC_BLEND) rcMix(st.from, cur, (st.bi + 1) / (RC_BLEND + 1), out);
  else out.set(cur);
  return out;
}
function rcSwitch(st, clip, f) {
  st.from = Float64Array.from(rcPose(st)); st.bi = 0;
  st.clip = clip; st.f = f;
}

// write the model-space pose P into the actor's coordinates as local matrices (k 0 under the actor's base)
function rcWrite(st, P) {
  const c = st.c;
  for (let k = 0; k < 14; k++) {
    const o = k * 12, p = RC_PAR[k];
    let R = [P[o], P[o + 1], P[o + 2], P[o + 3], P[o + 4], P[o + 5], P[o + 6], P[o + 7], P[o + 8]], t = [P[o + 9], P[o + 10], P[o + 11]];
    if (p >= 0) {   // inverse(parent) * this: Rp^T R, Rp^T (t - tp)
      const q = p * 12, Rp = P.subarray(q, q + 9), d = [t[0] - P[q + 9], t[1] - P[q + 10], t[2] - P[q + 11]], L = new Array(9);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) L[i * 3 + j] = Rp[i] * R[j] + Rp[3 + i] * R[3 + j] + Rp[6 + i] * R[6 + j];
      t = [0, 1, 2].map(i => Rp[i] * d[0] + Rp[3 + i] * d[1] + Rp[6 + i] * d[2]);
      R = L;
    }
    const a = c[k] & 0x1FFFFF;
    dv.setUint32(a, 0, true);
    for (let i = 0; i < 9; i++) dv.setInt16(a + 4 + 2 * i, Math.max(-32768, Math.min(32767, Math.round(R[i] * 4096))), true);
    for (let i = 0; i < 3; i++) dv.setInt32(a + 0x18 + 4 * i, Math.round(t[i]), true);
  }
}

// every crawler still in its slot (same spawn id, still awake) gets its frame written; a room change drops them all
function rcRefresh() {
  const where = dv.getInt16(0xA8A5C, true) + '/' + dv.getInt16(0xB4218, true) + '/' + rcU32(0x800AB820);
  if (where !== RC.where) { RC.where = where; RC.act.clear(); RC.leg.clear(); RC.pend.clear(); }
  for (const [b, st] of RC.act) {
    if (rcU8(b + 0x29) === 0 || rcS16(b + 0x850) !== st.id || rcU8(b + 0x315) > 0x0A) { RC.act.delete(b); continue; }
    rcWrite(st, rcPose(st));
    if (st.clip === 'dead' && st.from && ++st.bi >= RC_BLEND) st.from = null;   // the dead body's blend steps here (no tick)
  }
}
function rcFrameStart() {
  if (!RC.on || !RC.ready) return;
  for (const b of RC.pend) {
    RC.pend.delete(b);
    if (RC.act.has(b) || rcS16(b + 0x31E) <= 0 || rcU8(b + 0x29) === 0) continue;
    if (typeof goreHeadless === 'function' && goreHeadless(b)) continue;   // NOT RE2: no head, no crawler (user 2026-11-30)
    if (rcU32(0x800B7F68) === ((b | 0x80000000) >>> 0)) { RC.pend.add(b); break; }   // holding the player: after the hold
    const c = rcCoords(b);
    if (!c) { RC.log.push('no coords ' + b.toString(16)); continue; }
    const st = {b, id: rcS16(b + 0x850), c, clip: 'fall', f: 0, from: null, bi: 0, bit: false};
    // blend in from the pose the game shows now
    const P = new Float64Array(168);
    const cur = pose(b); if (cur.length >= 168) P.set(cur.subarray(0, 168));
    st.from = P;
    RC.act.set(b, st);
    RC.log.push('fall ' + b.toString(16) + ' hp ' + rcS16(b + 0x31E));
  }
  rcRefresh();
}

// the record tick of a crawler, in place of 800FD180. Returns true when the game's tick must run (a lethal hit)
function rcTick(v, st) {
  const b = st.b, m = zMem(v, v.r[29] >>> 0), a = (b | 0x80000000) | 0;
  if (st.clip === 'dead') return true;
  const fl = rcU32(b + 0x320);
  if (fl & 0x10) {
    const n = rcS16(b + 0x324) + 1; let dmg = 0, head = false;
    for (let i = 0; i < n && i < 5; i++) {
      const part = rcU8(b + 0x326 + i), ps = rcS16(b + 0x39A + part * 0x5C);
      dmg += rcS16(b + 0x330 + 2 * i); if (ps === 0) head = true;
    }
    const hp = rcS16(b + 0x31E);
    if (head || hp - dmg <= 0) { rcSwitch(st, 'fall', RC.clips.fall.n - 1); st.clip = 'dead'; st.deadAt = RC.clips.fall.n - 1; RC.log.push('dies ' + b.toString(16)); return true; }
    dv.setInt16(b + 0x31E, hp - dmg, true); dv.setUint32(b + 0x320, fl & ~0x10, true); dv.setInt16(b + 0x324, -1, true);
  }
  const C = RC.clips[st.clip];
  const dx = rcS32(0x800A89C8) - rcS32(b + 0x198), dz = rcS32(0x800A89D0) - rcS32(b + 0x1A0), d = Math.hypot(dx, dz);
  let spd = 0;
  if (st.clip === 'fall') {
    const f = Math.min(st.f, C.n - 1), g = Math.min(st.f + 1, C.n - 1);
    spd = -Math.round(C.disp[g][2] - C.disp[f][2]);   // +0x866 is negative forward (a walking zombie in 0/0 reads -13)
    if (++st.f >= C.n) rcSwitch(st, d < RC_BITE_R ? 'bite' : 'crawl', d < RC_BITE_R ? RC_BITE0 : 0);
  } else if (st.clip === 'crawl') {
    spd = -RC_CRAWL;
    if (++st.f >= C.n) st.f = 0;
    if (d < RC_BITE_R) { rcSwitch(st, 'bite', RC_BITE0); spd = 0; }
  } else if (st.clip === 'bite') {
    if (st.f === C.chomp && !st.bit) { st.bit = true; m.call(0x8008566C, a, 6, 0); m.call(0x80084D44, a); RC.log.push('bite ' + b.toString(16)); }
    if (++st.f >= C.n) { st.f = RC_BITE0; st.bit = false; }
    if (d > RC_UNBITE_R) rcSwitch(st, 'crawl', 0);
  }
  if (st.from && ++st.bi >= RC_BLEND) st.from = null;
  spd = Math.max(-120, Math.min(120, spd));   // 80083164 takes len << 8 as a short
  dv.setInt16(b + 0x866, spd, true);
  if (st.clip === 'fall') m.call(0x80083164, a + 0x1C4, a + 0x87C, spd);   // straight on, along the facing
  else if (st.clip === 'crawl') m.call(0x8007FB08, a);                   // the game's steer: turn at the player, v = +0x866
  // the bite keeps the facing the crawl brought it in with and stands still: 8007FB08 at speed 0 with the player this
  // close turned it 40 a frame without end (0/0, a full spin every ~100 frames; user: "why is it rotating")
  if (st.clip === 'bite') { dv.setInt32(b + 0x87C, 0, true); dv.setInt32(b + 0x880, 0, true); dv.setInt32(b + 0x884, 0, true); }
  return false;
}

function rcHooks() {
  rcLoad();
  // the frame start: the player update (the shot test runs inside it)
  const pu = vm.hooks.get(0x80078CB4);
  vm.hooks.set(0x80078CB4, v => { try { rcFrameStart(); } catch (e) { RC.err = String(e); } return pu ? pu(v) : true; });
  const tick = (v, prev) => {
    const b = (v.r[4] >>> 0) & 0x1FFFFF, st = RC.on && RC.ready ? RC.act.get(b) : null;
    if (!st || st.clip === 'dead') return prev ? prev(v) : true;
    // m.call sets sp / ra and the argument registers for each callee: the caller's come back before either way out
    // (the skip returns to r[31]; without this it returned to the call sentinel: "unaligned lw")
    const keep = [4, 5, 6, 7, 29, 31].map(i => v.r[i]), pc = v.pc;
    const game = rcTick(v, st);
    [4, 5, 6, 7, 29, 31].forEach((i, j) => { v.r[i] = keep[j]; }); v.pc = pc; v.delay = null;
    if (game) return prev ? prev(v) : true;
    v.r[2] = 0;
  };
  const hit = (v, prev) => {
    const b = (v.r[4] >>> 0) & 0x1FFFFF;
    if (RC.on && RC.ready && !RC.act.has(b) && rcU8(b + 0x315) <= 0x0A) {
      // the shot's main part, as the record's reaction chooser 800F9474 picks it: the entry with the lowest +0x33A;
      // a leg when its part state is 7..10 (the chooser's own leg test)
      const n = rcS16(b + 0x324) + 1; let k = 0, head = false;
      for (let i = 0; i < n && i < 5; i++) {
        if (rcS16(b + 0x33A + 2 * i) < rcS16(b + 0x33A + 2 * k)) k = i;
        if (rcS16(b + 0x39A + rcU8(b + 0x326 + i) * 0x5C) === 0) head = true;
      }
      const ps = rcS16(b + 0x39A + rcU8(b + 0x326 + k) * 0x5C);
      RC.hits.push([b.toString(16), n, rcU8(b + 0x326 + k), ps, rcS16(b + 0x330 + 2 * k)]); if (RC.hits.length > 64) RC.hits.shift();   // [actor, entries, main part, its state, damage] (re2CrawlState)
      // a shin shot is a hit of 0 damage (8008E88C: the record's percent table at +0x840 by weapon * 10 + part state
      // gives the handgun 0 for states 9 / 10); the grab release 800839F0 queues a fake body hit with flag 0x1000
      if (ps >= 7 && ps <= 10 && !(rcU32(b + 0x320) & 0x1000)) { const t = (RC.leg.get(b) || 0) + 1; RC.leg.set(b, t); if (t >= RC_LEG && !head) RC.pend.add(b); }
    }
    return prev ? prev(v) : true;
  };
  const H = portHooks(a => vm.lw(a >>> 0) | 0, a => vm.lh(a >>> 0), {Z: {PORT: {'800fd180': tick, '800f92cc': hit}, setBank: zSetBank}});
  for (const [k, list] of H.at) {
    const prev = vm.hooks.get(k);
    vm.hooks.set(k, v => { const c = list.find(c => c.live()); if (!c) return prev ? prev(v) : true; return c.fn(v, prev); });
  }
}
// snapshot flag: 1 a live crawler, 2 one lying dead
function rcFlag(b) { const st = RC.on && RC.act.get(b & 0x1FFFFF); return st ? (st.clip === 'dead' ? 2 : 1) : 0; }
