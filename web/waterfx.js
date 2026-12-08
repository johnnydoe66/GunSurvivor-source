// NOT THE GAME (option waterFx, user 2026-11-12: "can we create water shader too that would react to monsters and
// myself moving through it (ripples, splashes etc.)"). The stage 10 gutter rooms (10/000, 10/069, 10/0D2) have a flat
// water sheet at game y -599, knee deep, slid by the room's looping clip. Here:
// - a ripple height field (wave equation on the GPU, ping-pong half-float targets, one cell = WFX.cell units, WFX.hz
//   steps a second, damped), pushed down where an actor's body crosses the surface (its posed vertices within WFX.band
//   of the water line, one or two points per actor: the legs) and, in play, where you stand; the push grows with speed;
// - the water mesh's own material (base pass and its STP pass) patched: the texture lookup is bent by the slope of the
//   field (kept inside its 256 atlas tile) and the slope adds shading and highlights. Both terms are taken relative to
//   flat water, so still water is exactly the game's picture;
// - splashes: the game's own splash frames (models/fx_common.json set "splash", frames 9..13) where a body moves fast.
// Own timer (requestAnimationFrame), viewer mode and game mode alike; nothing of the game's state is read or written.
// Off = exactly the game (amount 0, no sim, no splashes).
const WFX = {
  rooms: {ROOM_10_000: {y: -599}, ROOM_10_069: {y: -599}, ROOM_10_0D2: {y: -599}, ROOM_3_33A: {y: 1000, dark: 0.85, dim: 1, amb: 1, still: 1},   // dark/dim: the stage 10 defaults (0.45 x 0.5) drew this water at 27% of the game's (3.8 vs 14.3 /255), black, so no ripple showed (user 2026-11-24 "3/14 water not fixed"); 0.85/1 = 12.7
    ROOM_4_000: {y: 1100, dark: 0.85, dim: 1, amb: 1},
    // 4/0D6 (user 2026-11-13 "better light falloff for water, not this L shaped one"): lit = round lamp pools in place of
    // the game's vertex colours (a coarse grid that left an L of light), fitted to those colours: file x, z, strength A and
    // radius R (A in vertex-colour units, 128 = 1), base b. Centres from a least-squares fit to those colours (A 180, R 2200,
    // b 32 there, rms 32); drawn brighter and wider (A 300, R 2800, b 18) as the water is 50% STP over the black void and
    // the fitted pools barely showed. tools/water0d6fill.py gives its fill corners the fitted model (effect off)
    // user then: "I must not see the edges of the water, they fade out in darkness. Make water 70% darker, it's a dark
    // room": dim 0.3, and fade = the open edges (file x -17000, file z 11500: no walls there past the old L) over 5000
    // 4/10A North Sewer (user 2026-11-13: "better water here and more splashes when crocodile comes out"): the 50 tris at
    // y 500 (tile 15, STP) already have a mesh of their own
    ROOM_4_10A: {y: 500, dark: 1, dim: 0.6},
    ROOM_4_0D6: {y: 500, dark: 1, dim: 0.3, amb: {push: 4, size: 1.6}, fade: {x: -17000, z: 11500, w: 5000}, lit: {L: [[-12820, -550], [-4810, -555], [2990, -565], [9000, -160], [12040, 7040]], A: 300, R: 2800, b: 18}}},   // 3/33A South Sewer channel, 4/000 North Sewer added 2026-11-13 (4/000's water shares the room bucket: tools/waterbucket.py redraws it as roomfill faces so it gets a bucket of its own)   // game y of the water plane
  // NOT THE GAME: ambient rings (user 2026-11-24, 3/33A, 4/000, 4/0D6: "no moving water ripples"): nothing wades in the
  // sewer channels (the player walks the ledges), so rooms with amb get ambRate drips a second at random water points within
  // ambR of the camera (xz), each ambSize x rad wide, ambPush x push deep
  ambRate: 5, ambR: 7000, ambSize: 1.2, ambPush: 1.5,
  cell: 48, hz: 12, damp: 0.95, band: 70, push: 0.08, rad: 120, still: 0, maxSteps: 4,   // calmer 2026-11-12 (user: "waves too active"): was hz 18, damp 0.986, push 0.16, still 25, gain 4
  splashV: 700, splashEvery: 0.3, splashSize: [170, 300], splashMax: 90,
  // a body breaking the surface (user 2026-11-13, 4/10A crocodile: "more splashes when crocodile comes out"): while an
  // actor straddles the water line and its highest (or lowest) posed vertex moves up or down faster than riseV, bursts of
  // riseN splashes, riseSize x larger, at random points of its water-line ring, every riseEvery seconds, plus a hard push
  riseV: 500, riseEvery: 0.07, riseN: 4, riseSize: 3, emergeT: 0.6, emergeSize: 6,   // emergeSize: the channel lies 500 under the 4/5 walkway: a 3x spray topped out 200 over it, hidden from the corridor   // the 4/10A crocodile is ~10000 long: 1.8 x the walking-size splash was lost on it
  amt: {value: 0}, uvAmt: {value: 1}, T: {value: 1}, H: {value: null}, rect: {value: new THREE.Vector4()},
  tx: {value: new THREE.Vector2()}, lvl: {value: 0}, style: {value: 0}, px: {value: 1500 / 64},
  drift: {value: 1.25}, time: {value: 0},
  // the water picture baked into one seamless sheet (rest coords, one texel per water texel) and its own brightness used
  // as the noise that sways it (user 2026-11-12: "I wanted diffuse to be the base for water noise")
  B: {value: null}, BR: {value: new THREE.Vector4()}, BS: {value: new THREE.Vector2(1, 1)}, Bk: {value: 0}, BN: {value: 1}, noise: {value: 3},
  // game-like steps per water texel: the sway, the ripples and their shading move in 1/res texel steps (user 2026-11-12:
  // "increase resolution 1 time please, the pixels are too big": 1 -> 2). Still water stays the game's texels
  res: {value: 4},   // "still too pixelated" (2026-11-12): 2 -> 4, and the noise read through a bilinear copy (B2)
  B2: {value: null},
  dark: {value: 0.45}, hl: {value: 0.35},
  // user 2026-11-12 "the water is too bright, lower it 50%": the whole water pixel (the water and the gutter floor seen
  // through it, which is half of the STP blend) x dim. The STP pass keeps NormalBlending: alpha 1-(1-a)*dim, colour
  // scaled so a*src stays a*dim*src. Lamp glints are added after it, at full strength
  dim: {value: 0.5},
  // per-room lamp pools replacing the water's vertex colour while the effect is on (rooms[].lit): x, world z, A, R
  LL: {value: Array.from({length: 8}, () => new THREE.Vector4())}, LLn: {value: 0}, LLb: {value: 0},
  // per-room edge fade (rooms[].fade = {x, z, w}: file x / z of the open edges, fade width): world x, world z, width; sides
  FE: {value: new THREE.Vector3()}, FS: {value: new THREE.Vector2(1, 1)},
  // night water (user 2026-11-12: "make it match night time, maybe reflecting environment. It's supposed to be dark water with
  // rare highlights from light sources"): the room mirrored about the water (planar, glassrefl.js glrMirror) at reflScale of
  // the screen, bent by the ripples and the noise; a dim share of it (reflEnv) plus only its bright parts (lamps, lit
  // windows: brightness over reflKnee) at reflHl. The ripples' own sun-like highlight is off (hl 0) in this mode.
  RT: {value: null}, RM: {value: new THREE.Matrix4()}, Ron: {value: 0}, reflEnv: {value: 0.35}, reflKnee: {value: 0.45}, reflHl: {value: 2.2},
  // lamp glints (user 2026-11-12 "light source reflections?"): the lamps stand just behind the gutter walls, so the
  // flat mirror never sees them; each lamp (the room's additive glow quads, clustered) gives a tight specular glint on
  // the water's noisy normal instead: lampK sharpness, lampI strength, lampTilt how much the noise tilts the normal
  Lp: {value: Array.from({length: 8}, () => new THREE.Vector4())}, Ln: {value: 0}, lampK: {value: 260}, lampI: {value: 1.3}, lampTilt: {value: 0.18},
  reflBend: {value: 0.012}, reflScale: 0.5, night: true, rt2: null, inRefl: false, reflMs: 0,   // user 2026-11-12 "darker, less highlights": water x dark with the option on, highlights x hl
  gain: 3, pokes: [], room: null, R: null, rt: null, sim: null, mats: new Set(), acc: 0, last: 0, prev: new Map(), spl: [], fx: null,
};
function wfxOn() { const e = document.getElementById('waterFx'); return e ? e.checked : true; }
(async () => {
  try {
    const d = await (await fetch('models/fx_common.json')).json(), s = d.sets.splash;
    const tex = await new Promise(res => new THREE.TextureLoader().load('models/' + d.atlas, t => { t.magFilter = t.minFilter = THREE.NearestFilter; res(t); }));
    WFX.fx = {tex, W: d.atlas_w, H: d.atlas_h, uv: s.seq.map(q => s.uv[q[0]]), ticks: s.seq.map(q => q[1])};
  } catch (e) { /* no atlas: ripples only */ }
})();

// ---- the material patch (chained after the room's own onBeforeCompile; uniforms shared by every patched material)
function wfxPatchShader(sh) {
  Object.assign(sh.uniforms, {wfxH: WFX.H, wfxRect: WFX.rect, wfxTx: WFX.tx, wfxAmt: WFX.amt, wfxUvAmt: WFX.uvAmt, wfxT: WFX.T, wfxLvl: WFX.lvl, wfxStyle: WFX.style, wfxPx: WFX.px, wfxDrift: WFX.drift, wfxTime: WFX.time, wfxB: WFX.B, wfxBR: WFX.BR, wfxBS: WFX.BS, wfxBk: WFX.Bk, wfxBN: WFX.BN, wfxNoise: WFX.noise, wfxRes: WFX.res, wfxB2: WFX.B2, wfxDark: WFX.dark, wfxHl: WFX.hl, wfxRT: WFX.RT, wfxRM: WFX.RM, wfxRon: WFX.Ron, wfxREnv: WFX.reflEnv, wfxRKnee: WFX.reflKnee, wfxRHl: WFX.reflHl, wfxRBend: WFX.reflBend, wfxDim: WFX.dim, wfxLp: WFX.Lp, wfxLn: WFX.Ln, wfxLk: WFX.lampK, wfxLi: WFX.lampI, wfxLt: WFX.lampTilt, wfxLL: WFX.LL, wfxLLn: WFX.LLn, wfxLLb: WFX.LLb, wfxFE: WFX.FE, wfxFS: WFX.FS});
  sh.vertexShader = 'attribute vec2 wfxR;\nvarying vec2 vWfx, vWfxR;\n' + sh.vertexShader.replace('#include <begin_vertex>',
    '#include <begin_vertex>\n\tvWfx = ( modelMatrix * vec4( transformed, 1.0 ) ).xz; vWfxR = wfxR;');
  const pre = `uniform sampler2D wfxH; uniform vec4 wfxRect; uniform vec2 wfxTx; uniform float wfxAmt, wfxUvAmt, wfxT, wfxLvl, wfxStyle, wfxPx, wfxDrift, wfxTime;
uniform sampler2D wfxB, wfxB2; uniform vec4 wfxBR; uniform vec2 wfxBS; uniform float wfxDim; uniform float wfxBk, wfxBN, wfxNoise, wfxRes, wfxDark, wfxHl, wfxRon, wfxREnv, wfxRKnee, wfxRHl, wfxRBend;
uniform sampler2D wfxRT; uniform mat4 wfxRM; uniform vec4 wfxLp[8]; uniform int wfxLn; uniform float wfxLk, wfxLi, wfxLt;
uniform vec4 wfxLL[8]; uniform int wfxLLn; uniform float wfxLLb; uniform vec3 wfxFE; uniform vec2 wfxFS;
varying vec2 vWfx, vWfxR;
float wfxh( vec2 p ) { vec4 s = texture2D( wfxH, p ); return mix( s.g, s.r, wfxT ); }
vec2 wfxQ, wfxOff; float wfxOn2;
float wfxL( vec2 q ) { return dot( texture2D( wfxB2, q / wfxBS ).rgb, vec3( 0.3, 0.59, 0.11 ) ); }
`;
  let f = pre + sh.fragmentShader.replace('#include <color_fragment>', `#ifdef USE_COLOR
	if ( wfxAmt > 0.0 && wfxLLn > 0 ) {   // the room's lamp pools in place of the vertex colour (WFX.LL)
		float wfxLv = wfxLLb;
		for ( int i = 0; i < 8; i++ ) { if ( i >= wfxLLn ) break; vec2 d = vWfx - wfxLL[i].xy; wfxLv += wfxLL[i].z * exp( -dot( d, d ) / ( wfxLL[i].w * wfxLL[i].w ) ); }
		diffuseColor.rgb *= vec3( wfxLv ) / max( vColor.rgb, vec3( 1e-3 ) );
	}
#endif
#include <color_fragment>`);
  f = f.replace(/void\s+main\s*\(\s*\)\s*\{/, `vec4 wfxTex( vec2 uv ) { return wfxOn2 > 0.5 ? texture2D( wfxB, wfxQ / wfxBS ) : texture2D( map, uv ); }   // after map's declaration
void main() {
	// game-like style: the field is read once per water texel (blocky, like the game's own low-res picture)
	vec2 wfxW = wfxStyle > 0.5 ? vWfx : ( floor( vWfx * wfxRes / wfxPx ) + 0.5 ) * wfxPx / wfxRes;
	vec2 wfxP = ( wfxW - wfxRect.xy ) * wfxRect.zw, wfxG = vec2( 0.0 );
	if ( wfxAmt > 0.0 && all( greaterThan( wfxP, vec2( 0.0 ) ) ) && all( lessThan( wfxP, vec2( 1.0 ) ) ) )
		wfxG = vec2( wfxh( wfxP + vec2( wfxTx.x, 0.0 ) ) - wfxh( wfxP - vec2( wfxTx.x, 0.0 ) ),
		             wfxh( wfxP + vec2( 0.0, wfxTx.y ) ) - wfxh( wfxP - vec2( 0.0, wfxTx.y ) ) ) * wfxAmt;
	vec2 wfxUv = vUv;
	if ( wfxAmt > 0.0 && wfxUvAmt > 0.0 ) {
		// the face's own 64-texel block: the water picture's blocks only continue each other in some directions
		// (measured on 10/069: a block's edges do not wrap), so the lookup never leaves it; at most drift texels
		// repeat at a face edge
		vec2 t0 = floor( vUv * 20.0 ) / 20.0;
		// idle swell: two slow crossing waves in world space sway the lookup, so the picture's baked-in waves move
		float a1 = dot( wfxW, vec2( 0.00115, 0.00062 ) ) + wfxTime * 1.3, a2 = dot( wfxW, vec2( -0.00048, 0.00131 ) ) - wfxTime * 0.95;
		vec2 sway = wfxDrift * vec2( 0.65 * sin( a1 ) + 0.35 * sin( a2 * 1.7 ), 0.6 * cos( a2 ) + 0.4 * cos( a1 * 1.4 ) );
		vec2 bend = wfxG * 2.5 + sway; if ( wfxStyle < 0.5 ) bend = floor( bend + 0.5 );   // game-like: whole texels only
		wfxUv = clamp( vUv + bend / 1280.0, t0 + 0.5 / 1280.0, t0 + 0.05 - 0.5 / 1280.0 );
	}
	// the baked sheet: the water's own picture, swayed by two drifting, scaled copies of its own brightness
	wfxOn2 = wfxAmt > 0.0 && wfxBk > 0.5 ? 1.0 : 0.0; wfxQ = vec2( 0.0 ); wfxOff = vec2( 0.0 );
	if ( wfxOn2 > 0.5 ) {
		vec2 q = vWfxR; if ( wfxStyle < 0.5 ) q = ( floor( q * wfxRes ) + 0.5 ) / wfxRes;   // sheet texels; game-like: res values per texel
		float t = wfxTime;
		vec2 n = vec2( wfxL( q * 0.5 + t * vec2( 1.1, 3.4 ) ) - wfxL( q * 0.41 + vec2( 37.0, 11.0 ) - t * vec2( 2.3, -2.6 ) ),
		               wfxL( q * 0.47 + vec2( 91.0, 53.0 ) + t * vec2( -1.7, 2.9 ) ) - wfxL( q * 0.53 + vec2( 17.0, 71.0 ) - t * vec2( 1.4, 3.1 ) ) );
		vec2 off = n * wfxBN * wfxNoise + wfxG * 2.5; if ( wfxStyle < 0.5 ) off = floor( off * wfxRes + 0.5 ) / wfxRes;
		wfxQ = q + off; wfxOff = off;
	}
#define vUv wfxUv
`);
  f = f.replace('#include <map_fragment>', THREE.ShaderChunk.map_fragment).split('texture2D( map, vUv )').join('wfxTex( vUv )');
  const k = f.lastIndexOf('}');
  f = f.slice(0, k) + `	if ( wfxAmt > 0.0 ) {
		vec3 P = vec3( vWfx.x, wfxLvl, vWfx.y ), V = normalize( cameraPosition - P ), U = vec3( 0.0, 1.0, 0.0 );
		vec3 N = normalize( vec3( -wfxG.x * 2.2, 1.0, -wfxG.y * 2.2 ) ), L = normalize( vec3( 0.35, 1.0, 0.3 ) );
		vec3 Hh = normalize( L + V );
		float dif = 0.9 * ( max( dot( N, L ), 0.0 ) - max( dot( U, L ), 0.0 ) );
		float spec = max( 0.0, pow( max( dot( N, Hh ), 0.0 ), 40.0 ) - pow( max( dot( U, Hh ), 0.0 ), 40.0 ) );
		float rim = max( 0.0, pow( 1.0 - max( dot( N, V ), 0.0 ), 4.0 ) - pow( 1.0 - max( dot( U, V ), 0.0 ), 4.0 ) );
		if ( wfxStyle > 0.5 ) gl_FragColor.rgb = gl_FragColor.rgb * max( 0.0, 1.0 + dif ) + vec3( 0.62, 0.68, 0.72 ) * ( 0.55 * spec + 0.25 * rim ) * wfxHl;
		else {
			// game-like: no Fresnel rim, a broad highlight cut to one flat step, and the change in 5-bit colour steps
			float s2 = max( 0.0, pow( max( dot( N, Hh ), 0.0 ), 10.0 ) - pow( max( dot( U, Hh ), 0.0 ), 10.0 ) );
			vec3 d = gl_FragColor.rgb * clamp( dif, -0.5, 0.5 ) + vec3( 0.55, 0.6, 0.62 ) * ( s2 > 0.12 ? 0.16 * wfxHl : 0.0 );
			gl_FragColor.rgb = max( vec3( 0.0 ), gl_FragColor.rgb + floor( d * 31.0 + 0.5 ) / 31.0 );
		}
		gl_FragColor.rgb *= wfxDark;
		// night: the room mirrored in the water, bent by the ripples and the noise; a dim share of everything, and the
		// bright parts (light sources) as highlights. Both passes: the base pass keeps only the opaque texels (alphaTest
		// 0.75) and the STP twin only the half-transparent ones, so each texel gets it once. All of the stage 10 water is
		// STP: the twin blends at its opacity, so its share is divided by it (1.0 on the base pass)
#ifdef WFX_STP
		float wfxPs = 1.0 / max( opacity, 0.05 );
#else
		float wfxPs = 1.0;
#endif
		if ( wfxRon > 0.5 ) {
			vec4 rc = wfxRM * vec4( P, 1.0 );
			vec2 ruv = rc.xy / rc.w + ( wfxOff * 0.35 + wfxG * 2.5 ) * wfxRBend;
			vec3 rf = texture2D( wfxRT, clamp( ruv, vec2( 0.001 ), vec2( 0.999 ) ) ).rgb;
			float fr = 0.35 + 0.65 * pow( 1.0 - max( dot( N, V ), 0.0 ), 3.0 );
			float lum = dot( rf, vec3( 0.3, 0.59, 0.11 ) );
			vec3 add = rf * wfxREnv * fr + rf * max( 0.0, lum - wfxRKnee ) / max( 0.05, 1.0 - wfxRKnee ) * wfxRHl * fr;
			if ( wfxStyle < 0.5 ) add = floor( add * 31.0 + 0.5 ) / 31.0;
			gl_FragColor.rgb += add * wfxPs;
		}
		{	// dim the whole water pixel; the STP pass also darkens what it blends over (see WFX.dim)
#ifdef WFX_STP
			float a2 = 1.0 - ( 1.0 - gl_FragColor.a ) * wfxDim;
			gl_FragColor.rgb *= gl_FragColor.a * wfxDim / a2; wfxPs *= gl_FragColor.a / a2; gl_FragColor.a = a2;
#else
			gl_FragColor.rgb *= wfxDim;
#endif
		}
		// lamp glints: the water normal tilted by the noise and the ripples, a tight highlight per lamp
		if ( wfxRon > 0.5 && wfxLn > 0 ) {
			vec3 Nl = normalize( vec3( -( wfxOff.x * wfxLt + wfxG.x * 2.2 ), 1.0, -( wfxOff.y * wfxLt + wfxG.y * 2.2 ) ) );
			vec3 g = vec3( 0.0 );
			for ( int i = 0; i < 8; i++ ) {
				if ( i >= wfxLn ) break;
				vec3 Ld = wfxLp[i].xyz - P; float d = length( Ld ); Ld /= d;
				float sp = pow( max( dot( Nl, normalize( Ld + V ) ), 0.0 ), wfxLk ) * wfxLi * wfxLp[i].w * min( 1.0, 36e6 / ( d * d ) );
				g += vec3( 1.0, 0.93, 0.72 ) * sp;
			}
			if ( wfxStyle < 0.5 ) g = floor( g * 31.0 + 0.5 ) / 31.0;
			gl_FragColor.rgb += g * wfxPs;
		}
		// open edges fade into the dark (rooms[].fade): the whole water pixel, reflections and glints included
		if ( wfxFE.z > 0.0 ) gl_FragColor.rgb *= smoothstep( 0.0, wfxFE.z, ( vWfx.x - wfxFE.x ) * wfxFS.x ) * smoothstep( 0.0, wfxFE.z, ( vWfx.y - wfxFE.y ) * wfxFS.y );
	}
}` + f.slice(k + 1);
  sh.fragmentShader = f;
}
function wfxPatchMat(M) {
  if (M.userData.wfxFn && M.onBeforeCompile === M.userData.wfxFn) return;
  const prev = M.onBeforeCompile, key = M.customProgramCacheKey;
  M.userData.wfxFn = function (sh, r) { if (prev) prev.call(this, sh, r); if (M.transparent) sh.fragmentShader = '#define WFX_STP\n' + sh.fragmentShader; wfxPatchShader(sh); };
  M.onBeforeCompile = M.userData.wfxFn;
  M.customProgramCacheKey = function () { return (key ? key.call(this) : '') + '|wfx' + (this.transparent ? 's' : ''); };
  M.needsUpdate = true; WFX.mats.add(M);
}

// ---- the height field
function wfxSimMat() {
  const drops = []; for (let i = 0; i < 8; i++) drops.push(new THREE.Vector4());
  return new THREE.ShaderMaterial({
    uniforms: {S: {value: null}, tx: {value: new THREE.Vector2()}, damp: {value: WFX.damp}, drops: {value: drops}, nd: {value: 0}, size: {value: new THREE.Vector2()}},
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
    fragmentShader: `uniform sampler2D S; uniform vec2 tx, size; uniform float damp; uniform vec4 drops[8]; uniform int nd; varying vec2 vUv;
void main() {
	vec4 c = texture2D( S, vUv );
	float n = texture2D( S, vUv + vec2( tx.x, 0.0 ) ).r + texture2D( S, vUv - vec2( tx.x, 0.0 ) ).r
	        + texture2D( S, vUv + vec2( 0.0, tx.y ) ).r + texture2D( S, vUv - vec2( 0.0, tx.y ) ).r;
	float h = ( n * 0.5 - c.g ) * damp;
	vec2 p = vUv * size;
	for ( int i = 0; i < 8; i++ ) { if ( i >= nd ) break; vec2 d = p - drops[i].xy; h += drops[i].w * exp( -dot( d, d ) / ( drops[i].z * drops[i].z ) ); }
	if ( vUv.x < tx.x || vUv.y < tx.y || vUv.x > 1.0 - tx.x || vUv.y > 1.0 - tx.y ) h = 0.0;   // the channel walls
	gl_FragColor = vec4( clamp( h, -2.0, 2.0 ), c.r, 0.0, 1.0 );
}`,
    depthTest: false, depthWrite: false,
  });
}
function wfxFree() {
  if (WFX.rt) { WFX.rt.forEach(t => t.dispose()); WFX.rt = null; }
  WFX.H.value = null; WFX.amt.value = 0; WFX.RT.value = null; WFX.Ron.value = 0; WFX.prev.clear(); WFX.mats.clear(); wfxSplashClear();
}
// NOT THE GAME (user 2026-11-24: "slower raising and lowering (by 50 percent) ... proper sine instead of sharp up and
// down", "change triangle wave to sine"). The stage 10 gutter water rides a looping room section (10/069: STG10_069_3,
// coordinates 2 and 3) that moves it only in y, 0..-100 (water up 100), 90 frames a cycle (3 s), as |sin|: steepest
// where it turns at the bottom (the sharp bounce). Here, while waterFx is on, that y is replaced by a cosine of the same
// range at WFX.levelSlow x the period, driven by the same counter (game mode: the section's room-draw count, blended;
// viewer: the clip frame), and the ripple plane / reflection plane follow the drawn level (WFX.R.lvl).
// Off = the game's own motion.
WFX.levelSlow = 2;   // period factor: 2 = half the speed
WFX.levelAmp = 0.5;  // range factor about the middle of the game's range (user 2026-11-24 "decrease range by 50%": 100 -> 50)
WFX.lvlCache = new Map();
function wfxLevelInfo(d) {
  const key = d.id + ':' + d.coords; let L = WFX.lvlCache.get(key); if (L !== undefined) return L;
  L = null; const R = WFX.rooms[d.id], ks = new Set();
  if (R && d.sections && cur && cur.bin) {
    for (const m of (typeof meshes !== 'undefined' ? meshes : [])) { const cs = m.userData && m.userData.cs;
      if (cs && cs.length && cs.every(c => c[1] === R.y)) for (const c of cs) ks.add(c[3]); }
    const out = [];
    d.sections.forEach((s, i) => {
      const c = s.kind === 'loop' && d.clips[s.clip]; if (!c || !c.frames) return;
      const W = new Float32Array(cur.bin, c.off, c.frames * c.n * 12);
      for (let k = s.base; k < s.base + s.n; k++) {
        if (!ks.has(k)) continue;
        let lo = 1e9, hi = -1e9, other = false;
        for (let f = 0; f < c.frames; f++) { const o = (f * c.n + k) * 12;
          for (let j = 0; j < 12; j++) if (j !== 10 && Math.abs(W[o + j] - W[k * 12 + j]) > 1e-3) other = true;
          if (W[o + 10] < lo) lo = W[o + 10]; if (W[o + 10] > hi) hi = W[o + 10]; }
        if (other || hi - lo < 1) continue;
        // the period: frames between the turns at the top of the range (local maxima of y, i.e. lowest water)
        let turns = 0; for (let f = 1; f < c.frames; f++) { const a = W[((f - 1) * c.n + k) * 12 + 10], b = W[(f * c.n + k) * 12 + 10]; if (b >= hi - 0.5 && a < hi - 0.5) turns++; }
        out.push({i, k, lo, hi, P: c.frames / Math.max(1, turns), f0: W[k * 12 + 10]});
      }
    });
    if (out.length) L = out;
  }
  if (ks.size) WFX.lvlCache.set(key, L);   // meshes not built yet: look again next time
  return L;
}
// NOT THE GAME (user 2026-11-24, 3/33A: "stop the loop clip 0 so that the water doesn't go up and down. Just pause the
// loop and keep everything else"): rooms with still: 1 hold their water coordinates (the ones its water triangles ride)
// at the looping clip's last frame, the pose the viewer shows once the clip has played (frame 89 in 3/33A), in viewer
// and game mode alike; every other coordinate of the loop keeps running. Off (waterFx off) = the game's motion.
function wfxStill(d, mats) {
  const R = WFX.rooms[d.id]; if (!R || !R.still || !d.sections || !cur || !cur.bin) return;
  let S = WFX.stillCache && WFX.stillCache.id === d.id + ':' + d.coords ? WFX.stillCache : null;
  if (!S) {
    const ks = new Set();
    for (const m of (typeof meshes !== 'undefined' ? meshes : [])) { const cs = m.userData && m.userData.cs;
      if (cs && cs.length && cs.every(c => c[1] === R.y)) for (const c of cs) ks.add(c[3]); }
    if (!ks.size) return;   // meshes not built yet
    const hold = [];
    for (const q of d.sections) { const c = q.kind === 'loop' && d.clips[q.clip]; if (!c || !c.frames) continue;
      const W = new Float32Array(cur.bin, c.off, c.frames * c.n * 12);
      for (let k = q.base; k < q.base + q.n; k++) if (ks.has(k)) hold.push([k, W.slice(((c.frames - 1) * c.n + k) * 12, ((c.frames - 1) * c.n + k + 1) * 12)]); }
    S = WFX.stillCache = {id: d.id + ':' + d.coords, hold};
  }
  for (const [k, M] of S.hold) mats[k] = M;
}
function wfxLevel(d, mats, f) {
  WFX.lvlNow = null;
  if (!wfxOn() || !WFX.rooms[d.id] || !mats) return;
  wfxStill(d, mats);
  const L = wfxLevelInfo(d); if (!L) return;
  const gm = typeof GVM !== 'undefined' && GVM.on;
  for (const q of L) {
    let t = f;
    if (gm) { const e = (GVM.rstF || GVM.rst || []).find(r => r[0] === q.i); if (!e) continue; t = e[1]; }
    const m = mats[q.k]; if (!m) continue;
    const M = new Float32Array(m), A = (q.hi - q.lo) / 2, P = q.P * WFX.levelSlow;
    M[10] = q.lo + A + A * WFX.levelAmp * Math.cos(2 * Math.PI * t / P);      // t 0 = the clip's start (top of y = water low)
    mats[q.k] = M;
    const R = WFX.rooms[d.id]; WFX.lvlNow = -(R.y + M[10]);      // world y of the drawn water
  }
}
// the drawn water's triangles in world xz (degenerate = collapsed game faces skipped), for wfxInWater
function wfxTris(m) {
  const P = m.geometry.attributes.position, v = new THREE.Vector3(), out = [];
  m.updateMatrixWorld();
  const I = m.geometry.index, n = I ? I.count : P.count;   // welded by the room-optimise mod: corners through the index
  for (let i = 0; i + 2 < n; i += 3) {
    const t = [0, 1, 2].map(k => { v.fromBufferAttribute(P, I ? I.getX(i + k) : i + k).applyMatrix4(m.matrixWorld); return [v.x, v.z]; });
    const a = (t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[2][0] - t[0][0]) * (t[1][1] - t[0][1]);
    if (Math.abs(a) > 1) out.push(t);
  }
  return out;
}
function wfxInWater(x, z) {
  const s = (a, b) => (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]);
  for (const t of WFX.R.tris) { const d0 = s(t[0], t[1]), d1 = s(t[1], t[2]), d2 = s(t[2], t[0]);
    if ((d0 >= 0 && d1 >= 0 && d2 >= 0) || (d0 <= 0 && d1 <= 0 && d2 <= 0)) return true; }
  return false;
}
function wfxSetup(id, R) {
  wfxFree();
  const lvl = R.y, ms = [];
  for (const m of (typeof meshes !== 'undefined' ? meshes : [])) {
    const cs = m.userData && m.userData.cs;
    if (cs && cs.length && cs.every(c => c[1] === lvl)) ms.push(m);
  }
  if (!ms.length) return false;
  const box = new THREE.Box3(); ms.forEach(m => { m.updateMatrixWorld(); box.expandByObject(m); });
  const w = box.max.x - box.min.x, h = box.max.z - box.min.z;
  const W = Math.max(8, Math.ceil(w / WFX.cell)), H = Math.max(8, Math.ceil(h / WFX.cell));
  const gl = renderer.getContext(); if (gl.getExtension) gl.getExtension('EXT_color_buffer_float');
  const o = {type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false};
  WFX.rt = [new THREE.WebGLRenderTarget(W, H, o), new THREE.WebGLRenderTarget(W, H, o)];
  if (!WFX.sim) {
    WFX.sim = {mat: wfxSimMat(), scene: new THREE.Scene(), cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)};
    const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), WFX.sim.mat); q.frustumCulled = false; WFX.sim.scene.add(q);
  }
  const keep = renderer.getRenderTarget(), cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
  renderer.setClearColor(0x000000, 0);
  for (const t of WFX.rt) { renderer.setRenderTarget(t); renderer.clear(true, false, false); }
  renderer.setRenderTarget(keep); renderer.setClearColor(cc, ca);
  WFX.R = {lvl: -lvl, x0: box.min.x, z0: box.min.z, w: W * WFX.cell, h: H * WFX.cell, W, H, ms, tris: wfxTris(ms.find(m => m.userData.rfill) || ms[0])};
  WFX.rect.value.set(box.min.x, box.min.z, 1 / (W * WFX.cell), 1 / (H * WFX.cell));
  WFX.tx.value.set(1 / W, 1 / H); WFX.lvl.value = -lvl;
  WFX.uvAmt.value = cur && cur.d && cur.d.atlas && !cur.d.atlas.packed && cur.d.atlas.w === 1280 ? 1 : 0;
  WFX.sim.mat.uniforms.tx.value.set(1 / W, 1 / H); WFX.sim.mat.uniforms.size.value.set(W * WFX.cell, H * WFX.cell);
  WFX.H.value = WFX.rt[0].texture;
  // the sheet comes from the water the room draws: when the game's water was moved into its own roomfill bucket
  // (tools/waterbucket.py) the game's mesh is still listed with its triangles hidden, and baking that one left the drawn
  // water without sheet coordinates = one flat texel everywhere (4/0D6, 2026-11-13)
  wfxBake(ms.find(m => m.userData.rfill) || ms[0]);
  wfxLamps();
  return true;
}
// where bodies cross the water: per actor the posed vertices within WFX.band of the surface, as one point or two
// (the ends of their spread: the legs), world xz; in play also the player (the camera's xz)
function wfxBodies() {
  const R = WFX.R, out = [];
  out.hid = new Set();
  if (typeof evActors !== 'undefined') for (const a of evActors) {
    const m = a.mesh; if (!m || !m.geometry || !m.geometry.attributes.position) continue;
    let vis = true; for (let p = m; p; p = p.parent) if (!p.visible) { vis = false; break; }
    if (!vis) { out.hid.add(m.uuid); continue; }
    const P = m.geometry.attributes.position.array, E = m.matrixWorld.elements;
    let n = 0, sx = 0, sz = 0, sxx = 0, szz = 0, sxz = 0, top = -1e9, bot = 1e9; const ring = [];
    for (let i = 0; i < P.length; i += 9) {        // every third vertex is plenty for a footprint
      const x = P[i], y = P[i + 1], z = P[i + 2];
      const wy = E[1] * x + E[5] * y + E[9] * z + E[13];
      if (wy > top) top = wy; if (wy < bot) bot = wy;
      if (Math.abs(wy - R.lvl) > WFX.band) continue;
      const wx = E[0] * x + E[4] * y + E[8] * z + E[12], wz = E[2] * x + E[6] * y + E[10] * z + E[14];
      if (ring.length < 48) ring.push([wx, wz]); else ring[(n * 7919) % 48] = [wx, wz];
      n++; sx += wx; sz += wz; sxx += wx * wx; szz += wz * wz; sxz += wx * wz;
    }
    if (n < 3) continue;
    out.rise = out.rise || []; out.rise.push({g: m.uuid, top, bot, ring});
    const cx = sx / n, cz = sz / n, a11 = sxx / n - cx * cx, a22 = szz / n - cz * cz, a12 = sxz / n - cx * cz;
    const tr = a11 + a22, det = a11 * a22 - a12 * a12, l1 = tr / 2 + Math.sqrt(Math.max(0, tr * tr / 4 - det));
    const sd = Math.sqrt(Math.max(0, l1));
    if (sd > 70) {
      let ex = a12, ez = l1 - a11; if (Math.abs(ex) + Math.abs(ez) < 1e-6) { ex = 1; ez = 0; }
      const l = Math.hypot(ex, ez); ex /= l; ez /= l;
      out.push({g: m.uuid, x: cx + ex * sd, z: cz + ez * sd}, {g: m.uuid, x: cx - ex * sd, z: cz - ez * sd});
    } else out.push({g: m.uuid, x: cx, z: cz});
  }
  // the player: in game mode the player's own position (game x, -z), not the camera: the third-person camera (ots.js)
  // sits behind and above, so its xz left the wading ripples off-screen behind you (user 2026-11-24 "ripples don't work anymore")
  if (typeof fps !== 'undefined' && fps.on && camera.position.y > R.lvl) {
    const pp = typeof GVM !== 'undefined' && GVM.on && typeof gvmPlayerPos === 'function' && gvmPlayerPos();
    out.push({g: 'player', x: pp ? pp[0] : camera.position.x, z: pp ? -pp[2] : camera.position.z});
  }
  const inR = b => b.x > R.x0 && b.x < R.x0 + R.w && b.z > R.z0 && b.z < R.z0 + R.h, f = out.filter(inR);
  f.hid = out.hid;
  f.rise = (out.rise || []).map(r => ({...r, ring: r.ring.filter(p => inR({x: p[0], z: p[1]}))})).filter(r => r.ring.length);
  return f;
}
function wfxStep(dt) {
  const R = WFX.R, U = WFX.sim.mat.uniforms, now = (typeof fxNow === 'function' ? fxNow() : performance.now()) / 1000;
  const groups = new Map(), bodies = wfxBodies();
  let nd = 0;
  // surface breaks: the actor's highest / lowest vertex speed while it straddles the water line
  // an actor the game shows only once it is up (4/5's crocodile: hidden while it rises from y 1000, byte 0 set on
  // y <= 0, port12.js drop) never crosses the surface while drawn: appearing while it straddles the water counts as
  // the break, bursts for emergeT seconds (user 2026-11-14: the splashes "in the channel behind the grate when the croc
  // rises" were missing: the rise test above never fired, only a few walking-size splashes)
  WFX.rv = WFX.rv || new Map(); const seen = new Set(), wasHid = WFX.hid || new Set(); WFX.hid = bodies.hid;
  for (const r of bodies.rise) {
    seen.add(r.g); const o = WFX.rv.get(r.g), q = {top: r.top, bot: r.bot, v: 0, last: o ? o.last : 0, em: o ? o.em : 0};
    if (wasHid.has(r.g)) q.em = now + WFX.emergeT;
    if (q.em > now && now - q.last > WFX.riseEvery) {
      q.last = now;
      for (let i = 0; i < WFX.riseN * 2; i++) { const p = r.ring[Math.floor(Math.random() * r.ring.length)]; wfxSplash(p[0], p[1], 2000, WFX.emergeSize * (0.7 + 0.6 * Math.random())); }
      const p = r.ring[Math.floor(Math.random() * r.ring.length)];
      if (nd < 8) U.drops.value[nd++].set(p[0] - R.x0, p[1] - R.z0, WFX.rad * 4, -WFX.push * 6);
    }
    if (o) q.v = o.v * 0.5 + 0.5 * Math.max(Math.abs(r.top - o.top), Math.abs(r.bot - o.bot)) / Math.max(1e-3, dt);
    WFX.rv.set(r.g, q);
    if (q.v > WFX.riseV && r.top > R.lvl && r.bot < R.lvl && now - q.last > WFX.riseEvery) {
      q.last = now;
      for (let i = 0; i < WFX.riseN; i++) { const p = r.ring[Math.floor(Math.random() * r.ring.length)]; wfxSplash(p[0], p[1], 800 + q.v, WFX.riseSize); }
      const p = r.ring[Math.floor(Math.random() * r.ring.length)];
      if (nd < 8) U.drops.value[nd++].set(p[0] - R.x0, p[1] - R.z0, WFX.rad * 3, -WFX.push * 3 * Math.min(2, q.v / WFX.riseV));
    }
  }
  for (const k of [...WFX.rv.keys()]) if (!seen.has(k)) WFX.rv.delete(k);
  for (const b of bodies) { if (!groups.has(b.g)) groups.set(b.g, []); groups.get(b.g).push(b); }
  for (const [g, pts] of groups) {
    // each point continues the nearest point of last step (the legs keep their identity; a fit's axis sign flips freely)
    const old = WFX.prev.get(g) || [], used = new Set(), cur = [];
    for (const b of pts) {
      let best = null, bd = 1e18;
      for (const o of old) { if (used.has(o)) continue; const d = (o.x - b.x) ** 2 + (o.z - b.z) ** 2; if (d < bd) { bd = d; best = o; } }
      if (best) used.add(best);
      const p = best || {x: b.x, z: b.z, sp: 0, last: 0};
      const v = Math.min(3000, Math.sqrt(bd < 1e18 ? bd : 0) / Math.max(1e-3, dt));
      const sp = p.sp * 0.6 + v * 0.4, q = {x: b.x, z: b.z, sp, last: p.last};
      cur.push(q);
      const s = Math.min(1, sp / 700) + WFX.still / 700;
      if (nd < 8) U.drops.value[nd++].set(b.x - R.x0, b.z - R.z0, WFX.rad * (1 + 0.6 * Math.min(1, sp / 900)), -WFX.push * s);
      if (sp > WFX.splashV && now - q.last > WFX.splashEvery * (700 / Math.min(1400, sp))) { q.last = now; wfxSplash(b.x, b.z, sp); }
    }
    WFX.prev.set(g, cur);
  }
  for (const k of [...WFX.prev.keys()]) if (!groups.has(k)) WFX.prev.delete(k);
  // ambient rings (rooms with amb, see ambRate)
  const RA = WFX.rooms[WFX.room], amb = RA && RA.amb;   // amb: 1 = the defaults, or {rate, push, size} for this room
  if (amb && WFX.ambRate > 0 && R.tris.length) {
    const ar = amb.rate || WFX.ambRate, ap = amb.push || WFX.ambPush, as = amb.size || WFX.ambSize;
    WFX.ambAcc = Math.min(3, (WFX.ambAcc || 0) + dt * ar);
    const cx = camera.position.x, cz = camera.position.z;
    for (let k = 0; WFX.ambAcc >= 1 && nd < 8 && k < 12; k++) {
      const a = Math.random() * 2 * Math.PI, r = WFX.ambR * Math.sqrt(Math.random()), x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      if (!wfxInWater(x, z)) continue;
      WFX.ambAcc -= 1;
      U.drops.value[nd++].set(x - R.x0, z - R.z0, WFX.rad * as * (0.6 + 0.8 * Math.random()), -WFX.push * ap * (0.5 + Math.random()));
    }
  }
  // one-off pushes (WFX.pokes: [scene x, scene z, strength]), e.g. from a test or a shot into the water
  for (const q of WFX.pokes.splice(0)) if (nd < 8) U.drops.value[nd++].set(q[0] - R.x0, q[1] - R.z0, WFX.rad * 1.5, -q[2]);
  U.nd.value = nd; U.S.value = WFX.rt[0].texture;
  const keep = renderer.getRenderTarget(), ac = renderer.autoClear;
  renderer.autoClear = false;
  renderer.setRenderTarget(WFX.rt[1]); renderer.render(WFX.sim.scene, WFX.sim.cam);
  renderer.setRenderTarget(keep); renderer.autoClear = ac;
  WFX.rt.reverse(); WFX.H.value = WFX.rt[0].texture;
}
// the water picture as one sheet: each 1500-unit water cell of the room gets its face's whole 64-texel atlas block, at the
// cell's place (rest coords, game x/z of the room data). Each vertex carries its sheet coordinate = cell * 64 + its atlas
// texel inside the block, so with no sway the sheet gives the game's own texel at every pixel (no resampling), and a sway
// crosses into the neighbouring cell's block the way the game lays the blocks out, never across an atlas block seam
function wfxBake(m) {
  if (WFX.B.value) { WFX.B.value.dispose(); WFX.B.value = null; } if (WFX.B2.value) { WFX.B2.value.dispose(); WFX.B2.value = null; } WFX.Bk.value = 0;
  const cs = m.userData.cs, map = m.material.map, img = map && map.image, A = img && img.data, uv = m.geometry.attributes.uv;
  // the room-optimise mod (roomopt.js, on in the app) welds the room: indexed geometry, one vertex per shared corner.
  // Read uv per corner through the index (it used to refuse it, so the app's water had no sheet = smooth, user 2026-11-24)
  const ix = m.geometry.index, IX = ix && ix.array;
  if (!A || !(A instanceof Uint8Array) || map.flipY || (ix ? ix.count : uv.count) !== cs.length) return false;
  const AW = img.width, AH = img.height, K = 64;
  let U = uv.array; if (IX) { U = new Float32Array(cs.length * 2); for (let k = 0; k < cs.length; k++) { U[2 * k] = uv.array[2 * IX[k]]; U[2 * k + 1] = uv.array[2 * IX[k] + 1]; } }
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
  for (const c of cs) { x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); z0 = Math.min(z0, c[2]); z1 = Math.max(z1, c[2]); }
  // the cell = the mesh's own quad grid (smallest step between its corner coordinates): 1500 in the stage 10 gutters,
  // 2000 in 3/33A. A fixed 1500 there split quads across cells and left 16 of 96 cells unfilled = black triangles
  const step = a => { const v = [...new Set(a)].sort((p, q) => p - q); let s = 1e9; for (let i = 1; i < v.length; i++) s = Math.min(s, v[i] - v[i - 1]); return s < 1e9 ? s : 1500; };
  const CX = step(cs.map(c => c[0])), CZ = step(cs.map(c => c[2]));
  const NX = Math.max(1, Math.round((x1 - x0) / CX)), NZ = Math.max(1, Math.round((z1 - z0) / CZ));
  let W = NX * K, H = NZ * K, D;
  const R = new Float32Array(cs.length * 2), cell = new Map();
  const cellOf = t => { const gx = (cs[t][0] + cs[t + 1][0] + cs[t + 2][0]) / 3, gz = (cs[t][2] + cs[t + 1][2] + cs[t + 2][2]) / 3;
    return [Math.min(NX - 1, Math.max(0, Math.floor((gx - x0) / CX))), Math.min(NZ - 1, Math.max(0, Math.floor((gz - z0) / CZ)))]; };
  // each cell's texels: the uv rectangle of all its triangles (a 64 tile in stage 10, a 43x63 run of a continuous strip
  // in 3/33A), copied to the cell's corner and clamped to its edge texel past the rectangle
  for (let t = 0; t < cs.length; t += 3) {
    const [ci, cj] = cellOf(t), key = ci + ',' + cj; let b = cell.get(key); if (!b) cell.set(key, b = [1e9, 1e9, -1e9, -1e9]);
    for (let k = 0; k < 3; k++) { const u = U[2 * (t + k)] * AW, v = U[2 * (t + k) + 1] * AH; b[0] = Math.min(b[0], u); b[1] = Math.min(b[1], v); b[2] = Math.max(b[2], u); b[3] = Math.max(b[3], v); }
  }
  // a rectangle inside one 64-aligned block (every stage 10 tile) takes the whole block, as before; one that crosses a
  // block edge (3/33A's strip) starts at its own first texel
  const org = (lo, hi) => { const a = Math.floor(lo / K) * K; return hi <= a + K + 1e-3 ? [a, K] : [Math.floor(lo + 1e-3), Math.max(1, Math.ceil(hi - 1e-3) - Math.floor(lo + 1e-3))]; };
  let tiled = !IX;   // welded: a vertex can sit in two cells, so always the world-aligned sheet (one position per vertex)
  for (const b of cell.values()) { const [bx, ex] = org(b[0], b[2]), [by, ey] = org(b[1], b[3]); b.push(bx, by, ex, ey); if (ex !== K || ey !== K) tiled = false; }
  if (!tiled) {
    // not a set of tiles (3/33A: one continuous strip, u running along the channel): cells laid out in world x/z hold
    // texels in atlas orientation, so the sway and the noise crossing a cell edge read a mismatched cell = seams. Bake one
    // world-aligned sheet instead: each sheet texel = the atlas texel the game draws at that spot (barycentric uv of the
    // triangle under it), at the mesh's own texel size per axis. Seamless by construction; R = the vertex's sheet position
    let su = 0, sv = 0, nu = 0;
    for (let t = 0; t < cs.length; t += 3) for (let k = 0; k < 3; k++) { const a = t + k, b = t + (k + 1) % 3;
      const dw = Math.hypot(cs[b][0] - cs[a][0], cs[b][2] - cs[a][2]), dt = Math.hypot((U[2 * b] - U[2 * a]) * AW, (U[2 * b + 1] - U[2 * a + 1]) * AH);
      if (dw > 1 && dt > 0.5) { su += dw; sv += dt; nu++; } }
    const S = nu ? su / sv : 32;   // world units per atlas texel
    W = Math.max(1, Math.ceil((x1 - x0) / S)); H = Math.max(1, Math.ceil((z1 - z0) / S)); D = new Uint8Array(W * H * 4);
    const T = []; for (let t = 0; t < cs.length; t += 3) { const p = [0, 1, 2].map(k => [cs[t + k][0], cs[t + k][2]]);
      T.push({t, p, x0: Math.min(p[0][0], p[1][0], p[2][0]) - 1, x1: Math.max(p[0][0], p[1][0], p[2][0]) + 1, z0: Math.min(p[0][1], p[1][1], p[2][1]) - 1, z1: Math.max(p[0][1], p[1][1], p[2][1]) + 1}); }
    let last = T[0];
    const bary = (o, x, z) => { const [a, b, c] = o.p, d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]); if (!d) return null;
      const l0 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (z - c[1])) / d, l1 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (z - c[1])) / d, l2 = 1 - l0 - l1;
      return l0 > -1e-4 && l1 > -1e-4 && l2 > -1e-4 ? [l0, l1, l2] : null; };
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const x = x0 + (i + 0.5) * S, z = z0 + (j + 0.5) * S; let o = last, l = x >= o.x0 && x <= o.x1 && z >= o.z0 && z <= o.z1 ? bary(o, x, z) : null;
      if (!l) {   // the triangle under the texel; past the mesh edge the nearest one, its barycentrics clamped
        let bd = 1e18, near = T[0];
        for (const q of T) { if (x >= q.x0 && x <= q.x1 && z >= q.z0 && z <= q.z1) { const r = bary(q, x, z); if (r) { o = q; l = r; break; } }
          const dd = ((q.x0 + q.x1) / 2 - x) ** 2 + ((q.z0 + q.z1) / 2 - z) ** 2; if (dd < bd) { bd = dd; near = q; } }
        if (!l) { o = near; const [a, b, c] = o.p, d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]) || 1;
          const l0 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (z - c[1])) / d, l1 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (z - c[1])) / d;
          const m0 = Math.max(0, l0), m1 = Math.max(0, l1), m2 = Math.max(0, 1 - l0 - l1), ms = m0 + m1 + m2 || 1; l = [m0 / ms, m1 / ms, m2 / ms]; } }
      last = o; const t = o.t;
      const u = l[0] * U[2 * t] + l[1] * U[2 * t + 2] + l[2] * U[2 * t + 4], v = l[0] * U[2 * t + 1] + l[1] * U[2 * t + 3] + l[2] * U[2 * t + 5];
      const s = (Math.min(AH - 1, Math.max(0, Math.floor(v * AH))) * AW + Math.min(AW - 1, Math.max(0, Math.floor(u * AW)))) * 4, d = (j * W + i) * 4;
      D[d] = A[s]; D[d + 1] = A[s + 1]; D[d + 2] = A[s + 2]; D[d + 3] = A[s + 3];
    }
    for (let k = 0; k < cs.length; k++) { R[2 * k] = (cs[k][0] - x0) / S; R[2 * k + 1] = (cs[k][2] - z0) / S; }
  } else {
  D = new Uint8Array(W * H * 4);
  for (let t = 0; t < cs.length; t += 3) {
    const [ci, cj] = cellOf(t), b = cell.get(ci + ',' + cj), bx = b[4], by = b[5];
    for (let k = 0; k < 3; k++) { R[2 * (t + k)] = ci * K + U[2 * (t + k)] * AW - bx; R[2 * (t + k) + 1] = cj * K + U[2 * (t + k) + 1] * AH - by; }
  }
  for (const [key, b] of cell) {
    const [ci, cj] = key.split(',').map(Number), bx = b[4], by = b[5];
    const ex = Math.min(K, AW - bx, b[6]), ey = Math.min(K, AH - by, b[7]);
    for (let y = 0; y < K; y++) { const sy = by + Math.min(y, ey - 1);
      for (let x = 0; x < K; x++) { const s = (sy * AW + bx + Math.min(x, ex - 1)) * 4, d = ((cj * K + y) * W + ci * K + x) * 4;
        D[d] = A[s]; D[d + 1] = A[s + 1]; D[d + 2] = A[s + 2]; D[d + 3] = A[s + 3]; } }
  }
  }
  let Rv = R; if (IX) { Rv = new Float32Array(uv.count * 2); for (let k = 0; k < cs.length; k++) { Rv[2 * IX[k]] = R[2 * k]; Rv[2 * IX[k] + 1] = R[2 * k + 1]; } }
  m.geometry.setAttribute('wfxR', new THREE.BufferAttribute(Rv, 2));
  // the noise scale: mean |brightness difference| of two unrelated texels, so WFX.noise is in texels
  let sum = 0, n = 0; const Lm = k => (D[k] * 0.3 + D[k + 1] * 0.59 + D[k + 2] * 0.11) / 255;
  for (let k = 0; k < 4000; k++) { const a = ((k * 7919) % (W * H)) * 4, b = ((k * 104729 + 31) % (W * H)) * 4; sum += Math.abs(Lm(a) - Lm(b)); n++; }
  const T = new THREE.DataTexture(D, W, H, THREE.RGBAFormat); T.magFilter = T.minFilter = THREE.NearestFilter;
  T.wrapS = T.wrapT = THREE.RepeatWrapping; T.generateMipmaps = false; T.needsUpdate = true;
  const T2 = new THREE.DataTexture(D, W, H, THREE.RGBAFormat); T2.magFilter = T2.minFilter = THREE.LinearFilter;   // smooth noise source
  T2.wrapS = T2.wrapT = THREE.RepeatWrapping; T2.generateMipmaps = false; T2.needsUpdate = true; WFX.B2.value = T2;
  WFX.B.value = T; WFX.BS.value.set(W, H); WFX.BN.value = 1 / Math.max(1e-3, sum / n); WFX.Bk.value = 1;
  return true;
}
// the room's lamps: its additive-blend pieces (lamp glows) above the water, vertices clustered within 1600 units
function wfxLamps() {
  const C = [], v = new THREE.Vector3();
  for (const m of meshes) m.traverse(o => {
    if (!o.isMesh || !o.material || o.material.blending !== THREE.AdditiveBlending || !o.geometry || !o.geometry.attributes.position) return;
    o.updateMatrixWorld(); const P = o.geometry.attributes.position;
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld);
      if (v.y < WFX.R.lvl + 500) continue;
      let c = C.find(c => Math.hypot(c.x / c.n - v.x, c.y / c.n - v.y, c.z / c.n - v.z) < 1600);
      if (!c) C.push(c = {x: 0, y: 0, z: 0, n: 0});
      c.x += v.x; c.y += v.y; c.z += v.z; c.n++;
    }
  });
  WFX.lamps = C.slice(0, 8).map(c => [c.x / c.n, c.y / c.n, c.z / c.n]);
  WFX.lamps.forEach((l, i) => WFX.Lp.value[i].set(l[0], l[1], l[2], 1));
  WFX.Ln.value = WFX.lamps.length;
}
// ---- night reflection: the main camera's view mirrored about the water plane, before the water draws (onBeforeRender of
// the water mesh, main camera only; the water and the helpers are hidden in their own mirror picture)
function wfxReflect(cam) {
  if (WFX.inRefl || typeof glrMirror !== 'function' || !WFX.R) return;
  const t0 = performance.now();
  renderer.getDrawingBufferSize(WFX.sz || (WFX.sz = new THREE.Vector2()));
  const w = Math.max(16, Math.round(WFX.sz.x * WFX.reflScale)), h = Math.max(16, Math.round(WFX.sz.y * WFX.reflScale));
  if (!WFX.rt2) WFX.rt2 = new THREE.WebGLRenderTarget(w, h, {minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat, depthBuffer: true});
  else if (WFX.rt2.width !== w || WFX.rt2.height !== h) WFX.rt2.setSize(w, h);
  const pl = WFX.pl || (WFX.pl = {id: -1, n: new THREE.Vector3(0, 1, 0), c: new THREE.Vector3(), box: []});
  pl.c.set(cam.position.x, WFX.R.lvl, cam.position.z);
  const hid = [], hide = o => { if (o && o.visible) { o.visible = false; hid.push(o); } };
  for (const m of WFX.R.ms) hide(m);
  for (const p of WFX.spl) hide(p.sp);
  const ov = typeof glrHelpers === 'function' ? glrHelpers() : [];
  const clip = GLR.pClip, xr = renderer.xr.enabled;
  WFX.inRefl = true; GLR.pClip = 0; renderer.xr.enabled = false;
  try { glrMirror(pl, cam, WFX.rt2, WFX.RM.value); }
  finally { WFX.inRefl = false; GLR.pClip = clip; renderer.xr.enabled = xr; for (const o of hid) o.visible = true; for (const o of ov) o.visible = true; }
  WFX.RT.value = WFX.rt2.texture;
  WFX.reflMs = performance.now() - t0;
}
// ---- splashes
function wfxSplashClear() { for (const p of WFX.spl) { p.sp.material.map.dispose(); p.sp.material.dispose(); if (p.sp.parent) p.sp.parent.remove(p.sp); } WFX.spl = []; }
function wfxSplash(x, z, sp, mul = 1) {
  const F = WFX.fx; if (!F || WFX.spl.length >= WFX.splashMax) return;
  const t = F.tex.clone(); t.needsUpdate = true;
  const M = new THREE.SpriteMaterial({map: t, transparent: true, depthWrite: false, depthTest: true, opacity: 0.85, color: 0xd8e2e6});
  const s = new THREE.Sprite(M); s.renderOrder = 11; s.frustumCulled = false; s.userData.notTheGame = 'waterfx';
  const k = Math.min(1, sp / 1200), size = WFX.splashSize[0] + (WFX.splashSize[1] - WFX.splashSize[0]) * k * (0.7 + 0.3 * Math.random());
  s.scale.set(size * mul, size * mul, 1); s.center.set(0.5, 0.15);
  s.position.set(x + (Math.random() - 0.5) * 60 * mul, WFX.R.lvl, z + (Math.random() - 0.5) * 60 * mul);
  M.rotation = (Math.random() - 0.5) * 0.5;
  scene.add(s); WFX.spl.push({sp: s, age: 0, fi: -1});
}
function wfxSplashTick(dt) {
  const F = WFX.fx; if (!F) return;
  const total = F.ticks.reduce((a, b) => a + b, 0) / 30;
  WFX.spl = WFX.spl.filter(p => {
    p.age += dt;
    if (p.age >= total || p.sp.parent !== scene) { p.sp.material.map.dispose(); p.sp.material.dispose(); if (p.sp.parent) p.sp.parent.remove(p.sp); return false; }
    let t = p.age * 30, i = 0; while (i < F.ticks.length - 1 && t >= F.ticks[i]) t -= F.ticks[i++];
    if (p.fi !== i) { const uv = F.uv[i], tx = p.sp.material.map; tx.offset.set(uv[0] / F.W, 1 - (uv[1] + uv[3]) / F.H); tx.repeat.set(uv[2] / F.W, uv[3] / F.H); p.fi = i; }
    return true;
  });
}
function wfxBeforeRender(r, sc, cam, g, mat, grp) {
  const o = this.userData.wfxObr; if (o) o.call(this, r, sc, cam, g, mat, grp);
  if (WFX.night && WFX.amt.value > 0 && !WFX.inRefl && cam === camera && !(typeof GLR !== 'undefined' && GLR.inPlanar)) wfxReflect(cam);
}
function wfxTick(now) {
  requestAnimationFrame(wfxTick);
  if (typeof fxNow === 'function') now = fxNow(now);   // NOT THE GAME: the effects clock, held in photo mode (photomode.js)
  const dt = Math.min(0.1, (now - WFX.last) / 1000 || 0); WFX.last = now;
  const id = typeof cur !== 'undefined' && cur && cur.d && cur.d.id, R = wfxOn() && WFX.rooms[id];
  if (!R) { if (WFX.room) { WFX.room = null; WFX.R = null; wfxFree(); } return; }
  // a room (re)load builds new meshes: set up again when the water meshes we hold are gone
  if (WFX.fail && now - WFX.fail < 500) return;   // no water meshes yet (the room still building): look again in half a second
  if (id !== WFX.room || !WFX.R || WFX.R.ms.some(m => !m.parent)) { WFX.room = id; WFX.fail = 0; if (!wfxSetup(id, R)) { WFX.R = null; WFX.fail = now; return; } }
  for (const m of WFX.R.ms) { wfxPatchMat(m.material); for (const c of m.children) if (c.material && c.material.map && c.material.colorWrite !== false) wfxPatchMat(c.material); }
  if (WFX.lvlNow != null) { WFX.R.lvl = WFX.lvlNow; WFX.lvl.value = WFX.lvlNow; }   // wfxLevel: the plane follows the drawn water
  WFX.amt.value = WFX.gain; WFX.time.value = now / 1000 % 3600;
  // per room: dark / dim were set on stage 10's half-transparent water; opaque water (4/000) takes them in full
  WFX.dark.value = R.dark === undefined ? 0.45 : R.dark; WFX.dim.value = R.dim === undefined ? 0.5 : R.dim;
  { const l = R.lit; WFX.LLn.value = l ? Math.min(8, l.L.length) : 0; WFX.LLb.value = l ? l.b / 128 : 0;
    if (l) l.L.slice(0, 8).forEach((p, i) => WFX.LL.value[i].set(p[0], -p[1], l.A / 128, l.R)); }
  { const e = R.fade; WFX.FE.value.set(e ? e.x : 0, e ? -e.z : 0, e ? e.w : 0);
    // which side is water: towards the room's middle from each edge (x edge at the left = +1; world z = -file z)
    if (e && WFX.R) WFX.FS.value.set(WFX.R.x0 + WFX.R.w / 2 > e.x ? 1 : -1, WFX.R.z0 + WFX.R.h / 2 > -e.z ? 1 : -1); }
  { const m = WFX.R.ms[0];
    if (m.onBeforeRender !== wfxBeforeRender) { m.userData.wfxObr = m.onBeforeRender; m.onBeforeRender = wfxBeforeRender; } }
  WFX.Ron.value = WFX.night && WFX.RT.value ? 1 : 0; if (WFX.night) WFX.hl.value = 0;
  { const e = document.getElementById('waterFxSmooth'); WFX.style.value = e && e.checked ? 1 : 0; }
  WFX.acc += dt * WFX.hz;
  let n = 0;
  while (WFX.acc >= 1 && n < WFX.maxSteps) { WFX.acc -= 1; n++; wfxStep(1 / WFX.hz); }
  if (WFX.acc >= 1) WFX.acc = 0;
  WFX.T.value = Math.min(1, WFX.acc);
  wfxSplashTick(dt);
}
requestAnimationFrame(wfxTick);
{
  for (const id of ['waterFx', 'waterFxSmooth']) { const e = document.getElementById(id);
  if (e) { try { const v = localStorage.getItem(id); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem(id, e.checked ? '1' : '0'); } catch (x) {} }); } }
}
