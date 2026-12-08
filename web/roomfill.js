// NOT THE GAME (option roomFill "fill room holes", default on; user 2026-11-02: "fill in the missing section of the wall
// with the same brick texture wall to seamlessly continue the wall"). Some rooms were modelled only as far as the game's
// fixed cameras could see: 7/0 (ROOM_7_0E2) has no brick wall above the plaster wall between z -4000 and 5000 (the disc's
// HMD holds 445 + 498 triangles, all exported; none there), so the free / first-person camera looked through it.
// mods/roomfill/<ROOM>.json (tools/roomfill.js build) adds our own quads that reference the game's texture by tile / texel
// (no pixels are shipped): {id, hide: [game triangle index], faces: [{what, tile, fl, coord, q: [[x, y, z, u, v, r, g, b] x 4]}]}, q in the HMD's
// quad order v0..v3, emitted as the exporter does: (v0, v2, v1), (v1, v2, v3). loadCat (catalog_view.js) appends them to
// meta.corners after catPatch, in every view mode incl. game mode and the optimised-rooms mod (tile / texel are the
// source layout, roUv packs them), so lighting, shadows and Steam Audio see the same room. They draw in their own
// buckets (userData.rfill), so the option shows / hides them at once; turned off, outside game mode the room reloads
// without them (exactly the game); in game mode they are hidden now and left out from the next room load.
const RF = {index: null, files: {}};
const rfOn = () => { const e = typeof document !== 'undefined' && document.getElementById('roomFill'); return e ? e.checked : true; };
const rfIndex = typeof window === 'undefined' ? Promise.resolve({}) :
  fetch('mods/roomfill/index.json', {cache: 'no-store'}).then(r => r.ok ? r.json() : {}).catch(() => ({})).then(j => (RF.index = j));
// the fill for room id, or null (option off / room not listed)
async function rfGet(id) {
  if (!rfOn()) return null;
  const ix = await rfIndex; if (!ix || !ix[id]) return null;
  if (!RF.files[id]) RF.files[id] = fetch(`mods/roomfill/${id}.json`, {cache: 'no-store'}).then(r => r.ok ? r.json() : null).catch(() => null)
    .then(async F => { if (F && F.paint && F.paint.length) try { F._paint = await Promise.all(F.paint.map(rfDecode)); } catch (e) { console.warn('roomfill paint', e); }
      if (F && F.lightmap && F.lightmap.png) try { F._lm = await rfLightmapTex(F.lightmap); } catch (e) { console.warn('roomfill lightmap', e); }
      return F; });
  return RF.files[id];
}
// F.paint: [{tile, u, v, w, h, png}] our own texels (user 2026-11-11, 0/03C book covers) written into texels of the atlas
// that no game face samples, after the load and after every VRAM write (gamevm.js gvmVram); faces using them carry
// "alt" {tile, uv x 4}: their uv for the optimised-rooms packed atlas, which has no rect for unused texels
async function rfDecode(P) {
  // P.from: {model, x, y, w}: copy the texels from another game model's atlas (its <model>.bin, atlas width w) instead of a
  // shipped picture (user 2026-11-30: 2/261 pipe ladders wear the transition ladder DOOR_55's metal rail texture)
  if (P.from) {
    const F = P.from, buf = new Uint8Array(await (await fetch(`models/${F.model}.bin`)).arrayBuffer());
    const px = new Uint8ClampedArray(P.w * P.h * 4);
    for (let y = 0; y < P.h; y++) px.set(buf.subarray(((F.y + y) * F.w + F.x) * 4, ((F.y + y) * F.w + F.x + P.w) * 4), y * P.w * 4);
    return Object.assign({}, P, {px});
  }
  const b = await (await fetch('data:image/png;base64,' + P.png)).blob(), im = await createImageBitmap(b);
  const cv = document.createElement('canvas'); cv.width = P.w; cv.height = P.h;
  const cx = cv.getContext('2d'); cx.drawImage(im, 0, 0);
  return Object.assign({}, P, {px: cx.getImageData(0, 0, P.w, P.h).data, png: undefined});
}
// P.packed: the texels lie in game texels the optimised rooms' packed atlas also holds (3/33A: over the game ladder's
// own, which the 3D ladder hides), so they are written there too, through the source-layout stand-in (roomopt.js
// roSrcTex re-packs on needsUpdate). P.orig keeps the game's texels: rfPaintApply(false) (option off) puts them back.
function rfPaintApply(on = true) {
  if (typeof cur === 'undefined' || !cur || cur.kind !== 'cat' || !cur.d || (on && !rfOn())) return 0;
  const A = cur.d.atlas, F = cur.d._rfill; if (!A || !F || !F._paint) return 0;
  const tx = cur.srcTex || cur.tex; if (!tx || !tx.image) return 0;
  const D = tx.image.data, cols = A.w / 256; let n = 0;
  for (const P of F._paint) {
    if (A.packed && !P.packed) continue;
    const ox = (P.tile % cols) * 256 + P.u, oy = Math.floor(P.tile / cols) * 256 + P.v;
    if (!P.orig) { P.orig = new Uint8Array(P.w * P.h * 4); for (let y = 0; y < P.h; y++) P.orig.set(D.subarray(((oy + y) * A.w + ox) * 4, ((oy + y) * A.w + ox + P.w) * 4), y * P.w * 4); }
    if (!on) { for (let y = 0; y < P.h; y++) D.set(P.orig.subarray(y * P.w * 4, (y + 1) * P.w * 4), ((oy + y) * A.w + ox) * 4); n++; continue; }
    for (let y = 0; y < P.h; y++) for (let x = 0; x < P.w; x++) {
      const s = (y * P.w + x) * 4, d = ((oy + y) * A.w + ox + x) * 4;
      // P.cut: our transparent texels cut the game's away (atlas alpha 0 = PSX colour 0, discarded); C_37C ceiling glows
      // faded round (user 2026-11-25 "fix square light textures, leave round light halo")
      if (!P.px[s + 3]) { if (P.cut) D[d] = D[d + 1] = D[d + 2] = D[d + 3] = 0; continue; }
      // P.stp: our texels carry the STP bit (atlas alpha 128), so a semi-transparent fill face blends them (C_37C glows
      // additive, user 2026-11-25 "make those glows additive")
      D[d] = P.px[s]; D[d + 1] = P.px[s + 1]; D[d + 2] = P.px[s + 2]; D[d + 3] = P.stp ? 128 : 255;
    }
    n++;
  }
  if (n) tx.needsUpdate = true;
  return n;
}
// F.lightmap: {w, h, png, tris: [{t, uv: [[u, v] x 3]}]} (user 2026-11-11, 0/03C ceiling: "in game engines the lighting
// is usually baked with light maps that are put over the existing geometry", "light maps require a second UV set"). The
// game's own triangles t keep their geometry and texture; each corner gets a second uv (corner .lm) into this RGB map,
// and catalog_view.js SEAM_BLEND draws them with the map (bilinear) in place of their vertex colour, byte 0x80 = 1.0.
const RLM_U = {value: null};   // the loaded room's lightmap (shader uniform rlmTex)
async function rfLightmapTex(L) {
  const im = await createImageBitmap(await (await fetch('data:image/png;base64,' + L.png)).blob());
  const cv = document.createElement('canvas'); cv.width = L.w; cv.height = L.h; cv.getContext('2d').drawImage(im, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.flipY = false; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
// NOT THE GAME: F.floorClip [{clip, coords, y, what}] - baked clip frames that sink a coordinate below the floor are lifted
// until its lowest corner touches y (3/269 one-shot STG3_269_3: both falling doors end 131..262 under the floor at 0, user
// 2026-11-30 "the doors should fall onto floor, fix door-floor contact level"). Written into the model's bin in place
// (every reader takes its frames from cur.bin); idempotent, so a cached bin patched twice stays the same.
function rfClipPatch(meta, bin, F) {
  if (!F || !F.floorClip || !bin || !meta.clips) return;
  for (const E of F.floorClip) {
    const c = meta.clips[E.clip]; if (!c || !c.frames) continue;
    const W = new Float32Array(bin, c.off, c.frames * c.n * 12); let moved = 0, most = 0;
    for (const k of E.coords) {
      const P = meta.corners.filter(q => q[3] === k && !q.rf);
      for (let f = 0; f < c.frames; f++) {
        const o = (f * c.n + k) * 12; let my = -Infinity;
        for (const p of P) my = Math.max(my, W[o + 3] * p[0] + W[o + 4] * p[1] + W[o + 5] * p[2] + W[o + 10]);
        if (my > E.y + 0.5) { W[o + 10] -= my - E.y; moved++; most = Math.max(most, my - E.y); }
      }
    }
    if (meta.patchNote) meta.patchNote.push(`floorClip clip ${E.clip} coords ${E.coords}: ${moved} frames lifted, up to ${Math.round(most)} (NOT THE GAME)`);
  }
}
// append the fill's corners to meta.corners; each corner array is tagged .rf so loadCat buckets it apart
function rfPatch(meta, F, bin) {
  if (F && bin) rfClipPatch(meta, bin, F);
  if (!F || !F.faces || !meta.corners) return 0;
  const C = meta.corners, n0 = C.length, packed = !!(meta.atlas && meta.atlas.packed);
  meta._rfill = F;
  for (const P of F.faces) {
    const al = packed && P.alt;   // painted texels missing from the packed atlas: the face's own fallback uv
    const c = i => { const q = P.q[i], a = [q[0], q[1], q[2], P.coord, 0, 0, 0, P.coord, al ? al.tile : P.tile, al ? al.uv[i][0] : q[3], al ? al.uv[i][1] : q[4], q[5], q[6], q[7], P.fl, -1]; a.rf = 1; a.rfi = F.faces.indexOf(P); if (P.solid) a.sd = 1; if (P.water) a.wb = 1; if (P.depth) a.dz = 1; return a; };   // P.depth: an ot 2 fill face depth-tested like the room OT (catalog_view.js otlSweep; tools/upperfloor.py)   // P.water: water faces get a bucket of their own (waterfx.js needs a water-only mesh; tools/waterbucket.py)
    if (P.q.length === 3) C.push(c(0), c(1), c(2));   // a triangle in the game's own corner order and facing (tools/upperfloor.py)
    else C.push(c(0), c(2), c(1), c(1), c(2), c(3));
  }
  // F.hide: game triangles (file triangle index = file corner / 3) our quads replace, e.g. 8/2's flat bottle pictures
  // under the 3D bottles; collapsed to a point (indices stay, so every per-corner table still lines up)
  let nh = 0, nl = 0, nu = 0;
  const byFi = new Map(); if ((F.hide && F.hide.length) || F.lightmap || F.uvfix) C.forEach((c, k) => { if (c.fi !== undefined) byFi.set(c.fi, k); });
  if (F.lightmap && F._lm) {
    for (const e of F.lightmap.tris) for (let j = 0; j < 3; j++) { const k = byFi.get(3 * e.t + j); if (k !== undefined) { C[k].lm = e.uv[j]; nl++; } }
    RLM_U.value = F._lm;
  }
  // F.uvfix: [{c: file corner, uv: [u, v]}] game corners whose texel uv the game has off by one (0/03C floor: "the tiles
  // don't match"); only the uv changes, so the triangle set, AO and every per-corner table stay as they are
  // e.rgb: [r, g, b] its vertex colour (0/0FF bookcase back panel); e.p: [x, y, z] file coords moves the corner too (0/0A4 windows to mid wall depth, user 2026-11-11); the triangle set
  // stays, so per-corner tables still line up
  if (F.uvfix) for (const e of F.uvfix) { const k = byFi.get(e.c); if (k !== undefined) { if (e.uv) { C[k][9] = e.uv[0]; C[k][10] = e.uv[1]; } if (e.p) { rfKeep(C[k]); C[k][0] = e.p[0]; C[k][1] = e.p[1]; C[k][2] = e.p[2]; C[k].rfc = e.p.slice(); } if (e.rgb) { C[k][11] = e.rgb[0]; C[k][12] = e.rgb[1]; C[k][13] = e.rgb[2]; } nu++; } }
  if (F.hide && F.hide.length) {
    for (const t of F.hide) {
      const k0 = byFi.get(3 * t); if (k0 === undefined) continue;
      for (let k = 1; k < 3; k++) { const kk = byFi.get(3 * t + k); if (kk !== undefined) { rfKeep(C[kk]); C[kk][0] = C[k0][0]; C[kk][1] = C[k0][1]; C[kk][2] = C[k0][2]; C[kk].rfc = [C[k0][0], C[k0][1], C[k0][2]]; } }
      nh++;
    }
  }
  (meta.patchNote = meta.patchNote || []).push(`room fill: ${F.faces.length} quads, corners ${n0}-${C.length - 1}, ${nh} game triangles hidden` +
    (nl ? `, lightmap ${F.lightmap.w} x ${F.lightmap.h} over ${nl / 3} game triangles` : '') + (nu ? `, ${nu} game corners fixed (uv/position)` : '') + ' (NOT THE GAME, mods/roomfill)');
  meta.rfill = {n0, n: C.length - n0};
  return C.length - n0;
}
// a game corner the fill moved (F.hide collapses the triangles our faces replace, F.uvfix e.p moves corners): .rfo = the
// game's own position, .rfc = ours, so the option can put the game's geometry back at once in game mode (user 2026-11-24:
// "fill room holes off deletes the meshes that were not holes": the 3/0EB desk lamp and desk top, church room furniture,
// stayed collapsed with their replacements hidden until the next room load)
function rfKeep(c) { if (!c.rfo) c.rfo = [c[0], c[1], c[2]]; }
function rfShow(on) {
  if (typeof meshes === 'undefined') return 0;
  let n = 0, nc = 0;
  for (const m of meshes) {
    if (m.userData && m.userData.rfill) { m.visible = on; n++; }
    const cs = m.userData && m.userData.cs; if (!cs) continue;
    for (const c of cs) if (c.rfo) { const q = on ? c.rfc : c.rfo; if (q) { c[0] = q[0]; c[1] = q[1]; c[2] = q[2]; nc++; } }
  }
  if (nc && typeof catShowFrame === 'function' && typeof cur !== 'undefined' && cur && cur.kind === 'cat') catShowFrame();   // re-pose from the corners
  return n + nc;
}
if (typeof document !== 'undefined') {
  const e = document.getElementById('roomFill');
  if (e) { try { const v = localStorage.getItem('roomFill'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', async () => {
      try { localStorage.setItem('roomFill', e.checked ? '1' : '0'); } catch (x) {}
      const has = rfShow(e.checked);
      rfPaintApply(e.checked);   // our texels off / back on with the faces (game mode keeps the room loaded)
      if (typeof cur === 'undefined' || !cur || cur.kind !== 'cat' || !cur.d) return;
      const game = typeof GVM !== 'undefined' && GVM.on;
      // outside game mode: reload, so the room is exactly the game's (off) or gets its fill (on); in game mode the
      // meshes are only shown / hidden, and a room loaded with the option off gets its fill at the next load
      if (!game && (has || (e.checked && (await rfIndex)[cur.d.id]))) loadCat(cur.d.id);
    }); }
}
if (typeof module !== 'undefined') module.exports = {rfPatch, rfPaintApply, RLM_U};
