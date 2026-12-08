// NOT THE GAME option frzClear (user 2026-12-06, 8/124 freezer: "I need the original look too and the first image to be
// as an option"). The game fogs the freezer white in play: its depth cue (GTE far colour, fps.js psxFogTick) plus a +96
// full-screen additive grey box from the stage code (STG8 800EF9A4, fps.js fpsFillPass). On = in that room both are left
// out, so play looks like the free camera (no fog, no box). Off (default) = the game's look.
const FRZ_ROOMS = {ROOM_8_124: 1};
function frzClearOn() { const e = document.getElementById('frzClear'); return !!(e && e.checked); }
// true while the option is on and the shown room is one of FRZ_ROOMS
function frzClear() {
  if (!frzClearOn()) return false;
  const id = typeof cur !== 'undefined' && cur && cur.d && cur.d.id;
  return !!(id && FRZ_ROOMS[id]);
}
window.frzClear = frzClear;
(function () {
  const e = document.getElementById('frzClear'); if (!e) return;
  try { e.checked = localStorage.getItem('frzClear') === '1'; } catch (x) {}
  e.addEventListener('change', () => { try { localStorage.setItem('frzClear', e.checked ? '1' : '0'); } catch (x) {} });
})();
