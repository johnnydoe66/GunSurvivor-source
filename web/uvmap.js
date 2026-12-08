// "texture + UV" panel: the model's atlas with its UV shells drawn over it, one colour per coord (submesh), so
// a suspect face can be checked against the art it samples. Nothing here touches the scene - it reads the same
// atlas pixels the mesh samples (cur.bin, the first A.w * A.h * 4 bytes) and the same corner UVs.
let uvZoom = 4, uvCoord = -1;      // -1 = every coord

function uvOpen() {
  if (!cur || cur.kind !== 'cat') return;
  $('uvPanel').style.display = 'block';
  uvFillCoords();
  uvDraw();
}

function uvFillCoords() {
  const sel = $('uvCoord');
  if (+sel.dataset.for === cur.d.coords && sel.options.length) return;
  sel.innerHTML = '<option value="-1">all submeshes</option>';
  const used = new Set(cur.d.corners.filter(c => c[8] >= 0).map(c => c[3]));
  [...used].sort((a, b) => a - b).forEach(i => sel.add(new Option('coord ' + i, i)));
  sel.dataset.for = cur.d.coords;
}

function uvDraw() {
  const A = cur.d.atlas, px = new Uint8ClampedArray(cur.bin, 0, A.w * A.h * 4);
  const cv = $('uvCanvas'), z = uvZoom;
  cv.width = A.w * z; cv.height = A.h * z;
  const g = cv.getContext('2d');
  g.imageSmoothingEnabled = false;
  const src = document.createElement('canvas');
  src.width = A.w; src.height = A.h;
  src.getContext('2d').putImageData(new ImageData(px, A.w, A.h), 0, 0);
  g.fillStyle = '#101010'; g.fillRect(0, 0, cv.width, cv.height);
  g.drawImage(src, 0, 0, cv.width, cv.height);
  // tile borders: one 256x256 tile per (page, depth, CLUT), the same grid the UVs are indexed into
  const cols = A.w / 256;
  g.strokeStyle = '#ffffff40'; g.lineWidth = 1;
  A.tiles.forEach((t, i) => {
    const x = (i % cols) * 256 * z, y = Math.floor(i / cols) * 256 * z;
    g.strokeRect(x + 0.5, y + 0.5, 256 * z - 1, 256 * z - 1);
    g.fillStyle = '#ffffffc0'; g.font = '11px monospace';
    g.fillText(`tile ${i}  page ${t.page}  ${[4, 8, 16][t.bpp]}bpp`, x + 4, y + 13);
  });
  const C = cur.d.corners;
  let drawn = 0;
  for (let i = 0; i < C.length; i += 3) {
    if (C[i][8] < 0) continue;
    if (uvCoord >= 0 && C[i][3] !== uvCoord) continue;
    const tu = C[i][8] % cols, tv = Math.floor(C[i][8] / cols);
    const p = [0, 1, 2].map(k => [(tu * 256 + C[i + k][9] + 0.5) * z, (tv * 256 + C[i + k][10] + 0.5) * z]);
    g.strokeStyle = PARTCOL[C[i][3] % PARTCOL.length] + '';
    g.strokeStyle = '#' + new THREE.Color(PARTCOL[C[i][3] % PARTCOL.length]).getHexString();
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(p[0][0], p[0][1]); g.lineTo(p[1][0], p[1][1]); g.lineTo(p[2][0], p[2][1]); g.closePath();
    g.stroke();
    drawn++;
  }
  $('uvInfo').textContent = `${cur.d.id}  atlas ${A.w}x${A.h}  ${A.tiles.length} tile(s)  ${drawn} triangles` +
    (uvCoord >= 0 ? `  (coord ${uvCoord} only)` : '') + `  zoom x${z}`;
}

addEventListener('DOMContentLoaded', () => {
  $('uvBtn').onclick = uvOpen;
  $('uvClose').onclick = () => { $('uvPanel').style.display = 'none'; };
  $('uvZoom').onchange = () => { uvZoom = +$('uvZoom').value; uvDraw(); };
  // wheel zoom, anchored on the pointer: the panel scrolls a canvas far larger than itself, so
  // zooming about its top-left would send whatever you were looking at off the edge
  $('uvPanel').addEventListener('wheel', e => {
    if (!cur || $('uvPanel').style.display === 'none') return;
    e.preventDefault();
    const box = $('uvPanel'), cv = $('uvCanvas');
    const r = cv.getBoundingClientRect();
    const ax = (e.clientX - r.left) / uvZoom, ay = (e.clientY - r.top) / uvZoom;   // atlas pixel under the cursor
    const steps = [1, 2, 4, 8, 16];
    let i = steps.indexOf(uvZoom);
    if (i < 0) i = 2;
    i = Math.max(0, Math.min(steps.length - 1, i + (e.deltaY < 0 ? 1 : -1)));
    if (steps[i] === uvZoom) return;
    uvZoom = steps[i];
    $('uvZoom').value = String(uvZoom);
    uvDraw();
    box.scrollLeft += ax * uvZoom - (e.clientX - cv.getBoundingClientRect().left);
    box.scrollTop += ay * uvZoom - (e.clientY - cv.getBoundingClientRect().top);
  }, {passive: false});
  $('uvCoord').onchange = () => { uvCoord = +$('uvCoord').value; uvDraw(); };
});
