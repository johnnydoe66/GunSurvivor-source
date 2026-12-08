// In-game settings menu (BUGS 41, user's pick "A" 2026-10-19; NOT THE GAME: the game has no options screen for these).
// F10 (pad: Start + Select) opens and closes it, in game mode, play mode and the viewer; Tab stays the game's item menu.
// A game-style list: the groups fold open in place. It owns no settings: every row is a side-panel control (by id),
// read for its value and changed through the control itself (a checkbox is clicked, a select / range gets its value and
// an input + change event), so each option's own code runs exactly as from the panel. Rows whose control is missing
// are left out. Debug views (wireframe, normals, AI graph, flags, export...) stay in the side panel only.
// Game mode pauses while it is open (gvmworker.js menuPause: the VM, its VBlanks and the SPU wait; clocks restart on
// close). Mockups: viewer/mockups/b41_settings.html, captures/b41/.
// Preview (user 2026-10-19): a fixed column right of the list shows the selected option off and on (a select: its first
// value and the current one, or the next). Pictures: menu_thumbs/<id>_off.jpg / _on.jpg, a select's menu_thumbs/<id>_<i>.jpg,
// listed in menu_thumbs/index.json (tools/menu_thumbs.py from the pane harness menuthumbs.js). An option with no
// picture shows why (a sound option, one that only shows in motion).
(function () {
  const NG = 1;   // "not the game" tag
  const EXTRA = [   // EXTRA OPTIONS: the old groups as they were, less the rows the main page shows
    ['Picture', [
      ['appScreen', 'screen mode', NG], ['appVsync', 'VSync (restart) — off = up to 2x refresh', NG], ['viewRes', 'resolution', NG], ['upscaler', 'upscaler (AMD FSR 1)', NG], ['aaSS', 'supersampling (anti-aliasing)', NG], ['aaFxaa', 'FXAA (anti-aliasing)', NG], ['fsrScale', 'FSR render scale', NG, 1], ['fsrSharp', 'FSR sharpness', NG, 1], ['fpsFov', 'field of view', NG],
      ['band15', '15-bit colour banding'], ['texDeband', 'smooth texture gradients', NG], ['texDebandMode', 'deband mode', NG, 1], ['texDebandStr', 'deband strength', NG, 1], ['psxDither', 'GPU dithering'], ['psxDitherScale', 'dither scale', 0, 1],
      ['mblur', 'motion blur', NG], ['mblurAmt', 'motion blur intensity', 0, 1], ['coastFade', 'slow fade-in after the coast fall', NG],
      ['tex', 'textures'], ['cull', 'backface culling'], ['roomFill', 'fill room holes', NG], ['seamFix', 'match texture seams', NG], ['bevelOn', 'bevel hard edges', NG], ['bevelAmt', 'bevel strength', NG], ['candle3d', '3D candles', NG], ['ventVapour', 'vent vapour', NG], ['ventVapourFog', 'vent vapour shows in the white fog', NG], ['frzClear', 'freezer without white fog (8/3)', NG], ['waterFx', 'water ripples', NG], ['waterFxSmooth', 'smooth water ripples', NG], ['windFx', 'wind in grass and trees', NG], ['treeCrown', 'tree crowns', NG], ['wallFix', 'brick wall rebuild', NG], ['streetFx', 'crash smoke, leaves, debris', NG], ['wallTop', 'roof trims, windows, wall dirt', NG], ['moodLight', 'moody room lighting', NG], ['texAniso', 'anisotropic filtering', NG], ['pfBri', 'brightness', NG], ['pfHi', 'highlights', NG], ['pfMid', 'midtones', NG], ['pfLo', 'shadows', NG], ['pfGamma', 'gamma', NG], ['pfR', 'red balance', NG, 1], ['pfG', 'green balance', NG, 1], ['pfB', 'blue balance', NG, 1], ['pfCa', 'chromatic aberration', NG], ['aoOn', 'room AO', NG], ['aoStr', 'AO strength', NG], ['aoRad', 'AO radius', NG], ['aoPow', 'AO contrast', NG], ['aoSamp', 'AO quality', NG], ['aoRes', 'AO resolution', NG], ['aoDbg', 'AO view', NG], ['crtMode', 'CRT', NG], ['crtVib', 'CRT vibrancy', NG], ['crtCon', 'CRT contrast', NG], ['crtBlur', 'CRT blur', NG], ['crtRf', 'CRT RF static', NG],
      ['roOn', 'optimised rooms', NG], ['roUp', 'atlas', NG, 1], ['roUpEdge', 'smooth cut-out edges', NG, 1], ['tpOn', 'HD texture pack', NG], ['umbLogo', 'HD Umbrella sign', NG], ['tpRefresh', 'refresh textures', NG, 1]]],
    ['Lighting and effects', [
      ['envLight', 'enhanced actor lighting', NG], ['envSmooth', 'smooth shading', NG], ['envShadow', 'lamp shadows', NG], ['envShadowOne', 'one shadow per actor', NG, 1], ['envShadowRes', 'shadow resolution', NG, 1], ['envShadowBlur', 'shadow edge blur', NG, 1], ['envShadowActorRes', 'actor shadow resolution', NG, 1], ['envShadowActorBlur', 'actor shadow edge blur', NG, 1],
      ['envPropShadow', 'prop shadows', NG], ['envPropOne', 'one shadow per hanging object', NG, 1], ['envWindow', 'window light', NG], ['winShafts', 'window light shafts + dust', NG], ['winShaftMarch', 'ray-marched light shafts (costlier)', NG], ['envCandles', 'candle flames', NG], ['clubGlow', 'club lamps: round additive glow', NG], ['glassRefl', 'glass reflections', NG], ['ceilGrey', 'grey ceilings', NG], ['skyCut', 'backdrop cut-outs', NG], ['skyDome', 'night sky', NG], ['mansion3d', 'real mansion beyond the gate', NG], ['tunnel3d', 'real tunnel behind the fan', NG], ['nearRooms', 'neighbour rooms drawn in place', NG], ['sewer3d', 'real North Sewer beyond the tunnel', NG], ['tower3d', 'real watchtower top', NG], ['projBeam', 'projector beam in the cinema', NG], ['lampShafts', 'dusty light cones under hanging lamps', NG], ['roachShow', 'show hidden roaches', NG], ['roachShadow', 'roach body shadows', NG], ['spiderShadow', 'spider body shadows', NG], ['glassReflAmt', 'glass reflection strength', NG, 1], ['glassReflMode', 'glass reflection kind', NG], ['glassReflQ', 'glass reflection quality', NG],
      ['envPool', 'blood pool spreads', NG], ['envPoolImg', 'pool from reference images', NG, 1],
      ['envFlash', 'muzzle flash light', NG], ['envFlashEnemy', 'enemy muzzle flash', NG], ['eflashAdd', 'additive', NG, 1],
      ['bloodBoost', 'blood 20% more opaque', NG], ['fxShow', 'room effects (moths, fire, embers)'],
      ['cutHits', 'cutscene ricochets and holes', NG], ['cutBlood', 'cutscene blood', NG], ['camFrame', 'wider framing in cropped scenes', NG], ['titlePar', '3D parallax title screen', NG], ['gvmFaces', 'animated faces', NG]]],
    ['Sound', [
      ['gvmHq', 'HQ audio'], ['gvmMix', 'enhanced mix'], ['gvmSa', 'Steam Audio', NG], ['sndLevel', 'level audio', NG],
      ['sndCue', 'cue sounds ahead of latency', NG], ['gvmPicSync', 'picture in sync with sound', NG], ['gvmLowLag', 'low input lag (view ahead of sound)', NG],
      ['sndCamEar', 'hear enemies from the camera', NG], ['gvmSlow', 'slow music'], ['m36Fall', 'unused music 36 in the coast fall', NG]]],
    ['Music', []],   // musicpick.js: one row per song with a beta version (MP_SONGS), filled in build()
    ['Text and language', [['docLang', 'documents'], ['docHD', 'HD reader text', NG, 1], ['menuHD', 'HD item menu', NG], ['menuWide', 'wide item list (long English names fit)', NG], ['mapHD', 'HD map text', NG], ['msgLang', 'messages and subtitles'], ['gvmReadOver', 'reader over the room'], ['readExit', 'reader exit: sound with the message', NG],
      ['gvmEditSubs', 'edited subtitles', NG], ['gvmEditCams', 'edited cameras', NG], ['gvmFmvSubs', 'movie subtitles', NG], ['xaFull', 'let cut voice lines finish', NG]]],
    ['Controls and play', [
      ['fpsQuickTurn', '180 turn (R)'], ['fpsCrouch', 'crouch (Ctrl)', NG], ['gvmDiePace', 'death pace'], ['gvmItemLift', 'items on their surface', NG],
      ['gvmItemCentre', 'centre the picked-up item', NG], ['propSide', 'stage props hit from any side', NG],
      ['gvmCpu', 'CPU'], ['roomSpeed', 'room speed-up (3 heavy rooms)', NG], ['fastCd', 'fast disc loading (menus, rooms)', NG], ['gvmNative', 'native rendering (skip PS1 drawing)', NG], ['gvmMotion', 'motion']]],
    ['Enemies', [
      ['evFootLock', 'foot-locked zombie walk', NG], ['floorFollow', 'enemies follow the floor', NG],
      ['handTouch', 'zombies feel walls', NG], ['zSteer', 'zombies walk around each other', NG], ['zRagdoll', 'zombie bodies do not go into each other', NG],
      ['zNav', 'zombies navigate and patrol', NG], ['zLieWait', 'lying zombies wait to be woken', NG], ['re2Crawl', 'leg shots: fall, crawl, bite', NG], ['zJaw', 'zombie jaw', NG], ['zFeet', 'headshot twist keeps the feet planted', NG], ['r16OneBody', 'Tyrant legs on the hip frame', NG],
      ['tyMod', 'Tyrant mod model', NG], ['lkSteps', 'Licker steps on its feet', NG], ['r0dBake', 'Licker tongue corrected mesh', NG],
      ['cvVapour', 'cleaner vapour with the deflate', NG], ['gvmJsZ', 'enemy JS ports'], ['gvmJsE', 'engine JS ports']]],
    ['Beta content', [['betaAllB', 'Beta content: toggle all on / off', NG], ['betaWin02', 'Beta content: 0/2 window break-in', NG], ['beta74', 'Beta content: beta crash site (7/4)', NG], ['betaLayout', 'Beta content: beta enemy layouts', NG], ['betaKeyHint', 'Beta content: 0/4 Chapel Key hint', NG], ['betaAlarm', 'Beta content: 0/2 alarm', NG], ['betaLicker', 'Beta content: 7/2 Licker first visits', NG], ['betaTheater', 'Beta content: theatre slideshow', NG], ['betaDocs', 'Beta content: beta documents', NG], ...(window.BETACODE_ROWS || []).map(([id, l]) => [id, 'Beta content: ' + l, NG]), ['betaMap', 'Beta content: beta pause map', NG], ['betaItems', 'Beta content: beta item pictures', NG], ['betaRooms', 'Beta content: beta room backgrounds', NG], ['betaSounds', 'Beta content: beta voices (crawlers, one system tone)', NG], ['betaTitle', 'Beta content: beta title screen', NG], ['otsModel017', 'Beta content: playable EV_017 (third person)', NG], ['betaTrailerB', 'Extras: beta trailer (play)', NG]]],   // cut scenes restored on the game's own code (gvmworker.js BW)
    ['For Claude (diagnostics)', [['profOn', 'profiler: log timings to a file']]],
  ];
  // The main page (user mockup 2026-11-24 "clean up the menu ... move the rest to extra options menu keeping the
  // structure there"): six groups in the mockup's order. Every other row stays on the EXTRA OPTIONS page in its old group.
  // Mockup items with no control yet (key / pad mappings, HD text, enhanced prop models,
  // memory card thumbnails with progress) are not faked: they get rows when they exist.
  const MAIN = [
    ['Graphics', [['viewRes', 'resolution'], ['appScreen', 'screen mode'], ['pfBri', 'brightness'], ['pfGamma', 'gamma', 0, 1],
      ['upscaler', 'AMD FSR', NG], ['aaSS', 'anti-aliasing: supersampling', NG], ['aaFxaa', 'anti-aliasing: FXAA', NG], ['fsrScale', 'FSR scale', NG, 1], ['fsrSharp', 'FSR sharpness', NG, 1], ['fpsFov', 'field of view', NG],
      ['gvmNative', 'native rendering', NG], ['roomSpeed', 'speed-up: 3 heavy rooms', NG], ['fastCd', 'speed-up: fast disc loading', NG],
      ['gvmCpu', 'CPU timing'], ['gvmMotion', 'smooth motion']]],
    ['Visual enhancements and effects', [['envLight', 'enhanced lighting', NG], ['envSmooth', 'smooth model shading', NG, 1],
      ['crtMode', 'screen shader', NG], ['crtVib', 'CRT vibrancy', NG, 1], ['crtCon', 'CRT contrast', NG, 1], ['crtBlur', 'CRT blur', NG, 1], ['crtRf', 'CRT RF static', NG, 1],
      ['psxDither', 'PSX dithering'], ['psxDitherScale', 'dither scale', NG, 1], ['texAniso', 'anisotropic filtering', NG],
      ['aoOn', 'ambient occlusion', NG], ['aoStr', 'AO strength', NG, 1], ['aoSamp', 'AO quality', NG, 1],
      ['glassRefl', 'reflections', NG], ['glassReflQ', 'reflection quality', NG, 1],
      ['windFx', 'extra effects: foliage wind', NG], ['treeCrown', 'tree crowns', NG, 1], ['streetFx', 'crash smoke, leaves, debris', NG, 1], ['ventVapour', 'vent vapour', NG, 1], ['ventVapourFog', 'vent vapour shows in the white fog', NG, 1], ['frzClear', 'freezer without white fog (8/3)', NG, 1],
      ['fxShow', 'room effects (moths, fire, embers)', 0, 1], ['waterFx', 'water ripples', NG, 1], ['candle3d', '3D candles', NG, 1],
      ['bevelOn', 'bevel corners shader', NG], ['bevelAmt', 'bevel strength', NG, 1],
      ['pfCa', 'chromatic aberration', NG], ['mblur', 'motion blur', NG], ['mblurAmt', 'motion blur intensity', NG, 1],
      ['tpOn', 'HD textures', NG], ['tpRefresh', 'refresh textures', NG, 1], ['skyDome', 'skybox (night sky)', NG], ['skyCut', 'backdrop cut-outs', NG, 1],
      ['roomFill', 'extra geometry fixes: room holes', NG], ['seamFix', 'match texture seams', NG, 1], ['wallFix', 'brick wall rebuild', NG, 1], ['wallTop', 'roof trims, windows, wall dirt', NG, 1], ['hospLobby', 'hospital lobby behind the glass doors', NG, 1], ['pipeFx', 'hospital basement pipes and ceiling', NG, 1], ['doorSet', 'level door replacements (remodelled doors)', NG, 1],
      ['bloodBoost', 'blood effects: 20% more opaque', NG], ['envPool', 'blood pool spreads', NG, 1], ['cutBlood', 'cutscene blood', NG, 1],
      ['gvmFaces', 'facial animations', NG]]],
    ['Sound', [['sndMusVol', 'music volume', NG], ['sndSfxVol', 'FX volume', NG], ['sndMono', 'stereo / mono', NG], ['audDev', 'PC sound goes to', NG], ['audDevVR', 'VR sound goes to', NG], ['audDevRefresh', 'look for sound devices again', NG]]],   // audiodev.js (user 2026-12-08: the picker in the main Sound group too)
    ['Controls', [['kmReset', 'keyboard + mouse mappings', NG], ['msSens', 'mouse look speed', NG, 1], ...((window.KM_ROWS && KM_ROWS.k) || []),
      ['kpReset', 'gamepad mappings', NG], ['kpOn', 'gamepad play', NG, 1], ['kpNative', 'gamepad: original PS1 controls', NG, 1], ['kpAna', 'left stick: sensitive movement', NG, 1], ['kpLDead', 'left stick dead zone', NG, 1], ['kpSlow', 'slowest walk', NG, 1], ['kpWalkAt', 'walk from tilt', NG, 1], ['kpRunAt', 'run from tilt', NG, 1], ['kpLook', 'look speed left / right', NG, 1], ['kpLookY', 'look speed up / down', NG, 1], ['kpDead', 'right stick dead zone', NG, 1], ['kpCurve', 'right stick response curve', NG, 1], ['kpInvert', 'invert look', NG, 1], ['kpRumble', 'vibration', NG, 1], ...((window.KM_ROWS && KM_ROWS.p) || []),
      ['fpsQuickTurn', '180 turn (R)', NG]]],
    ['Language and text', [['msgLang', 'language'], ['docLang', 'documents language', 0, 1], ['docHD', 'HD documents', NG], ['menuHD', 'HD item menu', NG], ['menuWide', 'wide item list (long English names fit)', NG], ['mapHD', 'HD maps', NG],
      ['gvmReadOver', 'docs background: see-through (off = black)', NG]]],
    ['Save and load', [['appMcB', 'memory cards (F4)'], ['appMcOn', 'memory card always inserted', 0, 1], ['svSaveB', 'save (F6)', NG], ['svLoadB', 'load (F9)', NG]]],
  ];
  const ON_MAIN = new Set(MAIN.flatMap(([, items]) => items.map(([id]) => id)));
  // rows a host page adds: its Game group (restart, quit, level select...) heads the main page, the rest heads EXTRA
  if (window.SET_EXTRA) for (const g of window.SET_EXTRA.slice().reverse()) (g[0] === 'Game' ? MAIN : EXTRA).unshift(g);
  // presets.js: Classic / Enhanced above everything on the main page (user 2026-12-08)
  { const p = (window.SET_EXTRA || []).find(g => g[0] === 'Presets'); if (p) { const i = EXTRA.indexOf(p); if (i >= 0) EXTRA.splice(i, 1); MAIN.unshift(p); } }
  // groups a host page puts at the end of the main page (dbglog.js: DEBUGGING)
  if (window.SET_MAIN_END) for (const g of window.SET_MAIN_END) MAIN.push(g);
  // Beta content: one row turns every beta option on, or all off (user 2026-12-07 "Toggle all beta content on and off").
  // Any option off -> all on; all on -> all off. Each option is clicked through its own control, so its own code runs.
  (function () {
    const ids = () => ((EXTRA.find(g => g[0] === 'Beta content') || [0, []])[1]).map(r => r[0])
      .map(id => document.getElementById(id)).filter(el => el && el.type === 'checkbox');
    const label = b => { const c = ids(); b.textContent = c.length && c.every(el => el.checked) ? 'all on: turn all off' : 'turn all on'; b.dataset.v = b.textContent; };
    const make = () => {
      if (document.getElementById('betaAllB')) return;
      const box = document.createElement('div'); box.style.display = 'none';
      box.innerHTML = '<label title="Turns every Beta content option on at once; when they are all on, turns them all off. Some take effect at the next room load."><button id="betaAllB"></button></label>';
      document.body.appendChild(box);
      const b = document.getElementById('betaAllB');
      b.onclick = () => { const c = ids(), on = !c.every(el => el.checked); for (const el of c) if (el.checked !== on) el.click(); label(b); };
      label(b); addEventListener('keydown', e => { if (e.key === 'F10') label(b); }, true);
    };
    if (document.readyState !== 'loading') make(); else addEventListener('DOMContentLoaded', make);
  })();
  window.SET_ROWS = () => [['OPTIONS', MAIN], ['EXTRA OPTIONS', EXTRA]];   // the F10 lists, read by dbglog.js (settings report)
  let MENU = MAIN;
  const ST = {open: false, g: -1, x: false, gp: [-1, -1], sel: 0, el: null, pads: {}, combo: false, rows: [], th: null};
  // why an option has no picture: by option, then by group
  const WHY = {ventVapourFog: 'The freezer (8/3) keeps the white fog of the game, but the vent vapour is drawn grey-blue and denser so you can see it in the white. Off: the vapour as before, lost in the white fog. The dark fog-free room is the option below, freezer without white fog.', aaSS: 'Smooths every edge in the 3D picture, thin far geometry and cut-out textures too, by drawing it larger and scaling it down. Costs speed: 2x draws 4 times the pixels. See it in the game.', aaFxaa: 'Smooths the jagged edges the built-in 4x MSAA leaves (fences, leaves, shading steps): see it on edges in the game.', upscaler: 'AMD FSR 1: the 3D picture is drawn smaller (FSR render scale) and upscaled to the resolution with edge-aware filtering and sharpening: faster, and sharper than a plain stretch. See it in the game.', fsrScale: 'How much smaller the 3D picture is drawn before FSR upscales it: lower = faster, softer. See it in the game.', fsrSharp: 'FSR sharpening (RCAS): see it in the game.', tpRefresh: 'Redraws this room with the pictures now in the texture_pack folder: the room, the actors and the camera stay.', umbLogo: 'The Umbrella sign on the church wall (and in 8/0 and 3/x) redrawn sharp: an even octagon and clean lettering. Reloads the room.', fpsCrouch: 'Hold Ctrl in play to crouch: the view drops to about knee-high and strafing slows. Shots aim from the crouched view.', tpOn: 'Your own HD pictures from the texture_pack folder (see the README there) drawn over the game\'s textures. Turn it off and on again to load pictures you added.', coastFade: 'Shows once, after the fall at the start of the game (6/0 coast): the cut to the shore fades in slowly.', m36Fall: 'Plays the unused music 36 once in the 6/0 coast intro (first visit) as the sound of the falling stones, on top of the coast music (which stays as in the game). Not in the game.', betaTitle: 'The demo disc\'s title pictures: the (C) 1999 copyright lines and its version of the logo (needs the demo disc).', pfHi: 'Changes the whole picture at once: see it in the game.', pfMid: 'Changes the whole picture at once: see it in the game.', pfLo: 'Changes the whole picture at once: see it in the game.', pfGamma: 'Changes the whole picture at once: see it in the game.', pfCa: 'Shows towards the edges of the picture: see it in the game.', aoOn: 'Darkens the corners of the rooms, the foot of each wall, under ledges and round the furniture, where less light would reach. Actors are left as they are.', aoDbg: 'AO only shows the darkening alone, in grey, so the radius and strength are easy to set.', crtMode: 'Changes the whole picture, HUD and menus included: see it in the game.', crtVib: 'Changes the CRT picture: see it in the game.', crtCon: 'Changes the CRT picture: see it in the game.', crtBlur: 'Changes the CRT picture: see it in the game.', crtRf: 'RF static on the CRT picture: see it in the game.', bevelOn: 'Hard room edges (beams, pews, pillars, frames) shaded as if worn round; flat faces stay as drawn. Reloads the room.', bevelAmt: 'How strongly the bevelled edges are shaded.', waterFxSmooth: 'The water ripples drawn smooth and shiny (the first version); off = the blocky game-like look: see it in the gutter.', moodLight: 'The freezer (8/3) gets a gloomy look: the ceiling lamps light pools on the middle of the floor, the walls and ceiling fall dim: see it in the freezer.', doorSet: 'The doors are the remodelled ones from the door set: the door animations use them, and every room shows them standing at its doors, in the game\'s own textures and lighting.', pipeFx: 'Hospital B1F (12/12): a concrete ceiling over the room, the duct under it a complete round duct and the wall pipes complete with rounded bends. Applies at once.', hospLobby: 'Street Area (7/12A): the hospital glass doors show the real lobby of room 12/0 behind them, seen only through the glass; the short stand-in hall is hidden.', wallTop: 'Street Area (7/12A): roof trims on the buildings, the gap beside the hospital porch closed, recessed upper-floor windows, subtle dirt at the wall feet. Applies at once.', streetFx: 'The helicopter crash street (7/1A9): smoke off the wreck, falling and fallen leaves, brick and concrete debris on the ground. Applies at once.', wallFix: 'The brick wall behind the plaster wall in 7/1A9 rebuilt: even brick size everywhere, the gap beside the tall wall filled, broken bricks and a dark room at the helicopter hole, thickness at the wall top, warmer near the fires. Reloads the room.', treeCrown: 'The street trees in 7/1A9 get rounded, leafy crowns instead of square tops: the canopy is raised and its texture cut to a crown outline with sky between the leaf clumps. Reloads the room.', windFx: 'The grass, bushes and tree tops on the Mountain Road (stage 5) sway gently in a light wind: see it on the road. Reloads the room.', waterFx: 'Ripples and splashes in the stage 10 gutter water where enemies and you wade through it: see it in the gutter.', ventVapour: 'Faint cold vapour out of the freezer vent (8/3), with the game\'s own steam puffs: see it in the room.', candle3d: 'The church altar candles as round 3D candles made from their own picture (the game has a flat cut-out). Reloads the room.', texAniso: 'Shows on slanted smooth-filtered textures (shadows, pools) far off; the game\'s pixel textures stay as they are.', appVsync: 'Applies at the next start of Gun Survivor. Off: the picture is drawn up to twice a refresh of your monitor (120 frames a second on a 60 Hz one), may tear.', betaSounds: 'The demo disc\'s own wall / ceiling crawler voices and one system sound (needs the demo disc). The beta music is chosen per song under Music.', betaRooms: 'The demo disc\'s own versions of 15 rooms (church, street, restaurant and movie theater; needs the demo disc).', betaItems: 'The demo disc\'s own item pictures and Check texts (SPAS 12, M79 and rope pictures; 12 other Japanese texts; needs the demo disc).', betaMap: 'The demo disc\'s own pause-map pages (23 of the 39 differ: other room outlines and labels; needs the demo disc).', appScreen: 'Shows on your desktop: the window\'s frame and size.', betaDocs: 'The demo disc\'s own document pages: reworded B.O.W. files, letters and reports (needs the demo disc). In English when English documents are on (our translation of the demo pages, NOT THE GAME), otherwise the demo\'s Japanese.', betaTrailerB: 'Plays the Gun Survivor trailer from the demo disc menu (32 s, needs the demo disc).', roomFill: 'Holes the game never modelled (7/0: the brick wall above the plaster wall) filled with the same wall: look up at it in play.', betaTheater: 'Six beta pictures on the cinema screen in 9/1 (needs the demo disc).', betaLicker: 'The 7/2 Licker cut first-visit placements, before the drop-in.', betaAlarm: 'A cut scene: an alarm in 0/2 that opens the wide door to 0/5.', betaKeyHint: 'A cut scene: pick up the Chapel Key in 0/4 before the Clock Winder.', roachShow: 'Room 3/2E1 (South Sewer): the game hides all its roaches until a later story point; this draws them (they stay idle, as the game\'s hidden ones).', roachShadow: 'Roaches cast a soft shadow from their own body on the floor, wall or ceiling they crawl on, instead of the round blob.', spiderShadow: 'The giant spiders cast a soft shadow from their own body and legs on the ceiling, wall or floor they crawl on, instead of the round blob.', sewer3d: 'Room 4/032 (the fan tunnel): beyond the tunnel the game draws a rough stand-in of the North Sewer; this shows the real North Sewer room there.', projBeam: 'Room 9/1 (the cinema): after the projector is started in the booth, a light beam runs from the booth port to the screen while the film plays: see it from the seats.', tower3d: 'Room 3/207 (prison yard): the watchtower gets its real cab on top, the one from room 3/241, in place of the floating searchlight: look up at the tower.', nearRooms: 'Room 7/12A: the lane past the north opening is the real riverside of room 7/0E2, drawn where its stairs meet the street; the stand-in lane is hidden.', mansion3d: 'Room 2/000: the painted mansion beyond the gate is replaced by the real 3D mansion and courtyard of room 2/05F, placed by the side gate both rooms share.', skyDome: 'Room 3/241: faint clouds on a dark sky, fading to black at the horizon, in place of the game\'s cloud strip: look up in the room.', skyCut: 'The flat sky of painted backdrops (2/000: the mansion beyond the gate) cut out, so the building stands against the dark sky: see it through the gate.', ceilGrey: 'The blue-teal light pools on the ceiling (12/1 corridor) drawn grey like the ceiling around them; the lamps stay as they are.', betaLayout: 'Other enemies: the demo disc\'s placements in 55 rooms (12/0 lobby zombies, 7/0, 7/3...), at the next room load.', beta74: 'Another room: the demo disc\'s crash site with the beta helicopter, at the next load of 7/4 (a new game starts there).', glassRefl: 'Reflections on windows and glass panels (17 rooms): see it on the glass in play.', glassReflAmt: 'How much of the glass is reflection: see it on the glass in play.', glassReflQ: 'Cost of the planar glass reflections (high / medium / low): see it on the glass in play.', glassReflMode: 'Planar = live mirrored scene with actors; cube map = the old still one: see it on the glass in play.', viewRes: 'Sharpness and shape of the picture: see it in the game.', fpsFov: 'Shows when you look around in play.', titlePar: 'Shows on the title screen: move the mouse.', envPool: 'Shows when an enemy bleeds, not in a still.', envPoolImg: 'Shows when an enemy bleeds, not in a still.',
    envFlash: 'Shows on a shot, not in a still.', envFlashEnemy: 'Shows on an enemy shot, not in a still.', eflashAdd: 'Shows on an enemy shot, not in a still.',
    bloodBoost: 'Shows when an enemy is hit, not in a still.', cutHits: 'Shows in cutscenes with gunfire.', cutBlood: 'Shows in the 2/13 cutscene where Hypnos pierces a character.',
    mblur: 'Shows in motion, not in a still.', mblurAmt: 'Shows in motion, not in a still.'};
  // why an option has no picture, by group
  const NOPIC = {'Sound': 'Sound option: nothing to see.', 'Controls': 'Changes how the game plays.', 'Language and text': 'Changes the text the game shows.', 'Save and load': 'Opens its own menu.', 'Game': 'Opens or does it at once.', 'Text and language': 'Changes the text the game shows.',
    'Controls and play': 'Changes how the game plays.', 'Enemies': 'Shows in motion, not in a still.', 'Beta content': 'A cut scene: plays in its room, on the first visit.', 'For Claude (diagnostics)': 'Writes a log; nothing to see.', 'DEBUGGING': 'Records this session into debug_info: nothing to see.'};
  fetch('menu_thumbs/index.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : {}).then(j => { ST.th = j; ST.pre = [];   // preloaded, so a picture never flashes blank when the row changes
    for (const t of Object.values(j)) for (const f of [t.off, t.on, ...(t.files || [])]) if (f) { const im = new Image(); im.src = 'menu_thumbs/' + f; ST.pre.push(im); }
    draw(); }).catch(() => { ST.th = {}; });
  try { const v = JSON.parse(localStorage.getItem('reTyrantSettingsMenu2') || '{}'); if (Array.isArray(v.gp)) ST.gp = [v.gp[0] | 0, v.gp[1] | 0]; ST.x = !!v.x; } catch (e) {}
  MENU = ST.x ? EXTRA : MAIN; ST.g = ST.gp[+ST.x];
  const keep = () => { ST.gp[+ST.x] = ST.g; try { localStorage.setItem('reTyrantSettingsMenu2', JSON.stringify({gp: ST.gp, x: ST.x})); } catch (e) {} };
  const $ = id => document.getElementById(id);
  const gameW = () => typeof GVM !== 'undefined' && GVM.on && GVM.worker;

  const css = document.createElement('style');
  css.textContent = `
#setMenu{position:fixed;inset:0;z-index:1001;background:#000a;backdrop-filter:blur(3px) brightness(.6);font-family:Bahnschrift,"Segoe UI",Arial,sans-serif;
  font-size:calc(var(--p,1px)*14);line-height:calc(var(--p,1px)*16);font-weight:normal;font-synthesis:none;font-variant-numeric:tabular-nums;color:#ddd;user-select:none;cursor:default}
#setMenu *{font-family:inherit;font-weight:normal}#setMenu .sym{font-family:"Segoe UI Symbol",Arial,sans-serif;font-style:normal;font-size:calc(var(--sk,var(--p))*11);display:inline-block;width:calc(var(--sk,var(--p))*8);height:calc(var(--sk,var(--p))*16);line-height:calc(var(--sk,var(--p))*16);vertical-align:top;text-align:center;overflow:visible;white-space:nowrap;letter-spacing:0}#setMenu .sym.s2{width:calc(var(--sk,var(--p))*16);letter-spacing:calc(var(--sk,var(--p))*-1)}#setMenu .hint{--sk:var(--hq)}
#setMenu .box{position:absolute;left:var(--bx);top:var(--by);width:var(--bw);height:var(--bh);display:grid;grid-template-columns:minmax(0,1fr) var(--c2);grid-template-rows:auto var(--pvh) minmax(0,1fr) auto;column-gap:calc(var(--p)*16)}
#setMenu h1{grid-column:1/3;grid-row:1;font-size:calc(var(--p)*28);line-height:calc(var(--p)*32);letter-spacing:calc(var(--p)*4);color:#fff;margin:0 0 calc(var(--p)*8);padding-left:calc(var(--p)*6)}
#setMenu .list{grid-column:1;grid-row:2/4;overflow-y:auto;scrollbar-width:thin;scrollbar-gutter:stable}
#setMenu .pv{grid-column:2;grid-row:2;display:flex;gap:calc(var(--u)*var(--cg));min-height:0;overflow:hidden}
#setMenu .pv .c{position:relative;flex:1 1 0;min-width:0;height:100%;background:#111;box-shadow:inset 0 0 0 var(--u) #ffffff40;display:flex;align-items:flex-start;justify-content:flex-start;color:#888;
  font-size:calc(var(--q)*14);line-height:calc(var(--q)*16);padding:calc(var(--q)*24) calc(var(--q)*6) 0;box-sizing:border-box;overflow:hidden}
#setMenu .pv .c img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;image-rendering:auto}
#setMenu .pv .c b{position:absolute;left:0;top:0;background:#000c;color:#fff;padding:0 calc(var(--q)*4)}
#setMenu .pv .c.now{box-shadow:inset 0 0 0 var(--u) #9fe39f}
#setMenu .g{box-shadow:inset 0 var(--u) #ffffff30;height:calc(var(--p)*24);padding:0 calc(var(--p)*6);display:flex;align-items:center;justify-content:space-between;white-space:nowrap;color:#fff;letter-spacing:var(--p)}
#setMenu .g.cur{color:#000;background:#d8d8d8}#setMenu .g.x{color:#e8c070}#setMenu .g.x.cur{color:#000;background:#e8c070}
#setMenu .r{display:flex;justify-content:space-between;align-items:center;gap:calc(var(--p)*8);height:calc(var(--p)*20);padding:0 calc(var(--p)*6) 0 calc(var(--p)*16);white-space:nowrap}
#setMenu .r.sub{padding-left:calc(var(--p)*28)}
#setMenu .r.cur{background:#ffffff18;outline:var(--u) solid #ffffff60;outline-offset:calc(var(--u)*-1)}
#setMenu .t{color:#e8a33c;font-size:calc(var(--p)*9);line-height:calc(var(--p)*11);vertical-align:calc(var(--p)*1);box-shadow:inset 0 0 0 var(--u) #e8a33c80;padding:0 calc(var(--u)*3);margin-left:calc(var(--p)*4);white-space:nowrap;display:inline-block}
#setMenu .v{color:#9fe39f;white-space:nowrap;display:flex;align-items:center;flex:none}#setMenu .v.off{color:#777}
#setMenu .r>span:first-child{min-width:0;overflow:hidden;text-overflow:clip}
#setMenu .v .sl{-webkit-appearance:none;appearance:none;width:150px;height:16px;margin:0 0 0 calc(var(--p)*6);background:transparent;cursor:pointer;flex:none}
#setMenu .v .sl::-webkit-slider-runnable-track{height:4px;background:#ffffff38;border-radius:2px}
#setMenu .v .sl::-webkit-slider-thumb{-webkit-appearance:none;width:12px;height:14px;margin-top:-5px;background:#9fe39f;border:1px solid #000;border-radius:2px}
#setMenu .v .sl.tb::-webkit-slider-thumb{width:10px;height:16px;margin-top:-6px;background:#e8e8e8}
#setMenu .v .sl::-moz-range-track{height:4px;background:#ffffff38}#setMenu .v .sl::-moz-range-thumb{width:12px;height:14px;background:#9fe39f;border:1px solid #000;border-radius:2px}
#setMenu .v .vt{display:inline-block;flex:none;text-align:right;overflow:hidden;white-space:nowrap}
#setMenu .rs{display:inline-block;width:calc(var(--p)*10);text-align:center;margin-left:calc(var(--p)*4);color:#9fe39f;cursor:pointer;font-style:normal}#setMenu .rs.no{visibility:hidden}
#setMenu .pv .c.hist{padding:0;flex-direction:column;align-items:stretch}#setMenu .pv .c.hist canvas{width:100%;height:calc(100% - var(--q)*16);display:block}
#setMenu .pv .hs{color:#aaa;padding:0 calc(var(--q)*4);display:flex;justify-content:flex-start;gap:calc(var(--q)*8)}
#setMenu .pv .btn{position:absolute;right:0;top:0;background:#000c;padding:0 calc(var(--q)*4);cursor:pointer;color:#ddd;box-shadow:inset 0 0 0 var(--u) #ffffff60}#setMenu .pv .btn:hover{background:#333}
#setMenu.clear{background:transparent;backdrop-filter:none}#setMenu.clear .box{background:#000000b0}
#setMenu .desc{grid-column:2;grid-row:3;font-size:calc(var(--q)*14);line-height:calc(var(--q)*16);overflow:hidden;margin-top:calc(var(--p)*6);padding-top:calc(var(--q)*4);box-shadow:inset 0 var(--u) #ffffff30;color:#aaa}#setMenu .desc.sm{font-size:calc(var(--q2)*14);line-height:calc(var(--q2)*16)}
#setMenu .hint{grid-column:1/3;grid-row:4;font-size:calc(var(--hq)*14);line-height:calc(var(--hq)*16);margin-top:calc(var(--p)*6);padding:calc(var(--hq)*2) 0;white-space:nowrap;overflow:hidden;color:#999}#setMenu .hint .hid{visibility:hidden}
#setMenu kbd{box-shadow:inset 0 0 0 var(--u) #888;padding:0 calc(var(--hq)*3);color:#ddd}
#setMenu .ar{display:inline-block;width:calc(var(--p)*6);height:calc(var(--p)*9);vertical-align:calc(var(--p)*-1);margin:0 calc(var(--p)*4);cursor:pointer;image-rendering:pixelated;background:url(data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAYAAAAJCAYAAAARml2dAAAAa0lEQVR42m2PIRLDMAwEt0aCekKgoGGfYijo5xQGBuY5hX5GYJgKOtW4mRzUzurmwCVwCS4pAFaNKywA3htWDWkaf+A4Trw3lueSZgFQlYS/t2moCtu6M94DtvORxnz8triEvWrMxQnudnwAEuEqVFA1a5sAAAAASUVORK5CYII=) 0 0/100% 100% no-repeat}#setMenu .ar.l{transform:scaleX(-1)}`;   // .ar: the title menu's green arrow (TITLE.BIN, 6x9 texels at 2x; left = flipped, as the game draws it), on rows whose control has data-wrap
  document.head.appendChild(css);

  // a row's control, its value text, and its hint (the panel label's title)
  const ctl = id => $(id);
  function valText(el) {
    if (!el) return '';
    if (el.type === 'checkbox') return el.checked ? 'on' : 'off';
    if (el.tagName === 'SELECT') { const o = el.options[el.selectedIndex]; return o ? o.text.replace(/\s*\(.*?\)\s*$/, '') || o.text : ''; }
    if (el.type === 'range') return el.dataset.fmt === 'x100' ? (el.value / 100).toFixed(2) : el.dataset.fmt === 'signed' ? (+el.value > 0 ? '+' : '') + el.value : el.value + '%';   // data-fmt: postfx.js sliders
    if (el.tagName === 'BUTTON') return el.dataset.v || '';   // a button may report its last result (tpRefresh)
    return el.value;
  }
  // Sliders (user 2026-11-24: "make any parameters that can be adjusted with a slider a slider in F10 options"): every
  // range control, and the selects whose choices are steps of one quantity (SLIDE_SEL: the slider walks the options in
  // order and the row shows the option's text). Dragging sets the control and fires its input/change as the arrows do;
  // the arrows, Enter and the pad still step as before.
  const SLIDE_SEL = new Set(['fsrScale', 'fpsFov', 'viewRes', 'gvmCpu', 'texAniso', 'psxDitherScale', 'aoSamp', 'aoRes', 'glassReflQ']);
  // Smooth vs tumbler (user 2026-11-24: "sliders that have not many values should switch like tumblers, snapping into
  // certain values, and smooth sliders should move smoothly"): a range of more than TUMBLER steps is smooth (the menu
  // slider runs at step "any", the control snaps the value to its own step); a select, or a range of few steps, is a
  // tumbler: notches drawn under the track, the thumb snaps to them. The value text (left of the slider) has a fixed width (the widest value
  // the control can show), so the slider never shifts sideways while it is dragged (it used to: the text grew and
  // shrank and pushed the slider under the cursor). The heavy selects apply on release (HEAVY), the rest live.
  const TUMBLER = 12, HEAVY = new Set(['aaSS', 'viewRes', 'aoRes', 'glassReflQ', 'fsrScale']);
  const slidable = el => el && !el.disabled && (el.type === 'range' || (el.tagName === 'SELECT' && SLIDE_SEL.has(el.id) && el.options.length > 2));
  const isTumbler = el => el.tagName === 'SELECT' || ((+el.max - +el.min) / (+el.step || 1)) <= TUMBLER;
  const optText = o => o ? o.text.replace(/\s*\(.*?\)\s*$/, '') || o.text : '';
  function textW(el) {   // the widest value text the control can show, in ch
    if (el.tagName === 'SELECT') return Math.min(14, Math.max(4, ...[...el.options].map(o => optText(o).length)));
    const f = v => { const o = el.value; el.value = v; const t = valText(el); el.value = o; return t.length; };
    return Math.max(f(el.min), f(el.max), 4);
  }
  function slHtml(el) {
    const tb = isTumbler(el), n = el.tagName === 'SELECT' ? el.options.length - 1 : Math.round((+el.max - +el.min) / (+el.step || 1));
    let bg = '';
    if (tb && n > 0) {   // notches: one per value, at the thumb centre positions (150 px track, 10 px thumb)
      const st = []; for (let i = 0; i <= n; i++) { const x = 5 + i * 140 / n; st.push(`transparent ${x - 1}px,#ffffff70 ${x - 1}px,#ffffff70 ${x + 1}px,transparent ${x + 1}px`); }
      bg = ` style="background:linear-gradient(90deg,${st.join(',')}) 0 50%/100% 12px no-repeat"`;
    }
    const at = el.type === 'range' ? `min="${el.min}" max="${el.max}" step="${tb ? (el.step || 1) : 'any'}" value="${el.value}"` : `min="0" max="${n}" step="1" value="${el.selectedIndex}"`;
    return `<span class="vt" style="width:${textW(el) + 1}ch">${esc(valText(el))}</span><input type="range" class="sl${tb ? ' tb' : ''}" data-sl="${el.id}" ${at}${bg}>` +
      (el.type === 'range' ? `<i class="rs${+el.value === +el.defaultValue ? ' no' : ''}" data-rs="${el.id}" title="back to the default">↺</i>` : '<i class="rs no">↺</i>');
  }
  function slSet(t, done) {   // a slider moved: the control follows, then only this row's value text is redrawn (no rebuild mid-drag)
    const el = ctl(t.dataset.sl); if (!el || el.disabled) return;
    const vt = t.parentNode.querySelector('.vt'), rs = t.parentNode.querySelector('.rs');
    if (el.type === 'range') {
      if (el.value !== t.value) { el.value = t.value; if (el.value !== t.value && isTumbler(el)) t.value = el.value; fire(el, ['input', 'change']); }
    } else {
      const i = +t.value;
      if (HEAVY.has(el.id) && !done) { if (vt) vt.textContent = optText(el.options[i]); return; }   // shown now, applied on release
      if (i !== el.selectedIndex) { el.selectedIndex = i; fire(el, ['input', 'change']); }
    }
    if (vt) vt.textContent = valText(el);
    if (rs) rs.classList.toggle('no', +el.value === +el.defaultValue);
  }
  function resetCtl(id) {   // a range back to its page default (the HTML value)
    const el = ctl(id); if (el && el.kmReset) { el.kmReset(); return; }   // a mapping row (keymap.js): its default input
    if (!el || el.type !== 'range' || el.disabled || +el.value === +el.defaultValue) return;
    el.value = el.defaultValue; fire(el, ['input', 'change']);
  }
  // Picture adjustment rows (postfx.js; user 2026-11-24 "add histogram for direct brightness and color balance editing +
  // reset values buttons"): the preview column shows a live histogram of the finished frame (R, G, B filled + luma line,
  // mean / clipped black / clipped white) instead of pictures, and the menu stops dimming and blurring the game behind
  // it, so the grade is judged on the real picture.
  const PF = ['pfBri', 'pfHi', 'pfMid', 'pfLo', 'pfGamma', 'pfR', 'pfG', 'pfB', 'pfCa'];
  function histStart(on) {
    if (typeof POSTFX === 'undefined') return;
    if (!on) { POSTFX.histCb = null; return; }
    if (POSTFX.histCb) return;
    const cv = document.createElement('canvas'); cv.width = 192; cv.height = 108;
    const cx = cv.getContext('2d', {willReadFrequently: true}); let last = 0;
    POSTFX.histCb = src => {
      const now = performance.now(); if (now - last < 100) return; last = now;   // 10 a second, 192x108 samples
      const out = ST.el && ST.el.querySelector('#smHist'); if (!out) { POSTFX.histCb = null; return; }
      try { cx.drawImage(src, 0, 0, cv.width, cv.height); } catch (e) { return; }
      const d = cx.getImageData(0, 0, cv.width, cv.height).data, H = [new Uint32Array(64), new Uint32Array(64), new Uint32Array(64), new Uint32Array(64)];
      let sum = 0, lo = 0, hi = 0; const N = d.length / 4;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2], y = (r * 54 + g * 183 + b * 19) >> 8;
        H[0][r >> 2]++; H[1][g >> 2]++; H[2][b >> 2]++; H[3][y >> 2]++; sum += y; if (y <= 2) lo++; if (y >= 253) hi++;
      }
      const o = out.getContext('2d'), W = out.width, Ht = out.height;
      let mx = 1; for (const h of H) for (let i = 1; i < 63; i++) mx = Math.max(mx, h[i]);   // the end bins (clipped) don't set the scale
      o.globalCompositeOperation = 'source-over'; o.fillStyle = '#0b0b0b'; o.fillRect(0, 0, W, Ht);
      o.strokeStyle = '#ffffff18'; for (let q = 1; q < 4; q++) { o.beginPath(); o.moveTo(q * W / 4 + 0.5, 0); o.lineTo(q * W / 4 + 0.5, Ht); o.stroke(); }
      o.globalCompositeOperation = 'lighter';
      [['#b02828', 0], ['#28a028', 1], ['#2848c8', 2]].forEach(([c, k]) => {
        o.fillStyle = c; o.beginPath(); o.moveTo(0, Ht);
        for (let i = 0; i < 64; i++) o.lineTo(i * W / 63, Ht - Math.min(1, H[k][i] / mx) * (Ht - 4));
        o.lineTo(W, Ht); o.fill();
      });
      o.globalCompositeOperation = 'source-over'; o.strokeStyle = '#ffffffc0'; o.lineWidth = 1.5; o.beginPath();
      for (let i = 0; i < 64; i++) { const y = Ht - Math.min(1, H[3][i] / mx) * (Ht - 4); i ? o.lineTo(i * W / 63, y) : o.moveTo(0, y); }
      o.stroke();
      const st = ST.el.querySelector('#smHistS');
      if (st) st.innerHTML = `<span>mean ${(sum / N / 2.55).toFixed(0)}%</span><span>black ${(lo / N * 100).toFixed(1)}%</span><span>white ${(hi / N * 100).toFixed(1)}%</span>`;
    };
  }
  const hintOf = el => { const l = el && el.closest('label'); return l && l.title || ''; };

  function build() {
    ST.rows = [];
    const cnt = M => M.reduce((n, [name, items]) => n + (name === 'Music' ? (window.MP_SONGS || []) : items.filter(([id]) => ctl(id) && !(M === EXTRA && ON_MAIN.has(id)))).length, 0);
    if (ST.x) ST.rows.push({kind: 'x', gi: -1, name: 'Options', n: cnt(MAIN)});
    MENU.forEach(([name, items], gi) => {
      if (name === 'Music') items = (window.MP_SONGS || []).map(([n, nm]) => ['betaMus' + n, nm]);
      const have = items.filter(([id]) => ctl(id) && !(ST.x && ON_MAIN.has(id)));
      if (!have.length) return;
      ST.rows.push({kind: 'g', gi, name, n: have.length});
      if (ST.g === gi) for (const [id, label, ng, sub] of have) ST.rows.push({kind: 'r', gi, id, label, ng, sub});
    });
    if (!ST.x) ST.rows.push({kind: 'x', gi: -2, name: 'Extra options', n: cnt(EXTRA)});
    ST.sel = Math.max(0, Math.min(ST.sel, ST.rows.length - 1));
  }

  function draw() {
    if (!ST.open) return;
    if (ST.drag) { ST.dirty = true; return; }   // never rebuild under a dragged slider (it jumped back and lost the drag)
    const L = ST.rows.map((r, i) => {
      const cur = i === ST.sel ? ' cur' : '';
      if (r.kind === 'x') return `<div class="g x${cur}" data-i="${i}"><span><span class="sym">${ST.x ? '◂' : '▸'}</span> ${r.name.toUpperCase()}</span><span>${r.n}</span></div>`;
      if (r.kind === 'g') return `<div class="g${cur}" data-i="${i}"><span><span class="sym">${ST.g === r.gi ? '▾' : '▸'}</span> ${r.name.toUpperCase()}</span><span>${r.n}</span></div>`;
      const ce = ctl(r.id), v = valText(ce), wr = ce && ce.dataset && ce.dataset.wrap, sl = slidable(ce);
      return `<div class="r${r.sub ? ' sub' : ''}${cur}" data-i="${i}"><span>${r.label}${r.ng ? '<span class="t">not the game</span>' : ''}</span><span class="v${v === 'off' ? ' off' : ''}">${sl ? slHtml(ce) : wr ? '<i class="ar l" data-d="-1"></i>' + v + '<i class="ar" data-d="1"></i>' : v}</span></div>`;
    }).join('');
    const r = ST.rows[ST.sel], h = r && r.kind === 'r' ? hintOf(ctl(r.id)) : r && r.kind === 'x' ? (ST.x ? 'Back to the main options.' : 'Every other option, in its old group: picture, lighting and effects, sound, music, text, controls, enemies, beta content.') : r ? 'Enter opens the group.' : '';
    const ol = ST.el.querySelector('.list'), sy = ol ? ol.scrollTop : 0;   // keep the scroll position over the rebuild
    ST.el.innerHTML = `<div class="box"><h1>${ST.x ? 'EXTRA OPTIONS' : 'OPTIONS'}</h1><div class="list">${L}</div><div class="pv">${preview(r)}</div><div class="desc">${esc(h)}</div>` +
      `<div class="hint"><kbd><i class="sym s2">↑↓</i></kbd> move <kbd>Enter</kbd> open / toggle <kbd><i class="sym s2">←→</i></kbd> change <kbd>R</kbd> reset <kbd>Backspace</kbd> back <kbd>Esc</kbd> <kbd>F10</kbd> close` +
      `<span class="${r && r.kind === 'r' && window.mpCells && mpCells(r.id, esc) ? '' : 'hid'}"> <kbd>P</kbd> preview</span>` +
      `<br>pad: d-pad, <i class="sym">✕</i> toggle, <i class="sym">○</i> back, <i class="sym">□</i> preview, Start+Select close${gameW() ? ' · game paused' : ''}</div></div>`;
    const pf = !!(r && r.kind === 'r' && PF.includes(r.id)); ST.el.classList.toggle('clear', pf); histStart(pf);
    const nl_ = ST.el.querySelector('.list'); if (nl_) nl_.scrollTop = sy;
    if (ST.fit) descFit();
    { const d = ST.el.querySelector('.desc'); if (d && d.scrollHeight > d.clientHeight) d.classList.add('sm'); }   // only a description too long for the box drops one scale
    const c = ST.el.querySelector('.cur'); if (c && !ST.hover) c.scrollIntoView({block: 'nearest'}); ST.hover = false;
  }
  // the description box gets one fixed height for the whole menu: the longest description of every group, measured
  // once on open and after a resize (it used to grow and shrink per row and push the list up and down)
  function descFit() {
    ST.fit = false;
    const d = ST.el.querySelector('.desc'), h = ST.el.querySelector('.hint'); if (!d || !ST.k) return;
    const S = ST.el.style, px = v => v / ST.dpr + 'px', keep = d.textContent, texts = [];
    for (const [, items] of [...MAIN, ...EXTRA]) for (const [id] of items) { const t = hintOf(ctl(id)); if (t) texts.push(t); }
    S.setProperty('--q', px(ST.k)); d.classList.add('sm');
    let q2 = ST.k - 1 / 7;
    for (; q2 > 1; q2 -= 1 / 7) { S.setProperty('--q2', px(q2)); if (texts.every(t => { d.textContent = t; return d.scrollHeight <= d.clientHeight; })) break; }
    S.setProperty('--q2', px(q2)); d.classList.remove('sm'); d.textContent = keep;
    let hq = ST.k;
    for (; hq > 1; hq--) { S.setProperty('--hq', px(hq)); if (h.scrollWidth <= h.clientWidth) break; }
    S.setProperty('--hq', px(hq));
  }
  // the preview column: always two cells in the same place
  function preview(r) {
    const cell = (lab, src, now, txt) => `<div class="c${now ? ' now' : ''}">${src ? `<img src="${src}" alt="">` : esc(txt || '')}<b>${esc(lab)}</b></div>`;
    if (!r || r.kind !== 'r') return cell('', null, false, 'Pick an option to see it off and on.') + cell('', null, false, '');
    const mc = window.mpCells && mpCells(r.id, esc); if (mc) return mc;   // a Music row: play either version
    if (window.KM && /^k[mp](_|Reset$)/.test(r.id)) {   // a mapping row (keymap.js): now and the default, no pictures
      const a = KM.ACTS.find(x => r.id.slice(3) === x[0]), pad = r.id[1] === 'p';
      if (!a) return cell('', null, false, 'Enter puts every ' + (pad ? 'pad button' : 'key and mouse button') + ' back to its default.') + cell('', null, false, '');
      return cell('NOW', null, true, pad ? KM.padName(KM.p[a[0]]) : KM.keyName(KM.k[a[0]])) + cell('DEFAULT', null, false, pad ? KM.padName(a[3]) : KM.keyName(a[2]));
    }
    if (PF.includes(r.id)) return `<div class="c hist"><canvas id="smHist" width="338" height="200"></canvas><b>HISTOGRAM · live</b><span class="btn" data-pfreset="1">reset all</span><div class="hs" id="smHistS"></div></div>`;
    const el = ctl(r.id), t = ST.th && ST.th[r.id], why = (t && t.why) || WHY[r.id] || (window.BETACODE_ROWS && BETACODE_ROWS.some(x => x[0] === r.id) ? 'Beta stage code: shows in play in its stage (BETACODE_WHY).' : '') || NOPIC[MENU[r.gi][0]] || 'No picture yet.';
    if (el && el.tagName === 'SELECT') {
      const n = el.options.length, cur = el.selectedIndex, a = 0, b = cur === 0 ? Math.min(1, n - 1) : cur;
      const src = i => t && t.files && t.files[i] ? 'menu_thumbs/' + t.files[i] : null, nm = i => el.options[i] ? el.options[i].text : '';
      const nt = t && t.note ? ' · ' + t.note : '';
      return cell(nm(a) + nt, src(a), cur === a, why) + cell(nm(b) + nt, src(b), cur === b, why);
    }
    const on = el && (el.type === 'checkbox' ? el.checked : true);
    const off = t && t.off ? 'menu_thumbs/' + t.off : null, onp = t && t.on ? 'menu_thumbs/' + t.on : null;
    const nt = t && t.note ? ' · ' + t.note : '';   // e.g. a close-up where the play view is too small to show it
    return cell('OFF' + nt, off, !on, why) + cell('ON' + nt, onp, on, why);
  }
  const esc = s => s.replace(/[&<>]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'}[c]));

  function fire(el, kinds) { for (const k of kinds) el.dispatchEvent(new Event(k, {bubbles: true})); }
  function change(r, d) {   // d: 0 = toggle / next, -1 / +1 = step
    const el = ctl(r.id); if (!el || el.disabled) return;
    if (el.tagName === 'BUTTON') { if (d === 0) el.click(); return; }
    if (el.type === 'checkbox') { if (d === 0 || (d > 0) !== el.checked) el.click(); }
    else if (el.tagName === 'SELECT') {
      const n = el.options.length; let i = el.selectedIndex + (d === 0 ? 1 : d);
      i = d === 0 || el.dataset.wrap ? (i + n) % n : Math.max(0, Math.min(n - 1, i));   // data-wrap: steps round past either end
      if (i === el.selectedIndex) return;
      el.selectedIndex = i; fire(el, ['input', 'change']);
    } else if (el.type === 'range') {
      const lo = +el.min || 0, hi = +el.max || 100, sp = +el.step || 1, n = (hi - lo) / sp;
      const st = n <= 20 ? sp : Math.max(sp, Math.round((hi - lo) / 20 / sp) * sp);   // 20 presses end to end (a few-step range: one notch; it used to be a tenth, which a 4-step range rounded back to no change)
      el.value = Math.max(lo, Math.min(hi, +el.value + (d === 0 ? st : d * st))); fire(el, ['input', 'change']);
    }
    setTimeout(draw, 0); setTimeout(draw, 300);   // some options settle asynchronously (a room reload)
  }
  function move(d, clamp) { if (!ST.rows.length) return; ST.sel = clamp ? Math.max(0, Math.min(ST.rows.length - 1, ST.sel + d)) : (ST.sel + d + ST.rows.length) % ST.rows.length; draw(); }
  function page(x) {   // main <-> EXTRA OPTIONS; each page keeps its own open group
    keep(); ST.x = x; MENU = x ? EXTRA : MAIN; ST.g = ST.gp[+x]; keep(); build();
    ST.sel = x ? 0 : ST.rows.findIndex(r => r.kind === 'x'); ST.fit = true; draw();
  }
  function toggleGroup(gi) {
    ST.g = ST.g === gi ? -1 : gi; keep(); build();
    ST.sel = ST.rows.findIndex(r => r.kind === 'g' && r.gi === gi); draw();
  }
  function confirm() { const r = ST.rows[ST.sel]; if (!r) return; if (r.kind === 'x') page(!ST.x); else if (r.kind === 'g') toggleGroup(r.gi); else change(r, 0); }
  function back() {
    const r = ST.rows[ST.sel];
    if (r && r.kind === 'r') { const gi = r.gi; ST.g = -1; keep(); build(); ST.sel = ST.rows.findIndex(q => q.gi === gi); draw(); }
    else if (ST.x) page(false);   // Esc on the extra page's group list goes back to the main page
    else smClose();
  }
  function side(d) {
    const r = ST.rows[ST.sel]; if (!r) return;
    if (r.kind === 'x') { if ((d > 0) !== ST.x) page(!ST.x); }
    else if (r.kind === 'g') { if ((d > 0) !== (ST.g === r.gi)) toggleGroup(r.gi); }
    else change(r, d);
  }

  function pause(on) { const w = gameW(); if (w) w.postMessage({type: 'menuPause', on}); if (typeof gvmAudioHold === 'function') gvmAudioHold(on && !!w); }   // the sound too (gamevm.js)

  function smOpen() {
    if (ST.open || (window.LV && LV.open) || (window.CH && window.CH.open) || (window.SV && SV.open)) return;   // SV: F6/F9 menus (savemenu.js)
    ST.open = true; ST.fit = true;
    if (!ST.el) {
      // The game font is a pixel font (outlines on a 128-unit grid = 1 game pixel, em = 14 pixels): it shows the game's own
      // pixels only at whole multiples k of 14 device px and at whole device-pixel positions, so the box, the columns and
      // every row height are whole device pixels (user 2026-11-24: "bigger font, not smoothed but original").
      const fz = () => { if (!ST.el) return;
        const d = window.devicePixelRatio || 1, Wd = Math.floor(innerWidth * d), Hd = Math.floor(innerHeight * d);
        const k = Math.max(1, Math.min(4, Math.floor(Math.min(Hd, Wd * 9 / 16) / 450)));   // 1080p: 2 (28 px), 1440p: 3, 2160p: 4
        const m = Math.round(16 * d), bw = Math.floor(Math.min(Wd, Hd * 16 / 9)) - 2 * m, bh = Math.floor(Math.min(Hd, Wd * 9 / 16)) - 2 * m;
        const cg = 4 * k; let c2 = Math.round(bw * 0.4); if ((c2 - cg) % 2) c2--;   // two equal picture cells
        const S = ST.el.style, px = v => v / d + 'px';
        S.setProperty('--p', px(k)); S.setProperty('--u', px(1)); S.setProperty('--cg', cg);
        S.setProperty('--bx', px(Math.floor((Wd - bw) / 2))); S.setProperty('--by', px(Math.floor((Hd - bh) / 2)));
        S.setProperty('--bw', px(bw)); S.setProperty('--bh', px(bh)); S.setProperty('--c2', px(c2)); S.setProperty('--pvh', px(Math.round((c2 - cg) / 2 * 3 / 4)));
        if (!S.getPropertyValue('--q')) { S.setProperty('--q', px(k)); S.setProperty('--hq', px(k)); }
        ST.k = k; ST.dpr = d; ST.fit = true; if (ST.open) draw(); };
      addEventListener('resize', fz); setTimeout(fz, 0);
      ST.el = document.createElement('div'); ST.el.id = 'setMenu';
      ST.el.addEventListener('mousemove', e => {   // after a wheel turn only a real move (12 px) selects by hover again
        if (ST.wx != null) { if (Math.hypot(e.clientX - ST.wx, e.clientY - ST.wy) < 12) return; ST.wx = null; }
        if (ST.drag) return; const t = e.target.closest('[data-i]'); if (t && +t.dataset.i !== ST.sel) { ST.sel = +t.dataset.i; ST.hover = true; draw(); } });
      ST.el.addEventListener('input', e => { if (e.target.classList.contains('sl')) slSet(e.target); });
      ST.el.addEventListener('change', e => { if (e.target.classList.contains('sl')) { slSet(e.target, true); setTimeout(draw, 300); } });
      ST.el.addEventListener('pointerdown', e => { if (e.target.classList.contains('sl')) ST.drag = true; });
      addEventListener('pointerup', () => { if (!ST.drag) return; ST.drag = false; if (ST.dirty) { ST.dirty = false; setTimeout(draw, 0); } });
      ST.el.addEventListener('dblclick', e => { if (e.target.classList.contains('sl')) { resetCtl(e.target.dataset.sl); draw(); } });   // double-click a slider = its default
      ST.el.addEventListener('click', e => { if (e.target.classList.contains('sl')) return; if (e.target.dataset.rs) { resetCtl(e.target.dataset.rs); draw(); return; } if (e.target.dataset.pfreset) { PF.forEach(resetCtl); draw(); return; } const mp = e.target.closest('[data-mp]'); if (mp) { if (window.mpPlay) mpPlay(+mp.dataset.mp, mp.dataset.beta === '1'); return; } const t = e.target.closest('[data-i]'); if (t) { ST.sel = +t.dataset.i; const a = e.target.closest('.ar'); a ? side(+a.dataset.d) : confirm(); } else if (!e.target.closest('.box')) smClose(); });
      ST.el.addEventListener('contextmenu', e => { e.preventDefault(); const t = e.target.closest('[data-i]'); if (t) { ST.sel = +t.dataset.i; side(-1); } });
      ST.el.addEventListener('wheel', e => {   // one row per notch (a touchpad sends many small deltas), no wrap-round at the ends
        e.preventDefault(); ST.wx = e.clientX; ST.wy = e.clientY; ST.wheel = (ST.wheel || 0) + (e.deltaMode ? e.deltaY * 40 : e.deltaY);
        while (Math.abs(ST.wheel) >= 50) { const d = Math.sign(ST.wheel); ST.wheel -= d * 50; move(d, true); }
      }, {passive: false});
    }
    ST.back = typeof fps !== 'undefined' && fps.on;
    if (document.pointerLockElement) document.exitPointerLock();
    document.body.appendChild(ST.el);
    build();
    if (ST.g >= 0) { const i = ST.rows.findIndex(r => r.kind === 'r'); if (i >= 0) ST.sel = i; }
    else ST.sel = ST.rows.findIndex(r => r.kind === 'g');
    pause(true); draw(); watch();
  }
  function smClose() {
    if (!ST.open) return;
    ST.open = false; if (ST.el.parentNode) ST.el.remove(); histStart(false); ST.drag = false;
    if (window.mpClose) mpClose();   // the music preview stops with the menu
    pause(false);
    if (ST.back && typeof fps !== 'undefined' && fps.on) try { window.appRelock ? appRelock() : renderer.domElement.requestPointerLock(); } catch (e) {}   // relock.js: after Esc is up
  }

  // pad: Start + Select (9 + 8) toggles, from anywhere; in the menu d-pad / stick, cross (0) toggles, circle (1) back
  function pads() {
    const now = performance.now();
    for (const p of (navigator.getGamepads ? navigator.getGamepads() : [])) {
      if (!p) continue;
      const b = i => p.buttons[i] && p.buttons[i].pressed, ax = p.axes[0] || 0, ay = p.axes[1] || 0;
      const both = b(8) && b(9);
      if (both && !ST.combo) { ST.combo = true; ST.open ? smClose() : smOpen(); }
      else if (!b(8) && !b(9)) ST.combo = false;
      if (!ST.open) continue;
      const st = ST.pads[p.index] || (ST.pads[p.index] = {});
      const dirs = {u: b(12) || ay < -0.6, d: b(13) || ay > 0.6, l: b(14) || ax < -0.6, r: b(15) || ax > 0.6, ok: b(0), bk: b(1), sq: b(2)};
      if (window.KM && (KM.cap || KM.blockPad)) { for (const [k, on] of Object.entries(dirs)) st[k] = on ? {next: Infinity} : null; continue; }   // a pad mapping is being set (keymap.js): the press is the new button, not a menu move
      for (const [k, on] of Object.entries(dirs)) {
        const was = st[k];
        if (on && (!was || (now >= was.next && 'udlr'.includes(k)))) {
          st[k] = {next: now + (was ? 90 : 320)};
          if (k === 'u') move(-1); else if (k === 'd') move(1); else if (k === 'l') side(-1); else if (k === 'r') side(1);
          else if (k === 'ok' && !was) confirm(); else if (k === 'bk' && !was) back();
          else if (k === 'sq' && !was) { const r = ST.rows[ST.sel]; if (r && r.kind === 'r' && window.mpKey) mpKey(r.id); }   // square: music preview
        } else if (!on) st[k] = null;
      }
    }
  }
  function watch() { if (!window.GVM_TRAILER) pads(); if (ST.open) requestAnimationFrame(watch); }
  setInterval(() => { if (!ST.open && !window.GVM_TRAILER) pads(); }, 50);   // the open combo while closed
  document.addEventListener('settingsRefresh', () => { if (ST.open) draw(); });   // a button row finished (roomopt.js tpRefresh)
  window.smOpen = smOpen; window.smClose = smClose; window.smIsOpen = () => ST.open;   // the start screen OPTIONS button (startvid.js)

  addEventListener('keydown', e => {
    if (window.GVM_TRAILER) return;
    if (e.key === 'F10') { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) ST.open ? smClose() : smOpen(); return; }
    if (!ST.open) return;
    const k = typeof keyOf === 'function' ? keyOf(e) : e.key.toLowerCase();
    e.preventDefault(); e.stopImmediatePropagation();
    if (k === 'arrowup' || k === 'w') move(-1);
    else if (k === 'arrowdown' || k === 's') move(1);
    else if (k === 'arrowleft' || k === 'a') side(-1);
    else if (k === 'arrowright' || k === 'd') side(1);
    else if (!e.repeat && (k === 'enter' || k === 'e' || k === ' ')) confirm();
    // Esc closes the whole menu at once (user 2026-11-25: "to get out you need to press esc twice or three times before it
    // properly returns to the game. On the first press the menu comes back": back() first closed the open group, then the
    // extra page); Backspace (and the pad's circle) still step back one level
    else if (!e.repeat && k === 'escape') smClose();
    else if (!e.repeat && k === 'backspace') back();
    else if (!e.repeat && k === 'r') { const r = ST.rows[ST.sel]; if (r && r.kind === 'r') { resetCtl(r.id); draw(); } }   // R: the row back to its default
    else if (!e.repeat && k === 'p') { const r = ST.rows[ST.sel]; if (r && r.kind === 'r' && window.mpKey) mpKey(r.id); }   // music preview
  }, true);
  addEventListener('keyup', e => { if (window.GVM_TRAILER) return; if (ST.open || e.key === 'F10') { e.stopImmediatePropagation(); } }, true);

  Object.assign(window, {smOpen, smClose, smDraw: draw, SM: ST});
})();
