// NOT THE GAME - zombies walk around each other (user, 2026-10-04: "zombies should be deterred from each other on
// collision walking their ways, finding paths to go around each other without breaking room and interior collisions").
// The game's body test (80081F10, bodyclip.js) only slows a walker heading into another to an eighth and adds a push;
// the heading never changes, so a zombie behind another keeps pressing into its back until the front one moves.
// On (checkbox zSteer): a walking zombie (sub 1/2 walking, sub 3 hunting) looks ZS_LOOK past the radius sum along its
// heading; the nearest solid actor in that lane (lateral offset under the radius sum + ZS_GAP) is passed on the side
// away from its offset, kept for as long as that actor stays the obstacle (no dithering). A side is taken only if the
// room's collision lines leave it open (navSlide over the detour step: no clamp), else the other side, else none and
// the game's slow-down alone. The yaw turns toward the point beside the obstacle at ZS_TURN a tick, against the hunt's
// own 0x28 toward the player, so the zombie curves round and then the hunt takes over again. Movement itself is
// still the game's mover (bodySlide -> navSlide): walls and the body push are untouched. Viewer mode only.
const ZS = {on: true, turns: 0};
const ZS_LOOK = 700, ZS_GAP = 80, ZS_TURN = 0x60, ZS_WALK = new Set([1, 2, 3]);
function zsTick() {
  if (!ZS.on || gameDrives() || typeof evActors === 'undefined' || !evGroup || evSeq || typeof bodySolid !== 'function') return;
  for (const a of evActors) {
    const ai = a.ai;
    if (!a.e || a.e.behaviour >= 0x0B || !ai || !a.o || !a.o.visible || a.dead || evDormant(a)) continue;
    if (!ZS_WALK.has(ai.sub) || (ai.sub !== 3 && ai.ph) || zHeld(a)) { ai.zs = null; continue; }
    if (ai.sub !== 3 && typeof ZN !== 'undefined' && ZN.on) { ai.zs = null; continue; }   // patrollers: znav.js plans round bodies
    const x = a.o.position.x, z = a.o.position.z, y = ai.yaw * Math.PI / 2048, fx = Math.sin(y), fz = Math.cos(y), rs = bodyR(a);
    let best = null;
    for (const o of evActors) {
      if (o === a || !bodySolid(o)) continue;
      const dx = o.o.position.x - x, dz = o.o.position.z - z, R = rs + bodyR(o);
      if (Math.abs(o.o.position.y - a.o.position.y) >= BODY_DY) continue;
      const along = dx * fx + dz * fz, lat = dx * fz - dz * fx;           // lat > 0: the other is on the +x side when f = +z
      if (along <= 0 || along > R + ZS_LOOK || Math.abs(lat) >= R + ZS_GAP) continue;
      if (!best || along < best.along) best = {o, along, lat, R, dx, dz};
    }
    if (!best) { ai.zs = null; continue; }
    // the side: kept while the same actor is in the way; else away from its offset
    let side = ai.zs && ai.zs.o === best.o ? ai.zs.side : (best.lat > 0 ? 1 : -1);
    const pass = s => {                                                   // the point beside the obstacle on side s
      const d = Math.hypot(best.dx, best.dz) || 1, px = -best.dz / d * s, pz = best.dx / d * s;   // s = +1: d turned +90 degrees (-x of a +z line)
      return [best.o.o.position.x + px * (best.R + ZS_GAP), best.o.o.position.z + pz * (best.R + ZS_GAP)];
    };
    const open = s => {
      const [tx, tz] = pass(s), st = navSlide(x, z, tx - x, tz - z);
      return !st.blocked;
    };
    if (!(ai.zs && ai.zs.o === best.o) && !open(side)) side = -side;
    if (!open(side)) { ai.zs = null; continue; }                          // walls both sides: the game's slow-down only
    ai.zs = {o: best.o, side};
    const [tx, tz] = pass(side);
    const want = Math.round(Math.atan2(tx - x, tz - z) * 2048 / Math.PI) & 0xfff, d = ((want - ai.yaw + 0x800) & 0xfff) - 0x800;
    if (!d) continue;
    ai.yaw = (ai.yaw + Math.max(-ZS_TURN, Math.min(ZS_TURN, d))) & 0xfff;
    zFace(a);
    ZS.turns++;
  }
}
gameEvery(zsTick);
{ const el = document.getElementById('zSteer');
  if (el) { ZS.on = el.checked; el.addEventListener('change', () => { ZS.on = el.checked; }); } }
