// English title / option / save texts (NOT THE GAME; user 2026-10-22: "When the game is set to English, use English
// texts for English options"). With msgEn the JP disc's own text engine draws English: the wording is the EU disc's
// (SLES-03015/03016 TITLE.BIN, OPTTIM.BIN), the glyphs are the JP disc's own Latin font (page A of the title font,
// VRAM 320,256), drawn proportionally. Notes: re-tyrant/notes/TITLE_TEXT_EN.md.
//
// - The English strings live outside game RAM: vm._m maps TEN.base.. (expansion region 1, unused by the game) to
//   a private DataView, so the game reads them like its own strings; nothing in RAM moves.
// - TITLE.BIN (0x8006C8A8; also the save screen state 0x11): sources are redirected at the copy 800711C8, at the
//   draw 800708B8 and at the two file-list builders' header (80072950 / 8007CF7C); the pointer tables 0x8007EA08..
//   and 0x8007EDAC.. are rewritten while msgEn and given back when it goes off (titleEnTick, every frame).
// - Proportional Latin: an English line starts with the private code 0xF601 (the game skips any code with bit 15
//   set, advancing x by one cell); the hooks at 80070A0C (glyph) / 80070DB0 (advance) then place each glyph by its
//   ink width. 0xF4nn / 0xF5nn = x += / -= nn (centring; OPTION.BIN's draw has no FA code). A new line ends proportional mode.
// - OPTION.BIN (in-game pause option, 0x800C0AB8): its copy 800C7FAC keeps 60-code buffers, too small for the
//   English, so the draw 800C6E44 is redirected instead (the buffer's last source is remembered at the copy).
// - TYPEW.BIN (prologue): the Japanese caption strip (a raw 256x32 SPRT at 32,192 built in 8006D690) gets size 0.
// Every hook checks the overlay's code word first: TITLE, TYPEW, SCORE, STAFF and DEBUG all load at 0x8006C8A8.
const TEN = {base: 0x1F060000, size: 0x8000, dv: null, top: 0, map: new Map(), opt: new Map(), hdr: 0, prop: 0, pen: 0, last: [0, 0], tabs: null, vram: null};
// page A glyphs of the title font: char -> [code, ink left, ink right] (measured from VRAM, tools/vm/titleen/widths.py)
const TEN_A = {" ":[0,0,-1],".":[1,2,5],"(":[5,5,10],")":[6,3,8],"0":[12,1,11],"1":[13,5,8],"2":[14,2,10],"3":[15,2,11],"4":[16,1,12],"5":[17,2,11],"6":[18,1,10],"7":[19,2,11],"8":[20,2,11],"9":[21,1,11],":":[22,5,8],",":[24,2,5],"!":[26,5,7],"?":[27,3,9],"A":[29,0,12],"B":[30,1,12],"C":[31,1,11],"D":[32,1,11],"E":[33,1,11],"F":[34,2,11],"G":[35,1,12],"H":[36,0,12],"I":[37,4,9],"J":[38,1,12],"K":[39,1,12],"L":[40,1,12],"M":[41,0,13],"N":[42,0,12],"O":[43,1,12],"P":[44,1,11],"Q":[45,0,12],"R":[46,0,12],"S":[47,1,11],"T":[48,1,12],"U":[49,1,12],"V":[50,1,12],"W":[51,0,13],"X":[52,1,12],"Y":[53,1,12],"Z":[54,1,12],"+":[55,4,8],"/":[56,0,13],"'":[58,5,8],"-":[59,1,11],"a":[61,2,10],"b":[62,2,10],"c":[63,3,10],"d":[64,2,10],"e":[65,3,10],"f":[66,3,9],"g":[67,2,10],"h":[68,2,11],"i":[69,4,8],"j":[70,4,8],"k":[71,2,11],"l":[72,4,8],"m":[73,0,12],"n":[74,2,11],"o":[75,2,10],"p":[76,2,10],"q":[77,2,10],"r":[78,3,9],"s":[79,3,10],"t":[80,3,9],"u":[81,2,11],"v":[82,2,11],"w":[83,0,12],"x":[84,2,11],"y":[85,2,11],"z":[86,3,10],"&":[252,1,11],"%":[255,0,13],"▲":[156,2,10]};
const TEN_SP = 4, TEN_GAP = 0;   // space width, gap between inks (the glyphs carry their own dark outline)
const TEN_W = new Map();          // code -> [left, advance] for the proportional hooks
for (const k in TEN_A) { const [c, l, r] = TEN_A[k]; TEN_W.set(c, c === 0 ? [0, TEN_SP] : [l, r - l + 1 + TEN_GAP]); }
const tenWidth = s => { let w = 0; for (const ch of s) { const g = TEN_A[ch]; w += !g ? 14 : g[0] === 0 ? TEN_SP : g[2] - g[1] + 1 + TEN_GAP; } return w; };

// JP string -> English. {..} = a literal code (hex), kept in the Japanese order wherever the game rewrites it (the
// {FC01}{F980} highlight pairs of 80071298 / 8007E43C). A line is centred on the centre of the Japanese line's ink
// (the widest one: the whole block on one axis), unless it starts with '|' (left, at the Japanese line's own indent).
const TEN_TITLE = {
  0x8007E950: 'This game contains scenes of\nexplicit violence and gore.',
  0x8007E990: 'You can enjoy very realistic sound\nby setting the sound mode to stereo\nand using a pair of headphones.',
  0x8007EA10: 'Select with A/B, fire to decide.',
  0x8007EA38: 'Select with A/B, fire to decide.\nPush A and B together to exit.',
  0x8007EAC8: 'Now checking...\nDo not remove\nthe MEMORY CARD.',
  0x8007EB14: 'A MEMORY CARD is not inserted.',
  0x8007EB38: '|{FA15}{FC01}{F980}{F601}MEMORY CARD Slot 1{F980}{FC00}\n|{FA15}{FC01}{F980}{F601}MEMORY CARD Slot 2{F980}{FC00}\n|{FA38}{FC01}{F980}  EXIT{F980}{FC00}\n|{F748}{F80F}{F601} Which MEMORY CARD would you\n|{F601} like to load the data from?',
  0x8007EBD0: 'No save data found on\nthis MEMORY CARD.',
  0x8007EC08: 'This MEMORY CARD\nis not formatted.',
  0x8007EC3C: 'OK to quit loading?\n{FC01}{F980}Yes{FC00}{F980}/{FC01}{F980}No{FC00}{F980}',
  0x8007EC84: 'This Save Data is damaged.',
  0x8007ECA4: 'OK to load this data?\n{FC01}{F980}Yes{FC00}{F980}/{FC01}{F980}No{FC00}{F980}',
  0x8007ECF4: 'Now loading...\nDo not remove the MEMORY CARD.',
  0x8007ED34: 'Data load failed.',
  0x8007ED50: 'Which data would you like to load?',
  0x8007ED70: 'This data is not available.',
  0x8007ED90: 'There is no data to load.',
  0x8007EF90: 'Select with A/B, fire to decide.\nPush A and B together to finish.',
  0x8007EFDC: 'Adjust with A/B, fire to decide.\nPush A and B together to cancel.',
  0x8007F038: 'Select with A/B, fire to decide.\nPush A and B together to finish.',
  0x8007F084: 'Select a control type with A/B.\nPush A and B together to finish.',
  0x8007F0D4: 'Is the sight where you aim?',
  0x8007F0F4: 'Check the G-Con 45 connection\nand aim it at the TV screen.',
  0x8007F12C: 'Fire at the cross to adjust.\nPush A and B together to finish.',
  0x8007F170: 'Fire at the cross again to redo.\nPush A and B together to finish.',
  0x8007F1BC: 'Aim at the center cross\nand pull the trigger.',
  0x8007F2AC: 'Select with A/B, fire to decide.\nPush A and B together to exit.',
  0x8007F4E0: 'Save the weapons you obtained?\n{FC01}{F980}Yes{FC00}{F980}/{FC01}{F980}No{FC00}{F980}',
  0x8007F530: 'Now checking...\nDo not remove\nthe MEMORY CARD.',
  0x8007F57C: 'A MEMORY CARD is not inserted.',
  0x8007F5A0: '|{FA15}{FC01}{F980}{F601}MEMORY CARD Slot 1{F980}{FC00}\n|{FA15}{FC01}{F980}{F601}MEMORY CARD Slot 2{F980}{FC00}\n|{FA38}{FC01}{F980}  EXIT{F980}{FC00}\n|{F748}{F80F}{F601} Which MEMORY CARD would you\n|{F601} like to save the data to?',
  0x8007F638: 'This Save Data is damaged.',
  0x8007F658: 'This MEMORY CARD\nis not formatted.\nFormat it now?\n{FC01}{F980}Yes{FC00}{F980}/{FC01}{F980}No{FC00}{F980}',
  0x8007F6D4: 'OK to quit saving?\n{FC01}{F980}Yes{FC00}{F980}/{FC01}{F980}No{FC00}{F980}',
  0x8007F71C: 'Now formatting...\nDo not remove\nthe MEMORY CARD.',
  0x8007F76C: 'Format failed.',
  0x8007F78C: 'MEMORY CARD Full.',
  0x8007F7AC: 'OK to overwrite the existing data?\n{FC01}{F980}Yes{FC00}{F980}/{FC01}{F980}No{FC00}{F980}',
  0x8007F804: 'Now saving...\nDo not remove the MEMORY CARD.',
  0x8007F844: 'Data save failed.',
  0x8007F864: 'OK to quit saving?\n{FC01}{F980}Yes{FC00}{F980}/{FC01}{F980}No{FC00}{F980}',
  0x8007F8AC: 'Save to which file?',
  0x8007F8C8: 'You cannot save the data here.',
};
// OPTION.BIN (the in-game pause option): the same help lines as the title's OPTION pages
const TEN_OPT = {0x800C86DC: 0x8007EF90, 0x800C89E4: 0x8007EA38, 0x800C8728: 0x8007EFDC, 0x800C8784: 0x8007F038, 0x800C87D0: 0x8007F084,
  0x800C8820: 0x8007F0D4, 0x800C8840: 0x8007F0F4, 0x800C8878: 0x8007F12C, 0x800C88BC: 0x8007F170, 0x800C8908: 0x8007F1BC};
const TEN_HDR = 0x8007FA18;   // file list header: "{FC01}{FA08}▲{FC00}{FA1B}メモリーカードスロット1", the last code = the slot digit
const TEN_TABS = [0x8007EA08, 0x8007EA0C, 0x8007EDAC, 0x8007EDB0, 0x8007EDB4, 0x8007EDB8, 0x8007EDBC, 0x8007EDC0, 0x8007EDC4, 0x8007EDC8, 0x8007EDCC, 0x8007EDD0, 0x8007EDD4, 0x8007EDD8, 0x8007EDDC];

// the Japanese string's lines in pixels: [indent of the first glyph, ink end] per line (14 a cell, FA = x += nn)
function tenJpLines(codes) {
  const L = []; let x = 0, s = -1, e = 0;
  for (const v of codes.concat([0xFFFE])) {
    if (v === 0xFFFE) { L.push(s < 0 ? [0, 0] : [s, e]); x = 0; s = -1; e = 0; continue; }
    const h = v >> 8;
    if (h === 0xFA) { x += v & 0xFF; continue; }
    if (v === 0xFF00 || h === 0xFC || h === 0xF9 || h === 0xF8 || h === 0xF7) continue;
    if (v !== 0) { if (s < 0) s = x; e = x + 14; }
    x += 14;
  }
  return L;
}
// encode one English spec against its Japanese codes; returns the halfwords (FFFF-terminated)
function tenEncode(spec, jp) {
  const JL = jp ? tenJpLines(jp) : [], wide = JL.reduce((a, l) => (l[1] - l[0] > a[1] - a[0] ? l : a), [0, 0]);
  const out = [], lines = spec.split('\n');
  lines.forEach((ln, i) => {
    if (i) out.push(0xFFFE);
    let left = ln[0] === '|'; if (left) ln = ln.slice(1);
    const toks = []; ln.replace(/\{([0-9A-F]{4})\}|([^{]+)/g, (m, h, t) => { toks.push(h ? parseInt(h, 16) : t); return ''; });
    const text = toks.filter(t => typeof t === 'string').join(''), w = tenWidth(text);
    if (!left && w) {
      const c = (wide[0] + wide[1]) / 2, d = Math.round(c - w / 2);
      out.push(0xF601); if (d > 0) out.push(0xF400 | Math.min(d, 255)); else if (d < 0) out.push(0xF500 | Math.min(-d, 255));
    } else if (!left) out.push(0xF601);
    for (const t of toks) {
      if (typeof t === 'number') { out.push(t); continue; }
      for (const ch of t) { const g = TEN_A[ch]; out.push(g ? g[0] : 0); }
    }
  });
  out.push(0xFFFF);
  return out;
}
function tenPut(codes) {   // TEN.top: TITLE's strings from 0, OPTION's from 0x4000
  const a = TEN.base + TEN.top;
  codes.forEach((v, i) => TEN.dv.setUint16(TEN.top + i * 2, v, true));
  TEN.top += codes.length * 2 + 2 & ~3;
  return a;
}
function tenGet(a) { const o = []; for (let p = a & 0x1FFFFF; ; p += 2) { const v = dv.getUint16(p, true); if (v === 0xFFFF || o.length > 400) break; o.push(v); } return o; }
// build once per VM (the Japanese strings are read from TITLE.BIN in RAM the first time it is loaded: tenBuild)
function tenBuild() {
  TEN.map.clear(); TEN.top = 0;   // below 0x4000
  for (const k in TEN_TITLE) { const a = +k; TEN.map.set(a, tenPut(tenEncode(TEN_TITLE[k], tenGet(a)))); }
  // the file-list header: the JP prefix (FC01 FA08 ▲ FC00 FA1B), then the English, the slot digit last
  const h = tenGet(TEN_HDR); const pre = h.slice(0, 5);
  TEN.hdr = tenPut(pre.concat(tenEncode('|{F601}MEMORY CARD Slot 1', null)));
  TEN.built = true;
}
function tenOptHere() { return dv.getUint32(0x0C6F34, true) === 0x34420017 && dv.getUint32(0x0C7FAC, true) === 0x14A00004; }
function tenOptBuild() {
  TEN.opt.clear(); const t = TEN.top; TEN.top = 0x4000;
  for (const k in TEN_OPT) { const a = +k; TEN.opt.set(a, tenPut(tenEncode(TEN_TITLE[TEN_OPT[k]], tenGet(a)))); }
  TEN.top = t; TEN.optBuilt = true;
}
function tenTitleHere() { return dv.getUint32(0x0711C8, true) === 0x14A00004 && dv.getUint32(0x0708B8, true) === 0x27BDFFB8; }
// every frame: the pointer tables follow msgEn (TITLE only; given back when English goes off or before a rebuild); the
// pictures also in OPTION.BIN
function titleEnTick() {
  if (!TEN.dv) return;
  // the in-game OPTION (OPTION.BIN, Select in a room) shows the same KEY CONFIG atlas (VRAM 640,256, same uv rects)
  if (!tenTitleHere()) { if (tenOptHere()) tenPics(); return; }
  if (!TEN.built) { if (dv.getUint32(TEN_TABS[0] & 0x1FFFFF, true) !== 0x8007E950) return; tenBuild(); }
  tenPics();
  for (const t of TEN_TABS) {
    const o = t & 0x1FFFFF, cur = dv.getUint32(o, true);
    if (msgEn) { const e = TEN.map.get(cur); if (e) dv.setUint32(o, e, true); }
    else if (cur >= TEN.base && cur < TEN.base + TEN.size) { for (const [j, e] of TEN.map) if (e === cur) { dv.setUint32(o, j, true); break; } }
  }
}
// the proportional pen (both overlays): before a glyph's quad (sp = the draw's stack, c = code, s3 = cell advance)
function tenGlyph(sp, c, s3) {
  const w = TEN_W.get(c);
  TEN.pen = dv.getUint16(sp + 0x10, true);
  if (w) dv.setUint16(sp + 0x10, TEN.pen - Math.round(w[0] * s3 / 14) & 0xFFFF, true);
  TEN.drew = 1;
}
// at the advance (the game adds s3 after this): F601 / F4 / F5 cost nothing, a glyph its ink width
function tenAdv(sp, c, s3, x) {
  if (c === 0xF601) { TEN.prop = 1; TEN.drew = 0; dv.setUint16(sp + 0x10, x - s3 & 0xFFFF, true); return; }
  if ((c >> 8) === 0xF4) { dv.setUint16(sp + 0x10, x + (c & 0xFF) - s3 & 0xFFFF, true); return; }
  if ((c >> 8) === 0xF5) { dv.setUint16(sp + 0x10, x - (c & 0xFF) - s3 & 0xFFFF, true); return; }
  if (!TEN.prop || !TEN.drew) return;
  TEN.drew = 0;
  const w = TEN_W.get(c); if (!w) { dv.setUint16(sp + 0x10, TEN.pen, true); return; }
  dv.setUint16(sp + 0x10, TEN.pen + Math.round(w[1] * s3 / 14) - s3 & 0xFFFF, true);
}
function titleEnHooks() {
  if (!TEN.dv) TEN.dv = new DataView(new ArrayBuffer(TEN.size));
  TEN.built = false; TEN.optBuilt = false;
  const m0 = vm._m;   // the private string region (instance override; RAM never reaches _m)
  if (!vm._tenM) { vm._tenM = true; vm._m = function (a) { const p = (a >>> 0) & 0x1FFFFFFF; if (p >= TEN.base && p < TEN.base + TEN.size) return [TEN.dv, p - TEN.base]; return m0.call(this, a); }; }
  const chain = (at, f) => { const prev = vm.hooks.get(at); vm.hooks.set(at, prev ? v => { f(v); return prev(v); } : v => { f(v); return true; }); };
  const en = a => (msgEn && TEN.built && TEN.map.get(a >>> 0)) || 0;
  chain(0x800711C8, v => { if (tenTitleHere()) { const e = en(v.r[4]); if (e) v.r[4] = e | 0; } });
  chain(0x800708B8, v => { if (tenTitleHere()) { TEN.prop = 0; const e = en(v.r[4]); if (e) v.r[4] = e | 0; } });
  for (const at of [0x80072950, 0x8007CF7C]) chain(at, v => { if (msgEn && TEN.built && tenTitleHere() && dv.getUint32(at & 0x1FFFFF, true) === 0x9443FA18) v.r[5] = TEN.hdr | 0; });
  // the save list's bottom prompt ("Save to which file?", "OK to quit saving?"): the caller leaves its pointer in
  // 0x80081A9C and the builder 8007CF6C copies it inline after the list (8007D518 lw a1 -> loop 8007D534), never through
  // 800711C8, so the redirect has to swap a1 after that load
  chain(0x8007D51C, v => { if (tenTitleHere() && dv.getUint32(0x7D518, true) === 0x8C451A9C) { const e = en(v.r[5]); if (e) v.r[5] = e | 0; } });
  // proportional Latin (see the top): line start, glyph, advance
  chain(0x80070924, () => { TEN.prop = 0; });
  chain(0x80070A0C, v => { if (TEN.prop && tenTitleHere()) tenGlyph(v.r[29] & 0x1FFFFF, v.r[16] & 0xFFFF, v.r[19]); });
  chain(0x80070DB0, v => {
    if (!tenTitleHere()) return;
    const sp = v.r[29] & 0x1FFFFF, c = v.r[16] & 0xFFFF, s3 = v.r[19], x = dv.getUint16(sp + 0x10, true);
    tenAdv(sp, c, s3, x);
  });
  // OPTION.BIN: copy 800C7FAC(src, buf, x, y) into 0x800C8CF0 / 0x800C8D68 (60 codes each); draw 800C6E44(str, ...):
  // code s1, advance s4, pen sp+0x10; glyph at 800C6F14, advance 800C7218, line start 800C6EA8
  chain(0x800C7FAC, v => { if (tenOptHere()) TEN.last[v.r[5] ? 1 : 0] = v.r[4] >>> 0; });
  chain(0x800C6E44, v => {
    if (!tenOptHere()) return;
    TEN.prop = 0; if (!msgEn) return;
    if (!TEN.optBuilt) tenOptBuild();
    const a = v.r[4] >>> 0, src = a === 0x800C8CF0 ? TEN.last[0] : a === 0x800C8D68 ? TEN.last[1] : a, e = TEN.opt.get(src);
    if (e) v.r[4] = e | 0;
  });
  chain(0x800C6EA8, () => { TEN.prop = 0; });
  chain(0x800C6F14, v => { if (TEN.prop && tenOptHere()) tenGlyph(v.r[29] & 0x1FFFFF, v.r[17] & 0xFFFF, v.r[20]); });
  chain(0x800C7218, v => { if (tenOptHere()) { const sp = v.r[29] & 0x1FFFFF; tenAdv(sp, v.r[17] & 0xFFFF, v.r[20], dv.getUint16(sp + 0x10, true)); } });
  // TYPEW.BIN: the Japanese caption strip of the prologue (8006DAE4: the SPRT pointer is at fp+0x1C)
  chain(0x8006DAE4, v => {
    if (!msgEn || dv.getUint32(0x06DA84, true) !== 0x24030020 || dv.getUint32(0x06DAE4, true) !== 0x8FC2001C) return;
    const p = dv.getUint32((v.r[30] + 0x1C) & 0x1FFFFF, true) & 0x1FFFFF;
    dv.setUint16(p + 0x10, 0, true); dv.setUint16(p + 0x12, 0, true);
  });
}

// ---- The two pictures of the title's OPTION pages (VRAM patches while msgEn; the originals kept and given back) ----
// KEY CONFIG: the button labels are a 4-bit atlas at VRAM (640,256), 256 x 64, CLUT (320,508), label rects from the
// table at 0x8007F418 (u, v, w; 16 high). The English is drawn with the title's own 8x8 font (VRAM 384,456: row
// (b >> 5) - 1 of 8, 32 a row; CLUT row 0x1E3 at x 0x170, ink indices 1..8). MONITOR TUNING: a 16-bit 320 x 240
// picture at (704,0); its paragraph box is (10..308, 118..194) with a white border. EU wording, the JP disc's font.
const TEN_KEYS = [[88, 0, 64, 'UNUSED'], [168, 16, 64, 'CANCEL'], [168, 48, 64, 'OK/ATTACK'], [160, 32, 48, 'TURN LEFT'], [104, 32, 48, 'TURN RIGHT'],
  [152, 0, 64, 'QUICK SEARCH'], [96, 16, 64, 'FORWARD/DASH'], [216, 32, 40, 'BACK'], [104, 48, 56, 'AIM']];
const TEN_MON = 'For the best picture, please adjust the brightness of your monitor so the color bar below the red line is not visible.';
const TEN_KEY_JP = 3971102534, TEN_MON_JP = 543082242;   // checksums of the Japanese originals (tools/vm/titleen/picsum.js)
const tenSum = (V, x0, y0, w, h) => { let s = 0; for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) s = Math.imul(s, 31) + V[y * 1024 + x] | 0; return s >>> 0; };
const tenG4 = (V, X, y, u) => (V[y * 1024 + X + (u >> 2)] >> ((u & 3) * 4)) & 15;
function tenS4(V, X, y, u, i) { const o = y * 1024 + X + (u >> 2), k = (u & 3) * 4; V[o] = V[o] & ~(15 << k) | i << k; }
const tenLum = c => ((c & 31) + (c >> 5 & 31) + (c >> 10 & 31)) / 3;
// 8x8 font: char -> [left, right] ink columns, from VRAM (ink = CLUT indices 1..8)
function tenF8(V, ch) {
  const b = ch.charCodeAt(0), y0 = 448 + (b >> 5) * 8, u0 = (b & 31) * 8; let l = 8, r = -1;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const i = tenG4(V, 384, y0 + y, u0 + x); if (i > 0 && i < 9) { if (x < l) l = x; if (x > r) r = x; } }
  return [l, r];
}
function tenKeyDraw(V) {
  const fc = [], ac = []; for (let i = 0; i < 16; i++) { fc.push(V[0x1E3 * 1024 + 0x170 + i]); ac.push(V[508 * 1024 + 320 + i]); }
  const fmax = Math.max(...fc.slice(1, 9).map(tenLum)), amax = Math.max(...ac.slice(1).map(tenLum));
  const map = fc.map((c, i) => { if (!i || i > 8) return 0; const t = tenLum(c) / fmax * amax; let b = 1; for (let j = 1; j < 16; j++) if (Math.abs(tenLum(ac[j]) - t) < Math.abs(tenLum(ac[b]) - t)) b = j; return b; });
  const width = s => { let w = 0; for (const ch of s) { const [l, r] = tenF8(V, ch); w += r < l ? 3 : r - l + 2; } return w - 1; };
  for (const [u, v, w, text] of TEN_KEYS) {
    for (let y = v; y < v + 16; y++) for (let x = u; x < u + w; x++) tenS4(V, 640, 256 + y, x, 0);
    let lines = [text]; if (width(text) > w) { const k = text.search(/[ /]/); lines = k < 0 ? [text] : [text.slice(0, k + (text[k] === '/' ? 1 : 0)), text.slice(k + 1)]; }
    lines.forEach((ln, li) => {
      let x = u + Math.max(0, Math.floor((w - width(ln)) / 2)); const y = v + (lines.length === 1 ? 4 : li * 8);
      for (const ch of ln) {
        const [l, r] = tenF8(V, ch), b = ch.charCodeAt(0);
        if (r < l) { x += 3; continue; }
        for (let py = 0; py < 8; py++) for (let px = l; px <= r; px++) { const i = tenG4(V, 384, 448 + (b >> 5) * 8 + py, (b & 31) * 8 + px); if (i > 0 && i < 9 && x + px - l < u + w) tenS4(V, 640, 256 + y + py, x + px - l, map[i]); }
        x += r - l + 2;
      }
    });
  }
}
function tenMonDraw(V) {
  const fc = []; for (let i = 0; i < 16; i++) fc.push(V[0x1E3 * 1024 + 0x170 + i]);
  const fmax = Math.max(...fc.slice(1, 9).map(tenLum));
  const col = fc.map((c, i) => { if (!i || i > 8) return -1; const g = Math.min(31, Math.round(tenLum(c) / fmax * 30)); return g << 10 | g << 5 | g; });
  for (let y = 119; y < 194; y++) for (let x = 11; x < 308; x++) V[y * 1024 + 704 + x] = 0;
  const lines = []; let cur = '';
  for (const wd of TEN_MON.split(' ')) { const t = cur ? cur + ' ' + wd : wd; if (tenWidth(t) > 284) { lines.push(cur); cur = wd; } else cur = t; }
  if (cur) lines.push(cur);
  const lh = 15, y0 = 119 + Math.round((75 - lines.length * lh) / 2);
  lines.forEach((ln, li) => {
    let x = 11 + Math.round((297 - tenWidth(ln)) / 2);
    for (const ch of ln) {
      const g = TEN_A[ch]; if (!g || g[0] === 0) { x += TEN_SP; continue; }
      const c = g[0], cu = (c % 18) * 14, cv = Math.floor(c / 18) * 14;
      for (let py = 0; py < 14; py++) for (let px = g[1]; px <= g[2]; px++) { const i = tenG4(V, 320, 256 + cv + py, cu + px), k = col[i]; if (k > 0) V[(y0 + li * lh + py) * 1024 + 704 + x + px - g[1]] = k; }
      x += g[2] - g[1] + 1 + TEN_GAP;
    }
  });
}
// every frame in the title (titleEnTick): patch / give back. A picture is patched only while it is the Japanese one.
function tenPics() {
  if (!fx || !fx.vram) return;
  const V = fx.vram, P = TEN.pics || (TEN.pics = {});
  for (const [k, X, Y, W, H, jp, draw] of [['key', 640 + 22, 256, 42, 64, TEN_KEY_JP, tenKeyDraw], ['mon', 704 + 11, 119, 297, 75, TEN_MON_JP, tenMonDraw]]) {
    const s = tenSum(V, X, Y, W, H), p = P[k];
    if (msgEn && s === jp) {
      const keep = new Uint16Array(W * H); for (let y = 0; y < H; y++) keep.set(V.subarray((Y + y) * 1024 + X, (Y + y) * 1024 + X + W), y * W);
      draw(V); P[k] = {keep, sum: tenSum(V, X, Y, W, H)};
      fx.dirty.push([X, Y, W, H]); fx.tex.clear();
    } else if (!msgEn && p && s === p.sum) {
      for (let y = 0; y < H; y++) V.set(p.keep.subarray(y * W, y * W + W), (Y + y) * 1024 + X);
      P[k] = null; fx.dirty.push([X, Y, W, H]); fx.tex.clear();
    }
  }
}
