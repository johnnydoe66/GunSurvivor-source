// Gun Survivor app: the exit save and the virtual memory cards (GunSurvivor-App, play.html only; user request 2026-11-02:
// "automatic quicksave upon exiting so that accidental quitting doesn't break experience", "virtual memory card to be
// always hooked up, saved as timestamped PSX compatible memcard data", "if the player reaches the ps1 memcard slot limit,
// a new memcard is automatically created as an iteration", "memcard slot menu to insert or change psx memcards").
// Loaded right after app.js (before settings.js reads SET_EXTRA). Worker side: re-tyrant/viewer/gvmsave_w.js.
//
// Exit save: every way out writes a savestate first, kind 'exit' (savemenu.js lists the newest on top as AUTO (EXIT); the
// start screen offers it: Enter or the line under the title continues from it).
//   F10 > quit, double Esc, Alt+F4 when the page sees it: window.gsQuit (app.js quit() calls it) asks the worker for the
//     save (gsExit) and quits when it answers, or after EXIT_WAIT_MS (5 s) whatever happened.
//   the window's close button, Alt+F4 taken by Windows, the taskbar: beforeunload. The page asks for the leave-page
//     dialog (the only way to keep the page alive) and the WORKER writes the save itself and then POSTs /app/quit?now=1,
//     so the launcher closes Edge over the dialog 200 ms later (launcher.c marks the profile closed cleanly).
//   Windows shutting down / logging off: the launcher's hidden window gets WM_QUERYENDSESSION and answers GET /app/wait
//     (long poll here) with {"exit":1}; the page then quits as F10 > quit does (the launcher holds the session 8 s).
//   No save is made on the title screen, the attract demo, a menu before the first start or with no game running (the
//     worker's gstWhyNot); a movie, a loading line or a room load is waited out (up to 3 s), then skipped.
// Memory cards (data\memcards\*.mcd, raw 128 KiB PS1 images: MemcardRex, DuckStation, ePSXe, PS2 MCA/uLaunchELF read them;
//   NOTES.md "Memory cards"): slots.json = {on, p: [port 1 card, port 2 card]}. With "memory card always inserted" on (the
//   default) port 1 always holds a card: the one it held last, else the newest, else a new formatted one. Every save the
//   game writes reaches the file within half a second of its last sector (gvmsave_w.js QUIET), written whole (.tmp +
//   replace), and each save on it is exported as a single-save .mcs to data\memcards\export\. A card with no free
//   directory frame is replaced by the next card of the series (Memcard YYYY-MM-DD HH:MM #n+1) the moment the game asks for
//   its save screen, before the game reads the card, so the game's own "card full" screen never comes up.
//   F4 (or F10 > Memory card > memory cards) opens the card menu: insert / change / eject per port, new card.
(function () {
  const EXIT_WAIT_MS = 5000, EXIT_TRIES = 60;   // 60 x 50 ms in the worker: a movie or a room load may end meanwhile
  const two = n => String(n).padStart(2, '0');
  const gameW = () => typeof GVM !== 'undefined' && GVM.on && GVM.worker;
  const inPlay = () => gameW() && GVM.L && !GVM.L.title;   // the worker checks again (gstWhyNot)
  const say = t => { if (typeof gvmInfo === 'function') gvmInfo(t); };

  // ---------------- exit save ----------------
  const EX = {id: 0, wait: null, quitting: false, sent: false};
  function exitMsg(quit) {
    const t = Date.now(), name = window.SV && SV.svName ? SV.svName('exit', t) : 'st_exit_' + t;
    let place = '';
    try { if (GVM.sr && typeof mapNameOf === 'function') place = mapNameOf(GVM.sr); } catch (e) {}
    const thumb = window.SV && SV.thumbBytes ? SV.thumbBytes() : null;
    return {type: 'gsExit', id: ++EX.id, name, meta: {v: 2, t, kind: 'exit', place}, thumb, quit, tries: EXIT_TRIES};
  }
  // F10 > quit / double Esc / session end: save, then quit (raw = app.js's own quit: POST /app/quit + window.close)
  function gsQuit(raw) {
    if (EX.quitting) return;
    EX.quitting = true;
    const w = gameW();
    if (!w || !inPlay()) { EX.sent = true; raw(); return; }
    say('saving before quitting...');
    const m = exitMsg(false), done = () => { if (EX.wait) { clearTimeout(EX.wait); EX.wait = null; } EX.sent = true; raw(); };
    const on = e => { const d = e.data; if (d && d.type === 'gsExitDone' && d.id === m.id) { w.removeEventListener('message', on); done(); } };
    w.addEventListener('message', on);
    EX.wait = setTimeout(() => { w.removeEventListener('message', on); done(); }, EXIT_WAIT_MS);
    w.postMessage(m, m.thumb ? [m.thumb] : []);
  }
  window.gsQuit = gsQuit;
  addEventListener('beforeunload', e => {
    if (EX.sent) return;   // our own quit, the save is written
    const w = gameW();
    if (!w || !inPlay()) return;
    EX.sent = true;
    const m = exitMsg(true);
    w.postMessage(m, m.thumb ? [m.thumb] : []);   // the worker saves and quits while the dialog holds the page
    e.preventDefault(); e.returnValue = '';
  });
  addEventListener('keydown', e => {   // Alt+F4 when Edge hands it to the page (else beforeunload above)
    if (e.code === 'F4' && e.altKey) { e.preventDefault(); e.stopImmediatePropagation(); if (window.appQuit) appQuit(); }
  }, true);
  (async function poll() {   // the launcher's session-end request (server.c GET /app/wait, 20 s long poll)
    for (let fails = 0; fails < 5;) {
      try { const j = await fetch('/app/wait', {cache: 'no-store'}).then(r => r.json()); fails = 0; if (j.exit) { if (window.appQuit) appQuit(); return; } }
      catch (e) { fails++; await new Promise(r => setTimeout(r, 2000)); }
    }
  })();

  // the start screen: continue from the newest exit save (app.js startScreen calls appStartHook2)
  window.appStartHook2 = async d => {
    if (!window.SV || !SV.list) return;
    const L = await SV.list(), x = L.find(m => m.kind === 'exit');
    if (!x || d.style.display === 'none' || d.querySelector('.appCont')) return;
    const b = document.createElement('div'); b.className = 'appCont';
    b.style.cssText = 'margin-top:14px;padding:6px 16px;border:1px solid #9fe39f80;color:#9fe39f;font-size:16px;cursor:pointer';
    const pr = [x.pct >= 0 ? x.pct + '%' : '', SV.hms ? SV.hms(x.pt) : ''].filter(Boolean).join(', ');
    b.textContent = 'Enter: continue where you quit (' + (x.place || 'stage ' + x.stage + ' room ' + x.room) + (pr ? ', ' + pr : '') + ', ' + SV.when(x.t) + ')';
    b.addEventListener('click', ev => { ev.stopPropagation(); SV.load(x); });
    const sm = d.querySelector('small'); d.insertBefore(b, sm || null);
    START.exit = x;
  };
  const START = {exit: null};
  // startvid.js CONTINUE button: the newest exit save, loaded here (true = a load was started)
  window.appContinue = async () => {
    let x = START.exit;
    if (!x && window.SV && SV.list) x = (await SV.list()).find(m => m.kind === 'exit');
    if (!x || !window.SV || !SV.load) return false;
    START.exit = null; SV.msg = ''; await SV.load(x); return true;
  };
  addEventListener('keydown', e => {
    const d = document.getElementById('appStart');
    if (!d || d.style.display === 'none' || !START.exit || e.repeat) return;
    if (e.code === 'Enter' || e.code === 'NumpadEnter') { e.preventDefault(); e.stopImmediatePropagation(); const x = START.exit; START.exit = null; SV.load(x); }
  }, true);

  // ---------------- memory cards ----------------
  const MC = {open: false, el: null, sel: 0, cards: [], slots: {on: true, p: [null, null]}, live: [null, null], cache: new Map(), msg: '', busy: false, ready: null};
  window.MC = MC;
  const cardShow = n => { const m = /^Memcard_(\d{4}-\d\d-\d\d)_(\d\d)(\d\d)_(\d+)\.mcd$/.exec(n || ''); return m ? `Memcard ${m[1]} ${m[2]}:${m[3]} #${m[4]}` : (n || '').replace(/\.mcd$/i, ''); };
  const cardIter = n => { const m = /_(\d+)\.mcd$/.exec(n || ''); return m ? +m[1] : 0; };
  function cardName() {   // Memcard_YYYY-MM-DD_HHMM_<n>.mcd, n = one more than any card in the folder (the iteration)
    const d = new Date(), n = MC.cards.reduce((a, c) => Math.max(a, cardIter(c.n)), 0) + 1;
    let s = `Memcard_${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}${two(d.getMinutes())}_${n}.mcd`;
    return s;
  }
  // a formatted, empty card: the same bytes as gvmsave_w.js gsBlankCard (psx-spx; checked by tools/mcd_check.py)
  function blankCard() {
    const c = new Uint8Array(0x20000), fr = (i, f) => { const o = i * 128; f(o); let x = 0; for (let k = 0; k < 127; k++) x ^= c[o + k]; c[o + 127] = x; };
    fr(0, o => { c[o] = 0x4D; c[o + 1] = 0x43; });
    for (let i = 1; i < 16; i++) fr(i, o => { c[o] = 0xA0; c[o + 8] = 0xFF; c[o + 9] = 0xFF; });
    for (let i = 16; i < 36; i++) fr(i, o => { c.fill(0xFF, o, o + 4); c[o + 8] = 0xFF; c[o + 9] = 0xFF; });
    c.set(c.subarray(0, 128), 63 * 128);
    return c.buffer;
  }
  // the saves on a card: directory frames 1..15 (0x51 = first block of a save), title from its SC frame (Shift-JIS)
  let sjis = null; try { sjis = new TextDecoder('shift_jis'); } catch (e) {}
  function cardSaves(buf) {
    const c = new Uint8Array(buf), out = []; let used = 0;
    if (c.length !== 0x20000 || c[0] !== 0x4D || c[1] !== 0x43) return {ok: false, saves: [], used: 0};
    for (let i = 1; i < 16; i++) {
      const o = i * 128, st = c[o] | c[o + 1] << 8;
      if (st === 0x51 || st === 0x52 || st === 0x53) used++;
      if (st !== 0x51) continue;
      let name = ''; for (let k = 10; k < 31 && c[o + k]; k++) name += String.fromCharCode(c[o + k]);
      const b = i * 0x2000; let tl = 0; while (tl < 64 && c[b + 4 + tl]) tl++;
      let title = ''; try { title = sjis ? sjis.decode(c.subarray(b + 4, b + 4 + tl)).replace(/　/g, ' ').normalize('NFKC').trim() : ''; } catch (e) {}
      const size = (c[o + 4] | c[o + 5] << 8 | c[o + 6] << 16 | c[o + 7] << 24) >>> 0;
      out.push({frame: i, name, title, blocks: Math.max(1, Math.round(size / 0x2000))});
    }
    return {ok: true, saves: out, used};
  }
  const put = (u, b, t) => fetch(u, {method: 'PUT', body: b, headers: {'Content-Type': t || 'application/octet-stream'}}).then(r => { if (!r.ok) throw new Error('the game folder refused ' + u + ' (' + r.status + ')'); });
  async function cardBytes(n) {
    if (MC.cache.has(n)) return MC.cache.get(n).slice(0);
    const r = await fetch('/memcards/' + encodeURIComponent(n), {cache: 'no-store'});
    if (!r.ok) throw new Error(cardShow(n) + ' is missing (' + r.status + ')');
    const b = await r.arrayBuffer(); if (b.byteLength !== 0x20000) throw new Error(cardShow(n) + ' is not a 128 KiB card');
    MC.cache.set(n, b.slice(0)); return b;
  }
  async function cardWrite(n, buf) {
    MC.cache.set(n, buf.slice(0));
    await put('/memcards/' + encodeURIComponent(n), buf.slice(0));
    // each save as a single-save .mcs (its directory frame + its blocks): MemcardRex / PSXGameEdit / psv converters
    const c = new Uint8Array(buf), base = n.replace(/\.mcd$/i, '');
    for (const s of cardSaves(buf).saves) {
      const chain = []; let f = s.frame;
      for (let g = 0; g < 15 && f >= 1 && f <= 15; g++) { chain.push(f); const nx = c[f * 128 + 8] | c[f * 128 + 9] << 8; if (nx === 0xFFFF) break; f = nx + 1; }
      const m = new Uint8Array(128 + chain.length * 0x2000); m.set(c.subarray(s.frame * 128, s.frame * 128 + 128), 0);
      chain.forEach((b, k) => m.set(c.subarray(b * 0x2000, b * 0x2000 + 0x2000), 128 + k * 0x2000));
      try { await put('/memcards/export/' + encodeURIComponent(base + '__' + s.name.replace(/[^A-Za-z0-9_-]/g, '_') + '.mcs'), m.buffer); } catch (e) {}
    }
  }
  const saveSlots = () => put('/memcards/slots.json', JSON.stringify(MC.slots), 'application/json').catch(() => {});
  async function scan() {
    try { MC.cards = (await fetch('/app/memcards', {cache: 'no-store'}).then(r => r.json())).filter(c => c && /\.mcd$/i.test(c.n)); } catch (e) { MC.cards = []; }
    for (const c of MC.cards) { try { c.info = cardSaves(await cardBytes(c.n)); } catch (e) { c.info = {ok: false, saves: [], used: 0, err: e.message}; } }
    MC.cards.sort((a, b) => cardIter(b.n) - cardIter(a.n) || b.t - a.t);
    return MC.cards;
  }
  async function newCard() {
    if (!MC.cards.length) await scan();
    const n = cardName(), b = blankCard();
    await cardWrite(n, b);
    MC.cards.unshift({n, size: 0x20000, t: Date.now(), info: cardSaves(b)});
    return n;
  }
  // first start: slots.json, else "always inserted" -> the newest card or a new one
  function init() {
    if (MC.ready) return MC.ready;
    return (MC.ready = (async () => {
      try { const j = await fetch('/memcards/slots.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : null); if (j && Array.isArray(j.p)) MC.slots = {on: j.on !== false, p: [j.p[0] || null, j.p[1] || null]}; } catch (e) {}
      try { const v = localStorage.getItem('appMcOn'); if (v !== null) MC.slots.on = v !== '0'; } catch (e) {}
      await scan();
      for (let p = 0; p < 2; p++) if (MC.slots.p[p] && !MC.cards.some(c => c.n === MC.slots.p[p])) MC.slots.p[p] = null;   // removed by hand
      if (MC.slots.on && !MC.slots.p[0]) { MC.slots.p[0] = MC.cards.length ? MC.cards[0].n : await newCard(); await saveSlots(); }
    })().catch(e => { MC.msg = 'Memory cards unavailable: ' + (e.message || e); }));
  }
  // a new worker (game start, F9 load, restart): the cards go in at once, as if they were in the console at power-on
  async function attach(w) {
    await init();
    if (GVM.worker !== w) return;
    MC.live = [null, null];
    w.addEventListener('message', e => onWorker(w, e.data));
    if (!MC.slots.on) return;
    for (let p = 0; p < 2; p++) {
      const n = MC.slots.p[p]; if (!n) continue;
      try { const b = await cardBytes(n); if (GVM.worker !== w) return; w.postMessage({type: 'gsCard', port: p, id: n, buf: b, now: true}, [b]); }
      catch (e) { say('memory card: ' + (e.message || e)); }
    }
  }
  async function onWorker(w, m) {
    if (!m || typeof m.type !== 'string' || !m.type.startsWith('gs')) return;
    if (m.type === 'gsCardIn') { MC.live[m.port] = m.id; if (MC.open) draw(); }
    else if (m.type === 'gsCardData') {   // the game wrote a save (or erased one): to disk now
      const id = m.id || MC.live[m.port];   // a card made full -> new before the page's gsCardId arrived
      if (!id) { say('memory card NOT written: no name for the card in port ' + (m.port + 1)); return; }
      m.id = id;
      try { await cardWrite(m.id, m.buf); const c = MC.cards.find(c => c.n === m.id); if (c) { c.info = cardSaves(m.buf); c.t = Date.now(); } }
      catch (e) { say('memory card NOT written: ' + (e.message || e)); }
      if (MC.open) draw();
    } else if (m.type === 'gsCardSaved') { MC.cache.delete(m.id); }   // the worker wrote it itself (exit)
    else if (m.type === 'gsCardNew') {   // the card in port m.port was full: the worker put a blank one in its place
      const n = cardName();   // named before any await: the game's save onto it may come back at once
      if (GVM.worker === w) w.postMessage({type: 'gsCardId', port: m.port, id: n});
      MC.slots.p[m.port] = n; MC.live[m.port] = n;
      MC.cards.unshift({n, size: 0x20000, t: Date.now(), info: cardSaves(m.buf)});
      try {
        await cardWrite(n, m.buf); await saveSlots();
        say(`${cardShow(m.prev)} is full (15 blocks): ${cardShow(n)} is in port ${m.port + 1} now`);
      } catch (e) { say('memory card full, the new card was NOT written: ' + (e.message || e)); }
      if (MC.open) draw();
    }
  }
  function busy(w) {   // the worker answers whether a save is being written (a swap then would break it, as on hardware)
    return new Promise(res => {
      const on = e => { if (e.data && e.data.type === 'gsCardInfo') { w.removeEventListener('message', on); clearTimeout(t); res(e.data); } };
      const t = setTimeout(() => { w.removeEventListener('message', on); res(null); }, 1000);
      w.addEventListener('message', on); w.postMessage({type: 'gsCardQuery'});
    });
  }
  // put card n (null = eject) into port p
  async function insert(p, n) {
    const w = gameW();
    if (w) {
      const q = await busy(w);
      if (!q || q.busy) { MC.msg = q ? 'The game is writing to a memory card: wait for it to finish.' : 'The game did not answer.'; draw(); return; }
    }
    for (let o = 0; o < 2; o++) if (n && o !== p && MC.slots.p[o] === n) { MC.slots.p[o] = null; if (w) w.postMessage({type: 'gsCard', port: o, id: null, buf: null}); }   // one card cannot sit in two ports
    MC.slots.p[p] = n; await saveSlots();
    if (w) {
      if (n) { const b = await cardBytes(n); w.postMessage({type: 'gsCard', port: p, id: n, buf: b}, [b]); }
      else w.postMessage({type: 'gsCard', port: p, id: null, buf: null});
      MC.msg = n ? `${cardShow(n)} goes into port ${p + 1} (the old card comes out first, as a real swap).` : `Port ${p + 1} is empty.`;
    } else MC.msg = n ? `${cardShow(n)} will be in port ${p + 1} when the game starts.` : `Port ${p + 1} will be empty.`;
    draw();
  }
  function setOn(on) {
    MC.slots.on = !!on; try { localStorage.setItem('appMcOn', on ? '1' : '0'); } catch (e) {}
    init().then(async () => { if (MC.slots.on && !MC.slots.p[0]) MC.slots.p[0] = MC.cards.length ? MC.cards[0].n : await newCard(); saveSlots(); if (MC.open) draw(); });
  }

  // ---------------- the card menu (F4) ----------------
  const css = document.createElement('style');
  css.textContent = `
#mcMenu{position:fixed;inset:0;z-index:1001;display:flex;justify-content:center;align-items:flex-start;background:#000a;backdrop-filter:blur(3px) brightness(.6);
  font:15px/1.35 "Courier New",monospace;color:#ddd;user-select:none;cursor:default}
#mcMenu .box{margin-top:6vh;width:min(900px,96vw);max-height:88vh;display:flex;flex-direction:column}
#mcMenu h1{font-size:22px;letter-spacing:6px;text-align:center;color:#fff;margin:0 0 4px;font-weight:bold}
#mcMenu .ports{display:flex;gap:10px;margin:8px 0}
#mcMenu .ports div{flex:1;border:1px solid #9fe39f60;padding:4px 10px;font-size:13px}
#mcMenu .ports b{color:#9fe39f;font-weight:normal}
#mcMenu .list{overflow-y:auto;scrollbar-width:thin;min-height:0}
#mcMenu .c{border:1px solid #ffffff30;background:#ffffff08;margin-bottom:6px;padding:4px 10px}
#mcMenu .c.cur{outline:1px solid #ffffff90;background:#ffffff18}
#mcMenu .c .t{display:flex;justify-content:space-between;color:#fff}
#mcMenu .c .t i{font-style:normal;color:#e8c33c}
#mcMenu .c .s{font-size:12px;color:#aaa;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#mcMenu .msg{min-height:1.4em;margin-top:6px;font-size:13px;color:#e8a33c}
#mcMenu .hint{margin-top:6px;text-align:center;font-size:12px;color:#999}
#mcMenu kbd{border:1px solid #888;border-radius:3px;padding:0 4px;font-size:11px;color:#ddd}`;
  document.head.appendChild(css);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
  const rows = () => [{nw: true}].concat(MC.cards);
  function draw() {
    if (!MC.open || !MC.el) return;
    const R = rows(); MC.sel = Math.max(0, Math.min(MC.sel, R.length - 1));
    const port = p => { const n = MC.slots.p[p]; return `<div>PORT ${p + 1}: <b>${n ? esc(cardShow(n)) : 'empty'}</b>${gameW() && MC.slots.on && MC.live[p] !== n ? ' (changing)' : ''}</div>`; };
    let h = '';
    R.forEach((c, i) => {
      const cur = i === MC.sel ? ' cur' : '';
      if (c.nw) { h += `<div class="c${cur}" data-i="${i}"><div class="t"><span>+ NEW CARD</span><span>15 blocks free</span></div><div class="s">a formatted, empty card, put into port 1</div></div>`; return; }
      const inf = c.info || {saves: [], used: 0}, at = MC.slots.p.indexOf(c.n);
      const titles = inf.saves.map(s => s.title || s.name).join(' | ');
      h += `<div class="c${cur}" data-i="${i}"><div class="t"><span>${esc(cardShow(c.n))}${at >= 0 ? ` <i>[PORT ${at + 1}]</i>` : ''}</span><span>${inf.ok === false ? 'unreadable' : inf.used + '/15 blocks used'}</span></div>` +
        `<div class="s">${esc(c.n)}, written ${esc(new Date(c.t).toLocaleString())}</div><div class="s">${titles ? esc(titles) : 'no saves'}</div></div>`;
    });
    MC.el.innerHTML = `<div class="box"><h1>MEMORY CARDS</h1><div class="ports">${port(0)}${port(1)}</div>` +
      `<div style="font-size:12px;color:#999">data\\memcards: ${MC.cards.length} card${MC.cards.length === 1 ? '' : 's'}; always inserted: ${MC.slots.on ? 'on' : 'off (no card at the next start)'}</div>` +
      `<div class="list">${h}</div><div class="msg">${esc(MC.msg)}</div>` +
      `<div class="hint"><kbd>↑↓</kbd>/<kbd>W S</kbd> move <kbd>Enter</kbd>/<kbd>1</kbd> into port 1 <kbd>2</kbd> into port 2 <kbd>X</kbd> eject port 1 <kbd>Shift</kbd>+<kbd>X</kbd> eject port 2 <kbd>Esc</kbd>/<kbd>F4</kbd> close</div></div>`;
    const c = MC.el.querySelector('.c.cur'); if (c) c.scrollIntoView({block: 'nearest'});
  }
  function pause(on) { const w = gameW(); if (w) w.postMessage({type: 'menuPause', on}); if (typeof gvmAudioHold === 'function') gvmAudioHold(on && !!w); }
  async function open() {
    if ((window.SM && SM.open) || (window.SV && SV.open) || (window.LV && LV.open) || (window.CH && window.CH.open)) return;
    if (MC.open) { close(); return; }
    MC.open = true; MC.msg = '';
    if (!MC.el) {
      MC.el = document.createElement('div'); MC.el.id = 'mcMenu';
      MC.el.addEventListener('mousemove', e => { const t = e.target.closest('[data-i]'); if (t && +t.dataset.i !== MC.sel) { MC.sel = +t.dataset.i; draw(); } });
      MC.el.addEventListener('click', e => { const t = e.target.closest('[data-i]'); if (t) { MC.sel = +t.dataset.i; pick(0); } else if (!e.target.closest('.box')) close(); });
    }
    MC.back = typeof fps !== 'undefined' && fps.on;
    if (document.pointerLockElement) document.exitPointerLock();
    document.body.appendChild(MC.el); pause(true); draw();
    await init(); await scan(); draw();
  }
  function close() {
    if (!MC.open) return;
    MC.open = false; if (MC.el.parentNode) MC.el.remove(); pause(false);
    if (MC.back && typeof fps !== 'undefined' && fps.on) try { window.appRelock ? appRelock() : renderer.domElement.requestPointerLock(); } catch (e) {}   // relock.js: after Esc is up
  }
  // one card operation at a time (a second key while the first is still writing / asking the worker is dropped)
  async function op(f) {
    if (MC.op) return;
    MC.op = true;
    try { await f(); } catch (e) { MC.msg = 'Failed: ' + (e.message || e); draw(); } finally { MC.op = false; }
  }
  function pick(p) { const c = rows()[MC.sel]; if (c) op(async () => insert(p, c.nw ? await newCard() : c.n)); }
  addEventListener('keydown', e => {
    if (e.code === 'F4' && !e.altKey && !e.ctrlKey) { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) open(); return; }
    if (!MC.open) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const c = e.code, N = rows().length;
    if (c === 'ArrowUp' || c === 'KeyW') { MC.sel = Math.max(0, MC.sel - 1); draw(); }
    else if (c === 'ArrowDown' || c === 'KeyS') { MC.sel = Math.min(N - 1, MC.sel + 1); draw(); }
    else if (e.repeat) return;
    else if (c === 'Enter' || c === 'NumpadEnter' || c === 'Digit1' || c === 'Numpad1' || c === 'KeyE') pick(0);
    else if (c === 'Digit2' || c === 'Numpad2') pick(1);
    else if (c === 'KeyX') op(() => insert(e.shiftKey ? 1 : 0, null));
    else if (c === 'Escape' || c === 'Backspace') close();
  }, true);
  addEventListener('keyup', e => { if (MC.open || e.code === 'F4') { e.preventDefault(); e.stopImmediatePropagation(); } }, true);

  // F10 rows (settings.js drives these hidden controls)
  (window.SET_EXTRA = window.SET_EXTRA || []).push(['Memory card', [['appMcOn', 'memory card always inserted'], ['appMcB', 'memory cards (F4)']]]);
  addEventListener('DOMContentLoaded', () => {
    const box = document.createElement('div'); box.style.display = 'none';
    box.innerHTML = '<label title="A virtual PS1 memory card is always in port 1 (data\\memcards, raw .mcd: copy it to a real card with a PS2 and FreeMcBoot, NOTES.md). A full card is replaced by the next one of the series. Off = no card at the next start, as a console with an empty slot."><input type="checkbox" id="appMcOn" checked></label>' +
      '<label title="Lists the cards in data\\memcards: put one into port 1 or 2, take one out, make a new one (F4)."><button id="appMcB"></button></label>';
    document.body.appendChild(box);
    const cb = document.getElementById('appMcOn');
    try { cb.checked = localStorage.getItem('appMcOn') !== '0'; } catch (e) {}
    cb.addEventListener('change', () => setOn(cb.checked));
    document.getElementById('appMcB').onclick = () => { if (window.SM && SM.open && typeof smClose === 'function') smClose(); setTimeout(open, 0); };
    // every new worker gets its cards (after sound.js's own gvmStart wrapper: wrap whatever is there now)
    if (typeof gvmStart === 'function') {
      const g0 = gvmStart;
      gvmStart = function (...a) { const p = g0.apply(this, a); p.then(() => attach(GVM.worker), () => {}); return p; };
    }
    init();
  });
  Object.assign(MC, {menu: open, close, insert, scan, newCard, cardSaves, write: cardWrite, show: cardShow});
})();
