// Key, mouse and gamepad mappings for play (NOT THE GAME; F10 CONTROLS, user 2026-11-24 "build mappings").
// Every play action has a default input that the existing code already reads (fps.js: W/A/S/D, Shift, E, Tab, Enter,
// R, Ctrl, Z, left / right mouse; savemenu.js F6 / F9). A rebound input is turned into that default input here, as a
// synthetic event, so fps.js, the worker's pad bits, the quick turn, the crouch, the zoom and the save menus all run
// exactly as before. The default input of an action that was moved elsewhere does nothing in play.
// Only in play (fps.on) with no overlay menu open and nothing typed into: the viewer's own keys stay as they are.
// The gamepad (standard mapping, the first connected pad) drives the same actions: left stick = move, right stick =
// look (fps.g / fps.p, as the mouse does), buttons as bound. Must load before every other script that listens to keys
// (window capture listeners run in the order they were added).
(function () {
  // [action, label, default key/mouse code, default pad button, description]
  const ACTS = [
    ['forward', 'forward', 'KeyW', 12, 'Walk forward (in menus: up).'],
    ['back', 'back', 'KeyS', 13, 'Walk back (in menus: down).'],
    ['left', 'strafe left', 'KeyA', 14, 'Step left (in menus: left).'],
    ['right', 'strafe right', 'KeyD', 15, 'Step right (in menus: right).'],
    ['run', 'run', 'ShiftLeft', 2, 'Hold to run (the game\'s X button).'],
    ['fire', 'fire', 'Mouse0', 0, 'Shoot (in menus: confirm, the game\'s circle button).'],
    ['aim', 'aim (reticle)', 'Mouse2', 5, 'Hold to show the reticle.'],
    ['zoom', 'zoom', 'KeyZ', 4, 'Hold for the smooth zoom.'],
    ['act', 'check / action', 'KeyE', 1, 'Check, open doors, pick up (the game\'s circle button outside a shot).'],
    ['items', 'item menu', 'Tab', 8, 'Opens the item menu (the game\'s Start).'],
    ['start', 'start / pause', 'Enter', 9, 'The game\'s Start: pause, skip, confirm on the title.'],
    ['turn', '180 turn', 'KeyR', 10, 'Turn half round (the 180 turn option must be on).'],
    ['crouch', 'crouch', 'ControlLeft', 3, 'Hold to crouch (the crouch option must be on).'],
    ['save', 'save menu', 'F6', -1, 'Opens the SAVE menu.'],
    ['load', 'load menu', 'F9', -1, 'Opens the LOAD menu.'],
    ['moveStyle', 'movement style toggle', '', 11, 'Switches the left stick between sensitive movement (speed by tilt: slow / walk / run) and regular (always full speed), the same as the F10 row "left stick: sensitive movement".'],
  ];
  const KEYV = {ShiftLeft: 'Shift', ControlLeft: 'Control', Tab: 'Tab', Enter: 'Enter', F6: 'F6', F9: 'F9'};
  const DEF_K = Object.fromEntries(ACTS.map(a => [a[0], a[2]])), DEF_P = Object.fromEntries(ACTS.map(a => [a[0], a[3]]));
  const ld = (k, d) => { try { return Object.assign({}, d, JSON.parse(localStorage.getItem(k) || '{}')); } catch (e) { return Object.assign({}, d); } };
  const sv = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const KM = window.KM = {k: ld('kmKeys', DEF_K), p: ld('kmPad', DEF_P), cap: null, held: {}, down: {}, padDown: {}, syn: new WeakSet()};
  // pad defaults v2 (user 2026-11-29: "Gamepad X (square on psx) is 180 turn, should be running ... the turn should be left
  // stick press"): run B -> X/Square, 180 turn X -> L3, movement style L3 -> R3. A saved map still on the old defaults moves along.
  try { if (localStorage.getItem('kmPadV') !== '2') {
    if (KM.p.run === 1) KM.p.run = 2; if (KM.p.turn === 2) KM.p.turn = 10; if (KM.p.moveStyle === 10) KM.p.moveStyle = 11;
    sv('kmPad', KM.p); localStorage.setItem('kmPadV', '2'); } } catch (e) {}
  // pad defaults v3 (user 2026-11-29: "Aiming mode is L2 now, should be R1 (where crosshair appears) + A (cross on psx) to
  // fire"): aim LT -> RB/R1, fire RT -> A/Cross, check A -> B/Circle (free since v2). Saved maps on the old defaults move once.
  try { if (localStorage.getItem('kmPadV') !== '3') {
    if (KM.p.aim === 6) KM.p.aim = 5; if (KM.p.fire === 7) KM.p.fire = 0; if (KM.p.act === 0) KM.p.act = 1;
    sv('kmPad', KM.p); localStorage.setItem('kmPadV', '3'); } } catch (e) {}

  const PADN = ['A / Cross', 'B / Circle', 'X / Square', 'Y / Triangle', 'LB / L1', 'RB / R1', 'LT / L2', 'RT / R2', 'Back / Select', 'Start',
    'L3', 'R3', 'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right', 'Guide / PS'];
  const MOUSEN = ['left mouse', 'middle mouse', 'right mouse', 'mouse 4', 'mouse 5'];
  function keyName(c) {
    if (!c) return 'none';
    if (/^Mouse\d$/.test(c)) return MOUSEN[+c[5]] || c;
    if (/^Key[A-Z]$/.test(c)) return c[3];
    if (/^Digit\d$/.test(c)) return c[5];
    if (/^Numpad/.test(c)) return 'num ' + c.slice(6);
    const m = {ShiftLeft: 'left Shift', ShiftRight: 'right Shift', ControlLeft: 'left Ctrl', ControlRight: 'right Ctrl', AltLeft: 'left Alt', AltRight: 'right Alt',
      ArrowUp: 'up arrow', ArrowDown: 'down arrow', ArrowLeft: 'left arrow', ArrowRight: 'right arrow', Space: 'Space', Backquote: '`', Minus: '-', Equal: '=',
      BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backslash: '\\', Comma: ',', Period: '.', Slash: '/', CapsLock: 'Caps Lock'};
    return m[c] || c;
  }
  const padName = b => b == null || b < 0 ? 'none' : PADN[b] || 'button ' + b;

  // ---- movement style (user 2026-11-29: "make left stick sensitivity a toggle so that we can switch between regular and
  // sensitive movement style"): the moveStyle action (pad R3 by default, any key can be bound) flips kpAna, with a note
  function moveStyle() {
    let on = true; try { on = localStorage.getItem('kpAna') !== '0'; localStorage.setItem('kpAna', on ? '0' : '1'); } catch (e) {}
    const c = document.getElementById('kpAna'); if (c) c.checked = !on;
    let n = document.getElementById('kmNote');
    if (!n) { n = document.createElement('div'); n.id = 'kmNote'; n.style.cssText = 'position:fixed;left:50%;top:12%;transform:translateX(-50%);z-index:60;padding:6px 14px;background:rgba(0,0,0,.7);color:#e8e8e8;font:14px sans-serif;border:1px solid #555;pointer-events:none'; document.body.appendChild(n); }
    n.textContent = 'left stick: ' + (on ? 'regular movement (always full speed)' : 'sensitive movement (speed by tilt)');
    n.style.display = 'block'; clearTimeout(n._t); n._t = setTimeout(() => { n.style.display = 'none'; }, 1800);
  }
  KM.moveStyle = moveStyle;

  // ---- what plays now ----------------------------------------------------------------------------------------------
  const typing = () => { const t = document.activeElement; return !!t && (t.tagName === 'INPUT' && !/^(checkbox|range|button|radio)$/.test(t.type) || t.tagName === 'TEXTAREA' || t.isContentEditable); };
  const inPlay = () => typeof fps !== 'undefined' && fps.on && !(window.SM && SM.open) && !(window.SV && SV.open) && !(window.LV && LV.open) && !(window.MC && MC.open) && !(window.CH && window.CH.open) && !window.GVM_TRAILER && !KM.cap && !typing();
  const actOf = c => ACTS.find(a => KM.k[a[0]] === c);
  const isDefault = c => ACTS.some(a => a[2] === c);
  const canvas = () => typeof renderer !== 'undefined' && renderer.domElement;

  function synth(act, down) {   // the action's default input, as an event the existing listeners take
    if (act === 'moveStyle') { if (down) moveStyle(); return; }   // no game input: flips kpAna
    const c = DEF_K[act];
    if (c.startsWith('Mouse')) {
      const el = canvas() || document.body, e = new MouseEvent(down ? 'mousedown' : 'mouseup', {button: +c[5], buttons: down ? 1 : 0, bubbles: true, cancelable: true});
      KM.syn.add(e); el.dispatchEvent(e);
    } else {
      const e = new KeyboardEvent(down ? 'keydown' : 'keyup', {key: KEYV[c] || c[3].toLowerCase(), code: c, bubbles: true, cancelable: true});
      KM.syn.add(e); (document.activeElement || document.body).dispatchEvent(e);
    }
  }
  function hold(act, src, on) {   // several sources (a key and the pad) may hold one action: press on the first, release on the last
    const s = KM.held[act] || (KM.held[act] = new Set()), had = s.size > 0;
    if (on) s.add(src); else s.delete(src);
    if (!had && s.size) synth(act, true); else if (had && !s.size) synth(act, false);
  }

  // ---- keyboard and mouse ------------------------------------------------------------------------------------------
  function physDown(e, c) {
    if (KM.cap) return capInput(e, c);
    if (KM.syn.has(e) || !inPlay()) return;
    const a = actOf(c);
    if (a && a[2] === c) return;                                       // bound to its own default: as it always was
    if (!a && !isDefault(c)) return;                                   // a key no action uses: untouched
    e.preventDefault(); e.stopImmediatePropagation();
    if (c.startsWith('Mouse') && e.target === canvas() && !document.pointerLockElement) try { canvas().requestPointerLock(); } catch (x) {}
    if (a && !e.repeat && !KM.down[c]) { KM.down[c] = a[0]; hold(a[0], c, true); }
  }
  function physUp(e, c) {
    if (KM.syn.has(e)) return;
    if (KM.eat && KM.eat[c]) { delete KM.eat[c]; e.preventDefault(); e.stopImmediatePropagation(); return; }
    const a = KM.down[c];
    if (a) { delete KM.down[c]; hold(a, c, false); e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (inPlay() && isDefault(c) && !(actOf(c) && actOf(c)[2] === c)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }
  addEventListener('keydown', e => physDown(e, e.code), true);
  addEventListener('keyup', e => physUp(e, e.code), true);
  addEventListener('mousedown', e => physDown(e, 'Mouse' + e.button), true);
  addEventListener('mouseup', e => physUp(e, 'Mouse' + e.button), true);
  addEventListener('click', e => { if (KM.eatClick) { KM.eatClick = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  addEventListener('contextmenu', e => { if (KM.eatCtx) { KM.eatCtx = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  addEventListener('blur', () => { for (const c in KM.down) { hold(KM.down[c], c, false); } KM.down = {}; });

  // ---- binding (from the F10 rows) ---------------------------------------------------------------------------------
  function bind(kind, act, v) {
    const M = kind === 'k' ? KM.k : KM.p, old = M[act];
    if (v != null && v !== -1 && v !== '') for (const a of ACTS) if (a[0] !== act && M[a[0]] === v) M[a[0]] = old;   // the other action gets this one's old input (no doubles)
    M[act] = v; sv(kind === 'k' ? 'kmKeys' : 'kmPad', M); ui();
  }
  function capStart(kind, act) {
    KM.cap = {kind, act, pads: padSnap()}; ui();
  }
  function capEnd() { KM.cap = null; ui(); if (window.smDraw) setTimeout(smDraw, 0); }
  function capInput(e, c) {   // the next key or mouse button while a keyboard row waits
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.repeat) return;
    if (KM.cap.kind !== 'k') { if (c === 'Escape' || c === 'F10') { KM.eat = Object.assign(KM.eat || {}, {[c]: 1}); capEnd(); } return; }   // a pad row: only Esc (cancel) from the keyboard
    KM.eat = Object.assign(KM.eat || {}, {[c]: 1});                    // its release must not reach the menu either
    if (c.startsWith('Mouse')) { KM.eatClick = true; if (c === 'Mouse2') KM.eatCtx = true; }
    if (c === 'Escape' || c === 'F10') { capEnd(); return; }
    bind('k', KM.cap.act, c === 'Delete' ? '' : c); capEnd();
  }

  // ---- gamepad -----------------------------------------------------------------------------------------------------
  const pad = () => { for (const p of (navigator.getGamepads ? navigator.getGamepads() : [])) if (p && p.connected) return p; return null; };
  const bOn = (p, i) => { const b = p && p.buttons[i]; return !!b && (b.pressed || b.value > 0.5); };
  function padSnap() { const p = pad(); return p ? p.buttons.map((b, i) => bOn(p, i)) : []; }
  function padOpt(id, d) { try { const v = localStorage.getItem(id); return v === null ? d : v; } catch (e) { return d; } }
  // standard Gamepad buttons -> PSX pad bits (active low): A Cross, B Circle, X Square, Y Triangle, LB L1, RB R1, LT L2,
  // RT R2, Back Select, Start, L3, R3, d-pad up / down / left / right
  const NAT = [0x4000, 0x2000, 0x8000, 0x1000, 0x0400, 0x0800, 0x0100, 0x0200, 0x0001, 0x0008, 0x0002, 0x0004, 0x0010, 0x0040, 0x0080, 0x0020];
  function natWord(p) {
    let w = 0xFFFF;
    for (let i = 0; i < NAT.length; i++) if (bOn(p, i)) w &= ~NAT[i];
    const x = p.axes[0] || 0, y = p.axes[1] || 0;
    if (y < -0.5) w &= ~0x10; if (y > 0.5) w &= ~0x40; if (x < -0.5) w &= ~0x80; if (x > 0.5) w &= ~0x20;
    if (!(w & 0x0001) && !(w & 0x0008)) w |= 0x0009;   // Start + Select = the F10 menu (settings.js)
    return w;
  }
  KM.natWord = natWord;
  let last = 0;
  function tick() {   // a timer, not rAF: rAF stops in a background window and the pad would freeze held
    const t = performance.now();
    const dt = Math.min(0.05, last ? (t - last) / 1000 : 0); last = t;
    const p = pad();
    if (KM.cap) {
      if (!(window.SM && SM.open)) { KM.cap = null; ui(); return; }
      if (KM.cap.kind === 'p' && p) {
        for (let i = 0; i < p.buttons.length; i++) { const on = bOn(p, i); if (on && !KM.cap.pads[i]) { bind('p', KM.cap.act, i); KM.cap = null; KM.blockPad = true; ui(); if (window.smDraw) setTimeout(smDraw, 0); break; } KM.cap.pads[i] = on; }
      }
      return;
    }
    if (KM.blockPad && !(p && p.buttons.some((b, i) => bOn(p, i)))) KM.blockPad = false;   // the menu sees the pad again once the bound button is let go
    const live = p && padOpt('kpOn', '1') !== '0' && inPlay();
    if (!live && typeof fps !== 'undefined') fps.ana = 1;
    // native pad (option kpNative, default off; user 2026-11-29: "play the game the way it was originally"): the pad is a PS1
    // DualShock for the game (gvmworker.js fpsFrame f.nat): every button to its PSX twin, left stick = d-pad, the game's
    // own camera and controls. None of the mappings above apply. Start + Select stays the F10 menu (not sent to the game).
    if (typeof fps !== 'undefined') {
      if (p && padOpt('kpOn', '1') !== '0' && padOpt('kpNative', '0') === '1') {
        fps.ana = 1; fps.nat = live ? natWord(p) : 0xFFFF;
        for (const a of ACTS) if (KM.padDown[a[0]]) { KM.padDown[a[0]] = false; hold(a[0], 'pad', false); }
        return;
      }
      fps.nat = undefined;
    }
    const want = {};
    if (live) {
      const ax = i => p.axes[i] || 0, dz = 0.5;
      for (const a of ACTS) { const b = KM.p[a[0]]; if (b != null && b >= 0 && bOn(p, b)) want[a[0]] = 1; }
      if (want.items && want.start) { delete want.items; delete want.start; }   // Start + Select = the F10 menu (settings.js), not the game
      // left stick (user 2026-11-29: "slight press is slow movement, moderate is walking and full tilt is running"):
      // kpAna on = 8 directions from the stick's angle, speed from its tilt: dead zone .. walk-from = slow (kpSlow % up
      // to walk speed, gvmworker.js anaHook), walk-from .. run-from = walk, past run-from = run (the run action, as B).
      // kpAna off = the old 4 switches at half tilt, always full speed.
      let ana = 1;
      if (padOpt('kpAna', '1') !== '0') {
        const lx = ax(0), ly = ax(1), m = Math.min(1, Math.hypot(lx, ly));
        const ldz = (+padOpt('kpLDead', '20')) / 100, wAt = Math.max(ldz + 0.05, (+padOpt('kpWalkAt', '60')) / 100);
        const rAt = (+padOpt('kpRunAt', '95')) / 100, slow = (+padOpt('kpSlow', '30')) / 100;
        if (m > ldz) {
          const c = 0.38 * m;   // 22.5 degree sectors
          if (ly < -c) want.forward = 1; if (ly > c) want.back = 1; if (lx < -c) want.left = 1; if (lx > c) want.right = 1;
          if (m < wAt) ana = slow + (1 - slow) * (m - ldz) / (wAt - ldz);
          else if (m >= rAt && rAt < 1.005) want.run = 1;
        }
      } else { if (ax(1) < -dz) want.forward = 1; if (ax(1) > dz) want.back = 1; if (ax(0) < -dz) want.left = 1; if (ax(0) > dz) want.right = 1; }
      if (typeof fps !== 'undefined') fps.ana = ana;
      // right stick: look, as the mouse does (fps.js mousemove), not while the game holds the view or a menu is up
      const L = typeof GVM !== 'undefined' && GVM.L;
      if (!(L && L.menu) && !(typeof fpsHeld === 'function' && fpsHeld())) {
        // F10 sliders (user 2026-11-29: "needs right stick sensitivity sliders"): left/right and up/down speed apart, the dead
        // zone and the response curve (1 = linear, 2 = the old square: slow near the centre, full speed at full tilt)
        const dzr = Math.max(0, Math.min(0.6, (+padOpt('kpDead', '15')) / 100)), ex = Math.max(1, Math.min(4, (+padOpt('kpCurve', '200') || 200) / 100));
        const cv = v => { const a = Math.abs(v); return a < dzr ? 0 : Math.sign(v) * Math.min(1, (a - dzr) / (1 - dzr)) ** ex; };
        const sp = (+padOpt('kpLook', '100') || 100) / 100, spy = (+padOpt('kpLookY', '100') || 100) / 100, inv = padOpt('kpInvert', '0') === '1' ? -1 : 1, z = fps.zoom || 1;
        const x = cv(ax(2)), y = cv(ax(3));
        if (x) fps.g = (fps.g + x * 220 * sp * dt / 360 * 4096 / z + 4096) % 4096;
        if (y) fps.p = Math.max(FPS_PMIN, Math.min(FPS_PMAX, fps.p - inv * y * 2.2 * spy * dt / z));
      }
    }
    for (const a of ACTS) { const on = !!want[a[0]]; if (on !== !!KM.padDown[a[0]]) { KM.padDown[a[0]] = on; hold(a[0], 'pad', on); } }
  }
  setInterval(tick, 8); KM.tick = tick;   // KM.tick: tests in a hidden tab (Chrome runs its timers about once a minute there)

  // ---- hidden controls for the F10 rows ----------------------------------------------------------------------------
  function ui() {
    for (const [a] of ACTS) {
      const kb = document.getElementById('km_' + a), pb = document.getElementById('kp_' + a);
      if (kb) kb.dataset.v = KM.cap && KM.cap.kind === 'k' && KM.cap.act === a ? 'press a key…' : keyName(KM.k[a]);
      if (pb) pb.dataset.v = KM.cap && KM.cap.kind === 'p' && KM.cap.act === a ? 'press a button…' : padName(KM.p[a]);
    }
  }
  function rows() {
    const box = document.createElement('div'); box.style.display = 'none';
    const t = s => s.replace(/"/g, '&quot;');
    box.innerHTML =
      '<label title="Enter puts every key and mouse button back to the default (W/A/S/D, Shift run, left mouse fire, right mouse aim, E check, Tab items, Enter start, R turn, Ctrl crouch, Z zoom, F6 / F9 save / load). The rows below: Enter, then press the new key or mouse button (Esc cancels, Delete clears, R puts the row back). A key another action had is swapped with it."><button id="kmReset"></button></label>' +
      ACTS.map(a => `<label title="${t(a[4] + ' Default: ' + keyName(a[2]) + '. Enter, then press the new key or mouse button: Esc cancels, Delete clears, R resets.')}"><button id="km_${a[0]}"></button></label>`).join('') +
      '<label title="How fast the mouse turns the view (100% = the default). Double-click or R: back to 100%."><input type="range" id="msSens" min="10" max="400" step="5" value="100"></label>' +
      '<label title="Enter puts every gamepad button back to the default: left stick / d-pad move, right stick look, RB/R1 aim, A/Cross fire, B/Circle check, X run, L3 (left stick press) 180 turn, R3 movement style, Y crouch, LB zoom, Back items, Start start. Start + Select together still opens this menu."><button id="kpReset"></button></label>' +
      '<label title="Play with a gamepad (the first one connected, standard layout: Xbox and PlayStation pads in Chrome). Off: the pad only drives the menus."><input type="checkbox" id="kpOn"></label>' +
      '<label title="Original PS1 controls: the gamepad works as a PlayStation DualShock in the original game - d-pad / left stick walk and turn, R1 aims (the d-pad moves the crosshair), Circle / Cross as set in the game\'s own key config, Start the item menu - and the view is the game\'s own camera (no mouse look, no strafing). Off (default): the modern controls above. Start + Select still opens this menu."><input type="checkbox" id="kpNative"></label>' +
      '<label title="On = sensitive movement: the left stick speed follows its tilt (a slight push walks slowly, a moderate one walks, full tilt runs). Off = regular movement: the stick is four switches at half tilt, always full speed. The movement style toggle (pad R3 by default) switches it during play."><input type="checkbox" id="kpAna"></label>' +
      '<label title="How far the left stick must move before you walk. Default 20%."><input type="range" id="kpLDead" min="0" max="50" step="1" value="20"></label>' +
      '<label title="The speed of the slightest push, as a share of walking speed (it grows to full walking speed at walk-from). Default 30%."><input type="range" id="kpSlow" min="10" max="100" step="5" value="30"></label>' +
      '<label title="Stick tilt where full walking speed starts. Default 60%."><input type="range" id="kpWalkAt" min="20" max="100" step="1" value="60"></label>' +
      '<label title="Stick tilt where running starts (as holding the run button). 100% = only at full tilt; 101% = never (run with the button only). Default 95%."><input type="range" id="kpRunAt" min="50" max="101" step="1" value="95"></label>' +
      '<label title="How fast the right stick turns the view left and right (100% = about 220 degrees a second at full tilt). Double-click or R: back to 100%."><input type="range" id="kpLook" min="10" max="400" step="5" value="100"></label>' +
      '<label title="How fast the right stick looks up and down (100% = the default). Double-click or R: back to 100%."><input type="range" id="kpLookY" min="10" max="400" step="5" value="100"></label>' +
      '<label title="How far the right stick must move before the view turns (stops drift on worn sticks). Default 15%."><input type="range" id="kpDead" min="0" max="40" step="1" value="15"></label>' +
      '<label title="Right stick response: 1.00 = linear (speed grows evenly with tilt), 2.00 = the default (slow and precise near the centre, full speed at full tilt), higher = even finer near the centre."><input type="range" id="kpCurve" min="100" max="300" step="5" value="200" data-fmt="x100"></label>' +
      '<label title="Right stick up looks down (as a flight stick)."><input type="checkbox" id="kpInvert"></label>' +
      '<label title="The game DualShock rumble on the gamepad (crashes, the stage events). Off: the pad never vibrates."><input type="checkbox" id="kpRumble"></label>' +
      ACTS.map(a => `<label title="${t(a[4] + ' Default: ' + padName(a[3]) + '. Enter, then press the new pad button: Esc cancels, R resets.')}"><button id="kp_${a[0]}"></button></label>`).join('');
    document.body.appendChild(box);
    const $ = id => document.getElementById(id);
    $('kmReset').dataset.v = 'reset all'; $('kpReset').dataset.v = 'reset all';
    $('kmReset').onclick = () => { KM.k = Object.assign({}, DEF_K); sv('kmKeys', KM.k); ui(); };
    $('kpReset').onclick = () => { KM.p = Object.assign({}, DEF_P); sv('kmPad', KM.p); ui(); };
    for (const [a] of ACTS) {
      $('km_' + a).onclick = () => capStart('k', a); $('km_' + a).kmReset = () => bind('k', a, DEF_K[a]);
      $('kp_' + a).onclick = () => capStart('p', a); $('kp_' + a).kmReset = () => bind('p', a, DEF_P[a]);
    }
    const on = $('kpOn'), lk = $('kpLook'), iv = $('kpInvert');
    on.checked = padOpt('kpOn', '1') !== '0'; lk.value = padOpt('kpLook', '100'); iv.checked = padOpt('kpInvert', '0') === '1';
    { const rb = $('kpRumble'); rb.checked = padOpt('kpRumble', '1') !== '0'; rb.onchange = () => { try { localStorage.setItem('kpRumble', rb.checked ? '1' : '0'); } catch (e) {} if (!rb.checked && typeof padRumbleOut === 'function') padRumbleOut(true); }; }   // rumble.js reads it
    { const c = $('kpNative'); c.checked = padOpt('kpNative', '0') === '1'; c.onchange = () => { try { localStorage.setItem('kpNative', c.checked ? '1' : '0'); } catch (e) {} }; }
    { const c = $('kpAna'); c.checked = padOpt('kpAna', '1') !== '0'; c.onchange = () => { try { localStorage.setItem('kpAna', c.checked ? '1' : '0'); } catch (e) {} }; }
    { const m = $('msSens'), s0 = typeof fps !== 'undefined' ? fps.sens : 0;   // mouse look speed (user 2026-11-29): scales fps.js fps.sens
      const ap = () => { if (s0) fps.sens = s0 * Math.max(0.1, (+m.value || 100) / 100); };
      m.value = padOpt('msSens', '100'); ap(); m.oninput = () => { try { localStorage.setItem('msSens', m.value); } catch (e) {} ap(); }; }
    for (const [id, d] of [['kpLookY', '100'], ['kpDead', '15'], ['kpCurve', '200'], ['kpLDead', '20'], ['kpSlow', '30'], ['kpWalkAt', '60'], ['kpRunAt', '95']]) { const el = $(id); el.value = padOpt(id, d); el.oninput = () => { try { localStorage.setItem(id, el.value); } catch (e) {} }; }
    const put = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
    on.onchange = () => put('kpOn', on.checked ? '1' : '0'); lk.oninput = () => put('kpLook', lk.value); iv.onchange = () => put('kpInvert', iv.checked ? '1' : '0');
    ui();
  }
  // after the page's scripts: viewer.js gives every [data-v] element an onclick (its view buttons), and these buttons
  // carry their shown value in data-v (settings.js valText)
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', rows); else rows();
  KM.ACTS = ACTS; KM.keyName = keyName; KM.padName = padName;
  // F10 rows: settings.js reads KM_ROWS for its CONTROLS group
  window.KM_ROWS = {k: ACTS.map(a => ['km_' + a[0], a[1], 1, 1]), p: ACTS.map(a => ['kp_' + a[0], a[1], 1, 1])};
})();
