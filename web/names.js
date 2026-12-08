// Tabs for the model list, and user-given names for every entry.
//
// Category comes from the id prefix: EV_/Tyrant/Hypnos = actors, OBJ_ = enemies (OBJ.DAT), ITEM_ = weapons and
// items (ITEMDAT.DAT), DOOR_ = doors (DOORANM.BIN), FX_/STG<n>_ = props and loose stage sections, ROOM_ = rooms (grouped by
// stage), LOC_ = locations. Names live in localStorage under one key and can be exported/imported as JSON so a
// naming pass survives a reinstall; the id is always shown next to the name.
const NAME_KEY = 'reTyrantNames';
let NAMES = {};
try { NAMES = JSON.parse(localStorage.getItem(NAME_KEY) || '{}'); } catch (e) { NAMES = {}; }

// names.json, when present, holds names shipped alongside the viewer; what the user types wins over it.
// The game's own place names come from its pause map (models/map_names.json, written by map_names.py: the page
// the MAP screen opens in each room, and the name painted on that page). They sit next to the game numbers as
// extra naming and never replace a name the user gave.
let NAME_DEFAULTS = {};
let MAP_NAMES = {rooms: {}, models: {}, stages: {}};
async function nameLoadDefaults() {
  try { NAME_DEFAULTS = await (await fetch('names.json', {cache: 'no-store'})).json(); } catch (e) { NAME_DEFAULTS = {}; }
  try { MAP_NAMES = await (await fetch('models/map_names.json?v=1791060077')).json(); } catch (e) {}
}
// the pause map's name for a game room ("stage/room", game numbering), or ''
function mapNameOf(sr) { const r = MAP_NAMES.rooms[sr]; return r && r.name || ''; }

// The cut rooms (cut_rooms.py -> models/cut_rooms.json): room-table entries with no background on the disc (a STGBG
// span of 0 sectors) that no door leads into or out of. ROOMENV still holds their collision lines and zones, and each
// has an empty catalog model CUT_<stage hex>_<room> carrying them. Every room list marks them in CUT_COL.
const CUT_COL = '#ff6060';
let CUT_ROOMS = {};          // "stage/room" -> its cut_rooms.json entry
const cutReady = fetch('models/cut_rooms.json?v=1791342900').then(r => r.json())
  .then(j => { for (const c of j.rooms) CUT_ROOMS[c.key] = c; }).catch(() => {});
function cutRoom(s, r) { return CUT_ROOMS[s + '/' + r] || null; }
// one line on what the cut room has and lacks (tooltips, level select)
function cutWhy(c) {
  return `no background: its table sector ${c.shares ? `is room ${c.shares}'s` : 'is the end of STGBG' + c.stage.toString(16).toUpperCase() + '.BIN'}` +
    `; no door in or out; ROOMENV: ${c.walls} collision lines, ${Object.values(c.zones).reduce((a, b) => a + b, 0)} zones`;
}

function nameSave() { try { localStorage.setItem(NAME_KEY, JSON.stringify(NAMES)); } catch (e) {} }
function nameOf(key) { return NAMES[key] || NAME_DEFAULTS[key] || ''; }
function nameIsMine(key) { return !!NAMES[key]; }
function nameSet(key, v) { v = v.trim(); if (v) NAMES[key] = v; else delete NAMES[key]; nameSave(); }

// stage id -> its own naming key, so a stage can be called "mansion 1F" once and every room follows
function stageKey(stg) { return 'stage:' + stg; }
function stageLabel(stg) {
  const g = MAP_NAMES.stages[parseInt(stg, 16)], base = g ? `stage ${stg} · ${g}` : `stage ${stg}`;
  const n = nameOf(stageKey(stg)); return n ? `${base}  —  ${n}` : base;
}

const TABS = ['Actors', 'Enemies', 'Weapons', 'Doors', 'Props', 'Rooms', 'Locations'];

function catOf(r) {
  const id = r.id;
  if (id.startsWith('LOC_')) return 'Locations';
  if (id.startsWith('ROOM_') || id.startsWith('CUT_')) return 'Rooms';
  if (id.startsWith('OBJ_')) return 'Enemies';
  if (id.startsWith('ITEM_')) return 'Weapons';
  if (id.startsWith('EV_')) return 'Actors';
  if (id.startsWith('DOOR_')) return 'Doors';
  return 'Props';            // effects and loose stage sections
}

// group inside a tab: rooms and stage sections by stage, everything else by its catalog group
function groupOf(r) {
  let m = /^(?:ROOM|CUT)_([0-9A-F]+)_/.exec(r.id) || /^STG([0-9A-F]+)_/.exec(r.id);
  if (m) return stageLabel(m[1]);
  return r.group;
}

// The game's own numbering is what a list entry leads with: stage and room are the values the engine uses
// (STGBG<stage>.BIN, room = the entry's sector, both hex, as DEBUG.BIN's selector prints them), then the
// pause map's place name. The name after the dash is whatever the user has given the thing.
function gameNumbers(id) {
  const place = k => MAP_NAMES.models[k] ? ` · ${MAP_NAMES.models[k]}` : '';
  let m = /^ROOM_([0-9A-F]+)_([0-9A-F]+)$/.exec(id);
  if (m) return `stage ${m[1]} · room ${m[2]}` + place(id);
  // a cut room has no sector of its own: its game number (stage/room, decimal) instead
  m = /^CUT_([0-9A-F]+)_(\d+)$/.exec(id);
  if (m) return `stage ${m[1]} · CUT room ${parseInt(m[1], 16)}/${m[2]} · no background`;
  m = /^LOC_([0-9A-F]+)_([0-9A-F]+)-([0-9A-F]+)$/.exec(id);
  if (m) return `stage ${m[1]} · rooms ${m[2]}-${m[3]}` + place(id);
  m = /^STG([0-9A-F]+)_([0-9A-F]+)_(\d+)$/.exec(id);
  if (m) return `stage ${m[1]} · room ${m[2]} · section ${m[3]}` + place(`ROOM_${m[1]}_${m[2]}`);
  return id;
}

function tabLabel(r) {
  const n = nameOf(r.id);
  return n ? `${gameNumbers(r.id)}  —  ${n}` : gameNumbers(r.id);
}
