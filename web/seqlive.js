// The GsSEQ player run live (8007EC74, tyrant.py Anim.tick / walk), for the records whose images change the part
// playback: 0x1C 800F9420, 0x1E 800F980C, 0x21 800F8A54 - all the 800F86E4 shape, every part +0x0D speed (signed
// byte) and +0x10 rframe = 0, so the key in hand ends on the next tick. A fixed trace (trace_clips.py, speed 0x10)
// cannot hold a freeze (0), slow motion (1, 4), fast (0x40) or reverse (-16), so these hosts read the part state from
// here; at speed 0x10 it is the trace, tick for tick (node tools/vm/seqcheck.js). Data: meta.seq (trace_clips.py
// LIVE_IDS) = the key words and, for parts 0..1, [srcii, [[start, sid] per clip]].
// The drawn pose. The baked frames are survivor.py run_clip: from FUN_80077374's spawn (ci 0, ti = the clip start,
// + 1 off the TC models: seq.firstKey), frame f = the state after f + 1 ticks at speed 0x10. pose() maps the live
// state of part 1 onto them: the key pair (ci, ti) it interpolated -> the bake's tick for that pair, plus the progress
// (tframe - rframe, /16) - a fraction between frames is blended. The commit's first pair (srcii -> start, mode / 16
// ticks) is the game's blend from the pose at the request: {blend: progress / tframe}. So the viewer no longer runs
// mode / 16 frames ahead of the game after every request (0x80: 8), and freezes, slow motion and reverse are drawn.
const SEQL = (() => {
  const s16 = v => ((v + 0x8000) & 0xFFFF) - 0x8000;
  const isCtl = (c, i) => i < 0 || i >= c.length || c[i] >= 0x80000000;
  function walk(c, i, s) {
    const step = s.speed < 0 ? -1 : 1;
    i &= 0xFFFF;
    let w = c[i];
    if (!isCtl(c, i)) return i;
    let prev = i, guard = 0;
    for (;;) {
      if (++guard > 4 * c.length || w === undefined) { s.stalled = true; return 0xFFFF; }   // a jump cycle with no key
      const cls = (w & 0xC0000000) >>> 0, sid = (w & 0x7F0000) >>> 16, nsid = (w & 0x3F800000) >>> 23;
      if (cls === 0x80000000) {
        if (sid !== 0 && s.sid !== sid) i = prev + step;
        else { if (sid || nsid) s.sid = nsid; i = w & 0xFFFF; }
      } else {                                                   // 0xC0000000
        if (nsid === 1 && (sid === 0 || s.sid === sid)) return 0xFFFF;
        i = prev + step;
      }
      i &= 0xFFFF; w = c[i]; prev = i;
      if (!isCtl(c, i)) return i;
    }
  }
  // one 8007EC74 pass over the parts; the interpolators return 1 only when tframe == 0 (survivor.py _i_*)
  function tick(c, seqs) {
    for (const s of seqs) {
      if (s.aframe === 0) continue;
      if (s.aframe !== 0xFFFF) s.aframe--;
      let back = s.speed < 0 ? -1 : 0;
      if (s.rframe === 0x7000) { back = 0; s.rframe = 0; }
      else if (s.rframe === 0x6000) { back = -1; s.rframe = 0; }
      let ended = false;
      for (;;) {
        if (s.rframe === 0 || s.tframe === 0) {
          s.traveling = 0; s.cap = 0;                            // +0x1B: the request's pose capture is done
          if (back === 0) {
            if (isCtl(c, s.ti)) { s.ti = walk(c, s.ti + 1, s); if (s.ti === 0xFFFF) { ended = true; break; } }
            s.ci = s.ti;
            s.ti = walk(c, s.ti + 1, s); if (s.ti === 0xFFFF) { ended = true; break; }
            s.tframe = s16(((c[s.ti] >>> 16) & 0xFF) * 16);
            s.rframe = s16(s.tframe - s.rframe);
          } else {                                               // reverse: step ci back one key
            if (isCtl(c, s.ci)) { s.ci = walk(c, s.ci - 1, s); if (s.ci === 0xFFFF) { ended = true; break; } }
            s.ti = s.ci;
            s.ci = walk(c, s.ci - 1, s); if (s.ci === 0xFFFF) { ended = true; break; }
            s.tframe = s16(((c[s.ti] >>> 16) & 0xFF) << 4);       // rframe is left as it is
          }
        }
        if (s.ci === s.ti) break;
        s.seg = s.ci * 0x10000 + s.ti; s.prog = s.tframe - s.rframe;   // what the interpolator drew
        if (s.tframe !== 0) {
          const v = s16(s.rframe - s.speed);
          s.rframe = v;
          if (back === 0 && v < 0) s.rframe = 0x7000;
          else if (back === -1 && v >= (s.tframe & 0xFFFF)) s.rframe = 0x6000;   // 8007EF58: signed vs unsigned
          break;
        }
        s.rframe = 0;
      }
      if (ended) s.aframe = 0;
    }
  }
  // trace_clips.py marks: bit n-1 (n = 1..4) / bit n (5..8) key[ti + n] is a control word, 0x10 rframe < 0x15,
  // 0x200 rframe <= 0, 0x400 ci == srcii. mo = seq.markOff: the readers' table (+0x88C -> +8, + 4) is ctrl from word
  // mo (1 for the Hypnos HMD models EV_190..EV_192, 0 for TC; trace_clips.py mark_off)
  function marks(c, s, mo = 0) {
    let m = 0;
    for (let n = 1; n <= 8; n++) if (isCtl(c, s.ti + n + mo)) m |= 1 << (n < 5 ? n - 1 : n);
    const rf = s16(s.rframe);
    if (rf < 0x15) m |= 0x10;
    if (rf <= 0) m |= 0x200;
    if (s.ci === s.srcii) m |= 0x400;
    return m;
  }
  // 8007FFA4's commit: ci = srcii, ti / sid = the clip's, parts 1..n + the start offset +0x862, rframe = tframe = mode
  function commit(seq, clip, mode, off) {
    return seq.parts.map(([srcii, clips], i) => {
      const [start, sid] = clips[clip] || [srcii, 0];
      return {srcii, ci: srcii, ti: (start + (i ? off : 0)) & 0xFFFF, sid, rframe: s16(mode), tframe: s16(mode),
        speed: 0x10, ii: 0xFFFF, aframe: 0xFFFF, traveling: 1, seg: -1, prog: 0};
    });
  }
  // the speed-0x10 timeline of part `p`: seg -> [tick, prog] where it is first drawn (tick 1 = after the first tick)
  function timeline(seq, clip, mode, off, p) {
    const c = seq.ctrl, ss = commit(seq, clip, mode, off), s = ss[p], map = new Map(), seen = new Set();
    for (let n = 1; n <= 2000 && s.aframe !== 0; n++) {
      const k = s.ci + ',' + s.ti + ',' + s.rframe + ',' + s.tframe + ',' + s.sid;
      if (seen.has(k)) break;
      seen.add(k);
      tick(c, [s]);
      if (s.seg >= 0 && !map.has(s.seg)) map.set(s.seg, [n, s.prog]);
    }
    return map;
  }
  // the bake's own run of part p: seg -> [tick, prog] where it is first drawn; keyf: key -> its baked frame
  function bakeline(seq, clip, p) {
    const c = seq.ctrl, [srcii, clips] = seq.parts[p], [start, sid] = clips[clip] || [0, 0];
    const s = {srcii, ci: 0, ti: (start + (seq.firstKey ? 0 : 1)) & 0xFFFF, sid, rframe: 0, tframe: 0, speed: 0x10,
      ii: 0xFFFF, aframe: 0xFFFF, traveling: 0, seg: -1, prog: 0};
    const map = new Map(), keyf = new Map(), seen = new Set();
    for (let n = 1; n <= 600 && s.aframe !== 0; n++) {
      const k = s.ci + ',' + s.ti + ',' + s.rframe + ',' + s.tframe + ',' + s.sid;
      if (seen.has(k)) break;
      seen.add(k);
      tick(c, [s]);
      if (s.seg >= 0 && !map.has(s.seg)) {
        map.set(s.seg, [n, s.prog]);
        if (!keyf.has(s.ci)) keyf.set(s.ci, n - 1 - s.prog / 16);
      }
    }
    map.keyf = keyf;
    return map;
  }
  // a host's live state: start(an, meta) at every commit, step() once per tick (clipFrames++), speed(v) = 800F86E4
  // The spawner's state (80076E78 / FUN_80077374): no commit, so ci 0, ti = the clip start + 1, rframe = tframe = 0:
  // the first tick takes the first key pair whole. VM spawnkeys.js: 10/1 0x1E part 1 0/966/0 -> f0 966/967/0 (start
  // 965); 1/3 0x1C 0/70/0 -> f0 70/71/64 (start 69, a 5-frame key) - + 1 on OBJ_1C too, whose seq.firstKey is set:
  // that flag is the bake's spawn (trace_clips.py, the TC models bake from the start), not the game's.
  function spawnState(seq, clip) {
    return seq.parts.map(([srcii, clips]) => {
      const [start, sid] = clips[clip] || [srcii, 0];
      return {srcii, ci: 0, ti: (start + 1) & 0xFFFF, sid, rframe: 0, tframe: 0,
        speed: 0x10, ii: 0xFFFF, aframe: 0xFFFF, traveling: 0, seg: -1, prog: 0};
    });
  }
  function make(meta, clip, mode, off, spawn) {
    const seq = meta.seq, P = Math.min(1, seq.parts.length - 1);
    const L = {seq, clip, ss: spawn ? spawnState(seq, clip) : commit(seq, clip, mode, off), n: 0, live: false, bake: null, f: 0, mode, off,
      step() { tick(seq.ctrl, L.ss); L.n++; },
      speed(v) {
        for (const s of L.ss) { s.speed = ((v << 24) >> 24); s.rframe = 0; }
        L.live = true;
      },
      // 8007FFA4 +0x85C 1 -> 2 (the frame after a request, no AI): every part's speed 0x10 and ii = srcii (the
      // interpolator keeps the pose there, the commit's blend source), part 0 +0x1B = 1; the commit (+0x85C == 2)
      // waits for +0x1B == 0: a key boundary of part 0 (8007EC74) or the actor drawn (8006D874). VM s10_1, 0x1E
      // revived after a speed-0 freeze: the frame after its request ticks at 0x10 (order1e.js: AI, 8007FFA4, 8007EC74).
      request() { for (const s of L.ss) { s.speed = 0x10; s.ii = s.srcii; } if (L.ss[0]) L.ss[0].cap = 1; },
      key(part) { const s = L.ss[part]; return s ? [s.ci, s.ti, marks(seq.ctrl, s, seq.markOff | 0), s.sid] : null; },
      // {blend: t} in the commit's blend pair, else {f: baked frame} (held where the pair is not in the bake)
      pose() {
        const s = L.ss[P];
        if (s.seg < 0 || s.ci === s.srcii) return {blend: s.seg < 0 || !s.tframe ? 0 : Math.min(1, s.prog / s.tframe)};
        if (!L.bake) L.bake = bakeline(seq, clip, P);
        const e = L.bake.get(s.seg), kf = s.prog >= s.tframe ? L.bake.keyf.get(s.ti) : undefined;
        // reverse (speed < 0) draws whole keys, prog == tframe = key ti: its own frame, so the loop seam pair
        // (last key -> loop start) shows the loop start, not the frame past the bake's end
        if (kf !== undefined) L.f = kf;
        else if (e) L.f = e[0] - 1 + (s.prog - e[1]) / 16;
        return {f: L.f};
      }};
    return L;
  }
  return {make, tick, walk, marks, commit, spawnState, timeline, bakeline, s16};
})();
if (typeof module !== 'undefined') module.exports = SEQL;
