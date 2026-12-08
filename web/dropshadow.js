// The game's drop shadow under every actor, and the death pool, which is the same primitive re-paletted and grown.
// TEST.BIN 8006DF9C, once a frame for every actor with a shadow record (actor +0x8BC, set up by 80074350):
//   drawn     record set, +0xD4 == 0, actor +0x29 != 0 (awake) and !(actor +0x2B & 1) - the actor draw test
//   live      CLUT (400, 491) black; scale (+0xA0, +0xA8) 4096, or 4096 + b0 / 2 for a raised live actor (b0 = +0xB0)
//   dying     flags +0x320 & 0x14000 and X scale < max (+0xD6): CLUT row 492 red (0x4000) or 493 green (0x10000
//             alone), X += 0x40 and Z += 0x48 a frame. The row stays once X reaches the max.
//   place     x, z = the anchor's world matrix (+0xD8: the coord of the first hit-volume part whose state is 2, else
//             the root; shadow.json "anchor" by behaviour); y = actor y - b0; yaw = the actor's (+0x1C6)
//   quad      (-hx,0,-hz) .. (hx,0,hz) from size[id] (id < 0x32) or size2[(id - 0x32) / 10], id = spawn type =
//             behaviour; scaled, then rotated; POLY_FT4 0x2E, ABR 0, colour 0x20: 0.5 floor + 0.5 x 0.25 x texel
//   order     the room's OT: over the floor, under every actor (the shadow ignores depth; here it is pulled 40
//             units toward the camera so a floor at the actor's height does not swallow it)
// Viewer mode takes the flags from the record ports (record 0x00 events.js ai.ph >= 4 = 800FB470's 0x4001, 0x0B
// rec0b.js sub 99 = its 0x4007, rec*.js A.Flags), b0 / max from rec1c.js ShadowY / ShadowShown and +0xD4 from rec1e.js
// ShadowFlagD4; every record port that writes +0xB0 / +0xD4 in the game carries them as ShadowY / ShadowFlagD4 (0B via
// ai.ShadowY, 0C, 0D, 0F, 10, 12, 16, 1A, 1C, 1E, 20, 21; VIEWER.md "Shadow height and hide flag in the ports"; from the
// re-demo fork, redb-checked). OPEN: ai.js-driven records never die here. Game mode reads every field from the VM.
// Not the game: the sprite library's slider (spritelib.js, key 400,row,25) and, on the pool rows, the shader list's
// "blood 20% more opaque" multiply the opacity.
// NOT THE GAME - the spill (user, 2026-10-04: "make sure to remove the circular shadow under the actors in enhanced
// lighting mode, we have better shadow for that. As you said that shadow turns into blood puddle so you have to figure
// out how to hide it until enemy gets killed and then spill the puddle realistically without it popping out (maybe
// fading it in as it expands or change alpha radius so it appears from under the body realistically)").
// With enhanced lighting + lamp shadows + the shader list's "blood pool spreads" (envPool): the live shadow (row 491)
// is not drawn. The pool (492 / 493) is drawn on the game's own clock - p = how far the record's X scale has grown
// from 4096 to its max (+0xD6), 87 frames for a zombie - but its look is eased so it never pops:
//   size    0.3 -> 1 of the game's size at that max, fast first and settling (1 - (1 - p)^2.5, a spreading liquid)
//   edge    an alpha radius on the quad (r = 1 is the blob's rim) from 0.35 to 1.3 with a 0.3 feather: the pool
//           comes out from under the anchor (the body's hit part) with a soft front, the whole blob shown at the end
//   alpha   0 -> 1 over the first fifth
// The final pool is exactly the game's. Off = the game's shadow and pool as above.
const DSH = {d: null, mats: {}, grp: null, on: true, spills: 0};
const DSH_SPILL = {k0: 0.3, r0: 0.35, r1: 1.3, feather: 0.3, fade: 0.2, pow: 2.5};
(async () => {
  try { DSH.d = await (await fetch('models/shadow.json', {cache: 'no-store'})).json(); } catch (e) { return; }
  const d = DSH.d;
  for (const [row, pal] of Object.entries(d.pal)) {
    const px = new Uint8Array(d.w * d.h * 4);
    d.idx.forEach((line, y) => { for (let x = 0; x < d.w; x++) {
      const c = pal[parseInt(line[x], 16)], o = (y * d.w + x) * 4; if (!c) continue;   // CLUT 0: transparent
      px[o] = Math.min(255, (c & 31) * 8.23 * 0.25); px[o + 1] = Math.min(255, (c >> 5 & 31) * 8.23 * 0.25);
      px[o + 2] = Math.min(255, (c >> 10 & 31) * 8.23 * 0.25);
      px[o + 3] = c & 0x8000 ? 128 : 255; } });                                          // STP: half over the floor
    const tx = new THREE.DataTexture(px, d.w, d.h, THREE.RGBAFormat);
    tx.magFilter = tx.minFilter = THREE.NearestFilter; tx.flipY = false; tx.needsUpdate = true;
    const M = new THREE.MeshBasicMaterial({map: tx, transparent: true, depthWrite: false, side: THREE.DoubleSide});
    M.onBeforeCompile = sh => {
      sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>',
        '#include <project_vertex>\n mvPosition.xyz *= max(0.05, 1.0 - 40.0 / max(length(mvPosition.xyz), 1.0));\n gl_Position = projectionMatrix * mvPosition;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>',
        '#include <map_fragment>\n diffuseColor.a = min(diffuseColor.a, 1.0);');       // opacity may pass 1
    };
    M.customProgramCacheKey = () => 'dropShadow';
    M.userData.sprKey = typeof sprKey === 'function' ? sprKey(d.clut[0], +row, 25) : '';
    DSH.mats[row] = M;
  }
  dshDecalLoad();
})();
// The puddle (NOT THE GAME). The user's notes, in order: "doesn't look right, try usual blood puddle, softer edges, 15%
// more opaque"; "I need more realistic puddle edges"; "a bit darker tone"; "can we have procedural shape of the puddle
// for every kill"; "darker, more opaque, vibrant, close to realistic"; "Too bright, needs to be dark blood color"; then
// two photos of real pools on concrete. What the photos show, and how each is built here:
//   outline  rounded lobes (surface tension: no fine jaggies), one to three cut-in bays, now and then a narrow finger,
//            a stretch of up to 20% along the body: harmonics k = 2..9, a little of k = 10..18
//   edge     crisp, anti-aliased over about 1.5 texels; the rim is a raised meniscus
//   colour   oxblood to crimson, blue above green, near black where deep; nearly opaque (0.95) except a thin film patch
//            now and then that lets the floor through (alpha 0.5, browner)
//   light    the earlier cuts were unlit, so in a dim room the puddle glowed redder than the floor it lay on (measured
//            ROOM_3_0AF: the floor round the pools draws at ~20 grey under a light probe of 0.49-0.78, the puddle at
//            37,11,11). In the photos blood is about half the floor's brightness in red and far darker in green and blue,
//            so the texture now holds the blood's colour at probe 1 and the shader multiplies it by the room's light
//            there (envProbe, the same probe that lights the actors in enhanced mode)
//   gloss    the strongest look in both photos: sharp near-white mirror images of the lights, broken into irregular
//            patches by the surface's slight waviness, and a bright line where the meniscus turns toward the viewer.
//            A height map (meniscus profile, ripples, droplet domes) goes in a second texture; its gradient is the
//            normal. Each of the room's two strongest fitted lights (dshGloss) is mirrored as a disc of its angular
//            size (a lamp small, a broad fill large), plus a weak wide lobe, plus a Fresnel reflection of the room's
//            light level - so it stays dark, and the highlights only show where a real puddle would show them
//   spatter  a cluster of fine drops on one side and one to three larger drops by the rim
// A new shape for every kill: a fresh random seed. A shape takes ~100 ms, so spares are built in idle time - three red
// (several zombies can drop in the same frame), one green - and a kill takes one (only if none is ready is one built
// on the spot); both textures are freed with the corpse's pool. The material opacity (blood boost, sprite slider)
// still multiplies the alpha.
// The user's reference images (2026-10-04: two puddles on a plain grey floor, "use the[se]"), the default since: one
// jagged splash ringed with spatter, one smooth lobed pool. tools/puddle_decals.py un-mixes each from its floor into an
// RGBA decal (viewer/puddles/puddle_N.png, the blood inside the inscribed circle); a kill picks one at random, turns
// it to a random angle, mirrors it half the time and stretches it up to 15% along the body, so no two pools match.
// Their colour is used as it is: the images' floor is ~96 grey, about what ROOM_3_0AF's floor albedo works out to
// (75 drawn under a probe of 0.78), so the blood keeps the same darkness against the floor once the probe lights it.
// The height map is the decal's alpha blurred (the meniscus) plus the same ripples. Off (envPoolImg), or if the files
// are missing: the procedural shape above.
// 2026-10-18 (user): "get rid of the less detailed one" - puddle_1 (the soft blob) is out of the list, the file stays;
// "needs water like glossiness, currently looks like jam with that noise texture for roughness" - the decal's height
// is now the meniscus alone (no ripples: a still pool is a mirror), stored as 16 bits (red high byte, green low byte;
// 8 bits stepped the blurred meniscus into terraces whose normals read as grain), and the Fresnel sheen and the light
// reflections are stronger.
const DSH_PUDDLE = {size: 512, alpha: 0.95, thinAlpha: 0.5, height: 5, hs: 1.6, made: 0, spare: {'492': [], '493': []}, keep: {'492': 3, '493': 1}, filling: {},
  col: {'492': [[26, 1, 4], [40, 2, 7], [58, 6, 11], [66, 22, 20]], '493': [[10, 15, 7], [17, 25, 12], [28, 40, 20], [44, 56, 34]]},   // thick, body, thin, film
  // green = the hue of the game's own green blood sprites (fx_common blood_r2, mean 37,54,26), darker: dark, not saturated
  // (user 2026-11-25 "make green blood dark green, not saturated"; was 12,40,4, saturation 0.9)
  imgFiles: ['puddles/puddle_0.png'], img: [], imgState: 0};   // 0 not asked, 1 loading, 2 ready, 3 failed
function dshDecalOn() { return typeof envOpt === 'function' && envOpt('envPoolImg') && DSH_PUDDLE.imgState === 2; }
function dshDecalLoad() {
  if (DSH_PUDDLE.imgState) return;
  DSH_PUDDLE.imgState = 1;
  Promise.all(DSH_PUDDLE.imgFiles.map(f => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = f; })))
    .then(L => { DSH_PUDDLE.img = L; DSH_PUDDLE.imgState = 2; }, () => { DSH_PUDDLE.imgState = 3; console.warn('dropshadow: no puddle decals, procedural pools'); })
    .then(dshPuddleFill);
}
function dshPuddleFill() {
  const idle = f => window.requestIdleCallback ? requestIdleCallback(f, {timeout: 3000}) : setTimeout(f, 300);
  if (DSH_PUDDLE.imgState === 1 && typeof envOpt === 'function' && envOpt('envPoolImg')) return;   // the load refills
  const want = dshDecalOn() ? 'img' : 'proc';
  for (const row of Object.keys(DSH_PUDDLE.spare)) DSH_PUDDLE.spare[row] = DSH_PUDDLE.spare[row].filter(t => t.kind === want || (t.map.dispose(), t.hm.dispose(), false));
  for (const row of Object.keys(DSH_PUDDLE.keep)) if (DSH_PUDDLE.spare[row].length < DSH_PUDDLE.keep[row] && !DSH_PUDDLE.filling[row]) {
    DSH_PUDDLE.filling[row] = true;
    idle(() => {                                     // one per idle slot, then the next
      DSH_PUDDLE.filling[row] = false;
      if (DSH_PUDDLE.spare[row].length < DSH_PUDDLE.keep[row]) DSH_PUDDLE.spare[row].push(dshPuddleTex(row, (Math.random() * 4294967296) >>> 0));
      dshPuddleFill();
    });
  }
}
function dshPuddleTake(row) {
  const want = dshDecalOn() ? 'img' : 'proc', L = DSH_PUDDLE.spare[row] || [];
  let t;
  while ((t = L.shift()) && t.kind !== want) { t.map.dispose(); t.hm.dispose(); }
  if (!t) t = dshPuddleTex(row, (Math.random() * 4294967296) >>> 0);
  dshPuddleFill();
  return t;
}
// one puddle: {map (colour at light 1, alpha), hm (height / hs in the red channel; 1 = DSH_PUDDLE.height game units), seed}
function dshPuddleTex(row, seed) {
  DSH_PUDDLE.made++;
  let s = seed | 0;
  const rnd = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  if (dshDecalOn()) return dshPuddleDecal(row, seed, rnd);
  const TAU = 6.283185307, wrap = d => Math.atan2(Math.sin(d), Math.cos(d));
  // the outline R(theta), tabulated
  const NT = 2048, RT = new Float32Array(NT), H = [];
  for (let k = 2; k <= 9; k++) H.push([k, 0.07 / Math.pow(k, 0.6) * (0.4 + 0.9 * rnd()), rnd() * TAU]);
  for (let k = 10; k <= 18; k++) H.push([k, 0.012 / Math.sqrt(k) * rnd(), rnd() * TAU]);
  const bays = Array.from({length: 1 + Math.floor(rnd() * 3)}, () => [rnd() * TAU, -(0.06 + 0.08 * rnd()), 0.08 + 0.1 * rnd()]);
  const fing = rnd() < 0.5 ? [[rnd() * TAU, 0.1 + 0.1 * rnd(), 0.04 + 0.04 * rnd()]] : [];
  const st = 0.2 * rnd();                              // the stretch along the body (quad z = the actor's facing)
  let pk = 0;
  for (let i = 0; i < NT; i++) {
    const th = i / NT * TAU, sn = Math.sin(th); let R = 0.74;
    for (const [k, a, ph] of H) R += a * Math.sin(k * th + ph);
    for (const [c, a, w] of bays.concat(fing)) { const d = wrap(th - c); R += a * Math.exp(-(d * d) / (w * w)); }
    RT[i] = Math.max(0.25, R * (1 + st * sn * sn)); pk = Math.max(pk, RT[i]);
  }
  if (pk > 0.94) for (let i = 0; i < NT; i++) RT[i] *= 0.94 / pk;   // inside the quad (the game's pool size), room for drops
  const Rof = th => RT[((Math.round(th / TAU * NT) % NT) + NT) % NT];
  // drops: [x, z, r]; a fine cluster to one side, a few larger ones by the rim
  const drops = [], side = rnd() * TAU, nf = 8 + Math.floor(rnd() * 13);
  for (let k = 0; k < nf; k++) { const th = side + (rnd() - 0.5) * 1.1, r = 0.006 + 0.012 * rnd(), d = Math.min(0.97 - r, Rof(th) + 0.02 + 0.22 * rnd() * rnd()); drops.push([Math.cos(th) * d, Math.sin(th) * d, r]); }
  for (let k = 0, n = 1 + Math.floor(rnd() * 3); k < n; k++) { const th = rnd() * TAU, r = 0.02 + 0.025 * rnd(), d = Math.min(0.97 - r, Rof(th) + r + 0.01 + 0.05 * rnd()); drops.push([Math.cos(th) * d, Math.sin(th) * d, r]); }
  let ext = pk > 0.94 ? 0.94 : pk; for (const [x, z, r] of drops) ext = Math.max(ext, Math.hypot(x, z) + r);
  // a thin film patch (photo 1): a soft blob by the rim where the blood spread thin
  const film = rnd() < 0.6 ? (() => { const th = rnd() * TAU, d = Rof(th) * (0.7 + 0.2 * rnd()); return [Math.cos(th) * d, Math.sin(th) * d, 0.12 + 0.12 * rnd()]; })() : null;
  // depth and ripple fields: a few low waves each
  const wave = n => Array.from({length: n}, () => [(rnd() - 0.5) * 2, (rnd() - 0.5) * 2, rnd() * TAU]).map(([a, b, p]) => { const l = Math.hypot(a, b) || 1; return [a / l, b / l, p]; });
  const WD = wave(4), WR = wave(6), fq = WR.map(() => 18 + 22 * rnd());
  const N = DSH_PUDDLE.size, cv = document.createElement('canvas'), ch = document.createElement('canvas'); cv.width = cv.height = ch.width = ch.height = N;
  const cx = cv.getContext('2d'), hx = ch.getContext('2d'), im = cx.createImageData(N, N), hm = hx.createImageData(N, N);
  const [cT, cB, cN, cF] = DSH_PUDDLE.col[row] || DSH_PUDDLE.col['492'];
  const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const E = 1.5 / (N / 2), MEN = 0.035, A = DSH_PUDDLE.alpha, TA = DSH_PUDDLE.thinAlpha, C = im.data, HD = hm.data;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = (i + 0.5) / N * 2 - 1, z = (j + 0.5) / N * 2 - 1, d = Math.sqrt(x * x + z * z), o = (j * N + i) * 4;
    if (d >= ext) continue;                            // outside every rim and drop: clear, height 0
    const R = Rof(Math.atan2(z, x));
    let cov = 1 - sm(R - E, R + E, d), e = R - d, h = 0, th = 1;   // coverage, distance in from the rim, height, thickness
    if (cov > 0) {
      let wd = 0; for (const [a, b, p] of WD) wd += Math.sin((a * x + b * z) * 5 + p);
      th = Math.min(1, 0.8 + 0.08 * wd);
      if (film) { const fx = x - film[0], fz = z - film[1]; th = Math.min(th, 0.12 + 0.88 * sm(film[2] * 0.45, film[2], Math.sqrt(fx * fx + fz * fz))); }
      let rp = 0; for (let k = 0; k < WR.length; k++) rp += Math.sin((WR[k][0] * x + WR[k][1] * z) * fq[k] + WR[k][2]);
      h = Math.sqrt(Math.max(0, Math.min(1, e / MEN))) * (0.45 + 0.55 * th) + 0.08 * rp;
    }
    if (d > R - 0.05) for (const [px, pz, r] of drops) {   // a drop: its own edge and dome
      const ex = x - px, ez = z - pz, dd2 = ex * ex + ez * ez; if (dd2 >= (r + E) * (r + E)) continue;
      const dd = Math.sqrt(dd2), c2 = 1 - sm(r - E, r + E, dd);
      if (c2 > cov) { cov = c2; th = 1; e = MEN; h = Math.max(h, 0.7 * Math.sqrt(Math.max(0, 1 - dd2 / (r * r)))); }
    }
    if (cov <= 0) continue;
    // colour: film -> thin -> body by thickness, darker toward the deep middle and in the meniscus band
    const deep = Math.min(1, sm(0.05, 0.35, e) * 0.6 + sm(0.75, 0.95, th) * 0.4), menb = 1 - sm(0.004, 0.02, e);
    for (let c = 0; c < 3; c++) {
      let v = th < 0.6 ? cF[c] + (cN[c] - cF[c]) * sm(0.12, 0.6, th) : cN[c] + (cB[c] - cN[c]) * sm(0.6, 0.85, th);
      v += (cT[c] - v) * Math.max(deep * 0.7, menb * 0.8);
      C[o + c] = Math.round(v);
    }
    C[o + 3] = Math.round(255 * cov * (TA + (A - TA) * sm(0.12, 0.6, th)));
    HD[o] = HD[o + 1] = HD[o + 2] = Math.round(255 * Math.max(0, Math.min(1, h / DSH_PUDDLE.hs))); HD[o + 3] = 255;
  }
  cx.putImageData(im, 0, 0); hx.putImageData(hm, 0, 0);
  const tex = c => { const t = new THREE.CanvasTexture(c); t.magFilter = t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; return t; };
  return {map: tex(cv), hm: tex(ch), seed, kind: 'proc'};
}
// one puddle from a reference decal: a random one, turned to a random angle, mirrored half the time, stretched up to
// 15% along the body (quad z); height = the decal's alpha blurred over 1/64 of the quad (the meniscus) plus ripples
function dshPuddleDecal(row, seed, rnd) {
  const I = DSH_PUDDLE.img, im = I[Math.floor(rnd() * I.length)], N = DSH_PUDDLE.size, TAU = 6.283185307;
  const rot = rnd() * TAU, mir = rnd() < 0.5 ? -1 : 1, st = 0.15 * rnd(), s = 0.97 * N / im.width / (1 + st);
  const cv = document.createElement('canvas'), ch = document.createElement('canvas'); cv.width = cv.height = ch.width = ch.height = N;
  const cx = cv.getContext('2d'), hx = ch.getContext('2d');
  cx.imageSmoothingQuality = 'high';
  cx.translate(N / 2, N / 2); cx.scale(1, 1 + st); cx.rotate(rot); cx.scale(mir * s, s); cx.drawImage(im, -im.width / 2, -im.height / 2);
  hx.filter = 'blur(' + (N / 64) + 'px)'; hx.drawImage(cv, 0, 0); hx.filter = 'none';
  const ci = cx.getImageData(0, 0, N, N), C = ci.data, hd = hx.getImageData(0, 0, N, N), HD = hd.data;
  const WR = Array.from({length: 6}, () => { const t = rnd() * TAU; return [Math.cos(t), Math.sin(t), rnd() * TAU, 18 + 22 * rnd()]; });
  const green = row === '493', A = DSH_PUDDLE.alpha, hs = DSH_PUDDLE.hs;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const o = (j * N + i) * 4, a = C[o + 3] / 255;
    let h = 0;
    if (a > 0) {
      const x = (i + 0.5) / N * 2 - 1, z = (j + 0.5) / N * 2 - 1, ab = HD[o + 3] / 255;
      h = 0.25 * a + 0.75 * Math.sqrt(Math.max(0, Math.min(1, (ab - 0.45) / 0.55)));
      if (green) { const g = C[o] * 0.85; C[o] = Math.round(g * 0.64); C[o + 1] = Math.round(g); C[o + 2] = Math.round(g * 0.44); }   // as col['493']
      C[o + 3] = Math.round(C[o + 3] * A);
    }
    const v = Math.round(65535 * Math.max(0, Math.min(1, h / hs)));
    HD[o] = v >> 8; HD[o + 1] = v & 255; HD[o + 2] = 0; HD[o + 3] = 255;
  }
  cx.putImageData(ci, 0, 0); hx.putImageData(hd, 0, 0);   // (putImageData ignores the transform)
  const tex = c => { const t = new THREE.CanvasTexture(c); t.magFilter = t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; return t; };
  return {map: tex(cv), hm: tex(ch), seed, kind: 'img'};
}
const dshPoolImgBox = document.getElementById('envPoolImg');
if (dshPoolImgBox) dshPoolImgBox.addEventListener('change', () => dshPuddleFill());
// a pool row's material for one actor's spill: the puddle, the alpha radius uR (quad units) with feather uF
function dshSpillMat(row) {
  const B = DSH.mats[row], P = dshPuddleTake(row), u = {r: {value: DSH_SPILL.r1}, f: {value: DSH_SPILL.feather},
    hm: {value: P.hm}, h: {value: DSH_PUDDLE.height * DSH_PUDDLE.hs}, amb: {value: new THREE.Vector3(1, 1, 1)},
    l0: {value: new THREE.Vector4()}, l1: {value: new THREE.Vector4()}, c0: {value: new THREE.Vector2(1, 1)}, c1: {value: new THREE.Vector2(1, 1)}};
  const M = new THREE.MeshBasicMaterial({map: P.map, transparent: true, depthWrite: false, side: THREE.DoubleSide});
  M.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, {uR: u.r, uF: u.f, uHm: u.hm, uH: u.h, uAmb: u.amb, uL0: u.l0, uL1: u.l1, uC0: u.c0, uC1: u.c1});
    // vAx/vAy/vAz: the quad's local axes in world space divided by their scale squared, so that a normal in the
    // unscaled local frame n maps to the world as vAx n.x + vAy n.y + vAz n.z (R S^-1 n)
    sh.vertexShader = 'varying vec2 vPool;\nvarying vec3 vWp;\nvarying vec3 vV;\nvarying vec3 vAx;\nvarying vec3 vAy;\nvarying vec3 vAz;\n' + sh.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\n mvPosition.xyz *= max(0.05, 1.0 - 40.0 / max(length(mvPosition.xyz), 1.0));\n gl_Position = projectionMatrix * mvPosition;\n vPool = position.xz;\n' +
      ' vWp = (modelMatrix * vec4(position, 1.0)).xyz;\n vV = (-mvPosition.xyz) * mat3(viewMatrix);\n mat3 m3 = mat3(modelMatrix);\n' +
      ' vAx = m3[0] / dot(m3[0], m3[0]); vAy = m3[1] / dot(m3[1], m3[1]); vAz = m3[2] / dot(m3[2], m3[2]);');
    // V from the view matrix: r128 uploads cameraPosition only for lit / env-mapped materials, so in a MeshBasic it
    // reads 0 (measured: V pointed from the pool to the world origin and the Fresnel term turned the pool pink).
    // The puddle spans the whole quad (the disc's uv stops a texel short), so it is sampled from the quad position.
    // Local +y is the game's down: the liquid rises toward -y, so its normal is (-dh/dx, -1, -dh/dz).
    // texelColor: the name three's map_fragment declares, which this replaces. The game's fog chunk (fps.js psxFogTick,
    // USE_MAP branch) reads it, so in a fogged room (freezer 8/3, stages 1 / 5 / 6) the shader did not compile without
    // it and no pool drew at all with enhanced lighting (2026-11-02, "freezer lighting broke ... blood puddles").
    sh.fragmentShader = 'uniform float uR;\nuniform float uF;\nuniform sampler2D uHm;\nuniform float uH;\nuniform vec3 uAmb;\nuniform vec4 uL0;\nuniform vec4 uL1;\nuniform vec2 uC0;\nuniform vec2 uC1;\n' +
      'varying vec2 vPool;\nvarying vec3 vWp;\nvarying vec3 vV;\nvarying vec3 vAx;\nvarying vec3 vAy;\nvarying vec3 vAz;\n' +
      sh.fragmentShader.replace('#include <map_fragment>',
      'vec2 uv = vPool * 0.5 + 0.5; vec4 tc = texture2D(map, uv); vec4 texelColor = tc;\n' +
      ' diffuseColor.rgb *= tc.rgb * uAmb; diffuseColor.a *= tc.a;\n' +
      ' diffuseColor.a = min(diffuseColor.a, 1.0) * (1.0 - smoothstep(uR - uF, uR, length(vPool)));\n' +
      ' float tx = 1.0 / 512.0;\n' +
      ' vec2 d16 = vec2(1.0, ' + (P.kind === 'img' ? '1.0 / 256.0' : '0.0') + ');\n' +
      ' float gx = (dot(texture2D(uHm, uv + vec2(tx, 0.0)).rg, d16) - dot(texture2D(uHm, uv - vec2(tx, 0.0)).rg, d16)) * uH / (4.0 * tx);\n' +
      ' float gz = (dot(texture2D(uHm, uv + vec2(0.0, tx)).rg, d16) - dot(texture2D(uHm, uv - vec2(0.0, tx)).rg, d16)) * uH / (4.0 * tx);\n' +
      ' vec3 V = normalize(vV), N = normalize(-vAx * gx - vAy - vAz * gz);\n' +
      ' if (dot(normalize(-vAy), V) < 0.0) N = -N;\n' +
      ' vec3 Rf = reflect(-V, N); float sp = 0.0;\n' +
      ' if (uL0.w > 0.0) { float c = dot(Rf, normalize(uL0.xyz - vWp)); sp += uL0.w * (smoothstep(uC0.x, uC0.y, c) + pow(max(c, 0.0), 8.0) * 0.04); }\n' +
      ' if (uL1.w > 0.0) { float c = dot(Rf, normalize(uL1.xyz - vWp)); sp += uL1.w * (smoothstep(uC1.x, uC1.y, c) + pow(max(c, 0.0), 8.0) * 0.04); }\n' +
      ' float fr = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);\n' +
      ' diffuseColor.rgb += uAmb * 0.6 * fr + vec3(1.0, 0.97, 0.94) * 1.0 * sp;');
  };
  M.customProgramCacheKey = () => 'dropShadowSpill3' + P.kind;
  M.userData.sprKey = B.userData.sprKey; M.userData.u = u; M.userData.hm = P.hm; M.name = 'puddle ' + P.seed;
  return M;
}
// the two fitted lights that light the pool most, in world space, weighted by their share and by how lit the spot is
// at all. Unlike the lamp shadows (envLightsAt), broad fills count too - a wet floor mirrors them as well (ROOM_3_0AF's
// only fitted light is a fill, r0 5000) - but as a big source. uC: the mirrored source's edge as cosines of the angle
// off the reflected ray (outer, inner) - a lamp about 3.5 degrees in radius, a fill about 11.
const DSH_V = new THREE.Vector3();
function dshGloss(u, x, y, z) {
  const F = typeof ENVL !== 'undefined' && ENVL.fit;
  const all = !F ? [] : F.lights.filter(l => l.y < y - 300).map(l => ({l, w: l.I / (1 + (Math.hypot(l.x - x, l.y - y, l.z - z) / l.r0) ** 2)}))
    .sort((p, q) => q.w - p.w);
  const tw = all.reduce((t, q) => t + q.w, 0), lit = Math.min(1, tw / 0.15);
  [[u.l0, u.c0], [u.l1, u.c1]].forEach(([U, C], i) => {
    const q = all[i];
    if (!q || !evGroup) { U.value.w = 0; return; }
    evGroup.localToWorld(DSH_V.set(q.l.x, q.l.y, q.l.z));
    U.value.set(DSH_V.x, DSH_V.y, DSH_V.z, lit * q.w / tw);
    const a = q.l.r0 < 3000 ? 0.06 : 0.2;
    C.value.set(Math.cos(a), Math.cos(a * 0.5));
  });
}
// NOT THE GAME (user 2026-12-01: "there can't be both original shadow and enhanced one. Enhanced lighting switches off psx
// under actor circular shadow and turns on proper ones, toggling off brings back circular shadows and turns the enhanced
// ones off"): the live round shadow (row 491) goes whenever the actor's lamp shadow is drawn - enhanced lighting + lamp
// shadows - no longer only with the blood pool option on too. The pool (492 / 493) keeps its own rule (dshSpillOn).
function dshLiveOff() { return typeof envOpt === 'function' && envOpt('envLight') && envOpt('envShadow'); }
function dshSpillOn() {
  return typeof envOpt === 'function' && envOpt('envLight') && envOpt('envShadow') && envOpt('envPool');
}
// PSX u 224..247 / v 112..135 over the quad: the last texel column and row fall outside it
function dshGeom() {
  const g = new THREE.BufferGeometry(), e = 23 / 24;
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, -1, 1, 0, -1, -1, 0, 1, 1, 0, 1]), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, e, 0, 0, e, e, e]), 2));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  return g;
}
// half extents and the pool's maximum scale for a spawn type (80074350)
function dshSize(t) {
  const d = DSH.d; if (!d) return null;
  const s = t < 0x32 ? d.size[t] : d.size2[Math.floor((t - 0x32) / 10)];
  return s ? {hx: s[0], hz: s[1], max: s[2]} : null;
}
// the record-port image of an actor (rec*.js r1cActor), or null
function dshPort(a) {
  for (const k of ['r0c', 'r0d', 'r0f', 'r10', 'r12', 'r13', 'r16', 'r1a', 'r1c', 'r1e', 'r1f', 'r20', 'r21']) if (a[k] && typeof a[k] === 'object') return a[k];
  return null;
}
// viewer mode: the game's fields as far as the ports carry them
function dshViewerState(a, sz) {
  const P = dshPort(a), e = a.e;
  let fl = 0, b0 = 0, d4 = 0, max = sz.max, hp = 1;
  if (P) {
    fl = P.Flags | 0; hp = P.Health | 0; b0 = P.ShadowY | 0; d4 = P.ShadowFlagD4 | 0;
    if (P.ShadowShown === false) max = 0;          // rec1c.js: the record's +0xD6 = 0 (no pool)
  } else if (a.r0b) {
    if (a.ai) b0 = a.ai.ShadowY | 0;                // rec0b.js: the stage 13 room 0 drop-in
    if (a.dead) { hp = 0; if (a.ai && a.ai.sub === 99) fl = 0x4007; }   // enem0b.c 800FA1C4: clip end with hp < 1
  } else if (e.behaviour < 0x0B && a.ai) {
    if (a.dead) { hp = -1; if (a.ai.sub === 7 && a.ai.ph >= 4) fl = 0x4001; else if (a.ai.fl) fl = a.ai.fl; }   // 800FB470 at death phase 3; sub 8 800FB4A0's 0x4003
  }
  return {fl, b0, d4, max, hp};
}
const DSH_RO = 3.5;   // see dshTick
// NOT THE GAME (option dshHeight, default on; user 2026-11-09: "the lickers have their circular shadow while being on
// the ceiling, this is impossible physically"). The game keeps the drop shadow on the floor under every actor whatever its
// height: 3/16's Licker hangs at y -4032 with its shadow at 0, on (S+0xD4 == 0) the whole time. Game mode only: the blob
// shrinks with the root's height over the shadow plane, full up to DSH_H0, gone at DSH_H1 (a leap fades it, the ceiling
// hides it). Off = the game's shadow.
const DSH_H0 = 400, DSH_H1 = 2400;
const dshHeightOn = () => { const e = document.getElementById('dshHeight'); return e ? e.checked : true; };
{ const e = document.getElementById('dshHeight');
  if (e) { try { const v = localStorage.getItem('dshHeight'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('dshHeight', e.checked ? '1' : '0'); } catch (x) {} }); } }
function dshTick() {
  if (!DSH.d || !Object.keys(DSH.mats).length || typeof evActors === 'undefined') return;
  if (!evGroup) { DSH.grp = null; return; }
  if (DSH.grp && DSH.grp.parent !== evGroup) DSH.grp = null;
  if (!DSH.grp) { DSH.grp = new THREE.Group(); DSH.grp.name = 'dropShadows'; DSH.grp.userData.shadow = true; evGroup.add(DSH.grp); }
  const game = typeof GVM !== 'undefined' && GVM.on, paused = !game && !!evSeq;
  const boost = typeof bloodOpacity === 'function' ? bloodOpacity() : 1;
  for (const [row, M] of Object.entries(DSH.mats)) {
    const v = (row === '491' ? 1 : boost) * (typeof sprOp === 'function' ? sprOp(M.userData.sprKey) : 1);
    if (M.opacity !== v) M.opacity = v;
  }
  const seen = new Set(), spill = dshSpillOn();
  for (const a of evActors) {
    const e = a.e;
    if (!e || e.item || e.behaviour === undefined || !a.meta || a.meta.id.startsWith('ITEM') || a.grp !== evGroup) continue;
    const sz = dshSize(e.behaviour); if (!sz) continue;
    let S = a.dsh;
    if (!S) {
      // renderOrder DSH_RO: after the room's light overlays (fps.js window light and candle light, 3: additive passes
      // over the room's own geometry that add floor texel x light). Drawn before them (0), the pool / drop shadow was
      // lit through as if it were not there: the church window's cookie put the bright floor planks back over the
      // death pool (user 2026-11-01: "Stage 0 room 000 window light makes blood puddle transparent"). Blood lying on the
      // floor covers the floor's light; the multiply lamp shadows (2) still draw before it, as before on the floor.
      const m = new THREE.Mesh(dshGeom(), DSH.mats['491']); m.frustumCulled = false; m.renderOrder = DSH_RO;
      S = a.dsh = {m, sx: 4096, sz: 4096, row: '491'}; DSH.grp.add(m);
    }
    if (S.m.parent !== DSH.grp) DSH.grp.add(S.m);
    S.m.renderOrder = DSH_RO;
    seen.add(S.m);
    let x, y, z, yaw, hx = sz.hx, hz = sz.hz, show, mx = sz.max;
    if (game) {
      const g = a.gvm && a.gvm.sh;
      show = !!g && g.on && a.o.visible;
      if (g) { x = g.t[0]; y = g.t[1]; z = g.t[2]; yaw = g.rot; S.sx = g.sx; S.sz = g.sz; S.row = String(g.row); hx = g.hx; hz = g.hz; }
      if (g && show && S.row === '491' && dshHeightOn()) {
        const k = Math.min(1, Math.max(0, 1 - (y - a.o.position.y - DSH_H0) / (DSH_H1 - DSH_H0)));
        if (k <= 0) show = false; else { hx *= k; hz *= k; }
      }
    } else {
      const st = dshViewerState(a, sz);
      mx = st.max;
      show = a.o.visible && !evDormant(a) && !st.d4 && DSH.on;
      if (!paused) {
        if (!(st.fl & 0x14000) || st.max <= S.sx) {
          if (st.b0 && st.hp > 0) { const s = 0x1000 + (st.b0 >> 1); S.sx = S.sz = s < 0 ? 0 : s; }
        } else {
          S.row = st.fl & 0x4000 ? '492' : '493';
          S.sx += 0x40; S.sz += 0x48;
        }
        if (!(st.fl & 0x14000) && !a.dead && S.row !== '491') { S.row = '491'; S.sx = S.sz = 4096; }   // a reset / revived actor
      }
      const anc = (DSH.d.anchor || {})[e.behaviour] || 0;
      const p = actorCoordWorld(a, anc < (a.meta.coords || 1) ? anc : 0);
      x = p[0]; z = p[2]; y = a.o.position.y - st.b0;
      yaw = Math.round(a.o.rotation.y * 2048 / Math.PI);
    }
    if (S.row === '491' && S.spill) dshSpillFree(S);     // alive again (a reset, a respawn): the next kill draws anew
    let mat = DSH.mats[S.row], kx = S.sx / 4096, kz = S.sz / 4096;
    // the lamp shadow stands in for it, in viewer and game mode alike - only where it is really drawn for this actor
    if (S.row === '491' && e.behaviour === 0x0F && typeof roachShadowOn === 'function' && roachShadowOn()) show = false;   // roachfx.js body shadow
    if (S.row === '491' && e.behaviour === 0x10 && typeof spiderShadowOn === 'function' && spiderShadowOn()) show = false;   // roachfx.js spider body shadow
    // roachfx.js (user 2026-11-29): no roach shadow at all (it hung under a leaping roach), no pool (a kill splatter instead)
    if (e.behaviour === 0x0F && (S.row === '491' ? typeof roachNoShadow === 'function' && roachNoShadow() : typeof roachNoPool === 'function' && roachNoPool())) show = false;
    if (S.row === '491' && (spill || dshLiveOff())) { if (a.shadow && a.shadow.visible) show = false; }
    else if (spill && mat) {
      // the game's clock: X from 4096 to the max at 0x40 a frame (Z 0x48), so the end scales are known up front
      const n = Math.max(0, Math.ceil((mx - 4096) / 0x40)), fx = 4096 + n * 0x40, fz = 4096 + n * 0x48;
      const p = n ? Math.min(1, Math.max(0, (S.sx - 4096) / (fx - 4096))) : 1, e = 1 - Math.pow(1 - p, DSH_SPILL.pow);
      if (!S.spill || S.spill.row !== S.row) {
        dshSpillFree(S);
        S.spill = {row: S.row, M: dshSpillMat(S.row)}; DSH.spills++; S.m.userData.dsh = S;
      }
      mat = S.spill.M;
      const k = DSH_SPILL.k0 + (1 - DSH_SPILL.k0) * e, f = Math.min(1, p / DSH_SPILL.fade);
      kx = Math.max(fx, S.sx) / 4096 * k; kz = Math.max(fz, S.sz) / 4096 * k;
      mat.userData.u.r.value = DSH_SPILL.r0 + (DSH_SPILL.r1 - DSH_SPILL.r0) * e;
      const v = boost * (typeof sprOp === 'function' ? sprOp(mat.userData.sprKey) : 1) * f * f * (3 - 2 * f);
      if (mat.opacity !== v) mat.opacity = v;
      S.p = p;
      dshGloss(mat.userData.u, x, y, z);
      const pr = typeof envProbe === 'function' ? envProbe(x, z) : [1, 1, 1];   // the room's light at the pool
      mat.userData.u.amb.value.set(pr[0], pr[1], pr[2]);
    }
    S.m.visible = show && DSH.on && !!mat;
    if (!S.m.visible) continue;
    if (S.m.material !== mat) S.m.material = mat;
    // the room OT's stencil rule (catalog_view.js otlMark ref 1): skip every pixel an actor-OT surface already owns
    // (stencil bit 2: actors, ot 2 sections), so a corpse is never under its own pool, as the game's room-OT shadow
    // can never cover an actor. Depth alone hid the corpse's parts lying under the pool's plane (pulled 40 to the eye)
    // (user 2026-11-03 and 11-15: "3/13 roaches are drawn under their blood puddles")
    if (!mat.userData.dshOt && typeof otlMark === 'function') { otlMark(mat, 1); mat.userData.dshOt = 1; }
    S.m.position.set(x, y, z);
    S.m.rotation.set(0, yaw * Math.PI / 2048, 0);
    S.m.scale.set(hx * kx, 1, hz * kz);
  }
  for (const m of [...DSH.grp.children]) if (!seen.has(m)) { DSH.grp.remove(m); if (m.userData.dsh) dshSpillFree(m.userData.dsh); }
}
// a corpse's pool goes (a revived / reset actor, the room left): its puddle with it; the next kill draws a new one
function dshSpillFree(S) {
  if (!S || !S.spill) return;
  if (S.m.material === S.spill.M) S.m.material = DSH.mats['491'];
  S.spill.M.map.dispose(); S.spill.M.userData.hm.dispose(); S.spill.M.dispose(); S.spill = null;
}
gameEvery(dshTick);
