// ENEMPROG record 0x21 - the jumping hunter with the grab-and-throw (behaviour 0x21, model EV_192).
//
// Translated function by function from the clean per-record dump decomp/enemprog/enem21.c (load base
// 0x800F8000, re-decomp/records/enemprog_21.bin); every routine keeps its address as its name.
// Arguments Ghidra dropped were read from the MIPS:
//   - 800F941C (evade choice) probes 5 (5000 units) ahead and passes that probe's wall index to
//     800F92C0 as its second argument: -1 -> sub 6 (side jump), a wall -> sub 16 (back jump).
//   - 800F832C calls 800F8250 with the same (actor, n) for both side probes.
// Host facts shared with rec1c.js: flag 0x40 = in view (zInView), the clip clock is the SDK's
// interpretation (Frame/TotalFrames/marker), Polar(yaw, len) = (-sin, -cos) * len.
// Stat table 0x800FC620: [-15, -30, 900, 900, 900, 900, 16, 0, 0, 0x2000, 800]; slot 6 (0x800FC62C) is
// overwritten with each hit's damage by 800F89E8 before 8008566C(actor, 6, 0) reads it back.
// Sounds: 0x21 calls 80081104(a, slot, id) / 80081990(a, slot, a1, a2), the explicit-slot forms of 80081010 / 80081B74,
// with its own slot rule: 3, or 5 when +0x84E is 0 (MIPS 800F8B44 / 800F8B64) - the reverse of 80081010's
// +0x84E * 2 + 3. w.PlaySoundSlot / w.PlaySoundSetSlot with slot -1 run them in the viewer's sound box (sound.js sndFoe).
// Not modelled: 800809D8 and 80074350 (unread), and
// the grab node +0x16C -> +0x538 (the player is pinned to the actor's root instead of that node).

const R21_STAT = [-15, -30, 900, 900, 900, 900, 16, 0, 0, 0x2000, 800];

const R21 = (() => {
  const s16 = v => (v << 16) >> 16;
  const mod = (a, b) => a - Math.trunc(a / b) * b;
  const R80011558 = w => Math.imul(w.Rand(), w.FrameCounter | 0);   // libc rand x frame counter (port21.js E.rand)
  const V = (X, Y, Z) => ({X, Y, Z});
  const Polar = (yaw, len) => evPolar(yaw, len);   // 8006FE90 with rot (0, yaw - 0x800, 0): events.js evRotv (was trunc / float sin * len; fork)
  // 8007C740: (Bz-Az)*(x-Ax) - (Bx-Ax)*(z-Az)
  const Side = (a, b, x, z) => (b.Z - a.Z) * (x - a.X) - (b.X - a.X) * (z - a.Z);
  const sgn = v => v === 0 ? -1 : v / Math.abs(v);

  const newScratch = () => ({Plan: 0, Started: false, InitDone: false, F4: 0, F6: 0, F7: 0, Grab: 0, Strafe: 0,
    Hits: 0, Roared: 0, T: 0, E: 0, Cnt: 0, Prev: 0, Last: 0, Saved: null});

  function makeImage() {
    const slots = [];
    let _a = null, _w = null, _s = null;
    const S = a => slots[a.Slot] || (slots[a.Slot] = newScratch());

    // ---- geometry
    // 800F805C: first wall the segment crosses (one-sided, zero counts as -1)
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
    // 800F8250: probe 1000*n along the actor's facing
    function Probe(n, yaw = _a.Facing) {
      const d = Polar(yaw, -100);
      return Cross(Pos(), V(d.X * 10 * n + Pos().X, 0, d.Z * 10 * n + Pos().Z));
    }
    // 800F832C: bit0 = +0x400 side blocked, bit1 = -0x400 side
    function SideProbe(n) {
      let r = Probe(n, (_a.Facing + 0x400) & 0xfff) !== -1 ? 1 : 0;
      if (Probe(n, (_a.Facing + 0xC00) & 0xfff) !== -1) r |= 2;
      return r;
    }
    // 800F83B4: the same from the player; bit1 = +0x400, bit0 = -0x400
    function PlayerSideProbe(n) {
      const p = PP(), probe = yaw => { const d = Polar(yaw, -100); return Cross(p, V(d.X * 10 * n + p.X, 0, d.Z * 10 * n + p.Z)); };
      let r = probe((_w.PlayerFacing + 0x400) & 0xfff) !== -1 ? 2 : 0;
      if (probe((_w.PlayerFacing + 0xC00) & 0xfff) !== -1) r |= 1;
      return r;
    }
    // 800F8588: player inside the actor's cone of +-w
    function Cone(w) {
      const p = Pos(), r1 = Polar(s16(_a.Facing - w), -100), r2 = Polar(s16(_a.Facing - w + 2 * w), -100);
      const a1 = V(r1.X + p.X, 0, r1.Z + p.Z), a2 = V(r2.X + p.X, 0, r2.Z + p.Z);
      return Side(p, a1, PP().X, PP().Z) > 0 && Side(p, a2, PP().X, PP().Z) < 0 ? 1 : 0;
    }
    // 800F87F4: actor inside the sector behind the player (+0x5DA .. +0xA26)
    function BehindPlayer() {
      const p = PP(), y1 = (_w.PlayerFacing + 0x5DA) & 0xfff;
      const r1 = Polar(y1, -100), r2 = Polar(y1 + 0x44C, -100);
      const a1 = V(r1.X + p.X, 0, r1.Z + p.Z), a2 = V(r2.X + p.X, 0, r2.Z + p.Z);
      return Side(p, a1, Pos().X, Pos().Z) > 0 && Side(p, a2, Pos().X, Pos().Z) < 0 ? 1 : 0;
    }
    // 800F8910: which side of the player's line the actor is on
    function PlayerLine() {
      const p = PP(), d = Polar(_w.PlayerFacing, -100), s = Side(p, V(d.X + p.X, 0, d.Z + p.Z), Pos().X, Pos().Z);
      return s === 0 ? 0 : s > 0 ? 1 : 2;
    }
    // 800F89B4: 1 unless the yaw difference is in [0x4E1, 0xB1F]
    const FacingBlock = () => ((Math.abs(s16(_w.PlayerFacing) - s16(_a.Facing)) - 0x4E1) & 0xffff) > 0x63E ? 1 : 0;
    // 800F869C: steer at the player (led by 1000*lead along the player's facing)
    function Steer(lead, turn) {
      let t = PP();
      if (lead !== 0) { const d = Polar(_w.PlayerFacing, -100); t = V(d.X * 10 * lead + t.X, 0, d.Z * 10 * lead + t.Z); }
      if (Cone(0x71)) return 0;
      const f = Polar(_a.Facing, -100), p = Pos();
      if (Side(p, V(f.X + p.X, 0, f.Z + p.Z), t.X, t.Z) < 0) turn = -turn;
      _a.Facing = (_a.Facing + turn) & 0xfff;
      return turn;
    }
    const Vel = (len, k = 1) => { const v = Polar(_a.Facing, len); _a.Velocity = V(v.X * k, 0, v.Z * k); };
    // 800F8AFC / 800F8B28: vertical move (negative Y is up) and the landing snap
    // Y and the shadow height +0x8BC->+0xB0 (ShadowY, dropshadow.js) move together; the landing tests the shadow's
    const Lift = d => { _a.Position.Y -= d; _a.ShadowY = (_a.ShadowY | 0) - d; };
    // The landing (800F8B28: 80081990(0x1B, 0x23)) is cued ahead: the fall is Y += T, T += k a tick, so the tick it
    // reaches 0 is known; LQ = the tick the cue expected it, and the landing itself stays silent near that tick (fork).
    const Land = k => {
      const now = GCLK.ticks;
      if ((_a.ShadowY | 0) < 0) {
        if (k && !(_s.LQ && _s.LQ >= now)) {
          let y = _a.ShadowY | 0, t = _s.T;
          for (let i = 1, c = sndCueTicks(); i <= c; i++) { y += t; t = s16(t + k); if (y >= 0) { if (i === c || !_s.LQ) { _s.LQ = now + i; SoundSet(0x1B, 0x23); } break; } }
        }
        return 1;
      }
      _a.Position.Y = 0; _a.ShadowY = 0;
      if (!(_s.LQ && now - _s.LQ >= -8 && now - _s.LQ <= 2)) SoundSet(0x1B, 0x23);
      _s.LQ = 0; return 0;
    };
    const Cue = n => Math.max(1, sndCueN(n));                          // a per-action T / E == n, sent ahead (never at 0)
    const Sound = id => _w.PlaySoundSlot(_a, -1, id);                  // 80081104(a, slot, id)
    const SoundSet = (a1, a2) => _w.PlaySoundSetSlot(_a, -1, a1, a2);  // 80081990(a, slot, a1, a2)
    const Dist = () => _a.DistanceToPlayer, In = () => (_a.Flags & 0x40) !== 0;
    const Gate = () => _a.Anim.Frame >= _a.Anim.TotalFrames;           // child +0x16 >= +0x14
    const End = () => _w.AnimMarker(_a, 1, 1);                         // 800F8A98(actor, 1, 1)
    const Step = () => _a.HandoffMark, Next = () => { _a.HandoffMark++; };
    // 800F8C34
    function Req(sub, mode = 0x80) {                                    // 800F8C34: +0x8B0 = mode, +0x862 untouched
      _s.Cnt = 0; _s.Roared = 0;
      _a.PendingSubState = sub; _a.RequestedClip = sub; _a.Anim.Request(sub, mode);
      _a.Flags &= 0xFFFF7FF3;
    }
    // 800F89E8: the damage is the argument itself (written into stat slot 6 first)
    function Hurt(dmg) { if (_w.PlayerState === 1 && !_w.GlobalBlockB87C8 && !_w.GlobalBlockA3040) _w.ResolveDamage(_a, dmg); }   // 800B7F6C == 1: player state

    // ---- decisions
    function OpenSpace() {                                              // 800F8C78
      if (Dist() >= 0x7D1) return 1;
      if (Probe(1) !== -1) return 2;
      return SideProbe(1) ? 3 : 0;
    }
    function Attack() {                                                 // 800F8CE8
      const r = mod(R80011558(_w), 100);
      let sub;
      if (OpenSpace() === 0 && r <= 0x27) sub = 0x16;
      else sub = Dist() < 0x9C5 && r < 0x46 ? 3 : 4;
      _s.Plan = 2; Req(sub, 0x40);
    }
    function Engage() {                                                 // 800F8DA0
      if (!Cone(0x71)) return 4;
      if (!In()) return 3;
      if (FacingBlock()) return 2;
      if (Dist() >= 2000) return 1;
      Attack(); return 0;
    }
    function Band(lo, hi, needRun, flag, pct, onTake, farRet, nearRet) {
      if (!Cone(0x71)) return 7;
      if (FacingBlock()) return 1;
      if (!In()) return 2;
      if (needRun && _a.SubState !== 2) return 3;
      if (Dist() >= hi) { _s[flag] = 0; return farRet; }
      if (Dist() <= lo) return nearRet;
      if (mod(R80011558(_w), 100) < pct) return 6;
      _s[flag] = 1; onTake(); return 0;
    }
    const HighLeap = () => Band(8000, 9000, true, 'F4', 60, () => { _s.Plan = 6; Req(5, 0x20); }, 4, 5);   // 800F8E14
    const FwdJump = () => Band(6000, 8000, true, 'F4', 60, () => Req(5, 0x20), 4, 5);                     // 800F8F24
    const Tackle = () => Band(5000, 6000, false, 'F6', 30, () => Req(9, 0x20), 3, 4);                     // 800F9028
    const Dash = () => Band(4000, 5000, false, 'F7', 60, () => { _s.Plan = 9; Req(5, 0x20); }, 3, 4);     // 800F911C
    function Backflip() {                                               // 800F9520
      if (Dist() >= 0x1389) return 1;
      if (!BehindPlayer()) return 2;
      if (!Cone(0x71)) return 3;
      _s.Plan = 8; Req(6, 0x10); return 0;
    }
    function Strafe(wall) {                                             // 800F92C0
      const b = PlayerSideProbe(1);
      if (b === 1) _s.Strafe = 2;
      else if (b === 2) _s.Strafe = 1;
      else if (b !== 0) { Req(wall === -1 ? 6 : 0x10, 0x20); return 1; }
      else {
        const l = PlayerLine();
        if (l === 1) _s.Strafe = FacingBlock() ? 2 : 1;
        else if (l === 0) _s.Strafe = (R80011558(_w) & 1) === 0 ? 2 : 1;
        else _s.Strafe = FacingBlock() ? 1 : 2;
      }
      Req(2, 2); return 0;
    }
    function Evade() {                                                  // 800F941C
      const r = mod(R80011558(_w), 100), wall = Probe(5);
      if (wall === -1) { if (r > 0x1D) return Strafe(wall), 0; Req(6, 0x20); }
      else { if (r > 0x3B) return Strafe(wall), 0; Req(0x10, 0x20); }
      return 0;
    }
    const WalkOrRun = () => { if (In()) { Req(2, 0x10); return true; } Req(1, 0x10); return false; };   // 800F94D4

    function Idle() {                                                   // 800F965C
      if (Step() === 0) { const r = R80011558(_w); _s.T = s16(mod(r, 0x14) + 0x14); Next(); }
      if (Step() === 1) { _s.T = s16(_s.T - 1); if (_s.T !== -1) return; Next(); }
      if (Step() === 2 && Engage() !== 0) WalkOrRun();
    }
    function Walk() {                                                   // 800F9764
      Vel(-80);
      if (FwdJump() && Tackle() && Backflip() && Engage()) { Steer(6, 0x20); if (In()) Req(2); }
    }
    function Run() {                                                    // 800F9800
      Vel(-180);
      if (HighLeap() && FwdJump() && Tackle() && Dash() && Engage()) { Steer(0, 0x80); if (!In()) Req(1, 0x10); }
    }
    // the rise helpers share one shape: vertical speed 400, -50 per frame, next step at the apex
    function Rise(then) {
      if (Step() === 0) { _s.T = 400; Next(); }
      if (Step() === 1) { Lift(_s.T); _s.T = s16(_s.T - 0x32); if (_s.T < 1) Next(); return; }
      if (Step() === 2) Req(then, 0);
    }
    function FwdRise() { Vel(-140); Steer(0, 0x80); _a.Velocity = V(_a.Velocity.X * 4, 0, _a.Velocity.Z * 4); Rise(0xE); }  // 800F98AC
    function FwdFall() {                                                // 800F99C0
      if (Step() === 0) { _s.T = 400; _s.E = 0; Next(); }
      if (Step() === 1) {
        Vel(-140, 3); Lift(-_s.T); _s.T = s16(_s.T + 0x32);
        if (Land(0x32) === 0) Next();
      } else if (Step() === 2) { if (End()) Next(); }
      else if (Step() === 3) { if (Engage()) Req(2); }
      Strike();
    }
    // the landing strike shared by FwdFall and LeapFall: frame 5 sound, frames 5-6 hit (2300, 20)
    function Strike() {
      if (_s.E === Cue(5)) Sound(0x14);                                // 800F99C0 / 800FA39C, the hit stays at 5
      if (_s.E === 5) StrikeHit(0x8FC, 0x14);
      else if (_s.E === 6) StrikeHit(0x8FC, 0x14);
      _s.E = s16(_s.E + 1);
    }
    function StrikeHit(range, dmg) {                                    // 800F921C
      if (!In()) return 1;
      if (FacingBlock()) return 2;
      if (Dist() >= range) return 3;
      if (!Cone(0x71)) return 4;
      Hurt(dmg); return 0;
    }
    function Brace() {                                                  // 800F9B7C
      if (Step() === 0) { _s.T = 5; Next(); }
      if (Step() === 1) { _s.T = s16(_s.T - 1); if (_s.T === -1 || End()) Next(); return; }
      if (Step() === 2) Req(10, 0);
    }
    function Circle() {                                                 // 800F9C60
      if (Step() === 0) {
        _a.Facing = (_a.Facing + (_s.Strafe === 1 ? 0x200 : -0x200)) & 0xffff;
        _s.T = s16(mod(R80011558(_w), 10) + 10); Next();
      }
      if (Step() === 1) {
        let reset = Probe(1) > -1 || !In();
        if (!reset) { _s.T = s16(_s.T - 1); reset = _s.T === -1; }
        if (reset) { _a.HandoffMark = 0; _s.Strafe = 0; _s.T = 0; _s.Plan = 1; }
      }
      Vel(-100, 4);
    }
    function SideRise() { Vel(-100, 4); Rise(0xF); }                    // 800F9DC4
    function Fall(finalPlan) {                                          // 800F9EC8 / 800FA0EC
      if (Step() === 0) { _s.T = 400; Next(); }
      if (Step() === 1) { Lift(-_s.T); _s.T = s16(_s.T + 0x32); if (Land(0x32) === 0) Next(); }
      if (Step() === 1 || Step() === 2) { if (End() && Engage()) Next(); return; }
      if (Step() === 3) { if (finalPlan) _s.Plan = 1; Req(2); }
    }
    function BackRise() { Vel(100, 4); Rise(0x12); }                    // 800F9FE8
    function LeapRise() {                                               // 800FA218
      Vel(-100); Steer(0, 0x80); _a.Velocity = V(_a.Velocity.X * 3, 0, _a.Velocity.Z * 3); Steer(0, 0x20);
      if (Step() === 0) { _s.T = 600; Next(); }
      if (Step() === 1) { Lift(_s.T); _s.T = s16(_s.T - 0x28); if (_s.T > 0) return; _s.T = 400; Next(); return; }
      if (Step() === 2) { Lift(-_s.T); _s.T = s16(_s.T + 0x1E); if (_a.Position.Y < -0xE10) return; Next(); return; }
      if (Step() === 3) Req(0xE, 0);
    }
    function LeapFall() {                                               // 800FA39C
      if (Step() === 0) {
        Vel(-100, 3); Steer(0, 0x20); Lift(-_s.T); _s.E = 0; _s.T = s16(_s.T + 0x1E);
        if (Land(0x1E) === 0) Next();
      } else if (Step() === 1) { if (End()) Next(); }
      else if (Step() === 2) { _s.Plan = 1; if (Engage()) Req(2); }
      Strike();
    }
    function CounterWait() {                                            // 800FA550
      if (Step() === 0) { _s.T = 10; Next(); }
      if (Step() !== 1) return;
      _s.T = s16(_s.T - 1);
      if (_s.T === -1) { _s.Plan = 1; if (Engage()) Req(2); }
    }
    function Flip() {                                                   // 800FA5FC
      if (Step() === 0) { _s.T = 600; _a.Facing = s16(_w.PlayerFacing + 0x800); Next(); }
      if (Step() === 1) {
        Vel(100, 4); Lift(_s.T); _s.T = s16(_s.T - 0x32);
        if (_s.T < 1) { _s.T = 200; Next(); }
        return;
      }
      if (Step() === 2) {
        Vel(100, 4); Lift(-_s.T); _s.T = s16(_s.T + 0x32);
        if (_a.Position.Y < -1000) return;
        // switches straight to sub/clip 15 by writing the child animation fields (no request)
        // 800FA5FC writes every part's track (part 0 too): +8 = -1, +0x10/+0x12 = the old +0x8B0, start + +0x862, then
        // +0x862 = 0, +0x85E = 15. No +0x85C, so no sit-out, no state 3 and no root shift whatever the old mode was;
        // the next anim tick plays key 0, as the host's commit at the top of the next frame does.
        _a.HandoffMark = 0; _a.SubState = 0xF; _a.Anim.Request(0xF, _a.Anim.Mode); _a.Anim.wait = 0; _a.Anim.inline = true;
      }
    }
    function FlipLand() {                                               // 800FA820
      if (Step() === 0) { _s.T = 200; Next(); }
      if (Step() === 1) { Vel(100, 4); Lift(-_s.T); _s.T = s16(_s.T + 0x32); if (Land(0x32) === 0) Next(); return; }
      if (Step() === 2) { if (End() && Engage()) Next(); return; }
      if (Step() === 3) { _s.Plan = 1; Req(2); }
    }

    // ---- sub-states
    const Footsteps = () => { if (sndCueAt(_s, 'qf', _s.Cnt, [3, 7])) SoundSet(0x10, 0x1E); };   // 800F8B90(3, 7, 0), cued
    const Subs = [];
    Subs[0] = () => { if (!Gate()) return;                              // 800FA968
      if (_s.Plan === 0) { if (In()) Req(0xB); return; }
      if (_s.Plan === 2) _s.Plan = 1; else if (_s.Plan !== 1) return;
      Idle(); };
    Subs[1] = () => { if (!Gate()) return; Footsteps(); if (_s.Plan === 1) Walk(); };                    // 800FAA00
    Subs[2] = () => { if (!Gate()) return; Footsteps();                                                   // 800FAA70
      if (_s.Plan === 2) { _s.Plan = 1; Run(); } else if (_s.Plan === 1) Run(); else if (_s.Plan === 4) Circle(); };
    Subs[3] = () => { if (!Gate()) return;                              // 800FAB24
      if (Step() === 0) { _s.T = 0; Next(); }
      else if (Step() === 1) Next();
      else if (Step() === 2 && End()) { _s.Plan = 1; Req(0); }
      if (_s.T > 0x10) StrikeHit(0x9C4, 0x19);
      if (_s.T === Cue(0x10)) Sound(0x14);
      _s.T = s16(_s.T + 1); };
    Subs[4] = () => { if (!Gate()) return;                              // 800FAC78
      if (Step() === 0) { _s.T = 0; Next(); }
      else if (Step() === 1) Next();
      else if (Step() === 2 && End()) { _s.Plan = 1; Req(0); }
      const t = _s.T;
      if (t === Cue(0x11)) Sound(0x15);
      if (t === 0x11) StrikeHit(0x6A4, 0x14);
      else if (t === 0x12) StrikeHit(0x898, 0xF);
      else if (t > 0x12 && t <= 0x17) StrikeHit(0xB54, 0xC);
      _s.T = s16(_s.T + 1); };
    Subs[5] = () => { if (!Gate()) return;                              // 800FADFC
      if (Step() === 0) { SoundSet(0x18, 0x22); Next(); }
      if (End()) { if (_s.Plan === 9) Req(0x14); else Req(0xC, 0); } };
    Subs[6] = () => { if (Gate() && End()) Req(0xD, 0); };                 // 800FAEE0
    Subs[7] = () => { if (!(Gate() && End())) return;                   // 800FAF3C
      if (_s.Plan === 4) Evade(); else if (Engage()) { _s.Plan = 1; Req(2, 0x10); } };
    Subs[8] = () => { if (!Gate()) return;                              // 800FAFE4
      if (Step() === 0) { Sound(0x17); Next(); }
      if (Step() === 1) { if (End()) { Sound(0x1A); Next(); } return; }
      if (Step() === 2) _a.Flags |= 7; };
    Subs[9] = () => { if (!Gate()) return;                              // 800FB0F4
      if (_s.Plan === 1) Brace(); else if (_s.Plan === 0) { _s.Plan = 1; Req(0xB); } else if (_s.Plan === 7) CounterWait(); };
    Subs[10] = () => { if (!Gate()) return;                             // 800FB198
      switch (Step()) {
        case 0: _s.T = 0; Next(); // fall through
        case 1: if (_s.T > 5) Next(); break;
        case 2:
          Vel(-100); Steer(0, 0x80); _a.Velocity = V(_a.Velocity.X * 4, 0, _a.Velocity.Z * 4);
          if (_s.T > 0x13) Next();
          if (StrikeHit(2000, 0x14) === 0) Sound(0x1D);
          break;
        case 3: if (End()) Next(); break;
        case 4: if (Engage()) { _s.Plan = 1; Req(2, 0x10); }
      }
      _s.T = s16(_s.T + 1); };
    Subs[11] = () => { if (!Gate()) return;                             // 800FB364
      if (!_s.Roared) { _s.Roared = 1; SoundSet(0x18, 0x22); }
      if (_s.Plan === 1) { if (End()) { _s.Plan = 1; Req(2); } }
      else if (_s.Plan === 0) { _s.Plan = 1; Req(0xB); } };
    Subs[12] = () => { if (!Gate()) return; if (_s.Plan === 1) FwdRise(); else if (_s.Plan === 6) LeapRise(); };   // 800FB48C
    Subs[13] = () => { if (!Gate()) return; if (_s.Plan === 4) SideRise(); else if (_s.Plan === 8) Flip(); };     // 800FB504
    Subs[14] = () => { if (_s.Plan === 1) FwdFall(); else if (_s.Plan === 6) LeapFall(); };                        // 800FB584
    Subs[15] = () => { if (_s.Plan === 4) Fall(false); else if (_s.Plan === 8) FlipLand(); };                     // 800FB5DC
    Subs[16] = () => { if (Gate() && End()) Req(0x11, 0x10); };               // 800FB62C
    Subs[17] = () => { if (_s.Plan === 4) BackRise(); };                // 800FB690
    Subs[18] = () => { if (_s.Plan === 4) Fall(true); };                // 800FB6C8
    Subs[20] = () => {                                                  // 800FB700
      Vel(-200); Steer(0, 0x80);
      if (Step() === 0) { Steer(0, 0x80); if (Gate()) { _s.T = 200; Next(); } }
      else if (Step() === 1 && Dist() < 0xFA1) Req(0x15, 0x20); };
    Subs[21] = () => {                                                  // 800FB7D0
      Steer(0, 0x40);
      if (Step() === 0) { Vel(-200); if (Gate()) { _s.T = 0; Next(); } }
      else if (Step() === 1 && End() && Engage()) { _s.Plan = 1; Req(2); }
      if (Step() >= 1 && _s.T === Cue(5)) Sound(0x14);
      if (_s.T === 5) StrikeHit(0xA8C, 0x19);
      else if (_s.T === 6) StrikeHit(0xA8C, 0x19);
      _s.T = s16(_s.T + 1); };
    Subs[22] = () => { if (!Gate()) return;                             // 800FB92C
      if (Dist() > 1999 && Engage()) { _s.Plan = 1; Req(2); }
      if (End()) Req(0x17, 0x10); };
    Subs[23] = () => { if (!Gate()) return;                             // 800FB9D0
      if (Step() === 0) {
        SoundSet(0x18, 0x22); Next(); _s.T = 0; _s.Grab = 1;
        _s.Saved = _w.SavePlayer(); _w.SetChildPlayback(_a, 4);
      }
      if (Step() === 1) {
        _w.PinPlayer(_a, (_a.Facing + 0x800) & 0xfff);
        if (_s.T === 0x18) _w.SetChildPlayback(_a, 1);
        if (_s.T === 0x2C) _w.SetChildPlayback(_a, 0x10);
        if (_s.T === Cue(0x39)) Sound(0x14);                           // heard as the throw starts (T > 0x38)
        if (_s.T > 0x38) { Next(); Hurt(0x32); }
      } else if (Step() === 2) {
        _w.ThrowPlayer(_a, (_a.Facing + 0x800) & 0xfff, 200);
        if (End()) { _s.Grab = 0; if (Engage()) { _s.Plan = 1; Req(2); } }
      }
      _s.T = s16(_s.T + 1); };

    // 800FBCCC: the hit handler
    function OnHit() {
      if (_s.Plan === 4) return;
      const k = s16(_a.SubState - 3);
      if ([2, 3, 6, 7, 9, 10, 11, 12, 13, 14, 15].includes(k)) return;
      let firstUnflagged = 0;
      if (k !== 0 && k !== 1) {
        const r = mod(R80011558(_w), 100), ps = _w.PlayerAction | 0;   // *800A8970
        if ((ps === 4 && r < 0x3C) || (ps > 3 && r < 0x14)) {
          _s.Plan = 7; _a.Flag862 = 2; Req(9, 2); _a.dodged = true; return;
        }
      }
      if (_a.SubState !== 0x17) {
        for (const [d] of _a.DamageQueue) _a.Health = s16(_a.Health - d);
        if (_a.DamageQueue.length && !_a.DamageQueue[0][1]) firstUnflagged = 1;
        if (_a.Health < 1) { _w.DropPickup(_a); _s.Plan = 5; Req(8); return; }
      }
      const ps = _w.PlayerAction | 0;
      if (ps < 4 && ps >= 0) {
        _s.Hits = (_s.Hits + 1) & 0xff;
        if (_s.Hits < 6) return;
        Evade();
      } else {
        _s.Hits = (_s.Hits + 2) & 0xff;
        if (_s.Hits > 5 || firstUnflagged) Req(7, 0x20);
      }
      if (_s.Hits > 5) { _s.Plan = 4; _s.Hits = 0; }
    }

    // 800FC220: the tick
    function Tick(a, w) {
      _a = a; _w = w; _s = S(a);
      const total = a.Anim.TotalFrames;                                 // child +0x14
      if (total < _s.Last) _s.Cnt = 0;
      else { _s.Prev = _s.Cnt; if (_s.Last !== total) _s.Cnt++; }
      _s.Last = total;
      if (!_s.Started) {                                                // 800FC01C
        if (!_s.InitDone) { w.SetChildPlayback(a, 0); a.SubState = a.SpawnClip | 0; _s.Plan = 0; _s.InitDone = true; }
      }
      if (a.Mode === 0) a.Mode = 1;
      else if (a.Mode >= 1 && a.Mode <= 3) { const h = Subs[a.SubState]; if (h) h(); }
      if (w.PlayerHealth < 1 && _s.Plan !== 3) { _s.Plan = 3; Req(0xB); }
      if (a.Flags & 0x10) {
        Sound(0x16);
        a.Flags &= ~0x10; OnHit(); a.DamageQueue = [];                  // 800FBF94
      }
      if (_s.Grab && a.SubState !== 0x17 && a.PendingSubState !== 0x17) {
        _s.Grab = 0; if (_s.Saved) w.RestorePlayer(_s.Saved);
      }
      if (a.Health < 1 && a.SubState !== 8) { _s.Plan = 5; Req(8); }
      if (a.PendingSubState >= 0) { a.SubState = a.PendingSubState; a.HandoffMark = 0; a.PendingSubState = -1; }
    }
    return {Tick, Scratch: S};
  }
  return {makeImage};
})();

// ---- viewer host (shares r1cWorld, r1cActor, r1cHurt with rec1c.js)
let r21Group = null, r21Image = null;
function r21World() {
  const w = r1cWorld();
  w.Walls = typeof nav !== 'undefined' ? nav.walls : null;
  w.WallM1 = typeof nav !== 'undefined' ? nav.wallM1 : null;   // list A row -1 (controls.js navM1For)
  const setP = (x, z, yaw) => {
    const r = yaw * Math.PI / 2048;
    camera.position.set(x, camera.position.y, -z);
    controls.target.set(x + Math.sin(r) * 100, camera.position.y, -z - Math.cos(r) * 100);
    evPlayer.x = x; evPlayer.z = z; evPlayer.yaw = yaw;
  };
  w.SavePlayer = () => ({x: evPlayer.x, z: evPlayer.z, yaw: evPlayer.yaw});
  w.RestorePlayer = s => { if (typeof play !== 'undefined' && play.on) setP(s.x, s.z, s.yaw); };
  // 800FB9D0 step 1: player at the actor's node (approximated by its root), facing the actor
  w.PinPlayer = (a, yaw) => { if (typeof play !== 'undefined' && play.on) setP(a.Position.X, a.Position.Z, yaw); };
  // step 2: pushed 200 along the player's facing, clamped by the walls (8007D290)
  w.ThrowPlayer = (a, yaw, len) => {
    if (!(typeof play !== 'undefined' && play.on)) return;
    const p = evPolar(yaw, -len), st = navSlide(evPlayer.x, evPlayer.z, p.X, p.Z, true);   // 8006FE90(player rot, 200): integer (events.js), pitch taken as 0
    setP(st.x, st.z, yaw);
  };
  w.ResolveDamage = (a, dmg) => {
    if (!(typeof play !== 'undefined' && play.on) || play.dead) return false;
    let atk = dmg; if (play.half) atk = Math.trunc(atk / 2);
    play.hp -= atk; play.flash = 8; play.last = `${a.v.meta.id} hits you for ${atk}`; r1cHurt = 15;
    if (play.hp <= 0) { play.hp = 0; play.dead = true; play.last = 'you are dead'; }
    return true;
  };
  return w;
}
function r21Hit(v, dmg) { const A = v.r21; if (!A) return false; A.DamageQueue.push([dmg, 1]); A.Flags |= 0x10; return false; }
function r21Tick() {
  if (gameDrives() || typeof evActors === 'undefined' || !evGroup || evSeq || !evPlayer || typeof r1cWorld !== 'function') return;
  if (r21Group !== evGroup) { r21Group = evGroup; r21Image = R21.makeImage(); }
  let slot = 0;
  for (const v of evActors) {
    if (!v.e || v.e.behaviour !== 0x21 || evDormant(v)) continue;
    if (!v.r21) {
      v.r21 = r1cActor(v, slot);
      Object.assign(v.r21, {Health: R21_STAT[2], SpawnClip: 0});
      if (v.php !== undefined) { v.php = R21_STAT[2]; v.phpMax = R21_STAT[2]; }
    }
    slot++;
  }
  const w = r21World();
  for (const v of evActors) {
    const A = v.r21; if (!A || evDormant(v)) continue;
    if (A.dead) { r1cLiveStep(v, A.Anim); continue; }                 // the parts still tick (8007EC74)
    const an = A.Anim;
    an.clipFrames++; r1cLiveStep(v, an);
    // 800807B4 runs 8007FDEC (+0x868) every frame, after 8007FFA4 and whatever +0x85C is; only the AI waits
    // (fork VM s12_12r: the commit-wait frame f72 read 5948, the viewer kept f71's 5992)
    if (r1cCommitWait(an)) { A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an); continue; }   // 8007FFA4: +0x85C 1 -> 2, no AI tick
    if (an.ChangePending) {
      an.CurrentClip = an.pending; an.Mode = an.pendingMode; an.Off = A.Flag862 | 0; A.Flag862 = 0; an.ChangePending = false;
      an.srcKey = Math.max(an.clipFrames, 1); an.clipFrames = 0;
      r1cLiveCommit(v, an);
      if (an.live) { aiPlay(v, an.CurrentClip); r1cLiveDraw(v, an); }   // the live player draws (seqlive.js)
      else recClip(v, an);                                            // restart + mode / 16 blend-in (rec1c.js)
      const c = v.meta.clips.find(k => k.frames && k.clip === an.CurrentClip);
      an.length = c ? c.frames : 1;
    }
    if (r1cHold(v, A)) { A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an); continue; }   // mode <= 1: the commit frame has no AI tick (+0x85C = 3); 8007FDEC still runs
    A.DistanceToPlayer = evDist868(v, A.Position.X, A.Position.Z, w.PlayerPosition.X, w.PlayerPosition.Z, an);   // 8007FDEC (events.js)
    r21Image.Tick(A, w);
    A.Flags = bodyClip(v, A.Velocity, A.Flags, A.Position.X, A.Position.Z);   // 80081F10 (bodyclip.js)
    const st = navSlide(A.Position.X, A.Position.Z, A.Velocity.X, A.Velocity.Z);
    A.Position.X = st.x; A.Position.Z = st.z;
    A.Velocity = {X: 0, Y: 0, Z: 0};
    v.o.position.x = A.Position.X; v.o.position.z = A.Position.Z;
    v.o.position.y = (v.baseY === undefined ? (v.baseY = v.o.position.y) : v.baseY) + A.Position.Y;
    v.o.rotation.y = ((A.Facing + 2048) & 0xfff) * Math.PI / 2048;
    if (v.php !== undefined) v.php = A.Health;
    if (A.SubState === 8 && (A.Flags & 7)) { A.dead = true; v.dead = true; }
  }
  for (const v of evActors) { const A = v.r21; if (!A || evDormant(v)) continue; A.Flags = r1cInView(A); }   // 80080400 after the move (rec1c.js r1cInView)
}
gameEvery(r21Tick);
