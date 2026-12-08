// Pictures for the options menu's preview column (settings.js, BUGS 41). NOT loaded by index.html: a pane harness.
// In game mode, in the room to shoot: `await import('./menuthumbs.js?v=' + Date.now()).then(m => m.shoot())`.
// The game is held (menuPause) so every pair shows the same moment; each option is flipped through its own control,
// the canvas grabbed (crop = fraction of the canvas; zoom crops are scaled up nearest so a dither or a band shows), and
// the option put back. A pair whose two pictures do not differ is not kept (the menu then says why). Each picture is
// PUT to captures/menu_thumbs/<file>.json as a data URL; tools/menu_thumbs.py writes viewer/menu_thumbs/.
const W = 680, H = 510;   // 2x the preview cell (340 x 255)
const FULL = [0, 0, 1, 1];
// [id, crop, needs (ids switched on first, '!id' off first; put back after), zoom]
export const SHOTS = [
  ['band15', [0.22, 0.12, 0.20, 0.15], ['!envLight'], 1],   // the band pass runs without enhanced lighting only          // crops: the church (0/000) from its game-mode arrival
  ['psxDither', [0.22, 0.12, 0.20, 0.15], [], 1],
  ['psxDitherScale', [0.22, 0.12, 0.20, 0.15], ['psxDither'], 1],
  ['tex', FULL],
  ['cull', FULL],
  ['roOn', FULL],
  ['roUp', [0.56, 0.12, 0.30, 0.14], ['roOn'], 1],
  ['roUpEdge', [0.62, 0.15, 0.16, 0.08], ['roOn', 'roUp'], 1],
  ['envLight', FULL],
  ['envSmooth', [0.25, 0.25, 0.40, 0.40], ['envLight'], 1],
  ['envShadow', FULL, ['envLight']],
  ['envPropShadow', FULL, ['envLight']],
  ['envWindow', FULL, ['envLight']],
  ['envCandles', [0.56, 0.10, 0.36, 0.27], ['envLight']],
  ['fxShow', FULL],
];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const frames = n => new Promise(r => { const f = () => (--n <= 0 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });
const $ = id => document.getElementById(id);

function grab(crop, zoom) {
  const s = renderer.domElement, sw = s.width, sh = s.height;
  let w = crop[2] * sw, h = crop[3] * sh;
  if (w / h > W / H) w = h * W / H; else h = w * H / W;          // 4:3 inside the crop, centred
  const x = crop[0] * sw + (crop[2] * sw - w) / 2, y = crop[1] * sh + (crop[3] * sh - h) / 2;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'); g.imageSmoothingEnabled = !zoom;
  g.drawImage(s, x, y, w, h, 0, 0, W, H);
  return c;
}
function diff(a, b, t) {   // share of pixels that changed by more than t in any channel (12; 2 in a zoom crop: a band or a dither is under 8)
  const A = a.getContext('2d').getImageData(0, 0, W, H).data, B = b.getContext('2d').getImageData(0, 0, W, H).data;
  let n = 0;
  for (let i = 0; i < A.length; i += 4) if (Math.abs(A[i] - B[i]) > t || Math.abs(A[i + 1] - B[i + 1]) > t || Math.abs(A[i + 2] - B[i + 2]) > t) n++;
  return n / (W * H);
}
async function put(name, c) {
  const r = await fetch('/captures/menu_thumbs/' + name + '.json', {method: 'PUT', body: JSON.stringify({name, data: c.toDataURL('image/jpeg', 0.88)})});
  if (!r.ok) throw new Error(name + ': ' + r.status);
}
// set a control: a checkbox to on / off, a select to an index
async function set(id, v) {
  const el = $(id); if (!el) return;
  if (el.type === 'checkbox') { if (el.checked !== !!v) el.click(); }
  else if (el.tagName === 'SELECT') { if (el.selectedIndex !== v) { el.selectedIndex = v; for (const k of ['input', 'change']) el.dispatchEvent(new Event(k, {bubbles: true})); } }
}
const get = id => { const el = $(id); return el.type === 'checkbox' ? el.checked : el.selectedIndex; };
async function settle(id) { await sleep(/^ro/.test(id) ? 4000 : 700); await frames(4); }

export async function shoot(only) {
  const w = GVM.on && GVM.worker; if (w) w.postMessage({type: 'menuPause', on: true});
  await sleep(1200);
  const out = {}, log = [];
  try {
    for (const [id, crop, needs = [], zoom = 0] of SHOTS) {
      if (only && !only.includes(id)) continue;
      const el = $(id); if (!el) { log.push(id + ': no control'); continue; }
      const nd = needs.map(n => [n.replace('!', ''), n[0] !== '!']), keep = nd.map(([n]) => [n, get(n)]), was = get(id);
      for (const [n, on] of nd) await set(n, $(n).tagName === 'SELECT' ? (on ? 1 : 0) : on);
      const vals = el.tagName === 'SELECT' ? [...el.options].map((o, i) => i) : [false, true], pics = [];
      for (const v of vals) { await set(id, v); await settle(id); pics.push(grab(crop, zoom)); }
      await set(id, was); for (const [n, v] of keep.reverse()) await set(n, v); await settle(id);
      const d = Math.max(...pics.slice(1).map(p => diff(pics[0], p, zoom ? 2 : 12)));
      if (d < 0.002) { out[id] = {why: 'No visible change in this view.', d}; log.push(id + ': no change ' + d.toFixed(4)); continue; }
      if (el.tagName === 'SELECT') {
        out[id] = {files: [], d};
        for (let i = 0; i < pics.length; i++) { await put(id + '_' + i, pics[i]); out[id].files.push(id + '_' + i + '.jpg'); }
      } else { await put(id + '_off', pics[0]); await put(id + '_on', pics[1]); out[id] = {off: id + '_off.jpg', on: id + '_on.jpg', d}; }
      log.push(id + ': ' + (100 * d).toFixed(1) + '% changed');
    }
  } finally { if (w) w.postMessage({type: 'menuPause', on: false}); }
  await fetch('/captures/menu_thumbs/index.json', {method: 'PUT', body: JSON.stringify(out)});
  return log;
}
