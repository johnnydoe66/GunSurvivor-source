// NOT THE GAME - the sound output device (user 2026-12-07: "add the buttons for the audio devices, so that I can select
// where to put the sound"; 2026-12-08: "You didn't add sound device selection for PC and VR modes" and "People complain
// they see microphone message when playing in VR and that VR modes don't switch to Oculus headphones automatically").
// F10 > Sound output: one choice for the PC screen and one for VR (WebXR and SteamVR). VR's default is "the headset":
// the first output whose name is a headset's (Oculus Virtual Audio Device for Quest Link / Air Link, Rift, Index, Vive,
// Pico, Virtual Desktop, then Steam Streaming Speakers). The page follows html.xrPres (xr.js): entering VR moves every
// sound to the VR choice, leaving it moves it back. Kept by the device's name (localStorage gsAudDev = PC,
// gsAudDevVR = VR, '' = system default / 'auto' = headset), so it survives a new device id.
// NO MICROPHONE: the launcher starts Edge with --use-fake-ui-for-media-stream, and with it enumerateDevices already gives
// every output by name (measured 2026-12-08, Edge 158 headless: 8 outputs with names before any getUserMedia,
// setSinkId works). The getUserMedia fallback of 2026-12-07 opened the real microphone (Windows / Quest "microphone in
// use" message) and is gone: without names the list shows "system default" only.
// Loaded after app.js / appsave.js (SET_EXTRA) and before any audio code.
(function () {
  const AD = window.AD = {pc: '', vr: 'auto', vrOn: false, name: '', id: '', list: [], ctx: new Set(), err: ''};
  try { AD.pc = localStorage.getItem('gsAudDev') || ''; const v = localStorage.getItem('gsAudDevVR'); AD.vr = v === null ? 'auto' : v; } catch (e) {}
  const HEADSET = [/oculus|quest|rift|\bmeta\b/i, /valve|index|vive|pico|virtual desktop|reverb|mixed reality|varjo|pimax/i, /steam streaming speakers/i];

  // every AudioContext made from now on is registered and sent to the chosen device
  const Orig = window.AudioContext;
  if (Orig && !Orig.__ad) {
    class ADContext extends Orig {
      constructor(o) { super(o); AD.ctx.add(this); if (AD.id) sinkCtx(this); }
    }
    ADContext.__ad = true;
    window.AudioContext = ADContext;
    if (window.webkitAudioContext) window.webkitAudioContext = ADContext;
  }
  function sinkCtx(c) {
    if (!c.setSinkId || c.state === 'closed') return;
    const want = AD.id || '';
    if ((c.sinkId || '') === want) return;
    c.setSinkId(want).catch(e => { AD.err = String(e); console.warn('[audiodev] ctx', e); });
  }
  // <audio>/<video>: on every play (cheap: setSinkId only when it differs)
  const play0 = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    const want = AD.id || '';
    if (this.setSinkId && (this.sinkId || '') !== want) {
      const el = this, a = arguments;
      return this.setSinkId(want).catch(e => { AD.err = String(e); }).then(() => play0.apply(el, a));
    }
    return play0.apply(this, arguments);
  };
  // the device for the current mode: VR 'auto' = the first headset output found, else the system default
  function pick() {
    const want = AD.vrOn ? AD.vr : AD.pc;
    let d = null;
    if (want === 'auto') { for (const re of HEADSET) { d = AD.list.find(x => re.test(x.name) && !/microphone/i.test(x.name)); if (d) break; } }
    else if (want) d = AD.list.find(x => x.name === want);
    AD.id = d ? d.id : ''; AD.name = d ? d.name : '';
  }
  function applyAll() {
    pick();
    for (const c of AD.ctx) sinkCtx(c);
    for (const el of document.querySelectorAll('audio, video')) {
      const want = AD.id || '';
      if (el.setSinkId && (el.sinkId || '') !== want) el.setSinkId(want).catch(() => {});
    }
  }

  async function refresh() {
    let L = [];
    try { L = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput'); } catch (e) { AD.err = String(e); }
    // Windows' "Default -" and "Communications -" entries repeat a real device: the default stays as "system default"
    AD.list = L.filter(d => d.deviceId !== 'default' && d.deviceId !== 'communications' && d.label).map(d => ({id: d.deviceId, name: d.label}));
    if (!AD.list.length && L.length) AD.err = 'no device names';
    fill(); applyAll();
    return AD.list.length;
  }
  const short = n => n.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, '');
  function fillSel(id, cur, auto) {
    const sel = document.getElementById(id); if (!sel) return;
    sel.innerHTML = '';
    const add = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); };
    if (auto) add('auto', 'the headset');
    add('', 'system default');
    for (const d of AD.list) add(d.name, short(d.name));
    if (cur && cur !== 'auto' && !AD.list.some(d => d.name === cur)) add(cur, short(cur) + ' (not found)');
    sel.value = cur;
  }
  function fill() {
    fillSel('audDev', AD.pc, false); fillSel('audDevVR', AD.vr, true);
    fillSel('svAudPc', AD.pc, false); fillSel('svAudVr', AD.vr, true);   // the start screen's own pickers (startvid.js)
    const b = document.getElementById('audDevRefresh'); if (b) b.dataset.v = AD.list.length ? AD.list.length + ' found' : (AD.err ? 'no access' : 'none');
  }
  function choose(vr, name) {
    if (vr) AD.vr = name; else AD.pc = name;
    try { localStorage.setItem(vr ? 'gsAudDevVR' : 'gsAudDev', name); } catch (e) {}
    fill();   // F10 and the start screen pickers show the same choice
    applyAll();
    if (typeof gvmInfo === 'function') gvmInfo((vr ? 'VR' : 'PC') + ' sound: ' + (name === 'auto' ? 'the headset' : short(name) || 'system default'));
  }
  window.audDevRefresh = refresh; window.audDevChoose = choose;
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', () => refresh());
  // PC <-> VR: xr.js sets html.xrPres while a headset session runs
  function watch() {
    const on = document.documentElement.classList.contains('xrPres');
    if (on === AD.vrOn) return;
    AD.vrOn = on; applyAll();
    console.log('[audiodev]', on ? 'VR' : 'PC', '->', AD.name || 'system default');
  }
  new MutationObserver(watch).observe(document.documentElement, {attributes: true, attributeFilter: ['class']});

  // F10: its own group (settings.js reads SET_EXTRA at load)
  (window.SET_EXTRA = window.SET_EXTRA || []).push(['Sound output', [['audDev', 'PC sound goes to'], ['audDevVR', 'VR sound goes to'], ['audDevRefresh', 'look for devices again']]]);
  addEventListener('DOMContentLoaded', () => {
    const box = document.createElement('div'); box.style.display = 'none';
    const sel = document.createElement('select'); sel.id = 'audDev';
    sel.title = 'NOT the game: where the sound plays on the PC screen - the PC\'s speakers, headphones or any other output Windows has. Kept for the next start.';
    sel.onchange = () => choose(false, sel.value);
    const sv = document.createElement('select'); sv.id = 'audDevVR';
    sv.title = 'NOT the game: where the sound plays in VR (WebXR and SteamVR). "the headset" finds the headset\'s own output (Oculus / Quest, Index, Vive, Pico, Virtual Desktop, Steam Streaming) by itself.';
    sv.onchange = () => choose(true, sv.value);
    const b = document.createElement('button'); b.id = 'audDevRefresh'; b.textContent = 'refresh';
    b.title = 'list the sound outputs again (after plugging in or switching on a headset)';
    b.onclick = () => refresh();
    box.append(sel, sv, b); document.body.appendChild(box);
    fill(); refresh(); watch();
  });
})();
