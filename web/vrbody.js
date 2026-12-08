// NOT THE GAME - Ark's body with the equipped gun in his hands (user 2026-10-13: "can you use this model as Ark's body in
// VR? Attach a gun to it?" and "create the same aiming and shooting system [as Unrecord, DEPPART, Bodycam] as a mod for
// this game to be used in game mode and later as VR body"). Off by default: index.html "Bodycam aiming + Ark body".
//
// The body is the user's rig, Desktop\MODELS\Ark Thompson Rig 2026\Ark_Rig+Hands_Full.fbx, converted by
// tools/vr/fbx_to_glb.py to mods/vrbody/ark_hands.glb (the body with full hands: wrist, hand, 3-bone fingers and thumb;
// ark_body.glb is the same body with paddle hands; user 2026-10-13: "hands not cupping properly") and before that to
// mods/vrbody/ark_body.glb (glTF metres, +Y up, faces +Z; 422 vertices, 468 faces, 15 deform
// bones, the 128 x 256 texture), drawn at 1 m = 1000 game units. It is posed from a pose source, VRB.src:
//   {eye: Vector3 (viewer world), yaw a (the game's facing in radians: forward (-sin a, 0, cos a)), pitch p,
//    gun: {pos, quat} (the grip anchor in the world; the gun's -Z is the barrel, +Y its top), wpn (item id 0..8),
//    moving, phase (the step cycle), fp (first person: the head is hidden)}
// bodycam.js fills it in game mode from the mouse; a WebXR session will fill it from the headset and the controllers.
// The arms reach the gun by two-bone IK (shoulder, elbow, wrist); the hands are turned to the grip. The gun is the game's
// own pickup model of the equipped weapon (ITEMDAT ITEM_00..08, the same item ids as the weapon slot 0x800A8970 +0).
// The hand placements on each gun are first guesses, to be replaced by Leon's from RE2 (user: "borrow poses from
// resident evil 2, Leon model for holding various weapons"; tools/vr/leon).

const VRB = {on: false, grp: null, body: null, mesh: null, bones: {}, rest: {}, guns: {}, gun: null, gunId: -1, src: null,
  load: null, len: {}, palm: {}};
const VRB_M = 1000;                                  // GLB metres -> game units
const VRB_EYE = [0, 1.615, 0.085];                   // the model's eye, metres in the model (between the eyes, in front of the neck)
// Body fit (NOT THE GAME, user 2026-12-04: "fix my inverse kinematics body ... hands correctly spanning to the length of
// my arms", "measure my body to adjust the skeleton"): VRB.scale = the whole model scaled to the player's eye height (xr.js
// xrBodySrc), VRB.armK = the arms lengthened past that to the player's measured reach (xr.js xrReach). 1 = Ark as he is.
function vrbS() { return VRB.scale || 1; }
function vrbArmS() { return (VRB.scale || 1) * (VRB.armK || 1); }
// Per gun, in the item model's own axes (x along the barrel, y down, z across; game units). dir: the side the muzzle is on
// (user-marked 2026-10-13: -x for 00..03, 05, 06, 07; +x for the shotgun 04 and the grenade gun 08). grip: where the right
// hand holds it (the anchor, origin of the gun frame); muzzle: the barrel's end, on its axis; top: the sight line's height
// (y) for aiming down the sights; support: where a long gun's left hand holds the fore-end.
const VRB_GUNS = {
  0: {dir: -1, grip: [100, 25], muzzle: [-152, -70], top: -96},
  1: {dir: -1, grip: [140, 30], muzzle: [-204, -88], top: -123},
  2: {dir: -1, grip: [120, 50], muzzle: [-190, -100], top: -143},
  3: {dir: -1, grip: [160, 40], muzzle: [-237, -112], top: -147},
  4: {dir: 1, grip: [-260, -20], muzzle: [480, -50], top: -107, support: [200, -40], long: true},
  5: {dir: -1, grip: [80, 30], muzzle: [-126, -55], top: -75},
  6: {dir: -1, grip: [100, 30], muzzle: [-148, -64], top: -82},
  7: {dir: -1, grip: [260, 60], muzzle: [-743, -15], top: -151, support: [0, 60], long: true},
  8: {dir: 1, grip: [-80, 50], muzzle: [370, 15], top: -122, support: [120, 20], long: true},
};
// item model (x, y, z) -> gun frame: -Z = the barrel, +Y = up, +X = right (a rotation: determinant +1)
function vrbGunLocal(g, x, y, z) { return [-g.dir * z, -(y - g.grip[1]), -g.dir * (x - g.grip[0])]; }

// Leon's holds from RE2 (user 2026-10-13: "try to copy those poses ... especially how high the hands grip the guns"):
// tools/vr/leon/leon_to_ark.py measures each weapon's aim_straight pose in the aim frame (x right, y up, z forward along
// the barrel, origin the eye, metres) -> mods/vrbody/leon/leon_holds.json. Which RE2 gun stands in for which item: the
// handgun for the pistols, the magnum for 05/06 (the two hardest kicks), the shotgun for the long guns 04/07, Claire's
// grenade launcher for 08 (07's identity is a guess: a 1 m long gun).
const VRB_LEON = {0: '02_handgun', 1: '02_handgun', 2: '02_handgun', 3: '02_handgun', 4: '07_shotgun', 5: '05_magnum',
  6: '05_magnum', 7: '07_shotgun', 8: '09_grenade_launcher'};
// Leon's torso and head follow the barrel's pitch by these fractions (aim up / aim down vs aim straight, handgun:
// torso +19.0 / -15.3 deg, head +21.3 / -21.9 deg for the barrel's +39.4 / -40.2)
const VRB_LEAN = {torso: [0.48, 0.38], head: [0.54, 0.54]};
function vrbHold(id) { const w = VRB.hold && VRB.hold[VRB_LEON[id]]; return w ? w.aim_straight : null; }
// where the grip anchor goes in the hip hold (gun frame from the eye: x right, y up, z back), from Leon's bore: the same
// bore point for the long guns; for the pistols the same sight line (Leon's is at the eye: his straight hold is an aimed
// one), kept 12 below the eye like the aim-down-sights hold so the sights do not cover the middle of the view, and
// centred (Leon's handgun is 56 mm right of his eye; user 2026-10-13: "the gun is too far right", the references have
// the pistol in the middle with the forearms coming in from the bottom corners), then a little left of the middle (the
// user's sketch on the centred one: an arrow to the left)
const VRB_PISTOL_X = -45;
function vrbHoldHip(id, G) {
  const L = vrbHold(id); if (!L) return null;
  const bore = L.bore.map(v => v * 1000), boreH = G.grip[1] - G.muzzle[1], top = G.grip[1] - G.top;
  const y = G.long ? bore[1] - boreH : Math.min((L.bore[1] + L.top_above_bore) * 1000 - top, -top - 12);
  return [G.long ? bore[0] : VRB_PISTOL_X, y, -bore[2]];
}

function vrbOn() { const el = document.getElementById('bodycam'); return !!(el && el.checked); }

// The body and the gun are lit the way the game lights its actors (events.js actorGteLight: the GTE NCCS, three flat
// world lights GTE_L, back colour 0.25, colour matrix 0.376, clamped at 255/128), per vertex in the shader on the
// skinned world normal. Replaces the flat 0xd8 tint the body had and the unlit gun (user 2026-10-13: "gun too bright":
// it was texel x 1, where an actor's lit face is texel x 0.25..0.63). The viewer's world is the game's with y and z
// flipped, so the lights are too. Every face is lit: the pickup's 39 pre-lit faces are its underside (the -z flank,
// no normals in ITEM_00, drawn texel x 1 on the floor where nobody sees them); held, they are an ordinary flank.
const VRB_GTE_L = GTE_L.map(r => new THREE.Vector3(r[0], -r[1], -r[2]));
function vrbGteLight(mat) {
  const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey ? mat.customProgramCacheKey() : '';
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev(sh, r);
    sh.uniforms.uGteL = {value: VRB_GTE_L};
    sh.vertexShader = 'uniform vec3 uGteL[3]; varying vec3 vGte;\n' + sh.vertexShader.replace('#include <skinbase_vertex>', `#include <skinbase_vertex>
      vec3 gteN = normal;
      #ifdef USE_SKINNING
        mat4 gteSk = skinWeight.x * boneMatX + skinWeight.y * boneMatY + skinWeight.z * boneMatZ + skinWeight.w * boneMatW;
        gteN = (bindMatrixInverse * gteSk * bindMatrix * vec4(gteN, 0.0)).xyz;
      #endif
      gteN = normalize(mat3(modelMatrix) * gteN);
      float gteS = max(0.0, dot(uGteL[0], gteN)) + max(0.0, dot(uGteL[1], gteN)) + max(0.0, dot(uGteL[2], gteN));
      vGte = vec3(min(255.0, floor(128.0 * (0.25 + 0.376 * gteS))) / 128.0);`);
    sh.fragmentShader = 'varying vec3 vGte;\n' + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= vGte;');
  };
  mat.customProgramCacheKey = () => key + 'vrbGte';
  return mat;
}

// Ark's meshes (body, hands, guns; NOT THE GAME) against the game's effect boards (user 2026-12-06, 7/1A9: "Ark's hands
// and body are lower drawing priority than this fire"): a board in the actor OT has a twin that, in game mode, draws
// with no depth test wherever the stencil says room-OT surface (1) (catalog_view.js otlBoard). These meshes live outside
// the room root, so otlSweep never marked them, the room's 1 stayed under them and the fire painted over Ark. Marked as
// solid actor geometry (stencil 0 where drawn): the twin skips them, the board itself meets them by depth.
function vrbOtl(M) { if (typeof otlMark === 'function') otlMark(M, 0); return M; }
function vrbLoad() {
  if (VRB.load) return VRB.load;
  VRB.load = new Promise((ok, bad) => new THREE.GLTFLoader().load('mods/vrbody/ark_hands.glb?v=1791902000', ok, null, bad)).then(gltf => {
    const grp = new THREE.Group(); grp.userData.vrb = true; grp.visible = false; scene.add(grp);
    VRB.cuffOff = [new THREE.Vector3(), new THREE.Vector3()];
    const body = gltf.scene; body.scale.setScalar(VRB_M); grp.add(body);
    body.traverse(o => {
      if (o.isBone) VRB.bones[o.name] = o;
      if (o.isSkinnedMesh) {
        VRB.mesh = VRB.mesh || o; o.frustumCulled = false; o.renderOrder = 3;     // two: the body and the hands
        const m0 = o.material, map = m0.map;
        if (map) { map.encoding = THREE.LinearEncoding; map.magFilter = THREE.NearestFilter; map.needsUpdate = true; }
        // lit like the game's actors (vrbGteLight), the actors' depth cue (events.js actorDepthCue)
        o.material = vrbGteLight(actorDepthCue(new THREE.MeshBasicMaterial({map, skinning: true})));
        if (m0.name === 'Ark_Body') { VRB.bodyMesh = o; o.material = vrbCuffMat(o.material); }
        vrbOtl(o.material);
      }
    });
    VRB.grp = grp; VRB.body = body;
    // ark_hands.glb hangs each hand off its own IK bone (Hand_IK_* under the pelvis): the wrist goes onto the forearm so
    // the arm carries it (attach keeps its rest world transform, the bind pose is untouched). VRB.hb: the bone that ends
    // the arm, the wrist here, the hand on the paddle-hand body.
    body.updateMatrixWorld(true);
    VRB.hb = {};
    for (const s of ['L', 'R']) {
      const w = VRB.bones['Wrist_' + s];
      if (w) { VRB.bones['Lower_Arm_' + s].attach(w); VRB.hb[s] = 'Wrist_' + s; } else VRB.hb[s] = 'Hand_' + s;
    }
    for (const [k, b] of Object.entries(VRB.bones)) VRB.rest[k] = b.quaternion.clone();
    // (VR fork, speed only) nothing reads a bone's Euler `rotation`; three re-derived it on every quaternion write
    // (~110 a frame), so the bones' quaternions no longer sync it. Matrices unchanged (checked bit for bit).
    for (const b of Object.values(VRB.bones)) b.quaternion._onChange(() => {});
    if (VRB.bodyMesh) vrbCuffInit(VRB.bodyMesh);
    // rest measurements in the model's own frame (the group unrotated): limb lengths, and each palm's normal in its
    // hand's frame (hanging arms: the palms face the thighs, +X for the right hand at -X, -X for the left)
    body.updateMatrixWorld(true);
    const wp = n => new THREE.Vector3().setFromMatrixPosition(VRB.bones[n].matrixWorld);
    for (const s of ['L', 'R']) {
      VRB.len[s] = [wp('Upper_Arm_' + s).distanceTo(wp('Lower_Arm_' + s)), wp('Lower_Arm_' + s).distanceTo(wp(VRB.hb[s]))];
      const q = VRB.bones[VRB.hb[s]].getWorldQuaternion(new THREE.Quaternion()).invert();
      VRB.palm[s] = new THREE.Vector3(s === 'R' ? 1 : -1, 0, 0).applyQuaternion(q).normalize();
    }
    VRB.legLen = wp('Upper_Leg_L').distanceTo(wp('Lower_Leg_L'));
    VRB.restP = Object.fromEntries(['Torso', 'Upper_Arm_R', 'Upper_Arm_L'].map(n => [n, wp(n)]));   // game units, feet at 0
    // the eye in the head's frame (game units), to keep the eye on the camera when the torso and head lean (Leon's pose)
    const hq = VRB.bones.Head.getWorldQuaternion(new THREE.Quaternion()).invert();
    VRB.eyeHead = new THREE.Vector3(...VRB_EYE).multiplyScalar(VRB_M).sub(wp('Head')).applyQuaternion(hq);
    VRB.eyeNeck = new THREE.Vector3(...VRB_EYE).multiplyScalar(VRB_M).sub(wp('Head'));   // model frame, rest (xr.js xrBodyEye)
    return fetch('mods/vrbody/leon/leon_holds.json?v=1791901000').then(r => r.json()).then(j => { VRB.hold = j.weapons; return VRB; },
      e => { console.warn('vrbody: leon_holds.json did not load', e); return VRB; });
  });
  VRB.load.catch(e => { console.warn('vrbody: ark_hands.glb did not load', e); });
  return VRB.load;
}

// The sleeves' cuffs (NOT THE MODEL; user 2026-10-13: "move the hands closer to the edges of the sleeves so that when I
// aim they don't get lost in the sleeves, imitating how the sleeves hang down around the hands when they are put
// forward"). In ark_hands.glb each forearm is a tube of two rings, the elbow and the cuff; the cuff is 14 vertices, all
// on Lower_Arm, 6-8 cm round a ~3 cm wrist and 2.7-3.9 cm PAST the wrist joint (measured from the GLB: it covered the
// hand's first 4 cm of the ~9 cm to the knuckles). The cuff ring is moved back VRB_CUFF_BACK along the forearm (its far
// edge now 0.6 cm short of the wrist joint), and in the shader it drops by VRB_CUFF_DROOP x the forearm's tilt from
// vertical, straight down across the forearm (a level forearm's sleeve rests on the arm's top and hangs under the wrist;
// a hanging arm's does not move). The hand mesh starts 4 cm inside the sleeve, so no gap opens.
const VRB_CUFF_BACK = 0.045, VRB_CUFF_DROOP = 0.03;  // metres
function vrbCuffInit(m) {
  const g = m.geometry, P = g.attributes.position, SI = g.attributes.skinIndex, SW = g.attributes.skinWeight, bones = m.skeleton.bones;
  const bindInv = m.bindMatrix.clone().invert(), cuff = new Float32Array(P.count), v = new THREE.Vector3();
  const bindPos = b => new THREE.Vector3().setFromMatrixPosition(m.skeleton.boneInverses[bones.indexOf(b)].clone().invert());
  const gi = [a => a.getX.bind(a), a => a.getY.bind(a), a => a.getZ.bind(a), a => a.getW.bind(a)];
  VRB.cuffN = {};
  for (const [s, sg] of [['R', 1], ['L', -1]]) {
    const la = VRB.bones['Lower_Arm_' + s], wr = VRB.bones['Wrist_' + s], li = bones.indexOf(la);
    if (li < 0 || bones.indexOf(wr) < 0) continue;
    const w = bindPos(wr), ax = w.clone().sub(bindPos(la)).normalize();
    let n = 0;
    for (let i = 0; i < P.count; i++) {
      let wl = 0;
      for (let c = 0; c < 4; c++) if (gi[c](SI)(i) === li) wl += gi[c](SW)(i);
      if (wl < 0.99) continue;
      v.fromBufferAttribute(P, i).applyMatrix4(m.bindMatrix);
      if (v.clone().sub(w).dot(ax) < -0.05) continue;              // the elbow ring
      v.addScaledVector(ax, -VRB_CUFF_BACK).applyMatrix4(bindInv);
      P.setXYZ(i, v.x, v.y, v.z); cuff[i] = sg; n++;
    }
    VRB.cuffN[s] = n;
  }
  P.needsUpdate = true; g.setAttribute('cuff', new THREE.BufferAttribute(cuff, 1));
  m.onBeforeRender = () => vrbCuffTick(m);
}
// per draw: the droop, world down taken across each forearm, into the mesh's own space (where the skinned vertex is)
function vrbCuffTick(m) {
  const inv = VRB.cuffInv || (VRB.cuffInv = new THREE.Matrix4()), sc = VRB_CUFF_DROOP * VRB_M / m.matrixWorld.getMaxScaleOnAxis();
  inv.copy(m.matrixWorld).invert();
  const e = new THREE.Vector3(), w = new THREE.Vector3(), d = new THREE.Vector3();
  for (const [k, s] of [[0, 'R'], [1, 'L']]) {
    e.setFromMatrixPosition(VRB.bones['Lower_Arm_' + s].matrixWorld); w.setFromMatrixPosition(VRB.bones['Wrist_' + s].matrixWorld);
    const ax = w.sub(e).normalize();
    d.set(0, -1, 0).addScaledVector(ax, ax.y);                     // down minus its part along the forearm; |d| = sin(tilt)
    const k2 = d.length();
    VRB.cuffOff[k].copy(d).transformDirection(inv).multiplyScalar(k2 * sc);
  }
}
function vrbCuffMat(mat) {
  const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey ? mat.customProgramCacheKey() : '';
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev(sh, r);
    sh.uniforms.uCuff = {value: VRB.cuffOff};
    sh.vertexShader = 'attribute float cuff; uniform vec3 uCuff[2];\n' + sh.vertexShader.replace('#include <skinning_vertex>',
      '#include <skinning_vertex>\n  transformed += max(cuff, 0.0) * uCuff[0] + max(-cuff, 0.0) * uCuff[1];');
  };
  mat.customProgramCacheKey = () => key + 'vrbCuff';
  return mat;
}

// the equipped gun's pickup model in the gun frame, textured from its own atlas like the actors (events.js evActor)
// A modded gun (tools/vr/guns: the user's split model exported from Blender, same gun frame in metres): its parts and its
// "Fire" clip (slide and barrel; keyed at 30 fps, slow enough to watch in Blender), played once per real round from its
// shot frame. No 3D flash: the game's own flash billboard is moved to the barrel's end (vrbFlashBoard).
// the headset's slide: ms back, ms home (vrbSlide). Was [18, 32]: 50 ms is 1-3 headset frames at 36-72 fps, often none
// at the rear, so the slide looked still (user 2026-12-04: "the slide on glock doesn't move"); now ~2 + ~4 frames at 72 Hz
// and the first frame past the back stroke always shows the slide fully back (vrbSlide sl.rear)
const VRB_SLIDE_MS = [28, 56];
const VRB_FIRE_SPEED = 24;                           // clip time scale: the 2.3 s keyed stroke plays in ~0.1 s (user: 0.23 s "too slow")
function vrbGunGlb(id, name, G) {
  return new Promise((ok, bad) => new THREE.GLTFLoader().load(`mods/vrbody/guns/${name}.glb?v=1791900300`, ok, null, bad)).then(gltf => {
    const root = gltf.scene; root.scale.setScalar(VRB_M);
    let barrel = null;
    root.traverse(m => {
      if (m.name.endsWith('_barrel')) barrel = m;
      if (!m.isMesh) return;
      m.frustumCulled = false; m.renderOrder = 3;
      // the Blender material is emission (texture x vertex colour), so the atlas arrives as the emissive map
      const map = m.material.map || m.material.emissiveMap;
      if (map) { map.encoding = THREE.LinearEncoding; map.magFilter = map.minFilter = THREE.NearestFilter; map.generateMipmaps = false; map.needsUpdate = true; }
      m.material = vrbOtl(vrbGteLight(actorDepthCue(new THREE.MeshBasicMaterial({map, vertexColors: !!m.geometry.attributes.color, alphaTest: 0.01, side: THREE.DoubleSide}))));
    });
    const o = new THREE.Group(); o.add(root); o.userData.vrb = true; o.userData.id = id;
    o.userData.barrel = barrel;                      // its origin is the muzzle end (follows the recoil)
    o.userData.muzzle = barrel ? barrel.position.clone().multiplyScalar(VRB_M) : new THREE.Vector3(...vrbGunLocal(G, G.muzzle[0], G.muzzle[1], 0));
    o.userData.len = Math.abs(G.muzzle[0] - G.grip[0]);
    const ci = gltf.animations.findIndex(c => c.name === 'Fire');
    if (ci >= 0) {
      const mixer = new THREE.AnimationMixer(root), act = mixer.clipAction(gltf.animations[ci]);
      act.setLoop(THREE.LoopOnce, 1); act.clampWhenFinished = false; act.timeScale = VRB_FIRE_SPEED;
      const ex = (gltf.parser.json.animations[ci] || {}).extras || {};
      o.userData.mixer = mixer; o.userData.fire = act; o.userData.shotT = (ex.shot_frame || 1) / 30;   // the exporter: t = frame / fps
      // the slide's rearmost stretch of the clip (the first and last key at its full travel; ITEM_00: 1.333-1.433 s)
      const tr = gltf.animations[ci].tracks.find(t => /_slide\.position$/.test(t.name));
      if (tr) {
        const n = tr.times.length, mag = i => Math.hypot(tr.values[3 * i], tr.values[3 * i + 1], tr.values[3 * i + 2]);
        let mx = 0; for (let i = 0; i < n; i++) mx = Math.max(mx, mag(i));
        const at = []; for (let i = 0; i < n; i++) if (mag(i) > mx - 1e-6) at.push(tr.times[i]);
        o.userData.rearT = [at[0], at[at.length - 1]];
      }
      o.userData.endT = gltf.animations[ci].duration;
    }
    o.userData.glb = true;
    return o;
  });
}

// The barrel's end in the world (the muzzle-flash point), or null without a shown gun
function vrbMuzzleWorld(v) {
  const g = VRB.gun; if (!g || !g.visible) return null;
  const b = g.userData.barrel;
  return b ? b.getWorldPosition(v) : g.localToWorld(v.copy(g.userData.muzzle));
}
// Not the game (user 2026-10-13: "we'll use original muzzle flash at the end of the barrel"): while the body's gun is
// shown, the game's own muzzle-flash billboard (CLUT 0x7B58, gamevm.js gvmBoardsDraw) is drawn at the barrel's end
// instead of the game's point, at its world size (60 units = 6 cm; the game's point is ~2 m out, so keeping the size it
// had on screen left a 2 cm speck), its centre a little ahead so it bursts out of the muzzle.
const VRB_FLASH_CLUT = 0x7B58, VRB_FLASH_AHEAD = 0.3;
function vrbFlashBoard(b, sp) {
  // the game's shot flash, 2000 in front of the eye with flags 0x1402 set (measured 2026-10-25): the handguns' round
  // (8009A4A4: CLUT 0x7B58, 8x8 pictures) and the Shotgun / Magnum / Custom flash (80098AD4: two nodes, CLUTs 0x7998 +
  // 0x78D8, its own pictures and ~10 frames). Not the same CLUT's 24x24 / 16x16 bursts: the hit spark on an actor
  // (800A05D0, flags 0x140C) stays at the hit point (it was drawn at the gun as a red blob on zombie hits; found in OTS)
  if (b._fl === undefined) { const k = b.key.split(','); b._fl = (b.fl & 0x1402) === 0x1402 && (+k[4] !== VRB_FLASH_CLUT || (+k[2] === 8 && +k[3] === 8)); }
  if (!b._fl || !vrbOn()) return;
  const m = vrbMuzzleWorld(new THREE.Vector3()), P = sp.parent; if (!m || !P) return;
  // the sprite lives in evGroup (the game's axes: y and z flipped, no scale), the muzzle in the world
  P.updateMatrixWorld();
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(VRB.gun.quaternion);
  sp.position.copy(P.worldToLocal(m.addScaledVector(fwd, sp.scale.x * VRB_FLASH_AHEAD)));
  // depth-tested against the gun, whatever ordering table the game put it in (user: "muzzle flash renders in front of the
  // gun sometimes"): otlBoard draws an actor-OT "front" board with no depth test and a room-OT one through its stencil
  // twin, which put the flash over the slide whenever the game flagged it front. The gun is opaque and drawn first.
  const M = sp.material, tw = sp.userData.otlTwin;
  M.visible = true; M.depthTest = true; M.depthWrite = false; M.stencilWrite = false;
  if (tw) tw.visible = false;
}

// the hands' grip on a gun, when tools/vr/hands/fit_grip.py has made one (mods/vrbody/grips/<ITEM>.json: each wrist in
// the gun frame, every hand bone's rotation in it)
const VRB_GRIP_V = 1791902000;
function vrbGun(id) {
  if (VRB.guns[id]) return VRB.guns[id];
  const name = 'ITEM_' + id.toString(16).toUpperCase().padStart(2, '0'), G = VRB_GUNS[id];
  const grip = o => fetch(`mods/vrbody/grips/${name}.json?v=${VRB_GRIP_V}`).then(r => r.ok ? r.json() : null, () => null).then(j => { o.userData.grip = j; return o; });
  VRB.guns[id] = vrbGunGlb(id, name, G).catch(() => Promise.all([fetch(`models/${name}.json`).then(r => r.json()), fetch(`models/${name}.bin`).then(r => r.arrayBuffer())]).then(([meta, bin]) => {
    const A = meta.atlas, cols = A.w / 256;
    const px = new Uint8Array(bin.slice(0, A.w * A.h * 4)); px.fill(255, px.length - 4);
    const tx = new THREE.DataTexture(px, A.w, A.h, THREE.RGBAFormat);
    tx.magFilter = tx.minFilter = THREE.NearestFilter; tx.flipY = false; tx.needsUpdate = true;
    const C = meta.corners, n = C.length, pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
    C.forEach((c, i) => {
      pos.set(vrbGunLocal(G, c[0], c[1], c[2]), i * 3);
      if (c[8] >= 0) { uv[i * 2] = ((c[8] % cols) * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(c[8] / cols) * 256 + c[10] + 0.5) / A.h; }
      else { uv[i * 2] = (A.w - 0.5) / A.w; uv[i * 2 + 1] = (A.h - 0.5) / A.h; }
      col.set(c[14] & 1 ? [1, 1, 1] : [c[11] / 128, c[12] / 128, c[13] / 128], i * 3);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, vrbOtl(vrbGteLight(actorDepthCue(new THREE.MeshBasicMaterial({map: tx, vertexColors: true, alphaTest: 0.01, side: THREE.DoubleSide})))));
    m.frustumCulled = false; m.renderOrder = 3;
    const o = new THREE.Group(); o.add(m); o.userData.vrb = true; o.userData.id = id;
    o.userData.muzzle = new THREE.Vector3(...vrbGunLocal(G, G.muzzle[0], G.muzzle[1], 0));
    o.userData.len = Math.abs(G.muzzle[0] - G.grip[0]);
    return o;
  })).then(grip);
  return VRB.guns[id];
}

// ---------------------------------------------------------------- posing
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const vrbPos = n => new THREE.Vector3().setFromMatrixPosition(VRB.bones[n].matrixWorld);
// turn bone b (about its own origin) so that its child at local position cl points at the world point T
// (VR fork, speed only) world rotations are read straight off matrixWorld: every bone change here and in xr.js xrArms is
// followed by updateMatrixWorld(true) on that bone, and vrbPose starts with the whole group's, so a parent's matrixWorld
// is current; getWorldQuaternion recomposed the whole ancestor chain on each of the ~50 calls a frame. Bit-identical
// (every bone's matrixWorld, quaternion and position, desktop hold and the fake-headset harness; tools/vr/XR_PERF.md).
const _dp = new THREE.Vector3(), _ds = new THREE.Vector3();
const vrbWq = (o, q) => { o.matrixWorld.decompose(_dp, q, _ds); return q; };
function vrbAim(b, cl, T) {
  const P = _v1.setFromMatrixPosition(b.matrixWorld), Q = vrbWq(b, _q1);
  const cur = cl.clone().normalize().applyQuaternion(Q), want = _v2.copy(T).sub(P).normalize();
  const Qn = new THREE.Quaternion().setFromUnitVectors(cur, want).multiply(Q);
  b.quaternion.copy(vrbWq(b.parent, _q2).invert().multiply(Qn)); b.updateMatrixWorld(true);
}
// set bone b's world rotation to Qw
function vrbSetWorld(b, Qw) { b.quaternion.copy(vrbWq(b.parent, _q2).invert().multiply(Qw)); b.updateMatrixWorld(true); }
// turn bone b by ang about the world axis ax
function vrbTurn(b, ax, ang) { vrbSetWorld(b, new THREE.Quaternion().setFromAxisAngle(ax, ang).multiply(vrbWq(b, _q1))); }
// the hand's world rotation that lays its bone along axW (wrist -> fingers) with the palm facing palmW
function vrbHandQ(s, axW, palmW) {
  const al = new THREE.Vector3(0, 1, 0), pl = VRB.palm[s].clone();
  pl.addScaledVector(al, -pl.dot(al)).normalize();
  const aw = axW.clone().normalize(), pw = palmW.clone().addScaledVector(aw, -palmW.dot(aw)).normalize();
  const Ml = new THREE.Matrix4().makeBasis(al, pl, new THREE.Vector3().crossVectors(al, pl));
  const Mw = new THREE.Matrix4().makeBasis(aw, pw, new THREE.Vector3().crossVectors(aw, pw));
  return new THREE.Quaternion().setFromRotationMatrix(Mw.multiply(Ml.transpose()));
}
// two-bone arm: shoulder -> wrist at W (clamped to reach), the elbow toward the pole direction. Near and out of reach both
// bones lengthen together up to VRB_STRETCH (NOT THE GAME; BONEWORKS SLZ_Body.LimbStretch, RVA 0xf344f0, moves the elbow's
// and the wrist's local z the same way), so a hand a little beyond Ark's reach keeps its sleeve instead of floating off
// it; vrbPose puts the lengths back each frame. The stretch is Into the Radius's live Quest arm IK (UE TwoBoneIK
// AllowStretching in ABP_Player_MainWithHands, StartStretchRatio 0.95; tools/vr/ref/itr1/NOTES.txt): it starts at 0.95
// of the reach and grows to VRB_STRETCH at VRB_STRETCH x the reach, so the arm straightens only there. A hard clamp at
// the reach locked it straight at 1.0 and the elbow popped: 13.9 degrees per mm of hand travel just short of the reach,
// 0.81 at most now (a straight-armed aim at 1.097 x reach keeps a 12.7 degree bend).
const VRB_STRETCH = 1.12, VRB_STRETCH0 = 0.95;
function vrbArmLen(s, k) {
  const lo = VRB.bones['Lower_Arm_' + s], ha = VRB.bones[VRB.hb[s]];
  if (!VRB.armPos) VRB.armPos = {};
  const P = VRB.armPos[s] || (VRB.armPos[s] = [lo.position.clone(), ha.position.clone(), 1]);
  if (P[2] === k) return;
  lo.position.copy(P[0]).multiplyScalar(k); ha.position.copy(P[1]).multiplyScalar(k); P[2] = k;
}
// The shoulder reaches (NOT THE GAME, user 2026-12-04 "arm length not fixed"): a real shoulder comes forward / up toward
// a reaching hand (the user's wrist: 0.52 m from Ark's shoulder hanging, 0.71 m reaching forward), so in the headset a
// target past VRB_PROT0 of the arm moves the shoulder joint toward it by up to VRB_PROT m (scaled), put back each call.
const VRB_PROT = 0.12, VRB_PROT0 = 0.97, VRB_SH_UP = 0.06, VRB_SH_FWD = 0.05;
function vrbArm(s, W, pole) {
  const up = VRB.bones['Upper_Arm_' + s], lo = VRB.bones['Lower_Arm_' + s], ha = VRB.bones[VRB.hb[s]];
  if (!VRB.upPos) VRB.upPos = {};
  const U0 = VRB.upPos[s] || (VRB.upPos[s] = up.position.clone()); up.position.copy(U0); up.updateMatrixWorld(true);
  if (VRB.src && VRB.src.xr) {
    // shoulder guess (user 2026-12-04 "no shoulder tracking or shoulder guessing"): the joint rises with the arm (a shrug,
    // up to VRB_SH_UP m with the hand straight up) and comes forward with it (VRB_SH_FWD m reaching ahead), plus the
    // reach above (VRB_PROT past VRB_PROT0 of the arm), all along the torso's turn (S.twist)
    const S0 = vrbPos('Upper_Arm_' + s), dd = W.clone().sub(S0), dl = dd.length(), Ls = (VRB.len[s][0] + VRB.len[s][1]) * vrbArmS();
    if (dl > 1) {
      const n = dd.divideScalar(dl), sc = VRB_M * vrbS(), Y = new THREE.Vector3(0, 1, 0), src = VRB.src;
      const fwT = new THREE.Vector3(-Math.sin(src.yaw), 0, Math.cos(src.yaw)).applyAxisAngle(Y, -(src.twist || 0));
      const off = new THREE.Vector3().addScaledVector(Y, VRB_SH_UP * sc * Math.max(0, n.y)).addScaledVector(fwT, VRB_SH_FWD * sc * Math.max(0, n.dot(fwT)));
      const over = dl - VRB_PROT0 * Ls; if (over > 0) off.addScaledVector(n, Math.min(over, VRB_PROT * sc));
      up.parent.updateMatrixWorld(true); up.position.copy(up.parent.worldToLocal(S0.add(off))); up.updateMatrixWorld(true);
    }
  }
  const S = vrbPos('Upper_Arm_' + s), d0 = W.clone().sub(S);   // VRB.len: measured in the world, already game units
  if (VRB.src && VRB.src.xr && !(typeof XR !== 'undefined' && XR.idle) && typeof xrReach === 'function') xrReach(s, W);   // the player's reach (xr.js)
  const as = vrbArmS(), r = d0.length() / ((VRB.len[s][0] + VRB.len[s][1]) * as - 1);
  let k = 1 + (VRB_STRETCH - 1) * Math.min(1, Math.max(0, (r - VRB_STRETCH0) / (VRB_STRETCH - VRB_STRETCH0)));
  // hands never leave the sleeves (user 2026-12-08: "can you make vr hands never get detached from the sleeves as
  // default?"): in the headset, past VRB_STRETCH the arm keeps lengthening until its wrist is on the hand, instead of
  // stopping short and leaving a gap between the cuff and the hand model. XR.cfg.sleeve = false (F10 Game): the old cap.
  if (VRB.src && VRB.src.xr && !(typeof XR !== 'undefined' && XR.cfg && XR.cfg.sleeve === false)) k = Math.max(k, (d0.length() + 1.5) / ((VRB.len[s][0] + VRB.len[s][1]) * as));
  vrbArmLen(s, k * (VRB.armK || 1));                         // local bone offsets: the group's scale is already in them
  const L1 = VRB.len[s][0] * as * k, L2 = VRB.len[s][1] * as * k;
  const d = Math.max(1, Math.min(L1 + L2 - 1, d0.length())), n = d0.normalize();
  const ca = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))), sa = Math.sqrt(1 - ca * ca);
  const p = pole.clone().addScaledVector(n, -pole.dot(n)); if (p.lengthSq() < 1e-6) p.set(0, -1, 0); p.normalize();
  const E = S.clone().addScaledVector(n, L1 * ca).addScaledVector(p, L1 * sa);
  vrbAim(up, lo.position, E);
  vrbAim(lo, ha.position, S.clone().addScaledVector(n, d));
}

// Pose the body and the gun from VRB.src. Called each rendered frame by the pose source (bodycam.js, later WebXR).
// Crouching (NOT THE GAME; user 2026-12-01: "crouch or sit in real life and my vr body would do the same"): S.crouch
// game units below standing (xr.js xrCrouch). The pelvis goes down by it (at most VRB_CROUCH_REACH of the leg) and back by
// VRB_CROUCH_BACK of that (a squat keeps its weight over the feet), the torso leans forward so the head comes back over
// where it stood, each leg is solved by two-bone IK from its hip to its foot, which keeps its standing place and its
// turn (knees forward and a little apart), and the body slides so the model's eye is back on the head across the floor.
const VRB_CROUCH_REACH = 0.72, VRB_CROUCH_BACK = 0.45, VRB_KNEE_OUT = 0.25;
function vrbCrouch(S, fw, right) {
  const B = VRB.bones, P = B.Pelvis; if (!P || !B.Foot_L || !B.Foot_R) return;
  const legs = ['L', 'R'].map(s => {
    const H = vrbPos('Upper_Leg_' + s), K = vrbPos('Lower_Leg_' + s), F = vrbPos('Foot_' + s);
    return {s, F, L1: H.distanceTo(K), L2: K.distanceTo(F), fq: vrbWq(B['Foot_' + s], new THREE.Quaternion())};
  });
  // the torso over the feet: the head (Torso -> Head) turned forward until it is back above its standing spot. The lean
  // lowers the eye too, so the pelvis is then raised by what the eye went below S.crouch: the model's eye drops by
  // S.crouch exactly, as the view does (measured 2026-12-01: without it the eye went 8% below the view)
  const eyeY = () => VRB.eyeHead ? vrbPos('Head').add(VRB.eyeHead.clone().multiplyScalar(vrbS()).applyQuaternion(B.Head.getWorldQuaternion(new THREE.Quaternion()))).y : vrbPos('Head').y;
  const e0 = eyeY(), Lh = vrbPos('Head').distanceTo(vrbPos('Torso'));
  const reach = Math.min(...legs.map(l => l.L1 + l.L2)), cap = VRB_CROUCH_REACH * reach;
  const drop0 = Math.min(S.crouch, cap), back = VRB_CROUCH_BACK * drop0, lean = Lh > 1 ? Math.asin(Math.min(0.8, back / Lh)) : 0;
  const Pw0 = vrbPos('Pelvis'), Pw = Pw0.clone().add(new THREE.Vector3(0, -drop0, 0)).addScaledVector(fw, -back);
  const setP = w => { P.parent.updateMatrixWorld(true); P.position.copy(P.parent.worldToLocal(w.clone())); P.updateMatrixWorld(true); };   // worldToLocal writes into its argument
  setP(Pw);
  if (lean) vrbTurn(B.Torso, right, -lean);                  // - about `right` = forward
  const err = (e0 - eyeY()) - Math.min(S.crouch, cap);       // > 0: the eye went too far down
  if (err > 0) { Pw.y = Math.min(Pw0.y, Pw.y + err); setP(Pw); }
  VRB.crouchDrop = Pw0.y - Pw.y;
  for (const l of legs) {
    const up = B['Upper_Leg_' + l.s], lo = B['Lower_Leg_' + l.s], ft = B['Foot_' + l.s];
    const H = vrbPos('Upper_Leg_' + l.s), d0 = l.F.clone().sub(H);
    const d = Math.max(1, Math.min(l.L1 + l.L2 - 1, d0.length())), n = d0.normalize();
    const ca = Math.max(-1, Math.min(1, (l.L1 * l.L1 + d * d - l.L2 * l.L2) / (2 * l.L1 * d))), sa = Math.sqrt(1 - ca * ca);
    const pole = fw.clone().addScaledVector(right, (l.s === 'L' ? -1 : 1) * VRB_KNEE_OUT);   // L is on the model's +X = -right
    pole.addScaledVector(n, -pole.dot(n)); if (pole.lengthSq() < 1e-6) pole.copy(fw); pole.normalize();
    vrbAim(up, lo.position, H.clone().addScaledVector(n, l.L1 * ca).addScaledVector(pole, l.L1 * sa));
    vrbAim(lo, ft.position, H.clone().addScaledVector(n, d));
    vrbSetWorld(ft, l.fq);
  }
  if (VRB.eyeHead) {                                        // the model's eye back on the head across the floor
    const eyeW = vrbPos('Head').add(VRB.eyeHead.clone().multiplyScalar(vrbS()).applyQuaternion(B.Head.getWorldQuaternion(new THREE.Quaternion())));
    VRB.grp.position.x += S.eye.x - eyeW.x; VRB.grp.position.z += S.eye.z - eyeW.z; VRB.grp.updateMatrixWorld(true);
  }
}
// Walking and running in the headset (NOT THE GAME, user 2026-12-04 "add walking and running animation. my body is stiff
// but moves"). Before, a standing crouch of 16 mm (the tallest eye of the session as "standing") put every frame through
// vrbCrouch, which has no step swing, and the old cycle (keys W/A/S/D, forward only) never ran. Now the gait is driven
// by how the body really moves across the floor (S.eye from frame to frame, the lean excluded): the legs swing along the
// direction of travel (strafe, backwards), one stride every VRB_STRIDE m (longer running), the knee folds on the forward
// swing, the hips dip twice a stride and the torso leans into a run. Speeds: walk ~1.3 m/s, run past VRB_RUN0.
const VRB_CROUCH_MIN = 40, VRB_STRIDE = [1.3, 2.1], VRB_RUN0 = 2.4, VRB_RUN1 = 3.6;   // walk measured 1.8-2.0 m/s
function vrbGait(S, fw, right, up) {
  const B = VRB.bones, now = performance.now(), sc = vrbS(), G = VRB.gait || (VRB.gait = {p: null, t: now, v: new THREE.Vector3(), ph: 0, w: 0});
  const p = new THREE.Vector3(S.eye.x, 0, S.eye.z), dt = Math.min(0.1, Math.max(0.001, (now - G.t) / 1000));
  if (G.p) {
    const d = p.clone().sub(G.p);
    if (d.length() < 0.8 * VRB_M) G.v.lerp(d.divideScalar(dt), 1 - Math.exp(-dt / 0.25));   // 0.25 s: the game moves at 30 fps, the headset draws at 72-90; a jump (room change, warp) is not a step
  }
  G.p = p; G.t = now;
  const spd = G.v.length() / VRB_M / sc;                     // m/s at the player's size
  const run = Math.max(0, Math.min(1, (spd - VRB_RUN0) / (VRB_RUN1 - VRB_RUN0)));
  G.w += ((spd > 0.15 ? Math.min(1, spd / 1.0) : 0) - G.w) * (1 - Math.exp(-dt / 0.12));
  const stride = (VRB_STRIDE[0] + (VRB_STRIDE[1] - VRB_STRIDE[0]) * run) * sc;
  G.ph = (G.ph + spd / stride * 2 * Math.PI * dt) % (2 * Math.PI * 1000);
  const w = G.w; VRB.gaitInfo = {spd: +spd.toFixed(2), run: +run.toFixed(2), w: +w.toFixed(2)};
  if (w < 0.02) return;
  const dir = spd > 0.05 ? G.v.clone().setY(0).normalize() : fw.clone(), ax = new THREE.Vector3().crossVectors(dir, up);   // + about ax = toward dir
  const back = dir.dot(fw) < -0.3;                            // walking backwards: the shin still folds behind the knee
  const A = (0.38 + 0.22 * run) * w, K = (0.55 + 0.75 * run) * w, sn = Math.sin(G.ph), cs = Math.cos(G.ph);
  // the hips dip at each foot strike, the torso leans into the run (- about right = forward), a little twist against the legs
  if (B.Pelvis) {
    const P = B.Pelvis, Pw = vrbPos('Pelvis'); Pw.y -= (0.012 + 0.03 * run) * VRB_M * sc * w * (0.5 + 0.5 * Math.cos(2 * G.ph));
    P.parent.updateMatrixWorld(true); P.position.copy(P.parent.worldToLocal(Pw)); P.updateMatrixWorld(true);
  }
  if (B.Torso) { vrbTurn(B.Torso, right, -(0.04 + 0.18 * run) * w * Math.max(0, dir.dot(fw))); vrbTurn(B.Torso, up, 0.08 * w * sn); }
  for (const [s, sg] of [['L', 1], ['R', -1]]) {
    const a = A * sn * sg, fwdSwing = Math.max(0, cs * sg * (back ? -1 : 1));
    vrbTurn(B['Upper_Leg_' + s], ax, a + (back ? 0 : 0.12 * run * w));
    vrbTurn(B['Lower_Leg_' + s], right, -(K * fwdSwing + 0.15 * run * w));   // - about right: the shin back (knee folds)
    if (B['Foot_' + s]) vrbTurn(B['Foot_' + s], right, 0.25 * w * Math.max(0, -sn * sg));   // toe up as the leg reaches out
  }
}
function vrbPose() {
  const S = VRB.src;
  if (!VRB.grp || !S) return;
  const B = VRB.bones, yaw = -S.yaw;                         // model +Z onto the facing (-sin a, 0, cos a)
  for (const [k, q] of Object.entries(VRB.rest)) B[k].quaternion.copy(q);
  if (B.Pelvis) { if (!VRB.pelvis0) VRB.pelvis0 = B.Pelvis.position.clone(); else B.Pelvis.position.copy(VRB.pelvis0); }   // vrbCrouch moves it
  VRB.crouchDrop = 0;
  if (VRB.armPos) for (const s of Object.keys(VRB.armPos)) vrbArmLen(s, 1);
  if (VRB.upPos) for (const s of Object.keys(VRB.upPos)) VRB.bones["Upper_Arm_" + s].position.copy(VRB.upPos[s]);   // vrbArm moves the shoulder
  B.Head.scale.setScalar(S.fp ? 1e-3 : 1);                   // first person: the head folds into the neck (the view is in it)
  // the model's eye on the camera, the feet on the floor
  VRB.grp.scale.setScalar(vrbS());
  const E = new THREE.Vector3(...VRB_EYE).multiplyScalar(VRB_M * vrbS()).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  VRB.grp.position.set(S.eye.x - E.x, S.floor, S.eye.z - E.z);
  VRB.body.rotation.set(0, yaw, 0);
  VRB.grp.visible = true;
  VRB.grp.updateMatrixWorld(true);
  const qHead0 = B.Head.getWorldQuaternion(new THREE.Quaternion());   // the head at rest on the turned body (S.headQ below)
  const fw = new THREE.Vector3(-Math.sin(S.yaw), 0, Math.cos(S.yaw)), up = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(fw, up);    // the screen's right (fw x up)
  // the step cycle: legs swing about the hips, the knee bends on the back swing
  const sw = (S.walk || 0) * Math.sin(S.phase || 0);
  if (S.crouch > (S.xr ? VRB_CROUCH_MIN : 1)) vrbCrouch(S, fw, right);   // NOT THE GAME: a real crouch in a headset (xr.js xrCrouch); no step swing
  else if (S.xr) vrbGait(S, fw, right, up);
  else for (const [s, sg] of [['L', 1], ['R', -1]]) {
    vrbTurn(B['Upper_Leg_' + s], right, -0.42 * sw * sg);
    vrbTurn(B['Lower_Leg_' + s], right, -0.7 * Math.max(0, sw * sg));   // + about `right` swings forward; the shin goes back
  }
  // (not in a headset: xr.js poses the arms on the tracked hands, and Leon's aiming torso would turn the body away)
  const gun = VRB.gun, L = gun && S.gun && !S.xr ? vrbHold(gun.userData.id) : null;
  if (L) {
    // Leon's torso and head (turned to the right, leaning in), relative to the level look, then tipped by a share of the
    // pitch as his aim up / aim down poses do; aim coords (right, up, forward) -> world, model axes <- world
    const Aw = new THREE.Matrix4().makeBasis(right, up, fw), Yi = VRB.body.getWorldQuaternion(new THREE.Quaternion()).invert();
    const p = S.pitch || 0, rest = [B.Torso, B.Head].map(b => b.getWorldQuaternion(new THREE.Quaternion()));   // still at rest
    [[B.Torso, 'torso_aim', VRB_LEAN.torso], [B.Head, 'head_aim', VRB_LEAN.head]].forEach(([b, key, k], i) => {
      const m = L[key], T = new THREE.Matrix4().set(m[0][0], m[0][1], m[0][2], 0, m[1][0], m[1][1], m[1][2], 0, m[2][0], m[2][1], m[2][2], 0, 0, 0, 0, 1);
      const d = new THREE.Quaternion().setFromRotationMatrix(Aw.clone().multiply(T)).multiply(Yi);
      const tip = new THREE.Quaternion().setFromAxisAngle(right, p * (p > 0 ? k[0] : k[1]));   // + about right = back
      vrbSetWorld(b, tip.multiply(d).multiply(rest[i]));
    });
    // the eye back on the camera across the floor (the lean carries it forward; the feet stay on the floor)
    const eyeW = vrbPos('Head').add(VRB.eyeHead.clone().multiplyScalar(vrbS()).applyQuaternion(B.Head.getWorldQuaternion(_q1)));
    VRB.grp.position.x += S.eye.x - eyeW.x; VRB.grp.position.z += S.eye.z - eyeW.z;
    VRB.grp.updateMatrixWorld(true);
  } else {
    // the torso leans a third of the way into the look (forward when looking down), the head the rest
    vrbTurn(B.Torso, right, (S.pitch || 0) * 0.3);
    if (!S.fp) vrbTurn(B.Head, right, (S.pitch || 0) * 0.6);
  }
  // a lean in the headset (xr.js xrLeanAnchor: the head away from where the feet stand, game units across the floor):
  // the feet stay, the torso tips from its joint until the eye is over the head again (NOT THE GAME, user 2026-12-04)
  if (S.lean && S.lean.lengthSq() > 1 && VRB.eyeHead) {
    const T = vrbPos('Torso'), eyeW = vrbPos('Head').add(VRB.eyeHead.clone().multiplyScalar(vrbS()).applyQuaternion(B.Head.getWorldQuaternion(_q1)));
    const Lt = Math.hypot(eyeW.x - T.x, eyeW.z - T.z) * 0 + eyeW.distanceTo(T), dl = S.lean.length();
    const ax = new THREE.Vector3().crossVectors(up, S.lean).normalize();
    if (Lt > 1 && ax.lengthSq() > 0.5) vrbTurn(B.Torso, ax, Math.asin(Math.min(0.9, dl / Lt)));
  }
  // the torso toward the hands (xr.js xrTwist: radians from the body's heading, + = toward +yaw): a turn about up by -twist
  if (S.twist && B.Torso) vrbTurn(B.Torso, up, -S.twist);
  // the head on the headset (NOT THE GAME, user 2026-12-04 "my neck and head bones have no rotation, they turn my whole
  // body"): S.headQ = the headset's world turn (its -Z ahead, the model's +Z ahead: a half turn about Y between them), the
  // head bone = that turn relative to the body's yaw, on the rest head. The body still follows the look (xr.js bodyA).
  if (S.headQ) {
    const Qb = new THREE.Quaternion().setFromAxisAngle(up, yaw), C = new THREE.Quaternion().setFromAxisAngle(up, Math.PI);
    const Dw = S.headQ.clone().multiply(C).multiply(Qb.invert());
    vrbSetWorld(B.Head, Dw.multiply(qHead0));
  }
  // the gun
  if (!gun || !S.gun) return;
  // the slide cycles once per round the game fires (GVM.B.shot, the frame the game drew), from the clip's shot frame
  const ud = gun.userData, now = performance.now();
  if (ud.fire && ud.rearT && typeof GVM !== 'undefined' && GVM.on) vrbSlide(ud, now);
  else if (ud.fire) {
    // a rise only: the count restarts with each game start
    if (S.shot !== undefined && VRB.shot !== undefined && S.shot > VRB.shot) { ud.fire.reset(); ud.fire.time = ud.shotT; ud.fire.play(); }
    ud.mixer.update(Math.min(0.1, Math.max(0, (now - (VRB.tMix || now)) / 1000)));
  }
  VRB.shot = S.shot; VRB.tMix = now;
  gun.position.copy(S.gun.pos); gun.quaternion.copy(S.gun.quat); gun.visible = true; gun.updateMatrixWorld(true);
  const G = VRB_GUNS[gun.userData.id], gq = S.gun.quat;
  const gx = new THREE.Vector3(1, 0, 0).applyQuaternion(gq), gy = new THREE.Vector3(0, 1, 0).applyQuaternion(gq), gz = new THREE.Vector3(0, 0, 1).applyQuaternion(gq);
  const base = S.gun.pos.clone();
  const at = (x, y, z) => base.clone().addScaledVector(gx, x).addScaledVector(gy, y).addScaledVector(gz, z);
  if (L) {
    // Leon's arms: his wrists, elbows and hands relative to his bore, put on ours (the point of our bore line above the
    // grip anchor); the long guns' left hand relative to our fore-end. Aim coords (right, up, forward) -> the gun frame.
    const boreH = G.grip[1] - G.muzzle[1];
    const lp = v => at((v[0] - L.bore[0]) * 1000, (v[1] - L.bore[1]) * 1000 + boreH, -(v[2] - L.bore[2]) * 1000);
    const ld = v => gx.clone().multiplyScalar(v[0]).addScaledVector(gy, v[1]).addScaledVector(gz, -v[2]);
    const wristL = () => {
      if (!G.long || !G.support) return lp(L.wrist_L);
      const sp = vrbGunLocal(G, G.support[0], G.support[1], 0), d = L.wrist_L.map((v, i) => (v - L.fist_L[i]) * 1000);
      return at(sp[0] + d[0], sp[1] + d[1], sp[2] - d[2]);
    };
    // the hands' own grip on this gun when there is one (the wrists, then every hand bone), else Leon's wrists and fists
    const GR = ud.grip && ud.grip.sides, gp = v => at(v[0], v[1], v[2]);
    const wristR = () => GR ? gp(GR.R.wrist) : lp(L.wrist_R);
    // Ark's arms are a little shorter than the hold needs at some leans: the gun comes back along the barrel until the
    // right wrist is in reach (98 %), never forward. Not a gun held by a tracked hand (xr.js): the pull slid it along
    // the barrel off the hand as the wrist turned (user 2026-10-13: "the gun tends to slip away from hand")
    const reach = 0.98 * (VRB.len.R[0] + VRB.len.R[1]) * vrbArmS();
    for (let i = 0; i < (S.gun.held ? 0 : 3); i++) {
      const over = wristR().distanceTo(vrbPos('Upper_Arm_R')) - reach;
      if (over <= 0) break;
      base.addScaledVector(gz, over * 1.05);
    }
    if (!base.equals(S.gun.pos)) { gun.position.copy(base); gun.updateMatrixWorld(true); }
    VRB.pull = base.distanceTo(S.gun.pos);
    for (const s of S.left !== false ? ['R', 'L'] : ['R']) {
      const Wt = s === 'R' ? wristR() : GR ? gp(GR.L.wrist) : wristL(), Sh = lp(L['shoulder_' + s]), El = lp(L['elbow_' + s]);
      // the elbow on Leon's side of his shoulder-wrist line
      const n = lp(L['wrist_' + s]).sub(Sh).normalize(), pole = El.sub(Sh); pole.addScaledVector(n, -pole.dot(n));
      vrbArm(s, Wt, pole);
      if (GR && GR[s]) {
        // parents first (the file's order): a bone's world rotation = the gun's x its rotation in the gun frame
        for (const [nm, q] of Object.entries(GR[s].quat)) if (B[nm]) vrbSetWorld(B[nm], gq.clone().multiply(_q1.set(q[0], q[1], q[2], q[3])));
        continue;
      }
      // the hand: Leon's fist turned the same way (his hand's -y runs wrist -> knuckles, +x is the right palm's side)
      const m = L['hand_' + s + '_aim'], hx = ld([m[0][0], m[1][0], m[2][0]]), hy = ld([m[0][1], m[1][1], m[2][1]]);
      vrbSetWorld(B[VRB.hb[s]], vrbHandQ(s, hy.negate(), s === 'R' ? hx : hx.negate()));
    }
    return;
  }
  // right hand: the wrist behind and right of the grip, the hand along the barrel tipped 25 degrees down, palm to the grip
  const fwd = gz.clone().negate();
  vrbArm('R', at(28, -40, 75), up.clone().multiplyScalar(-1).addScaledVector(right, 0.7).addScaledVector(fw, -0.3));
  vrbSetWorld(B[VRB.hb.R], vrbHandQ('R', fwd.clone().applyAxisAngle(gx, -0.45), gx.clone().negate()));
  // left hand: under and around the right one (pistols), or on the fore-end (long guns); hanging when there is no grip
  if (S.left !== false) {
    const lw = G.long ? (() => { const sp = vrbGunLocal(G, G.support[0], G.support[1], 0); return at(sp[0] - 30, sp[1] - 60, sp[2] + 70); })() : at(-35, -75, 70);
    vrbArm('L', lw, up.clone().multiplyScalar(-1).addScaledVector(right, -0.7).addScaledVector(fw, -0.3));
    const ax = G.long ? fwd.clone().addScaledVector(gx, 0.2) : fwd.clone().addScaledVector(gx, 0.45).addScaledVector(gy, 0.35);
    const pm = G.long ? gy.clone().addScaledVector(gx, 0.3) : gx.clone().addScaledVector(gy, 0.6);
    vrbSetWorld(B[VRB.hb.L], vrbHandQ('L', ax, pm));
  }
}

// The slide follows the game's shot sound (user 2026-10-13: "don't change the timing of the sound, adjust the animation
// to the game sound": the slide goes back with the sound and returns right after it finishes). The sound is untouched.
// - When: the game keys the shot's sound in the same game frame that spends the round (measured, handgun: samples
//   71056 / 283056 / 265472 on three voices at one SPU clock, the frame whose msg shot rises). The frame's key-ons
//   (worker konLog, frame msg kon: SPU clock, voice, sample) give that clock; it maps to the VBlank the speakers play
//   (frame au[4] + clock / 735.7, as gvmHeardVb), and the stroke starts when gvmHeardVb reaches it. Without the sound's
//   clock (audio off, no key-on within three frames) the drawn frame starts it, as before.
// - How long: the key-on group simulated on its own with the game's SPU code (gvmspu.js on a copy of the worker's SPU
//   RAM and registers, each voice at its volume), up to where the mix has fallen VRB_SND.db below its peak; cached per
//   set of samples. Handgun: the voices end at 474 / 633 / 737 ms, the bang is loudest at 30-100 ms.
// - The stroke: back from the clip's shot frame at VRB_FIRE_SPEED, held at the rear until the sound has finished,
//   then forward at VRB_FIRE_SPEED.
const VRB_SND = {q: [], last: null, w: null, pend: null, len: new Map(), SPU: null, busy: false, dflt: 150, db: 20,
  n: {shots: 0, kon: 0, none: 0, wpn: {}}};   // telemetry (xr.js shots, user 2026-10-15 "shot sounds missing"): per weapon [shots, with a key-on]
function vrbSndFrame(m) {
  const S = VRB_SND;
  if (GVM.worker && GVM.worker !== S.w) { S.w = GVM.worker; S.w.postMessage({type: 'konlog', on: true}); S.last = null; S.q = []; S.pend = null; }
  const shot = m.shot | 0;
  if (S.last !== null && shot > S.last) {
    S.pend = {fvb: m.vb, frames: 0, w: GVM.B && GVM.B.wpn};
    S.n.shots++; const w = S.n.wpn[S.pend.w] || (S.n.wpn[S.pend.w] = [0, 0]); w[0]++;
  }
  S.last = shot;
  const P = S.pend; if (!P) return;
  const k = m.kon || [];
  if (k.length && m.au) {
    // the key-ons that sound together (one SPU clock); the biggest group, the latest of equals, is the shot's
    const g = new Map();
    for (let i = 0; i + 2 < k.length; i += 3) { const a = g.get(k[i]) || []; a.push(k[i + 1], k[i + 2]); g.set(k[i], a); }
    let best = null; for (const [pos, a] of g) if (!best || a.length >= best[1].length) best = [pos, a];
    const s = {vb: m.au[4] + best[0] / (44100 / 59.94), fvb: P.fvb, voices: best[1], key: best[1].filter((x, i) => i & 1).join(','), len: null};
    S.q.push(s); S.n.kon++; const w = S.n.wpn[P.w]; if (w) w[1]++; S.pend = null; vrbSndLen(s);
  } else if (++P.frames >= 3) { S.q.push({vb: null, fvb: P.fvb, len: S.dflt}); S.n.none++; S.pend = null; }
  if (S.q.length > 4) S.q.shift();
}
{ const p0 = window.gvmClockPush; window.gvmClockPush = function (m) { p0(m); try { vrbSndFrame(m); } catch (e) { console.warn('vrbody: shot sound', e); } }; }
// ms from the key-on until the group's mix has fallen VRB_SND.db dB below its peak
function vrbSndMeasure(SPU, st, voices) {
  const s = new SPU(() => {}); s.ram.set(st.ram); s.regs.set(st.regs);
  let mask = 0; const vs = [];
  for (let i = 0; i < voices.length; i += 2) {
    const v = voices[i], r = s.regs[v * 8];
    s.regs[v * 8 + 3] = voices[i + 1] >> 3; mask |= 1 << v;
    vs.push([v, r & 0x8000 ? 0x4000 : Math.abs((r << 17) >> 16)]);          // a sweeping volume: taken as full
  }
  s.keyOn(mask);
  const W = 441, rms = []; let acc = 0, n = 0;
  for (let k = 0; k < 44100 * 2; k++) {
    let x = 0, live = 0;
    for (const [v, gn] of vs) { x += s.nextSample(v, 0) * gn / 0x4000; live |= s.v[v].active; }
    acc += x * x; if (++n === W) { rms.push(Math.sqrt(acc / W)); acc = n = 0; }
    if (!live) break;
  }
  if (!rms.length) return VRB_SND.dflt;
  const pk = Math.max(...rms), ip = rms.indexOf(pk), thr = pk * Math.pow(10, -VRB_SND.db / 20);
  let last = ip; rms.forEach((r, i) => { if (i > ip && r > thr) last = i; });
  return Math.round((last + 1) * W / 44.1);
}
async function vrbSndLen(s) {
  const S = VRB_SND;
  if (S.len.has(s.key)) { s.len = S.len.get(s.key); return; }
  if (S.busy) return;                                                         // the next shot with these samples
  S.busy = true;
  try {
    if (!S.SPU) S.SPU = new Function(await (await fetch('gvmspu.js')).text() + '\n;return SPU;')();
    const w = GVM.worker, st = await new Promise((ok, bad) => {
      const h = e => { if (e.data && e.data.type === 'spustate') { w.removeEventListener('message', h); ok(e.data); } };
      w.addEventListener('message', h); w.postMessage({type: 'spustate'});
      setTimeout(() => { w.removeEventListener('message', h); bad(new Error('no SPU state')); }, 3000);
    });
    const ms = vrbSndMeasure(S.SPU, st, s.voices);
    S.len.set(s.key, ms);
    for (const q of [s, ...S.q]) if (q.key === s.key && q.len === null) q.len = ms;   // a stroke under way reads it live
  } catch (e) { console.warn('vrbody: shot sound length', e); }
  S.busy = false;
}
// the slide's stroke for the shot being heard (vrbPose, every rendered frame)
function vrbSlide(ud, now) {
  const Q = VRB_SND.q, A = ud.fire, sp = VRB_FIRE_SPEED;
  const hv = typeof gvmHeardVb === 'function' ? gvmHeardVb(now) : null;
  while (Q.length && (Q[0].vb !== null && hv !== null ? hv >= Q[0].vb : GVM.B && GVM.B.vb >= Q[0].fvb)) {
    ud.slide = {t0: now, s: Q.shift()};
    A.reset(); A.play();
    if (window.xrTracer) xrTracer(now);                     // the headset's tracer leaves with the heard shot (xr.js)
  }
  const sl = ud.slide;
  if (!sl) return;
  const [r0, r1] = ud.rearT; let e = now - sl.t0;
  let t;
  if (typeof XR !== 'undefined' && XR.on && XR.cfg.slideReal !== false) {
    // in the headset a real pistol's cycle (NOT THE GAME; user 2026-11-25: "the slide goes back and forth pretty slow with a
    // little bit of delay before coming back ... the real gun is much snappier"): back in VRB_SLIDE_MS[0], no wait at the
    // rear, home in VRB_SLIDE_MS[1] (a Glock 18 cycles at ~1100-1200 rounds a minute, ~50 ms a round; the slide's trip
    // back is the faster half). The old hold kept it at the rear until the shot's sound had died (474-737 ms).
    const [mb, mf] = VRB_SLIDE_MS;
    if (!sl.rear && e >= mb) { sl.rear = true; sl.t0 = now - mb; e = mb; }   // this frame: fully back
    t = e < mb ? ud.shotT + (r0 - ud.shotT) * e / mb : e < mb + mf ? r1 + (ud.endT - r1) * (e - mb) / mf : ud.endT;
  } else {
    const back = (r0 - ud.shotT) / sp * 1000, hold = Math.max(back, sl.s.len !== null ? sl.s.len : VRB_SND.dflt);
    t = e < back ? ud.shotT + e / 1000 * sp : e < hold ? r0 : r1 + (e - hold) / 1000 * sp;
  }
  if (t >= ud.endT) { ud.slide = null; A.stop(); ud.mixer.update(0); return; }
  if (!A.isScheduled()) A.play();
  A.paused = true; A.time = t; ud.mixer.update(0);
}

// show / hide with the checkbox and game mode; swap the gun when the weapon changes
function vrbTick() {
  const want = vrbOn() && VRB.src;
  if (!want) { if (VRB.grp) VRB.grp.visible = false; if (VRB.gun) VRB.gun.visible = false; return; }
  if (!VRB.grp) { vrbLoad(); return; }
  const id = VRB.src.wpn >= 0 && VRB.src.wpn <= 8 ? VRB.src.wpn : 0;
  if (id !== VRB.gunId) {
    VRB.gunId = id;
    vrbGun(id).then(o => { if (VRB.gunId !== id) return; if (VRB.gun) scene.remove(VRB.gun); VRB.gun = o; scene.add(o); });
  }
  vrbPose();
}
