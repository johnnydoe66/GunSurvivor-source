// Generic enemy AI driver.
//
// events.js hand-ports one record: 0x00, the zombie (behaviour < 0x0B). That port is exact - it
// follows FUN_800FA828's distance bands, the attack token and the frontal cone - but it is one of
// 18 records, so every other enemy in the game just stood still looping its first clip.
//
// This runs the rest of them straight off the exported sub-state graph
// (models/<model>.states.json, written by re-tools/clip_models.py), which is the same data the
// states.js panel drives. Per record the engine's chain is:
//
//     tick -> mode handler picked by actor+0x316 -> sub-state handler picked by actor+0x318
//
// and each handler names the clip it plays (+0x860), the sub-state it hands on to (+0x31A,
// committed into +0x318 by 8007FF80), a forward speed (+0x87C) and a turn rate. The graph carries
// all four, so a driver that
//
//     enter(state): play its clip     tick: turn, then walk     clip ends: go to its `next`
//
// reproduces the record's own sequencing without hand-porting 18 state machines.
//
// The choice points are read too, from the instruction stream rather than the graph: each
// transition carries the conditions that reach it (re-tools/scan_guards.py -> "guards" in
// <model>.states.json). Of 436 transition sites, 410 carry a condition this can read, 20 are
// decided by something the scan cannot name and 6 are unconditional. The readable ones are
// obeyed; the rest still fall back to round-robin, and the AI line labels which of the two
// happened (`guard` vs `unread`) so it is never guesswork presented as behaviour. Record 0x00
// keeps its exact port and is skipped here.
//
// Reading a condition is not the same as evaluating it, so the driver also models the state the
// conditions are about: the phase counter at +0x31C, the timer at +0x370, the mode at +0x316 and
// the record's per-instance scratch block (scan_scratch.py), which the guards reach through a
// cached pointer and which accounts for 354 of the 1608 predicates. The writes that maintain all
// of those come out of the same scan ("writes"), so the model advances the way the handler does
// rather than being frozen at its spawn value.
//
// `_via` entries mean the write lives in a helper the handler calls, so it may belong to any
// handler reaching that helper - a maybe, not a fact. They are used only when the handler names
// nothing of its own, and the panel marks them with a dashed arrow.
const aiCache = {};
let aiOn = true, aiTick = 0;

// A behaviour and the model it spawns do not always share a name - behaviour 0x1E spawns OBJ_1E
// but its record was exported as EV_196 - so the graph is looked up by behaviour through
// models/states_index.json, with the model name only as a fallback. 27 of the 31 behaviours that
// have an ENEMPROG record are indexed; a behaviour with no record (0x22 and up: scripted NPCs and
// furniture) has no graph and is left alone.
let aiIndex = null;
function aiStates(behaviour, model) {
  const key = 'b' + behaviour;
  if (aiCache[key]) return aiCache[key];
  return aiCache[key] = (async () => {
    if (!aiIndex) {
      try { aiIndex = (await (await fetch('models/states_index.json', {cache: 'no-store'})).json()).by_behaviour; }
      catch (e) { aiIndex = {}; }
    }
    for (const m of [aiIndex[String(behaviour)], model]) {
      if (!m) continue;
      try { const r = await fetch(`models/${m}.states.json`, {cache: 'no-store'}); if (r.ok) return await r.json(); }
      catch (e) {}
    }
    return null;
  })();
}

function aiPlay(a, id) {
  const c = a.meta.clips.find(k => k.frames && k.clip === id);
  if (!c || c === a.clip) return false;
  a.clip = c; a.W = new Float32Array(a.bin, c.off, c.frames * c.n * 12); a.f = 0;
  return true;
}

// The clip the engine would request on entering this sub-state: the handler's own clip first, a
// helper's only if the handler names none, and "keep whatever is playing" when neither does - the
// engine's own idiom, not a gap in the data.
function aiClipFor(s) {
  if (!s) return null;
  if (s.clips && s.clips.length) return s.clips[0];
  if (s.clips_via && s.clips_via.length) return s.clips_via[0];
  return null;
}
// Which successor the game would take. Every transition the handler can make carries the
// conditions that reach it (scan_guards, from the instruction stream): a distance band read off
// actor+0x868, a dice roll out of 256, a field or a global this cannot name. A guard whose named
// predicates all hold and which has nothing unnameable in it is the game's own choice and is
// taken. Where every candidate rides on something unreadable, the old round-robin stays - that
// is still the viewer choosing, and `aiWhy` says so rather than pretending otherwise.
// The world as the viewer presents it: a player standing in a room with nothing scripted running.
// Every one of these is a global the enemy code gates on, and every one is constant here, so the
// guards that read them are decidable rather than unreadable.
const AI_AMBIENT = {game_mode: 1, script_lock: 0, attack_cooldown: 0, player_hp: 200};

// The actor's own state, as far as the scan can account for it. The engine zeroes the whole
// block at spawn (0x80076E78 writes 0x31C = 0, 0x316 = 1) and every record's per-instance
// scratch array ships zeroed in the overlay - checked, all 28 blocks - so starting at zero is
// exact, not a guess. `hp` is nominal: the only comparisons the guards make on it are > 0 and
// <= 0, and nothing in the viewer damages anything.
//
// `flags` (+0x320) is modelled BIT BY BIT. The engine writes most of it from outside the AI code
// (collision, visibility), so a driver that started the whole word at zero would read every bit
// test as a confident false. `fk` is the mask of bits the driver has actually set or cleared
// itself; a test whose bits are not all in `fk` stays unreadable. Bit 0x10 is "a hit is pending"
// - 0x800717E4 (actor_take_hit) sets it, and every record dispatcher consumes and clears it.
function aiVars(g, seed) { return {phase: 0, timer: 0, mode: 1, hp: aiRollHp(g, seed), hit_idx: -1,
                             flags: 0, fk: 0, scr: {}}; }

// 800832D0 roll_actor_hp(slot, 2). Behaviour >= 0x0B takes one of four tiers from its own
// record table (actor+0x840 +4..+10); the spawn entry can pin the tier, and a spawn value of
// 4 or more means "roll". The seed is the spawn entry's +0x16 (e.f16), loaded into +0x31E first.
// Behaviour < 0x0B (the zombie) instead walks a 15-entry cumulative-percent table in TEST.BIN,
// comparing a 0..255 roll against percent*51/20. Both tables are shipped data, not guesses.
function aiRollHp(g, seed) {
  const d = g && g.damage;
  if (!d) return 100;
  seed = ((seed | 0) << 16) >> 16;                     // +0x31E = spawn +0x16 before 800832D0 runs
  if (d.zombie_hp && seed < 15) return d.zombie_hp.value[Math.max(seed, 0)];
  if (!d.zombie_hp && seed < 4) return d.hp[Math.max(seed, 0)];
  if (d.zombie_hp) {
    const r = gameRand() & 0xFF, z = d.zombie_hp;          // 80083334 & 0xFF
    for (let i = 0; i < z.cum_pct.length; i++)
      if (r <= Math.floor(z.cum_pct[i] * 51 / 20)) return z.value[i];
    return z.value[z.value.length - 1];
  }
  return d.hp[gameRand() & 3];                         // 800833C8 & 3
}

// name -> value, for the quantities the driver actually models. Anything not here returns
// undefined and the predicate stays unreadable.
let aiDoubt = false;                                  // see the `stalled` pass in aiNextFor

function aiVal(a, n, dist) {
  const v = a.ai.v;
  if (aiDoubt && (n === 'phase' || n === 'timer' || n === 'mode' || n === 'hp' ||
                  n === 'hit_idx' || n === 'flags' || n.startsWith('scratch:'))) return undefined;
  if (n === 'dist') return dist;
  if (n === 'rand') return gameRand() & 0xFF;
  if (n === 'clip') return a.clip ? a.clip.clip : undefined;
  if (n === 'phase' || n === 'timer' || n === 'mode' || n === 'hp' || n === 'hit_idx') return v[n];
  if (n === 'flags') return v.flags;
  // A scratch slot is readable only once the driver has written it ITSELF. The blocks do ship
  // zeroed, but the scan does not see every writer - some are helpers the handler reaches
  // through the engine, some are other records' code - so asserting zero for a slot nobody
  // modelled turns "I cannot evaluate this" into a confident false, and the driver stops moving
  // for a reason the game does not have. Measured: asserting zero put record 0x10 into `blocked`
  // on every one of 172 decisions.
  if (n.startsWith('scratch:')) return n in v.scr ? v.scr[n] : undefined;
  if (n in AI_AMBIENT) return AI_AMBIENT[n];
  return undefined;
}

function aiPred(a, p, dist) {
  if (typeof p.rhs !== 'number') return null;         // reg-vs-reg: the other side has no value here
  // `clip<<16>>16` is how the compilers sign-extend a halfword field before comparing it; the
  // scan carries the shifts rather than dropping them, so the driver has to undo them. 46 of the
  // predicates are this shape.
  let lhs = p.lhs, sext = false;
  if (lhs.endsWith('<<16>>16')) { lhs = lhs.slice(0, -8); sext = true; }
  const m = /^(.+)&0x([0-9a-f]+)$/.exec(lhs);
  const n = m ? m[1] : lhs, mask = m ? parseInt(m[2], 16) : 0;
  if (n === 'flags' && (!m || (a.ai.v.fk & mask) !== mask)) return null;   // bits nobody modelled
  let v = aiVal(a, n, dist);
  if (v === undefined) return null;                   // field:*, global:*, unknown:*
  if (m) v = v & mask;
  if (sext) v = (v << 16) >> 16;
  return aiCmp(v, p.op, p.rhs);
}
function aiCmp(v, op, r) {
  return op === '<' ? v < r : op === '>' ? v > r : op === '<=' ? v <= r :
         op === '>=' ? v >= r : op === '==' ? v === r : op === '!=' ? v !== r : null;
}
// Are all of this transition's / write's conditions readable, and do they all hold?
// [ok, known]: ok false means a named condition said no, known false means at least one
// predicate is something the driver cannot evaluate.
function aiWhen(a, when, dist) {
  let ok = true, known = true;
  for (const q of (when || [])) {
    const v = aiPred(a, q, dist);
    if (v === null) known = false;
    else if (!v) { ok = false; break; }
  }
  return [ok, known];
}

// The stores the handler makes, replayed once per tick.
//
// The handler runs every frame in the game, and most of what it writes is a counter step -
// `lh v0,0x31c(a0); addiu v0,v0,1; sh v0,0x31c(a0)` is 630 of the 786 phase writes - so replaying
// them only on state entry would leave phase pinned at 0 and every `phase == N` guard reading
// true for ever. That is worse than an unreadable guard, because it looks like behaviour.
//
// Two rules keep this from inventing state: only writes whose conditions are ALL readable and
// all true are applied, and at most one write per field per tick, so a field cannot run away
// when several mutually exclusive sites happen to look decidable at once.
function aiWrites(a, list, dist) {
  if (!list || !list.length) return;
  const done = {};
  for (const w of list) {
    const f = w.field;
    if (done[f]) continue;
    const scr = f.startsWith('scratch:');
    if (!scr && !(f in a.ai.v)) continue;             // clip_req, next: not modelled here
    // `hp` is read but never written. The records' death writes are real - record 0x10 stores
    // -1 to +0x31E on one path out of a hit - but the driver has no damage model: it does not
    // know how much a hit takes off, so it cannot know whether that path is the one the game
    // would take. Applying it would kill every enemy on the first shift-click and call that
    // the game's behaviour. hp stays at its nominal positive value until damage is ported.
    if (f === 'hp') continue;
    const [ok, known] = aiWhen(a, w.when, dist);
    if (!ok || !known) continue;
    let nv;
    const cur = scr ? (a.ai.v.scr[f] || 0) : a.ai.v[f];
    if (typeof w.val === 'number') nv = w.val;
    else if (w.val && w.val.frm === f) nv = cur + w.val.add;
    else if (f === 'flags' && w.val) {
      // `flags = flags & 0xffff7ff3` - the mask form the dispatchers use to clear a bit. Clearing
      // makes those bits KNOWN (they are zero now), which is how `flags & 0x10` becomes readable
      // after the dispatcher has consumed a hit.
      const mm = /^flags&0x([0-9a-f]+)$/.exec(w.val.frm);
      if (!mm) continue;
      const k = parseInt(mm[1], 16);
      nv = (cur & k) + (w.val.add | 0);
      a.ai.v.fk |= ~k & 0xffffffff;
    } else continue;                                  // a cross-field step: not modelled
    // phase, timer, mode, hp and hit_idx are signed halfwords in the actor; the scan reports the
    // stored word, so `sh -1` arrives as 0xFFFFFFFF and every `hp <= 0` test would read false.
    if (!scr && f !== 'flags' && nv > 0x7fff) nv = (nv << 16) >> 16;
    if (scr) a.ai.v.scr[f] = nv; else a.ai.v[f] = nv;
    done[f] = 1;
  }
}

function aiNextFor(a, s) {
  if (!s) return null;
  const g = s.guards || [];
  if (g.length) {
    const p = evTarget();                              // the lure / play mode's player, or nobody
    const dist = p ? Math.hypot(p.x - a.o.position.x, p.z - a.o.position.z) : 1e9;
    const pick = () => {
      const open = [], firm = [];
      for (const t of g) {
        const [ok, known] = aiWhen(a, t.when, dist);
        if (!ok) continue;                            // a named condition says no: not this one
        (known ? firm : open).push(t.next);
      }
      return [firm, open];
    };
    let [firm, open] = pick();
    if (firm.length) { a.ai.why = 'guard'; return firm[0]; }
    if (open.length) {
      a.ai.why = 'unread';                            // reached, but on a condition we cannot read
      const k = 'rr' + a.ai.st;
      return open[(a.ai[k] = ((a.ai[k] || 0) + 1) % open.length)];
    }
    // Nothing survived. That is a real answer in the game - a handler that simply keeps looping
    // its clip this frame - but here it is usually the model's fault: the driver's picture of
    // phase / timer / scratch is built only from the stores the scan could attribute, and a
    // missing store leaves a counter stuck at a value no transition matches, so the actor freezes
    // for ever. Measured on record 0x10: asserting the modelled state gave `blocked` on 127 of
    // 127 decisions, with phase pinned at 0 and the only phase write gated on an unreadable
    // global. So: re-decide with the modelled state treated as unknown. If candidates appear,
    // the deadlock was ours, and the choice is the viewer's round-robin again - labelled
    // `stalled`, never `guard`, so the panel never shows a guess as the game's own decision.
    aiDoubt = true;
    try { [firm, open] = pick(); } finally { aiDoubt = false; }
    const alt = firm.concat(open);
    if (alt.length) {
      a.ai.why = 'stalled';
      const k = 'st' + a.ai.st;
      return alt[(a.ai[k] = ((a.ai[k] || 0) + 1) % alt.length)];
    }
    a.ai.why = 'blocked';                             // every transition's condition is false
    return null;
  }
  a.ai.why = 'graph';
  if (s.next && s.next.length) return s.next[0];
  const v = s.next_via || [];
  if (!v.length) return null;
  const k = 'rr' + a.ai.st;
  const i = a.ai[k] = ((a.ai[k] || 0) + 1) % v.length;
  return v[i];
}
function aiNum(s, k) {
  const v = (s && s[k] && s[k].length) ? s[k] : (s && s[k + '_via'] || []);
  return v.length ? v[0] : 0;
}

// The record's own dispatcher, which runs before the mode handler every frame
// (re-tools/scan_modes.py -> "modes" in <model>.states.json). It is not part of the sub-state
// graph and it is where an interrupt lives: `if (flags & 0x10) { take_hit(actor); ... }` clears
// the pending-hit bit and hands the actor to a reaction sub-state. Its transitions are taken the
// moment their conditions hold, not at the end of the current clip - that is what makes a hit
// interrupt a walk instead of queueing behind it.
function aiDispatch(a, dist) {
  const m = a.aiG && a.aiG.modes;
  if (!m) return null;
  aiWrites(a, m.dispatch_writes, dist);
  for (const t of (m.dispatch_guards || [])) {
    const [ok, known] = aiWhen(a, t.when, dist);
    if (!ok || !known) continue;
    // Consuming the hit. Every record's take-hit helper clears the bit before it hands the actor
    // to a reaction - rec 0x0B's does it in its first instruction (`flags & 0xFFFFFFEF`) - and
    // the helper is one call deeper than the writes the scan attributes to the dispatcher, so
    // the clear has to be applied here or the actor re-enters the reaction for ever.
    if ((t.when || []).some(q => q.lhs === 'flags&0x10' && q.op === '!=')) a.ai.v.flags &= ~0x10;
    a.ai.why = 'hook';
    return t.next;
  }
  return null;
}

// A hit, exactly as 0x800717E4 (actor_take_hit) records one: append to the actor's hit list
// (the count at +0x324, -1 when there have been none) and raise flags bit 0x10. Everything after
// that is the record's own code - which reaction sub-state, which clip, whether three hits in a
// row stagger it - and comes out of the scan.
let aiWeapon = 0;                       // which of the 11 weapons the shift-click uses
const AI_PART_STATE = 2;                // +0x39A of the part that was hit; 2 is the plain body
                                        // row (100%). The viewer has no body-part model, so it
                                        // does not pretend to know which zone the ray struck.

// 8008E88C, the whole damage formula, in the order the code applies it. Each step truncates
// toward zero exactly as the MIPS divides do, so the result is the game's integer, not a float.
function aiDamage(a, dist) {
  const d = a.aiG && a.aiG.damage;
  if (!d) return 0;
  const w = Math.min(aiWeapon, d.base.length - 1);
  let v = Math.trunc(d.base[w] * d.resist[d.kind[w]] / 100);        // weapon x enemy resistance
  v = Math.trunc(v * d.part[w][AI_PART_STATE] / 100);               // x this record's part row
  const ladder = d.range[String(w)] || d.range.default;             // x range; weapon 4 is
  for (const [lim, pct] of ladder)                                  // the only one with its own
    if (lim === null || dist < lim) { v = Math.trunc(v * pct / 100); break; }
  return v;
}

// A hit, exactly as 0x800717E4 (actor_take_hit) records one, followed by the damage pass every
// record runs a frame later: the pool at +0x31E drops by what the part absorbs, and at or below
// zero the record's own death path takes over (mode 3 in the ones that have one).
function aiHit(a, dist) {
  if (!a.ai) return false;
  a.ai.v.hit_idx = Math.min((a.ai.v.hit_idx | 0) + 1, 4);
  a.ai.v.flags |= 0x10;
  a.ai.v.fk |= 0x10;
  const dmg = aiDamage(a, dist === undefined ? 1200 : dist);
  a.ai.v.hp = Math.max(-1, (a.ai.v.hp | 0) - dmg);
  a.ai.last = dmg;
  return true;
}

// Wall avoidance. Every record that walks carries the same routine under a different name -
// FUN_800F8454 (0x0B), FUN_800F8594 (0x0C), FUN_800F9E18 (0x0D) - and they agree on the shape:
//
//   probe straight ahead; clear -> clear the steering state and walk on.
//   first contact -> pick a side by probing yaw +/- 0x400 (a quarter of the 4096-unit turn):
//     one side clear and the other not -> the clear one; otherwise the roll decides.
//   then turn that way every frame until the straight probe clears again.
//
// The side is sticky, which is the whole point: re-rolling it each frame makes an actor jitter
// against a wall instead of walking around it. The records keep it in their scratch block
// (0x0B at +0, 0x0D at +0x10); the driver keeps it on the actor, since it is driver state.
//
// Two numbers are the game's and two are not, and it matters which. The +/-0x400 side probes and
// the per-frame turn rates are read out of the records (0x0B rand%100+51, 0x0C rand%100+40,
// 0x0D a flat 0x58). The probe DISTANCE is not: the records take it as a call argument that
// varies per sub-state, and the scan does not resolve arguments, so 1000 is used - the one
// distance the records themselves name, in the "is the wall under 1000 away" side-choice test.
const AI_TURN = {0x0B: 51, 0x0C: 40, 0x0D: 0x58};
const AI_PROBE = 1000;

// The game probes with a LINE test - FUN_800F812C returns the first wall segment the line from
// here to there crosses - not with a point test. navBlocked() is a point test, and using it as
// the probe leaves an actor stuck whenever the point 1000 ahead happens to be clear while the
// wall sits across the path, so the crossing test is done properly here.
//
// CORRECTED 2026-09-21: this used to negate z, on the reasoning that the root is mirrored on Z.
// It is not true for actors. An actor's o.position is the spawn record's own x/z verbatim -
// measured, OBJ_01 sits at (0, 304) and its spawn says (0, 304) - and nav.walls come out of the
// same events file, so the two are already in one frame. The mirror is applied by the root group
// at draw time and by navBlocked(), which exists for the CAMERA, which is world space. Negating
// here probed a Z-mirrored copy of the room: 7 of 200 sample probes answered differently.
function aiCross(x1, z1, x2, z2) {
  if (typeof nav === 'undefined' || !nav.walls) return false;
  const ax = x1, az = z1, bx = x2, bz = z2;
  for (const s of nav.walls) {
    const cx = s[0], cz = s[1], dx = s[2], dz = s[3];
    const r1 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    const r2 = (bx - ax) * (dz - az) - (bz - az) * (dx - ax);
    const r3 = (dx - cx) * (az - cz) - (dz - cz) * (ax - cx);
    const r4 = (dx - cx) * (bz - cz) - (dz - cz) * (bx - cx);
    if (r1 * r2 < 0 && r3 * r4 < 0) return true;
  }
  for (const p of nav.props || []) {                 // props are circles, so test the nearest
    const t = Math.max(0, Math.min(1,                // point on the probe to the centre
      ((p.x - ax) * (bx - ax) + (p.z - az) * (bz - az)) /
      (((bx - ax) ** 2 + (bz - az) ** 2) || 1)));
    if (Math.hypot(ax + t * (bx - ax) - p.x, az + t * (bz - az) - p.z) < p.r) return true;
  }
  return false;
}

// The probe has to answer the same question the step asks, or the actor walks into a rule it
// never tested for. The step is refused by navBlocked(), which keeps a 220-unit clearance from
// a segment; a crossing test alone has zero clearance, so an actor would probe "clear", step,
// and be refused - measurably worse than no avoidance at all (32.1% of steps refused against
// 35.9% with none, over 200 runs). Testing both predicates takes it to 4.9%.
function aiClearAhead(x, z, yaw, d) {
  const nx = x + Math.sin(yaw * Math.PI / 2048) * d, nz = z + Math.cos(yaw * Math.PI / 2048) * d;
  // only the crossing test now. The navBlocked() clearance was added when the step could be
  // REFUSED, so the probe had to answer the same question the step asked; the step is the engine
  // slide now and never refuses, and navBlocked is in the camera's mirrored frame besides.
  return !aiCross(x, z, nx, nz);
}

function aiAvoid(a) {
  const p = a.o.position, y = a.ai.yaw;
  if (aiClearAhead(p.x, p.z, y, AI_PROBE)) { a.ai.av = 0; return false; }
  if (!a.ai.av) {                                    // first contact picks the side, once
    const l = aiClearAhead(p.x, p.z, (y - 0x400) & 0xfff, AI_PROBE);
    const r = aiClearAhead(p.x, p.z, (y + 0x400) & 0xfff, AI_PROBE);
    a.ai.av = l && !r ? -1 : r && !l ? 1 : (gameRand() & 1) ? 1 : -1;   // side (rand & 1) + 1: 1 turns -, 2 turns +
  }
  const base = AI_TURN[a.e.behaviour];
  const tr = base === 0x58 ? 0x58 : gameRand() % 100 + (base || 51);   // signed %, as 800F8454
  a.ai.yaw = (a.ai.yaw + a.ai.av * tr) & 0xfff;
  return true;
}

function aiEnter(a, st) {
  const s = a.aiG.states[String(st)];
  a.ai.st = st; a.ai.age = 0;
  a.ai.v.phase = 0;                                   // every handler's first phase is 0; the
                                                       // scratch block is NOT reset, it is the
                                                       // per-actor memory that outlives a state
  const c = aiClipFor(s);
  if (c !== null) aiPlay(a, c);
}

function aiStep() {
  if (!aiOn || !evGroup || evSeq || (typeof GVM !== 'undefined' && GVM.on)) return;
  aiTick++;
  const p = evPlayer;
  if (play.on) for (const a of evActors) if (a.e && a.rm && evDormant(a)) a.o.visible = false;   // 8006D874 skips +0x29 == 0
  for (const a of evActors) {
    if (!a.e || a.e.behaviour <= 0x0B || a.e.behaviour === 0x1C || a.e.behaviour === 0x1E || a.e.behaviour === 0x21 || a.e.behaviour === 0x16 || a.e.behaviour === 0x17 || a.e.behaviour === 0x12 || a.e.behaviour === 0x1F || a.e.behaviour === 0x1A || a.e.behaviour === 0x0F || a.e.behaviour === 0x13 || a.e.behaviour === 0x14 || a.e.behaviour === 0x20 || a.e.behaviour === 0x0C || a.e.behaviour === 0x10 || a.e.behaviour === 0x11 || a.e.behaviour === 0x0D || a.e.behaviour === 0x0E) continue;       // 0x00 and 0x0B have exact ports (events.js, rec0b.js)
    if (a.e.behaviour > 0x21) continue;                // 0x00-0x21 are the behaviours with an
                                                       // ENEMPROG record; above that is scripted
                                                       // NPCs (0x22+) and furniture (0x32+)
    if ((a.meta.id || '').startsWith('ITEM')) continue;// pickups are placed actors but not enemies
    if (evDormant(a) || !a.o.visible) continue;  // dormant spawns stay dormant
    if (a.aiG === undefined) {                         // one fetch per model, then run
      a.aiG = null;
      aiStates(a.e.behaviour, a.meta.id || a.e.model).then(g => {
        if (!g || !g.states) return;
        a.aiG = g; a.ai = {st: null, yaw: (a.e.yaw + 0x800) & 0xfff, age: 0, pf: 0, v: aiVars(g, a.e.f16)};
        aiEnter(a, g.states['0'] ? 0 : +Object.keys(g.states)[0]);
      });
      continue;
    }
    if (!a.aiG || !a.ai) continue;
    const s = a.aiG.states[String(a.ai.st)];
    a.ai.age++;
    {
      const pp = evTarget();
      const d0 = pp ? Math.hypot(pp.x - a.o.position.x, pp.z - a.o.position.z) : 1e9;
      const hook = aiDispatch(a, d0);                 // runs first, and can interrupt
      if (hook !== null && a.aiG.states[String(hook)] && hook !== a.ai.st) {
        aiEnter(a, hook);
        continue;
      }
      aiWrites(a, s && s.writes, d0);
    }

    // turn: the handler's turn rate is a per-frame cap on the yaw delta, same shape as the
    // zombie's 0x28 clamp. With no player marker there is nothing to turn toward, so hold.
    const tr = Math.abs(aiNum(s, 'turn'));
    if (tr && p) {
      const want = Math.round(Math.atan2(p.x - a.o.position.x, p.z - a.o.position.z) * 2048 / Math.PI) & 0xfff;
      const dt = ((want - a.ai.yaw + 0x800) & 0xfff) - 0x800;
      a.ai.yaw = (a.ai.yaw + Math.max(-tr, Math.min(tr, dt))) & 0xfff;
    }
    // walk: +0x87C is units per frame along the yaw vector; the sign is the engine's axis
    // convention (negative = forward), so the magnitude is what moves the actor.
    const sp = Math.abs(aiNum(s, 'speed'));
    if (sp) {
      aiAvoid(a);                                     // steer around the wall before stepping
      // The step itself is the engine's: FUN_80023454 slides the actor along the wall instead of
      // refusing the move. The record's avoidance above is STEERING on top of that, not collision.
      const st = bodySlide(a, a.o.position.x, a.o.position.z,
                          Math.sin(a.ai.yaw * Math.PI / 2048) * sp,
                          Math.cos(a.ai.yaw * Math.PI / 2048) * sp);
      a.o.position.x = st.x; a.o.position.z = st.z;
      a.ai.wall = st.blocked;                          // actor flag +0x320 bit 0x20
    }
    a.o.rotation.y = a.ai.yaw * Math.PI / 2048;
    if (a.lb) a.lb.position.set(a.o.position.x, a.o.position.y - 1900, a.o.position.z);

    // The shared animation tick in events.js wraps a.f itself, so a frame index that went
    // BACKWARDS is the end of a clip. It has to be a strict decrease: the two 30 Hz intervals
    // drift against each other, so a.f == pf just means the animation tick has not run yet this
    // frame, and testing `<=` fired end-of-clip on roughly every other tick.
    const ended = a.clip && a.f < a.ai.pf;
    a.ai.pf = a.f;
    if (ended) {
      const nx = aiNextFor(a, s);
      if (nx !== null && a.aiG.states[String(nx)]) aiEnter(a, nx);
      else a.ai.age = 0;                              // no successor named: hold this state
    }
  }
  if (aiTick % 15 === 0) aiInfo();
}

function aiInfo() {
  const el = $('aiInfo'); if (!el) return;
  const run = evActors.filter(a => a.ai && a.aiG);
  el.textContent = run.length ? `${run.length} driven \u00B7 ` +
    run.slice(0, 4).map(a => `${a.meta.id} 0x${a.e.behaviour.toString(16)} st${a.ai.st}` +
      (a.clip ? ` clip${a.clip.clip}` : '') + (a.ai.v.mode !== 1 ? ` m${a.ai.v.mode}` : '') +
      ` hp${a.ai.v.hp}` + (a.ai.last ? `(-${a.ai.last})` : '') +
      ((a.ai.v.flags & 0x10) ? ' hit' : '') + (a.ai.why ? ` ${a.ai.why}` : '')).join('  ') : '';
}

// The 11 weapon slots of the base table at 0x800A43E8, in index order; 8/9/10 are the three
// sub-types the engine splits weapon 8 into at 8008EBD4. The damage figure is the table entry
// before any resistance or range scaling, so the list doubles as the evidence for the model.
const AI_WEAPONS = ['0 (27)', '1 (19)', '2 (33)', '3 (60)', '4 shotgun (60)', '5 (250)',
                    '6 (300)', '7 (3000)', '8 (50)', '9 (200)', '10 (200)'];

window.addEventListener('DOMContentLoaded', () => {
  const sel = $('aiWeapon');
  if (sel) {
    sel.innerHTML = AI_WEAPONS.map((n, i) => `<option value="${i}">${n}</option>`).join('');
    sel.onchange = () => { aiWeapon = +sel.value; };
  }
  const cb = $('aiShow');
  if (cb) { aiOn = cb.checked; cb.onchange = () => { aiOn = cb.checked; if (!aiOn) aiInfo(); }; }
});
gameEvery(aiStep);        // the room overlay's task rate, same clock as fx.js

// Shift-click an enemy to hit it. This is the viewer's only input into the AI: it does exactly
// what 0x800717E4 does and nothing else - bump the hit count at +0x324 and raise flags bit 0x10.
// Which reaction follows is the record's own code, read out of the dispatcher.
// Measured with re-tools/ai_bench.js --hit: 12 of the 27 exported records change mode on a hit
// and 10 take a reaction sub-state; the rest gate the reaction on scratch state the scan cannot
// evaluate, so they register the hit and carry on - which the AI line shows as `unread`.
const aiRay = new THREE.Raycaster();
addEventListener('DOMContentLoaded', () => {
  if (typeof renderer === 'undefined') return;
  renderer.domElement.addEventListener('click', e => {
    if (!e.shiftKey || !aiOn) return;
    const live = evActors.filter(a => a.ai && a.aiG && a.o.visible);
    if (!live.length) return;
    aiRay.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1,
                                          -e.clientY / innerHeight * 2 + 1), camera);
    const h = aiRay.intersectObjects(live.map(a => a.o), true)[0];
    if (!h) return;
    const a = live.find(x => { let o = h.object; while (o) { if (o === x.o) return true; o = o.parent; } });
    const pp = typeof evPlayer !== 'undefined' && evPlayer ? evPlayer.position : null;
    const dist = a && pp ? Math.hypot(pp.x - a.o.position.x, pp.z - a.o.position.z) : 1200;
    if (a && aiHit(a, dist)) { e.stopPropagation(); aiInfo(); }
  });
});
