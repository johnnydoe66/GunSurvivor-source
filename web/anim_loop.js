// Clean loops: cross-fade the wrap when, and only when, the wrap is actually a jump.
//
// Measured first, over the looping clips of OBJ_00 / OBJ_0D / OBJ_10 / EV_011: in the game's own
// loop (back to the clip's `loop from N`) there is NO discontinuity to remove - 0 of 78 clips
// move the root at the wrap, and 1 of 84 changes pose by more than twice its own mean per-frame
// step. The snap is in the viewer's "loop whole clip" mode, which restarts at frame 0: the
// frames before the loop point are an intro that walks the root 45-116 units forward, and all of
// it unwinds in one tick.
//
// So this is playback, not a data fix, and it is gated on a measurement rather than applied to
// everything: a wrap whose pose difference is under 1.5x the clip's own mean per-frame change is
// already continuous and is left exactly as the game plays it. A wrap bigger than that is spread
// over a few ticks - enough to read as motion instead of a cut - by slerping each coord's
// rotation and lerping its translation. No frame is altered or skipped: the slider still scrubs
// every baked frame, and the inserted ticks only exist while the clip is playing.

const LOOP_MIN = 1.5;          // wrap jump, in units of the clip's mean per-frame change
const LOOP_MAX_TICKS = 6;

let loopB = null;              // {a, b, i, n} - blending from frame a to frame b

function loopStride() {
  const W = clipData && clipData.W;
  return W && clipData.n ? W.length / clipData.n : 0;
}

// mean per-frame change and the size of a given wrap, in the same units
function loopMeasure(a, b) {
  const W = clipData.W, n = clipData.n, s = loopStride();
  if (!W || !s || n < 3) return null;
  if (clipData.mstep === undefined) {
    let acc = 0;
    for (let f = 1; f < n; f++) for (let i = 0; i < s; i++) acc += Math.abs(W[f * s + i] - W[(f - 1) * s + i]);
    clipData.mstep = acc / ((n - 1) * s);
  }
  if (!(clipData.mstep > 0)) return null;
  let d = 0;
  for (let i = 0; i < s; i++) d += Math.abs(W[a * s + i] - W[b * s + i]);
  return {jump: d / s, mean: clipData.mstep};
}

// called when playback is about to step somewhere other than the next frame
function loopArm(a, b) {
  loopB = null;
  if (!playing || a === b || !clipData || !clipData.W) return;
  const m = loopMeasure(a, b);
  if (!m || m.jump < LOOP_MIN * m.mean) return;              // already continuous: leave it alone
  const k = Math.max(2, Math.min(LOOP_MAX_TICKS, Math.round(m.jump / m.mean)));
  loopB = {a: a, b: b, i: 0, n: k};
}

// One tick of the fade; true while it owns the tick, so playback does not advance the frame. The
// last tick lands ON the target frame and clears the blend, which is also what stops the caller
// from arming the same wrap again and looping forever between a and b.
function loopTick() {
  if (!loopB) return false;
  loopB.i++;
  if (loopB.i >= loopB.n) { frame = loopB.b; loopB = null; showFrame(); return true; }
  showFrame();
  return true;
}

function loopActive() { return !!loopB; }

// swap the pose for the blended one. mats rows are the 12-float [3x3 | translation] matrices the
// show functions hand to pose(); this is called after smoothFrame so the fix map still applies.
function loopBlendMats(mats) {
  if (!loopB || !clipData || !clipData.W) return mats;
  const W = clipData.W, s = loopStride(), u = loopB.i / loopB.n;
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), M = new THREE.Matrix4();
  for (let i = 0; i < mats.length; i++) {
    const oa = loopB.a * s + i * 12, ob = loopB.b * s + i * 12;
    if (ob + 11 >= W.length || oa + 11 >= W.length) continue;
    const A = mats[i];                                       // frame a, smoothing already applied
    M.set(A[0], A[1], A[2], 0, A[3], A[4], A[5], 0, A[6], A[7], A[8], 0, 0, 0, 0, 1);
    qa.setFromRotationMatrix(M);
    M.set(W[ob], W[ob+1], W[ob+2], 0, W[ob+3], W[ob+4], W[ob+5], 0, W[ob+6], W[ob+7], W[ob+8], 0, 0, 0, 0, 1);
    qb.setFromRotationMatrix(M);
    const e = new THREE.Matrix4().makeRotationFromQuaternion(qa.slerp(qb, u)).elements;  // column-major
    mats[i] = new Float32Array([e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10],
                                A[9]  + (W[ob + 9]  - A[9])  * u,
                                A[10] + (W[ob + 10] - A[10]) * u,
                                A[11] + (W[ob + 11] - A[11]) * u]);
  }
  return mats;
}

// while blending, the frame on screen is between two baked frames, so say so instead of showing
// a frame number the pose does not match
function loopLabel() { return loopB ? ` (blending ${loopB.a} -> ${loopB.b})` : ''; }
