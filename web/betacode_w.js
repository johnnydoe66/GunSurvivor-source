// ---- Beta content: the beta disc's own stage code (F10 'beta N: <place> stage code', msg 'betaCode', each off by default).
// Where the demo disc's (SLPM_805.22) STAGPROG module differs from retail's, the difference is written into retail's
// module in RAM right after the game loads it, on its own load path: 800836FC reads module [stage] with 800115A8 and
// returns to 0x80083754, before it calls the module's init. Functions that are the same apart from addresses stay
// retail's own code. The table (betacode_data.js, self.BETACODE_DATA) is made by GunSurvivor-App/tools/beta_patch/
// betarelink.py from the two discs' modules (research/BETA_CODE_RELINK.md): per module the retail word and the beta
// word at each changed address - constants, aligned data words, and whole beta functions relocated in place over their
// retail counterpart (calls through the call map, globals through the data map, module data through the alignment).
// A module is written only when every listed word is still retail's (so another build or an already patched module is
// left alone), and put back when the option is off and every word is the beta's (a savestate taken with it on).
// The engine JS ports (engine.js portAt) skip the functions listed as "own" while their module is patched.
// Enemy records ('E1C', kind 'enem'): the bank binder 8008E440 loads record k into bank 0 (0x800F8000) or its twin
// k+0x28 into bank 1 (0x80100000) and keeps k in the bank slot halfword 0x800B7DF0 + 4 * bank. The sync load returns
// to 0x8008E614; the async one (80077208) finishes later, so the banks are also checked once a frame, at 0x8001108C
// (the main loop, after 800116B4 returns). Bank 1's table (patches1) is bank 0's relocated by +0x8000 (twin.py).
// The record JS ports (porttab.js) skip addresses listed as own here. Writes happen inside a hook, so the JIT
// re-checks its compiled blocks' code words (mipsvm jitBlock: the hook epoch _jw moved).
// Off = no hook and nothing written: RAM as none.
const BC = {on: {}, vm: null, own: new Set(), ownS: [], ownE: [[], []], eKey: ['', '']};
self.BC_OWN = BC.own;
function bcOwn() { BC.own.clear(); for (const a of BC.ownS) BC.own.add(a >>> 0); for (const L of BC.ownE) for (const a of L) BC.own.add(a >>> 0); }
function bcIs(P, col) { for (const p of P) if ((dv.getUint32(p[0] & 0x1FFFFF, true) >>> 0) !== p[col]) return false; return true; }
function bcSet(P, col) { for (const p of P) dv.setUint32(p[0] & 0x1FFFFF, p[col], true); }
function bcAny() { for (const k in BC.on) if (BC.on[k]) return true; return false; }
// the stage module in RAM to its option (at its load, at start, on a toggle while the room loads next)
function bcSync() {
  const D = self.BETACODE_DATA;
  BC.ownS = [];
  if (!D || !dv) { bcOwn(); return; }
  const id = dv.getUint32(0xEF8C0, true) >>> 0, k = 'S' + ((id - 15) | 0), d = D[k];
  if (d && d.kind === 'stag' && id === d.id) {
    if (BC.on[k]) { if (bcIs(d.patches, 1)) bcSet(d.patches, 2); }
    else if (bcIs(d.patches, 2)) bcSet(d.patches, 1);
    if (d.patches.length && bcIs(d.patches, 2)) BC.ownS = d.own;
  }
  bcOwn();
}
// the enemy record in each bank to its option; the first listed word tells retail / beta / other at a glance
function bcEnem() {
  const D = self.BETACODE_DATA;
  if (!D || !dv) return;
  let ch = false;
  for (let b = 0; b < 2; b++) {
    const rec = dv.getInt16(0xB7DF0 + 4 * b, true), k = 'E' + (rec & 0xFF).toString(16).toUpperCase().padStart(2, '0'), d = rec > 0 ? D[k] : null;
    const P = d && d.kind === 'enem' ? (b ? d.patches1 : d.patches) : null;
    if (!P || !P.length) { if (BC.ownE[b].length) { BC.ownE[b] = []; ch = true; } BC.eKey[b] = ''; continue; }
    const w0 = dv.getUint32(P[0][0] & 0x1FFFFF, true) >>> 0, tag = k + ':' + w0;
    if (tag === BC.eKey[b]) continue;                  // nothing moved in this bank since the last look
    if (BC.on[k]) { if (w0 === P[0][1] && bcIs(P, 1)) bcSet(P, 2); }
    else if (w0 === P[0][2] && bcIs(P, 2)) bcSet(P, 1);
    const w1 = dv.getUint32(P[0][0] & 0x1FFFFF, true) >>> 0;
    const own = w1 === P[0][2] && bcIs(P, 2) ? (b ? d.own1 : d.own) : [];
    // remember the state only when it is settled (all retail or all beta): a record still loading is looked at again
    BC.eKey[b] = own.length || (w1 === P[0][1] && bcIs(P, 1)) ? k + ':' + w1 : '';
    if (own.length !== BC.ownE[b].length || own !== BC.ownE[b]) { BC.ownE[b] = own; ch = true; }
  }
  if (ch) bcOwn();
}
function bcHasE() { for (const k in BC.on) if (BC.on[k] && k[0] === 'E') return true; return false; }
function bcHooks() {
  if (BC.vm === vm) return; BC.vm = vm;
  const prev = vm.hooks.get(0x80083754);
  vm.hooks.set(0x80083754, v => { bcSync(); return prev ? prev(v) : true; });
  for (const at of [0x8008E614, 0x8001108C]) {
    const pe = vm.hooks.get(at);
    vm.hooks.set(at, v => { if (bcHasE()) bcEnem(); return pe ? pe(v) : true; });
  }
}
// start / message: m.betaCode = {S5: true, ...}
function bcStart(on) {
  BC.vm = null; BC.on = Object.assign({}, on || {});
  if (bcAny()) bcHooks();
  bcSync();   // a savestate's module: to the option now (off and retail: nothing written)
  BC.eKey = ['', '']; BC.ownE = [[], []]; bcEnem(); bcOwn();   // and the savestate's enemy banks
}
// a stage takes it at its next load; an enemy record at the next frame (both banks; off puts retail's words back)
function bcMsg(key, on) { BC.on[key] = !!on; if (vm && bcAny()) bcHooks(); if (key[0] === 'E') { BC.eKey = ['', '']; bcEnem(); } }
