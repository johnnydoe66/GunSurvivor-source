// NOT THE GAME: the drawing mode of game triangles, set by hand (user 2026-12-06: "can I have a tool to change drawing mode
// for selected faces manually?"). The face-marking tool (polypick.js) picks the faces and a draw mode, "apply to game
// faces" saves it here: mods/facemode/index.json = {ROOM: {tri: code}}, tri = file corner / 3 (polypick's numbering),
// code = polypick DRAW: 1 solid (opaque, drawn by depth over everything and never dropped by the room-OT stencil, in game
// mode too: an ot 0 ceiling that must hide the ot 2 parts behind it), 2 decal (depth-tested on its own surface), 4 half,
// 3 additive, 5 subtract, 6 add 25% (the game's four semi-transparency modes). Applied when the room loads
// (catalog_view.js loadCat -> fmApply) through the corner flags the room builder already reads: c[14] bit 2 + bits 4-5
// (blending), c.sd (solid), c.dz (depth class). Saved by serve.py PUT /facemode/index.json (this machine only).
const FM = {map: {}, ready: null};
FM.ready = fetch('mods/facemode/index.json?v=' + Date.now(), {cache: 'no-store'})
  .then(r => r.ok ? r.json() : {}).then(j => { FM.map = j && typeof j === 'object' ? j : {}; }, () => { FM.map = {}; });
const FM_ABR = {4: 0, 3: 1, 5: 2, 6: 3};   // draw code -> the game's semi-transparency mode
// Baked colour steps between faces that belong together (NOT THE GAME; corner colour + add, clamped to 255).
// 10/2D2 (user 2026-12-06, tris 330-333 tile 21: "fix these two tiles being darker and separate, they are a part of the
// ceiling"): those four are section STG10_2D2_1 (ot 2), the rest of the cabin ceiling STG10_2D2_2 (ot 0); at the two
// corners they share with tri 884 (x 9100 / 10600, z -18000) theirs read 22 / 99, the ceiling's 43 / 120: +21 on every
// channel at both, so +21 on all their corners.
const FM_RGB = {ROOM_10_2D2: [{tris: [330, 331, 332, 333], add: 21}]};
function fmApply(id, C) {
  const RG = FM_RGB[id];
  if (RG) for (let i = 0; i + 2 < C.length; i += 3) {
    const c = C[i]; if (c.fi === undefined || c.rf) continue;
    const t = Math.floor(c.fi / 3), e = RG.find(x => x.tris.includes(t)); if (!e) continue;
    for (let k = 0; k < 3; k++) for (let j = 11; j < 14; j++) C[i + k][j] = Math.min(255, C[i + k][j] + e.add);
  }
  const R = FM.map[id]; if (!R) return 0;
  let n = 0;
  for (let i = 0; i + 2 < C.length; i += 3) {
    const c = C[i]; if (c.fi === undefined || c.rf) continue;
    const m = R[Math.floor(c.fi / 3)]; if (!m) continue;
    for (let k = 0; k < 3; k++) {
      const q = C[i + k];
      if (m === 1) { q[14] &= ~0x34; q.sd = true; }                                  // opaque + solid
      else if (m === 2) { q.dz = 1; }                                                 // decal: depth-tested, own blending
      else if (m in FM_ABR) { q[14] = (q[14] & ~0x30) | 4 | (FM_ABR[m] << 4); }      // semi-transparent, that mode
    }
    n++;
  }
  return n;
}
// set (code) or clear (0) the mode of these triangles in this room, save, and rebuild the room outside game mode
async function fmSet(id, tris, code) {
  const R = FM.map[id] || (FM.map[id] = {});
  for (const t of tris) { if (code) R[t] = code; else delete R[t]; }
  if (!Object.keys(R).length) delete FM.map[id];
  const sorted = {}; for (const k of Object.keys(FM.map).sort()) sorted[k] = FM.map[k];
  const r = await fetch('/facemode/index.json', {method: 'PUT', body: JSON.stringify(sorted, null, 1)});
  if (!r.ok) return `save failed (${r.status})`;
  const live = typeof GVM !== 'undefined' && GVM.on;
  if (!live && typeof loadCat === 'function' && typeof cur !== 'undefined' && cur && cur.d && cur.d.id === id) await loadCat(id);
  return `${code ? 'set' : 'cleared'} ${tris.length} faces` + (live ? ' (game mode: shows when the room loads again)' : '');
}
