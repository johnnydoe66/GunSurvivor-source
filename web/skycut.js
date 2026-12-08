// NOT THE GAME (option skyCut "backdrop cut-outs", F10 Lighting and effects, default on; user 2026-11-12 on 2/000 Mansion:
// "picture of the mansion is too bright against dark sky, do a cutout").
// What it is (measured ROOM_2_000): the mansion is one painted backdrop, tile 20 (page 15 CLUT 560,480), 12 faces on a
// quad at x -32000 (y -1500..14500, z -21000..6000), uv 0-255 x 0-158. Its sky is flat (8,8,8) texels: 3054 of the 3072
// texels of rows 0-11 and every texel of u 0-34 v 20-109. Drawn with the room's vertex colours it shows as a grey
// rectangle against the black clear colour wherever the free camera sees past the room.
// What this does: per listed backdrop tile, the sky texels are flood-filled (4-connected, exact sky colour) from the
// face's top edge and its left / right edges above the wall line, and set to alpha 0 IN THE ATLAS: the room material's
// alphaTest (0.01) drops them, the black clear colour shows through, the mansion keeps its outline. Dark texels inside
// the mansion (windows, (8,8,8) in places) are enclosed by the walls, so the fill never reaches them; the ground strip
// below the wall is never seeded. Re-applied after every game VRAM write (gamevm.js), like ceilgrey.js.
// Off: the saved texels go back (exactly the game).
// A second kind of entry, seed + maxL: a painted opening. Flood fill from the seed texel over texels darker than maxL
// (mean of r,g,b), inside box; the lighter rim stays. Used for 3/33A (user 2026-11-13: "create fake tunnel up with ladder
// going into darkness, create mask for dark opening ... so that we don't have to cut original geometry"): the ceiling
// hole painted in tile 15 (page 14 CLUT 352,481, u 70-124 v 63-126, both channel ends use it) opens onto the shafts
// tools/sewer33afill.py adds above it.
const SKY_CUT = {
  ROOM_2_000: [{page: 15, bpp: 0, cx: 560, cy: 480, box: [0, 0, 255, 158], sky: [8, 8, 8], seedV: 110}],
  ROOM_3_33A: [{page: 14, bpp: 0, cx: 352, cy: 481, box: [64, 56, 126, 127], seed: [97, 100], maxL: 13}]};
const SC = {plans: {}, saved: null, id: null};
function scOn() { const e = typeof document !== 'undefined' && document.getElementById('skyCut'); return e ? e.checked : true; }
// the room's plan: atlas texel offsets (/4) to clear, or null
function scPlan(d, px) {
  const L = SKY_CUT[d.id], A = d.atlas; if (!L || !A || !A.tiles) return null;
  const cols = A.w / 256, out = [];
  A.tiles.forEach((t, ti) => {
    for (const e of L) {
      if (t.page !== e.page || t.bpp !== e.bpp || t.cx !== e.cx || t.cy !== e.cy) continue;
      const ox = (ti % cols) * 256, oy = Math.floor(ti / cols) * 256, [u0, v0, u1, v1] = e.box;
      const at = (u, v) => (oy + v) * A.w + ox + u;
      const isSky = e.seed ? (i => px[i * 4 + 3] && (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3 < e.maxL)
        : (i => px[i * 4 + 3] && px[i * 4] === e.sky[0] && px[i * 4 + 1] === e.sky[1] && px[i * 4 + 2] === e.sky[2]);
      const seen = new Uint8Array((u1 - u0 + 1) * (v1 - v0 + 1)), st = [];
      const push = (u, v) => { const k = (v - v0) * (u1 - u0 + 1) + u - u0; if (seen[k]) return; seen[k] = 1; if (isSky(at(u, v))) st.push(u, v); };
      if (e.seed) push(e.seed[0], e.seed[1]);
      else {
        for (let u = u0; u <= u1; u++) push(u, v0);
        for (let v = v0; v < Math.min(v1, v0 + e.seedV); v++) { push(u0, v); push(u1, v); }
      }
      while (st.length) {
        const v = st.pop(), u = st.pop(); out.push(at(u, v));
        if (u > u0) push(u - 1, v); if (u < u1) push(u + 1, v); if (v > v0) push(u, v - 1); if (v < v1) push(u, v + 1);
      }
    }
  });
  return out.length ? out : null;
}
function scApply() {
  if (typeof cur === 'undefined' || !cur || cur.kind !== 'cat' || !cur.d || !SKY_CUT[cur.d.id]) return;
  const tx = cur.srcTex || cur.tex; if (!tx || !tx.image || !tx.image.data) return;
  const px = tx.image.data, id = cur.d.id;
  if (SC.id !== id || SC.px !== px) { SC.id = id; SC.px = px; SC.saved = new Map(); }
  if (!(id in SC.plans)) {
    for (const [i, a] of SC.saved) px[i * 4 + 3] = a;   // plan on the original texels
    SC.saved.clear();
    try { SC.plans[id] = scPlan(cur.d, px); } catch (e) { SC.plans[id] = null; console.warn('skyCut', e); }
  }
  const plan = SC.plans[id]; if (!plan) return;
  let n = 0;
  if (scOn()) { for (const i of plan) if (px[i * 4 + 3]) { if (!SC.saved.has(i)) SC.saved.set(i, px[i * 4 + 3]); px[i * 4 + 3] = 0; n++; } }
  else { for (const [i, a] of SC.saved) { px[i * 4 + 3] = a; n++; } SC.saved.clear(); }
  if (n) tx.needsUpdate = true;
  SC.n = plan.length;
}
if (typeof document !== 'undefined') {
  const e = document.getElementById('skyCut');
  if (e) { try { const v = localStorage.getItem('skyCut'); if (v !== null) e.checked = v === '1'; } catch (x) {}
    e.addEventListener('change', () => { try { localStorage.setItem('skyCut', e.checked ? '1' : '0'); } catch (x) {} scApply(); }); }
}
if (typeof module !== 'undefined') module.exports = {scPlan, SKY_CUT};
