// NOT THE GAME (user 2026-11-01: "take glass surfaces (windows, glass panels) and add slightly visible baked cubemap
// reflections based on the rooms they are in"; then "slightly visible, not shiny"; then "looks like shit, can we have
// better cheap reflections?" -> planar reflections are the default, the cube maps stay as the alternative mode).
// Which faces: GLASS_LIST (glass_list.js, from tools/glass/glass_list.py): per room the semi-transparent textured faces
// that are glass, keyed by abr + the tile's VRAM identity (page, bpp, CLUT). Only their STP texels reflect (the texels
// the game blends: the panes, never the opaque frames), exactly the texels the room's blended twin draws.
// Mode "planar" (default, glrPlanar* below): the glass faces are grouped into planes (normal + offset, coplanar panes
// merged); each frame the (at most GLR.pMax) planes in view, facing the camera and covering >= 1% of the screen
// (largest first) get the whole scene (room + actors) rendered mirrored about them at half resolution
// (Reflector-style: mirrored camera, oblique near plane at the glass), and the glass samples that picture.
// Mode "cube" (the old one): one cube map per room, box-projected; from models/glass/<ROOM>.cube.png when baked
// (dev/glass_bake.js + tools/glass/store_cubes.py), else baked in the page (fallback).
// Shade: a blended pass over the game's own glass, alpha = reflectivity = strength head-on rising by Schlick (power 5)
// at grazing, capped; the planar picture is tinted and darkened by the glass texel so it reads as glass, not a mirror.
// No specular, no glints.
// Options: checkbox #glassRefl (default on, localStorage 'glassRefl'), range #glassReflAmt 0-100 (default 30,
// localStorage 'glassReflAmt3'), select #glassReflMode planar|cube (localStorage 'glassReflMode'); F10 "Lighting and
// effects" rows "glass reflections", "glass reflection strength", "glass reflection kind".
const GLR = {k0: 0.15, k1: 0.10, kMax: 0.25, dk: 0.15, lod: 0.0, size: 256, cache: new Map(), max: 6, stats: {}, pending: 0, debug: 0,
             corner: 1, mode: 'planar', pK1: 0.20, pMaxA: 0.55, pMax: 4, pMinArea: 0, pScale: 0.5, pClip: 1, pMergeD: 2, pMergeDeg: 1, planes: [], slots: [], pstat: {}};
const glrOn = () => { const e = document.getElementById('glassRefl'); return e ? e.checked : true; };
{ const e = document.getElementById('glassRefl');
  if (e) { try { const v = localStorage.getItem('glassRefl'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('glassRefl', e.checked ? '1' : '0'); } catch (x) {} glrSetup(); }); } }
{ const e = document.getElementById('glassReflAmt');
  const set = () => { GLR.k0 = Math.max(0, Math.min(100, +e.value || 0)) / 100; if (GLR.uK) GLR.uK.value.set(GLR.k0, GLR.k1, GLR.lod);
                      glrDkUpdate(); };
  if (e) { try { const v = localStorage.getItem('glassReflAmt3'); if (v !== null) e.value = v; } catch (x) {} set();
    e.addEventListener('input', set);
    e.addEventListener('change', () => { set(); try { localStorage.setItem('glassReflAmt3', e.value); } catch (x) {} }); } }
// quality (user 2026-11-01: "keep it as is, include lower optimized settings"): high = half resolution, 2 panes
// (default); medium = 0.35 resolution, 2 panes; low = 0.35 resolution, 1 pane. localStorage 'glassReflQ'.
// 2026-12-02 (user, C/1C2: "Reflections turn on and off. When I look at them at a certain distance or at a certain
// angle"): the room has 4 glass planes and only 2 were drawn, picked by screen size, so walking down the hall the wall's
// reflection swapped out for the angled strip's; and planes under pMinArea 0.01 of the screen (the far pane pair) were
// never drawn until close. Now up to 4 planes (slots 0-3), pMinArea 0: a small plane's pass is cheap (scissor rect).
const GLR_Q = {high: [0.5, 4], medium: [0.35, 4], low: [0.35, 2]};
{ const e = document.getElementById('glassReflQ');
  const set = () => { const v = GLR_Q[e.value] || GLR_Q.high; GLR.pScale = v[0]; GLR.pMax = v[1]; };
  if (e) { try { const v = localStorage.getItem('glassReflQ'); if (v && GLR_Q[v]) e.value = v; } catch (x) {} set();
    e.addEventListener('change', () => { set(); try { localStorage.setItem('glassReflQ', e.value); } catch (x) {} }); } }
{ const e = document.getElementById('glassReflMode');
  if (e) { try { const v = localStorage.getItem('glassReflMode'); if (v === 'planar' || v === 'cube') e.value = v; } catch (x) {}
    GLR.mode = e.value;
    e.addEventListener('change', () => { GLR.mode = e.value; try { localStorage.setItem('glassReflMode', e.value); } catch (x) {} glrSetup(); }); } }

// per corner: 1 = a glass face of this room
function glrKeys(d) {
  const L = (typeof GLASS_LIST !== 'undefined' && GLASS_LIST[d.id]) || [], PT = GLASS_PAINT[d.id] || []; if (!L.length && !PT.length) return null;
  const T = d.atlas && d.atlas.tiles; if (!T) return null;
  // a tile index matches when its VRAM identity is listed for some abr; the abr is checked per face below
  const byTile = {}, R = glrRoomData(d.id), hole = {}, paint = {};
  T.forEach((t, i) => { for (const k of L) if (k[1] === t.page && k[2] === t.bpp && k[3] === t.cx && k[4] === t.cy) (byTile[i] = byTile[i] || new Set()).add(k[0]);
                        const s = (R.hole || []).findIndex(h => h[0] === t.cx && h[1] === t.cy); if (byTile[i] && s >= 0 && s < 4) hole[i] = s;
                        for (const p of PT) if (p.page === t.page && p.bpp === t.bpp && p.cx === t.cx && p.cy === t.cy) paint[i] = Object.assign({e: PT.indexOf(p)}, p); });
  byTile.hole = hole; byTile.paint = paint; byTile.anyPaint = Object.keys(paint).length > 0;
  return byTile;
}
// the room's GLASS_ROOM entry (glass_list.js; hole = broken-pane texels per CLUT, dark = extra darkening); GLR.noRoom = 1
// ignores it (the behaviour before 2026-11-02, for A/B checks)
const glrRoomData = id => (!GLR.noRoom && typeof GLASS_ROOM !== 'undefined' && GLASS_ROOM[id]) || {};
// per corner: 0 = not glass, 1 = glass, 2 + s = glass whose tile's CLUT has broken-pane texel s (GLR.uHole[s])
// cover: rectangles (walltop.js WT.glassCover, game units) where a copy drawn over the room hides the room's own window
// faces; those faces get no glass (their reflection would never show and would take one of the GLR.pMax mirror planes)
const glrCovered = (F, cover) => cover && cover.some(R => F.every(q => { const u = q[R.ax === 0 ? 2 : 0];
  return Math.abs(q[R.ax] - R.v) < 2 && u >= Math.min(...R.u) - 2 && u <= Math.max(...R.u) + 2 && q[1] >= Math.min(...R.y) - 2 && q[1] <= Math.max(...R.y) + 2; }));
function glrMask(cs, byTile, opaque, cover) {
  const n = cs.length, a = new Float32Array(n), uv = byTile.anyPaint ? new Float32Array(n * 2) : null; let any = 0;
  for (let i = 0; i < n; i += 3) {
    const c = cs[i], fl = c[14], S = byTile[c[8]], P = byTile.paint && byTile.paint[c[8]];
    if ((P || S) && glrCovered([cs[i], cs[i + 1], cs[i + 2]], cover)) continue;
    if (P) {   // painted glass (GLASS_PAINT): the face lies in the tile's box; its page texel coordinates go to glrUv,
                // u shifted 256 per entry so one entry's pane rectangles never catch another tile's frame
      const b = P.box, F = [cs[i], cs[i + 1], cs[i + 2]];
      if (F.every(q => q[9] >= b[0] && q[9] <= b[2] && q[10] >= b[1] && q[10] <= b[3])) {
        for (let k = 0; k < 3; k++) { a[i + k] = 9; uv[(i + k) * 2] = F[k][9] + P.e * 256; uv[(i + k) * 2 + 1] = F[k][10]; }
        any += 1; continue;
      }
    }
    if (opaque) continue;
    if ((fl & 6) === 6 && S && S.has((fl >> 4) & 3)) { const s = byTile.hole[c[8]]; a[i] = a[i + 1] = a[i + 2] = s === undefined ? 1 : 2 + s; any += 1; }
  }
  return any ? {a, uv, faces: any} : null;
}
// Broken panes (user 2026-11-02: "the restaurant glass windows don't take into account broken panes and keep showing
// reflections where the glass is broken"). A shot window is the game's MoveImage of a broken-pane image over the intact
// one; in 8/0 its holes are not clear texels but an STP near-black (0x8843 / 0x8421 by CLUT) that the additive blend
// leaves invisible, so the STP test alone let the reflection and the darkening cover the holes. Those exact texels
// (5-bit colour, per the face's CLUT) get neither. Spliced after each pass's STP test.
const GLR_HOLE_GLSL = `
	if (vGlass > 1.5) { vec3 glrQ = floor(diffuseColor.rgb * 31.0 + 0.5);
	  for (int i = 0; i < 4; i++) if (abs(vGlass - 2.0 - float(i)) < 0.5 && all(lessThan(abs(glrQ - glrHole[i]), vec3(0.5)))) discard; }`;
// Painted glass (NOT THE GAME, user 2026-11-11, 7/0 street: "can you also add reflections to these windows? do not make
// the wooden parts reflective, glass only"; then "reflection here too" = the restaurant's double door). These panes are
// OPAQUE texels painted into the wall texture (curtains behind glass), not the game's blended glass, so the STP rule
// cannot find them: per room the tile (page, bpp, CLUT), the texel box its faces must lie in, and the pane rectangles
// (page texels, inclusive) measured from the texture's column / row brightness: frames, mullions, bars and the door's
// lower panel are outside them and never reflect. Mask value 9; those faces get the reflection pass only (no
// darkening, no occluder: the game's texture stays as it is, the reflection is added on top).
//   7/0 (ROOM_7_075) windows, CLUT 320,482: posts u 180-181, 212-219, 251; bar v 187-191; sill v 247+.
//   7/0 restaurant doors, CLUT 368,482: frame u 72-80, mullion 106-109, frame 129+; top v 128-136, bar 163-166, panel 192+.
//   10/190 Rott's kitchen (user 2026-11-12 "add reflections"): the microwave door window, page 14 CLUT 544,481, the one front
//   quad u 192-255 v 216-255, window u 195-236 v 219-247 (keypad u 238+); the glass cabinet on the counter, page 11
//   CLUT 544,480, its glass face u 128-174 v 64-126 (box stops at 175: the plain front u 176-222 is another face), glass
//   u 136-169 v 69-122 (frame lines u 135 / 170, v 68 / 123). Then "another reflection for tv screen": the TV's front quad,
//   page 10 CLUT 320,481, u 0-31 v 96-127, screen u 3-28 v 98-120 (bezel u 0-2 / 29-31, v 96-97 / 121+).
//   10/1F0 Rott's house (user 2026-11-12 "add reflections" on the two framed pictures; NOT the bookcase, user: "I didn't
//   ask for bookcase reflection" = the wardrobe at x 4160+; the one meant is the low glass-door bookcase with books, x 3499-5000
//   z -4500, page 13 CLUT 448,481, door faces u 5-122 v 133-242, glass u 12-58 / 69-115 v 136-238); picture on the x -5000 wall, page 12 CLUT 320,482, front u 104-176 v 96-152, glass u 108-171 v 100-147; picture on the
//   x -999 wall, page 12 CLUT 352,480, front u 176-246 v 96-150, glass u 180-243 v 99-148.
//   10/1F0 flower-vase picture (user screenshot 2026-11-12 "reflection"): z -4950 wall, x -882..377, page 11 CLUT 384,482,
//   face u 128-247 v 0-87, picture u 136-241 v 8-80 inside the dark frame (frame sides are separate faces u 130-132).
//   10/251 Rott's house TV (user 2026-11-12 "tv screen, not too reflective": weight 0.6): page 15 CLUT 368,482, front quads
//   u 0-67 v 0-61 (sides start at u 68; the stereo shares the tile at v 65+), screen u 4-62 v 4-54.
//   10/3A6 ropeway car windows (user 2026-11-12 "add reflections to car windows"): an ot 0 room section, flags 0x12 (textured,
//   no STP bit: opaque painted glass), page 15 CLUT 944,252, the window faces u 128-183 v 216-255 on both ends, the -x side
//   and the chamfered corners; glass u 133-177 v 219-252 (frame u 128-132 / 178-183, v 216-218 / 253-255).
//   The door window (side, x 5150) and the two end windows are another texture: page 13 CLUT 944,253 (tile 30), faces
//   u 144-191 v 192-247, glass u 155-182 v 197-243 inside the riveted frame (user 2026-11-12 "reflections?" on the door).
//   3/0EB Prison 1F office (user 2026-11-12 screenshots, "add reflections to glass parts"): the glass-door bookcase
//   (z 2550 face over the base cabinet, tile 49 = page 13 CLUT 832,253, face u 0-127 v 32-151, panes u 10-59 / 68-117
//   v 42-145), the sideboard's two middle glass doors (x 2500 face, page 12 CLUT 832,244, face u 0-167 v 0-95, the outer
//   doors are wood; glass u 42-81 / 85-125 v 8-91) and the small glazed picture on the x 3000 wall (page 14 CLUT 384,481,
//   face u 208-255 v 0-62, glass over mat + print u 214-251 v 5-59). Not the large teal oil painting (x -3000).
//   8/000 Restaurant entrance door transoms (user 2026-11-15 screenshot, "add reflections"): the double door at z 5000,
//   x 8000..10000, tile page 12 CLUT 432,481, transom faces y -2700..-2000 = u 200-255 v 0-34 (mirrored on the two
//   leaves); the black pane inside the frame u 205-250 v 4-21 (measured from the texels).
//   8/000 framed pictures (user 2026-11-15 screenshots, "more reflections on glass surfaces"): the glass covers mat and print
//   inside the wooden frame, measured from the texels: lake (page 12 CLUT 512,480, faces u 72-127 v 64-134, x -3920 wall),
//   alley (page 12 CLUT 560,480, u 200-255 v 136-207), house (page 14 CLUT 480,480, u 0-71 v 64-118, z -5439 wall),
//   house (page 15 CLUT 384,480, u 56-127 v 72-127, z 4460 wall).
const GLASS_PAINT = {ROOM_8_000: [
  {page: 12, bpp: 0, cx: 432, cy: 481, box: [200, 0, 255, 34], panes: [[205, 4, 250, 21]]},
  {page: 12, bpp: 0, cx: 512, cy: 480, box: [72, 64, 127, 134], panes: [[76, 68, 123, 130]]},
  {page: 12, bpp: 0, cx: 560, cy: 480, box: [200, 136, 255, 207], panes: [[203, 139, 252, 204]]},
  {page: 14, bpp: 0, cx: 480, cy: 480, box: [0, 64, 71, 118], panes: [[4, 68, 67, 115]]},
  {page: 15, bpp: 0, cx: 384, cy: 480, box: [56, 72, 127, 127], panes: [[60, 75, 122, 124]]}],
  ROOM_3_0EB: [
  {page: 13, bpp: 0, cx: 832, cy: 253, box: [0, 32, 127, 151], panes: [[10, 42, 59, 145], [68, 42, 117, 145]]},
  {page: 12, bpp: 0, cx: 832, cy: 244, box: [0, 0, 167, 95], panes: [[42, 8, 81, 91], [85, 8, 125, 91]]},
  {page: 14, bpp: 0, cx: 384, cy: 481, box: [208, 0, 255, 62], panes: [[214, 5, 251, 59]]}],
  ROOM_7_075: [
  {page: 13, bpp: 0, cx: 320, cy: 482, box: [176, 128, 255, 255], panes: [[182, 129, 211, 186], [220, 129, 250, 186], [182, 192, 211, 246], [220, 192, 250, 246]]},
  {page: 13, bpp: 0, cx: 368, cy: 482, box: [72, 128, 134, 255], panes: [[81, 137, 105, 162], [110, 137, 128, 162], [81, 167, 105, 191], [110, 167, 128, 191]]}],
  ROOM_10_190: [
  {page: 14, bpp: 0, cx: 544, cy: 481, box: [192, 216, 255, 255], panes: [[195, 219, 236, 247]]},
  {page: 11, bpp: 0, cx: 544, cy: 480, box: [128, 64, 175, 126], panes: [[136, 69, 169, 122]]},
  {page: 10, bpp: 0, cx: 320, cy: 481, box: [0, 96, 31, 127], panes: [[3, 98, 28, 120]]}],
  ROOM_10_1F0: [
  {page: 13, bpp: 0, cx: 448, cy: 481, box: [5, 133, 122, 242], panes: [[12, 136, 58, 238], [69, 136, 115, 238]]},
  {page: 12, bpp: 0, cx: 320, cy: 482, box: [104, 96, 176, 152], panes: [[108, 100, 171, 147]]},
  {page: 12, bpp: 0, cx: 352, cy: 480, box: [176, 96, 246, 150], panes: [[180, 99, 243, 148]]},
  {page: 11, bpp: 0, cx: 384, cy: 482, box: [128, 0, 247, 87], panes: [[136, 8, 241, 80]]}],
  ROOM_10_251: [
  {page: 15, bpp: 0, cx: 368, cy: 482, box: [0, 0, 67, 61], panes: [[4, 4, 62, 54]]}],
  ROOM_10_3A6: [
  {page: 15, bpp: 0, cx: 944, cy: 252, box: [128, 216, 183, 255], panes: [[133, 219, 177, 252]]},
  {page: 13, bpp: 0, cx: 944, cy: 253, box: [144, 192, 191, 247], panes: [[155, 197, 182, 243]]}],
  // hospital wards (user 2026-11-24 screenshots, "add window pane reflections"; 12/9 also "tv screen and the picture on
  // the wall"): the two-pane window (frame u +0-2 / +61-63, mullion +28-32 of the 64-texel window), measured from the
  // room atlases; panes break when shot (glassbreak.js). 12/9 TV: the front face only (u 104-152 v 15-47, the dark
  // screen); picture on the x -2000 wall: glass u 86-137 v 118-155 inside the frame.
  ROOM_C_269: [
  {page: 10, bpp: 0, cx: 464, cy: 482, box: [64, 168, 127, 231], panes: [[67, 171, 91, 229], [97, 171, 124, 229]]}],
  ROOM_C_2D2: [
  {page: 13, bpp: 0, cx: 320, cy: 482, box: [64, 64, 127, 127], panes: [[67, 67, 91, 125], [97, 67, 124, 125]]}],
  ROOM_C_32A: [
  {page: 13, bpp: 0, cx: 320, cy: 482, box: [0, 0, 63, 63], panes: [[3, 3, 27, 61], [33, 3, 60, 61]]},
  {page: 12, bpp: 0, cx: 528, cy: 481, box: [104, 15, 152, 47], panes: [[104, 15, 152, 47]]},
  {page: 12, bpp: 0, cx: 384, cy: 482, box: [80, 112, 143, 159], panes: [[86, 118, 137, 155]]}],
  // 12/10 operating room, mirror over the scrub sink (user 2026-11-25 "reflection in the mirror", corners marked on the
  // screenshot): over the trough on the x -5000 wall (trough tile 11 x -4884..-4250 z 1999..4500), the x -4884 face
  // z 1999..4500 y -999..-1999, game tris 842-849 + 696-697, page 13 CLUT 496,480 u 0-127 v 0-73; frame top v 0-6, rim
  // v 70+, sides u 0-3 / 125-127 (column / row means of the texels): the glass u 4-124 v 7-69. (First try was the tile 6
  // panel on the z -4500 wall: "wrong area".)
  ROOM_C_37C: [
  {page: 13, bpp: 0, cx: 496, cy: 480, box: [0, 0, 127, 73], panes: [[4, 7, 124, 69]]},
  // upper cabinet on the z -3999 face x 2500..5000 y -999..-1999 (game tris 554-557, user "same room - add reflections"):
  // page 11 CLUT 560,480, the two faces share u 0-82 v 64-102 (u 0-41 / 41-82); four glass doors between the frame
  // columns u 0-1 / 20-21 / 40-42 / 62 / 81-82 and the top rail v <= 65 (column / row means of the texels), the glass
  // runs on to the face's bottom edge v 102. Cabinet glass: additive (mix 0) at K 1 like the other cabinets (10/190),
  // not the room's mirror values (per entry k / mix, glrPaneP); dk 0: the game texture is not darkened, the reflection only
  // adds on top (user 2026-11-25 "we lost quite a lot of original texture, make it original texture plus reflective layer")
  {page: 11, bpp: 0, cx: 560, cy: 480, box: [0, 64, 82, 102], panes: [[2, 66, 19, 102], [22, 66, 39, 102], [43, 66, 61, 102], [63, 66, 80, 102]], k: 1.0, mix: 0, dk: 0}],
  // C_10D glass cabinets (user "Cabinet glass C 10D", screenshot 143): tile 7 = page 13 CLUT 416,480, the upper
  // glass part of the four cabinet faces z -2000 / -1000 / 1000 / 2000 (x 250..3249 y -1000..-2000, two faces each, game
  // tris 206-221 / 604-619), u 112-207 v 64-167; frame columns u 112-115 / 159-163 / 204-207, rails v 64-69 / 113-118 /
  // 162-167 (column / row means of the texels): two doors per face, two rows. Like C_37C's cabinet: the game texture
  // as it is plus the reflection added (k 1, mix 0, dk 0)
  // 7/12A street (user 2026-11-29 screenshots 193/194, "add reflections to windows" on the white hospital front, then
  // "same here" on the library): opaque painted two-pane windows. Hospital tile 13 = page 13 CLUT 416,482, faces u 48-111
  // v 208-255 (the narrow window x -2500..-1500 uses u 48-80): frame u 48 / 108-111, mullion u 76-80, sill v 252+.
  // Library tile 25 = page 11 CLUT 352,481, faces u 80-142 v 80-181: frame u 80-84 / 140-143, mullion u 109-115,
  // top rail v 80-83, middle rail v 130, sill v 180+ (column / row means of the texels). Most of these panes are walltop.js
  // copies (hospital upper recesses, library sunk windows): WT.glass.
  ROOM_7_12A: [
  // hospital panes: the user's own corner marks on the texel picture (2026-11-29, screenshot 194.png)
  {page: 13, bpp: 0, cx: 416, cy: 482, box: [48, 208, 111, 255], panes: [[50, 210, 77, 252], [82, 210, 109, 252]]},
  // library panes: the user's corner marks (2026-11-29, 195.png: u 84 / 115 / 140 v 84 / 129, lower u 83 v 180 / 179);
  // the unmarked inner edges from the texture: mullion u 109-114, light rail v 130-131, lower light bar u 108-109
  {page: 11, bpp: 0, cx: 352, cy: 481, box: [80, 80, 142, 181], panes: [[84, 84, 108, 129], [115, 84, 140, 129], [83, 132, 107, 180], [115, 132, 140, 179]]},
  // the parked van (user 2026-11-29, screenshot 196 windshield: "faint reflection here too, smoothed edges"; 197: the
  // three side windows + the rear window, "here too"; then K 1 was "too reflective, I want slight reflection like on
  // dusty window": K 0.3 = mean 8.6, still "too strong": K 0.15). Faint = additive with no darkening (the glass is near-black
  // already); soft = smoothstep fade over that many texels to the rectangle's edges (glrPaneP.w) instead of a hard cut.
  // Tile 21 = page 12 CLUT 384,481: windshield (game tris 382-383 + 394-395, x 9800..10400) glass u 5-115 v 5-47, rear
  // window (384-385 + 396-397, x 5000..5400) glass u 132-231 v 5-47; v 0-4 is the roof band, v 48+ the body (texel means).
  // Tile 20 = page 13 CLUT 368,480: side (tris 374-381, z -866..-1132) windows u 100-150 /
  // 153-191 / 201-248 v 5-41, pillars u 151-152 / 192-200; the front window's slanted edge is the face's own edge.
  // a pane rect may carry its own K as a 5th number (user 2026-11-29 "give the front windshield its own strength, a bit
  // more": front 0.6 = 1.8 levels head-on, then "a bit more": 1.0; it mirrors the dark wall above, so K 0.15 showed nothing)
  {page: 12, bpp: 0, cx: 384, cy: 481, box: [0, 0, 236, 59], panes: [[5, 5, 115, 47, 1.0], [132, 5, 231, 47]], k: 0.15, mix: 0, dk: 0, soft: 4, onePlane: 1},
  {page: 13, bpp: 0, cx: 368, cy: 480, box: [0, 0, 255, 51], panes: [[100, 5, 150, 41], [153, 5, 191, 41], [201, 5, 248, 41]], k: 0.15, mix: 0, dk: 0, soft: 3}],
  // D/000 library 1F, the z -11000 wall by the UMBRELLA door (user 2026-11-29, screenshot 205 + face marks tris 626-633:
  // "add slight reflections to window panes"): two windows of 2 x 2 opaque painted panes, tile 28 = page 12 CLUT 336,480,
  // left window u 120-182, right u 184-247, v 136-239; frame / mullion / rail from the column and row means of the texels
  // (glass ~57 against frame 100-205): panes u 125-147 / 158-179 / 189-211 / 222-243, v 141-185 / 190-234. Additive, no
  // darkening, soft edges as the 7/12A van; they mirror a dark corridor, so the dusty K 0.15 added +0.1 level (invisible):
  // K 1.0 = +1.1..2.2 levels on the pane means, the opposite wall faintly visible
  ROOM_D_000: [
  {page: 12, bpp: 0, cx: 336, cy: 480, box: [120, 136, 247, 239], panes: [[125, 141, 147, 185], [158, 141, 179, 185], [124, 190, 147, 234], [158, 190, 179, 234],
    [189, 141, 211, 185], [222, 141, 243, 185], [188, 190, 211, 234], [222, 190, 243, 234]], k: 1.0, mix: 0, dk: 0, soft: 2}],
  ROOM_C_10D: [
  {page: 13, bpp: 0, cx: 416, cy: 480, box: [112, 64, 207, 167], panes: [[116, 70, 158, 112], [164, 70, 203, 112], [116, 119, 158, 161], [164, 119, 203, 161]], k: 1.0, mix: 0, dk: 0},
  // the z 4577 window (user 2026-12-01, tris 746-749 tile 30: "add mask and subtle reflection, make window breakable"):
  // opaque painted dark glass, page 12 CLUT 480,482, panes u 97-117 / 121-141 v 98-155 (frame + mullion masked out);
  // subtle as the D/093 windows. Breakable: glassbreak.js GB_ROOMS ROOM_C_10D
  {page: 12, bpp: 0, cx: 480, cy: 482, box: [96, 96, 143, 159], panes: [[97, 98, 117, 155], [121, 98, 141, 155]], k: 0.3, mix: 0, dk: 0, soft: 2}],
  // D/061 library hall framed pictures (user 2026-11-29, polypick marks tris 0-5, 10, 11: "add sight reflections here"):
  // glass = the print inside the frame's dark inner line, measured from the texels (scratchpad frame061.py):
  // lady (x -6000 wall, tile 0), couple and boy (x -6000 wall, tiles 1 / 2), landscape (x 6000 wall, tile 4).
  // Then (user 2026-11-29: "very slight reflections, I want the pictures behind reflections to be as visible as without
  // them"): the defaults darkened the print 15% and added the reflection at x2; now additive only, no darkening, K 0.15
  // (the dusty van windows), soft 2-texel edges
  // D/093 office windows, x 19 wall (user 2026-11-29, polypick marks tris 214-223, 234, 235: "add subtle glass
  // reflections, the windows are breakable"): three windows, upper / lower half each its own tile + CLUT on page 11
  // (opaque faces, flag 2). Upper glass rows 0-29 (gradient 12.5 -> 3.9 of 31, rows 30-31 the sill line), lower
  // rows 0-31 (2.0 of 31). Additive, no darkening, soft edges.
  ROOM_D_093: [
  {page: 11, bpp: 0, cx: 512, cy: 482, box: [200, 32, 247, 63], panes: [[200, 32, 247, 61]], k: 0.3, mix: 0, dk: 0, soft: 2},
  {page: 11, bpp: 0, cx: 432, cy: 480, box: [112, 128, 159, 159], panes: [[112, 128, 159, 157]], k: 0.3, mix: 0, dk: 0, soft: 2},
  {page: 11, bpp: 0, cx: 544, cy: 482, box: [200, 0, 247, 31], panes: [[200, 0, 247, 29]], k: 0.3, mix: 0, dk: 0, soft: 2},
  {page: 11, bpp: 0, cx: 528, cy: 482, box: [200, 96, 247, 127], panes: [[200, 96, 247, 127]], k: 0.3, mix: 0, dk: 0, soft: 2},
  {page: 11, bpp: 0, cx: 368, cy: 480, box: [112, 160, 159, 191], panes: [[112, 160, 159, 191]], k: 0.3, mix: 0, dk: 0, soft: 2},
  {page: 11, bpp: 0, cx: 320, cy: 480, box: [208, 128, 255, 159], panes: [[208, 128, 255, 159]], k: 0.3, mix: 0, dk: 0, soft: 2}],
  ROOM_D_061: [
  {page: 13, bpp: 0, cx: 400, cy: 482, box: [96, 0, 160, 88], panes: [[100, 4, 156, 85]], k: 0.15, mix: 0, dk: 0, soft: 2},
  {page: 13, bpp: 0, cx: 416, cy: 481, box: [48, 0, 95, 63], panes: [[51, 4, 91, 59]], k: 0.15, mix: 0, dk: 0, soft: 2},
  {page: 13, bpp: 0, cx: 416, cy: 480, box: [0, 0, 48, 64], panes: [[3, 4, 43, 59]], k: 0.15, mix: 0, dk: 0, soft: 2},
  {page: 14, bpp: 0, cx: 384, cy: 480, box: [192, 168, 255, 215], panes: [[196, 172, 252, 213]], k: 0.15, mix: 0, dk: 0, soft: 2}]};
const glrPaneU = () => GLR.uPane || (GLR.uPane = {value: Array.from({length: 16}, () => new THREE.Vector4(-9, -9, -9, -9))});
// per pane (k, mix, dk) of its GLASS_PAINT entry (entry .k / .mix / .dk), -1 = the room's GLASS_PAINT_K / GLASS_PAINT_MIX /
// the glass darkening (dk = a factor on it: 0 = the pane texels keep the game's brightness)
// (C_37C 2026-11-25: one room with a mirror, mix 0.8, and cabinet glass, additive at K 1)
// w = the entry's .soft: edge fade width in texels (0 = hard edge as before; user 2026-11-29 "smoothed edges")
const glrPanePU = () => GLR.uPaneP || (GLR.uPaneP = {value: Array.from({length: 16}, () => new THREE.Vector4(-1, -1, -1, 0))});
function glrPaneSet(id) {   // the room's pane rectangles (texel centres -> edges: +-0.5) into the uniform
  const R = [], P = []; (GLASS_PAINT[id] || []).forEach((p, e) => p.panes.forEach(r => { R.push([r[0] + e * 256, r[1], r[2] + e * 256, r[3]]); P.push([r[4] !== undefined ? r[4] : p.k !== undefined ? p.k : -1, p.mix !== undefined ? p.mix : -1, p.dk !== undefined ? p.dk : -1, p.soft || 0]); }));   // u + 256 per entry, as glrMask
  glrPanePU().value.forEach((v, k) => { const q = P[k]; if (q) v.set(q[0], q[1], q[2], q[3]); else v.set(-1, -1, -1, 0); });
  glrPkU().value = GLASS_PAINT_K[id] !== undefined ? GLASS_PAINT_K[id] : GLR_PAINT_K;
  glrPmU().value = GLASS_PAINT_MIX[id] || 0;
  glrPaneU().value.forEach((v, k) => { const r = R[k]; if (r) v.set(r[0] - 0.5, r[1] - 0.5, r[2] + 0.5, r[3] + 0.5); else v.set(-9, -9, -9, -9); });
}
// painted panes reflect a dark street over bright curtains: at the glass weight they barely showed (7/0 pane mean
// 63.4 -> 58.8 at 15%, nearly all of it the darkening), so their reflection weight is x2 (30% head-on at the default 15)
const GLR_PAINT_K = 2.0;
// per room override of GLR_PAINT_K (user 2026-11-12, 10/190 TV / microwave / cabinet: "too much, 50% less reflection")
const GLASS_PAINT_K = {ROOM_3_0EB: 1.0, ROOM_10_190: 1.0, ROOM_10_1F0: 1.0, ROOM_10_251: 0.6, ROOM_10_3A6: 1.0};
const glrPkU = () => GLR.uPk || (GLR.uPk = {value: GLR_PAINT_K});
// per room 'mix' weight of painted panes (0 = additive as before). Added light cannot show a dark scene over a bright
// painted pane: 10/3A6 car windows (user 2026-11-12 "reflections?") mirror a room of mean 17/255 over a white-to-grey
// gradient, and K 1 / 2 / 3 all changed the same ~60k px by ~10 levels. With a mix weight the reflection replaces that
// share of the pane (head-on at the default 15; more at grazing angles, capped at 0.9): window = pane*(1-a) + mirror*a.
const GLASS_PAINT_MIX = {ROOM_10_3A6: 0.5, ROOM_C_37C: 0.8};   // C_37C: a mirror, mostly the reflection
const glrPmU = () => GLR.uPm || (GLR.uPm = {value: 0});
const GLR_PANE_DECL = 'uniform vec4 glrPane[16];\nuniform vec4 glrPaneP[16];\nuniform float glrPk;\nuniform float glrPm;\nvarying vec2 vGlrUv;\n', GLR_PANE_VDECL = 'attribute vec4 glrA;\nvarying vec2 vGlrUv;\n';
// which texels of a glass face reflect: painted (9) = inside a pane rectangle; else the STP (blended) texels
const GLR_SEL_GLSL = `
	if (vGlass < 0.5) discard;
	float glrPkL = glrPk, glrPmL = glrPm, glrDkL = 1.0;   // this pane's own k / mix / dk when its entry has them (glrPaneP)
	if (vGlass > 8.5) { bool glrIn = false;
	  for (int i = 0; i < 16; i++) { vec4 r = glrPane[i]; if (vGlrUv.x >= r.x && vGlrUv.x <= r.z && vGlrUv.y >= r.y && vGlrUv.y <= r.w) {
	    glrIn = true; if (glrPaneP[i].x >= 0.0) glrPkL = glrPaneP[i].x; if (glrPaneP[i].y >= 0.0) glrPmL = glrPaneP[i].y; if (glrPaneP[i].z >= 0.0) glrDkL = glrPaneP[i].z;
	    if (glrPaneP[i].w > 0.0) { float glrSf = smoothstep(0.0, glrPaneP[i].w, min(min(vGlrUv.x - r.x, r.z - vGlrUv.x), min(vGlrUv.y - r.y, r.w - vGlrUv.y)));
	      glrPkL *= glrSf; glrDkL *= glrSf; } } }
	  if (!glrIn) discard;
	  if (diffuseColor.a < 0.25) discard; }   // a broken pane's opening (glrMaskClear, alpha 0) reflects nothing
	else if (diffuseColor.a < 0.25 || diffuseColor.a > 0.75) discard;`;
// the room dark x the room's reflection weight (GLR_ROOM_RULE k) on the reflection
const glrRkU = () => GLR.uRk || (GLR.uRk = {value: (1 - (GLR.roomDark || 0)) * (GLR.roomK ?? 1)});
const glrHoleU = () => GLR.uHole || (GLR.uHole = {value: [0, 1, 2, 3].map(() => new THREE.Vector3(-9, -9, -9))});
function glrHoleSet(id) {   // the room's hole colours (5-bit r, g, b) into the uniform
  const H = glrRoomData(id).hole || [], U = glrHoleU().value;
  U.forEach((v, s) => { const w = H[s] && H[s][2]; if (w === undefined) v.set(-9, -9, -9); else v.set(w & 31, w >> 5 & 31, w >> 10 & 31); });
}

function glrMaterial(otv) {
  // premultiplied (ONE, ONE_MINUS_SRC_ALPHA): alpha 0 = the old additive result exactly (linear output, no tone map),
  // alpha a = a painted pane's mix share (glrPm)
  const M = new THREE.MeshBasicMaterial({map: cur.tex, transparent: true, depthWrite: false, blending: THREE.CustomBlending,
                                         blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
                                         side: THREE.DoubleSide, alphaTest: 0});
  M.extensions = {derivatives: true, shaderTextureLOD: true};
  M.userData.glr = 1;
  M.onBeforeCompile = sh => {
    otv(sh);
    sh.uniforms.glrCube = GLR.uCube; sh.uniforms.glrBoxMin = GLR.uMin; sh.uniforms.glrBoxMax = GLR.uMax;
    sh.uniforms.glrProbe = GLR.uProbe; sh.uniforms.glrK = GLR.uK; sh.uniforms.glrHole = glrHoleU(); sh.uniforms.glrRk = glrRkU(); sh.uniforms.glrPane = glrPaneU(); sh.uniforms.glrPaneP = glrPanePU(); sh.uniforms.glrPk = glrPkU(); sh.uniforms.glrPm = glrPmU();
    sh.vertexShader = GLR_PANE_VDECL + 'varying float vGlass;\nvarying vec3 vGlrW;\n' + sh.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvGlass = glrA.z;\nvGlrUv = glrA.xy;\nvGlrW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = GLR_PANE_DECL + 'uniform samplerCube glrCube;\nuniform vec3 glrBoxMin, glrBoxMax, glrProbe, glrK;\nuniform vec3 glrHole[4];\nuniform float glrRk;\nvarying float vGlass;\nvarying vec3 vGlrW;\n' +
      sh.fragmentShader.replace('#include <alphatest_fragment>', `
	${GLR_SEL_GLSL}   // the STP (blended) texels of glass faces, or a painted pane${GLR_HOLE_GLSL}
	vec3 glrN = normalize(cross(dFdx(vGlrW), dFdy(vGlrW)));
	vec3 glrV = normalize(cameraPosition - vGlrW);
	if (dot(glrN, glrV) < 0.0) glrN = -glrN;
	float glrC = clamp(dot(glrN, glrV), 0.0, 1.0);
	vec3 glrR = reflect(-glrV, glrN);
	// box projection: the ray from the surface to the room box, looked up from the probe
	vec3 glrA = (glrBoxMax - vGlrW) / glrR, glrB = (glrBoxMin - vGlrW) / glrR;
	vec3 glrF = max(glrA, glrB);
	float glrT = min(min(glrF.x, glrF.y), glrF.z);
	vec3 glrD = glrT > 0.0 && glrT < 1e7 ? vGlrW + glrR * glrT - glrProbe : glrR;
	vec3 glrE = textureCubeLodEXT(glrCube, glrD, glrK.z).rgb;
	float glrFr = glrRk * min(1.0, glrK.x * (vGlass > 8.5 ? glrPkL : 1.0) * (1.0 + ${(GLR.k1 / 0.15).toFixed(3)} * pow(1.0 - glrC, 5.0)));
	if (glrFr <= 0.0) discard;
	float glrMx = (vGlass > 8.5 && glrPmL > 0.0) ? min(0.9, glrPmL * glrFr / 0.15) : 0.0;
	diffuseColor = glrMx > 0.0 ? vec4(glrE * glrMx, glrMx) : vec4(glrE * glrFr, 0.0);`)
      // no vertex colour / lighting on the reflection: drop the modulation after the alpha test by writing at the end
      .replace('#include <output_fragment>', 'outgoingLight = diffuseColor.rgb;\n#include <output_fragment>');
  };
  M.customProgramCacheKey = () => 'glr' + (otv.on ? 1 : 0) + (otv.w ? 'w' : '');
  return M;
}

// The composite (user 2026-11-01: "I don't want original glass fully replaced by reflections, I need a proper mix so
// that original texture stays with slight reflections on top, maybe darkened a bit for glass imitation"):
//   1. what is behind the pane x (1 - darkening), drawn before the game's glass (renderOrder 0.95 < the twin's 1);
//      darkening = GLR.dk (15%) at strength >= 15%, scaled down below it, so 0% darkens nothing;
//   2. the game's glass: its own texture and blend, untouched;
//   3. the reflection ADDED on top: weight = strength x (1 + 0.667 x (1 - cos)^5), so 15% head-on, 25% at grazing.
// At strength 0 both passes discard every fragment: the picture is the game's, pixel for pixel.
const glrDark = () => GLR.dk * Math.min(1, GLR.k0 / 0.15);
// A room's GLASS_ROOM dark (8/0, user 2026-11-02: "make this window glass darker by 15%"): the whole pane, as seen, x
// (1 - dark): a second multiply pass right after the game's glass (renderOrder 1.05: (behind x (1 - dk) + game glass)
// x (1 - dark)) and the reflection's weight x (1 - dark), so the pane is exactly that much darker than without it.
// Same ramp below strength 15% (0 = the game's picture).
const glrRoomDk = () => (GLR.roomDark || 0) * Math.min(1, GLR.k0 / 0.15);
function glrDkUpdate() {
  if (GLR.uDk) GLR.uDk.value = glrDark();
  if (GLR.uDk2) GLR.uDk2.value = glrRoomDk();
  if (GLR.uRk) GLR.uRk.value = (1 - (GLR.roomDark || 0)) * (GLR.roomK ?? 1);
}
function glrDarkMaterial(otv, U) {
  if (!GLR.uDk) GLR.uDk = {value: glrDark()};
  U = U || GLR.uDk;
  const M = new THREE.MeshBasicMaterial({map: cur.tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, alphaTest: 0,
                                         blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
                                         blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
                                         blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor});
  M.userData.glr = 1;
  M.onBeforeCompile = sh => {
    otv(sh);
    sh.uniforms.glrDk = U; sh.uniforms.glrHole = glrHoleU(); sh.uniforms.glrPane = glrPaneU(); sh.uniforms.glrPaneP = glrPanePU(); sh.uniforms.glrPk = glrPkU(); sh.uniforms.glrPm = glrPmU();
    sh.vertexShader = GLR_PANE_VDECL + 'varying float vGlass;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlass = glrA.z;\nvGlrUv = glrA.xy;');
    // painted panes (opaque, already drawn): the pass darkens the pane texels themselves, so with the added reflection
    // the pane reads as glass (user 2026-11-01's mix: original texture, slight reflection on top, a bit darker)
    sh.fragmentShader = GLR_PANE_DECL + 'uniform float glrDk;\nuniform vec3 glrHole[4];\nvarying float vGlass;\n' + sh.fragmentShader.replace('#include <alphatest_fragment>', `
	if (glrDk <= 0.0) discard;${GLR_SEL_GLSL}   // the STP texels of glass faces, or a painted pane${GLR_HOLE_GLSL}
	if (glrDk * glrDkL <= 0.0) discard;
	diffuseColor = vec4(vec3(1.0 - glrDk * glrDkL), 1.0);`)
      .replace('#include <output_fragment>', 'outgoingLight = diffuseColor.rgb;\n#include <output_fragment>');
  };
  M.customProgramCacheKey = () => 'glrD' + (otv.on ? 1 : 0) + (otv.w ? 'w' : '');
  return M;
}

// Each side reflects only its own side (user 2026-11-08, C/0AD: "The A side should reflect only A side and B side reflect
// B side"). The mirror picture saw through the room's OTHER panes: from the control room (A) the diagonal pane's
// reflection showed the CT room (B) through the long pane beside it (20.3% of its mirror rectangle changed when B was
// clipped away; 0 after). In the mirror passes only, every glass texel of the other panes is drawn opaque with depth (its
// own texel colour, unlit), so what lies behind another pane is hidden; the pane being mirrored is skipped (uniform
// glrSelf = its plane id, it lies on the oblique near plane), and clear / broken-pane texels stay open (a shot pane
// shows what is behind its hole, as it should).
function glrOccMaterial(otv) {
  if (!GLR.uSelf) GLR.uSelf = {value: -1};
  const M = new THREE.MeshBasicMaterial({map: cur.tex, side: THREE.DoubleSide, alphaTest: 0});
  M.userData.glr = 1;
  M.onBeforeCompile = sh => {
    otv(sh);
    sh.uniforms.glrSelf = GLR.uSelf; sh.uniforms.glrHole = glrHoleU();
    sh.vertexShader = 'attribute vec4 glrA;\nvarying float vGlass;\nvarying float vPid;\n' +
      sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlass = glrA.z;\nvPid = glrA.w;');
    sh.fragmentShader = 'uniform float glrSelf;\nuniform vec3 glrHole[4];\nvarying float vGlass;\nvarying float vPid;\n' + sh.fragmentShader.replace('#include <alphatest_fragment>', `
	if (vGlass < 0.5 || vGlass > 8.5 || diffuseColor.a < 0.25 || abs(vPid - glrSelf) < 0.5) discard;   // glass texels of the other panes${GLR_HOLE_GLSL}
	diffuseColor.a = 1.0;`)
      .replace('#include <output_fragment>', 'outgoingLight = diffuseColor.rgb;\n#include <output_fragment>');
  };
  M.customProgramCacheKey = () => 'glrO' + (otv.on ? 1 : 0) + (otv.w ? 'w' : '');
  return M;
}
function glrOccShow(on) { for (const m of glrMeshes()) { const o = m.userData.glrOcc; if (o) o.visible = on; } }

// Panes that are (nearly) one plane share one mirror picture (user 2026-11-01: "what if we treat multiple planar
// glasses as one?"). Raw planes, largest first, join the first group whose plane is within tolDeg of theirs and whose
// distance to every one of their vertices is within tolD; the group's mirror is its largest member's plane. Error of a
// member: its reflected points move by up to 2 x that distance (and turn by 2 x the angle). Non-parallel panes never
// share. The group's box is the union of its members' boxes, so the clip rectangle covers all of them.
function glrMerge(raw, tolD, tolDeg) {
  const cs = Math.cos(tolDeg * Math.PI / 180) - 1e-9, out = [];
  for (const p of raw.slice().sort((a, b) => b.area - a.area)) {
    let G = null, ge = 0;
    for (const q of out) {
      const dot = q.n.dot(p.n); if (dot < cs) continue;
      let e = 0; for (const v of p.pts) e = Math.max(e, Math.abs(q.n.dot(v) - q.d));
      if (e <= tolD && (!G || e < ge)) { G = q; ge = e; }
    }
    if (!G) { out.push(G = {id: p.id, n: p.n.clone(), d: p.n.dot(p.c), c: new THREE.Vector3(), area: 0, members: [], err: 0, deg: 0, bb: new THREE.Box3()}); ge = 0; }
    if (p.paint) G.paint = 1;
    G.members.push(p.id); G.area += p.area; G.c.addScaledVector(p.c, p.area); G.bb.expandByPoint(p.box[0]).expandByPoint(p.box[7]);
    G.err = Math.max(G.err, ge); G.deg = Math.max(G.deg, Math.acos(Math.min(1, G.n.dot(p.n))) * 180 / Math.PI);
  }
  for (const G of out) {
    G.c.multiplyScalar(1 / G.area); G.c.addScaledVector(G.n, G.d - G.n.dot(G.c));   // the centre, on the mirror plane
    G.box = []; const bb = G.bb;
    for (let k = 0; k < 8; k++) G.box.push(new THREE.Vector3(k & 1 ? bb.max.x : bb.min.x, k & 2 ? bb.max.y : bb.min.y, k & 4 ? bb.max.z : bb.min.z));
  }
  return out;
}
// (re)attach the glass passes to the room meshes; called after every catApplyToggles
// Broken-pane holes fully open (NOT THE GAME; user 2026-11-25, 8/000: "broken glass hole keeps its brightness despite
// being a hole", then "the glass keeps its current look, the hole shows fully transparent opening with glass pieces
// around it, no brightness"). The game's hole texel is an STP near-black (GLASS_ROOM hole word, 0x8843 / 0x8421) that its
// additive blend still adds: measured over the 8/000 glass, a hole drew +4.6 levels over the room behind (the intact pane
// +10.5). With the glass option on, those exact texels (STP, the hole word, on a glass tile of that CLUT) become clear
// (alpha 0), so the hole adds nothing; the jagged pieces and every other texel stay. Off = the texels go back (the game).
// Only texels the game's MoveImage turned into the hole word count: the intact 8/000 panes hold the same near-black in
// their gradient (tile 25 u 0-191 v 78+: 4812 texels, tile 27: 28804), and clearing those dimmed intact glass (6676 px
// changed with nothing broken). glrHoleBase keeps the room's own glass tiles as loaded, before any live-VRAM rewrite.
// Run after the room's set-up and after each live-VRAM rewrite of the atlas (gamevm.js gvmVram).
function glrHoleBase() {
  if (typeof cur === 'undefined' || !cur || !cur.d || !cur.d.atlas) return null;
  const T = cur.srcTex || cur.tex; if (!T || !T.image || !T.image.data) return null;
  if (T._glrBase && T._glrBase.id === cur.d.id) return T._glrBase;
  const H = glrRoomData(cur.d.id).hole || []; if (!H.length) return null;
  const px = T.image.data, A = cur.d.atlas, cols = A.w / 256, byTile = glrKeys(cur.d) || {}, tiles = new Map();
  A.tiles.forEach((t, i) => {
    if (!byTile[i] || !H.some(e => e[0] === t.cx && e[1] === t.cy)) return;
    const ox = (i % cols) * 256, oy = Math.floor(i / cols) * 256, c = new Uint8Array(256 * 256 * 4);
    for (let v = 0; v < 256; v++) c.set(px.subarray(((oy + v) * A.w + ox) * 4, ((oy + v) * A.w + ox + 256) * 4), v * 1024);
    tiles.set(i, c);
  });
  return (T._glrBase = {id: cur.d.id, tiles});
}
// Broken painted windows (NOT THE GAME; user 2026-11-29, D/000: "the panes get broken by dogs later", "make sure to properly
// mask the broken panes according to their broken version so that the opening gets full transparency and edge shards stay
// the same"). Stage 13 code (800ef97c case 0, tools/clutcopy.py RECTS[13]) MoveImages the game's broken-window picture
// (VRAM 928,152, 15 x 103 words = 60 x 103 texels) onto both windows (798,136 and 814,136 = tile 28 u 120 / 184 v 136).
// Its opening is index 0 = 0x0421, an opaque near-black, the same word as the intact glass, so glrHoleClear's 'changed
// to the hole word' rule cannot see it. Instead: the picture's index-0 texels (4063: the opening + 23 pockets between the
// shards) as a mask; when every mask texel of a window is that word (or already cleared), the window is the broken
// picture and those texels go clear (alpha 0). Shards, frame and the intact window (its mullion / rail lie in the mask,
// not 0x0421) are untouched. Off = back to the game.
const GLASS_BREAK_MASK = {ROOM_D_000: [{page: 12, bpp: 0, cx: 336, cy: 480, w: 60, h: 103, word: 0x0421, at: [[120, 136], [184, 136]],
  mask: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADAAAEAAAACHAAAECAAAOPAAAGCAIA8fAAAHHgID8/AAAHnwIP5/EAAH34Mf7/MAAH/8O///cAAH/8P///+AHH/+f///+AD3/+v///9AB//+////cAA///////MAAP//////kAA///////gAB///////wAD///////wAH///////4AP///////4Af///////8A////////8A////////8Af///////+Af///////+AP///////+AP///////+AP///////+AP////////Af////////A/////////A/////////A/////////Af///////+Af///////+Af///////8AP///////4AP///////wAP///////wB3///////wAP///////4Af///////8A///////9+Bz//////9+AAf/////44AAP/////wQAAP/////AAAAf/////+AAA//////wAAB//////8AAh//////4YAg//////+YAQ///////QAf///////hAa///////zAT///////3AI///////+AIP//////4AIf//////8AI///////+AM////////AOf///////AMf///////AOf///////APf//////+AP///////+AP///////8CP///////4CP///////4DP///////6Dv///////+D////////+D////////+D////////+D////////+D////////+Dz///////+DH///////+AH///////+AP///////+AP///////+Af////////Ae//+/////A8//+f///vAw//8f///OBg//8O///GCA/3cO//+CAA/mcM+P8CAA/EcMfD4CAA+E8Ifg4CAA4B8IfQYCAA4DwAeIMEAB4FgAcAGEAD0JAAYADEADiRAAAABEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='}],
  // D/093 (STG13 case 3, STG_WIN 13/3): MoveImage (0x2E8, 0x80, 12 x 32) over the three upper halves, (0x2F2, 0x40) over
  // the lower; the opening is index 15 = 0x8000 (STP black, drawn black: the faces are opaque) in all six CLUTs, the
  // intact panes never use 15. Mask = the broken picture's index-15 texels (upper 1308, lower 1371 of 1536).
  ROOM_D_093: [
  {page: 11, bpp: 0, cx: 512, cy: 482, w: 48, h: 32, word: 0x8000, at: [[200, 32]], mask: '8w4AcR2B+78W+5+W//8+/9+8//+/////////////D//////4H//////+P//////////////////////+////////f///////////////////////////////////////f//////+///////+////////////////P///////P///////f//////+///////+////////f////////////7/8+/+/7zv+su+3xnnvYEcXgGjDAAAAAAAAAAAAAAAA'},
  {page: 11, bpp: 0, cx: 432, cy: 480, w: 48, h: 32, word: 0x8000, at: [[112, 128]], mask: '8w4AcR2B+78W+5+W//8+/9+8//+/////////////D//////4H//////+P//////////////////////+////////f///////////////////////////////////////f//////+///////+////////////////P///////P///////f//////+///////+////////f////////////7/8+/+/7zv+su+3xnnvYEcXgGjDAAAAAAAAAAAAAAAA'},
  {page: 11, bpp: 0, cx: 544, cy: 482, w: 48, h: 32, word: 0x8000, at: [[200, 0]], mask: '8w4AcR2B+78W+5+W//8+/9+8//+/////////////D//////4H//////+P//////////////////////+////////f///////////////////////////////////////f//////+///////+////////////////P///////P///////f//////+///////+////////f////////////7/8+/+/7zv+su+3xnnvYEcXgGjDAAAAAAAAAAAAAAAA'},
  {page: 11, bpp: 0, cx: 528, cy: 482, w: 48, h: 32, word: 0x8000, at: [[200, 96]], mask: 'AAAAAAAAjn35d7UxX3/9///3f//////+P//////8H//////+f//////////////////////+///////+////////f//////+P///////////////////////////////////////////////P///////f///////////////////////f//////4///////+///////////////8///////+P//////+f/+/7///9/+fp99/8+8fo5s7IQQHIQIZ'},
  {page: 11, bpp: 0, cx: 368, cy: 480, w: 48, h: 32, word: 0x8000, at: [[112, 160]], mask: 'AAAAAAAAjn35d7UxX3/9///3f//////+P//////8H//////+f//////////////////////+///////+////////f//////+P///////////////////////////////////////////////P///////f///////////////////////f//////4///////+///////////////8///////+P//////+f/+/7///9/+fp99/8+8fo5s7IQQHIQIZ'},
  {page: 11, bpp: 0, cx: 320, cy: 480, w: 48, h: 32, word: 0x8000, at: [[208, 128]], mask: 'AAAAAAAAjn35d7UxX3/9///3f//////+P//////8H//////+f//////////////////////+///////+////////f//////+P///////////////////////////////////////////////P///////f///////////////////////f//////4///////+///////////////8///////+P//////+f/+/7///9/+fp99/8+8fo5s7IQQHIQIZ'}]};
function glrMaskClear(on) {
  const T = cur.srcTex || cur.tex, px = T.image.data, A = cur.d.atlas, cols = A.w / 256, L = GLASS_BREAK_MASK[cur.d.id] || [];
  let n = 0;
  if (T._glrMask && (T._glrMask.id !== cur.d.id || !on)) { if (T._glrMask.id === cur.d.id) for (const o of T._glrMask.set) if (px[o + 3] === 0) { px[o + 3] = T._glrMask.a.get(o) || 255; n++; } T._glrMask = null; }
  if (on) for (const e of L) {
    if (!e.bits) { const b = atob(e.mask); e.bits = new Uint8Array(e.w * e.h); for (let i = 0; i < e.bits.length; i++) e.bits[i] = b.charCodeAt(i >> 3) >> (7 - (i & 7)) & 1; }
    const q = v => Math.round(v * 31 / 255), r = e.word & 31, g = e.word >> 5 & 31, bl = e.word >> 10 & 31, wa = e.word & 0x8000 ? 128 : 255;   // an STP word sits in the atlas at alpha 128
    A.tiles.forEach((t, i) => {
      if (t.page !== e.page || t.bpp !== e.bpp || t.cx !== e.cx || (t.cy & 511) !== e.cy) return;
      const ox = (i % cols) * 256, oy = Math.floor(i / cols) * 256;
      for (const [u0, v0] of e.at) {
        const os = [];
        for (let y = 0; y < e.h && os; y++) for (let x = 0; x < e.w; x++) { if (!e.bits[y * e.w + x]) continue;
          const o = ((oy + v0 + y) * A.w + ox + u0 + x) * 4;
          if (px[o + 3] === 0 || (px[o + 3] === wa && q(px[o]) === r && q(px[o + 1]) === g && q(px[o + 2]) === bl)) os.push(o);
          else { os.length = 0; y = e.h; break; } }
        if (!os.length) continue;
        const rec = T._glrMask || (T._glrMask = {id: cur.d.id, set: new Set(), a: new Map()});
        for (const o of os) { if (px[o + 3] !== 0) { rec.a.set(o, px[o + 3]); px[o + 3] = 0; n++; } rec.set.add(o); }
      }
    });
  }
  if (n) T.needsUpdate = true;
  GLR.maskClear = n;
  return n;
}
function glrHoleClear() {
  if (typeof cur === 'undefined' || !cur || !cur.d || !cur.d.atlas) return;
  const T = cur.srcTex || cur.tex; if (!T || !T.image || !T.image.data) return;
  const px = T.image.data, A = cur.d.atlas, cols = A.w / 256, old = T._glrHole;
  if (old && old.id !== cur.d.id) T._glrHole = null;
  const on = glrOn() && $('tex') && $('tex').checked, H = glrRoomData(cur.d.id).hole || [];
  let n = 0;
  glrMaskClear(on);   // broken painted windows (GLASS_BREAK_MASK)
  if (T._glrHole && !on) { for (const o of T._glrHole.set) if (px[o + 3] === 0) { px[o + 3] = 128; n++; } T._glrHole = null; }
  const B = H.length ? glrHoleBase() : null;
  if (on && B) {
    const rec = T._glrHole || (T._glrHole = {id: cur.d.id, set: new Set()});
    const q = v => Math.round(v * 31 / 255);
    A.tiles.forEach((t, i) => {
      const base = B.tiles.get(i); if (!base) return;
      const h = H.find(e => e[0] === t.cx && e[1] === t.cy); if (!h) return;
      const w = h[2], r = w & 31, g = w >> 5 & 31, b = w >> 10 & 31, ox = (i % cols) * 256, oy = Math.floor(i / cols) * 256;
      for (let v = 0; v < 256; v++) for (let u = 0; u < 256; u++) {
        const o = ((oy + v) * A.w + ox + u) * 4, k = (v * 256 + u) * 4;
        if (px[o + 3] === 128 && q(px[o]) === r && q(px[o + 1]) === g && q(px[o + 2]) === b &&
            !(base[k + 3] === 128 && q(base[k]) === r && q(base[k + 1]) === g && q(base[k + 2]) === b)) { px[o + 3] = 0; rec.set.add(o); n++; }
      }
    });
  }
  if (n) T.needsUpdate = true;
  GLR.holeClear = n;
  return n;
}
// Window copies drawn by walltop.js (NOT THE GAME: 7/12A hospital upper recesses, library sunk windows; user 2026-11-29
// "add reflections to windows" / "same here") are glass meshes too: WT.glass, each with the copied game corners (cs), the
// atlas uv and the room's OT pull (otb). Each draws inside its own stencil run (mark 0x80, depth far, recess, clear), so
// its passes take the recess's stencil test and render orders between the recess and the clear, in the opaque list
// (transparent false: the transparent list draws after every run has cleared its bit).
const glrMeshes = () => typeof WT !== 'undefined' && WT.glass && WT.glass.length ? meshes.concat(WT.glass) : meshes;
function glrOtv(u, g, otBias) {
  const on = !!(otBias && (u.glrW || u.otb)), o = u.glrW ? otShader(on, g) : otShader(on);   // g: only the attributes it has
  o.on = on; o.w = !!u.glrW; return o;
}
function glrStencil(m) {
  const s = m.material, u = m.userData;
  for (const [o, d] of [[u.glrOcc, 0.3], [u.glrDk, 0.4], [u.glrOv, 0.5]]) {
    if (!o || o.userData.glrSt) continue;
    Object.assign(o.material, {stencilWrite: true, stencilWriteMask: 0, stencilRef: s.stencilRef, stencilFunc: s.stencilFunc,
                               stencilFuncMask: s.stencilFuncMask, transparent: false});
    o.material.userData.otl = 1; o.renderOrder = m.renderOrder + d; o.userData.glrSt = 1;
  }
}
function glrSetup() {
  if (typeof cur === 'undefined' || !cur || cur.kind !== 'cat' || !cur.d) return;
  const on = glrOn() && $('tex') && $('tex').checked;
  const byTile = glrKeys(cur.d);
  if (!GLR.uCube) { GLR.uCube = {value: null}; GLR.uMin = {value: new THREE.Vector3()}; GLR.uMax = {value: new THREE.Vector3()};
                    GLR.uProbe = {value: new THREE.Vector3()}; GLR.uK = {value: new THREE.Vector3(GLR.k0, GLR.k1, GLR.lod)}; }
  GLR.uK.value.set(GLR.k0, GLR.k1, GLR.lod);
  glrHoleClear();   // the hole texels clear (on) or back (off)
  glrHoleSet(cur.d.id); glrPaneSet(cur.d.id); GLR.roomDark = glrRoomData(cur.d.id).dark || 0;   // this room's GLASS_ROOM
  GLR.roomK = glrRule().k ?? 1;
  if (!GLR.uDk2) GLR.uDk2 = {value: 0};
  glrRkU(); glrDkUpdate();
  let faces = 0;
  const otBias = !$('otbias') || $('otbias').checked;
  for (const m of glrMeshes()) {
    const u = m.userData, g = m.geometry;
    if (u.glrOv && (!on || !byTile || u.glrOv.geometry !== g || u.glrOv.userData.mode !== GLR.mode)) { m.remove(u.glrOv); u.glrOv.material.dispose(); u.glrOv = null; }
    if (u.glrDk && (!on || !byTile || u.glrDk.geometry !== g)) { m.remove(u.glrDk); u.glrDk.material.dispose(); u.glrDk = null; }
    if (u.glrDk2 && (!on || !byTile || u.glrDk2.geometry !== g || !GLR.roomDark)) { m.remove(u.glrDk2); u.glrDk2.material.dispose(); u.glrDk2 = null; }
    if (u.glrOcc && (!on || !byTile || u.glrOcc.geometry !== g || GLR.mode !== 'planar')) { m.remove(u.glrOcc); u.glrOcc.material.dispose(); u.glrOcc = null; }
    if (!on || !byTile || !u.cs || (u.bl === 'o' && !byTile.anyPaint) || !u.tex) continue;   // opaque meshes: painted glass only
    if (g.userData.glr === undefined) {
      const mk = glrMask(u.cs, byTile, u.bl === 'o', !u.glrW && typeof WT !== 'undefined' ? WT.glassCover : null);
      g.userData.glr = mk ? mk.faces : 0;
      if (mk) {
        let a = mk.a, w = mk.uv;
        if (g.index) {   // the mod's welded rooms: corner -> vertex (welded corners are equal, so equal masks)
          const I = g.index.array, v = new Float32Array(g.attributes.position.count), vw = w && new Float32Array(v.length * 2);
          for (let i = 0; i < I.length; i++) { v[I[i]] = a[i]; if (vw) { vw[I[i] * 2] = w[i * 2]; vw[I[i] * 2 + 1] = w[i * 2 + 1]; } }
          a = v; w = vw;
        }
        if (a.length !== g.attributes.position.count) { g.userData.glr = 0; continue; }
        g.setAttribute('glass', new THREE.BufferAttribute(a, 1));
        g.setAttribute('glrUv', new THREE.BufferAttribute(w || new Float32Array(a.length * 2), 2));
        g.userData.glrPlanes = glrPlanesOf(m, g);
        glrPack(g);
      }
    }
    if (!g.userData.glr) continue;
    faces += g.userData.glr;
    if (!u.glrOv) {
      const otv = glrOtv(u, g, otBias);
      u.glrOv = new THREE.Mesh(g, GLR.mode === 'cube' ? glrMaterial(otv) : glrPlanarMaterial(otv)); u.glrOv.frustumCulled = false; u.glrOv.renderOrder = 1.5;
      u.glrOv.userData.glr = 1; u.glrOv.userData.mode = GLR.mode; m.add(u.glrOv);
    } else if (u.glrOv.material.map !== cur.tex) { u.glrOv.material.map = cur.tex; u.glrOv.material.needsUpdate = true; }
    if (!u.glrDk) {   // before the game's blended glass (its twin, renderOrder 1): darkens only what is behind the pane
      const otv = glrOtv(u, g, otBias);
      u.glrDk = new THREE.Mesh(g, glrDarkMaterial(otv)); u.glrDk.frustumCulled = false; u.glrDk.renderOrder = 0.95;
      u.glrDk.userData.glr = 1; m.add(u.glrDk);
    } else if (u.glrDk.material.map !== cur.tex) { u.glrDk.material.map = cur.tex; u.glrDk.material.needsUpdate = true; }
    if (GLR.mode === 'planar' && g.attributes.glrPid) {   // the other panes as occluders, in the mirror passes only (glrOccMaterial)
      if (!u.glrOcc) {
        const otv = glrOtv(u, g, otBias);
        u.glrOcc = new THREE.Mesh(g, glrOccMaterial(otv)); u.glrOcc.frustumCulled = false; u.glrOcc.visible = false;
        u.glrOcc.userData.glr = 1; m.add(u.glrOcc);
      } else if (u.glrOcc.material.map !== cur.tex) { u.glrOcc.material.map = cur.tex; u.glrOcc.material.needsUpdate = true; }
    }
    if (u.glrW) { glrStencil(m); continue; }   // walltop window copies: no room dark pass
    if (!GLR.roomDark) continue;
    if (!u.glrDk2) {   // the room's dark (GLASS_ROOM): after the game's glass, the whole pane as seen x (1 - dark)
      const otv = glrOtv(u, g, otBias);
      u.glrDk2 = new THREE.Mesh(g, glrDarkMaterial(otv, GLR.uDk2)); u.glrDk2.frustumCulled = false; u.glrDk2.renderOrder = 1.05;
      u.glrDk2.userData.glr = 1; m.add(u.glrDk2);
    } else if (u.glrDk2.material.map !== cur.tex) { u.glrDk2.material.map = cur.tex; u.glrDk2.material.needsUpdate = true; }
  }
  GLR.stats = {room: cur.d.id, faces, mode: GLR.mode};
  GLR.planes = []; GLR.raw = [];
  if (on && GLR.mode === 'planar') {
    for (const m of glrMeshes()) if (m.geometry.userData.glr && m.geometry.userData.glrPlanes) for (const P of m.geometry.userData.glrPlanes) GLR.raw.push(P);
    const mg = glrRule().merge;   // GLR_ROOM_RULE merge: the room's own join tolerances
    GLR.planes = glrMerge(GLR.raw, mg ? mg.d : GLR.pMergeD, mg ? mg.deg : GLR.pMergeDeg);
    const map = new Map(); for (const G of GLR.planes) for (const id of G.members) map.set(id, G.id);
    for (const m of glrMeshes()) { const g = m.geometry, p0 = g.userData.glrPid0, A = g.attributes.glrPid;
      if (!p0 || !A) continue;
      for (let i = 0; i < p0.length; i++) A.array[i] = p0[i] ? map.get(p0[i]) || p0[i] : 0;
      A.needsUpdate = true; glrPack(g); }
  }
  GLR.stats.planes = GLR.planes.length; GLR.stats.rawPlanes = GLR.raw.length;
  if (faces && on && GLR.mode === 'cube') glrBakeSoon(cur.d.id);
}

// The shaders read glass, glrUv and glrPid packed in one vec4 'glrA' (u, v, glass, plane id). Separate they took 4 of
// WebGL's 16 vertex attributes, and on an ot 2 room mesh (otb) with the bevel / seam / centroid / wind attributes that
// made 17: the reflection program failed to link ('Too many attributes') and drew nothing, so the 8/000 picture glass
// (ot 2 inlays) only darkened (user 2026-11-15 "more reflections on glass surfaces"). The separate ones stay for the JS.
function glrPack(g) {
  const G = g.attributes.glass, U = g.attributes.glrUv, P = g.attributes.glrPid; if (!G) return;
  const n = G.count; let A = g.attributes.glrA;
  if (!A || A.count !== n) { A = new THREE.BufferAttribute(new Float32Array(n * 4), 4); g.setAttribute('glrA', A); }
  const a = A.array;
  for (let i = 0; i < n; i++) { a[i * 4] = U ? U.array[i * 2] : 0; a[i * 4 + 1] = U ? U.array[i * 2 + 1] : 0; a[i * 4 + 2] = G.array[i]; a[i * 4 + 3] = P ? P.array[i] : 0; }
  A.needsUpdate = true;
}
// the room box (2nd..98th percentile of the room's world positions, so a parked camera dummy or a far vista quad
// does not stretch it) and the probe: the box centre, at the glass faces' mean height
function glrBox() {
  const xs = [], ys = [], zs = [], gy = [], gc = {x: 0, y: 0, z: 0, n: 0};
  const v = new THREE.Vector3();
  for (const m of meshes) {
    m.updateMatrixWorld(true);
    const P = m.geometry.attributes.position, G = m.geometry.attributes.glass;
    const step = Math.max(1, Math.floor(P.count / 4000));
    for (let i = 0; i < P.count; i += step) { v.fromBufferAttribute(P, i).applyMatrix4(m.matrixWorld); xs.push(v.x); ys.push(v.y); zs.push(v.z); }
    if (G) for (let i = 0; i < P.count; i++) if (G.array[i] > 0.5) { v.fromBufferAttribute(P, i).applyMatrix4(m.matrixWorld); gy.push(v.y); gc.x += v.x; gc.y += v.y; gc.z += v.z; gc.n++; }
  }
  const q = (a, f) => { const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.max(0, Math.round(f * (s.length - 1))))]; };
  const mn = new THREE.Vector3(q(xs, 0.02), q(ys, 0.02), q(zs, 0.02)), mx = new THREE.Vector3(q(xs, 0.98), q(ys, 0.98), q(zs, 0.98));
  const c = mn.clone().add(mx).multiplyScalar(0.5);
  if (gy.length) c.y = gy.reduce((s, y) => s + y, 0) / gy.length;
  return {mn, mx, c, g: gc.n ? new THREE.Vector3(gc.x / gc.n, gc.y / gc.n, gc.z / gc.n) : c.clone()};
}

// Cube maps come from files: models/glass/<ROOM>.cube.png (the 6 faces in one strip, +x -x +y -y +z -z, each face
// upright as its camera saw it) + <ROOM>.json (size, probe, box). They are baked once in a visible page by glrExport /
// glrBakeAll (dev/glass_bake.js), never per load. A room with glass and no file falls back to an in-page bake
// (GLR.stats.src = 'page bake (fallback)').
// The faces are rendered with six plain 90-degree cameras into a 2D target, not THREE.CubeCamera: in this viewer the
// CubeCamera bake came out black on most faces (2026-11-01, B_13B: the windows went dark at 70%); the same cameras one
// by one into a 2D target render every face (C_0AD: all six faces 100% covered).
const GLR_FACES = [[1, 0, 0, 0, -1, 0], [-1, 0, 0, 0, -1, 0], [0, 1, 0, 0, 0, 1], [0, -1, 0, 0, 0, -1], [0, 0, 1, 0, -1, 0], [0, 0, -1, 0, -1, 0]];
function glrBakeSoon(id) {
  const C = GLR.cache.get(id);
  if (C) { if (C.tex) glrUse(C); return; }
  if (GLR.pending) return;
  GLR.cache.set(id, {loading: 1});
  GLR.pending = 1;
  glrLoad(id).then(C => {
    GLR.pending = 0;
    if (C) { C.src = 'file'; glrKeep(id, C); if (cur && cur.d && cur.d.id === id) glrUse(C); return; }
    GLR.cache.delete(id);
    setTimeout(() => {   // no file: bake here, after the room's first pose (catShowFrame) and texture upload
      if (!cur || !cur.d || cur.d.id !== id) { if (cur && cur.d) glrSetup(); return; }
      try { const B = glrBake(id); B.src = 'page bake (fallback)'; glrKeep(id, B); glrUse(B);
            console.info('glass: no models/glass/' + id + '.cube.png, baked in the page (fallback)'); }
      catch (e) { console.warn('glass bake', e); }
    }, 250);
  });
}
function glrUse(C) {
  GLR.stats.src = C.src; GLR.stats.ms = +C.ms.toFixed(1);
  GLR.uCube.value = C.tex; GLR.uMin.value.copy(C.mn); GLR.uMax.value.copy(C.mx); GLR.uProbe.value.copy(C.c);
}
function glrKeep(id, C) {
  GLR.cache.set(id, C);
  while (GLR.cache.size > GLR.max) { const k = GLR.cache.keys().next().value, o = GLR.cache.get(k); if (o.tex) o.tex.dispose(); GLR.cache.delete(k); }
}
function glrCubeOf(faces) {   // 6 upright canvases -> a cube texture (rows flipped back to GL order, sampled as rendered)
  const S = faces[0].width;
  const img = faces.map(f => { const c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d');
                               x.translate(0, S); x.scale(1, -1); x.drawImage(f, 0, 0); return c; });
  const t = new THREE.CubeTexture(img);
  t.format = THREE.RGBAFormat; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
async function glrLoad(id) {
  const t0 = performance.now();
  try {
    const r = await fetch('models/glass/' + id + '.json', {cache: 'no-store'});
    if (!r.ok) return null;
    const J = await r.json();
    const im = new Image(); im.src = 'models/glass/' + id + '.cube.png?v=' + (J.stamp || 0);
    await im.decode();
    const S = J.size, faces = [];
    for (let f = 0; f < 6; f++) { const c = document.createElement('canvas'); c.width = c.height = S; c.getContext('2d').drawImage(im, f * S, 0, S, S, 0, 0, S, S); faces.push(c); }
    return {tex: glrCubeOf(faces), mn: new THREE.Vector3().fromArray(J.boxMin), mx: new THREE.Vector3().fromArray(J.boxMax),
            c: new THREE.Vector3().fromArray(J.probe), ms: performance.now() - t0, J};
  } catch (e) { return null; }
}
// renders the room's six faces from the probe; returns upright canvases + the box
// The probe has to stand inside the room: the box centre of an L-shaped corridor is behind its walls (B_13B: four of
// six faces black, the windows went dark). Candidates: the box centre, and points 1, 2.5 and 4 m from the glass centroid
// along each axis (at the glass's mean height); each is rendered at 32 px and the one that sees the most room (lit
// pixels over the six faces) wins, the box centre on a tie.
function glrFaces(S) {
  const B = glrBox();
  const span = B.mx.clone().sub(B.mn).length();
  const cam = new THREE.PerspectiveCamera(90, 1, 10, Math.max(60000, span * 2));
  const rt = new THREE.WebGLRenderTarget(S, S, {format: THREE.RGBAFormat, depthBuffer: true, stencilBuffer: true});
  const rt0 = new THREE.WebGLRenderTarget(32, 32, {format: THREE.RGBAFormat, depthBuffer: true, stencilBuffer: true});
  // only the room: hide everything else in the scene and under root, and the meshes' own overlays (not the blended twins)
  const hid = [];
  const hide = o => { if (o.visible) { o.visible = false; hid.push(o); } };
  for (const o of scene.children) if (o !== root) hide(o);
  for (const o of root.children) if (!meshes.includes(o)) hide(o);
  for (const m of meshes) for (const o of m.children) if (o !== m.userData.twin) hide(o);
  const show = [];
  if (!root.visible) { root.visible = true; show.push(root); }
  for (const m of meshes) if (!m.visible) { m.visible = true; show.push(m); }
  const bg = scene.background, prev = renderer.getRenderTarget(), xr = renderer.xr.enabled;
  const px = new Uint8Array(S * S * 4), faces = [];
  renderer.xr.enabled = false;
  try {
    const p0 = new Uint8Array(32 * 32 * 4);
    const seen = P => { let n = 0; cam.position.copy(P);
      for (const d of GLR_FACES) { cam.up.set(d[3], d[4], d[5]); cam.lookAt(P.x + d[0], P.y + d[1], P.z + d[2]); cam.updateMatrixWorld();
        renderer.setRenderTarget(rt0); renderer.clear(); renderer.render(scene, cam); renderer.readRenderTargetPixels(rt0, 0, 0, 32, 32, p0);
        for (let i = 0; i < p0.length; i += 4) if (p0[i] + p0[i + 1] + p0[i + 2] > 6) n++; }
      return n / (6 * 32 * 32); };
    const cand = [B.c.clone()];
    for (const dd of [1000, 2500, 4000]) for (const ax of ['x', 'z', 'y']) for (const sg of [1, -1]) {
      const P = B.g.clone(); P.y = B.c.y; P[ax] += sg * dd;
      if (P.x > B.mn.x && P.x < B.mx.x && P.y > B.mn.y && P.y < B.mx.y && P.z > B.mn.z && P.z < B.mx.z) cand.push(P); }
    let best = -1;
    for (const P of cand) { const k = seen(P); if (k > best + 1e-3) { best = k; B.c = P; } }
    B.seen = +best.toFixed(3); B.cands = cand.length;
    for (const d of GLR_FACES) {
      cam.position.copy(B.c); cam.up.set(d[3], d[4], d[5]); cam.lookAt(B.c.x + d[0], B.c.y + d[1], B.c.z + d[2]); cam.updateMatrixWorld();
      renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam);
      renderer.readRenderTargetPixels(rt, 0, 0, S, S, px);
      const c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d'), im = x.createImageData(S, S);
      for (let y = 0; y < S; y++) im.data.set(px.subarray((S - 1 - y) * S * 4, (S - y) * S * 4), y * S * 4);   // GL rows are bottom-up
      for (let i = 3; i < im.data.length; i += 4) im.data[i] = 255;
      x.putImageData(im, 0, 0); faces.push(c);
    }
  } finally {
    renderer.setRenderTarget(prev); renderer.xr.enabled = xr; rt.dispose(); rt0.dispose();
    scene.background = bg;
    for (const o of hid) o.visible = true;
    for (const o of show) o.visible = false;
  }
  return {faces, B};
}
function glrBake(id) {
  const t0 = performance.now();
  const F = glrFaces(GLR.size);
  return {tex: glrCubeOf(F.faces), mn: F.B.mn, mx: F.B.mx, c: F.B.c, ms: performance.now() - t0, faces: F.faces};
}
// one room's files: {png: data URL of the 6-face strip, json}; dev/glass_bake.js writes them
function glrExport(id) {
  const t0 = performance.now();
  const F = glrFaces(GLR.size), S = GLR.size;
  const c = document.createElement('canvas'); c.width = S * 6; c.height = S;
  const x = c.getContext('2d'); F.faces.forEach((f, i) => x.drawImage(f, i * S, 0));
  const r = v => v.toArray().map(n => Math.round(n * 10) / 10);
  const json = {room: id, size: S, faces: '+x -x +y -y +z -z, left to right, each upright as its camera saw it (up = -y; +y face up = +z, -y face up = -z)',
                probe: r(F.B.c), probeSees: F.B.seen, probeCandidates: F.B.cands, boxMin: r(F.B.mn), boxMax: r(F.B.mx), glassFaces: GLR.stats.faces, bakeMs: +(performance.now() - t0).toFixed(1),
                stamp: Date.now(), made: 'glassrefl.js glrExport in the viewer page (not the game)'};
  return {png: c.toDataURL('image/png'), json};
}

// ---- planar mode ----
// the glass faces of one mesh grouped into planes: world normal (sign fixed: largest component positive) within 2.5
// degrees and offset within 30 units = one plane; writes a per-vertex 'glrPid' (global plane id) and returns the planes
GLR.pidNext = 1;
// onePlane (GLASS_PAINT entry .onePlane, NOT THE GAME; user 2026-11-29 "now front and back windshields"): a bent pane
// (the van's windshield: 4 triangles, 4 raw planes up to 15 deg apart) is one mirror about its area-weighted mean plane,
// so it takes one of the GLR.pMax slots instead of losing to the big side windows. Key = entry * 100 + the pane rect
// nearest the triangle's centre (page texels), so edge slivers outside every rect join their pane. null = normal faces.
function glrOnePlaneKey(g, i0, i1, i2) {
  const UV = g.attributes.glrUv, G = g.attributes.glass; if (!UV || !G || G.array[i0] < 8.5 || !cur || !cur.d) return null;
  const uc = (UV.getX(i0) + UV.getX(i1) + UV.getX(i2)) / 3, vc = (UV.getY(i0) + UV.getY(i1) + UV.getY(i2)) / 3;
  const e = Math.floor(uc / 256), E = (GLASS_PAINT[cur.d.id] || [])[e]; if (!E || !E.onePlane) return null;
  const u = uc - e * 256; let best = 0, bd = 1e9;
  E.panes.forEach((r, k) => { const dx = Math.max(r[0] - u, 0, u - r[2]), dy = Math.max(r[1] - vc, 0, vc - r[3]), dd = dx * dx + dy * dy; if (dd < bd) { bd = dd; best = k; } });
  GLR.opIn = bd === 0;   // the centre inside its rect: only those faces set the mean normal (edge slivers face sideways)
  return e * 100 + best;
}
// Per-room planar-reflection rules (NOT THE GAME, the game draws no reflection anywhere).
//   skip: 'slope' = glass faces that are not axis-aligned (|n| max component < 0.99) get no reflection; they keep plane
//         id 0, so the overlay discards them (the game's glass alone).
//   k: reflection weight multiplier (with the room dark, glrRk).
// C/1C2: user 2026-12-01 ("this reflection shouldn't happen" on the skylight; a day-1 try skipped the horizontal glass),
// then 2026-12-02: "make the reflections subtle, use all glass panels but exclude reflections from the angled one" =
// the sloped strip (meshes[2] faces 8, 9, 12, 13, n 0,0.83,-0.55) skipped, the skylight + glass walls kept at k 0.5;
// then "make it even more subtle" -> k 0.25; then "now add same strength reflection to angled one" -> no skip, all
// glass at k 0.25 ('slope' kept as an option for other rooms).
//   merge: {deg, d} = glrMerge tolerances for the room (default 1 deg / 2 units). C/1C2, user 2026-12-02: "take the ceiling
//   ones as one unit and the wall ones as the second unit": 35 deg / 1100 joins the skylight (y -3000) and the angled
//   strip (34 deg off, its far edge 1000 below) into one ceiling unit mirrored about the skylight (the larger); the z 0
//   glass wall stays its own unit (90 deg). The z -12000 pair is parallel to that wall but 12000 away: one picture for
//   both would show the wrong scene in one of them, so it stays separate (no pop: up to 4 planes are drawn).
const GLR_ROOM_RULE = {ROOM_C_1C2: {k: 0.25, merge: {deg: 35, d: 1100}}};
const glrRule = () => (typeof cur !== 'undefined' && cur && cur.d && GLR_ROOM_RULE[cur.d.id]) || {};
function glrPlanesOf(m, g) {
  // the parents too (root's game -> world flip): on a fresh page load glrSetup runs before the first frame has updated
  // root.matrixWorld, and updateMatrixWorld alone read the stale identity, so every plane came out in game space
  // (y -2065, z flipped in C/0AD) and no pane was ever picked (2026-11-08)
  m.updateWorldMatrix(true, false);
  const P = g.attributes.position, G = g.attributes.glass, I = g.index ? g.index.array : null;
  const nTri = (I ? I.length : P.count) / 3, vi = k => (I ? I[k] : k);
  const pid = new Float32Array(P.count), planes = [], noSlope = glrRule().skip === 'slope';
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (let t = 0; t < nTri; t++) {
    const i0 = vi(t * 3), i1 = vi(t * 3 + 1), i2 = vi(t * 3 + 2);
    if (G.array[i0] < 0.5) continue;
    a.fromBufferAttribute(P, i0).applyMatrix4(m.matrixWorld); b.fromBufferAttribute(P, i1).applyMatrix4(m.matrixWorld); c.fromBufferAttribute(P, i2).applyMatrix4(m.matrixWorld);
    n.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
    const area = n.length() / 2; if (area < 1) continue;
    n.normalize();
    if (noSlope && Math.max(Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)) < 0.99) continue;   // GLR_ROOM_RULE skip
    const ax = Math.abs(n.x) >= Math.abs(n.y) && Math.abs(n.x) >= Math.abs(n.z) ? n.x : Math.abs(n.y) >= Math.abs(n.z) ? n.y : n.z;
    if (ax < 0) n.negate();
    const d = n.dot(a), key = glrOnePlaneKey(g, i0, i1, i2);
    let pl = key !== null ? planes.find(q => q.key === key)
      : planes.find(q => q.key === undefined && q.n.dot(n) > 0.99999 && Math.abs(q.d - d) < 2);   // raw planes; glrMerge joins them
    if (!pl) { pl = {id: GLR.pidNext++, n: n.clone(), d, area: 0, pts: [], c: new THREE.Vector3()}; if (key !== null) { pl.key = key; pl.nS = new THREE.Vector3(); } planes.push(pl); }
    if (pl.nS && GLR.opIn) pl.nS.addScaledVector(n, area);
    pl.area += area; pl.pts.push(a.clone(), b.clone(), c.clone()); pl.c.addScaledVector(a, area).addScaledVector(b, area).addScaledVector(c, area);
    pid[i0] = pid[i1] = pid[i2] = pl.id;
    if (G.array[i0] > 8.5) pl.paint = 1;   // painted glass (GLASS_PAINT mirror): no occluders in its pass (glrPlanarOne)
  }
  for (const pl of planes) {
    pl.c.multiplyScalar(1 / (3 * pl.area));
    if (pl.nS && pl.nS.lengthSq() > 0) { pl.n.copy(pl.nS).normalize(); pl.d = pl.n.dot(pl.c); }   // onePlane: the area-weighted mean plane
    // the plane's outline for the on-screen size: the 8 corners of its points' bounding box (enough for flat panes)
    const bb = new THREE.Box3().setFromPoints(pl.pts); pl.box = [];
    for (let k = 0; k < 8; k++) pl.box.push(new THREE.Vector3(k & 1 ? bb.max.x : bb.min.x, k & 2 ? bb.max.y : bb.min.y, k & 4 ? bb.max.z : bb.min.z));
  }
  g.setAttribute('glrPid', new THREE.BufferAttribute(pid, 1));
  g.userData.glrPid0 = pid.slice();   // the raw ids; glrMerge writes the group ids into glrPid
  return planes;
}

function glrPlanarMaterial(otv) {
  if (!GLR.uP) {
    GLR.uP = {value: new THREE.Vector4(-1, -1, -1, -1)};
    GLR.uT = [0, 1, 2, 3].map(() => ({value: null})); GLR.uM = [0, 1, 2, 3].map(() => ({value: new THREE.Matrix4()}));
    GLR.uT0 = GLR.uT[0]; GLR.uT1 = GLR.uT[1]; GLR.uM0 = GLR.uM[0]; GLR.uM1 = GLR.uM[1];
    GLR.uPl = {value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, 0, 0))};   // each slot's mirror plane (n, d)
  }
  // premultiplied (ONE, ONE_MINUS_SRC_ALPHA): alpha 0 = the old additive result exactly (linear output, no tone map),
  // alpha a = a painted pane's mix share (glrPm)
  const M = new THREE.MeshBasicMaterial({map: cur.tex, transparent: true, depthWrite: false, blending: THREE.CustomBlending,
                                         blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
                                         side: THREE.DoubleSide, alphaTest: 0});
  M.extensions = {derivatives: true};
  M.userData.glr = 1;
  M.onBeforeCompile = sh => {
    otv(sh);
    Object.assign(sh.uniforms, {glrPids: GLR.uP, glrT0: GLR.uT[0], glrT1: GLR.uT[1], glrT2: GLR.uT[2], glrT3: GLR.uT[3], glrM0: GLR.uM[0], glrM1: GLR.uM[1], glrM2: GLR.uM[2], glrM3: GLR.uM[3], glrPl: GLR.uPl, glrK: GLR.uK, glrHole: glrHoleU(), glrRk: glrRkU(), glrPane: glrPaneU(), glrPaneP: glrPanePU(), glrPk: glrPkU(), glrPm: glrPmU()});
    sh.vertexShader = GLR_PANE_VDECL + 'varying float vGlass;\nvarying float vPid;\nvarying vec3 vGlrW;\n' +
      sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlass = glrA.z;\nvGlrUv = glrA.xy;\nvPid = glrA.w;\nvGlrW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = GLR_PANE_DECL + 'uniform sampler2D glrT0, glrT1, glrT2, glrT3;\nuniform mat4 glrM0, glrM1, glrM2, glrM3;\nuniform vec4 glrPl[4];\nuniform vec4 glrPids;\nuniform vec3 glrK;\nuniform vec3 glrHole[4];\nuniform float glrRk;\nvarying float vGlass;\nvarying float vPid;\nvarying vec3 vGlrW;\n' +
      sh.fragmentShader.replace('#include <alphatest_fragment>', `
	${GLR_SEL_GLSL}   // the STP (blended) texels of glass faces, or a painted pane${GLR_HOLE_GLSL}
	vec3 glrE;
	// the look-up point: where the eye ray through this fragment meets its unit's mirror plane. On a pane of that plane it
	// is the fragment itself; on a merged pane at an angle (C/1C2: the strip in the skylight unit) it continues the unit's
	// picture across it (the fragment's own position fell outside the picture up close: 0 lit pixels at the corner)
	int glrS = abs(vPid - glrPids.x) < 0.5 ? 0 : abs(vPid - glrPids.y) < 0.5 ? 1 : abs(vPid - glrPids.z) < 0.5 ? 2 : abs(vPid - glrPids.w) < 0.5 ? 3 : -1;
	if (glrS < 0) discard;   // a plane not rendered this frame: the game's glass alone
	vec4 glrQp = glrS == 0 ? glrPl[0] : glrS == 1 ? glrPl[1] : glrS == 2 ? glrPl[2] : glrPl[3];
	vec3 glrRd = vGlrW - cameraPosition; float glrDn = dot(glrQp.xyz, glrRd);
	vec3 glrLp = vGlrW;
	if (abs(glrDn) > 1e-6) { float glrT = (glrQp.w - dot(glrQp.xyz, cameraPosition)) / glrDn; if (glrT > 0.0) glrLp = cameraPosition + glrRd * glrT; }
	if (glrS == 0) { vec4 q = glrM0 * vec4(glrLp, 1.0); glrE = texture2D(glrT0, q.xy / q.w).rgb; }
	else if (glrS == 1) { vec4 q = glrM1 * vec4(glrLp, 1.0); glrE = texture2D(glrT1, q.xy / q.w).rgb; }
	else if (glrS == 2) { vec4 q = glrM2 * vec4(glrLp, 1.0); glrE = texture2D(glrT2, q.xy / q.w).rgb; }
	else { vec4 q = glrM3 * vec4(glrLp, 1.0); glrE = texture2D(glrT3, q.xy / q.w).rgb; }
	vec3 glrN = normalize(cross(dFdx(vGlrW), dFdy(vGlrW)));
	vec3 glrV = normalize(cameraPosition - vGlrW);
	float glrC = abs(dot(glrN, glrV));
	// tinted and darkened by the glass texel (its hue, at 80% brightness) so it reads as glass, not a mirror
	vec3 glrH = diffuseColor.rgb / max(max(diffuseColor.r, diffuseColor.g), max(diffuseColor.b, 0.05));
	glrE *= mix(vec3(1.0), glrH, 0.35);
	float glrFr = glrRk * min(1.0, glrK.x * (vGlass > 8.5 ? glrPkL : 1.0) * (1.0 + ${(GLR.k1 / 0.15).toFixed(3)} * pow(1.0 - glrC, 5.0)));
	if (glrFr <= 0.0) discard;
	float glrMx = (vGlass > 8.5 && glrPmL > 0.0) ? min(0.9, glrPmL * glrFr / 0.15) : 0.0;
	diffuseColor = glrMx > 0.0 ? vec4(glrE * glrMx, glrMx) : vec4(glrE * glrFr, 0.0);`)
      .replace('#include <output_fragment>', 'outgoingLight = diffuseColor.rgb;\n#include <output_fragment>');
  };
  M.customProgramCacheKey = () => 'glrP' + (otv.on ? 1 : 0) + (otv.w ? 'w' : '');
  return M;
}

// The mirrored picture shows only what the game shows: the viewer's own helpers are hidden for it (user 2026-11-01:
// the talk bubbles / entry figures / item cubes of the annotation layer showed in the C/0AD panels). Hidden: the grid,
// the annotation layer (labels, door posts, speech bubbles, arrows, entry figures, pick discs: evAnno), the cut-room
// drawings (evCutG), the player cone, the lure box, the zombie path lines, the normal lines, the cutscene editor's
// camera helper and path, the wireframe overlays, and the glass overlays themselves. Kept: room, actors, props, game
// effects (fx, candles, shadows, pools, bullet holes), the mods' models.
function glrHelpers() {
  const L = [];
  const h = o => { if (o && o.visible) { o.visible = false; L.push(o); } };
  if (typeof grid !== 'undefined') h(grid);
  if (typeof evAnno !== 'undefined') h(evAnno);
  if (typeof evCutG !== 'undefined') h(evCutG);
  if (typeof evPlayer !== 'undefined' && evPlayer) h(evPlayer.m);
  if (typeof lure !== 'undefined') h(lure.m);
  if (typeof ZN !== 'undefined' && ZN.lines) for (const ln of ZN.lines.values()) h(ln);
  if (typeof normalLines !== 'undefined') h(normalLines);
  if (typeof CE !== 'undefined' && CE) { h(CE.helper); h(CE.path); }
  for (const m of glrMeshes()) { h(m.userData.glrOv); h(m.userData.glrDk); h(m.userData.glrDk2); h(m.userData.wov); }
  if (document.getElementById('wireov') && document.getElementById('wireov').checked)
    root.traverse(o => { if (o.userData && o.userData.wov) h(o.userData.wov); });
  return L;
}
// per frame, before the main render: choose the planes and render their mirrored pictures
GLR.v = {cw: new THREE.Vector3(), rp: new THREE.Vector3(), view: new THREE.Vector3(), look: new THREE.Vector3(), tgt: new THREE.Vector3(),
         rot: new THREE.Matrix4(), n: new THREE.Vector3(), pl: new THREE.Plane(), clip: new THREE.Vector4(), q: new THREE.Vector4(),
         ndc: new THREE.Vector3(), sz: new THREE.Vector2()};
GLR.vcam = new THREE.PerspectiveCamera();
function glrScreenArea(pl, cam) {   // fraction of the screen the plane's box covers (box clipped at the near plane)
  const R = GLR.v.r0 || (GLR.v.r0 = [0, 0, 0, 0]);
  return glrNdcRect(pl, cam, R) ? (R[2] - R[0]) * (R[3] - R[1]) / 4 : 0;
}
// the NDC rectangle [x0, y0, x1, y1] (clamped to the screen) of the plane's box seen by cam; 0 when it is off screen
function glrNdcRect(pl, cam, R) {
  const V = GLR.v, E = GLR.edges, near = cam.near * 1.01;
  const vs = V.vs || (V.vs = [0, 1, 2, 3, 4, 5, 6, 7].map(() => new THREE.Vector3()));
  for (let k = 0; k < 8; k++) vs[k].copy(pl.box[k]).applyMatrix4(cam.matrixWorldInverse);
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, any = 0;
  const add = v => { V.ndc.copy(v).applyMatrix4(cam.projectionMatrix); any = 1;
    x0 = Math.min(x0, V.ndc.x); y0 = Math.min(y0, V.ndc.y); x1 = Math.max(x1, V.ndc.x); y1 = Math.max(y1, V.ndc.y); };
  for (let k = 0; k < 8; k++) if (vs[k].z <= -near) add(vs[k]);
  for (const [i, j] of E) {   // an edge crossing the near plane adds its crossing point
    const a = vs[i], b = vs[j];
    if ((a.z <= -near) !== (b.z <= -near)) { const t = (-near - a.z) / (b.z - a.z); add(V.look.copy(a).lerp(b, t)); }
  }
  if (!any) return 0;
  x0 = Math.max(-1, x0); y0 = Math.max(-1, y0); x1 = Math.min(1, x1); y1 = Math.min(1, y1);
  if (!(x1 > x0 && y1 > y0)) return 0;
  R[0] = x0; R[1] = y0; R[2] = x1; R[3] = y1;
  return 1;
}
GLR.edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
function glrSlot(k) {
  renderer.getDrawingBufferSize(GLR.v.sz);
  // in a headset the picture is the eye's, not the page canvas's (Quest: canvas 978 x 550, eye 1440 x 1584, so 'low' gave
  // 342 x 193 reflections; user 2026-12-04 "I want full resolution reflections"), at the F10 VR reflection resolution
  let sc = GLR.pScale;
  const xs = renderer.xr && renderer.xr.isPresenting && renderer.xr.getSession && renderer.xr.getSession(), bl = xs && xs.renderState.baseLayer;
  if (bl) { GLR.v.sz.set(bl.framebufferWidth / 2, bl.framebufferHeight); sc = (typeof XR !== 'undefined' && XR.cfg.reflRes != null ? XR.cfg.reflRes : 100) / 100; }
  const w = Math.max(16, Math.round(GLR.v.sz.x * sc)), h = Math.max(16, Math.round(GLR.v.sz.y * sc));
  let rt = GLR.slots[k];
  if (!rt) rt = GLR.slots[k] = new THREE.WebGLRenderTarget(w, h, {minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
                                                                    format: THREE.RGBAFormat, depthBuffer: true, stencilBuffer: true});
  else if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
  return rt;
}
// the mirrored picture of the scene about plane pl, seen from cam, into rt; texture matrix into tm (Reflector, r128)
function glrMirror(pl, cam, rt, tm) {
  const V = GLR.v, vc = GLR.vcam;
  V.cw.setFromMatrixPosition(cam.matrixWorld);
  V.n.copy(pl.n);
  V.rp.copy(pl.c);
  if (V.view.subVectors(V.rp, V.cw).dot(V.n) > 0) V.n.negate();   // the side the camera is on
  V.view.reflect(V.n).negate().add(V.rp);
  V.rot.extractRotation(cam.matrixWorld);
  V.look.set(0, 0, -1).applyMatrix4(V.rot).add(V.cw);
  V.tgt.subVectors(V.rp, V.look).reflect(V.n).negate().add(V.rp);
  vc.position.copy(V.view);
  vc.up.set(0, 1, 0).applyMatrix4(V.rot).reflect(V.n);
  vc.lookAt(V.tgt);
  vc.near = cam.near; vc.far = cam.far;
  vc.updateMatrixWorld();
  vc.projectionMatrix.copy(cam.projectionMatrix);
  vc.projectionMatrixInverse.copy(cam.projectionMatrixInverse);
  tm.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  tm.multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);
  // the pane's rectangle in the mirrored picture: its box seen by the mirror camera (plain projection, before the
  // oblique edit; the shader looks up tm x world position of glass fragments, all inside the box, so inside this rect)
  const R = V.rect || (V.rect = [0, 0, 0, 0]);
  // a unit with an angled member (pl.deg > 1) looks its picture up beyond its box (the eye ray carried on to the plane),
  // so it draws the whole picture
  const clip = GLR.pClip && !(pl.deg > 1) && glrNdcRect(pl, vc, R);
  // oblique near plane = the glass, so nothing on the camera's side of it gets into the picture.
  // General form (Lengyel): q = P^-1 x (sign cx, sign cy, 1, 1), row 3 = clip x 2 / (clip . q) - row 4. The short
  // form used before (q.z = -1, e[10] = clip.z + 1) holds only for a plain perspective matrix (row 4 = 0, 0, -1, 0).
  // In the headset the eye projection is P x S(1/1000) (xr.js xrUnits, row 4 = 0, 0, -0.001, 0), and the short form
  // put every vertex of the mirror pass at NDC z -1000: the picture stayed cleared, so the glass added black (user
  // 2026-11-25: no reflections in VR). Same numbers as before on the desktop.
  V.pl.setFromNormalAndCoplanarPoint(V.n, V.rp).applyMatrix4(vc.matrixWorldInverse);
  V.clip.set(V.pl.normal.x, V.pl.normal.y, V.pl.normal.z, V.pl.constant);
  const e = vc.projectionMatrix.elements, Pi = V.pi || (V.pi = new THREE.Matrix4());
  Pi.copy(vc.projectionMatrix).invert();
  V.q.set(Math.sign(V.clip.x), Math.sign(V.clip.y), 1, 1).applyMatrix4(Pi);
  V.clip.multiplyScalar(2 / V.clip.dot(V.q));
  e[2] = V.clip.x - e[3]; e[6] = V.clip.y - e[7]; e[10] = V.clip.z - e[11]; e[14] = V.clip.w - e[15];
  // only that rectangle (+2 px for the bilinear lookups at its edge) is cleared and drawn (scissor), and only what
  // can land in it is drawn: objects whose bounding sphere is outside the rectangle's sub-frustum (built from the
  // oblique projection, so it is exactly the volume the render clips to) are hidden for the pass
  const cull = V.cull || (V.cull = []);
  cull.length = 0;
  if (clip) {
    const W = rt.width, H = rt.height, pad = 2;
    const px0 = Math.max(0, Math.floor((R[0] + 1) / 2 * W) - pad), px1 = Math.min(W, Math.ceil((R[2] + 1) / 2 * W) + pad);
    const py0 = Math.max(0, Math.floor((R[1] + 1) / 2 * H) - pad), py1 = Math.min(H, Math.ceil((R[3] + 1) / 2 * H) + pad);
    rt.scissor.set(px0, py0, px1 - px0, py1 - py0); rt.scissorTest = true;
    const x0 = px0 / W * 2 - 1, x1 = px1 / W * 2 - 1, y0 = py0 / H * 2 - 1, y1 = py1 / H * 2 - 1;
    const sx = (x1 - x0) / 2, sy = (y1 - y0) / 2, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const M = V.cm || (V.cm = new THREE.Matrix4()), F = V.fr || (V.fr = new THREE.Frustum());
    M.set(1 / sx, 0, 0, -cx / sx, 0, 1 / sy, 0, -cy / sy, 0, 0, 1, 0, 0, 0, 0, 1).multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);
    F.setFromProjectionMatrix(M);
    scene.traverseVisible(o => {
      if (!o.frustumCulled || o === scene) return;
      if ((o.isMesh || o.isLine || o.isPoints) ? !F.intersectsObject(o) : o.isSprite ? !F.intersectsSprite(o) : false) cull.push(o);
    });
    for (const o of cull) o.visible = false;
  } else rt.scissorTest = false;
  const prev = renderer.getRenderTarget(), ac = renderer.autoClear, cp = renderer.clippingPlanes;
  renderer.autoClear = true;
  try {
    if (GLR.uSelf) GLR.uSelf.value = pl.id;   // the other panes occlude, this one does not (glrOccMaterial)
    // a painted mirror (C_37C, user 2026-11-25 "can't see through window glass behind me"): the room's windows stay glass
    // in its picture; the occluders are only for window-vs-window (each side reflects its own side)
    glrOccShow(!pl.paint);
    renderer.clippingPlanes = glrCornerClips(pl, V.cw);
    // Ark's head in the mirror (user 2026-12-03, C/37C: "I can see the body but no head"): first person folds the Head bone
    // to 0.001 (vrbody.js, the view is inside it); the mirror's camera is not, so the head is full size for this pass only
    const hd = typeof VRB !== 'undefined' && VRB.bones && VRB.bones.Head, hs = hd ? hd.scale.x : 1;
    if (hd && hs < 0.01) { hd.scale.setScalar(1); hd.updateMatrixWorld(true); }
    renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, vc);
    if (hd && hs < 0.01) { hd.scale.setScalar(hs); hd.updateMatrixWorld(true); }
    const S = GLR.pstat; S.draws = (S.draws || 0) + renderer.info.render.calls; S.culled = (S.culled || 0) + cull.length;
    S.rectPx = (S.rectPx || 0) + (clip ? rt.scissor.z * rt.scissor.w : rt.width * rt.height);
  } finally { for (const o of cull) o.visible = true; renderer.setRenderTarget(prev); renderer.autoClear = ac; renderer.clippingPlanes = cp; }
}
// Panes meeting at a corner (C/0AD: the diagonal pane and the long one, user 2026-11-08 "side A reflection looked wrong,
// it showed side B"). Seen from the room on the inner side of the corner (A), the diagonal pane's mirror picture
// looked around the corner into B. Fix: the neighbour's plane clips the picture too, keeping the camera's side, but
// only when the corner is convex on the camera's side: every corner of each pane's box lies on the camera's side of
// the other's plane (within 30 units). On the outer side (B) that test fails and nothing is added, since there the
// neighbour's plane would also cut away B's own floor beyond the corner. Neighbour = boxes within 60 units.
function glrCornerClips(pl, cw) {
  const out = GLR.cornerClips || (GLR.cornerClips = []); out.length = 0;
  if (!GLR.corner) return out;
  const side = (Q, p) => Q.n.dot(p) - Q.d, sP = Math.sign(side(pl, cw)) || 1;
  const near = (A, B) => { const a = new THREE.Box3().setFromPoints(A.box), b = new THREE.Box3().setFromPoints(B.box); return a.expandByScalar(60).intersectsBox(b); };
  for (const Q of GLR.planes) {
    if (Q === pl || Math.abs(Q.n.dot(pl.n)) > 0.999 || !near(pl, Q)) continue;
    const sQ = Math.sign(side(Q, cw)) || 1;
    if (!pl.box.every(p => side(Q, p) * sQ > -30) || !Q.box.every(p => side(pl, p) * sP > -30)) continue;
    // keep n.p > d - 4 on the camera's side. The 4-unit margin: geometry lying ON the neighbour's plane (C/1C2: the
    // ceiling frame at y -3000 and the z 0 glass wall, seen in the sloped strip's picture) sat at clip distance ~0 and
    // was cut in and out by float noise as the camera moved = speckle shimmer (user 2026-12-01; 27735 -> 0 flips)
    out.push(new THREE.Plane(Q.n.clone().multiplyScalar(sQ), -Q.d * sQ + 4));
  }
  return out;
}
// the planes for this view: in view, facing (either side: glass is two-sided), >= pMinArea of the screen, largest first
function glrPlanarPick(cam) {
  // not on a headset eye (it has a viewport and no parent): three sets only its matrix, so a recompose made it the
  // identity, which put the drawn eyes on the rig's origin (user 2026-11-25: "I'm under the floor", "cannot look around")
  if (!cam.viewport) cam.updateMatrixWorld();
  const vis = [];
  for (const pl of GLR.planes) { const a = glrScreenArea(pl, cam); if (a >= GLR.pMinArea) vis.push([a, pl]); }
  vis.sort((x, y) => y[0] - x[0]);
  GLR.pstat.vis = vis.length;
  return vis.slice(0, GLR.pMax);
}
function glrPlanarTick(cam) {
  const S = GLR.pstat;
  if (GLR.uP) GLR.uP.value.set(-1, -1, -1, -1);
  if (GLR.mode !== 'planar' || !GLR.planes.length || !glrOn() || GLR.k0 <= 0 || !GLR.uP) { S.n = 0; S.ms = 0; return; }
  const t0 = performance.now();
  S.draws = 0; S.culled = 0; S.rectPx = 0;
  const use = glrPlanarPick(cam);
  if (!use.length) { S.n = 0; S.ms = 0; return; }
  const ov = glrHelpers();   // only the game picture (and no glass overlay in its own picture)
  const xr = renderer.xr.enabled;
  GLR.inPlanar = 1; renderer.xr.enabled = false; glrOccShow(true);
  try {
    use.forEach(([a, pl], k) => {
      const rt = glrSlot(k);
      glrMirror(pl, cam, rt, GLR.uM[k].value);
      GLR.uT[k].value = rt.texture;
      GLR.uP.value.setComponent(k, pl.id); GLR.uPl.value[k].set(pl.n.x, pl.n.y, pl.n.z, pl.d);
    });
  } finally { GLR.inPlanar = 0; renderer.xr.enabled = xr; glrOccShow(false); for (const o of ov) o.visible = true; }
  S.n = use.length; S.areas = use.map(u => +u[0].toFixed(3)); S.ms = +(performance.now() - t0).toFixed(2);
}
// VR: one mirrored picture per eye. The overlay's onBeforeRender gets each eye's camera (r128 renders an ArrayCamera
// object by object, eye by eye) and swaps in that eye's pictures; the left eye uses slots 0-3, the right 4-7.
function glrPlanarEyes(xrCam) {
  const eyes = xrCam.cameras || [];
  GLR.pstat.draws = 0; GLR.pstat.culled = 0; GLR.pstat.rectPx = 0;
  GLR.eyes = eyes.map((c, i) => {
    const use = glrPlanarPick(c), out = {cam: c, pids: [-1, -1, -1, -1], tex: [null, null, null, null], pl: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], tm: [0, 1, 2, 3].map(() => new THREE.Matrix4())};
    use.forEach(([a, pl], k) => { const rt = glrSlot(i * 4 + k); glrMirror(pl, c, rt, out.tm[k]); out.tex[k] = rt.texture; out.pids[k] = pl.id; out.pl[k] = [pl.n.x, pl.n.y, pl.n.z, pl.d]; });
    return out;
  });
}
function glrEyeSwap(r, sc, cam) {
  const E = GLR.eyes && GLR.eyes.find(e => e.cam === cam); if (!E) return;
  GLR.uP.value.set(...E.pids); for (let k = 0; k < 4; k++) GLR.uPl.value[k].set(...E.pl[k]);
  for (let k = 0; k < 4; k++) { GLR.uT[k].value = E.tex[k]; GLR.uM[k].value.copy(E.tm[k]); }
}
// the main render (viewer.js loop and capture.js: renderer.render(scene, camera) to the screen) gets its planes first
if (typeof renderer !== 'undefined' && !renderer.render.glr) {
  const _r = renderer.render.bind(renderer);
  renderer.render = function (sc, cam) {
    if (!GLR.inPlanar && sc === scene && renderer.getRenderTarget() === null && GLR.planes.length && GLR.mode === 'planar') {
      try {
        if (renderer.xr.enabled && renderer.xr.isPresenting && GLR.uP && glrOn()) {
          const xc = renderer.xr.getCamera(cam);
          for (const m of glrMeshes()) { const o = m.userData.glrOv; if (o) o.onBeforeRender = glrEyeSwap; }
          const ov = glrHelpers();
          GLR.inPlanar = 1; const xr = renderer.xr.enabled; renderer.xr.enabled = false; glrOccShow(true);
          try { glrPlanarEyes(xc); } finally { GLR.inPlanar = 0; renderer.xr.enabled = xr; glrOccShow(false); for (const o of ov) o.visible = true; }
        } else glrPlanarTick(cam);
      } catch (e) { console.warn('glass planar', e); GLR.planes = []; }
    }
    return _r.apply(null, arguments);
  };
  renderer.render.glr = 1;
}

// hook: every material rebuild of the room (loadCat end, panel toggles) re-attaches the glass passes
if (typeof catApplyToggles === 'function') {
  const _glrCat = catApplyToggles;
  catApplyToggles = function () { const r = _glrCat.apply(this, arguments); try { glrSetup(); } catch (e) { console.warn('glass', e); } return r; };
}
