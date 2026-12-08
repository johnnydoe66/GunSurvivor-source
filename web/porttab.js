// The enemy records that have a shadow-tested JS port, and the hook table that runs them. One copy for every host:
// gvmworker.js (the web viewer), tools/vm/portrun.js and the ImGui viewer (QuickJS, games/resurvivor/jsports.cpp).
//
// Each port is hooked at its address in both banks, whatever is loaded now: a room change or the stage select loads
// records later. A record is live in a bank when the bank binder's slot (FUN_8008E440: type at 0x800B7DF0 + 4 * bank)
// names it AND its sub-state table matches exactly, checked on every call. The table alone is not enough: a record's
// image can be shorter than the last one loaded into that bank, and the stale tail still holds the old record's table
// (3/13: record 0x00's table, past the end of record 0x0F's image in bank 1, so the zombie ports ran in place of
// 0x0F's code and faulted). Each address keeps a list of candidates and the live one runs; with none live the MIPS
// there runs.
//
// sub: the table's entries at bank 0 (0 = empty slot, stays 0 in RAM). mod: the port module's global name
// (Z = zombie.js, which exports ZPORT / zSetBank instead of {PORT, setBank}).
const PORT_RECS = [
  {rec: 0x00, tab: 0x800FDA30, mod: 'Z', sub: [0x800FA468, 0x800FA490, 0x800FA490, 0x800FA490, 0x800FA7C0, 0x800FAC30,
    0x800FAD54, 0x800FB2AC, 0x800FB498, 0x800FB510, 0x800FB5F4, 0x800FB860, 0x800FBC64, 0x800FBF6C, 0x800FBF9C]},
  {rec: 0x1A, tab: 0x800FA674, mod: 'PORT1A', sub: [0x800F94A8, 0x800F9670, 0x800F9828, 0x800F9FF4, 0x800FA098,
    0x800F9A78, 0x800FA0EC, 0x800FA0F4, 0x800FA130]},
  {rec: 0x12, tab: 0x800FA088, mod: 'PORT12', sub: [0x800F866C, 0x800F8690, 0x800F8AD4, 0x800F8FFC, 0x800F90F0,
    0x800F91F0, 0, 0, 0x800F92EC, 0x800F9364, 0x800F94C8, 0, 0, 0x800F94D8]},
  {rec: 0x0F, tab: 0x800FADF8, mod: 'PORT0F', sub: [0x800FA0A8, 0x800FA1FC, 0x800FA384, 0x800FA93C, 0x800FA4BC]},
  {rec: 0x0B, tab: 0x800FC190, mod: 'PORT0B', sub: [0x800FB618, 0x800F976C, 0x800F9ABC, 0x800FB6FC, 0x800F9F58,
    0x800FB800, 0x800FB878, 0x800FB8FC, 0x800FB904, 0x800FB9F0, 0x800FB9F8, 0x800FBAAC, 0x800FA070, 0x800FBB60,
    0x800FBB68, 0x800FA1BC, 0x800FBB70, 0x800FA2D4, 0x800FA65C, 0x800FA88C, 0x800FA99C, 0x800FBB78]},
  {rec: 0x0C, tab: 0x800FC3D0, mod: 'PORT0C', sub: [0x800F9024, 0x800F9228, 0x800F9358, 0x800F9488, 0x800F9C58,
    0x800FA028, 0x800FA3E4, 0x800FAAFC, 0x800FAF50, 0x800FB08C, 0x800FB218, 0x800FB458, 0x800FB794, 0x800FB898]},
  {rec: 0x0D, tab: 0x800FF74C, mod: 'PORT0D', sub: [0x800FA724, 0x800FA7F4, 0x800FAA68, 0x800FAD3C, 0x800FB124,
    0x800FB4D4, 0x800FB6F8, 0x800FBB6C, 0x800FBCC8, 0x800FBDF8, 0x800FC0A8, 0x800FC134, 0x800FC49C, 0x800FC890,
    0x800FC8A0, 0x800FC9E8, 0x800FCB4C, 0x800FCDDC, 0x800FCEF4, 0x800FD32C, 0x800FD504, 0x800FD71C, 0x800FDBB0,
    0x800FE200, 0x800FE210, 0x800FE56C, 0x800FE700]},
  {rec: 0x10, tab: 0x800FDC14, mod: 'PORT10', sub: [0x800FA250, 0x800FA2CC, 0x800FA58C, 0x800FA6DC, 0x800FA988,
    0x800FAEA4, 0x800FAFE0, 0x800FB2E4, 0x800FB420, 0x800FB77C, 0x800FB8C0, 0x800FBB68, 0x800FBBBC, 0x800FBEF0,
    0x800FBF8C, 0x800FC0FC, 0x800FC3B4, 0x800FC5E4, 0x800FC65C, 0x800FC848, 0x800FCA78, 0x800FCB3C, 0x800FCCCC,
    0x800FCCDC, 0x800FCE60, 0x800FD11C]},
  // 0x13 and 0x14 are one image (enemprog_13.bin == enemprog_14.bin): one module, a live test per type.
  {rec: 0x13, tab: 0x800FABB4, mod: 'PORT13', sub: [0x800F92B8, 0x800F93AC, 0x800F94D0, 0x800F9604, 0x800F960C,
    0x800F96B8, 0x800F9718, 0x800F989C, 0x800F98A4, 0x800F98E0, 0x800F99C4]},
  {rec: 0x14, tab: 0x800FABB4, mod: 'PORT13', sub: [0x800F92B8, 0x800F93AC, 0x800F94D0, 0x800F9604, 0x800F960C,
    0x800F96B8, 0x800F9718, 0x800F989C, 0x800F98A4, 0x800F98E0, 0x800F99C4]},
  {rec: 0x16, tab: 0x800FDEC0, mod: 'PORT16', sub: [0x800F9E24, 0x800F9FB0, 0x800FA128, 0x800FA2A4, 0x800FA3AC,
    0x800FA4B4, 0x800FA680, 0x800FA688, 0x800FA790, 0x800FA830, 0x800FAA38, 0x800FAA40, 0x800FABD0, 0x800FABD8,
    0x800FABE0, 0x800FABE8, 0x800FABF0, 0x800FAD74, 0x800FAE88, 0x800FAFC8, 0x800FB104, 0x800FB10C, 0x800FB750]},
  // 0x1C: the table is indexed by clip (+792), not by state
  {rec: 0x1C, tab: 0x800FDAE8, mod: 'PORT1C', sub: [0x800FB3E0, 0x800FB4C8, 0x800FB5A8, 0x800FB668, 0x800FB704,
    0x800FB81C, 0x800FB954, 0x800FBA30, 0x800FBA38, 0x800FBB24, 0x800FBC04, 0x800FBCE8, 0x800FBD70, 0x800FBDF8,
    0x800FBE94, 0x800FC0A8, 0x800FC3C0, 0x800FC4B8, 0x800FC4C0]},
  {rec: 0x1E, tab: 0x800FE450, mod: 'PORT1E', sub: [0x800FB268, 0x800FB620, 0x800FB7F8, 0x800FBC0C, 0x800FBD60,
    0x800FC00C, 0x800FBF44, 0x800FC0D4, 0x800FC41C, 0x800FC528, 0x800FC610, 0x800FC684, 0x800FC6C8, 0x800FC770,
    0x800FC7F4, 0x800FC838, 0x800FC98C, 0x800FCA74, 0x800FCE64, 0x800FCF5C, 0x800FD3A8, 0x800FD40C, 0x800FD534,
    0x800FD6D4, 0x800FD858, 0x800FD8B4]},
  // 0x1F: the -O0 record; its scratch block is not relocated (port1f.js SC), the live test reads only the table
  {rec: 0x1F, tab: 0x800FB370, mod: 'PORT1F', sub: [0x800FA3D4, 0x800FA518, 0x800FA620, 0x800FA904, 0x800FA9C8,
    0x800FAA74, 0x800FAB60]},
  {rec: 0x20, tab: 0x800FB3E4, mod: 'PORT20', sub: [0x800F9E7C, 0x800F9F14, 0x800F9FA4, 0x800FA058, 0x800FA190,
    0x800FA300, 0x800FA3CC, 0x800FA428, 0x800FA4D0, 0x800FA578, 0x800FA654, 0x800FA6AC, 0x800FA704, 0x800FA73C,
    0x800FA774, 0x800FA7D0, 0x800FA808, 0x800FA840, 0x800FA848, 0x800FA908]},
  {rec: 0x21, tab: 0x800FC828, mod: 'PORT21', sub: [0x800FA968, 0x800FAA00, 0x800FAA70, 0x800FAB24, 0x800FAC78,
    0x800FADFC, 0x800FAEE0, 0x800FAF3C, 0x800FAFE4, 0x800FB0F4, 0x800FB198, 0x800FB364, 0x800FB48C, 0x800FB504,
    0x800FB57C, 0x800FB5D4, 0x800FB62C, 0x800FB688, 0x800FB6C0, 0x800FB6F8, 0x800FB700, 0x800FB7D0, 0x800FB92C,
    0x800FB9D0]},
];

// lw(a) / lh(a): the host's RAM reads (KSEG0 addresses). mods: {Z: {PORT, setBank}, PORT1A: {PORT, setBank}, ...};
// a record whose module is missing is skipped. Returns {at: Map(address -> [{live, fn, set}]), live()}: live() counts
// the functions live now (the worker reports it at start).
function portHooks(lw, lh, mods) {
  const at = new Map(), recs = [];
  for (const R of PORT_RECS) {
    const M = mods[R.mod];
    if (!M) continue;
    for (const bank of [0, 0x8000]) {
      const live = () => lh(0x800B7DF0 + (bank ? 4 : 0)) === R.rec &&
        R.sub.every((x, i) => (lw(R.tab + bank + 4 * i) >>> 0) === (x ? (x + bank) >>> 0 : 0));
      recs.push({live, n: Object.keys(M.PORT).length});
      for (const [a, fn] of Object.entries(M.PORT)) {
        const k = (parseInt(a, 16) + bank) >>> 0;
        if (!at.has(k)) at.set(k, []);
        // not while the beta enemy code (betacode_w.js, F10 'beta enemy') owns this function: the patched MIPS runs
        const mine = () => !(typeof self !== 'undefined' && self.BC_OWN && self.BC_OWN.has(k)) && live();
        at.get(k).push({live: mine, fn, set: () => M.setBank(bank)});
      }
    }
  }
  return {at, live: () => recs.reduce((s, r) => s + (r.live() ? r.n : 0), 0)};
}

if (typeof module !== 'undefined') module.exports = {PORT_RECS, portHooks};
