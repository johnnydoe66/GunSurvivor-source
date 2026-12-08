// OTS lower body from CMU motion capture (user 2026-10-24: "I still don't like walking and strafing animation speed").
// The data used in this project was obtained from mocap.cs.cmu.edu.
// The database was created with funding from NSF EIA-0196217.
//
// mods/ots/cmu_loco.json is made by ots/mocap/tools/cmu_to_ark.py: CMU loop windows retargeted onto Ark's pelvis (3),
// thighs (7/8), shins (11/12) and feet (15/16), model space, plus the torso's bob (coordinate 1). Each clip carries
// its stride vector per loop, measured on Ark's own planted soles, so playback runs at speed / stride.
//
// Move speeds (NOT THE GAME, OTS only; otsloco_w.js): the game walks 80 a game frame (2400 a second, ~2.4 m/s at about
// a millimetre a unit: a jog), backs 60 (1800) and fpsFrame strafes at 80. No human walk, backpedal or sidestep moves
// like that (the CMU sidesteps would play 2.3-4.7 cycles a second, 3-5x their own), so OTS walks at the clips' own
// pace instead. RE4's speeds are not in re4/src: Leon moves by his motions' root speed (Mot_attr), which is data.
// Chosen (game units a game frame, a second, the clip at it against its own rate):
//   walk   35  1050  69_01  1119 a cycle -> 0.94 cycles/s (own 0.86: 1.09x)
//   strafe 27   810  143_40 1038 a cycle -> 0.78 (own 0.77: 1.01x), left = the same clip mirrored
//   back   30   900  143_39 1006 a cycle -> 0.89 (own 0.82: 1.09x)
//   run (shift) stays the game's 150 (4500): 143_01, 2613 a cycle -> 1.72 (own 1.43: 1.2x); shift strafes the run
//   turned toward where he goes (no sideways run exists)
// localStorage otsSpeed = '0' keeps the game's speeds (the clips then play 2-3x fast).
// Then the planted foot is pinned where it landed (two-bone IK on thigh / shin): what is left of a slide is only
// where the IK cannot reach.
const LOCO = {data: null, load: null, ph: 0, it: 0, idle: 1, run: 0, dw: {}, tw: {},
  feet: [{on: false, w: 0, A: null, j: -1}, {on: false, w: 0, A: null, j: -1}], stat: {}, mvSent: undefined, mvW: null};
const LOCO_MV = [35, 27, 30];                 // walk, strafe, back: game units a game frame (see above)
const LOCO_WALK = ['walk', 'right', 'back', 'left'];   // the walk directions (each clip's own travel angle: c.th)
const LOCO_SOLE = [new THREE.Vector3(-70, 75, 0), new THREE.Vector3(220, 75, 0)];   // heel, toe in the foot's frame
const LOCO_Q = [3, 7, 11, 15, 8, 12, 16], LOCO_T = [1, 3, 7, 11, 15, 8, 12, 16];
const LOCO_STEP = 0.3, LOCO_LIFT = 70;          // a step on the spot: seconds, lift (derived, not measured)

// off by default since 2026-12-06 (user: the game's own clips, ots.js OTS_MV_CLIP); localStorage otsLoco = '1' brings it back
function otsLocoOn() { try { return localStorage.getItem('otsLoco') === '1'; } catch (e) { return false; } }

function otsLocoLoad() {
  if (LOCO.load) return LOCO.load;
  LOCO.load = fetch('mods/ots/cmu_loco.json?v=1792944000').then(r => r.json()).then(d => {
    for (const c of Object.values(d.clips)) {
      c.Q = c.q.map(f => { const a = []; for (let i = 0; i < f.length; i += 4) a.push(new THREE.Quaternion(f[i], f[i + 1], f[i + 2], f[i + 3])); return a; });
      c.T = c.t.map(f => { const a = []; for (let i = 0; i < f.length; i += 3) a.push(new THREE.Vector3(f[i], f[i + 1], f[i + 2])); return a; });
      c.S = Math.hypot(c.stride[0], c.stride[1]) / c.cyc;             // per stride cycle
      c.th = Math.atan2(-c.stride[0], -c.stride[1]);                    // its own travel: 0 forward, + to the right
    }
    LOCO.data = d; return d;
  }).catch(e => { console.warn('otsloco: load failed', e); });
  return LOCO.load;
}

const _lq = LOCO_Q.map(() => new THREE.Quaternion()), _lt = LOCO_T.map(() => new THREE.Vector3());
// a clip at a fractional frame (looped) into q[7] / t[8], turned by tw about the vertical through the pelvis
function otsLocoSample(c, fr, tw, q, t) {
  const n = c.n; fr = ((fr % n) + n) % n;
  const f0 = Math.floor(fr), f1 = (f0 + 1) % n, u = fr - f0;
  for (let j = 0; j < 7; j++) q[j].copy(c.Q[f0][j]).slerp(c.Q[f1][j], u);
  for (let j = 0; j < 8; j++) t[j].copy(c.T[f0][j]).lerp(c.T[f1][j], u);
  if (Math.abs(tw) > 1e-4) {
    const r = new THREE.Quaternion().setFromAxisAngle(OTS_Y, tw), c0 = t[1].clone(); c0.y = 0;
    for (let j = 0; j < 7; j++) q[j].premultiply(r);
    for (let j = 1; j < 8; j++) t[j].sub(c0).applyQuaternion(r).add(c0);
  }
  const s0 = c.st[f0], s1 = c.st[f1];
  return [s0[0] * (1 - u) + s1[0] * u, s0[1] * (1 - u) + s1[1] * u];
}
function otsLocoFrame(c, ph) { const k = ((ph % c.cyc) + c.cyc) % c.cyc; return c.off + k * c.n / c.cyc; }
const otsWrap = a => Math.atan2(Math.sin(a), Math.cos(a));

// the lower body for this frame into Q / T (model space). vf / vr: game units a game frame (otsMotion). o: Ark's
// group (its matrix = model -> game space). Returns false while the data is not loaded or the option is off.
function otsLocoPose(dt, vf, vr, Q, T, o) {
  if (!otsLocoOn()) return false;
  const D = LOCO.data; if (!D) { otsLocoLoad(); return false; }
  const C = D.clips, sp = Math.hypot(vf, vr) * 30;                      // game units a second
  const th = Math.atan2(vr, vf);                                         // 0 forward, + to the right
  const e = 1 - Math.exp(-dt / 0.12), et = 1 - Math.exp(-dt / 0.15);
  // idle below 300 a second; walking up to 1800, running from 3000 (the walk clips blend into the run between)
  const mv = Math.min(1, Math.max(0, (sp - 300) / 300)), rn = Math.min(1, Math.max(0, (sp - 1800) / 1200));
  LOCO.idle += (1 - mv - LOCO.idle) * e; LOCO.run += (rn - LOCO.run) * e;
  // the walk directions: the two clips either side of where he goes, by angle; each turned half the rest of the way
  // (at most 35 degrees), the planted foot takes up what is left
  const dirs = LOCO_WALK.map(n => C[n]).sort((a, b) => a.th - b.th), m = dirs.length;
  let i0 = m - 1, i1 = 0;
  for (let i = 0; i < m; i++) if (dirs[i].th <= th) { i0 = i; i1 = (i + 1) % m; }
  const a0 = otsWrap(th - dirs[i0].th), a1 = otsWrap(dirs[i1].th - th), u = a0 / Math.max(1e-6, a0 + a1);
  for (const c of dirs) {
    const tgt = c === dirs[i0] ? 1 - u : c === dirs[i1] ? u : 0;
    LOCO.dw[c.slot] = (LOCO.dw[c.slot] || 0) + ((mv > 0.05 ? tgt : LOCO.dw[c.slot] || 0) - (LOCO.dw[c.slot] || 0)) * e;
    const tw = mv > 0.05 ? Math.max(-0.61, Math.min(0.61, otsWrap(th - c.th) * 0.5)) : 0;
    LOCO.tw[c.slot] = (LOCO.tw[c.slot] || 0) + (tw - (LOCO.tw[c.slot] || 0)) * et;
  }
  const run = C.run143, idle = C.idle;
  const twR = mv > 0.05 ? Math.max(-1.66, Math.min(1.66, otsWrap(th - run.th))) : 0;
  LOCO.tw.run = (LOCO.tw.run || 0) + (twR - (LOCO.tw.run || 0)) * et;
  // phase: cycles at the speed over the blended stride
  let wsum = 0, S = 0;
  for (const c of dirs) { const w = LOCO.dw[c.slot] * (1 - LOCO.run); wsum += w; S += w * c.S; }
  wsum += LOCO.run; S += LOCO.run * run.S;
  if (wsum > 1e-3 && mv > 0.01) LOCO.ph += dt * sp / (S / wsum);
  LOCO.it += dt * 30;
  // sample and blend
  const parts = [], wm = 1 - LOCO.idle;
  if (LOCO.idle > 0.01) parts.push([idle, LOCO.it, 0, LOCO.idle]);
  for (const c of dirs) { const w = wm * (1 - LOCO.run) * LOCO.dw[c.slot]; if (w > 0.01) parts.push([c, otsLocoFrame(c, LOCO.ph), LOCO.tw[c.slot], w]); }
  if (wm * LOCO.run > 0.01) parts.push([run, otsLocoFrame(run, LOCO.ph), LOCO.tw.run, wm * LOCO.run]);
  if (!parts.length) parts.push([idle, LOCO.it, 0, 1]);
  const bq = LOCO_Q.map(() => new THREE.Quaternion()), bt = LOCO_T.map(() => new THREE.Vector3()), stc = [0, 0];
  // the contacts come from the moving clips once they carry a third of the pose (the idle's two planted feet blended in
  // kept a swinging foot pinned where he stood: measured 160-400 of slide and a pop at every start and stop)
  const moving = wm > 0.3 && parts.some(p => p[0] !== idle);
  let ws = 0, wst = 0;
  for (const [c, fr, tw, w] of parts) {
    const s = otsLocoSample(c, fr, tw, _lq, _lt), u = w / (ws + w);
    for (let j = 0; j < 7; j++) if (!ws) bq[j].copy(_lq[j]); else bq[j].slerp(_lq[j], u);
    for (let j = 0; j < 8; j++) if (!ws) bt[j].copy(_lt[j]); else bt[j].lerp(_lt[j], u);
    ws += w;
    if (moving && c === idle) continue;
    stc[0] += s[0] * w; stc[1] += s[1] * w; wst += w;
  }
  stc[0] /= wst; stc[1] /= wst;
  // write: the torso's bob moves the whole upper body with it
  const d1 = bt[0].clone().sub(T[1]);
  for (const k of [1, 2, 4, 5, 6, 9, 10, 13, 14]) T[k].add(d1);
  LOCO_Q.forEach((k, j) => Q[k].copy(bq[j]));
  LOCO_T.forEach((k, j) => { if (k !== 1) T[k].copy(bt[j]); });
  // the planted foot pinned where it landed: the lower of heel / toe holds its game-space x / z
  const Mo = o.matrix, Mi = Mo.clone().invert();
  for (let f = 0; f < 2; f++) {
    const F = LOCO.feet[f], k = f ? 16 : 15, hip = f ? 8 : 7, knee = f ? 12 : 11;
    const pts = LOCO_SOLE.map(p => p.clone().applyQuaternion(Q[k]).add(T[k]));
    const j = pts[0].y >= pts[1].y ? 0 : 1, gp = pts[j].clone().applyMatrix4(Mo);
    const planted = stc[f] > 0.5;
    // after a let-go the foot locks again only once it has lifted or its old pin has eased out (a new pin at once,
    // while the old one still held most of the weight, jumped the foot by the whole 160 / 320 in one frame)
    if (!planted || F.w < 0.05) F.rel = false;
    if (typeof F.step === 'number') {         // a step on the spot: lifted from the old pin to the clip's foot
      F.step += dt;
      if (F.step >= LOCO_STEP) { F.step = null; F.w = 0; F.rel = false; F.on = false; }
    }
    const stepping = typeof F.step === 'number';
    if (!stepping) {
      if (planted && !F.on && !F.rel) { F.on = true; F.A = gp.clone(); F.j = j; }
      else if (planted && F.on && F.j !== j) {              // heel -> toe: the toe takes over where it is now
        F.A.add(pts[j].clone().sub(pts[F.j]).applyMatrix4(new THREE.Matrix4().extractRotation(Mo))); F.j = j;
      } else if (!planted) F.on = false;
      F.w += ((F.on ? 1 : 0) - F.w) * (1 - Math.exp(-dt / (F.on ? 0.03 : 0.1)));
    } else { const s = F.step / LOCO_STEP; F.w = 1 - s * s * (3 - 2 * s); }
    if (!F.A || F.w < 0.01) continue;
    const want = F.A.clone().applyMatrix4(Mi), dv = want.sub(pts[F.j]); dv.y = 0;
    // past this the foot lets go (a turn on the spot, a stop, a stretch). Standing (and stopping), it steps: lifted
    // and set down where the clip has it, one foot at a time; moving, it eases back to the clip's foot as its weight
    // runs out (the old let-go glided the planted foot 160-400 along the ground at every stop)
    const lim = LOCO.idle > 0.5 ? 160 : 320, other = LOCO.feet[1 - f];
    if (F.on && dv.length() > lim) {
      if (LOCO.idle > 0.3) { if (typeof other.step !== 'number') { F.on = false; F.step = 0; } }
      else { F.on = false; F.rel = true; }
    }
    dv.multiplyScalar(F.w);
    const lift = stepping ? Math.sin(Math.PI * F.step / LOCO_STEP) * LOCO_LIFT : 0;
    if (dv.lengthSq() < 0.25 && !lift) continue;
    dv.y = -lift;                                            // model y is down
    const fq = Q[k].clone(), pole = T[knee].clone().add(new THREE.Vector3(200, 0, 0).applyQuaternion(fq));
    otsIk2(Q, T, hip, knee, k, T[k].clone().add(dv), fq, pole);
  }
  LOCO.stat = {sp: Math.round(sp), th: Math.round(th * 180 / Math.PI), idle: +LOCO.idle.toFixed(2), run: +LOCO.run.toFixed(2),
    parts: parts.map(p => [p[0].slot, +p[3].toFixed(2), Math.round(p[2] * 180 / Math.PI)]), ph: +LOCO.ph.toFixed(2), st: stc.map(x => +x.toFixed(2)),
    lock: LOCO.feet.map(F => +F.w.toFixed(2)), mv: LOCO.mvW};
  return true;
}
otsLocoLoad();
// the move speeds to the worker while OTS is live (otsloco_w.js), null otherwise; sent again for a new worker
setInterval(() => {
  let want = null;
  try { want = typeof OTS !== 'undefined' && OTS.live && localStorage.getItem('otsSpeed') !== '0' ? (otsLocoOn() ? LOCO_MV : OTS_MV_CLIP) : null; } catch (e) {}
  const w = typeof GVM !== 'undefined' && GVM.worker, k = JSON.stringify(want);
  if (!w || (w === LOCO.mvWk && k === LOCO.mvSent)) return;
  w.postMessage({type: 'otsMv', v: want}); LOCO.mvWk = w; LOCO.mvSent = k; LOCO.mvW = want;
}, 250);
