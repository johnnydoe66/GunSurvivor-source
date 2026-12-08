// OTS move speeds (worker side; NOT THE GAME, OTS mode only). The page (otsloco.js) posts {type: 'otsMv', v: [walk,
// strafe, back]} in game units a game frame while OTS is live, null otherwise.
//
// W / S are the game's own walk: 800778A0 (the pad decode) writes the speed 0x800B4058 each frame (-0x50 walk, -0x96
// run with X, 0x3C back) and 80078CB4 then steps the player by it (8006FE90 along the facing, the room's mover
// 8007D290: collision and floor triggers stay the game's). The hook sits on 0x80078CD4, 80078CB4's return point from
// 800778A0, so only that speed is changed, and only the walk / back values: the run (-0x96) stays the game's.
// A / D (and W / S while firing) are fpsFrame's own wall slide: OTS_MV[1] / [0] / [2] there (apply_ots.py patch).
self.OTS_MV = null;
function otsMvHook() {
  const prev = vm.hooks.get(0x80078CD4);
  vm.hooks.set(0x80078CD4, v => {
    const M = self.OTS_MV;
    if (M) {
      // W/S with A/D held (self.OTS_SIDE, fpsFrame): both legs of the diagonal times 1/sqrt 2, so a diagonal is as fast
      // as straight (it was forward + sideways at full speed each, 1.41x; user 2026-12-06 "side running ... much faster")
      const s = vm.lw(0x800B4058) | 0, k = self.OTS_SIDE ? Math.SQRT1_2 : 1;
      if (s === -0x50) vm.sw(0x800B4058, -Math.round(M[0] * k));
      else if (s === 0x3C) vm.sw(0x800B4058, Math.round(M[2] * k));
      else if (s === -0x96 && M[3]) vm.sw(0x800B4058, -Math.round(M[3] * k));   // M[3]: the run too (game clips, ots.js OTS_MV_CLIP)
    }
    return prev ? prev(v) : true;
  });
  // NOT THE GAME (user 2026-12-06: "aiming in third person triggers autoaim and my gun jitters between my aim and
  // autopoints", "the aim snaps to certain areas sometimes"): while OTS is live (OTS_MV set) the game's auto-aim
  // 80079758 is skipped and its target dropped. That routine picks the nearest actor or room target point (0x800AB83C)
  // and turns the player's yaw 0x800A89F6 toward it; the mouse owns the facing in OTS, and the game's turned yaw reached
  // the picture whenever OTS took the game's facing (ots.js OTS.yh after a game camera). Same stores as its own drop:
  // 0x800A89A8 / 0x800A8A60 / 0x800B4EB8 = 0. First person and the game itself are untouched.
  const prevA = vm.hooks.get(0x80079758);
  vm.hooks.set(0x80079758, v => {
    if (self.OTS_MV) { vm.sw(0x800A89A8, 0); vm.sw(0x800A8A60, 0); vm.sw(0x800B4EB8, 0); v.r[2] = 0; return false; }   // false: pc = ra
    return prevA ? prevA(v) : true;
  });
}
