// F10 Options > Music (user 2026-11-02: "add the beta to music section to the sound options, and make it selectable
// with the preview of the music"). One row per song the demo disc has in an older form: Retail / Beta, and a preview of
// either. NOT THE GAME (the game has no such choice); the beta banks are the demo disc's own (gs_betafiles.py sounds,
// models/demo/noise_beta.*), played by the game's own sound code (gvmworker.js VT betaMus<n>).
//   choice: localStorage betaMus<n> '1' = Beta. The game worker gets them in its start map (GVM_VT, recorded with the
//     run, so recdet replays carry them) and as betaVT messages on a change: the song's next bank load (a room load
//     that changes the music) plays the chosen version; a song not playing now plays it the next time it starts.
//     betaMusPer (worker vtOnFor): on whenever any song is Beta or betaSounds is on, so betaSounds alone is the voices
//     (crawlers 37, system tone 18). Runs and saves from before this (no betaMusPer) keep betaSounds = every song.
//   migration (once, betaMusMig): betaSounds on = every song Beta, as it played before.
//   preview: a sound box of its own (gvmworker.js sndPreview, a second worker from save slot 0, never the game's): the
//     same bank the game would load, SEQ 0 looped at the game's BGM volume (read from the game's 0x80063544), live, so
//     no audio file is shipped in either build (the full build ships no Capcom data: SHIPPED_CAPCOM_ASSETS.md). The game
//     is held while the menu is open (settings.js pause); in the viewer the viewer's own music is held while one plays.
//     Stops when the menu closes, another preview starts, or P / pad square / the cell again.
//   songs (beta_audio_player data.js, retail music numbers): 1 3 10 11 14 16 22 24 27. Not listed: beta music 6, which
//     is retail music 0 (the same notes), a bank no room loads (0x800A49B8 tables), and beta 22 = retail 22 Church 2
//     with another tempo (note compare 0.999, gs_betafiles.py same_notes).
(function () {
  const SONGS = [[1, 'Library'], [3, 'Restaurant'], [10, 'Church 1'], [11, 'South and North Sewer (event)'], [14, 'Movie Theater 2'],
    [16, 'Hospital 2'], [22, 'Church 2'], [24, 'Restaurant (event)'], [27, 'Amusement Arcade']];
  const key = n => 'betaMus' + n;
  const get = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  const isBeta = n => get(key(n)) === '1';
  // migration: the old single option played every song's beta bank
  if (get('betaMusMig') === null) {
    if (get('betaSounds') === '1') for (const [n] of SONGS) if (get(key(n)) === null) set(key(n), '1');
    set('betaMusMig', '1');
  }
  const perOn = () => SONGS.some(([n]) => isBeta(n)) || get('betaSounds') === '1';
  set('betaMusPer', perOn() ? '1' : '0');
  const MP = {have: null, w: null, ready: false, want: null, cur: null, play: null, ctx: null, gain: null, t: 0, err: '', held: false};

  // the side-panel controls the F10 rows read (settings.js: rows are controls by id)
  const box = document.createElement('div'); box.id = 'musicPick';
  box.innerHTML = '<b style="display:block;margin-top:6px">Music (beta versions)</b>' + SONGS.map(([n, nm]) =>
    `<label title="Music: ${nm}. Retail = the released track; Beta = the demo disc's version (needs the demo disc import). ` +
    `Takes effect the next time this music is loaded. Not the game."><select id="${key(n)}"><option value="0">Retail</option><option value="1">Beta</option></select> ${nm}</label>`).join('');
  const at = document.getElementById('betaSounds'), lab = at && at.closest('label');
  if (lab && lab.parentNode) lab.parentNode.insertBefore(box, lab.nextSibling); else { box.style.display = 'none'; document.body.appendChild(box); }
  const sendVT = (k, on) => { if (typeof GVM !== 'undefined' && GVM.worker) GVM.worker.postMessage({type: 'betaVT', key: k, on}); };
  const perSync = () => { const p = perOn(); if ((get('betaMusPer') === '1') !== p) { set('betaMusPer', p ? '1' : '0'); sendVT('betaMusPer', p); } };
  for (const [n] of SONGS) {
    const el = document.getElementById(key(n));
    el.dataset.vt = 1;                                    // gamevm.js gvmVTWire: not a checkbox, wired here
    el.value = isBeta(n) ? '1' : '0';
    el.onchange = () => { set(key(n), el.value); sendVT(key(n), el.value === '1'); perSync(); };
  }
  if (at) at.addEventListener('change', perSync);
  if (typeof GVM_VT !== 'undefined') GVM_VT.push('betaMusPer', ...SONGS.map(([n]) => key(n)));   // the start map
  // which songs this import has (an import from before 2026-11-02 lacks Church 2): the others stay Retail
  fetch('models/demo/noise_beta.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : null).catch(() => null).then(j => {
    MP.have = new Set(j && j.swap ? j.swap.filter(b => b >= 0xE6).map(b => b - 0xE6) : []);
    for (const [n] of SONGS) document.getElementById(key(n)).disabled = !MP.have.has(n);
    if (window.smDraw) smDraw();
  });

  // ---- preview: a sound box of its own
  function boot() {
    if (MP.w) return;
    const sc = [...document.scripts].map(s => s.src).find(s => /gamevm\.js\?v=/.test(s)), v = sc ? sc.split('?v=')[1] : Date.now();
    const w = MP.w = new Worker('gvmworker.js?v=' + v); MP.ready = false; MP.err = '';
    w.onmessage = e => {
      const m = e.data;
      if (m.type === 'sndReady') { MP.ready = true; if (MP.want) { w.postMessage(MP.want); MP.want = null; } }
      else if (m.type === 'pcm') out(m.pcm);
      else if (m.type === 'sndPreview') { MP.cur = m.id >= 0 ? m : null; redraw(); }
      else if (m.type === 'error') { MP.err = m.message; console.warn('music preview:', m.message); kill(); redraw(); }
    };
    w.onerror = e => { MP.err = e.message || 'worker error'; kill(); redraw(); };
    w.postMessage({type: 'snd', cmd: 'boot', slot: 0, hq: typeof gvmHq === 'function' ? gvmHq() : true, mix: false});
  }
  function kill() { if (MP.w) { MP.w.terminate(); MP.w = null; } MP.ready = false; MP.cur = null; MP.play = null; }
  function out(pcm) {
    if (!MP.play) return;
    const A = MP.ctx || (MP.ctx = new AudioContext({sampleRate: 44100}));
    if (!MP.gain) { MP.gain = A.createGain(); MP.gain.connect(A.destination); }
    if (A.state !== 'running') A.resume().catch(() => {});
    MP.gain.gain.value = typeof gvmGainGet === 'function' ? gvmGainGet('gvmMus') : 1;   // the music mute (ribbon)
    const n = pcm.length >> 1; if (!n) return;
    const b = A.createBuffer(2, n, 44100), L = b.getChannelData(0), R = b.getChannelData(1);
    for (let i = 0; i < n; i++) { L[i] = pcm[2 * i] / 32768; R[i] = pcm[2 * i + 1] / 32768; }
    const s = A.createBufferSource(); s.buffer = b; s.connect(MP.gain);
    const now = A.currentTime;
    if (MP.t < now + 0.03 || MP.t > now + 0.5) MP.t = now + 0.08;   // start, an underrun or a stall: re-anchor
    s.start(MP.t); MP.t += n / 44100;
  }
  // the viewer's own sound (not game mode: the menu holds the game's already) waits while a preview plays
  function hold(on) {
    const A = typeof GVM !== 'undefined' && GVM.au && GVM.au.ctx;
    if (!A || (typeof GVM_PAUSE !== 'undefined' && (GVM_PAUSE.on || GVM_PAUSE.menu))) { MP.held = false; return; }
    if (on && !MP.held && A.state === 'running') { A.suspend().catch(() => {}); MP.held = true; }
    else if (!on && MP.held) { A.resume().catch(() => {}); MP.held = false; }
  }
  // the game's music volume: its BGM level 0x80063544 (u16), read from the game's worker; none = the save's
  function bgm() {
    const w = typeof GVM !== 'undefined' && GVM.on && GVM.worker;
    if (!w) return Promise.resolve(-1);
    return new Promise(res => {
      const f = e => { const m = e.data; if (m && m.type === 'peek' && m.a === 0x80063544) { w.removeEventListener('message', f); res(m.bytes[0] | (m.bytes[1] << 8)); } };
      w.addEventListener('message', f); w.postMessage({type: 'peek', a: 0x80063544, n: 2});
      setTimeout(() => { w.removeEventListener('message', f); res(-1); }, 400);
    });
  }
  function mpPlay(n, beta) {
    if (MP.play && MP.play.n === n && MP.play.beta === !!beta) { mpStop(); return; }   // the same one again = stop
    if (beta && !(MP.have && MP.have.has(n))) return;
    MP.play = {n, beta: !!beta}; MP.cur = null; MP.t = 0; hold(true); redraw();
    bgm().then(v => {
      if (!MP.play || MP.play.n !== n || MP.play.beta !== !!beta) return;
      const m = {type: 'snd', cmd: 'preview', id: n, beta: !!beta, bgm: v};
      boot(); if (MP.ready) MP.w.postMessage(m); else MP.want = m;
    });
  }
  function mpStop() {
    const was = !!MP.play; MP.play = null; MP.cur = null; MP.want = null;
    if (MP.w && MP.ready) MP.w.postMessage({type: 'snd', cmd: 'preview', id: -1});
    if (MP.ctx) { MP.ctx.close().catch(() => {}); MP.ctx = null; MP.gain = null; }
    hold(false); if (was) redraw();
  }
  function mpClose() { mpStop(); kill(); }                  // the menu closed: the preview's worker goes too
  function redraw() { if (window.SM && SM.open && window.smDraw) smDraw(); }
  const rowN = id => { const s = SONGS.find(([n]) => key(n) === id); return s ? s[0] : null; };
  // settings.js preview column for a Music row: the two versions, each a play / stop button
  function mpCells(id, esc) {
    const n = rowN(id); if (n === null) return null;
    const el = document.getElementById(id), chosen = el && el.value === '1', can = MP.have && MP.have.has(n);
    const cell = (beta, lab) => {
      const on = MP.play && MP.play.n === n && MP.play.beta === beta, live = on && MP.cur && MP.cur.id === n;
      const txt = beta && !can ? (MP.have && MP.have.size ? 'This import has no beta version of this song: run the demo disc import again.' : 'Needs the demo disc import.')
        : on ? (MP.err ? 'Preview failed: ' + MP.err : live ? '■ playing — click, P or □ to stop' : 'starting…') : '▶ click to play this version (P / □ plays the chosen one)';
      return `<div class="c${chosen === beta ? ' now' : ''}${on ? ' mp-on' : ''}" data-mp="${n}" data-beta="${beta ? 1 : 0}" style="cursor:${beta && !can ? 'default' : 'pointer'};font-size:14px;color:${on ? '#9fe39f' : '#aaa'}">${esc(txt)}<b>${lab}</b></div>`;
    };
    return cell(false, 'RETAIL') + cell(true, 'BETA');
  }
  function mpKey(id) { const n = rowN(id); if (n === null) return false; const el = document.getElementById(id); mpPlay(n, el && el.value === '1' && MP.have && MP.have.has(n)); return true; }
  Object.assign(window, {MP_SONGS: SONGS, mpPlay, mpStop, mpClose, mpCells, mpKey, MP});
})();
