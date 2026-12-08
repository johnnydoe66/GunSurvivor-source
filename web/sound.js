// Viewer-mode sound and the mixer.
//
// Sound in the viewer (not game mode): the worker's sound box (gvmworker.js 'snd') runs the game's own sound library
// on the VM from save slot 0, without the game: the room's music exactly as the room load picks it (TEST.BIN 8008FE4C,
// SEQ 0 looped, or the other SEQ of a two-SEQ track by the Track buttons), the room's sound bank, and the one-shots the
// viewer's ports play (the faucet drop: fx.js rfxDripSound). Its SPU feeds the same audio-thread mirror as game mode
// (gamevm.js GVM_WORKLET), so the music is the console's, voice for voice. Game mode stops it and it comes back after.
// Not played here (open): the rooms' ambience loops and the other sounds STAGPROG's room code keys (80080EEC /
// 80080F68 calls per room), which run only with the game.
// Enemy sounds: the records' PlaySound / PlaySoundSet (every record's world, rec1c.js r1cWorld) are the game's
// 80081010(actor, id) / 80081B74(actor, a1, a2), run in the sound box on a stand-in actor (gvmworker.js sndFoe): the
// room's enemy banks as the spawner loads them, the distance volume and, in stereo past 1000 units, one of the 3
// positional channels the game pans by the player's angle and moves each frame. The listener is the player the records
// see (the lure box or play mode); with neither, the camera (not the game: the records' player is then nowhere and
// every sound would be out of range; checkbox sndCamEar, off = silent as the game would be). Zombies: the viewer's
// record 0x00 AI (events.js zSnd) calls record 0x00's four wrappers at the game's sites, on the common bank or the
// voice bank of the actor's spawn-entry parity.
//
// The mixer (ribbon button "Mixer", or B): a gain and a mute per channel, saved per room. Channels are what each SPU
// voice was keyed for (gvmspu.js vtag, decided from libsnd's voice table at the key-on: gvmworker.js sndChannel).
// Each channel opens (its arrow) into its EQ, stereo width and dynamic range, and its parts: the music's tracks (the
// room SEQ's MIDI channels) and instruments (the music bank's programs, down to each tone), an effects channel's banks
// down to each sound. Every part has its own gain, mute and solo, multiplied into the channel's. The Master row holds
// the same EQ / width / dynamics for the whole output.
// "Original" plays the console's mix untouched (every gain 1, bit-exact); "Custom" plays the room's saved mix, else
// the default mix. Editing a fader switches to Custom. Mixes are kept in this browser (localStorage 'sndMixer') and
// can be exported to / imported from a JSON file. Solo is for listening only and is not saved.
const SND = {worker: null, ready: false, want: null, info: null, seq: -1, key: null, dead: false};
// The music each room starts as the game enters it (tools/vm/musiccue.js all: arrival as the level select does it, then 30
// idle frames; models/music.json rooms "s/r" -> {play: [sequence index, ..], m608}). seq -1 = as the game; 0 / 1 = one
// sequence (the SEQ buttons). Rooms the table lacks start sequence 0, as before.
let SND_MUSIC = null;
fetch('models/music.json?v=1791163900').then(r => r.ok ? r.json() : null).then(j => { SND_MUSIC = j && j.rooms; }).catch(() => {});
const MIX_CH = [
  ['Music', 'sequence voices: the room\'s SEQ, played at the BGM volume (80012720)'],
  ['Ambience', 'voices 16/17: the looping room ambience the BGM volume also scales (800811EC)'],
  ['Room', 'one-shots from the room bank (slot 6): drips, machines, room events'],
  ['Enemies', 'one-shots from the enemy banks (slots 3-5)'],
  ['Player', 'one-shots from slot 1 (package *0x800A8970 + 1): the player and weapons (not confirmed)'],
  ['Common', 'one-shots from slot 2 (package 0x1A): doors, items, shared sounds'],
  ['System', 'one-shots from slot 0 (package 0, loaded at boot): menu and system sounds (not confirmed)'],
  ['Speech / XA', 'the CD input: cutscene speech and XA streams'],
  ['Other', 'voices from a bank none of the slots holds']];
const MIX_N = MIX_CH.length;

// ---- the sound box ----
function sndBoot() {
  if (SND.worker || SND.dead || (typeof GVM !== 'undefined' && GVM.worker)) return;
  const w = new Worker('gvmworker.js?v=1795300018');
  SND.worker = w; SND.ready = false;
  w.onmessage = e => {
    const m = e.data;
    if (m.type === 'sndReady') { SND.ready = true; if (SND.want) sndPost(SND.want); if (SND.mid) sndPost(SND.mid); }
    else if (m.type === 'sndRoom') { SND.info = m; SND.m608 = m.m608 | 0; MIX.bj = ''; mixAskBanks(); mixDraw(); }
    else if (m.type === 'sndMusic') { if (SND.info) SND.info.play = m.play; SND.m608 = m.m608 | 0; mixDraw(); }
    else if (m.type === 'sndBanks') mixBanks(m);
    else if (m.type === 'pcm') gvmAudio(m.pcm);
    else if (m.type === 'error') { console.warn('viewer sound:', m.message); sndKill(); SND.dead = /not served/.test(m.message); mixDraw(); }
  };
  w.onerror = e => { console.warn('viewer sound:', e.message); sndKill(); };
  w.postMessage({type: 'snd', cmd: 'boot', slot: 0, hq: gvmHq(), mix: gvmOpt('gvmMix', false), walls: nav.walls});
  if (GVM.au && GVM.au.node) gvmAudioPort(); else gvmAudio(new Int16Array(0));   // the node calls gvmAudioPort once it exists
}
function sndKill() { if (SND.worker) { SND.worker.terminate(); SND.worker = null; } SND.ready = false; SND.info = null; }
function sndPost(m) { if (SND.worker && SND.ready) SND.worker.postMessage(Object.assign({type: 'snd'}, m)); }
function sndRoomNow() {             // the room the viewer shows: {stage, room} or null
  if (typeof GVM !== 'undefined' && GVM.on) return GVM.mixRoom || null;
  // the file's first real room with spawns, else its first real room (controls.js navRooms): five files lead with an empty
  // alias record (0/3 before 0/4, 3/6, 4/0, 12/11, 13/1: no spawns, doors or event zones; 0/3's music id is -1), which
  // left those rooms silent or on the wrong load, and their enemies without sound banks. ROOM_F_000 holds two real rooms
  // and so plays 15/1's (the Tyrant's banks); LOC_1_000-032 (1/0..1/4) plays 1/0's. OPEN: the room the player stands in.
  const r = sndRoomRec();
  return r ? {stage: r.stage, room: r.room} : null;
}
function sndRoomRec() {
  // 6/0's intro set (controls.js navIntro60) has no room record: the game's room is still 6/0, whose music its arrival
  // 800EF9E4 -> 800EFA3C starts on the load frame, with the intro, and keeps through the hand-back
  if (typeof navIntro60 !== 'undefined' && navIntro60 && navIntro60.rm && !(typeof evData !== 'undefined' && evData)) return navIntro60.rm;
  const d = typeof evData !== 'undefined' && evData, R = (d && (typeof navRooms === 'function' ? navRooms(d) : d.rooms)) || [];
  return R.find(r => r.spawns && r.spawns.length) || R[0] || null;
}
function sndSync() {                // after a model load: the room's music and bank, or silence
  if (typeof GVM !== 'undefined' && GVM.worker) return;
  const r = sndRoomNow(), k = r ? r.stage + '/' + r.room : null;
  if (k !== SND.key) { SND.key = k; SND.seq = -1; }  // a new room starts as the game starts it
  SND.mid = null;                                      // the room entered (again): no mid-room group switch yet
  const L = r && sndFoeList();
  // a stage module's load picks the battle or the normal music by flags and kills (controls.js navMusLoadSet); music.json
  // holds what plays with no flags set
  const G = (k && typeof navMusicLoad === 'function' && navMusicLoad(k)) || (SND_MUSIC && k && SND_MUSIC[k]);
  SND.want = r ? {cmd: 'room', stage: r.stage, room: r.room, seq: SND.seq, play: G ? G.play : null, m608: G ? G.m608 : 0, ops: sndLoadOps(k, G), foes: L ? L.list.map(e => e.behaviour | 0) : [], hdr: L ? L.hdr : 0} : {cmd: 'stop'};
  SND.foeKey = L ? L.list.map(e => e.behaviour).join(',') + '/' + L.hdr : '';
  if (r) sndBoot();
  sndPost(SND.want);
  mixApply(); mixDraw();
}
// The room load's music calls for the worker (gvmworker.js sndOps). A stage module's load choice carries its own
// (controls.js navMusLoadSet / navMusOps); models/music.json, measured on arrival with no flags, reads as: [] -> no call,
// [0] -> the module's normal music, STG5's normal music (800EF9D0) plays 1 with 0x80063608 = 1, [1] with 1 -> 0x80063608
// = 1, 80012720(1) (STG3 3/14, STG17 17/2 before flag 0xAD), [i, vol, loops] -> SsSeqSetVol + SsSeqPlay, any other i ->
// 80012720(i) (17/0: 800EFB74 plays 1 before its normal music)
function sndLoadOps(k, G) {
  if (G && Array.isArray(G.ops)) return G.ops;
  if (!G || !Array.isArray(G.play)) return [['normal', 0, 0]];
  if (k && k.split('/')[0] === '5') return [['normal', 1, 1]];
  const o = G.m608 ? [['m608', G.m608 | 0]] : [];
  let nm = false;
  for (const x of G.play) {
    if (Array.isArray(x)) o.push(['vol', x[0] | 0, x[1] | 0, x[2] | 0]);
    else if ((x | 0) === 0 && !G.m608) nm = true;
    else o.push(['play', x | 0]);
  }
  if (nm) o.push(['normal', 0, 0]);
  return o;
}
// a stage module's positional sound (gvmworker.js sndPos: op 'seqvol' / 'vvol' / 'se'); viewer mode only
function sndPos(m) { if (!(typeof GVM !== 'undefined' && GVM.on)) sndPost(Object.assign({cmd: 'pos', p: sndEar()}, m)); }
// a stage switch's music fade: 80012324(i, t), then once 800124F0() == 0: 80012914(stop), 0x80063608 = m608, 80012720(play)
function sndFade(i, t, then) { if (!(typeof GVM !== 'undefined' && GVM.on)) sndPost({cmd: 'fade', i, t, then}); }
// A record or stage event starts a sequence (80012720(i) after 0x80063608 = m608), e.g. the Licker's crash-in (rec0d.js)
function sndMusic(i, m608) { if (!(typeof GVM !== 'undefined' && GVM.on)) sndPost({cmd: 'music', i, m608}); }
// a stage switch's music change: 80012914(stop) (stop < 0: the index in 0x80063608 now), then, unless i < 0 (a stop
// alone), 0x80063608 = m608 and 80012720(i)
function sndMusicSwap(stop, m608, i) { if (!(typeof GVM !== 'undefined' && GVM.on)) sndPost({cmd: 'mswap', stop, m608, i}); }
// room script op 0x22 (0x80089010): stop >= 0 -> 80012914(stop); seq >= 0 -> 0x80063608 = seq, 80012720(seq)
function sndOp22(stop, seq) { if (!(typeof GVM !== 'undefined' && GVM.on)) sndPost({cmd: 'op22', stop, seq}); }
function sndSe(slot, id, l, r) { if (!(typeof GVM !== 'undefined' && GVM.on)) sndPost({cmd: 'se', slot, id, l, r}); }
// room script op 0x57 sub-code `sub` with its argument, on the worker's own RAM (gvmworker.js 'op57'); viewer mode only
function sndOp57(sub, arg) { if (!(typeof GVM !== 'undefined' && GVM.on)) sndPost({cmd: 'op57', sub, arg}); }
// voice v silenced and keyed off (80020E48(v, 0, 0) + 8001FE38(v)); viewer mode only
function sndVoiceOff(v) { if (!(typeof GVM !== 'undefined' && GVM.on)) sndPost({cmd: 'voff', v}); }
// The player's footstep 800853EC (controls.js navFootstep): surface 800B7F64 and walk speed b4058 into the worker's RAM
function sndStep(surf, spd) { if (!(typeof GVM !== 'undefined' && GVM.on)) sndPost({cmd: 'step', surf, spd}); }

// Cue ahead (NOT the game; from the fork re-demo, 2026-10-05; user there: "the sound is a bit late compared to
// animation" / "can't you just cue sound earlier"). Viewer mode draws a tick's pose at once, but a sound sent in that
// tick is heard later: the worklet's lead (a 20 ms floor + a swing of up to ~35 ms, gamevm.js GVM_WORKLET LAT) + the context's base and output latency
// + up to a VBlank of batching, ~110 ms = 3.3 ticks at 30 Hz. So the sounds whose moment is known in advance (animation
// contacts, loop counters, the frame counter, a per-action counter) are sent that much earlier; reactions (hits, deaths,
// decisions) cannot be known ahead and keep the latency. Game mode does the opposite (its picture waits for the sound,
// gamevm.js gvmClockPush). Checkbox sndCue ('Cue sounds ahead of the latency (not the game)'), default on; off = every
// sound on its game tick. localStorage sndCueMs = '<ms>' fixes the latency instead of measuring it.
const SNDCUE = {t: 0, ms: 110};
function sndLatencyMs() {
  if (!gvmOpt('sndCue', true)) return 0;
  let fix = null; try { fix = localStorage.getItem('sndCueMs'); } catch (e) {}
  if (fix && +fix > 0) return Math.min(300, +fix);
  const A = typeof GVM !== 'undefined' && GVM.au, now = performance.now();
  if (A && A.node && now - SNDCUE.t > 500) { SNDCUE.t = now; A.node.port.postMessage('stat'); }
  const s = A && A.stat, c = A && A.ctx;
  if (s && s.mirror && c && c.state === 'running' && s.lead > 0)
    SNDCUE.ms = Math.max(0, Math.min(300, s.lead / 44.1 + ((c.baseLatency || 0) + (c.outputLatency || 0)) * 1000 + 8));
  return SNDCUE.ms;
}
function sndCueFrac() { return sndLatencyMs() / (1000 / (typeof gclkHz === 'function' ? gclkHz() : 30)); }   // in game ticks
function sndCueTicks() { return Math.round(sndCueFrac()); }
// A loop counter gate (Cnt == n, once): true sndCueTicks() ticks before Cnt reaches n. Cnt is 0 on a loop's first tick
// and counts up, so a target before 1 moves into the previous loop (its length measured here, st._cL); unknown -> on time.
// A target of 0 is the seam tick itself, taken only straight from the loop's last tick (a blend-in also reads 0). A loop
// entered fresh (a new clip, not the seam) had no previous loop to cue from: its wrapped targets are marked (st._lt) and
// sound on time at Cnt == n instead of being lost.
function sndCueCnt(st, cnt, ns) {
  const T = GCLK.ticks, fresh = st._cT === T - 1, prev = st._cLast;
  if (fresh && cnt === 0 && prev > 0) st._cL = prev + 1;
  st._cT = T; st._cLast = cnt;
  const c = sndCueTicks(), L = st._cL > 0 ? st._cL : 0, lt = st._lt || (st._lt = {}), seam = fresh && L > 0 && prev === L - 1;
  let hit = false;
  for (const n of ns) {
    let t = n - c, wrap = false;
    if (t <= 0 && L) { t += L; wrap = true; if (t === L) t = 0; }
    if (t < 0 || t >= (L || Infinity) || (t === 0 && !L)) { t = n; wrap = false; }  // the loop is unknown or shorter than the cue: on time
    if (wrap && cnt === 0 && !(fresh && prev === 0)) lt[n] = seam ? 0 : 1;   // entered: from the seam (cued already) or fresh
    if (wrap && t === 0) { if (cnt === 0 && seam) hit = true; }
    else if (cnt === t && !(fresh && prev === t)) hit = true;
    if (wrap && lt[n] && cnt === n && !(fresh && prev === n)) { lt[n] = 0; hit = true; }
  }
  return hit;
}
// The same for one site of several on one scratch (each site keeps its own loop record in st[key]).
function sndCueAt(st, key, cnt, ns) { return sndCueCnt(st[key] || (st[key] = {}), cnt, ns); }
// A site whose game test is a plain `cnt == n` (true on every tick the counter holds there, no last-tick check, e.g.
// record 0x1A's 800F9828): with the cue on, once and ahead (sndCueAt); off, exactly the game's test. Call it every tick.
function sndCueEq(st, key, cnt, ns) { const q = sndCueAt(st, key, cnt, ns); return sndCueTicks() ? q : ns.includes(cnt); }
// A per-action tick counter that starts at 0 and only counts up (a strike's T == n): its sound n - cue ticks in.
function sndCueN(n) { return Math.max(0, n - sndCueTicks()); }
// A frame-counter gate ((FrameCounter & mask) == 0): the counter goes up one a tick, so it is read that many ahead.
function sndCueFc(fc, mask) { return ((fc + sndCueTicks()) & mask) === 0; }

// ---- enemy sounds ----
// The room's spawn list as the spawner 80074980 walks it: every entry of the chosen group (8007467C leaves 0x800B87F8
// on that group's header; its low byte is the zombies' voice variants), models or not.
function sndFoeList() {
  const rm = sndRoomRec();   // the same record as sndRoomNow (the alias records have no spawns: no enemy banks)
  if (!rm) return null;
  const gs = rm.spawn_groups || [], g = gs.length ? gs[rm._gi | 0] : null;
  return {list: g ? g.spawns || [] : rm.spawns || [], hdr: g ? g.header & 0xFFFF : 0};
}
// [x, y, z, yaw] of the listener in game units (yaw: the game's, = viewer yaw + 0x800)
function sndEar() {
  const t = typeof evTarget === 'function' && evTarget();
  if (t) return [t.x | 0, t.y | 0, t.z | 0, (t.yaw + 0x800) & 0xFFF, 1600];   // [4]: the ear above it (Steam Audio's rays only)
  const cam = $('sndCamEar'), g = typeof evGroup !== 'undefined' && evGroup;
  if ((cam && !cam.checked) || !g) { const n = evNowhere(); return [n.x, n.y, n.z, 0]; }
  const p = g.worldToLocal(camera.position.clone()), f = new THREE.Vector3().subVectors(controls.target, camera.position);
  return [Math.round(p.x), Math.round(p.y), Math.round(p.z), (Math.round(Math.atan2(f.x, -f.z) * 2048 / Math.PI) + 0x800) & 0xFFF];
}
// [x, y, z, tx, tz]: the actor's position and its root coordinate's offset (8007FDEC adds +0x388's t x / z)
function sndFoePos(v, a) {
  const P = a && a.Position, o = v.o.position;
  let tx = 0, tz = 0;
  try { if (v.W) { const m = actorCoordMat(v, 0); tx = Math.round(m[9]); tz = Math.round(m[11]); } } catch (e) {}
  return P ? [P.X | 0, P.Y | 0, P.Z | 0, tx, tz] : [Math.round(o.x), Math.round(o.y), Math.round(o.z), tx, tz];
}
// a record's PlaySound(a, id) (set undefined) or PlaySoundSet(a, a1, a2) (set = [a1, a2]); slot given: the
// explicit-slot forms 80081104 / 80081990 (-1 = 0x21's rule from +0x84E; -2 / -3 = the zombie voice bank of parity 0 / 1)
function sndFoe(a, id, set, slot) {
  if ((typeof GVM !== 'undefined' && GVM.on) || !SND.ready) return;
  const v = a && (a.v || a), L = sndFoeList(), k = L && v && v.e ? L.list.indexOf(v.e) : -1;
  if (k < 0) return;
  sndPost({cmd: 'foe', k, beh: v.e.behaviour | 0, pos: sndFoePos(v, a), p: sndEar(), id: id | 0, set, slot});
  SND.foeT = performance.now();
}
// A spawn group switch with the room kept (events.js's cutscene groups): STG17's spawn state machine (0x800A1460) runs
// 80075FE8 per new spawn, 8008E440's bank pick only - no 800812AC, no 80081320 (redb: its one caller is the room entry's
// 80074980), so a new type rides the slot of the bank it was given (gvmworker.js sndFoesMid). From the fork (re-demo,
// 2026-10-05). Remembered (SND.mid) so that a worker booted later replays it after the room; sndFoeTick then sees the
// key as current. A placement switch (placement.js plShow) is another room entry and keeps the full reload.
function sndFoeGroup() {
  if ((typeof GVM !== 'undefined' && GVM.on) || !SND.want || SND.want.cmd !== 'room') return;
  const L = sndFoeList(); if (!L) return;
  SND.mid = {cmd: 'foes', foes: L.list.map(e => e.behaviour | 0), hdr: L.hdr};
  SND.foeKey = L.list.map(e => e.behaviour).join(',') + '/' + L.hdr;
  sndPost(SND.mid);
}
// record 0x1E's looping voice 800F8460(id, frames, actor) on voice 16 / 17; id -1 stops it (gvmworker.js sndFoeVoice)
function sndFoeVoice(a, id) {
  if ((typeof GVM !== 'undefined' && GVM.on) || !SND.ready) return;
  const v = a && (a.v || a), L = sndFoeList(), k = L && v && v.e ? L.list.indexOf(v.e) : -1;
  if (k < 0) return;
  sndPost({cmd: 'foevoice', k, beh: v.e.behaviour | 0, pos: sndFoePos(v, a), p: sndEar(), id: id | 0});
  SND.foeT = performance.now();
}
// every frame for 5 s after an enemy sound: the positional channels follow the actors and the listener (80081D5C)
function sndFoeTick() {
  if ((typeof GVM !== 'undefined' && GVM.on) || !SND.ready) return;
  const L = sndFoeList(), key = L ? L.list.map(e => e.behaviour).join(',') + '/' + L.hdr : '';
  // a foe change inside the room on show resyncs the banks; mid-load (evData swapped, the room gone or another one) it
  // waits for loadCat's own sndSync, else the 'stop' it sent reset the worker's room and every door looked cold (no keep)
  const R = L && sndRoomNow();
  if (SND.want && SND.want.cmd === 'room' && key !== SND.foeKey && R && R.stage + '/' + R.room === SND.key) { SND.foeKey = key; sndSync(); return; }
  if (!L || !SND.foeT || performance.now() - SND.foeT > 5000) return;
  const a = [];
  for (const v of evActors) { const k = v.e ? L.list.indexOf(v.e) : -1; if (k >= 0) a.push([k, v.e.behaviour | 0].concat(sndFoePos(v, null))); }
  if (a.length) sndPost({cmd: 'foepos', p: sndEar(), a});
}
gameEvery(sndFoeTick);
// 'Cue sounds ahead of the latency (not the game)': sndLatencyMs reads it
(() => {
  const c = $('sndCue'); if (!c) return;
  c.checked = gvmOpt('sndCue', true);
  c.onchange = () => { try { localStorage.setItem('sndCue', c.checked ? '1' : '0'); } catch (e) {} };
})();
// 'Licker steps on its feet (not the game)': rec0d.js reads the box in viewer mode; game mode gets it at the start and here
(() => {
  const c = $('lkSteps'); if (!c) return;
  c.checked = gvmOpt('lkSteps', true);
  c.onchange = () => { try { localStorage.setItem('lkSteps', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'lkSteps', on: c.checked}); };
})();
// 'Cleaner vapour with the deflate (not the game)': rec1e.js reads the box in viewer mode; game mode gets it at the start and here
(() => {
  const c = $('cvVapour'); if (!c) return;
  c.checked = gvmOpt('cvVapour', true);
  c.onchange = () => { try { localStorage.setItem('cvVapour', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'cvVapour', on: c.checked}); };
})();
// 'Stage props hit from any side (not the game)': play.js playWedge reads the box in viewer mode; game mode gets it at the start and here
(() => {
  const c = $('propSide'); if (!c) return;
  c.checked = gvmOpt('propSide', true);
  c.onchange = () => { try { localStorage.setItem('propSide', c.checked ? '1' : '0'); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'propSide', on: c.checked}); };
})();
// 'Documents': the reader's pages - jp (the game), eu (the EU disc's English), en (ours from the JP); gvmworker.js
// docHook, BUGS 6; hd = ours with the text drawn by the page in the font itself (gvmmsg.js docHDDraw). Stored as docEN
// (off = jp) + docSrc (eu / en / hd), which the worker's start message carries.
// The HD reader is its own switch (docHD, user 2026-10-21 "add hd reader option"): it applies to English from the JP
// (docSrc 'hd' = 'en' + HD); the select keeps jp / eu / en. An old stored docSrc 'hd' reads as en + HD on.
(() => {
  const c = $('docLang'), h = $('docHD'); if (!c) return;
  let src = 'en'; try { src = localStorage.getItem('docSrc'); if (!['eu', 'hd'].includes(src)) src = 'en'; } catch (e) {}
  c.value = gvmOpt('docEN', true) ? (src === 'hd' ? 'en' : src) : 'jp';
  if (h) h.checked = gvmOpt('docHD', src === 'hd');
  const send = () => {
    const on = c.value !== 'jp', s = c.value === 'jp' ? 'en' : c.value === 'en' && h && h.checked ? 'hd' : c.value;
    try { localStorage.setItem('docEN', on ? '1' : '0'); if (on) localStorage.setItem('docSrc', s); if (h) localStorage.setItem('docHD', h.checked ? '1' : '0'); } catch (e) {}
    if (GVM.worker) GVM.worker.postMessage({type: 'docEN', on, src: s});
  };
  c.onchange = send; if (h) h.onchange = send;
})();
// 'Messages': the game-mode box and subtitles - jp (the game's own glyphs), eu (msg_eu.json), en (ours, msg_en.json);
// read by gvmmsg.js MSG.lang every frame, so nothing goes to the worker.
(() => {
  const c = $('msgLang'); if (!c) return;
  try { const v = localStorage.getItem('msgLang'); c.value = v === 'jp' || v === 'eu' ? v : 'en'; } catch (e) { c.value = 'en'; }
  c.onchange = () => { try { localStorage.setItem('msgLang', c.value); } catch (e) {} if (GVM.worker) GVM.worker.postMessage({type: 'msgLang', lang: c.value}); };
})();

const _loadCatSnd = loadCat;
loadCat = async function (id) { if (await _loadCatSnd(id) === false) return false; sndSync(); };
// a built-in model (viewer.js loadModel): runs after events.js has dropped the room (evData null), so the room's music stops
if (typeof modelLeaveRoom !== 'undefined') modelLeaveRoom.push(() => sndSync());
const _gvmStartSnd = gvmStart;
gvmStart = function (...a) { sndKill(); return _gvmStartSnd(...a); };
const _gvmStopSnd = gvmStopWorker;
gvmStopWorker = function (...a) { const r = _gvmStopSnd(...a); GVM.mixRoom = null; setTimeout(() => { if (!GVM.worker) sndSync(); mixGameSync(); }, 200); return r; };
// game mode on: the window goes (MIX.open is kept for viewer mode) and the original mix plays; off: both come back
let mixWasGame = false;
function mixGameSync() {
  const g = mixGame(); if (g === mixWasGame) return; mixWasGame = g;
  const b = document.getElementById('rbMixer'); if (b) b.style.display = g ? 'none' : '';
  if (g) { if (mixEl) mixEl.classList.add('hide'); clearInterval(mixMeterT); mixMeterT = null; }
  else if (MIX.open) mixToggle(true);
  mixApply();
}
const _gvmFrameSnd = gvmFrame;
// game mode: the mixer follows the game's room. Its own field: GVM.sr is gamevm.js's room key ('8/2'); the mixer once
// wrote {stage, room} there, gvmRoom then saw a new room every frame and reloaded the room model without end (black
// screen while GVM.loading, actors unbound: a pickup's item never showed, 2026-10-02).
gvmFrame = function (m) {
  mixGameSync();
  if (m && m.stage !== undefined && m.stage >= 0 && (!GVM.mixRoom || GVM.mixRoom.stage !== m.stage || GVM.mixRoom.room !== m.room)) { GVM.mixRoom = {stage: m.stage, room: m.room}; mixApply(); mixDraw(); }
  return _gvmFrameSnd(m);
};

// ---- the mixer ----
// A room mix: g / m = each channel's gain and mute; sub = the track / instrument / sample rows, key -> [gain, mute];
// eq = channel -> 5 band gains in dB (80 Hz shelf, 250, 1k, 3.5k, 10 kHz shelf: gvmspu.js spuEqMake); w = channel ->
// stereo width (0 mono, 1 as recorded, 2 wide); dyn = channel -> dynamic range (-100 narrow = compressed 4:1 around
// -18 dBFS, 0 untouched, +100 wide = expanded 1:1.5: gvmspu.js spuDynRun); meq / mw / mdyn = the same on the master.
// Sub-row keys, matched against each voice's key-on tag (gvmworker.js sndChannel):
//   t<seq>.<midi channel>              a music track (SEQ 0 / 1 of the room)
//   i<channel>.<bank>.<program>        an instrument (bank = sound slot 0-6, 7 = the music bank)
//   s<channel>.<bank>.<program>.<tone> one sample of it (in an effects bank, one sound)
// The default mix's sub-rows name banks, not sounds: a room with a different bank in that slot gets them too.
const MIX = (() => {
  let s = null; try { s = JSON.parse(localStorage.getItem('sndMixer') || 'null'); } catch (e) {}
  s = s && s.v === 1 ? s : {v: 1, mode: 'original', def: null, rooms: {}, open: false};
  s.open = false;   // hidden on every start (user, 2026-10-02); only B or the ribbon button opens it
  s.draft = {}; s.solo = new Array(MIX_N).fill(false); s.subSolo = new Set(); s.exp = new Set(); s.banks = null; s.seqs = null; s.bj = ''; s.heard = new Map();
  return s;
})();
function mixSave() { try { localStorage.setItem('sndMixer', JSON.stringify({v: 1, mode: MIX.mode, def: MIX.def, rooms: MIX.rooms, open: MIX.open})); } catch (e) {} }
const mixUnity = () => ({g: new Array(MIX_N).fill(1), m: new Array(MIX_N).fill(false), sub: {}, eq: {}, w: {}, dyn: {}, meq: null, mw: 1, mdyn: 0});
const mixJ = o => JSON.parse(JSON.stringify(o || {}));
const mixClone = x => ({g: x.g.slice(), m: x.m.slice(), sub: mixJ(x.sub), eq: mixJ(x.eq), w: mixJ(x.w), dyn: mixJ(x.dyn),
  meq: x.meq ? x.meq.slice() : null, mw: x.mw === undefined ? 1 : x.mw, mdyn: x.mdyn || 0});
function mixKey() { const r = sndRoomNow(); return r ? r.stage + '/' + r.room : null; }
function mixOf(k) { return (k && MIX.draft[k]) || (k && MIX.rooms[k]) || MIX.def || mixUnity(); }
function mixSource(k) { return k && MIX.draft[k] ? 'unsaved' : k && MIX.rooms[k] ? 'saved for this room' : MIX.def ? 'the default mix' : 'unity (nothing saved)'; }
function mixRule(k) {               // a sub-row key -> [mask, value] on the voice tag
  let m;
  if ((m = /^t(\d)\.(\d+)$/.exec(k))) return [0x030F000F, ((+m[2] << 20) | (+m[1] << 24)) >>> 0];
  if ((m = /^i(\d+)\.(\d+)\.(\d+)$/.exec(k))) return [0xFFFF, +m[1] | (+m[2] << 4) | (+m[3] << 8)];
  if ((m = /^s(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(k))) return [0xFFFFF, +m[1] | (+m[2] << 4) | (+m[3] << 8) | (+m[4] << 16)];
  return null;
}
const mixFlat = a => !a || !a.some(Boolean);
// No mixer in game mode (user, 2026-10-02): the window and B are off there and the game plays its original mix; only the
// ribbon's Music / Sound effects switches apply. The saved mixes and the window come back in viewer mode.
const mixGame = () => typeof GVM !== 'undefined' && !!GVM.on;
// Room music levels (NOT THE GAME; bug list 2026-10-18 item 1): audio/room_gain.json (tools/room_gain.py, from the
// loudness survey) scales Music and Ambience per room, in both modes, toward one loudness with peaks kept low; the
// option 'sndLevel' (on by default) off = the game's own levels. Rooms not in the table stay at 1.
let ROOM_GAIN = null;
fetch('audio/room_gain.json').then(r => r.ok ? r.json() : null).then(j => { if (j) { ROOM_GAIN = j.rooms; mixApply(); } }).catch(() => {});
// and audio/sfx_gain.json (tools/sfx_gain.py): mixer rules that bring the hot effects down, common banks + the room's
let SFX_GAIN = null;
fetch('audio/sfx_gain.json?v=1791964722').then(r => r.ok ? r.json() : null).then(j => { if (j) { SFX_GAIN = j; mixApply(); } }).catch(() => {});
function mixLevelRules(k) { if (!gvmOpt('sndLevel', true) || !SFX_GAIN) return []; return SFX_GAIN.common.concat((k && SFX_GAIN.rooms[k]) || []); }
// Fixed per-room voice gains the user asked for (NOT THE GAME; always on, independent of sndLevel). Rule = [mask, value, gain]
// on the voice tag (ch | bank<<4 | prog<<8 | tone<<16). 12/8 = C/2D2: the TV white-noise loop is the ambience voice
// ch 1, bank 7, prog 0, tone 0 (present in 40/40 samples of the room); user 2026-11-24: "30 percent of its volume".
// 12/8 TV: 0.3, then 15% less (user 2026-11-24): 0.255
const ROOM_FIX = {'12/8': [[0xFFFFF, 0x00071, 0.255]]};
function mixLevel(k) { return (gvmOpt('sndLevel', true) && ROOM_GAIN && k && ROOM_GAIN[k]) || 1; }
function mixGains() {
  const game = mixGame();
  const x = mixOf(mixKey()), cust = MIX.mode === 'custom' && !game, any = !game && MIX.solo.some(Boolean), ch = [];
  for (let c = 0; c < MIX_N; c++) {
    let g = cust ? (x.m[c] ? 0 : x.g[c]) : 1;
    if (any && !MIX.solo[c]) g = 0;
    ch.push(g);
  }
  const mus = gvmGainGet('gvmMus'), sfx = gvmGainGet('gvmSfx');
  const lv = mixLevel(mixKey());
  for (let c = 0; c < MIX_N; c++) ch[c] *= c < 2 ? mus * lv : sfx;
  const rules = mixLevelRules(mixKey()).map(r => r.slice()).concat((ROOM_FIX[mixKey()] || []).map(r => r.slice())), solo = [];
  if (cust) for (const k in x.sub || {}) { const v = x.sub[k], r = mixRule(k), g = v[1] ? 0 : v[0]; if (r && g !== 1) rules.push([r[0], r[1], g]); }
  if (!game) for (const k of MIX.subSolo) { const r = mixRule(k); if (r) solo.push(r); }
  const lim = gvmOpt('sndLevel', true);
  for (const w of [typeof GVM !== 'undefined' && GVM.worker, SND.worker]) if (w) w.postMessage({type: 'xaLevel', on: lim});
  if (!cust) return {ch, rules, solo, eq: null, meq: null, w: null, mw: 1, dyn: null, mdyn: 0, lim};
  return {ch, rules, solo, lim,
    eq: MIX_CH.map((_, c) => (x.eq && !mixFlat(x.eq[c]) && x.eq[c]) || null), meq: mixFlat(x.meq) ? null : x.meq,
    w: MIX_CH.map((_, c) => x.w && x.w[c] !== undefined ? x.w[c] : 1), mw: x.mw === undefined ? 1 : x.mw,
    dyn: MIX_CH.map((_, c) => (x.dyn && x.dyn[c]) || 0), mdyn: x.mdyn || 0};
}
function mixApply() {
  const mus = gvmGainGet('gvmMus'), sfx = gvmGainGet('gvmSfx');
  for (const [id, on] of [['rbMus', mus], ['rbSfx', sfx]]) { const b = document.getElementById(id); if (b) b.classList.toggle('off', !on); }
  const A = GVM.au; if (A && A.node) A.node.port.postMessage({gain: mixGains()});
}
gvmGain = mixApply;                 // the ribbon's music / effects buttons go through the mixer

// Music / effects volume and stereo / mono (NOT THE GAME, F10 SOUND, user mockup 2026-11-24). The ribbon buttons stay
// on / off (gvmMus / gvmSfx = '0' off); the volume (gvmMusVol / gvmSfxVol, 0-100, default 100) scales on top, on the
// same mixer channels. Mono: the output goes through a one-channel node (speaker downmix, both speakers the same).
function sndVolGet(k) { try { const v = localStorage.getItem(k); return v === null ? 100 : Math.max(0, Math.min(100, +v || 0)); } catch (e) { return 100; } }
function sndOnGet(k) { try { return localStorage.getItem(k) === '0' ? 0 : 1; } catch (e) { return 1; } }
gvmGainGet = k => sndOnGet(k) * sndVolGet(k + 'Vol') / 100;
function sndMonoGet() { try { return localStorage.getItem('sndMono') === '1'; } catch (e) { return false; } }
function sndRoute() {
  const A = typeof GVM !== 'undefined' && GVM.au; if (!A || !A.node || !A.ctx) return;
  const mono = sndMonoGet(); if (A.monoOn === mono) return;
  if (!A.mono) { A.mono = A.ctx.createGain(); A.mono.channelCount = 1; A.mono.channelCountMode = 'explicit'; A.mono.channelInterpretation = 'speakers'; A.mono.connect(A.ctx.destination); }
  try { A.node.disconnect(); } catch (e) {}
  A.node.connect(mono ? A.mono : A.ctx.destination); A.monoOn = mono;
}
{ const mixApply0 = mixApply; mixApply = function () { sndRoute(); mixApply0(); }; gvmGain = mixApply; }
(function () {
  for (const [id, k] of [['rbMus', 'gvmMus'], ['rbSfx', 'gvmSfx']]) {   // the ribbon toggles on / off only (the volume stays)
    const b = document.getElementById(id); if (b) b.onclick = () => { try { localStorage.setItem(k, sndOnGet(k) ? '0' : '1'); } catch (e) {} gvmGain(); };
  }
  const box = document.createElement('div'); box.style.display = 'none';   // hidden controls: the F10 menu rows (settings.js) drive them
  box.innerHTML = '<label title="Volume of the music and the room ambience (what the game\'s BGM level scales). The ribbon\'s music button still mutes it."><input type="range" id="sndMusVol" min="0" max="100" step="5" value="100"></label>' +
    '<label title="Volume of the sound effects and speech (everything but music and ambience). The ribbon\'s effects button still mutes it."><input type="range" id="sndSfxVol" min="0" max="100" step="5" value="100"></label>' +
    '<label title="Stereo: as the game. Mono: both speakers play the same sound (for one speaker or one ear)."><select id="sndMono"><option value="0">Stereo</option><option value="1">Mono</option></select></label>';
  document.body.appendChild(box);
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} gvmGain(); };
  const mv = document.getElementById('sndMusVol'), sv = document.getElementById('sndSfxVol'), mo = document.getElementById('sndMono');
  mv.value = sndVolGet('gvmMusVol'); sv.value = sndVolGet('gvmSfxVol'); mo.value = sndMonoGet() ? '1' : '0';
  mv.oninput = () => set('gvmMusVol', mv.value); sv.oninput = () => set('gvmSfxVol', sv.value); mo.onchange = () => set('sndMono', mo.value);
  gvmGain();
})();

// What the banks hold and the room's sequences (gvmworker.js sndBanks / sndSeqs), asked while the panel is open.
function mixAskBanks() {
  const w = (typeof GVM !== 'undefined' && GVM.worker) || (SND.ready && SND.worker);
  if (w) w.postMessage({type: 'snd', cmd: 'banks'});
}
function mixBanks(m) {
  const j = JSON.stringify([m.banks, m.seqs]); if (j === MIX.bj) return;
  MIX.bj = j; MIX.banks = m.banks; MIX.seqs = m.seqs; mixSubBuild();
}
const MIX_CH_BANKS = {0: [7], 2: [6], 3: [3, 4, 5], 4: [1], 5: [2], 6: [0]};   // channels 1 and 8 list what was heard
const MIX_EQ_F = ['80', '250', '1k', '3.5k', '10k'];
const NOTE = n => ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][n % 12] + (Math.floor(n / 12) - 1);

let mixEl = null, mixRows = [], mixMeterT = null, mixSubs = [], mixEqs = [], mixShapes = [], mixBankT = 0;
function mixEdit(f) {               // change the current room's mix: a draft until saved
  const k = mixKey() || '-';
  if (!MIX.draft[k]) MIX.draft[k] = mixClone(mixOf(k));
  const x = MIX.draft[k]; x.sub = x.sub || {}; x.eq = x.eq || {}; x.w = x.w || {}; x.dyn = x.dyn || {};
  f(x);
  if (MIX.mode !== 'custom') { MIX.mode = 'custom'; mixSave(); }
  mixApply(); mixDraw();
}
function mixSubEdit(key, f) { mixEdit(x => { const v = x.sub[key] || [1, false]; f(v); if (v[0] === 1 && !v[1]) delete x.sub[key]; else x.sub[key] = v; }); }
function mixEqEdit(c, b, db) {
  mixEdit(x => { const a = ((c === 'm' ? x.meq : x.eq[c]) || [0, 0, 0, 0, 0]).slice(); a[b] = db;
    const v = mixFlat(a) ? null : a; if (c === 'm') x.meq = v; else if (v) x.eq[c] = v; else delete x.eq[c]; });
}
function mixShapeEdit(c, what, val) {   // what: 'w' (stereo width) or 'dyn' (dynamic range)
  mixEdit(x => {
    if (c === 'm') { if (what === 'w') x.mw = val; else x.mdyn = val; return; }
    const o = x[what], unity = what === 'w' ? 1 : 0;
    if (val === unity) delete o[c]; else o[c] = val;
  });
}
function mixBuild() {
  const st = document.createElement('style');
  st.textContent = `#mixer{position:fixed;right:10px;top:46px;width:348px;max-height:calc(100vh - 60px);overflow-y:auto;z-index:40;background:#1d2127ee;
    border:1px solid #3a4049;border-radius:6px;color:#d6dde6;font:12px system-ui,sans-serif;padding:8px 10px;box-shadow:0 4px 18px #0008;user-select:none}
  #mixer.hide{display:none}
  #mixer .hd{display:flex;align-items:center;gap:6px;margin-bottom:6px}
  #mixer .hd b{flex:1;font-size:13px}
  #mixer button{background:#2a2f37;border:1px solid #3a4049;color:#d6dde6;border-radius:4px;padding:2px 7px;font:inherit;cursor:pointer}
  #mixer button:hover{background:#343a44}
  #mixer button.on{background:#3f6fbe;border-color:#6b9ae6;color:#fff}
  #mixer button.mute.on{background:#a0443f;border-color:#d0706a}
  #mixer button.solo.on{background:#a08a2f;border-color:#d8c060;color:#111}
  #mixer .row{display:grid;grid-template-columns:12px 8px 1fr 110px 38px 22px 22px;align-items:center;gap:5px;margin:2px 0}
  #mixer .row button{padding:1px 0;font-size:11px}
  #mixer .car{cursor:pointer;opacity:.75;text-align:center}
  #mixer .car:empty{cursor:default}
  #mixer .nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #mixer .sub{margin:0 0 6px 14px;padding-left:6px;border-left:1px solid #3a4049}
  #mixer .sub .row{font-size:11px}
  #mixer .sub .hdr{opacity:.6;margin:5px 0 1px;font-size:11px}
  #mixer .dot{width:7px;height:7px;border-radius:50%;background:#39404a}
  #mixer .dot.live{background:#5fd07a}
  #mixer input[type=range]{width:100%;accent-color:#6b9ae6}
  #mixer .dis input{opacity:.45}
  #mixer .v{text-align:right;font-variant-numeric:tabular-nums}
  #mixer .eq{display:flex;align-items:flex-end;gap:6px;margin:3px 0 4px}
  #mixer .eq label{display:flex;flex-direction:column;align-items:center;font-size:10px;opacity:.85}
  #mixer .eq input{writing-mode:vertical-lr;direction:rtl;height:58px;width:18px}
  #mixer .eq .db{font-size:10px;font-variant-numeric:tabular-nums;min-width:26px;text-align:center}
  #mixer .shape{display:grid;grid-template-columns:52px 34px 1fr 34px 44px;align-items:center;gap:4px;margin:1px 0;font-size:11px}
  #mixer .shape .lo,#mixer .shape .hi{opacity:.6;font-size:10px}
  #mixer .shape .hi{text-align:left}
  #mixer .bar{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
  #mixer .note{opacity:.65;margin-top:5px;line-height:1.35}`;
  document.head.appendChild(st);
  mixEl = document.createElement('div'); mixEl.id = 'mixer'; mixEl.className = MIX.open ? '' : 'hide';
  mixEl.innerHTML = `<div class="hd"><b id="mixTitle">Mixer</b><button id="mixOrig" title="the console's own mix: every gain 1, no EQ, width or dynamics">Original</button>
    <button id="mixCust" title="this room's saved mix, else the default mix">Custom</button><button id="mixClose" title="close (B)">&times;</button></div>
    <div id="mixRows"></div>
    <div class="row" id="mixMasterRow" title="EQ, stereo width and dynamic range on the whole output"><span class="car"></span><span></span><span class="nm">Master</span></div>
    <div class="sub" id="mixMaster"></div>
    <div class="bar" id="mixTrack"></div>
    <div class="bar"><button id="mixSaveRoom" title="keep this mix for this room">Save room</button><button id="mixRevert" title="drop unsaved changes">Revert</button>
    <button id="mixClearRoom" title="forget this room's mix: it plays the default mix">Clear room</button><button id="mixSaveDef" title="the mix for rooms with none of their own">Save as default</button></div>
    <div class="bar"><button id="mixExport" title="all saved mixes to a JSON file">Export</button><button id="mixImport" title="load mixes from a JSON file (merged; a room in the file replaces the one here)">Import</button>
    <input type="file" id="mixFile" accept=".json,application/json" style="display:none"></div>
    <div class="note" id="mixNote"></div>`;
  document.body.appendChild(mixEl);
  const rows = mixEl.querySelector('#mixRows');
  mixRows = MIX_CH.map(([name, tip], c) => {
    const r = document.createElement('div'); r.className = 'row'; r.title = tip;
    r.innerHTML = `<span class="car" title="EQ, width, dynamics, tracks, instruments, samples">&#9656;</span><span class="dot"></span><span class="nm">${name}</span><input type="range" min="0" max="200" step="1"><span class="v"></span><button class="mute" title="mute">M</button><button class="solo" title="solo (listening only, not saved)">S</button>`;
    const [car, dot, , sl, v, mu, so] = r.children;
    const sub = document.createElement('div'); sub.className = 'sub'; sub.style.display = 'none';
    car.onclick = () => { const k = 'c' + c; if (MIX.exp.has(k)) MIX.exp.delete(k); else MIX.exp.add(k); mixSubBuild(); mixAskBanks(); };
    sl.oninput = () => mixEdit(x => { x.g[c] = sl.value / 100; });
    sl.ondblclick = () => mixEdit(x => { x.g[c] = 1; });
    mu.onclick = () => mixEdit(x => { x.m[c] = !x.m[c]; });
    so.onclick = () => { MIX.solo[c] = !MIX.solo[c]; mixApply(); mixDraw(); };
    rows.appendChild(r); rows.appendChild(sub);
    return {r, car, dot, sl, v, mu, so, sub};
  });
  const $m = id => mixEl.querySelector('#' + id);
  $m('mixMasterRow').firstChild.onclick = () => { if (MIX.exp.has('m')) MIX.exp.delete('m'); else MIX.exp.add('m'); mixSubBuild(); };
  $m('mixClose').onclick = () => mixToggle(false);
  $m('mixOrig').onclick = () => { MIX.mode = 'original'; mixSave(); mixApply(); mixDraw(); };
  $m('mixCust').onclick = () => { MIX.mode = 'custom'; mixSave(); mixApply(); mixDraw(); };
  $m('mixSaveRoom').onclick = () => { const k = mixKey(); if (!k) return; MIX.rooms[k] = mixClone(mixOf(k)); delete MIX.draft[k]; mixSave(); mixDraw(); };
  $m('mixRevert').onclick = () => { const k = mixKey() || '-'; delete MIX.draft[k]; mixApply(); mixDraw(); };
  $m('mixClearRoom').onclick = () => { const k = mixKey(); if (!k) return; delete MIX.rooms[k]; delete MIX.draft[k]; mixSave(); mixApply(); mixDraw(); };
  $m('mixSaveDef').onclick = () => { const k = mixKey() || '-'; MIX.def = mixClone(mixOf(k)); if (k === '-') delete MIX.draft[k]; mixSave(); mixDraw(); };
  $m('mixExport').onclick = () => {
    const b = new Blob([JSON.stringify({game: 'RE Survivor', channels: MIX_CH.map(c => c[0]), eqBandsHz: [80, 250, 1000, 3500, 10000],
      subKeys: 't<seq>.<midi ch> = music track; i<channel>.<bank>.<program> = instrument; s<channel>.<bank>.<program>.<tone> = sample (value [gain, mute])',
      width: '0 mono, 1 as recorded, 2 wide', dynamics: '-100 narrow (4:1) .. 0 off .. +100 wide (1:1.5)',
      def: MIX.def, rooms: MIX.rooms}, null, 1)], {type: 'application/json'});
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'resurvivor_mixes.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  $m('mixImport').onclick = () => $m('mixFile').click();
  $m('mixFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const j = JSON.parse(await f.text()), ok = x => x && Array.isArray(x.g) && Array.isArray(x.m) && x.g.length === MIX_N;
      let n = 0;
      if (ok(j.def)) MIX.def = mixClone(j.def);
      for (const k in j.rooms || {}) if (ok(j.rooms[k])) { MIX.rooms[k] = mixClone(j.rooms[k]); n++; }
      mixSave(); mixApply(); mixSubBuild(); mixNote(`imported ${n} room mix${n === 1 ? '' : 'es'}` + (ok(j.def) ? ' and the default' : ''));
    } catch (err) { mixNote('import failed: ' + err.message); }
  };
}
function mixSubRow(el, key, label, tip, kids) {   // one track / instrument / sample row; kids = a function filling its own children
  const r = document.createElement('div'); r.className = 'row'; r.title = tip;
  r.innerHTML = `<span class="car"></span><span class="dot"></span><span class="nm"></span><input type="range" min="0" max="200" step="1"><span class="v"></span><button class="mute" title="mute">M</button><button class="solo" title="solo (listening only, not saved)">S</button>`;
  const [car, dot, nm, sl, v, mu, so] = r.children; nm.textContent = label;
  sl.oninput = () => mixSubEdit(key, a => { a[0] = sl.value / 100; });
  sl.ondblclick = () => mixSubEdit(key, a => { a[0] = 1; });
  mu.onclick = () => mixSubEdit(key, a => { a[1] = !a[1]; });
  so.onclick = () => { if (MIX.subSolo.has(key)) MIX.subSolo.delete(key); else MIX.subSolo.add(key); mixApply(); mixDraw(); };
  el.appendChild(r);
  mixSubs.push({key, rule: mixRule(key), r, dot, sl, v, mu, so});
  if (kids) {
    const ek = 'x' + key, open = MIX.exp.has(ek); car.innerHTML = open ? '&#9662;' : '&#9656;';
    car.onclick = () => { if (MIX.exp.has(ek)) MIX.exp.delete(ek); else MIX.exp.add(ek); mixSubBuild(); };
    if (open) { const s = document.createElement('div'); s.className = 'sub'; el.appendChild(s); kids(s); }
  }
}
function mixEqBlock(el, c) {
  const d = document.createElement('div'); d.className = 'eq';
  d.innerHTML = `<span class="db" title="equalizer, dB per band (double-click a band: 0)">EQ</span>` + MIX_EQ_F.map(f => `<label><span class="db"></span><input type="range" min="-12" max="12" step="0.5">${f}</label>`).join('') +
    `<button title="all bands to 0 dB">flat</button>`;
  const ins = [...d.querySelectorAll('input')], dbs = [...d.querySelectorAll('label .db')];
  ins.forEach((inp, b) => { inp.oninput = () => mixEqEdit(c, b, +inp.value); inp.ondblclick = () => mixEqEdit(c, b, 0); });
  d.querySelector('button').onclick = () => mixEdit(x => { if (c === 'm') x.meq = null; else delete x.eq[c]; });
  el.appendChild(d); mixEqs.push({c, ins, dbs, d});
}
function mixShapeBlock(el, c) {        // stereo width and dynamic range
  for (const [what, name, lo, hi, min, max, tip] of [
    ['w', 'Width', 'mono', 'wide', 0, 200, 'stereo width: 0% mono, 100% as recorded, 200% wide (double-click: 100%)'],
    ['dyn', 'Dynamics', 'narrow', 'wide', -100, 100, 'dynamic range: narrow = compressed (to 4:1 around -18 dBFS), wide = expanded (to 1:1.5), 0 = untouched (double-click: 0)']]) {
    const d = document.createElement('div'); d.className = 'shape'; d.title = tip;
    d.innerHTML = `<span>${name}</span><span class="lo">${lo}</span><input type="range" min="${min}" max="${max}" step="1"><span class="hi">${hi}</span><span class="v"></span>`;
    const inp = d.querySelector('input'), v = d.querySelector('.v');
    const val = () => what === 'w' ? +inp.value / 100 : +inp.value;
    inp.oninput = () => mixShapeEdit(c, what, val());
    inp.ondblclick = () => mixShapeEdit(c, what, what === 'w' ? 1 : 0);
    el.appendChild(d); mixShapes.push({c, what, inp, v, d});
  }
}
function mixHdr(el, t) { const h = document.createElement('div'); h.className = 'hdr'; h.textContent = t; el.appendChild(h); }
function mixBankRows(el, c, b, progs) {        // one bank's instruments; a one-program effects bank lists its sounds
  const tones = (p, ts, s) => ts.forEach(([lo, hi], t) => mixSubRow(s, `s${c}.${b}.${p}.${t}`, c === 0 || lo !== 0 || hi < 120 ? `tone ${t}  ${NOTE(lo)}-${NOTE(hi)}` : `sound ${t}`, `bank ${b}, program ${p}, tone ${t}`));
  if (c !== 0 && progs.length === 1) { tones(progs[0][0], progs[0][1], el); return; }
  for (const [p, ts] of progs) mixSubRow(el, `i${c}.${b}.${p}`, `prog ${p} \u00b7 ${ts.length} tone${ts.length === 1 ? '' : 's'}`, `bank ${b}, program ${p}: all its tones`, ts.length > 1 ? s => tones(p, ts, s) : null);
}
function mixFill(el, c) {
  mixEqBlock(el, c); mixShapeBlock(el, c);
  if (c === 7) { mixHdr(el, 'the CD input has no tracks or banks'); return; }
  if (c === 0) {
    const I = SND.info, n = I && I.seqs === 2 ? 2 : 1;
    (MIX.seqs || []).slice(0, n).forEach((q, s) => {
      mixHdr(el, n === 2 ? `Tracks, SEQ ${s + 1}` : 'Tracks');
      for (const e of q.ch) mixSubRow(el, `t${s}.${e.ch}`, `ch ${e.ch} \u00b7 prog ${e.progs.join('/')}`, `SEQ ${s + 1}, MIDI channel ${e.ch}: every note it plays (${e.notes} notes, program ${e.progs.join(' / ')})`);
    });
    if (!MIX.seqs) mixHdr(el, 'Tracks: loading...');
  }
  const banks = MIX.banks || [], ids = MIX_CH_BANKS[c];
  const heard = MIX.heard.get(mixKey()) || new Set();
  if (!ids) {                       // ambience / other: what has sounded in this room
    const by = new Map();
    for (const t of heard) if ((t & 15) === c) { const b = (t >> 4) & 15, p = (t >> 8) & 255, tn = (t >> 16) & 15;
      if (!by.has(b)) by.set(b, new Map()); const m = by.get(b); if (!m.has(p)) m.set(p, new Set()); m.get(p).add(tn); }
    if (!by.size) { mixHdr(el, 'nothing heard yet in this room'); return; }
    for (const [b, m] of by) { mixHdr(el, `bank ${b} (heard)`); for (const [p, ts] of m) for (const t of [...ts].sort((a, z) => a - z)) mixSubRow(el, `s${c}.${b}.${p}.${t}`, `prog ${p} tone ${t}`, `bank ${b}, program ${p}, tone ${t}`); }
    return;
  }
  let any = false;
  for (const b of ids) {
    const B = banks.find(x => x.bank === b); if (!B) continue; any = true;
    mixHdr(el, b === 7 ? 'Instruments (music bank)' : `Bank slot ${b}`);
    mixBankRows(el, c, b, B.progs);
  }
  if (!any) mixHdr(el, MIX.banks ? 'no bank loaded for this channel' : 'loading banks...');
}
function mixSubBuild() {
  if (!mixEl) return;
  mixSubs = []; mixEqs = []; mixShapes = [];
  mixRows.forEach((R, c) => {
    const open = MIX.exp.has('c' + c); R.car.innerHTML = open ? '&#9662;' : '&#9656;';
    R.sub.innerHTML = ''; R.sub.style.display = open ? '' : 'none'; if (open) mixFill(R.sub, c);
  });
  const ms = mixEl.querySelector('#mixMaster'), mo = MIX.exp.has('m');
  mixEl.querySelector('#mixMasterRow').firstChild.innerHTML = mo ? '&#9662;' : '&#9656;';
  ms.innerHTML = ''; ms.style.display = mo ? '' : 'none'; if (mo) { mixEqBlock(ms, 'm'); mixShapeBlock(ms, 'm'); }
  mixDraw();
}
let mixNoteMsg = '', mixNoteT = 0;
function mixNote(s) { mixNoteMsg = s; mixNoteT = performance.now(); mixDraw(); }
function mixDraw() {
  if (!mixEl || mixEl.classList.contains('hide')) return;
  const k = mixKey(), x = mixOf(k), cust = MIX.mode === 'custom', q = id => mixEl.querySelector('#' + id);
  const I = SND.info && k && SND.info.stage + '/' + SND.info.room === k ? SND.info : null;
  q('mixTitle').textContent = 'Mixer' + (k ? ' \u00b7 room ' + k : ' \u00b7 no room');
  q('mixOrig').classList.toggle('on', !cust); q('mixCust').classList.toggle('on', cust);
  mixRows.forEach((R, c) => {
    if (document.activeElement !== R.sl) R.sl.value = Math.round(x.g[c] * 100);
    R.v.textContent = Math.round(x.g[c] * 100) + '%';
    R.mu.classList.toggle('on', !!x.m[c]); R.so.classList.toggle('on', MIX.solo[c]);
    R.r.classList.toggle('dis', !cust); R.sub.classList.toggle('dis', !cust);
  });
  for (const S of mixSubs) {
    const a = (x.sub || {})[S.key] || [1, false];
    if (document.activeElement !== S.sl) S.sl.value = Math.round(a[0] * 100);
    S.v.textContent = Math.round(a[0] * 100) + '%';
    S.mu.classList.toggle('on', !!a[1]); S.so.classList.toggle('on', MIX.subSolo.has(S.key));
  }
  for (const E of mixEqs) {
    const a = (E.c === 'm' ? x.meq : (x.eq || {})[E.c]) || [0, 0, 0, 0, 0];
    E.ins.forEach((inp, b) => { if (document.activeElement !== inp) inp.value = a[b]; E.dbs[b].textContent = (a[b] > 0 ? '+' : '') + a[b]; });
  }
  for (const H of mixShapes) {
    const val = H.c === 'm' ? (H.what === 'w' ? (x.mw === undefined ? 1 : x.mw) : x.mdyn || 0)
      : (H.what === 'w' ? ((x.w || {})[H.c] === undefined ? 1 : x.w[H.c]) : (x.dyn || {})[H.c] || 0);
    if (document.activeElement !== H.inp) H.inp.value = H.what === 'w' ? Math.round(val * 100) : val;
    H.v.textContent = H.what === 'w' ? Math.round(val * 100) + '%' : val === 0 ? 'off' : (val > 0 ? '+' : '') + val;
  }
  q('mixMaster').classList.toggle('dis', !cust);
  const tr = q('mixTrack'); tr.innerHTML = '';
  if (I && I.seqs === 2 && !GVM.on) {
    const l = document.createElement('span'); l.textContent = 'Track:'; l.style.alignSelf = 'center'; tr.appendChild(l);
    for (const n of [-1, 0, 1]) {
      const b = document.createElement('button'); b.textContent = n < 0 ? 'GAME' : 'SEQ ' + (n + 1); b.classList.toggle('on', SND.seq === n);
      b.title = n < 0 ? 'what the game starts on entering this room (models/music.json, measured in the VM); events add to it (the Licker crash-in starts SEQ 1)'
        : n ? 'only the second sequence of this track' : 'only the first sequence of this track';
      b.onclick = () => { SND.seq = n; sndSync(); }; tr.appendChild(b);
    }
  }
  const saved = Object.keys(MIX.rooms).sort((a, b) => a.localeCompare(b, undefined, {numeric: true}));
  const src = cust ? 'playing ' + mixSource(k) : 'playing the original mix';
  const mus = GVM.on ? 'game mode' : SND.dead ? 'no sound (serve.py not running?)' : !k ? 'no room loaded' : I ? (I.music < 0 ? 'this room has no music' : 'music track ' + I.music + (I.seqs === 2 ? (I.seq < 0 ? ', as the game: ' + ((I.play || []).map(s => 'SEQ ' + (s + 1)).join(' + ') || 'silent') : ', SEQ ' + (I.seq + 1)) : '')) : 'loading sound...';
  const solos = MIX.subSolo.size ? ` \u00b7 ${MIX.subSolo.size} row${MIX.subSolo.size === 1 ? '' : 's'} soloed` : '';
  q('mixNote').textContent = (performance.now() - mixNoteT < 6000 && mixNoteMsg ? mixNoteMsg + ' \u00b7 ' : '') + src + ' \u00b7 ' + mus + solos +
    (saved.length ? ' \u00b7 saved rooms: ' + saved.join(', ') : '');
}
function mixMeters() {               // what sounds right now (the mirror's voices), while the panel is open
  const A = GVM.au; if (!A || !A.node || !mixEl || mixEl.classList.contains('hide')) return;
  A.node.port.postMessage('stat');
  const st = A.stat, ch = st && st.ch, tags = (st && st.tags) || [];
  if (ch) mixRows.forEach((R, c) => R.dot.classList.toggle('live', ch[c] > 0));
  const k = mixKey(); if (!MIX.heard.has(k)) MIX.heard.set(k, new Set());
  const H = MIX.heard.get(k); let fresh = false;
  for (const t of tags) if (!H.has(t)) { H.add(t); const c = t & 15; if ((c === 1 || c === 8) && MIX.exp.has('c' + c)) fresh = true; }
  for (const S of mixSubs) S.dot.classList.toggle('live', !!S.rule && tags.some(t => ((t & S.rule[0]) >>> 0) === S.rule[1]));
  if (fresh) mixSubBuild();
  if (performance.now() - mixBankT > 1500) { mixBankT = performance.now(); mixAskBanks(); }
}
function mixToggle(on) {
  if (mixGame()) return;
  if (!mixEl) mixBuild();
  MIX.open = on === undefined ? mixEl.classList.contains('hide') : on;
  mixEl.classList.toggle('hide', !MIX.open); mixSave();
  const b = document.getElementById('rbMixer'); if (b) b.classList.toggle('on', MIX.open);
  clearInterval(mixMeterT); mixMeterT = MIX.open ? setInterval(mixMeters, 200) : null;
  if (MIX.open) { mixSubBuild(); mixAskBanks(); }
  mixDraw();
}
(function () {
  const b = document.getElementById('rbMixer'); if (b) b.onclick = () => mixToggle();
  addEventListener('keydown', e => {
    if (e.code !== 'KeyB' || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
    const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
    mixToggle();                                   // nothing in game mode (mixToggle)
  });
  if (MIX.open) mixToggle(true);
  mixApply();
})();
