// Room effect particles in viewer mode (fx_export.py -> models/<id>.fx.json + .fx.png): the moth swarms round the
// street lamps and the fires of the helicopter crash, as STAGPROG's per-room handler places them. In game mode the
// game's own records draw the same sprites (gamevm.js gvmBoards), so this offline copy hides itself there; drawing
// both showed every swarm twice, the second one 160 to the side and 120 higher.
//
// Globals are rfx*: events.js owns fxLoad / fxStep / fxDraw (the 0x5B script particles). The old names here replaced
// those, so cutscene smoke never loaded and the room effects stepped twice per cutscene frame.
//
// Everything is ported from the game, not styled to taste:
//   slot fields        base x>>2 +0x26, y +0x28, z>>4 +0x2A (80094F78 copies the spawn point there); drawn x>>2 +0x10,
//                      y +0x12, z>>4 +0x18 (what 80099304 draws); half size 10 * +0x14 / +0x16
//   80093E84           a world (0x400) record's frame: drawn x = base + (dx*20*cos(yaw) - 0xA0) >> 2, y = base + dy*20
//                      - 0x78, z = base + dx*20*sin(yaw)/800. dx = dy = 0 in both stage 7 scripts (fx_export.py checks),
//                      so drawn = base + (-160, -120, 0): the screen-centring constants left in the world branch.
//   80094868           frame advance: the timer +0x1A counts down, at < 1 the index +0x1E steps. Past the end the
//                      script answers -1: the index goes back to 0 and nothing is redrawn, so the last frame holds one
//                      tick more and frame 0 shows only at the start (the loop is 1..n-1).
//   moths  800F0980    scale 0x80, update 80094868 only: no motion. The orbit is painted into the 12 frames.
//   fire   800F032C    +0x2E/+0x30 = the table's size pair (sw, sh); +0x1E = (rand()>>5) % 12 (out of phase).
//          800F04A8    a timer >= 2 re-applies the current frame (same picture); rand()>>5 == 0 stalls a tick;
//                      size +0x14 = (w * sw) >> 7, +0x16 = (h * sh) >> 7; drawn y = base + 10*h - 10 * +0x16 (the flame
//                      stands on base + 10*h). Ember when rand() & mask == 0, mask 0x1E0 if sh > 0x60 else 0x1FC.
//   ember  800F04A8    x>>2 = parent's + (rand()%12 - 6)*10, y = parent's - ((sh*7) >> 4)*20, z>>4 = parent's +
//                      (rand()%4 - 2)*10; velocity +0x30 = -(rand()%11 + 20); scale +0x34 = rand()%13 + 8; the fire
//                      script from frame 0; abr |= 1 (B+F), flags 0x41C.
//          800F07F0    base y += velocity (drawn keeps its offset); dies at drawn y < -4000, or when the scale counts
//                      to 0 (one step every 4th game tick, 0x800C0700 & 3). Size (w|h * scale) >> 7. Sway: +0x2C +=
//                      rand()%7 + 0x40 (& 0xFFF); s = (rsin(+0x2C) * scale) >> 14; x>>2 += s; z>>4 += s/4.
//   blend              flag 0x10 + tpage abr 1 = B+F (fire, embers); moths have no 0x10: plain alpha.
//   layer              no 0x800: the effects OT, drawn after the whole room OT, so over every wall (no depth test).
//   mirror             80099304 maps the texture right-to-left: the quad's screen-right corner gets u+1, the left u+w-1
//                      (measured, stage 7 room 1 moth packets). gvmBoards mirrors the same way.
//   rate               one tick per game tick (30 fps), not per video frame: 80093D30 and anim_tick 8007FFA4 both run
//                      once from the room-overlay entry 8006C8A8.
// Not ported (no visible effect): 800F04A8's +0x32/+0x2C random walk (read only as a shade, flag 0x200, which fire has
// not); the free-slot limit (800935E0, 180 records shared with every other particle); the game's own rand() sequence.
// Sprites live in `scene`, not `root`: root is scaled (1,-1,-1), so game coordinates are written as (x, -y, -z).
let rfxGroup = null, rfxData = null, rfxTex = null, rfxItems = [], rfxEmbers = [], rfxTick = 0, rfxGen = 0;
const rfxRand = () => Math.floor(Math.random() * 0x8000);                     // rand(): 0..0x7FFF
const rfxSin = a => Math.round(Math.sin((a & 0xFFF) * Math.PI / 2048) * 4096);  // rsin (table in the game)

function rfxClear() {
  if (rfxGroup) { scene.remove(rfxGroup); rfxGroup = null; }
  rfxItems = []; rfxEmbers = []; rfxData = null;
}

// The atlas keeps export_all.c555's alpha: 128 = the texel's STP bit, and every moth and fire texel has it. Moths (no
// flag 0x10) ignore STP: opaque. Fire (0x10, abr 1 = B+F) adds its STP texels at full strength, and three's
// AdditiveBlending scales by alpha. So the sprite's alpha is 1 wherever the texel is not the transparent 0 (in the
// shader: a canvas rewrite would premultiply and shift the colours by one).
function rfxStp(sh) {
  sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>',
    '#include <map_fragment>\n diffuseColor.a = texelColor.a > 0.0 ? min(opacity, 1.0) : 0.0;');   // spritelib.js: opacity may pass 1
}

function rfxSprite(semi) {
  const t = rfxTex.clone(); t.needsUpdate = true;
  // the actor OT (no flag 0x800 on moths, fire or embers): sorted with the ot 2 room sections, drawn over ot 0 ones
  // (catalog_view.js otlBoard, gamevm.js gvmBoards has the measurement)
  const M = new THREE.SpriteMaterial({
    map: t, transparent: true, depthWrite: false, depthTest: false, alphaTest: 0.01,
    blending: semi ? THREE.AdditiveBlending : THREE.NormalBlending
  });
  M.onBeforeCompile = rfxStp; M.customProgramCacheKey = () => 'rfxStp';
  const sp = new THREE.Sprite(M);
  sp.renderOrder = 12;
  otlBoard(sp, 0x41E);
  return sp;
}

// one frame of the sheet, mirrored in u as 80099304 draws it
function rfxSetFrame(sp, uv) {
  const t = sp.material.map, W = rfxData.atlas_w, H = rfxData.atlas_h;
  t.offset.set((uv[0] + uv[2]) / W, 1 - (uv[1] + uv[3]) / H);
  t.repeat.set(-uv[2] / W, uv[3] / H);
}

// 80094F78 + 80093E84: start a script at frame 0
function rfxStart(p, set) {
  p.set = set; p.fi = 0; p.t = set.seq[0][1];
}
// 80094868. Returns true when the picture changed.
function rfxAdvance(p) {
  if (--p.t >= 1) return false;
  if (++p.fi >= p.set.seq.length) { p.fi = 0; return false; }
  p.t = p.set.seq[p.fi][1];
  return true;
}
function rfxRect(p) { return p.set.uv[p.set.seq[p.fi][0]]; }

function rfxPlace(p) {
  const r = rfxRect(p);
  p.sp.position.set(p.x, -p.y, -p.z);
  p.sp.scale.set(20 * p.hw, 20 * p.hh, 1);
  if (p.shown !== p.fi) { rfxSetFrame(p.sp, r); p.shown = p.fi; }
}

async function rfxLoad(id) {
  const gen = ++rfxGen;
  rfxClear();
  let d;
  try {
    const r = await fetch(`models/${id}.fx.json`, {cache: 'no-store'});
    if (!r.ok) return;
    d = await r.json();
    if (gen !== rfxGen) return;
  } catch (e) { return; }
  rfxData = d;
  rfxTex = await new Promise(res => new THREE.TextureLoader().load(`models/${d.atlas}`, tx => {
    tx.magFilter = THREE.NearestFilter; tx.minFilter = THREE.NearestFilter; res(tx);
  }));
  if (gen !== rfxGen) return;
  rfxGroup = new THREE.Group(); scene.add(rfxGroup);
  for (const e of d.instances) {
    const set = d[e.kind], p = {e, sp: rfxSprite(!!e.semi), shown: -1};
    if (set.clut && typeof sprKey === 'function') p.sp.userData.sprKey = sprKey(set.clut[0], set.clut[1], set.tpage);   // spritelib.js
    rfxStart(p, set);
    // base = the slot's spawn point as stored (x>>2, z>>4 already applied by the exporter); drawn = base + (-160, -120)
    p.bx = e.x; p.by = e.y; p.bz = e.z;
    if (e.kind === 'fire') { p.fi = (rfxRand() >> 5) % 12; rfxFire(p, true); }
    else { const r = rfxRect(p); p.x = p.bx - 160; p.y = p.by - 120; p.z = p.bz; p.hw = (r[2] * 0x80) >> 8; p.hh = (r[3] * 0x80) >> 8; }
    rfxPlace(p);
    rfxGroup.add(p.sp);
    rfxItems.push(p);
  }
  rfxVis();
  if (typeof sprRoomFx === 'function') sprRoomFx(d);
  $('fxInfo').textContent = d.instances.length
    ? `${d.instances.filter(i => i.kind === 'moth').length} moth swarm(s), ` +
      `${d.instances.filter(i => i.kind === 'fire').length} fire(s)` : '';
}

// 800F04A8 (one tick; `first` = the spawn tick's frame, before any advance)
function rfxFire(p, first) {
  if (!first) {
    if (p.t < 2) rfxAdvance(p);
    else { const keep = p.t; p.t = 1; p.fi--; rfxAdvance(p); p.t = keep - 1; }
    if ((rfxRand() >> 5) === 0) p.t++;
  }
  const r = rfxRect(p), sw = p.e.sw, sh = p.e.sh;
  p.hw = (r[2] * sw) >> 7; p.hh = (r[3] * sh) >> 7;
  p.x = p.bx - 160; p.y = p.by + 10 * r[3] - 10 * p.hh; p.z = p.bz;
  if (first) return;
  const mask = sh > 0x60 ? 0x1E0 : 0x1FC;
  if ((rfxRand() & mask) !== 0) return;
  const m = {e: p.e, sp: rfxSprite(true), shown: -1};
  m.sp.userData.sprKey = p.sp.userData.sprKey;
  m.bx = p.x + (rfxRand() % 12 - 6) * 40;                     // x>>2 + (r%12 - 6)*10
  m.by = p.y - ((sh * 7) >> 4) * 20;
  m.bz = p.z + (rfxRand() % 4 - 2) * 160;                     // z>>4 + (r%4 - 2)*10
  m.a = 0; m.v = -(rfxRand() % 11 + 20); m.sc = rfxRand() % 13 + 8;
  rfxStart(m, rfxData.fire);
  rfxEmberDraw(m);
  rfxGroup.add(m.sp);
  rfxEmbers.push(m);
}
function rfxEmberDraw(m) {
  const r = rfxRect(m);
  m.hw = (r[2] * m.sc) >> 7; m.hh = (r[3] * m.sc) >> 7;
  m.x = m.bx - 160; m.y = m.by - 120; m.z = m.bz;
  rfxPlace(m);
}

// game mode: the game's own records draw these (gvmBoards); the checkbox hides them in viewer mode
function rfxVis() {
  if (!rfxGroup) return;
  rfxGroup.visible = (!$('fxShow') || $('fxShow').checked) && !(typeof GVM !== 'undefined' && GVM.on);
}

function rfxStep() {
  rfxVis();
  if (!rfxGroup || !rfxGroup.visible) return;
  rfxTick++;
  for (const p of rfxItems) {
    if (p.e.kind === 'fire') rfxFire(p, false);
    else rfxAdvance(p);
    rfxPlace(p);
  }
  for (let i = rfxEmbers.length - 1; i >= 0; i--) {                 // 800F07F0
    const m = rfxEmbers[i];
    m.by += m.v;
    if (m.by - 120 < -4000 || ((rfxTick & 3) === 0 && --m.sc === 0)) {
      rfxGroup.remove(m.sp); m.sp.material.map.dispose(); m.sp.material.dispose(); otlDispose(m.sp); rfxEmbers.splice(i, 1); continue;
    }
    rfxAdvance(m);
    m.a = (m.a + rfxRand() % 7 + 0x40) & 0xFFF;
    const s = ((rfxSin(m.a) * m.sc) >> 14) << 16 >> 16;
    m.bx += 4 * s; m.bz += 16 * Math.trunc(s / 4);
    rfxEmberDraw(m);
  }
}

// ---------------------------------------------------------------- sprites the enemy records spawn (viewer mode)
// The slot logic is fxscr.js (FXS); this draws it. models/fx_common.json + .png (fx_export.py common), loaded once:
// record 0x1E's death bubbles (800F8298) and ranged-attack flash (800F8074), asked for by rec1e.js through w.Effect.
// Checked against the game: the 11 tiles equal its VRAM pixel for pixel, and the slot motion its records frame for frame
// (tools/vm/bubbletrace.js + bubbletest.js, 10/1: 239 record-frames, 0 mismatches, 38/38 deaths on the same tick).
// The yaw 80093E84 turns the frame offsets by (0x800A89F6, the player's facing = the game camera's) is the viewer
// camera's here: the game's forward for facing g is (-sin g, -cos g) in game XZ, game = (x, -y, -z) of the scene.
// Blend: flag 0x10 with the template's tpage abr; both sets are abr 0 = 0.5B + 0.5F on the STP texels (atlas alpha 128),
// the rest opaque. No flag 0x800: the effects OT, over the room whatever the depth.
let rfxC = null, rfxCTex = null, rfxCGroup = null, rfxS = [];
// NOT THE GAME (shader list, bloodBoost): blood 20% more opaque. Every blood texel is an STP texel the game blends at
// 0.5B + 0.5F; this draws it at 0.4B + 0.6F. Transparent texels stay transparent, so the outline is the game's.
// The bullet-hit blood is template 0x800A734C: tpage 5, CLUT (432, 484), row + 0/1/2 by enemy (80098EE4).
const BLOOD_GAIN = 1.2;
function bloodOpacity() { return typeof envOpt === 'function' && envOpt('bloodBoost') ? BLOOD_GAIN : 1; }
function bloodBoard(key) {   // a game-mode board key 'u,v,w,h,clut,tp' (gvmfx.js fxBoards)
  const k = key.split(','), clut = +k[4], tp = +k[5], y = clut >> 6;
  return (tp & 31) === 5 && (clut & 63) === 27 && y >= 484 && y <= 486;
}
(async () => {
  try {
    const r = await fetch('models/fx_common.json', {cache: 'no-store'}); if (!r.ok) return;
    const d = await r.json();
    rfxCTex = await new Promise(res => new THREE.TextureLoader().load('models/' + d.atlas, tx => {
      tx.magFilter = THREE.NearestFilter; tx.minFilter = THREE.NearestFilter; res(tx);
    }));
    rfxC = d;
  } catch (e) { /* no common sets: the records' effects stay off */ }
})();

function rfxCamYaw() {
  const f = new THREE.Vector3(); camera.getWorldDirection(f);
  return Math.round(Math.atan2(-f.x, f.z) * 2048 / Math.PI) & 0xFFF;
}
function rfxCClear() {
  for (const s of rfxS) if (s.sp && !(s.fl & 0x20)) { s.sp.material.map.dispose(); s.sp.material.dispose(); otlDispose(s.sp); }
  if (rfxCGroup) { scene.remove(rfxCGroup); rfxCGroup = null; }
  if (rfxGGroup) { if (rfxGGroup.parent) rfxGGroup.parent.remove(rfxGGroup); rfxGGroup = null; }
  rfxS = [];
}
// Effect 0xE's flying shards (fxscr.js glassBurst / STEP.shard): 8009F5EC draws a 0x20 record as a model of the loaded
// EFFECTX package, slot +0x22: all three STG12 rooms load package 0 (VM, 12/2, 12/5, 12/10: the same two models, offsets
// 0xC and 0x6B8: FX_0000C = model 0, FX_006B8 = model 1), a 200 x 200 quad front and back. Pose: t = (x << 2, y, z << 4), RotMatrix(+0x24, +0x26, +0x28)
// (8006FD84: Rx Ry Rz, three's Euler 'XYZ'), ScaleMatrix sc << 4 (0x1000 = 1.0). Corner flags 0x16: textured, pre-lit
// 68/128, semi-transparent abr 1 (B + F) - and every texel of both tiles has STP (671/671, 713/713), so all of it adds.
// Glass (800C070A = 1) goes into the room OT 0x800B4080, sorted with the walls: depth-tested here, under root (game axes).
let rfxGGroup = null;
const rfxShardM = [];                                           // model -> {g, m} once loaded
['FX_0000C', 'FX_006B8'].forEach((id, k) => {
  Promise.all([fetch(`models/${id}.json`).then(r => r.json()), fetch(`models/${id}.bin`).then(r => r.arrayBuffer())]).then(([meta, bin]) => {
    const A = meta.atlas, cols = A.w / 256, C = meta.corners, n = C.length;
    const tx = new THREE.DataTexture(new Uint8Array(bin.slice(0, A.w * A.h * 4)), A.w, A.h, THREE.RGBAFormat);
    tx.magFilter = tx.minFilter = THREE.NearestFilter; tx.flipY = false; tx.needsUpdate = true;
    if (typeof tpModel === 'function') tpModel(id, A, tx.image.data, tx);   // HD texture pack (roomopt.js)
    const g = new THREE.BufferGeometry(), pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
    C.forEach((c, i) => {
      pos.set([c[0], c[1], c[2]], i * 3);                      // one coordinate, rest = identity
      uv[i * 2] = ((c[8] % cols) * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(c[8] / cols) * 256 + c[10] + 0.5) / A.h;
      col.set([c[11] / 128, c[12] / 128, c[13] / 128], i * 3);
    });
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = actorDepthCue(new THREE.MeshBasicMaterial({map: tx, vertexColors: true, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.FrontSide})), dq = m.onBeforeCompile;
    m.onBeforeCompile = sh => { dq(sh); rfxStp(sh); };
    m.customProgramCacheKey = () => 'rfxShard';
    rfxShardM[k] = {g, m};
  }).catch(() => {});
});
function rfxShardPlace(s) {
  if (!s.sp) {
    const M = rfxShardM[s.model]; if (!M) return;
    s.sp = new THREE.Mesh(M.g, M.m); s.sp.renderOrder = 10; s.sp.frustumCulled = false;
    if (!rfxGGroup) { rfxGGroup = new THREE.Group(); root.add(rfxGGroup); }
    rfxGGroup.add(s.sp);
  }
  const K = Math.PI / 2048;
  s.sp.position.set(s.x * 4, s.y, s.z * 16);
  s.sp.rotation.set(s.rx * K, s.ry * K, s.rz * K, 'XYZ');
  s.sp.scale.setScalar(s.sc / 256);
}
// navWin12Shot (controls.js) on a hit: w = the window's corners a, b (game), px / pz = the player's x, z
function rfxGlass(w, px, pz) {
  if (!rfxC || !rfxC.sets.glass || (typeof GVM !== 'undefined' && GVM.on)) return;
  const M = [0, 1, 2].map(k => Math.trunc((w.a[k] + w.b[k]) / 2));
  for (const s of FXS.glassBurst(M, FXS.glassYaw(w.a, w.b, M, px, pz), rfxRand, rfxC.sets.glass)) { rfxShardPlace(s); rfxS.push(s); }
}
function rfxCPlace(s) {
  if (s.fl & 0x20) { rfxShardPlace(s); return; }
  const sp = s.sp;
  sp.position.set(s.x * 4, -s.y, -s.z * 16);                    // 80099304: x << 2, y, z << 4; half size 10 * +0x14/+0x16
  sp.scale.set(20 * s.hw, 20 * s.hh, 1);
  if (s.shown !== s.ri) {                                       // mirrored in u, as rfxSetFrame
    const uv = s.set.uv[s.ri], t = sp.material.map, W = rfxC.atlas_w, H = rfxC.atlas_h;
    t.offset.set((uv[0] + uv[2]) / W, 1 - (uv[1] + uv[3]) / H);
    t.repeat.set(-uv[2] / W, uv[3] / H);
    s.shown = s.ri;
  }
}
function rfxCAdd(s) {
  const t = rfxCTex.clone(); t.needsUpdate = true;
  const semi = (s.fl & 0x10) ? ((s.set.tpage >> 5) & 3) + 1 : 0;
  const M = new THREE.SpriteMaterial({map: t, transparent: true, depthWrite: false, depthTest: !!(s.fl & 0x800), alphaTest: 0.01,
    blending: semi === 2 || semi === 4 ? THREE.AdditiveBlending : semi === 3 ? THREE.SubtractiveBlending : THREE.NormalBlending});
  if (semi !== 1) { M.onBeforeCompile = rfxStp; M.customProgramCacheKey = () => 'rfxStp'; }   // STP not blended: opaque
  if (semi === 4) M.color.setScalar(0.25);
  if (semi === 1 && typeof sprClamp === 'function') sprClamp(M);                                        // spritelib.js
  s.sp = new THREE.Sprite(M); s.sp.renderOrder = (s.fl & 0x800) ? 10 : 12; s.shown = -1;
  // the library slider (spritelib.js) times the blood boost: both live, sprApply sets the opacity at 30 Hz
  s.sp.userData.sprBase = /^blood/.test(Object.keys(rfxC.sets).find(k => rfxC.sets[k] === s.set) || '') ? bloodOpacity() : 1;
  if (s.set.clut && typeof sprKey === 'function') { s.sp.userData.sprKey = sprKey(s.set.clut[0], s.set.clut[1], s.set.tpage); sprApply(s.sp); }
  else M.opacity = s.sp.userData.sprBase;
  otlBoard(s.sp, s.fl);
  if (!rfxCGroup) { rfxCGroup = new THREE.Group(); scene.add(rfxCGroup); }
  rfxCPlace(s); rfxCGroup.add(s.sp); rfxS.push(s);
}
// effect 2, the dust (fxscr.js dust, 80099AA8): v = the viewer actor (v.o sits under the (1, -1, -1) root, so its
// position is the game's +0x198 / +0x1A0; a record port passes its own X, Z); stage / room = the loaded room's. Only 4/11 and 16/0 spawn (none in retail).
function rfxDust(v, mode, X, Z) {
  if (!rfxC || !v || !v.o || (typeof GVM !== 'undefined' && GVM.on)) return;
  const r = typeof evData !== 'undefined' && evData && evData.rooms && evData.rooms[0];
  if (!r || !FXS.DUST_ROOMS.some(e => e[0] === (r.stage | 0) && e[1] === (r.room | 0))) return;
  for (const s of FXS.dust(rfxC.sets, r.stage | 0, r.room | 0, mode, Math.trunc(X === undefined ? v.o.position.x : X), Math.trunc(Z === undefined ? v.o.position.z : Z),
    rfxTick, rfxRand, rfxCamYaw())) rfxCAdd(s);
}
// record 0x1E's spawners. v = the viewer actor, variant = its +0x350, stage = 0x800A8A5C, pos = the root's t (game)
function rfxRec1E(v, code, variant, stage, pos) {
  if (!rfxC || !v || !v.o || (typeof GVM !== 'undefined' && GVM.on)) return;
  const yaw = rfxCamYaw();
  if (code === 0x8298) rfxCAdd(FXS.bubble(rfxC.sets.bubble, k => actorCoordWorld(v, k), pos.Y, rfxRand, yaw));
  else if (code === 0x8074) {
    const one = variant === 1;
    const p = one ? [pos.X, pos.Y - 1500, pos.Z] : actorCoordWorld(v, 9, FXS.GUN_LOCAL);
    rfxCAdd(FXS.gun(rfxC.sets.gun1e, p, !one && stage === 5, yaw));
  }
}
// Pickup glints (fxscr.js has the rules): 8008F2BC per item record (events.js evItems) counts +0x866 from 0 at the load
// and on every 32nd tick, with flag 2 and the id not taken, spawns a record at the item + (200, dy, 0): type 54 always,
// any other only while drawn (+0x29), so a Tyrant's drop starts to glint when it appears. (The player-state 3 gate,
// 0x800B7F6C, is STG17's; viewer mode never enters it.)
function rfxGlintTick() {
  if (!rfxC || typeof evItems === 'undefined' || !evItems.length || (typeof GVM !== 'undefined' && GVM.on)) return;
  let yaw = null;
  for (const it of evItems) {
    it.c = ((it.c || 0) + 1) & 0xFFFF;
    if ((it.c & 31) || !(it.fl & 2) || !(it.type === 54 || it.drawn)) continue;
    if (yaw === null) yaw = rfxCamYaw();
    rfxCAdd(FXS.glint(rfxC.sets.glint, [it.x + 200, it.y + it.dy, it.z], yaw));
  }
}
function rfxCStep() {
  const on = (!$('fxShow') || $('fxShow').checked) && !(typeof GVM !== 'undefined' && GVM.on);
  if (rfxCGroup) rfxCGroup.visible = on;
  if (rfxGGroup) rfxGGroup.visible = on;
  if (!rfxS.length) return;
  if (typeof GVM !== 'undefined' && GVM.on) { rfxCClear(); return; }   // game mode: the game's own records draw these
  const yaw = rfxCamYaw();
  for (let i = rfxS.length - 1; i >= 0; i--) {
    const s = rfxS[i];
    FXS.STEP[s.step](s, yaw);
    if (s.spawn) { const f = s.spawn; s.spawn = null; rfxCAdd(f); }
    if (s.hitXZ) { rfxDripSound(s.hitXZ); s.hitXZ = null; }
    if (s.swap) { s.swap = false; if (s.sp && s.sp.parent) s.sp.parent.remove(s.sp); s.sp = null; rfxS.splice(i, 1); rfxCAdd(s); continue; }
    if (s.dead) { rfxCGroup.remove(s.sp); s.sp.material.map.dispose(); s.sp.material.dispose(); otlDispose(s.sp); rfxS.splice(i, 1); continue; }
    rfxCPlace(s);
  }
}

// The drop's sound (800A039C): 80080EEC(6, 2, v, v), room bank sound 2 at v = 0x80 - (|drop - listener|_xz >> 7), none
// at v <= 0. The listener is 0x800A8A40 / 0x800A8A48 (the player's x, z: the game is first person); here the camera.
function rfxDripSound(h) {
  if (typeof sndSe !== 'function') return;
  const v = FXS.vol6(h[0] - camera.position.x, h[1] + camera.position.z);   // SquareRoot0's table, not Math.sqrt
  if (v > 0) sndSe(6, 2, v, v);
}

// Room-placed emitters (fxscr.js ROOM_DRIPS): ticked with the slots, after their step as 80093D30 runs them
let rfxDrips = [];
function rfxDripTick() {
  if (!rfxC || !rfxC.sets.drip || !rfxDrips.length || (typeof GVM !== 'undefined' && GVM.on)) return;
  let yaw = null;
  for (const e of rfxDrips) {
    if (yaw === null) yaw = rfxCamYaw();
    const s = FXS.dripTick(e, rfxC.sets, yaw);
    if (s) rfxCAdd(s);
  }
}
// STG2's steam, rooms 5 and 7 with flag 0x6A (fxscr.js STEAM / steamTick / STEP.steam). controls.js navStage2Load and
// navStage2Frame make the emitters (rfxSteamStart; navSetRoom drops the last room's). They tick with the slots after
// the step, as the drip's, so a puff is first stepped on the tick after its spawn. Each burst starts with bank-6 sound
// 0x800F2F7C[room] at the distance volume, the listener being the camera (the game's 0x800A8A40 / 48 = the player).
// VM (tools/vm/steamtrace.js + steamtest.js, 2/5 0x6A, 300 frames): 900 emitter ticks, 7 pauses, 39 puffs, 550
// puff-frames and 34 deaths, 5 burst sounds with their volumes: 0 mismatches.
let rfxSteam = [], rfxSteamRoom = -1;
function rfxSteamReset() { rfxSteam = []; rfxSteamRoom = -1; }
function rfxSteamStart(room) {
  if (!FXS.STEAM[room]) return;
  rfxSteamRoom = room;
  for (const e of FXS.STEAM[room]) rfxSteam.push(FXS.steamEmitter(e, rfxRand));
}
function rfxSteamTick() {
  if (!rfxC || !rfxSteam.length || (typeof GVM !== 'undefined' && GVM.on)) return;
  const yaw = rfxCamYaw(), snd = FXS.STEAM_SND[rfxSteamRoom], lx = Math.round(camera.position.x), lz = Math.round(-camera.position.z);
  for (const e of rfxSteam) {
    const o = FXS.steamTick(e, rfxSteam, snd, lx, lz, rfxC.sets.bubble, yaw, rfxRand);
    if (o.puff) rfxCAdd(o.puff);
    if (o.vol && typeof sndSe === 'function') sndSe(6, snd, o.vol, o.vol);
  }
}
const _loadCatFx = loadCat;
loadCat = async function (id) {
  rfxCClear(); rfxSteamReset(); rfxDrips = (FXS.ROOM_DRIPS[id] || []).map(p => FXS.dripEmitter(p[0], p[1], p[2]));
  if (await _loadCatFx(id) === false) return false;   // a newer pick won (catalog_view.js catLoadGen)
  await rfxLoad(id);
};
// a built-in model (viewer.js loadModel) is no room: its effects go as a catalog actor's load clears them
if (typeof modelLeaveRoom !== 'undefined') modelLeaveRoom.push(() => {
  rfxGen++; rfxClear(); rfxCClear(); rfxSteamReset(); rfxDrips = [];
});
if ($('fxShow')) $('fxShow').onchange = rfxVis;
// the game clock, see the header. One timer for both, room effects then the records' sprites; rec1e.js's driver ticks
// after this one, so a sprite spawned there is first stepped on the next tick, as in the game (bubbletest.js). The item
// glints spawn after the step for the same reason: 8008F2BC runs in the actor pass, the slots step in 80093D30 first.
gameEvery(() => { rfxStep(); rfxCStep(); rfxGlintTick(); rfxDripTick(); rfxSteamTick(); });
