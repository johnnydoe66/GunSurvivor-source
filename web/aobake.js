// aobake.js - baked room AO (NOT THE GAME; user 2026-11-02: "what if I could adjust AO shader in each room and press bake
// to create an AO overlay map for it?", "not png, something more light", "indexed colors maybe?", "the baked maps will be
// saved on pc", "can you bake ao right from adjusted shader"). Tune the room AO sliders (aoroom.js) in a room, press "bake
// AO for this room": the live AO pass's own test (its kernel, radius, contrast, strength) is run in world space over the
// room copy (fps.js envShadowRoom, the triangles the live AO and the lamp shadows use) by
// aobake_w.js in 3 workers, into an atlas with one chart per triangle, and saved to disk as mods/roomao/<ROOM>.rao
// (viewer: serve.py into viewer/mods/roomao/; app: server.c into data\mods\roomao\). A baked room then draws that map
// over the room in one multiply pass (the live AO's apply recipe) instead of the screen-space AO, with the settings it
// was baked with; moving a slider there previews live again until the next bake.
//
// The chart layout comes from the triangle list alone: per triangle its longest edge on x, the rest from the edge lengths
// (never the position, so a door or a moving room object keeps its chart), shelf-packed at the texel size that fills
// 1024 x 1024. The same code lays it out again on load; a hash of the edge lengths and texture uvs says whether the file
// still fits the room (options like 3D candles or hole fills change the triangles: then the live AO is used).
//
// .rao file (little endian): 'RAO1', u16 version 1, u16 W, u16 H, u16 levels (16), u32 hash, u32 triangles, f32 units per
// texel, u16 json length, json (the settings: rad, pow, str, samp, rays, date), levels bytes palette (grey 0..255, the
// room's own 16 levels by k-means over its texels), then the indices at 4 bits a texel (low nibble first), deflate-raw.
const AOB = {cache: new Map(), id: '', live: false, busy: false, geo: null, lay: null, info: '', VER: 1, LEVELS: 16, AW: 1024};
(function () {
  const el = document.getElementById('aoBaked');
  if (!el) return;
  try { const v = localStorage.getItem('aoBaked'); if (v !== null) el.checked = v === '1'; } catch (e) {}
  el.addEventListener('change', () => { try { localStorage.setItem('aoBaked', el.checked ? '1' : '0'); } catch (e) {} aoBakeShow(); });
  // a slider moved in a baked room: preview live until the next bake (the bake keeps its own settings)
  for (const id of ['aoStr', 'aoRad', 'aoPow', 'aoSamp']) {
    const s = document.getElementById(id);
    if (s) s.addEventListener(s.tagName === 'SELECT' ? 'change' : 'input', () => { const e = AOB.cache.get(AOB.id); if (e && e.state === 'ok') { AOB.live = true; aoBakeShow(); } });
  }
  const b = document.getElementById('aoBake'); if (b) b.addEventListener('click', () => aoBakeRun());
})();

function aoBakeShow(t) {
  if (t !== undefined) AOB.info = t;
  const el = document.getElementById('aoBakeInfo'); if (!el) return;
  const e = AOB.cache.get(AOB.id);
  let s = AOB.info;
  if (!s) s = !e || e.state === 'loading' ? '' : e.state === 'none' ? 'not baked (live AO)' : e.state === 'stale' ? 'bake out of date: the room changed (live AO)' :
    e.state === 'bad' ? 'bake unreadable (live AO)' : AOB.live ? 'live preview: bake to keep' :
    `baked ${(e.bytes / 1024).toFixed(1)} KB, ${e.W} x ${e.H}` + (document.getElementById('aoBaked') && !document.getElementById('aoBaked').checked ? ' (off)' : '');
  el.textContent = s;
}

function aoHash(h, v) { h ^= v & 0xffff; h = Math.imul(h, 16777619); h ^= v >>> 16; return Math.imul(h, 16777619) >>> 0; }

// the chart of every triangle and the atlas uv of its corners (aouv), from edge lengths and texture uv only
function aoBakeLayout(geo, W) {
  const P = geo.attributes.position.array, UV = geo.attributes.uv.array, n = P.length / 9;
  const A = new Uint8Array(n), Ln = new Float32Array(n), Xc = new Float32Array(n), Hh = new Float32Array(n);
  let h = 2166136261, area = 0;
  const len = (o, a, b) => Math.round(Math.hypot(P[o + b * 3] - P[o + a * 3], P[o + b * 3 + 1] - P[o + a * 3 + 1], P[o + b * 3 + 2] - P[o + a * 3 + 2]) * 4) / 4;
  for (let t = 0; t < n; t++) {
    const o = t * 9, e = [len(o, 0, 1), len(o, 1, 2), len(o, 2, 0)];
    const a = e[0] >= e[1] && e[0] >= e[2] ? 0 : e[1] >= e[2] ? 1 : 2;   // base = edge a: corners a, a+1, apex a+2
    const L = e[a], ac = e[(a + 2) % 3], bc = e[(a + 1) % 3];
    const xc = L > 0 ? (ac * ac - bc * bc + L * L) / (2 * L) : 0;
    A[t] = a; Ln[t] = L; Xc[t] = Math.min(L, Math.max(0, xc)); Hh[t] = Math.sqrt(Math.max(0, ac * ac - xc * xc));
    for (const v of e) h = aoHash(h, Math.round(v * 4));
    for (let k = 0; k < 6; k++) h = aoHash(h, Math.round(UV[t * 6 + k] * 8192));
    area += (L + 2) * (Hh[t] + 2);
  }
  // texel size: start from the area, grow until the shelves fit W x W
  const ord = Array.from({length: n}, (_, i) => i);
  let d = Math.max(4, Math.sqrt(area / (W * W * 0.55))), pk = null;
  for (let it = 0; it < 40; it++) {
    const cw = new Uint16Array(n), ch = new Uint16Array(n);
    for (let t = 0; t < n; t++) { cw[t] = Math.ceil(Ln[t] / d) + 2; ch[t] = Math.ceil(Hh[t] / d) + 2; }
    ord.sort((a, b) => ch[b] - ch[a] || cw[b] - cw[a] || a - b);
    const gx = new Uint16Array(n), gy = new Uint16Array(n);
    let x = 0, y = 0, row = 0, ok = true;
    for (const t of ord) {
      if (x + cw[t] > W) { x = 0; y += row; row = 0; }
      if (cw[t] > W) { ok = false; break; }
      gx[t] = x; gy[t] = y; x += cw[t]; if (ch[t] > row) row = ch[t];
    }
    const H = y + row;
    if (ok && H <= W) { pk = {cw, ch, gx, gy, H: Math.max(4, (H + 3) & ~3)}; break; }
    d *= 1.06;
  }
  if (!pk) return null;
  const H = pk.H, auv = new Float32Array(n * 6);
  for (let t = 0; t < n; t++) {
    const a = A[t], ox = pk.gx[t] + 1, oy = pk.gy[t] + 1;
    const c = [[ox, oy], [ox + Ln[t] / d, oy], [ox + Xc[t] / d, oy + Hh[t] / d]];   // base start, base end, apex
    for (let k = 0; k < 3; k++) { const q = c[(k - a + 3) % 3]; auv[t * 6 + k * 2] = q[0] / W; auv[t * 6 + k * 2 + 1] = q[1] / H; }
  }
  return {n, W, H, d, hash: h, A, Ln, Xc, Hh, pk, auv};
}

function aoBakeAttach(geo) {
  if (AOB.geo === geo && AOB.lay) return AOB.lay;
  const lay = aoBakeLayout(geo, AOB.AW); if (!lay) return null;
  geo.setAttribute('aouv', new THREE.BufferAttribute(lay.auv, 2));
  AOB.geo = geo; AOB.lay = lay;
  return lay;
}

function aoBakeMats() {
  if (aoBakeMats.m) return aoBakeMats.m;
  const LOGV = '#include <common>\n#include <logdepthbuf_pars_vertex>\n', LOGF = '#include <logdepthbuf_pars_fragment>\n';
  // the live AO's apply pass (aoroom.js), reading the baked atlas instead of the screen buffer
  const apply = new THREE.ShaderMaterial({uniforms: {aom: {value: null}, str: {value: 1}, otBias: {value: 0}, cmap: {value: null}},
    blending: THREE.MultiplyBlending, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    vertexShader: LOGV + `attribute float otb; uniform float otBias; attribute float tex; attribute float tr; attribute vec2 aouv; centroid varying vec2 vUv; centroid varying vec2 vA; varying float vT; varying float vR;
void main() { vUv = uv; vA = aouv; vT = tex; vR = tr; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  mvPosition.xyz -= normalize(mvPosition.xyz) * (otb * otBias); gl_Position = projectionMatrix * mvPosition;
#include <logdepthbuf_vertex>
}`,
    fragmentShader: LOGF + `uniform sampler2D aom, cmap; uniform float str; centroid varying vec2 vUv; centroid varying vec2 vA; varying float vT; varying float vR;
void main() {
#include <logdepthbuf_fragment>
  if (vR > 0.5) discard;   // an effect face (aoroom.js): no AO
  if (vT > 0.5 && texture2D(cmap, vUv).a < 0.5) discard;
  gl_FragColor = vec4(vec3(mix(1.0, texture2D(aom, vA).r, str)), 1.0); }`});
  const show = apply.clone(); show.blending = THREE.NoBlending; show.transparent = false; show.uniforms = apply.uniforms;
  return aoBakeMats.m = {apply, show};
}

// .rao bytes -> {W, H, hash, n, d, meta, tex}
async function aoBakeParse(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  if (String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== 'RAO1' || dv.getUint16(4, true) !== 1) throw new Error('not a .rao');
  const W = dv.getUint16(6, true), H = dv.getUint16(8, true), K = dv.getUint16(10, true), hash = dv.getUint32(12, true), n = dv.getUint32(16, true);
  const d = dv.getFloat32(20, true), jl = dv.getUint16(24, true);
  const meta = JSON.parse(new TextDecoder().decode(u8.subarray(26, 26 + jl)));
  const pal = u8.slice(26 + jl, 26 + jl + K), body = u8.subarray(26 + jl + K);
  const raw = new Uint8Array(await new Response(new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  const px = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) px[i] = pal[(raw[i >> 1] >> ((i & 1) * 4)) & 15];
  const tex = new THREE.DataTexture(px, W, H, THREE.LuminanceFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.unpackAlignment = 1; tex.flipY = false; tex.needsUpdate = true;
  return {W, H, hash, n, d, meta, tex, bytes: buf.byteLength};
}

// the room on screen changed: its bake from disk, and the sliders set to its settings (else back to the saved ones)
function aoBakeRoom(id) {
  if (id === AOB.id) return;
  AOB.id = id; AOB.live = false; AOB.info = '';
  const apply = meta => {
    for (const [k, v] of Object.entries({aoRad: meta && meta.rad, aoPow: meta && meta.pow, aoStr: meta && meta.str, aoSamp: meta && meta.samp})) {
      const el = document.getElementById(k); if (!el) continue;
      let val = v; if (val === undefined || val === null) { try { val = localStorage.getItem(k); } catch (e) { val = null; } }
      if (val !== null && val !== undefined) el.value = String(val);
    }
  };
  const e = AOB.cache.get(id);
  if (e) { apply(e.state === 'ok' ? e.meta : null); aoBakeShow(); return; }
  const ent = {state: 'loading'}; AOB.cache.set(id, ent); aoBakeShow();
  fetch('mods/roomao/' + id + '.rao', {cache: 'no-store'}).then(r => r.ok ? r.arrayBuffer() : null).then(async b => {
    if (!b) { ent.state = 'none'; return; }
    try { Object.assign(ent, await aoBakeParse(b), {state: 'ok'}); } catch (x) { ent.state = 'bad'; }
  }).catch(() => { ent.state = 'none'; }).then(() => { if (AOB.id === id) { apply(ent.state === 'ok' ? ent.meta : null); aoBakeShow(); } });
}

// called by aoPass (aoroom.js) when the AO is on: true = the room is drawn with its bake, skip the live AO
function aoBakedPass() {
  if (typeof cur === 'undefined' || !cur || cur.kind !== 'cat' || !cur.d) return false;
  aoBakeRoom(cur.d.id);
  const el = document.getElementById('aoBaked'), e = AOB.cache.get(AOB.id);
  if ((el && !el.checked) || AOB.live || AOB.busy || !e || e.state !== 'ok') return false;
  const R = envShadowRoom(); if (!R || !R.geo.attributes.position.count) return false;
  const lay = aoBakeAttach(R.geo);
  if (!lay || lay.hash !== e.hash || lay.n !== e.n || lay.W !== e.W || lay.H !== e.H) { e.state = 'stale'; aoBakeShow(); return false; }
  const M = aoBakeMats(), S = aoBakedPass.s || (aoBakedPass.s = {});
  if (!S.mesh) { S.mesh = new THREE.Mesh(R.geo, M.apply); S.mesh.matrixAutoUpdate = false; S.mesh.frustumCulled = false; S.scene = new THREE.Scene(); S.scene.add(S.mesh); }
  const base = (meshes[0] && meshes[0].parent) || root; base.updateMatrixWorld();
  S.mesh.geometry = R.geo; S.mesh.matrix.copy(base.matrixWorld); S.mesh.matrixWorldNeedsUpdate = true;
  const dbg = AOR.val('aoDbg') === '1', U = M.apply.uniforms;
  U.aom.value = e.tex; U.cmap.value = cur.tex || null;
  U.str.value = dbg ? 1 : Math.min(1, Math.max(0, +(e.meta.str ?? 100)) / 100);
  U.otBias.value = (typeof OT_BIAS_UNITS !== 'undefined' && (!$('otbias') || $('otbias').checked)) ? OT_BIAS_UNITS : 0;
  S.mesh.material = dbg ? M.show : M.apply;
  const ac = renderer.autoClear; renderer.autoClear = false; renderer.render(S.scene, camera); renderer.autoClear = ac;
  return true;
}

// the room texture's cut-out texels, 1 bit each (alpha >= 0.5), for the rays
function aoBakeMask(tex) {
  if (!tex || !tex.image) return null;
  if (aoBakeMask.t === tex && aoBakeMask.m) return aoBakeMask.m;
  const im = tex.image, w = im.width, h = im.height;
  let A = im.data;
  if (!A) { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(im, 0, 0); A = g.getImageData(0, 0, w, h).data; }
  const m = new Uint8Array((w * h + 7) >> 3);
  for (let i = 0; i < w * h; i++) if (A[i * 4 + 3] >= 128) m[i >> 3] |= 1 << (i & 7);
  aoBakeMask.t = tex; return aoBakeMask.m = {m, w, h};
}

// k-means over a 1024-bin histogram: the room's own `k` grey levels (u8, ascending)
function aoBakePalette(vals, k) {
  const NB = 1024, hist = new Float64Array(NB);
  for (const v of vals) hist[Math.min(NB - 1, Math.max(0, Math.floor(v * NB)))]++;
  const tot = vals.length, c = new Float64Array(k);
  let acc = 0, j = 0;
  for (let b = 0; b < NB && j < k; b++) { acc += hist[b]; while (j < k && acc >= (j + 0.5) / k * tot) c[j++] = (b + 0.5) / NB; }
  for (; j < k; j++) c[j] = 1;
  // weights sqrt(count): the few dark contact texels still get levels (by count alone the church's 60% pure white took
  // 4 of 16 levels and left a 32 -> 122 gap, errMax 45 / 255)
  for (let it = 0; it < 40; it++) {
    const s = new Float64Array(k), w = new Float64Array(k);
    for (let b = 0; b < NB; b++) { if (!hist[b]) continue; const v = (b + 0.5) / NB, q = Math.sqrt(hist[b]); let bi = 0; for (let i = 1; i < k; i++) if (Math.abs(c[i] - v) < Math.abs(c[bi] - v)) bi = i; s[bi] += v * q; w[bi] += q; }
    for (let i = 0; i < k; i++) if (w[i]) c[i] = s[i] / w[i];
  }
  const p = Array.from(new Set(Array.from(c, v => Math.round(Math.min(1, Math.max(0, v)) * 255)))).sort((a, b) => a - b);
  if (!p.includes(255)) p.push(255);   // untouched texels stay exactly white
  // levels that merged: split the widest gaps
  while (p.length < k) { let g = 0; for (let i = 1; i < p.length; i++) if (p[i] - p[i - 1] > p[g + 1] - p[g]) g = i - 1; if (p[g + 1] - p[g] < 2) break; p.splice(g + 1, 0, (p[g] + p[g + 1]) >> 1); }
  while (p.length > k) { let g = 0; for (let i = 1; i < p.length - 1; i++) if (p[i + 1] - p[i] < p[g + 1] - p[g]) g = i; p.splice(g === p.length - 2 ? g : g + 1, 1); }
  while (p.length < k) p.push(255);
  return Uint8Array.from(p);
}

async function aoBakeRun() {
  if (AOB.busy) return;
  if (typeof cur === 'undefined' || !cur || cur.kind !== 'cat' || !cur.d) { aoBakeShow('open a room first'); return; }
  const id = cur.d.id, R = envShadowRoom();
  if (!R || !R.geo.attributes.position.count) { aoBakeShow('no room geometry'); return; }
  AOB.busy = true; const t0 = performance.now();
  try {
    const geo = R.geo, lay = aoBakeLayout(geo, AOB.AW); if (!lay) throw new Error('the room does not fit the atlas');
    const P = geo.attributes.position.array, N = geo.attributes.normal.array, n = lay.n, W = lay.W, H = lay.H, d = lay.d;
    // the texels: every chart texel within 1.5 texels of its triangle, at the nearest point on the triangle
    const own = new Int32Array(W * H).fill(-1), list = [];
    for (let t = 0; t < n; t++) {
      const a = lay.A[t], o = t * 9, ia = a, ib = (a + 1) % 3, ic = (a + 2) % 3;
      const Ax = P[o + ia * 3], Ay = P[o + ia * 3 + 1], Az = P[o + ia * 3 + 2];
      let ex = P[o + ib * 3] - Ax, ey = P[o + ib * 3 + 1] - Ay, ez = P[o + ib * 3 + 2] - Az; const el = Math.hypot(ex, ey, ez) || 1; ex /= el; ey /= el; ez /= el;
      let fx = P[o + ic * 3] - Ax, fy = P[o + ic * 3 + 1] - Ay, fz = P[o + ic * 3 + 2] - Az; const dp = fx * ex + fy * ey + fz * ez;
      fx -= ex * dp; fy -= ey * dp; fz -= ez * dp; const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
      const L = lay.Ln[t], xc = lay.Xc[t], hh = lay.Hh[t], gx = lay.pk.gx[t], gy = lay.pk.gy[t];
      for (let j = 0; j < lay.pk.ch[t]; j++) for (let i = 0; i < lay.pk.cw[t]; i++) {
        const x = (i + 0.5 - 1) * d, y = (j + 0.5 - 1) * d, q = aoClosest(x, y, L, xc, hh);
        if (Math.hypot(q[0] - x, q[1] - y) > 1.5 * d) continue;
        const p = (gy + j) * W + gx + i; if (own[p] >= 0) continue;
        own[p] = t;
        list.push(p, Ax + ex * q[0] + fx * q[1], Ay + ey * q[0] + fy * q[1], Az + ez * q[0] + fz * q[1], N[o], N[o + 1], N[o + 2], t);
      }
    }
    const nt = list.length / 8, V = AOR.val, st = Math.max(0, Math.min(200, +V('aoStr') || 0)) / 100;
    const meta = {rad: +V('aoRad') || 400, pow: +V('aoPow') || 100, str: +V('aoStr') || 0, samp: String(V('aoSamp') || '16'), date: new Date().toISOString().slice(0, 19)};
    meta.rays = Math.max(32, Math.min(256, (+meta.samp || 16) * 8));
    const pw = Math.max(0.1, meta.pow / 100) * Math.max(1, st);   // aoPass's exponent, strength over 100% deepening it
    // the live pass's kernel (aoKernel), 8x its point count: the same distribution, less noise
    const KV = Array.from({length: meta.rays}, () => new THREE.Vector3()); aoKernel(meta.rays, KV);
    const K = new Float32Array(meta.rays * 3); KV.forEach((v, i) => { K[i * 3] = v.x; K[i * 3 + 1] = v.y; K[i * 3 + 2] = v.z; });
    // 3 workers (the CPU limit), the texels in three runs
    const msk = aoBakeMask(cur.tex), NW = 3, out = new Float32Array(nt), done = new Array(NW).fill(0);
    const UV = geo.attributes.uv.array, TX = Uint8Array.from(geo.attributes.tex.array.filter((_, i) => i % 3 === 0), v => v > 0.5 ? 1 : 0);
    await Promise.all(Array.from({length: NW}, (_, w) => new Promise((res, rej) => {
      const a = Math.floor(nt * w / NW), b = Math.floor(nt * (w + 1) / NW), tx = new Float32Array((b - a) * 7);
      for (let k = a; k < b; k++) for (let c = 0; c < 7; c++) tx[(k - a) * 7 + c] = list[k * 8 + 1 + c];
      const wk = new Worker('aobake_w.js?v=1794970042');
      wk.onerror = e => { wk.terminate(); rej(new Error(e.message || 'worker failed')); };
      wk.onmessage = e => {
        const m = e.data;
        if (m.type === 'ready') wk.postMessage({type: 'run', tex: tx, K, rad: meta.rad, pw, bias: 1.5, base: a}, [tx.buffer]);
        else if (m.type === 'progress') { done[w] = m.done; aoBakeShow(`baking ${Math.floor(done.reduce((x, y) => x + y) * 100 / nt)}%`); }
        else if (m.type === 'done') { out.set(m.out, a); wk.terminate(); res(); }
      };
      wk.postMessage({type: 'init', P: P.slice(), UV: UV.slice(), TX, mask: msk && msk.m, mw: msk ? msk.w : 0, mh: msk ? msk.h : 0});
    })));
    // 3 x 3 smoothing (1 2 1) inside each chart (the ray noise), then the room's 16 levels
    const val = new Float32Array(W * H).fill(1);
    for (let k = 0; k < nt; k++) val[list[k * 8]] = out[k];
    const sm = new Float32Array(nt);
    for (let k = 0; k < nt; k++) {
      const p = list[k * 8], t = own[p], x = p % W, y = (p - x) / W; let s = 0, c = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const xx = x + i, yy = y + j; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const q = yy * W + xx; if (own[q] !== t) continue; const k3 = (2 - Math.abs(i)) * (2 - Math.abs(j)); s += val[q] * k3; c += k3;   // 1 2 1 kernel
      }
      sm[k] = s / c;
    }
    const pal = aoBakePalette(sm, AOB.LEVELS), near = v => { let bi = 0; for (let i = 1; i < pal.length; i++) if (Math.abs(pal[i] - v) < Math.abs(pal[bi] - v)) bi = i; return bi; };
    const LUT = new Uint8Array(256); for (let v = 0; v < 256; v++) LUT[v] = near(v);
    const idx = new Uint8Array(W * H).fill(LUT[255]);
    let err = 0, emax = 0;
    for (let k = 0; k < nt; k++) { const v = Math.round(sm[k] * 255), q = LUT[v]; idx[list[k * 8]] = q; const e = Math.abs(pal[q] - v); err += e; if (e > emax) emax = e; }
    const nib = new Uint8Array((W * H + 1) >> 1);
    for (let i = 0; i < W * H; i++) nib[i >> 1] |= idx[i] << ((i & 1) * 4);
    const z = new Uint8Array(await new Response(new Blob([nib]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const js = new TextEncoder().encode(JSON.stringify(meta)), file = new Uint8Array(26 + js.length + pal.length + z.length), dv = new DataView(file.buffer);
    file.set([82, 65, 79, 49]); dv.setUint16(4, AOB.VER, true); dv.setUint16(6, W, true); dv.setUint16(8, H, true); dv.setUint16(10, pal.length, true);
    dv.setUint32(12, lay.hash, true); dv.setUint32(16, n, true); dv.setFloat32(20, d, true); dv.setUint16(24, js.length, true);
    file.set(js, 26); file.set(pal, 26 + js.length); file.set(z, 26 + js.length + pal.length);
    const r = await fetch('mods/roomao/' + id + '.rao', {method: 'PUT', body: file});
    if (!r.ok) throw new Error('saving failed (' + r.status + ')');
    const ent = Object.assign({state: 'ok'}, await aoBakeParse(file.buffer));
    const old = AOB.cache.get(id); if (old && old.tex) old.tex.dispose();
    AOB.cache.set(id, ent); AOB.live = false;
    AOB.stats = {id, texels: nt, W, H, d: +d.toFixed(2), rays: meta.rays, bytes: file.length, s: +((performance.now() - t0) / 1000).toFixed(1), errMean: +(err / nt).toFixed(2), errMax: emax, pal: Array.from(pal)};
    aoBakeShow(`baked ${(file.length / 1024).toFixed(1)} KB in ${AOB.stats.s} s`);
    setTimeout(() => { if (AOB.id === id) aoBakeShow(''); }, 6000);
  } catch (x) { aoBakeShow('bake failed: ' + x.message); }
  finally { AOB.busy = false; }
}

// nearest point of the triangle (0,0) (L,0) (xc,h) to (x,y)
function aoClosest(x, y, L, xc, h) {
  if (h > 0 && y >= 0 && y <= h) {
    const xl = xc * y / h, xr = L + (xc - L) * y / h;
    if (x >= xl && x <= xr) return [x, y];
  }
  const seg = (ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy; let t = l ? ((x - ax) * dx + (y - ay) * dy) / l : 0; t = Math.max(0, Math.min(1, t)); return [ax + dx * t, ay + dy * t]; };
  let best = null, bd = Infinity;
  for (const q of [seg(0, 0, L, 0), seg(L, 0, xc, h), seg(xc, h, 0, 0)]) { const dd = (q[0] - x) ** 2 + (q[1] - y) ** 2; if (dd < bd) { bd = dd; best = q; } }
  return best;
}
