// ENEMPROG record 0x0F - floor/wall/ceiling crawler swarm (behaviour 0x0F), stage 3 room 13 (x10).
//
// Translated from decomp/enemprog/enem0f.c (load base 0x800F8000, re-decomp/records/enemprog_0f.bin);
// every routine keeps its address as its name. Notes: re-decomp/notes/enemies/0F.md.
// Scratch 0x800FAE20 + slot*0x74 (pointer 800FB478): +1 hunt turn dir, +2 movement stage, +3 awake,
// +4 wander turn dir, +6 wall index, +7 aggressive, +8 room setup done, +0xA timer / vertical speed,
// +0xC turn frames / timeout / latch counter, +0x14/+0x1C velocity X/Z (zeroed every tick, then added
// to the position directly - no collision slide).
// +0x840 table 0x800FACCC: [-15, -30, 240, 260, 280, 300, 2, 2, 2, 0x1000, 400, ...] - damage type 7 = 2.
// No hit points: any hit kills. Walls are collision list 2 (800B63E4, stride 0x14) = nav.sight; the
// wall's index in that list is also its side (0/2 Z walls, 1/3 X walls).
// Surface by Y: 0 floor, -3000 ceiling, between = wall. Pose +0x1C4/+0x1C6/+0x1C8 = pitch/yaw/roll.
// 8006FE90(+0x1C4, v, len) rotates (0, 0, len) by the full pose; only X and Z are used. Taken here as
// yaw polar scaled by cos(pitch) - pitch is non-zero only while the latch tilts (8 frames), unverified.
// Yaws: the viewer frame is game yaw + 0x800 (8002B1FC: 8006FE90 walks (sin, cos) * len, len < 0), so
// every absolute yaw the code writes gets + 0x800 here.
// Stage/room come from the events file; story bit 0x7A (80063750) is r0fStory (default clear: the
// swarm crawls invisibly, as the game does, until the bit is set).
// Sounds: the game's own calls through the world's PlaySound (sound.js sndFoe). Not modelled: 80084D44 (after the latch damage), 80081E94.
const R0F_DMG = {7: 2};
let r0fStory = false;

const R0F = (() => {
  const V = (X, Y, Z) => ({X, Y, Z});
  const Side = (a, b, x, z) => (b.Z - a.Z) * (x - a.X) - (b.X - a.X) * (z - a.Z);   // 8007C740
  const s16 = v => (v << 16) >> 16;
  const sg = v => v > 0 ? 1 : -1;
  const Polar = (yaw, len) => evPolar(yaw, len);   // 8006FE90 with rot (0, yaw - 0x800, 0): events.js evRotv (was trunc / float sin * len; fork)

  function makeImage() {
    const slots = [];
    let _a = null, _w = null, _s = null;
    const K = a => slots[a.Slot] || (slots[a.Slot] = {F0: 0, Dir: 0, Stage: 0, Awake: 0, WDir: 0, Wall: 0, Aggro: 0, Done: 0, A: 0, C: 0, VX: 0, VZ: 0, F9: -1, K: 0, KP: 0, LC: -1});
    const Pos = () => _a.Position, PP = () => _w.PlayerPosition;
    const Rnd = () => Math.imul(_w.Rand(), _w.FrameCounter | 0);        // 80011558
    const Dist = () => _a.DistanceToPlayer;                            // +0x868
    const Req = n => { _a.Active = 1; _a.PendingSubState = n; _a.Anim.Request(n); _a.Flags &= 0xFFFF7FF3; };
    // part 3 (+0x1E0 = +0x1D4 + 4 * 3) ci == srcii (+0x14 == +0x0E): the commit / blend-in ticks, from the key trace's
    // rec[3] (trace_clips.py traces OBJ_0F parts 0..3); untraced: the blend's mode / 16 ticks (re-demo fork, redb-checked)
    const Part3 = () => _a.Anim.Key ? _a.Anim.Key(3) : null;
    const Blending = () => { const k = Part3(); return k ? k[0] === 0xFFFF || (k[2] & 0x400) !== 0
      : _a.Anim.ChangePending || _a.Anim.clipFrames <= (_a.Anim.Mode > 1 ? _a.Anim.Mode >> 4 : 0); };
    // bit 31 of part 1's key[ti + 1] (key[ci - 1] backwards; 800FA384 / 800FA4BC); untraced: the frame list entry < 0
    const ClipEnd = () => _a.Anim.Key && _a.Anim.Key(1) ? !!_w.AnimMarker(_a, 1, 1) : _a.Anim.clipFrames >= _a.Anim.length - 1;
    const Div = d => Math.max(Math.trunc(d / 80), 1);                  // dist/80 (0 would trap on the PSX)
    const Vel = len => {                                               // 8006FE90(+0x1C4, scratch+0x14, len)
      const p = evRotv(_a.Pitch, _a.Facing - 0x800, len);           // pitch in: z = (cos y cos x >> 12) . L (was trunc(polar x cos pitch); fork)
      _s.VX = p.X; _s.VZ = p.Z;
    };
    const Faced = () => ((Math.abs(s16(_w.PlayerFacing) - _a.Facing) - 0x47D) & 0xffff) < 0x707;

    // 800F80AC: first wall of list 2 the step p->q crosses from its front side
    function Cross(p, q) {
      const walls = _w.Sight; if (!walls) return -1;
      for (let i = 0; i < walls.length; i++) {
        const w = walls[i], A = {X: w[0], Z: w[1]}, B = {X: w[2], Z: w[3]};
        const i1 = Side(A, B, p.X, p.Z);
        if (sg(i1) * sg(Side(A, B, q.X, q.Z)) < 0 && sg(Side(p, q, A.X, A.Z)) * sg(Side(p, q, B.X, B.Z)) < 0 && i1 < 1) return i;
      }
      return -1;
    }
    // 800F8254: snap onto wall i and take its climbing pose
    function Align(i) {
      const w = _w.Sight[i], up = _s.Stage === 2;
      const P = up ? 0xC00 : 0x400;
      const yaw = up ? [0x800, 0x400, 0, 0xC00][i] : [0, 0xC00, 0x800, 0x400][i];
      if (yaw === undefined) return;
      _a.Pitch = P; _a.Facing = (yaw + 0x800) & 0xfff; _a.Roll = 0;
      if (i === 0) { _s.VZ = 0; Pos().Z = w[1] - 20; }
      else if (i === 1) { _s.VX = 0; Pos().X = w[0] + 20; }
      else if (i === 2) { _s.VZ = 0; Pos().Z = w[1] + 20; }
      else { _s.VX = 0; Pos().X = w[0] - 20; }
    }
    // 800F83FC: turn toward the player unless inside the +-0x71 cone (lead is always 0 here)
    function Steer(turn) {
      const p = Pos(), t = PP();
      const r1 = Polar((_a.Facing - 0x71) & 0xffff, -100), r2 = Polar((_a.Facing + 0x71) & 0xffff, -100);
      if (Side(p, V(r1.X + p.X, 0, r1.Z + p.Z), t.X, t.Z) > 0 && Side(p, V(r2.X + p.X, 0, r2.Z + p.Z), t.X, t.Z) < 0) return 0;
      const f = evRotv(_a.Pitch, _a.Facing - 0x800, -100);           // 8006FE90(+0x1C4): the full pose, so a wall leap's pitch counts (VM diff0f.js s3_13H)
      if (Side(p, V(f.X + p.X, 0, f.Z + p.Z), t.X, t.Z) < 0) turn = -turn;
      _a.Facing = (_a.Facing + turn) & 0xfff;
      return turn;
    }
    // the aggression roll shared by wander and the climbs
    function Divert() {
      if (!_s.Aggro || Dist() <= 4999 || Rnd() % 100 <= 0x27 || !(_a.Flags & 0x40)) return false;
      _s.Stage = 4; _a.Step = 0; return true;
    }
    const Timer = () => { _s.A = Rnd() % 10 + 10; };
    // Y and the shadow record's height +0x8BC->+0xB0 (ShadowY) together. +0xB0 starts at 0 (80074350), not at the spawn
    // height, and every landing test reads it, not Y (800F8DE4, 800F8FBC, 800F9330, 800F9744, 800F9B88, 800F9F84)
    const MoveY = d => { Pos().Y += d; _a.ShadowY = (_a.ShadowY | 0) + d; };
    const Floor = () => { Pos().Y = 0; _a.ShadowY = 0; };

    // 800F860C: hunt on floor or ceiling
    function Hunt() {
      let st = _a.Step, go = 'end';
      if (st === 0) { _s.Dir = Rnd() & 1; Timer(); _a.Step++; st = 1; }
      if (st === 1) {
        _a.Facing = s16(_a.Facing + (_s.Dir === 0 ? 0x10 : -0x10));
        if (_s.A < 1) { Timer(); _a.Step++; go = 'steer'; } else _s.A--;
      } else if (st === 2) go = 'steer';
      else if (st === 3) go = 'wait';
      if (go === 'steer') { if (Steer(0xA0) === 0) { _a.Step++; go = 'wait'; } }
      if (go === 'wait') { if (_s.A < 1) { Timer(); _a.Step = 0; } else _s.A--; }
      Vel(-80);
      if (Dist() < 6000) Req(2);
    }
    // 800F88B8: wander
    function Wander() {
      if (_a.Step === 0) { _s.A = 0x2D; _s.C = Rnd() % 16 + 16; _s.WDir = Rnd() & 1; _a.Step++; }
      else if (_a.Step !== 1) return;
      if (Divert()) return;
      Vel(-80);
      if (_s.C !== 0) { _a.Facing = s16(_a.Facing + (_s.WDir === 0 ? 0x20 : -0x20)); _s.C--; }
      const i = Cross(Pos(), V(Pos().X + _s.VX, 0, Pos().Z + _s.VZ));
      if (i === -1) {
        if (_s.A === 0) { if (Rnd() % 100 < 0x14) Req(0); else _a.Step = 0; }
        else _s.A--;
      } else { _s.Stage = Pos().Y === 0 ? 2 : 3; Align(i); _s.Wall = i; }
    }
    const Band = () => (Pos().Y + 0xA8C) >>> 0 < 0x44D;
    // 800F8C24: climb up the wall
    function ClimbUp() {
      if (Band() && Divert()) return;
      MoveY(-80);
      if (Pos().Y > -0xBB9) return;
      Pos().Y = -3000; _a.ShadowY = -3000;                              // 800F8C24
      const yaw = [0, 0xC00, 0x800, 0x400][_s.Wall];
      if (yaw !== undefined) { _a.Pitch = 0; _a.Facing = (yaw + 0x800) & 0xfff; _a.Roll = 0x800; }
      _s.Stage = 1;
    }
    // 800F8DE4: climb down the wall
    function ClimbDown() {
      if (Band() && Divert()) return;
      MoveY(80);
      if (_a.ShadowY < 0) return;
      Floor();
      const yaw = [0, 0xC00, 0x800, 0x400][_s.Wall];
      if (yaw !== undefined) { _a.Pitch = 0; _a.Facing = (yaw + 0x800) & 0xfff; _a.Roll = 0; }
      _s.Stage = 1;
    }
    // the common tail of the three leaps: close in, then latch or drop
    function LeapTail(st, k) {                                         // k = the step of "close in"
      if (st === k) {
        if (Dist() < 0x259) _a.Step++; else Vel(-80);
        if (_s.C < 1) _a.Step = 4;                                      // absolute: the floor leap's fall, but the ceiling/wall leaps' own close-in step
        _s.C = s16(_s.C - 1);
        return;
      }
      if (st === k + 1) {
        if ((_a.Flags & 0x40) && Pos().Y <= -0x578) { _s.Stage = 8; Req(1); return; }
        _a.Step++; st = k + 2;
      }
      if (st === k + 2) {
        MoveY(80);
        if (_a.ShadowY < 0) return;
        Floor(); _s.Stage = 1; Req(1);
      }
    }
    // 800F8FBC: leap from the floor
    function LeapFloor() {
      const t = Steer(0x80);
      let st = _a.Step;
      if (st === 0) {
        MoveY(-8);
        if (t !== 0) return;
        _s.C = 500; _s.A = s16(-Math.trunc((-0x640 - Rnd() % 0x28) / Div(Dist()))); _a.Step++;
        return;
      }
      if (st === 1) {
        Vel(-80); MoveY(-_s.A);
        if (Pos().Y < -0x5DB) _a.Step++;
        st = 2;                                                        // falls through
      }
      LeapTail(st, 2);
    }
    // 800F9330: drop from the ceiling
    function LeapCeiling() {
      const t = Steer(0x80);
      let st = _a.Step;
      if (st === 0) { _s.A = 0; _s.C = 0; _a.Step++; st = 1; }
      if (st === 1) {
        MoveY(0x40); _a.Roll = s16(_a.Roll - 0x80); _s.A = s16(_s.A + 0x80);
        if (_s.A > 0x3FF) { _s.A = 0; _a.Roll = 0; _a.Step++; }
        return;
      }
      if (st === 2) {
        if (t !== 0) { MoveY(8); return; }
        _s.C = 500; _s.A = s16(-Math.trunc(((Rnd() % 0x28 - 0x640) - Pos().Y) / Div(Dist()))); _a.Step++;
        return;
      }
      if (st === 3) {
        Vel(-80); MoveY(-_s.A);
        if (Pos().Y > -0x5DD) _a.Step++;
        st = 4;
      }
      LeapTail(st, 4);
    }
    // 800F9744: leap off the wall
    function LeapWall() {
      const t = Steer(0x80);
      let st = _a.Step;
      if (st === 0) { _s.A = 0; _s.C = s16(_a.Pitch) > 0x800 ? 0x80 : -0x80; _a.Step++; st = 1; }
      if (st === 1) {
        MoveY(0x10); _a.Pitch = s16(_a.Pitch + _s.C); _s.A = s16(_s.A + 0x80);
        if (_s.A > 0x3FF) { _s.A = 0; _a.Pitch = 0; _a.Step++; }
        return;
      }
      if (st === 2) {
        if (t !== 0) { MoveY(8); return; }
        const h = Math.abs(-0x640 - Pos().Y);
        _s.C = 500; _s.A = s16(-Math.trunc((h + Rnd() % 0x28) / Div(Dist()))); _a.Step++;
        return;
      }
      if (st === 3) {
        Vel(-80); MoveY(-_s.A);
        if (Pos().Y > -0x5DD) _a.Step++;
        st = 4;
      }
      LeapTail(st, 4);
    }
    const Resume = () => { _s.Stage = 1; Req(1); };
    // 800F9B88: latched on the player
    function Latch() {
      let st = _a.Step;
      if (st === 0) { _s.A = 0; _s.C = 0; _a.Step = _w.GlobalBlockA3040 ? 10 : 1; st = 1; }   // falls into step 1
      if (st === 1) {
        if (Dist() > 400) Vel(-140);
        _a.Pitch = s16(_a.Pitch - 0x80); _s.A = s16(_s.A + 0x80);
        if (_s.A > 0x3FF) { _s.A = 0; _s.C = 0; _a.Step++; }
        return;
      }
      if (st === 2) {
        if ((_a.Flags & 0x40) && !_w.GlobalBlockA3040 && Dist() < 0x1F5 && Faced()) {
          _s.C = s16(_s.C + 1);
          if (_s.C < 0x14) return;
          if (_w.PlayerState === 1 && !_w.GlobalBlockB87C8) _w.ResolveDamage(_a, R0F_DMG[7]);
        }
        _s.A = 0; _s.C = 0; _a.Step++;
        return;
      }
      if (st === 3) {
        _a.Pitch = s16(_a.Pitch + 0x80); _s.A = s16(_s.A + 0x80);
        if (_s.A > 0x3FF) _a.Step++;
        st = 4;
      }
      if (st === 4) {
        if (_s.C === 0) {
          MoveY(0x50);
          if (_a.ShadowY >= 0) { Floor(); _w.PlaySound(_a, 3); _s.C = 1; }
        } else if (_s.A < 0x400) { _a.Pitch = s16(_a.Pitch + 0x80); _s.A = s16(_s.A + 0x80); }
        else Resume();
        return;
      }
      if (st === 10) {
        MoveY(0x50);
        if (_a.ShadowY < 0) return;
        Floor(); _w.PlaySound(_a, 3); Resume();
      }
    }
    // 800F9F84: death fall
    function DeathFall() {
      if (_a.Step === 0) { _s.A = 0x80; _a.Step++; }
      else if (_a.Step !== 1) return;
      MoveY(_s.A);
      if (_a.ShadowY < 0) _s.A = s16(_s.A << 1);
      else { Floor(); _w.PlaySound(_a, 3); Req(4); }
    }

    const Subs = [
      () => {                                                           // 800FA0A8 idle
        if (_s.Stage === 0) { if (_s.Awake) _s.Stage = 1; return; }
        if (_s.Stage !== 1) return;
        if (_a.Step === 0) { _s.A = 0x2D; _a.Step++; } else if (_a.Step !== 1) return;
        if (_s.A === 0) { if (Rnd() % 100 < 0x14) _a.Step = 0; else Req(1); }
        else _s.A--;
      },
      () => {                                                           // 800FA1FC crawl (footstep sound 1 every 10 frames)
        if (_s.Stage !== 8) { if (((_s.F9 + sndCueTicks()) & 0xFF) % 10 === 0) _w.PlaySound(_a, 1); _s.F9 = (_s.F9 + 1) & 0xFF; }   // scratch +9 (a random byte at init); cued ahead (sound.js)
        switch (_s.Stage) {
          case 1: Wander(); break;
          case 2: ClimbUp(); break;
          case 3: ClimbDown(); break;
          case 4: if (Pos().Y === 0 || Pos().Y < -2999) Hunt(); else Req(2); break;
          case 8: Latch(); break;
        }
      },
      () => {                                                           // 800FA384 wind-up
        if (_s.Stage === 9) { DeathFall(); return; }
        if (!ClipEnd()) return;
        _s.Stage = Pos().Y === 0 ? 5 : Pos().Y < -2999 ? 6 : 7;
        Req(3);
      },
      () => {                                                           // 800FA93C leap
        if (_s.K === 1 && _s.KP !== 1) _w.PlaySound(_a, 0);             // the first key change after the blend-in
        if (_s.Stage === 6) LeapCeiling(); else if (_s.Stage === 5) LeapFloor(); else if (_s.Stage === 7) LeapWall();
      },
      // 800FA4BC dead: at part 1's end marker every part's +0x0D (speed) = 0 and +0x10 = 0, then flags |= 0x10007
      // (the host turns 0x10000 into animStop: the drawn frame holds there)
      () => { if (ClipEnd()) _a.Flags |= 0x10007; }];

    // 800FA6A8: the tick
    function Tick(a, w) {
      _a = a; _w = w; _s = K(a);
      _s.F0 = 1; _s.VX = 0; _s.VZ = 0;
      if (!_s.Done && w.Stage === 3) {
        _s.Awake = 1;
        if (w.Room === 0xD) {
          if (!w.StoryBit7A) a.Hidden = true;
          else { a.Hidden = false; _s.Aggro = 1; _s.Done = 1; }
        }
      }
      if (_s.F9 < 0) _s.F9 = Rnd() & 0xFF;                               // 800FA58C: scratch +9 = rand
      // scratch +0xE: key changes of part 3 since it last went backwards: ti < ci -> 0 (the commit, a blend-in and every
      // loop wrap of part 3's own cycle), else +0x10 = it and +1 when ci differs from the ci kept at +0x12 (then +0x12 =
      // ci). Untraced: one key a tick after the blend.
      { const k = Part3();
        if (k) { if (k[1] < k[0]) _s.K = 0; else { _s.KP = _s.K; if (_s.LC !== k[0]) _s.K = s16(_s.K + 1); _s.LC = k[0]; } }
        else if (Blending()) _s.K = 0; else { _s.KP = _s.K; _s.K = s16(_s.K + 1); } }
      if (a.Mode === 0) a.Mode = 1;
      else if (a.Mode >= 1 && a.Mode <= 3) { if (!Blending()) Subs[a.SubState](); }   // all five bodies: if (part 3 ci != srcii)
      Pos().X += _s.VX; Pos().Z += _s.VZ;
      if (a.Flags & 0x10) {
        a.Flags &= ~0x10; _w.PlaySound(a, 2); a.Health = 0;
        if (Pos().Y === 0) Req(4); else Req(2);
        _s.Stage = 9;
        w.DropPickup(a);
      }
      if (a.PendingSubState >= 0) { a.SubState = a.PendingSubState; a.Step = 0; a.PendingSubState = -1; }
    }
    return {Tick, Scratch: a => K(a)};
  }
  return {makeImage};
})();

// ---- viewer host (shares r21World with rec21.js)
let r0fGroup = null, r0fImage = null;
function r0fWorld() {
  const w = r1aWorld();
  w.Sight = typeof nav !== 'undefined' ? nav.sight : null;
  const rm = evData && evData.rooms && evData.rooms[0];
  w.Stage = rm ? rm.stage : -1; w.Room = rm ? rm.room : -1;
  w.StoryBit7A = r0fStory;
  return w;
}
function r0fHit(v, dmg) { const A = v.r0f; if (!A || A.Health < 1) return false; A.Flags |= 0x10; return false; }
function r0fTick() {
  if (gameDrives() || typeof evActors === 'undefined' || !evGroup || evSeq || !evPlayer || typeof r1aWorld !== 'function') return;
  if (r0fGroup !== evGroup) { r0fGroup = evGroup; r0fImage = R0F.makeImage(); }
  const w = r0fWorld();
  let slot = 0;
  for (const v of evActors) {
    if (!v.e || v.e.behaviour !== 0x0F || evDormant(v)) continue;
    if (!v.r0f) {
      v.r0f = r1cActor(v, slot);
      const f16 = ((v.e.f16 | 0) << 16) >> 16, st = [240, 260, 280, 300];   // 800832D0(actor, 2): tiers at 0x800FACCC+4 (any hit still kills)
      Object.assign(v.r0f, {Health: v.php !== undefined ? v.php : st[(f16 < 4 ? Math.max(f16, 0) : gameRand() & 3)], Active: 1, Step: 0, Pitch: 0, Roll: 0, Hidden: false, ShadowY: 0});
      v.r0f.Position.Y = v.e.y | 0;
      v.r0f.Anim.CurrentClip = 0;
    }
    slot++;
  }
  for (const v of evActors) {
    const A = v.r0f; if (!A || evDormant(v) || A.dead) continue;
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
    r0fImage.Tick(A, w);
    A.Velocity = {X: 0, Y: 0, Z: 0};
    v.o.position.set(A.Position.X, A.Position.Y, A.Position.Z);
    v.o.rotation.set(A.Pitch * Math.PI / 2048, ((A.Facing + 2048) & 0xfff) * Math.PI / 2048, A.Roll * Math.PI / 2048, 'YXZ');
    v.o.visible = !A.Hidden || (typeof roachShowOn === 'function' && roachShowOn());   // option roachShow (roachfx.js): drawn, still hidden to the AI
    if (A.Flags & 0x10000) { A.dead = true; v.dead = true; v.animStop = true; }   // 800FA4BC's part stop (as 0x13's 800F8C88)
  }
  for (const v of evActors) { const A = v.r0f; if (!A || evDormant(v) || A.dead) continue; A.Flags = r1cInView(A); }   // 80080400 after the move (rec1c.js r1cInView)
}
gameEvery(r0fTick);
