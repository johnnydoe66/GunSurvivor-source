// Save / load menus for game mode (NOT THE GAME: the console saves only at the typewriter; user requests 2026-10-19 and
// 2026-11-02 "as many save and load slots as player wants ... timestamped slot with thumbnail without any limits",
// "include location name and game walkthrough percentage", "also show playtime on each save slot").
// F6 opens SAVE, F9 opens LOAD (read by e.code; again closes, the other key switches), in and out of game mode; Esc closes.
// No fixed slots: every save is a new entry (the first cell, NEW SAVE), stamped with the date and time, the game's picture
// (JPEG 320x240), the place name (the pause map's, names.js mapNameOf), the walkthrough percent and the play time (both
// from the worker, gvmsave_w.js: furthest room in game order / VBlanks in play). Picking an older entry in SAVE overwrites
// it after a question; Delete removes one after a question. LOAD lists the newest exit save first ("Auto (exit)", written
// by the app when the game is closed: GunSurvivor-App web/appsave.js), then every save newest first. The list scrolls.
// Arrows or WASD move, Enter (or a click) saves / loads. Game mode pauses while the menu is open (gvmworker.js menuPause).
// The savestate is the running VM taken between two main-loop passes (gvmworker.js gstSave, asked for the moment F6 is
// pressed), and loading restarts the worker from it (gamevm.js gvmStart(.., state), fps.js fpsState). Format and traps:
// VIEWER.md "Savestates of game mode". Storage:
//   app (GS_APP and its server answers /app/saves): files in data\saves\ - st_<stamp>.gst (state), .jpg (picture),
//     .json (meta, written last: a save without it is not listed); delete moves them to data\saves\deleted\. Entries left
//     in this browser profile's IndexedDB by older builds are copied to disk once (marked mig, the IndexedDB copy kept).
//   viewer: IndexedDB 'reTyrantSaves' (store 'meta': slot = key, time, room, thumbnail; store 'state'), any number of keys
//     (old builds used 0..9; new entries take Date.now()).
(function () {
  const COLS = 5;
  const SV = {open: false, mode: 'save', sel: 0, el: null, items: [], urls: [], pend: null, ask: null, msg: '', id: 0, back: false, disk: null, loading: false};
  window.SV = SV;   // fps.js lets its game keys (Enter = Start, WASD, Z) through to this menu while it is open
  const $ = id => document.getElementById(id);
  const gameW = () => typeof GVM !== 'undefined' && GVM.on && GVM.worker;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));

  // ---- IndexedDB (every call can fail: private window, blocked storage, quota) ----
  let dbP = null;
  function db() {
    if (dbP) return dbP;
    dbP = new Promise((res, rej) => {
      try {
        const q = indexedDB.open('reTyrantSaves', 1);
        q.onupgradeneeded = () => { const d = q.result; for (const s of ['meta', 'state']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, {keyPath: 'slot'}); };
        q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error || new Error('IndexedDB refused'));
        q.onblocked = () => rej(new Error('IndexedDB blocked by another tab'));
      } catch (e) { rej(e); }
    });
    dbP.catch(() => { dbP = null; });
    return dbP;
  }
  function tx(stores, mode, fn) {
    return db().then(d => new Promise((res, rej) => {
      const t = d.transaction(stores, mode), out = fn(t);
      t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
      t.onerror = () => rej(t.error || new Error('IndexedDB write failed')); t.onabort = () => rej(t.error || new Error('IndexedDB: aborted (storage full?)'));
    }));
  }
  const idbMeta = () => tx(['meta'], 'readonly', t => t.objectStore('meta').getAll());
  const idbPut = (meta, state) => tx(['meta', 'state'], 'readwrite', t => { if (state) t.objectStore('state').put({slot: meta.slot, buf: state}); t.objectStore('meta').put(meta); });
  const idbState = slot => tx(['state'], 'readonly', t => t.objectStore('state').get(slot));
  const idbDel = slot => tx(['meta', 'state'], 'readwrite', t => { t.objectStore('meta').delete(slot); t.objectStore('state').delete(slot); });

  // ---- the app's disk (server.c: GET /app/saves, PUT /saves/<name>, DELETE /saves/<name>) ----
  async function hasDisk() {
    if (SV.disk !== null) return SV.disk;
    if (!window.GS_APP) return (SV.disk = false);
    try { const r = await fetch('/app/saves'); SV.disk = r.ok && /json/.test(r.headers.get('Content-Type') || ''); } catch (e) { SV.disk = false; }
    return SV.disk;
  }
  const put = (u, b, t) => fetch(u, {method: 'PUT', body: b, headers: {'Content-Type': t || 'application/octet-stream'}}).then(r => { if (!r.ok) throw new Error('the game folder refused the write (' + r.status + ')'); });
  async function diskWrite(name, buf, thumb, meta) {   // meta last: a save without its .json is never listed
    await put('/saves/' + name + '.gst', buf);
    if (thumb) await put('/saves/' + name + '.jpg', thumb, 'image/jpeg');
    await put('/saves/' + name + '.json', JSON.stringify(Object.assign({}, meta, {thumb: !!thumb})), 'application/json');
  }
  const two = n => String(n).padStart(2, '0');
  function svName(kind, t) {   // st_YYYYMMDD-HHMMSS-mmm_<m|x> (local time; m = made with F6, x = exit save)
    const d = new Date(t || Date.now());
    return 'st_' + d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds()) + '-' +
      String(d.getMilliseconds()).padStart(3, '0') + '_' + (kind === 'exit' ? 'x' : 'm');
  }
  // older builds' IndexedDB slots -> disk, once each (the IndexedDB copy stays, marked mig)
  async function migrate(L) {
    for (const m of L) {
      if (m.mig) continue;
      try {
        const r = await idbState(m.slot); if (!r || !r.buf) continue;
        const name = svName('manual', m.t) + 'i' + m.slot;
        await diskWrite(name, r.buf, m.thumb || null, {v: 2, t: m.t, stage: m.stage, room: m.room, rk: m.rk, place: m.place || '', size: r.buf.byteLength, kind: 'manual', from: 'browser slot ' + (m.slot + 1)});
        m.mig = name; await idbPut(m, null);
      } catch (e) { return; }
    }
  }

  async function refresh() {
    let items = [];
    try {
      for (const u of SV.urls) URL.revokeObjectURL(u);
      SV.urls = [];
      if (await hasDisk()) {
        let L = null; try { L = await idbMeta(); } catch (e) {}
        if (L && L.some(m => !m.mig)) await migrate(L);
        const J = await fetch('/app/saves').then(r => r.json());
        items = J.filter(e => e && e.m && e.m.t).map(e => Object.assign({}, e.m, {key: e.n, src: 'disk', url: e.m.thumb ? '/saves/' + e.n + '.jpg' : null}));
      } else {
        const L = await idbMeta();
        items = (L || []).map(m => { const o = Object.assign({}, m, {key: m.slot, src: 'idb', url: null}); if (m.thumb) { o.url = URL.createObjectURL(m.thumb); SV.urls.push(o.url); } return o; });
      }
    } catch (e) { SV.msg = 'Saves unavailable: ' + (e.message || e) + '.'; }
    items.sort((a, b) => b.t - a.t);
    const x = items.findIndex(m => m.kind === 'exit');   // LOAD: the newest exit save on top
    if (x > 0) items.unshift(items.splice(x, 1)[0]);
    SV.items = items;
    SV.sel = Math.max(0, Math.min(SV.sel, cells().length - 1));
    draw();
    return items;
  }
  // the save list for other scripts (the app's start screen offers the newest exit save)
  async function list() { try { return await refresh(); } catch (e) { return []; } }

  // ---- the picture: the 3D view's 4:3 middle (where fpsFx puts the game's 2D picture) with the HUD canvases over it ----
  function thumbCanvas() {
    const c = document.createElement('canvas'); c.width = 320; c.height = 240;
    const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 320, 240);
    const R = renderer.domElement, r = R.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const pw = Math.min(r.width, r.height * 4 / 3), px = r.left + (r.width - pw) / 2, k = R.width / r.width;
    g.drawImage(R, (px - r.left) * k, 0, pw * k, R.height, 0, 0, 320, 240);
    const hud = $('fpsHud');
    if (hud && hud.style.display !== 'none') {
      if (hud.style.background) { g.fillStyle = hud.style.background; g.fillRect(0, 0, 320, 240); }
      for (const e of hud.querySelectorAll('canvas')) {
        const er = e.getBoundingClientRect();
        if (getComputedStyle(e).visibility === 'hidden' || !er.width || !er.height || !e.width) continue;
        g.drawImage(e, (er.left - px) / pw * 320, (er.top - r.top) / r.height * 240, er.width / pw * 320, er.height / r.height * 240);
      }
    }
    return c;
  }
  function thumb() {
    try { const c = thumbCanvas(); return c ? new Promise(res => c.toBlob(b => res(b), 'image/jpeg', 0.85)) : Promise.resolve(null); }
    catch (e) { return Promise.resolve(null); }
  }
  // synchronous JPEG bytes (the exit save from beforeunload, where no promise is waited for)
  function thumbBytes() {
    try {
      const c = thumbCanvas(); if (!c) return null;
      const s = atob(c.toDataURL('image/jpeg', 0.85).split(',')[1]), u = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
      return u.buffer;
    } catch (e) { return null; }
  }

  const css = document.createElement('style');
  css.textContent = `
#saveMenu{position:fixed;inset:0;z-index:1001;display:flex;justify-content:center;align-items:flex-start;background:#000a;
  backdrop-filter:blur(3px) brightness(.6);font:15px/1.35 "Courier New",monospace;color:#ddd;user-select:none;cursor:default}
#saveMenu .box{margin-top:5vh;width:min(1100px,96vw);max-height:90vh;display:flex;flex-direction:column;position:relative}
#saveMenu h1{font-size:22px;letter-spacing:6px;text-align:center;color:#fff;margin:0 0 4px;font-weight:bold}
#saveMenu .cnt{text-align:center;font-size:12px;color:#999;margin-bottom:10px}
#saveMenu .grid{display:grid;grid-template-columns:repeat(${COLS},minmax(0,1fr));gap:10px;overflow-y:auto;scrollbar-width:thin;padding:2px;min-height:0}
#saveMenu .s{border:1px solid #ffffff30;background:#ffffff08}
#saveMenu .s .n{display:flex;justify-content:space-between;padding:2px 8px;color:#fff;letter-spacing:1px;font-size:12px;border-bottom:1px solid #ffffff30;white-space:nowrap}
#saveMenu .s .n .x{color:#e8c33c}
#saveMenu .s.cur{outline:1px solid #ffffff90;background:#ffffff18}
#saveMenu .s.cur .n{color:#000;background:#d8d8d8}
#saveMenu .s.cur .n .x{color:#7a5a00}
#saveMenu .s .p{position:relative;aspect-ratio:4/3;background:#111;display:flex;align-items:center;justify-content:center;color:#666;font-size:12px;letter-spacing:3px}
#saveMenu .s .p img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
#saveMenu .s .i{padding:3px 8px 5px;font-size:12px;min-height:3.9em}
#saveMenu .s .i .pl{color:#9fe39f;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#saveMenu .s .i .g{color:#ddd}
#saveMenu .s .i .d{color:#999}
#saveMenu .s.off{opacity:.45}
#saveMenu .desc{display:flex;gap:14px;align-items:center;min-height:3.2em;margin-top:10px;padding-top:8px;border-top:1px solid #ffffff30;font-size:12px;color:#aaa}
#saveMenu .desc .now{width:128px;flex:none;aspect-ratio:4/3;background:#111;border:1px solid #9fe39f;position:relative}
#saveMenu .desc .now img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
#saveMenu .desc .now b{position:absolute;left:0;top:0;background:#000c;color:#fff;font-size:11px;padding:1px 6px;letter-spacing:1px;font-weight:normal}
#saveMenu .desc .err{color:#e8a33c}
#saveMenu .hint{margin-top:6px;text-align:center;font-size:12px;color:#999}
#saveMenu kbd{border:1px solid #888;border-radius:3px;padding:0 4px;font-size:11px;color:#ddd}
#saveMenu .ask{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#000b}
#saveMenu .ask div{border:1px solid #ffffff60;background:#111;padding:16px 22px;text-align:center;max-width:520px}
#saveMenu .ask p{margin:0 0 12px;color:#fff}
#saveMenu .ask span{display:inline-block;margin:0 8px;padding:2px 12px;border:1px solid #ffffff40;cursor:pointer}
#saveMenu .ask span.cur{color:#000;background:#d8d8d8}`;
  document.head.appendChild(css);

  const when = t => { try { return new Date(t).toLocaleString(undefined, {day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit'}); } catch (e) { return new Date(t).toISOString().slice(0, 19).replace('T', ' '); } };
  const placeOf = (st, rm) => { try { return typeof mapNameOf === 'function' ? mapNameOf(st + '/' + rm) : ''; } catch (e) { return ''; } };
  // play time: VBlanks in play (gvmsave_w.js), 59.94 a second -> h:mm:ss
  const hms = vb => { if (!(vb >= 0)) return ''; const s = Math.floor(vb / 59.94), h = Math.floor(s / 3600); return h + ':' + two(Math.floor(s / 60) % 60) + ':' + two(s % 60); };
  const prog = m => [m.pct >= 0 ? m.pct + '%' : '', hms(m.pt)].filter(Boolean).join(' · ');
  const where = m => m.place || 'stage ' + m.stage + ' room ' + m.room;
  const kindTxt = m => m.kind === 'exit' ? 'AUTO (EXIT)' : 'SAVE';
  // SAVE: cell 0 is NEW SAVE, then every entry; LOAD: every entry
  const cells = () => SV.mode === 'save' ? [null].concat(SV.items) : SV.items;
  const canSave = () => !!(SV.pend && SV.pend.buf);

  function draw() {
    if (!SV.open || !SV.el) return;
    const save = SV.mode === 'save', P = SV.pend, C = cells();
    let html = '';
    C.forEach((m, i) => {
      const cur = i === SV.sel ? ' cur' : '';
      if (!m) {   // NEW SAVE
        const off = !canSave() && !(P && !P.err && !P.buf);
        html += `<div class="s${cur}${off ? ' off' : ''}" data-i="${i}"><div class="n"><span>NEW SAVE</span><span>${P && P.info ? 'S' + P.info.stage + ' R' + P.info.room : ''}</span></div>` +
          `<div class="p">${P && P.url ? `<img src="${P.url}" alt="">` : 'NOW'}</div>` +
          `<div class="i">${P && P.info ? `<div class="pl">${esc(P.info.place || where(P.info))}</div><div class="g">${esc(prog(P.info))}</div><div class="d">a new entry</div>` : '<div class="d">a new entry</div>'}</div></div>`;
        return;
      }
      html += `<div class="s${cur}" data-i="${i}"><div class="n"><span class="${m.kind === 'exit' ? 'x' : ''}">${kindTxt(m)}</span><span>S${m.stage} R${m.room}</span></div>` +
        `<div class="p">${m.url ? `<img src="${esc(m.url)}" alt="" loading="lazy">` : 'NO PICTURE'}</div>` +
        `<div class="i"><div class="pl">${esc(where(m))}</div><div class="g">${esc(prog(m)) || '&nbsp;'}</div><div class="d">${esc(when(m.t))}</div></div></div>`;
    });
    if (!C.length) html = '<div class="s off"><div class="n"><span>NO SAVES</span><span></span></div><div class="p">EMPTY</div><div class="i"><div class="d">F6 saves</div></div></div>';
    const m = C[SV.sel];
    let text;
    if (SV.msg) text = `<span class="err">${esc(SV.msg)}</span>`;
    else if (save) text = !gameW() ? '<span class="err">Nothing to save: the game is not running. F9 loads a save.</span>'
      : P && P.err ? `<span class="err">Cannot save here: ${esc(P.err)}.</span>`
      : !P || !P.buf ? 'Taking the savestate...'
      : m ? `Save over this entry (${esc(where(m))}, ${esc(when(m.t))}): it is replaced by the game as it is now.`
      : `Save the game as it is now${P.info && P.info.place ? ' (' + esc(P.info.place) + ')' : ''} as a new entry.`;
    else text = m ? `Load ${m.kind === 'exit' ? 'the exit save' : 'this save'}: ${esc(where(m))}${prog(m) ? ', ' + esc(prog(m)) : ''}, saved ${esc(when(m.t))}.${gameW() ? ' The game now running is left.' : ''}` : 'No saves yet.';
    const now = save && P && P.url ? `<div class="now"><img src="${P.url}" alt=""><b>NOW</b></div>` : '';
    const ask = SV.ask ? `<div class="ask"><div><p>${esc(SV.ask.text)}</p><span data-a="1" class="${SV.ask.y ? 'cur' : ''}">YES</span><span data-a="0" class="${SV.ask.y ? '' : 'cur'}">NO</span></div></div>` : '';
    const where_ = SV.disk ? 'in the game folder (data\\saves)' : 'in this browser';
    SV.el.innerHTML = `<div class="box"><h1>${save ? 'SAVE' : 'LOAD'}</h1><div class="cnt">${SV.items.length} save${SV.items.length === 1 ? '' : 's'} ${where_}</div><div class="grid">${html}</div><div class="desc">${now}<div>${text}</div></div>` +
      `<div class="hint"><kbd>←↑↓→</kbd>/<kbd>WASD</kbd> move <kbd>Enter</kbd> ${save ? 'save' : 'load'} <kbd>Del</kbd> delete <kbd>${save ? 'F9' : 'F6'}</kbd> ${save ? 'load' : 'save'} menu <kbd>Esc</kbd> close${gameW() ? ' · game paused' : ''}</div>${ask}</div>`;
    const c = SV.el.querySelector('.s.cur'); if (c) c.scrollIntoView({block: 'nearest'});
  }

  function pause(on) { const w = gameW(); if (w) w.postMessage({type: 'menuPause', on}); if (typeof gvmAudioHold === 'function') gvmAudioHold(on && !!w); }   // the sound too (gamevm.js)

  // F6: the picture and the savestate are taken at once (before the menu covers anything), the game then pauses
  function takeState() {
    const w = gameW();
    if (SV.pend && SV.pend.url) URL.revokeObjectURL(SV.pend.url);
    SV.pend = null;
    if (!w) return;
    const P = SV.pend = {id: ++SV.id, buf: null, err: null, info: null, url: null, thumb: null, want: null};
    P.thumbP = thumb().then(b => { if (SV.pend !== P || !b) return b; P.thumb = b; P.url = URL.createObjectURL(b); draw(); return b; });
    GVM.onState = m => {
      if (m.id !== P.id || SV.pend !== P) return;
      if (m.err) P.err = m.err;
      else { P.buf = m.buf; P.info = m.info; P.info.place = placeOf(m.info.stage, m.info.room); }
      draw();
      if (P.want && P.buf) { const s = P.want; P.want = null; write(s.over); }
    };
    w.postMessage({type: 'saveState', id: P.id});
  }

  function open(mode) {
    if ((window.SM && SM.open) || (window.LV && LV.open) || (window.CH && window.CH.open) || (window.MC && MC.open)) return;
    if (SV.open) { if (SV.mode === mode) close(); else { SV.mode = mode; SV.sel = 0; SV.ask = null; SV.msg = ''; if (mode === 'save' && !SV.pend) takeState(); draw(); } return; }
    SV.open = true; SV.mode = mode; SV.sel = 0; SV.ask = null; SV.msg = '';
    if (!SV.el) {
      SV.el = document.createElement('div'); SV.el.id = 'saveMenu';
      SV.el.addEventListener('mousemove', e => { if (SV.ask) return; const t = e.target.closest('[data-i]'); if (t && +t.dataset.i !== SV.sel) { SV.sel = +t.dataset.i; draw(); } });
      SV.el.addEventListener('click', e => {
        const a = e.target.closest('[data-a]');
        if (SV.ask) { if (a) answer(a.dataset.a === '1'); return; }
        const t = e.target.closest('[data-i]');
        if (t) { SV.sel = +t.dataset.i; confirm(); } else if (!e.target.closest('.box')) close();
      });
    }
    SV.back = typeof fps !== 'undefined' && fps.on;
    if (mode === 'save') takeState();
    if (document.pointerLockElement) document.exitPointerLock();
    document.body.appendChild(SV.el);
    pause(true); draw(); refresh();
  }
  function close(resume = true) {
    if (!SV.open) return;
    SV.open = false; SV.ask = null; if (SV.el.parentNode) SV.el.remove();
    if (SV.pend && SV.pend.url) URL.revokeObjectURL(SV.pend.url);
    SV.pend = null; if (typeof GVM !== 'undefined') GVM.onState = null;
    if (!resume) return;
    pause(false);
    if (SV.back && typeof fps !== 'undefined' && fps.on) try { renderer.domElement.requestPointerLock(); } catch (e) {}
  }

  function ask(text, yes) { SV.ask = {text, yes, y: false}; draw(); }
  function answer(y) { const a = SV.ask; SV.ask = null; draw(); if (y && a) a.yes(); }

  // over: an entry to replace (null = a new one)
  async function write(over) {
    const P = SV.pend;
    if (!P || !P.buf) return;
    const t = Date.now();
    const meta = {v: 2, t, stage: P.info.stage, room: P.info.room, rk: P.info.rk, place: P.info.place || '', pct: P.info.pct, pt: P.info.pt, kind: 'manual', size: P.buf.byteLength};
    SV.msg = 'Saving...'; draw();
    try {
      if (!P.thumb && P.thumbP) await P.thumbP.catch(() => null);   // Enter can come before the picture's JPEG is ready
      if (await hasDisk()) await diskWrite(over && over.src === 'disk' ? over.key : svName('manual', t), P.buf, P.thumb, meta);
      else await idbPut(Object.assign(meta, {slot: over && over.src === 'idb' ? over.key : t, thumb: P.thumb || null}), P.buf);
      SV.msg = ''; close();
      if (typeof gvmInfo === 'function') gvmInfo(`saved: ${meta.place || 'stage ' + meta.stage + ' room ' + meta.room}, ${when(t)}`);
    } catch (e) { SV.msg = 'Save failed: ' + (e && e.message || e); draw(); }
  }
  async function stateOf(m) {
    if (m.src === 'disk') { const r = await fetch('/saves/' + m.key + '.gst'); if (!r.ok) throw new Error('the file is missing (' + r.status + ')'); return r.arrayBuffer(); }
    const r = await idbState(m.key); return r && r.buf;
  }
  async function load(m) {
    if (SV.loading) return;   // a second Enter (key repeat) started a second fpsState that stopped the first one's worker
    SV.msg = 'Loading...'; draw();
    let buf = null; SV.loading = true;
    try { buf = await stateOf(m); } catch (e) { SV.msg = 'Load failed: ' + (e && e.message || e); draw(); return; }
    finally { SV.loading = false; }
    if (!buf) { SV.msg = 'Load failed: the entry holds no savestate.'; draw(); return; }
    SV.msg = ''; close(false);   // the running game is left by fpsState, not resumed
    if (window.SV_onLoad) try { SV_onLoad(m); } catch (e) {}
    if (typeof fpsState === 'function') fpsState(buf, (m.kind === 'exit' ? 'exit save ' : 'save ') + where(m) + ' (' + when(m.t) + ')');
  }
  function confirm() {
    const C = cells(), m = C[SV.sel];
    if (SV.mode === 'save') {
      const P = SV.pend;
      if (!P || P.err) return;
      const go = () => { if (P.buf) write(m); else { P.want = {over: m}; SV.msg = ''; draw(); } };
      if (m) ask(`Overwrite this save (${where(m)}, ${when(m.t)})?`, go); else go();
    } else if (m) load(m);
  }
  function del() {
    const m = cells()[SV.sel];
    if (!m) return;
    ask(`Delete this save (${where(m)}, ${when(m.t)})?${m.src === 'disk' ? ' It goes to data\\saves\\deleted.' : ''}`, async () => {
      try {
        if (m.src === 'disk') { const r = await fetch('/saves/' + m.key, {method: 'DELETE'}); if (!r.ok) throw new Error('the game folder refused (' + r.status + ')'); }
        else await idbDel(m.key);
        SV.msg = '';
      } catch (e) { SV.msg = 'Delete failed: ' + (e && e.message || e); }
      refresh();
    });
  }
  function move(dx, dy) {
    const N = cells().length; if (!N) return;
    let i = SV.sel + dx + dy * COLS;
    i = Math.max(0, Math.min(N - 1, i));
    SV.sel = i; draw();
  }

  addEventListener('keydown', e => {
    const c = e.code;
    if (c === 'F6' || c === 'F9') {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) open(c === 'F6' ? 'save' : 'load');
      return;
    }
    if (!SV.open) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (SV.ask) {
      if (c === 'ArrowLeft' || c === 'ArrowRight' || c === 'KeyA' || c === 'KeyD' || c === 'Tab') { SV.ask.y = !SV.ask.y; draw(); }
      else if (!e.repeat && c === 'KeyY') answer(true);
      else if (!e.repeat && (c === 'KeyN' || c === 'Escape' || c === 'Backspace')) answer(false);
      else if (!e.repeat && (c === 'Enter' || c === 'NumpadEnter' || c === 'Space')) answer(SV.ask.y);
      return;
    }
    if (c === 'ArrowLeft' || c === 'KeyA') move(-1, 0);
    else if (c === 'ArrowRight' || c === 'KeyD') move(1, 0);
    else if (c === 'ArrowUp' || c === 'KeyW') move(0, -1);
    else if (c === 'ArrowDown' || c === 'KeyS') move(0, 1);
    else if (c === 'PageUp') move(0, -3);
    else if (c === 'PageDown') move(0, 3);
    else if (c === 'Home') { SV.sel = 0; draw(); }
    else if (c === 'End') { SV.sel = Math.max(0, cells().length - 1); draw(); }
    else if (e.repeat) return;
    else if (c === 'Enter' || c === 'NumpadEnter' || c === 'Space' || c === 'KeyE') confirm();
    else if (c === 'Delete') del();
    else if (c === 'Escape' || c === 'Backspace') close();
  }, true);
  addEventListener('keyup', e => { if (e.code === 'F6' || e.code === 'F9') { e.preventDefault(); e.stopImmediatePropagation(); } }, true);

  Object.assign(SV, {list, load, svName, thumb, thumbBytes, placeOf, hms, when, hasDisk, refresh: () => refresh()});
  Object.assign(window, {svOpen: open, svClose: close, SV});
  // F10 SAVE AND LOAD rows (settings.js, user mockup 2026-11-24): hidden buttons. The F10 menu closes first and the save
  // waits two frames, so the savestate picture is the game, not the menu.
  { const box = document.createElement('div'); box.style.display = 'none';
    box.innerHTML = '<label title="Opens the SAVE menu (F6): ten savestates with pictures, kept on disk in the app (in the browser here)."><button id="svSaveB"></button></label>' +
      '<label title="Opens the LOAD menu (F9): pick a savestate to go back to."><button id="svLoadB"></button></label>';
    document.body.appendChild(box);
    const go = m => () => { if (window.smClose) smClose(); requestAnimationFrame(() => requestAnimationFrame(() => open(m))); };
    $('svSaveB').onclick = go('save'); $('svLoadB').onclick = go('load'); }
})();
