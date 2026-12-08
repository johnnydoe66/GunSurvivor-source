// NOT THE GAME - defaults (user 2026-12-07: "also make enhanced lighting, all fills and geometry fixes as well as light
// shafts on by default"). play.html now has enhanced lighting ticked; the rest were ticked already, but a player's saved
// choices (localStorage, per option module) win over the page's ticks. So once per browser profile (gsDefaults1207) every
// option below is switched on through its own change event, the way a click in F10 does, and each module stores it.
// Left alone: the remodelled doors (doorSet, off by the user's choice 2026-11-24) and the costlier ray-marched shafts.
(function () {
  const KEY = 'gsDefaults1207';
  const ON = ['envLight', 'envShadow', 'envWindow', 'winShafts', 'lampShafts', 'projBeam',
    'roomFill', 'seamFix', 'wallFix', 'wallTop', 'hospLobby', 'pipeFx', 'bevelOn', 'liftClean', 'tunnel3d', 'nearRooms',
    'sewer3d', 'tower3d', 'mansion3d', 'skyCut', 'treeCrown', 'candle3d', 'ceilGrey'];
  addEventListener('load', () => {
    try { if (localStorage.getItem(KEY)) return; } catch (e) { return; }
    const done = [];
    for (const id of ON) {
      const c = document.getElementById(id);
      if (c && c.type === 'checkbox' && !c.checked) { c.checked = true; c.dispatchEvent(new Event('change', {bubbles: true})); done.push(id); }
    }
    try { localStorage.setItem(KEY, JSON.stringify({at: new Date().toISOString(), on: done})); } catch (e) {}
    if (done.length) console.log('[defaults1207] switched on:', done.join(' '));
  });
})();
