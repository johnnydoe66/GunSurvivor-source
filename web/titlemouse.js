// NOT THE GAME (user 2026-10-22: "mouse cursor and mouse selection in the main menu", "active zones on left and right,
// the green arrows, so I can click them"). On the title (TITLE.BIN states 0xA PRESS START / main menu, 0xC the NEW GAME
// submenu: gvmworker.js fpsButtons, notes/TITLE_MENU_INPUT.md) a cursor is drawn over the game's picture; its place in
// game pixels rides on every input message (fps.cur), and the worker turns a click on a green arrow into Left / Right,
// anywhere else into Start; a right click is X (back). The mouse stays locked as in play: the cursor follows its motion
// (or the pointer itself where no lock is granted).
const TM = {x: 160, y: 150, back: 0, wheel: 0, cv: null, shown: false};

function tmRect() {
  const r = renderer.domElement.getBoundingClientRect(), k = r.height / 240;
  return {x: r.left + (r.width - 320 * k) / 2, y: r.top, k};
}
function tmB() { return typeof GVM !== 'undefined' && GVM.on ? GVM.P || GVM.B : null; }
function tmActive() { const B = tmB(); return !!(typeof fps !== 'undefined' && fps.on && B && B.title === 2 && [0xA, 0xC, 0xF, 0x10].includes(B.tst)); }

addEventListener('mousemove', e => {
  if (!tmActive()) return;
  const R = tmRect();
  if (document.pointerLockElement) { TM.x += e.movementX / R.k; TM.y += e.movementY / R.k; }
  else { TM.x = (e.clientX - R.x) / R.k; TM.y = (e.clientY - R.y) / R.k; }
  TM.x = Math.max(0, Math.min(319, TM.x)); TM.y = Math.max(0, Math.min(239, TM.y));
}, true);
// right click on a menu: back (X)
addEventListener('mousedown', e => {
  const B = tmB();
  if (tmActive() && !document.pointerLockElement) { const R = tmRect(); TM.x = Math.max(0, Math.min(319, (e.clientX - R.x) / R.k)); TM.y = Math.max(0, Math.min(239, (e.clientY - R.y) / R.k)); }
  if (e.button === 2 && tmActive() && B.tmenu) { TM.back++; if (typeof fpsSend === 'function') fpsSend(); }
}, true);
// the wheel on the title's lists: Up / Down (LOAD GAME file list, SOUND, ...)
addEventListener('wheel', e => { if (tmActive() && (GVM.P || GVM.B).tmenu && e.deltaY) { TM.wheel += Math.sign(e.deltaY); if (typeof fpsSend === 'function') fpsSend(); } }, {passive: true});
{ const s0 = gvmSend; gvmSend = function (m) { if (m && m.fps) { m.fps.cur = [TM.x, TM.y]; m.fps.back = TM.back; m.fps.wheel = TM.wheel; } return s0(m); }; }

function tmDraw() {
  requestAnimationFrame(tmDraw);
  const on = tmActive();
  if (!on) { if (TM.shown) { TM.cv.style.display = 'none'; TM.shown = false; } return; }
  if (!TM.cv) {
    TM.cv = document.createElement('canvas'); TM.cv.id = 'titleCursor';
    TM.cv.style.cssText = 'position:absolute;pointer-events:none';
    document.getElementById('fpsHud').appendChild(TM.cv);
  }
  const c = TM.cv, R = tmRect(), dpr = window.devicePixelRatio || 1, w = Math.round(320 * R.k * dpr), h = Math.round(240 * R.k * dpr);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  Object.assign(c.style, {display: '', left: R.x + 'px', top: R.y + 'px', width: 320 * R.k + 'px', height: 240 * R.k + 'px'});
  TM.shown = true;
  const x = c.getContext('2d'), s = R.k * dpr;
  x.clearRect(0, 0, w, h);
  // the cursor: a white arrow with a dark edge, about 11 game pixels tall
  const px = TM.x * s, py = TM.y * s, u = s * 0.9;
  x.beginPath();
  x.moveTo(px, py); x.lineTo(px, py + 11 * u); x.lineTo(px + 3 * u, py + 8.2 * u); x.lineTo(px + 5.2 * u, py + 12.6 * u);
  x.lineTo(px + 7 * u, py + 11.8 * u); x.lineTo(px + 4.9 * u, py + 7.6 * u); x.lineTo(px + 8.4 * u, py + 7.6 * u); x.closePath();
  x.fillStyle = '#fff'; x.strokeStyle = '#000'; x.lineWidth = Math.max(1, u * 0.7); x.lineJoin = 'round';
  x.fill(); x.stroke();
}
requestAnimationFrame(tmDraw);
