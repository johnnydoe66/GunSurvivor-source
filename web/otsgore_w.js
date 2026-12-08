// OTS mod, PERSONAL build only, worker side (loaded by gvmworker.js through apply_ots.py): the game's own shot hits on
// the humanoid records, for the page's gore (ots.js otsGore*: head burst, arm off, leg off). NOT THE GAME, read only.
// The record's hit routine 800F92CC (bank 0 / 1, re2crawl.js rcHooks has the same hook) is entered with the queue the
// shot left: +0x324 = index of the last entry (actor_take_hit 800717E4 queues up to 5: index 0..4), part ids +0x326..,
// damage +0x330 (s16), +0x33A the order along the ray (the
// reaction chooser 800F9474 takes the lowest as the hit). A part p is the record's box row +0x392 + p * 0x5C: +0x39A its
// state (0 head, 1 body, 3 / 4 arms, 7..10 legs), +0x3BC the coordinate the box rides on (8007942C reads +0x38 of it,
// the coordinate's world translation). One message entry per hit:
//   {k: actor slot, b, beh: record type, hp: hp before the routine, fl: +0x320, main: index of the chosen entry,
//    e: [[part, state, damage, coordinate index in rcCoords order (-1 none, -2 not OBJ_00-shaped), order, coord ptr]],
//    vb: VBlank}
const GORE = {log: [], err: null, hw: new Map(), hwEnd: new Map(), hwLog: [], lp: new Map(),
  // headless walk (otsgore.js): RE4 em10.cpp:1343-1362 - a head kill on a walking Ganado, Rnd & 0xF == 5 (1 in 16), sets
  // Die_wait = 0x5A and hp = 1; the body walks on and em10.cpp:6560 sets hp 0 when Die_wait runs out. RE2 0x801092C4
  // does it 1 in 2 for (rnd & 0x3F) + 0x1E frames. hwNear: DERIVED, the crawler's bite reach (re2crawl RC_BITE_R) - a
  // headless body that close ends early instead of reaching the game's grab
  // hwOn: the page's gore option (otsgore.js OG.on, sent to every new worker); off by default, so a head kill is the game's
  cfg: {hwOn: false, hwChance: 1 / 16, hwFrames: 0x5A, hwNear: 1050, hwWalk: true,   // hwWalk false: pane tests only (any state)
  // knockback (goreKb): the game's own sub-state 6 push, per weapon. kbPush: the slide's total for the shotgun and the
  // magnums = RE2 dm01 front hit, 450 + 1143 root units (0x80105BC0, GORE_RESEARCH 0.8); the handguns keep the game's.
  // kbDown: RE4 em10.cpp:1513 / 1689-1698, a shotgun hit within 6000 mm is Dm_Blow (always down); 0 = off
  kbOn: true, kbPush: 1593, kbDown: 6000,
  // re2: RE2's gore rules decide the outcome of each hit (goreRe2, research/re2gore); set with the page's gore option.
  // re2Force: pane tests only - the next decided hit it applies to takes this outcome (kept through hits it does not fit) ('head' | 'split' | 'blowback' | 'leg' | 'crit' | 'arm' | 'apart':
  // grenade / rocket upper zone, then RE2's own gate)
  re2: false, re2Force: null,
  // anim: the page's "RE2 zombie animations" option (otsgore.js OGA.on), off by default: RE2's clips on the decided
  // outcomes (goreAnim* at the end of this file); runs goreRe2's decision without its effects when gore is off
  anim: false},
  kb: new Map(), kbLog: [], shots: -1, shotAt: -1, dec: new Map(), decLog: [], rs: 0xD2706CA4, arm: new Map()};
// rs: RE2's rand state DAT_800CE318, seeded 0xD2706CA4 by FUN_8002B6D4 / FUN_8003BAF0 (retail). The old 0x5A was a
// fixed point (bits 7..14 zero -> u2 = 0 -> the state never moves): rand was always 0x5A, the pistol crit never fired
// (0 of 70 hits in game, 2026-11-01). From this seed consecutive pairs crit 6.02 % (cycle 24312, 1475 crit pairs = 6.07 %).
const GORE_KB_BIG = new Set([4, 5, 6]), GORE_KB_DOWN = new Set([4]);   // item ids: shotgun, magnum, custom magnum / shotgun
function goreHooks() {
  const hit = (v, prev) => {
    try {
      const b = (v.r[4] >>> 0) & 0x1FFFFF, beh = rcU8(b + 0x315);
      if (beh <= 0x0A && ACT && b >= ACT) {
        const n = Math.min(5, rcS16(b + 0x324) + 1), cs = rcCoords(b), e = [];
        let k = 0;
        for (let i = 0; i < n; i++) {
          if (rcS16(b + 0x33A + 2 * i) < rcS16(b + 0x33A + 2 * k)) k = i;
          const p = rcU8(b + 0x326 + i), cp = rcU32(b + 0x3BC + p * 0x5C);
          e.push([p, rcS16(b + 0x39A + p * 0x5C), rcS16(b + 0x330 + 2 * i), cs ? cs.indexOf(cp) : -2, rcS16(b + 0x33A + 2 * i), cp]);
        }
        const dc = GORE.dec.get(b), re2 = GORE.cfg.re2 && dc && dc.vb === vm.vblanks ? dc : null;
        if (n > 0) GORE.log.push({k: (b - ACT) / STRIDE, b, beh, hp: re2 ? re2.hp : rcS16(b + 0x31E), fl: rcU32(b + 0x320), main: k, e, vb: vm.vblanks, re2});
        if (GORE.log.length > 64) GORE.log.shift();
      }
    } catch (err) { GORE.err = String(err); }
    return prev ? prev(v) : true;
  };
  // the record's tick 800FD180 (re2crawl.js takes it over for crawlers): the headless walk, see goreHw
  const tick = (v, prev) => {
    try { const b = (v.r[4] >>> 0) & 0x1FFFFF; goreRe2(b); goreKb(v, b); goreHw(b); } catch (err) { GORE.err = String(err); }
    return prev ? prev(v) : true;
  };
  // the reaction chooser 800F9474 rolls rand & 0xFF once for a walking / standing clip: 0 or > 0x1E (225 of 256) = row 4,
  // the tilt only (+0x368, no slide); 1..0x14 row 0 = clip 0x15 (no slide); 0x15..0x19 row 2 = clip 7 / 0xB, slide x 1;
  // 0x1A..0x1E row 3 = clip 6 / 0xA, slide x 1/2 (table 0x800FD9E0 + bank 0x8000: 15 15 15 15 | 8 C C 8 | 7 B B 7 |
  // 6 A A 6, k = row * 4 + leg * 2 + zone; row 1 is never rolled). A shotgun / magnum hit (goreKb) gets row 2 (RE2 dm01:
  // those always push at mid range): the first rand call inside the chooser returns 0x16
  const pick = (v, prev) => {
    try { const k = GORE.kb.get((v.r[4] >>> 0) & 0x1FFFFF); GORE.row0 = !!(k && GORE.cfg.kbOn && GORE_KB_BIG.has(k.wpn)); } catch (err) { GORE.err = String(err); }
    return prev ? prev(v) : true;
  };
  const rnd = vm.hooks.get(0x80011558);
  vm.hooks.set(0x80011558, v => { if (GORE.row0) { GORE.row0 = false; v.r[2] = 0x16; return false; } return rnd ? rnd(v) : true; });
  goreAnimHooks();
  const H = portHooks(a => vm.lw(a >>> 0) | 0, a => vm.lh(a >>> 0), {Z: {PORT: {'800f92cc': hit, '800fd180': tick, '800f9474': pick}, setBank: zSetBank}});
  for (const [k, list] of H.at) {
    const prev = vm.hooks.get(k);
    vm.hooks.set(k, v => { const c = list.find(c => c.live()); if (!c) return prev ? prev(v) : true; return c.fn(v, prev); });
  }
}

// Headless walk, RE4's way with the game's own death kept as the authority. A pending hit (+0x320 bit 0x10, the queue
// +0x324..+0x341) whose parts include the head box (part state 0, the box that kills, measured 7/0) on a record walking
// forward (moved since its last tick and +0x866 < 0, a walking zombie reads -13; RE4 checks its walk routines 0x10 / 0x39 / 0x33) is held back: the
// queue bytes and the hp are saved, the flag and the queue cleared and hp set to 1 (RE4: hp = 1), so the record walks on
// with its own AI and clip. When the timer runs out, the player comes within hwNear, or the record grabs the player
// (0x800B7F68), the saved bytes and hp go back and the game runs that very hit: its death, kill count and room logic.
// A later hit during the walk is the game's (hp 1: most kill at once). The page draws the head burst at the hold.
function goreHw(b) {
  if (!ACT || b < ACT || rcU8(b + 0x315) > 0x0A || rcU8(b + 0x29) === 0) return;
  const fl = rcU32(b + 0x320), hp = rcS16(b + 0x31E), id = rcS16(b + 0x850);
  // moved since its last tick: +0x866 keeps its walking value while the record stands (measured 7/0: -23 through an
  // idle clip), so walking = moved and +0x866 < 0
  const x = rcS32(b + 0x198), z = rcS32(b + 0x1A0), lp = GORE.lp.get(b), moved = !!lp && lp[2] === id && (lp[0] !== x || lp[1] !== z);
  GORE.lp.set(b, [x, z, id]);
  let st = GORE.hw.get(b);
  if (st && (st.id !== id || hp <= 0 || (typeof RC !== 'undefined' && RC.act.has(b)))) { GORE.hwLog.push(['end', b.toString(16), hp, st.t]); GORE.hw.delete(b); st = null; }
  if (st) {
    st.t--;
    const dx = rcS32(0x800A89C8) - rcS32(b + 0x198), dz = rcS32(0x800A89D0) - rcS32(b + 0x1A0);
    const near = Math.hypot(dx, dz) < GORE.cfg.hwNear, grab = (dv.getUint32(0xB7F68, true) & 0x1FFFFF) === b;
    if ((st.t <= 0 || near || grab) && !(fl & 0x10)) {
      // the queue back as it was, and only the pending bit of +0x320 (its other bits are the game's since)
      for (let i = 4; i < st.save.length; i++) dv.setUint8(b + 0x320 + i, st.save[i]);
      dv.setUint32(b + 0x320, fl | 0x10, true);
      dv.setInt16(b + 0x31E, st.hp, true);
      GORE.hwLog.push(['die', b.toString(16), st.t <= 0 ? 'timer' : near ? 'near' : 'grab', GORE.cfg.hwFrames - st.t]);
      GORE.hwEnd.set(b, {id, vb: vm.vblanks});   // headless: the restored head hit must not be re-decided into a crawler
      GORE.hw.delete(b);
    }
    return;
  }
  // RE2 rules (goreRe2 decided this tick): the head burst 0x801092C4 walks on headless half the time, for its own frames;
  // RE2 has no walking test there (any state)
  const dc = GORE.cfg.re2 ? GORE.dec.get(b) : null, re2 = !!dc && dc.vb === vm.vblanks;
  if (GORE.cfg.re2 && !(re2 && dc.out === 'head' && dc.walk)) return;
  if (!GORE.cfg.hwOn || !(fl & 0x10) || hp <= 0 || (!re2 && GORE.cfg.hwWalk && (!moved || rcS16(b + 0x866) >= 0)) || (typeof RC !== 'undefined' && RC.act.has(b))) return;
  const n = Math.min(5, rcS16(b + 0x324) + 1); let head = -1, k = 0;
  for (let i = 0; i < n; i++) {
    if (rcS16(b + 0x33A + 2 * i) < rcS16(b + 0x33A + 2 * k)) k = i;
    if (rcS16(b + 0x39A + rcU8(b + 0x326 + i) * 0x5C) === 0) head = i;
  }
  if (re2) head = dc.main;
  else if (head < 0 || Math.random() >= GORE.cfg.hwChance) return;
  // the gore log entry the hit routine would have made, flagged hw (the page bursts the head now, not on hp <= 0)
  const cs = rcCoords(b), e = [];
  for (let i = 0; i < n; i++) { const p = rcU8(b + 0x326 + i), cp = rcU32(b + 0x3BC + p * 0x5C); e.push([p, rcS16(b + 0x39A + p * 0x5C), rcS16(b + 0x330 + 2 * i), cs ? cs.indexOf(cp) : -2, rcS16(b + 0x33A + 2 * i), cp]); }
  const hwT = re2 ? dc.walkFrames : GORE.cfg.hwFrames;
  GORE.log.push({k: (b - ACT) / STRIDE, b, beh: rcU8(b + 0x315), hp: re2 ? dc.hp : hp, fl, main: head, e, vb: vm.vblanks, hw: hwT, re2: re2 ? dc : null});
  const save = new Uint8Array(0x22); for (let i = 0; i < save.length; i++) save[i] = rcU8(b + 0x320 + i);
  GORE.hw.set(b, {id, hp, save, t: hwT});
  dv.setUint32(b + 0x320, fl & ~0x10, true); dv.setInt16(b + 0x324, -1, true); dv.setInt16(b + 0x31E, 1, true);
  GORE.hwLog.push(['hold', b.toString(16), hp, n]);
  if (GORE.hwLog.length > 40) GORE.hwLog.splice(0, GORE.hwLog.length - 40);
}

// Knockback, on top of the game's own (NOT THE GAME for the shotgun / magnums). The record's reaction to a hit that does
// not kill can be sub-state 6 (800FAD74): phase 0 sets the slide vector +0x378 / +0x380 = the facing turned, length
// 1000 / 500 / 200 by distance x the clip's 1/2, 1, 6/5, over 100; phase 1 moves +0x87C / +0x884 (the game's mover:
// collision is the game's) by vector x S14 a tick, S14 18, 16 .. 2 on a fresh slide (90 x the length in all; measured
// 7/0: shotgun length 14 -> 1232 in 10 frames; a grab release's slide part-way: length 5 -> 80, 70 .. 10); phase 3 is the same slide under the fall clip 8, then the get-up 0xE. Here, at the first tick of phase
// 1 (vector set, nothing moved yet) after a player shot (the game's shot counter 0x80063BD8 moved this tick or the last)
// with the shotgun / magnums: the vector = away from the player x kbPush / 90, and a shotgun within kbDown takes the
// game's phase 3 fall. Handguns, and any reaction the game picks without sub-state 6, stay the game's.
function goreKb(v, b) {
  const sc = dv.getUint32(0x63BD8, true);
  if (sc !== GORE.shots) { GORE.shots = sc; GORE.shotAt = vm.vblanks; }
  if (!GORE.cfg.kbOn || !ACT || b < ACT || rcU8(b + 0x315) > 0x0A || rcU8(b + 0x29) === 0) return;
  if (typeof RC !== 'undefined' && RC.act.has(b)) return;
  const fl = rcU32(b + 0x320), hp = rcS16(b + 0x31E);
  if ((fl & 0x10) && hp > 0 && !GORE.hw.has(b) && vm.vblanks - GORE.shotAt <= 8 && (dv.getUint32(0xB7F68, true) & 0x1FFFFF) !== b) {
    const w = dv.getUint32(0xA8970, true) & 0x1FFFFF, wpn = w ? dv.getUint16(w, true) : -1;
    GORE.kb.set(b, {wpn, t: 6});
  }
  const k = GORE.kb.get(b);
  if (!k || (fl & 0x10)) return;
  if (--k.t < 0 || hp <= 0) { GORE.kb.delete(b); return; }
  // the game's phase 0 after this hit (a hit in the middle of a slide restarts it), then its first phase 1 tick
  if (rcS16(b + 0x318) !== 6) return;
  if (rcS16(b + 0x31C) === 0) { k.p0 = true; return; }
  if (!k.p0 || rcS16(b + 0x31C) !== 1) return;
  GORE.kb.delete(b);
  const vx0 = rcS32(b + 0x378), vz0 = rcS32(b + 0x380);
  const dx = rcS32(b + 0x198) - rcS32(0x800A89C8), dz = rcS32(b + 0x1A0) - rcS32(0x800A89D0), d = Math.hypot(dx, dz);
  let how = 'game';
  if (GORE_KB_BIG.has(k.wpn) && d > 0) {
    const len = GORE.cfg.kbPush / 90;
    dv.setInt32(b + 0x378, Math.round(dx / d * len), true); dv.setInt32(b + 0x380, Math.round(dz / d * len), true);
    how = 'push';
    if (GORE_KB_DOWN.has(k.wpn) && d < GORE.cfg.kbDown) {
      // the game's own fall: 800FAD74 phase 3 (clip 8 over 4 frames, the slide, then the get-up 0xE)
      const keep = [4, 5, 6, 7, 29, 31].map(i => v.r[i]), pc = v.pc, m = zMem(v, v.r[29] >>> 0), a = (b | 0x80000000) | 0;
      m.call(0x80080C2C, a, 8, 4);
      [4, 5, 6, 7, 29, 31].forEach((i, j) => { v.r[i] = keep[j]; }); v.pc = pc; v.delay = null;
      dv.setInt16(b + 0x31C, 3, true);
      how = 'down';
    }
  }
  GORE.kbLog.push([how, b.toString(16), k.wpn, Math.round(d), vx0, vz0, rcS32(b + 0x378), rcS32(b + 0x380), vm.vblanks]);
  if (GORE.kbLog.length > 40) GORE.kbLog.splice(0, GORE.kbLog.length - 40);
}

// RE2's gore rules on the game's own hits (NOT THE GAME; research/re2gore DAMAGE_RULES.md, SHOTGUN.md, PISTOL_CRIT.md).
// The game decides THAT a shot hit (its ray, boxes, queue); RE2 decides WHAT the hit does to the body. Run at the record
// tick 800FD180 with the hit still pending (+0x320 bit 0x10, the game applies the queue inside this tick), once per queue.
// RE2 (retail SLUS-00748, em10 overlay): Weapon_at_ck FUN_800410CC picks the attack box by aim and range, the zone from the
// box's height window, then em10 Em10_Damage 0x80104F40 / Em10_Die 0x80108250 call [weapon * 9 + zone + 3 * range] of
// the damage table 0x8010C940 (alive) or the die table 0x8010CC24 (life <= 0):
//   handgun (Gun Survivor items 0-3 -> RE2 weapon 0x13): crit when ((r1 >> (r2 & 3)) & 0xF) == 0 (6.07 %): the
//     custom magnum's row (head burst upper / leg off low), else dm00 / die: no gore
//   shotgun (item 4 -> 7): low any range LEG OFF 0x80107438; upper near 0x801066FC: aim up -> HEAD BURST 0x801092C4,
//     alive -> WAIST SPLIT, dead -> rand & 3 ? BLOW-BACK 0x80109610 : split; upper mid / far: dm01 / dm00 / die
//   magnums (items 5 / 6 -> 5 / 6): upper HEAD BURST, low LEG OFF (900 damage: RE2 never survives one)
//   rocket (item 7 -> 0x11): low LEG OFF; upper near BLOW-APART 0x80108BEC (burnt), mid BLOW-BACK, far die
//   grenade (item 8 -> 9): low near LEG OFF; upper near lethal 0x80108BEC: burnt, then BLOW-APART 1 in 4 by its rand
//     gate, else BLOW-BACK; else dm / die (tables: research/re2gore/tools/re2_outcome_tables.py)
// Mapping (DERIVED): zone 0 = a leg box (part state 7..10), zone 1 = head / body / arms; RE2's "aim up" = the shot's
// main box is the head (part state 0); range = the player-to-zombie distance in RE2 boxes (RE2 units = Gun Survivor
// units): straight near 200..4200, mid ..8200, far beyond; the shotgun's aim-up box is near only, 100..3100.
// What the game is made to do: a head burst / blow-apart / blow-back must kill (the main entry's damage raised to the
// hp); leg off: RE2 sets life 10 on a lethal leg hit (dies instead 1 in 4 when a leg was shattered) and makes it a
// crawler (re2crawl.js RC.pend); the split's upper half crawls the same way (life 10 when the hit was lethal).
// re2crawl's own two-leg-hits rule is not RE2's: under these rules its count is cleared every tick.
const GORE_RE2_W = {0: 0x13, 1: 0x13, 2: 0x13, 3: 0x13, 4: 7, 5: 5, 6: 6, 7: 0x11, 8: 9};
function goreRand() { const s = GORE.rs, u2 = (s >> 7) & 0xFF, u1 = (u2 + s) & 0xFF; GORE.rs = u1 | (u2 << 8); return u1; }
function goreRe2(b) {
  // the decision runs under the gore option (re2) or the RE2 zombie animations option (anim, goreAnim* below); what it
  // does to the game (the kill raised, the crawler, the arm) only under the gore option (fx)
  const fx = GORE.cfg.re2;
  if (!(fx || GORE.cfg.anim) || !ACT || b < ACT || rcU8(b + 0x315) > 0x0A || rcU8(b + 0x29) === 0) return;
  if (typeof RC !== 'undefined') { if (fx) RC.leg.delete(b); if (RC.act.has(b)) return; }   // crawlers: the crawler's own rules
  const fl = rcU32(b + 0x320);
  if (!(fl & 0x10)) return;   // no pending shot
  // the grab release's queued hit (measured fl 0xA1050): 800839F0 case 7 writes exactly one entry (+0x324 = 0) on part 1
  // with damage 0 and order 0 (+0x330 / +0x33A) and sets +0x320 |= 0x10 | 0x1000. Bit 0x1000 alone is not it: real
  // shots carry it too, and a shotgun queue's first entry can be 0 damage (a lethal hit was skipped that way)
  if ((fl & 0x1000) && rcS16(b + 0x324) === 0 && rcU8(b + 0x326) === 1 && rcS16(b + 0x330) === 0 && rcS16(b + 0x33A) === 0) return;
  // a dead em takes no hit: Weapon_at_ck FUN_800410CC only picks an em with life >= 0 (-1 < em +0x156), so no decision
  // and no rands for it. Survivor's death is hp <= 0, so a hit on hp <= 0 (an explosive's second queued hit 6..7 VBlanks
  // after the kill, hp -1 / -10 / -1810 seen) is skipped. DERIVED: RE2 life 0 still takes a hit, Survivor hp 0 is dead.
  if (rcS16(b + 0x31E) <= 0) return;
  const dc0 = GORE.dec.get(b); if (dc0 && dc0.vb === vm.vblanks) return;
  const w = dv.getUint32(0xA8970, true) & 0x1FFFFF, item = w ? dv.getUint16(w, true) : -1, wpn = GORE_RE2_W[item];
  if (wpn === undefined) return;
  const n = Math.min(5, rcS16(b + 0x324) + 1); let k = 0, sum = 0;
  for (let i = 0; i < n; i++) { if (rcS16(b + 0x33A + 2 * i) < rcS16(b + 0x33A + 2 * k)) k = i; sum += rcS16(b + 0x330 + 2 * i); }
  const ps = rcS16(b + 0x39A + rcU8(b + 0x326 + k) * 0x5C), hp = rcS16(b + 0x31E);
  const zone = ps >= 7 && ps <= 10 ? 0 : 1, up = ps === 0;
  const d = Math.hypot(rcS32(0x800A89C8) - rcS32(b + 0x198), rcS32(0x800A89D0) - rcS32(b + 0x1A0));
  const range = d <= 4200 ? 0 : d <= 8200 ? 1 : 2;
  let lethal = hp - sum <= 0, out = null, ew = wpn, crit = false;
  // pane-test force: kept until a hit it applies to (used), so a first hit on the wrong box does not spend it
  const force = GORE.cfg.re2Force; let used = false;
  if (wpn === 0x13) {   // Weapon_at_ck: the Beretta's roll, both rands always drawn
    const r1 = goreRand(), r2 = goreRand();
    if (force === 'crit') used = true;
    crit = force === 'crit' || ((r1 >> (r2 & 3)) & 0xF) === 0;
    if (crit) { ew = 6; lethal = true; out = zone ? 'head' : 'leg'; }
  } else if (wpn === 7) {
    if (force === 'head' || force === 'split' || force === 'blowback') { out = force; used = true; }
    else if (zone === 0) out = 'leg';
    else if (range === 0) {
      if (up && d <= 3100) out = 'head';
      else if (!lethal) out = 'split';
      else out = (goreRand() & 3) !== 0 ? 'blowback' : 'split';   // 0x801066FC: rand & 3 and state 3 (die)
    }
  } else if (wpn === 5 || wpn === 6) { lethal = true; out = zone ? 'head' : 'leg'; }
  else if (wpn === 0x11) { lethal = true; out = zone === 0 ? 'leg' : range === 0 ? 'apart' : range === 1 ? 'blowback' : null; }
  else if (wpn === 9) { out = zone === 0 ? (range === 0 ? 'leg' : null) : range === 0 && lethal ? 'apart' : null; }
  if (force === 'apart' && (wpn === 9 || wpn === 0x11) && zone === 1) { out = 'apart'; lethal = true; used = true; }   // pane tests
  let burn = false;
  if (out === 'apart') {
    // 0x80108BEC state 0: r0 = rand (r0 & 3 == 0 or aim up only picks the label; types 9 / 0x11 reach the same code
    // either way): the burn 0x8010640C (DERIVED: em +0x10E & 0x80 taken as clear, never seen set), then r1, r2: the
    // rocket always blows apart; the grenade only when ((r1 >> (r2 & 7)) & 3) == 0, else +0x231 = 1 and BLOW-BACK
    // 0x80109610 (burnt too)
    goreRand(); burn = true;
    const r1 = goreRand(), r2 = goreRand();
    if (wpn === 9 && ((r1 >> (r2 & 7)) & 3) !== 0) out = 'blowback';
  }
  if (force === 'leg') { out = 'leg'; used = true; }
  // NOT RE2: a headless walker (goreHw holds it at hp 1) never lives on - any hit kills it, and a leg / split outcome is
  // drawn as the fall, not a crawler (user 2026-11-30: "if zombie has no head he can't chase you anymore"; a headless
  // walker shot low had become a life-10 crawler with no head)
  const headless = fx && goreHeadless(b);
  if (headless) lethal = true;
  // the shot's side: Weapon_at_ck FUN_800410CC sets em +0x1D0 bit 0x20 when the angle from the shooter to the em, less
  // the em's facing, is within +-0x400 (the shot travels along its facing: hit from behind); dm01 / blow-apart pick
  // their clip and push by it, the blow-back's FUN_80015910 the same by the two facings
  const W = rootWorld(b).rw, fx0 = -W[2], fz0 = -W[8];   // OBJ_00 model forward is -z (re2_anim_export.py Q)
  const behind = fx0 * (rcS32(b + 0x198) - rcS32(0x800A89C8)) + fz0 * (rcS32(b + 0x1A0) - rcS32(0x800A89D0)) > 0;
  const dc = {vb: vm.vblanks, b, out, burn, item, wpn, ew, crit, zone, up, range, d: Math.round(d), hp, sum, lethal, main: k, ps, behind,
    px: rcS32(0x800A89C8), pz: rcS32(0x800A89D0), zx: rcS32(b + 0x198), zz: rcS32(b + 0x1A0)};
  // arm loss (Em10_Damage 0x80104F40, the alive path): the upper-zone counter +0x152 (13 at spawn) drops by the row's
  // counter decrement (handgun 4/2/0, magnum and shotgun 2/1/0 near/mid/far; clamped at -1); below 0, neither arm lost
  // (+0x21A & 0x60) and the hit's sector an arm (+0x1D0 & 0xC0) -> that arm goes. DERIVED: the sector = the struck box is
  // an arm part (state 3 / 4); the counter is reset when the record's hp is back above the last one seen (a new spawn).
  let am = GORE.arm.get(b);
  if (!am || hp > am.hp) am = {c: 13, lost: false, hp};
  const DEC = {0x13: [4, 2, 0], 5: [2, 1, 0], 6: [2, 1, 0], 7: [2, 1, 0], 8: [2, 1, 0], 9: [2, 1, 0], 0x11: [2, 1, 0]}[ew];
  if (zone === 1 && DEC) am.c = Math.max(-1, am.c - DEC[range]);
  if (fx && !lethal && am.c < 0 && !am.lost && (ps === 3 || ps === 4)) { am.lost = true; dc.arm = true; }
  if (fx && force === 'arm' && !am.lost && (ps === 3 || ps === 4)) { am.lost = true; dc.arm = true; used = true; }
  if (used) GORE.cfg.re2Force = null;
  am.hp = Math.max(0, hp - sum); GORE.arm.set(b, am);
  if (!out && lethal) {
    // Em10_Die's normal die 0x80108530 state 0: +0x16A = rand & 1 (0 with +0x21A & 0x2000): clip 1 from 0 / clip 2 from 10
    dc.side = goreRand() & 1;
  }
  if (headless) {
    // the kill: the main entry's damage up to the hp (a shin hit can queue 0 damage)
    const dk = rcS16(b + 0x330 + 2 * k), need = hp - (sum - dk);
    if (sum < hp) dv.setInt16(b + 0x330 + 2 * k, Math.min(32767, Math.max(dk, need)), true);
    if (out === 'leg') { dc.legF = goreRand() & 7; dc.shin = (goreRand() & 1) !== 0; dc.leg2 = dc.shin && (goreRand() & 1) !== 0; dc.dies = true; }
    else if (out === 'split') out = dc.out = 'blowback';
    else if (out === 'head') { dc.side = goreRand() & 1; dc.walk = false; }
    else if (!out) dc.side = goreRand() & 1;
    dc.headless = true;
  } else if ((out === 'head' || out === 'apart' || out === 'blowback') && !fx) {
    if (out === 'head') { dc.side = goreRand() & 1; dc.walk = false; }   // no gore: no headless walk, the fall only
  } else if (out === 'head' || out === 'apart' || out === 'blowback') {
    // the kill: the main entry's damage up to the hp (s16)
    const dk = rcS16(b + 0x330 + 2 * k), need = hp - (sum - dk);
    if (sum < hp) dv.setInt16(b + 0x330 + 2 * k, Math.min(32767, Math.max(dk, need)), true);
    if (out === 'head') {   // 0x801092C4: +0x16A = rand & 1 (the fall's clip 1 from 0 / clip 2 from 10), then rand & 1 ->
      // the headless walk for (rand & 0x3F) + 0x1E frames, else it falls
      dc.side = goreRand() & 1;
      dc.walk = (goreRand() & 1) !== 0; dc.walkFrames = (goreRand() & 0x3F) + 0x1E;
    }
  } else if (out === 'leg') {
    // 0x80107438 state 0: anim 0xF0001 with its start frame +0x14D = rand & 7 (the fall, clip 1), then rand & 1 -> the shin
    // (part 3) shatters, then rand & 1 -> the other leg (parts 5 / 6) too (not for the bowgun, +5 == 0xC: none here);
    // state 2 with life <= 0: rand & 3 == 0 and a leg shattered -> dies, else life 10
    dc.legF = goreRand() & 7;
    dc.shin = (goreRand() & 1) !== 0; dc.leg2 = dc.shin && (goreRand() & 1) !== 0;
    if (lethal) dc.dies = (goreRand() & 3) === 0 && dc.shin;
    if (!dc.dies && fx) goreSurvive(b, n, lethal);
  } else if (out === 'split' && fx) {
    if (lethal) goreSurvive(b, n, true);
    else goreCrawl(b);
  }
  goreAnimPlan(b, dc, fx);
  GORE.dec.set(b, dc);
  GORE.decLog.push([dc.vb, b.toString(16), item, out + (dc.arm ? '+arm' : '') + (burn ? '+burn' : '') + (fx ? '' : ' (anim only)'), crit ? 'crit' : '', zone, up ? 'up' : '', range, dc.d, hp, sum]);
  if (GORE.decLog.length > 40) GORE.decLog.splice(0, GORE.decLog.length - 40);
}
// the zombie lives on as a crawler: a lethal hit keeps it at RE2's life 10 (the queue's damage to 0, hp 10)
function goreSurvive(b, n, lethal) {
  if (lethal) { for (let i = 0; i < n; i++) dv.setInt16(b + 0x330 + 2 * i, 0, true); dv.setInt16(b + 0x31E, 10, true); }
  goreCrawl(b);
}
function goreCrawl(b) { if (typeof RC !== 'undefined' && RC.on && !goreHeadless(b)) RC.pend.add(b); }   // headless: never a crawler
// NOT RE2: the head is gone - in the headless walk, or its walk ended this spawn (same +0x850 id, hp still > 0)
function goreHeadless(b) {
  if (GORE.hw.has(b)) return true;
  const e = GORE.hwEnd.get(b); if (!e) return false;
  if (e.id === rcS16(b + 0x850) && rcS16(b + 0x31E) > 0) return true;
  GORE.hwEnd.delete(b); return false;
}

// ---- RE2 zombie animations (option "RE2 zombie animations", cfg.anim; OFF by default; NOT THE GAME) ----
// RE2's own clips, retail SLUS-00748 em10 bank 1 (EDD1 / EMR1), retargeted onto OBJ_00's 14 coordinates by
// tools/re2_anim_export.py -> mods/ots/gore/re2anim.json + .bin (RE2-derived: personal build, or the importer from the
// player's disc). Played where RE2's em10 routines play them, on the outcome goreRe2 decided; the game's AI, hits, hp and
// death stay the game's - only the drawn pose (and the hit boxes on it) is RE2's. Clip ids are em +0x14C byte 0, start
// frame byte 1, blend byte 2 (taken as frames, DERIVED); 'mo' = the routine calls FUN_80015E7C + FUN_800152C8, so the
// clip's speed deltas move the body (here: a drawn offset only, the actor's own position stays the game's).
//   normal die 0x80108530: clip 1 from 0 / clip 2 from 10 by +0x16A = rand & 1, blend 15, in place
//   head burst 0x801092C4: the same pair by its own rand & 1, blend 3; after a headless walk 0xF0001 (clip 1 from 0, 15)
//   blow-back 0x80109610: clip 1 (shot from behind) / 2 (front) from 15, blend 15, the push +0x144 = 400 - 50 a frame
//     along the facing (front: backwards), x the rig scale
//   blow-apart 0x80108BEC: 0x30004 - side (clip 3 behind / 4 front, blend 3, mo), then rand & 1 each frame holds,
//     then clip 1 from 25 (behind) / clip 2 from 10 (front), blend 7
//   leg off 0x80107438 dying: clip 1 from rand & 7, blend 15, mo; alive it is a crawler (re2crawl.js, clips below)
//   dm01 0x80105BC0 (shotgun mid upper, grenade near upper, alive): 0x30004 - side, blend 3, mo; then back to the
//     game's own pose; without the gore option the shotgun's near-upper split has no body to split: dm01 (DERIVED)
// Crawlers (re2crawl.js RC) take RE2's legless set while this is on: fall clip 1, crawl clip 5 (0x80103024 0xF0005),
// bite = the crawler grab 0x801025EC (local table 0x8010000C: walker 0x0B, crawler 0x0E): clip 14 then 15 (14 + 1),
// laid out so re2crawl's bite start (RC_BITE0 = 20) is clip 15's frame 0.
const GA = {ready: false, loading: false, err: null, C: null, scale: 0.57, act: new Map(), plan: new Map(), where: '',
  crawl: null, beta: null};
const GA_RELEASE = 8;   // DERIVED: frames back into the game's pose after a stagger
function goreAnimLoad() {
  if (GA.ready || GA.loading) return;
  GA.loading = true;
  Promise.all([fetch('mods/ots/gore/re2anim.json', {cache: 'no-store'}).then(r => r.json()),
    fetch('mods/ots/gore/re2anim.bin', {cache: 'no-store'}).then(r => r.arrayBuffer())]).then(([j, buf]) => {
    const C = [];
    for (const c of j.clips) C[c.clip] = {n: c.frames, F: new Float32Array(buf, c.off, c.frames * 168), disp: c.disp};
    GA.C = C; GA.scale = j.scale || 0.57;
    // the crawler set in re2crawl's clip shape: 20 lead frames (clip 14, each frame twice), then clip 15
    const b14 = C[14], b15 = C[15], n = 20 + b15.n, F = new Float32Array(n * 168), disp = [];
    for (let f = 0; f < 20; f++) { F.set(b14.F.subarray((f >> 1) * 168, (f >> 1) * 168 + 168), f * 168); disp.push(b14.disp[f >> 1]); }
    F.set(b15.F, 20 * 168); for (const d of b15.disp) disp.push(d);
    const bite = {n, F, disp};
    let best = 20, y = -1e9;
    for (let f = 20; f < n; f++) { const v = F[(f * 14 + 2) * 12 + 10]; if (v > y) { y = v; best = f; } }
    bite.chomp = best;
    GA.crawl = {fall: C[1], crawl: C[5], bite};
    for (const c of C) if (c) c.land = goreAnimLand(c);
    GA.ready = true;
  }).catch(e => { GA.err = String(e); GA.loading = false; });
}
// the decided outcome becomes a plan; the snapshot starts it once the game's own hp says what happened
function goreAnimPlan(b, dc, fx) {
  if (!GORE.cfg.anim) return;
  const side = dc.behind ? 1 : 0;   // RE2's (+0x1D0 & 0x20) >> 5
  let die = null, alive = null, walk = false;
  const o = dc.out;
  if (o === 'apart') die = [{c: 4 - side, f: 0, bl: 3, mo: true}, {wait: true}, {c: side ? 1 : 2, f: side ? 25 : 10, bl: 7}];
  else if (o === 'blowback') die = [{c: side ? 1 : 2, f: 15, bl: 15, push: side ? 1 : -1}];
  else if (o === 'head') { die = [{c: dc.side ? 2 : 1, f: dc.side ? 10 : 0, bl: 3}]; if (dc.walk && fx) { walk = true; die = [{c: 1, f: 0, bl: 15}]; } }
  else if (o === 'leg') die = [{c: 1, f: dc.legF || 0, bl: 15, mo: true}];
  else if (o === 'split' && !fx) { dc.side = goreRand() & 1; die = [{c: dc.side ? 2 : 1, f: dc.side ? 10 : 0, bl: 15}]; }   // DERIVED
  else if (!o) die = [{c: dc.side ? 2 : 1, f: dc.side ? 10 : 0, bl: 15}];
  const dm01 = (dc.wpn === 7 && dc.zone === 1 && (dc.range === 1 || (dc.range === 0 && !fx && o === 'split'))) ||
    (dc.wpn === 9 && dc.zone === 1 && dc.range === 0);
  if (dm01) alive = [{c: 4 - side, f: 0, bl: 3, mo: true}];
  GA.plan.set(b, {vb: vm.vblanks, id: rcS16(b + 0x850), die, alive, walk, out: o || 'die', side});
}
function goreAnimStart(b, prog, alive, why) {
  const c = rcCoords(b);
  if (!c) { GORE.decLog.push(['anim', b.toString(16), 'no coords']); return; }
  const G = pose(b), from = new Float64Array(168); if (G.length >= 168) from.set(G.subarray(0, 168));
  const st = {b, id: rcS16(b + 0x850), c, prog, i: 0, f: prog[0].f, from, bi: 0, off: [0, 0, 0], alive, rel: -1, push: 400, out: null, mix: null};
  GA.act.set(b, st);
  GORE.decLog.push(['anim', b.toString(16), why, prog.map(s => s.wait ? 'wait' : s.c + '@' + s.f).join(' > '), vm.vblanks]);
  if (GORE.decLog.length > 40) GORE.decLog.splice(0, GORE.decLog.length - 40);
}
// the model-space pose of a step's frame plus the body's offset (model space: x right, y down, -z forward)
function goreAnimPose(st) {
  const s = st.prog[st.i].wait ? st.prog[st.i - 1] : st.prog[st.i], C = GA.C[s.c];
  const f = st.prog[st.i].wait ? C.n - 1 : Math.min(st.f, C.n - 1), cur = C.F.subarray(f * 168, f * 168 + 168);
  const P = st.pose || (st.pose = new Float64Array(168));
  P.set(cur);
  for (let k = 0; k < 14; k++) for (let i = 0; i < 3; i++) P[k * 12 + 9 + i] += st.off[i];
  return P;
}
function goreAnimNext(st) {
  st.i++; const n = st.prog[st.i]; if (!n.wait) st.f = n.f;
  st.from = st.out ? Float64Array.from(st.out) : null; st.bi = 0;
}
function goreAnimStep(st) {
  const s = st.prog[st.i];
  if (s.wait) { if ((goreRand() & 1) === 0) goreAnimNext(st); return; }   // 0x80108BEC case 2: rand & 1 -> stay this frame
  const C = GA.C[s.c];
  if (s.push && st.push > 0) { st.off[2] -= s.push * st.push * GA.scale; st.push -= 50; }   // forward is -z: push 1 = forward
  if (st.f + 1 < C.n) {
    if (s.mo) { const a = C.disp[st.f], d = C.disp[st.f + 1]; st.off[0] += d[0] - a[0]; st.off[1] += d[1] - a[1]; st.off[2] -= d[2] - a[2]; }
    st.f++;
  } else if (st.i + 1 < st.prog.length) goreAnimNext(st);
  else if (st.alive && st.rel < 0) st.rel = 0;
}
function goreAnimRefresh() {
  if (typeof RC !== 'undefined' && RC.ready) {   // the crawlers' clip set follows the option
    if (!GA.beta && RC.clips && RC.clips !== (GA.crawl || 0)) GA.beta = RC.clips;
    const want = GORE.cfg.anim && GA.ready ? GA.crawl : GA.beta;
    if (want && RC.clips !== want) RC.clips = want;
  }
  if (!GORE.cfg.anim) { if (GA.act.size || GA.plan.size) { GA.act.clear(); GA.plan.clear(); } return; }
  goreAnimLoad();
  if (!GA.ready || !ACT) return;
  const where = dv.getInt16(0xA8A5C, true) + '/' + dv.getInt16(0xB4218, true) + '/' + rcU32(0x800AB820);
  if (where !== GA.where) { GA.where = where; GA.act.clear(); GA.plan.clear(); }
  const grab = dv.getUint32(0xB7F68, true) & 0x1FFFFF;
  for (const [b, p] of GA.plan) {
    if (rcS16(b + 0x850) !== p.id || rcU8(b + 0x29) === 0) { GA.plan.delete(b); continue; }
    if (typeof RC !== 'undefined' && RC.act.has(b)) { GA.plan.delete(b); GA.act.delete(b); continue; }   // a crawler: re2crawl's
    const hp = rcS16(b + 0x31E), age = vm.vblanks - p.vb;
    if (p.walk && GORE.hw.has(b)) continue;
    const cur = GA.act.get(b);
    if (hp <= 0 && p.die && (age <= 6 || p.walk)) { if (!(cur && !cur.alive)) goreAnimStart(b, p.die, false, p.out); GA.plan.delete(b); continue; }
    if (hp > 0 && p.alive && age <= 6 && grab !== b) { goreAnimStart(b, p.alive, true, 'dm01'); GA.plan.delete(b); continue; }
    if (age > 6) GA.plan.delete(b);
  }
  const G = new Float64Array(168);
  for (const [b, st] of GA.act) {
    if (rcU8(b + 0x29) === 0 || rcS16(b + 0x850) !== st.id || (typeof RC !== 'undefined' && RC.act.has(b))) { GA.act.delete(b); continue; }
    if (st.alive && grab === b && st.rel < 0) st.rel = 0;   // the game's grab: its own pose
    const P = goreAnimPose(st), O = st.mix || (st.mix = new Float64Array(168));
    if (st.rel >= 0) {   // back into the game's own pose (the sequencer wrote it this frame)
      const g = pose(b); G.fill(0); if (g.length >= 168) G.set(g.subarray(0, 168));
      rcMix(P, G, Math.min(1, (st.rel + 1) / (GA_RELEASE + 1)), O);
      rcWrite(st, O);
      if (++st.rel >= GA_RELEASE) GA.act.delete(b);
      continue;
    }
    const bl = st.prog[st.i].wait ? 0 : st.prog[st.i].bl || 0;
    if (st.from && st.bi < bl) { rcMix(st.from, P, (st.bi + 1) / (bl + 1), O); st.bi++; }
    else { O.set(P); st.from = null; }
    rcWrite(st, O);
    st.out = Float64Array.from(O);   // a switch blends from what was drawn
    if (!st.alive && !st.thud && !st.prog[st.i].wait) {   // the drawn body reaches the floor: the death thud (goreAnimHooks)
      const L = GA.C[st.prog[st.i].c].land;
      if (L >= 0 && st.f >= L) goreAnimThud(st);
    }
    goreAnimStep(st);
  }
}
function goreAnimHooks() {
  goreAnimLoad();
  // the pose is written over the sequencer's right before the snapshot (as re2crawl's rcRefresh): the frame sent to the
  // page, the next frame's draw and the shot's boxes in its player update all see it
  if (typeof snapshot === 'function' && !snapshot.goreAnim) {
    const s0 = snapshot;
    snapshot = function () { try { goreAnimRefresh(); } catch (e) { GA.err = String(e); GORE.err = 'anim: ' + e; } return s0.apply(this, arguments); };
    snapshot.goreAnim = true;
  }
  // the death thud (user 2026-11-29, "Beta RE2 gore on - sometimes the zombie fall sound comes much later after it has
  // already fallen down"): the game plays 800F8598(actor, 0) at the END of its own death clip (events.js zDeathTick
  // phase 1), which keeps running under the drawn RE2 fall and can end long after RE2's body is down. While an RE2 death
  // is drawn for the record, the game's call is held and played on the RE2 clip's landing frame (goreAnimThud).
  // The hold sits on the sound player 80081104 (main exe, fixed address), bank 2 / sound 0: the record's own wrapper is
  // NOT at a fixed address (the record code moves with the stage: in 7/0 the call came from ra 801005AC, so a hook at
  // 800F8598 never fired - measured 2026-11-29), and the JS port (zombie.js zc -> m.call(E.snd)) ends up here too.
  const prev = vm.hooks.get(0x80081104);
  if (prev && prev.goreThud) return;
  const thudHook = v => {
    if (!GA.ownThud && v.r[5] === 2 && goreThudHold(v.r[4], v.r[6])) { v.r[2] = 0; return false; }
    return prev ? prev(v) : true;
  };
  thudHook.goreThud = true;
  vm.hooks.set(0x80081104, thudHook);
}
function goreThudHold(a, id) {
  try {
    const b = (a >>> 0) & 0x1FFFFF, st = GORE.cfg.anim && (id | 0) === 0 ? GA.act.get(b) : null;
    if (!st || st.alive) return false;
    GORE.decLog.push(['thud', b.toString(16), st.thud ? 'game call dropped (played at the landing)' : 'game call held', vm.vblanks]);
    st.gameThud = true;
    return true;
  } catch (err) { GORE.err = String(err); return false; }
}
// RE2's die routines play no landing sound of their own (0x80108530: only the scream 0xB / 0xD at its start), so the
// landing is read off the clip (DERIVED): the body's top (the highest of the 14 coordinates) first under 40 % of its
// standing height, then its lowest point before it rises again = the body on the floor. Clip 1: frame 44 (307 of 1572),
// clip 2: frame 34 (269); clips 3 / 4 (the blow-apart stagger) never get that low: none.
function goreAnimLand(c) {
  const top = f => { let m = 0; for (let k = 0; k < 14; k++) m = Math.min(m, c.F[f * 168 + k * 12 + 10]); return -m; };
  const h0 = top(0);
  let f = 0;
  while (f < c.n && top(f) > 0.4 * h0) f++;
  if (f >= c.n) return -1;
  while (f + 1 < c.n && top(f + 1) <= top(f)) f++;
  return f;
}
// 800F8598(actor, 0) = 80081104(actor, 2, 0), between frames with the loop's registers kept (gvmworker.js 8008FD9C's way)
function goreAnimThud(st) {
  st.thud = true;
  const R = vm.r.slice(), pc = vm.pc, hi = vm.hi, lo = vm.lo, d = vm.delay;
  GA.ownThud = true;
  try { vm.call(0x80081104, [0x80000000 | st.b, 2, 0], ((vm.r[29] >>> 0) - 0x800) >>> 0); }
  finally { GA.ownThud = false; vm.r.set(R); vm.pc = pc; vm.hi = hi; vm.lo = lo; vm.delay = d; }
  GORE.decLog.push(['thud', st.b.toString(16), 'played at RE2 clip ' + st.prog[st.i].c + ' frame ' + st.f, vm.vblanks]);
}
