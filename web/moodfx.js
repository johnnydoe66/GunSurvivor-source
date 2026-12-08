// NOT THE GAME (option moodLight "moody room lighting", default on; user 2026-11-14 on 8/3 the freezer, ROOM_8_124:
// "create more gloomy and dark lighting here so that the light fixtures light mostly central part of the freezer room
// and the walls and ceiling are dimmer than everything else, a moody atmosphere").
// The game lights the freezer flat: baked vertex colours plus a grey depth cue toward 128 and, in game mode, a +96
// additive full-screen box (ROOM_8_3_FREEZER.md), so walls, ceiling and floor all read the same light grey.
// What this does, per listed room: every room pixel is multiplied by how much light of the room's fixtures reaches it.
// Each fixture is a downward cone (a ceiling tube in a reflector housing): weight = cone^k x |n . l| / (1 + (d / r)^2),
// cone = the share of the lamp-to-point direction that points down (y is down in game coordinates). Floor under the
// lamps gets the full amount, the floor by the walls about half, the walls little (the cone barely reaches sideways)
// and the ceiling only the ambient. Normalised so the floor right under the middle lamp is 1 (exactly as drawn);
// the floor under the lamps is lifted to `peak` (brighter than the game). The fixtures' housings and rims go as dark as
// the ceiling; only the glowing tubes (bright texels on the diffuser underside) keep `cover` = 1, the game's own
// brightness (user: "lit parts of the lamps are dimmed, make them normal brightness"). In game mode the +96 haze box is scaled by `haze` in such a room, else
// it would lift the dark walls back to the old grey. Actors (zombies, the hanging meat) get the same factor through
// actorDepthCue (events.js; user: "make meat slabs react to light", "zombies too"): dim by the walls, lit in the pools.
// Off = exactly the game.
// Room-local coordinates = the room geometry's own (game units, y down), the same as envlights.js ENV_ROOM_LAMPS.
const MOOD_ROOMS = {
  // three fluorescent fixtures on the centre line x 0, z -3000 / 0 / 3000, diffuser at y -3300 (envlights.js)
  // peak: the floor under a lamp is drawn brighter than the game (user 2026-11-14: "it's just dimmed picture, I need
  // central part to be lit better"); fix: the housings (half sizes x 300, z 650 round each lamp, y -3550..-3280) are
  // drawn as dark as the ceiling round them ("make fixtures darker on top so they don't stand out among ceilings"),
  // only the bright tube texels on the diffuser underside (the face at y -3300) keep `cover` (1 = as the game draws them).
  ROOM_8_124: {lamps: [[0, -3250, -3000], [0, -3250, 0], [0, -3250, 3000]], r: 3000, cone: 2.5, amb: 0.22, peak: 1.5,
    haze: 0.4, cover: 1.0, fix: [300, 650, -3550, -3280], diffY: -3300,
    // the two tubes across x (lamp-relative): texel rows 3-6 and 14-17 of the diffuser picture (page tile 5, v 171..190
    // over x 250..-250); the bright strip between them (rows 10-11, x -13..-66) is the metal gap, not a lamp
    // (user: "middle part of the fixture is not lamp but space between two lamps")
    tubes: [50, 185, -237, -105],
    smooth: ['FX_0E008'],
    // its meat picture: atlas pixels x 1..126, y 129..254 (tile 0's lower left), 0.052 texels a unit (the game's own
    // mapping measured on the body: v 24 texels over 457 units)
    tri: [1, 129, 126, 126], triK: 0.052},   // the two carcasses on hooks: smooth per-pixel shading, no polygon creases (moodFlatCol)
};
const MOOD = {inv: {value: new THREE.Matrix4()}, on: {value: 0}, L: {value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()]},
  n: {value: 0}, peak: {value: 1}, fix: {value: new THREE.Vector4()}, diffY: {value: 0}, cover: {value: 0.6}, tri: {value: new THREE.Vector4(0, 0, 1, 1)}, tubes: {value: new THREE.Vector4()}, amb: {value: 0.3}, cone: {value: 2.5}, norm: {value: 1}, cfg: null};
function moodOptOn() { const e = document.getElementById('moodLight'); return e ? e.checked : true; }
// light reaching a point (CPU twin of the shader, for the normalisation and for tests)
function moodLightAt(c, p, nrm) {
  let s = 0;
  for (const [x, y, z] of c.lamps) {
    const dx = p[0] - x, dy = p[1] - y, dz = p[2] - z, d = Math.hypot(dx, dy, dz) || 1;
    const cone = Math.pow(Math.max(dy / d, 0), c.cone), cs = Math.abs((nrm[0] * dx + nrm[1] * dy + nrm[2] * dz) / d);
    s += cone * cs / (1 + (d / c.r) ** 2);
  }
  return s;
}
// after a room is built (catalog_view.js, viewer and game mode): switch on for a listed room
function moodApply() {
  const id = typeof cur !== 'undefined' && cur && cur.d && cur.d.id, c = moodOptOn() && MOOD_ROOMS[id] || null;
  MOOD.cfg = c; MOOD.on.value = c ? 1 : 0; if (!c) { moodRepose(); return; }
  c.lamps.slice(0, 4).forEach(([x, y, z], i) => MOOD.L.value[i].set(x, y, z, c.r));
  MOOD.n.value = Math.min(4, c.lamps.length); MOOD.amb.value = c.amb; MOOD.cover.value = c.cover; MOOD.cone.value = c.cone; MOOD.peak.value = c.peak || 1;
  if (c.fix) MOOD.fix.value.set(...c.fix); else MOOD.fix.value.set(0, 0, 0, 0); MOOD.diffY.value = c.diffY || 0;
  if (c.tri) MOOD.tri.value.set(...c.tri);
  if (c.tubes) MOOD.tubes.value.set(...c.tubes); else MOOD.tubes.value.set(-1e9, 1e9, 0, 0);
  const mid = c.lamps[Math.floor(c.lamps.length / 2)];
  MOOD.norm.value = moodLightAt(c, [mid[0], 0, mid[2]], [0, -1, 0]) || 1;   // the floor (y 0) under the middle lamp = 1
  moodRepose();
}
// actors already posed (a still prop is posed once): pose again so their smooth normals and colours follow the switch
function moodRepose() {
  if (typeof scene === 'undefined' || typeof actorPose !== 'function') return;
  const R = new Set(); scene.traverse(o => { if (o.userData && o.userData.moodRec) R.add(o.userData.moodRec); });
  R.forEach(a => { try { actorPose(a); } catch (e) {} });
}
// the vertex and fragment parts, from otShader on every room material; moodOn 0 = untouched
function moodShader(sh, actor) {
  Object.assign(sh.uniforms, {moodOn: MOOD.on, moodL: MOOD.L, moodN: MOOD.n, moodAmb: MOOD.amb, moodCone: MOOD.cone, moodNorm: MOOD.norm, moodCover: MOOD.cover, moodPeak: MOOD.peak, moodFix: MOOD.fix, moodDiffY: MOOD.diffY, moodTubes: MOOD.tubes});
  // world position back into the room's own coordinates (root's inverse): the same for room faces and actors
  sh.uniforms.moodInv = MOOD.inv;
  sh.uniforms.moodTri = MOOD.tri;
  // the actor-only attributes stay out of room shaders: a room material already uses most of WebGL's 16 attribute
  // slots (a room declaring them failed to link: "Too many attributes")
  const VA = actor ? 'varying vec3 vMoodP, vMoodN, vMtP, vMtN;\nvarying float vMt;\n' : 'varying vec3 vMoodP;\n';
  sh.vertexShader = VA + 'uniform mat4 moodInv;\n' +
    (actor ? 'attribute vec3 mnrm, mtpos, mtnrm;\nattribute float mtri;\n' : '') + sh.vertexShader.replace('#include <project_vertex>',
    '#include <project_vertex>\nvMoodP = (moodInv * modelMatrix * vec4(transformed, 1.0)).xyz;\n' + (actor ?
    'vMoodN = mat3(moodInv * modelMatrix) * mnrm;\nvMtP = mtpos; vMtN = mtnrm; vMt = mtri;' : ''));
  let fs = sh.fragmentShader;
  // a model in the room's `smooth` list (moodTriAttrs): its texture laid on by position, no uv seams
  if (actor) fs = fs.replace('#include <map_fragment>', `#include <map_fragment>
#ifdef USE_MAP
	if (moodOn > 0.5 && vMt > 0.5) {
		vec3 tw = pow(abs(normalize(vMtN)), vec3(4.0)); tw /= tw.x + tw.y + tw.z;
		vec2 ts = vec2(textureSize(map, 0));
		#define MT(q) texture2D(map, (moodTri.xy + floor(mod(q, moodTri.zw)) + 0.5) / ts)
		vec4 tc = MT(vMtP.zy) * tw.x + MT(vMtP.xz) * tw.y + MT(vMtP.xy) * tw.z;
		diffuseColor = vec4(diffuse, opacity) * tc;
	}
#endif`);
  sh.fragmentShader = (actor ? '#define MOOD_ACTOR\n' : '') + VA + `uniform vec4 moodTri;
uniform float moodOn; uniform vec4 moodL[4]; uniform int moodN; uniform float moodAmb, moodCone, moodNorm, moodCover, moodPeak, moodDiffY; uniform vec4 moodFix, moodTubes;
` + fs.replace('#include <dithering_fragment>', `if (moodOn > 0.5) {
	vec3 mn = normalize(cross(dFdx(vMoodP), dFdy(vMoodP)));
#ifdef MOOD_ACTOR
	// an actor: its own smooth vertex normals (moodActorN), so a rounded body shows no facets or seams; a mesh without
	// them (the attribute unset reads 0) keeps the face normal
	if (dot(vMoodN, vMoodN) > 1e-6) mn = normalize(vMoodN);
#endif
	float s = 0.0;
	for (int i = 0; i < 4; i++) {
		if (i >= moodN) break;
		vec3 dv = vMoodP - moodL[i].xyz; float d = max(length(dv), 1.0); vec3 l = dv / d;
		s += pow(max(l.y, 0.0), moodCone) * abs(dot(mn, l)) / (1.0 + (d / moodL[i].w) * (d / moodL[i].w));
	}
	float m = moodAmb + (moodPeak - moodAmb) * min(1.0, s / moodNorm);
#ifndef MOOD_ACTOR
	// inside a fixture's housing: only the glowing tubes on the underside keep moodCover; the housing and the metal
	// rim round the tubes (the same face as the tubes, told apart by texel brightness) go as dark as the ceiling
	for (int i = 0; i < 4; i++) {
		if (i >= moodN || moodFix.x <= 0.0) break;
		vec3 q = vMoodP - moodL[i].xyz;
		if (abs(q.x) < moodFix.x && abs(q.z) < moodFix.y && vMoodP.y > moodFix.z && vMoodP.y < moodFix.w) {
			float lum = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
			bool band = (q.x > moodTubes.x && q.x < moodTubes.y) || (q.x > moodTubes.z && q.x < moodTubes.w);
				float tube = (band && abs(mn.y) > 0.9 && abs(vMoodP.y - moodDiffY) < 15.0) ? smoothstep(0.6, 0.85, lum) : 0.0;
			m = mix(moodAmb * 0.8, moodCover, tube);
		}
	}
#endif
	gl_FragColor.rgb *= m;
}
#include <dithering_fragment>`);
}
// an actor's smooth normals for the mood light: the model's own vertex normals (corner c[4..6]), averaged over the
// corners that share a position on the same coordinate (the game splits a few, e.g. 4 of the meat's 46 points),
// posed every frame by actorPose (events.js) into the attribute mnrm. Null outside a mood room: nothing is computed.
function moodActorN(a) {
  if (!a.mesh || !a.meta) return null;
  a.mesh.userData.moodRec = a;   // so moodApply can re-pose a still prop (posed once) when the light switches on
  if (!MOOD.on.value) return null;
  const g = a.mesh.geometry, d = a.meta, C = d.corners;
  if (!d._moodN) {
    const sum = new Map(), key = c => c[3] + ',' + c[0] + ',' + c[1] + ',' + c[2];
    for (const c of C) {
      const l = Math.hypot(c[4], c[5], c[6]) || 1, k = key(c), e = sum.get(k) || [0, 0, 0];
      e[0] += c[4] / l; e[1] += c[5] / l; e[2] += c[6] / l; sum.set(k, e);
    }
    const s = new Float32Array(C.length * 3);
    C.forEach((c, i) => { const e = sum.get(key(c)), l = Math.hypot(e[0], e[1], e[2]) || 1; s[i * 3] = e[0] / l; s[i * 3 + 1] = e[1] / l; s[i * 3 + 2] = e[2] / l; });
    d._moodN = s;
  }
  if (!g.attributes.mnrm) g.setAttribute('mnrm', new THREE.BufferAttribute(new Float32Array(C.length * 3), 3));
  if (MOOD.cfg && MOOD.cfg.smooth && MOOD.cfg.smooth.includes(d.id) && !g.attributes.mtri) moodTriAttrs(g, d, MOOD.cfg);
  return {s: d._moodN, o: g.attributes.mnrm.array, attr: g.attributes.mnrm, flat: !!(MOOD.cfg && MOOD.cfg.smooth && MOOD.cfg.smooth.includes(d.id))};
}
// a model listed in the room's `smooth` also gets its texture by position (triplanar, in the model's own still frame):
// the game wraps the carcass in separate uv islands, so unrelated texels meet along every side (user: "if it's texture
// seam, blend it better"). Three projections of the same meat picture, blended by the smooth normal, run on across
// every edge. Only the faces on the meat picture's tile (the hook keeps its own mapping).
function moodTriAttrs(g, d, c) {
  const C = d.corners, n = C.length, P = new Float32Array(n * 3), lo = [1e9, 1e9, 1e9], k = c.triK || 0.05;
  for (const q of C) for (let j = 0; j < 3; j++) lo[j] = Math.min(lo[j], q[j]);
  const T = new Float32Array(n);
  C.forEach((q, i) => { for (let j = 0; j < 3; j++) P[i * 3 + j] = (q[j] - lo[j]) * k + 1; T[i] = q[8] === 0 ? 1 : 0; });
  g.setAttribute('mtpos', new THREE.BufferAttribute(P, 3));
  g.setAttribute('mtnrm', new THREE.BufferAttribute(d._moodN, 3));
  g.setAttribute('mtri', new THREE.BufferAttribute(T, 1));
}
// a model listed in the room's `smooth` (the hanging meat): the game's light is Gouraud per corner over a ~46-point
// body, so every polygon edge shows as a crease (user 2026-11-14: "give meat smooth shading, I don't want to see any
// seams and hard edges on it"). Its corner colours are set to the body's mean GTE light (same overall brightness) and
// the shape comes only from the mood light, per pixel on the smooth normals.
function moodFlatCol(a) {
  const C = a.meta.corners, col = a.mesh.geometry.attributes.color.array;
  let sum = 0, n = 0;
  for (let i = 0; i < C.length; i++) { const c = C[i]; if (!(c[14] & 1)) continue;
    for (let j = 0; j < 3; j++) if (c[11 + j] > 8) { sum += col[i * 3 + j] / (c[11 + j] / 128); n++; } }
  if (!n) return;
  const k = sum / n;
  for (let i = 0; i < C.length; i++) { const c = C[i]; if (c[14] & 1) for (let j = 0; j < 3; j++) col[i * 3 + j] = Math.min(255, c[11 + j] * k) / 128; }
  a.mesh.geometry.attributes.color.needsUpdate = true;
}
(function moodTick() { if (MOOD.on.value && typeof root !== 'undefined') MOOD.inv.value.copy(root.matrixWorld).invert(); requestAnimationFrame(moodTick); })();
// the factor on the game's full-screen additive box (fps.js fpsFillPass) in a mood room: the +96 grey haze
function moodHaze(f) {
  const c = MOOD.cfg; if (!c || !f || !f.semi || f.mode !== 1 || f.y0 !== undefined) return 1;
  return c.haze != null ? c.haze : 1;
}
document.addEventListener('DOMContentLoaded', () => {
  const e = document.getElementById('moodLight'); if (e) e.addEventListener('change', moodApply);   // a uniform: at once
});
