// Catalog models baked by export_all.py (every enemy, event actor, item and door the game loads).
// Loaded after viewer.js; hooks into its loadModel/selectClip/showFrame/applyToggles via cur.kind === 'cat'.
let catPending = null;
let catIndex = [];          // models/index.json, the whole catalog
let catTab = 'Rooms';       // the tab whose entries the Model list shows

// Fill the Model list with one tab's entries, grouped (rooms and stage sections by stage), each labelled with
// the user's name for it when there is one. Built-in models (Tyrant, Hypnos) sit in Actors.
function catFillList(keep) {
  const sel = $('model');
  sel.innerHTML = '';
  if (catTab === 'Actors') {
    const og = document.createElement('optgroup'); og.label = 'rigged models (TYRANT / HYPNOS)';
    for (const k of Object.keys(MODELS)) og.appendChild(new Option(nameOf(k) ? `${nameOf(k)}  —  ${k}` : k, k));
    if (og.childElementCount) sel.appendChild(og);
  }
  const groups = {};
  for (const r of catIndex) if (catOf(r) === catTab) (groups[groupOf(r)] = groups[groupOf(r)] || []).push(r);
  const tree = catTab === 'Rooms' ? catRoomTree(groups) : null;
  for (const g of Object.keys(groups).sort()) {
    const og = document.createElement('optgroup'); og.label = g;
    for (const r of groups[g]) {
      if (tree && tree.partOf.has(r.id)) continue;                 // listed under its room (below)
      const L = tree && tree.rooms.get(r.id);
      if (L) {                                                     // a streamed room: one entry, its parts open beneath it
        const open = keep === 'cat:' + r.id || L.parts.some(q => keep === 'cat:' + q.id);
        og.appendChild(new Option(`${open ? '▾' : '▸'} ${tabLabel(r)}  (${L.parts.length} parts)`, 'cat:' + r.id));
        if (open) for (const q of L.parts) og.appendChild(new Option(`    └ part ${tabLabel(q)}`, 'cat:' + q.id));
        continue;
      }
      const o = new Option(tabLabel(r), 'cat:' + r.id);
      if (r.cut) { o.className = 'cut'; o.title = `room ${r.cut.key}: ${cutWhy(r.cut)}`; }   // a cut room (red), last in its stage
      og.appendChild(o);
    }
    sel.appendChild(og);
  }
  if (keep && [...sel.options].some(o => o.value === keep)) sel.value = keep;
  nameBoxSync();
}

// BUGS 39: on the Rooms tab a streamed room (the game streams 1/0, 1/1, 5/0 and 6/0 from a run of STGBG sections; the
// exporter writes each section as a ROOM_<stage>_<sector> piece and the joined room as LOC_<stage>_<first>-<last>) is ONE
// entry, the joined room, standing where its first piece was. Its pieces are listed beneath it, indented, while it or one
// of them is picked; picking anything else folds them away. The Locations tab keeps the joined rooms as before.
function catRoomTree(groups) {
  const rooms = new Map(), partOf = new Set(), locs = catIndex.filter(r => r.id.startsWith('LOC_'));
  for (const g of Object.values(groups)) for (const r of g.slice()) {   // a copy: the room is spliced into g
    const m = /^ROOM_([0-9A-F]+)_([0-9A-F]+)$/.exec(r.id); if (!m) continue;
    const at = parseInt(m[2], 16);
    const L = locs.find(l => { const k = /^LOC_([0-9A-F]+)_([0-9A-F]+)-([0-9A-F]+)$/.exec(l.id);
      return k && k[1] === m[1] && at >= parseInt(k[2], 16) && at <= parseInt(k[3], 16); });
    if (!L) continue;
    partOf.add(r.id);
    if (!rooms.has(L.id)) { rooms.set(L.id, {loc: L, parts: []}); g.splice(g.indexOf(r), 0, L); }   // the room takes its first piece's place
    rooms.get(L.id).parts.push(r);
  }
  return {rooms, partOf};
}
// the list after a pick: on the Rooms tab the open streamed room follows the selection
function catTreeSync() { if (catTab === 'Rooms') catFillList($('model').value); }

function catSetTab(t, keep) {
  catTab = t;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  catFillList(keep);
}

// A tab click shows that tab's entry at once (user, 2026-10-02: no Up/Down needed to see a model): the one last
// shown there, else the first. The list alone used to change, and the old tab's model stayed on screen.
const catLast = {};
function catOpenTab(t) {
  if (t === catTab) return;
  const was = $('model').value; if (was) catLast[catTab] = was;
  catSetTab(t, catLast[t]);
  const v = $('model').value;
  if (!v || (typeof GVM !== 'undefined' && GVM.on)) return;   // game mode owns the scene
  nameBoxSync(); loadModel(v);
}

// the rename box: names whatever is selected, and (on the Rooms tab) its stage
function nameBoxSync() {
  const v = $('model').value || '', id = v.startsWith('cat:') ? v.slice(4) : v;
  $('nameId').textContent = id || '-';
  $('model').classList.toggle('cut', id.startsWith('CUT_'));   // the closed list shows a picked cut room in red too
  $('nameBox').value = nameOf(id);
  const m = /^(?:ROOM|STG|CUT)_?([0-9A-F]+)[_-]/.exec(id) || /^STG([0-9A-F]+)_/.exec(id);
  const stg = m && m[1];
  $('stageRow').style.display = stg ? '' : 'none';
  if (stg) { $('stageBox').value = nameOf(stageKey(stg)); $('stageBox').dataset.stg = stg; }
}

async function catInit() {
  await nameLoadDefaults();
  try { catIndex = await (await fetch('models/index.json', {cache: 'no-store'})).json(); } catch (e) { return; }
  // the cut rooms' empty models (cut_rooms.py) are not in index.json: they join the Rooms tab here
  await cutReady;
  for (const c of Object.values(CUT_ROOMS)) catIndex.push({id: c.id, group: `rooms, stage ${c.stage.toString(16).toUpperCase()} (cut)`, cut: c});
  const bar = $('tabs');
  for (const t of TABS) {
    const b = document.createElement('button'); b.textContent = t; b.dataset.tab = t;
    b.onclick = () => catOpenTab(t);
    bar.appendChild(b);
  }
  $('nameBox').oninput = () => {
    const v = $('model').value, id = v.startsWith('cat:') ? v.slice(4) : v;
    nameSet(id, $('nameBox').value); catFillList(v);
  };
  $('stageBox').oninput = () => {
    nameSet(stageKey($('stageBox').dataset.stg), $('stageBox').value); catFillList($('model').value);
  };
  $('namesOut').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(NAMES, null, 1)], {type: 'application/json'}));
    a.download = 'names.json'; a.click();
  };
  $('namesIn').onchange = e => {
    const f = e.target.files[0]; if (!f) return;
    f.text().then(t => { Object.assign(NAMES, JSON.parse(t)); nameSave(); catFillList($('model').value); });
  };
  catSetTab(catTab);
}

// GPU semi-transparency (tsb bits 5-6): 0 = B/2+F/2, 1 = B+F, 2 = B-F, 3 = B+F/4
const ABR = [
  {transparent: true, opacity: 0.5, blending: THREE.NormalBlending},
  {transparent: true, blending: THREE.AdditiveBlending},
  {transparent: true, blending: THREE.SubtractiveBlending},
  {transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending},
];

// Room objects that stage code moves between the two OTs at run time (+0x2A: 0 = the room OT, 2 = the actor OT): each
// gets its own mesh bucket, so catSetOt can flip it alone. 2/7 (ROOM_2_2A1) object 2, the door panel that slides up into
// the wall: STG2 800F06C0 writes +0x2A = 0 with flag 0xA6 (set by the arrival scene on its frame 111, VM
// tools/vm/bugs22/b22watch.js F112), so the wall above the doorway covers it from then on (BUGS 22; controls.js navRobjOt).
const CAT_OTSW = {ROOM_2_2A1: [2], ROOM_0_0A4: [2]};
// NOT THE GAME (option trapFloor, user 2026-11-11): 0/2 (ROOM_0_0A4) object 3, the hidden stair's trap door with its
// railing (clip 1, 231 frames, one shot after the clock winder goes back in), is ot 2: the game draws it after the room
// OT, so as it sinks its open sides and the railing's lower half show over the floor (the game's fixed camera never sees
// them). With the option it sorts with the room OT (per-pixel depth against the floor) and the floor covers what has gone
// under it. Off = the game's order.
// {section: [ot, bias step]}: the panel slides 3500 units under the floor beside the hole at the floor's own height
// (y 0, coplanar), so it takes one step behind the floor.
const CAT_OTFORCE = {ROOM_0_0A4: {2: [0, -1]}};
// NOT THE GAME: {room: {section: ot}} at load. 10/251 section 1 (STG10_251_2, the open wooden box x 439..2560, z 3999..4999)
// is ot 0, the bunk beds behind it ot 2: the game's camera never looks into the box; a free camera saw the bed rails on
// its inner walls. As ot 2 it depth-tests with the beds (its outer sides, coord 0, are ot 2 already).
// 2/4E5 (user 2026-12-01: "these doors one time animation slides them open but they are drawn on top of the floor"):
// the sliding doors (section 2 STG2_4E5_3, ot 2, tile 17) sink under the floor, which is section 1 (ot 0): ot 2 drew
// them over it. The floor section as ot 2 depth-tests them, so they go under it.
const CAT_OTFIX = {ROOM_10_251: {1: 2}, ROOM_2_4E5: {1: 2}};
const catOtForceOn = () => { const e = document.getElementById('trapFloor'); return e ? e.checked : true; };
{ const e = document.getElementById('trapFloor');
  if (e) { try { const v = localStorage.getItem('trapFloor'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('trapFloor', e.checked ? '1' : '0'); } catch (x) {} if (typeof catApplyToggles === 'function' && cur && cur.kind === 'cat') catApplyToggles(); }); } }
// Room furniture that hides actors by depth (NOT THE GAME's order; user 2026-11-02: "the furniture where candles stand
// and the candles have wrong drawing order, the wooden top should be opaque too"). The room OT is drawn before the actor
// OT, so a room-OT (ot 0) face never covers an actor (otlMark: stencil 2 skipped), right for the game's fixed cameras;
// from a free camera a zombie behind the 0/0 altar showed through its top and over the candles on it. Triangles with
// every corner inside a box here (game units, [x0, y0, z0, x1, y1, z1]) and not lying on the floor (all corners y > -50)
// draw by per-pixel depth over actors: the altar (top y -1400, x +-700, z 4250..4950) and its 3D candles.
const CAT_SOLID = {ROOM_0_000: [[-720, -1920, 4230, 720, 1, 4970]],
  // 2/567 (user 2026-12-03, face marks tris 890-917, "make solid ... the pipes on top of hypnos capsule show through in game
  // mode"): the ceiling plane y -3999 over x -10000..1999, z -6000..6000 (ot 0), so the ot 2 capsule pipes above it (y down to
  // -4500) stay behind it by depth. The box holds exactly those 28 tris.
  ROOM_2_567: [[-10010, -4009, -6010, 2009, -3989, 6010]],
  // 2/3C9 (user 2026-12-03, face marks 136 ceiling tris 432-509, 628-679, 762-763, 784-789: "make ceiling solid, it shows the
  // light fixture through it"): the ceiling plane y -4500, x 3000..10000, z 0..20000 (ot 0); the ot 2 fixture above it
  // (tris 220-225, 366-367, y -5918..-6613) drew over it. The box holds exactly those 136 tris.
  ROOM_2_3C9: [[2990, -4510, -10, 10010, -4490, 20010]]};
// C[i].sd: a roomfill face flagged solid (roomfill.js P.solid): drawn by depth alone, never dropped by the room OT stencil
// (9/0C8 alcove back wall, user 2026-11-25: "Any transparency for them is strictly forbidden")
function catSolidTri(id, C, i) {
  const B = CAT_SOLID[id]; if (!B) return false;
  const t = [C[i], C[i + 1], C[i + 2]];
  if (t.every(c => c[1] > -50)) return false;
  return B.some(b => t.every(c => c[0] >= b[0] && c[0] <= b[3] && c[1] >= b[1] && c[1] <= b[4] && c[2] >= b[2] && c[2] <= b[5]));
}
// NOT THE GAME (user 2026-11-30, 2/0DA: "the windows don't get occluded by walls"): ot 2 room faces with every corner
// inside a box here [x0, y0, z0, x1, y1, z1] are depth-tested like decals (stencil 1, their OT bias keeps them on their
// own wall) instead of drawn over the room OT. 2/0DA: the 16 tile 12 window quads at x 9000, y -9500..-5000, z 7000..20000.
const CAT_DEPTH = {ROOM_2_0DA: [[8990, -9510, 6990, 9010, -4990, 20010]]};
function catDepthTri(id, C, i) {
  const B = CAT_DEPTH[id]; if (!B) return false;
  const t = [C[i], C[i + 1], C[i + 2]];
  return B.some(b => t.every(c => c[0] >= b[0] && c[0] <= b[3] && c[1] >= b[1] && c[1] <= b[4] && c[2] >= b[2] && c[2] <= b[5]));
}
// NOT THE GAME, geometry patch (BUGS 24, user 2026-10-18: "close the red-button box's open lower edge with one polygon").
// 2/3C9's wall control box (coordinate 0, x 3000..3093, y -1736..-1279, z 18284..18739) has a front, two sides and a top
// (corners 1092-1097) but no bottom; the game has none either, and from the floor you look up into it. One quad, the
// top's mirror at y -1279/-1280 wound to face down (+y), the top's texels (tile 1, u 176..222, v 48..53, colour 53).
// Appended after the room's own corners (two triangles, the export's (v0, v1, v2) (v2, v1, v3) pair).
const CAT_PATCH = {ROOM_2_3C9: [{what: 'control box bottom (BUGS 24)', q: [
  [3000, -1280, 18284, 176, 48], [3000, -1280, 18739, 222, 48], [3092, -1279, 18284, 176, 53], [3092, -1279, 18739, 222, 53]],
  k: 0, tex: 1, rgb: 53, fl: 2}]};
// NOT THE GAME (option clubGlow, user 2026-10-20: "proper additive blending, circular shape without seeing square
// texture black corners"). The club's ceiling lamps (F/000, F/06E) are opaque modulated quads in the game (BUGS 10:
// cmd 2c, no blend, a 4bpp glow disc with near-black corners), and the blue disc's halo reaches its corners, so the
// square shows. With the option the lamp faces draw additively (black adds nothing) through a round mask.
// Per room: [tile, u0, v0, u1, v1] of the lamp texels in the export atlas; a strip of discs adds [first centre u, period].
// Found by texture (a bright centre, dark opaque corners) and checked by eye: tiles 12 white (four tints), 13 red,
// 14 blue, 15 three small red discs; F/06E has the same images at other tiles; F/0BB has none.
const CAT_GLOW = {
  ROOM_E_000: [[43, 136, 128, 197, 189]],
  ROOM_E_0B8: [[3, 0, 80, 63, 142]],   // the 6 ceiling lamp halos (tris 34-45, fl 22, square fringe 16-82), user 2026-12-02 "apply glow fix where you make rectangular glow textures round with soft falloff"
  ROOM_11_05C: [[11, 0, 0, 62, 62]],   // Subway: the lamp halos, 62-texel stepped disc (user 2026-11-14: "improve circular alpha, so that it's not square")   // the arcade's six ceiling lamp glares (additive in the game too; square fringe), user 2026-11-03
  ROOM_F_000: [[12, 64, 120, 126, 182], [13, 0, 176, 62, 237], [14, 64, 184, 125, 244], [15, 168, 224, 248, 255, 179, 28.5]],
  ROOM_F_06E: [[35, 0, 120, 63, 182], [36, 80, 176, 143, 238], [38, 0, 168, 80, 199, 11, 28]]};
function catGlowOf(id, C, i) {
  const L = CAT_GLOW[id]; if (!L) return -1;
  const us = [C[i][9], C[i + 1][9], C[i + 2][9]], vs = [C[i][10], C[i + 1][10], C[i + 2][10]];
  return L.findIndex(E => C[i][8] === E[0] && Math.min(...us) >= E[1] - 1 && Math.max(...us) <= E[3] + 1 &&
                          Math.min(...vs) >= E[2] - 1 && Math.max(...vs) <= E[4] + 1);
}
// the lamp's position inside its disc, per corner: 0..1 across the quad (or one strip period), centre 0.5
function catGlowUv(E, c) {
  return [E.length > 5 ? (c[9] - E[5]) / E[6] + 0.5 : (c[9] - E[1]) / (E[3] - E[1]), (c[10] - E[2]) / (E[4] - E[2])];
}
const catGlowOn = () => { const e = document.getElementById('clubGlow'); return e ? e.checked : true; };
{ const e = document.getElementById('clubGlow');   // (this file loads before viewer.js defines $)   // kept across reloads; a change rebuilds the room materials
  if (e) { try { const v = localStorage.getItem('clubGlow'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('clubGlow', e.checked ? '1' : '0'); } catch (x) {} if (typeof catApplyToggles === 'function' && cur && cur.kind === 'cat') catApplyToggles(); }); } }
function catPatch(id, meta) {
  const L = CAT_PATCH[id]; meta.patchNote = [];
  if (!L) return;
  for (const P of L) {
    const c = i => [P.q[i][0], P.q[i][1], P.q[i][2], P.k, 0, 0, 0, 0, P.tex, P.q[i][3], P.q[i][4], P.rgb, P.rgb, P.rgb, P.fl, -1];
    meta.patchNote.push(P.what + ': corners ' + meta.corners.length + '-' + (meta.corners.length + 5) + ' (NOT THE GAME)');
    meta.corners.push(c(0), c(1), c(2), c(2), c(1), c(3));
  }
}
// NOT THE GAME (option liftClean, default on; user 2026-11-09: "fix every elevator scene ... the floor texture switch, a
// visible gap between elevator interior model and its slapped on top floor number, plus door animations"). The nine lift
// cars (DOOR_59/5A/79/7A/A0-A4) share one layout: coord 0 the cabin (x 0..3000, y -3000..0, z -2850..0), front wall at
// z -2850 with the doorway x 750..2250 / y -2000..0, coords 1/2 the door leaves, coords 3.. the floor numbers.
// - The leaves (front face z -2750, a meeting edge at x 1500, no back) sit 100 units INSIDE the car and slide over the
//   wall panels beside the doorway; here they move 110 behind the wall plane, so the wall covers them as they open
//   (pocket doors). The left leaf only opens to -745 (x 5..755) before the game teleports it away (frame 389): its
//   travel is scaled to -750 so it is fully behind the wall when it goes (liftClip).
// - The floor-number window (x 200..550, y -3000..-2000) is a hole in the wall that only the number quad fills, and the
//   quads stop 1 unit short (x 549 / y -2999) and stand 1 unit proud (z -2849): a hairline gap and an edge. They are
//   fitted to the window, flush with the wall.
// One digit is shown at a time (frames 30, 40, ...); the others are parked 3000 above or below. Blending two baked
//   frames across that teleport slid them through the window (the flicker): catShowFrame snaps such jumps (CAT_JUMP).
const LIFT_IDS = /^DOOR_(59|5A|79|7A|A[0-4])$/;
const liftCleanOn = () => { const e = document.getElementById('liftClean'); return e ? e.checked : true; };
function liftPatch(id, meta) {
  if (!LIFT_IDS.test(id) || !liftCleanOn()) return;
  let n = 0;
  for (const c of meta.corners) {
    if (c[3] === 1 || c[3] === 2) { c[2] -= 110; n++; }
    else if (c[3] >= 3 && c[2] === -2849) { c[2] = -2850; if (c[0] === 549) c[0] = 550; if (c[1] === -2999) c[1] = -3000; n++; }
  }
  meta.patchNote.push(`lift: ${n} corners, doors behind the wall, floor number fitted to its window (NOT THE GAME)`);
}
// NOT THE GAME (user 2026-12-03, 2/567: "make hypnos floating animation a sine, the beginning and end of animation are too
// harsh, the hypnos should raise and lower with smooth transition at extremes of motion"). The game moves the capsule's
// pivot (coord 2, Hypnos = coord 3 = pivot x a constant offset, measured exact over all 60 frames) on linear keys
// (VM 2/14 object 2, BUGS 25): lift y -1980 -> -1870 -> -1980 (turns at frames 0 / 30) and a sway about z of
// 2.01 -> -0.97 -> 0.80 -> 0.00 -> 2.01 degrees (turns at 0 / 15 / 30 / 44.5), so it reversed with a jolt. Here each
// value runs between the game's own extremes at the game's own turn frames on half cosines (a sine: zero speed at every
// turn), and coord 3 is rebuilt as the eased pivot x the same offset.
// speed (user 2026-12-03: "slow down the hypnos floating by 40%"): 0.6 of the game's rate, one cycle = 60 / 0.6 = 100 frames.
// The baked clip stays 60 frames, so the pose is computed per draw (hypFloatMats, from catShowFrame) from an unwrapped
// clock: viewer mode counts the clip's ticks (+ the in-between blend), game mode takes the section's own draw count
// (GVM.rstF, as waterfx.js wfxLevel). The load step only reads the game's turn values from the untouched bake.
const HYP_FLOAT = {ROOM_2_567: {clip: 0, sec: 'STG2_567_3', piv: 2, kid: 3, speed: 0.6, lift: [0, 30, 60], sway: [0, 15, 30, 44.5, 60]}};
function hypFloatPatch(id, meta, bin) {
  const H = HYP_FLOAT[id], c = H && meta.clips && meta.clips[H.clip]; if (!c || !c.frames) return;
  const n = c.frames, nc = c.n, W = new Float32Array(bin, c.off, n * nc * 12), at = (f, k) => ((f % n) * nc + k) * 12;
  const ang = f => { const o = at(Math.floor(f), H.piv); return Math.atan2(W[o + 3], W[o]); };
  const p = at(0, H.piv), k = at(0, H.kid), dx = W[k + 9] - W[p + 9], dy = W[k + 10] - W[p + 10], a = ang(0);
  H.key = {n, x: W[p + 9], z: W[p + 11], lift: H.lift.map(f => [f, W[at(f, H.piv) + 10]]), sway: H.sway.map(f => [f, ang(f)]),
           ox: Math.cos(a) * dx + Math.sin(a) * dy, oy: -Math.sin(a) * dx + Math.cos(a) * dy};
  H.u = 0; H.f = -1;
  meta.patchNote && meta.patchNote.push('hypnos float: lift + sway on half cosines between the game\'s turns, ' + H.speed + ' x speed (NOT THE GAME)');
}
function hypFloatMats(d, mats, f) {
  const H = HYP_FLOAT[d.id], K = H && H.key; if (!K || !mats || mats.length <= H.kid) return;
  let t;
  if (typeof GVM !== 'undefined' && GVM.on) {
    const si = (d.sections || []).findIndex(s => s.id === H.sec), e = (GVM.rstF || GVM.rst || []).find(r => r[0] === si);
    if (!e) return; t = e[1];
  } else {
    if (playing && H.f >= 0) H.u += (f - H.f + K.n) % K.n; else if (!playing && f !== H.f) H.u = f;
    H.f = f; t = H.u;
    if (catBlendTo && catBlendTo.f === (f + 1) % K.n) t += catBlendTo.t;
  }
  const u = ((t * H.speed) % K.n + K.n) % K.n;
  const ease = (Q, x) => { for (let i = 0; i + 1 < Q.length; i++) if (x <= Q[i + 1][0]) {
    const [fa, va] = Q[i], [fb, vb] = Q[i + 1], w = (x - fa) / (fb - fa); return va + (vb - va) * (1 - Math.cos(Math.PI * w)) / 2; }
    return Q[Q.length - 1][1]; };
  const a = ease(K.sway, u), y = ease(K.lift, u), cs = Math.cos(a), sn = Math.sin(a);
  mats[H.piv] = new Float32Array([cs, -sn, 0, sn, cs, 0, 0, 0, 1, K.x, y, K.z]);
  mats[H.kid] = new Float32Array([cs, -sn, 0, sn, cs, 0, 0, 0, 1, K.x + cs * K.ox - sn * K.oy, y + sn * K.ox + cs * K.oy, K.z]);
}
// the left leaf's travel scaled so its open pose is fully behind the wall (a copy: clipData.W is a view on the model's bin)
function liftClip(id) {
  if (!LIFT_IDS.test(id) || !liftCleanOn() || !clipData || !clipData.W) return;
  const W = clipData.W = new Float32Array(clipData.W), nc = clipData.nc, n = clipData.n;
  for (const i of [1, 2]) {
    let m = 0;
    for (let f = 0; f < n; f++) { const x = Math.abs(W[(f * nc + i) * 12 + 9]); if (x < 1500) m = Math.max(m, x); }
    if (m > 0 && m < 750) for (let f = 0; f < n; f++) { const o = (f * nc + i) * 12 + 9; if (Math.abs(W[o]) < 1500) W[o] *= 750 / m; }
  }
}
{ const e = document.getElementById('liftClean');
  if (e) { try { const v = localStorage.getItem('liftClean'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('liftClean', e.checked ? '1' : '0'); } catch (x) {}
      if (cur && cur.kind === 'cat' && LIFT_IDS.test(cur.d.id) && typeof loadCat === 'function') loadCat(cur.d.id); }); } }
// A coord whose translation jumps this far between the two baked frames of a blend is teleported (hidden parked parts,
// the lift's floor numbers and its left leaf), not moving: it is shown at the older frame, never slid across.
const CAT_JUMP = 1500;
// Model loads are not awaited by the list (viewer.js loadModel): a pick made while an older one is still fetching used to
// lose - the older load finished last, cleared the newer model and put its own up (a room picked, then the Tyrant within
// ~0.1 s: the room came back with its markers). The newest load owns the scene; an older one returns false and the loadCat
// wrappers (events.js, fx.js, states.js, sound.js) skip their room steps for it. loadModel bumps this for built-in models.
let catLoadGen = 0;
async function loadCat(id) {
  const gen = ++catLoadGen;
  catOnce = {};
  // a folded part opened from code (a door, the level select, the URL): unfold its room so the list can show it (BUGS 39)
  { const sel = $('model'), v = 'cat:' + id;
    if (catTab === 'Rooms' && sel && ![...sel.options].some(o => o.value === v)) { catFillList(v); if ([...sel.options].some(o => o.value === v)) sel.value = v; } }
  if (typeof RO !== 'undefined' && RO.ready) await RO.ready;   // the mod index first (roomopt.js)
  if (typeof RED !== 'undefined' && RED.ready) await RED.ready;   // and the edited rooms' (cat_fbximport.js)
  if (typeof WND !== 'undefined' && WND.ready) await WND.ready;   // option windFx: the foliage tags (windfx.js)
  if (typeof TC !== 'undefined' && TC.ready) await TC.ready;   // option treeCrown: the crown masks (treecrown.js)
  if (typeof WF !== 'undefined' && WF.ready) await WF.ready;   // option wallFix: the room's fires (wallfix.js)
  if (typeof FM !== 'undefined' && FM.ready) await FM.ready;   // NOT THE GAME: hand-set face drawing modes (facemode.js)
  const base = (typeof amBase === 'function' && amBase(id)) ||   // NOT THE GAME: a remodelled actor (actormod.js, option actorMod)
    (typeof roBase === 'function' ? roBase(id) : 'models/');   // Mod: optimised rooms (roomopt.js, BUGS 42)
  const lcP = typeof lcGet === 'function' ? lcGet(id) : null;   // the room's load cache, beside the model (loadcache.js)
  const [, meta, bin] = await Promise.all([lcP, fetch(`${base}${id}.json`, {cache: 'no-store'}).then(r => r.json()),
                                         fetch(`${base}${id}.bin`, {cache: 'no-store'}).then(r => r.arrayBuffer())]);
  // the mod's upscaled atlas when that option is on and the room has one (roomopt.js roUpTex), else the 1x atlas;
  // awaited before clearScene, like the fetches, so the old room stays up while it decodes
  const P0 = meta.atlas && meta.atlas.packed;
  let txUp = P0 && typeof roUpTex === 'function' ? await roUpTex(id, P0, new Uint8Array(bin, 0, P0.S * P0.S * 4)) : null;
  if (P0 && typeof tpTex === 'function') txUp = (await tpTex(id, P0, new Uint8Array(bin, 0, P0.S * P0.S * 4), txUp)) || txUp;   // HD texture pack (roomopt.js)
  if (P0 && typeof ulTex === 'function') txUp = (await ulTex(id, P0, new Uint8Array(bin, 0, P0.S * P0.S * 4), txUp)) || txUp;   // option umbLogo: HD Umbrella sign (umblogo.js)
  const dset = typeof dsGet === 'function' ? await dsGet(id) : null;   // NOT THE GAME option doorSet: the user's remodelled door leaves (doorset.js)
  const rfill = typeof rfGet === 'function' ? await rfGet(id) : null;   // option roomFill: our quads over holes the game never modelled (roomfill.js)
  if (gen !== catLoadGen) return false;   // a newer pick owns the scene (above)
  // each file corner remembers its index (FBX round trip, cat_fbximport.js); corners the patches below add have none
  meta.corners.forEach((c, i) => { c.fi = i; }); meta._base = base;
  if (typeof amPrep === 'function') amPrep(meta);   // NOT THE GAME: remodel helper coordinates (actormod.js)
  clearScene();
  if (typeof W42 !== 'undefined' && W42.on) { W42.on = false; W42.saved = null; if ($('w42On')) $('w42On').checked = false; }
  catPatch(id, meta);
  if (typeof fmApply === 'function') fmApply(id, meta.corners);   // NOT THE GAME: hand-set face drawing modes (facemode.js)
  liftPatch(id, meta);
  hypFloatPatch(id, meta, bin);   // NOT THE GAME: 2/567 Hypnos float eased at its turns (above)
  if (rfill) rfPatch(meta, rfill, bin);   // + floorClip: clip frames lifted onto the floor (roomfill.js rfClipPatch)
  if (dset) dsPatch(meta, dset, bin);   // option doorSet: leaves swapped for the remodels, see-through texels black (doorset.js)
  if (typeof lvPatch === 'function') lvPatch(meta, id);   // NOT THE GAME: in VR the ladder transitions get a real-size ladder (ladvr.js)
  if (typeof s3Patch === 'function') s3Patch(id, meta);   // option sewer3d: 4/032's stand-in of 4/000 hidden (sewer3d.js)
  if (typeof cd3Patch === 'function') cd3Patch(meta, bin, id);   // option candle3d: the altar's flat candles turned into 3D ones (candles3d.js)
  if (typeof sfPatch === 'function' && /^(ROOM|LOC|STG[A-Z]?|CUT)_/.test(id)) sfPatch(meta, false, id);   // option seamFix: texture seams matched, rooms only (seamfix.js)
  if (typeof tcPatch === 'function') tcPatch(id, meta);   // option treeCrown: canopy tops raised (treecrown.js)
  if (typeof wfPatch === 'function') wfPatch(id, meta);   // option wallFix: wall uv, fill, thickness (wallfix.js)
  if (typeof bvPatch === 'function' && /^(ROOM|LOC|STG[A-Z]?|CUT)_/.test(id)) bvPatch(meta);   // option bevelOn: hard edges shaded round, rooms only (bevel.js)
  const A = meta.atlas, AP = A.packed;   // AP: the mod's power-of-two atlas (A.w x A.h stays the source layout)
  const tx = txUp || (AP ? new THREE.DataTexture(new Uint8Array(bin, 0, AP.S * AP.S * 4), AP.S, AP.S, THREE.RGBAFormat)
                         : new THREE.DataTexture(meta._atlasPx || new Uint8Array(bin, 0, A.w * A.h * 4), A.w, A.h, THREE.RGBAFormat));   // _atlasPx: doorSet's grown atlas (doorset.js dsPatch)
  tx.magFilter = THREE.NearestFilter; tx.minFilter = THREE.NearestFilter; tx.flipY = false; tx.needsUpdate = true;
  if (meta._atlasLinear && typeof dsLinear === 'function') dsLinear(tx);   // option doorSet: a door drawn from the user's own texture (doorset.js)
  if (!txUp && !AP && typeof tpModel === 'function') tpModel(id, A, tx.image.data, tx);   // a model on its own: HD texture pack (roomopt.js)
  const cols = A.w / 256;
  // one mesh per material class: lit/unlit x opaque/abr x textured
  const buckets = {};
  const C = meta.corners;
  // PSX had no Z-buffer: coplanar detail (posters, signs, stains) never fought the wall, the ordering
  // table decided. Measured over 725 cross-ot coplanar clusters, the patch strictly contained inside the
  // other surface is ot 2 in 245 cases against 37 the other way, so a HIGHER ot draws on top.
  // Resolve ot per corner so the same priority the OT gave can be reapplied as a depth bias.
  const otOf = {};
  // NOT THE GAME (user 2026-11-30, 10/251: "the wooden wall shows bunk beds behind it"): CAT_OTFIX sorts a room-OT
  // section with the actor OT, so the ot 2 objects behind it test depth against it instead of drawing over it.
  (meta.sections || []).forEach((s, i) => { const o = (CAT_OTFIX[id] || {})[i]; for (let c = s.base; c < s.base + s.n; c++) otOf[c] = o !== undefined ? o : s.ot; });
  const otVals = Array.from(new Set(Object.values(otOf)));
  const otMin = otVals.length ? Math.min.apply(null, otVals) : 0;
  const swOf = {};   // corner -> its section index, for the CAT_OTSW sections only
  (meta.sections || []).forEach((s, i) => { if ((CAT_OTSW[id] || []).includes(i)) for (let c = s.base; c < s.base + s.n; c++) swOf[c] = i; });
  // Inside one OT the HMD driver sorts every polygon by its own average Z, and polygons with the same 4 corners
  // land in the same slot, where the one inserted FIRST is drawn LAST (addPrim links at the head). The cafe table
  // (8/1) is such a pair: glass quads 18-27 and the tabletop quads 152-167 share their corners exactly, glass first.
  // Give each copy of a coincident polygon a layer: the earliest gets the highest.
  const nf = C.length / 3, vk = [], layer = new Float32Array(nf);
  for (let f = 0; f < nf; f++) vk.push([0, 1, 2].map(k => C[f * 3 + k].slice(0, 3).map(Math.round).join(',')));
  // A quad's two halves: the export writes (v0, v1, v2) then (v2, v1, v3), same tile and flags (55554 such pairs in the
  // rooms, ~1700 other edge-sharing neighbours). Pairing by "shares an edge with f - 1 or f + 1" took the previous
  // quad's half on tiled floors, so a coincident copy got a different key, no layer, and z-fought (BUGS 11, 11/0A5).
  const qa = new Int32Array(nf).fill(-1);   // the quad's first face
  for (let f = 0; f + 1 < nf; f++)
    if (vk[f + 1][0] === vk[f][2] && vk[f + 1][1] === vk[f][1] && vk[f + 1][2] !== vk[f][0] &&
        C[f * 3 + 3][8] === C[f * 3][8] && C[f * 3 + 3][14] === C[f * 3][14]) { qa[f] = qa[f + 1] = f; f++; }
  const groups = {};
  for (let f = 0; f < nf; f++) {
    const q = qa[f] >= 0 ? Array.from(new Set(vk[qa[f]].concat(vk[qa[f] + 1]))) : vk[f];
    const key = otOf[C[f * 3][3]] + '|' + q.slice().sort().join('|');
    (groups[key] = groups[key] || []).push(f);
  }
  for (const fs of Object.values(groups)) {
    // the two halves of one quad share the key: rank by quad, not by triangle
    const ids = Array.from(new Set(fs.map(f => qa[f] >= 0 ? qa[f] : f)));
    for (const f of fs) layer[f] = ids.length - 1 - ids.indexOf(qa[f] >= 0 ? qa[f] : f);
  }
  // Inlays: a face lying INSIDE a larger coplanar, same-facing face of the same OT (2/05F mansion windows, tiles 21/22,
  // 1000 x 1500 quads on the 3000 x 3000 wall quads) z-fought it (user 2026-11-11 "make sure windows are drawn without
  // flickering, always in front"). The game's fixed cameras never showed a tie; a face painted inside another is
  // drawn over it: layer = host's layer + 1 (the same depth-bias step as a coincident copy).
  catInlays(C, nf, qa, otOf, layer);
  for (let i = 0; i < C.length; i += 3) {
    const fl = C[i][14], ot = otOf[C[i][3]];
    const gi = catGlowOf(id, C, i);
    const key = `${fl & 1}|${fl & 4 ? (fl >> 4) & 3 : 'o'}|${fl & 2 ? 1 : 0}|${ot === undefined ? 'x' : ot}|${C[i][3] in swOf ? swOf[C[i][3]] : ''}|${gi < 0 ? '' : gi}|${C[i].rf ? 'f' : ''}${C[i].wb ? 'w' : ''}${C[i].dz || catDepthTri(id, C, i) ? 'd' : ''}${C[i].cd3 ? 'c' : ''}${catSolidTri(id, C, i) || C[i].sd ? 's' : ''}`;   // cd3: the 3D candles (candles3d.js, flag 8) in a bucket of their own, so the room keeps its culling (user 2026-11-02 "what happened to the culling?")
    (buckets[key] = buckets[key] || []).push(C[i], C[i + 1], C[i + 2]);
    ((buckets[key].lay = buckets[key].lay || [])).push(layer[i / 3]);
  }
  for (const key of Object.keys(buckets)) {
    const cs = buckets[key], n = cs.length;
    const [lit, bl, tex, otk, sw, gl, rf] = key.split('|');
    // depth bias, not a nudge: the geometry is untouched, the faces the OT put in front win the depth test
    const otStep = otk === 'x' ? 0 : (+otk) - otMin;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const uv = new Float32Array(n * 2), col = new Float32Array(n * 3), pcol = new Float32Array(n * 3);
    let tri = null;   // packed atlas: one rect per triangle (roomopt.js roTri)
    cs.forEach((c, i) => {
      if (AP && i % 3 === 0) { const T = cs.slice(i, i + 3); tri = c[8] >= 0 && T.every(q => q[8] === c[8]) ? roTri(AP, c[8], T.map(q => q[9]), T.map(q => q[10])) : null; }
      if (c[8] >= 0 && AP && tri) { uv[i * 2] = (tri[5] + c[9] - tri[1] + 0.5) / AP.S; uv[i * 2 + 1] = (tri[6] + c[10] - tri[2] + 0.5) / AP.S; }
      else if (c[8] >= 0 && AP) { const q = roUv(AP, c[8], c[9], c[10]); uv[i * 2] = q[0]; uv[i * 2 + 1] = q[1]; }
      else if (c[8] >= 0) {
        const tu = c[8] % cols, tv = Math.floor(c[8] / cols);
        uv[i * 2] = (tu * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (tv * 256 + c[10] + 0.5) / A.h;
      }
      // lit faces get their colour from the light; unlit ones modulate by rgb/128 (0x80 = 1.0)
      const k = +lit ? [1, 1, 1] : [c[11] / 128, c[12] / 128, c[13] / 128];
      col[i * 3] = k[0]; col[i * 3 + 1] = k[1]; col[i * 3 + 2] = k[2];
      const pc = new THREE.Color(PARTCOL[c[3] % PARTCOL.length]);
      pcol[i * 3] = pc.r; pcol[i * 3 + 1] = pc.g; pcol[i * 3 + 2] = pc.b;
    });
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (cs.some(c => c.sf)) {   // option seamFix (seamfix.js): per seam the neighbour's texel (atlas uv) + the blend weight
      const sf = [new Float32Array(n * 3), new Float32Array(n * 3)];
      const at = (t, u, v, ru, rv) => {
        if (AP) { const r = roRect(AP, t, Math.floor(ru), Math.floor(rv)); return r ? [(r[5] + u - r[1] + 0.5) / AP.S, (r[6] + v - r[2] + 0.5) / AP.S] : null; }
        return [((t % cols) * 256 + u + 0.5) / A.w, (Math.floor(t / cols) * 256 + v + 0.5) / A.h];
      };
      cs.forEach((c, i) => { const f = c.sf; if (!f) return;
        for (let k = 0; k < 2 && k * 6 < f.length; k++) { const q = at(f[k * 6 + 5], f[k * 6], f[k * 6 + 1], f[k * 6 + 3], f[k * 6 + 4]); if (!q) continue;
          sf[k][i * 3] = q[0]; sf[k][i * 3 + 1] = q[1]; sf[k][i * 3 + 2] = f[k * 6 + 2]; } });   // [u, v, w, ref u, ref v, tile of P]
      g.setAttribute('sfA', new THREE.BufferAttribute(sf[0], 3)); g.setAttribute('sfB', new THREE.BufferAttribute(sf[1], 3));
    }
    if (cs.some(c => c.cb)) {   // option seamFix (seamfix.js sfShadeSeams): per edge the neighbour's colour + the blend weight
      const cb = [new Float32Array(n * 4), new Float32Array(n * 4), new Float32Array(n * 4)];
      // w is stored as 1 - weight: a mesh without these attributes reads WebGL's default (0, 0, 0, 1) = no blend (stored
      // as the weight, that default mixed every edge of the pews halfway to black, user 2026-11-02 "the pews got black")
      for (const a of cb) for (let i = 3; i < a.length; i += 4) a[i] = 1;
      cs.forEach((c, i) => { if (c.cb) for (let k = 0; k < 12; k++) cb[(k / 4) | 0][i * 4 + k % 4] = k % 4 === 3 ? 1 - c.cb[k] : c.cb[k]; });
      g.setAttribute('cbA', new THREE.BufferAttribute(cb[0], 4)); g.setAttribute('cbB', new THREE.BufferAttribute(cb[1], 4));
      g.setAttribute('cbC', new THREE.BufferAttribute(cb[2], 4));
    }
    if (cs.some(c => c.lm)) {   // option roomFill lightmap (roomfill.js F.lightmap): second uv + 1 = use the map
      const lm = new Float32Array(n * 3);
      cs.forEach((c, i) => { if (c.lm) { lm[i * 3] = c.lm[0]; lm[i * 3 + 1] = c.lm[1]; lm[i * 3 + 2] = 1; } });
      g.setAttribute('lmUv', new THREE.BufferAttribute(lm, 3));
    }
    if (cs.some(c => c.bv)) {   // option bevelOn (bevel.js): bary, radius and signed angle per edge
      const bv = [new Float32Array(n * 3), new Float32Array(n * 3), new Float32Array(n * 3)];
      cs.forEach((c, i) => { if (c.bv) for (let k = 0; k < 9; k++) bv[(k / 3) | 0][i * 3 + k % 3] = c.bv[k]; });
      g.setAttribute('bvB', new THREE.BufferAttribute(bv[0], 3)); g.setAttribute('bvR', new THREE.BufferAttribute(bv[1], 3));
      g.setAttribute('bvT', new THREE.BufferAttribute(bv[2], 3));
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    // per-vertex bias in OT steps: the ot class, plus half a step per coincident copy above it (ot values are 0 and 2,
    // so up to 3 copies stay under the next class)
    const otb = new Float32Array(n), lay = new Float32Array(n);
    for (let i = 0; i < n; i++) { lay[i] = Math.min(cs.lay[(i / 3) | 0], 3) * 0.5; otb[i] = otStep + lay[i]; }
    g.setAttribute('otb', new THREE.BufferAttribute(otb, 1));
    g.userData = {col: col.slice(), pcol, lay};
    if (gl !== '') {   // lamp faces (CAT_GLOW): their place in the disc, for the round mask
      const E = CAT_GLOW[id][+gl], gq = new Float32Array(n * 2);
      cs.forEach((c, i) => { const q = catGlowUv(E, c); gq[i * 2] = q[0]; gq[i * 2 + 1] = q[1]; });
      g.setAttribute('gq', new THREE.BufferAttribute(gq, 2));
    }
    if (typeof wndGeom === 'function') wndGeom(id, A, cs, g);   // option windFx: foliage sway weights (windfx.js)
    if (typeof tcGeom === 'function') tcGeom(id, A, cs, g);   // option treeCrown: canopy faces fade when edge-on (treecrown.js)
    if (typeof wfGeom === 'function') wfGeom(id, A, cs, g);   // option wallFix: planar brick uv per pixel (wallfix.js)
    const mesh = new THREE.Mesh(meta.mod && meta.mod.weld && gl === '' ? roWeld(g, cs, lay, typeof gbWeldApart === 'function' ? gbWeldApart(id, A, cs) : null).g : g, new THREE.MeshBasicMaterial());
    mesh.frustumCulled = false;
    mesh.userData = {cs, lit: +lit, bl, tex: +tex, otStep, ot: otk === 'x' ? null : +otk, otb: otb.some(v => v > 0),
                     both: cs.some(c => c[14] & 8), sec: sw === '' ? -1 : +sw, glow: gl !== '', rfill: rf.includes('f'), solid: rf.includes('s') || /^LOC_/.test(id), depth: rf.includes('d') || /^LOC_/.test(id)};
    meshes.push(mesh); root.add(mesh);
  }
  // srcTex: the mod's source-layout stand-in for the atlas writers (roomopt.js); null for the original files
  cur = {kind: 'cat', d: meta, bin, tex: tx, otMin, srcTex: AP ? roSrcTex(A, tx, new Uint8Array(bin, 0, AP.S * AP.S * 4)) : null};
  lidFloorFix(meta, bin);   // 2/16's falling capsule lids rest on the floor, not under it (NOT THE GAME's data, LID_FLOOR)
  if (typeof envApply === 'function') envApply();   // rooms: the game's black background (env.js, BUGS 10)
  if (typeof cgApply === 'function') cgApply();     // option ceilGrey: blue ceiling pools greyed in the atlas (ceilgrey.js)
  if (typeof scApply === 'function') scApply();     // option skyCut: flat sky of painted backdrops cut out (skycut.js)
  if (typeof tcApply === 'function') tcApply();     // option treeCrown: crown outline cut into the canopy texels (treecrown.js)
  if (typeof m3Apply === 'function') m3Apply();     // option mansion3d: 2/05F's real mansion beyond the 2/000 gate (mansion3d.js)
  if (typeof pbApply === 'function') pbApply();   // option projBeam: the 9/1 projector beam (projbeam.js)
  if (typeof lsApply === 'function') lsApply();   // option lampShafts: dusty light cones under hanging lamps (lampshaft.js)
  if (typeof tw3Apply === 'function') tw3Apply();   // option tower3d: 3/241's cab on the 3/207 watchtower (tower3d.js)
  if (typeof t3Apply === 'function') t3Apply();     // option tunnel3d: 4/032's real tunnel behind the 4/000 fan (tunnel3d.js)
  if (typeof nrApply === 'function') nrApply();     // option nearRooms: 7/0E2's riverside drawn past the 7/12A opening (nearroom.js)
  if (typeof dsApply === 'function') dsApply();     // option doorSet: the remodelled doors, static, at the room's doors (doorset.js)
  if (typeof hlApply === 'function') hlApply();     // option hospLobby: 12/0's lobby behind the 7/12A hospital glass doors (hosplobby.js)
  if (typeof s3Apply === 'function') s3Apply();     // option sewer3d: the real 4/000 in place of 4/032's stand-in (sewer3d.js)
  if (typeof rfPaintApply === 'function') rfPaintApply();   // option roomFill: our painted texels, 0/03C book covers (roomfill.js)
  // runtime palette animation: swap the animated atlas tiles every `period` game frames (30 fps here)
  if (meta.texanim) {
    const ta = meta.texanim, srcT = cur.srcTex, px = srcT ? srcT.image.data : (meta._atlasPx || new Uint8Array(bin, 0, A.w * A.h * 4));
    let st = 0;
    clearInterval(window.texAnimTimer);
    window.texAnimTimer = setInterval(() => {
      if (!cur || cur.d !== meta) return clearInterval(window.texAnimTimer);
      if (typeof vopOwns === 'function' && vopOwns(meta.id)) return;   // viewer mode: the stage code's own copies (vramops.js)
      // game mode, the game's room: the stage module's own 800934E8 copies reach the atlas (gamevm.js gvmVram re-samples
      // the tiles every frame they run). The loop wrote over them every 8 frames: 2/6 showed red (rows y+3..y+7) flashing
      // through the game's blue shimmer (rows y+1 / y+2; the game takes y+3 / y+4 only once its switch flag is set).
      // User 2026-12-01: "I saw red frame popping during blue shimmering animation". window.TEXANIM_GAME = true: as before (A/B).
      if (typeof GVM !== 'undefined' && GVM.on && meta.id === GVM.want && !A.tiles.some(t => t.vram) && window.TEXANIM_GAME !== true) return;
      const src = new Uint8Array(bin, ta.states[st], ta.tiles.length * 256 * 256 * 4);
      ta.tiles.forEach((t, j) => {
        const tx0 = (t % cols) * 256, ty0 = Math.floor(t / cols) * 256;
        for (let y = 0; y < 256; y++)
          px.set(src.subarray((j * 65536 + y * 256) * 4, (j * 65536 + y * 256 + 256) * 4), ((ty0 + y) * A.w + tx0) * 4);
      });
      (srcT || tx).needsUpdate = true;
      st = (st + 1) % ta.states.length;
    }, ta.period * 1000 / 30);
  }
  $('clip').innerHTML = '';
  if (!meta.clips.length) $('clip').add(new Option('(rest pose)', -1));
  meta.clips.forEach((c, i) => $('clip').add(new Option(
    `clip ${c.clip} [${c.frames}f${c.end ? ', ' + c.end : ''}]${c.error ? ' ERROR ' + c.error : ''}`, i)));
  catSelectClip();
  catApplyToggles();
  // option windFx: one sway weight per corner across buckets (no cracks). After catSelectClip: before the first pose
  // every position is still 0 and all corners look shared (windfx.js)
  if (typeof wndWeld === 'function') wndWeld(meshes);
  if (typeof moodApply === 'function') moodApply();   // option moodLight: the room's light pools on or off (moodfx.js)
  setView('front');
  if (catPending) {
    const p = catPending; catPending = null;
    if (p.has('clip')) { $('clip').value = p.get('clip'); catSelectClip(); }
    if (p.has('parts')) { $('parts').checked = true; catApplyToggles(); }
    if (p.has('nocull')) { $('cull').checked = false; catApplyToggles(); }
    if (p.has('frame')) { playing = false; frame = +p.get('frame'); catShowFrame(); }
    if (p.has('view')) setView(p.get('view'));
  }
}

function catSelectClip() {
  const d = cur.d, c = d.clips[+$('clip').value];
  if (c && c.frames) {
    // exporter end reasons: "loop from N" (the interpreter jumps back to N), "ends"/"one-shot" (the clip stops
    // and the last pose is held), "cap" (36 clips: the bake stopped at its 600-frame ceiling with the sequence
    // still running, so there is no start to return to - restarting at 0 snapped hard, they hold too),
    // everything else (ambient, pose blend) repeats from 0
    const m = /loop from (\d+)/.exec(c.end || '');
    const loop = m ? +m[1] : /\bends\b|\bone-shot\b|\bcap\b/.test(c.end || '') ? -1 : 0;
    clipData = {n: c.frames, W: new Float32Array(cur.bin, c.off, c.frames * c.n * 12), nc: c.n, loop,
                V: c.moff !== undefined ? new Float32Array(cur.bin, c.moff, c.frames * c.nv * 3) : null, nv: c.nv};
    // per-coordinate cycles (tools/cperiod.py): [coord, start, period]
    clipData.cper = c.cper ? Object.entries(c.cper).map(([k, v]) => [+k, v[0], v[1]]) : null; clipData.cperAll = !!c.cperAll;
  } else clipData = {n: 1, W: null, nc: d.coords, loop: 0};
  liftClip(d.id);
  frame = 0; catU = 0; catUf = -1; $('frame').max = clipData.n - 1; catShowFrame();
}

// The game never wraps a room's ambient clip: each GsSEQ sequence runs its own cycle (9/1's film: coords 0, 2, 3, 4
// every 240 frames from frame 1, coord 1 and its child 6 every 241 - VM tools/vm/film9p.js; the joint pose repeats
// after 57840 frames, the bake holds 600). tools/cperiod.py measured each coordinate's exact period in the bake
// (clip.cper {coord: [start, period]}); catU counts the clip's ticks without wrapping and each such coordinate shows
// frame start + (catU - start) mod period. catUhold pins catU at 0 (a handle the stage module has not started yet).
let catU = 0, catUf = -1, catUhold = false;
function catCycleMats(mats, f) {
  const C = clipData.cper, W = clipData.W, nc = clipData.nc;
  if (!C || !W) return;
  if (catUhold) catU = 0;
  else if (playing && catUf >= 0) catU += (f - catUf + clipData.n) % clipData.n;
  else if (!playing && f !== catUf) catU = f;
  catUf = f;
  const fx = typeof smoothOn === 'function' && smoothOn() && smoothMap();
  for (const [c, s, P] of C) {
    if (c >= mats.length) continue;
    const g = catU < s ? catU : s + (catU - s) % P;
    mats[c] = (fx && fx.get(g + ':' + c)) || W.subarray((g * nc + c) * 12, (g * nc + c + 1) * 12);
  }
}

// catBlendTo {f, t}: show the pose t of the way from `frame` to frame f (gamevm.js: the door between two game frames)
let catBlendTo = null;
// BUGS 25 (user 2026-10-18: "2/567 Hypnos float (clip 0, 60f loop) rough at extremes -> smooth"): browsing a room, its
// clip stepped one bake frame per 30 fps tick (viewer.js render loop) and was drawn only on the tick, so Hypnos stood
// still on 150 of 300 render frames, each pose held for an uneven 1 - 3 of them. Between two ticks the pose is now drawn
// u of the way to the next frame, as the actors and the restarted sections (23) are; a wrap is crossed the same way when
// anim_loop.js finds it continuous (a real jump is anim_loop.js's own fade, a stop or a dupTail early wrap holds).
// The poses on the ticks are the bake's; viewer mode only (game mode draws restarts in gamevm.js gvmRstBlend), and
// Motion 'none' keeps whole frames. Not blended: per-coordinate cycles (catCycleMats replaces those coordinates).
// The sharp turnaround itself is the game's (VM: 2/14 object 2, linear keys, BUGS 25).
function catAmbNext() {
  const mode = $('loopMode').value, target = clipData.loop || 0, stop = mode === 'once' || (mode === 'game' && target < 0);
  if (clipData.cperAll && !stop) return (frame + 1) % clipData.n;
  const t = mode === 'loop' ? 0 : target;
  if (frame + 1 < clipData.n) return !stop && frame + 2 === clipData.n && dupTail(t) ? null : frame + 1;
  if (stop) return null;
  const k = frame + '>' + t, ok = clipData.wrapOk || (clipData.wrapOk = {});
  if (!(k in ok)) { const m = loopMeasure(frame, t); ok[k] = !m || m.jump < LOOP_MIN * m.mean; }
  return ok[k] ? t : null;
}
function catAmbBlend(u) {
  if (typeof GVM !== 'undefined' && (GVM.on || GVM.motion === 'none')) return;
  if (!clipData.W || !(u > 0.02) || catBlendTo || loopActive()) return;
  const g = catAmbNext();
  if (g == null || g === frame) return;
  catBlendTo = {f: g, t: Math.min(u, 1)}; catShowFrame(); catBlendTo = null;
}
// Load poses: once a progress flag (bank 0x80063750, the flags box) says a door or shutter was opened, the stage
// module's load switch writes the section's room object handles (800A9300 +0x1D4, GsSEQ) as ci = K - 1, ti = K, so
// the next tick (80092D68's handles, ii = aframe = -1) continues the one-shot clip from key K. VM (tools/vm/doorpose.js,
// arrive with the flag): every handle reaches its clip's last key and stops (ti -1) within 2-14 frames, and those keys
// are the ends of the baked one-shot (tools/room_keys.py). So the opened state is the one-shot clip's last frame:
//   2/6  0x68  ci 43 -> 46 by frame 26, all 3 handles          (STG2 800EFAB0 case 6)
//   2/16 0x72  handles 0-9 at their end key by frame 3, handle 10 112 -> 118 by frame 14
//   3/11 0x85  5 -> 7, 15 -> 17 by frame 2       16/7 0x42  14 -> 13 -> 14, 19 -> 18 -> 19 by frame 2
//   12/6 0x8A  9 -> 11, 21 -> 23, 32 -> 34 by frame 2
//   2/9  0x6C  5/6 -> 7, 16/17 -> 18, 28/29 -> 30, 39/40 -> 41 by frame 3 (STG2 800F0F60; tools/vm/r29disk.js F6C=1)
// The few frames of motion right after the load are not shown (the clip's tail, during the arrival fade).
const CAT_LOAD_POSE = {
  ROOM_2_261: [[0x68, 'STG2_261_3']], ROOM_2_643: [[0x72, 'STG2_643_3']], ROOM_3_269: [[0x85, 'STG3_269_3']],
  ROOM_10_2D2: [[0x42, 'STG10_2D2_3']], ROOM_C_21B: [[0x8A, 'STGC_21B_3']], ROOM_2_36D: [[0x6C, 'STG2_36D_3']],
  ROOM_0_0A4: [[0x23, 'STG0_0A4_3']],   // 0/2 the hidden stair's floor panel: STG0 800EF958 room 2, flag 0x23 -> obj 2 handles ci 199, ti 200 (user 2026-11-11: reset on return)
};
// Live one-shots: a stage module's per-frame switch that restarts the room's handles mid-room (80092D68 on the room
// object 800A9300: every handle back to its start key, ci = ti = -1, speed 0x10) runs the section's baked one-shot clip
// from frame 0, one frame per game frame, and then holds its last frame. 2/9 (STG2 800F10F8, controls.js
// navStageFrame): the VM draws handle 0 at key 1 on the trigger frame and stops it at key 7 sixteen frames later
// (tools/vm/r29disk.js). catOnce[sid] = {id, t0}; a room load clears it.
// The bake spawns each sequence at start key + 1, but 80092D68 restarts it at the START key, whose own length runs
// first: VM 2/9 (r29disk.js HS=1) reaches start + 1 after 3 / 8 / 5 / 22 frames for the sequences at keys 1 / 10 / 21 /
// 33, i.e. coords 2+6 / 3+7 / 4+8 / 5+9 (the coords that move while each sequence runs). Each coord shows the bake
// `lead` frames late and, before that, blends from the start key to frame 0 by t / lead. The start key is taken as the
// rest pose: sequence 2's key 22 is still the rest pose in the bake (coords 4 / 8 do not move until frame 6).
// From a script stage hook (op 0x1F) the restart at frame F draws clip frame 0 at F + 1 (VM tools/vm/hmdcam.js 17/1,
// 16/9, 6/0: the coordinate matrices match the bake exactly from there): that is the table's lead 1 (the start key on
// F), so every caller calls catPlayOnce on the restart frame itself.
// catHoldOnce(sid, f): until then the section holds bake frame f; catOnce[sid] = {id, t0: null, hold: f}. (16/9 used it
// for its car's stored pose, bake frame 269; a loop nobody started now shows that by itself: CAT_STORED / catLoopRun.)
// Script op 0x2A's sections (events.js robj; VM scratchpad robj2a.js <s/r> <entry> .. c<obj>:<coord>, the handle's key
// +0x16 reaching start + 2 marks bake frame 0; the start key itself blends linearly from the rest pose, then the bake
// follows exactly, err <= 1 unit): 2/4 e0 object 3 at F9 -> 1; 2/6 e0 F44 -> 6 (coordinate 2); 2/7 e6 F112 -> 30 (the
// whole drop is the start key: all 32 bake frames are the end pose); 2/10 e0 F45 -> 9; 2/11 e3 (the arrival, started
// by the stage code) F346 -> 120; 12/6 e2 F40 -> 24 / 12 / 1 (coordinates 2 / 3 / 4); 17/0 e1 object 4 F38 -> 5;
// op 0x46: 10/4 e1 object 3 F5 -> 0 / 1 (coordinates 3 / 5, the camera; frames since the op - 1 = bake frame, exact).
// Every one of these is key start + 1's frame count in the HMD control table: the restart sets ti = start, so the
// first segment is start -> start + 1 and the bake (Anim.spawn at start + 1) begins after it. tools/restart_leads.py
// writes the table for every section (models/RESTART_LEADS.json: section -> its coordinate -> segment lengths from the
// start key on, -1 = loops); a coordinate with no sequence of its own takes its nearest parent's in the section (2/9's
// 6..9 under 2..5). Unknown: game mode 1, viewer 0.
let CAT_LEADS = null;
fetch('models/RESTART_LEADS.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : null).then(j => { CAT_LEADS = j; }).catch(() => {});
function catSegs(d, s, j) {
  const t = CAT_LEADS && CAT_LEADS[s.id];
  if (!t) return null;
  for (let k = j; k >= s.base && k < s.base + s.n; k = d.parents[k]) {
    const g = t[k - s.base];
    if (g && g.length) return g[g.length - 1] === -1 ? g.slice(0, -1) : g;
  }
  return null;
}
function catLead(d, s, j, dflt) { const g = catSegs(d, s, j); return g && g.length ? g[0] : dflt; }
function catLeadMax(d, s) { let m = 0; for (let j = s.base; j < s.base + s.n; j++) m = Math.max(m, catLead(d, s, j, 1)); return m; }
// A room object's HMD camera block (tools/hmd_cams.py -> models/HMD_CAMS.json: {section: [{blk, k, h, vp, vr}]}):
// k = the coordinate in the section the aim camera GsU_07020100 (80030B3C) rides, h = its GsU_07000100 projection
// (SetGeomScreen(data[0]); null = no projection primitive). vp (0, 0, 0) / vr (0, 0, 1) in every room: the view is the
// coordinate's world matrix (controls.js hmdCamPose).
let CAT_CAMS = null;
fetch('models/HMD_CAMS.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : null).then(j => { CAT_CAMS = j;
  if (j && typeof cur !== 'undefined' && cur && cur.kind === 'cat' && cur.d && /^ROOM_/.test(cur.d.id)) catShowFrame(); }).catch(() => {});   // catParkHide
// op 0x46's camera: a GsU_07020100 block (an aim entry is GsU_07030100, two coordinates: controls.js hmdAimPose; no op 0x46 object has one)
function catCam(s) { const c = CAT_CAMS && s && CAT_CAMS[s.id]; return c && c.length && c[0].k != null && c[0].aim == null ? c[0] : null; }
// The game's 10 looping / continuous sections (tools/stored_poses.py -> models/STORED_POSES.json {section: {kind, m, f,
// d0, loop}}). Every GsSEQ handle comes off the disc stopped (aframe 0, ci = ti = 0; tyrant.py Anim.tick skips it), so
// until something restarts the object (80092D68) its coordinates stay the HMD's stored matrices m, not the bake's frame
// 0 the exporter assumes for a loop (VM tools/vm/vmpose.js, world matrices: 9/1's film 0.0 units from m before hook
// 1 and 3173 from frame 0; 16/9's car = bake frame 269 = m). loop = [start, period]: a restarted loop runs on its own
// cycle, which the room's ambient clip does not (11/4's 40-frame camera rig in a 60-frame clip).
let CAT_STORED = null;
fetch('models/STORED_POSES.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : null).then(j => { CAT_STORED = j; }).catch(() => {});
function catStoredMat(d, s, j) { const t = CAT_STORED && CAT_STORED[s.id], m = t && t.m[j - s.base]; return m ? new Float32Array(m) : d.rest[j]; }
function catLoopOf(s, c) { const t = CAT_STORED && CAT_STORED[s.id]; return t && t.loop ? t.loop : s.kind === 'loop' ? [0, c.frames] : false; }
// Viewer mode: catLoopRun[sid] = a looping section the room load started (controls.js navStageLoad, the stage modules'
// load switches); null = no stage load ran for this model (catalog browsing), every loop runs as baked.
let catLoopRun = null;
// Op 0x2A with dir 1 runs the object backwards: 80092DF8 sets ti = ci, ci - 1, speed -16 and KEEPS libhmd's frame
// counter, so the handle lands in the segment before the one it was in, with that one's counter. VM 2/11 e4 (scratchpad
// robj2a.js 2/11 4@700 / 4 .., object 2): the forward restart at F346 runs key 1 -> 2 (y 0 -> 3000, 120 frames), 2 -> 3
// (120, static), 3 -> 4 (1) and stops at F587. A reverse at F554 (88 frames into 2 -> 3) draws 1 -> 2 at 88/120 (2200);
// one at F734 (stopped, counter 0) steps straight back to the end of 2 -> 3 and holds 3000 for 120 frames. Either way
// the position on the forward timeline then falls one per frame and stops at 1 (25 units: the step from counter 1 to 0
// is the one that stops it, so the start key is never drawn again). Rule: start = segment start of the one before +
// the counter, over catSegs' segment lengths (2/11: 120, 120, 1 in the table). A reverse with no restart before it in
// the room is taken as after a finished forward (2/11's arrival always runs first). OPEN: a reverse inside the start key
// (counts back from where it is), a counter longer than the segment before (clamped), a section without a table (start
// key, then one segment to the bake's end), a looping sequence (its table stops at the loop), and a reverse with no
// restart before it in game mode (the game's handle is at key 0 then).
function catRevStart(g, pf, L, end) {
  g = g || [L, end + 1 - L];
  const B = [0];
  for (const x of g) B.push(B[B.length - 1] + x);
  const E = B[B.length - 1], p = pf == null ? E : Math.min(Math.max(pf, 0), E);
  let i = 0; while (i + 1 < B.length && B[i + 1] <= p) i++;
  if (i === 0) return Math.max(1, p);
  return Math.max(1, Math.min(B[i - 1] + (p - B[i]), B[i]));
}
// A restart's position on the section's forward timeline (0 = the start key, L = bake frame 0) at clock t. Viewer
// records: {t0} forward, {t0, rev, from: the record it replaced or null}, {t0: null, hold: f}. Game mode (worker rst):
// n room draws since, from undefined = forward, else [the replaced entry's n, its from] or null.
function catOncePos(g, o, t, L, end) {
  if (o.t0 == null) return L + (o.hold | 0);
  const dt = Math.max(t - o.t0, 0);
  if (!o.rev) return dt;
  return Math.max(1, catRevStart(g, o.from ? catOncePos(g, o.from, o.t0, L, end) : null, L, end) - dt);
}
function catRstPos(g, n, from, L, end) {
  const t = n - 1;
  if (from === undefined) return t;
  return Math.max(1, catRevStart(g, from ? catRstPos(g, from[0] + 1, from[1], L, end) : null, L, end) - t);
}
// The coordinate's matrix at timeline position p: the start key blends linearly from the pose before the restart (the
// stored pose: a handle off the disc never ran, and a one-shot's rest is that) to bake frame 0 over its lead L, then
// the bake (loop = [start, period]: a looping section wraps on its own cycle; false: a one-shot holds its last frame).
// A position between two bake frames (BUGS 23: drawn at display rate, catClockNow / gamevm.js gvmRstBlend) blends the
// two frames linearly, as the door model and the actors' translation are blended between game frames.
function catOnceMat(d, W, c, j, p, L, loop, s) {
  const k = p - L;
  if (k >= 0) {
    // a coordinate with its own measured cycle (clip.cper [start, period], tools/cperiod.py) wraps on it: 9/1's film
    // after hook 1 runs forever on 240 / 241 (a 'run' section, so loop is false and it held the bake's last frame)
    const cp = c.cper && c.cper[j];
    const at = k => cp ? (k < cp[0] ? k : cp[0] + (k - cp[0]) % cp[1]) :
      !loop ? Math.min(k, c.frames - 1) : k < loop[0] ? k : loop[0] + (k - loop[0]) % loop[1];
    const k0 = Math.floor(k), u = k - k0, f = at(k0), A = W.subarray((f * c.n + j) * 12, (f * c.n + j + 1) * 12);
    if (u < 1e-4) return A;
    const g = at(k0 + 1); if (g === f) return A;
    const B = W.subarray((g * c.n + j) * 12, (g * c.n + j + 1) * 12), M = new Float32Array(12);
    for (let q = 0; q < 12; q++) M[q] = A[q] + (B[q] - A[q]) * u;
    return M;
  }
  const A = s ? catStoredMat(d, s, j) : d.rest[j], B = W.subarray(j * 12, j * 12 + 12), M = new Float32Array(12), u = p / L;
  for (let q = 0; q < 12; q++) M[q] = A[q] + (B[q] - A[q]) * u;
  return M;
}
// 12-float matrices (the 3x3 by rows, then t: v' = R v + t)
function m12mul(A, B) {
  const M = new Float32Array(12);
  for (let r = 0; r < 3; r++) {
    for (let k = 0; k < 3; k++) M[r * 3 + k] = A[r * 3] * B[k] + A[r * 3 + 1] * B[3 + k] + A[r * 3 + 2] * B[6 + k];
    M[9 + r] = A[r * 3] * B[9] + A[r * 3 + 1] * B[10] + A[r * 3 + 2] * B[11] + A[9 + r];
  }
  return M;
}
function m12inv(A) {
  const [a, b, c, d, e, f, g, h, i] = A, k = 1 / (a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g));
  const M = new Float32Array(12);
  M.set([(e * i - f * h) * k, (c * h - b * i) * k, (b * f - c * e) * k, (f * g - d * i) * k, (a * i - c * g) * k,
    (c * d - a * f) * k, (d * h - e * g) * k, (b * g - a * h) * k, (a * e - b * d) * k]);
  for (let r = 0; r < 3; r++) M[9 + r] = -(M[r * 3] * A[9] + M[r * 3 + 1] * A[10] + M[r * 3 + 2] * A[11]);
  return M;
}
// Every coordinate of section s after a restart, into out[j]; posOf(segments, lead) = the coordinate's timeline
// position. The bake's world matrices put a child and its parent at the same bake frame, but each runs on its own
// sequence's lead: a child whose parent in the section is on another lead or position (10/4's camera coordinate 5
// under 3, 2/12's 7 under 4 under 5; RESTART_LEADS.json) is its own bake motion relative to the parent, placed under
// the parent as drawn. VM 10/4 e1 (scratchpad robj2a.js / m2_map.py): coordinate 3 = bake frame t (lead 0), coordinate
// 5's local matrix = bake frame t - 1 (lead 1), t = frames since op 0x46.
function catSecMats(d, W, c, s, out, posOf, loop, dflt) {
  const st = {};
  const one = j => {
    if (st[j]) return st[j];
    const g = catSegs(d, s, j), L = g && g.length ? g[0] : dflt, p = posOf(g, L);
    return (st[j] = {L, p, M: catOnceMat(d, W, c, j, p, L, loop, s)});
  };
  const get = j => {
    const a = one(j);
    if (a.done) return a.M;
    a.done = true;
    const q = d.parents[j];
    if (q >= s.base && q < s.base + s.n) {
      const b = one(q);
      if (b.L !== a.L || b.p !== a.p) a.M = m12mul(get(q), m12mul(m12inv(catOnceMat(d, W, c, q, a.p, a.L, loop, s)), a.M));
    }
    return a.M;
  };
  for (let j = s.base; j < s.base + s.n; j++) out[j] = get(j);
}
let catOnce = {};
// BUGS 23 (user 2026-10-18: "2/261 three panels rise choppy (stepped) -> interpolate"): a restarted section ran one bake
// frame per clock tick and was re-posed only on the tick, so at 60 fps render it stood still for every other frame
// (2/261's panels rise 1 - 22 units a game frame, piecewise linear: the bake itself has no steps). Like the actors
// (gamevm.js gvmBlend), it is now drawn at display rate between the two ticks: GCLK.ticks plus the part of the current
// tick already gone. GVM.motion 'none' (the game's own 30 fps steps) keeps whole ticks.
function catClockNow() {
  if (GCLK.hold || !GCLK.next || (typeof GVM !== 'undefined' && GVM.motion === 'none')) return GCLK.ticks;
  return GCLK.ticks + Math.max(0, Math.min(1, 1 - (GCLK.next - performance.now()) * gclkHz() / 1000));
}
let catMats = null;   // the coordinate matrices catShowFrame last drew (controls.js navViewTick: a room object's HMD camera)
function catPlayOnce(sid, rev) {
  if (!cur || cur.kind !== 'cat' || !cur.d || !(cur.d.sections || []).some(s => s.id === sid)) return false;
  const o = catOnce[sid];
  const t0 = catClockNow();
  catOnce[sid] = rev ? {id: cur.d.id, t0, rev: true, from: o && o.id === cur.d.id ? o : null} : {id: cur.d.id, t0};
  catShowFrame();
  return true;
}
function catHoldOnce(sid, f) {
  if (!cur || cur.kind !== 'cat' || !cur.d || !(cur.d.sections || []).some(s => s.id === sid)) return false;
  catOnce[sid] = {id: cur.d.id, t0: null, hold: f};
  catShowFrame();
  return true;
}
// Viewer mode, every render frame (gamevm.js's navTick wrapper; game mode poses restarts in gvmRstBlend): a section
// still running is re-posed at catClockNow.
function catTween() {
  if (typeof cur === 'undefined' || !cur || cur.kind !== 'cat' || !cur.d) return;
  if (typeof GVM !== 'undefined' && GVM.on) return;
  for (const sid in catOnce) {
    const o = catOnce[sid]; if (o.t0 == null) continue;
    const s = (cur.d.sections || []).find(s => s.id === sid), c = s && cur.d.clips[s.clip];
    if (o.id === cur.d.id && c && (catLoopOf(s, c) || (c.cper && c.cper[s.base]) || GCLK.ticks - o.t0 <= c.frames + catLeadMax(cur.d, s) + 1)) { catShowFrame(); return; }
  }
}
function catLoadPose(d, mats) {
  const L = CAT_LOAD_POSE[d.id], on = [], live = new Set();
  // Game mode: the worker's room-object restarts (gvmworker.js rstHook), n room draws after 80092D68 (t = n - 1). The
  // first draw shows the start key, and the bake's frame 0 (start key + 1) comes after the start key's own length, the
  // lead: catLead, 1 when unknown (2/9: 3 / 8 / 5 / 22). Measured in game mode at 6/0 (pane, 2026-10-05): with lead
  // 0 the coordinate 8 eye ran one frame ahead of the VM's GsWSMATRIX (37 units, one frame's walk). A looping section
  // wraps on its own period (catLoopOf), a one-shot holds its last frame.
  // Before that, a looping or continuous section whose handle never ran holds its stored pose (CAT_STORED): in game
  // mode the worker's idle mask (gvmworker.js roomIdle: handle 0 aframe 0, ci = ti = 0), in viewer mode the sections
  // the load did not start (catLoopRun) and no restart has reached (catOnce).
  const gm = typeof GVM !== 'undefined' && GVM.on;
  if (d.sections && (gm ? typeof evData !== 'undefined' && evData && evData.id === d.id : catLoopRun)) d.sections.forEach((s, i) => {
    if (s.kind !== 'loop' && s.kind !== 'run') return;
    const o = catOnce[s.id];
    if (gm ? !((GVM.ridle >> i) & 1) : catLoopRun[s.id] || (o && o.id === d.id)) return;
    for (let j = s.base; j < s.base + s.n; j++) mats[j] = catStoredMat(d, s, j);
    on.push(s.id + ' not started: stored pose' + (gm ? ' (game)' : ''));
  });
  if (gm) for (const [i, n, id, from] of GVM.rstF || GVM.rst || []) {   // gvmRstBlend: n between the drawn pair's
    const s = d.sections && d.sections[i], c = s && s.kind && d.clips[s.clip];
    if (!c || !c.frames || n < 1 || (GVM.rstB || {})[id] !== d.id) continue;
    const W = new Float32Array(cur.bin, c.off, c.frames * c.n * 12);
    catSecMats(d, W, c, s, mats, (g, L) => catRstPos(g, n, from, L, L + c.frames - 1), catLoopOf(s, c), 1);
    on.push(s.id + (from !== undefined ? ' reversed' : ' restarted') + ', room draw ' + Math.floor(n) + ' (game)'); live.add(s.id);
  }
  for (const sid in catOnce) {
    const o = catOnce[sid], s = o.id === d.id && d.sections && d.sections.find(s => s.id === sid), c = s && d.clips[s.clip];
    if (!c || !c.frames) continue;
    if (o.t0 == null) {
      const W = new Float32Array(cur.bin, c.off, c.frames * c.n * 12), f = Math.min(o.hold | 0, c.frames - 1);
      for (let i = s.base; i < s.base + s.n; i++) mats[i] = W.subarray((f * c.n + i) * 12, (f * c.n + i + 1) * 12);
      on.push(sid + ' held at frame ' + f); live.add(sid); continue;
    }
    const W = new Float32Array(cur.bin, c.off, c.frames * c.n * 12), now = catClockNow(), t = Math.max(now - o.t0, 0);
    catSecMats(d, W, c, s, mats, (g, L) => catOncePos(g, o, now, L, L + c.frames - 1), o.rev ? false : catLoopOf(s, c), 0);
    on.push(sid + (o.rev ? ' reversed' : ' one-shot') + ' t ' + Math.floor(t) + ' (' + c.frames + ' baked frames)'); live.add(sid);
  }
  // The flag is the game's in game mode (gvmworker.js storyFlags; the flag box is the viewer's own): the box left 16/7's
  // broken wall standing on every game-mode return (BUGS 19, "door back after cable car").
  const flagOn = gm ? n => !!(GVM.sfl && (GVM.sfl[n >> 5] & (0x80000000 >>> (n & 31)))) : typeof evFlag === 'function' ? evFlag : null;
  if (!L || !flagOn || !d.sections) return on;
  for (const [flag, sid] of L) {
    const s = d.sections.find(s => s.id === sid), c = s && d.clips[s.clip];
    if (!c || !c.frames || !flagOn(flag) || live.has(sid)) continue;
    const W = new Float32Array(cur.bin, c.off, c.frames * c.n * 12), f = c.frames - 1;
    for (let i = s.base; i < s.base + s.n; i++) mats[i] = W.subarray((f * c.n + i) * 12, (f * c.n + i + 1) * 12);
    on.push(sid + ' opened (flag ' + flag + ')');
  }
  return on;
}
// NOT THE GAME, draw only - a camera rig's parked dummy (user 2026-10-18: "fix this red square above", 10/4 looking up).
// Three HMD camera sections (HMD_CAMS.json: STGA_117_4 = 10/4, STGB_257_3, STGD_000_4) carry one flat quad on a
// coordinate of their own, held at y -30000 / -33000 in the rest matrix and in every frame of both baked clips
// (10000 x 10000 at 10/4, 7 x 7 texels of page 42, drawn dark red). The game draws it every frame (the worker's fxFull
// picture shows it too), but parked straight above the room it is out of every game view: the aim stops at +11.6
// degrees and no cutscene shot looks up there (umbrella_cutscene_fixed.mp4 scanned: the only dark red is the carpet).
// The viewer's free look reaches 72 degrees and showed it. No other room coordinate, rest or baked, goes above -20000.
const CAT_PARK_Y = -20000;
function catParkHide(d, mats, posed) {
  if (!CAT_CAMS || !d.sections) return;
  const Z = new Float32Array(12);
  for (const s of d.sections) {
    if (!CAT_CAMS[s.id]) continue;
    for (let c = s.base; c < s.base + s.n; c++) {
      const m = mats[c] || d.rest[c];
      if (m && m !== Z && m[10] <= CAT_PARK_Y) { mats[c] = Z; posed.push(s.id + ' coordinate ' + c + ' parked at y ' + Math.round(m[10]) + ': hidden'); }
    }
  }
}
function catShowFrame() {
  const d = cur.d, f = frame, nc = clipData.nc;
  const mats = [];
  for (let i = 0; i < d.coords; i++)
    mats.push(clipData.W ? clipData.W.subarray((f * nc + i) * 12, (f * nc + i + 1) * 12) : d.rest[i]);
  if (catBlendTo && clipData.W && catBlendTo.f !== f && catBlendTo.f < clipData.n) {
    const g = catBlendTo.f, t = catBlendTo.t;
    for (let i = 0; i < d.coords; i++) {
      const A = mats[i], B = clipData.W.subarray((g * nc + i) * 12, (g * nc + i + 1) * 12), M = new Float32Array(12);
      if (Math.hypot(B[9] - A[9], B[10] - A[10], B[11] - A[11]) > CAT_JUMP) continue;   // a teleport: keep A (CAT_JUMP)
      for (let k = 0; k < 12; k++) M[k] = A[k] + (B[k] - A[k]) * t;
      mats[i] = M;
    }
  }
  smoothFrame(mats, f);
  loopBlendMats(mats);
  catCycleMats(mats, f);
  const posed = catLoadPose(d, mats);
  if (typeof wfxLevel === 'function') wfxLevel(d, mats, f);              // NOT THE GAME: water rise/fall as a slower sine (waterfx.js)
  hypFloatMats(d, mats, f);   // NOT THE GAME: 2/567 Hypnos float, eased + slowed (HYP_FLOAT)
  if (typeof navRoomObjPose === 'function') navRoomObjPose(d, mats);   // stage code's room objects (controls.js)
  if (typeof navRobjHide === 'function') navRobjHide(d, mats);         // and the ones the room draw skips
  catParkHide(d, mats, posed);
  if (d.patchNote) posed.push(...d.patchNote);
  catMats = mats;
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  for (const mesh of meshes) {
    if (mesh.geometry.userData.w42) continue;    // BUGS 42 runtime test: that welded copy is a snapshot (weld42.js)
    const cs = mesh.userData.cs, g = mesh.geometry, P = g.attributes.position.array, N = g.attributes.normal.array;
    const WI = g.index ? g.index.array : null;   // the mod's welded rooms: corner -> vertex (equal corners pose equal)
    cs.forEach((c, i0) => {
      const i = WI ? WI[i0] : i0;
      const m = mats[c[3]] || I, mv = clipData.V && c[15] >= 0 ? (f * clipData.nv + c[15]) * 3 : -1;
      // MIMe clips replace the corner's vertex with the blended one for this frame
      const x = mv >= 0 ? clipData.V[mv] : c[0], y = mv >= 0 ? clipData.V[mv + 1] : c[1], z = mv >= 0 ? clipData.V[mv + 2] : c[2];
      P[i * 3] = m[0] * x + m[1] * y + m[2] * z + m[9];
      P[i * 3 + 1] = m[3] * x + m[4] * y + m[5] * z + m[10];
      P[i * 3 + 2] = m[6] * x + m[7] * y + m[8] * z + m[11];
      const q = mats[c[7]] || I;
      const a = q[0] * c[4] + q[1] * c[5] + q[2] * c[6], b = q[3] * c[4] + q[4] * c[5] + q[5] * c[6],
            e = q[6] * c[4] + q[7] * c[5] + q[8] * c[6];
      const l = Math.hypot(a, b, e) || 1; N[i * 3] = a / l; N[i * 3 + 1] = b / l; N[i * 3 + 2] = e / l;
      if (c.length > 16) amBlend(c, m, k => mats[k] || I, P, i * 3, 0, 0, N);   // a remodelled actor's weld (actormod.js)
    });
    g.attributes.position.needsUpdate = true; g.attributes.normal.needsUpdate = true;
  }
  if (typeof nrRepose === 'function') nrRepose();   // option nearRooms: the host's stand-in faces stay collapsed (nearroom.js)
  if (typeof wtRepose === 'function') wtRepose();   // option wallTop: faces its fills box in stay collapsed (walltop.js)
  if (typeof hlRepose === 'function') hlRepose();   // option hospLobby: the stand-in vestibule stays collapsed (hosplobby.js)
  if (typeof gbRepose === 'function') gbRepose();   // NOT THE GAME: shot skylight panes stay folded (glassbreak.js)
  if (typeof pfRepose === 'function') pfRepose();   // option pipeFx: the half pipes it replaces stay folded (pipefx.js)
  $('hud').textContent = `${d.id}  ${d.src}\nframe ${f}/${clipData.n - 1}${loopLabel()}` +
    (clipData.loop > 0 ? `  (loops to ${clipData.loop})` : clipData.loop < 0 ? '  (holds last frame)' : '') +
    `\ncoords ${d.coords}  faces ${d.faces}\ninterp ${d.interp.join(' ')}` +
    `\natlas tiles ${d.atlas.tiles.length}  tims ${d.tims}  faces outside uploaded VRAM ${d.tex_missing_faces}` +
    (posed.length ? '\nload pose:\n  ' + posed.join('\n  ') : '');   // one line each: joined they ran across the screen (user 2026-11-02)
  $('fn').textContent = f; $('frame').value = f;
  if ($('nrm').checked) buildNormals();
}

// the wash mesh: same geometry, per-coord vertex colours, no texture, additive-free alpha so it tints
function catPartsOverlay(m, on) {
  const u = m.userData;
  if (!on) { if (u.over) u.over.visible = false; return; }
  if (!u.over) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', m.geometry.attributes.position);      // shared: follows the posed mesh
    g.setAttribute('color', new THREE.BufferAttribute(m.geometry.userData.pcol, 3));
    u.over = new THREE.Mesh(g, psxNoDither(new THREE.MeshBasicMaterial({vertexColors: true, transparent: true, opacity: 0.35,
                                                            depthWrite: false, side: THREE.DoubleSide})));
    u.over.frustumCulled = false; u.over.renderOrder = 2;
    m.add(u.over);
  }
  // the same faces as the mesh draws: its culling (the room's back faces showed through as green sheets, 3/1, user
  // 2026-11-07) and its ordering-table depth bias (without it the wash failed the depth test against its own mesh)
  const side = ($('cull').checked && !u.both) ? THREE.FrontSide : THREE.DoubleSide, ob = (!$('otbias') || $('otbias').checked) && u.otb;
  const om = u.over.material;
  if (m.geometry.attributes.otb && !u.over.geometry.attributes.otb) u.over.geometry.setAttribute('otb', m.geometry.attributes.otb);
  if (om.side !== side || om.userData.ob !== ob) {
    om.side = side; om.userData.ob = ob; om.onBeforeCompile = otShader(ob, m.geometry); om.customProgramCacheKey = () => 'over' + (ob ? 1 : 0) + otMask(m.geometry); om.needsUpdate = true;
  }
  u.over.visible = true;
}

// Reapply the ordering table as a depth bias. polygonOffset is useless here: the renderer runs a
// logarithmic depth buffer, so depth is written by the fragment shader and glPolygonOffset never sees it.
// Instead pull the vertex a few units along its OWN eye ray before projection -- moving along the ray
// leaves the projected x/y bit-identical and only shortens w, which is exactly what log depth reads.
// The game's two layers for the 3D world (8006DBB8 sorts them into the top OT 0x800AFF98): the room OT 0x800B4080
// (room objects with +0x2A == 0, i.e. sections with ot 0; boards with flag 0x800) is drawn first, under everything; the
// actor OT 0x800B4EC8 (org 0x800AFFC8, read from RAM: sections with ot 2, actors, boards without 0x800) after it,
// every polygon sorted by its own Z. So an item glint is hidden by an ot 2 wall in front of it (2/6: no glint from
// behind the wall, glint seen with line of sight, glintshot.js), but never by ot 0 geometry (the 7/1 moths show whole
// against their lamp, lampshot.js). The stencil records which layer each pixel's front surface came from:
// 1 = room OT, 0 = actor OT. otlSweep marks every material once; otlBoard sets a board up for its layer.
// ot 2 room sections are actor-OT geometry too, and get the actors' treatment (otlActors, layer 0): drawn before the
// ot 0 room (renderOrder -1), marking the stencil 2 that room-OT faces skip, depth-sorted against actors and other ot 2
// faces. BUGS 27 (user 2026-10-18: "2/643 doors fall through the floor (must rest on it)"): 2/16's ten doors
// (STG2_643_3, the Tyrants' entry) end 145 - 404 units under the ot 0 floor (y 0) in the game too (VM vmpose.js 2/16
// 2:21, F396: the bake's end pose within 3 units), and the game's own frame (gvmfx.js full mode, F100) shows them
// lying on the floor, the room OT being drawn first; the depth buffer hid them. Blended ot 2 faces (transparent
// materials, the STP twins) stay depth-tested against the ot 0 room: OPEN.
// Inside the actor OT the game sorts whole primitives: a board by its 4 corners' average Z (80099304: RotTransPers4,
// otz >> 3 into 0x800AFFC8), an HMD polygon by its own average Z. The smoke after the 2/16 doors fall (boards 0x41E,
// 860 high, centred at or under the floor) shows over the doors in the game's frames, but the doors' near edges hid it
// per pixel here (BUGS 27, "smoke cut off": 27838 px at the 2/16 game camera). So opaque ot 2 sections write stencil 6
// (2 | 4: bit 4 = an ot 2 polygon is the front surface), and before the actor-OT boards (renderOrder 12, 13; the room-OT
// ones, 10 and 11, keep the per-pixel depth) two depth-only passes put the depth of the nearest such polygon's quad
// average on those pixels (otzFlat). Actors still test per pixel against ot 2 sections.
function otlMark(M, ref) {
  M.stencilWrite = true; M.stencilWriteMask = 0xFF; M.stencilRef = ref; M.stencilFunc = THREE.AlwaysStencilFunc;
  M.stencilFail = THREE.KeepStencilOp; M.stencilZFail = THREE.KeepStencilOp; M.stencilZPass = THREE.ReplaceStencilOp;
  // the room OT is drawn before the actor OT, so a room-OT face never covers an actor: not where the stencil is 2
  // (otlActors; (1 & 2) == (s & 2) passes 0 and 1). The opaque actors draw first (renderOrder -1) for this.
  if (ref === 1) { M.stencilFunc = THREE.EqualStencilFunc; M.stencilFuncMask = 2; }
  M.userData.otl = 1;
}
// Free-camera layer depth (viewer mode only, NOT THE GAME; user 2026-11-12 on 10/3A6 "draw order": the sandbags,
// covered car and lamp pole of the ot 2 room drew over the ot 0 cable car standing in front of them). The game paints
// the whole room OT under the actor OT, which its cameras never show from behind an ot 0 object; a free camera does.
// Each opaque ot 0 room mesh gets a depth-only pre-pass (renderOrder -2, before the ot 2 sections and actors at -1)
// pushed OTPRE_UNITS back along the eye ray: an ot 2 face or actor more than that behind an ot 0 surface fails the depth
// test and the room OT draws there as usual; one sunk less deep (the 2/16 doors, 145 - 404 under the ot 0 floor, BUGS 27)
// still shows over it, as in the game. Game mode (GVM.on) writes no depth here: the game's rule exactly.
const OTPRE_UNITS = 1000;
// Per-room push (NOT THE GAME, free camera only): D/093 (user 2026-11-29: "the window frame is not occluded by desk
// underside", "drawing order"): the office desk is ot 0, the x 19 window wall and frame ot 2, only 483 - 1157 units
// behind the desk's knee faces along the ray (measured at the knee-space view), so most of it passed the 1000 push and
// the room OT drew the desk under the frame. Nothing ot 2 sinks into that desk, so 100 there.
// 10/2D2 (user 2026-11-30, "the barbwire rendering over the ceiling", "rendering order"): the ot 2 barbwire strip on the wall
// top (tris 212/213, y -3000..-3500) lies ~500 behind the ot 0 cabin ceiling (tris 884/885, y -3000) along the ray, so
// it drew over the ceiling. 100 also hides the fence parts sunk under the ot 0 ground (free camera only).
const OTPRE_ROOM = {ROOM_D_093: 100, ROOM_10_2D2: 100, ROOM_3_3D8: 100};   // 3/3D8: ot 2 ladder 1500 above the ot 0 ceiling (user 2026-11-30)
const OTPRE_U = {value: OTPRE_UNITS};
const OTPRE = {};
function otPreMat(M) {
  const k = (M.side) + '|' + (M.map ? M.map.uuid : '-') + '|' + M.alphaTest;
  if (OTPRE[k]) return OTPRE[k];
  const P = new THREE.MeshBasicMaterial({map: M.map || null, alphaTest: M.alphaTest || 0, side: M.side, colorWrite: false, depthWrite: true});
  P.userData.otl = 1;
  P.onBeforeCompile = sh => {
    sh.uniforms.otPreU = OTPRE_U;
    sh.vertexShader = 'uniform float otPreU;\n' + sh.vertexShader.replace('#include <project_vertex>', THREE.ShaderChunk.project_vertex.replace(
      'gl_Position = projectionMatrix * mvPosition;',
      `mvPosition.xyz += normalize(mvPosition.xyz) * otPreU;
	gl_Position = projectionMatrix * mvPosition;`));
    if (typeof wfPreShader === 'function') wfPreShader(sh);   // option wallFix: the breach's broken bricks write no depth (wallfix.js)
  };
  P.customProgramCacheKey = () => 'otpre-wf-u';
  return OTPRE[k] = P;
}
function otPreBefore() {
  this.material.depthWrite = !(typeof GVM !== 'undefined' && GVM.on);
  const v = ($('model') && $('model').value || '').replace(/^cat:/, '');
  OTPRE_U.value = v in OTPRE_ROOM ? OTPRE_ROOM[v] : OTPRE_UNITS;
}
function otPre(m) {
  const u = m.userData;
  let p = u.otPre;
  const want = u.ot === 0 && !m.material.transparent;
  if (!want) { if (p) p.visible = false; return; }
  if (!p) {
    p = u.otPre = new THREE.Mesh(m.geometry, otPreMat(m.material));
    p.frustumCulled = false; p.raycast = () => {}; p.renderOrder = -2; p.userData.otPrePass = true;
    p.onBeforeRender = otPreBefore; m.add(p);
  }
  const P = otPreMat(m.material);
  if (p.material !== P) p.material = P;
  p.visible = true;
}
function otlSweep(root) {
  const flat = []; let r0 = null;
  root.traverse(o => {
    if (o.isSprite || !o.material || o.userData.otlActor || o.userData.otPrePass || o.userData.otlXray) return;
    if (o.userData.cs && o.userData.ot !== undefined) otPre(o);
    // room meshes and their overlays/blended twins carry the section's ot; everything else is actor-OT geometry
    const u = o.userData && o.userData.cs ? o.userData : o.parent && o.parent.userData && o.parent.userData.cs ? o.parent.userData : null;
    // NOT THE GAME (user 2026-11-24, 6/0): the streamed outdoor assemblies (LOC_) are depth-tested as one mesh. The game
    // draws only its streamer's window of chunks, so its no-depth ot 2 chunks never stand behind ot 0 rock; drawing the
    // whole coast that way painted the far fogged chunks black over the near rock, and drawing only the window
    // (controls.js navLocHide) showed chunks popping in. All chunks, depth-tested, fogged as the game fogs them.
    // solid too: the rock covers actors by depth (user 2026-11-24: the Tyrant was not occluded by the rock).
    // u.depth: roomfill faces marked depth (the 4/0D6 upper storey's railings): real geometry, so depth-tested like a decal, not
    // drawn over the room OT (user 2026-11-15: they showed through the game's wall in front)
    const dec = u && u.ot === 2 && (u.depth || otlDecal(u === o.userData ? o : o.parent, () => r0 || (r0 = otlRoomTris(root))));
    for (const M of Array.isArray(o.material) ? o.material : [o.material])
      if (!M.userData.otl) { otlMark(M, u && (u.ot === 0 || dec) ? 1 : u && u.ot === 2 && !M.transparent ? 6 : 0);
        if (u && u.solid && M.stencilFunc === THREE.EqualStencilFunc) M.stencilFunc = THREE.AlwaysStencilFunc;   // CAT_SOLID: over actors by depth
        // CAT_SOLID_REF (NOT THE GAME, user 2026-12-01 on 3/29B: "the cocoons are drawn with bad drawing order, they do not
        // occlude anything"): a solid face wrote stencil 1 = "room-OT pixel", so the blended ot 2 ceiling webs' twins (otlXray,
        // stencil Equal 1, no depth in game mode / pulled 1000 toward the eye in viewer mode) painted over the cocoons from
        // behind (2648 px at the user's view). Solid faces write 0, as actor-OT geometry: everything meets them by depth.
        if (u && u.solid && M.stencilRef === 1) M.stencilRef = 0;
        if (u && u.ot === 2 && M.transparent && !dec && !u.solid && !Array.isArray(o.material) && (o.userData.cs || o === u.twin)) otlXray(o, M);
        else if (o.userData.otlXrayMesh && M === o.material) o.userData.otlXrayMesh.visible = false; }
    if (o.userData.cs && u.ot === 2 && !o.material.transparent && !dec) { if (o.renderOrder !== -1) o.renderOrder = -1; flat.push(o); }
  });
  for (const m of flat) otzFlat(m);
}
// Blended ot 2 room faces (additive glows, STP twins) are actor-OT polygons: the game draws them after the whole room OT,
// so no ot 0 face ever covers them (2/6 switch, user 2026-12-01: "distance based culling of button glow?" - the cyan
// additive quad (faces 0-1, x 81) sits 4 units behind the ot 0 panel frame (face 882, x 85); seen from the side the frame
// won the depth test and the glow vanished, while the game's own frame (psxSoft) shows it). As the boards (otlBoard):
// the face itself is depth-tested where an actor-OT surface is in front (stencil != 1, writes no stencil), and a twin
// draws it over the room-OT pixels (stencil == 1) with no depth test in game mode, the game's rule; in viewer mode (free
// camera, NOT THE GAME) the twin is depth-tested with its depth pulled OTPRE_UNITS toward the eye, the ot 0 pre-pass rule.
// 2/16 (ROOM_2_643) capsule lids (user 2026-12-01: "the doors here fall under ground, fix door-floor contact for one time
// door fall animation, they are drawn because of drawing order but if you make floor take drawing priority, the doors
// will be hidden under the floor"). The one-shot clip (section STG2_643_3, coords 12..21) ends with every lid wholly under
// the floor (y 0; top 145..278, bottom 269..404 below it, up to 580 mid-fall); the PSX draws them over the floor by OT
// order, so the game never shows it. Here each lid's matrix is lifted, frame by frame, just enough that its lowest corner
// stays LID_FLOOR.gap above the floor; rotation and the fall's timing are the game's. The draw order is left alone.
// window.LID_FLOOR_OFF = true before the room loads: the game's data (A/B).
const LID_FLOOR = {ROOM_2_643: {clip: 1, floor: 0, gap: 4}};
const lidFloorDone = new WeakSet();
function lidFloorFix(meta, bin) {
  const L = LID_FLOOR[meta.id], c = L && meta.clips[L.clip];
  if (!c || window.LID_FLOOR_OFF === true || lidFloorDone.has(bin)) return;
  lidFloorDone.add(bin);
  const W = new Float32Array(bin, c.off, c.frames * c.n * 12), by = {};
  for (const q of meta.corners) (by[q[3]] || (by[q[3]] = [])).push(q);
  const st = window.lidFloorStat = {frames: 0, max: 0};
  for (const s of meta.sections) {
    if (s.clip !== L.clip) continue;
    for (let k = s.base; k < s.base + s.n; k++) {
      const P = by[k]; if (!P) continue;
      for (let f = 0; f < c.frames; f++) {
        const o = (f * c.n + k) * 12; let y = -Infinity;
        for (const p of P) y = Math.max(y, W[o + 3] * p[0] + W[o + 4] * p[1] + W[o + 5] * p[2] + W[o + 10]);
        const d = y - L.floor;   // closed lids stand exactly on the floor (y 0) and stay as the game has them
        if (d > 0) { W[o + 10] -= d + L.gap; st.frames++; st.max = Math.max(st.max, Math.round(d + L.gap)); }
      }
    }
  }
}
function otlXray(o, M) {
  M.stencilWrite = true; M.stencilWriteMask = 0; M.stencilRef = 1; M.stencilFunc = THREE.NotEqualStencilFunc; M.stencilFuncMask = 0xFF;
  let x = o.userData.otlXrayMesh;
  if (!x) { x = o.userData.otlXrayMesh = new THREE.Mesh(o.geometry); x.frustumCulled = false; x.raycast = () => {};
    x.userData.otlXray = true; x.onBeforeRender = otlTwinBefore; o.add(x); }
  if (x.material && x.material !== M) x.material.dispose();
  const T = x.material = M.clone(), ob = M.onBeforeCompile, ok = M.customProgramCacheKey;
  T.onBeforeCompile = sh => {
    if (ob) ob(sh);
    if (sh.vertexShader.includes('#include <project_vertex>')) sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', THREE.ShaderChunk.project_vertex);
    sh.vertexShader = sh.vertexShader.replace('gl_Position = projectionMatrix * mvPosition;',
      `{ float otd = length(mvPosition.xyz); mvPosition.xyz *= max(0.05, (otd - ${OTPRE_UNITS.toFixed(1)}) / otd); }
	gl_Position = projectionMatrix * mvPosition;`);
  };
  T.customProgramCacheKey = () => 'otlXray|' + (ok ? ok.call(M) : '');
  T.stencilWrite = true; T.stencilWriteMask = 0; T.stencilRef = 1; T.stencilFunc = THREE.EqualStencilFunc; T.stencilFuncMask = 0xFF;
  T.userData.otl = 1; x.renderOrder = o.renderOrder; x.visible = true;
}
// A decal: an ot 2 room object lying flat on ot 0 room faces (the 0/0, 8/0, 3/x Umbrella wall sign). The game sorts it
// in the actor OT, so from its fixed cameras it is never under room geometry; from a free camera the room-OT-under-actor
// rule drew it through the beams in front of it (user 2026-11-02: "the sign is supposed to be occluded by everything
// that stands in front of it"). A decal takes the room's per-pixel depth (stencil 1, like ot 0); its OT bias still puts
// it in front of its own wall. Test: every triangle's corners within DECAL_GAP of the plane of an ot 0 triangle with the
// same facing, its centroid inside that triangle. Cached per mesh (userData.decal).
// (the church sign stands 60 units in front of its wall: DECAL_GAP 80; welded room meshes are indexed)
// Same facing only (signed): a face lying on an OPPOSITE-facing ot 0 face is the other side of a thin shell, not a decal
// (0/193 lamp cover fill: outside ot 2 on the inside ot 0 cone was taken for a decal and the ot 2 bulb drew over it).
const DECAL_GAP = 80;
function otlTriIdx(g) { const I = g.index; return I ? (t, k) => I.getX(t * 3 + k) : (t, k) => t * 3 + k; }
function otlTriN(g) { return g.index ? g.index.count / 3 : g.attributes.position.count / 3; }
function otlRoomTris(root) {
  const T = [];
  root.traverse(o => {
    if (!o.isMesh || !o.userData.cs || o.userData.ot !== 0 || o.material.transparent) return;
    const g = o.geometry, p = g.attributes.position; if (!p) return;
    const ix = otlTriIdx(g), nt = otlTriN(g);
    for (let t = 0; t < nt; t++) {
      const a = new THREE.Vector3().fromBufferAttribute(p, ix(t, 0)), b = new THREE.Vector3().fromBufferAttribute(p, ix(t, 1)), c = new THREE.Vector3().fromBufferAttribute(p, ix(t, 2));
      const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)); if (n.lengthSq() < 1e-6) continue;
      n.normalize(); T.push({a, b, c, n, d: n.dot(a), lo: a.clone().min(b).min(c), hi: a.clone().max(b).max(c)});
    }
  });
  return T;
}
function otlDecal(m, tris) {
  if (!m || !m.isMesh) return false;
  if (m.userData.decal !== undefined) return m.userData.decal;
  const g0 = m.geometry, p = g0.attributes.position, ix = otlTriIdx(g0), nt = p ? otlTriN(g0) : 0; let ok = nt > 0 && nt <= 200;
  if (ok) {
    const T = tris(), q = [0, 1, 2].map(() => new THREE.Vector3()), g = new THREE.Vector3(), t3 = new THREE.Triangle(), bc = new THREE.Vector3();
    for (let t = 0; ok && t < nt; t++) {
      for (let k = 0; k < 3; k++) q[k].fromBufferAttribute(p, ix(t, k));
      const n = new THREE.Vector3().subVectors(q[1], q[0]).cross(new THREE.Vector3().subVectors(q[2], q[0]));
      if (n.lengthSq() < 1e-6) continue; n.normalize();
      g.copy(q[0]).add(q[1]).add(q[2]).multiplyScalar(1 / 3);
      ok = T.some(w => w.n.dot(n) > 0.999 && q.every(v => Math.abs(w.n.dot(v) - w.d) < DECAL_GAP) &&
        g.x >= w.lo.x - DECAL_GAP && g.x <= w.hi.x + DECAL_GAP && g.y >= w.lo.y - DECAL_GAP && g.y <= w.hi.y + DECAL_GAP && g.z >= w.lo.z - DECAL_GAP && g.z <= w.hi.z + DECAL_GAP &&
        (t3.set(w.a, w.b, w.c).getBarycoord(g.clone().addScaledVector(w.n, w.d - w.n.dot(g)), bc), bc.x >= -0.01 && bc.y >= -0.01 && bc.z >= -0.01));
    }
  }
  return m.userData.decal = ok;
}
// The depth-only passes for the boards (above): A sets the far plane on the stencil-6 pixels, B draws every polygon of
// the section at its quad's average view depth (each vertex moved along its own eye ray, so x/y stay put) with LessEqual,
// leaving the nearest one, the polygon the game draws last there.
// catLoad helper: per quad (qa) its plane; a quad whose centroid lies in a larger (1.5x area) quad on the same plane with
// the same facing and the same OT gets layer = host + 1. Planes are bucketed (normal to 0.01, offset to 4 units).
function catInlays(C, nf, qa, otOf, layer) {
  const Q = [];
  for (let f = 0; f < nf; f++) {
    if (qa[f] >= 0 && qa[f] !== f) continue;
    const fs = qa[f] >= 0 ? [f, f + 1] : [f];
    const tris = fs.map(g => [0, 1, 2].map(k => C[g * 3 + k]));
    const [a, b, c] = tris[0];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], L = Math.hypot(n[0], n[1], n[2]);
    if (L < 1e-6) continue;
    n[0] /= L; n[1] /= L; n[2] /= L;
    let area = 0, k = 0; const g = [0, 0, 0];
    for (const t of tris) {
      const p = [t[1][0] - t[0][0], t[1][1] - t[0][1], t[1][2] - t[0][2]], q = [t[2][0] - t[0][0], t[2][1] - t[0][1], t[2][2] - t[0][2]];
      area += Math.hypot(p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]) / 2;
      for (const x of t) { g[0] += x[0]; g[1] += x[1]; g[2] += x[2]; k++; }
    }
    g[0] /= k; g[1] /= k; g[2] /= k;
    Q.push({f, fs, n, d: n[0] * a[0] + n[1] * a[1] + n[2] * a[2], area, ot: otOf[C[f * 3][3]], tris, g});
  }
  const B = {};
  for (const q of Q) (B[q.ot + '|' + q.n.map(x => Math.round(x * 100)).join(',') + '|' + Math.round(q.d / 4)] ||= []).push(q);
  const inTri = (P, t, n) => {
    for (let e = 0; e < 3; e++) {
      const A = t[e], Bv = t[(e + 1) % 3], E = [Bv[0] - A[0], Bv[1] - A[1], Bv[2] - A[2]], W = [P[0] - A[0], P[1] - A[1], P[2] - A[2]];
      const x = [E[1] * W[2] - E[2] * W[1], E[2] * W[0] - E[0] * W[2], E[0] * W[1] - E[1] * W[0]];
      if (x[0] * n[0] + x[1] * n[1] + x[2] * n[2] < -1e-3 * Math.hypot(E[0], E[1], E[2])) return false;
    }
    return true;
  };
  let hit = 0;
  // the host = the smallest-area quad that passes (the first in the bucket's order among equal areas). Searched in area
  // order from the first quad 1.5x larger, so the first match is that host; a box test first: the centroid projected on
  // the host's plane (what inTri tests) lies in the host's box, so the centroid itself lies in it grown by its distance
  // to that plane plus the quad's bend (h.flat) (+ inTri's 1e-3 slack). Same hosts as the all-pairs scan, which took 860 ms on 8/0BF (2026-11-25:
  // "loading pretty long ... with a sound skip"). window.CAT_INLAY_ALLPAIRS = true: the old scan (A/B)
  const allPairs = window.CAT_INLAY_ALLPAIRS === true;
  for (const qs of Object.values(B)) {
    if (qs.length < 2) continue;
    if (allPairs) {
      for (const q of qs) {
        let host = null;
        for (const h of qs)
          if (h !== q && h.area > q.area * 1.5 && Math.abs(h.d - q.d) < 2 && h.n[0] * q.n[0] + h.n[1] * q.n[1] + h.n[2] * q.n[2] > 0.999 &&
              h.tris.some(t => inTri(q.g, t, h.n)) && (!host || h.area < host.area)) host = h;
        q.host = host;
      }
    } else {
      for (const h of qs) {
        const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (const t of h.tris) for (const x of t) for (let i = 0; i < 3; i++) { if (x[i] < lo[i]) lo[i] = x[i]; if (x[i] > hi[i]) hi[i] = x[i]; }
        h.lo = lo; h.hi = hi;
        let w = 0; for (const t of h.tris) for (const x of t) w = Math.max(w, Math.abs(h.n[0] * x[0] + h.n[1] * x[1] + h.n[2] * x[2] - h.d));
        h.flat = w;   // a bent quad's second triangle leaves its first one's plane by up to this
      }
      const S = qs.map((q, i) => i).sort((i, j) => qs[i].area - qs[j].area || i - j).map(i => qs[i]);
      for (const q of qs) {
        let host = null, lo = 0, hi = S.length;
        const amin = q.area * 1.5, g = q.g;
        while (lo < hi) { const m = (lo + hi) >> 1; if (S[m].area > amin) hi = m; else lo = m + 1; }
        for (let i = lo; i < S.length; i++) {
          const h = S[i];
          if (h === q || Math.abs(h.d - q.d) >= 2 || h.n[0] * q.n[0] + h.n[1] * q.n[1] + h.n[2] * q.n[2] <= 0.999) continue;
          const e = Math.abs(h.n[0] * g[0] + h.n[1] * g[1] + h.n[2] * g[2] - h.d) + h.flat + 0.01;
          if (g[0] < h.lo[0] - e || g[0] > h.hi[0] + e || g[1] < h.lo[1] - e || g[1] > h.hi[1] + e || g[2] < h.lo[2] - e || g[2] > h.hi[2] + e) continue;
          if (h.tris.some(t => inTri(g, t, h.n))) { host = h; break; }
        }
        q.host = host;
      }
    }
    const lv = q => q.host ? 1 + lv(q.host) : 0;   // an inlay on an inlay is one more
    for (const q of qs) if (q.host) { hit++; for (const f of q.fs) layer[f] = Math.max(layer[f], layer[q.host.f] + lv(q)); }
  }
  catInlays.last = hit;
}
const OTZ = {};
function otzMat(far, side) {
  const k = far ? 'A' : 'B' + side;
  if (OTZ[k]) return OTZ[k];
  const M = new THREE.MeshBasicMaterial({colorWrite: false, depthWrite: true, transparent: true, blending: THREE.NoBlending,
                                         side: far ? THREE.DoubleSide : side});
  M.depthFunc = far ? THREE.AlwaysDepth : THREE.LessEqualDepth;
  M.stencilWrite = true; M.stencilWriteMask = 0; M.stencilRef = 4; M.stencilFuncMask = 4; M.stencilFunc = THREE.EqualStencilFunc;
  M.stencilFail = THREE.KeepStencilOp; M.stencilZFail = THREE.KeepStencilOp; M.stencilZPass = THREE.KeepStencilOp;
  M.userData.otl = 1;
  M.onBeforeCompile = sh => {
    if (far) { sh.fragmentShader = sh.fragmentShader.replace('#include <logdepthbuf_fragment>', '#include <logdepthbuf_fragment>\n\tgl_FragDepth = 1.0;'); return; }
    const chunk = THREE.ShaderChunk.project_vertex.replace('gl_Position = projectionMatrix * mvPosition;',
      `vec4 otzV = modelViewMatrix * vec4(otzC, 1.0);
	if (mvPosition.z < -0.001 && otzV.z < -0.001) mvPosition.xyz *= otzV.z / mvPosition.z;
	gl_Position = projectionMatrix * mvPosition;`);
    sh.vertexShader = 'attribute vec3 otzC;\n' + sh.vertexShader.replace('#include <project_vertex>', chunk);
  };
  M.customProgramCacheKey = () => 'otz' + k;
  return OTZ[k] = M;
}
function otzFlat(m) {
  const g = m.geometry, P = g.attributes.position, d = g.userData;
  if (!P || P.count % 3) return;
  let C = g.attributes.otzC;
  if (!C) {
    // a quad is (v0, v1, v2) then (v2, v1, v3) (loadCat's pairing); uq = the partner's corner off the shared edge
    const n = P.count / 3, uq = new Int32Array(n).fill(-1), key = i => P.getX(i).toFixed(1) + ',' + P.getY(i).toFixed(1) + ',' + P.getZ(i).toFixed(1);
    for (let t = 0; t + 1 < n; t++) {
      const a = [0, 1, 2].map(j => key(t * 3 + j)), b = [0, 1, 2].map(j => key(t * 3 + 3 + j));
      if (b[0] !== a[2] || b[1] !== a[1] || b[2] === a[0]) continue;
      uq[t] = t * 3 + 5; uq[t + 1] = t * 3; t++;
    }
    C = new THREE.BufferAttribute(new Float32Array(P.count * 3), 3); g.setAttribute('otzC', C);
    d.otzUq = uq; d.otzV = -1;
  }
  if (d.otzV !== P.version) {
    const p = P.array, c = C.array, uq = d.otzUq;
    for (let t = 0; t < uq.length; t++) {
      const i = t * 9, q = uq[t], k = q >= 0 ? 4 : 3;
      for (let e = 0; e < 3; e++) {
        const s = (p[i + e] + p[i + 3 + e] + p[i + 6 + e] + (q >= 0 ? p[q * 3 + e] : 0)) / k;
        c[i + e] = c[i + 3 + e] = c[i + 6 + e] = s;
      }
    }
    C.needsUpdate = true; d.otzV = P.version;
  }
  const side = m.material.side === THREE.FrontSide ? THREE.FrontSide : THREE.DoubleSide;
  let A = m.userData.otzA, B = m.userData.otzB;
  if (!A) {
    A = m.userData.otzA = new THREE.Mesh(g, otzMat(true)); B = m.userData.otzB = new THREE.Mesh(g, otzMat(false, side));
    for (const x of [A, B]) { x.frustumCulled = false; x.raycast = () => {}; x.userData.otzPass = true; m.add(x); }
    A.renderOrder = 11.5; B.renderOrder = 11.6;
  }
  if (B.material !== otzMat(false, side)) B.material = otzMat(false, side);
  A.visible = B.visible = m.visible;
}
// Move room section i (a CAT_OTSW one) to OT ot: the bias, the stencil layer (otlSweep marks the new materials), the
// render order and the otzFlat passes follow userData.ot. The materials are rebuilt (catApplyToggles) only on a change.
function catSetOt(i, ot, step) {
  if (!cur || cur.kind !== 'cat') return false;
  let hit = false;
  // step: the bias step, default the OT's own (ot - otMin); trapFloor gives -1 (behind the coplanar floor it slides under)
  const st = step !== undefined ? step : ot - (cur.otMin | 0);
  for (const m of meshes) {
    const u = m.userData;
    if (u.sec !== i || u.ot === null || (u.ot === ot && u.otStep === st)) continue;
    const A = m.geometry.attributes.otb, L = m.geometry.userData.lay;
    u.ot = ot; u.otStep = st;
    for (let k = 0; k < A.count; k++) A.array[k] = u.otStep + L[k];
    A.needsUpdate = true; u.otb = A.array.some(v => v !== 0);
    if (ot !== 2) for (const x of [u.otzA, u.otzB]) if (x) x.visible = false;
    otPre(m);
    hit = true;
  }
  if (hit) catApplyToggles();
  return hit;
}
// a world board by its 80099304 flags: 0x800 = the room OT, else the actor OT; 0x1000 = that table's entry 0 (its front)
function otlTwinBefore() { const T = this.material, v = !(typeof GVM !== 'undefined' && GVM.on); if (T.depthTest !== v) T.depthTest = v; }
function otlBoard(sp, fl) {
  const M = sp.material, room = !!(fl & 0x800), front = !!(fl & 0x1000);
  // actor OT, sorted: depth-tested where an actor-OT surface is in front, drawn whole over room-OT surfaces (the twin).
  // Room OT front: over the room-OT surfaces only (twin alone). Room OT sorted: depth-tested. Actor OT front: over all.
  const twin = room === front;
  const set = (T, k, v) => { if (T[k] !== v) { T[k] = v; T.needsUpdate = true; } };
  set(M, 'visible', !(room && front));
  set(M, 'depthTest', !front);
  M.stencilWrite = !room && !front; M.stencilWriteMask = 0; M.stencilRef = 1; M.stencilFunc = THREE.NotEqualStencilFunc;
  M.userData.otl = 1;
  let tw = sp.userData.otlTwin;
  if (twin && !tw) {
    tw = sp.userData.otlTwin = new THREE.Sprite(M.clone()); sp.add(tw);
    // Free camera (viewer mode, NOT THE GAME; user 2026-11-24, 7/1A9 fires seen through the brick wall: "wall drawing
    // order, does not occlude fire"): the twin is depth-tested, its depth pulled OTPRE_UNITS toward the eye, the rule the
    // ot 0 pre-pass gives ot 2 faces and actors (otPreMat): a room face more than that in front of the board hides it, a
    // floor it stands in or a wall it leans on does not. Game mode (GVM.on): no depth test, the game's rule exactly.
    const ob = M.onBeforeCompile, ok = M.customProgramCacheKey;
    tw.material.onBeforeCompile = sh => {
      if (ob) ob(sh);
      sh.vertexShader = sh.vertexShader.replace('gl_Position = projectionMatrix * mvPosition;',
        `{ float otd = length(mvPosition.xyz); mvPosition.xyz *= max(0.05, (otd - ${OTPRE_UNITS.toFixed(1)}) / otd); }
	gl_Position = projectionMatrix * mvPosition;`);
    };
    tw.material.customProgramCacheKey = () => 'otlTwin|' + (ok ? ok.call(M) : '');
    tw.onBeforeRender = otlTwinBefore;
  }
  if (!tw) return;
  tw.visible = twin;
  const T = tw.material;
  for (const k of ['map', 'blending', 'opacity', 'alphaTest', 'transparent']) set(T, k, M[k]);
  T.color.copy(M.color); set(T, 'visible', true);   // depthTest: otlTwinBefore, per frame
  T.stencilWrite = true; T.stencilWriteMask = 0; T.stencilRef = 1; T.stencilFunc = THREE.EqualStencilFunc; T.userData.otl = 1;
  tw.renderOrder = sp.renderOrder;
}

// The actors, by the table 8006D874 puts them in: +0x320 & 0x2000 -> the HUD OT 0x800B5050 (over everything: an item
// in its pickup, 80087784 sub-state 0 sets it), else +0x8B4 != 0 -> the room OT (as an ot 0 section), else the actor
// OT. Actor OT: drawn before the ot 0 room (renderOrder -1) and marks the stencil 2, which the room-OT faces skip -
// so an actor shows whole over ot 0 floors and walls it is sunk into (the 3/7 Shotgun lies at y 0 inside the 200-high
// ot 0 platform; user 2026-10-04: "the shotgun model is under the floor") and is depth-sorted against ot 2 sections,
// as the game's Z sort. HUD OT: last, after a depth clear (its own faces still sort). Layers come from the game in game
// mode (a.gvm: +0x320, +0x8B4); viewer mode has every actor in the actor OT.
const OTL_HUD = {frame: -1};
function otlHudClear(r) {
  const f = r.info.render.frame;
  if (OTL_HUD.frame === f) return;
  OTL_HUD.frame = f; r.state.buffers.depth.setMask(true); r.clearDepth();
}
function otlActors() {
  if (typeof evActors === 'undefined') return;
  for (const a of evActors) {
    const m = a.mesh; if (!m || !m.material) continue;
    const g = typeof GVM !== 'undefined' && GVM.on && a.gvm ? a.gvm : null;
    const layer = g && (g.fl & 0x2000) ? 2 : g && g.ot ? 1 : 0, M = m.material;
    m.userData.otlActor = true;
    if (m.userData.under) m.userData.under.visible = layer !== 0;   // the under-floor pass (events.js ACTOR_ON_TOP)
    if (m.userData.otlLayer === layer && M.userData.otlA === layer) continue;
    const was = m.userData.otlLayer;
    m.userData.otlLayer = layer; M.userData.otlA = layer; M.userData.otl = 1;
    M.stencilWrite = true; M.stencilWriteMask = 0xFF; M.stencilFuncMask = 0xFF;
    M.stencilFail = THREE.KeepStencilOp; M.stencilZFail = THREE.KeepStencilOp; M.stencilZPass = THREE.ReplaceStencilOp;
    if (layer === 1) { M.stencilRef = 1; M.stencilFunc = THREE.EqualStencilFunc; M.stencilFuncMask = 2; }
    else { M.stencilRef = layer === 0 ? 2 : 0; M.stencilFunc = THREE.AlwaysStencilFunc; }
    if (layer === 2) {
      M.transparent = true; M.blending = THREE.NoBlending; m.renderOrder = 1e6; m.onBeforeRender = otlHudClear;
    } else {
      if (was === 2) { M.transparent = M.opacity < 1; M.blending = THREE.NormalBlending; m.onBeforeRender = () => {}; }
      m.renderOrder = layer === 0 ? -1 : 0;
    }
    M.needsUpdate = true;
  }
}

function otlDispose(sp) { if (sp.userData.otlTwin) sp.userData.otlTwin.material.dispose(); }

const OT_BIAS_UNITS = 4;
// the bias per vertex comes from the geometry's `otb` attribute (OT steps, see loadCat)
// Room uv is interpolated at the CENTROID of the covered samples (user 2026-10-19, BUGS 42). With MSAA the default
// shades an edge pixel at its centre, which can lie outside the triangle, so the uv ran past the face: by up to dozens
// of texels on faces seen edge-on, picking up whatever sat next to the face in the atlas. The PS1 never samples outside
// a face; centroid keeps the lookup inside it (both the original rooms and the optimised-rooms mod). fps.js overlays too.
const CENTROID_UV = sh => {
  for (const k of ['vertexShader', 'fragmentShader']) {
    const st = k === 'vertexShader' ? 'uv_pars_vertex' : 'uv_pars_fragment';
    sh[k] = sh[k].replace(`#include <${st}>`, THREE.ShaderChunk[st].replace('varying vec2 vUv;', 'centroid varying vec2 vUv;'));
  }
};
// Seam blend (option seamFix, seamfix.js; NOT THE GAME): sfA / sfB = a neighbour's texel continued over a broken
// same-texture edge (atlas uv) and a weight, 1 on the edge falling to 0 across a band. The face keeps its own texel
// beyond the band; on the edge both faces show the same half-and-half colour. No attribute (option off) = weight 0 = the
// texel exactly as drawn. The other texel blends only where it is opaque; alpha (cut-out / STP) stays the face's own.
// Vertex attribute budget (2026-11-22): WebGL allows 16 attributes per program. The room shader declared sfA, sfB, lmUv,
// cbA-C and bvB/R/T on every room mesh (14-16 with otb, wnd, tcw), so anything adding one more failed to link and the
// whole mesh vanished (the stage 10 gutter water: wfxR; baked AO: uv2). Now an attribute the mesh does not have is a
// constant equal to what WebGL feeds a missing attribute (vec3 0 / vec4 0,0,0,1), and the program cache key carries
// which ones are real (otMask). Callers without a geometry keep all of them (unchanged).
const OT_OPT_ATTR = [['sfA', 3], ['sfB', 3], ['lmUv', 3], ['cbA', 4], ['cbB', 4], ['cbC', 4], ['bvB', 3], ['bvR', 3], ['bvT', 3]];
function otMask(g) { return g ? '|a' + OT_OPT_ATTR.map(a => g.attributes[a[0]] ? 1 : 0).join('') : ''; }
function otAttrDecl(names, has) {
  return names.map(n => { const k = OT_OPT_ATTR.find(a => a[0] === n)[1];
    return has(n) ? `attribute vec${k} ${n};\n` : `const vec${k} ${n} = vec${k}(${k === 4 ? '0.0, 0.0, 0.0, 1.0' : '0.0'});\n`; }).join('');
}
const SEAM_BLEND = (sh, has = () => true) => {
  // + the room lightmap (roomfill.js F.lightmap, NOT THE GAME): lmUv.z = 1 on game triangles that have a second uv; the
  // map (bilinear, byte 0x80 = 1.0) replaces their vertex colour, the texture stays the game's. No attribute = (0, 0, 0)
  sh.uniforms.rlmTex = typeof RLM_U !== 'undefined' ? RLM_U : {value: null};
  sh.uniforms.dbOn = typeof DB_U !== 'undefined' ? DB_U : {value: 0};   // option texDeband (deband.js, NOT THE GAME)
  sh.uniforms.dbThr = typeof DB_T !== 'undefined' ? DB_T : {value: 0.07};
  sh.uniforms.dbMode = typeof DB_M !== 'undefined' ? DB_M : {value: 2};
  sh.uniforms.dbStr = typeof DB_S !== 'undefined' ? DB_S : {value: 0.5};
  sh.vertexShader = otAttrDecl(['sfA', 'sfB', 'lmUv', 'cbA', 'cbB', 'cbC'], has) + 'centroid varying vec3 vSfA, vSfB;\nvarying vec4 vCbA, vCbB, vCbC;\nvarying vec3 vLm;\n' +
    sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvSfA = sfA; vSfB = sfB; vCbA = cbA; vCbB = cbB; vCbC = cbC; vLm = lmUv;\n#ifdef USE_COLOR\n\tif ( lmUv.z > 0.5 ) vColor.rgb = vec3( 1.0 );   // lit by the map alone: a game corner (8, 8, 0) multiplied first left blue 0 for good (yellow)\n#endif');
  // shade edges (seamfix.js sfShadeSeams): the vertex colour fades to the mean of both sides on a hard shading line
  sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
#ifdef USE_COLOR
	{ vec3 vc = vColor.rgb, v0 = vc;
	  if ( vLm.z > 0.5 ) vc = texture2D( rlmTex, vLm.xy ).rgb * ( 255.0 / 128.0 );
	  if ( vCbA.w < 1.0 ) vc = mix( vc, vCbA.rgb, 0.5 * smoothstep( 0.0, 1.0, 1.0 - vCbA.w ) );
	  if ( vCbB.w < 1.0 ) vc = mix( vc, vCbB.rgb, 0.5 * smoothstep( 0.0, 1.0, 1.0 - vCbB.w ) );
	  if ( vCbC.w < 1.0 ) vc = mix( vc, vCbC.rgb, 0.5 * smoothstep( 0.0, 1.0, 1.0 - vCbC.w ) );
	  diffuseColor.rgb *= vc / max( v0, vec3( 1e-3 ) );
	  if ( dbOn > 0.5 ) diffuseColor.rgb += ( fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5 ) / 255.0;   // deband.js: break up 8-bit steps
	  /* zero cut removed (user 2026-11-30 "fix the changes to look like left": it crushed dark ceilings into black blotches with coloured specks); the B/19B red stays fixed by the luma grey of one-channel dark texels */ }
#endif`);
  // The GPU's texture modulation (user 2026-11-30, B/19B after the Tyrant breaks the panel: "can you fix red shadows
  // here?"): per channel (texel5 * colour) >> 7, so a channel is 0 when texel5 * colour < 128. The wall growth (tile 35,
  // CLUT 448,480) has 11750 texels (8,0,0) = 5-bit (1,0,0) under vertex colours 21..95: black on the console, but the
  // float product kept them dark red (screenshot: 51053 px mean (10,1,0) vs (7,10,11) for the other darks). Only the
  // zero cut is taken from the GPU; every product that the GPU keeps stays smooth (no banding). psxT = the texel in 5
  // bits (31 when the material has no map), v0 = the game's vertex colour (1.0 = 128).
  // NOT THE GAME (user 2026-11-30, "make that red desaturated"): where the colour is >= 128 the console keeps those
  // texels dark red (A/B with the 0-key software render showed the same patches), so a texel whose only lit channel is
  // 5-bit 1..2 is drawn grey at the same value instead.
  sh.fragmentShader = 'centroid varying vec3 vSfA, vSfB;\nvarying vec4 vCbA, vCbB, vCbC;\nvarying vec3 vLm;\nuniform sampler2D rlmTex;\nuniform float dbOn, dbThr, dbStr, dbMode;\n' + sh.fragmentShader.replace('#include <map_fragment>', `vec3 psxT = vec3( 31.0 );
#ifdef USE_MAP
	vec4 texelColor = texture2D( map, vUv );
#if __VERSION__ >= 300
	if ( dbOn > 0.5 && texelColor.a > 0.5 ) {   // NOT THE GAME (deband.js v4): 2x2 sub-pixels and / or 5-bit step smoothing
	  ivec2 ts = textureSize( map, 0 ); vec2 pt = vUv * vec2( ts ), p = pt - 0.5, fp = floor( p ), f = p - fp;
	  ivec2 c0 = ivec2( floor( pt ) ), lo = ivec2( 0 ), hi = ts - 1, b = ivec2( fp );
	  if ( ts.x % 256 == 0 && ts.y % 256 == 0 ) { lo = ( c0 / 256 ) * 256; hi = lo + 255; }
	  vec3 c = texelColor.rgb, base = c;
	  if ( dbMode > 0.5 && dbMode < 2.5 ) {   // split the texel in 4: each quarter mixes in the 3 neighbours towards its corner (9/3/3/1), edges excluded
	    vec2 fr = fract( pt ); ivec2 dd = ivec2( fr.x < 0.5 ? -1 : 1, fr.y < 0.5 ? -1 : 1 );
	    vec4 nh = texelFetch( map, clamp( c0 + ivec2( dd.x, 0 ), lo, hi ), 0 ), nv = texelFetch( map, clamp( c0 + ivec2( 0, dd.y ), lo, hi ), 0 ),
	         nd = texelFetch( map, clamp( c0 + dd, lo, hi ), 0 );
	    float t = dbThr * ( 1.0 + 2.0 * dbStr );   // neighbours within 2..6 levels count as the same surface
	    #define DB_SIM( PA, PB ) ( 1.0 - smoothstep( 0.5 * t, 1.5 * t, max( abs( PA - PB ).r, max( abs( PA - PB ).g, abs( PA - PB ).b ) ) ) )
	    float sh = DB_SIM( nh.rgb, c ) * step( 0.5, nh.a ), sv = DB_SIM( nv.rgb, c ) * step( 0.5, nv.a ), sd = DB_SIM( nd.rgb, c ) * step( 0.5, nd.a );
	    base = ( 9.0 * c + 3.0 * sh * nh.rgb + 3.0 * sv * nv.rgb + sd * nd.rgb ) / ( 9.0 + 3.0 * sh + 3.0 * sv + sd );
	    // diagonal edge (Scale2x rule, soft): both side neighbours alike and unlike this texel -> the corner quarter takes their colour
	    float dg = DB_SIM( nh.rgb, nv.rgb ) * ( 1.0 - sh ) * ( 1.0 - sv ) * step( 0.5, nh.a * nv.a );
	    base = mix( base, 0.5 * ( nh.rgb + nv.rgb ), 0.75 * dg );
	    #undef DB_SIM
	  }
	  if ( dbMode < 0.5 || ( dbMode > 1.5 && dbMode < 2.5 ) ) {   // step smoothing: move at most 0.5..1 level (the 5-bit rounding) toward the local average
	    float rad = 1.5 + 1.5 * dbStr, lim = 0.5 * dbThr * ( 0.5 + 0.5 * dbStr ), q1 = 0.5 * dbThr;   // dbThr = 2 levels: lim 0.5..1 level
	    vec3 acc = vec3( 0.0 ); float ws = 0.0;
	    for ( int j = -2; j <= 3; j++ ) for ( int i = -2; i <= 3; i++ ) {
	      vec4 sm = texelFetch( map, clamp( b + ivec2( i, j ), lo, hi ), 0 );
	      vec2 o = abs( vec2( float( i ), float( j ) ) - f );
	      float w = max( 0.0, 1.0 - o.x / rad ) * max( 0.0, 1.0 - o.y / rad ) * step( 0.5, sm.a ) * ( 1.0 - smoothstep( q1, 2.5 * q1, max( abs( sm.r - c.r ), max( abs( sm.g - c.g ), abs( sm.b - c.b ) ) ) ) );   // only the neighbouring levels: no halo at edges
	      acc += sm.rgb * w; ws += w; }
	    if ( ws > 0.0 ) base += clamp( acc / ws - base, -lim, lim );
	  }
	  if ( dbMode > 2.5 ) {   // 3 sharp bicubic / 4 4x4 bicubic sub-pixels: Catmull-Rom over texels alike the nearest one (edges stay hard), clamped to the nearest texels' range (no halo)
	    vec2 q = dbMode > 3.5 ? ( floor( pt * 4.0 ) + 0.5 ) * 0.25 - 0.5 : p, qf = floor( q ), t = q - qf; ivec2 qb = ivec2( qf );
	    vec2 t2 = t * t, t3 = t2 * t;
	    vec2 w0 = -0.5 * t3 + t2 - 0.5 * t, w1 = 1.5 * t3 - 2.5 * t2 + 1.0, w2 = -1.5 * t3 + 2.0 * t2 + 0.5 * t, w3 = 0.5 * t3 - 0.5 * t2;
	    float u = dbThr * ( 1.0 + 2.0 * dbStr );   // texels within 2..6 levels of the nearest count as the same surface
	    vec3 acc = vec3( 0.0 ), mn = c, mx = c; float ws = 0.0;
	    for ( int j = 0; j < 4; j++ ) for ( int i = 0; i < 4; i++ ) {
	      vec4 sm = texelFetch( map, clamp( qb + ivec2( i - 1, j - 1 ), lo, hi ), 0 );
	      vec3 dv = abs( sm.rgb - c );
	      float s = ( 1.0 - smoothstep( 0.5 * u, 1.5 * u, max( dv.r, max( dv.g, dv.b ) ) ) ) * step( 0.5, sm.a );
	      float wx = i == 0 ? w0.x : ( i == 1 ? w1.x : ( i == 2 ? w2.x : w3.x ) ), wy = j == 0 ? w0.y : ( j == 1 ? w1.y : ( j == 2 ? w2.y : w3.y ) );
	      float w = wx * wy * s; acc += sm.rgb * w; ws += w;
	      if ( i > 0 && i < 3 && j > 0 && j < 3 && s > 0.5 ) { mn = min( mn, sm.rgb ); mx = max( mx, sm.rgb ); } }
	    if ( ws > 0.05 ) base = clamp( acc / ws, mn, mx );
	  }
	  texelColor.rgb = base; }
#endif
	float sfwA = 0.5 * smoothstep( 0.0, 1.0, vSfA.z ), sfwB = 0.5 * smoothstep( 0.0, 1.0, vSfB.z );
	if ( sfwA > 0.0 ) { vec4 o = texture2D( map, vSfA.xy ); if ( o.a > 0.5 ) texelColor.rgb = mix( texelColor.rgb, o.rgb, sfwA ); }
	if ( sfwB > 0.0 ) { vec4 o = texture2D( map, vSfB.xy ); if ( o.a > 0.5 ) texelColor.rgb = mix( texelColor.rgb, o.rgb, sfwB ); }
	psxT = floor( texelColor.rgb * ( 255.0 / 8.23 ) + 0.5 );
	{ float tM = max( psxT.r, max( psxT.g, psxT.b ) );   // NOT THE GAME: a near-black texel lit in one channel only -> grey
	  if ( tM > 0.0 && tM <= 2.0 && psxT.r + psxT.g + psxT.b == tM ) { float tL = dot( texelColor.rgb, vec3( 0.299, 0.587, 0.114 ) ); texelColor.rgb = vec3( tL ); psxT = vec3( dot( psxT, vec3( 0.299, 0.587, 0.114 ) ) ); } }   // grey of the SAME brightness (user 2026-11-30: max-channel grey lifted every shadow, "shadows are elevated")
	texelColor = mapTexelToLinear( texelColor );
	diffuseColor *= texelColor;
#endif`);
};
// Bevel (option bevelOn, bevel.js; NOT THE GAME): within a small radius of a hard edge the normal turns towards the
// neighbour face, as on a rounded edge, and the face colour changes by the difference that makes under a headlight plus
// a light from above; convex rims also catch a little light, concave ones get a little occlusion. Face normal and the
// in-plane edge direction come from the posed view position's derivatives. No attribute (option off) = radius 0 = the
// colour exactly as drawn.
const BEVEL = (sh, has = () => true) => {
  sh.uniforms.bvAmt = typeof BV !== 'undefined' ? BV.amt : {value: 0};
  sh.vertexShader = otAttrDecl(['bvB', 'bvR', 'bvT'], has) + 'varying vec3 vBvB, vBvR, vBvT, vBvP;\n' +
    sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvBvB = bvB; vBvR = bvR; vBvT = bvT; vBvP = (modelViewMatrix * vec4(transformed, 1.0)).xyz;');
  sh.fragmentShader = 'uniform float bvAmt;\nvarying vec3 vBvB, vBvR, vBvT, vBvP;\n' +sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
	vec3 px = dFdx( vBvP ), py = dFdy( vBvP ), bx = dFdx( vBvB ), by = dFdy( vBvB );
	if ( bvAmt > 0.0 && max( vBvR.x, max( vBvR.y, vBvR.z ) ) > 0.0 ) {
		vec3 nf = normalize( cross( px, py ) );
		if ( dot( nf, vBvP ) > 0.0 ) nf = -nf;
		float D = dot( nf, cross( px, py ) ), fs = gl_FrontFacing ? 1.0 : -1.0, occ = 0.0, rim = 0.0;
		vec3 n = nf;
		for ( int i = 0; i < 3; i++ ) {
			float r = vBvR[i], b = vBvB[i];
			if ( r <= 0.0 || abs( D ) < 1e-12 ) continue;
			float t = b / r;
			if ( t >= 1.0 ) continue;
			vec3 g = ( bx[i] * cross( py, nf ) + by[i] * cross( nf, px ) ) / D;
			if ( dot( g, g ) < 1e-20 ) continue;
			float th = vBvT[i] * fs, w = 1.0 - t, a = 0.5 * abs( th ) * w;
			n += tan( min( a, 1.2 ) ) * sign( th ) * -normalize( g );
			if ( th < 0.0 ) occ = max( occ, w * w ); else rim = max( rim, w * w );
		}
		n = normalize( n );
		vec3 Lh = normalize( -vBvP ), Lu = normalize( ( viewMatrix * vec4( 0.35, 1.0, 0.25, 0.0 ) ).xyz );
		float k0 = 0.6 * max( dot( nf, Lh ), 0.0 ) + 0.4 * max( dot( nf, Lu ), 0.0 );
		float k1 = 0.6 * max( dot( n, Lh ), 0.0 ) + 0.4 * max( dot( n, Lu ), 0.0 );
		diffuseColor.rgb *= max( 0.0, 1.0 + 2.0 * bvAmt * ( k1 - k0 ) + 0.35 * bvAmt * rim ) * ( 1.0 - 0.5 * bvAmt * occ );
	}`);
};
function otShader(on, g) {
  const has = g ? n => !!g.attributes[n] : () => true;
  return sh => {
    CENTROID_UV(sh);
    SEAM_BLEND(sh, has);
    BEVEL(sh, has);
    if (typeof wndShader === 'function') wndShader(sh);   // option windFx: foliage sway (windfx.js; wnd 0 = still)
    if (typeof tcShader === 'function') tcShader(sh);   // option treeCrown: edge-on canopy fade (treecrown.js; tcw 0 = untouched)
    if (typeof wfShader === 'function') wfShader(sh);   // option wallFix: brick wrap + fire colour (wallfix.js; tcw 2 = a wall face)
    if (typeof moodShader === 'function') moodShader(sh);   // option moodLight: room light pools (moodfx.js; off = untouched)
    if (typeof sdShader === 'function') sdShader(sh);   // option skyDome: room walls fade to the night sky by height (skydome.js; off = untouched)
    if (!on) return;
    // onBeforeCompile runs BEFORE three resolves #include, so patch the chunk and substitute it in
    const chunk = THREE.ShaderChunk.project_vertex.replace(
      'gl_Position = projectionMatrix * mvPosition;',
      `mvPosition.xyz -= normalize(mvPosition.xyz) * (otb * ${OT_BIAS_UNITS.toFixed(1)});
	gl_Position = projectionMatrix * mvPosition;`);
    sh.vertexShader = 'attribute float otb;\n' + sh.vertexShader.replace('#include <project_vertex>', chunk);
  };
}

function catApplyToggles() {
  const parts = $('parts').checked, lit = $('lit').checked;
  const otBias = !$('otbias') || $('otbias').checked;
  for (const m of meshes) {
    const u = m.userData, g = m.geometry;
    // "lit" for an environment means the baked vertex shading the room ships with; off means flat
    // neutral brightness, so the geometry can be read without the pre-lighting painted into it.
    const ca = g.attributes.color;
    if (!g.userData.neutral) g.userData.neutral = new Float32Array(g.userData.col.length).fill(1);
    ca.array.set(lit ? g.userData.col : g.userData.neutral);
    ca.needsUpdate = true;
    // submesh colours are a wash over the model, not a replacement: the textured mesh keeps drawing and a
    // twin at 35% draws the per-coord colour on top, so the texture stays readable underneath
    catPartsOverlay(m, parts);
    wireOverlay(m, $('wireov') && $('wireov').checked && !$('wire').checked);
    const opts = {map: ($('tex').checked && u.tex) ? cur.tex : null, vertexColors: true,
                  wireframe: $('wire').checked, alphaTest: 0.01,
                  side: ($('cull').checked && !u.both) ? THREE.FrontSide : THREE.DoubleSide,
                  onBeforeCompile: otShader(otBias && u.otb, g),
                  customProgramCacheKey: () => 'otbc' + (otBias && u.otb ? 1 : 0) + otMask(g)};
    const make = o => (u.lit && lit) ? new THREE.MeshLambertMaterial(o) : new THREE.MeshBasicMaterial(o);
    if (m.material) m.material.dispose();
    if (u.glow && opts.map && catGlowOn()) {
      // NOT THE GAME (clubGlow): additive, through a round mask that fades out from 0.38 to 0.5 of the disc
      const otv = otShader(otBias && u.otb, g);
      m.material = new THREE.MeshBasicMaterial(Object.assign({}, opts, {alphaTest: 0, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending,
        onBeforeCompile: sh => {
          otv(sh);
          sh.vertexShader = 'attribute vec2 gq;\nvarying vec2 vGq;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGq = gq;');
          sh.fragmentShader = 'varying vec2 vGq;\n' + sh.fragmentShader.replace('#include <alphatest_fragment>',
            '{ vec2 d = fract(vGq) - 0.5; diffuseColor.rgb *= 1.0 - smoothstep(0.38, 0.5, length(d)); diffuseColor.a = 1.0; }');
        },
        customProgramCacheKey: () => 'glow' + (otBias && u.otb ? 1 : 0) + otMask(g)}));
      m.renderOrder = 2;
      if (u.twin) u.twin.visible = false;
      continue;
    }
    if (u.bl !== 'o' && u.tex && opts.map) {
      // GPU: on a semi-transparent textured face only texels with the STP bit (atlas alpha 128) blend;
      // the others draw opaque. Opaque pass here, blended pass on a twin mesh.
      m.material = make(Object.assign({}, opts, {alphaTest: 0.75}));
      m.renderOrder = 0;
      if (!u.twin) { u.twin = new THREE.Mesh(m.geometry); u.twin.frustumCulled = false; m.add(u.twin); }
      const bm = make(Object.assign({}, opts, ABR[+u.bl], {depthWrite: false, alphaTest: 0}));
      const otv = otShader(otBias && u.otb, g);      // the blended pass keeps the same OT bias as the opaque one
      bm.onBeforeCompile = sh => { otv(sh); sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>',
        'if (diffuseColor.a < 0.25 || diffuseColor.a > 0.75) discard; diffuseColor.a = opacity;'); };
      bm.customProgramCacheKey = () => 'stpc' + (otBias && u.otb ? 1 : 0) + otMask(g);
      if (u.twin.material) u.twin.material.dispose();
      u.twin.material = bm; u.twin.renderOrder = 1; u.twin.visible = true;
    } else {
      if (u.bl !== 'o') Object.assign(opts, ABR[+u.bl], {depthWrite: false});
      m.material = make(opts);
      m.renderOrder = u.bl === 'o' ? 0 : 1;
      if (u.twin) u.twin.visible = false;
    }
  }
  if (!$('nrm').checked && normalLines) { root.remove(normalLines); normalLines = null; }
  if ($('nrm').checked) buildNormals();
  if (typeof w42Reapply === 'function') w42Reapply();   // BUGS 42 test atlas
}

// the info box: hidden unless the ribbon's info button turns it on, remembered per browser (user 2026-11-02: "hide info
// box, I don't need it, make an info button to call it")
if (typeof document !== 'undefined') { const h = document.getElementById('hud'), b = document.getElementById('rbInfo');
  const set = on => { if (h) h.classList.toggle('on', on); if (b) b.classList.toggle('on', on); try { localStorage.setItem('hudOn', on ? '1' : '0'); } catch (e) {} };
  let on0 = false; try { on0 = localStorage.getItem('hudOn') === '1'; } catch (e) {}
  set(on0); if (b) b.addEventListener('click', () => set(!(h && h.classList.contains('on')))); }
