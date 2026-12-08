// Sub-state machine panel. Data: models/<id>.states.json, written by re-tools/clip_models.py.
//
// A record's sub-state (+0x318) picks a handler; the handler names the clip it plays and the
// sub-state(s) it hands on to (+0x31A, committed by 8007FF80). "run" follows that graph: when a
// clip reaches its end the viewer moves to the state the handler points at, so the model plays
// the game's own sequence instead of one clip on repeat. States with no clip of their own keep
// whatever is playing - that is the engine's own `keep the current clip` idiom, not a gap.
let stData = null, stCur = null, stRunning = false;

function stRender() {
  const box = $('states'), sum = $('statesSum');
  box.innerHTML = '';
  if (!stData) { sum.textContent = 'states'; $('statesBox').style.display = 'none'; return; }
  const bx = $('statesBox');
  bx.style.display = '';
  if (!bx.dataset.wired) {          // remember open/closed the way the events list does
    bx.dataset.wired = '1';
    try { bx.open = localStorage.getItem('reTyrantStatesOpen') !== '0'; } catch (err) { bx.open = true; }
    bx.ontoggle = () => { try { localStorage.setItem('reTyrantStatesOpen', bx.open ? '1' : '0'); } catch (err) {} };
  }
  const ent = Object.entries(stData.states).filter(([k]) => k !== 'loose');
  sum.textContent = `states (${ent.length}) · record 0x${stData.record.toString(16).toUpperCase()}`;
  for (const [k, s] of ent) {
    const b = document.createElement('button');
    // direct = the clip is set inside the handler; via = set in a helper the handler calls, so
    // it may belong to any of the handlers that reach that helper. Shown apart, never merged.
    const via = s.clips_via || [];
    const clips = s.clips.length ? 'clip ' + s.clips.join(',')
                : via.length ? 'via ' + via.join(',') : '(keeps current)';
    // next_via: the state write lives in a helper the handler calls, so it is a maybe in the
    // same sense clips_via is. Dashed arrow, and used only when the handler names no successor
    // of its own.
    const nvia = s.next_via || [];
    const nx = s.next.length ? '  → ' + s.next.join(',')
             : nvia.length ? '  ⇢ ' + nvia.join(',') : '  · end';
    // movement speed: vec_from_rot(yaw, actor+0x87C, m) per frame in game units, negative
    // forward. Shown as a positive "spd" because the sign is the engine's axis convention, not
    // a direction the viewer can mean anything by until the axes are measured.
    const sp = (s.speed && s.speed.length) ? s.speed : (s.speed_via || []);
    const sptxt = sp.length ? '  spd ' + sp.map(v => Math.abs(v)).join('/') : '';
    // turn rate in 4096-per-turn units per tick, where the record turns incrementally rather
    // than snapping to a computed heading. Displayed only - the viewer does not rotate the
    // model, because most states have no measured rate and spinning them on a guess would be
    // inventing behaviour.
    const tn = (s.turn && s.turn.length) ? s.turn : (s.turn_via || []);
    const tntxt = tn.length ? '  turn ' + tn.join('/') : '';
    // damage the state's handler queues, via FUN_8008566C. The call site names a stat id, not
    // an amount; the amount is the record's own stat table at actor+0x840, already resolved.
    const at = (s.atk && s.atk.length) ? s.atk : (s.atk_via || []);
    const attxt = at.length ? '  dmg ' + at.join('/') : '';
    b.textContent = `${String(k).padStart(2)}  ${clips}${nx}${sptxt}${tntxt}${attxt}`;
    b.title = (s.fn || '?') + (s.handler ? '  @' + s.handler : '');
    if (String(k) === String(stCur)) b.style.background = '#4a7fd0';
    b.onclick = () => stGo(k);
    box.appendChild(b);
  }
  const loose = stData.states.loose;
  if (loose) {
    const d = document.createElement('div');
    d.style.cssText = 'opacity:.6;font-size:10px;padding:2px 0';
    d.textContent = 'helpers (no sub-state): clip ' + loose.clips.join(',');
    box.appendChild(d);
  }
}

// play a state: select the first clip it names, or leave the current one alone
function stGo(k) {
  if (!stData) return;
  const s = stData.states[k];
  if (!s) return;
  stCur = k;
  const pick = s.clips.length ? s.clips : (s.clips_via || []);
  if (pick.length) {
    const want = pick[0];
    const i = cur.d.clips.findIndex(c => c.clip === want);
    if (i >= 0) { $('clip').value = i; catSelectClip(); }
  }
  playing = true; $('play').textContent = 'pause';
  stRender();
}

// the state graph is a graph, not a line: when a handler names several successors the game picks
// by conditions the viewer does not have (distance, hit flags), so pick at random and say so
function stAdvance() {
  const s = stData && stData.states[stCur];
  // a handler with no successor is not a dead end in the game - the next sub-state is written by
  // the damage path or the script, which the viewer does not run. Hold the clip rather than
  // switching the machine off, and mark the state "end" in the list.
  const nx = s && (s.next.length ? s.next : (s.next_via || []));
  if (!nx || !nx.length) return;
  stGo(String(nx[Math.floor(Math.random() * nx.length)]));
}

// Locomotion. vec_from_rot builds (0, 0, m) and rotates it by the actor's rotation, so the actor
// moves along its own Z at |m| game units per tick, forward being negative - the same convention
// the room walkaround already uses (its player spawns at yaw + 0x800 and steps +(sin, cos)).
// `root` is scaled (1, -1, -1), so game -Z is world +Z: the model would advance toward world +Z.
// Rather than send it out of frame, hold it still and move the ground the other way, wrapped on
// the grid cell so it loops.
//
// ST_TICKS = 60, measured: main() runs one iteration per vblank (VSync(DAT_800635AC), and that
// global is only ever assigned 0), and the task scheduler's sleep - FUN_80013880(n), which sets
// the slot's frame counter and yields - is called with n = 1 at every one of its 15 call sites
// across the exe and TEST.BIN. A counter of 1 decrements to 0 and runs on the next loop, so every
// task, including the one driving the actors, runs every frame. There is no divisor.
const ST_TICKS = 60;          // actor ticks per second - measured, see above
let stWalkOff = 0, stWalkT = 0;
function stTreadmill(now) {
  const on = $('stWalk') && $('stWalk').checked;
  const dt = stWalkT ? Math.min((now - stWalkT) / 1000, 0.1) : 0;
  stWalkT = now;
  if (!on || !stData) { if (grid.position.z) grid.position.z = 0; return; }
  const s = stData.states[stCur];
  const sp = s && ((s.speed && s.speed.length ? s.speed : (s.speed_via || []))[0] || 0);
  if (!sp) return;
  stWalkOff += Math.abs(sp) * ST_TICKS * dt;
  const cell = 200 * grid.scale.x;
  grid.position.z = -(stWalkOff % cell);
}

const _stNextFrame = nextFrame;
nextFrame = function () {
  stTreadmill(performance.now());
  const before = frame, r = _stNextFrame();
  if (stRunning && stData && r <= before) { stAdvance(); return frame; }   // the clip ended
  return r;
};

let stGen = 0;
async function stLoad(id) {
  const gen = ++stGen;
  stData = null; stCur = null; stRunning = false;
  const rb = $('stRun'); if (rb) rb.checked = false;
  try {
    const r = await fetch(`models/${id}.states.json`, {cache: 'no-store'});
    if (r.ok) stData = await r.json();
  } catch (e) { /* not an enemy model */ }
  if (gen !== stGen) return;
  if (stData) {
    const first = Object.keys(stData.states).find(k => k !== 'loose');
    stCur = first === undefined ? null : first;
  }
  stRender();
}

const _stLoadCat = loadCat;
loadCat = async function (id) { if (await _stLoadCat(id) === false) return false; await stLoad(id); };
// a built-in model (viewer.js loadModel) has no states file: the last catalog model's list goes, as its stLoad would clear it
if (typeof modelLeaveRoom !== 'undefined') modelLeaveRoom.push(() => {
  stGen++; stData = null; stCur = null; stRunning = false;
  const rb = $('stRun'); if (rb) rb.checked = false;
  stRender();
});

setTimeout(() => {
  const rb = $('stRun');
  if (rb) rb.onchange = () => { stRunning = rb.checked; if (stRunning) stGo(stCur); };
}, 0);
