// Animated, textured GLB export of the model currently shown in the viewer.
// - Rigid parts become a skin: one joint per HMD coordinate, every corner weighted 1.0 to its coord
//   (Hypnos shared-skin corners ride the coord that wrote their calc slot).
// - Joint animation is exported as local TRS: local = inverse(parent world) * world, which is exact
//   for these rigs (rotation * column scale, no shear).
// - Tyrant legs (MIMe) become a morph-target mesh: one target per baked frame, STEP weights, plus the
//   legs node's own world transform per frame.
// - PSX is Y-down; a root node rotated 180 degrees about X makes it Y-up without mirroring, so the
//   game's triangle winding stays front-facing.
(function () {
  const FPS = 30;

  function glbBuilder() {
    const chunks = [], views = [], accessors = [];
    let length = 0;
    function view(typed, target) {
      const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
      const pad = (4 - (length % 4)) % 4;
      if (pad) { chunks.push(new Uint8Array(pad)); length += pad; }
      views.push(Object.assign({buffer: 0, byteOffset: length, byteLength: bytes.byteLength}, target ? {target} : {}));
      chunks.push(bytes); length += bytes.byteLength;
      return views.length - 1;
    }
    function accessor(typed, type, compType, opts = {}) {
      const ncomp = {SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16}[type];
      const a = {bufferView: view(typed, opts.target), componentType: compType, count: typed.length / ncomp, type};
      if (opts.minmax) {
        const mn = new Array(ncomp).fill(Infinity), mx = new Array(ncomp).fill(-Infinity);
        for (let i = 0; i < typed.length; i++) { const k = i % ncomp; mn[k] = Math.min(mn[k], typed[i]); mx[k] = Math.max(mx[k], typed[i]); }
        a.min = mn; a.max = mx;
      }
      accessors.push(a);
      return accessors.length - 1;
    }
    function finish(json) {
      const pad = (4 - (length % 4)) % 4;
      if (pad) { chunks.push(new Uint8Array(pad)); length += pad; }
      json.buffers = [{byteLength: length}]; json.bufferViews = views; json.accessors = accessors;
      let js = new TextEncoder().encode(JSON.stringify(json));
      const jpad = (4 - (js.length % 4)) % 4;
      if (jpad) { const t = new Uint8Array(js.length + jpad).fill(0x20); t.set(js); js = t; }
      const out = new Uint8Array(12 + 8 + js.length + 8 + length);
      const dv = new DataView(out.buffer);
      dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
      dv.setUint32(12, js.length, true); dv.setUint32(16, 0x4E4F534A, true); out.set(js, 20);
      let o = 20 + js.length;
      dv.setUint32(o, length, true); dv.setUint32(o + 4, 0x004E4942, true); o += 8;
      for (const c of chunks) { out.set(c, o); o += c.length; }
      return out;
    }
    return {view, accessor, finish};
  }

  const mat4 = m => new THREE.Matrix4().set(m[0], m[1], m[2], m[9], m[3], m[4], m[5], m[10], m[6], m[7], m[8], m[11], 0, 0, 0, 1);

  function pngBytes(t) {
    const cv = document.createElement('canvas'); cv.width = t.w; cv.height = t.h;
    const ctx = cv.getContext('2d'), img = ctx.createImageData(t.w, t.h);
    const bin = atob(t.rgba);
    // rgba row 0 is the image's top row, which is also glTF's v = 0
    for (let i = 0; i < bin.length; i++) img.data[i] = bin.charCodeAt(i);
    ctx.putImageData(img, 0, 0);
    const b64png = cv.toDataURL('image/png').split(',')[1];
    return Uint8Array.from(atob(b64png), ch => ch.charCodeAt(0));
  }

  // Build geometry for a rigid (skinned) part. coordOf(c) -> joint, ncoordOf(c) -> joint for the normal.
  function skinnedPrim(B, part, bind, coordOf, ncoordOf, texW, texH, material) {
    const n = part.corners.length;
    const P = new Float32Array(n * 3), N = new Float32Array(n * 3), UV = new Float32Array(n * 2);
    const J = new Uint16Array(n * 4), Wt = new Float32Array(n * 4);
    part.corners.forEach((c, i) => {
      const j = coordOf(c), m = bind[j], nm = bind[ncoordOf(c)];
      const [x, y, z] = part.verts[c[0]];
      P[i*3] = m[0]*x + m[1]*y + m[2]*z + m[9]; P[i*3+1] = m[3]*x + m[4]*y + m[5]*z + m[10]; P[i*3+2] = m[6]*x + m[7]*y + m[8]*z + m[11];
      const [a, b, d] = part.norms[c[1]];
      let nx = nm[0]*a + nm[1]*b + nm[2]*d, ny = nm[3]*a + nm[4]*b + nm[5]*d, nz = nm[6]*a + nm[7]*b + nm[8]*d;
      const l = Math.hypot(nx, ny, nz) || 1; N[i*3] = nx / l; N[i*3+1] = ny / l; N[i*3+2] = nz / l;
      UV[i*2] = (c[3] + 0.5) / texW; UV[i*2+1] = (c[4] + 0.5) / texH;
      J[i*4] = j; Wt[i*4] = 1;
    });
    return {attributes: {
      POSITION: B.accessor(P, 'VEC3', 5126, {minmax: true, target: 34962}),
      NORMAL: B.accessor(N, 'VEC3', 5126, {target: 34962}),
      TEXCOORD_0: B.accessor(UV, 'VEC2', 5126, {target: 34962}),
      JOINTS_0: B.accessor(J, 'VEC4', 5123, {target: 34962}),
      WEIGHTS_0: B.accessor(Wt, 'VEC4', 5126, {target: 34962})}, material};
  }

  window.exportGLB = function (cur, clipIndex, allClips) {
    const d = cur.d, isT = cur.kind === 'tyrant';
    if (!d.parents) { alert('Re-run the exporter: this data file has no coord parents.'); return; }
    const nco = d.parents.length;
    const list = isT ? [clipIndex] : (allClips ? d.anims.map((_, i) => i) : [clipIndex]);
    const clip = i => {
      if (isT) { const c = d.clips[i]; return {n: c.frames, W: b64(c.W, Float32Array), LW: b64(c.LW, Float32Array), LV: b64(c.LV, Int16Array), name: `clip ${c.clip}` + (c.speed == 32 ? ' speed 0x20' : '')}; }
      const a = d.anims[i]; return {n: a.frames, W: b64(a.W, Float32Array), name: a.name};
    };
    const clips = list.map(clip);
    const frameW = (c, f) => { const o = []; for (let j = 0; j < nco; j++) o.push(c.W.subarray((f*nco + j) * 12, (f*nco + j + 1) * 12)); return o; };
    const bind = frameW(clips[0], 0);   // bind pose = first frame of the first exported clip

    const B = glbBuilder();
    const json = {asset: {version: '2.0', generator: 're-tyrant viewer'}, scene: 0, scenes: [{nodes: [0]}],
                  nodes: [], meshes: [], skins: [], animations: [], materials: [], textures: [], images: [], samplers: []};
    // texture + material
    json.images.push({bufferView: B.view(pngBytes(d.tex)), mimeType: 'image/png'});
    json.samplers.push({magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071});
    json.textures.push({source: 0, sampler: 0});
    json.materials.push({name: 'psx', alphaMode: 'MASK', alphaCutoff: 0.5,
      pbrMetallicRoughness: {baseColorTexture: {index: 0}, metallicFactor: 0, roughnessFactor: 1}});

    // nodes: 0 root, 1..nco joints, then meshes
    const root = {name: 'root', rotation: [1, 0, 0, 0], children: []};
    json.nodes.push(root);
    const bindLocal = j => { const w = mat4(bind[j]); const p = d.parents[j]; return p < 0 ? w : new THREE.Matrix4().copy(mat4(bind[p])).invert().multiply(w); };
    for (let j = 0; j < nco; j++) {
      const pos = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      bindLocal(j).decompose(pos, q, s);
      json.nodes.push({name: `coord_${j}`, translation: pos.toArray(), rotation: q.toArray(), scale: s.toArray(), children: []});
    }
    for (let j = 0; j < nco; j++) { const p = d.parents[j]; (p < 0 ? root : json.nodes[p + 1]).children.push(j + 1); }
    json.nodes.forEach(nd => { if (nd.children && !nd.children.length) delete nd.children; });
    root.children = root.children || [];
    const ibm = new Float32Array(nco * 16);
    for (let j = 0; j < nco; j++) ibm.set(new THREE.Matrix4().copy(mat4(bind[j])).invert().elements, j * 16);
    json.skins.push({joints: [...Array(nco).keys()].map(j => j + 1), skeleton: 0, inverseBindMatrices: B.accessor(ibm, 'MAT4', 5126)});

    const body = isT ? d.body : d.mesh;
    const prim = isT ? skinnedPrim(B, body, bind, c => c[2] - 1, c => c[2] - 1, d.tex.w, d.tex.h, 0)
                     : skinnedPrim(B, body, bind, c => c[2], c => c[9], d.tex.w, d.tex.h, 0);
    json.meshes.push({name: isT ? 'body' : 'hypnos', primitives: [prim]});
    json.nodes.push({name: isT ? 'body' : 'hypnos', mesh: 0, skin: 0});
    root.children.push(json.nodes.length - 1);

    let legsNode = -1, legsTargets = 0;
    if (isT) {
      const c0 = clips[0], L = d.legs, nv = d.nlverts, n = L.corners.length;
      legsTargets = c0.n;
      const P = new Float32Array(n * 3), N = new Float32Array(n * 3), UV = new Float32Array(n * 2);
      const V0 = c0.LV.subarray(0, nv * 3);
      L.corners.forEach((c, i) => {
        P.set([V0[c[0]*3], V0[c[0]*3+1], V0[c[0]*3+2]], i * 3);
        const nn = L.norms[c[1]], l = Math.hypot(...nn) || 1; N.set([nn[0]/l, nn[1]/l, nn[2]/l], i * 3);
        UV[i*2] = (c[3] + 0.5) / d.tex.w; UV[i*2+1] = (c[4] + 0.5) / d.tex.h;
      });
      const targets = [];
      for (let f = 0; f < c0.n; f++) {
        const Vf = c0.LV.subarray(f * nv * 3, (f + 1) * nv * 3), T = new Float32Array(n * 3);
        L.corners.forEach((c, i) => { for (let k = 0; k < 3; k++) T[i*3+k] = Vf[c[0]*3+k] - V0[c[0]*3+k]; });
        targets.push({POSITION: B.accessor(T, 'VEC3', 5126, {minmax: true, target: 34962})});
      }
      json.meshes.push({name: 'legs_mime', weights: new Array(c0.n).fill(0), primitives: [{attributes: {
        POSITION: B.accessor(P, 'VEC3', 5126, {minmax: true, target: 34962}),
        NORMAL: B.accessor(N, 'VEC3', 5126, {target: 34962}),
        TEXCOORD_0: B.accessor(UV, 'VEC2', 5126, {target: 34962})}, targets, material: 0}]});
      const pos = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      mat4(c0.LW.subarray(0, 12)).decompose(pos, q, s);
      json.nodes.push({name: 'legs', mesh: 1, translation: pos.toArray(), rotation: q.toArray(), scale: s.toArray()});
      legsNode = json.nodes.length - 1;
      root.children.push(legsNode);
    }

    // animations
    for (const c of clips) {
      const times = Float32Array.from({length: c.n}, (_, f) => f / FPS);
      const input = B.accessor(times, 'SCALAR', 5126, {minmax: true});
      const channels = [], samplers = [];
      const addTRS = (node, mats) => {
        const T = new Float32Array(c.n * 3), R = new Float32Array(c.n * 4), S = new Float32Array(c.n * 3);
        const pos = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
        let prev = null;
        for (let f = 0; f < c.n; f++) {
          mats(f).decompose(pos, q, s);
          if (prev && prev.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
          prev = q.clone();
          T.set(pos.toArray(), f * 3); R.set(q.toArray(), f * 4); S.set(s.toArray(), f * 3);
        }
        for (const [path, arr, type] of [['translation', T, 'VEC3'], ['rotation', R, 'VEC4'], ['scale', S, 'VEC3']]) {
          samplers.push({input, output: B.accessor(arr, type, 5126), interpolation: 'LINEAR'});
          channels.push({sampler: samplers.length - 1, target: {node, path}});
        }
      };
      for (let j = 0; j < nco; j++) {
        addTRS(j + 1, f => {
          const W = frameW(c, f), p = d.parents[j], w = mat4(W[j]);
          return p < 0 ? w : new THREE.Matrix4().copy(mat4(W[p])).invert().multiply(w);
        });
      }
      if (legsNode >= 0) {
        addTRS(legsNode, f => mat4(c.LW.subarray(f * 12, (f + 1) * 12)));
        const wts = new Float32Array(c.n * legsTargets);
        for (let f = 0; f < c.n; f++) wts[f * legsTargets + f] = 1;
        samplers.push({input, output: B.accessor(wts, 'SCALAR', 5126), interpolation: 'STEP'});
        channels.push({sampler: samplers.length - 1, target: {node: legsNode, path: 'weights'}});
      }
      json.animations.push({name: c.name, channels, samplers});
    }

    const bytes = B.finish(json);
    const name = (Object.keys(MODELS).find(k => MODELS[k] === cur) + (list.length === 1 ? ' ' + clips[0].name : ' all clips')).replace(/[^\w.-]+/g, '_') + '.glb';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], {type: 'model/gltf-binary'}));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    return {name, bytes: bytes.length, json};
  };
})();
