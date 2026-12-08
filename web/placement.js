// Placement branches - which enemies and items a room actually puts out.
//
// A room's spawn list 1 is not one list. It is a CHAIN of alternative groups, and the game walks
// it at load (TEST.BIN FUN_80017DD4 @0x8007467C) picking exactly one. 48 of the 125 rooms have
// more than one group, so almost 40% of the game's encounters change with the run. The group
// header word decodes as:
//
//   count = (((h & 0x300) >> 8) + 1) & 3      how many groups this decision skips over
//
//   (h & 0xC00) == 0xC00   0xFFFF is the terminator (count 0): the last group, taken when every
//                          earlier test failed. Other 0xCxx headers are a PATH selector: a 2-bit
//                          field read out of the word array at 0x800B5098, indexed by the high
//                          byte of the next halfword - a stored branch state, not a coin flip.
//   (h & 0x800) == 0       PROGRESS gate: 8008FDF0(0x80063750, h2 & 0xFF) tests one progress
//                          flag; if it is set the chain skips `count` groups. These are the
//                          0xF4xx headers, and their flag ids are the 100..179 range.
//   otherwise (0xF8xx,     RANDOM over the n + 1 groups from this header: rand() & 0xFF against cumulative
//   0xF9xx)                percents, converted v * 0x33 / 0x14 (percent -> 0..255), the first that passes.
//                          The table depends on n and on 0x80063588 (8007467C, read from the code, not guessed):
//                            80063588 == 0   n 1 -> 0x800A17A8 {80, 100}       n 2 -> 0x800A1790 {70, 90, 100}
//                            80063588 != 0   n 1 -> 0x800A17B0 {20, 100}       n 2 -> 0x800A179C {10, 30, 100}
//                          0x80063588 is the title menu's start choice: TITLE.BIN 0x2F08-0x2F20 writes 0 for the
//                          ring item at 512 and 1 for the one at 0, and the save keeps it (TITLE 0x6D64 loads it,
//                          0x11060 writes it). 1 also halves enemy damage (8008566C), doubles ammo pickups
//                          (80087784) and raises the ammo floor 5 -> 11 (800723E8) - an easier start, though the
//                          menu's own label is a texture and was not read. Every save measured (slots 0-6, 9-11)
//                          holds 0, so the first row is the game as played: 80/20 and 70/20/10. The panel's
//                          checkbox shows the other row. The first version of this panel read the four tables as
//                          one {10, 30, 100, 80, 100, 20, 100} list.
//                          A 0xFFFF header after an alternative is only its terminator: the exporter used to stop
//                          there and lost the third group of all 24 0xF9xx rooms (roomscript.spawn_groups).
//
// So the three ways a placement set can differ are separate mechanisms with separate data, and
// this panel keeps them apart rather than flattening them into one "variant" number.
// PL_RND, PL_63588 (the panel's checkbox: the 0x80063588 = 1 odds) and the walk itself, plWalk, are in events.js:
// the first room loads before this file.
// The chance of group i under the random header that governs it (rand & 0xFF <= v * 0x33 / 0x14, first pass).
function plChance(gs, i) {
  for (let j = i; j >= 0; j--) {
    const h = gs[j].header, n = (((h & 0x300) >> 8) + 1) & 3;
    if (h === 0xFFFF || (h & 0xC00) === 0xC00 || !(h & 0x800)) continue;
    if (i > j + n) return null;
    const t = PL_RND[PL_63588][n], k = i - j, hi = Math.trunc(t[k] * 0x33 / 0x14), lo = k ? Math.trunc(t[k - 1] * 0x33 / 0x14) : -1;
    return {pct: (hi - lo) / 256 * 100, k, n, j};
  }
  return null;
}

function plDecode(g, i, gs) {
  const h = g.header, n = (((h & 0x300) >> 8) + 1) & 3;
  const c = gs ? plChance(gs, i) : null;
  if (c) return {kind: 'random', n: c.n, pct: c.pct, text: `random ${c.pct.toFixed(1)}% (alternative ${c.k + 1} of ${c.n + 1})`};
  if (h === 0xFFFF) return {kind: 'default', n, text: 'default (taken when nothing above matched)'};
  if ((h & 0xC00) === 0xC00) return {kind: 'path', n, text: `path state (2-bit slot in 0x800B5098), skips ${n}`};
  if ((h & 0x800) === 0) return {kind: 'progress', n, flag: g.flag,
    text: `progress flag ${g.flag} clear (set -> skip ${n})`};
  return {kind: 'random', n, pct: null, text: 'random'};
}

function plRender() {
  const box = $('placement'); if (!box) return;
  box.innerHTML = '';
  if (!evData) return;
  if (evData.rooms.some(rm => (rm.spawn_groups || []).length > 1)) {
    const l = document.createElement('label'), c = document.createElement('input');
    c.type = 'checkbox'; c.checked = !!PL_63588;
    c.onchange = () => { PL_63588 = c.checked ? 1 : 0; plRender(); };
    l.title = 'The other start on the title menu: 20/80 and 10/20/70 instead of 80/20 and 70/20/10. It also halves enemy damage and doubles ammo pickups. Every save measured uses 0.';
    l.append(c, ' title-menu alternative start odds (0x80063588 = 1)');
    box.appendChild(l);
  }
  for (const rm of evData.rooms) {
    const gs = rm.spawn_groups || [];
    if (gs.length < 2) continue;
    const h = document.createElement('div');
    h.textContent = `S${rm.stage}/R${rm.room}: ${gs.length} placement groups` +
      (rm._plGi === undefined ? '' : ` · load took group ${rm._plGi}` + (rm._plRoll === undefined ? '' : ` (rand & 0xFF = ${rm._plRoll})`));
    h.style.opacity = '.7'; box.appendChild(h);
    gs.forEach((g, i) => {
      const d = plDecode(g, i, gs), b = document.createElement('button');
      b.textContent = `${i === (rm._gi || 0) ? '\u25CF' : '\u25CB'} group ${i} \u00B7 ${g.spawns.length} spawns \u00B7 ${d.text}`;
      b.title = `header 0x${(g.header >>> 0).toString(16)}`;
      b.onclick = () => plShow(rm, i);
      box.appendChild(b);
    });
  }
  if (!box.children.length) box.textContent = 'this location has no alternative placements';
}

// Swap the room to another group without reloading it: drop the actors that belong to the group
// on show, then run the normal spawn path for the one asked for.
async function plShow(rm, gi) {
  for (const a of evActors.slice()) {
    if (a.rm !== rm || a.gi === undefined) continue;
    if ((a.meta.id || '').startsWith('ITEM')) continue;
    a.grp.remove(a.o); if (a.lb) a.grp.remove(a.lb);
    evActors.splice(evActors.indexOf(a), 1);
  }
  rm._gi = gi; rm._got = {[gi]: true};
  const gs = rm.spawn_groups || [];
  if (gs[gi]) for (const e of gs[gi].spawns) if (e.model) await evActor(e, rm, gi);
  if (typeof sndFoeGroup === 'function') sndFoeGroup();
  plRender();
}

const _evLoadPl = evLoad;
evLoad = async function (id) { await _evLoadPl(id); plRender(); };
