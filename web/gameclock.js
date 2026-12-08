// Viewer mode's game clock (user, 2026-10-04: "Zombies in the viewer mode move much faster than in the game mode. I
// want you to match them to the game mode."). Every viewer-mode game tick - the zombie AI and the other enemy records,
// the pose loop, effects, items, the player - runs from this one clock, in the order the scripts register (the old
// separate 30 Hz intervals fired in that same order), at the room's game-mode frame rate.
// Game mode runs the retail loop on the VM: a frame takes 2 VBlanks (30 fps) or 3 (20) depending on the room's load,
// so the fixed 30 Hz the viewer used ran its actors up to 1.5x faster than the same room in game mode.
// Rate, per room model: what game mode measured there in this browser (gamevm.js gvmPaceNote, localStorage gvmPace),
// else GCLK_PACE (measured in the pane at 100%, 15 s per room, player idle at the entrance), else GCLK_DEFAULT.
// (60 / the mean VBlanks a frame over steps of 1-4; 12/3 and 12/4 at their 125% room clock, gvmworker.js CLOCK.room)
const GCLK_PACE = {
  ROOM_7_000: 29.9, ROOM_0_0A4: 29.2, ROOM_9_09C: 29.6, ROOM_8_000: 19.93, ROOM_3_2E1: 29.66, ROOM_4_10A: 29.01,
  ROOM_11_0A5: 22.92, ROOM_A_06A: 27.27, ROOM_3_0AF: 24.13, ROOM_C_0AD: 23.27, ROOM_C_10D: 29.15, ROOM_C_160: 29.1,
};
const GCLK_DEFAULT = 30;
const GCLK = {hold: false, hz: GCLK_DEFAULT, fns: [], next: 0, model: undefined, src: 'default', ticks: 0, wait: [], fc: 0, stage: undefined};
// GCLK.fc is the game's frame counter 0x800635A0 (gp + 0xF4): the main loop adds 1 after every pass (800110A8, scenes
// included) and 8006D304 zeroes it at a stage start, so a tick's logic reads the passes finished since then (VM 10/0
// arrival: 0 on the first AI frame, 539 on the 540th). 80011558 multiplies rand() by it (events.js gameRand) and the
// records gate steps and sounds on its low bits (w.FrameCounter). A room load in another stage counts as the start.
// (From the demo fork, sync 2026-10-11.)
function gclkStep() {
  GCLK.ticks++;
  for (const f of GCLK.fns) { try { f(); } catch (e) { if (!f._err) { f._err = true; console.error(e); } } }
  GCLK.fc = (GCLK.fc + 1) | 0;
}
function gclkStage(stage) { if (stage !== GCLK.stage) { GCLK.stage = stage; GCLK.fc = 0; } }
function gameEvery(fn) { GCLK.fns.push(fn); }
// resolves once tick n has run (at once if it already has): events.js evCutscene steps one scene frame per tick
function gclkUntil(n) { return n <= GCLK.ticks ? Promise.resolve() : new Promise(res => GCLK.wait.push([n, res])); }
// Game mode (gamevm.js) runs the game's own enemy records on the VM, and the page draws what they produce. The viewer's
// record ports (rec*.js) used to keep ticking on the bound actors: their positions were overwritten each render, but
// what they drew on their own (the Licker's tongue, the Tyrant's legs), their sounds and their pose views leaked into
// the game's picture (items 25/26: the tongue in the wrong place and time and after death, the legs standing still).
function gameDrives() { return typeof GVM !== 'undefined' && GVM.on; }
function gclkHz() {
  const id = typeof cur !== 'undefined' && cur && cur.d ? cur.d.id : null;
  if (id !== GCLK.model) {
    GCLK.model = id;
    let v = 0, src = 'default';
    try { const m = JSON.parse(localStorage.getItem('gvmPace') || '{}'); if (m[id] > 0) { v = m[id]; src = 'game mode'; } } catch (e) {}
    if (!v && GCLK_PACE[id]) { v = GCLK_PACE[id]; src = 'table'; }
    GCLK.hz = Math.max(10, Math.min(30, v || GCLK_DEFAULT)); GCLK.src = src;
  }
  return GCLK.hz;
}
// GCLK.hold: the clock stops (no AI, no clip steps, no scene frames) while the cutscene editor (cutedit.js) holds a
// frame, so its seek is the only thing posing the room; released, the clock restarts from the release.
(function gclkPump() {
  if (GCLK.hold) { GCLK.next = 0; setTimeout(gclkPump, 30); return; }
  const now = performance.now(), dt = 1000 / gclkHz();
  if (!GCLK.next || now - GCLK.next > 250) GCLK.next = now;        // the first tick, or after a stall (a hidden tab): restart
  for (let n = 0; now >= GCLK.next && n < 8; n++) {
    GCLK.next += dt; gclkStep();
  }
  if (GCLK.wait.length) { const due = GCLK.wait.filter(w => w[0] <= GCLK.ticks); GCLK.wait = GCLK.wait.filter(w => w[0] > GCLK.ticks); for (const w of due) w[1](); }
  setTimeout(gclkPump, Math.max(1, GCLK.next - performance.now()));
})();
