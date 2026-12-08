// NOT THE GAME - the sprite library (the "Sprites" tab): every billboard sprite the viewer knows, as a thumbnail with an
// opacity slider, for testing. A sprite is keyed the way the game draws it: CLUT x, CLUT y and texture page (gvmfx.js
// fxBoards), so one slider covers the viewer-mode copy (fx.js) and the game-mode board (gamevm.js gvmBoards) alike.
// Sets that share a CLUT and page (blood and bloodB) share a slider: in game mode nothing else tells them apart.
//   sources   models/fx_common.json (record-spawned sets), the room's .fx.json (moths, fire), models/shadow.json (the
//             drop shadow and its two pool rows, dropshadow.js), and any game-mode board not in those (added live)
//   opacity   a multiplier on the sprite's alpha, 0..200%, kept per browser (localStorage). Above 100% only
//             half-transparent texels change: an opaque texel stays opaque (sprClamp), a transparent one transparent.
//   blood     shader list "blood 20% more opaque" (fx.js bloodOpacity) multiplies on top of the slider.
const SPR = {items: new Map(), op: {}, el: null, open: false};
try { SPR.op = JSON.parse(localStorage.getItem('reTyrant.sprOp') || '{}') || {}; } catch (e) { SPR.op = {}; }
function sprKey(cx, cy, tp) { return cx + ',' + cy + ',' + (tp & 31); }
function sprOp(key) { const v = SPR.op[key]; return typeof v === 'number' ? v : 1; }
// a board key 'u,v,w,h,clut,tp' (fxBoards) -> the library key
function sprBoardKey(k) {
  const a = k.split(','), c = +a[4];
  return sprKey((c & 63) * 16, c >> 6, +a[5]);
}
// alpha above 1 would overshoot NormalBlending (2 x src - dst): clamp after the texture multiplies in. A material that
// already rewrites its alpha (fx.js rfxStp) clamps there instead.
function sprClamp(M) {
  if (M.onBeforeCompile && M.onBeforeCompile !== Object.getPrototypeOf(M).onBeforeCompile) return M;
  M.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>',
    '#include <map_fragment>\n diffuseColor.a = min(diffuseColor.a, 1.0);'); };
  M.customProgramCacheKey = () => 'sprClamp';
  M.needsUpdate = true;
  return M;
}

// --- entries --------------------------------------------------------------------------------------------------------
// thumb: a function drawing into a 2D context of w x h, or an ImageData
function sprAdd(key, name, note, w, h, thumb) {
  let it = SPR.items.get(key);
  if (it) { if (!it.names.includes(name)) { it.names.push(name); sprRender(); } return it; }
  it = {key, names: [name], note: note || '', w, h, thumb};
  SPR.items.set(key, it); sprRender();
  return it;
}
function sprAtlasThumb(img, uv) {
  return (g) => g.drawImage(img, uv[0], uv[1], uv[2], uv[3], 0, 0, uv[2], uv[3]);
}
function sprBiggest(set) {   // the largest frame of a set: the one that shows the most of the sprite
  let b = set.uv[0]; for (const r of set.uv) if (r[2] * r[3] > b[2] * b[3]) b = r; return b;
}
function sprLoadImage(src) {
  return new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
}
(async () => {
  try {
    const d = await (await fetch('models/fx_common.json', {cache: 'no-store'})).json(), im = await sprLoadImage('models/' + d.atlas);
    if (im) for (const [n, s] of Object.entries(d.sets)) if (s.clut) {
      const uv = sprBiggest(s);
      sprAdd(sprKey(s.clut[0], s.clut[1], s.tpage), n, s.note, uv[2], uv[3], sprAtlasThumb(im, uv));
    }
  } catch (e) {}
  try {
    const d = await (await fetch('models/shadow.json', {cache: 'no-store'})).json();
    const names = {491: 'drop shadow', 492: 'pool (red, blood)', 493: 'pool (green)'};
    for (const [row, pal] of Object.entries(d.pal)) {
      const px = new ImageData(d.w, d.h);
      d.idx.forEach((line, y) => { for (let x = 0; x < d.w; x++) {
        const c = pal[parseInt(line[x], 16)], o = (y * d.w + x) * 4; if (!c) continue;
        // ABR 0 at colour 0x20: the texel lands at a quarter, half over the floor - shown here over the checker
        px.data[o] = (c & 31) * 8.23 * 0.25; px.data[o + 1] = (c >> 5 & 31) * 8.23 * 0.25; px.data[o + 2] = (c >> 10 & 31) * 8.23 * 0.25;
        px.data[o + 3] = c & 0x8000 ? 128 : 255; } });
      sprAdd(sprKey(d.clut[0], +row, 25), names[row] || 'shadow row ' + row, 'OBJ.DAT 0x6F, 8006DF9C (dropshadow.js)', d.w, d.h, px);
    }
  } catch (e) {}
})();
// fx.js calls this when a room's effects load (moth, fire)
async function sprRoomFx(d) {
  const im = await sprLoadImage('models/' + d.atlas); if (!im) return;
  for (const n of ['moth', 'fire']) { const s = d[n]; if (!s || !s.clut) continue;
    const uv = sprBiggest(s); sprAdd(sprKey(s.clut[0], s.clut[1], s.tpage), n, 'room effect ' + d.id, uv[2], uv[3], sprAtlasThumb(im, uv)); }
}
// gamevm.js calls this with a game-mode board's first texture (rows top-down, alpha 254 = STP)
function sprBoardSeen(b) {
  const key = sprBoardKey(b.key);
  if (SPR.items.has(key) || !b.rgba) return key;
  const px = new ImageData(b.w, b.h);
  for (let i = 0; i < b.rgba.length; i += 4) {
    px.data[i] = b.rgba[i]; px.data[i + 1] = b.rgba[i + 1]; px.data[i + 2] = b.rgba[i + 2];
    px.data[i + 3] = !b.rgba[i + 3] ? 0 : b.semi === 1 && b.rgba[i + 3] === 254 ? 128 : 255;
  }
  const k = key.split(',');
  sprAdd(key, 'game sprite', `seen in game mode: CLUT (${k[0]}, ${k[1]}), page ${k[2]}`, b.w, b.h, px);
  return key;
}

// --- live opacity ---------------------------------------------------------------------------------------------------
// fx.js sprites carry userData.sprKey and userData.sprBase (their own opacity before the slider); 30 Hz, so a slider
// moves sprites that are already on screen
function sprApply(sp) {
  const u = sp.userData; if (!u || !u.sprKey) return;
  const v = (u.sprBase === undefined ? 1 : u.sprBase) * sprOp(u.sprKey);
  if (sp.material.opacity !== v) sp.material.opacity = v;
}
gameEvery(() => {
  if (typeof rfxItems !== 'undefined') for (const p of rfxItems) if (p.sp) sprApply(p.sp);
  if (typeof rfxEmbers !== 'undefined') for (const p of rfxEmbers) if (p.sp) sprApply(p.sp);
  if (typeof rfxS !== 'undefined') for (const s of rfxS) if (s.sp) sprApply(s.sp);
  if (typeof GVM !== 'undefined' && GVM.boards) for (const sp of GVM.boards.values()) sprApply(sp);
});

// --- the panel ------------------------------------------------------------------------------------------------------
function sprSave() { try { localStorage.setItem('reTyrant.sprOp', JSON.stringify(SPR.op)); } catch (e) {} }
function sprThumb(it) {
  const S = Math.min(4, 64 / Math.max(it.w, it.h)), c = document.createElement('canvas');
  c.width = it.w; c.height = it.h; c.className = 'sprThumb';
  c.style.width = it.w * S + 'px'; c.style.height = it.h * S + 'px';
  const g = c.getContext('2d');
  if (it.thumb instanceof ImageData) g.putImageData(it.thumb, 0, 0); else it.thumb(g);
  return c;
}
let sprRenderPending = false;
function sprRender() {
  if (!SPR.el || !SPR.open || sprRenderPending) return;
  sprRenderPending = true;
  requestAnimationFrame(() => {
    sprRenderPending = false;
    const list = SPR.el.querySelector('#sprList'); list.textContent = '';
    for (const it of SPR.items.values()) {
      const card = document.createElement('div'); card.className = 'sprCard'; card.title = it.note + '\nkey ' + it.key;
      const tw = document.createElement('div'); tw.className = 'sprTw'; tw.appendChild(sprThumb(it)); card.appendChild(tw);
      const nm = document.createElement('div'); nm.className = 'sprName'; nm.textContent = it.names.join(', '); card.appendChild(nm);
      const row = document.createElement('div'); row.className = 'sprRow';
      const sl = document.createElement('input'); sl.type = 'range'; sl.min = 0; sl.max = 200; sl.step = 5; sl.value = Math.round(sprOp(it.key) * 100);
      const val = document.createElement('span'); val.className = 'sprVal'; val.textContent = sl.value + '%';
      sl.oninput = () => { SPR.op[it.key] = sl.value / 100; if (SPR.op[it.key] === 1) delete SPR.op[it.key]; val.textContent = sl.value + '%'; sprSave(); };
      sl.ondblclick = () => { sl.value = 100; sl.oninput(); };
      row.appendChild(sl); row.appendChild(val); card.appendChild(row);
      list.appendChild(card);
    }
  });
}
function sprShow(on) {
  SPR.open = on;
  if (SPR.el) SPR.el.style.display = on ? '' : 'none';
  const b = document.getElementById('sprTab'); if (b) b.classList.toggle('on', on);
  if (on) sprRender();
}
setTimeout(function sprInit() {
  const bar = document.getElementById('tabs');
  if (!bar || !bar.children.length) { setTimeout(sprInit, 200); return; }   // catalog_view.js fills the tabs first
  const st = document.createElement('style');
  st.textContent = `#sprLib{position:absolute;left:350px;top:52px;width:440px;max-height:calc(100vh - 70px);overflow:auto;z-index:3;
    background:#000c;padding:8px;border-radius:6px;font:12px sans-serif;color:#ddd}
  #sprLib .sprHead{display:flex;gap:6px;align-items:center;margin-bottom:6px}
  #sprLib .sprHead b{flex:1}
  #sprList{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:6px}
  .sprCard{background:#1c1f25;border:1px solid #333a44;border-radius:4px;padding:4px}
  .sprTw{height:72px;display:flex;align-items:center;justify-content:center;border-radius:3px;
    background:repeating-conic-gradient(#555 0 25%,#333 0 50%) 0 0/12px 12px}
  .sprThumb{image-rendering:pixelated}
  .sprName{margin:3px 0 1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .sprRow{display:flex;align-items:center;gap:4px}.sprRow input{flex:1;min-width:0}.sprVal{width:36px;text-align:right;opacity:.8}
  body.noui #sprLib{display:none !important}`;
  document.head.appendChild(st);
  const el = document.createElement('div'); el.id = 'sprLib'; el.style.display = 'none';
  el.innerHTML = '<div class="sprHead"><b>Sprite library (not the game: opacity for testing)</b>' +
    '<button id="sprReset" title="every slider back to 100%">reset all</button><button id="sprClose" title="close">&times;</button></div>' +
    '<div style="opacity:.6;margin-bottom:6px">One slider per CLUT + page, viewer and game mode. Double-click a slider: 100%.</div><div id="sprList"></div>';
  document.body.appendChild(el); SPR.el = el;
  el.querySelector('#sprClose').onclick = () => sprShow(false);
  el.querySelector('#sprReset').onclick = () => { SPR.op = {}; sprSave(); sprRender(); };
  const b = document.createElement('button'); b.id = 'sprTab'; b.textContent = 'Sprites'; b.title = 'Sprite library: thumbnails and an opacity slider each (testing)';
  b.onclick = e => { e.stopPropagation(); sprShow(!SPR.open); };
  bar.appendChild(b);
}, 0);
