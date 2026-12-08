// FBX (binary 7.4) export of the catalog model shown (rooms, LOC/OBJ/EV/DOOR): what the GLB cannot hold.
// - Vertex colours keep their full PSX range: colour layer "PSX" = the corner's own rgb / 255 (0x80 = neutral, lit faces
//   included: their rgb is the material colour the light multiplies); x 255 / 128 = the game's texture modulation.
//   Layer "Display" = what the viewer shows clamped to 0..1 (unlit rgb / 128, lit 1): what a plain viewer multiplies.
// - Round trip (cat_fbximport.js): UV layer "psxId" carries each loop's corner in the room file (u = corner + 1, back
//   twins negative, viewer-made faces -1e7), one material per exact PSX flags value ("psx_f<flags>", per polygon), and
//   the root is named <room>@c<clip>@f<frame>@<src|ed|pk> (the pose and file the positions belong to). These survive a
//   Blender import + default export, which custom properties do not.
// - Per part (one Model per mesh bucket) custom properties: psxBlend (-1 opaque, 0..3 = the GPU's ABR modes
//   0.5B+0.5F / B+F / B-F / B+0.25F), psxLit, psxTextured, psxDoubleSided, psxOt (ordering-table layer, -1 none),
//   psxSection (animated section, -1 static), psxGlow, psxRoomFill, psxSolid. The root Null carries the room id,
//   clip, frame and the "lit" toggle used.
// - The atlas is embedded (PNG; Blender packs it): cut texels alpha 0, unused atlas space opaque (catAtlasPng in
//   cat_glb.js). Semi-transparent parts get a second copy whose STP texels (alpha 128, the ones that blend) keep 128.
// - Every part is single-sided (CullingOnCCW); its backs are a "_back" twin part (psxBackFace 1, catBackPos).
// - Pose = the current frame on screen (as the GLB). Y-up: positions turned 180 degrees about X (PSX is Y-down), no
//   mirror. Units: 1 PSX unit = 1 file unit; the file's unit is chosen per target so each tool imports it 1:1 with
//   its default settings (user 2026-11-08: no unit conversion on import): "blender" UnitScaleFactor 100 (Blender
//   reads 1 file unit = 1 BU = 1 m), "max" the unit of the 3ds Max scene (FBX_MAX_CM: cm per Max system unit), so 1 PSX
//   unit = 1 Max unit. The root name records it (@u<cm per PSX unit>); cat_fbximport.js divides it back out, so any
//   tool's re-export comes back at game scale whatever unit it writes.
// - Animation (the selected clip, "anim" ticked): every coordinate (GsCOORDINATE) that moves in the clip is a LimbNode
//   bone under the root, keyed once per bake frame at 30 fps (Lcl T/R/S, rotation order XYZ), its rest = the pose on
//   screen; each vertex is skinned to the one coordinate its corner follows (weight 1: PSX parts are rigid), so the
//   room's own geometry plays the clip. Keys are what the viewer shows on each frame (catShowFrame stepped 0..n-1:
//   per-coordinate cycles and load poses included). Not carried: MIMe vertex morphs (OBJ_77's 11 clips only),
//   parts the viewer hides on some frames (exported if visible on the frame shown), smoothing between bake frames.
// Hidden meshes (parked / unselected sections) are left out.
(function () {
  const te = new TextEncoder();
  // ---- binary FBX writer (7.4: 32-bit offsets) ----
  // node = [name, props[], children[]]; prop = [type, value]
  function propBytes(p) {
    const [t, v] = p;
    const scalar = (n, f) => { const b = new Uint8Array(1 + n), d = new DataView(b.buffer); b[0] = t.charCodeAt(0); f(d); return b; };
    switch (t) {
      case 'C': return scalar(1, d => d.setUint8(1, v ? 1 : 0));
      case 'Y': return scalar(2, d => d.setInt16(1, v, true));
      case 'I': return scalar(4, d => d.setInt32(1, v, true));
      case 'F': return scalar(4, d => d.setFloat32(1, v, true));
      case 'D': return scalar(8, d => d.setFloat64(1, v, true));
      case 'L': return scalar(8, d => d.setBigInt64(1, BigInt(v), true));
      case 'S': case 'R': {
        const s = t === 'S' ? te.encode(v) : v, b = new Uint8Array(5 + s.length);
        b[0] = t.charCodeAt(0); new DataView(b.buffer).setUint32(1, s.length, true); b.set(s, 5); return b;
      }
      default: {   // arrays d i f l b, stored uncompressed (encoding 0)
        const T = {d: Float64Array, f: Float32Array, i: Int32Array, l: BigInt64Array, b: Uint8Array}[t];
        const a = v instanceof T ? v : T.from(t === 'l' ? v.map(BigInt) : v), raw = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
        const b = new Uint8Array(13 + raw.length), d = new DataView(b.buffer);
        b[0] = t.charCodeAt(0); d.setUint32(1, a.length, true); d.setUint32(5, 0, true); d.setUint32(9, raw.length, true); b.set(raw, 13);
        return b;
      }
    }
  }
  const SENT = new Uint8Array(13);
  function encNode(node, off, out) {
    const [name, props = [], kids = []] = node, nm = te.encode(name);
    const pb = props.map(propBytes), plen = pb.reduce((s, b) => s + b.length, 0);
    const head = new Uint8Array(13 + nm.length), hd = new DataView(head.buffer);
    out.push(head); for (const b of pb) out.push(b);
    let o = off + head.length + plen;
    if (kids.length) { for (const k of kids) o = encNode(k, o, out); out.push(SENT); o += 13; }
    else if (!props.length) { out.push(SENT); o += 13; }
    hd.setUint32(0, o, true); hd.setUint32(4, props.length, true); hd.setUint32(8, plen, true); hd.setUint8(12, nm.length); head.set(nm, 13);
    return o;
  }
  function fbxFile(top) {
    const hdr = new Uint8Array(27); hdr.set(te.encode('Kaydara FBX Binary  '), 0); hdr[20] = 0; hdr[21] = 0x1A; hdr[22] = 0;
    new DataView(hdr.buffer).setUint32(23, 7400, true);
    const out = [hdr]; let o = 27;
    for (const n of top) o = encNode(n, o, out);
    out.push(SENT); o += 13;
    const foot = [0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e];
    const pad = (16 - ((o + 16) % 16)) % 16 || 16;
    const tail = new Uint8Array(16 + pad + 4 + 4 + 120 + 16), td = new DataView(tail.buffer);
    tail.set(foot, 0); td.setUint32(16 + pad + 4, 7400, true);
    tail.set([0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e, 0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b], tail.length - 16);
    out.push(tail);
    const total = out.reduce((s, b) => s + b.length, 0), file = new Uint8Array(total); let p = 0;
    for (const b of out) { file.set(b, p); p += b.length; }
    return file;
  }
  const P = (name, type, label, flags, ...vals) => ['P', [['S', name], ['S', type], ['S', label], ['S', flags], ...vals]];
  const N = (name, props, kids) => [name, props || [], kids || []];
  const cls = (n, c) => n + '\x00\x01' + c;
  const KT = 46186158000n / 30n;   // FBX ticks per bake frame (30 fps)

  // every frame of the selected clip as the viewer draws it (coordinate world matrices, 12 floats each); the viewer's
  // frame / play state is put back and redrawn, so the geometry exported after this is the frame on screen
  function sampleClip() {
    if (typeof clipData === 'undefined' || !clipData || !clipData.W || clipData.n < 2 || +$('clip').value < 0) return null;
    const I12 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], copy = () => catMats.map(m => Float64Array.from(m || I12));
    const save = {frame, playing, catU, catUf}, frames = [];
    playing = false;
    try { for (let f = 0; f < clipData.n; f++) { frame = f; catUf = -1; catShowFrame(); frames.push(copy()); } }
    finally { frame = save.frame; catU = save.catU; catUf = save.frame; catShowFrame(); playing = save.playing; catUf = save.catUf; }
    return {frames, bind: copy(), n: clipData.n, mime: !!clipData.V, clip: cur.d.clips[+$('clip').value]};
  }
  // every clip of the model (characters: "export character"), the selected one first (the take 3ds Max imports by
  // default, Blender's active action); the viewer's clip, frame and play state are put back and redrawn afterwards
  const I12 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], matsNow = () => catMats.map(m => Float64Array.from(m || I12));
  function sampleAllClips() {
    if (typeof clipData === 'undefined' || !cur.d.clips || !cur.d.clips.length) return [];
    const sel = +$('clip').value, save = {sel, frame, playing, catU, catUf}, bind = matsNow(), out = [];
    const order = cur.d.clips.map((_, i) => i).filter(i => i !== sel); if (sel >= 0) order.unshift(sel);
    playing = false;
    try {
      for (const ci of order) {
        $('clip').value = ci; catSelectClip();
        const frames = []; for (let f = 0; f < clipData.n; f++) { frame = f; catUf = -1; catShowFrame(); frames.push(matsNow()); }
        out.push({frames, bind, n: clipData.n, mime: !!clipData.V, clip: cur.d.clips[ci], ci});
      }
    } finally { $('clip').value = save.sel; catSelectClip(); frame = save.frame; catU = save.catU; catUf = save.frame; catShowFrame(); playing = save.playing; catUf = save.catUf; }
    return out;
  }
  // 1 PSX unit = 1 mm (OBJ_01 stands 1891 units tall): every editor shows the model at real size, inside its default
  // view clip range (Blender 0.01 - 1000 m: a room 42000 units long was 42 km at the old 1 unit = 1 m)
  const PSX_CM = 0.1;
  const m4 = (a, G) => new THREE.Matrix4().set(a[0], a[1], a[2], a[9], a[3], a[4], a[5], a[10], a[6], a[7], a[8], a[11], 0, 0, 0, 1).premultiply(G);

  // cm per 3ds Max system unit on this machine (3dsmaxbatch: units.SystemType)
  window.FBX_MAX_CM = window.FBX_MAX_CM || 1;   // this machine's 3ds Max 2026: units.SystemType #centimeters, scale 1 (3dsmaxbatch 2026-11-08)
  window.catExportFBX = async function (suffix = '', opt = {}) {
    // ucm = cm per file unit (Blender: m, 3ds Max: its system unit); kU = file units per PSX unit
    const target = opt.target || 'blender', ucm = target === 'max' ? FBX_MAX_CM : 100, kU = PSX_CM / ucm;
    if (!cur || cur.kind !== 'cat') { alert('FBX export is for rooms and catalog models; use GLB for the Tyrant / Hypnos rigs'); return; }
    const lit = $('lit').checked, useTex = $('tex').checked, id = cur.d.id, actor = !!opt.actor;
    if (actor && /^(ROOM|LOC)_/.test(id)) { alert('"export character" is for characters, enemies and objects: use "export room" for rooms and locations'); return; }
    // characters: the whole skeleton and every clip; rooms / locations: the selected clip's moving coordinates
    const bindNow = matsNow();
    const anims = actor ? sampleAllClips() : $('fbxAnim') && !$('fbxAnim').checked ? [] : [sampleClip()].filter(Boolean), anim = anims[0] || null;
    root.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    // root.matrixWorld already holds the viewer's Y-up turn (scale 1,-1,-1); undo it to PSX space, then turn 180 deg about X
    const Yup = new THREE.Matrix4().makeScale(1, -1, -1);
    let nid = 1000; const newId = () => nid++;
    const objects = [], conns = [], rootId = newId();
    const frameNow = typeof frame === 'number' ? frame : 0;
    const layout = cur.d.atlas && cur.d.atlas.packed ? 'pk' : cur.d._base === 'mods/roomedit/' ? 'ed' : cur.d._base === 'mods/actors/' ? 'am' : 'src';
    objects.push(N('Model', [['L', rootId], ['S', cls(`${id}@c${$('clip').value}@f${frameNow}@${layout}@u${PSX_CM}`, 'Model')], ['S', 'Null']], [
      N('Version', [['I', 232]]),
      N('Properties70', [], [P('psxRoom', 'KString', '', 'U', ['S', id]), P('psxClip', 'KString', '', 'U', ['S', String($('clip').value)]),
        P('psxFrame', 'int', 'Integer', 'U', ['I', frameNow]), P('psxLitToggle', 'bool', '', 'U', ['I', lit ? 1 : 0]),
        P('psxColorScale', 'double', 'Number', 'U', ['D', 2])]),
      N('Culling', [['S', 'CullingOff']])]));
    conns.push(N('C', [['S', 'OO'], ['L', rootId], ['L', 0]]));
    let texId = 0, texStp = 0, flipY = false;
    // the opaque parts' atlas (STP texels opaque, as the game draws them there) and, only when a semi-transparent part
    // is shown, a copy keeping the STP alpha (128) for those parts (catAtlasPng, cat_glb.js)
    const addTex = (p, fn) => {
      const vid = newId(), tid = newId();
      objects.push(N('Video', [['L', vid], ['S', cls(fn, 'Video')], ['S', 'Clip']], [
        N('Type', [['S', 'Clip']]), N('Properties70', [], [P('Path', 'KString', 'XRefUrl', '', ['S', fn])]),
        N('UseMipMap', [['I', 0]]), N('Filename', [['S', fn]]), N('RelativeFilename', [['S', fn]]), N('Content', [['R', p.bytes]])]));
      objects.push(N('Texture', [['L', tid], ['S', cls(fn, 'Texture')], ['S', '']], [
        N('Type', [['S', 'TextureVideoClip']]), N('Version', [['I', 202]]), N('TextureName', [['S', cls(fn, 'Texture')]]),
        N('Properties70', [], [P('UseMaterial', 'bool', '', '', ['I', 1])]),
        N('Media', [['S', cls(fn, 'Video')]]), N('FileName', [['S', fn]]), N('RelativeFilename', [['S', fn]]),
        N('ModelUVTranslation', [['D', 0], ['D', 0]]), N('ModelUVScaling', [['D', 1], ['D', 1]]),
        N('Texture_Alpha_Source', [['S', 'Alpha_Black']]), N('Cropping', [['I', 0], ['I', 0], ['I', 0], ['I', 0]])]));
      conns.push(N('C', [['S', 'OO'], ['L', vid], ['L', tid]]));
      return tid;
    };
    if (useTex && cur.tex && cur.tex.image) {
      const p = await catAtlasPng(cur.tex, false); flipY = p.flipY;
      texId = addTex(p, id + '_atlas.png');
      if (meshes.some(m => m.visible && m.userData.tex && m.userData.bl && m.userData.bl !== 'o'))
        texStp = addTex(await catAtlasPng(cur.tex, true), id + '_atlas_stp.png');
    }
    const matIds = new Map();
    const material = (textured, fl) => {   // one per exact flags value (a bucket can mix them: 2 / 18, 3 / 19 ...)
      const bl = fl & 4 ? String((fl >> 4) & 3) : 'o', k = `${textured}|${fl}`;
      if (matIds.has(k)) return matIds.get(k);
      const mid = newId(), name = `psx_f${fl}`;
      objects.push(N('Material', [['L', mid], ['S', cls(name, 'Material')], ['S', '']], [
        N('Version', [['I', 102]]), N('ShadingModel', [['S', 'lambert']]), N('MultiLayer', [['I', 0]]),
        N('Properties70', [], [P('DiffuseColor', 'Color', '', 'A', ['D', 1], ['D', 1], ['D', 1]), P('DiffuseFactor', 'Number', '', 'A', ['D', 1]),
          P('EmissiveFactor', 'Number', '', 'A', ['D', 0]), P('SpecularFactor', 'Number', '', 'A', ['D', 0]),
          P('psxBlend', 'int', 'Integer', 'U', ['I', bl === 'o' ? -1 : +bl]), P('psxFlags', 'int', 'Integer', 'U', ['I', fl])])]));
      const tx = bl !== 'o' && texStp ? texStp : texId;
      if (textured && tx) { conns.push(N('C', [['S', 'OP'], ['L', tx], ['L', mid], ['S', 'DiffuseColor']]));
                            // Blender takes the alpha from the diffuse image by itself; a TransparentColor link made it load a
                            // second, Non-Color copy of the atlas (two images to paint, 2026-11-22)
                            if (target === 'max') conns.push(N('C', [['S', 'OP'], ['L', tx], ['L', mid], ['S', 'TransparentColor']])); }
      matIds.set(k, mid); return mid;
    };
    const M = new THREE.Matrix4(), N3 = new THREE.Matrix3(), v = new THREE.Vector3();
    let tris = 0, skipped = 0, parts = 0, covered = 0;
    const cov = catCoveredBacks();
    const isVis = m => { let vis = m.visible; for (let p = m.parent; p && vis; p = p.parent) if (p !== root && !p.visible) vis = false; return vis; };
    // ---- bones: the coordinates the shown meshes follow that move in the clip ----
    const vcOf = m => {   // vertex -> coordinate its corner follows (welded rooms: corner -> vertex through the index)
      const g = m.geometry, vc = new Int32Array(g.attributes.position.count).fill(-1), WI = g.index ? g.index.array : null;
      (m.userData.cs || []).forEach((c, i0) => { vc[WI ? WI[i0] : i0] = c[3]; });
      return vc;
    };
    const bones = new Map();   // coord -> {id, bind}
    let G0 = null, animInfo = null, trsErr = 0, unskinned = 0;
    const SK = new THREE.Matrix4().makeScale(kU, kU, kU), SKi = new THREE.Matrix4().makeScale(1 / kU, 1 / kU, 1 / kU);
    const par = cur.d.parents || [], visM = meshes.find(m => isVis(m));
    let coords = [];
    if (visM && actor) coords = Array.from({length: Math.min(cur.d.coords || 0, bindNow.length)}, (_, i) => i);
    else if (visM && anim) {
      const used = new Set();
      for (const m of meshes) if (isVis(m) && m.geometry.attributes.position) for (const c of vcOf(m)) if (c >= 0) used.add(c);
      const moves = c => anim.frames.some(F => { const a = F[c], b = anim.bind[c]; for (let q = 0; q < 12; q++) if (Math.abs(a[q] - b[q]) > 1e-4 * (q > 8 ? 100 : 1)) return true; return false; });
      const set = new Set([...used].filter(c => c < anim.bind.length && moves(c)));
      if (set.size) for (const c of [...set]) for (let p = par[c]; p != null && p >= 0 && !set.has(p); p = par[p]) set.add(p);   // + their parents: a hierarchy
      coords = [...set].sort((a, b) => a - b);
    }
    if (coords.length) {
      G0 = new THREE.Matrix4().multiplyMatrices(rootInv, visM.matrixWorld).premultiply(Yup);
      const t = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), e = new THREE.Euler(), R = new THREE.Matrix4();
      // coordinate -> file space (rotation kept, translation in file units), made rigid: the game's fixed-point matrices
      // are up to 1.1e-3 off orthonormal (OBJ_01), which TRS cannot hold; taken parent-relative as they were, the slack
      // compounded down the arm (5 units at the hands in Blender); rigid worlds first keep it at the vertex's own bone
      const t0 = new THREE.Vector3(), q0 = new THREE.Quaternion(), s0 = new THREE.Vector3();
      const X = a => { const W = m4(a, G0).premultiply(SK).multiply(SKi); W.decompose(t0, q0, s0);
        s0.set(...s0.toArray().map(x => Math.abs(x - 1) < 4e-3 ? 1 : x));   // fixed-point length noise, not a scale
        return W.compose(t0, q0, s0); };
      const trs = (Xm, prev) => {   // FBX Lcl T, R (deg, XYZ order = Rz*Ry*Rx, three's 'ZYX'), S; Euler unwrapped against prev
        Xm.decompose(t, q, sc); e.setFromQuaternion(q, 'ZYX');
        let r = [e.x, e.y, e.z].map(x => x * 180 / Math.PI);
        if (prev) r = r.map((x, i) => { while (x - prev[1][i] > 180) x -= 360; while (x - prev[1][i] < -180) x += 360; return x; });
        R.compose(t, q, sc); for (let j = 0; j < 16; j++) trsErr = Math.max(trsErr, Math.abs(R.elements[j] - Xm.elements[j]) / (j >= 12 ? 100 * kU : 1));
        return [t.toArray(), r, sc.toArray()];
      };
      // each bone under its nearest exported ancestor (the model's GsCOORDINATE parents); a parent scaled to nothing
      // on some frame (B/257's parked plate) cannot carry a child: that child hangs under the root
      const cset = new Set(coords), det0 = a => Math.abs(a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6])) < 1e-9;
      const allF = [bindNow, ...anims.flatMap(A => A.frames)];
      const pb = new Map(coords.map(c => { let p = -1; for (let j = par[c]; j != null && j >= 0; j = par[j]) if (cset.has(j)) { p = j; break; }
        if (p >= 0 && allF.some(F => det0(F[p]))) p = -1; return [c, p]; }));
      const loc = (F, c, prev) => { const W = X(F[c]), p = pb.get(c); if (p >= 0) W.premultiply(X(F[p]).invert()); return trs(W, prev); };
      for (const c of coords) bones.set(c, {id: newId(), bind: X(bindNow[c]), rest: loc(bindNow, c, null)});
      for (const c of coords) {
        const b = bones.get(c), aid = newId(), nm = `coord_${c}`, rest = b.rest;
        objects.push(N('NodeAttribute', [['L', aid], ['S', cls(nm, 'NodeAttribute')], ['S', 'LimbNode']], [
          N('Properties70', [], [P('Size', 'double', 'Number', '', ['D', 100 * kU])]), N('TypeFlags', [['S', 'Skeleton']])]));
        objects.push(N('Model', [['L', b.id], ['S', cls(nm, 'Model')], ['S', 'LimbNode']], [N('Version', [['I', 232]]), N('Properties70', [], [
          P('DefaultAttributeIndex', 'int', 'Integer', '', ['I', 0]), P('InheritType', 'enum', '', '', ['I', 1]), P('Lcl Translation', 'Lcl Translation', '', 'A', ...rest[0].map(x => ['D', x])), P('Lcl Rotation', 'Lcl Rotation', '', 'A', ...rest[1].map(x => ['D', x])),
          P('Lcl Scaling', 'Lcl Scaling', '', 'A', ...rest[2].map(x => ['D', x])), P('psxCoord', 'int', 'Integer', 'U', ['I', c])]),
          N('Shading', [['C', 1]]), N('Culling', [['S', 'CullingOff']])]));
        const p = pb.get(c);
        conns.push(N('C', [['S', 'OO'], ['L', aid], ['L', b.id]]), N('C', [['S', 'OO'], ['L', b.id], ['L', p >= 0 ? bones.get(p).id : rootId]]));
      }
      // one take per clip (AnimationStack): Blender makes each an action, 3ds Max offers them in its Take list
      const takes = [];
      for (const A of anims) {
        const stop = BigInt(A.n - 1) * KT, clipName = `clip${A.clip ? A.clip.clip : $('clip').value}`;
        const stk = newId(), lay = newId();
        objects.push(N('AnimationStack', [['L', stk], ['S', cls(actor ? clipName : `${id}|${clipName}`, 'AnimStack')], ['S', '']], [N('Properties70', [], [
          P('LocalStop', 'KTime', 'Time', '', ['L', stop]), P('ReferenceStop', 'KTime', 'Time', '', ['L', stop])])]));
        objects.push(N('AnimationLayer', [['L', lay], ['S', cls('BaseLayer', 'AnimLayer')], ['S', '']], [N('Properties70', [], [])]));
        conns.push(N('C', [['S', 'OO'], ['L', lay], ['L', stk]]));
        const times = Array.from({length: A.n}, (_, f) => BigInt(f) * KT);
        for (const c of coords) {
          const b = bones.get(c);
          let prev = null; const K = A.frames.map(F => (prev = loc(F, c, prev || b.rest)));
          ['Lcl Translation', 'Lcl Rotation', 'Lcl Scaling'].forEach((prop, pi) => {
            const cn = newId();
            objects.push(N('AnimationCurveNode', [['L', cn], ['S', cls('TRS'[pi], 'AnimCurveNode')], ['S', '']], [N('Properties70', [],
              ['X', 'Y', 'Z'].map((ax, j) => P('d|' + ax, 'Number', '', 'A', ['D', K[0][pi][j]])))]));
            conns.push(N('C', [['S', 'OO'], ['L', cn], ['L', lay]]), N('C', [['S', 'OP'], ['L', cn], ['L', b.id], ['S', prop]]));
            ['X', 'Y', 'Z'].forEach((ax, j) => {
              const cv = newId(), vals = Float32Array.from(K, x => x[pi][j]);
              objects.push(N('AnimationCurve', [['L', cv], ['S', cls('', 'AnimCurve')], ['S', '']], [
                N('Default', [['D', vals[0]]]), N('KeyVer', [['I', 4008]]), N('KeyTime', [['l', times]]), N('KeyValueFloat', [['f', vals]]),
                N('KeyAttrFlags', [['i', [8452]]]), N('KeyAttrDataFloat', [['i', [0, 0, 218434821, 0]]]), N('KeyAttrRefCount', [['i', [A.n]]])]));
              conns.push(N('C', [['S', 'OP'], ['L', cv], ['L', cn], ['S', 'd|' + ax]]));
            });
          });
        }
        takes.push({clip: clipName, frames: A.n, stop, mime: A.mime});
      }
      animInfo = {clip: takes.length ? takes[0].clip : null, takes: takes.length, frames: takes.reduce((x, y) => x + y.frames, 0), bones: coords.length,
                  stop: takes.length ? takes[0].stop : 0n, mime: takes.filter(x => x.mime).map(x => x.clip)};
    }
    const poseNodes = [];
    for (const m of meshes) {
      let vis = m.visible; for (let p = m.parent; p && vis; p = p.parent) if (p !== root && !p.visible) vis = false;
      if (!vis) { skipped++; continue; }
      const g = m.geometry, Pa = g.attributes.position; if (!Pa || !Pa.count) continue;
      M.multiplyMatrices(rootInv, m.matrixWorld).premultiply(Yup); N3.getNormalMatrix(M);
      const n = Pa.count, pos0 = new Float64Array(n * 3);
      for (let i = 0; i < n; i++) { v.fromBufferAttribute(Pa, i).applyMatrix4(M).multiplyScalar(kU); pos0[i * 3] = v.x; pos0[i * 3 + 1] = v.y; pos0[i * 3 + 2] = v.z; }
      const I0 = g.index ? Array.from(g.index.array) : Array.from({length: n}, (_, i) => i), nt = I0.length / 3;
      const u = m.userData, both = !!(u.both || !$('cull').checked), base = `part_${parts}` + (u.sec >= 0 ? `_sec${u.sec}` : '') + (u.ot != null ? `_ot${u.ot}` : '');
      const sets = [{pos: pos0, I: I0, ns: 1, name: base, tri: Array.from({length: nt}, (_, t) => t), perm: [0, 1, 2]}];
      if (actor ? !!u.both : catWantBack(u)) {   // characters: only the game's own two-sided parts; backs as geometry (cat_glb.js); catBackPos keeps the triangles the mask does not skip, wound (0, 2, 1)
        const sk = cov.get(m), bk = catBackPos(pos0, I0, kU, sk);   // 1 PSX unit behind covered += bk.skipped;
        if (bk.I.length) sets.push({pos: bk.pos, I: Array.from(bk.I), ns: -1, name: base + '_back', tri: Array.from({length: nt}, (_, t) => t).filter(t => !sk || !sk[t]), perm: [0, 2, 1]});
      }
      const csOf = (tri, perm, t, k) => u.cs ? u.cs[tri[t] * 3 + perm[k]] : null;   // polygon t, loop k -> its corner   // backs as geometry (cat_glb.js)
      for (const {pos, I, ns, name, tri, perm} of sets) {
      const pvi = new Int32Array(I.length);
      for (let t = 0; t < I.length / 3; t++) { pvi[t * 3] = I[t * 3]; pvi[t * 3 + 1] = I[t * 3 + 1]; pvi[t * 3 + 2] = ~I[t * 3 + 2]; }
      const idx = Int32Array.from(I);
      const layers = [], elems = [];
      if (g.attributes.normal) {
        const Na = g.attributes.normal, nor = new Float64Array(I.length * 3);
        I.forEach((k, j) => { v.fromBufferAttribute(Na, k).applyMatrix3(N3).normalize().multiplyScalar(ns); nor[j * 3] = v.x; nor[j * 3 + 1] = v.y; nor[j * 3 + 2] = v.z; });
        elems.push(N('LayerElementNormal', [['I', 0]], [N('Version', [['I', 101]]), N('Name', [['S', '']]),
          N('MappingInformationType', [['S', 'ByPolygonVertex']]), N('ReferenceInformationType', [['S', 'Direct']]), N('Normals', [['d', nor]])]));
        layers.push(['LayerElementNormal', 0]);
      }
      const src = g.userData.col || (g.attributes.color && g.attributes.color.array);
      const npl = I.length / 3, loopC = (t, k) => csOf(tri, perm, t, k);
      if (src) {
        // "PSX": the corner's own rgb / 255 per loop (byte-exact through 8-bit colour attributes); "Display": shown colour
        const raw = new Float64Array(I.length * 4), disp = new Float64Array(n * 4);
        for (let t = 0; t < npl; t++) for (let k = 0; k < 3; k++) {
          const c = loopC(t, k), j = (t * 3 + k) * 4;
          for (let ch = 0; ch < 3; ch++) raw[j + ch] = c ? c[11 + ch] / 255 : 128 / 255;
          raw[j + 3] = 1;
        }
        for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const x = lit ? src[i * 3 + c] : 1; disp[i * 4 + c] = x > 1 ? 1 : x < 0 ? 0 : x; }
        for (let i = 0; i < n; i++) disp[i * 4 + 3] = 1;
        elems.push(N('LayerElementColor', [['I', 0]], [N('Version', [['I', 101]]), N('Name', [['S', 'PSX']]),
          N('MappingInformationType', [['S', 'ByPolygonVertex']]), N('ReferenceInformationType', [['S', 'Direct']]), N('Colors', [['d', raw]])]));
        // 3ds Max: a second colour set makes its FBX importer drop every UV set (UVMap and psxId) -> PSX only
        if (target !== 'max') elems.push(N('LayerElementColor', [['I', 1]], [N('Version', [['I', 101]]), N('Name', [['S', 'Display']]),
          N('MappingInformationType', [['S', 'ByPolygonVertex']]), N('ReferenceInformationType', [['S', 'IndexToDirect']]),
          N('Colors', [['d', disp]]), N('ColorIndex', [['i', idx]])]));
        layers.push(['LayerElementColor', 0]);
      }
      const textured = !!(texId && u.tex && g.attributes.uv);
      if (g.attributes.uv) {
        const ua = g.attributes.uv.array, uv = new Float64Array(n * 2);
        // FBX v runs up from the image's bottom row; the atlas DataTexture has row 0 (top of the PNG) at v = 0
        for (let i = 0; i < n; i++) { uv[i * 2] = ua[i * 2]; uv[i * 2 + 1] = flipY ? ua[i * 2 + 1] : 1 - ua[i * 2 + 1]; }
        elems.push(N('LayerElementUV', [['I', 0]], [N('Version', [['I', 101]]), N('Name', [['S', 'UVMap']]),
          N('MappingInformationType', [['S', 'ByPolygonVertex']]), N('ReferenceInformationType', [['S', 'IndexToDirect']]),
          N('UV', [['d', uv]]), N('UVIndex', [['i', idx]])]));
        layers.push(['LayerElementUV', 0]);
      }
      {   // "psxId": u = the loop's corner in the room file + 1 (back twins negative, faces the viewer made -1e7), v = 0
        const idv = new Float64Array(I.length * 2);
        for (let t = 0; t < npl; t++) for (let k = 0; k < 3; k++) { const c = loopC(t, k); idv[(t * 3 + k) * 2] = c && c.fi != null ? ns * (c.fi + 1) : -1e7; }
        elems.push(N('LayerElementUV', [['I', 1]], [N('Version', [['I', 101]]), N('Name', [['S', 'psxId']]),
          N('MappingInformationType', [['S', 'ByPolygonVertex']]), N('ReferenceInformationType', [['S', 'Direct']]), N('UV', [['d', idv]])]));
      }
      const flOf = t => { const c = loopC(t, 0); return c ? c[14] : (u.tex ? 2 : 0) | (u.lit ? 1 : 0); };
      const fls = [], pmat = new Int32Array(npl);
      for (let t = 0; t < npl; t++) { const fl = flOf(t); let q = fls.indexOf(fl); if (q < 0) { q = fls.length; fls.push(fl); } pmat[t] = q; }
      elems.push(N('LayerElementMaterial', [['I', 0]], [N('Version', [['I', 101]]), N('Name', [['S', '']]),
        N('MappingInformationType', [['S', 'ByPolygon']]), N('ReferenceInformationType', [['S', 'IndexToDirect']]), N('Materials', [['i', pmat]])]));
      layers.push(['LayerElementMaterial', 0]);
      const layer0 = N('Layer', [['I', 0]], [N('Version', [['I', 100]]), ...layers.map(([t, i]) =>
        N('LayerElement', [], [N('Type', [['S', t]]), N('TypedIndex', [['I', i]])]))]);
      const layer1 = [N('Layer', [['I', 1]], [N('Version', [['I', 100]]), ...(src && target !== 'max' ? [N('LayerElement', [], [N('Type', [['S', 'LayerElementColor']]), N('TypedIndex', [['I', 1]])])] : []),
        N('LayerElement', [], [N('Type', [['S', 'LayerElementUV']]), N('TypedIndex', [['I', 1]])])])];
      const gid = newId(), mid = newId();
      objects.push(N('Geometry', [['L', gid], ['S', cls(name, 'Geometry')], ['S', 'Mesh']], [
        N('Vertices', [['d', pos]]), N('PolygonVertexIndex', [['i', pvi]]), N('GeometryVersion', [['I', 124]]), ...elems, layer0, ...layer1]));
      objects.push(N('Model', [['L', mid], ['S', cls(name, 'Model')], ['S', 'Mesh']], [
        N('Version', [['I', 232]]),
        N('Properties70', [], [
          // the FBX SDK (3ds Max) defaults DefaultAttributeIndex to -1 = no attribute, and imports the part as a Dummy
          P('DefaultAttributeIndex', 'int', 'Integer', '', ['I', 0]), P('InheritType', 'enum', '', '', ['I', 1]),
          P('psxBlend', 'int', 'Integer', 'U', ['I', !u.bl || u.bl === 'o' ? -1 : +u.bl]), P('psxLit', 'int', 'Integer', 'U', ['I', u.lit ? 1 : 0]),
          P('psxTextured', 'int', 'Integer', 'U', ['I', u.tex ? 1 : 0]), P('psxDoubleSided', 'int', 'Integer', 'U', ['I', both ? 1 : 0]),
          P('psxOt', 'int', 'Integer', 'U', ['I', u.ot == null ? -1 : u.ot]), P('psxSection', 'int', 'Integer', 'U', ['I', u.sec == null ? -1 : u.sec]),
          P('psxGlow', 'int', 'Integer', 'U', ['I', u.glow ? 1 : 0]), P('psxRoomFill', 'int', 'Integer', 'U', ['I', u.rfill ? 1 : 0]),
          P('psxSolid', 'int', 'Integer', 'U', ['I', u.solid ? 1 : 0]), P('psxBackFace', 'int', 'Integer', 'U', ['I', ns < 0 ? 1 : 0])]),
        N('Culling', [['S', 'CullingOnCCW']])]));
      conns.push(N('C', [['S', 'OO'], ['L', mid], ['L', rootId]]));
      conns.push(N('C', [['S', 'OO'], ['L', gid], ['L', mid]]));
      if (bones.size) {   // skin: each vertex to the coordinate its corner follows (PSX parts are rigid, weight 1); a remodel's
        // welded corner (actormod.js: blocks of 8 from c[16], coordinate + weight) to each of its coordinates, so the editor bends it as the viewer does
        const groups = new Map(), WI = g.index ? g.index.array : null, seen = new Set();
        const add = (co, vi, w) => { if (!bones.has(co) || !(w > 0)) return; const gr = groups.get(co) || groups.set(co, {ix: [], w: []}).get(co); gr.ix.push(vi); gr.w.push(w); };
        (u.cs || []).forEach((c, i0) => { const vi = WI ? WI[i0] : i0; if (seen.has(vi)) return; seen.add(vi);
          let u = 1; for (let q = 16; q + 7 < c.length; q += 8) if (c[q + 1] > 0) {
            // a remodel's shoulder helper (actormod.js amHelperMat) has no bone in the file: its weight goes half to the
            // chest, half to the arm (APPROXIMATE in Blender / Max: the viewer turns that band half way instead)
            const h = c._amH && c[q] >= c._amH.n && c._amH.by[c[q]];
            if (h) { add(h.a, vi, c[q + 1] / 2); add(h.b, vi, c[q + 1] / 2); } else add(c[q], vi, c[q + 1]); u -= c[q + 1]; }
          add(c[3], vi, u); });
        if (groups.size) {
          let same = true; for (let k = 0; k < 16; k++) if (Math.abs(M.elements[k] - G0.elements[k]) > 1e-6) same = false;
          if (!same) unskinned++;
          else {
            const sid = newId();
            objects.push(N('Deformer', [['L', sid], ['S', cls(name, 'Deformer')], ['S', 'Skin']], [N('Version', [['I', 101]]), N('Link_DeformAcuracy', [['D', 50]])]));
            conns.push(N('C', [['S', 'OO'], ['L', sid], ['L', gid]]));
            for (const [c, gr] of groups) {
              const b = bones.get(c), cid = newId(), ix = gr.ix;
              objects.push(N('Deformer', [['L', cid], ['S', cls(`${name}_coord_${c}`, 'SubDeformer')], ['S', 'Cluster']], [
                N('Version', [['I', 100]]), N('UserData', [['S', ''], ['S', '']]), N('Indexes', [['i', ix]]), N('Weights', [['d', Float64Array.from(gr.w)]]),
                N('Transform', [['d', Float64Array.from(b.bind.clone().invert().elements)]]), N('TransformLink', [['d', Float64Array.from(b.bind.elements)]])]));
              conns.push(N('C', [['S', 'OO'], ['L', cid], ['L', sid]]), N('C', [['S', 'OO'], ['L', b.id], ['L', cid]]));
            }
            poseNodes.push(N('PoseNode', [], [N('Node', [['L', mid]]), N('Matrix', [['d', Float64Array.from(new THREE.Matrix4().elements)]])]));
          }
        }
      }
      for (const fl of fls) conns.push(N('C', [['S', 'OO'], ['L', material(!!(texId && (fl & 2) && g.attributes.uv), fl)], ['L', mid]]));
      tris += I.length / 3;
      }
      parts++;
    }
    if (poseNodes.length) {
      for (const b of bones.values()) poseNodes.push(N('PoseNode', [], [N('Node', [['L', b.id]]), N('Matrix', [['d', Float64Array.from(b.bind.elements)]])]));
      objects.push(N('Pose', [['L', newId()], ['S', cls('BindPose', 'Pose')], ['S', 'BindPose']], [
        N('Type', [['S', 'BindPose']]), N('Version', [['I', 100]]), N('NbPoseNodes', [['I', poseNodes.length]]), ...poseNodes]));
    }
    const count = t => objects.filter(o => o[0] === t).length;
    const top = [
      // the FBX SDK (3ds Max, Maya) checks the footer id against the file id / creation time: the fixed trio Blender
      // writes, which matches the fixed footer below (without them 3ds Max imported nothing, 2026-11-08)
      N('FBXHeaderExtension', [], [N('FBXHeaderVersion', [['I', 1003]]), N('FBXVersion', [['I', 7400]]), N('EncryptionType', [['I', 0]]),
        N('CreationTimeStamp', [], [N('Version', [['I', 1000]]), N('Year', [['I', 1970]]), N('Month', [['I', 1]]), N('Day', [['I', 1]]),
          N('Hour', [['I', 10]]), N('Minute', [['I', 0]]), N('Second', [['I', 0]]), N('Millisecond', [['I', 0]])]),
        N('Creator', [['S', 're-tyrant viewer (cat_fbx.js)']])]),
      N('FileId', [['R', new Uint8Array([0x28, 0xb3, 0x2a, 0xeb, 0xb6, 0x24, 0xcc, 0xc2, 0xbf, 0xc8, 0xb0, 0x2a, 0xa9, 0x2b, 0xfc, 0xf1])]]),
      N('CreationTime', [['S', '1970-01-01 10:00:00:000']]),
      N('Creator', [['S', 're-tyrant viewer (cat_fbx.js)']]),
      N('GlobalSettings', [], [N('Version', [['I', 1000]]), N('Properties70', [], [
        P('UpAxis', 'int', 'Integer', '', ['I', 1]), P('UpAxisSign', 'int', 'Integer', '', ['I', 1]),
        P('FrontAxis', 'int', 'Integer', '', ['I', 2]), P('FrontAxisSign', 'int', 'Integer', '', ['I', 1]),
        P('CoordAxis', 'int', 'Integer', '', ['I', 0]), P('CoordAxisSign', 'int', 'Integer', '', ['I', 1]),
        P('OriginalUpAxis', 'int', 'Integer', '', ['I', 1]), P('OriginalUpAxisSign', 'int', 'Integer', '', ['I', 1]),
        P('UnitScaleFactor', 'double', 'Number', '', ['D', ucm]), P('OriginalUnitScaleFactor', 'double', 'Number', '', ['D', ucm]),
        P('TimeMode', 'enum', '', '', ['I', 6]), P('CustomFrameRate', 'double', 'Number', '', ['D', 30]),
        P('TimeSpanStart', 'KTime', 'Time', '', ['L', 0]), P('TimeSpanStop', 'KTime', 'Time', '', ['L', animInfo ? animInfo.stop : 0n])])]),
      N('Documents', [], [N('Count', [['I', 1]]), N('Document', [['L', 1], ['S', ''], ['S', 'Scene']], [N('RootNode', [['L', 0]])])]),
      N('References'),
      N('Definitions', [], [N('Version', [['I', 100]]), N('Count', [['I', objects.length + 1]]),
        N('ObjectType', [['S', 'GlobalSettings']], [N('Count', [['I', 1]])]),
        ...['Model', 'NodeAttribute', 'Geometry', 'Material', 'Texture', 'Video', 'Deformer', 'Pose', 'AnimationStack', 'AnimationLayer', 'AnimationCurveNode', 'AnimationCurve'].filter(count).map(t => N('ObjectType', [['S', t]], [N('Count', [['I', count(t)]])]))]),
      N('Objects', [], objects),
      N('Connections', [], conns)];
    const bytes = fbxFile(top);
    const name = `${id}${suffix}_${target}${actor ? '_rig' : ''}${$('clip').value >= 0 && cur.d.clips.length ? '_clip' + $('clip').value + '_f' + frameNow : ''}.fbx`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], {type: 'application/octet-stream'}));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    const an = animInfo ? {...animInfo, stop: undefined, trsErr, unskinned} : null;
    console.log(`FBX ${name}: ${parts} parts, ${tris} triangles, ${(bytes.length / 1048576).toFixed(1)} MB, ${skipped} hidden left out` +
      (an ? `; ${an.takes} take(s) from ${an.clip}: ${an.frames} frames, ${an.bones} bones, TRS error ${trsErr.toExponential(1)}${unskinned ? `, ${unskinned} parts not skinned (own transform)` : ''}${an.mime.length ? `, MIMe vertex morphs NOT exported (${an.mime.join(' ')})` : ''}` : ''));
    return {name, parts, covered, tris, bytes: bytes.length, skipped, anim: an, data: bytes};
  };
})();
