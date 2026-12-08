// Rooms: 3/241 (replaces the game's cloud shell), 0/0A4 (behind the windows). Per-room look in SKY_DOME.
// NOT THE GAME (option skyDome "night sky", F10 Lighting and effects, default on; user 2026-11-14 on 3/241 Prison 2F:
// "has sky textures, ... make a sky shader that will show faint clouds on a dark sky going to completely black on horizon
// and below").
// What the game has (measured ROOM_3_241): the sky is a partial shell of 86 faces, atlas tile 10 = page 15 CLUT 448,480,
// uv 0-255 x 0-110 (a cloud strip), x -11007..4343, y -4325..799, z -8941..8983 round a room of about +-2200. Its texels
// run (0,0,8) (half of them) to (65,74,82) at the brightest, drawn unlit with vertex colours 42-53 (/128): on screen the
// sky is (0,0,3) and the clouds reach about (26,30,33). The game's fixed cameras see it only through the openings; the
// free camera sees the shell's edges and the black beyond it.
// What this does, per room in SKY_DOME: the shell's texels go to alpha 0 IN THE ATLAS (the room's alphaTest drops them,
// as skycut.js), and the whole sky is drawn first, behind everything, by one full-screen triangle (no other geometry):
// the view ray per pixel; above the horizon a cloud layer (value-noise fbm on a plane overhead, drifting slowly) in the
// shell's own colours, fading to black towards the horizon; black at and below it.
// Off: the texels go back and the triangle is hidden (exactly the game).
const SKY_DOME = {
  ROOM_3_241: {hide: [{page: 15, bpp: 0, cx: 448, cy: 480, box: [0, 0, 255, 110]}],
    sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, fade: 0.3, scale: 1.6, drift: 0.004},
  // 0/0A4 church side corridor (user 2026-11-14: "apply skydome outside 0/0A4 so that the sky is visible out of windows").
  // Its four windows (x -3750, tiles 11-14, flags 22: additive glass, pane texels alpha 128) open onto nothing: the
  // black clear colour showed through. No game sky to hide; the sky is drawn behind them. The view out is low (the
  // windows reach about 25 degrees up from the corridor), so the black horizon band is narrower here (fade 0.2, about
  // 12 degrees). Clouds dimmer than 3/241 (user: brighter ones "too bright, creates skybox void effect"): only a hint of
  // cloud under the panes' own grey.
  // 2/000 courtyard by the gate (user 2026-11-14: "add skydome to 2/000"). Outdoors, nothing overhead: the black clear
  // colour was the sky; skyCut already cuts the painted backdrop's flat sky out and mansion3d draws the mansion in front.
  // The 3/241 look.
  ROOM_2_000: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, fade: 0.3, scale: 1.6, drift: 0.004},
  // 10/129 (user 2026-11-14: "add skydome to 10/129"). The 3/241 look, but the sky starts higher: low 0.27 (sin of the
  // elevation, about 16 degrees) black, full by 0.47. The user drew the line ("raise cloud level to here to hide the
  // entrance"): at the stairs down to the entrance a lower sky showed past where nothing is modelled. Measured from the
  // user's camera (-7337, 1919, 7014), fov 40: the drawn line is at sin 0.29.
  ROOM_10_129: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.27, fade: 0.2, scale: 1.6, drift: 0.004},
  // 10/000 Gutter (user 2026-11-14, drew the line where the sky should start). Measured from the user's camera
  // (5093, 4766, 12689), fov 40: the line is at sin 0.19-0.22, so low 0.2 (about 12 degrees), full by 0.4.
  ROOM_10_000: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.2, fade: 0.2, scale: 1.6, drift: 0.004},
  // 10/069 Gutter (user 2026-11-14, drew the line): from the user's camera (900, 3076, 23470), fov 40, the line is at
  // sin 0.09-0.11, so low 0.1 (about 6 degrees), full by 0.3.
  ROOM_10_069: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.1, fade: 0.2, scale: 1.6, drift: 0.004},
  // 10/0D2 Gutter (user 2026-11-14, drew the line): from the user's camera (326, 3377, 19464), fov 40, the line is at
  // sin 0.10-0.12, so low 0.11 (about 6 degrees), full by 0.31.
  ROOM_10_0D2: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.11, fade: 0.2, scale: 1.6, drift: 0.004},
  // 10/2D2 Ropeway Area (user 2026-11-14, drew the line): from the user's camera (-2423, 1726, 18780), fov 40, looking
  // up the pylon, the line is at sin 0.51-0.57, so low 0.5 (about 30 degrees), full by 0.7.
  // dark: the cliff wall behind the far fence (world z > 19500; world y up) ended in a hard grey edge against the black
  // sky (user: "better fade to dark", "blend the edges better to hide"). Its top is a stepped profile (the highest vertex
  // per 1500-unit column, measured: y 1500 / 3000 / 4500 / 6000); the wall is drawn as it is up to `band` below that
  // profile and fades to black at the edge itself, so the cliff stays and only its outline goes. (Tried and rejected:
  // a flat height fade, 3800-5800 left the lower steps outlined, 2400-4000 blacked out the whole cliff.) The pylon
  // (z 10500..13500) is outside the box. The stepped columns (x -4459..2978, game top y 3000 / 4500) are continued up
  // to y 6000 by the room fill (mods/roomfill/ROOM_10_2D2.json, tools/cliff2d2.js; user: "extend the cliff missing
  // geometry and fade it out with the rest of it"), so the profile is one level line and the whole top fades alike.
  ROOM_10_2D2: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.5, fade: 0.2, scale: 1.6, drift: 0.004,
    // side: the cliff continued 3 columns past its -x end (to x -8959, same fill) fades out sideways: black at -8959,
    // as drawn from -5500 (user: "this side of the cliff too")
    dark: {top: [[-8959, 6000], [12067, 6000]], band: 1200, side: [-8959, -5500],
      box: [-1e9, 1e9, 19500, 1e9]}},
  // 10/344 Ropeway Area (user 2026-11-14, drew the line): from the user's camera (-8297, 2438, 3648), fov 40, the line
  // is at sin 0.20-0.21, so low 0.2 (about 12 degrees), full by 0.4.
  ROOM_10_344: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.2, fade: 0.2, scale: 1.6, drift: 0.004},
  // 10/3A6 Ropeway Area (user 2026-11-14, drew the line): from the user's camera (-4464, 2537, 10092), fov 40, the line
  // is at sin 0.31-0.36, so low 0.32 (about 19 degrees), full by 0.52.
  ROOM_10_3A6: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.32, fade: 0.2, scale: 1.6, drift: 0.004},
  // 10/41D Ropeway Area (user 2026-11-14, drew the line): from the user's camera (-770, 2545, 13920), the line is at
  // sin 0.249-0.263, so low 0.25 (about 14.5 degrees), full by 0.45. The cliff below is extended up (roomfill cliffup.js).
  ROOM_10_41D: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.25, fade: 0.2, scale: 1.6, drift: 0.004},
  // 10/46B Ropeway Area bridge (user 2026-11-14, drew the line): from the user's camera (1664, 3544, 11137), the line is
  // at sin 0.141-0.169, so low 0.15 (about 8.6 degrees), full by 0.35.
  ROOM_10_46B: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.15, fade: 0.2, scale: 1.6, drift: 0.004},
  // 11/0A5 Heli Port (user 2026-11-14, drew the line): from the user's camera (-10438, -716, 7358), fov 40, the line is
  // at sin 0.372-0.414, so low 0.38 (about 22 degrees), full by 0.58.
  ROOM_11_0A5: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.38, fade: 0.2, scale: 1.6, drift: 0.004},
  // 2/05F Mansion front (user 2026-11-14, drew the line): from the user's camera (9685, 4415, 13218), fov 40, the line is
  // at sin 0.196-0.215, so low 0.2 (about 11.5 degrees), full by 0.4.
  ROOM_2_05F: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.2, fade: 0.2, scale: 1.6, drift: 0.004},
  // 2/0DA Mansion courtyard: user line 2026-11-14 from camera (15170,2349,-12621) at sin 0.151-0.158
  ROOM_2_0DA: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.15, fade: 0.2, scale: 1.6, drift: 0.004},
  // 3/000 Prison 1F: user lines 2026-11-14 from camera (-401,2007,10959); the full-width one at sin 0.140-0.155 (the short upper one 0.146-0.170)
  ROOM_3_000: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.15, fade: 0.2, scale: 1.6, drift: 0.004},
  // 3/207 Prison yard: user line 2026-11-14 from camera (-12911,2102,-4275) at sin 0.280-0.306
  // 2026-11-15 with the tower3d cab on top: user "try lowering sky level here", line drawn about 58% of the way from the
  // cab roof down to the yard wall lamp = world height ~6900 on the shaft face: sin 0.19 from (-12911,2102,-4275), 0.27
  // from (-5167,1951,-4542); low 0.18 (black up to about 10 degrees), full by 0.38
  ROOM_3_207: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.18, fade: 0.2, scale: 1.6, drift: 0.004},
  // 7/000 Street Area (user 2026-11-16: a line drawn over a screenshot, then "skydome"). User camera fitted from the
  // screenshot (door corners + the two door lamps, rms 1.6 px): about (8000, 2620, 11700), pitch 7 deg; the line is at
  // sin 0.19-0.25 (lower to the right), so low 0.21 (about 12 degrees), full by 0.41.
  ROOM_7_000: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.21, fade: 0.2, scale: 1.6, drift: 0.004},
  // 7/075 Street Area (user 2026-11-16, drew the line): camera fitted from the screenshot (gate post lamps, railing,
  // 3 wall lamps; rms 2.4 px) about (-12900, 2330, 1000) looking +x; the line is at sin 0.225-0.257, so low 0.23.
  ROOM_7_075: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.23, fade: 0.2, scale: 1.6, drift: 0.004},
  // A/117 City Area (user 2026-11-16, drew the line): camera fitted from the screenshot (truck lettering, wheel and
  // corner, both lamp poles, the poster board; rms 2.4 px) about (-1940, 3790, 34700) looking -z; line at sin
  // 0.232-0.256, so low 0.24.
  ROOM_A_117: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.24, fade: 0.2, scale: 1.6, drift: 0.004},
  // 7/0E2 Street Area riverside walk (user 2026-11-16, drew the line): camera fitted from the screenshot (bridge pillar
  // lamp, parapet joints, lamp post, flower pot; rms 5 px) about (-100, 1490, 16240) looking -z; line at sin
  // 0.167-0.185, so low 0.17.
  ROOM_7_0E2: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.17, fade: 0.2, scale: 1.6, drift: 0.004},
  // 7/1A9 street area: user's line at sin 0.24-0.27 from the fitted camera (6722,2772,1219) looking -x, rms 10.6 px
  ROOM_7_1A9: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.25, fade: 0.2, scale: 1.6, drift: 0.004},
  // A/06A City Area rooftop (user 2026-11-17: "Add a sky", drew the line): camera (48581, 3832, 5724) looking -x, fov 40;
  // line at sin 0.108-0.129, so low 0.11 (about 6 degrees), full by 0.31.
  ROOM_A_06A: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.11, fade: 0.2, scale: 1.6, drift: 0.004},
  // 7/12A street area (user 2026-11-16 "add a skydome on top", after wallTop carried the roofs up): the street is a
  // narrow canyon, so only high elevations see sky; the horizon band stays black below sin 0.2
  ROOM_7_12A: {sky: [0.0, 0.004, 0.016], cloud: [0.105, 0.12, 0.135], cover: 0.5, low: 0.2, fade: 0.2, scale: 1.6, drift: 0.004},
  ROOM_0_0A4: {sky: [0.0, 0.002, 0.008], cloud: [0.075, 0.085, 0.095], cover: 0.5, fade: 0.2, scale: 1.6, drift: 0.004},
};
const SD = {mesh: null, px: null, saved: null, id: null,
  dk: {value: new THREE.Vector4(0, 1, 0, 0)}, dkBox: {value: new THREE.Vector4(-1e9, 1e9, -1e9, 1e9)},
  dkTop: {value: Array.from({length: 8}, () => new THREE.Vector2())}, dkN: {value: 0}, dkSide: {value: new THREE.Vector2(-1e9, -1e9 + 1)}};
// room walls fading to black (per room `dark`, inside box = world x0,x1,z0,z1): either by world height (y = [as drawn,
// black]) or below a top profile (top = [[x, y], ...] by world x, linear between; band = how far below the edge the fade
// starts); from otShader (catalog_view.js) on every room material; dk.z 0 = untouched, dk.w 1 = profile mode
function sdShader(sh) {
  sh.uniforms.sdDk = SD.dk; sh.uniforms.sdDkBox = SD.dkBox; sh.uniforms.sdDkTop = SD.dkTop; sh.uniforms.sdDkN = SD.dkN; sh.uniforms.sdDkSide = SD.dkSide;
  sh.vertexShader = 'varying vec3 vSdW;\n' + sh.vertexShader.replace('#include <project_vertex>',
    '#include <project_vertex>\nvSdW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  sh.fragmentShader = 'varying vec3 vSdW;\nuniform vec4 sdDk, sdDkBox;\nuniform vec2 sdDkTop[8];\nuniform int sdDkN;\nuniform vec2 sdDkSide;\n' + sh.fragmentShader.replace('#include <dithering_fragment>',
    `if (sdDk.z > 0.5 && vSdW.x > sdDkBox.x && vSdW.x < sdDkBox.y && vSdW.z > sdDkBox.z && vSdW.z < sdDkBox.w) {
	if (sdDk.w > 0.5) {
		float t = sdDkTop[0].y;
		for (int i = 1; i < 8; i++) {
			if (i >= sdDkN) break;
			if (vSdW.x >= sdDkTop[i - 1].x) t = mix(sdDkTop[i - 1].y, sdDkTop[i].y, clamp((vSdW.x - sdDkTop[i - 1].x) / (sdDkTop[i].x - sdDkTop[i - 1].x), 0.0, 1.0));
		}
		gl_FragColor.rgb *= smoothstep(0.0, sdDk.y, t - vSdW.y) * smoothstep(sdDkSide.x, sdDkSide.y, vSdW.x);
	} else gl_FragColor.rgb *= 1.0 - smoothstep(sdDk.x, sdDk.y, vSdW.y);
}
#include <dithering_fragment>`);
}
function sdOn() { const e = typeof document !== 'undefined' && document.getElementById('skyDome'); return e ? e.checked : true; }
function sdMesh() {
  if (SD.mesh) return SD.mesh;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  // the cloud noise from a texture (2026-12-03, Quest v7: the in-shader hash gave the cells' shared corners different
  // values on the headset's GPU, so the sky showed straight-edged blocks, then triangles with the octaves turned; user
  // marked them). 128 x 128 random bytes, repeat, bilinear + mipmaps: value noise that is continuous everywhere.
  const NZ = 128, nz = new Uint8Array(NZ * NZ * 4);
  // random texels, blurred (wrapping box 5 x 5, twice) and stretched back to 0..255: raw random texels showed the
  // bilinear grid as faint straight lines, smooth ones do not
  let sd = 0x2F6E2B1, v = new Float32Array(NZ * NZ);
  for (let i = 0; i < v.length; i++) { sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0; v[i] = sd / 4294967296; }
  for (let pass = 0; pass < 4; pass++) {
    const o = new Float32Array(v.length), hz = pass & 1;
    for (let y = 0; y < NZ; y++) for (let x = 0; x < NZ; x++) { let a = 0; for (let k = -2; k <= 2; k++) a += hz ? v[y * NZ + ((x + k + NZ) % NZ)] : v[((y + k + NZ) % NZ) * NZ + x]; o[y * NZ + x] = a / 5; }
    v = o;
  }
  let lo = 1, hi = 0; for (const x of v) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
  for (let i = 0; i < v.length; i++) { nz[i * 4] = nz[i * 4 + 1] = nz[i * 4 + 2] = Math.round(255 * (v[i] - lo) / (hi - lo)); nz[i * 4 + 3] = 255; }
  const nt = new THREE.DataTexture(nz, NZ, NZ, THREE.RGBAFormat);
  nt.wrapS = nt.wrapT = THREE.RepeatWrapping; nt.magFilter = THREE.LinearFilter; nt.minFilter = THREE.LinearMipmapLinearFilter;
  nt.generateMipmaps = true; nt.needsUpdate = true;
  const m = new THREE.ShaderMaterial({
    uniforms: {uN: {value: nt}, uSky: {value: new THREE.Vector3()}, uCloud: {value: new THREE.Vector3()}, uCover: {value: 0.5},
               uFade: {value: 0.3}, uLow: {value: 0}, uScale: {value: 1.6}, uTime: {value: 0}},
    vertexShader: `varying vec3 vDir;
      void main() {
        vec4 v = inverse(projectionMatrix) * vec4(position.xy, -1.0, 1.0);   // near plane: at the far plane w ~ 1/far loses its sign
        vDir = (inverse(viewMatrix) * vec4(v.xyz / v.w, 0.0)).xyz;
        gl_Position = vec4(position.xy, 0.99999, 1.0);
      }`,
    fragmentShader: `varying vec3 vDir;
      uniform vec3 uSky, uCloud; uniform float uCover, uFade, uLow, uScale, uTime; uniform sampler2D uN;
      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }   // the dither only
      float vn(vec2 p) { return texture2D(uN, p / 32.0).r; }   // blurred over ~4 texels: 4 texels a unit
      float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.1; a *= 0.5; } return s; }
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y, k = smoothstep(uLow, uLow + uFade, h);   // world +y is up; black up to uLow above the horizon
        vec3 c = vec3(0.0);
        if (k > 0.0) {
          vec2 p = d.xz / (h + 0.08) * uScale + vec2(uTime, uTime * 0.37);
          float n = fbm(p), cl = smoothstep(uCover - 0.12, uCover + 0.25, n);
          float lit = 0.75 + 0.5 * fbm(p * 2.0 + 3.7);   // a little texture inside the clouds
          c = (uSky + uCloud * cl * lit) * k;
        }
        c += (h21(gl_FragCoord.xy) - 0.5) / 255.0;      // dither: these values are a handful of 8-bit steps
        gl_FragColor = vec4(max(c, 0.0), 1.0);
      }`,
    depthTest: false, depthWrite: false});
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false; mesh.renderOrder = -100; mesh.name = 'skydome';
  mesh.onBeforeRender = () => { m.uniforms.uTime.value = (typeof fxNow === 'function' ? fxNow() : performance.now()) / 1000 * (SD.drift || 0); };
  return SD.mesh = mesh;
}
// the shell's texels: alpha 0 while on, the saved alpha back when off
function sdHide(L, on) {
  const A = cur && cur.d && cur.d.atlas, tx = cur && (cur.srcTex || cur.tex); if (!A || !tx || !tx.image || !tx.image.data) return;
  const px = tx.image.data;
  if (SD.px !== px) { SD.px = px; SD.saved = null; }
  if (!on) { if (SD.saved) { for (const [i, a] of SD.saved) px[i * 4 + 3] = a; SD.saved = null; tx.needsUpdate = true; } return; }
  const cols = A.w / 256, sv = SD.saved || new Map(); let n = 0;
  A.tiles.forEach((t, ti) => { for (const h of L.hide) {
    if (t.page !== h.page || t.bpp !== h.bpp || t.cx !== h.cx || t.cy !== h.cy) continue;
    const ox = (ti % cols) * 256, oy = Math.floor(ti / cols) * 256, [u0, v0, u1, v1] = h.box;
    for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
      const i = (oy + v) * A.w + ox + u; if (!px[i * 4 + 3]) continue;
      if (!sv.has(i)) sv.set(i, px[i * 4 + 3]); px[i * 4 + 3] = 0; n++;
    }
  } });
  SD.saved = sv; if (n) tx.needsUpdate = true;
}
function sdApply() {
  if (typeof cur === 'undefined' || typeof scene === 'undefined') return;
  const id = cur && cur.kind === 'cat' && cur.d ? cur.d.id : null, L = id && SKY_DOME[id], on = !!L && sdOn();
  if (L && L.hide) sdHide(L, on);
  const D = on && L.dark;
  if (D && D.top) {
    SD.dk.value.set(0, D.band, 1, 1); if (D.side) SD.dkSide.value.set(D.side[0], D.side[1]); else SD.dkSide.value.set(-1e9, -1e9 + 1); SD.dkN.value = Math.min(8, D.top.length);
    D.top.slice(0, 8).forEach(([x, y], i) => SD.dkTop.value[i].set(x, y));
  } else SD.dk.value.set(D ? D.y[0] : 0, D ? D.y[1] : 1, D ? 1 : 0, 0);
  if (D) SD.dkBox.value.set(...D.box);
  const mesh = sdMesh();
  if (!on) { if (mesh.parent) mesh.parent.remove(mesh); return; }
  const u = mesh.material.uniforms;
  u.uSky.value.fromArray(L.sky); u.uCloud.value.fromArray(L.cloud);
  u.uCover.value = L.cover; u.uFade.value = L.fade; u.uLow.value = L.low || 0; u.uScale.value = L.scale; SD.drift = L.drift;
  if (mesh.parent !== scene) scene.add(mesh);
}
// room load and every game VRAM write go through cgApply (catalog_view.js, gamevm.js gvmVram)
if (typeof cgApply === 'function') { const sdCg = cgApply; cgApply = function () { sdCg.apply(this, arguments); sdApply(); }; }
if (typeof modelLeaveRoom !== 'undefined') modelLeaveRoom.push(() => { if (SD.mesh && SD.mesh.parent) SD.mesh.parent.remove(SD.mesh); });
if (typeof document !== 'undefined') {
  const e = document.getElementById('skyDome');
  if (e) { try { const v = localStorage.getItem('skyDome'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('skyDome', e.checked ? '1' : '0'); } catch (x) {} sdApply(); }); }
}
