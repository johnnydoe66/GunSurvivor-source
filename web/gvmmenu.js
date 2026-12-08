// HD item menu (NOT THE GAME, option menuHD; user 2026-10-21 "create HD inventory menu that I call on tab ... in HD with
// vector and matching fonts"). While CONPAU's item menu is up the worker leaves the menu's frames, bars, labels, cursor,
// scroll bar, digits and settable text lines out of the picture (gvmfx.js fxMenuKind / fxMenuTake / fxMenuLines) and
// sends them as B.menuHD [{k, x, y, w, h, ...}] in game pixels; this draws them at the display's resolution. Every
// shape and colour below is the sprite's own, measured from the pages (VRAM page 0x1B CLUT 320,483: bars; 0x1A CLUT
// 416,483: CONDITION / GUN frame and description box; 0x1A CLUT 368,489: list box) - see VIEWER.md "HD item menu".
// Fonts: tab labels a bold sans like the pages' own; list and description text MS Mincho (the EU font's face, as the HD
// reader). The small capitals in the fonts traced from the game's own pixels (re-tyrant/fonts_test/build_ttf.py, Sharp
// style: straight edges, the pixel steps cut to one line), loaded from models/fonts/. The traced 8x14 text font was
// tried for the list, description and labels and rejected by the user ("font looks horrible", 2026-10-21: the 1 px
// bitmap's uneven strokes blown up to HD); it stays behind MENUHD_GSTEXT, off.
// The English wording of the action labels is not from a disc (the EU menu pages were not found): Use / Equip /
// Combine / Check / Cancel, the series' own words.
'use strict';
const MENUHD = {jp: {Use: '使う', Equip: '装備', Combine: '組合せ', Check: '調べる', Cancel: 'CANCEL'},
  // [x, y in the sprite, rows]: VRAM page 0x1A, the list box (u 0, v 120; CLUT 368,489: index 15 '#', 12 '+') and the
  // CONDITION / GUN frame (u 56, v 0; CLUT 416,483: index 2), read from a headless VRAM dump (tools/vm/menushot.js VRAM=)
  caps: {
    COMB: [169, 8, ['+#####.+####+.###...###.####+.', '##.....##..##.###+.+###.##..#.', '##.....##..##.##+#.#+##.#####.',
      '##.....##..##.##.#+#.##.##..##', '##.....##..##.##.+#+.##.##..##', '+#####.+####+.##..#..##.#####+']],
    // COMBINE (HD only, user 2026-10-21 "make comb - combine"): COMB, then I and N drawn in its style (I a 2 px stem, N
    // the left half of M carried down to the right stem; fonts_test/build_ttf.py has the same two), then SELECT's E
    COMBINE: [169, 8, ['+#####.+####+.###...###.####+..##.###..##.######', '##.....##..##.###+.+###.##..#..##.###+.##.##....', '##.....##..##.##+#.#+##.#####..##.##+#.##.#####.', '##.....##..##.##.#+#.##.##..##.##.##.#+##.##....', '##.....##..##.##.+#+.##.##..##.##.##.+###.##....', '+#####.+####+.##..#..##.#####+.##.##..###.######']],
    SELECT: [169, 57, ['+#####.######.##.....######.+#####.######', '##.....##.....##.....##.....##.......##..',
      '#####+.#####..##.....#####..##.......##..', '+#####.##.....##.....##.....##.......##..',
      '....##.##.....##.....##.....##.......##..', '#####+.######.######.######.+#####...##..']],
    GUN: [7, 41, ['####.#..#.#..#', '#....#..#.##.#', '#.##.#..#.#.##', '####..##..#..#']],
    CONDITION: [26, 41, ['####.####.#..#.####.#.#####.#.####.#..#', '#....#..#.##.#.#..#.#...#...#.#..#.##.#',
      '#....#..#.#.##.#..#.#...#...#.#..#.#.##', '####.####.#..#.###..#...#...#.####.#..#']]}};
// family, file, em in game pixels (the font's unitsPerEm = its cell rows), baseline row below the cell top
const MENUFONT = {text: ['GS Text Sharp', 'GSText-Sharp.ttf', 14, 11], caps: ['GS Caps Sharp', 'GSCaps-Sharp.ttf', 8, 6],
  small: ['GS Caps Small Sharp', 'GSCapsSmall-Sharp.ttf', 6, 4]};
const MENUHD_GSTEXT = false;                                 // the traced text font for list / description / labels
// The tab labels are set in Arial Bold (2026-11-02, user "add HD fonts to the item menu too ... identical font";
// fonts_test/menutext/fitlabels.py: pixel difference 0.099 over Item / File / Map / Exit against 0.168 for the next
// face, Franklin Gothic Medium; unstretched, sx 0.97-0.99). Per label (build_labels.py): font size k (game px),
// stretch sx, the fitted box corner x0 / y0 in the 16-row label sprite, baseline y in it, each letter's pen x. The
// action words come from the EU disc's own sprites (CONPAU.BIN entry 13 = an LZSS-packed TIM list, TIM 48 = page 0x1B;
// fonts_test/menutext/eu_pages.py + build_actions.py): Arial Bold again, 0.121-0.166 (next best face 0.130-0.236),
// Combine squeezed to sx 0.77 as the game drew it.
const MENUHD_LBL = {
  Item: {k: 13.2397, sx: 0.9884, x0: 21, y0: -1, y: 11.522, l: [['I', 1.749], ['t', 5.154], ['e', 9.65], ['m', 16.838]]},
  File: {k: 13.3329, sx: 0.9792, x0: 15, y0: -1, y: 11.543, l: [['F', 1.513], ['i', 9.449], ['l', 13.028], ['e', 16.657]]},
  Map: {k: 13.1959, sx: 0.9739, x0: 14, y0: -1, y: 11.547, l: [['M', 1.494], ['a', 12.145], ['p', 19.166]]},
  Exit: {k: 13.2672, sx: 0.9804, x0: 14, y0: -1, y: 11.518, l: [['E', 1.279], ['x', 10.032], ['i', 17.292], ['t', 20.741]]},
  Use: {k: 12.567, sx: 1.0583, x0: 6, y0: -1, y: 11.72, l: [['U', 0.987], ['s', 10.569], ['e', 18.1]]},
  Equip: {k: 13.0262, sx: 0.9109, x0: 2, y0: -1, y: 11.898, l: [['E', 1.059], ['q', 9.029], ['u', 16.337], ['i', 23.715], ['p', 26.648]]},
  Combine: {k: 12.8736, sx: 0.7749, x0: 0, y0: -1, y: 11.938, l: [['C', 2.34], ['o', 9.45], ['m', 15.868], ['b', 24.295], ['i', 30.618], ['n', 33.533], ['e', 39.507]]},
  Check: {k: 12.7352, sx: 1.0289, x0: 3, y0: -1, y: 11.841, l: [['C', 1.451], ['h', 11.238], ['e', 19.409], ['c', 26.43], ['k', 33.632]]},
  Cancel: {k: 12.7967, sx: 0.9748, x0: 2, y0: -1, y: 11.871, l: [['C', 1.628], ['a', 10.722], ['n', 17.767], ['c', 25.146], ['e', 32.36], ['l', 39.152]]}};
const MENUHD_LBLFACE = 'bold %spx Arial,"Liberation Sans",Helvetica,sans-serif', MENUHD_LBLK = 13.26, MENUHD_LBLSX = 0.98;
// the traced faces that really loaded: document.fonts.check() is true for a family that was never added (no font to
// wait for), so a build without models/fonts drew COMBINE / SELECT / GUN / CONDITION in the default serif (2026-11-02)
const MENUFONT_OK = new Set();
for (const [fam, file] of Object.values(MENUFONT).filter(f => MENUHD_GSTEXT || f !== MENUFONT.text))
  try { new FontFace(fam, `url(models/fonts/${file}?v=2)`).load().then(f => { document.fonts.add(f); MENUFONT_OK.add(fam); }, () => {}); } catch (e) {}
// the EU font's palette-0 glyphs (models/font_eu.png rows 0..223) put back to their CLUT indices and drawn through the
// line's own game CLUT (pal, gvmfx.js): EU palette 0 is index 1 = the outline (49,49,74), 2..8 = the fill shades
// (57 82 115 139 172 205 222 in red, each distinct), the same index layout as the JP font's CLUTs 368,483.. (measured
// 2026-11-29: JP 483 = 0, 40/48/64 outline, 56 .. 208 fill). So outline and shades are the game's own colours for
// every line state (white, cursor blue, green). No pal: by brightness from ring (sh) to ink.
let menuEuBuf = null;
const MENU_EUTINT = new Map(), MENU_EUIDX = {49: 1, 57: 2, 82: 3, 115: 4, 139: 5, 172: 6, 205: 7, 222: 8};
function menuEuTint(ink, sh, pal) {
  const F = typeof MSG !== 'undefined' && MSG.font;
  if (!F || !F.complete || !F.naturalWidth) return null;
  const key = pal ? pal.map(c => c.join(',')).join('/') : ink.join(',') + '/' + sh.join(',');
  let c = MENU_EUTINT.get(key);
  if (c) return c;
  c = document.createElement('canvas'); c.width = 256; c.height = 224;
  const g = c.getContext('2d'); g.drawImage(F, 0, 0, 256, 224, 0, 0, 256, 224);
  const d = g.getImageData(0, 0, 256, 224), p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    if (!p[i + 3]) continue;
    const k = pal && MENU_EUIDX[p[i]];
    if (k) { for (let j = 0; j < 3; j++) p[i + j] = pal[k][j]; p[i + 3] = 255; continue; }
    const t = Math.max(0, Math.min(1, (p[i] - 49) / (222 - 49)));
    for (let j = 0; j < 3; j++) p[i + j] = Math.round(sh[j] + t * (ink[j] - sh[j]));
    p[i + 3] = 255;
  }
  g.putImageData(d, 0, 0);
  if (MENU_EUTINT.size > 16) MENU_EUTINT.clear();
  MENU_EUTINT.set(key, c);
  return c;
}
function menuHDDraw(B, r) {
  let c = document.getElementById('fpsMenu');
  const L = B && B.menuHD, dpr = window.devicePixelRatio || 1;
  if (!L || !L.length) { if (c) c.style.display = 'none'; return; }
  if (!c) {
    c = document.createElement('canvas'); c.id = 'fpsMenu';
    c.style.cssText = 'position:absolute;pointer-events:none';
    document.getElementById('fpsHud').appendChild(c);
  }
  const k = r.height / 240, W = Math.round(320 * k * dpr), H = Math.round(r.height * dpr);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  c.style.display = ''; c.style.width = 320 * k + 'px'; c.style.height = r.height + 'px';
  c.style.left = r.left + (r.width - 320 * k) / 2 + 'px'; c.style.top = r.top + 'px';
  const x = c.getContext('2d'), s = k * dpr;
  x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, W, H); x.setTransform(s, 0, 0, s, 0, 0);
  const rgb = (a, b = a, d = a) => `rgb(${a},${b},${d})`;
  const rect = (x0, y0, w, h, col) => { x.fillStyle = col; x.fillRect(x0, y0, w, h); };
  // a bevelled frame, outer bounds inclusive: light 176 outside top / left, b rows of 112, an inner rim dark top / left
  // and light bottom / right (sunken), dark outside bottom / right; the interior is left alone (the game draws in it)
  const bevel = (x0, y0, x1, y1, b, dark = 80) => {
    const i0 = x0 + b + 2, j0 = y0 + b + 2, i1 = x1 - b - 2, j1 = y1 - b - 2;
    x.beginPath(); x.rect(x0, y0, x1 - x0 + 1, y1 - y0 + 1); x.rect(i0 - 1, j0 - 1, i1 - i0 + 3, j1 - j0 + 3);
    x.fillStyle = rgb(112); x.fill('evenodd');
    rect(x0, y0, x1 - x0, 1, rgb(176)); rect(x0, y0, 1, y1 - y0, rgb(176));
    rect(x1, y0, 1, y1 - y0 + 1, rgb(dark)); rect(x0, y1, x1 - x0 + 1, 1, rgb(dark));
    rect(i0 - 1, j0 - 1, i1 - i0 + 2, 1, rgb(dark)); rect(i0 - 1, j0 - 1, 1, j1 - j0 + 2, rgb(dark));
    rect(i1 + 1, j0 - 1, 1, j1 - j0 + 3, rgb(176)); rect(i0 - 1, j1 + 1, i1 - i0 + 3, 1, rgb(176));
  };
  // the pages' small pixel capitals (COMB, SELECT, GUN, CONDITION; user 2026-10-21 "comb and select need exact font
  // match"): the traced GS Caps fonts, cell top-left at the sprite's place (MENUHD.caps), one glyph per letter with the
  // game's 1 px gap as advance. Until the font has loaded: the sprite's own pixels, '#' a full pixel, '+' the grey
  // (176) corner pixel drawn as a quarter disc into the corner its two '#' neighbours meet in; one path, so no seams
  const caps = (k, x0, y0, col) => {
    const [ox, oy, R] = MENUHD.caps[k], [fam, , em, base] = MENUFONT[R.length === 6 ? 'caps' : 'small'];
    if (MENUFONT_OK.has(fam)) {
      x.font = `${em}px "${fam}"`; x.textAlign = 'left'; x.textBaseline = 'alphabetic'; x.fillStyle = col;
      x.fillText(k, x0 + ox, y0 + oy + base); return;
    }
    const p = new Path2D(), at = (i, j) => (R[j] || '')[i] === '#';
    R.forEach((r, j) => { for (let i = 0; i < r.length; i++) {
      const X0 = x0 + ox + i, Y0 = y0 + oy + j;
      if (r[i] === '#') p.rect(X0, Y0, 1, 1);
      else if (r[i] === '+') {
        const dx = at(i + 1, j) ? 1 : at(i - 1, j) ? -1 : 0, dy = at(i, j + 1) ? 1 : at(i, j - 1) ? -1 : 0;
        if (!dx || !dy) { p.rect(X0, Y0, 1, 1); continue; }
        const cx = X0 + (dx > 0 ? 1 : 0), cy = Y0 + (dy > 0 ? 1 : 0), a = Math.atan2(-dy, -dx);
        p.moveTo(cx, cy); p.arc(cx, cy, 1, a - Math.PI / 4, a + Math.PI / 4); p.closePath();
      }
    } });
    x.fillStyle = col; x.fill(p);
  };
  const jp = typeof MSG !== 'undefined' && MSG.lang === 'jp', D = typeof msgSrc === 'function' ? msgSrc() : null;
  // a line of list / description text, cell top-left x0, y0: the traced GS Text with the game's dark ring (a 1 px ring
  // all round the ink, corners included = a 2 px mitred stroke under the fill); MS Mincho with a drop shadow before
  // the font has loaded and for Japanese
  const [tf, , tem, tbase] = MENUFONT.text;
  const gsText = MENUHD_GSTEXT && !jp && MENUFONT_OK.has(tf);
  const line = (t, x0, y0, ink, sh, mw) => {
    x.textAlign = 'left'; x.textBaseline = 'alphabetic';
    if (gsText) {
      x.font = `${tem}px "${tf}"`; x.lineJoin = 'miter'; x.miterLimit = 2; x.lineWidth = 2; x.strokeStyle = sh;
      x.strokeText(t, x0, y0 + tbase, mw); x.fillStyle = ink; x.fillText(t, x0, y0 + tbase, mw);
    } else if (jp || typeof gtTextLine !== 'function' || !gtTextLine(x, t, x0, y0, ink, sh, mw)) {
      // the HD trace of the EU font's own glyphs (gvmtrace.js; no installed face matches that 8x14 bitmap font: MS Mincho /
      // MS Gothic / SimSun bitmaps differ in 57-69 % of its pixels, fonts_test/menutext/eubmp.py); MS Mincho until
      // models/font_eu.png has loaded, and for Japanese
      if (typeof minchoAtlas === 'function' && minchoAtlas()) {    // no MS Mincho here: the same glyphs from its picture atlas
        minchoText(x, t, x0 + 1.8, y0 + 12.3, 12.5, {bold: true, layer: 'fill', style: sh}, mw);
        minchoText(x, t, x0 + 1, y0 + 11.5, 12.5, {bold: true, layer: 'fill', style: ink}, mw);
      } else {
        x.font = `bold 12.5px "MS Mincho","ＭＳ 明朝",SimSun,serif`;
        x.fillStyle = sh; x.fillText(t, x0 + 1.8, y0 + 12.3, mw); x.fillStyle = ink; x.fillText(t, x0 + 1, y0 + 11.5, mw);
      }
    }
  };
  // HD item menu off (only the names come here, gvmfx.js fx.menuNames; user 2026-11-29 "why is there a mix of
  // lowres/highres text"): an item's English name in the EU font's own 8x14 glyphs (models/font_eu.png) at game pixels,
  // 8 px a glyph as the EU drawer sets them, so it matches "Return" / "NO ITEM" and the rest of the picture. NOT THE GAME:
  // the glyphs go through this line's own CLUT index by index (menuEuTint: the game's outline and shades). Full width,
  // never squeezed: the game draws its own long names past the list field and over the scroll bar (JP item 16,
  // 11 glyphs = 154 px, measured 2026-11-29; user "why can't we draw full width?").
  const namesOnly = !L.some(o => o.k !== 't');
  const euName = (codes, x0, y0, ink, sh, mw, pal) => {
    const A = menuEuTint(ink, sh, pal); if (!A) return false;
    const cs = codes.filter(c => c !== 0xFFFE && c < 0xF000), w = cs.length * 8; if (!w) return false;
    const o = menuEuBuf || (menuEuBuf = document.createElement('canvas'));
    if (o.width < w) o.width = w; o.height = 14;
    const ox = o.getContext('2d'); ox.clearRect(0, 0, o.width, 14);
    cs.forEach((c, i) => { if (!c) return; const r = c >= 0x120 ? c - 0x120 : c; ox.drawImage(A, (r % 18) * 8, Math.floor(r / 18) * 14 + (c >= 0x120 ? 32 : 0), 8, 14, i * 8, 0, 8, 14); });
    const sm = x.imageSmoothingEnabled; x.imageSmoothingEnabled = w > mw;
    x.drawImage(o, 0, 0, w, 14, x0, y0, Math.min(w, mw), 14); x.imageSmoothingEnabled = sm;
    return true;
  };
  const descs = L.filter(e => e.k === 'desc'), T = B.text;
  // HD only (user 2026-10-21: "make sure green selection border doesn't go outside gray frame, nudge the text to the
  // right to accommodate it"): the game's 152 px cursor sprite starts left of the list's grey field (cols 8..150 of the
  // list box), so the HD cursor is clipped to that field and the list's lines move LISTNUDGE px right of its edge
  const lst = L.find(e => e.k === 'list'), LISTNUDGE = 3;
  const inList = e => { const y = e.clip ? e.clip[0] : e.y; return lst && e.x >= lst.x && e.x < lst.x + 151 && y >= lst.y + 4 && y < lst.y + 104; };
  for (const e of L) {
    const X = e.x, Y = e.y;
    if (e.k === 'over') { x.clearRect(X, Y, e.w, e.h); continue; }   // the game's picture over the list (gvmfx.js 'over')
    if (e.k === 'bar') {                                         // the tab bar: frame cols 4..236 (24..216 the action bar)
      const [a, b, dv] = e.sub ? [24, 216, [67, 115, 163]] : [4, 236, [63, 119, 175]];
      rect(X + a + 2, Y + 24, b - a, 2, 'rgba(8,8,0,0.9)');      // drop shadow rows 24..25
      // the cable out of the right end to the screen's edge: rows 12..15 (48 / 80-112 ribbed / 48 / 32), shadow 16..18
      rect(X + b + 1, Y + 16, 320 - X - b, 3, 'rgba(8,8,0,0.9)');
      const g = x.createLinearGradient(0, Y + 12, 0, Y + 16);
      g.addColorStop(0, rgb(48)); g.addColorStop(0.35, rgb(120)); g.addColorStop(0.75, rgb(56)); g.addColorStop(1, rgb(32));
      rect(X + b + 1, Y + 12, 320 - X - b, 4, g);
      rect(X + b, Y + 10, 3, 10, rgb(112)); rect(X + b, Y + 10, 3, 1, rgb(176)); rect(X + b + 2, Y + 10, 1, 10, rgb(48));
      bevel(X + a, Y + 5, X + b, Y + 23, 1, 48);
      rect(X + a + 3, Y + 8, b - a - 5, 13, rgb(8, 8, 0));
      for (const d of dv) { rect(X + d, Y + 7, 1, 1, rgb(80)); rect(X + d, Y + 8, 1, 13, rgb(48)); }
    } else if (e.k === 'lbl') {                                  // a tab's word; 1 = chosen (red), 2 = chosen, list open (grey)
      const f0 = e.t === 'Item' ? 9 : 1, fw = e.w - 1 - f0;      // the fill: cols 9..62 of Item's 64, 1..w-2 of the rest; rows 0..12
      if (e.sel === 1) { const g = x.createLinearGradient(0, Y, 0, Y + 13); g.addColorStop(0, rgb(200, 8, 8)); g.addColorStop(1, rgb(144, 8, 0)); rect(X + f0, Y, fw, 13, g); }
      else if (e.sel === 2) rect(X + f0, Y, fw, 13, rgb(88));
      const t = jp && MENUHD.jp[e.t] || e.t;
      x.textAlign = 'center';
      if (gsText) {                                              // the traced GS Text (user 2026-10-21 "sharp font for the
        x.font = `${tem}px "${tf}"`; x.textBaseline = 'alphabetic';   // tab labels too"): its 10 px caps centred in the 13 rows,
        x.letterSpacing = '-1px';                                // 7 px pitch so "Combine" (56 px at 8) squeezes less into 43
        x.fillStyle = 'rgba(0,0,0,0.6)'; x.fillText(t, X + f0 + fw / 2 + 0.6, Y + 12.1, fw - 3);
        x.fillStyle = rgb(248); x.fillText(t, X + f0 + fw / 2, Y + 11.5, fw - 3);
        x.letterSpacing = '0px';
      } else if (!jp || !/[^\x00-\x7f]/.test(t)) {             // Arial Bold, the game's face (MENUHD_LBL)
        const F = MENUHD_LBL[t]; x.textBaseline = 'alphabetic';
        const put = (ch, px, py, k, sx) => {
          x.font = MENUHD_LBLFACE.replace('%s', k); x.textAlign = 'left';
          x.save(); x.translate(px, py); x.scale(sx, 1);
          x.fillStyle = 'rgba(0,0,0,0.6)'; x.fillText(ch, 0.6, 0.6); x.fillStyle = rgb(248); x.fillText(ch, 0, 0); x.restore();
        };
        if (F) for (const [ch, px] of F.l) put(ch, X + F.x0 + px, Y + F.y0 + F.y, F.k, F.sx);
        else {
          x.font = MENUHD_LBLFACE.replace('%s', MENUHD_LBLK);
          const w = x.measureText(t).width, sx = Math.min(MENUHD_LBLSX, (fw - 3) / w);
          put(t, X + f0 + fw / 2 - w * sx / 2, Y + 10.52, MENUHD_LBLK, sx);
        }
      } else {
        x.font = `bold ${jp && /[^\x00-\x7f]/.test(t) ? 11 : 11.5}px ${jp ? '"MS Gothic",' : ''}"Arial",sans-serif`;
        x.textBaseline = 'middle';
        x.fillStyle = 'rgba(0,0,0,0.6)'; x.fillText(t, X + f0 + fw / 2 + 0.6, Y + 7.1, fw - 3);
        x.fillStyle = rgb(248); x.fillText(t, X + f0 + fw / 2, Y + 6.5, fw - 3);
      }
    } else if (e.k === 'condgun') {                              // CONDITION frame (cols 4..67, rows 5..40) over the GUN box
      x.beginPath(); x.rect(X + 4, Y + 5, 64, 42); x.rect(X + 8, Y + 8, 56, 32); x.fillStyle = rgb(112); x.fill('evenodd');
      rect(X + 4, Y + 5, 63, 1, rgb(176)); rect(X + 4, Y + 5, 1, 41, rgb(176)); rect(X + 67, Y + 5, 1, 41, rgb(80));
      rect(X + 7, Y + 7, 57, 1, rgb(80)); rect(X + 7, Y + 7, 1, 33, rgb(80)); rect(X + 64, Y + 8, 1, 32, rgb(176));
      // the ECG's grid is in the picture (gvmfx.js fxMenuTake), under the trace and the status word
      bevel(X + 4, Y + 46, X + 91, Y + 83, 2);
      x.beginPath(); x.moveTo(X + 22, Y + 41); x.lineTo(X + 26.5, Y + 46.5); x.lineTo(X + 92, Y + 46.5);   // the GUN tab's edge
      x.strokeStyle = rgb(176); x.lineWidth = 1; x.stroke();
      caps('GUN', X, Y, rgb(24, 40, 48));
      caps('CONDITION', X, Y, rgb(24, 40, 48));
      rect(X + 16, Y + 85, 56, 3, 'rgba(8,8,8,0.95)');
    } else if (e.k === 'list') {                                 // the list box at 32,40: list, scroll column, COMB / SELECT
      bevel(X + 4, Y + 5, X + 251, Y + 106, 1);
      rect(X + 4, Y + 106, 248, 1, rgb(80));
      x.fillStyle = 'rgba(128,128,136,0.5)'; x.fillRect(X + 8, Y + 8, 143, 40); x.fillRect(X + 8, Y + 64, 143, 40);
      rect(X + 151, Y + 8, 14, 96, rgb(112)); rect(X + 153, Y + 8, 1, 96, rgb(176));
      rect(X + 156, Y + 8, 8, 96, rgb(8)); rect(X + 154, Y + 23, 12, 1, rgb(112)); rect(X + 154, Y + 88, 12, 1, rgb(112));
      x.beginPath(); x.rect(X + 165, Y + 8, 84, 96); x.rect(X + 167, Y + 16, 81, 39); x.rect(X + 167, Y + 65, 81, 39);
      x.fillStyle = rgb(112); x.fill('evenodd');
      for (const [y0, y1] of [[15, 55], [64, 104]]) {
        rect(X + 166, Y + y0, 82, 1, rgb(80)); rect(X + 166, Y + y0, 1, y1 - y0, rgb(80));
        rect(X + 248, Y + y0, 1, y1 - y0 + 1, rgb(176)); rect(X + 167, Y + y1 - 1 + (y1 === 104 ? 0 : 0), 82, 1, rgb(176));
      }
      caps('COMBINE', X, Y, rgb(248));
      caps('SELECT', X, Y, rgb(248));
    } else if (e.k === 'desc') {
      if (e !== descs[0]) continue;                              // the caps and tiles make one box
      const x0 = Math.min(...descs.map(d => d.x)), x1 = Math.max(...descs.map(d => d.x + d.w));
      bevel(x0 + 5, Y + 5, x1 - 6, Y + 74, 1);
      // the Check text (worker msgState desc, gvmmsg.js msgDesc) at its slot's place, a line every 14 px
      const sl = !jp && D && T && T.slots && T.slots.find(q => q.desc !== undefined), m = sl && msgDesc(D, sl.desc);
      if (m) {
        const t = msgDecode(m.codes).replace(/\{#[0-9A-F]+\}/g, '').split('\n');
        t.forEach((ln, j) => line(ln, 160 + sl.x - 1, 120 + sl.y + 14 * j, rgb(232), rgb(24), 200));
      }
    } else if (e.k === 'cursor') {
      const x0 = lst ? Math.max(X, lst.x + 8) : X, x1 = lst ? Math.min(X + e.w, lst.x + 151) : X + e.w;
      x.strokeStyle = rgb(0, 184, 128); x.lineWidth = 1.2; x.strokeRect(x0 + 0.6, Y + 0.6, x1 - x0 - 1.2, e.h - 1.2);
    } else if (e.k === 'thumb') {
      if (e.h > 0) { const g = x.createLinearGradient(X, 0, X + e.w, 0); g.addColorStop(0, rgb(0, 216, 150)); g.addColorStop(1, rgb(0, 150, 104)); rect(X, Y, e.w, e.h, g); }
    } else if (e.k === 'up' || e.k === 'down') {
      x.beginPath();
      if (e.k === 'up') { x.moveTo(X + 4, Y + 0.5); x.lineTo(X + 7.5, Y + 5.5); x.lineTo(X + 0.5, Y + 5.5); }
      else { x.moveTo(X + 0.5, Y + 0.5); x.lineTo(X + 7.5, Y + 0.5); x.lineTo(X + 4, Y + 5.5); }
      x.closePath(); x.fillStyle = e.c ? rgb(...e.c) : rgb(176); x.fill();
    } else if (e.k === 'digit' && e.px && typeof gtSprite === 'function') {   // the game's own digit, HD trace
      const P = gtSprite('digit', e);
      gtStroke(x, P, X, Y, 3, rgb(...e.pal[1])); gtStroke(x, P, X, Y, 1, rgb(...e.pal[2]));
    } else if (e.k === 'status') {                              // Fine / Caution / Danger / Poison: the game's own word, HD trace
      const base = Math.min(...e.px.filter(i => i !== 15)) & ~3;
      if (typeof gtSprite === 'function') gtFill(x, gtSprite('status', e), X, Y, rgb(...e.pal[base]));
    } else if (e.k === 'digit') {
      x.font = `bold 13px "Arial Narrow","Arial",sans-serif`; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
      x.fillStyle = 'rgba(0,0,0,0.7)'; x.fillText(String(e.d), X + 4.7, Y + 13.7);
      x.fillStyle = rgb(...e.c); x.fillText(String(e.d), X + 4, Y + 13);
    } else if (e.k === 't') {                                    // a text line: an item's name or Latin letters / digits
      let t = e.codes ? msgDecode(e.codes.map(c => c === 0 ? 0 : c)) : D && D.items && D.items[e.id] ? msgDecode(D.items[e.id]) : null;
      if (t === null) continue;
      // rows come at the frame's end (gvmfx.js fxMenuLines), out of the game's order: one under a picture the game drew
      // over the list ('over', Check's preview) stays hidden as in the game
      const ry = e.clip ? e.clip[0] : Y, rh = e.clip ? e.clip[1] : 14;
      if (L.some(o => o.k === 'over' && X < o.x + o.w && X + 14 * (e.n || 1) > o.x && ry < o.y + o.h && ry + rh > o.y)) continue;
      t = t.replace(/\{#[0-9A-F]+\}/g, '').replace(/\n/g, ' ');
      if (e.clip) { x.save(); x.beginPath(); x.rect(0, e.clip[0], 320, e.clip[1]); x.clip(); }   // a row cut by the scrolling list
      const euC = e.codes || (D && D.items && D.items[e.id]);   // names and the game's Latin lines (Return, NO ITEM)
      if (namesOnly && !jp && euC && euName(euC, X, Y, e.ink, e.sh, Infinity, e.pal)) { if (e.clip) x.restore(); continue; }
      const wide = !!e.codes && jp;                              // Japanese keeps the JP font's 14 px cells ("R e t u r n")
      x.font = `bold 12.5px "MS Mincho","ＭＳ 明朝",SimSun,serif`; x.textBaseline = 'alphabetic'; x.textAlign = wide ? 'center' : 'left';
      const sh = `rgb(${e.sh.join(',')})`, ink = `rgb(${e.ink.join(',')})`;
      const atl = wide && typeof minchoAtlas === 'function' && minchoAtlas();   // no MS Mincho here: its picture atlas
      const put = (ch, px, py, mw) => {
        if (atl) { for (const [st, d] of [[sh, 0.8], [ink, 0]]) minchoGlyph(x, ch, px + d, py + d, 12.5, {bold: true, layer: 'fill', style: st, align: 'center'}); return; }
        x.fillStyle = sh; x.fillText(ch, px + 0.8, py + 0.8, mw); x.fillStyle = ink; x.fillText(ch, px, py, mw);
      };
      // the JP list's empty slot is two glyph runs, "NO" and "ITEM" far apart on one row; HD draws ITEM one cell after
      // NO, as two normal words (NOT THE GAME's spacing; user 2026-11-02 "not that far apart")
      let XW = X;
      if (wide && t === 'ITEM') { const n = L.find(o => o.k === 't' && o.codes && o.y === Y && o.x < X && msgDecode(o.codes) === 'NO'); if (n) XW = n.x + 14 * 3; }
      if (wide) for (let i = 0; i < t.length; i++) { if (t[i] !== ' ') put(t[i], XW + 14 * i + 7, Y + 11.5); }
      else if (inList(e)) line(t, Math.max(X, lst.x + 8) + LISTNUDGE, Y, ink, sh, 140 - LISTNUDGE);
      else line(t, X, Y, ink, sh, 140);
      if (e.clip) x.restore();
    }
  }
}

// HD map text (NOT THE GAME, option mapHD; user 2026-11-02 "can you find hd fonts for map text?" ... "it should be
// identical font"). The worker leaves the pause map's painted letters out of the picture (gvmfx.js fxMapKind / fxMapTake)
// and sends B.mapHD [{k, x, y, u, v, ink, lines, clip}]: the sprite's screen place and texture origin, the ink (CLUT entry
// 15, or 4 for EXIT) and the fitted letters from maptext_data.js. Each line: font size k (game px), horizontal stretch
// sx, shear sh, baseline y, letters [ch, pen x] in texture px from (x0, y0). Place names, floors and N / S are Times New
// Roman Italic (fonts_test/maptext/fit.py: pixel difference 0.13 on CHURCH, every other italic 0.29+); EXIT is the
// closest of the fonts on Windows, Book Antiqua Bold (0.31 against a 4-level 16-row sprite, Palatino Linotype Bold
// 0.32, Times New Roman Bold 0.33: NOT proven identical).
// clip: the compass needle's pixels inside a letter's box; the needle is drawn over the S in the game, so they stay clear.
const MAPHD_FACE = '"Times New Roman",Times,"Liberation Serif",serif';
// EXIT (tpage 0x1F uv 0,192 40x32): fitted like a map line (fonts_test/maptext/fit.py EXIT, QUANT=4); x0 / y0 in uv
const MAPHD_EXIT = {face: '"Book Antiqua","Palatino Linotype",Palatino,serif', weight: 'bold', k: 23.4306, sx: 0.7276, sh: 0, x0: -2, y0: 197, y: 18.66,
  l: [['E', 0.74], ['X', 12.849], ['I', 24.645], ['T', 30.302]]};   // 4-level score 0.308 (Palatino Linotype Bold 0.324, TNR Bold 0.326)
function mapHDDraw(B, r) {
  let c = document.getElementById('fpsMapT');
  const L = B && B.mapHD, dpr = window.devicePixelRatio || 1;
  if (!L || !L.length) { if (c) c.style.display = 'none'; return; }
  if (!c) {
    c = document.createElement('canvas'); c.id = 'fpsMapT';
    c.style.cssText = 'position:absolute;pointer-events:none';
    document.getElementById('fpsHud').appendChild(c);
  }
  const k = r.height / 240, W = Math.round(320 * k * dpr), H = Math.round(r.height * dpr);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  c.style.display = ''; c.style.width = 320 * k + 'px'; c.style.height = r.height + 'px';
  c.style.left = r.left + (r.width - 320 * k) / 2 + 'px'; c.style.top = r.top + 'px';
  const x = c.getContext('2d'), s = k * dpr;
  x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, W, H);
  x.save(); x.beginPath(); x.rect(0, 0, W, H); x.clip();           // the game's 320x240
  const line = (e, ln, face, weight) => {
    x.font = `${weight} ${ln.k}px ${face}`; x.textAlign = 'left'; x.textBaseline = 'alphabetic';
    x.fillStyle = `rgb(${e.ink.join(',')})`;
    for (const [ch, px] of ln.l) {
      const X = e.x + ln.x0 + px - e.u, Y = e.y + ln.y0 + ln.y - e.v;
      x.setTransform(s * ln.sx, 0, -s * ln.sh, s, s * X, s * Y); x.fillText(ch, 0, 0);
    }
  };
  for (const e of L) {
    if (e.k === 'exit') { line(e, MAPHD_EXIT, MAPHD_EXIT.face, MAPHD_EXIT.weight); continue; }
    x.save();
    if (e.clip && e.clip.length) {                                   // the needle's pixels stay the game's
      x.setTransform(s, 0, 0, s, 0, 0); x.beginPath(); x.rect(0, 0, 320, 240);
      for (const [u, v] of e.clip) x.rect(e.x + u - e.u, e.y + v - e.v, 1, 1);
      x.clip('evenodd');
    }
    for (const ln of e.lines || []) line(e, ln, MAPHD_FACE, 'italic');
    x.restore();
  }
  x.restore();
}
