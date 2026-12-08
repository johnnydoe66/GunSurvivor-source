// BUGS 42 TEST (2026-10-19; NOT THE GAME, a test, off by default). The user asked for two optimisations, tried on one
// room in a controlled way and shown before anything switches:
//  1. weld the room's vertices WITHOUT merging thin or two-sided layers into the room. Here a corner merges with another
//     only when everything it draws with is identical: position, normal, uv, colour, the OT bias (ot class + coincident
//     copy layer) and the mesh bucket (flags / ot / blend). Exact equality, no tolerance: two layers a few units apart, or
//     a coincident copy on its own layer, can never fuse. The picture must not change (checked by a pixel diff).
//  2. a per-room atlas of 1024 or 2048, packed by whole texture rectangles (never by UV islands): per 256 tile the faces'
//     texel boxes are merged while they overlap or touch, and each merged box is copied whole with a 2 texel gutter.
//     Palette-animated tiles go in whole (256 x 256). Vertex colours (the baked lighting) are not in the atlas and are kept.
// The welded copy is a snapshot of the current pose: while the test is on, moving room objects, the env-light colour
// pass and palette animation do not update it. Off puts the room's own geometry and atlas back.
const W42 = {on: false, saved: null, stats: null, tex: null, sheet: null};

let G = 8;   // gutter texels around each rect (W42.gutter overrides); 8 = what MSAA edge pixels reach (2 left 241 px, 4 left 135, 8 = 110 = the same as an unpacked PoT copy)
function w42Pack(rects, W) {
  // shelf packing, tallest first; returns false when it does not fit W x W
  const order = rects.map((r, i) => i).sort((a, b) => (rects[b].h - rects[a].h) || (rects[b].w - rects[a].w));
  let x = 0, y = 0, sh = 0;
  for (const i of order) {
    const r = rects[i], w = r.w + 2 * G, h = r.h + 2 * G;
    if (x + w > W) { x = 0; y += sh; sh = 0; }
    if (y + h > W || w > W) return false;
    r.x = x + G; r.y = y + G; x += w; sh = Math.max(sh, h);
  }
  return true;
}

function w42Atlas() {
  G = W42.gutter || 8;
  const A = cur.d.atlas, cols = A.w / 256, src = cur.tex.image.data;
  const anim = new Set((cur.d.texanim && cur.d.texanim.tiles) || []);
  // texel boxes per tile, from every textured face of every bucket
  const boxes = new Map();
  for (const m of meshes) {
    const cs = m.userData.cs;
    if (!cs) continue;
    for (let f = 0; f + 2 < cs.length; f += 3) {
      const t = cs[f][8];
      if (t < 0) continue;
      let u0 = 1e9, v0 = 1e9, u1 = -1, v1 = -1;
      for (let j = 0; j < 3; j++) { const c = cs[f + j]; u0 = Math.min(u0, c[9]); v0 = Math.min(v0, c[10]); u1 = Math.max(u1, c[9]); v1 = Math.max(v1, c[10]); }
      if (!boxes.has(t)) boxes.set(t, []);
      boxes.get(t).push(anim.has(t) ? [0, 0, 255, 255] : [u0, v0, u1, v1]);
    }
  }
  // merge boxes of a tile while any two overlap or touch (closed intervals, +1 = adjacent texels)
  const rects = [];
  for (const [t, L] of boxes) {
    let R = L.map(b => b.slice());
    for (let changed = true; changed;) {
      changed = false;
      out: for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) {
        const a = R[i], b = R[j];
        if (a[0] <= b[2] + 1 && b[0] <= a[2] + 1 && a[1] <= b[3] + 1 && b[1] <= a[3] + 1) {
          R[i] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
          R.splice(j, 1); changed = true; break out;
        }
      }
    }
    for (const b of R) rects.push({t, u0: b[0], v0: b[1], w: b[2] - b[0] + 1, h: b[3] - b[1] + 1});
  }
  let S = 0;
  for (const s of [1024, 2048, 4096]) if (w42Pack(rects, s)) { S = s; break; }
  if (!S) return null;
  const px = new Uint8Array(S * S * 4);
  for (const r of rects) {
    const tx0 = (r.t % cols) * 256 + r.u0, ty0 = Math.floor(r.t / cols) * 256 + r.v0;
    // gutter = the texels that really surround the box in the source atlas (an edge pixel shaded at its centre under
    // MSAA samples just outside the face's uv box; the original reads the neighbour there, so the copy must too)
    for (let y = -G; y < r.h + G; y++) for (let x = -G; x < r.w + G; x++) {
      const sx = Math.min(A.w - 1, Math.max(0, tx0 + x)), sy = Math.min(A.h - 1, Math.max(0, ty0 + y));
      const si = (sy * A.w + sx) * 4, di = ((r.y + y) * S + r.x + x) * 4;
      px[di] = src[si]; px[di + 1] = src[si + 1]; px[di + 2] = src[si + 2]; px[di + 3] = src[si + 3];
    }
  }
  const tex = new THREE.DataTexture(px, S, S, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter; tex.flipY = false; tex.needsUpdate = true;
  // a texel (tile t, u, v) -> its rect: the boxes of one tile do not overlap, so the first containing one
  const byTile = new Map();
  for (const r of rects) { if (!byTile.has(r.t)) byTile.set(r.t, []); byTile.get(r.t).push(r); }
  const find = (t, u, v) => byTile.get(t).find(r => u >= r.u0 && u < r.u0 + r.w && v >= r.v0 && v < r.v0 + r.h);
  const used = rects.reduce((s, r) => s + r.w * r.h, 0);
  return {tex, S, rects, find, used, oldW: A.w, oldH: A.h, tiles: boxes.size, anim: anim.size};
}

function w42Weld(m, at, noWeld) {
  // one bucket -> indexed geometry; uv remapped into the packed atlas
  const g = m.geometry, cs = m.userData.cs, n = cs.length, P = g.attributes.position.array, N = g.attributes.normal.array;
  // the key takes the baked colours (userData.col), not the drawn ones: with 'lit' off every corner draws white
  const C = g.userData.col, O = g.attributes.otb ? g.attributes.otb.array : null, UV = g.attributes.uv.array;
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const c = cs[i];
    if (c[8] < 0 || !at) { uv[i * 2] = UV[i * 2]; uv[i * 2 + 1] = UV[i * 2 + 1]; continue; }
    const r = at.find(c[8], c[9], c[10]);
    uv[i * 2] = (r.x + c[9] - r.u0 + 0.5) / at.S; uv[i * 2 + 1] = (r.y + c[10] - r.v0 + 0.5) / at.S;
  }
  const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer), bits = v => (f32[0] = v, u32[0]);
  const map = new Map(), idx = new Uint32Array(n), keep = [];
  for (let i = 0; i < n; i++) {
    const k = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2], N[i * 3], N[i * 3 + 1], N[i * 3 + 2], uv[i * 2], uv[i * 2 + 1],
      C[i * 3], C[i * 3 + 1], C[i * 3 + 2], O ? O[i] : 0].map(bits).join(',');
    let j = noWeld ? undefined : map.get(k);
    if (j === undefined) { j = keep.length; map.set(k, j); keep.push(i); }
    idx[i] = j;
  }
  const v = keep.length, ng = new THREE.BufferGeometry();
  const pick = (arr, w) => { const o = new Float32Array(v * w); keep.forEach((i, j) => { for (let q = 0; q < w; q++) o[j * w + q] = arr[i * w + q]; }); return o; };
  ng.setAttribute('position', new THREE.BufferAttribute(pick(P, 3), 3));
  ng.setAttribute('normal', new THREE.BufferAttribute(pick(N, 3), 3));
  ng.setAttribute('uv', new THREE.BufferAttribute(pick(uv, 2), 2));
  ng.setAttribute('color', new THREE.BufferAttribute(pick(g.attributes.color.array, 3), 3));
  if (O) ng.setAttribute('otb', new THREE.BufferAttribute(pick(O, 1), 1));
  ng.setIndex(new THREE.BufferAttribute(idx, 1));
  const lay = g.userData.lay;
  ng.userData = {col: pick(C, 3), pcol: pick(g.userData.pcol, 3), lay: lay ? pick(lay, 1) : null, w42: true};
  return {ng, before: n, after: v};
}

function w42Snap() {
  // the frame as drawn now, as RGBA bytes
  const cv = renderer.domElement, c2 = document.createElement('canvas');
  renderer.render(scene, camera);
  c2.width = cv.width; c2.height = cv.height; c2.getContext('2d').drawImage(cv, 0, 0);
  return c2.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
}

function w42Reapply() {
  if (!W42.on || !W42.saved) return;
  for (const s of W42.saved) {
    const m = s.m;
    if (m.material && m.material.map) { m.material.map = W42.tex; m.material.needsUpdate = true; }
    if (m.userData.twin) { m.userData.twin.geometry = m.geometry; const tm = m.userData.twin.material; if (tm && tm.map) { tm.map = W42.tex; tm.needsUpdate = true; } }
  }
}

function w42Set(on) {
  if (on === W42.on) return W42.stats;
  if (!on) {
    for (const s of W42.saved || []) { s.m.geometry.dispose(); s.m.geometry = s.g; if (s.m.userData.twin) s.m.userData.twin.geometry = s.g; }
    W42.on = false; W42.saved = null;
    catApplyToggles();
    return W42.stats;
  }
  if (!cur || cur.kind !== 'cat' || !meshes.length) return null;
  const before = w42Snap();
  const at = W42.noAtlas ? null : w42Atlas();       // W42.noAtlas / W42.noWeld split the two for testing
  W42.saved = []; let vb = 0, va = 0, tris = 0;
  for (const m of meshes) {
    if (!m.userData.cs) continue;
    const w = w42Weld(m, at, W42.noWeld);
    W42.saved.push({m, g: m.geometry});
    m.geometry = w.ng; vb += w.before; va += w.after; tris += w.before / 3;
  }
  W42.on = true; W42.tex = at ? at.tex : cur.tex;
  catApplyToggles();
  const after = w42Snap();
  let diff = 0, maxd = 0;
  for (let i = 0; i < before.length; i += 4) {
    const d = Math.abs(before[i] - after[i]) + Math.abs(before[i + 1] - after[i + 1]) + Math.abs(before[i + 2] - after[i + 2]);
    if (d) { diff++; maxd = Math.max(maxd, d); }
  }
  W42.at = at;
  W42.stats = {room: cur.d.id, tris, vertsBefore: vb, vertsAfter: va, saved: +(100 * (1 - va / vb)).toFixed(1),
    atlas: at ? {size: at.S, rects: at.rects.length, tiles: at.tiles, animTiles: at.anim, usedTexels: at.used,
      fill: +(100 * at.used / (at.S * at.S)).toFixed(1), old: at.oldW + 'x' + at.oldH,
      bytesOld: at.oldW * at.oldH * 4, bytesNew: at.S * at.S * 4} : null,
    pixelsChanged: diff, maxDiff: maxd, of: before.length / 4};
  const el = document.getElementById('w42Info');
  if (el) el.textContent = `verts ${vb} -> ${va} (-${W42.stats.saved}%), atlas ${at ? at.oldW + 'x' + at.oldH + ' -> ' + at.S + '^2' : 'kept'}, pixels changed ${diff}`;
  return W42.stats;
}

// the packed atlas as a PNG, plus a sheet with every rectangle outlined (for the user to check)
function w42AtlasPng(outline) {
  const at = W42.at; if (!at) return null;
  const c = document.createElement('canvas'); c.width = at.S; c.height = at.S;
  const x = c.getContext('2d'), im = x.createImageData(at.S, at.S);
  const d = at.tex.image.data;
  for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; im.data[i] = d[i]; im.data[i + 1] = d[i + 1]; im.data[i + 2] = d[i + 2]; im.data[i + 3] = a ? 255 : 0; }
  x.fillStyle = '#202020'; x.fillRect(0, 0, at.S, at.S);
  const t = document.createElement('canvas'); t.width = at.S; t.height = at.S; t.getContext('2d').putImageData(im, 0, 0); x.drawImage(t, 0, 0);
  if (outline) { x.strokeStyle = 'rgba(0,255,120,0.9)'; x.lineWidth = 1; for (const r of at.rects) x.strokeRect(r.x - 0.5, r.y - 0.5, r.w + 1, r.h + 1); }
  return c.toDataURL('image/png');
}

(function w42Init() {
  const go = () => {
    const cb = document.getElementById('w42On'); if (!cb) return;
    cb.checked = false;
    cb.addEventListener('change', () => { const s = w42Set(cb.checked); if (s) console.log('BUGS 42 test', s); });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
})();
