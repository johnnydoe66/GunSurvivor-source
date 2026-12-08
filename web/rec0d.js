// ENEMPROG records 0x0D / 0x0E - the wall and ceiling crawler with the tongue (Licker; OBJ_0D / OBJ_0E).
//
// Translated function by function from decomp/enemprog/enem0d.c (load base 0x800F8000,
// re-decomp/records/enemprog_0d.bin); every routine keeps its address as its name. Notes:
// re-decomp/notes/enemies/0D.md. Game frame as in rec10.js: Pose = +0x1C4/+0x1C6/+0x1C8 (u16),
// Position/Velocity = +0x198 / +0x87C (Y negative up), 80083164 = RotMatrixYZX(pose) . (0, 0, len).
// Read from the MIPS where Ghidra was wrong or silent:
//  - +0x318 at spawn is the AI variant, parameter row f12 of 0x800FF620 slot 0: [2, 20, 0, 22, 26].
//  - 800FA6B8 (sub 0 prologue) only runs the wake test while scratch flag 1 (idle countdown) is set.
//  - 800F8F10 returns the ledge HEIGHT (0 when nothing is ahead), not the segment index.
//  - 800FB6F8 / 800FD71C aim with 800852B8 / 800FB5E8 at the PLAYER; the 20-ahead lead point only
//    feeds the lunge distance (a1 = 0x800A89C8 at 800FB7D4).
//  - Bodies 13 and 23 (0x800FC890, 0x800FE200) are empty `jr ra` stubs, not fall-throughs.
//  - 800F854C writes the playback SPEED (+0x0D) of every part: -16 / +16 ping-pong the idle clip
//    between keys 0x1AF and 0x1AA, -48 rewinds the knockdown. The key trace is forward-only, so a
//    negative speed walks it backwards and FUN_800F84E8 reads key[ci - n] from the clip's `ctl` list.
//  - The appendage (scratch +0x38) is its own actor, OBJ.DAT 0x71 (80077738), 10 links, parented to
//    coordinate 16 (+0x16C + 0x500) with pose (0x800, 0, 0x500): its link count drives the grab.
// Stat block +0x840 (0x800FF35C for 0x0D, 0x800FF450 for 0x0E): gait 0 / gait 1, four hp tiers,
// damage types 6 (swipe) / 7 (leap) / 8 (tongue), radius (slot 10).
// Sounds: the game's own calls through the world's PlaySound / sndSe (sound.js); the crash-in's music start 80012720(0) through
// sndMusic. Rumble 800738B0 through padRumble (rumble.js). Display bytes 1..n (object i drawn
// while byte i + 1 != 0; 800F84B4 writes them all at once) = Parts, on the Licker's own mesh; the tongue's are TB. The shadow record (+0x8BC): height +0xB0 =
// ShadowY (800FEDDC every tick), hide flag +0xD4 = ShadowFlagD4 (dropshadow.js).
// Input globals come from events.js: 800B6390 / 800B4058 = the move state 800778A0 writes (zg), the aim
// trio 800635D0 / 8006356C / 80063570 = zAiming() = a shot fired this frame. Stage 800A8A5C / room 800B4218 = the viewer's
// stage and room. Story bits live in a per-page set (read 0 until something sets them).
const R0D_STAT = {
  0x0D: [-18, -127, 210, 240, 270, 300, 15, 20, 15, 8192, 680],
  0x0E: [-18, -127, 320, 350, 380, 400, 15, 30, 20, 8192, 800]};
const R0D_VARIANT = [2, 20, 0, 22, 26];                                 // 0x800FF620 rows, slot 0
const R0D_PITCH = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 56, 56, 56, 56, 56, 56, 56, 0, 0,
  40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 0, 0, 0, 0, 16];   // 0x800FF684
// 800F83CC's steps on the limb contacts (not the game; port0d.js STEPS, which has the measurements): s first key, n keys in
// the cycle, at the contacts (key + fraction), f frames per key at speed 0x10 (until a key change measures it)
const R0D_STEPS = {1: {s: 5, n: 46, at: [0x1D + 0.5, 0x06 + 0.5], f: 2},
  2: {s: 0x35, n: 9, at: [0x35 + 0.5, 0x38 + 1], f: 2}, 0x11: {s: 0x16E, n: 14, at: [0x16E + 1, 0x179 + 1], f: 1}};
function r0dContactSteps() { const c = typeof $ === 'function' && $('lkSteps'); return !c || c.checked; }
const R0D_K = {Swipe: 8, Tongue: 574, Climb: 714, ClimbEnd: 758, KnockEnd: 16, Drop: 779};   // 800FF674..800FF6DC

const R0D = (() => {
  const s16 = v => (v << 16) >> 16, u16 = v => v & 0xffff;
  const V = (X, Y, Z) => ({X, Y, Z});
  const TW = Math.PI * 2 / 4096;
  const TURN = [0x28, 0x24, 0x20, 0x1c, 0x18, 0x14, 0x10, 0x0c, 0x08, 0x06];   // 800F91E0
  const newScratch = () => ({Speed: 0, Flick: 0, Cnt: 0, F: 0, Avoid: 0, AvoidYaw: 0, Step: 0, Frames: 0, Corr: 0,
    Seg: -1, H: 0, D: 0, Yh: 0, Yl: 0, Lead: 0, Phase: 0, Links: 0, Win: 0, WinDmg: 0, Close: 0, Appr: 0,
    Cv: V(0, 0, 0), Sv: V(0, 0, 0)});

  function Rot(p, L) {                                                  // 80083164
    // M = Ry * Rz * Rx: libgte RotMatrixYZX (8002B62C writes m10 = sin z, m00 = cz cy, m20 = -cz sy), its third column;
    // len enters as the short len << 8 (it wraps beyond +-127) and the GTE result is >> 8 rounded. Checked in the VM
    // (scratchpad rotcheck.js: 7 poses, e.g. pitch 0xFC00 yaw 0xC00 -> (0, len, 0)). The port had Rx * Rz * Ry, right
    // only at pitch = roll = 0: a wall climbed at yaw +-0x400 walked sideways off the map (3/16) and ceiling walkers
    // went mirrored in x.
    // Integer form (events.js evRotv2, VM-exact: fork tools/vm/rotv.js), was float sin/cos + Math.round.
    const r = evRotv2(p.P, p.Yw, p.R, L); return V(r.X, r.Y, r.Z);
  }
  // 800F8590(pose, out, d): the same GTE product as 80083164 but on s16(d << 5), each word >> 5 (+1 when bit 7 is set). The
  // leap / swoop lunges (d = 20 x the player distance, up to 0x3FF) went through Rot's << 8, which wraps past 127: the
  // 1/0 leap moved (-9, 61) a frame where the game moved (30, -192) (VM tools/vm/diff0d.js s1_0 NEAR=1500).
  function Rot5(p, d) {
    const L = ((d << 5) << 16) >> 16, sx = evRsin(p.P), cx = evRcos(p.P), sy = evRsin(p.Yw), cy = evRcos(p.Yw), sz = evRsin(p.R), cz = evRcos(p.R);
    const zx = (sz * sx) >> 12, m02 = ((zx * cy) >> 12) + ((sy * cx) >> 12), m12 = (-(sx * cz)) >> 12;
    const m22 = ((cx * cy) >> 12) - ((zx * sy) >> 12), fix = v => (v >> 5) + (v & 0x80 ? 1 : 0);
    return V(fix((m02 * L) >> 12), fix((m12 * L) >> 12), fix((m22 * L) >> 12));
  }
  const Yaw = (y, L) => { const r = evRotv(0, y, L); return V(r.X, 0, r.Z); };   // 8006FE90 (events.js evRotv, was float + Math.round)
  const Side = (a, b, x, z) => (Math.imul(b.Z - a.Z, x - a.X) - Math.imul(b.X - a.X, z - a.Z)) | 0;   // 8007C740
  const isqrt = v => sqrt0(v);                                          // 8002AB6C SquareRoot0 (events.js)
  const ratan2 = (y, x) => Math.round(Math.atan2(y, x) * 2048 / Math.PI);   // 8002C2DC
  function Bearing(pos, yaw, q) {                                       // 800852B8: from a matrix (pose, pos) to q
    const f = Yaw(yaw, -80), dx = s16(q.X - pos.X), dz = s16(q.Z - pos.Z);
    return -ratan2((Math.imul(dx, f.Z) - Math.imul(dz, f.X)) | 0, (Math.imul(dx, f.X) + Math.imul(dz, f.Z)) | 0);
  }
  // 80082A64: the hit direction, player yaw minus actor yaw in 0x200 sectors
  function HitDir(py, ay) {
    const u = ((py & 0xfff) - (ay & 0xfff)) & 0xfff;
    return u < 0x201 ? 3 : u < 0x401 ? 2 : u < 0x601 ? 1 : u < 0x801 ? 0 : u < 0xa01 ? 7 : u <= 0xc00 ? 6 : u <= 0xe00 ? 5 : 4;
  }

  function makeImage() {
    const slots = [];
    let _a = null, _w = null, _s = null;
    const S = a => slots[a.Slot] || (slots[a.Slot] = newScratch());
    const Pos = () => _a.Position, PP = () => _w.PlayerPosition, Pose = () => _a.Pose;
    const Rnd = () => Math.imul(_w.Rand(), _w.FrameCounter | 0);        // 80011558
    const Rb = () => Rnd() & 0xff;
    const Dist = () => _a.DistanceToPlayer;                             // 8007FDE0 / 8007FDEC
    const Stat = n => _a.Stat[n];                                       // 800832D0
    const Clip = () => _a.Anim.CurrentClip;                             // +0x85E
    const Step = () => _a.HandoffMark, SetStep = n => { _a.HandoffMark = n; }, Next = () => { _a.HandoffMark++; };
    const Ceil = () => (_a.Flags & 0x200) !== 0;
    const InView = () => (_a.Flags & 0x40) !== 0;
    // part 1 (+0x1D8) of the GsSEQ player: +0x14 ci, +0x16 ti, +0x10 rframe, +0x0E srcii
    const Key = () => _a.Anim.Key(1);
    const CI = () => { const k = Key(); return k ? k[0] : _a.Anim.clipFrames; };
    const TI = () => { const k = Key(); return k ? k[1] : _a.Anim.clipFrames + 1; };
    function Mark(n) {                                                  // 800F84E8(actor, 1, n)
      const k = Key();
      if (!k) return _a.Anim.clipFrames + n >= _a.Anim.length;
      if (_a.Anim.Speed >= 0) return !!(k[2] & (1 << (n < 5 ? n - 1 : n)));
      if (_a.Anim.G) return !!(k[2] & (1 << (10 + n)));                 // exact: the state graph's key[ci - n] bits
      const t = _a.Anim.Trace(); return !!(t && t.ctl && (k[0] - n < 0 || t.ctl.includes(k[0] - n)));
    }
    const RFrame0 = () => { const k = Key(); return k ? !!(k[2] & 0x200) : true; };   // part rframe <= 0
    const Started = () => CI() < TI();                                  // the "ti <= ci -> wait" idiom
    const SetSpeed = sp => {                                            // 800F854C: +0x0D = speed, +0x10 rframe = 0 on every part
      const an = _a.Anim; an.Speed = s16(sp << 24 >> 24);
      if (an.G) { const k = R0D_SPEEDS.indexOf(an.Speed), nx = an.G[an.node][9 + k]; if (k >= 0 && nx >= 0) an.node = nx; }
    };
    // the setters (rec10.js)
    // all four zero the start offset +0x862 (the callers set it after: _a.Flag862, applied at the commit)
    function C2C(clip, mode) { _a.Anim.Request(clip, mode); _a.Flags &= ~0xC; _a.Flag862 = 0; }
    function C54(sub, clip, mode) { _a.PendingSubState = sub; _a.Anim.Request(clip, mode); _a.Flags &= 0xFFFF7FF3; _a.Flag862 = 0; }
    function B60(clip) { _a.Anim.Request(clip & 0x7fff, clip & 0x8000 ? 1 : 0x180); _a.Flags &= 0xFFFF7FF3; _a.Flag862 = 0; }
    function BC0(sub, clip) { _a.PendingSubState = sub; _a.Flag862 = 0; if (Clip() === clip) return; B60(clip); }
    const Zero = () => { _a.Velocity = V(0, 0, 0); };
    const Walk = () => { _a.Velocity = Rot(Pose(), _a.Gait); };
    const Story = b => _w.Story.has(b), SetStory = b => _w.Story.add(b);   // 8008FDF0 / 8008FD9C
    const Held = () => typeof zAiming === 'function' && zAiming();     // DAT_800635D0 && 8006356C >= 0 && 80063570 >= 0 (events.js)
    const Alert = () => typeof zg !== 'undefined' ? zg.b6390 : 0;       // _DAT_800B6390 (800778A0): bit 0 forward, bit 1 back
    const Noise = () => typeof zg !== 'undefined' ? zg.b4058 : -80;     // _DAT_800B4058: -150 running forward, 60 back, -80 else
    const Attackable = () => _w.PlayerState === 1 && !_w.GlobalBlockA3040;   // 800FA14C
    function Hurt(type) { if (Attackable()) _w.ResolveDamage(_a, Stat(type)); }   // 8008566C(a, type, 0) + 80084D44

    // ---- geometry
    function Cross1(p, q) {                                             // 800F89B8: list 1 (800B63DC), entered from the front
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
    function Cross2(p, q) {                                             // 800F8CE4: list 2 (800B63E4), either side
      const L = _w.Sight || [];
      for (let i = 0; i < L.length; i++) {
        const [x1, z1, x2, z2] = L[i];
        const a1 = (Math.imul(z2 - z1, p.X - x1) - Math.imul(x2 - x1, p.Z - z1)) | 0;
        const a2 = (Math.imul(z2 - z1, q.X - x1) - Math.imul(x2 - x1, q.Z - z1)) | 0;
        const dz = q.Z - p.Z, dx = q.X - p.X;
        const b1 = (Math.imul(dz, x1 - p.X) - Math.imul(dx, z1 - p.Z)) | 0;
        const b2 = (Math.imul(dz, x2 - p.X) - Math.imul(dx, z2 - p.Z)) | 0;
        if ((a1 < 1 ? -1 : 1) * (a2 < 1 ? -1 : 1) < 0 && (b1 < 1 ? -1 : 1) * (b2 < 1 ? -1 : 1) < 0) return i;
      }
      return -1;
    }
    const Ahead20 = L => { const d = Rot(Pose(), -L), p = Pos(); return V(d.X * 20 + p.X, d.Y * 20 + p.Y, d.Z * 20 + p.Z); };
    const Probe1 = L => Cross1(Pos(), Ahead20(L));                      // 800F8C34
    function Probe1D(L) {                                               // 800F8B60: + the player's distance to the point
      const q = Ahead20(L), r = Cross1(Pos(), q);
      return [r, isqrt((PP().X - q.X) ** 2 + (PP().Z - q.Z) ** 2)];
    }
    // 800F874C: no bounds check, so i = -1 (800F9E18 with nothing ahead) is the 16 bytes before list A (world WallM1,
    // tools/walls_m1.py); 0 there turned the 7/2 Licker away from a wall it was walking past (diff0d.js s7_2 f199)
    const WallDist = i => wallLine(Pos().X, Pos().Z, i < 0 ? _w.WallM1 || [0, 0, 0, 0] : _w.Walls[i]);
    const PlayerSide = () => { const d = Rot(Pose(), -100), p = Pos(); return Side(p, V(d.X + p.X, 0, d.Z + p.Z), PP().X, PP().Z); };   // 800F87A8
    function Ledge() {                                                  // 800F8F10: the ledge ahead -> its height
      const i = Cross2(Pos(), Ahead20(100));
      _s.Seg = i;
      if (i < 0) return 0;
      _s.D = wallLine(Pos().X, Pos().Z, _w.Sight[i]);
      _s.H = _w.SightH[i] | 0;
      return _s.H;
    }
    const WallBetween = () => Cross1(Pos(), PP()) > -1;                  // 800F89B8(actor, player)
    function Cone(k) {                                                  // 800F8830: player inside yaw +-k*11
      let y = Pose().Yw;
      if (!Ceil()) { if ((Pose().P & 0xfff) === 0x800 && (Pose().R & 0xfff) === 0x800) y = y - 0x800; }
      else if (Pose().P & 0x800) y = y - 0x800;
      y = s16(y + k * 0xb);
      const p = Pos(), a = Yaw(y, 100);
      y = s16(y - k * 0x16);
      const b = Yaw(y, 100);
      return Side(p, V(a.X + p.X, 0, a.Z + p.Z), PP().X, PP().Z) > 0 && Side(p, V(b.X + p.X, 0, b.Z + p.Z), PP().X, PP().Z) < 0;
    }

    // ---- steering
    function Arc(t) {                                                   // 800F91E0: arc toward t
      const v = _a.Velocity = Rot(Pose(), _a.Gait), p = Pos();
      const dx = s16(t.X - p.X), dz = s16(t.Z - p.Z);
      let m = Math.imul(isqrt(v.X * v.X + v.Z * v.Z), isqrt(dx * dx + dz * dz));
      if (m === 0) m = 1;
      const c = Math.trunc(Math.imul((Math.imul(v.X, dx) + Math.imul(v.Z, dz)) | 0, 0x1000) / m);
      if (c >= 0x1001) return;
      const k = (c * 10) >> 12;
      let r = k >= 1 && k <= 9 ? TURN[k] : 0x28;
      if (Side(p, V(p.X + v.X, 0, p.Z + v.Z), t.X, t.Z) < 1) r = -r;
      Pose().Yw = (Pose().Yw + r) & 0xfff;
    }
    function Nudge(t) {                                                 // 800F95D0: 0x60 a frame toward t
      const d = Rot(Pose(), -100), p = Pos();
      const r = Side(p, V(d.X + p.X, 0, d.Z + p.Z), t.X, t.Z) < 0 ? -0x60 : 0x60;
      Pose().Yw = (Pose().Yw + r) & 0xfff;
      return r;
    }
    const Face = t => Cone(0xc) ? 0 : Nudge(t);                         // 800F9680
    function Avoid() {                                                  // 800F9E18: wall avoidance
      if (_s.Avoid === 0) {
        let side = 0;
        const i2 = Probe1(100);
        if (!(i2 === -1 && Cone(0x5a))) {
          const y = Pose().Yw;
          Pose().Yw = (y + 0x400) & 0xfff; const i3 = Probe1(0x32);
          Pose().Yw = (Pose().Yw - 0x800) & 0xfff; const i4 = Probe1(0x32);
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
                if (WallDist(i2) < 500) {
                  const y0 = Pose().Yw;
                  Pose().Yw = (y0 + 0x200) & 0xfff; const j5 = Probe1(100);
                  Pose().Yw = (Pose().Yw - 0x400) & 0xfff; const j6 = Probe1(100);
                  Pose().Yw = y0;
                  if (j5 === -1 && j6 !== -1) side = 1;
                  else if (j5 !== -1 && j6 === -1) side = 2;
                  else if (WallDist(i3) < WallDist(i4)) { if (i2 !== -1) side = 2; }
                  else if (i2 !== -1) side = 1;
                }
              }
            }
          }
        }
        _s.Avoid = side;
        if (side === 1) { const u = Pose().Yw & 0xfff; Pose().Yw = u + 0x1000; _s.AvoidYaw = u + 0x1400; }
        else if (side === 2) { const u = Pose().Yw & 0xfff; Pose().Yw = u + 0x1000; _s.AvoidYaw = u + 0xc00; }
      }
      if (_s.Avoid === 0) { Walk(); return; }
      if (_s.Avoid !== 1 && _s.Avoid !== 2) return;
      Pose().Yw = u16(Pose().Yw + (_s.Avoid === 1 ? 0x58 : -0x58));
      if (Probe1(100) === -1) { Pose().Yw &= 0xfff; _s.Avoid = 0; }
    }
    function SideStep() {                                               // 800F93C8: walk, or slide along a wall
      let d = 0;
      if (!(_a.Flags & 0x20)) {
        if (!(_a.Flags & 0x80000)) { Walk(); return; }
        _s.Flick = 2;
      } else {
        const dist = Dist(), y = Pose().Yw;
        Pose().Yw = (y + 0x400) & 0xfff; let [i2, e2] = Probe1D(-_a.Gait);
        Pose().Yw = (Pose().Yw - 0x800) & 0xfff; let [i3, e3] = Probe1D(-_a.Gait);
        Pose().Yw = y;
        if (!(_s.F & 0x4000)) { if (i2 === -1 && e2 < dist) i2 = 0; if (i3 === -1 && e3 < dist) i3 = 0; }
        if (i2 === -1) d = 0x2c;
        else if (i3 === -1) d = -0x2c;
        else {
          const h = Ledge();
          if (h >= 0 || -0xba0 < _s.H || Ceil()) { Pose().Yw = u16(Pose().Yw + d); return; }
          if (!(_s.F & 0x4000)) { BC0(8, Clip()); Pose().Yw = u16(Pose().Yw + d); return; }
          if (Dist() > 3000) { Pose().Yw = u16(Pose().Yw + d); return; }
          _s.Flick = 2;
        }
        if (d !== 0) { Pose().Yw = u16(Pose().Yw + d); return; }
      }
      _s.F |= 0x40000;
    }

    // ---- decisions
    function Climb() {                                                  // 800F81CC
      if (InView()) return 0;
      const h = Ledge();
      if (h < 0 && _s.H < -0xb9f && Rb() < 0xb2 && !Ceil() && !(_s.F & 0x4000)) { BC0(8, Clip()); return 1; }
      return 0;
    }
    function ClimbApproach() {                                          // 800F8294
      const d = Dist();
      if (InView()) return 0;
      if (d < 0x1389) return 0;
      if (Ledge() === 0) return 0;
      if (_s.D > 3000) return 0;
      if (!(_s.H < -0xb9f)) return 0;
      if (_s.Cnt === Math.trunc(_s.Cnt / 0x5a) * 0x5a) return 0;
      if (Rb() < 0x4c) { BC0(1, Clip()); return 1; }
      if (Ceil() || (_s.F & 0x4000)) return 0;
      BC0(8, Clip()); return 1;
    }
    function Run() {                                                    // 800F844C
      C54(3, 0x11, 2);
      _s.Speed = Stat(1); _s.Cnt = 0; _s.F = (_s.F & 0xfffffc7f) | 2;
    }
    function Wake() {                                                   // 800F96C8
      const hit = (_a.Flags & 0x10) !== 0;
      if (!(hit || Held() || Dist() < 0x7d1 || ((_s.F & 0x2000) && Dist() < 0x1389) || (!(_s.F & 0x1000) && Noise() < -0x50))) return;
      if ((_s.F & 0x3000) !== 0 && Pos().Y !== 0) { C54(0xc, 0x12, 2); _a.Flag862 = 6; _a.Mode = 2; return; }
      if (_s.F & 1) { C54(1, 0x16, 4); _s.F = (_s.F & ~1) | 10; _a.Flag862 = 6; return; }
      if (hit) { Run(); return; }
      _s.Cnt = (Rnd() & 1) * 0x1e + 2; _s.F |= 5;
      C54(1, 0x16, 4);                                                  // 80080C54(a, 1, 0x16, 4): a3 = 4 at 800F987C (it doubles as the
                                                                        // rand shift; was 0x80 assumed, diff0d.js s1_0 f1)
    }
    function Countdown() {                                              // 800F98C0
      if ((_s.F & 0x3000) !== 0 && Pos().Y !== 0) return;
      if (_s.Cnt === 0) return;
      if (--_s.Cnt > 0) return;
      _s.F &= ~5; BC0(1, 4);
    }
    function Band() {                                                   // 800F9940
      const d = Dist();
      if (d > 6000) { _s.F &= 0xfffffc7f; return -1; }
      if ((d - 3000) >>> 0 < 3000 && !(_s.F & 0x80)) {
        _s.F |= 0x80;
        if (Rb() > 0xfe || Ceil() || WallBetween()) return -1;
        return 0;
      }
      if ((d - 1000) >>> 0 > 1999 || (_s.F & 0x100)) {
        if (d > 999) return -1;
        if (!(_s.F & 0x200)) { _s.F |= 0x200; return 3; }
        return -1;
      }
      _s.F |= 0x100;
      const r = Rb();
      if (!(_s.F & 0x200000)) { if (r < 0x80) return 2; }
      else { _s.F &= 0xffdfffff; if (r < 0xb3) return 2; }
      if (d > 0x5db) return 3;
      if (_s.Appr > 0) { _s.F &= 0xff7fffff; return 2; }
      return 1;
    }
    function GiveUp() {                                                 // 800F9B18
      // either move bit (forward 1 / back 2) only within 3000: the MIPS ORs the two bits, then tests the distance (80101B5C
      // as loaded); Ghidra's grouping read bit 1 as a reset at any range (VM tools/vm/diff0d.js s7_2z ALERT=200 f269)
      if ((Noise() < -0x50 && Dist() < 0x1f41) || ((Alert() & 3) && Dist() < 0xbb9) || Held() || (_a.Flags & 0x40000)) {
        _s.Cnt = 0; return 0;
      }
      if (++_s.Cnt < 600) return 0;
      _s.F &= ~6; C54(2, Clip(), 2); _s.Speed = Stat(0); return 1;
    }
    function Decide() {                                                 // 800F9C68
      if (!InView() || !Cone(0xc) || Pos().Y < 0) return;
      _s.F |= 0x800000;
      const r = Band();
      if (r === 1) { _s.Appr++; C54(5, 0xd, 4); }
      else if (r === 0) { _s.F |= 0x14; C54(1, 0x16, 4); _s.Corr = Bearing(PP(), (_w.PlayerFacing + 0x800) & 0xfff, Pos()); }
      else if (r === 2) { _s.F |= 0x24; C54(1, 0x16, 4); }
      else if (r === 3) { BC0(Rb() < 0x80 ? 4 : 0x18, Clip()); _s.F &= 0xfffaffff; }
    }
    function LeapAim() {                                                // 800FB6F8 / 800FD71C step 0: aim, distance, 18 frames
      const PY = (_w.PlayerFacing + 0x800) & 0xfff;
      const ahead = Yaw(PY, -100), lead = V(ahead.X * 20 + PP().X, 0, ahead.Z * 20 + PP().Z);
      let c;
      if (!InView()) c = Bearing(Pos(), Pose().Yw, PP());
      else { _s.F &= ~0x40; c = Leap5E8(PP()); }
      _s.Corr = c > 0x800 ? (-c & 0xfff) : c;
      _s.Step = Math.min(Math.trunc(isqrt((Pos().X - lead.X) ** 2 + (Pos().Z - lead.Z) ** 2) / 0x14), 0x3ff);   // 8007C4D0
      _a.Flags |= 0x8000; _s.Frames = 0x12;
    }
    function Leap5E8(q) {                                               // 800FB5E8: |bearing| folded by side
      const f = Yaw(Pose().Yw, -80), p = Pos(), dx = s16(q.X - p.X), dz = s16(q.Z - p.Z);
      let r = ratan2((Math.imul(f.Z, dx) - Math.imul(f.X, dz)) | 0, (Math.imul(f.X, dx) + Math.imul(f.Z, dz)) | 0);
      if (r < 0) r = -r;
      return s16(Side(p, V(f.X + p.X, 0, f.Z + p.Z), q.X, q.Z) < 0 ? r - 100 : 0x1063 - r);
    }
    function Lunge(sign) {                                              // 800F8590 for Frames frames
      if (_s.Frames === 0) return;
      _a.Velocity = Rot5(Pose(), -_s.Step * sign); _s.Frames--;
    }
    const Flick = () => {                                               // the idle ping-pong (bodies 0 and 25)
      if (_s.Flick === 0) { if (CI() === 0x1af) { SetSpeed(-16); _s.Flick = 1; } }
      else if (_s.Flick === 1 && CI() === 0x1aa) { SetSpeed(16); _s.Flick = 0; }
    };
    function ClimbStep(withY) {                                         // 800FBDF8 / 800FC134 step 0/1: the per-frame climb vector
      C2C(10, 4);
      const v = Rot(Pose(), -Math.trunc(_s.D / (R0D_K.ClimbEnd - (R0D_K.Climb - 0x10))));
      _s.Cv = V(v.X << 1, v.Y << 1, v.Z << 1);
      if (!withY) _s.Sv = V(Pos().X, Pos().Y, Pos().Z);
      else _s.Sv = Rot({P: 0, Yw: Pose().Yw, R: 0}, 0x1c);
    }

    // ---- sub-state bodies (0x800FF74C)
    const Body = [];
    Body[0] = () => { if (Clip() === 0) Flick(); };                     // 800FA724 idle
    Body[1] = () => {                                                   // 800FA7F4 land / route
      const s = Step();
      if (s === 0) {
        if (!RFrame0()) return;
        if (_s.F & 4) { _s.F &= ~4; Next(); return; }
        if (_s.F & 8) { _s.F &= ~8; SetStep(4); return; }
        SetStep(3); return;
      }
      if (s === 1) { Next(); return; }
      if (s === 2) {
        if (!Mark(2)) return;
        const u = _s.F; let sub, clip;
        if (u & 0x100000) { sub = 0x19; clip = 0; }
        else if (u & 0x10) { sub = 6; clip = 0x13; }
        else if (u & 0x20) { sub = 7; clip = 5; }
        else if (u & 0x20000) { sub = 0x15; clip = 0x13; }
        else { C54(0, 0, 4); _s.Flick = 0; return; }
        C54(sub, clip, 4); return;
      }
      if (s === 4) { SetSpeed(-16); SetStep(5); return; }
      if ((s === 3 && Mark(1)) || (s === 5 && Mark(2))) {
        if (!(_s.F & 2)) BC0(2, 1);
        else { C54(3, 0x11, 4); _s.F &= 0xfffffc7f; }
      }
    };
    Body[2] = () => {                                                   // 800FAA68 look around
      _s.F &= 0xffbfffff;
      const s = Step();
      if (s === 0) {
        if (_a.Flags & 0x20) {
          const y = Pose().Yw;
          Pose().Yw = (y + 0x400) & 0xfff; const i4 = Probe1(-_a.Gait);
          Pose().Yw = (Pose().Yw - 0x800) & 0xfff; const i5 = Probe1(-_a.Gait);
          Pose().Yw = y;
          if (i4 < 0) { if (i5 >= 0) { _a.Turn350 = 0x400; SetStep(1); return; } }
          else if (i5 < 0) { _a.Turn350 = 0x400; SetStep(2); return; }
          _a.Turn350 = 0x7e8; SetStep((Rnd() & 1) + 1); return;
        }
        if (!Mark(1)) { Walk(); return; }
        if (Rb() > 0x32) return;
        if (Clip() === 0x11) C2C(3, 2); else B60(3);
        _w.PlaySound(_a, 6); SetStep(3); return;
      }
      if (s === 1 || s === 2) {
        if (_a.Turn350 > 0) { _a.Turn350 -= 0xb; Pose().Yw = u16(Pose().Yw + (s === 1 ? 0xb : -0xb)); return; }
        SetStep(0); _a.Flags &= ~0x20; return;
      }
      if (s === 3) {
        if (!Mark(1)) return;
        const r = Rb();
        if (r > 0x18) B60(1); else C2C(0x11, 4);
        SetStep(0); _s.Speed = Stat(r <= 0x18 ? 1 : 0);
      }
    };
    Body[3] = () => {                                                   // 800FAD3C approach
      _s.F |= 0x400000;
      const s = Step();
      if (s === 0) {
        if (!Started()) return;
        _s.Speed = Stat(1); _s.Cnt = 0; _s.Lead = 600; Next(); _s.F &= 0xfeffffff; return;
      }
      if (s !== 1) return;
      if (ClimbApproach()) return;
      if (WallBetween()) { Avoid(); return; }
      Walk();
      if (Ceil()) {
        const PY = (_w.PlayerFacing + 0x800) & 0xfff, f = Yaw(PY, -10);
        let q = V(f.X * _s.Lead + PP().X, 0, f.Z * _s.Lead + PP().Z);
        if (Cross1(PP(), q) > -1 && _s.Lead !== 0) _s.Lead -= 100;
        q = V(f.X * _s.Lead + PP().X, 0, f.Z * _s.Lead + PP().Z);
        if (isqrt((Pos().X - q.X) ** 2 + (Pos().Z - q.Z) ** 2) > 1000 && Dist() > _s.Lead * 10) { Face(q); return; }
        const dir = HitDir(PY, Pose().Yw);
        if ((dir === 3 || dir === 4) && Rb() > 0x7e) { _s.F |= 0x24; C54(1, 0x16, 4); return; }
        C54(0xe, 0xb, 4); _a.Flag862 = 5; _a.Mode = 2; return;
      }
      if (InView()) { Face(PP()); return; }
      if (Dist() > 2999) { if (Dist() > 5999) return; Zero(); return; }
      BC0(4, Clip());
      _s.F &= 0xfffeffff & 0xfffbffff;
    };
    Body[4] = () => {                                                   // 800FB124 flank
      const s = Step();
      if (s === 0) {
        if (!Started()) return;
        _s.Speed = Stat(1); _s.Cnt = 0; Next(); _s.Close = 0; return;
      }
      if (s === 1) { _s.Flick = Rnd() & 1; Next(); }
      else if (s !== 2) return;
      if (!InView() && !(_s.F & 0x40000)) {
        if (!(_s.F & 0x10000)) _s.F |= 0x10000;
        SideStep();
      } else {
        if (!(_s.F & 0x10000) || WallBetween()) {
          const PY = (_w.PlayerFacing + 0x800) & 0xfff;
          const off = [-0x5cd, 0x5cd, 0, -0x1ef, 0x1ef][_s.Flick];
          const d = Rot({P: 0, Yw: s16(PY + (off || 0)), R: 0}, -100);
          const t = V(d.X * 0x50 + PP().X, 0, d.Z * 0x50 + PP().Z);
          Walk(); Arc(t);
        } else if (Dist() < 0x1f41) Run();
        else { _s.F |= 0x20004; C54(1, 0x16, 4); }
        if ((_a.Flags & 0x80020) === 0x80020) { _s.F |= 0x40000; _s.Flick = (Rnd() & 1) + 3; }
      }
      if (Dist() > 4999 || ++_s.Cnt > 0x95) Run();
      if (_a.Flags & 0x10) Run();
      if (Dist() < 5000) { if (++_s.Close > 0x3b) Run(); } else _s.Close = 0;
    };
    Body[5] = () => {                                                   // 800FB4D4 swipe
      if (Step() === 0) { _w.PlaySound(_a, 8); _a.T354 = 0; Next(); }
      else if (Step() !== 1) return;
      if (_a.T354 === R0D_K.Swipe && InView() && Dist() < 0x5dd && Attackable()) Hurt(6);
      _a.T354++;
      if (Mark(2)) { C54(3, 0x11, 2); _s.F = (_s.F & 0xfffffc7f) | 2; }
    };
    Body[6] = () => {                                                   // 800FB6F8 leap
      const s = Step();
      if (s === 0) {
        if (!Mark(2)) return;
        _w.PlaySoundSet(_a, 10, 0); _w.PlaySound(_a, 2);
        C2C(0x14, 2); Next(); LeapAim(); Pose().Yw = u16(Pose().Yw + _s.Corr); return;
      }
      if (s === 1) { if (Mark(3)) { C2C(0x15, 2); Next(); } Lunge(1); return; }
      if (s !== 2) return;
      if (Mark(1)) { _a.Flags &= 0xffff7fff; _s.F = (_s.F & 0xffffffeb) | 0x200000; C54(3, 0x11, 4); _s.F &= 0xfffffc7f; }
      Lunge(1);
      if (!(_s.F & 0x40) && CI() === 0x3dd && InView() && Dist() < 0xbb9 && Attackable()) { _w.PlaySound(_a, 3); Hurt(7); }
    };
    Body[7] = () => {                                                   // 800FBB6C tongue
      const s = Step();
      if (s === 0) { _s.Appr = 0; _s.TCue = 0; _s.TPrev = -1; Next(); return; }
      if (s === 1) { if (Started()) Next(); return; }
      if (s === 2) {                                                    // the sound cued ahead by the key rate x the latency (sound.js; fork)
        const ci = CI(), d = _s.TPrev >= 0 && ci > _s.TPrev && ci - _s.TPrev < 4 ? ci - _s.TPrev : 0; _s.TPrev = ci;
        if (!_s.TCue && ci >= R0D_K.Tongue - d * (typeof sndCueFrac === 'function' ? sndCueFrac() : 0)) { _s.TCue = 1; _w.PlaySound(_a, 4); }
        if (ci < R0D_K.Tongue) return;
        if (!_s.TCue) _w.PlaySound(_a, 4);
        _s.Phase = 1; Next(); return;
      }
      if (s === 3 && Mark(1)) { C54(3, 0x11, 2); _s.F = (_s.F & 0xfffffc5f) | 2; }
    };
    Body[8] = () => {                                                   // 800FBCC8 face the wall
      if (Step() === 1) {
        if (_s.F & 0xc00) return;
        _a.Flags |= 0x8000; BC0(9, Clip()); return;
      }
      if (Step() !== 0) return;
      _s.F &= 0xfffff3ff;
      const h = WallHeading();
      _s.Yh = h;
      if (s16(h) < 0) { Run(); SetStep(-1); return; }
      const want = (h & 0xfff) + 0x1000, cur = Pose().Yw & 0xfff;
      if ((cur | 0x1000) < want) { _s.Yl = u16(h - cur); _s.F |= 0x400; }
      else if ((cur | 0x1000) > want) { _s.Yl = u16(cur - h); _s.F |= 0x800; }
      Next();
    };
    function WallHeading() {                                            // 800F9004: 0 / +-90 until the same segment is ahead
      const y0 = Pose().Yw, seg = _s.Seg, h = _s.H;
      const miss = () => Ledge() > -1 || seg !== _s.Seg;
      Pose().Yw = y0 & 0xc00;
      if (miss()) { Pose().Yw = (y0 + 0x400) & 0xc00;
        if (miss()) { Pose().Yw = (y0 - 0x400) & 0xc00;
          if (miss()) Pose().Yw = 0xffff; } }
      const r = Pose().Yw;
      _s.Seg = seg; _s.H = h; Pose().Yw = y0;
      return r;
    }
    function ClimbBody(ceiling) {                                       // 800FBDF8 (wall) / 800FC134 (onto the ceiling)
      const s = Step(), p = Pos();
      if (!ceiling) {
        if (s === 0) { ClimbStep(false); Next(); return; }
        if (s === 1) { if (Started()) { Next(); _s.Yh = u16(Pose().P - 0x400); } return; }
      } else {
        if (s === 0) Next();
        if (s === 0 || s === 1) { ClimbStep(true); Next(); return; }
        if (s === 2) { if (Started()) { _a.Flags |= 0x200; Next(); _s.Yh = u16(Pose().P - 0x400); } return; }
      }
      const k = ceiling ? s - 1 : s;
      if (k === 2) {
        if (!Mark(1)) {
          const i = CI() - R0D_K.Climb;
          Pose().P = u16(Pose().P - (R0D_PITCH[i] | 0));
          p.X += _s.Cv.X; p.Z += _s.Cv.Z;
          if (!ceiling) { if (R0D_K.Climb + 0x10 <= CI()) p.Y -= 0x1c; }
          else {
            p.Y += _s.Cv.Y;
            if (R0D_K.Climb + 0x10 <= CI()) { p.X += _s.Sv.X; p.Z += _s.Sv.Z; }
            if (p.Y < _s.H) p.Y = _s.H;
          }
        } else { C2C(0x11, 2); Next(); Pose().P = _s.Yh; }
        return;
      }
      if (k === 3) { if (Started()) Next(); return; }
      if (k === 4) {
        if (!ceiling) { BC0(10, Clip()); _s.Speed = Stat(1); return; }
        const u = _s.F; _s.F = u & ~3;
        if (!(u & 0x400000)) { C54(2, 1, 2); _s.Speed = Stat(0); }
        else { Run(); _s.F &= 0xffbfffff; }
        return;
      }
      if (k === 5) { SetStep(1); Pose().P = 0; p.X = _s.Sv.X; p.Y = _s.Sv.Y; p.Z = _s.Sv.Z; }
    }
    Body[9] = () => ClimbBody(false);
    Body[10] = () => {                                                  // 800FC0A8 reach the top
      if (Step() !== 0) return;
      Walk();
      if (Pos().Y <= _s.H + 600) { Zero(); Pos().Y = _s.H + 600; BC0(0xb, Clip()); }
    };
    Body[11] = () => ClimbBody(true);
    Body[12] = () => {                                                  // 800FC49C drop
      const s = Step(), p = Pos();
      if (s === 0) { if (Mark(2)) { _a.Active = 0; Next(); } return; }   // 800FC4FC: byte 0 = 0, the pose holds through the drop
      if (s === 1) {
        if (_s.F & 0x1000) {
          p.Y += 800;
          if (p.Y > 0x9c3) {
            p.Y = 0x9c4; _a.Active = 1; _a.Flags &= 0xffff7dff; C2C(0xf, 2); _a.Flag862 = 2; Next();   // 800FC558
            if (typeof sndSe === 'function') sndSe(6, 1, 127, 127);      // 80080EEC: the room bank's 1
            SetStory(0x34);
          }
          if (p.Y >= 0x3e9) _a.Parts = 0;                                // 800FC5A8: 800F84B4(a, 0) below 1000
          return;
        }
        p.Y += 800;
        if (p.Y < 0) return;
        p.Y = 0; _a.Active = 1; _a.Flags &= 0xffff7dff; C2C(0xf, 2); _a.Flag862 = 2; Next(); return;   // 800FC5FC
      }
      if (s === 2) { Next(); return; }
      if (s === 3) { Pose().P = 0; const d = Rot(Pose(), 10); p.X += d.X * 0x50; p.Z += d.Z * 0x50; Next(); return; }
      if (s === 4) {
        if (!Mark(1)) return;
        _w.PlaySound(_a, 9);
        if (_a.Health < 1) { C2C(9, 2); SetStep(7); _a.Flags |= 2; return; }
        if (_s.F & 0x1000) { C54(0x12, 0x13, 2); return; }
        C2C(0xe, 2); Next(); return;
      }
      if (s === 5) { if (RFrame0()) Next(); return; }
      if (s === 6) {
        if (!Mark(2)) return;
        const d = Rot(Pose(), 1);
        let dx = d.X, dz = d.Z;
        if (dx === 0) { if (dz !== 0) dz = dz * _s.D; } else dx = dx * _s.D;
        p.X += dx; p.Z += dz;
        C54(3, 0x11, 2); _s.F = (_s.F & 0xfffffc7f) | 2; _a.Mode = 1; return;
      }
      if (s === 7 && Mark(1)) { _a.Active = 0; _a.Flags |= 0x4001; Next(); }   // 800FC864
    };
    Body[14] = () => {                                                  // 800FC8A0 ceiling death: flip and land
      const s = Step();
      if (s === 0) { if (Mark(7)) { C2C(0xc, 2); Next(); } return; }
      if (s === 1) { _w.PlaySound(_a, 7); Next(); return; }
      if (s === 2) { Pose().Yw = (Pose().Yw + 0x800) & 0xfff; Pos().Y = 0; Pose().P = 0; _a.Flags &= 0xffff7dff; Next(); return; }
      if (s === 3 && Mark(1)) { C54(3, 0x11, 2); _s.F = (_s.F & 0xfffffc7f) | 2; _a.Mode = 1; }
    };
    Body[15] = () => {                                                  // 800FC9E8 wall death
      const s = Step(), p = Pos();
      if (s === 0) { Next(); return; }
      if (s === 1) { p.Y = -0x640; Pose().P = 0; Next(); return; }
      if (s === 2) { if (Mark(6)) { _a.Active = 0; Next(); } return; }   // 800FCA68
      if (s === 3) { p.Y += 800; if (p.Y < 0) return; p.Y = 0; _a.Active = 1; _a.Flags &= 0xffff7dff; Next(); return; }   // 800FCA98
      if (s === 4) { if (Mark(1)) { C2C(9, 2); Next(); _a.Flags |= 2; } return; }
      if (s === 5 && Mark(1)) { _a.Active = 0; _a.Flags |= 0x4001; Next(); }   // 800FCB20
    };
    Body[16] = () => {                                                  // 800FCB4C knocked down
      const s = Step();
      if (s === 0 || s === 4) { if (RFrame0()) Next(); return; }
      if (s === 1) { SetSpeed(-48); Next(); _s.Step = 0x14; _s.Frames = 0x10; return; }
      if (s === 2) {
        if (CI() < 0x337) {
          if (_a.Health < 1) { C2C(9, R0D_K.KnockEnd); SetStep(6); _a.Flags |= 2; }
          else { _a.Active = 0; _s.Cnt = 4; Next(); }                  // 800FCBF4
        }
        if (CI() < 0x33c && _s.Frames !== 0) {
          _a.Velocity = Rot5(Pose(), Math.imul(_s.Step, _s.Frames));   // 800F8590
          _s.Frames -= 2; if (_s.Frames < 0) _s.Frames = 0;
        }
        return;
      }
      if (s === 3) { if (_s.Cnt < 1) { _a.Active = 1; C2C(0xe, 2); Next(); } _s.Cnt--; return; }   // 800FCCDC
      if (s === 5) { if (Mark(2)) { C54(3, 0x11, 2); _s.F = (_s.F & 0xfffffc7f) | 2; _a.Mode = 1; } return; }
      if (s === 6 && Mark(1)) { _a.Active = 0; _a.Flags |= 0x4001; Next(); }   // 800FCDAC
    };
    Body[17] = () => {                                                  // 800FCDDC floor death / stagger
      if (Step() === 0) {
        if (_a.Health < 1) { if (Mark(4)) { C2C(0x10, 0xb4); _a.Flag862 = 0x31; SetStep(1); _a.Flags |= 2; } }
        else if (Mark(1)) { C54(3, 0x11, 2); _s.F = (_s.F & 0xfffffc7f) | 2; _a.Mode = 1; }
      } else if (Step() === 1 && Mark(1)) { _a.Active = 0; _a.Flags |= 0x4001; Next(); }   // 800FCEC8
    };
    function Fall(sub) {                                                // the shared scripted fall (800FCEF4 / 800FDBB0 steps 4/5)
      const p = Pos();
      if (Step() === 4) {
        if (_s.Frames === 0) { _s.Frames = 10; _s.Step = 0x14; _a.Active = 1; Next(); _w.PlaySound(_a, 2); return; }   // 800FD1B8
        _s.Frames--;
        const v = Rot(Pose(), -100); _a.Velocity = V(v.X << 1, v.Y << 1, v.Z << 1);
        p.Y -= _s.Step; _s.Step -= Math.trunc(_s.Step / 8);
        if (p.Y < 0x5dc) _a.Parts = 1;                                   // 800F84B4(a, 1) once above 1500
        return;
      }
      if (_s.Frames !== 0) { _s.Frames--; _a.Velocity = Rot(Pose(), -100); }
      p.Y += _s.Step; _s.Step += Math.trunc(_s.Step / 8);
      if (p.Y < 0) { if (Clip() !== 0x15) { if (Mark(3)) C2C(0x15, 2); } else if (CI() === 0x3d3) _a.Active = 0; return; }   // 800FD28C
      p.Y = 0; _a.Active = 1; Next();                                  // 800FD250
    }
    Body[18] = () => {                                                  // 800FCEF4 scripted crash-in
      const s = Step(), p = Pos();
      if (s === 0) { _s.F |= 0x1000000; p.X = 5000; p.Z = -0x17e; Pose().Yw = 0x400; Pose().R = 0; Next(); }
      if (s <= 1) { if (!Held() && !(Alert() & 3)) return; SetStep(2); return; }
      if (s === 2) { if (Mark(2)) { C2C(0x14, 2); Next(); } return; }
      if (s === 3) {
        if (CI() !== 0x3d0) return;
        _a.Active = 0; _s.Step = 400; _s.Frames = 0x14; Next();          // 800FD034
        if (typeof sndSe === 'function') { sndSe(6, 2, 127, 127); sndSe(6, 3, 127, 127); }   // 80080EEC x2
        if (typeof padRumble === 'function') padRumble(0xff, 0xff, 0x20, 9);                // 800738B0 (rumble.js)
        SetStory(0x3e);
        if (typeof sndMusic === 'function') sndMusic(0, 0);              // 0x80063608 = 0, 80012720(0): the room's sequence 0 starts
        return;
      }
      if (s === 4) { if (p.X < 0x960) { _s.F &= 0xffffefff; _a.ShadowFlagD4 = 0; } Fall(); return; }   // 800FD0E4
      if (s === 5) { Fall(); return; }
      if (s === 6 && Mark(1)) { C54(3, 0x11, 2); _s.F = (_s.F & 0xfefffc7f) | 2; _a.Mode = 1; }
    };
    Body[19] = () => {                                                  // 800FD32C scripted drop-in
      const s = Step(), p = Pos();
      if (s === 0) { C2C(0xc, 2); _a.ShadowFlagD4 = 0; _a.Mode = 1; Next(); _s.F |= 0x1000000; return; }   // 800FD384
      if (s === 1) { if (Started()) { _a.Parts = 1; Next(); _s.Cnt = 100; } return; }   // 800F84B4(a, 1)
      if (s === 2) { if (CI() >= R0D_K.Drop) { _a.Active = 0; Next(); } return; }   // 800FD428
      if (s === 3) {
        if (p.Y < 0) { p.Y += _s.Cnt; _s.Cnt += Math.trunc(_s.Cnt / 8); return; }
        p.Y = 0; _a.Active = 1; Next(); return;                          // 800FD448
      }
      if (s === 4 && Mark(1)) { Run(); _a.Flags &= 0xffff7dff; _s.F &= 0xfeffffff; }
    };
    Body[20] = () => {                                                  // 800FD504 script router (spawn ids 0x6D / 0x6E)
      const p = Pos();
      if (_a.SpawnId === 0x6d) {
        SetStory(0x3b); SetStory(0x34);
        if (!Story(0x3b)) { _s.F |= 0x5001; SetStory(0x3b); BC0(0, Clip()); return; }   // unreachable: 0x3B was just set
        _s.F |= 0x4000;
        let z;
        if (!Story(0x34)) { p.X = -500; z = 2000; }
        else if (!Story(0x3e)) {
          _s.F |= 0x1000; _a.Parts = 0;                                  // 800F84B4(a, 0)
          p.X = 5000; p.Y = 0x9c4; p.Z = -0x17e; Pose().R = 0; Pose().P = 0; Pose().Yw = 0x400; BC0(0x12, 0x13); return;
        } else { p.X = -500; z = -0x180; }
        p.Y = 0; p.Z = z; Pose().R = 0; Pose().Yw = 0; Pose().P = 0; BC0(2, 1);
      } else if (_a.SpawnId === 0x6e) {
        let c;
        if (!Story(0x3b)) { SetStory(0x3b); c = Clip(); } else { c = Clip(); p.X = -1000; p.Y = 0; p.Z = 5000; }
        BC0(2, c); _s.F |= 0x4000;
      }
    };
    Body[21] = () => {                                                  // 800FD71C chain leap
      const s = Step();
      if (s === 0 || s === 1) {
        if (s === 0) Next();
        if (Mark(2)) { _w.PlaySoundSet(_a, 10, 0); _w.PlaySound(_a, 2); C2C(0x14, 2); Next(); LeapAim(); Pose().Yw = u16(Pose().Yw - _s.Corr); }
        return;
      }
      if (s === 2) { if (Mark(3)) { C2C(0x15, 2); Next(); } Lunge(1); return; }
      if (s !== 3) return;
      if (Mark(1)) {
        if (Dist() < 0x1771) { _a.Flags &= 0xffff7fff; _s.F &= 0xfffdfffb; BC0(1, 4); }
        else { C2C(0x13, 4); SetStep(1); }
      }
      Lunge(1);
      if (!(_s.F & 0x40) && CI() === 0x3dd && InView() && Dist() <= 3000 && Attackable()) { _w.PlaySound(_a, 3); Hurt(7); }
    };
    Body[22] = () => {                                                  // 800FDBB0 ambush (spawn ids 0xEB / 0xEC / 0x97 / 0x98)
      const s = Step(), id = _a.SpawnId;
      if (s === 0) {
        if (id === 0xeb) _w.Ambush = 0; else if (id === 0xec) _a.Flags |= 0x8000;
        _a.Parts = 0; _a.Scale = 0; _a.ShadowFlagD4 = 1; _s.F |= 0x1000000; Next(); return;   // 800FDC44: 800F84B4(a, 0)
      }
      if (s === 1) {
        if (id === 0xeb) { if (Story(0x44)) Next(); }
        else if (id === 0x97 || id === 0x98) { if (Story(0x60)) Next(); }
        else if (id === 0xec) { if (_w.Ambush) Next(); }
        return;
      }
      if (s === 2) { if (Mark(2)) { C2C(0x14, 2); _a.Scale = 0x1000; Next(); } return; }
      if (s === 3) { if (CI() === 0x3d0) { _a.Active = 0; _s.Step = 400; _s.Frames = 0x14; Next(); } return; }   // 800FDD68
      if (s === 4) {
        // 800FDDFC / DE24 / DEB8 / DF20 / DF9C: at 5 every id shows the shadow again and clears +0x8B4
        if (_s.Frames === 5) { if (id === 0xec) _a.Flags &= 0xffff7fff; _a.ShadowFlagD4 = 0; _a.F8B4 = 0; }
        if (_s.Frames === 10) {
          if (id === 0x98) { if (!Story(0x4f)) SetStory(0x66); SetStory(0xb0); }
          else if (id === 0x97) { if (!Story(0x4e)) SetStory(0x65); SetStory(0xb0); }
          else if (id === 0xeb) { if (!Story(0x4a) && typeof padRumble === 'function') padRumble(0xff, 0xff, 0x16, 9); SetStory(100); }   // 800FDF20
        }
        Fall(); return;
      }
      if (s === 5) { Fall(); return; }
      if (s === 6 && Mark(1)) { C54(3, 0x11, 2); _s.F = (_s.F & 0xfefffc7f) | 2; _a.Mode = 1; if (id === 0xeb) _w.Ambush = 1; }
    };
    Body[24] = () => {                                                  // 800FE210 long run
      const s = Step();
      if (s === 0) { if (Started()) { _s.Speed = Stat(1); _s.Cnt = 0; Next(); _s.Close = 0; } return; }
      if (s === 1) { const d = Rot(Pose(), -100); _s.Sv = V(d.X * 0x3c + PP().X, 0, d.Z * 0x3c + PP().Z); Next(); return; }
      if (s === 3) { _s.F |= 0x100004; C54(1, 0x16, 4); return; }
      if (s !== 2) return;
      Walk(); Arc(_s.Sv);
      if ((_w.FrameCounter & 3) === 0 && isqrt((Pos().X - _s.Sv.X) ** 2 + (Pos().Z - _s.Sv.Z) ** 2) < 2000) Next();
      if (!(_a.Flags & 0x20)) return;
      const y = Pose().Yw;
      Pose().Yw = (y + 0x400) & 0xfff; let [i4] = Probe1D(-_a.Gait);
      Pose().Yw = (Pose().Yw - 0x800) & 0xfff; let [i5] = Probe1D(-_a.Gait);
      Pose().Yw = y;
      let d = 0;
      if (!(_s.F & 0x4000) && ((i4 !== -1 && i5 !== -1) || Rb() < 0xb2)) { i4 = 0; i5 = 0; }
      if (i4 === -1) d = 0x2c;
      else if (i5 === -1) d = -0x2c;
      else {
        if (Ledge() > -1) { Run(); return; }
        if (_s.H < -0xb9f && !Ceil()) { if (!(_s.F & 0x4000)) BC0(8, Clip()); else Next(); }
      }
      Pose().Yw = u16(Pose().Yw + d);
    };
    Body[25] = () => {                                                  // 800FE56C hesitate
      if (Step() === 0) { _s.Cnt = 0x96; _s.F &= 0xffefffff; Next(); }
      else if (Step() !== 1) return;
      let run = true;
      if (!InView()) {
        if (--_s.Cnt > 0) run = false;
        else if (Rb() < 0x7f) { C54(4, 0x11, 4); _s.F &= 0xfffaffff; run = false; }
      }
      if (run) Run();
      Flick();
    };
    Body[26] = () => {                                                  // 800FE700 hidden
      if (Step() === 0) { Pose().P = 0; Pose().Yw = 0; Pose().R = 0; _a.Parts = 0; _a.Scale = 0; _a.ShadowFlagD4 = 1; _a.Flags |= 2; Next(); }   // bytes 1..n = 0, inlined; 800FE754: +0xD4 = 1
      else if (Step() === 2) { _a.Scale = 0x1000; _a.Flags &= ~2; BC0(0x13, Clip()); }
    };

    // ---- prologues (0x800FF6E0); the others are `jr ra`
    const Pro = [];
    Pro[0] = () => { if ((_s.F & 1) && (Countdown(), _s.F & 1)) Wake(); };   // 800FA6B8
    Pro[1] = Climb;                                                     // 800FA7D4
    Pro[2] = () => { if (!Climb()) Wake(); };                           // 800FAA34
    Pro[3] = () => { if (!Climb() && !GiveUp()) Decide(); };            // 800FACF8
    Pro[4] = () => { if (InView()) Decide(); };                         // 800FB0F0
    Pro[8] = () => {                                                    // 800FBCA8 -> 800F9100: turn to the wall
      if (_s.F & 0x400) { _s.Yl = u16(_s.Yl - 0x20); if (s16(_s.Yl) < 0) { Pose().Yw = _s.Yh; _s.F &= ~0x400; } else Pose().Yw = u16(Pose().Yw + 0x20); }
      if (_s.F & 0x800) { _s.Yl = u16(_s.Yl - 0x20); if (s16(_s.Yl) < 0) { Pose().Yw = _s.Yh; _s.F &= ~0x800; return; } Pose().Yw = u16(Pose().Yw - 0x20); }
    };

    // 800FE9CC: the tongue
    function Tongue() {                                                 // 800FE9CC; display bytes of OBJ_71 (+0x00..)
      const N = 10, B = _a.TB || (_a.TB = new Uint8Array(N + 1));       // +0x1D0 = 10; 80077738 clears every byte
      switch (_s.Phase) {
        case 1: _a.TongueOn = true; _s.Phase++; break;                  // parent +0x1CC = coord 16, pose FF7CC (0x800, 0, 0x500)
        case 2: _s.Links = N; B[N] = 1; _s.Phase++; break;
        case 3:
          if (!(_a.Flags & 0x10)) {
            B[_s.Links] = 0; _s.Links--;
            if (_s.Links === 4 && InView() && Cone(0xc) && Dist() < 0x9c5 && Attackable()) Hurt(8);
            if (_s.Links === 0) { _s.Links = 1; _s.Phase++; }
            B[_s.Links] = 1;
          } else { _s.Phase = 6; _s.Links--; }
          break;
        case 4: case 5: _s.Phase++; break;
        case 6:
          if (InView() && Cone(0xc) && Dist() <= 0xdac && Attackable()) Hurt(8);
          _s.Phase++; break;
        case 7:
          B[_s.Links] = 0; _s.Links++;
          if (_s.Links === N) _s.Phase = 0; else B[_s.Links] = 1;
          break;
      }
    }
    function Speed() {                                                  // 800FECC0: rubber-banding
      let g = s16(_s.Speed);
      const d = Dist();
      if (d > 5000) {
        if (d < 0x2711) g = s16(Math.trunc(g * 6 / 5));
        else if (d < 0x3a99) g = s16(Math.trunc(g * 3 / 2));
        else if (d < 0x4e21) g = s16(Math.trunc(g * 7 / 4));
        else g = s16(g << 1);
      }
      _a.Gait = g < -0x7f ? -0x7f : g;
    }

    // 800FA49C / 800FA600: the hit
    function Sum() {
      const q = _a.DamageQueue, n = q.length;
      let pick = 0;
      for (let i = 0; i + 1 < n; i++) { pick = i; if (q[i + 1][2] < q[i][2]) pick = i + 1; }
      _a.HitPick = pick;
      _s.F &= 0xffff7fff;
      for (let i = 0; i < n; i++) {
        const d = q[i][0];
        if (Ceil()) {
          if (_s.Win === 0) { _s.Win = 0x3c; _s.WinDmg = 0; }
          else { _s.WinDmg += d; if (_s.WinDmg > 99) { _s.Win = 0; _s.F |= 0x8000; } }
        }
        if (d > 0x1e) _s.F |= 0x8000;
        _a.Health = s16(_a.Health - d);
        if (_a.Health < 1) return false;
      }
      return _a.Health > 0;
    }
    function Flinch() {                                                 // 800FA174
      if (Ceil()) { if (!(_s.F & 0x8000)) return; C54(0xe, 0xb, 4); _a.Flag862 = 5; _a.Mode = 2; return; }
      if (Pos().Y < 0) { C54(0xc, 0x12, 2); _a.Flag862 = 6; _a.Mode = 2; return; }
      const c = Clip(), dir = (_a.DamageQueue[_a.HitPick] || [0, 0])[1];
      let took = false;
      if (c === 0xe || c === 8) {
        if (_a.Mode === 2 || _a.Mode === 3) return;
      } else if (c === 0x14 || c === 0x15) {
        if ((Rnd() & 7) === 0) { C54(0x10, 0xe, 0x10); _a.Flag862 = 8; took = true; }
      } else if (dir === 0 || dir === 7) {
        if (Rb() <= 0xb) { C54(0x10, 0xe, 0x10); _a.Flag862 = 8; took = true; }
      } else if (dir === 3 || dir === 4) {
        if (Rb() <= 0xb) { C54(0x11, 8, 0x10); _a.Flag862 = 2; took = true; }
      } else return;                                                    // 1, 2, 5, 6
      if (took) _a.Mode = 2;
      _s.F &= 0xffff7fff;
    }
    function Die() {                                                    // 800FA374
      if (_a.Mode === 3) return;
      if (Ceil()) { C54(0xf, 0xf, 2); _a.Flag862 = 0; _a.Mode = 3; return; }
      if (Pos().Y < 0) { C54(0xc, 0x12, 2); _a.Flag862 = 6; _a.Mode = 3; return; }
      const dir = (_a.DamageQueue[_a.HitPick] || [0, 0])[1];
      if (dir === 0 || dir === 1 || dir === 6 || dir === 7) { C54(0x10, 0xe, 0x10); _a.Flag862 = 8; }
      else { C54(0x11, 8, 0x10); _a.Flag862 = 2; }
      _a.Mode = 3;
    }
    function OnHit() {
      _a.Flags &= ~0x10;
      if (!Sum()) {
        if (!(_s.F & 0x1000000)) { _w.PlaySound(_a, 2); Die(); }
        else { _a.Health = 1; _s.F |= 0x2000000; }
      } else { _w.PlaySound(_a, 1); Flinch(); }
      _a.DamageQueue = [];
      if (_a.TB) _a.TB.fill(0);                                         // 800FEC78: display bytes only; phase and links run on
    }

    // 800F83CC: the step sound (12, 5). The game: every 32 frames on clip 1 (crawl) and every 16 on clips 2 / 0x11 (run)
    // off the frame counter 0x800635A0. With lkSteps (not the game) on the limb contacts instead: the drawn state's phase
    // ci + (ticks in this key + 1) / (frames a key), part 0 (+0x1D4), fired when it passes a contact (port0d.js 'anim').
    // Both cued ahead by the output latency (sound.js sndCueFrac / sndCueFc; from the fork): a contact moves back by the
    // latency in ticks x this tick's phase step; the frame-counter rule reads the counter that many ticks on.
    function Steps() {
      const c = Clip();
      if (r0dContactSteps()) {
        const R = R0D_STEPS[c], k = R && _a.Anim.Key(0);
        if (!k || k[0] === 0xFFFF || k[0] < R.s || k[0] >= R.s + R.n) { _s.Stp = null; return; }
        const ph = x => ((x - R.s) % R.n + R.n) % R.n, o = _s.Stp;
        const same = o && o.c === c, t = same && o.ci === k[0] ? o.t + 1 : 0, f = same && o.ci !== k[0] ? o.t + 1 : same ? o.f : R.f;
        const q = ph(k[0] + Math.min((t + 1) / f, 1));
        if (same) {
          const d = ph(q - o.q + R.s);
          const cue = d < R.n / 2 && typeof sndCueFrac === 'function' ? d * sndCueFrac() : 0;
          if (d > 0 && d < R.n / 2 && R.at.some(x => { const e = ph(ph(x - cue) - o.q + R.s); return e > 0 && e <= d; })) _w.PlaySoundSet(_a, 12, 5);
        }
        _s.Stp = {c, ci: k[0], t, f, q};
        return;
      }
      const m = c === 2 || c === 0x11 ? 0xF : c === 1 ? 0x1F : -1;
      if (m > 0 && (typeof sndCueFc === 'function' ? sndCueFc(_w.FrameCounter, m) : !(_w.FrameCounter & m))) _w.PlaySoundSet(_a, 12, 5);
    }

    // 800FF088: the tick
    function Tick(a, w) {
      _a = a; _w = w; _s = S(a);
      if (a.Mode === 0) a.Mode = 1;
      const pro = Pro[a.SubState], body = Body[a.SubState];
      if (a.Mode === 1) {                                               // 800FE7E0: the step sound, then the body
        Steps();
        if (pro) pro();
        if (a.PendingSubState < 0 && body) body();
      } else if (a.Mode === 2 || a.Mode === 3) {                        // 800FE87C / 800FE92C
        if (a.Mode === 2) { a.DamageQueue = []; a.Flags &= ~0x10; }
        if (pro) pro();
        if (a.PendingSubState < 0 && body) body();
      }
      if (a.Mode >= 1 && a.Mode <= 3) {
        const k = Key();
        // ci == +0x0E: also the commit tick (key [0xFFFF, ...]; 8007FFA4 sets ci = srcii there; pmove.js s1_0: every
        // blend stretch starts at the run's first tick, 0 moves in 1113 ticks while ci == srcii)
        if (k ? (k[0] === 0xFFFF || !!(k[2] & 0x400)) : a.Anim.clipFrames === 0) { a.Velocity.X = 0; a.Velocity.Z = 0; }
      }
      Tongue();
      Speed();
      if (a.Flags & 0x10) OnHit();
      else if ((_s.F & 0x3000000) === 0x2000000) { a.Health = 0; _s.F &= 0xfdffffff; a.DamageQueue = []; OnHit(); }
      // 800FEDDC: the shadow height. S+0xC bit 0x1000 (the crash-in from above): Y - 3000 and hidden; else 0 when
      // upside down (pitch +0x1C4 == 0x800: on the ceiling, so the shadow stays under it there), else Y (on the floor)
      if (_s.F & 0x1000) { a.ShadowY = (Pos().Y - 3000) | 0; a.ShadowFlagD4 = 1; }
      else a.ShadowY = Pose().P !== 0x800 ? Pos().Y | 0 : 0;
      if (Ceil() && _s.Win !== 0 && --_s.Win < 0) _s.Win = 0;
      if (a.PendingSubState >= 0) { a.SubState = a.PendingSubState; a.HandoffMark = 0; a.PendingSubState = -1; }   // 8007FF80
    }
    return {Tick, Scratch: S, HitDir};
  }
  return {makeImage, Rot, HitDir};
})();

// ---- viewer host (shares r21World with rec21.js)
const R0D_SPEEDS = [16, -16, -48];
const r0dRev = {};                                                      // <id>.rev.bin: graph poses (trace_clips.py)
['OBJ_0D', 'OBJ_0E'].forEach(id => fetch(`models/${id}.rev.bin`, {cache: 'no-store'}).then(r => r.ok ? r.arrayBuffer() : null).then(b => { if (b) r0dRev[id] = b; }).catch(() => {}));                                  // trace_clips.py SPEEDS
let r0dGroup = null, r0dImage = null, r0dStory = new Set();
function r0dHit(v, dmg) {
  const A = v.r0d; if (!A || evDormant(v)) return false;
  A.DamageQueue.push([dmg, R0D.HitDir((evPlayer.yaw + 0x800) & 0xfff, A.Pose.Yw), 0]);   // +0x330 / +0x32B / +0x33A
  A.Flags |= 0x10; return false;
}
// The tongue: OBJ.DAT 0x71, one object per length (object 0 = 2611 units, 9 = a stub). Drawn like every actor
// (8006D840 list, 8006Dxxx: object i only while display byte i != 0). Its coordinate: the zeroed template
// (0x800B45E0) -> position 0, pose FF7CC (0x800, 0, 0x500), parent = the Licker's coordinate 16 (+0x16C + 0x500);
// each object's coordinate is identity under it (80077738 sets their super to +0x180).
let r0dTongueMeta = null, r0dTongueBake = null;
fetch('models/OBJ_71.json').then(r => r.json()).then(m => fetch('models/OBJ_71.bin').then(r => r.arrayBuffer()).then(b => { r0dTongueMeta = [m, b]; })).catch(() => {});
// Option r0dBake (NOT THE GAME, default on; BUGS 12): the user's hand-corrected tongue, baked out of Blender for psxprev
// (psxprev Common/Parsers/LickerTongueBake.cs; LickerTongue.bin copied as models/OBJ_71_bake.bin). The shipped stages
// have degenerate polygons, split vertices, wrong seam normals, missing polygons and UVs that drift a texel between
// stages. "LTNG", u32 version 1, u32 stages (10), per stage u32 triangles, then per corner float x y z nx ny nz u v in
// psxprev's coordinate-16 space: the shipped vertices turned half a turn about (-0.5557, 0.8314, 0) (OBJDATParser
// TongueAxis). That turn is its own inverse, so H x bake is the object's own space, and the bake rides every matrix the
// shipped mesh does. Measured 2026-10-19: stage 9 = shipped stage 9 under H to 0.00, stage 0 moved 41 units, stages
// 1-3 reshaped by up to ~1000; u, v in page texels (stage 9: 39.001 = shipped 39).
fetch('models/OBJ_71_bake.bin').then(r => r.ok ? r.arrayBuffer() : null).then(b => {
  if (!b) return;
  const dv = new DataView(b);
  if (dv.getUint32(0, true) !== 0x474E544C || dv.getUint32(4, true) !== 1) return;
  const l = Math.hypot(-0.5557, 0.8314), x = -0.5557 / l, y = 0.8314 / l;
  const H = [2 * x * x - 1, 2 * x * y, 0, 2 * x * y, 2 * y * y - 1, 0, 0, 0, -1];
  const out = []; let o = 12;
  for (let s = 0, n = dv.getUint32(8, true); s < n; s++) {
    const t = dv.getUint32(o, true); o += 4;
    const F = new Float32Array(b.slice(o, o + t * 96)); o += t * 96;
    for (let i = 0; i < F.length; i += 8) for (const k of [i, i + 3]) {
      const a = F[k], c = F[k + 1], d = F[k + 2];
      F[k] = H[0] * a + H[1] * c + H[2] * d; F[k + 1] = H[3] * a + H[4] * c + H[5] * d; F[k + 2] = H[6] * a + H[7] * c + H[8] * d;
    }
    out.push(F);
  }
  r0dTongueBake = out;
}).catch(() => {});
function r0dBakeOn() { const el = document.getElementById('r0dBake'); return !!r0dTongueBake && (!el || el.checked); }
const r0dTR = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0x800 * Math.PI / 2048, 0, 0x500 * Math.PI / 2048, 'YZX'));   // +0x1C4 like an actor: RotMatrixYZX
function r0dTongueBuild(v) { const g = r0dTongueMeshes(); v.o.add(g); return g; }
function r0dTongueMeshes() {           // one mesh per coordinate (all at rest = identity), hidden; also game mode's (gamevm.js gvmAtt)
  const [m, bin] = r0dTongueMeta, A = m.atlas, cols = A.w / 256;
  if (!m._tx) {
    m._tx = new THREE.DataTexture(new Uint8Array(bin, 0, A.w * A.h * 4), A.w, A.h, THREE.RGBAFormat);
    m._tx.magFilter = m._tx.minFilter = THREE.NearestFilter; m._tx.flipY = false; m._tx.needsUpdate = true;
    if (typeof tpModel === 'function') tpModel('OBJ_71', A, m._tx.image.data, m._tx);   // HD texture pack (roomopt.js)
  }
  const g = new THREE.Group(); g.matrixAutoUpdate = false;
  const bake = r0dBakeOn() && r0dTongueBake.length === m.coords ? r0dTongueBake : null;
  g.userData.bake = !!bake;
  for (let o = 0; o < m.coords; o++) {
    // per corner: position, uv, unit normal (object space, game axes), colour code (0x80 = 1.0), lit (corner flag 1)
    let n, P, uv, N, K, lit, Cs = null;
    if (bake) {
      const F = bake[o]; n = F.length / 8;
      P = new Float32Array(n * 3); uv = new Float32Array(n * 2); N = new Float32Array(n * 3);
      K = new Float32Array(n * 3).fill(128); lit = new Uint8Array(n).fill(1);   // every shipped tongue corner: lit, code 0x80
      for (let i = 0; i < n; i++) {
        P.set(F.subarray(i * 8, i * 8 + 3), i * 3); N.set(F.subarray(i * 8 + 3, i * 8 + 6), i * 3);
        uv[i * 2] = (F[i * 8 + 6] + 0.5) / A.w; uv[i * 2 + 1] = (F[i * 8 + 7] + 0.5) / A.h;   // the one tile (page 29)
      }
    } else {
      const C = m.corners.filter(c => c[3] === o); n = C.length; Cs = C;
      P = new Float32Array(n * 3); uv = new Float32Array(n * 2); N = new Float32Array(n * 3); K = new Float32Array(n * 3); lit = new Uint8Array(n);
      C.forEach((c, i) => {
        P.set([c[0], c[1], c[2]], i * 3);
        if (c[8] >= 0) { uv[i * 2] = ((c[8] % cols) * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(c[8] / cols) * 256 + c[10] + 0.5) / A.h; }
        N.set([c[4] / 4096, c[5] / 4096, c[6] / 4096], i * 3); K.set([c[11], c[12], c[13]], i * 3); lit[i] = c[14] & 1;
      });
    }
    const geo = new THREE.BufferGeometry(), col = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) col[i] = K[i] / 128;                // pre-lit: rgb / 128; lit corners: r0dTongueLight
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    const basic = (typeof actorDepthCue === 'function' ? actorDepthCue : x => x)(
      new THREE.MeshBasicMaterial({map: m._tx, vertexColors: true, alphaTest: 0.01, side: THREE.DoubleSide}));
    const mesh = new THREE.Mesh(geo, basic);
    mesh.userData.tl = {N, K, lit, basic};
    mesh.frustumCulled = false; mesh.visible = false; g.add(mesh);
    if (Cs && typeof actorStp === 'function') actorStp(mesh, Cs);   // semi faces' STP texels blend (events.js; the bake has no flags)
  }
  return g;
}
// BUGS 12 "tongue too bright (not lit)": every tongue corner is a lit primitive (flag 1, code 0x80), but the meshes were
// built at texel x 1 and never lit, beside a GTE-lit, depth-cued body. Lit now as the game lights an actor (events.js
// actorGteLight / rec16.js r16LegsLight: GTE NCCS, 0.25 + 0.376 x the three lights, x code / 128, the owner's ambient)
// from the world normal R x n, R = the mesh's rotation in game axes (9 floats, rows); depth-cued like the body
// (actorDepthCue). With enhanced lighting (owner.light 'flat', NOT THE GAME): Lambert with the mesh's own normals, the
// game's colours kept in gcol for the death's crossfade, as the Tyrant's legs.
function r0dTongueLight(mesh, R, owner) {
  const T = mesh.userData.tl; if (!T) return;
  const g = mesh.geometry, col = g.attributes.color.array, N = T.N, K = T.K, n = T.lit.length;
  const flat = !!(owner && owner.light === 'flat');
  if (flat) {
    if (!T.lam) {
      const b = T.basic;
      T.lam = new THREE.MeshLambertMaterial({map: b.map, vertexColors: true, alphaTest: b.alphaTest, side: b.side});
      if (typeof envMixPatch === 'function') envMixPatch(T.lam);
      if (T.otl && typeof otlMark === 'function') otlMark(T.lam, 0);    // game mode's actor-OT mark (gamevm.js gvmAttBuild)
      if (g.attributes.stp) actorStpPatch(T.lam);                       // the STP rule of basic (events.js actorStp)
    }
    if (!g.attributes.gcol) g.setAttribute('gcol', new THREE.BufferAttribute(new Float32Array(col.length), 3));
    mesh.material = T.lam; col.fill(1);
    const e = owner.envCol; if (e) T.lam.color.setRGB(e[0], e[1], e[2]);
  } else mesh.material = T.basic;
  if (!flat || owner.gmix) {
    const out = flat ? g.attributes.gcol.array : col, bk = owner && owner.amb;
    for (let i = 0; i < n; i++) {
      if (!T.lit[i]) { for (let j = 0; j < 3; j++) out[i * 3 + j] = K[i * 3 + j] / 128; continue; }
      const nx = N[i * 3], ny = N[i * 3 + 1], nz = N[i * 3 + 2];
      const wx = R[0] * nx + R[1] * ny + R[2] * nz, wy = R[3] * nx + R[4] * ny + R[5] * nz, wz = R[6] * nx + R[7] * ny + R[8] * nz;
      const l = Math.hypot(wx, wy, wz) || 1;                            // a coordinate may carry a scale
      let s = 0;
      for (const L of GTE_L) s += Math.max(0, (L[0] * wx + L[1] * wy + L[2] * wz) / l);
      const k = 0.376 * s;
      for (let j = 0; j < 3; j++) out[i * 3 + j] = Math.min(255, Math.floor(K[i * 3 + j] * ((bk ? bk[j] : 0.25) + k))) / 128;
    }
    if (flat) g.attributes.gcol.needsUpdate = true;
  }
  g.attributes.color.needsUpdate = true;
}
function r0dTongueDraw(v, A) {
  if (!r0dTongueMeta || !A.TB) return;
  if (v.tongue && v.tongue.userData.bake !== r0dBakeOn()) { v.o.remove(v.tongue); v.tongue = null; }   // option toggled
  const g = v.tongue || (v.tongue = r0dTongueBuild(v));
  g.visible = true;                                                     // game mode hides it (gamevm.js gvmBlend)
  // part entry j (byte j, object +0x30 + 8j, coordinate +0x2C + 8j) is OBJ_71 block j, on coordinate j - 1: read in
  // the game (7/2, both tongues: entry 0 has no coordinate, 1..10 = coordinates 0..9, 11 empty). Byte 10 is the stub
  // (mesh 9, 7 units long), byte 1 the full reach (mesh 0, 2611); mesh i was shown for byte i, one length off.
  g.children.forEach((mesh, i) => { mesh.visible = !!A.TB[i + 1]; });
  if (!A.TongueOn || !(v.W || v.revPose)) return;
  const nc = v.clip ? v.clip.n : v.meta.coords, M = v.revPose || v.W, k = v.revPose ? 16 * 12 : (v.f * nc + 16) * 12;
  if (16 >= nc) return;
  g.matrix.set(M[k], M[k + 1], M[k + 2], M[k + 9], M[k + 3], M[k + 4], M[k + 5], M[k + 10], M[k + 6], M[k + 7], M[k + 8], M[k + 11], 0, 0, 0, 1)
    .multiply(r0dTR);
  g.matrixWorldNeedsUpdate = true;
  // lit from the world normal: the body's turn (actorGteLight's RotY) x the tongue's matrix under the actor
  const e = g.matrix.elements, cs = Math.cos(v.o.rotation.y), sn = Math.sin(v.o.rotation.y);
  const r = [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
  const R = [cs * r[0] + sn * r[6], cs * r[1] + sn * r[7], cs * r[2] + sn * r[8], r[3], r[4], r[5],
    -sn * r[0] + cs * r[6], -sn * r[1] + cs * r[7], -sn * r[2] + cs * r[8]];
  for (const mesh of g.children) if (mesh.visible) r0dTongueLight(mesh, R, v);
}
// the five rooms where 800FEE88 forbids climbing (stage 1 room 0, 2/6, 2/9, 11/0, 13/2)
const R0D_NOCLIMB = [[1, 0], [2, 6], [2, 9], [11, 0], [13, 2]];
function r0dTick() {
  if (gameDrives() || typeof evActors === 'undefined' || !evGroup || evSeq || !evPlayer || typeof r21World !== 'function') return;
  if (r0dGroup !== evGroup) { r0dGroup = evGroup; r0dImage = R0D.makeImage(); }
  const w = r21World();
  let slot = 0;
  for (const v of evActors) {
    if (!v.e || (v.e.behaviour !== 0x0D && v.e.behaviour !== 0x0E) || evDormant(v)) continue;
    if (!v.r0d) {
      const st = R0D_STAT[v.e.behaviour];
      const A = v.r0d = r1cActor(v, slot);
      const f16 = ((v.e.f16 | 0) << 16) >> 16, hp = st[2 + (f16 < 4 ? Math.max(f16, 0) : gameRand() & 3)];   // f16 < 4 is a fixed tier                    // 800832D0(actor, 2)
      // +0x866 is 0 at spawn: 800FECC0 sets it after the first body, so the game's first tick does not move (1/0 Licker:
      // gait 0 at f0, -36 from f1, position 8000 / 8000 / 7964; fork spawnkeys.js).
      Object.assign(A, {Type: v.e.behaviour, Active: 1, Parts: 1, Stat: st, Gait: 0, Health: hp, Turn350: 0, T354: 0, Scale: 0x1000,
        TongueLinks: 0, HitPick: 0, Pose: {P: 0, Yw: v.e.yaw & 0xfff, R: 0},
        SubState: R0D_VARIANT[v.e.f12 | 0] !== undefined ? R0D_VARIANT[v.e.f12 | 0] : 2});   // 80083530(actor, 0)
      A.Anim.Speed = 16;
      const key0 = A.Anim.Key.bind(A.Anim);
      A.Anim.Key = (part = A.Anim.Part) => {                                          // graph node: [ci, ti, marks, sid] per part
        if (!A.Anim.G || A.Anim.ChangePending) return key0(part);
        const n = A.Anim.G[A.Anim.node]; return [n[4 * part], n[4 * part + 1], n[4 * part + 2]];
      };
      A.Anim.Trace = function () { const c = v.meta.clips.find(k => k.clip === this.CurrentClip); return c && ((c.keys_m && c.keys_m[this.TK]) || c.keys); };
      A.Position = {X: v.e.x | 0, Y: v.e.y | 0, Z: v.e.z | 0};
      if (A.Position.Y < -2999) { A.Pose.P = 0x800; A.Flags |= 0x8200; }   // 800FEE88: ceiling
      else if (A.Position.Y < 0) { A.Pose.P = 0xfc00; A.Pose.R = 0x400; A.Flags |= 0x8000; }   // wall
      if (v.park) { A.Mode = v.park.Mode; A.Pose = {P: 0, Yw: 0, R: 0}; A.ShadowFlagD4 = 1; }   // a load switch's writes (controls.js navLoadActor)
      const sc = r0dImage.Scratch(A);
      sc.Speed = st[0];
      if (R0D_NOCLIMB.some(([s, r]) => s === w.Stage && r === w.Room)) sc.F |= 0x4000;
      v.baseY = v.o.position.y - A.Position.Y;
      if (v.php !== undefined) { v.php = hp; v.phpMax = hp; }
    }
    slot++;
  }
  w.Sight = typeof nav !== 'undefined' ? nav.sight : [];
  w.SightH = typeof nav !== 'undefined' ? nav.sightH || [] : [];
  w.Story = r0dStory;
  for (const v of evActors) {
    const A = v.r0d; if (!A || evDormant(v) || A.dead) continue;
    const an = A.Anim;
    // byte 0 of the actor (Active) is the model's animation clock: clear, object 0's GsSEQ (8007EC74) is not run
    if (A.Active === 0) {}
    else if (an.G) {                                                    // 8007EC74 at the part speed, from the exact state graph
      const nx = an.G[an.node][8];                                      // tick edge (the node holds the speed)
      if (nx >= 0) an.node = nx;
      an.clipFrames++;
    } else an.clipFrames = Math.max(1, an.clipFrames + (an.Speed >> 4 || 1));   // no graph: the AI never reverses this clip
    // 800807B4 runs 8007FDEC (+0x868) every frame, after 8007FFA4 and whatever +0x85C is; only the AI waits
    // (fork VM s12_12r: the commit-wait frame f72 read 5948, the viewer kept f71's 5992)
    if (r1cCommitWait(an)) { A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an); continue; }   // 8007FFA4: +0x85C 1 -> 2, no AI tick
    if (an.ChangePending) {                                             // 8007FFA4 commit (speed back to 0x10)
      an.CurrentClip = an.pending; an.Mode = an.spawn ? 0 : an.pendingMode || 0x80; an.ChangePending = false; an.Speed = 16;
      an.Off = A.Flag862 | 0; A.Flag862 = 0;                           // +0x862: parts 1..n start that many keys in
      an.srcKey = Math.max(an.clipFrames, 1); an.clipFrames = 0;
      const c = v.meta.clips.find(k => k.frames && k.clip === an.CurrentClip);
      an.length = c ? c.frames : 1;
      an.G = c && c.graph ? c.graph[an.TK] || null : null; an.node = 0;   // exact commit mode + offset only (GRAPH_MODES)
      an.GP = an.G ? c.graphPose[an.TK] : -1;
      recClip(v, an, !!an.G);                                           // restart + blend-in, unless the graph draws the pose
    }
    const rb = r0dRev[v.meta.id], nc = v.meta.revCoords;                 // the drawn pose follows the same player state
    v.revPose = an.G && rb ? new Float32Array(rb, (an.GP + an.node * nc * 12) * 4, nc * 12) : null;
    if (r1cHold(v, A)) { A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an); continue; }   // mode <= 1: the commit frame has no AI tick (+0x85C = 3); 8007FDEC still runs
    A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an);   // 8007FDEC (events.js)
    r0dImage.Tick(A, w);
    v.animStop = A.Active === 0;                                       // byte 0 clear: the next draw pass holds the pose
    // 80081F10 (bodyclip.js): the other actors (radius +0x8C0 = A.Stat[10] each) and the player's 600; touching the
    // player sets 0x80000. Only while moving (the velocity not all 0) and not 0x200000 / 0x8000, as the game.
    A.Flags = bodyClip(v, A.Velocity, A.Flags, A.Position.X, A.Position.Z);
    // 8007FCFC: slide X/Z through the walls, add Y raw, zero the velocity
    const st = navSlide(A.Position.X, A.Position.Z, A.Velocity.X, A.Velocity.Z);
    A.Position.X = st.x; A.Position.Z = st.z;
    A.Flags = st.blocked ? (A.Flags | 0x20) : (A.Flags & ~0x20);
    A.Position.Y += A.Velocity.Y;
    A.Velocity = {X: 0, Y: 0, Z: 0};
    v.o.position.set(A.Position.X, v.baseY + A.Position.Y, A.Position.Z);
    const s = x => ((x << 16) >> 16) * Math.PI / 2048;
    v.o.rotation.set(s(A.Pose.P), s(A.Pose.Yw), s(A.Pose.R), 'YZX');   // RotMatrixYZX = Ry * Rz * Rx (three.js 'YZX')
    // 8007FCFC -> 80083058(+0x180, +0x170): draw coord = the same RotMatrixYZX(+0x1C4) as 80083164's motion,
    // ScaleMatrix by +0x170 (only its X word is ever written: 0 flattens the model to no width), translation +0x198
    if (v.sx0 === undefined) v.sx0 = v.o.scale.x;
    v.o.scale.x = v.sx0 * A.Scale / 0x1000;
    v.o.visible = A.Scale !== 0;                                        // zero width draws nothing; skipping it avoids a singular normal matrix
    for (const c of v.o.children) if (c !== v.tongue) c.visible = A.Parts !== 0;   // the display bytes: the Licker's own objects
    r0dTongueDraw(v, A);
    if (v.php !== undefined) v.php = A.Health;
    if ((A.Flags & 0x4001) === 0x4001) { A.dead = true; v.dead = true; }
  }
  for (const v of evActors) { const A = v.r0d; if (!A || evDormant(v) || A.dead) continue; A.Flags = r1cInView(A); }   // 80080400 after the move (rec1c.js r1cInView)
}
gameEvery(r0dTick);
// The record-port actors' pose clock runs after every record host (events.js evAnimLate); rec0d.js is the last
// rec*.js in index.html, so this must stay the last registration of the record hosts.
gameEvery(evAnimLate);
