// ENEMPROG record 0x1C - the leaping pack hunter (behaviour 0x1C, the commonest enemy: 34 spawns).
//
// A line-by-line translation of re-sdk/ResurvivorCore/PsxRecord1C.cs, which was itself transcribed
// instruction by instruction from the clean per-record dump (decomp/enemprog/enem1c.c) and checked
// against the MIPS (re-decomp/notes/enemies/1C.md, "Porting corrections"). Every function keeps the
// C# name so the two can be diffed; the routine each came from is named there.
//
// The host below answers the SDK's IPsxWorld / IPsxAnimator for the viewer. Two host decisions:
//   - flag 0x40 is the IN-VIEW flag (80082DA8, measured; engine-api.md), i.e. zInView(). The SDK
//     host set it from "no wall between", which 1C.md calls "reachable"; the TEST.BIN read wins.
//   - THE CLIP CLOCK IS THE SDK'S INTERPRETATION, NOT A READ: Frame = frames since the clip was
//     committed, TotalFrames = Frame - 1 (the commit frame reports Frame 0 < Total so the loop
//     counter clears), and the end marker is "frames + ahead >= clip length". The playback routine
//     FUN_8007FFA4 that really advances +0x14/+0x16 has not been read.
// Geometry: Polar(yaw, len) = (-sin, -cos) * len, so a NEGATIVE length walks (+sin, +cos): the same
// yaw convention as the viewer and evPlayer. The model is drawn at yaw + 2048 (its nose is local -Z).

const R1C = (() => {
  const MaxSlots = 5;
  const PlanDormant = 0, PlanHunt = 1, PlanChase = 2, PlanPounce = 3, PlanLeap = 4,
    PlanAfterAttack = 5, PlanSideStep = 6, PlanPlayerDead = 7, PlanFeedDone = 8, PlanDead = 9,
    PlanDropIn = 10, PlanTurnAround = 11, PlanIntro16_7 = 12, PlanShow16_7 = 13, PlanWait16_9 = 14,
    PlanPatrol16_1 = 15, PlanHidden1_3 = 16, PlanHighJump = 17, PlanCrossing4_1 = 18;

  const s16 = v => (v << 16) >> 16, u16 = v => v & 0xFFFF;
  const idiv = (a, b) => Math.trunc(a / b);
  const R80011558 = w => Math.imul(w.Rand(), w.FrameCounter | 0);   // libc rand x frame counter (port1c.js E.rand)
  const V = (X, Y, Z) => ({X, Y, Z});
  const add = (a, b) => V(a.X + b.X, a.Y + b.Y, a.Z + b.Z);
  const mul = (a, k) => V(a.X * k, a.Y * k, a.Z * k);
  function Polar(yaw, len) { return evPolar(yaw, len); }   // 8006FE90 with rot (0, yaw - 0x800, 0): events.js evRotv (was float sin * len; fork)
  // 800F8240 (every caller: 800F83AC, 800F9DA0, 800F9FCC, 800FA17C, 800FADC4): RotMatrix(+0x1C4) applied to the SVECTOR
  // (0, 0, s16(len << 5)) (8002B0EC, >> 12), then each word >> 5, +1 when its low byte's top nibble is over 7 (bit 7 of
  // the x32 value) - not a round: -300 along an axis walks 301 a frame (fork VM tools/vm/stg16h1.js A1=1: 16/7 0xE8's
  // exit leap). Re-read in redb 2026-10-05. Rotation x / z of +0x1C4 taken as 0. From the fork (re-demo).
  const rsin = a => Math.round(Math.sin((a & 0xFFF) * Math.PI / 2048) * 4096), rcos = a => Math.round(Math.cos((a & 0xFFF) * Math.PI / 2048) * 4096);
  function PolarRounded(yaw, len) {
    const g = (yaw - 0x800) & 0xFFF, L = s16(len << 5), fix = v => (v >> 5) + (v & 0x80 ? 1 : 0);   // g = the game's +0x1C6
    return V(fix((rsin(g) * L) >> 12), 0, fix((rcos(g) * L) >> 12));
  }
  function Side(from, to, p) {
    return -Math.sign((to.X - from.X) * (p.Z - from.Z) - (to.Z - from.Z) * (p.X - from.X));
  }
  const newBlock = () => ({Started: false, AvoidSide: 0, Plan: 0, SpawnBehaviour: 0, StepSide: 0, Timer30: 0,
    LastClip: 0, Stagger: 0, HookDone: false, ScriptStep: 0, HitWindow: 0, HitAirborne: false, IgnoreHits: false,
    HalfHealth: 0, T12: 0, T14: 0, T16: 0, Loops: 0, PrevLoops: 0, LastTotal: 0, PlayerActionAtDeath: 0, Seed: 0,
    PrevPosition: V(0, 0, 0)});

  // ---- the image: one instance per room (pack state is shared)
  function makeImage() {
    const _slots = []; for (let i = 0; i < MaxSlots; i++) _slots.push(newBlock());
    const _spawned = new Set();
    let AttackCooldown = 0, _cooldownFrame = -1e9, FeedToken = 0, FeedCount = 0, EventLatch = 0;
    let _s = newBlock(), _a = null, _w = null, _modeZeroFrame = false;
    const SlotOf = a => _slots[Math.max(0, Math.min(MaxSlots - 1, a.Slot))];

    function Spawn(a, w) {
      _spawned.add(a);
      const b = SlotOf(a);
      b.HookDone = false; b.ScriptStep = 0; b.IgnoreHits = false;
      if (a.Slot === 0) {
        for (let i = 0; i < Math.min(w.ActorCount, MaxSlots); i++) {
          _slots[i].Started = false; _slots[i].Plan = 0; _slots[i].Seed = u16(R80011558(w));
        }
        FeedCount = 0; FeedToken = R80011558(w) & 1;
      }
      EventLatch = 0;
    }
    const ModeRunsSubStates = mode => !_modeZeroFrame && (mode === 1 || mode === 2 || mode === 3);

    function PreDispatch(a, w) {
      if (!_spawned.has(a)) Spawn(a, w);
      _a = a; _w = w; _s = SlotOf(a);
      _s.Seed = u16(_s.Seed + 1);
      if (!_s.Started) { _s.Started = true; _s.HalfHealth = s16(a.Health) >> 1; FirstTick(); }
      // ti < ci clears the loop count only (sh zero,0x18 at 800FD418): +0x1A keeps last value, +0x1C is not written
      // (VM tools/vm/diff1c.js s1_3; this cleared +0x1A too)
      if (a.Anim.Frame < a.Anim.TotalFrames) _s.Loops = 0;
      else {
        _s.PrevLoops = _s.Loops;
        if (_s.LastTotal !== a.Anim.TotalFrames) _s.Loops++;
        _s.LastTotal = a.Anim.TotalFrames;
      }
      if (!_s.HookDone) RoomHook();
      _modeZeroFrame = a.Mode === 0;
      if (_modeZeroFrame) a.Mode = 1;
    }
    function PostDispatch(a, w) {
      if ((a.Flags & 0x10) !== 0) { w.PlaySound(a, 0xC); Hit(); w.RegisterAsPlayerTarget(a); }
      _s.LastClip = a.Anim.CurrentClip;
      if (_s.HitWindow !== 0) _s.HitWindow--;
      _s.PrevPosition = V(a.Position.X, a.Position.Y, a.Position.Z);
      if (_cooldownFrame !== w.FrameCounter) { _cooldownFrame = w.FrameCounter; if (AttackCooldown !== 0) AttackCooldown--; }
    }
    function FirstTick() {
      _s.SpawnBehaviour = _a.SubState & 0xFF;
      _a.SubState = 0;
      if (_s.SpawnBehaviour < 4) RequestClipOnly(0);
      else if (_s.SpawnBehaviour === 8) RequestClipOnly(0x0B);
      if (_a.Position.Y < 0) {
        _a.ShadowY = Math.trunc(_a.Position.Y);
        RequestClipOnly(0); _s.SpawnBehaviour = 0; _s.Plan = PlanDropIn;
      }
    }
    // 800FD1A0 writes +0x860 only: no +0x85C, so no commit - the spawn clip (+0x85E, 80076E78) keeps playing
    function RequestClipOnly(clip) { _a.RequestedClip = clip; }

    const SubStates = [() => Clip0(), () => Clip1(), () => Clip2(), () => Clip3(), () => Clip4(), () => Clip5(),
      () => Clip6(), null, () => Clip8(), () => Clip9(), () => Clip10(), () => Settle(), () => Settle(),
      () => Clip13(), () => Clip14(), () => Clip15(), () => Clip16(), null, null];

    // Mark is `ref _a.HandoffMark`
    const Gate = () => _a.Anim.Frame >= _a.Anim.TotalFrames;
    const PastEnd = () => _a.Anim.TotalFrames < _a.Anim.Frame;
    const Marker = ahead => _w.AnimMarker(_a, 1, ahead);
    const LoopJust = n => _s.Loops === n && _s.PrevLoops !== n;

    function Clip0() {
      if (!Gate()) return;
      switch (_s.Plan) {
        case 0: Plan0Idle(); break;
        case 1: case 2: HuntIdle(); break;
        case 5: AfterAttack(); break;
        case 7: PlayerDead(); break;
        case 10: DropIn(); break;
        case 12: Intro16_7(); break;
        case 13: Show16_7(); break;
        case 15: Trigger(1, 0x80); break;
      }
    }
    function Clip1() {
      if (!Gate()) return;
      if (_a.HandoffMark === 0) _s.T16 = 0;
      Footstep(1, 8);
      switch (_s.Plan) {
        case 0: Plan0Walk(); break;
        case 1: case 2: HuntWalk(); break;
        case 11: TurnAroundWalk(); break;
        case 15: Patrol16_1(); break;
      }
    }
    function Clip2() {
      if (!Gate()) return;
      Footstep(2, 9);
      switch (_s.Plan) {
        case 1: case 2: Combat(); break;
        case 6: SideStep(); break;
        case 11: TurnAroundRun(); break;
        case 18: Crossing4_1(); break;
      }
    }
    function Clip3() {
      if (!Gate() || !(_a.HandoffMark === 0 || _a.HandoffMark === 1) || !Marker(1)) return;
      if (_w.PlayerState === 3) _s.Plan = PlanPlayerDead;
      Trigger(0, 0x80);
    }
    function Clip4() {
      if (!Gate()) return;
      if (_a.HandoffMark === 0) {
        if (LoopJust(0x0E)) {
          _w.PlaySound(_a, 3);
          if (_a.DistanceToPlayer < 0xAF0 && Reach()) { Strike(); _a.HandoffMark++; }
        }
      } else if (_a.HandoffMark !== 1) return;
      AttackEnd();
    }
    function Clip5() {
      if (!Gate()) return;
      if (_a.HandoffMark === 0) {
        if (LoopJust(8)) _w.PlaySound(_a, 1);
        if (_s.Loops > 7 && _a.DistanceToPlayer < 0xA28 && Reach()) { Strike(); _a.HandoffMark++; }
      } else if (_a.HandoffMark !== 1) return;
      AttackEnd();
    }
    function AttackEnd() {
      if (!Marker(1)) return;
      if (_w.PlayerState === 3) _s.Plan = PlanPlayerDead;
      Trigger(0, 0x80);
    }
    function Clip6() {
      if (!Gate()) return;
      switch (_s.Plan) {
        case 3: Pounce(); break;
        case 4: Leap(); break;
        case 6: EvadeJump(); break;
        case 13: ScriptedExitPounce(); break;
        case 15: SteeredPounce(); break;
        case 17: HighJump(); break;
        case 18: Hop(); break;
      }
    }
    function Clip8() {
      switch (_a.HandoffMark) {
        case 0:
          if (_a.Anim.Frame <= _a.Anim.TotalFrames) return;
          _w.PlaySoundSet(_a, 6, 5); _a.HandoffMark++; break;
        case 1:
          if (!Marker(1)) return;
          FeedToken = 0; _a.HandoffMark++; break;
        case 2:
          if (_w.PlayerState === 3) _s.Plan = PlanFeedDone;
          Trigger(0, 0x80); break;
      }
    }
    const Clip9 = () => Flinch(1, PlanHunt);
    const Clip10 = () => Flinch(4, PlanTurnAround);
    function Flinch(ahead, plan) {
      _a.Velocity = Polar(_w.PlayerFacing, -20);
      switch (_a.HandoffMark) {
        case 0: if (PastEnd()) _a.HandoffMark++; break;
        case 1: if (Marker(ahead)) _a.HandoffMark++; break;
        case 2: _s.Plan = plan; Trigger(2, 0x80); break;
      }
    }
    function Settle() {
      if (_a.HandoffMark === 0) { if (PastEnd()) _a.HandoffMark++; }
      else if (_a.HandoffMark === 1 && Marker(2)) Trigger(0, 0x80);
    }
    function Clip13() {
      if (_a.HandoffMark === 0) { if (PastEnd()) _a.HandoffMark++; }
      else if (_a.HandoffMark === 1 && Marker(2)) { _s.Plan = PlanHunt; Trigger(2, 4); }
    }
    function Clip14() {
      const pa = _s.PlayerActionAtDeath;
      if (_s.Plan === PlanDead && pa > 6 && (pa < 9 || pa === 0x0F) && (LoopJust(0x14) || LoopJust(0x32)))
        _w.PlaySoundSet(_a, 6, 5);
      switch (_a.HandoffMark) {
        case 0: if (PastEnd()) _a.HandoffMark++; return;
        case 1: if (!Marker(2)) return; _w.SetChildPlayback(_a, 1); _a.HandoffMark++; return;
        case 2: if (!Marker(1)) return; _w.SetChildPlayback(_a, 0); _a.HandoffMark++; _s.T12 = 4; break;
        case 3: break;
        default: return;
      }
      if (_s.Plan === PlanDead) DeadFlags();
      else if (--_s.T12 === -1) { _w.SetChildPlayback(_a, 0x10); Trigger(0x0D, 0x80); }
    }
    function DeadFlags() {
      _w.SetChildPlayback(_a, 0);
      _a.Flags |= 0x10007;
      if (_a.Position.Y !== 0) _a.ShadowShown = false;
    }
    function Clip15() {
      _a.Velocity = Polar(_w.PlayerFacing, -48);
      if (!_s.HitAirborne) {
        switch (_a.HandoffMark) {
          case 0: if (_a.Anim.Frame <= _a.Anim.TotalFrames) return; _a.HandoffMark++; return;
          case 1: if (!Marker(4)) return; _w.SetChildPlayback(_a, 0); _a.HandoffMark++; _s.T12 = 4; break;
          case 2: break;
          default: return;
        }
        if (--_s.T12 !== -1) return;
        if (_s.Plan === PlanDead) DeadFlags();
        else { _w.SetChildPlayback(_a, 0x10); Trigger(0x0D, 0x80); }
        return;
      }
      switch (_a.HandoffMark) {
        case 0: if (_a.Anim.Frame <= _a.Anim.TotalFrames) return; _w.SetChildPlayback(_a, 0x40); _a.HandoffMark++; return;
        case 1: if (!LoopJust(0x10)) return; _s.T14 = -300; _w.SetChildPlayback(_a, 0); _a.HandoffMark++; return;
        case 2:
          Raise(_s.T14); _s.T14 = s16(_s.T14 << 1);
          if (Landed()) return;
          _a.HandoffMark++; _w.SetChildPlayback(_a, 0x10); return;
        case 3:
          if (!Marker(4)) return;
          _w.SetChildPlayback(_a, 0); _a.HandoffMark++; _s.T12 = 4;
          // falls through (goto case 4)
        case 4:
          if (--_s.T12 !== -1) return;
          if (_s.Plan === PlanDead) { _w.SetChildPlayback(_a, 0); _a.Flags |= 0x10007; }
          else { _w.SetChildPlayback(_a, 0x10); Trigger(0x0D, 0x80); }
          return;
      }
    }
    function Clip16() {
      if (_a.HandoffMark === 0) { if (PastEnd()) _a.HandoffMark++; return; }
      if (_a.HandoffMark !== 1 || !Marker(2)) return;
      if (_s.Plan === PlanDead) DeadFlags(); else Trigger(0x0D, 0x80);
    }

    // ---- plans
    function Plan0Idle() {
      if (_a.DistanceToPlayer < 0x3A99) { _s.Plan = PlanHunt; Trigger(1, 0x80); }
      if (Noticed()) { _s.Plan = PlanHunt; Trigger(1, 0x80); }
    }
    function HuntIdle() {
      if (AttackTest()) { _s.Plan = PlanChase; return; }
      _s.Plan = PlanHunt;
      Trigger(WallBetweenPlayer() ? 1 : 2, 0x80);
    }
    function Plan0Walk() {
      let walk = false;
      if (_s.SpawnBehaviour === 1 || _s.SpawnBehaviour === 2) {
        if (_s.T14 !== 0 || ProbeAhead(2) !== -1) TurnInPlace(_s.SpawnBehaviour === 1 ? 0x400 : 0x800);
        else walk = true;
      }
      if (walk) { _a.Velocity = Polar(_a.Facing, -26); _s.T16 = 0; }
      if (Noticed()) { _s.Plan = PlanChase; Trigger(2, 2); }
      _a.HandoffMark = 1;
    }
    function HuntWalk() {
      let steered = false;
      if (!WallBetweenPlayer()) {
        if (InCone(0x400) || _w.GlobalWakeSignal) { _s.Plan = PlanChase; Trigger(2, 2); }
        if (Reach()) { Steer(0, 0x80); steered = true; }
      }
      if (!steered) {
        if (!MovedAtMost(0x50)) _a.Facing = (_a.Facing + 0x100) & 0xFFF;
        else AvoidWalls(1, 0x38);
      }
      _a.Velocity = Polar(_a.Facing, -26);
      _a.HandoffMark = 1;
    }
    function Combat() {
      const d = _a.DistanceToPlayer;
      if (d < 0x1F41 && _s.Plan === PlanChase) _s.Plan = PlanHunt;
      if (!WallBetweenPlayer()) {
        if (!Reach()) {
          const f = ApproachFlags();
          if (f === 0) { _s.Plan = PlanLeap; Trigger(6, 0x40); }
          else if ((f & 5) === 1) { if (Steer(0, 0x80) === 0) _a.Velocity = Polar(_a.Facing, 100); }
          else { Steer((f & 4) === 0 ? 0 : 3, 0x80); _a.Velocity = PolarRounded(_a.Facing, -400); }
        } else {
          Steer(0, 0x80);
          if (d > 0x9C4) {
            _a.Velocity = Polar(_a.Facing, -156);
            if (d < 6000) {
              if (d > 0x1193 && InCone(10)) { _s.Plan = PlanPounce; Trigger(6, 0x40); return; }
            } else if (Timer30()) { Trigger(6, 0x10); _s.Plan = PlanPounce; return; }
          }
          if (AttackTest()) return;
        }
      } else {
        AvoidWalls(1, 0xA1);
        _a.Velocity = Polar(_a.Facing, -156);
      }
      if (d > 0x9C3 || !_w.GlobalBlockA3040) return;
      _s.Plan = PlanSideStep;
      Trigger(6, 0x80);
    }
    function Pounce() {
      switch (_a.HandoffMark) {
        case 0:
          _a.Facing = (_w.PlayerFacing + 0x800) & 0xFFF;
          _w.PlaySoundSet(_a, 10, 0);
          _s.T16 = 1; _s.IgnoreHits = false; _a.HandoffMark++;
          // falls through (goto case 1)
        case 1:
          _a.Velocity = PolarRounded(_a.Facing, -300);
          RiseStep(800); return;
        case 2:
          _a.Velocity = PolarRounded(_a.Facing, -300);
          MidAirHit();
          if (!FallStep(800)) return;
          _s.Plan = PlanChase; Trigger(2, 0x80); return;
      }
    }
    function RiseStep(height) {
      _s.T14 = s16(idiv(height, _s.T16));
      Raise(_s.T14);
      if (_s.T14 < 0x65) _a.HandoffMark++; else _s.T16++;
    }
    function FallStep(height) {
      const step = idiv(height, _s.T16);
      _s.T14 = s16(step);
      Raise(-step);
      if (_s.T16 > 1) _s.T16--;
      return !Landed();
    }
    function Leap() {
      switch (_a.HandoffMark) {
        case 0:
          _w.PlaySoundSet(_a, 10, 0);
          _a.Facing = (_w.PlayerFacing + 0x800) & 0xFFF;
          _s.T16 = 1; _s.T12 = LeapSpeed(); _a.HandoffMark++;
          // falls through
        case 1:
          _a.Velocity = PolarRounded(_a.Facing, _s.T12); RiseStep(800); return;
        case 2:
          _a.Velocity = PolarRounded(_a.Facing, _s.T12);
          if (!FallStep(800)) return;
          if (!_w.EventFlag(0x45) && EventLatch === 0 && _w.Stage === 0x10 && _w.Room === 9) {
            _w.SetEventFlag(0x45); _w.Script800738B0(0xFF, 0xFF, 0x16, 9);
          }
          EventLatch = 1; _s.Plan = PlanChase; Trigger(2, 0x20); return;
      }
    }
    function LeapSpeed() {
      const x = Math.imul(R80011558(_w), _slots[0].Seed);
      return s16(s16(x - idiv(x, 5) * 5 + 0x19) * 0x14);
    }
    function AfterAttack() {
      if (_a.HandoffMark === 0) { _s.T12 = _w.PlayerState === 1 ? 0 : 0x14; _a.HandoffMark++; }
      else if (_a.HandoffMark !== 1) return;
      _s.T12 = s16(_s.T12 - 1);
      if (_s.T12 >= 1) return;
      if (ChooseSideStep() === 0) { const r = R80011558(_w); _s.T14 = s16(r - idiv(r, 30) * 30 + 30); }
      else { _s.Plan = PlanPounce; Trigger(6, 0x80); }
    }
    function SideStep() {
      if (_a.HandoffMark === 0) {
        _a.Facing = _s.StepSide === 1 ? _a.Facing + 0x200 : _a.Facing - 0x200;
        _a.HandoffMark++; SideStepRun();
      } else if (_a.HandoffMark === 1) SideStepRun();
      _a.Velocity = Polar(_a.Facing, -200);
    }
    function SideStepRun() {
      if (ProbeAhead(1) >= 0 || !Reach() || (_s.T14 = s16(_s.T14 - 1)) === -1) {
        _s.StepSide = 0; _s.T14 = 0; _s.Plan = PlanHunt;
      }
    }
    function EvadeJump() {
      if (_a.HandoffMark === 0) { _w.PlaySoundSet(_a, 10, 0); _s.T16 = 1; _s.T12 = LeapSpeed(); _a.HandoffMark++; }
      Pounce();
    }
    function PlayerDead() {
      switch (_a.HandoffMark) {
        case 0: _s.T12 = 0x0F; _a.HandoffMark++;
          // falls through
        case 1: _s.T12 = s16(_s.T12 - 1); if (_s.T12 < 1) _a.HandoffMark++; return;
        case 2:
          if (FeedToken !== 0 || FeedCount > 2 || !Reach()) return;
          FeedToken = 1; FeedCount++; Trigger(8, 0x80); return;
      }
    }
    function DropIn() {
      if (_a.HandoffMark === 0) {
        Steer(0, 0x60);
        if (_a.DistanceToPlayer < 6000 && Reach()) { _a.HandoffMark++; _s.T14 = 0x28; }
      } else if (_a.HandoffMark === 1) {
        Raise(-_s.T14); _s.T14 += 0x14;
        if (!Landed()) { _s.Plan = PlanHunt; Trigger(0, 0x80); }
      }
    }
    const TurnAroundWalk = () => TurnAround(-20, 0x20, true);
    const TurnAroundRun = () => TurnAround(-156, 0xA0, false);
    function TurnAround(speed, step, requestRun) {
      _a.Velocity = Polar(_a.Facing, speed);
      switch (_a.HandoffMark) {
        case 0: _s.T14 = step; _a.HandoffMark++;
          // falls through
        case 1:
          _a.Facing += step;
          if (_s.T14 < 0x800) { _s.T14 += step; return; }
          _a.HandoffMark++;
          // falls through
        case 2:
          _s.Plan = PlanHunt;
          if (requestRun && !WallBetweenPlayer()) Trigger(2, 0x80);
          return;
      }
    }
    function Intro16_7() {
      if (_a.HandoffMark === 0) {
        if (!_w.EventFlag(0x42)) {
          if (_a.DistanceToPlayer < 8000) {
            // 800FAAC4 step 0: 80092D68(800A9300) restarts the room object (the wall's one-shot), flag 0x42, the wall
            // list counts A 14, B 13, C 4
            if (typeof catPlayOnce === 'function') catPlayOnce('STG10_2D2_3');
            _w.SetEventFlag(0x42); _a.HandoffMark++; _s.T14 = 0;
            if (typeof navRecount === 'function') navRecount(16, 7, {a: 14, b: 13, c: 4});
          }
        } else {
          _s.HookDone = true; _s.Plan = PlanHunt;
          _a.Position = V(0x898, 0, -12500); _a.Facing = 0xC00;   // game 0x400 (+0x800 viewer frame)
        }
      } else if (_a.HandoffMark === 1) {
        if (_s.T14 < 5) _s.T14++;
        else {
          _w.Sfx(6, 2); _w.Sfx(6, 3); _w.Script800738B0(0xFF, 0xFF, 0x16, 9); _s.HookDone = true; _s.Plan = PlanPounce; Trigger(6, 0x80);
        }
      }
    }
    function Show16_7() {
      switch (_a.HandoffMark) {
        case 0: _a.HandoffMark++;
          // falls through
        case 1:
          if (_w.Global800B4208 !== -700) return;
          _a.Visible = true; _a.HandoffMark++; return;
        case 2: Trigger(6, 0x80); return;
      }
    }
    function ScriptedExitPounce() {
      if (_a.HandoffMark === 0) { _w.PlaySoundSet(_a, 10, 0); _s.T16 = 1; _a.HandoffMark++; }
      Pounce();
      // 800FAD24: 80080EEC(6, 6), 800738B0(0xFF, 0xFF, 0x16, 9), +0x29 = 0 (out of the update loop,
      // 800807B4) and the actor count 0x800AF840 = 0, which ends STG16 hook 1's view (controls.js nav16; fork)
      if (_a.RequestedClip === 2) { _w.Sfx(6, 6); _w.Script800738B0(0xFF, 0xFF, 0x16, 9); _a.Visible = false; _a.Active = false; _w.ActorCountZero(); }
    }
    function HighJump() {
      switch (_a.HandoffMark) {
        case 0: _w.PlaySoundSet(_a, 10, 0); _s.T16 = 1; _s.T12 = LeapSpeed(); _a.HandoffMark++;
          // falls through
        case 1: _a.Velocity = PolarRounded(_a.Facing, -160); RiseStep(0x514); return;
        case 2:
          _a.Velocity = PolarRounded(_a.Facing, -160); MidAirHit();
          if (!FallStep(2000)) return;
          _s.Plan = PlanChase; Trigger(2, 0x80); return;
      }
    }
    function Patrol16_1() {
      if (_a.HandoffMark === 0) {
        _a.Velocity = Polar(_a.Facing, -20);
        if (ProbeAhead(1) !== -1) { _s.T14 = 0; _a.HandoffMark++; }
      } else if (_a.HandoffMark === 1) {
        _a.Facing += 0x40; _s.T14 = s16(_s.T14 + 0x40);
        if (_s.T14 > 0x7FF) _a.HandoffMark = 0;
      }
      if (_w.PlayerPosition.Z > -0x1F41) { _s.Plan = PlanPounce; _s.IgnoreHits = true; Trigger(6, 0x80); }
    }
    function SteeredPounce() {
      if (_a.HandoffMark === 0) { _w.PlaySoundSet(_a, 10, 0); _s.T16 = 1; _a.HandoffMark++; }
      Steer(0, 0x80); Pounce();
    }
    function Crossing4_1() {
      if (_s.ScriptStep === 0) {
        const target = V(_a.Position.X, _w.PlayerPosition.Y, _w.PlayerPosition.Z);
        if (SteerAt(target, target, 0x80) === 0) _s.ScriptStep++;
      } else if (_s.ScriptStep === 1 && ProbeAhead(1) !== -1) Trigger(6, 0x80);
      _a.Velocity = Polar(_a.Facing, -80);
    }
    function Hop() {
      _a.PendingMove = add(_a.PendingMove, mul(Polar(_a.Facing, -90), 5));
      switch (_a.HandoffMark) {
        case 0: _a.Flags |= 0x8000; _w.PlaySoundSet(_a, 10, 0); _s.T14 = 800; _a.HandoffMark++;
          // falls through
        case 1: Raise(_s.T14); _s.T14 = s16(idiv(_s.T14, 2)); if (_s.T14 < 0x0B) _a.HandoffMark++; return;
        case 2:
          Raise(-_s.T14); _s.T14 = s16(_s.T14 << 1);
          if (Landed()) return;
          _a.Flags &= ~0x8000; _s.Plan = PlanChase; Trigger(2, 0x10); return;
      }
    }

    // ---- attack and side-step
    function AttackTest() {
      if (!Reach() || _a.DistanceToPlayer >= 0x9C4 || !FacingEachOther()) return false;
      if (!InCone(0x71) || _w.PlayerState === 2) return false;
      if (_w.GlobalBlockA3040 || AttackCooldown !== 0) return false;
      _s.Plan = PlanAfterAttack;
      if (_s.HalfHealth < s16(_a.Health) || _w.PlayerHealth > 100) {
        let slow = _w.PlayerAction < 2;
        if (!slow) { const x = Math.imul(R80011558(_w), _s.Seed); slow = x === idiv(x, 9) * 9; }
        Trigger(5, 0x40);
        AttackCooldown = slow ? 0x1D : 0x15;
      } else { Trigger(4, 0x40); AttackCooldown = 0x18; }
      return true;
    }
    function ChooseSideStep() {
      const blocked = PlayerSideProbes(1);
      switch (blocked) {
        case 3: return 1;
        case 1: _s.StepSide = 2; break;
        case 2: _s.StepSide = 1; break;
        default:
          switch (PlayerLineSide()) {
            case 0: _s.StepSide = R80011558(_w) + _s.Seed === 0 ? 2 : 1; break;
            case 1: _s.StepSide = FacingEachOther() ? 1 : 2; break;
            case 2: _s.StepSide = FacingEachOther() ? 2 : 1; break;
          }
          break;
      }
      _s.Plan = PlanSideStep;
      Trigger(2, 2);
      return 0;
    }

    // ---- the hit, FUN_800FC4C8
    function Hit() {
      const a = _a;
      a.Flags &= ~0x10;
      const q = a.DamageQueue;
      let firstSourceSoft = false, sum = 0;
      if (_s.Plan !== PlanSideStep) {
        if (_s.Plan === PlanDead || _s.Plan === PlanCrossing4_1 || _s.IgnoreHits) { q.length = 0; return; }
        for (const [damage] of q) sum = s16(sum + damage);
        if (s16(a.Health) - sum > 0) {
          if (a.ShadowY === 0) {
            _s.Stagger = (_s.Stagger + (_w.PlayerAction < 4 ? 1 : 2)) & 0xFF;
            if (_s.HitWindow !== 0 && _s.Stagger > 2) {
              _s.Stagger = 0;
              if (ProbeAhead(6) === -1) {
                _s.Plan = PlanSideStep; Trigger(6, 0x40); q.length = 0; _s.HitWindow = 0; a.dodged = true; return;
              }
              if (ChooseSideStep() === 0) {
                const r = R80011558(_w); _s.T14 = s16(r - idiv(r, 30) * 30 + 30);
                q.length = 0; _s.HitWindow = 0; a.dodged = true; return;
              }
            }
          } else _s.Stagger = 0;
        }
      }
      _s.HitWindow = 100;
      a.Health = s16(s16(a.Health) - sum);
      if (q.length > 1 && (q[0][1] === 0 || q[0][1] === 4)) firstSourceSoft = true;
      if (s16(a.Health) < 1) { _s.PlayerActionAtDeath = u16(_w.PlayerAction); _w.DropPickup(a, a.SpawnId); }
      q.length = 0;
      const dead = s16(a.Health) < 1;
      let clip, mode;
      if (_s.Plan === PlanPatrol16_1) {
        mode = 0x40;
        if (dead) { clip = 0x0E; a.ShadowShown = false; _s.Plan = PlanDead; }
        else { clip = 6; _s.Plan = PlanPounce; _s.IgnoreHits = true; }
        Trigger(clip, mode); return;
      }
      if (dead) _s.Plan = PlanDead;
      else {
        if (_s.Plan === PlanSideStep) return;
        _s.Plan = PlanHunt;
        if (_s.LastClip === 9 && a.Anim.Frame === 0xE2) return;
        if (_s.LastClip === 10 && a.Anim.Frame === 0xE8) return;
      }
      if (a.ShadowY !== 0) {
        _s.HitAirborne = true;
        if (a.Anim.CurrentClip === 0x0E || a.Anim.CurrentClip === 0x0F) return;
        _w.PlaySound(a, 4);
        Trigger(FacingEachOther() ? 0x0F : 0x0E, 8); return;
      }
      _s.HitAirborne = false;
      mode = 0x40;
      if (a.Anim.CurrentClip === 0x0F || (a.Anim.CurrentClip === 0x0D && _slots[0].Loops < 7)) {
        _w.PlaySound(a, 4); clip = 0x10;
      } else if (FacingEachOther()) {
        if (_w.PlayerAction < 4 || (!dead && !firstSourceSoft)) {
          if (!dead) {
            _w.PlaySound(a, 4); Trigger(9, 0x40);
            if (_s.LastClip === 9 && _s.Loops < 8) a.Flag862 = 1;
            if (_s.LastClip === 10 && _s.Loops <= 5) a.Flag862 = 1;
            return;
          }
          _w.PlaySoundSet(a, 6, 5); clip = 0x0E;
        } else if (dead) { _w.PlaySoundSet(a, 6, 5); clip = 0x0E; }
        else { _w.PlaySound(a, 4); clip = 0x0F; }
      } else if (dead) { _w.PlaySoundSet(a, 6, 5); clip = 0x0E; }
      else { _w.PlaySound(a, 4); clip = 0x0A; }
      Trigger(clip, mode);
    }

    // ---- room hooks, FUN_800FD044. Stage/Room = the actor's own room record (r1cTick: v.rm; the game's current room is
    // the one its actors live in). rooms[0] was wrong in 4/1 (ROOM_4_000 leads with the empty alias 4/0, so Hook4_1 never
    // ran) and for 1/3's cleaners in LOC_1_000-032 (rooms[0] = 1/0, so Hook1_3 never ran there).
    function RoomHook() {
      switch (_w.Stage) {
        case 1: if (_w.Room === 3) Hook1_3(); return;
        case 4: if (_w.Room === 1) Hook4_1(); return;
        case 0x10:
          if (_w.Room === 7) Hook16_7();
          else if (_w.Room === 1) { if (_a.SpawnId === 0xDE) { _s.Plan = PlanPatrol16_1; _s.HookDone = true; } }
          else if (_w.Room === 9) Hook16_9();
          return;
        default: _s.HookDone = true; return;
      }
    }
    const TriggerZ1_3 = [0x2DE0, 0x7E0, -0x1E20];
    function Hook1_3() {
      let bit, index;
      switch (_a.SpawnId) {
        case 0x23: bit = 0x76; index = 0; break;
        case 0x24: bit = 0x77; index = 1; break;
        case 0x25: bit = 0x78; index = 2; break;
        default: return;
      }
      if (_w.EventFlag(bit)) { _a.Position.X = 0; _s.HookDone = true; return; }
      switch (_s.ScriptStep) {
        case 0:
          _a.Visible = false; Raise(-2000); _s.Plan = PlanHidden1_3; _s.ScriptStep++;
          // falls through
        case 1:
          if (_w.PlayerPosition.Z <= TriggerZ1_3[index]) {
            _a.Visible = true; _s.Plan = PlanHighJump; Trigger(6, 8); _s.ScriptStep++;
          }
          return;
        case 2:
          if (_s.Plan === PlanHighJump) return;
          _w.SetEventFlag(bit); _s.HookDone = true; return;
      }
    }
    function Hook4_1() {
      if (_a.Position.Z * _w.PlayerPosition.Z < 0 && _a.Anim.CurrentClip === 2 && _s.Plan !== PlanCrossing4_1) {
        _s.Plan = PlanCrossing4_1; _a.HandoffMark = 0; _s.ScriptStep = 0;
      }
    }
    function Hook16_7() {
      if (_a.SpawnId === 0xE7) _s.Plan = PlanIntro16_7;
      else if (_a.SpawnId === 0xE8) {
        if (!_w.EventFlag(0x44)) { _a.Visible = false; _a.Active = false; }   // +0x29 = 0: never updated again (emulator: frozen at spawn)
        else { _a.Visible = false; _s.Plan = PlanShow16_7; }
        _s.HookDone = true;
      }
    }
    function Hook16_9() {
      if (_a.SpawnId !== 0xED) return;
      if (_w.EventFlag(0x45)) { _a.Position = V(0xA66, 0, -0xA58); _a.Facing = 0xC00; _s.HookDone = true; return; }
      if (!_w.EventFlag(0x41)) { _s.Plan = PlanWait16_9; _a.Visible = true; }
      else { _s.Plan = PlanLeap; Trigger(6, 0x80); _a.Visible = true; _s.HookDone = true; }
    }

    // ---- helpers
    function Trigger(clip, mode) {
      _a.PendingSubState = clip; _a.RequestedClip = clip;
      _a.Anim.Request(clip, mode);
      _a.Flags &= 0xFFFF7FF3;
    }
    const Reach = () => (_a.Flags & 0x40) !== 0;
    function Timer30() {
      if (_s.Timer30 === 0) { _s.Timer30 = 0x1E; R80011558(_w); return true; }
      _s.Timer30--; return false;
    }
    // 800F94C8 / 800F996C: stage 16 room 1 plays the room bank (80080EEC slot 6) instead, the step fading with distance
    const Room16_1 = () => _w.Stage === 16 && _w.Room === 1;
    function Footstep(a, b) {
      if (!LoopJust(a) && !LoopJust(b)) return;
      if (Room16_1() && (_a.Position.Y | 0) === 0) { const v = Math.min(Math.floor(_a.DistanceToPlayer / 80), 127); _w.Sfx(6, 0, 127 - v, 127 - v); }
      else _w.PlaySoundSet(_a, 8, 2);
    }
    function Raise(d) { _a.ShadowY -= d; _a.Position.Y -= d; }
    function Landed() {
      if (_a.ShadowY < 0) return true;
      _a.Position.Y = 0; _a.ShadowY = 0;
      if (Room16_1()) _w.Sfx(6, 1); else _w.PlaySoundSet(_a, 8, 2);
      return false;
    }
    function Strike() {
      if (_w.PlayerState === 1 && !_w.GlobalBlockB87C8 && !_w.GlobalBlockA3040) _w.ResolveDamage(_a, 7);
      if ((_a.DistanceToPlayer >>> 0) < 0x8FC) {
        const push = Math.min(0x8FC - _a.DistanceToPlayer, 1000);
        _a.Velocity = PolarRounded(_a.Facing, push);
      }
    }
    function MidAirHit() {
      if (_a.Position.Y > -0x6A5 && (_a.DistanceToPlayer >>> 0) < 0x7D1 && FacingEachOther() && Reach()) Strike();
    }
    function Noticed() {
      if (_s.Seed % 10 === 0 && InCone(0x400) && !WallBetweenPlayer()) return true;
      return (_a.Flags & 0x10) !== 0;
    }
    function FacingEachOther() {
      const d = Math.abs(_w.PlayerFacing - _a.Facing);
      return !(((d - 0x47D) & 0xFFFF) > 0x706);
    }
    const InCone = w => InConeOf(_w.PlayerPosition, w);
    function InConeOf(p, w) {
      const pos = _a.Position;
      const ra = add(pos, Polar(_a.Facing - w, -100)), rb = add(pos, Polar(_a.Facing + w, -100));
      return Side(pos, ra, p) > 0 && Side(pos, rb, p) < 0;
    }
    function BehindPlayer() {
      const pp = _w.PlayerPosition, u = (_w.PlayerFacing + 0xA26) & 0xFFF;
      const r1 = add(pp, Polar(u, 100)), r2 = add(pp, Polar(u - 0x44C, 100));
      return Side(pp, r1, _a.Position) > 0 && Side(pp, r2, _a.Position) < 0;
    }
    function PlayerLineSide() {
      const pp = _w.PlayerPosition;
      const s = Side(pp, add(pp, Polar(_w.PlayerFacing, -100)), _a.Position);
      return s === 0 ? 0 : s > 0 ? 1 : 2;
    }
    function Steer(lead, turn) {
      let target = _w.PlayerPosition;
      if (lead !== 0) target = add(target, mul(Polar(_w.PlayerFacing, -100), 10 * lead));
      return SteerAt(target, _w.PlayerPosition, turn);
    }
    function SteerAt(target, coneAt, turn) {
      if (InConeOf(coneAt, 0x71)) return 0;
      const pos = _a.Position;
      if (Side(pos, add(pos, Polar(_a.Facing, -100)), target) < 0) turn = -turn;
      _a.Facing = (_a.Facing + turn) & 0xFFF;
      return turn;
    }
    function ApproachFlags() {
      let f = (_a.DistanceToPlayer >>> 0) < 2000 ? 1 : 0;
      if (!BehindPlayer()) f |= 4;
      if (!InCone(0x71)) f |= 8;
      if (!PlayerCanBePushed()) f |= 0x10;
      if (_w.Stage === 2 && _w.Room === 0x0C) f &= 0xFE;
      return f;
    }
    const WallBetweenPlayer = () =>
      (_w.Stage === 0x10 && _w.Room === 9 ? _w.WallHit2(_a.Position, _w.PlayerPosition)
                                          : _w.WallHit(_a.Position, _w.PlayerPosition)) !== -1;
    const ProbeAhead = n => _w.WallHit(_a.Position, add(_a.Position, mul(Polar(_a.Facing, -100), 10 * n)));
    function PlayerSideProbes(n) {
      const pp = _w.PlayerPosition;
      const a = _w.WallHit(pp, add(pp, mul(Polar((_w.PlayerFacing + 0x400) & 0xFFF, -100), 10 * n)));
      const b = _w.WallHit(pp, add(pp, mul(Polar((_w.PlayerFacing + 0xC00) & 0xFFF, -100), 10 * n)));
      return (a !== -1 ? 2 : 0) | (b !== -1 ? 1 : 0);
    }
    const PushOffsets = [-0x155, -0x200, 0x155, 0x200];
    function PlayerCanBePushed() {
      const pp = _w.PlayerPosition;
      if (_w.WallHit(_a.Position, add(pp, mul(Polar(_w.PlayerFacing, -100), 30))) === -1) return true;
      for (const o of PushOffsets)
        if (_w.WallHit(_a.Position, add(pp, mul(Polar(_w.PlayerFacing + o, -100), 30))) === -1) return true;
      return false;
    }
    // 800F8128: 8007C4D0 = SquareRoot0 (8002AB6C, truncating) of the 32-bit dx^2 + dy^2 + dz^2 (was Math.hypot)
    const MovedAtMost = d => {
      const dx = (_s.PrevPosition.X - _a.Position.X) | 0, dy = (_s.PrevPosition.Y - _a.Position.Y) | 0, dz = (_s.PrevPosition.Z - _a.Position.Z) | 0;
      return sqrt0((Math.imul(dx, dx) + Math.imul(dy, dy) + Math.imul(dz, dz)) | 0) <= d;
    };
    function TurnInPlace(total) {
      if (_s.T14 === 0) _s.T16 = (_s.Seed & 1) + 1;
      _a.Facing += _s.T16 === 1 ? 0x20 : -0x20;
      _s.T14 = s16(_s.T14 + 0x20);
      if (_s.T14 >= total) _s.T14 = 0;
    }
    function AvoidWalls(lead, turn) {
      if (turn === 0) { const x = Math.imul(_w.RandBios(), _s.Seed); turn = s16(x - idiv(x, 100) * 100 + 0x33); }
      const hit = ProbeAhead(lead);
      if (hit === -1) { _s.AvoidSide = 0; return; }
      if (_s.AvoidSide === 0) {
        const yaw = _a.Facing;
        _a.Facing = (yaw + 0x400) & 0xFFF; const left = ProbeAhead(lead);
        _a.Facing = (_a.Facing + 0x800) & 0xFFF; const right = ProbeAhead(lead);
        if (hit === left) _s.AvoidSide = 1;
        else if (hit === right) _s.AvoidSide = 2;
        else if (left === -1) _s.AvoidSide = right !== -1 ? 2 : (_s.Seed & 1) + 1;
        else if (right === -1) _s.AvoidSide = 1;
        else if (_w.WallDistance(hit, _a.Position) < 1000) _s.AvoidSide = (_s.Seed & 1) + 1;
        else _s.AvoidSide = 0;
        _a.Facing = yaw;
      }
      if (_s.AvoidSide === 1) _a.Facing -= turn;
      else if (_s.AvoidSide === 2) _a.Facing += turn;
      _a.Facing &= 0xFFF;
    }

    // PsxEnemyImage.Tick: no tick while a clip change is pending; commit +0x31A afterwards
    function Tick(a, w) {
      if (a.Anim.ChangePending) return;
      PreDispatch(a, w);
      if (ModeRunsSubStates(a.Mode)) {
        const h = a.SubState >= 0 && a.SubState < SubStates.length ? SubStates[a.SubState] : null;
        if (h) h();
      }
      PostDispatch(a, w);
      if (a.PendingSubState >= 0) { a.SubState = a.PendingSubState; a.HandoffMark = 0; a.PendingSubState = -1; }
    }
    // the per-tick diff (tools/vm/diff1c.js) seeds the pack globals and the spawn set from the game
    const pack = {get AttackCooldown() { return AttackCooldown; }, set AttackCooldown(v) { AttackCooldown = v; },
      get CooldownFrame() { return _cooldownFrame; }, set CooldownFrame(v) { _cooldownFrame = v; },
      get FeedToken() { return FeedToken; }, set FeedToken(v) { FeedToken = v; },
      get FeedCount() { return FeedCount; }, set FeedCount(v) { FeedCount = v; },
      get EventLatch() { return EventLatch; }, set EventLatch(v) { EventLatch = v; }, spawned: _spawned, slots: _slots};
    return {Tick, SlotOf, pack, get cooldown() { return AttackCooldown; }};
  }
  return {makeImage, Polar};
})();

// ------------------------------------------------------------------ the viewer host
let r1cImage = null, r1cGroup = null, r1cHurt = 0;
// Progress flags (bank 0x80063750) the record set itself this room load (0x42 / 0x45 / 0x76..0x78), on top of the flags box.
let r1cFlags = {};
function r1cWorld() {
  // the player: the lure box or play mode's player, else nobody - evNowhere(), far outside the room (events.js evTarget)
  const p = evTarget() || evNowhere(), playing = typeof play !== 'undefined' && play.on;
  const ev = evData && evData.rooms && evData.rooms[0];
  // 800F8574 (0x1C) / 800F8A84 (0x1E): list 1 crossed from the wall's front only (wallFront, controls.js). This
  // was navCross, the mover's two-sided test: "cleaners obstacle detection is glitchy".
  const cross = (f, t) => typeof nav === 'undefined' ? -1 : wallFront(f.X, f.Z, t.X, t.Z, nav.walls);
  return {
    PlayerPosition: {X: p.x, Y: 0, Z: p.z},
    // live, as the game reads the globals: a hit landed earlier in the frame (this actor's own, or another's) is seen by
    // the rest of the frame - 0x13's tail turns back to the walk the tick its swipe kills (VM tools/vm/diff13.js s2_10)
    get PlayerHealth() { return playing ? play.hp : 200; },
    // 80084D44 puts the player in state 2 and 800839F0 runs the hurt shake. Stepped by hand it is
    // 15 frames, assuming the shake word 800A8A4E starts below 150 (its rest value is unread).
    get PlayerState() { return playing && play.dead ? 3 : r1cHurt > 0 ? 2 : 1; },
    PlayerFacing: p.yaw & 0xfff,
    PlayerAction: 0,
    Stage: ev ? ev.stage | 0 : 0, Room: ev ? ev.room | 0 : 0,
    FrameCounter: GCLK.fc,                                   // 0x800635A0 (gameclock.js)
    ActorCount: evActors.filter(a => a.e && a.e.behaviour === 0x1C).length,
    GlobalWakeSignal: typeof zAiming === 'function' && zAiming(),
    GlobalBlockA3040: false, GlobalBlockB87C8: false,
    Global800B4208: typeof nav16 !== 'undefined' ? nav16.vry : 500,   // GsRVIEW2 vry (STG16 hook 1 sets -700; fork)
    ActorCountZero: () => { if (typeof nav16 !== 'undefined') nav16.count0 = GCLK.ticks; },   // the tick (controls.js navStageFrame)
    Rand: () => Math.floor(Math.random() * 0x8000),
    // 8008063C, the kill hook every record calls: only the Tyrant's (record 0x16 / 0x17) drops an item (events.js)
    DropPickup: a => { if (typeof evDropPickup === 'function') evDropPickup(a); },
    // 8009980C(actor, mode, 0, 0, 2) = 80099AA8, the dust (fx.js rfxDust): only rooms 4/11 and 16/0 spawn
    Effect2: (a, mode) => { if (typeof rfxDust === 'function' && a.v) rfxDust(a.v, mode, a.Position.X, a.Position.Z); },
    RandBios: () => Math.floor(Math.random() * 0x8000),
    AnimMarker: (a, ch, ahead) => a.Anim.Marker ? a.Anim.Marker(ahead, ch) : a.Anim.clipFrames + ahead >= a.Anim.length,
    WallHit: cross,
    // 800F871C: list 2 (800B63E4, stride 0x14), both sides, every zero counting as the < 1 side
    WallHit2: (f, t) => {
      if (typeof nav === 'undefined' || !nav.sight) return -1;
      const ax = f.X | 0, az = f.Z | 0, bx = t.X | 0, bz = t.Z | 0, sg = v => (v | 0) < 1 ? -1 : 1;
      for (let i = 0; i < nav.sight.length; i++) {
        const s = nav.sight[i], x1 = s[0], z1 = s[1], dx = s[2] - x1, dz = s[3] - z1;
        if (sg(Math.imul(dz, ax - x1) - Math.imul(dx, az - z1)) * sg(Math.imul(dz, bx - x1) - Math.imul(dx, bz - z1)) < 0 &&
            sg(Math.imul(bz - az, x1 - ax) - Math.imul(bx - ax, z1 - az)) * sg(Math.imul(bz - az, s[2] - ax) - Math.imul(bx - ax, s[3] - az)) < 0) return i;
      }
      return -1;
    },
    WallDistance: (i, q) => wallLine(q.X, q.Z, nav.walls[i]),   // 8007C53C: to the wall's line, not the segment
    ResolveDamage: (a, type) => {
      if (!playing || play.dead) return false;
      let atk = a.atk; if (play.half) atk = Math.trunc(atk / 2);
      play.hp -= atk; play.flash = 8; play.last = `${a.v.meta.id} strikes you for ${atk}`; r1cHurt = 15;
      if (play.hp <= 0) { play.hp = 0; play.dead = true; play.last = 'you are dead'; }
      return true;
    },
    // 8008FDF0 / 8008FD9C on bank 0x80063750 (was a constant false: 0xE8 in 16/7 never left +0x29 = 0 and 1/3's and 16/9's
    // set flags were ignored; from the fork). The set reaches the flag box too (navFlagSet): the bank is the game's story
    // flags, kept across rooms - 16/7's wall break (0x42) only lived here, so the wall stood again on the next load
    // (BUGS 19: "door back after cable car").
    EventFlag: n => !!r1cFlags[n] || (typeof evFlag === 'function' && evFlag(n)),
    SetEventFlag: n => { r1cFlags[n] = true; if (typeof navFlagSet === 'function') navFlagSet(n); },
    Script800738B0: (a, b, c, d) => { if (typeof padRumble === 'function') padRumble(a, b, c, d); },   // rumble.js
    // 80081010(actor, id) / 80081B74(actor, a1, a2): the game's code in the viewer's sound box (sound.js sndFoe)
    PlaySound: (a, id) => { if (typeof sndFoe === 'function') sndFoe(a, id); },
    PlaySoundSet: (a, a1, a2) => { if (typeof sndFoe === 'function') sndFoe(a, a2, [a1, a2]); },
    // 80081104(actor, slot, id) / 80081990(actor, slot, a1, a2); slot -1 = 0x21's rule from +0x84E (rec21.js header)
    PlaySoundSlot: (a, slot, id) => { if (typeof sndFoe === 'function') sndFoe(a, id, undefined, slot); },
    PlaySoundSetSlot: (a, slot, a1, a2) => { if (typeof sndFoe === 'function') sndFoe(a, a2, [a1, a2], slot); },
    // 80080EEC(slot, id, l, r): a one-shot at a fixed volume (slot 6 = the room bank)
    Sfx: (slot, id, l = 127, r = 127) => { if (typeof sndSe === 'function') sndSe(slot, id, l, r); },
    // record 0x1E's looping voice 800F8460 (16 / 17) and its stop 800F8688
    PlayVoice: (a, id) => { if (typeof sndFoeVoice === 'function') sndFoeVoice(a, id); },
    StopVoice: a => { if (typeof sndFoeVoice === 'function') sndFoeVoice(a, -1); },
    RegisterAsPlayerTarget: () => {},
    // 800F86E4 shape (0x1C 800F9420, 0x1E 800F980C, 0x21 800F8A54): every part's speed +0x0D and rframe +0x10 = 0,
    // on the live GsSEQ player (seqlive.js)
    SetChildPlayback: (a, sp) => { if (a.Anim.live) a.Anim.live.speed(sp); },
  };
}
// The live player beside the host's clock (the models with meta.seq: 0x1C, 0x1E, 0x21): r1cLiveStep after every
// clipFrames++ (8007EC74 once, then the pose it interpolated), r1cLiveCommit at the commit, before aiPlay (it keeps
// the pose at the request, which the commit's first key pair blends from). The drawn frame is the player's
// (SEQL pose), not one frame a tick from the commit, so the events.js frame clock leaves these actors alone
// (animStop) and the blend goes through its xb.
function r1cLiveStep(v, an) {
  const L = an.live; if (!L) return;
  L.step();
  if (L.ss[0] && L.ss[0].cap && v.o && v.o.visible) L.ss[0].cap = 0;   // 8006D874 draws it: part 0 +0x1B = 0
  r1cLiveDraw(v, an);
}
function r1cLiveCommit(v, an) {
  const sq = v.meta && v.meta.seq && typeof SEQL !== 'undefined';
  let from = null;
  if (sq && v.clip && v.W) {
    from = new Float32Array(v.clip.n * 12);
    for (let k = 0; k < v.clip.n; k++) from.set(actorCoordMat(v, k), k * 12);
  }
  an.live = sq ? SEQL.make(v.meta, an.CurrentClip, an.Mode, an.Off, an.spawn) : null;   // the spawn: the spawner's state (seqlive.js)
  an.liveFrom = from; an.liveRaw = from && eulCapture(v, v.clip.n);   // the raw records too: events.js eulXb (fork)
  v.animStop = !!sq;
}
function r1cLiveDraw(v, an) {
  const L = an.live;
  if (!L || !v.clip || !v.W) return;
  const p = L.pose();
  v.blend = null; v.animStop = true; v.liveTick = GCLK.ticks;   // drawn here: events.js evAnimLate leaves it
  if (p.blend !== undefined) {
    v.f = 0; v.fr = 0;
    const from = an.liveFrom;
    v.xb = from && from.length === v.clip.n * 12 && p.blend < 1 ? {from, raw: an.liveRaw, i: p.blend, n: 1} : null;
  } else {
    const f = Math.max(0, Math.min(v.clip.frames - 1, p.f));
    v.f = Math.floor(f); v.fr = f - v.f; v.xb = null;
  }
  actorPose(v);
}
// The two-frame clip commit (8007FFA4 anim_tick + 800807B4 the actor update). A request (80080C2C) sets +0x85C = 1;
// the next frame anim_tick takes it to 2 and the update runs no AI tick and no mover (both need +0x85C == 0 after
// anim_tick); the frame after commits the clip (ci = srcii, +0x85C = 0) and the AI ticks. A mode <= 1 request
// (+0x8B0 <= 1) commits on that same frame but sits it out (+0x85C = 3: no AI, no mover); the frame after, anim_tick
// takes 3 -> 0 and moves the actor by -(+0x8A0..+0x8A8), then the AI ticks (r1cHold). Measured, tools/vm/skipf.js:
// every request of 0x14 (2/10, 16 in 600 frames) and of 0x17 (2/16) is exactly one frame with no tick and no
// movement; the spawn's clip (+0x85E, 80076E78) has none. The tick counts the harnesses compare are unchanged; in
// frames the viewer ran one frame early per clip change. Every host calls this before its commit and skips the image
// tick and the mover while it returns true, then calls r1cHold after its commit.
function r1cCommitWait(an) {
  an.ticks = (an.ticks | 0) + 1;                     // host frames seen: 1 = this is the actor's first (not drawn yet)
  if (!an.ChangePending) return false;
  if (an.wait === undefined) an.wait = 1;
  if (an.wait > 0) { an.wait--; if (an.live) an.live.request(); return true; }   // 8007FFA4 +0x85C 1 -> 2
  if (an.live && an.live.ss[0] && an.live.ss[0].cap) return true;  // +0x85C == 2 until part 0 +0x1B == 0 (seqlive.js)
  an.hold3 = an.pendingMode <= 1 && !an.inline && !an.spawn;   // this frame commits; 8007FFA4: +0x85C 2 -> 3 when +0x8B0 <= 1
  an.inline = false;                                 // an inline switch (0x21 800FA5FC) never goes through +0x85C
  return false;
}
// 8007FE5C, every frame the actor is not changing clip (+0x85C == 0 after anim_tick), before the AI: when key[ti+1]
// of body part 800A2B78[behaviour] is a control word and that part's rframe < 0x15 (the trace's marks 0x11),
// +0x320 |= 8 and +0x8A0..8 = position - workm.t of HMD coord 0 (*(+0x16C) +0x38, as last drawn). +0x320 bit 8 stays
// with the hosts (their End()); this keeps the offset, which nothing but 8007FFA4's state 3 reads (and 0x1E's
// 800FB268, which zeroes it). Part table read from RAM (s1_0): 1 for 0 1 2 4 5 6 8 9 A 10 11 12 1C 22 23, else 0.
// VM check (tools/vm/rootshift.js s1_0, Licker clip 20): offset 53,0,222 = position - (position + yaw x coord 0's
// local translation -85,0,-211).
const R1C_ENDPART = new Set([0, 1, 2, 4, 5, 6, 8, 9, 0xA, 0x10, 0x11, 0x12, 0x1C, 0x22, 0x23]);
// "As last drawn" (VM tools/vm/crowwake.js + crowfirst.js, 9/2 crows woken by a walk on a fresh arrival with flag 6):
// an actor's first anim tick comes before its first draw, so that capture reads coord 0's world t as (0, 0, 0) and
// the offset is the position itself; the draw scales the coordinate by +0x170, so at scale 0 the t is the position
// (offset 0). The crows' mode 0 wake (800F8C7C, clip 4) commits on that first offset: three of the four jump to the
// world origin (the fourth is then placed by 800FBA9C). The viewer's draw is the three.js object (rec0d scales
// it in x only), so scale 0 is taken whole and any other scale as drawn. OPEN: whether a dormant actor is drawn.
function r1cRootCapture(v, an, dA, A) {
  const k = an.Key(v.e && R1C_ENDPART.has(v.e.behaviour) ? 1 : 0);
  if (k ? (k[2] & 0x11) !== 0x11 : an.clipFrames + 1 < an.length) return;
  const p = v.o.position;
  // A dormant actor (f14 & 0x8000, +0x29 = 0) is skipped by 800807B4 and by the draw 8006D874; its coordinate 0 still
  // gets a world matrix (position + the root key) when a drawn part chains to it: only record 0x13/0x14 (2/13 walkers,
  // from the first draw after the load; fork VM tools/vm/dormw.js). 2/7's zombies, 17/2's objects and the 2/11 / 11/7
  // Tyrants keep 0, and so does any actor woken before a draw (its load frame): v.wt (events.js evAnimLate). From the
  // fork (re-demo, 2026-10-05); before, every dormant spawn read its drawn matrix.
  const rw = (an.ticks | 0) <= 1 && !(an.drawn && v.wt) ? [0, 0, 0] : A && A.Scale === 0 ? [p.x, p.y, p.z] : actorCoordWorld(v, 0);
  an.rootOff = [p.x + dA[0] - rw[0], p.y + dA[1] - rw[1], p.z + dA[2] - rw[2]];
}
// After the host's commit: true on a mode <= 1 commit frame (the host skips the AI and the mover, +0x85C = 3). The next
// frame 8007FFA4 takes 3 -> 0 and moves the actor by -(+0x8A0..8) (A.Position and the drawn object both), and the
// capture above runs (with the pre-shift draw, as the game's workm). An actor that never captured shifts by 0.
// In-view flag 0x40 (80082DA8, called from 80080400). 800807B4 runs per actor: the commit (8007FFA4), the end flag
// (8007FE5C), the AI and 8007FF80, the body clip (80081F10), the move (8007FCFC), then 80080400 - so the flag is set from
// the moved position after the AI, and the AI reads last frame's value. Every host computed it before the AI, so a
// crawler in view woke one tick early (VM 0/5 ceiling crawler, door arrival at (-7900, -1400) yaw 3072: f- 0x8200,
// f0 sub 1 with 0x8240 after it, f1 sub 17, f2 sub 20, first move f3; tools/vm/spawnkeys.js). The hosts run it in a
// pass after their loop, for every actor they tick, as the game runs it on wait and commit frames too.
// The player is main's evTarget() (the lure, or play mode's player; nobody -> the flag stays clear). From the fork
// (re-demo, 2026-10-05).
function r1cInView(A) { const p = evTarget(); return p && zInView({o: {position: {x: A.Position.X, z: A.Position.Z}}}, p) ? (A.Flags | 0x40) : (A.Flags & ~0x40); }
function r1cHold(v, A) {
  const an = A.Anim;
  // The spawn clip (r1cActor): the parts sit at rframe 0 on the clip's first key pair, which is the mode 0 trace's last
  // entry before ti moves on: index 0 at speed 0x10 (9/2 crows: 18 / 17 next), index 1 at half speed (1/0 Licker, VM
  // spawnkeys.js: part 1 0/435/0 then 435/436; the trace runs 434/435, 434/435, 435/436). The live player (0x1C /
  // 0x1E / 0x21) starts in the spawner's state (SEQL spawnState) and does not step here: this tick is the VM's arrival
  // frame (viewer tick k + 1 = VM frame k), the first step is the next tick's = f0's. It used to start as a commit
  // (ci srcii, ti = start) and step once, which only lined up at one key a frame (0x1E); 0x1C's 5-frame key ran 4
  // ticks late (1/3: viewer 70/71/64 at t5, game f0).
  if (an.spawn) {
    an.spawn = false;
    const c = v.meta && v.meta.clips && v.meta.clips.find(k => k.clip === an.CurrentClip);
    const t = c && c.keys_m && c.keys_m[an.TK], r = t && (t.rec[1] || t.rec[0]);
    let n = 1;
    if (r) while ((n + 1) * 4 <= r.length && r[n * 4 + 1] === r[1]) n++;
    an.clipFrames = n;
    // The draw follows the trace: a mode 0 commit draws baked frame k at clipFrames k (recClip v.f = 0, n = 0), so
    // this tick draws frame n, not 0. Frame 0 lagged the game by n draws: VM 2/10 0x14 part 1 46/47/16 at f0 = local
    // t (-9, -1272) = baked frame 2 (n = 2), the viewer drew 0 / -4 / -9 on its first ticks (and 2/13 after the wake).
    if (an.live) r1cLiveDraw(v, an);
    else if (v.clip && v.clip.clip === an.CurrentClip && v.W) v.f = Math.min(n, v.clip.frames - 1);
  }
  if (an.hold3) { an.hold3 = false; an.state3 = true; return true; }
  const dA = [0, 0, 0];
  if (an.state3) {
    an.state3 = false;
    const o = an.rootOff;
    if (o) { dA[0] = -o[0]; dA[1] = -o[1]; dA[2] = -o[2]; A.Position.X += dA[0]; A.Position.Z += dA[2]; if (A.Position.Y !== undefined) A.Position.Y += dA[1]; }
  }
  if (!an.ChangePending) r1cRootCapture(v, an, dA, A);
  if (dA[0] || dA[1] || dA[2]) { v.o.position.x += dA[0]; v.o.position.y += dA[1]; v.o.position.z += dA[2]; }
  return false;
}
// A request whose (mode, offset) has no trace falls back to the 0x80 one: say so once (trace_clips.py REQS / reqlog.js).
const r1cNoTraceSeen = new Set();
function r1cNoTrace(v, c, an) {
  if (an.TK === '128' || !c.keys || an.live) return null;           // the live player (seqlive.js) needs no trace
  const k = v.meta.id + ' clip ' + c.clip + ' ' + an.TK;
  if (!r1cNoTraceSeen.has(k)) { r1cNoTraceSeen.add(k); console.warn('no key trace for', k, '- using mode 0x80'); }
  return null;
}
// 8007FFA4's commit as drawn: the clip restarts from its first key even when it is the one already playing (ti =
// start), and at mode > 1 the pose blends from the old one for mode / 16 ticks (rframe = tframe = +0x8B0) with the
// first key held, as zClip does for the zombie. aiPlay cut straight to frame 0 (and kept a clip already playing), so
// every record actor was drawn mode / 16 frames ahead of its own key trace (24 at 0x180), the trace the AI's steps,
// markers and end keys read. noBlend: a host that draws its own exact pose (rec0d's state graph).
// From the fork (re-demo rec1c.js, 2026-10-04; fork VM tools/vm/r16hold.js).
function recClip(v, an, noBlend) {
  const c = v.meta.clips.find(k => k.frames && k.clip === an.CurrentClip);
  if (!c) return false;
  // n = the ticks before the first key: rframe = tframe = mode counts down by 16 after each draw, so ceil(mode / 16)
  // (mode 1..16 -> 1: the commit tick draws the old pose, the next the first key); mode 0 advances on the commit tick
  // itself (tframe 0), so n = 0 draws frame 0 at once.
  const n = noBlend ? 0 : an.Mode >= 1 ? Math.max(1, Math.ceil(an.Mode / 16)) : 0;
  let from = null;
  if (n && v.clip && v.W && v.clip.n === c.n) { from = new Float32Array(c.n * 12); for (let k = 0; k < c.n; k++) from.set(actorCoordMat(v, k), k * 12); }
  const raw = from && eulCapture(v, c.n);             // the pose's raw key records (events.js eulXb: the game's Euler blend)
  v.clip = c; v.W = new Float32Array(v.bin, c.off, c.frames * c.n * 12); v.f = 0; v.blend = null; v.fa = v.fr = 0; v.held = false;
  // i = -1: events.js evAnimLate advances it after the host, the same tick: the commit tick (clipFrames 0) draws the old
  // pose (weight 0), clipFrames k the blend k / n, and key 0 (baked frame 0) is drawn at clipFrames n. That is 8007EC74:
  // the commit sets rframe = tframe = mode and the pose is interpolated before rframe is stepped (tyrant.py Anim.tick),
  // so the first draw is the capture pose and the first key lands n ticks on.
  // from null (no old pose of the same rig): frame 0 is held for the n ticks instead (events.js actorCoordMat)
  v.xb = {from, raw, i: -1, n};
  return true;
}
function r1cActor(v, slot) {
  v.recPort = true;                                   // a record port owns this actor's clips: no placeholder idle loop (events.js evIsIdle)
  const anim = {CurrentClip: -1, clipFrames: 0, srcKey: 1, length: 1, pending: -1, ChangePending: false,
    // With a key trace (trace_clips.py) Frame/TotalFrames are the real ti/ci of body part `Part`
    // (+0x16/+0x14 of record +0x1D4 + 4*Part; the images read part 1, +0x1D8) and Marker(n, part) is
    // FUN_800F8728's bit 31 of key[ti + n]; without a trace, the frame-count interpretation above.
    // Off = the start offset +0x862 the request left (8007FFA4: ti of parts 1..n = clip start + it, then +0x862 = 0);
    // the host copies actor.Flag862 here at the commit. TK = the keys_m / graph key (trace_clips.py tkey).
    Part: 1, Mode: 0x80, Off: 0,
    get TK() { return this.Off ? this.Mode + '+' + this.Off : String(this.Mode); },
    Key(part = this.Part) {
      const c = v.meta && v.meta.clips && v.meta.clips.find(k => k.clip === this.CurrentClip);
      const t = c && ((c.keys_m && c.keys_m[this.TK]) || r1cNoTrace(v, c, this) || c.keys); if (!t) return null;   // keys_m: per +0x8B0 blend mode (+ offset)
      const r = t.rec[part]; if (!r) return null; const n = r.length >> 2;
      if (this.clipFrames === 0) return [0xFFFF, t.start[part], 0];   // commit tick: ci = srcii (above every key)
      if (this.live && this.live.ss[part]) return this.live.key(part); // seqlive.js (= the trace at speed 0x10)
      let i = this.clipFrames - 1;
      if (i >= n) i = t.loop >= 0 ? t.loop + (i - t.loop) % (n - t.loop) : n - 1;
      return [r[i * 4], r[i * 4 + 1], r[i * 4 + 2]];
    },
    get Frame() { const k = this.Key(); return k ? k[1] : this.clipFrames; },
    get TotalFrames() { const k = this.Key(); return k ? k[0] : this.clipFrames === 0 ? this.srcKey : this.clipFrames - 1; },
    Marker(ahead, part = 1) { const k = ahead >= 1 && ahead <= 4 ? this.Key(part) : null; return k ? !!(k[2] & (1 << (ahead - 1))) : this.clipFrames + ahead >= this.length; },
    // Bit 31 of key[ti + n] for any n >= 1 (forward playback; 0x1F 800F8088): the trace's ctl lists the key table's
    // control words (bit 31: a clip's loop jump and the next clip's reverse-loop word). null on the commit tick or
    // without a trace. Frames per key come from the clip's keys, so a trace of another blend mode holds once the
    // blend-in is over.
    // `ahead` reads the trace that many ticks on (the sound cue, sound.js; from the fork).
    KeyMark(n, part = 1, ahead = 0) {
      const k = this.Key(part); if (!k || k[0] === 0xFFFF) return null;
      const c = v.meta && v.meta.clips && v.meta.clips.find(q => q.clip === this.CurrentClip);
      const t = c && ((c.keys_m && c.keys_m[this.TK]) || r1cNoTrace(v, c, this) || c.keys);
      if (!t || !t.ctl) return null;
      const s = t._ctl || (t._ctl = new Set(t.ctl));
      let ti = k[1];
      if (ahead > 0 && !(this.live && this.live.ss[part]) && t.rec[part]) {
        const r = t.rec[part], nn = r.length >> 2; let i = this.clipFrames - 1 + ahead;
        if (i >= nn) i = t.loop >= 0 ? t.loop + (i - t.loop) % (nn - t.loop) : nn - 1;
        ti = r[i * 4 + 1];
      }
      return s.has(ti + n);
    },
    Request(clip, mode = 0x80) { this.pending = clip; this.pendingMode = mode; this.ChangePending = true; this.wait = undefined; this.spawn = false; }};
  // From the fork (re-demo, 2026-10-05). The spawn clip has no commit: 80076E78 writes +0x85E / +0x860 and leaves +0x85C 0, and the parts start at rframe 0
  // with ti one key into the clip (VM crowwake.js DBG, 9/2 crow 0 after the arrival: f0 part 0 ci 0 ti 18 rframe 0,
  // f1 18 / 17, f2 17 / 18; the mode 0 trace of clip 4 runs 17 / 18, 18 / 17 from its commit). So the first host tick
  // sees what a mode 0 commit shows one draw later: Mode 0 (its trace), clipFrames 1 (r1cHold), no state 3. As a mode
  // 0x80 commit tick it read ci = srcii and rframe 0x80 for 8 ticks (no marks: the first root capture and every key
  // test of those ticks came out wrong) and held the first key 8 ticks the game does not. A host that re-requests
  // its own start clip after this (rec12 r12Clip) clears the flag.
  anim.Request((v.e.f14 | 0) & 0x7fff, 0); anim.wait = 0; anim.spawn = true; anim.drawn = !!(v.e && (v.e.f14 & 0x8000));   // no r1cCommitWait: spawner 80076E78: +0x85E = spawn +0x14 & 0x7FFF (console: 0x0C f14 4 -> clip 4, 0x10 f14 1 -> clip 1 on frame 0)
  // Y is the game's +0x19C, absolute like +0x198 / +0x1A0 (was 0 = relative to the spawn): 16/7's 0xE8 spawns at -2600 and
  // its exit leap lands at 0 (800F996C: shadow +0xB0 >= 0), not back on the ledge; FirstTick's drop-in test reads it too
  // (from the fork, 2026-10-05). The hosts that set their own Y (rec0c/0d/0f/10/16/1a) are unchanged.
  return v.recA = {v, Anim: anim, Position: {X: v.o.position.x, Y: v.o.position.y, Z: v.o.position.z}, Facing: (v.e.yaw + 0x800) & 0xfff,   // game yaw g walks (-sin g, -cos g): viewer yaw = g + 0x800 (8002B1FC read)
   
    Slot: slot, Mode: 0, SubState: 0, PendingSubState: -1, HandoffMark: 0,
    Health: v.php !== undefined ? v.php : 100, Flags: 0, DistanceToPlayer: 0, Velocity: {X: 0, Y: 0, Z: 0},
    PendingMove: {X: 0, Y: 0, Z: 0}, ShadowY: 0, ShadowShown: true, Visible: true, RequestedClip: -1, Flag862: 0,
    DamageQueue: [], SpawnId: v.e.id | 0, atk: 25};   // 800832D0(actor, 7): slot 7 of +0x840 = 0x800FD8DC
}
// Hits from the player go into the image queue (+0x330), and its FUN_800FC4C8 resolves them.
function r1cHit(v, dmg) {
  const A = v.r1c; if (!A || evDormant(v)) return false;
  A.DamageQueue.push([dmg, 1]); A.Flags |= 0x10;
  return false;   // the image resolves it on its next tick (a dodge shows up as v.dodged)
}
function r1cTick() {
  if (gameDrives() || typeof evActors === 'undefined' || !evGroup || !evPlayer) return;
  if (r1cGroup !== evGroup) { r1cGroup = evGroup; r1cImage = R1C.makeImage(); r1cFlags = {}; }
  if (r1cHurt > 0) r1cHurt--;
  const w = r1cWorld();
  let slot = 0;
  for (const v of evActors) {
    if (!v.e || v.e.behaviour !== 0x1C || evDormant(v)) continue;
    const A = v.r1c || (v.r1c = r1cActor(v, slot));
    slot++;
    if (v.rm) { w.Stage = v.rm.stage | 0; w.Room = v.rm.room | 0; }
    // A script scene (evSeq) freezes the records, except plan 13 (16/7 0xE8, Show16_7 -> ScriptedExitPounce): the game
    // keeps ticking it, and the scene's own track only places it at frame 0. It waits for STG16 hook 1's vry -700, shows,
    // leaps (clip 6) and on its clip-2 request hides and zeroes the count 0x800AF840 that ends the hook's view (fork).
    if (evSeq && r1cImage.SlotOf(A).Plan !== 13) continue;
    if (A.dead) { r1cLiveStep(v, A.Anim); continue; }   // 8007EC74 still ticks the parts (VM sd1c.js s4_1: the freeze lands one key later)
    if (A.Active === false) { v.o.visible = false; continue; }     // 800807B4 skips +0x29 == 0
    // the sequencer commit (FUN_8007FFA4), then the image; the clock is the SDK's interpretation
    const an = A.Anim;
    an.clipFrames++; r1cLiveStep(v, an);
    // 800807B4 runs 8007FDEC (+0x868) every frame, whatever +0x85C is; only the AI waits (fork VM s12_12r f72)
    if (r1cCommitWait(an)) { A.Position.X = v.o.position.x; A.Position.Z = v.o.position.z; A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an); continue; }
    if (an.ChangePending) {
      an.CurrentClip = an.pending; an.Mode = an.pendingMode; an.Off = A.Flag862 | 0; A.Flag862 = 0; an.ChangePending = false;   // +0x8B0 / +0x862 (8007FFA4)
      an.srcKey = Math.max(an.clipFrames, 1); an.clipFrames = 0;
      r1cLiveCommit(v, an);
      if (an.live) { aiPlay(v, an.CurrentClip); r1cLiveDraw(v, an); }   // the live player draws (seqlive.js)
      else recClip(v, an);                                            // restart + mode / 16 blend-in (rec1c.js)
      const c = v.meta.clips.find(k => k.frames && k.clip === an.CurrentClip);
      an.length = c ? c.frames : 1;
      if (v.clip && v.clip.clip === an.CurrentClip) v.f = 0;
    }
    if (r1cHold(v, A)) { A.Position.X = v.o.position.x; A.Position.Z = v.o.position.z; A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an); continue; }   // +0x85C = 3: 8007FDEC still runs
    A.Position.X = v.o.position.x; A.Position.Z = v.o.position.z;
    A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an);   // 8007FDEC (events.js)
    if (v.php !== undefined && !A.hpBound) { A.Health = v.php; A.hpBound = true; }
    r1cImage.Tick(A, w);
    // FUN_8007FCFC: apply +0x87C through the engine slide, then zero it; PendingMove is added raw
    A.Flags = bodyClip(v, A.Velocity, A.Flags, A.Position.X, A.Position.Z);   // 80081F10 (bodyclip.js)
    const st = navSlide(A.Position.X, A.Position.Z, A.Velocity.X, A.Velocity.Z);
    A.Position.X = st.x + A.PendingMove.X; A.Position.Z = st.z + A.PendingMove.Z;
    A.Velocity = {X: 0, Y: 0, Z: 0}; A.PendingMove = {X: 0, Y: 0, Z: 0};
    v.o.position.x = A.Position.X; v.o.position.z = A.Position.Z;
    v.o.position.y = A.Position.Y;
    v.o.rotation.y = ((A.Facing + 2048) & 0xfff) * Math.PI / 2048;   // the model nose runs down local -Z
    v.o.visible = A.Visible;
    if (A.dodged) { A.dodged = false; v.dodged = true; }
    if (v.php !== undefined) v.php = A.Health;
    if (A.Flags & 0x10000) { A.dead = true; v.dead = true; }
  }
  for (const v of evActors) { const A = v.r1c; if (!A || evDormant(v)) continue; A.Flags = r1cInView(A); }   // 80080400 after the move (rec1c.js r1cInView)
}
gameEvery(r1cTick);
