// Interaction points (interactions.py -> models/<id>.events.json): ROOMENV zones and STAGPROG door transitions.
// Clicking a door marker runs the game's transition: fade out (16 frames), the DOORANM animation for the record's
// type with the door script's sound cues (TEST.BIN FUN_80090388), then the destination room with the player placed
// by 0x80091080 (1600 units in front of the arrival point, facing away from it).
const ZONE_COL = {0: 0x888888, 1: 0x44aaff, 2: 0xffaa00, 3: 0xff5500, 4: 0x33dd66};
const ZONE_NAME = {0: 'drop slot (empty)', 1: 'drop slot', 2: 'proximity trigger', 3: 'proximity trigger', 4: 'arrival point'};
let evGroup = null, evData = null, evPick = [], evSeq = null;

// Every marker the viewer draws over a room - labels, door posts, speech bubbles, facing arrows,
// entry-point figures, the invisible pick discs - goes into one sub-group so a single button can
// take the whole annotation layer off and leave the room and its actors alone. The actors' own
// meshes stay in evGroup; only what the viewer added to explain them lives here.
// off by default, remembered (user 2026-11-02: "hide all level data by default"): the ribbon's rbClean button
let evAnno = null, evAnnoOn = (() => { try { return localStorage.getItem('evAnno') === '1'; } catch (e) { return false; } })();
function evAdd(o) { (evAnno || evGroup).add(o); return o; }
function evAnnoShow(on) { evAnnoOn = !!on; try { localStorage.setItem('evAnno', evAnnoOn ? '1' : '0'); } catch (e) {} if (evAnno) evAnno.visible = evAnnoOn;
                          for (const a of evActors) if (a.lb) a.lb.visible = evAnnoOn && a.o.visible; }

// A room change ends a running script scene (NOT the game: the game cannot change rooms during one; the viewer's room list
// can): evCutscene sees .abort on its next frame and stops without giving the old camera back, and the slot is freed at
// once so the new room's arrival scene can start.
function evClear() { if (evSeq && evSeq.c) { evSeq.abort = true; evSeq = null; } if (evGroup) { root.remove(evGroup); evGroup = null; } if (evCutG) { root.remove(evCutG); evCutG = null; } if (typeof evProps !== "undefined" && evProps && evProps.parent) evProps.parent.remove(evProps); evPick = []; evItems = []; evData = null; navSetRoom(null);
                     clearInterval(evSayTimer); evSayTimer = null; if ($('evsay')) $('evsay').style.display = 'none'; }

function evLabel(text, col) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 48;
  const g = c.getContext('2d'); g.font = '22px monospace'; g.fillStyle = '#0007'; g.fillRect(0, 0, 512, 48);
  g.fillStyle = '#' + col.toString(16).padStart(6, '0'); g.fillText(text, 6, 32);
  const s = new THREE.Sprite(psxNoDither(new THREE.SpriteMaterial({map: new THREE.CanvasTexture(c), depthTest: false,
                                                       transparent: true, opacity: 0.8})));
  s.scale.set(900, -84, 1); s.renderOrder = 10; return s;              // small, readable up close
}

// A cut room (cut_rooms.py: CUT_<stage hex>_<room>, an empty model) has no background on the disc, only its ROOMENV
// record. Its collision lines are drawn as red fences so the room has a shape, with its own events (zones) as in any
// room. The lines are 2D (x1 z1 x2 z2, the floor at y 0); the fences stand 3000 high, the usual room height here (the
// rooms whose sector the cut ones share all span y -3000..0): a drawing height, not data. Outside evGroup, so hiding
// the events leaves the shape; viewer.js modelBox frames it.
let evCutG = null;
function evCutDraw(d) {
  if (!/^CUT_/.test(d.id || '')) return;
  const H = 3000, pos = [], edge = [];
  for (const rm of d.rooms) for (const [x1, z1, x2, z2] of rm.walls || []) {
    pos.push(x1, 0, z1, x2, 0, z2, x2, -H, z2, x1, 0, z1, x2, -H, z2, x1, -H, z1);
    edge.push(x1, 0, z1, x2, 0, z2, x1, -H, z1, x2, -H, z2, x1, 0, z1, x1, -H, z1, x2, 0, z2, x2, -H, z2);
  }
  if (!pos.length) return;
  evCutG = new THREE.Group(); evCutG.name = 'cutWalls';
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  evCutG.add(new THREE.Mesh(g, psxNoDither(new THREE.MeshBasicMaterial({color: CUT_COL, transparent: true, opacity: 0.16,
                                                                          side: THREE.DoubleSide, depthWrite: false}))));
  const e = new THREE.BufferGeometry(); e.setAttribute('position', new THREE.Float32BufferAttribute(edge, 3));
  evCutG.add(new THREE.LineSegments(e, new THREE.LineBasicMaterial({color: CUT_COL})));
  const rm = d.rooms[0];
  g.computeBoundingBox();
  const bb = g.boundingBox, lb = evLabel(`CUT ROOM ${rm.stage}/${rm.room}: no background on the disc`, 0xff6060);
  lb.position.set((bb.min.x + bb.max.x) / 2, -H - 300, (bb.min.z + bb.max.z) / 2);
  lb.scale.multiplyScalar(Math.max(1, Math.min(bb.max.x - bb.min.x, bb.max.z - bb.min.z) / 4000));
  evCutG.add(lb);
  root.add(evCutG);
}

// a small translucent box instead of a pillar: it marks the point without hiding the room
function evBox(x, y, z, size, col, op) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(size, size, size),
    new THREE.MeshBasicMaterial({color: col, transparent: true, opacity: op === undefined ? 0.3 : op,
                                 depthWrite: false, depthTest: false}));
  m.position.set(x, y, z); m.renderOrder = 9;
  const e = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry),
    new THREE.LineBasicMaterial({color: col, transparent: true, opacity: 0.7, depthTest: false}));
  e.renderOrder = 10; m.add(e);
  return m;
}

// An arrival point is where the player is put down when a door delivers them, so it gets a
// person pictogram rather than another box - the same rounded-badge sprite as the speech bubble
// above, so the whole marker layer reads as one set of icons.
function evPerson(x, y, z, col) {
  const S = 128, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'), hex = '#' + col.toString(16).padStart(6, '0');
  const L = 14, R = S - 14, T = 14, B = S - 14, r = 20;
  g.beginPath();                                                     // the badge
  g.moveTo(L + r, T);
  g.lineTo(R - r, T); g.quadraticCurveTo(R, T, R, T + r);
  g.lineTo(R, B - r); g.quadraticCurveTo(R, B, R - r, B);
  g.lineTo(L + r, B); g.quadraticCurveTo(L, B, L, B - r);
  g.lineTo(L, T + r); g.quadraticCurveTo(L, T, L + r, T);
  g.closePath();
  g.fillStyle = '#101010e6'; g.fill();
  g.strokeStyle = hex; g.lineWidth = 6; g.lineJoin = 'round'; g.stroke();
  g.fillStyle = hex;                                                 // head and shoulders
  g.beginPath(); g.arc(S / 2, 48, 15, 0, 7); g.fill();
  g.beginPath(); g.arc(S / 2, 104, 27, Math.PI, 0); g.fill();
  const sp = new THREE.Sprite(psxNoDither(new THREE.SpriteMaterial({map: new THREE.CanvasTexture(c), depthTest: false,
                                                        transparent: true, opacity: 0.95})));
  sp.scale.set(420, -420, 1);               // -Y: root is mirrored, the same trick evLabel uses
  sp.position.set(x, y, z); sp.renderOrder = 10;
  return sp;
}

// navigator-style facing arrow, flat on the floor under the thing's centre (game yaw: forward = (sin, cos)).
// Off at the user's request (2026-10-02: viewer mode should look like the game); EV_ARROWS = true brings them back.
const EV_ARROWS = false;
function evArrow(x, y, z, yaw, col, len) {
  if (!EV_ARROWS) return new THREE.Group();
  const L = len || 300, w = L * 0.42;
  const sh = new THREE.Shape();
  sh.moveTo(0, L); sh.lineTo(-w, -L * 0.45); sh.lineTo(0, -L * 0.15); sh.lineTo(w, -L * 0.45); sh.closePath();
  const m = new THREE.Mesh(new THREE.ShapeGeometry(sh),
    new THREE.MeshBasicMaterial({color: col, transparent: true, opacity: 0.55, side: THREE.DoubleSide,
                                 depthWrite: false, depthTest: false}));
  m.rotation.x = Math.PI / 2;                 // into the floor plane
  m.rotation.z = -yaw * Math.PI / 2048;       // game yaw about Y
  m.position.set(x, y - 6, z); m.renderOrder = 9;
  return m;
}

// A transition whose `message` bit is set pops a text box instead of opening (all 14 of them are
// "refused" doors, spread over 10 rooms - a room with no message transition simply has no icon).
// Those get a messenger-style speech bubble rather than the door cube, so a talk point reads as a
// talk point at a glance. The sprite is the pick target itself - THREE.Sprite raycasts fine.
function evMsgIcon(x, y, z, col) {
  const S = 128, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'), hex = '#' + col.toString(16).padStart(6, '0');
  const L = 14, R = S - 14, T = 18, B = 92, r = 18;                 // bubble body + corner radius
  g.beginPath();
  g.moveTo(L + r, T);
  g.lineTo(R - r, T);   g.quadraticCurveTo(R, T, R, T + r);
  g.lineTo(R, B - r);   g.quadraticCurveTo(R, B, R - r, B);
  g.lineTo(L + 46, B);  g.lineTo(L + 30, B + 22); g.lineTo(L + 26, B);   // the tail
  g.lineTo(L + r, B);   g.quadraticCurveTo(L, B, L, B - r);
  g.lineTo(L, T + r);   g.quadraticCurveTo(L, T, L + r, T);
  g.closePath();
  g.fillStyle = '#101010e6'; g.fill();
  g.strokeStyle = hex; g.lineWidth = 6; g.lineJoin = 'round'; g.stroke();
  g.fillStyle = hex;                                                 // the three dots
  for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(S / 2 + (i - 1) * 26, (T + B) / 2, 8, 0, 7); g.fill(); }
  const sp = new THREE.Sprite(psxNoDither(new THREE.SpriteMaterial({map: new THREE.CanvasTexture(c), depthTest: false,
                                                        transparent: true, opacity: 0.95})));
  sp.scale.set(420, -420, 1);               // -Y: root is mirrored, the same trick evLabel uses
  sp.position.set(x, y, z); sp.renderOrder = 10;
  return sp;
}

// Switching models faster than a fetch takes used to leave one model's geometry wearing another
// model's events: evLoad had no cancellation, so the slower fetch finished last and rebuilt the
// marker group and the events list on top of the newer room. Every loader here takes a generation
// stamp and drops out if a newer load started while it was waiting.
let evGen = 0;
async function evLoad(id) {
  const gen = ++evGen;
  evClear();
  $('events').innerHTML = '';
  let d;
  try { const r = await fetch(`models/${id}.events.json`, {cache: 'no-store'}); if (!r.ok) return; d = await r.json(); } catch (e) { return; }
  if (gen !== evGen) return;
  evData = d; evGroup = new THREE.Group(); root.add(evGroup);
  xaRoomPrefetch(d);                // the room's voice lines, decoded now so each starts on its frame (events.js xaStart)
  evCutDraw(d);                     // a cut room: its collision lines are its only shape
  if (d.rooms && d.rooms.length) gclkStage(d.rooms[0].stage | 0);   // 8006D304: a stage start zeroes 0x800635A0
  evAnno = new THREE.Group(); evAnno.visible = evAnnoOn; evGroup.add(evAnno);
  navSetRoom(d);                    // walk-mode collision: the room's own wall segments and props
  if (typeof gvmStageProps === 'function') gvmStageProps(d);        // the stage programs' props (gamevm.js)
  const show = $('evShow').checked;
  evGroup.visible = show;
  for (const rm of d.rooms) {
    // 52 zones across 28 rooms are shipped twice: the same type/id/text at the same or a nearly
    // identical spot (stage 11/5 has two byte-identical records for zone id 1). Both are live in
    // the game - the trigger disc below is drawn for each - but two overlapping speech bubbles
    // just read as a doubled icon, so only the first of a repeated (type, id, text) gets one.
    const evSeenMsg = new Set();
    rm.zones.forEach((z, zi) => {
      if (Math.abs(z.x) > 1e7) return;
      const col = ZONE_COL[z.type] || 0xffffff;
      // The zone ring and its facing line are gone: a radius circle with a yaw spoke sticking out
      // of it drowned the room, and the radius is already in the label. The zone still works -
      // the invisible pick disc below is what you click, and evGateOpen still uses z.yaw.
      const lb = evLabel(`S${rm.stage}/${rm.room} ${ZONE_NAME[z.type] || 'type ' + z.type} id ${z.id}`, col);
      lb.position.set(z.x, z.y - 260, z.z); evAdd(lb);
      if (z.type === 4) {                              // arrival point: draw the player, facing out
        evAdd(evPerson(z.x, z.y - 620, z.z, col));
        if (z.yaw !== undefined) evAdd(evArrow(z.x, z.y, z.z, z.yaw, col, 320));
      }
      // A type 2/3 zone is where the game prints text at you, so it gets the same speech bubble as
      // an item or a message door - in cyan, the third colour: cyan "the room talks to you here",
      // green "an item talks to you", amber "this door refuses you". The bubble is the pick target
      // and typing out its lines is what a click does; without it 281 of the game's talking points
      // had no marker at all and only the invisible disc under them.
      const msgKey = (z.messages || []).length
        ? z.type + '/' + z.id + '/' + z.messages.map(m => m.text).join('') : null;
      if (msgKey && !evSeenMsg.has(msgKey)) {
        evSeenMsg.add(msgKey);
        const b = evMsgIcon(z.x, z.y - 620, z.z, 0x66ccff);
        b.userData = {z, rm, say: true};
        evAdd(b); evPick.push(b);
      }
      if (z.type === 2 || z.type === 3) {
        // 0x8007A11C each frame: inside radius and facing (0x8007A340) -> 0x8008E1AC: flag gate, start thread z.id
        const disc = new THREE.Mesh(new THREE.CircleGeometry(z.radius, 32), new THREE.MeshBasicMaterial({visible: false, side: THREE.DoubleSide}));
        disc.rotation.x = Math.PI / 2; disc.position.set(z.x, z.y - 4, z.z); disc.userData = {z, rm};
        evAdd(disc); evPick.push(disc);
        const gate = z.flag < 0 ? 'always' : z.flag & 0x4000 ? `flag ${z.flag & 0x3fff} set` : `flag ${z.flag} clear`;
        const o = document.createElement('button');
        o.textContent = `S${rm.stage}/${rm.room} trigger -> script ${z.id} (${gate})`;
        o.onclick = () => evTrigger(z, rm); $('events').appendChild(o);
      }
    });
    rm.transitions.forEach(t => {
      const m = t.marker; if (!m || !m.point && !m.pos) return;
      const p = m.point || m.pos;
      const col = t.lock === 'open' ? 0x00ffff : 0xff00ff;
      const post = t.message ? evMsgIcon(p[0], p[1] - 260, p[2], 0xffdd44)
                             : evBox(p[0], p[1] - 150, p[2], 300, col, 0.28);
      post.userData.t = t; post.userData.rm = rm;
      if (t.text) post.userData.say = {head: `S${rm.stage}/${rm.room} door ${t.door} (${t.lock})`, lines: [t.text]};
      evAdd(post); evPick.push(post);
      if (m.yaw !== undefined) evAdd(evArrow(p[0], p[1], p[2], m.yaw, col, 320));
      const lb = evLabel(t.message ? `door ${t.door} message only (${t.lock})`
                                   : `door ${t.door} -> S${t.dest_stage}/${t.dest_room} (${t.lock})`,
                         t.message ? 0xffdd44 : 0x00ffff);
      lb.position.set(p[0], p[1] - 420, p[2]); evAdd(lb);
      const o = document.createElement('button');
      o.textContent = `S${rm.stage}/${rm.room} #${t.index} door ${t.door} -> S${t.dest_stage}/${t.dest_room} anim ${t.anim} [${t.lock}]`;
      o.onclick = () => evRun(t, rm); $('events').appendChild(o);
    });
    // 0x8007467C: the chain walk with its progress flags and the random roll (plWalk below; from the fork re-demo,
    // 2026-10-05: 48 / 48 rooms + 12 forced roll / flag cases equal the VM, its tools/vm/plcheck.js). Was the first
    // group whose flag is clear, so random rooms always took group 0.
    const gs = rm.spawn_groups || [], g0 = plPick(rm);
    // 80074B14: a spawn whose id has its kill bit set (bank 0x800636F0, "2:id" in the flags box) is skipped; 8008EC80 skips
    // an item whose id has its bit in 0x80063730 ("3:id") the same way. Fork VM 12/5 with flag 38 and kill bit 179
    // (re-demo tools/vm/t125b.js 38 k179): no Tyrant in the actor table. From the fork (re-demo, 2026-10-05).
    const live = e => e.model && !evCond(2, e.id);
    // rm._spawned: the room's spawns loading (not awaited here); the cutscene editor waits for it before it snapshots the
    // room's actors, or a model still loading was left out of the snapshot and never animated (7/0 EV_011, 2026-10-13)
    if (gs.length) { rm._gi = Math.max(0, g0); rm._got = {[rm._gi]: true}; rm._spawned = Promise.all(gs[rm._gi].spawns.filter(live).map(e => evActor(e, rm, rm._gi))); }
    else rm._spawned = Promise.all((rm.spawns || []).filter(live).map(e => evActor(e, rm)));
    // Item pickups are inspection points too - taking one prints its text - so each gets the same
    // speech bubble as a message door, in green rather than amber to keep the two apart: green is
    // "an item talks to you here", amber is "this door refuses you". 98 of them across the game.
    (rm.items || []).forEach(e => {
      if (!e.model || evCond(3, e.id)) return;
      // Spawn list 2 (80076770): +0x10/+0x12/+0x14 (yaw, f12, f14 here) are the root's rotation vector +0x1C4 (rx, ry, rz)
      // and 80083058 builds RotMatrix of it = RotY * RotZ * RotX (tools/vm/rottest.js, all three set: within 2/4096;
      // itemcheck.js: the Clock Winder 0/4 (0, 4064, 1024) lies on its side, the diaries are tipped 512 forward). The
      // item's type flags (fxscr.js FXS.item): 8 = not drawn (+0x29 = 0), 4 = spins ry += 20 a tick (8008F2BC), 2 = glint.
      // 80076468 / 8008EC80: behaviour 0x11 is rolled at load (evItemType) and becomes a Tyrant drop, hidden at the origin.
      const ty = evItemType(e.behaviour || 0);
      const it = typeof FXS !== 'undefined' ? FXS.item(ty.type, evFlag(6)) : {fl: 0, drawn: true, glint: false, dy: 0};
      const rec = {type: ty.type, id: e.id, fl: it.fl | ty.drop, drawn: it.drawn && !ty.drop, dy: it.dy, st: 0, rm, x: e.x, y: e.y, z: e.z};
      evItems.push(rec);
      // A type the game does not draw (2/6's ID Card, type 54: only its glint shows) is still loaded, hidden: game mode
      // shows it when a pickup sets +0x29 and hangs it in front of the view.
      const model = ty.type !== e.behaviour ? 'ITEM_' + ty.type.toString(16).toUpperCase().padStart(2, '0') : e.model;
      // behaviour 0x1000 | type: an item is no enemy. The AI modules claim actors by spawn behaviour (zombie < 0x0B, rec0B..
      // rec21 by value), and item types share those numbers - 0x11 had rec10 walking the Tyrant's drop around the room,
      // the Clock Winder (0x20) is rec20's number. The spawn value stays in spawnBehaviour.
      evActor(Object.assign({}, e, {model, behaviour: 0x1000 | ty.type, spawnBehaviour: e.behaviour, f14: 0, yaw: e.f12 || 0,
        rot: [e.yaw || 0, e.f12 || 0, e.f14 || 0], spin: !!(it.fl & 4), hidden: !rec.drawn, item: rec}), rm);
      if (ty.drop) return;     // a drop has no place of its own until the Tyrant falls (evItemTick moves the bubble then)
      const b = evMsgIcon(e.x, e.y - 700, e.z, 0x66ff99);
      b.userData = {say: {head: `S${rm.stage}/${rm.room} item 0x${(e.behaviour || 0).toString(16)}`
                                + (e.kind ? ` (${e.kind})` : ''),
                          lines: [e.text || `[item 0x${(e.behaviour || 0).toString(16)}: not an inventory item]`]},
                    take: e.name ? {rm, id: e.id} : null};   // an inventory item: the double click takes it (navTake)
      evAdd(b); evPick.push(b);
      if (e.name) { const lb = evLabel(e.name, 0x66ff99); lb.position.set(e.x, e.y - 900, e.z); evAdd(lb); }
    });
    (rm.cutscenes || []).forEach(c => {
      const o = document.createElement('button');
      o.textContent = `S${rm.stage}/${rm.room} script ${c.entry} camera (${c.frames.length} frames)`;
      o.onclick = () => evCutscene(c, rm); $('events').appendChild(o);
    });
  }
  if (!evPick.length && !d.rooms.some(r => (r.cutscenes || []).length)) $('events').textContent = `${d.rooms.reduce((n, r) => n + r.zones.length, 0)} zones, no transitions`;
  // the list gets long in a big location, so it folds away; the summary keeps the count visible either way
  const sum = $('eventsSum'), box = $('eventsBox');
  if (sum) {
    const n = $('events').querySelectorAll('button').length;
    sum.textContent = n ? `events (${n})` : 'events';
    try { box.open = localStorage.getItem('reTyrantEventsOpen') !== '0'; } catch (err) {}
    box.ontoggle = () => { try { localStorage.setItem('reTyrantEventsOpen', box.open ? '1' : '0'); } catch (err) {} };
  }
}

// transition sequence, following the state machine at 0x80090910
async function evRun(t, rm) {
  // The game's own transition when the savestates and the disc are served (serve.py): game mode runs the door
  // (commit, CD load, door animation, arrival) through the retail code. The sequence below is the offline fallback.
  if (window.fpsToggle && !evRun.offline) {
    try { await fpsToggle(t.index); if (GVM.on || fps.on) return; } catch (e) {}
  }
  if (evSeq) return;
  evSeq = {t};
  zDoorCtl(true);                                                                    // 800884C4 case 0
  const fade = $('fade');
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const log = s => { evSeq.log = (evSeq.log || '') + s + '\n'; $('evlog').textContent = evSeq.log; };
  log(`record ${t.index}: trigger ${t.trigger}${t.variant ? ' variant ' + t.variant : ''}, lock word -> ${t.lock}` +
      (t.flag ? `, event flag ${t.flag}` : '') + (t.key_locked ? `, key lock id ${t.lock_id}` : ''));
  fade.style.transition = `opacity ${16 / 30}s linear`; fade.style.opacity = 1;       // state 1: fade out 16 frames
  await wait(16000 / 30);
  if (t.door_model) {                                                                // states 3-10: door animation
    $('model').value = 'cat:' + t.door_model;
    await loadCat(t.door_model);
    playing = true; $('play').textContent = 'pause'; frame = 0;
    doorCamera();
    fade.style.opacity = 0;
    const s = t.door_script, n = clipData.n;
    const end = s && s.phase >= 1 && s.phase <= 3 && s.cue_c > 0 ? Math.min(s.cue_c, n - 1) : n - 1;
    const cues = s ? [[s.cue_a, 'sound 0'], [s.phase === 2 || s.phase === 5 ? s.cue_b : -1, 'sound 1'], [end, s.phase === 2 ? 'sound 2' : s.phase === 1 ? 'sound 1' : 'sound 0']] : [];
    log(`DOORANM type ${t.anim}: script phase ${s ? s.phase : '?'}, runs to frame ${end} of ${n}`);
    let fired = new Set();
    while (frame < end && cur.d.id === t.door_model) {
      for (const [f, what] of cues) if (f >= 0 && frame >= f && !fired.has(f + what)) { fired.add(f + what); log(`  frame ${f}: ${what} (bank 6, file ${t.anim + 60})`); }
      await wait(30);
    }
  } else log(`DOORANM type ${t.anim} has no model in this build`);
  fade.style.transition = 'none'; fade.style.opacity = 1;
  camera.fov = 40; camera.up.set(0, 1, 0); camera.updateProjectionMatrix(); controls.enabled = true;
  if (t.dest_model) {                                                                // state 9: load the room
    $('model').value = 'cat:' + t.dest_model;
    // the room left, as 800836FC keeps the stage module in 0x800B405C and 8006E97C the room in 0x800B3FC8
    evFrom = {stage: rm.stage | 0, room: rm.room | 0}; evRun.door = true;
    try { await loadCat(t.dest_model); } finally { evRun.door = false; }
    const a = t.arrive;
    if (a && a.pos) {
      log(`arrive S${t.dest_stage}/${t.dest_room} via record ${a.record} (${a.src}), facing ${a.yaw}`);
      const w = root.localToWorld(new THREE.Vector3(a.pos[0], a.pos[1] - 1600, a.pos[2]));
      const yaw = a.yaw * Math.PI / 2048;
      const fwd = root.localToWorld(new THREE.Vector3(a.pos[0] + Math.sin(yaw) * 3000, a.pos[1] - 1600, a.pos[2] + Math.cos(yaw) * 3000));
      const back = w.clone().sub(fwd.clone().sub(w).multiplyScalar(1.5)); back.y += 1500;
      camera.position.copy(back); controls.target.copy(fwd); viewCentre = null; controls.update();
      const pm = evBox(a.pos[0], a.pos[1] - 150, a.pos[2], 300, 0xffff00, 0.3);
      evGroup && evAdd(pm);
      evGroup && evAdd(evArrow(a.pos[0], a.pos[1], a.pos[2], a.yaw, 0xffff00, 320));
    } else log('arrival point not resolved');
  } else log(`destination S${t.dest_stage}/${t.dest_room} has no exported room model`);
  fade.style.transition = `opacity ${128 / 30}s linear`; fade.style.opacity = 0;      // state 13: fade in
  evSeq = null;
  const ctl = zPly.door = {};                                                        // state 14: after the fade
  setTimeout(() => { if (zPly.door === ctl) zDoorCtl(false); }, 128000 / 30);
}

// Door animation camera. The door HMD's root coordinate is parented to its own identity coordinate
// (0x8006E9EC: super = work + 0x180), so the door stands at the world origin. The camera is the player's
// first-person GsRVIEW2 at 0x800B41F8, applied by GsSetRefView2 every frame (0x8008D23C, mode 0). Its values
// come from the camera reset 0x8006E444: GsSetProjection(270); player coordinate 0x800A89B0 rotation Y 0x800,
// t = (0, 0, -1100); head coordinate 0x800A8A08 t = (0, -1600, 0); view eye (0,0,0), reference (0, 500, -3000)
// in head space. NOT proven: no call to 0x8006E444 was found on the transition path (0x80090910 states);
// it is used because it frames every door type (door plane z = 0, 1100 in front of the eye, 1600 up).
function doorCamera() {
  const eye = root.localToWorld(new THREE.Vector3(0, -1600, -1100));
  const ref = root.localToWorld(new THREE.Vector3(0, -1600 + 500, -1100 + 3000));   // Ry(0x800) flips x and z
  const up = root.localToWorld(new THREE.Vector3(0, -1, 0)).sub(root.localToWorld(new THREE.Vector3()));
  camera.fov = 2 * Math.atan(120 / 270) * 180 / Math.PI;   // 240-line screen, projection distance 270
  camera.up.copy(up.normalize()); camera.position.copy(eye); controls.target.copy(ref);
  viewCentre = null; camera.updateProjectionMatrix(); controls.update(); controls.enabled = false;
}

// Spawn list 1 actors (0x80076E78): OBJ.DAT record = behaviour, placed at (x, y, z) with RotY(yaw) on the actor's
// root coordinate. Shown at their first clip, looping; dormant spawns (+0x14 bit 15) are drawn half transparent.
const actorCache = {};
const actorAlt = {};   // Ark's actors with EV_017's mesh (evActor, beta option otsModel017)
const EV_ARK_MESH = new Set(['EV_002', 'EV_005', 'EV_008', 'EV_00B', 'EV_00E', 'EV_011', 'EV_014', 'EV_01A', 'EV_01D', 'EV_06B', 'EV_06E', 'EV_071', 'EV_074', 'EV_077']);
let evActors = [];
// RotMatrix(rx, ry, rz) as the game builds a root = RotY * RotZ * RotX; three's Euler 'YZX' is that product, and its
// single-axis matrices are the PSX ones (same signs), so the angles go in as they are (4096 = a turn).
function evRootRot(o, r) { const k = Math.PI / 2048; o.rotation.set(r[0] * k, r[1] * k, r[2] * k, 'YZX'); }
// Items whose type has flag 4 spin: 8008F2BC adds 20 to ry every tick (the game clock, 30 a second). Viewer mode only;
// game mode places every actor from the game's own matrix.
gameEvery(() => {
  if (typeof GVM !== 'undefined' && GVM.on) return;
  for (const a of evActors) if (a.e.spin && a.e.rot && a.o) { a.e.rot[1] = (a.e.rot[1] + 20) & 0xFFF; evRootRot(a.o, a.e.rot); }
});
// The item records (0x800B8888, 4 of 0x14) as viewer mode keeps them: type, id, flags (FXS.item, | 0x10 / 0x20 for a drop),
// drawn (+0x29), the drop state +0x31C and the root t. Filled per load by the item loop above; fx.js reads it for glints.
let evItems = [];
// 80076468 / 8008EC80 (spawn list 2): behaviour 0x11 is a random ammo pick, one 80011558 byte: < 0x34 -> 0x0D, < 0x48 ->
// 0x0E, < 0x5C -> 0x0F, else 0x0B, and 0x800B50E0 = 1, so 80076770 ORs flag 0x10 and clears +0x29 (it waits at the room
// origin). All ten placed 0x11 items are in the Tyrant rooms (s2r11 s2r16 s10r0 s11r4 s11r7 s12r5 s15r1-3 s16r10):
// it is the Tyrant's ammo drop. Bit 0x4000 sets 0x800B50E0 = 2: flag 0x20, +0x29 = 0, type without the bit; nothing in
// TEST.BIN reads flag 0x20 and no shipped room places one (kept: script op 0x33 sets +0x29 by id, evWakeRow).
function evItemType(b) {
  let type = b, drop = 0;
  if (b === 0x11) {
    const r = gameRand() & 0xFF;
    type = r < 0x34 ? 0x0D : r < 0x48 ? 0x0E : r < 0x5C ? 0x0F : 0x0B; drop = 0x10;
  }
  if (type & 0x4000) { type &= ~0x4000; drop = 0x20; }
  return {type, drop};
}
// 8008063C(actor, id), every record's kill hook (the records' DropPickup): only a dying record 0x16 / 0x17 (+0x315, the
// Tyrant) drops. Over the item table, the first record with an actor and flag 0x10 for which (800805C4 counts no Tyrant
// still standing: +0x2A == 1, +0x31E > 0, record 0x16 / 0x17) or a byte roll < 0x4C passes (rolled per such item) ends
// the search; if its +0x31C is 0 it takes the Tyrant's t (+0x198..+0x1A0), yaw (+0x350) and slot (+0x35C) and +0x31C = 1.
// So the last Tyrant always drops, any earlier one 76 times in 256. The tail sets the kill bit for id in 0x800636F0 and
// counts 0x80063BE0 (not kept by the viewer).
function evDropPickup(x) {
  const t = evActors.find(v => v.r16 === x);
  if (!t) return;
  const live = evActors.filter(v => v.r16 && v.r16.Active === 1 && v.r16.Health > 0).length;
  for (const it of evItems) {
    if (!(it.fl & 0x10)) continue;
    if (live !== 0 && (gameRand() & 0xFF) >= 0x4C) continue;
    if (it.st === 0) { it.st = 1; it.carrier = t; it.x = x.Position.X; it.y = t.o.position.y; it.z = x.Position.Z; it.yaw = x.Facing; }
    break;
  }
}
// 8008F2BC, flag 0x10: +0x31C 1 waits for the carrier's +0x320 bit 1 (the Tyrant's collapse done: rec16 sub 9 step 2,
// Flags |= 0x8002), then +0x29 = 1, t.y = -500, state 2; state 2 moves the item's pickup zone (type 0 with this id) to
// (x, 0, z), makes it type 1, state 3. The item spins and glints from then on as its type says.
function evItemTick() {
  if (typeof GVM !== 'undefined' && GVM.on) return;
  for (const it of evItems) {
    if (!(it.fl & 0x10)) continue;
    if (it.st === 1 && it.carrier && it.carrier.r16 && (it.carrier.r16.Flags & 2)) {
      it.drawn = true; it.y = -500; it.st = 2;
      const a = evActors.find(v => v.e && v.e.item === it);
      if (a) { a.o.position.set(it.x, it.y, it.z); a.e.x = it.x; a.e.y = it.y; a.e.z = it.z; a.e.hidden = false; a.o.visible = true; }
    } else if (it.st === 2) {
      const z = (it.rm.zones || []).find(z => z.type === 0 && z.id === it.id);   // the room data stays as exported
      it.zone = z ? Object.assign({}, z, {type: 1, x: it.x, y: 0, z: it.z}) : null;
      it.st = 3;
    }
  }
}
gameEvery(evItemTick);
// Game mode: the game's own roll for a drop differs from the viewer's - the record takes the game's type (flags from
// FXS.item, the drop bits kept) and the actor is reloaded with that model (gamevm.js joins it again by id).
function evItemRetype(a, type) {
  const it = a.e.item, g = typeof FXS !== 'undefined' ? FXS.item(type, evFlag(6)) : {fl: 0, dy: 0};
  it.type = type; it.fl = g.fl | (it.fl & 0x30); it.dy = g.dy;
  const i = evActors.indexOf(a); if (i >= 0) evActors.splice(i, 1);
  if (a.o && a.o.parent) a.o.parent.remove(a.o);
  evActor(Object.assign({}, a.e, {model: 'ITEM_' + type.toString(16).toUpperCase().padStart(2, '0')}), a.rm, a.gi);
}
async function evActor(e, rm, gi = 0) {
  const grp = evGroup, id = e.model;
  // NOT THE GAME: a remodelled actor's files when option actorMod is on (actormod.js amBase), cached under their own key
  const amb = typeof amBase === 'function' ? amBase(id) : null, ck = amb ? id + '+mod' : id, mdir = amb || 'models/';
  const got = actorCache[ck] || (actorCache[ck] = Promise.all([fetch(`${mdir}${id}.json`, {cache: 'no-store'}).then(r => r.json()),
    fetch(`${mdir}${id}.bin`, {cache: 'no-store'}).then(r => r.arrayBuffer()), eulLoad(id)]));
  let [meta, bin, eul] = await got;
  if (typeof amPrep === 'function') amPrep(meta);   // NOT THE GAME: remodel helper coordinates (actormod.js)
  if (eul && !meta._eul) meta._eul = eul;   // the raw key records (eulXb; tools/euler_bake.py)
  // NOT THE GAME: F10 > Beta content "playable EV_017" in cutscenes too (user 2026-12-08: "Beta Ark model in third person
  // should be seen in cutscenes too when used"). Every actor drawn with Ark's mesh (EV_ARK_MESH: the 2340 corners of
  // EV_01A, position and bone equal, 17 coordinates; measured over all EV_*.json) takes EV_017's mesh and texture; its own
  // clips and rest table stay (EV_017's bone offsets are within 1% of EV_01A's, ots.js otsModelId). Next room load.
  let texBin = bin, b17 = false;
  if (EV_ARK_MESH.has(id) && typeof otsModelId === 'function' && otsModelId() === 'EV_017') {
    const [m17, bin17] = await (actorCache['EV_017'] || (actorCache['EV_017'] = Promise.all([fetch('models/EV_017.json', {cache: 'no-store'}).then(r => r.json()),
      fetch('models/EV_017.bin', {cache: 'no-store'}).then(r => r.arrayBuffer()), eulLoad('EV_017')])));
    const k = ck + '+017';
    meta = actorAlt[k] || (actorAlt[k] = Object.assign({}, meta, {corners: m17.corners, atlas: m17.atlas, tims: m17.tims, _tx: null, _b17: bin17}));
    texBin = meta._b17; b17 = true;
  }
  if (grp !== evGroup || !grp) return;
  const A = meta.atlas, cols = A.w / 256;
  if (!meta._tx) {
    // untextured faces (tile -1, e.g. Vincent's dog tag: EV_011 object 4, flat grey 200) sample one opaque white texel,
    // the atlas's last; left at uv 0,0 they read a transparent texel and the alpha test dropped them
    const px = new Uint8Array(texBin.slice(0, A.w * A.h * 4)); px.fill(255, px.length - 4);
    meta._tx = new THREE.DataTexture(px, A.w, A.h, THREE.RGBAFormat);
    meta._tx.magFilter = meta._tx.minFilter = THREE.NearestFilter; meta._tx.flipY = false; meta._tx.needsUpdate = true;
    if (typeof tpModel === 'function') tpModel(b17 ? 'EV_017' : id, A, px, meta._tx);   // HD texture pack (roomopt.js)
  }
  const C = meta.corners, n = C.length, g = new THREE.BufferGeometry();
  const uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
  C.forEach((c, i) => {
    if (c[8] >= 0) { uv[i * 2] = ((c[8] % cols) * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(c[8] / cols) * 256 + c[10] + 0.5) / A.h; }
    else { uv[i * 2] = (A.w - 0.5) / A.w; uv[i * 2 + 1] = (A.h - 0.5) / A.h; }
    const k = c[14] & 1 ? [1, 1, 1] : [c[11] / 128, c[12] / 128, c[13] / 128];
    col.set(k, i * 3);
  });
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const dormant = (e.f14 & 0x8000) !== 0;
  const mesh = new THREE.Mesh(g, actorDepthCue(new THREE.MeshBasicMaterial({map: meta._tx, vertexColors: true, alphaTest: 0.01,
    side: THREE.DoubleSide, transparent: dormant, opacity: dormant ? 0.45 : 1})));
  mesh.frustumCulled = false;
  actorStp(mesh, C);
  const LK = ACTOR_LOOK[meta.id];
  if (LK) { mesh.scale.setScalar(LK.scale); mesh.material.color.setScalar(LK.dark); }
  const o = new THREE.Group(); o.add(mesh);
  // Ordering table, not a depth buffer: the PSX paints an actor's faces after the room's floor, so faces lying just
  // under the floor still show. Only the faces listed in ACTOR_ON_TOP (the dog tag) are drawn a second time,
  // after the room and nudged toward the camera; the rest of the actor is untouched.
  // Only while the actor is in the room OT: in the actor OT (otlActors, layer 0) the whole mesh is drawn before the room
  // and the room skips its pixels, so the chain shows over the floor and sorts against the fingers by depth there, and
  // this pass (drawn after the actor) would paint the chain over the hand that holds it. otlActors hides it then.
  const under = [];
  for (const fi of (b17 ? null : ACTOR_ON_TOP[meta.id]) || []) under.push(fi * 3, fi * 3 + 1, fi * 3 + 2);   // face numbers of the game's mesh, not EV_017's
  if (under.length) {
    const g2 = new THREE.BufferGeometry();
    for (const k of ['position', 'uv', 'color']) g2.setAttribute(k, g.attributes[k]);
    g2.setIndex(under);
    // pulled 120 units toward the camera along the view ray (same screen position): enough to clear the floor it lies
    // under, not enough to show through a wall; the rest of the actor keeps the normal depth test
    const m2 = mesh.material.clone(); m2.depthWrite = false;
    m2.onBeforeCompile = sh => { sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\n mvPosition.xyz *= max(0.05, 1.0 - 120.0 / max(length(mvPosition.xyz), 1.0));\n gl_Position = projectionMatrix * mvPosition;'); };
    m2.customProgramCacheKey = () => 'actorUnderFloor';
    // after the room but BEFORE the actor's own mesh, which then covers it wherever the actor itself is in front
    const ov = new THREE.Mesh(g2, m2); ov.frustumCulled = false; ov.renderOrder = 1; o.add(ov); mesh.userData.under = ov;
    mesh.renderOrder = 2;   // the actor's own faces after it: its visible hand covers the chain it holds
  }
  o.position.set(e.x, e.y, e.z); o.rotation.y = e.yaw * Math.PI / 2048;   // PSX RotY == three.js rotation.y
  if (e.rot) evRootRot(o, e.rot);                                            // an item: the full rotation vector
  if (e.hidden) o.visible = false;
  grp.add(o);
  // 0x80076E78: actor[+0x860] (current animation) = actor[+0x85E] = spawn +0x14 & 0x7FFF, an index into the
  // model's animation table (+0x274) = the exporter's clip number
  const want = e.f14 & 0x7FFF;
  const clip = meta.clips.find(c => c.frames && c.clip === want) || meta.clips.find(c => c.frames) || null;
  e._clipFound = !!meta.clips.find(c => c.clip === want);
  const act = {mesh, meta, bin, clip, W: clip ? new Float32Array(bin, clip.off, clip.frames * clip.n * 12) : null, f: 0, grp, o, id: e.id, e, rm, gi};
  evActors.push(act); actorPose(act);
  if (typeof navLoadActor === 'function') navLoadActor(rm, act);   // the stage module's load switch (controls.js)
  // Which way the spawn faces, flat under it like a navigator arrow. The models are authored facing away from
  // the game's yaw vector: averaging the world normals of the 260 corners that sample EV_077's face art gives
  // (0.00, 0.07, -0.40), so the nose runs down model -Z while yaw (sin, cos) is +Z. Half a turn is 2048 units
  // (the code elsewhere scales yaw by PI / 2048), which turns the arrow to where the model actually looks.
  evAdd(evArrow(e.x, e.y, e.z, e.yaw + 2048, dormant ? 0x886666 : 0xff8080, 340));
  const lb = evLabel(`${id} flag ${e.id}${dormant ? ' (dormant)' : ''}`, 0xff8080);
  lb.position.set(e.x, e.y - 1900, e.z); evAdd(lb); act.lb = lb;
}
// script actor state [frame, flag id, x, y, z, yaw, anim, visible] (roomscript.camera_tracks)
// Dormant = actor +0x29 == 0 (spawn +0x14 bit 15): the draw loop 8006D874 and the update skip it until
// script opcode 0x33 (80089F6C) writes +0x29. rm.wakes[entry] = [[id, value]] once that entry has run.
function evDormant(a) { return a.awake === undefined ? !!(a.e && (a.e.f14 & 0x8000)) : !a.awake; }
// Each row is [id, value, conds]; conds are the script's 0x17/0x18 branches around the write ([bank, flag,
// want set]) - bank 4 is 0x80063750, the table evFlag reads. Rows apply in script order.
function evWake(rm, entry) {
  if (typeof vopScript === 'function') vopScript(rm, entry);   // the entry's op 0x21 MoveImages (vramops.js)
  for (const [id, v, conds] of (rm.wakes || {})[entry] || []) {
    if (!(conds || []).every(([b, n, want]) => evCond(b, n) === !!want)) continue;
    evWakeRow(rm, id, v);
  }
}
function evWakeRow(rm, id, v) {
  {
    for (const a of evActors) if (a.id === id && a.rm === rm && a.e) {
      a.awake = v !== 0; if (a.awake && a.gi === (rm._gi || 0)) a.o.visible = true;
      a.mesh.material.transparent = !a.awake; a.mesh.material.opacity = a.awake ? 1 : 0.45;
      $('evlog').textContent += `
script 0x33: actor ${id} ${a.awake ? 'woken' : 'put to sleep'}`;
    }
  }
}
// Script entries the engine starts from code, not from a zone (8008DB3C callers, per room):
//   init  STAGPROG room-load switch (STG2 800EFAB0 case 0xB -> entry 1)
//   kill  per-frame switch: spawn id's bit in the kill/suppression map 0x800636F0 set, once
//         (STG2 800F0520 case 0xB: 0x33 -> 4, case 0xC: 0xF5 -> 7; STG17 800EFBF0 room 2: 0xF4 -> 9)
// delay: wall-clock frames at 30/s from room ready to the 0x33 write, measured on the recomp
// (2/11: Tyrant +0x29 = 1 after 9.71 s, twice) - the script waits in between are not all decoded yet.
// kill: {spawn id: [entry, frames from the kill to the entry's 0x33, conds, flag]}; init: [[entry, frames, conds]]. conds =
// [[bank, flag, want set]] the starter tests (evCond), flag = the progress flag the starter sets with it (navFlagSet);
// `flag` on the room: a progress flag (bank 0x80063750) every kill starter also needs. From the fork (re-demo, 2026-10-05),
// each re-read in redb:
//   17/2  STG17 800EF970 room load (room 2): 8008DB3C(0, 3) always; entry 3's first command is `17 [4, 173]` (the intro
//         only while 173 is clear). 800EFBF0 per frame: kill bit 0xF4 and flag 0xB6 clear -> entry 9 (a1 = 9 at
//         800EFE54) + 8008FD9C(0xB6); flag 0x9A clear and kill bit 0x119 (281) -> 8008FD9C(0x9A) + entry 0 (a1 = a0 = 0
//         at 800EFEA0; the ending: hooks 6 and 3, controls.js navStageHook).
//   12/5  STG12 800F0C34 case 5: flag 0x8A and kill bit 0xB3 (179, the Tyrant) and latch 800F23DC == 0 -> latch 1,
//         800A89A8 = 0 (the scripted facing mode off; viewer mode has none), 8008DB3C(0, 1). ENTRY 1, not 0: Ghidra
//         prints `func_0x8008db3c(0)` because a1 is set through v0 (800F1198 addiu a1,zero,1; 800F119C addu v0,a1,zero
//         for the latch store); the fork took entry 0, the door zone's script. Entry 1 (pc 0x424): 02, 01, wait 128, 07
//         camera, wait 8, 06 [2, 4], two 0x21 MoveImages (models/ROOM_C_1C2.clut.json script 12/5 entry 1), wait 8, 20,
//         08. The 0x21s land 136 frames after the kill plus the 06 wait (not counted). The latch is per room load here.
//         OPEN: entry 1's camera move and its 06 are not exported as a cutscene (roomscript.py takes entry 0's).
//   8/0   STG8 800EF9EC room 0 load: 8008DB3C(0, 2) unless the run type 0x80063584 is 3 (the demo), with 0x800A8C64 = 1.
//         Entry 2 ends at once with flag 187 set; else 0x37, flag 185 (op 0x0E [bank, flag, 0 set / 1 clear / 2 toggle],
//         800881D4), the three 0x3D looks, 185 cleared, 187 set, 0x38. init's fourth field: the flag the entry sets
//         (here when it starts; the script sets it as it ends).
// The load switches' other 8008DB3C calls (redb grep, 2026-10-05; functions below 0x800EF8C0 are the previous module and
// STG8 800EFA3C / 800EFBC4 / 800EFD90 are entry points inside 800EF9EC, both dropped). 8008DB3C(n, entry) takes any free
// thread (8008DD34; n is unused), so two calls run side by side. Most entries open with `17 [4, F] .. 03 18 .. 19` =
// if flag F is set end (op 0x17 80088CF8: flag clear -> skip to the matching 0x18; 0x18 skips to 0x19; 0x03 80086AEC
// ends the thread), else the event, which sets F: `conds` [[4, F, 0]] with F as the flag. The starter's
// "flag clear -> 0x800A8C64 = 1" next to it is the same flag. Rows with a sixth field 1 put their 0x33s at their own
// scene frames (evRunEntryTimed). Per room (load switch, case = room):
//   0/1   STG0 800EF958: entry 3 unless demo; 186                   4/5   STG4 800EF948: entry 1 always; 146
//   2/12  STG2 800EFAB0 case 0xC: entry 1; 162                      7/3   STG7 800EF95C case 3: entry 1; 135, also 43 (0x2B)
//   2/13  case 0xD: entry 15 (0xF); 177                             7/4   case 4: entry 1 every load, 8006357C = 0 (no gate)
//   2/15  case 0xF: item bit 0x3C and flag 0x70 clear -> entry 1   9/3   STG9 800EF99C case 3: entry 8 unless demo; 188
//         (02, 43, 0E [4, 0x70, 0], 48, 03: no frames); entry 5:    10/4  STG10 800EF968: entry 1; 136
//         `17 [2, 266] 17 [4, 180]` = kill bit 266 set, 180 clear   11/4  STG11 800EF994 case 4: entry 4; 140
//   12/0  STG12 800EF9B4 case 0: flag 0x9B clear -> 0x9B + entry 4 13/0  STG13 800EF97C case 0: entry 5; 134
//   13/4  case 4: entry 1 = 144 set and 153 clear, sets 153        13/5  case 5: entry 3; 144
//   14/0  STG14 800EF93C case 0: 8008FD9C(0x8E) (controls.js navStageLoad) + entry 5; 174, also 134
//   14/1  case 1: entry 1; 143      16/0  STG16 800EF9BC case 0: entry 1; 156      17/0  STG17 800EF970 case 0: entry 2; 167
//   16/6  case 6: flag 0xB7 clear -> entry 8 + 0xB7 (the entry has no gate)
// On a revisit (flag set) 10/4, 11/4, 12/2 (2/12), 13/0, 14/1 and 16/0 run op 0x47 [n] before the end (8008B940:
// 800A8A00 = 1, 800B87E0 = 0, 8009353C(n), SetGeomScreen(0x10E)). 8009353C(n) sets the first word of the room HMD's block
// n primitive list to -1: block n is the camera block that op 0x46 [n] follows, and the cut drops its second primitive,
// GsU_07000100 (the projection). VM tools/vm/op47.js 13/0: chain 801116D0 (driver 8007EC74) -> 8011197C (GsU_07000100)
// cut at f2 of the revisit; SetGeomScreen stays 270 for 900 frames of the first visit (op 0x46 [3] f3 .. op 0x47 f892).
// Nothing the viewer shows (its camera is the player's, h 270): not ported, no gap.
// Per frame (controls.js navStageStarts): 2/3, 2/13, 2/14, 3/15, 7/0. The kill starters of 2/11 and 2/12 (800F0520
// cases 0xB / 0xC) also need the player free (0x800B7F6C == 1: `live`, play mode and not dead) and flag 0x98 / 0xAF
// clear, which they set; 2/12's also calls 8008E0A0(3, 0): the camera block 3 that 8008E058(3, 0) cut on the load
// (STG2 800EFAB0) gets its GsU_07000100 + GsU_07020100 primitive back for entry 7's op 0x46 [3] (h 270; the bake
// has that camera, no gap). 16/6 per frame (800F0874): flag 0xA4 -> every 30th
// frame entry 6 = op 0x5D [4] (8008C5D8: actor 4 turns to the player over 15 frames when within 0x1FF): controls.js nav166.
const EV_HOOKS = {
  '2/11': {init: [[1, 291]], kill: {51: [4, 0, [[4, 0x98, 0]], 0x98]}, live: 1},   // entry 4 has no 0x33 - cutscene only, nothing to time
  '2/12': {init: [[1, 0, [[4, 162, 0]], 162, null, 1]],
           kill: {245: [7, 173, [[4, 0xAF, 0]], 0xAF]}, live: 1},      // 0x33 at scene frame 173 (op 0x01 letterbox 32 + wait 121 + ...); recomp, room idle: 5.87 s after op 0x01 starts. The old 388 was taken during the room's intro, when 0x01 had to wait for the intro's fade
  '0/1': {init: [[3, 0, [[4, 186, 0]], 186]]},
  '2/13': {init: [[15, 0, [[4, 177, 0]], 177]]},
  '2/15': {init: [[1, 0, [[3, 0x3C, 1], [4, 0x70, 0]], 0x70], [5, 0, [[2, 266, 1], [4, 180, 0]], 180]]},
  '4/5': {init: [[1, 0, [[4, 146, 0]], 146]]},
  '7/3': {init: [[1, 0, [[4, 135, 0]], [135, 0x2B]]]},
  '7/4': {init: [[1, 0]]},
  '9/3': {init: [[8, 0, [[4, 188, 0]], 188]]},
  '10/4': {init: [[1, 0, [[4, 136, 0]], 136, null, 1]]},
  '11/4': {init: [[4, 0, [[4, 140, 0]], 140, null, 1]]},
  '12/0': {init: [[4, 0, [[4, 155, 0]], 155]]},
  '13/0': {init: [[5, 0, [[4, 134, 0]], 134, null, 1]]},
  '13/4': {init: [[1, 0, [[4, 144, 1], [4, 153, 0]], 153]]},
  '13/5': {init: [[3, 0, [[4, 144, 0]], 144]]},
  '14/0': {init: [[5, 0, [[4, 174, 0]], [174, 134], null, 1]]},
  '14/1': {init: [[1, 0, [[4, 143, 0]], 143, null, 1]]},
  '16/0': {init: [[1, 0, [[4, 156, 0]], 156, null, 1]]},
  '16/6': {init: [[8, 0, [[4, 183, 0]], 183]]},
  '17/0': {init: [[2, 0, [[4, 167, 0]], 167, null, 1]]},
  '17/2': {init: [[3, 0, [[4, 173, 0]]]],
           kill: {244: [9, 81, [[4, 0xB6, 0]], 0xB6],      // recomp: 0x21 id 281 +0x29 = 1 at 2.71 s / 2.70 s after 244's kill bit
                  281: [0, 0, [[4, 0x9A, 0]], 0x9A]}},    // entry 0 has no 0x33
  '12/5': {kill: {179: [1, 136]}, flag: 0x8A},   // entry 1 has no 0x33; 136 = its waits before the 0x21s (above)
  '15/1': {init: [[7, 0, [], null, '15/2']]},   // STG15 800EFA30 (load, room 1): from 15/2 -> 8008DB3C(0, 7), the 160-frame look at actor 214 (0xD6)
  '8/0': {init: [[2, 0, [[4, 187, 0]], 187]]},   // the intro pan, once: entry 2 = 17 [4,187] 03 18 37 0E[4,185,0] .. 0E[4,185,1] 0E[4,187,0] 38 03
};
function evRunEntry(rm, n) {
  const c = (rm.cutscenes || []).find(c => c.entry === n);
  if (c && !evSeq) evCutscene(c, rm).then(ok => { if (ok) evWake(rm, n); }); else evWake(rm, n);
}
// An entry a stage module starts from code (8008DB3C) with its 0x33 rows at their own scene frames, as the kill starters
// below do (11/6 entry 4: controls.js navStage11Frame). Entries without timed rows apply theirs when the scene ends.
function evRunEntryTimed(rm, n) {
  const c = (rm.cutscenes || []).find(c => c.entry === n);
  // outside play mode the hook tick does not run, so the rows would never land: they apply when the scene ends
  if (!(c && c.wakes && c.wakes.length) || !(typeof play !== 'undefined' && play.on)) { evRunEntry(rm, n); return; }
  rm._hk = rm._hk || {t: 0, done: {}};
  if (!evSeq) evCutscene(c, rm, false);
  rm._hk.rows = (rm._hk.rows || []).concat(c.wakes.map(([f, i, v]) => [rm._hk.t + f, i, v]));
  if (typeof vopScript === 'function') vopScript(rm, n);
}
function evHooksTick() {
  if (typeof play === 'undefined' || !play.on || !evData) return;
  if (typeof GVM !== 'undefined' && GVM.worker) return;   // game mode: the game's own scripts run, not the viewer's
  for (const rm of evData.rooms) {
    // a room with timed rows still pending (evRunEntryTimed) ticks too
    const h = EV_HOOKS[rm.stage + '/' + rm.room] || (rm._hk && rm._hk.rows && rm._hk.rows.length ? {} : null); if (!h) continue;
    rm._hk = rm._hk || {t: 0, done: {}}; rm._hk.t++;
    const ok = conds => (conds || []).every(([b, f, want]) => evCond(b, f) === !!want);
    // init: [entry, frames, conds, the flag(s) it sets, the room it needs the door to have come from ('stage/room'),
    // 1 = its 0x33s at their scene frames]
    const from = k => !k || (evFrom && evFrom.stage + '/' + evFrom.room === k);
    const setFlags = s => { if (s != null && typeof navFlagSet === 'function') [].concat(s).forEach(navFlagSet); };
    for (const [n, at, conds, setf, fr, timed] of h.init || []) if (!rm._hk.done['i' + n] && rm._hk.t >= at) { rm._hk.done['i' + n] = 1; if (ok(conds) && from(fr)) { setFlags(setf); if (timed) evRunEntryTimed(rm, n); else evRunEntry(rm, n); } }
    const live = !h.live || !play.dead;   // 0x800B7F6C == 1: the player is free
    for (const id in h.kill || {}) {
      const k = 'k' + id, [n, wait, conds, setf] = h.kill[id];
      if (!rm._hk.done[k] && live && (h.flag == null || evFlag(h.flag)) && ok(conds) && evActors.some(a => a.rm === rm && a.id === +id && a.dead)) {
        if (setf != null && typeof navFlagSet === 'function') navFlagSet(setf);
        rm._hk.done[k] = rm._hk.t + wait;            // the entry starts now; its 0x33 lands `wait` frames later
        const c = (rm.cutscenes || []).find(c => c.entry === n);
        if (c && !evSeq) evCutscene(c, rm, false);
        // each 0x33 at its own scene frame (2/12 e7: 1/3 up and 245 down at 173, 1/3 down again at 2198 after the movie)
        if (c && c.wakes && c.wakes.length) { rm._hk.rows = (rm._hk.rows || []).concat(c.wakes.map(([f, i, v]) => [rm._hk.t + f, i, v])); rm._hk.done[k] = -1; if (typeof vopScript === 'function') vopScript(rm, n); }
      }
      if (rm._hk.done[k] > 0 && rm._hk.t >= rm._hk.done[k]) { rm._hk.done[k] = -1; evWake(rm, n); }
    }
    rm._hk.rows = (rm._hk.rows || []).filter(([t, i, v]) => rm._hk.t >= t ? (evWakeRow(rm, i, v), false) : true);
  }
}
gameEvery(evHooksTick);
// ev[8] (roomscript ONCE2E): op 0x2E with +6 == 0 set +0x320 bit 4, so this clip plays once and holds its last pose
// (8007FE5C zeroes the parts' GsSEQ speed at the end key). Any later clip request clears the bit (80080C2C), so it
// only holds while a.clip is still that clip (evAnimStep).
// A scene's frame-0 rows are the bake's snapshot of every actor's spawn state (roomscript.py actor_events: x, y, z, yaw,
// f14 & 0x7FFF, f14 & 0x8000), not script ops; the game resets nobody when an entry starts. An actor a record port
// already runs keeps its state: 4/5's 0x12 pair committed the entrance clip 5 on frame 3 (VM tools/vm/parts12.js EVERY=1:
// +0x85E 5, held for 300 frames), and the snapshot put it back on clip 0 (2 frames) while the port still had clip 5
// current, so the crocodile slid out of the wall unanimated (user, 2026-10-05). A frame-0 0x2E / 0x31 / 0x32 that
// writes exactly the spawn values is skipped as well (cannot be told apart from the snapshot).
function actorSnap(ev, a) {
  const e = a.e;
  return ev[0] === 0 && !!a.recPort && !!e && ev[2] === e.x && ev[3] === e.y && ev[4] === e.z && ev[5] === ((e.yaw | 0) & 0xFFF)
    && ev[6] === ((e.f14 | 0) & 0x7FFF) && ev[7] === ((e.f14 & 0x8000) ? 0 : 1);
}
function actorSet(ev, rm) {
  // sc: a remake key's uniform scale (cutdoc.js cutToScene; the game's own rows have 9 fields and never carry it). The
  // engine scales models through their coordinate matrix (the records' Scale / ScaleY fields, 0x1000 = 1: rec0d.js, rec1e.js)
  // rx, rz: a remake key's tilt (key.tilt, 4096 = 360 like yaw), turned about the actor's own axes after its yaw; the
  // engine's coordinate takes a full rotation vector (GsCOORDINATE2 / RotMatrix), the scenes only ever set the yaw
  // pose: a remake key's per-coordinate rotations ({coordinate: [rx, ry, rz]}, 4096 = 360, poseAddAll), field 13
  // cf: a remake key's clip frame (field 14): the clip (re)starts at that frame even if it is already running; the game
  // only ever starts a clip at 0, and only when it changes
  const [, id, x, y, z, yaw, anim, vis, once, sc, rx, rz, pose, cf] = ev;
  for (const a of evActors) if (a.id === id && a.rm === rm && a.gi === (rm._gi || 0) && !a.meta.id.startsWith('ITEM')) {
    if (actorSnap(ev, a)) continue;
    a.o.position.set(x, y, z); a.o.rotation.y = yaw * Math.PI / 2048; a.o.visible = true;
    if (sc !== undefined) a.o.scale.setScalar(sc);
    if (rx !== undefined) { a.o.rotation.order = 'YXZ'; a.o.rotation.x = rx * Math.PI / 2048; a.o.rotation.z = rz * Math.PI / 2048; }
    if (sc !== undefined) a.poseAdd = pose && Object.keys(pose).length ? new Map(Object.entries(pose).map(([k, v]) => [+k, v])) : null;
    a.mesh.material.transparent = !vis; a.mesh.material.opacity = vis ? 1 : 0.45;
    const clip = a.meta.clips.find(c => c.frames && c.clip === anim);
    if (clip && clip !== a.clip) { a.clip = clip; a.W = new Float32Array(a.bin, clip.off, clip.frames * clip.n * 12); a.f = 0; a.zdr = null; a.xb = null; }
    if (clip && typeof cf === 'number') { a.f = Math.max(0, Math.min(clip.frames - 1, cf | 0)); a.zdr = null; a.xb = null; a.blend = null; }
    if (clip) a.onceClip = once === 1 ? clip : null;
  }
}
// Blending one coordinate's matrix between two frames: slerp the rotation, lerp the translation.
// A componentwise lerp of two rotation matrices shrinks and skews the pose when the two frames are
// far apart, which is exactly the case at a loop seam, so the rotation goes through quaternions.
const poseQa = new THREE.Quaternion(), poseQb = new THREE.Quaternion();
const poseMa = new THREE.Matrix4(), poseMb = new THREE.Matrix4();
const poseOut = new Float32Array(12);
function poseBlend(A, B, t) {
  poseMa.set(A[0], A[1], A[2], 0, A[3], A[4], A[5], 0, A[6], A[7], A[8], 0, 0, 0, 0, 1);
  poseMb.set(B[0], B[1], B[2], 0, B[3], B[4], B[5], 0, B[6], B[7], B[8], 0, 0, 0, 0, 1);
  poseQa.setFromRotationMatrix(poseMa);
  poseQb.setFromRotationMatrix(poseMb);
  poseQa.slerp(poseQb, t);
  poseMa.makeRotationFromQuaternion(poseQa);
  const e = poseMa.elements;                       // three.js stores column-major
  poseOut[0] = e[0]; poseOut[1] = e[4]; poseOut[2] = e[8];
  poseOut[3] = e[1]; poseOut[4] = e[5]; poseOut[5] = e[9];
  poseOut[6] = e[2]; poseOut[7] = e[6]; poseOut[8] = e[10];
  for (let k = 9; k < 12; k++) poseOut[k] = A[k] + (B[k] - A[k]) * t;
  return poseOut;
}
// NOT USED (ACTOR_DQ.on stays 0): the game lights actors with NCCS/NCCT only, which have no depth cue (measured).
// The GTE's depth cue on actors (NCDS/DPCS: colour -> far colour by IR0). IR0 = DQB + DQA * H / SZ, clamped 0..1;
// live registers in the 7/0 save: DQA -4194 (8.8), DQB 0x1400000 (1.25), H 270, far colour 0 (black), so
// f = clamp(1.25 - 4423 / depth, 0, 1): nothing nearer than ~3540, black beyond ~17700. Room faces are NOT cued
// (the room matched the recomp without it). Game mode feeds the live registers into ACTOR_DQ every frame.
// faces the game shows although they lie under the floor (drawn again after the room, see evActor):
// Vincent's dog tag and chain, ITEM_5D faces 459-464, 30-37 units under the 7/0 floor
// The pass must stay under the hand (user 2026-10-22: "fix the Vincent's hand to grabbing the chain"): once otlActors drew
// actor meshes first (renderOrder -1) it ran after the hand and painted the chain over the fingers; it is now off in
// the actor OT (otlActors), where the stencil already shows the chain over the floor.
const ACTOR_ON_TOP = {ITEM_5D: [459, 460, 461, 462, 463, 464]};
// NOT THE GAME, draw only: per-model size and brightness (scale about the actor's origin; material colour multiplies the
// GTE-lit vertex colours). ITEM_22 = Church's Rear Key in 0/193 (user 2026-11-11: "make key and tag 10% smaller and 10% darker").
const ACTOR_LOOK = {ITEM_22: {scale: 0.9, dark: 0.9}};
const ACTOR_DQ = {dqa: {value: -4194 / 256}, dqb: {value: 1.25}, h: {value: 270}, on: {value: 0}};
function actorDepthCue(mat) {
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, {uDqa: ACTOR_DQ.dqa, uDqb: ACTOR_DQ.dqb, uDqH: ACTOR_DQ.h, uDqOn: ACTOR_DQ.on});
    sh.vertexShader = 'varying float vDqZ;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vDqZ = -mvPosition.z;');
    sh.fragmentShader = 'varying float vDqZ; uniform float uDqa, uDqb, uDqH, uDqOn;\n' + sh.fragmentShader.replace('#include <map_fragment>',
      '#include <map_fragment>\n if (uDqOn > 0.5) diffuseColor.rgb *= 1.0 - clamp(uDqb + uDqa * uDqH / max(vDqZ, 1.0), 0.0, 1.0);');
    if (typeof moodShader === 'function') moodShader(sh, true);   // option moodLight: the room's light pools on actors too (moodfx.js)
  };
  mat.customProgramCacheKey = () => 'actorDq';
  return mat;
}
// GPU semi-transparency on actor models, the room's rule (catalog_view.js catApply): on a semi-transparent textured face
// (corner flags & 4, abr = flags >> 4 & 3) only texels with the STP bit (atlas alpha 128) blend and the rest draw
// opaque; STP texels on every other face draw opaque. The actor's own mesh drops a semi face's STP texels, and a twin
// per abr (sharing its attributes, so the pose moves it too) draws just those texels with that blend. 9/1's Theater Key
// (ITEM_27): its black surround is STP texels on abr 1 / abr 2 faces (adds / subtracts nothing on the PSX); drawn as one
// opaque material it showed as a black square inside the ring and a black band along the shaft (user 2026-10-21).
function actorStp(mesh, C) {
  const n = C.length, semi = {}, stp = new Float32Array(n);
  for (let i = 0; i + 2 < n; i += 3) if ((C[i][14] & 6) === 6) { stp.fill(1, i, i + 3); (semi[(C[i][14] >> 4) & 3] = semi[(C[i][14] >> 4) & 3] || []).push(i, i + 1, i + 2); }
  if (!Object.keys(semi).length) return;
  const g = mesh.geometry, M = mesh.material, prev = M.onBeforeCompile, key = M.customProgramCacheKey.bind(M);
  g.setAttribute('stp', new THREE.BufferAttribute(stp, 1));
  actorStpPatch(M);
  for (const ab in semi) {
    const g2 = new THREE.BufferGeometry();
    for (const k of ['position', 'uv', 'color']) g2.setAttribute(k, g.attributes[k]);
    g2.setIndex(semi[ab]);
    const bm = new THREE.MeshBasicMaterial(Object.assign({map: M.map, vertexColors: true, side: THREE.DoubleSide}, ABR[+ab], {depthWrite: false, alphaTest: 0}));
    bm.onBeforeCompile = sh => { prev(sh); sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>',
      'if (diffuseColor.a < 0.25 || diffuseColor.a > 0.75) discard; diffuseColor.a = opacity;'); };
    bm.customProgramCacheKey = () => key() + 'StpB';
    const tw = new THREE.Mesh(g2, bm); tw.frustumCulled = false; tw.renderOrder = mesh.renderOrder; tw.userData.actorStp = +ab; mesh.add(tw);
  }
}
// the opaque pass of actorStp: drop the STP texels of semi faces (attribute stp). A builder that swaps another material
// onto the same geometry (rec0d.js's Lambert) patches that one too.
function actorStpPatch(M) {
  const prev = M.onBeforeCompile, key = M.customProgramCacheKey.bind(M);
  M.onBeforeCompile = sh => {
    prev(sh);
    sh.vertexShader = 'attribute float stp;\nvarying float vStp;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vStp = stp;');
    sh.fragmentShader = 'varying float vStp;\n' + sh.fragmentShader.replace('#include <alphatest_fragment>',
      '#include <alphatest_fragment>\n if (vStp > 0.5 && diffuseColor.a > 0.25 && diffuseColor.a < 0.75) discard;');
  };
  M.customProgramCacheKey = () => key() + 'Stp';
  return M;
}

// The model-space matrix (12 floats: 3x3 row-major + t, game axes) of coordinate k as actorPose draws it this frame.
// The result may be poseBlend's shared buffer: copy it before the next call.
const POSE_I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
function actorCoordMat(a, k) {
  const d = a.meta, nc = a.clip ? a.clip.n : d.coords, bl = a.blend;
  if (a.revPose) return a.revPose.subarray(k * 12, k * 12 + 12);   // rec0d: exact pose of the player state (trace_clips graph)
  if (!a.W) return d.rest[k] || POSE_I;
  const m = a.W.subarray((a.f * nc + k) * 12, (a.f * nc + k + 1) * 12);
  if (a.xb && a.xb.from) return eulXb(a) ? a._xbM.subarray(k * 12, k * 12 + 12)   // the game's key-space blend (below)
    : poseBlend(a.xb.from.subarray(k * 12, k * 12 + 12), m, a.xb.i / a.xb.n);   // no from: frame 0 held (recClip)
  if (bl) return poseBlend(m, a.W.subarray((bl.to * nc + k) * 12, (bl.to * nc + k + 1) * 12), bl.t);
  // shown between frames: a rate above one frame a tick (a.rate), or the foot lock's phase (zFootSet: toward a.fto, the
  // loop start at the clip's end)
  const g = a.fr > 0 ? (a.fto >= 0 ? a.fto : a.f + 1) : -1;
  if (g >= 0 && g < a.clip.frames) return poseBlend(m, a.W.subarray((g * nc + k) * 12, (g * nc + k + 1) * 12), a.fr);
  return m;
}
// The game's clip-change blend is in KEY space: 8007F00C and the GsU_ interpolators (TEST.BIN FUN_8006F100) lerp the
// raw <3i3h> / <3i6h> records, v = trunc((from * r + to * (t - r)) / t) (r = rframe counting down, t = tframe), and
// rebuild the local matrix: 0x03000011 is the game's own 8007F00C, which calls 8002B8BC, the GTE RotMatrix; GsU_03000111
// calls the C RotMatrix 8002B1FC, the 0x03002x11 pair RotMatrixYXZ 80032C0C, the x1xx pair then ScaleMatrix 8002ADCC.
// The from record is srcii's rew: the values last interpolated, i.e. the pose on screen at the request. The rotation
// shorts are lerped as stored, so 4000 -> -96 swings the long way round; a slerp of model-space matrices (poseBlend)
// takes the short way, which is not what the game draws. models/<id>.eul.bin holds the raw values behind every baked
// frame (tools/euler_fork.py, which also re-bakes the 0x03000011 clips with the GTE build). A coordinate without them
// (the table pose, a viewer-only fade or foot-lock frame, rec0d's exact poses) keeps poseBlend.
const EUL_S = new Int32Array(4096), EUL_C = new Int32Array(4096);
for (let i = 0; i < 4096; i++) { EUL_S[i] = Math.round(Math.sin(i * Math.PI / 2048) * 4096); EUL_C[i] = Math.round(Math.cos(i * Math.PI / 2048) * 4096); }
// rcossin_tbl 8005CC8C is exactly round(4096 sin) / round(4096 cos) (all 4096 entries compared); a negative angle
// mirrors the lookup (RotMatrix's FGO_ branches), which round(sin) of the negative angle would not match at every half.
const eulS16 = v => (v << 16) >> 16;
function eulSC(a) { if (a < 0) { const w = (-a) & 0xFFF; return [-EUL_S[w], EUL_C[w]]; } const w = a & 0xFFF; return [EUL_S[w], EUL_C[w]]; }
const eulM = new Int32Array(9);
// The GTE build (GPF sf=1 = (IR0 * IRk) >> 12) negates after the shift and groups the products its own way: up to
// 3 / 4096 from 8002B1FC (m01 = -((sz * cy) >> 12) there, (-(sz * cy)) >> 12 in the C one). VM 2/10 (tools/vm/lm2.js):
// all 21 coordinates of the 0x14 walkers equal to the unit on every tick of the clip 0 -> 1 blend with it.
function eulRot(r, yxz, gte) {   // 8002B8BC / RotMatrix 8002B1FC / RotMatrixYXZ 80032C0C, transcribed: row-major ints
  const [sx, cx] = eulSC(r[0]), [sy, cy] = eulSC(r[1]), [sz, cz] = eulSC(r[2]), m = eulM;
  if (gte) {
    const xy = (sx * sy) >> 12, cxy = (cx * sy) >> 12;
    m[0] = eulS16((cz * cy) >> 12); m[1] = eulS16(-((sz * cy) >> 12)); m[2] = eulS16(sy);
    m[3] = eulS16(((cz * xy) >> 12) + ((cx * sz) >> 12)); m[4] = eulS16(((cx * cz) >> 12) - ((sz * xy) >> 12)); m[5] = eulS16(-((cy * sx) >> 12));
    m[6] = eulS16(((sx * sz) >> 12) - ((cz * cxy) >> 12)); m[7] = eulS16(((sx * cz) >> 12) + ((sz * cxy) >> 12)); m[8] = eulS16((cy * cx) >> 12);
  } else if (!yxz) {
    m[2] = sy; m[5] = eulS16((-(cy * sx)) >> 12); m[8] = eulS16((cy * cx) >> 12);
    m[0] = eulS16((cz * cy) >> 12); m[1] = eulS16((-(sz * cy)) >> 12);
    const t = (cz * -sy) >> 12; m[3] = eulS16(((sz * cx) >> 12) - ((t * sx) >> 12)); m[6] = eulS16(((sz * sx) >> 12) + ((t * cx) >> 12));
    const u = (sz * -sy) >> 12; m[4] = eulS16(((cz * cx) >> 12) + ((u * sx) >> 12)); m[7] = eulS16(((cz * sx) >> 12) - ((u * cx) >> 12));
  } else {
    m[5] = -sx; m[2] = eulS16((sy * cx) >> 12); m[8] = eulS16((cy * cx) >> 12);
    m[3] = eulS16((sz * cx) >> 12); m[4] = eulS16((cz * cx) >> 12);
    const a = (sy * sx) >> 12; m[0] = eulS16(((cy * cz) >> 12) + ((a * sz) >> 12)); m[1] = eulS16(((a * cz) >> 12) - ((cy * sz) >> 12));
    const b = (cy * sx) >> 12; m[7] = eulS16(((sy * sz) >> 12) + ((b * cz) >> 12)); m[6] = eulS16(((b * sz) >> 12) - ((sy * cz) >> 12));
  }
  return m;
}
// models/EULER.json lists the models that have the records; the rest are not fetched (no 404 per actor)
let eulIndex = null;
async function eulLoad(id) {
  if (!eulIndex) eulIndex = fetch('models/EULER.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : []).then(l => new Set(l)).catch(() => new Set());
  if (!(await eulIndex).has(id)) return null;
  try {
    const [j, b] = await Promise.all([fetch(`models/${id}.eul.json`, {cache: 'no-store'}).then(r => r.json()),
      fetch(`models/${id}.eul.bin`, {cache: 'no-store'}).then(r => r.arrayBuffer())]);
    return {n: j.n, clips: j.clips, bin: b};
  } catch (err) { return null; }
}
// The raw record (10 ints: t, rot, scale, flags 1 valid | 2 YXZ | 4 scaled) behind baked frame f of the actor's clip.
function eulRawFrame(a, f, k) {
  const E = a.meta && a.meta._eul, c = a.clip;
  if (!E || !c || !a.W || a.W.byteOffset !== c.off || c.n !== E.n || f < 0 || f >= c.frames) return null;
  const o = E.clips[c.clip]; if (o === undefined) return null;
  const R = new Int32Array(E.bin, o + (f * E.n + k) * 40, 10);
  return R[9] & 1 ? R : null;
}
// ...behind the pose actorCoordMat draws now (null where that pose is not one of the game's key poses)
function eulRawNow(a, k) {
  if (a.revPose || !a.W) return null;
  if (a.xb && a.xb.from) return eulXb(a) && a._xbR[k * 10 + 9] & 1 ? a._xbR.subarray(k * 10, k * 10 + 10) : null;
  if (a.blend || a.fr > 0) return null;
  return eulRawFrame(a, a.f, k);
}
// the raw records of the pose on screen, taken with xb.from where a blend starts (zClip, recClip, r1cLiveCommit)
function eulCapture(a, n) {
  if (!a.meta || !a.meta._eul) return null;
  const R = new Int32Array(n * 10);
  for (let k = 0; k < n; k++) { const r = eulRawNow(a, k); if (r) R.set(r, k * 10); }
  return R;
}
// trunc(a + (b - a) * w) the way 8007F00C divides: w = i / n can be a float (seqlive's prog / tframe), so a value
// within 1e-7 of an integer is that integer
function eulLerp(x, y, w) { const v = x + (y - x) * w, r = Math.round(v); return Math.abs(v - r) < 1e-7 ? r : Math.trunc(v); }
// The blended model-space matrices of the whole rig for this xb step, cached on (xb, i, f): a._xbM (12 floats per
// coordinate) and a._xbR (the lerped records). False when the actor has no raw records at all.
function eulXb(a) {
  const xb = a.xb, E = a.meta && a.meta._eul;
  if (!E || !xb.raw || !a.clip || a.clip.n !== E.n || xb.raw.length !== a.clip.n * 10) return false;
  if (a._xbKey === xb && a._xbI === xb.i && a._xbF === a.f) return true;
  const n = a.clip.n, P = a.meta.parents, w = Math.max(0, Math.min(1, xb.i / xb.n));
  const M = a._xbM && a._xbM.length === n * 12 ? a._xbM : (a._xbM = new Float32Array(n * 12));
  const R = a._xbR && a._xbR.length === n * 10 ? a._xbR : (a._xbR = new Int32Array(n * 10));
  const done = new Uint8Array(n);
  const get = (k, depth) => {
    if (done[k]) return;
    done[k] = 1;
    const A = xb.raw.subarray(k * 10, k * 10 + 10), B = eulRawFrame(a, a.f, k), p = P[k];
    if (!(A[9] & 1) || !B || (A[9] & 6) !== (B[9] & 6)) {          // no key pose on one side: the matrix blend
      R[k * 10 + 9] = 0;
      M.set(poseBlend(xb.from.subarray(k * 12, k * 12 + 12), a.W.subarray((a.f * n + k) * 12, (a.f * n + k + 1) * 12), w), k * 12);
      return;
    }
    for (let c = 0; c < 9; c++) R[k * 10 + c] = eulLerp(A[c], B[c], w);
    R[k * 10 + 9] = B[9];
    const r = R.subarray(k * 10, k * 10 + 10), m = eulRot([r[3], r[4], r[5]], B[9] & 2, (B[9] & 6) === 0);
    if (B[9] & 4) for (let i = 0; i < 9; i++) m[i] = eulS16((m[i] * r[6 + i % 3]) >> 12);   // ScaleMatrix: column j by s[j]
    const L = [m[0] / 4096, m[1] / 4096, m[2] / 4096, m[3] / 4096, m[4] / 4096, m[5] / 4096, m[6] / 4096, m[7] / 4096, m[8] / 4096, r[0], r[1], r[2]];
    if (p >= 0 && p < n && p !== k && depth < n) {                    // survivor.py Model.world: parent * local
      get(p, depth + 1);
      const Q = M.subarray(p * 12, p * 12 + 12);
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) M[k * 12 + i * 3 + j] = Q[i * 3] * L[j] + Q[i * 3 + 1] * L[3 + j] + Q[i * 3 + 2] * L[6 + j];
        M[k * 12 + 9 + i] = Q[i * 3] * L[9] + Q[i * 3 + 1] * L[10] + Q[i * 3 + 2] * L[11] + Q[9 + i];
      }
    } else M.set(L, k * 12);
  };
  for (let k = 0; k < n; k++) get(k, 0);
  a._xbKey = xb; a._xbI = xb.i; a._xbF = a.f;
  return true;
}
// From the fork (re-demo events.js + tools/euler_fork.py, 2026-10-05; main's data: tools/euler_bake.py).
// A point given in coordinate k's frame, in game world coordinates (the actor's group sits under root with no
// transform of its own between: evGroup). What GsGetLw gives the game for a child coordinate of k.
function actorCoordWorld(a, k, p = [0, 0, 0]) {
  const m = actorCoordMat(a, k);
  const v = new THREE.Vector3(m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[9], m[3] * p[0] + m[4] * p[1] + m[5] * p[2] + m[10],
    m[6] * p[0] + m[7] * p[1] + m[8] * p[2] + m[11]);
  a.o.updateMatrix();
  v.applyMatrix4(a.o.matrix);
  return [v.x, v.y, v.z];
}
// NOT THE GAME, remake only (cutscene pose keys, CUTSCENE_EDITOR.md section 14): a.poseAdd = Map(coordinate -> [rx, ry, rz],
// 4096 = 360) turns coordinate k about its own origin, in its own axes (the model-space rotation part, orthonormalised:
// a scaled coordinate keeps its scale), by D = Rx * Ry * Rz, and carries the turn down to every coordinate below it.
// Top-down over a.meta.parents: G_k = G_parent * (t_k + Q D Q^T (p - t_k)), drawn matrix = G_k * M_k. No offsets: null.
function poseAddRot(r) {
  const [sx, cx] = [Math.sin(r[0] * Math.PI / 2048), Math.cos(r[0] * Math.PI / 2048)], [sy, cy] = [Math.sin(r[1] * Math.PI / 2048), Math.cos(r[1] * Math.PI / 2048)];
  const [sz, cz] = [Math.sin(r[2] * Math.PI / 2048), Math.cos(r[2] * Math.PI / 2048)];
  const X = [1, 0, 0, 0, cx, -sx, 0, sx, cx], Y = [cy, 0, sy, 0, 1, 0, -sy, 0, cy], Z = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
  return mat3Mul(mat3Mul(X, Y), Z);
}
function mat3Mul(A, B) {
  const o = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j];
  return o;
}
function poseAddAll(a) {
  const n = a.clip ? a.clip.n : a.meta.coords, P = a.meta.parents || [], D = a.poseAdd;
  const out = a._paM && a._paM.length === n * 12 ? a._paM : (a._paM = new Float32Array(n * 12));
  const G = new Array(n), done = new Uint8Array(n), I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  const get = (k, depth) => {
    if (done[k]) return G[k];
    done[k] = 1;
    const p = P[k], Gp = p >= 0 && p < n && p !== k && depth < n ? get(p, depth + 1) : I;
    const M = actorCoordMat(a, k).slice(), r = D.get(k);
    let g = Gp;
    if (r && (r[0] || r[1] || r[2])) {
      // Q: the coordinate's axes, Gram-Schmidt on the columns of its rotation part
      const c0 = [M[0], M[3], M[6]], c1 = [M[1], M[4], M[7]];
      const nrm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return v.map(x => x / l); };
      const q0 = nrm(c0), d01 = q0[0] * c1[0] + q0[1] * c1[1] + q0[2] * c1[2];
      const q1 = nrm([c1[0] - d01 * q0[0], c1[1] - d01 * q0[1], c1[2] - d01 * q0[2]]);
      const q2 = [q0[1] * q1[2] - q0[2] * q1[1], q0[2] * q1[0] - q0[0] * q1[2], q0[0] * q1[1] - q0[1] * q1[0]];
      const Q = [q0[0], q1[0], q2[0], q0[1], q1[1], q2[1], q0[2], q1[2], q2[2]];
      const Qt = [Q[0], Q[3], Q[6], Q[1], Q[4], Q[7], Q[2], Q[5], Q[8]];
      const R = mat3Mul(mat3Mul(Q, poseAddRot(r)), Qt), t = [M[9], M[10], M[11]];
      const L = [...R, t[0] - (R[0] * t[0] + R[1] * t[1] + R[2] * t[2]), t[1] - (R[3] * t[0] + R[4] * t[1] + R[5] * t[2]), t[2] - (R[6] * t[0] + R[7] * t[1] + R[8] * t[2])];
      const GR = mat3Mul(Gp, L);
      g = [...GR, Gp[0] * L[9] + Gp[1] * L[10] + Gp[2] * L[11] + Gp[9], Gp[3] * L[9] + Gp[4] * L[10] + Gp[5] * L[11] + Gp[10], Gp[6] * L[9] + Gp[7] * L[10] + Gp[8] * L[11] + Gp[11]];
    }
    G[k] = g;
    const MR = mat3Mul(g, M);
    out.set(MR, k * 12);
    out[k * 12 + 9] = g[0] * M[9] + g[1] * M[10] + g[2] * M[11] + g[9];
    out[k * 12 + 10] = g[3] * M[9] + g[4] * M[10] + g[5] * M[11] + g[10];
    out[k * 12 + 11] = g[6] * M[9] + g[7] * M[10] + g[8] * M[11] + g[11];
    return g;
  };
  for (let k = 0; k < n; k++) get(k, 0);
  return out;
}
function actorPose(a) {
  // lighting: 'game' (default, the GTE's lights) or 'flat' (lit faces at 1.0, for the enhanced mode's own shading)
  const gl = a.light || 'game';
  const d = a.meta, C = d.corners, P = a.mesh.geometry.attributes.position.array;
  // game mode: a part the game does not draw this frame (gvmworker.js hiddenParts). A face goes when every corner's
  // coordinate is hidden; a plain face has one coordinate, its block's (shared-vertex faces span blocks: kept unless all are).
  const hide = a.gvmHide;
  // NOT THE GAME, draw only: the foot lock's offset along the facing (a.fzo, events.js zFootOff), the planted-foot pin's
  // correction (a.fxc, a.fzc, zFootPin) and the pose fade over a switch between the lock and the game's own pose (a.pfade,
  // gamevm.js gvmFootFrame)
  // NOT THE GAME, draw only: a.rdM, the ragdoll's corrected pose (ragdoll.js; option zRagdoll), which already holds the fade
  const fxc = a.fxc || 0, fzo = (a.fzo || 0) + (a.fzc || 0), PF = a.rdM && a.rdM.length === (a.clip ? a.clip.n : a.meta.coords) * 12 ? a.rdM : a.pfade ? pfadeAll(a) : a.poseAdd && a.poseAdd.size ? poseAddAll(a) : null;
  let fh = false;
  // one matrix per coordinate, not per corner (BUGS 38: the per-corner actorCoordMat - a new view, or a whole slerp while
  // blending - and the per-corner cos / sin of the yaw were ~0.6 ms an actor a frame). Same values, same arithmetic.
  const M = [], y = a.o.rotation.y, cs = Math.cos(y), sn = Math.sin(y);
  // NOT THE GAME, draw only: the animated face's jaw (faces.js faceJaw; option gvmFaces) turns the chin's corners
  const FJ = a.face && a.face.ang ? a.face.jw : null;
  // NOT THE GAME, draw only: a zombie's jaw with its moans and bites (zjaw.js zjawCorner; option zJaw)
  const ZJW = !FJ && a.zjaw && a.zjaw.ang ? a.zjaw.jw : null;
  // NOT THE GAME, draw only: the model's own smooth vertex normals posed with it, for the mood light (moodfx.js)
  const MN = typeof moodActorN === 'function' ? moodActorN(a) : null, MS = MN && MN.s, MO = MN && MN.o;
  const gm = kb => hide && hide.has(kb) ? null : M[kb] || (M[kb] = PF ? PF.subarray(kb * 12, kb * 12 + 12) : actorCoordMat(a, kb));   // remodel blend (actormod.js)
  for (let i = 0, n = C.length; i < n; i++) {
    const c = FJ && FJ[i] ? faceJaw(a, i, C[i]) || C[i] : ZJW && ZJW[i] ? zjawCorner(a, i, C[i]) || C[i] : C[i];
    if (hide) {
      if (i % 3 === 0) fh = !!C[i + 2] && (d.mod   // a remodel's welded faces span parts: one hidden corner hides the face (actormod.js)
        ? hide.has(C[i][3]) || hide.has(C[i + 1][3]) || hide.has(C[i + 2][3])
        : hide.has(c[3]) && hide.has(C[i + 1][3]) && hide.has(C[i + 2][3]));
      if (fh) { P[i * 3] = P[i * 3 + 1] = P[i * 3 + 2] = 0; continue; }   // degenerate: nothing drawn
    }
    const k = c[3];
    const m = M[k] || (M[k] = PF ? PF.subarray(k * 12, k * 12 + 12) : actorCoordMat(a, k));
    P[i * 3] = m[0] * c[0] + m[1] * c[1] + m[2] * c[2] + m[9] + fxc;
    P[i * 3 + 1] = m[3] * c[0] + m[4] * c[1] + m[5] * c[2] + m[10];
    P[i * 3 + 2] = m[6] * c[0] + m[7] * c[1] + m[8] * c[2] + m[11] + fzo;
    // NOT THE GAME: a remodelled actor's welded corner follows two to four coordinates (actormod.js); not into a hidden part
    if (c.length > 16) {
      amBlend(c, m, gm, P, i * 3, fxc, fzo, null);
      if (gl) actorGteLight(a, amGteCorner(c, m, gm), m, i, gl, cs, sn);
    } else if (gl) actorGteLight(a, c, m, i, gl, cs, sn);
    if (MN) { const j = i * 3; MO[j] = m[0] * MS[j] + m[1] * MS[j + 1] + m[2] * MS[j + 2];
      MO[j + 1] = m[3] * MS[j] + m[4] * MS[j + 1] + m[5] * MS[j + 2]; MO[j + 2] = m[6] * MS[j] + m[7] * MS[j + 1] + m[8] * MS[j + 2]; }
  }
  a.mesh.geometry.attributes.position.needsUpdate = true;
  if (MN) { MN.attr.needsUpdate = true; if (MN.flat && gl === 'game') moodFlatCol(a); }
  if (gl) a.mesh.geometry.attributes.color.needsUpdate = true;
  if (a.gmix && a.mesh.geometry.attributes.gcol) a.mesh.geometry.attributes.gcol.needsUpdate = true;
  if (a.postPose) a.postPose(a);                                  // an attachment that follows the drawn pose (rec16.js legs)
}

// NOT THE GAME, draw only: the pose drawn now fades into whatever is drawn next over `steps` pfadeStep calls (the foot
// lock's switches in game mode, where the game's pose and the lock's frame differ). pfadeAll: per coordinate, the
// fade's from slerped toward the pose actorCoordMat gives now (a coordinate count change drops the fade).
function pfadeStart(a, steps) {
  const n = a.clip ? a.clip.n : a.meta.coords, from = new Float32Array(n * 12);
  for (let k = 0; k < n; k++) from.set(actorCoordMat(a, k), k * 12);
  a.pfade = {from, w: 1, dec: 1 / steps, buf: null};
}
function pfadeStep(a) { if (a.pfade && (a.pfade.w -= a.pfade.dec) <= 0.001) a.pfade = null; }
function pfadeAll(a) {
  const F = a.pfade, n = a.clip ? a.clip.n : a.meta.coords;
  if (F.from.length !== n * 12) { a.pfade = null; return null; }
  const out = F.buf || (F.buf = new Float32Array(n * 12));
  for (let k = 0; k < n; k++) { const m = actorCoordMat(a, k).slice(); out.set(poseBlend(F.from.subarray(k * 12, k * 12 + 12), m, 1 - F.w), k * 12); }
  return out;
}

// The game's actor lighting, exactly as the GTE NCCS ops do it for a lit face (corner flag 1): three flat lights,
// world light matrix 0x800662C0 (libgs GsLIGHTWSMATRIX, beside GsWSMATRIX; measured in the 7/0 save and matching
// the live GTE registers) = rows (0,1845,-3690) (0,1845,3690) (0,-4137,0) / 4096; back colour 0x400 = 0.25; colour
// matrix 0x606 = 0.376 on all nine entries. Per corner: IR_i = max(0, L_i . n_world), colour = 0.25 + 0.376 * sum,
// times the face's colour code (0x80 = 1.0), clamped at 255; the GPU then does texel * colour / 128.
// n_world = actor yaw (RotY, as the game) x part rotation x the corner's normal (4.12). All in game axes.
const GTE_L = [[0, 1845, -3690], [0, 1845, 3690], [0, -4137, 0]].map(r => r.map(v => v / 4096));
function actorGteLight(a, c, m, i, gl, cs, sn) {
  let col = a.mesh.geometry.attributes.color.array;
  if (!(c[14] & 1)) return;                                      // pre-lit face: its own rgb/128, set at load
  if (gl === 'flat') {
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = 1;
    const gc = a.gmix && a.mesh.geometry.attributes.gcol; if (!gc) return;
    col = gc.array;   // and the game's light beside it, for the death's crossfade (fps.js envMixPatch)
  }
  const nx = m[0] * c[4] + m[1] * c[5] + m[2] * c[6], ny = m[3] * c[4] + m[4] * c[5] + m[5] * c[6], nz = m[6] * c[4] + m[7] * c[5] + m[8] * c[6];
  if (cs === undefined) { const y = a.o.rotation.y; cs = Math.cos(y); sn = Math.sin(y); }   // actorPose passes them once
  const wx = (cs * nx + sn * nz) / 4096, wy = ny / 4096, wz = (-sn * nx + cs * nz) / 4096;
  const L0 = GTE_L[0], L1 = GTE_L[1], L2 = GTE_L[2];
  let s = 0;
  s += Math.max(0, L0[0] * wx + L0[1] * wy + L0[2] * wz);
  s += Math.max(0, L1[0] * wx + L1[1] * wy + L1[2] * wz);
  s += Math.max(0, L2[0] * wx + L2[1] * wy + L2[2] * wz);
  const k = 0.376 * s, bk = a.amb;                               // a.amb: the actor's own ambient (rec13.js 800F9B34)
  for (let j = 0; j < 3; j++) col[i * 3 + j] = Math.min(255, Math.floor(c[11 + j] * ((bk ? bk[j] : 0.25) + k))) / 128;
}
// How a clip wraps, decided from the baked frames rather than from the exporter's label.
//
// Root cause found 2026-10-04: the tails below were the exporter's, not the game's. survivor.py read the 70 'TC'
// models' control table from the block's tag word, one word early, so every loop jump landed a key off and the clip
// ended in a two-key ping-pong (VIEWER.md "The clip tails were an off-by-one control table"). Re-exported: those
// models' looping clips are now "loop from 0" (798 of 843 clips) and the repeating tails went from 83 clips / 10267
// frames to 23 / 344, all of them still poses inside the cycle or 2-key loops the data really has. A "loop from 0"
// clip is the game's cycle as it is, so its tail is no longer trimmed (it would cut a real hold); the rest of the
// classification below still runs for every clip.
//
// survivor.py:run_clip calls a clip looping when the GsSEQ player's state repeats, and for most
// clips that fires 4-6 frames from the end. Measured on OBJ_00, those tails are a 2-frame
// oscillation the player settles into AFTER the sequence has ended (clip 2: frame 59 and frame 61
// are byte-identical; clip 27's frame 35 equals frame 31), not a cycle the game replays. Taking
// them literally makes an actor shuffle four frames in place, which is what "they stop moving
// after a few frames" looked like.
//
// A real cycle is visible in the data: the last frame sits about one ordinary step away from the
// first. Clip 4 (walk) is 175 against a mean step of 237 - it wraps to 0 cleanly. Clip 2 (idle) is
// 890 against 364 and clip 27 (attack) is 3064 against 278 - those end and hold. A long reported
// tail is a cycle the detector got right (clip 22: 52 frames), so it is kept.
// Clips end in a short repeating tail, and playing it is what "stuck on a tail" means.
//
// The exporter's "loop from N" label is not used. It was kept for tails of 8 frames or longer, on
// the theory that a long tail is a cycle the detector got right, and that put actors straight back
// on a tail. But the label was pointing at something real: measured on OBJ_01's clip 22, frames
// 54..101 are a strict 4-frame pattern repeated twelve times - d(f, f-4) is exactly 0 across the
// whole suffix - so nearly half the clip is the GsSEQ player idling after the sequence ended. It
// is not a still hold, which is why "it holds its last frame" did not describe it: it twitches.
//
// So the tail is detected directly. The longest suffix that repeats with a period of 1..8 frames
// is trimmed to a single period, and everything after that is dropped. What is left is the real
// animation, and it either wraps to frame 0 or ping-pongs; it never restarts part way in.
// 1.0, not 2.0: a wrap to frame 0 is a hard cut, so it is only allowed when the last frame is
// closer to the first than one ordinary step. Anything looser pops - OBJ_01's clip 22 sat at 1.90
// and the snap was visible. Everything else ping-pongs, which cannot pop by construction.
const CLIP_CYCLE = 1.0;        // last-to-first distance, in units of the clip's own mean step
const CLIP_FLAT = 0.02;        // two frames this close, relative to a step, are the same pose
const CLIP_MAX_PERIOD = 8;
function clipWrap(a) {
  const c = a.clip;
  if (c._wrap) return c._wrap;
  const n = c.n, N = c.frames, s = n * 12, W = new Float32Array(a.bin, c.off, N * s);
  const d = (f, g) => { let t = 0; for (let i = 0; i < s; i++) t += Math.abs(W[f * s + i] - W[g * s + i]); return t / s; };
  let step = 0;
  for (let f = 1; f < N; f++) step += d(f, f - 1);
  step /= Math.max(1, N - 1);
  // trim the repeating tail to one period
  let end = N, period = 0;
  if (step > 0 && c.end !== 'loop from 0') {
    for (let p = 1; p <= CLIP_MAX_PERIOD; p++) {
      let f = N - 1;
      while (f - p >= 0 && d(f, f - p) < CLIP_FLAT * step) f--;
      const run = N - 1 - f;
      // cut the repeating run entirely. Keeping one period left four frames of the twitch in,
      // which still read as not seamless on OBJ_01.
      if (run > 2 * p && run > N - end) { end = f + 1; period = p; }
    }
  }
  if (end > N) end = N;
  const M = end;                                   // frames actually played: 0 .. M-1
  const toStart = M > 1 ? d(M - 1, 0) : 0;
  let w;
  if (M < 3 || !(step > 0)) w = {kind: 'hold', at: M - 1};
  else if (toStart <= CLIP_CYCLE * step) w = {kind: 'cycle', at: 0};
  else w = {kind: 'hold', at: M - 1};
  w.step = step; w.toStart = toStart; w.end = M; w.trimmed = N - M; w.period = period;
  return (c._wrap = w);
}
// Idle looping is a PLACEHOLDER, not the game's behaviour. Most spawn animations are one-shots
// that genuinely end and hold (clipWrap decides that from the frames), and the game leaves the
// actor there until its record asks for the next clip - which is exactly what has not been ported
// for most records yet. A room full of frozen actors is not useful to look at, so while the
// checkbox is on, an actor still standing on its spawn clip plays that clip back and forth instead
// of freezing on the last frame. Ping-pong rather than a jump to frame 0: a one-shot's last frame
// is nowhere near its first (an attack measured 3064 against a mean step of 278), so restarting
// would snap. Nothing is invented - only the order the baked frames are shown in.
let evIdleLoop = true;
setTimeout(() => {
  const c = $('evIdleLoop');
  if (c) { evIdleLoop = c.checked; c.onchange = () => { evIdleLoop = c.checked; }; }
}, 0);
// 198 of the 271 spawns across every room hold rather than cycle, so the freeze is the normal
// case, not an exception. It is not only the spawn clip either: an actor the AI has moved into a
// one-shot state freezes there too, for the same missing-successor reason. So anything alive that
// has run out of frames gets looped; a corpse keeps its last pose.
// A record port's actor (rec*.js, r1cActor: v.recPort) is excluded: its record asks for the next clip itself, and the
// placeholder blend rewound 0x13's death to frame 0 (the drawn clip ends 2 ticks before the record's end key sets
// animStop; the blend then won and reset the frame 6 ticks later). From the fork (re-demo, 2026-10-04).
function evIsIdle(a) { return !a.dead && !a.recPort; }
// survivor.py run_clip: "loop from N" when the game's sequencer state repeats (the clip's own control words jump back;
// 656 of 669 clips), "ends" when every sequence stops. A record actor's clip therefore loops unless its record stops
// it (0x13 800F8C88, 0x16 track mode 0, byte 0: animStop) or asks for the next one. clipWrap's pose test called the
// Licker's crawl (182 frames = its 91-tick cycle baked twice) a hold, and the actor slid on frozen at the last frame.
function clipLoopFrom(c) { if (c._loopFrom === undefined) { const m = /^loop from (\d+)/.exec(c.end || ''); c._loopFrom = m ? +m[1] : -1; } return c._loopFrom; }
// Playback is always FORWARD. The earlier ping-pong removed the seam but played the animation in
// reverse on the way back, which reads as a rewind. Instead, a clip whose last frame does not meet
// its first runs to the end and then cross-fades back to frame 0 over CLIP_BLEND frames, slerping
// each coordinate. That is invented motion - the game does not do it, its record asks for the next
// clip - so it only happens while the placeholder checkbox is on.
const CLIP_BLEND = 6;
// Record-port actors (rec1c.js r1cActor: v.recPort) advance in evAnimLate, registered after the last record host
// (rec0d.js). The game's frame is AI, then the GsSEQ player 8007EC74, then the draw: a commit or a stop (byte 0 /
// track mode 0) the AI makes this frame is drawn this frame. Advancing them here, before their hosts, drew every record
// clip one frame late (fork VM tools/vm/r16hold.js: 0x16 clip 9 at mode 0x10 draws baked frame cf - 1, the viewer drew
// cf - 2) and made a stop land a frame late. Hosts that read v.f in their tick see the same value as before.
gameEvery(() => {
  evActors = evActors.filter(a => a.grp === evGroup);
  // Game mode poses every bound actor from the VM in its own draw (gamevm.js, revPose + actorPose) and hides the rest:
  // stepping and posing them here too cost ~2 ms a tick for nothing (BUGS 38, the profiler, 2/5).
  if (gameDrives()) return;
  // A dormant actor (f14 & 0x8000: +0x29 = 0) is skipped by 800807B4 and its parts never step: the spawn key holds until
  // it wakes (fork VM spawnkeys.js ALL=1: 2/13 walkers 0/2/0, 2/7 zombies 0/84/0, 17/2 objects and 0x20 the same). The
  // viewer used to play its clip while it waited. From the fork (re-demo, 2026-10-05).
  for (const a of evActors) if (a.clip && !a.recPort && !evDormant(a)) evAnimStep(a);
});
function evAnimLate() {
  if (gameDrives()) return;                          // game mode poses the actors itself (above)
  for (const a of evActors) if (a.clip && a.recPort && a.grp === evGroup && a.liveTick !== GCLK.ticks) evAnimStep(a);
  // The frame's draw (8006D874) follows: a dormant actor (+0x29 = 0) is not drawn, and its coordinate 0 gets a world
  // matrix only when a drawn second-list part chains to it (GsGetLwsUnit walks the supers). Of the dormant spawns
  // (2/13 0x13, 2/11 and 11/7 0x16) only record 0x13/0x14's three parts hang on owner coordinates (4 / 10 / 15);
  // the Tyrant's legs are drawn but leave its coordinate 0 at 0, as do 2/7's zombies and 17/2's objects (no parts).
  // Fork VM tools/vm/dormw.js (re-demo, 2026-10-05). rec1c.js r1cRootCapture reads v.wt.
  for (const a of evActors) if (a.grp === evGroup && evDormant(a) && a.e && (a.e.behaviour === 0x13 || a.e.behaviour === 0x14)) a.wt = true;
}
function evAnimStep(a) {
  if (a.zdr && zDrawPend(a)) return;                 // a zombie's clip request still committing (zClip)
  if (a.zl && !a._zdp) {                             // the zombie's live sequencer: 800FCE78's speed, then the pass
    if (a.zlApply) { a.zl.speed(a.zlApply); a.zlApply = 0; }
    a.zl.step();
  }
  let zsh = 0;                                       // 800FCE78's reset lands on this step (zResetArm)
  if (a.zrs && ++a.zrs.row >= a.zrs.R) { zsh = a.zrs.sh; a.zrs = null; }
  {
    const w = clipWrap(a), once = !!a.onceClip && a.onceClip === a.clip, cyc = w.kind === 'cycle' && !once;
    if (a.clip !== a._blendClip) { a.blend = null; a._blendClip = a.clip; }
    if (a.f >= w.end) a.f = w.end - 1;                 // a clip switched under us, or the tail moved
    const fd = !!a.ai && zFootDriven(a);               // NOT THE GAME: the foot lock steps this clip from zMove
    if (fd) zsh = 0; else { a.fr = 0; a.fto = -1; }
    if (a.zlFast && !fd && !a.xb && !a.blend) return;  // 800FCE78's speed-up: drawn after the AI (zLiveDraw)
    if (a.xb) {                                        // zClip's blend in: frame 0 is held while the old pose fades out
      if (++a.xb.i >= a.xb.n) a.xb = null;
      actorPose(a); return;
    }
    if (a.blend) {
      a.blend.i++;
      a.blend.t = a.blend.i / CLIP_BLEND;
      if (a.blend.i >= CLIP_BLEND) { a.blend = null; a.f = 0; }
    }
    else if (a.revPose) { a.held = false; }                                // rec0d drives the pose itself
    else if (a.animStop) { a.held = false; }                               // rec16: track mode 0 (800F8DC8) holds the frame
    else if (fd) { a.held = false; }                                       // the foot lock (zFootStep)
    else if (a.rate && (a.f + 1 < w.end || cyc)) {          // foot-locked walk: rate frames a tick (not the game)
      a.fa = (a.fa || 0) + a.rate;
      let s = Math.floor(a.fa); a.fa -= s;
      while (s-- > 0) { if (a.f + 1 < w.end) a.f++; else if (cyc) a.f = w.at; else { a.fa = 0; break; } }
      a.fr = a.f + 1 < w.end ? a.fa : 0; a.held = false;
    }
    else if (a.f + 1 < w.end) { a.f++; a.held = false; }
    else if (once) { a.f = w.end - 1; a.held = true; }                     // op 0x2E's one-shot: the game's speed 0
    else if (w.kind === 'cycle') { a.f = w.at; a.held = false; }
    // the game's GsSEQ loops; the record stops it. Zombie hosts (a.ai) too: their walk (clip 22, 'loop from 0') went
    // through the idle fade below, and zHeld stopped the body for its 6 frames (3/7 VM f105: the game walks on)
    else if ((a.recPort || a.ai) && clipLoopFrom(a.clip) >= 0) { a.f = clipLoopFrom(a.clip); a.held = false; }
    else if (evIdleLoop && evIsIdle(a) && w.end > 2) { a.blend = {i: 0, t: 0, to: 0}; a.held = false; }
    else { a.f = w.at; a.held = true; }
    // 800FCE78 -> 800F86E4: rframe = 0 in every part, the key in hand ends now; part 1's lost span in baked frames
    for (; zsh > 0; zsh--) { if (a.f + 1 < w.end) a.f++; else if (cyc || (a.ai && clipLoopFrom(a.clip) >= 0)) a.f = cyc ? w.at : clipLoopFrom(a.clip); else break; }
    actorPose(a);
  }
}

// Script cutscene camera (roomscript.camera_tracks: TEST.BIN opcodes 0x37-0x41, 0x5F/0x60). Per frame the game
// applies GsRVIEW2 0x800B41F8 with super = head coordinate 0x800B82F0 (mode 1 of 0x8008D23C): body at pos with
// RotY(yaw), head offset with RotX(pitch), eye = head origin, reference = head (0, 500, -3000).
// Tracks that start from the player's pose (0x37 copies it; no 0x3B before the first frame) begin at the room's
// first arrival point (simulated from there in roomscript.camera_tracks), since the player's position is runtime state.
function camPose(f, off) {
  const [x, y, z, p, yw, hx, hy, hz] = f, a = yw * Math.PI / 2048, b = p * Math.PI / 2048;
  const ry = v => new THREE.Vector3(Math.cos(a) * v.x + Math.sin(a) * v.z, v.y, -Math.sin(a) * v.x + Math.cos(a) * v.z);
  const rx = v => new THREE.Vector3(v.x, Math.cos(b) * v.y - Math.sin(b) * v.z, Math.sin(b) * v.y + Math.cos(b) * v.z);
  const body = new THREE.Vector3(x + off[0], y + off[1], z + off[2]), head = new THREE.Vector3(hx, hy, hz);
  const eye = body.clone().add(ry(head));
  const ref = body.clone().add(ry(head.clone().add(rx(new THREE.Vector3(0, 500, -3000)))));
  const up = ry(rx(new THREE.Vector3(0, -1, 0)));
  return [eye, ref, up];
}

// Script op 0x27 (0x800898EC): coordinate 0x800B8400 t = (x, y, z), rotation (rx, ry, rz), and GsRVIEW2's super =
// 0x800B8400 until op 0x28 (0x80089980) gives it back to the player's head 0x800A8A08. 80078CB4 rebuilds it every
// frame with 80083058 = RotMatrixYZX (RotY * RotZ * RotX) + t; the view is eye = origin, ref = (0, vry 500, -3000) in
// it. Baked as frame[13] = [x, y, z, rx, ry, rz] (tools/bakefix.py).
// GsRVIEW2 vp = (0, vpy, 0) and vr = (0, vry, -3000), both in the coordinate's frame (rec 0x16's 16/10 rise: vpy -3340)
function fixPose(F, off, vry = 500, vpy = 0) {
  const [x, y, z, rx, ry, rz] = F, k = Math.PI / 2048, a = ry * k, b = rx * k, c = rz * k;
  const R = v => {
    const v1 = new THREE.Vector3(v.x, Math.cos(b) * v.y - Math.sin(b) * v.z, Math.sin(b) * v.y + Math.cos(b) * v.z);          // RotX
    const v2 = new THREE.Vector3(Math.cos(c) * v1.x - Math.sin(c) * v1.y, Math.sin(c) * v1.x + Math.cos(c) * v1.y, v1.z);    // RotZ
    return new THREE.Vector3(Math.cos(a) * v2.x + Math.sin(a) * v2.z, v2.y, -Math.sin(a) * v2.x + Math.cos(a) * v2.z);      // RotY
  };
  const eye = new THREE.Vector3(x + off[0], y + off[1], z + off[2]);
  return [eye.clone().add(R(new THREE.Vector3(0, vpy, 0))), eye.clone().add(R(new THREE.Vector3(0, vry, -3000))), R(new THREE.Vector3(0, -1, 0))];
}

// camera mode 2 (0x46 n, TEST 0x8008F... view update): v = RotMatrix of room object n's last coordinate x (0, 0, -1000)
// (0x8002AD4C, no translation); pitch/yaw = look from the origin to v (0x8008A654) written to the player view.
// Object n = section n in load order; its animation restarts at 0x46 (80092D68), so f[11] = frames since 0x46 is the
// timeline position: the start key on the op's frame, each coordinate's bake after its sequence's lead, a child under
// its parent as drawn (catalog_view.js catSecMats; VM 10/4 e1: the camera coordinate's bake frame = f[11] - 1, its
// parent's = f[11]; reading the bake at f[11] ran the camera one frame ahead).
function mode2(f) {
  const g = f.slice(), d = cur && cur.d, sec = d && d.sections && d.sections[f[10]];
  if (!sec) return g;
  const clip = d.clips.find(k => k.clip === sec.clip) || d.clips[0];
  if (!clip) return g;
  const k = sec.base + sec.n - 1, fr = Math.min(f[11], clip.frames - 1), out = [];
  catSecMats(d, new Float32Array(cur.bin, clip.off, clip.frames * clip.n * 12), clip, sec, out, () => f[11], catLoopOf(sec, clip), 1);
  const M = out[k];
  // the game rotates (0,0,-1000); in the exporter's matrices that direction is +column 2 (measured: from the rig's
  // translation it points at all 7 S2/13 0x5B effect positions within 6-18 degrees; -column 2 points away)
  let v = [M[2] * 1000, M[5] * 1000, M[8] * 1000];
  const pk = d.parents[k];
  if (pk >= 0) {   // GsCOORDINATE2 matrix is local: undo the parent's world rotation
    const P = pk >= sec.base && pk < sec.base + sec.n ? out[pk] : new Float32Array(cur.bin, clip.off + (fr * clip.n + pk) * 48, 12);
    v = [P[0] * v[0] + P[3] * v[1] + P[6] * v[2], P[1] * v[0] + P[4] * v[1] + P[7] * v[2], P[2] * v[0] + P[5] * v[1] + P[8] * v[2]];
  }
  const u = a => Math.round(a * 2048 / Math.PI) & 0xFFF;
  g[4] = (u(Math.atan2(v[0], v[2])) + 0x800) & 0xFFF;
  g[3] = u(Math.atan2(v[1], Math.hypot(v[0], v[2])));
  // eye: 8008D23C mode 2 only turns the player's head (8008A654); the view itself is the object's HMD camera block
  // (mode2Cam). This is the fallback for an object without one: the rig's translation as the eye (inferred)
  g[0] = M[9]; g[1] = M[10]; g[2] = M[11]; g[5] = 0; g[6] = 0; g[7] = 0;
  return g;
}

// Op 0x46 [n]'s view when room object n has an HMD camera block: the block's aim camera (GsU_07020100) draws from its
// coordinate's world matrix (eye = t, forward = column 2, screen down = column 1: roll included) at the block's h
// (GsU_07000100), every frame the object is drawn, while 800A8A00 = 0 keeps the player's camera from writing the view;
// op 0x47 gives SetGeomScreen(270) back (8008B940). Timeline as mode2 (catSecMats, f[11] = frames since the op).
// null: no camera block (mode2's head angles then).
function mode2Cam(f) {
  const d = cur && cur.d, sec = d && d.sections && d.sections[f[10]], cam = sec && typeof catCam === 'function' ? catCam(sec) : null;
  if (!cam) return null;
  const clip = d.clips.find(k => k.clip === sec.clip) || d.clips[0];
  if (!clip) return null;
  const out = [];
  catSecMats(d, new Float32Array(cur.bin, clip.off, clip.frames * clip.n * 12), clip, sec, out, () => f[11], catLoopOf(sec, clip), 1);
  const M = out[sec.base + cam.k];
  return M && (M[0] || M[1] || M[2]) ? {M, h: cam.h} : null;
}

// Script particles (0x5B -> 0x800A08FC smoke A / 0x800A0A0C debris B), sheets + frame scripts from fx_sprites.py.
let fxDef = null, fxParts = [];
async function fxLoad() {
  if (fxDef) return fxDef;
  const [j, bin] = await Promise.all([fetch('models/FX_SPRITES.json', {cache: 'no-store'}).then(r => r.json()), fetch('models/FX_SPRITES.bin', {cache: 'no-store'}).then(r => r.arrayBuffer())]);
  j.kinds.forEach(k => {
    k.tex = new THREE.DataTexture(new Uint8Array(bin, k.off, 256 * 256 * 4), 256, 256, THREE.RGBAFormat);
    k.tex.magFilter = k.tex.minFilter = THREE.NearestFilter; k.tex.flipY = false; k.tex.needsUpdate = true;
    if (typeof tpModel === 'function') tpModel('FX_SPRITES_' + k.name, {w: 256, h: 256}, new Uint8Array(bin, k.off, 256 * 256 * 4), k.tex);
  });
  return (fxDef = j);
}
function fxSpawn(e) {
  const [, x, y, z] = e;
  fxDef.kinds.forEach((k, ki) => {
    const scale = ki === 0 ? 128 + Math.floor(Math.random() * 128) : 96 + Math.floor(Math.random() * 64);
    const mat = new THREE.MeshBasicMaterial({map: k.tex, transparent: true, alphaTest: 0.01, depthWrite: false, side: THREE.DoubleSide,
      opacity: k.flags & 0x10 ? 0.5 : 1});   // 0x10 semi-transparent, tpage abr 0 = B/2 + F/2
    const g = new THREE.PlaneGeometry(1, 1), m = new THREE.Mesh(g, mat);
    m.frustumCulled = false; evGroup.add(m);
    fxParts.push({k, m, x, y, z, scale, fi: 0, t: k.frames[0][1], speed: ki === 1 ? 40 + Math.floor(Math.random() * 80) : 0, alive: true});
  });
}
function fxStep() {   // one game frame: 0x800948F0 frame script, 0x800A0B48 fall for B
  for (const p of fxParts) {
    if (!p.alive) continue;
    if (--p.t < 1) { if (++p.fi >= p.k.frames.length) { p.alive = false; continue; } p.t = p.k.frames[p.fi][1]; }
    if (p.k.name === 'B') { p.speed += 4; p.y += p.speed; if (p.y >= 0) p.alive = false; }
  }
  fxParts = fxParts.filter(p => p.alive || (evGroup.remove(p.m), false));
}
function fxDraw() {   // 0x80093E84 (flag 0x400 world placement) + 0x80099304 camera-facing quad +-w*10, +-h*10
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).transformDirection(inv).multiplyScalar(1000);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(new THREE.Matrix4().multiplyMatrices(inv, camera.matrixWorld)));
  for (const p of fxParts) {
    const r = p.k.rects[p.k.frames[p.fi][0]], s = p.scale;
    const sx = (r[2] * s) >> 8, sy = (r[3] * s) >> 8, w = (r[4] * s) >> 8, h = (r[5] * s) >> 8;
    p.m.position.set(p.x + Math.trunc(sx * right.x / 50) - 160, p.y + sy * 20 - 120, p.z + Math.trunc(sx * right.z / 50));
    p.m.quaternion.copy(q); p.m.scale.set(w * 20, h * 20, 1);
    const u0 = (p.k.u + r[0]) / 256, v0 = (p.k.v + r[1]) / 256, u1 = u0 + r[4] / 256, v1 = v0 + r[5] / 256;
    const uv = p.m.geometry.attributes.uv; uv.setXY(0, u0, v0); uv.setXY(1, u1, v0); uv.setXY(2, u0, v1); uv.setXY(3, u1, v1); uv.needsUpdate = true;
  }
}

// Show spawn group gi of room rm (loading its actors once): an exporter-picked cutscene group, or the game's own switch
// (STG17 hook 4, controls.js navStageHook). The sound banks take the new group without a reload (sound.js sndFoeGroup).
async function evSetGroup(rm, gi) {
  if ((rm._gi || 0) === gi) return;
  for (const a of evActors) if (a.rm === rm && !a.meta.id.startsWith('ITEM')) a.o.visible = a.gi === gi, a.lb.visible = a.o.visible && evAnnoOn;
  rm._got = rm._got || {[rm._gi || 0]: true};
  if (!rm._got[gi] && rm.spawn_groups && rm.spawn_groups[gi]) {
    rm._got[gi] = true;
    await Promise.all(rm.spawn_groups[gi].spawns.filter(e => e.model).map(e => evActor(e, rm, gi)));
  }
  rm._gi = gi;
  if (typeof sndFoeGroup === 'function') sndFoeGroup();
  $('evlog').textContent += `
spawn group ${gi} (flag ${rm.spawn_groups[gi].flag})`;
}
// wake: apply the scene's op 0x33 rows (c.wakes [frame, id, value]) at their own scene frames, as the game does (the
// +0x29 write lets 800807B4 update the actor from the next frame: its clip steps, a Tyrant's init loads its legs).
// false where the caller schedules the same rows on the play-mode hook clock (evRunEntryTimed, the kill starters).
// Op 0x63's a2 counts VBlanks, not frames: 0x8008CE2C, the XA volume envelope, runs from the VSync callback 8006F8CC,
// twice a frame at the game's VSync(2) (VM tools/vm/xa65.js). The line is heard for a2 / 2 frames, ramped in over its
// first 16 VBlanks and out over its last 16 (CdMix 80015C98 at k * 16 / 255 of the level 0x800B83EC), then muted.
// Every ripped line ends 0.3-0.6 s before a2 / 60 s. xaVol(n, vb): the volume vb VBlanks after the start.
// Voice levelling (NOT THE GAME, bug list 2026-10-18 item 1): audio/xa_gain.json (tools/xa_gain.py) per line; an
// option 'sndLevel' off = the disc's own levels
let XA_GAIN = null;
fetch('audio/xa_gain.json').then(r => r.ok ? r.json() : null).then(j => { if (j) { XA_GAIN = {}; for (const r of j.lines) XA_GAIN[r[4] + '_' + r[2]] = r[3]; } }).catch(() => {});
const xaGain = (t, c) => (gvmOpt('sndLevel', true) && XA_GAIN && XA_GAIN[t + '_' + c]) || 1;
// Cutscene start crackle (bug list 2026-10-18 item 2): each line was a cold new Audio() at its cue frame (load and decode
// delay, then a start mid-buffer) and its envelope stepped el.volume once a frame (no interpolation in the element:
// a zipper at every step of the 16-VBlank ramp). Now the scene's lines are fetched when it starts (xaPrefetch), each
// plays through a GainNode whose gain glides to the envelope (setTargetAtTime, 8 ms), which can also lift a quiet line.
// Prebuffered with the room (user 2026-10-18 "make sure the voicelines start in time, prebuffer them with the rooms"):
// at a room load the FIRST line of each of its scenes is fetched and decoded to an AudioBuffer (xaRoomPrefetch); a
// scene's start fetches the rest of its lines while the first one plays (xaPrefetch, user: "prefetch the first line and
// load the rest while the first one plays"). A line starts as a buffer source on its cue frame, sample-exact; the
// <audio> element is only the fallback for a line not decoded yet. Files: audio/XA_t_c.ogg (Vorbis q6, 9.2 MB for the
// 91 lines against 69 MB of WAV; the WAVs stay for the tools: loudness_wav.js, xa_gain.py, the editor's waveforms).
const xaUrl = (t, c) => `audio/XA_${t}_${c}.ogg`;
let XA_CTX = null;
const xaPool = new Map(), xaBuf = new Map();   // url -> <audio> (fallback); url -> AudioBuffer | Promise
function xaDecodeCtx() { return (typeof GVM !== 'undefined' && GVM.au && GVM.au.ctx) || XA_DEC || (XA_DEC = new OfflineAudioContext(2, 1, 44100)); }
let XA_DEC = null;
function xaLoad(u) {
  if (xaBuf.has(u)) return;
  const p = fetch(u).then(r => r.ok ? r.arrayBuffer() : Promise.reject(r.status)).then(b => xaDecodeCtx().decodeAudioData(b))
    .then(ab => { xaBuf.set(u, ab); return ab; }).catch(() => { xaBuf.delete(u); });
  xaBuf.set(u, p);
}
function xaRoomPrefetch(d) {
  const want = new Set();
  const scan = c => { const x = ((c && c.snd) || []).find(y => y[1] === 'xa'); if (x) want.add(xaUrl(x[2], x[3])); };
  for (const rm of (d && d.rooms) || []) for (const c of rm.cutscenes || rm.scripts || []) scan(c);
  for (const c of (d && d.cutscenes) || []) scan(c);
  for (const u of xaBuf.keys()) if (!want.has(u) && !(xaBuf.get(u) instanceof Promise)) xaBuf.delete(u);   // the last room's lines go
  for (const u of want) xaLoad(u);
}
// the lines go into the sound node's input (gamevm.js gvm-pcm), so the master limiter holds them and the music together;
// a context of their own only when that node is not up
function xaCtx() { const A = typeof GVM !== 'undefined' && GVM.au; if (A && A.ctx && A.node) { if (A.ctx.state !== 'running' && !(typeof GVM_PAUSE !== 'undefined' && (GVM_PAUSE.on || GVM_PAUSE.menu))) A.ctx.resume().catch(() => {}); return A.ctx; }
  if (!XA_CTX) { try { XA_CTX = new AudioContext(); } catch (e) { return null; } } if (XA_CTX.state !== 'running' && !(typeof GVM_PAUSE !== 'undefined' && (GVM_PAUSE.on || GVM_PAUSE.menu))) XA_CTX.resume().catch(() => {}); return XA_CTX; }
function xaPrefetch(list) { for (const x of list) { const u = xaUrl(x[2], x[3]); xaLoad(u); if (xaPool.has(u) || xaBuf.get(u) instanceof AudioBuffer) continue;
  const el = new Audio(u); el.preload = 'auto'; el.load(); xaPool.set(u, el); } }
function xaStart(t, c) {
  const u = xaUrl(t, c), ab = xaBuf.get(u), A = typeof GVM !== 'undefined' && GVM.au, ctx0 = xaCtx();
  if (ab instanceof AudioBuffer && ctx0) {
    try { const src = ctx0.createBufferSource(), gn = ctx0.createGain(); src.buffer = ab; gn.gain.value = 0;
      src.connect(gn).connect(A && A.ctx === ctx0 && A.node ? A.node : ctx0.destination); src.start();
      return {el: {pause: () => { try { src.stop(); } catch (e) {} }}, g: xaGain(t, c), node: gn, buf: true}; } catch (e) {}
  }
  let el = xaPool.get(u); xaPool.delete(u);
  if (!el) el = new Audio(u);
  const ctx = xaCtx(), x = {el, g: xaGain(t, c), node: null};
  if (ctx) { try { const src = ctx.createMediaElementSource(el), gn = ctx.createGain(); gn.gain.value = 0; const A = typeof GVM !== 'undefined' && GVM.au; src.connect(gn).connect(A && A.ctx === ctx && A.node ? A.node : ctx.destination); x.node = gn; } catch (e) { x.node = null; } }
  if (!x.node) { el.volume = 0; x.g = Math.min(1, x.g); }
  el.currentTime = 0; el.play().catch(() => {});
  return x;
}
function xaSetVol(x, v) {
  if (x.node) x.node.gain.setTargetAtTime(v * x.g, x.node.context.currentTime, 0.008);
  else x.el.volume = Math.min(1, v * x.g);
}
function xaFrames(n) { return Math.max(0, Math.ceil(n / 2)); }
function xaVol(n, vb) {
  const t = n - vb;
  if (t <= 0) return 0;
  if (t < 16) return Math.min(1, t * 16 / 255);
  return vb < 16 ? Math.min(1, vb * 16 / 255) : 1;
}
async function evCutscene(c, rm, wake = true) {   // resolves true when the scene ran to its end, false when a room change ended it
  if (evSeq) return false;
  const me = evSeq = {c};
  const fromPlayer = c.from_player;
  const arr = rm.zones.find(z => z.type === 4);
  const off = [0, 0, 0];   // player-pose tracks are simulated from the arrival point in the exporter
  $('evlog').textContent = `S${rm.stage}/${rm.room} script entry ${c.entry} @0x${c.pc.toString(16)}: ${c.frames.length} frames` +
    (fromPlayer ? `, starts from the player's pose (placed at ${arr ? 'arrival id ' + arr.id : 'origin'})` : '') +
    (c.other.length ? `
non-camera commands taken as instant: ${c.other.map(o => '0x' + o.toString(16)).join(' ')}` : '');
  // spawn list 1 is a flag-gated chain (0x8007467C); the exporter picks the group holding the actors the script's
  // threads drive, i.e. the room as loaded when the event flags for this scene are set
  const gi = c.group || 0;
  await evSetGroup(rm, gi);
  if (me.abort) return false;
  const fovOf = h => 2 * Math.atan(120 / h) * 180 / Math.PI;
  let hNow = 270;   // GTE H: a camera block's GsU_07000100 sets it, op 0x47 sets 270 again
  const w = root.matrixWorld, acts = c.actors || [];
  let ai = 0, fi = 0, fxi = 0, si = 0, xa = null, wi = 0;
  const wks = wake ? c.wakes || [] : [];
  const snd = (c.snd || []).filter(x => x[1] === 'xa'); xaPrefetch(snd);
  // ops 0x57 and 0x06 [sub, n] both run 80086CB0 (0x06 then ends the script's frame; roomscript.py SE06)
  const se = (c.snd || []).filter(x => x[1] === 'se57' || x[1] === 'se06');
  let sei = 0;
  // 0x24 movie n: the engine stops and plays STR movie n full screen at 15 fps (0x800891A4); the cutscene resumes after.
  // fmv/MOV_n.mp4 plays if it has been extracted, otherwise the screen holds black with the movie number for its length.
  const fmv = (c.snd || []).filter(x => x[1] === 'fmv');
  // 0x42 / 0x56 [msg, x, y, n] (0x8008B520): caption msg from the room message block for n + 1 frames, drawn at
  // (x, y) from the screen centre, y up (8007E784 steps each line by -14); x < 0 moves one-line pages 14 further left.
  const cap = (c.snd || []).filter(x => x[1] === 'cap');
  // The caption as the EU game draws it (gvmmsg.js msgCapDraw: the EU font, centred on the longer line, y 63 / 77, the
  // op's JP x / y ignored) with the row's own page clock and placement (cutdoc.js capRow: the cutscene editor's), on a
  // 320x240 canvas over the picture: the editor's view while it is open, else the renderer's 4:3 middle. The monospace
  // text at the op's x / y only when the EU text or the font is not loaded.
  if (typeof msgLoad === 'function') msgLoad();
  const capFit = cv => {
    const v = document.getElementById('ceView');
    if (v && v.offsetParent !== null) {
      if (cv.parentNode !== v) { v.appendChild(cv); cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;image-rendering:pixelated;pointer-events:none;z-index:5'; }
      return;
    }
    if (cv.parentNode !== document.body) { document.body.appendChild(cv); cv.style.cssText = 'position:fixed;z-index:51;image-rendering:pixelated;pointer-events:none'; }
    const r = renderer.domElement.getBoundingClientRect(), k = Math.min(r.width / 320, r.height / 240);
    cv.style.width = 320 * k + 'px'; cv.style.height = 240 * k + 'px';
    cv.style.left = r.left + (r.width - 320 * k) / 2 + 'px'; cv.style.top = r.top + (r.height - 240 * k) / 2 + 'px';
  };
  // 0x22 [stop, seq] (0x80089010): stop >= 0 -> 80012914(stop); seq >= 0 -> 0x80063608 = seq, 80012720(seq) (sound.js)
  const mus = (c.snd || []).filter(x => x[1] === 'mus');
  let mui = 0;
  // 0x2A [obj, dir] (800899A8; roomscript.py ROBJ2A): room object obj's handles back to their start key (80092D68, dir 0)
  // or run backwards from their end key (80092DF8, dir 1), on the op's own frame: the start key shows that frame, the
  // bake's frame 0 follows after the start key's length (catalog_view.js catSegs / models/RESTART_LEADS.json; VM
  // scratchpad robj2a.js)
  const robj = (c.snd || []).filter(x => x[1] === 'robj');
  let rbi = 0;
  // 0x0E [bank, flag, mode] (800881D4; roomscript.py ROW0E): set / clear / toggle a flag on the op's own frame, so the
  // stage code keyed on it runs when the game's does (2/7: flag 0xA6 on frame 111 moves the slid-up door panel into the
  // room OT, controls.js navRobjOt). The flags box keeps it after the scene, as the game's flags do.
  const flg = (c.snd || []).filter(x => x[1] === 'flag');
  let fgi = 0;
  // 0x2B / 0x2C [id] (80089B34 / 80089BB8; roomscript.py HOLD2B): hold / release the actor with spawn id id (evHold)
  const hold = (c.snd || []).filter(x => x[1] === 'hold' || x[1] === 'free');
  let hdi = 0;
  let cpi = 0, cp = null;
  // ops 0x43 / 0x4C / 0x4D: the stills and the full-screen box (scrFrame above)
  const scr = (c.snd || []).filter(x => x[1] === 'aex' || x[1] === 'box' || x[1] === 'spr');
  let sci = 0, scSpr = null, scBox = null;
  scr.forEach(x => x[1] === 'aex' && scrTim(x[2]));
  // the viewer's camera before a fixed or script view took it: given back when the view ends (2/4 e0's second shot
  // ends at fi 207 and the player's view returns, VM tools/vm/cam24.js f214), not left on the last shot
  let camSave = null;
  const camBack = () => {
    camera.fov = 40; camera.up.set(0, 1, 0); camera.updateProjectionMatrix(); controls.enabled = true;
    if (camSave) { camera.position.copy(camSave.p); controls.target.copy(camSave.t); controls.update(); camSave = null; }
  };
  let fmi = 0, mv = null;
  // player-start scenes re-run their camera from where the player actually stands (camreplay.js); the baked
  // frames assumed the arrival point (or the origin) and 0x67 / 0x3D aim at absolute positions from there
  const live = c.start && c.cam && evPlayer && evPlayer.data === evData
    ? camReplay(c, [evPlayer.x, evPlayer.y, evPlayer.z, evPlayer.yaw]) : null;
  // One scene frame per game tick (gameclock.js), the first on the tick after the call: the game steps its script
  // threads once a frame in the same loop as the AI (800807B4), so an actor that keeps running through a scene stays in
  // step with it (4/5: the crocodile's entry 8 is called by its AI on VM f360 and bake frame 0 is f361; tools/vm/croc45.js
  // + the bake: 279 / 292 frames of camera and letterbox equal). Was a fixed 30 fps wall clock beside the room's
  // game-mode rate. An FMV's frames stay on the wall clock (the bake counts them at 30 fps; the engine stops for it).
  let kt = GCLK.ticks + 1, tw = performance.now();
  await gclkUntil(kt);
  // The scene moves the player (c.cam 'set' = op 0x3D's place-and-look, 'mv' walks, 'la' look-ats): with the view on the
  // player's head (frame[9] 0, no fixed view) the game shows the head at the moved pose, frame[0..7] (camPose). The
  // viewer gave the camera back to where it was before the scene instead: 3/15 (ROOM_3_37B) entry 1 ends its HMD camera
  // at bake frame 966 (game F954, VM tools/vm/bugs29/b29shot.js) with the player put at the door (-4000, 2925), and the
  // game's frames show the door from then on; the viewer showed the pre-scene view of the table to the scene's end
  // (BUGS 29). In play mode (the camera is the player) the player then stays at the scene's last pose.
  let moved = false, pv = false, P0 = null;
  for (const f0 of c.frames) {
    if (me.abort) break;
    const f = live ? live[fi].concat(f0.slice(5)) : f0;
    me.fi = fi;   // the playing frame (evSeq.fi), for tools sampling a scene
    if (!P0) P0 = f.slice(0, 5);
    else if (!moved && f.slice(0, 5).some((v, i) => v !== P0[i])) moved = true;
    while (fmi < fmv.length && fmv[fmi][0] <= fi) {
      const x = fmv[fmi++]; mv = {end: fi + x[3]};
      $('evlog').textContent += `
FMV ${x[2]} (${x[3] / 2} frames at 15 fps, ${(x[3] / 30).toFixed(1)} s)`;
      const v = document.createElement('video'); v.autoplay = true;
      if (typeof fmvPick === 'function') fmvPick(`MOV_${x[2]}`, -1).then(u => { v.src = u; }); else v.src = `fmv/MOV_${x[2]}.mp4`;   // gamevm.js: no burned-in Japanese under English lines
      v.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;background:#000;z-index:50;object-fit:contain';
      v.onerror = () => { v.removeAttribute('src'); v.poster = ''; };
      document.body.appendChild(v); mv.el = v;
      if (typeof fmvSubs === 'function') fmvSubs(v, `MOV_${x[2]}`, 51);   // gamevm.js, NOT THE GAME (BUGS 6)
    }
    if (mv && fi >= mv.end) { mv.el.remove(); mv = null; }
    while (cpi < cap.length && cap[cpi][0] <= fi) {
      const x = cap[cpi++], t = typeof x[10] === 'string' ? x[10] : (rm.texts || [])[x[2]];   // x[10]: an edited text
      if (mv && mv.el && mv.el.dataset.fmvSubs === '1') continue;   // the movie's own subtitles draw this line (fmvSubs): once
      if (cp) cp.el.remove();
      const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
      if (typeof msgCapDraw === 'function' && msgCapDraw(cv.getContext('2d'), rm.stage, rm.room, x, fi)) {
        capFit(cv); cp = {el: cv, row: x, start: fi, end: fi + x[5] + 1, pg: []};
        continue;
      }
      const el = document.createElement('div');
      el.textContent = t != null ? t : `[caption ${x[2]}]`;
      el.style.cssText = `position:fixed;z-index:51;left:${50 + x[3] / 3.2}%;top:${50 - x[4] / 2.4}%;transform:translate(-50%,-50%);` +
        'color:#fff;font:15px monospace;white-space:pre-wrap;max-width:40%;text-shadow:0 0 3px #000,0 0 3px #000;pointer-events:none';
      // 8008B520 splits the text into pages at every second line break and shows page
      // (n - left) / (n / pages) as the countdown runs, so a long caption turns its pages evenly
      const ln = (t || '').split(String.fromCharCode(10)), pg = [];
      for (let k = 0; k < ln.length; k += 2) pg.push(ln.slice(k, k + 2).join(String.fromCharCode(10)));
      document.body.appendChild(el); cp = {el, start: fi, n: x[5], pg, end: fi + x[5] + 1, pt: x.length > 6 ? x[6] : 0, pn: x.length > 6 ? x[7] : x[5]};
    }
    if (cp && cp.row && cp.el.isConnected) { const g = cp.el.getContext('2d'); g.clearRect(0, 0, 320, 240); msgCapDraw(g, rm.stage, rm.room, cp.row, fi); capFit(cp.el); }
    if (cp && cp.pg.length > 1) {
      // pt / pn: a caption the cutscene editor split keeps the paging clock of the one it came from (cutdoc.js
      // cutSplit; the game's rows have neither and page over their own n)
      const left = Math.max(cp.pn - (cp.pt + fi - cp.start), 0), per = Math.max(1, Math.trunc(cp.pn / cp.pg.length));
      cp.el.textContent = cp.pg[Math.min(cp.pg.length - 1, Math.trunc((cp.pn - left) / per))];
    }
    if (cp && fi >= cp.end) { cp.el.remove(); cp = null; }
    while (sci < scr.length && scr[sci][0] <= fi) {
      const x = scr[sci++];
      if (x[1] === 'aex') await scrAex(x[2]);
      else if (x[1] === 'spr') scSpr = [x, fi];
      else scBox = [x, fi, x[3]];
    }
    if (scSpr && fi >= scSpr[1] + Math.max(1, scSpr[0][11])) scSpr = null;
    if (scBox && fi >= scBox[1] + Math.max(1, scBox[0][5])) scBox = null;
    if (scBox) scBox[2] = Math.min(255, Math.max(0, scBox[2] + scBox[0][4]));
    scrFrame(scSpr, scBox, fi);
    // 0x63 a0 a1 a2: XA track a0 channel a1 (audio/XA_a0_a1.wav, xa_rip.py) for a2 VBlanks (xaVol above)
    while (si < snd.length && snd[si][0] <= fi) {
      const x = snd[si++];
      if (xa) xa.el.pause();
      // NOT THE GAME (BUGS 3, option xaFull): XA_RUN (gvmworker.js) lets a line the script's window cuts short finish
      const w = { '4_0': [150, 277] }[x[2] + '_' + x[3]], full = document.getElementById('xaFull');
      const n = w && x[4] === w[0] && (!full || full.checked) ? w[1] : x[4];
      xa = Object.assign(xaStart(x[2], x[3]), {start: fi, n, end: fi + xaFrames(n)});
    }
    if (xa && fi >= xa.end) { xa.el.pause(); xa = null; }
    if (xa) xaSetVol(xa, xaVol(xa.n, 2 * (fi - xa.start)));
    while (mui < mus.length && mus[mui][0] <= fi) { const x = mus[mui++]; if (typeof sndOp22 === 'function') sndOp22(x[2], x[3]); }
    // 80086CB0 on the sound worker's libsnd (gvmworker.js 'op57': sub 0 bank 0, 2 the room bank (slot 6), 4 voice n
    // off, 5 80080F68 on voice 16, 6 slot 2 if 0x80063F70 >= 0, 0x8000 | b the bank of the first actor with behaviour b)
    // when the worker holds this scene's room; otherwise subs 2 / 6 from sfx_rip.py's wavs (note 60), the rest silent
    while (sei < se.length && se[sei][0] <= fi) {
      const x = se[sei++];
      if (typeof SND !== 'undefined' && SND.ready && SND.key === rm.stage + '/' + rm.room && typeof sndOp57 === 'function'
          && !(typeof GVM !== 'undefined' && GVM.on)) { sndOp57(x[2], x[3]); continue; }
      if (x[2] !== 2 && x[2] !== 6) continue;
      const fn = x[2] === 2 ? `SE_6_${rm.stage}_${rm.room}_${x[3]}` : `SE_2_${x[3]}`;
      new Audio(`audio/${fn}.wav`).play().catch(() => {});
    }
    while (hdi < hold.length && hold[hdi][0] <= fi) evHold(rm, hold[hdi++]);
    while (fgi < flg.length && flg[fgi][0] <= fi) { const x = flg[fgi++]; evFlagOp(x[2], x[3], x[4]); }
    while (rbi < robj.length && robj[rbi][0] <= fi) {
      const x = robj[rbi++], s = cur && cur.kind === 'cat' && cur.d && cur.d.sections && cur.d.sections[x[2]];
      if (s && s.kind && typeof catPlayOnce === 'function') catPlayOnce(s.id, !!x[3]);
    }
    // op 0x46 [n] restarts room object n as well (80092D68; mode2 reads the same timeline from f[11])
    if (f[9] === 2 && f[11] === 0) {
      const s = cur && cur.kind === 'cat' && cur.d && cur.d.sections && cur.d.sections[f[10]];
      if (s && s.kind && typeof catPlayOnce === 'function') catPlayOnce(s.id);
    }
    // stage hooks the entry calls mid-scene (controls.js), before the view: the game runs the scripts, then rebuilds
    // the view (80078CB4) in the same frame
    if (typeof navCutFrame === 'function') navCutFrame(rm, c, fi);
    // op 0x27's fixed view, a stage hook's fixed view (navCamFix: 16/7 hook 1), or the script camera (0x37..0x38);
    // else the viewer's own camera
    const hf = !f[13] && typeof navCamFix === 'function' ? navCamFix(rm) : null;
    pv = moved && !f[13] && !hf && !f[9];
    if (f[13] || hf || f[9] || pv) {
      const mc = !f[13] && !hf && f[9] === 2 ? mode2Cam(f) : null;
      if (mc && mc.h) hNow = mc.h; else if (f[9] !== 2) hNow = 270;
      const [e, r, u] = f[13] ? fixPose(f[13], off) : hf ? fixPose(hf.F, off, hf.vry) : mc ? hmdCamPose(mc.M) : camPose(f[9] === 2 ? mode2(f) : f, off);
      if (!camSave) camSave = {p: camera.position.clone(), t: controls.target.clone()};
      camera.fov = fovOf(hNow); camera.updateProjectionMatrix(); controls.enabled = false; viewCentre = null;
      camera.position.copy(e.applyMatrix4(w)); controls.target.copy(r.applyMatrix4(w));
      camera.up.copy(u.transformDirection(w)); controls.update();
    } else if (typeof navHmdMat === 'function' && navHmdMat(navView)) {
      // a stage's HMD camera block is the view (controls.js navView.cam)
      if (!camSave) camSave = {p: camera.position.clone(), t: controls.target.clone()};
      navHmdView();
    } else if (!controls.enabled) camBack();
    // f[8] = op 09's full-screen box (0x800A5CAE), f[12] = the op 01/0x20 letterbox (tools/bakefix.py split them).
    // nav.lboxHold: a stage script's bars still held over the scene (17/1: entry 2 runs inside STG17's op 01 bars)
    $('fade').style.transition = 'none'; $('fade').style.opacity = f[8] / 255;
    lboxSet(Math.max(f[12] || 0, (typeof nav !== 'undefined' && nav.lboxHold) || 0));
    while (wi < wks.length && wks[wi][0] <= fi) { const x = wks[wi++]; evWakeRow(rm, x[1], x[2]); }
    while (ai < acts.length && acts[ai][0] <= fi) actorSet(acts[ai++], rm);
    if (c.fx && c.fx.length) {
      if (!fxDef) await fxLoad();
      if (me.abort) break;
      while (fxi < c.fx.length && c.fx[fxi][0] <= fi) fxSpawn(c.fx[fxi++]);
      fxStep(); fxDraw();
    }
    if (typeof faceCutFrame === 'function') faceCutFrame(c, rm, fi);   // NOT THE GAME: animated faces (faces.js)
    fi++;
    // an FMV: against the wall clock, not a fixed 33 ms per frame (the per-frame work used to add ~0.7 ms each frame)
    if (mv && fi < mv.end) { tw += 1000 / 30; await new Promise(res => setTimeout(res, Math.max(0, tw - performance.now()))); kt = GCLK.ticks; }
    else { kt++; await gclkUntil(kt); tw = performance.now(); }
  }
  if (!me.abort) while (hdi < hold.length) evHold(rm, hold[hdi++]);   // a release on the thread's last op (frame = length)
  if (typeof faceReset === 'function') faceReset();                    // the faces back to the game's texels
  if (xa) xa.el.pause();
  if (mv) mv.el.remove();
  if (cp) cp.el.remove();
  scrFrame(null, null);
  if (me.abort) camSave = null;   // the new room placed the camera; only the scene's fov / up / lock are undone
  if (pv && typeof play !== 'undefined' && play.on) camSave = null;   // the player stays where the scene put him (above)
  camBack();
  $('fade').style.opacity = 0;
  lboxSet((typeof nav !== 'undefined' && nav.lboxHold) || 0);
  if (evSeq === me) evSeq = null;
  // stage code gated on no scene running (0x800B87C8 == 0: controls.js navRobjHidden, 2/7's panel) sees the end now
  if (cur && cur.kind === 'cat' && typeof catShowFrame === 'function') catShowFrame();
  return !me.abort;
}
// Script ops 0x2B / 0x2C [id] (0x80089B34 / 0x80089BB8): the actor whose +0x850 == id (80089AC0, the first in the
// table): 0x2B saves +0x316 in +0x858 and sets mode 4, 0x2C puts +0x858 back. 800807B4 still calls the AI, and the
// records run their sub-state bodies only in modes 1..3 (rec1c.js actors: Mode), so a held record stands; a zombie's
// mode 4 is 800FC534 (ai.mode4: stands, faces). VM 4/5 (B's entry 6): A held f452..f756, z 8879 throughout. (From the
// demo fork's tools/hold_fork.py, sync 2026-10-11.)
function evHold(rm, x) {
  const a = evActors.find(v => v.id === x[2] && v.rm === rm && v.gi === (rm._gi || 0));
  if (!a) return;
  const P = typeof bodyPort === 'function' ? bodyPort(a) : null;
  if (P) { if (x[1] === 'hold') { P.Mode858 = P.Mode; P.Mode = 4; } else P.Mode = P.Mode858 | 0; }
  if (a.ai) { if (x[1] === 'hold') { a.ai.mode858 = !!a.ai.mode4; a.ai.mode4 = true; } else a.ai.mode4 = !!a.ai.mode858; }
}
// Cutscene screen ops (roomscript.py SCR4D; VIEWER.md "Cutscene stills"): op 0x43 [n] uploads AEX.DAT record n's TIM
// (models/aex, tools/aex_export.py) into a VRAM copy; op 0x4D (8008D60C) [cmode, kind, x, y, cx, cy, tpage, dx, dy, n]
// fills the block 0x800B7FB0 and for n frames (1 if n <= 0) moves it by (dx, dy) and sets bit 1; op 0x4C (8008D51C)
// [mode, level, step, n] for n frames steps level by step (clamped 0..255) and sets bit 0. 8008D23C draws and clears the
// bits each frame: bit 1 one or two GsSPRITEs (u, v 0; texel 0 clear; the second 256 right, w - 0xC0, tpage + +0xC8),
// bit 0 a 320 x 240 GsBOXF grey level, semi-transparent rate 2 - mode (0 subtract, 1 add, 2 average): sorted after the
// sprites on the same OT slot, so it is drawn over them. Subtract is shown as black at level / 255, like the letterbox.
const SCR = {vram: new Uint16Array(1024 * 512), gen: 0, tim: {}, blk: {w: 256, h: 192, c8: 2}, cv: null, box: null, key: ''};
const scrTim = n => SCR.tim[n] || (SCR.tim[n] = fetch(`models/aex/AEX_${n}.tim`).then(r => r.ok ? r.arrayBuffer() : null).catch(() => null));
async function scrAex(n) {
  const b = await scrTim(n);
  if (!b) return;
  const dv = new DataView(b), fl = dv.getUint32(4, true);
  let p = 8;
  const put = q => {
    const x = dv.getUint16(q + 4, true), y = dv.getUint16(q + 6, true), w = dv.getUint16(q + 8, true), h = dv.getUint16(q + 10, true);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) SCR.vram[((y + j) & 511) * 1024 + ((x + i) & 1023)] = dv.getUint16(q + 12 + (j * w + i) * 2, true);
    return dv.getUint32(q, true);
  };
  if (fl & 8) p += put(p);
  put(p);
  SCR.gen++;
}
function scrEls() {
  if (SCR.cv) return;
  const cv = SCR.cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
  cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:48;pointer-events:none;display:none';
  const bx = SCR.box = document.createElement('div');
  bx.style.cssText = 'position:fixed;inset:0;z-index:49;pointer-events:none;display:none';
  document.body.append(cv, bx);
}
// a = the op's ten arguments, k = its frame (0 = the first)
function scrSprite(a, k) {
  const [cm, kind, x, y, cx, cy, tp, dx, dy] = a;
  let one = kind;
  if (kind === 0 || kind === 1) SCR.blk = {w: 256, h: 192, c8: 2};
  else if (kind === 2) { SCR.blk = {w: 128, h: 128, c8: 2}; one = 0; }
  else if (kind === 3) { SCR.blk = {w: 256, h: 192, c8: 4}; one = 1; }
  const n = (one & 1) + 1, X = x + (k + 1) * dx, Y = y + (k + 1) * dy, mode = cm & 3;
  const key = [SCR.gen, mode, tp, cx, cy, SCR.blk.w, SCR.blk.h, SCR.blk.c8, n].join();
  const ctx = SCR.cv.getContext('2d');
  if (SCR.key !== key) {
    SCR.key = key;
    SCR.img = [];
    for (let i = 0; i < n; i++) {
      const w = SCR.blk.w - i * 0xC0, h = SCR.blk.h, t = (tp & 0x1F) + i * SCR.blk.c8, tx = (t & 15) * 64, ty = (t >> 4 & 1) * 256;
      const im = new ImageData(Math.max(1, w), Math.max(1, h)), d = im.data, V = SCR.vram;
      for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
        const row = ((ty + v) & 511) * 1024;
        let c;
        if (mode === 2) c = V[row + ((tx + u) & 1023)];
        else {
          const hw = V[row + ((tx + (mode ? u >> 1 : u >> 2)) & 1023)];
          const ix = mode ? hw >> ((u & 1) * 8) & 0xFF : hw >> ((u & 3) * 4) & 15;
          c = V[(cy & 511) * 1024 + ((cx + ix) & 1023)];
        }
        if (!c) continue;
        const o = (v * w + u) * 4;
        d[o] = (c & 31) << 3; d[o + 1] = (c >> 5 & 31) << 3; d[o + 2] = (c >> 10 & 31) << 3; d[o + 3] = 255;
      }
      const c2 = document.createElement('canvas'); c2.width = im.width; c2.height = im.height; c2.getContext('2d').putImageData(im, 0, 0);
      SCR.img.push(c2);
    }
  }
  SCR.img.forEach((c2, i) => ctx.drawImage(c2, 160 + X + i * 256, 120 + Y));
}
// one scene frame: spr / box = the op rows running on frame fi ([row, its first frame, level])
function scrFrame(spr, box, fi) {
  if (!spr && !box) { if (SCR.cv) { SCR.cv.style.display = 'none'; SCR.box.style.display = 'none'; } return; }
  scrEls();
  SCR.cv.getContext('2d').clearRect(0, 0, 320, 240);
  SCR.cv.style.display = spr ? '' : 'none';
  if (spr) scrSprite(spr[0].slice(2), fi - spr[1]);
  SCR.box.style.display = box ? '' : 'none';
  if (box) {
    const m = (2 - box[0][2]) & 3, L = box[2], g = m === 3 ? L >> 2 : L;
    SCR.box.style.background = m === 2 ? '#000' : `rgb(${g},${g},${g})`;
    SCR.box.style.mixBlendMode = m === 1 || m === 3 ? 'plus-lighter' : 'normal';
    SCR.box.style.opacity = m === 2 ? L / 255 : m === 0 ? 0.5 : 1;
  }
}
// Script ops 0x01 / 0x20 (0x800B7F78 system, 0x800867F8): level 0x800B7F7C written into two TILEs 0x62, 320x24 at
// (-160,-120) and (-160,96), subtractive (DR_MODE tpage 0xC0 = abr 2) - the cutscene LETTERBOX, 24/240 of the
// height top and bottom; 248 = black bars. Measured tools/vm/fadeprims.js 16/9 f60. Not a full-screen fade.
function lboxSet(L) {
  for (const id of ['lboxT', 'lboxB']) { const e = $(id); if (e) e.style.opacity = Math.min(255, L) / 255; }
}

const _loadCat = loadCat;
// evFrom: the room a door left (evRun), for the load switches that test the previous stage / room (STG15 800EFA30:
// 0x800B405C == 15 and 0x800B3FC8 == 2 -> entry 7). A room picked from the list has no previous room here (null).
let evFrom = null;
loadCat = async function (id) { if (!evRun.door) evFrom = null; if (await _loadCat(id) === false) return false; await evLoad(id); };
// a built-in model (viewer.js loadModel: Tyrant, Hypnos) is no room: what evLoad's evClear does for a catalog actor, plus
// evGen so a room load still fetching its events drops out instead of rebuilding them around the model
if (typeof modelLeaveRoom !== 'undefined') modelLeaveRoom.push(() => {
  evGen++; evClear(); evFrom = null;
  const L = $('events'); if (L) L.innerHTML = '';
  const s = $('eventsSum'); if (s) s.textContent = 'events';
});

// event flags 0x80063750 (bit n = 0x80000000 >> n%32 of word n/32, 0x8008FD9C / 0x8008FDF0), from the flags field
// Wake conditions: bank 4 is the plain number in the flags box; other banks are "b:n" (bank 3 flag 64 = "3:64"),
// a held item is "i<id>" (op 0x26 - 2/7's Activation Disk is "i52").
const evTok = () => ($('evFlags') ? $('evFlags').value : '').split(/[ ,]+/).filter(Boolean);
const evCond = (b, n) => b === 4 ? evFlag(n) : evTok().includes(b === 'item' ? 'i' + n : b + ':' + n);
const evFlag = n => ($('evFlags') ? $('evFlags').value : '').split(/[ ,]+/).filter(Boolean).map(Number).includes(n);
// op 0x0E (800881D4): mode 0 set, 1 clear, 2 toggle; bank 4 is the plain number, other banks "b:n" (evCond). The box's
// onchange (evLoad) is not fired: the room stays loaded, as in the game (its spawn list is read at the room's load).
function evFlagOp(b, n, mode) {
  const el = $('evFlags'); if (!el) return;
  const k = b === 4 ? String(n) : b + ':' + n, toks = evTok(), on = b === 4 ? evFlag(n) : toks.includes(k);
  const want = mode === 0 ? true : mode === 1 ? false : !on;
  if (want === on) return;
  el.value = want ? toks.concat(k).join(' ') : toks.filter(t => (b === 4 ? Number(t) !== n : t !== k)).join(' ');
}
function evGateOpen(z) {   // 0x8008E1AC
  if (z.flag < 0) return true;
  return z.flag & 0x4000 ? evFlag(z.flag & 0x3fff) : !evFlag(z.flag);
}
// Type a zone's lines out the way the game's message box does: one glyph at a time, a blank line
// between pages (0xFF00), and a second click finishes the current line instead of waiting.
let evSayTimer = null, evSayFull = '';
// Anything that prints at the player types itself out here: a room examine point (its script's
// opcode 0x05 messages), an item pickup ("You've obtained <name>.") or a locked door's refusal.
// The item names and the door lines are fixed strings in the European TEST.BIN, not room data -
// see re-decomp/notes/room-messages.md.
function evSay(z, rm, say) {
  const box = $('evsay');
  if (!box) return;
  if (typeof GVM !== 'undefined' && GVM.on) return;    // game mode: the game's own code draws its messages
  const lines = say ? say.lines
                    : (z.messages || []).map(m => m.text || `[message ${m.index}: no text in the European build]`);
  const head = say ? say.head : `S${rm.stage}/${rm.room} script ${z.id}`;
  const body = lines.join('\n\n- - -\n\n');
  if (evSayTimer && evSayFull === body) {            // already typing this one: finish it now
    clearInterval(evSayTimer); evSayTimer = null; box.textContent = head + '\n\n' + body; return;
  }
  clearInterval(evSayTimer); evSayFull = body; box.style.display = 'block';
  let i = 0;
  box.textContent = head + '\n\n';
  evSayTimer = setInterval(() => {
    box.textContent = head + '\n\n' + body.slice(0, ++i);
    if (i >= body.length) { clearInterval(evSayTimer); evSayTimer = null; }
  }, 22);
}

function evTrigger(z, rm, auto) {
  if (auto && !evGateOpen(z)) return;
  if ((z.messages || []).length) evSay(z, rm);
  if (!evGateOpen(z)) $('evlog').textContent += `
(trigger ${z.id} gate closed in game state; run forced)`;
  // STG12 room 2's control panel (zone id 1, gate flag 150 clear): its script sets 150 and runs the bed's slide
  // (controls.js navBed12, script command 800F16DC)
  if ((rm.stage | 0) === 12 && (rm.room | 0) === 2 && z.id === 1 && evGateOpen(z) && typeof navFlagSet === 'function' &&
      !(typeof GVM !== 'undefined' && GVM.on)) navFlagSet(150);
  const c = (rm.cutscenes || []).find(c => c.entry === z.id);
  const d = c && (c.doors || [])[0], t = d && rm.transitions.find(t => t.index === d[2]);
  if (t) evRun(t, rm);                       // script 0x13/0x15/0x66 a0 = transition record
  else if (c) { evCutscene(c, rm).then(ok => { if (ok) evWake(rm, z.id); }); return; }
  else $('evlog').textContent = `trigger id ${z.id}: script entry ${z.id} has no simulated frames`;
  evWake(rm, z.id);
}

const ray = new THREE.Raycaster();
renderer.domElement.addEventListener('dblclick', e => {
  // Viewer mode only. In game mode and gameplay mode two quick shots are a double click, and the ray from the mouse
  // then picked the viewer's examine points: "S12/10 script 3 This appears to be a patient's X-ray photo." and the
  // cutscene simulator's log typed out over the game (user report 2026-10-04).
  if ((typeof GVM !== 'undefined' && GVM.on) || (typeof fps !== 'undefined' && fps.on) || (typeof play !== 'undefined' && play.on) || document.pointerLockElement) return;
  if (!evPick.length || !$('evShow').checked) return;
  ray.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -e.clientY / innerHeight * 2 + 1), camera);
  const h = ray.intersectObjects(evPick)[0];
  if (!h) return;
  const u = h.object.userData;
  if (u.say && u.say.lines) evSay(null, u.rm, u.say);     // item bubble or a door's refusal line
  if (u.take && typeof navTake === 'function') navTake(u.take.rm, u.take.id);
  else if (u.say) evSay(u.z, u.rm);                        // zone examine point
  else if (u.z) evTrigger(u.z, u.rm);
  if (u.t) evRun(u.t, u.rm);
});
$('evShow').onchange = () => { if (evGroup) evGroup.visible = $('evShow').checked; };

// Walkable player marker (I/K forward/back, J/L turn) so proximity triggers fire as in the game.
// 0x8007A11C, once a frame while no script/door runs: for each zone with |dx|,|dz| <= 1000 and XZ distance < radius,
// 0x8007A340 facing test; pass -> handler 0x800A38BC[type] once (latch 0x800A1AD0 until the player leaves or turns).
let evPlayer = null, evLatch = -1;
const evKeys = {};
setTimeout(() => { if ($('evFlags')) $('evFlags').onchange = () => {
  if (!cur || !cur.d) return;
  evLoad(cur.d.id);              // the spawn list changes with the group: sound.js sndFoeTick sees the new key and reloads
  if (cur.kind === 'cat' && typeof catShowFrame === 'function') catShowFrame();   // load poses (CAT_LOAD_POSE)
}; }, 0);
addEventListener('keydown', e => { evKeys[keyOf(e)] = true; });
addEventListener('keyup', e => { evKeys[keyOf(e)] = false; });
function evFacingBlocked(z, p) {           // 0x8007A340: 1 = does not fire
  if (z.half_angle === 0x800) return false;
  const d = Math.abs(p.yaw - ((z.yaw + 0x800) & 0xfff));
  if (((d - 0x601) & 0xffff) > 0x3fe) return true;     // 0x8007A30C
  const ray = a => [p.x + Math.round(Math.sin(a * Math.PI / 2048) * 100), p.z + Math.round(Math.cos(a * Math.PI / 2048) * 100)];
  const side = (q) => (q[1] - p.z) * (z.x - p.x) - (q[0] - p.x) * (z.z - p.z);   // 0x8007C740
  // game needs side(yaw+half) > 0 and side(yaw-half) < 0; with forward (sin, cos) in viewer space the signs come out
  // mirrored (measured on S2/13 trigger 1 facing it: -1/+1), so the rays are taken in the mirrored order
  const r1 = ray((p.yaw - z.half_angle) & 0xfff), r2 = ray((p.yaw + z.half_angle) & 0xfff);
  return !(side(r1) > 0 && side(r2) < 0);
}
const EV_PLAYER_CONE = false;   // the green player-marker cone (user: removed)
function evPlayerTick() {
  if (!evData || !evGroup) { if (evPlayer) evPlayer.m.visible = false; return; }
  if (!evPlayer || evPlayer.data !== evData) {
    // rooms[0] is not always the room with the arrival points - 5 of the 7 multi-room files start
    // with a room that has none, and the cone then spawned at the world origin, outside the level.
    let a = null;
    for (const rm of evData.rooms) { a = (rm.zones || []).find(z => z.type === 4); if (a) break; }
    if (!a) a = {x: 0, y: 0, z: 0, yaw: 0};
    const m = new THREE.Mesh(new THREE.ConeGeometry(200, 600, 12), new THREE.MeshBasicMaterial({color: 0x40ff40}));
    evPlayer = {data: evData, m, x: a.x, y: a.y, z: a.z, yaw: (a.yaw + 0x800) & 0xfff};
  }
  const p = evPlayer;
  if (p.m.parent !== evGroup) evGroup.add(p.m);
  p.m.visible = EV_PLAYER_CONE;   // the player (IJKL, triggers, AI) still runs; only its green cone is not drawn
  const gvm = typeof GVM !== 'undefined' && GVM.on;          // game-code mode: the game moves the player (gamevm.js)
  const hold = gvm || (typeof navHold === 'function' && navHold());   // a stage event's player hold (controls.js)
  if (!hold && evKeys['j']) p.yaw = (p.yaw - 0x40) & 0xfff;
  if (!hold && evKeys['l']) p.yaw = (p.yaw + 0x40) & 0xfff;
  const sp = hold ? 0 : evKeys['i'] ? 60 : evKeys['k'] ? -60 : 0, a = p.yaw * Math.PI / 2048;
  p.x += Math.round(Math.sin(a) * sp); p.z += Math.round(Math.cos(a) * sp);
  p.m.position.set(p.x, p.y - 300, p.z); p.m.rotation.set(-Math.PI / 2, 0, 0); p.m.rotation.order = 'YXZ'; p.m.rotation.y = a;
  if (evSeq || hold) return;
  for (const rm of evData.rooms) (rm.zones || []).forEach((z, i) => {
    const key = `${rm.stage}/${rm.room}/${i}`, dx = p.x - z.x, dz = p.z - z.z;
    const inside = Math.abs(dx) <= 1000 && Math.abs(dz) <= 1000 && Math.floor(Math.hypot(dx, dz)) < z.radius;
    if (!inside) { if (evLatch === key) evLatch = -1; return; }
    if (evFacingBlocked(z, p)) { if (evLatch === key) evLatch = -1; return; }
    if (evLatch !== -1) return;
    evLatch = key;
    if (z.type === 2 || z.type === 3) { $('evlog').textContent += `\nplayer entered trigger id ${z.id}`; evTrigger(z, rm, true); }
  });
}
gameEvery(evPlayerTick);


// Zombie AI (ENEMPROG record 0x00, spawn behaviour < 0x0B), re-decomp/notes/enemy-ai.md section 4, driven by the player
// marker. Ported: state 1 sub-state 4 (FUN_800FA828 distance bands, once-per-band rolls, 16-frame dwell, patience),
// the attack token (FUN_800F8628), the frontal cone (FUN_800F8924, half-angle 0x28*11) and the hunt steering
// (sub-state 3 -> FUN_8007FB08). Animation requests (0x80080B60/BC0/C54) set the clip id directly.
// Collision is the engine's (navSlide, FUN_80023454); record 0x00 has no avoidance routine of
// its own - every caller of the wall probe FUN_800F812C is in record 0x0B.
// Not ported: grabs 11/12 (need a player body), hit/death 6-8 (no weapon).
// ---------------------------------------------------------------------------------------------
// Sub-state 6, the bullet hit reaction. Record 0x00's handler is FUN_800FAD74, a phase machine on
// +0x31C:
//
//   phase 0  pick the reaction. r = actor[0x85E] - 6. r > 0x29 takes the generic path below;
//            otherwise dispatch through the 42-entry table at 0x800F8374. That table has only
//            nine distinct arms, and 0x800FAF4C - which is the generic path - covers 31 of the
//            42 codes, so most reactions are "knocked back and recover".
//   generic  +0x31C = 2, and if the knockback timer 800FDFBC[0x14] is zero set it to 20. Then
//            dispatch on the hit KIND, actor[0x32B + hit], through the 8-entry table at
//            0x800F841C - which has two arms: kinds 0, 1, 6, 7 go one way and 2, 3, 4, 5 the
//            other, and the only difference is the sign of the magnitude.
//   phase 1  the knockback itself, once per frame:
//              actor[0x87C] += actor[0x378] * DFBC[0x14];      // vx
//              actor[0x884] += actor[0x380] * DFBC[0x14];      // vz
//              DFBC[0x14] -= 2;  <1 -> clamp to 0, zero the velocity, phase++
//            so it decays 20, 18, 16 ... over ten frames, and the shared mover consumes the
//            velocity each frame through the wall slide.
//   phase 3  wait on FUN_800F8728(actor, 1, 1), the animation.
//
// The direction +0x378/+0x380 has no writer anywhere in the dump because it is not assigned - the
// two table arms call FUN_80083164(actor + 0x1C4, actor + 0x378, DFBC[0x10] / 100), the same
// yaw-to-vector helper the walk uses, so the knockback runs along the actor's OWN FACING, forward
// for hit kinds 0/1/6/7 and backward for 2/3/4/5.
//
// Which hit is reacted to, when several are pending: FUN_800F9474 scans the up-to-four queued
// hits and takes the one with the smallest +0x33A. It also overrides the reaction to 0x12 when
// the struck part's state (+0x39A) is 7, 8, 9 or 10 - the limb states.
const ZKNOCK_T0 = 20, ZKNOCK_DECAY = 2, ZKNOCK_SCALE = 1 / 100;
const ZKIND_BACK = new Set([2, 3, 4, 5]);        // 0x800F841C: kinds 0,1,6,7 -> 800FAFB8 (+len = BACKWARD),
                                                 // kinds 2,3,4,5 -> 800FAFEC (backward)
// THE ARM TABLE IS BIASED BY 6. 800FAD74 phase 0 computes (short)(+0x85E - 6) and only dispatches
// 0x800F8374 when that is <= 0x29; anything else goes straight to phase 2 with the timer at 20 and
// runs the hit-KIND handler instead. So the 42 entries cover reaction codes 6..47, not 0..41 - an
// earlier pass here read the table unbiased and had every arm attributed to the wrong code.
//
// What an arm actually does is choose the knockback MAGNITUDE. 800F9474 (the hit selector) sets
// the base in DFBC[0x0C] from the distance to the player - 1000 under 5001 units, 200 over 10000,
// and it keeps its previous value in between - and clears DFBC[0x10]. The arm then scales base
// into DFBC[0x10]:
//
//   codes 6, 10   800FAF14   DFBC[0x10] += base / 2          (signed halve)   -> phase 1
//   codes 7, 11   800FAEE8   DFBC[0x10] += base                               -> phase 1
//   codes 8, 12   800FAE9C   DFBC[0x10] += base * 6 / 5       (120%)          -> phase 1
//   code  32      800FAE68   DFBC[0x10] = 500                 (absolute)      -> phase 1
//   code  15      800FAE08   no magnitude. If u16[+0x1D4+0x16] - u16[+0x1D4+0x18] < 120 go to
//                            phase 2; else set +0x368 = -384 if it is not already set.
//   code  17      800FAE28   the same with the threshold at 152
//   code  23      800FAE5C   +0x368 = -384 unconditionally, phase 2
//   code  21      800FAE84   calls 800F8E20 and returns WITHOUT touching +0x31C at all
//   31 others     800FAF4C   phase 2 flat, magnitude untouched
//
// and codes 0x10..0x13 never reach the arms: the selector's `code >= 0x10` path sets
// +0x0C = 0 and +0x368 = (0x800FD9E0[code] == 0 ? -384 : +384) - which is -384, +384, +384, -384
// for 16, 17, 18, 19 - and returns code | 0x8000. Those are the turn-in-place reactions. Index 20
// onward in that table is already the next table (pointers), so the path is bounded to four codes.
//
// Phase 1, 800FAD74, integrates it. Note the velocity ACCUMULATES and the timer is shared state:
//   +0x87C += +0x378 * T;  +0x884 += +0x380 * T;  T -= 2;
//   if (T < 1) { T = 0; DFBC[0x10] = 0; +0x87C = +0x884 = 0; +0x31C++ }
// with +0x378/+0x380 built by 80083164(+0x1C4, &dir, DFBC[0x10] / 100) - the actor's OWN facing,
// negated for the backward kinds. So a close-range 100% hit is 1000/100 = 10 units per unit of
// timer, 200 units on the first frame, and about 1100 units of shove over the ten frames.
const ZKNOCK_BASE_NEAR = 1000, ZKNOCK_BASE_FAR = 200;
const ZKNOCK_NEAR = 5001, ZKNOCK_FAR = 10000;
const ZTURN_OFF = 384;                            // 0x180
const ZTURN_CODE = {16: -ZTURN_OFF, 17: ZTURN_OFF, 18: ZTURN_OFF, 19: -ZTURN_OFF};
// reaction code -> how the arm scales the base. null = no knockback, straight to phase 2.
function zKnockMag(code, base, prev) {
  if (code === 6 || code === 10) return prev + ((base / 2) | 0);
  if (code === 7 || code === 11) return prev + base;
  if (code === 8 || code === 12) return prev + Math.trunc(base * 6 / 5);
  if (code === 32) return 500;
  return null;
}
// 800F9474, re-read from the clean per-record dump (the flat one was truncated and the first port
// was wrong three ways). Input is the CURRENT clip +0x85E, not the spawn code:
//   clips 0-5,0x14,0x1B,0x1C,0x1F,0x26-0x29: roll 80011558; 0 -> row 4, 1..20 row 0, 21..25 row 2,
//                                           26..30 row 3, >=31 row 4; fallback code 2
//   clips 6,8,0xC,0x15: return the clip itself (caller restarts it); 0xD: return 0x19
//   clips 7,10,11: row 4, code 0;   anything else: row 4, code = the clip
// idx = row*4 + 2*(struck part state +0x39A in 7..10) + (hit kind +0x32B in 2..5), table 800FD9E0.
// idx < 16: code = table[idx], +0x368 = 0, base DFBC[0xC] = 1000 (<=5000) / 500 (<=10000) / 200.
// idx >= 16 (row 4): base 0, +0x368 = table[idx] ? +384 : -384, and 800F92CC RESTORES the old
// sub-state - the zombie does not flinch at all, it only swings its walk offset.
const ZSEL_TABLE = [21,21,21,21, 8,12,12,8, 7,11,11,7, 6,10,10,6, 0,1,1,0];
const ZSEL_ROLL = new Set([0,1,2,3,4,5,0x14,0x1B,0x1C,0x1F,0x26,0x27,0x28,0x29]);
// +0x85E, the committed clip, which 800F9474 / 800F9700 / 800F922C read and 80080BC0 compares with: a request made
// earlier in the same tick (zClip names it in a.clip at once, the clip still playing waits in a.zdr until the commit) has
// not reached it (diff00.js 3/7 HIT: a head kill on the tick the knock-back asked for clip 8 took 8's collapse 0x8009,
// where the game, still on 0x20, went to the headless walk).
function zClip85E(a) { const c = a.zdr ? a.zdr.clip : a.clip; return c ? c.clip : -1; }
function zSelect(a, kind, partState, dist) {
  if (a.ai && a.ai.f1000) return {code: 0x20};   // +0x320 & 0x1000 (the recoil): 0x20 at once, the base left as it is
  const cur = Math.max(0, zClip85E(a));
  let row = 4, code;
  if (ZSEL_ROLL.has(cur)) {
    const r = gameRand() & 0xFF;
    row = r === 0 ? 4 : r <= 20 ? 0 : r <= 25 ? 2 : r <= 30 ? 3 : 4;
    code = 2;
  } else if (cur === 6 || cur === 8 || cur === 0xC || cur === 0x15) return {code: cur};
  else if (cur === 0xD) return {code: 0x19};
  else if (cur === 7 || cur === 10 || cur === 11) code = 0;
  else code = cur;
  const idx = row * 4 + ((partState >= 7 && partState <= 10) ? 2 : 0) + (ZKIND_BACK.has(kind) ? 1 : 0);
  if (idx < 16) return {code: ZSEL_TABLE[idx], base: dist > ZKNOCK_FAR ? 200 : dist > 5000 ? 500 : 1000, turnOff: 0};
  return {code, flinchless: true, base: 0, turnOff: ZSEL_TABLE[idx] ? ZTURN_OFF : -ZTURN_OFF};
}
// Record 0x00's sound wrappers: 800F8598(a, id) = 80081104(a, 2, id) and 800F85FC(a, b, c) = 80081990(a, 2, b, c) on
// the common bank (slot 2); 800F8560(a, id) / 800F85BC(a, b, c) the same on the actor's voice bank, slot
// +0x84E + 3 + scratch +0x90. Scratch +0x90 = +0x314 & 1 (the init 800FC7B4), and +0x314 is the actor's spawn slot:
// the spawner TEST.BIN 80074980 stores room_enemy_count (0x800AF840) into it and counts every entry of the group, so
// the even and odd entries of the spawn list speak with the two voice variants (80081320 binds them to bank+3 /
// bank+4). voice: the voice bank; b given: the positional 80081990 form (b, c) = (id, b). Played by the sound box
// (sound.js sndFoe), not in game mode.
function zSnd(a, voice, id, b) {
  if (typeof sndFoe !== 'function' || typeof sndFoeList !== 'function') return;
  const L = sndFoeList(), k = L && a.e ? L.list.indexOf(a.e) : -1;
  if (k < 0) return;
  sndFoe(a, id, b === undefined ? undefined : [id, b], voice ? -2 - (k & 1) : 2);
}
// 800FA054, after every hit, for behaviours 0-2, 4-6, 8-10 (3 and 7 have no table): per struck part a roll would
// sever or break it (800F9F88) and every roll that passes plays 800F8598(actor, 0xE). Part state 3 / 4: rand < 0x20,
// else a second rand < 0x10; state 0 (the head): always, while scratch +0x1C is 0.
// The sever is compiled out: 800F9F88(actor, part, kind, list) walks {kind, actor byte to clear, effect} triples up
// to a -1 and, per match, clears the byte (hides the piece), plays 0xE again and spawns the effect (8009980C on the
// part's coordinate +0x3BC). Its three lists (0x800FD9D4 / D8 / DC, one word apart) are each a lone -1 in ENEMPROG
// (re-decomp/records/enemprog_00.bin) and nothing writes them, so it never matches and returns 0: no part comes off,
// the part state stays, scratch +0x1C stays 0. Only this sound is left of it.
// Only for a part whose damage +0x330 is not 0 (play.js leaves 800FA224's value in ai.dmg330; unset: a hit from
// elsewhere, not gated). It walks the whole +0x324 queue: play.js playApplyHits leaves [part state, damage] per
// part 800FA224 got to in a._parts (a piercing shot queues several); without it, the one part ps.
function zSeverSnd(a, ps) {
  const b = a.e ? a.e.behaviour : -1;
  if (b < 0 || b > 10 || b === 3 || b === 7) return;
  for (const [st, v] of a._parts || [[ps, a.ai ? a.ai.dmg330 : undefined]]) {
    if (v === 0) continue;
    if (st === 3 || st === 4) { if ((gameRand() & 0xFF) < 0x20 || (gameRand() & 0xFF) < 0x10) zSnd(a, false, 0xE); }
    else if (st === 0) zSnd(a, false, 0xE);
  }
}
// A hit that does not kill. The tick 800FD180 plays 800F8598(actor, 7) for the pending hit, then 800F92CC rolls
// (rand & 0xFF) < 0x99 for 800F8560(actor, 0), the voice, BEFORE 800F9474 rolls the reaction (zReact); then 800FA054.
function zHit(a, kind, partState) {
  zSnd(a, false, 7);
  if ((gameRand() & 0xFF) < 0x99) zSnd(a, true, 0);
  const r = zReact(a, kind, partState);
  zSeverSnd(a, partState);
  return r;
}
function zReact(a, kind, partState) {
  const ai = a.ai || (a.ai = {sub: 4, ph: 0, band: 0, rolled: 0, dwell: 0, pat: 200, yaw: (a.e.yaw + 0x800) & 0xfff, attack: false});
  const p = evPlayer;
  // 800F9474 reads 8007FDEC, the +0x868 distance (ai.d868, zRootTick), for the knock base
  const d = Number.isFinite(ai.d868) && ai.d868 < 1e9 ? ai.d868 : p ? Math.floor(Math.hypot(p.x - a.o.position.x, p.z - a.o.position.z)) : 0;
  if (ai.attack) zPly.ctl = 1;                    // 80081E94: the token's 0x20000 cleared, the controls back
  ai.attack = false;
  const sel = zSelect(a, kind, partState, d);
  // 800F9474 writes the knock base, scratch +0xC. The band machine's near roll is its own word, scratch +0x18 (800FA828
  // is its only reader and writer: 800FA8BC / 800FA8EC), which a hit leaves alone; the viewer had both in one field and
  // re-rolled the near roll after every hit (tools/vm/diff00.js s3_7: scratch +0xC 0 and +0x18 1 on zombie 0ad8 from
  // f269 on).
  // Row 4 (800F96B0) writes only the base (0) and +0x368; the table rows (800F963C) clear +0x10, set the base and
  // +0x368 = 0; the recoil's 0x20 (+0x320 & 0x1000) returns before both (diff00.js 8/3 HIT: +0x10 kept at 500).
  if (sel.flinchless) { ai.base = 0; ai.turnOff = sel.turnOff; ai.react = sel.code; return sel.code | 0x8000; }
  ai.sub = 6;                                     // 800F92CC: +0x316 = 2, +0x318 = 6 (+0x360, the dwell, is left as it is)
  const react = sel.code;
  ai.react = react;
  if (sel.base !== undefined) { ai.base = sel.base; ai.turnOff = sel.turnOff; ai.mag = 0; }
  ai.knockSign = ZKIND_BACK.has(kind) ? 1 : -1;
  // the request (80080C54) commits two ticks later with the phase reset: 800FAD74's phase 0 runs on the commit tick
  // (zKnockTick) and computes the shove there
  ai.ph = 0;
  ai.vx = 0; ai.vz = 0;
  // 800F92CC: 80080C54(actor, 6, code, 4) restarts the reaction clip (the code IS the clip id), but a code equal to the
  // committed clip +0x85E goes through 80080BC0(actor, 6, code), which requests nothing: the clip runs on and phase 0
  // runs on the next tick (it was forced, restarting the clip with a 2-tick commit)
  const id = a.meta.clips.some(c => c.frames && c.clip === react) ? react : 8;
  if (id !== zClip85E(a)) zClip(a, id, 4, true);
  return react;
}
// record 0x00's sub-state 6 clips, the three the animation requests name
const ZHIT_CLIP = {0x12: 14};
function zKnockTick(a) {
  const ai = a.ai;
  if (!ai || ai.sub !== 6) return false;
  // Measured in the VM (tools/vm/shove.js s3_7 801f1c60, the recoil at f975, no wall; dir (-5, -2)): the request tick
  // and the one after run no record tick (the skipped frame), phase 0 runs on the commit tick (f977), and the velocity
  // is zeroed on the commit tick and the mode / 16 (at least 1) blend ticks after it (800FC108's tail, ci == srcii), so
  // phase 1's T = 20 step (f978) is lost; T = 18..4 move (f979-f986, 90, 80 .. 20 units in x: dir * T exactly), and
  // T = 2 is lost to phase 1's own reset of the velocity. 474 units measured, 5.4 * 88 predicted. Phase 3 (clip 8,
  // requested f1004): no tick f1005, T = 20 and 18 lost on f1006 / f1007, T = 16..2 move (f1008-f1015).
  if (zFrame < (ai.commitAt || 0)) return true;
  const rc = a.clip ? a.clip.clip : -1;
  // the clip-end sounds, cued ahead (zCueEnd): 0x19 / 0x2F -> 0x10 and phase 3's 8 -> 0xE both play 800F8598(2) as
  // they switch
  if ((rc === 0x19 || rc === 0x2F || (ai.ph === 3 && rc === 8)) && zCueEnd(a, 'q6')) zSnd(a, false, 2);
  if (ai.ph === 0) {
    // 800FAD74 phase 0 (no shove this tick), on the committed clip +0x85E: the size +0x10 from the base +0xC (zKnockMag:
    // clips 6 / 10 half, 7 / 11 whole, 8 / 12 6/5, 0x20 500 flat) and phase 1, else phase 2; clip 23 sets +0x368 = -0x180
    // (15 / 17 only past a part-0 key span: OPEN); the timer +0x14 = 20 if it is 0; then by the hit zone +0x32B
    // 80083164(+0x1C4, +0x378, +-size / 100) the direction, and +0x852 = 0. This ran in zReact at the request before,
    // the same values two ticks early (tools/vm/diff00.js s3_7 f539 / f541: the game's scratch +0x10 / +0x14 / +0x378
    // change on the commit tick).
    const m = zKnockMag(rc, ai.base | 0, ai.mag | 0);
    if (m !== null) ai.mag = m;
    if (rc === 23) ai.turnOff = -ZTURN_OFF;
    if (!ai.knock) ai.knock = ZKNOCK_T0;
    // integer division: base 500 / 2 = 250 shoves 2 a step, not 2.5
    const kv = evRotv2(0, (ai.yaw - 0x800) & 0xfff, 0, -Math.trunc((ai.mag || 0) / 100) * (ai.knockSign || -1));   // whole units (3/7 VM f603)
    ai.kdx = kv.X; ai.kdz = kv.Z;
    ai.t852 = 0;
    ai.ph = m !== null ? 1 : 2;
    return true;
  }
  const held = zFrame <= (ai.blendEnd || 0);
  // +0x87C += +0x378 * T; +0x884 += +0x380 * T; T -= 2. The mover 8007FCFC applies the velocity and zeroes it the
  // same frame, so each frame's shove is dir * T.
  const shove = (reset) => {
    let vx = ai.kdx * ai.knock, vz = ai.kdz * ai.knock;
    ai.knock -= ZKNOCK_DECAY;
    if (ai.knock < 1) { ai.knock = 0; ai.mag = 0; if (reset) vx = vz = 0; }
    if (held || (!vx && !vz)) return;
    const st = bodySlide(a, a.o.position.x, a.o.position.z, vx, vz);
    a.o.position.x = st.x; a.o.position.z = st.z;
  };
  ai.vx = ai.vz = 0;
  if (ai.ph === 3) {
    // 800FAD74 phase 3 (after clip 8): at its end mode 1, +0x320 &= ~0x1000, 80080BC0(actor, 4, 0xE) and 800F8598(actor,
    // 2); the shove decays on either way (no velocity reset at T < 1 here). s3_7: 0x20 -> 8 at f570, 8's end f587 -> 0xE,
    // then zTick's clip arm: 0xE -> 0xF (f629) -> the walk (f688).
    // (+0x360, the band machine's dwell, is not touched: sub-state 4's phase 0 clears it; diff00.js s3_7 f587)
    if (zClipDone(a)) { ai.sub = 4; ai.ph = 0; ai.f1000 = false; zClip(a, 0xE, 0x180); }   // 800F8598(2): cued above
    if (ai.knock > 0) shove(false);
    return true;
  }
  if (ai.ph === 1) {
    shove(true);                                   // at T < 1: T = 0, DFBC[0x10] = 0, the velocity zeroed, phase 2
    if (!ai.knock) ai.ph = 2;
    if (!zClipDone(a)) return true;                // 800F8728(actor, 1, 1)
  }
  // (+0x368, ai.turnOff, is not the yaw: see zTail368. It was added to +0x1C6 here, a permanent 0x180 turn the game
  // never makes.)
  // phase 2, and phase 1 at its clip's end: back() (LAB_800FB0C0). T = 0. Clip 0x20 (the recoil) on a frame part 1's key
  // is its start + 10 (DFBC[0x94][0x20] + 10; three ticks long at mode 4) and rand < 0xCC: 80080C2C(actor, 8, 4), T = 20,
  // phase 3 - the stagger back. Otherwise at the clip's end: +0x320 &= ~0x1000; the falls 0x19 / 0x2F go on with
  // 80080BC0(actor, 4, 0x10) and 800F8598(actor, 2) - clip 0x10, which zTick's get-up arm takes on to 0x11 and the walk;
  // any other with +0x374 = 1, mode 1, 80080BC0(actor, 4, 800F922C(800F9CE4((rand & 1) | 2))).
  ai.knock = 0; ai.mag = 0;
  const cc = a.clip ? a.clip.clip : -1;
  if (cc === 0x20 && zTiRel(a) === 10 && (gameRand() & 0xFF) < 0xCC) {
    zClip(a, 8, 4); ai.react = 8; ai.knock = ZKNOCK_T0; ai.ph = 3;   // react: the committed clip (a death now collapses from 8)
    return true;
  }
  if (zClipDone(a)) {
    ai.sub = 4; ai.ph = 0; ai.f1000 = false;
    if (cc === 0x19 || cc === 0x2F) zClip(a, 0x10, 0x180);              // 800F8598(2): cued above
    else { ai.f374 = 1; zClip(a, zRemapClip(a, zPickClip(a, (gameRand() & 1) | 2)), 0x180); }
  }
  return true;
}

// ---------------------------------------------------------------------------------------------
// Sub-state 7, death. FUN_800132CC dispatches (**(code **)(&LAB_800f843c + actor[0x31C] * 4))()
// guarded by +0x31C < 5, so it is a five-phase machine: 800fb30c, 800fb374, 800fb3c8, 800fb470,
// 800fb488. Read out of the record; every phase below is what the arm actually does.
//
//  ph0 800FB30C  800F90DC(actor) is a per-record veto hook and record 0x00's returns 0 flat, so
//                the standard death always runs: hp +0x31E = -1; if DFBC[0xA8] == 0,
//                8008063C(actor, actor[0x850]) is the kill hook: it acts only for a dying Tyrant
//                (record 0x16 / 0x17), handing it the hidden ammo drop (events.js evDropPickup),
//                so for a zombie it only sets the kill bit (0x800636F0) and counts 0x80063BE0.
//                (Corrected: an earlier reading had it alert the room's other actors; the flag-0x10
//                records it walks are the ITEM table 0x800B8888, not actors.)
//                then 8009980C(actor, 1, 0, 0, 2) spawns effect 2. Tail: +0x320 |= 4, +0x31C++.
//  ph1 800FB374  waits on 800F8728(actor, 1, 1) - the current animation finishing. Then, ONLY for
//                reaction code 25, 80080B60(actor, 26) requests clip 26. Every other code gets
//                800F8598(actor, 0) instead, which is FUN_80081104(actor, 2, 0) -> 80080EEC, the
//                distance-attenuated SOUND player, not an animation. Correction to the earlier
//                note in VIEWER.md: the other codes do not pick a death clip at all; they simply
//                let the sub-state 6 reaction clip they are already playing run out and lie there.
//  ph2 800FB3C8  +0x31C++, then on the reaction code +0x85E: codes 8 and 18 roll 80011558 and on
//                (rand & 0xff) < 127 call 80080C2C(actor, 18, 2); codes 12 and 19 do the same with
//                clip 19. Any other code: nothing. Then +0x320 |= 2. So the second collapse clip
//                is a coin flip and only two pairs of codes have one.
//  ph3 800FB470  +0x320 |= 0x4001, +0x31C++.
//  ph4 800FB488  jr ra. The corpse rests on its last frame.
//
// 80080C2C(actor, clip, flags) is the animation request: +0x85C = 1 (pending), +0x860 = clip,
// +0x8B0 = flags, +0x862 = 0, +0x320 &= ~0xC. 80080B60(actor, clip) is the same with flags 0x180,
// or flags 1 when the clip id carries bit 0x8000.
const ZDIE_COLLAPSE = {8: 18, 18: 18, 12: 19, 19: 19};
// The killing hit. 800F92CC (the pending hit): 800FA224 takes the damage and on a kill sets mode 3 / sub-state 7;
// then, in the same call, 800F9700 picks the death clip from the committed clip (+0x85E) and the struck part, and
// the request goes out at once: code | 0x8000 -> 80080C54(actor, +0x318, code & 0x7FFF, 4), else 80080BC0(actor,
// +0x318, code) (mode 0x180). So the death starts on the frame of the hit. The viewer used to keep the old clip and
// let phase 1 wait for its end: a zombie shot dead mid-walk walked on to the end of the walk clip.
//   800F9700 on (+0x85E - 8): clips 8, 18, 19, 37, 47 -> 0x8009; 9, 21 -> the clip itself; 12, 16, 17, 23 -> 0xD;
//   13 -> 0x1A; 14, 15, 24 -> 9; 35, 36 -> 0x800D. Any other clip: the struck part's state (+0x39A of the part in
//   the hit list's entry with the largest damage - the loop compares each entry with the next, as 800F9474):
//     0 (the head) -> mode 1, sub-state 9, code 3: the headless walk (zHeadTick)
//     1 -> 8 for zones 0, 1, 6, 7, else 0xC;  2, 7..10 -> 0x800B
//     3, 4 -> 0x800B unless (rand & 0xFF) < 0x20; then sound 0xE and a roll < 0xCC: zones 0, 1, 6, 7 -> 0x8006
//             (else 0x800A), zones 2..5 -> 0x800A (else 0x8006)
//     anything else falls into the "clip itself" arm.
// The zone (+0x32B) stands in as the hit kind, as zSelect does (ZKIND_BACK = zones 2..5).
function zDeathSelect(a, kind, ps) {
  const cur = Math.max(0, zClip85E(a)), back = ZKIND_BACK.has(kind);
  switch (((cur - 8) << 16) >> 16) {
    case 0: case 10: case 11: case 0x1D: case 0x27: return 0x8009;
    case 1: case 0xD: return cur;
    case 4: case 8: case 9: case 0xF: return 0xD;
    case 5: return 0x1A;
    case 6: case 7: case 0x10: return 9;
    case 0x1B: case 0x1C: return 0x800D;
  }
  switch (ps) {
    case 0: return {head: true, code: 3};
    case 1: return back ? 0xC : 8;
    case 2: case 7: case 8: case 9: case 10: return 0x800B;
    case 3: case 4: {
      if ((gameRand() & 0xFF) > 0x1F) return 0x800B;
      zSnd(a, false, 0xE);                         // 800F8598(actor, 0xE)
      const r = (gameRand() & 0xFF) < 0xCC;
      return back ? (r ? 0x800A : 0x8006) : (r ? 0x8006 : 0x800A);
    }
  }
  return cur;
}
// kind / partState: the hit (play.js). Without them (a kill from elsewhere) the old behaviour: sub-state 7 on the
// current clip.
function zDie(a, kind, partState) {
  const ai = a.ai || (a.ai = {sub: 7, ph: 0, yaw: (a.e.yaw + 0x800) & 0xfff});
  // (the knock timer, scratch +0x14, is left as it is: diff00.js 0/0 HIT f870, 18 after a kill in phase 3)
  ai.sub = 7; ai.ph = 0; ai.attack = false; a.rate = 0; ai.vx = ai.vz = 0;
  a.dead = true;
  if (!(ai.hp <= 0)) ai.hp = 0;                    // the shot took +0x31E to <= 0 (zDeathPre's clip-11 test reads it)
  if (partState === undefined) return ai;
  // the pending hit's 800F8598(actor, 7) (800FD180), then 800FA224 on the kill: a struck head (part state 0) plays
  // 800F8598(actor, 0xE) first; every kill 800F85BC(actor, 6, 1), the death voice
  zSnd(a, false, 7);
  if (partState === 0) zSnd(a, false, 0xE);
  zSnd(a, true, 6, 1);
  const u = zDeathSelect(a, kind, partState);
  if (typeof u === 'object') {                     // +0x316 = 1, +0x318 = 9, then 80080BC0(actor, 9, 3)
    ai.sub = 9; ai.react = u.code; if (u.code !== zClip85E(a)) zClip(a, u.code, 0x180, true);   // 80080BC0: none on clip 3
    zSeverSnd(a, partState);
    return ai;
  }
  ai.react = u & 0x7FFF;                           // the committed clip, read by phases 1 and 2
  // 80080C54 always requests; 80080BC0 not the clip +0x85E it plays
  if (u & 0x8000) zClip(a, u & 0x7FFF, 4, true); else if (u !== zClip85E(a)) zClip(a, u, 0x180, true);
  zSeverSnd(a, partState);
  return ai;
}
// Sub-state 9, the headless walk: table B 800FB518 (table A's entry 800FB510 is an empty jr ra).
//   ph0: 8008063C (the kill hook), DFBC[0xA8] = 1, hp -1, timer +0x852 = 60, +0x35C = 0, ph 1 - and on into ph1
//   ph1: timer--; when it was 1: mode 3, 80080BC0(actor, 7, +0x35C ? 8 : 0x15): sub-state 7 on clip 0x15.
//        Every frame: 80083164(+0x1C4, velocity, +0x866) - it walks on along its facing at its own speed.
// +0x866 is 800FCD5C's distance-scaled speed (zSpeed). Nothing in record 0x00 sets +0x35C non-zero that the viewer
// models, so the collapse is clip 0x15.
// It is table B[9] of mode 1 (800FC108), so zTickBody runs it like any other sub-state: after the commit wait, with
// 800FC108's dust, mover and groan around it (it ran on its own before: no commit wait, no dust or groan, +0x866 from
// evPlayer's hypot; diff00.js 0/2 HIT=..,870:300:0:0). +0x35C is the band machine's word (ai.rolled). The last tick
// requests the collapse and still sets the velocity.
function zHeadTick(a) {
  const ai = a.ai;
  if (!ai || ai.sub !== 9) return;
  if (!ai.ph) { ai.hp = -1; ai.t852 = 60; ai.rolled = 0; ai.ph = 1; }
  else if (ai.ph !== 1) return;
  const t = ai.t852; ai.t852 = t - 1;
  if (t === 1) { ai.sub = 7; ai.ph = 0; ai.react = ai.rolled ? 8 : 0x15; zClip(a, ai.react, 0x180); }   // +0x316 = 3, 80080BC0(actor, 7, ..)
  const v = evRotv2(0, (ai.yaw - 0x800) & 0xfff, 0, zSp866(a));   // 80083164(+0x1C4, +0x87C, +0x866)
  ai.vx = v.X; ai.vz = v.Z;
}
// 800FC398, mode 3 (dying), runs BEFORE the sub-state bodies and switches on the playing clip +0x85E. Clips 8, 9, 12,
// 13, 18, 19, 21, 26 (and 11 while hp > 0) run the bodies; dead in clip 11: once part 1's ti passes the clip's start
// + 15, 80080C2C(12, 8); clip 14 / 16 / any other: at the end marker 800F8728(1, 1), 80080B60(9 / 13 / 12). Those
// clips run no body, so sub-state 7 stays in phase 0 until the lying clip plays. Census (tools/vm/reqlog.js s3_7):
// (12, mode 8) from sub-state 7. The body also waits for the request's commit (800807B4 skips the tick meanwhile).
const ZDIE_BODY = new Set([8, 9, 12, 13, 18, 19, 21, 26]);
// The first tick (ticks since the commit) whose part-1 ti is above start + n in the clip's key trace at `mode`, or -1.
function zTraceTiAbove(a, clip, mode, n) {
  const c = a.meta && a.meta.clips && a.meta.clips.find(k => k.clip === clip);
  const t = c && ((c.keys_m && c.keys_m[String(mode)]) || c.keys); if (!t || !t.rec[1]) return -1;
  const r = t.rec[1], st = t.start[1];
  for (let i = 0; i < r.length >> 2; i++) if (r[i * 4 + 1] > st + n && r[i * 4] !== 0xFFFF) return i + 1;
  return -1;
}
function zDeathPre(a) {
  const ai = a.ai, cc = a.clip ? a.clip.clip : -1;
  if (ZDIE_BODY.has(cc)) return false;
  if (cc === 11 && !(ai.hp <= 0)) return false;    // clip 11 runs the bodies while hp +0x31E > 0 (the corpse before its step 1)
  if (cc === 11) {
    const T = zTraceTiAbove(a, 11, ai.clipMode || 4, 15), k = zFrame - (ai.commitAt || 0);   // k = ticks since the commit
    if (T >= 0 ? k >= T : a.f + 1 >= clipWrap(a).end) { zClip(a, 12, 8); ai.react = 12; }
    return true;
  }
  if (zClipDone(a)) { const c = cc === 14 ? 9 : cc === 16 ? 13 : 12; zClip(a, c, 0x180); ai.react = c; }   // 800F8728(1, 1)
  return true;
}
// 80099AA8 (fx.js rfxDust) from record 0: mode 0 from 800FC108 / 800FC2E0, 1 from the death. Record 0's mode table
// 0x800FDAA8 = 800FC0FC / 800FC108 / 800FC2E0 / 800FC398 / 800FC534 (+0x316): mode 1 calls it when the velocity or
// yaw changed, mode 2 (the knock-back, sub-state 6 only) every tick (zTick's sub 6 arm).
function rfxDustZ(a, mode) { if (typeof rfxDust === 'function') rfxDust(a, mode | 0); }
function zDeathTick(a) {
  const ai = a.ai;
  if (!ai || ai.sub !== 7) return;
  if (zFrame < (ai.commitAt || 0)) return;          // the request is still committing (8007FFA4)
  ai.turnOff = 0;                                   // 800FC398: +0x368 = 0
  if (zDeathPre(a)) return;
  zRelax364(a);                                     // A[7] = 800FB2AC -> 800F90EC, then B[7] below
  if (ai.ph === 0) {
    ai.hp = -1;
    // 8008063C: the kill hook; a zombie is not a Tyrant, so no item is handed over (evDropPickup)
    rfxDustZ(a, 1);                                // 8009980C(actor, 1, 0, 0, 2): the dust, 4/11 and 16/0 only
    ai.ph = 1;
    return;
  }
  if (ai.ph === 1) {
    if (ai.react !== 25 && zCueEnd(a, 'q7')) zSnd(a, false, 0);   // 800F8598(actor, 0), the death sound, cued from the end
    if (!zClipDone(a)) return;                   // 800F8728(actor, 1, 1): the clip finishing
    if (ai.react === 25) zClip(a, 26, 2);        // 800FB2CC: 80080C2C(actor, c, 2)
    ai.ph = 2;
    return;
  }
  if (ai.ph === 2) {
    ai.ph = 3;
    const c = ZDIE_COLLAPSE[ai.react];
    if (c !== undefined && (gameRand() & 0xFF) < 127) zClip(a, c, 2);
    return;
  }
  if (ai.ph === 3) { ai.ph = 4; return; }
  // ph4: rest. clipWrap's hold keeps the last frame.
}

// The walk speed is not a constant. 800FC7B4, record 0x00's init, sets +0x866 = 800832D0(actor, 0)
// - stat table slot 0 of the block at 0x800FD728, which is -33. (The whole table, now identified:
// 0 = -33 walk speed, 1 = -67 the second speed, 2 = 500 special-cased by 800832D0 as the HP roll,
// 3/4/5 = 150/180/210 the HP ladder, 6 = 15 the grab damage, 7 = 10 a second attack damage,
// 10 = 380 the collision radius, written to +0x8C0 at spawn.) The
// magnitude 33 is what this file had hardcoded, so the guess was right and is now measured. The
// sign is the engine's forward convention in 80083164(+0x1C4, +0x87C, mag).
//
// 800FCD5C then scales it by the distance to the player every frame - the far-away zombies really
// do close faster:
//   d < 5001         base (x1)       d 10001..15000   x 3/2
//   d 5001..10000    x 6/5           d 15001..20000   x 7/4   ((s*8 - s) >> 2, signed)
//                                    d > 20000        x 2
// a clean 1.0 / 1.2 / 1.5 / 1.75 / 2.0 ramp. The 15001..20000 rung was truncated in the decompiler
// output and is disassembled at 800FCE08; an earlier pass here left it at 3/2, which was wrong.
// Finally the magnitude is clamped to 127 (`if (speed < -0x7f) speed = -0x7f`).
const ZSPEED = 33, ZCONE = 0x28 * 11;
const ZSPEED_CAP = 127;
// ---------------------------------------------------------------------------------------------
// Band 4's attack lives in the overlay (800FA828) and needs flag 0x40 SET - the actor in view - plus
// 16 frames of dwell. The other close-range event is 800F9948, called from sub-state 4's MAIN handler
// 800FA7C0, and needs flag 0x40 CLEAR:
//
//   if (_DAT_800B87C8 == 0 && _DAT_800B7F6C == 1 && 8007FDE0(actor) < 0x3E9 &&
//       (actor[0x320] & 0x40) == 0 && _DAT_800FDFC0 == 0 && 800F8628(actor)) {
//       80080C54(actor, 0x0E, actor[0x85E], 4);       // sub-state 14, the current clip at mode 4
//       _DAT_800FDFC0 = 0xF0;
//   }
//
// It is NOT an attack (corrected 2026-10-04; it used to go to the swing, sub-state 5, and play.js
// landed a blow): sub-state 14 makes the player turn to look at the zombie (zLookTick). The two are
// exclusive on bit 0x40, and _DAT_800FDFC0 is one global for the room - but every zombie's tick
// counts it down (800FD180 -> 800FD160), so with n zombies ticking it lasts 240 / n frames.
// 800828E8 is NOT a lunge - it is a capsule push-apart, and reading it as a free step would make
// the attack close arbitrary distance. It computes R = _DAT_800B7E14 + _DAT_800B7E18 (the two
// radii), dist = hypot(dx, dz), pen = R - dist, and only when pen > 0 AND the two are within +-800
// units VERTICALLY does it return out.x = dx * pen / (dist + 1), out.z = dz * pen / (dist + 1), with d = the ACTOR
// minus the player (800FAC38 passes the player as the first argument, its own position second). So the swinging
// zombie is pushed OUT to R from the player, never pulled in (corrected 2026-10-04: the viewer had the sign the other
// way and pulled a zombie standing 780 from the lure 200 units onto it; the VM's swing at 974 moved (-6, -3), away),
// and an attack cannot land across a height difference over 800. The y component is never written.
//
// The radii are not constants - FUN_80025668 and FUN_80025CD0 load them per collision pair:
// the actor's own is +0x8C0 (written once at spawn by FUN_8001A5D0), the PLAYER's is the literal
// 600, and a body part contributes its +0x392 - which settles that +0x392, listed as "guard" in
// the field notes, is a radius. For the attack push-apart the pair is actor-vs-player, so
// R = actor[0x8C0] + 600, and BOTH halves are now measured: FUN_8001A5D0 sets
// actor[0x8C0] = 800832D0(actor, 10) at spawn, which is stat slot 10 of 0x800FD728 = 380. That
// also identifies the last unnamed entry in record 0x00's stat table - slot 10 is the collision
// radius. So R = 380 + 600 = 980, not the 820 this file guessed one pass ago.
const ZPUSH_PLAYER_R = 600, ZPUSH_ACTOR_R = 380;
const ZPUSH_R = ZPUSH_PLAYER_R + ZPUSH_ACTOR_R, ZPUSH_DY = 800;
// R is not the pair's own: 800828E8 adds the two globals 0x800B7E14 + 0x800B7E18, which 800FAC38 does not set. They hold
// what the last body test 80081F10 left (bodyclip.js bodyClip keeps them: BODY.r14 / BODY.r18): the last mover's
// +0x8C0 and the last "other" radius - 600 for the player, then each stage entry's r (8/3's carcasses: 800). So the
// swing pushes out to 980 in 3/7 and to 1180 in 8/3 (tools/vm/diff00.js 8/3 f154: R = 380 + 800, a push of (-196, -79)
// where 980 gave (-10, -4)). dist is SquareRoot0 (8002AB6C) of the 32-bit sum, as written.
function zPushApart(a, p) {
  const B = typeof BODY !== 'undefined' && BODY.r14 !== undefined ? BODY : null, R = B ? B.r14 + B.r18 : ZPUSH_R;
  const dx = (a.o.position.x | 0) - (p.x | 0), dz = (a.o.position.z | 0) - (p.z | 0);
  if (Math.abs(dx) > R || Math.abs(dz) > R) return null;                  // the box reject (unsigned dx + R > 2R)
  const dist = sqrt0((Math.imul(dx, dx) + Math.imul(dz, dz)) | 0), pen = R - dist;
  if (pen <= 0) return null;
  const dy = (a.o.position.y | 0) - ((p.y || 0) | 0);
  if (!(dy > -ZPUSH_DY && dy < ZPUSH_DY)) return null;
  return {x: Math.trunc(Math.imul(dx, pen) / (dist + 1)), z: Math.trunc(Math.imul(dz, pen) / (dist + 1))};
}
// 800F9CE4(actor, sel) picks the clip for the codes 10/11 and 15/17 arms, and the 41-entry jump
// table at 0x800F82CC it goes through collapses to two arms. It switches on *(+0x848)+0x14, the s16 at +0x14 of the
// actor's PLACEMENT entry (e.f14, the spawn clip), not on the committed clip +0x85E (redb dis 800F9CE4: lw +0x848,
// lhu +0x14, (v - 1) as an s16 < 41; arm 800F9D28 returns lh +0x14 again):
//   800F9D28  spawn clip 1-5, 22, 38-41  ->  return it (the spawn walk comes back after every get-up)
//   800F9D3C  everything else, and any id outside 1..41  ->  return `sel`, the caller's default
// so it is a whitelist of ten animations that must not be interrupted; anything else is replaced
// by the caller's fallback. The codes 10/11 and 15/17 arms pass sel = 2, but 800F9C14 - the
// pending-hit branch of the scanner - passes `(rand() & 1) | 2`, a coin flip between clips 2
// and 3, so "every call site passes 2" (said one pass ago) is not right.
const ZKEEP_CLIP = new Set([1, 2, 3, 4, 5, 22, 38, 39, 40, 41]);
// VM 3/7 (the re-demo fork's probe p848, 2026-10-05): +0x848 = 801F4A70 / 4A88 / 4AA0, +0x14 = 22 / 22 / 1 on every
// frame, while +0x85E goes 22 -> 27 -> 32 -> 8 -> 14 -> 15 -> 22; after clip 15 the game asked for 22 where the
// current-clip reading gave 2. A dormant spawn (f14 & 0x8000) is negative as an s16, so it takes sel.
function zPickClip(a, sel) {
  const sp = a.e && a.e.f14 !== undefined ? (a.e.f14 << 16) >> 16 : -1;
  return ZKEEP_CLIP.has(sp) ? sp : sel;
}
// ---------------------------------------------------------------------------------------------
// Sub-state 11, THE GRAB (table B 800FB868; table A's 800FB860 is an empty jr ra). Entered from the band machine
// 800FA828: bands 2 and 3 roll rand < 0x14 / < 0x33, then 800F8924(actor, 0x28) (zInCone), then
// 80080C54(actor, 11, 0x1C, 2) - so the clip 0x1C lunge IS the grab's approach. (Corrected 2026-10-04: the viewer sent
// these rolls to a "sub-state 3 hunt" and called sub-states 11 and 12 spawn-only variants, because nothing stores to
// +0x318 directly. The request functions write +0x31A, which 8007FF80 commits into +0x318 with the phase reset to 0.
// Census tools/vm/reqlog.js s3_7: (rec 1, 0x1C, 2) and (0x1F, 2) under sub-state 11, then (4, 0x180) back in 4.)
//  ph0  every frame: the velocity along the facing at +0x866 * 4 (clamped to 127). At the clip's end (800F8728(actor,
//       1, 1)): 8007FDEC < 832, in view (+0x320 & 0x40), +0x35C & 2 (the band machine's bit for band 3: only a roll
//       made in band 3 can grab) and the token 800F8628 -> controls off (0x8006357C = 0), +0x320 |= 0x20000,
//       80080C2C(actor, 0x1D, 2), ph2; else 80080C2C(actor, 0x1F, 2), ph1.
//  ph1  the velocity at +0x866 * 2; at the clip's end 80080BC0(actor, 4, 4): back to sub-state 4 on clip 4.
//  ph2  +0x320 |= 0x8000; ang = 800852B8(player, actor position) = the player's yaw minus the direction from the
//       player to the actor, signed (ratan2). ang < 0x400 (slti: every negative angle too) -> +0x35C = ang, ph3; else
//       +0x35C = -ang & 0xFFF, ph4.
//  ph3  / ph4: +0x35C == 0 -> ph5 with no placement: the actor stays where the lunge left it, unturned, and the grab
//       still lands (VM grabwalk.js ZERO=1: 800852B8 forced to 0, zombie left at 965 with its yaw, player state 2 at
//       f323 as in the placed run). Rare in the game, since the angle is quantised (zAng852b8). Else t = player yaw - +0x35C (ph3) / + +0x35C (ph4), the actor is put 700 from the
//       player along t (80083164(t, out, -20), position = player + out * 35) facing back (t + 0x800), and +0x35C -= 55
//       (0 below 1). Both start where the actor already stands and swing it round to the player's front at 55 a
//       frame: a positive angle the short way, a negative one not at all (one frame, then 0), and 0x400 or more the
//       long way round, through the player's back. That is what the code does (the signed compare).
//  ph5  at the clip's end: 800F8598(actor, 8), 80080C2C(actor, 0x1E, 2), +0x35C = 0, ph6.
//  ph6  until the clip ends: on a frame part 1's key is the clip's start + 4 while the player is free (0x800B7F6C ==
//       1): 8008566C(actor, 6, 0) and 80084D44(actor) - the swing's blow and the swing's player sequence (zPlyGrab).
//       At the end +0x35C++ (from 0, never below 1: the clip 0x1E repeat is dead code), ph7.
//  ph7  +0x320 &= ~0x8000, ph8.
//  ph8  0x800B7F6C == 3 (the player died): +0x374 = 1, mode 1, 80080BC0(actor, 4, 800F922C(800F9CE4((rand & 1) | 2))).
//       Otherwise it stays: as with the swing, the player's sequence ends the grab (zPlyTick ph7: the recoil).
// +0x35C is kept in ai.rolled, the band machine's word. OPEN: the player's controls beyond play mode's gun, the
// forced look's camera turn.
const ZGRAB_RANGE = 832, ZGRAB_SWING = 55;   // the standoff is 20 x 35 = 700 (zAround)
// +0x320 & 0x8000 (ai.f8000: no body test either way, bodyclip.js) is set by the grab's ph2 and the bite, and cleared by
// the grab's ph7 and by EVERY sub-state request: 80080B60 / 80080BC0 / 80080C54 do +0x320 &= 0xFFFF7FF3 (80080C2C,
// clip only, &= ~0xC). So the recoil that ends a grab (800F92CC -> 800FA224 -> 80080C54(6, ...)) makes the zombie solid
// again in that tick (VM grabwalk.js TRACE320, f339: e9058 -> c1040 inside 80080C54, before 80081F10). The viewer had
// only ph7, which the recoil pre-empts: the zombie stayed hollow and the running player sank into it (830 -> 81), then
// was thrown 899 out by its knock-back's body test. f8000 lives only in sub-states 11 / 12, so any other sub-state means
// a request came after it.
function zF8000(a) { if (a.ai.f8000 && a.ai.sub !== 11 && a.ai.sub !== 12) a.ai.f8000 = false; }
// Part `part`'s key-trace row on this tick (or row i): [ci, ti, marks] from the clip's trace at the request's mode
// (trace_clips.py: marks bit n-1 = key[ti + n] is a control word for n = 1..4, 0x10 rframe < 0x15, 0x200 rframe <= 0,
// 0x400 ci == srcii), past the trace's end wrapped onto its loop row. Row i is the state after frame commit + i, so the
// AI of frame F reads row F - 1 - commit. VM (tools/vm/grabwalk.js s3_7 KEYS=1, 2026-10-05): 0x1C requested f298,
// committed f300, part 1 on ti 1235 after f308, the AI's 800F8728 true on f309 = row 8; 0x1F committed f311, true on
// f326 = row 14. null before row 0 (the request and commit frames); undefined when the clip has no trace.
function zKeyRow(a, part = 1, i) {
  const ai = a.ai, c = a.clip;
  if (!c || !ai) return undefined;
  const t = (c.keys_m && c.keys_m[String(ai.clipMode || 4)]) || c.keys;
  const r = t && t.rec && t.rec[part];
  if (!r || r.length < 4) return undefined;
  if (i === undefined) i = zFrame - (ai.commitAt || 0) - 1;
  if (i < 0) return null;
  const nn = r.length >> 2, lp = +t.loop;
  if (i >= nn) i = lp >= 0 && lp < nn ? lp + (i - lp) % (nn - lp) : nn - 1;
  return [r[i * 4], r[i * 4 + 1], r[i * 4 + 2]];
}
// 800F8728(actor, 1, 1): bit 31 of key[part 1's ti + 1] (+0x0D >= 0; the zombies never play backwards), i.e. part 1
// is heading into the clip's last key. It was the baked clip's end (clipWrap), which is a key or more late on every
// clip and a whole loop late on a looping one: the 0x1C lunge ended after 25 ticks against the game's 9, the 0x1F
// miss after 38 against 15. Without a trace: the baked end, as before.
function zClipDone(a) {
  const k = zKeyRow(a, 1);
  if (k === null) return false;
  if (k) return !!(k[2] & 1);
  const w = a.clip ? clipWrap(a) : null; return !w || a.f + 1 >= w.end;
}
// +0x320 & 8, 8007FE5C's clip end, read by 800FC108 for clips 14..17: part 0x800A2B78[+0x315]'s key[ti + 1] is a
// control word, its rframe < 0x15 and no request is pending (+0x85C == 0); sticky until a request clears 0xC. Marks
// 0x11 on any row since the commit. 0x800A2B78 (s3_7): types 0..0x0A -> 1,1,1,0,1,1,1,0,1,1,1.
const ZEND8_PART = [1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1];
function zEnd8(a) {
  const ai = a.ai, part = ZEND8_PART[a.e ? a.e.behaviour : 0] === 0 ? 0 : 1, cur = zKeyRow(a, part);
  if (cur === null) return false;
  if (!cur) { const w = a.clip ? clipWrap(a) : null; return !a.xb && !a.zdr && zFrame >= (ai.hold || 0) && (!w || a.f + 1 >= w.end); }
  if (ai.end8 === a.cs) return true;
  const i1 = zFrame - (ai.commitAt || 0) - 1;
  for (let i = 0; i <= i1; i++) { const k = zKeyRow(a, part, i); if ((k[2] & 0x11) === 0x11) { ai.end8 = a.cs; return true; } }
  return false;
}
// Ticks until zClipDone holds (0: this tick), from the trace; null without one, Infinity when it never does.
function zDoneIn(a) {
  if (zKeyRow(a, 1) === undefined) return null;
  const i0 = zFrame - (a.ai.commitAt || 0) - 1, s0 = Math.max(0, i0);
  for (let i = s0; i < s0 + 512; i++) { const k = zKeyRow(a, 1, i); if (k[2] & 1) return i - i0; }
  return Infinity;
}
// 8007FFA4 state 3 and 8007FE5C's +0x8A0..+0x8A8, for the zombies (the record hosts: rec1c.js r1cRootCapture /
// r1cHold). A mode <= 1 request commits with +0x85C = 3 (zClip: no AI that frame, commitAt one later); the next frame
// anim_tick takes 3 -> 0 and moves the position by -(+0x8A0..8) before the AI. 8007FE5C, every frame with +0x85C == 0
// after anim_tick, on the rows where the end part (ZEND8_PART) is heading into a control word with rframe < 0x15
// (marks 0x11), stores position - workm.t of HMD coord 0, the root as last DRAWN: the previous frame's pose at the
// position and yaw it was drawn with (the viewer steps the pose before zTick, so this frame's pose is one ahead; kept in
// a.r0prev; VM zshift.js f38: off 97,0,-57 = position - f37's coord 0 world t). Before any draw the game's workm.t is (0, 0, 0), so a first-tick capture is the position itself (the 9/2
// crows' jump to the origin, crowwake.js); never captured: +0x8A0 = 0, no shift. The zombies' coord 0 carries the
// root motion: clip 0x10 ends at (57, 0, 70), 0x1B at (-30, 0, -12), 0x20 at (-3, 0, 27); 8 and 0xC are 0 in every
// frame, so record 0's own mode 1 requests (800F922C: 8 -> 0x800E, 12 -> 0x8010) shift by 0 once their clip has
// reached an end key. Before, the zombies took the commit timing of mode <= 1 but not the shift.
function zRootTick(a) {
  const ai = a.ai, p = a.o.position;
  if (ai.shift3 && zFrame >= ai.shift3) {
    ai.shift3 = 0;
    const o = ai.off8a0;
    if (o) { p.x -= o[0]; p.y -= o[1]; p.z -= o[2]; }
  }
  // 800807B4: 8007FDEC (+0x868, the zombie's 8007FDE0 distance) after 8007FFA4 and before 8007FE5C. The tail of the
  // record's previous tick (800FCD5C) set +0x866 from the previous +0x868: kept as ai.sp866 for the wander walk.
  if (ai.d868 !== undefined && ai.speed !== undefined && !ai.noTick) ai.sp866 = -zSpeed(a, ai.d868);   // no tail on a skipped tick
  const P = evTarget();                            // nobody (zTick's ghost): no distance
  ai.ticks = (ai.ticks | 0) + 1;
  ai.d868 = P ? evDist868(a, p.x, p.z, P.x, P.z, ai, ai.jt) : 1e9;   // ai.jt: the previous frame's pose (zTick's end)
  if (zFrame >= (ai.commitAt || 0) && !a.zdr) {
    const part = ZEND8_PART[a.e ? a.e.behaviour : 0] === 0 ? 0 : 1, k = zKeyRow(a, part);
    const w = k === undefined && a.clip ? clipWrap(a) : null;
    const end = k ? (k[2] & 0x11) === 0x11 : k === undefined && !a.xb && (!w || a.f + 1 >= w.end);
    if (end) {
      let rw = [0, 0, 0];
      if (a.r0prev) { a.o.updateMatrix(); const v = new THREE.Vector3(...a.r0prev).applyMatrix4(a.o.matrix); rw = [v.x, v.y, v.z]; }
      ai.off8a0 = [p.x - rw[0], p.y - rw[1], p.z - rw[2]];
    }
  }
  if (a.clip && a.W && !a.zdr) { const m = actorCoordMat(a, 0); a.r0prev = [m[9], m[10], m[11]]; }   // (pending: a.W is the request's)
}
// Part 1's key relative to the clip's start on this tick (u16 [+0x1D8 + 0x16] - DFBC[0x94][+0x85E]), from the clip's
// key trace at its request mode; -1 while the request commits; a.f when the clip has no trace.
function zTiRel(a) {
  const ai = a.ai, c = a.clip, k = zFrame - (ai.commitAt || 0);
  if (!c || k < 1) return -1;
  const t = (c.keys_m && c.keys_m[String(ai.clipMode || 4)]) || c.keys;
  const r = t && t.rec && t.rec[1];
  if (!r || r.length < 4) return a.f;
  const i = Math.min(k - 1, (r.length >> 2) - 1);
  return r[i * 4] === 0xFFFF ? -1 : r[i * 4 + 1] - t.start[1];
}
function zFwd(a, sp) {   // 80083164(+0x1C4, +0x87C, -sp), clamped to 127: the velocity along the facing (zMove applies it)
  const v = evRotv2(0, (a.ai.yaw - 0x800) & 0xfff, 0, -Math.min(127, sp));
  a.ai.vx = v.X; a.ai.vz = v.Z;
}
// The 700 standoff (800FB868 ph3 / ph4): out = 80083164((0, G, 0), -20), position = player + out * 35 with y = the
// player's (0x800A89CC), +0x1C6 = G + 0x800; G = the player's yaw 0x800A89F6 -/+ +0x35C, t = G + 0x800 (the viewer's yaw
// convention). out is whole units, so the ring is in steps of 35 (VM grabwalk.js SWING=1 s3_7 f312: G 566 -> 4936, 264
// and +0x1C6 2614, equal). Was a float sin / cos * 700.
function zAround(a, p, t) {
  const G = (t - 0x800) & 0xfff, o = evRotv2(0, G, 0, -20);
  a.o.position.x = (p.x | 0) + o.X * 35;
  a.o.position.z = (p.z | 0) + o.Z * 35;
  if (Number.isFinite(p.y)) a.o.position.y = p.y | 0;
  a.ai.yaw = G;               // +0x1C6 + 0x800
  a.ai.vx = a.ai.vz = 0;      // the 0x1D request's blend has zeroed the approach velocity (800FC108 tail)
}
// 800852B8(player 0x800A89B0, actor +0x198): the player's facing c = 8006FE90(0x800A89F4, -0x50) against the 16-bit
// offset to the actor, -ratan2(d.x c.z - d.z c.x, d.x c.x + d.z c.z). The facing is 0x50 long, so the angle resolves to
// about 1/80 rad and a dead-on aim reads a few units off: VM grabwalk.js SWING=1 s3_7 f311, player 5461,719 yaw 574,
// actor 4717,104 -> 8 (this gives 8; the float atan2 the viewer used gave 0, which skips the placement).
// The first argument is any host block: +0x18 its position, +0x44 its rotation (the player at 0x800A89B0, an actor at
// +0x180: +0x198 / +0x1C4), so evAng852b8 takes the host's position and game yaw g and the target.
function evAng852b8(hx, hz, g, tx, tz) {
  const c = evRotv(0, g & 0xfff, -0x50);
  const dx = (((tx | 0) - (hx | 0)) << 16) >> 16, dz = (((tz | 0) - (hz | 0)) << 16) >> 16;
  return -evRatan2(dx * c.Z - dz * c.X, dx * c.X + dz * c.Z);
}
function zAng852b8(a, p) { return evAng852b8(p.x, p.z, (p.yaw | 0) - 0x800, a.o.position.x, a.o.position.z); }
// +0x1C6 -= 800852B8(actor + 0x180, the player): the actor turns to the player through its own facing (quantised as
// above); was a float atan2 (3/7 VM f582: the swing's ph1 turned to game yaw 2621, the game to 1978)
function zFaceTo(a, p) {
  const ai = a.ai;
  ai.yaw = (ai.yaw - evAng852b8(a.o.position.x, a.o.position.z, ai.yaw - 0x800, p.x, p.z)) & 0xfff;
}
function zGrabTick(a, p, d, tok) {
  const ai = a.ai, done = zClipDone(a);
  switch (ai.ph) {
    case 0:
      if (done) {
        if (d < ZGRAB_RANGE && ai.inView && (ai.rolled & 2) && tok()) { zPly.ctl = 0; ai.attack = true; zClip(a, 0x1D, 2); ai.ph = 2; }
        else { zClip(a, 0x1F, 2); ai.ph = 1; }
      }
      zFwd(a, -zSp866(a) * 4);                     // +0x866 << 2: the previous tick's tail speed (zSp866)
      break;
    case 1:
      if (done) { ai.sub = 4; ai.ph = 0; zClip(a, 4, 0x180); }   // 80080BC0(actor, 4, 4)
      zFwd(a, -zSp866(a) * 2);
      break;
    case 2: {
      ai.f8000 = true;
      const ang = zAng852b8(a, p);
      if (ang < 0x400) { ai.rolled = ang; ai.ph = 3; } else { ai.rolled = (-ang) & 0xfff; ai.ph = 4; }
      ai.vx = ai.vz = 0;
      break;
    }
    case 3: case 4:
      if (!ai.rolled) { ai.ph = 5; break; }
      zAround(a, p, (p.yaw | 0) + (ai.ph === 3 ? -ai.rolled : ai.rolled));
      ai.rolled -= ZGRAB_SWING; if (ai.rolled < 1) ai.rolled = 0;
      break;
    case 5:
      if (zCueEnd(a, 'q11')) zSnd(a, false, 8);          // 800FB868 case 5: 800F8598(actor, 8) at the end, cued
      if (!done) break;
      zClip(a, 0x1E, 2); ai.rolled = 0; ai.ph = 6;
      break;
    case 6:
      if (!done) { if (zTiRel(a) === 4 && zPly.st === 1) { zPlyQueue(a); zPlyGrab(a); } break; }
      if (++ai.rolled < 1) { zClip(a, 0x1E, 2, true); break; }
      ai.ph = 7;
      break;
    case 7: ai.f8000 = false; ai.ph = 8; break;
    case 8:
      if (zPly.st === 3) { ai.f374 = 1; ai.sub = 4; ai.ph = 0; zClip(a, zRemapClip(a, zPickClip(a, (gameRand() & 1) | 2)), 0x180); }
      break;
  }
}
// ---------------------------------------------------------------------------------------------
// Sub-state 12, THE BITE (table B 800FBC6C; A's 800FBC64 is empty). Entered from band 1 (3000 < d < 5001): rand < 0xC
// and 800F8924(actor, 0x28), then 80080C54(actor, 12, 0x23, 4): the long leap.
//  ph0  part 1's key at start + 2 .. start + 7: the velocity at +0x866 * 8 (clamped to 127), the leap. From start + 8:
//       8007FDEC < 896, in view and the token -> controls off, +0x320 |= 0x20000, 80080C2C(actor, 0x24, 2),
//       +0x358 = 0, ph2; else ph1.
//  ph1  80080BC0(actor, 4, 0x10): it lands short - clip 0x10, then the get-up 0x11 (zTick's clip arm).
//  ph2  +0x320 |= 0x8000; the actor is put 700 in front of the player (80083164(player rotation, -20) * 35), facing
//       the player; 8007942C(actor, 0, +0x868, 1, 1) turns the player's view onto it; 80084E80: 0x800B7F6C = 5,
//       attacker = actor (zPlyBite). ph3.
//  ph3  at each clip end, by behaviour (+0x315): 0-2 and 8-10 count +0x358 up, 4-6 set it to 4, 3 and 7 leave it.
//       Under 3: 80080C2C(actor, 0x24, 2) again - three bites, one for 4-6, and for 3 and 7 it bites on until it is
//       shot. Else 80080C54(actor, 4, 0xD, 2): sub-state 4 on clip 0xD.
//  ph4  80080BC0(actor, 7, +0x85E) at the clip end: unreachable, the commit (8007FF80) resets the phase first.
// No blow is queued (8008566C is not called), so a bite costs no health: the player's state 5 shakes the view twice
// and hands back through state 2's case 8, which applies an empty queue. And 0x20000 is not cleared here: it stays
// until this zombie is hit (80081E94 in 800F92CC), so after a bite no other zombie gets the token.
// OPEN: not seen in the VM (no band-1 roll in the s3_7 census); what clip 0xD's end does in sub-state 4.
const ZBITE_RANGE = 896;
function zGrab2Tick(a, p, d, tok) {
  const ai = a.ai, done = zClipDone(a);
  switch (ai.ph) {
    case 0: {
      const ti = zTiRel(a);
      if (ti >= 8) {
        if (d < ZBITE_RANGE && ai.inView && tok()) { zPly.ctl = 0; ai.attack = true; zClip(a, 0x24, 2); ai.bites = 0; ai.ph = 2; }
        else ai.ph = 1;
      }
      // +0x866 << 3, the previous tick's tail speed (zSp866), not zSpeed of this tick's +0x868 (diff00.js 4/3 HIT f802: the
      // leap crossed 5001, the game stepped 119 where the 6/5 rung was lost to 103)
      if (ti >= 2 && ti <= 7) zFwd(a, -zSp866(a) * 8);
      break;
    }
    case 1: ai.sub = 4; ai.ph = 0; zClip(a, 0x10, 0x180); break;   // 80080BC0(actor, 4, 0x10)
    case 2:
      ai.f8000 = true;
      zAround(a, p, p.yaw | 0);   // 800FBC6C uses the player's whole rotation 0x800A89F4; its x and z are 0 for the player here
      zPlyBite(a);
      ai.ph = 3;
      break;
    case 3: {
      if (!done) break;
      const b = a.e ? a.e.behaviour : 0;
      if (b <= 2 || (b >= 8 && b <= 10)) ai.bites = (ai.bites || 0) + 1; else if (b >= 4 && b <= 6) ai.bites = 4;
      if ((ai.bites || 0) < 3) { zClip(a, 0x24, 2, true); break; }
      ai.sub = 4; ai.ph = 0; zClip(a, 0xD, 2);       // 80080C54(actor, 4, 0xD, 2)
      break;
    }
  }
}
// ---------------------------------------------------------------------------------------------
// THE PLAYER'S SIDE OF AN ATTACK. 0x800B7F6C is the player's state; TEST.BIN's player update runs 0x800A3050[state]
// every frame after the enemies' ticks: 1 = 800838F8 (free), 2 = 800839F0 (hit), 3 = 80083F84 (dead), 5 = 800849FC
// (bitten). 0x800B7F68 is the attacker, 0x800A303C the phase.
//   8008566C(actor, 6, 0) queues the actor's stat 6 on the player's damage queue (halved when 0x80063588 == 1).
//   80084D44(actor) (zPlyGrab): state 2, attacker = actor; if the queue would kill (8008580C(0)): health 0, state 3.
//   80084E80(actor) (zPlyBite): state 5, attacker = actor; nothing is queued.
// State 2, 800839F0. Measured in the VM (s3_7, zombie 801f139c swinging at frame F):
//   ph0  F: SE 80080EEC(0, 8, 127, 127), controls off, 800738B0(0xFF, 0, 0x20, 0); falls into ph1 and ph2.
//   ph1  the view dips (vry 0x800B4208 -= 250, to -1000) and ph2 shakes the head (0x800A8A4E between 100 and 300 at 50
//        a frame), three swings: ph5 at F+11.
//   ph5  F+12: the head levelled, vry = 500, and unless the attacker's stat 9 has 0x1000, 8007942C(attacker, 0,
//        +0x868, 2, 0) turns the view onto it at 0x7A a frame (zLookLen: n + 1 frames, n + 8 with a remainder).
//   ph6  waits for the turn (0x800A8A60 == 0); 0x800B7E40 & 1 ends it here instead, back to state 1.
//   ph7  F+18 for a 4-frame turn: if the attacker's stat 9 has 0x8000, it is handed a hit - +0x324 = 0 damage, +0x326
//        = 1, zone +0x32B = 0, +0x330 = +0x33A = 0, +0x320 |= 0x10 | 0x1000 - and falls into ph8:
//   ph8  state 1, 0x800A3040 = 0, controls on, 800859E8 applies the queue (8008580C(1)), attacker 0.
// So the swing and the grab are ended by the player's side: the zombie takes that hit on its next tick (F+19: common
// 7, voice 0 on rand < 0x99, 800F9474 answers 0x20 for flag 0x1000, 80080C54(actor, 6, 0x20, 4)) and the knock-back
// carries on (zKnockTick: 0x20 -> clip 8 -> 0xE -> 0xF -> the walk). The blow lands at the END, F+18 (health 200 ->
// 185 measured), not when the swing starts, which is where play.js used to land it.
// State 5, 800849FC: two head shakes (0x800A8A4E to +-256, 100 a frame, the bound shrinking 16 a swing until it is
// under 161; SE 0,8 at each start), then 0x800B7E40 & 1 releases at once, else state 2 at ph8. No turn and no hit
// handed back: sub-state 12 counts its own bites.
// The viewer runs these phases for their timing; the view is not moved (the mouse owns the camera, as in game mode).
// zPly.ctl stands for 0x8006357C: play mode's gun is locked while it is 0.
// Stat 9 for record 0x00: 0x8000 set and 0x1000 clear, measured for models 0 and 1 (801f139c, 801f1c60: both looked
// and recoiled). OPEN: models 2-10; state 3 (80083F84) beyond play.js's game over; 0x800B7E40 bit 0. 800738B0 through padRumble (rumble.js).
const ZSTAT9 = 0x8000, ZPLY_LOOK = 0x7A;
const zPly = {};
function zPlyReset() {
  Object.assign(zPly, {st: 1, ph: 0, att: null, q: [], e44: 0, e48: 0, e4c: 0, a4e: 0, look: 0, ctl: 1, door: null});
  for (const a of (typeof evActors !== 'undefined' && evActors) || []) if (a.ai) a.ai.mode4 = false;
}
zPlyReset();
function playerGrabbed() { return zPly.st !== 1; }      // 0x800B7F6C != 1
function zPlyOn() { return typeof play !== 'undefined' && play.on && !lureTarget(); }   // the lure box (not the game) takes no blow
function zAtk(a) {   // 800832D0(actor, 6): stat slot 6, which the state graph reports as sub-state 4's atk
  const st = typeof playStates !== 'undefined' && playStates[a.meta.id], s4 = st && st.states && st.states['4'];
  let atk = s4 && s4.atk && s4.atk.length ? s4.atk[0] : (typeof PLAY_ENEMY_ATK !== 'undefined' ? PLAY_ENEMY_ATK : 0);
  if (typeof play !== 'undefined' && play.half) atk = Math.trunc(atk / 2);
  return atk;
}
function zPlyQueue(a) { if (zPly.q.length < 6) zPly.q.push({id: a.meta.id, atk: zPlyOn() ? zAtk(a) : 0}); }
function zPlyGrab(a) {
  zPly.st = 2; zPly.att = a;
  const sum = zPly.q.reduce((t, e) => t + e.atk, 0);
  if (zPlyOn() && !play.dead && play.hp - sum < 1) {
    play.hp = 0; play.dead = true; play.flash = 8; play.last = `${a.meta.id} kills you`;
    zPly.st = 3; zPly.ph = 0;
  }
  return zPly.st === 3;
}
// 0x8006357C == 0 for the walk: 800778A0 jumps past the pad decode (LAB_80077E70), so b6390 has no Up / Down bit and
// 80078CB4 makes no walk frame (controls.js navWalkGame). The door's hold (zDoorCtl) in walk and play mode; the attacks'
// in play mode on the player only (zPlyOn). Not the game: an attack's hold lasts only while an attacker that took the
// controls is still in the room (zPlyTick does not run in a room without a zombie group; the game's own releases on the
// way out are the door's, 80090910 state 14, and the stage load's, 80087784 & 8).
function zPlyHeld() {
  if (zPly.door) return true;
  if (zPly.ctl || !zPlyOn()) return false;
  if (zPly.att && evActors.includes(zPly.att)) return true;
  if (evActors.some(a => a.ai && a.ai.attack && !a.dead)) return true;
  zPly.ctl = 1;
  return false;
}
// The door's hold on 0x8006357C. The door commit takes the controls (800884C4 case 0), and the transition gives them
// back only after the fade in (80090910 state 14: 0x800A5CAE & 4 clear, i.e. FUN_80091334's 0x80-frame fade done) and
// only when no script event runs (0x800B87D0 == 0; an arrival event holds the walk itself, evSeq). A stage change does
// the same on its STAGPROG load (80087784, record flag 8). evRun is the offline door; in game mode the game holds it.
// Before, the walk came back at the start of the fade in, 128 frames early.
function zDoorCtl(on) {
  if (on) { zPly.door = {}; zPly.ctl = 0; }
  else { zPly.door = null; zPly.ctl = 1; }
}
function zPlyBite(a) { zPly.st = 5; zPly.att = a; }    // the phase is left as the last sequence left it: 0
function zPlyApply() {                                  // 8008580C(1)
  const sum = zPly.q.reduce((t, e) => t + e.atk, 0), id = zPly.q.length ? zPly.q[0].id : '';
  zPly.q = [];
  if (!sum || !zPlyOn() || play.dead) return;
  play.hp -= sum; play.flash = 8;
  play.last = `${id} hits you for ${sum}`;
  if (play.hp <= 0) { play.hp = 0; play.dead = true; play.last = 'you are dead'; }
}
// ratan2 8002C2DC: the table at 0x80060CAC (1025 shorts, 0..512, each step 0 or 1: stored here as delta bits, four to a
// hex digit), indexed by (min << 10) / max, or min / (max >> 10) once min has bits above 0x1FFFFF. It is not
// round(atan): 1 unit off on 189 of 1025 entries. Checked in the VM (tools/vm/lookturn.js EXACT=1): 1500 / 1500 turns.
const EV_RATAN_D = 'd6dadb5b6b6d6d6dadb5b5b6b6b6d6d6d6d6d6d6d6b6b6b5b5ad6d6b5ad6d6b5ad5ad6b5ab5ad5ad5ab56ad5ab56ab56ab55aab556aad556aaab55556aaaaaaaab55555554aaaaaaaaa55554aaa9554aaa552aa552a952a552a54a54a94a54a5295294a4a529494a4a525252524a49492924a4924a4924924924924924924922';
const EV_RATAN = (() => { const t = [0]; for (let i = 0; i < 1024; i++) t.push(t[i] + ((parseInt(EV_RATAN_D[i >> 2], 16) >> (3 - (i & 3))) & 1)); return t; })();
function evRatan2(y, x) {
  const c = x < 0, sg = y < 0;
  if (c) x = -x;
  if (sg) y = -y;
  if (!x && !y) return 0;
  let v;
  if (y < x) v = EV_RATAN[(y & 0x7FE00000) === 0 ? Math.trunc((y << 10) / x) : Math.trunc(y / (x >> 10))];
  else v = 0x400 - EV_RATAN[(x & 0x7FE00000) === 0 ? Math.trunc((x << 10) / y) : Math.trunc(x / (y >> 10))];
  if (c) v = 0x800 - v;
  return sg ? -v : v;
}
// catan 8002AA0C: 12 CORDIC steps from (4096, a), arithmetic shifts, angles 0x8005C7BC. round(atan) is up to 5 off;
// this is 6154 / 6154 against the VM (lookturn.js CATAN=1, a = -40000..40000).
const EV_CATAN_T = [511, 302, 159, 81, 41, 20, 10, 5, 3, 1, 0, 0];
function evCatan(a) {
  let x = 4096, y = a | 0, z = 0;
  for (let i = 0; i < 12; i++) {
    if (y < 0) { const nx = (x - (y >> i)) | 0; y = (y + (x >> i)) | 0; x = nx; z -= EV_CATAN_T[i]; }
    else { const nx = (x + (y >> i)) | 0; y = (y - (x >> i)) | 0; x = nx; z += EV_CATAN_T[i]; }
  }
  return z;
}
// 8007914C / 80079758: how many frames the view turn onto the actor takes at `spd` a frame (zLookTick, zPlyHitTick).
// The callers go through 8007942C(actor, 0, +0x868, 2, kind): the target is the actor's part whose state id is 2 -
// coordinate 1 on every zombie (VM 3/7, 8/3: +0x388) - and kind picks the steps: 1 = yaw 0x61 / pitch 0x2B (the
// forced look), 0 = 0x7A / 0x36 (800839F0, the hit), else 0x49 / 0x20.
//   yaw: c = 8006FE90(0x800A89F4, -0x50) (the player's facing, length -0x50), d = part - view in 16 bits;
//        ang = |ratan2(c.z dx - c.x dz, c.x dx + c.z dz)| (0x400 when the second is 0, 0 when the first is);
//        n = ang / spd, r = ang % spd, r raised to 6 when n != 0.
//   pitch: v = catan(((viewY + eye 0x800A8A24 - partY) + 500) * 4096 / +0x868) + head pitch 0x800A8A4C; r < 12 -> 0;
//        when |v| / pitch step > n the pitch sets the length: n = |v| / step, r = 0.
// 80079758 then takes n frames, and for r != 0 one frame to r = 6 and six counting it down, plus one clearing.
// VM (tools/vm/lookturn.js EXACT=1, 5 zombies x 30 yaws x 5 distances x 3 pitches): 1500 / 1500 equal.
// Viewer inputs: p.yaw is the game's facing + 0x800 (gamevm.js), so ry = p.yaw - 0x800 and rx = 0; the eye is play
// mode's nav.eye (head bob), else -0x640; the head pitch 0x800A8A4C is play mode's camera pitch (zHeadPitch), else 0.
// The turn's state as 8007914C leaves it: n whole frames (0x800B5130), remainder r (0x800B5134), yaw step ys (0x800B5128),
// pitch step ps (0x800B512C) and direction dir (0x800A89A8: 1 adds the yaw step, 2 subtracts). When the pitch needs more
// frames than the yaw, the yaw step is re-cut to |ang| / n so both arrive together. (From the fork re-demo, 2026-10-05.)
function zLookCalc(a, p, spd) {
  const pst = spd === 0x61 ? 0x2B : spd === 0x7A ? 0x36 : 0x20;
  const c = evRotv(0, ((p.yaw | 0) - 0x800) & 0xfff, -0x50);
  // the coordinate's world matrix is the last draw's (GsGetLws in 8006D874, after the sequencer): the pose of the frame
  // before, which zTick keeps (ai.cw1). 3/7 VM f591 (0x1B swing): the game's look read the f590 draw.
  const T = (a.ai && a.ai.cw1 ? a.ai.cw1 : actorCoordWorld(a, 1)).map(Math.round);
  const dx = ((T[0] - (p.x | 0)) << 16) >> 16, dz = ((T[2] - (p.z | 0)) << 16) >> 16;
  const q3 = c.Z * dx - c.X * dz, q2 = c.X * dx + c.Z * dz;
  let ang = evRatan2(q3, q2);
  if (q2 === 0) ang = 0x400;
  if (q3 === 0) ang = 0;
  const dir = ang < 0 ? 2 : 1;
  ang = Math.abs(ang);
  let ys = spd, n = Math.trunc(ang / spd), r = ang % spd, ps;
  if (n && r < 6) r = 6;
  const eye = typeof play !== 'undefined' && play.on && typeof nav !== 'undefined' ? nav.eye : -0x640;
  const d = Math.max(1, a.ai && a.ai.d868 !== undefined ? a.ai.d868 : evDist868(a, a.o.position.x, a.o.position.z, p.x, p.z));   // +0x868 as passed
  const pv = evCatan(Math.trunc((((p.y | 0) + eye - T[1]) + 500) * 4096 / d)) + zHeadPitch();
  if (r < 12) r = 0;
  const np = Math.trunc(Math.abs(pv) / pst);
  if (n < np) { ps = pv < 0 ? -pst : pst; ys = Math.trunc(ang / np); r = 0; n = np; }
  else if (ang === 0) ps = 0;
  else ps = n ? Math.trunc(pv / n) : (pv >= 0 ? -1 : 1);   // n = 0: the R3000's divide by zero (the step is never used)
  return {n, r, ys, ps, dir};
}
function zLookLen(a, p, spd) { const L = zLookCalc(a, p, spd); return L.n + (L.r ? 8 : 1); }
// 0x800A8A4C, the head pitch in game units (positive looks down): play mode's camera, viewer mode 0.
function zHeadPitch() {
  if (!(typeof play !== 'undefined' && play.on && typeof camera !== 'undefined' && typeof controls !== 'undefined')) return 0;
  const v = new THREE.Vector3().subVectors(controls.target, camera.position).normalize();
  return Math.round((Math.acos(Math.max(-1, Math.min(1, v.y))) - Math.PI / 2) * 2048 / Math.PI);
}
// NOT THE GAME - the lure box turns as the player's view does (8007942C / 80079758): onto the actor at `spd` a frame for
// the turn's length, so a zombie that made the player look is in view afterwards, as in the game. Before, the box kept
// the arrival yaw and a zombie behind it looked again every 240 / n frames, forever (ROOM_2_206 zombie 0 at 430).
// Without the lure the player's view turns (zView below: play mode's camera, viewer mode's player marker).
function zViewTurn(a, p, spd) {
  const n = zLookLen(a, p, spd);
  if (lureTarget()) {
    const to = Math.round(Math.atan2(a.o.position.x - p.x, a.o.position.z - p.z) * 2048 / Math.PI) & 0xfff;
    lure.turn = {to, spd, end: zFrame + n};
  } else zViewStart(a, spd);
  return n;
}
function lureTurnTick() {
  const t = lure.turn;
  if (!t) return;
  if (lure.yaw === undefined) lure.yaw = evPlayer ? evPlayer.yaw | 0 : 0;
  const d = (((t.to - lure.yaw) + 0x800) & 0xfff) - 0x800;
  lure.yaw = (lure.yaw + Math.max(-t.spd, Math.min(t.spd, d))) & 0xfff;
  if (zFrame >= t.end) { lure.yaw = t.to; lure.turn = null; }
}
function zPlyHitTick(p, a) {                            // 800839F0
  const P = zPly;
  switch (P.ph) {
    case 0:
      P.e44 = 0; P.e48 = -50; P.ph = 1; P.ctl = 0;
      if (typeof sndSe === 'function') sndSe(0, 8, 0x7F, 0x7F);
      if (typeof padRumble === 'function') padRumble(0xFF, 0, 0x20, 0);   // 800738B0: the small motor, 32 VBlanks
      // falls through. Not shown on the viewer camera (OPEN): the phase never leaves 1 (only case 0 counts it up), so each
      // frame runs case 1 then case 2. Case 1: 0x800B4208 -= 250, down to -1000, where 0x800B4208 is the reference
      // point's y in the player's GsRVIEW2 0x800B41F8 (GsSetRefView2 8003476C in 80078CB4; vr = (0, 500, -3000) in the
      // player coordinate). The view tips up, knocked back. Phase 5 puts 500 back. a4e = 0x800A8A4E, a yaw offset on
      // the head (8009BEC0 adds it to 0x800A89F6), so the wobble below is a side-to-side shake.
    case 1:
    case 2:
      if (P.e44 < 3) {
        if (!(P.e44 & 1)) { P.a4e += P.e48; if (P.a4e < 100) { P.a4e = 100; P.e44++; } }
        else { P.a4e -= P.e48; if (P.a4e > 300) { P.a4e = 300; P.e44++; } }
      } else P.ph = 5;
      break;
    case 3:                                             // no path sets phase 3; ported as written
      if (!(P.e44 & 1)) { P.a4e -= 50; if (P.a4e < 0) { P.a4e = 0; P.ph++; } }
      else { P.a4e += 10; if (P.a4e > 0) { P.a4e = 0; P.ph++; } }
      break;
    case 4: P.ph++; break;
    case 5:
      P.a4e = 0;
      P.look = (ZSTAT9 & 0x1000) ? 0 : zFrame + zViewTurn(a, p, ZPLY_LOOK);
      P.ph = 6;
      break;
    case 6:
      if (zFrame >= P.look) P.ph = 7;                   // 0x800B7E40 bit 0 is never set here
      break;
    case 7:
      if ((ZSTAT9 & 0x8000) && a.ai && !a.dead) a.ai.recoil = true;   // taken on the attacker's next tick (zRecoil)
      // falls through
    case 8:
      P.ph = 0; P.st = 1; P.ctl = 1; P.att = null;
      zPlyApply();
      break;
  }
}
function zPlyBiteTick() {                               // 800849FC
  const P = zPly;
  switch (P.ph) {
    case 0: case 2:
      P.e44 = 0; P.e48 = 0x100; P.e4c = 100; P.a4e = 0; P.ph++; P.ctl = 0;
      if (typeof sndSe === 'function') sndSe(0, 8, 0x7F, 0x7F);
      // falls through
    case 1: case 3:
      if (!(P.e44 & 1)) {
        P.a4e += P.e4c;
        if (P.e48 <= P.a4e) { P.a4e = P.e48; P.e48 -= 0x10; if (P.e48 < 0xA1) P.ph++; else P.e44++; }
      } else {
        P.a4e -= P.e4c;
        if (P.a4e <= -P.e48) { P.a4e = -P.e48; P.e48 -= 0x10; if (P.e48 < 0xA1) P.ph++; else P.e44++; }
      }
      break;
    case 4: P.ph = 5; P.a4e = 0; break;                 // 0x800B7E40 bit 0 (release here) is never set
    case 5: P.st = 2; P.ph = 8; break;                  // state 2's ph8 hands the player back
  }
}
// After the enemies' ticks, as the game's player update. The viewer's own resets (not the game): a sequence whose
// attacker left the room is dropped; play mode's death holds state 3 and a restart (playReset) clears it.
function zPlyTick(p) {
  lureTurnTick();
  const dead = typeof play !== 'undefined' && play.on && play.dead;
  if (zPly.st === 3) { if (!dead) zPlyReset(); return; }
  if (dead) { zPly.st = 3; zPly.ph = 0; zPly.att = null; return; }
  if (zPly.st === 1) return;
  const a = zPly.att;
  if (!a || !evActors.includes(a)) { zPlyReset(); return; }
  if (zPly.st === 2) zPlyHitTick(p, a);
  else if (zPly.st === 5) zPlyBiteTick();
}
// The hit the player's sequence hands back (800839F0 ph7), taken at the top of the zombie's next tick (800FD180, flag
// 0x10): 800F8598(actor, 7), then 800F92CC - 80081E94 (token and controls released), sub-state 6, 800FA224 with no
// damage (no kill), voice 0 on rand < 0x99, and 800F9474 answers 0x20 for flag 0x1000 (zSelect) - then 800FA054.
// OPEN: 800FA054's rolls read entry 0's struck part (+0x330 = 0), not rolled here.
function zRecoil(a) {
  zSnd(a, false, 7);
  if ((gameRand() & 0xFF) < 0x99) zSnd(a, true, 0);
  a.ai.f1000 = true;
  zReact(a, 0, undefined);
}
// ---------------------------------------------------------------------------------------------
// THE AWAKE MACHINE. 800FC108 runs the main table always and the overlay table only while
// +0x31A < 0; spawn sets 0xFFFF, so an actor starts on the overlay (the band machine, the grabs,
// the reactions - everything ported above). 800F99F0 evaluates the detection conditions and, when
// one fires, 800F9C14 sets +0x31A POSITIVE, which drops the actor onto the main table for good.
//
// Main variant 4 is 800FA7C0 and it is short:
//   iVar1 = 800F8AE8(&pos, &player_pos);          // a line-of-sight / reachability test
//   if (iVar1 >= 0) { 800F8E24(actor); return; }  // blocked -> avoidance, see zAvoid
//   8007FB08(actor);                              // walk and steer  -> zSteer
//   800F9D44(actor);                              // the give-up evaluator, see zGiveUp
//   800F9130(actor);                              // the turn offset -> zTurnOffset
//   800F9948(actor);                              // the lunge       -> zLunge, already ported
//
// 8007FB08 sets the velocity from the yaw at walk speed, then measures how well that velocity
// already points at the player: cos = dot(v, d) * 4096 / (|v| * |d|), bucketed by
// u = cos * 10 >> 12, and dispatches 0x8006CB5C[u] - ten stubs that do nothing but load a turn
// rate. Dumped, the curve is a clean proportional controller:
// 800F99F0, the detection evaluator. It reads parameter slot 1 - a CONDITION MASK - walks bits
// 0..7 lowest first and dispatches 0x800F82AC[bit], eight predicates. The first one satisfied
// fires 800F9C14, which sets the overlay gate positive and wakes the actor for good.
//
//   bit 0  +0x320 & 0x10        I have pending hits (I have been shot)
//   bit 1  script globals 800634AC / 800634B0 / 800635D0
//   bit 2  +0x852 counter vs parameter slot 5           a timer
//   bit 3  (idx & 7) phase gate, then 8007FDE0 distance vs parameter slot 4
//   bit 4  phase gate, then +0x320 & 0x40 - nothing in the game writes that bit, so never fires
//   bit 5  phase gate only                              fires immediately
//   bit 6  phase gate, then a global < -80
//   bit 7  world flag 8008FDF0(0x80063750 + .., 184)
//
// The (idx & 7) gate means an instance only evaluates on one frame in eight, staggered by its
// index, so detection latency is up to 8 frames. Bits 1, 6 and 7 read globals the viewer does not
// model and are treated as false.
//
// The parameters are PER PLACEMENT. The spawn routine 80076E78 walks the placement list and calls
// 8008359C(actor, psVar10[9]) - short index 9, byte offset 18 of the 24-byte record, which
// roomscript.py already parses and calls `f12`. That indexes record 0x00's table at 0x800FD478,
// 23 rows of 8 shorts, dumped here verbatim. Every column is accounted for by the two evaluators:
//
//   0  AI variant, written to +0x318 at spawn
//   1  the WAKE condition mask, read by 800F99F0 (slot 1)
//   2  the SLEEP condition mask, read by 800F9D44 (slot 2)
//   3  the gate value 800F9D44 writes when a sleep condition fires (slot 3)
//   4  the distance both evaluators compare against (slot 4)
//   5  the wake timer threshold (slot 5), 6 the sleep timer threshold (slot 6)
//
// Column 2 is 8 on every populated row, and 800F9D44 only scans bits 0..2 - so bit 3 is never
// reached and no placement of this record ever gives up through that path. That is the data
// saying so, not an omission.
// Every record's table, dumped from ENEMPROG: 15 records, 156 rows. Six records (0x0B, 0x0C,
// 0x13, 0x16, 0x1A) carry a byte-for-byte identical 19-row table and 0x1C is a near twin.
//
// CORRECTION to the first version of this comment, which claimed the port generalises. It does
// not, and the test that settles it is counting calls to the accessor 80083530(actor, slot) in
// each record's image:
//
//   record 0x00  7 calls, slots 1,2,3,4,4,5,6   - the two evaluators
//   every other record                 0 calls
//
// Only record 0x00 reads the parameter slots at all. A relocation-insensitive opcode-and-register
// search for the wake evaluator 800F99F0 across all 16 record images finds it in record 0x00 and
// nowhere else. Records 0x0B and 0x1C instead lean on 8006FE90 (26 calls each), 8007C740, rand,
// 80081010 / 80081B74 and 8008FDF0 - they are hand-written behaviours, not table-driven ones.
//
// So the split is:
//   * COLUMN 0 generalises. The shared spawn routine 80076E78 in TEST.BIN calls
//     80083530(actor, 0) itself and writes the result to +0x318 for EVERY record, so the variant
//     really is selected this way game-wide.
//   * COLUMNS 1..6 are record 0x00's. Nothing else calls the accessor, so for the other records
//     those columns are read by no code found in the dump, and zDetect/zGiveUp must not be
//     applied to them.
// The table stays keyed by record because column 0 is per record; the evaluators are gated.
//
// Two corrections to what was written when only record 0x00 was known:
//   * column 2 is NOT always 8. It carries a 0x8000 flag plus low bits: 0x800C and 0x8008 appear
//     across the other records. 0x0C has bit 2 set, and 800F9D44 DOES scan bit 2, so records
//     0x0B / 0x0C / 0x13 / 0x16 / 0x1A / 0x1C give up on the distance condition. "No placement
//     ever gives up" was true of record 0x00 alone.
//   * record 0x00's variant set {0, 1, 3, 8, 10} is not typical; the shared 19-row table uses
//     {0, 1, 2, 8} and 0x1C adds 3.
//
// The record is the spawn behaviour: 8008E628(actor, behaviour) at spawn, and the record ids
// found in ENEMPROG are exactly behaviour values. Behaviours below 0x0B all use record 0x00.
const ZPARAM_REC = {
  0: [[0,19,8,0,0,0,0,0], [3,32,8,3,0,0,0,0], [1,91,8,1,5000,0,0,0], [8,0,0,0,0,0,0,0], [0,9,8,1,5000,0,0,0], [0,9,8,0,3000,0,0,0], [0,9,8,1,7000,0,0,0], [10,0,0,0,0,0,0,0], [8,0,0,0,0,0,0,0], [0,9,8,1,6000,0,0,0], [8,0,0,0,0,0,0,0], [8,0,0,0,0,0,0,0], [0,9,8,1,7000,0,0,0], [8,0,0,0,0,0,0,0], [0,0,0,0,0,0,0,0], [0,17,8,1,0,0,0,0], [0,9,8,1,3000,0,0,0], [0,3,8,1,0,0,0,0], [0,9,8,1,4000,0,0,0], [0,19,8,1,0,0,0,0], [0,41,8,1,6000,0,0,0], [0,128,8,1,3000,0,0,0], [0,11,8,1,4000,0,0,0]],
  11: [[0,19,8,0,0,0,0,0], [0,9,-32756,3,6000,0,0,0], [1,67,8,1,0,0,0,0], [2,9,-32756,3,6000,0,0,0], [0,9,8,1,5000,0,0,0], [0,16,-32760,3,0,0,0,0], [1,16,-32760,3,0,0,0,0], [2,16,-32760,3,0,0,0,0], [0,74,2,0,1000,0,300,0], [1,74,2,1,1000,0,300,0], [2,74,2,2,1000,0,300,0], [0,5,-32760,3,0,30,0,0], [0,9,8,1,7000,0,0,0], [0,5,-32760,3,0,30,0,0], [8,0,0,0,0,0,0,0], [0,2,8,0,0,30,0,0], [1,9,-32756,1,6000,0,0,0], [0,1,-32756,0,6000,0,0,0], [1,1,8,1,0,0,0,0]],
  12: [[0,19,8,0,0,0,0,0], [0,9,-32756,3,6000,0,0,0], [1,67,8,1,0,0,0,0], [2,9,-32756,3,6000,0,0,0], [0,9,8,1,5000,0,0,0], [0,16,-32760,3,0,0,0,0], [1,16,-32760,3,0,0,0,0], [2,16,-32760,3,0,0,0,0], [0,74,2,0,1000,0,300,0], [1,74,2,1,1000,0,300,0], [2,74,2,2,1000,0,300,0], [0,5,-32760,3,0,30,0,0], [0,9,8,1,7000,0,0,0], [0,5,-32760,3,0,30,0,0], [8,0,0,0,0,0,0,0], [0,2,8,0,0,30,0,0], [1,9,-32756,1,6000,0,0,0], [0,1,-32756,0,6000,0,0,0], [1,1,8,1,0,0,0,0]],
  13: [[2,0,0,0,0,0,0,0], [20,0,0,0,0,0,0,0], [0,0,0,0,0,0,0,0], [22,0,0,0,0,0,0,0], [26,0,0,0,0,0,0,0], [16,0,8,0,574,0,714,0]],
  15: [[0,0,0,0,0,0,0,0]],
  16: [[0,0,0,0,0,0,0,0]],
  18: [[1,0,0,0,0,0,0,0], [2,0,0,0,0,0,0,0], [13,0,0,0,0,0,0,0]],
  19: [[0,19,8,0,0,0,0,0], [0,9,-32756,3,6000,0,0,0], [1,67,8,1,0,0,0,0], [2,9,-32756,3,6000,0,0,0], [0,9,8,1,5000,0,0,0], [0,16,-32760,3,0,0,0,0], [1,16,-32760,3,0,0,0,0], [2,16,-32760,3,0,0,0,0], [0,74,2,0,1000,0,300,0], [1,74,2,1,1000,0,300,0], [2,74,2,2,1000,0,300,0], [0,5,-32760,3,0,30,0,0], [0,9,8,1,7000,0,0,0], [0,5,-32760,3,0,30,0,0], [8,0,0,0,0,0,0,0], [0,2,8,0,0,30,0,0], [1,9,-32756,1,6000,0,0,0], [0,1,-32756,0,6000,0,0,0], [1,1,8,1,0,0,0,0]],
  22: [[0,19,8,0,0,0,0,0], [0,9,-32756,3,6000,0,0,0], [1,67,8,1,0,0,0,0], [2,9,-32756,3,6000,0,0,0], [0,9,8,1,5000,0,0,0], [0,16,-32760,3,0,0,0,0], [1,16,-32760,3,0,0,0,0], [2,16,-32760,3,0,0,0,0], [0,74,2,0,1000,0,300,0], [1,74,2,1,1000,0,300,0], [2,74,2,2,1000,0,300,0], [0,5,-32760,3,0,30,0,0], [0,9,8,1,7000,0,0,0], [0,5,-32760,3,0,30,0,0], [8,0,0,0,0,0,0,0], [0,2,8,0,0,30,0,0], [1,9,-32756,1,6000,0,0,0], [0,1,-32756,0,6000,0,0,0], [1,1,8,1,0,0,0,0]],
  26: [[0,19,8,0,0,0,0,0], [0,9,-32756,3,6000,0,0,0], [1,67,8,1,0,0,0,0], [2,9,-32756,3,6000,0,0,0], [0,9,8,1,5000,0,0,0], [0,16,-32760,3,0,0,0,0], [1,16,-32760,3,0,0,0,0], [2,16,-32760,3,0,0,0,0], [0,74,2,0,1000,0,300,0], [1,74,2,1,1000,0,300,0], [2,74,2,2,1000,0,300,0], [0,5,-32760,3,0,30,0,0], [0,9,8,1,7000,0,0,0], [0,5,-32760,3,0,30,0,0], [8,0,0,0,0,0,0,0], [0,2,8,0,0,30,0,0], [1,9,-32756,1,6000,0,0,0], [0,1,-32756,0,6000,0,0,0], [1,1,8,1,0,0,0,0]],
  28: [[0,32,8,0,0,0,0,0], [1,32,8,0,0,0,0,0], [2,32,8,0,0,0,0,0], [3,32,8,0,0,0,0,0], [0,9,-32756,3,6000,0,0,0], [1,9,-32756,3,6000,0,0,0], [2,9,-32756,3,6000,0,0,0], [0,16,-32760,0,0,0,0,0], [0,16,-32760,3,0,0,0,0], [1,16,-32760,3,0,0,0,0], [2,16,-32760,3,0,0,0,0], [0,74,2,0,1000,0,300,0], [1,74,2,1,1000,0,300,0], [2,74,2,2,1000,0,300,0], [0,5,-32760,3,0,30,0,0], [0,5,-32760,3,0,30,0,0], [0,5,-32760,3,0,30,0,0], [8,0,0,0,0,0,0,0], [0,2,8,0,0,30,0,0], [1,9,-32756,1,6000,0,0,0], [0,1,-32756,0,6000,0,0,0], [1,1,8,1,0,0,0,0]],
  30: [[0,19,8,0,0,0,0,0], [25,19,8,0,0,0,0,0]],
  31: [[0,0,0,0,0,0,0,0]],
  32: [[0,0,0,0,0,0,0,0]],
  33: [[0,0,0,0,0,0,0,0]],
};
function zRecord(a) {
  const b = (a.e && a.e.behaviour) | 0;
  return b < 0x0B ? 0 : b;
}
// a.prmShift: 8008359C(actor, n) moved +0x844 on by n rows after the spawn (STG8 8/0, controls.js navLoadActor)
function zParam(a) {
  const t = ZPARAM_REC[zRecord(a)] || ZPARAM_REC[0];
  return t[(((a.e && a.e.f12) | 0) + (a.prmShift | 0))] || t[0];
}


function zDetect(a, p, d) {
  if (zRecord(a) !== 0) return false;   // only record 0x00 reads the wake mask
  const ai = a.ai, prm = zParam(a);
  // The one-frame-in-eight phase is rolled per zombie at spawn: 800FC7B4 (record 0x00 init) stores rand() & 7 in its
  // DFBC block +0x98, and 800F99F0 tests (0x800635A0 & 7) against it. Measured through doors (0/1 -> 0/2, 0/0 -> 7/0)
  // the frame counter is live then, so the phase is random; a stage start zeroes 0x800635A0 (TEST 0x8006D304) first,
  // which makes rand() return 0 for that room's inits (phase 0, speed index 0) - not modelled, the viewer has no
  // arrival path. The slot index was used here before.
  if (ai.phase === undefined) ai.phase = gameRand() & 7;
  const phase = ai.phase;
  const gate = (zFrame & 7) === phase;
  for (let bit = 0; bit < 8; bit++) {
    if (!(prm[1] & (1 << bit))) continue;
    switch (bit) {
      case 0: if ((ai.hits || 0) > 0 || ai.knock) return true; break;
      case 2: { const t = ai.t852 || 0; ai.t852 = t + 1; if (prm[5] <= t) return true; break; }   // post-increment compare; slot 0 fires at once
      case 3: if (gate && d < prm[4]) return true; break;
      case 5: if (gate) return true; break;
      case 1: if (zAiming()) return true; break;
      case 6: if (gate && zg.b4058 < -0x50) return true; break;   // phase-gated like 3/4/5
      case 4: if (gate && ai.inView && !zSightBlocked(a, p)) return true; break;   // +0x320&0x40, and 800F8944 >= 0   // +0x320 & 0x40: in the player's view
      default: break;
    }
  }
  return false;
}
// 800F9D44, the give-up evaluator, same shape over parameter slot 2 but only bits 0..2:
//   bit 0  +0x320 & 0x40 - the actor is in the player's view (80082DA8)
//   bit 1  +0x852 timer vs slot 6
//   bit 2  distance vs slot 4, firing when FARTHER than it - the player has been lost
// On firing it writes the gate to slot 3 and clears +0x852; slot 3 is 0, 1 or 3 in the table,
// all non-negative, so the actor stays on the main table and only its mode changes.
function zGiveUp(a, d) {
  if (zRecord(a) !== 0) return false;   // 800F9D44 is record 0's module (behaviours 0..0x0A); other records have their own
  // 800F9D44: bits 0..2 of slot 2, each set bit tested in turn; the FIRST condition that holds fires (an unmet one
  // goes on to the next bit). Bit 0: not in view (+0x320 & 0x40 clear). Bit 1: +0x852 counts up, fires when the
  // value before the count is >= slot 6 (signed 16). Bit 2: the distance (8007FDE0) is past slot 4. After the loop
  // +0x320 & 0x800 fires it with no bit set. (Corrected 2026-10-11: all three tests were inverted and the loop
  // stopped at the first set bit.) OPEN: no setter of +0x320 bit 0x800 found (TEST.BIN, record 0 and 0x0B modules,
  // searched for 0x800 constants), so ai.fl800 is never set yet.
  const ai = a.ai, prm = zParam(a), s16 = v => ((v | 0) << 16) >> 16;
  let fire = false;
  for (let bit = 0; bit < 3 && !fire; bit++) {
    if (!((s16(prm[2]) >> bit) & 1)) continue;
    if (bit === 0) fire = !ai.inView;
    else if (bit === 1) { const t = (ai.t852 | 0) & 0xFFFF; ai.t852 = (t + 1) & 0xFFFF; fire = !(s16(t) < s16(prm[6])); }
    else fire = s16(prm[4]) < d;
  }
  if (!fire && !ai.fl800) return false;
  // the fire path: slot 3 is the mode for 80080BC0(actor, mode, clip). 0: clip 800F922C(0). 1..3: 800F9CE4(sel)
  // through 800F922C, sel = (rand & 1) | 2, or for behaviour 9 (+0x315) 38 / 39 / 40 / 40 by rand & 3. Any other
  // value makes no request. +0x852 = 0 and it returns 1 on every fire.
  const mode = s16(prm[3]);
  if (mode === 0) { zClip(a, zRemapClip(a, 0), 0x180); ai.sub = 0; ai.ph = 0; }
  else if (mode > 0 && mode < 4) {
    const sel = ((a.e && a.e.behaviour) | 0) === 9 ? [38, 39, 40, 40][gameRand() & 3] : (gameRand() & 1) | 2;
    zClip(a, zRemapClip(a, zPickClip(a, sel)), 0x180); ai.sub = mode; ai.ph = 0;
  }
  ai.t852 = 0;
  return true;
}
// 800F922C, the clip remap. It indexes a 40-entry table at 0x800F8004 by (+0x85E - 8), i.e.
// reaction codes 8..47 - another biased table. Every arm is a two-instruction stub; dumped, the
// whole function is this map, and the default arm is `v0 = a1`, a pass-through. Values carrying
// 0x8000 are flagged clips: 80080B60 gives those flags 1 instead of 0x180.
const ZDET_FLAG = 184;
// The two globals behind mask bits 1 and 6, tracked down rather than left as "needs a live trace".
//
// BIT 1 reads cRam800635D0 (a byte) together with iRam8006356C and iRam80063570, which must both
// be >= 0. Following the writers: 800635D0 is zeroed at init (80010BC4) and set to 1 in 800780D0;
// in that same routine 8006356C is centred at 0xA0, clamped to [0x40, 0x100], nudged by
// +-(v >> 3), and feeds _DAT_800B4140 (= it - 0xA2), _DAT_800B4144 (- 0x9E) and _DAT_800B880C
// (- 0xA8). A value centred at 160 and clamped to 64..256 on a 320-wide screen is a SCREEN X, and
// 80063570 is its Y. So this trio is the aim cursor: 800635D0 is "the cursor is up" and the other
// two are where it is, with a negative value meaning no valid target. ENEMPROG tests all three
// together at seven sites, and 800F8AE0 - the line-of-sight test 800FA7C0 calls - pairs it with
// `distance > 8000`. Mask bit 1 therefore means THE PLAYER IS AIMING, which the viewer knows.
//
// BIT 6 is DAT_800B4058 < -80. It is not a counter: every write is one of a small set of discrete
// values - -80 at init (8006E444), then -80, -150, +60 or (rand() & 0xFF) - 150 in 800778A0 and
// 8007A484, and it is elsewhere compared against -139 and copied to _DAT_800B510C. -80 is the
// resting value, so bit 6 fires while the player is in one of the two states below it. The viewer
// exposes it as this variable with the game's own constants rather than pretending it is unknown.
const ZG_B4058_REST = -80, ZG_B4058_LOW = -150, ZG_B4058_HIGH = 60;
const zg = {b4058: ZG_B4058_REST, b6390: 0};
// Both come from the player input handler TEST.BIN 800778A0 (digital pad, mode 0x80000), and they are the
// forward/back MOVE state, not the turn (the earlier stand-in used the yaw change, which is the wrong input):
// each frame 800B6390 = 0, then (bits & 3) == 0 -> 800B4058 = -80, bit 0x40; pad 0x1000 (Up = walk forward) ->
// bit 0, and with 0x40 (Cross = run) as well 800B4058 = -150; pad 0x4000 (Down = back) -> 800B4058 = 60, bit 1.
// Left/Right (0x8000 / 0x2000) set bits 3/2 and leave 800B4058 alone. The viewer's keys: W = Up, S = Down,
// Shift = Cross. Not modelled: the 8006354C cooldown that clears bits 0/1 (its writer is not ported) and the
// analog path (mode 0x400000, stick Y < 0x50 -> bit 0 and (y - 0x96)).
function zInputTick() {
  if (!evPlayer || typeof play === 'undefined' || !play.on || typeof nav === 'undefined') { zg.b4058 = ZG_B4058_REST; zg.b6390 = 0; return; }
  const k = nav.keys, up = k.has('w'), down = k.has('s'), run = k.has('shift');
  let b = 0x40, v = ZG_B4058_REST;
  if (up) { b |= 1; if (run) v = ZG_B4058_LOW; }
  if (down) { v = ZG_B4058_HIGH; b |= 2; }
  if (k.has('a')) b |= 8;
  if (k.has('d')) b |= 4;
  zg.b4058 = v; zg.b6390 = b;
}
// 800635D0 is "the trigger was pulled this frame", not "the cursor is up" (corrected from the writers):
// the main loop clears it every frame (TEST.BIN 8006D634 sb zero), 800780D0 sets it to 1 only on a fresh
// press of pad 0x20 (800B4EA4 & 0x20 and not 800B3FD4 & 0x20), and the shot handler (the reader before
// 800B4150) spends ammo when it is set. 8006356C / 80063570 are the cursor X / Y, clamped to 0x40..0x100 /
// 0x10..0xDF, so they are never negative in normal play. The trio therefore reads "a shot this frame".
// The viewer's shot is playFire(); the flag lives for one 30 Hz tick.
function zAiming() {
  return typeof play !== 'undefined' && !!play.on && performance.now() - (zg.shotAt || -1e9) < 1000 / 30;
}
const ZREMAP = {8: 0x800E, 9: 14, 13: 16, 14: 14, 16: 16, 19: 16, 21: 16, 23: 17, 24: 15, 47: 47};
// 800F922C switches on +0x85E, the COMMITTED clip - not the last reaction code, which is what this read before. The
// two agree after a hit (the reaction code is the clip it starts), but a zombie lying on its spawn clip 9 has no code,
// so it skipped the game's get-up (9 -> 14) and its 24-frame blend floated it from the floor to the walk.
function zRemapClip(a, clip) {
  const code = zClip85E(a);
  if (code === 12) return (a.ai.flags & 0x80) ? 47 : 0x8010;   // the one conditional arm
  const v = ZREMAP[code];
  return v === undefined ? clip : v;                            // 0x800F92C0: pass through
}
// The model's forward is local -Z, not +Z. 8007FB08 builds the walk velocity with
// 80083164(actor+0x1C4, actor+0x87C, actor[0x866]) - it rotates the LOCAL VECTOR (0,0,len) by the
// actor's rotation triple, and len is +0x866 = stat slot 0 = -33, a NEGATIVE length. So the
// engine's "forward" is -Z at |33|. The viewer derives yaw from atan2(dx,dz) and walks +Z, which
// puts the path right and the model 180 degrees out - the "they walk backwards" report.
function zFace(a) { a.o.rotation.y = ((a.ai.yaw + 2048) & 0xfff) * Math.PI / 2048; }
// +0x866 is the per-zombie rolled speed (below), the base zSpeed() uses too. The awake path walks
// at this flat value; only sub-state 3 (800FD180 -> 800FCD5C) scales it by distance.
// 800FC7B4 (clean per-record dump) OVERWRITES the stat-table speed right after reading it: a byte
// from 80011558 walks the cumulative percents at 800FDADC (x51/20, first `roll <= pct`) and picks
// from 800FDABC; the value goes to DFBC[4]/[8] and +0x866. 800FCD5C restores +0x866 from DFBC[4]
// every frame before the distance ramp. So each zombie has its own walk speed, 13..25, not 33.
const ZSPEED_ROLL = [13, 15, 17, 18, 19, 21, 23, 25];
const ZSPEED_CUM = [8, 28, 42, 56, 70, 82, 92];
function zRollSpeed() {
  const r = gameRand() & 0xFF;
  let i = 0;
  while (i < 7 && r > Math.trunc(ZSPEED_CUM[i] * 51 / 20)) i++;
  return ZSPEED_ROLL[i];
}
function zWalk(a) {
  const ai = a.ai;
  if (ai.speed === undefined) ai.speed = zRollSpeed();
  return ai.speed;
}
// From the fork (re-demo, 2026-10-05), VM-checked there. SquareRoot0 (libgte 8002AB6C): not an exact sqrt. LZCS counts the leading sign bits (made even), the top 8 bits
// index the table at 0x8005C7FC (floor(4096 * sqrt(i / 64)), i = 64..255) and the entry is shifted back by half the
// bit count. The input is the game's 32-bit sum, so a distance past ~46340 wraps negative and reads the 192 shorts
// before the table (another libgte table, dumped from VM RAM: SQRT0_NEG, indices -320..-129). VM 1/0: a Licker
// ~52000 away reads 32240. Measured against +0x868 (8007FDEC): 238/240 frames on 1/0 and 16/2, 60/60 on 0/5 (the
// misses are the arrival frame).
const SQRT0_NEG = [
  3724, 3727, 3729, 3732, 3734, 3737, 3739, 3742, 3745, 3747, 3750, 3752, 3755, 3757, 3760, 3762, 3765, 3767, 3770, 3772, 3775, 3777, 3779, 3782,
  3784, 3787, 3789, 3791, 3794, 3796, 3798, 3801, 3803, 3805, 3808, 3810, 3812, 3815, 3817, 3819, 3822, 3824, 3826, 3828, 3831, 3833, 3835, 3837,
  3839, 3842, 3844, 3846, 3848, 3850, 3852, 3854, 3857, 3859, 3861, 3863, 3865, 3867, 3869, 3871, 3873, 3875, 3877, 3879, 3881, 3883, 3885, 3887,
  3889, 3891, 3893, 3895, 3897, 3899, 3901, 3903, 3905, 3907, 3909, 3910, 3912, 3914, 3916, 3918, 3920, 3921, 3923, 3925, 3927, 3929, 3930, 3932,
  3934, 3936, 3937, 3939, 3941, 3943, 3944, 3946, 3948, 3949, 3951, 3953, 3954, 3956, 3958, 3959, 3961, 3962, 3964, 3965, 3967, 3969, 3970, 3972,
  3973, 3975, 3976, 3978, 3979, 3981, 3982, 3984, 3985, 3987, 3988, 3989, 3991, 3992, 3994, 3995, 3996, 3998, 3999, 4001, 4002, 4003, 4005, 4006,
  4007, 4008, 4010, 4011, 4012, 4014, 4015, 4016, 4017, 4019, 4020, 4021, 4022, 4023, 4024, 4026, 4027, 4028, 4029, 4030, 4031, 4032, 4034, 4035,
  4036, 4037, 4038, 4039, 4040, 4041, 4042, 4043, 4044, 4045, 4046, 4047, 4048, 4049, 4050, 4051, 4052, 4053, 4053, 4054, 4055, 4056, 4057, 4058];
const SQRT0_POS = Array.from({length: 192}, (_, i) => Math.floor(4096 * Math.sqrt((i + 64) / 64)));   // = the dump
function sqrt0(a) {
  a |= 0;
  let lz = a < 0 ? Math.clz32(~a) : Math.clz32(a);
  if (lz === 32) return 0;
  lz &= ~1;
  const v = lz < 24 ? a >> (24 - lz) : a << (lz - 24), i = v - 64;
  return ((i >= 0 ? SQRT0_POS[i] : SQRT0_NEG[i + 320] | 0) << ((31 - lz) >> 1)) >>> 12;
}
function isqrt(v) { return sqrt0(v); }   // 8002AB6C
// +0x868, the actor-to-player distance (8007FDEC, in 800807B4 before the AI, from the pre-move position):
// SquareRoot0 of the 32-bit sum (Px - x + t.x)^2 + (Pz - z + t.z)^2, where t is the LOCAL translation of the
// coordinate at +0x388 = the model table entry flagged 0x8000 (8006FFFC). It is animated and the game reads last
// frame's (the body clip runs after), which is the drawn pose here. The exported model-space matrices give the same
// values (R_parent^T (t_k - t_parent)): OBJ_11 coordinate 4 = (917, 140, -266) in every clip, OBJ_0D 5 = (0, -250, 0).
// Indices from the VM (tools/vm/coord388.js, 24 rooms; 0x1F / 0x21 from the 2/13 and 17/2 states): 0x0D / 0x0E 5,
// 0x10 / 0x11 4, 0x0B / 0x12 / 0x1F 2, 0x0C 0x0F 0x13 0x14 0x16 0x17 0x1A 0x1C 0x1E 0x20 0x21 1. The 16/2 floor crawler roared at viewer tick 33 instead of the game's frame 37 on a plain
// hypot. A coordinate the parts have never stepped holds 0x7FFFFFFF in t.x / t.z (GsCOORDINATE2 as loaded); the
// 32-bit square of 0x7FFFFFFF is 1, so a read of it acts as t = (-1, -1). Only an actor spawned dormant (+0x29 = 0,
// f14 & 0x8000) reads it: its parts never step until the wake, and 800807B4 computes +0x868 before the parts step,
// so the woken first tick sees t unposed and the second the posed one. VM 2/13 (flag 111, tools/vm/wake13.js): the
// walkers wake at f43 reading d 11896 / 7731, the parts step that frame (t -9, -1272, 0), f44 reads 11852 / 7714.
// An arrival has its parts posed before the first +0x868 (16/2, 0/5, 1/0 and the 9/2 crows, whose t is 0x7FFFFFFF
// at arrival but posed by the first frame that computes it: tools/vm/dist868.js 0 misses past the arrival frame).
// an: the host's anim (r1cCommitWait counts an.ticks, 1 = the first tick) or rec0b's ai.
const EV_DIST_COORD = {0x0B: 2, 0x0D: 5, 0x0E: 5, 0x10: 4, 0x11: 4, 0x12: 2, 0x1F: 2};
function evLocalT(v, k) {
  // A record blend-in (xb): the game interpolates each coordinate's LOCAL t between the two keys as integers,
  // trunc((from * r + to * (t - r)) / t) (8007F00C: mult, addu, div; r = rframe counting down, t = tframe), while the
  // draw blends model-space matrices in float. 2/10 0x13/0x14 clip 1 blend-in: float -16.63 / -14.25 / -11.88, the
  // game -16 / -14 / -11 (Math.round gave -17 / -14 / -12). Weight i / n is (t - r) / t (xb.i counts the speed-0x10 steps).
  if (v.xb && v.xb.from && v.W && v.xb.i > 0 && v.xb.i < v.xb.n) {
    const i = v.xb.i, n = v.xb.n, xb = v.xb;
    v.xb = null; const b = evLocalT(v, k).map(Math.round);
    const A = v.revPose; v.revPose = xb.from;                         // actorCoordMat's first branch reads it raw
    const a = evLocalT(v, k).map(Math.round);
    v.revPose = A; v.xb = xb;
    return a.map((x, c) => Math.trunc((x * (n - i) + b[c] * i) / n));
  }
  const M = Array.from(actorCoordMat(v, k)), p = v.meta.parents[k];
  if (!(p >= 0)) return [M[9], M[10], M[11]];
  const P = actorCoordMat(v, p), d = [M[9] - P[9], M[10] - P[10], M[11] - P[11]];
  return [P[0] * d[0] + P[3] * d[1] + P[6] * d[2], P[1] * d[0] + P[4] * d[1] + P[7] * d[2], P[2] * d[0] + P[5] * d[1] + P[8] * d[2]];
}
// the joint's local t as the pose stands now (the coordinate EV_DIST_COORD names)
function evDistT(v) {
  const b = v && v.e ? v.e.behaviour : -1, k = EV_DIST_COORD[b] !== undefined ? EV_DIST_COORD[b] : 1;
  return v && v.meta && v.meta.parents && k < v.meta.parents.length ? evLocalT(v, k).map(Math.round) : [0, 0, 0];
}
// tp: the t of the pose the game's parts held when 800807B4 ran, if the caller's pose has already stepped this frame
// (the zombie host: its parts step before zTick, zRootTick passes the t kept at the end of the previous tick; fork)
function evDist868(v, x, z, px, pz, an, tp) {
  // nobody (events.js evNowhere: no lure, not play mode): kept far, as before; its 32-bit sum would wrap (not the game)
  if (px === EV_NOWHERE.x && pz === EV_NOWHERE.z) return Math.floor(Math.hypot(px - x, pz - z));
  const t = an && (an.ticks | 0) <= 1 && v.e && (v.e.f14 & 0x8000) ? [-1, 0, -1]   // never posed: 0x7FFFFFFF, see above
    : tp || evDistT(v);
  const dx = ((px | 0) - (x | 0) + t[0]) | 0, dz = ((pz | 0) - (z | 0) + t[2]) | 0;
  return sqrt0((Math.imul(dx, dx) + Math.imul(dz, dz)) | 0);
}
// 8006FE90(rot, out, len), the records' "walk len along the pose": RotMatrix(rot) . (0, 0, s16(len << 7)) through the
// GTE (>> 12), then each axis >> 7 and +1 when bit 7 of the GTE value is set ((low byte >> 4) >= 8, 8006FF28..8006FFE4).
// Bit 7 is the LSB of the shifted value, so an odd result steps one up (towards +inf): not a round. Only RotMatrix's
// column 2 is read (8002B1FC): m02 = sin y, m12 = -(cos y sin x) >> 12, m22 = (cos y cos x) >> 12, so the roll never
// matters. sin / cos = the table 0x8005CC8C, equal to round(4096 sin / cos) at all 4096 angles; a negative angle
// negates the sin. rx / ry are the game's +0x1C4 / +0x1C6 (a host's Facing is game yaw + 0x800). VM check:
// tools/vm/rotv.js. The 2/10 0x14 walker at yaw 352 walks (-16, -26) a frame on len -30; trunc(sin * len) gave (-15, -25).
const EV_SIN = Array.from({length: 4096}, (_, i) => Math.round(Math.sin(i * Math.PI / 2048) * 4096));
const EV_COS = Array.from({length: 4096}, (_, i) => Math.round(Math.cos(i * Math.PI / 2048) * 4096));
function evRsin(a) { a = (a << 16) >> 16; return a < 0 ? -EV_SIN[-a & 0xFFF] : EV_SIN[a & 0xFFF]; }
function evRcos(a) { a = (a << 16) >> 16; return EV_COS[(a < 0 ? -a : a) & 0xFFF]; }
function evRotv(rx, ry, len) {
  const L = ((len << 7) << 16) >> 16, sy = evRsin(ry), cy = evRcos(ry);
  const m12 = (-(cy * evRsin(rx))) >> 12, m22 = (cy * evRcos(rx)) >> 12, fix = v => (v >> 7) + (v & 0x80 ? 1 : 0);
  return {X: fix((sy * L) >> 12), Y: fix((m12 * L) >> 12), Z: fix((m22 * L) >> 12)};
}
// 80083164(rot, out, len): the same with RotMatrix 8002B62C and 8 bits: GTE . (0, 0, s16(len << 8)) >> 12, then >> 8
// and +1 when bit 7 is set (a real round half up here). Column 2 of 8002B62C, every product >> 12 on its own:
// m02 = (((sz sx) >> 12) cy >> 12) + (sy cx >> 12), m12 = -(sx cz) >> 12, m22 = (cx cy >> 12) - (((sz sx) >> 12) sy >> 12).
function evRotv2(rx, ry, rz, len) {
  const L = ((len << 8) << 16) >> 16, sx = evRsin(rx), cx = evRcos(rx), sy = evRsin(ry), cy = evRcos(ry), sz = evRsin(rz), cz = evRcos(rz);
  const zx = (sz * sx) >> 12, m02 = ((zx * cy) >> 12) + ((sy * cx) >> 12), m12 = (-(sx * cz)) >> 12;
  const m22 = ((cx * cy) >> 12) - ((zx * sy) >> 12), fix = v => (v >> 8) + (v & 0x80 ? 1 : 0);
  return {X: fix((m02 * L) >> 12), Y: fix((m12 * L) >> 12), Z: fix((m22 * L) >> 12)};
}
// A host's Polar(Facing, len) (Facing = game yaw + 0x800, no pitch) as the game computes it
function evPolar(F, len) { const v = evRotv(0, F - 0x800, len); return {X: v.X, Y: 0, Z: v.Z}; }
// 0x1E's wall probe FUN_800F8D30: the same column of RotMatrix 8002B1FC through RotTrans, but len << 5 and >> 5 with
// bit 4 rounding up. 8006FE90 packs len << 7 into a short, so past 255 it wraps: Polar(F, -600) was an 88-long probe
// and 0x1E missed walls the game's 600-long probe crossed (VM tools/vm/diff1e.js s10_3z, a 100 velocity push off).
function evPolar5(F, len) {
  const ry = F - 0x800, L = ((len << 5) << 16) >> 16, fix = v => (v >> 5) + ((v >> 4) & 1);
  return {X: fix((evRsin(ry) * L) >> 12), Y: 0, Z: fix((evRcos(ry) * L) >> 12)};
}
const ZSTEER = [40, 36, 32, 28, 24, 20, 16, 12, 8, 6];   // units/frame by alignment bucket
const ZTURNOFF_STEP = 0x14, ZTURNOFF_CLAMP = 0x400;      // 800F9130: 20/frame, clamped +-90 deg
// +0x866, the walk speed (negative): set by the tail of the previous tick (800FCD5C, zRootTick keeps it as ai.sp866)
function zSp866(a) { const ai = a.ai; return ai.sp866 !== undefined ? ai.sp866 : -zSpeed(a, ai.d868 | 0); }
// 8007FB08 as written, in the game's integers: velocity 80083164(+0x1C4, +0x87C, +0x866); the player offset is 16-bit
// (s16 of the low halves); both lengths are SquareRoot0, the quotient is C division and NOT clamped, so an aligned
// actor reads > 4096 and returns without turning (the alignment deadzone). u = cos * 10 >> 12 picks the rate (0 and
// anything outside 1..9 take the default 0x28); the side is 8007C740(pos, pos + velocity, player), < 1 turns down.
function zSteer(a, p) {
  const ai = a.ai, v = evRotv2(0, (ai.yaw - 0x800) & 0xfff, 0, zSp866(a));
  ai.vx = v.X; ai.vz = v.Z;
  const ax = a.o.position.x | 0, az = a.o.position.z | 0, px = p.x | 0, pz = p.z | 0;
  const dx = ((px - ax) << 16) >> 16, dz = ((pz - az) << 16) >> 16;
  let L = Math.imul(sqrt0((Math.imul(v.X, v.X) + Math.imul(v.Z, v.Z)) | 0), sqrt0((Math.imul(dx, dx) + Math.imul(dz, dz)) | 0));
  if (L === 0) L = 1;
  const cos = Math.trunc((Math.imul((Math.imul(v.X, dx) + Math.imul(v.Z, dz)) | 0, 0x1000) | 0) / L);
  if (cos >= 0x1001) return;
  const u = Math.imul(cos, 10) >> 12;
  let rate = u >= 1 && u <= 9 ? ZSTEER[u] : 0x28;
  if (((Math.imul(v.Z, px - ax) - Math.imul(v.X, pz - az)) | 0) < 1) rate = -rate;
  ai.yaw = (ai.yaw + rate) & 0xfff;
}
// 800F9130: +0x364 (ai.off364), the head-turn offset the frame code adds to the parts' Y rotation (zombie.js, the
// k == 2 arm), 20 a frame toward the side of 8007C740(pos, pos + 8006FE90((0, +0x1C6 + off, 0), 20), player): > 0 is
// -20. Not the hit's +0x368 (ai.turnOff, zTail368): the two shared one field before, so a hit added the head offset to
// the body yaw. OPEN: the viewer does not draw +0x364 on the parts yet.
// 800F90EC, table A's other half for sub-states 1..3 (800FA490, after the wake test) and 7 (800FB2AC): +0x364 relaxes
// 0x14 a tick toward 0 (stops at 0). Missing before, so a zombie that gave up or died kept its head turned
// (tools/vm/diff00.js s3_7 HIT=..,620:200:1:0: the dying zombie's +0x364 -860 -> -840 -> ... where the viewer held).
function zRelax364(a) {
  const ai = a.ai, o = ai.off364 | 0;
  if (o > 0) ai.off364 = o - 0x14 > 0 ? o - 0x14 : 0;
  else if (o < 0) ai.off364 = o + 0x14 < 0 ? o + 0x14 : 0;
}
function zTurnOffset(a, p) {
  const ai = a.ai, off = ai.off364 | 0, o = evRotv(0, ((ai.yaw - 0x800) & 0xfff) + off, 20);
  const ax = a.o.position.x | 0, az = a.o.position.z | 0;
  const st = ((Math.imul(o.Z, (p.x | 0) - ax) - Math.imul(o.X, (p.z | 0) - az)) | 0) > 0 ? -ZTURNOFF_STEP : ZTURNOFF_STEP;
  if ((st < 0 && off > -ZTURNOFF_CLAMP) || (st > 0 && off < ZTURNOFF_CLAMP)) ai.off364 = off + st;
}
// 800F8E24, the obstacle-avoidance machine, read in full. It keeps its state in the per-instance
// scratch _DAT_800FDFBC: word 0 is the avoid mode (0 clear, 2 turning) and word 1 a stored angle.
// 800F8C90(actor, range) is the probe and returns -1 for CLEAR, otherwise the thing it hit.
//
//   if mode != 0 -> skip straight to the act phase
//   probe forward at range 100. If it hits, OR the cone test 800F8924(actor, 0x5A) fails:
//     probe left (yaw + 0x400) and right (yaw - 0x400), both at 100
//     800F8D40(actor) picks the preferred side: >= 0 takes the left result, else the right
//     both sides clear -> mode 2
//     800F8DC8(actor, hit) is the distance to the forward hit; >= 500 -> mode 0, keep going
//   act: mode 0 walks forward; mode 2 turns -0x16 (22) per frame and re-probes, returning to
//   mode 0 the moment the probe comes back clear.
// Ported from zombie.js 800F8E24 (integer, as the game): scratch +0 = ai.avoid (0 walk, 1 / 2 turn), +2 = ai.avoidT.
const ZAVOID_PROBE = 100, ZAVOID_CONE = 0x5A, ZAVOID_CLEAR = 500, ZAVOID_TURN = 0x16;
// 800F8C90(actor, len): 80083164(+0x1C4, -len) x 20 ahead of the actor, through 800F8AE8 (the walls, one-sided); g is
// the game yaw the probe uses (+0x1C6, which the callers set around it)
function zProbe(a, g, len) {
  if (typeof nav === 'undefined' || !nav.walls) return -1;
  const v = evRotv2(0, g & 0xfff, 0, -len | 0), ax = a.o.position.x | 0, az = a.o.position.z | 0;
  return wallFront(ax, az, (Math.imul(v.X, 20) + ax) | 0, (Math.imul(v.Z, 20) + az) | 0, nav.walls);
}
// 800F878C(actor, h, keep) / 800F8924(actor, h): the player between 8006FE90 rays at +0x1C6 + 11h and +0x1C6 - 11h,
// 100 long: 8007C740 of the first >= 1 and of the second < 0. keep caches the answer in scratch +0xA0 (cleared each
// tick by 800FD180: ai.cone) unless h == 0x5A.
function zCone(a, h, p) {
  const ai = a.ai, keep = h !== 0x5A;
  if (keep && ai.cone !== undefined && ai.cone >= 0) return ai.cone;
  const g = (ai.yaw - 0x800) & 0xfff, ax = a.o.position.x | 0, az = a.o.position.z | 0, px = p.x | 0, pz = p.z | 0;
  const side = o => (Math.imul(o.Z, px - ax) - Math.imul(o.X, pz - az)) | 0;
  const r = side(evRotv(0, g + h * 11, 100)) < 1 || side(evRotv(0, g + h * 11 - h * 22, 100)) >= 0 ? 0 : 1;
  if (keep) ai.cone = r;
  return r;
}
// 800F8D40: 8007C740(pos, pos + 80083164(+0x1C4, -100), player)
function zSideAhead(a, p) {
  const v = evRotv2(0, (a.ai.yaw - 0x800) & 0xfff, 0, -100), ax = a.o.position.x | 0, az = a.o.position.z | 0;
  return (Math.imul(v.Z, (p.x | 0) - ax) - Math.imul(v.X, (p.z | 0) - az)) | 0;
}
function zAvoid(a, p) {
  const ai = a.ai, g = (ai.yaw - 0x800) & 0xfff;
  let md = null;
  if (!ai.avoid) {
    md = 0;
    const f = zProbe(a, g, ZAVOID_PROBE);
    if (!(f === -1 && zCone(a, ZAVOID_CONE, p) !== 0)) {
      const l = zProbe(a, (g + 0x400) & 0xfff, ZAVOID_PROBE), r = zProbe(a, (g + 0x400 - 0x800) & 0xfff, ZAVOID_PROBE);
      const s = zSideAhead(a, p);
      const tail = () => {                                  // LAB_800F8EFC onwards
        if (f === l && f !== -1) return 2;
        if (f === r && f !== -1) return 1;
        if (l === -1) {
          if (r !== -1 && s >= 0) return 1;
          if (r === -1) return s >= 0 ? 1 : 2;
        } else if (r === -1 && s < 0) return 2;
        // 800F8DC8(actor, f): 8007C53C to wall f. With f == -1 the game reads list A's row -1 (the ROOMENV header
        // bytes, models/walls_m1.json), but both branches below then return 0, so the distance never decides
        const d = f >= 0 ? wallLine(a.o.position.x, a.o.position.z, nav.walls[f]) : ZAVOID_CLEAR;
        if (d < ZAVOID_CLEAR) { if (s < 0) { if (f !== -1) return 2; } else if (f !== -1) return 1; return 0; }
        return 0;
      };
      if (s < 0) md = r !== -1 ? tail() : 2;
      else if (l === -1) md = 1;
      else md = tail();
    }
  }
  if (md !== null) {
    ai.avoid = md;
    if (md === 1 || md === 2) { const u = (ai.yaw - 0x800) & 0xfff; ai.avoidT = u + (md === 1 ? 0x1400 : 0xC00); }   // +0x1C6 = u + 0x1000
  }
  if (!ai.avoid) { const v = evRotv2(0, (ai.yaw - 0x800) & 0xfff, 0, zSp866(a)); ai.vx = v.X; ai.vz = v.Z; return false; }
  ai.yaw = (ai.yaw + (ai.avoid === 1 ? ZAVOID_TURN : -ZAVOID_TURN)) & 0xfff;
  if (zProbe(a, (ai.yaw - 0x800) & 0xfff, ZAVOID_PROBE) === -1) ai.avoid = 0;
  ai.vx = 0; ai.vz = 0;
  return true;
}
function zAngleTo(a, p) {
  return Math.round(Math.atan2(p.x - a.o.position.x, p.z - a.o.position.z) * 2048 / Math.PI) & 0xfff;
}
function zHitDist(a, yaw) {
  if (typeof nav === 'undefined' || !nav.walls) return ZAVOID_CLEAR;
  let best = ZAVOID_CLEAR;
  const x = a.o.position.x, z = a.o.position.z;
  for (const s of nav.walls) {
    const dd = segDist(x, z, s);
    if (dd < best) best = dd;
  }
  return best;
}
// 800F8AE8(&a, &b), read in full: a segment-intersection test of the line a->b against a blocker
// list at _DAT_800B63DC, count DAT_800B63D8, stride 4 words [x1, z1, x2, z2]. It is the textbook
// two-cross-product test with one extra term - the first orientation `iVar6` must also be < 1, so
// a segment only counts when crossed from one side. It returns the INDEX of the first blocker,
// or -1 when the line is clear.
//
// Which way round 800FA7C0 uses it matters and is easy to get backwards:
//   if (800F8AE8(&pos, &player) >= 0) { 800F8E24(actor); return; }
// `>= 0` is an index, i.e. BLOCKED - so a blocked line runs the avoidance machine and a CLEAR
// line falls through to walk, steer and lunge. Not the other way round.
function zLOS(a, p) {
  if (typeof nav === 'undefined' || !nav.walls) return -1;
  return wallFront(a.o.position.x, a.o.position.z, p.x, p.z, nav.walls);   // 800F8AE8 in the game's integers
}
// 800FA7C0 NEVER MOVES THE ACTOR. Read its five calls: 800F8AE8 (LOS), then either 8007FB08
// (steer) or 800F8E24 (avoid), then 800F9D44, 800F9130, 800F9948 - every one of them only writes
// the velocity +0x87C/+0x884 and the yaw. The translation is done later by the engine mover, the
// same one sub-state 3 goes through, which slides along walls instead of stopping. Adding the
// velocity to the position here bypassed the walls entirely, which is why an awake zombie crossed
// the room in a straight line through the geometry.
// zMove is that mover, 8007FCFC (800807B4, every actor every frame unless +0x320 & 1): 8007D290 applies the velocity
// (a wall puts the actor on it and sets +0x320 & 0x20), then +0x87C / +0x880 / +0x884 are ZEROED. Nothing persists:
// a tick that sets no velocity does not move - the wander's wall turn (800FA4BC / 800FA648 call 80083164 only on the
// clear phase-0 frames), sub-state 12 past key 7, the frame a transition is pending (table B skipped). The viewer kept
// the last velocity until a clip end and slid the turning wanderer along the wall.
function zMove(a) {
  const ai = a.ai, vx = ai.vx, vz = ai.vz;
  ai.vx = ai.vz = 0;
  const fd = zFootDriven(a), x0 = a.o.position.x, z0 = a.o.position.z;   // NOT THE GAME: the foot lock (zFootCum)
  if ((vx || vz) && !zHeld(a)) {
    const st = bodySlide(a, x0, z0, vx, vz);
    a.o.position.x = st.x; a.o.position.z = st.z;
    ai.wall = st.blocked;                      // actor flag +0x320 bit 0x20
  }
  if (fd) {
    const dx = a.o.position.x - x0, dz = a.o.position.z - z0, req = Math.hypot(vx, vz);
    zFootStep(a, dx, dz, ai.yaw, req > 0 && Math.hypot(dx, dz) < ZFOOT_STALL * req);
  }
  else {                                           // the lock's offset and the pin's correction ease out
    if (a.fzo) zFootOff(a, false, false);
    if (a.fxc || a.fzc || a.fpin) zFootPin(a, 1, false);
  }
}
// 800FA7C0 itself, table A of sub-state 4, in its own call order: steer or avoid by the line of sight, then
// 800F9D44 (give up), 800F9130 (turn offset), 800F9948 (lunge), all unconditional. Velocity and yaw only;
// the engine mover (zMove, 8007FCFC) does the translation and zeroes the velocity.
function zAwakeTick(a, p, d, tok) {
  const way = typeof znWay === 'function' && znWay(a, p);   // NOT THE GAME (znav.js): walk the path round the wall
  if (way) zSteer(a, way);
  else if (zLOS(a, p) >= 0) zAvoid(a, p); else zSteer(a, p);
  zGiveUp(a, d);                               // no return: 800FA7C0 runs all three; a later request (the lunge) wins
  zTurnOffset(a, p);
  if (zLungeCool <= 0) zLunge(a, d, tok);
}
// 800F99F0's fire path (the wake): pending sub-state 4 with an approach clip. Clip 0 goes through
// 80080C54(actor, 4, c, 4); any other through 800F922C then 80080BC0(actor, 4, c). When the actor's
// spawn clip (e.f14, *(+0x848)+0x14) is one of ZKEEP_CLIP, 800F9CE4 returns it: a spawn walker wakes on its walk (8/3: clip 22, measured).
// NOT THE GAME (option zLieWait, user 2026-11-12: "fix that zombie sliding on the floor" / "he's probably just laying in
// the game waiting to be awoken"). A spawn on the lying clip 9 whose trigger row starts a wander (3/2 = ROOM_3_077, id 60:
// f12 2 -> row [1, 91, 8, 1, 5000] = sub 1) walks 800FA4BC's +0x866 velocity while the clip holds the lying pose: the
// game does it too. VM tools/vm/lying_parts.js (3/2, group 0 forced, the player held at 0, 6800): sub 1, clip 9 held,
// 14 units a frame along the floor for 240 frames. In play it is never seen: every way into 3/2 puts the player inside
// the 5000 wake range and the wake test fires on frame 1 (clip 9 -> 14 -> 15, the walk after the get-up; the same run
// without the hold). The viewer's free camera never wakes it. On: the body stays down until zDetect wakes it.
function zLieWait(a) {
  if (!a.clip || a.clip.clip !== 9 || !a.e || ((a.e.f14 << 16) >> 16) !== 9) return false;
  const el = document.getElementById('zLieWait');
  return !el || el.checked;
}
function zWake(a) {
  if (a.clip && a.clip.clip === 0x17) zSnd(a, true, 10, 3);   // 800F99F0: a zombie woken in clip 0x17, 800F85BC(actor, 10, 3)
  const ai = a.ai, c = zPickClip(a, (gameRand() & 1) | 2);
  if (a.clip && a.clip.clip === 0) zClip(a, c, 4); else zClip(a, zRemapClip(a, c), 0x180);
  ai.sub = 4; ai.ph = 0; ai.t852 = 0; ai.awake = true;
  ai.pat = (gameRand() & 0xFF) + 0x96;                         // +0x370 = rand + 0x96 (800F99F0's fire path)
}
// Table B, sub-states 1 and 2 (800FA4BC / 800FA648): walk the facing at +0x866 until the mover reports a wall
// (+0x320 & 0x20), then turn in place 0x2C a frame. Sub-state 1 probes 90 degrees each side (800F8C90: the
// 800F8AE8 segment test out to speed * 20) and turns toward the clear one by 0x400; a tie flips a coin for 0x7E8.
// Sub-state 2 does not probe: coin flip, 0x800, and its exit is `beq` on exactly zero, which 2048 - 44n never
// reaches - the shipped endless spin (enemy-ai.md). Kept, as the game has it.
const ZWANDER_TURN = 0x2C;
function zWander(a, probe) {
  const ai = a.ai, sp = zWalk(a);
  if (!ai.ph) {
    // 80083164(+0x1C4, +0x87C, +0x866): +0x866 is the previous tick's ramped speed (negative), integer
    if (!ai.wall) { const v = evRotv2(0, (ai.yaw - 0x800) & 0xfff, 0, ai.sp866 !== undefined ? ai.sp866 : -sp); ai.vx = v.X; ai.vz = v.Z; return; }
    if (probe) {
      // 800F8C90(actor, -+0x866) with +0x1C6 set to yaw + 0x400, then yaw - 0x400
      const g = (ai.yaw - 0x800) & 0xfff, len = -(ai.sp866 !== undefined ? ai.sp866 : -sp);
      const right = zProbe(a, g + 0x400, len), left = zProbe(a, g - 0x400, len);
      if (right < 0 && left >= 0) { ai.budget = 0x400; ai.ph = 1; return; }
      if (right >= 0 && left < 0) { ai.budget = 0x400; ai.ph = 2; return; }
      ai.budget = 0x7E8;
    } else ai.budget = 0x800;
    ai.ph = (gameRand() & 1) + 1;
    return;
  }
  if (probe ? ai.budget > 0 : ai.budget !== 0) {
    ai.budget -= ZWANDER_TURN;
    ai.yaw = (ai.yaw + (ai.ph === 1 ? ZWANDER_TURN : -ZWANDER_TURN)) & 0xfff;
    return;
  }
  ai.ph = 0; ai.wall = false;
}
// 800FB614 phase 1, while the eat clip runs (800F8728(actor, 1, 1) == 0): 80080EEC(6, 6, 127, 127) on a tick part 1
// (+0x1D8) sits on key 0x44C with +0x10 == 0 (800FB750-800FB784, redb). The clip's key trace for this request's mode
// gives that tick: its row of the first 0x44C minus the row of the clip's first key = the baked frame (one a tick, after
// the blend-in). Cued ahead (sound.js sndCueTicks). From the fork (re-demo, 2026-10-05).
function zFeedChew(a) {
  const ai = a.ai, c = a.clip;
  if (!c || c.clip !== 0x14 || ai.qe === a.cs) return false;
  const t = (c.keys_m && c.keys_m[String(ai.clipMode)]) || c.keys;
  if (!t || !t.rec[1]) return false;
  const tk = '_chew' + ai.clipMode;
  if (c[tk] === undefined) {
    const r = t.rec[1], n = r.length >> 2; let i0 = -1, i1 = -1;
    for (let i = 0; i < n; i++) { const ci = r[i * 4]; if (i0 < 0 && ci === t.start[1]) i0 = i; if (ci === 0x44C) { i1 = i; break; } }
    c[tk] = i0 >= 0 && i1 >= i0 ? i1 - i0 : -1;
  }
  if (c[tk] < 0) return false;
  const left = (c[tk] - a.f) + zDrawLag(a);
  if (left > (typeof sndCueTicks === 'function' ? sndCueTicks() : 0) || left < -1) return false;
  ai.qe = a.cs; return true;
}
// Table B, sub-state 10 (800FB614), the feeding loop: eat (clip 0x14) 1 to 4 times, stand (clip 0) 0 to 3 seconds,
// repeat. The story-flag wake of spawns 0x72/0x73 needs the progress flags, which the viewer does not run.
function zFeed(a) {
  const ai = a.ai, done = zClipDone(a), r = () => gameRand() & 3;   // 800F8728(actor, 1, 1)
  switch (ai.ph) {
    case 0:
      if (!a.clip || a.clip.clip !== 0x14) { ai.pause = r() * 60; ai.ph = 2; break; }
      ai.eats = r() + 1; ai.ph = 1; break;
    case 1:
      if (zFeedChew(a)) sndSe(6, 6, 0x7f, 0x7f);
      if (!done) break;
      if (ai.eats >= -1) { ai.eats--; zClip(a, 0x14, 4, true); break; }
      zClip(a, 0, 0x180); ai.pause = r() * 60; ai.ph = 2; break;
    case 2:
      if (ai.pause >= 0) { ai.pause--; break; }
      zClip(a, 0x14, 0x180, true); ai.ph = 0; break;
  }
}
const ZLUNGE_RANGE = 0x3E9, ZLUNGE_COOLDOWN = 0xF0;
let zLungeCool = 0;                                    // _DAT_800FDFC0
function zLunge(a, d, tok) {
  if (zLungeCool > 0) return false;
  if (d >= ZLUNGE_RANGE) return false;
  if (a.ai.inView) return false;                       // flag 0x40 CLEAR: only from outside your view
  if (playerGrabbed()) return false;                   // _DAT_800B7F6C == 1
  if (tok && !tok()) return false;                     // 800F8628, the attack token
  zLungeCool = ZLUNGE_COOLDOWN;
  // 80080C54(actor, 14, +0x85E, 4): sub-state 14 with a request for the clip it plays (80080C54 always requests:
  // +0x85C = 1, so two ticks without AI and the clip restarted from a blend before the look's phase 0; the viewer
  // made no request and ran phase 0 on the next tick)
  a.ai.sub = 14; a.ai.ph = 0;
  if (a.clip) zClip(a, a.clip.clip, 4, true);
  return true;
}
// Sub-state 14 (table B 800FBFA4; table A's 800FBF9C is an empty jr ra), entered from 800F9948 (zLunge). Nothing is
// queued on the player (play.js lands blows in sub-state 5 only): the zombie that came up out of view makes the player
// turn to look at it.
//   ph0: 0x8006357C = 0 (the player's controls), +0x320 |= 0x20000 (the token), 80080EEC(0, 8, 127, 127) (a flat SE,
//        slot 0) and 800F8598(actor, 2); it faces the player (+0x1C6 -= 800852B8); 80080C2C(actor, 4, 2); then
//        8007942C(actor, 0, +0x868, 2, 1): 0x800A8A60 = actor, and 8007914C turns the player's view toward the part in
//        state 2 (the world t of its +0x3BC coordinate) at 0x61 a frame (head pitch 0x2B a frame), stepped by
//        80079758 every frame while 0x800A89A8 is set (the player update 80078CB4).
//   ph1: once 0x800A8A60 is 0 again (80079758 clears it on the turn's last frame): +0x1C6 = the player's yaw + 0x800,
//        a walk clip from 800F9CE4((rand & 1) | 2) by 80080C54(actor, 4, c, 4) - back to sub-state 4 - controls on,
//        token released.
// The viewer does not turn its camera (the mouse owns the facing, as game mode's camHook does): only the turn's length
// is kept, 8007914C's arithmetic exactly (zLookLen: the yaw and the pitch term, aimed at coordinate 1 = the state-2
// part; VM 1500 / 1500). With the player's yaw unturned, ph1 faces the player directly, which is where the game's
// player yaw + 0x800 points once the turn is done.
// The early end (was listed as a pad cancel): 0x800A5CAE is the screen fade state, not the pad. 80091334 / 80091394
// write n << 8 | 5 / 6 (fade in / out), 800913D0 / 80091400 5 / 6, 80091434 4 (held black) or 0 (clear), 8006E530 0,
// so "& 4" is "a fade runs or the screen is black". 80079758's tail, after that frame's step: 0x800A8A60 = 0,
// 0x800A89A8 = 0, 0x800B4EB8 = 0 - the player's yaw stays where it got to, and ph1 ends on the next enemy tick (the
// player update runs after the enemies). The viewer reads its fade overlay (#fade: door fades, stage events such as
// navPick29, cutscene op 09) as that state: zFading.
// The head pitch (0x800A8A4C) is play mode's camera pitch (zHeadPitch); the turn steps it too (zView).
const ZLOOK_YAW = 0x61;                                // 8007914C turn step for 8007942C(.., 2, 1)
function zFading() { const f = typeof $ === 'function' && $('fade'); return !!f && parseFloat(f.style.opacity || '0') > 0; }
// 0x800A8A60: the actor the player's view turn is aimed at, 0 once 80079758 has finished it. It is one global, and
// phase 1 waits for it, not for its own turn: a later 8007942C (another zombie's look, the hit sequence's phase-5 turn)
// takes the turn over, and every look in phase 1 ends with that one (diff00.js 0/4 and 3/2 HIT: looks ending earlier
// and later than their own turn's length). The viewer's turn is zView (the player) or lure.turn (the lure box); null
// when neither runs a turn here (no player marker): then the look's own length, ai.look.
function zTurning() {
  if (typeof lureTarget === 'function' && lureTarget()) return !!lure.turn;
  return evPlayer ? !!zView.a : null;
}
function zLookTick(a, p) {
  const ai = a.ai;
  if (!ai.ph) {
    ai.attack = true; zPly.ctl = 0;
    if (typeof sndSe === 'function') sndSe(0, 8, 0x7F, 0x7F);
    zSnd(a, false, 2);
    zFaceTo(a, p);                                // +0x1C6 -= 800852B8(actor + 0x180, player)
    ai.vx = ai.vz = 0;
    zClip(a, 4, 2, true);                         // 80080C2C: a request even on clip 4 already (zClip drops a same clip)
    ai.look = zFrame + zViewTurn(a, p, ZLOOK_YAW); ai.cut = undefined;
    ai.ph = 1;
    return;
  }
  if (ai.cut === undefined && zFading()) ai.cut = zFrame;          // 80079758 drops the turn after this frame's step
  const cut = ai.cut !== undefined && zFrame > ai.cut;
  const busy = zTurning();
  if ((busy === null ? zFrame < ai.look : busy) && !cut) return;
  ai.cut = undefined;
  if (cut && lure.turn) lure.turn = null;                          // the player's yaw stays where it got to
  // +0x1C6 = the player's yaw (800A89F6) + 0x800: after a full turn that faces the player; a cut turn leaves it short.
  // The view turns for real now (zView; the lure box: lureTurnTick), so p.yaw is where the turn got to.
  ai.yaw = ((p.yaw | 0) + 0x800) & 0xfff;
  zClip(a, zPickClip(a, (gameRand() & 1) | 2), 4, true);   // 80080C54: always a request
  ai.sub = 4; ai.ph = 0; ai.attack = false; zPly.ctl = 1;
}
// The view turn itself, 80079758 each frame while 0x800A8A60 is set, from zLookCalc's state: n frames of yaw +-ys and
// pitch -= ps; then for r >= 7 one frame of r - 6 (r = 6) and six frames of r, r - 1 .. 1 (the turn eases out and ends
// r + 15 past the whole steps, as written); then the clearing frame. A fade (0x800A5CAE & 4) drops it after that
// frame's step. Play mode turns the camera (yaw and pitch); viewer mode turns the player marker the AI reads (yaw).
const zView = {a: null, n: 0, r: 0, ys: 0, ps: 0, dir: 1};
function zViewStart(a, spd) {
  const p = evPlayer; if (!p) return;
  Object.assign(zView, {a}, zLookCalc(a, p, spd || 0x61));
}
function zViewYaw(dy, dp = 0) {                        // dy: game yaw units; dp: head pitch units (positive = down)
  if (typeof play !== 'undefined' && play.on && typeof navLook === 'function') {
    navLook(dy * (Math.PI / 2048) / 0.005, dp * (Math.PI / 2048) / 0.005);   // measured: navLook(n units' worth) moves the camera's game yaw by +n; phi (down) by +n
  }
  if (evPlayer) evPlayer.yaw = ((evPlayer.yaw | 0) + dy) & 0xfff;   // play mode re-reads it from the camera next tick
}
gameEvery(() => {
  if (!zView.a) return;
  if (zView.a.grp !== evGroup || zView.a.dead) { zView.a = null; return; }
  const sg = zView.dir === 1 ? 1 : -1;
  if (zView.n > 0) { zView.n--; zViewYaw(sg * zView.ys, -zView.ps); }
  else if (zView.r >= 7) { zViewYaw(sg * (zView.r - 6)); zView.r = 6; }
  else if (zView.r) { zViewYaw(sg * zView.r); zView.r--; }
  else { zView.a = null; return; }
  if (zFading()) zView.a = null;
});
function zSpeed(a, d) {
  const st = playStates && playStates[a.meta.id];
  const base = zWalk(a);
  let v = base;
  // NOT THE GAME: the viewer's nobody (zRootTick: +0x868 = 1e9, no player in viewer mode) walks at the near speed. The
  // game always has a player, and with it close (game mode, play) the ramp gives x1; the far rung doubled every viewer-mode
  // zombie (user 2026-10-11: "try foot locked version but with original game speed").
  if (d >= 1e9) return Math.min(v, ZSPEED_CAP);
  if (d >= 5001) {
    if (d < 10001) v = Math.trunc(base * 6 / 5);
    else if (d < 15001) v = Math.trunc(base * 3 / 2);
    else if (d < 20001) v = Math.trunc(base * 7 / 4);
    else v = base * 2;
  }
  return Math.min(v, ZSPEED_CAP);
}
// The clip request, 80080B60 / 80080BC0 / 80080C2C / 80080C54. +0x8B0 = mode: 0x180 from B60 and BC0, 1 when the
// clip id carries bit 0x8000 (800F922C hands those back), otherwise the caller's (2, 4, 8, 0x10...). anim_tick 8007FFA4
// commits it over two frames (+0x85C 1 -> 2 -> 0, three when mode <= 1), and 800807B4 runs no AI meanwhile. Then the
// new clip blends in from the old pose: the slots' ci (+0x14) is set to the blend source +0xE and stays there for
// mode / 16 frames (8 at 0x80, 24 at 0x180, 1 at 4), and 800FC108's tail zeroes the velocity while ci == +0xE.
// So every clip change STOPS the zombie: 3 frames for a reaction, 26 for a wake or the return to the walk.
// The viewer used to cut straight to frame 0 and keep walking - the slide after a hit or a wake.
function zClip(a, id, mode = 4, force = false) {
  if (id & 0x8000) { id &= 0x7FFF; mode = 1; }
  const clip = a.meta.clips.find(c => c.frames && c.clip === id);
  if (!clip || (clip === a.clip && !force)) return;
  const n = mode > 1 ? Math.max(1, mode >> 4) : 0;
  // The draw (zDrawPend): a.clip is the request (+0x860) at once, for the AI, but the old clip plays on through the
  // pending frames and the blend starts at the commit, from the pose drawn then. dn = ceil(mode / 16), as recClip.
  // The draw commits on the 2nd frame at every mode: mode <= 1 only keeps the AI out one frame more (+0x85C = 3).
  const dn = mode >= 1 ? Math.max(1, Math.ceil(mode / 16)) : 0, left = 2;
  if (a.zdr) { a.zdr.left = left; a.zdr.n = dn; a.zdr.mode = mode; }
  else if (a.clip && a.W) a.zdr = {clip: a.clip, W: a.W, f: a.f, fa: a.fa, fr: a.fr, xb: a.xb, blend: a.blend, bc: a._blendClip, left, n: dn, mode};
  a.zrs = null;                                     // a reset still pending belonged to the old request
  if (a.ai && a.ai.reqAt !== zFrame) a.ai.heldReq = zHeld(a);   // this tick's parts, before the request (zHeld)
  if (a.ai) a.ai.req860 = id;                       // +0x860, read by 800FCE78 (zCueSpeed)
  a.clip = clip; a.W = new Float32Array(a.bin, clip.off, clip.frames * clip.n * 12); a.f = 0; a.blend = null; a.fa = a.fr = 0;
  a._blendClip = clip;
  a.cs = (a.cs | 0) + 1;                            // this start of a clip (zCueEnd)
  a.xb = null;
  if (a.ai) { a.ai.hold = zFrame + (n ? 2 + n : 3); a.ai.clipMode = mode; a.ai.commitAt = zFrame + (mode > 1 ? 2 : 3); a.ai.reqAt = zFrame; }   // commit: the 2nd frame after (3rd at mode <= 1)
  if (a.ai) a.ai.blendEnd = n ? a.ai.commitAt + n : 0;   // the last tick of ci == srcii (measured for the knock-back: zKnockTick)
  if (a.ai) a.ai.shift3 = mode <= 1 ? a.ai.commitAt : 0;  // 8007FFA4 state 3 (zRootTick); a later request cancels it
}
// The velocity is not applied this frame: a clip request is committing or blending in (zClip), or the viewer's
// own idle-loop fade is running (CLIP_BLEND, not the game - it gets the same stop as the game's own blend).
// On the tick that makes a request the parts still play the old clip: 800FC108's tail tests ci == srcii of those, so a
// velocity set with the request moves (diff00.js 8/3 f476: the near roll's 80080B60(4) and the walk on one tick, the
// game moved 13 where the viewer held). zClip keeps that tick's answer in ai.heldReq.
function zHeld(a) {
  const ai = a.ai;
  if (ai.reqAt === zFrame && ai.heldReq !== undefined) return ai.heldReq;
  return zFrame < (ai.hold || 0) || !!a.blend || !!a.xb;
}
// zClip's request as the game draws it. 8007FFA4 commits on the 2nd frame after the request, at every mode (a mode <= 1
// commit then sits at +0x85C = 3 for one frame with no AI, zRootTick); until then +0x85E is the old clip and 8007EC74
// steps it as before. VM tools/vm/zshift.js (s3_7 801f139c, 0x10 -> 0xE at mode 1, request after f38): f39 the old clip
// steps, f40 (+0x85C 3) the same pose held, f41 frame 0 on the shifted base. The viewer drew mode <= 1 one frame later. The commit captures the pose last drawn (the blend source
// srcii) and sets rframe = tframe = mode, and the sequencer interpolates before it steps: the commit tick draws that
// pose (weight 0), the next dn - 1 ticks blend k / dn, and baked frame j is drawn dn + j ticks after the commit - the
// record ports' rule (rec1c.js recClip; fork VM r16hold.js: 0x16 clip 9 at mode 0x10 draws cf - 1). The trace agrees:
// rows = baked frames + 2 at mode 2 for every traced zombie clip, row 0 = ci srcii, row 1 = key 0. Before, the zombie
// switched its drawn clip at the request and started the blend there: two frames ahead of the game, so the 0x1C lunge's
// last key was drawn two ticks before the AI's 800F8728 saw it. The zombies step before zTick (gameEvery order), so the
// pending frames are counted here, one per step, not from zFrame.
// The t 8007FDEC reads next frame: the pose the parts hold now. While a request is pending (a.zdr) that is the old
// clip's (zDrawPend steps it), not the requested clip a.clip already names. 3/7 VM f628 knock request: +0x868 stayed on
// the old pose until the commit, the viewer read the knock pose two frames early.
function zDrawnT(a) {
  const d = a.zdr;
  if (!d) return evDistT(a);
  const keys = ['clip', 'W', 'f', 'fa', 'fr', 'xb', 'blend', '_blendClip'], cur = {};
  for (const k of keys) cur[k] = a[k];
  a.clip = d.clip; a.W = d.W; a.f = d.f; a.fa = d.fa; a.fr = d.fr; a.xb = d.xb; a.blend = d.blend; a._blendClip = d.bc;
  const t = evDistT(a);
  for (const k of keys) a[k] = cur[k];
  return t;
}
// 800FCE78 (record 0x00's tick, last): after a request (+0x860 >= 0), on the first tick whose part 1 plays forward
// (ti > ci as the previous sequencer pass left it, +0x85C == 0), 800F86E4(actor, speed) writes +0x0D = speed and
// +0x10 rframe = 0 into every part, then +0x860 = -1. The key each part is in ends at once: from that sequencer pass
// every coordinate runs rframe / 0x10 ticks ahead of the uninterrupted clip the bake holds. models/zreset.json
// (tools/zreset.py from the fork's zreset_fork.py, the trace_clips.py fwd_reset rule): per model, clip and mode the trace row of the reset
// (always dn + 1: the step that would draw baked frame 1) and part 1's lost span. The viewer draws one baked frame for
// every coordinate, so part 1's shift is taken for all (as seqlive.js); coordinate 1 is +0x868's (EV_DIST_COORD).
// VM 3/7 f628 knock (clip 8, mode 4): commit f630, reset f632, the game drew baked frame 2 where the viewer drew 1, and
// +0x868 differed for 90 frames. The table is the reset at speed 0x10; a walk request can set more (zCueSpeed below).
// A same-clip request: 80080BC0 sets only +0x862 = 0 (no +0x860, no commit); 80080B60 / C2C / C54 always arm and commit
// (zClip's force).
let ZRESET = null;
fetch('models/zreset.json?v=1791196000').then(r => r.json()).then(j => { ZRESET = j.models; }).catch(() => {});
// 800FCE78 in full (zombie.js has it VM-exact): a state machine at scratch +0x84. Idle (0), it takes the first request
// it sees (+0x860 >= 0): a walk (1..5 / 0x26..0x29) -> 1, any other -> 2, and keeps that state through later requests;
// state 1 drops to 0 when +0x860 stops being a walk (the next call takes it as 2). Once +0x85C is 0 and part 1, as the
// last sequencer pass left it, plays forward (ti > ci: never on the commit frame, where ci is the capture slot),
// 800F86E4 sets every part's speed to (n + 1) * 0x10 from state 1 - n = ceil(|rolled speed - 13| / 4), so 0x10 .. 0x40
// for 13 .. 25 - or 0x10 from state 2, and rframe 0; +0x860 = -1. The speed holds to the next commit: in 0/4 and 0/6 a
// zombie rolled 21 walks its clip at 0x30, three keys' time a tick (198 and 794 part rows of 900 frames, VM
// tools/vm/zspeed.js). A walk requested over a pending other request keeps 0x10 (0/2 f781 clip 22, f783 clip 4 over it,
// f787 0x10: tools/vm/zcue.js). zspeed.js runs this machine on seqlive.js against the game: 0 mismatches in 0/2, 0/4,
// 0/6 (door entries) and s3_7, s12_12.
// The viewer: every zombie with a GsSEQ table (models/zseq.json, tools/zseq.py) keeps a live sequencer a.zl from each
// commit (zDrawPend), stepped once a tick before the AI (the game's pass at the end of the frame before), and the AI's
// last step runs the machine (zCueSpeed). So after the AI a.zl holds the game's state of the frame before; the picture
// of this frame is one more step, with this tick's speed applied (zLivePeek). A speed other than 0x10 draws from that
// peek (zLiveDraw, after the AI, a.zlFast) until the next commit; at 0x10 the bake and zResetArm above draw, as before.
// Checked in 0/4 (lure on): at 0x10 the peek's frame is the bake's a.f on every tick; drawing a.zl itself ran one
// frame behind (24 of 24 ticks).
let ZSEQ = null;
fetch('models/zseq.json?v=1791340100').then(r => r.json()).then(j => { ZSEQ = j.models; }).catch(() => {});
function zLiveStart(a, mode) {
  const seq = ZSEQ && a.ai && a.meta && ZSEQ[a.meta.id];
  a.zl = seq && a.clip && typeof SEQL !== 'undefined' ? SEQL.make({seq}, a.clip.clip, mode, 0) : null;
  a.zlFast = false; a.zlApply = 0;
}
// the pose the game draws this frame: a.zl stepped once more with this tick's speed (state restored after)
function zLivePeek(a) {
  const L = a.zl, keep = L.ss.map(s => Object.assign({}, s)), n = L.n, f = L.f, live = L.live;
  if (a.zlApply) L.speed(a.zlApply);
  L.step();
  const p = L.pose(), s1 = L.ss[1];
  p.speed = s1 ? s1.speed : 0x10;
  L.ss = keep; L.n = n; L.f = f; L.live = live;
  return p;
}
function zLiveDraw(a) {
  if (!a.zl || a.zdr) return;
  const p = zLivePeek(a);
  a.zlFast = p.speed !== 0x10;
  if (!a.zlFast || p.f === undefined || zFootDriven(a) || a.xb || a.blend) return;
  const w = clipWrap(a), f = Math.max(0, Math.min(w.end - 1, p.f));
  a.f = Math.floor(f); a.fr = a.f + 1 < w.end ? f - a.f : 0; a.held = false; a.zrs = null;
  actorPose(a);
}
function zCueSpeed(a) {
  const ai = a.ai, req = ai.req860 === undefined ? -1 : ai.req860, k = ai.k84 | 0;
  const walk = req > 0 && (req < 6 || (req < 0x2A && req > 0x25));
  if (k === 0) { if (req >= 0) ai.k84 = walk ? 1 : 2; return; }
  if (zFrame < (ai.commitAt || 0)) return;                  // +0x85C != 0: the request is still committing
  if (k === 1 && !walk) { ai.k84 = 0; return; }
  const s1 = a.zl && a.zl.ss[1];
  if (!s1 || s1.ti <= s1.ci) return;
  let d = Math.abs((ai.speed === undefined ? 13 : ai.speed) - 13), n = 0;   // the rolled speed (zWalk), not rolled here
  for (; d > 0; d -= 4) n++;
  a.zlApply = k === 1 ? (n + 1) * 0x10 : 0x10;
  ai.req860 = -1; ai.k84 = 0;
}
function zResetArm(a, mode) {
  a.zrs = null;
  const t = ZRESET && a.meta && ZRESET[a.meta.id], c = t && a.clip && t[String(a.clip.clip)];
  const r = c && (c[String(mode)] || c.d);
  if (r && r[1] > 0) a.zrs = {row: 0, R: r[0], sh: r[1]};
}
function zDrawPend(a) {
  const d = a.zdr, keys = ['clip', 'W', 'f', 'fa', 'fr', 'xb', 'blend', '_blendClip'];
  const cur = {}; for (const k of keys) cur[k] = a[k];
  const old = () => { a.clip = d.clip; a.W = d.W; a.f = d.f; a.fa = d.fa; a.fr = d.fr; a.xb = d.xb; a.blend = d.blend; a._blendClip = d.bc; };
  const back = () => { for (const k of keys) a[k] = cur[k]; };
  if (--d.left > 0) {                               // a pending frame: the old clip steps and is drawn
    old(); a.zdr = null; a._zdp = true;
    evAnimStep(a); a._zdp = false;
    a.zdr = d; d.f = a.f; d.fa = a.fa; d.fr = a.fr; d.xb = a.xb; d.blend = a.blend; d.bc = a._blendClip;
    back();
    return true;
  }
  let from = null, raw = null;                      // the commit: the pose drawn last frame
  if (d.n && d.clip.n === cur.clip.n) {
    old();
    from = new Float32Array(d.clip.n * 12);
    for (let k = 0; k < d.clip.n; k++) from.set(actorCoordMat(a, k), k * 12);
    raw = eulCapture(a, d.clip.n);                  // its raw key records (eulXb: the game's Euler blend)
    back();
  }
  a.zdr = null;
  a.xb = d.n ? {from, raw, i: 0, n: d.n} : null;    // no from (another rig): frame 0 held for the dn ticks
  zResetArm(a, d.mode);
  zLiveStart(a, d.mode);                            // 800FCE78's speed-up runs on it (zCueSpeed)
  actorPose(a);
  return true;
}
// Ticks until baked frame 0 of the requested clip is drawn (the pending frames, then the blend).
function zDrawLag(a) { return (a.zdr ? a.zdr.left + a.zdr.n : 0) + (a.xb ? a.xb.n - a.xb.i : 0); }
// NOT THE GAME - the "foot lock" checkbox (index.html, off by default since 2026-10-12; false here so the node harnesses, which have
// no page, run the game's walk). Retail moves a zombie at +0x866 a frame whatever its legs do (8007FB08; the clips carry
// no root motion) and plays the walk clip at 800FCE78's speed, so the planted foot skates. With the box on the body keeps
// the game's travel - viewer mode moves it at the game's velocity (zMove), game mode draws the game's own positions - and
// the walk clip's PACE follows the ground covered instead of the clock: one loop of the clip per stride (the planted
// foot's backward travel over the loop, model space, +Z: the model faces -Z), played at a steady rate, frames a tick =
// (the body's move along its facing + ZFOOT.turnR per radian turned, so a turn in place steps) / the mean step. The
// clip's own foot travel is not even (clip 38: ~0 for frames 52 - 65, 18 at frame 51), so within a stride the mesh is
// drawn ahead of or behind the game's position along the facing by dev = steady travel - the clip's (zFootCum, about
// +-50 units; a.fzo in actorPose): the body surges as it steps and the planted foot stays put. Positions, collision and
// the AI keep the game's values; only the drawn mesh moves. What dev leaves (the clip's sideways drift, turns swinging
// the feet round the origin) the planted-foot pin takes up (zFootPin, a.fxc / a.fzc); a stop eases the pace down
// (ZFOOT_STOP) instead of freezing the legs, and the loop's seam lasts as long as its pose change (T.seam). Walk clips
// only (ZKEEP_CLIP); the box off gives the game's playback back. User 2026-10-11: "fix the other issues for foot
// locked mode".
// History: 2026-10-04's version played the clip at speed / mean frames a tick (clamped 0.5 - 2.5) and spread the
// velocity over the step; it was turned off ("zombies in the viewer mode move much faster than in the game mode": with
// nobody to chase, zSpeed's distance ramp doubled the walk, and the legs ran at the clamp). 2026-10-11 (user): "try foot
// locked version but with original game speed"; "the game mode should match original game for now, turn on footlocked
// gamespeed version in game mode if the checkbox is on" (gamevm.js gvmFootFrame / gvmFootDraw, draw only). The first
// build paced the clip by the foot table itself (each frame took as many ticks as its foot travel needed): the frames
// where the foot barely moves went by in one tick, 1 -> 6 frames a tick, and the user: "the animations became jerky,
// some movements snap into place instead of smooth motions". Measured, clip 38 in 0/000, the lower foot's slide along the
// facing per tick (single support): game playback 12.1 (net +7.6 forward: the skate), foot-paced 3.3 (frame step change
// 1.17 a tick), steady pace without the offset 12.4 (net 1.2).
let zFootLock = false;
setTimeout(() => {
  const c = $('evFootLock');
  if (c) { zFootLock = c.checked; c.onchange = () => { zFootLock = c.checked; }; }
}, 0);
const ZFOOT_MIN = 4, ZFOOT_TOL = 15, ZFOOT_EASE = 0.8, ZFOOT_STALL = 0.25, ZFOOT_STOP = 0.6;
// the planted-foot pin (zFootPin): leak a tick, the largest correction and the most it moves in a tick (model units),
// the corner hysteresis, the shortest stance (frames)
const ZPIN = {leak: 0.96, max: 100, rate: 12, chys: 2, run: 3};
// smooth: the foot travel is averaged over +-smooth frames (round the loop) before dev is taken, so the surge has no
// corners (the "planted" foot is a guess that can flip between toe and heel corners, clip 38 frames 52 - 65); hi caps
// a frame at hi x the mean (a pose jump in the bake). zFootGen++ drops the cached tables (a tuning test).
const ZFOOT = {smooth: 2, hi: 3, turnR: 40};
let zFootGen = 0;
// per clip: step[f] = the planted foot's backward travel from frame f to the next shown (f + 1, at the end the loop
// start lf), cum = its running sum, loop = one cycle from lf, mean = loop / its frames, dev[f] = the steady travel
// minus the clip's at frame f (mean over the loop 0; dev[end] = dev[lf]). null for a clip that does not loop or barely
// walks.
function zFootCum(a) {
  const c = a.clip;
  if (!c || !a.meta || !a.bin) return null;
  if (c._fcum !== undefined && c._fgen === zFootGen) return c._fcum;
  c._fgen = zFootGen;
  const d = a.meta, n = c.n, w = clipWrap(a), end = w.end, W = new Float32Array(a.bin, c.off, c.frames * n * 12);
  const lf0 = clipLoopFrom(c), lf = lf0 >= 0 ? Math.min(lf0, end - 1) : w.kind === 'cycle' ? w.at : -1;
  if (end < 3 || lf < 0) return (c._fcum = null);
  if (!d._byK) { d._byK = []; d.corners.forEach(q => (d._byK[q[3]] || (d._byK[q[3]] = [])).push(q)); }
  const P = (f, k, q) => {
    const m = W.subarray((f * n + k) * 12, (f * n + k + 1) * 12);
    return [m[0] * q[0] + m[1] * q[1] + m[2] * q[2] + m[9], m[3] * q[0] + m[4] * q[1] + m[5] * q[2] + m[10], m[6] * q[0] + m[7] * q[1] + m[8] * q[2] + m[11]];
  };
  const low = (f, k) => {            // the lowest corner of coordinate k in frame f (game y points down): [corner, position]
    let b = null;
    for (const q of d._byK[k] || []) { const p = P(f, k, q); if (!b || p[1] > b[1][1]) b = [q, p]; }
    return b;
  };
  const mean = [];
  for (let k = 0; k < n; k++) { if (!d._byK[k]) continue; let s = 0; for (let f = 0; f < end; f++) s += low(f, k)[1][1]; mean.push([s / end, k]); }
  if (mean.length < 2) return (c._fcum = null);
  mean.sort((p, q) => q[0] - p[0]);
  const feet = [mean[0][1], mean[1][1]], step = new Float64Array(end), plant = new Uint8Array(end);
  for (let f = 0; f < end; f++) {
    const g = f + 1 < end ? f + 1 : lf, l = feet.map(k => low(f, k)), y0 = Math.max(l[0][1][1], l[1][1][1]);
    let best = null;
    for (let j = 0; j < 2; j++) {
      if (l[j][1][1] < y0 - ZFOOT_TOL) continue;
      const p1 = P(g, feet[j], l[j][0]), dz = p1[2] - l[j][1][2], m = Math.hypot(p1[0] - l[j][1][0], dz);
      if (!best || m < best[1]) best = [dz, m, j];
    }
    step[f] = Math.max(0, best[0]); plant[f] = best[2];
  }
  let s = 0;
  for (let f = lf; f < end; f++) s += step[f];
  const mu = s / (end - lf);
  if (!(mu >= ZFOOT_MIN)) return (c._fcum = null);
  const raw = step.slice(), L = end - lf, K = ZFOOT.smooth, cum = new Float64Array(end + 1);
  for (let f = 0; f < end; f++) {
    let s = 0;
    for (let j = -K; j <= K; j++) {
      const g = f >= lf ? lf + (((f + j - lf) % L) + L) % L : Math.max(0, Math.min(end - 1, f + j));
      s += raw[g];
    }
    step[f] = Math.min(ZFOOT.hi * mu, s / (2 * K + 1));
    cum[f + 1] = cum[f] + step[f];
  }
  // the pin's planted foot per frame (zFootPin): the step's (the slower of the feet within ZFOOT_TOL of the lowest).
  // Runs shorter than ZPIN.run frames take their neighbours' foot. (Choosing by the least slide if held instead, with a
  // height cost, kept a raised foot pinned while the grounded one slid: clip 22 along 4.7 -> 9.7 a tick.)
  for (let pass = 0; pass < 2; pass++) {
    for (let f = 0; f < end; f++) {
      if (f > 0 && plant[f] === plant[f - 1]) continue;
      let r = 1;
      while (r < end && plant[(f + r) % end] === plant[f]) r++;
      if (r < ZPIN.run && f > 0) for (let i = 0; i < r && f + i < end; i++) plant[f + i] = plant[f - 1];
    }
  }
  // the seam (end - 1 -> lf) lasts `seam` frames of the phase, not 1: its pose change over a normal step's (the mean
  // coordinate move, 0.25 - 2). Clip 38's last frame is a third of a step short of frame 0 (3.4 against ~9), and a
  // whole frame there dipped the body's motion once a loop.
  const td = (f, g) => {
    let e = 0;
    for (let k = 0; k < n; k++) { const o = (f * n + k) * 12, q = (g * n + k) * 12; e += Math.hypot(W[o + 9] - W[q + 9], W[o + 10] - W[q + 10], W[o + 11] - W[q + 11]); }
    return e;
  };
  const sn = L >= 3 ? (td(end - 2, end - 1) + td(lf, lf + 1)) / 2 : 0;
  const seam = sn > 0 ? Math.max(0.25, Math.min(2, td(end - 1, lf) / sn)) : 1;
  const loop = cum[end] - cum[lf], ms = loop / (L - 1 + seam), dev = new Float64Array(end + 1);
  let dm = 0;
  for (let f = 0; f <= end; f++) dev[f] = ms * (f < end ? f - lf : L - 1 + seam) - (cum[f] - cum[lf]);
  for (let f = lf; f < end; f++) dm += dev[f];
  dm /= L;
  for (let f = 0; f <= end; f++) dev[f] -= dm;
  return (c._fcum = {end, lf, step, cum, mean: ms, loop, feet, dev, plant, seam});
}
// the pose at phase pf (frames, fractional; the seam end - 1 -> lf lasts T.seam; past it the phase wraps into the loop):
// a.f, a.fr toward a.fto (actorCoordMat), and a.fzoT = dev there (the offset zFootOff draws). Returns pf wrapped.
function zFootSet(a, pf) {
  const T = zFootCum(a), e1 = T.end - 1;
  if (pf >= e1 + T.seam) pf = T.lf + (pf - T.lf) % (e1 - T.lf + T.seam);
  if (!(pf >= 0)) pf = 0;
  const f = Math.min(e1, Math.floor(pf));
  a.f = f; a.fr = f === e1 ? Math.min(1, (pf - f) / T.seam) : pf - f; a.fto = f + 1 < T.end ? f + 1 : T.lf;
  a.fzoT = T.dev[f] + (T.dev[f + 1] - T.dev[f]) * a.fr;
  return pf;
}
function zFootPhase(a) {
  const T = zFootCum(a), f = Math.max(0, Math.min(a.f | 0, T.end - 1)), r = Math.min(1, a.fr || 0);
  return f + (f === T.end - 1 ? r * T.seam : r);
}
// The drawn offset (model-space Z, actorPose): the lock's dev while it runs, 0 when it does not; whatever was drawn at
// a switch (on / off, a new clip, a break in the phase) eases out by ZFOOT_EASE a tick instead of jumping.
function zFootOff(a, on, brk) {
  const tgt = on ? a.fzoT || 0 : 0, cont = on === !!a._fon && !brk;
  a.fze = cont ? (a.fze || 0) * ZFOOT_EASE : (a.fzo || 0) - tgt;
  if (Math.abs(a.fze) < 0.25) a.fze = 0;
  a.fzo = tgt + a.fze; a._fon = on;
}
// NOT THE GAME, draw only: the planted-foot pin. dev (a.fzo) evens out the clip's foot travel along the facing, but the
// planted foot still moves in the room: the bake's own sideways drift (clip 38 frames 29 - 38: 5 - 9 a frame; clip 22's
// shorter stance drifts ~45 sideways), what dev's smoothing leaves, and every turn, which swings the whole mesh round
// the body's origin (the feet stand up to ~175 either side of it). The pin holds the planted foot's lowest corner where
// it was: each tick the corner's move in the room is taken back into a model-space correction (a.fxc, a.fzc; actorPose),
// at most ZPIN.rate a tick (more is a foot that still sweeps as it lands - clip 22 frames 46 - 48, 100+ a frame at
// ground height - and is let slip rather than thrown at the body), which leaks toward 0 (ZPIN.leak a tick, at most
// ZPIN.max long), so the body sways over the foot and re-centres on the game's position over the next steps. The foot
// is T.plant's for the frame (zFootCum: the step table's), the corner its lowest (kept while within ZPIN.chys of it, so
// a rolling foot hands heel to toe); a new foot or corner is pinned where it is drawn. k: ticks elapsed (game mode:
// render frames counted in game frames). on false: the correction eases out (ZFOOT_EASE a tick). The room position
// uses a.o's matrix as drawn, so the caller sets a.o first.
// Measured (scripted paths through zFootStep, 600 ticks; the lower foot's slide a tick in single support, along /
// sideways; dev only -> with the pin): clip 38 walking 13 a tick 2.1 / 3.0 -> 1.0 / 0.5, 20 a tick 2.8 / 4.3 -> 1.4 /
// 0.8, curving 16 a tick 4.4 / 4.7 -> 1.5 / 1.0; clip 22 walking 13 6.9 / 5.2 -> 4.0 / 1.8 (its landing sweep), curving
// 10.2 / 6.0 -> 5.4 / 1.4. The game's own playback, live in 0/000: clip 38 8.6 / 3.0, clip 22 16.1 / 5.7. The price is
// sway: the hips' second difference 3.5 -> 5.2 a tick (q99 10 -> 20). Not fixed: a turn in place (32 a tick: still
// ~6 - 8 a tick; the walk clip steps far too slowly to turn on, and stepping it faster slides the feet back), and the
// knock-back, whose clips (6, 7) barely step (the planted foot moves 18 - 61 while the game shoves the body ~440).
// Ruled out: choosing the planted foot by the least slide if held (with a height cost) kept a raised foot pinned while
// the grounded one slid (clip 22 along 4.7 -> 9.7); pinning by the lower foot with a height hysteresis threw the body
// after clip 22's landing sweep (jerk q99 67 - 115).
function zFootPin(a, k, on, reset) {
  if (!on || !zFootCum(a)) {
    a.fpin = null;
    for (const n of ['fxc', 'fzc']) if (a[n]) { a[n] *= Math.pow(ZFOOT_EASE, k); if (Math.abs(a[n]) < 0.25) a[n] = 0; }
    return;
  }
  const T = zFootCum(a), d = a.meta;
  a.o.updateMatrix();
  const M = a.o.matrix.elements, ox = a.fxc || 0, oz = (a.fzo || 0) + (a.fzc || 0);
  const at = (m, q) => {   // [room x, room z, model y (game y: down)] of corner q under coordinate matrix m, as drawn
    const x = m[0] * q[0] + m[1] * q[1] + m[2] * q[2] + m[9] + ox, y = m[3] * q[0] + m[4] * q[1] + m[5] * q[2] + m[10];
    const z = m[6] * q[0] + m[7] * q[1] + m[8] * q[2] + m[11] + oz;
    return [M[0] * x + M[4] * y + M[8] * z + M[12], M[2] * x + M[6] * y + M[10] * z + M[14], y];
  };
  const j = T.plant[Math.max(0, Math.min(T.end - 1, a.f | 0))], m = actorCoordMat(a, T.feet[j]);
  let lo = null;
  for (const q of d._byK[T.feet[j]]) { const v = at(m, q); if (!lo || v[2] > lo.v[2]) lo = {q, v}; }
  let pin = reset ? null : a.fpin, q = lo.q, v = lo.v;
  if (pin && pin.j === j && pin.q !== q) { const w = at(m, pin.q); if (w[2] >= v[2] - ZPIN.chys) { q = pin.q; v = w; } }
  if (!pin || pin.j !== j || pin.q !== q) pin = a.fpin = {j, q, x: v[0], z: v[1]};
  else {
    const rx = pin.x - v[0], rz = pin.z - v[1], det = M[0] * M[10] - M[8] * M[2];
    if (Math.abs(det) > 1e-9) {
      let ux = (M[10] * rx - M[8] * rz) / det, uz = (M[0] * rz - M[2] * rx) / det;
      const u = Math.hypot(ux, uz), um = ZPIN.rate * k;
      if (u > um) {        // the rest of the move slips: the pin follows the foot, not chased later
        const sx = ux * (1 - um / u), sz = uz * (1 - um / u);
        pin.x -= M[0] * sx + M[8] * sz; pin.z -= M[2] * sx + M[10] * sz;
        ux -= sx; uz -= sz;
      }
      a.fxc = ox + ux; a.fzc = (a.fzc || 0) + uz;
    }
  }
  const cx0 = a.fxc || 0, cz0 = a.fzc || 0, lk = Math.pow(ZPIN.leak, k);
  let cx = cx0 * lk, cz = cz0 * lk;
  const h = Math.hypot(cx, cz);
  if (h > ZPIN.max) { cx *= ZPIN.max / h; cz *= ZPIN.max / h; }
  a.fxc = cx; a.fzc = cz;
  pin.x += M[0] * (cx - cx0) + M[8] * (cz - cz0); pin.z += M[2] * (cx - cx0) + M[10] * (cz - cz0);   // the slip
}
// Viewer mode: is this zombie's clip phase the foot lock's this tick (evAnimStep leaves the frame to zMove)?
// Zombies only (record 0x00, behaviour <= 0x0A, as gamevm.js gvmFootFrame0): rec0b.js gives 0x0B a.ai too and its run is
// clip 2, inside ZKEEP_CLIP, but only zMove calls zFootStep - 16/7's 0x0B slid along its path on a frozen frame 0.
function zFootDriven(a) {
  return zFootLock && !!a.ai && !!a.e && a.e.behaviour <= 0x0A && !a.dead && !a._zdp && !(typeof GVM !== 'undefined' && GVM.on) && !!a.clip &&
    ZKEEP_CLIP.has(a.clip.clip) && !a.xb && !a.blend && !a.zdr && !!zFootCum(a);
}
// zMove's half: the phase steps by the ground covered this tick (dx, dz: the body's move; yaw: the viewer's facing).
// stall: the body covered under ZFOOT_STALL of the move the AI asked for (walking into a wall): the legs walk in place
// one frame a tick as the game's do, and the offset eases out. A frozen mid-stride pose read as the animation stopping.
// A stop (no move asked: a held tick, the wander's wall turn) does not freeze the legs either: the pace falls by
// ZFOOT_STOP a tick (the pin takes up the last of the step).
function zFootStep(a, dx, dz, yaw, stall) {
  const th = yaw * Math.PI / 2048, along = dx * Math.sin(th) + dz * Math.cos(th);
  let turn = 0;
  if (a._fyaw !== undefined) { let dy = (yaw - a._fyaw) & 0xfff; if (dy > 0x800) dy -= 0x1000; turn = Math.abs(dy) * Math.PI / 2048 * ZFOOT.turnR; }
  a._fyaw = yaw;
  const brk = a._fclip !== a.clip || a._ftick !== zFrame - 1;
  if (brk) a._fph = zFootPhase(a);                    // a new clip or a break: from the frame shown
  a._fclip = a.clip; a._ftick = zFrame;
  const want = stall ? 1 : (Math.max(0, along) + turn) / zFootCum(a).mean;
  a._frate = brk || stall ? want : Math.max(want, (a._frate || 0) * ZFOOT_STOP);
  a._fph = zFootSet(a, a._fph + a._frate);
  zFootOff(a, !stall, brk);
  a.o.rotation.y = ((yaw + 2048) & 0xfff) * Math.PI / 2048;   // zFace's, which runs after the mover
  zFootPin(a, 1, !stall, brk);
  actorPose(a);
}
function zInCone(a, p, half) {   // player on opposite sides of the rays yaw+-half (mirrored as in evFacingBlocked)
  const y = a.ai.yaw, x0 = a.o.position.x, z0 = a.o.position.z;
  const ray = t => [x0 + Math.sin(t * Math.PI / 2048) * 100, z0 + Math.cos(t * Math.PI / 2048) * 100];
  const side = q => (q[1] - z0) * (p.x - x0) - (q[0] - x0) * (p.z - z0);
  return side(ray((y - half) & 0xfff)) > 0 && side(ray((y + half) & 0xfff)) < 0;
}
// ACTOR FLAG 0x40 = IN THE PLAYER'S VIEW. TEST.BIN 80082DA8, called every frame from the per-actor
// update 80080400: two rays 100 ahead of the player at player yaw +0x226 and -0x226 (+-48.3 deg);
// if +0x2A == 1 and the actor lies between them, +0x320 |= 0x40, else &= ~0x40. (The flat Ghidra
// dump truncated the `ori 0x40` at a bad jump, which is why this was once 'never written'.)
// The rays are 8006FE90((800A89F4 pitch, yaw +-0x226, roll), 100) and the tests 8007C740 (player, ray, actor x, z): the
// first > 0 and the second < 0 sets it, i.e. the wedge around game yaw + 0x800 = the viewer's yaw. Ported in the game's
// integers (the player's pitch / roll are 0): the float angle form disagreed near the edge (2/0 f425, a 0x0B hunter
// in view for the viewer and not for the VM, so it wandered instead of turning 0x55).
const ZVIEW_HALF = 0x226;
// 800F8944: does the zombie->player segment cross any list-B segment (two-sided, strict)?
function zSightBlocked(a, p) {
  const ax = Math.trunc(a.o.position.x), az = Math.trunc(a.o.position.z), bx = Math.trunc(p.x), bz = Math.trunc(p.z);
  // 800F8944 as written: integer positions, and a cross product < 1 (zero included) counts as -1
  const side = (x1, z1, x2, z2, x, z) => ((z2 - z1) * (x - x1) - (x2 - x1) * (z - z1)) < 1 ? -1 : 1;
  for (const s of (typeof nav !== 'undefined' && nav.sight) || []) {
    if (side(s[0], s[1], s[2], s[3], ax, az) * side(s[0], s[1], s[2], s[3], bx, bz) < 0 &&
        side(ax, az, bx, bz, s[0], s[1]) * side(ax, az, bx, bz, s[2], s[3]) < 0) return true;
  }
  return false;
}

function zInView(a, p) {
  const px = p.x | 0, pz = p.z | 0, ax = a.o.position.x | 0, az = a.o.position.z | 0, g = ((p.yaw | 0) - 0x800) & 0xfff;
  const side = (q, x, z) => (Math.imul(q.Z, x - px) - Math.imul(q.X, z - pz)) | 0;   // 8007C740 with the ray relative to the player
  if (side(evRotv(0, g + ZVIEW_HALF, 100), ax, az) < 1) return false;
  return side(evRotv(0, g + ZVIEW_HALF - 0x44C, 100), ax, az) < 0;
}
// The placement tables of 8007467C, [80063588][n] (placement.js explains them; the room build needs them first).
const PL_RND = {0: {1: [80, 100], 2: [70, 90, 100]}, 1: {1: [20, 100], 2: [10, 30, 100]}};   // [80063588][n]
let PL_63588 = 0;                 // the panel's checkbox: the 0x80063588 = 1 odds
// 8007467C itself: the group the list-1 cursor ends on. The chain is laid out flat (header, entries, next header...),
// and the walk is ported on that layout because its skip loops are not symmetric:
//   - a progress or path skip (8007473C / 800747B0) advances to the next header but does not step over one, so from a
//     header it stays put: skipping n > 1 groups that way only ever moves one group (every progress header in the data
//     has n = 1, and no room uses a path header, so this changes nothing measured; it is ported as the code is).
//   - the random skip (80074910) steps 4 bytes past each header it reaches, so it skips exactly `roll` groups.
//   - a progress header with 0x400 re-reads the header the cursor now points at (800746B0); without 0x400 it falls
//     through to the random pick with its own n, from wherever the skip left the cursor (no room uses that form).
// roll = rand() & 0xFF (80011558), read only when the random branch is reached; flag(id) = 8008FDF0(0x80063750, id);
// path(g) = the 2-bit slot of the word array 0x800B5098 (the viewer keeps no path state: 0, i.e. this group).
function plWalk(gs, roll, flag, path) {
  const F = [];
  gs.forEach((g, k) => { F.push(k); g.spawns.forEach(() => F.push(-1)); });
  F.push(gs.length);                                              // what follows the chain reads as a header
  const hdr = p => p >= F.length || F[p] >= 0, at = p => Math.min(F[Math.min(p, F.length - 1)], gs.length - 1);
  const skip = (s, n) => { for (let a = 0; a < n; a++) if (!hdr(s)) { do s++; while (!hdr(s)); } return s; };
  let cur = 0;
  for (let guard = 0; guard < 64; guard++) {
    const g = gs[at(cur)], h = g.header, n = (((h & 0x300) >> 8) + 1) & 3;
    let s = cur + 1;
    if ((h & 0xC00) === 0xC00) {
      if (!n) return at(cur);
      const k = path ? path(g) & 3 : 0;
      return k ? at(skip(s, k)) : at(cur);
    }
    if (!(h & 0x800)) {
      if (flag(g.flag)) { s = skip(s, n); cur = s; }
      else if (h & 0x400) return at(cur);
    }
    if (h & 0x400) continue;
    const t = PL_RND[PL_63588][n];
    if (!t) return at(cur);                                       // n 0 / 3 read an unset table pointer (s3): OPEN, no room has one
    const r = typeof roll === 'function' ? roll() & 0xFF : roll & 0xFF;
    let a = 0;
    while (a < n && Math.trunc(t[a] * 0x33 / 0x14) < r) a++;
    if (!a) return at(cur);
    for (; a > 0; a--) { if (!hdr(s)) { do s++; while (!hdr(s)); } s++; }
    return at(s - 1);
  }
  return at(cur);
}
// The group this load of rm takes, rolled once per load and shared by the spawner (events.js) and the load's
// live-enemy count (controls.js navLiveLoad). Flags are read as they are at the load. rm._plForce pins a group.
function plPick(rm) {
  const gs = rm.spawn_groups || [];
  if (!gs.length) return 0;
  if (rm._plForce !== undefined) return rm._plForce;
  if (rm._plGi === undefined) {
    const fl = id => id != null && id >= 0 && typeof evFlag === 'function' && evFlag(id);
    rm._plGi = plWalk(gs, () => { rm._plRoll = gameRand() & 0xFF; return rm._plRoll; }, fl, null);
  }
  return rm._plGi;
}
let zFrame = 0;
// 80011558, the game's rand(): libc rand (15 bits) times the frame counter 0x800635A0, a signed 32-bit product (the
// libc value comes from Math.random here). Callers take & 1 / & 3 / & 0xFF or a signed % of it, so the odds follow the
// counter: on an even frame & 1 is always 0 (1 in 4 overall, not 1 in 2), & 3 is 0 half the time, and every roll made
// in one frame shares the counter's low bits. The counter is GCLK.fc (gameclock.js: 0 at a stage start, TEST
// 0x8006D304, running on through doors and scenes); zFrame is the zombie tick's own count.
function gameRand() { return Math.imul(Math.floor(Math.random() * 0x8000), GCLK.fc | 0); }
// 800FC660, the groan, after the sub-state bodies in mode 1 (800FC108's default arm: not in the get-up clips, not in
// mode 2, the knock-back): every 32 frames (0x800635A0 & 0x1F == 0, the same frame for every zombie) unless +0x318 is
// 0 or 10, 800F85FC(actor, b, c): (0x13, 10) when the counter's bit 0x20 is clear and the yaw did not change this
// frame, else (0x11, 9). zFrame stands in for the game's frame counter. Cued ahead by the output latency (sound.js sndCueFc; the id is
// read off the cued frame too; the yaw test is this tick's). Cue from the fork (re-demo, 2026-10-05).
// st0: the sub-state the tick started with. 800FC660 reads +0x318, and a transition the tick asked for sits in +0x31A
// until 8007FF80 commits it after the tick, so a zombie woken out of 0 / 10 does not groan on its wake tick (diff00.js
// 0/6 f0: the viewer read the new 4 and groaned).
function zGroan(a, y0, st0) {
  const st = st0 !== undefined ? st0 : a.ai.sub;
  if (st === 0 || st === 10) return;
  const fc = zFrame + (typeof sndCueTicks === 'function' ? sndCueTicks() : 0);
  if (fc & 0x1F) return;
  if (!(fc & 0x20) && a.ai.yaw === y0) zSnd(a, false, 0x13, 10); else zSnd(a, false, 0x11, 9);
}
// A sound the record plays when the clip finishes (800F8728(actor, 1, 1) then 800F8598): sent sndCueTicks() ticks
// before the tick zClipDone holds (zDoneIn, the key trace; without one the last baked frame, a blend-in holding frame 0
// for its own ticks), once per clip start (a.cs). With the cue off it fires on that tick.
function zCueEnd(a, key) {
  const ai = a.ai, w = a.clip ? clipWrap(a) : null;
  if (!ai || !w || ai[key] === a.cs) return false;
  const din = zDoneIn(a);                          // the tick zClipDone holds (the trace), else the baked end
  const left = din !== null ? din : (w.end - 1 - a.f) + zDrawLag(a);
  if (left > (typeof sndCueTicks === 'function' ? sndCueTicks() : 0)) return false;
  ai[key] = a.cs; return true;
}
// One zombie's record tick (800FD180 with 800FC108's tables), run by zTick for every zombie the frame does not skip (the
// commit wait above: 800807B4 calls the record tick only when +0x85C == 0). Split out of zTick so tools/vm/diff00.js can
// run it against the game's tick one actor at a time; p is the target (zTick: the lure / play-mode player), zs the
// zombies the attack token scans, ghost: nobody to aim at.
function zTickAI(a, p, zs, ghost) {
  zTickBody(a, p, zs, ghost);
  // flag 0x10 from the player's sequence (zPlyHitTick ph7): 800FD180 takes it AFTER the mode body (800FC108's tables:
  // VM grabwalk.js TRACE320, f339: table B ran the grab's ph6 first). It was taken first here, so the recoil tick ran
  // the knock-back arm instead of the swing's body (tools/vm/diff00.js s3_7 f539: an extra 8009980C, mode 2's dust).
  const ai = a.ai;
  if (ai.recoil && !ai.mode4 && ai.sub !== 8) { ai.recoil = false; zRecoil(a); zF8000(a); }
  zCueSpeed(a);                                    // 800FCE78, the tick's last call
  zTail368(a);
}
// +0x368 (ai.turnOff: 800F9474's +-0x180 for a row-4 hit, 800FAD74's -0x180 for clip 23) is a body twist, not a turn:
// the record's part callback 800FC6F4 adds it to coordinate group 1's +0x48 (saving +0x46 in +0x36C) and takes it off
// group 5's, and nothing else reads it - +0x1C6 never changes. 800FD180's last step decays it 0x20 a tick toward 0
// (0x180 lasts 12 ticks); mode 3 (800FC398) zeroes it. tools/vm/diff00.js s3_7 HIT=100:5:1:0: -384 -> -352 -> ... -> 0.
function zTail368(a) {
  const ai = a.ai, t = ai.turnOff | 0;
  if (t) ai.turnOff = t < 1 ? t + 0x20 : t - 0x20;
}
function zTickBody(a, p, zs, ghost) {
  const ai = a.ai, rnd = () => gameRand() & 0xFF;
  ai.noTick = false;
  a.rate = 0;                                    // (the 2026-10-04 foot lock's rate; nothing sets it for zombies now)
  if (ai.sub === 8) {
    if (ai.mode3) { ai.turnOff = 0; if (zDeathPre(a)) { zFace(a); return; } }   // 800FC398 (mode 3, set by step 0)
    zCorpseTick(a); return;
  }
  // mode 4 (800FC534): only a debug pad drive above 300 hp, so the zombie that fed on the player holds clip 0x17
  if (ai.mode4) { ai.vx = ai.vz = 0; zFace(a); return; }
  zF8000(a);
  const s0 = ai.sub;                               // +0x318 for this tick (a request's +0x31A commits after it)
  if (ai.sub === 6) {
    // Mode 2 (800FC2E0): 800F92CC is the only writer of sub-state 6 and sets +0x316 = 2 with it (a kill goes on to
    // mode 3 / sub 7, a head hit to mode 1 / sub 9). 800FC2E0 runs the sub-state body, then the dust 8009980C(actor,
    // 0, 0, 0, 2) EVERY tick (not 800FC108's moved-or-turned test), and no groan 800FC660.
    // The body is table A[6] = 800FAD54 -> 800F9130 (the head-turn offset +0x364, zTurnOffset) and, with no request
    // pending, B[6] = 800FAD74 (zKnockTick). A was missing: +0x364 held still through every knock-back
    // (tools/vm/diff00.js s3_7 f541..f570: the game's stepped 20 a tick, 620 -> 60).
    if (zFrame >= (ai.commitAt || 0)) zTurnOffset(a, p);
    zKnockTick(a);
    rfxDustZ(a);
    zFace(a); return;
  }
  const dx = p.x - a.o.position.x, dz = p.z - a.o.position.z, d = ai.d868;   // 8007FDE0 = +0x868 (zRootTick; 1e9 for nobody), not a float hypot
  // ai.inView (+0x320 & 0x40) is the previous frame's: 80082DA8 runs in 80080400, after the record tick (zTick's end)
  // 800F8628 refuses while this actor's own +0x320 & 0x10 is set: a hit waiting for this tick's 800F92CC (the player's
  // recoil, ai.recoil, taken after the body; ai.hits: a queued shot). It was ai.sub !== 6, which nothing reaches: a
  // zombie with the recoil pending took the band-4 swing (diff00.js 8/3 HIT f448).
  // 800F8628 in full (read 2026-10-11): refused while 0x800B87C8 != 0 (a script runs: the viewer runs none, 0 like the
  // record ports' GlobalBlockB87C8), this actor's +0x320 & 0x10, the player's state 0x800B7F6C >= 2, 0x800A3040 != 0
  // (TEST.BIN only clears it and counts it down, no setter found: 0 like GlobalBlockA3040), or any OTHER actor with
  // health +0x31E > 0 and +0x320 & 0x20000. Only record 0's module sets 0x20000 among the ported records (ai.attack),
  // so the scan over zombies is the scan over all actors here.
  const token = () => !ai.recoil && !ai.hits && !(zPly.st >= 2) &&
                      !zs.some(o => o !== a && o.ai && o.ai.attack && !o.dead);
  if (ai.sub === 11 || ai.sub === 12) {           // table B only (A's 800FB860 / 800FBC64 are empty), then 800FC108's tail
    const y0 = ai.yaw;
    if (ai.sub === 11) zGrabTick(a, p, d, token); else zGrab2Tick(a, p, d, token);
    if (ai.vx || ai.vz || ai.yaw !== y0) rfxDustZ(a);
    zMove(a); zGroan(a, y0, s0);
    zFace(a);
    if (a.lb) a.lb.position.set(a.o.position.x, a.o.position.y - 2400, a.o.position.z);
    return;
  }
  // 800FC108, mode 1: table A[sub] every frame (0x800FDA30), then table B[sub] (0x800FDA6C) only while no
  // transition is pending (+0x31A < 0); a sub-state change made by A is that pending transition.
  // A: 0..3 and 10 = 800F99F0 the wake test, 4 = 800FA7C0, 6 = 800F9130, 5/8/9/11/12 empty.
  // 800FC108 mode 1 switches on the committed clip (+0x85E - 10) BEFORE tables A and B, and the get-up and
  // stagger clips run instead of them - no AI, no movement while they play:
  //   10, 11  800F8728(actor, 1, 1); at its end 800F9CE4(actor, 2) -> 80080B60, back to the walk
  //   14      at the clip end (+0x320 & 8) 80080C2C(actor, 0x0F, 2), then falls into 16's arm - but 80080C2C clears
  //           +0x320 & 0xC, so 16's test fails and 0xF stands (census s3_7: 0xE -> 0xF -> the walk; an earlier
  //           reading had 14 -> 0x11)
  //   16      at the clip end 80080C2C(actor, 0x11, 2)
  //   15, 17  at the clip end 800F9CE4(actor, 2) -> 80080B60: clip 2 (or a kept walk), mode 0x180
  // So a lying spawn (clip 9) wakes into 14 (800F922C), gets up, 15, then walks.
  { const cc = a.clip ? a.clip.clip : -1;
    if (cc === 10 || cc === 11 || (cc >= 14 && cc <= 17)) {
      if (cc <= 11 ? zClipDone(a) : zEnd8(a)) {     // 10 / 11: 800F8728(1, 1); 14..17: +0x320 & 8
        if (cc === 14) zClip(a, 0xF, 2); else if (cc === 16) zClip(a, 0x11, 2); else zClip(a, zPickClip(a, 2), 0x180);
      }
      ai.vx = ai.vz = 0; a.rate = 0;
      zFace(a);
      if (a.lb) a.lb.position.set(a.o.position.x, a.o.position.y - 2400, a.o.position.z);
      return;
    }
  }
  if (ghost && (ai.sub === 3 || ai.sub === 4)) { ai.sub = 1; ai.ph = 0; ai.wall = false; }   // nobody to close in on
  const was = ai.sub, y0 = ai.yaw;
  if (ai.sub <= 3 || ai.sub === 10) {
    if (!(ghost && ai.awake) && zDetect(a, p, d)) { zWake(a); if (ghost) { ai.sub = 1; ai.ph = 0; } }
    if (was >= 1 && was <= 3) zRelax364(a);       // A[1..3] = 800FA490: 800F99F0, then 800F90EC
  }
  else if (ai.sub === 4) zAwakeTick(a, p, d, () => token());
  // 800F8628, the attack token, read in full. It is not just "nobody else is attacking":
  //   _DAT_800B87C8 != 0            -> 0   (a global gate, script lock)
  //   actor[0x320] & 0x10           -> 0   (THIS actor has pending hits queued - it is about to
  //                                         take a reaction, so it may not start an attack)
  //   _DAT_800B7F6C >= 2            -> 0   (the player is already grabbed, or dead)
  //   _DAT_800A3040 != 0            -> 0   (a second global gate)
  //   then scan all _DAT_800AF840 actors at stride 0x8C4: skip self, skip any whose +0x31E
  //   (hp) <= 0, and if any other LIVING actor has +0x320 bit 0x20000 set, return 0.
  // So bit 0x20000 is the "I am attacking" flag, dead actors do not hold the token, and the
  // liveness test is hp > 0 rather than a flag.
  if (ai.sub !== was) { /* A queued a transition: B is skipped this frame */ }
  else if (ai.sub === 1 || ai.sub === 2) {
    if (zLieWait(a)) { ai.vx = ai.vz = 0; }                // NOT THE GAME (option zLieWait): a lying wanderer waits
    else if (!(typeof znPatrol === 'function' && znPatrol(a))) zWander(a, ai.sub === 1);   // znav.js: NOT THE GAME
  }
  else if (ai.sub === 10) zFeed(a);
  else if (ai.sub === 9) zHeadTick(a);                  // B[9] = 800FB518 (A[9] 800FB510 is empty)
  // B[13] = 800FBF74 (A[13] 800FBF6C is empty): 80080C54(actor, 4, 4, 4) at once, no test. Nothing in record 0x00 is
  // known to enter 13 (OPEN); diff00.js s3_7 SET=60:13:0 forces it (the game requested 4/4 on the first tick).
  else if (ai.sub === 13) { ai.sub = 4; ai.ph = 0; ai.dwell = 0; zClip(a, 4, 4); }
  else if (ai.sub === 4) {
    // 800FA828: the timer +0x370; at its end 800F85BC(actor, 10, 3) out of view, or in view on rand < 0x7F
    if (--ai.pat < 0) { if (!ai.inView || rnd() < 0x7F) zSnd(a, true, 10, 3); ai.pat = rnd() + 180; }
    // the lunge 800F9948 is called from MAIN 800FA7C0, so it belongs to the awake path
    // (zAwakeTick) and not to this overlay band machine. Moved there.
    // 800FA828: under 1501 a once-per-instance roll (scratch +0x18) picks 1 with rand < 0x3F (25%),
    // else 2; only the 1s snap into clip 4, and only from clips 0..3 or 0x26..0x29.
    // 800FA828 phase 0: the avoid mode (scratch +0, 800F8E24's, set by table A this same tick) and +0x358 / +0x35C /
    // +0x360 = 0 (800FA978 sh zero; the avoid reset was missing: diff00.js s3_7 f690, scratch +0 game 0 view 2)
    if (!ai.ph) { ai.avoid = 0; ai.band = 0; ai.rolled = 0; ai.dwell = 0; ai.ph = 1; }
    if (d < 1501) {
      if (!ai.near) ai.near = rnd() < 0x3F ? 1 : 2;
      // the committed clip +0x85E (800FA908 lh), not the last reaction code ai.react: that kept a zombie back on clip 2 /
      // 0x27 after a knock-back from the snap (diff00.js 12/2 f700, 2/5 f556: the game's 80080B60(4) missing)
      const rc = a.clip ? a.clip.clip : -1;
      if (ai.near === 1 && rc >= 0 && (rc < 4 || (rc > 0x25 && rc < 0x2A))) zClip(a, 4, 0x180);   // 80080B60(actor, 4)
    }
    if (3000 < d && d < 5001) { ai.band = 1; ai.rolled &= ~0x17; }
    else if (1400 < d && d < 1601) { ai.band = 2; ai.rolled &= ~0x1B; }
    else if (1000 < d && d < 1401) { ai.band = 3; ai.rolled &= ~0x1D; }
    else if (d <= 1000) { ai.band = 4; ai.rolled &= ~0x1E; }
    const bit = [0, 8, 4, 2, 1][ai.band];
    if (ai.band === 4) {
      // 800FA828: `if ((+0x320 & 0x40) == 0) +0x360 = 0;` before the increment - the 16-frame
      // dwell only accrues while the zombie is in the player's view. Look away and it restarts.
      if (!ai.inView) ai.dwell = 0;
      if (++ai.dwell >= 16) {
        if (token()) {
          // 800FA828 band 4: 8008566C(actor, 6, 0), 80084D44 (the player's sequence, zPlyGrab), 800F8560(actor, 2),
          // 800F8598(actor, 8), 80080BC0(actor, 5, +0x85E): sub-state 5 on the clip it has
          zPlyQueue(a); zPlyGrab(a);
          zSnd(a, true, 2); zSnd(a, false, 8);
          ai.sub = 5; ai.ph = 0;
        }
        // then, token or not: the player dead (0x800B7F6C == 3) -> mode 4 and 80080BC0(actor, 0, 0x17). Every zombie
        // that has dwelt 16 frames in band 4 goes down to feed.
        if (zPly.st === 3) { ai.mode4 = true; ai.sub = 0; ai.ph = 0; ai.attack = false; zClip(a, 0x17, 0x180); }
      }
    } else if (ai.band && !(ai.rolled & bit)) {
      ai.rolled |= bit;                              // (the roll leaves the dwell +0x360: 800FAA60..)
      const hit = rnd() < [0, 12, 20, 51][ai.band] && zCone(a, 0x28, p) !== 0;
      // 80080C54(actor, 12, 0x23, 4) / 80080C54(actor, 11, 0x1C, 2): the bite and the grab (zGrab2Tick / zGrabTick)
      if (hit) { ai.ph = 0; if (ai.band === 1) { ai.sub = 12; zClip(a, 0x23, 4); } else { ai.sub = 11; zClip(a, 0x1C, 2); } }
    }
  } else if (ai.sub === 3) {
    // B[3] = 800FA770: 800F8AE8(actor + 0x198, the player 0x800A89C8) >= 0 -> 800F8E24 (avoid), else 8007FB08 (steer):
    // 800FA7C0's movement without its give-up, turn offset and lunge. Velocity and yaw only; the engine mover moves it.
    // Entered from the spawn (rows starting 3); A[3]'s wake test usually leaves first. It was a hand-made approach
    // with its own slide and an exit at d <= 1000 read from 800FBF74, which is B[13] (no distance test).
    const way = typeof znWay === 'function' && znWay(a, p);   // NOT THE GAME (znav.js): walk the path round the wall
    if (way) zSteer(a, way);
    else if (zLOS(a, p) >= 0) zAvoid(a, p); else zSteer(a, p);
  } else if (ai.sub === 5) {
    // 800FAC38, the attack. Two phases, and the viewer previously had neither - it just played
    // a clip and waited.
    //   phase 0  +0x320 |= 0x20000 (claim the token the scan in 800F8628 looks for), then the
    //            clip: 80080B60(actor, 0x24) when the reaction code is 0x2F, otherwise
    //            80080C2C(actor, 0x1B, 2) - clip 0x1B, which is what this file already played.
    //            Then 800828E8(player_pos, own_pos, out) and, if it returns non-zero,
    //            vx += out[0]; vz += out[2].
    //   phase 1  +0x1C6 -= 800852B8(actor + 0x180, player_pos) - turn to face the player.
    if (!ai.ph) {
      ai.attack = true;
      if (a.clip && a.clip.clip === 0x2F) zClip(a, 0x24, 0x180); else zClip(a, 0x1B, 2);   // +0x85E == 0x2F: 80080B60 / 80080C2C(.., 2)
      // the mover zeroes the velocity after every move (the knock-back's steps measure dir * T, not a running sum),
      // so the walk's last velocity is gone: the swing adds only the push and then stands (VM: no motion f715-f734)
      ai.vx = ai.vz = 0;
      // +0x87C / +0x884 += the push: a velocity, so 800FC108's dust sees it and the mover (with 80081F10) applies it;
      // it was added to the position (diff00.js 0/0 f208: the game's 8009980C missing)
      const push = zPushApart(a, p);
      if (push) { ai.vx += push.x; ai.vz += push.z; }
      ai.ph = 1;
    } else if (ai.ph === 1) {
      zFaceTo(a, p);                               // +0x1C6 -= 800852B8(actor + 0x180, player)
      ai.ph = 2;
    } else {
      // No exit here: the player's sequence hands this zombie a hit (zPlyHitTick ph7 -> zRecoil, the 0x20 recoil).
      // Not the game: a sequence the viewer dropped (zPlyReset) would leave it swinging, so then it walks on.
      if (zPly.att !== a && !ai.recoil && zClipDone(a)) { ai.sub = 4; ai.ph = 0; ai.attack = false; ai.dwell = 0; zClip(a, 4, 2); }
    }
  } else if (ai.sub === 14) zLookTick(a, p);
  // the engine mover (zMove = 8007FCFC, after the record tick) applies what A and B set this tick and zeroes it.
  // 800FC108's tail (LAB_800FC2A8) zeroes the velocity while part 1's ci == srcii, the commit and blend ticks
  // (zHeld). Its 8009980C(actor, 0, 0, 0, 2) is not a mover: case 2 = 80099AA8, the dust (fxscr.js dust), gated by
  // the (stage, room) table at 0x800A86A8 (4/11 and 16/0 only, so never in retail), called when the velocity or the
  // yaw changed.
  if (ai.vx || ai.vz || ai.yaw !== y0) rfxDustZ(a);
  zF8000(a);                                       // before the mover's body test (80081F10), as in the game
  zMove(a);
  zGroan(a, y0, was);
  zFace(a);
  if (a.lb) a.lb.position.set(a.o.position.x, a.o.position.y - 2400, a.o.position.z);
}
function zTick() {
  if (!evPlayer || !evGroup || evSeq || (typeof GVM !== 'undefined' && GVM.on)) return;   // game-code mode drives them
  // The enemies' player: in play mode the player, else the lure box (not the game), else nobody (user, 2026-10-04:
  // "remove invisible players in the viewer mode, we have attraction cube for that"). Before, the viewer's player had no
  // marker yet stood at the arrival point: zombies woke on it, closed in and lunged at it ("they also start attacking
  // for no reason"; ROOM_2_206 zombie 0 lunged at 986, out of its view, 800F9948). With nobody: no distance (1e9), no
  // view, the player bits of the wake mask never fire, and a zombie that wakes on its own bits (timer, phase) or is
  // awake goes to sub 1 - with zNav on, the patrol (znav.js); off, the game's wander.
  const tgt = evTarget(), ghost = !tgt, p = tgt || evPlayer;
  zFrame++;
  zInputTick();
  const rnd = () => gameRand() & 0xFF;
  for (const a of evActors) if (a.ai && a.ai.sub === 7) zDeathTick(a);
  // a head-shot zombie (sub-state 9, hp -1) still walks through the mode-1 tick (zHeadTick, table B[9])
  const zs = evActors.filter(a => a.e && a.e.behaviour < 0x0B && !evDormant(a) && a.o.visible && (!a.dead || (a.ai && a.ai.sub === 9)));
  // 800FD160, in every zombie's tick (800FD180): _DAT_800FDFC0 (zLungeCool) counts down once per zombie, the dying ones
  // included. Applied here for the frame (the game interleaves it with the ticks: at most a frame early for one actor).
  { const n = zs.length + evActors.filter(a => a.e && a.e.behaviour < 0x0B && a.ai && a.dead && !zs.includes(a)).length;
    zLungeCool = Math.max(0, zLungeCool - n); }
  for (const a of zs) {
    // 80076E78: +0x318 = the spawn's trigger row, short 0 (80083530(actor, 0)). Record 0x00's rows start 0 (stand
    // and wait), 1 (wander: row 2, the 8/3 freezer), or 10 (feed: row 7). Anything else the viewer has no body for
    // starts at 0, which only runs the wake test.
    const ai = a.ai || (a.ai = {sub: ZSTART.has(zParam(a)[0]) ? zParam(a)[0] : 0, ph: 0, band: 0, rolled: 0, dwell: 0, pat: rnd() + 180, yaw: (a.e.yaw + 0x800) & 0xfff, attack: false});
    // a stage load's request on the spawned actor (80080C54(actor, sub, clip, blend): navLoadActor's a.zReq)
    if (a.zReq) { ai.sub = a.zReq[0]; ai.ph = 0; zClip(a, a.zReq[1], a.zReq[2]); a.zReq = null; }
    zRootTick(a);                                  // 8007FFA4 state 3, then 8007FE5C (before the record's tick)
    ai.cone = -1;                                  // 800FD180: scratch +0xA0 = -1, the cone answer recomputed each tick
    // 800807B4 runs the record tick only when +0x85C == 0 after 8007FFA4: from the frame after a clip request up to the
    // commit (zClip's commitAt) there is no AI at all, only the engine steps. VM 3/7 f581..583: the swing's ph0 asks
    // for 0x1B, f582 (+0x85C 2) does nothing, f583 commits and runs ph1 (the turn). The viewer turned on f582.
    if (ai.reqAt !== undefined && zFrame > ai.reqAt && zFrame < (ai.commitAt || 0)) {
      ai.vx = ai.vz = 0; a.rate = 0; zFace(a); ai.noTick = true;
      if (a.lb) a.lb.position.set(a.o.position.x, a.o.position.y - 2400, a.o.position.z);
      continue;
    }
    zTickAI(a, p, zs, ghost);
  }
  // 800807B4's last step, 80080400 -> 80082DA8: the in-view flag +0x320 & 0x40 from this frame's position, read by
  // the next frame's wake test, give-up and groan
  for (const a of zs) if (a.ai && !a.dead) a.ai.inView = !ghost && zInView(a, p);
  for (const a of zs) if (a.ai) zLiveDraw(a);      // 800FCE78's speed-up: this frame's picture, after the AI
  // +0x868 is computed before the parts step (800807B4, then the sequencer 8007EC74): the next tick reads this pose's
  // joint t. The viewer steps the zombies' parts before zTick (gameEvery order), so it is kept here (3/7 VM f608: k2's
  // band-2 roll came 3 frames late, 1603 against the game's < 1601, with the positions equal)
  for (const a of zs) if (a.ai) a.ai.jt = zDrawnT(a);
  zPlyTick(p);                                     // the player update runs after the enemies (0x800A3050[0x800B7F6C])
  for (const a of zs) if (a.ai) a.ai.cw1 = actorCoordWorld(a, 1);   // this frame's draw, read by next frame's looks
}
// NOT THE GAME - the lure box (ribbon magnet; checkbox lureShow). While it is on, the viewer's zombie AI takes the box
// for the player: the same wake test, steering, distance bands and attack token, aimed at the box instead of the
// player marker, so a zombie can be walked anywhere in the room. Drag the box over the floor with the left mouse
// button; turning it on puts it where the view is looking. Its blows are queued but land on nobody (zPlyOn), and the
// player's sequences still run on it (the box turns its view like the player's: zViewTurn). Game-code mode ignores it: the game moves its own enemies.
const lure = {on: false, m: null, x: 0, y: 0, z: 0, yaw: undefined, turn: null, data: null, drag: false};
function lureTarget() {
  return lure.on && lure.m && lure.data === evData ? {x: lure.x, y: lure.y, z: lure.z, yaw: lure.yaw !== undefined ? lure.yaw : evPlayer ? evPlayer.yaw : 0} : null;
}
function lureRay(e) {
  const r = renderer.domElement.getBoundingClientRect(), rc = new THREE.Raycaster();
  rc.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  return rc;
}
function lureFloor(e) {   // the cursor on the floor plane under the box, in evGroup (game) coordinates
  const ray = lureRay(e).ray, o = evGroup.worldToLocal(ray.origin.clone());
  const d = evGroup.worldToLocal(ray.origin.clone().add(ray.direction)).sub(o);
  if (Math.abs(d.y) < 1e-9) return null;
  const t = (lure.y - o.y) / d.y;
  return t > 0 ? [o.x + d.x * t, o.z + d.z * t] : null;
}
// the enemies' player in viewer mode: the lure box, the player in play mode, else nobody (null). evNowhere() is the
// stand-in the record hosts get for nobody: far outside every room (rooms span about +-16000; 32-bit products of
// these coordinates and a wall's stay under 2^31), so no wake distance, attack range or view cone reaches it.
function evTarget() {
  return lureTarget() || (typeof play !== 'undefined' && play.on && evPlayer) || null;
}
const EV_NOWHERE = {x: 30000, y: 0, z: 30000, yaw: 0};
function evNowhere() { return EV_NOWHERE; }
function lurePlace() {   // the orbit target, on the floor of the player's arrival point
  const t = evGroup.worldToLocal(controls.target.clone());
  lure.y = evPlayer && evPlayer.data === evData ? evPlayer.y : 0; lure.x = t.x; lure.z = t.z; lure.data = evData;
  lure.yaw = undefined; lure.turn = null;           // the arrival yaw again
}
function lureTick() {
  if (!lure.on || !evGroup || !evData) { if (lure.m) lure.m.visible = false; return; }
  if (!lure.m) {
    lure.m = new THREE.Mesh(new THREE.BoxGeometry(400, 400, 400), new THREE.MeshBasicMaterial({color: 0xffa020, transparent: true, opacity: 0.55}));
    lure.m.add(new THREE.LineSegments(new THREE.EdgesGeometry(lure.m.geometry), new THREE.LineBasicMaterial({color: 0xffe0a0})));
  }
  if (lure.data !== evData) lurePlace();
  if (lure.m.parent !== evGroup) evGroup.add(lure.m);
  lure.m.visible = true;
  lure.m.position.set(lure.x, lure.y - 200, lure.z);
}
gameEvery(lureTick);
setTimeout(() => {
  const c = $('lureShow');
  if (!c) return;
  c.onchange = () => { lure.on = c.checked; if (lure.on && evData && evGroup) lurePlace(); lureTick(); };
  const el = renderer.domElement;
  el.addEventListener('pointerdown', e => {
    if (!lure.on || !lure.m || !lure.m.visible || e.button !== 0) return;
    if (!lureRay(e).intersectObject(lure.m, false).length) return;
    lure.drag = true; controls.enabled = false;
    try { el.setPointerCapture(e.pointerId); } catch (x) {}
    e.stopImmediatePropagation(); e.preventDefault();
  }, true);
  el.addEventListener('pointermove', e => {
    if (!lure.drag) return;
    const q = lureFloor(e);
    if (q) { lure.x = q[0]; lure.z = q[1]; lureTick(); }
  });
  const up = e => {
    if (!lure.drag) return;
    lure.drag = false; controls.enabled = true;
    try { el.releasePointerCapture(e.pointerId); } catch (x) {}
  };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
}, 0);
const ZSTART = new Set([0, 1, 2, 3, 4, 8, 10]);         // spawn sub-states with a body here
// Sub-state 8, the placed corpse: table A 800FB498 is an empty jr ra, table B 800FB4A0 (B[8] at 0x800FDA8C) is
//   step 0  +0x316 = 3 (mode 3), +0x31C++ - from the next tick 800FC398 runs it, not 800FC108: +0x368 = 0 and the
//           clip dispatch (zDeathPre) first, so step 1 waits until a body clip plays (8, 9, 12, 13, 18, 19, 21, 26, or 11
//           while hp > 0); any other clip requests 12 / 9 / 13 at its end (diff00.js s3_7 SET=60:8:0, clip 22: the
//           game held 3/8.1 for 123 ticks, the port ran step 1 the next tick)
//   step 1  hp +0x31E = -1, +0x320 |= 0x4003, the pool record (+0x8BC) +0xA0/+0xA4/+0xA8 = its +0xD6 - 1 (the death
//           pool one step short of full: the next 8006DF9C pass finishes it in red), byte 0 = 0 (800FB500: the model's
//           animation clock stops, the spawn clip holds), +0x31C++
// Entered only from the spawn: 80076E78 +0x318 = 80083530(actor, 0), and record 0x00's parameter rows 3, 8, 10, 11
// and 13 start with 8. No retail placement uses those rows (room f12 values: 0, 2, 4, 6, 7, 15-22): unreached, OPEN.
// From the fork (re-demo, 2026-10-05).
function zCorpseTick(a) {
  const ai = a.ai;
  if (ai.ph === 0) { ai.mode3 = true; ai.ph = 1; return; }
  if (ai.ph !== 1) return;
  ai.hp = -1; ai.fl = 0x4003; a.dead = true; a.animStop = true; ai.ph = 2;
  const sz = typeof dshSize === 'function' && a.e ? dshSize(a.e.behaviour) : null;
  if (sz && a.dsh) a.dsh.sx = a.dsh.sz = sz.max - 1;
}
gameEvery(zTick);
