// The level select (user request, 2026-10-02): a black screen listing every stage and room on the disc's room table,
// named from the pause map (names.js mapNameOf) and printed in the game's own 8x14 font (models/font.png + font.json,
// written by re-tyrant/font_extract.py from the EU disc's OPTTIM.BIN), each with a picture of the room from its
// arrival point (models/thumbs/<stage>_<room>.png, made by lvlThumbs below). Up/down (D-pad, arrows, W/S, wheel)
// picks a room, left/right a stage, confirm (cross or circle, Enter, E, Space, click) starts it by the game's own
// debug stage select (fps.js fpsStage: the stage loads as the game loads it, the player arrives through a door), and
// triangle / Esc / G closes. Above the stages: the title screen (a new game with its intro); below them: the saves.
// This is the viewer's menu, not the game's: the game's own debug menu (DEBUG.BIN) is a text list with no pictures.
(function () {
  const W = 640, H = 480, ROW = 40, HEAD = 20, LIST_Y = 40, LIST_H = 404;
  const LV = {open: false, items: [], sel: 0, top: 0, font: null, atlas: {}, img: new Map(), loading: null, ready: null, pads: {}, cv: null, scen: null, way: {}};
  const nm = k => (typeof mapNameOf === 'function' ? mapNameOf(k) : '') || '';
  const stName = s => (typeof MAP_NAMES !== 'undefined' && MAP_NAMES.stages && MAP_NAMES.stages[s]) || '';

  // The rooms TEST.BIN can load: its room table (0x800A39FC; the disc copy at LBA 8602 +0x154), as fps.js's picker.
  async function table() {
    const b = new Uint8Array(await fetch('/recomp/disc?lba=8602&n=2').then(r => r.arrayBuffer()));
    const d = new Uint8Array(4096); d.set(b.subarray(24, 24 + 2048)); d.set(b.subarray(2352 + 24, 2352 + 24 + 2048), 2048);
    const dv = new DataView(d.buffer), w = i => dv.getInt32(0x154 + 4 * i, true);
    if (![0, 1, 2, 3, 4, 5, 6, 7].every(i => w(i) === i)) throw new Error('room table not found on the disc');
    let end = 0; while (end < 18 * 30 && w(end + 1) >= w(end)) end++;
    const out = [];
    for (let s = 0; s < 18; s++) for (let r = 0; r < 30; r++) { const i = s * 30 + r; if (i < end && w(i + 1) > w(i)) out.push([s, r]); }
    return out;
  }

  async function load() {
    const [font, rooms, saves, scen] = await Promise.all([
      fetch('models/font.json').then(r => r.json()),
      table(),
      fetch('/recomp/list').then(r => r.json()).then(a => a.filter(v => !v.demo)).catch(() => []),
      typeof fpsScen === 'function' ? fpsScen() : null]);
    LV.scen = scen;
    const png = new Image(); png.src = 'models/font.png'; await png.decode();
    LV.font = font;
    // tints: the atlas multiplied by a colour, its own alpha kept
    for (const [k, c] of Object.entries({n: '#ffffff', hi: '#ffd860', dim: '#8a8a8a', head: '#86b4ff', red: '#ff6060'})) {
      const t = document.createElement('canvas'); t.width = png.width; t.height = png.height;
      const g = t.getContext('2d'); g.drawImage(png, 0, 0);
      g.globalCompositeOperation = 'multiply'; g.fillStyle = c; g.fillRect(0, 0, t.width, t.height);
      g.globalCompositeOperation = 'destination-in'; g.drawImage(png, 0, 0);
      LV.atlas[k] = t;
    }
    const it = [{kind: 'title', label: 'New game (title screen)', sub: 'Capcom logo, title menu, intro movies'}];
    // Rooms in the order the game reaches them (scenario.json order: scenario_entry.py walks the doors and keys from the
    // new game's start), a stage head wherever the stage changes; the table's rooms the walk never reaches go last.
    // Without scenario.json: the table order.
    // The cut rooms (names.js CUT_ROOMS, cut_rooms.py) are in this table (ROOMENV keeps a sector for each) but get their
    // own red section below instead of "Not on the way through the game".
    if (typeof cutReady !== 'undefined') await cutReady;
    const cutK = k => typeof CUT_ROOMS !== 'undefined' && !!CUT_ROOMS[k];
    // 4/0 (North Sewer) has a 0-sector entry in this table, so table() skips it, yet the Rope door from 4/1 leads there
    // (memory re-survivor-cut-rooms): rooms the scenario walk reaches are listed even then (user 2026-11-24 "include all rooms").
    // 4/0 has no room on the disc (ROOMENV and background 0 sectors, no walls, zones or doors). Its one way in, 4/1's door 0
    // (the Rope, at the spot where the rope from 3/12 lands), crashes the game too: taken through the game's own door
    // code it reads outside RAM in the LZSS decode (8001778C), started from the list 'unaligned lw' (measured 2026-11-24).
    // The Rope is used up at 3/12, so play never takes that door. Listed with the cut rooms, red.
    const inTab0 = new Set(rooms.map(([s, r]) => s + '/' + r)), empty = k => !inTab0.has(k);
    const inTab = new Set([...rooms.map(([s, r]) => s + '/' + r), ...((scen && scen.order) || []).map(([k]) => k)]);
    const ord = ((scen && scen.order) || []).filter(([k]) => inTab.has(k) && !cutK(k) && !empty(k)), done = new Set(ord.map(([k]) => k));
    const rest = [...inTab].filter(k => !done.has(k) && !cutK(k) && !empty(k));
    // Grouped by area (user 2026-11-24 "all rooms chronologically and split into general areas"): the pause map's place
    // name without its floor (Church 1F / B1F -> Church; 13/6 is Street Area), areas in the order the game first reaches
    // them, each area's rooms in the order they are reached. Used to be one head per stage change, so the street came
    // back under four "Street Area" heads (7/4 7/0 first, 7/1-7/3 after the Theater Key, 13/6 under the Library).
    const area = k => { const [s] = k.split('/').map(Number); return (nm(k) || stName(s) || 'Stage ' + s).replace(/\s+B?\d+F$/, '').replace(/\s*\(off map\)$/, ''); };
    const groups = new Map();
    for (const [k, step] of ord) { const a = area(k); if (!groups.has(a)) groups.set(a, []); groups.get(a).push([k, step]); }
    let last = -1;
    const room = (k, step) => {
      const [s, r] = k.split('/').map(Number);
      it.push({kind: 'room', s, r, k, step, label: nm(k) || stName(s) || 'Stage ' + s, sub: `Stage ${s}  Room ${r}`});
    };
    // Branch routes (user 2026-11-24: "there is no 3/14 loading point in the level select menu, only from the other
    // route"): a room the game also reaches from another area gets a second row right after that area's room, fixed to
    // that way in (its index in fpsWays): the South Sewer from the Hospital B1F manhole and from the Amusement Arcade.
    const ROUTES = [['3/14', '12/13'], ['3/14', '14/4']];
    for (const [a, L] of groups) {
      const st = [...new Set(L.map(([k]) => +k.split('/')[0]))];
      it.push({kind: 'head', label: `${a}  (stage ${st.join(', ')})`});
      for (const [k, step] of L) {
        room(k, step);
        for (const [to, from] of ROUTES) if (from === k && done.has(to)) {
          const ws = (scen && scen.rooms[to] && scen.rooms[to].ways) || [], wi = ws.findIndex(w => w.src === from);
          if (wi < 0) continue;
          const [s, r] = to.split('/').map(Number);
          it.push({kind: 'room', s, r, k: to, wayFix: wi, step: null, label: (nm(to) || stName(s)) + ' (via ' + (nm(from) || from) + ')', sub: `Stage ${s}  Room ${r}  from ${from}`});
        }
      }
    }
    if (ord.length && rest.length) { it.push({kind: 'head', label: 'Not on the way through the game'}); last = -2; }
    for (const k of rest) room(k, ord.length ? 'none' : null);
    // The cut rooms, in red. No picture: the old thumbnails showed the room whose sector they share. Confirm still tries
    // the game's own load (fork notes: 0/3, 3/6, 13/1 start at the default spot; 12/11 and 15/0 fault in it, OPEN).
    const cuts = (typeof CUT_ROOMS !== 'undefined' ? Object.values(CUT_ROOMS) : []).filter(c => inTab.has(c.key));
    const empties = [...inTab].filter(k => empty(k) && !cutK(k));
    // Hidden for now (user 2026-11-24 "let's exclude cut rooms from the list for now"): the section is kept, off.
    // window.LV_CUT = true (before the menu first opens) shows it again.
    if (window.LV_CUT && (cuts.length || empties.length)) {
      it.push({kind: 'head', label: 'Cut rooms (no background on the disc)', cut: true}); last = -3;
      for (const k of empties) { const [s, r] = k.split('/').map(Number);
        it.push({kind: 'room', s, r, k, cut: {empty: true}, step: 'none', label: nm(k) || stName(s) || 'Stage ' + s, sub: `Stage ${s}  Room ${r}  no data`}); }
      for (const c of cuts) it.push({kind: 'room', s: c.stage, r: c.room, k: c.key, cut: c, step: 'none',
                                     label: stName(c.stage) || 'Stage ' + c.stage, sub: `Stage ${c.stage}  Room ${c.room}  cut`});
    }
    if (saves.length) {
      it.push({kind: 'head', label: 'Savestates'});
      for (const v of saves) { const k = v.stage + '/' + v.room; it.push({kind: 'save', slot: v.slot, s: v.stage, r: v.room, k, label: `Slot ${v.slot}  ${nm(k)}`, sub: `Stage ${v.stage}  Room ${v.room}  as saved`}); }
    }
    LV.items = it;
  }

  function text(g, s, x, y, tint) {
    const A = LV.atlas[tint || 'n'], G = LV.font.glyphs, C = LV.font.cols;
    for (const ch of s) {
      const c = ch.charCodeAt(0), i = c < 32 ? c : (G[ch] ?? G[ch.toUpperCase()] ?? 0);
      if (i) g.drawImage(A, (i % C) * 8, ((i / C) | 0) * 14, 8, 14, x, y, 8, 14);
      x += 8;
    }
    return x;
  }
  const fit = (s, n) => s.length > n ? s.slice(0, n - 1) + '.' : s;

  function thumb(it) {
    if (!it || it.k === undefined || it.cut) return null;
    const f = it.s + '_' + it.r;
    if (!LV.img.has(f)) {
      const im = new Image(); LV.img.set(f, im);
      im.onload = () => { im.ok = true; draw(); }; im.onerror = () => { im.bad = true; draw(); };
      im.src = 'models/thumbs/' + f + '.png?v=' + (LV.ver || 0);
    }
    const im = LV.img.get(f);
    return im.ok ? im : null;
  }

  const rowH = it => it.kind === 'head' ? HEAD : ROW;
  function layout() {   // y of each item in list space
    let y = 0; for (const it of LV.items) { it.y = y; y += rowH(it); } return y;
  }

  function draw() {
    if (!LV.open || !LV.cv) return;
    const g = LV.cv.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    if (!LV.font) { if (LV.err) { g.fillStyle = '#f66'; g.font = '12px monospace'; g.fillText(LV.err, 16, 30); } return; }
    if (LV.loading) {
      const t = 'Loading', n = LV.loading.label;
      text(g, t, (W - t.length * 8) / 2, H / 2 - 30, 'hi');
      text(g, n, (W - n.length * 8) / 2, H / 2 - 8);
      if (LV.loading.sub) text(g, LV.loading.sub, (W - LV.loading.sub.length * 8) / 2, H / 2 + 10, 'dim');
      const dots = '.'.repeat(1 + ((performance.now() / 400) | 0) % 3);
      text(g, dots, (W - 24) / 2, H / 2 + 34, 'dim');
      return;
    }
    const title = 'Stage select';
    text(g, title, (W - title.length * 8) / 2, 12, 'hi');
    g.fillStyle = '#2a2a2a'; g.fillRect(16, 32, 608, 1); g.fillRect(16, 450, 608, 1);
    // the list
    const it = LV.items[LV.sel];
    if (it.y < LV.top) LV.top = it.y;
    if (it.y + ROW > LV.top + LIST_H) LV.top = it.y + ROW - LIST_H;
    g.save(); g.beginPath(); g.rect(0, LIST_Y, 340, LIST_H); g.clip();
    for (let i = 0; i < LV.items.length; i++) {
      const q = LV.items[i], y = LIST_Y + q.y - LV.top;
      if (y + rowH(q) < LIST_Y || y > LIST_Y + LIST_H) continue;
      if (q.kind === 'head') { text(g, fit(q.label, 38), 20, y + 4, q.cut ? 'red' : 'head'); continue; }
      const on = i === LV.sel;
      if (on) { g.fillStyle = '#1c1c1c'; g.fillRect(16, y, 320, ROW - 2); text(g, '\x02', 18, y + 12, 'hi'); }
      const im = q.kind === 'title' ? null : thumb(q);
      g.fillStyle = '#111'; g.fillRect(30, y + 2, 48, 36);
      if (im) g.drawImage(im, 30, y + 2, 48, 36);
      else if (q.kind === 'title') text(g, 'NEW', 42, y + 13, 'dim');
      text(g, fit(q.label, 31), 86, y + 5, q.cut ? 'red' : on ? 'hi' : 'n');
      text(g, fit(q.sub || '', 31), 86, y + 21, 'dim');
    }
    g.restore();
    // scroll bar
    const total = layout();
    if (total > LIST_H) { const h = Math.max(12, LIST_H * LIST_H / total); g.fillStyle = '#333'; g.fillRect(338, LIST_Y + (LIST_H - h) * LV.top / (total - LIST_H), 2, h); }
    // the picked room, large
    const px = 356, py = LIST_Y + 4;
    g.fillStyle = '#111'; g.fillRect(px, py, 256, 192);
    const im = thumb(it);
    if (im) g.drawImage(im, px, py, 256, 192);
    else if (it.cut) text(g, 'No background', px + 128 - 52, py + 89, 'red');
    else text(g, it.kind === 'title' ? 'Title screen' : 'No picture', px + 128 - (it.kind === 'title' ? 48 : 40), py + 89, 'dim');
    g.fillStyle = '#444'; g.fillRect(px - 1, py - 1, 258, 1); g.fillRect(px - 1, py + 192, 258, 1); g.fillRect(px - 1, py, 1, 192); g.fillRect(px + 256, py, 1, 192);
    let y = py + 204;
    const lines = [];
    if (it.kind === 'room' && it.cut && it.cut.empty) {
      lines.push([fit(it.label, 33), 'red'], [`Stage ${it.s}  Room ${it.r}`, 'dim'], ['', 'n'], ['Unused room', 'red'],
        ['No data on the disc: room', 'dim'], ['table and background 0 sectors', 'dim'], ['4/1 door 0 (Rope) leads here;', 'dim'],
        ['the game crashes taking it', 'dim']);
    } else if (it.kind === 'room' && it.cut) {
      const c = it.cut, nz = Object.values(c.zones).reduce((a, b) => a + b, 0);
      lines.push([fit(it.label, 33), 'red'], [`Stage ${it.s}  Room ${it.r}`, 'dim'], ['', 'n'], ['Cut room', 'red'],
        ['No background on the disc:', 'dim'],
        [fit(c.shares ? `its sector is room ${c.shares}'s` : `its sector is STGBG${c.stage.toString(16).toUpperCase()}'s end`, 33), 'dim'],
        ['No door leads in or out', 'dim'], [fit(`ROOMENV: ${c.walls} walls, ${nz} zones`, 33), 'dim']);
    } else if (it.kind === 'room' || it.kind === 'save') {
      const a = fit(it.kind === 'save' ? nm(it.k) : it.label, 33), b = stName(it.s);
      lines.push([a, 'hi']); if (b && b !== a) lines.push([fit(b, 33), 'n']); lines.push([`Stage ${it.s}  Room ${it.r}`, 'dim']);
      if (it.step === 'start') lines.push(['Open from the start', 'dim']);
      else if (it.step === 'none') lines.push(['No door leads here', 'dim']);
      else if (it.step) lines.push([fit('After the ' + it.step.split(' (')[0], 33), 'dim']);
      if (it.kind === 'room') {
        const ws = ways(it), n = Math.min(it.wayFix ?? LV.way[it.k] ?? 0, ws.length - 1), w = ws[n];
        lines.push(['', 'n']);
        if (!w || w.how === 'none') lines.push(['No way in (off the map)', 'red'], ["Game's default spot", 'dim']);
        else if (w.how === 'new game') lines.push(['New game start', 'n'], ['Its opening scene plays', 'dim']);
        else lines.push([fit(`Arrive from ${w.src.replace('/', '-')}`, 33), 'n'],
          it.wayFix !== undefined ? ['Branch route way in', 'dim'] : [n ? `Other way in ${n + 1}/${ws.length}` : w.tie ? 'Scenario way (unconfirmed)' : 'Scenario way in', n || w.tie ? 'red' : 'dim']);
        if (ws.length > 1 && it.wayFix === undefined) lines.push(['\x0A next way in', 'dim']);
      } else lines.push(['', 'n'], [`Savestate slot ${it.slot}`, 'dim']);
    } else if (it.kind === 'title') lines.push(['New game', 'hi'], ['The title screen, menus', 'n'], ['and the intro movies', 'n']);
    for (const [s, t] of lines) { text(g, s, px, y, t); y += 16; }
    // help
    text(g, '\x0B up/down room  left/right stage  \x0A way in  \x09 start  \x07 back', 24, 458, 'dim');
  }

  // The ways into a room (fps.js fpsWays: models/scenario.json); index 0 is the scenario's, square / R / Tab picks another.
  function ways(it) { return it && it.k && typeof fpsWays === 'function' && GVM.rooms ? fpsWays(it.k, LV.scen) : []; }
  function nextWay() {
    const it = LV.items[LV.sel]; if (!it || it.kind !== 'room' || it.wayFix !== undefined) return;
    const n = ways(it).length; if (n > 1) { LV.way[it.k] = ((LV.way[it.k] || 0) + 1) % n; draw(); }
  }
  function move(d) {
    let i = LV.sel;
    do { i += d; } while (i >= 0 && i < LV.items.length && LV.items[i].kind === 'head');
    if (i >= 0 && i < LV.items.length) { LV.sel = i; draw(); }
  }
  function stage(d) {   // the first room of the previous / next stage (or group)
    let i = LV.sel;
    for (i += d; i >= 0 && i < LV.items.length; i += d) if (LV.items[i].kind === 'head') break;
    if (i < 0) { LV.sel = 0; draw(); return; }
    if (d < 0) { for (i--; i >= 0 && LV.items[i].kind !== 'head'; i--); }
    for (i++; i < LV.items.length && LV.items[i].kind === 'head'; i++);
    if (i < LV.items.length) { LV.sel = i; draw(); }
  }

  async function confirm() {
    const it = LV.items[LV.sel]; if (!it || LV.loading) return;
    LV.loading = {label: it.kind === 'title' ? 'Title screen' : it.label, sub: it.sub, t0: performance.now()};
    draw(); pause(false);   // the pick runs the game (its loading screen stays on until the room shows)
    try {
      if (it.kind === 'title') await fpsTitle();
      else if (it.kind === 'save') await fpsSave(it.slot);
      else await fpsStage(it.s, it.r, undefined, undefined, it.wayFix ?? (LV.way[it.k] || 0));
    } catch (e) { LV.loading = null; LV.err = e.message; draw(); }
  }

  // The loading screen stays until the game shows the room (its first unwarped frame), or the start failed.
  function watch() {
    if (!LV.open) return;
    if (LV.loading) {
      const B = GVM.B, info = (document.getElementById('gvmInfo') || {}).textContent || '';
      const done = GVM.on && B && !B.warp && !B.sel && !B.route && (performance.now() - LV.loading.t0 > 300);
      if (done || /^failed/.test(info)) { if (/^failed/.test(info)) LV.err = info; lvlClose(); return; }
      draw();
    }
    pads();
    requestAnimationFrame(watch);
  }

  // Gamepads: D-pad 12-15, cross 0 / circle 1 confirm, triangle 3 back, start 9 confirm; held directions repeat.
  function pads() {
    const now = performance.now();
    for (const p of (navigator.getGamepads ? navigator.getGamepads() : [])) {
      if (!p) continue;
      const st = LV.pads[p.index] || (LV.pads[p.index] = {});
      const b = i => p.buttons[i] && p.buttons[i].pressed;
      const ax = p.axes[0] || 0, ay = p.axes[1] || 0;
      const dirs = {u: b(12) || ay < -0.6, d: b(13) || ay > 0.6, l: b(14) || ax < -0.6, r: b(15) || ax > 0.6, ok: b(0) || b(1) || b(9), back: b(3), way: b(2)};
      for (const [k, on] of Object.entries(dirs)) {
        const was = st[k];
        if (on && (!was || (now >= was.next && 'udlr'.includes(k)))) {
          st[k] = {next: now + (was ? 70 : 300)};
          if (k === 'u') move(-1); else if (k === 'd') move(1); else if (k === 'l') stage(-1); else if (k === 'r') stage(1);
          else if (k === 'ok' && !was) confirm(); else if (k === 'back' && !was) lvlClose(); else if (k === 'way' && !was) nextWay();
        } else if (!on) st[k] = null;
      }
    }
  }

  // NOT THE GAME: the game holds while this menu is open, as under F4 / F6 / F9 / F10 (user 2026-11-24 "each F1-F12 key
  // ... acts as a toggle and pauses the game if menu is called"). gvmworker.js menuPause + the sound (gamevm.js gvmAudioHold).
  const gameW = () => typeof GVM !== 'undefined' && GVM.on && GVM.worker;
  function pause(on) { const w = gameW(); if (w) w.postMessage({type: 'menuPause', on}); if (typeof gvmAudioHold === 'function') gvmAudioHold(on && !!w); }
  const otherMenu = () => (window.SM && SM.open) || (window.SV && SV.open) || (window.MC && MC.open);
  async function lvlOpen() {
    if (LV.open || otherMenu() || (window.CH && window.CH.open)) return;
    LV.open = true; LV.loading = null; LV.err = null; pause(true);
    if (!LV.cv) {
      const c = LV.cv = document.createElement('canvas'); c.width = W; c.height = H; c.id = 'lvlSel';
      c.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;object-fit:contain;image-rendering:pixelated;background:#000;z-index:1000;cursor:default';
      c.addEventListener('wheel', e => { e.preventDefault(); move(e.deltaY > 0 ? 1 : -1); }, {passive: false});
      const hit = e => { const r = c.getBoundingClientRect(), k = Math.min(r.width / W, r.height / H);
        const x = (e.clientX - r.left - (r.width - W * k) / 2) / k, y = (e.clientY - r.top - (r.height - H * k) / 2) / k;
        if (x < 16 || x > 336 || y < LIST_Y || y > LIST_Y + LIST_H) return -1;
        const ly = y - LIST_Y + LV.top; return LV.items.findIndex(q => q.kind !== 'head' && ly >= q.y && ly < q.y + rowH(q)); };
      c.addEventListener('click', e => { const i = hit(e); if (i < 0) return; if (i === LV.sel) confirm(); else { LV.sel = i; draw(); } });
      c.addEventListener('dblclick', e => { if (hit(e) >= 0) confirm(); });
    }
    document.body.appendChild(LV.cv);
    if (document.pointerLockElement) document.exitPointerLock();
    draw();
    try { if (!LV.ready) LV.ready = load(); await LV.ready; if (!GVM.rooms) GVM.rooms = await fetch('/recomp/rooms').then(r => r.json()); }
    catch (e) { LV.err = 'level select: ' + e.message; LV.ready = null; draw(); return; }
    // the room on screen is picked first
    const rm = ((typeof evData !== 'undefined' && evData && evData.rooms) || []).find(r => (r.zones || []).length || (r.spawns || []).length) ;
    if (rm && LV.sel === 0) { const i = LV.items.findIndex(q => q.kind === 'room' && q.k === rm.stage + '/' + rm.room); if (i >= 0) LV.sel = i; }
    layout(); LV.top = Math.max(0, LV.items[LV.sel].y - (LIST_H - ROW) / 2);   // the picked row in the middle
    draw(); watch();
  }
  function lvlClose() {
    const back = LV.open && !LV.loading && typeof fps !== 'undefined' && fps.on;   // closed over a running game: hand the mouse back
    if (LV.open && !LV.loading) pause(false);
    LV.open = false; LV.loading = null; if (LV.cv && LV.cv.parentNode) LV.cv.remove();
    if (back) try { window.appRelock ? appRelock() : renderer.domElement.requestPointerLock(); } catch (e) {}   // relock.js: after Esc is up
  }

  addEventListener('keydown', e => {
    if (!LV.open) return;
    const k = typeof keyOf === 'function' ? keyOf(e) : e.key.toLowerCase();
    e.preventDefault(); e.stopImmediatePropagation();
    if (LV.loading) { if (k === 'escape') { lvlClose(); if (typeof fpsLeave === 'function') fpsLeave(); } return; }
    if (k === 'arrowup' || k === 'w') move(-1);
    else if (k === 'arrowdown' || k === 's') move(1);
    else if (k === 'arrowleft' || k === 'a') stage(-1);
    else if (k === 'arrowright' || k === 'd') stage(1);
    else if (k === 'pageup') { for (let n = 0; n < 8; n++) move(-1); }
    else if (k === 'pagedown') { for (let n = 0; n < 8; n++) move(1); }
    else if (!e.repeat && (k === 'enter' || k === 'e' || k === ' ')) confirm();
    else if (!e.repeat && (k === 'escape' || k === 'g' || k === 'backspace' || e.code === 'Digit2' || e.code === 'Digit0')) lvlClose();   // 2 / 0 again close it (user 2026-11-03; 2 was F2 until user 2026-11-24 "move F2 and F3 menus to 2 and 3")
    else if (!e.repeat && (k === 'r' || k === 'tab')) nextWay();
  }, true);

  // Thumbnails (a tool run, not part of the menu): every room of the table loaded in turn and drawn from where the
  // level select puts the player: the scenario's way in (scenario.json ways[0]). Its `pose` is measured in the game
  // (tools/vm/fnvrun.js POSE=2: where the player gets control, after any arrival scene; scenposes.py writes it); without
  // one, the door record's placement (events.json transitions[].arrive.pos/yaw, the same code as FUN_80091080: 1600
  // from the arrival point, forward = (-sin yaw, -cos yaw)). Eye 1600 above, pitched 9.46 degrees down as the game's
  // camera, 320x240 at its field of view, black background, no markers. Neither: the room's own first arrival point,
  // placed the same way; none either: a view across the room's bounds. Each PNG is POSTed to `sink` (scratchpad
  // thumbsink.py writes models/thumbs/).
  async function arrival(it) {
    const w = ways(it)[0];
    if (w && w.pose) return {pos: w.pose.slice(0, 3), yaw: w.pose[3], how: 'game pose, ' + w.how + (w.src ? ' from ' + w.src : '')};
    if (!w || w.how !== 'door') return null;
    const src = GVM.rooms[w.src]; if (!src || !src.model) return null;
    const d = await fetch('models/' + src.model + '.events.json').then(r => r.json()).catch(() => null); if (!d) return null;
    for (const rm of d.rooms) if (rm.stage + '/' + rm.room === w.src)
      for (const t of rm.transitions || []) if (t.dest_stage === it.s && t.dest_room === it.r && t.door === w.door && t.trigger === w.trig && t.arrive && t.arrive.pos)
        return {pos: t.arrive.pos, yaw: t.arrive.yaw || 0, how: 'door from ' + w.src};
    return null;
  }
  // poses: {"s/r": [x, y, z, yaw]} from the game itself (tools/vm/fnvrun.js POSE=1 SEL=...: where the debug start puts the
  // player), for rooms whose door record carries no placement (negative triggers) or no door leads into.
  async function lvlThumbs(sink = 'http://127.0.0.1:8767', only, poses = {}) {
    if (!LV.ready) LV.ready = load(); await LV.ready;
    if (!GVM.rooms) GVM.rooms = await fetch('/recomp/rooms').then(r => r.json());
    const rt = new THREE.WebGLRenderTarget(320, 240, {stencilBuffer: true}), cam = new THREE.PerspectiveCamera(2 * Math.atan(120 / 270) * 180 / Math.PI, 4 / 3, 10, 1e9);
    const buf = new Uint8Array(320 * 240 * 4), cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
    const g = cv.getContext('2d'), log = [];
    for (const it of LV.items) {
      if (it.kind !== 'room' || (only && !only.includes(it.k))) continue;
      const model = (GVM.rooms[it.k] || {}).model || (MAP_NAMES.rooms[it.k] || {}).model;   // game mode's model (LOC_ assemblies)
      if (!model) { log.push(it.k + ' no model'); continue; }
      $('model').value = 'cat:' + model; await loadCat(model);
      const P = poses[it.k];
      let a = P ? {pos: P.slice(0, 3), yaw: P[3], how: 'game pose'} : await arrival(it);
      if (!a) {
        const rm = (evData && evData.rooms || []).find(r => r.stage === it.s && r.room === it.r);
        const z = rm && rm.zones.filter(z => z.type === 4 && Math.abs(z.x) < 1e7).sort((a, b) => a.id - b.id)[0];
        if (z) { const y = (z.yaw || 0) * Math.PI / 2048; a = {pos: [z.x - 1600 * Math.sin(y), z.y, z.z - 1600 * Math.cos(y)], yaw: z.yaw || 0, how: 'own arrival point ' + z.id}; }
      }
      let eye, at;
      if (a) {
        const y = a.yaw * Math.PI / 2048, p = Math.atan2(500, 3000), [x0, y0, z0] = a.pos;
        eye = root.localToWorld(new THREE.Vector3(x0, y0 - 1600, z0));
        at = root.localToWorld(new THREE.Vector3(x0 - Math.sin(y) * 3000 * Math.cos(p), y0 - 1600 + 3000 * Math.sin(p), z0 - Math.cos(y) * 3000 * Math.cos(p)));
      } else {
        const bb = new THREE.Box3().setFromObject(root), c = bb.getCenter(new THREE.Vector3()), s = bb.getSize(new THREE.Vector3()), m = Math.max(s.x, s.z);
        eye = new THREE.Vector3(c.x, c.y + m * 0.6, c.z - m * 0.6); at = c;
      }
      cam.position.copy(eye); cam.up.set(0, 1, 0); cam.lookAt(at); cam.updateProjectionMatrix();
      const vis = [grid.visible, evGroup && evGroup.visible, scene.background];
      grid.visible = false; if (evGroup) evGroup.visible = false; scene.background = new THREE.Color(0);
      renderer.setRenderTarget(rt); renderer.render(scene, cam); renderer.readRenderTargetPixels(rt, 0, 0, 320, 240, buf); renderer.setRenderTarget(null);
      grid.visible = vis[0]; if (evGroup) evGroup.visible = vis[1]; scene.background = vis[2];
      const id = g.createImageData(320, 240);
      for (let y = 0; y < 240; y++) id.data.set(buf.subarray((239 - y) * 1280, (240 - y) * 1280), y * 1280);
      for (let i = 3; i < id.data.length; i += 4) id.data[i] = 255;
      g.putImageData(id, 0, 0);
      const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
      const r = await fetch(`${sink}/thumbs/${it.s}_${it.r}.png`, {method: 'POST', body: blob}).catch(e => ({ok: false, statusText: e.message}));
      log.push(it.k + ' ' + (a ? a.how : 'overview') + (r.ok ? '' : ' POST FAILED ' + r.statusText));
    }
    rt.dispose(); LV.ver = Date.now(); LV.img.clear();
    return log;
  }

  Object.assign(window, {lvlOpen, lvlClose, lvlThumbs, LV});
})();
