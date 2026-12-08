// DualShock rumble, as the game drives it, on a browser gamepad (Gamepad API vibrationActuator, "dual-rumble").
//
// 800738B0(on0, on1, v0, v1) (TEST.BIN; skipped while the run type 0x80063584 is 3, the demo) calls 80013DBC(0, motor,
// value, strength) for each motor whose byte is set: motor 0 = (on0 << 16) | v0, motor 1 = (on1 << 16) | v1, written to
// the port's table 0x800643F0 (+8 for port 1), and sets pad-state bit 0x400 / 0x800. 80013DBC does nothing unless the
// pad is a DualShock (state & 0x3000) and the port's enable byte 0x80063648 is set. 80013CA4 (from the pad VSync handler
// 80013EC4, once a VBlank) counts the low half down: at 0 the motor stops (80013C20); 0xFFFF runs until replaced.
// Motor 0 is the small motor (on / off), motor 1 the large one (strength 0..255).
// Callers seen: record 0x0D's crash-in (255, 255, 0x20, 9) and its pair scene (255, 255, 0x16, 9); the stage modules'
// events (redb callers 0x800738B0). Game mode: gvmworker.js hooks 80013DBC and posts {rumble}; viewer mode: the records
// call padRumble. The worker's pad is no DualShock, so the hook stands in for one; the enable byte is still read.
const RUMBLE = {m: [{s: 0, n: 0}, {s: 0, n: 0}], timer: null, t: 0, sent: 0};
function padRumble(on0, on1, v0, v1) {                     // 800738B0 (the run-type gate is the caller's: viewer = not the demo)
  if (on0 & 0xFF) padMotor(0, on0 & 0xFF, v0 & 0xFFFF);
  if (on1 & 0xFF) padMotor(1, on1 & 0xFF, v1 & 0xFFFF);
}
function padMotor(k, s, n) {                              // 80013DBC: one motor's entry, (strength << 16) | VBlanks
  RUMBLE.m[k & 1] = {s: s & 0xFF, n: n & 0xFFFF};
  if (RUMBLE.hold) return;                                // kept for the resume (padRumbleHold)
  if (!RUMBLE.timer) { RUMBLE.t = performance.now(); RUMBLE.timer = setInterval(padRumbleTick, 1000 / 60); }
  padRumbleOut(true);
}
function padRumbleTick() {                                // 80013CA4 on the wall clock (59.94 VBlanks a second)
  const now = performance.now(); let vb = Math.floor((now - RUMBLE.t) * 0.05994); RUMBLE.t += vb / 0.05994;
  let changed = false;
  for (; vb > 0; vb--) for (const M of RUMBLE.m) {
    if (!M.s && !M.n) continue;
    if (M.n === 0xFFFF) continue;
    if (M.n === 0) { M.s = 0; changed = true; } else M.n--;
  }
  if (RUMBLE.m.every(M => !M.s)) { clearInterval(RUMBLE.timer); RUMBLE.timer = null; }
  padRumbleOut(changed);
}
// Pause (NOT THE GAME, user 2026-11-29: "When the game is paused I want the sound and rumble to pause too until resumed"):
// gvmPause (P / Pause) and gvmAudioHold (F10 / F6 / F9 menus) call padRumbleHold. Held: the VBlank countdown stops where it
// is and the pads go still; released: the motors carry on with the VBlanks they had left (a 0xFFFF motor runs again).
function padRumbleHold(on) {
  on = !!on; if (on === !!RUMBLE.hold) return; RUMBLE.hold = on;
  if (on) {
    if (RUMBLE.timer) { padRumbleTick(); clearInterval(RUMBLE.timer); RUMBLE.timer = null; }
    for (const p of (navigator.getGamepads ? navigator.getGamepads() : [])) { const act = p && p.vibrationActuator; if (act && act.reset) try { act.reset(); } catch (e) {} }
    RUMBLE.sent = 0;
  } else if (RUMBLE.m.some(M => M.s)) {
    RUMBLE.t = performance.now(); RUMBLE.timer = setInterval(padRumbleTick, 1000 / 60); padRumbleOut(true);
  }
}
function padRumbleOut(changed) {
  if (RUMBLE.hold) return;                                // paused: the pads stay still (padRumbleHold)
  const now = performance.now();
  if (!changed && now < RUMBLE.sent) return;              // the effect sent last still runs
  const [a, b] = RUMBLE.m, on = M => M.s && (M.n === 0xFFFF ? 1e9 : M.n + 1);
  const left = Math.min(...[a, b].map(on).filter(Boolean), 30);   // VBlanks until the next change, 0.5 s at most
  // F10 > Controls > vibration (kpRumble, user 2026-11-29: "Add controller vibration ON OFF toggle"): off = always stopped
  let off = false; try { off = localStorage.getItem('kpRumble') === '0'; } catch (e) {}
  const eff = {startDelay: 0, duration: !off && (a.s || b.s) ? Math.round(left / 0.05994) : 0, weakMagnitude: a.s ? 1 : 0, strongMagnitude: b.s / 255};
  RUMBLE.sent = now + eff.duration - 20;
  for (const p of (navigator.getGamepads ? navigator.getGamepads() : [])) {
    const act = p && p.vibrationActuator;
    if (!act) continue;
    try { if (eff.duration) act.playEffect('dual-rumble', eff); else if (act.reset) act.reset(); } catch (e) {}
  }
}
