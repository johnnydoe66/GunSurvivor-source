// NOT THE GAME: the viewer's display modes on every piece of geometry the viewer ADDS to a room (user rule 2026-11-24:
// "include all the new geometry into textured wireframe and submesh view mode"). The room's own meshes get them from
// catApplyToggles; the added pieces (pipes, ceilings, rebuilt rooms, door remodels, lobby, tower, tunnels ...) live in
// their modules' own groups and never went through it. Each frame: wireframe ('wire', textured lines), wire overlay
// ('wireov') and the submesh wash ('parts', per-vertex game coord colours when the module gave geometry.userData.pcol,
// else one colour per piece).
// New modules: add your root to GM_ROOTS below (or tag the root userData.geoModes = true and add it under scene).
// Skipped: sprites, points, instanced meshes, see-through effects (transparent materials), and meshes that handle the
// modes themselves (userData.wtMain, walltop.js).
function gmRoots() {
  const r = [], g = (o) => { if (o) r.push(o); }, each = (m) => { if (m) for (const k in m) g(m[k]); };
  if (typeof DS !== 'undefined') g(DS.grp);       // doorset.js: the user's door remodels
  if (typeof HLS !== 'undefined') g(HLS.grp);     // hosplobby.js
  if (typeof M3S !== 'undefined') g(M3S.grp);     // mansion3d.js
  if (typeof NRS !== 'undefined') each(NRS.grp);  // nearroom.js
  if (typeof S3S !== 'undefined') g(S3S.grp);     // sewer3d.js
  if (typeof T3S !== 'undefined') each(T3S.grp);  // tunnel3d.js
  if (typeof TW3S !== 'undefined') g(TW3S.grp);   // tower3d.js
  if (typeof WT !== 'undefined') g(WT.grp);       // walltop.js (its main walls do the modes themselves)
  if (typeof PF !== 'undefined') g(PF.grp);       // pipefx.js
  if (typeof SFX !== 'undefined') g(SFX.grp);     // streetfx.js (opaque pieces only)
  if (typeof scene !== 'undefined') for (const c of scene.children) if (c.userData.geoModes) g(c);
  return r;
}
const GM = {seen: new Set()};
function gmPcol(m) {   // no per-vertex coords from the module: the whole piece in one submesh colour
  const g = m.geometry, n = g.attributes.position.count, pc = new Float32Array(n * 3), col = new THREE.Color();
  const k = (GM.next = (GM.next || 0) + 1);
  col.set(typeof PARTCOL !== 'undefined' ? PARTCOL[k % PARTCOL.length] : 0x808080);
  for (let i = 0; i < n; i++) { pc[i * 3] = col.r; pc[i * 3 + 1] = col.g; pc[i * 3 + 2] = col.b; }
  g.userData.pcol = pc;
}
function gmTick() {
  requestAnimationFrame(gmTick);
  if (typeof scene === 'undefined') return;
  const ck = i => { const e = document.getElementById(i); return !!(e && e.checked); };
  const wire = ck('wire'), parts = ck('parts'), wov = ck('wireov') && !wire;
  const now = new Set();
  for (const root of gmRoots()) root.traverse(m => {
    if (!m.isMesh || m.isInstancedMesh || !m.material || Array.isArray(m.material)) return;
    const u = m.userData;
    if (u.wtMain || u.gmTwin || (m.parent && m.parent.userData.gmTwin)) return;
    if (m.parent && m.parent.isMesh && (m.parent.userData.over === m || m.parent.userData.wov === m)) return;   // our own twins
    if (!u.gmOk) {
      if (m.material.transparent || !m.geometry.attributes.position) { u.gmOk = -1; return; }
      u.gmOk = 1; u.both = m.material.side === THREE.DoubleSide; u.otb = !!m.geometry.attributes.otb;
    }
    if (u.gmOk < 0) return;
    now.add(m);
    if (m.material.wireframe !== wire) { m.material.wireframe = wire; m.material.needsUpdate = true; }
    if (parts && !m.geometry.userData.pcol) gmPcol(m);
    if (typeof catPartsOverlay === 'function' && (parts || u.over)) { catPartsOverlay(m, parts); if (u.over) u.over.userData.gmTwin = 1; }
    if (typeof wireOverlay === 'function' && (wov || u.wov)) { wireOverlay(m, wov); if (u.wov) u.wov.userData.gmTwin = 1; }
  });
  GM.stat = {meshes: now.size, wire, parts, wov};
}
requestAnimationFrame(gmTick);
