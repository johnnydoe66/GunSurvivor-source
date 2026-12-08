// ENEMPROG record 0x12 - the corridor boss pair of stage 4 room 0x10A (OBJ_12, spawn ids 99 and 100).
//
// Translated from decomp/enemprog/enem12.c (load base 0x800F8000, re-decomp/records/enemprog_12.bin);
// every routine keeps its address as its name. Notes: re-decomp/notes/enemies/12.md.
// Scratch 0x800FA0D4 + slot*0xC (pointer 800FA128): +0 flags (bit 0 = fast form), +4 form timer,
// +8 damage accumulator. Global entrance delay 800FA044.
// +0x840 table 0x800F9E00: [-15, -30, 600, 600, 600, 600, 25, 40] - gait 0/1 speeds, hp, and slot 6 = 25,
// the damage 8008566C(actor, 6, 0) deals.
// Engine helpers (TEST.BIN): 80080B60(a, clip) plays a clip; 80080BC0(a, sub, clip) requests sub and the
// clip unless it is already current (+0x85E); 80080C2C(a, clip, blend) plays a clip; 80080C54(a, sub, clip,
// blend) requests sub + clip. The requested sub (+0x31A) is committed after the tick with step (+0x31C) = 0.
// 80083164(+0x1C4, v, d) = Polar(yaw, d) here: pure yaw, RotMatrixYZX equals RotMatrix.
// The frame numbers the code compares (child +0x16) are absolute key indices over the model's clip list.
// Taking clip k to start at 50 + sum(frames of clips < k) puts every threshold in the code inside its
// own clip (sub 4 0xED in clip 3, sub 5 0x129 in clip 4, landing 0x14E..0x1AB+ in clip 5, death
// 0x1C5..0x1ED in clip 6); the 50-key lead is inferred from that fit, not read from the model table.
// Facing: the walk only makes sense (A lives at z >= 3000 and must walk toward -z) with the actor
// flipped (pitch = roll = 0x800), which 800F8104 also handles: its effective yaw is yaw - 0x800.
// (Superseded reading: the 0x800 is the viewer's yaw frame, viewer = game + 0x800 - see enemy-ai.md
// 'Yaw frame of the viewer ports'. Eff() = the game yaw, so the logic is unchanged.)
// Sounds and footsteps: the game's own calls through the world's PlaySound (sound.js sndFoe). Entrance A's landing also restarts the room object (catPlayOnce), rumbles (padRumble) and starts sequence 0 (sndMusic).
// Not modelled: 8008DB3C, the screen effects of the landing, the
// hit volumes +0x392/+0x616/+0x672, and 8008E88C (a hit's damage is taken as given).
const R12_GAIT = [-15, -30];
const R12_HP = 600, R12_ATK = 25;
const R12_PARTR = {0: 2500, 7: 2000, 8: 2000};   // the entrances' end and STG4's reload (800EF948, id 100)
const R12_FRAMES = [2, 150, 26, 45, 50, 125, 96, 37, 30, 60];
const R12_START = R12_FRAMES.reduce((s, f, i) => (s.push(i ? s[i - 1] + R12_FRAMES[i - 1] : 50), s), []);

const R12 = (() => {
  const s16 = v => (v << 16) >> 16;
  const V = (X, Y, Z) => ({X, Y, Z});
  // 80083164 with rot (0, yaw - 0x800, 0) (a flipped +0x1C4 = (0x800, y, 0x800) gives the same integers: sin 0x800 = 0,
  // cos = -4096, and the table is odd about 0x800). events.js evRotv2, VM-exact (fork tools/vm/rotv.js); was trunc(sin * len).
  const Polar = (yaw, len) => { const r = evRotv2(0, yaw - 0x800, 0, len); return V(r.X, 0, r.Z); };
  const Side = (a, b, x, z) => (b.Z - a.Z) * (x - a.X) - (b.X - a.X) * (z - a.Z);   // 8007C740
  const rnd = () => gameRand() & 0xFF;                                                 // 80011558, & 0xFF (port12.js)

  function makeImage() {
    const scratch = [];
    let delay = 0;                                                     // 800FA044
    let _a = null, _w = null, _s = null;
    const K = a => scratch[a.Slot] || (scratch[a.Slot] = {Flags: 0, Timer: 0, Acc: 0});

    const Pos = () => _a.Position, PP = () => _w.PlayerPosition;
    const Eff = () => (_a.Facing - (_a.Flipped ? 0x800 : 0)) & 0xfff;  // the flip 800F8104 undoes
    const Move = d => { const v = Polar(Eff(), d); _a.Velocity.X = v.X; _a.Velocity.Z = v.Z; };   // 80083164(+0x1C4, +0x87C, d)
    const Cur = () => _a.Anim.CurrentClip;                             // +0x85E
    const F16 = () => (R12_START[Cur()] || 0) + _a.Anim.clipFrames;    // child +0x16
    const End = n => _w.AnimMarker(_a, 1, n);                          // 800F8078(actor, 1, n)
    // 80080B60 / 80080C2C: the request also does +0x320 &= 0xFFFF7FF3 (80080B60, 80080BC0, 80080C54) or &= ~0xC (80080C2C)
    const Clip = (c, mode) => { _a.Anim.Request(c, mode === undefined ? 0x180 : mode); _a.Flags &= mode === undefined ? 0xFFFF7FF3 : ~0xC; };
    const Sub = sub => { _a.PendingSubState = sub; };
    const BC0 = (sub, c) => { Sub(sub); if (Cur() !== c) Clip(c); };
    const C54 = (sub, c, mode) => { Sub(sub); Clip(c, mode); _a.Flags &= 0xFFFF7FF3; };
    const Dist = () => _a.DistanceToPlayer;
    const PlayerOk = () => _w.PlayerState === 1 && !_w.GlobalBlockA3040; // 800F80DC

    // 800F8104: player between the rays at yaw +- k*11
    function Cone(k) {
      const p = Pos(), e = Eff();
      const r1 = evPolar(s16(e + k * 11), 100), r2 = evPolar(s16(e - k * 11), 100);   // 8006FE90 here, not 80083164 (fork port12.js)
      return Side(p, V(r1.X + p.X, 0, r1.Z + p.Z), PP().X, PP().Z) > 0 &&
             Side(p, V(r2.X + p.X, 0, r2.Z + p.Z), PP().X, PP().Z) < 0;
    }
    // 800F828C: attack test
    function AttackTest() {
      if (_w.GlobalBlockB87C8 || _w.GlobalBlockA3040 || Dist() >= 0x1771 || !(_a.Flags & 0x40) || !Cone(0x5A)) return;
      if (rnd() < 0x7F) C54(4, 3, 4); else C54(5, 4, 4);
    }
    // 800F8338: form switch
    function FormSwitch() {
      if (Cur() === 1) {
        if (++_s.Timer < 0x96 || _s.Acc > 299) return;
        Clip(2, 2); _a.Speed = R12_GAIT[1]; _s.Acc = 0; _s.Flags |= 1;
      } else if (Cur() === 2) {
        if (_s.Acc < 300) return;
        Clip(1, 2); _a.Speed = R12_GAIT[0]; _s.Acc = 0; _s.Timer = 0; _s.Flags &= ~1;
      }
    }
    const WalkClip = () => (_s.Flags & 1) ? 2 : 1;

    // prologues 0x800FA050
    const ClearHit = () => { _a.DamageQueue.length = 0; _a.Flags &= ~0x10; };
    const Pro = {1: ClearHit, 2: ClearHit, 3: () => { AttackTest(); FormSwitch(); },
      4: () => { Pos().X = 0; _a.Velocity.X = 0; }, 5: () => { Pos().X = 0; _a.Velocity.X = 0; }};

    const Se = id => { if (typeof sndSe === 'function') sndSe(6, id, 0x7f, 0x7f); };                  // 80080EEC(6, id, 127, 127)
    // 800F8690 / 800F8AD4: entrances (b = 0 for A, 1 for B)
    function Entrance(b) {
      switch (_a.Step) {
        case 0: _a.Step++;                                              // falls through
        case 1:
          Clip(5, 2);
          Pos().X = b ? 0x1D4C : -0x1D4C; Pos().Y = 1000; Pos().Z = b ? -0x300C : 0x300C;
          _a.Facing = b ? 0x400 : 0xC00;
          _a.ShadowFlagD4 = 1;                                          // 800F8724 / 800F8B68: shadow +0xD4 = 1, never cleared again
          _a.Step++; _a.Flags |= b ? 0x208000 : 0x200000;
          break;
        case 2: case 3: _a.Step++; break;
        case 4: _a.Active = 0; _a.Flags |= 0x100000; _a.Step++; break;
        case 5:
          if (!b) {
            if (Side(V(3000, 0, 2000), V(-3000, 0, 2000), PP().X, PP().Z) >= 0) { _a.Step++; _w.SetEventFlag(0x80063750, 0x3F); _w.RunEntry(_a, 8); }
          } else if (_w.EventFlag(0x80063750, 0x3F) && !_w.EventFlag(0x80063750, 0x40) && _w.PlayerState === 1 &&
                     (Side(V(-3000, 0, -2000), V(3000, 0, -2000), PP().X, PP().Z) >= 0 || _w.OtherHealth(_a) < 0x12D)) {
            delay = 10; _a.Step++; _w.RunEntry(_a, 6); _a.Flags &= ~0x8000;
          }
          break;
        case 6:
          if (b) { if (delay-- >= 1) break; }
          Pos().Y -= 200;
          if (Pos().Y < 1) { _a.Active = 1; Pos().Y = 0; _a.Flags &= ~0x100000; _a.Step++; }
          break;
        case 7: {
          const f = F16();
          if (f === 0x154) {
            if (b) { Se(5); Se(6); _w.SetEventFlag(0x80063750, 0x40); }
            else {                                                      // 800F8690: 80092D68(800A9300), the sounds, 800738B0, the music
              if (typeof catPlayOnce === 'function') catPlayOnce('STG4_10A_3');   // the room object's one-shot (catalog_view.js)
              Se(3); Se(4);
              if (typeof padRumble === 'function') padRumble(0xff, 0xff, 0x16, 9);
              if (typeof sndMusic === 'function') sndMusic(0, 0);       // 0x80063608 = 0, 80012720(0)
            }
          }
          if (f - 0x14E >= 0 && f - 0x14E < 0x14) { Move(-100); _a.Velocity.X *= 2; _a.Velocity.Z *= 2; }
          if (f - 0x18B >= 0 && f - 0x18B < 0x18) Move(-40);
          if (f > 0x1AB) Move(-40);
          if (!End(2)) break;
          Clip(0); _a.Step++;
          break;
        }
        case 8: {
          // part 1 (+0x1D8): while ti +0x16 < ci +0x14, turn 24 and walk. The 0x180 blend into clip 0 keeps ci above ti
          // for 25 frames (trace keys_m 384), so the turn is 600 units (VM tools/vm/parts12.js 4/5 PX=0 PZ=4000: yaw 3096
          // at f135 .. 3672 at f160). It was End(0), a marker test that ended the step after 2 ticks (yaw 3120; user,
          // 2026-10-05: "doesn't seem to animate until its nose is in the wall"). Not modelled: +0x10 < 0 -> no turn.
          const k = _a.Anim.Key ? _a.Anim.Key(1) : null;
          if (k ? k[1] < k[0] : !End(0)) { _a.Facing = s16(_a.Facing + 24) & 0xfff; Move(_a.Speed); break; }
          Clip(1); _a.Step++;
          break;
        }
        case 9: {
          const goal = b ? 0x800 : 0;
          if (_a.Facing !== goal) { _a.Facing += 4; if (!b && _a.Facing > 0xFFF) _a.Facing = 0; if (b && _a.Facing > 0x7FF) _a.Facing = 0x800; }
          if (!b && Pos().X < 0) { Pos().X += 16; if (Pos().X >= 0) Pos().X = 0; }
          if (b && Pos().X > 0) { Pos().X -= 16; if (Pos().X < 1) Pos().X = 0; }
          if (_a.Facing !== goal || Pos().X !== 0) break;
          // 800F8690 / 800F8AD4 step 9 (bank 1 0x80100A50 / 0x80100F64): parts 0 / 7 / 8 (+0x392 + i * 0x5C) shrink from
          // the table's 4500 / 4000 / 4000 to 2500 / 2000 / 2000 (fork VM 4/5 f419: 800828E8 R = 3100 / 3000 / 2600 / 2600
          // with the player's 600; at 4500 the walking crocodile took a push from the player 7690 away)
          _a.PartR = R12_PARTR;
          _a.Step++;
          break;
        }
        case 10:
          BC0(3, Cur()); _a.Flags &= ~0x200000; _s.Timer = 0; _s.Acc = 0;
          break;
      }
    }
    // 800F8FFC: walk (step 0 only)
    function Walk() {
      if (_a.Step !== 0) return;
      if (Dist() < 0x1771) { Pos().X = 0; _a.Velocity.Z = 0; }
      else { Move(_a.Speed); Pos().X = 0; }
      _a.Velocity.X = 0;
      if (_a.SpawnId === 99) {
        if (_w.EventFlag(0x800636F0, 100) || Pos().Z > 2999) return;
        Pos().Z = 3000;
      } else if (_a.SpawnId === 100) {
        if (_w.EventFlag(0x800636F0, 99) || Pos().Z < -2999) return;
        Pos().Z = -3000;
      } else return;
      _a.Velocity.Z = 0;
    }
    // 800F90F0 / 800F91F0: attacks
    function Attack(hitAt, endAt) {
      if (_a.Step === 0) {
        if (F16() > hitAt) {
          if (Dist() < 0x1771 && PlayerOk()) _w.ResolveDamage(_a, R12_ATK);   // 8008566C(a, 6, 0) + 80084D44
          _a.Step++;
        }
      } else if (_a.Step === 1 && End(endAt)) BC0(3, WalkClip());
    }
    // 800F92EC: stagger
    function Stagger() { if (End(2)) { _a.Mode = 1; BC0(3, WalkClip()); } }
    // 800F9364: death
    function Death() {
      if (_a.Step === 0) { _a.Flags |= 2; _a.Step++; }
      if (_a.Step === 1) {
        const f = F16();
        if ((f - 0x1C5 >= 0 && f - 0x1C5 < 9) || (f - 0x1E0 >= 0 && f - 0x1E0 < 0xE)) {
          const v = Polar(Eff(), 65); _a.Velocity.X = v.Z; _a.Velocity.Z = v.X;
        }
        if (End(1)) _a.Step++;
      } else if (_a.Step === 2) { _a.Active = 0; _a.Flags |= 0x4001; _a.Step++; }
    }
    // 800F94D8: sub 13, which no transition requests (unreached, kept; from the re-demo fork, checked in redb): scale 0
    // and the shadow hidden, scale back on pad button 0x20 newly pressed (800B4EA8 & 0x20 and not 800B3FF0 & 0x20; the
    // viewer has no pad: _w.Pad20New), then rise 100 a tick (0x800FA04C) to y 2200, clip 9, at its end clip 0, and
    // sink 100 a tick to y 7000, back to step 0
    function Sub13() {
      switch (_a.Step) {
        case 0: _a.Scale0 = true; _a.ShadowFlagD4 = 1; _a.F8B4 = 1; _a.Step++; break;
        case 1: if (!(_w.Pad20New && _w.Pad20New())) break; _a.Scale0 = false; _a.Step++; break;
        case 2: Pos().Y -= 100; if (Pos().Y >= 2200) break; Pos().Y = 2200; Clip(9); _a.Step++; break;
        case 3: if (!End(2)) break; Clip(0); _a.Step++; break;
        case 4: Pos().Y += 100; if (Pos().Y >= 7001) { Pos().Y = 7000; _a.Step = 0; } break;
      }
    }
    const Body = {1: () => Entrance(0), 2: () => Entrance(1), 3: Walk,
      4: () => Attack(0xED, 3), 5: () => Attack(0x129, 2), 8: Stagger, 9: Death, 13: Sub13};

    // 800F9638: resolve the hit queue; 0 dead, 1 nothing, 2 stagger, 3 heavy stagger
    function Resolve() {
      let r = 1;
      for (const [d] of _a.DamageQueue) {
        _a.Health = s16(_a.Health - d);
        if (_a.Health < 1) { _w.PlaySound(_a, 3); _a.Mode = 3; C54(9, 6, 2); return 0; }
        _s.Acc += d;
        if (d >= 0x6E || (d >= 0x50 ? rnd() < 0x7F : rnd() < 0xC)) r = 2;
      }
      if (_s.Acc > 299) r = 3;
      return r;
    }
    // 800F97C0
    function OnHit() {
      _w.PlaySound(_a, 10);                                             // 800F9B84, before 800F97C0
      _a.Flags &= ~0x10;
      const r = Resolve();
      if (r === 0) _w.DropPickup(_a, _a.SpawnId);
      else if (r === 2) { _a.Mode = 2; BC0(8, 3); }
      else if (r === 3) { _a.Mode = 2; BC0(8, 8); _s.Acc = 0; _s.Timer = 0; _s.Flags &= ~1; }
      _a.DamageQueue.length = 0;
    }

    // 800F9B84: the tick
    function Tick(a, w) {
      _a = a; _w = w; _s = K(a);
      if (a.Mode === 0) a.Mode = 1;
      else if (a.Mode >= 1 && a.Mode <= 3) {
        if (a.Mode !== 1) ClearHit();
        else {                                                          // 800F98B8: footsteps (8, 5) on the walk clips off 0x800635A0
          const c = a.Anim.CurrentClip;
          if ((c === 2 || c === 3) && sndCueFc(w.FrameCounter, c === 2 ? 63 : 31)) w.PlaySoundSet(a, 8, 5);   // cued ahead (sound.js)
        }
        const p = Pro[a.SubState]; if (p) p();
        if (a.Mode !== 1 || a.PendingSubState < 0) { const h = Body[a.SubState]; if (h) h(); }
      }
      if (a.Flags & 0x10) OnHit();
      if (a.PendingSubState >= 0) { a.SubState = a.PendingSubState; a.Step = 0; a.PendingSubState = -1; }
    }
    return {Tick, Scratch: a => K(a)};
  }
  return {makeImage};
})();

// ---- viewer host
let r12Group = null, r12Image = null;
const r12Flags = {};
function r12World() {
  const w = r21World();
  w.EventFlag = (bank, id) => !!r12Flags[bank.toString(16) + ':' + id];
  w.SetEventFlag = (bank, id) => {   // bank 0x80063750 = the story flags, kept across rooms: the flag box too (BUGS 19)
    r12Flags[bank.toString(16) + ':' + id] = true;
    if ((bank >>> 0) === 0x80063750 && typeof navFlagSet === 'function') navFlagSet(id);
  };
  w.RunEntry = (a, n) => { if (a.v && a.v.rm) evRunEntry(a.v.rm, n); };   // 800F8690 / 800F8AD4: 8008DB3C(0, n)
  // _DAT_800AB820: the first boss (entrance A) - B comes early when its health drops below 301
  w.OtherHealth = a => { const o = evActors.find(v => v.r12 && v.r12 !== a && v.r12.SubState !== 2 && v.r12.SpawnId === 99); return o ? o.r12.Health : 0x7FFF; };
  w.ResolveDamage = (a, dmg) => {
    if (!(typeof play !== 'undefined' && play.on) || play.dead) return false;
    let atk = dmg; if (play.half) atk = Math.trunc(atk / 2);
    play.hp -= atk; play.flash = 8; play.last = `${a.v.meta.id} hits you for ${atk}`; r1cHurt = 15;
    if (play.hp <= 0) { play.hp = 0; play.dead = true; play.last = 'you are dead'; }
    return true;
  };
  return w;
}
function r12Hit(v, dmg) { const A = v.r12; if (!A || !A.Active) return false; A.DamageQueue.push([dmg, 1]); A.Flags |= 0x10; return false; }
function r12Tick() {
  // No evSeq gate: 800807B4 runs the AI through a scene unless 0x800B7B84 is set, and while scripts run (0x800B87C8 != 0)
  // it zeroes every actor's velocity except spawn ids 0xE8, 99, 100 and 0xED - these two. Entry 8, which entrance A starts
  // itself, shows the drop and the fence crash (VM tools/vm/croc45.js: 7B84 0 throughout, the crash on scene frame 19
  // while the script holds the fence shot 12..27); frozen here, the crocodile came out after the scene (user, 2026-10-05).
  if (gameDrives() || typeof evActors === 'undefined' || !evGroup || !evPlayer || typeof r21World !== 'function') return;
  if (r12Group !== evGroup) { r12Group = evGroup; r12Image = R12.makeImage(); for (const k in r12Flags) delete r12Flags[k]; }
  let slot = 0;
  const w = r12World();
  for (const v of evActors) {
    if (!v.e || v.e.behaviour !== 0x12 || evDormant(v)) continue;
    if (!v.r12) {
      v.r12 = r1cActor(v, slot);
      // the spawn picks the entrance sub-state: f12 0 -> sub 1 (A, id 99), 1 -> sub 2 (B, id 100); their
      // scripted positions match the two spawn records exactly
      Object.assign(v.r12, {Health: R12_HP, Speed: R12_GAIT[0], Active: 1, Step: 0, Flipped: true,
        SubState: (v.e.f12 | 0) + 1});
      // STG4's load on a return to 4/5 (controls.js navLoadActor): 80080BC0(actor, 3, ..) and entry 7's 0x2E clip 1
      if (v.r12Sub) { v.r12.PendingSubState = v.r12Sub; v.r12.PartR = R12_PARTR; }
      // +0x1C6 as written: this port's Facing is the game field (the entrances write 0x400 / 0xC00, the spawn yaws), not
      // r1cActor's e.yaw + 0x800 - with that, 0x32's 2048 walked B away from the corridor (z -14074 -> -14404 in 0.8 s)
      if (v.r12Facing != null) v.r12.Facing = v.r12Facing & 0xfff;
      if (v.r12Clip) { v.r12.Anim.Request(v.r12Clip[0], v.r12Clip[1]); v.r12.Anim.wait = 0; }
      if (v.php !== undefined) { v.php = R12_HP; v.phpMax = R12_HP; }
    }
    slot++;
  }
  for (const v of evActors) {
    const A = v.r12; if (!A || evDormant(v) || A.dead) continue;
    const an = A.Anim;
    // an inactive actor (byte 0 clear) does not advance its clip: the landing effects at key 0x154 are 17
    // frames into clip 5, which is requested at entrance step 1, long before the actor reappears
    if (A.Active) an.clipFrames++;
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
    r12Image.Tick(A, w);
    A.Flags = bodyClip(v, A.Velocity, A.Flags, A.Position.X, A.Position.Z);   // 80081F10 (bodyclip.js)
    const st = navSlide(A.Position.X, A.Position.Z, A.Velocity.X, A.Velocity.Z);   // 8007FCFC, velocity consumed
    A.Position.X = st.x; A.Position.Z = st.z;
    A.Velocity = {X: 0, Y: 0, Z: 0};
    v.o.position.set(A.Position.X, A.Position.Y, A.Position.Z);
    v.o.rotation.y = ((A.Facing + (A.Flipped ? 0x800 : 0) + 2048) & 0xfff) * Math.PI / 2048;
    // byte 0 (Active) is the animation clock, not visibility (fork, re-demo rec12.js): clear, the pose holds (the
    // entrance under the floor at y 1000, the corpse after 800F9364 step 2). Only the scale (sub 13) hides the model.
    v.animStop = A.Active === 0;
    v.o.visible = !A.Scale0;
    if (v.php !== undefined) v.php = A.Health;
    if (A.Flags & 0x4000) { A.dead = true; v.dead = true; }
  }
  for (const v of evActors) { const A = v.r12; if (!A || evDormant(v) || A.dead) continue; A.Flags = r1cInView(A); }   // 80080400 after the move (rec1c.js r1cInView)
}
gameEvery(r12Tick);
