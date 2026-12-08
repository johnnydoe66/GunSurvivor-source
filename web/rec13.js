// ENEMPROG records 0x13 / 0x14 (byte-identical images) - three-part walker, stage 2 rooms 6/8/13 (0x13)
// and 10/12, s12r7, s14r3 (0x14).
//
// Translated from decomp/enemprog/enem13.c (load base 0x800F8000, re-decomp/records/enemprog_13.bin);
// every routine keeps its address as its name. Notes: re-decomp/notes/enemies/13.md.
// Scratch 0x800FABF8 + slot*0x1B4 (pointer 800FAF60): +0 wall-avoid side, +1 stage, +3 60-frame counter,
// +0xA roar timer, +0xC clip frame counter, +0x14 seed byte (never written: 0), +0x21 room setup done.
// +0x840 table 0x800FA7A8: [-15, -30, 180, 210, 240, 270, 20, 30, 40, 0x2000, 500, ...]: hp is one of
// 180/210/240/270 (800832D0 entry 2); 800F8454(actor, k) deals type 6 + k: swipe k 1 = 30, grab k 2 = 40.
// 800F8CCC(actor, 2, 1) = the end flag one key ahead on child 2 (EndKey below).
// Yaws are in the viewer frame (game + 0x800); this record writes no absolute yaw.
// Room gates (stage 2): room 6 needs story bit 0x68, room 13 bit 0x6E, else stage 0xF = dormant.
// r13Story holds those bits (default clear, as on a fresh save).
// Not modelled: sounds, the roar effect 8009980C, 80084D44, 800809D8. The colour mode 800F832C reads the player's
// equipment (none in viewer mode: mode 0); the draw callback 800F9B34 sets the ambient (GsSetAmbient 8002E5EC) to the
// slot's +40/44/48 (A.Light, events.js actorGteLight a.amb).
// The pose blend 800F8018 / 81B0 / 825C, the three part actors (below) and 800F8C88 at the death's end (host) are.
// Every sub-state body returns at once while part 1's ci == srcii (the commit tick and the blend into the new clip:
// 8 ticks at the requests' mode 0x80, 2 at the hit reactions' 0x20), so the AI does nothing on those ticks.
const R13_DMG = {7: 30, 8: 40};
// The three part actors (800F9DB0): OBJ.DAT 0x77 (24 faces, one coordinate, 23 MIMe vertices), one copy each, hung on
// owner coordinates 4 / 10 / 15 (0x800FABF4) and drawn from the second draw list. Game mode draws them from the game's
// own part actors (gamevm.js gvmAtt; vertices: gvmworker.js mimeHdr). Viewer mode draws them from this port's own
// blend (r13PartShape, r13PartsDraw).
let r13PartMeta = null;
fetch('models/OBJ_77.json').then(r => r.json()).then(m => fetch('models/OBJ_77.bin').then(r => r.arrayBuffer()).then(b => { r13PartMeta = [m, b]; })).catch(() => {});
function r13PartMesh() {
  if (!r13PartMeta) return null;
  const [m, bin] = r13PartMeta, A = m.atlas, cols = A.w / 256;
  if (!m._tx) {
    const px = new Uint8Array(bin.slice(0, A.w * A.h * 4)); px.fill(255, px.length - 4);    // untextured faces: last texel white
    m._tx = new THREE.DataTexture(px, A.w, A.h, THREE.RGBAFormat);
    m._tx.magFilter = m._tx.minFilter = THREE.NearestFilter; m._tx.flipY = false; m._tx.needsUpdate = true;
    if (typeof tpModel === 'function') tpModel('OBJ_77', A, px, m._tx);   // HD texture pack (roomopt.js)
  }
  const C = m.corners, n = C.length, geo = new THREE.BufferGeometry();
  const P = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
  C.forEach((c, i) => {
    P.set([c[0], c[1], c[2]], i * 3);
    if (c[8] >= 0) { uv[i * 2] = ((c[8] % cols) * 256 + c[9] + 0.5) / A.w; uv[i * 2 + 1] = (Math.floor(c[8] / cols) * 256 + c[10] + 0.5) / A.h; }
    else { uv[i * 2] = (A.w - 0.5) / A.w; uv[i * 2 + 1] = (A.h - 0.5) / A.h; }
    col.set(c[14] & 1 ? [1, 1, 1] : [c[11] / 128, c[12] / 128, c[13] / 128], i * 3);
  });
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({map: m._tx, vertexColors: true, alphaTest: 0.01, side: THREE.DoubleSide}));
  mesh.frustumCulled = false; mesh.userData.cs = C;
  if (typeof actorStp === 'function') actorStp(mesh, C);   // semi faces' STP texels blend (events.js)
  return mesh;
}
// V: the part's vertex section (x, y, z per vertex, model units); a corner takes vertex c[15]
function r13PartPose(mesh, V) {
  const C = mesh.userData.cs, P = mesh.geometry.attributes.position.array;
  for (let i = 0; i < C.length; i++) {
    const v = C[i][15];
    if (v < 0 || v * 3 + 2 >= V.length) continue;
    P[i * 3] = V[v * 3]; P[i * 3 + 1] = V[v * 3 + 1]; P[i * 3 + 2] = V[v * 3 + 2];
  }
  mesh.geometry.attributes.position.needsUpdate = true;
}
// The pose blend (800F81B0 push, 800F825C request, 800F8018 blend), the part actors' only input: 16 keys, each a
// 40-tap filter (kernel 0x800FAAA8, period 0x28) over impulses of 0x1000. 825C fires one every tick the body is not
// blending into a clip: channel (ring base + i) & 15 for the first entry i of list 0x800FAB88 with counter <= entry/2.
// 81B0 advances the ring base by the sub-state's count 0x800FAB70 once per request (+0x1A0); its ring pointer
// (scratch +0x198) is null, so it never remaps a diff. Checked against the game on its own inputs, tick by tick
// (tools/vm/p13g.js, 2/8 and 2/10: 4040 ticks of subs 0 / 1 / 2; counter, ring base and all 16 keys equal).
const R13_BN = [6, 7, 4, 0, 3, 3, 7, 0, 0, 0, 0];                        // 0x800FAB70: list entries per sub-state
const R13_BL = [8, 16, 24, 32, 40, 48, 0];                                 // 0x800FAB88: one list for all eleven
const R13_COEF = [0, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 230, 260, 290, 280, 240, 230, 220,
  210, 200, 190, 180, 170, 160, 150, 140, 130, 120, 110, 100, 90, 80, 70, 60, 50, 40, 30, 0];   // 0x800FAAA8
function r13BlendNew() { return {t: 0xA0, cur: 0, ring0: 0, pushed: 0, trig: [], hist: new Int32Array(16 * 40), keys: new Int32Array(16)}; }
// 800F8018 and the +0x12 step after it. (The game's frame word is a u16: 36 minutes in, t - i goes negative and the
// game reads the previous channel's history - not modelled, read as 0.)
function r13BlendStep(B) {
  const imp = new Int32Array(16); for (const k of B.trig) imp[k] += 0x1000; B.trig.length = 0;
  for (let k = 0; k < 16; k++) {
    B.hist[k * 40 + B.t % 40] = imp[k];
    let s = 0; for (let i = 0; i < 40; i++) s += (B.hist[k * 40 + (B.t - i) % 40] || 0) * R13_COEF[i];
    B.keys[k] = s >> 12;
  }
  B.t = (B.t + 1) & 0xFFFF;
}
// The part's vertex section as GsU_04010020 leaves it (mime13.py Mime.apply, on the exported OBJ_77 mime data): key k
// with its mask bit set adds key * diff >> 12 through diff list entry k (all 27 bits are set on OBJ_77). Keys 16..26
// stay 0 (800F9DB0 zeroes them; 800F8018 writes 16).
function r13PartShape(keys) {
  const M = r13PartMeta && r13PartMeta[0].mime; if (!M) return null;
  const V = Int16Array.from(M.v0), nv = V.length / 3;
  for (let k = 0; k < Math.min(M.keys, 16, M.diffs.length); k++) {
    const key = keys[k], d = M.diffs[k];
    if (!((M.bits >>> k) & 1) || !key) continue;
    for (let i = 0, n = (d.length - 1) / 3; i < n && d[0] + i < nv; i++) for (let a = 0; a < 3; a++) V[(d[0] + i) * 3 + a] += (key * d[1 + i * 3 + a]) >> 12;
  }
  return V;
}
// Viewer mode: the parts on body coordinates 4 / 10 / 15 (0x800FABF4), each under its root (+0x180, which 8006FD84
// builds from +0x1C4; measured on 2/10: part 0 yaw 0x800 roll 0xDAC, part 1 none, part 2 yaw 0x800, no translation;
// the lethal hit zeroes part 0's roll, 800F9A00). World = body coordinate x root, as the game draws them (p13f.js).
const R13_PART_COORD = [4, 10, 15];
const R13_ROOT = [[-2500, -3244, 0, -3244, 2500, 0, 0, 0, -4096], [4096, 0, 0, 0, 4096, 0, 0, 0, 4096],
  [-4096, 0, 0, 0, 4096, 0, 0, 0, -4096]];
let r13RootM = null;
function r13PartsDraw(v, A) {
  if (!r13PartMeta || !r13PartMeta[0].mime) return;
  if (!r13RootM) r13RootM = R13_ROOT.map(r => new THREE.Matrix4().set(r[0] / 4096, r[1] / 4096, r[2] / 4096, 0, r[3] / 4096, r[4] / 4096, r[5] / 4096, 0, r[6] / 4096, r[7] / 4096, r[8] / 4096, 0, 0, 0, 0, 1));
  if (!v.r13parts) {
    const m0 = r13PartMesh(); if (!m0) return;
    v.r13parts = [0, 1, 2].map(i => {                                    // one shape for all three (the same keys)
      const g = new THREE.Group(), m = i ? new THREE.Mesh(m0.geometry, m0.material) : m0;
      m.frustumCulled = false; g.add(m); g.matrixAutoUpdate = false; v.o.add(g); return g;
    });
  }
  const P = v.r13parts, nc = v.clip ? v.clip.n : 0, on = !!(v.W && nc > 15 && !A.Off);
  P.forEach(g => { g.visible = on; });                                  // game mode hides them (gamevm.js gvmBlend)
  if (!on) return;
  if (A.PartShape) r13PartPose(P[0].children[0], A.PartShape);
  const f = Math.min(v.f | 0, v.clip.frames - 1), M = v.W;
  P.forEach((g, i) => {
    const k = (f * nc + R13_PART_COORD[i]) * 12;
    g.matrix.set(M[k], M[k + 1], M[k + 2], M[k + 9], M[k + 3], M[k + 4], M[k + 5], M[k + 10], M[k + 6], M[k + 7], M[k + 8], M[k + 11], 0, 0, 0, 1)
      .multiply(r13RootM[i === 0 && A.PartRoll0 ? 2 : i]);
    g.matrixWorldNeedsUpdate = true;
  });
}
const r13Story = {0x68: false, 0x6E: false, b40: false};   // b40 = bit 0x40 of the 0x80063730 bank
// Stage 2 room 8 (STAGPROG.STG2 FUN_800EFAB0, case 8): bit b40 clear -> spawn ids 0x30 / 0x31 get
// +0x29 = 0, i.e. never updated. Console, fresh warp: both 0x13 there sit at +0x29 = 0.

const R13 = (() => {
  const V = (X, Y, Z) => ({X, Y, Z});
  const Polar = (yaw, len) => evPolar(yaw, len);   // 8006FE90 with rot (0, yaw - 0x800, 0): events.js evRotv (was trunc / float sin * len; fork)
  const Side = (a, b, x, z) => (b.Z - a.Z) * (x - a.X) - (b.X - a.X) * (z - a.Z);   // 8007C740
  const s16 = v => (v << 16) >> 16;
  const sg = v => v > 0 ? 1 : -1;

  function makeImage() {
    const slots = [];
    let _a = null, _w = null, _s = null;
    const K = a => slots[a.Slot] || (slots[a.Slot] = {Side: 0, Stage: 0, C60: 0, T: 0, Seed: 0, Done: 0, Cnt: 0, Prev: 0, Last: 0, B: r13BlendNew()});
    const Pos = () => _a.Position, PP = () => _w.PlayerPosition;
    const Dist = () => _a.DistanceToPlayer;
    const Frame = () => _s.Cnt;                                         // scratch +0xC: part 1's key steps (Tick)
    const EndKey = () => _a.Anim.Marker(1, 2);                          // 800F8CCC(actor, 2, 1): key[ti + 1] of part 2
    // part 1's ci == srcii (body seq +0x14 == +0x0E): the commit tick and the blend into the clip
    const InBlend = () => { const k = _a.Anim.Key(1); return k ? (k[0] === 0xFFFF || (k[2] & 0x400) !== 0) : _a.Anim.clipFrames === 0; };
    const Req = (n, mode = 0x80) => { _a.Active = 1; _a.PendingSubState = n; _a.Anim.Request(n, mode); _a.Flags &= 0xFFFF7FF3; _s.B.pushed = 0; };   // 800F8D30 (+0x1A0 = 0)
    // 800F81B0, called by bodies 0 / 1 / 4 / 6 until the next request: the ring base moves on by the entry count
    function Push(sub) { const B = _s.B; if (!B.pushed) { B.ring0 = B.cur; B.cur = (B.cur + R13_BN[sub]) & 15; B.pushed = 1; } }
    function Request(sub) {                                             // 800F825C
      for (let i = 0; i < R13_BN[sub]; i++) if (_s.Cnt <= R13_BL[i] >> 1) { _s.B.trig.push((_s.B.ring0 + i) & 15); break; }
    }
    const Vel = len => { const v = Polar(_a.Facing, len); _a.Velocity.X = v.X; _a.Velocity.Z = v.Z; };     // 8006FE90(+0x1C4, +0x87C)
    const NotFaced = () => ((Math.abs(s16(_w.PlayerFacing) - s16(_a.Facing)) - 0x47D) & 0xffff) > 0x706;  // 800F8C28

    // 800F84B8: player between the rays at yaw +- w
    function Cone(w) {
      const p = Pos(), r1 = Polar((_a.Facing + w) & 0xffff, 100), r2 = Polar((_a.Facing - w) & 0xffff, 100);
      return Side(p, V(r1.X + p.X, 0, r1.Z + p.Z), PP().X, PP().Z) > 0 && Side(p, V(r2.X + p.X, 0, r2.Z + p.Z), PP().X, PP().Z) < 0;
    }
    // 800F8628: first wall of list 1 crossed from its front side
    function Cross(p, q) {
      const walls = _w.Walls; if (!walls) return -1;
      for (let i = 0; i < walls.length; i++) {
        const w = walls[i], A = {X: w[0], Z: w[1]}, B = {X: w[2], Z: w[3]};
        const i1 = Side(A, B, p.X, p.Z);
        if (sg(i1) * sg(Side(A, B, q.X, q.Z)) < 0 && sg(Side(p, q, A.X, A.Z)) * sg(Side(p, q, B.X, B.Z)) < 0 && i1 < 1) return i;
      }
      return -1;
    }
    const Ahead = lead => { const d = Polar(_a.Facing, -100); return Cross(Pos(), V(d.X * 10 * lead + Pos().X, 0, d.Z * 10 * lead + Pos().Z)); };  // 800F87D0
    // 800F88AC: wall avoidance
    function Avoid(lead, turn) {
      if (turn === 0) turn = s16(Math.imul(_w.Rand(), _s.Seed) % 100 + 0x33);
      const i = Ahead(lead);
      if (i === -1) { _s.Side = 0; return -1; }
      if (_s.Side === 0) {
        const y = _a.Facing;
        _a.Facing = (y + 0x400) & 0xfff; const l = Ahead(lead);
        _a.Facing = (_a.Facing + 0x800) & 0xfff; const r = Ahead(lead);
        if (i === l) _s.Side = 1;
        else if (i === r) _s.Side = 2;
        else if (l === -1) _s.Side = r !== -1 ? 2 : (_s.Seed & 1) + 1;
        else if (r === -1) _s.Side = 1;
        else _s.Side = _w.WallDistance(i, Pos()) < 1000 ? (_s.Seed & 1) + 1 : 0;
        _a.Facing = y;
      }
      if (_s.Side === 1) _a.Facing = _a.Facing - turn;
      else if (_s.Side === 2) _a.Facing = _a.Facing + turn;
      _a.Facing &= 0xfff;
      return i;
    }
    // 800F8AD0: steer at the player (lead is always 0 here)
    function Steer(turn) {
      if (Cone(0x38)) return 0;
      const f = Polar(_a.Facing, -100), p = Pos();
      if (Side(p, V(f.X + p.X, 0, f.Z + p.Z), PP().X, PP().Z) < 0) turn = -turn;
      _a.Facing = (_a.Facing + turn) & 0xfff;
      return turn;
    }
    // 800F8D70: a three-state approach on scratch +2 that nothing in this image calls (kept, unreached; OPEN): 0 steers
    // at the player (turn 0x30) until in the cone, 1 looks 2 leads ahead and, on a wall, picks 2 when the player is in
    // the 0x38E cone else 0, 2 avoids (lead 1, turn 0x38) until the way is clear
    function Approach() {
      const st = _s.Ap | 0;
      if (st === 1) { if (Ahead(2) !== -1) _s.Ap = Cone(0x38E) ? 2 : 0; }
      else if (st === 0) { if (Steer(0x30) === 0) _s.Ap = 1; }
      else if (st === 2 && Avoid(1, 0x38) === -1) _s.Ap = 1;
    }
    void Approach;
    function Hurt(k) {                                                  // 800F8454
      if (_w.PlayerState === 1 && !_w.GlobalBlockB87C8 && !_w.GlobalBlockA3040) _w.ResolveDamage(_a, R13_DMG[6 + k]);
    }
    const WallToPlayer = () => Cross(Pos(), PP()) !== -1;               // 800F8C5C
    // 800F8EF0: roar test, once every 60 frames. It draws 80011558 (rand * 0x800635A0) and goes on while the draw % 100
    // >= 0, i.e. unless the product wrapped negative (VM tools/vm/diff13.js s2_10: the draw was missing here, so every
    // later rand in the room shifted by one)
    function Roar() {
      _s.C60 = (_s.C60 + 1) & 0xff;
      if (_s.C60 < 0x3C) return 0;
      _s.C60 = 0;
      if (Math.imul(_w.Rand(), _w.FrameCounter | 0) % 100 < 0) return 0;
      if (!Cone(0x200) || !(_a.Flags & 0x40) || WallToPlayer()) return 0;
      _s.Stage = 4; Req(0); return 1;
    }
    // 800F8FE4: attack test
    function Attack() {
      if (!(_a.Flags & 0x40) || NotFaced() || Dist() >= 0x9C5) return 0;
      if (Steer(0x20) !== 0 || _w.GlobalBlockA3040) return 0;
      Req((Math.imul(_w.Rand(), _w.FrameCounter | 0) & 1) === 0 && Dist() <= 0x5DB ? 9 : 2);
      return 1;
    }
    const Wander = () => {                                              // 800F90E8
      Vel(-30); Avoid(2, 0x38);
      if (_w.PlayerHealth > 0 && ((_a.Flags & 0x10) || Dist() < 0x1F41)) _s.Stage = 2;   // 800F8E78
    };
    const Hunt = () => {                                                // 800F9180
      if (_a.Step === 0) { _s.C60 = 0; _a.Step++; }
      Vel(-30); Steer(0x10);
      if (Dist() > 9999) _s.Stage = 1;                                  // 800F8EC8
      Roar(); Attack();
    };

    const Subs = [
      () => {                                                           // 800F92B8 stand
        Push(0);
        if (InBlend()) return;
        if (_s.Stage === 2) { const a = Roar(), b = Attack(); if (!a && !b) Req(1); }       // 800F9130
        else if (_s.Stage === 0) { if (_a.Flags & 0x40) { _s.Stage = 1; Req(1); } }       // 800F90A4
        else if (_s.Stage === 4) {                                      // 800F9204 roar (sound 7)
          if (_a.Step === 0) { _w.PlaySound(_a, 7); _s.T = 0x14; _a.Step++; }
          else if (_a.Step === 1 && _s.T-- === 1) _s.Stage = 2;
        }
        Request(0);
      },
      () => {                                                           // 800F93AC walk (sound when +0xC / +0xE are 16 / 16 or 46 / 46)
        Push(1);
        if (InBlend()) return;
        if (_s.Cnt === _s.Prev && (_s.Cnt === 16 || _s.Cnt === 46)) _w.PlaySoundSet(_a, 1, 0);   // u32 +0xC: every frame the counter rests there
        if (_s.Stage === 1) Wander();
        else if (_s.Stage === 2 || _s.Stage === 4) { _s.Stage = 2; Hunt(); }
        Request(1);
      },
      () => {                                                           // 800F94D0 swipe
        if (InBlend()) return;
        const st = _a.Step;
        if (st === 0 && Frame() === 0x39) { _w.PlaySound(_a, 6); _a.Step++; }
        if (st <= 1 && Frame() > 0x39) {                                // step 0 falls through too (the counter never skips 0x39)
          if (Frame() < 0x43) {
            if ((_a.Flags & 0x40) && Dist() <= 2999 && !NotFaced()) { Hurt(1); _a.Step++; }
          } else _a.Step++;
        }
        if (EndKey()) Req(1);
        Request(2);
      },
      () => {},
      () => { Push(4); if (InBlend()) return; if (EndKey()) Req(1); Request(4); },     // 800F960C flinch (side/back)
      () => { if (InBlend()) return; if (EndKey()) Req(1); Request(5); },              // 800F96B8 flinch (front)
      () => {                                                           // 800F9718 death (sound 5, one colour step)
        Push(6);
        if (InBlend()) return;
        // step 0: sound 5. Step 1: one step of the slot's ambient (scratch +40/44/48, 1024 each at init) by the colour
        // mode +36 that 800F832C sets from the player's equipment while firing (*0x800A8970 == 7, or 8 with sub 13/15
        // -> 1; 8 with 14 -> 2): mode 1 -10 on all three (while R >= 21), mode 2 R/G +10, B -10 (while R < 240, so
        // never from 1024). Mode 0 (viewer mode: no equipment, so always) never leaves step 1.
        if (_a.Step === 0) { _w.PlaySound(_a, 5); _a.Step++; }
        else if (_a.Step === 1) {
          const L = _a.Light, md = _a.ColMode | 0;
          if (md === 1 && L[0] >= 21) { L[0] -= 10; L[1] -= 10; L[2] -= 10; _a.Step++; }
          else if (md === 2 && L[0] < 240) { L[0] += 10; L[1] += 10; L[2] -= 10; _a.Step++; }
        }
        if (EndKey()) _a.Flags |= 0x10006;                              // and 800F8C88(actor, 0): the host stops the clip
        Request(6);
      },
      () => {},
      () => { if (!InBlend()) Request(8); },                            // 800F98A4 pose loop
      () => {                                                           // 800F98E0 grab
        if (InBlend()) return;
        if (_a.Step === 0) { Hurt(2); _w.PlaySound(_a, 3); _a.Step++; }
        if (_a.Step === 1) { if (Frame() === 0x35) Req(0); }
        else if (_a.Step === 2 && EndKey()) Req(0);                     // unreached: nothing sets step 2 (kept)
        Request(9);
      },
      () => { if (!InBlend()) Request(10); }];                          // 800F99C4 pose loop

    // 800F9A00: hit
    function OnHit() {
      _a.Flags &= ~0x10;
      if (_a.Health >= 1) {
        let sum = 0; for (const [d] of _a.DamageQueue) sum += d;
        if (sum > 200) sum = 200; else _w.PlaySound(_a, 4);
        _a.Health = s16(_a.Health - sum);
        if (_a.Health < 1) { _s.Stage = 0xC; _a.PartRoll0 = true; Req(6, 0x20); }        // part 0 +0x1C8 = 0
        else if (sum > 99) Req(NotFaced() ? 4 : 5, 0x20);
        if (_a.Health < 1) _w.DropPickup(_a);
      }
      _a.DamageQueue.length = 0;
    }

    // 800FA270: the tick
    function Tick(a, w) {
      _a = a; _w = w; _s = K(a);
      if (!(a.Flags & 0x10000)) {
        if (!_s.Done && w.Stage === 2) {                                 // 800F9D78
          const bit = w.Room === 6 ? 0x68 : w.Room === 0xD ? 0x6E : 0;
          if (bit) { if (!r13Story[bit]) _s.Stage = 0xF; else { _s.Stage = 0; _s.Done = 1; } }
        }
        // clip counter +0xC / +0xE / +0x10: one step per key change of part 1, 0 while ti < ci (commit and blend)
        const k = a.Anim.Key(1);
        if (k) { if (k[1] < k[0]) _s.Cnt = 0; else { _s.Prev = _s.Cnt; if (_s.Last !== k[0]) _s.Cnt++; _s.Last = k[0]; } }
        else _s.Cnt = a.Anim.clipFrames;                                // no key trace: the frame count
        if (a.Mode === 0) a.Mode = 1;
        else if (a.Mode >= 1 && a.Mode <= 3) Subs[a.SubState]();
        r13BlendStep(_s.B);                                             // 800F8018, +0x12++
        if (a.Flags & 0x10) OnHit();
      } else a.Flags |= 0x8000;
      if (w.PlayerHealth < 1 && _s.Stage !== 1) { _s.Stage = 1; Req(1); }
      if (a.PendingSubState >= 0) { a.SubState = a.PendingSubState; a.Step = 0; a.PendingSubState = -1; }
    }
    return {Tick, Scratch: a => K(a)};
  }
  return {makeImage};
})();

// ---- viewer host (shares r21World with rec21.js)
let r13Group = null, r13Image = null;
function r13World() {
  const w = r1aWorld();
  const rm = evData && evData.rooms && evData.rooms[0];
  w.Stage = rm ? rm.stage : -1; w.Room = rm ? rm.room : -1;
  return w;
}
function r13Hit(v, dmg) { const A = v.r13; if (!A) return false; A.DamageQueue.push([dmg, 1]); A.Flags |= 0x10; return false; }
function r13Tick() {
  if (gameDrives() || typeof evActors === 'undefined' || !evGroup || evSeq || !evPlayer || typeof r1aWorld !== 'function') return;
  if (r13Group !== evGroup) { r13Group = evGroup; r13Image = R13.makeImage(); }
  const w = r13World();
  let slot = 0;
  for (const v of evActors) {
    if (!v.e || (v.e.behaviour !== 0x13 && v.e.behaviour !== 0x14) || evDormant(v)) continue;
    if (!v.r13) {
      v.r13 = r1cActor(v, slot);
      const f16 = ((v.e.f16 | 0) << 16) >> 16, st = [180, 210, 240, 270], hp = v.php !== undefined ? v.php : st[(f16 < 4 ? Math.max(f16, 0) : gameRand() & 3)];   // 800832D0(actor, 2): tiers at 0x800FA7A8+4, f16 < 4 pins one
      Object.assign(v.r13, {Health: hp, Active: 1, Step: 0, Light: [1024, 1024, 1024], ColMode: 0});   // 800F9DB0: +40/44/48 = 1024
      v.r13.Anim.CurrentClip = 0;
      if (w.Stage === 2 && w.Room === 8 && !r13Story.b40 && (v.e.id === 0x30 || v.e.id === 0x31)) v.r13.Off = true;
    }
    if (v.r13.Off) v.o.visible = false;
    slot++;
  }
  for (const v of evActors) {
    const A = v.r13; if (!A || evDormant(v) || A.dead || A.Off) continue;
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
    r13Image.Tick(A, w);
    if (!(A.Flags & 0x10000)) A.PartShape = r13PartShape(r13Image.Scratch(A).B.keys);   // dead: 800F8018 stops
    A.Flags = bodyClip(v, A.Velocity, A.Flags, A.Position.X, A.Position.Z);   // 80081F10 (bodyclip.js)
    const st = navSlide(A.Position.X, A.Position.Z, A.Velocity.X, A.Velocity.Z);   // 8007FCFC, velocity consumed
    A.Position.X = st.x; A.Position.Z = st.z;
    A.Velocity = {X: 0, Y: 0, Z: 0};
    v.o.position.set(A.Position.X, v.o.position.y, A.Position.Z);
    v.o.rotation.y = ((A.Facing + 2048) & 0xfff) * Math.PI / 2048;
    if (v.php !== undefined) v.php = A.Health;
    // 800F8C88(actor, 0) at the death's end key: every track's speed +0xD = 0 and rframe = 0, so the pose holds on that
    // key (2 before the clip's end) instead of playing out the clip (events.js animStop: the drawn frame stops)
    if (A.Flags & 0x10000) { A.dead = true; v.dead = true; v.animStop = true; }
    v.amb = A.Light[0] === 1024 && A.Light[1] === 1024 && A.Light[2] === 1024 ? null : A.Light.map(x => x / 4096);   // 800F9B34
  }
  for (const v of evActors) { const A = v.r13; if (!A || evDormant(v) || A.dead || A.Off) continue; A.Flags = r1cInView(A); }   // 80080400 after the move (rec1c.js r1cInView)
  for (const v of evActors) if (v.r13 && !evDormant(v)) r13PartsDraw(v, v.r13);
}
gameEvery(r13Tick);
