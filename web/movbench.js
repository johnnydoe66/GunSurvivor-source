// Movie camera bench (CUTSCENE_EDITOR.md section 14): fits the viewer's room camera to a prerendered movie frame, for
// the FMV remakes. Not loaded by index.html; load it into the open viewer when needed:
//   await new Promise(r => document.head.append(Object.assign(document.createElement('script'), {src: 'movbench.js?v=' + Date.now(), onload: r})));
//   await MB.load('MOV_9');
//   const r = await MB.solve([[13.0, [[0.3, 0.85, 0.85, 1]]]], [[3000, -400, -2500, 180, 20, 270]]);
//   await MB.shot(13.0, MB.camOf(r.best.p), 'over');      // movie | render side by side ('over': movie with the render at 50%)
//
// A pose p = [x, y, z, yaw deg, pitch deg, h] in game space (root-local: y negative up). yaw 0 looks +z, 180 looks -z;
// pitch > 0 looks up. h is the projection distance of a 240-line frame (the game's is 270). The movies are 320x192: the
// game's 240 lines without the letterbox (rows 24..216), so a render is cut to those rows before it is compared.
//
// The score: Sobel edge magnitude, 3x3 box blur, zero mean and unit norm over a mask, dot product with the movie
// frame's (cosine similarity of edge maps). A mask leaves out rectangles [x0, y0, x1, y1] (0..1 of the frame) that hold
// characters, since the room is rendered without actors. Nelder-Mead from each start at 160x96, the best refined at
// 320x192. Scores at the two sizes are not comparable; compare candidates with MB.scoreT at one size.
//
// Traps it showed on MOV_9 (2026-10-12): a flat riveted wall gives more than one good pose (two shots that share one
// camera solved 1.4 m apart, 0.72 vs 0.85). Score every candidate on every frame that might share it before trusting a
// per-shot solve, and check a character's size and footing against the floor (raycast) - that is what settled it.
(function () {
  const MB = window.MB = window.MB || {};
  MB.W = 320; MB.H = 240; MB.R = {w: 320, h: 192}; MB.T = [];

  MB.load = async (mov) => {
    if (!MB.v) MB.v = Object.assign(document.createElement('video'), {muted: true, preload: 'auto', playsInline: true});
    MB.v.src = `fmv/${mov}.mp4`;
    await new Promise((res, rej) => { MB.v.onloadeddata = res; MB.v.onerror = () => rej(new Error('cannot load ' + MB.v.src)); });
    MB.rt = MB.rt || new THREE.WebGLRenderTarget(MB.W * 2, MB.H * 2);
    MB.rtB = MB.rtB || new THREE.WebGLRenderTarget(MB.W, MB.H);
    if (!MB.cv) {
      MB.cv = Object.assign(document.createElement('canvas'), {width: 1290, height: 404});
      Object.assign(MB.cv.style, {position: 'fixed', left: '0', top: '40px', width: '100vw', zIndex: 50, pointerEvents: 'none', background: '#000'});
      document.body.append(MB.cv);
    }
    MB.cv.style.display = '';
    return `${mov}: ${MB.v.duration.toFixed(2)} s`;
  };
  MB.close = () => { if (MB.cv) MB.cv.style.display = 'none'; };
  // +1 ms: a time exactly on a frame boundary (f / 30 for even f on these 15 fps movies) lands on the frame BEFORE it in
  // Chrome (the float is a hair under the frame's pts), so every even remake frame showed the previous movie frame
  MB.seek = t => new Promise(res => { MB.v.onseeked = () => res(); MB.v.currentTime = t + 1e-3; });
  MB.camOf = p => {
    const [x, y, z, yw, pt, h] = p, a = yw * Math.PI / 180, b = pt * Math.PI / 180;
    return {e: [x, y, z], r: [x + Math.sin(a) * Math.cos(b) * 3000, y - Math.sin(b) * 3000, z + Math.cos(a) * Math.cos(b) * 3000], h};
  };
  // evActors is a top-level let in events.js, so it is not on window (window.evActors was always undefined: actorsVis hid
  // nothing and sil compared two identical renders)
  MB.acts = () => typeof evActors !== 'undefined' ? evActors : [];
  // actors are left out of fits (masks cover the characters instead); restored after
  MB.actorsVis = on => {
    for (const a of MB.acts()) if (a.o) {
      if (!on) { a._mbv = a.o.visible; a.o.visible = false; } else if (a._mbv !== undefined) { a.o.visible = a._mbv; delete a._mbv; }
    }
  };
  const cam3 = (cam) => {
    const c3 = new THREE.PerspectiveCamera(2 * Math.atan(120 / (cam.h || 270)) * 180 / Math.PI, 4 / 3, 50, 200000);
    const W = v => new THREE.Vector3(...v).applyMatrix4(root.matrixWorld);
    root.updateMatrixWorld();
    c3.position.copy(W(cam.e)); c3.up.set(0, 1, 0); c3.lookAt(W(cam.r)); c3.updateMatrixWorld();
    return c3;
  };
  MB.render = (cam, w, h, rt) => {
    renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam3(cam));
    const px = new Uint8Array(w * h * 4); renderer.readRenderTargetPixels(rt, 0, 0, w, h, px); renderer.setRenderTarget(null);
    return px;
  };
  // movie | render (mode 'side'), or the render over the movie at 50% on the left (mode 'over'), centre cross on both
  MB.shot = async (t, cam, mode = 'side') => {
    await MB.seek(t);
    if (window.envLightTick) envLightTick();
    const W2 = MB.W * 2, H2 = MB.H * 2, px = MB.render(cam, W2, H2, MB.rt), id = new ImageData(W2, H2);
    for (let y = 0; y < H2; y++) id.data.set(px.subarray((H2 - 1 - y) * W2 * 4, (H2 - y) * W2 * 4), y * W2 * 4);
    const tmp = MB.tmp || (MB.tmp = Object.assign(document.createElement('canvas'), {width: W2, height: H2}));
    tmp.getContext('2d').putImageData(id, 0, 0);
    const g = MB.cv.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, MB.cv.width, MB.cv.height);
    g.drawImage(MB.v, 0, 4, 640, 384);
    if (mode !== 'side') { g.globalAlpha = 0.5; g.drawImage(tmp, 0, 48, 640, 384, 0, 4, 640, 384); g.globalAlpha = 1; }
    g.drawImage(tmp, 0, 48, 640, 384, 650, 4, 640, 384);
    g.strokeStyle = '#f0f8';
    for (const x0 of [0, 650]) { g.beginPath(); g.moveTo(x0 + 320, 4); g.lineTo(x0 + 320, 388); g.moveTo(x0, 196); g.lineTo(x0 + 640, 196); g.stroke(); }
    g.fillStyle = '#ff0'; g.font = '14px monospace';
    g.fillText(`t ${t}s  e ${cam.e.map(Math.round)}  r ${cam.r.map(Math.round)}  h ${cam.h || 270}`, 4, 398);
    return 'drawn';
  };
  // a zoomed crop of the shot: movie columns x0..x1, rows y0..y1 (movie pixels, 320x192) on the left, the same crop of
  // the render on the right, rulers every 10 pixels - to read a character's rows and widths off both at once
  MB.crop = async (t, cam, x0, y0, x1, y1) => {
    await MB.shot(t, cam, 'side');
    const src = MB.src || (MB.src = Object.assign(document.createElement('canvas'), {width: MB.cv.width, height: MB.cv.height}));
    src.getContext('2d').drawImage(MB.cv, 0, 0);
    const g = MB.cv.getContext('2d'), k = Math.min(640 / (x1 - x0), 384 / (y1 - y0));
    g.fillStyle = '#000'; g.fillRect(0, 0, MB.cv.width, MB.cv.height); g.imageSmoothingEnabled = false;
    for (const ox of [0, 650]) {
      g.drawImage(src, ox + 2 * x0, 4 + 2 * y0, 2 * (x1 - x0), 2 * (y1 - y0), ox, 4, (x1 - x0) * k, (y1 - y0) * k);
      g.font = '11px monospace'; g.fillStyle = '#ff0'; g.strokeStyle = '#ff0';
      for (let y = Math.ceil(y0 / 10) * 10; y < y1; y += 10) { const py = 4 + (y - y0) * k; g.fillRect(ox, py, 8, 1); g.fillText(y, ox + 10, py + 4); }
      g.fillStyle = '#0ff';
      for (let x = Math.ceil(x0 / 10) * 10; x < x1; x += 10) { const px = ox + (x - x0) * k; g.fillRect(px, 4, 1, 8); g.fillText(x, px + 2, 22); }
    }
    g.fillStyle = '#ff0'; g.font = '14px monospace'; g.fillText(`t ${t}s  crop ${x0},${y0}..${x1},${y1}`, 4, 398);
    return 'drawn';
  };
  MB.edCrop = async (f, x0, y0, x1, y1) => { const c = MB.edCam(f); await MB.crop(f / 30, c, x0, y0, x1, y1); await new Promise(q => setTimeout(q, 150)); return 'drawn'; };
  MB.edges = (rgba, w, h, mask) => {
    const g = new Float32Array(w * h); for (let i = 0; i < w * h; i++) g[i] = 0.3 * rgba[i * 4] + 0.59 * rgba[i * 4 + 1] + 0.11 * rgba[i * 4 + 2];
    const e = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, gx = g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1],
        gy = g[i + w - 1] + 2 * g[i + w] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - w] - g[i - w + 1];
      e[i] = Math.sqrt(gx * gx + gy * gy);
    }
    const b = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += e[(y + dy) * w + x + dx]; b[y * w + x] = s; }
    let m = 0, n = 0; for (let i = 0; i < w * h; i++) if (mask[i]) { m += b[i]; n++; } m /= n || 1;
    let v = 0; for (let i = 0; i < w * h; i++) { b[i] = mask[i] ? b[i] - m : 0; v += b[i] * b[i]; }
    v = Math.sqrt(v) || 1; for (let i = 0; i < w * h; i++) b[i] /= v;
    return b;
  };
  // the targets: list of [t, holes]; one edge map + mask per frame at MB.R
  MB.targetsOf = async (list) => {
    MB.T = [];
    const W = MB.R.w, H = MB.R.h, cv = Object.assign(document.createElement('canvas'), {width: W, height: H}), g = cv.getContext('2d', {willReadFrequently: true});
    for (const [t, holes] of list) {
      await MB.seek(t); g.drawImage(MB.v, 0, 0, W, H);
      const px = g.getImageData(0, 0, W, H).data, mask = new Uint8Array(W * H), b = Math.max(2, W / 100);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
        mask[y * W + x] = holes.some(([a, bb, c, d]) => x / W >= a && x / W < c && y / H >= bb && y / H < d) || x < b || y < b || x >= W - b || y >= H - b ? 0 : 1;
      MB.T.push({mask, tgt: MB.edges(px, W, H, mask)});
    }
  };
  // engine render 320x240 -> MB.R RGBA, the letterboxed rows only (GL row 0 is the bottom)
  MB.frameOf = px => {
    const W = MB.R.w, H = MB.R.h, k = 320 / W, o = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
      let s = 0; for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) { const gy = 239 - (24 + y * k + dy); s += px[(gy * 320 + x * k + dx) * 4 + c]; }
      o[(y * W + x) * 4 + c] = s / (k * k);
    }
    return o;
  };
  // mean score of pose p over the current targets
  MB.scoreT = p => {
    const W = MB.R.w, H = MB.R.h, o = MB.frameOf(MB.render(MB.camOf(p), 320, 240, MB.rtB));
    let s = 0;
    for (const T of MB.T) { const e = MB.edges(o, W, H, T.mask); let k = 0; for (let i = 0; i < e.length; i++) k += e[i] * T.tgt[i]; s += k; }
    return s / MB.T.length;
  };
  // Nelder-Mead maximising MB.scoreT; fix = indices of p held
  MB.fitT = (p0, step, iters = 250, fix = []) => {
    const free = p0.map((_, i) => i).filter(i => !fix.includes(i)), n = free.length;
    const full = q => { const p = p0.slice(); free.forEach((i, k) => p[i] = q[k]); return p; }, f = q => -MB.scoreT(full(q));
    let S = [free.map(i => p0[i])]; for (let k = 0; k < n; k++) { const q = S[0].slice(); q[k] += step[free[k]]; S.push(q); }
    let F = S.map(f);
    for (let it = 0; it < iters; it++) {
      const ord = F.map((_, i) => i).sort((a, b) => F[a] - F[b]); S = ord.map(i => S[i]); F = ord.map(i => F[i]);
      const c = S[0].map((_, k) => S.slice(0, n).reduce((a, q) => a + q[k], 0) / n), xr = c.map((v, k) => v + (v - S[n][k])), fr = f(xr);
      if (fr < F[0]) { const xe = c.map((v, k) => v + 2 * (v - S[n][k])), fe = f(xe); if (fe < fr) { S[n] = xe; F[n] = fe; } else { S[n] = xr; F[n] = fr; } }
      else if (fr < F[n - 1]) { S[n] = xr; F[n] = fr; }
      else {
        const xc = c.map((v, k) => v + 0.5 * (S[n][k] - v)), fc = f(xc);
        if (fc < F[n]) { S[n] = xc; F[n] = fc; }
        else for (let i = 1; i <= n; i++) { S[i] = S[i].map((v, k) => S[0][k] + 0.5 * (v - S[0][k])); F[i] = f(S[i]); }
      }
    }
    const b = F.indexOf(Math.min(...F));
    return {p: full(S[b]).map(v => +v.toFixed(2)), score: +(-F[b]).toFixed(4)};
  };
  // list: [[t, holes], ...] frames that share one camera; starts: poses. h held unless fixH is false.
  MB.solve = async (list, starts, fixH = true) => {
    MB.actorsVis(false);
    const fix = fixH ? [5] : [], res = [];
    try {
      MB.R = {w: 160, h: 96}; await MB.targetsOf(list);
      for (const p of starts) { const a = MB.fitT(p, [400, 400, 500, 8, 8, 30], 160, fix); res.push(MB.fitT(a.p, [100, 100, 150, 2, 2, 8], 120, fix)); }
      res.sort((a, b) => b.score - a.score);
      MB.R = {w: 320, h: 192}; await MB.targetsOf(list);
      const f = MB.fitT(res[0].p, [60, 60, 100, 1, 1, 4], 180, fix);
      return {best: f, coarse: res.map(r => [r.score, r.p.map(Math.round)])};
    } finally { MB.actorsVis(true); }
  };
  // where movie pixel (col of 320, row of 192) seen from pose p meets the level y (game space): the ground point under
  // a character whose head top / feet / crown is at that pixel and that height (head top of a 1364-unit Lott: y -1364)
  MB.pix = (p, col, row, y) => {
    const c3 = cam3(MB.camOf(p)), rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((col - 160) / 160, -(row + 24 - 120) / 120), c3);
    const o = root.worldToLocal(rc.ray.origin.clone()), q = root.worldToLocal(rc.ray.origin.clone().add(rc.ray.direction)), d = q.sub(o);
    const t = (y - o.y) / d.y;
    return t > 0 ? [o.x + d.x * t, y, o.z + d.z * t].map(Math.round) : null;
  };
  // the cutscene editor's camera at frame f as a bench camera, and movie | editor view at that frame (ref offset 0)
  MB.edCam = (f) => {
    ceSeek(f); camera.updateMatrixWorld();
    const w2g = v => root.worldToLocal(v.clone()).toArray(), d = new THREE.Vector3(); camera.getWorldDirection(d);
    return {e: w2g(camera.position), r: w2g(camera.position.clone().add(d.multiplyScalar(3000))), h: Math.round(120 / Math.tan(camera.fov * Math.PI / 360))};
  };
  MB.ed = async (f, mode = 'side') => { const c = MB.edCam(f); const r = await MB.shot(f / 30, c, mode); await new Promise(q => setTimeout(q, 150)); return r; };
  // MB.pix for the editor's camera at frame f
  MB.edPix = (f, col, row, y) => {
    const c = MB.edCam(f), e = c.e, d = [c.r[0] - e[0], c.r[1] - e[1], c.r[2] - e[2]], hz = Math.hypot(d[0], d[2]);
    return MB.pix([...e, Math.atan2(d[0], d[2]) * 180 / Math.PI, Math.atan2(-d[1], hz) * 180 / Math.PI, c.h], col, row, y);
  };
  // actor `id`'s silhouette from cam (rendered with and without it): movie rows top..bot, columns l..r, w(row) = width
  // at a row. Compare with the character in the movie frame to size and place a cast actor.
  MB.sil = (cam, id) => {
    const A = MB.acts().filter(a => a.o), vis = A.map(a => a.o.visible);
    A.forEach(a => a.o.visible = false); const p0 = MB.render(cam, 320, 240, MB.rtB).slice();
    // the id can repeat across rooms; take the copy that was showing
    const me = A.find((a, i) => a.id === id && vis[i]) || A.find(a => a.id === id); if (me) me.o.visible = true;
    const p1 = MB.render(cam, 320, 240, MB.rtB);
    A.forEach((a, i) => a.o.visible = vis[i]);
    const rows = {}; let top = 999, bot = -1, l = 999, r = -1;
    for (let gy = 0; gy < 240; gy++) for (let x = 0; x < 320; x++) {
      const i = (gy * 320 + x) * 4;
      if (Math.abs(p0[i] - p1[i]) + Math.abs(p0[i + 1] - p1[i + 1]) + Math.abs(p0[i + 2] - p1[i + 2]) <= 12) continue;
      const row = 239 - gy - 24; top = Math.min(top, row); bot = Math.max(bot, row); l = Math.min(l, x); r = Math.max(r, x);
      const q = rows[row] = rows[row] || [999, -1]; q[0] = Math.min(q[0], x); q[1] = Math.max(q[1], x);
    }
    return {top, bot, l, r, w: y => rows[y] ? rows[y][1] - rows[y][0] : 0};
  };
  // ---- placing a cast actor from the movie by projection (no render): its head's top row, centre column and width,
  // or its whole bounding box, as the bench camera sees it. The head is the vertex set within `hh` units of the mesh top
  // in a frame where nothing is held above it (MOV_9 Lott: f30, the bar held low), so the bar never counts as head.
  MB.cam3 = cam => { const c = cam3(cam); c.updateProjectionMatrix(); return c; };
  MB.proj = (cam, a, idx) => {
    const c3 = MB.cam3(cam); a.o.updateMatrixWorld(true);
    const P = a.mesh.geometry.attributes.position, M = a.mesh.matrixWorld, v = new THREE.Vector3();
    let top = 1e9, bot = -1e9, l = 1e9, r = -1e9;
    const n = idx ? idx.length : P.count;
    for (let j = 0; j < n; j++) {
      const i = idx ? idx[j] : j; v.set(P.getX(i), P.getY(i), P.getZ(i)).applyMatrix4(M).project(c3);
      if (v.z > 1) continue;                                   // behind the camera
      const row = (1 - v.y) / 2 * 240 - 24, col = (v.x + 1) / 2 * 320;
      top = Math.min(top, row); bot = Math.max(bot, row); l = Math.min(l, col); r = Math.max(r, col);
    }
    return {top, bot, l, r, c: (l + r) / 2, w: r - l};
  };
  MB.act = id => MB.acts().find(a => a.id === id && a.o && a.o.visible) || MB.acts().find(a => a.id === id);
  MB.headIdx = (id, f, hh = 100) => {
    MB.edCam(f); const a = MB.act(id), P = a.mesh.geometry.attributes.position;
    let top = 1e9; for (let i = 0; i < P.count; i++) top = Math.min(top, P.getY(i));
    const idx = []; for (let i = 0; i < P.count; i++) if (P.getY(i) < top + hh) idx.push(i);
    return (MB.heads = MB.heads || {})[id] = idx;
  };
  // origin x, z (and the scale unless fixS) of actor id at editor frame f so that its head's [top row, centre column,
  // width] hit tgt; Gauss-Newton on the projection (camAt: a bench camera instead of the editor's). Leaves the actor as
  // the editor had it; returns the solution.
  MB.solveHead = (id, f, tgt, fixS, camAt) => {
    const ec = MB.edCam(f), cam = camAt || ec, a = MB.act(id), idx = MB.heads[id], p0 = a.o.position.clone(), s0 = a.o.scale.x;
    const F = q => { a.o.position.set(q[0], p0.y, q[1]); a.o.scale.setScalar(fixS || q[2]); const m = MB.proj(cam, a, idx); return [m.top - tgt[0], m.c - tgt[1], fixS ? 0 : m.w - tgt[2]]; };
    let q = [p0.x, p0.z, s0];
    for (let it = 0; it < 12; it++) {
      const r = F(q), J = [], h = [20, 20, 0.01];
      for (let j = 0; j < 3; j++) { const qq = q.slice(); qq[j] += h[j]; const rr = F(qq); J.push(rr.map((v, i) => (v - r[i]) / h[j])); }
      const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { for (let k = 0; k < 3; k++) A[j][k] += J[j][i] * J[k][i]; b[j] -= J[j][i] * r[i]; }
      for (let j = 0; j < 3; j++) A[j][j] += 1e-6 + (fixS && j === 2 ? 1 : 0);
      const M = A.map((row, i) => [...row, b[i]]);
      for (let c = 0; c < 3; c++) { let p = c; for (let i = c + 1; i < 3; i++) if (Math.abs(M[i][c]) > Math.abs(M[p][c])) p = i; [M[c], M[p]] = [M[p], M[c]]; for (let i = 0; i < 3; i++) if (i !== c) { const k = M[i][c] / M[c][c]; for (let j = c; j < 4; j++) M[i][j] -= k * M[c][j]; } }
      q = q.map((v, i) => v + M[i][3] / M[i][i]);
    }
    const r = F(q), m = MB.proj(cam, a, idx); a.o.position.copy(p0); a.o.scale.setScalar(s0);
    return {f, x: Math.round(q[0]), z: Math.round(q[1]), s: +(fixS || q[2]).toFixed(3), res: r.map(v => +v.toFixed(1)), w: +m.w.toFixed(1), d: Math.round(Math.hypot(q[0] - cam.e[0], q[1] - cam.e[2]))};
  };
  // origin of actor id at frame f moved from base [x, y, z] so that its rendered silhouette, clipped to the movie frame,
  // has the movie's centre column (tgt.c) and bottom row (tgt.bot) or top row (tgt.top). mode 'air' moves it sideways
  // and up/down (a body in a jump), 'ground' sideways and in depth (feet on the floor). The silhouette, not the vertex
  // box: a body reaching past the camera projects vertices to thousands of pixels. Leaves the actor as it was.
  MB.solveBox = (id, f, base, tgt, mode = 'air') => {
    const cam = MB.edCam(f), a = MB.act(id), p0 = a.o.position.clone();
    const d = [cam.r[0] - cam.e[0], cam.r[2] - cam.e[2]], n = Math.hypot(...d), fw = [d[0] / n, d[1] / n], rt = [-fw[1], fw[0]];
    const put = q => a.o.position.set(base[0] + rt[0] * q[0] + (mode === 'ground' ? fw[0] * q[1] : 0), base[1] + (mode === 'air' ? q[1] : 0),
      base[2] + rt[1] * q[0] + (mode === 'ground' ? fw[1] * q[1] : 0));
    const F = q => {
      put(q); const m = MB.sil(cam, id);
      if (m.top > m.bot) return [1e3, 1e3];
      const top = Math.max(0, m.top), bot = Math.min(191, m.bot);
      return [(Math.max(0, m.l) + Math.min(319, m.r)) / 2 - tgt.c, tgt.bot !== undefined ? bot - tgt.bot : top - tgt.top];
    };
    let q = [0, 0];
    for (let it = 0; it < 12; it++) {
      const r = F(q); if (Math.abs(r[0]) < 0.6 && Math.abs(r[1]) < 0.6) break;
      const J = [[0, 0], [0, 0]], h = 25;
      for (let j = 0; j < 2; j++) { const qq = q.slice(); qq[j] += h; const rr = F(qq); J[0][j] = (rr[0] - r[0]) / h; J[1][j] = (rr[1] - r[1]) / h; }
      const det = J[0][0] * J[1][1] - J[0][1] * J[1][0]; if (!det) break;
      let dq = [-(J[1][1] * r[0] - J[0][1] * r[1]) / det, -(-J[1][0] * r[0] + J[0][0] * r[1]) / det];
      const L = Math.hypot(...dq); if (L > 600) dq = dq.map(v => v * 600 / L);   // the silhouette clips at the frame: keep steps short
      q = [q[0] + dq[0], q[1] + dq[1]];
    }
    const r = F(q), pos = a.o.position.toArray().map(Math.round); a.o.position.copy(p0);
    return {f, pos, res: r.map(v => +v.toFixed(1))};
  };
  // game-space raycast against the room: first hits (y down from above at x, z, or along dir from o)
  MB.ray = (o, d, n = 3) => {
    root.updateMatrixWorld();
    const W = v => root.localToWorld(new THREE.Vector3(...v)), a = W(o), b = W([o[0] + d[0], o[1] + d[1], o[2] + d[2]]);
    const rc = new THREE.Raycaster(a, b.sub(a).normalize());
    return rc.intersectObjects(meshes, true).slice(0, n).map(i => root.worldToLocal(i.point.clone()).toArray().map(Math.round));
  };
  // ---- sheets as JPEG data URLs, for a look at full resolution outside the page (the pane's screenshots are scaled down;
  // a long javascript_tool result is saved to a file, which scratchpad dataurl.py decodes)
  // movie | editor render at each frame, `cols` pairs across
  MB.gridURL = async (frames, cols = 2) => {
    const w = 645, h = 202, c = document.createElement('canvas'); c.width = w * cols; c.height = h * Math.ceil(frames.length / cols); const g = c.getContext('2d');
    for (let i = 0; i < frames.length; i++) {
      await MB.ed(frames[i]); await MB.ed(frames[i]);      // twice: the first can draw before the video frame arrives
      g.drawImage(MB.cv, 0, 0, 1290, 404, (i % cols) * w, Math.floor(i / cols) * h, w, h);
      g.fillStyle = '#ff0'; g.font = '14px monospace'; g.fillText('f' + frames[i], (i % cols) * w + 4, Math.floor(i / cols) * h + 14);
    }
    return c.toDataURL('image/jpeg', 0.85);
  };
  // actor id alone (the room stays) posed at [clip, frame] pairs, seen from bench camera cam; W x H tiles, 8 across
  MB.clipSheet = (id, list, cam, W = 200, H = 150) => {
    const a = MB.act(id), sv = {clip: a.clip, W: a.W, f: a.f, fr: a.fr, blend: a.blend, xb: a.xb, pfade: a.pfade};
    const A = MB.acts().filter(x => x.o), vis = A.map(x => x.o.visible); A.forEach(x => x.o.visible = false); a.o.visible = true;
    const rt = new THREE.WebGLRenderTarget(W, H), cols = 8, c = document.createElement('canvas'); c.width = cols * W; c.height = Math.ceil(list.length / cols) * H;
    const g = c.getContext('2d');
    list.forEach(([cl, k], i) => {
      const clip = a.meta.clips[cl]; a.clip = clip; a.W = new Float32Array(a.bin, clip.off, clip.frames * clip.n * 12);
      a.f = Math.min(k, clip.frames - 1); a.fr = 0; a.blend = null; a.xb = null; a.pfade = null; actorPose(a);
      const p = MB.render(cam, W, H, rt), im = g.createImageData(W, H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const s = ((H - 1 - y) * W + x) * 4, d = (y * W + x) * 4; im.data[d] = p[s]; im.data[d + 1] = p[s + 1]; im.data[d + 2] = p[s + 2]; im.data[d + 3] = 255; }
      g.putImageData(im, (i % cols) * W, Math.floor(i / cols) * H);
      g.fillStyle = '#ff0'; g.font = '11px monospace'; g.fillText(cl + ':' + a.f + '/' + clip.frames, (i % cols) * W + 3, Math.floor(i / cols) * H + 12);
    });
    Object.assign(a, sv); actorPose(a); A.forEach((x, i) => x.o.visible = vis[i]); rt.dispose();
    return c.toDataURL('image/jpeg', 0.85);
  };
  // clipSheet cropped to movie box [x0,y0,x1,y1] (320x192 coords) at scale sc, so a small actor is readable
  MB.clipCrop = (id, list, cam, box, sc = 2, cols = 6) => {
    const [x0, y0, x1, y1] = box, W = 320 * sc, H = 240 * sc, cw = (x1 - x0) * sc, ch = (y1 - y0) * sc;
    const a = MB.act(id), sv = {clip: a.clip, W: a.W, f: a.f, fr: a.fr, blend: a.blend, xb: a.xb, pfade: a.pfade};
    const rt = new THREE.WebGLRenderTarget(W, H), c = document.createElement('canvas'); c.width = cols * cw; c.height = Math.ceil(list.length / cols) * ch;
    const g = c.getContext('2d'), im = g.createImageData(cw, ch);
    list.forEach(([cl, k], i) => {
      MB.poseAt(a, cl, k);
      const p = MB.render(cam, W, H, rt);
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const s = ((H - 1 - (y + (y0 + 24) * sc)) * W + x + x0 * sc) * 4, d = (y * cw + x) * 4; im.data[d] = p[s]; im.data[d + 1] = p[s + 1]; im.data[d + 2] = p[s + 2]; im.data[d + 3] = 255; }
      g.putImageData(im, (i % cols) * cw, Math.floor(i / cols) * ch);
      g.fillStyle = '#ff0'; g.font = '12px monospace'; g.fillText(cl + ':' + a.f + '/' + a.clip.frames, (i % cols) * cw + 3, Math.floor(i / cols) * ch + 12);
    });
    Object.assign(a, sv); actorPose(a); rt.dispose();
    return c.toDataURL('image/jpeg', 0.85);
  };
  // ---- pose and place by overlap: a mask of the character in the movie, the actor's rendered silhouette, IoU
  // the movie frame at editor frame f as 320x192 RGBA
  MB.movPx = async f => {
    await MB.seek(f / 30); await new Promise(q => setTimeout(q, 120)); await MB.seek(f / 30);
    const c = MB.mc || (MB.mc = Object.assign(document.createElement('canvas'), {width: 320, height: 192})), g = c.getContext('2d', {willReadFrequently: true});
    g.drawImage(MB.v, 0, 0, 320, 192); return g.getImageData(0, 0, 320, 192).data;
  };
  // dark pixels (luminance < T): a dark body against a lit wall (MOV_9 shot 6, T 45; keep the roi off dark scenery)
  MB.movMask = async (f, T = 45) => { const d = await MB.movPx(f), m = new Uint8Array(320 * 192); for (let i = 0; i < m.length; i++) m[i] = 0.3 * d[4 * i] + 0.59 * d[4 * i + 1] + 0.11 * d[4 * i + 2] < T ? 1 : 0; return m; };
  // background subtraction for a static camera: bgF = a frame of the same shot with the character gone (MOV_9 shot 5: 354)
  MB.bgMask = async (f, bgF, T = 30) => {
    const bg = (await MB.movPx(bgF)).slice(), d = await MB.movPx(f), m = new Uint8Array(320 * 192);
    for (let i = 0; i < m.length; i++) m[i] = Math.abs(d[4 * i] - bg[4 * i]) + Math.abs(d[4 * i + 1] - bg[4 * i + 1]) + Math.abs(d[4 * i + 2] - bg[4 * i + 2]) > T ? 1 : 0;
    return m;
  };
  // a near-static shot whose background flickers (MOV_9 shot 6: the grating's lamps): the per-pixel median luminance of
  // frames with nobody in them as the plate, and the character = pixels darker than it by T, opened by ro (drops thin
  // seams from the camera's 2 px drift) and closed by rc (fills a dark body over dark grating bars)
  const lum = d => { const o = new Float32Array(320 * 192); for (let i = 0; i < o.length; i++) o[i] = 0.3 * d[4 * i] + 0.59 * d[4 * i + 1] + 0.11 * d[4 * i + 2]; return o; };
  MB.plate = async frames => {
    const S = []; for (const f of frames) S.push(lum(await MB.movPx(f)));
    const P = new Float32Array(320 * 192), h = S.length >> 1;
    for (let i = 0; i < P.length; i++) { const v = S.map(s => s[i]).sort((a, b) => a - b); P[i] = S.length & 1 ? v[h] : (v[h - 1] + v[h]) / 2; }
    return P;
  };
  MB.morph = (m, r, erode) => {
    const o = new Uint8Array(m.length);
    for (let y = 0; y < 192; y++) for (let x = 0; x < 320; x++) {
      let v = erode ? 1 : 0;
      for (let dy = -r; dy <= r && v === (erode ? 1 : 0); dy++) for (let dx = -r; dx <= r; dx++) {
        const yy = y + dy, xx = x + dx, q = yy < 0 || yy > 191 || xx < 0 || xx > 319 ? (erode ? 1 : 0) : m[yy * 320 + xx];
        if (erode ? !q : q) { v = erode ? 0 : 1; break; }
      }
      o[y * 320 + x] = v;
    }
    return o;
  };
  MB.plateMask = async (f, P, T = 25, ro = 1, rc = 2) => {
    const d = lum(await MB.movPx(f)); let m = new Uint8Array(320 * 192);
    for (let i = 0; i < m.length; i++) m[i] = P[i] - d[i] > T ? 1 : 0;
    if (ro) m = MB.morph(MB.morph(m, ro, true), ro, false);
    if (rc) m = MB.morph(MB.morph(m, rc, false), rc, true);
    return m;
  };
  // actor a in clip cl at frame k (the clipSheet way: no blend, no fade)
  MB.poseAt = (a, cl, k) => { const clip = a.meta.clips[cl]; a.clip = clip; a.W = new Float32Array(a.bin, clip.off, clip.frames * clip.n * 12); a.f = Math.min(k, clip.frames - 1); a.fr = 0; a.blend = null; a.xb = null; a.pfade = null; actorPose(a); };
  // actor id against movie mask M at editor frame f, per candidate {clip, k, yaw, s, pos, tx}: with o.u / o.v (world
  // directions) the origin slides along them until the mask centroids meet inside roi [c0, r0, c1, r1] (numeric
  // Jacobian, o.it steps), then scores the overlap (IoU over roi). Sorted best first; MB._M / MB._R keep the last masks
  // for MB.maskURL. Leaves the actor and the others as they were. o.keep / o.valid as in MB.fitPose (occluders drawn,
  // pixels that count).
  MB.fitM = (id, f, M, roi, cands, o = {}) => {
    const cam = MB.edCam(f), a = MB.act(id);
    const sv = {clip: a.clip, W: a.W, f: a.f, fr: a.fr, blend: a.blend, xb: a.xb, pfade: a.pfade, p: a.o.position.clone(), r: a.o.rotation.clone(), s: a.o.scale.x};
    const A = MB.acts().filter(x => x.o), vis = A.map(x => x.o.visible);
    A.forEach((x, i) => x.o.visible = !!(o.keep && o.keep.includes(x.id) && vis[i] && x !== a));
    const bg = MB.render(cam, 320, 240, MB.rtB).slice(); a.o.visible = true;
    const R = new Uint8Array(320 * 192), V = o.valid;
    const rmask = () => {
      const p = MB.render(cam, 320, 240, MB.rtB); R.fill(0);
      for (let gy = 24; gy < 216; gy++) for (let x = 0; x < 320; x++) { const i = (gy * 320 + x) * 4; if (Math.abs(bg[i] - p[i]) + Math.abs(bg[i + 1] - p[i + 1]) + Math.abs(bg[i + 2] - p[i + 2]) > 12) R[(215 - gy) * 320 + x] = 1; }
    };
    const st = m => { let n = 0, sx = 0, sy = 0; for (let y = roi[1]; y <= roi[3]; y++) for (let x = roi[0]; x <= roi[2]; x++) { const j = y * 320 + x; if (m[j] && (!V || V[j])) { n++; sx += x; sy += y; } } return {n, cx: sx / n, cy: sy / n}; };
    const ms = st(M), iou = () => { let i = 0, u = 0; for (let y = roi[1]; y <= roi[3]; y++) for (let x = roi[0]; x <= roi[2]; x++) { const j = y * 320 + x; if (V && !V[j]) continue; const p = M[j], q = R[j]; if (p && q) i++; if (p || q) u++; } return u ? i / u : 0; };
    const res = [];
    for (const c of cands) {
      MB.poseAt(a, c.clip, c.k); a.o.rotation.order = 'YXZ'; a.o.rotation.set((c.tx || 0) * Math.PI / 2048, c.yaw * Math.PI / 2048, 0); a.o.scale.setScalar(c.s);
      let q = [0, 0]; const put = q => a.o.position.set(...c.pos.map((v, i) => v + (o.u ? o.u[i] * q[0] + o.v[i] * q[1] : 0)));
      const F = q => { put(q); rmask(); const r = st(R); return r.n < 30 ? null : [r.cx - ms.cx, r.cy - ms.cy]; };
      if (o.u) for (let it = 0; it < (o.it ?? 3); it++) {
        const r = F(q); if (!r) break; const h = o.h || 60, r1 = F([q[0] + h, q[1]]), r2 = F([q[0], q[1] + h]); if (!r1 || !r2) break;
        const J = [[(r1[0] - r[0]) / h, (r2[0] - r[0]) / h], [(r1[1] - r[1]) / h, (r2[1] - r[1]) / h]], det = J[0][0] * J[1][1] - J[0][1] * J[1][0]; if (!det) break;
        let dq = [-(J[1][1] * r[0] - J[0][1] * r[1]) / det, -(-J[1][0] * r[0] + J[0][0] * r[1]) / det];
        const L = Math.hypot(...dq), mx = o.max || 800; if (L > mx) dq = dq.map(v => v * mx / L);
        q = [q[0] + dq[0], q[1] + dq[1]];
      }
      put(q); rmask(); res.push({...c, pos: a.o.position.toArray().map(Math.round), iou: +iou().toFixed(3)}); MB._R = R.slice(); MB._M = M;
    }
    Object.assign(a, {clip: sv.clip, W: sv.W, f: sv.f, fr: sv.fr, blend: sv.blend, xb: sv.xb, pfade: sv.pfade}); a.o.position.copy(sv.p); a.o.rotation.copy(sv.r); a.o.scale.setScalar(sv.s); actorPose(a);
    A.forEach((x, i) => x.o.visible = vis[i]);
    return res.sort((p, q) => q.iou - p.iou);
  };
  // pose keys by overlap: actor id as the editor poses it at frame f (its clip frame, place, key pose), with per-coordinate
  // turns (a.poseAdd, events.js poseAddAll) and optionally its origin along world directions o.move = [u, v, ...] searched by
  // coordinate descent to maximise the IoU with movie mask M over roi. o.coords: the coordinates to turn (default all,
  // root first), o.steps: turn steps in 4096ths (halved in turn), o.mstep: the first origin step. Every other actor is
  // hidden while it runs except o.keep (actor ids drawn as occluders: the render mask is then only the part of the actor
  // they leave visible). o.valid: pixels that count (1), e.g. MB.P6 > 45 where a dark body can be seen at all; o.reg:
  // IoU lost per 1024 of turn (prefers small turns); o.kp: [{k, px: [col, row], w}] points the movie shows (a mouth):
  // the centroid of coordinate k's corners should project to px, w IoU lost per 100 px off. Returns {pose, pos, iou0,
  // iou, kp (px off per point), evals}; leaves the actor as the editor had it. o.lim: {coordinate: largest turn per axis}
  // (the turns are free Euler offsets with no joint limits of their own: a jaw swung 130 degrees to reach a mouth point)
  MB.fitPose = (id, f, M, roi, o = {}) => {
    const cam = MB.edCam(f), a = MB.act(id), n = a.clip ? a.clip.n : a.meta.coords;
    const sv = {pa: a.poseAdd, p: a.o.position.clone()};
    const A = MB.acts().filter(x => x.o), vis = A.map(x => x.o.visible);
    A.forEach((x, i) => x.o.visible = !!(o.keep && o.keep.includes(x.id) && vis[i] && x !== a));
    const bg = MB.render(cam, 320, 240, MB.rtB).slice(); a.o.visible = true;
    const R = new Uint8Array(320 * 192);
    const rmask = () => {
      const p = MB.render(cam, 320, 240, MB.rtB); R.fill(0);
      for (let gy = 24; gy < 216; gy++) for (let x = 0; x < 320; x++) { const i = (gy * 320 + x) * 4; if (Math.abs(bg[i] - p[i]) + Math.abs(bg[i + 1] - p[i + 1]) + Math.abs(bg[i + 2] - p[i + 2]) > 12) R[(215 - gy) * 320 + x] = 1; }
    };
    const V = o.valid;
    const iou = () => { let i = 0, u = 0; for (let y = roi[1]; y <= roi[3]; y++) for (let x = roi[0]; x <= roi[2]; x++) { const j = y * 320 + x; if (V && !V[j]) continue; const p = M[j], q = R[j]; if (p && q) i++; if (p || q) u++; } return u ? i / u : 0; };
    const D = new Map(sv.pa ? [...sv.pa].map(([k, v]) => [k, v.slice()]) : []), T = (o.move || []).map(() => 0);
    let evals = 0;
    // a kp with idx pins the centroid of those vertices instead of coordinate k's (one end of a prop: MB.endIdx)
    const c3 = MB.cam3(cam), KI = (o.kp || []).map(q => q.idx || a.meta.corners.map((c, i) => c[3] === q.k ? i : -1).filter(i => i >= 0));
    const kpOff = () => {
      if (!o.kp) return [];
      a.o.updateMatrixWorld(true); const P = a.mesh.geometry.attributes.position.array, W = a.mesh.matrixWorld, v = new THREE.Vector3();
      return o.kp.map((q, j) => {
        const I = KI[j]; let x = 0, y = 0, z = 0; for (const i of I) { x += P[i * 3]; y += P[i * 3 + 1]; z += P[i * 3 + 2]; }
        v.set(x / I.length, y / I.length, z / I.length).applyMatrix4(W).project(c3);
        const px = (v.x + 1) / 2 * 320, py = (1 - v.y) / 2 * 240 - 24;
        // q.line [[c, r], [c, r]]: the distance to that line (a bar end hidden past the frame edge, on the bar's visible line)
        if (q.line) { const [[x1, y1], [x2, y2]] = q.line, L = Math.hypot(x2 - x1, y2 - y1); return Math.abs((x2 - x1) * (y1 - py) - (x1 - px) * (y2 - y1)) / L; }
        return Math.hypot(px - q.px[0], py - q.px[1]);
      });
    };
    // o.anchor: [{k, at: [x, z], w}] keeps coordinate k's centroid over a floor spot (game x, z; w IoU lost per 100 units
    // off): planted feet. A silhouette barely fixes depth, and free fits let the body jump 1000 units at the camera
    const AI = (o.anchor || []).map(q => a.meta.corners.map((c, i) => c[3] === q.k ? i : -1).filter(i => i >= 0));
    const ancOff = () => {
      if (!o.anchor) return [];
      a.o.updateMatrixWorld(true); const P = a.mesh.geometry.attributes.position.array, W = a.mesh.matrixWorld, v = new THREE.Vector3();
      return o.anchor.map((q, j) => {
        const I = AI[j]; let x = 0, y = 0, z = 0; for (const i of I) { x += P[i * 3]; y += P[i * 3 + 1]; z += P[i * 3 + 2]; }
        root.worldToLocal(v.set(x / I.length, y / I.length, z / I.length).applyMatrix4(W));
        return Math.hypot(v.x - q.at[0], v.z - q.at[1]);
      });
    };
    // o.front: [{idx, k, gap, w}] keeps those vertices' centroid at least gap units nearer the camera than coordinate k's
    // (the bar across the body: 2D keypoints alone happily put it behind the chest, and it vanishes)
    const FK = (o.front || []).map(q => a.meta.corners.map((c, i) => c[3] === q.k ? i : -1).filter(i => i >= 0));
    const frontOff = () => {
      if (!o.front) return [];
      a.o.updateMatrixWorld(true); const P = a.mesh.geometry.attributes.position.array, W = a.mesh.matrixWorld, v = new THREE.Vector3();
      const dist = I => { let x = 0, y = 0, z = 0; for (const i of I) { x += P[i * 3]; y += P[i * 3 + 1]; z += P[i * 3 + 2]; } return v.set(x / I.length, y / I.length, z / I.length).applyMatrix4(W).distanceTo(c3.position); };
      return o.front.map((q, j) => Math.max(0, dist(q.idx) - (dist(FK[j]) - (q.gap || 0))));
    };
    const turn = () => { let t = 0; for (const v of D.values()) t += Math.abs(v[0]) + Math.abs(v[1]) + Math.abs(v[2]); return t / 1024; };
    const score = () => {
      a.poseAdd = D.size ? D : null;
      if (o.move) a.o.position.set(...[sv.p.x, sv.p.y, sv.p.z].map((v, i) => v + o.move.reduce((s, u, j) => s + u[i] * T[j], 0)));
      actorPose(a); rmask(); evals++; let s = iou() - (o.reg || 0) * turn();
      if (o.kp) kpOff().forEach((d, j) => s -= (o.kp[j].w ?? 0.3) * d / 100);
      if (o.anchor) ancOff().forEach((d, j) => s -= (o.anchor[j].w ?? 0.1) * d / 100);
      if (o.front) frontOff().forEach((d, j) => s -= (o.front[j].w ?? 1) * d / 100);
      return s;
    };
    let best = score(); const iou0 = iou(), kp0 = kpOff().map(d => +d.toFixed(1)), an0 = ancOff().map(Math.round);
    const coords = o.coords || [...Array(n).keys()];
    // o.scan: {coordinate: [axes]} swept over -lim..lim (o.lim, else 2048) in 256 steps before the descent, one axis at a
    // time keeping the best: a raised arm is more than 90 degrees from a clip's lowered one, past what single steps climb
    if (o.scan) for (let rep = 0; rep < 2; rep++) for (const [ks, axes] of Object.entries(o.scan)) for (const ax of axes) {
      const k = +ks, r = D.get(k) || [0, 0, 0], lm = (o.lim && o.lim[k]) || 2048, was = r[ax]; let bv = was;
      D.set(k, r);
      for (let v = -lm; v <= lm; v += 256) { if (v === was) continue; r[ax] = v; const sc = score(); if (sc > best + 1e-4) { best = sc; bv = v; } }
      r[ax] = bv; if (!r[0] && !r[1] && !r[2]) D.delete(k);
    }
    for (const st of o.steps || [512, 256, 128, 64, 32]) {
      for (let pass = 0, better = true; better && pass < (o.passes || 3); pass++) {
        better = false;
        if (o.move) for (let j = 0; j < o.move.length; j++) for (const sg of [1, -1]) {
          const ms = (o.mstep || 200) * st / 512; T[j] += sg * ms; const v = score();
          if (v > best + 1e-4) { best = v; better = true; } else T[j] -= sg * ms;
        }
        for (const k of coords) for (let ax = 0; ax < 3; ax++) for (const sg of [1, -1]) {
          const r = D.get(k) || [0, 0, 0], was = r[ax], lm = o.lim && o.lim[k];
          if (lm !== undefined && Math.abs(was + sg * st) > lm) continue;
          r[ax] = was + sg * st; D.set(k, r); const v = score();
          if (v > best + 1e-4) { best = v; better = true; } else { r[ax] = was; if (!r[0] && !r[1] && !r[2]) D.delete(k); }
        }
      }
    }
    score(); MB._R = R.slice(); MB._M = M; const iouEnd = iou(), kpEnd = kpOff().map(d => +d.toFixed(1)), anEnd = ancOff().map(Math.round);
    const pose = {}; for (const [k, v] of [...D].sort((p, q) => p[0] - q[0])) if (v[0] || v[1] || v[2]) pose[k] = v.map(x => ((x % 4096) + 6144) % 4096 - 2048);
    const pos = a.o.position.toArray().map(Math.round);
    a.poseAdd = sv.pa; a.o.position.copy(sv.p); actorPose(a); A.forEach((x, i) => x.o.visible = vis[i]);
    return {pose, pos, iou0: +iou0.toFixed(3), iou: +iouEnd.toFixed(3), kp0, kp: kpEnd, an0, an: anEnd, evals};
  };
  // every coordinate's centroid of actor id as the editor poses it at frame f, projected to movie [col, row] (null when the
  // coordinate has no corners): where the remake puts a hand or a foot, to compare with points read off the movie
  MB.coordPx = (id, f) => {
    const cam = MB.edCam(f), a = MB.act(id), c3 = MB.cam3(cam); a.o.updateMatrixWorld(true);
    const P = a.mesh.geometry.attributes.position.array, W = a.mesh.matrixWorld, v = new THREE.Vector3(), S = {};
    a.meta.corners.forEach((c, i) => { const s = S[c[3]] || (S[c[3]] = [0, 0, 0, 0]); s[0] += P[i * 3]; s[1] += P[i * 3 + 1]; s[2] += P[i * 3 + 2]; s[3]++; });
    return Array.from({length: a.meta.coords}, (_, k) => { const s = S[k]; if (!s) return null; v.set(s[0] / s[3], s[1] / s[3], s[2] / s[3]).applyMatrix4(W).project(c3); return [Math.round((v.x + 1) / 2 * 320), Math.round((1 - v.y) / 2 * 240 - 24)]; });
  };
  // the movie-pixel box [c0, r0, c1, r1] of coordinate k's vertices (the head: hair top to chin) at frame f
  MB.coordBox = (id, f, k) => {
    const cam = MB.edCam(f), a = MB.act(id), c3 = MB.cam3(cam); a.o.updateMatrixWorld(true);
    const P = a.mesh.geometry.attributes.position.array, W = a.mesh.matrixWorld, v = new THREE.Vector3(), b = [1e9, 1e9, -1e9, -1e9];
    a.meta.corners.forEach((c, i) => { if (c[3] !== k) return; v.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).applyMatrix4(W).project(c3); const x = (v.x + 1) / 2 * 320, y = (1 - v.y) / 2 * 240 - 24; b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); });
    return b.map(Math.round);
  };
  // the two ends of a long part of coordinate k (a bar in the hand): its vertices projected on their principal axis, the
  // last frac at each end. far = the end away from coordinate ref's centroid (the forearm: the tip, not the grip).
  // Returns {far, near} vertex index lists for an o.kp idx
  MB.endIdx = (id, f, k, ref, frac = 0.15) => {
    MB.edCam(f); const a = MB.act(id), P = a.mesh.geometry.attributes.position.array;
    const I = a.meta.corners.map((c, i) => c[3] === k ? i : -1).filter(i => i >= 0), at = i => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    const m = [0, 1, 2].map(j => I.reduce((s, i) => s + P[i * 3 + j], 0) / I.length);
    const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; for (const i of I) { const d = at(i).map((v, j) => v - m[j]); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) C[r][c] += d[r] * d[c]; }
    let v = [1, 1, 1]; for (let it = 0; it < 50; it++) { const w = [0, 1, 2].map(r => C[r][0] * v[0] + C[r][1] * v[1] + C[r][2] * v[2]), n = Math.hypot(...w); v = w.map(x => x / n); }
    const t = I.map(i => [i, at(i).reduce((s, x, j) => s + (x - m[j]) * v[j], 0)]).sort((p, q) => p[1] - q[1]), n = Math.max(1, Math.round(I.length * frac));
    const lo = t.slice(0, n).map(p => p[0]), hi = t.slice(-n).map(p => p[0]);
    const R = a.meta.corners.map((c, i) => c[3] === ref ? i : -1).filter(i => i >= 0), rc = [0, 1, 2].map(j => R.reduce((s, i) => s + P[i * 3 + j], 0) / R.length);
    const dist = L => Math.hypot(...[0, 1, 2].map(j => L.reduce((s, i) => s + P[i * 3 + j], 0) / L.length - rc[j]));
    return dist(hi) > dist(lo) ? {far: hi, near: lo} : {far: lo, near: hi};
  };
  // coordinate k's centroid of actor id as the editor poses it at frame f, game coordinates (for o.anchor)
  MB.coordAt = (id, f, k) => {
    MB.edCam(f); const a = MB.act(id); a.o.updateMatrixWorld(true);
    const P = a.mesh.geometry.attributes.position.array, I = a.meta.corners.map((c, i) => c[3] === k ? i : -1).filter(i => i >= 0);
    let x = 0, y = 0, z = 0; for (const i of I) { x += P[i * 3]; y += P[i * 3 + 1]; z += P[i * 3 + 2]; }
    return root.worldToLocal(new THREE.Vector3(x / I.length, y / I.length, z / I.length).applyMatrix4(a.mesh.matrixWorld)).toArray().map(Math.round);
  };
  // movie | render with trial poses that are not written to the doc: rows of [f, pose or null, pos or null]
  MB.trialURL = async (id, rows) => {
    const w = 645, h = 202, c = document.createElement('canvas'); c.width = w; c.height = h * rows.length; const g = c.getContext('2d');
    for (let i = 0; i < rows.length; i++) {
      const [f, pose, pos] = rows[i];
      for (let rep = 0; rep < 2; rep++) {      // twice: the first can draw before the video frame arrives
        const cam = MB.edCam(f), a = MB.act(id), sv = {pa: a.poseAdd, p: a.o.position.clone()};
        if (pose) a.poseAdd = new Map(Object.entries(pose).map(([k, v]) => [+k, v])); if (pos) a.o.position.set(...pos); actorPose(a);
        await MB.shot(f / 30, cam, 'side'); await new Promise(q => setTimeout(q, 150));
        a.poseAdd = sv.pa; a.o.position.copy(sv.p); actorPose(a);
      }
      g.drawImage(MB.cv, 0, 0, 1290, 404, 0, i * h, w, h); g.fillStyle = '#ff0'; g.font = '14px monospace'; g.fillText('f' + f + (pose ? ' fit' : ''), 4, i * h + 14);
    }
    MB.close();
    return c.toDataURL('image/jpeg', 0.85);
  };
  // movie | mask rows (mk: f -> mask), and movie frames at sc x with a 20 px grid in movie pixels (for reading positions)
  MB.maskSheet = async (fr, mk) => {
    const c = document.createElement('canvas'); c.width = 640; c.height = 192 * fr.length; const g = c.getContext('2d');
    for (let j = 0; j < fr.length; j++) {
      const d = await MB.movPx(fr[j]), m = await mk(fr[j]), t = Object.assign(document.createElement('canvas'), {width: 320, height: 192}), tg = t.getContext('2d');
      tg.putImageData(new ImageData(new Uint8ClampedArray(d), 320, 192), 0, 0); g.drawImage(t, 0, 192 * j);
      const im = new ImageData(320, 192); for (let i = 0; i < m.length; i++) im.data.set(m[i] ? [255, 90, 0, 255] : [0, 0, 0, 255], 4 * i);
      tg.putImageData(im, 0, 0); g.drawImage(t, 320, 192 * j); g.fillStyle = '#ff0'; g.font = '13px monospace'; g.fillText('f' + fr[j], 3, 192 * j + 13);
    }
    return c.toDataURL('image/jpeg', 0.8);
  };
  // movie crops [x0, y0, x1, y1] of frames fr at scale sc, cols across, a grid line every 10 px (labelled every 20) to
  // read keypoints off; with id, that actor's coordinate centroids (MB.coordPx) as cyan dots and pts as magenta ones
  MB.cropSheet = async (fr, box, sc = 3, cols = 2, id, pts) => {
    const [x0, y0, x1, y1] = box, w = (x1 - x0) * sc, h = (y1 - y0) * sc, c = document.createElement('canvas');
    c.width = w * cols; c.height = h * Math.ceil(fr.length / cols); const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
    const t = Object.assign(document.createElement('canvas'), {width: 320, height: 192});
    for (let j = 0; j < fr.length; j++) {
      const d = await MB.movPx(fr[j]), ox = (j % cols) * w, oy = Math.floor(j / cols) * h; t.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(d), 320, 192), 0, 0);
      g.drawImage(t, x0, y0, x1 - x0, y1 - y0, ox, oy, w, h);
      g.font = '11px monospace'; g.lineWidth = 1;
      for (let x = Math.ceil(x0 / 10) * 10; x < x1; x += 10) { g.strokeStyle = x % 20 ? 'rgba(255,255,0,0.18)' : 'rgba(255,255,0,0.4)'; g.beginPath(); g.moveTo(ox + (x - x0) * sc + 0.5, oy); g.lineTo(ox + (x - x0) * sc + 0.5, oy + h); g.stroke(); if (x % 20 === 0) { g.fillStyle = '#ff0'; g.fillText(x, ox + (x - x0) * sc + 2, oy + 22); } }
      for (let y = Math.ceil(y0 / 10) * 10; y < y1; y += 10) { g.strokeStyle = y % 20 ? 'rgba(255,255,0,0.18)' : 'rgba(255,255,0,0.4)'; g.beginPath(); g.moveTo(ox, oy + (y - y0) * sc + 0.5); g.lineTo(ox + w, oy + (y - y0) * sc + 0.5); g.stroke(); if (y % 20 === 0) { g.fillStyle = '#ff0'; g.fillText(y, ox + 2, oy + (y - y0) * sc - 2); } }
      const dot = (p, col) => { if (!p) return; g.fillStyle = col; g.fillRect(ox + (p[0] - x0) * sc - 3, oy + (p[1] - y0) * sc - 3, 7, 7); };
      if (id !== undefined) MB.coordPx(id, fr[j]).forEach((p, k) => { dot(p, '#0ff'); if (p) { g.fillStyle = '#0ff'; g.fillText(k, ox + (p[0] - x0) * sc + 5, oy + (p[1] - y0) * sc + 4); } });
      if (pts && pts[j]) pts[j].forEach(p => dot(p, '#f0f'));
      g.strokeStyle = '#000'; g.strokeRect(ox + 0.5, oy + 0.5, w - 1, h - 1); g.font = '15px monospace'; g.fillStyle = '#0ff'; g.fillText('f' + fr[j], ox + w - 52, oy + 18);
    }
    return c.toDataURL('image/jpeg', 0.9);
  };
  MB.movSheet = async (fr, sc = 2) => {
    const c = document.createElement('canvas'); c.width = 320 * sc; c.height = 192 * sc * fr.length; const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
    for (let j = 0; j < fr.length; j++) {
      const d = await MB.movPx(fr[j]), t = Object.assign(document.createElement('canvas'), {width: 320, height: 192}); t.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(d), 320, 192), 0, 0);
      g.drawImage(t, 0, 192 * sc * j, 320 * sc, 192 * sc);
      g.strokeStyle = 'rgba(255,255,0,0.35)'; g.lineWidth = 1; g.font = '10px monospace'; g.fillStyle = '#ff0';
      for (let x = 0; x <= 320; x += 20) { g.beginPath(); g.moveTo(x * sc + 0.5, 192 * sc * j); g.lineTo(x * sc + 0.5, 192 * sc * (j + 1)); g.stroke(); if (x % 40 === 0) g.fillText(x, x * sc + 2, 192 * sc * j + 10); }
      for (let y = 0; y <= 192; y += 20) { g.beginPath(); g.moveTo(0, 192 * sc * j + y * sc + 0.5); g.lineTo(320 * sc, 192 * sc * j + y * sc + 0.5); g.stroke(); if (y % 40 === 0) g.fillText(y, 2, 192 * sc * j + y * sc - 2); }
      g.font = '14px monospace'; g.fillStyle = '#0ff'; g.fillText('f' + fr[j], 320 * sc - 50, 192 * sc * j + 16);
    }
    return c.toDataURL('image/jpeg', 0.88);
  };
  // a result padded past the tool's inline limit, so a small image is saved to a file instead of filling the context
  // (tools/dataurl.py skips the padding)
  MB.big = s => s.length > 60000 ? s : s + '|' + 'P'.repeat(60000 - s.length);
  // [movie mask, render mask, label] rows as a PNG: white both, red movie only, blue render only
  MB.maskURL = list => {
    const c = document.createElement('canvas'); c.width = 640; c.height = 384 * list.length; const g = c.getContext('2d');
    list.forEach(([M, R, lab], j) => {
      const im = new ImageData(320, 192);
      for (let i = 0; i < 320 * 192; i++) im.data.set(M[i] && R[i] ? [255, 255, 255, 255] : M[i] ? [220, 30, 30, 255] : R[i] ? [40, 90, 255, 255] : [0, 0, 0, 255], 4 * i);
      const t = Object.assign(document.createElement('canvas'), {width: 320, height: 192}); t.getContext('2d').putImageData(im, 0, 0);
      g.imageSmoothingEnabled = false; g.drawImage(t, 0, 384 * j, 640, 384); g.fillStyle = '#ff0'; g.font = '14px monospace'; g.fillText(lab, 4, 384 * j + 16);
    });
    return c.toDataURL('image/png');
  };

  // ---- MOV_9 shot 5 (static camera, the Hunter on a lit corridor): the setup the saved pose keys f300-344 were fitted with
  // (CUTSCENE_EDITOR.md section 14). Clean mask: background subtraction against f354 (the Hunter gone), opened 1, closed 2.
  MB.s5 = async f => { let m = await MB.bgMask(f, 354, 30); m = MB.morph(MB.morph(m, 1, true), 1, false); return MB.morph(MB.morph(m, 2, false), 2, true); };
  // movie keypoints: mouth = red pixels inside the mask, claws = pale grey pixels left / right of the centroid, feet = the
  // bottom 10 rows of the mask left / right ([col, row, pixel count], null under 3 pixels)
  MB.kp5 = async f => {
    const d = await MB.movPx(f), R = await MB.bgMask(f, 354, 30), M = await MB.s5(f);
    let bx = 0, bn = 0, top = 999, bot = -1; for (let y = 0; y < 192; y++) for (let x = 0; x < 320; x++) if (M[y * 320 + x]) { bx += x; bn++; top = Math.min(top, y); bot = Math.max(bot, y); }
    bx /= bn;
    const red = [0, 0, 0], cl = [[0, 0, 0], [0, 0, 0]];
    for (let y = 0; y < 192; y++) for (let x = 0; x < 320; x++) {
      const i = y * 320 + x, r = d[4 * i], g = d[4 * i + 1], b = d[4 * i + 2], L = 0.3 * r + 0.59 * g + 0.11 * b;
      if (M[i] && r > 60 && r > 1.3 * g && r > 1.15 * b) { red[0] += x; red[1] += y; red[2]++; }
      if (R[i] && L > 100 && Math.max(r, g, b) - Math.min(r, g, b) < 50) { const s = x < bx ? 0 : 1; cl[s][0] += x; cl[s][1] += y; cl[s][2]++; }
    }
    const ft = [[0, 0, 0], [0, 0, 0]];
    for (let y = Math.max(top, bot - 10); y <= bot; y++) for (let x = 0; x < 320; x++) if (M[y * 320 + x]) { const s = x < bx ? 0 : 1; ft[s][0] += x; ft[s][1] += y; ft[s][2]++; }
    const c = q => q[2] >= 3 ? [Math.round(q[0] / q[2]), Math.round(q[1] / q[2]), q[2]] : null;
    return {f, bx: Math.round(bx), top, bot, mouth: c(red), clawL: c(cl[0]), clawR: c(cl[1]), footL: c(ft[0]), footR: c(ft[1])};
  };
  // the mouth pins the head (coordinate 6), not the jaw: on the jaw (11) the fit swung it 130 degrees to reach the point
  MB.kpf5 = async f => { const k = await MB.kp5(f); return k.mouth ? [{k: 6, px: k.mouth, w: 0.3}] : undefined; };
  // largest turn per OBJ_1C coordinate (free Euler turns have no joint limits of their own)
  MB.lim5 = {1: 256, 2: 384, 3: 512, 4: 512, 5: 1024, 6: 384, 7: 1024, 8: 512, 9: 512, 10: 1024, 11: 128, 12: 1024, 13: 256, 14: 256, 15: 512, 16: 512};
  MB.o5 = {roi: [0, 0, 319, 191], passes: 3, move: [[1, 0, 0], [0, 0, 1]], mstep: 100, reg: 0.005, coords: [...Array(16)].map((_, i) => i + 1), lim: MB.lim5};
  // mouth on the head plus the claws when the detector saw at least 20 pale pixels (it fails on raised arms: read those by eye)
  MB.kpf5b = async f => {
    const k = await MB.kp5(f), o = [];
    if (k.mouth) o.push({k: 6, px: k.mouth, w: 0.3});
    if (k.clawL && k.clawL[2] >= 20) o.push({k: 16, px: k.clawL, w: 0.3});   // 16 is screen left when facing the camera
    if (k.clawR && k.clawR[2] >= 20) o.push({k: 15, px: k.clawR, w: 0.3});
    return o.length ? o : undefined;
  };
  MB.o5b = {...MB.o5, lim: {...MB.lim5, 5: 1536, 7: 1536, 10: 2048, 12: 2048}};   // arms may go overhead
  // shot 6 (backlit, flickering grating lamps, ~2 px camera drift): plate = median of f384-394 (the Hunter is gone), mask =
  // plate - frame > 25, and only pixels where the plate is brighter than 45 count (a dark body is invisible on the dark
  // grating). Lott (1000) stays drawn as an occluder. A pale raised claw is missing from this mask: pin it with a keypoint.
  // await MB.shot6(); then MB.fitM / MB.fitPose with MB.s6 and MB.o6
  MB.shot6 = async () => {
    if (!MB.P6) MB.P6 = await MB.plate([384, 385, 386, 387, 388, 389, 390, 391, 392, 393, 394]);
    MB.V6 = MB.P6.map(v => v > 45 ? 1 : 0);
    MB.s6 = f => MB.plateMask(f, MB.P6);
    MB.o6 = {...MB.o5, roi: [0, 0, 319, 165], keep: [1000], valid: MB.V6};
    return MB.V6.reduce((s, v) => s + v, 0);
  };
  // every frame (step 2) of every clip with at least minF frames, at one yaw / scale / origin: candidates for MB.fitM
  MB.clipCands = (id, yaw, s, pos, minF = 10) => {
    const a = MB.act(id), C = [];
    a.meta.clips.forEach((c, i) => { if (c.frames >= minF) for (let k = 0; k < c.frames; k += 2) C.push({clip: i, k, yaw, s, pos}); });
    return C;
  };
  // the roar recipe (f248-298): key f gets clip frame c ({clip, k, pos} from MB.fitM over MB.clipCands), its origin moved
  // so coordinate 1 (pelvis) stands over floor spot at, then a pose fit anchored there. Writes the base to the key, not
  // the pose (write r.pose / r.pos after looking at MB.trialURL)
  MB.fitClipPose = async (id, f, c, mk, opt, at, kpf = MB.kpf5b) => {
    ceApi.edit(`f${f} base ${c.clip}/${c.k}`, () => { const k = cutActorKey(CE.doc, id, f); k.clip = c.clip; k.cframe = c.k; k.pos = c.pos.slice(); delete k.pose; return true; });
    const p = MB.coordAt(id, f, 1);
    ceApi.edit(`f${f} anchor`, () => { const k = cutActorKey(CE.doc, id, f); k.pos = [Math.round(c.pos[0] + at[0] - p[0]), 0, Math.round(c.pos[2] + at[1] - p[2])]; return true; });
    return MB.fitPose(id, f, await mk(f), opt.roi, {...opt, kp: kpf ? await kpf(f) : undefined, reg: 0.01, anchor: [{k: 1, at, w: 0.1}]});
  };
  // fit and write pose keys for frames (every 2nd: the movie is 15 fps) of actor id: each frame is seeded from store[f - 2]
  // (the previous fit), fitted, and written to the document with ceApi.edit. Seeding chains drift: over f248-298 the torso
  // twisted; it held over f300-336, where every frame stays close to the clip pose. e.g.
  // await MB.fitRun(245, [300, 302], MB.s5, MB.o5, window._s5 = {}, MB.kpf5)
  MB.fitRun = async (id, frames, mk, opt, store, kpf) => {
    const out = [];
    for (const f of frames) {
      const prev = store[f - 2];
      ceApi.edit(`f${f} pose seed`, () => { const k = cutActorKey(CE.doc, id, f); if (prev) { k.pose = JSON.parse(JSON.stringify(prev.pose)); k.pos = prev.pos.slice(); } return true; });
      const M = await mk(f), kp = kpf ? await kpf(f) : undefined;
      const r = MB.fitPose(id, f, M, opt.roi, {...opt, kp, steps: prev ? [256, 128, 64, 32] : [512, 256, 128, 64, 32]});
      ceApi.edit(`f${f} pose fit`, () => { const k = cutActorKey(CE.doc, id, f); k.pose = r.pose; k.pos = r.pos; return true; });
      store[f] = r; out.push(`${f}: ${r.iou0}->${r.iou}${r.kp.length ? ' kp' + r.kp : ''}`);
    }
    return out.join(' ');
  };
})();
