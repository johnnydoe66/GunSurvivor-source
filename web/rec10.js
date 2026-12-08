// ENEMPROG records 0x10 / 0x11 - the floor, wall and ceiling crawler (ROOM_C_3E0: two on the ceiling).
//
// Translated function by function from decomp/enemprog/enem10.c (load base 0x800F8000,
// re-decomp/records/enemprog_10.bin); every routine keeps its address as its name. Notes:
// re-decomp/notes/enemies/10.md. Everything runs in the GAME frame: Pose = +0x1C4 pitch, +0x1C6 yaw,
// +0x1C8 roll (u16), Position/Velocity = +0x198 / +0x87C (Y negative up), and 80083164 is
// RotMatrixYZX (M = Ry*Rz*Rx, libgte component matrices; VM-checked) applied to (0, 0, len). The model is drawn
// with the same matrix (three.js Euler order 'YZX' is the same product) - an assumption: the draw
// matrix is built by the engine and was not read.
// Read from the MIPS where Ghidra was wrong or silent:
//  - 800F8798 (zig-zag) computes the sideways vector into a stack local and never uses it: it only
//    flips the +0x2A counter and clamps Y on a wall. The creature does NOT weave.
//  - 800F8684 tests scratch bit 0x20 (the init stage condition), not actor flag 0x20.
//  - 800F9658 re-aligns YAW (+0x1C6) to a 0x200 multiple, not roll.
//  - 80080BC0(a, sub, clip) always sets the sub and skips the clip request when it is already +0x85E;
//    80080B60 / BC0 write blend mode 0x180, C2C / C54 take it as an argument. Both clear flags 0x800C
//    (C2C only 0xC).
//  - Actor flag 8 (clip end) is 8007FE5C: key[ti + 2] of part 800A2B78[type] (= 1 for 0x10/0x11) is a
//    control word, part rframe < 0x15, no request pending - trace bits 0 and 4.
//  - Flag 0x20 is 8007FCFC's wall collision (8007D290 slid the step); the velocity is zeroed every frame.
// Stat block +0x840: 0x800FD938 (0x10) [-50, -128, 210, 240, 270, 300, 15, ...], 0x800FDA2C (0x11)
// [-50, -128, 350, 400, 450, 500, 20, ...]: gait 0 / gait 1 speeds, the hp roll, slot 6 = melee damage.
// Sounds: the game's own calls through the world's PlaySound (sound.js sndFoe). Effects: the dust (Effect2) and the roar's
// sprite (Effect9, not drawn); the hit's own effect (800F9B48, kind 4 at the struck part) and 80081E94 are not modelled.
// The hit walks the struck parts' states as 800F9918 does (head 2: a kill; limbs 3 / 4: lost). The chooser's wake
// globals 800635D0 (a shot this frame: zAiming) and 800B4058 (zg.b4058) come from play mode. The init room conditions
// are modelled (r10Tick; 0x800A8A5C = stage, 0x800B4218 = room). tools/vm/diff10.js checks it tick by tick.
const R10_STAT = {0x10: [-50, -128, 210, 240, 270, 300, 15], 0x11: [-50, -128, 350, 400, 450, 500, 20]};

const R10 = (() => {
  const s16 = v => (v << 16) >> 16, u16 = v => v & 0xffff;
  const V = (X, Y, Z) => ({X, Y, Z});
  const TW = Math.PI * 2 / 4096;
  const W8 = [20, 40, 60, 80];                                          // 0x800FDB94
  const TURN = [0x28, 0x24, 0x20, 0x1c, 0x18, 0x14, 0x10, 0x0c, 0x08, 0x06];   // 8007FB08
  const newScratch = () => ({Seg: 0, H: 0, D: 0, C: 0, W: 0, T: 0, Side: 0, SideYaw: 0, TT: 0, TR: 0, B: 0,
    X26: 0, SP: 0, ZZ: 0, A: V(0, 0, 0), Bv: V(0, 0, 0)});

  // 80083164: RotMatrixYZX(pose) . (0, 0, len)
  function Rot(p, L) {
    // M = Ry * Rz * Rx: libgte RotMatrixYZX (8002B62C writes m10 = sin z, m00 = cz cy, m20 = -cz sy), its third column;
    // len enters as the short len << 8 (it wraps beyond +-127) and the GTE result is >> 8 rounded. Checked in the VM
    // (scratchpad rotcheck.js: 7 poses, e.g. pitch 0xFC00 yaw 0xC00 -> (0, len, 0)). The port had Rx * Rz * Ry, right
    // only at pitch = roll = 0: a wall climbed at yaw +-0x400 walked sideways (rec 0x0D in 3/16) and ceiling walkers
    // went mirrored in x.
    // Integer form (events.js evRotv2, VM-exact: fork tools/vm/rotv.js), was float sin/cos + Math.round.
    const r = evRotv2(p.P, p.Yw, p.R, L); return V(r.X, r.Y, r.Z);
  }
  // 8006FE90 with a pure yaw: RotMatrix . (0, 0, len)
  const Yaw = (y, L) => { const r = evRotv(0, y, L); return V(r.X, 0, r.Z); };   // events.js evRotv (was float + Math.round)
  const Side = (a, b, x, z) => (Math.imul(b.Z - a.Z, x - a.X) - Math.imul(b.X - a.X, z - a.Z)) | 0;   // 8007C740
  const isqrt = v => sqrt0(v);                                          // 8002AB6C SquareRoot0 (events.js)

  function makeImage() {
    const slots = [];
    let _a = null, _w = null, _s = null;
    const S = a => slots[a.Slot] || (slots[a.Slot] = newScratch());
    const Pos = () => _a.Position, PP = () => _w.PlayerPosition, Pose = () => _a.Pose;
    const Rnd = () => Math.imul(_w.Rand(), _w.FrameCounter | 0);        // 80011558 (callers take the low byte)
    const Rb = () => Rnd() & 0xff;
    const Dist = () => _a.DistanceToPlayer;                             // 8007FDE0
    const Stat = n => _a.Stat[n];                                       // 800832D0
    const Clip = () => _a.Anim.CurrentClip;                             // +0x85E
    const Step = () => _a.HandoffMark, SetStep = n => { _a.HandoffMark = n; }, Next = () => { _a.HandoffMark++; };
    const Turning = () => (_s.B & 0xc000) !== 0;
    const End = () => (_a.Flags & 8) !== 0;
    const Frame = () => _a.Anim.Frame, Total = () => _a.Anim.TotalFrames;   // part 1 +0x16 ti / +0x14 ci
    const Ceil = () => (_a.Flags & 0x200) !== 0;
    function Flat() {                                                   // the inlined flat-orientation test on the u32 at +0x1C4
      const P = Pose().P, Y = Pose().Yw;
      if ((P & 0x400) === 0 && (Y & 0x400) !== 0) return true;
      const p = P & 0xfff, y = Y & 0xfff;
      return (p === 0 || p === 0x800) && (y === 0 || y === 0x800);
    }
    // the four animation setters
    function C2C(clip, mode) { _a.Anim.Request(clip, mode); _a.Flags &= ~0xC; }                         // 80080C2C
    function C54(sub, clip, mode) { _a.PendingSubState = sub; _a.Anim.Request(clip, mode); _a.Flags &= 0xFFFF7FF3; }   // 80080C54
    function B60(clip) { _a.Anim.Request(clip & 0x7fff, clip & 0x8000 ? 1 : 0x180); _a.Flags &= 0xFFFF7FF3; }   // 80080B60
    function BC0(sub, clip) {                                           // 80080BC0
      _a.PendingSubState = sub;
      if (Clip() === clip) return;
      B60(clip);
    }
    const Stop = () => { _a.Velocity = V(0, 0, 0); };
    const Reset = () => { _s.T = 0; _s.W = 0; _s.C = 0; _s.B &= 0x3fff; };

    // ---- geometry
    function Cross1(p, q) {                                             // 800F8FFC: list 1, entered from the front
      const L = _w.Walls || [];
      for (let i = 0; i < L.length; i++) {
        const [x1, z1, x2, z2] = L[i];
        const i6 = (Math.imul(z2 - z1, p.X - x1) - Math.imul(x2 - x1, p.Z - z1)) | 0;
        const s3 = i6 > 0 ? 1 : -1;
        const s8 = ((Math.imul(z2 - z1, q.X - x1) - Math.imul(x2 - x1, q.Z - z1)) | 0) < 1 ? -1 : 1;
        const dz = q.Z - p.Z, dx = q.X - p.X;
        const s4 = ((Math.imul(dz, x1 - p.X) - Math.imul(dx, z1 - p.Z)) | 0) < 1 ? -1 : 1;
        const s9 = ((Math.imul(dz, x2 - p.X) - Math.imul(dx, z2 - p.Z)) | 0) < 1 ? -1 : 1;
        if (s3 * s8 < 0 && s4 * s9 < 0 && i6 < 1) return i;
      }
      return -1;
    }
    function CrossB(p, q) {                                             // 800F91A4: list 2 (800B63E4), either side
      const L = _w.Sight || [];
      for (let i = 0; i < L.length; i++) {
        const [x1, z1, x2, z2] = L[i];
        const a1 = (Math.imul(z2 - z1, p.X - x1) - Math.imul(x2 - x1, p.Z - z1)) | 0;
        const a2 = (Math.imul(z2 - z1, q.X - x1) - Math.imul(x2 - x1, q.Z - z1)) | 0;
        const dz = q.Z - p.Z, dx = q.X - p.X;
        const b1 = (Math.imul(dz, x1 - p.X) - Math.imul(dx, z1 - p.Z)) | 0;
        const b2 = (Math.imul(dz, x2 - p.X) - Math.imul(dx, z2 - p.Z)) | 0;
        if (Math.imul(a1, a2) < 0 && Math.imul(b1, b2) < 0) return i;
      }
      return -1;
    }
    function Sweep(p, v) {                                              // 800F841C / 800F820C: list 2 crossings of a step
      const L = _w.Sight || [];
      const sx = p.X, sz = p.Z, ex = (p.X + v.X) | 0, ez = (p.Z + v.Z) | 0;
      let n = 0;
      for (let i = 0; i < L.length; i++) {
        const [x1, z1, x2, z2] = L[i];
        const i9 = (ez - z1) | 0;
        if (Math.abs(i9) >= 0xea61) continue;
        const i4 = z2 - z1, i3 = x2 - x1;
        const u8 = (Math.imul(ez - sz, x1 - sx) - Math.imul(ex - sx, z1 - sz)) | 0;
        const u2 = (Math.imul(i4, ex - x1) - Math.imul(i3, i9)) | 0;
        const u6 = (Math.imul(ez - sz, x2 - sx) - Math.imul(ex - sx, z2 - sz)) | 0;
        if (u2 < 0) continue;
        const u1 = (Math.imul(i4, sx - x1) - Math.imul(i3, sz - z1)) | 0;
        if (((u8 < 0) !== (u6 < 0) || u8 === 0 || u6 === 0) &&
            ((u2 < 0) !== (u1 < 0) || u2 === 0 || u1 === 0) && ((u8 + u6 + u2 + u1) | 0) !== 0) n++;   // 800F8078 counts it
        if (n > 1) return n;
      }
      return n;
    }
    function Probe() {                                                  // 800F9398: 2000 ahead against list 2 -> its height
      const d = Rot(Pose(), -100), p = Pos();
      const i = CrossB(p, V(d.X * 20 + p.X, 0, d.Z * 20 + p.Z));
      _s.Seg = i;
      if (i < 0) return 0;
      _s.D = wallLine(p.X, p.Z, _w.Sight[i]);               // 800F9334 (8007C53C)
      _s.H = _w.SightH[i] | 0;                                          // 800F9310
      return _s.H;
    }
    function Walk() {                                                   // 800F948C
      _a.Velocity = Rot(Pose(), _a.Gait);
      const p = Pos(), v = _a.Velocity;
      const i = CrossB(p, V(p.X + v.X, p.Y + v.Y, p.Z + v.Z));
      if (i > -1) Stop();
      return i > -1;
    }
    function AlignYaw() {                                               // 800F9524
      const y0 = Pose().Yw, seg = _s.Seg, h = _s.H;
      const miss = () => Probe() > -1 || seg !== _s.Seg;
      Pose().Yw = y0 & 0xc00;
      if (miss()) { Pose().Yw = (y0 + 0x400) & 0xc00;
        if (miss()) { Pose().Yw = (y0 - 0x400) & 0xc00;
          if (miss()) Pose().Yw = 0xffff; } }
      const r = s16(Pose().Yw);
      _s.Seg = seg; _s.H = h; Pose().Yw = y0;
      return r;
    }
    function Cone(k) {                                                  // 800F9D3C: player inside yaw +-k*11
      let y = Pose().Yw;
      if (!Ceil()) { if ((Pose().P & 0xfff) === 0x800 && (Pose().R & 0xfff) === 0x800) y = y - 0x800; }
      else if (Pose().P & 0x800) y = y - 0x800;
      y = s16(y + k * 0xb);
      const p = Pos(), a = Yaw(y, 100);
      y = s16(y - k * 0x16);
      const b = Yaw(y, 100);
      return Side(p, V(a.X + p.X, 0, a.Z + p.Z), PP().X, PP().Z) > 0 && Side(p, V(b.X + p.X, 0, b.Z + p.Z), PP().X, PP().Z) < 0 ? 1 : 0;
    }
    const PlayerSide = () => { const d = Rot(Pose(), -100), p = Pos(); return Side(p, V(d.X + p.X, 0, d.Z + p.Z), PP().X, PP().Z); };   // 800F9CB4
    const Ahead = d => { const v = Rot(Pose(), -d), p = Pos(); return Cross1(p, V(v.X * 20 + p.X, 0, v.Z * 20 + p.Z)); };   // 800F9EC4
    const WallDist = i => i < 0 ? 0 : wallLine(Pos().X, Pos().Z, _w.Walls[i]);   // 800F9C58 (a -1 index never decides)

    // ---- turning
    function Turn() {                                                   // 800F8D08 (yaw) / 800F8E20 (roll on a wall)
      const k = (Pose().P & 0x400) ? 'R' : 'Yw', p = Pose();
      if (_s.B & 0x8000) {
        _s.TR = s16(_s.TR - 0x20);
        if (_s.TR < 0) { p[k] &= 0xe00; _s.B &= 0x7fff; } else p[k] = u16(p[k] + 0x20);
      }
      if (_s.B & 0x4000) {
        _s.TR = s16(_s.TR - 0x20);
        if (_s.TR < 0) { p[k] &= 0xe00; _s.B &= 0xbfff; } else p[k] = u16(p[k] - 0x20);
      }
    }
    function RandomRoll() {                                             // 800F8F38
      const b = Rb();
      if (b < 0x67) { _s.B |= 0x4000; _s.TR = 0x400; _s.TT = s16(Pose().R - 0x400); }
      else if (b < 0xcd) { _s.B |= 0x8000; _s.TR = 0x400; _s.TT = s16(Pose().R + 0x400); }
      else { _s.B |= 0x8000; _s.TR = 0x800; _s.TT = s16(Pose().R + 0x800); }
    }
    function Choose(k) {                                                // the jump tables 0x800F8004 (yaw) / 0x800F801C (roll)
      const r = Rb(); let i = 0;
      while (i < 4 && r > Math.trunc(W8[i] * 0x33 / 0x14)) i++;
      if (i === 0) { _s.T = (Rnd() & 3) + 0x96; Next(); return; }
      const cur = Pose()[k];
      if (i < 3) { _s.B |= 0x4000; _s.TR = i << 9; _s.TT = s16(cur - (i << 9)); }
      else { _s.B |= 0x8000; _s.TR = (i - 2) << 9; _s.TT = s16(cur + ((i - 2) << 9)); }
    }
    function Realign() {                                                // 800F9658(actor, 0): yaw to a 0x200 multiple
      const y = Pose().Yw, u6 = y & 0xee0;
      Pose().Yw = u6;
      const d = s16((y & 0xe00) - u6);
      _s.TR = d;
      if (Math.abs(d) > 0x1f) {
        if (d < 0) _s.B |= 0x4000; else if (d >= 1) _s.B |= 0x8000;
        _s.TR = Math.abs(s16(_s.TR));
        return 0;
      }
      _s.B &= 0x3fff; return 1;
    }
    function RollToPlayer() {                                           // 800F9718
      const r0 = s16(Pose().R), p = Pos(), q = PP();
      const d = () => { const v = Rot(Pose(), -100); const x = q.X - (p.X + v.X), z = q.Z - (p.Z + v.Z); return isqrt(x * x + z * z); };
      const dA = d(); Pose().R = u16(r0 + 0x800); const dB = d(); Pose().R = u16(r0);
      const u7 = r0 & 0xfff;
      if (dA < dB) {
        if (u7 === 0x400 || u7 === 0xc00) { _s.TR = 0x800; _s.B &= 0x3fff; }
        else { const i5 = s16((r0 & 0x800) - (u7 - 0x400)); _s.TR = i5; _s.B |= i5 < 0 ? 0x4000 : 0x8000; }
      } else {
        if (u7 === 0x400 || u7 === 0xc00) { _s.TR = 0x800; _s.B |= 0x8000; }
        else { const i5 = s16((r0 & 0x800) - (u7 - 0xc00)); _s.TR = i5; _s.B |= i5 >= 0 ? 0x8000 : 0x4000; }
      }
      _s.TR &= 0xfff;
    }

    // ---- movement
    function Steer() {                                                  // 8007FB08
      const v = _a.Velocity = Rot(Pose(), _a.Gait), p = Pos();
      const dx = s16(PP().X - p.X), dz = s16(PP().Z - p.Z);
      let m = Math.imul(isqrt(v.X * v.X + v.Z * v.Z), isqrt(dx * dx + dz * dz));
      if (m === 0) m = 1;
      const c = Math.trunc((Math.imul((Math.imul(v.X, dx) + Math.imul(v.Z, dz)) | 0, 0x1000)) / m);
      if (c >= 0x1001) return;
      const k = (c * 10) >> 12;
      let t = k >= 1 && k <= 9 ? TURN[k] : 0x28;
      if (Side(p, V(p.X + v.X, 0, p.Z + v.Z), PP().X, PP().Z) < 1) t = -t;
      Pose().Yw = (Pose().Yw + t) & 0xfff;
    }
    function ZigZag() {                                                 // 800F8798: the side vector is discarded
      const p = Pos(), onWall = p.Y !== 0 && !Ceil();
      if (onWall) {
        const y = (p.Y + _a.Velocity.Y) | 0;
        if (y < -599) { const top = _s.H + 600; if (top > y) { p.Y = top; _a.Velocity.Y = 0; } }
        else { p.Y = -600; _a.Velocity.Y = 0; }
      }
      const u = u16(_s.ZZ + 1);
      const ok = (u & 0x7fff) < (p.Y === 0 ? 0x11 : 0x41);
      _s.ZZ = ok ? u : ((u ^ 0x8000) & 0x8000);
    }
    function Follow() {                                                 // 800F9F74: wall follow without sight of the player
      if (_s.Side === 0) {
        let side = 0;
        const i2 = Ahead(100);
        if (!(i2 === -1 && Cone(0x28))) {
          const y = Pose().Yw;
          Pose().Yw = (y + 0x400) & 0xfff; const i3 = Ahead(100);
          Pose().Yw = (Pose().Yw - 0x800) & 0xfff; const i4 = Ahead(100);
          Pose().Yw = y;
          const i5 = PlayerSide();
          side = -1;
          if (i5 < 0) { if (i4 === -1) side = 2; }
          else if (i3 === -1) side = 1;
          if (side < 0) {
            if (i2 === i3 && i2 !== -1) side = 2;
            else if (i2 === i4 && i2 !== -1) side = 1;
            else {
              let dist = true;
              if (i3 !== -1 && i4 === -1 && i5 < 0) { side = 2; dist = false; }
              else if (i3 === -1) {
                if (i4 !== -1 && i5 >= 0) { side = 1; dist = false; }
                else if (i4 === -1) { side = i5 >= 0 ? 1 : 2; dist = false; }
              }
              if (dist) {
                side = 0;
                if (WallDist(i2) < 500) { if (i5 < 0) { if (i2 !== -1) side = 2; } else if (i2 !== -1) side = 1; }
              }
            }
          }
        }
        _s.Side = side;
        if (side === 1) { const u = Pose().Yw & 0xfff; Pose().Yw = u + 0x1000; _s.SideYaw = u + 0x1400; }
        else if (side === 2) { const u = Pose().Yw & 0xfff; Pose().Yw = u + 0x1000; _s.SideYaw = u + 0xc00; }
      }
      if (_s.Side === 0) { _a.Velocity = Rot(Pose(), _a.Gait); return; }
      Pose().Yw = u16(Pose().Yw + (_s.Side === 1 ? 0x16 : -0x16));
      if (Ahead(100) === -1) { Pose().Yw &= 0xfff; _s.Side = 0; }
    }

    // ---- decisions
    function Chooser() {                                                // 800F8AE0
      if (!(_s.B & 0x100)) {
        if (!(_a.Flags & 0x10)) {
          if ((!_w.Near1 || Dist() > 8000) && (-0x51 < _w.Near2 || Dist() > 8000)) {
            let go = false;
            _s.C++;
            if (_s.C > 0x95) { _s.C = 0; if (Rb() < 0x7f) go = true; }
            if (!go && !(_a.Flags & 0x40)) return;
          }
        } else if (Rb() > 0x7e) {
          _s.C = 0; _s.B = (_s.B & 0xfdff) | 0xc400;
          BC0(0x12, Clip()); return;
        }
      }
      _s.C = 0; _s.B = (_s.B & 0x3cff) | 0x400;
      if (Pos().Y < 0) { BC0(0x11, Clip()); _s.B &= 0xd7ff; return; }
      BC0(0x10, Clip());
    }
    function LoseInterest() {                                           // 800F8C80
      const c = _s.C + 1;
      if (c < 600) { _s.C = c; return; }
      if (Dist() > 3000) { _s.C = 0; _s.B |= 0x200; _a.Gait = Stat(0); }
    }
    function Attack() {                                                 // 800F8684
      if (!(_a.Flags & 0x40) || !Cone(0x28)) return;
      if (!(_s.B & 0x2000)) {
        if (!(_s.B & 0x20) && Dist() < 0x1771) { if (Clip() === 1 || Clip() !== 3) C54(0x12, 2, 2); else BC0(0x12, 3); }
      } else if (Dist() < 0x3e9) BC0(0x13, (Clip() === 1 || Clip() !== 3) ? 6 : 4);
    }
    function Drop() {                                                   // 800F853C
      let sub;
      if (!(_s.B & 0x40)) {
        if (Dist() > 4000) { _s.B &= 0xf7ff; return; }
        if (_s.B & 0x800) return;
        _s.B |= 0x800;
        if (Rb() > 0x4b) return;
        if (Ceil()) return C54(0xe, 0, 4);
        if (Flat()) return;
        sub = 0xf;
      } else {
        _s.B &= 0xffbf;
        if (Ceil()) return C54(0xe, 0, 4);
        sub = 0x19;
      }
      C54(sub, Clip(), 4);
    }
    function Block() {                                                  // 800F84AC
      if (Sweep(Pos(), _a.Velocity) === 0) return;
      Stop(); _s.B |= 0x40; Drop(); _a.Mode = 4;
    }
    function Hurt() {                                                   // 8008566C(a, 6, 0) + 80084D44
      if (_w.PlayerState === 1 && !_w.GlobalBlockA3040) _w.ResolveDamage(_a, Stat(6));
    }

    // ---- climb motion shared by subs 3/6/8/10/12 (steps 1-2)
    function ClimbMotion(dy, useB, clampY) {
      if (Frame() > 0xb3) {
        if (_a.Turn354 < 0x400) { Pose().P = u16(Pose().P - 99); _a.Turn354 += 99; }
        else Pose().P = u16(_s.SP - 0x400);
      }
      const p = Pos();
      if (!(_a.Flags & 8)) {
        if (Frame() > 0xb3 && _s.T < 0x19) {
          if (useB) { p.X += _s.Bv.X; p.Y += _s.Bv.Y; p.Z += _s.Bv.Z; } else p.Y += dy;
          _s.T++;
        }
        if (Frame() <= 0xb6) { p.X += _s.A.X * 4; if (useB) p.Y += _s.A.Y * 4; p.Z += _s.A.Z * 4; }
      } else { C2C(1, 4); Next(); }
      if (clampY && p.Y > 0) p.Y = 0;
    }
    function ClimbWait() { if (Frame() <= Total()) return false; Next(); return true; }   // step 1: ti past ci
    const Down = (p, len) => Rot({P: u16(p.P - 0x400), Yw: p.Yw, R: p.R}, len);

    // ---- sub-state bodies (0x800FDC14)
    const Body = [];
    Body[0] = () => { if (Dist() < 0x1f41) { BC0(1, 1); _s.C = 0; _s.W = 0; } };          // 800FA250
    Body[1] = () => {                                                   // 800FA2CC floor / ceiling wander
      if (Step() === 0) {
        if (Turning()) return;
        if (!(_a.Flags & 0x20)) {
          if (Walk() || ++_s.W > 0x3b) { _s.W = 0; Choose('Yw'); }
        } else if (_a.Type === 0x10 && Rb() < 0x7f && Probe() < 0 && _s.H < -0xb9f) BC0(Ceil() ? 9 : 2, Clip());
        else RandomRoll();
      } else if (Step() === 1) { if (--_s.T === 0) SetStep(0); }
    };
    function Align(then, none) {                                        // 800FA58C / 800FB77C
      if (Step() === 1) { if (Turning()) return; if (then === 3) _a.Flags |= 0x8000; BC0(then, Clip()); return; }
      if (Step() !== 0) return;
      _s.B &= 0x3fff;
      const t = AlignYaw(); _s.TT = t;
      if (t < 0) return BC0(none, Clip());
      const u = Pose().Yw & 0xfff;
      if (u < t) { _s.TR = s16(t - u); _s.B |= 0x8000; } else if (u > t) { _s.TR = s16(u - t); _s.B |= 0x4000; }
      SetStep(1);
    }
    Body[2] = () => Align(3, 1);
    function Mount(dy, after, clear200) {                               // 800FA6DC (floor->wall) / 800FB8C0 (ceiling->wall)
      if (Step() === 0) {
        _s.T = 0;
        if (Probe() >= 0) { SetStep(4); return; }                       // no handler for step 4: it idles
        C2C(10, 4); _a.Turn354 = 0;
        _s.A = Rot(Pose(), -Math.trunc(_s.D / 0x30)); _s.SP = Pose().P; Next(); return;
      }
      if (Step() === 3) {
        if (clear200) _a.Flags &= 0xfffffdff;
        Reset(); _s.X26 = 0; BC0(after, Clip()); return;
      }
      if (Step() === 1 && !ClimbWait()) return;
      if (Step() === 2) ClimbMotion(dy, false, false);
    }
    Body[3] = () => Mount(-0x18, 4, false);
    Body[4] = () => {                                                   // 800FA988 wall wander
      if (Step() === 1) { if (--_s.T === 0) SetStep(0); return; }
      if (Step() !== 0 || Turning()) return;
      _a.Velocity = Rot(Pose(), _a.Gait);
      const vy = _a.Velocity.Y, p = Pos();
      if (vy !== 0) {
        if (vy < 0) { if (_s.H + 600 < p.Y) return; }
        else if (p.Y < -599) return;
        Stop();
        const top = vy < 0 ? _s.H + 600 : -600;
        if (Rb() < 0x7f || (vy > 0 && (_s.B & 0x80))) { p.Y = top; Reset(); }
        else { if (!Flat()) return RandomRoll(); p.Y = top; Reset(); }
        BC0(vy < 0 ? 5 : 7, Clip()); return;
      }
      if (!(_a.Flags & 0x20)) {
        if (_s.B & 0x80) return;
        if (!Walk() && ++_s.W < 0x3c) return;
        Stop(); _s.W = 0;
        if (Flat()) return;
        Choose('R'); return;
      }
      Stop();
      if (Probe() < 0) { Reset(); BC0(0xb, Clip()); return; }
      RandomRoll();
    };
    function RollPrep(target, then) {                                   // 800FAEA4 / 800FB2E4
      if (Step() === 1) { if (!Turning()) BC0(then, Clip()); return; }
      if (Step() !== 0) return;
      _s.B &= 0x3fff;
      const t = target(); _s.TT = t;
      if (t < 0) { SetStep(2); return; }
      const u = Pose().R & 0xfff;
      if (u < t) { _s.TR = s16(t - u); _s.B |= 0x8000; } else if (u > t) { _s.TR = s16(u - t); _s.B |= 0x4000; }
      SetStep(1);
    }
    Body[5] = () => RollPrep(() => (Pose().P & 0xfff) === 0x400 ? 0x800 : 0, 6);   // 800F9620
    function Transfer(setCeil, bLen, onEnd) {                           // 800FAFE0 / 800FB420 / 800FBBBC
      if (Step() === 0) {
        _s.T = 0;
        if (setCeil) _a.Flags |= 0x200;
        C2C(10, 4); _a.Turn354 = 0;
        _s.A = Rot(Pose(), -16);
        _s.Bv = Down(Pose(), bLen());
        _s.SP = Pose().P; Next(); return;
      }
      if (Step() === 3) { onEnd(); return; }
      if (Step() === 1 && !ClimbWait()) return;
      if (Step() === 2) ClimbMotion(0, true, !setCeil);
    }
    Body[6] = () => Transfer(true, () => -Math.trunc(_s.D / 0x19), () => { Reset(); BC0(1, Clip()); });
    Body[7] = () => RollPrep(() => (Pose().P & 0xfff) !== 0x400 ? 0x800 : 0, 8);   // 800F963C
    Body[8] = () => Transfer(false, () => -Math.trunc(_s.D / 0x19), () => {
      _a.Flags &= 0xffff7dff;
      const b = _s.B; _s.T = 0; _s.W = 0; _s.C = 0; _s.B = b & 0x3fff;
      if (!(b & 0x80)) BC0(1, Clip()); else { _s.B = b & 0x3f7f; BC0(0x10, Clip()); } });
    Body[9] = () => Align(10, 1);
    Body[10] = () => Mount(0x18, 4, true);
    Body[11] = () => BC0(0xc, Clip());
    Body[12] = () => {                                                  // 800FBBBC: its A uses dist/48, B a fixed -24
      if (Step() === 0) {
        _s.T = 0; C2C(10, 4); _a.Turn354 = 0;
        _s.A = Rot(Pose(), -Math.trunc(_s.D / 0x30));
        _s.Bv = Down(Pose(), -0x18);
        _s.SP = Pose().P; Next(); return;
      }
      if (Step() === 3) { const sub = (_s.B & 0x400) ? 0x15 : 4; _s.B &= 0x3fff; _s.T = 0; _s.W = 0; _s.C = 0; BC0(sub, Clip()); return; }
      if (Step() === 1 && !ClimbWait()) return;
      if (Step() === 2) ClimbMotion(0, true, true);
    };
    Body[13] = () => {                                                  // 800FBEF0
      if (Step() === 0) { Realign(); Next(); }
      else if (Step() === 1) { Turn(); if (!Turning()) BC0(1, 1); }
    };
    Body[14] = () => {                                                  // 800FBF8C drop from the ceiling
      const p = Pos();
      if (Step() === 0) { _s.W = 0x50; _s.TR = 0x800; _s.TT = (Pose().R + 0x800) & 0xfff; Next(); return; }
      if (Step() === 1) {
        const y = (p.Y + _s.W) | 0;
        if (y < 0) {
          p.Y = y; _s.W += Math.trunc(_s.W / 2);
          if (s16(_s.TR - 0x100) < 0) return;
          _s.TR = s16(_s.TR - 0x100); Pose().R = u16(Pose().R + 0x100); return;
        }
        p.Y = 0; Pose().R = _s.TT; C2C(5, 4); Next(); return;
      }
      if (Step() === 2 && End()) { _a.Flags &= 0xffff7dff; _s.B &= 0x3fff; C54(0x10, 1, 2); }
    };
    Body[15] = () => {                                                  // 800FC0FC head down on a wall
      if (Step() === 2) return BC0(4, Clip());
      if (Step() === 1) { Turn(); if (Turning()) return; Next(); return; }
      if (Step() !== 0) return;
      _s.B = (_s.B & 0x3fff) | 0x80;
      Pose().R &= 0xee0;
      const a = Rot({P: Pose().P, Yw: Pose().Yw, R: 0}, -0x20), b = Rot({P: Pose().P, Yw: Pose().Yw, R: 0x800}, -0x20);
      if (b.Y < a.Y) { _s.TT = 0; _s.TR = Math.abs(s16(Pose().R & 0xfff)); _s.B |= 0x4000; }
      else if (b.Y <= a.Y) { _s.B &= 0xff7f; SetStep(2); return; }
      else {
        _s.TT = 0x800;
        const u = u16((Pose().R & 0xfff) - 0x800);
        _s.TR = s16(u);
        _s.B |= s16(u) < 0 ? 0x4000 : (Pose().R & 0xfff) < 0x801 ? 0x8000 : 0x4000;
        _s.TR = Math.abs(s16(_s.TR));
      }
      Next();
    };
    Body[16] = () => {                                                  // 800FC3B4 floor chase
      const s = Step();
      if (s === 0) {
        const skip = Rb() < 0x7f;                                       // 50 %: no start clip
        _s.B = Rb() < 0x4c ? (_s.B | 0x2000) : (_s.B & 0xdfff);         // 30 %: melee style
        if (!skip) B60(2);
        SetStep(skip ? 1 : 2); _a.Gait = Stat(1); return;
      }
      if (s === 2) { if (End()) { C2C(3, 4); SetStep(3); } return; }
      if (s === 1) {
        if (Cross1(Pos(), PP()) < 0) {
          if (_s.B & 0x1000) _s.ZZ = 0;
          _s.B &= 0xefff; Steer(); ZigZag();
        } else { _s.B |= 0x1000; Follow(); }
      } else if (s === 3) {
        if (Cross1(Pos(), PP()) < 0) Steer(); else Follow();
      } else return;
      Attack();
    };
    Body[17] = () => { if (Step() === 0) BC0(Ceil() ? 0x14 : 0x15, Clip()); };   // 800FC5E4
    Body[18] = () => {                                                  // 800FC65C roar
      const s = Step();
      if (s === 0) { if (Clip() !== 2) { SetStep(1); return; } if (End()) { C2C(3, 2); SetStep(1); } return; }
      if (s === 1) { Fx9(); _w.PlaySound(_a, 3); _s.T = 0; B60(1); SetStep(2); return; }
      if (s !== 2 || ++_s.T < 0xf) return;
      let sub, clip = 1;
      if (Pos().Y < 0) {
        if (!Ceil()) { if (!(_s.B & 0x200)) sub = 0x15; else { _s.B &= 0xfbff; sub = 4; } }
        else if (_s.B & 0x200) { _s.B &= 0xfbff; sub = 0xd; clip = Clip(); } else sub = 0x14;
      } else if (_s.B & 0x200) { _s.B &= 0xfbff; sub = 0xd; clip = Clip(); } else sub = 0x10;
      BC0(sub, clip);
    };
    Body[19] = () => {                                                  // 800FC848 melee
      const s = Step();
      if (s === 0) { if (Clip() === 4) { if (End()) { B60(6); SetStep(1); } } else SetStep(1); return; }
      if (s === 1) {
        if (!End()) return;
        if ((_a.Flags & 0x40) && Cone(0x28) && Dist() < 0x3e9) Hurt();
        _s.T = 0; SetStep(2); return;
      }
      if (s === 2 && ++_s.T > 0xe) {
        _a.Gait = Stat(0);
        if (!(_s.B & 0x200)) BC0(0x10, 1); else { _s.B &= 0xfbff; BC0(0xd, Clip()); }
      }
    };
    Body[20] = () => { if (Step() === 0) { Steer(); ZigZag(); Attack(); } };   // 800FCA78 ceiling chase
    Body[21] = () => {                                                  // 800FCB3C wall chase
      const s = Step();
      if (s === 0) { if (Flat()) { SetStep(2); return; } RollToPlayer(); Next(); return; }
      if (s === 1) { Turn(); if (Turning()) return; Next(); return; }
      if (s > 3) return;
      if (_a.Flags & 0x20) { _s.B |= 0x200; _a.Gait = Stat(0); return; }
      _a.Velocity = Rot(Pose(), _a.Gait);                               // 800F8510
      if (!Flat()) ZigZag();
      Attack();
    };
    Body[23] = () => {                                                  // 800FCCDC death on the floor
      if (Step() === 0) { _w.DropPickup(_a); _a.Flags |= 0x10006; Next(); Fx2(3); }
      else if (Step() === 1 && End()) { _a.Flags |= 1; Next(); }
    };
    Body[24] = () => {                                                  // 800FCE60 death off the floor
      const p = Pos();
      if (Step() === 0) {
        _s.W = 0x80;
        if (!Ceil()) { const d = Down(Pose(), _a.Gait); _s.C = d.X << 3; _s.T = d.Z << 3; } else { _s.C = 0; _s.T = 0; }
        Next(); return;
      }
      if (Step() === 1) {
        const y = (p.Y + _s.W) | 0;
        if (y < -300) { p.Y = y; _s.W += Math.trunc(_s.W / 2); p.X += _s.C; p.Z += _s.T; return; }
        // 800FD05C: byte 0 = 0 (Active, the model's animation clock; nothing in 0x10 sets it again): the corpse holds
        p.Y = -300; Pose().P = 0x800; Pose().R = 0; _a.Active = 0; _a.Flags |= 0x10000; Next(); Fx2(3); return;
      }
      if (Step() === 2) { _w.DropPickup(_a); _a.Flags = (_a.Flags & 0xffff7fff) | 3; Next(); }
    };
    Body[25] = () => {                                                  // 800FD11C fall off a wall
      const p = Pos();
      if (Step() === 0) { _s.W = 0x80; const d = Down(Pose(), _a.Gait); _s.C = d.X << 3; _s.T = d.Z << 3; Next(); return; }
      if (Step() === 1) {
        const y = (p.Y + _s.W) | 0;
        if (y < 0) { p.Y = y; _s.W += Math.trunc(_s.W / 2); p.X += _s.C; p.Z += _s.T; return; }
        p.Y = 0; Pose().P = 0; Pose().R = 0; Next(); Fx2(3); C2C(5, 4); return;
      }
      if (Step() === 2 && End()) { _a.Flags &= 0xffff7dff; _s.B &= 0x3fff; C54(0x10, 1, 2); }
    };

    // ---- prologues (0x800FDBAC); the "sound" prologues play 80081010(actor, 2) every 16 frames
    // 8009980C(actor, mode, 0, 0, 2) = 80099AA8, the dust: rooms 4/11 and 16/0 only (fxscr.js dust), none in retail
    const Fx2 = mode => { if (_w.Effect2) _w.Effect2(_a, mode); };
    // 8009980C(actor, 0, 0, 0, 9) = 8009B0E8 (the roar, sub 18 step 1): a sprite (template 0x800A73EC, abr 1) at node +0x16C
    // + 0xF0. VM s12_12: once per roar, before sound 3. Not drawn in the viewer (OPEN); the hook is the call itself.
    const Fx9 = () => { if (_w.Effect9) _w.Effect9(_a); };
    const Pro = [];
    const SndTick = () => { if (sndCueFc(_w.FrameCounter, 15)) _w.PlaySound(_a, 2); };   // 0x800635A0 & 15, cued ahead (sound.js)
    Pro[0] = Chooser;
    Pro[3] = Pro[6] = Pro[8] = Pro[10] = Pro[12] = SndTick;            // 800FA6AC / FAFB0 / FB3F0 / FB890 / FBB8C
    Pro[1] = () => { Turn(); Chooser(); };                              // 800FA2A0
    Pro[2] = Pro[9] = Pro[11] = Turn;                                   // 800FA56C / FB75C / FBB48
    Pro[4] = () => { Turn(); Chooser(); };                              // 800FA95C (roll)
    Pro[5] = Pro[7] = Turn;                                             // 800FAE84 / FB2C4 (roll)
    Pro[16] = () => {                                                   // 800FC328
      SndTick(); LoseInterest();
      if (Step() < 4 && Step() > 0 && (_s.B & 0x200)) { _s.B &= 0xfbff; BC0(0xd, Clip()); }
    };
    Pro[18] = Pro[19] = LoseInterest;                                   // 800FC63C / FC828
    Pro[20] = () => {                                                   // 800FC9F0
      SndTick(); LoseInterest(); Drop();
      if (Step() === 0 && (_s.B & 0x200)) { _s.B &= 0xfbff; BC0(0xd, Clip()); }
    };
    Pro[21] = () => {                                                   // 800FCAC0
      SndTick(); LoseInterest(); Drop();
      if (_s.B & 0x200) { _s.B &= 0xfbff; BC0(4, 1); }
    };

    // 800F9B48 / 800F9918: the hit
    function OnHit() {
      _w.PlaySound(_a, 1);                                              // 800FD69C, before 800F9B48
      _a.Flags &= ~0x10;
      let alive = true;
      // 800F9918: per queued hit [damage +0x330, part +0x326], the part's state +0x39A (list from +0x392, stride 0x5C):
      // 2 (the head): hp - d < 1, d > 99 or (hp < 200 and a rand byte > 0xB1) -> 800A05B8(slot, 5), hp = -1 (a kill);
      // 3 / 4 (the limbs): d > 99 or (800F8030: two limbs left, and a rand byte > 0x98) -> 800A05C8(slot, 6, 14 /
      // 10, 18); it returns 0 and the part's state goes to -1. Both are stubs in retail (jr ra; v0 = 0): nothing drawn.
      const ps = _a.PartStates || [];
      for (const [d, part] of _a.DamageQueue) {
        const st = ps[part | 0];
        if (st === 2) { if (_a.Health - d < 1 || d > 99 || (_a.Health < 200 && Rb() > 0xb1)) _a.Health = -1; }
        else if (st === 3 || st === 4) { if (d > 99 || (ps.filter(v => v === 3 || v === 4).length > 1 && Rb() > 0x98)) ps[part | 0] = -1; }
        _a.Health = s16(_a.Health - d);
        if (_a.Health < 1) {
          _a.Mode = 3;
          if (Pos().Y === 0) C54(0x17, 8, 2); else C54(0x18, 0, 2);
          alive = false; break;
        }
      }
      if (alive) _s.B |= 0x40;
      _a.DamageQueue = [];
      if (_w.RegisterAsPlayerTarget) _w.RegisterAsPlayerTarget(_a);   // 800FD69C: 800809D8 after 800F9B48, killing hit too
    }

    // Part 1 ci == srcii: the commit tick and the whole blend in, from the key trace (keys_m[mode]). It lasts much longer
    // than the commit tick: a 0x180 request (B60) holds for up to 24 ticks, and clip 2 at mode 2 has more such ticks
    // further on. The port used to test the commit tick only, so the crawler slid while the game holds it.
    // tools/vm/keycheck.js s12_12: the traces equal the game's ci/ti on all 543 ticks; tools/vm/pmove.js: 0 moves while ci == srcii.
    const InBlend = () => { const k = _a.Anim.Key(1); return k ? (k[0] === 0xFFFF || (k[2] & 0x400) !== 0) : _a.Anim.clipFrames === 0; };
    // 800FD69C: the tick
    function Tick(a, w) {
      _a = a; _w = w; _s = S(a);
      if (a.Mode === 0) a.Mode = 1;
      const pro = Pro[a.SubState], body = Body[a.SubState];
      if (a.Mode === 1) {                                               // 800FD300
        const y0 = Pose().Yw;
        if (pro) pro();
        if (a.PendingSubState < 0 && body) body();
        if ((a.Velocity.X || a.Velocity.Y || a.Velocity.Z || Pose().Yw !== y0) && !(a.Flags & 0x200)) Fx2(2);
        if (InBlend() || Clip() === 0) { a.Velocity.X = 0; a.Velocity.Z = 0; }   // part 1 ci == srcii
      } else if (a.Mode === 2 || a.Mode === 3) {                        // 800FD424 / 800FD4B0
        if (pro) pro();
        if (body) body();
        if (a.Mode === 2 && InBlend()) { a.Velocity.X = 0; a.Velocity.Z = 0; }
      }
      if (a.Flags & 0x10) OnHit();
      a.ShadowY = a.Position.Y | 0;                                     // 800FD520: shadow +0xB0 = +0x19C every tick
      Block();                                                          // 800F84AC: sets mode 4, which is empty (0x800FD518)
                                                                        // and nothing restores it - the crawler freezes
      if (a.PendingSubState >= 0) { a.SubState = a.PendingSubState; a.HandoffMark = 0; a.PendingSubState = -1; }   // 8007FF80
    }
    return {Tick, Scratch: S, Rot};
  }
  return {makeImage, Rot};
})();

// ---- viewer host (shares r21World with rec21.js)
let r10Group = null, r10Image = null;
function r10Hit(v, dmg, h) { const A = v.r10; if (!A) return false; A.DamageQueue.push([dmg, h && h.part !== undefined ? h.part : 0]); A.Flags |= 0x10; return false; }   // h: play.js's struck part
function r10Tick() {
  if (gameDrives() || typeof evActors === 'undefined' || !evGroup || evSeq || !evPlayer || typeof r21World !== 'function') return;
  if (r10Group !== evGroup) { r10Group = evGroup; r10Image = R10.makeImage(); }
  let slot = 0;
  for (const v of evActors) {
    if (!v.e || (v.e.behaviour !== 0x10 && v.e.behaviour !== 0x11) || evDormant(v)) continue;
    if (!v.r10) {
      const st = R10_STAT[v.e.behaviour];
      const A = v.r10 = r1cActor(v, slot);
      const f16 = ((v.e.f16 | 0) << 16) >> 16, hp = st[2 + (f16 < 4 ? Math.max(f16, 0) : gameRand() & 3)];   // f16 < 4 is a fixed tier                    // 800832D0(actor, 2): one of the four hp tiers
      Object.assign(A, {Type: v.e.behaviour, Active: 1, Stat: st, Gait: st[0], Health: hp, Turn354: 0,
        Pose: {P: 0, Yw: v.e.yaw & 0xfff, R: 0}});
      A.Position = {X: v.e.x | 0, Y: v.e.y | 0, Z: v.e.z | 0};
      if (A.Position.Y < 0) { A.Pose.P = 0x800; A.Flags |= 0x8200; }  // 800FD530: spawned off the floor = on the ceiling
      // 800FD530's room conditions on scratch +0x24 (fork port10.js; 0x800A8A5C = stage, 0x800B4218 = room, measured in 10 VM
      // states): stage 0 room 5 -> 0x20, stage 3 room 7 odd slot -> |= 0x20. Bit 0x20 keeps 800F8684 from roaring (sub 18):
      // fork VM s0_5r the ceiling crawler chases past 6000 without it. OPEN: A.Slot is the host's count, not the game's +0x314.
      const ev0 = v.rm || (typeof evData !== 'undefined' && evData && evData.rooms && evData.rooms[0]), sc = r10Image.Scratch(A);   // the actor's room (an events file can hold several)
      const stg = ev0 ? ev0.stage | 0 : -1, rmn = ev0 ? ev0.room | 0 : -1;
      if (stg === 0 && rmn === 5) sc.B = 0x20;
      if (stg === 3 && rmn === 7 && (A.Slot & 1)) sc.B |= 0x20;
      v.baseY = v.o.position.y - A.Position.Y;
      const tbl = typeof playPartsFor === 'function' ? playPartsFor(v) : null;   // +0x39A per part: the table's state & 0x7FFF (8006FFFC)
      A.PartStates = tbl ? tbl.parts.map(p => ((p.state & 0x7fff) << 16) >> 16) : [1, 2, 3, 4];
      if (v.php !== undefined) { v.php = hp; v.phpMax = hp; }
    }
    slot++;
  }
  const w = r21World();
  w.Sight = typeof nav !== 'undefined' ? nav.sight : [];
  w.SightH = typeof nav !== 'undefined' ? nav.sightH || [] : [];
  w.Near1 = typeof zAiming === 'function' && zAiming() ? 1 : 0;      // 800635D0: a shot this frame (events.js)
  w.Near2 = typeof zg !== 'undefined' ? zg.b4058 : 0;               // 800B4058: the walk speed, below -0x50 running
  if (!w.DropPickup) w.DropPickup = () => {};
  for (const v of evActors) {
    const A = v.r10; if (!A || evDormant(v) || A.dead) continue;
    const an = A.Anim;
    if (A.Active !== 0) an.clipFrames++;                              // the last draw pass ran object 0's GsSEQ (byte 0)
    // 800807B4 runs 8007FDEC (+0x868) every frame, after 8007FFA4 and whatever +0x85C is; only the AI waits
    // (fork VM s12_12r: the commit-wait frame f72 read 5948, the viewer kept f71's 5992)
    if (r1cCommitWait(an)) { A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an); continue; }   // 8007FFA4: +0x85C 1 -> 2, no AI tick
    if (an.ChangePending) {                                             // 8007FFA4 commit
      an.CurrentClip = an.pending; an.Off = A.Flag862 | 0; A.Flag862 = 0; an.Mode = an.spawn ? 0 : an.pendingMode || 0x80; an.ChangePending = false;
      an.srcKey = Math.max(an.clipFrames, 1); an.clipFrames = 0;
      recClip(v, an);                                                   // restart + mode / 16 blend-in (rec1c.js)
      const c = v.meta.clips.find(k => k.frames && k.clip === an.CurrentClip);
      an.length = c ? c.frames : 1;
    }
    if (r1cHold(v, A)) { A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an); continue; }   // mode <= 1: the commit frame has no AI tick (+0x85C = 3); 8007FDEC still runs
    const k = an.Key(1);                                                // 8007FE5C: part 800A2B78[0x10] = 1
    if (!an.ChangePending && (k ? (k[2] & 0x11) === 0x11 : an.clipFrames + 1 >= an.length)) A.Flags |= 8;
    A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an);   // 8007FDEC (events.js)
    r10Image.Tick(A, w);
    v.animStop = A.Active === 0;                                       // byte 0 clear: the next draw pass holds the pose
    // 8007FCFC: slide X/Z through the walls, add Y raw, zero the velocity
    A.Flags = bodyClip(v, A.Velocity, A.Flags, A.Position.X, A.Position.Z);   // 80081F10 (bodyclip.js)
    const st = navSlide(A.Position.X, A.Position.Z, A.Velocity.X, A.Velocity.Z);
    A.Position.X = st.x; A.Position.Z = st.z;
    A.Flags = st.blocked ? (A.Flags | 0x20) : (A.Flags & ~0x20);
    A.Position.Y += A.Velocity.Y;
    A.Velocity = {X: 0, Y: 0, Z: 0};
    v.o.position.set(A.Position.X, v.baseY + A.Position.Y, A.Position.Z);
    const s = x => ((x << 16) >> 16) * Math.PI / 2048;
    v.o.rotation.set(s(A.Pose.P), s(A.Pose.Yw), s(A.Pose.R), 'YZX');   // RotMatrixYZX = Ry * Rz * Rx (three.js 'YZX')
    if (v.php !== undefined) v.php = A.Health;
    if ((A.SubState === 23 || A.SubState === 24) && (A.Flags & 3) === 3) { A.dead = true; v.dead = true; }
  }
  for (const v of evActors) { const A = v.r10; if (!A || evDormant(v) || A.dead) continue; A.Flags = r1cInView(A); }   // 80080400 after the move (rec1c.js r1cInView)
}
gameEvery(r10Tick);
