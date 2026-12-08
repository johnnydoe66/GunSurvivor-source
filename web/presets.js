// NOT THE GAME - option presets and beta content off (user 2026-12-08):
//   "Create classic option preset that keeps the game without all enhancements except for controls and nice rendering"
//   "Create enhanced option preset that plays the game as it is now"
//   "I want the beta content to be off by default"
// F10 > Presets (top of the main page, settings.js): two buttons. Each option is clicked through its own checkbox, so its
// own code runs (as the Beta content "toggle all" button does); options a preset does not name stay as they are:
// picture size, AA / FSR, filtering, motion, controls, keys, pad, sound levels, HUD, text and language, VR.
//   Classic  = the game's own look and play: lighting, shadows, fills, geometry fixes, 3D stand-ins, effects, enemy
//              animation work and beta content off. Kept: controls, crouch / quick turn, HD menus and map, smooth motion,
//              resolution / AA / FSR / texture filtering, seam fix, high quality sound, loading speed.
//   Enhanced = the app as shipped on 2026-12-08 (defaults1207.js + the page defaults), beta content off.
// BETA OFF: every beta option already defaults to off in the code (gvmOpt(..., false)); a player who switched some on keeps
// them in the Edge profile. Once per profile (gsBetaOff1208) every beta key is set off before the page reads it: this file
// loads before gamevm.js / betacode.js / musicpick.js / ots.js.
(function () {
  const BETA = ['betaWin02', 'beta74', 'betaLayout', 'betaKeyHint', 'betaAlarm', 'betaLicker', 'betaTheater', 'betaDocs',
    'betaS5', 'betaS6', 'betaE1C', 'betaE1E', 'betaMap', 'betaItems', 'betaRooms', 'betaSounds', 'betaTitle', 'otsModel017'];
  const MUS = [1, 3, 10, 11, 14, 16, 22, 24, 27];   // musicpick.js SONGS
  function betaKeysOff() {
    try {
      for (const k of BETA) localStorage.setItem(k, '0');
      for (const n of MUS) localStorage.setItem('betaMus' + n, '0');
      localStorage.setItem('betaMusPer', '0'); localStorage.setItem('betaMusMig', '1');
    } catch (e) {}
  }
  try { if (!localStorage.getItem('gsBetaOff1208')) { betaKeysOff(); localStorage.setItem('gsBetaOff1208', '1'); } } catch (e) {}

  // the options each preset sets (checkbox ids); Enhanced = 1 for all of them except those listed in ENH_OFF
  const LOOK = ['envLight', 'envSmooth', 'envShadow', 'envPropShadow', 'envWindow', 'winShafts', 'lampShafts', 'envCandles', 'clubGlow',
    'glassRefl', 'ceilGrey', 'skyCut', 'skyDome', 'mansion3d', 'tunnel3d', 'nearRooms', 'sewer3d', 'tower3d', 'projBeam',
    'roachShadow', 'spiderShadow', 'envPool', 'envPoolImg', 'envFlash', 'envFlashEnemy', 'eflashAdd', 'bloodBoost', 'cutHits', 'cutBlood',
    'titlePar', 'roomFill', 'wallFix', 'wallTop', 'hospLobby', 'pipeFx', 'liftClean', 'bevelOn', 'candle3d', 'ventVapour', 'ventVapourFog',
    'waterFx', 'windFx', 'treeCrown', 'streetFx', 'moodLight', 'coastFade', 'cvVapour',
    'floorFollow', 'handTouch', 'zSteer', 'zRagdoll', 'zNav', 'zJaw', 'zFeet', 'r16OneBody', 'lkSteps', 'r0dBake',
    'aoOn', 'doorSet', 'winShaftMarch', 'mblur', 'roachShow', 'umbLogo', 'evFootLock', 'm36Fall'];
  const ENH_OFF = new Set(['aoOn', 'doorSet', 'winShaftMarch', 'mblur', 'roachShow', 'umbLogo', 'evFootLock', 'm36Fall']);
  const PRESET = {
    classic: Object.fromEntries(LOOK.map(id => [id, false]).concat(BETA.map(id => [id, false]))),
    enhanced: Object.fromEntries(LOOK.map(id => [id, !ENH_OFF.has(id)]).concat(BETA.map(id => [id, false]))),
  };
  function apply(name) {
    const P = PRESET[name]; let n = 0, miss = [];
    for (const [id, on] of Object.entries(P)) {
      const el = document.getElementById(id);
      if (!el || el.type !== 'checkbox') { miss.push(id); continue; }
      if (el.checked !== on) { el.click(); n++; }
    }
    betaKeysOff();   // beta music picks have no checkbox of their own here
    try { localStorage.setItem('gsPreset', name); } catch (e) {}
    const b = document.getElementById(name === 'classic' ? 'presetClassic' : 'presetEnhanced'); if (b) b.dataset.v = n + ' changed';
    if (typeof gvmInfo === 'function') gvmInfo((name === 'classic' ? 'Classic' : 'Enhanced') + ' preset: ' + n + ' options changed');
    if (miss.length) console.log('[presets] not on this page:', miss.join(' '));
    document.dispatchEvent(new Event('settingsRefresh'));
    return {changed: n, missing: miss};
  }
  window.gsPreset = apply; window.GS_PRESETS = PRESET;

  (window.SET_EXTRA = window.SET_EXTRA || []).push(['Presets', [['presetClassic', 'Classic: the game as it was, with the new controls and sharp picture'], ['presetEnhanced', 'Enhanced: every enhancement on, as the app plays now']]]);
  addEventListener('DOMContentLoaded', () => {
    const box = document.createElement('div'); box.style.display = 'none';
    const mk = (id, name, tip) => { const b = document.createElement('button'); b.id = id; b.textContent = 'apply'; b.title = tip; b.onclick = () => apply(name); return b; };
    box.append(
      mk('presetClassic', 'classic', 'NOT THE GAME: switches off the lighting, shadows, fills, geometry fixes, 3D stand-ins, effects, enemy animation work and beta content. Keeps your controls, resolution, anti-aliasing, FSR, texture filtering, smooth motion and HD menus. Some changes show at the next room load.'),
      mk('presetEnhanced', 'enhanced', 'NOT THE GAME: switches every enhancement on as the app ships (lighting, shadows, light shafts, fills, geometry fixes, 3D stand-ins, effects, enemy animation work); beta content stays off. Some changes show at the next room load.'));
    document.body.appendChild(box);
  });
})();
