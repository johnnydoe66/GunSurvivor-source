// ENEMPROG record 0x20 - the agile jumping hunter (behaviour 0x20; ROOM_0_0FF, ROOM_11_0A5 x3).
//
// Translated function by function from decomp/enemprog/enem20.c (load base 0x800F8000,
// re-decomp/records/enemprog_20.bin); every routine keeps its address as its name. Notes:
// re-decomp/notes/enemies/20.md. The image is 0x21's older sibling: same helpers, fewer moves
// (no high leap, tackle, backflip or grab), and a tighter facing window (0x671..0x98F).
// Arguments Ghidra dropped, read from the MIPS: 800F915C probes 5 (5000 ahead) and hands that wall
// index to 800F9000 (-1 -> sub 6 side jump, a wall -> sub 14 back jump). Subs 12, 13, 15, 16 have
// no clip gate (their entries 800FA704/73C/7D0/808 only load the scratch pointer).
// Stat table 0x800FB1DC: [-15, -30, 1000, 1000, 1000, 1000, 16, 0, 0, 0x2000, 800]; slot 6
// (0x800FB1E8) is overwritten with each hit's damage by 800F8A3C.
// 80011558 = rand * frame counter (signed, so % 100 can be negative, as on the console).
// *800A8970 (player action state) is w.PlayerAction; 800B7F6C == 1 is w.PlayerState.
// Sounds: 80081010 -> w.PlaySound, 80081B74 -> w.PlaySoundSet. Footsteps 800F8BD0 when the key counter (S+14)
// just became x or y: (0, 14) walking on 3 / 7, (2, 15) running on 4 / 8; landing (11, 11); wind-up and roar
// (8, 0x20); strikes 4 / 5 on the timer; every hit 6 before the hit handler.
// Not modelled: 80081E94, 800809D8, 80074350, the corpse transform copy (+0xA5C).
const R20_STAT = [-15, -30, 1000, 1000, 1000, 1000, 16, 0, 0, 0x2000, 800];

const R20 = (() => {
  const s16 = v => (v << 16) >> 16;
  const mod = (a, b) => a - Math.trunc(a / b) * b;
  const V = (X, Y, Z) => ({X, Y, Z});
  const Polar = (yaw, len) => evPolar(yaw, len);   // 8006FE90 with rot (0, yaw - 0x800, 0): events.js evRotv (was trunc / float sin * len; fork)
  const Side = (a, b, x, z) => (b.Z - a.Z) * (x - a.X) - (b.X - a.X) * (z - a.Z);   // 8007C740
  const sgn = v => v === 0 ? -1 : v / Math.abs(v);
  const newScratch = () => ({Plan: 0, Lunge: 0, Strafe: 0, Hits: 0, Leap: 0, Roared: 0, T: 0, E: 0, Cnt: 0, Prev: 0, Last: 0});

  function makeImage() {
    const slots = [];
    let _a = null, _w = null, _s = null;
    const S = a => slots[a.Slot] || (slots[a.Slot] = newScratch());
    const Pos = () => _a.Position, PP = () => _w.PlayerPosition;
    const Rnd = () => Math.imul(_w.Rand(), _w.FrameCounter | 0);        // 80011558

    // 800F8004: first list-1 wall the segment crosses from its front
    function Cross(p, q) {
      const walls = _w.Walls; if (!walls) return -1;
      for (let i = 0; i < walls.length; i++) {
        const w = walls[i], A = {X: w[0], Z: w[1]}, B = {X: w[2], Z: w[3]};
        const i1 = Side(A, B, p.X, p.Z);
        if (sgn(i1) * sgn(Side(A, B, q.X, q.Z)) < 0 && sgn(Side(p, q, A.X, A.Z)) * sgn(Side(p, q, B.X, B.Z)) < 0 && i1 < 1) return i;
      }
      return -1;
    }
    // 800F81F8: probe 1000*n along the actor's facing
    const Probe = n => { const d = Polar(_a.Facing, -100); return Cross(Pos(), V(d.X * 10 * n + Pos().X, 0, d.Z * 10 * n + Pos().Z)); };
    // 800F82D4: from the player; bit1 = +0x400 side blocked, bit0 = +0xC00 side
    function PlayerSideProbe(n) {
      const p = PP(), probe = yaw => { const d = Polar(yaw, -100); return Cross(p, V(d.X * 10 * n + p.X, 0, d.Z * 10 * n + p.Z)); };
      let r = probe((_w.PlayerFacing + 0x400) & 0xfff) !== -1 ? 2 : 0;
      if (probe((_w.PlayerFacing + 0xC00) & 0xfff) !== -1) r |= 1;
      return r;
    }
    // 800F84A8: player inside the actor's cone of +-w
    function Cone(w) {
      const p = Pos(), r1 = Polar(s16(_a.Facing - w), -100), r2 = Polar(s16(_a.Facing + w), -100);
      return Side(p, V(r1.X + p.X, 0, r1.Z + p.Z), PP().X, PP().Z) > 0 && Side(p, V(r2.X + p.X, 0, r2.Z + p.Z), PP().X, PP().Z) < 0 ? 1 : 0;
    }
    // 800F8714: actor inside the cone behind the player (player yaw + 0x800 +- w)
    function Behind(w) {
      const p = PP(), y = (_w.PlayerFacing + 0x800 - w) & 0xfff;
      const r1 = Polar(y, -100), r2 = Polar((y + 2 * w) & 0xffff, -100);
      return Side(p, V(r1.X + p.X, 0, r1.Z + p.Z), Pos().X, Pos().Z) > 0 && Side(p, V(r2.X + p.X, 0, r2.Z + p.Z), Pos().X, Pos().Z) < 0 ? 1 : 0;
    }
    // 800F8840: which side of the player's facing line the actor is on
    function PlayerLine() {
      const p = PP(), d = Polar(_w.PlayerFacing, -100), s = Side(p, V(d.X + p.X, 0, d.Z + p.Z), Pos().X, Pos().Z);
      return s === 0 ? 0 : s > 0 ? 1 : 2;
    }
    // 800F8A08: 1 unless the yaw difference is in [0x671, 0x98F]
    const FacingBlock = () => ((Math.abs(s16(_w.PlayerFacing) - s16(_a.Facing)) - 0x671) & 0xffff) > 0x31E ? 1 : 0;
    // 800F85BC: steer at the player (led 1000*lead along the player's facing)
    function Steer(lead, turn, facing = _w.PlayerFacing) {
      let t = PP();
      if (lead !== 0) { const d = Polar(facing, -100); t = V(d.X * 10 * lead + t.X, 0, d.Z * 10 * lead + t.Z); }
      if (Cone(0x71)) return 0;
      const f = Polar(_a.Facing, -100), p = Pos();
      if (Side(p, V(f.X + p.X, 0, f.Z + p.Z), t.X, t.Z) < 0) turn = -turn;
      _a.Facing = (_a.Facing + turn) & 0xfff;
      return turn;
    }
    // 800F88E4: steer at a point beside the player (player yaw turned +-0x400 away from a blocked side)
    function SteerBeside(lead, turn) {
      const b = PlayerSideProbe(1);
      let f = _w.PlayerFacing;
      if (b === 1) f -= 0x400;
      else if (b === 2) f += 0x400;
      else if (b === 0) f += PlayerLine() > 1 ? -0x400 : 0x400;
      Steer(lead, turn, f & 0xffff);
    }
    const Vel = (len, k = 1) => { const v = Polar(_a.Facing, len); _a.Velocity = V(v.X * k, 0, v.Z * k); };
    // Y and the shadow height +0x8BC->+0xB0 (ShadowY, dropshadow.js) move together; the landing tests the shadow's
    const Lift = d => { _a.Position.Y -= d; _a.ShadowY = (_a.ShadowY | 0) - d; };   // 800F8B50
    const Land = () => { if ((_a.ShadowY | 0) < 0) return 1; _a.Position.Y = 0; _a.ShadowY = 0; _w.PlaySoundSet(_a, 11, 11); return 0; };   // 800F8B7C
    // 800F8BD0: footstep when the key counter just became x or y
    // cued ahead by the output latency (sound.js sndCueCnt; cue off = the Cnt / Prev test); Cue(n): a per-action T / E == n
    // sent ahead, never at 0 (from the fork re-demo, 2026-10-05)
    const Foot = (x, y, run) => { if (sndCueCnt(_s, _s.Cnt, [x, y])) _w.PlaySoundSet(_a, run ? 2 : 0, run ? 15 : 14); };
    const Cue = n => Math.max(1, sndCueN(n));
    const Dist = () => _a.DistanceToPlayer, In = () => (_a.Flags & 0x40) !== 0;
    const Gate = () => _a.Anim.Frame >= _a.Anim.TotalFrames;           // child +0x16 >= +0x14
    const End = () => _w.AnimMarker(_a, 1, 1);                         // 800F8AEC(actor, 1, 1)
    const Step = () => _a.HandoffMark, Next = () => { _a.HandoffMark++; };
    function Req(sub, mode = 0x80) {                                           // 800F8C48
      _s.Cnt = 0;
      _a.PendingSubState = sub; _a.RequestedClip = sub; _a.Anim.Request(sub, mode);   // +0x8B0 = mode
      _a.Flags &= 0xFFFF7FF3;
    }
    function Hurt(dmg) { if (_w.PlayerState === 1 && !_w.GlobalBlockB87C8 && !_w.GlobalBlockA3040) _w.ResolveDamage(_a, dmg); }   // 800F8A3C
    function StrikeHit(range, dmg) {                                    // 800F8F5C
      if (!In()) return 1;
      if (FacingBlock()) return 2;
      if (Dist() >= range) return 3;
      if (!Cone(0x71)) return 4;
      Hurt(dmg); return 0;
    }

    // ---- decisions
    function Engage() {                                                 // 800F8D0C
      if (!Cone(0x71)) return 4;
      if (!In()) return 3;
      if (FacingBlock()) return 2;
      if (Dist() >= 2000) return 1;
      _s.Plan = 2; Req(mod(Rnd(), 100) < 0x32 ? 4 : 3, 0x40);                 // 800F8C88
      return 0;
    }
    function MidRange() {                                               // 800F8D80
      if (!Cone(0x71)) return 7;
      if (FacingBlock()) return 1;
      if (!In()) return 2;
      if (_a.SubState !== 2) return 3;
      if (Dist() >= 8000) { _s.Lunge = 0; return 4; }
      if (Dist() <= 5000) return 5;
      if (mod(Rnd(), 100) < 0x3C) return 6;
      _s.Lunge = 1; Req(5, 0x20); return 0;
    }
    function Close() {                                                  // 800F8E84 (re-runs the mid-range test)
      if (MidRange() !== 5) return 1;
      if (Dist() >= 3000) { _s.Leap = 0; return 2; }
      if (Dist() <= 0x9C4) return 3;
      _s.Leap = 1; _s.Plan = 6; Req(5, 0x20); return 0;                      // the rand % 100 < 0 branch never fires
    }
    function Strafe(wall) {                                             // 800F9000
      const b = PlayerSideProbe(1);
      if (b === 1) _s.Strafe = 2;
      else if (b === 2) _s.Strafe = 1;
      else if (b !== 0) { Req(wall === -1 ? 6 : 0xE, 0x20); return 1; }
      else {
        const l = PlayerLine();
        if (l === 1) _s.Strafe = FacingBlock() ? 2 : 1;
        else if (l === 0) _s.Strafe = (Rnd() & 1) === 0 ? 2 : 1;
        else if (!FacingBlock()) _s.Strafe = 2;
      }
      Req(2, 2); return 0;
    }
    function Evade() {                                                  // 800F915C
      const r = mod(Rnd(), 100), wall = Probe(5);
      if (wall === -1) { if (r > 0x1D) return Strafe(wall), 0; Req(6, 0x20); }
      else { if (r > 0x3B) return Strafe(wall), 0; Req(0xE, 0x20); }
      return 0;
    }
    const WalkOrRun = () => { if (In()) { Req(2, 0x10); return true; } Req(1, 0x10); return false; };   // 800F9214

    function Idle() {                                                   // 800F92E4
      if (Step() === 0) { _s.T = s16(mod(Rnd(), 0x14) + 0x14); Next(); }
      if (Step() === 1) { _s.T = s16(_s.T - 1); if (_s.T !== -1) return; Next(); }
      if (Step() === 2 && Engage() !== 0) WalkOrRun();
    }
    function Walk() {                                                   // 800F93EC
      Vel(-80);
      if (MidRange() && Engage()) {
        if (Behind(0x38E)) SteerBeside(6, 0x20); else Steer(6, 0x20);
        if (In()) Req(2);
      }
    }
    function Run() {                                                    // 800F948C
      Vel(-180);
      if (MidRange() && Close() && Engage()) { Steer(0, 0x80); if (!In()) Req(1, 0x10); }
    }
    function Rise(then) {                                               // shared shape of 800F9518 / 9944 / 9B68
      if (Step() === 0) { _s.T = 400; Next(); }
      if (Step() === 1) { Lift(_s.T); _s.T = s16(_s.T - 0x32); if (_s.T < 1) Next(); return; }
      if (Step() === 2) Req(then, 0);
    }
    function FwdRise() { Vel(-120); Steer(0, 0x80); _a.Velocity = V(_a.Velocity.X * 4, 0, _a.Velocity.Z * 4); Rise(0xC); }  // 800F9518
    function FwdFall() {                                                // 800F962C
      if (Step() === 0) { _s.T = 400; _s.E = 0; Next(); }
      if (Step() === 1) {
        Vel(-120, 3); Lift(-_s.T); _s.T = s16(_s.T + 0x32);
        if (Land() === 0) Next();
      } else if (Step() === 2) { if (End()) Next(); }
      else if (Step() === 3) { if (Engage()) Req(2); }
      if (_s.E === Cue(5)) _w.PlaySound(_a, 4);
      if (_s.E > 4) StrikeHit(0x8FC, 0xF);
      _s.E = s16(_s.E + 1);
    }
    function Circle() {                                                 // 800F97E0
      if (Step() === 0) {
        _a.Facing = (_a.Facing + (_s.Strafe === 1 ? 0x200 : -0x200)) & 0xffff;
        _s.T = s16(mod(Rnd(), 10) + 10); Next();
      }
      if (Step() === 1) {
        let reset = Probe(1) > -1 || !In();
        if (!reset) { _s.T = s16(_s.T - 1); reset = _s.T === -1; }
        if (reset) { _a.HandoffMark = 0; _s.Strafe = 0; _s.T = 0; _s.Plan = 1; }
      }
      Vel(-100, 4);
    }
    function SideRise() { Vel(-100, 4); Rise(0xD); }                    // 800F9944
    function BackRise() { Vel(100, 4); Rise(0x10); }                    // 800F9B68
    function Fall(finalPlan) {                                          // 800F9A48 / 800F9C6C
      if (Step() === 0) { _s.T = 400; Next(); }
      if (Step() === 1) { Lift(-_s.T); _s.T = s16(_s.T + 0x32); if (Land() === 0) Next(); }
      if (Step() === 1 || Step() === 2) { if (End() && Engage()) Next(); return; }
      if (Step() === 3) { if (finalPlan) _s.Plan = 1; Req(2); }
    }
    function DeathTurn() {                                              // 800F9D98
      Vel(-80);
      if (Step() === 0 && Steer(0, 0x80) === 0) Req(9);
    }
    function DeathEnd() { if (End()) { Next(); _a.Flags |= 7; } }       // 800F9DF8

    // ---- sub-states
    const Subs = [];
    Subs[0] = () => { if (!Gate()) return;                              // 800F9E7C
      if (_s.Plan === 0) { if (In()) Req(9); return; }
      if (_s.Plan === 2) _s.Plan = 1; else if (_s.Plan !== 1) return;
      Idle(); };
    Subs[1] = () => { if (!Gate()) return;                              // 800F9F14
      Foot(3, 7, 0);
      if (_s.Plan === 1) Walk(); else if (_s.Plan === 5) DeathTurn(); };
    Subs[2] = () => { if (!Gate()) return;                              // 800F9FA4
      Foot(4, 8, 1);
      if (_s.Plan === 2) { _s.Plan = 1; Run(); } else if (_s.Plan === 1) Run(); else if (_s.Plan === 4) Circle(); };
    Subs[3] = () => { if (!Gate()) return;                              // 800FA058
      if (Step() === 0) { _s.T = 0; Next(); }
      else if (Step() === 1) Next();
      else if (Step() === 2 && End()) { _s.Plan = 1; Req(0); }
      if (_s.T > 0x10) StrikeHit(0x898, 0x14);
      if (_s.T === Cue(0x11)) _w.PlaySound(_a, 4);
      _s.T = s16(_s.T + 1); };
    Subs[4] = () => { if (!Gate()) return;                              // 800FA190
      if (Step() === 0) { _s.T = 0; Next(); }
      else if (Step() === 1) Next();
      else if (Step() === 2 && End()) { _s.Plan = 1; Req(0); }
      const t = _s.T;
      if (t === Cue(0x11)) _w.PlaySound(_a, 5);
      if (t === 0x11) StrikeHit(0x640, 0xF);
      else if (t === 0x12) StrikeHit(0x8FC, 10);
      else if (t > 0x12 && t <= 0x17) StrikeHit(0x9C4, 7);
      _s.T = s16(_s.T + 1); };
    Subs[5] = () => { if (!Gate()) return;                              // 800FA300
      if (Step() === 0) { _w.PlaySoundSet(_a, 8, 0x20); Next(); }
      if (End()) { if (_s.Plan === 6) Req(0x12); else Req(10, 0); } };
    Subs[6] = () => { if (Gate() && End()) Req(0xB, 0); };                 // 800FA3CC
    Subs[7] = Subs[8] = () => { if (!(Gate() && End())) return;         // 800FA428 / 800FA4D0
      if (_s.Plan === 4) Evade(); else if (Engage()) { _s.Plan = 1; Req(2, 0x10); } };
    Subs[9] = () => { if (!Gate()) return;                              // 800FA578 (roar once per actor)
      if (!_s.Roared) { _s.Roared = 1; _w.PlaySoundSet(_a, 8, 0x20); }
      if (_s.Plan === 0) { if (End()) { _s.Plan = 1; Req(2); } }        // 800F9294
      else if (_s.Plan === 5) DeathEnd(); };
    Subs[10] = () => { if (Gate() && _s.Plan === 1) FwdRise(); };      // 800FA654
    Subs[11] = () => { if (Gate() && _s.Plan === 4) SideRise(); };     // 800FA6AC
    Subs[12] = () => { if (_s.Plan === 1) FwdFall(); };                // 800FA704
    Subs[13] = () => { if (_s.Plan === 4) Fall(false); };              // 800FA73C
    Subs[14] = () => { if (Gate() && End()) Req(0xF, 0x10); };               // 800FA774
    Subs[15] = () => { if (_s.Plan === 4) BackRise(); };               // 800FA7D0
    Subs[16] = () => { if (_s.Plan === 4) Fall(true); };               // 800FA808
    Subs[18] = () => {                                                  // 800FA848 dash
      Vel(-200); Steer(0, 0x80);
      if (Step() === 0) { if (Gate()) { _s.T = 200; Next(); } }
      else if (Step() === 1 && Dist() < 0xBB9) Req(0x13, 0x20); };
    Subs[19] = () => {                                                  // 800FA908 lunge
      Steer(0, 0x40);
      if (Step() === 0) { if (Gate()) { _s.T = 0; Next(); } }
      else if (Step() === 1 && End()) { StrikeHit(0x76C, 0xF); if (Engage()) { _s.Plan = 1; Req(2); } }
      if (_s.T === Cue(3)) _w.PlaySound(_a, 4);
      _s.T = s16(_s.T + 1); };

    // 800FAA24: the hit handler
    function OnHit() {
      if (_s.Plan === 4 || _s.Plan === 5) return;
      const k = _a.SubState;
      if (!(k < 5 || (k > 6 && (k > 0x10 || k < 10)))) return;         // wind-up and airborne: dropped
      let flag = false;
      for (const [d] of _a.DamageQueue) _a.Health = s16(_a.Health - d);
      if (_a.DamageQueue.length > 1 && !_a.DamageQueue[0][1]) flag = true;
      if (_a.Health < 1) { _w.DropPickup(_a); _s.Plan = 5; Req(1); return; }
      const ps = _w.PlayerAction | 0;
      if (ps < 4 && ps >= 0) {
        _s.Hits = (_s.Hits + 1) & 0xff;
        if (_s.Hits < 4) return;
        _s.Plan = 4; Evade();
      } else {
        _s.Hits = (_s.Hits + 2) & 0xff;
        if (!flag && _s.Hits < 4) return;
        Req(7, 0x20);
        if (_s.Hits < 4) return;
        _s.Plan = 4;
      }
      _s.Hits = 0;
    }

    // 800FAE98: the tick
    function Tick(a, w) {
      _a = a; _w = w; _s = S(a);
      const total = a.Anim.TotalFrames;                                 // child +0x14
      if (total < _s.Last) _s.Cnt = 0;
      else { _s.Prev = _s.Cnt; if (_s.Last !== total) _s.Cnt++; }
      _s.Last = total;
      if (a.Mode === 0) a.Mode = 1;
      else if (a.Mode >= 1 && a.Mode <= 3) { const h = Subs[a.SubState]; if (h) h(); }
      if (w.PlayerHealth < 1 && _s.Plan !== 3) { _s.Plan = 3; Req(9); }
      if (a.Flags & 0x10) { a.Flags &= ~0x10; w.PlaySound(a, 6); OnHit(); a.DamageQueue = []; }   // 800FAC38
      if (a.PendingSubState >= 0) { a.SubState = a.PendingSubState; a.HandoffMark = 0; a.PendingSubState = -1; }
    }
    return {Tick, Scratch: S};
  }
  return {makeImage};
})();

// ---- viewer host (shares r21World with rec21.js)
let r20Group = null, r20Image = null;
function r20Hit(v, dmg) { const A = v.r20; if (!A) return false; A.DamageQueue.push([dmg, 1]); A.Flags |= 0x10; return false; }
function r20Tick() {
  if (gameDrives() || typeof evActors === 'undefined' || !evGroup || evSeq || !evPlayer || typeof r21World !== 'function') return;
  if (r20Group !== evGroup) { r20Group = evGroup; r20Image = R20.makeImage(); }
  let slot = 0;
  for (const v of evActors) {
    if (!v.e || v.e.behaviour !== 0x20 || evDormant(v)) continue;
    if (!v.r20) {
      v.r20 = r1cActor(v, slot);
      v.r20.Health = R20_STAT[2];
      // 800FADD4: +0x898 = 800FAD90. A later spawn group's 0x20 is the same actor carried over (VM 17/2: slot 2 kept
      // at 801EFBA4), whose callback the switch already used, so only the entry group's is armed (re-demo fork).
      v.r20.ShadowCb = (v.gi | 0) === 0 ? 1 : 0;
      if (v.php !== undefined) { v.php = R20_STAT[2]; v.phpMax = R20_STAT[2]; }
    }
    slot++;
  }
  const w = r21World();
  for (const v of evActors) {
    const A = v.r20; if (!A || evDormant(v) || A.dead) continue;
    // +0x898 (800FAD90), run by the model draw pass 8006D924 for every drawn actor until it clears itself: a shadow
    // record whose scale is not 0x1000 gets a fresh one from 80074350 (b0 0, +0xD4 0, scale 0x1000). VM, room 17/2
    // (re-demo tools/vm/r20cb.js): the spawn switch 3 frames after the wake moves the shadow allocator and overwrites
    // the record; it fires there. Read literally it also fires on the first raised frame of a 0x20 that jumps while
    // still armed (viewer mode rebuilds the actors on a group switch, so that is the only way it fires here). It sees
    // the last drawn scale.
    if (A.ShadowCb && v.dsh && v.dsh.sx !== 4096) {
      A.ShadowY = 0; A.ShadowFlagD4 = 0; v.dsh.sx = v.dsh.sz = 4096; v.dsh.row = '491'; A.ShadowCb = 0;
    }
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
    r20Image.Tick(A, w);
    A.Flags = bodyClip(v, A.Velocity, A.Flags, A.Position.X, A.Position.Z);   // 80081F10 (bodyclip.js)
    const st = navSlide(A.Position.X, A.Position.Z, A.Velocity.X, A.Velocity.Z);
    A.Position.X = st.x; A.Position.Z = st.z;
    A.Velocity = {X: 0, Y: 0, Z: 0};
    v.o.position.x = A.Position.X; v.o.position.z = A.Position.Z;
    v.o.position.y = (v.baseY === undefined ? (v.baseY = v.o.position.y) : v.baseY) + A.Position.Y;
    v.o.rotation.y = ((A.Facing + 2048) & 0xfff) * Math.PI / 2048;
    if (v.php !== undefined) v.php = A.Health;
    if (A.SubState === 9 && (A.Flags & 7)) { A.dead = true; v.dead = true; }
  }
  for (const v of evActors) { const A = v.r20; if (!A || evDormant(v) || A.dead) continue; A.Flags = r1cInView(A); }   // 80080400 after the move (rec1c.js r1cInView)
}
gameEvery(r20Tick);
