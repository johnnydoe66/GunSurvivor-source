// NOT THE GAME, draw only (user 2026-12-03, 5/0: "those who appear fall and land mid air", "then they fall further down",
// "can we drop them straight to the ground"). Stage 5's tree snipers (record 0x1E variant 1) hover hidden ~1100 above the
// road while they aim; the kill (port1e.js 800FA300, state 23) shows the parts there and 800FD6D4 phase 0 plays the
// collapse clip 10 IN PLACE (the body lies down in mid-air), and only after it phase 1 drops +412 with gravity 80 a frame
// and one bounce onto the floor. On: from the kill frame the drawn root falls at once with the game's own gravity
// (y += v, v += 80 a game frame, closed form so it is smooth between game frames) onto the floor under it (floorfollow.js
// ffFloor), the clip playing while it falls; the drawn y is never above the game's (once the game's own drop catches up,
// its Y is drawn). Game code, AI and hit tests keep the game's Y. Off (checkbox sniperDrop) = exactly the game.
const SNDROP = {on: true};
function snDropApply(a, B, t) {
  if (!SNDROP.on || !a || !a.o || !B || B.v !== 1 || B.beh !== 0x1E) { if (a) a.sndrop = null; return; }
  if (B.sub !== 23) { a.sndrop = null; return; }
  const f = (GVM.B && GVM.B.frames) | 0;
  let s = a.sndrop;
  if (!s) {
    const fl = typeof ffFloor === 'function' ? ffFloor(B.x, B.z, B.y) : null;
    if (fl === null || fl <= B.y) return;                    // no floor found under it: the game's Y
    s = a.sndrop = {f0: f, y0: B.y, fl};
  }
  const k = Math.max(0, f - s.f0 - 1 + t);                  // game frames since the kill, at the drawn time
  const y = Math.min(s.fl, s.y0 + 40 * k * k + 40 * k);       // sum of 80, 160, 240 ... (the game's phase-1 fall)
  if (y > a.o.position.y) a.o.position.y = y;                 // game y grows down: never drawn above the game's own Y
}
{ const el = document.getElementById('sniperDrop');
  if (el) { try { const v = localStorage.getItem('sniperDrop'); if (v !== null) el.checked = v === '1'; } catch (e) {}
    SNDROP.on = el.checked; el.addEventListener('change', () => { SNDROP.on = el.checked; try { localStorage.setItem('sniperDrop', el.checked ? '1' : '0'); } catch (e) {} }); } }
