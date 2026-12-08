// ENEMPROG record 0x0C - the flying enemy of stage 9 room 2 (four spawns, flags 130-133, perched at
// Y -1456..-1856).
//
// Translated function by function from decomp/enemprog/enem0c.c (load base 0x800F8000,
// re-decomp/records/enemprog_0c.bin); every routine keeps its address as its name. Notes:
// re-decomp/notes/enemies/0C.md.
// Scratch 0x800FC44C + slot*0x2C: +0 wall side, +1 end bit, +2 dive style, +3 perched, +4 flight mode,
// +5 dead, +6 perch latch, +7 idle branch, +8 counted, +9 wake, +0xA T, +0xC C, +0xE idle count,
// +0x10 clip counter, +0x16 seed (BIOS rand at init, +1 every tick: the tick counter and the seed are
// the same word), +0x18 flight timer, +0x1C previous position.
// Globals: 800FC588 live count, 800FC584 woken count, 800FC58C placed-once.
// Stat table 0x800FC208: [-15, -30, 20, 20, 20, 20, 8, 8, 8, 0, 340]: health 20, damage type 6 = 8.
// 80011558 = rand * frame counter, signed: rand % 10 is negative about half the time, which makes the
// idle choice's default branch (sub 8) and the flight chooser's r < 0 branch (land) reachable.
// Room gate (stage 9 room 2): story bit 6 clear -> hidden; bit 0x3D clear -> hidden until the event
// _DAT_800B6390 & 3 (the walk bits) wakes them; bit 0x3D set -> the first actor is placed from 0x800FC3B0.
// r0cStory holds those (default clear, as on a fresh save).
// Sounds: the game's own calls through the world's PlaySound (sound.js sndFoe). Not modelled: effects 8009980C, 80081E94 / 800809D8,
// the separation-skip flag 0x8000. Byte 0 (Active) is the animation clock (host: animStop); part 4 is read in Perch and sub 7.
// (the wake globals _DAT_800B4058 and the trio 800635D0 / 8006356C / 80063570 are read: see Perch).
const r0cStory = {6: false, 0x3D: false, event6390: 0};
// The viewer's flags box (evFlag / navFlagSet) is the game's bank when it is loaded; r0cStory only stands in without it.
// The wake event is 800B6390 & 3, the player's walk bits (800778A0: Up -> bit 0, Down -> bit 1; events.js zg.b6390),
// not a shot: the crows come in only while the player moves (fork VM tools/vm/crowwake.js, 2026-10-05).
const r0cFlag = n => typeof evFlag === 'function' && typeof navFlagSet === 'function' ? !!evFlag(n) : r0cStory[n];
const r0cFlagSet = n => { if (typeof navFlagSet === 'function') navFlagSet(n); r0cStory[n] = true; };
const r0cWalk = () => typeof zg !== 'undefined' ? zg.b6390 : r0cStory.event6390;

const R0C = (() => {
  const s16 = v => (v << 16) >> 16;
  const u16 = v => v & 0xffff;
  const mod = (a, b) => a - Math.trunc(a / b) * b;
  const V = (X, Y, Z) => ({X, Y, Z});
  const Polar = (yaw, len) => evPolar(yaw, len);   // 8006FE90 with rot (0, yaw - 0x800, 0): events.js evRotv (was trunc / float sin * len; fork)
  const Side = (a, b, x, z) => (b.Z - a.Z) * (x - a.X) - (b.X - a.X) * (z - a.Z);   // 8007C740
  const sgn = v => v === 0 ? -1 : v / Math.abs(v);                     // x / |x|; 0 / 0 is -1 on the R3000
  const newScratch = () => ({Side: 0, EndBit: 0, Dive: 0, Perched: 0, Mode: 0, Dead: 0, Latch: 0, Idle: 0,
    Counted: 0, Wake: 0, T: 0, C: 0, E: 0, Cnt: 0, Seed: 0, FT: 0, Prev: null});

  function makeImage() {
    const slots = [];
    const G = {Live: 0, Woken: 0, Placed: 0};
    let _a = null, _w = null, _s = null;
    const S = a => slots[a.Slot];
    const Pos = () => _a.Position, PP = () => _w.PlayerPosition;
    const Rnd = () => Math.imul(_w.Rand(), _w.FrameCounter | 0);        // 80011558
    const Dist = () => _a.DistanceToPlayer, In = () => (_a.Flags & 0x40) !== 0;
    const Dead = () => _w.PlayerState === 3;                           // _DAT_800B7F6C == 3
    const Step = () => _a.HandoffMark, Next = () => { _a.HandoffMark++; };
    const End = n => _w.AnimMarker(_a, 1, n);
    function Req(sub, clip = sub, mode = 0x80) { _a.PendingSubState = sub; _a.Anim.Request(clip, mode); _a.Flags &= 0xFFFF7FF3; }
    const Vel = len => { const v = Polar(_a.Facing, len); _a.Velocity = V(v.X, 0, v.Z); };
    // every Y step moves the shadow record's height +0x8BC->+0xB0 (ShadowY, dropshadow.js) by the same amount
    const MoveY = d => { _a.Position.Y += d; _a.ShadowY = (_a.ShadowY | 0) + d; };
    function Hurt() { if (_w.PlayerState === 1 && !_w.GlobalBlockB87C8 && !_w.GlobalBlockA3040) _w.ResolveDamage(_a, 8); }

    // two-sided segment test shared by 800F81D0 and 800F8380
    function Cross(p, q) {
      const walls = _w.Walls; if (!walls) return -1;
      for (let i = 0; i < walls.length; i++) {
        const w = walls[i], A = {X: w[0], Z: w[1]}, B = {X: w[2], Z: w[3]};
        if (sgn(Side(A, B, p.X, p.Z)) * sgn(Side(A, B, q.X, q.Z)) < 0 && sgn(Side(p, q, A.X, A.Z)) * sgn(Side(p, q, B.X, B.Z)) < 0) return i;
      }
      return -1;
    }
    const Blocked = () => Cross(Pos(), PP()) !== -1;                     // 800F81D0
    const Probe = d => { const f = Polar(_a.Facing, -d); return Cross(Pos(), V(f.X * 20 + Pos().X, 0, f.Z * 20 + Pos().Z)); };   // 800F8380
    // 800F8594: wall avoidance with banking
    function Avoid(d, turn) {
      if (turn === 0) turn = s16(mod(Math.imul(_w.RandBios(), _s.Seed & 0xffff), 100) + 0x28);
      const i = Probe(d);
      if (i === -1) { _s.Side = 0; _a.Roll = 0; return; }
      if (_s.Side === 0) {
        const y = _a.Facing;
        _a.Facing = (y + 0x400) & 0xfff; const l = Probe(d >> 1);
        _a.Facing = (_a.Facing + 0x800) & 0xfff; const r = Probe(d >> 1);
        if (i === l) _s.Side = 1;
        else if (i === r) _s.Side = 2;
        else if (l === -1) _s.Side = r !== -1 ? 2 : (_s.Seed & 1) + 1;
        else if (r === -1) _s.Side = 1;
        else _s.Side = _w.WallDistance(i, Pos()) < 1000 ? (_s.Seed & 1) + 1 : 0;
        _a.Facing = y;
      }
      if (_s.Side === 1) { _a.Roll = -0x38; _a.Facing = s16(_a.Facing - turn); }
      else if (_s.Side === 2) { _a.Roll = 0x38; _a.Facing = s16(_a.Facing + turn); }
      _a.Facing &= 0xfff;
    }
    // the 200-probe steer inlined in 800F97BC and 800FA3E4
    function WallSteer() {
      if (Probe(200) === -1) { _s.Side = 0; _a.Roll = 0; return; }
      const f = Polar(_a.Facing, -100), p = Pos();
      if (Side(p, V(f.X + p.X, 0, f.Z + p.Z), PP().X, PP().Z) < 0) { _a.Roll = -0x38; _a.Facing = (_a.Facing - 0x30) & 0xfff; }
      else { _a.Roll = 0x38; _a.Facing = (_a.Facing + 0x30) & 0xfff; }
    }
    // 800F87FC: player inside the +-0x2C cone -> 0; else turn +-8 (+-0x30 in view); mode 1 only reports the side
    function Steer(mode) {
      const p = Pos(), r1 = Polar(s16(_a.Facing + 0x2C), 100), r2 = Polar(s16(_a.Facing - 0x2C), 100);
      if (Side(p, V(r1.X + p.X, 0, r1.Z + p.Z), PP().X, PP().Z) > 0 && Side(p, V(r2.X + p.X, 0, r2.Z + p.Z), PP().X, PP().Z) < 0) { _a.Roll = 0; return 0; }
      const f = Polar(_a.Facing, -100), neg = Side(p, V(f.X + p.X, 0, f.Z + p.Z), PP().X, PP().Z) < 0;
      if (mode !== 0) return neg ? -1 : 1;
      const t = In() ? 0x30 : 8;
      _a.Roll = neg ? -0x38 : 0x38;
      _a.Facing = (_a.Facing + (neg ? -t : t)) & 0xfff;
      return neg ? -t : t;
    }
    const Timer15 = () => s16((mod(Rnd(), 4) + 1) * 0xF);
    const FlightTick = () => {                                          // the +0x18 housekeeping
      if (u16(_s.FT) > 499) _s.FT = s16(mod(Rnd(), 300));
      _s.FT = s16(_s.FT - 1);
      return _s.FT === 0;
    };

    // 800F89DC: idle choice
    function IdleChoice() {
      _s.Perched = 0;
      if (Dead() && _s.E < 2) { _s.T = 0; _s.Idle = 1; _s.C = Timer15(); Req(0, 0, 0x40); _s.E++; return; }
      switch (mod(Rnd(), 10)) {
        case 0: case 1: _s.Idle = 0; Req(1, 1, 0x40); break;
        case 2: case 3: case 4: _s.T = 0; _s.Idle = 1; _s.C = Timer15(); Req(0, 0, 0x40); break;
        case 5: case 6: _s.Idle = 2; Req(2, 2, 0x40); break;
        case 7: case 8: _s.Idle = 3; Req(0, 0, 0x40); break;
        case 9: _s.Idle = 4; Req(10, 10, 0x40); _a.Flag862 = 7; break;   // +0x862 = 7 (800F89DC inline, never zeroed)
        default: _s.Idle = 5; Req(8, 8, 0x40);                                   // rand % 10 < 0
      }
    }
    // 800F8C7C: perch / wake
    function Perch() {
      let wake = false;
      if (_s.Wake === 1) { _s.Wake = 2; wake = true; }
      // wake: the room hook's 1 -> 2, or (visible) distance < 3000, or distance < 12000 while _DAT_800B4058 < -115
      // (the player running forward: events.js zg.b4058 = -150), or the trio 800635D0 && 8006356C >= 0 && 80063570 >= 0
      // (a shot this frame: events.js zAiming) at any distance (re-demo fork, redb-checked)
      else if (_a.Scale !== 0) {
        const d = Dist() >>> 0, noise = typeof zg !== 'undefined' ? zg.b4058 : -80, shot = typeof zAiming === 'function' && zAiming();
        wake = d < 3000 || (d < 12000 && noise < -115) || shot;
      }
      if (wake && !Dead()) {
        if (_s.Wake < 2) Req(7);
        else { _a.Scale = 0x1000; _s.Mode = 0; Req(7, 4, 0); }
        _s.T = 0; _s.Latch = 0; _a.Active = 1; return;
      }
      let st = Step();
      if (st === 0) {
        // part 4 (+0x1E4): ti <= ci -> latch (800F8C7C step 0)
        const k4 = _a.Anim.Key ? _a.Anim.Key(4) : null;
        if (k4 ? k4[1] <= k4[0] : _a.Anim.Frame <= _a.Anim.TotalFrames) { _s.Latch = 1; return; }
        _s.T = 0; Next(); if (_s.Latch === 0) _s.T = 0xF; st = 1;
      }
      if (st === 1) {
        _s.T = s16(_s.T + 1);
        if (_s.T < 0xF) { _a.Active = 0; return; }
        _a.Active = 1; Next(); _s.T = 0; st = 2;
      }
      if (st === 2) {
        _s.Latch = 0;
        if (!End(1)) return;
        _s.C = Timer15(); _a.Active = 0; Next(); st = 3;
      }
      if (st === 3) {
        _s.T = s16(_s.T + 1);
        if (_s.C <= _s.T) { _s.T = 0; _a.HandoffMark = 0; _a.Active = 1; IdleChoice(); }
        else _a.Active = 0;
      }
    }
    // 800F9650: flight mode chooser (thresholds by live count)
    function Chooser() {
      const r = mod((_s.Seed & 0xffff) + Rnd(), 10);
      let a = 1, b = 4, c = 300;
      if (G.Live > 0 && G.Live < 3) { a = 0; b = 0; c = 10; }
      else if (G.Live > 0 && G.Live < 5) { a = 1; b = 2; c = 0x32; }
      if (r < a) Req(3);
      else if (r < b) { _s.Mode = 0; _s.FT = s16(mod(Rnd(), c)); }
      else { _s.Mode = 1; _s.FT = s16(mod(Rnd(), 300) + 400); }
    }
    function Hunt() {                                                   // 800F97BC
      if (FlightTick()) Chooser();
      if (Blocked()) { Avoid(0x14, 0); return; }
      WallSteer();
      if (Step() === 0) {
        if ((_s.Seed & 1) === 0) { _s.Dive = 0; _s.C = s16((u16(_s.Seed) % 6 + 8) * 1000); }
        else { _s.Dive = 1; _s.C = s16((u16(_s.Seed) % 3 + 6) * 1000); }
        Next();
      } else if (Step() === 1) {
        if (Steer(0) === 0 && Dist() < _s.C) Req(6, 6, 8);
        else if (Dist() < 1000) { _s.Mode = 0; _s.FT = s16(mod(Rnd(), 100)); }
      }
    }
    function Circle() {                                                 // 800F9AD0
      if (FlightTick()) Chooser();
      Avoid(0x14, 0);
      let st = Step();
      if (st === 0) { _s.C = 0x800; Next(); st = 1; }
      if (st === 1) {
        _a.Facing = s16(_a.Facing + 0x100);
        _s.C = s16(_s.C - 0x100);
        if (_s.C > 0) return;
        Next(); st = 2;
      }
      if (st === 2 && (Probe(200) !== 0 || Dist() > 6000)) { _a.HandoffMark = 0; _s.Mode = 1; }   // != 0, not != -1: leaves at once
    }

    const Subs = [];
    Subs[0] = () => {                                                   // 800F9024
      if (_a.Anim.CurrentClip !== _a.SubState) { Req(_a.Anim.CurrentClip, _a.Anim.CurrentClip, 2); return; }
      if (_s.Idle === 1 && _s.Cnt > 1) { _a.HandoffMark = 3; _a.Active = 0; }
      if (sndCueEq(_s, 'q0', _s.Cnt, [0x16])) {                         // (cued) stage 9, flag 0x3D clear: the room bank's 3, else (7, 0)
        if (_w.Stage === 9 && !r0cFlag(0x3D)) { if (typeof sndSe === 'function') sndSe(6, 3, 127, 127); }
        else _w.PlaySoundSet(_a, 7, 0);
      }
      Perch();
    };
    Subs[1] = Subs[2] = () => Perch();                                  // 800F9228 / 800F9358
    Subs[3] = () => {                                                   // 800F9488 drop to the ground
      if (sndCueEq(_s, 'q3', _s.Cnt, [4])) _w.PlaySoundSet(_a, 11, 11);   // cued ahead (sound.js)
      if (!Dead()) Vel(-85);
      MoveY(0x28);
      if (_a.Position.Y >= 0) { if (_a.Position.Y > 0) { _a.Position.Y = 0; _a.ShadowY = 0; } Req(10); }   // 800F9488: both zeroed only above 0
    };
    Subs[4] = () => {                                                   // 800F9C58 fly
      if (sndCueEq(_s, 'qf', _s.Cnt, [3])) _w.PlaySoundSet(_a, 9, 2);    // the flap, cued ahead (sound.js)
      if (_s.Prev && _s.Prev.X === Pos().X && _s.Prev.Z === Pos().Z) _a.Facing = s16(_a.Facing + 0x20);
      Vel(In() ? -170 : -240);
      if (_a.Position.Y > -0x79E) MoveY(-0x2A);
      if (_a.Position.Y < -2000) MoveY(0x2A);
      if (_s.Mode === 1) Hunt();
      else if (_s.Mode === 0) { Avoid(0x14, 0); if (FlightTick()) Chooser(); }
      else if (_s.Mode === 2) { if (FlightTick()) Chooser(); Avoid(0x14, 0); _a.HandoffMark = 0; _s.Mode = 1; }
      else if (_s.Mode === 3) Circle();
    };
    Subs[5] = () => {                                                   // 800FA028 strike
      const st = Step();
      if (st === 0) { _w.PlaySound(_a, 4); Next(); Hurt(); }            // and effect 0xB
      if (st <= 3) { if (End(1)) Next(); }
      else if (st === 4 && End(1)) {
        if (Dead()) Req(3, 3, 0x20);
        else { _s.Mode = 0; _s.FT = s16(mod(Rnd(), 0x50)); Req(4, 4, 0x20); }
      }
    };
    Subs[6] = () => {                                                   // 800FA3E4 dive
      WallSteer();
      Vel(-170);
      const cone = Steer(0);
      const notFacing = ((Math.abs(s16(_w.PlayerFacing) - s16(_a.Facing)) - 0x401) & 0xffff) > 0x7FE;
      if (Step() > 9 && Dist() > 3000 && notFacing) { _s.Mode = 3; _s.FT = s16(mod(Rnd(), 100)); Req(4, 4, 0x20); return; }
      const Y = () => _a.Position.Y;
      const bail = () => { _s.Mode = 2; _s.FT = s16(mod(Rnd(), 300)); Req(4, 4, 0x20); };
      let st = Step();
      if (st === 0) {
        if (_s.Dive === 0 && Dist() > 5999) {
          // 8007C4D0: a fresh 3D distance (no joint offset, Y included), written over +0x868 (VM tools/vm/diff0c.js s9_2y0:
          // the stored 7559 against the game's 7798 gave C 114 for 106); divu by 0 gives 0xFFFFFFFF on the R3000
          const p = Pos(), q = PP(), dx = (p.X - q.X) | 0, dy = (p.Y - (q.Y | 0)) | 0, dz = (p.Z - q.Z) | 0;
          const d = sqrt0((Math.imul(dx, dx) + Math.imul(dy, dy) + Math.imul(dz, dz)) | 0), k = Math.trunc(((d - 3000) >>> 0) / 0xAA);
          _a.DistanceToPlayer = d;
          _s.C = s16((k ? Math.trunc(0x5DC / k) : -1) << 1);
          _a.HandoffMark = 10;
        } else _a.HandoffMark = 0x14;
        return;
      }
      // 0x14 drops 40 a frame to -1400 (then 0x15); both read the strike window the same frame (800FA3E4 ph 20 / 21:
      // the drop's own frames too, VM diff0c.js s9_2b / s9_2y0: the game struck or bailed from 0x14)
      if (st === 0x14 || st === 0x15) {
        if (st === 0x14) { MoveY(0x28); if (Y() > -0x578) Next(); }
        if (Dist() > 799 || Y() < -0x68F) return;
        if (notFacing || !In() || Dead()) bail(); else Req(5, 5, 0x20);
        return;
      }
      if (st === 10) {
        if (Y() < -500) MoveY(_s.C);
        if (Dist() < 3000) { Next(); st = 11; }
      } else if (st !== 11) return;
      if (st === 11) MoveY(-0x50);
      if (Dist() < 800) {
        if (Y() < -0x514 && Y() > -0x578) { Hurt(); OnHit(); return; }  // strikes, then runs its own hit routine
        if (cone !== 0 || notFacing || !In() || Dead()) bail(); else Req(5, 5, 8);
      } else if (Y() <= -0x673 && st === 11) Req(4, 4, 0x20);
    };
    Subs[7] = () => {                                                   // 800FAAFC take off
      _s.Perched = 1;
      // The counter +0x10 here counts on part 4 (+0x1E4), not part 1 (each body updates it itself; Tick skips its part-1
      // update for this sub-state): 0 while part 4's ti < ci, else +1 a tick until it equals ci; 80081B74(9, 2) at 12 and
      // 23. Part 4 of the take-off (clip 7, mode 0x80) holds 0 for 9 ticks and then cycles 1..32 (OBJ_0C keys rec[4]):
      // the flaps at commit + 20 / 31; the climb ends with that cycle (end bit below). Clip 4 at mode 0 (the woken path)
      // cycles 0..9: silent. (800FAAFC; re-demo fork, redb-checked)
      const k4 = _a.Anim.Key ? _a.Anim.Key(4) : null;
      if (k4) { if (k4[1] < k4[0]) _s.Cnt = 0; else if (_s.Cnt !== k4[0]) _s.Cnt++; }
      else if (_a.Anim.Frame < _a.Anim.TotalFrames) _s.Cnt = 0; else _s.Cnt++;   // no trace: part 1's frame count
      if (sndCueEq(_s, 'q7', _s.Cnt, [12, 23])) _w.PlaySoundSet(_a, 9, 2);   // cued ahead (sound.js)
      let st = Step();
      if (st === 0) { _s.FT = s16(mod(Rnd(), 100)); Next(); st = 1; }
      // st 1 -> 2 and the end bit read part 4 as well (ci < ti; bit 31 of its key[ti + 1], left in scratch +1 for the
      // next tick): the climb lasts part 4's 33-tick cycle, not part 1's 2-key loop (which ended it 10 ticks after the
      // commit, before the counter could reach 12)
      if (st === 1) { if (k4 ? k4[0] < k4[1] : _a.Anim.TotalFrames < _a.Anim.Frame) Next(); }
      else if (st === 2) {
        MoveY(-0x41); Vel(-170);
        if (_s.EndBit) Req(4, 4, 0x10);
      }
      if (u16(_s.FT) > 499) _s.FT = s16(mod(Rnd(), 300));
      _s.FT = s16(_s.FT - 1);
      _s.EndBit = (k4 ? _w.AnimMarker(_a, 4, 1) : End(1)) ? 1 : 0;
    };
    Subs[8] = () => {                                                   // 800FAF50
      if (!_s.Perched) { Perch(); return; }
      const c = _s.Cnt, side = Steer(1);                                // 800FAE04
      if (side === 0) { Req(7); return; }
      if (u16(c - 5) < 7) _a.Facing = s16(_a.Facing + (side < 1 ? -0x93 : 0x93));
      if (Step() === 0) { _s.T = 0; Next(); return; }
      if (Step() !== 1 || c !== 0xF) return;
      _s.T = s16(_s.T + 1);
      if (_s.T === 2) Req(7);
    };
    Subs[9] = () => { if (End(1)) Req(0xD, 0xD, 0x10); };                          // 800FB08C stun
    Subs[10] = () => {                                                  // 800FB218 landed
      if (Step() === 0) { if (_a.Anim.TotalFrames < _a.Anim.Frame) Next(); }
      else if (Step() === 1 && End(2)) {
        if (_s.Perched) {
          if (Dist() < 0x4A39 && !Dead()) { Req(8, 8, 0x10); return; }
          _s.E = 0;
        }
        IdleChoice();
      }
    };
    Subs[11] = () => {                                                  // 800FB458 death / get up
      if (_a.Health >= 1) { if (End(1)) Req(8, 8, 0x10); return; }
      let st = Step();
      if (st === 0) {
        if (_s.Dead) { _a.Flags |= 0x4000; _s.Dead = 0; G.Live--; _s.T = u16(_s.Seed) % 10; }
        Next(); st = 1;
      }
      if (st === 1) {
        if (_s.T !== 0) { if (_s.Cnt === 2) { _s.T = s16(_s.T - 1); Req(0xB, 0xB, 0xA0); } return; }
        Next(); st = 2;
      }
      if (st === 2) { if (_a.Anim.Frame <= _a.Anim.TotalFrames) return; Next(); st = 3; }
      if (st === 3) _a.Flags |= 5;
    };
    Subs[12] = () => {};                                                // 800FB794
    Subs[13] = () => {                                                  // 800FB898 fall
      let st = Step();
      if (st === 0) { _a.Flags |= 0x8000; _s.C = 10; Next(); st = 1; }
      if (st === 1) {
        MoveY(_s.C); _s.C = s16(_s.C + 2);
        if (_a.Position.Y < 0) return;
        _a.Position.Y = 0; _a.ShadowY = 0; Next(); st = 2;
      } else if (st !== 3) return;
      Req(0xB, 0xB, 0x10);
    };

    // 800F809C: hit (also called by the dive after its strike)
    function OnHit() {
      for (const [d] of _a.DamageQueue) _a.Health = s16(_a.Health - d);
      if (_a.Health < 1) _w.DropPickup(_a);
      const c = _a.Anim.CurrentClip;
      if (c === 10 || c === 12 || (c >= 0 && c <= 8)) { _w.PlaySound(_a, 1); Req(9, 9, 0x10); }   // and effect 0xB
      if (_a.Health < 1) { _a.Flags |= 2; _s.Dead = 1; }
    }

    // 800FBA9C: stage 9 room 2
    function RoomHook() {
      if (_w.Stage !== 9 || _w.Room !== 2) return;
      if (!r0cFlag(6)) { _a.Scale = 0; _s.Wake = 0; return; }
      if (!r0cFlag(0x3D)) {
        if (_s.Wake === 0) {
          if ((r0cWalk() & 3) === 0) { _a.Scale = 0; _s.Wake = 0; }
          else { _s.Wake = 1; G.Woken++; }
        } else if (_s.Wake === 2 && G.Woken === 4) r0cFlagSet(0x3D);
      } else if (G.Placed === 0) {
        const t = [[5080, 2494], [5276, 4518], [4066, 4988], [1734, 4974]][_a.Slot];
        if (t) { _a.Position.X = t[0]; _a.Position.Z = t[1]; }
        _a.Position.Y = 0; _a.ShadowY = 0; G.Placed = 1;
      }
    }

    // 800FBC38: the tick
    function Tick(a, w) {
      _a = a; _w = w; _s = S(a);
      _s.Seed = u16(_s.Seed + 1);
      RoomHook();
      if (!_s.Counted) { _s.Counted = 1; G.Live++; a.ShadowY = a.Position.Y; }   // 800FBC38: first tick, +0xB0 = Y
      // the clip counter every body updates first (+0x10)
      if (a.Mode >= 1 && a.Mode <= 3 && a.SubState === 7) { /* 800FAAFC counts on part 4 itself */ }
      else if (a.Anim.Frame < a.Anim.TotalFrames) _s.Cnt = 0;
      else if (_s.Cnt !== a.Anim.TotalFrames) _s.Cnt++;
      if (a.Mode === 0) a.Mode = 1;
      else if (a.Mode >= 1 && a.Mode <= 3) { const sub = a.SubState, h = Subs[sub]; if (h) h(); if (sub !== 7) _s.EndBit = End(1) ? 1 : 0; }   // 7 sets it from part 4
      if (a.Flags & 0x10) { a.Flags &= ~0x10; OnHit(); a.DamageQueue = []; }
      _s.Prev = {X: a.Position.X, Z: a.Position.Z};
      if (a.PendingSubState >= 0) { a.SubState = a.PendingSubState; a.HandoffMark = 0; a.PendingSubState = -1; }
    }
    // 800FBD68: init (runs for every actor at spawn, before any tick)
    function Init(a, w) { slots[a.Slot] = newScratch(); slots[a.Slot].Seed = w.RandBios() & 0xffff; G.Live = 0; G.Woken = 0; G.Placed = 0; }
    return {Tick, Init, Scratch: S, G};
  }
  return {makeImage};
})();

// ---- viewer host (shares r21World with rec21.js)
let r0cGroup = null, r0cImage = null;
function r0cHit(v, dmg) { const A = v.r0c; if (!A) return false; A.DamageQueue.push([dmg, 1]); A.Flags |= 0x10; return false; }
function r0cTick() {
  if (gameDrives() || typeof evActors === 'undefined' || !evGroup || evSeq || !evPlayer || typeof r21World !== 'function') return;
  if (r0cGroup !== evGroup) { r0cGroup = evGroup; r0cImage = R0C.makeImage(); }
  let slot = 0;
  const w = r21World();
  for (const v of evActors) {
    if (!v.e || v.e.behaviour !== 0x0C || evDormant(v)) continue;
    if (!v.r0c) {
      v.r0c = r1cActor(v, slot);
      // +0x318 = 80083530(actor, 0), the spawn's parameter row (80076E78): 1 for the 9/2 crows (fork VM crowwake.js: sub 1,
      // clip 4). With 0 the first tick's Subs[0] re-requested clip 4 into sub 4 and they flew off before the wake.
      Object.assign(v.r0c, {Health: 20, Roll: 0, Scale: 0x1000, Active: 1, SubState: typeof zParam === 'function' ? zParam(v)[0] | 0 : 1});
      v.r0c.Position.Y = v.e.y | 0;
      v.r0c.Anim.CurrentClip = 0;
      if (v.php !== undefined) { v.php = 20; v.phpMax = 20; }
      r0cImage.Init(v.r0c, w);
    }
    slot++;
  }
  const rm = typeof evData !== 'undefined' && evData && evData.rooms && evData.rooms[0];
  w.Stage = rm ? rm.stage : -1; w.Room = rm ? rm.room : -1;
  for (const v of evActors) {
    const A = v.r0c; if (!A || evDormant(v) || A.dead) continue;
    const an = A.Anim;
    if (A.Active !== 0) an.clipFrames++;                              // the last draw pass ran object 0's GsSEQ (byte 0)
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
    r0cImage.Tick(A, w);
    v.animStop = A.Active === 0;                                       // byte 0 clear: the next draw pass holds the pose
    A.Flags = bodyClip(v, A.Velocity, A.Flags, A.Position.X, A.Position.Z);   // 80081F10 (bodyclip.js)
    const st = navSlide(A.Position.X, A.Position.Z, A.Velocity.X, A.Velocity.Z);
    A.Position.X = st.x; A.Position.Z = st.z;
    A.Velocity = {X: 0, Y: 0, Z: 0};
    v.o.position.set(A.Position.X, A.Position.Y, A.Position.Z);
    v.o.rotation.set(0, ((A.Facing + 2048) & 0xfff) * Math.PI / 2048, s16r(A.Roll) * Math.PI / 2048, 'YXZ');
    v.o.visible = A.Scale !== 0;
    if (v.php !== undefined) v.php = A.Health;
    if (A.SubState === 11 && (A.Flags & 5) === 5) { A.dead = true; v.dead = true; }
  }
  for (const v of evActors) { const A = v.r0c; if (!A || evDormant(v) || A.dead) continue; A.Flags = r1cInView(A); }   // 80080400 after the move (rec1c.js r1cInView)
}
const s16r = v => (v << 16) >> 16;
gameEvery(r0cTick);
