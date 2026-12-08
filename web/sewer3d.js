// NOT THE GAME (option sewer3d "real North Sewer beyond the tunnel", F10 Lighting and effects, default on; user 2026-11-15
// on 4/032: "can you replace the imposter room with proper room from 4/000").
// What the game does (measured): ROOM_4_032 is the fan tunnel (x -1197..10802, see tunnel3d.js) plus, past its west fan,
// a cut-down stand-in of the 4/000 North Sewer: 82 faces (246-316, 491-516) wholly at x < -1150: floor y 3000, water
// y 3800, side walls z 2509 / -9490, end wall x -25697, two pillars (x -15697), 6000 tall, its own tiles 5/6/9/10/15.
// Placement: the inverse of tunnel3d.js's 4/000 entry (4/032's tube with its west fan end at 4/000's fan wall x 15000,
// axis at the painted opening's centre y -4458 z 3854), so both options agree: 4/000 maps into 4/032 by
// (x - 16200, y + 2943, z - 3854). The stand-in agrees within its own roughness: floor 3000 vs 2943, walls 2509 / -9490
// vs 2146 / -9854, end wall -25697 vs -31200 (the stand-in is 23000 long, the room 30000).
// What this does: the stand-in's triangles are collapsed in the room's corners at load (s3Patch) and the
// whole 4/000 room is drawn there, with its own atlas, vertex colours, OT classes, inlays and its room fills when the
// option roomFill is on (mods/roomfill/ROOM_4_000.json: water, channel walls, pipe, end-wall reveal). Its fan opening is
// cut from the copy's atlas as tunnel3d.js cuts it in 4/000, so from the room the real tunnel shows through the fan.
// Off: the group is removed and the room reloads with the stand-in (exactly the game; in game mode from the next load).
const S3 = {room: 'ROOM_4_032', src: 'ROOM_4_000', off: [-16200, 2943, -3854], xMax: -1150,
            tube: {x: [-1200, 10810], axis: [-1515, 0], r: 1700}};
const S3S = {grp: null, load: null, rf: null, hidden: 0};
function s3On() { const e = typeof document !== 'undefined' && document.getElementById('sewer3d'); return e ? e.checked : true; }
function s3Stand(p) {   // a 4/032 triangle (file coords) of the stand-in: wholly west of the tunnel, not part of the tube
  const T = S3.tube, inT = q => q[0] >= T.x[0] && q[0] <= T.x[1] && Math.hypot(q[1] - T.axis[0], q[2] - T.axis[1]) < T.r;
  return p.every(q => q[0] < S3.xMax) && !p.every(inT);
}

async function s3Build() {
  const [d, bin] = await Promise.all([fetch(`models/${S3.src}.json`).then(r => r.json()),
                                      fetch(`models/${S3.src}.bin`).then(r => r.arrayBuffer())]);
  d.corners.forEach((c, i) => { c.fi = i; });
  const F = typeof rfGet === 'function' ? await rfGet(S3.src) : null;   // null when roomFill is off
  if (F) rfPatch(d, F);
  S3S.rf = !!F;
  const A = d.atlas, cols = A.w / 256, I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], o = S3.off;
  const px = new Uint8Array(bin.slice(0, A.w * A.h * 4));
  // the fan opening (tunnel3d.js T3.rooms.ROOM_4_000.hole): alpha 0, so the real tube behind it shows
  const h = typeof T3 !== 'undefined' && T3.rooms.ROOM_4_000 && T3.rooms.ROOM_4_000.hole; let cut = 0;
  if (h) A.tiles.forEach((t, ti) => {
    if (t.page !== h.page || t.bpp !== h.bpp || t.cx !== h.cx || t.cy !== h.cy) return;
    const ox = (ti % cols) * 256, oy = Math.floor(ti / cols) * 256, [u0, v0, u1, v1] = h.rect;
    for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
      const i = (oy + v) * A.w + ox + u, w = h.wall(u, v), ex = (w[0] - h.ctr[0]) / h.r[0], ey = (w[1] - h.ctr[1]) / h.r[1];
      if (ex * ex + ey * ey <= 1 && px[i * 4 + 3]) { px[i * 4 + 3] = 0; cut++; }
    }
  });
  const tx = new THREE.DataTexture(px, A.w, A.h, THREE.RGBAFormat);
  tx.magFilter = THREE.NearestFilter; tx.minFilter = THREE.NearestFilter; tx.flipY = false; tx.needsUpdate = true;
  const C = d.corners.map(c => { const m = c.rf ? I : (d.rest[c[3]] || I);
    const p = [m[0] * c[0] + m[1] * c[1] + m[2] * c[2] + m[9] + o[0], m[3] * c[0] + m[4] * c[1] + m[5] * c[2] + m[10] + o[1],
               m[6] * c[0] + m[7] * c[1] + m[8] * c[2] + m[11] + o[2]];
    return p.concat(c.slice(3)); });
  // the room's OT classes and inlay layers, as loadCat (catalog_view.js); fill corners carry their coord in c[3] as loadCat
  const otOf = {}; (d.sections || []).forEach(s => { for (let c = s.base; c < s.base + s.n; c++) otOf[c] = s.ot; });
  const otMin = Math.min.apply(null, Object.values(otOf).concat([0]));
  const nf = C.length / 3, layer = new Float32Array(nf), qa = new Int32Array(nf).fill(-1);
  const vk = []; for (let f = 0; f < nf; f++) vk.push([0, 1, 2].map(k => C[f * 3 + k].slice(0, 3).map(Math.round).join(',')));
  for (let f = 0; f + 1 < nf; f++)
    if (vk[f + 1][0] === vk[f][2] && vk[f + 1][1] === vk[f][1] && vk[f + 1][2] !== vk[f][0] &&
        C[f * 3 + 3][8] === C[f * 3][8] && C[f * 3 + 3][14] === C[f * 3][14]) { qa[f] = qa[f + 1] = f; f++; }
  if (typeof catInlays === 'function') catInlays(C, nf, qa, otOf, layer);
  const n = nf * 3, P = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3), otb = new Float32Array(n);
  for (let f = 0; f < nf; f++) for (let j = 0; j < 3; j++) {
    const c = C[f * 3 + j], i = f * 3 + j;
    P[i * 3] = c[0]; P[i * 3 + 1] = c[1]; P[i * 3 + 2] = c[2];
    if (c[8] >= 0) { uv[i * 2] = ((c[8] % cols) * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(c[8] / cols) * 256 + c[10] + 0.5) / A.h; }
    col[i * 3] = c[11] / 128; col[i * 3 + 1] = c[12] / 128; col[i * 3 + 2] = c[13] / 128;
    const ot = otOf[c[3]]; otb[i] = (ot === undefined ? 0 : ot - otMin) + Math.min(layer[f], 3) * 0.5;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('otb', new THREE.BufferAttribute(otb, 1));
  g.computeVertexNormals();
  const mat = new THREE.MeshBasicMaterial({map: tx, vertexColors: true, alphaTest: 0.01, side: THREE.FrontSide,
    onBeforeCompile: typeof otShader === 'function' ? otShader(true) : undefined, customProgramCacheKey: () => 'otbc1'});
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.name = 'sewer3d';
  const grp = new THREE.Group(); grp.name = 'sewer3d'; grp.add(mesh);
  grp.userData = {faces: nf, fill: d.rfill ? d.rfill.n / 3 : 0, fanTexels: cut};
  return grp;
}

// at load (catalog_view.js loadCat, after the room fills): the stand-in's triangles collapsed to their first corner in the
// room's corner list, matrix and morph index included. Done on the corners, not on the built meshes: 4/032 is posed from
// its corners every frame (the fans turn), which put mesh-level edits straight back.
function s3Patch(id, meta) {
  if (id !== S3.room || !s3On() || !meta.corners) return 0;
  const C = meta.corners, I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  const posed = c => { const m = (meta.rest && meta.rest[c[3]]) || I;
    return [m[0] * c[0] + m[1] * c[1] + m[2] * c[2] + m[9], m[3] * c[0] + m[4] * c[1] + m[5] * c[2] + m[10], m[6] * c[0] + m[7] * c[1] + m[8] * c[2] + m[11]]; };
  let n = 0;
  for (let i = 0; i + 2 < C.length; i += 3) {
    // room-fill faces in the stand-in go too (user 2026-11-30 "can you hide 4/032 2d ladder": ladders3d.py's pipes over
    // the stand-in's ladder 515/516 stood beside the real 4/000 ladder the copy draws)
    if (!s3Stand([C[i], C[i + 1], C[i + 2]].map(c => c.rf ? c.slice(0, 3) : posed(c)))) continue;
    for (let k = 1; k < 3; k++) { const c = C[i + k]; c[0] = C[i][0]; c[1] = C[i][1]; c[2] = C[i][2]; c[3] = C[i][3]; c[15] = C[i][15]; }
    n++;
  }
  (meta.patchNote = meta.patchNote || []).push(`sewer3d: ${n} stand-in triangles hidden, the real 4/000 drawn there (NOT THE GAME, sewer3d.js)`);
  S3S.hidden = n;
  return n;
}

function s3Drop() { if (S3S.grp && S3S.grp.parent) S3S.grp.parent.remove(S3S.grp); }
function s3Apply() {
  if (typeof cur === 'undefined' || typeof root === 'undefined') return;
  const here = cur && cur.kind === 'cat' && cur.d && cur.d.id === S3.room, on = here && s3On();
  if (!on) { if (S3S.grp && S3S.grp.parent) S3S.grp.parent.remove(S3S.grp); return; }
  // a copy built with / without the room fills is rebuilt when roomFill changed since
  if (S3S.grp && S3S.rf !== (typeof rfOn === 'function' && rfOn())) { if (S3S.grp.parent) S3S.grp.parent.remove(S3S.grp); S3S.grp = null; S3S.load = null; }
  if (S3S.grp) { if (S3S.grp.parent !== root) root.add(S3S.grp); return; }
  if (!S3S.load) S3S.load = s3Build().then(g => { S3S.grp = g; s3Apply(); }).catch(e => { console.warn('sewer3d', e); S3S.load = null; });
}
if (typeof modelLeaveRoom !== 'undefined') modelLeaveRoom.push(s3Drop);
if (typeof document !== 'undefined') {
  const e = document.getElementById('sewer3d');
  if (e) { try { const v = localStorage.getItem('sewer3d'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => {
      try { localStorage.setItem('sewer3d', e.checked ? '1' : '0'); } catch (x) {}
      s3Apply();
      // the stand-in is hidden at load: outside game mode reload 4/032 now, in game mode from its next load
      if (typeof cur !== 'undefined' && cur && cur.kind === 'cat' && cur.d && cur.d.id === S3.room && !(typeof GVM !== 'undefined' && GVM.on)) loadCat(S3.room);
    }); }
}
