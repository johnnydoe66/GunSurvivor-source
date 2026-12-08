// 'Cleaner vapour with the deflate (not the game)' (index.html cvVapour; BUGS 13)
function r1eVapour() { const c = typeof $ === 'function' && $('cvVapour'); return !!(c && c.checked); }
// ENEMPROG record 0x1E - the respawning pack enemy with a ranged attack (21 spawns: stages 5, 10, 14, 17).
//
// A line-by-line translation of re-sdk/ResurvivorCore/PsxRecord1E.cs (itself transcribed from
// decomp/enemprog/enem1e.c, specified in re-decomp/notes/enemies/1E.md). Function names follow the
// C#, and each one names the routine it came from there.
//
// STATE-LED: the image writes +0x318 itself and requests clips separately (FUN_800F86D0).
// ONE instance per room: the respawn budgets DAT_800FE674/676 are shared by the pack.
//
// Stats from the image (+0x840 = 0x800FE1A4): -15, -30, 10, 20, 10, 20, 10, 15, 20, 0x2000, 600.
// Slot 2 = health 10, slot 6 = grab damage 10, slot 8 = ranged damage 20.
//
// Host unknowns, each named in 1E.md, answered with a stated default here:
//   +0x2B bit 0x40 -> clear, so the chase always writes speed 160 and never reaches the path whose
//                     speed register is the actor's own address ("The unassigned speed register").
//   +0x1B8/+0x1C0 (the wall-push probe origin) -> the actor position.
//   +0x39A (hit source kind) -> 0, i.e. no hit counts as heavy.
//   PlayerPosition2 (0x800A8A40) -> the player position. Global 0x800A8A24 -> 0.
//   The stage 5 height table and the swoop sprite are not modelled (stage 5 has no exported rooms yet).

const R1E = (() => {
  const MaxSlots = 5;
  const s16 = v => (v << 16) >> 16, u16 = v => v & 0xFFFF;
  const idiv = (a, b) => Math.trunc(a / b), mod = (a, b) => a - idiv(a, b) * b;
  const Wrap = y => y & 0xFFF, Yaw16 = s16;
  const V = (X, Y, Z) => ({X, Y, Z});
  const add = (a, b) => V(a.X + b.X, a.Y + b.Y, a.Z + b.Z);
  const mul = (a, k) => V(a.X * k, a.Y * k, a.Z * k);
  const Polar = (yaw, len) => evPolar(yaw, len);   // 8006FE90 with rot (0, yaw - 0x800, 0): events.js evRotv (was float sin * len; fork)
  const Side = (f, t, p) => -Math.sign((t.X - f.X) * (p.Z - f.Z) - (t.Z - f.Z) * (p.X - f.X));
  const Rsin = a => Math.round(Math.sin(a * Math.PI * 2 / 4096) * 4096);
  const newBlock = () => ({Loops: 0, T2: 0, SinceHit: 0, RespawnDelay: 0, FallStep: 0, A: 0, Sprite: -1,
    SavedHealth: 0, LastX: 0, LastZ: 0, HomeX: 0, HomeZ: 0, FallVel: 0, GrabStep: 0});
  const newFields = () => ({Variant: 0, HeightSlot: -1, Bits: 0, F35C: 0, F360: 0, F364: 0, Lean: 0,
    Voice: -1, VoiceFrames: 0, VoiceParams: 0, F8B4: 0, SpritePos: V(0, 0, 0), SpriteShown: false});
  const Budgets = [[0x0E, 0x00, 0, 0], [0x0E, 0x02, 0, 0], [0x0E, 0x03, 0, 0], [0x0A, 0x01, 2, 0],
    [0x0A, 0x03, 0, 0], [0x05, 0x00, 10, 12], [0x11, 0x00, 4, 0], [0x02, 0x10, 6, 0]];
  const LaneZ = [-6490, -2690, 1110, 4910, 8710];
  const Slope = [[8906, 0], [19760, -900], [21112, -1008], [24478, -1291], [28067, -1585],
    [29580, -1713], [39846, -2757], [43182, -2999], [47304, -1404], [58022, 0]];
  const NoticeRange = [4000, 8000, 12000, 0];
  const RollLight = [0, 15, 20, 65], RollMid = [25, 55, 20], RollHeavy = [100];
  const Rows = [[0xD, 10, 9], [0xC, 10, 9], [0xB, 12, 11]];

  function makeImage() {
    const _slots = []; for (let i = 0; i < MaxSlots; i++) _slots.push(newBlock());
    const _spawned = new Set();
    let Budget = 0, BudgetV1 = 0, _s = newBlock(), _f = newFields(), _a = null, _w = null, _modeZeroFrame = false;
    const SlotOf = a => _slots[Math.max(0, Math.min(MaxSlots - 1, a.Slot))];
    const FieldsOf = a => a.ImageState || (a.ImageState = newFields());
    function Bind(a, w) { _a = a; _w = w; _s = SlotOf(a); _f = FieldsOf(a); }

    function Spawn(a, w) {                                               // FUN_800FDA6C
      _spawned.add(a); Bind(a, w); ClearVariant(); _f.Voice = -1;
      if (w.Stage === 5) _f.HeightSlot = -1;
      if (w.Stage === 0x0E && w.Room === 2) _s.A = 0;
      else if (w.Stage === 0x0E && w.Room === 0) { _s.A = 0; _f.Bits |= 0x800; }
      else _s.A = 3;
      Budget = 0; BudgetV1 = 0;
      for (const r of Budgets) if (r[0] === w.Stage && r[1] === w.Room) { Budget = r[2]; BudgetV1 = r[3]; break; }
    }
    const ModeRunsSubStates = mode => !_modeZeroFrame && (mode === 2 || mode === 3 || (mode === 1 && !_w.EventFlag(0xAC)));
    function PreDispatch(a, w) {
      if (!_spawned.has(a)) Spawn(a, w);
      Bind(a, w);
      if (_s.SinceHit < 60) _s.SinceHit++;
      _modeZeroFrame = a.Mode === 0;
      if (_modeZeroFrame) a.Mode = 1;
    }
    function PostDispatch(a, w) {
      if ((a.Flags & 0x10) !== 0) {
        a.Flags &= ~0x10; Hit(); w.RegisterAsPlayerTarget(a);
        if (_s.SinceHit < 60) _f.Bits |= 4;
        _s.SinceHit = 0;
      }
      if (w.Stage === 5 && (a.DistanceToPlayer >>> 0) > 0x2134 && a.SubState !== 0x11 && s16(a.Health) > 0) {
        a.Health = -1;
        if (_f.Variant === 1) BudgetV1++; else Budget++;
        Despawn();
      }
      if (!(_f.Variant === 1 || a.SubState === 0x11) && w.Stage === 5) _f.Bits |= 0x200;
      if (_f.Lean !== 0) _f.Lean += _f.Lean < 1 ? 0x20 : -0x20;
      VoiceTick();
      if (_f.Variant === 0 && a.SubState !== 0x18 && Parity()) WallPush();
    }

    const Rand = () => Math.imul(_w.Rand(), _w.FrameCounter | 0);   // 80011558 (every port1e.js E.rand)
    const Dist = () => _a.DistanceToPlayer >>> 0;
    const Parity = () => ((_a.Slot ^ _w.FrameCounter) & 1) !== 0;
    const Marker = n => _w.AnimMarker(_a, 1, n);
    // 800F86D0: +0 = 1 (byte 0 of the actor, Active = the model's animation clock), +0x860 = clip, +0x85C = 1, +0x8B0 = mode
    function SetClip(clip, mode = 0x10) { _a.Active = 1; _a.Anim.Request(clip, mode); _a.Flags &= 0xFFFF7FF3; }
    const Move = speed => { _a.Velocity = Polar(_a.Facing, speed); };
    const ShowParts = on => { _a.Visible = on; };
    const WallAhead = d => _w.WallHit(_a.Position, add(_a.Position, mul(Polar(_a.Facing, -100), 10 * d)));
    function SideWalls(d) {
      const yaw = _a.Facing;
      _a.Facing = Wrap(yaw + 0x400); const l = WallAhead(d);
      _a.Facing = Wrap(_a.Facing + 0x800); const r = WallAhead(d);
      _a.Facing = yaw;
      return (l !== -1 ? 1 : 0) | (r !== -1 ? 2 : 0);
    }
    function Cone(m) {
      const o = m === 0 ? 0x71 : m === 1 ? 0x3F9 : m === 2 ? 0x22 : 0x153;
      const pos = _a.Position, pp = _w.PlayerPosition;
      const r1 = add(pos, Polar(Yaw16(_a.Facing + o), 100)), r2 = add(pos, Polar(Yaw16(_a.Facing - o), 100));
      return Side(pos, r1, pp) > 0 && Side(pos, r2, pp) < 0;
    }
    function InPlayerView(m) {
      const o = m === 0 ? 0x155 : 0x38E, p2 = _w.PlayerPosition2;
      const r1 = add(p2, Polar(Yaw16(_w.PlayerFacing + o), 100)), r2 = add(p2, Polar(Yaw16(_w.PlayerFacing - o), 100));
      return Side(p2, r1, _a.Position) > 0 && Side(p2, r2, _a.Position) < 0;
    }
    function NotFacing() {
      const d = Math.abs(s16(_w.PlayerFacing) - s16(_a.Facing));
      return ((d - 0x47D) & 0xFFFF) > 0x706;
    }
    function Steer(lead, turn, yawOff, noCheck) {                        // FUN_800F92C8
      let target = _w.PlayerPosition;
      if (lead !== 0) target = add(target, mul(Polar(Wrap(_w.PlayerFacing + yawOff), -100), 10 * lead));
      if (!noCheck && Cone(2) && !NotFacing()) return 0;
      const pos = _a.Position, yaw0 = s16(_a.Facing), step = s16(turn);
      let iter = Parity() ? 1 : 0, t, applied;
      const side = Side(pos, add(pos, Polar(_a.Facing, -100)), target);
      const half = v => (s16(v) - (s16(v) >> 31)) >> 1;
      done: {
        if (side < 0) {
          t = -turn;
          while (true) {
            applied = s16(t);
            _a.Facing = Wrap(_a.Facing - step);
            if (Side(pos, add(pos, Polar(_a.Facing, -100)), target) < 0) break done;
            iter--; t = half(t);
            if (iter < 0) break;
          }
          applied = s16(t);
        } else {
          t = turn;
          while (true) {
            applied = s16(t);
            _a.Facing = Wrap(_a.Facing + step);
            if (Side(pos, add(pos, Polar(_a.Facing, -100)), target) >= 0) break done;
            iter--; t = half(t); applied = s16(t);
            if (iter < 0) break;
          }
        }
      }
      _a.Facing = Wrap(yaw0 + applied);
      return applied;
    }
    // 800F95FC / 800F9650 hand 8007C740 the bare 8006FE90 offset as the line's second POINT, with no position added (MIPS
    // 801015FC / 80101650 as loaded): the line runs from the player (or the actor) to a point 100 from the world origin.
    // Raw 32-bit products (mult lo), as the callers compare them (< 0, < 1). Was pos + offset (VM tools/vm/diff1e.js s10_1:
    // the 0x60 / 0x40 turns and the 600 side flipped).
    const LineSide = (a, o, p) => (Math.imul((o.Z | 0) - (a.Z | 0), (p.X | 0) - (a.X | 0)) - Math.imul((o.X | 0) - (a.X | 0), (p.Z | 0) - (a.Z | 0))) | 0;
    const PlayerLineSide = () => LineSide(_w.PlayerPosition, Polar(_w.PlayerFacing, -100), _a.Position);
    const ActorLineSide = () => LineSide(_a.Position, Polar(_a.Facing, -100), _w.PlayerPosition);
    function WallSlide(turn, d, wall) {                                  // FUN_800F969C
      const yaw = s16(_a.Facing);
      _a.Facing = Wrap(yaw + 0x400); const l = WallAhead(d);
      _a.Facing = Wrap(yaw - 0x400); const r = WallAhead(d);
      _a.Facing = yaw;
      let n;
      if (l === -1 && r !== -1) n = yaw + turn;
      else if (l !== -1 && r === -1) n = yaw - turn;
      else {
        if (_w.WallDistance(wall, _a.Position) > 1000) return;
        if (Dist() < 3000) n = ActorLineSide() < 1 ? yaw + turn : yaw - turn;
        else n = mod(Rand(), 100) > 0x31 ? yaw + turn : yaw - turn;
      }
      _a.Facing = Wrap(n);
    }
    const WallBetween = () => _w.WallHit(_a.Position, _w.PlayerPosition) !== -1;
    function BoxTest(p2, p3, p4, p5, p6) {                               // FUN_800F9850
      const P = _w.PlayerPosition2, px = P.X | 0, py = P.Y | 0, pz = P.Z | 0;
      const Div = (a, b) => b === 0 ? 0 : idiv(a, b);
      let n, dx;
      zpart: {
        if (px < p2) { n = p2 - px; dx = (_a.Position.X | 0) - px; }
        else { n = px - p3; if (px <= p3) break zpart; dx = px - (_a.Position.X | 0); }
        if (p6 + py < Div(((py - (_a.Position.Y | 0)) + 0x708) * n, dx)) return false;
      }
      let m = p4 - pz, dz;
      if (pz < p4) dz = (_a.Position.Z | 0) - pz;
      else { m = pz - p5; if (pz <= p5) return true; dz = pz - (_a.Position.Z | 0); }
      return Div(((_w.Global800A8A24 - (_a.Position.Y | 0)) + 0x708) * m, dz) < p6 + py;
    }
    function ZoneGate() {
      let set;
      if (_f.Variant === 2) set = (((_a.Position.X | 0) - (_w.PlayerPosition2.X | 0) + 1999) >>> 0) < 3999;
      else if (_f.Variant === 3) set = BoxTest(0, 0x17D4, 0x8FC, 0x1004, 0x992);
      else return;
      if (set) _a.Flags |= 2; else _a.Flags &= ~2;
    }
    function Damage(type) { if (_w.PlayerState === 1 && !_w.GlobalBlockA3040) _w.ResolveDamage(_a, type); }
    function ClearVariant() { _f.Variant = 0; _s.SinceHit = 0x3D; _f.Bits = 0; _f.Lean = 0; }

    // ---- state entry setters
    function Enter1() { _a.SubState = 1; SetClip(1); }
    function Enter2(mode = 0x10) {
      _a.SubState = 2; SetClip(2, mode); _f.Bits &= ~1;
      _f.F35C = idiv(mod(Rand(), 0x78) * 0x1000, 0x168) - 0x2AA;
    }
    function Enter4() {
      _a.SubState = 4; _f.F35C = PlayerLineSide() < 0 ? -600 : 600;
      SetClip(2); _f.F360 = 0; _f.Bits &= ~4;
    }
    // +0x360 = the game's yaw (s16 +0x1C6), not the viewer's Facing (game + 0x800); nothing reads it back
    function Enter5() { _a.SubState = 5; _f.F360 = Wrap(_a.Facing + 0x800); SetClip(0x13); }
    function Enter6() { _a.SubState = 6; SetClip(0x14); _f.F360 = Wrap(_a.Facing + 0x800); }
    function EnterSideStep() { if (mod(Rand(), 100) < 0x32) Enter5(); else Enter6(); }
    function Enter7() {
      _a.SubState = 7; SetClip(3); _f.F364 = 0; _f.Bits &= ~6;
      _w.PlaySound(_a, 4); _s.Loops = 6;
    }
    function Enter8() { SetClip(0x17); _a.SubState = 8; _s.GrabStep = 0; }
    function EnterE() { _a.SubState = 0xE; SetClip((_f.Bits & 8) === 0 ? 0xF : 0x10); }
    function Enter10() {
      _a.SubState = 0x10;
      let clip;
      if ((Rand() & 0x400) === 0) { clip = (_f.Bits & 8) === 0 ? 0x15 : 0x11; _f.Bits |= 0x10; }
      else { clip = (_f.Bits & 8) === 0 ? 0x16 : 0x12; _f.Bits &= ~0x10; }
      _f.F35C = clip; SetClip(clip); _f.F360 = mod(Rand(), 4);
    }
    function EnterDeath() {
      if (_f.Variant !== 1) _w.SetChildPlayback(_a, 0);
      _a.SubState = 0xF; _a.Flags |= 0x8006; _w.PlaySound(_a, 0xC);
      _f.F364 = 0; _a.DamageQueue.length = 0; VoiceStop();
    }
    function Despawn() {
      ShowParts(false); _a.SubState = 0x11; _a.Mode = 2;
      if (_f.Variant === 1 && _s.Sprite > 0) { _f.SpriteShown = false; _s.Sprite = -1; }
      _a.ShadowFlagD4 = 1;
    }
    function Enter12() {
      _a.SubState = 0x12; SetClip(2);
      _f.F35C = idiv(mod(Rand(), 0x1E) * 0x1000, 0x168) - 0xAA; _s.Loops = 5;
    }
    function Enter13() {
      SetClip(0); _a.ShadowFlagD4 = 1; _a.Active = 0; _a.SubState = 0x13;   // 800FA19C: request clip 0, then byte 0 = 0 (800FA1C4)
      const r = Rand(); _f.Variant = 1;
      _a.Position.Y = (_a.Position.Y - 1000) - mod(r, 200);
      _s.Sprite = -1; _f.SpriteShown = false;                // SpriteAlloc: not modelled
      _f.F360 = (Rand() >> 2) & 0xFFF; _f.F364 = 3000; _s.T2 = mod(Rand(), 0x4B);
    }
    function Enter14() { _a.SubState = 0x14; _s.T2 = 8; }
    function Enter16() { _a.SubState = 0x16; _f.F35C = 0; SetClip(_f.Variant === 2 ? 1 : 0); }
    function Enter17() {
      _a.SubState = 0x17; SetClip(10); ShowParts(true);
      _s.FallStep = 0; _f.F8B4 = 1; _a.Flags |= 2;
    }
    function EnterGuard3() { _a.SubState = 0x16; _f.Variant = 3; }
    function Reset() {                                                   // FUN_800FA3A0
      _a.ScaleY = 0x1000; _a.SubState = 0; _a.Mode = 0; ClearVariant();
      _a.Flags &= 0xFFFE7FF8; SetClip(0);
      // +0x31E = 4, then 800832D0(actor, 2): +0x31E < 4 indexes the tier, else a random tier - so always random here
      // (the dead hp, -989 in the VM, indexed before the table: a revived 0x1E had no hp; VM s10_1 revives at 10 / 20)
      { _a.Health = 4; const h = s16(_a.Health); _a.Health = R1E_STAT[2 + (h < 4 ? h : gameRand() & 3)]; }
      if (_w.Stage === 5) _a.ShadowFlagD4 = 1; else { ShowParts(true); _a.ShadowFlagD4 = 0; }
      _a.Mode = 0; _f.F8B4 = 0;
    }

    // ---- respawns
    function LaneRespawn() {                                             // FUN_800FA484
      let tries = 0, x = 0, z = 0;
      do {
        z = LaneZ[mod(Rand(), 5)];
        if ((Rand() & 0x800) === 0) { x = 3000; _a.Facing = 0xC00; } else { x = -3000; _a.Facing = 0x400; }   // game 0x400/0xC00 + 0x800
        if (Math.abs(z - (_w.PlayerPosition2.Z | 0)) > 7999) {
          let i = 0;
          for (; i < 7; i++) {
            if (i === _a.Slot || _a.BehaviourType !== 0x1E || !_a.Visible) continue;
            const o = _w.ActorAt(i);
            if (!o) continue;
            if (Math.abs((o.Position.Z | 0) - z) < 0xED8 && Math.abs((o.Position.X | 0) - x) < 0x9C4) break;
          }
          if (i === 7) break;
        }
        tries++;
      } while (tries < 4);
      if (tries === 4) return;
      _a.Position.X = x; _a.Position.Z = z; Reset(); _a.SubState = 0x18; SetClip(2);
    }
    function SlopeY(z) {
      if (z < Slope[0][0]) { _a.Position.Y = 0; return; }
      let i = 0;
      while (true) {
        if (i + 1 >= Slope.length) { _a.Position.Y = _w.PlayerPosition2.Y; return; }
        if (z < Slope[i + 1][0]) break;
        i++;
      }
      const [z0, y0] = Slope[i], [z1, y1] = Slope[i + 1];
      _a.Position.Y = idiv((y1 - y0) * (z - z0), z1 - z0) + y0;
    }
    function Variant1Spawn() {
      _f.F364++;
      if ((_f.F364 & 3) !== 0) return;
      const pz = _w.PlayerPosition2.Z | 0;
      if (((pz - 0x16B35) >>> 0) < 0x2935) {
        const r = mod(Rand(), 0x892);
        _a.Position.Y = -3300; _a.Position.X = r + 0x2401; _a.Position.Z = 0x180E2 - idiv(r * 0x5BF, 0x892);
        Reset(); _f.Bits |= 0x400;
      } else {
        _a.Facing = Wrap(_w.PlayerFacing + ((Rand() >> 2) & 0x7FF) - 0x400);
        const dir = Polar(_a.Facing, -100), k = mod(Rand(), 10) + 0x46, pp = _w.PlayerPosition;
        _a.Position.X = dir.X * k + pp.X; _a.Position.Y = pp.Y - 500;
        const yaw = s16(_a.Facing);
        _a.Position.Z = dir.Z * k + pp.Z;
        if (_a.Position.Z < 85000) return;
        let i = 0;
        for (; i < 4; i++) { if (WallAhead(1) !== -1) break; _a.Facing = Wrap(_a.Facing + 0x400); }
        if (i === 4) return;
        if (_w.WallHit(pp, _a.Position) !== -1) return;
        _a.Facing = Wrap(yaw + 0x800); Reset();
      }
      _a.Flags |= 0x8000; BudgetV1--;
    }
    function AroundPlayerRespawn() {
      _f.F364++;
      if ((_f.F364 & 3) !== 0) return;
      let off = (Rand() & 0x80) === 0 ? Rand() >> 2 : mod(Rand(), 0x708) - 900;
      off &= 0xFFF;
      const yaw = Wrap(_w.PlayerFacing + off), dir = Polar(yaw, -100);
      const sides = ((off - 900) >>> 0) < 0x8F9;
      const k = sides ? mod(Rand(), 0x14) + 0x1E : mod(Rand(), 4) + 0x50;
      const pp = _w.PlayerPosition, p = V(dir.X * k + pp.X, pp.Y, dir.Z * k + pp.Z);
      if (!(p.Z < 85000) || _w.WallHit(pp, p) !== -1) return;
      _a.Position.X = p.X; SlopeY(p.Z | 0); _a.Position.Z = p.Z;
      const n = sides ? (((s16(yaw) - s16(_w.PlayerFacing)) & 0xFFF) > 0x7FF ? yaw + 0x270 : yaw - 0x270) : yaw + 0x800;
      _a.Facing = Wrap(n); Reset(); Budget--;
    }

    // ---- tests
    function Noticed() {
      if (_w.Stage === 5 || _w.LowGlobalB4058Below(-0x73)) return true;
      if ((_a.Flags & 0x40) !== 0) return true;
      if (Cone(1)) return true;
      return _w.GlobalWakeSignal;
    }
    const InRange = () => Dist() < NoticeRange[Math.max(0, Math.min(3, _f.Variant))];
    function Chooser() {                                                 // FUN_800FAC40
      if ((_a.Flags & 0x40) === 0) { _f.Bits &= ~1; return false; }
      if (WallBetween() || !Cone(0)) return false;
      if (!(Dist() < 0x899 || (_f.Bits & 1) === 0)) return false;
      _f.Bits |= 1;
      const r = mod(Rand(), 100);
      if (r < 10 || r > 0x31) { if (mod(Rand(), 100) < 0x32) EnterSideStep(); }
      else _a.SubState = 3;
      return true;
    }

    // ---- the hit, FUN_800FAD90
    function Hit() {
      if ((_f.Bits & 0x20) !== 0) { _a.DamageQueue.length = 0; return; }
      if (_a.Mode === 3) return;
      _w.PlaySound(_a, 0xB);
      _a.Flags &= 0xFFFF7FFF;
      let total = 0, heavy = false;
      if (_f.Variant === 1 || _a.SubState === 0x15) _a.Health = -1;
      else for (const [dmg, src] of _a.DamageQueue) {
        _a.Health = s16(_a.Health - dmg); total += s16(dmg);
        const k = _w.HitSourceKind(_a, src);
        if (k >= 7 && k <= 10) heavy = true;
      }
      _a.DamageQueue.length = 0;
      if (_a.SubState === 0x10 || _a.SubState === 9) return;
      if (s16(_a.Health) > 0) {
        if (_f.Variant === 1) { _s.T2 = 0x97; return; }
        let row = 3;
        if (((_f.Variant - 2) >>> 0) > 1) {
          const tbl = total < 0x29 ? RollLight : total < 0x79 ? RollMid : RollHeavy;
          row = 0;
          let r = mod(Rand(), 100), i = 0;
          while (true) {
            const e = i < tbl.length ? tbl[i] : 0x7FFFFFFF;
            const ok = e <= r; r -= e;
            if (!ok) break;
            row++; i++;
          }
        }
        let side = NotFacing();
        if (heavy && row !== 0) side = !side;
        if (row === 3) { _f.Lean = side ? 0x180 : -0x180; return; }
        _a.SubState = Rows[row][0];
        if (!side) { SetClip(Rows[row][1]); _f.Bits &= ~8; } else { SetClip(Rows[row][2]); _f.Bits |= 8; }
        return;
      }
      _a.Mode = 3;
      if (_f.Variant === 1) {
        if (_s.Sprite > 0) { _f.SpriteShown = false; _s.Sprite = -1; }
        if ((_f.Bits & 0x400) === 0) Despawn(); else Enter17();
        _s.RespawnDelay = mod(Rand(), 0x1E) * 4;
        _w.PlaySound(_a, 0xC); _a.Flags |= 2; _w.DropPickup(_a, 0); VoiceStop();
        return;
      }
      if (((_a.SubState - 0xC) >>> 0) > 1) {
        if (_f.Variant === 2) {
          _a.SubState = 0xC; _w.DropPickup(_a, 0); SetClip(NotFacing() ? 9 : 10); VoiceStop(); return;
        }
        let clip;
        if (_a.SubState === 0xB && total < 0x29) { _a.SubState = 0xD; clip = NotFacing() ? 9 : 10; }
        else { _a.SubState = 0xC; clip = NotFacing() ? 9 : 10; }
        SetClip(clip);
      }
      _w.DropPickup(_a, (_f.Bits & 0x800) === 0 ? 0 : _a.SpawnId);
    }

    // ---- states
    function State0() {
      // 800FB268 opens with 8008063C(actor, +0x850) between a save and restore of the kill counter 80063BE0: every idle
      // frame sets the spawn's kill bit (0x800636F0), so the pack is not re-placed on the next entry
      _w.DropPickup(_a, _a.SpawnId);
      if (_w.Stage === 0x11 && _w.Room === 0) {
        if (!_w.EventFlag(0x74)) {
          if ((_f.Bits & 0x1000) !== 0) return;
          _a.Flags |= 0x8000; ShowParts(false); _a.ShadowFlagD4 = 1;
          _s.SavedHealth = s16(_a.Health); _a.Health = -1; _f.Bits |= 0x1000;
          return;
        }
        if ((_f.Bits & 0x1000) !== 0) {
          _a.Flags &= 0xFFFF7FFF; ShowParts(true); _a.ShadowFlagD4 = 0;
          _a.Health = _s.SavedHealth; _f.Bits &= ~0x1000;
        }
      }
      const x = _a.Position.X | 0, z = _a.Position.Z | 0;
      if (_w.Stage === 2 && _w.Room === 0x10) {
        if (_w.EventFlag(0x72) && !_w.GlobalBlockB87C8) LaneRespawn();
      } else if (_w.Stage === 10 && _w.Room === 3 && -0x28A < x && x < 0x1964 && 0x546 < z && z < 0x11F8)
        EnterGuard3();
      else if (_w.Stage === 0x11 && _a.Position.Y < -3000) {
        if (!_w.EventFlag(0xAC)) {
          _f.Variant = 2; _s.HomeX = x; _s.HomeZ = z; _a.SubState = 0x15; SetClip(2); _a.ShadowFlagD4 = 1;
        }
      } else if (_w.Stage === 5 && z > 84999) Enter13();
      else {
        if (Noticed()) Enter2();
        else if (InRange()) Enter1();
        if (_w.Stage === 5) {
          // 800FB268 tail: +0x8B0 = 0, +856 bit 9 off, parts 1.. on, shadow on, 8007FDEC (distance, the host's),
          // +0x8A0..8 = 0: the 8007FE5C root offset, not the velocity. +0x8B0 is the REQUEST's mode (8007FFA4 copies
          // it into the parts' GsSEQ at the commit, nothing else reads it), so it is an.pendingMode: in stage 5
          // Noticed() is always true and Enter2 above has just asked for clip 2 at 0x10, which therefore commits at
          // mode 0 (the mode <= 1 path, no blend). Was an.Mode = 0, which changed the playing clip's trace key instead.
          _f.Bits &= ~0x200; ShowParts(true); _a.ShadowFlagD4 = 0; _a.Anim.pendingMode = 0; _a.Anim.rootOff = [0, 0, 0];
        }
      }
    }
    function State1() {
      if (Noticed()) { Enter2(); return; }
      if (_w.Stage === 5 && _a.Position.Z > 90000) { Enter4(); return; }
      const hit = WallAhead(1);
      if (hit === -1) _f.Bits &= ~0x40;
      else {
        let dir = null;                                   // 'L', 'R' or null (move)
        const sw = SideWalls(1);
        if (sw === 1) dir = 'L';
        else if (sw === 2) dir = 'R';
        else if (_w.WallDistance(hit, _a.Position) > 999) dir = null;
        else if ((_f.Bits & 0x40) === 0) dir = mod(Rand(), 100) > 0x31 ? 'L' : 'R';
        else dir = (_f.Bits & 0x80) !== 0 ? 'L' : 'R';
        if (dir === 'R') { _a.Facing = Wrap(_a.Facing + 0x20); _f.Bits = (_f.Bits & ~0x80) | 0x40; }
        else if (dir === 'L') { _a.Facing = Wrap(_a.Facing - 0x20); _f.Bits |= 0xC0; }
      }
      Move(-0x50);
      if (Marker(1)) _w.PlaySoundSet(_a, 1, 0);
    }
    function State2() {
      tail: {
        if (_w.PlayerState === 3) { Enter12(); break tail; }
        if (Chooser()) break tail;
        if ((_a.Flags & 0x40) !== 0 && Dist() < 0x898 && !NotFacing() && Cone(0)) { Enter8(); return; }
        let speed = null;
        if (Dist() > 0x9C4 || (_w.ActorByte2B(_a) & 0x40) === 0) {
          speed = -0xA0;
          const hit = WallAhead(WallBetween() ? 2 : 1);
          if (hit !== -1) { WallSlide(0x71, 1, hit); speed = -0x50; }
        }
        if ((_a.Flags & 0x40) === 0) {
          if (Dist() < 3000 || Cone(1)) _a.Facing = Wrap(_a.Facing + (ActorLineSide() < 1 ? 0x60 : -0x60));
          else Steer(8, 0x20, _f.F35C, false);
          speed = -0xF0;
        } else if (Dist() < 0x579) { Steer(0, 0x80, 0, false); speed = -0x14; }
        else {
          const turn = Dist() < 0xAF1 ? (Parity() ? 0x100 : 0x80) : (Parity() ? 0xC0 : 0x80);
          Steer(0, turn, 0, false);
        }
        if (speed === null) speed = _w.UnassignedSpeedRegister(_a);
        if (speed !== null) Move(speed);
      }
      if (Marker(1)) _w.PlaySoundSet(_a, 1, 0);
      if ((_a.Flags & 0x40) !== 0 && Parity()) {
        const dx = (_a.Position.X | 0) - _s.LastX, dz = (_a.Position.Z | 0) - _s.LastZ;
        // 8002AB6C SquareRoot0 (truncating) of the 32-bit sum (enem1e.c 800FBA50 tail; was a float root)
        const moved = sqrt0((Math.imul(dx, dx) + Math.imul(dz, dz)) | 0);
        if (moved > 0x4F) _f.Bits &= ~0x40;
        else {
          if ((_f.Bits & 0x40) === 0) {
            if (ActorLineSide() < 0) _f.Bits |= 0x80; else _f.Bits &= ~0x80;
            if (Dist() < 0x898) _f.Bits ^= 0x80;
            _f.Bits |= 0x40;
          }
          if ((_f.Bits & 0x80) === 0) { _a.Facing -= 0x40; _f.Bits |= 0x80; }
          else { _a.Facing += 0x40; _f.Bits &= ~0x80; }
          _a.Facing = Wrap(_a.Facing);
        }
      }
      _s.LastX = s16(_a.Position.X | 0); _s.LastZ = s16(_a.Position.Z | 0);
    }
    function State3() {
      tail: {
        if (_w.PlayerState === 3) Enter12();
        else if (!WallBetween() && (_a.Flags & 0x40) !== 0) {
          if (!NotFacing() && Dist() < 0x898 && Cone(0)) { Enter8(); return; }
          if (!NotFacing()) { if (Dist() > 5999 && Cone(0)) { Enter7(); break tail; } }
          else Steer(0, 0x20, 0, false);
          Move(-0xA0);
        } else Enter2();
      }
      if (Marker(1)) _w.PlaySoundSet(_a, 1, 0);
    }
    function State4() {
      tail: {
        if (_w.PlayerState !== 3) {
          _f.F360++;
          if ((_f.F360 > 8 && (_a.Flags & 0x40) === 0) || _f.F360 > 0x10) { Enter2(); break tail; }
        }
        let speed = -0xA0;
        const hit = WallAhead(2);
        if (hit === -1) { if (Dist() < 0x1130) Steer(6, 0x20, 0, true); else Steer(4, 0x40, _f.F35C, true); }
        else { WallSlide(0x71, 1, hit); speed = -0x50; }
        if (Dist() < 0xAF0 && _w.PlayerState !== 3) speed = -0xA0;
        Move(speed);
      }
      if (Marker(1)) _w.PlaySoundSet(_a, 1, 0);
      if (Dist() < 2000) {
        const p2 = _w.PlayerPosition2;
        _a.Velocity.X += _a.Position.X > p2.X ? 300 : -300;
        _a.Velocity.Z += _a.Position.Z > p2.Z ? 300 : -300;
      }
    }
    function StateSideStep() {
      if (Marker(1)) {
        if ((_a.Flags & 0x40) === 0 || !Cone(2) || NotFacing()) Enter2();
        else { SetClip(2); _a.SubState = 3; }
      }
      if (WallAhead(1) === -1 && Dist() > 2000) Move(-100);
    }
    function State7() {                                                  // FUN_800FC0D4, the ranged attack
      ZoneGate();
      if (_f.F364 === 2) {
        if (_a.Anim.Frame <= _a.Anim.TotalFrames) return;
        _w.SetChildPlayback(_a, -16); _f.F364++; _f.Bits &= ~0x20;
        return;
      }
      if (!Marker(2)) {
        if (_f.F364 !== 1) return;
        if (!Marker(8)) return;
        _w.Effect(_a, 0x8074);
        return;
      }
      if (_f.F364 !== 0) {
        if (_f.F364 === 1) {
          _s.Loops = u16(_s.Loops - 1);
          if (s16(_s.Loops) < 1) { SetClip(3, 2); _a.Flag862 = 6; _f.Bits |= 0x20; }
          else _f.F364--;
          if (_w.PlayerState !== 3 && (_a.Flags & 0x40) !== 0 && !NotFacing()) {
            let chance = 0x1E;
            if (_f.Variant !== 1 && _a.DistanceToPlayer > 5999) chance = _a.DistanceToPlayer < 10000 ? 0xF : 5;
            if ((_a.Flags & 2) === 0 && (_f.Variant !== 3 || !BoxTest(0, 0x17D4, 0x8FC, 0x1004, 0xB22))
                && mod(Rand(), 100) <= chance && !WallBetween() && Cone(3)) {
              Damage(8); _w.PlaySound(_a, 5);
            }
          }
          _w.Effect(_a, 0x8074);
        } else if (_f.Variant === 1) Enter14();
        else if (((_f.Variant - 2) >>> 0) < 2) Enter16();
        else Enter4();
        _f.F364++;
        return;
      }
      let clip = 4;
      if (_w.PlayerState !== 3 && _f.Variant !== 2) { clip = 5; if (_f.Variant === 3 && Dist() < 5000) clip = 4; }
      SetClip(clip, 2); _f.Bits |= 2; VoiceStart(3, 0x30); _f.F364++;
    }
    function State8() {                                                  // FUN_800FC41C, the grab
      if (Marker(1)) { SetClip(0x18); _a.SubState = 9; return; }
      let snd;
      if (!Marker(0x10)) {
        if (_s.GrabStep !== 0) return;
        if (!Marker(0x12)) return;
        snd = 6;
      } else {
        if ((_a.Flags & 0x40) === 0 || Dist() > 0x960 || _s.GrabStep !== 1) return;
        Damage(6); snd = 8;
      }
      _w.PlaySound(_a, snd); _s.GrabStep++;
    }
    function State9() {
      if (!Marker(1)) Move(100);
      else if (s16(_a.Health) < 1) { SetClip(9); _a.SubState = 0xC; }
      else if (mod(Rand(), 100) < 0x32 || !Cone(1)) Enter4();
      else Enter7();
    }
    function StateA() { if (Marker(1)) { if (((_f.Variant - 2) >>> 0) < 2) Enter16(); else Enter2(); } ZoneGate(); }
    function StateB() { if (Marker(1)) Enter2(); }
    function StateC() {
      if (Marker(3)) _w.PlaySound(_a, 9);
      if (!Marker(2)) return;
      if (s16(_a.Health) < 1) EnterDeath(); else if ((Rand() & 0x20) === 0) EnterE(); else Enter10();
    }
    function StateD() {
      if (Marker(3)) _w.PlaySound(_a, 9);
      if (!Marker(1)) return;
      if (s16(_a.Health) < 1) EnterDeath(); else EnterE();
    }
    function StateE() { if (Marker(2)) Enter2(); }
    function StateF() {                                                  // FUN_800FC838, death
      // NOT THE GAME with the page's 'Cleaner vapour with the deflate' (port1e.js opt.vapour): bubbles every second frame
      // of the deflate and of phases 1..8, none in 11..20 (the bubbles draw fx.js's own random numbers either way)
      const V = r1eVapour();
      if (_a.ScaleY > 0x41) { if (V && !(((0x1000 - _a.ScaleY) >> 6) & 1)) _w.Effect(_a, 0x8298); _a.ScaleY -= 0x40; return; }
      if (_f.F364 === 10) _w.PlaySoundSet(_a, 0xD, 10);
      _f.F35C++;
      if ((_f.F35C & 1) === 0) { const on = (_f.F35C & 2) === 0; ShowParts(on); _a.ShadowFlagD4 = on ? 0 : 1; }
      _f.F364++;
      if (V) { if (_f.F364 <= 8 && !(_f.F364 & 1)) _w.Effect(_a, 0x8298); }
      else if (_f.F364 > 10 && _f.F364 <= 0x14) _w.Effect(_a, 0x8298);
      if (_f.F364 < 0x15) return;
      _a.ShadowFlagD4 = 1; Despawn(); _s.RespawnDelay = mod(Rand(), 0x1E) * 4;
    }
    function State10() {                                                 // FUN_800FC98C, roll
      if (!Marker(2)) _f.F360 &= ~0x80;
      else {
        if ((_f.F360 & 0x80) === 0 && --_f.F360 < 0) { if (s16(_a.Health) < 1) EnterDeath(); else EnterE(); return; }
        _f.F360 |= 0x80;
      }
      const yaw = _a.Facing;
      _a.Facing = Wrap((_f.Bits & 0x10) === 0 ? yaw + 0x400 : yaw - 0x400);
      Move(-0x53);
      _a.Facing = yaw;
    }
    function State11() {                                                 // FUN_800FCA74, respawns
      if (Budget === 0 && BudgetV1 === 0) return;
      if (_w.Stage === 2 && _w.Room === 0x10) {
        if (_s.RespawnDelay === 0) { LaneRespawn(); Budget--; } else _s.RespawnDelay--;
        return;
      }
      if (_f.Variant === 2) {
        _s.RespawnDelay = s16(_s.RespawnDelay - 1);
        if (_s.RespawnDelay > 0) return;
        Reset(); _f.Variant = 2;
        _a.Position.X = _s.HomeX; _a.Position.Z = _s.HomeZ;
        _a.Facing = _s.HomeZ < 1 ? 0x800 : 0;
        _a.SubState = 0x15; SetClip(2); _a.ShadowFlagD4 = 1;
      } else if (_w.Stage === 5) {
        const pz = _w.PlayerPosition2.Z | 0;
        if (pz < 84000) { if (Budget < 1) return; AroundPlayerRespawn(); return; }
        if (((pz - 0x14C09) >>> 0) > 0xB796) return;
        _s.RespawnDelay = s16(_s.RespawnDelay - 1);
        if (_s.RespawnDelay >= 0) return;
        if (BudgetV1 < 1) return;
        Variant1Spawn();
        return;
      } else if (_f.Variant === 3) {
        if (s16(_s.RespawnDelay) > 0) { _s.RespawnDelay = s16(_s.RespawnDelay - 1); if (_s.RespawnDelay > 0) return; }
        if (InPlayerView(1)) return;
        Reset(); EnterGuard3();
      } else {
        _f.F364++;
        if ((_f.F364 & 3) !== 0) return;
        let r = mod(Rand(), 0x3B4);
        if (r > 0x1DA) r += 0x4E0;
        const yaw = Wrap(_w.PlayerFacing + r + 0x3B6), dir = Polar(yaw, -100), k = mod(Rand(), 0x14) + 0x1E;
        const pp = _w.PlayerPosition, p = V(dir.X * k + pp.X, pp.Y, dir.Z * k + pp.Z);
        if (_w.WallHit(pp, p) !== -1) return;
        _a.Position.X = p.X; _a.Position.Z = p.Z;
        _a.Facing = Wrap(((s16(yaw) - s16(_w.PlayerFacing)) & 0xFFF) > 0x7FF ? yaw + 0x270 : yaw - 0x270);
        Reset();
      }
      Budget--;
    }
    function State12() {
      if (Dist() < 3000 && !NotFacing() && Cone(0)) { Enter7(); return; }
      let hit = -1;
      if (!WallBetween() || (hit = WallAhead(2)) === -1) {
        if (Dist() < 3000) Steer(0, 0x20, 0, false); else Steer(3, 0x20, _f.F35C, false);
      } else WallSlide(0x71, 1, hit);
      Move(-0xA0);
    }
    function State13() {                                                 // the variant 1 swoop (stage 5 only)
      if (_a.Visible) ShowParts(false);
      if (Dist() > 10000 || _w.PlayerPosition.Y - 1000 < _a.Position.Y) { Despawn(); _a.Health = -1; BudgetV1++; return; }
      Steer(0, 4, 0, false);
      _s.T2 = s16(_s.T2 + 1);
      if (_s.T2 > 0xB4) { _s.T2 = 0; _f.F364 = 3000; }
      if (s16(_s.Sprite) < 1) return;
      if (_s.T2 > 0x95) { _f.SpriteShown = false; return; }
      _f.SpriteShown = true;
      let goal = _a.DistanceToPlayer - 500;
      _f.F360 += 0x40;
      if (goal > 7000) goal = 7000;
      if (_f.F364 < goal) { if (goal - _f.F364 >= 0x15) _f.F364 += 0x14; }
      else if (_f.F364 - goal >= 0x15) _f.F364 -= 0x14;
      // the three divisions round toward zero (bias +7/+3/+15 before the shift), and x/4, z/16 are stored as shorts
      const off = Polar(Wrap(s16(_a.Facing) + ((Rsin(_f.F360 & 0xFFF) / 8) | 0)), -_f.F364);
      const sx = s16(((_a.Position.X + off.X) | 0) / 4 | 0) << 2, sz = s16(((_a.Position.Z + off.Z) | 0) / 16 | 0) << 4;
      _f.SpritePos = V(sx, _w.PlayerPosition.Y, sz);
      const p2 = _w.PlayerPosition2;
      // 8007C4D0: SquareRoot0 of the 3D squared distance; the sprite's Y is the player's own (dy = 0). Was Math.hypot
      const ddx = ((p2.X | 0) - sx) | 0, ddz = ((p2.Z | 0) - sz) | 0;
      if ((_a.Flags & 0x40) !== 0 && sqrt0((Math.imul(ddx, ddx) + Math.imul(ddz, ddz)) | 0) < 0x3E9) { Enter7(); _f.SpriteShown = false; _s.Sprite = -1; }
    }
    function State14() { _s.T2 = s16(_s.T2 - 1); if (_s.T2 >= 1) return; _a.Health = -1; Despawn(); BudgetV1++; }
    function State15() {
      if (_w.EventFlag(0xAC)) return;
      if (Marker(1)) _w.PlaySoundSet(_a, 1, 0);
      _f.F8B4 = 1;
      const z = _a.Position.Z | 0;
      let stop = false;
      if (s16(_a.Facing) < 0x800) { if (z <= 999) stop = true; else if (z <= 0x5DB) stop = mod(Rand(), 0xC) === 0; }
      else if (z < -1999) { if (z >= -0x9C3) stop = mod(Rand(), 0xC) === 0; }
      else stop = true;
      if (stop) Enter16(); else Move(-0xA0);
      ZoneGate();
    }
    function State16() {                                                 // FUN_800FD534, guard
      Steer(0, 0x20, 0, false);
      let walking = false;
      if (_f.Variant === 2) {
        let yaw = 0;
        if (_w.PlayerPosition2.X < -0x125) { if (_a.Position.X > -700) { yaw = 0x400; walking = true; } }
        else if (_a.Position.X < 700) { yaw = 0xC00; walking = true; }
        if (walking) { if (_a.Anim.CurrentClip !== 1) SetClip(1); _a.Velocity = Polar(yaw, -0x50); }
        else if (_a.Anim.CurrentClip !== 0) SetClip(0);
      }
      if (!walking && (_a.Flags & 2) === 0 && mod(Rand() >> 5, 0xD) === 0 && !NotFacing() && Cone(0) && !WallBetween())
        Enter7();
      ZoneGate();
    }
    function State17() {                                                 // fall from the ledge
      if (_s.FallStep === 0) {
        if (!Marker(1)) return;
        _w.SetChildPlayback(_a, 0); _a.Flags |= 4; _s.FallStep++; _s.FallVel = 0;
        return;
      }
      if (_s.FallStep !== 1) return;
      const y = _a.Position.Y; SlopeY(_a.Position.Z | 0); const floor = _a.Position.Y | 0; _a.Position.Y = y;
      _s.FallVel += 0x50; _a.Position.Y += _s.FallVel;
      if (floor < _a.Position.Y) {
        _a.Position.Y = floor; _s.FallVel = -idiv(_s.FallVel, 2);
        if (_s.FallVel > -0x50) EnterDeath();
      }
      if (_a.Position.Y > -2000) _f.F8B4 = 0;
    }
    function State18() { if ((((_a.Position.X | 0) + 0x4AF) >>> 0) < 0x95F) Enter1(); else Move(-0xA0); }
    function State19() { _s.A = 0; _f.Bits |= 0x800; State0(); }

    // 800F8460 / 800F862C / 800F8688: the looping voice (16 or 17) runs in the sound box (w.PlayVoice / w.StopVoice)
    // 800F8460: +0x36C is the SPU channel, 16 if 80019A7C(0x10000) says it is free, else 17; both busy -> +0x36C = -1 and
    // nothing plays (+0x370 / +0x374 keep their values). The host answers w.VoiceChannel (the viewer: 16; VM diff1e.js s10_1
    // f894 had both busy). Was always on, holding the parameter.
    function VoiceStart(prm, frames) {
      const ch = _w.VoiceChannel ? _w.VoiceChannel(_a) : 0x10;
      if (ch === -1) { _f.Voice = -1; return; }
      if (_w.PlayVoice) _w.PlayVoice(_a, prm);
      _f.Voice = ch; _f.VoiceFrames = frames; _f.VoiceParams = prm;
    }
    function VoiceTick() { if (_f.Voice !== -1 && --_f.VoiceFrames < 1) { _f.Voice = -1; if (_w.StopVoice) _w.StopVoice(_a); } }
    function VoiceStop() { if (_f.Voice !== -1 && _w.StopVoice) _w.StopVoice(_a); _f.Voice = -1; }
    function WallPush() {                                                // FUN_800F8E78
      const yaw = _a.Facing;
      _a.Facing = Wrap(yaw + 0x200);
      const o = _w.ProbeOrigin(_a);
      for (let k = 0; k < 4; k++) {
        const p = evPolar5(_a.Facing, -600); p.X += o.X; p.Z += o.Z;   // FUN_800F8D30, not 8006FE90 (which wraps at 255)
        if (_w.WallHit(_a.Position, p) !== -1) { const v = Polar(_a.Facing, 100); _a.Velocity.X += v.X; _a.Velocity.Z += v.Z; }
        _a.Facing = Wrap(_a.Facing + 0x400);
      }
      _a.Facing = yaw;
    }

    const SubStates = [State0, State1, State2, State3, State4, StateSideStep, StateSideStep, State7, State8, State9,
      StateA, StateB, StateC, StateD, StateE, StateF, State10, State11, State12, State13, State14, State15, State16,
      State17, State18, State19];
    function Tick(a, w) {
      if (a.Anim.ChangePending) return;
      PreDispatch(a, w);
      if (ModeRunsSubStates(a.Mode)) { const h = SubStates[a.SubState]; if (h) h(); }
      PostDispatch(a, w);
    }
    // the per-tick diff (tools/vm/diff1e.js) seeds the room budgets and the spawn set from the game
    const pack = {get Budget() { return Budget; }, set Budget(v) { Budget = v; }, get BudgetV1() { return BudgetV1; },
      set BudgetV1(v) { BudgetV1 = v; }, spawned: _spawned, slots: _slots};
    return {Tick, SlotOf, FieldsOf, pack, get budget() { return [Budget, BudgetV1]; }};
  }
  return {makeImage};
})();

// ------------------------------------------------------------------ the viewer host
const R1E_STAT = [-15, -30, 10, 20, 10, 20, 10, 15, 20, 0x2000, 600, 0];   // +0x840 = 0x800FE1A4
let r1eImage = null, r1eGroup = null;
function r1eWorld() {
  const w = r1cWorld(), acts = evActors.filter(a => a.r1e);
  w.PlayerPosition2 = w.PlayerPosition;
  w.Global800A8A24 = 0;
  w.ActorCount = acts.length;
  w.ActorAt = i => acts[i] ? acts[i].r1e : null;
  w.Stat = (a, i) => R1E_STAT[i];
  w.HitSourceKind = () => 0;
  w.ActorByte2B = () => 0;
  w.UnassignedSpeedRegister = () => null;
  w.ProbeOrigin = a => a.Position;
  w.LowGlobalB4058Below = () => false;
  w.Effect = (a, code) => { if (typeof rfxRec1E === 'function') rfxRec1E(a.v, code, r1eImage.FieldsOf(a).Variant, w.Stage, a.Position); };   // fx.js
  w.ResolveDamage = (a, type) => {
    if (!(typeof play !== 'undefined' && play.on) || play.dead) return false;
    let atk = R1E_STAT[type]; if (play.half) atk = Math.trunc(atk / 2);
    play.hp -= atk; play.flash = 8; play.last = `${a.v.meta.id} hits you for ${atk} (type ${type})`; r1cHurt = 15;
    if (play.hp <= 0) { play.hp = 0; play.dead = true; play.last = 'you are dead'; }
    return true;
  };
  return w;
}
function r1eHit(v, dmg) { const A = v.r1e; if (!A) return false; A.DamageQueue.push([dmg, 1]); A.Flags |= 0x10; return false; }
function r1eTick() {
  if (gameDrives() || typeof evActors === 'undefined' || !evGroup || evSeq || !evPlayer || typeof r1cWorld !== 'function') return;
  if (r1eGroup !== evGroup) { r1eGroup = evGroup; r1eImage = R1E.makeImage(); }
  let slot = 0;
  for (const v of evActors) {
    if (!v.e || v.e.behaviour !== 0x1E || evDormant(v)) continue;
    if (!v.r1e) {
      v.r1e = r1cActor(v, slot);
      Object.assign(v.r1e, {BehaviourType: 0x1E, Active: 1,   // Y is the spawn's own height: variant 2 tests it
         ScaleY: 0x1000, ShadowFlagD4: 0, ImageState: null, Health: 0});
      { const h = ((v.e.f16 | 0) << 16) >> 16; v.r1e.Health = R1E_STAT[2 + (h < 4 ? Math.max(h, 0) : gameRand() & 3)]; }   // spawner: +0x31E = f16, then 800832D0(actor, 2)
      v.r1e.Position.Y = v.e.y | 0;
      if (v.php !== undefined) { v.php = v.r1e.Health; v.phpMax = v.r1e.Health; }
    }
    slot++;
  }
  const w = r1eWorld();
  for (const v of evActors) {
    const A = v.r1e; if (!A || evDormant(v)) continue;
    const an = A.Anim;
    if (A.Active !== 0) { an.clipFrames++; r1cLiveStep(v, an); }      // byte 0 clear (sub 0x13): object 0's GsSEQ is not run
    // 800807B4 runs 8007FDEC (+0x868) every frame, after 8007FFA4 and whatever +0x85C is; only the AI waits
    // (fork VM s12_12r: the commit-wait frame f72 read 5948, the viewer kept f71's 5992)
    if (r1cCommitWait(an)) { A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an); continue; }   // 8007FFA4: +0x85C 1 -> 2, no AI tick
    if (an.ChangePending) {
      an.CurrentClip = an.pending; an.Mode = an.pendingMode; an.Off = A.Flag862 | 0; A.Flag862 = 0; an.ChangePending = false;   // +0x8B0 / +0x862 (8007FFA4)
      an.srcKey = Math.max(an.clipFrames, 1); an.clipFrames = 0;
      r1cLiveCommit(v, an);
      if (an.live) { aiPlay(v, an.CurrentClip); r1cLiveDraw(v, an); }   // the live player draws (seqlive.js)
      else recClip(v, an);                                            // restart + mode / 16 blend-in (rec1c.js)
      const c = v.meta.clips.find(k => k.frames && k.clip === an.CurrentClip);
      an.length = c ? c.frames : 1;
    }
    if (r1cHold(v, A)) { A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an); continue; }   // mode <= 1: the commit frame has no AI tick (+0x85C = 3); 8007FDEC still runs
    A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an);   // 8007FDEC (events.js)
    r1eImage.Tick(A, w);
    A.Flags = bodyClip(v, A.Velocity, A.Flags, A.Position.X, A.Position.Z);   // 80081F10 (bodyclip.js)
    const st = navSlide(A.Position.X, A.Position.Z, A.Velocity.X, A.Velocity.Z);
    A.Position.X = st.x; A.Position.Z = st.z;
    A.Velocity = {X: 0, Y: 0, Z: 0};
    v.o.position.x = A.Position.X; v.o.position.z = A.Position.Z;
    v.o.position.y = A.Position.Y;
    v.o.rotation.y = ((A.Facing + 2048) & 0xfff) * Math.PI / 2048;
    v.o.scale.y = A.ScaleY / 0x1000;
    v.o.visible = A.Visible;
    if (v.php !== undefined) v.php = A.Health;
    v.dead = A.SubState === 0x0F || A.SubState === 0x11;
  }
  for (const v of evActors) { const A = v.r1e; if (!A || evDormant(v)) continue; A.Flags = r1cInView(A); }   // 80080400 after the move (rec1c.js r1cInView)
}
gameEvery(r1eTick);
