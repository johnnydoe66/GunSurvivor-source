// ENEMPROG record 0x1A - the ceiling leaper (behaviour 0x1A, OBJ_1A), stage 3 room 0x29B.
//
// Translated from decomp/enemprog/enem1a.c (load base 0x800F8000, re-decomp/records/enemprog_1a.bin);
// every routine keeps its address as its name. Notes: re-decomp/notes/enemies/1A.md.
// Scratch 0x800FA6AC + slot*0x16: +0 started, +1 turn dir, +2 stage, +4 damage since retreat, +6 damage
// since knockdown, +8 knockdown threshold (hp/5), +0xA timer, +0xC vertical speed, +0xE forward speed.
// Request idiom: +0x31A = +0x860 = n (clip == sub-state), +0x8B0 = 0x40 (0x10 once, 800F9670 stage 4), committed
// after the tick with step 0. Every body returns at once while part 1's ci == srcii: the commit tick and the 4-tick
// blend into the clip at mode 0x40 (measured, tools/vm/p1ai.js on s3_12: 5 such ticks at the start of every run).
// +0x840 table 0x800FA51C: [-15, -30, 300, 350, 400, 300, 15, 20, 0, 0x2000, 700] - damage type 6 = 15
// (aerial grab), 7 = 20 (pounce).
// The player shove (tick, DAT_800FA74C): 8006FE90(player rotation, out, a2) with a2 = the timer itself
// (lh a2 at 800F9EA4), so the player is pushed backward 100, 96, ... 4 units on successive frames.
// Sounds: 80081010 -> w.PlaySound, 80081B74 -> w.PlaySoundSet. The +0x10 counter (tick 800F9D64: 0 while part 1's
// ti < ci, else +0x12 = +0x10 and +0x10 steps by one toward ci) times the steps: (10, 5) at 8 / 0x10 in sub-state 2,
// (8, 1) at 0 in sub-states 3 / 4. Not modelled: DAT_8006357C (set after an aerial grab).
// Wake test: DAT_800635D0 && 8006356C >= 0 && 80063570 >= 0 is unidentified; the viewer takes it as
// false, so the distance < 6001 fallback decides.
const R1A_DMG = {6: 15, 7: 20};

const R1A = (() => {
  const V = (X, Y, Z) => ({X, Y, Z});
  const Polar = (yaw, len) => evPolar(yaw, len);   // 8006FE90 with rot (0, yaw - 0x800, 0): events.js evRotv (was trunc / float sin * len; fork)
  const Side = (a, b, x, z) => (b.Z - a.Z) * (x - a.X) - (b.X - a.X) * (z - a.Z);   // 8007C740
  const s16 = v => (v << 16) >> 16;
  const sg = v => v > 0 ? 1 : -1;

  function makeImage() {
    const slots = [];
    let push = 0;                                                       // DAT_800FA74C
    let _a = null, _w = null, _s = null;
    const K = a => slots[a.Slot] || (slots[a.Slot] = {F0: 0, Dir: 0, Stage: 0, Retreat: 0, Knock: 0, Thresh: 0, T: 0, VY: 0, VF: 0, Ticks: 0, C10: 0, C12: 0});
    const Pos = () => _a.Position, PP = () => _w.PlayerPosition;
    const Req = (n, mode = 0x40) => { _a.Active = 1; _a.PendingSubState = n; _a.Anim.Request(n, mode); _a.Flags &= 0xFFFF7FF3; };
    // part 1's ci == srcii (+0x14 == +0x0E of +0x1D8): the commit tick and the blend into the clip
    const InBlend = () => { const k = _a.Anim.Key(1); return k ? (k[0] === 0xFFFF || (k[2] & 0x400) !== 0) : _a.Anim.clipFrames === 0; };
    const Step = () => _a.Step, Next = (k = 1) => { _a.Step += k; };
    const Dist = () => _a.DistanceToPlayer;
    const EndKey = () => _a.Anim.Marker(1, 1);                         // key[ti + 1] of part 1 is a control word
    // 8006FE90(+0x1C4, out, len): the whole pose, pitch included (the drop / pounce / leap run it mid-rotation; only
    // RotMatrix's column 2 is read, so X ignores the pitch and Z is scaled by cos(pitch)); +0x880 is zeroed after it
    const PoseV = len => evRotv(_a.Pitch | 0, _a.Facing - 0x800, len);
    const Vel = len => { const v = PoseV(len); _a.Velocity.X = v.X; _a.Velocity.Z = v.Z; _a.Velocity.Y = 0; };
    // Y and the shadow height (+0x8BC->+0xB0, dropshadow.js) move together; 80074350 starts it at 0, and two Y writes
    // leave it alone (800F8614 the drop's landing, 800F90B4 the corpse's -200), so it is not always Y (re-demo fork,
    // checked against redb's +0xB0 writes)
    const MoveY = d => { Pos().Y += d; _a.ShadowY = (_a.ShadowY | 0) + d; };
    const Floor = () => { Pos().Y = 0; _a.ShadowY = 0; };
    const Fall = () => MoveY(_s.VY);
    const Faced = () => ((Math.abs(s16(_w.PlayerFacing) - _a.Facing) - 0x47D) & 0xffff) < 0x707;
    const Wake = () => Dist() < 0x1771;

    // 800F803C: first wall crossed, zero counting as -1 and only from the wall's front side
    function Cross(p, q) {
      const walls = _w.Walls; if (!walls) return -1;
      for (let i = 0; i < walls.length; i++) {
        const w = walls[i], A = {X: w[0], Z: w[1]}, B = {X: w[2], Z: w[3]};
        const i1 = Side(A, B, p.X, p.Z);
        if (sg(i1) * sg(Side(A, B, q.X, q.Z)) < 0 && sg(Side(p, q, A.X, A.Z)) * sg(Side(p, q, B.X, B.Z)) < 0 && i1 < 1) return i;
      }
      return -1;
    }
    const Probe = len => { const d = PoseV(len); return Cross(Pos(), V(d.X * 20 + Pos().X, 0, d.Z * 20 + Pos().Z)); };   // 800F8CA0 / 800F9278 probe along the pose, as Vel
    // 800F81E4: turn 0x20 toward the player (led lead*1000 along its facing) unless inside the +-0x22 cone
    function Steer(lead) {
      let t = V(PP().X, 0, PP().Z);
      if (lead) { const d = Polar(_w.PlayerFacing, -100); t = V(d.X * 10 * lead + PP().X, 0, d.Z * 10 * lead + PP().Z); }
      const p = Pos(), r1 = Polar((_a.Facing + 0x22) & 0xffff, 100), r2 = Polar((_a.Facing - 0x22) & 0xffff, 100);
      if (Side(p, V(r1.X + p.X, 0, r1.Z + p.Z), t.X, t.Z) > 0 && Side(p, V(r2.X + p.X, 0, r2.Z + p.Z), t.X, t.Z) < 0) return 0;
      const f = PoseV(-100);                                            // 800F81E4 outside the cone: the pose (pitch included)
      const turn = Side(p, V(f.X + p.X, 0, f.Z + p.Z), t.X, t.Z) >= 0 ? 0x20 : -0x20;
      _a.Facing = (_a.Facing + turn) & 0xfff;
      return turn;
    }
    function Hurt(type) { if (_w.PlayerState === 1 && !_w.GlobalBlockB87C8 && !_w.GlobalBlockA3040) _w.ResolveDamage(_a, R1A_DMG[type]); }
    const Land = () => { Floor(); _w.PlaySound(_a, 7); _s.Stage = 2; Req(2); };   // 800F8894 / 8F50: both 0

    // 800F83E4: hang and wake
    function Hang() {
      if (Step() === 0) {
        if (Pos().Y < -0x5DB) _a.Pitch = s16(_a.Pitch + 0xC00);
        else if (Pos().Y >= 0) Floor();                              // 800F843C
        Next(); return;
      }
      if (Step() !== 1 || !Wake()) return;
      if (Pos().Y < 0) Req(1); else { _s.Stage = 2; Req(2); }
    }
    // 800F8510: drop
    function Drop() {
      switch (Step()) {
        case 0: _s.VY = 0; Next();                                      // falls through
        case 1:
          if (_a.Pitch !== 0) _a.Pitch = (_a.Pitch + 0x28) & 0xfff;
          if (s16(_a.Pitch) < 0x30) { _a.Pitch = 0; Next(); }
          Vel(30);
        // falls through
        case 2:
          Fall(); _s.VY = s16(_s.VY + 5);
          if (Pos().Y >= 0) { Pos().Y = 0; Next(); }                   // 800F8614: Y only, b0 keeps the overshoot
          break;
        case 3:
          if (_a.Pitch !== 0) _a.Pitch = (_a.Pitch + 0x28) & 0xfff;
          if (s16(_a.Pitch) > 0x2F) return;
          _a.Pitch = 0; Next();
          break;
        case 4: _s.Stage = 2; Req(2); break;
      }
    }
    // 800F86B0: pounce
    function Pounce() {
      let st = Step();
      if (st === 0) { _s.T = 0x1E; _s.VY = -120; Next(); st = 1; }
      if (st === 1) {
        Vel(-20); MoveY(-20);
        if (Steer(0) === 0) Next();
        if (--_s.T === -1) Next();
      } else if (st === 2 || st === 3) {
        let doLand = st === 3;
        if (st === 2) {
          Vel(-220); Fall(); _s.VY = s16(_s.VY + 5);
          if (_s.VY >= 0) { Next(); doLand = true; }
        }
        if (doLand) {
          Vel(-220); Fall(); _s.VY = s16(_s.VY + 10);
          if (Pos().Y >= 0) Land();
        }
      }
      // the strike, from step 2 on while the stage is 3
      if (_s.Stage === 3 && _w.PlayerHealth > 0 && _a.Step > 1 && Dist() < 0x708 && (_a.Flags & 0x40) && _w.PlayerState !== 3 && Faced()) {
        if (Pos().Y < -0x577) Req(7);
        else { push = 100; Hurt(7); _s.Stage = 5; Req(1); _w.PlaySound(_a, 6); }
      }
    }
    // 800F8AAC: aerial grab
    function Grab() {
      let st = Step();
      if (st === 0) { Hurt(6); _w.PlaySound(_a, 0); Next(); st = 1; }
      if (st === 1) { if (EndKey()) Next(3); return; }
      if (st === 3) { if (EndKey()) Next(); return; }
      if (st === 4) { _s.Stage = 5; Req(1); }
    }
    // 800F8CA0: long leap (the player is out of sight)
    function Leap() {
      const st = Step();
      if (st === 0) {
        if (Steer(8) === 0) Next();
        if (_a.Flags & 0x40) { _s.Stage = 3; _a.Step = 0; }
        return;
      }
      if (st === 1) {
        _s.VY = -150;
        let f = s16(0xFF9C - Math.trunc(Dist() / 100));
        _s.VF = f < 0xC9 ? -200 : f;
        Next();
      }
      if (st === 1 || st === 2) {
        if (Probe(-25) !== -1) { _s.Stage = 5; Req(1); }
        Vel(_s.VF); Fall(); _s.VY = s16(_s.VY + 5);
        if (_s.VY < 0) return;
        Next();
      } else if (st !== 3) return;
      Vel(_s.VF); Fall(); _s.VY = s16(_s.VY + 5);
      if (Pos().Y >= 0) Land();
    }
    // 800F8FD0: knockdown fall
    function Knockdown() {
      if (Step() !== 0) return;
      MoveY(100);
      if (_a.Pitch !== 0) { _a.Pitch = (_a.Pitch + 0x28) & 0xfff; if (_a.Pitch < 0x30) _a.Pitch = 0; }
      if (Pos().Y < 0) return;
      Floor();                                                          // 800F9054
      if (_a.Pitch !== 0) return;
      _w.PlaySound(_a, 7);
      if (_a.Health < 1) { Pos().Y = -200; Req(5); return; }        // 800F90B4: Y only (b0 stays 0)
      if (_s.Retreat < 0x78) _s.Stage = 6; else { _s.Stage = 7; _s.Retreat = 0; }
      Req(2);
    }
    // 800F9150: turn away
    function TurnAway() {
      if (Step() === 0) { _s.Dir = Faced() ? 0 : 1; _s.T = 0x400; Next(); }
      else if (Step() !== 1) return;
      _a.Facing = (_a.Facing + (_s.Dir === 0 ? 0x40 : -0x40)) & 0xfff;
      _s.T = s16(_s.T - 0x40);
      if (_s.T < 0) Req(1);
    }
    // 800F9278: jump back to the ceiling
    function ToCeiling() {
      let st = Step();
      if (st === 2) { if (_s.T > 0) { _a.Pitch = (_a.Pitch - 0x28) & 0xfff; _s.T -= 0x28; return; } Next(); return; }
      if (st === 3) { _s.Stage = 1; Req(0); return; }
      if (st === 0) { _s.VY = -150; _s.VF = -120; _s.T = 0x400; Next(); st = 1; }
      if (st !== 1) return;
      if (Pos().Y < -0x5DB) { if (Probe(-10) !== -1) Next(); }
      else Fall();
      Vel(_s.VF);
    }

    const Subs = [
      () => {                                                           // 800F94A8 hub
        if (InBlend()) return;
        if (_s.Stage === 0) { Hang(); return; }
        if (_s.Stage === 1) {
          if (Step() !== 0 || !Wake()) return;
          if (Pos().Y < 0) { _s.Stage = 0; Req(1); } else { _s.Stage = 2; Req(2); }
          return;
        }
        if (_s.Stage !== 2) return;
        if (!(_a.Flags & 0x40)) { _s.Stage = 4; Req(3); } else { _s.Stage = 3; Req(1); }
      },
      () => {                                                           // 800F9670
        if (InBlend()) return;
        switch (_s.Stage) {
          case 0: Drop(); break;
          case 3:
            if (Step() === 0) { _s.T = 0x2D; Next(); } else if (Step() !== 1) return;
            if (--_s.T === -1) Req(3);
            break;
          case 4: if (Steer(8) === 0) Req(3, 0x10); break;
          case 5: Knockdown(); break;
          case 6: if (Step() === 0) { _s.VY = -100; _a.Step = 2; } Pounce(); break;
          case 7: ToCeiling(); break;
        }
      },
      () => {                                                           // 800F9828 ground turn (footsteps at +0x10 = 8 / 16)
        if (InBlend()) return;
        if (sndCueEq(_s, 'qs', _s.C10, [8, 0x10])) _w.PlaySoundSet(_a, 10, 5);   // 800F9828: +0x10 == 8 / 0x10, cued ahead (sound.js)
        const st = _s.Stage;
        if (st === 3) { if (Step() === 0) _s.Stage = 2; return; }
        if (st === 2) {
          if (Steer(0) !== 0) return;
          if (!(_a.Flags & 0x40)) { _s.Stage = 4; Req(3); return; }
          _s.Stage = 3; Req(1); return;
        }
        if (st === 7) { TurnAway(); return; }
        if (st !== 6) return;
        if (Step() === 0) { _s.Dir = (Math.imul(_w.Rand(), _w.FrameCounter | 0) * _s.Ticks) & 1; _s.T = 0x400; Next(); }
        else if (Step() !== 1) return;
        _a.Facing = (_a.Facing + (_s.Dir === 0 ? 0x40 : -0x40)) & 0xfff;
        _s.T = s16(_s.T - 0x40);
        if (_s.T < 0) Req(1);
      },
      () => { if (InBlend()) return; if (_s.C10 === 0) _w.PlaySoundSet(_a, 8, 1); if (_s.Stage === 3) Pounce(); else if (_s.Stage === 4) Leap(); },   // 800F9FF4
      () => { if (!InBlend() && _s.C10 === 0) _w.PlaySoundSet(_a, 8, 1); },   // 800FA098 idle (a sound only)
      () => {                                                           // 800F9A78 death
        if (InBlend()) return;
        if (Step() === 0) { _w.PlaySound(_a, 4); Next(); } else if (Step() !== 1) return;
        _a.ScaleY -= 0x10;
        if (EndKey()) _a.Flags |= 0x10007;
      },
      () => {},
      () => { if (!InBlend()) Grab(); },                                // 800FA0F4
      () => {}];

    // 800F9BB0: hit
    function OnHit() {
      _a.Flags &= ~0x10;
      _w.PlaySound(_a, 3);
      if (_a.Health > 0) {
        for (const [d] of _a.DamageQueue) { _a.Health = s16(_a.Health - d); _s.Retreat = s16(_s.Retreat + d); _s.Knock = s16(_s.Knock + d); }
        if (_a.Health < 1) _w.DropPickup(_a);
        if (Pos().Y === 0 && _s.Retreat < 0x78 && _a.Health > 0) { _s.Stage = 3; Req(3); }
        else if (!(_s.Knock < _s.Thresh && _a.Health > 0)) { _s.Stage = 5; _s.Knock = 0; Req(1); }
      }
      _a.DamageQueue.length = 0;
    }

    // 800F9D64: the tick
    function Tick(a, w) {
      _a = a; _w = w; _s = K(a);
      _s.Ticks++;
      if (!_s.F0) { _s.F0 = 1; _s.Thresh = Math.trunc(a.Health / 5); }
      const k = a.Anim.Key(1);
      if (k) { if (k[1] < k[0]) _s.C10 = 0; else { _s.C12 = _s.C10; if (_s.C10 !== k[0]) _s.C10++; } }
      else { _s.C12 = _s.C10; _s.C10 = a.Anim.clipFrames; }
      if (a.Mode === 0) a.Mode = 1;
      else if (a.Mode >= 1 && a.Mode <= 3) Subs[a.SubState]();
      if (a.Flags & 0x10) OnHit();
      if (push) { w.ShovePlayer(push); push = s16(push - 4); if (push < 0) push = 0; }
      if (a.PendingSubState >= 0) { a.SubState = a.PendingSubState; a.Step = 0; a.PendingSubState = -1; }
    }
    return {Tick, Scratch: a => K(a)};
  }
  return {makeImage};
})();

// ---- viewer host (shares r21World with rec21.js)
let r1aGroup = null, r1aImage = null;
function r1aWorld() {
  const w = r21World();
  w.ResolveDamage = (a, dmg) => {
    if (!(typeof play !== 'undefined' && play.on) || play.dead) return false;
    let atk = dmg; if (play.half) atk = Math.trunc(atk / 2);
    play.hp -= atk; play.flash = 8; play.last = `${a.v.meta.id} hits you for ${atk}`; r1cHurt = 15;
    if (play.hp <= 0) { play.hp = 0; play.dead = true; play.last = 'you are dead'; }
    return true;
  };
  // the player moved by 8006FE90(player rotation, len) and clamped by 8007D290
  w.ShovePlayer = len => {
    if (!(typeof play !== 'undefined' && play.on)) return;
    const p = evPolar(evPlayer.yaw, len), st = navSlide(evPlayer.x, evPlayer.z, p.X, p.Z, true);   // integer 8006FE90 (events.js); the player's pitch is taken as 0
    const yaw = evPlayer.yaw, ry = yaw * Math.PI / 2048;
    camera.position.set(st.x, camera.position.y, -st.z);
    controls.target.set(st.x + Math.sin(ry) * 100, camera.position.y, -st.z - Math.cos(ry) * 100);
    evPlayer.x = st.x; evPlayer.z = st.z;
  };
  return w;
}
function r1aHit(v, dmg) { const A = v.r1a; if (!A) return false; A.DamageQueue.push([dmg, 1]); A.Flags |= 0x10; return false; }
function r1aTick() {
  if (gameDrives() || typeof evActors === 'undefined' || !evGroup || evSeq || !evPlayer || typeof r21World !== 'function') return;
  if (r1aGroup !== evGroup) { r1aGroup = evGroup; r1aImage = R1A.makeImage(); }
  const w = r1aWorld();
  let slot = 0;
  for (const v of evActors) {
    if (!v.e || v.e.behaviour !== 0x1A || evDormant(v)) continue;
    if (!v.r1a) {
      v.r1a = r1cActor(v, slot);
      const f16 = ((v.e.f16 | 0) << 16) >> 16, st = [300, 350, 400, 300], hp = v.php !== undefined ? v.php : st[(f16 < 4 ? Math.max(f16, 0) : gameRand() & 3)];   // 800832D0(actor, 2): tiers at 0x800FA51C+4, f16 < 4 pins one
      Object.assign(v.r1a, {Health: hp, Active: 1, Step: 0, Pitch: 0, ScaleY: 0x1000, ShadowY: 0});
      v.r1a.Position.Y = v.e.y | 0;
      v.r1a.Anim.CurrentClip = 0;
    }
    slot++;
  }
  for (const v of evActors) {
    const A = v.r1a; if (!A || evDormant(v) || A.dead) continue;
    const an = A.Anim;
    an.clipFrames++;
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
    r1aImage.Tick(A, w);
    A.Flags = bodyClip(v, A.Velocity, A.Flags, A.Position.X, A.Position.Z);   // 80081F10 (bodyclip.js)
    const st = navSlide(A.Position.X, A.Position.Z, A.Velocity.X, A.Velocity.Z);   // 8007FCFC, velocity consumed
    A.Position.X = st.x; A.Position.Z = st.z;
    A.Velocity = {X: 0, Y: 0, Z: 0};
    v.o.position.set(A.Position.X, A.Position.Y, A.Position.Z);
    v.o.rotation.set(A.Pitch * Math.PI / 2048, ((A.Facing + 2048) & 0xfff) * Math.PI / 2048, 0, 'YXZ');
    v.o.scale.y = Math.max(A.ScaleY, 0) / 0x1000;
    if (v.php !== undefined) v.php = A.Health;
    if (A.Flags & 0x10000) { A.dead = true; v.dead = true; }
  }
  for (const v of evActors) { const A = v.r1a; if (!A || evDormant(v) || A.dead) continue; A.Flags = r1cInView(A); }   // 80080400 after the move (rec1c.js r1cInView)
}
gameEvery(r1aTick);
