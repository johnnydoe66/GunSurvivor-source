// Pane-test helpers for the OTS mod: paste into the page once (it stores itself in sessionStorage 'ogHelpers'), then
// after each load: eval(sessionStorage.getItem('ogHelpers')).
// ogH.aim(k, c): point the OTS centre ray (the shot goes along it) at actor slot k's coordinate c: a direct set from
// the camera, then screen-error steps. ogH.fire(): one click through fps.js. ogH.peek(a, n) / ogH.rec(k): game RAM.
// ogH.gore(cfg): otsgore_w.js settings + headless-walk state. Slot 2 of the pane's F9 menu: 7/0 street, the zombie
// (k 0) grabbing Ark at load (hp 79), released at ~2.5 s, stands at ~1800, walks in at ~5 s; send
// {type:'cheat', hp:true, ammo:true} first or Ark dies.
window.ogH = {
  wait: ms => new Promise(r => setTimeout(r, ms)),
  pos(k, c) { const a = GVM.map && GVM.map.get(k); return a ? ogCoordPos(a, c) : null; },
  async aim(k, c, n = 10, tol = 0.01) {
    const out = [];
    { const d = this.pos(k, c).sub(camera.position); fps.g = ((Math.atan2(-d.x, d.z) * 2048 / Math.PI) % 4096 + 4096) % 4096; fps.p = Math.max(FPS_PMIN, Math.min(FPS_PMAX, Math.asin(d.y / d.length()))); fpsSend(); await this.wait(150); }
    for (let i = 0; i < n; i++) {
      const p = this.pos(k, c).project(camera); out.push([+p.x.toFixed(3), +p.y.toFixed(3)]);
      if (Math.abs(p.x) < tol && Math.abs(p.y) < tol) break;
      const t = Math.tan(camera.fov * Math.PI / 360);
      fps.g = (fps.g + Math.atan(p.x * t * camera.aspect) * 2048 / Math.PI * 0.7 + 4096) % 4096;
      fps.p = Math.max(FPS_PMIN, Math.min(FPS_PMAX, fps.p + Math.atan(p.y * t) * 0.7)); fpsSend(); await this.wait(120);
    }
    return out;
  },
  async fire(hold = 120) { fps.fire = true; fps.shots++; fpsSend(); await this.wait(hold); fps.fire = false; fpsSend(); },
  peek(a, n) { return new Promise(r => { const w = GVM.worker, f = e => { if (e.data && e.data.type === 'peek' && e.data.a === a) { w.removeEventListener('message', f); const b = e.data.bytes; r(new DataView(b.buffer, b.byteOffset, b.byteLength)); } }; w.addEventListener('message', f); w.postMessage({type: 'peek', a, n}); }); },
  async rec(k) { const act = (await this.peek(0xAB820, 4)).getUint32(0, true) & 0x1FFFFF, b = act + k * 0x8C4, d = await this.peek(b, 0x8C4); return {b, hp: d.getInt16(0x31E, true), spd: d.getInt16(0x866, true), fl: d.getUint32(0x320, true), x: d.getInt32(0x198, true), z: d.getInt32(0x1A0, true), alive: d.getUint8(0x29)}; },
  async pl() { const d = await this.peek(0xA89C8, 12); return [d.getInt32(0, true), d.getInt32(8, true)]; },
  // a synthetic hit in the game's own queue (one entry: part p, damage dmg, zone z), then the pending bit 0x10; part 0 of
  // the 7/0 zombie is the head box (kills even with damage 0)
  async hit(b, p = 0, dmg = 0, z = 0) {
    const w = (a, v) => GVM.worker.postMessage({type: 'poke', a: 0x80000000 + a, v});
    w(b + 0x324, 0); w(b + 0x325, 0); w(b + 0x326, p); w(b + 0x32B, z); w(b + 0x330, dmg & 0xFF); w(b + 0x331, (dmg >> 8) & 0xFF);
    w(b + 0x33A, 0); w(b + 0x33B, 0);
    const f = (await this.peek(b + 0x320, 1)).getUint8(0); w(b + 0x320, f | 0x10);
  },
  headHit(b) { return this.hit(b, 0, 0, 0); },
  // the game's shot counter moves (goreKb only acts on a hit within 8 VBlanks of a shot)
  async shot() { const c = (await this.peek(0x63BD8, 4)).getUint32(0, true); GVM.worker.postMessage({type: 'poke', a: 0x80063BD8, v: (c + 1) & 0xFF}); },
  async wpn(id) { const w = (await this.peek(0xA8970, 4)).getUint32(0, true) & 0x1FFFFF; return w ? (await this.peek(w, 2)).getUint16(0, true) : -1; },
  gore(cfg) { return new Promise(r => { const w = GVM.worker, f = e => { if (e.data && e.data.type === 'otsGore') { w.removeEventListener('message', f); r(e.data); } }; w.addEventListener('message', f); w.postMessage({type: 'otsGore', cfg}); }); },
};
