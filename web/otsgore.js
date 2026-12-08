// OTS mod, PERSONAL build only (user 2026-10-25): zombie gore on the game's own hits - NOT THE GAME, draw only.
// - head burst: a hit whose chosen box rides the head coordinate, when the zombie's hp is <= 0 within 4 game frames
// - arm off: the second hit on the same arm
// - leg off: when re2crawl.js puts the zombie down (BUGS 31, two leg hits), the last-hit leg's shin goes
// The hits come from the game's hit queue (otsgore_w.js, the record's hit routine 800F92CC): the box the shot really
// struck, its coordinate, the damage and the hp before it - never the reticle. Humanoid records only (+0x315 <= 0x0A),
// OBJ_00-shaped (14 coordinates: 0 root, 1 torso, 2 head, arms 3-6-10 / 4-7-11, pelvis 5, legs 8-12 / 9-13; measured
// from the mesh's blocks and the boxes' +0x3BC coordinates in 7/0).
// RE2 data (ots/notes/GORE_RESEARCH.md, RE2 Leon disc, addresses retail):
// - shatter (head / shin): exe FUN_8002d3c8 + FUN_80028dac. Each face is drawn moved along its normal by
//   (normal >> 10) * table[frame] (the table at 0x8009DC28, OG_SHAT) with its texture modulated by the part's +0x70
//   colour; per frame vy += gravity, y += vy, speed += decel (not below 0), the part moves by RotY(yaw) (speed, 0, 0);
//   after frame 0x1D the part is gone. Head (em10 0x801092C4): yaw + 0x800, vy -100, speed 400, gravity 10, decel -50,
//   colour 0x101040. Shin (0x80107438): yaw + 0x800, vy -10, speed 0, colour 0x10104F; 50 % the thigh too.
// - arm gib (Em10_Damage 0x80104F40 -> exe FUN_80028AD8): the forearm with the hand leaves; velocity
//   RotY(yaw + 0x800) (10, -200, 0), gravity 50, 3 bounces (y clamped to the floor, vy = -vy >> 2, vx, vz >> 2, a floor
//   splat each time), after the last it stays; over the first 16 frames its matrix blends to RotXYZ(0, yaw, 0x400) (lying).
// - effects at the RE2 call sites: blood spray Esp(8000) at the neck / limb, splat Esp(2000) on landing; sounds
//   Snd_se_enem 2 (burst), 9 (tear), 0xC (leg-loss scream): mods/ots/gore/ (exported by tools/, when present).
// Derived (not in either game for Gun Survivor): the triggers' thresholds (head: a kill; arm: 2 hits on one arm, RE2's
// gate +0x152 is unresolved; leg: re2crawl's own), "yaw + 0x800" taken as away from the zombie's facing, the floor = the
// zombie's y, the blood sprites' world size (see ogBlood).
const OG = {on: true, acts: new Map(), fx: [], snd: {}, sprites: null, t: 0, log: [], rules: 're2'};
// rules: 're2' (2026-11-01, research/re2gore): the worker's goreRe2 decides each hit's outcome by RE2's em10 tables and
// this page plays RE2's own routines for it (ogRe2Hit / ogRe2Run below); 'old': the first triggers above (kept, not deleted)
try { const r = localStorage.getItem('otsGoreRules'); if (r === 'old' || r === 're2') OG.rules = r; } catch (e) {}
function ogCfg() { return {hwOn: OG.on, re2: OG.on && OG.rules === 're2', anim: OGA.on}; }
// RE2 zombie animations (item 3, 2026-11-01): RE2's own clips (retail em10 bank 1, mods/ots/gore/re2anim.*) on the
// outcomes the worker decides: falls, blow-back, blow-apart, dm01 staggers, the legless crawler's set (otsgore_w.js
// goreAnim*). Its own F10 option, apart from the gore; OFF by default (user 2026-11-01); localStorage otsRe2Anim.
const OGA = {on: false};
try { OGA.on = localStorage.getItem('otsRe2Anim') === '1'; } catch (e) {}
function otsRe2AnimSet(on) {
  OGA.on = !!on; try { localStorage.setItem('otsRe2Anim', OGA.on ? '1' : '0'); } catch (e) {}
  const w = GVM.on && GVM.worker;
  if (w) w.postMessage({type: 'otsGore', cfg: ogCfg()});
}
const OG_SHAT = [30, 59, 87, 114, 140, 165, 189, 212, 234, 255, 275, 294, 312, 329, 345, 360, 374, 387, 399, 410, 420, 429,
  437, 444, 450, 455, 459, 462, 464, 465];
const OG_HEAD = 2, OG_ARM = [[3, 6, 10], [4, 7, 11]], OG_LEG = [[5, 8, 12], [5, 9, 13]], OG_ARM_HITS = 2;
// OFF by default (user 2026-11-01: "Remove zombie decapitation and gore by default, make it an option in F10 menu"):
// OG.on gates the head burst, arm off, leg off (re2crawl), stump caps and the headless walk (otsgore_w.js cfg.hwOn).
// Blood stays either way (user's decision the same day): the game's own pool under a corpse and the wall / floor
// splats (ogDecalHit) are not behind it. F10 > Game > "zombie gore" (hidden checkbox otsGoreOpt), kept in
// localStorage otsGore = '1' / '0' like the other F10 options; before this the key was only ever written '0'.
try { OG.on = localStorage.getItem('otsGore') === '1'; } catch (e) {}
function otsGoreSet(on) {
  OG.on = !!on; try { localStorage.setItem('otsGore', OG.on ? '1' : '0'); } catch (e) {}
  const w = GVM.on && GVM.worker;
  if (w) { w.postMessage({type: 're2Crawl', on: OG.on}); w.postMessage({type: 'otsGore', cfg: ogCfg()}); }
  if (!OG.on) { for (const x of OG.fx) ogDrop(x); OG.fx = []; for (const st of OG.acts.values()) ogCapDrop(st); OG.acts.clear(); espClear(); }   // heads / limbs back; decals stay
}
addEventListener('DOMContentLoaded', () => {
  const box = document.createElement('div'); box.style.display = 'none';
  box.innerHTML = '<label title="NOT the game: headshot head bursts, arms and legs shot off (legless zombies crawl), stump caps and ' +
    'the headless walk, from RE2 / RE4. Off: the game\'s own deaths. Blood pools and blood splats stay either way.">' +
    '<input type="checkbox" id="otsGoreOpt"></label>';
  document.body.appendChild(box);
  const el = document.getElementById('otsGoreOpt'); el.checked = OG.on;
  el.addEventListener('change', () => otsGoreSet(el.checked));
  const box2 = document.createElement('div'); box2.style.display = 'none';
  box2.innerHTML = '<label title="NOT the game: the zombie animations of Resident Evil 2 on its own events - the falls, the shotgun ' +
    'blow-back, the blow-apart, the staggers and the legless crawl. Off: the animations of the game.">' +
    '<input type="checkbox" id="otsRe2AnimOpt"></label>';
  document.body.appendChild(box2);
  const el2 = document.getElementById('otsRe2AnimOpt'); el2.checked = OGA.on;
  el2.addEventListener('change', () => otsRe2AnimSet(el2.checked));
});
if (window.SET_EXTRA && SET_EXTRA[0]) SET_EXTRA[0][1].splice(SET_EXTRA[0][1].length - 1, 0, ['otsGoreOpt', 'zombie gore: head shots, lost limbs (not the game)']);
if (window.SET_EXTRA && SET_EXTRA[0]) SET_EXTRA[0][1].splice(SET_EXTRA[0][1].length - 1, 0, ['otsRe2AnimOpt', 'RE2 zombie animations (not the game)']);
// Smooth wounds (NOT THE GAME, user 2026-11-02: "the triangles are colored using three vertices only which looks too
// bad"): RE2's tint 8002940C still decides WHERE and in WHICH colours (the tinted coordinates, c0 / c1, the same calls),
// but the colour is drawn per pixel: c0 at the wound, a rim of (lit + c1) / 2, fading back to the lit texel further out,
// the edge broken up by noise and the texel's own brightness (ogWndPatch). The wound sits where the part was cut: the
// pivots of its removed children (head off -> the neck, the waist split -> the hips, blow-apart -> neck and shoulders),
// its own pivot when its parent went, a gib piece's pivot; a part with no cut gets its centre. Radius 0.8 x the part's
// reach from there (DERIVED). Off (localStorage otsWoundSmooth '0') = RE2's corner tint exactly as before.
const OGW = {on: true};
try { OGW.on = localStorage.getItem('otsWoundSmooth') !== '0'; } catch (e) {}
function otsWoundSet(on) {
  OGW.on = !!on; try { localStorage.setItem('otsWoundSmooth', OGW.on ? '1' : '0'); } catch (e) {}
  for (const st of OG.acts.values()) { st.wndSig = -1; st.tintClean = false; if (st.tint || st.mul) ogTintApply(st, false); }
}
addEventListener('DOMContentLoaded', () => {
  const box = document.createElement('div'); box.style.display = 'none';
  box.innerHTML = '<label title="NOT the game: the red of RE2\'s wound tint drawn smoothly around the cut (dark red at the wound, ' +
    'fading back to the model\'s own colour) instead of on single triangle corners. Same parts, same colours. Off: RE2\'s corner tint.">' +
    '<input type="checkbox" id="otsWoundOpt"></label>';
  document.body.appendChild(box);
  const el = document.getElementById('otsWoundOpt'); el.checked = OGW.on;
  el.addEventListener('change', () => otsWoundSet(el.checked));
});
if (window.SET_EXTRA && SET_EXTRA[0]) SET_EXTRA[0][1].splice(SET_EXTRA[0][1].length - 1, 0, ['otsWoundOpt', 'smooth wounds (not the game)']);

function ogSnd(n) {
  if (!(n in OG.snd)) { OG.snd[n] = null; fetch('mods/ots/gore/snd' + n + '.wav', {method: 'HEAD'}).then(r => { if (r.ok) OG.snd[n] = 'mods/ots/gore/snd' + n + '.wav'; }).catch(() => {}); }
  const u = OG.snd[n]; if (!u) return;
  try { const au = new Audio(u); au.volume = 0.9; au.play().catch(() => {}); } catch (e) {}
}
['2', '9', 'c', '7'].forEach(n => ogSnd(n));   // probe early (the first gore then has its sound)

// the per-actor gore state, dropped when the slot's actor changes (another spawn id, another viewer object, a room)
function ogState(k, s, a) {
  let st = OG.acts.get(k);
  if (st && (st.a !== a || st.id !== s.id)) st = null;
  if (!st) { st = {k, a, id: s.id, headHit: 0, hide: new Set(), arm: [0, 0], armOff: [false, false], head: false, leg: false, legSide: -1, pend: []}; OG.acts.set(k, st); }
  return st;
}

function otsGoreHit(h) {
  // no filter on +0x320 bit 0x1000: real shots carry it too (measured 0x1050 on a torso hit); the grab release's queued hit
  // (fl 0xA1050) rides the head box with 0 damage and never kills, so the hp confirmation below drops it
  if (!h || h.beh > 0x0A) return;
  const B = GVM.B, s = B && B.actors && B.actors[h.k], a = GVM.map && GVM.map.get(h.k);
  if (!s || !a || !a.meta || a.meta.coords !== 14) return;
  const st = ogState(h.k, s, a), e = h.e[h.main]; if (!e) return;
  const ci = e[3], dmg = e[2];
  OG.log.push([h.vb, h.k, h.hp, ci, dmg, h.hw || 0]); if (OG.log.length > 40) OG.log.shift();
  if (!h.hw && h.hp > 0) try { ogDecalHit(a, ci >= 0 ? ci : 1, ci === OG_HEAD); } catch (err) { OG.err = String(err); }
  if (!OG.on) return;   // gore off: blood splats only (above)
  if (OG.rules === 're2') { if (h.re2) ogRe2Hit(st, h, ci); return; }
  // the headless walk (otsgore_w.js goreHw) held this head kill back: the head goes now, the game's death follows later
  if (h.hw) { if (!st.head) { st.head = true; st.headHit = 0; st.hw = true; st.pend.push('head'); } return; }
  // a head box hit; the kill is confirmed from the actor's hp in the next game frames (otsGoreFrame): the head's part 0
  // (state 0) kills with +0x330 = 0 queued (measured 7/0: hp 20 -> -1, damage 0)
  if (ci === OG_HEAD && !st.head && h.hp > 0) { st.headHit = 4; return; }
  const as = OG_ARM.findIndex(l => l.includes(ci));
  if (as >= 0 && !st.armOff[as] && !st.head && ++st.arm[as] >= OG_ARM_HITS) { st.armOff[as] = true; st.pend.push('arm' + as); }
  const ls = OG_LEG.findIndex(l => l.indexOf(ci) > 0);
  if (ls >= 0) st.legSide = ls;
}

// per game frame, after gvmFrame set the game's own hidden parts: ours on top
function otsGoreFrame(m) {
  if (!GVM.B || !GVM.B.actors) return;
  // leg off reuses re2crawl.js's fall / crawl / bite (the shared app turns its option off: RE2 beta clips stay out of
  // the shared build; apply_ots.py copies mods/re2zombie into the personal one), so each new worker gets it with the gore
  if (GVM.worker && GVM.worker !== OG.rcw) { if (OG.rcw) ogClear(); OG.rcw = GVM.worker; GVM.worker.postMessage({type: 're2Crawl', on: OG.on}); GVM.worker.postMessage({type: 'otsGore', cfg: ogCfg()}); }   // a new game / loaded state: same room key, still a fresh scene
  if (m && m.rk !== undefined && m.rk !== OG.rk) { if (OG.rk !== undefined) ogClear(); OG.rk = m.rk; }   // a new room
  OG.need = Math.min(8, (OG.need || 0) + 1);   // the effects step once per game frame (they stop with the game)
  for (const [k, st] of OG.acts) {
    const s = GVM.B.actors[k], a = GVM.map && GVM.map.get(k);
    if (!s || a !== st.a || s.id !== st.id) { ogCapDrop(st); OG.acts.delete(k); continue; }
    // leg off: re2crawl.js put it down (cr 1 crawling, 2 lying dead)
    if (st.headHit > 0 && OG.on) { if (s.hp <= 0 && !st.head) { st.head = true; st.headHit = 0; st.pend.push('head'); } else st.headHit--; }
    if (OG.on && OG.rules !== 're2' && s.cr && !st.leg) { st.leg = true; st.pend.push('leg' + (st.legSide >= 0 ? st.legSide : (Math.random() * 2) | 0)); }
    if (st.hide.size) { const H = a.gvmHide || (a.gvmHide = new Set()); for (const c of st.hide) H.add(c); }
  }
  for (const [k, s] of GVM.B.actors.entries()) if (s && s.cr && !OG.acts.has(k)) {   // a crawler shot only in the legs before any gore hit
    const a = GVM.map && GVM.map.get(k); if (a && a.meta && a.meta.coords === 14 && OG.on && OG.rules !== 're2') { const st = ogState(k, s, a); st.leg = true; st.pend.push('leg' + ((Math.random() * 2) | 0)); }
  }
}

// everything gore draws sits in one group under the actors' group, flagged gvmFxm: fps.js fpsMarkers hides every other
// unflagged child of evGroup each game frame (markers), which blanked the sprites, shards and gibs between steps
function ogRoot(par) {
  if (par.userData.ogRoot) return par;
  let r = par.children.find(c => c.userData.ogRoot);
  if (!r) { r = new THREE.Group(); r.userData.ogRoot = true; r.userData.gvmFxm = true; par.add(r); }
  return r;
}

// the actor's triangles whose three corners ride the given coordinates, in the actor's own space as drawn now
function ogTris(a, cs) {
  const C = a.meta.corners, P = a.mesh.geometry.attributes.position.array, UV = a.mesh.geometry.attributes.uv.array, out = [];
  for (let i = 0; i + 2 < C.length; i += 3) {
    if (!cs.has(C[i][3]) || !cs.has(C[i + 1][3]) || !cs.has(C[i + 2][3])) continue;
    out.push({i, p: Array.from(P.subarray(i * 3, i * 3 + 9)), uv: Array.from(UV.subarray(i * 2, i * 2 + 6)),
      c: Array.from(a.mesh.geometry.attributes.color.array.subarray(i * 3, i * 3 + 9)),   // c: the colours drawn now
      gc: a.mesh.geometry.attributes.gcol ? Array.from(a.mesh.geometry.attributes.gcol.array.subarray(i * 3, i * 3 + 9)) : null});
  }
  return out;
}
// Enhanced lighting (fps.js envLightTick, NOT THE GAME) swaps the actor's material for a Lambert one lit from normals
// (envMixPatch: plus the game's colours in attribute gcol for the death's crossfade). A gore piece drawn with that
// material had no normal attribute, and the Lambert shader drew it black (user 2026-11-02: "the fallen limb turns
// black"); pieces with their own Basic material stayed unlit next to the lit body ("stop working with enhanced
// lighting"). ogNormals gives a piece normals and gcol; ogOwnMat keeps a piece's own material in both forms and
// ogPickMat returns the one the actor is drawn with now (Lambert takes the actor's probe colour, as the body does).
function ogNormals(g, gc) {
  g.computeVertexNormals();   // unindexed: each face's own normal, as envLightTick's smooth-off body
  if (!g.attributes.gcol) g.setAttribute('gcol', new THREE.BufferAttribute(gc || g.attributes.color.array.slice(), 3));
}
function ogOwnMat(basic) { return {basic, lam: null, base: basic.color.clone()}; }
function ogPickMat(a, o) {
  if (a.light !== 'flat' || typeof envMixPatch !== 'function' || !(a.mesh.material instanceof THREE.MeshLambertMaterial)) return o.basic;
  if (!o.lam) { const b = o.basic; o.lam = envMixPatch(new THREE.MeshLambertMaterial({map: b.map, vertexColors: b.vertexColors, alphaTest: b.alphaTest, side: b.side})); }
  o.lam.color.copy(o.base).multiply(a.mesh.material.color);
  return o.lam;
}
function ogOwnDispose(o) { if (!o) return; o.basic.dispose(); if (o.lam) o.lam.dispose(); }
function ogMesh(a, tris, col) {
  const g = new THREE.BufferGeometry(), n = tris.length * 3;
  const P = new Float32Array(n * 3), UV = new Float32Array(n * 2), Cl = new Float32Array(n * 3);
  tris.forEach((t, i) => { P.set(t.p, i * 9); UV.set(t.uv, i * 6); });
  if (col) for (let i = 0; i < n; i++) Cl.set(col, i * 3);
  else tris.forEach((t, i) => Cl.set(t.c, i * 9));   // null: each corner keeps the colour it was drawn with
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(UV, 2));
  g.setAttribute('color', new THREE.BufferAttribute(Cl, 3));
  let GC = null;
  if (!col && tris.length && tris.every(t => t.gc)) { GC = new Float32Array(n * 3); tris.forEach((t, i) => GC.set(t.gc, i * 9)); }
  ogNormals(g, GC);   // the actor's material may be the enhanced Lambert (ogPickMat)
  const m = new THREE.Mesh(g, a.mesh.material);
  m.frustumCulled = false;
  return m;
}
// a PSX colour word 0xBBGGRR as the actor's vertex colours (0x80 = 0.5, the game's neutral there)
function ogCol(w) { return [(w & 0xFF) / 256, ((w >> 8) & 0xFF) / 256, ((w >> 16) & 0xFF) / 256]; }
// the coordinate's world position (actor space -> the actor's parent)
function ogCoordPos(a, k) {
  const m = actorCoordMat(a, k); a.o.updateMatrix();
  return new THREE.Vector3(m[9], m[10], m[11]).applyMatrix4(a.o.matrix);
}

// RE2 shatter: the faces fly along their normals, the part along RotY(yaw + 0x800)
function ogShatter(a, cs, o) {
  const tris = ogTris(a, cs); if (!tris.length) return;
  const mesh = ogMesh(a, tris, ogCol(o.col)), grp = new THREE.Group();
  a.o.updateMatrix(); grp.matrixAutoUpdate = false; grp.matrix.copy(a.o.matrix);
  grp.add(mesh); ogRoot(a.o.parent).add(grp);
  // per face: its unit normal as the game shifts it, (n >> 10) on a 4.12 normal = floor(n * 4)
  const N = tris.map(t => {
    const p = t.p, ux = p[3] - p[0], uy = p[4] - p[1], uz = p[5] - p[2], vx = p[6] - p[0], vy = p[7] - p[1], vz = p[8] - p[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1;
    return [Math.floor(nx / l * 4), Math.floor(ny / l * 4), Math.floor(nz / l * 4)];
  });
  const base = Float32Array.from(mesh.geometry.attributes.position.array);
  OG.fx.push({kind: 'shatter', grp, mesh, base, N, f: 0, vy: o.vy, sp: o.sp, g: o.g, dec: o.dec, yaw: a.o.rotation.y, ty: o.ty !== undefined ? o.ty : a.o.rotation.y, off: new THREE.Vector3()});
}
function ogShatterStep(x) {
  if (x.f >= 0x1D) return false;   // FUN_80028dac: the part's flags are cleared after frame 0x1D
  x.f++;
  x.vy += x.g; x.off.y += x.vy;
  x.sp = Math.max(0, x.sp + x.dec);
  x.off.x += Math.sin(x.ty) * x.sp; x.off.z += Math.cos(x.ty) * x.sp;   // away from the zombie's facing (forward is (-sin, -cos))
  const d = OG_SHAT[Math.min(x.f, 29)], P = x.mesh.geometry.attributes.position.array, b = x.base;
  // the offset in the actor's space (the group carries its turn): undo the turn for the travel
  const c = Math.cos(-x.yaw), s = Math.sin(-x.yaw), tx = x.off.x * c + x.off.z * s, tz = -x.off.x * s + x.off.z * c;
  for (let t = 0; t < x.N.length; t++) {
    const n = x.N[t];
    for (let v = 0; v < 3; v++) { const i = (t * 3 + v) * 3; P[i] = b[i] + n[0] * d + tx; P[i + 1] = b[i + 1] + n[1] * d + x.off.y; P[i + 2] = b[i + 2] + n[2] * d + tz; }
  }
  x.mesh.geometry.attributes.position.needsUpdate = true;
  return true;
}

// RE2 gib: the forearm with the hand pops up, turns to lie flat over 16 frames and bounces three times
// RE2 Parts_down 80028AD8 keeps the part's own drawing (lit, plus Model_color_plus when the em set flag 0x80 on it):
// the piece keeps the colours it was drawn with at the cut (DERIVED: RE2 re-lights it as it turns; was a flat 0.5 before
// 2026-11-01, improvised), and tint = {coordinate: [c0, c1]} applies 8002940C to those coordinates' faces
function ogGib(a, cs, pivotK, floorY, tint) {
  const tris = ogTris(a, cs); if (!tris.length) return;
  const m0 = actorCoordMat(a, pivotK), piv = [m0[9], m0[10], m0[11]];
  for (const t of tris) for (let v = 0; v < 3; v++) for (let i = 0; i < 3; i++) t.p[v * 3 + i] -= piv[i];
  const F = tint ? ogFv(a) : null;
  if (F && !OGW.on) for (const t of tris) { const tc = tint[a.meta.corners[t.i][3]]; if (tc) for (let v = 0; v < 3; v++) ogTintCorner(F, t.i + v, t.c, v * 3, t.c, v * 3, tc[0], tc[1]); }
  const mesh = ogMesh(a, tris, null);
  if (F && OGW.on) {   // smooth wounds: around the gib's own cut (its pivot), per tinted coordinate
    const C = a.meta.corners, W = {}, n = tris.length * 3, D = new Float32Array(n * 4).fill(1), Cc = new Float32Array(n * 3), Ce = new Float32Array(n * 3);
    tris.forEach((t, ti) => { for (let v = 0; v < 3; v++) {
      const c = C[t.i + v], k = c[3], tc = tint[k]; if (!tc) continue;
      const w = W[k] || (W[k] = ogWound(a, k, null, tc[0], tc[1], pivotK));
      ogWoundFill(D, Cc, Ce, ti * 3 + v, c[0], c[1], c[2], w);
    } });
    ogWoundAttrs(mesh.geometry, D, Cc, Ce); ogWndPatch(mesh.material);
  }
  // keep the piece's drawn turn: actor turn * the coordinate's rotation, around the pivot
  const R = new THREE.Matrix4().set(m0[0], m0[1], m0[2], 0, m0[3], m0[4], m0[5], 0, m0[6], m0[7], m0[8], 0, 0, 0, 0, 1);
  const Rinv = R.clone().invert();
  mesh.geometry.applyMatrix4(Rinv);   // into the coordinate's own frame (y along the limb)
  mesh.geometry.computeVertexNormals();
  const grp = new THREE.Group(); grp.add(mesh); ogRoot(a.o.parent).add(grp);
  const pos = ogCoordPos(a, pivotK), q0 = a.o.quaternion.clone().multiply(new THREE.Quaternion().setFromRotationMatrix(R));
  const yaw = a.o.rotation.y, q1 = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeRotationY(yaw).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2)));
  grp.position.copy(pos); grp.quaternion.copy(q0);
  // RotY(yaw + 0x800) (10, -200, 0): 10 a frame away from the facing, 200 up
  OG.fx.push({kind: 'gib', grp, pos, v: new THREE.Vector3(Math.sin(yaw) * 10, -200, Math.cos(yaw) * 10), g: 50, bounce: 3, spin: 15, q0, q1, floor: floorY - 40, life: 0, yaw});
}
function ogGibStep(x) {
  x.life++;
  if (x.bounce > 1) {
    x.pos.x += x.v.x; x.v.y += x.g; x.pos.y += x.v.y; x.pos.z += x.v.z;
    if (x.pos.y > x.floor) {
      x.bounce--; x.pos.y = x.floor; x.v.y = -x.v.y / 4; x.v.x /= 4; x.v.z /= 4;
      ogBlood(x.pos.clone(), 'splat', x.grp.parent, x.yaw);
    }
  }
  if (x.spin >= 0) { x.grp.quaternion.copy(x.q0).slerp(x.q1, 1 - x.spin / 16); x.spin--; }
  x.grp.position.copy(x.pos);
  return x.life < 30 * 60;   // lies for a minute
}

// blood: RE2's own sprites (mods/ots/gore, exported from CORE00.ESP bank 0 over TEX.TIM by tools/re2_esp_export.py) played
// from gore_fx.json's per-tick simulation of each layer (frame, s16 position integrated from the item velocities, 4.12
// scale), one tick per game frame; POLY_FT4 abr 0 = 0.5 background + 0.5 sprite, drawn here as 50 % alpha, screen
// aligned like RE2's quads. Measured (GORE_RESEARCH 0.6, FUN_8001d68c / FUN_8001d894 / FUN_80077924):
// - the position is plain world units added as is; without slot flag 0x400 world = RotY(yaw) pos + T (the zombie's yaw:
//   blood_spray, splat), with it world = M (pos + offset) + T in the bone's frame, re-read every tick under flag 0x800
//   (blood_big layers 1-8: M = the torso, offset = the head's local translation, so the head's place + torso turn * pos)
// - one texel = 16 * (EspId & 0xFFFF) / 4096 * scale / 4096 world units (the room camera cancels: SetGeomScreen(viewR >> 7))
// Derived: RE2 units taken 1:1 as Gun Survivor's; RE2's yaw mapped like the gib's (RotY(yaw + 0x800) x = away from the
// facing); ticks whose scale word is 0 are not drawn (my reading of a slot that has not loaded its scale yet). Falls back
// to point sprites while the json is missing.
const OG_FX = {kind: {spray: 'blood_spray', big: 'blood_big', splat: 'splat_0'}, json: null, tex: {}};
fetch('mods/ots/gore/gore_fx.json').then(r => r.ok ? r.json() : null).then(j => { OG_FX.json = j; }).catch(() => {});
function ogFxTex(file) {
  let t = OG_FX.tex[file];
  if (!t) { t = OG_FX.tex[file] = new THREE.TextureLoader().load('mods/ots/gore/' + file); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; }
  return t;
}
// a: the actor whose torso (coordinate 1) carries the bone-frame layers, from its head (coordinate 2)
function ogBlood(p, kind, par, yaw, a) {
  const e = OG_FX.json && OG_FX.json.effects[OG_FX.kind[kind]];
  if (!e) return ogBloodPts(p, kind, par);
  const L = [];
  for (const ly of e.layers) {
    if (!ly.ticks || !ly.ticks.length) continue;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({transparent: true, opacity: 0.5, depthWrite: false, alphaTest: 0.01}));
    sp.visible = false; sp.frustumCulled = false; ogRoot(par).add(sp);
    L.push({sp, ticks: ly.ticks, bone: !!a && ly.items.some(it => it.flags & 0x400)});
  }
  // RotY(theta) with theta = yaw + 90 deg in this mapping: x -> (-sin, -cos) (the facing), z -> (cos, -sin)
  const y = yaw || 0;
  OG.fx.push({kind: 'blood', e, L, a, p: p.clone(), tx: 16 * (parseInt(e.esp_id, 16) & 0xFFFF) / 4096, s: Math.sin(y), c: Math.cos(y), f: 0});
}
function ogBloodStep(x) {
  if (!x.L) return ogBloodPtsStep(x);
  let live = false, R = null, H = null;
  for (const l of x.L) {
    const t = l.ticks[x.f];
    if (!t) { l.sp.visible = false; continue; }
    live = true;
    const ff = t.frame != null && x.e.frame_files[t.frame];
    if (!ff || !t.scale[0]) { l.sp.visible = false; continue; }
    const m = l.sp.material, tex = ogFxTex(ff.file);
    if (m.map !== tex) { m.map = tex; m.needsUpdate = true; }
    const [lx, ly, lz] = t.pos;
    if (l.bone && x.a.o.parent) {
      if (!R) {
        const m1 = actorCoordMat(x.a, 1), m2 = actorCoordMat(x.a, 2); x.a.o.updateMatrix();
        R = new THREE.Matrix4().set(m1[0], m1[1], m1[2], 0, m1[3], m1[4], m1[5], 0, m1[6], m1[7], m1[8], 0, 0, 0, 0, 1);
        H = new THREE.Vector3(m2[9], m2[10], m2[11]);
      }
      l.sp.position.set(lx, ly, lz).applyMatrix4(R).add(H).applyMatrix4(x.a.o.matrix);
    } else l.sp.position.set(x.p.x - x.s * lx + x.c * lz, x.p.y + ly, x.p.z - x.c * lx - x.s * lz);
    const k = x.tx / 4096;
    l.sp.scale.set(ff.w * k * t.scale[0], ff.h * k * t.scale[1], 1);
    l.sp.visible = true;
  }
  x.f++;
  return live;
}
// the point-sprite stand-in (no gore_fx.json)
function ogBloodPts(p, kind, par) {
  const n = kind === 'splat' ? 10 : kind === 'big' ? 60 : 30, g = new THREE.BufferGeometry(), P = new Float32Array(n * 3), V = [];
  for (let i = 0; i < n; i++) {
    P.set([p.x, p.y, p.z], i * 3);
    const a = Math.random() * Math.PI * 2, s = (kind === 'splat' ? 20 : 40) + Math.random() * (kind === 'big' ? 120 : 70);
    V.push([Math.cos(a) * s, kind === 'splat' ? -Math.random() * 30 : -60 - Math.random() * 140, Math.sin(a) * s]);
  }
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  const m = new THREE.PointsMaterial({color: 0x6a0a08, size: kind === 'splat' ? 30 : 45, sizeAttenuation: true, transparent: true, opacity: 0.95, depthWrite: false});
  const pts = new THREE.Points(g, m); pts.frustumCulled = false;
  ogRoot(par).add(pts);
  OG.fx.push({kind: 'blood', pts, V, f: 0, n: kind === 'splat' ? 12 : 20});
}
function ogBloodPtsStep(x) {
  const P = x.pts.geometry.attributes.position.array;
  for (let i = 0; i < x.V.length; i++) { const v = x.V[i]; v[1] += 18; P[i * 3] += v[0]; P[i * 3 + 1] += v[1]; P[i * 3 + 2] += v[2]; }
  x.pts.geometry.attributes.position.needsUpdate = true;
  x.pts.material.opacity = Math.max(0, 1 - x.f / x.n);
  return ++x.f < x.n;
}

// Blood on the walls and floor behind a hit (NOT THE GAME, neither RE2 nor Gun Survivor paints them). From the struck
// box's coordinate along the shot (camera -> hit point), the first room face within OG_DECAL.reach is painted with one of
// RE2's own splat frames (CORE00.ESP bank 0, CLUT row 0 = red: splat_0_08..11, blood_big_10 / 11), on the face's plane,
// turned at random. DERIVED: reach 1500 (about 1.5 m), the size 312 units = RE2's 40-texel splat at scale 1.0
// (16 * 2000 / 4096 units a texel) x 0.75..1.25, x 1.4 and a second splat 8 degrees off the line for the shotgun /
// magnums, x 1.5 and one more for a head-box hit, opacity 0.9 (RE2 blends its sprites 50 %), at most 32 a room (the
// oldest fades over 30 game frames), cleared with the room. The decals sit in the gvmFxm group (ogRoot: never a ray
// target, never hidden by fpsMarkers), cast and take no shadow, and read the OT stencil (catalog_view.js otlMark /
// otlActors) without writing it: they pass everywhere except on an actor's pixels (stencil 2: (s & 6) != 2), so a face
// the room OT draws under an actor never paints blood over him. Not the room faces' own test ((s & 2) == 0): in 7/0 the
// wall plaque and brick walls are ot 2 sections coplanar with an ot 0 face (stencil 6 there), the ray often returns the
// ot 0 twin first and that test then hid the whole splat. polygonOffset keeps them off the face (no z-fighting).
const OG_DECAL = {reach: 1500, size: 312, max: 32, fade: 30, files: ['splat_0_08.png', 'splat_0_09.png', 'splat_0_10.png', 'splat_0_11.png', 'blood_big_10.png', 'blood_big_11.png'],
  list: [], ray: new THREE.Raycaster(), geo: null};
function ogDecalHit(a, ci, head) {
  if (typeof bcTargets !== 'function' || typeof camera === 'undefined') return;   // with gore off too (blood, not gore)
  const par = a.o.parent; if (!par) return;
  par.updateMatrixWorld();
  const pw = par.localToWorld(ogCoordPos(a, ci)), dir = pw.clone().sub(camera.position).normalize();
  const big = GVM.B && [4, 5, 6].includes(GVM.B.wpn);
  const actorMesh = new Set((typeof evActors !== 'undefined' ? evActors : []).map(x => x.mesh));
  const room = bcTargets().filter(o => !actorMesh.has(o) && !(o.parent && actorMesh.has(o.parent)) && !(o.userData && o.userData.otlActor));
  const shots = [[dir, 1]];
  if (big) shots.push([dir.clone().applyAxisAngle(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(), 8 * Math.PI / 180), 0.8]);
  if (head) shots.push([dir.clone().applyAxisAngle(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(), 12 * Math.PI / 180), 0.9]);
  for (const [d, k] of shots) {
    const R = OG_DECAL.ray; R.set(pw, d); R.near = 0; R.far = OG_DECAL.reach;
    // a broken window pane is an opening, not a surface (glassbreak.js gbBrokenFace): the splat goes past it
    const hit = R.intersectObjects(room, false).find(x => x.face && !(typeof gbBrokenFace === 'function' && gbBrokenFace(x)));
    if (!hit) continue;
    const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    if (n.dot(d) > 0) n.negate();
    const s = OG_DECAL.size * (0.75 + Math.random() * 0.5) * (big ? 1.4 : 1) * (head ? 1.5 : 1) * k;
    ogDecal(par, hit.point, n, s, typeof gbPaneTag === 'function' ? gbPaneTag(hit) : null);
  }
}
function ogDecal(par, p, n, s, gb) {   // gb: 'ROOM|pane' it was painted on (glassbreak.js gbPaneTag), else null
  if (!OG_DECAL.geo) OG_DECAL.geo = new THREE.PlaneGeometry(1, 1);
  const f = OG_DECAL.files[(Math.random() * OG_DECAL.files.length) | 0];
  const M = new THREE.MeshBasicMaterial({map: ogFxTex(f), transparent: true, opacity: 0.9, alphaTest: 0.05, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4});
  M.userData.otl = 1;   // otlSweep leaves it as set here
  M.stencilWrite = true; M.stencilWriteMask = 0; M.stencilRef = 2; M.stencilFunc = THREE.NotEqualStencilFunc; M.stencilFuncMask = 6;
  M.stencilFail = M.stencilZFail = M.stencilZPass = THREE.KeepStencilOp;
  const m = new THREE.Mesh(OG_DECAL.geo, M);
  m.castShadow = m.receiveShadow = false; m.frustumCulled = false; m.userData.ogDecal = true;
  m.renderOrder = 3.5;   // after the room's light overlays (fps.js window / candle light, 3), as the pools (dropshadow.js DSH_RO)
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.random() * Math.PI * 2));
  const W = new THREE.Matrix4().compose(p.clone().addScaledVector(n, 1), q, new THREE.Vector3(s, s, s));
  const root = ogRoot(par); root.updateMatrixWorld();
  m.matrixAutoUpdate = false; m.matrix.copy(root.matrixWorld).invert().multiply(W);
  root.add(m);
  OG_DECAL.list.push({m, fade: -1, gb: gb || null});
  const live = OG_DECAL.list.filter(x => x.fade < 0);
  if (live.length > OG_DECAL.max) live[0].fade = OG_DECAL.fade;
}
function ogDecalStep() {
  OG_DECAL.list = OG_DECAL.list.filter(x => {
    if (x.fade < 0) return true;
    x.m.material.opacity = 0.9 * x.fade / OG_DECAL.fade;
    if (--x.fade > 0) return true;
    ogDecalDrop(x); return false;
  });
}
function ogDecalDrop(x) { if (x.m.parent) x.m.parent.remove(x.m); x.m.material.dispose(); }
function ogDecalClear() { for (const x of OG_DECAL.list) ogDecalDrop(x); OG_DECAL.list = []; }
// NOT THE GAME: a window pane broke (glassbreak.js gbShot): the splats painted on its glass go at once, with the glass
function ogDecalPane(tag) { OG_DECAL.list = OG_DECAL.list.filter(x => { if (!x.gb || x.gb !== tag) return true; ogDecalDrop(x); return false; }); }

function ogRun(st) {
  const a = st.a, s = GVM.B.actors[st.k]; if (!a.o.visible || !s) return false;
  for (const p of st.pend.splice(0)) {
    if (typeof p === 'object') { ogRe2Run(st, a, s, p); continue; }
    if (p === 'head') {
      const neck = ogCoordPos(a, OG_HEAD);
      ogCap(st, 1, OG_HEAD, new Set([OG_HEAD]));
      ogShatter(a, new Set([OG_HEAD]), {col: 0x101040, vy: -100, sp: 400, g: 10, dec: -50});
      st.hide.add(OG_HEAD);
      ogBlood(neck, 'spray', a.o.parent, a.o.rotation.y); ogBlood(neck, 'big', a.o.parent, a.o.rotation.y, a);
      ogSnd(2);
    } else if (p.startsWith('arm')) {
      const L = OG_ARM[+p[3]];
      ogCap(st, L[0], L[1], new Set([L[1], L[2]]));
      ogGib(a, new Set([L[1], L[2]]), L[1], s.y);
      st.hide.add(L[1]); st.hide.add(L[2]);
      ogBlood(ogCoordPos(a, L[1]), 'spray', a.o.parent, a.o.rotation.y);
      ogSnd(9);
    } else if (p.startsWith('leg')) {
      const L = OG_LEG[+p[3]], cs = new Set([L[2]]);
      if (Math.random() < 0.5) cs.add(L[1]);   // 0x80107438: 50 % the thigh too
      if (cs.has(L[1])) ogCap(st, L[0], L[1], cs); else ogCap(st, L[1], L[2], cs);
      ogShatter(a, cs, {col: 0x10104F, vy: -10, sp: 0, g: 10, dec: 0});
      for (const c of cs) st.hide.add(c);
      ogBlood(ogCoordPos(a, L[2]), 'spray', a.o.parent, a.o.rotation.y);
      ogSnd(2); ogSnd('c');
    }
  }
  const H = a.gvmHide || (a.gvmHide = new Set()); for (const c of st.hide) H.add(c);
  return true;
}

function ogTick() {
  requestAnimationFrame(ogTick);
  if (typeof GVM === 'undefined' || !GVM.on) { if (OG.fx.length || OG_DECAL.list.length) ogClear(); return; }
  for (const st of OG.acts.values()) {
    if (st.pend.length) ogRun(st);
    if (st.caps) for (const c of st.caps) { c.visible = st.a.o.visible; const f = c.userData.ogMats; if (f) { const M = f(); if (M && c.material !== M) c.material = M; } }
    ogWoundSync(st);
  }
  for (; OG.need > 0; OG.need--) {
    if (OG_DECAL.list.length) ogDecalStep();
    for (const st of OG.acts.values()) { if (st.s239 > 0) st.s239--; if (st.re2fx) st.re2fx = st.re2fx.filter(f => f(st)); }
    if (ESPVM.slots.length) espTick();
    // (an effect started inside a step - the gib's floor splat, ogGibStep -> ogBlood - lands in the fresh OG.fx and is
    // kept: pushed onto the array being filtered it was lost, never played and its sprites never removed)
    const cur = OG.fx; OG.fx = [];
    const kept = cur.filter(x => {
      const keep = x.kind === 'shatter' ? ogShatterStep(x) : x.kind === 'gib' ? ogGibStep(x) : x.kind === 'lower' ? ogLowerStep(x) : ogBloodStep(x);
      if (!keep) ogDrop(x);
      return keep;
    });
    OG.fx = kept.concat(OG.fx);
  }
}
// Stump caps: the OLD rules only (OG.rules 'old'). Audit 2026-11-01 (research/re2gore/STUMPS.md): every cap below is
// improvised - the RE2 path no longer calls ogCap (RE2 draws no cap anywhere; ogSwap does its obj 15 / 16 swaps).
// Stump caps. RE2's only cut-surface mesh is the arm stump (em10 MD1 obj 15, swapped onto the upper arm when the forearm
// goes: a flesh ring around a bone, its own wound strip at TIM u 106..125 v 175..250; tools/re2_stump_export.py ->
// mods/ots/gore/stumps.json + stump_arm.png, GORE_RESEARCH 0.7). RE2's neck "stump" (obj 16) is the torso reshaped
// with shirt texture, and the magnum burst only tints the torso; RE4's lost-head model (em10HeadSet mot[3]) is not on
// this disk. So every cap here is RE2's arm stump: DERIVED for the neck, the knee and the hip, and for the arm too in
// its size and place - the ring's cap-space corners ((p - centre) . e1, . e2, . axis) / radius are laid on the cut of
// the Gun Survivor mesh: centre = the removed child coordinate's pivot in the parent's frame plus the mean offset of
// the child piece's vertices near it, axis = parent origin -> pivot, radius = 0.85 quantile of those vertices' distance
// from the axis. The cap rides the parent coordinate as drawn each frame (onBeforeRender), so it follows the clip.
const OG_STUMP = {json: null, tex: null};
fetch('mods/ots/gore/stumps.json').then(r => r.ok ? r.json() : null).then(j => { OG_STUMP.json = j; }).catch(() => {});
function ogCoordM4(m) { return new THREE.Matrix4().set(m[0], m[1], m[2], m[9], m[3], m[4], m[5], m[10], m[6], m[7], m[8], m[11], 0, 0, 0, 1); }
function ogCap(st, parK, childK, cutCs) {
  const J = OG_STUMP.json && OG_STUMP.json.stumps && OG_STUMP.json.stumps.arm, a = st.a; if (!J) return;
  const Mp = ogCoordM4(actorCoordMat(a, parK)), Mpi = Mp.clone().invert(), mc = actorCoordMat(a, childK);
  const P = new THREE.Vector3(mc[9], mc[10], mc[11]).applyMatrix4(Mpi);   // the joint in the parent's frame
  const ax = P.clone(); if (ax.lengthSq() < 1) ax.set(0, -1, 0); ax.normalize();
  // the removed piece's vertices near the joint: their spread across the axis is the cut's size
  const V = [];
  for (const t of ogTris(a, cutCs)) for (let i = 0; i < 9; i += 3) V.push(new THREE.Vector3(t.p[i], t.p[i + 1], t.p[i + 2]).applyMatrix4(Mpi).sub(P));
  let tmax = 1; for (const v of V) tmax = Math.max(tmax, v.dot(ax));
  const near = V.filter(v => Math.abs(v.dot(ax)) < 0.25 * tmax).map(v => v.sub(ax.clone().multiplyScalar(v.dot(ax))));
  const c = new THREE.Vector3(); near.forEach(v => c.add(v)); if (near.length) c.divideScalar(near.length);
  const D = near.map(v => v.distanceTo(c)).sort((x, y) => x - y), r = D.length ? D[Math.floor(D.length * 0.85)] : 60;
  const e1 = new THREE.Vector3(1, 0, 0); if (Math.abs(e1.dot(ax)) > 0.9) e1.set(0, 0, 1);
  e1.sub(ax.clone().multiplyScalar(e1.dot(ax))).normalize();
  const e2 = new THREE.Vector3().crossVectors(ax, e1), o = P.clone().add(c);
  const pos = [], uv = [];
  for (const f of J.faces) {
    const idx = f.cap.length === 4 ? [0, 1, 2, 1, 3, 2] : [0, 1, 2];   // PSX quad corners 0 1 2 3 = triangles 012, 132
    for (const i of idx) {
      const q = f.cap[i];
      pos.push(o.x + (q[0] * e1.x + q[1] * e2.x + q[2] * ax.x) * r, o.y + (q[0] * e1.y + q[1] * e2.y + q[2] * ax.y) * r, o.z + (q[0] * e1.z + q[1] * e2.z + q[2] * ax.z) * r);
      uv.push(f.uv[i][0], 1 - f.uv[i][1]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (!OG_STUMP.tex) { const t = OG_STUMP.tex = new THREE.TextureLoader().load('mods/ots/gore/' + J.png); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; }
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pos.length).fill(1), 3)); ogNormals(g);
  const own = ogOwnMat(new THREE.MeshBasicMaterial({map: OG_STUMP.tex, side: THREE.DoubleSide, color: 0xc8c8c8}));
  const m = new THREE.Mesh(g, own.basic);
  m.frustumCulled = false; m.matrixAutoUpdate = false; m.userData.ogCap = {parK, r, childK};
  m.userData.ogMats = () => ogPickMat(a, own); m.userData.ogOwn = [own];
  m.onBeforeRender = () => { a.o.updateMatrixWorld(); m.matrixWorld.multiplyMatrices(a.o.matrixWorld, ogCoordM4(actorCoordMat(a, parK))); };
  ogRoot(a.o.parent).add(m);
  (st.caps || (st.caps = [])).push(m);
}
function ogCapDrop(st) {
  ogTintDrop(st); st.re2fx = null;
  if (st.fire) { for (const sl of st.fire) if (sl) espKillSlot(sl); st.fire = null; }
  if (!st.caps) return;
  // (a swap's materials are [the actor's own, its RE2 one]: only the piece's own are disposed; m.material.dispose()
  // threw on that array and stopped the drop half way)
  for (const m of st.caps) { if (m.parent) m.parent.remove(m); m.geometry.dispose(); for (const o of m.userData.ogOwn || []) ogOwnDispose(o); }
  st.caps = null;
}
function ogDrop(x) {
  const o = x.grp || x.pts; if (o && o.parent) o.parent.remove(o);
  if (x.mesh) x.mesh.geometry.dispose();
  if (x.pts) { x.pts.geometry.dispose(); x.pts.material.dispose(); }
  if (x.L) for (const l of x.L) { if (l.sp.parent) l.sp.parent.remove(l.sp); l.sp.material.dispose(); }
}
function ogClear() { espClear(); ESPVM.root = null; ogDecalClear(); for (const x of OG.fx) ogDrop(x); OG.fx = []; for (const st of OG.acts.values()) ogCapDrop(st); OG.acts.clear(); }
requestAnimationFrame(ogTick);

// ---------------------------------------------------------------------------------------------------------------------
// RE2 rules (OG.rules 're2', 2026-11-01). The worker (otsgore_w.js goreRe2) decides each hit's outcome from RE2 retail's
// em10 damage / die tables and rolls (Survivor's own hit code still decides WHAT was hit); here each outcome plays the
// routine RE2 runs for it, with its Esp_call effects (otsgore_esp.js, RE2's effect VM), part shatters, gibs, tints and
// sounds. Sources: research/re2gore SHOTGUN.md (head burst 801092C4, split 801066FC, leg off 80107438, blow-back
// 80109610, blow-apart 80108BEC, arm loss Em10_Damage 80104F40), ESP_SYSTEM.md, PISTOL_CRIT.md.
// RE2 part -> Survivor coordinate: 0 (torso, the matrix +0x48 every zombie effect rides) -> 1; 8 head -> 2; 3 the hit
// leg's shin -> OG_LEG[side][2]; 5 / 6 the other thigh / shin -> OG_LEG[1 - side][1, 2]; 9 / 12 arms -> OG_ARM.
// DERIVED (not in either game): the yaw mapping (RE2 RotY(yaw) x = the facing, as ogBlood: three rotation.y + 90 deg);
// the effects' floor = the zombie's y; the split's lower half is a rigid snapshot of the pose (RE2 8010B7D4 walks its own
// leg object with the em's clip: Survivor has no such clip), sliding by RE2's walk numbers then tipping over 16 frames.
function ogEspYaw(r) { return Math.round((r + Math.PI / 2) * 2048 / Math.PI) & 0xFFF; }
// FUN_800154AC: the yaw that faces from the zombie to the player (RotY(yaw) x = toward the player)
function ogToward(dc) { return Math.round(Math.atan2(-(dc.pz - dc.zz), dc.px - dc.zx) * 2048 / Math.PI) & 0xFFF; }
// a bone's world matrix in the actor parent's space: rotation of coordinate k, translation of coordinate tk (default k)
function ogM(a, k, tk) {
  return () => {
    if (!a.o.parent) return null;
    const m = actorCoordMat(a, k), t = tk == null ? m : actorCoordMat(a, tk); a.o.updateMatrix();
    const e = a.o.matrix.elements, R = new Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) R[i * 3 + j] = e[i] * m[j] + e[4 + i] * m[3 + j] + e[8 + i] * m[6 + j];
    return {R, T: [0, 1, 2].map(i => e[i] * t[9] + e[4 + i] * t[10] + e[8 + i] * t[11] + e[12 + i])};
  };
}
function ogEsp(a, id, yaw, k, off, tk) {
  ESPVM.root = ogRoot(a.o.parent);
  return espCall(id >>> 0, yaw, ogM(a, k, tk), off || null, a.o.position.y);
}
function rr() { return espRand(); }   // RE2 has one rand (FUN_80015FE8) for the em code and the effects
// Snd_se_enem behind the em's +0x239 gate: 0xC / 0xD at most once per 150 frames per zombie
function ogSnd150(st, n) { if (st.s239 > 0) return; st.s239 = 0x96; ogSnd(n); }
['b', 'd'].forEach(n => ogSnd(n));

function ogRe2Hit(st, h, ci) {
  const dc = h.re2;
  if (dc.arm && !st.armOff[0] && !st.armOff[1]) {
    const as = OG_ARM.findIndex(l => l.includes(ci));
    if (as >= 0) { st.armOff[as] = true; st.pend.push({re2: 'arm', side: as, dc}); }
  }
  const o = dc.out; if (!o) return;
  if (o === 'head' || o === 'apart') { if (st.head) return; st.head = true; }
  else if (o === 'leg' || o === 'split') { if (st.leg) return; st.leg = true; }
  else if (o === 'blowback') { if (st.bb) return; st.bb = true; }
  let side = OG_LEG.findIndex(l => l.indexOf(ci) > 0); if (side < 0) side = rr() & 1;
  st.pend.push({re2: o, dc, side});
}

// Model_color_plus 8002940C(part, c0 = +0x98, c1 = +0x9C), called by the model draw 80027434 for every part whose flags
// have 0x80, each frame AFTER 80027BEC / 80027DBC built and lit the part's packets (culled faces too). It walks ALL the
// part's triangle packets (GT3, 0x28 B) then ALL its quad packets (GT4, 0x34 B), corners in the MD1 prim order:
//   triangle: rgb1 = c0;                 rgb2 = (rgb2 + c1) >> 1 per byte;  rgb0 kept
//   quad:     rgb3 = c0;  rgb1 = (rgb1 + c0) >> 1;  rgb2 = (rgb2 + c1) >> 1;  rgb0 kept
// (bytes r, g, b = c & 0xFF, c >> 8, c >> 16; 0x80 = the GPU's neutral, so c0 = 0x40 is a dark red corner).
// Survivor's export keeps no face type and emits a triangle as source corners (0, 2, 1), a quad as (0, 2, 1), (1, 2, 3)
// (re-tyrant/export_all.py), so the source corner of emitted corner e comes from the face table mods/ots/facev.json
// (tools/sv_facev.py, read from the HMD: guessing quads from corner pairs mis-counts 12 of 13 models). Every face of
// these models is rigid, so "the part" = every face on that coordinate, as in RE2. Colours as the actor's: byte / 128.
const OG_FV = {json: null};
fetch('mods/ots/facev.json').then(r => r.ok ? r.json() : null).then(j => { OG_FV.json = j; }).catch(() => {});
const OG_SRC3 = [0, 2, 1], OG_SRC4 = [0, 2, 1, 1, 2, 3];
// per emitted corner: (nv << 4) | source corner; null when the model has no table (then no tint is drawn: logged)
function ogFv(a) {
  const d = a.meta; if (d._ogFv !== undefined) return d._ogFv;
  const t = OG_FV.json && OG_FV.json[d.id]; if (!OG_FV.json) return null;   // not loaded yet: try again next frame
  if (!t) { OG.err = 'facev: no face table for ' + d.id; return (d._ogFv = null); }
  const F = new Uint8Array(d.corners.length); let i = 0;
  for (const ch of t) {
    if (ch === '3') { for (let e = 0; e < 3; e++) F[i + e] = 0x30 | OG_SRC3[e]; i += 3; }
    else { for (let e = 0; e < 6; e++) F[i + e] = 0x40 | OG_SRC4[e]; i += 6; }
  }
  if (i !== d.corners.length) { OG.err = 'facev: ' + d.id + ' table covers ' + i + ' of ' + d.corners.length + ' corners'; return (d._ogFv = null); }
  return (d._ogFv = F);
}
// one emitted corner e: read its lit colour from S[so..], write the tinted one to D[dO..]
const OG_TC = new Map();   // a colour word as the actor's vertex colour (byte / 128), one triple per word
function ogTc(c) { let v = OG_TC.get(c); if (!v) OG_TC.set(c, v = new Float32Array([(c & 0xFF) / 128, ((c >> 8) & 0xFF) / 128, ((c >> 16) & 0xFF) / 128])); return v; }
function ogTintCorner(F, e, S, so, D, dO, c0, c1) {
  const nv = F[e] >> 4, k = F[e] & 15;
  const C0 = ogTc(c0), C1 = ogTc(c1);
  for (let j = 0; j < 3; j++) {
    const s = S[so + j];
    if (nv === 3) D[dO + j] = k === 1 ? C0[j] : k === 2 ? (s + C1[j]) / 2 : s;
    else D[dO + j] = k === 3 ? C0[j] : k === 1 ? (s + C0[j]) / 2 : k === 2 ? (s + C1[j]) / 2 : s;
  }
}
function ogTint(st, k, c0, c1) {
  if (!st.a.mesh.geometry.attributes.color) return;
  (st.tint || (st.tint = new Map())).set(k, [c0, c1]); st.tintClean = false;
  ogTintHook(st);
}
// the part's own colour +0x70 (0x808080 at load, exe 80027434 hands it to 80027BEC / 80027DBC as the packets' RGBC, so
// the GTE's NCCT lights the face times c / 0x80): the burn 8010640C darkens ten parts with it. Here the coordinate's
// drawn colours times c / 0x80 per byte, before the tint (RE2 lights with +0x70 first, 8002940C overwrites after);
// DERIVED: the pre-lit faces (no GTE lighting in Survivor) are scaled the same
function ogMul(st, k, c) {
  if (!st.a.mesh.geometry.attributes.color) return;
  (st.mul || (st.mul = new Map())).set(k, [(c & 0xFF) / 128, ((c >> 8) & 0xFF) / 128, ((c >> 16) & 0xFF) / 128]); st.tintClean = false;
  ogTintHook(st);
}
function ogTintHook(st) {
  const a = st.a, col = a.mesh.geometry.attributes.color;
  if (!st.tintBase) st.tintBase = Float32Array.from(col.array);   // the pre-lit faces' own colours (never re-lit)
  if (!a._ogPost) { const prev = a.postPose; a._ogPost = {prev, st}; a.postPose = (x) => { if (prev) prev(x); ogTintApply(st, true); }; }
  ogTintApply(st, false);
}
// fresh: called right after actorPose re-lit the lit faces (snapshot them); else (a new tint between poses) from the
// last snapshot, so a second tint / colour in one frame never compounds on the first
function ogTintApply(st, fresh) {
  const a = st.a, C = a.meta.corners, col = a.mesh.geometry.attributes.color; if (!col || (!st.tint && !st.mul)) return;
  const F = ogFv(a); if (!F && st.tint) return;
  const A = col.array, B = st.tintBase;
  if (!st.litSnap || st.litSnap.length !== A.length) { st.litSnap = new Float32Array(A.length); fresh = true; }
  if (fresh) st.litSnap.set(A);
  if (OGW.on && !st.mul && st.tintClean) return;   // smooth wounds, no multiply: the pose's own colours stand
  const L = st.litSnap, tc = !OGW.on;
  for (let i = 0; i < C.length; i++) {
    const k = C[i][3], m = st.mul && st.mul.get(k), t = st.tint && st.tint.get(k);
    if (!m && !t) continue;
    const src = (C[i][14] & 1) ? L : B;   // lit faces are re-lit every frame (actorGteLight), pre-lit ones are not
    for (let j = 0; j < 3; j++) A[i * 3 + j] = src[i * 3 + j] * (m ? m[j] : 1);
    if (t && tc) ogTintCorner(F, i, A, i * 3, A, i * 3, t[0], t[1]);
  }
  st.tintClean = OGW.on && !st.mul;
  col.needsUpdate = true;
}
function ogTintDrop(st) {
  const a = st.a; if (!a || !a._ogPost || a._ogPost.st !== st) return;
  a.postPose = a._ogPost.prev; a._ogPost = null;
  const col = a.mesh.geometry.attributes.color;
  if (col && st.tintBase && st.tintBase.length === col.array.length) { col.array.set(st.tintBase); col.needsUpdate = true; }
  st.tint = null; st.mul = null; st.tintBase = null; st.litSnap = null; st.wndSig = -1;
  ogWoundOff(a.mesh.geometry);
}

// Smooth wounds (OGW above). Per corner, static: the vector from the wound to the corner in the corner's OWN coordinate
// frame over the radius (attribute ogwd.xyz; w = 1 - strength, so a mesh without the attribute reads (0,0,0,1) = none)
// and c0 / c1 (ogwc / ogwe). A rigid part's model-space position is affine in its local one, so the interpolated vector
// is exact at every pixel and needs no per-frame work: the wound rides the pose.
// a: the actor; k: the tinted coordinate; cut: the removed coordinates (or null); pivotK: a gib's pivot (the wound there)
function ogWound(a, k, cut, c0, c1, pivotK) {
  const P = a.meta.parents || [], C = a.meta.corners, Mi = ogCoordM4(actorCoordMat(a, k)).invert(), cs = [];
  const at = c => { const m = actorCoordMat(a, c); cs.push(new THREE.Vector3(m[9], m[10], m[11]).applyMatrix4(Mi)); };
  if (pivotK !== undefined) { if (pivotK === k) cs.push(new THREE.Vector3()); else at(pivotK); }
  else if (cut) {
    for (const c of cut) if (P[c] === k) at(c);
    if (P[k] >= 0 && cut.has(P[k])) cs.push(new THREE.Vector3());
  }
  const pts = []; for (const c of C) if (c[3] === k) pts.push(c);
  let scale = 0.8;
  if (!cs.length) {   // no cut on this part: its centre
    const v = new THREE.Vector3(); for (const c of pts) v.set(v.x + c[0], v.y + c[1], v.z + c[2]);
    cs.push(v.multiplyScalar(1 / Math.max(1, pts.length))); scale = 1;
  }
  let R = 0;
  for (const c of pts) { let d = Infinity; for (const o of cs) d = Math.min(d, Math.hypot(c[0] - o.x, c[1] - o.y, c[2] - o.z)); if (d > R) R = d; }
  return {cs, R: Math.max(1, R * scale), c0: ogTc(c0), c1: ogTc(c1)};
}
function ogWoundFill(D, Cc, Ce, i, x, y, z, w) {
  let best = Infinity, bx = 0, by = 0, bz = 0;
  for (const o of w.cs) {
    const dx = (x - o.x) / w.R, dy = (y - o.y) / w.R, dz = (z - o.z) / w.R, d = dx * dx + dy * dy + dz * dz;
    if (d < best) { best = d; bx = dx; by = dy; bz = dz; }
  }
  D[i * 4] = bx; D[i * 4 + 1] = by; D[i * 4 + 2] = bz; D[i * 4 + 3] = 0;
  Cc.set(w.c0, i * 3); Ce.set(w.c1, i * 3);
}
function ogWoundAttrs(g, D, Cc, Ce) {
  const set = (n, A, s) => { const at = g.attributes[n]; if (at && at.array.length === A.length) { at.array.set(A); at.needsUpdate = true; } else g.setAttribute(n, new THREE.BufferAttribute(A, s)); };
  set('ogwd', D, 4); set('ogwc', Cc, 3); set('ogwe', Ce, 3);
}
function ogWoundOff(g) { const at = g && g.attributes.ogwd; if (at) { at.array.fill(1); at.needsUpdate = true; } }
// per frame from ogTick: rebuild when the tint, the cuts, the swaps or the option changed
function ogWoundSync(st) {
  const a = st.a, g = a.mesh.geometry, C = a.meta.corners;
  const sig = (OGW.on ? 1 : 0) + (st.tint ? st.tint.size : 0) * 2 + st.hide.size * 64 + (st.caps ? st.caps.length : 0) * 4096;
  if (OGW.on && st.wndOn) {   // the materials may be swapped (enhanced lighting): patch whatever is drawn now
    ogWndPatch(a.mesh.material);
    if (st.caps) for (const m of st.caps) if (m.userData.ogSwap && m.userData.ogSwap.tint) for (const M of m.material) ogWndPatch(M);
  }
  if (sig === st.wndSig) return;
  st.wndSig = sig; st.wndOn = false;
  const F = st.tint && st.tint.size ? ogFv(a) : null;
  if (OGW.on && st.tint && st.tint.size && !F && !OG_FV.json) st.wndSig = -1;   // the face table is still loading
  if (OGW.on && F) {
    const n = C.length, D = new Float32Array(n * 4).fill(1), Cc = new Float32Array(n * 3), Ce = new Float32Array(n * 3);
    for (const [k, t] of st.tint) { const w = ogWound(a, k, st.hide, t[0], t[1]); for (let i = 0; i < n; i++) if (C[i][3] === k) ogWoundFill(D, Cc, Ce, i, C[i][0], C[i][1], C[i][2], w); }
    ogWoundAttrs(g, D, Cc, Ce); st.wndOn = true;
  } else ogWoundOff(g);
  if (st.caps) for (const m of st.caps) {
    const s = m.userData.ogSwap; if (!s || !s.tint) continue;
    if (!OGW.on) { ogWoundOff(m.geometry); continue; }
    const n = s.CC.length, D = new Float32Array(n * 4).fill(1), Cc = new Float32Array(n * 3), Ce = new Float32Array(n * 3);
    const w = ogWoundCC(a, s, st.hide);
    for (let i = 0; i < n; i++) { const c = s.CC[i].c; ogWoundFill(D, Cc, Ce, i, c[0], c[1], c[2], w); }
    ogWoundAttrs(m.geometry, D, Cc, Ce); st.wndOn = true;
  }
}
// a swap's wound: its own vertices (RE2's object in the coordinate's frame) against the same cuts
function ogWoundCC(a, s, cut) {
  const P = a.meta.parents || [], k = s.ks, Mi = ogCoordM4(actorCoordMat(a, k)).invert(), cs = [];
  for (const c of cut) if (c !== k && P[c] === k) { const m = actorCoordMat(a, c); cs.push(new THREE.Vector3(m[9], m[10], m[11]).applyMatrix4(Mi)); }
  if (P[k] >= 0 && cut.has(P[k])) cs.push(new THREE.Vector3());
  let scale = 0.8;
  if (!cs.length) { const v = new THREE.Vector3(); for (const q of s.CC) v.set(v.x + q.c[0], v.y + q.c[1], v.z + q.c[2]); cs.push(v.multiplyScalar(1 / Math.max(1, s.CC.length))); scale = 1; }
  let R = 0;
  for (const q of s.CC) { let d = Infinity; for (const o of cs) d = Math.min(d, Math.hypot(q.c[0] - o.x, q.c[1] - o.y, q.c[2] - o.z)); if (d > R) R = d; }
  return {cs, R: Math.max(1, R * scale), c0: ogTc(s.tint[0]), c1: ogTc(s.tint[1])};
}
// the shader side, chained onto whatever the material already patches (depth cue, STP, envMix); key + 'Wnd'
const OG_WND_GLSL = `
float ogH3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float ogN3(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(ogH3(i), ogH3(i + vec3(1, 0, 0)), f.x), mix(ogH3(i + vec3(0, 1, 0)), ogH3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(ogH3(i + vec3(0, 0, 1)), ogH3(i + vec3(1, 0, 1)), f.x), mix(ogH3(i + vec3(0, 1, 1)), ogH3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`;
const OG_WND_FRAG = `
#if defined( USE_COLOR_ALPHA )
  diffuseColor *= vColor;
#elif defined( USE_COLOR )
  vec3 ogC = vColor;
  if (vOgD.w < 0.999) {
    float ogS = 1.0 - vOgD.w, ogR = length(vOgD.xyz);
    float ogN = 0.65 * ogN3(vOgD.xyz * 3.1) + 0.35 * ogN3(vOgD.xyz * 8.3 + 7.0);
    float ogL = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
    float ogRR = ogR + (ogN - 0.5) * 0.5 + (ogL - 0.35) * 0.2;
    float ogCore = 1.0 - smoothstep(0.1, 0.55, ogRR), ogRim = 1.0 - smoothstep(0.4, 1.0, ogRR);
    vec3 ogT = mix(vColor, 0.5 * (vColor + vOgE), ogRim);
    ogT = mix(ogT, vOgC, ogCore);
    ogC = mix(vColor, ogT, ogS);
  }
  diffuseColor.rgb *= ogC;
#endif
`;
function ogWndPatch(M) {
  if (!M || !M.isMaterial || M.userData.ogWnd === M.onBeforeCompile) return;
  const prev = M.onBeforeCompile, key = M.customProgramCacheKey.bind(M);
  M.onBeforeCompile = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    sh.vertexShader = 'attribute vec4 ogwd;\nattribute vec3 ogwc, ogwe;\nvarying vec4 vOgD;\nvarying vec3 vOgC, vOgE;\n' +
      sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vOgD = ogwd; vOgC = ogwc; vOgE = ogwe;');
    sh.fragmentShader = 'varying vec4 vOgD;\nvarying vec3 vOgC, vOgE;\n' + OG_WND_GLSL + sh.fragmentShader.replace('#include <color_fragment>', OG_WND_FRAG);
  };
  M.customProgramCacheKey = () => key() + 'Wnd';
  M.userData.ogWnd = M.onBeforeCompile; M.needsUpdate = true;
}

// RE2's mesh swaps: the em copies another MD1 object's tri / quad headers into the part (+8..+0x14), so the part is
// drawn with that object's own vertices, normals, uv and CLUT from then on (arm loss: obj 15 on the upper arm, 50 %;
// blow-apart: obj 16 on the torso). Here: mods/ots/gore/re2swaps.json + .png (tools/re2_swapmesh_export.py; RE2 data,
// personal build / importer), one baked mesh per Survivor zombie model and swap (research/re2gore/MODEL_MATCH.md):
// - the Survivor zombies are built from RE2 zombie parts vertex for vertex at scale 0.569 in the same joint frame
//   (OBJ_00's torso = em18 part 0, max error 0.93 units), so the RE2 object of the em whose intact part matches best
//   sits in the Survivor coordinate's own frame at that scale: no axis change, no bone fit (the 2026-11-01 fit is gone);
// - the texture is the actor's own atlas (user 2026-11-01: keep the Survivor zombies, match the gore to them; no
//   Survivor zombie carries RE2's texture): each swap face's UVs come from the Survivor face under the intact RE2
//   surface it was painted as (obj 16 re-uses obj 0's UVs exactly; unchanged faces reproduce the Survivor UVs to 0.1
//   texel); obj 15's bone end, which no Survivor face covers, keeps RE2's own texels (t 're2').
// Lit with the actor's GTE lighting (actorGteLight) on RE2's normals; tint = [c0, c1] applies 8002940C in RE2's corner
// order (the baked faces keep it: quad 0 1 2 3 = Z). No baked mesh (soldier / crow / spider models, or no RE2 data):
// returns false and the caller takes RE2's no-swap branch.
const OG_RE2S = {json: null, tex: null};
fetch('mods/ots/gore/re2swaps.json').then(r => r.ok ? r.json() : null).then(j => { OG_RE2S.json = j; }).catch(() => {});
function ogSwapDrop(st, ks) {
  if (!st.caps) return;
  st.caps = st.caps.filter(m => {
    if (!m.userData.ogSwap || m.userData.ogSwap.ks !== ks) return true;
    if (m.parent) m.parent.remove(m); m.geometry.dispose(); for (const o of m.userData.ogOwn || []) ogOwnDispose(o); return false;
  });
}
function ogSwap(st, name, tint) {
  const J = OG_RE2S.json, a = st.a, d = a.meta, e = J && J.models[d.id] && J.models[d.id][name];
  if (!e) { if (!J) OG.err = 'ogSwap: no re2swaps.json'; return false; }
  const ks = e.k, A = d.atlas, fs = e.faces.filter(f => f.t === 'sv').concat(e.faces.filter(f => f.t === 're2'));
  const CC = [], pos = [], uv = [];
  let nSv = 0;
  for (const f of fs) {
    for (const t of (f.nv === 3 ? [[0, 1, 2]] : [[0, 1, 2], [1, 3, 2]])) for (const k of t) {   // PSX corner order
      const p = f.p[k], n = f.n[k];
      CC.push({c: [p[0], p[1], p[2], ks, n[0], n[1], n[2], ks, 0, 0, 0, 128, 128, 128, 1], nv: f.nv, k});
      pos.push(p[0], p[1], p[2]);
      if (f.t === 'sv') { uv.push((f.uv[k][0] + 0.5) / A.w, (f.uv[k][1] + 0.5) / A.h); nSv++; }
      else uv.push((f.uv[k][0] + 0.5) / J.w, (f.uv[k][1] + 0.5) / J.h);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(CC.length * 3).fill(1), 3));
  g.addGroup(0, nSv, 0); g.addGroup(nSv, CC.length - nSv, 1);
  ogNormals(g);   // static in the coordinate's frame; the renderer's normal matrix turns them with the pose
  let own = null;
  if (CC.length > nSv) {
    if (!OG_RE2S.tex) { const t = OG_RE2S.tex = new THREE.TextureLoader().load('mods/ots/gore/' + J.png); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.flipY = false; }
    own = ogOwnMat(actorDepthCue(new THREE.MeshBasicMaterial({map: OG_RE2S.tex, vertexColors: true, alphaTest: 0.01, side: THREE.DoubleSide})));
  }
  const m = new THREE.Mesh(g, [a.mesh.material, own ? own.basic : a.mesh.material]); m.frustumCulled = false; m.matrixAutoUpdate = false;
  m.userData.ogSwap = {ks, name, em: e.em, obj: e.obj, own, tint: tint || null, CC}; m.userData.ogOwn = own ? [own] : [];
  // the materials the actor is drawn with now (ogTick, every frame): a swap made under the game's light kept the Basic
  // material after enhanced lighting came on, and the stump stayed unlit
  m.userData.ogMats = () => { m.material[0] = a.mesh.material; m.material[1] = own ? ogPickMat(a, own) : a.mesh.material; return null; };
  const fake = {mesh: m, o: a.o, get amb() { return a.amb; }, get gmix() { return !!a.gmix; }};
  const col = g.attributes.color.array, C0 = tint && ogCol(tint[0]).map(x => x * 2), C1 = tint && ogCol(tint[1]).map(x => x * 2);
  m.onBeforeRender = () => {
    a.o.updateMatrixWorld();
    const mk = actorCoordMat(a, ks);
    m.matrixWorld.multiplyMatrices(a.o.matrixWorld, ogCoordM4(mk));
    const gl = a.light || 'game', y = a.o.rotation.y, cs = Math.cos(y), sn = Math.sin(y);
    const pm = st.mul && st.mul.get(ks), lk = a.mesh.geometry.attributes.position.version + '|' + gl + (a.gmix ? 1 : 0) + (OGW.on ? 1 : 0) + (pm ? pm.join() : '');
    if (m.userData.ogLit === lk) return;   // this pose is lit already (the next group / the reflection pass)
    m.userData.ogLit = lk;
    for (let i = 0; i < CC.length; i++) {
      actorGteLight(fake, CC[i].c, mk, i, gl, cs, sn);
      if (pm) for (let j = 0; j < 3; j++) col[i * 3 + j] *= pm[j];
      if (!tint || OGW.on) continue;
      const {nv, k} = CC[i];
      for (let j = 0; j < 3; j++) {
        const s = col[i * 3 + j];
        if (nv === 3) col[i * 3 + j] = k === 1 ? C0[j] : k === 2 ? (s + C1[j]) / 2 : s;
        else col[i * 3 + j] = k === 3 ? C0[j] : k === 1 ? (s + C0[j]) / 2 : k === 2 ? (s + C1[j]) / 2 : s;
      }
    }
    g.attributes.color.needsUpdate = true; if (a.gmix) g.attributes.gcol.needsUpdate = true;
  };
  ogRoot(a.o.parent).add(m);
  (st.caps || (st.caps = [])).push(m);
  st.hide.add(ks);
  return true;
}

function ogRe2Run(st, a, s, p) {
  const dc = p.dc, zy = ogEspYaw(a.o.rotation.y);
  const away = Math.atan2(dc.zx - dc.px, dc.zz - dc.pz);   // the shatter's travel, RotY(toward + 0x800) x
  const fx = st.re2fx || (st.re2fx = []);
  if (dc.burn && !st.burnt) { st.burnt = true; ogBurn(st, a, zy); }
  if (p.re2 === 'head') {   // 801092C4 (shotgun aimed up near, magnum upper, Beretta crit upper)
    ogEsp(a, 8000, zy, 1, [0, 300, 0], 2);                  // torso matrix, offset = the head's local + (0, 300, 0)
    const t = ogToward(dc);
    ogEsp(a, 0x8001B58, t, 1, [0, -100, 0], 2);             // bank 8 cloud + five chunks
    ogEsp(a, 0x21F40, zy, 1, [0, -100, 0], 2);              // bank 0 sub 2 big burst
    ogShatter(a, new Set([OG_HEAD]), {col: 0x101040, vy: -100, sp: 400, g: 10, dec: -50, ty: away});
    st.hide.add(OG_HEAD);   // no cap: RE2 hides the head and the torso's own closed neck shows, tinted (no neck mesh exists)
    ogTint(st, 1, 0x40, 0x101010);
    ogSnd(2);
  } else if (p.re2 === 'split') {   // 801066FC the waist split; the upper half crawls (worker goreCrawl)
    ogTint(st, 1, 0x40, 0x101030);
    ogEsp(a, 6000, rr() << 4, 1);
    { const r1 = rr(), r2 = rr(); ogEsp(a, 0x8000000 | ((r1 + 2000) * 2), r2 << 4, 1); }
    for (let n = (rr() & 3) + 2; n > 0; n--) { const r1 = rr(), r2 = rr(); ogEsp(a, (r1 + 0xC00) | 0x9020000, r2 << 4, 1); }
    ogSnd150(st, (rr() & 1) ? 'c' : 'd'); ogSnd(9);
    const legs = [5, OG_LEG[0][1], OG_LEG[0][2], OG_LEG[1][1], OG_LEG[1][2]];
    ogLowerHalf(a, new Set(legs));
    for (const c of legs) st.hide.add(c);   // no cap: RE2 has no waist mesh, the torso's own closed bottom shows, tinted
    let f = 0;
    fx.push(() => {   // the clip's frames: every 4th Esp(r * 8 + 6000) at the torso; frame 0x14 the cut sprays (bank 0 sub 3)
      f++;
      if (f < 0x14 && (f & 3) === 0) { const r1 = rr(), r2 = rr(); ogEsp(a, r1 * 8 + 6000, r2 << 4, 1); }
      if (f === 0x14) { ogEsp(a, 0x31000, rr() << 4, 5); ogSnd(9); }
      return f < 0x14;
    });
  } else if (p.re2 === 'leg') {   // 80107438
    const L = OG_LEG[p.side], O = OG_LEG[1 - p.side], cs = new Set();
    st.p3 = L[2];   // RE2 part 3 (the shin it shatters) = this side's shin
    if (dc.shin) { cs.add(L[2]); ogShatter(a, new Set([L[2]]), {col: 0x10104F, vy: -10, sp: 0, g: 10, dec: 0, ty: a.o.rotation.y + Math.PI}); ogSnd(2); }
    if (dc.leg2) {
      ogShatter(a, new Set([O[1], O[2]]), {col: 0x10104F, vy: -10, sp: 0, g: 10, dec: 0, ty: a.o.rotation.y + Math.PI});
      ogEsp(a, 6000, rr() << 4, O[1]); ogEsp(a, 0x8001000, rr() << 4, O[1]);
      cs.add(O[1]); cs.add(O[2]);
    }
    // no cap: RE2 has no knee / hip mesh and sets no tint here; the thigh's (pelvis's) own closed end shows
    for (const c of cs) st.hide.add(c);
    ogEsp(a, 5000, 0, L[2]);
    ogEsp(a, 6000, rr() << 2, L[2], [0, 400, 0]);
    ogEsp(a, 4000, rr() << 4, L[2], [0, 800, 0]);
    ogEsp(a, 0x8001000, rr() << 4, L[2]);
    ogSnd150(st, 'c');
  } else if (p.re2 === 'blowback') {   // 80109610 (shotgun near, lethal: 3 in 4)
    const t = ogToward(dc); let n = (rr() & 3) + 1;
    ogEsp(a, 0x1FA0, t, 1, [0, -300, 0]);
    ogEsp(a, 0x17D0, t, 1, [0, -100, 0]);
    for (; n > 0; n--) {
      const o = [0x100 - 2 * rr(), 0x38 - 2 * rr(), 0x100 - 2 * rr()], r1 = rr(), r2 = rr();
      ogEsp(a, (r1 * 4 + 0x600) | 0x9020000, (t - (r2 * 4 - 0x200)) & 0xFFFF, 1, o);
    }
    ogSnd((rr() & 1) ? 'd' : 'b');
    // +0x16A = 0 (FUN_80015910: the player in front, the usual shot): the neck pumps on clip frames 4..16, odd frames
    const back = 0;
    let f = 0;
    fx.push(() => {
      f++;
      if (f >= back * 10 + 4 && f <= back * 10 + 16 && (f & 1)) { const r1 = rr(), r2 = rr(); ogEsp(a, r1 * 8 + 0xFD0, r2 << 4, 1, [0, 500, 0], 2); }
      return f <= back * 10 + 16;
    });
  } else if (p.re2 === 'arm') {   // Em10_Damage (em10 0x80104F40 region, decomp/em10_gore.c): the forearm with the hand goes
    // order as RE2: Snd 9; rand & 1 -> the upper arm takes obj 15 (the model byte 0x1E exception is an em10 variant,
    // not a Survivor case); Esp(8000, rand << 4) on the UPPER arm's matrix (part +0x48, no offset: the shoulder joint);
    // the forearm part (+0xAC) gibs with the hand; Esp(7000, rand << 4) on the forearm's matrix. No tint.
    const L = OG_ARM[p.side];
    ogSnd(9);
    if (rr() & 1) ogSwap(st, 'arm' + p.side);   // obj 15 on either arm, as RE2 (+0xA1C copy); no baked mesh = no swap
    ogEsp(a, 8000, rr() << 4, L[0]);
    ogGib(a, new Set([L[1], L[2]]), L[1], s.y);
    ogEsp(a, 7000, rr() << 4, L[1]);
    st.hide.add(L[1]); st.hide.add(L[2]);
  } else if (p.re2 === 'apart') {   // 80108BEC (rocket / grenade near): head + arms, after the burn (ogBurn, above)
    ogShatter(a, new Set([OG_HEAD]), {col: 0x101030, vy: -100, sp: 400, g: 10, dec: -50, ty: a.o.rotation.y});
    ogEsp(a, 3000, rr() << 4, OG_HEAD);
    st.hide.add(OG_HEAD);
    // the arms, as 80108BEC: right arm not lost -> part 9 gibs (the whole arm: 10 / 11 are its children) and part 10 is
    // tinted 0x40 / 0x101010; lost -> parts 9 / 10 cleared. Left: not lost and rand & 1 == 0 -> part 12 gibs, part 13
    // tinted. Part 11 (right hand) tinted either way. Was (improvised): forearm-only gibs and the UPPER arm tinted.
    const T = 0x40, T1 = 0x101010;
    for (const side of [0, 1]) {
      if (side === 1 && (st.armOff[1] || (rr() & 1))) continue;
      const L = OG_ARM[side];
      if (st.armOff[side]) {   // right arm lost before: parts 9 / 10 cleared (an obj 15 swap on it goes too)
        if (side === 0) { st.hide.add(L[0]); st.hide.add(L[1]); ogSwapDrop(st, L[0]); }
        continue;
      }
      st.armOff[side] = true;
      const tint = side === 0 ? {[L[1]]: [T, T1], [L[2]]: [T, T1]} : {[L[1]]: [T, T1]};
      ogGib(a, new Set([L[0], L[1], L[2]]), L[0], s.y, tint);
      st.hide.add(L[0]); st.hide.add(L[1]); st.hide.add(L[2]);
    }
    // the torso: part 0 takes obj 16's headers and the root tint 0x20 / 0x20 (on the swapped mesh); a model with no
    // baked mesh keeps its own torso with the same tint
    if (!ogSwap(st, 'torso', [0x20, 0x20])) ogTint(st, 1, 0x20, 0x20);
    { const r1 = rr(), r2 = rr(); ogEsp(a, 8000, (zy + r1 * 16 - r2 * 16) & 0xFFFF, 1, [0, -500, 0]); }
    { const r1 = rr(), r2 = rr(); ogEsp(a, ((r1 + 4000) * 4) | 0x8000000, r2 << 4, 1, [0, -500, 0]); }
    ogSnd(2);
    let f = 10;
    fx.push(() => {
      if ((f & 1) === 0) for (let i = 0; i < 2; i++) { const r1 = rr(), r2 = rr(); ogEsp(a, 8000, (zy + r1 * 16 - r2 * 16) & 0xFFFF, 1, [11, 0, 0]); }
      return --f > 0;
    });
  }
}

// the burn 8010640C (grenade / rocket into 80108BEC): bank 5 sub 3 fire at the torso (Esp 0x5032710: scale 0x2710,
// offset (0, 200, 0) on part 0's matrix +0x48, the em's yaw +0x76) and, when part 3 is still on (flags & 1: set at load,
// cleared when the leg-off shatter ends), a smaller one at part 3 (0x50313E8, +0x24C); then ten parts' +0x70 colours.
// RE2 part -> Survivor coordinate (MODEL_MATCH.md geomatch): 0 -> 1, 1 -> 5 (pelvis), 2 / 5 thighs -> 8 / 9, 9 10 11 ->
// 3 6 10 (right arm), 12 13 14 -> 4 7 11 (left); parts 3 4 6 7 (shins, feet) and 8 (head) keep 0x808080. Part 3 = the
// shin of an earlier leg off's side (st.p3), else the right one; DERIVED: "on" = not hidden here.
const OG_BURN = [[1, 0x404040], [5, 0x484848], [8, 0x707070], [9, 0x707070], [3, 0x505050], [6, 0x484848], [10, 0x404040],
  [4, 0x505050], [7, 0x404040], [11, 0x404040]];
function ogBurn(st, a, zy) {
  // the fire loops (frame 10 jumps back to 0) and follows the part (flag 0x800) until Esp_kill: RE2 kills it only when
  // that part shatters, so the torso burns as long as the corpse lies; here it goes with the actor (ogCapDrop)
  st.fire = [ogEsp(a, 0x5032710, zy, 1, [0, 200, 0])];
  const k3 = st.p3 != null ? st.p3 : OG_LEG[0][2];
  if (!st.hide.has(k3)) st.fire.push(ogEsp(a, 0x50313E8, zy, k3, [0, 200, 0]));
  for (const [k, c] of OG_BURN) ogMul(st, k, c);
}

// the split's lower half (8010B7D4): walks (rand & 0x1F) + 10 frames at (rand & 7) + 10 a frame along the split yaw,
// then 20 frames at 0x1E (DERIVED: RE2 runs it to its clip's end), tips over (DERIVED 16 frames), lies for a minute;
// rand & 1 -> lies still, else twitches
function ogLowerHalf(a, cs) {
  const tris = ogTris(a, cs); if (!tris.length) return;
  const mesh = ogMesh(a, tris, [1, 1, 1]), grp = new THREE.Group();
  grp.add(mesh); ogRoot(a.o.parent).add(grp);
  const y = a.o.rotation.y, fwd = new THREE.Vector3(-Math.sin(y), 0, -Math.cos(y));
  grp.position.copy(a.o.position); grp.quaternion.copy(a.o.quaternion); grp.scale.copy(a.o.scale);
  const tip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(Math.cos(y), 0, -Math.sin(y)), Math.PI / 2);
  OG.fx.push({kind: 'lower', grp, mesh, n1: (rr() & 0x1F) + 10, v1: (rr() & 7) + 10, n2: 20, tip, q0: a.o.quaternion.clone(), fwd, f: 0, life: 0, still: (rr() & 1) !== 0});
}
function ogLowerStep(x) {
  x.life++;
  if (x.n1 > 0) { x.n1--; x.grp.position.addScaledVector(x.fwd, x.v1); }
  else if (x.n2 > 0) { x.n2--; x.grp.position.addScaledVector(x.fwd, 0x1E); }
  else if (x.f < 16) { x.f++; x.grp.quaternion.copy(x.q0).premultiply(new THREE.Quaternion().slerp(x.tip, x.f / 16)); }
  else if (!x.still && x.life < 200 && (x.life & 3) === 0) x.grp.position.y += (x.life & 4) ? 6 : -6;
  return x.life < 30 * 60;
}
