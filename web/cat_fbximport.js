// Room FBX import: an FBX exported by cat_fbx.js (and edited in Blender / 3ds Max / Maya, re-exported as binary FBX)
// goes back into the room file, saved as the "edited rooms" mod (mods/roomedit/<ROOM>.json + .bin, serve.py PUT).
// - Which corner each loop is comes from the UV layer "psxId" (u = file corner + 1; back twins and viewer-made faces
//   are negative and skipped). A face keeps the file's values for every field the edit left alone (position within
//   0.5 unit, normal within ~1.8 deg, texel within 1/4, colour within 1 of 255), so an import with no edits changes
//   nothing. Edited fields are decoded: positions back through the export's pose (the clip / frame in the root name,
//   posed with the viewer's own matrices) into the corner's coordinate space, rounded; UVs to tile / u / v; colour
//   layer "PSX" (rgb / 255); flags from the material name psx_f<flags>.
// - A file face that was exported and is missing from the FBX becomes degenerate (corner indices are kept: patches
//   and tables name corners by index). Faces without a valid id (new in the editor, re-split, duplicated) are
//   appended; each follows the coordinate of the nearest kept loop of its mesh, flags from its material (else 2).
// - Atlas: the embedded <room>_atlas.png, or a PNG picked with the FBX. Only texels whose colour differs from the
//   atlas on screen exported the same way (catAtlasPng) take the new colour; alpha (cut / STP) and the
//   animated tiles (texanim) stay the file's.
// - Not for the optimised-rooms mod (packed atlas, welded): export with that Mod off.
(function () {
  const RED = window.RED = {on: true, index: null};
  try { RED.on = localStorage.getItem('reOn') !== '0'; } catch (e) {}
  RED.ready = fetch('mods/roomedit/index.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : null).then(j => { RED.index = j || {}; }).catch(() => { RED.index = {}; });

  // ---- binary FBX reader (7.x; 64-bit node headers from 7500; zlib arrays) ----
  async function parseFBX(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf), td = new TextDecoder();
    if (td.decode(u8.subarray(0, 18)) !== 'Kaydara FBX Binary') throw new Error('not a binary FBX (export binary, not ASCII)');
    const ver = dv.getUint32(23, true), big = ver >= 7500, pend = [];
    const inflate = b => new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
    const AT = {d: [Float64Array, 8], f: [Float32Array, 4], i: [Int32Array, 4], l: [BigInt64Array, 8], b: [Uint8Array, 1], c: [Uint8Array, 1]};
    function node(o) {
      const end = big ? Number(dv.getBigUint64(o, true)) : dv.getUint32(o, true);
      const np = big ? Number(dv.getBigUint64(o + 8, true)) : dv.getUint32(o + 4, true), hl = big ? 24 : 12, nl = u8[o + hl];
      if (!end) return [null, o + hl + 1];
      const name = td.decode(u8.subarray(o + hl + 1, o + hl + 1 + nl)), props = [], kids = [];
      let p = o + hl + 1 + nl;
      for (let k = 0; k < np; k++) {
        const t = String.fromCharCode(u8[p++]);
        switch (t) {
          case 'C': props.push(u8[p] !== 0); p += 1; break;
          case 'Y': props.push(dv.getInt16(p, true)); p += 2; break;
          case 'I': props.push(dv.getInt32(p, true)); p += 4; break;
          case 'F': props.push(dv.getFloat32(p, true)); p += 4; break;
          case 'D': props.push(dv.getFloat64(p, true)); p += 8; break;
          case 'L': props.push(dv.getBigInt64(p, true)); p += 8; break;
          case 'S': case 'R': { const n = dv.getUint32(p, true); const b = u8.subarray(p + 4, p + 4 + n); props.push(t === 'S' ? td.decode(b) : b.slice()); p += 4 + n; break; }
          default: {
            const [T, sz] = AT[t] || []; if (!T) throw new Error(`FBX: unknown property type ${t} at ${p - 1}`);
            const len = dv.getUint32(p, true), enc = dv.getUint32(p + 4, true), cl = dv.getUint32(p + 8, true), raw = u8.slice(p + 12, p + 12 + cl);
            const slot = props.length; props.push(null);
            if (enc === 1) pend.push(inflate(raw).then(ab => { props[slot] = new T(ab, 0, len); }));
            else props[slot] = new T(raw.buffer, 0, len);
            p += 12 + cl;
          }
        }
      }
      while (p < end) { const [k, q] = node(p); p = q; if (!k) break; kids.push(k); }
      return [{name, props, kids}, end];
    }
    const top = []; let o = 27;
    while (o < u8.length - 13) { const [k, q] = node(o); if (!k) break; top.push(k); o = q; }
    await Promise.all(pend);
    return {ver, top};
  }
  const kid = (n, name) => n && n.kids.find(k => k.name === name);
  const kids = (n, name) => n ? n.kids.filter(k => k.name === name) : [];
  const P70 = n => { const o = {}; for (const p of kids(kid(n, 'Properties70'), 'P')) o[p.props[0]] = p.props.slice(4).map(Number); return o; };
  const arr = (n, name) => { const k = kid(n, name); return k ? k.props[0] : null; };

  // ---- scene: models, their global matrices, geometry, materials ----
  const ORD = ['ZYX', 'YZX', 'XZY', 'ZXY', 'YXZ', 'XYZ'];   // FBX eEulerXYZ.. -> three's order (FBX XYZ = Rz*Ry*Rx)
  function scene(fbx) {
    const top = n => fbx.top.find(k => k.name === n);
    const objs = new Map(), conns = [];
    for (const o of (top('Objects') || {kids: []}).kids) {
      const [nm, cl] = String(o.props[1]).split('\x00\x01');
      objs.set(String(o.props[0]), {type: o.name, name: nm, cls: cl, sub: o.props[2], node: o, id: String(o.props[0])});
    }
    for (const c of kids(top('Connections'), 'C')) conns.push({t: c.props[0], c: String(c.props[1]), p: String(c.props[2]), prop: c.props[3]});
    const gs = P70(top('GlobalSettings'));
    const deg = Math.PI / 180, e = new THREE.Euler(), q = new THREE.Quaternion();
    const T = v => new THREE.Matrix4().makeTranslation(v[0], v[1], v[2]);
    const R = (v, ord) => new THREE.Matrix4().makeRotationFromEuler(e.set(v[0] * deg, v[1] * deg, v[2] * deg, ord));
    const local = o => {
      const p = P70(o.node), g = (k, d) => p[k] ? p[k].slice(0, 3) : d, Z = [0, 0, 0], O = [1, 1, 1];
      const ord = ORD[p.RotationOrder ? p.RotationOrder[0] : 0] || 'ZYX';
      const Rp = g('RotationPivot', Z), Sp = g('ScalingPivot', Z), S = g('Lcl Scaling', O);
      return T(g('Lcl Translation', Z)).multiply(T(g('RotationOffset', Z))).multiply(T(Rp)).multiply(R(g('PreRotation', Z), 'ZYX'))
        .multiply(R(g('Lcl Rotation', Z), ord)).multiply(R(g('PostRotation', Z), 'ZYX').invert()).multiply(T(Rp.map(x => -x)))
        .multiply(T(g('ScalingOffset', Z))).multiply(T(Sp)).multiply(new THREE.Matrix4().makeScale(S[0], S[1], S[2])).multiply(T(Sp.map(x => -x)));
    };
    const parentOf = id => { const c = conns.find(c => c.t === 'OO' && c.c === id && objs.has(c.p) && objs.get(c.p).type === 'Model'); return c ? c.p : null; };
    const gm = new Map();
    const world = id => {
      if (gm.has(id)) return gm.get(id);
      const o = objs.get(id), p = parentOf(id), m = local(o);
      if (p) m.premultiply(world(p));
      gm.set(id, m); return m;
    };
    const geomMat = o => {
      const p = P70(o.node), g = (k, d) => p[k] ? p[k].slice(0, 3) : d, S = g('GeometricScaling', [1, 1, 1]);
      return T(g('GeometricTranslation', [0, 0, 0])).multiply(R(g('GeometricRotation', [0, 0, 0]), 'ZYX')).multiply(new THREE.Matrix4().makeScale(S[0], S[1], S[2]));
    };
    // file axes -> the export's (X = coord axis, Y = up, Z = front), units -> PSX (UnitScaleFactor 100 = 1 unit)
    const ax = (k, s, d) => [gs[k] ? gs[k][0] : d, gs[s] ? gs[s][0] : 1];
    const A = new THREE.Matrix4().set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1);
    [ax('CoordAxis', 'CoordAxisSign', 0), ax('UpAxis', 'UpAxisSign', 1), ax('FrontAxis', 'FrontAxisSign', 2)].forEach(([a, s], r) => { A.elements[a * 4 + r] = s; });
    const usf = gs.UnitScaleFactor ? gs.UnitScaleFactor[0] : 1;
    A.premultiply(new THREE.Matrix4().makeScale(usf / 100, usf / 100, usf / 100));
    const meshes = [];
    for (const o of objs.values()) {
      if (o.type !== 'Model' || o.sub !== 'Mesh') continue;
      const gc = conns.find(c => c.t === 'OO' && c.p === o.id && objs.has(c.c) && objs.get(c.c).type === 'Geometry');
      if (!gc) continue;
      const mats = conns.filter(c => c.t === 'OO' && c.p === o.id && objs.has(c.c) && objs.get(c.c).type === 'Material').map(c => objs.get(c.c).name);
      meshes.push({name: o.name, geo: objs.get(gc.c).node, mats, W: world(o.id).clone().multiply(geomMat(o)).premultiply(A)});
    }
    const tex = [...objs.values()].filter(o => o.type === 'Video' && kid(o.node, 'Content') && kid(o.node, 'Content').props[0] && kid(o.node, 'Content').props[0].length)
      .map(o => ({name: (arr(o.node, 'RelativeFilename') || arr(o.node, 'Filename') || o.name || ''), bytes: kid(o.node, 'Content').props[0]}));
    const roots = [...objs.values()].filter(o => o.type === 'Model').map(o => o.name);
    return {meshes, tex, roots, usf, axes: A};
  }

  // per loop value of a layer element (mapping / reference types)
  function layerGet(le, dataName, idxName, stride) {
    if (!le) return null;
    const map = arr(le, 'MappingInformationType'), ref = arr(le, 'ReferenceInformationType'), D = arr(le, dataName), X = arr(le, idxName);
    return (j, v, p) => {
      let i = map === 'ByPolygonVertex' ? j : map === 'ByVertice' || map === 'ByVertex' ? v : map === 'ByPolygon' ? p : 0;
      if (ref === 'IndexToDirect' && X) i = X[i];
      return D ? Array.from(D.subarray(i * stride, i * stride + stride)) : null;
    };
  }
  const byName = (geo, type, name) => kids(geo, type).find(le => arr(le, 'Name') === name);

  async function decodePng(bytes) {
    const bm = await createImageBitmap(new Blob([bytes], {type: 'image/png'}), {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
    const cv = document.createElement('canvas'); cv.width = bm.width; cv.height = bm.height;
    const ctx = cv.getContext('2d'); ctx.drawImage(bm, 0, 0);
    return {w: bm.width, h: bm.height, d: ctx.getImageData(0, 0, bm.width, bm.height).data};
  }
  const isVis = m => { let vis = m.visible; for (let p = m.parent; p && vis; p = p.parent) if (p !== root && !p.visible) vis = false; return vis; };

  // the import: files = FileList / array of File (one .fbx, optionally one .png); save = PUT the result
  window.catImportFBX = async function (files, opt = {}) {
    files = [...files];
    const ff = files.find(f => /\.fbx$/i.test(f.name)), pf = files.find(f => /\.png$/i.test(f.name));
    if (!ff) throw new Error('pick a .fbx (and optionally its atlas .png)');
    const fbx = await parseFBX(await ff.arrayBuffer()), S = scene(fbx);
    const tag = S.roots.map(n => /^(.+?)@c(-?\d+)@f(\d+)@(src|ed|pk|am)(?:@u([\d.]+))?/.exec(n)).find(Boolean);
    if (!tag) throw new Error('no root named <room>@c<clip>@f<frame>@<src|ed>: export the room again with this viewer (cat_fbx.js)');
    const [, id, clipS, frameS, layout, ucmS] = tag;
    // the export wrote 1 PSX unit as ucm cm (@u; files before it: 100); the file now says UnitScaleFactor cm per unit
    S.axes.premultiply(new THREE.Matrix4().makeScale(100 / (+ucmS || 100), 100 / (+ucmS || 100), 100 / (+ucmS || 100)));
    for (const M of S.meshes) M.W.premultiply(new THREE.Matrix4().makeScale(100 / (+ucmS || 100), 100 / (+ucmS || 100), 100 / (+ucmS || 100)));
    if (layout === 'pk') throw new Error('this FBX came from the optimised-rooms mod (packed atlas): turn "Mod: optimised rooms" off and export again');
    if (!cur || cur.kind !== 'cat' || cur.d.id !== id) throw new Error(`load ${id} first (the FBX is that room)`);
    const base = layout === 'ed' ? 'mods/roomedit/' : layout === 'am' ? 'mods/actors/' : 'models/';
    // characters, enemies and objects go to mods/actors/ (actormod.js loads them in the catalog, rooms and game mode);
    // rooms and locations to mods/roomedit/
    const isActor = !/^(ROOM|LOC)_/.test(id), dest = isActor ? 'mods/actors/' : 'mods/roomedit/';
    if (cur.d._base !== base) throw new Error(`the model on screen is from ${cur.d._base}, the FBX from ${base}: ` +
      (isActor ? `${layout === 'am' ? 'tick' : 'untick'} "remodelled actors"` : `${layout === 'ed' ? 'tick' : 'untick'} "Mod: edited rooms"`) + ' and import again');
    const fine = base === 'mods/actors/', rnd = fine ? x => Math.round(x * 1000) / 1000 : Math.round;   // a remodel keeps float corners
    // the pose the positions were exported in
    const clipV = +clipS, fr = +frameS;
    if (String($('clip').value) !== clipS) { $('clip').value = clipS; $('clip').dispatchEvent(new Event('change')); }
    playing = false; frame = Math.min(fr, (clipData && clipData.n || 1) - 1); catUf = -1; catShowFrame();
    const mats = catMats.map(m => m ? Array.from(m) : null);
    root.updateMatrixWorld(true);
    const visM = meshes.find(isVis) || meshes[0];
    const E = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(visM.matrixWorld).premultiply(new THREE.Matrix4().makeScale(1, -1, -1));
    const Ei = E.clone().invert();
    const [meta, bin] = await Promise.all([fetch(`${base}${id}.json`, {cache: 'no-store'}).then(r => r.json()),
                                           fetch(`${base}${id}.bin`, {cache: 'no-store'}).then(r => r.arrayBuffer())]);
    const C0 = meta.corners, A = meta.atlas, cols = A.w / 256;
    const inv3 = m => new THREE.Matrix3().set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8]).invert();
    const invCache = new Map(), mInv = c => { if (!invCache.has(c)) invCache.set(c, mats[c] ? inv3(mats[c]) : new THREE.Matrix3()); return invCache.get(c); };
    const v = new THREE.Vector3(), nv = new THREE.Vector3();
    // a coordinate scaled to nothing on this frame (B/257's parked plate, coordinate 2): its faces cannot be decoded
    const sing = c => { const m = mats[c]; return !!m && Math.abs(new THREE.Matrix3().set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8]).determinant()) < 1e-9; };
    const toLocal = (p, c) => {   // canonical file position -> corner's coordinate space
      v.set(p[0], p[1], p[2]).applyMatrix4(Ei); const m = mats[c];
      if (m) v.set(v.x - m[9], v.y - m[10], v.z - m[11]).applyMatrix3(mInv(c));
      return [v.x, v.y, v.z];
    };
    const Ein3 = new THREE.Matrix3().setFromMatrix4(Ei);
    const toRoot = p => { v.set(p[0], p[1], p[2]).applyMatrix4(Ei); return [v.x, v.y, v.z]; };
    const inFrame = (p, c) => { const m = mats[c]; v.set(p[0] - m[9], p[1] - m[10], p[2] - m[11]).applyMatrix3(mInv(c)); return [v.x, v.y, v.z]; };
    const posed = (m, x, y, z) => [0, 1, 2].map(r => m[r * 3] * x + m[r * 3 + 1] * y + m[r * 3 + 2] * z + m[9 + r]);
    const nLocal = (n, c) => { nv.set(n[0], n[1], n[2]).applyMatrix3(Ein3); if (mats[c]) nv.applyMatrix3(mInv(c)); return nv.normalize().toArray(); };
    const claimed = new Map();   // file face -> [{p (local), n, uv, rgb, fl}] x 3 by slot
    const fresh = [];            // new triangles: [{pc (canonical position), n (canonical), uv, rgb, fl, mesh}]
    let polys = 0, tris = 0, skippedBack = 0, dup = 0, ngon = 0, withId = 0;
    for (const M of S.meshes) {
      const g = M.geo, Vt = arr(g, 'Vertices'), PV = arr(g, 'PolygonVertexIndex'); if (!Vt || !PV) continue;
      const N3 = new THREE.Matrix3().getNormalMatrix(M.W);
      const nrm = layerGet(kid(g, 'LayerElementNormal'), 'Normals', 'NormalsIndex', 3);
      // the id layer by name, else (3ds Max renames UV layers to UVChannel_n) the one whose v are all 0 and u whole numbers
      const uvL = kids(g, 'LayerElementUV'), looksId = le => { const d = arr(le, 'UV'); if (!d || !d.length) return false;
        for (let i = 0; i < Math.min(d.length, 600); i += 2) if (d[i + 1] !== 0 || Math.round(d[i]) !== d[i]) return false; return d.some((x, i) => !(i & 1) && x !== 0); };
      const idL = uvL.find(le => arr(le, 'Name') === 'psxId') || uvL.find(looksId), mapL = uvL.find(le => le !== idL);
      if (idL) withId++;
      const gid = layerGet(idL, 'UV', 'UVIndex', 2), guv = layerGet(mapL, 'UV', 'UVIndex', 2);
      const cls_ = kids(g, 'LayerElementColor'), colL = byName(g, 'LayerElementColor', 'PSX') || (cls_.length === 1 && arr(cls_[0], 'Name') !== 'Display' ? cls_[0] : null);
      const gcol = layerGet(colL, 'Colors', 'ColorIndex', 4);   // no "PSX" layer (renamed / dropped): colours stay the file's
      const gmat = layerGet(kid(g, 'LayerElementMaterial'), 'Materials', '', 1);
      const wp = new Float64Array(Vt.length);
      for (let i = 0; i < Vt.length; i += 3) { v.set(Vt[i], Vt[i + 1], Vt[i + 2]).applyMatrix4(M.W); wp[i] = v.x; wp[i + 1] = v.y; wp[i + 2] = v.z; }
      const kept = [];   // [canonical position, coordinate] of loops with an id, for new faces' coordinate
      let start = 0, p = 0;
      for (let j = 0; j < PV.length; j++) {
        if (PV[j] >= 0) continue;
        const loops = []; for (let k = start; k <= j; k++) loops.push(k);
        const L = loops.map(k => {
          const vi = k === j ? ~PV[k] : PV[k], pos = [wp[vi * 3], wp[vi * 3 + 1], wp[vi * 3 + 2]];
          const n0 = nrm ? nrm(k, vi, p) : null, n = n0 ? nv.set(n0[0], n0[1], n0[2]).applyMatrix3(N3).normalize().toArray() : null;
          const mi = gmat ? gmat(k, vi, p) : null, mn = mi && M.mats[mi[0]] || M.mats[0] || '', fm = /psx_f(\d+)/.exec(mn);
          return {pos, n, id: gid ? gid(k, vi, p)[0] : 0, uv: guv ? guv(k, vi, p) : null, rgb: gcol ? gcol(k, vi, p) : null, fl: fm ? +fm[1] : null};
        });
        polys++; if (L.length > 3) ngon++;
        for (let k = 1; k + 1 < L.length; k++) {   // fan
          const T3 = [L[0], L[k], L[k + 1]]; tris++;
          if (T3.some(x => x.id < 0)) { skippedBack++; continue; }   // back twin / viewer-made
          const ids = T3.map(x => Math.round(x.id) === x.id && x.id > 0 ? x.id - 1 : -1), F = Math.floor(ids[0] / 3);
          const ok = L.length === 3 && ids.every(x => x >= 0 && x < C0.length && Math.floor(x / 3) === F) && new Set(ids.map(x => x % 3)).size === 3;
          if (ok && !claimed.has(F)) {
            const slots = [];
            T3.forEach((x, k2) => { const c = C0[ids[k2]]; slots[ids[k2] % 3] = {...x, lp: toLocal(x.pos, c[3]), ln: x.n ? nLocal(x.n, c[7]) : null, pw: toRoot(x.pos)}; kept.push([x.pos, c[3]]); });
            claimed.set(F, slots);
          } else { if (ok) dup++; fresh.push({T3, kept}); }
        }
        start = j + 1; p++;
      }
    }
    // without the id layer every face would read as removed + re-added: refuse instead of rebuilding the room blind
    if (!withId && polys) throw new Error('no psxId UV layer in this FBX (the editor dropped it): nothing can be matched to the room. ' +
      '3ds Max: keep every map channel on import and export; Blender: do not delete the psxId UV map');
    // ---- assemble ----
    const samples = [], out = C0.map(c => c.slice()), st = {changed: 0, fields: {pos: 0, nrm: 0, uv: 0, rgb: 0, flags: 0}, removed: 0, added: 0, singular: 0};
    const texel = (uv, c) => [uv[0] * A.w - 0.5, (1 - uv[1]) * A.h - 0.5];
    for (const [F, slots] of claimed) {
      let faceTile = null;
      { const c = C0[F * 3]; if (c[8] >= 0 && slots.every(s => s.uv)) {   // the face's tile: its texel centroid
        const X = slots.map(s => texel(s.uv)), cx = (X[0][0] + X[1][0] + X[2][0]) / 3, cy = (X[0][1] + X[1][1] + X[2][1]) / 3;
        faceTile = Math.floor(cy / 256) * cols + Math.floor(cx / 256); } }
      let any = false;
      slots.forEach((s, k) => {
        const o = C0[F * 3 + k], c = out[F * 3 + k];
        const sg = sing(o[3]) || (o.length > 16 && o[17] > 0 && sing(o[16])); if (sg) st.singular++;   // position and normal kept as the file has them
        const weld = o.length > 16 && o[17] > 0 && mats[o[3]] && mats[o[16]];
        if (weld && !sg) {   // a remodel's welded corner (actormod.js): shown at (1 - w) A + w B; an edit moves it in both frames
          const w = o[17], pa = posed(mats[o[3]], o[0], o[1], o[2]), pb = posed(mats[o[16]], o[18], o[19], o[20]), ex = pa.map((x, i) => (1 - w) * x + w * pb[i]);
          if (s.pw.some((x, i) => Math.abs(x - ex[i]) > 0.5)) {
            const a = inFrame(s.pw, o[3]), b = inFrame(s.pw, o[16]);
            for (let i = 0; i < 3; i++) { c[i] = rnd(a[i]); c[18 + i] = rnd(b[i]); }
            if (s.n) { const na = nLocal(s.n, o[3]), nb = nLocal(s.n, o[16]); for (let i = 0; i < 3; i++) { c[4 + i] = Math.round(na[i] * 4096); c[21 + i] = Math.round(nb[i] * 4096); } }
            st.fields.pos++; any = true;
          }
        } else if (!sg && s.lp.some((x, i) => Math.abs(x - o[i]) > 0.5)) { for (let i = 0; i < 3; i++) c[i] = rnd(s.lp[i]); st.fields.pos++; any = true; }
        // unlit corners carry no normal (0, 0, 0: 2748 of 2952 in 10/069): it stays none unless the face becomes lit
        const L = Math.hypot(o[4], o[5], o[6]), litNow = ((s.fl != null ? s.fl : o[14]) & 1) === 1;
        if (!sg && !weld && s.ln && (L || litNow)) { const d = L ? (s.ln[0] * o[4] + s.ln[1] * o[5] + s.ln[2] * o[6]) / L : -1;
          if (d < 0.9995) { for (let i = 0; i < 3; i++) c[4 + i] = Math.round(s.ln[i] * 4096); st.fields.nrm++; any = true; } }
        if (o[8] >= 0 && s.uv) {
          const [X, Y] = texel(s.uv), ox = (o[8] % cols) * 256 + o[9], oy = Math.floor(o[8] / cols) * 256 + o[10];
          if (Math.abs(X - ox) > 0.25 || Math.abs(Y - oy) > 0.25) {
            const t = faceTile, tx = (t % cols) * 256, ty = Math.floor(t / cols) * 256;
            c[8] = t; c[9] = Math.max(0, Math.min(255, rnd(X - tx))); c[10] = Math.max(0, Math.min(255, rnd(Y - ty))); st.fields.uv++; any = true;
          }
        }
        if (s.rgb) { const q = s.rgb.slice(0, 3).map(x => Math.round(x * 255));
          if (q.some((x, i) => Math.abs(x - o[11 + i]) > 1)) { for (let i = 0; i < 3; i++) c[11 + i] = Math.max(0, Math.min(255, q[i])); st.fields.rgb++; any = true; } }
        if (s.fl != null && s.fl !== o[14]) { c[14] = s.fl; st.fields.flags++; any = true; }
      });
      if (any) { st.changed++; if (samples.length < 8) samples.push({face: F, was: [0, 1, 2].map(k => C0[F * 3 + k].slice(0, 16)), now: [0, 1, 2].map(k => out[F * 3 + k].slice(0, 16)), dec: slots.map(s => s.lp.map(x => +x.toFixed(2)))}); }
    }
    // exported faces the FBX no longer has: degenerate (all three corners at corner 0)
    const exported = new Set();
    for (const m of meshes) if (isVis(m) && m.geometry.attributes.position && m.geometry.attributes.position.count) for (const c of m.userData.cs || []) if (c.fi != null) exported.add(Math.floor(c.fi / 3));
    for (const F of exported) if (!claimed.has(F) && F * 3 + 2 < out.length) {
      const a = out[F * 3]; for (const k of [1, 2]) for (let i = 0; i < 3; i++) out[F * 3 + k][i] = a[i];
      st.removed++;
    }
    // new faces
    for (const {T3, kept} of fresh) {
      const c0 = T3.reduce((s, x) => [s[0] + x.pos[0] / 3, s[1] + x.pos[1] / 3, s[2] + x.pos[2] / 3], [0, 0, 0]);
      let best = 0, bd = Infinity; for (const [p, c] of kept) { const d = (p[0] - c0[0]) ** 2 + (p[1] - c0[1]) ** 2 + (p[2] - c0[2]) ** 2; if (d < bd) { bd = d; best = c; } }
      const fl = T3[0].fl != null ? T3[0].fl : 2, X = T3.map(x => x.uv ? texel(x.uv) : [0, 0]);
      const cx = (X[0][0] + X[1][0] + X[2][0]) / 3, cy = (X[0][1] + X[1][1] + X[2][1]) / 3, t = fl & 2 ? Math.floor(cy / 256) * cols + Math.floor(cx / 256) : -1;
      T3.forEach((x, k) => {
        const p = toLocal(x.pos, best).map(rnd), n = x.n ? nLocal(x.n, best).map(q => Math.round(q * 4096)) : [0, -4096, 0];
        const rgb = x.rgb ? x.rgb.slice(0, 3).map(q => Math.max(0, Math.min(255, Math.round(q * 255)))) : [128, 128, 128];
        const u = t >= 0 ? Math.max(0, Math.min(255, Math.round(X[k][0]) - (t % cols) * 256)) : 0, vv = t >= 0 ? Math.max(0, Math.min(255, Math.round(X[k][1]) - Math.floor(t / cols) * 256)) : 0;
        out.push([...p, best, ...n, best, t, u, vv, ...rgb, fl, -1]);
      });
      st.added++;
    }
    // ---- atlas ----
    const atl = {changed: 0, from: null};
    let png = pf ? new Uint8Array(await pf.arrayBuffer()) : null; atl.from = pf ? pf.name : null;
    if (!png) { const t = S.tex.find(t => /_atlas\.png$/i.test(t.name)); if (t) { png = t.bytes; atl.from = 'embedded ' + t.name; } }
    const nb = bin.slice(0);
    if (png) {
      // reference = the atlas on screen exported the same way (options that recolour it, e.g. ceilGrey, are in both)
      const [U, R0] = await Promise.all([decodePng(png), catAtlasPng(cur.tex, false).then(p => decodePng(p.bytes))]);
      if (U.w !== A.w || U.h !== A.h) throw new Error(`atlas PNG is ${U.w}x${U.h}, the room's is ${A.w}x${A.h}`);
      // tiles the viewer rewrites while running (texanim, the stage code's VRAM copies in viewer mode: 2/42D writes 7 and
      // 8, options such as ceilGrey) differ from the file at some moment: sampled for a second, they are not imported
      const px = new Uint8Array(nb, 0, A.w * A.h * 4), anim = new Set((meta.texanim && meta.texanim.tiles) || []), F0 = new Uint8Array(bin, 0, A.w * A.h * 4);
      for (let k = 0; k < 6; k++) {
        const D = cur.tex.image.data;
        for (let i = 0; i < F0.length; i += 4) if (D[i] !== F0[i] || D[i + 1] !== F0[i + 1] || D[i + 2] !== F0[i + 2] || D[i + 3] !== F0[i + 3]) {
          const x = (i >> 2) % A.w, y = Math.floor((i >> 2) / A.w); anim.add(Math.floor(y / 256) * cols + Math.floor(x / 256)); }
        await new Promise(r => setTimeout(r, 200));
      }
      atl.runtimeTiles = [...anim].sort((a, b) => a - b);
      for (let y = 0; y < A.h; y++) for (let x = 0; x < A.w; x++) {
        const i = (y * A.w + x) * 4;
        if (!px[i + 3] || anim.has(Math.floor(y / 256) * cols + Math.floor(x / 256))) continue;
        if (U.d[i] === R0.d[i] && U.d[i + 1] === R0.d[i + 1] && U.d[i + 2] === R0.d[i + 2]) continue;
        px[i] = U.d[i]; px[i + 1] = U.d[i + 1]; px[i + 2] = U.d[i + 2]; atl.changed++;
        const tl = Math.floor(y / 256) * cols + Math.floor(x / 256); atl.tiles = atl.tiles || {}; atl.tiles[tl] = (atl.tiles[tl] || 0) + 1;
      }
    }
    meta.corners = out; meta.faces = out.length / 3;
    meta[isActor ? 'actoredit' : 'roomedit'] = {from: ff.name, base, clip: clipV, frame: fr, ...st, atlas: atl, at: new Date().toISOString()};
    const res = {samples, id, dest, polys, tris, ngon, claimed: claimed.size, backSkipped: skippedBack, dup, ...st, atlas: atl, units: S.usf};
    if (opt.dry) return res;
    const put = (p, body, type) => fetch(p, {method: 'PUT', headers: {'Content-Type': type}, body}).then(r => { if (!r.ok) throw new Error(`save ${p}: HTTP ${r.status}`); return r.json(); });
    await put(`${dest}${id}.bin`, nb, 'application/octet-stream');
    await put(`${dest}${id}.json`, JSON.stringify(meta), 'application/json');
    if (isActor) { if (typeof amAdd === 'function') amAdd(id); if (typeof amOn !== 'function' || amOn()) await loadCat(id); return res; }
    RED.index = await fetch('mods/roomedit/index.json', {cache: 'no-store'}).then(r => r.json()).catch(() => RED.index);
    RED.ready = Promise.resolve();
    if (RED.on) await loadCat(id);
    return res;
  };

  // UI: "import FBX" (file picker: the .fbx and optionally its atlas .png) and the "Mod: edited rooms" toggle
  const go = () => {
    const bs = ['roomFbxIn', 'actFbxIn'].map(x => document.getElementById(x)).filter(Boolean), fi = document.getElementById('fbxInFile'), cb = document.getElementById('reOn');
    if (cb) { cb.checked = RED.on; cb.addEventListener('change', () => {
      RED.on = cb.checked; try { localStorage.setItem('reOn', RED.on ? '1' : '0'); } catch (e) {}
      if (typeof cur !== 'undefined' && cur && cur.kind === 'cat' && cur.d) loadCat(cur.d.id);
    }); }
    if (bs.length && fi) {
      for (const b of bs) b.addEventListener('click', () => { fi.value = ''; fi.click(); });
      fi.addEventListener('change', async () => {
        if (!fi.files.length) return;
        try {
          const r = await catImportFBX(fi.files);
          const msg = `${r.id} -> ${r.dest}: ${r.claimed} faces matched, ${r.changed} changed (pos ${r.fields.pos}, normal ${r.fields.nrm}, uv ${r.fields.uv}, colour ${r.fields.rgb}, flags ${r.fields.flags} corners), ${r.removed} removed, ${r.added} added; atlas ${r.atlas.from ? r.atlas.changed + ' texels from ' + r.atlas.from : 'not in the file'}. Saved to mods/roomedit/${r.id}.json` + (RED.on ? '' : ' (tick "Mod: edited rooms" to see it)');
          console.log('FBX import', r); alert(msg);
        } catch (e) { console.error(e); alert('FBX import: ' + e.message); }
      });
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
})();
