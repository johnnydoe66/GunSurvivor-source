// NOT THE GAME: hide actors button (user 2026-12-01: "add hide actors button to the viewer").
// Ribbon button #rbActHide. Draw only: every character (enemies, NPCs, Ark in third person, the Tyrant mod model) and
// their round drop shadows are made invisible for the frame's draw and put back right after it, so the game code, AI,
// collision and the many places that set a.o.visible themselves see the actors exactly as before. Pickup items
// (meta.id ITEM*) stay. Lamp shadows go too: the shadow maps are drawn inside that same render call.
// Not remembered: a reload shows the actors again.
(function () {
  let on = false;
  const btn = () => document.getElementById('rbActHide');
  window.actHideOn = () => on;
  window.actHideBegin = function () {
    if (!on) return null;
    const off = [];
    const hide = o => { if (o && o.visible) { o.visible = false; off.push(o); } };
    if (typeof evActors !== 'undefined') for (const a of evActors) if (!(a.meta && a.meta.id && a.meta.id.startsWith('ITEM'))) hide(a.o);
    if (typeof DSH !== 'undefined' && DSH.grp) hide(DSH.grp);
    if (typeof scene !== 'undefined') for (const c of scene.children) if (c.userData && c.userData.tyHolder) hide(c);
    return off;
  };
  window.actHideEnd = function (off) { if (off) for (const o of off) o.visible = true; };
  const sync = () => { const b = btn(); if (b) b.classList.toggle('on', on); };
  const bind = () => { const b = btn(); if (b) b.onclick = () => { on = !on; sync(); }; sync(); };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', bind); else bind();
})();
