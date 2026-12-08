// ENEMPROG record 0x1F - melee brute singleton (behaviour 0x1F), stage 2 room 0x4E5.
//
// Translated from decomp/enemprog/enem1f.c (load base 0x800F8000, re-decomp/records/enemprog_1f.bin);
// every routine keeps its address as its name. Notes: re-decomp/notes/enemies/1F.md.
// The logic is all in the prologue table 0x800FB370 (the bodies are empty); modes 1-3 run it the same way.
// Scratch is ONE global block at 0x800FB3C0: +0 turn bits this frame, +2 last frame's, +4 timer,
// +6 locomotion clip, +7 swing-sound flag, +8 damage accumulator.
// +0x840 table 0x800FB154: [-15, -30, 1200 x4, 16, 15, 10, 0x2000] - hp 1200; damage types 6/7/8 = 16/15/10.
// 80011558 = rand() * frame clock 800635A0 (full int, not a byte).
// 800F8088(actor, 1, n) tests ONE key (the end flag n keys ahead), so it is true on exactly one frame.
// Sounds: 80081010 -> w.PlaySound, 80081B74 -> w.PlaySoundSet. Footsteps (0, 8) walk / (2, 9) run 2 and 10 keys
// before the clip end; swing 4 (clip 3) / 5 (clips 4, 5); death 7; every hit 6 (also in mode 3, after the hit).
// The steps test 800F8088 on the keys (Anim.KeyMark: true on every frame while key[ti + n] is a control word, so a
// key held 2-3 frames calls 80081B74 that often). Measured (tools/vm/r1fstep.js TI=1, 2/13): walk steps on f23-27 and
// f44-49 after the f7 commit, runs of 5 / 6; the readers' key[] is ctrl from word 1 for this HMD model (EV_190,
// trace_clips.py mark_off, already applied to the trace's ctl). The swing / flinch /
// death tests still use At (frame count). 800F9A34 with neither clip 1 nor 2 showing steps with its frame's unwritten
// stack slots: kept as the last pair written (unconfirmed - the stale slots are not modelled).
// Not modelled: 80081E94, and *800A8970 (the player's action state; < 4 assumed, which picks
// flinch clips 6/7 over 8/9).
const R1F_HP = 1200;
const R1F_DMG = {6: 16, 7: 15, 8: 10};

const R1F = (() => {
  const V = (X, Y, Z) => ({X, Y, Z});
  const Polar = (yaw, len) => evPolar(yaw, len);   // 8006FE90 with rot (0, yaw - 0x800, 0): events.js evRotv (was trunc / float sin * len; fork)
  const Side = (a, b, x, z) => (b.Z - a.Z) * (x - a.X) - (b.X - a.X) * (z - a.Z);   // 8007C740
  const sgn = v => v > 0 ? 1 : -1;

  function makeImage() {
    const S = {B0: 0, B2: 0, Timer: 0, Loco: 0, Swung: 0, Acc: 0};     // 0x800FB3C0
    let step = [0, 8];                                                 // 800F9A34 sp+28 / sp+24 (see the header)
    let _a = null, _w = null;
    const Pos = () => _a.Position, PP = () => _w.PlayerPosition;
    const Rnd = () => Math.imul(_w.Rand(), _w.FrameCounter | 0);        // 80011558
    const Cur = () => _a.Anim.CurrentClip;                             // +0x85E
    const Dist = () => _a.DistanceToPlayer;                            // +0x868
    // 800F8088(actor, 1, n): bit 31 of part 1's key[ti + n] (Anim.KeyMark, the key trace); without a trace, exactly n
    // frames before the clip's end. The swing / flinch / death tests counted frames before (VM tools/vm/diff1f.js)
    const At = n => { const r = _a.Anim.KeyMark ? _a.Anim.KeyMark(n, 1, 0) : null; return r === null ? _a.Anim.clipFrames + n === _a.Anim.length - 1 : r; };
    // 800F8088 on the keys, read sndCueTicks() ticks ahead (Mark sounds only: the sound cue, sound.js; from the fork); no
    // trace -> the frame count, as far ahead
    const Mark = n => { const c = sndCueTicks(), r = _a.Anim.KeyMark(n, 1, c); return r === null ? At(n + c) : r; };
    // 800F8004: clip request (+0x318 is set by the caller)
    const Clip = c => { _a.Active = 1; _a.Flags &= 0xFFFF7FF3; _a.Anim.Request(c, 0x10);   /* 800F8004: every site passes 0x10 */ _a.ReqClip = c; };

    // 800F81B0: first wall a->b crosses from its front (iStack_2c < 1; a zero counts as -1) - wallFront,
    // controls.js. Was both sides with zero as 0.
    const Cross = (p, q) => wallFront(p.X, p.Z, q.X, q.Z, _w.Walls);
    // 800F84EC: wall crossed by the step lead*1000 ahead
    function Ahead(lead, yaw = _a.Facing) { const d = Polar(yaw, -100); return Cross(Pos(), V(d.X * 10 * lead + Pos().X, 0, d.Z * 10 * lead + Pos().Z)); }
    // 800F89D8: bit 0 = the +0x400 side blocked, bit 1 = the +0xC00 side
    const Sides = lead => (Ahead(lead, (_a.Facing + 0x400) & 0xfff) !== -1 ? 1 : 0) | (Ahead(lead, (_a.Facing + 0xC00) & 0xfff) !== -1 ? 2 : 0);
    const WallToPlayer = () => Cross(Pos(), PP()) !== -1;                // 800F8B1C
    // 800F8BA0: player inside the cone of half-width 0x71 (k 0), 0x3F9 (k 1) or 0x22
    function Cone(k) {
      const w = k === 0 ? 0x71 : k === 1 ? 0x3F9 : 0x22, p = Pos();
      const r1 = Polar((_a.Facing + w) & 0xffff, 100), r2 = Polar((_a.Facing + w - 2 * w) & 0xffff, 100);
      return Side(p, V(r1.X + p.X, 0, r1.Z + p.Z), PP().X, PP().Z) > 0 &&
             Side(p, V(r2.X + p.X, 0, r2.Z + p.Z), PP().X, PP().Z) < 0;
    }
    // 800F8DC4: 1 unless the two face each other
    function NotFaced() { let d = Math.abs(((_w.PlayerFacing << 16) >> 16) - _a.Facing) & 0xffff; return d < 0x47D || d > 0xB83 ? 1 : 0; }
    // 800F8F5C: steer at target (-1 = the waypoint, 0 = the player)
    function Steer(target, turn, force = 0) {
      const t = target === -1 ? V(0x1CC8, 0, -0x684) : V(PP().X, 0, PP().Z);
      if (!force && Cone(2) && NotFaced() === 0) return 0;
      const probe = () => { const f = Polar(_a.Facing, -100); return Side(Pos(), V(f.X + Pos().X, 0, f.Z + Pos().Z), t.X, t.Z); };
      const e = _a.Facing;
      let n = ((_a.Slot ^ _w.FrameCounter) & 1) ? 1 : 0, s;
      if (probe() < 0) {
        s = -turn; S.B0 |= 1;
        for (; n >= 0; n--) { _a.Facing = (_a.Facing - turn) & 0xfff; if (probe() < 0) break; s = Math.trunc(s / 2); }
      } else {
        S.B0 |= 3; s = turn;
        for (; n >= 0; n--) { _a.Facing = (_a.Facing + turn) & 0xfff; if (probe() >= 0) break; s = Math.trunc(s / 2); }
      }
      _a.Facing = (e + s) & 0xfff;
      return s;
    }
    // 800F95C8: turn away from a wall 2000 ahead
    function WallTurn(turn) {
      const i = Ahead(2); if (i === -1) return 0;
      const sd = Sides(1);
      let pos;
      if (sd === 0 || sd === 3) {
        if (_w.WallDistance(i, Pos()) > 999) return 0;
        pos = (S.B2 & 1) === 0 ? Rnd() % 100 < 0x32 : (S.B2 & 2) !== 0;
      } else pos = sd !== 1;
      if (pos) { _a.Facing = (_a.Facing + turn) & 0xfff; S.B0 |= 3; return 1; }
      _a.Facing = (_a.Facing - turn) & 0xfff; S.B0 |= 1;
    }
    const Vel = len => { _a.Velocity = Polar(_a.Facing, len); };        // 8006FE90(+0x1C4, +0x87C, len)
    // 800F9900
    function Hurt(type) { if (_w.PlayerState === 1 && !_w.GlobalBlockA3040) _w.ResolveDamage(_a, R1F_DMG[type]); }

    // 800F9978: wander
    function Wander() { WallTurn(0x10); Vel(-20); if (Mark(2) || Mark(10)) _w.PlaySoundSet(_a, 0, 8); }
    // 800F9A34: move
    function MoveOn() {
      if (!WallToPlayer()) Steer(0, 0x60); else Steer(-1, 0xC0);
      if (Cur() === 1) { Vel(-20); step = [0, 8]; } else if (Cur() === 2) { Vel(-80); step = [2, 9]; }
      if (Mark(2) || Mark(10)) _w.PlaySoundSet(_a, step[0], step[1]);
    }
    // 800F9C04: attack test
    function CanAttack() {
      const d = Dist();
      return (d < 0x641 || (d < 0x899 && Rnd() % 0x14 !== 0)) && NotFaced() === 0 && Cone(0) && _w.PlayerState !== 3;
    }
    // 800F9D08: approach
    function Approach(p) {
      if (Cur() !== 1 && Cur() !== 2) Clip(p === 0 && Dist() < 0x13881 ? 1 : 2);
      _a.SubState = 1; S.Loco = Cur();                                  // +0x85E: the clip still showing
    }
    // 800F9E6C: pick a swing (the three chance pairs at 0x800FB35C are identical: 50, 30)
    function Swing() {
      const r = ((Rnd() >> 3) % 100) - 50;
      Clip(r < 0 ? 4 : r - 30 < 0 ? 3 : 5);
      _a.SubState = 2; S.Swung = 0;
    }
    const Recover = () => { Clip(0); S.Timer = 0xF; _a.SubState = 3; };           // 800FA00C
    const Die = () => { Clip(10); _a.SubState = 5; _a.Mode = 3; _w.DropPickup(_a, _a.SpawnId); _w.PlaySound(_a, 7); }; // 800FA068: 8008063C(actor, +0x850)
    const PlayerDead = () => { Clip(11); _a.SubState = 6; };                     // 800FA0EC

    const States = [
      () => {                                                           // 800FA3D4 wait
        if (S.Timer === 0) { if (Cone(1)) { Approach(0); return; } } else S.Timer--;
        if (Cur() === 0) { if (_a.Flags & 0x40) Clip(1); }
        else if (Cur() === 1) Wander();
      },
      () => {                                                           // 800FA518 approach
        if (_w.PlayerState === 3) { PlayerDead(); return; }
        if (CanAttack()) { Swing(); return; }
        if (Dist() > 8000 && S.Loco !== 2) { Clip(2); S.Loco = 2; }
        MoveOn();
      },
      () => {                                                           // 800FA620 swing
        const c = Cur();
        if (At(c === 3 ? 9 : 5) && !S.Swung) { _w.PlaySound(_a, c === 3 ? 4 : 5); S.Swung = 1; }
        if (!At(1)) {
          if (At(c === 3 ? 9 : 7)) {
            const type = c === 4 ? 8 : c === 3 ? 7 : 6;
            if (Dist() < 0x898 && (_a.Flags & 0x40) && NotFaced() === 0 && Cone(0)) Hurt(type);
          }
        } else if (_a.Health < 1) Die(); else Recover();
      },
      () => {                                                           // 800FA904 recover
        if (--S.Timer === 0) { if (!CanAttack()) Approach(1); else Swing(); }
      },
      () => { if (At(Cur() === 6 ? 0x14 : 2)) Approach(1); },         // 800FA9C8 flinch
      () => { if (At(1)) { _a.Flags |= 0x10007; } },                   // 800FAA74 death
      () => {}];

    // 800FA138: hit
    function OnHit() {
      if (_a.Mode === 3) { _a.DamageQueue.length = 0; return; }
      for (const [d] of _a.DamageQueue) { _a.Health -= d; S.Acc = (S.Acc + d) & 0xffff; }
      _a.DamageQueue.length = 0;
      if (_a.SubState === 2) return;
      if (_a.Health < 1) Die();
      else if (S.Acc > 0x7C) {
        S.Acc -= 0x7D;
        const faced = NotFaced() === 0;
        Clip(_w.PlayerActionState < 4 ? (faced ? 6 : 7) : (faced ? 8 : 9));
        _a.SubState = 4;
      }
    }
    // 800F8824: wall separation, four probes 400 out at yaw + 0x200 + k*0x400. The probe is FUN_800F8640 (len << 5,
    // events.js evPolar5), not 8006FE90: Polar(F, -400) wraps its short to +112 and probed BEHIND the actor. It starts
    // at +0x1B8/+0x1C0 (the host's ProbeOrigin when it has one), the wall test from +0x198 (as 0x1E's 800F8E78)
    function Separate() {
      const save = _a.Facing, o = _w.ProbeOrigin ? _w.ProbeOrigin(_a) : Pos();
      _a.Facing = (_a.Facing + 0x200) & 0xfff;
      for (let k = 0; k < 4; k++) {
        const d = evPolar5(_a.Facing, -400);
        if (Cross(Pos(), V(d.X + o.X, 0, d.Z + o.Z)) !== -1) {
          const p = Polar(_a.Facing, 30); _a.Velocity.X += p.X; _a.Velocity.Z += p.Z;
        }
        _a.Facing = (_a.Facing + 0x400) & 0xfff;
      }
      _a.Facing = save;
    }

    // 800FAE54: the tick
    function Tick(a, w) {
      _a = a; _w = w;
      S.B2 = S.B0; S.B0 = 0;
      if (a.Mode === 0) a.Mode = 1;
      else if (a.Mode >= 1 && a.Mode <= 3) States[a.SubState]();
      if (a.Flags & 0x10) { a.Flags &= ~0x10; OnHit(); if (w.RegisterAsPlayerTarget) w.RegisterAsPlayerTarget(a); w.PlaySound(a, 6); }   // 800809D8 then the hit sound
      Separate();
    }
    return {Tick, Scratch: () => S};
  }
  return {makeImage};
})();

// ---- viewer host (shares r21World with rec21.js)
let r1fGroup = null, r1fImage = null;
// The only 0x1F placement (stage 2 room 0x4E5, flag 266) is dormant (+0x14 bit 15): the actor stays hidden
// until a room script sets its +0x29 - no enemy record does that. It script opcode 0x33 (2/13 entries 2, 5, 6, 9, 10, 13 - events.js evWake); r1fWake = true runs it regardless.
let r1fWake = false;
function r1fWorld() {
  const w = r21World();
  w.PlayerActionState = 0;
  w.ResolveDamage = (a, dmg) => {
    if (!(typeof play !== 'undefined' && play.on) || play.dead) return false;
    let atk = dmg; if (play.half) atk = Math.trunc(atk / 2);
    play.hp -= atk; play.flash = 8; play.last = `${a.v.meta.id} hits you for ${atk}`; r1cHurt = 15;
    if (play.hp <= 0) { play.hp = 0; play.dead = true; play.last = 'you are dead'; }
    return true;
  };
  return w;
}
function r1fHit(v, dmg) { const A = v.r1f; if (!A) return false; A.DamageQueue.push([dmg, 1]); A.Flags |= 0x10; return false; }
function r1fTick() {
  if (gameDrives() || typeof evActors === 'undefined' || !evGroup || evSeq || !evPlayer || typeof r21World !== 'function') return;
  if (r1fGroup !== evGroup) { r1fGroup = evGroup; r1fImage = R1F.makeImage(); }
  const w = r1fWorld();
  let slot = 0;
  for (const v of evActors) {
    if (!v.e || v.e.behaviour !== 0x1F || (evDormant(v) && !r1fWake)) continue;
    if (!v.r1f) {
      v.r1f = r1cActor(v, slot);
      Object.assign(v.r1f, {Health: R1F_HP, Active: 1});
      v.r1f.Anim.CurrentClip = 0;
      if (v.php !== undefined) { v.php = R1F_HP; v.phpMax = R1F_HP; }
    }
    slot++;
  }
  for (const v of evActors) {
    const A = v.r1f; if (!A || (evDormant(v) && !r1fWake) || A.dead) continue;
    const an = A.Anim;
    an.clipFrames++;
    // 800807B4 runs 8007FDEC (+0x868) every frame, after 8007FFA4 and whatever +0x85C is; only the AI waits
    // (fork VM s12_12r: the commit-wait frame f72 read 5948, the viewer kept f71's 5992)
    if (r1cCommitWait(an)) { A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an); continue; }   // 8007FFA4: +0x85C 1 -> 2, no AI tick
    if (an.ChangePending) {
      an.CurrentClip = an.pending; an.Mode = an.pendingMode; an.Off = A.Flag862 | 0; A.Flag862 = 0; an.ChangePending = false;
      an.srcKey = Math.max(an.clipFrames, 1); an.clipFrames = 0;
      recClip(v, an);                                                   // restart + mode / 16 blend-in (rec1c.js)
      const c = v.meta.clips.find(k => k.frames && k.clip === an.CurrentClip);
      an.length = c ? c.frames : 1;
    }
    if (r1cHold(v, A)) { A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an); continue; }   // mode <= 1: the commit frame has no AI tick (+0x85C = 3); 8007FDEC still runs
    A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an);   // 8007FDEC (events.js)
    r1fImage.Tick(A, w);
    A.Flags = bodyClip(v, A.Velocity, A.Flags, A.Position.X, A.Position.Z);   // 80081F10 (bodyclip.js)
    const st = navSlide(A.Position.X, A.Position.Z, A.Velocity.X, A.Velocity.Z);   // 8007FCFC, velocity consumed
    A.Position.X = st.x; A.Position.Z = st.z;
    A.Velocity = {X: 0, Y: 0, Z: 0};
    v.o.position.x = A.Position.X; v.o.position.z = A.Position.Z;
    v.o.rotation.y = ((A.Facing + 2048) & 0xfff) * Math.PI / 2048;
    if (v.php !== undefined) v.php = A.Health;
    if (A.Flags & 0x10000) { A.dead = true; v.dead = true; }
  }
  for (const v of evActors) { const A = v.r1f; if (!A || (evDormant(v) && !r1fWake) || A.dead) continue; A.Flags = r1cInView(A); }   // 80080400 after the move (rec1c.js r1cInView)
}
gameEvery(r1fTick);
