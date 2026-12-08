// NOT THE GAME (option streetFx, user 2026-11-16, 7/1A9 helicopter crash street: "add more debris on the ground and
// some fallen leaves, create a falling leaves shader [...] also more smoke around the helicopter, like in the intro
// video when Ark gets out of it"; then "we have in game smoke sprites, use those", "everything needs to be consistent
// with game graphics, maybe using some of its native textures", "smoke can't come through geometry"). Layers, all our
// own; none touches the game's faces or state, and every picture is the game's, point-sampled:
//  - smoke: the game's smoke puff (FX_SPRITES kind A, its 7 frames) on camera-facing instanced quads, each puff's life
//    (rise, drift, growth, frame, fade) computed in the vertex shader from the clock and its seed. Sources sit on top
//    of the wreck's surfaces, and each quad is drawn as deep as its front (pulled its own radius along its eye ray,
//    the projection unchanged), the way the game sorts a board by its centre, so the hull behind it never cuts it.
//  - falling leaves: a few clumps cut from the room's tree crown picture, dropping, swaying and tumbling (vertex shader).
//  - leaf bed: crown clumps lying on the ground under the trees and drifted against the wall foot.
//  - debris: bricks wearing one brick of the room's brick picture, chunks wearing its rubble picture (12 / 8 triangles).
//  - crease: one sloped strip along the plaster wall's foot in the ground's grass picture, darker in the corner, with
//    crown clumps on it, dissolving into the ground (2 triangles per ground segment).
// Ground items sit on the room's own ground: a vertical probe through the room's triangles gives the height and the
// game's vertex colour there, which colours the item as the game colours the ground (texel x colour / 0x80).
// Own timer, viewer and game mode. Off = exactly the game.
const SFX = {
  rooms: {
    ROOM_7_1A9: {
      // game coords (y down). smoke: [x, y, z, puffs, size, rise, hot (0..1 fire glow at the base)]
      // (user 2026-11-16 "make smoke less dense 50 percent": half the puffs of the first pass). A source's y is lifted
      // onto the top of whatever surface is over it (sfxTop), so no puff starts inside the wreck.
      smoke: [[9200, -500, 3792, 7, 900, 5200, 0.6], [9048, -600, 2112, 7, 950, 5600, 0.6], [9124, -600, 1968, 5, 800, 5000, 0.6],
              [9020, -400, -1536, 6, 900, 5200, 0.6], [10500, -2800, 300, 11, 1500, 7500, 0.2], [11500, -4300, -1400, 10, 1600, 7500, 0.1],
              [10600, -6000, -4800, 8, 1500, 7000, 0.1], [12000, -1500, 1500, 7, 1300, 6000, 0.15],
              [10200, -7200, -3800, 8, 1700, 6500, 0], [11000, -6200, -1200, 8, 1700, 6500, 0], [9600, -7800, -6200, 5, 1500, 6000, 0]],
      // the plaster wall's street face (z -1999, x up to 10250, top y -3000, measured by raycast 2026-11-24): a puff below
      // its top is kept a little more than its half-width off the face, so the face never slices a billboard (user
      // 2026-11-24 "smoke gets cut" at the fire at x 9020 z -1536, 463 units off the wall); above the top it is free
      smokeWall: {z: -1999, x: [-15000, 10250], top: -3000},
      smokeFlow: 3, smokeAlpha: 0.32,   // continuous column: 3x the puffs, evenly staggered, each fainter (2026-11-24)
      wind: [260, 0, 80],   // game units per second, at the end of a puff's life (drift grows with age squared)
      trees: [[8696, 7559], [13378, 4583], [-9600, 5799], [-6540, 6619], [5960, 5999], [-3060, 6120], [2560, 6400],
              [-15220, 900], [3960, 5999], [2480, 8200], [-6619, 8420], [-14000, 6319], [-359, 5240]],
      // leaves: clumps of tex x tex texels cut from the crown picture (tile 9, opaque inside u/v), drawn size units wide
      // (the crown's own 20 units a texel); a few falling ("too dense": 40), a bed under the trees and along the wall
      leafPic: {tile: 9, u: [16, 192], v: [16, 184]},
      fall: {n: 40, r: 2600, y: [-6200, -2900], tex: 6, size: 120},
      bed: {n: 300, wall: 140, box: [-15000, 12000, -1950, 4700], near: 3800, tex: 6, size: 120},
      debrisPic: {brick: {tile: 10, u: [0, 126], v: [0, 126]}, rubble: {tile: 1, u: [2, 62], v: [0, 124]}},
      // the wall-foot strip: the plaster wall's face z -1999 over x, h up the wall, w out over the ground; the ground's
      // picture (tile 16, u 0..254 over 6145 units of x, v 42..84 over 1500 of z, as the street faces map it)
      crease: {spans: [[-15000, -7499], [-4500, 7480]], x: [-15000, 7480], z: -1999, w: 650, h: 230, seg: 1500, pic: {tile: 16, u: [0, 254], v: [42, 84], unit: [6145, 1500], origin: [-11999, 3999]}},
      debris: [  // [x, z, radius, bricks, chunks]
        [9000, 1200, 2600, 45, 50], [7500, -1500, 1500, 25, 60], [10800, 3600, 1600, 15, 25], [3000, 1000, 6000, 10, 20],
        [6600, -1650, 900, 18, 22], [4300, -1700, 800, 8, 12], [1800, -1700, 700, 5, 8], [-1500, -1720, 700, 4, 6]],   // last four: the foot of the concrete wall
      // user 2026-11-24 "remove most of the debris you made, leave 5-10% of closest to the helicopter ones": of every
      // piece above, only the debrisKeep share nearest the wreck (the centre of the smoke sources) is drawn; the same
      // pieces as before (the random draws are unchanged), the rest skipped. debrisKeep 1 = all of them.
      debrisKeep: 0.08,
      creaseOn: false,   // the wall-foot trim strip (sfxCrease), removed 2026-11-24
      noTile: [8, 9, 10],
    },
  },
  t: {value: 0}, grp: null, room: null, sig: '',
};
function sfxOn() { const e = document.getElementById('streetFx'); return e ? e.checked : true; }
function sfxRnd(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// the room's walkable faces as a list for the vertical probe: every face not on the excluded tiles and facing up or down
function sfxGround(C, no) {
  const T = [];
  for (let i = 0; i + 2 < C.length; i += 3) {
    const a = C[i], b = C[i + 1], c = C[i + 2];
    if (no.includes(a[8])) continue;
    const ux = b[0] - a[0], uz = b[2] - a[2], vx = c[0] - a[0], vz = c[2] - a[2];
    const ny = uz * vx - ux * vz, uy = b[1] - a[1], vy = c[1] - a[1];
    const nx = uy * vz - uz * vy, nz = ux * vy - uy * vx;
    if (Math.abs(ny) < 0.8 * Math.hypot(nx, ny, nz)) continue;   // steeper than ~37 degrees: a wall, not ground
    T.push([a, b, c, Math.min(a[0], b[0], c[0]), Math.max(a[0], b[0], c[0]), Math.min(a[2], b[2], c[2]), Math.max(a[2], b[2], c[2])]);
  }
  return T;
}
// height (game y) and vertex colour (0x80 = 1) of the highest ground face over (x, z), or null
function sfxProbe(T, x, z) {
  let best = null;
  for (const t of T) {
    if (x < t[3] || x > t[4] || z < t[5] || z > t[6]) continue;
    const [a, b, c] = t;
    const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]); if (Math.abs(d) < 1e-6) continue;
    const l0 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d;
    const l1 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d, l2 = 1 - l0 - l1;
    if (l0 < -1e-4 || l1 < -1e-4 || l2 < -1e-4) continue;
    const y = l0 * a[1] + l1 * b[1] + l2 * c[1];
    if (best && y >= best.y) continue;   // y down: the smallest y is the top surface
    best = {y, col: [11, 12, 13].map(k => (l0 * a[k] + l1 * b[k] + l2 * c[k]) / 128)};
  }
  return best;
}
// --- smoke: the game's own smoke puff, FX_SPRITES kind A (script particles 0x5B -> 0x800A08FC, events.js fxLoad):
// its 7 frames (rects + frame script from fx_sprites.py) played once over each puff's life, the sheet's grey multiplied
// to soot, warm at the base near the fires. Semi-transparent like the game's (flag 0x10).
async function sfxSmokeTex() {
  if (SFX.smk) return SFX.smk;
  const [j, bin] = await Promise.all([fetch('models/FX_SPRITES.json').then(r => r.json()), fetch('models/FX_SPRITES.bin').then(r => r.arrayBuffer())]);
  const k = j.kinds.find(q => q.name === 'A');
  const tex = new THREE.DataTexture(new Uint8Array(bin, k.off, 256 * 256 * 4), 256, 256, THREE.RGBAFormat);
  tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.flipY = false; tex.needsUpdate = true;
  // frame i = rect of frames[i][0], shown frames[i][1] game frames: the rects in order, with their share of the life
  const tot = k.frames.reduce((a, f) => a + f[1], 0); let acc = 0;
  const R = k.frames.map(f => { const r = k.rects[f[0]], o = [(k.u + r[0]) / 256, (k.v + r[1]) / 256, r[4] / 256, r[5] / 256, acc / tot]; acc += f[1]; return o; });
  return SFX.smk = {tex, R, n: R.length};
}
// the top of whatever room surface (the wreck included) lies over (x, z) above game y, or y itself
function sfxTop(Tall, x, y, z) { const h = sfxProbe(Tall, x, z); return h && h.y < y ? h.y - 80 : y; }
function fract1(v) { return v - Math.floor(v); }
function sfxSmoke(R, K, Tall) {
  const rnd = sfxRnd(1729), E = [], S = [], H = [];
  // continuous flow (user 2026-11-24: "make smoke not puffs that occasionally appear but flow continuously like a
  // proper smoke does"): smokeFlow x the puffs per source, one life per source, phases evenly staggered (a puff leaves
  // the base every life/n seconds), each fainter (smokeAlpha) so the column's density stays about the same.
  const F = R.smokeFlow || 1;
  for (const [x, y, z, n0, size, rise, hot] of R.smoke) {
    const n = n0 * F, life = 6 + 5 * rnd(), ph = rnd();
    for (let i = 0; i < n; i++) {
      const px = x + (rnd() - 0.5) * 300, pz = z + (rnd() - 0.5) * 300;
      E.push(px, -sfxTop(Tall, px, y, pz), -pz);
      S.push(fract1(ph + (i + 0.35 * rnd()) / n), size * (0.8 + 0.4 * rnd()), life * (0.95 + 0.1 * rnd()), rise * (0.9 + 0.2 * rnd()));
      H.push(hot, rnd() < 0.5 ? -1 : 1);
    }
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  g.setAttribute('iE', new THREE.InstancedBufferAttribute(new Float32Array(E), 3));
  g.setAttribute('iS', new THREE.InstancedBufferAttribute(new Float32Array(S), 4));
  g.setAttribute('iH', new THREE.InstancedBufferAttribute(new Float32Array(H), 2));
  g.instanceCount = H.length / 2;
  const M = new THREE.ShaderMaterial({
    uniforms: {uWall: {value: R.smokeWall ? new THREE.Vector4(-R.smokeWall.z, -R.smokeWall.top, R.smokeWall.x[0], R.smokeWall.x[1]) : new THREE.Vector4(0, 0, 1, 0)}, uAlpha: {value: R.smokeAlpha || 0.55}, uFlow: {value: R.smokeFlow > 1 ? 1 : 0}, uT: SFX.t, uWind: {value: new THREE.Vector3(R.wind[0], -R.wind[1], -R.wind[2])}, map: {value: K.tex},
               uR: {value: K.R.map(r => new THREE.Vector4(r[0], r[1], r[2], r[3]))}, uS: {value: K.R.map(r => r[4])}},
    transparent: true, depthWrite: false, depthTest: true,
    defines: {NF: K.n},
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
uniform float uT, uFlow; uniform vec3 uWind; uniform vec4 uWall; uniform vec4 uR[NF]; uniform float uS[NF];
attribute vec3 iE; attribute vec4 iS; attribute vec2 iH;
varying vec2 vUvA, vUvB; varying float vA, vK, vHot, vF;
void main() {
  float k = fract(uT / iS.z + iS.x);
  vec3 c = iE;
  // fast off the wreck, slowing as it cools. Flow mode (user 2026-11-24: "the starting point of smoke near the fire
  // goes in puffs"): a gentler start (slope 1.3 not 2) and puffs born at 0.9x size, so neighbours overlap at the base
  float ease = 1.0 - (1.0 - k) * (1.0 - k);
  c.y += iS.w * mix(ease, 0.85 * k + 0.15 * ease, uFlow);   // flow: nearly constant speed, no pile-up at the top
  c += uWind * iS.z * k * k;
  c.x += sin(uT * 0.37 + iS.x * 41.0) * 220.0 * k; c.z += cos(uT * 0.29 + iS.x * 23.0) * 220.0 * k;
  float kf = mix(k, 0.3 + 0.7 * k, uFlow);   // flow: skip the sheet's small 'puff appears' frames
  // the game's frame for this point of the life and the next one, crossfaded over the frame's time (user 2026-11-16:
  // "smoke animation needs interpolation and blending, the frame transition is too noticeable")
  vec4 r = uR[0], rn = uR[1]; float s0 = uS[0], s1 = uS[1];
  for (int i = 1; i < NF; i++) if (kf >= uS[i]) { r = uR[i]; s0 = uS[i]; rn = i + 1 < NF ? uR[i + 1] : uR[i]; s1 = i + 1 < NF ? uS[i + 1] : 1.0; }
  vF = clamp((kf - s0) / max(1e-4, s1 - s0), 0.0, 1.0);
  float s = iS.y * mix(0.5 + 1.5 * sqrt(k), 0.9 + 1.1 * sqrt(k), uFlow);
  // keep off the wall face (scene z < uWall.x is the street side) while below its top uWall.y; eased out over half a
  // puff above the top and past the wall's ends
  if (uWall.w > uWall.z) {
    float f = (1.0 - smoothstep(uWall.y, uWall.y + 0.5 * s, c.y - 0.5 * s)) * (1.0 - smoothstep(0.0, 0.5 * s, max(uWall.z - c.x, c.x - uWall.w)));
    c.z = min(c.z, mix(c.z, uWall.x - 0.65 * s, f));
  }
  vec4 mv = modelViewMatrix * vec4(c, 1.0);
  mv.xy += position.xy * vec2(r.z / r.w, 1.0) * s;
  // drawn as deep as the puff's front: pulled its radius along its own eye ray (x/y on screen unchanged), so a hull or
  // wall face through the puff's middle does not cut it; one wholly behind a wall stays hidden
  float d = length(mv.xyz); mv.xyz *= max(0.05, (d - 0.5 * s) / d);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
  vec2 q = vec2(iH.y > 0.0 ? position.x + 0.5 : 0.5 - position.x, 0.5 - position.y);
  vUvA = r.xy + q * r.zw; vUvB = rn.xy + q * rn.zw;
  vK = k; vHot = iH.x;
  vA = smoothstep(0.0, mix(0.08, 0.2, uFlow), k) * (1.0 - smoothstep(mix(0.75, 0.5, uFlow), 1.0, k));
  // flow: dense at the fire, thinning to the old per-column density by mid-height (user 2026-11-24: "too dense starting
  // from the middle and at the top [...] the starting point should be dense"): x1.4 at birth -> x0.55 from half life
  vA *= mix(1.0, mix(1.4, 0.4, smoothstep(0.05, 0.45, k)), uFlow);   // 2nd pass: top thinner (x0.4, fade from 0.5)
}`,
    fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D map; uniform float uT, uAlpha;
varying vec2 vUvA, vUvB; varying float vA, vK, vHot, vF;
void main() {
  #include <logdepthbuf_fragment>
  vec4 ta = texture2D(map, vUvA), tb = texture2D(map, vUvB);
  float aa = step(0.5, ta.a) * (1.0 - vF), ab = step(0.5, tb.a) * vF, a = aa + ab;
  if (a < 0.01) discard;
  float l = (dot(ta.rgb, vec3(0.33)) * aa + dot(tb.rgb, vec3(0.33)) * ab) / a;
  vec3 cool = vec3(0.30, 0.28, 0.26) * l;                           // the sheet's grey taken down to soot
  vec3 warm = vec3(1.0, 0.45, 0.16) * l;
  float hot = vHot * (1.0 - smoothstep(0.0, 0.35, vK)) * (0.9 + 0.1 * sin(uT * 3.0 + vK * 6.0));   // slow glow, no per-puff blink
  gl_FragColor = vec4(mix(cool, warm, hot), uAlpha * vA * a);
}`,
  });
  const m = new THREE.Mesh(g, M); m.frustumCulled = false; m.renderOrder = 12; m.userData.notTheGame = 'streetfx smoke';
  return m;
}
// --- the room's own pictures (user 2026-11-16: "everything needs to be consistent with game graphics, maybe using some
// of its native textures"): leaves, leaf bed, debris and the wall-foot crease all sample the room atlas, point-sampled,
// coloured like the game's room (texel x vertex colour / 0x80), alpha cut where the picture is transparent.
// uv of texel (u, v) of room tile t in the atlas (the plain 256-cell grid, or roomopt's packed atlas)
function sfxUv(A, t, u, v) {
  const AP = A.packed;
  if (AP && typeof roUv === 'function') { const a = roUv(AP, t, u, v); return [a[0] - 0.5 / AP.S, a[1] - 0.5 / AP.S]; }
  const cols = A.w / 256;
  return [((t % cols) * 256 + u) / A.w, (Math.floor(t / cols) * 256 + v) / A.h];
}
// atlas rect (x, y, w, h in uv) of texels u0..u0+w, v0..v0+h of tile t
function sfxRect(A, t, u0, v0, w, h) { const a = sfxUv(A, t, u0, v0), b = sfxUv(A, t, u0 + w, v0 + h); return [a[0], a[1], b[0] - a[0], b[1] - a[1]]; }
// alpha of the atlas texel at uv (the room map is a DataTexture; no data = treat as opaque)
function sfxAlpha(img, uv) {
  if (!img || !img.data) return 255;
  const x = Math.min(img.width - 1, Math.floor(uv[0] * img.width)), y = Math.min(img.height - 1, Math.floor(uv[1] * img.height));
  return img.data[(y * img.width + x) * 4 + 3];
}
// leaf clumps: n windows of s x s texels from the tree crown picture with a ragged share of opaque texels
function sfxLeafPatches(A, img, R, rnd, n, s) {
  const L = R.leafPic, out = [];
  for (let k = 0; k < 400 && out.length < n; k++) {
    const u = L.u[0] + Math.floor(rnd() * (L.u[1] - L.u[0] - s)), v = L.v[0] + Math.floor(rnd() * (L.v[1] - L.v[0] - s));
    let o = 0; for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) if (sfxAlpha(img, sfxUv(A, L.tile, u + x + 0.5, v + y + 0.5)) > 127) o++;
    const f = o / (s * s); if (f < 0.35 || f > 0.75) continue;   // a loose clump, not a solid block or a speck
    out.push(sfxRect(A, L.tile, u, v, s, s));
  }
  return out;
}
const SFX_TEX_FRAG = `#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D map;
varying vec2 vUv; varying vec3 vCol; varying float vFade, vSeed;
float sfxHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  #include <logdepthbuf_fragment>
  vec4 t = texture2D(map, vUv);
  if (t.a < 0.5) discard;
  if (vFade < 1.0 && sfxHash(gl_FragCoord.xy + vSeed * 91.0) > vFade) discard;   // fade by dither: depth stays correct
  gl_FragColor = vec4(t.rgb * vCol, 1.0);
}`;
// Leaves as dry leaves (user 2026-11-24, on the street's square clumps: "make leaves you created not square but more dry
// leave shaped, not highres"): the quad is cut to a leaf outline on a coarse LEAF_CELLS grid (blocky, like the game's
// own texels): a pointed oval along the quad's diagonal with a short stem, a darker midrib, a bite out of the edge on
// some, and a per-leaf curl in width. Colour: the crown picture's texel at that cell (point-sampled; its brightness only,
// tinted to dry brown, so a hole in the clump picture no longer makes a hole in the leaf), times the ground colour.
const LEAF_CELLS = 7.0;
const SFX_LEAF_FRAG = `#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D map;
varying vec2 vUv; varying vec3 vCol; varying float vFade, vSeed; varying vec2 vLp, vUs;
float sfxHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  #include <logdepthbuf_fragment>
  vec2 g = (floor(vLp * ${LEAF_CELLS.toFixed(1)}) + 0.5) / ${LEAF_CELLS.toFixed(1)};   // the cell's centre: blocky outline
  vec2 d = g - 0.5;
  float u = (d.x + d.y) * 0.7071 + 0.5, v = (d.y - d.x) * 0.7071;     // along / across the leaf (the diagonal)
  float h1 = fract(vSeed * 13.7), h2 = fract(vSeed * 71.3);
  float w = 0.27 * pow(max(sin(3.14159 * clamp((u - 0.12) / 0.86, 0.0, 1.0)), 0.0), 0.75) * (0.75 + 0.35 * h1);
  bool stem = u > 0.0 && u < 0.16 && abs(v) < 0.05;
  bool bite = h2 > 0.55 && length(vec2(u - (0.35 + 0.4 * h1), v - sign(h2 - 0.775) * w)) < 0.12;
  if (!stem && (abs(v) > w || bite)) discard;
  if (vFade < 1.0 && sfxHash(gl_FragCoord.xy + vSeed * 91.0) > vFade) discard;   // fade by dither: depth stays correct
  vec4 t = texture2D(map, vUv + (g - vLp) * vUs);              // the cell centre's texel: one colour per block
  float l = t.a < 0.5 ? 0.45 : dot(t.rgb, vec3(0.3, 0.55, 0.15));
  float h3 = fract(vSeed * 37.1);                                     // per leaf: some much darker brown (user 2026-11-24)
  vec3 dry = mix(vec3(1.35, 0.95, 0.55), vec3(0.75, 0.42, 0.22), h3 * h3) * (0.55 + 0.9 * l) * (0.85 + 0.3 * h1);
  if (stem || abs(v) < 0.04) dry *= 0.7;                              // stem and midrib
  gl_FragColor = vec4(dry * vCol * 0.6, 1.0);
}`;
function sfxQuadGeom(n) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  g.instanceCount = n; return g;
}
// --- falling leaves: a few clumps of the crown picture drop, sway and tumble down, lie a while, fade (vertex shader)
function sfxFalling(R, T, A, img, map) {
  const rnd = sfxRnd(4242), F = R.fall, P = [], G = [], C = [], U = [];
  const pat = sfxLeafPatches(A, img, R, rnd, 24, F.tex); if (!pat.length) return null;
  for (let i = 0; i < F.n; i++) {
    const t = R.trees[Math.floor(rnd() * R.trees.length)];
    const a = rnd() * 6.2832, r = Math.sqrt(rnd()) * F.r;
    const x = t[0] + Math.cos(a) * r, z = t[1] + Math.sin(a) * r, y = F.y[0] + (F.y[1] - F.y[0]) * rnd();
    const dx = 500 + 900 * rnd(), dz = (rnd() - 0.5) * 600;
    const hit = sfxProbe(T, x + dx, z + dz);
    const col = hit ? hit.col : [0.25, 0.25, 0.25];
    P.push(x, -y, -z, 11 + 8 * rnd());                                  // start (scene) + seconds per cycle
    G.push(hit ? -hit.y + 4 : -400, dx, -dz, rnd());                    // ground (scene y), drift, seed
    C.push(...col.map(c => c * 1.6));                                   // the crown is lit brighter than the ground under it
    U.push(...pat[Math.floor(rnd() * pat.length)]);
  }
  const g = sfxQuadGeom(F.n);
  g.setAttribute('iP', new THREE.InstancedBufferAttribute(new Float32Array(P), 4));
  g.setAttribute('iG', new THREE.InstancedBufferAttribute(new Float32Array(G), 4));
  g.setAttribute('iC', new THREE.InstancedBufferAttribute(new Float32Array(C), 3));
  g.setAttribute('iU', new THREE.InstancedBufferAttribute(new Float32Array(U), 4));
  const M = new THREE.ShaderMaterial({
    uniforms: {uT: SFX.t, map: {value: map}, uS: {value: F.size}}, side: THREE.DoubleSide,
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
uniform float uT, uS;
attribute vec4 iP, iG, iU; attribute vec3 iC;
varying vec2 vUv; varying vec3 vCol; varying float vFade, vSeed; varying vec2 vLp, vUs;
mat3 rx(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 ry(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
void main() {
  float seed = iG.w, cyc = fract(uT / iP.w + seed * 7.31);
  const float FALL = 0.75;                                            // in the air, then on the ground
  float f = min(cyc / FALL, 1.0), air = 1.0 - step(1.0, cyc / FALL);
  vec3 c = vec3(iP.x + iG.y * f, mix(iP.y, iG.x, f), iP.z + iG.z * f);
  float sw = sin(uT * 1.6 + seed * 31.0);
  c.x += sw * 200.0 * air; c.z += cos(uT * 1.1 + seed * 17.0) * 100.0 * air;
  vec3 v = vec3(position.x * uS, 0.0, position.y * uS);
  v = rx(air * (sw * 1.1 + 0.4)) * ry(seed * 6.2832 + uT * 1.4 * air) * v;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(c + v, 1.0);
  #include <logdepthbuf_vertex>
  vUv = iU.xy + (position.xy + 0.5) * iU.zw; vCol = iC; vSeed = seed; vLp = position.xy + 0.5; vUs = iU.zw;
  vFade = smoothstep(0.0, 0.04, cyc) * (1.0 - smoothstep(0.85, 1.0, cyc));
}`,
    fragmentShader: SFX_LEAF_FRAG,
  });
  const m = new THREE.Mesh(g, M); m.frustumCulled = false; m.userData.notTheGame = 'streetfx falling leaves';
  return m;
}
// --- leaf bed: crown clumps lying flat on the ground, under the trees and drifted against the wall foot
function sfxBed(R, T, A, img, map) {
  const rnd = sfxRnd(9001), P = [], C = [], U = [], B = R.bed;
  const pat = sfxLeafPatches(A, img, R, rnd, 32, B.tex); if (!pat.length) return null;
  const put = (x, z) => {
    const hit = sfxProbe(T, x, z); if (!hit || hit.y < -700) return;
    const b = 0.75 + 0.35 * rnd();
    P.push(x, -hit.y + 3 + rnd() * 2, -z, rnd());
    C.push(...hit.col.map(c => c * b));
    U.push(...pat[Math.floor(rnd() * pat.length)]);
  };
  for (let k = 0; k < B.n * 20 && P.length / 4 < B.n; k++) {
    const x = B.box[0] + (B.box[1] - B.box[0]) * rnd(), z = B.box[2] + (B.box[3] - B.box[2]) * rnd();
    let d = 1e9; for (const t of R.trees) d = Math.min(d, Math.hypot(t[0] - x, t[1] - z));
    if (rnd() < (d < B.near ? 1 : 0.15)) put(x, z);
  }
  const W = R.crease;
  for (let i = 0; i < B.wall; i++) put(W.x[0] + (W.x[1] - W.x[0]) * rnd(), W.z + 60 + Math.pow(rnd(), 2) * W.w * 0.9);
  const n = P.length / 4, g = sfxQuadGeom(n);
  g.setAttribute('iP', new THREE.InstancedBufferAttribute(new Float32Array(P), 4));
  g.setAttribute('iC', new THREE.InstancedBufferAttribute(new Float32Array(C), 3));
  g.setAttribute('iU', new THREE.InstancedBufferAttribute(new Float32Array(U), 4));
  const M = new THREE.ShaderMaterial({
    uniforms: {map: {value: map}, uS: {value: B.size}}, side: THREE.DoubleSide,
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
uniform float uS;
attribute vec4 iP, iU; attribute vec3 iC;
varying vec2 vUv; varying vec3 vCol; varying float vFade, vSeed; varying vec2 vLp, vUs;
void main() {
  float a = iP.w * 6.2832, c = cos(a), s = sin(a);
  vec2 q = position.xy * uS;
  vec3 p = iP.xyz + vec3(c * q.x - s * q.y, 0.0, s * q.x + c * q.y);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  #include <logdepthbuf_vertex>
  vUv = iU.xy + (position.xy + 0.5) * iU.zw; vCol = iC; vFade = 1.0; vSeed = iP.w; vLp = position.xy + 0.5; vUs = iU.zw;
}`,
    fragmentShader: SFX_LEAF_FRAG,
  });
  const m = new THREE.Mesh(g, M); m.frustumCulled = false; m.userData.notTheGame = 'streetfx leaf bed';
  return m;
}
// --- debris: bricks (a box, 12 triangles) wearing one brick of the room's brick picture, chunks (an octahedron,
// 8 triangles) wearing a piece of the room's rubble picture; flat shaded per face, lit by the ground's colour
function sfxDebris(R, T, A, map) {
  const rnd = sfxRnd(31337), out = [], D = R.debrisPic;
  const box = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();           // 12 triangles
  const oct = new THREE.OctahedronGeometry(0.5, 0);                     // 8 triangles
  for (const [geo, kind] of [[box, 0], [oct, 1]]) {
    const items = [];
    for (const [cx, cz, r, nb, nc] of R.debris) {
      const n = kind === 0 ? nb : nc;
      for (let i = 0, tries = 0; i < n && tries < n * 10; tries++) {
        const a = rnd() * 6.2832, d = r * Math.pow(rnd(), 0.8), x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
        const hit = sfxProbe(T, x, z); if (!hit || hit.y < -700) continue;
        items.push({x, z, hit}); i++;
      }
    }
    if (!items.length) continue;
    const keep = new Set(), K = R.debrisKeep == null ? 1 : R.debrisKeep;
    if (K < 1) {   // the wreck: the mean of the smoke sources
      const hx = R.smoke.reduce((a, q) => a + q[0], 0) / R.smoke.length, hz = R.smoke.reduce((a, q) => a + q[2], 0) / R.smoke.length;
      items.map((it, i) => [Math.hypot(it.x - hx, it.z - hz), i]).sort((p, q) => p[0] - q[0]).slice(0, Math.max(1, Math.round(items.length * K))).forEach(q => keep.add(q[1]));
    } else items.forEach((_, i) => keep.add(i));
    const M = new THREE.ShaderMaterial({
      uniforms: {map: {value: map}},
      vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 iC; attribute vec4 iU;
varying vec2 vUv; varying vec3 vCol; varying float vFade, vSeed;
void main() {
  vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vec3 n = normalize(mat3(modelMatrix * instanceMatrix) * normal);
  vCol = iC * (0.55 + 0.45 * clamp(dot(n, normalize(vec3(0.25, 1.0, 0.15))), 0.0, 1.0));
  vUv = iU.xy + uv * iU.zw; vFade = 1.0; vSeed = 0.0;
  gl_Position = projectionMatrix * viewMatrix * w;
  #include <logdepthbuf_vertex>
}`,
      fragmentShader: SFX_TEX_FRAG,
    });
    const im = new THREE.InstancedMesh(geo, M, keep.size);
    const Cc = new Float32Array(keep.size * 3), Uu = new Float32Array(keep.size * 4), o = new THREE.Object3D();
    let j = 0;
    items.forEach((it, i0) => {
      let sx, sy, sz, rc;
      if (kind === 0) {   // a brick (sometimes a half) at the wall's brick size: 3000 units per 126 texels
        const half = rnd() < 0.35, b = D.brick;
        sx = half ? 150 : 300; sy = 165; sz = 145;
        rc = sfxRect(A, b.tile, b.u[0] + Math.floor(rnd() * (b.u[1] - b.u[0] - 12)), b.v[0] + Math.floor(rnd() * (b.v[1] - b.v[0] - 7)), half ? 6 : 12, 7);
      } else {
        const s = 120 + 380 * Math.pow(rnd(), 2.2), c = D.rubble, w = Math.max(6, Math.round(s / 20));
        sx = s * (0.8 + 0.5 * rnd()); sy = s * (0.35 + 0.35 * rnd()); sz = s * (0.7 + 0.5 * rnd());
        rc = sfxRect(A, c.tile, c.u[0] + Math.floor(rnd() * (c.u[1] - c.u[0] - w)), c.v[0] + Math.floor(rnd() * (c.v[1] - c.v[0] - w)), w, w);
      }
      o.position.set(it.x, -it.hit.y + sy * 0.3, -it.z);                // a little sunk into the ground
      o.rotation.set((rnd() - 0.5) * (kind === 0 ? 0.9 : 0.4), rnd() * 6.2832, (rnd() - 0.5) * (kind === 0 ? 0.9 : 0.4));
      if (!keep.has(i0)) return;   // its random draws are taken all the same, so the kept pieces stay as they were
      const i = j++;
      o.scale.set(sx, sy, sz); o.updateMatrix(); im.setMatrixAt(i, o.matrix);
      Cc.set(it.hit.col.map(c => c * 1.15), i * 3); Uu.set(rc, i * 4);
    });
    im.geometry = geo.clone();
    im.geometry.setAttribute('iC', new THREE.InstancedBufferAttribute(Cc, 3));
    im.geometry.setAttribute('iU', new THREE.InstancedBufferAttribute(Uu, 4));
    im.frustumCulled = false; im.userData.notTheGame = 'streetfx debris';
    out.push(im);
  }
  return out;
}
// --- the wall-foot crease (user 2026-11-16: "make the ground/wall transition blend realistically ... a special lowpoly
// piece imitating dirt and leaves accumulation in the crease", then "should blend nicely, no sharp edge" and "one of those
// ground / building height blending shaders"): a three-row strip along the plaster wall's foot (wall band, a low fillet
// in the corner, ground band), two triangles per segment and row. It wears the ground's own grass picture, mapped
// exactly as the street faces map it and unfolded up the wall, and is drawn over the room as a soft decal. Its cover is
// a height blend: how deep in the crease (1 in the corner, 0 at both outer edges) plus each texel's own "height"
// (brightness: tufts stand above dirt) plus a smooth noise along the wall, through a narrow smoothstep; so dirt and
// grass climb the wall and creep out on the ground in an uneven line that fades out, never a straight cut.
function sfxCrease(R, T, A, map) {
  // user 2026-11-24 "get rid of the trim pieces you made to blend wall and grass": off (creaseOn false); the strip's
  // code and data are kept, creaseOn true brings it back
  if (!R.crease || !R.creaseOn) return null;
  const W = R.crease, P = [], E = [], Q = [], idx = [];
  const rows = [];                                                    // per x: [game y, game z, unfolded z, depth e]
  // only where the wall stands (W.spans: its foot's x runs, not across the gate passage); at a span's ends the corner
  // depth goes to 0 too, so the cover thins out along x over one segment instead of stopping square
  W.spans.forEach(([x0, x1], si) => {
    const n = Math.max(1, Math.round((x1 - x0) / W.seg));
    for (let k = 0; k <= n; k++) {
      const xx = x0 + (x1 - x0) * k / n, hit = sfxProbe(T, xx, W.z + W.w * 0.5); if (!hit) continue;
      const ec = k === 0 || k === n ? 1 : 0;
      rows.push([xx, hit.col, [[hit.y - W.h, W.z + 4, W.z - W.h, 1], [hit.y - 45, W.z + 40, W.z - 5, ec], [hit.y - 3, W.z + W.w, W.z + W.w, 1]], si]);
    }
  });
  for (const [x, col, pr] of rows) for (const [y, z, uz, e] of pr) { P.push(x, -y, -z); E.push(...col, e, uz); }
  for (let i = 0; i + 1 < rows.length; i++) if (rows[i][3] === rows[i + 1][3]) for (let r = 0; r < 2; r++) {
    const a = i * 3 + r, b = a + 1, c = a + 3, d = a + 4; idx.push(a, b, c, c, b, d);
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('cA', new THREE.BufferAttribute(new Float32Array(E.filter((_, k) => k % 5 < 4)), 4));
  g.setAttribute('cZ', new THREE.BufferAttribute(new Float32Array(E.filter((_, k) => k % 5 === 4)), 1));
  g.setIndex(idx);
  const G = W.pic, L = R.leafPic;
  const M = new THREE.ShaderMaterial({
    uniforms: {map: {value: map}, uG: {value: new THREE.Vector4(...sfxRect(A, G.tile, G.u[0], G.v[0], G.u[1] - G.u[0], G.v[1] - G.v[0]))},
               uGo: {value: new THREE.Vector4(G.origin[0], G.origin[1], G.unit[0], G.unit[1])},
               uL: {value: new THREE.Vector4(...sfxRect(A, L.tile, L.u[0], L.v[0], L.u[1] - L.u[0], L.v[1] - L.v[0]))},
               uLs: {value: new THREE.Vector2((L.u[1] - L.u[0]) * 20, (L.v[1] - L.v[0]) * 20)}},
    side: THREE.DoubleSide, transparent: true, depthWrite: false,
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec4 cA; attribute float cZ;
varying vec2 vG; varying vec3 vCol; varying float vE;
void main() {
  vG = vec2(position.x, cZ); vCol = cA.rgb; vE = cA.a;               // game x, z unfolded up the wall
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D map; uniform vec4 uG, uL, uGo; uniform vec2 uLs;
varying vec2 vG; varying vec3 vCol; varying float vE;
float sfxHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float sfxNoise(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(sfxHash(vec2(i, 7.0)), sfxHash(vec2(i + 1.0, 7.0)), f); }
void main() {
  #include <logdepthbuf_fragment>
  // the street's own mapping: u from x (origin, units per repeat), v grows as z falls
  vec2 f = vec2(fract((vG.x - uGo.x) / uGo.z), fract((uGo.y - vG.y) / uGo.w));
  vec4 t = texture2D(map, uG.xy + f * uG.zw);
  vec2 cl = floor(vG / 360.0);
  vec4 l = texture2D(map, uL.xy + fract(vG / uLs + sfxHash(cl) * 0.37) * uL.zw);
  float deep = 1.0 - vE;
  float leaf = (l.a > 0.5 && sfxHash(cl * 1.7 + 3.1) < 0.6 * deep) ? 1.0 : 0.0;
  vec3 c = mix(t.rgb, l.rgb * 1.3, leaf);
  // height blend: depth in the crease + the texel's height + a slow wobble along the wall
  float th = dot(t.rgb, vec3(0.299, 0.587, 0.114)) / max(0.05, dot(texture2D(map, uG.xy + vec2(0.5) * uG.zw).rgb, vec3(0.333)) * 2.0);
  float n = sfxNoise(vG.x / 900.0) * 0.6 + sfxNoise(vG.x / 260.0 + 13.0) * 0.4;
  float hb = deep + (th - 0.5) * 0.55 + (n - 0.5) * 0.7 + leaf * 0.25;
  float a = smoothstep(0.32, 0.62, hb) * (1.0 - smoothstep(0.75, 1.0, vE));
  if (a < 0.01) discard;
  float shade = mix(0.6, 1.0, smoothstep(0.0, 0.6, vE));             // dirt and shade in the corner
  vec3 o = c * vCol * shade;
  gl_FragColor = vec4(floor(o * 31.0 + 0.5) / 31.0, a);               // the game's 5-bit colour steps
}`,
  });
  const m = new THREE.Mesh(g, M); m.frustumCulled = false; m.renderOrder = 5; m.userData.notTheGame = 'streetfx crease';
  return m;
}
function sfxClear() {
  if (!SFX.grp) return;
  SFX.grp.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  if (SFX.grp.parent) SFX.grp.parent.remove(SFX.grp);
  SFX.grp = null;
}
async function sfxBuild(id, sig) {
  const R = SFX.rooms[id], C = cur.d.corners; if (!R || !C) return;
  const K = await sfxSmokeTex().catch(() => null);
  if (SFX.sig !== sig || SFX.grp) return;                               // left the room meanwhile, or built already
  let rm = null; scene.traverse(o => { if (!rm && o.isMesh && o.geometry.attributes.otb && o.material.map) rm = o; });
  const A = cur.d.atlas, map = rm && rm.material.map, img = map && map.image;
  const t0 = performance.now(), T = sfxGround(C, R.noTile), Tall = sfxGround(C, [9, 10]);
  SFX.grp = new THREE.Group(); SFX.grp.userData.notTheGame = 'streetfx';
  if (map && A) SFX.grp.add(...[sfxFalling(R, T, A, img, map), sfxBed(R, T, A, img, map), sfxCrease(R, T, A, map), ...sfxDebris(R, T, A, map)].filter(Boolean));
  if (K) SFX.grp.add(sfxSmoke(R, K, Tall));
  scene.add(SFX.grp);
  SFX.stat = {ground: T.length, ms: Math.round(performance.now() - t0), parts: SFX.grp.children.map(m => (m.userData.notTheGame || '') + ':' + (m.count || m.geometry.instanceCount))};
}
function sfxTick(now) {
  requestAnimationFrame(sfxTick);
  if (typeof fxNow === 'function') now = fxNow(now);   // NOT THE GAME: the effects clock, held in photo mode (photomode.js)
  SFX.t.value = now / 1000;
  const id = typeof cur !== 'undefined' && cur && cur.d && cur.d.id, R = sfxOn() && id && SFX.rooms[id];
  const sig = R ? id + '|' + (cur.d.corners ? cur.d.corners.length : 0) : '';
  if (sig !== SFX.sig || (SFX.grp && SFX.grp.parent !== scene && (SFX.grp = null, true))) { sfxClear(); SFX.sig = sig; if (R && typeof scene !== 'undefined') sfxBuild(id, sig); }
}
requestAnimationFrame(sfxTick);
{
  const e = document.getElementById('streetFx');
  if (e) { try { const v = localStorage.getItem('streetFx'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('streetFx', e.checked ? '1' : '0'); } catch (x) {} }); }
}
