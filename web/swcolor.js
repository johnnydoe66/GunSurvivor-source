// NOT THE GAME (option swColor, user 2026-12-01: "make red glow inactive, blue meaning activated as an option"; then
// "no need to recolor, all you have to do is swap the UV positions for red and blue glow").
// A switch panel's glow is a 4bpp tile whose CLUT row the stage module rewrites every 2 frames with 800934E8(x, y, n):
// a copy of row y + n over row y (engine.js 800F0520). The game picks n = A + 1 (rows y+1 / y+2, A toggling 0/1) until
// the switch's flag is set, then n = A + 3 (rows y+3 / y+4). The colours (models/ROOM_*.clut.json, the live VRAM):
//   2/6  (576, 496) shutter switch, flags 106 + 104: rows 497/498 blue,  499/500 red   -> swapped here
//   2/6  (576, 501) the 2/10 door switch, flag 105:  rows 502/503 red,   504/505 cyan  (already red = not used)
//   2/10 (704, 200) door panel, flag 113:            rows 201/202 blue,  203/204 red   -> swapped here
// With the option the row pair is swapped (n 1 <-> 3, 2 <-> 4): red while the switch has not been used, blue once it
// has, with the game's own shimmer phase. No texel is recoloured.
//   viewer mode: vopClut (vramops.js) takes swcSwap's n.
//   game mode:   the game's copy stays in the VM's VRAM; gvmVram (gamevm.js) samples the tile's CLUT from swcRow's row:
//                row y is matched against rows y+1..y+4 to find the game's n, and y + swcSwap(n) is read instead.
// Off = exactly the game.
const SWC = {ROOM_2_261: ['576,496'], ROOM_2_3C9: ['704,200']};
function swcOn() { const e = document.getElementById('swColor'); return !!e && e.checked; }
function swcHas(id, x, y) { const L = SWC[id]; return !!L && L.includes(x + ',' + y); }
function swcSwap(id, x, y, n) {
  if (n < 1 || n > 4 || !swcOn() || !swcHas(id, x, y)) return n;
  return n <= 2 ? n + 2 : n - 2;
}
function swcRow(id, x, y, V) {
  if (!swcOn() || !swcHas(id, x, y)) return y;
  const r = (y % 512) * 1024;
  for (let n = 1; n <= 4; n++) {
    const s = ((y + n) % 512) * 1024;
    let eq = true;
    for (let k = 0; k < 16; k++) if (V[r + (x + k) % 1024] !== V[s + (x + k) % 1024]) { eq = false; break; }
    if (eq) return (y + swcSwap(id, x, y, n)) % 512;
  }
  return y;
}
{
  const e = document.getElementById('swColor');
  if (e) { try { const v = localStorage.getItem('swColor'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('swColor', e.checked ? '1' : '0'); } catch (x) {} }); }
}
