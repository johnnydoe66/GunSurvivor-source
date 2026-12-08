// NOT THE GAME (option umbLogo "HD Umbrella sign", user 2026-11-02: "recreate the Umbrella logo and inscription, the
// logo should be without circular distortion, nice 8 gon", then "create hd replacement from this" with their picture
// and its mask). The wall sign (texture rect r13432a78bb: ROOM_0_000 church, ROOM_8_000, ROOM_3_0EB) is a 130 x 27 texel
// cut-out at (4, 3) in that rect. umbrella_hd.png is the user's picture cut by the user's mask, emblem and letters each
// fitted uniformly into the game's boxes (emblem x 1..27, letters rows 3..23), K = 4 px per texel, with the game's
// drop shadow (STP texels, alpha 128) at (-2, +3) texels. Made by scratchpad umb_cut.py.
// Unlike the texture pack (whose alpha stays the game's, so the octagon would be clipped back to the round original),
// the picture brings its own alpha: only 0 / 128 / 255, the game's cut-out and STP classes. The room's packed atlas is
// drawn at 4x (or the upscaled atlas's own scale) and the sign box replaced. Off = the game's sign (reloads the room).
const UL = {on: false, img: null, RECT: 'r13432a78bb', OX: 4, OY: 3, W: 130, H: 27, K: 4};
try { UL.on = localStorage.getItem('umbLogo') === '1'; } catch (e) {}
function ulImg() {
  if (!UL.img) UL.img = fetch('umbrella_hd.png?v=1794970030').then(r => r.ok ? r.blob() : null).then(async b => {
    if (!b) return null;
    const bmp = await createImageBitmap(b, {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
    const cx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d', {willReadFrequently: true});
    cx.drawImage(bmp, 0, 0); const d = cx.getImageData(0, 0, bmp.width, bmp.height); bmp.close();
    return {w: d.width, h: d.height, d: d.data};
  }).catch(() => null);
  return UL.img;
}
// room id, packed atlas P, its 1x pixels px1, the atlas made so far (upscaled / texture pack) or null -> texture or null
async function ulTex(id, P, px1, up) {
  if (!UL.on || !P) return null;
  const M = typeof tpMap === 'function' ? await tpMap() : null, L = M && M.rooms && M.rooms[id];
  const e = L && L.find(q => q[0] === UL.RECT); if (!e) return null;
  const im = await ulImg(); if (!im) return null;
  const S = P.S;
  let K = up && up.userData && up.userData.k >= 2 ? up.userData.k : Math.min(UL.K, Math.floor(4096 / S));
  if (K < 2) return null;
  const N = S * K;
  let A;
  if (up && up.userData && up.userData.k === K) A = up.image.data;
  else {   // nearest K x of the 1x atlas
    A = new Uint8Array(N * N * 4); const a32 = new Uint32Array(A.buffer), s32 = new Uint32Array(px1.buffer, px1.byteOffset, S * S);
    for (let y = 0; y < N; y++) { const sr = ((y / K) | 0) * S; for (let x = 0; x < N; x++) a32[y * N + x] = s32[sr + ((x / K) | 0)]; }
  }
  // the sign box in atlas pixels, sampled from the picture (nearest when K is not the picture's 4)
  const bx = (e[1] + UL.OX) * K, by = (e[2] + UL.OY) * K, bw = UL.W * K, bh = UL.H * K, d = im.d;
  for (let y = 0; y < bh; y++) {
    const sy = Math.min(im.h - 1, (y * im.h / bh) | 0), row = (by + y) * N;
    for (let x = 0; x < bw; x++) {
      const sx = Math.min(im.w - 1, (x * im.w / bw) | 0), s = (sy * im.w + sx) * 4, o = (row + bx + x) * 4;
      const a = d[s + 3], al = a >= 192 ? 255 : a >= 64 ? 128 : 0;
      A[o] = al ? d[s] : 0; A[o + 1] = al ? d[s + 1] : 0; A[o + 2] = al ? d[s + 2] : 0; A[o + 3] = al;
    }
  }
  const tx = up && up.userData && up.userData.k === K ? up : new THREE.DataTexture(A, N, N, THREE.RGBAFormat);
  tx.userData = Object.assign({roUp: '', tp: 0}, up ? up.userData : {}, {k: K, ul: true});
  tx.needsUpdate = true;
  console.log('[umbrella sign]', id, 'atlas', N + 'x' + N);
  return tx;
}
if (typeof document !== 'undefined') (f => document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', f) : f())(() => {
  const cb = document.getElementById('umbLogo'); if (!cb) return;
  cb.checked = UL.on;
  cb.addEventListener('change', () => {
    UL.on = cb.checked; try { localStorage.setItem('umbLogo', UL.on ? '1' : '0'); } catch (e) {}
    if (typeof cur !== 'undefined' && cur && cur.kind === 'cat' && cur.d) loadCat(cur.d.id);
  });
});
if (typeof module !== 'undefined') module.exports = {ulTex, UL};
