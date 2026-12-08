// Cutscene editor, phase 1 (CUTSCENE_EDITOR.md): a mode of the viewer page (ribbon button rbCut). Opens any of the 290
// baked game scenes as a document (cutdoc.js), plays it back from the document, and shows it Blender style: Shots with
// thumbnails on the left, Outliner + Properties on the right, a dope-sheet timeline at the bottom, the game's 4:3 frame in
// the middle. Read-only in this phase (editing is phase 2).
//
// Seek is deterministic: the game clock is held (gameclock.js GCLK.hold), so no AI, clip step or scene frame runs, and
// frame f is evaluated from the document alone:
//   camera   the bake row f (cutToScene(doc).frames[f]): camPose / fixPose / mode2 / mode2Cam + hmdCamPose, as evCutscene
//   actors   "puppet" mode: the spawn snapshot, then every key <= f through actorSet; a clip started on key frame k is
//            shown at clip frame f - k, wrapped by clipWrap's rule (once = hold, cycle = loop from w.at, a record's
//            "loop from N"); an actor with no key runs its spawn clip from its spawn frame (a dormant one holds)
//   fade, letterbox, captions (with the game's paging), stills / box (scrFrame), particles (re-simulated from frame 0
//   with a fixed seed), an FMV cue (the movie at its time)
// "Play as game" runs the same bake through evCutscene with the clock running: the AI, the room objects and the stage
// hooks the puppet does not have.
// Reference video (user, 2026-10-12): a local file or one of the game's movies over the viewport, opacity / blend / fit,
// time = (f - offset) / fps, for matching a shot to footage (the FMV remake).
// Remakes (FMV remake track, section 13): "New remake" opens the scene that plays MOV_n and starts an empty document in
// its room (cutdoc.js cutRemake) with the movie as the reference. Authoring: cast actors any model (doc.cast, spawned
// into the room here), actor keys edited in Properties, camera keys from the view (I: a move that arrives here, Shift+I:
// a cut; Pilot moves the scene camera with the mouse), room actors hidden per remake. Save writes
// cutscenes/remake/<id>.cut.json through serve.py's PUT.
(function () {
  const L0 = {l: 240, r: 300, b: 230};
  const CE = {on: false, idx: null, item: null, doc: null, bake: null, rm: null, f: 0, L: 1, hz: 30, playing: false,
    view: 'camera', sel: {type: 'scene'}, sels: [], undo: [], redo: [], zoom: 2, scroll: 0, vscroll: 0, lay: Object.assign({}, L0), snap: [], thumbs: [],
    xa: null, game: null, all: false, ref: {src: '', name: '', op: 0.5, off: 0, blend: 'normal', fit: 'contain', show: true, fps: 0},
    fmvShots: null, path: null, helper: null, hcam: null, touched: false, model: null, exact: null, remakes: [], pilot: false, dirty: false};
  window.CE = CE;
  try { Object.assign(CE.lay, JSON.parse(localStorage.getItem('ceLay') || '{}')); } catch (e) {}
  // a game movie comes back after a reload; a local file was a blob URL and has to be picked again
  try { Object.assign(CE.ref, JSON.parse(localStorage.getItem('ceRef') || '{}'), {src: ''}); } catch (e) {}
  if (/^(MOV_\d|CAPCOM30)$/.test(CE.ref.name)) CE.ref.src = `fmv/${CE.ref.name}.mp4`; else CE.ref.name = '';
  const TOP = 86, HW = 168, RH = 22, TH = 20;
  const el = (tag, attrs = {}, kids = []) => {
    const e = document.createElement(tag);
    for (const k in attrs) { if (k === 'style') e.style.cssText = attrs[k]; else if (k.startsWith('on')) e[k] = attrs[k]; else e.setAttribute(k, attrs[k]); }
    for (const c of [].concat(kids)) e.append(c && c.nodeType ? c : document.createTextNode(c == null ? '' : c));
    return e;
  };
  const esc = s => String(s).replace(/[&<>]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'}[c]));
  const tc = f => { const s = f / CE.hz; return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`; };

  // ---------------------------------------------------------------- styles + DOM
  const css = `
  body.cutedit #ui, body.cutedit #hud, body.cutedit #evlog, body.cutedit #fpsHud, body.cutedit #uvPanel { display:none !important }
  #ce{display:none} body.cutedit #ce{display:block}
  #ce .cep{position:absolute;background:#16181d;border:1px solid #2a2e36;box-sizing:border-box;z-index:7;overflow:hidden;color:#cfd3da}
  #ceTop{left:0;right:0;top:48px;height:34px;display:flex;align-items:center;gap:6px;padding:0 8px;border-width:1px 0 !important;white-space:nowrap;overflow-x:auto;overflow-y:hidden;scrollbar-width:thin}
  #ceTop>*{flex:none}
  #ceTop button,#ce .cebtn{background:#262a32;color:#dde;border:1px solid #39404b;border-radius:4px;height:24px;padding:0 8px;cursor:pointer;font:12px system-ui}
  #ceTop button:hover,#ce .cebtn:hover{background:#313744} #ceTop button.on{background:#2d5a8c;border-color:#4a86c4}
  #ceTop select,#ceTop input,#ceProps input,#ceProps select{background:#0f1115;color:#dde;border:1px solid #39404b;border-radius:4px;height:24px;font:12px system-ui}
  #ceTop .sep{width:1px;height:20px;background:#333a44;margin:0 2px}
  #ceTop .tc{font:12px monospace;color:#9fb3c8;min-width:150px;text-align:center}
  #ceBadge{margin-left:auto;font-size:11px;padding:3px 8px;border-radius:10px;background:#1f3b2a;color:#8fe0a8;border:1px solid #2e6b45}
  #ceLeft{left:0;top:${TOP}px;bottom:var(--ceb);width:var(--cel);display:flex;flex-direction:column}
  #ceRight{right:0;top:${TOP}px;bottom:var(--ceb);width:var(--cer);display:flex;flex-direction:column}
  #ceBottom{left:0;right:0;bottom:0;height:var(--ceb)}
  #ce .tabs{display:flex;border-bottom:1px solid #2a2e36;flex:none} #ce .tabs div{padding:6px 12px;cursor:pointer;color:#8a93a3}
  #ce .tabs div.on{color:#fff;border-bottom:2px solid #4a9eff}
  #ce .scroll{overflow:auto;flex:1;padding:6px}
  #ce .hd{font-weight:600;color:#9fb3c8;padding:6px 8px;border-bottom:1px solid #2a2e36;flex:none;font-size:11px;text-transform:uppercase;letter-spacing:.05em}
  .ceShot{border:1px solid #2a2e36;border-radius:5px;margin-bottom:6px;padding:4px;cursor:pointer;background:#1b1e24}
  .ceShot:hover{border-color:#4a5566} .ceShot.on{border-color:#4a9eff;background:#1d2633}
  .ceShot canvas{width:100%;display:block;border-radius:3px;background:#000;aspect-ratio:4/3}
  .ceShot .t{display:flex;justify-content:space-between;margin-top:3px;font-size:11px} .ceShot .t b{color:#fff;font-weight:600}
  .ceShot .k{font-size:10px;color:#8a93a3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .ceLib h4{margin:8px 0 4px;color:#9fb3c8;font-size:11px;text-transform:uppercase}
  .ceLib .mv{display:inline-block;margin:2px;padding:3px 7px;border:1px solid #2f3540;border-radius:10px;font-size:11px;color:#aab}
  #ceOut{flex:0 0 45%;overflow:auto;border-bottom:1px solid #2a2e36;padding:4px 0}
  #ceOut .it{padding:2px 8px 2px calc(8px + var(--d,0) * 14px);cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #ceOut .it:hover{background:#20242c} #ceOut .it.on{background:#24466d;color:#fff} #ceOut .it i{font-style:normal;color:#7d8696;margin-left:6px;font-size:11px}
  #ceProps{flex:1;overflow:auto;padding:6px 8px}
  #ceProps table{width:100%;border-collapse:collapse} #ceProps td{padding:2px 4px;vertical-align:top;border-bottom:1px solid #1f232a}
  #ceProps td:first-child{color:#8a93a3;width:40%} #ceProps .txt{white-space:pre-wrap;font:12px monospace;color:#fff;background:#0f1115;padding:6px;border-radius:4px}
  #ceProps textarea.cetx{width:100%;box-sizing:border-box;font:12px monospace;color:#fff;background:#0f1115;border:1px solid #333a45;border-radius:4px;padding:6px;resize:vertical} #ceProps .warn{color:#f5c96b}
  .ceSubs{font-size:11px} .ceSubs .bar{display:flex;flex-wrap:wrap;gap:3px;margin-bottom:6px} .ceSubs .bar .cebtn{padding:2px 6px;font-size:11px}
  .ceSubs .srow{border:1px solid #2a2e36;border-radius:4px;margin-bottom:3px;padding:3px 5px;cursor:pointer;background:#1b1e24}
  .ceSubs .srow.sel{border-color:#8e6bbf;background:#2a2238} .ceSubs .srow.cur{box-shadow:inset 3px 0 0 #4a9eff}
  .ceSubs .srow .h{display:flex;gap:6px;color:#8a93a3;font-variant-numeric:tabular-nums} .ceSubs .srow .h b{color:#c4cad4;font-weight:600}
  .ceSubs .srow .tx{color:#e6e9ef;white-space:nowrap;overflow:hidden;text-overflow:ellipsis} .ceSubs .hi{color:#f5c96b} .ceSubs .bad{color:#ff6b6b}
  .ceSubs .ov{color:#ff9f40} .ceSubs .tf{border:1px solid #2f3540;border-radius:4px;padding:5px;margin-bottom:6px;background:#15171c}
  .ceSubs .tf input[type=number]{width:52px} .ceSubs .tf label{display:block;margin:2px 0} .ceSubs .keys{color:#8a93a3;margin-top:8px;line-height:1.5}
  #ceProps .note{color:#8a93a3;font-size:11px;margin:6px 0}
  #ceTl{position:absolute;inset:0;display:block;cursor:default}
  #ce .split{position:absolute;z-index:8;background:transparent}
  #ce .split:hover{background:#4a9eff55}
  #ceSL{top:${TOP}px;bottom:var(--ceb);left:calc(var(--cel) - 3px);width:6px;cursor:ew-resize}
  #ceSR{top:${TOP}px;bottom:var(--ceb);right:calc(var(--cer) - 3px);width:6px;cursor:ew-resize}
  #ceSB{left:0;right:0;bottom:calc(var(--ceb) - 3px);height:6px;cursor:ns-resize}
  #ceView{position:absolute;left:var(--vx);top:var(--vy);width:var(--vw);height:var(--vh);pointer-events:none;z-index:3;overflow:hidden}
  #ceView video{position:absolute;inset:0;width:100%;height:100%}
  #ceFrame{position:absolute;inset:0;border:1px solid #4a9eff66;box-sizing:border-box}
  #ceCapCv{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;image-rendering:pixelated;display:none;pointer-events:none}
  #ceCap{position:absolute;transform:translate(-50%,-50%);color:#fff;white-space:pre;font-family:monospace;text-shadow:0 0 3px #000,0 0 3px #000;display:none}
  #ceInfo{position:absolute;left:6px;top:4px;font:11px monospace;color:#fff;text-shadow:0 0 3px #000;opacity:.85}
  #ceMsg{position:absolute;left:6px;bottom:4px;max-width:calc(100% - 12px);font:11px system-ui;color:#cfe0f2;background:#0f1115cc;padding:2px 6px;border-radius:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #ceMsg:empty{display:none}
  #ceFmvTag{position:absolute;right:6px;top:4px;font:11px monospace;color:#fc6;text-shadow:0 0 3px #000;display:none}
  body.cutedit #fade{left:var(--vx);top:var(--vy);width:var(--vw);height:var(--vh);right:auto;bottom:auto}
  body.cutedit .lbox{left:var(--vx) !important;width:var(--vw) !important;right:auto !important;height:calc(var(--vh) * 0.1) !important}
  body.cutedit #lboxT{top:var(--vy) !important} body.cutedit #lboxB{top:calc(var(--vy) + var(--vh) * 0.9) !important;bottom:auto !important}
  body.cutedit #scrCv,body.cutedit #scrBox{inset:auto !important;position:absolute !important;left:var(--vx) !important;top:var(--vy) !important;width:var(--vw) !important;height:var(--vh) !important}
  `;
  document.head.append(el('style', {}, css));

  const ceRoot = el('div', {id: 'ce'});
  const top = el('div', {id: 'ceTop', class: 'cep'});
  const left = el('div', {id: 'ceLeft', class: 'cep'});
  const right = el('div', {id: 'ceRight', class: 'cep'});
  const bottom = el('div', {id: 'ceBottom', class: 'cep'});
  const view = el('div', {id: 'ceView'});
  ceRoot.append(top, left, right, bottom, view, el('div', {id: 'ceSL', class: 'split'}), el('div', {id: 'ceSR', class: 'split'}), el('div', {id: 'ceSB', class: 'split'}));
  document.body.append(ceRoot);

  // toolbar
  const sceneSel = el('select', {id: 'ceScene', title: 'Open a game cutscene (stage/room, script entry, frames)', style: 'max-width:300px'});
  const allChk = el('input', {type: 'checkbox', id: 'ceAll', title: 'List every scene (also the 227 under 30 frames: door looks and one-step camera sets)'});
  const B = (txt, tip, fn, id) => el('button', {title: tip, onclick: fn, ...(id ? {id} : {})}, txt);
  const playBtn = B('▶', 'Play / pause (Space)', () => cePlayToggle(), 'cePlay');
  const tcEl = el('span', {class: 'tc', id: 'ceTc'});
  const camBtn = B('Camera', 'Look through the scene camera (Numpad 0)', () => ceSetView('camera'), 'ceCamV');
  const freeBtn = B('Free', 'Free view: orbit the room, the scene camera drawn as a frustum with its path (Numpad 0)', () => ceSetView('free'), 'ceFreeV');
  const gameBtn = B('Play as game', 'Run the scene through the game\'s cutscene player (evCutscene) with the AI, room objects and stage hooks running. Esc stops it.', () => cePlayGame(), 'ceGame');
  const refBtn = B('Ref', 'Reference video over the view (settings in Properties: select "Reference video" in the Outliner)', () => { CE.ref.show = !CE.ref.show; ceRefApply(); ceSaveRef(); }, 'ceRefB');
  const refOp = el('input', {type: 'range', min: 0, max: 1, step: 0.01, title: 'Reference opacity', style: 'width:80px', oninput: e => { CE.ref.op = +e.target.value; ceRefApply(); ceSaveRef(); }});
  const badge = el('span', {id: 'ceBadge'}, 'game scene');
  const msgEl = el('div', {id: 'ceMsg'});      // edit reports (split, delete, undo), bottom-left of the view
  const MOVS = ['MOV_0', 'MOV_1', 'MOV_2', 'MOV_3', 'MOV_4', 'MOV_5', 'MOV_6', 'MOV_7', 'MOV_8', 'MOV_9', 'CAPCOM30'];
  const newSel = el('select', {title: 'New remake: an empty document in the room of the scene that plays the movie, the movie as the reference video'},
    [el('option', {value: ''}, 'New remake…'), ...MOVS.map(m => el('option', {value: m}, m))]);
  newSel.onchange = () => { const m = newSel.value; newSel.value = ''; if (m) ceNewRemake(m); };
  const pilotBtn = B('Pilot', 'Move the scene camera with the mouse in the camera view (orbit / pan / wheel, WASD), then key it with I', () => cePilot(!CE.pilot), 'cePilot');
  top.append(el('b', {style: 'color:#fff;margin-right:4px'}, 'Cutscene editor'), sceneSel, el('label', {style: 'font-size:11px;color:#8a93a3'}, [allChk, ' all']), el('span', {class: 'sep'}),
    B('⏮', 'Start (Shift+Left)', () => ceSeek(0)), B('◂', 'Previous frame (Left)', () => ceSeek(CE.f - 1)), playBtn, B('▸', 'Next frame (Right)', () => ceSeek(CE.f + 1)),
    B('⏭', 'End (Shift+Right)', () => ceSeek(CE.L - 1)), tcEl, el('span', {class: 'sep'}), camBtn, freeBtn, el('span', {class: 'sep'}), gameBtn, el('span', {class: 'sep'}),
    B('✂ Split', 'Split the selected elements at the playhead (K). Shift+K: everything under the playhead', e => ceSplit(e.shiftKey)), B('Delete', 'Delete the selected elements (X / Delete). A deleted shot merges into its neighbour', () => ceDelete()),
    B('↶', 'Undo (Ctrl+Z)', () => ceUndo()), B('↷', 'Redo (Ctrl+Shift+Z)', () => ceRedo()), B('Revert', 'Back to the game\'s scene (undoable)', () => ceRevert()), el('span', {class: 'sep'}),
    newSel, pilotBtn, B('◆ Key camera', 'Camera key at the playhead from the view (I): a move from the previous key that arrives here. Shift+I or Shift+click: a cut', e => ceKeyCam(e.shiftKey)),
    B('+ Actor', 'Add an actor (any model) at the point the view looks at, from the playhead', () => { CE.sel = {type: 'actors'}; ceOutliner(); ceProps(); ceDraw(); }),
    B('💾 Save', 'Save the document (cutscenes/remake/<id>.cut.json) (Ctrl+S)', () => ceSave()), el('span', {class: 'sep'}),
    refBtn, refOp, badge, B('✕', 'Leave the editor', () => ceToggle(false)));
  allChk.onchange = () => { CE.all = allChk.checked; ceFillScenes(); };
  sceneSel.onchange = () => {
    const v = sceneSel.value;
    if (CE.dirty && CE.doc && (CE.doc.remake || !CE.exact) && !confirm('The open document has changes that are not saved (Ctrl+S saves). Open the other scene anyway?')) { ceFillScenes(); return; }
    if (v.startsWith('r:')) { ceOpenRemake(v.slice(2)); return; }
    const it = CE.idx[+v]; if (it) ceOpen(it);
  };

  // left: Shots | Library
  const tabs = el('div', {class: 'tabs'}), shotsBox = el('div', {class: 'scroll', id: 'ceShots'}), libBox = el('div', {class: 'scroll ceLib', style: 'display:none'});
  const tShots = el('div', {class: 'on'}, 'Shots'), tLib = el('div', {}, 'Shot library'), tSubs = el('div', {}, 'Subtitles');
  const subsBox = el('div', {class: 'scroll ceSubs', style: 'display:none'});
  const leftTab = w => {
    [[tShots, shotsBox], [tLib, libBox], [tSubs, subsBox]].forEach(([t, b]) => { t.className = t === w ? 'on' : ''; b.style.display = t === w ? '' : 'none'; });
    if (w === tSubs) { CE.subsKey = null; ceSubsGrid(); }
  };
  tShots.onclick = () => leftTab(tShots); tLib.onclick = () => leftTab(tLib); tSubs.onclick = () => leftTab(tSubs);
  tabs.append(tShots, tSubs, tLib); left.append(tabs, shotsBox, subsBox, libBox);
  const MOVES = {'Pan / tilt': ['Static', 'Pan left', 'Pan right', 'Whip pan left', 'Whip pan right', 'Tilt up', 'Tilt down'],
    'Zoom / lens': ['Slow zoom in', 'Slow zoom out', 'Fast zoom in', 'Fast zoom out', 'Crash zoom in', 'Crash zoom out'],
    'Dolly / track': ['Dolly in', 'Dolly out', 'Tracking', 'Follow / over-shoulder', 'Reverse tracking', 'Side tracking', 'Low tracking', 'Vehicle', 'Chase'],
    'Physical': ['Truck left', 'Truck right', 'Pedestal up', 'Pedestal down', 'Slider left', 'Slider right', 'Push past', 'Arc left', 'Arc right', 'Orbit CW', 'Orbit CCW'],
    'Human camera': ['Handheld', 'Body-mounted'], 'Drone / crane': ['Crane up', 'Crane down', 'Drone push', 'Drone pull', 'Helicopter'],
    'Specials': ['First-person', 'Pass-through', 'Time-lapse', 'Tilt-shift', 'Infinite zoom', 'Earth zoom']};
  libBox.append(el('div', {class: 'note', style: 'color:#8a93a3;font-size:11px'}, 'Film moves (46) and the game\'s own shots arrive in phase 5 (drag a card onto the timeline). The list:'));
  for (const g in MOVES) libBox.append(el('h4', {}, `${g} (${MOVES[g].length})`), el('div', {}, MOVES[g].map(m => el('span', {class: 'mv'}, m))));

  // right: Outliner over Properties
  const outBox = el('div', {id: 'ceOut'}), propBox = el('div', {id: 'ceProps'});
  right.append(el('div', {class: 'hd'}, 'Outliner'), outBox, el('div', {class: 'hd'}, 'Properties'), propBox);

  // bottom: timeline
  const tl = el('canvas', {id: 'ceTl'});
  bottom.append(tl);

  // viewport overlays: reference video, FMV cue, caption, frame
  const refVid = el('video', {id: 'ceRef', muted: '', playsinline: '', preload: 'auto'}); refVid.muted = true;
  const fmvVid = el('video', {id: 'ceFmv', playsinline: '', preload: 'auto', style: 'background:#000;object-fit:contain;display:none'});
  const capEl = el('div', {id: 'ceCap'}), infoEl = el('div', {id: 'ceInfo'}), fmvTag = el('div', {id: 'ceFmvTag'});
  const capCv = el('canvas', {id: 'ceCapCv', width: 320, height: 240});   // the subtitle in the game's EU font (gvmmsg.js)
  view.append(fmvVid, refVid, el('div', {id: 'ceFrame'}), capCv, capEl, infoEl, fmvTag, msgEl);

  // ---------------------------------------------------------------- layout
  function ceArea() {
    const l = CE.lay;
    return {x: l.l, y: TOP, w: Math.max(80, innerWidth - l.l - l.r), h: Math.max(60, innerHeight - TOP - l.b)};
  }
  function ceRect() {
    const a = ceArea();
    if (CE.view !== 'camera') return a;
    const w = Math.min(a.w, Math.floor(a.h * 4 / 3)), h = Math.floor(w * 3 / 4);
    return {x: a.x + Math.floor((a.w - w) / 2), y: a.y + Math.floor((a.h - h) / 2), w, h};
  }
  window.viewRect = () => CE.on ? ceRect() : null;
  function ceLayout() {
    const s = document.body.style, l = CE.lay;
    l.l = Math.max(150, Math.min(l.l, innerWidth * 0.4)); l.r = Math.max(180, Math.min(l.r, innerWidth * 0.4)); l.b = Math.max(120, Math.min(l.b, innerHeight * 0.6));
    s.setProperty('--cel', l.l + 'px'); s.setProperty('--cer', l.r + 'px'); s.setProperty('--ceb', l.b + 'px');
    const r = ceRect();
    s.setProperty('--vx', r.x + 'px'); s.setProperty('--vy', r.y + 'px'); s.setProperty('--vw', r.w + 'px'); s.setProperty('--vh', r.h + 'px');
    capEl.style.fontSize = Math.max(9, Math.round(r.h * 13 / 240)) + 'px';
    resize();
    ceTlSize();
  }
  addEventListener('resize', () => { if (CE.on) ceLayout(); });
  for (const [id, k, sgn] of [['ceSL', 'l', 1], ['ceSR', 'r', -1], ['ceSB', 'b', -1]]) {
    $(id).onpointerdown = e => {
      e.preventDefault(); const x0 = e.clientX, y0 = e.clientY, v0 = CE.lay[k];
      const mv = ev => { CE.lay[k] = v0 + sgn * (k === 'b' ? ev.clientY - y0 : ev.clientX - x0); ceLayout(); };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); try { localStorage.setItem('ceLay', JSON.stringify(CE.lay)); } catch (er) {} };
      addEventListener('pointermove', mv); addEventListener('pointerup', up);
    };
  }

  // ---------------------------------------------------------------- open / close
  async function ceIndex() {
    if (CE.idx) return CE.idx;
    CE.idx = await fetch('cutscenes/INDEX.json', {cache: 'no-store'}).then(r => r.json());
    try { CE.fmvShots = await fetch('cutscenes/FMV_SHOTS.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : null); } catch (e) {}
    await ceRemakeList();
    return CE.idx;
  }
  async function ceRemakeList() {
    try { CE.remakes = await fetch('cutscenes/remake/INDEX.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : []); } catch (e) { CE.remakes = []; }
  }
  function ceFillScenes() {
    sceneSel.innerHTML = '';
    if (CE.remakes.length || (CE.doc && CE.doc.remake)) {
      const og = el('optgroup', {label: 'Remakes (saved)'});
      for (const r of CE.remakes) og.append(el('option', {value: 'r:' + r.id}, `${r.title || r.id} · ${r.stage}/${r.room} · ${r.length} f`));
      if (CE.doc && CE.doc.remake && !CE.remakes.some(r => r.id === CE.doc.id)) og.append(el('option', {value: 'r:' + CE.doc.id}, `${CE.doc.title} · not saved`));
      sceneSel.append(og);
    }
    let g = null, st = null;
    CE.idx.forEach((s, i) => {
      if (!CE.all && s.frames < 30 && s !== CE.item) return;
      if (s.stage !== st) { st = s.stage; g = el('optgroup', {label: `Stage ${s.stage}`}); sceneSel.append(g); }
      const t = `${s.stage}/${s.room} e${s.entry} · ${s.frames} f · ${s.shots} shot${s.shots > 1 ? 's' : ''}${s.voice ? ' · voice' : ''}${s.fmv ? ' · FMV' : ''}${s.cut ? ' · cut room' : ''}${s.line ? ' · “' + s.line + '”' : ''}`;
      g.append(el('option', {value: i}, t));
    });
    if (CE.doc && CE.doc.remake) sceneSel.value = 'r:' + CE.doc.id;
    else if (CE.item) sceneSel.value = CE.idx.indexOf(CE.item);
  }
  async function ceToggle(on) {
    if (on === CE.on) return;
    if (on) {
      if (typeof GVM !== 'undefined' && GVM.on) { alert('Leave game mode (G) before opening the cutscene editor.'); return; }
      if (evSeq) evSeq.abort = true;
      CE.on = true; document.body.classList.add('cutedit'); $('rbCut') && $('rbCut').classList.add('on');
      GCLK.hold = true;
      // the level markers and the floor grid are the viewer's, not the scene's: hidden while editing, given back after
      CE.saved = {anno: typeof evAnnoState === 'function' ? evAnnoState() : true, grid: grid.visible};
      if (typeof evAnnoShow === 'function') evAnnoShow(false); grid.visible = false;
      CE.model = cur && cur.d ? cur.d.id : null;
      ceLayout();
      await ceIndex(); ceFillScenes();
      const here = CE.idx.filter(s => s.model === CE.model).sort((a, b) => b.frames - a.frames)[0];
      const want = CE.item || (here && here.frames >= 30 ? here : CE.idx.find(s => s.model === 'ROOM_7_000' && s.entry === 3));
      // a remake (or an edit) open when the editor was closed comes back as it was, undo history included
      const keep = CE.doc && (CE.doc.remake || !CE.exact) && CE.item ? {doc: CE.doc, dirty: CE.dirty, undo: CE.undo, redo: CE.redo, f: CE.f} : null;
      await ceOpen(want);
      if (keep && CE.item === want) {
        CE.doc = keep.doc; CE.undo = keep.undo; CE.redo = keep.redo; CE.f = keep.f;
        await ceCastSync(); ceRebuild(); CE.dirty = keep.dirty; ceBadge(); ceFitTimeline(); ceDraw(); ceFillScenes();
      }
    } else {
      cePause();
      if (CE.game && evSeq) evSeq.abort = true;
      if (typeof faceReset === 'function') faceReset(CE.snap.map(s => s.a));
      ceRestoreActors(); ceCastClear(); CE.snap = []; cePilot(false);
      ceOverlaysOff();
      CE.on = false; document.body.classList.remove('cutedit'); $('rbCut') && $('rbCut').classList.remove('on');
      ceFreeObjs(false);
      camera.fov = 40; camera.up.set(0, 1, 0); camera.updateProjectionMatrix(); controls.enabled = true;
      resize();
      GCLK.hold = false;
      if (CE.saved) { if (typeof evAnnoShow === 'function') evAnnoShow(CE.saved.anno); grid.visible = CE.saved.grid; if (typeof ribbonSync === 'function') ribbonSync(); }
      // the puppet and "play as game" moved actors, AI ports and room objects: give the room back as it loads
      if (CE.touched && cur && cur.d) { const id = cur.d.id; CE.touched = false; $('model').value = 'cat:' + id; await loadCat(id); }
    }
  }
  window.ceToggle = ceToggle;
  async function ceOpen(it) {
    if (!it) return;
    cePause();
    ceRestoreActors(); ceCastClear(); CE.snap = [];
    CE.item = it; ceFillScenes();
    badge.textContent = 'loading…';
    if (!cur || !cur.d || cur.d.id !== it.model || !evData) {
      $('model').value = 'cat:' + it.model;
      GCLK.hold = false; await loadCat(it.model); GCLK.hold = true;
      if (typeof evAnnoShow === 'function') evAnnoShow(false); grid.visible = false;
    }
    const rm = evData && evData.rooms.find(r => r.stage === it.stage && r.room === it.room);
    const c = rm && (rm.cutscenes || []).find(x => x.entry === it.entry && x.pc === it.pc);
    if (!c) { badge.textContent = 'scene not found'; return; }
    if (rm._spawned) await rm._spawned.catch(() => {});   // every spawn loaded before ceSnapshot (events.js)
    await evSetGroup(rm, c.group || 0);
    CE.rm = rm; CE.scene = c;
    CE.doc = cutFromScene(c, {file: it.model + '.events.json', stage: rm.stage, room: rm.room, rm});
    CE.bake = cutToScene(JSON.parse(JSON.stringify(CE.doc)));
    CE.exact = Object.keys(c).every(k => JSON.stringify(c[k]) === JSON.stringify(CE.bake[k]));
    CE.L = CE.bake.frames.length; CE.hz = typeof gclkHz === 'function' ? gclkHz() : 30;
    badge.textContent = CE.exact ? 'game scene · document = bake' : 'game scene · DOCUMENT DIFFERS';
    badge.style.background = CE.exact ? '' : '#4a1f1f'; badge.style.color = ''; badge.style.borderColor = '';
    CE.dirty = false; ceFillScenes();
    CE.sel = {type: 'scene'}; CE.sels = []; CE.undo = []; CE.redo = []; msgEl.textContent = ''; CE.f = 0; CE.vscroll = 0;
    ceSnapshot();
    ceTracks();
    ceFitTimeline();
    ceOutliner(); ceShots();
    ceFreeObjs(CE.view === 'free');
    if (c.fx && c.fx.length && typeof fxLoad === 'function') await fxLoad();
    CE.aexAt = -1;
    ceSeek(0);
    ceThumbs();
  }

  // ---------------------------------------------------------------- actors: snapshot, puppet
  function ceActs() { const rm = CE.rm; return evActors.filter(a => a.rm === rm && a.gi === (rm._gi || 0) && !a.meta.id.startsWith('ITEM')); }
  function ceSnapshot() {
    CE.snap = ceActs().map(a => ({a, x: a.o.position.x, y: a.o.position.y, z: a.o.position.z, yaw: a.o.rotation.y, vis: a.o.visible, sc: a.o.scale.x, rx: a.o.rotation.x, rz: a.o.rotation.z, pa: a.poseAdd || null,
      clip: a.clip, W: a.W, f: a.f | 0, once: a.onceClip, awake: a.awake, tr: a.mesh.material.transparent, op: a.mesh.material.opacity}));
  }
  function ceRestore(s) {
    const a = s.a;
    a.o.position.set(s.x, s.y, s.z); a.o.rotation.y = s.yaw; a.o.visible = s.vis; a.o.scale.setScalar(s.sc); a.o.rotation.x = s.rx; a.o.rotation.z = s.rz; a.poseAdd = s.pa;
    a.clip = s.clip; a.W = s.W; a.f = s.f; a.onceClip = s.once; a.awake = s.awake;
    a.mesh.material.transparent = s.tr; a.mesh.material.opacity = s.op;
    a.blend = null; a.xb = null; a.zdr = null; a.fr = 0; a.fto = -1; a.pfade = null;
  }
  function ceRestoreActors() { for (const s of CE.snap) ceRestore(s); if (CE.snap.length) for (const s of CE.snap) if (s.a.clip && s.a.W) actorPose(s.a); }
  // cast actors (doc.cast): spawned into the open room's group like a spawn record (events.js evActor), hidden until
  // their first key, removed again when the document changes. Behaviour 0x2000 | type: no AI port or stage hook takes
  // them (those test behaviour < 0x32 or exact record numbers), and 0x1000 (items) stays clear.
  function ceCastClear() {
    for (let i = evActors.length - 1; i >= 0; i--) {
      const a = evActors[i];
      if (!a.ceCast) continue;
      evActors.splice(i, 1);
      for (const o of [a.o, a.lb, ...(a.ceExtra || [])]) if (o && o.parent) o.parent.remove(o);
    }
    CE.castAt = '[]';
  }
  const castKey = d => JSON.stringify((d && d.cast || []).map(c => [c.spawn, c.model, c.hide || []]));
  async function ceCastSync() {
    const rm = CE.rm, d = CE.doc, gi = rm ? rm._gi || 0 : 0;
    if (!rm || castKey(d) === CE.castAt) return;
    for (const s of CE.snap) ceRestore(s);
    ceCastClear();
    for (const c of d.cast || []) {
      const A = d.actors.find(x => x.spawn === c.spawn), k = A && A.keys[0];
      const p = k ? k.pos : [0, 0, 0], ann = typeof evAnno !== 'undefined' && evAnno ? evAnno : null, n0 = ann ? ann.children.length : 0;
      await evActor({behaviour: 0x2000 | (c.behaviour & 0xFFF), id: c.spawn, x: p[0], y: p[1], z: p[2], yaw: k ? k.yaw : 0, f12: 0, f14: k ? k.clip : 0, f16: 0,
        model: c.model, hidden: true}, rm, gi);
      const a = evActors.find(x => x.id === c.spawn && x.rm === rm && !x.ceCast && x.e && x.e.model === c.model);
      if (a) { a.ceCast = true; a.ceExtra = ann ? ann.children.slice(n0) : []; }   // its spawn arrow and label (evAdd)
      // cast.hide: the model's coordinates not drawn (actorPose's part mask), e.g. MOV_9's bar alone = EV_029 without
      // everything but coordinate 13, Lott without it = [13]
      if (a && c.hide && c.hide.length) a.gvmHide = new Set(c.hide);
    }
    CE.castAt = castKey(d);
    ceSnapshot();
  }
  // clip frame n ticks after a clip started at frame 0, by evAnimStep's own rules (no placeholder idle fade)
  function ceClipFrame(a, n) {
    const w = clipWrap(a), once = !!a.onceClip && a.onceClip === a.clip;
    if (n < w.end) return n;
    if (once) return w.end - 1;
    if (w.kind === 'cycle' && w.end > w.at) return w.at + (n - w.end) % (w.end - w.at);
    const lf = (a.recPort || a.ai) ? clipLoopFrom(a.clip) : -1;
    if (lf >= 0 && lf < w.end) return lf + (n - w.end) % (w.end - lf);
    return w.at;
  }
  function cePuppet(f) {
    const rm = CE.rm, b = CE.bake;
    for (const s of CE.snap) ceRestore(s);
    const start = new Map(), woke = new Map(), cfo = new Map();   // cfo: a remake key's clip frame (row element 13, key.cframe)
    for (const r of b.wakes) {
      if (r[0] > f) break;
      for (const s of CE.snap) if (s.a.id === r[1] && s.a.e) {
        const a = s.a; a.awake = r[2] !== 0; if (a.awake) a.o.visible = true;
        a.mesh.material.transparent = !a.awake; a.mesh.material.opacity = a.awake ? 1 : 0.45;
        if (a.awake) woke.set(a, r[0]);
      }
    }
    const off = new Set();
    for (const r of b.actors) {
      if (r[0] > f) break;
      const m = CE.snap.filter(s => s.a.id === r[1]).map(s => [s.a, s.a.clip]);
      actorSet(r, rm);
      for (const [a, c0] of m) if (typeof r[13] === 'number') { start.set(a, r[0]); cfo.set(a, r[13]); } else if (a.clip !== c0) { start.set(a, r[0]); cfo.delete(a); }
      if (r[7]) off.delete(r[1]); else off.add(r[1]);
    }
    for (const id of CE.doc.hide || []) for (const s of CE.snap) if (s.a.id === id) s.a.o.visible = false;   // kept out of this remake
    // a game scene's hidden actor (show 0) stays on screen as a 45% ghost in the free view so it can be found and edited
    // (actorSet); the camera view and the shot thumbnails are the picture, so there show 0 means off screen, as the game's
    // draw gate (+0x29, 0x8006D874) has it - user 2026-10-13 "why is zombie already there?" (7/0 e3's 105 asleep f76..815).
    // A remake is the picture that replaces a movie, so there it is off in every view (MOV_9's Hunter leaving the frame top, f348)
    if (CE.doc.remake || CE.view === 'camera' || CE.thumbing) for (const id of off) for (const s of CE.snap) if (s.a.id === id) s.a.o.visible = false;
    // NOT THE GAME: animated faces at f (faces.js; the doc's Face track overrides the lines' expressions)
    if (typeof faceCutFrame === 'function') faceCutFrame(b, rm, f, CE.snap.map(s => s.a), false);
    for (const s of CE.snap) {
      const a = s.a;
      if (!a.clip || !a.W) continue;
      const k = start.get(a);
      let n;
      if (k !== undefined) n = Math.max(0, f - k) + (cfo.get(a) || 0);
      else if (evDormant(a)) n = s.f;
      else n = s.f + f - (woke.has(a) ? woke.get(a) : 0);
      a.f = ceClipFrame(a, Math.max(0, n));
      actorPose(a);
    }
  }

  // ---------------------------------------------------------------- camera
  const fovOf = h => 2 * Math.atan(120 / h) * 180 / Math.PI;
  // the scene camera at frame f, world space: {e, r, u, fov, mode}
  function ceCamAt(f) {
    const row = CE.bake.frames[Math.max(0, Math.min(CE.L - 1, f))], w = root.matrixWorld, off = [0, 0, 0];
    let h = 270, e, r, u, mode;
    if (row[13]) { [e, r, u] = fixPose(row[13], off); mode = 'fixed view (0x27)'; }
    else if (row[9] === 2) {
      const mc = mode2Cam(row);
      if (mc) { if (mc.h) h = mc.h; [e, r, u] = hmdCamPose(mc.M); mode = `HMD camera, object ${row[10]}`; }
      else { [e, r, u] = camPose(mode2(row), off); mode = `object ${row[10]} head turn`; }
    } else { [e, r, u] = camPose(row, off); mode = row[9] === 1 ? 'script camera' : 'player view'; }
    return {e: e.applyMatrix4(w), r: r.applyMatrix4(w), u: u.transformDirection(w), fov: fovOf(h), h, mode};
  }
  function ceCamApply(p, cam = camera) {
    cam.position.copy(p.e); cam.up.copy(p.u); cam.fov = p.fov; cam.updateProjectionMatrix();
    // Pilot: the scene camera is handed to the mouse. Script cameras have no roll, so world up frames them the same and
    // keeps OrbitControls (built for world up) steady.
    if (cam === camera && CE.pilot) cam.up.set(0, 1, 0);
    if (cam === camera) { controls.enabled = CE.pilot; viewCentre = null; controls.target.copy(p.r); controls.update(); }
    cam.lookAt(p.r); cam.updateMatrixWorld();
  }
  function ceSetView(v) {
    if (CE.view === v) return;
    if (v !== 'camera' && CE.pilot) cePilot(false);
    if (v === 'free' && CE.view === 'camera') {      // start the free view a step behind the scene camera
      const p = ceCamAt(CE.f), d = p.r.clone().sub(p.e).normalize();
      camera.up.set(0, 1, 0); camera.fov = 40; camera.updateProjectionMatrix();
      camera.position.copy(p.e.clone().sub(d.multiplyScalar(2500)).add(new THREE.Vector3(0, 1200, 0))); controls.target.copy(p.e); controls.enabled = true; controls.update();
    }
    CE.view = v;
    camBtn.classList.toggle('on', v === 'camera'); freeBtn.classList.toggle('on', v === 'free');
    ceFreeObjs(v === 'free');
    ceLayout();
    ceSeek(CE.f);
  }
  // free view: the scene camera's frustum and its path, coloured by shot
  function ceFreeObjs(on) {
    if (CE.helper) { scene.remove(CE.helper); CE.helper.geometry.dispose(); CE.helper = null; }
    if (CE.path) { scene.remove(CE.path); CE.path.geometry.dispose(); CE.path = null; }
    if (!on || !CE.bake) return;
    CE.hcam = new THREE.PerspectiveCamera(50, 4 / 3, 60, 1800);
    CE.helper = new THREE.CameraHelper(CE.hcam); scene.add(CE.helper);
    const pts = [], col = [], pal = [[0.3, 0.8, 1], [1, 0.6, 0.2], [0.6, 1, 0.4], [1, 0.4, 0.7], [0.9, 0.9, 0.3]];
    const shots = CE.doc.shots;
    for (let f = 0; f < CE.L; f++) {
      const p = ceCamAt(f), si = shots.findIndex(s => f >= s.start && f < s.end);
      pts.push(p.e.x, p.e.y, p.e.z); col.push(...pal[Math.max(0, si) % pal.length]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    CE.path = new THREE.Points(g, new THREE.PointsMaterial({size: 4, sizeAttenuation: false, vertexColors: true, depthTest: false}));
    CE.path.renderOrder = 999; scene.add(CE.path);
  }

  // ---------------------------------------------------------------- seek
  function ceSeek(f, quiet) {
    if (!CE.bake) return;
    f = Math.max(0, Math.min(CE.L - 1, Math.round(f)));
    if (!quiet && CE.playing && f !== CE.f && !CE._tick) cePause();
    if (!quiet) CE.f = f;
    const row = CE.bake.frames[f], p = ceCamAt(f);
    if (CE.view === 'camera') {
      // Pilot keeps the hand-moved view while the playhead stays on its frame (edits, thumbnails, Properties redraws)
      if (CE.pilot && f === CE.pilotF) { camera.lookAt(controls.target); camera.updateMatrixWorld(); }
      else ceCamApply(p);
      if (CE.pilot && !quiet) CE.pilotF = f;
    } else if (CE.hcam) { ceCamApply(p, CE.hcam); CE.helper.update(); }
    cePuppet(f);
    if (quiet) return p;
    $('fade').style.transition = 'none'; $('fade').style.opacity = row[8] / 255;
    lboxSet(row[12] || 0);
    ceCaption(f); ceScreen(f); ceFx(f); ceFmv(f); ceRefSync(f);
    infoEl.textContent = `${p.mode}${p.h !== 270 ? ` · h ${p.h} (${p.fov.toFixed(1)}°)` : ''}`;
    tcEl.textContent = `${String(f).padStart(4)} / ${CE.L - 1}  ${tc(f)}`;
    const si = CE.doc.shots.findIndex(s => f >= s.start && f < s.end);
    shotsBox.querySelectorAll('.ceShot').forEach((d, i) => d.classList.toggle('on', i === si));
    ceSubsMark(f);
    ceDraw();
    if (CE.sel.type !== 'scene') ceProps();
  }
  window.ceSeek = ceSeek;
  // The subtitle as game mode draws it (gvmmsg.js msgSub): the EU font and the EU opcode's layout, centred on the longer
  // line, y 63 when a second line follows, else 77. The op's own x / y are the JP vertical layout's anchor (x 130 = the
  // right edge of a column of glyphs); the EU game ignores them, and so does this (user 2026-10-13: "where's real font
  // and placement?" about the monospace text drawn at x / y before). Pages are the EU text's (a break at every second
  // line), turned evenly over the caption's length (capPage). A caption's `at` [dx, dy] (320x240 pixels) moves it.
  // Drawn by gvmmsg.js msgCapDraw from the caption's row (cutdoc.js capRow), the same drawer "Play as game" uses.
  // CE.capShown / CE.capBox: the caption on screen and its glyph box in 320x240 pixels (dragged in the view below).
  function ceCapAt(f) {     // the caption showing on frame f: the last one started (a new op replaces the running one)
    let c = null;
    for (const it of CE.doc.subtitles) if (it.kind === 'cap' && it.f <= f && (!c || it.f >= c.f)) c = it;
    return c && f < c.f1 ? c : null;
  }
  function ceCaption(f) {
    const c = ceCapAt(f), g = capCv.getContext('2d');
    g.clearRect(0, 0, 320, 240); capEl.style.display = 'none'; CE.capShown = null; CE.capBox = null;
    if (!c) { capCv.style.display = 'none'; return; }
    if (typeof msgLoad === 'function') msgLoad();
    if (typeof MSG === 'undefined' || !MSG.font || !MSG.data) { capCv.style.display = 'none'; setTimeout(() => { if (CE.on && CE.f === f) ceCaption(f); }, 150); return; }
    const pv = CE.capPrev && CE.capPrev.it === c ? CE.capPrev.txt : null;   // the text being typed in Properties
    const row = capRow(pv !== null ? Object.assign({}, c, {txt: pv}) : c), [dx, dy] = c.at || [0, 0], b = msgCapDraw(g, CE.rm.stage, CE.rm.room, row, f);
    if (!b) {                // no EU message: the room text, plain
      const t = pv !== null ? pv : c.text != null ? c.text : (CE.rm.texts || [])[c.msg], ln = (t != null ? t : `[caption ${c.msg}]`).split('\n'), pg = [];
      for (let k = 0; k < ln.length; k += 2) pg.push(ln.slice(k, k + 2).join('\n'));
      capEl.textContent = pg[capPage(row, f, pg.length)];
      capEl.style.left = (50 + dx / 3.2) + '%'; capEl.style.top = (50 + (77 + dy) / 2.4) + '%'; capEl.style.display = 'block'; capCv.style.display = 'none';
      return;
    }
    CE.capShown = c; CE.capBox = b;
    if (isSel(c)) {          // the selected caption: a dashed box, the handle for dragging it in the view
      g.strokeStyle = 'rgba(190,150,255,0.9)'; g.setLineDash([2, 2]); g.strokeRect(b.x0 - 2.5, b.y0 - 2.5, b.x1 - b.x0 + 5, b.y1 - b.y0 + 5); g.setLineDash([]);
    }
    capCv.style.display = 'block';
  }
  async function ceScreen(f) {
    const scr = CE.bake.snd.filter(x => x[1] === 'aex' || x[1] === 'box' || x[1] === 'spr');
    if (!scr.length) { scrFrame(null, null); return; }
    const aex = scr.filter(x => x[1] === 'aex' && x[0] <= f);
    if (aex.length - 1 !== CE.aexAt) {                // VRAM as the stills left it at f: replayed from a clear one
      CE.aexAt = aex.length - 1; SCR.vram.fill(0); SCR.gen++;
      for (const x of aex) await scrAex(x[2]);
      if (CE.f !== f) return;
    }
    let spr = null, box = null;
    for (const x of scr) {
      if (x[0] > f) break;
      if (x[1] === 'spr') spr = f < x[0] + Math.max(1, x[11]) ? [x, x[0]] : null;
      if (x[1] === 'box') box = f < x[0] + Math.max(1, x[5]) ? [x, x[0], Math.min(255, Math.max(0, x[3] + (f - x[0] + 1) * x[4]))] : null;
    }
    scrFrame(spr, box, f);
    if (SCR.cv) { SCR.cv.id = 'scrCv'; SCR.box.id = 'scrBox'; }
  }
  // particles: re-simulated from frame 0 with a fixed seed (fxSpawn rolls Math.random for the sprite scale)
  function ceFx(f) {
    const fx = CE.bake.fx;
    if (!fx.length || !fxDef) return;
    for (const p of fxParts) evGroup.remove(p.m);
    fxParts = [];
    let seed = 12345;
    const rnd = Math.random; Math.random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
    try { let i = 0; for (let k = 0; k <= f; k++) { while (i < fx.length && fx[i][0] <= k) fxSpawn(fx[i++]); fxStep(); } }
    finally { Math.random = rnd; }
    fxDraw();
  }
  // op 0x24: the movie plays full screen for its frames (fmv/MOV_n.mp4, 15 fps STR, counted at 30)
  function ceFmv(f) {
    const x = CE.bake.snd.find(r => r[1] === 'fmv' && f >= r[0] && f < r[0] + r[3]);
    if (!x) { fmvVid.style.display = 'none'; fmvTag.style.display = 'none'; if (!fmvVid.paused) fmvVid.pause(); return; }
    const src = `fmv/MOV_${x[2]}.mp4`;
    if (!fmvVid.src.endsWith(src)) fmvVid.src = src;
    fmvVid.style.display = ''; fmvTag.style.display = 'block'; fmvTag.textContent = `FMV ${x[2]} (op 0x24)`;
    // +1 ms: a seek exactly on a frame boundary (even f) shows the frame before it in Chrome (the float time is a hair
    // under the frame's pts), so the movie ran one frame late on every even frame while paused
    const t = (f - x[0]) / 30 + 1e-3;
    if (!CE.playing) { fmvVid.pause(); if (Math.abs(fmvVid.currentTime - t) > 0.02) fmvVid.currentTime = t; }
    else { if (fmvVid.paused) { fmvVid.currentTime = t; fmvVid.play().catch(() => {}); } }
  }
  function ceOverlaysOff() {
    capEl.style.display = 'none'; capCv.style.display = 'none'; fmvVid.pause(); fmvVid.style.display = 'none'; fmvTag.style.display = 'none';
    $('fade').style.opacity = 0; lboxSet(0); scrFrame(null, null);
    if (typeof fxParts !== 'undefined' && evGroup) { for (const p of fxParts) evGroup.remove(p.m); fxParts = []; }
    refVid.pause();
  }

  // ---------------------------------------------------------------- reference video
  function ceSaveRef() { try { const r = Object.assign({}, CE.ref); delete r.src; localStorage.setItem('ceRef', JSON.stringify(r)); } catch (e) {} }
  function ceRefApply() {
    const r = CE.ref;
    refVid.style.opacity = r.op; refVid.style.mixBlendMode = r.blend; refVid.style.objectFit = r.fit === 'stretch' ? 'fill' : r.fit;
    refVid.style.display = r.src && r.show ? '' : 'none';
    refBtn.classList.toggle('on', !!(r.src && r.show)); refOp.value = r.op;
    if (r.src && refVid.getAttribute('src') !== r.src) refVid.src = r.src;
    ceRefSync(CE.f);
  }
  function ceRefFps() { return CE.ref.fps > 0 ? CE.ref.fps : CE.hz; }
  function ceRefSync(f) {
    const r = CE.ref;
    if (!r.src || !r.show) return;
    const t = (f - r.off) / ceRefFps() + 1e-3;   // +1 ms: see ceFmv (an exact frame-boundary seek shows the frame before)
    refVid.style.visibility = t < 0 || (refVid.duration && t > refVid.duration) ? 'hidden' : '';
    if (CE.playing && t >= 0) { if (refVid.paused) { refVid.currentTime = t; refVid.play().catch(() => {}); } else if (Math.abs(refVid.currentTime - t) > 0.15) refVid.currentTime = t; }
    else { if (!refVid.paused) refVid.pause(); if (t >= 0 && Math.abs(refVid.currentTime - t) > 0.01) refVid.currentTime = t; }
  }
  function ceRefLoad(src, name) { CE.ref.src = src; CE.ref.name = name; CE.ref.show = true; ceRefApply(); ceSaveRef(); ceTracks(); ceDraw(); if (CE.sel.type === 'ref') ceProps(); }
  // a video dropped anywhere on the viewport
  addEventListener('dragover', e => { if (CE.on) e.preventDefault(); });
  addEventListener('drop', e => {
    if (!CE.on) return;
    const f = [...(e.dataTransfer.files || [])].find(x => /^video\//.test(x.type) || /\.(mp4|webm|mkv|mov|avi)$/i.test(x.name));
    if (!f) return;
    e.preventDefault(); ceRefLoad(URL.createObjectURL(f), f.name); CE.sel = {type: 'ref'}; ceOutliner(); ceProps();
  });

  // ---------------------------------------------------------------- tracks + timeline
  const KCOL = {set: '#ff6b6b', mv: '#4ecdc4', la0: '#a29bfe', la: '#a29bfe', rot: '#ffd166', mv2: '#06d6a0', at: '#f78fb3'};
  const MODECOL = ['#6b7380', '#2a9d8f', '#8e44ad'];
  function ceTracks() {
    const d = CE.doc, T = [];
    T.push({name: 'Shots', kind: 'shots', sel: {type: 'scene'}});
    T.push({name: 'Camera', kind: 'cam', sel: {type: 'camera'}});
    T.push({name: '  fade (op 09)', kind: 'curve', field: 'fade', sel: {type: 'camera'}});
    T.push({name: '  letterbox', kind: 'curve', field: 'lbox', sel: {type: 'camera'}});
    for (const a of d.actors) T.push({name: `${a.id} ${a.model || '?'}`, kind: 'actor', actor: a, sel: {type: 'actor', id: a.id}});
    // NOT THE GAME: animated faces (faces.js). The lines' own expressions (faces/lines.json) as faint bars, the doc's
    // overrides (doc.faces [{f, f1, emo, k, who}], who left out = Ark) as solid ones on top. One track per rigged face in
    // the cast (faces/rigs.json models), Ark's whenever the scene has voice
    if (typeof FACE !== 'undefined' && FACE.rigs) {
      const ws = [];
      for (const k in FACE.rigs) { const r = FACE.rigs[k]; if (r && r.models && d.actors.some(a => r.models.includes(a.model))) ws.push(k); }
      if (!ws.includes('ark') && d.audio.some(x => x.kind === 'xa')) ws.unshift('ark');
      for (const o of d.faces || []) if (!ws.includes(o.who || 'ark')) ws.push(o.who || 'ark');
      for (const w of ws) T.push({name: `Face (${ceFaceName(w)})`, kind: 'face', who: w, sel: {type: 'face', id: w}});
    }
    const lists = [['Voice (XA)', d.audio.filter(x => x.kind === 'xa'), 'voice'], ['Subtitles', d.subtitles, 'subs'],
      ['Sound effects', d.audio.filter(x => /^se/.test(x.kind)), 'se'], ['Music', d.audio.filter(x => x.kind === 'mus'), 'mus'],
      ['Screen', d.effects.filter(x => x.kind !== 'particles'), 'screen'], ['Particles', d.effects.filter(x => x.kind === 'particles'), 'fx'],
      ['Room objects', d.objects, 'objects'], ['Events', d.events, 'events']];
    for (const [name, items, k] of lists) if (items.length) T.push({name: `${name}`, kind: 'items', items, sel: {type: 'list', k}, ...(k === 'voice' ? {h: CE.voiceH || 64} : {})});
    if (CE.ref.src) T.push({name: 'Reference video', kind: 'ref', sel: {type: 'ref'}});
    CE.tracks = T;
  }
  function ceTlSize() {
    const r = bottom.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    tl.width = Math.max(1, Math.round(r.width * dpr)); tl.height = Math.max(1, Math.round(r.height * dpr));
    ceDraw();
  }
  function ceFitTimeline() {
    const w = (tl.width / (devicePixelRatio || 1)) - HW - 20;
    CE.zoom = Math.max(0.05, w / Math.max(1, CE.L)); CE.scroll = 0;
  }
  const fx2 = f => HW + (f - CE.scroll) * CE.zoom;
  const xf = x => (x - HW) / CE.zoom + CE.scroll;
  function ceDraw() {
    if (!CE.on || !CE.doc) return;
    const dpr = devicePixelRatio || 1, W = tl.width / dpr, H = tl.height / dpr, g = tl.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // the track scroll stays in range here too: fewer tracks after a scene change or an edit would leave it past the end
    CE.vscroll = Math.max(0, Math.min(CE.vscroll, Math.max(0, ceTracksH() - (H - RH - 10))));
    g.fillStyle = '#121418'; g.fillRect(0, 0, W, H);
    g.font = '11px system-ui'; g.textBaseline = 'middle';
    const hits = CE.hits = [];
    // frame range
    g.fillStyle = '#181b21'; g.fillRect(fx2(0), 0, CE.L * CE.zoom, H);
    // ruler
    const steps = [1, 2, 5, 10, 15, 30, 60, 150, 300, 600, 1500, 3000];
    const st = steps.find(s => s * CE.zoom >= 56) || 6000;
    const f0 = Math.max(0, Math.floor(xf(HW) / st) * st), f1 = xf(W);
    g.strokeStyle = '#262a32'; g.fillStyle = '#8a93a3';
    for (let f = f0; f <= f1; f += st) {
      const x = Math.round(fx2(f)) + 0.5;
      g.beginPath(); g.moveTo(x, RH - 6); g.lineTo(x, H); g.stroke();
      g.fillText(String(f), x + 3, RH / 2);
    }
    g.fillStyle = '#1b1e24'; g.fillRect(0, 0, HW, H);
    // tracks
    const sel = CE.sel;
    let ty = RH - CE.vscroll;
    CE.tracks.forEach((t, i) => {
      const y = ty, th = t.h || TH;
      ty += th;
      if (y + th < RH || y > H) return;
      const on = sel.type === t.sel.type && (sel.id === undefined || sel.id === t.sel.id) && (sel.k === undefined || sel.k === t.sel.k);
      g.fillStyle = on ? '#24466d' : i % 2 ? '#1b1e24' : '#1e2128'; g.fillRect(0, y, HW, th);
      g.fillStyle = i % 2 ? '#15171c00' : '#ffffff05'; g.fillRect(HW, y, W - HW, th);
      g.fillStyle = on ? '#fff' : '#c4cad4'; g.fillText(t.name.length > 26 ? t.name.slice(0, 25) + '…' : t.name, 8, y + TH / 2);
      hits.push({x0: 0, x1: HW, y0: y, y1: y + th, sel: t.sel});
      g.save(); g.beginPath(); g.rect(HW, y, W - HW, th); g.clip();
      ceDrawTrack(g, t, y, W, hits, th);
      g.restore();
    });
    // a subtitle drag's snap (ceCapDrag)
    if (CE.snapF != null) { const sx = Math.round(fx2(CE.snapF)) + 0.5; g.strokeStyle = '#f5c96b'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(sx, RH); g.lineTo(sx, H); g.stroke(); g.setLineDash([]); }
    // playhead
    const px = Math.round(fx2(CE.f)) + 0.5;
    g.strokeStyle = '#4a9eff'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(px, 0); g.lineTo(px, H); g.stroke(); g.lineWidth = 1;
    g.fillStyle = '#4a9eff'; const lab = String(CE.f), lw = g.measureText(lab).width + 8;
    g.fillRect(px - lw / 2, 2, lw, RH - 4); g.fillStyle = '#fff'; g.fillText(lab, px - lw / 2 + 4, RH / 2);
    g.fillStyle = '#1b1e24'; g.fillRect(0, 0, HW, RH); g.fillStyle = '#8a93a3';
    g.fillText(`${CE.L} f · ${CE.hz.toFixed(1)} fps`, 8, RH / 2);
  }
  const ceTracksH = () => CE.tracks.reduce((a, t) => a + (t.h || TH), 0);
  const diamond = (g, x, y, r, c, on) => { g.fillStyle = c; g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath(); g.fill(); if (on) { g.strokeStyle = '#fff'; g.stroke(); } };
  const bar = (g, f0, f1, y, c, txt) => {
    const x0 = fx2(f0), x1 = Math.max(x0 + 2, fx2(f1));
    g.fillStyle = c; g.fillRect(x0, y + 3, x1 - x0, TH - 6);
    if (txt && x1 - x0 > 20) { g.fillStyle = '#fff'; g.save(); g.beginPath(); g.rect(x0, y, x1 - x0 - 2, TH); g.clip(); g.fillText(txt, x0 + 4, y + TH / 2); g.restore(); }
    return [x0, x1];
  };
  const ceFaceName = w => (FACE.rigs && FACE.rigs[w] && FACE.rigs[w].name || w).split(' ')[0];
  // face who's lines in the baked scene with the expression faces/lines.json gives them: from his first caption (the
  // voice start for the line's first one) to 90 frames past the line, as faceState plays it
  function ceFaceAuto(who = 'ark') {
    const b = CE.bake; if (!b) return [];
    const C = b._faceAuto || (b._faceAuto = {});
    if (C[who]) return C[who];
    const out = C[who] = [];
    for (const x of b.snd || []) {
      if (x[1] !== 'xa') continue;
      const key = x[2] + '_' + x[3], L = FACE.lines[key], spk = faceSpk(b, x), n = Math.ceil(x[4] / 2);
      if (!L || !L.emo) continue;
      let mine = -1;
      if (L.who) mine = L.who === who ? 0 : -1;
      else spk.forEach((q, i) => { if (mine < 0 && (q[2] > 0 ? 'ark' : 'other') === who) mine = i ? q[0] : 0; });
      if (mine < 0) continue;
      out.push({key, who, f0: x[0] + mine, f1: x[0] + n + 90, emo: L.emo, k: L.k === undefined ? 1 : L.k});
    }
    return out;
  }
  function ceDrawTrack(g, t, y, W, hits, th = TH) {
    const d = CE.doc, my = y + TH / 2;
    if (t.kind === 'shots') {
      d.shots.forEach((s, i) => {
        const on = (CE.sel.type === 'shot' && CE.sel.i === i) || CE.sels.some(q => q.type === 'shot' && q.i === i);
        const [x0, x1] = bar(g, s.start, s.end, y, on ? '#4a6fa5' : i % 2 ? '#3a4a63' : '#2f3d52', s.name);
        hits.push({x0, x1, y0: y, y1: y + TH, sel: {type: 'shot', i}, seek: s.start});
      });
    } else if (t.kind === 'cam') {
      // camera mode under the keys
      const F = CE.bake.frames;
      let a = 0;
      for (let f = 1; f <= CE.L; f++) {
        const m = r => r[13] ? 3 : r[9];
        if (f === CE.L || m(F[f]) !== m(F[a])) {
          g.fillStyle = (m(F[a]) === 3 ? '#e67e22' : MODECOL[m(F[a])]) + '44'; g.fillRect(fx2(a), y + 1, (f - a) * CE.zoom, TH - 2); a = f;
        }
      }
      for (const k of d.cameras[0].keys) {
        const x = fx2(k.f), c = KCOL[k.kind] || '#ccc';
        if (k.cnt > 1) { g.fillStyle = c + '66'; g.fillRect(x, my - 3, k.cnt * CE.zoom, 6); }
        diamond(g, x, my, 5, c, isSel(k));
        if (isSel(k) && k.cnt > 1) { g.strokeStyle = '#fff'; g.strokeRect(x, my - 3, k.cnt * CE.zoom, 6); }
        hits.push({x0: x - 6, x1: Math.max(x + 6, x + k.cnt * CE.zoom), y0: y, y1: y + TH, sel: {type: 'camkey', key: k}});
      }
    } else if (t.kind === 'curve') {
      const keys = d.cameras[0].curves[t.field];
      g.strokeStyle = '#d0d4dc'; g.fillStyle = '#ffffff22'; g.beginPath();
      const x0 = Math.max(0, Math.floor(xf(HW))), x1 = Math.min(CE.L - 1, Math.ceil(xf(W)));
      const step = Math.max(1, Math.floor(1 / CE.zoom));
      g.moveTo(fx2(x0), y + TH - 2);
      for (let f = x0; f <= x1; f += step) { const v = curveAt(keys, f) || 0; g.lineTo(fx2(f), y + TH - 2 - (Math.min(255, v) / 255) * (TH - 4)); }
      g.lineTo(fx2(x1), y + TH - 2); g.closePath(); g.fill();
      for (const k of keys) if (k[0] > 0) { const x = fx2(k[0]); g.fillStyle = '#d0d4dc'; g.fillRect(x - 1, y + TH - 5, 2, 3); }
    } else if (t.kind === 'actor') {
      const A = t.actor;
      // hold ranges (op 0x2B .. 0x2C)
      let h0 = null;
      for (const h of A.hold) { if (h.on) h0 = h.f; else if (h0 !== null) { bar(g, h0, h.f, y, '#7f8c8d55', 'held'); h0 = null; } }
      if (h0 !== null) bar(g, h0, CE.L, y, '#7f8c8d55', 'held');
      A.keys.forEach((k, i) => {
        const x = fx2(k.f), nx = i + 1 < A.keys.length ? fx2(A.keys[i + 1].f) : fx2(CE.L);
        if (isSel(k)) { g.fillStyle = '#f1c40f33'; g.fillRect(x, y + 2, nx - x, TH - 4); g.strokeStyle = '#f1c40f'; g.strokeRect(x, y + 2, nx - x, TH - 4); }
        diamond(g, x, my, 5, k.show ? '#f1c40f' : '#7f6a1a', isSel(k));
        if (nx - x > 34) { g.fillStyle = '#e8d9a0'; g.fillText(`clip ${k.clip}${k.once === 1 ? ' once' : ''}`, x + 8, my); }
        hits.push({x0: x - 6, x1: Math.max(x + 6, nx), y0: y, y1: y + TH, sel: {type: 'akey', id: A.id, key: k}});
      });
      for (const w of A.wakes) { const x = fx2(w.f); g.fillStyle = w.on ? '#2ecc71' : '#e74c3c'; g.beginPath(); g.arc(x, my, 3.5, 0, 7); g.fill();
        hits.push({x0: x - 5, x1: x + 5, y0: y, y1: y + TH, sel: {type: 'wake', id: A.id, key: w}}); }
    } else if (t.kind === 'items') {
      if (t.sel.k === 'subs') {   // the speech under the subtitles (the voice track's yellow strip), to line them up by
        g.fillStyle = '#f5c96b66';
        for (const x of d.audio) if (x.kind === 'xa') for (const [a, b] of voiceSpeech(x)) g.fillRect(fx2(a), y + th - 3, Math.max(1, (b - a) * CE.zoom), 2);
      }
      for (const it of t.items) {
        let x0, x1, c = '#95a5a6', txt = it.kind;
        if (it.kind === 'xa') { c = '#2980b9'; txt = `XA ${it.a[0]}/${it.a[1]}`; [x0, x1] = t.h ? ceVoiceBar(g, it, y, th, W) : bar(g, it.f, it.f + xaFrames(it.a[2]), y, c, txt); }
        else if (it.kind === 'cap') {
          c = '#8e6bbf'; txt = it.text != null ? it.text.replace(/\n/g, ' ') : `msg ${it.msg}`;
          const nx = t.items.filter(q => q.kind === 'cap' && q !== it && q.f > it.f && q.f < it.f1).reduce((m, q) => Math.min(m, q.f), it.f1);
          if (nx < it.f1) bar(g, nx, it.f1, y, '#8e6bbf55', '');      // replaced by the next caption from here
          [x0, x1] = bar(g, it.f, nx, y, c, txt); x1 = fx2(it.f1);
        }
        else if (it.kind === 'fmv') { [x0, x1] = bar(g, it.f, it.f + it.a[1], y, '#c0392b', `FMV ${it.a[0]}`); }
        else if (it.kind === 'box') { [x0, x1] = bar(g, it.f, it.f + Math.max(1, it.a[3]), y, '#7f8c8d', `box ${it.a[1]}${it.a[2] >= 0 ? '+' : ''}${it.a[2]}`); }
        else if (it.kind === 'spr') { [x0, x1] = bar(g, it.f, it.f + Math.max(1, it.a[9]), y, '#16a085', 'still'); }
        else {
          const x = fx2(it.f); x0 = x - 4; x1 = x + 4;
          c = /^se/.test(it.kind) ? '#e67e22' : it.kind === 'mus' ? '#27ae60' : it.kind === 'door' ? '#bdc3c7' : it.kind === 'particles' ? '#f39c12' : '#95a5a6';
          g.fillStyle = c; g.fillRect(x - 1.5, y + 3, 3, TH - 6);
          if (CE.zoom > 1.5) { g.fillStyle = '#ccd'; g.fillText(it.kind === 'mus' ? `music ${it.a[1]}` : it.kind === 'door' ? `door ${it.op.toString(16)}` : it.kind === 'robj' ? `obj ${it.a[0]}` : /^se/.test(it.kind) ? `${it.a[0]}:${it.a[1]}` : it.kind, x + 4, my); }
        }
        if (isSel(it)) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.strokeRect(x0, y + 2, x1 - x0, th - 4); g.lineWidth = 1; }
        hits.push({x0, x1, y0: y, y1: y + th, sel: {type: 'item', k: t.sel.k, key: it}});
      }
      if (t.sel.k === 'voice') {
        CE.voiceBox = {y0: y, y1: y + th};
        const cs = capOrder(), sc = capSel();
        g.fillStyle = '#ffffff30';
        for (const c of cs) if (c !== sc) { g.fillRect(fx2(c.f), y, 1, th); g.fillRect(fx2(c.f1), y, 1, th); }
        if (sc) {
          const a = fx2(sc.f), b = fx2(sc.f1);
          g.fillStyle = '#ffffff16'; g.fillRect(a, y, b - a, th);
          g.fillStyle = '#ff4d4d'; g.fillRect(a - 1, y, 2, th); g.fillStyle = '#ff9f40'; g.fillRect(b - 1, y, 2, th);
          g.fillStyle = '#ffd7a8'; g.fillText(`${sc.f} – ${sc.f1 - 1}`, Math.max(HW, a) + 4, y + th - 12);
        }
      }
    } else if (t.kind === 'face') {
      for (const l of ceFaceAuto(t.who)) {
        const [x0, x1] = bar(g, l.f0, l.f1, y, isSel(l) ? '#c0803a' : '#b0703050', `${l.emo}${l.k < 1 ? ' ' + l.k : ''} · XA ${l.key.replace('_', '/')}`);
        hits.push({x0, x1, y0: y, y1: y + TH, sel: {type: 'faceauto', key: l}});
      }
      for (const o of d.faces || []) {
        if ((o.who || 'ark') !== t.who) continue;
        const [x0, x1] = bar(g, o.f, o.f1, y, '#e67e22', `${o.emo}${(o.k === undefined ? 1 : o.k) < 1 ? ' ' + o.k : ''}`);
        if (isSel(o)) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.strokeRect(x0, y + 2, x1 - x0, TH - 4); g.lineWidth = 1; }
        hits.push({x0, x1, y0: y, y1: y + TH, sel: {type: 'face', id: t.who, key: o}});
      }
    } else if (t.kind === 'ref') {
      const r = CE.ref, fps = ceRefFps(), dur = refVid.duration || 0;
      bar(g, r.off, r.off + (dur ? dur * fps : CE.L), y, '#5d6d7e88', r.name);
      const sh = CE.fmvShots && CE.fmvShots[r.name];
      if (sh) for (const tt of sh.cuts) { const x = fx2(r.off + tt * fps); g.fillStyle = '#ff6b6b'; g.fillRect(x - 1, y + 2, 2, TH - 4); }
    }
  }
  // timeline mouse: Blender's dope sheet (wheel zooms about the mouse, Ctrl+wheel scrolls in time, Shift+wheel scrolls
  // the tracks, middle drag pans); click a key to select it, click the ruler or an empty spot to scrub
  tl.addEventListener('wheel', e => {
    e.preventDefault();
    const r = tl.getBoundingClientRect(), x = e.clientX - r.left;
    if (e.shiftKey) CE.vscroll = Math.max(0, Math.min(Math.max(0, ceTracksH() - (r.height - RH - 10)), CE.vscroll + Math.sign(e.deltaY) * TH * 2));
    else if (e.ctrlKey) CE.scroll += Math.sign(e.deltaY) * 40 / CE.zoom;
    else { const f = xf(x), z = CE.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15); CE.zoom = Math.max(0.02, Math.min(40, z)); CE.scroll = f - (x - HW) / CE.zoom; }
    ceDraw();
  }, {passive: false});
  tl.addEventListener('pointerdown', e => {
    const r = tl.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (e.button === 1) {
      e.preventDefault(); const x0 = e.clientX, s0 = CE.scroll, y0 = e.clientY, v0 = CE.vscroll;
      const mv = ev => { CE.scroll = s0 - (ev.clientX - x0) / CE.zoom; CE.vscroll = Math.max(0, v0 - (ev.clientY - y0)); ceDraw(); };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up); return;
    }
    const vb = CE.voiceBox;
    if (vb && !CE.game && x > HW && (e.button === 0 || e.button === 2)) {
      if (e.button === 0 && Math.abs(y - vb.y1) <= 3) { ceVoiceResize(e, y); return; }
      const sc = capSel();
      if (sc && y >= vb.y0 && y < vb.y1 - 3) { e.preventDefault(); ceVoiceTime(e, sc, x); return; }
    }
    if (e.button !== 0) return;
    const h = y > RH && (CE.hits || []).slice().reverse().find(h => x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1);
    const hc = !e.shiftKey && !CE.game && x > HW && capBarAt(x, y);
    if (hc) { ceCapDrag(e, hc, x); return; }
    if (h && (h.x1 <= HW || h.sel.key !== undefined || h.sel.type === 'shot')) {
      if (e.shiftKey && h.x1 > HW) {          // Shift+click adds to (or takes from) the selection, as in Blender
        const same = q => q.type === h.sel.type && q.key === h.sel.key && q.i === h.sel.i;
        if (same(CE.sel)) { CE.sel = CE.sels.shift() || {type: 'scene'}; }
        else if (CE.sels.some(same)) CE.sels = CE.sels.filter(q => !same(q));
        else { if (CE.sel.key !== undefined || CE.sel.type === 'shot') CE.sels.push(CE.sel); CE.sel = h.sel; }
      } else { CE.sel = h.sel; CE.sels = []; if (h.sel.type === 'shot') ceSeek(h.seek); }
      ceOutliner(); ceProps(); ceDraw();
      if (h.x1 <= HW || h.sel.type === 'shot') return;
      return;
    }
    if (x < HW) return;
    const scrub = ev => ceSeek(xf(ev.clientX - r.left));
    scrub(e);
    const up = () => { removeEventListener('pointermove', scrub); removeEventListener('pointerup', up); };
    addEventListener('pointermove', scrub); addEventListener('pointerup', up);
  });
  // Subtitle timing (user 2026-10-13: "I need to fix subs timings and placement"): drag a caption bar's middle to move it,
  // its ends to trim. Edges snap to the playhead, voice lines (XA start / end), other captions and shot cuts within 6
  // pixels (Alt: no snap); a move snaps whichever edge is closer. Selected captions move together. One undo step a drag.
  const capEdge = (h, x) => { const k = Math.min(5, (h.x1 - h.x0) / 3); return x <= h.x0 + k ? 'start' : x >= h.x1 - k ? 'end' : 'move'; };
  const capBarAt = (x, y) => {
    if (y <= RH) return null;
    const hs = (CE.hits || []).filter(h => x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1).reverse();
    const top = hs[0], cs = hs.filter(h => h.sel.type === 'item' && h.sel.key && h.sel.key.kind === 'cap');
    if (!cs.length || (top !== cs[0] && !cs.some(h => capEdge(h, x) !== 'move'))) return null;
    return cs.find(h => capEdge(h, x) !== 'move') || cs[0];
  };
  function capSnaps(skip) {
    const d = CE.doc, out = [CE.f];
    for (const it of d.audio) if (it.kind === 'xa') { out.push(it.f, it.f + xaFrames(it.a[2])); for (const q of voiceSpeech(it)) out.push(...q); }
    for (const it of d.subtitles) if (it.kind === 'cap' && !skip.includes(it)) out.push(it.f, it.f1);
    for (const sh of d.shots) out.push(sh.start);
    return out;
  }
  function ceCapDrag(e, h, x) {
    const it = h.sel.key, mode = capEdge(h, x);
    let group = [it];
    if (mode === 'move' && isSel(it)) group = [CE.sel, ...CE.sels].map(q => q && q.key).filter(k => k && k.kind === 'cap');
    if (!group.includes(it)) group = [it];
    if (group.length === 1 && !(isSel(it) && !CE.sels.length)) { CE.sel = h.sel; CE.sels = []; }
    const orig = group.map(c => [c, c.f, c.n]), o = {f: it.f, f1: it.f1}, x0 = e.clientX, pts = capSnaps(group), L = CE.L;
    let moved = false;
    const snap = (v, alt) => {
      if (alt) return [v, null];
      let best = null;
      for (const p of pts) if (Math.abs(p - v) * CE.zoom <= 6 && (best === null || Math.abs(p - v) < Math.abs(best - v))) best = p;
      return best === null ? [v, null] : [best, best];
    };
    const mv = ev => {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return;
      moved = true;
      const df = Math.round((ev.clientX - x0) / CE.zoom);
      let sf = null;
      if (mode === 'move') {
        const lo = Math.min(...orig.map(q => q[1])), hi = Math.max(...orig.map(q => q[1] + q[2] + 1));
        let dd = df;
        const [a, sa] = snap(o.f + dd, ev.altKey), [b, sb] = snap(o.f1 + dd, ev.altKey);
        if (sa !== null && (sb === null || Math.abs(a - o.f - dd) <= Math.abs(b - o.f1 - dd))) { dd = a - o.f; sf = sa; }
        else if (sb !== null) { dd = b - o.f1; sf = sb; }
        dd = Math.max(-lo, Math.min(L - hi, dd));
        for (const [c, f, n] of orig) capSet(c, f + dd, n);
      } else if (mode === 'start') {
        let [nf, s0] = snap(o.f + df, ev.altKey); nf = Math.max(0, Math.min(o.f1 - 1, nf)); sf = s0;
        capSet(it, nf, o.f1 - nf - 1);
      } else {
        let [nf1, s1] = snap(o.f1 + df, ev.altKey); nf1 = Math.max(o.f + 1, Math.min(L, nf1)); sf = s1;
        capSet(it, o.f, nf1 - o.f - 1);
      }
      CE.snapF = sf; ceDraw(); ceCaption(CE.f);
      ceMsg(`subtitle ${it.f} – ${it.f1 - 1} (${it.n + 1} frames, ${((it.n + 1) / CE.hz).toFixed(2)} s)${sf !== null ? ' · snapped' : ''}`);
    };
    const up = () => {
      removeEventListener('pointermove', mv); removeEventListener('pointerup', up); CE.snapF = null;
      if (!moved) { ceOutliner(); ceProps(); ceDraw(); return; }
      const fin = group.map(c => [c.f, c.n]);
      if (fin.every((q, i) => q[0] === orig[i][1] && q[1] === orig[i][2])) { ceDraw(); return; }
      for (const [c, f, n] of orig) capSet(c, f, n);   // back to the start, so the undo step holds it
      ceEdit(mode === 'move' ? (group.length > 1 ? `moved ${group.length} subtitles` : 'moved the subtitle') : `trimmed the subtitle's ${mode}`,
        () => { group.forEach((c, i) => capSet(c, ...fin[i])); return true; });
    };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
    ceOutliner(); ceProps(); ceDraw();
  }
  tl.addEventListener('pointermove', e => {     // the cursor tells move from trim over a caption bar
    if (e.buttons) return;
    const r = tl.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, h = capBarAt(x, y), vb = CE.voiceBox, sc = capSel();
    if (vb && x > HW && Math.abs(y - vb.y1) <= 3) { tl.style.cursor = 'ns-resize'; return; }
    if (vb && sc && !CE.game && x > HW && y >= vb.y0 && y < vb.y1) { tl.style.cursor = Math.abs(x - fx2(sc.f)) <= 5 || Math.abs(x - fx2(sc.f1)) <= 5 ? 'ew-resize' : 'crosshair'; return; }
    tl.style.cursor = h && !CE.game ? (capEdge(h, x) === 'move' ? 'grab' : 'ew-resize') : '';
  });
  tl.addEventListener('contextmenu', e => { if (CE.on) e.preventDefault(); });
  // Aegisub's audio box on the Voice track: with a subtitle selected, a left click sets its start and a right click its
  // end (the frame under the mouse), dragging the red start / orange end marker moves that edge; edges snap as the bars
  // do (Alt: no snap). One undo step a click or drag.
  function ceVoiceTime(e, it, x) {
    const r = tl.getBoundingClientRect(), o = {f: it.f, n: it.n}, pts = capSnaps([it]);
    let mode = e.button === 2 ? 'end' : Math.abs(x - fx2(it.f1)) <= 5 ? 'end' : 'start';
    const at = ev => {
      let f = Math.round(xf(ev.clientX - r.left)), sf = null;
      if (!ev.altKey) { let best = null; for (const q of pts) if (Math.abs(q - f) * CE.zoom <= 6 && (best === null || Math.abs(q - f) < Math.abs(best - f))) best = q; if (best !== null) { f = best; sf = best; } }
      const f1 = o.f + o.n + 1;
      if (mode === 'start') { f = Math.max(0, Math.min(f1 - 1, f)); capSet(it, f, f1 - f - 1); }
      else { f = Math.max(o.f + 1, Math.min(CE.L, f)); capSet(it, o.f, f - o.f - 1); }
      CE.snapF = sf; ceDraw(); ceCaption(CE.f);
      ceMsg(`subtitle ${it.f} – ${it.f1 - 1} (${((it.n + 1) / CE.hz).toFixed(2)} s)${sf !== null ? ' · snapped' : ''}`);
    };
    at(e);
    const mv = ev => at(ev);
    const up = () => {
      removeEventListener('pointermove', mv); removeEventListener('pointerup', up); CE.snapF = null;
      const fin = [it.f, it.n];
      capSet(it, o.f, o.n);
      if (fin[0] === o.f && fin[1] === o.n) { ceDraw(); return; }
      ceEdit(mode === 'start' ? 'subtitle start (audio)' : 'subtitle end (audio)', () => { capSet(it, ...fin); return true; });
    };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  }
  function ceVoiceResize(e, y) {     // drag the Voice track's foot: a taller waveform
    const y0 = e.clientY, h0 = CE.voiceH || 64;
    const mv = ev => { CE.voiceH = Math.max(40, Math.min(400, Math.round(h0 + ev.clientY - y0))); ceTracks(); ceDraw(); };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); try { localStorage.setItem('ceVoiceH', CE.voiceH); } catch (e2) {} };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  }
  try { const v = +localStorage.getItem('ceVoiceH'); if (v >= 40) CE.voiceH = v; } catch (e) {}
  tl.addEventListener('dblclick', e => {        // double-click a caption bar: the playhead to its start
    const r = tl.getBoundingClientRect(), h = capBarAt(e.clientX - r.left, e.clientY - r.top);
    if (h) ceSeek(h.sel.key.f);
  });
  // [ / ] (or the Properties buttons): the selected caption starts / ends at the playhead's frame
  const capSel = () => [CE.sel, ...CE.sels].map(q => q && q.key).find(k => k && k.kind === 'cap') || null;
  const capOrder = () => CE.doc ? CE.doc.subtitles.filter(c => c.kind === 'cap').sort((a, b) => a.f - b.f) : [];
  const capSels = () => [CE.sel, ...CE.sels].map(q => q && q.key).filter(k => k && k.kind === 'cap');
  function capGo(it, focus) {       // select a subtitle, the playhead to its start (Aegisub: a line's selection seeks)
    if (!it) return;
    CE.sel = {type: 'item', k: 'subs', key: it}; CE.sels = [];
    ceOutliner(); ceSeek(it.f); ceProps();
    if (focus) { const ta = $('ceCpTx'); if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); ta.scrollIntoView({block: 'nearest'}); } }
  }
  const capStep = d => { const L = capOrder(), it = capSel(); if (!L.length) return; capGo(it ? L[L.indexOf(it) + d] : L[d > 0 ? 0 : L.length - 1]); };
  // play frames [a, b) with the voice (Aegisub's S / Q / W / E / D / R)
  function cePlayRange(a, b) {
    if (CE.game) return;
    cePause(); a = Math.max(0, Math.min(CE.L - 1, a)); b = Math.max(a + 1, Math.min(CE.L, b));
    ceSeek(a); CE.stopAt = b; cePlay();
  }
  function capKey(e) {   // the subtitle keys, while a subtitle is selected: true when used
    const it = capSel(), c = e.code;
    if (!it || CE.game || CE.pilot || e.ctrlKey || e.metaKey || e.altKey) return false;
    const k = Math.max(1, Math.round(0.5 * CE.hz));
    if (c === 'KeyS') cePlayRange(it.f, it.f1);
    else if (c === 'KeyQ') cePlayRange(it.f - k, it.f);
    else if (c === 'KeyW') cePlayRange(it.f1, it.f1 + k);
    else if (c === 'KeyE') cePlayRange(it.f, Math.min(it.f1, it.f + k));
    else if (c === 'KeyD') cePlayRange(Math.max(it.f, it.f1 - k), it.f1);
    else if (c === 'KeyR') cePlayRange(it.f, CE.L);
    else if (c === 'KeyZ') capStep(-1);
    else if (c === 'KeyX' || c === 'KeyG') capStep(1);
    else if (c === 'KeyA' || c === 'KeyF') { CE.scroll += (c === 'KeyF' ? 1 : -1) * (tl.width / (devicePixelRatio || 1) - HW) / CE.zoom / 3; ceDraw(); }
    else if (c === 'Enter') capGo(it, true);
    else return false;
    return true;
  }
  // the subtitle list (Aegisub's grid): number, frames, length, reading speed (letters a second; 17+ amber, 25+ red),
  // the text; blue edge = on screen now, orange end = a later subtitle cuts it short. Click: select + go to its start
  // (Shift: add), double-click: type its text.
  const capCps = it => { const t = capTextOf(it).replace(/\{[^}]*\}/g, ''), n = (t.match(/[\p{L}\p{N}]/gu) || []).length; return n / Math.max(1e-6, (it.n + 1) / CE.hz); };
  function ceSubsGrid() {
    if (!CE.doc || subsBox.style.display === 'none') return;
    const L = capOrder(), sel = capSels();
    const key = JSON.stringify([L.map(c => [c.f, c.n, c.txt, c.msg]), L.map(c => sel.includes(c)), CE.subsForm || null, !!(typeof MSG !== 'undefined' && MSG.data)]);
    if (key === CE.subsKey) return;
    CE.subsKey = key;
    const B = (id, t, tip) => `<button class="cebtn" data-a="${id}" title="${esc(tip)}">${t}</button>`;
    let h = `<div class="bar">${B('ins', '+ After', 'A new subtitle after the selected one (or at the playhead)')}${B('insb', '+ Before', 'A new subtitle before the selected one')}` +
      `${B('dup', 'Duplicate', 'A copy right after it')}${B('join', 'Join next', 'One subtitle from it and the next: its start, the next one\'s end, both texts')}` +
      `${B('split', 'Split', 'Split it at the playhead (K)')}${B('del', 'Delete', 'Delete the selected subtitles (Delete)')}${B('tf', 'Timing…', 'Lead-in / lead-out, close gaps, snap to cuts, shift')}${B('imp', 'Import…', 'Timing and text from an Aegisub .ass (captures/cutscenes_aegisub/engine/<scene>.ass) or an .srt: one undo step, Save keeps it')}</div>`;
    if (CE.subsForm) {
      const v = CE.subsForm;
      h += `<div class="tf"><label><input type="checkbox" data-f="li"${v.li ? ' checked' : ''}> lead-in <input type="number" data-f="liMs" value="${v.liMs}"> ms</label>` +
        `<label><input type="checkbox" data-f="lo"${v.lo ? ' checked' : ''}> lead-out <input type="number" data-f="loMs" value="${v.loMs}"> ms</label>` +
        `<label><input type="checkbox" data-f="ct"${v.ct ? ' checked' : ''}> close gaps under <input type="number" data-f="ctMs" value="${v.ctMs}"> ms, meeting at <select data-f="bias"><option value="end"${v.bias === 'end' ? ' selected' : ''}>the later start</option><option value="mid"${v.bias === 'mid' ? ' selected' : ''}>the middle</option><option value="start"${v.bias === 'start' ? ' selected' : ''}>the earlier end</option></select></label>` +
        `<label><input type="checkbox" data-f="sn"${v.sn ? ' checked' : ''}> snap to shot cuts within <input type="number" data-f="snF" value="${v.snF}"> frames</label>` +
        `<label><input type="checkbox" data-f="sel"${v.sel ? ' checked' : ''}> selected subtitles only</label>` +
        `${B('tfgo', 'Apply', 'One undo step')} ${B('tfx', 'Close', '')}` +
        `<div style="margin-top:6px">shift by <input type="number" data-f="shF" value="${v.shF}"> frames ${B('shgo', 'Shift', 'Move the subtitles (all, or the selected ones) by this many frames')}</div></div>`;
    }
    L.forEach((c, i) => {
      const nx = L[i + 1], cut = nx && nx.f < c.f1, cps = capCps(c), t = capTextOf(c).replace(/\n/g, ' / ');
      h += `<div class="srow${sel.includes(c) ? ' sel' : ''}" data-i="${i}"><div class="h"><b>${i + 1}</b><span>${c.f} – <span class="${cut ? 'ov' : ''}">${c.f1 - 1}</span></span>` +
        `<span>${((c.n + 1) / CE.hz).toFixed(2)} s</span><span class="${cps >= 25 ? 'bad' : cps >= 17 ? 'hi' : ''}">${cps.toFixed(0)} cps</span>${typeof c.txt === 'string' ? '<span class="hi">edited</span>' : ''}</div>` +
        `<div class="tx">${esc(t) || '<i style="color:#666">(empty)</i>'}</div></div>`;
    });
    if (!L.length) h += '<div class="note">No subtitles in this scene. "+ After" adds one at the playhead.</div>';
    h += `<div class="keys">With a subtitle selected (Aegisub's keys):<br>S play it · Q the 0.5 s before · W the 0.5 s after · E its first 0.5 s · D its last 0.5 s · R from it to the end<br>` +
      `Z / X previous / next subtitle (G next) · A / F scroll · Enter type its text · [ / ] start / end at the playhead<br>` +
      `Voice track: click = start, right-click = end, drag the red / orange marker; drag the track's foot to make it taller.<br>` +
      `Text box: Enter = done + next subtitle, Shift+Enter = new line, Ctrl+Enter = done, Esc = drop the typing.<br>` +
      `Import…: an .ass retimed in Aegisub on the scene's video (captures/cutscenes_aegisub), or an .srt.</div>`;
    subsBox.innerHTML = h;
    ceSubsMark(CE.f);
    subsBox.querySelectorAll('.srow').forEach(d => {
      const c = L[+d.dataset.i];
      d.onclick = ev => {
        if (ev.shiftKey && CE.sel.key !== undefined) { if (!capSels().includes(c)) { CE.sels.push(CE.sel); CE.sel = {type: 'item', k: 'subs', key: c}; } ceOutliner(); ceProps(); ceDraw(); return; }
        capGo(c);
      };
      d.ondblclick = () => capGo(c, true);
    });
    subsBox.querySelectorAll('[data-f]').forEach(q => q.onchange = () => { const f = q.dataset.f; CE.subsForm[f] = q.type === 'checkbox' ? q.checked : q.tagName === 'SELECT' ? q.value : +q.value; });
    subsBox.querySelectorAll('[data-a]').forEach(b => b.onclick = () => capAct(b.dataset.a));
  }
  function ceSubsMark(f) {
    if (subsBox.style.display === 'none') return;
    const L = capOrder(), on = ceCapAt(f);
    subsBox.querySelectorAll('.srow').forEach(d => d.classList.toggle('cur', L[+d.dataset.i] === on));
  }
  // Aegisub round trip (cutrender.js writes each scene's .ass beside a frame-exact video at the scene's hz; README in
  // captures/cutscenes_aegisub): the file's lines replace the subtitles' timing and text, one undo step. A line shows on
  // the frames whose time is in [start, end), as libass shows it on that video and Aegisub times it: first frame
  // ceil(start x hz), last ceil(end x hz) - 1, hz from the file's header note (else the editor's). Lines pair with the
  // subtitles in time order by message id (the Name field), then with any left over; subtitles left without a line are
  // deleted, lines left without a subtitle become new ones. Comment lines are skipped. .srt works the same, minus Name.
  function capParse(txt) {
    const hz = +((txt.match(/frames at ([\d.]+) fps/) || [])[1]) || CE.hz, out = [];
    const sm = txt.match(/stage (\d+) room (\d+) entry (\d+)/), scene = sm ? {stage: +sm[1], room: +sm[2], entry: +sm[3]} : null;
    const ts = s => { const m = String(s || '').trim().match(/^(\d+):(\d+):(\d+)[.,](\d+)$/); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +('0.' + m[4]) : NaN; };
    if (/^\s*Dialogue:/m.test(txt)) {
      let sec = '', fmt = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
      for (const l of txt.split(/\r?\n/)) {
        const h = l.match(/^\s*\[(.+)\]\s*$/); if (h) { sec = h[1].toLowerCase(); continue; }
        if (sec !== 'events') continue;
        const fm = l.match(/^Format:\s*(.*)$/i); if (fm) { fmt = fm[1].split(',').map(x => x.trim().toLowerCase()); continue; }
        const m = l.match(/^Dialogue:\s*(.*)$/i); if (!m) continue;
        const p = m[1].split(','), o = {};
        fmt.forEach((k, i) => { o[k] = i === fmt.length - 1 ? p.slice(i).join(',') : p[i]; });
        // {\...} are ASS override tags; {L1} {CROSS} ... are the game's pad-button tokens and stay
        out.push({t0: ts(o.start), t1: ts(o.end), name: String(o.name || '').trim(), text: String(o.text || '').replace(/\{\\[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ')});
      }
    } else {
      for (const b of txt.replace(/^﻿/, '').replace(/\r/g, '').split(/\n\s*\n/)) {
        const L = b.split('\n'), k = L.findIndex(x => /-->/.test(x)); if (k < 0) continue;
        const [a, c] = L[k].split('-->');
        out.push({t0: ts(a), t1: ts(String(c).trim().split(/\s+/)[0]), name: '', text: L.slice(k + 1).join('\n').replace(/<[^>]+>/g, '').trim()});
      }
    }
    return {hz, scene, lines: out};
  }
  // the voice lines' wavs, read before an import pairs by sound (waveGet starts each read; up to 10 s)
  async function capWaves() {
    const xs = (CE.doc ? CE.doc.audio : []).filter(x => x.kind === 'xa'), t = performance.now();
    while (xs.some(x => waveGet(x.a[0], x.a[1]).st === 'load') && performance.now() - t < 10000) await new Promise(r => setTimeout(r, 50));
  }
  async function capImport(txt, file) {
    const P = capParse(txt), d = CE.doc, L = CE.L, hz = P.hz, s = P.scene, it = CE.item;
    if (!d) return;
    await capWaves();
    if (s && it && (s.stage !== it.stage || s.room !== it.room || s.entry !== it.entry) &&
        !confirm(`${file} is for stage ${s.stage} room ${s.room} entry ${s.entry}, the open scene is ${it.stage}/${it.room} entry ${it.entry}. Import it into the open scene anyway?`)) return;
    const fr = t => Math.ceil(t * hz - 1e-6);
    const R = P.lines.filter(q => isFinite(q.t0) && isFinite(q.t1) && q.t1 > q.t0 && q.text.trim()).sort((a, b) => a.t0 - b.t0)
      .map(q => { const f = Math.max(0, Math.min(L - 1, fr(q.t0))); return {q, f, f1: Math.max(f + 1, Math.min(L, fr(q.t1)))}; });
    if (!R.length) { ceMsg(`${file}: no subtitle lines in it`, true); return; }
    const old = capOrder(), used = new Set();
    // pairing follows the sound (user 2026-10-19: "matching to the sound"): a line keeps its message id's subtitle only when it
    // overlaps that subtitle's speech or frames (a Name carried onto a new line elsewhere is ignored); a line left over (a split
    // in Aegisub has an empty Name) goes with the subtitle whose speech it covers most, then in time order; a new subtitle
    // copies the message and place of the one whose speech it covers
    const sp = new Map(old.map(c => [c, capSpeech(c)])), ov = (r, c) => { const q = sp.get(c); return q ? Math.min(r.f1, q[1]) - Math.max(r.f, q[0]) : 0; };
    const hit = (r, c) => ov(r, c) > 0 || Math.min(r.f1, c.f1) > Math.max(r.f, c.f);
    const pair = R.map(r => { const c = old.find(c => !used.has(c) && String(c.msg) === r.q.name && hit(r, c)); if (c) used.add(c); return c || null; });
    pair.forEach((c, i) => { if (c) return; let b = null, bo = 0; for (const c2 of old) if (!used.has(c2) && ov(R[i], c2) > bo) { b = c2; bo = ov(R[i], c2); } if (b) { used.add(b); pair[i] = b; } });
    pair.forEach((c, i) => { if (!c) { const c2 = old.find(c => !used.has(c)); if (c2) { used.add(c2); pair[i] = c2; } } });
    const near = (f, r) => { let b = null, bo = 0; for (const c of old) if (ov(r, c) > bo) { b = c; bo = ov(r, c); } return b || old.reduce((b, c) => !b || Math.abs(c.f - f) < Math.abs(b.f - f) ? c : b, null); };
    const setText = (c, v) => {
      const g = capGame(c), game = g ? JSON.stringify(msgEncode(v).codes) === JSON.stringify(g) : v === (CE.rm.texts || [])[c.msg];
      if (game) { delete c.txt; c.text = (CE.rm.texts || [])[c.msg]; } else { c.txt = v; c.text = v; }
    };
    let ch = 0, nw = 0, dl = 0;
    ceEdit(`imported ${file}`, () => {
      R.forEach((r, i) => {
        let c = pair[i];
        if (!c) { c = capNew(r.f, r.f1 - r.f - 1, near(r.f, r)); d.subtitles.push(c); nw++; }
        const t0 = capTextOf(c), tx = r.q.text !== t0;
        if (tx) { setText(c, r.q.text); delete c.pg; }
        if (pair[i] && (tx || c.f !== r.f || c.f1 !== r.f1)) ch++;
        capSet(c, r.f, r.f1 - r.f - 1);
      });
      for (const c of old) if (!used.has(c)) { d.subtitles.splice(d.subtitles.indexOf(c), 1); dl++; }
      return ch || nw || dl ? `imported ${file} at ${hz} fps: ${ch} changed, ${nw} new, ${dl} deleted (Save keeps it)` : false;
    }) || ceMsg(`${file}: same timing and text as the scene, nothing changed`);
  }
  function capNew(f, n, from) {
    const ref = from || capOrder()[0] || {msg: 0, x: 0, y: 0};
    const it = {f, kind: 'cap', a: [], msg: ref.msg, x: ref.x, y: ref.y, n, f1: f + n + 1, text: '', txt: ''};
    it.a = capRow(it).slice(2);
    return it;
  }
  function capAct(a) {
    const d = CE.doc, it = capSel(), L = capOrder(), two = Math.round(2 * CE.hz);
    const put = (c, after) => { const S = d.subtitles, j = after ? S.indexOf(after) + 1 : S.length; S.splice(j > 0 ? j : S.length, 0, c); };
    let nu = null;
    if (a === 'tf') { CE.subsForm = CE.subsForm ? null : {li: false, liMs: 100, lo: true, loMs: 300, ct: true, ctMs: 500, bias: 'end', sn: false, snF: 6, sel: false, shF: 0}; ceSubsGrid(); return; }
    if (a === 'tfx') { CE.subsForm = null; ceSubsGrid(); return; }
    if (a === 'imp') {
      const q = document.createElement('input'); q.type = 'file'; q.accept = '.ass,.ssa,.srt,text/plain';
      q.onchange = async () => { const fl = q.files && q.files[0]; if (fl) await capImport(await fl.text(), fl.name); };
      q.click(); return;
    }
    if (a === 'ins' || a === 'insb') {
      let f, n;
      if (a === 'ins') { f = it ? it.f1 : CE.f; n = Math.min(two, CE.L - f) - 1; }
      else { const e = it ? it.f : CE.f; f = Math.max(0, e - two); n = e - f - 1; }
      if (!(n >= 0) || f >= CE.L) { ceMsg('no room for a subtitle there', true); return; }
      nu = capNew(f, n, it);
      ceEdit(a === 'ins' ? 'new subtitle after' : 'new subtitle before', () => { put(nu, it); return true; });
    } else if (a === 'dup') {
      if (!it) { ceMsg('select a subtitle first', true); return; }
      const n = Math.min(it.n, CE.L - it.f1 - 1);
      if (n < 0) { ceMsg('no room after it', true); return; }
      nu = capNew(it.f1, n, it); nu.txt = nu.text = capTextOf(it); if (it.at) nu.at = it.at.slice(); nu.a = capRow(nu).slice(2);
      ceEdit('duplicated the subtitle', () => { put(nu, it); return true; });
    } else if (a === 'join') {
      const nx = it && L[L.indexOf(it) + 1];
      if (!nx) { ceMsg('select a subtitle that has a next one', true); return; }
      const t = capTextOf(it) + '\n' + capTextOf(nx);
      ceEdit('joined two subtitles', () => {
        d.subtitles.splice(d.subtitles.indexOf(nx), 1);
        delete it.pg; it.txt = it.text = t; capSet(it, it.f, nx.f1 - it.f - 1); return true;
      });
      nu = it;
    } else if (a === 'split') { ceSplit(false); return; }
    else if (a === 'del') { ceDelete(); return; }
    else if (a === 'tfgo' || a === 'shgo') { capTiming(a === 'shgo'); return; }
    if (nu) capGo(nu, a !== 'join');
  }
  // Aegisub's timing post-processor, in frames: lead-in / lead-out (never into a neighbour they did not already touch),
  // then gaps (or overlaps) under the threshold closed where the bias says, then edges within N frames of a shot cut
  // snapped to it. Or shift them all. One undo step.
  function capTiming(shift) {
    const v = CE.subsForm, sel = capSels(), T = capOrder().filter(c => !v.sel || sel.includes(c)), fr = ms => Math.round(ms * CE.hz / 1000);
    if (!T.length) { ceMsg('no subtitles to change', true); return; }
    const lab = shift ? `shifted ${T.length} subtitles by ${v.shF} frames` : `timing of ${T.length} subtitles`;
    ceEdit(lab, () => {
      const R = T.map(c => [c.f, c.f1]);
      if (shift) {
        const k = Math.round(v.shF); if (!k) return false;
        const lo = Math.min(...R.map(q => q[0])), hi = Math.max(...R.map(q => q[1])), kk = Math.max(-lo, Math.min(CE.L - hi, k));
        R.forEach(q => { q[0] += kk; q[1] += kk; });
      } else {
        const O = R.map(q => q.slice());
        R.forEach((q, i) => {
          if (v.li) q[0] = Math.max(0, i > 0 && O[i - 1][1] <= O[i][0] ? Math.max(O[i - 1][1], q[0] - fr(v.liMs)) : q[0] - fr(v.liMs));
          if (v.lo) q[1] = Math.min(CE.L, i + 1 < R.length && O[i + 1][0] >= O[i][1] ? Math.min(O[i + 1][0], q[1] + fr(v.loMs)) : q[1] + fr(v.loMs));
        });
        if (v.ct) for (let i = 0; i + 1 < R.length; i++) {
          const a = R[i], b = R[i + 1], g = b[0] - a[1];
          if (g !== 0 && Math.abs(g) <= fr(v.ctMs)) { const m = v.bias === 'end' ? b[0] : v.bias === 'start' ? a[1] : Math.round((a[1] + b[0]) / 2); a[1] = m; b[0] = m; }
        }
        if (v.sn) { const cuts = CE.doc.shots.map(s => s.start).filter(x => x > 0); R.forEach(q => { for (const j of [0, 1]) { const c = cuts.find(x => Math.abs(x - q[j]) <= v.snF); if (c !== undefined) q[j] = c; } }); }
      }
      let ch = 0;
      T.forEach((c, i) => { const [f, f1] = R[i]; if (f1 > f && (f !== c.f || f1 !== c.f1)) { capSet(c, f, f1 - f - 1); ch++; } });
      return ch ? `${lab}: ${ch} changed` : false;
    }) || ceMsg('nothing to change', true);
  }
  function ceCapEdge(which) {
    const it = capSel();
    if (!it) { ceMsg('select a subtitle first ([ / ] set its start / end at the playhead)', true); return; }
    if (which === 'start') {
      if (CE.f >= it.f1) { ceMsg(`the playhead (${CE.f}) is past the subtitle's last frame (${it.f1 - 1})`, true); return; }
      const f1 = it.f1, f = CE.f;
      ceEdit(`subtitle starts at ${f}`, () => { if (f === it.f) return false; capSet(it, f, f1 - f - 1); return true; });
    } else {
      if (CE.f < it.f) { ceMsg(`the playhead (${CE.f}) is before the subtitle's start (${it.f})`, true); return; }
      const f = CE.f;
      ceEdit(`subtitle ends at ${f}`, () => { if (f === it.f1 - 1) return false; capSet(it, it.f, f - it.f); return true; });
    }
  }
  // Voice-line waveforms (user 2026-10-13: "I also need voicelines waveform to match better"): audio/XA_t_c.wav read
  // once, peaks and RMS in 5 ms bins, and the speech in it: RMS smoothed over 20 ms above max(0.003, -30 dB of the
  // line's loudest: the alley lines' words decay to about -30 dB, a tenth cut them short), gaps under 0.15 s closed,
  // runs under 0.08 s dropped. Speech edges are subtitle snap points, the
  // speech shows as a yellow strip under the waveform and under the subtitles, and "Fit to the speech" uses it. Audio
  // second t plays on frame f + t * CE.hz (ceXa); what lies past the game's cut-off (op 0x63's a2 VBlanks) is grey and
  // is not speech, the game never plays it.
  const WAVE = {}, WAVE_HZ = 200;
  function waveGet(t, c) {
    const k = t + '_' + c;
    if (WAVE[k]) return WAVE[k];
    const w = WAVE[k] = {st: 'load', pk: [], seg: [], dur: 0, max: 0};
    fetch(`audio/XA_${k}.wav`).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
      .then(b => new OfflineAudioContext(1, 2, 44100).decodeAudioData(b))
      .then(buf => { Object.assign(w, waveScan(buf), {st: 'ok'}); if (CE.on) { ceDraw(); if (CE.sel.type === 'item') ceProps(); } })
      .catch(() => { w.st = 'err'; if (CE.on) ceDraw(); });
    return w;
  }
  function waveScan(buf) {
    const sr = buf.sampleRate, n = Math.ceil(buf.length * WAVE_HZ / sr), pk = new Float32Array(n), rms = new Float32Array(n), ch = [];
    for (let i = 0; i < buf.numberOfChannels; i++) ch.push(buf.getChannelData(i));
    let max = 0, rmax = 0;
    for (let b = 0; b < n; b++) {
      const s0 = Math.floor(b * sr / WAVE_HZ), s1 = Math.min(buf.length, Math.floor((b + 1) * sr / WAVE_HZ));
      let p = 0, q = 0;
      for (let i = s0; i < s1; i++) { let v = 0; for (const x of ch) v += x[i]; v /= ch.length; if (Math.abs(v) > p) p = Math.abs(v); q += v * v; }
      pk[b] = p; rms[b] = Math.sqrt(q / Math.max(1, s1 - s0));
      if (p > max) max = p; if (rms[b] > rmax) rmax = rms[b];
    }
    const thr = Math.max(0.003, 0.03 * rmax), on = b => { let a = 0, m = 0; for (let j = b - 2; j <= b + 1; j++) if (j >= 0 && j < n) { a += rms[j]; m++; } return a / m > thr; };
    const runs = [];
    for (let b = 0, a = -1; b <= n; b++) { const o = b < n && on(b); if (o && a < 0) a = b; else if (!o && a >= 0) { runs.push([a, b]); a = -1; } }
    const mg = [];
    for (const r of runs) { const l = mg[mg.length - 1]; if (l && r[0] - l[1] < 0.15 * WAVE_HZ) l[1] = r[1]; else mg.push(r.slice()); }
    return {pk, max, dur: buf.length / sr, seg: mg.filter(r => r[1] - r[0] >= 0.08 * WAVE_HZ).map(r => [r[0] / WAVE_HZ, r[1] / WAVE_HZ])};
  }
  // a voice line's speech as frame ranges [f0, f1), cut at the game's cut-off (none until its wav is read)
  function voiceSpeech(x) {
    const w = waveGet(x.a[0], x.a[1]), fe = x.f + xaFrames(x.a[2]);
    if (w.st !== 'ok') return [];
    return w.seg.map(([a, b]) => [x.f + Math.round(a * CE.hz), Math.min(fe, x.f + Math.round(b * CE.hz))]).filter(q => q[1] > q[0]);
  }
  // the speech a caption overlaps, over every voice line: [first start, last end), or null
  function capSpeech(it) {
    const s = [];
    for (const x of CE.doc.audio) if (x.kind === 'xa') for (const q of voiceSpeech(x)) if (q[1] > it.f && q[0] < it.f1) s.push(q);
    return s.length ? [Math.min(...s.map(q => q[0])), Math.max(...s.map(q => q[1]))] : null;
  }
  // a voice line on the tall Voice track: the waveform (5 ms peaks, scaled to the line's loudest) over the frames it plays,
  // grey past the game's cut-off, the speech as a yellow strip at the foot
  function ceVoiceBar(g, it, y, th, W) {
    const fe = it.f + xaFrames(it.a[2]), w = waveGet(it.a[0], it.a[1]), x0 = fx2(it.f), x1 = Math.max(x0 + 2, fx2(fe));
    g.fillStyle = '#2980b930'; g.fillRect(x0, y + 2, x1 - x0, th - 4);
    g.fillStyle = '#2980b9'; g.fillRect(x0, y + 2, Math.min(2, x1 - x0), th - 4);
    if (w.st === 'ok') {
      const mid = y + 14 + (th - 20) / 2, amp = (th - 22) / 2, k = 1 / (w.max || 1);
      const c0 = Math.max(HW, Math.floor(x0)), c1 = Math.min(W, Math.ceil(fx2(it.f + w.dur * CE.hz)));
      let col = null;
      for (let c = c0; c < c1; c++) {
        const t0 = (xf(c) - it.f) / CE.hz, t1 = (xf(c + 1) - it.f) / CE.hz;
        const b0 = Math.max(0, Math.floor(t0 * WAVE_HZ)), b1 = Math.min(w.pk.length, Math.max(b0 + 1, Math.ceil(t1 * WAVE_HZ)));
        let p = 0;
        for (let b = b0; b < b1; b++) if (w.pk[b] > p) p = w.pk[b];
        const h = Math.max(0.5, p * k * amp), cc = xf(c) < fe ? '#7fc4f0' : '#5c6470';
        if (cc !== col) g.fillStyle = col = cc;
        g.fillRect(c, mid - h, 1, 2 * h);
      }
      g.fillStyle = '#f5c96b';
      for (const [a, b] of voiceSpeech(it)) g.fillRect(fx2(a), y + th - 5, Math.max(1, (b - a) * CE.zoom), 3);
    }
    g.fillStyle = '#fff'; g.fillText(`XA ${it.a[0]}/${it.a[1]}${w.st === 'load' ? ' · reading' : w.st === 'err' ? ' · no wav' : ''}`, Math.max(x0, HW) + 4, y + 9);
    return [x0, x1];
  }
  // Subtitle text (user 2026-10-13: "I can't edit subs text"): typed in Properties, drawn in the EU font as it is typed
  // (CE.capPrev), one undo step when the box is left (Ctrl+Enter: done, Esc: drop the typing). The game's own text is the
  // EU message decoded (msgDecode: exact both ways); typing it back, or "Game text", drops the edit.
  const capGame = it => (typeof MSG !== 'undefined' && MSG.data && (MSG.data.rooms[CE.rm.stage + '_' + CE.rm.room] || [])[it.msg]) || null;
  const capTextOf = it => typeof it.txt === 'string' ? it.txt : capGame(it) && typeof msgDecode === 'function' ? msgDecode(capGame(it)) : (it.text || '');
  function capTextNote(v, it) {
    const e = msgEncode(v), lines = v.split('\n'), P = Math.max(1, Math.ceil(lines.length / 2)), out = [];
    const long = lines.map((l, i) => [i + 1, msgEncode(l).codes.filter(w => w < 0xF000).length]).filter(q => q[1] > 40);
    if (e.bad.length) out.push(`<span class="warn">not in the game's font, left out: ${esc(e.bad.join(' '))}</span>`);
    if (long.length) out.push(`<span class="warn">line ${long.map(q => `${q[0]} (${q[1]} glyphs)`).join(', ')}: over 40, wider than the screen</span>`);
    out.push(`${lines.length} line${lines.length > 1 ? 's' : ''}, ${P} page${P > 1 ? 's' : ''} of two lines${P > 1 && !it.pg ? `, turned every ${((it.n + 1) / P / CE.hz).toFixed(2)} s` : ''}`);
    out.push('Enter: done + next subtitle · Shift+Enter: new line · Ctrl+Enter: done · Esc: drop the typing · " opens or closes by its place · ⁉ is the game\'s !? glyph · {L1} {R1} {L2} {R2} {CROSS} {CIRCLE} {SQUARE} {TRIANGLE}: pad buttons');
    return out.join('<br>');
  }
  function capText(it, v) {     // v null: back to the game's text
    const g = capGame(it), game = v === null || (g ? JSON.stringify(msgEncode(v).codes) === JSON.stringify(g) : v === (CE.rm.texts || [])[it.msg]);
    return ceEdit(game ? 'subtitle back to the game text' : 'subtitle text', () => {
      if (game) { if (typeof it.txt !== 'string') return false; delete it.txt; it.text = (CE.rm.texts || [])[it.msg]; }
      else { if (it.txt === v) return false; it.txt = v; it.text = v; }
      it.a = capRow(it).slice(2); return true;
    });
  }
  // the voice line under a caption: the one it overlaps most, else the next one to start
  function capVoice(it) {
    const xs = CE.doc.audio.filter(x => x.kind === 'xa').map(x => ({x, f: x.f, f1: x.f + xaFrames(x.a[2])}));
    let best = null, bo = 0;
    for (const v of xs) { const ov = Math.min(v.f1, it.f1) - Math.max(v.f, it.f); if (ov > bo) { bo = ov; best = v; } }
    return best || xs.filter(v => v.f >= it.f).sort((a, b) => a.f - b.f)[0] || null;
  }
  // Placement: drag the shown caption in the view (its glyph box, CE.capBox), in 320x240 pixels; within 3 pixels of the
  // game's own place it snaps back to it (Alt: no snap), Shift keeps to one axis. Window capture phase, so the view's
  // camera controls never see the drag.
  function capHit(e) {
    if (!CE.on || CE.game || !CE.capShown || !CE.capBox || capCv.style.display === 'none') return null;
    const R = capCv.getBoundingClientRect(), s = Math.min(R.width / 320, R.height / 240);
    if (!(s > 0)) return null;
    const gx = (e.clientX - R.left - (R.width - 320 * s) / 2) / s, gy = (e.clientY - R.top - (R.height - 240 * s) / 2) / s, b = CE.capBox;
    return gx >= b.x0 - 3 && gx <= b.x1 + 3 && gy >= b.y0 - 3 && gy <= b.y1 + 3 ? s : null;
  }
  addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const s = capHit(e);
    if (!s) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const it = CE.capShown, had = it.at ? it.at.slice() : null, a0 = had || [0, 0], x0 = e.clientX, y0 = e.clientY;
    let moved = false;
    if (!isSel(it)) { CE.sel = {type: 'item', k: 'subs', key: it}; CE.sels = []; ceOutliner(); ceProps(); ceDraw(); ceCaption(CE.f); }
    const mv = ev => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
      moved = true;
      let dx = (ev.clientX - x0) / s, dy = (ev.clientY - y0) / s;
      if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      let nx = Math.round(a0[0] + dx), ny = Math.round(a0[1] + dy);
      if (!ev.altKey) { if (Math.abs(nx) <= 3) nx = 0; if (Math.abs(ny) <= 3) ny = 0; }
      it.at = [nx, ny]; ceCaption(CE.f);
      ceMsg(`subtitle placed ${nx >= 0 ? '+' : ''}${nx}, ${ny >= 0 ? '+' : ''}${ny} px from the game's place`);
    };
    const up = ev => {
      removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true);
      if (ev) ev.stopImmediatePropagation();
      if (!moved) return;
      const fin = it.at.slice();
      if (had) it.at = had; else delete it.at;
      ceEdit('placed the subtitle', () => {
        if ((had ? had[0] === fin[0] && had[1] === fin[1] : !fin[0] && !fin[1])) return false;
        if (fin[0] || fin[1]) it.at = fin; else delete it.at;
        return true;
      }) || ceCaption(CE.f);
    };
    addEventListener('pointermove', mv, true); addEventListener('pointerup', up, true);
  }, true);
  addEventListener('pointermove', e => {         // the move cursor over the caption in the view
    if (!CE.on || e.buttons) return;
    const on = !!capHit(e);
    if (on !== !!CE.capCursor) { CE.capCursor = on; view.style.cursor = on ? 'move' : ''; }
  }, true);
  new ResizeObserver(() => { if (CE.on) ceTlSize(); }).observe(bottom);

  // ---------------------------------------------------------------- shots + thumbnails
  function ceShots() {
    shotsBox.innerHTML = '';
    const d = CE.doc, keys = d.cameras[0].keys;
    CE.thumbs = d.shots.map((s, i) => {
      const cv = el('canvas', {width: 256, height: 192});
      const ks = keys.filter(k => k.f >= s.start && k.f < s.end), kinds = [...new Set(ks.map(k => KIND_NAME[k.kind] || k.kind))];
      const m = CE.bake.frames[s.start], mode = m[13] ? 'fixed view' : ['player view', 'script camera', 'HMD camera'][m[9]];
      const card = el('div', {class: 'ceShot', title: 'Click: go to the shot. Double-click: play it.'}, [cv,
        el('div', {class: 't'}, [el('b', {}, s.name), el('span', {}, `${s.start}–${s.end - 1} · ${((s.end - s.start) / CE.hz).toFixed(1)} s`)]),
        el('div', {class: 'k'}, `${mode}${kinds.length ? ' · ' + kinds.join(', ') : ''}`)]);
      card.onclick = () => { CE.sel = {type: 'shot', i}; ceSeek(s.start); ceOutliner(); ceProps(); };
      card.ondblclick = () => { ceSeek(s.start); CE.stopAt = s.end; cePlay(); };
      shotsBox.append(card);
      return cv;
    });
  }
  // each shot drawn from its camera through the main canvas (4:3 projection, redrawn into the card), one per frame
  function ceThumbs() {
    const d = CE.doc, gen = CE.thumbGen = (CE.thumbGen || 0) + 1;
    let i = 0;
    const one = () => {
      if (!CE.on || gen !== CE.thumbGen || i >= d.shots.length) { if (CE.on && gen === CE.thumbGen) ceSeek(CE.f); return; }
      const s = d.shots[i], cv = CE.thumbs[i];
      // the frame a third in, moved to the least faded one around it
      let best = Math.min(s.end - 1, s.start + Math.floor((s.end - s.start) / 3));
      for (let f = s.start; f < s.end; f++) if (CE.bake.frames[f][8] < CE.bake.frames[best][8]) best = f;
      // saved before the seek: a quiet seek in camera view already moves the camera to the thumbnail's frame
      CE.thumbing = true;                    // cePuppet: hidden actors off, as in the camera view
      const save = {p: camera.position.clone(), u: camera.up.clone(), fov: camera.fov, asp: camera.aspect, t: controls.target.clone(), en: controls.enabled}, p = ceSeek(best, true);
      CE.thumbing = false;
      camera.aspect = 4 / 3; ceCamApply(p);
      if (window.envLightTick) envLightTick();
      if (typeof otlActors === 'function') { otlActors(); otlSweep(scene); }
      renderer.render(scene, camera);
      const g = cv.getContext('2d'); g.drawImage(renderer.domElement, 0, 0, cv.width, cv.height);
      const row = CE.bake.frames[best];
      if (row[12]) { g.fillStyle = `rgba(0,0,0,${Math.min(255, row[12]) / 255})`; g.fillRect(0, 0, cv.width, cv.height * 0.1); g.fillRect(0, cv.height * 0.9, cv.width, cv.height * 0.1); }
      if (row[8]) { g.fillStyle = `rgba(0,0,0,${row[8] / 255})`; g.fillRect(0, 0, cv.width, cv.height); }
      camera.position.copy(save.p); camera.up.copy(save.u); camera.fov = save.fov; camera.aspect = save.asp; camera.updateProjectionMatrix();
      controls.target.copy(save.t); controls.enabled = save.en;
      // the thumbnail went through the main canvas: put the scene back at the playhead and draw the view again at
      // once, or the view shows the thumbnail's shot for a frame (whichever animation callback runs last that frame
      // wins) and its actors stay posed at the thumbnail's frame until the pass ends
      ceSeek(CE.f, true);                    // actors, and the free view's frustum, back at the playhead
      if (window.envLightTick) envLightTick();
      if (typeof otlActors === 'function') { otlActors(); otlSweep(scene); }
      renderer.render(scene, camera);
      i++; requestAnimationFrame(one);
    };
    requestAnimationFrame(one);
  }

  // ---------------------------------------------------------------- outliner + properties
  function ceOutliner() {
    const d = CE.doc, s = CE.sel;
    outBox.innerHTML = '';
    const item = (txt, sel, depth, note) => {
      const on = s.type === sel.type && (sel.id === undefined || s.id === sel.id) && (sel.k === undefined || s.k === sel.k) && (sel.i === undefined || s.i === sel.i);
      const e = el('div', {class: 'it' + (on ? ' on' : ''), style: `--d:${depth}`}, [txt, note ? el('i', {}, note) : '']);
      e.onclick = () => { CE.sel = sel; ceOutliner(); ceProps(); ceDraw(); };
      outBox.append(e);
    };
    item(`🎬 ${d.title}`, {type: 'scene'}, 0, `${d.length} f`);
    item('📷 Game camera', {type: 'camera'}, 1, `${d.cameras[0].keys.length} keys`);
    d.shots.forEach((sh, i) => item(sh.name, {type: 'shot', i}, 2, `${sh.start}–${sh.end - 1}`));
    if (d.actors.length) item('Actors', {type: 'actors'}, 1, d.actors.length);
    for (const a of d.actors) item(`🧍 ${a.id} ${a.model || ''}`, {type: 'actor', id: a.id}, 2, `${a.keys.length} keys`);
    const L = [['🔊 Voice (XA)', d.audio.filter(x => x.kind === 'xa'), 'voice'], ['💬 Subtitles', d.subtitles, 'subs'], ['🔔 Sound effects', d.audio.filter(x => /^se/.test(x.kind)), 'se'],
      ['🎵 Music', d.audio.filter(x => x.kind === 'mus'), 'mus'], ['🖼 Screen', d.effects.filter(x => x.kind !== 'particles'), 'screen'], ['✨ Particles', d.effects.filter(x => x.kind === 'particles'), 'fx'],
      ['📦 Room objects', d.objects, 'objects'], ['⚑ Events', d.events, 'events']];
    for (const [n, items, k] of L) if (items.length) item(n, {type: 'list', k}, 1, items.length);
    item('🎞 Reference video', {type: 'ref'}, 1, CE.ref.src ? CE.ref.name : 'none');
  }
  const ARGN = {set: ['x', 'y', 'z', 'look x', 'look y', 'look z'], mv: ['op', 'x', 'y', 'z', 'look x', 'look y', 'look z', 'steps'], la0: ['look x', 'look y', 'look z'],
    la: ['steps'], rot: ['d pitch', 'd yaw'], mv2: ['x', 'y', 'z', 'steps', 'd pitch', 'd yaw'], at: ['look x', 'look y', 'look z']};
  const OPOF = {set: '0x3B', mv: '0x3C / 0x3E / 0x5F / 0x60', la0: '0x3D', la: '0x3D', rot: '0x3F', mv2: '0x40 / 0x41', at: '0x67'};
  function tbl(rows) { return '<table>' + rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v}</td></tr>`).join('') + '</table>'; }
  function ceProps() {
    if (CE.taFocus && CE.taFocus === CE.sel.key && document.activeElement && document.activeElement.id === 'ceCpTx') return;
    ceSubsGrid();
    const d = CE.doc, s = CE.sel;
    let h = '';
    if (s.type === 'actors') {
      const models = (typeof catIndex !== 'undefined' ? catIndex : []).filter(m => /^(EV|OBJ)_/.test(m.id) && m.clips > 0);
      const lab = id => esc(typeof nameOf === 'function' && nameOf(id) ? `${id} · ${nameOf(id)}` : id);
      h = `<div class="note">Add an actor, any model: it stands at the point the view looks at (the screen centre on the room), facing the camera, from the playhead (frame ${CE.f}).</div>
        <table><tr><td>model</td><td><select id="ceAddM" style="width:100%">${models.map(m => `<option value="${m.id}"${m.id === CE.lastModel ? ' selected' : ''}>${lab(m.id)} (${m.clips} clips)</option>`).join('')}</select></td></tr>
        <tr><td>clip</td><td><input type="number" id="ceAddC" value="0" min="0" style="width:60px"></td></tr></table>
        <button class="cebtn" id="ceAddBtn">+ Add at the view target</button>
        <div class="hd" style="margin:8px -8px 4px">Room actors (spawn group ${d.game.group || 0})</div>
        <table>${CE.snap.filter(x => !x.a.ceCast).map(x => `<tr><td>${x.a.id} ${esc(x.a.meta.id)}</td><td><button class="cebtn" data-key="${x.a.id}">+ key here</button>
          <label style="font-size:11px"><input type="checkbox" data-hide="${x.a.id}"${(d.hide || []).includes(x.a.id) ? ' checked' : ''}> hide</label></td></tr>`).join('') || '<tr><td>none loaded</td><td></td></tr>'}</table>
        <div class="note">"+ key here" starts keying a room actor from its spawn state. "hide" keeps it out of this document (the puppet preview; a remake's own list).</div>`;
    } else if (s.type === 'scene') {
      const g = d.game, rk = d.remake;
      if (rk) h = tbl([['remake of', rk.mov ? `${rk.mov} (${CE.fmvShots && CE.fmvShots[rk.mov] ? CE.fmvShots[rk.mov].dur + ' s' : '?'})` : 'edited copy of the game scene'],
        ['room', `${d.source.stage}/${d.source.room}, the scene of entry ${d.source.entry}${rk.mov ? `, movie cue at frame ${rk.at}` : ''}`],
        ['cast', (d.cast || []).map(c => `${c.spawn} ${esc(c.model)}`).join(', ') || '–'], ['hidden room actors', (d.hide || []).join(', ') || '–'],
        ['camera keys', d.cameras[0].keys.length], ['file', `cutscenes/remake/${esc(d.id)}.cut.json${CE.dirty ? ' (not saved)' : ''}`]]) + '<div class="hd" style="margin:8px -8px 4px">Game scene</div>';
      h += tbl([['scene', esc(d.title)], ['source', `${esc(d.source.file)} · entry ${d.source.entry} @0x${d.source.pc.toString(16)}`], ['length', `${d.length} frames · ${(d.length / CE.hz).toFixed(2)} s at ${CE.hz.toFixed(1)} fps (the room's game rate)`],
        ['starts from', g.from_player ? `the player's pose (arrival point ${g.start ? g.start.slice(0, 3).join(', ') : '?'})` : 'its own camera'], ['spawn group', g.group || 0],
        ['assumes', esc(JSON.stringify(g.assumes || []))], ['waits', esc(JSON.stringify(g.waits || []))], ['instant ops', (g.other || []).map(o => '0x' + o.toString(16)).join(' ') || '–'],
        ['shots', d.shots.length], ['actors', d.actors.length], ['document', rk ? 'authored in the editor' : CE.exact ? '<span style="color:#8fe0a8">plays back the bake exactly (cutToScene = roomscript bake)</span>' : '<span style="color:#f88">differs from the bake</span>']]);
      h += '<div class="note">Puppet preview: the clock is held and every frame is posed from the document. The AI, room-object animations and stage hooks run only in "Play as game".</div>';
    } else if (s.type === 'camera') {
      const k = d.cameras[0].keys, by = {};
      k.forEach(x => by[x.kind] = (by[x.kind] || 0) + 1);
      const p = ceCamAt(CE.f), row = CE.bake.frames[CE.f];
      h = tbl([['camera', 'Game camera (script)'], ['keys', Object.entries(by).map(([a, b]) => `${KIND_NAME[a]} ${b}`).join(', ')], ['frame', CE.f], ['mode', p.mode],
        ['position', row.slice(0, 3).join(', ')], ['pitch / yaw', `${row[3]} / ${row[4]} (${(row[3] * 360 / 4096).toFixed(1)}° / ${(row[4] * 360 / 4096).toFixed(1)}°)`],
        ['head offset', row.slice(5, 8).join(', ')], ['projection h', `${p.h} (${p.fov.toFixed(1)}° vertical)`], ['fade / letterbox', `${row[8]} / ${row[12] || 0}`],
        ['fixed view', row[13] ? esc(JSON.stringify(row[13])) : '–']]);
      h += '<div class="note">Script cameras carry position, pitch and yaw only: no roll, no field of view. Zoom and roll exist only in a room object\'s HMD camera block (op 0x46).</div>';
    } else if (s.type === 'camkey') {
      const k = s.key, n = ARGN[k.kind] || [];
      const inp = (id, v, w = 70) => `<input type="number" id="${id}" value="${v}" style="width:${w}px">`;
      h = tbl([['key', `${KIND_NAME[k.kind]} (${k.kind}, op ${OPOF[k.kind] || '?'})`], ['frame', `${inp('ceCkF', k.f)}${k.cnt > 1 ? ` – ${k.f + k.cnt - 1} (${k.cnt} frames)` : ''}`],
        ...k.a.map((v, i) => [n[i] || `arg ${i}`, n[i] === 'op' ? '0x' + v.toString(16) : inp('ceCkA' + i, v)])]);
      if (k.kind === 'set' || (k.kind === 'mv' && k.a.length === 8)) h += `<button class="cebtn" id="ceCkView" title="The key's position and look from the view (Pilot or the free view)">Set from the view</button>`;
      h += '<div class="note">A move\'s steps are its frames: changing them changes where the next key starts. Keys stay in frame order.</div>';
    } else if (s.type === 'shot') {
      const sh = d.shots[s.i], ks = d.cameras[0].keys.filter(k => k.f >= sh.start && k.f < sh.end);
      h = tbl([['shot', sh.name], ['frames', `${sh.start} – ${sh.end - 1} (${sh.end - sh.start}, ${((sh.end - sh.start) / CE.hz).toFixed(2)} s)`],
        ['camera keys', ks.map(k => `${k.f}: ${KIND_NAME[k.kind]}${k.cnt > 1 ? ' ×' + k.cnt : ''}`).join('<br>') || '–']]);
      h += '<div class="note">Shots are split at a 0x3B cut, a camera mode / object / fixed-view change, or a jump of more than 400 units.</div>';
    } else if (s.type === 'actor' || s.type === 'akey' || s.type === 'wake') {
      const a = d.actors.find(x => x.id === s.id), live = CE.snap.find(x => x.a.id === a.spawn);
      h = tbl([['actor', `${a.id} · spawn id ${a.spawn}`], ['model', esc(a.model || '?')], ['in the room', live ? 'loaded' : '<span style="color:#f88">not in this spawn group</span>'],
        ['keys', a.keys.length], ['wakes (0x33)', a.wakes.map(w => `${w.f}: ${w.on ? 'on' : 'off'}`).join(', ') || '–'], ['hold (0x2B/0x2C)', a.hold.map(w => `${w.f}: ${w.on ? 'hold' : 'free'}`).join(', ') || '–']]);
      const inp = (id, v, w = 64) => `<input type="number" id="${id}" value="${v}" style="width:${w}px">`;
      if (s.type === 'akey') {
        const k = s.key, clips = live ? live.a.meta.clips.filter(c => c.frames) : [];
        const csel = clips.length ? `<select id="ceAkC">${clips.map(c => `<option value="${c.clip}"${c.clip === k.clip ? ' selected' : ''}>${c.clip} (${c.frames} f)</option>`).join('')}${clips.some(c => c.clip === k.clip) ? '' : `<option selected value="${k.clip}">${k.clip} (not in the model)</option>`}</select>` : inp('ceAkC', k.clip);
        h += '<div class="hd" style="margin:8px -8px 4px">Key</div>' + tbl([['frame', inp('ceAkF', k.f)], ['position', `${inp('ceAkX', k.pos[0])} ${inp('ceAkY', k.pos[1])} ${inp('ceAkZ', k.pos[2])}`],
          ['yaw', `${inp('ceAkW', k.yaw)} (${(k.yaw * 360 / 4096).toFixed(1)}°)`], ['clip', csel],
          ['clip frame', `<input type="number" id="ceAkCf" value="${k.cframe ?? ''}" min="0" placeholder="–" style="width:64px"> start the clip here at this frame (remake only; empty = the game's rule)`],
          ['scale', `<input type="number" id="ceAkSc" value="${k.scale ?? 1}" step="0.05" min="0.05" style="width:64px"> (remake only; 1 = the game's size)`],
          ['tilt', `${inp('ceAkTx', (k.tilt || [0, 0])[0])} ${inp('ceAkTz', (k.tilt || [0, 0])[1])} x / z after the yaw, 4096 = 360° (remake only)`],
          ['pose', `<input type="text" id="ceAkP" value='${esc(k.pose ? JSON.stringify(k.pose) : '')}' placeholder='{"5": [rx, ry, rz]}' style="width:100%"><br>per coordinate turns in its own axes, 4096 = 360° (remake only)`],
          ['once', `<label><input type="checkbox" id="ceAkO"${k.once === 1 ? ' checked' : ''}> holds its last frame</label>`], ['shown', `<label><input type="checkbox" id="ceAkS"${k.show ? ' checked' : ''}> (else see-through in the viewer)</label>`]]);
        h += `<button class="cebtn" id="ceAkAim" title="Move this key to the point the view looks at">Place at the view target</button> <button class="cebtn" id="ceAkFace">Face the camera</button>`;
      } else h += '<div class="hd" style="margin:8px -8px 4px">Keys</div>' + tbl(a.keys.map(k => [`f ${k.f}`, `clip ${k.clip} · ${k.pos.join(', ')} · yaw ${k.yaw}`]));
      h += ` <button class="cebtn" id="ceAkAdd" title="A key at the playhead carrying the actor's state there">+ Key at the playhead (${CE.f})</button>`;
      h += ` <button class="cebtn" id="ceAkPw" title="Joint sliders for this actor's pose keys in a second window, next to the movie frame, while this view shows the shot">Pose window</button>`;
      h += ` <button class="cebtn${BLK.on ? ' on' : ''}" id="ceAkBl" title="Pose this actor in Blender (tools/blender/res_cutscene_link.py running there): turning bones there writes this frame's key here">Blender link${BLK.on ? ': on' : ''}</button>`;
      if ((d.cast || []).some(c => c.spawn === a.spawn)) h += ` <button class="cebtn" id="ceAkRm">Remove from the cast</button>`;
    } else if (s.type === 'item' || s.type === 'list') {
      const it = s.key;
      if (it && it.kind === 'cap') {
        const inp = (id, v, w = 64) => `<input type="number" id="${id}" value="${v}" style="width:${w}px">`, v = capVoice(it), at = it.at || [0, 0];
        const sp = capSpeech(it), tx = capTextOf(it), ed = typeof it.txt === 'string';
        h = tbl([['subtitle', `message ${it.msg}${ed ? ' · text edited' : ''}`], ['start', inp('ceCpF', it.f)], ['last frame', inp('ceCpE', it.f1 - 1)],
          ['length', `${inp('ceCpN', it.n + 1)} frames · ${((it.n + 1) / CE.hz).toFixed(2)} s · ${capCps(it).toFixed(0)} letters/s`],
          ['placement', `x ${inp('ceCpX', at[0], 52)} y ${inp('ceCpY', at[1], 52)} px (of 320 x 240) from the game's place`],
          ['voice line', v ? `XA ${v.x.a[0]}/${v.x.a[1]}: ${v.f} – ${v.f1 - 1}` : '–'], ['speech under it', sp ? `${sp[0]} – ${sp[1] - 1}` : '–'],
          ['game op', `x ${it.x}, y ${it.y}: the JP vertical layout's anchor; the EU game centres the text and ignores it`],
          ...(it.pg ? [['pages', `turn on the clock of the caption it was split from (${it.pg[0]} of ${it.pg[1] + 1} frames run)`]] : [])]) +
          `<textarea id="ceCpTx" class="cetx" rows="${Math.max(3, Math.min(10, tx.split('\n').length + 1))}" spellcheck="false">\n${esc(tx)}</textarea>` +
          `<div class="note" id="ceCpW">${capTextNote(tx, it)}</div>` +
          `<button class="cebtn" id="ceCpTg"${ed ? '' : ' disabled'} title="Message ${it.msg} as the game has it">Game text</button> ` +
          `<button class="cebtn" id="ceCpS" title="[">[ Start at the playhead</button> <button class="cebtn" id="ceCpT" title="]">] End at the playhead</button> ` +
          `<button class="cebtn" id="ceCpV"${v ? '' : ' disabled'} title="Start and end with the voice line under it">Fit to the voice</button> ` +
          `<button class="cebtn" id="ceCpSp"${sp ? '' : ' disabled'} title="Start and end with the speech it overlaps (the yellow strip under the voice waveform)">Fit to the speech</button> <button class="cebtn" id="ceCpR"${at[0] || at[1] ? '' : ' disabled'}>Reset the place</button> ` +
          `<button class="cebtn" id="ceCpG">Go to its start</button>` +
          `<div class="note">Timeline: drag the bar to move it, its ends to trim (snaps to the playhead, voice lines and their speech, subtitles and shot cuts; Alt: no snap; double-click: go to its start). View: drag the text to place it (Shift: one axis, Alt: no snap). [ / ] set the start / end at the playhead.</div>`;
      }
      else if (it && it.kind === 'xa') h = tbl([['voice', `XA track ${it.a[0]} channel ${it.a[1]} (op 0x63)`], ['frames', `${it.f} – ${it.f + xaFrames(it.a[2])} (${it.a[2]} VBlanks)`], ['file', `audio/XA_${it.a[0]}_${it.a[1]}.wav`]]) +
        `<button class="cebtn" onclick="new Audio('audio/XA_${it.a[0]}_${it.a[1]}.wav').play()">▶ listen</button>`;
      else if (it) h = tbl([['kind', it.kind], ['frame', it.f], ['args', esc(JSON.stringify(it.a || [it.op, it.rec, ...(it.pos || [])]))]]);
      else {
        const lists = {voice: d.audio.filter(x => x.kind === 'xa'), subs: d.subtitles, se: d.audio.filter(x => /^se/.test(x.kind)), mus: d.audio.filter(x => x.kind === 'mus'),
          screen: d.effects.filter(x => x.kind !== 'particles'), fx: d.effects.filter(x => x.kind === 'particles'), objects: d.objects, events: d.events}[s.k] || [];
        h = tbl(lists.map(x => [`f ${x.f}`, esc(x.kind === 'cap' ? (x.text || '').replace(/\n/g, ' ') : x.kind + ' ' + JSON.stringify(x.a || [x.op, x.rec]))]));
      }
    } else if (s.type === 'face' || s.type === 'faceauto') {
      const o = s.key, who = s.id || (o && o.who) || 'ark', emos = Object.keys(FACE_EMO), fs = (d.faces || []).filter(q => (q.who || 'ark') === who);
      h = `<div class="note">NOT THE GAME: ${esc(ceFaceName(who))}'s animated face. Faint bars are the expressions the lines carry (faces/lines.json, eased in over 10 frames and out over 15); an orange bar here overrides them for its frames. The mouth and blinks are not keyed: the voice and the blink schedule drive them.</div>`;
      if (s.type === 'faceauto') h += `<table><tr><td>line</td><td>XA ${esc(o.key.replace('_', '/'))}</td></tr><tr><td>expression</td><td>${esc(o.emo)} ${o.k}</td></tr><tr><td>frames</td><td>${o.f0} – ${o.f1 - 1}</td></tr></table>
        <button class="cebtn" id="ceFaceOv">Override this span</button>`;
      else if (o) h += `<table><tr><td>expression</td><td><select id="ceFaceE">${emos.map(e => `<option${e === o.emo ? ' selected' : ''}>${e}</option>`).join('')}</select></td></tr>
        <tr><td>strength</td><td><input type="range" id="ceFaceK" min="0" max="1" step="0.1" value="${o.k === undefined ? 1 : o.k}" style="width:70%"> ${o.k === undefined ? 1 : o.k}</td></tr>
        <tr><td>from frame</td><td><input type="number" id="ceFaceF" value="${o.f}" style="width:70px"> <button class="cebtn" id="ceFaceFh">here</button></td></tr>
        <tr><td>to frame</td><td><input type="number" id="ceFaceF1" value="${o.f1}" style="width:70px"> <button class="cebtn" id="ceFaceF1h">here</button></td></tr></table>
        <button class="cebtn" id="ceFaceDel">Delete</button>`;
      else h += `<button class="cebtn" id="ceFaceAdd">+ Expression at the playhead (frame ${CE.f})</button>` +
        tbl(fs.map(q => [`f ${q.f} – ${q.f1 - 1}`, esc(`${q.emo} ${q.k === undefined ? 1 : q.k}`)]));
    } else if (s.type === 'ref') {
      const r = CE.ref, mv = ['MOV_0', 'MOV_1', 'MOV_2', 'MOV_3', 'MOV_4', 'MOV_5', 'MOV_6', 'MOV_7', 'MOV_8', 'MOV_9', 'CAPCOM30'];
      h = `<div class="note">A video over the view for matching shots to footage. Drop a video file on the window, or pick one of the game's movies.</div>
        <table><tr><td>source</td><td><select id="ceRefSel"><option value="">none</option><option value="file">local file…</option>${mv.map(m => `<option value="${m}"${r.name === m ? ' selected' : ''}>game movie ${m}</option>`).join('')}${r.src && !mv.includes(r.name) ? `<option value="cur" selected>${esc(r.name)}</option>` : ''}</select></td></tr>
        <tr><td>show</td><td><input type="checkbox" id="ceRefShow"${r.show ? ' checked' : ''}></td></tr>
        <tr><td>opacity</td><td><input type="range" id="ceRefOp" min="0" max="1" step="0.01" value="${r.op}" style="width:100%"></td></tr>
        <tr><td>blend</td><td><select id="ceRefBl">${['normal', 'difference', 'screen', 'multiply', 'overlay'].map(b => `<option${r.blend === b ? ' selected' : ''}>${b}</option>`).join('')}</select></td></tr>
        <tr><td>fit</td><td><select id="ceRefFit">${['contain', 'stretch', 'cover'].map(b => `<option${r.fit === b ? ' selected' : ''}>${b}</option>`).join('')}</select></td></tr>
        <tr><td>starts at frame</td><td><input type="number" id="ceRefOff" value="${r.off}" style="width:80px"> <button class="cebtn" id="ceRefHere">here</button></td></tr>
        <tr><td>frames per second</td><td><input type="number" id="ceRefFps" value="${r.fps || ''}" placeholder="${CE.hz.toFixed(1)} (scene)" style="width:80px"></td></tr>
        <tr><td>video time</td><td>${r.src ? ((CE.f - r.off) / ceRefFps()).toFixed(3) + ' s' + (refVid.duration ? ` of ${refVid.duration.toFixed(2)}` : '') : '–'}</td></tr></table>
        <div class="note">"difference" shows only what differs: a matched frame goes black. The movie's own shot cuts (tools/fmv_shots.py) show as red marks on its timeline track.</div>`;
    }
    propBox.innerHTML = h;
    if (CE.bake) ceCaption(CE.f);           // the selected caption's box follows the selection
    const on = (id, ev, fn) => { const e = $(id); if (e) e[ev] = fn; };
    const num = id => Math.round(+$(id).value || 0);
    const pick = q => { CE.sel = q; CE.sels = []; ceOutliner(); ceProps(); ceDraw(); };
    if (s.type === 'actors') {
      on('ceAddBtn', 'onclick', () => { const m = $('ceAddM').value; if (!m) return; CE.lastModel = m; ceAddCast(m, num('ceAddC')); });
      propBox.querySelectorAll('[data-key]').forEach(b => b.onclick = () => {
        const id = +b.dataset.key, x = CE.snap.find(q => q.a.id === id);
        if (!x) return;
        let k = null;
        ceActorEdit(`key on ${id} at ${CE.f}`, () => (k = cutActorKey(CE.doc, id, CE.f, ceSpawnState(x.a))) ? `key on actor ${id} at frame ${CE.f}` : false);
        const A = CE.doc.actors.find(q => q.spawn === id);
        if (A && k) pick({type: 'akey', id: A.id, key: k});
      });
      propBox.querySelectorAll('[data-hide]').forEach(c => c.onchange = () => {
        const id = +c.dataset.hide;
        ceActorEdit(`${c.checked ? 'hide' : 'show'} actor ${id}`, () => { const H = CE.doc.hide = (CE.doc.hide || []).filter(x => x !== id); if (c.checked) H.push(id); });
      });
    }
    if (s.type === 'akey' || s.type === 'actor' || s.type === 'wake') {
      const A = d.actors.find(x => x.id === s.id), k = s.key, live = CE.snap.find(x => x.a.id === A.spawn);
      const set = (lab, fn) => ceActorEdit(`${A.id} ${lab}`, fn);
      if (s.type === 'akey') {
        on('ceAkF', 'onchange', () => set('key frame', () => { k.f = Math.max(0, Math.min(d.length - 1, num('ceAkF'))); A.keys.sort((a, b) => a.f - b.f); }));
        ['X', 'Y', 'Z'].forEach((c, i) => on('ceAk' + c, 'onchange', () => set('position', () => { k.pos[i] = num('ceAk' + c); })));
        on('ceAkW', 'onchange', () => set('yaw', () => { k.yaw = num('ceAkW') & 4095; }));
        on('ceAkSc', 'onchange', () => set('scale', () => { const v = +$('ceAkSc').value; if (!(v > 0)) return false; if (v === 1) delete k.scale; else k.scale = v; }));
        const tilt = () => set('tilt', () => { const t = [num('ceAkTx') | 0, num('ceAkTz') | 0]; if (t[0] || t[1]) k.tilt = t; else delete k.tilt; });
        on('ceAkTx', 'onchange', tilt); on('ceAkTz', 'onchange', tilt);
        on('ceAkP', 'onchange', () => set('pose', () => {
          const t = $('ceAkP').value.trim();
          if (!t) { delete k.pose; return; }
          let v; try { v = JSON.parse(t); } catch (e) { return false; }
          if (!v || typeof v !== 'object' || Object.values(v).some(r => !Array.isArray(r) || r.length !== 3)) return false;
          const o = {};
          for (const [c, r] of Object.entries(v)) if (r.some(x => x | 0)) o[c] = r.map(x => x | 0);
          if (Object.keys(o).length) k.pose = o; else delete k.pose;
        }));
        on('ceAkC', 'onchange', () => set('clip', () => { k.clip = num('ceAkC'); }));
        on('ceAkCf', 'onchange', () => set('clip frame', () => { const t = $('ceAkCf').value.trim(); if (t === '') delete k.cframe; else if (+t >= 0) k.cframe = +t | 0; else return false; }));
        on('ceAkO', 'onchange', e => set('once', () => { k.once = e.target.checked ? 1 : 0; }));
        on('ceAkS', 'onchange', e => set('shown', () => { k.show = e.target.checked ? 1 : 0; }));
        on('ceAkAim', 'onclick', () => set('placed at the view target', () => { k.pos = ceAimPoint(); }));
        on('ceAkFace', 'onclick', () => set('faces the camera', () => { const e = w2g(camera.position); k.yaw = Math.round(Math.atan2(k.pos[0] - e[0], k.pos[2] - e[2]) * 2048 / Math.PI) & 4095; }));
      }
      on('ceAkAdd', 'onclick', () => {
        let nk = null;
        set(`key at ${CE.f}`, () => !!(nk = cutActorKey(d, A.id, CE.f, live ? ceSpawnState(live.a) : null)));
        if (nk) pick({type: 'akey', id: A.id, key: nk});
      });
      on('ceAkPw', 'onclick', cePoseWindow);
      on('ceAkBl', 'onclick', () => { ceBlender(!BLK.on, s.id); ceProps(); });
      on('ceAkRm', 'onclick', () => set('removed from the cast', () => { d.cast = d.cast.filter(c => c.spawn !== A.spawn); d.actors = d.actors.filter(x => x !== A); CE.sel = {type: 'actors'}; CE.sels = []; }));
    }
    if (s.type === 'camkey') {
      const k = s.key, K = d.cameras[0].keys, ci = CAM_CNT[k.kind];
      on('ceCkF', 'onchange', () => ceEdit('camera key frame', () => { k.f = Math.max(0, Math.min(d.length - 1, num('ceCkF'))); K.sort((a, b) => a.f - b.f); return true; }));
      k.a.forEach((v, i) => on('ceCkA' + i, 'onchange', () => ceEdit('camera key', () => { k.a[i] = num('ceCkA' + i); if (ci !== undefined && i === ci - 2) k.cnt = Math.max(1, k.a[i]); return true; })));
      on('ceCkView', 'onclick', () => ceEdit('camera key from the view', () => { const p = ceViewArgs(); if (k.kind === 'set') k.a = p; else k.a.splice(1, 6, ...p); return true; }));
    }
    if (s.type === 'item' && s.key && s.key.kind === 'cap') {
      const it = s.key;
      const time = (lab, f, n) => ceEdit(lab, () => { if (!(n >= 0) || f < 0 || f + n + 1 > CE.L || (f === it.f && n === it.n)) return false; capSet(it, f, n); return true; }) || ceProps();
      on('ceCpF', 'onchange', () => time('subtitle start', num('ceCpF'), it.f1 - num('ceCpF') - 1));
      on('ceCpE', 'onchange', () => time('subtitle end', it.f, num('ceCpE') - it.f));
      on('ceCpN', 'onchange', () => time('subtitle length', it.f, num('ceCpN') - 1));
      const place = () => ceEdit('placed the subtitle', () => { const a = [num('ceCpX'), num('ceCpY')], o = it.at || [0, 0]; if (a[0] === o[0] && a[1] === o[1]) return false; if (a[0] || a[1]) it.at = a; else delete it.at; return true; });
      on('ceCpX', 'onchange', place); on('ceCpY', 'onchange', place);
      on('ceCpS', 'onclick', () => ceCapEdge('start')); on('ceCpT', 'onclick', () => ceCapEdge('end'));
      on('ceCpV', 'onclick', () => { const v = capVoice(it); if (v) time('subtitle fitted to the voice', v.f, Math.min(CE.L, v.f1) - v.f - 1); });
      on('ceCpR', 'onclick', () => ceEdit("subtitle back in the game's place", () => { if (!it.at) return false; delete it.at; return true; }));
      on('ceCpG', 'onclick', () => ceSeek(it.f));
      on('ceCpSp', 'onclick', () => { const q = capSpeech(it); if (q) time('subtitle fitted to the speech', q[0], Math.min(CE.L, q[1]) - q[0] - 1); });
      on('ceCpTg', 'onclick', () => capText(it, null));
      const ta = $('ceCpTx');
      if (ta) {
        const typed = () => ta.value.replace(/\r/g, '');
        ta.onfocus = () => { CE.taFocus = it; if (ceCapAt(CE.f) !== it) ceSeek(it.f); };
        ta.oninput = () => { CE.capPrev = {it, txt: typed()}; ceCaption(CE.f); const w = $('ceCpW'); if (w) w.innerHTML = capTextNote(typed(), it); };
        ta.onkeydown = e => {
          e.stopPropagation();     // the viewer's own keys (WASD, G, ...) never see the typing
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ta.blur(); }
          else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const L = capOrder(), nx = L[L.indexOf(it) + 1]; ta.blur(); if (nx) capGo(nx, true); }
          else if (e.key === 'Escape') { e.preventDefault(); ta.value = capTextOf(it); CE.capPrev = null; ta.blur(); }
        };
        ta.onkeyup = e => e.stopPropagation();
        ta.onblur = () => { CE.taFocus = null; if (CE.capPrev) { CE.capPrev = null; ceCaption(CE.f); } };
        ta.onchange = () => { CE.taFocus = null; CE.capPrev = null; if (!capText(it, typed())) { ceCaption(CE.f); ceProps(); } };
      }
    }
    if (s.type === 'face' || s.type === 'faceauto') {
      const o = s.key, F = () => CE.doc.faces || (CE.doc.faces = []), who = s.id || (o && o.who) || 'ark';
      const add = (f, f1, emo, k) => { const q = {f, f1: Math.max(f + 1, f1), emo, k}; if (who !== 'ark') q.who = who; if (!ceEdit(`face: ${emo} at ${f}`, () => { F().push(q); F().sort((a, b) => a.f - b.f); return true; })) return; pick({type: 'face', id: who, key: q}); };
      on('ceFaceAdd', 'onclick', () => add(CE.f, Math.min(CE.L, CE.f + 90), 'calm', 1));
      on('ceFaceOv', 'onclick', () => add(o.f0, Math.min(CE.L, o.f1), o.emo, o.k));
      const set = (lab, fn) => ceEdit(`face ${lab}`, () => { fn(); if (o.f1 <= o.f) o.f1 = o.f + 1; return true; });
      on('ceFaceE', 'onchange', e => set(e.target.value, () => { o.emo = e.target.value; }));
      on('ceFaceK', 'onchange', e => set('strength ' + e.target.value, () => { o.k = Math.round(+e.target.value * 10) / 10; }));
      on('ceFaceF', 'onchange', () => set('start', () => { o.f = Math.max(0, num('ceFaceF')); }));
      on('ceFaceF1', 'onchange', () => set('end', () => { o.f1 = num('ceFaceF1'); }));
      on('ceFaceFh', 'onclick', () => set('start', () => { o.f = CE.f; }));
      on('ceFaceF1h', 'onclick', () => set('end', () => { o.f1 = CE.f + 1; }));
      on('ceFaceDel', 'onclick', () => { if (ceEdit('face: delete', () => { const L = F(), i = L.indexOf(o); if (i < 0) return false; L.splice(i, 1); return true; })) pick({type: 'face', id: who}); });
    }
    if (s.type === 'ref') {
      const on = (id, ev, fn) => { const e = $(id); if (e) e[ev] = fn; };
      on('ceRefSel', 'onchange', e => {
        const v = e.target.value;
        if (v === 'file') { const inp = el('input', {type: 'file', accept: 'video/*'}); inp.onchange = () => { const f = inp.files[0]; if (f) ceRefLoad(URL.createObjectURL(f), f.name); ceOutliner(); }; inp.click(); }
        else if (v === '') { CE.ref.src = ''; CE.ref.name = ''; refVid.removeAttribute('src'); ceRefApply(); ceSaveRef(); ceTracks(); ceDraw(); ceOutliner(); }
        else if (v !== 'cur') { ceRefLoad(`fmv/${v}.mp4`, v); ceOutliner(); }
      });
      on('ceRefShow', 'onchange', e => { CE.ref.show = e.target.checked; ceRefApply(); ceSaveRef(); });
      on('ceRefOp', 'oninput', e => { CE.ref.op = +e.target.value; ceRefApply(); ceSaveRef(); });
      on('ceRefBl', 'onchange', e => { CE.ref.blend = e.target.value; ceRefApply(); ceSaveRef(); });
      on('ceRefFit', 'onchange', e => { CE.ref.fit = e.target.value; ceRefApply(); ceSaveRef(); });
      on('ceRefOff', 'onchange', e => { CE.ref.off = Math.round(+e.target.value || 0); ceRefSync(CE.f); ceDraw(); ceSaveRef(); });
      on('ceRefHere', 'onclick', () => { CE.ref.off = CE.f; ceRefSync(CE.f); ceDraw(); ceSaveRef(); ceProps(); });
      on('ceRefFps', 'onchange', e => { CE.ref.fps = +e.target.value || 0; ceRefSync(CE.f); ceDraw(); ceSaveRef(); });
    }
  }
  refVid.addEventListener('loadedmetadata', () => { ceDraw(); if (CE.sel.type === 'ref') ceProps(); });

  // ---------------------------------------------------------------- editing: select, split at the playhead, delete, undo
  // (phase 2 starts here; user, 2026-10-12: "a cut button ... select the cutscene elements and cut them or split them at
  // the line"). Every split is lossless: the scene plays the same until one half is changed.
  //   camera move (a stepped op): two keys, the second one the same op with its count lowered by the frames already run
  //   actor clip (a key to the next): a key at the playhead with the same place and clip (actorSet keeps a running clip)
  //   subtitle: two captions of the same message; screen box / still: the second starts at the level / place reached
  //   shot: two shots (a marker; the camera is unchanged until a key is added)
  // Not splittable in the game's form: a voice line (op 0x63 starts an XA track at its beginning) and an FMV (op 0x24).
  function isSel(k) { return CE.sel.key === k || CE.sels.some(q => q.key === k); }
  function ceMsg(t, bad) { msgEl.textContent = t; msgEl.style.color = bad ? '#f99' : ''; }
  function ceBadge() {
    const d = CE.doc, rk = d && d.remake;
    const [txt, on] = rk ? [`${rk.mov ? 'remake ' + rk.mov : 'edited copy'} · ${CE.dirty ? 'not saved' : 'saved'}`, CE.dirty] : CE.exact ? ['game scene · document = bake', false] : ['edited · viewer only, not saved', true];
    badge.textContent = txt;
    badge.style.background = on ? '#3b2f14' : rk ? '#1f2f4a' : ''; badge.style.color = on ? '#f5c96b' : rk ? '#9cc4f5' : ''; badge.style.borderColor = on ? '#7a5c1e' : rk ? '#2e4f7a' : '';
  }
  function ceRebuild(label) {
    CE.bake = cutToScene(JSON.parse(JSON.stringify(CE.doc)));
    CE.L = CE.bake.frames.length; CE.f = Math.min(CE.f, CE.L - 1);
    CE.exact = !CE.doc.remake && Object.keys(CE.scene).every(k => JSON.stringify(CE.scene[k]) === JSON.stringify(CE.bake[k]));
    CE.dirty = true; ceBadge();
    CE.aexAt = -1;
    ceTracks(); ceOutliner(); ceShots(); CE.subsKey = null; ceSeek(CE.f); ceProps(); ceThumbs();
    if (castKey(CE.doc) !== CE.castAt) ceCastSync().then(() => { ceSeek(CE.f); ceThumbs(); });   // the cast changed (add, remove, undo)
    if (label) ceMsg(label);
  }
  function ceEdit(label, fn) {
    const before = JSON.stringify(CE.doc), r = fn();
    if (!r) return false;
    CE.undo.push({label, doc: before}); if (CE.undo.length > 200) CE.undo.shift(); CE.redo = [];
    ceRebuild(typeof r === 'string' ? r : label);
    return true;
  }
  function ceUndo() {
    const u = CE.undo.pop(); if (!u) { ceMsg('nothing to undo'); return; }
    CE.redo.push({label: u.label, doc: JSON.stringify(CE.doc)}); CE.doc = JSON.parse(u.doc); CE.sel = {type: 'scene'}; CE.sels = [];
    ceRebuild('undone: ' + u.label);
  }
  function ceRedo() {
    const u = CE.redo.pop(); if (!u) { ceMsg('nothing to redo'); return; }
    CE.undo.push({label: u.label, doc: JSON.stringify(CE.doc)}); CE.doc = JSON.parse(u.doc); CE.sel = {type: 'scene'}; CE.sels = [];
    ceRebuild('redone: ' + u.label);
  }
  function ceRevert() {
    if (CE.doc && CE.doc.remake && CE.doc.remake.mov) { ceMsg('a remake has no game scene to go back to: Undo (Ctrl+Z) steps back, or open the saved copy from the scene list', true); return; }
    const it = CE.item, rm = CE.rm;
    ceEdit('revert to the game scene', () => { CE.doc = cutFromScene(CE.scene, {file: it.model + '.events.json', stage: rm.stage, room: rm.room, rm}); CE.sel = {type: 'scene'}; CE.sels = []; return true; });
  }
  // the edits themselves are document functions (cutdoc.js: cutSplit, cutDelete), so tools/cut_splitcheck.js tests them
  function ceSplit(all) {
    const f = CE.f, sel = all ? cutElements(CE.doc) : [CE.sel, ...CE.sels].filter(q => q.key !== undefined || q.type === 'shot');
    if (!sel.length) { ceMsg('select elements on the timeline first (click, Shift+click), or Shift+K for everything under the playhead', true); return; }
    const done = [], errs = [];
    // shots split from the last one back, so the indices of the ones still to do stay valid
    const order = sel.slice().sort((a, b) => (b.type === 'shot' ? b.i : -1) - (a.type === 'shot' ? a.i : -1));
    ceEdit(`split at ${f}`, () => {
      for (const q of order) { const r = cutSplit(CE.doc, q, f); if (r && r.err) errs.push(r.err); else if (r) done.push(r); }
      return done.length ? `split at frame ${f}: ${done.join(', ')}` : false;
    });
    if (!done.length) ceMsg(errs[0] || `nothing selected spans frame ${f}`, true);
    else if (errs.length) ceMsg(msgEl.textContent + ' · ' + errs[0], true);
  }
  function ceDelete() {
    const sel = [CE.sel, ...CE.sels].filter(q => q.key !== undefined || q.type === 'shot' || q.type === 'actor');
    if (!sel.length) { ceMsg('select elements on the timeline first', true); return; }
    let done = [];
    ceEdit('delete', () => {
      done = cutDelete(CE.doc, sel); CE.sel = {type: 'scene'}; CE.sels = [];
      return done.length ? `deleted ${done.join(', ')}` : false;
    });
    if (!done.length) ceMsg('nothing deleted (a scene keeps at least one shot)', true);
  }

  // ---------------------------------------------------------------- authoring: remakes (CUTSCENE_EDITOR.md section 13)
  const w2g = v => { root.updateMatrixWorld(); const p = root.worldToLocal(v.clone()); return [p.x, p.y, p.z]; };
  // Pilot: the scene camera follows the mouse (OrbitControls) and the fly keys in the camera view. The keyed camera comes
  // back when the playhead moves (CE.pilotF: the frame the pilot view was taken at).
  function cePilot(on) {
    on = !!on && CE.on && !!CE.doc;
    if (on && CE.view !== 'camera') ceSetView('camera');
    if (on === CE.pilot && !on) return;
    CE.pilot = on; CE.pilotF = -1; pilotBtn.classList.toggle('on', on);
    if (CE.on && CE.bake) ceSeek(CE.f);
    if (on) ceMsg('Pilot: drag to orbit, right-drag to pan, wheel to dolly, W A S D Q E to fly. I keys a move that arrives here, Shift+I a cut. Moving the playhead puts the keyed camera back.');
  }
  // the view as 0x3B set args at the playhead: the eye and line of sight of `camera`, the head offset of the camera curves
  function ceViewArgs() {
    const cam = CE.doc.cameras[0], f = CE.f;
    camera.updateMatrixWorld();
    const e = w2g(camera.position), dw = new THREE.Vector3(); camera.getWorldDirection(dw);
    const t = w2g(camera.position.clone().add(dw.multiplyScalar(1000)));
    const head = ['hx', 'hy', 'hz'].map(n => curveAt(cam.curves[n], f) || 0);
    return camSetArgs(e, [t[0] - e[0], t[1] - e[1], t[2] - e[2]], head);
  }
  // the point the view looks at (the screen centre on the room's faces, else game floor y 0), game coordinates
  function ceAimPoint() {
    const rc = new THREE.Raycaster(); rc.setFromCamera(new THREE.Vector2(0, 0), camera);
    const hit = typeof meshes !== 'undefined' ? rc.intersectObjects(meshes.filter(m => m.isMesh && m.visible), false)[0] : null;
    if (hit) {
      let p = w2g(hit.point);
      const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : null;
      if (n && Math.abs(n.y) < 0.7) {     // a wall or a fence: 300 units back toward the eye, on the floor under that
        const e = w2g(camera.position), d = Math.hypot(p[0] - e[0], p[2] - e[2]) || 1;
        p = [p[0] - (p[0] - e[0]) / d * 300, p[1], p[2] - (p[2] - e[2]) / d * 300];
        const fy = typeof ffFloor === 'function' ? ffFloor(p[0], p[2], p[1]) : null;
        if (fy !== null) p[1] = fy;
      }
      return p.map(Math.round);
    }
    const o = w2g(rc.ray.origin), q = w2g(rc.ray.origin.clone().add(rc.ray.direction)), d = [q[0] - o[0], q[1] - o[1], q[2] - o[2]];
    const t = Math.abs(d[1]) > 1e-6 && -o[1] / d[1] > 0 ? -o[1] / d[1] : 3000;
    return [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t].map(Math.round);
  }
  function ceKeyCam(cut) {
    if (!CE.doc || CE.game) return;
    const f = CE.f, p = ceViewArgs(), row = CE.bake.frames[f];
    let err = null;
    ceEdit(cut ? `camera cut at ${f}` : `camera key at ${f}`, () => {
      const r = cutKeyCamera(CE.doc, f, p, cut);
      if (r && r.err) { err = r.err; return false; }
      return r;
    });
    if (err) { ceMsg(err, true); return; }
    if (row[9] !== 1 || row[13]) ceMsg(msgEl.textContent + ` · note: frame ${f} is ${row[13] ? 'a fixed view' : row[9] === 2 ? 'an HMD / object camera' : 'the player view'} (mode curve), so the script key does not show here`, true);
  }
  async function ceSave() {
    const d = CE.doc;
    if (!d || CE.game) return;
    if (!d.remake) {     // a game scene's edit is saved as a copy beside the remakes; the game's own scene is never written
      d.remake = {mov: null, edit: true};
      d.id = `${d.source.stage}_${d.source.room}_e${d.source.entry}_edit`; d.title = `${d.title} (edit)`;
    }
    d.ref = {name: CE.ref.name || null, off: CE.ref.off || 0, fps: CE.ref.fps || 0};
    d.remake.saved = new Date().toISOString();
    const body = JSON.stringify(d);
    try {
      const r = await fetch(`cutscenes/remake/${d.id}.cut.json`, {method: 'PUT', headers: {'Content-Type': 'application/json'}, body});
      if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
      const j = await r.json();
      CE.dirty = false; ceBadge();
      await ceRemakeList(); ceFillScenes();
      ceMsg(`saved ${j.file} (${(j.bytes / 1024).toFixed(1)} KB)`);
    } catch (e) { ceMsg(`save failed: ${e.message} (serve.py with PUT running?)`, true); }
  }
  // Where each movie plays (op 0x24 in the room's scene; CUTSCENE_EDITOR.md section 13): stage, room, script entry
  const MOV_AT = {MOV_1: [12, 0, 4], MOV_2: [11, 4, 4], MOV_3: [2, 12, 7], MOV_4: [17, 2, 0], MOV_5: [2, 13, 15], MOV_6: [7, 3, 3],
    MOV_7: [2, 15, 5], MOV_8: [17, 2, 9], MOV_9: [2, 12, 1]};
  async function ceNewRemake(mov) {
    if (CE.game) return;
    await ceIndex();
    const w = MOV_AT[mov], it = w ? CE.idx.find(s => s.stage === w[0] && s.room === w[1] && s.entry === w[2]) : CE.item;
    if (!it) { ceMsg(`no scene found for ${mov}`, true); return; }
    if (CE.dirty && !confirm('The open document has changes that are not saved. Start the remake anyway?')) return;
    await ceOpen(it);
    if (!CE.scene) return;
    const n = +(mov.match(/^MOV_(\d)$/) || [])[1];
    const cue = CE.bake.snd.find(r => r[1] === 'fmv' && r[2] === n), at = cue ? cue[0] : 0;
    const sh = CE.fmvShots && CE.fmvShots[mov], hz = CE.hz;
    const len = Math.max(2, Math.round((sh ? sh.dur : 10) * hz)), cuts = sh ? sh.cuts.map(t => Math.round(t * hz)) : [];
    const p = ceCamAt(at), row = CE.bake.frames[Math.min(at, CE.L - 1)];
    const e = w2g(p.e), r = w2g(p.r);
    const head = row[9] === 1 && (row[5] || row[6] || row[7]) ? row.slice(5, 8) : [0, -1600, 0];
    const doc = cutRemake(CE.scene, {file: it.model + '.events.json', stage: it.stage, room: it.room, at, made: new Date().toISOString()}, mov, len, cuts,
      camSetArgs(e, [r[0] - e[0], r[1] - e[1], r[2] - e[2]], head), head);
    const old = CE.remakes.find(x => x.id === doc.id);
    if (old) doc.id = doc.id + '_' + new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');   // never over a saved remake
    CE.doc = doc; CE.f = 0; CE.sel = {type: 'scene'}; CE.sels = []; CE.undo = []; CE.redo = [];
    CE.ref.off = 0; CE.ref.fps = 0; ceRefLoad(`fmv/${mov}.mp4`, mov);
    await ceCastSync();
    ceRebuild(`new remake of ${mov}: ${len} frames in ${it.stage}/${it.room} (the scene that plays it, entry ${it.entry}, cue at frame ${at}); the camera starts where the game's was at the cue`);
    ceFitTimeline(); ceDraw(); ceFillScenes();
  }
  async function ceOpenRemake(id) {
    if (CE.game) return;
    let doc;
    try { doc = await fetch(`cutscenes/remake/${id}.cut.json`, {cache: 'no-store'}).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }); }
    catch (e) { ceMsg(`cannot read cutscenes/remake/${id}.cut.json (${e.message})`, true); ceFillScenes(); return; }
    await ceIndex();
    const s = doc.source, it = CE.idx.find(x => x.stage === s.stage && x.room === s.room && x.entry === s.entry && x.pc === s.pc) || CE.idx.find(x => x.stage === s.stage && x.room === s.room && x.entry === s.entry);
    if (!it) { ceMsg(`the remake's scene ${s.stage}/${s.room} e${s.entry} is not in the index`, true); return; }
    await ceOpen(it);
    if (!CE.scene) return;
    CE.doc = doc; CE.f = 0; CE.sel = {type: 'scene'}; CE.sels = []; CE.undo = []; CE.redo = [];
    const rf = doc.ref || {};
    if (rf.name && /^(MOV_\d|CAPCOM30)$/.test(rf.name)) { CE.ref.off = rf.off || 0; CE.ref.fps = rf.fps || 0; ceRefLoad(`fmv/${rf.name}.mp4`, rf.name); }
    await ceCastSync();
    ceRebuild(`opened ${id}`);
    CE.dirty = false; ceBadge();
    ceFitTimeline(); ceDraw(); ceFillScenes();
  }
  // actor edits from Properties: one undo step each
  function ceActorEdit(label, fn) { return ceEdit(label, () => { const r = fn(); return r === undefined ? true : r; }); }
  function ceAddCast(model, clip) {
    const pos = ceAimPoint(), f = CE.f;
    // facing the camera: rotation.y = yaw turns the model's nose (model -z, events.js evActor) to (-sin, -cos), so the
    // nose points at the eye when (sin, cos) runs from the eye to the actor
    const e = w2g(camera.position), yaw = Math.round(Math.atan2(pos[0] - e[0], pos[2] - e[2]) * 2048 / Math.PI) & 4095;
    let A;
    ceActorEdit(`add ${model}`, () => { A = cutAddActor(CE.doc, model, 0, f, pos, yaw, clip | 0); return `added ${model} as ${A.id} at ${pos.join(', ')} from frame ${f}`; });
    if (A) { CE.sel = {type: 'actor', id: A.id}; ceOutliner(); ceProps(); ceDraw(); }
  }
  // the room actor's spawn state, for a first key on an actor the scene never keyed
  function ceSpawnState(a) {
    const e = a.e || {};
    return {spawn: a.id, model: a.meta.id, pos: [e.x | 0, e.y | 0, e.z | 0], yaw: e.yaw | 0, clip: a.clip ? a.clip.clip : (e.f14 & 0x7FFF), show: 1, once: 0};
  }
  // for scripted authoring from the console (a remake built from fitted movie cameras, movbench.js): every change goes
  // through edit(label, fn), so it is one undo step and the scene re-bakes like a change made in the panels
  window.ceApi = {edit: ceEdit, save: ceSave, open: ceOpenRemake, newRemake: ceNewRemake, aim: ceAimPoint, viewArgs: ceViewArgs, w2g, wave: waveGet, speech: voiceSpeech, capSpeech, capText,
    // cutrender.js (timestamped videos for Aegisub): open a game scene, the editor's state, the async screen layer, a caption's text
    openScene: ceOpen, state: () => CE, screen: ceScreen, capTextOf, importSubs: capImport, parseSubs: capParse};

  // ---------------------------------------------------------------- pose window (posewin.html, a second browser window)
  // The window edits key.pose (per coordinate turns, events.js poseAddAll) of one actor while this view keeps showing the
  // shot. Dragging previews on the live actor only; letting go writes the key through ceActorEdit (one undo step).
  const POSE_NAMES16 = ['root', 'chest', 'head', 'pelvis', 'L upper arm', 'R upper arm', 'L thigh', 'R thigh', 'L forearm', 'R forearm',
    'L shin', 'R shin', 'L hand', 'R hand', 'L foot', 'R foot'];
  const HUMAN16 = '-1,0,1,1,1,1,3,3,4,5,6,7,8,9,10,11';
  const ceLive = A => { const x = A && CE.snap.find(q => q.a.id === A.spawn); return x ? x.a : null; };
  const ceDocActor = id => CE.doc && CE.doc.actors.find(x => x.id === id);
  window.cePoseApi = {
    info() {
      if (!CE.doc || !CE.bake) return null;
      const sel = CE.sel && CE.sel.id !== undefined && ceDocActor(CE.sel.id) ? CE.sel.id : null;
      return {f: CE.f, L: CE.L, hz: CE.hz, sel, name: CE.doc.name || CE.item && CE.item.model || '',
        actors: CE.doc.actors.map(A => ({id: A.id, model: A.model, keys: A.keys.map(k => k.f)})),
        ref: CE.ref.src ? {src: CE.ref.src, off: CE.ref.off, fps: ceRefFps()} : null};
    },
    // the coordinates of actor id: names (L/R = the character's own side) when it is the 16-coordinate human rig
    coords(id) {
      const a = ceLive(ceDocActor(id)); if (!a) return null;
      const P = a.meta.parents || [], n = a.clip ? a.clip.n : a.meta.coords;
      const human = P.join(',') === HUMAN16;
      return [...Array(n).keys()].map(k => ({k, parent: P[k], name: human ? POSE_NAMES16[k] : `coordinate ${k}`}));
    },
    // the key on frame f (editable) and the key whose pose shows at f (the last one at or before it)
    keys(id, f) {
      const A = ceDocActor(id); if (!A) return null;
      const on = A.keys.find(k => k.f === f), act = A.keys.filter(k => k.f <= f).pop() || null;
      return {on: on ? {f: on.f, pose: on.pose || {}} : null, act: act ? {f: act.f, pose: act.pose || {}} : null,
        prev: (A.keys.filter(k => k.f < f).pop() || {}).f ?? null, next: (A.keys.find(k => k.f > f) || {}).f ?? null};
    },
    preview(id, pose) {
      const a = ceLive(ceDocActor(id)); if (!a) return;
      const m = new Map(Object.entries(pose || {}).filter(([, r]) => r.some(v => v | 0)).map(([k, r]) => [+k, r.map(v => v | 0)]));
      a.poseAdd = m.size ? m : null; actorPose(a);
    },
    commit(id, f, pose, label) {
      const A = ceDocActor(id), k = A && A.keys.find(q => q.f === f); if (!k) return false;
      const o = {}; for (const [c, r] of Object.entries(pose || {})) if (r.some(v => v | 0)) o[c] = r.map(v => v | 0);
      const ok = ceActorEdit(`${A.id} pose at ${f}${label ? ' (' + label + ')' : ''}`, () => { if (Object.keys(o).length) k.pose = o; else delete k.pose; });
      if (ok && CE.sel.type === 'akey' && CE.sel.key === k) ceProps();
      return ok;
    },
    addKey(id, f) {
      const A = ceDocActor(id); if (!A) return false;
      let nk = null; ceActorEdit(`${A.id} key at ${f}`, () => !!(nk = cutActorKey(CE.doc, A.id, f, ceLive(A) ? ceSpawnState(ceLive(A)) : null)));
      if (nk) { CE.sel = {type: 'akey', id: A.id, key: nk}; CE.sels = []; ceOutliner(); ceProps(); ceDraw(); }
      return !!nk;
    },
    select(id) { const A = ceDocActor(id); if (!A) return; const k = A.keys.find(q => q.f === CE.f); CE.sel = k ? {type: 'akey', id, key: k} : {type: 'actor', id}; CE.sels = []; ceOutliner(); ceProps(); ceDraw(); },
    seek(f) { ceSeek(f); },
    undo: () => ceUndo(), redo: () => ceRedo(), save: () => ceSave(),
    // ---- the Blender link (posewin.html <-> tools/blender/res_cutscene_link.py). Everything is in the actor's mesh space:
    // game axes (y down), the model's own units, before the actor's place, turn and scale.
    // base = the clip's coordinate matrices at this frame (12 floats, 3x3 row-major + t), final = with the key's turns
    // (poseAddAll), cam = the scene camera of this frame in the same space, mesh = the corners (only when asked: per
    // corner local x, y, z, the coordinate, uv and the lit colour) and the texture page as a PNG data URL.
    snapshot(id, withMesh) {
      const A = ceDocActor(id), a = ceLive(A); if (!a) return null;
      const n = a.clip ? a.clip.n : a.meta.coords, P = a.meta.parents || [], r6 = v => Math.round(v * 1e6) / 1e6;
      const base = [], fin = [];
      for (let k = 0; k < n; k++) base.push(Array.from(actorCoordMat(a, k), r6));
      const F = a.poseAdd && a.poseAdd.size ? poseAddAll(a) : null;
      for (let k = 0; k < n; k++) fin.push(F ? Array.from(F.subarray(k * 12, k * 12 + 12), r6) : base[k]);
      a.o.updateMatrixWorld(true);
      const inv = a.mesh.matrixWorld.clone().invert(), c = ceCamAt(CE.f);
      const pt = v => v.clone().applyMatrix4(inv).toArray().map(r6);
      const out = {actor: id, model: A.model || a.meta.id, frame: CE.f, parents: Array.from({length: n}, (_, k) => P[k] ?? -1),
        names: window.cePoseApi.coords(id).map(q => q.name), base, final: fin,
        cam: {eye: pt(c.e), target: pt(c.r), up: pt(c.e.clone().add(c.u.clone().multiplyScalar(1000))), fov: c.fov, w: 320, h: 240}};
      if (withMesh) {
        const C = a.meta.corners, g = a.mesh.geometry.attributes, uv = g.uv.array, col = g.color.array;
        out.mesh = {pos: C.flatMap(q => [q[0], q[1], q[2]]), coord: C.map(q => q[3]), uv: Array.from(uv, r6), col: Array.from(col, v => Math.round(v * 1e4) / 1e4)};
        const map = a.mesh.material.map, im = map && map.image;
        if (im && im.data) {
          const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
          const cg = cv.getContext('2d'), id2 = cg.createImageData(im.width, im.height); id2.data.set(im.data.subarray(0, im.width * im.height * 4));
          cg.putImageData(id2, 0, 0); out.tex = cv.toDataURL('image/png'); out.texFlipY = !!map.flipY;
        }
      }
      return out;
    },
    // the key turns that make the drawn matrices F (12 floats per coordinate, mesh space; from Blender) out of this frame's
    // clip pose: the inverse of poseAddAll. g_k = F_k M_k^-1, L_k = g_parent^-1 g_k, D = Q^T rot(L_k) Q, D = Rx Ry Rz.
    // Only rotations come back: a moved bone's translation is dropped (the turns are about the coordinate's own origin).
    poseFromWorld(id, F) {
      const a = ceLive(ceDocActor(id)); if (!a || !F) return null;
      const n = a.clip ? a.clip.n : a.meta.coords, P = a.meta.parents || [], I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
      if (F.length !== n) return null;
      const inv = m => {
        const [a0, a1, a2, a3, a4, a5, a6, a7, a8] = m, det = a0 * (a4 * a8 - a5 * a7) - a1 * (a3 * a8 - a5 * a6) + a2 * (a3 * a7 - a4 * a6);
        const r = [(a4 * a8 - a5 * a7) / det, (a2 * a7 - a1 * a8) / det, (a1 * a5 - a2 * a4) / det, (a5 * a6 - a3 * a8) / det, (a0 * a8 - a2 * a6) / det,
          (a2 * a3 - a0 * a5) / det, (a3 * a7 - a4 * a6) / det, (a1 * a6 - a0 * a7) / det, (a0 * a4 - a1 * a3) / det];
        return [...r, -(r[0] * m[9] + r[1] * m[10] + r[2] * m[11]), -(r[3] * m[9] + r[4] * m[10] + r[5] * m[11]), -(r[6] * m[9] + r[7] * m[10] + r[8] * m[11])];
      };
      const mul = (A, B) => [...mat3Mul(A, B), A[0] * B[9] + A[1] * B[10] + A[2] * B[11] + A[9], A[3] * B[9] + A[4] * B[10] + A[5] * B[11] + A[10],
        A[6] * B[9] + A[7] * B[10] + A[8] * B[11] + A[11]];
      const nrm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return v.map(x => x / l); };
      const gs = m => {   // orthonormal 3x3 (row-major) from the first two columns
        const q0 = nrm([m[0], m[3], m[6]]), c1 = [m[1], m[4], m[7]], d = q0[0] * c1[0] + q0[1] * c1[1] + q0[2] * c1[2];
        const q1 = nrm([c1[0] - d * q0[0], c1[1] - d * q0[1], c1[2] - d * q0[2]]);
        const q2 = [q0[1] * q1[2] - q0[2] * q1[1], q0[2] * q1[0] - q0[0] * q1[2], q0[0] * q1[1] - q0[1] * q1[0]];
        return [q0[0], q1[0], q2[0], q0[1], q1[1], q2[1], q0[2], q1[2], q2[2]];
      };
      const M = [], G = [];
      for (let k = 0; k < n; k++) { M[k] = Array.from(actorCoordMat(a, k)); G[k] = mul(F[k], inv(M[k])); }
      const out = {}, u = 2048 / Math.PI;
      for (let k = 0; k < n; k++) {
        const p = P[k], L = mul(inv(p >= 0 && p < n && p !== k ? G[p] : I), G[k]);
        const Q = gs(M[k]), Qt = [Q[0], Q[3], Q[6], Q[1], Q[4], Q[7], Q[2], Q[5], Q[8]], D = mat3Mul(mat3Mul(Qt, gs(L)), Q);
        const r = [Math.atan2(-D[5], D[8]), Math.asin(Math.max(-1, Math.min(1, D[2]))), Math.atan2(-D[1], D[0])].map(v => Math.round(v * u));
        if (r.some(v => v)) out[k] = r;
      }
      return out;
    }
  };
  // ---------------------------------------------------------------- Blender link (tools/blender/res_cutscene_link.py on 127.0.0.1:8767)
  // Run by this page, so it needs no second window. POST /scene: the linked actor's rig at the playhead (snapshot above;
  // mesh + texture when Blender lacks the model). GET /pose: rev (the last scene applied there), seq + F (the drawn
  // matrices after a bone was turned there), have, want. POST /bg: the movie frame, 320x240 (the movie is rows 24..216).
  // A Blender edit previews at once and is written to the key on the playhead (added if missing) once the bones have
  // rested for 400 ms: one undo step. Nothing is sent while playing.
  const BLK = {on: false, url: 'http://127.0.0.1:8767', id: null, busy: false, rev: 0, seq: null, sent: '', pend: null, pose: null,
    bgF: -1, next: 0, status: 'off', vid: null, err: false};
  const ceBlSig = s => JSON.stringify([s.actor, s.frame, s.base, s.final, s.cam]);
  async function ceBlFetch(path, body) {
    const r = await fetch(BLK.url + path, body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {cache: 'no-store'});
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return r.json();
  }
  // the movie frame at f on its own video element (the overlay's may be hidden or playing)
  async function ceBlBg(f) {
    const r = CE.ref; if (!r.src) return null;
    if (!BLK.vid || BLK.vid.dataset.src !== r.src) {
      BLK.vid = Object.assign(document.createElement('video'), {muted: true, preload: 'auto', playsInline: true, src: r.src});
      BLK.vid.dataset.src = r.src;
      await new Promise(q => { BLK.vid.onloadeddata = q; setTimeout(q, 4000); });
    }
    const v = BLK.vid, t = (f - r.off) / ceRefFps() + 1e-3, c = document.createElement('canvas'); c.width = 320; c.height = 240;
    const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 320, 240);
    if (t >= 0 && (!v.duration || t <= v.duration)) {
      if (Math.abs(v.currentTime - t) > 0.005) await new Promise(q => { v.onseeked = q; v.currentTime = t; setTimeout(q, 2000); });
      if (v.readyState >= 2) g.drawImage(v, 0, 24, 320, 192);
    }
    return c.toDataURL('image/png');
  }
  function ceBlState(t, err) {
    BLK.status = t;
    if (err !== BLK.err) { BLK.err = err; ceMsg(`Blender link: ${t}`, err); }
  }
  async function ceBlPoll() {
    if (!BLK.on || BLK.busy || !CE.doc || !CE.bake || CE.playing || Date.now() < BLK.next) return;
    const sid = CE.sel && CE.sel.id !== undefined && ceDocActor(CE.sel.id) ? CE.sel.id : null;
    if (sid !== null && sid !== BLK.id && !BLK.pend) { BLK.id = sid; BLK.sent = ''; }
    const id = BLK.id;
    if (id === null || !ceLive(ceDocActor(id))) { BLK.status = 'select an actor'; return; }
    BLK.busy = true;
    try {
      const st = await ceBlFetch('/pose');
      if (st.rev === BLK.rev && st.F && st.seq !== BLK.seq && st.actor === id && st.frame === CE.f) {
        BLK.seq = st.seq;
        const pose = cePoseApi.poseFromWorld(id, st.F);
        if (pose) { BLK.pose = pose; cePoseApi.preview(id, pose); BLK.pend = Date.now(); }
      }
      if (BLK.pend && Date.now() - BLK.pend > 400) {
        BLK.pend = null;
        const A = ceDocActor(id);
        const ok = A && (A.keys.some(k => k.f === CE.f) || cePoseApi.addKey(id, CE.f)) && cePoseApi.commit(id, CE.f, BLK.pose, 'Blender');
        const s = cePoseApi.snapshot(id, false); BLK.sent = ok && s ? ceBlSig(s) : '';   // not written: send the key back to Blender
      }
      if (!BLK.pend) {
        let s = cePoseApi.snapshot(id, false);
        if (s) {
          const full = st.want || st.have !== s.model, sig = ceBlSig(s);
          if (full || sig !== BLK.sent) {
            if (full) s = cePoseApi.snapshot(id, true);
            s.rev = ++BLK.rev; await ceBlFetch('/scene', s); BLK.sent = sig; BLK.seq = null;
          }
        }
        if (BLK.bgF !== CE.f && CE.ref.src) { const f = CE.f, png = await ceBlBg(f); if (png && f === CE.f) { await ceBlFetch('/bg', {frame: f, png}); BLK.bgF = f; } }
      }
      ceBlState(`linked · actor ${id} · frame ${CE.f}${BLK.pend ? ' · posing' : ''}`, false);
    } catch (e) {
      ceBlState(`Blender not reachable on ${BLK.url} (${e.message}): start the add-on there (sidebar → RES Link)`, true);
      BLK.next = Date.now() + 1500; BLK.sent = ''; BLK.bgF = -1;
    } finally { BLK.busy = false; }
  }
  function ceBlender(on, id) {
    BLK.on = !!on; BLK.sent = ''; BLK.bgF = -1; BLK.next = 0; BLK.err = null;
    if (id !== undefined && ceDocActor(id)) BLK.id = id;
    if (!BLK.on) { BLK.status = 'off'; BLK.pend = null; ceMsg('Blender link off'); }
  }
  setInterval(ceBlPoll, 120);
  Object.assign(window.cePoseApi, {blender: ceBlender, blStatus: () => ({on: BLK.on, id: BLK.id, status: BLK.status})});

  function cePoseWindow() {
    const w = window.open('posewin.html?v=' + Date.now(), 'cePose', 'width=760,height=900');
    if (!w) ceMsg('the browser blocked the pose window: allow pop-ups for this page', true);
  }

  // ---------------------------------------------------------------- playback
  function cePlayToggle() { if (CE.game) return; CE.playing ? cePause() : cePlay(); }
  function cePlay() {
    if (CE.playing || !CE.bake) return;
    if (CE.f >= CE.L - 1) CE.f = 0;
    CE.playing = true; playBtn.textContent = '⏸'; CE.t0 = 0; CE.f0 = CE.f; CE.touched = true;
    // the voice line running at this frame starts at its offset
    const x = CE.bake.snd.filter(r => r[1] === 'xa' && r[0] <= CE.f && CE.f < r[0] + xaFrames(r[4])).pop();
    if (x) ceXa(x, (CE.f - x[0]) / CE.hz);
    requestAnimationFrame(ceTick);
  }
  function cePause() {
    if (!CE.playing) return;
    CE.playing = false; playBtn.textContent = '▶'; CE.stopAt = null;
    if (CE.xa) { CE.xa.el.pause(); CE.xa = null; }
    refVid.pause(); fmvVid.pause();
    ceSeek(CE.f);
  }
  function ceXa(x, t = 0) {
    if (CE.xa) CE.xa.el.pause();
    const a = new Audio(`audio/XA_${x[2]}_${x[3]}.wav`);
    if (t > 0) a.currentTime = t;
    a.volume = xaVol(x[4], 2 * Math.round(t * CE.hz));
    a.play().catch(() => {});
    CE.xa = {el: a, start: x[0], n: x[4], end: x[0] + xaFrames(x[4])};      // a2 is VBlanks (events.js xaVol)
  }
  // the scene's sound rows that fall on frames (a, b]
  function ceCues(a, b) {
    const rm = CE.rm;
    for (const x of CE.bake.snd) {
      if (x[0] <= a || x[0] > b) continue;
      if (x[1] === 'xa') ceXa(x);
      else if (x[1] === 'mus' && typeof sndOp22 === 'function') sndOp22(x[2], x[3]);
      else if (x[1] === 'se57' || x[1] === 'se06') {
        if (typeof SND !== 'undefined' && SND.ready && SND.key === rm.stage + '/' + rm.room && typeof sndOp57 === 'function') { sndOp57(x[2], x[3]); continue; }
        if (x[2] !== 2 && x[2] !== 6) continue;
        new Audio(`audio/${x[2] === 2 ? `SE_6_${rm.stage}_${rm.room}_${x[3]}` : `SE_2_${x[3]}`}.wav`).play().catch(() => {});
      }
    }
    if (CE.xa && b >= CE.xa.end) { CE.xa.el.pause(); CE.xa = null; }
    if (CE.xa) CE.xa.el.volume = xaVol(CE.xa.n, 2 * (b - CE.xa.start));
  }
  function ceTick(t) {
    if (!CE.playing || !CE.on) return;
    if (!CE.t0) CE.t0 = t;
    const end = CE.stopAt || CE.L;
    let nf = CE.f0 + Math.floor((t - CE.t0) * CE.hz / 1000);
    if (nf >= end) nf = end - 1;
    if (nf !== CE.f) { const a = CE.f; CE._tick = true; ceCues(a, nf); ceSeek(nf); CE._tick = false; }
    if (nf >= end - 1) { cePause(); return; }
    requestAnimationFrame(ceTick);
  }
  // the game's player: evCutscene on the running clock, the playhead following its frames
  async function cePlayGame() {
    if (CE.game) { if (evSeq) evSeq.abort = true; return; }
    cePause(); ceOverlaysOff(); ceRestoreActors();
    CE.touched = true; CE.game = {t0: GCLK.ticks}; gameBtn.classList.add('on'); gameBtn.textContent = 'Stop';
    const sv = CE.view; if (sv !== 'camera') ceSetView('camera');
    GCLK.hold = false;
    const follow = () => { if (!CE.game) return; const f = Math.max(0, Math.min(CE.L - 1, GCLK.ticks - CE.game.t0 - 1)); CE.f = f; tcEl.textContent = `${String(f).padStart(4)} / ${CE.L - 1}  ${tc(f)}  (game)`; ceDraw(); requestAnimationFrame(follow); };
    requestAnimationFrame(follow);
    for (const id of CE.doc.hide || []) for (const s of CE.snap) if (s.a.id === id) s.a.o.visible = false;   // kept out of this document
    try { await evCutscene(CE.bake, CE.rm); } finally {
      GCLK.hold = true; CE.game = null; gameBtn.classList.remove('on'); gameBtn.textContent = 'Play as game';
      if (CE.on) { ceRestoreActors(); camera.aspect = ceRect().w / ceRect().h; resize(); ceSeek(CE.f); }
    }
  }

  // ---------------------------------------------------------------- keys (Blender's, by physical key)
  function ceKeyFrames() {
    const d = CE.doc, s = new Set([0, CE.L - 1]);
    d.cameras[0].keys.forEach(k => s.add(k.f)); d.actors.forEach(a => a.keys.forEach(k => s.add(k.f)));
    [d.audio, d.subtitles, d.effects, d.objects, d.events].forEach(l => l.forEach(x => s.add(x.f)));
    return [...s].sort((a, b) => a - b);
  }
  addEventListener('keydown', e => {
    if (!CE.on) return;
    const t = e.target.tagName;
    if (t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA') return;
    const c = e.code;
    let used = true;
    if (capKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (c === 'Space') cePlayToggle();
    else if (c === 'ArrowLeft') ceSeek(e.shiftKey ? 0 : CE.f - 1);
    else if (c === 'ArrowRight') ceSeek(e.shiftKey ? CE.L - 1 : CE.f + 1);
    else if (c === 'ArrowUp') { const k = ceKeyFrames().find(f => f > CE.f); if (k !== undefined) ceSeek(k); }
    else if (c === 'ArrowDown') { const k = ceKeyFrames().reverse().find(f => f < CE.f); if (k !== undefined) ceSeek(k); }
    else if (c === 'PageDown') { const s = CE.doc.shots.find(s => s.start > CE.f); if (s) ceSeek(s.start); }
    else if (c === 'PageUp') { const s = CE.doc.shots.slice().reverse().find(s => s.start < CE.f); ceSeek(s ? s.start : 0); }
    else if (c === 'Home') { ceFitTimeline(); ceDraw(); }
    else if (c === 'Numpad0') ceSetView(CE.view === 'camera' ? 'free' : 'camera');
    else if (c === 'KeyK' && !e.ctrlKey) ceSplit(e.shiftKey);
    else if ((c === 'KeyX' && !e.ctrlKey) || c === 'Delete') ceDelete();
    else if (c === 'KeyZ' && (e.ctrlKey || e.metaKey)) { if (e.shiftKey) ceRedo(); else ceUndo(); }
    else if (c === 'KeyY' && (e.ctrlKey || e.metaKey)) ceRedo();
    else if (c === 'Escape') { if (CE.game && evSeq) evSeq.abort = true; else cePause(); }
    else if (c === 'KeyS' && (e.ctrlKey || e.metaKey)) ceSave();
    else if (c === 'KeyI' && !e.ctrlKey) ceKeyCam(e.shiftKey);
    else if (c === 'BracketLeft' || c === 'BracketRight') ceCapEdge(c === 'BracketLeft' ? 'start' : 'end');
    else if ((CE.view === 'free' || CE.pilot) && /^Key[WASDQE]$/.test(c)) used = false;   // the viewer's fly keys (free view, Pilot)
    else if (/^F\d+$/.test(c)) used = false;
    if (used) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  // ribbon button
  const rb = $('rbCut');
  if (rb) rb.onclick = () => ceToggle(!CE.on);
  camBtn.classList.add('on'); ceRefApply();
})();
