// The cheats menu (user request 2026-10-05, BACKLOG 40; from the re-demo fork, 2026-10-05): the level select's look (640 x 480, the game's 8x14 font,
// black), opened by 3 on the top row (F3 until user 2026-11-24 "move F2 and F3 menus to 2 and 3") or the ribbon button rbCheat, also inside game mode. NOT THE GAME: the game has no cheats.
//   Weapons: the nine guns (item ids 0..8, names from the EU item table, re-tyrant messages.items()), each with a
//     picture of the game's own pickup model (ITEM_0n, ITEMDAT.DAT) drawn here at open. Confirm: in game mode the gun
//     goes into the inventory as the game's pickup 80087784 puts it there (gvmworker.js cheatApply), so the game's own
//     item menu (Tab) equips it; in the viewer's play mode it is the gun in hand (play.weapon). "All weapons" gives all.
//   Infinite HP: game mode keeps 0x800A8974 at 200 after every pass; play mode keeps play.hp at PLAY_HP and the
//     player alive. Infinite ammo: game mode holds the equipped gun's reserve at -1 (unlimited), so the game's own
//     reload refills the magazine at the game's pace (BUGS 34: a full magazine kept by hand skipped every reload);
//     play mode keeps no ammo, nothing to do there.
//   Items (user 2026-10-21 "cheat menu with all items and weapons, each having their own section"): Ammo, Recovery,
//     Key items and Documents, every named item of the game's item table (0x800A116C) in its own section, names from
//     models/msg_en.json items, pictures from the pickup models where the disc has one. Game mode only: each pick is
//     one pickup, stored as the game's pickup stores that kind (gvmworker.js cheatItem); a document opens the game's
//     own reader through its pickup (cheatDoc). Not given: 10 Handgun Bullets (the handguns never run out; the table's
//     amount is -1) and the unnamed table rows 40, 42, 50, 51 (no name in the game's text: cut).
// OPEN: a blow that takes all 200 HP inside one pass still kills in game mode (the refill runs after the pass);
// one-hit kills (enemy HP +0x31E) are not offered: several records read their HP for phase changes, unchecked.
(function () {
  const W = 640, H = 480, ROW = 40, HEAD = 20, LIST_Y = 40, LIST_H = 404;
  const NAMES = ['Handgun A', 'Handgun B', 'Handgun C', 'Handgun D', 'Shotgun', 'Magnum', 'Custom Magnum', 'Rocket Launcher', 'Grenade Gun'];
  const MAG = [17, 15, 15, 8, 8, 6, 6, 1, 1];          // 0x800A1170 + id * 8 (retail TEST.BIN)
  // id, section, note (heal from the table's +0, poison = flags bit 7)
  const ITEMS = [[11, 'Ammo'], [12, 'Ammo'], [13, 'Ammo'], [14, 'Ammo'], [15, 'Ammo'], [16, 'Ammo'],
    [20, 'Recovery', 'Heals 200'], [21, 'Recovery', 'Heals 50'], [22, 'Recovery', 'Mixes with a green herb'], [23, 'Recovery', 'Cures poison'],
    [24, 'Recovery', 'Heals 200'], [25, 'Recovery', 'Heals 50, cures poison'], [26, 'Recovery', 'Heals 100'], [27, 'Recovery', 'Heals 200'],
    [28, 'Recovery', 'Heals 200, cures poison'], [29, 'Recovery', 'Heals 100, cures poison']];
  for (const k of [32, 33, 34, 35, 36, 37, 38, 39, 41, 43, 44, 45, 46, 47, 48, 49, 52, 53, 54, 55]) ITEMS.push([k, 'Key items']);
  for (let k = 64; k <= 76; k++) ITEMS.push([k, 'Documents']);
  const PICS = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 20, 21, 22, 23, 32, 33, 34, 35, 36, 37, 38, 39, 41, 43, 44, 45, 46, 47, 48, 49, 52, 53, 54, 55,
    64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76]);   // models/ITEM_xx.json present
  const CH = {open: false, items: [], sel: 0, top: 0, font: null, atlas: {}, img: {}, pads: {}, cv: null, hp: false, ammo: false, foes: false,
    inv: null, eq: -1, held: null, names: {}, msg: '', w: null, gun: -1, all: false, fog: 0};
  // gun / all: the weapon switch (kept, sent to every game run: given, equipped, given again when a load takes it out);
  // fog: 0 off, 1 darkness, 2 grey fog - everywhere, in both modes (fps.js psxFogTick, NOT THE GAME)
  try { const v = JSON.parse(localStorage.getItem('reTyrantCheats') || '{}'); CH.hp = !!v.hp; CH.ammo = !!v.ammo; CH.foes = !!v.foes;
    CH.gun = v.gun >= 0 && v.gun <= 8 ? v.gun | 0 : -1; CH.all = !!v.all; CH.fog = v.fog | 0; } catch (e) {}
  const save = () => { try { localStorage.setItem('reTyrantCheats', JSON.stringify({hp: CH.hp, ammo: CH.ammo, foes: CH.foes, gun: CH.gun, all: CH.all, fog: CH.fog})); } catch (e) {} };
  const gameOn = () => typeof GVM !== 'undefined' && GVM.on && GVM.worker;

  // the worker's state: sent on every change and to every new worker (each run starts one)
  function send(extra) {
    const w = typeof GVM !== 'undefined' && GVM.worker; if (!w) return;
    if (CH.w !== w) {
      CH.w = w;
      w.addEventListener('message', e => { const d = e.data; if (!d || d.type !== 'cheatGot') return;
        if (d.doc) { chClose(); return; }   // the game's reader is on screen
        if (CH.open && CH.rt) { clearTimeout(CH.rt); CH.rt = 0; pause(true); }   // the answer is in: hold again
        if (d.inv) { CH.inv = d.inv; CH.eq = d.eq; CH.held = d; }
        if (d.items && d.items.length) CH.msg = (CH.names[d.items[0]] || 'Item') + ' added to the items';
        else if (d.refused && d.refused.length) CH.msg = (CH.names[d.refused[0]] || 'Item') + ': already held or no room';
        if (d.got && d.got.length) CH.msg = d.got.length > 1 ? 'Weapons added to the items' : NAMES[d.got[0]] + ' added to the items';
        draw(); });
    }
    w.postMessage(Object.assign({type: 'cheat', hp: CH.hp, ammo: CH.ammo, foes: CH.foes, gun: CH.gun, all: CH.all}, extra || {}));
  }
  setInterval(() => { if (typeof GVM !== 'undefined' && GVM.worker && GVM.worker !== CH.w) send(); }, 500);

  // play mode: HP held and death refused while the cheat is on (every damage site writes play.hp / play.dead)
  function hookPlay() {
    if (typeof play === 'undefined' || play._cheat) return;
    let hp = play.hp, dead = play.dead;
    Object.defineProperty(play, 'hp', {get: () => hp, set: v => { hp = CH.hp && play.on ? PLAY_HP : v; }, configurable: true});
    Object.defineProperty(play, 'dead', {get: () => dead, set: v => { dead = CH.hp && play.on ? false : v; }, configurable: true});
    play._cheat = true;
  }
  setTimeout(hookPlay, 0);

  async function load() {
    const font = await fetch('models/font.json').then(r => r.json());
    const png = new Image(); png.src = 'models/font.png'; await png.decode();
    CH.font = font;
    for (const [k, c] of Object.entries({n: '#ffffff', hi: '#ffd860', dim: '#8a8a8a', head: '#86b4ff', red: '#ff6060', ok: '#7cdc7c'})) {
      const t = document.createElement('canvas'); t.width = png.width; t.height = png.height;
      const g = t.getContext('2d'); g.drawImage(png, 0, 0);
      g.globalCompositeOperation = 'multiply'; g.fillStyle = c; g.fillRect(0, 0, t.width, t.height);
      g.globalCompositeOperation = 'destination-in'; g.drawImage(png, 0, 0);
      CH.atlas[k] = t;
    }
    const it = [{kind: 'head', label: 'Weapons'}];
    NAMES.forEach((n, id) => it.push({kind: 'gun', id, label: n,
      sub: `Magazine ${MAG[id]}  fire every ${(typeof PLAY_RATE !== 'undefined' ? PLAY_RATE[id] : 0) + 1}f`}));
    it.push({kind: 'all', label: 'All weapons', sub: 'All nine in the items, every game run'});
    try {
      const M = await fetch('models/msg_en.json').then(r => r.json());
      for (const [k, v] of Object.entries(M.items || {})) CH.names[k] = v.map(c => c === 0 ? ' ' : String.fromCharCode(c + 36)).join('').replace(/\^/g, "'");
    } catch (e) {}
    let sec = '';
    for (const [id, s, note] of ITEMS) {
      if (s !== sec) { it.push({kind: 'head', label: s}); sec = s; }
      it.push({kind: 'item', id, sec: s, label: CH.names[id] || 'Item ' + id,
        sub: note || (s === 'Ammo' ? 'One box a pick' : s === 'Documents' ? 'Opens the reader' : 'Into the key items')});
    }
    it.push({kind: 'head', label: 'Cheats'});
    it.push({kind: 'hp', label: 'Infinite HP', sub: ''});
    it.push({kind: 'ammo', label: 'Infinite ammo', sub: ''});
    it.push({kind: 'foes', label: 'No enemies (testing)', sub: ''});
    it.push({kind: 'head', label: 'Mods (not the game)'});
    it.push({kind: 'fog', label: 'Fog everywhere', sub: 'Off / darkness / grey fog'});
    CH.items = it;
    CH.sel = 1;
    (async () => { for (const id of PICS) { try { CH.img[id] = await thumbOf(id); if (CH.open) draw(); } catch (e) {} } })();
  }

  // A pickup model drawn from above at an angle, lit as the game lights an actor (events.js actorPose / actorGteLight).
  async function thumbOf(id) {
    const name = 'ITEM_' + id.toString(16).toUpperCase().padStart(2, '0');
    const [meta, bin] = await Promise.all([fetch(`models/${name}.json`).then(r => r.json()), fetch(`models/${name}.bin`).then(r => r.arrayBuffer())]);
    const A = meta.atlas, cols = A.w / 256;
    const px = new Uint8Array(bin.slice(0, A.w * A.h * 4)); px.fill(255, px.length - 4);
    const tx = new THREE.DataTexture(px, A.w, A.h, THREE.RGBAFormat);
    tx.magFilter = tx.minFilter = THREE.NearestFilter; tx.flipY = false; tx.needsUpdate = true;
    const C = meta.corners, n = C.length, g = new THREE.BufferGeometry();
    const uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
    C.forEach((c, i) => {
      if (c[8] >= 0) { uv[i * 2] = ((c[8] % cols) * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(c[8] / cols) * 256 + c[10] + 0.5) / A.h; }
      else { uv[i * 2] = (A.w - 0.5) / A.w; uv[i * 2 + 1] = (A.h - 0.5) / A.h; }
      col.set(c[14] & 1 ? [1, 1, 1] : [c[11] / 128, c[12] / 128, c[13] / 128], i * 3);
    });
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({map: tx, vertexColors: true, alphaTest: 0.01, side: THREE.DoubleSide}));
    if (typeof actorStp === 'function') actorStp(mesh, C);   // semi faces' STP texels blend (events.js)
    actorPose({meta, mesh, clip: null, W: null, o: {rotation: {y: 0}}});
    const grp = new THREE.Group(); grp.scale.set(1, -1, -1); grp.add(mesh);
    const sc = new THREE.Scene(); sc.add(grp);
    // the gun's long side across the picture, seen from above and a little in front
    let box = new THREE.Box3().setFromObject(grp), sz = box.getSize(new THREE.Vector3());
    if (sz.z > sz.x) { grp.rotation.y = Math.PI / 2; grp.updateMatrixWorld(true); box = new THREE.Box3().setFromObject(grp); sz = box.getSize(new THREE.Vector3()); }
    const ctr = box.getCenter(new THREE.Vector3()), r = sz.length() / 2 || 1, t = Math.tan(15 * Math.PI / 180);
    const cam = new THREE.PerspectiveCamera(30, 256 / 192, r / 10, r * 20);
    const dir = new THREE.Vector3(0, 0.85, 0.53).normalize();
    const dist = 1.2 * Math.max(sz.x / 2 / (t * 256 / 192), Math.max(sz.z, sz.y) / 2 / t) + r;
    cam.position.copy(ctr).addScaledVector(dir, dist); cam.lookAt(ctr);
    const rt = new THREE.WebGLRenderTarget(256, 192);
    const prevT = renderer.getRenderTarget(), prevC = renderer.getClearColor(new THREE.Color()), prevA = renderer.getClearAlpha();
    renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 1); renderer.clear(); renderer.render(sc, cam);
    const buf = new Uint8Array(256 * 192 * 4); renderer.readRenderTargetPixels(rt, 0, 0, 256, 192, buf);
    renderer.setRenderTarget(prevT); renderer.setClearColor(prevC, prevA);
    rt.dispose(); g.dispose(); tx.dispose(); mesh.material.dispose();
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 192;
    const id2 = cv.getContext('2d').createImageData(256, 192);
    for (let y = 0; y < 192; y++) id2.data.set(buf.subarray((191 - y) * 1024, (192 - y) * 1024), y * 1024);   // GL rows are bottom-up
    cv.getContext('2d').putImageData(id2, 0, 0);
    return cv;
  }

  function text(g, s, x, y, tint) {
    const A = CH.atlas[tint || 'n'], G = CH.font.glyphs, C = CH.font.cols;
    for (const ch of s) {
      const c = ch.charCodeAt(0), i = c < 32 ? c : (G[ch] ?? G[ch.toUpperCase()] ?? 0);
      if (i) g.drawImage(A, (i % C) * 8, ((i / C) | 0) * 14, 8, 14, x, y, 8, 14);
      x += 8;
    }
    return x;
  }
  const fit = (s, n) => s.length > n ? s.slice(0, n - 1) + '.' : s;
  const rowH = it => it.kind === 'head' ? HEAD : ROW;
  function layout() { let y = 0; for (const it of CH.items) { it.y = y; y += rowH(it); } return y; }
  // how many of an item the game holds: ammo = its count (an entry of its own, or loaded in the Grenade Launcher),
  // recovery = entries, key = 1
  function heldN(q) {
    const H = CH.held; if (!H || !H.wl) return 0;
    if (q.sec === 'Ammo') { let n = 0; for (const [id, a, r, ld] of H.wl) { if (id === q.id) n += Math.max(0, a); else if (id === 8 && ld === q.id) n += Math.max(0, r) + Math.max(0, a); } return n; }
    if (q.sec === 'Recovery') return H.rec.filter(x => x === q.id).length;
    if (q.sec === 'Key items') return H.key.includes(q.id) ? 1 : 0;
    return 0;
  }
  const held = () => typeof play !== 'undefined' && play.on ? play.weapon : -1;
  function state(it) {   // [short tag, colour] for the row's left box
    if (it.kind === 'hp') return CH.hp ? ['ON', 'hi'] : ['OFF', 'dim'];
    if (it.kind === 'ammo') return CH.ammo ? ['ON', 'hi'] : ['OFF', 'dim'];
    if (it.kind === 'foes') return CH.foes ? ['ON', 'hi'] : ['OFF', 'dim'];
    if (it.kind === 'all') return CH.all ? ['ON', 'hi'] : ['OFF', 'dim'];
    if (it.kind === 'fog') return [['OFF', 'dim'], ['DARK', 'hi'], ['GREY', 'hi']][CH.fog] || ['OFF', 'dim'];
    if (it.kind === 'gun' && it.id === CH.gun) return ['SET', 'ok'];
    return null;
  }

  function draw() {
    if (!CH.open || !CH.cv) return;
    const g = CH.cv.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    if (!CH.font) { if (CH.err) { g.fillStyle = '#f66'; g.font = '12px monospace'; g.fillText(CH.err, 16, 30); } return; }
    const title = 'Cheats';
    text(g, title, (W - title.length * 8) / 2, 12, 'hi');
    g.fillStyle = '#2a2a2a'; g.fillRect(16, 32, 608, 1); g.fillRect(16, 450, 608, 1);
    const it = CH.items[CH.sel], total = layout();
    if (it.y < CH.top) CH.top = it.y;
    if (it.y + ROW > CH.top + LIST_H) CH.top = it.y + ROW - LIST_H;
    const inv = gameOn() && CH.inv ? CH.inv : null;
    g.save(); g.beginPath(); g.rect(0, LIST_Y, 340, LIST_H); g.clip();
    for (let i = 0; i < CH.items.length; i++) {
      const q = CH.items[i], y = LIST_Y + q.y - CH.top;
      if (y + rowH(q) < LIST_Y || y > LIST_Y + LIST_H) continue;
      if (q.kind === 'head') { text(g, q.label, 20, y + 4, 'head'); continue; }
      const on = i === CH.sel;
      if (on) { g.fillStyle = '#1c1c1c'; g.fillRect(16, y, 320, ROW - 2); text(g, '\x02', 18, y + 12, 'hi'); }
      g.fillStyle = '#111'; g.fillRect(30, y + 2, 48, 36);
      const st = state(q);
      if ((q.kind === 'gun' || q.kind === 'item') && CH.img[q.id]) g.drawImage(CH.img[q.id], 30, y + 2, 48, 36);
      else if (st) text(g, st[0], 54 - st[0].length * 4, y + 13, st[1]);
      text(g, fit(q.label, 31), 86, y + 5, on ? 'hi' : 'n');
      let sub = q.sub, tint = 'dim';
      if (q.kind === 'gun') {
        if (inv && CH.eq === q.id) { sub = 'Equipped'; tint = 'ok'; }
        else if (inv && inv.includes(q.id)) { sub = 'In the items'; tint = 'ok'; }
        else if (held() === q.id) { sub = 'In hand (play mode)'; tint = 'ok'; }
      } else if (q.kind === 'item' && inv) {
        const n = heldN(q);
        if (n) { sub = q.sec === 'Ammo' ? `Held: ${n}` : q.sec === 'Recovery' ? `Held: ${n}` : 'In the items'; tint = 'ok'; }
      } else if (q.kind === 'hp' || q.kind === 'ammo' || q.kind === 'foes') sub = (q.kind === 'hp' ? CH.hp : q.kind === 'foes' ? CH.foes : CH.ammo) ? 'On' : 'Off';
      text(g, fit(sub, 31), 86, y + 21, tint);
    }
    g.restore();
    if (total > LIST_H) { const h = Math.max(12, LIST_H * LIST_H / total); g.fillStyle = '#333'; g.fillRect(338, LIST_Y + (LIST_H - h) * CH.top / (total - LIST_H), 2, h); }
    // the picked row, large
    const px = 356, py = LIST_Y + 4;
    g.fillStyle = '#111'; g.fillRect(px, py, 256, 192);
    if ((it.kind === 'gun' || it.kind === 'item') && CH.img[it.id]) g.drawImage(CH.img[it.id], px, py, 256, 192);
    else { const st = state(it), s = it.kind === 'gun' || it.kind === 'item' ? (PICS.has(it.id) ? '' : 'No picture') : st ? st[0] : ''; text(g, s, px + 128 - s.length * 4, py + 89, st ? st[1] : 'dim'); }
    g.fillStyle = '#444'; g.fillRect(px - 1, py - 1, 258, 1); g.fillRect(px - 1, py + 192, 258, 1); g.fillRect(px - 1, py, 1, 192); g.fillRect(px + 256, py, 1, 192);
    let y = py + 204;
    const L = [];
    const mode = gameOn() ? 'Game mode' : typeof play !== 'undefined' && play.on ? 'Play mode' : 'Viewer';
    if (it.kind === 'gun') {
      L.push([it.label, 'hi'], [`Item ${it.id}  magazine ${MAG[it.id]}`, 'dim'], ['', 'n']);
      L.push(['Play mode: the gun in hand', 'n'], ['Game mode: given and equipped,', 'n'], ['again after every load', 'n'],
        [it.id === CH.gun ? 'Chosen' : 'Pick to choose it', it.id === CH.gun ? 'ok' : 'dim']);
    } else if (it.kind === 'item') {
      L.push([fit(it.label, 33), 'hi'], [`Item ${it.id}  ${it.sec}`, 'dim'], [fit(it.sub, 33), 'n'], ['', 'n']);
      if (it.sec === 'Documents') L.push(['Game mode: opens the reader', 'n'], ['as picking it up does', 'n']);
      else L.push(['Game mode: one pickup a pick,', 'n'], ['stored as the game stores it', 'n']);
      if (!gameOn()) L.push(['Start game mode first', 'red']);
    } else if (it.kind === 'all') L.push([it.label, 'hi'], ['', 'n'], ['Game mode: all nine guns', 'n'], ['in the items, every run', 'n']);
    else if (it.kind === 'fog') L.push([it.label, 'hi'], ['', 'n'], ['Dark: fades to black', 'n'], ['Grey: fades to grey', 'n'], ['from 3000 to 9000 units,', 'n'],
      ['viewer and game mode', 'dim'], ['(stages 1 5 6 keep the game\'s)', 'dim']);
    else if (it.kind === 'hp') L.push([it.label, 'hi'], ['', 'n'], ['HP held at 200', 'n'], ['Game mode and play mode', 'dim']);
    else if (it.kind === 'foes') L.push([it.label, 'hi'], ['', 'n'], ['No enemy is placed', 'n'], ['from the next room load', 'n'], ['Game mode (NOT THE GAME)', 'dim']);
    else if (it.kind === 'ammo') L.push([it.label, 'hi'], ['', 'n'], ['The gun in hand stays full', 'n'], ['and never reloads', 'n'], ['Game mode (play mode has', 'dim'], ['no ammo to run out)', 'dim']);
    L.push(['', 'n'], [mode + (CH.msg ? ':' : ''), 'dim']);
    if (CH.msg) L.push([fit(CH.msg, 33), 'ok']);
    for (const [s, t] of L) { text(g, s, px, y, t); y += 16; }
    text(g, '\x0B up/down  \x09 pick / toggle  \x07 back', 24, 458, 'dim');
  }

  function move(d) {
    let i = CH.sel;
    do { i += d; } while (i >= 0 && i < CH.items.length && CH.items[i].kind === 'head');
    if (i >= 0 && i < CH.items.length) { CH.sel = i; draw(); }
  }
  function confirm() {
    const it = CH.items[CH.sel]; if (!it) return;
    CH.msg = '';
    if (it.kind === 'hp') { CH.hp = !CH.hp; save(); send(); if (CH.hp && typeof play !== 'undefined' && play.on) { play.hp = PLAY_HP; } }
    else if (it.kind === 'ammo') { CH.ammo = !CH.ammo; save(); send(); }
    else if (it.kind === 'foes') { CH.foes = !CH.foes; save(); send(); }
    else if (it.kind === 'fog') { CH.fog = (CH.fog + 1) % 3; save(); }
    else if (it.kind === 'all') { CH.all = !CH.all; save(); send(); CH.msg = CH.all ? 'All weapons in every game run' : 'All weapons off'; }
    else if (it.kind === 'item') {
      if (!gameOn()) CH.msg = 'Items: game mode only';
      else if (it.sec === 'Documents') { runFor(); send({doc: it.id}); CH.msg = 'Opening ' + it.label + ' (closes this menu)'; }
      else { runFor(); send({items: [it.id]}); CH.msg = 'Giving ' + it.label; }
    }
    else if (it.kind === 'gun') {
      // the weapon switch: the same gun in play mode and in game mode (given and equipped there, now and in every later run)
      CH.gun = it.id; save(); runFor(); send({equip: true});
      if (typeof play !== 'undefined') { play.weapon = it.id; const s = document.getElementById('playWeapon'); if (s) s.value = String(it.id); }
      CH.msg = it.label + (gameOn() ? ' equipped' : ' set for play and game mode');
    }
    draw();
  }

  function pads() {
    const now = performance.now();
    for (const p of (navigator.getGamepads ? navigator.getGamepads() : [])) {
      if (!p) continue;
      const st = CH.pads[p.index] || (CH.pads[p.index] = {});
      const b = i => p.buttons[i] && p.buttons[i].pressed, ay = p.axes[1] || 0;
      const dirs = {u: b(12) || ay < -0.6, d: b(13) || ay > 0.6, ok: b(0) || b(1) || b(9), back: b(3)};
      for (const [k, on] of Object.entries(dirs)) {
        const was = st[k];
        if (on && (!was || (now >= was.next && 'ud'.includes(k)))) {
          st[k] = {next: now + (was ? 70 : 300)};
          if (k === 'u') move(-1); else if (k === 'd') move(1); else if (k === 'ok' && !was) confirm(); else if (k === 'back' && !was) chClose();
        } else if (!on) st[k] = null;
      }
    }
  }
  function watch() { if (!CH.open) return; pads(); requestAnimationFrame(watch); }

  // NOT THE GAME: the game holds while this menu is open, as under F4 / F6 / F9 / F10 (user 2026-11-24 "each F1-F12 key
  // ... acts as a toggle and pauses the game if menu is called"). gvmworker.js menuPause + the sound (gamevm.js gvmAudioHold).
  const gameW = () => typeof GVM !== 'undefined' && GVM.on && GVM.worker;
  function pause(on) { const w = gameW(); if (w) w.postMessage({type: 'menuPause', on}); if (typeof gvmAudioHold === 'function') gvmAudioHold(on && !!w); }
  const otherMenu = () => (window.SM && SM.open) || (window.SV && SV.open) || (window.MC && MC.open);
  // Items, documents and the weapon switch go into the game's RAM on its own frames (gvmworker.js cheatApply): the game
  // runs until the answer (cheatGot) comes back or 1.5 s pass, then holds again while the menu is still open.
  function runFor() { if (!gameW()) return; pause(false); clearTimeout(CH.rt); CH.rt = setTimeout(() => { if (CH.open) pause(true); }, 1500); }
  async function chOpen() {
    if (CH.open) return;
    if ((window.LV && LV.open) || otherMenu()) return;
    CH.open = true; CH.err = null; CH.msg = ''; pause(true);
    hookPlay();
    if (!CH.cv) {
      const c = CH.cv = document.createElement('canvas'); c.width = W; c.height = H; c.id = 'cheatSel';
      c.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;object-fit:contain;image-rendering:pixelated;background:#000;z-index:1000;cursor:default';
      c.addEventListener('wheel', e => { e.preventDefault(); move(e.deltaY > 0 ? 1 : -1); }, {passive: false});
      const hit = e => { const r = c.getBoundingClientRect(), k = Math.min(r.width / W, r.height / H);
        const x = (e.clientX - r.left - (r.width - W * k) / 2) / k, y = (e.clientY - r.top - (r.height - H * k) / 2) / k;
        if (x < 16 || x > 336 || y < LIST_Y || y > LIST_Y + LIST_H) return -1;
        const ly = y - LIST_Y + CH.top; return CH.items.findIndex(q => q.kind !== 'head' && ly >= q.y && ly < q.y + rowH(q)); };
      c.addEventListener('click', e => { const i = hit(e); if (i < 0) return; if (i === CH.sel) confirm(); else { CH.sel = i; draw(); } });
    }
    document.body.appendChild(CH.cv);
    if (document.pointerLockElement) document.exitPointerLock();
    draw();
    try { if (!CH.ready) CH.ready = load(); await CH.ready; }
    catch (e) { CH.err = 'cheats: ' + e.message; CH.ready = null; draw(); return; }
    if (gameOn()) send({ask: true});
    layout(); draw(); watch();
  }
  function chClose() {
    const back = CH.open && typeof fps !== 'undefined' && fps.on;   // closed over a running game: hand the mouse back
    if (CH.open) { clearTimeout(CH.rt); CH.rt = 0; pause(false); }
    CH.open = false; if (CH.cv && CH.cv.parentNode) CH.cv.remove();
    if (back) try { window.appRelock ? appRelock() : renderer.domElement.requestPointerLock(); } catch (e) {}   // relock.js: after Esc is up
  }

  addEventListener('keydown', e => {
    if (e.code === 'Digit3' && !e.ctrlKey && !e.altKey && !e.metaKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(((e.target || {}).tagName) || '') && !e.repeat && !CH.open && !(window.LV && LV.open)) { e.preventDefault(); e.stopImmediatePropagation(); chOpen(); return; }
    if (!CH.open) return;
    const k = typeof keyOf === 'function' ? keyOf(e) : e.key.toLowerCase();
    e.preventDefault(); e.stopImmediatePropagation();
    if (k === 'arrowup' || k === 'w') move(-1);
    else if (k === 'arrowdown' || k === 's') move(1);
    else if (!e.repeat && (k === 'enter' || k === 'e' || k === ' ')) confirm();
    else if (!e.repeat && (k === 'escape' || e.code === 'Digit3' || k === 'backspace')) chClose();
  }, true);
  setTimeout(() => { const b = document.getElementById('rbCheat'); if (b) b.onclick = () => chOpen(); }, 0);

  Object.assign(window, {chOpen, chClose, CH});
})();
