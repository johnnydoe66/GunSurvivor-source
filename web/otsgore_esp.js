// OTS mod, PERSONAL build only: RE2's ESP effect VM ported to JS - NOT THE GAME (Gun Survivor), draw only.
// Port of RE2 PSX retail (SLUS-00748) FUN_8001bf10 Esp_call, FUN_8001cbe8 child spawn, FUN_8001cefc Esp_kill, the tick
// FUN_8001d300 / FUN_8001d68c, the position FUN_8001d894 and the move routines of table 0x8009D868 that the zombie's
// gore uses (research/re2gore/ESP_SYSTEM.md has the decomp and the slot layout). Data: mods/ots/gore/esp/espvm.json +
// esp<bank>_r<clut row>_f<frame>.png (tools re2_espvm_export.py: CORE00.ESP bank 0 over TEX.TIM, the room banks 8 / 9).
// A slot keeps the 24-byte item as RE2 does (+0..+0x17: routines, frame, delay, scale, s8 accel, step, s16 velocity,
// flags, tpage, random range) and the fields after it as named members.
// Units: RE2 world units taken 1:1 as Gun Survivor's (both about a millimetre; PSX y down in both).
// Derived, not in RE2: the floor (RE2's FUN_8004FBA0 room floor) is the y the caller gives (the zombie's floor); the
// water test FUN_800527B4 is taken as "no water"; DAT_800DCBC8 as 0; the sprite colour 0x808080; a semi-transparent
// slot draws at 50 % over the whole quad (RE2 blends only the texels with the STP bit).
const ESPVM = {json: null, tex: {}, slots: [], rnd: 0xD2706CA4, root: null};   // RE2's seed (FUN_8002B6D4 / FUN_8003BAF0); 0x5A was a fixed point (rand always 0x5A: rr() & 1 never swapped obj 15)
fetch('mods/ots/gore/esp/espvm.json').then(r => r.ok ? r.json() : null).then(j => {
  if (!j) return;
  for (const k in j.banks) {
    const b = j.banks[k];
    b.items = b.progs.map(L => L && L.map(l => l.map(h => { const u = new Uint8Array(24); for (let i = 0; i < 24; i++) u[i] = parseInt(h.substr(i * 2, 2), 16); return u; })));
  }
  ESPVM.json = j;
}).catch(() => {});

// RE2's rand FUN_80015FE8 (8-bit): u2 = (s >> 7) & 0xFF; u1 = (u2 + s) & 0xFF; s = u1 | u2 << 8; return u1
function espRand() { const s = ESPVM.rnd, u2 = (s >> 7) & 0xFF, u1 = (u2 + s) & 0xFF; ESPVM.rnd = u1 | (u2 << 8); return u1; }

function espDv(sl) { return sl.dv || (sl.dv = new DataView(sl.it.buffer)); }
// load item k of the slot's layer into +0..+0x17
function espLoad(sl) { const L = sl.items, it = L && L[sl.item]; sl.it.set(it || new Uint8Array(24)); }

// Esp_call(id, yaw, mat, off): mat() -> {R: 9 rows, T: [x, y, z]} in the room's space (the bone's world matrix);
// off = [x, y, z] s16 or null. floorY: the floor for routine 5 / 0x10. Returns the first slot or null.
function espCall(id, yaw, mat, off, floorY, child) {
  const J = ESPVM.json; if (!J) return null;
  const bank = J.banks[String(id >>> 24)], sub = (id >>> 16) & 0xFF;
  if (!bank) return null;
  const prog = bank.items[sub & 7]; if (!prog) return null;
  const M = mat ? mat() : {R: [1, 0, 0, 0, 1, 0, 0, 0, 1], T: [0, 0, 0]};
  const make = (layer, parent) => {
    const sl = {bank, bankId: id >>> 24, sub, row: sub >> 3, items: prog[layer], item: 0, it: new Uint8Array(24), dv: null,
      flags: child ? 0x4000 : 0xA003, parent, timer: bank.frames[0][2] & 0xFF, frame: 0, yaw: (yaw << 16) >> 16,
      pos: [0, 0, 0], off: off ? off.slice() : [0, 0, 0], scale: id & 0xFFFF, R: M.R.slice(), T: M.T.slice(), mat,
      tpage: bank.tpage, floor: floorY, wpos: [0, 0, 0], sp: null};
    espLoad(sl);
    ESPVM.slots.push(sl);
    return sl;
  };
  const first = make(0, null);
  for (let k = 1; k < prog.length; k++) make(k, first);
  return first;
}
// Esp_kill(bank, sub, mat): every slot of that bank / sub riding that matrix getter (any when null)
function espKill(bank, sub, mat) { for (const sl of ESPVM.slots) if (sl.bankId === bank && sl.sub === sub && (!mat || sl.mat === mat)) sl.flags = 0; }

// the routines (table 0x8009D868); `sl` = DAT_800DCBD0
function espApply(sl, rndFrame) {   // 1 (8001DC30) / 2 (8001DD2C)
  const d = espDv(sl);
  sl.flags = d.getUint16(0x12, true);
  sl.frame = rndFrame ? (sl.it[2] + espRand() % (d.getUint16(0x16, true) + 1)) & 0xFF : sl.it[2];
  sl.tpage |= d.getUint16(0x14, true);
  sl.timer = sl.bank.frames[sl.frame] ? sl.bank.frames[sl.frame][2] : 0;
  sl.item = (sl.item + sl.it[0xB]) & 0xFF;
  espLoad(sl);
}
function espKillSlot(sl) { sl.it[0] = sl.it[1] = 0; sl.flags = 0; }
const ESP_R = {
  0: () => {},
  1: sl => espApply(sl, false),
  2: sl => espApply(sl, true),
  3: sl => { if (sl.it[3]) sl.it[3]--; else { sl.item = (sl.item + sl.it[0xB]) & 0xFF; espLoad(sl); } },   // 8001DE88
  4: sl => { if (sl.it[3]) sl.it[3]--; else espApply(sl, false); },                                          // 8001DF50
  5: sl => {   // 8001DF90: no water; below the floor -> routine[+2]; in the air: keep the floor (DAT_800DCBC8 = 0)
    const fy = sl.floor;
    if (fy != null && fy < sl.wpos[1]) espRun(sl, sl.it[2]);
  },
  6: sl => { if (sl.it[2]) sl.it[2]--; else espKillSlot(sl); },                                              // 8001E11C
  // 8001FA08 (bank 5 fire, routine B): FUN_800527B4(x, z) = the water surface there; under it -> kill. No water here (as 5)
  0x19: () => {},
  0x10: sl => { sl.it[0] = sl.it[0xB]; sl.it[1] = 5; },                                                     // 8001F128
  0x25: sl => {   // 80020660: landed - stop, frame 6 onwards, drop integrate / follow
    sl.it[0] = sl.it[1] = sl.it[2] = sl.it[3] = 0; sl.it[8] = sl.it[9] = 0;
    const d = espDv(sl); d.setInt16(0xC, 0, true); d.setInt16(0xE, 0, true);
    sl.frame = 6; sl.timer = sl.bank.frames[6] ? sl.bank.frames[6][2] : 0; sl.flags &= 0xA001;
  },
  0x26: sl => { sl.it[8] = 0; espDv(sl).setInt16(0xC, 0, true); sl.it[3] = 0; },                           // 800206E0
  0x29: sl => {   // 800207E4: three bank 9 chunks, random yaw, at the slot's matrix and offset; then 0x2A
    const s = sl.it[2], m = () => ({R: sl.R, T: sl.T});
    espCall(((s) << 16) | 0x9000800, (espRand() << 20) >> 16, m, sl.off, sl.floor, true);
    espCall(((s + 1) << 16) | 0x9001000, (espRand() << 20) >> 16, m, sl.off, sl.floor, true);
    espCall(((s + 2) << 16) | 0x9000C00, (espRand() << 20) >> 16, m, sl.off, sl.floor, true);
    sl.it[0] = 0x2A;
  },
  0x2A: sl => {   // 800208B8: two more, then nothing
    const s = sl.it[2], m = () => ({R: sl.R, T: sl.T});
    espCall(((s + 3) << 16) | 0x9000C00, (espRand() << 20) >> 16, m, sl.off, sl.floor, true);
    espCall(((s + 4) << 16) | 0x9000A00, (espRand() << 20) >> 16, m, sl.off, sl.floor, true);
    sl.it[0] = 0;
  },
};
function espRun(sl, r) { const f = ESP_R[r]; if (f) f(sl); else if (!ESPVM.miss) ESPVM.miss = 'routine 0x' + r.toString(16); }

// FUN_8001D894: the world position (+0x34..+0x38)
function espPos(sl) {
  if (sl.flags & 0x800 && sl.mat) { const M = sl.mat(); if (M) { sl.R = M.R.slice(); sl.T = M.T.slice(); } }
  const R = sl.R, T = sl.T, o = sl.off, p = sl.pos;
  const mv = (v) => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
  if (!(sl.flags & 0x400)) {
    // RotY(yaw) (FUN_8008E8B4 on identity): rows (c, 0, s) (0, 1, 0) (-s, 0, c), 4096 = 360 degrees
    const a = sl.yaw * Math.PI / 2048, c = Math.cos(a), s = Math.sin(a);
    const q = [c * p[0] + s * p[2], p[1], -s * p[0] + c * p[2]], w = mv(o);
    sl.wpos = [q[0] + w[0] + T[0], q[1] + w[1] + T[1], q[2] + w[2] + T[2]];
  } else {
    const w = mv([p[0] + o[0], p[1] + o[1], p[2] + o[2]]);
    sl.wpos = [w[0] + T[0], w[1] + T[1], w[2] + T[2]];
  }
}
// FUN_8001D68C: position, routine B, integrate, frame timer
function espStep(sl) {
  espPos(sl);
  espRun(sl, sl.it[1]);
  if (!(sl.flags & 0x8000)) return;
  if (sl.flags & 2) {
    const d = espDv(sl);
    for (let i = 0; i < 3; i++) {
      const v = d.getInt16(0xC + 2 * i, true);
      sl.pos[i] = ((sl.pos[i] + v) << 16) >> 16;
      d.setInt16(0xC + 2 * i, v + d.getInt8(8 + i), true);
    }
  }
  if (sl.flags & 1) {
    if (sl.timer === 0) {
      sl.frame = (sl.frame + 1) & 0xFF;
      let e = sl.bank.frames[sl.frame];
      if (!e || e[2] === 0) { if (!e || e[0] === 0) { espKillSlot(sl); return; } }
      else if (e[2] === 0xFF) { sl.frame = e[0]; e = sl.bank.frames[sl.frame]; }
      sl.timer = e ? e[2] : 0;
    }
    sl.timer = (sl.timer - 1) & 0xFF;
  }
}
// FUN_8001D300: one tick for every slot
function espTick() {
  const S = ESPVM.slots;
  for (const sl of S) if (sl.flags & 0x8000) {
    if (sl.parent && !(sl.parent.flags & 0x8000)) { espKillSlot(sl); continue; }
    espRun(sl, sl.it[0]);
  }
  for (const sl of S.slice()) {
    if (sl.flags & 0x4000) { sl.flags = 0xA003; espRun(sl, sl.it[0]); }
    if (sl.flags & 0x8000) espStep(sl);
  }
  ESPVM.slots = ESPVM.slots.filter(sl => { if (sl.flags & 0xC000) return true; espDrop(sl); return false; });
  espDraw();
}

function espTex(file) {
  let t = ESPVM.tex[file];
  if (!t) { t = ESPVM.tex[file] = new THREE.TextureLoader().load('mods/ots/gore/esp/' + file); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; }
  return t;
}
function espDrop(sl) { if (sl.sp) { if (sl.sp.parent) sl.sp.parent.remove(sl.sp); sl.sp.material.dispose(); sl.sp = null; } }
// FUN_80077924 / 80077ED0: a camera-facing quad per frame, one texel = 16 * scale / 4096 * item scale / 4096 units;
// drawn when (flags & 0xA000) == 0xA000 and the frame has rects; POLY_FT4 0x2E (semi) when flag 0x1000, abr = tpage bits 5-6
function espDraw() {
  const root = ESPVM.root; if (!root) return;
  for (const sl of ESPVM.slots) {
    const e = sl.bank.frames[sl.frame], ff = e && e[1] && sl.bank.files[sl.row + '_' + sl.frame];
    const vis = (sl.flags & 0xA000) === 0xA000 && !!ff;
    if (!vis) { if (sl.sp) sl.sp.visible = false; continue; }
    if (!sl.sp) {
      sl.sp = new THREE.Sprite(new THREE.SpriteMaterial({transparent: true, depthWrite: false, alphaTest: 0.01}));
      sl.sp.frustumCulled = false; root.add(sl.sp);
    }
    const m = sl.sp.material, tex = espTex(ff.file);
    if (m.map !== tex) { m.map = tex; m.needsUpdate = true; }
    const semi = !!(sl.flags & 0x1000), abr = (sl.tpage >> 5) & 3;
    const want = semi ? abr : -1;
    if (m.userData.abr !== want) {
      m.userData.abr = want; m.opacity = 1; m.blending = THREE.NormalBlending;
      if (want === 0) m.opacity = 0.5;
      else if (want === 1) m.blending = THREE.AdditiveBlending;
      else if (want === 2) { m.blending = THREE.CustomBlending; m.blendEquation = THREE.ReverseSubtractEquation; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneFactor; }
      else if (want === 3) { m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneFactor; m.opacity = 0.25; }
      m.needsUpdate = true;
    }
    const d = espDv(sl), k = 16 * sl.scale / 4096 / 4096;
    sl.sp.scale.set(ff.w * k * d.getInt16(4, true), ff.h * k * d.getInt16(6, true), 1);
    sl.sp.center.set(ff.ox / ff.w, 1 - ff.oy / ff.h);
    sl.sp.position.set(sl.wpos[0], sl.wpos[1], sl.wpos[2]);
    sl.sp.visible = true;
  }
}
function espClear() { for (const sl of ESPVM.slots) espDrop(sl); ESPVM.slots = []; }
