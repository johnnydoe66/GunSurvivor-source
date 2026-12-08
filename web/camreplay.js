// Re-runs a player-start cutscene's script camera from a live pose [x, y, z, yaw].
// The exporter (roomscript.camera_tracks) logs every camera step as c.cam = [frame, kind, ...];
// this applies them with the same integer rules, so replaying from c.start reproduces c.frames exactly.
// Kinds: set 0x3B | mv 0x3C/3E/5F/60 | la0/la 0x3D | rot 0x3F | mv2 0x40/41 | at 0x67 (0x8008CFB8).
function camReplay(c, start) {
  const div = (a, b) => { const q = Math.floor(Math.abs(a) / Math.abs(b)); return (a < 0) === (b < 0) ? q : -q; };
  const s16 = v => ((v + 0x8000) & 0xFFFF) - 0x8000;
  const turn = (a, b) => { const d = (a - b) & 0xFFF; return d > 0x7FF ? d - 0x1000 : d; };
  const at2 = (y, x) => Math.round(Math.atan2(y, x) * 2048 / Math.PI);
  let pos = start.slice(0, 3), pitch = 0, yaw = start[3] & 0xFFF, la = null;
  const look = t => {
    const dx = t[0] - pos[0], dy = t[1] - pos[1], dz = t[2] - pos[2];
    // python: (atan2 + 0x800) & 0xFFF and atan2(dy, int(hypot)) & 0xFFF (& on a negative int wraps the same)
    return [at2(dy, Math.trunc(Math.sqrt(dx * dx + dz * dz))) & 0xFFF, (at2(dx, dz) + 0x800) & 0xFFF];
  };
  const out = [];
  let k = 0;
  for (let fi = 0; fi < c.frames.length; fi++) {
    for (; k < c.cam.length && c.cam[k][0] === fi; k++) {
      const s = c.cam[k], kd = s[1];
      if (kd === 'set') { pos = s.slice(2, 5); [pitch, yaw] = look(s.slice(5, 8)); }
      else if (kd === 'mv') {
        const op = s[2], tgt = s.slice(3, 6), lk = s.slice(6, 9), n = s[9];
        for (let i = 0; i < 3; i++) pos[i] += div(s16(tgt[i] - pos[i]), n);
        const [tp, ty] = look(lk);
        if (op === 0x3C) { pitch = tp; yaw = ty; }
        else { pitch = (pitch + div(turn(tp, pitch), n)) & 0xFFF; yaw = (yaw + div(turn(ty, yaw), n)) & 0xFFF; }
      }
      else if (kd === 'la0') la = look(s.slice(2, 5));
      else if (kd === 'la') { const n = s[2]; pitch = (pitch + div(turn(la[0], pitch), n)) & 0xFFF; yaw = (yaw + div(turn(la[1], yaw), n)) & 0xFFF; }
      else if (kd === 'rot') { pitch = (pitch + s[2]) & 0xFFF; yaw = (yaw + s[3]) & 0xFFF; }
      else if (kd === 'mv2') {
        const tgt = s.slice(2, 5), n = s[5];
        pitch = (pitch + s[6]) & 0xFFF; yaw = (yaw + s[7]) & 0xFFF;
        for (let i = 0; i < 3; i++) pos[i] += div(s16(tgt[i] - pos[i]), n);
      }
      else if (kd === 'at') {
        const [tp, ty] = look(s.slice(2, 5));
        pitch = (pitch + div(turn(tp, pitch), 8)) & 0xFFF; yaw = (yaw + div(turn(ty, yaw), 8)) & 0xFFF;
      }
    }
    out.push([pos[0], pos[1], pos[2], pitch, yaw]);
  }
  return out;
}
if (typeof module !== 'undefined') module.exports = camReplay;
