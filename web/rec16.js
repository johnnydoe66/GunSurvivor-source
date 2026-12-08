// ENEMPROG record 0x16 - the trench-coat Tyrant (behaviours 0x16 and 0x17, bodies OBJ_16 / OBJ_17, legs TAIRANT).
//
// Translated function by function from decomp/enemprog/enem16.c (load base 0x800F8000,
// re-decomp/records/enemprog_16.bin); every routine keeps its address as its name.
// Scratch is per actor at 0x800FDF30 + slot*0x1E8; the byte/short offsets are kept as field names
// (F2 = the stage byte scratch+2, T = the short at +0x14, Cnt/Prev/Last = +0x16/+0x18/+0x1A, ...).
// Stat table 0x800FD8F8: [-15, -30, 600, 600, 600, 600, 15, 20, 25, 0x2000, 500]; slot 6 (0x800FD904)
// is overwritten with each hit's damage by 800F857C before 8008566C(actor, 6, 0) reads it back.
// Child playback mode (+0x1D8 -> +0xD, set by 800F8DC8): 0 stopped, 0x10 walk, 0x20 run.
// Not modelled (and why):
//   - 800F8160 / 800F839C: the 16-joint wobble ring buffer (cosmetic pose blending, no decisions).
//   - the partner actor (scratch+0x28): drawn by the same model here; its visibility byte +0x29 is
//     folded into the actor's own Visible, and an actor with it clear is assumed not to tick.
//   - 800FCDB0's +0x354 side table (800B41B8): shared streamed-actor state (also records 0x00, 0x0B, 0x1E;
//     8006DBB8 / 80080400). Its area hide and 800F9228's zone gate run from models/stream_areas.json, with
//     the stream position following the player's area (VIEWER.md "0x16 areas in stages 5 / 6"; from the re-demo fork).
//     Its y (the floor by drawing, BUGS 21) is ported for stage 6 (r16Floor, models/LOC_6_000-038.floor.json);
//     stage 5 has no floor list yet (OPEN), and the row's x / z / +0x1C6 write-back is read by nothing here.
//   - in the entrances (800FBC40 2/16, 800FBECC + 800FB280 12/5, 800FC034 + 800FB53C 16/10, all ported below):
//     the camera bob (800A89CC from the table 0x800FDEAC), the ceiling hole (VRAM clear 880,64 16x64), the flash
//     fade and the 16/10 scripted camera (0x800B8400 / 0x800B41F8: ViewFix / ViewHead -> controls.js navViewTick) and player yaw 800A89F6 = 2048; the box word
//     +0x8BC->+0xD4 (ShadowFlagD4, the drop shadow's hide flag: dropshadow.js) is ported; +0x8B4 (F8B4) is kept but not read yet. 12/5's legs are TAIRANT
//     (model 114): sub 22's push of poses 82..102 (800FB750) never runs there (+0x1E4 still 1 from sub 0's push), so
//     the drop's shape comes from the bake tools/legs22.py (VM keys equal, 84 of 85 frames; r16PoseLegs; from the fork
//     re-demo, 2026-10-05). Before, the legs were hidden for clip 22 in that room.
// Sounds: 80081010 -> w.PlaySound (strikes 1 / 2, death 5, roar 6, hit 7, the blow landing 0), 80081B74 -> PlaySoundSet
// (walk (3, 8) on frames 14 / 34), 80081990(a, 6, 1, 1) -> PlaySoundSetSlot (12/7's first sighting), 80080EEC(6, n)
// -> w.Sfx (the 16/10 hole 7, landing 6, rise 3).
// Every request names its blend mode (+0x8B0: 0x40 mostly, 0x10, 0x80, 0xA0, 8 for sub 0x13, 2 for the stage 6 swap),
// and every body returns right after its pose push while part 1's ci == srcii: the commit tick plus mode / 16 blend
// ticks (measured, tools/vm/p16r.js: 2 at 0x10 on 2/16, 5 at 0x40 and 11 at 0xA0 on 16/10).
// 800F849C reads the controller type 800635C8 (the word 8008D7E8 switches on for GunCon/mouse input):
// with a standard pad it is always 1, so the sub 0x13 pause only happens with a GunCon/mouse cursor on
// screen while the player state *800A8970 is 7 or 8. The viewer is a pad: 1.
// 800809D8 (after a hit, every tick the player stands still - none of 800B6390's move bits 0x3F - when 800A1AC8 == 2)
// makes the actor the player's current target 800B7DE8 (nearest wins); RegisterAsPlayerTarget here. 800B6390 is the
// player's move bits (800778A0: bit 0 forward, bit 1 back, events.js zg.b6390), w.MoveBits; it was read as a frame
// counter (tools/vm/diff16.js: 64 every frame of s2_4 while the counter ran on).

const R16_STAT = [-15, -30, 600, 600, 600, 600, 15, 20, 25, 0x2000, 500];
// 0x800FDAA2 stride 0x1C: stage 6 slots {id, x, z, yaw, hp, waypoint x, waypoint z}
// 0x800FDEB4: the five 2/16 entry z positions; 0x800FDEAC: the landing camera bob (bytes, 0 ends it)
const R16_Z = [8962, 5062, 1024, -3218, -6990];
const R16_BOB = [156, 100, 206, 30, 246, 0];
const R16_SLOTS = [
  [101, 14810, 101698, 2048, 1000, 11257, 86843],
  [102, 3271, 126095, 2048, 1000, 16862, 124525],
  [103, -2277, 164734, 2048, 1000, -2277, 164734],
  [104, 2810, 187765, 2048, 1000, 3026, 191050]];

const R16 = (() => {
  const s16 = v => (v << 16) >> 16;
  const mod = (a, b) => a - Math.trunc(a / b) * b;
  const R80011558 = w => Math.imul(w.Rand(), w.FrameCounter | 0);   // libc rand x frame counter (port16.js E.rand)
  const V = (X, Y, Z) => ({X, Y, Z});
  const Polar = (yaw, len) => evPolar(yaw, len);   // 8006FE90 with rot (0, yaw - 0x800, 0): events.js evRotv (was trunc / float sin * len; fork)
  const Side = (a, b, x, z) => (b.Z - a.Z) * (x - a.X) - (b.X - a.X) * (z - a.Z);   // 8007C740
  const sgn = v => v > 0 ? 1 : -1;

  const newScratch = slot => ({F1: 0, F2: 0, F3: 0, F4: 0, F5: 0, F6: 0, F7: 0, F8: 0, F9: 0, F10: slot,
    T: 0, Cnt: 0, Prev: 0, Last: 0, Acc: 0, F1E: 0, F20: 0, Pose: 0});

  function makeImage() {
    const slots = [];
    let _a = null, _w = null, _s = null;
    let PickZ = 0;                                                      // 0x800FE7B4, shared by both 2/16 instances
    const S = a => slots[a.Slot] || (slots[a.Slot] = {cur: newScratch(a.Slot), alt: newScratch(a.Slot + 2)});

    // ---- geometry
    // 800F8774: first wall the segment crosses
    function Cross(p, q) {
      const walls = _w.Walls; if (!walls) return -1;
      for (let i = 0; i < walls.length; i++) {
        const w = walls[i], A = {X: w[0], Z: w[1]}, B = {X: w[2], Z: w[3]};
        const i1 = Side(A, B, p.X, p.Z), i2 = Side(A, B, q.X, q.Z);
        const i3 = Side(p, q, A.X, A.Z), i4 = Side(p, q, B.X, B.Z);
        if (sgn(i1) * sgn(i2) < 0 && sgn(i3) * sgn(i4) < 0 && i1 < 1) return i;
      }
      return -1;
    }
    const Pos = () => _a.Position, PP = () => _w.PlayerPosition;
    // 800F891C: probe 1000*n along the facing
    function Probe(n) { const d = Polar(_a.Facing, -100); return Cross(Pos(), V(d.X * 10 * n + Pos().X, 0, d.Z * 10 * n + Pos().Z)); }
    // 800F8604: player between the rays facing+w and facing-w (rays drawn with +100)
    function Cone(w) {
      const p = Pos(), r1 = Polar(s16(_a.Facing + w), 100), r2 = Polar(s16(_a.Facing + w - 2 * w), 100);
      const a1 = V(r1.X + p.X, 0, r1.Z + p.Z), a2 = V(r2.X + p.X, 0, r2.Z + p.Z);
      return Side(p, a1, PP().X, PP().Z) > 0 && Side(p, a2, PP().X, PP().Z) < 0 ? 1 : 0;
    }
    // 800F8C1C: turn 0x30 toward the player unless inside the 0x71 cone
    function Steer() {
      if (Cone(0x71)) return 0;
      const f = Polar(_a.Facing, -100), p = Pos();
      const t = Side(p, V(f.X + p.X, 0, f.Z + p.Z), PP().X, PP().Z) < 0 ? -0x30 : 0x30;
      _a.Facing = (_a.Facing + t) & 0xfff;
      return t;
    }
    // 800F8D68: 1 unless the yaw difference is in [0x47D, 0xB83] (the player faces the actor)
    const NotFaced = () => ((Math.abs(s16(_w.PlayerFacing) - s16(_a.Facing)) - 0x47D) & 0xffff) > 0x706 ? 1 : 0;
    const WallBetween = () => Cross(Pos(), PP()) !== -1;                // 800F8D9C
    // 800F8FE8: which side of the facing line the player is on
    function PlayerSide() {
      const p = Pos(), f = Polar(_a.Facing, -100), s = Side(p, V(f.X + p.X, 0, f.Z + p.Z), PP().X, PP().Z);
      return s === 0 ? 0 : s > 0 ? 1 : 2;
    }
    // 800F89F8: turn away from the wall 1000*n ahead
    function AvoidWall(n, turn) {
      if (turn === 0) turn = s16(mod(_w.RandBios() * _s.F1E, 100) + 0x33);
      const i = Probe(n);
      if (i === -1) { _s.F1 = 0; return -1; }
      if (_s.F1 === 0) {
        const save = _a.Facing;
        _a.Facing = (save + 0x400) & 0xfff; const i3 = Probe(n);
        _a.Facing = (_a.Facing + 0x800) & 0xfff; const i4 = Probe(n);
        if (i === i3) _s.F1 = 1;
        else if (i === i4) _s.F1 = 2;
        else if (i3 === -1) _s.F1 = i4 !== -1 ? 2 : (_s.F1E & 1) + 1;
        else if (i4 === -1) _s.F1 = 1;
        else _s.F1 = _w.WallDistance(i, Pos()) < 1000 ? (_s.F1E & 1) + 1 : 0;
        _a.Facing = save;
      }
      if (_s.F1 === 1) _a.Facing = s16(_a.Facing - turn);
      else if (_s.F1 === 2) _a.Facing = s16(_a.Facing + turn);
      _a.Facing &= 0xfff;
      return i;
    }
    const Vel = len => { _a.Velocity = Polar(_a.Facing, len); };        // func_0x8006FE90(+0x1C4, +0x87C, len)
    const Dist = () => _a.DistanceToPlayer, In = () => (_a.Flags & 0x40) !== 0;
    const Fr = n => _s.Cnt === n && _s.Prev !== n;                       // "frame n just reached"
    // a frame sound (+0x16 == n && +0x18 != n), cued ahead by the output latency (sound.js sndCueAt; cue off = Fr)
    const FrC = (key, ...ns) => sndCueAt(_s, key, _s.Cnt, ns);
    const End = (k = 1) => _w.AnimMarker(_a, 1, k);                      // 800F8E0C(actor, 1, k)
    const Step = () => _a.HandoffMark, Next = () => { _a.HandoffMark++; };
    const Sound = id => _w.PlaySound(_a, id);
    const Mode = m => { _a.Move = m; };                                  // 800F8DC8
    // 800F8ED0(actor, sub, mode)
    function Req(sub, mode) {
      _s.Pose = 0; _a.Active = 1;
      _a.PendingSubState = sub; _a.RequestedClip = sub; _a.Anim.Request(sub, mode);
      _a.Flags &= 0xFFFF7FF3;
    }
    // part 1's ci == srcii (+0x14 == +0x0E of +0x1D8): the commit tick and the blend into the clip
    const InBlend = () => { const k = _a.Anim.Key(1); return k ? (k[0] === 0xFFFF || (k[2] & 0x400) !== 0) : _a.Anim.clipFrames === 0; };
    // 800F857C
    function Hurt(dmg) { if (_w.PlayerState === 1 && !_w.GlobalBlockB87C8 && !_w.GlobalBlockA3040) { Sound(0); _w.ResolveDamage(_a, dmg); } }   // 800F857C
    // 800F82F0 push; every body clears partner +0x1CC there (legs unparented) except sub 16, which sets it
    function Pose(f6 = 0, parent = false) { if (_s.Pose === 0) { _s.Pose = 1; _s.F6 = f6; _a.LegsParented = parent; } }

    // ---- decisions
    // 800F9368
    function PickAttack() {
      _s.F2 = 2;
      const r = mod(R80011558(_w), 100);
      Req(r < 10 ? 2 : r < 20 ? 0x10 : r < 60 ? 5 : 0xB, 0x40);       // 20..59 -> 5, 60.. -> 0xB (MIPS 801013D8; were swapped)
    }
    // 800F8F10: once per approach, 25 % within 6000 while not walking
    function Lunge() {
      if (_s.F3 !== 0) return 0;
      _s.F3 = 1;
      if (Dist() > 6000) return 0;
      if (mod(R80011558(_w), 100) > 0x18) return 0;
      if (!In()) return 0;
      return _a.Move !== 0x10 ? Cone(0x71) : 0;
    }
    // 800F9088: route around the wall between it and the player
    function Around() {
      if (_s.F4 === 1) {
        if (Probe(2) !== -1) _s.F4 = Cone(0x38E) ? 2 : 0;
      } else if (_s.F4 === 0) {
        if (Steer() === 0) _s.F4++;
      } else if (_s.F4 === 2) {
        if (AvoidWall(1, 0x38) === -1) _s.F4 = 1;
      }
    }
    // 800FC280: stage 6 - park this body in slot `old`, bring slot `nw` in
    function SlotSwap(nw, old) {
      const o = R16_SLOTS[old], n = R16_SLOTS[nw];
      o[1] = Pos().X; o[2] = Pos().Z; o[3] = _a.Facing; o[4] = _a.Health;
      _a.SpawnId = n[0]; Pos().X = n[1]; Pos().Z = n[2]; _a.Facing = n[3] & 0xfff;
      _a.HandoffMark = 0; _a.Health = n[4];
      const sc = S(_a); [sc.cur, sc.alt] = [sc.alt, sc.cur]; _s = sc.cur; _s.T = 0;
      // 800FC410..C490: part bytes +2.. and the partner's +0x29 cleared, shadow +0xD4 = 1, scales +0x170..178 of both 0
      _a.Restore = 5; _a.ShadowFlagD4 = 1;
      if (_a.Health < 1) { _a.Flags |= 0x8002; _s.F2 = 0x10; Req(0, 2); }
      else { _a.Flags &= 0xFFFF7FFD; _s.F2 = 1; Req(1, 2); }
    }
    // 800F9228: stage 6 routing. 1 when the player is in this body's zone (scratch +10 = F10): zone 0 stream position
    // < 5, 1 4..7, 2 >= 7 with player z <= 0x2AB34, 3 player z > 0x2C04B. Otherwise 800F918C walks it to the zone's
    // waypoint and the approach stops for the tick. Without an area table (StreamPos unset) it passes, as before.
    function Stage6() {
      if (_w.Stage !== 6) return 1;
      if (_a.Health < 1) { _s.F2 = 10; Req(9, 0x10); return 1; }
      const ar = _w.StreamPos, k = _s.F10, z = PP().Z;
      if (ar === undefined) return 1;
      if (k === 0 ? ar < 5 : k === 1 ? ar >= 4 && ar <= 7 : k === 2 ? ar >= 7 && z <= 0x2AB34 : k === 3 ? z > 0x2C04B : false) return 1;
      ToWaypoint(k);
      return 0;
    }
    // 800F918C: steer at waypoint k (800FDAA0 + 28 k, +20 / +24 = R16_SLOTS[k][5..6]) in place of the player: 800F9088
    // (Around), the walk velocity (8006FE90, -26) and the pose pick 800F839C (baked here). k > 3 would read past the
    // table (OPEN: no zone above 3 is written).
    function ToWaypoint(k) {
      const wp = R16_SLOTS[k]; if (!wp) return;
      const p = PP(), x = p.X, z = p.Z;
      p.X = wp[5]; p.Z = wp[6];
      Around(); Vel(-26);
      p.X = x; p.Z = z;
    }
    // 800F9404: the approach
    function Approach() {
      let routed = false;
      if (Step() === 0) { Next(); _s.F4 = 0; }
      if (!Stage6()) return;
      if (!WallBetween()) {
        _s.F4 = 0;
        if (!_w.PlayerAttackable) { Req(0x13, 8); return; }
        if (Dist() < 0x5DD && Cone(0x71)) { if (!In()) return; PickAttack(); return; }
        if (Dist() < 0xBB9 || _a.Move === 0x20) {
          if (_s.F3 === 0 && Lunge()) { _s.F2 = 2; Req(0x11, 0x40); return; }
          if (Dist() < 0xBB9) {
            if (_a.Move === 0x10) {
              if (!NotFaced() && (_w.MoveBits & 1)) {                  // facing it and stepping forward
                _s.F7 = 1;
                const sd = PlayerSide();
                if (sd === 1) { _s.F2 = 2; Req(5, 0x40); } else if (sd === 2) { _s.F2 = 2; Req(0x15, 0x40); }
              }
            } else Mode(0x10);
          }
        } else { _s.F3 = 0; Mode(0x20); }
      } else {
        if (Dist() > 3000 && _a.Move !== 0x20) { _s.F3 = 0; Mode(0x20); }
        Around(); routed = true;
      }
      Vel(_a.Move === 0x20 ? -52 : -26);
      if (!routed) Steer();
    }
    // 800F9708: 15-frame pause after an attack, then another attack or back to the approach
    function AfterAttack() {
      if (Step() === 0) { _s.T = 0xF; Next(); } else if (Step() !== 1) return;
      if (_s.T === 0) {
        if (Dist() < 0x5DD && Cone(0x71)) { if (!In()) Req(0, 0x40); else PickAttack(); }
        else { _s.F2 = 0; _a.HandoffMark = 0; }
      }
      _s.T = s16(_s.T - 1);
    }
    // 800F9810: the lunge (sub 17 on stage 2)
    function LungeBody() {
      Steer();
      const hit = () => { if (Dist() > 0x5DC) return; Hurt(0x19); Req(0, 0x40); };
      switch (Step()) {
        case 0: if (_s.Cnt < 0xC) return; _s.T = -80; Next(); return;
        case 1: Vel(_s.T); if (_s.Cnt < 0xF) return; _s.T = -50; Next(); return;
        case 2: Vel(_s.T); _s.T = s16(_s.T - 0x28); if (_s.T < -0xF9) _s.T = -250;
          if (_s.Cnt > 0x16) Next(); hit(); return;
        case 3: Vel(_s.T); _s.T = s16(_s.T + 0x14); if (_s.Cnt > 0x1C) Next(); hit(); return;
        case 4: if (!End()) return; Next(); Req(0, 0x40); return;
        case 5: Req(0, 0x40); return;
      }
    }
    // 800F9A18: wander after the player is dead
    function Wander() {
      if (Step() === 0) { Next(); _s.F4 = 0; Mode(0x10); }
      Vel(-26); AvoidWall(2, 0x38);
    }
    // 800F9AC4 (stage 0xC) and 800F9C0C (stage 0xD, stage 11 room 4): scripted charges
    function ChargeC() {
      switch (Step()) {
        case 0: if (_s.Cnt < 0x14) return; Mode(0); break;
        case 1: if (!Cone(0x200)) return; Mode(0x10); break;
        case 2: Vel(-250); if (_s.Cnt < 0x1B) return; break;
        case 3: if (!End()) return; break;
        case 4: _s.F2 = 0; Req(0, 0x40); return;
        default: return;
      }
      Next();
    }
    function ChargeD() {
      switch (Step()) {
        case 0: if (_s.Cnt < 0x14) return; Mode(0); break;
        case 1: if (!_s.F8) return; Mode(0x10); break;
        case 2: Pos().Z += 400; if (_s.Cnt < 0x1B) return; break;
        case 3: if (!End()) return; break;
        case 4: _s.F2 = 0; Req(0, 0x40); return;
        default: return;
      }
      Next();
    }
    // 800F9D34 (stage 0xF): run until past the doorway line
    function RunOut() {
      if (Step() === 0) { _s.F3 = 0; Mode(0x20); Next(); }
      if (Step() === 1) {
        const y = (_a.Facing - 0x800) & 0xfff, x = Pos().X;            // game yaw (Facing is game + 0x800)
        if ((y >= 3001 && x >= -1500) || (y < 3000 && x < 1501)) { _a.HandoffMark = 0; _s.F2 = 1; }
      }
      Vel(-52);
    }

    // ---- sub-state bodies (0x800FDEC0)
    const OneShot = (then) => () => {                                   // subs 3, 4, 7
      Pose(); if (InBlend()) return;
      if (Step() === 0) { if (End()) Next(); } else if (Step() === 1) then();
    };
    const back1 = () => { _s.F2 = 1; Req(1, 0x40); };
    function Strike(sndF, hitF, dmg, needView, k, onEnd, sid = 1) {
      if (FrC('qs', sndF)) Sound(sid);
      if (Step() === 0) {
        if (Fr(hitF) && (!needView || In()) && Dist() < 0x7D1) Hurt(dmg);
        if (End(k)) Next();
      } else if (Step() === 1) { if (onEnd) onEnd(); Req(0, 0x40); }
    }
    const Subs = {
      0: () => {                                                        // 800F9E24
        Pose(); if (InBlend()) return;
        switch (_s.F2) {
          case 0: _s.F2 = 1; Req(1, 0x40); break;
          case 2: AfterAttack(); break;
          case 7: Req(0x12, 0x10); break;
          case 8: Req(1, 0x40); break;
          case 10: _s.F2 = 10; Req(9, 0x10); break;
          case 0xC: Req(0x11, 0x40); break;
          case 0xD: Req(0x11, 0x10); break;
          case 0x10: _a.LegsParented = true; _a.Flags |= 0x8002; break;
        }
      },
      1: () => {                                                        // 800F9FB0
        Pose(); if (InBlend()) return;
        if (FrC('qw', 0xE, 0x22)) _w.PlaySoundSet(_a, 3, 8);
        switch (_s.F2) {
          case 0: _s.F2 = 1; Approach(); break;
          case 1: Approach(); break;
          case 8: Wander(); break;
          case 10: _s.F2 = 10; Req(9, 0x10); break;
          case 0xF: RunOut(); break;
        }
      },
      2: () => { Pose(); if (InBlend()) return; Strike(0x1C, 0x1C, 0x28, true, 1); },          // 800FA128
      3: OneShot(back1), 4: OneShot(back1), 7: OneShot(back1),          // 800FA2A4 / 800FA3AC / 800FA688
      5: () => {                                                        // 800FA4B4
        Pose(); if (InBlend()) return;
        if (FrC('q5', 6)) Sound(1);
        if (!_s.F7) {
          if (Step() === 0) { if (Fr(7) && In() && Dist() < 0x7D1) Hurt(0xF); if (End()) Next(); }
          else if (Step() === 1) Req(0, 0x40);
        } else {
          if (Step() === 0) { if (Fr(5) && Dist() < 0x7D1) Hurt(0xF); if (End()) Next(); }
          else if (Step() === 1) { _s.F7 = 0; Req(0, 0x40); }
        }
      },
      8: () => { Pose(); },                                             // 800FA790 (behind the gate: the wobble only)
      9: () => {                                                        // 800FA830
        Pose();
        if (_a.Health > 0) { _s.F2 = 1; Req(1, 0x10); return; }
        if (InBlend()) return;
        if (FrC('q9', 0x3F)) Sound(5);
        const st = Step();
        if (st === 0) { if (_s.Cnt >= 0x2D) { _a.LegsParented = true; Next(); } }
        else if (st === 1) { if (End()) { _a.Active = 0; Next(); } }
        else if (st === 2 && _s.F2 === 10) {
          Mode(0); _a.Flags |= 4; if (_w.Stage !== 6) _a.Flags |= 5; _a.Flags |= 0x8002;
        }
      },
      0xB: () => { Pose(1); if (InBlend()) return; Strike(0x1E, 0x1F, 0x1E, true, 8, null, 2); },   // 800FAA40
      0x10: () => { Pose(0, true); if (InBlend()) return; Strike(7, 8, 0x14, true, 1); },      // 800FABF0
      0x11: () => {                                                     // 800FAD74
        Pose(); if (InBlend()) return;
        if (_s.F2 === 0xC) ChargeC(); else if (_s.F2 === 2) LungeBody(); else if (_s.F2 === 0xD) ChargeD();
      },
      0x12: () => {                                                     // 800FAE88
        Pose(); if (InBlend()) return;
        if (FrC('q12', 0x26)) Sound(6);
        if (Step() === 0) { if (End()) Next(); } else if (Step() === 1) { _s.F2 = 8; Req(0, 0x80); }
      },
      0x13: () => {                                                     // 800FAFC8
        Pose(); if (InBlend()) return;
        if (Step() === 0) { Mode(0); _s.T = 0x1E; Next(); }
        else if (Step() === 1) { _s.T = s16(_s.T - 1); if (_s.T === -1) { Mode(0x10); Req(1, 0x80); } }
      },
      0x15: () => { Pose(); if (InBlend()) return; Strike(6, 5, 0xF, false, 1, () => { _s.F7 = 0; }); },   // 800FB10C
      0x16: () => {                                                     // 800FB750: the scripted entrance
        Pose(); if (InBlend()) return;
        if (_a.Active) { if (_w.Stage === 12) Drop(); else if (_w.Stage === 16) Rise(); }
      },
    };

    // ---- entrances
    // 800F8E70 / 800F8E9C: lower by d (the box y +0x8BC->+0xB0 too); 1 while the box is below 0, else land
    function Lower(d) { _a.ShadowY = (_a.ShadowY | 0) - d; Pos().Y -= d; }
    function Land() { if ((_a.ShadowY | 0) < 0) return 1; Pos().Y = 0; _a.ShadowY = 0; return 0; }
    // the landing bob: T indexes 0x800FDEAC, each byte (lbu: 156, 100, 206, 30, 246) goes to 800A89CC, the player's Y;
    // the last one stays (VM s12_5: 246 held after the bob)
    function Bob() { const i = _s.T; _s.T = s16(i + 1); if (_w.CameraBob) _w.CameraBob(R16_BOB[i]); return (R16_BOB[_s.T] | 0) === 0; }
    // 800FB280: stage 12 room 5, the drop down the shaft (y -4000 at spawn, 300 a frame once 800FBECC sets T)
    function Drop() {
      const st = Step();
      if (st < 0 || st >= 7) return;
      if (st === 0) { if (_s.Cnt !== 31) return; Mode(0); Next(); return; }
      if (st === 5) { if (Bob()) Next(); if (End(2)) { _s.F2 = 1; Req(1, 0x10); } return; }
      if (st === 6) { if (End(2)) { _s.F2 = 1; Req(1, 0x10); } return; }
      if (st === 1) { if (_s.T === 0) return; Next(); }
      if (st <= 2 && Pos().Y >= -3000) {                               // the hole, sound 6/7, sparks, flash
        _w.Sfx(6, 7); if (typeof padRumble === 'function') padRumble(0xff, 0xff, 0x16, 9);   // 800FB280: 800738B0 after the sparks
        _a.Scale0 = false; _a.ShadowFlagD4 = 0; Next();
      }
      if (st <= 3) {
        if (Pos().Y >= -2500) _a.LegsHidden = false;
        if (Pos().Y >= -1500) { Mode(0x10); Next(); }
      }
      const y = Pos().Y + _s.T; Pos().Y = y;
      if (y < 0) return;
      _w.Sfx(6, 6);
      Pos().Y = 0; _s.T = 0; Next();
    }
    // 800FB53C: stage 16 room 10, the rise: under the floor (y 1700) until clip frame 10, up on frames 27-30,
    // then thrown to -1500 and falling 200 a frame to the floor
    function Rise() {
      const st = Step();
      if (st === 0) { _a.ShadowFlagD4 = 1; Pos().Y = 1700; if (_s.Cnt === 10) Next(); }
      else if (st === 1) {
        const k = s16(_s.Cnt - 27);
        if (k === 0) Pos().Y = 1450; else if (k === 1) Pos().Y = 1000; else if (k === 2) Pos().Y = 600; else if (k === 3) Pos().Y = 200;
        else if (k === 4) { _a.ShadowFlagD4 = 0; Pos().Y = 0; Lower(1500); Next(); }
      } else if (st === 2) {
        Lower(-200);
        if (Land() !== 0) return;
        _w.Sfx(6, 3); if (typeof padRumble === 'function') padRumble(0xff, 0xff, 0x16, 9);   // 800FB53C
        _s.T = 0; Next();
      } else if (st === 3) { if (Bob()) Next(); }
      else if (End(2)) { _s.F2 = 0; Req(0, 0xA0); }
    }
    // 800FBC40: stage 2 room 16: gone if bit 114 is already set; else one of five z rows (BIOS rand % 5; the second
    // instance rerolls while it matches the first, at most rand() times), x +-3500 facing in, legs hidden, stage 14
    // until bit 114 (the room script), then stage 15: run in
    function Bc40() {
      let st = _s.F9;
      if (st === 0) {
        if (_w.EventFlag(0x80063750, 114)) { _s.F2 = 0; _s.F8 = 1; return; }
        _a.LegsHidden = true; _s.F9++; st = 1;
      }
      if (st === 1) {
        if (_a.Slot === 0) PickZ = mod(_w.RandBios(), 5);
        else {
          const s2 = PickZ; let n = R80011558(_w);
          while (n !== 0) { const r = mod(_w.RandBios(), 5); n = (n - 1) | 0; PickZ = r; if (r !== s2) break; }
        }
        if (_a.Slot === 0) { Pos().X = 3500; _a.Facing = (1024 + 0x800) & 0xfff; }      // game yaw 1024
        else { Pos().X = -3500; _a.Facing = (3072 + 0x800) & 0xfff; }                   // game yaw 3072
        Pos().Z = R16_Z[PickZ];
        _s.F2 = 14; _s.F9++; st = 2;
      }
      if (st === 2) { if (_w.EventFlag(0x80063750, 114)) { _s.F2 = 15; Req(1, 0x10); _s.F9++; } }
      else if (st === 3) { _a.LegsHidden = false; _s.F8 = 1; }
    }
    // 800FBECC: stage 12 room 5: gone (scale 0, stage 14, sub 22 waiting) until bit 31 of 63730 (3:31) while
    // 800A5CAE != 4; then bit 38 and the drop at 300 a frame. Bit 38 already set: a plain Tyrant.
    function Becc() {
      if (_w.EventFlag(0x80063750, 38)) { _s.F8 = 1; return; }
      const st = _s.F9;
      if (st === 0) { _a.Scale0 = true; _a.ShadowFlagD4 = 1; _a.LegsHidden = true; _s.F2 = 14; _s.F9++; }
      else if (st === 1) { Req(0x16, 0x10); _s.F9++; }
      else if (st === 2) {
        if (_w.EventFlag(0x80063730, 31) && (_w.Global800A5CAE | 0) !== 4) { _w.SetEventFlag(0x80063750, 38); _s.T = 300; _s.F8 = 1; }
        else _s.T = 0;
      }
    }
    // 800FC034: stage 16 room 10: bit 107 set: stand at (2080, -2416). Else sub 22 (the rise) under the scripted
    // camera; at clip frame 30 bit 107, x 2078, game yaw 0. Returns 0 to hold the tick.
    function C034() {
      if (_w.EventFlag(0x80063750, 107)) {
        Pos().X = 2080; Pos().Y = 0; Pos().Z = -2416; _s.F2 = 0; Req(0, 0xA0); _s.F8 = 1; return 0;
      }
      const st = _s.F9;
      if (st === 1) {
        if (_s.Cnt !== 30) return 1;
        _w.SetEventFlag(0x80063750, 107);
        if (_w.ViewHead) _w.ViewHead(0x800);                           // vry 500, vpy 0, super = the head, player yaw 800A89F6 = 2048
        _a.F8B4 = 0;
        Pos().X = 2078; _a.Facing = 0x800;                              // game yaw 0
        _s.F8 = 1; return 1;
      }
      if (st !== 0) return 1;
      _a.F8B4 = 1;
      if (_w.ViewFix) _w.ViewFix([3200, 0, -3000, 0, 1392, 0], -3340, 560);   // 0x800B8400 + GsRVIEW2 vpy / vry / super
      Req(0x16, 0x40); _s.F9++;
      return 0;
    }

    // 800FB85C: the hit handler
    function OnHit() {
      _a.Flags &= ~0x10;
      if (_a.Health < 1 || (_a.SubState === 0x13 && !InBlend()) || !_a.Visible) { _a.DamageQueue = []; return; }
      let part = 0;
      for (const [d, loc] of _a.DamageQueue) {
        _a.Health = s16(_a.Health - d); _s.Acc = s16(_s.Acc + d);
        if (loc === 0 || loc === 2) part |= 1; else if (loc === 1 || loc === 3) part |= 2; else if (loc === 5) part = 3;
      }
      _a.DamageQueue = [];
      if (_a.Health < 1) { _s.F2 = 10; Req(9, 0x10); _w.DropPickup(_a, _a.SpawnId); return; }   // 8008063C(actor, +0x850)
      if (NotFaced()) {
        if (_s.Acc > 299 && mod(R80011558(_w), 100) < 0x19) { Req(7, 0x10); _s.Acc = 0; }
        return;
      }
      if (_s.Acc < 300 || part === 0) return;
      const pick = part === 1 ? 0 : part === 2 ? 1 : (R80011558(_w) >> 2) & 1;
      Req(pick === 0 ? 3 : 4, 0x10);
      _s.Acc = 0;
    }

    // 800FC940: room hooks, keyed on the stage global 800A8A5C and the room global 800B4218
    function Hook() {
      const st = _w.Stage, rm = _w.Room;
      if (st === 2) {                                                   // 800FC1F8
        // room 4 keeps the spawn-list word 800AB82C across the hook (800FE7B8): engine plumbing, nothing to draw
        if (rm === 16) Bc40();
        return 1;
      }
      if (st === 12) { if (rm === 5) Becc(); return 1; }                // 800FC778
      if (st === 16) return rm === 10 ? C034() : 10;                    // 800FC910
      if (st === 6) {                                                   // 800FC510
        let zone, nw, old;
        if ((_s.F10 & 1) === 0) {
          zone = PP().Z > 0x1F798 ? 2 : 0;
          if (_s.F10 === zone) return 1;
          [nw, old] = zone ? [2, 0] : [0, 2];
        } else {
          zone = PP().Z > 0x2620A ? 3 : 1;
          if (_s.F10 === zone) return 1;
          [nw, old] = zone === 1 ? [1, 3] : [3, 1];
        }
        SlotSwap(nw, old);
        return 0;
      }
      if (st === 0xB) {                                                 // 800FC604
        if (rm === 4) {
          if (!_w.EventFlag(0x80063750, 0x47)) {
            _s.F2 = 0xD;
            if (Dist() < 0x1644) { _s.F8 = 1; _w.SetEventFlag(0x80063750, 0x47); }
          } else { _s.F2 = 0; Pos().Z = -0x1318; Req(0, 0x10); _s.F8 = 1; }
        } else if (rm === 7) {
          if (!_w.EventFlag(0x80063750, 0x48)) { _w.SetEventFlag(0x80063750, 0x48); _w.PlaySoundSetSlot(_a, 6, 1, 1); if (typeof padRumble === 'function') padRumble(0xff, 0xff, 0x16, 9); }
          else { Pos().X = 0x540; Pos().Z = -0x584; _a.Facing = 0xC00;   /* game 0x400 + 0x800 (viewer frame) */ _s.F2 = 0; Req(0, 0x10); }
          _s.F8 = 1;
        }
        return 1;
      }
      if (st === 0xF) {                                                 // 800FC7A8
        if (rm === 1) { _s.F8 = 1; if (!_w.EventFlag(0x80063730, 0x1E)) _a.Visible = false; }
        else if (rm === 2) {
          if (_s.F9 === 0) {
            if (!_w.EventFlag(0x80063730, 0x1E)) _a.Visible = false;
            else { Pos().X = -0x770; Pos().Z = -0x22A; _a.Facing = 0x800;   /* game 0 */ _a.Visible = true; _s.F8 = 1; }
            _s.F9++;
          } else if (_s.F9 === 1 && _w.EventFlag(0x80063730, 0x1E)) { _a.Visible = true; _s.F8 = 1; }
        }
        return 1;
      }
      return 1;
    }

    // 800FCDB0 first takes the actor's area +0x856: the first id of the stage's area table (models/stream_areas.json)
    // whose quad holds x, z (800835C8; kept when none does). Out of range (more than 1 from the stream position
    // 0x800A8A04, which follows the player's area): part bytes +2.. and the partner's +0x29 cleared, both scales 0 and
    // +0xD4 = 1 every tick - Restore = 5 here. In range (800FCF94): one restore a tick - the part bytes +2.. and the
    // partner's +0x29, then scale x, y, z (+0x170..178), then the partner's three scales and the shadow +0xD4 = 0 (that
    // last step every tick once all are set). Restore counts the steps left: 5 = bytes, 4..2 = x/y/z, 1 = partner.
    // The +0x354 side table (800B41B8, 12 bytes a row): y = the row's +4 when its +0 is 1 - the floor the room draw found
    // under the actor last frame (r16Floor, after the tick: FloorRow / FloorY); the x / z / +0x1C6 write-back is not kept.
    function Fcdb0() {
      if (_a.FloorRow === 1) _a.Position.Y = _a.FloorY;
      _a.FloorRow = 0;
      const fl = _w.AreaOf ? _w.AreaOf(_a.Position.X, _a.Position.Z) : -1;
      if (fl >= 0) _a.FloorId = fl;
      const p = _w.StreamPos;
      if (p !== undefined && _w.AreaOf && ((_a.FloorId | 0) < p - 1 || (_a.FloorId | 0) > p + 1)) { _a.Restore = 5; _a.ShadowFlagD4 = 1; return; }
      if ((_a.Restore | 0) > 0) _a.Restore--;
      if (_a.Restore === 0) _a.ShadowFlagD4 = 0;
    }

    // 800FD270: the tick
    function Tick(a, w) {
      _a = a; _w = w; _s = S(a).cur;
      if (!_s.Started) {                                                // first frame + 800FD080
        _s.Started = 1; a.LegsParented = true;                          // partner +0x1CC = body coord 1
        if (a.Anim.CurrentClip === 0x11) { _s.F2 = 0xC; Req(0, 0x40); }   // 800FD080: the committed clip +0x85E (the spawn clip), not +0x850
      } else if (_s.F8 || Hook()) {
        _s = S(a).cur;
        if (w.Stage === 5 || w.Stage === 6) Fcdb0();                  // 800FD270: (800A8A5C - 5) < 2
        if (!a.Visible) return;                                         // +0x29 clear: taken as not ticking (see header)
        const total = a.Anim.TotalFrames;
        if (a.Anim.Frame < total) _s.Cnt = 0;
        else { _s.Prev = _s.Cnt; if (_s.Last !== total) _s.Cnt++; _s.Last = total; }
        if (a.Mode === 0) a.Mode = 1;
        else if (a.Mode >= 1 && a.Mode <= 3) { const h = Subs[a.SubState]; if (h) h(); }
        _s.F1E++;
        if (a.Flags & 0x10) { Sound(7); OnHit(); _s.F0C = 1; }
        if (_s.F0C) { if ((w.MoveBits & 0x3F) === 0) { if (w.Global800A1AC8 === 2) w.RegisterAsPlayerTarget(a); } else _s.F0C = 0; }
        // the player dead: 800FD270 puts the player 2000 in front of the actor (8006FE90(+0x1C4, -10) x 200 from its
        // position, 800A89C8..D0) before the roar (F2 7); the port had only the roar
        if (w.PlayerHealth < 1 && _s.F2 !== 7 && _s.F2 !== 8) {
          const d = Polar(a.Facing, -10), P = w.PlayerPosition;
          P.X = a.Position.X + d.X * 200; P.Y = a.Position.Y + d.Y * 200; P.Z = a.Position.Z + d.Z * 200;
          if (w.PlacePlayer) w.PlacePlayer(P.X, P.Y, P.Z);
          _s.F2 = 7; Req(0, 0x40);
        }
        _s.F20++;
      }
      if (a.PendingSubState >= 0) { a.SubState = a.PendingSubState; a.HandoffMark = 0; a.PendingSubState = -1; }
    }
    return {Tick, Scratch: a => S(a).cur, Slots: S};   // Slots: both scratches of a slot (tools/vm/diff16.js seeds them)
  }
  return {makeImage};
})();

// ---- viewer host (shares r21World with rec21.js)
let r16Group = null, r16Image = null, r16RoomT = 0, r16Pos = 0, r16Areas = null, r16Floors = null;
fetch('models/stream_areas.json?v=1791140900').then(r => r.ok ? r.json() : null).then(d => { r16Areas = d; }).catch(() => {});
fetch('models/LOC_6_000-038.floor.json?v=1791964748').then(r => r.ok ? r.json() : null).then(d => { r16Floors = d; }).catch(() => {});
// The floor by drawing (BUGS 21, user 2026-10-18: "Coastline 6/024 and bridge 6/02A: Tyrant drawn as legs only"): the
// game has no floor collision for the streamed Tyrants, it finds their ground inside the room draw. 8006DBB8 arms the
// actor's row of 0x800B41B8 with its offset from each room-OT object (+0x2A clear: the ot 0 section) whose room +0x314
// is the actor's area +0x856, and the HMD drivers of types 0x40049 / 0x4004D (triangles: 80040DFC / 800427EC, set 1
// 8004E084 / 8004F580) and 0x40051 / 0x40055 (quads: 80044AC4 / 80047014, set 1 80051A20 / 8005410C; the 0x800000 bit
// masked) test each polygon in draw order: inside when the y of (p - a) x (b - a) is < 1 on every edge (v0 v1 v2; quads
// v0 v1 v3 v2), and the plane through v0 v1 v2 has n.y != 0; then y = v0.y - (n.x dx + n.z dz) / n.y, the row turns 1 and
// later polygons skip it. 800FCDB0 copies that y into +0x19C the next tick. tools/floor6.py writes each room's ot 0
// floor polygons (local to its coordinate) in draw order. Before, the viewer kept the spawn's y 0, 12000 - 25000 above
// the coast's ground, and the actor stood inside / under the cliff-side meshes (game mode, 6/0 start, k0: y -12997 at
// z 98946 -> -12000 at z 92346; this: -12990 / -12000). Not modelled: 80080400's distance gate (row -1 far away) and
// its parity (each row is tested every other frame, the y held between): here every tick, and also while far.
function r16Floor(st, area, x, z) {
  const F = r16Floors; if (!F || F.stage !== st) return null;
  const r = F.rooms[area]; if (!r) return null;
  const px = x - r.t[0], pz = z - r.t[2];
  for (const P of r.polys) {
    const q = P.length === 9 ? [0, 1, 2] : [0, 1, 3, 2];
    let ok = true;
    for (let i = 0; i < q.length && ok; i++) {
      const a = q[i] * 3, b = q[(i + 1) % q.length] * 3;
      if ((pz - P[a + 2]) * (P[b] - P[a]) - (px - P[a]) * (P[b + 2] - P[a + 2]) >= 1) ok = false;
    }
    if (!ok) continue;
    const ux = P[3] - P[0], uy = P[4] - P[1], uz = P[5] - P[2], wx = P[6] - P[0], wy = P[7] - P[1], wz = P[8] - P[2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    if (ny === 0) continue;
    return P[1] - Math.trunc((nx * (px - P[0]) + nz * (pz - P[2])) / ny);
  }
  return null;
}
// 800835C8: inside area id's convex quad (4 x (x, z), ids first..last) when no edge cross product is > 0
function r16AreaOf(st, x, z) {
  const t = r16Areas && r16Areas[st]; if (!t) return -1;
  for (let id = t.first; id <= t.last; id++) {
    const q = t.quads[id - t.first]; let ok = true;
    for (let k = 0; k < 4 && ok; k++) {
      const x0 = q[2 * k], z0 = q[2 * k + 1], x1 = q[(2 * k + 2) & 7], z1 = q[(2 * k + 3) & 7];
      if ((x1 - x0) * (z - z0) - (x - x0) * (z1 - z0) > 0) ok = false;
    }
    if (ok) return id;
  }
  return -1;
}
const r16Flags = {};   // flags the hooks set this visit, e.g. r16Flags['80063750:114'] = true
// The script's flag banks (table 0x800A32DC): bank n of the flags box ("n:id", bank 4 = the plain number)
const R16_BANKS = [0x800B7B8C, 0x8006357C, 0x800636F0, 0x80063730, 0x80063750, 0x80063770];
// What the room script does around the entrances, measured in the VM from arrival (census arrive, tools/vm):
// lock = frames until 0x800B87D0 clears (8008DA90 when the script ends; the engine moves no actor while it is set:
// 2/16's Tyrants are in sub 1 for 33 frames before x changes); bit/at = the flag the script sets and when
// (2/16 bit 114, from script 0x800F2E04, not decoded: a timed stand-in).
const R16_SCRIPT = {'2:16': {lock: 146, bit: 114, at: 113}, '16:10': {lock: 73}};
function r16World() {
  const w = r21World();
  w.PlayerAttackable = 1;
  w.MoveBits = typeof zg !== 'undefined' ? zg.b6390 : 0;              // 800B6390 (events.js zg)
  // 800FD270's player-dead placement (800A89C8..D0): play mode's player, facing kept (rec21.js RestorePlayer)
  w.PlacePlayer = (x, y, z) => { if (w.RestorePlayer && evPlayer) w.RestorePlayer({x, z, yaw: evPlayer.yaw}); };
  w.EventFlag = (bank, id) => {
    if (r16Flags[bank.toString(16) + ':' + id]) return true;
    const b = R16_BANKS.indexOf(bank >>> 0);
    return b === 4 ? evFlag(id) : b >= 0 && evTok().includes(b + ':' + id);
  };
  w.SetEventFlag = (bank, id) => {   // bank 0x80063750 = the story flags, kept across rooms: the flag box too (BUGS 19)
    r16Flags[bank.toString(16) + ':' + id] = true;
    if ((bank >>> 0) === 0x80063750 && typeof navFlagSet === 'function') navFlagSet(id);
  };
  w.CameraBob = y => { if (typeof play !== 'undefined' && play.on && typeof nav !== 'undefined') { nav.gy = y; navGround(); } };   // 800A89CC (controls.js nav.gy)
  w.ViewFix = (F, vpy, vry) => { if (typeof navViewSet === 'function') navViewSet(F, vpy, vry); };   // 800FC034 (controls.js navViewTick)
  w.ViewHead = yaw => { if (typeof navViewHead === 'function') navViewHead(yaw); };
  w.Global800A5CAE = 0;                                                 // != 4 in play (2053 / 0 measured)
  const sc = R16_SCRIPT[w.Stage + ':' + w.Room];
  w.EventLock = !!(sc && sc.lock && r16RoomT < sc.lock);
  if (r16Areas && r16Areas[w.Stage]) { w.AreaOf = (x, z) => r16AreaOf(w.Stage, x, z); w.StreamPos = r16Pos; }
  return w;
}
// The legs: TAIRANT (MIMe HMD 0x72) is the partner actor that 800FCB34 loads beside the body. Its pose comes
// from the 800F82F0 / 800F839C / 800F8160 key ring, which export_tyrant.py bakes per body clip and speed
// into tyrant_data.js (clip 1 twice: child mode 0x10 walk and 0x20 run). The legs follow the clip and
// frame the body is showing. 800FCB34 loads TAIRANTB (0x76) instead in stage 16 room 10 (baked, with clip 22).
const r16LegCache = {};
function r16Legs(v, b) {
  const G = r16LegsMesh(v.meta.id === 'OBJ_17', b);
  if (G) { v.o.add(G.mesh); v.postPose = r16LegsPost; }
  return G;
}
// The legs are posed right after the body (events.js actorPose -> postPose), from the coordinate 1 the body is drawn
// with. They used to be posed inside r16Tick, before evAnimLate stepped the body, from the raw baked frame: one frame
// behind the body, and apart from it during every blend-in (recClip's xb) and blend (user, 2026-10-04: "the legs
// ... are glitching sometimes"). Game mode draws the game's own legs (gamevm.js gvmAtt).
// No AI state (the AI tick below does not run during a scene, with no player, or before the first tick): the stand-in is
// the partner as 800FCB34 loads it - a copy of the template 0x800B45E0 with +0x1CC = 0 (not parented; VM
// tools/vm/legsdorm.js 11/7), scale 1, not planted - on the clip and frame the body shows. During a scene the script
// drives the body (actorSet), so the legs take its clip there too, with the AI's own leg state.
function r16LegsPost(v) {
  if (gameDrives() || evDormant(v)) return;                          // asleep: r16LegsAttach holds them
  const A = v.r16;
  if (A && !evSeq) { r16PoseLegs(v, A); return; }
  r16PoseLegs(v, {Anim: {CurrentClip: v.clip ? v.clip.clip : -1}, Move: A ? A.Move : 0x10, LegsHidden: !!(A && A.LegsHidden),
    Restore: A ? A.Restore : 0, LegsParented: !!(A && A.LegsParented), planted: !!(A && A.planted)});
}
// 800FCB34 (the record's init, at spawn) loads the legs with 8007747C: a copy of the template 0x800B45E0 on the second
// draw list 0x800A8B60, its own +0x29 = 1, so the game draws them whether the body is awake or not. VM
// tools/vm/legsdorm.js 11/7 (dormant k0 at -1740,0,6956): list 2 holds them from the arrival, at position 0,0,0 with
// their own coordinate as super (+0x1CC 0) - the world origin, unrotated - since 800FBB08 runs only while the body's
// coordinates are built, which a dormant body (+0x29 = 0, 800807B4 / 8006D874) never has. WAKE=1 (op 0x33's write):
// the next frame they sit on body coord 1 (+0x1CC = it, -1740,-1220,6956), the frame after at its translation facing
// body yaw + 0x400 (+0x1CC 0). So: a dormant spawn's legs stand at the origin until it wakes; one put back to sleep
// keeps them where they were last placed. The viewer attached legs only inside r16Tick's AI pass, which returns during
// a scene, with no player and skips dormant actors (user, 2026-10-05: "no feet again?" - 11/7's Tyrant, which entry 3
// wakes at scene frame 2, had none). OPEN: the parked legs' MIMe shape (the key ring 800F82F0 does not run while the
// body sleeps): frame 0 of the clip-0 bake is shown.
function r16LegsAttach() {
  for (const v of evActors) {
    if (!v.e || !v.o || (v.e.behaviour !== 0x16 && v.e.behaviour !== 0x17)) continue;
    if (!v.r16legs) { const rm = v.rm || {}; v.r16legs = r16Legs(v, rm.stage === 16 && rm.room === 10); }
    const G = v.r16legs; if (!G) continue;
    const m = G.mesh, home = v.o.parent;
    if (!evDormant(v)) {
      G.woke = true;
      if (m.parent !== v.o) { v.o.add(m); m.position.set(0, 0, 0); m.quaternion.identity(); m.scale.set(1, 1, 1); }
    } else if (G.woke) {
      if (m.parent === v.o && home) home.attach(m);                   // put back to sleep: they stay where they were
    } else if (home) {
      if (m.parent !== home) { home.add(m); m.position.set(0, 0, 0); m.quaternion.identity(); m.scale.set(1, 1, 1); }
      const d = G.L.d, j = Math.max(0, d.clips.findIndex(c => c.clip === 0)), c = d.clips[j];
      if (G.parked !== j) {
        G.parked = j;
        const cd = G.L.clips[j] || (G.L.clips[j] = {LV: b64(c.LV, Int16Array)});
        pose(m, [[1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]], cd.LV.subarray(0, d.nlverts * 3), () => 0);
        r16LegsLight(G, [1, 0, 0, 0, 1, 0, 0, 0, 1], v);
      }
      m.visible = true;
    }
  }
}
function r16LegsMesh(coat, b) {        // coat: record 0x17's body (OBJ_17); b: TAIRANTB. Also game mode's (gamevm.js gvmAtt)
  const key = !coat ? '0x16 + TAIRANT 0x72' : b ? '0x17 + TAIRANTB 0x76 (stage 16 room 10)' : '0x17 + TAIRANT 0x72';
  const d = window.TYRANT && TYRANT[key]; if (!d || typeof makeMesh !== 'function') return null;
  const L = r16LegCache[key] || (r16LegCache[key] = {d, tex: textureFrom(d.tex), clips: {}});
  const mesh = makeMesh(d.legs, L.tex, d.tex.w, d.tex.h);
  mesh.userData.tyKey = key;                                           // tyrantmod.js: the variant, and its drawn pose
  mesh.material = new THREE.MeshBasicMaterial({map: L.tex, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide});
  return {mesh, L, basic: mesh.material};
}
// The legs are drawn the way the body is (user, 2026-10-04: "tyrants legs are lit separately from body": they were
// unlit, texel x 1, beside a GTE-lit body). Every TAIRANT / TAIRANTB face is a lit primitive with colour code 0x80, so
// each corner gets the GTE's NCCS colour (events.js actorGteLight: 0.25 + 0.376 x the three lights, x code / 128)
// from its world normal, R (the legs' rotation in game axes, 9 floats, rows) x the posed normal. With enhanced
// lighting (fps.js envLightTick, not the game) they follow the body: Lambert, colour 1, the body's probe colour and
// normals rule, and they join its shadow mask (owner.shExtra, fps.js envShadow). They also take the body's
// ordering-table layer (catalog_view.js otlActors: stencil and draw order): with otlSweep's plain actor mark
// (stencil 0) a room-OT face pulled forward by its OT step could cover the feet where it cannot cover the body.
// OPEN: the partner's own +0x8B4 / +0x320 are not read; the body's layer is assumed.
const R16_OTL = ['stencilWrite', 'stencilWriteMask', 'stencilFuncMask', 'stencilFail', 'stencilZFail', 'stencilZPass', 'stencilRef', 'stencilFunc', 'transparent', 'blending'];
function r16LegsLight(G, R, owner) {
  const m = G.mesh, g = m.geometry, N = g.attributes.normal.array, col = g.attributes.color.array, C = m.userData.part.corners;
  const flat = !!(owner && owner.light === 'flat');
  if (flat) {
    if (!G.lam) {
      G.lam = new THREE.MeshLambertMaterial({map: G.L.tex, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide});
      if (typeof envMixPatch === 'function') envMixPatch(G.lam);
    }
    if (!g.attributes.gcol) g.setAttribute('gcol', new THREE.BufferAttribute(new Float32Array(col.length), 3));
    m.material = G.lam;
    col.fill(1);
    const e = owner.envCol; if (e) G.lam.color.setRGB(e[0], e[1], e[2]);
  } else m.material = G.basic;
  // the game's light: the vertex colours, or with enhanced lighting crossfading (the death, fps.js envMixPatch) gcol
  if (!flat || owner.gmix) {
    const out = flat ? g.attributes.gcol.array : col, bk = owner && owner.amb;
    for (let i = 0; i < C.length; i++) {
      const nx = N[i * 3], ny = N[i * 3 + 1], nz = N[i * 3 + 2];
      const wx = R[0] * nx + R[1] * ny + R[2] * nz, wy = R[3] * nx + R[4] * ny + R[5] * nz, wz = R[6] * nx + R[7] * ny + R[8] * nz;
      let s = 0;
      for (const L of GTE_L) s += Math.max(0, L[0] * wx + L[1] * wy + L[2] * wz);
      const k = 0.376 * s, c = C[i];
      for (let j = 0; j < 3; j++) out[i * 3 + j] = Math.min(255, Math.floor(c[5 + j] * ((bk ? bk[j] : 0.25) + k))) / 128;
    }
    if (flat) g.attributes.gcol.needsUpdate = true;
  }
  if (flat) { if (typeof envSmoothNormals === 'function' && envOpt('envSmooth')) envSmoothNormals(g); else g.computeVertexNormals(); }
  g.attributes.color.needsUpdate = true;
  const om = owner && owner.mesh, OM = om && om.material, M = m.material;
  if (OM && OM.userData.otlA !== undefined) {
    if (M.userData.otlA !== OM.userData.otlA || M.stencilRef !== OM.stencilRef || M.stencilFunc !== OM.stencilFunc) {
      for (const k of R16_OTL) M[k] = OM[k];
      M.userData.otl = 1; M.userData.otlA = OM.userData.otlA; M.needsUpdate = true;
    }
    m.renderOrder = om.renderOrder; m.onBeforeRender = om.onBeforeRender; m.userData.otlActor = true;
  }
  if (owner) owner.shExtra = m;
}
// 800FBB08 (actor +0x894, runs while the body's coords are built): when the legs are not parented
// (partner +0x1CC == 0) they go to body coord 1's world translation as last computed, x/z only while
// scratch+6 is clear (sub 11 plants them), and face body yaw + scratch+0x24 (cleared every tick) + 0x400,
// upright. Parented, they sit on coord 1 itself. The MIMe shape (LV) is the bake's for the same clip.
const r16V = new THREE.Vector3();
function r16PoseLegs(v, A) {
  const G = v.r16legs; if (!G) return;
  const d = G.L.d, clip = A.Anim.CurrentClip;
  const i = d.clips.findIndex(c => c.clip === clip && (clip !== 1 || (c.speed === 32) === (A.Move === 0x20)));
  const j = i >= 0 ? i : d.clips.findIndex(c => c.clip === clip);
  // ticks the body has been stopped (Move 0), counted while the legs are still hidden too (the hold starts at Cnt 31)
  if (j >= 0 && d.clips[j].holdLV && A.Move === 0) { if (G.holdTick !== GCLK.ticks) { G.holdTick = GCLK.ticks; G.held = (G.held | 0) + 1; } }
  else G.held = 0;
  if (j < 0 || !v.W || A.LegsHidden || (A.Restore | 0) >= 1) { G.mesh.visible = false; return; }   // LegsHidden / Restore: partner scale 0
  G.mesh.visible = true;
  const c = d.clips[j], cd = G.L.clips[j] || (G.L.clips[j] = {LV: b64(c.LV, Int16Array), HV: c.holdLV ? b64(c.holdLV, Int16Array) : null});
  const f = Math.min(v.f | 0, c.frames - 1), nv = d.nlverts;
  // 12/5's drop (tools/legs22.py): while 800FB280 has the body stopped (Move 0) the requests go on, so the shape
  // walks the bake's stopped ticks by ticks held, then stays on the last (steady: channel 5 alone)
  let LV = cd.LV.subarray(f * nv * 3, (f + 1) * nv * 3);
  if (cd.HV && G.held > 0) {
    const h = Math.min(G.held, c.hold) - 1;
    LV = cd.HV.subarray(h * nv * 3, (h + 1) * nv * 3);
  }
  const W1 = Array.from(actorCoordMat(v, 1));                         // coordinate 1 as the body draws it
  // "as last computed": the previous tick's coordinate 1, however often the body is posed within a tick
  if (G.tick !== GCLK.ticks) { G.tick = GCLK.ticks; G.prevT = G.curT; }
  G.curT = W1.slice(9, 12);
  let M;
  if (A.LegsParented) M = W1;
  else {
    const t = G.prevT || W1.slice(9, 12);
    r16V.set(t[0], t[1], t[2]);
    v.o.updateMatrixWorld(); v.o.localToWorld(r16V);
    if (A.planted && G.world) { r16V.x = G.world.x; r16V.z = G.world.z; }
    G.world = r16V.clone();
    v.o.worldToLocal(r16V);
    M = [0, 0, 1, 0, 1, 0, -1, 0, 0, r16V.x, r16V.y, r16V.z];      // RotY(0x400)
  }
  pose(G.mesh, [M], LV, () => 0);
  const cs = Math.cos(v.o.rotation.y), sn = Math.sin(v.o.rotation.y);   // the body's world turn, as actorGteLight
  r16LegsLight(G, [cs, 0, sn, 0, 1, 0, -sn, 0, cs], v);
}
function r16Hit(v, dmg, loc = 5) { const A = v.r16; if (!A) return false; A.DamageQueue.push([dmg, loc]); A.Flags |= 0x10; return false; }
function r16Tick() {
  if (gameDrives() || typeof evActors === 'undefined') return;
  r16LegsAttach();
  if (!evGroup || evSeq || !evPlayer || typeof r21World !== 'function') return;
  if (r16Group !== evGroup) {
    r16Group = evGroup; r16Image = R16.makeImage(); r16RoomT = 0; for (const k in r16Flags) delete r16Flags[k];
    const rm = evData && evData.rooms && evData.rooms[0] || {};                  // the arrival's position (gvmworker selPosDefault)
    r16Pos = rm.stage === 5 ? 2 : rm.stage === 1 && rm.room >= 1 && rm.room <= 4 ? [0, 12, 17, 18, 19][rm.room] : 0;
  }
  let slot = 0;
  const w = r16World();
  const sc = R16_SCRIPT[w.Stage + ':' + w.Room];
  if (sc && sc.bit && r16RoomT === sc.at) w.SetEventFlag(0x80063750, sc.bit);
  r16RoomT++;
  for (const v of evActors) {
    if (!v.e || (v.e.behaviour !== 0x16 && v.e.behaviour !== 0x17) || evDormant(v)) continue;   // 8008E440 maps 0x17 to 0x16
    if (!v.r16) {
      v.r16 = r1cActor(v, slot);
      const hp = w.Stage === 6 ? 1000 : R16_STAT[2];                  // 800FCB34: stage 6 slots hold 1000
      Object.assign(v.r16, {Health: hp, Move: 0x10, Active: 1, ShadowY: 0, ShadowFlagD4: 0, Restore: 0, FloorId: 0});
      v.r16.Position.Y = v.e.y | 0;                                    // 12/5 spawns at -4000 (the shaft)
      if (v.php !== undefined) { v.php = hp; v.phpMax = hp; }
      if (!v.r16legs) v.r16legs = r16Legs(v, w.Stage === 16 && w.Room === 10);
    }
    slot++;
  }
  for (const v of evActors) {
    const A = v.r16; if (!A || evDormant(v)) continue;
    // dead: the AI stops, but the legs (800FBB08, run while the body's coords are built) follow the body's death clip
    // to its end. Skipping them left the legs standing while the body fell (BACKLOG 25). They are posed with the body
    // (r16LegsPost), which evAnimLate keeps stepping.
    if (A.dead) continue;
    const an = A.Anim;
    // 800F8DC8 mode 0 stops every track (the drop's clip holds at frame 32 in the VM); byte 0 of the actor (Active) clear
    // skips object 0, the GsSEQ packet, in 8006D874's sort (the death's end, 800FA998 sb zero,0(s0)): the pose holds too
    if (A.Move !== 0 && A.Active !== 0) an.clipFrames++;
    v.animStop = A.Move === 0 || A.Active === 0;
    // 800807B4 runs 8007FDEC (+0x868) every frame, after 8007FFA4 and whatever +0x85C is; only the AI waits
    // (fork VM s12_12r: the commit-wait frame f72 read 5948, the viewer kept f71's 5992)
    if (r1cCommitWait(an)) { A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an); continue; }   // 8007FFA4: +0x85C 1 -> 2, no AI tick
    if (an.ChangePending) {
      an.CurrentClip = an.pending; an.Off = A.Flag862 | 0; A.Flag862 = 0; an.Mode = an.spawn ? 0 : an.pendingMode || 0x80; an.ChangePending = false;   // Key(): keys_m[mode]
      an.srcKey = Math.max(an.clipFrames, 1); an.clipFrames = 0;
      recClip(v, an);                                                   // restart + mode / 16 blend-in (rec1c.js)
      const c = v.meta.clips.find(k => k.frames && k.clip === an.CurrentClip);
      an.length = c ? c.frames : 1;
    }
    if (r1cHold(v, A)) { A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an); continue; }   // mode <= 1: the commit frame has no AI tick (+0x85C = 3); 8007FDEC still runs
    A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an);   // 8007FDEC (events.js)
    r16Image.Tick(A, w);
    v.animStop = A.Move === 0 || A.Active === 0;                       // this tick's mode 0 / byte 0 holds the next drawn frame
    if (!w.EventLock) {
      A.Flags = bodyClip(v, A.Velocity, A.Flags, A.Position.X, A.Position.Z);   // 80081F10 (bodyclip.js)
      const st = navSlide(A.Position.X, A.Position.Z, A.Velocity.X, A.Velocity.Z);
      A.Position.X = st.x; A.Position.Z = st.z;
    }
    A.Velocity = {X: 0, Y: 0, Z: 0};
    if (w.Stage === 6) {                                                // the room draw 8006DBB8 after the tick (r16Floor)
      const y = r16Floor(6, A.FloorId | 0, A.Position.X, A.Position.Z);
      if (y !== null) { A.FloorRow = 1; A.FloorY = y; }
    }
    v.o.position.x = A.Position.X; v.o.position.y = A.Position.Y; v.o.position.z = A.Position.Z;
    v.o.rotation.y = ((A.Facing + 2048) & 0xfff) * Math.PI / 2048;
    v.o.visible = A.Visible && !A.Scale0 && (A.Restore | 0) < 2 && !(A.Flags & 0x8000 && A.SubState === 0);   // Scale0 / Restore: +0x170..178 scale 0
    if (v.php !== undefined) v.php = A.Health;
    A.planted = r16Image.Scratch(A).F6 === 1;
    if (A.SubState === 9 && (A.Flags & 4)) { A.dead = true; v.dead = true; }
  }
  for (const v of evActors) { const A = v.r16; if (!A || evDormant(v)) continue; A.Flags = r1cInView(A); }   // 80080400 after the move (rec1c.js r1cInView)
  // 80091CF8: the stream position moves to the player's area when it changes (VM 6/0: 0 -> 1 the frame after the
  // 0x16 first ticked, so the actors see it a tick late)
  if (w.AreaOf) { const id = w.AreaOf(w.PlayerPosition.X, w.PlayerPosition.Z); if (id >= 0) r16Pos = id; }
}
gameEvery(r16Tick);
