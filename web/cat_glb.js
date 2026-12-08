// GLB export of the catalog model shown (rooms, LOC/OBJ/EV/DOOR files): the meshes as they are posed on screen now
// (the current frame of the selected clip), one unlit textured primitive per mesh bucket, the room atlas as one PNG.
// Same conventions as gltf_export.js: PSX units, a root node rotated 180 degrees about X (Y-down -> Y-up without a
// mirror, so the game's winding stays front-facing). Vertex colours are the baked shading the viewer draws ("lit"
// on) or 1.0 ("lit" off), clamped to 0..1 (PSX 2x brightening above 128 is lost: 12.6% of 0/0's channels; the max is
// in extras.colorScale) and stored linear (glTF COLOR_0 multiplies the sRGB-decoded texture in linear space; the PSX
// multiplies in display space, so the display-space factor goes through the sRGB decode). Semi-transparent faces export as alpha MASK: glTF has no PSX additive/subtractive blend
// (their mode is in the primitive's extras.psxBlend). Hidden meshes (parked / unselected sections) are left out.
// Materials are single-sided; each part's backs are a "_back" twin part (catBackPos), so walls are solid from
// outside in any tool, culling on or off (untick "back faces" to leave them out; the game's two-sided faces keep theirs).
(function () {
  function builder() {
    const chunks = [], views = [], accessors = []; let length = 0;
    const view = (typed, target) => {
      const bytes = typed instanceof Uint8Array ? typed : new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
      const pad = (4 - (length % 4)) % 4; if (pad) { chunks.push(new Uint8Array(pad)); length += pad; }
      views.push(Object.assign({buffer: 0, byteOffset: length, byteLength: bytes.byteLength}, target ? {target} : {}));
      chunks.push(bytes); length += bytes.byteLength; return views.length - 1;
    };
    const accessor = (typed, type, ct, opts = {}) => {
      const nc = {SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4}[type];
      const a = {bufferView: view(typed, opts.target), componentType: ct, count: typed.length / nc, type};
      if (opts.minmax) {
        const mn = new Array(nc).fill(Infinity), mx = new Array(nc).fill(-Infinity);
        for (let i = 0; i < typed.length; i++) { const k = i % nc; if (typed[i] < mn[k]) mn[k] = typed[i]; if (typed[i] > mx[k]) mx[k] = typed[i]; }
        a.min = mn; a.max = mx;
      }
      accessors.push(a); return accessors.length - 1;
    };
    const finish = json => {
      const pad = (4 - (length % 4)) % 4; if (pad) { chunks.push(new Uint8Array(pad)); length += pad; }
      json.buffers = [{byteLength: length}]; json.bufferViews = views; json.accessors = accessors;
      let js = new TextEncoder().encode(JSON.stringify(json));
      const jp = (4 - (js.length % 4)) % 4; if (jp) { const t = new Uint8Array(js.length + jp).fill(0x20); t.set(js); js = t; }
      const out = new Uint8Array(28 + js.length + length), dv = new DataView(out.buffer);
      dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
      dv.setUint32(12, js.length, true); dv.setUint32(16, 0x4E4F534A, true); out.set(js, 20);
      let o = 20 + js.length; dv.setUint32(o, length, true); dv.setUint32(o + 4, 0x004E4942, true); o += 8;
      for (const c of chunks) { out.set(c, o); o += c.length; }
      return out;
    };
    return {view, accessor, finish};
  }

  // The atlas as PNG bytes for an export (shared with cat_fbx.js). In the atlas alpha 0 means both "PSX transparent
  // texel" and "no texture here" (unused atlas space: 82% of 3/1's). Importers filter and mipmap (Blender: linear +
  // mips), so the unused alpha 0 bled into face edges and the FBX showed holes (user 2026-11-07, 3/1). So texels no
  // exported face covers (its UV triangle grown by one texel) become opaque, coloured from the covered texels next to
  // them (4 rings); covered texels keep alpha 0 = the game's cut texel. keepStp: STP texels (alpha 128, the ones that
  // blend on a semi-transparent face) keep 128; otherwise 255, as the game draws them on an opaque face.
  window.catAtlasPng = async function (tex, keepStp) {
    const im = tex.image, W = im.width, H = im.height;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d'), flip = !im.data && tex.flipY;
    let id;
    if (im.data) { id = ctx.createImageData(W, H); id.data.set(im.data.subarray(0, id.data.length)); }   // row 0 = v 0
    else { ctx.drawImage(im, 0, 0); id = ctx.getImageData(0, 0, W, H); }
    const d = id.data, used = new Uint8Array(W * H);
    for (const m of meshes) {
      let vis = m.visible; for (let p = m.parent; p && vis; p = p.parent) if (p !== root && !p.visible) vis = false;
      const g = m.geometry, ua = g.attributes.uv;
      if (!vis || !m.userData.tex || !ua) continue;
      const I = g.index ? g.index.array : null, nt = (I ? I.length : ua.count) / 3, A = ua.array;
      for (let t = 0; t < nt; t++) {
        const X = [], Y = [];
        for (let k = 0; k < 3; k++) { const q = I ? I[t * 3 + k] : t * 3 + k; X.push(A[q * 2] * W); Y.push((flip ? 1 - A[q * 2 + 1] : A[q * 2 + 1]) * H); }
        const x0 = Math.max(0, Math.floor(Math.min(...X)) - 1), x1 = Math.min(W - 1, Math.ceil(Math.max(...X)) + 1);
        const y0 = Math.max(0, Math.floor(Math.min(...Y)) - 1), y1 = Math.min(H - 1, Math.ceil(Math.max(...Y)) + 1);
        const sg = (X[1] - X[0]) * (Y[2] - Y[0]) - (Y[1] - Y[0]) * (X[2] - X[0]) < 0 ? -1 : 1;
        const E = [0, 1, 2].map(k => { const b = (k + 1) % 3, ex = X[b] - X[k], ey = Y[b] - Y[k], L = Math.hypot(ex, ey) || 1; return [X[k], Y[k], ex / L, ey / L]; });
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const px = x + 0.5, py = y + 0.5; let ok = true;
          for (const [ax, ay, ex, ey] of E) if (sg * (ex * (py - ay) - ey * (px - ax)) < -1.0) { ok = false; break; }   // 1 texel margin
          if (ok) used[y * W + x] = 1;
        }
      }
    }
    for (let i = 0; i < W * H; i++) if (used[i]) { const a = d[i * 4 + 3]; if (a && !(keepStp && a === 128)) d[i * 4 + 3] = 255; }
    const fill = used.slice();
    for (let ring = 0; ring < 4; ring++) {
      const add = [];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x; if (fill[i]) continue;
        let r = 0, gg = 0, b = 0, n = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          const j = yy * W + xx; if (fill[j] && d[j * 4 + 3]) { r += d[j * 4]; gg += d[j * 4 + 1]; b += d[j * 4 + 2]; n++; }
        }
        if (n) add.push(i, r / n, gg / n, b / n);
      }
      if (!add.length) break;
      for (let k = 0; k < add.length; k += 4) { const i = add[k]; d[i * 4] = add[k + 1]; d[i * 4 + 1] = add[k + 2]; d[i * 4 + 2] = add[k + 3]; fill[i] = 1; }
    }
    for (let i = 0; i < W * H; i++) if (!used[i]) d[i * 4 + 3] = 255;
    ctx.putImageData(id, 0, 0);
    const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
    let cover = 0; for (let i = 0; i < W * H; i++) cover += used[i];
    return {bytes: new Uint8Array(await blob.arrayBuffer()), flipY: flip, covered: cover / (W * H)};
  };

  // Back faces as real geometry (shared with cat_fbx.js). Room walls face inward, as in the game (fixed cameras never
  // see their backs), so in any tool that culls back faces the room is see-through from outside; and a double-sided
  // material is a per-importer setting we can't count on. So each part gets a "_back" twin: same vertices pushed
  // eps units behind the face (along the area-weighted normal of all faces meeting at that position, so corners stay
  // closed), winding reversed. Seen from the front, the twin is behind its face (culled, or hidden by depth when a
  // tool doesn't cull); seen from behind, it shows the same texels. pos: n*3 in export space, I: triangle list.
  // Faces whose back the room already covers: a coplanar face facing the other way over the same spot (bars, grilles
  // and thin walls are two sheets, one per side; 72 such pairs in 3/1, all at gap 0). Their twin would sit 1 unit in
  // front of the other sheet and hide it (the 3/1 cell bars went dark), so they get none. Returns Map(mesh -> mask).
  window.catCoveredBacks = function () {
    root.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert(), M = new THREE.Matrix4(), v = new THREE.Vector3();
    const tri = [], out = new Map(), grid = new Map();
    for (const m of meshes) {
      let vis = m.visible; for (let p = m.parent; p && vis; p = p.parent) if (p !== root && !p.visible) vis = false;
      const g = m.geometry, P = g.attributes.position; if (!vis || !P || !P.count) continue;
      M.multiplyMatrices(rootInv, m.matrixWorld);
      const I = g.index ? g.index.array : null, nt = (I ? I.length : P.count) / 3, mask = new Uint8Array(nt);
      out.set(m, mask);
      for (let t = 0; t < nt; t++) {
        const p = [0, 1, 2].map(k => v.fromBufferAttribute(P, I ? I[t * 3 + k] : t * 3 + k).applyMatrix4(M).toArray());
        const ux = p[1][0] - p[0][0], uy = p[1][1] - p[0][1], uz = p[1][2] - p[0][2], wx = p[2][0] - p[0][0], wy = p[2][1] - p[0][1], wz = p[2][2] - p[0][2];
        let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx; const L = Math.hypot(nx, ny, nz);
        if (!L) continue;
        nx /= L; ny /= L; nz /= L;
        const T = {p, n: [nx, ny, nz], d: nx * p[0][0] + ny * p[0][1] + nz * p[0][2], mask, t};
        const k = `${Math.round(nx * 8)},${Math.round(ny * 8)},${Math.round(nz * 8)},${Math.round(T.d / 4)}`;
        (grid.get(k) || grid.set(k, []).get(k)).push(T); tri.push(T);
      }
    }
    const inside = (T, c) => {   // c in T's triangle (c already in T's plane within 1 unit)
      const [a, b, d] = T.p, e0 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e1 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const dot = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
      const d00 = dot(e0, e0), d01 = dot(e0, e1), d11 = dot(e1, e1), d20 = dot(e2, e0), d21 = dot(e2, e1), den = d00 * d11 - d01 * d01;
      if (!den) return false;
      const bv = (d11 * d20 - d01 * d21) / den, bw = (d00 * d21 - d01 * d20) / den;
      return bv >= -1e-4 && bw >= -1e-4 && bv + bw <= 1 + 1e-4;
    };
    for (const T of tri) {
      const c = [0, 1, 2].map(i => (T.p[0][i] + T.p[1][i] + T.p[2][i]) / 3);
      const kn = T.n.map(x => Math.round(-x * 8)), kd = Math.round(-T.d / 4);
      let hit = false;
      for (const ex of [-1, 0, 1]) for (const ey of [-1, 0, 1]) for (const ez of [-1, 0, 1]) for (const dd of [-1, 0, 1]) {
        if (hit) break;
        for (const O of grid.get(`${kn[0] + ex},${kn[1] + ey},${kn[2] + ez},${kd + dd}`) || []) {
          if (O.n[0] * T.n[0] + O.n[1] * T.n[1] + O.n[2] * T.n[2] > -0.99) continue;
          if (Math.abs(O.n[0] * c[0] + O.n[1] * c[1] + O.n[2] * c[2] - O.d) > 1) continue;
          if (inside(O, c)) { hit = true; break; }
        }
      }
      if (hit) T.mask[T.t] = 1;
    }
    return out;
  };

  window.catBackPos = function (pos, I, eps = 1, skip = null) {
    const n = pos.length / 3, acc = new Map(), key = q => `${pos[q * 3]},${pos[q * 3 + 1]},${pos[q * 3 + 2]}`;
    const fn = new Float64Array(I.length);   // face normal (area-weighted) per triangle, x3
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t], b = I[t + 1], c = I[t + 2];
      const ux = pos[b * 3] - pos[a * 3], uy = pos[b * 3 + 1] - pos[a * 3 + 1], uz = pos[b * 3 + 2] - pos[a * 3 + 2];
      const vx = pos[c * 3] - pos[a * 3], vy = pos[c * 3 + 1] - pos[a * 3 + 1], vz = pos[c * 3 + 2] - pos[a * 3 + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      fn[t] = nx; fn[t + 1] = ny; fn[t + 2] = nz;
      for (const q of [a, b, c]) { const k = key(q), s = acc.get(k) || [0, 0, 0]; s[0] += nx; s[1] += ny; s[2] += nz; acc.set(k, s); }
    }
    const own = new Float64Array(n * 3);   // fallback: the vertex's own faces only (a two-sided sheet sums to zero)
    for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) { const q = I[t + k]; own[q * 3] += fn[t]; own[q * 3 + 1] += fn[t + 1]; own[q * 3 + 2] += fn[t + 2]; }
    const out = new Float64Array(pos);
    for (let q = 0; q < n; q++) {
      let s = acc.get(key(q)), L = s ? Math.hypot(s[0], s[1], s[2]) : 0;
      const ol = Math.hypot(own[q * 3], own[q * 3 + 1], own[q * 3 + 2]);
      if (ol && (!L || L < 1e-6 * ol)) { s = [own[q * 3], own[q * 3 + 1], own[q * 3 + 2]]; L = ol; }
      if (!L) continue;
      for (let c = 0; c < 3; c++) out[q * 3 + c] -= s[c] / L * eps;
    }
    const Ib = [];
    for (let t = 0; t < I.length; t += 3) if (!skip || !skip[t / 3]) Ib.push(I[t], I[t + 2], I[t + 1]);
    return {pos: out, I: Uint32Array.from(Ib), skipped: I.length / 3 - Ib.length / 3};
  };
  window.catWantBack = u => !!(u.both || !$('cull').checked || !$('expBack') || $('expBack').checked);

  window.catExportGLB = async function (suffix = '') {
    if (!cur || cur.kind !== 'cat') return;
    const lit = $('lit').checked, useTex = $('tex').checked;
    root.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const B = builder();
    const json = {asset: {version: '2.0', generator: 're-tyrant viewer (cat_glb.js)'}, scene: 0, scenes: [{nodes: [0]}],
                  nodes: [{name: cur.d.id, rotation: [1, 0, 0, 0], children: []}], meshes: [], materials: [],
                  extensionsUsed: ['KHR_materials_unlit']};
    let texIdx = -1, flipY = false;
    const tex = cur.tex;
    if (useTex && tex && tex.image) {
      const p = await catAtlasPng(tex, false); flipY = p.flipY;
      json.images = [{bufferView: B.view(p.bytes), mimeType: 'image/png'}];
      json.samplers = [{magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071}];   // nearest, clamp: PSX point sampling
      json.textures = [{source: 0, sampler: 0}]; texIdx = 0;
    }
    // materials are single-sided always: the game's two-sided faces and the walls' backs are real "_back" geometry
    const matOf = new Map(), material = (textured, bl) => {
      const k = `${textured}|${bl}`;
      if (!matOf.has(k)) {
        const m = {name: `psx_${textured ? 'tex' : 'flat'}${bl !== 'o' ? '_stp' + bl : ''}`,
                   pbrMetallicRoughness: {baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1},
                   extensions: {KHR_materials_unlit: {}}, doubleSided: false};
        if (textured) { m.pbrMetallicRoughness.baseColorTexture = {index: texIdx}; m.alphaMode = 'MASK'; m.alphaCutoff = 0.01; }
        if (bl !== 'o') m.extras = {psxBlend: +bl};
        json.materials.push(m); matOf.set(k, json.materials.length - 1);
      }
      return matOf.get(k);
    };
    const M = new THREE.Matrix4(), N3 = new THREE.Matrix3(), v = new THREE.Vector3();
    let tris = 0, colMax = 0, skipped = 0, nb = 0, backs = 0, covered = 0;
    const cov = catCoveredBacks();
    for (const m of meshes) {
      let vis = m.visible; for (let p = m.parent; p && vis; p = p.parent) if (p !== root && !p.visible) vis = false;
      if (!vis) { skipped++; continue; }
      const g = m.geometry, P = g.attributes.position; if (!P || !P.count) continue;
      M.multiplyMatrices(rootInv, m.matrixWorld); N3.getNormalMatrix(M);
      const n = P.count, pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { v.fromBufferAttribute(P, i).applyMatrix4(M); pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z; }
      const prim = {attributes: {POSITION: B.accessor(pos, 'VEC3', 5126, {minmax: true, target: 34962})}, material: 0};
      if (g.attributes.normal) {
        const Na = g.attributes.normal, nor = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { v.fromBufferAttribute(Na, i).applyMatrix3(N3); const l = v.length() || 1; nor[i * 3] = v.x / l; nor[i * 3 + 1] = v.y / l; nor[i * 3 + 2] = v.z / l; }
        prim.attributes.NORMAL = B.accessor(nor, 'VEC3', 5126, {target: 34962});
      }
      const u = m.userData, textured = texIdx >= 0 && u.tex && g.attributes.uv;
      if (textured) {
        const uv = new Float32Array(g.attributes.uv.array.subarray(0, n * 2));
        if (flipY) for (let i = 1; i < uv.length; i += 2) uv[i] = 1 - uv[i];
        prim.attributes.TEXCOORD_0 = B.accessor(uv, 'VEC2', 5126, {target: 34962});
      }
      const src = lit ? g.userData.col : null, ca = g.attributes.color;
      const cs = src || (ca && !lit ? null : ca && ca.array);
      if (cs) {
        const col = new Float32Array(n * 3);
        for (let i = 0; i < n * 3; i++) { const c = cs[i]; if (c > colMax) colMax = c; const k = c > 1 ? 1 : c < 0 ? 0 : c; col[i] = k <= 0.04045 ? k / 12.92 : Math.pow((k + 0.055) / 1.055, 2.4); }
        prim.attributes.COLOR_0 = B.accessor(col, 'VEC3', 5126, {target: 34962});
      }
      const I = g.index ? g.index.array : Uint32Array.from({length: n}, (_, i) => i);
      const idxOf = J => B.accessor(n > 65535 ? new Uint32Array(J) : new Uint16Array(J), 'SCALAR', n > 65535 ? 5125 : 5123, {target: 34963});
      prim.indices = idxOf(I); tris += I.length / 3;
      prim.material = material(!!textured, u.bl || 'o');
      const both = !!(u.both || !$('cull').checked), nm = `bucket_${nb++}`;
      const add = (name, pr, extras) => {
        json.meshes.push({name, primitives: [pr]});
        json.nodes.push(Object.assign({name, mesh: json.meshes.length - 1}, extras ? {extras} : {}));
        json.nodes[0].children.push(json.nodes.length - 1);
      };
      add(nm, prim, {psxDoubleSided: both});
      if (catWantBack(u)) {   // the faces' backs as their own part (see catBackPos)
        const bk = catBackPos(pos, I, 1, cov.get(m)); covered += bk.skipped;
        if (bk.I.length) {
        const pb = Object.assign({}, prim, {attributes: Object.assign({}, prim.attributes)});
        pb.attributes.POSITION = B.accessor(Float32Array.from(bk.pos), 'VEC3', 5126, {minmax: true, target: 34962});
        if (prim.attributes.NORMAL != null) {
          const Na = g.attributes.normal, nor = new Float32Array(n * 3);
          for (let i = 0; i < n; i++) { v.fromBufferAttribute(Na, i).applyMatrix3(N3); const l = -(v.length() || 1); nor[i * 3] = v.x / l; nor[i * 3 + 1] = v.y / l; nor[i * 3 + 2] = v.z / l; }
          pb.attributes.NORMAL = B.accessor(nor, 'VEC3', 5126, {target: 34962});
        }
        pb.indices = idxOf(bk.I); tris += bk.I.length / 3; backs++;
        add(nm + '_back', pb, {psxBackFace: true, psxDoubleSided: both});
        }
      }
    }
    json.nodes[0].extras = {colorScale: colMax > 1 ? colMax : 1, frame: typeof frame === 'number' ? frame : 0,
                            clip: $('clip').value, lit, hiddenMeshes: skipped};
    const bytes = B.finish(json);
    const name = `${cur.d.id}${suffix}${$('clip').value >= 0 && cur.d.clips.length ? '_clip' + $('clip').value + '_f' + frame : ''}.glb`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], {type: 'model/gltf-binary'}));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    console.log(`GLB ${name}: ${json.meshes.length} meshes (${backs} back-face parts; ${covered} faces already backed by the room), ${tris} triangles, ${(bytes.length / 1048576).toFixed(1)} MB, ${skipped} hidden left out, colour max ${colMax.toFixed(3)}`);
    return {name, meshes: json.meshes.length, backs, covered, tris, bytes: bytes.length, skipped, colMax, data: bytes};
  };
})();
