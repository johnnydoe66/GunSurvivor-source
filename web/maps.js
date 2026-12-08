// The pause menu's MAP screen (M, or the ribbon's map button). map_screens.py writes models/maps.json and one
// models/maps/map_NN.bin per MAPTIM entry (u16 w, u16 h, 256 BGR555 CLUT, w*h indices); every rule below is the
// pause module's (STAGPROG record 20), see that file for the addresses.
//   - The room opens the page its stage init points at: the first building page listing it, or the one outdoor
//     map. Pages flip with the arrow keys (the game's L1/R1) inside the same building list.
//   - Colours (0x800C9184): CLUT group 16 + 4*room, entries +1/+2. Current room orange, a room whose doors were
//     opened blue, any other room transparent. The viewer has no save flags, so "visited" is a choice here.
//   - Marker (0x800C95C0 / 0x800CB81C): building (map x + |dx|/250, map y + |dz|/250), swapped by the row flag;
//     outdoor (map x + X/250, map y + Y/250) with the record's axis case, from the assembled map's centre. The
//     arrow points up at 0 and turns clockwise by player rotY + the row's angle (checked on all 81 rooms' walls).
//   - Not reproduced: the outdoor map's 3D zoom-in and pan (0x800CB04C) and the page-flip slide; the whole map
//     is shown flat and scrolled to the marker.
const MAPS = {data: null, img: {}, open: false, pick: null, page: 0, visit: 'all', zoom: 2, key: '', bkey: '', dkey: ''};
const MAPS_V = '1791060100';

async function mapsData() {
  if (!MAPS.data) MAPS.data = fetch('models/maps.json?v=' + MAPS_V).then(r => r.json()).catch(() => null);
  return MAPS.data;
}

function mapsImage(k) {
  if (!MAPS.img[k]) MAPS.img[k] = MAPS.data.then(d => fetch(`models/${d.maps[k].file}?v=${MAPS_V}`)).then(r => r.arrayBuffer()).then(b => {
    const dv = new DataView(b), w = dv.getUint16(4, true), h = dv.getUint16(6, true);
    const clut = new Uint16Array(256); for (let i = 0; i < 256; i++) clut[i] = dv.getUint16(8 + 2 * i, true);
    return {w, h, clut, pix: new Uint8Array(b, 520, w * h)};
  });
  return MAPS.img[k];
}

// Where we are: the game's room and player in game mode, else the viewed room model's room that holds the camera.
function mapsWhere() {
  if (typeof GVM !== 'undefined' && GVM.on && GVM.sr) {
    const [s, r] = GVM.sr.split('/').map(Number), p = typeof gvmPlayerPos === 'function' ? gvmPlayerPos() : null;
    return {stage: s, room: r, pos: p ? [p[0], p[2]] : null, rot: typeof fps !== 'undefined' ? fps.g : 0, rooms: [[s, r]]};
  }
  const rooms = evData ? evData.rooms.map(rm => [rm.stage, rm.room]) : [];
  const x = camera.position.x, z = -camera.position.z;                 // viewer = game with Y and Z flipped
  const d = controls.target.clone().sub(camera.position);
  const rot = Math.round(Math.atan2(-d.x, d.z) * 2048 / Math.PI) & 4095;   // game forward = (-sin, -cos)
  // A model can carry two room numbers over the same walls (until 2026-10-12: 0/3+0/4, 3/6+3/7, 12/11+12/12, 13/1+13/2,
  // 15/0+15/1; the cut ones now have their own CUT_ files); the one no map page lists loses, then the smaller box wins.
  const onPage = (s, r) => { const st = MAPS.d && MAPS.d.stages[s], e = st && st.rooms[r]; return e && e[1] >= 0 ? 0 : 1; };
  const hits = [];
  if (evData) for (const rm of evData.rooms) {
    const w = rm.walls || []; if (!w.length) continue;
    const xs = w.flatMap(s => [s[0], s[2]]), zs = w.flatMap(s => [s[1], s[3]]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    if (x >= x0 && x <= x1 && z >= z0 && z <= z1) hits.push([rm.stage, rm.room, onPage(rm.stage, rm.room), (x1 - x0) * (z1 - z0)]);
  }
  hits.sort((a, b) => a[2] - b[2] || a[3] - b[3]);
  const hit = hits.length ? hits[0].slice(0, 2) : null;
  const at = MAPS.pick || hit || rooms[0];
  if (!at) return null;
  const inside = hit && hit[0] === at[0] && hit[1] === at[1];
  return {stage: at[0], room: at[1], pos: inside ? [x, z] : null, rot, rooms};
}

function mapsRecolour(C, im, stage, room, list) {
  const c = im.clut.slice();
  if (C.unrecoloured_stages.includes(stage)) return c;                 // 0x800C91BC: stages 5 and 6 keep the file's
  const g = r => C.group_base + 4 * r, put = (r, v) => { c[g(r) + 1] = v[0]; c[g(r) + 2] = v[1]; };
  for (const r of list) put(r, r === room ? C.current : MAPS.visit === 'all' ? C.visited : C.hide_unvisited ? [0, 0] : [c[g(r) + 1], c[g(r) + 2]]);
  if (stage === 7) put(5, [0, 0]);                                     // 0x800C940C
  if (stage === 13 && room === 6) { put(5, C.current); for (let r = 0; r < 5; r++) put(r, C.visited); }   // 0x800C9434
  return c;
}

function mapsMarker(set, page, w, h, where) {
  if (!where || !where.pos) return null;
  const [px, pz] = where.pos, t = v => Math.trunc(v / 250);
  if (set.kind === 'outdoor') {
    const q = set.recs.find(x => x[0] === where.room); if (!q) return null;
    const [, x, z, mx, my, cs, ang] = q;
    const X = [px - x, z - pz, px - x, pz - z, x - px][cs], Y = [z - pz, x - px, pz - z, px - x, pz - z][cs];
    return {x: w / 2 + mx + t(X), y: h / 2 + my + t(Y), a: (where.rot + ang) & 4095};
  }
  const q = page.rows.find(x => x[0] === where.room); if (!q) return null;
  let dx = t(Math.abs(px - q[1])), dz = t(Math.abs(pz - q[2]));
  if (q[5]) [dx, dz] = [dz, dx];
  return {x: q[3] + dx, y: q[4] + dz, a: (where.rot + q[6]) & 4095};
}

async function mapsDraw(force) {
  if (!MAPS.open) return;
  const d = await mapsData(); if (!d) { $('mapInfo').textContent = 'models/maps.json missing: run map_screens.py'; return; }
  MAPS.d = d;
  const where = mapsWhere();
  const st = where && d.stages[where.stage], ent = st && st.rooms[where.room];
  if (!ent) { $('mapInfo').textContent = where ? `stage ${where.stage} room ${where.room}: no map in the game` : 'no room loaded'; mapsClear(); return; }
  const set = st.sets[ent[0]];
  const key = where.stage + '/' + where.room + '/' + ent[0];
  if (key !== MAPS.key) { MAPS.key = key; MAPS.page = Math.max(0, ent[1]); MAPS.scrolled = false; }
  const pages = set.kind === 'outdoor' ? [{entry: set.entry, rows: set.recs}] : set.pages;
  MAPS.page = (MAPS.page + pages.length) % pages.length;
  const page = pages[MAPS.page], im = await mapsImage(page.entry);
  const Z = MAPS.zoom, cv = $('mapCanvas'), W = im.w, H = im.h;
  const m = mapsMarker(set, page, W, H, where);
  const bkey = page.entry + '|' + where.stage + '/' + where.room + '|' + MAPS.visit;
  const dkey = bkey + '|' + Z + '|' + (m ? m.x + ',' + m.y + ',' + m.a : '-');
  if (force || dkey !== MAPS.dkey) {                              // redraw only when something moved
    MAPS.dkey = dkey;
    if (bkey !== MAPS.bkey) {                                     // palettise once per page / room / colour choice
      MAPS.bkey = bkey;
      const clut = mapsRecolour(d.colours, im, where.stage, where.room, page.rows.map(x => x[0]));
      const off = MAPS.off || (MAPS.off = document.createElement('canvas'));
      off.width = W; off.height = H;
      const oc = off.getContext('2d'), id = oc.createImageData(W, H), px = new Uint32Array(id.data.buffer);
      const rgba = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        const v = clut[i], r = Math.round((v & 31) * 255 / 31), g = Math.round((v >> 5 & 31) * 255 / 31), b = Math.round((v >> 10 & 31) * 255 / 31);
        rgba[i] = v === 0 ? 0 : (255 << 24 | b << 16 | g << 8 | r) >>> 0;   // 0x0000 is the GPU's transparent colour
      }
      for (let i = 0; i < W * H; i++) px[i] = rgba[im.pix[i]];
      oc.putImageData(id, 0, 0);
    }
    if (cv.width !== W * Z || cv.height !== H * Z) { cv.width = W * Z; cv.height = H * Z; }
    const c = cv.getContext('2d');
    c.imageSmoothingEnabled = false; c.clearRect(0, 0, cv.width, cv.height); c.drawImage(MAPS.off, 0, 0, W * Z, H * Z);
    if (m) {
      c.save(); c.translate((m.x + 0.5) * Z, (m.y + 0.5) * Z); c.rotate(m.a * Math.PI / 2048);
      c.beginPath(); c.moveTo(0, -5 * Z); c.lineTo(3.5 * Z, 4 * Z); c.lineTo(0, 2 * Z); c.lineTo(-3.5 * Z, 4 * Z); c.closePath();
      c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = Math.max(1, Z / 2); c.fill(); c.stroke(); c.restore();
    }
  }
  if (m && !MAPS.scrolled) { const box = $('mapScroll'); box.scrollLeft = m.x * Z - box.clientWidth / 2; box.scrollTop = m.y * Z - box.clientHeight / 2; MAPS.scrolled = true; }
  const tabs = $('mapPages');
  const want = pages.map(p => p.entry).join(',') + '|' + MAPS.page;
  if (tabs.dataset.k !== want) {
    tabs.dataset.k = want; tabs.innerHTML = '';
    pages.forEach((p, i) => {
      const b = document.createElement('button'), nm = d.maps[p.entry].name, fl = nm.match(/ (B?\d+F)$/);
      b.textContent = pages.length > 1 && fl ? fl[1] : nm;
      if (i === MAPS.page) b.className = 'on';
      b.onclick = () => { MAPS.page = i; MAPS.scrolled = false; mapsDraw(); }; tabs.appendChild(b);
    });
  }
  const sel = $('mapRoom'), opts = where.rooms.map(([s, r]) => s + '/' + r).join(',');
  if (sel.dataset.k !== opts) {
    sel.dataset.k = opts; sel.innerHTML = '';
    for (const [s, r] of where.rooms) { const o = document.createElement('option'); o.value = s + '/' + r; o.textContent = `stage ${s} room ${r}  ${mapNameOf(s + '/' + r)}`; sel.appendChild(o); }
  }
  sel.value = where.stage + '/' + where.room;
  $('mapInfo').textContent = `${d.maps[page.entry].name} \u00b7 MAPTIM ${page.entry} \u00b7 ${W}x${H}` +
    (m ? ` \u00b7 marker (${m.x}, ${m.y})` : where.pos ? ' \u00b7 room not on this page' : ' \u00b7 no marker: the camera is outside the room');
}

function mapsClear() {
  MAPS.dkey = MAPS.bkey = '';
  const cv = $('mapCanvas'); cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
  $('mapPages').innerHTML = ''; $('mapPages').dataset.k = '';
}

function mapsShow(on) {
  MAPS.open = on; $('mapPanel').style.display = on ? 'flex' : 'none';
  const b = $('rbMap'); if (b) b.classList.toggle('on', on);
  if (on) { MAPS.scrolled = false; MAPS.dkey = ''; mapsDraw(); }
}

(function mapsInit() {
  if (!$('mapPanel')) return;
  $('mapClose').onclick = () => mapsShow(false);
  if ($('rbMap')) $('rbMap').onclick = () => mapsShow(!MAPS.open);
  $('mapVisit').onchange = e => { MAPS.visit = e.target.value; mapsDraw(); };
  $('mapZoom').onchange = e => { MAPS.zoom = +e.target.value; MAPS.scrolled = false; mapsDraw(); };
  $('mapRoom').onchange = e => { MAPS.pick = e.target.value.split('/').map(Number); mapsDraw(); };
  addEventListener('keydown', e => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
    const k = keyOf(e);
    if (k === 'm' && !e.ctrlKey && !e.altKey && !e.metaKey) { mapsShow(!MAPS.open); e.preventDefault(); return; }
    if (!MAPS.open) return;
    if (k === 'arrowleft' || k === 'arrowright') { MAPS.page += k === 'arrowleft' ? -1 : 1; MAPS.scrolled = false; mapsDraw(); e.preventDefault(); e.stopImmediatePropagation(); }
    if (k === 'escape') mapsShow(false);
  }, true);
  let last = 0;
  (function tick(t) { requestAnimationFrame(tick); if (MAPS.open && t - last > 100) { last = t; mapsDraw(); } })(0);   // marker follows at 10 Hz
})();

// The picked room belongs to the model on screen; a new model starts from the room the camera is in.
{ const load0 = evLoad; evLoad = async id => { MAPS.pick = null; MAPS.key = ''; return load0(id); }; }
