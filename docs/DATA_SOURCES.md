# Gun Survivor App: where every viewer data file comes from

Written on 2026-10-22, from reading the files only. Nothing was run or changed.

This file covers every non-code file and folder under `re-tyrant\viewer\` and says how to rebuild it from the player's JP disc (SLPS-02553).

Paths in the tables:
- `RT` = `C:\Users\user\Documents\CLAUDE CODE\re-tyrant`; scripts live in `RT\` unless a subfolder is given.
- `V` = `RT\viewer`.
- `DISC` = the extracted JP folder (`objdat.DISC`, see section 4).

Each "GM" column says whether the web game mode (fpsTitle, then fps.js, gamevm.js and gvmworker.js) loads the file:
- **GM**: game mode loads it.
- **GM-opt**: loaded, but the game copes when it is missing.
- **V**: the viewer, catalog or editor only.

Runtimes: **py** means Python 3.14 + numpy + Pillow. **node** means node v24. **VM** means a node job that drives tools/vm and the recomp savestates, with serve.py and re-recomp present.

## 1. Inventory

### 1.1 Models (`V\models\`)

| Item | Generator / command | Inputs | Runtime | GM | Size |
|---|---|---|---|---|---|
| index.json | `python export_all.py [ids]` | DISC TEST.BIN, OBJ.DAT, EV_OBJ.DAT, ITEMDAT.DAT, B/DOORANM.BIN, B/STGBG*.BIN, EFFECTX.BIN; EXE + *PROG.BIN from re-recomp\jp | py | GM | 154 KB |
| DOOR_*.json/.bin (155) | export_all.py | as above | py | GM (loadCat; missing = doorFail + the game's picture) | 108 MB bin + 7 MB json |
| ITEM_* (59) | export_all.py | ITEMDAT.DAT | py | GM | 30 MB |
| OBJ_* (31) | export_all.py, then trace_clips.py adds keys | OBJ.DAT, ENEMPROG | py | GM | 38.6 MB bin + 24 MB json |
| OBJ_*.rev.bin | trace_clips.py; `tools/euler_bake.py --rev` | model jsons | py | GM | in OBJ total |
| EV_* (50) | export_all.py | EV_OBJ.DAT | py | GM | 42.8 MB + 8 MB |
| FX_* (12) | export_all.py | EFFECTX.BIN | py | GM (gvmFxmFetch) | 5 MB |
| STG*_ (478) | export_all.py | B/STGBG*.BIN | py | V (ids used only as keys in RESTART_LEADS, HMD_CAMS, STORED_POSES, CAT_LOAD_POSE) | 1.45 GB |
| ROOM_* (205) | `python locations.py` (after export_all) | index.json, STGBG, TEST.BIN, STAGPROG | py | GM (missing = "the viewer has no model of it" + the game's picture) | 1.3 GB bin + 20 MB json |
| LOC_* (4) | locations.py | same | py | GM | 178 MB |
| ROOM/LOC/CUT *.events.json (122+4+6) | `python interactions.py`; `python cut_rooms.py --write`; `python rebake_cuts.py --write` | index.json, clips, ROOMENV.DAT, STAGPROG, **EU disc** (messages.py: EU ROOMENV.DAT + TEST.BIN) | py + re-decomp/tools (roomenv.py, enemprog_*.py) | GM (room graph, actors; serve.py builds /recomp/rooms and /recomp/list from them) | 3.3 MB |
| cut_rooms.json | cut_rooms.py | as above | py | GM (names.js, no ok check) | small |
| *.eul.json/.bin (OBJ 30, EV 50), EULER.json | `python tools/euler_bake.py`, `--ev`, `--rev` | model jsons | py | GM (evLoad) | 34 MB |
| ROOM_*.clut.json (100), clutcopy.json | `python tools/clutcopy.py` | ROOM models + **redb Ghidra DB** (re-tools/redb.py, called through subprocess) | py + redb | GM-opt | 177 MB |
| LOC_6_000-038.floor.json | `python tools/floor6.py` | LOC_6 | py | GM | small |
| HMD_CAMS.json | `python tools/hmd_cams.py` | STGBG HMD | py | GM-opt | small |
| RESTART_LEADS.json | `python tools/restart_leads.py` | events, STAGPROG | py | GM-opt | small |
| STORED_POSES.json | `python tools/stored_poses.py` | events, models | py | GM-opt | small |
| zreset.json / zseq.json | `python tools/zreset.py`, `python tools/zseq.py` | ENEMPROG, models | py | GM-opt | 703 KB (zseq) |
| (in place) cperiod fields | `python tools/cperiod.py` | model jsons | py | GM | none |
| walls_cd.json / walls_m1.json | `python tools/walls_cd.py`, `python tools/walls_m1.py` | ROOMENV.DAT | py | GM-opt | small |
| ROOM_7_{075,0E2,12A,1A9}.fx.json/.png, fx_common.json/png | `python fx_export.py` | EFFECT.BIN, EFFECTX.BIN, TEST.BIN, STAGPROG | py | GM (ROOM_7_0E2 = hp3d power-on cards) | small |
| FX_SPRITES.json/.bin | `python fx_sprites.py` | EFFECT*.BIN | py | GM | small |
| shadow.json | `python shadow_export.py` | OBJ.DAT 0x6F + enemprog_tables | py | GM | small |
| aex\AEX_n.tim (10) | `python tools/aex_export.py` | AEX.DAT | py | GM-opt (loaded on demand) | 0.4 MB |
| map_names.json | `python map_names.py` | STAGPROG, events | py | V/GM-opt | small |
| maps.json + maps\map_NN.bin (39) | `python map_screens.py` | B/MAPTIM.BIN, STAGPROG, events | py | V (M map panel) | 3.3 MB |
| scenario.json | `python scenario_entry.py [rooms.json]`, then `python scenario_poses.py` | /recomp/rooms from a running serve.py (127.0.0.1:8766) or a rooms.json; tools/vm/fnvrun.js POSE=2 | py + VM | V/GM-opt | small |
| *.states.json (OBJ 23, EV 4) | re-tools/clip_models.py | re-decomp/notes/enemies/state_clips.json | py | V (ai.js) | small |
| states_index.json | hand-written | none | none | V | small |
| enemprog_parts.json | no script found | unknown | none | V (play.js) | small |
| enemy_sounds.json/.md | hand audit | none | none | V | small |
| roommap.json | `python tools/roommap/roommap.py` | events | py | V (dev) | small |
| win12.json | `node tools/vm/r12vram.js` | VM VRAM dump | VM | V (navWin12Tex; game mode uses live VRAM) | small |
| stream_areas.json | re-demo `tools/vm/r16floor.js` dump | VM | VM | V | small |
| thumbs\*.png (125) | levelsel.js lvlThumbs in the browser, POSTed to a scratchpad thumbsink.py | rendered viewer | browser | V | 11.8 MB |
| fonts\*.ttf (3) | `python fonts_test/build_ttf.py` (writes fonts_test/out; copied by hand) | font_eu.png (**EU**) | py + fontTools | GM (F10 menu) | small |
| dev\ (heli) | heli_*.py | captures | py | V | 10.5 MB |

### 1.2 Top-level viewer data (`V\`)

| Item | Generator / command | Inputs | Runtime | GM | Size |
|---|---|---|---|---|---|
| tyrant_data.js | `python export_tyrant.py`, then `python tools/legs22.py --write` (adds clip 22) | ENEMPROG + Tyrant records | py | GM (rec16 Tyrant legs) | 27 MB |
| hypnos_data.js | `python export_hypnos.py` | re-recomp\jp | py | V (catalog only, onerror) | 21 MB |
| msg_eu.json | `python msg_eu.py`, then `python tools/item_desc_eu.py` | **EU** ROOMENV/TEST.BIN, EU BIGTIM | py | **GM, required** (gvmmsg.js fetches it with no ok check) | small |
| msg_en.json | `node tools/msg_en.js` | docs/messages_en/part_*.json (hand translation), docs/jp_eu_text.json (jp_compare.py, JP + EU), jp_eu_usage.json, jp_eu_review.json | node | GM-opt (default language 'en'; EU text is the fallback) | small |
| font_eu.png | `python font_eu.py` | **EU** EV_OBJ.DAT @0x75A800 | py | GM (message font) | small |
| font.png / font.json | `python font_extract.py` | **EU** OPTTIM.BIN @0xD30F0 | py | GM (F3 cheats menu; font.json has no ok check) / V (level select) | small |
| conffile_eu.bin (+ .json) | no script; equals EU CONFFILE.BIN from sector 420 on (905216 bytes, checked) | **EU** CONFFILE.BIN | none | build input | 0.9 MB |
| conffile_en.bin/json, conffile_hd.bin/json/_text.json | `python tools/docs_en/build.py`; `HD=1 python tools/docs_en/build.py` | conffile_eu.bin, glyph pkls, docs/documents_en.json | py | GM (docEN reader) | small |
| loadtext.png | GunSurvivor-App\pipeline\gs_loadtext.py (plain 4bpp TIM, identical) | ITEMDAT.DAT | none | GM (gvmLoadText) | small |
| flame.png / flame.jpg | the user's photo | none | none | GM-opt (fps.js candles; onerror tries the next, then state 'missing') | small |
| puddles\puddle_0/1.png | `python tools/puddle_decals.py` | the user's reference photos | py | GM-opt (envPoolImg; imgState 3 = failed) | small |
| menu_thumbs\*.jpg (26) + index.json | viewer/menuthumbs.js captures, then `python tools/menu_thumbs.py` | rendered game | browser + py | GM-opt (F10 previews) | small |
| phonon.wasm | Steam Audio, built with emsdk (scratchpad sa_deps.ps1) | open source, no game data | emsdk | GM-opt (Steam Audio option) | 5.8 MB |

### 1.3 Audio (`V\audio\`)

| Item | Generator / command | Inputs | Runtime | GM | Size |
|---|---|---|---|---|---|
| SE_*.wav (11) | `python sfx_rip.py` | NOISE.BIN, SLPS_025.53, TEST.BIN | py | GM | small |
| XA_t_c.wav (91) | `python xa_rip.py` | the **raw 2352-byte .bin** (the 2048-byte extracted STR/XA files have lost their audio) | py | V | large |
| XA_*.ogg (91) | no script; ffmpeg Vorbis q6 from the WAVs | XA wavs | ffmpeg | V (events.js cutscene player; game mode streams XA from the disc inside the VM) | 9.2 MB |
| room_gain.json, sfx_gain.json, xa_gain.json | `python tools/room_gain.py`, `sfx_gain.py`, `xa_gain.py` | notes/loudness_*.json/txt from the VM surveys loudness_survey.js and sfx_survey.js (savestate slot 0) and loudness_wav.js | VM + py | GM-opt | small |
| music.json | `node tools/vm/musiccue.js all 30` | VM | VM | GM-opt | small |

### 1.4 FMV and cutscenes

| Item | Generator / command | Inputs | Runtime | GM | Size |
|---|---|---|---|---|---|
| fmv\MOV_0..9.mp4, CAPCOM30.mp4 | no script; libx264 + AAC 32 kHz, Lavf61.7.100 (imageio_ffmpeg's ffmpeg 7.1, psxstr demuxer), probably from the raw .bin STR files | the raw .bin | ffmpeg | GM (missing = hold(), then a timed end) | 22 MB |
| fmv\CAPCOM_STILL.png | tools/vm/capstill_pre.js + workerrun.js | VM capture | VM | GM-opt (onerror = timing on black) | small |
| fmv\subs.json | `python tools/fmv_subs.py` | the user's hand-timed captures/cutscenes_aegisub/fmv/*.ass | py | GM-opt | small |
| cutscenes\INDEX.json | `node tools/cut_index.js` | events.json | node | V (editor) | small |
| cutscenes\FMV_SHOTS.json | `python tools/fmv_shots.py` | MP4s | py + ffmpeg | V | small |
| cutscenes\remake\*.cut.json (30) + INDEX | hand-edited in the cutscene editor; INDEX written by serve.py | none | none | GM-opt (gvmmsg.js subtitle edits) | small |

### 1.5 Mods (`V\mods\`)

| Item | Generator / command | Inputs | Runtime | GM | Size |
|---|---|---|---|---|---|
| roomopt\ (412) | `python tools/mod_roomopt.py` (after ROOM_*) | ROOM models | py | GM-opt (index.json fetched at load) | 866 MB |
| roomopt_up\ultrasharp-4x (411), high-fidelity-4x (3) | `python tools/mod_roomopt_up.py` | roomopt + Upscayl upscayl-bin (ESRGAN, GPU/Vulkan) | py + GPU | GM-opt; the user dropped the upscale; not deterministic | 1.72 GB |
| tyrant\TYRANT_*_onebody.glb | `python tools/export_tyrant_onebody.py` | tyrant data + remodel-lab/tools/rigkit.py | py | V/GM-opt | 10 MB |
| tyrant\*_edited.glb | hand remodel | none | none | GM-opt | small |
| re2zombie\clips.json/.bin | `python tools/b31/re2_retarget.py` | **RE2 Beta 2 ISO** (C:\Users\user\claude_work\bh2b2\iso), another game | py | GM-opt (re2Crawl option; rcLoad has no ok check) | small |

### 1.6 Boot files served by serve.py (not under viewer\, but game mode needs them)

| Item | Source | GM |
|---|---|---|
| /recomp/save/<slot> | re-recomp\GunSurvivorRecomp\saves\state_80010B08_slotNN.pst; fpsTitle uses slot 2 (the attract-demo save) | **GM, required**. It is game RAM, cannot ship, and cannot be rebuilt without a cold-boot path. GunSurvivor-App\testdata\boot\slot02.pst is 1403025 bytes, which differs from the recomp slot02 (1427211 bytes). |
| /recomp/bios | re-recomp\psxrecomp\bios\openbios.bin (open source) | GM; can ship |
| /recomp/disc?lba=&n=64 | the raw .bin (serve.py DISC = re-recomp\GunSurvivorRecomp\disc\Biohazard - Gun Survivor (Japan).bin, 419455680 bytes, MODE2/2352) | GM; the player's own disc |
| /recomp/rooms, /recomp/list | built by serve.py from models\*.events.json | GM |

## 2. Dependency order (from the disc to everything)

1. **Disc.** Extract the ISO9660 files to DISC and copy re-recomp\jp\ (TEST.BIN, DEBUG.BIN, ENEMPROG.BIN, OPTION.BIN, STAGPROG.BIN, SLPS_025.53, SYSTEM.CNF). Keep the raw .bin for XA, FMV and the VM. **EU disc** too, until the text is moved to the JP disc.
2. `export_all.py` (re-runs trace_clips.py), then `locations.py`.
3. `interactions.py`, then `cut_rooms.py --write`, then `rebake_cuts.py --write`.
4. `tools/clutcopy.py` (needs redb), `hmd_cams.py`, `restart_leads.py`, `stored_poses.py`, `floor6.py`, `euler_bake.py`, then `--ev`, then `--rev`, then `zreset.py`, `zseq.py`, `cperiod.py`.
5. `fx_export.py`, `fx_sprites.py`, `shadow_export.py`, `tools/aex_export.py`, `tools/walls_cd.py`, `tools/walls_m1.py`, `map_names.py`, then `map_screens.py`.
6. `export_tyrant.py`, then `tools/legs22.py --write`, then `tools/export_tyrant_onebody.py`; `export_hypnos.py`.
7. `sfx_rip.py`; `xa_rip.py`, then the OGG encode; FMV through ffmpeg psxstr (no recorded command).
8. Start serve.py. Then run `scenario_entry.py` and the VM steps: `scenario_poses.py`, `musiccue.js all 30`, the loudness surveys, then `room_gain.py`, `sfx_gain.py` and `xa_gain.py`; then `r12vram.js` and capstill.
9. Text: `msg_eu.py`, then `tools/item_desc_eu.py`, then `node tools/msg_en.js`. Next `tools/docs_en/build.py`, normal and `HD=1`. Then `font_extract.py`, then `font_eu.py`, then `fonts_test/build_ttf.py`. All of this needs the EU disc.
10. `node tools/cut_index.js`, `tools/fmv_shots.py`, then `tools/mod_roomopt.py`.

## 3. Cannot be rebuilt from the JP disc

**The boot savestate (slot 2).** It is required, and game mode cannot start without it. A cold-boot path from the BIOS and the disc is needed.

**Needs the EU disc.** None of these is present raw on the JP disc; the menu and message font blocks were checked and are not there.
- msg_eu.json is required, and gvmmsg.js fails without it.
- font_eu.png
- font.png and font.json (no ok check)
- conffile_eu.bin, and from it conffile_en and conffile_hd
- models\fonts\*.ttf
- the event text inside events.json (messages.py hard-fails)

**Hand-made or user-made.**
- msg_en translation parts
- fmv\subs.json
- cutscenes\remake\*.cut.json
- flame.png/jpg and the puddle photos
- menu_thumbs
- models\thumbs
- states_index.json, enemy_sounds.json and enemprog_parts.json
- tyrant *_edited.glb

**VM-measured.** These can be redone, but only with a VM run:
- the audio gain files and music.json
- scenario poses
- win12.json and stream_areas.json
- CAPCOM_STILL.png

**No recorded command.**
- fmv\*.mp4
- audio\XA_*.ogg
- loadtext.png
- conffile_eu.json

**Not deterministic or not shippable.**
- roomopt_up, from the GPU upscaler.
- mods\re2zombie, which comes from another game and must stay out.
- ROOM_*.clut.json, which needs the redb Ghidra DB.

**What game mode does when they are missing:**
- Most top-level fetches check r.ok or catch, so the game runs without the option.
- msg_eu.json, cut_rooms.json, font.json and re2zombie have no ok check, so the game errors or loses that feature.
- A missing room model shows "no model" and the game's picture.
- A missing door model goes to doorFail and the game's picture.
- A missing FMV calls hold(), then a timed end.
- A missing CAPCOM_STILL plays its timing on black.
- A missing flame or puddle turns the effect off.

## 4. Where the extracted disc came from

- `objdat.DISC` is `D:\Users\user\OneDrive\Desktop\Duckstation 3D Ripper\Resident Evil - Survivor (Europe)\Biohazard - Gun Survivor (Japan)\`. It holds 119 files (349 MB) with 1999 timestamps.
  - Every file is SHA1-identical to the disc.
  - The STR files have 2048-byte sectors, so a plain ISO9660 extractor made the folder (7-Zip style); the tool is not recorded.
  - The raw .bin sits beside it.
- `re-recomp\jp\` holds the same EXE and *.BIN files.
- `re-decomp\records\ROOMENV.DAT` is the same as the disc file.
- EU tree: `...\Resident Evil - Survivor (Europe)\Extracted\`. Its BIOFAT\ holds a mkpsxiso XML (a dumpsxiso-style project).
- For the app: the psx-extract C# tool (CHD/ECM/PBP/cue readers) can produce both the ISO9660 files and the raw sectors from whatever image the player has.

## 5. Runtimes and packages

- Python 3.14.7 with:
  - numpy 2.5.2
  - Pillow 12.2.0
  - capstone 5.0.7 (stagprog.py)
  - fontTools 4.63.0 (build_ttf)
  - imageio_ffmpeg 0.6.0, which ships ffmpeg 7.1 with psxstr and adpcm_xa; ffmpeg is not on PATH.
- node v24.18.0 for msg_en.js, cut_index.js, and the tools/vm VM jobs (these also need re-recomp savestates and serve.py).
- Code outside re-tyrant:
  - re-decomp/tools: roomenv.py, enemprog_tables.py, enemprog_records.py, dump_rooms.py
  - re-tools/clip_models.py
  - re-tools/redb.py and its Ghidra dump DB
  - remodel-lab/tools/rigkit.py
- Optional: Upscayl upscayl-bin (GPU, Vulkan) and emsdk (phonon.wasm).
