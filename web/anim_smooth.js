// Optional: smooth the game's own Euler-interpolation pops (checkbox "smooth Euler pops", off by default).
//
// The GsSEQ interpolators (0x03000011 and friends, survivor.py _lerp) lerp the raw angle values of two keys
// component by component. When the two keys encode nearly the same orientation through a different Euler
// branch - EV_077 clip 7, coord 13: keys (-3449, 1254, 3188) and (-1328, 773, 1033) are 4.5 deg apart, and
// their raw midpoint (-2389, 1013, 2110) is 20.3 deg from one and 22.2 deg from the other - the frame between
// them flicks out and back. That is what the PS1 does too, so it is off by default; 130 of the 148186 baked
// frames (0.088%) are affected, mostly the OBJ_* creatures.
//
// With the option on, only those frames are touched. A frame is a pop when its rotation in and out are both
// over 5 deg and over 3x that coord's own median frame-to-frame rotation, while the two frames around it are
// within 35% of that - the pose leaves and comes straight back - AND no neighbouring frame of the same coord
// qualifies: a coord that flicks every other frame is a real two-key oscillation (EV_011 clip 4 coord 14
// ping-pongs 11 deg per frame) and is left alone. That leaves 242 frames of 148186 (0.163%). Such a frame's
// rotation is replaced by the slerp half way between its neighbours, which are the two exact keys;
// translation, and every other frame, is untouched.
const SMOOTH_SPIKE = 3, SMOOTH_RETURN = 0.35, SMOOTH_MIN_DEG = 5;

function smoothOn() { const c = $('smooth'); return c && c.checked; }

function smoothQuat(W, f, nc, i) {
  const o = (f * nc + i) * 12, m = new THREE.Matrix4().set(
    W[o], W[o + 1], W[o + 2], 0, W[o + 3], W[o + 4], W[o + 5], 0, W[o + 6], W[o + 7], W[o + 8], 0, 0, 0, 0, 1);
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

// frame,coord -> fixed 12-float matrix; built once per clip, null when there is nothing to fix
function smoothMap() {
  if (clipData.fix !== undefined) return clipData.fix;
  const W = clipData.W, n = clipData.n;
  if (!W || n < 4) return (clipData.fix = null);
  const nc = W.length / (n * 12);
  if (!Number.isInteger(nc)) return (clipData.fix = null);
  const fix = new Map();
  for (let i = 0; i < nc; i++) {
    const q = [];
    for (let f = 0; f < n; f++) q.push(smoothQuat(W, f, nc, i));
    const d = [];
    for (let f = 1; f < n; f++) d.push(q[f - 1].angleTo(q[f]));
    const sorted = d.slice().sort((a, b) => a - b);
    const med = Math.max(sorted[sorted.length >> 1], 0.2 * Math.PI / 180);
    const floor = SMOOTH_MIN_DEG * Math.PI / 180, cand = [];
    for (let f = 1; f < n - 1; f++) {
      if (d[f - 1] <= SMOOTH_SPIKE * med || d[f] <= SMOOTH_SPIKE * med) continue;
      if (Math.min(d[f - 1], d[f]) < floor) continue;
      if (q[f - 1].angleTo(q[f + 1]) >= SMOOTH_RETURN * Math.min(d[f - 1], d[f])) continue;
      cand.push(f);
    }
    for (const f of cand) {
      if (cand.some(g => g !== f && Math.abs(g - f) <= 2)) continue;      // a repeating oscillation: real
      const s = q[f - 1].clone().slerp(q[f + 1], 0.5);
      const e = new THREE.Matrix4().makeRotationFromQuaternion(s).elements;   // column-major
      const o = (f * nc + i) * 12;
      fix.set(f + ':' + i, new Float32Array([e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10],
                                             W[o + 9], W[o + 10], W[o + 11]]));
    }
  }
  return (clipData.fix = fix.size ? fix : null);
}

// swap in the smoothed matrices for this frame; mats entries are the per-coord 12-float rows
function smoothFrame(mats, f) {
  if (!smoothOn()) return mats;
  const fix = smoothMap();
  if (!fix) return mats;
  for (let i = 0; i < mats.length; i++) {
    const g = fix.get(f + ':' + i);
    if (g) mats[i] = g;
  }
  return mats;
}

// toggling rebuilds the map for the current clip and redraws the frame on screen
addEventListener('DOMContentLoaded', () => {
  const c = $('smooth');
  if (!c) return;
  c.onchange = () => {
    if (clipData) clipData.fix = undefined;
    if (cur) (cur.kind === 'cat' ? catShowFrame : showFrame)();
  };
});
