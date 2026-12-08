// NOT THE GAME (viewer UI; user 2026-11-29: "can you color code the lists of actors, enemies, weapons, doors, props, rooms,
// locations and sprites in the viewer for easier navigation"). Option "colour-coded lists" (id listColours, default on,
// localStorage listColours):
//  - every tab button (Actors .. Locations, Sprites) has its own colour: a bar under it, and its fill when it is open;
//  - in the Model list every group (a stage on Rooms, a catalog group elsewhere) gets its own hue: the group heading a
//    strong tint, its entries a light one (hues 137.5 deg apart, so neighbouring groups never look alike), starting
//    from the tab's own hue; the closed list takes the picked entry's tint;
//  - Sprite library cards are tinted by their texture page (same page = same colour), a bar on the left.
// Cut rooms keep their red text (option.cut). Off: everything back to the plain look.
const LCOL = {hue: {Actors: 30, Enemies: 0, Weapons: 210, Doors: 120, Props: 285, Rooms: 175, Locations: 50, Sprites: 320}};
const lcolOn = () => { const e = document.getElementById('listColours'); return e ? e.checked : true; };
const lcolHue = (base, i) => (base + i * 137.5) % 360;

function lcolTabs() {
  const on = lcolOn();
  document.querySelectorAll('#tabs button').forEach(b => {
    const t = b.dataset.tab || (b.id === 'sprTab' ? 'Sprites' : null), h = LCOL.hue[t];
    if (h === undefined || !on) { b.style.borderBottom = ''; b.style.background = ''; b.style.borderColor = ''; return; }
    b.style.borderBottom = `3px solid hsl(${h},70%,55%)`;
    b.style.background = b.classList.contains('on') ? `hsl(${h},55%,36%)` : '';
    b.style.borderColor = b.classList.contains('on') ? `hsl(${h},60%,55%)` : '';
  });
}

function lcolList() {
  const sel = document.getElementById('model'); if (!sel) return;
  const on = lcolOn(), base = LCOL.hue[typeof catTab !== 'undefined' ? catTab : ''] || 0;
  [...sel.querySelectorAll('optgroup')].forEach((og, i) => {
    const h = lcolHue(base, i);
    og.style.background = on ? `hsl(${h},60%,78%)` : ''; og.style.color = on ? '#000' : '';
    for (const o of og.querySelectorAll('option')) {
      o.style.background = on ? `hsl(${h},70%,92%)` : '';
      if (!o.classList.contains('cut')) o.style.color = on ? '#000' : '';
    }
  });
  lcolPicked(); lcolTabs();
}
// the closed list: the picked entry's tint
function lcolPicked() {
  const sel = document.getElementById('model'); if (!sel) return;
  const o = sel.selectedOptions[0];
  sel.style.background = lcolOn() && o && o.style.background ? o.style.background : '';
}

function lcolSprites() {
  document.querySelectorAll('#sprList .sprCard').forEach(c => {
    const m = /key (\d+),(\d+),(\d+)/.exec(c.title || ''); if (!m) return;
    const h = lcolHue(LCOL.hue.Sprites, +m[3]);
    c.style.borderLeft = lcolOn() ? `5px solid hsl(${h},65%,55%)` : '';
    c.style.background = lcolOn() ? `hsl(${h},30%,16%)` : '';
  });
}

setTimeout(function lcolInit() {
  const sel = document.getElementById('model'), bar = document.getElementById('tabs');
  if (!sel || !bar || !bar.children.length || typeof catFillList !== 'function') { setTimeout(lcolInit, 200); return; }
  // the option, under the Model list
  const lab = document.createElement('label');
  lab.title = 'NOT THE GAME (viewer UI, user 2026-11-29): each tab its own colour, each group in the list its own tint, sprite cards by texture page';
  lab.innerHTML = '<input type="checkbox" id="listColours" checked> colour-coded lists';
  sel.closest('label').after(lab);
  const e = lab.querySelector('input');
  try { const v = localStorage.getItem('listColours'); if (v !== null) e.checked = v === '1'; } catch (x) {}
  e.onchange = () => { try { localStorage.setItem('listColours', e.checked ? '1' : '0'); } catch (x) {} lcolList(); lcolSprites(); };
  // the list is rebuilt by catFillList (tab change, renames, the streamed-room tree): recolour after each rebuild
  new MutationObserver(lcolList).observe(sel, {childList: true});
  sel.addEventListener('change', lcolPicked);
  if (typeof nameBoxSync === 'function') { const f = nameBoxSync; nameBoxSync = function () { const r = f.apply(this, arguments); lcolPicked(); return r; }; }
  new MutationObserver(lcolTabs).observe(bar, {subtree: true, attributes: true, attributeFilter: ['class'], childList: true});
  (function lcolSpr() {   // spritelib.js builds its panel on its own timer
    const sl = document.getElementById('sprList'); if (!sl) { setTimeout(lcolSpr, 300); return; }
    new MutationObserver(lcolSprites).observe(sl, {childList: true}); lcolSprites(); lcolTabs();
  })();
  lcolList();
}, 0);
