// Mini check viewer. PSX space is x right, y down, z forward: right-handed like three.js, so the root
// group is a 180-degree turn about X (scale 1,-1,-1, determinant +1). Scaling only Y (1,-1,1) mirrored
// every model left-right.
const $ = id => document.getElementById(id);
const b64 = (s, T) => { const bin = atob(s); const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new T(u.buffer); };

const renderer = new THREE.WebGLRenderer({antialias: true, preserveDrawingBuffer: true, logarithmicDepthBuffer: true, stencil: true});
renderer.setPixelRatio(window.devicePixelRatio);
// r128's clear() leaves the stencil write mask as the last stencil material set it - the boards' 0 (otlBoard) - so the
// next frame's stencil clear wrote nothing and every value stayed. Harmless while values were 0/1; once actors wrote 2
// (otlActors) the room-OT faces refused the stale 2s and old actor silhouettes stayed on the walls (user, 2026-10-04:
// "it shows residual images"). Full mask before every clear (autoClear, the background, fps.js targets).
{ const clr = renderer.clear.bind(renderer);
  renderer.clear = (c, d, s) => { if (s === undefined || s) renderer.state.buffers.stencil.setMask(0xFFFFFFFF); return clr(c, d, s); }; }
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b1d22);
// no distance culling: far is effectively unbounded, near follows the orbit distance (see the render loop)
const camera = new THREE.PerspectiveCamera(40, 1, 1, 1e9);
let viewCentre = null;
const controls = new THREE.OrbitControls(camera, renderer.domElement);
{ const amb = new THREE.AmbientLight(0xffffff, 0.35); amb.layers.enableAll(); scene.add(amb); }
const sun = new THREE.DirectionalLight(0xffffff, 0.8); sun.position.set(0.4, 1, 1); sun.layers.enableAll(); scene.add(sun);
const grid = new THREE.GridHelper(4000, 20, 0x444444, 0x333333); scene.add(grid);
const root = new THREE.Group(); root.scale.set(1, -1, -1); scene.add(root);

// A pane that opens hidden reports a 0 x 0 window: 0 / 0 made the aspect NaN, the next framing (setView / fitView) put
// the camera at NaN, and fitView keeps the direction it finds, so the view stayed black (pane 2026-10-05, A/06A then
// 1/00E right after opening; reproduced by forcing innerWidth = innerHeight = 0). Keep the last real size instead.
// window.viewRect(): an editor's viewport ({x, y, w, h} in page pixels; the cutscene editor, cutedit.js) instead of the
// whole window; null = the window.
function resize() {
  if (!(innerWidth > 0 && innerHeight > 0)) return;
  let r = window.viewRect && window.viewRect(), px = window.devicePixelRatio || 1;
  // NOT THE GAME (option viewRes, user 2026-10-22): a fixed render resolution. The picture keeps that size's shape,
  // fitted into the window with black bars where the shapes differ, and is drawn at exactly that many pixels (the HUD
  // canvases follow the picture's rectangle). Empty = the window at the screen's own pixel density.
  const res = !r && viewResWH();
  if (!r) r = {x: 0, y: 0, w: innerWidth, h: innerHeight};
  if (res) { const k = Math.min(innerWidth / res[0], innerHeight / res[1]), w = res[0] * k, h = res[1] * k;
    r = {x: (innerWidth - w) / 2, y: (innerHeight - h) / 2, w, h}; px = res[0] / w; }
  if (!(r.w > 0 && r.h > 0)) return;
  // NOT THE GAME (FSR 1, fsr.js, user 2026-11-24): the frame is drawn at the render scale of that size and upscaled
  if (window.FSR && FSR.place) { const fo = FSR.on(); FSR.place(r, Math.round(r.w * px), Math.round(r.h * px)); if (fo && FSR.cv) px *= FSR.scale(); }
  // NOT THE GAME (supersampling, aa.js, user 2026-12-01): drawn at aaScale() x the pixels per side, shown scaled down
  if (window.aaScale && !(window.FSR && FSR.on && FSR.on())) px *= aaScale();
  if (renderer.getPixelRatio() !== px) renderer.setPixelRatio(px);
  renderer.setSize(r.w, r.h); camera.aspect = r.w / r.h; camera.updateProjectionMatrix();
  const st = renderer.domElement.style; st.position = 'absolute'; st.left = r.x + 'px'; st.top = r.y + 'px';
}
function viewResWH() { const s = document.getElementById('viewRes'), m = s && /^(\d+)x(\d+)$/.exec(s.value); return m ? [+m[1], +m[2]] : null; }
addEventListener('resize', resize); resize();
addEventListener('DOMContentLoaded', () => { const s = document.getElementById('viewRes'); if (!s) return;
  try { const v = localStorage.getItem('viewRes'); if (v && [...s.options].some(o => o.value === v)) s.value = v; } catch (e) {}
  s.onchange = () => { try { localStorage.setItem('viewRes', s.value); } catch (e) {} resize(); };
  resize();
  const f = document.getElementById('fpsFov'); if (!f) return;
  try { const v = localStorage.getItem('fpsFov'); if (v && [...f.options].some(o => o.value === v)) f.value = v; } catch (e) {}
  f.onchange = () => { try { localStorage.setItem('fpsFov', f.value); } catch (e) {} }; });

const PARTCOL = [0xe6194b,0x3cb44b,0xffe119,0x4363d8,0xf58231,0x911eb4,0x46f0f0,0xf032e6,0xbcf60c,0xfabebe,0x008080,0xe6beff,0x9a6324,0xfffac8,0x800000,0xaaffc3,0x808000,0xffd8b1,0x000075,0x808080];

// ---------------------------------------------------------------- generic skinned-by-object mesh
// part = {verts:[[x,y,z]], norms:[[x,y,z]], corners:[[v,n,obj,u,v,r,g,b]]}
function makeMesh(part, texture, texW, texH) {
  const n = part.corners.length;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  const uv = new Float32Array(n * 2), col = new Float32Array(n * 3), pcol = new Float32Array(n * 3);
  part.corners.forEach((c, i) => {
    uv[i*2] = (c[3] + 0.5) / texW; uv[i*2+1] = 1 - (c[4] + 0.5) / texH;
    const tex = c[3] >= 0;
    col[i*3] = tex ? 1 : c[5] / 128; col[i*3+1] = tex ? 1 : c[6] / 128; col[i*3+2] = tex ? 1 : c[7] / 128;
    const pc = new THREE.Color(PARTCOL[(c.length > 8 ? c[8] : c[2]) % PARTCOL.length]);  pcol[i*3] = pc.r; pcol[i*3+1] = pc.g; pcol[i*3+2] = pc.b;
  });
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  // keep a separate copy: `col` is the live attribute buffer, which the parts toggle overwrites
  g.userData = {col: col.slice(), pcol, texmask: part.corners.map(c => c[3] >= 0)};
  const mat = new THREE.MeshLambertMaterial({map: texture, vertexColors: true, side: THREE.FrontSide, alphaTest: 0.5});
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.userData.part = part;
  return mesh;
}

// transform corners: M[obj] = 12 floats [r00..r22, tx,ty,tz]; verts may be overridden per frame
function pose(mesh, mats, vertsOverride, objMatIndex) {
  const part = mesh.userData.part, g = mesh.geometry;
  const P = g.attributes.position.array, N = g.attributes.normal.array;
  const V = vertsOverride;
  part.corners.forEach((c, i) => {
    const mi = objMatIndex ? objMatIndex(c[2]) : c[2];
    const m = mats[mi];
    let x, y, z;
    if (V) { x = V[c[0]*3]; y = V[c[0]*3+1]; z = V[c[0]*3+2]; } else { [x, y, z] = part.verts[c[0]]; }
    P[i*3]   = m[0]*x + m[1]*y + m[2]*z + m[9];
    P[i*3+1] = m[3]*x + m[4]*y + m[5]*z + m[10];
    P[i*3+2] = m[6]*x + m[7]*y + m[8]*z + m[11];
    const nn = part.norms[c[1]];
    const nm = c.length > 9 ? mats[c[9]] : m;  // shared normals may come from another block's coord
    let a = nm[0]*nn[0] + nm[1]*nn[1] + nm[2]*nn[2], b = nm[3]*nn[0] + nm[4]*nn[1] + nm[5]*nn[2], d = nm[6]*nn[0] + nm[7]*nn[1] + nm[8]*nn[2];
    const l = Math.hypot(a, b, d) || 1; N[i*3] = a/l; N[i*3+1] = b/l; N[i*3+2] = d/l;
  });
  g.attributes.position.needsUpdate = true; g.attributes.normal.needsUpdate = true;
  g.computeBoundingSphere(); g.computeBoundingBox();
}

function textureFrom(t) {
  const d = new Uint8Array(atob(t.rgba).split('').map(ch => ch.charCodeAt(0)));
  const tx = new THREE.DataTexture(d, t.w, t.h, THREE.RGBAFormat);
  tx.magFilter = THREE.NearestFilter; tx.minFilter = THREE.NearestFilter; tx.flipY = true; tx.needsUpdate = true;
  return tx;
}

// ---------------------------------------------------------------- models
const MODELS = {};
if (window.TYRANT) for (const k of Object.keys(TYRANT)) MODELS['Tyrant body ' + k] = {kind: 'tyrant', d: TYRANT[k]};
if (window.HYPNOS) for (const k of Object.keys(HYPNOS)) MODELS['Hypnos ' + k] = {kind: 'hypnos', d: HYPNOS[k]};

let cur = null, meshes = [], normalLines = null, frame = 0, playing = true, clipData = null;
// the Model list is filled per tab by catFillList (names.js / catalog_view.js)

function clearScene() { meshes.forEach(m => root.remove(m)); meshes = []; if (normalLines) { root.remove(normalLines); normalLines = null; } }

// A room's state lives in the modules that wrap loadCat (events.js: evGroup with the room's actors, door/zone/talk/arrival
// markers, stage props, the events list; fx.js: moths, fires, drips, steam; states.js; sound.js: the room's music). A
// catalog pick runs those wrappers and so replaces it; a built-in model (Tyrant, Hypnos) used to go straight to its own
// meshes, and the last room's zombies and markers stood on the grid around the Tyrant (2026-11-02). Each module pushes
// its "no room" step here; loadModel runs them for every non-catalog model. A room picked again rebuilds everything.
const modelLeaveRoom = [];

function loadModel(name) {
  clearScene();
  cur = null;
  if (name.startsWith('cat:')) { loadCat(name.slice(4)); return; }
  if (typeof catLoadGen !== 'undefined') catLoadGen++;   // a catalog load still fetching drops out (catalog_view.js loadCat)
  for (const f of modelLeaveRoom) try { f(); } catch (e) { console.warn('modelLeaveRoom', e); }
  cur = MODELS[name];
  if (typeof envApply === 'function') envApply();   // a model view takes the environment colour back (env.js)
  const d = cur.d, tex = textureFrom(d.tex);
  if (cur.kind === 'tyrant') {
    meshes = [makeMesh(d.body, tex, d.tex.w, d.tex.h), makeMesh(d.legs, tex, d.tex.w, d.tex.h)];
    meshes[0].userData.tyBody = true; meshes[1].userData.tyKey = name.slice('Tyrant body '.length);   // tyrantmod.js
    meshes.forEach(m => root.add(m));
    $('clip').innerHTML = '';
    d.clips.forEach((c, i) => $('clip').add(new Option(`clip ${c.clip}${c.speed == 32 ? ' (speed 0x20)' : ''}  [${c.frames}f]`, i)));
    $('clip').value = d.clips.findIndex(c => c.clip === 1);
  } else {
    meshes = [makeMesh(d.mesh, tex, d.tex.w, d.tex.h)];
    meshes.forEach(m => root.add(m));
    $('clip').innerHTML = '';
    (d.anims || []).forEach((c, i) => $('clip').add(new Option(c.name + ` [${c.frames}f]`, i)));
  }
  selectClip();
  applyToggles();
  setView('front');
}

function selectClip() {
  if (!cur) return;
  if (cur.kind === 'cat') { catSelectClip(); return; }
  const d = cur.d;
  const ci = +$('clip').value || 0;
  if (cur.kind === 'tyrant') {
    const c = d.clips[ci];
    clipData = {n: c.frames, W: b64(c.W, Float32Array), LW: b64(c.LW, Float32Array), LV: b64(c.LV, Int16Array), c};
  } else {
    const a = (d.anims || [])[ci];
    clipData = a ? {n: a.frames, W: b64(a.W, Float32Array), a} : {n: 1, W: null};
  }
  frame = 0; $('frame').max = clipData.n - 1; showFrame();
}

function showFrame() {
  if (!cur) return;
  if (cur.kind === 'cat') { catShowFrame(); return; }
  const d = cur.d, f = frame;
  if (cur.kind === 'tyrant') {
    const W = clipData.W, mats = [];
    for (let i = 0; i < 8; i++) mats.push(W.subarray((f*8 + i) * 12, (f*8 + i + 1) * 12));
    pose(meshes[0], mats, null, b => b - 1);           // block b uses coord b-1
    const LW = clipData.LW.subarray(f * 12, (f + 1) * 12);
    const nv = d.nlverts, LV = clipData.LV.subarray(f * nv * 3, (f + 1) * nv * 3);
    pose(meshes[1], [LW], LV, () => 0);
    const c = clipData.c;
    $('hud').textContent = `frame ${f}/${clipData.n - 1}${loopLabel()}\nkey counter ${c.counter[f]}\nleg keys ${c.keys[f].map(k => k|0).join(' ')}`;
  } else {
    const mats = [];
    const nobj = d.nobj;
    if (clipData.W) for (let i = 0; i < nobj; i++) mats.push(clipData.W.subarray((f*nobj + i) * 12, (f*nobj + i + 1) * 12));
    else for (let i = 0; i < nobj; i++) mats.push(d.rest[i]);
    smoothFrame(mats, f);
    loopBlendMats(mats);
    pose(meshes[0], mats, null, null);
    $('hud').textContent = `frame ${f}/${clipData.n - 1}\nobjects ${nobj}\ntris ${d.mesh.corners.length / 3}`;
  }
  $('fn').textContent = f; $('frame').value = f;
  if ($('nrm').checked) buildNormals();
}

function buildNormals() {
  if (normalLines) root.remove(normalLines);
  const pts = [];
  for (const m of meshes) {
    const P = m.geometry.attributes.position.array, N = m.geometry.attributes.normal.array;
    for (let i = 0; i < P.length; i += 3) pts.push(P[i], P[i+1], P[i+2], P[i] + N[i]*40, P[i+1] + N[i+1]*40, P[i+2] + N[i+2]*40);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3));
  normalLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({color: 0x00ff88}));
  root.add(normalLines);
}

function applyToggles() {
  if (cur && cur.kind === 'cat') { catApplyToggles(); return; }
  for (const m of meshes) {
    const g = m.geometry, mat = m.material;
    const parts = $('parts').checked;
    g.attributes.color.array.set(parts ? g.userData.pcol : g.userData.col); g.attributes.color.needsUpdate = true;
    mat.map = ($('tex').checked && !parts) ? cur && textureFrom(cur.d.tex) : null;
    mat.side = $('cull').checked ? THREE.FrontSide : THREE.DoubleSide;
    mat.wireframe = $('wire').checked;
    mat.needsUpdate = true;
    wireOverlay(m, $('wireov') && $('wireov').checked && !$('wire').checked);
  }
  const lit = $('lit').checked;
  meshes.forEach(m => { if (!lit && !(m.material instanceof THREE.MeshBasicMaterial)) { const o = m.material; m.material = new THREE.MeshBasicMaterial({map: o.map, vertexColors: true, side: o.side, wireframe: o.wireframe, alphaTest: 0.5}); }
                        else if (lit && m.material instanceof THREE.MeshBasicMaterial) { const o = m.material; m.material = new THREE.MeshLambertMaterial({map: o.map, vertexColors: true, side: o.side, wireframe: o.wireframe, alphaTest: 0.5}); } });
  if (!$('nrm').checked && normalLines) { root.remove(normalLines); normalLines = null; }
  if ($('nrm').checked) buildNormals();
}

function modelBox() {
  root.updateMatrixWorld(true); const box = new THREE.Box3();
  meshes.forEach(m => { m.geometry.computeBoundingBox(); box.expandByObject(m); });
  // a cut room has no faces: frame its collision fences (events.js evCutDraw)
  if (box.isEmpty() && typeof evCutG !== 'undefined' && evCutG) box.expandByObject(evCutG);
  return box;
}
// The distance that puts the model's bounding sphere just inside the frustum. The old rule was
// the box DIAGONAL times 1.3, which is a corner-to-corner length used as a radius: every model
// opened about twice as far away as it needed to be, and a wide room was framed for its depth
// rather than for the screen it had to fit. Fit both axes and leave a 6% margin.
function fitDistance(box, dir) {
  const c = box.getCenter(new THREE.Vector3());
  const f = dir.clone().normalize();                          // centre -> camera
  const right = new THREE.Vector3(0, 1, 0).cross(f);
  if (right.lengthSq() < 1e-6) right.set(1, 0, 0);            // looking straight down
  right.normalize();
  const up = new THREE.Vector3().crossVectors(f, right).normalize();
  const ty = Math.tan(camera.fov * Math.PI / 360);
  // the free width: the panel sits over the left third, and fitting to the whole viewport puts
  // half the model behind it
  const tx = ty * camera.aspect * freeFraction();
  let need = 0;
  const p = new THREE.Vector3();
  for (let i = 0; i < 8; i++) {
    p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c);
    const depth = p.dot(f);
    need = Math.max(need, Math.abs(p.dot(right)) / tx + depth, Math.abs(p.dot(up)) / ty + depth);
  }
  return Math.max(need * 1.04, 1);
}

// how much of the viewport width is not under the left panel
function freeFraction() {
  const ui = $('ui');
  if (!ui) return 1;
  const w = ui.getBoundingClientRect().right + 8;
  return Math.max(0.45, (innerWidth - w) / innerWidth);
}

// put the model in the middle of that free width rather than the middle of the window
function panelShift(dist) {
  const ui = $('ui');
  if (!ui || !(innerWidth > 0)) return new THREE.Vector3();
  const w = ui.getBoundingClientRect().right + 8;
  const px = w / 2;                                           // pixels to move the centre right by
  const halfW = Math.tan(camera.fov * Math.PI / 360) * camera.aspect * dist;
  const dirc = new THREE.Vector3().subVectors(camera.position, controls.target).normalize();
  const right = new THREE.Vector3(0, 1, 0).cross(dirc);
  if (right.lengthSq() < 1e-6) return new THREE.Vector3();
  return right.normalize().multiplyScalar(-px / (innerWidth / 2) * halfW);
}

let lastView = 'front';
// An empty box (no meshes yet: a #id= load races the default model's load) framed to NaN and left the view black
// until a reload; wait for the meshes instead (60 frames, then give up and keep the camera). From the fork (re-demo).
function setView(v, tries = 0) {
  lastView = v || lastView;
  const box = modelBox();
  if (box.isEmpty()) { if (tries < 60) requestAnimationFrame(() => setView(v, tries + 1)); return; }
  const c = box.getCenter(new THREE.Vector3());
  // model faces +X in PSX space after the 0x400 yaw; "front" looks at it from +X
  const dirs = {side: [1, 0.15, 0], back: [0, 0.15, -1], front: [0, 0.15, 1], top: [0.01, 1, 0]};
  const d = dirs[lastView] || dirs.front;
  const dir = new THREE.Vector3(d[0], d[1], d[2]);
  const dist = fitDistance(box, dir);
  grid.scale.setScalar(Math.max(1, box.getSize(new THREE.Vector3()).length() / 4000));
  viewCentre = c.clone();
  camera.position.copy(c).add(dir.normalize().multiplyScalar(dist));
  controls.target.copy(c); controls.update();
  const sh = panelShift(dist);
  camera.position.add(sh); controls.target.add(sh); controls.update();
}

// Frame the model without changing where you are looking from: keep the current direction and
// only move along it, so re-framing after an orbit does not throw the view away.
function fitView() {
  const box = modelBox();
  if (box.isEmpty()) return;
  const c = box.getCenter(new THREE.Vector3());
  const dir = new THREE.Vector3().subVectors(camera.position, controls.target);
  if (!(dir.lengthSq() >= 1e-6)) dir.set(0, 0.15, 1);   // also a NaN camera: re-frame from the front, not from NaN
  const dist = fitDistance(box, dir);
  dir.normalize().multiplyScalar(dist);
  viewCentre = c.clone();
  camera.position.copy(c).add(dir);
  controls.target.copy(c); controls.update();
  const sh = panelShift(dist);
  camera.position.add(sh); controls.target.add(sh); controls.update();
}

// A neutral wireframe drawn ON TOP of the textured model: a twin mesh in wireframe mode, one flat
// colour, no texture and no lighting, so the material underneath keeps both. It SHARES the
// position attribute - the same trick the submesh wash uses - because that is the buffer the
// animation writes into. A THREE.WireframeGeometry would have been a snapshot: right in the rest
// pose and frozen in place the moment a clip played.
function wireOverlay(m, on) {
  const u = m.userData;
  if (!on) { if (u.wov) u.wov.visible = false; return; }
  if (!u.wov) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', m.geometry.attributes.position);
    if (m.geometry.index) g.setIndex(m.geometry.index);
    // 3ds Max "edged faces": the lines sit exactly on the surface, so at grazing angles they z-fought with
    // it and vanished. The vertex is pulled toward the eye along its own view ray (mvPosition *= 1 - k):
    // the line lands on the same pixels but k x distance nearer, a bias that scales with depth (works with
    // the logarithmic depth buffer too, which reads gl_Position.w). Hidden edges stay hidden.
    // The room's faces are themselves pulled toward the eye by the OT bias (catalog_view.js: otb x OT_BIAS_UNITS world
    // units, a constant), which up close beat the 0.3% pull and hid the lines: fading out on a close-up (user
    // 2026-11-12). The twin applies the same OT pull first (shared otb attribute, uniform follows the otbias toggle).
    const otb = m.geometry.attributes.otb;
    if (otb) g.setAttribute('otb', otb);
    const uOt = {value: 0};
    // Edges drawn as triangles, not GL lines (user 2026-11-14, 3/1D7: the backs of the stairs' steps showed as a
    // zig-zag "through" the wall). GL lines are never face-culled, so with culling on the overlay still drew every
    // back-facing triangle the textured mesh hides. Unindexed meshes (all room and actor buckets) get a barycentric
    // attribute; the twin is a normal triangle mesh with the model's own side, and its fragment keeps only the
    // ~1 px band along each triangle edge (fwidth), so it shows exactly the faces the model shows. Indexed meshes keep
    // the old line wireframe.
    const tri = !m.geometry.index;
    if (tri) {
      const n = m.geometry.attributes.position.count, b = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) b[i * 3 + (i % 3)] = 1;
      g.setAttribute('wbary', new THREE.BufferAttribute(b, 3));
    }
    const wm = new THREE.MeshBasicMaterial({color: 0xb4c0ce, wireframe: !tri, transparent: true, opacity: 0.85,
                                            depthWrite: false});
    wm.onBeforeCompile = sh => { sh.uniforms.uOtBias = uOt;
      sh.vertexShader = (otb ? 'attribute float otb;\nuniform float uOtBias;\n' : '') + (tri ? 'attribute vec3 wbary;\nvarying vec3 vWb;\n' : '') +
      sh.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\n' + (otb ? '  mvPosition.xyz -= normalize(mvPosition.xyz) * (otb * uOtBias);\n' : '') +
      '  mvPosition.xyz *= 0.997;\n  gl_Position = projectionMatrix * mvPosition;' + (tri ? '\n  vWb = wbary;' : ''));
      if (tri) sh.fragmentShader = 'varying vec3 vWb;\n' + sh.fragmentShader.replace('#include <dithering_fragment>',
        '#include <dithering_fragment>\n  { vec3 a = smoothstep(vec3(0.0), fwidth(vWb) * 1.2, vWb); float e = 1.0 - min(min(a.x, a.y), a.z);\n' +
        '    if (e < 0.02) discard; gl_FragColor.a *= e; }'); };
    wm.customProgramCacheKey = () => 'wov' + (otb ? 'Otb' : '') + (tri ? 'Tri' : '');
    u.wov = new THREE.Mesh(g, wm);
    // the model's own culling (the ribbon's backface toggle sets its side)
    u.wov.onBeforeRender = () => { uOt.value = (typeof OT_BIAS_UNITS !== 'undefined' && (!$('otbias') || $('otbias').checked)) ? OT_BIAS_UNITS : 0;
      if (tri && !Array.isArray(m.material) && wm.side !== m.material.side) { wm.side = m.material.side; wm.needsUpdate = true; } };
    u.wov.frustumCulled = false; u.wov.renderOrder = 3;
    m.add(u.wov);
  }
  u.wov.visible = true;
}

$('glb1').onclick = () => cur.kind === 'cat' ? catExportGLB() : exportGLB(cur, +$('clip').value || 0, false);
$('fbx1').onclick = () => catExportFBX('', {target: 'blender'}); $('fbx1max').onclick = () => catExportFBX('', {target: 'max'});
// export character: characters / enemies / objects with the whole skeleton and every clip (cat_fbx.js opt.actor)
$('actFbx').onclick = () => catExportFBX('', {target: 'blender', actor: true}); $('actFbxMax').onclick = () => catExportFBX('', {target: 'max', actor: true});
// export room: the room's own meshes (catalog buckets) only; actors, shadows and event markers are other scene groups
const roomOnly = f => () => (cur && cur.kind === 'cat' && /^ROOM_/.test(cur.d.id)) ? f('_room') : alert('Load a room first (Rooms tab), or a stage in game mode');
$('roomGlb').onclick = roomOnly(s => catExportGLB(s)); if ($('sceneGlb')) $('sceneGlb').onclick = () => sceneExportGLB({unit: 1}); $('roomFbx').onclick = roomOnly(s => catExportFBX(s, {target: 'blender'})); $('roomFbxMax').onclick = roomOnly(s => catExportFBX(s, {target: 'max'}));
$('glbAll').onclick = () => { if (cur.kind === 'cat') { catExportGLB(); return; } if (cur.kind === 'tyrant') { alert('Tyrant legs are MIMe morph targets (one per frame); export one clip at a time.'); return; } exportGLB(cur, 0, true); };
$('model').onchange = () => { nameBoxSync(); loadModel($('model').value); catTreeSync(); };
$('clip').onchange = selectClip;
$('play').onclick = () => { playing = !playing; $('play').textContent = playing ? 'pause' : 'play'; };
$('step').onclick = () => { playing = false; $('play').textContent = 'play'; frame = (frame + 1) % clipData.n; showFrame(); };
$('frame').oninput = () => { frame = +$('frame').value; showFrame(); };
['tex', 'lit', 'cull', 'otbias', 'nrm', 'wire', 'parts', 'wireov'].forEach(id => $(id) && ($(id).onchange = applyToggles));
document.querySelectorAll('[data-v]').forEach(b => b.onclick = () => setView(b.dataset.v));

// The ribbon buttons are a face for the checkboxes, not a second source of truth: every render
// path still reads the checkbox, so the URL parameters and the panel keep working unchanged.
const RIBBON = {rbTex: 'tex', rbLit: 'lit', rbCull: 'cull', rbOt: 'otbias', rbNrm: 'nrm',
                rbWire: 'wire', rbWireOv: 'wireov', rbParts: 'parts'};
function ribbonSync() {
  for (const [bid, cid] of Object.entries(RIBBON)) {
    const b = $(bid), c = $(cid);
    if (b && c) b.classList.toggle('on', c.checked);
  }
  // culling and double-sided are the two ends of one material setting, so one button carries
  // both: lit means the game's winding, unlit means both faces drawn
  if ($('rbClean')) $('rbClean').classList.toggle('on', !evAnnoState());
  for (const [bid, cid] of Object.entries({rbEv: 'evShow', rbFx: 'fxShow', rbAi: 'aiShow', rbEnv: 'envLight', rbGrid: 'gridShow', rbLure: 'lureShow'})) {
    const b = $(bid), c = $(cid);
    if (b && c) b.classList.toggle('on', c.checked);
  }
}
for (const [bid, cid] of Object.entries(RIBBON)) {
  const b = $(bid);
  if (b) b.onclick = () => { const c = $(cid); c.checked = !c.checked; applyToggles(); ribbonSync(); };
}
function evAnnoState() { try { return evAnnoOn; } catch (e) { return true; } }
if ($('rbClean')) $('rbClean').onclick = () => { evAnnoShow(!evAnnoState()); ribbonSync(); };
if ($('rbFit')) $('rbFit').onclick = fitView;

// The overlay toggles belong to events.js / fx.js / ai.js: they listen on their own checkbox, so
// the ribbon clicks it rather than reaching into their state.
const RIBBON_OVERLAY = {rbEv: 'evShow', rbFx: 'fxShow', rbAi: 'aiShow', rbEnv: 'envLight', rbLure: 'lureShow'};
for (const [bid, cid] of Object.entries(RIBBON_OVERLAY)) {
  const b = $(bid);
  if (b) b.onclick = () => { const c = $(cid); c.checked = !c.checked; c.dispatchEvent(new Event('change')); ribbonSync(); };
}
if ($('rbUv')) $('rbUv').onclick = () => $('uvBtn').click();
// the floor grid: viewer furniture, remembered per browser (game mode hides it regardless)
try { if (localStorage.getItem('gridShow') === '0') $('gridShow').checked = false; } catch (e) {}
grid.visible = $('gridShow').checked;
if ($('rbGrid')) $('rbGrid').onclick = () => {
  const c = $('gridShow'); c.checked = !c.checked; grid.visible = c.checked;
  try { localStorage.setItem('gridShow', c.checked ? '1' : '0'); } catch (e) {}
  ribbonSync();
};
ribbonSync();

// URL hash for scripted screenshots: #model=<i>&clip=<i>&frame=<n>&view=side&parts=1
function fromHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (p.has('id')) {                       // switch to the tab that holds it, so the list can select it
    const r = catIndex.find(x => x.id === p.get('id'));
    if (r) catSetTab(catOf(r));
  }
  const keys = [...$('model').options].map(o => o.value);
  const mk = p.has('id') ? 'cat:' + p.get('id') : keys[+(p.get('model') || 0)];
  if (!mk) return;
  $('model').value = mk;
  nameBoxSync();
  if (mk.startsWith('cat:')) catPending = p;
  loadModel(mk);
  if (mk.startsWith('cat:')) return;
  if (p.has('clip')) { $('clip').value = p.get('clip'); selectClip(); }
  if (p.has('parts')) { $('parts').checked = true; applyToggles(); }
  if (p.has('nocull')) { $('cull').checked = false; applyToggles(); }
  if (p.has('frame')) { playing = false; frame = +p.get('frame'); showFrame(); }
  if (p.has('view')) setView(p.get('view'));
}
catInit().then(fromHash);

// prev / next model in list order
function stepModel(d) {
  const s = $('model'), n = s.options.length;
  s.selectedIndex = (s.selectedIndex + d + n) % n; loadModel(s.value); catTreeSync();
}
// prev / next clip, keeping the play state
function stepClip(d) {
  const s = $('clip'), n = s.options.length; if (n < 2) return;
  s.selectedIndex = (s.selectedIndex + d + n) % n; s.onchange();
}
$('prevClip').onclick = () => stepClip(-1);
$('nextClip').onclick = () => stepClip(1);
$('prevModel').onclick = () => stepModel(-1);
$('nextModel').onclick = () => stepModel(1);
addEventListener('keydown', e => { if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;
  if (e.key === 'PageUp' || e.key === '[') stepModel(-1); if (e.key === 'PageDown' || e.key === ']') stepModel(1);
  if (e.key === ',') stepClip(-1); if (e.key === '.') stepClip(1); });

let last = 0;
// next frame at the end of the clip, per the loop mode: game = the clip's own end rule (loop target, or hold
// the last pose for clips that end), loop = restart at 0, once = stop on the last frame
function nextFrame() {
  const mode = $('loopMode').value, target = clipData.loop || 0;
  // a clip whose coordinates all cycle on their own periods (cperAll: the 9/1 film) never ends in the game, whatever
  // its loop target: stopping at its last frame froze the film after 600 frames (user 2026-11-15 "bacteria animation
  // on screen doesn't work")
  const stop = mode === 'once' || (mode === 'game' && target < 0 && !clipData.cperAll);
  // per-coordinate cycles (catalog_view.js catCycleMats): every tick is one game frame, no early wrap
  if (clipData.cperAll && !stop) return (frame + 1) % clipData.n;
  const t = mode === 'loop' ? 0 : target;
  // the tail frame repeats the pose we loop back to: wrap one frame early rather than show it twice
  if (!stop && frame + 2 === clipData.n && dupTail(t)) return t;
  if (frame + 1 < clipData.n) return frame + 1;
  if (stop) { playing = false; $('play').textContent = 'play'; return frame; }
  return t;
}

// A baked clip often ends on a frame that repeats the pose it loops back to: 133 of the 1136 catalog clips
// repeat their loop target and 87 repeat frame 0 (EV_029 clip 5 is bit-identical). Playing that frame and
// then jumping to the identical target holds one pose for two ticks - the jerk at the end of the loop. No
// frame is lost: they all stay in the data and the slider still scrubs every one; playback just wraps from
// the frame before the repeat. Only applied when the loop still has two distinct frames left (t <= n-3), so
// a clip whose "loop" is a two-frame hold keeps running.
function dupTail(t) {
  const W = clipData.W, n = clipData.n;
  if (!W || n < 4 || t > n - 3) return false;
  const m = W.length / n;                                   // floats per frame
  if (clipData.mstep === undefined) {                       // mean per-frame change: the clip's own scale
    let acc = 0;
    for (let f = 1; f < n; f++) for (let i = 0; i < m; i++) acc += Math.abs(W[f * m + i] - W[(f - 1) * m + i]);
    clipData.mstep = acc / ((n - 1) * m);
  }
  if (!(clipData.mstep > 0)) return false;
  let dup = 0;
  for (let i = 0; i < m; i++) dup += Math.abs(W[(n - 1) * m + i] - W[t * m + i]);
  return dup / m < 0.25 * clipData.mstep;
}

navInitMouse(); navInitKeys();
let navLast = 0;
// The render loop starts once every script has run (from the re-demo fork, 2026-10-05). Started while the later
// <script>s were still loading, a frame landing between two of them could run code before events.js existed, and
// three.js asks for the next frame only after the callback returns, so that one exception ended the loop for good.
function navStartLoop(f) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => renderer.setAnimationLoop(f));
  else renderer.setAnimationLoop(f);
}
navStartLoop(t => {
  if (typeof PW !== 'undefined' && PW.hold) return;   // a room's programs are linking (progwarm.js, game mode's room hold)
  navTick(Math.min(0.1, (t - navLast) / 1000 || 0)); navLast = t;
  if (playing && clipData && t - last >= 1000 / 30) {
    last = t - last > 200 ? t : last + 1000 / 30;          // fixed 30 fps game clock
    // a wrap that is a real jump is crossed over a few ticks instead of in one (anim_loop.js);
    // while that fade runs it owns the tick and the frame does not advance
    if (!loopTick()) {
      const nf = nextFrame();
      if (nf !== frame + 1 && !clipData.cperAll) loopArm(frame, nf);
      if (!loopActive()) frame = nf;
      showFrame();
    }
  }
  // a room clip between its ticks, also on a tick that came late (catalog_view.js catAmbBlend, BUGS 25)
  if (playing && clipData && cur && cur.kind === 'cat' && typeof catAmbBlend === 'function') catAmbBlend((t - last) * 30 / 1000);
  const dist = camera.position.distanceTo(controls.target);
  camera.near = Math.max(0.01, dist / 1000); camera.far = 1e9; camera.updateProjectionMatrix();
  controls.update();
  if (window.photoCam) photoCam();   // NOT THE GAME: photo mode's free camera over whatever set the camera (photomode.js)
  // one depth-tested pass over everything. The game's two ordering tables (0x8006DBB8 room OT 0x800B4080 /
  // actor OT 0x800B4EC8) were ported here as a layer split and it dropped room geometry; reverted. The stencil carries
  // the layer instead, for the boards only (catalog_view.js otlSweep / otlBoard).
  // enhanced lighting before the draw (and before otlActors, which layers whichever material an actor has): it posed
  // the actors' normals after the draw, so they lagged a frame, and an actor shown for the first time (7/0, the zombie
  // placed at the camera cut after Ark's "Wha...?") was drawn once with no normals: a black silhouette for one frame
  // NOT THE GAME, draw only: zombie bodies out of each other (ragdoll.js); game mode runs it in gvmBlend
  if (window.rdApply && !(typeof GVM !== 'undefined' && GVM.on) && typeof evActors !== 'undefined') rdApply(evActors);
  if (window.envLightTick) envLightTick();
  if (window.gvmLaserTick) gvmLaserTick();   // stage 5's beams in 3D (fps.js)
  if (window.tyModTick) tyModTick();      // NOT THE GAME: the Tyrant mod model, posed from what is drawn (tyrantmod.js)
  otlActors();
  otlSweep(scene);
  psxDitherFrame();
  if (window.xrReadOnly && xrReadOnly()) return;
  renderer.autoClear = true;
  const ahOff = window.actHideBegin ? actHideBegin() : null;   // NOT THE GAME: hide actors button, draw only (hideactors.js)
  renderer.render(scene, camera);
  if (window.aoPass) aoPass();           // NOT THE GAME: the room AO option, multiplied over the room (aoroom.js)
  if (window.mblurPass) mblurPass();       // NOT THE GAME: the motion blur option, on the 3D picture before the game's fills (motionblur.js)
  if (window.fpsFillPass) fpsFillPass();   // the game's full-screen fills, blended into the frame (fps.js)
  if (window.postFxPass) postFxPass();     // NOT THE GAME: post-process passes on the final frame, POSTFX.passes (postfx.js); none when neutral
  if (window.fsrPass) fsrPass();           // NOT THE GAME: FSR 1 upscale of the finished frame to the output size (fsr.js); off = nothing
  if (typeof POSTFX !== 'undefined' && POSTFX.histCb) POSTFX.histCb(renderer.domElement);   // F10 histogram (settings.js): the finished frame, same task
  if (window.photoShot) photoShot();   // NOT THE GAME: photo mode's P key, the finished frame to a PNG (photomode.js)
  if (ahOff) actHideEnd(ahOff);
});
