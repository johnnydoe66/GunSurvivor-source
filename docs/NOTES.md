# Gun Survivor app (standalone web game)

User decision 2026-10-22: ship the re-tyrant WEB GAME MODE (gvmworker MIPS VM + three.js re-render, every enhancement)
as a standalone app. First run imports the player's own JP disc; then it plays like the viewer's game mode, with no
viewer UI and every option in the F10 menu. The native re-render in GunSurvivor-PC is stopped.

## Layout (shipped folder)
```
Gun Survivor.exe      app/launcher.c + app/server.c (static MinGW, UCRT64: app/build.sh)
web/                  viewer code only (build/stage_web.py): *.js, phonon.wasm, play.html, app.js, vendor/, bios/openbios.bin
import/steps.txt      the first-run import steps (format in launcher.c run_steps)
runtime/recomp/       GunSurvivor_Recompiled.exe (+ assets, bios, ini) - only for the boot-state step
data/                 written on the player's machine: disc/, boot/slot02.pst, rooms.json, models/..., profile/ (Edge), saves/
```

## Pieces
- **server.c**: 127.0.0.1 + ::1, first free port from 47615. GET: web\ then data\ (same path). `/` = play.html.
  `/recomp/disc?lba=&n=` raw 2352 sectors of data\disc\*.bin, `/recomp/bios` (web\bios then data\bios),
  `/recomp/save/<n>` = data\boot\slotNN.pst, `/recomp/list` = [], `/recomp/rooms` = data\rooms.json,
  PUT /saves/<name>, POST /app/quit (sets an event; window_run gives Edge 3 s, then terminates it).
  MIME by extension after stripping `?#` (worker importScripts refuses octet-stream).
- **window_run**: msedge --app with its own --user-data-dir (data\profile), autoplay allowed, no background throttling.
- **launcher.c**: pick + size + SHA-1 (Redump 2e43b4a7...) + copy to data\disc; run import\steps.txt with per-step
  marks data\steps\NNN.ok (resume); data\import_done.txt; desktop shortcut; server + window. `/import-test <img>`
  headless (import_test.txt), `/fullscreen`.
- **play.html** (stage_web.py) = viewer index.html, CDN scripts -> vendor/ (tools/vr/questapk/vendor_dl_20261014),
  app.js before every other script.
- **app.js**: hides #ui/#ribbon/etc.; click-to-start screen (pointer lock needs the gesture) -> fpsTitle(); Esc / lost
  lock opens F10 (paused) instead of leaving game mode; G/F2/H swallowed; worker stop -> start screen with the reason;
  F10 first group "Game": restart from title, quit (settings.js `window.SET_EXTRA`, button rows). re2Crawl forced off
  and its row removed (RE2 beta animations are not this game's data); profiler row removed.
- **settings.js** (viewer, shared): `SET_EXTRA` groups prepended; BUTTON controls as rows (Enter clicks).

## Boot state from the disc (no RAM image shipped)
The web game starts from a psxrecomp savestate (slot 2, attract demo; fpsTitle -> gvmStart(2, .., title=1)).
Step 1 runs the recomp exe with `GS_BOOTSTATE=2` (gs_options.c test_poll): once the demo frame counter 0x800B4018 > 120
it saves slot 2 and exits. Measured: 2 min, saved at poll 5295, demo frame 136, 60 fps, SDL_AUDIODRIVER=dummy.
The recomp writes saves next to ITS EXE (runtime\recomp\saves\), not the working dir.
Verified: the web game boots from it through server.c to the Capcom logo and title (2026-10-22).

## Import pipeline (import/steps.txt)
- pipeline\ mirrors the workspace (build/stage_pipeline.py copies *.py only, never deletes: re-tyrant\viewer is a
  junction to data\ made by a step). Disc extracted by gs_extract.py into pipeline\re-recomp\jp (GS_DISC_DIR), which
  serves both objdat.disc() and the exe/*PROG readers. Python = staged 3.14 (build/stage_python.py), run `-E -s`
  (never -I: -P breaks the scripts' sibling imports).
- Measured from the disc: export_all 1569 model files, 1487 byte-identical to the viewer's; the 82 others differ in
  small rest-pose numbers (to check after the bake steps). locations.py 176 s, interactions 63 s. records 15/15 identical.
- EU disc OPTIONAL (launcher asks once; path only, data\eu\source.txt; %EU%; labels "[EU] " / "[no EU] ").
  With it: msg_eu.json (+descs), font_eu.png, font.png/json, conffile_eu (gs_conffile_eu.py, identical to the viewer's).
  Without it: messages.py has_eu() -> texts None (viewer-mode only; game mode text = gvmmsg.js), gvmmsg.js uses
  msg_en.json alone (the user's translation, shipped), gs_font_fallback.py draws font_eu.png / font.png from Consolas
  Bold in the same 8x14 layout (palette colours measured off the EU font).
- loadtext.png (gs_loadtext.py): ITEMDAT record 0x51 is a plain 4bpp TIM, not LZSS like the other ITEMDAT records
  (catalog._item_tim's lzss path crashes on it); 256x224 at VRAM 512,0, CLUT 320,497. Pixel-identical to the viewer's.
- Full no-EU test (2026-10-22, all steps exit 0) vs re-tyrant\viewer: models 2226 + mods 392 byte-identical.
  Differences, each explained:
  - trace_clips.py was MISSING from the steps: export_all only re-traces models whose OLD json had "keys", so a
    fresh tree got none (the 2026-10-04 trap again). Now step "clip key traces" with the viewer's 33 traced ids.
    After it: traces equal except EV_138 (viewer copy 2026-09-21, before the markOff fix; the app's follows the code).
  - rest poses of ~50 OBJ/EV: <= 0.87 units on ~1500-unit models, rot <= 0.002; viewer copies 2026-10-04/05, older
    than the exporter. Game mode poses every model from the VM.
  - ~20 STG bins (+ the ROOM / roomopt bins merged from them): differ after the 256x256 atlas (geometry/clip data);
    viewer copies 2026-09-14/15, a month older than export_all.py. TO CHECK in the play test (stage 2 rooms 36D/261,
    7/000, D/000).
  - events texts None and fonts/fallback: no EU (by design). cut_rooms carried_by [] after a resumed rerun (history
    field, nothing reads it). fmv mp4: encoder bytes. loadtext.png: PNG bytes, pixels identical.
- EU test (same tree, --eu): all 132 events, font_eu.png, font.png/json, conffile_eu byte-identical; msg_eu.json equal
  in content after the new step "[EU] reader closing line" (gs_closed_eu.py): its `closed` key was hand-made on
  2026-10-21 (no script wrote it) from EU STAGPROG entry 20.
- Not made by the app: conffile_en/hd (docs_en needs glyph pkls cut from the EU font; the reader falls back to
  conffile_eu, then the game's own JP pages), models/fonts/*.ttf (build_ttf needs node; F10 menu falls back),
  ROOM_*.clut.json (needs the redb Ghidra DB), states.json / thumbs / hypnos (viewer only), re2zombie (another game).

## Traps
- Never start the launcher's /switches from Git Bash: it rewrites "/import-test" and "/eu" to "C:/Program Files/Git/...".
  /import-test still matched (substring), " /eu " did not, so the EU disc was silently skipped. Use PowerShell
  Start-Process (or MSYS2_ARG_CONV_EXCL='*'). Real launcher run 2026-10-22: 39 steps 62 min at low priority, then
  the EU part from PowerShell: all EU text/font/events files identical to the viewer.
- app\build.sh needs PATH="/c/Users/user/msys64/ucrt64/bin:$PATH" (user-space MSYS2). Without it the Bash shell's
  gcc is the retcomm clang toolchain: it builds too (615 KB instead of 922 KB) but is not the tested compiler.
- Launcher step marks are data\steps\<label>.ok (since 2026-10-22; were NNN.ok by index, which an added step or the EU
  filter would shift).
- The scratch disc copy in lt2/disc is TYPEW-patched by the old GunSurvivor-PC launcher: SHA-1 b081cc9d..., refused.
  The app does NOT patch the disc (the web game was always run on the original).
- Backslashes in python heredocs AND sed got mangled five times (\v, \b, \a, \r became control characters):
  write steps/paths with the Write/Edit tools, or bytes([92]) in python.

## Status
- [x] server, window, launcher, import runner (resume tested), boot-state step
- [x] play.html + app.js + F10 Game group (screens checked in the pane)
- [x] import steps written (rooms.json via gs_rooms.py, records, models, events, bakes, fx, maps, Tyrant, sfx, movies,
      roomopt, EU text / fallback fonts, loading text); every game-mode item in DATA_SOURCES.md now has a step;
      test run in progress (build/run_steps_test.py)
- [x] full step test, no EU and EU, compared with the viewer (above)
- [x] dist: build/make_dist.py -> dist\GunSurvivor-20261022-0640 (2417 files, 232 MB; python 192 MB of it, trim later).
      Runtime as GunSurvivor-PC\package.sh: build2 exe (has GS_BOOTSTATE; the 10-21 package's exe does not) + zlib1 +
      assets + bios, ini from re-recomp build-release, game.toml with title/nearest, licenses\. Guard: no disc files.
- [x] real launcher /import-test on a copy (lt3): 46 steps with EU; title, new game, intro, first room (7/4) render
- [x] F9 on the start screen (user 2026-10-22 "also load game through F9"): app.js wraps fpsState so a loaded save
      hides the start screen and counts as started; tested: save in 7/4, page reload, F9 -> Enter -> in the room.
      The server's port is fixed (47615), so the IndexedDB saves keep their origin between runs.
- [x] personal build (user: "include normal reader and fonts, texts etc. for me"): make_dist.py --personal copies
      PERSONAL (conffile_en/hd/eu, models/fonts, msg_eu, EU fonts, win12, stream_areas, thumbs, menu_thumbs,
      CAPCOM_STILL) into web\, no game-data guard, "PERSONAL - DO NOT SHARE.txt". dist\GunSurvivor-20261022-0756-personal
      also has data\ from the lt3 import (4.9 GB, no import needed). Shareable: dist\GunSurvivor-20261022-0806.
- [x] all English fonts in the personal build (user 2026-10-22): EU bitmap fonts (font_eu.png, font.png/json), the GS
      menu TTFs, and MS Mincho (the EU pages' face, HD reader / HD menu) copied from the user's font folder
      (make_dist PERSONAL_FONTS) and registered by app.js as FontFace "MS Mincho" (normal + bold); checked loaded
      in the pane. Not in the shareable build (Microsoft font, not redistributable): falls back to an installed one.
      Shareable rebuilt: dist\GunSurvivor-20261022-0811.
- [x] subtitles in play (personal build, new game, 2026-10-22): MOV_0 shows fmv/subs.json's line at 23.4 s in the EU
      font; 7/4's opening scene loads cutscenes/remake/7_4_e1_edit (MED.docs) and anchors on its voice (MED.at f 349),
      the edited two-line page shows. Same files in the shareable build.
- [x] start shows no viewer (user 2026-10-22 "we cannot show the viewer part on start"): play.html gets a black
      #appCover right after <body> (stage_web.py); app.js lifts it only once fps.on + GVM.on + a worker frame + no room
      load (measured: cover held 1.5 s after the click, then the game's own picture). Before, the viewer's startup model
      (the church) showed between the click and the Capcom logo.
- [x] "A well-used projector..." on the black start (user report): the boot savestate (slot 2, attract demo) stands in
      the Movie Theater mid-message; while title = 1 (demo run unshown) gvmmsg.js still drew GVM.B.text. Fixed in the
      viewer's gvmmsg.js (hide while B.title === 1; also the HD reader / menu), copied into both dists. Measured: no ink
      on #fpsMsg through the start.
- [x] headphones / violence cards over 3D 7/2 (hp3d, on by default) never worked: HP3D.ws (the camera) was null - the
      10-21 fork agent's VM pose search (tools/vm/hpmatch.js, player poses only) stayed flat (~16.8) and it stopped
      there, so the cards showed black (the worker leaves the still out). Matched 2026-10-22 in the page (three.js render
      of ROOM_7_0E2 vs tools/vm/hp/ref320.png, NCC on luminance + gradient, text band masked): grid 38784 poses, best
      0.784 (next 0.692), descent 0.819. ws now in the viewer's gamevm.js (comment there), copied to both dists.
      User: "Nice job. I like it."
- [x] REGRESSION from that fix, found and fixed the same day: the worker sent the cards' state as msg.hp, the same name as
      the player's health (a number, 200 in play), so with ws set hp3dOn() stayed true in play and 7/4 drew ROOM_7_0E2
      from the card camera. Card state renamed hpc (gvmworker.js, gamevm.js hp3dOn, fps.js); checked: cards still 3D
      (hpc.st 6, ROOM_7_0E2), play loads ROOM_7_1A9.
- [x] F10 > Picture: resolution (window, or 16 sizes 1920x1080 .. 7680x4320 incl. 16:10, 21:9, 32:9; the picture
      keeps that shape with black bars and is drawn at exactly that many pixels: viewer.js resize sets the pixel
      ratio; HUD canvases follow the canvas rect) and field of view (game 48 deg vertical, or 55..100; only while the
      player owns the view at H 270, scripted shots keep the game's). Both NOT THE GAME, kept in localStorage.
      Checked in play 7/4: canvas 3840x2160, fov 47.92 -> 90.
- [x] 3D parallax title screen (option titlePar, on; F10 Lighting and effects; NOT THE GAME; user 2026-10-22). Worker
      leaves the title background (CLUT 0x7F54, y 16) and logo (0x7F94) out of the picture and sends their texels
      (tparTex); viewer/titlepar.js draws layers on #titleParCv under the game's picture: floor (holes filled by
      mirrored floor, bullet holes brightness-matched), pistol shadow as a multiply layer (floor / S), pistol (with its
      black contact core), three bullet heaps with SOFT coverage alpha (C unmixed from the floor), logo in two depths.
      Data: re-tyrant/tools/vm/title extract.py -> segment.py -> shadow.py -> pack.py -> viewer/titlepar_data.js
      (8 channels; depth from the Depth Anything V2 HF Space on bg.png). Measured at rest: every layer pixel equals the
      player's texel (max diff 0, 56087 px); extremes checked at 4x (proof_bullets_softmask.png).
      Trap found on the way: extract.py split the background 192 + 128 texels, the game draws 191 + 128, so bg.png had
      every column from x 191 one px right of the texels and the labels missed bullet heap 3 by 1 px (that was the
      "residual edges"). Fixed in extract.py; depth_raw.png shifted the same way (originals kept as *_192split.png).
- [ ] not checked in play: the reader opened on a real document, the ~20 newer STG bins room by room, README E/R keys

## VR mode (personal build only, 2026-10-22)

**Ladder climbing (2026-11-29, vr/web/xrclimb.js, NOT THE GAME):** grip button (or a tracked fist) within pipe radius + 60 mm
of a roomfill "climb" segment grabs; the hand stays put, moving it down lifts the rig (game player stays on its floor, walk
held off above 120 mm); let go of both = fall at 9.81 m/s^2 back to the floor; head capped at ladder top + 300; door/cutscene
camera or room change resets. Hook: xr.js xrPre `R.position.y += xrClimbTick(R, dt)`; apply_vr.py lists xrclimb.js.
Segments come from the ladder tools (re-tyrant/tools/sewer33afill.py ladder3d -> ROOM_3_33A.json "climb", 34 segments).
Verified by simulation in the viewer (mock controller: grab, 50 mm pulls, hand-over-hand 0 -> 492 -> 990, fall to 0, miss);
not yet tried in a headset.

User: "borrow VR mode from the VR branch ... the mechanics and control, not the content ... this version, but with
the VR mode, the extra mode." Source: re-tyrant/viewer_vr_v2_20261014-1757 (the latest working VR folder).

- `vr/web/` holds the overlay: the fork's xr.js (headset loop, rig, controller/hand input, in-headset panel and menus,
  recoil, tracers), xrhands.js, bodycam.js (barrel aiming -> fps.aim), vrbody.js (gun in hand), their small data
  (mods/vrbody: ark_hands.glb, grips, quest_hands, guns/ITEM_00.glb, leon/leon_holds.json) and vrapp.js (app glue).
  Not taken: every shared game file of the fork (fps.js, gamevm.js, ... are older and buggy), the RE2/Leon models,
  leon_poses.json, ark_body.glb.
- `vr/apply_vr.py <web dir>` copies it and makes the three functional hooks (gvmworker f.aim crosshair, gamevm
  vrbFlashBoard, viewer.js xrReadOnly), then adds the scripts after titlepar.js in play.html. Anchored + asserted,
  idempotent. make_dist.py --personal runs it; the shareable build has no VR.
- Edits to the fork's files: XR_DEV = false gates the auto screenshots and the xrcmd.json poll; in GS_APP xrStartGame
  calls appStartGame (app.js go), the floating Enter VR button is replaced by vrAppReady, session end calls vrAppEnd
  (bodycam off, envLight back as it was); bodycam.js's J key only works in a session.
- Entries: "play in VR" under "click to start" on the start screen, F10 > Game > "play in VR (headset)". Without
  a headset it says why ("start Quest Link / Air Link or SteamVR, then reopen the game").
- Not ported: the fork's speed-only gates (fps.js 436/441/1340/2350, gamevm pose gate, gvmmsg 80, dropshadow dshXr).
  Add them only if the headset frame rate needs it.
- Tested in the pane (no headset): all scripts load, no new console errors, entries present, flat game boots to the
  title with bodycam off and aim null. NOT tested in a headset yet.
- 2026-11-25 (user: "take our latest developments for the VR mode ... integrate into the VR mode ... for the latest PC
  build ... the PC build has to be as it is now"): nothing newer than Quest v6 (viewer_vr_quest2-v6_20261026-0251) exists;
  its xr.js differs from vr/web only by the qvMovie hook. Taken: vr/web/xrmovie.js (questvr.js's movie part without the
  Quest skipFmv switch): the game's movie <video>, Capcom still, subtitle canvases z 61/62 and loading lines drawn onto
  the headset HUD panel (page overlays never show in an immersive session: black before), A/B/X/Y skips; called only
  from xrHud, so only in a session. apply_vr.py lists it; the dists got it by deploy_xrmovie.py (xr.js + xrmovie.js +
  play.html tag after vrapp.js), NOT by re-running apply_vr.py: that removes and re-adds the VR tags after titlepar.js,
  which would move them ahead of the OTS tags apply_ots.py put between vrbody.js and bodycam.js.

## Over-the-shoulder mode (personal build only, 2026-10-22/23)

User: "add over the shoulder mod like we tried in Re Survivor project SDK branch ... Ark controlled like Leon Kennedy
model with various weapons" and "like this or like RE4 game". Files: `ots/web/ots.js` + `ots/web/mods/ots/leon_ots.json`,
`ots/apply_ots.py <web dir>` (run after apply_vr; idempotent; patches app.js KeyG, gvmworker wpn, play.html).

- Toggle V, or F10 > "third person (over the shoulder)". First person stays the default. G = gun placement editor.
- Ark = EV_01A at the game's player point and facing. Legs: his own clips, foot-locked to the measured game speed
  (walk 2400/s, back 1800/s, run 4500/s): forward/strafe use the run clip, back the walk clip reversed. Measured cadence:
  walk 1.27 cycles/s, run 2.60, back 1.61. Upper body: Leon's RE2 per-weapon stand/walk/run/aim straight-up-down/fire/
  reload clips (leon_ots.json), retargeted.
- Camera = RE4 qfps numbers (re4/src/game/cam_qfps.cpp g_transOfs[0] / g_readyOfs[0]): move orbit x 500 h 1577 d 1205
  tilt 9.0 yaw 10.6 fov 50; aim x 530 h 1647 d 602 tilt 11.3 yaw 12.7 fov 45. As Ark heights (1736): height 1.02,
  move back 0.69, right 0.29, aim back 0.34. The inward yaw matters: without it the aim view showed only an arm.
- Aim: the view's centre ray hits P; P projected into the game's own eye (mouse pitch) is the crosshair the game uses,
  so the game keeps its own hit. Barrel onto P: aimErr 0.01-0.37 deg (handgun, shotgun, magnum), correction 5-12 deg.
- Recoil trap: the barrel correction was computed on the fire pose and took Leon's kick straight back out. Now it is
  found on the held aim pose and the same turn is applied after the fire clip: handgun barrel off target by
  14/62/36/17/5/1.5 deg on clip frames 1/3/5/7/9/11.
- Gun: the game's pickup model (ITEM_00..08) on hand coordinate 13 with Leon's grip (grip_point = fist centroid);
  Ark's open hand is curled into a fist (fingers y>115 about y0 118 z0 17 by 2.1 rad). Grip to fist 33 (handgun), 37
  (shotgun/magnum). All nine guns load up front (a first switch left the hand empty about 2 s).
- Placement editor (G, or F10 entry): pauses, orbit camera, own move/turn gizmo (TransformControls is not vendored),
  hand-local, poses aim/up/down/fire frame/hold, weapon picker (opens on the equipped gun), Reset/Save/Export.
  Saves to data/saves/ots_gun_place.json (PUT /saves) + localStorage otsGunPlace. Left hand follows an edited gun by
  two-bone IK when Leon has it on the gun (within 320).
- G trap: app.js swallows KeyG in a window capture listener; the bypass tested window.OTS, but OTS is a top-level const
  (not a window property) -> use typeof OTS.
- Editor mouse trap (user in Edge 2026-10-23 "I can't see cursor and can't select moving gizmo"): the editor never
  released the pointer lock, so the cursor was hidden and clientX/Y pinned; the pane refuses pointer lock, so the pane
  test passed. Now: exitPointerLock on open, a guard on the canvas's requestPointerLock while open (fps.js re-locks on
  every canvas mousedown), cursor from an !important body-class rule (fpsHud writes cursor:none inline every frame),
  hover lights the handle yellow + cursor grab. Pane test with real input: G key -> lock false, hover -> handle hot,
  computed cursor grab, elementFromPoint = the canvas; drag 71 px on the arrow moved the gun 56 units along hand y.
- Second report "can't select and move the weapon" (2026-10-23). Found: the Desktop "Gun Survivor.lnk" starts
  scratchpad\lt3\Gun Survivor.exe (an old test copy with no ots.js), and the personal dist has no data\profile, so its exe
  was never started. Added: an event log (data/saves/ots_editor_log.json, PUT each second while there is news: build
  stamp, window/canvas size, every down/up, moves every 100 ms, keys, target + elementFromPoint, pointer lock, handle hit
  and nearest-handle px, gun hit, errors); editing without handles (left-drag anywhere = move in the view plane,
  Shift-drag = turn, right-drag = orbit, wheel on the gun = nearer/farther 5, arrows/PgUp/PgDn = 2 units, Shift 10,
  R or Ctrl + arrows = 1 deg, Shift 5); the offset from Leon's default on the panel. Keys go to ots.js from app.js's
  listener (the page's first keydown): before that fps.js took W/E (walk) and R (quick turn) while the editor was open.
  Pane, real input: empty-space drag 57 px -> 45 units, Right + Shift-Up + PgUp -> 10.39 (= sqrt(2^2+10^2+2^2)),
  Ctrl+Left -> 1.000 deg, R reached the editor with the game's yaw unchanged, wheel on gun -> 5.0, log file written.
- Walls: camera pulled in along its ray (margin 70). Walking back/strafing into walls for 174 frames: max pull 216,
  camera never nearer than 315 to a room surface (26-direction ray probe on the room meshes).
- Open: rocket launcher has no Leon up/down aim or reload, grenade gun no reload; placements are Leon's defaults until
  the user tunes them.
- Shadows (2026-10-25): Ark is not in fps.js's evActors loop, so otsTick does it itself (otsEnvLight/otsShadows):
  enhanced light = Lambert + envShadow lamp shadow + envProbe colour like the actors; the game's drop shadow = a
  dshGeom quad with DSH.mats['491'], size dshSize(0) (shadow.json human 280), on coordinate anchor[0] = 1 projected to
  the floor, hidden only when the spill is on and the lamp shadow is drawn (same rule as the actors). Shots:
  ots/shots/ark_lamp_shadow_enhanced.jpg, ark_drop_shadow_game.jpg.
- Reticle parallax (2026-10-25): the game hits along its own eye ray (Ark's head); the camera sits 600 back / 530
  right. Walls: crosshair vs hit 0.44 px (near 981) and 1.09 px (far 5234) - the integer crosshair rounding. But a
  zombie at 1812 on the eye ray was 55 px left of the screen centre (the centre ray grazed past to the wall at 4946).
  Now the reticle sits on the projection of where the eye ray really stops (bcCast on bcTargets, up to P): shots
  onto the zombie edge with the reticle moved 63.5 / 38.6 px: error 0.71 / 0.64 px; wall behind 1.0 px.
  Trap: the 0x7B58 flash board is NOT a hit point - it sits on the crosshair ray at a fixed ~2050 from the eye,
  through walls.
- Hit/grab reactions (2026-10-25, ots.js + leon_ots.json "react"): OTS stays on while the player is hit/grabbed/eaten.
  RAM: player state 0x800B7F6C (1 free, 2 hit/grab, 3 dying/eaten, 5 flinch), phase 0x800A303C, attacker ptr
  0x800B7F68 (actor +0x198/+0x1A0 x/z, +0x315 record type; < 0x0B = humanoid). Worker exports them as B.ots[0..6].
  Cause of the old drop to first person: gvmworker's gameCam.own goes true when 0x8006357C = 0 or the player state is not 0/1, so
  the page drew gvmGameCam; ots.js now wraps gvmGameCam and keeps its own camera in states 2/3/5.
  RE2 data: all clips are Leon's (PLD) - zombie_grabbed/bitten/pushoff_front|back, knockback_*, flinch, zombie_eaten_
  death/loop_*, death (re-tyrant tools/vr/leon/leon_react.py -> ots/tools/leon_react_export.py, root from the clip).
  Derived: body yaw snaps to the attacker bearing; clip timing mapped to game phases (bitten holds its last frame until
  phase >= 7, then push-off); camera yaw/pitch follow the game's view (gvmCamPose), death freezes yaw and tilts -0.5 and
  pulls back x1.6; the game decides position.
  No back grab exists in the game: zombie rec 0x00 grab (enem00.c FUN_800fbc6c case 2) places the zombie 0x23 in front
  (facing pyaw+0x800) and calls 8007942c(...,1,1) -> 8007914c which turns the PLAYER to it at 0x61/frame (measured
  97/frame, starting ~1.3 s before state 2). So only the *_front clips ever play; *_back stay unused but loaded.
  Note for tests: S is the game's quick turn (also ~97/frame), not a back step.
  Verified: shots/grab_front_bitten.jpg, grab_front_pushoff.jpg, grab_from_behind_game_turns_front.jpg,
  grab_V_off_fps.jpg + grab_V_back_on_pushoff.jpg (V off/on inside the grab: reaction continues), grab_eaten_death.jpg
  (HP poked to 1 at 0x800A8974). Untested: knockback (non-humanoid attacker) and flinch (state 5).

### Editor: hands, arms, elbows (2026-10-23, ots.js?v=1792733208)
- Items: gun, right hand, left hand, right elbow, left elbow. Select them with the panel "edit" list, Tab, or a click on the dot or the gun. The selected dot is yellow. Same drag, keys and wheel as the gun; elbows move only.
- Stored as `arms[wpn][pose].{rh,lh,re,le,lhFree}`. Hands are an offset on the wrist target. rh is relative to Leon's hand on the gun, so moving it leaves the gun in place. lh rides on the gun while it is on it; lhFree drops it to Ark's own hanging arm. Elbows are a pole offset (model frame) for the two-bone IK.
- Load order: saves (data/saves/ots_gun_place.json) over baked defaults (mods/ots/place_defaults.json) over Leon. To bake, run `python ots/bake_place.py <build>` and then apply_ots.py.
- Pane measurements (handgun, aim): rh drag 58 px gave an offset of 55; gun and lh unchanged. lh 3×Shift+Up moved it 30.0. Elbow poles: 60 of pole moved the elbows 10 and 30, wrists fixed. With lh on the gun it follows a gun move; with lhFree it stays. Save + reload restored both gp and ar.
- Trap: srvtest on the dist shares data/saves with the user's running app. A test Save overwrote the user's file. Never press Save in the pane on the shared dist; use a copy of the data dir.
- EV_01A has no clavicle bones, so there are no shoulder items.

### Editor: scale + joints (2026-10-23)
- Gun scale is per weapon (`guns[w].s`). The gun scales about its grip anchor, and the muzzle and barrel scale with it. Keys: `[` / `]` change it by 2%, Shift by 10%; there are also a slider and a 1x button. Keys are matched on `e.key` as well as `e.code`, because the pane's synthetic keys carry no code.
- Part scale is global (`parts[K] = {s, ch}`) and is applied to the corners (`OTS.ark.c0` × factor), not to the pose matrix, because the GTE light reads the matrix (scaling it would brighten the part). "With children" scales the children's positions and meshes about the part. It is applied before the IK and before the gun's hand frame, so a longer arm carries the gun: right shoulder ×1.1 moved the wrist and the gun 52.6 each.
- Joints are per weapon and per pose (`arms[w][pose].jK = {p, q}` in the parent's frame). The subtree turns about the joint. The torso's subtree leaves out the pelvis branch. The wrists (j13, j14) are applied after the IK, so they turn the hand only; the gun does not move (measured 29.9° of wrist turn, gun 0.0). In aim, the joints also run in the aim fix's measuring pass, so the game's aim still holds (aimErr 0.07° with head, torso and shoulder edits).
- EV_01A has 17 coordinates:

  | # | part | parent |
  |---|---|---|
  | 0 | model root | none |
  | 1 | torso | 0 |
  | 2 | head | 1 |
  | 3 | pelvis | 1 |
  | 4 | neck-cap quad | 1 |
  | 5 / 6 | right / left upper arm | 1 |
  | 7 / 8 | right / left thigh | 3 |
  | 9 / 10 | right / left forearm | 5 / 6 |
  | 11 / 12 | right / left shin | 7 / 8 |
  | 13 / 14 | right / left hand | 9 / 10 |
  | 15 / 16 | right / left foot | 11 / 12 |

  There is no neck, clavicle, separate spine segment, forearm-twist bone or wrist bone. All of 1–16 are adjustable. The forearm turn covers the twist; the head pivot covers the neck.
- Gore (2026-10-25, otsgore_w.js worker + otsgore.js page, data in ots/web/mods/ots/gore, research in
  ots/notes/GORE_RESEARCH.md, localStorage `otsGore` = '0' turns it off): head burst, arm off, leg off on the humanoid
  records (behaviour <= 0x0A, OBJ_00's 14 coordinates).
  - Hit source: the record's hit routine 800F92CC (same hook as re2crawl.js), read only. Queue +0x324 last index, part
    ids +0x326.., damage +0x330, ray order +0x33A; part row +0x392 + p*0x5C: state +0x39A, coordinate pointer +0x3BC.
    The coordinate decides the limb: 2 head, arms 3>6>10 / 4>7>11, legs 5>8>12 / 5>9>13.
  - Traps: a head-coordinate box can queue damage 0 and still kill, so the head burst waits for hp <= 0 within 4 game
    frames after a head hit (not the queued damage). Real shots also carry +0x320 bit 0x1000 (the grab release's fake hit
    too), so no flag filter. fps.js fpsMarkers hides every unflagged child of evGroup each game frame: gore objects
    live in one group flagged gvmFxm (ogRoot), or they blink out between steps.
  - RE2 data (measured, GORE_RESEARCH): head = 0x801092C4 shatter (faces along normals x table 0x8009DC28, RotY(yaw+0x800)
    vy -100 speed 400 g 10 decel -50, colour 0x101040) + Esp(8000) spray + Esp(0x21f40) burst + Snd 2; arm = Em10_Damage
    gib (FUN_80028AD8: (10,-200,0), g 50, 3 bounces with splat Esp(2000), blends to lying over 16 frames) + Snd 9;
    leg = 0x80107438 shin shatter (50 % the thigh) + Snd 0xC. Sprites: CORE00.ESP bank 0 over TEX.TIM; position = plain
    world units, RotY(yaw) or the torso frame under slot flag 0x400; texel = 16*(EspId&0xFFFF)/4096*scale/4096 units.
    RE4 (em10LostHead) has the head-off but no limb loss.
  - Derived: arm off after 2 hits on one arm (RE2's gate +0x152 unresolved); RE2 units 1:1; "yaw+0x800" = away from
    the facing; scale-0 sprite ticks not drawn; the gib floor = actor y - 40.
  - Leg off = re2crawl.js (fall/crawl/bite). The shared app forces re2Crawl off (RE2 beta clips stay out of it), so
    otsgore.js sends {type:'re2Crawl', on} to each new worker and apply_ots.py copies re-tyrant/viewer/mods/re2zombie
    into the personal build.
  - Verified in the pane (save slot 2, street corridor): head kill -> headless body + burst
    (shots/gore_headshot_re2_burst.jpg); 2 upper-arm hits -> forearm+hand gone, zombie walks on, piece lies on the
    floor (gore_arm_off_standing.jpg, gore_arm_gib_on_floor_zombie_hidden.jpg); 2 leg hits -> crawler with the thigh +
    shin gone (gore_leg_off_hit.jpg, gore_leg_off_crawler.jpg). Not done (then): splat CLUT row (0 = red used), RE2 effect tick rate not measured.
- Editor undo/redo (2026-10-25): Ctrl+Z, Ctrl+Y / Ctrl+Shift+Z, or U / Shift+U; snapshots of {guns, arms, parts}
  before each change (otsUndoMark in otsPlaceEdit / otsScaleSet / otsItemReset / the lhFree box), one drag or one run
  of edits < 0.6 s apart = one step, 100 deep.
- Rocket launcher / grenade gun (2026-10-25, DERIVED, RE2 has no such clips): up / down aim = the barrel turn on the
  straight pose (otsAimFix, aimErr 0.11 deg at pitch 0.45, turn 19 deg: shots/rocket_aim_up_derived.jpg); reload = the
  raise clip back to lowered and up again, frame |n - t| over 2n, when the ammo count rises
  (shots/rocket_reload_placeholder_lowered.jpg).
- Per-weapon OTS camera (2026-10-25): G editor row "camera, this weapon", moving / aiming, shoulder x, height,
  distance, fov. otsCamGet(wpn, st) = RE4 default (OTS_CAM) <- baked `cams` <- saved `cams` in the placements file;
  "RE4 default" clears the weapon's entry. No weapon has its own values yet (no invented shotgun numbers). Checked on
  the shotgun: d 900 / fov 60 -> camera distance 1028 (= sqrt(900^2 + 500^2)), fov 60; reset -> 1304 / 50
  (shots/editor_camera_per_weapon.png). The editor's own view does not preview it; it applies in play.
- Stump caps (2026-10-25, otsgore.js ogCap): RE2 has one real stump mesh, the arm stump (obj 15: 9 cut quads, flesh
  ring + bone, TIM u 106..125 v 175..250 -> mods/ots/gore/stump_arm.png + stumps.json, tools/re2_stump_export.py,
  GORE_RESEARCH 0.7). RE2's neck (obj 16) is the torso reshaped with shirt texture, not a cap; RE4's lost-head model
  (mot[3]) is not in re4/orig (only .gitkeep). So every cap uses the arm stump: real for the elbow, DERIVED for the
  neck, knee and hip and for size/place everywhere. Placement: at the cut joint (child pivot in the parent frame), axis
  = parent->child, radius = the 0.85 quantile of the removed piece's vertices near the joint, drawn in the parent
  coordinate's frame each render (onBeforeRender sets matrixWorld = a.o.matrixWorld * actorCoordMat(a, parent)), so it
  follows the animation. Shots: shots/stump_neck_cap.jpg (taken in a grab, red damage tint), stump_arm_cap.jpg,
  stump_arm_cap_full.jpg. The hip cap (thigh gone) sits inside the pelvis and cannot be seen: no shot.
- Headless walk (2026-10-25, otsgore_w.js goreHw on the record tick 800FD180): RE4 em10.cpp:1343-1362: in a walk,
  Rnd&0xF == 5 (1/16) -> Die_wait 0x5A (90 frames), hp 1, dies when the timer ends (6560). Ours: a pending hit with a
  head part (state 0) on a walking record (+0x866 < 0 AND moved since the last tick: +0x866 keeps its value while the
  zombie stands), chance 1/16: save +0x320..+0x341, clear hit bit 0x10, hp 1; the page shows the head burst at once.
  Ends at 90 ticks, or when Ark is within hwNear 1050 (DERIVED, re2crawl RC_BITE_R) or the record grabs Ark: the saved
  hit is written back with bit 0x10 so the game's own hit routine kills it (game hp/death stays the authority). RE2's
  version (0x801092C4: 50 %, (rnd&0x3F)+0x1E frames) noted, RE4's numbers used. {type:'otsGore', cfg} sets/reads
  {hwChance, hwFrames, hwNear, hwWalk} (pane tests only).
  - Tests (pane, synthetic head hit poked into the queue: tools/pane_helpers.js + ogH.headHit): timer -> 90 ticks
    (3.0 s) -> hp -1, death clip 9; walking -> 'near' after 32 ticks -> clip 21; during a grab -> grab released
    (0x800B7F68 -> 0), clip 21 (shots/headless_walk_burst.jpg). The dead record after a headless kill vs a normal kill:
    19 bytes differ, all position / clip / anim frame; hp, alive and the other flags equal. Kill-all trigger, tested
    in 9/0 (STG9 800F0540: the battle music stops when the live-actor count 800865D8 = behaviour < 0x32, kill bit clear,
    hp > 0 reaches 0; reached with gvmStart(0, true, [], false, {stage: 9, room: 0, entry: -1, pos: -1, anim: -1},
    <F9 slot buffer from IndexedDB reTyrantSaves>)): 3 zombies killed -> latch 0x80063608 stays 1; the 4th held headless
    (hp 1) keeps it 1 for the 90 ticks; the replayed hit (frame 1155) -> hp -1 and latch 1 -> 0 in the same frame
    (music stop), then death clip 21. With gore off a head kill drops the zombie at once (clip 9, no retail walk in
    these tests).
- Knockback (2026-10-25, otsgore_w.js goreKb + the 800F9474 / rand hooks). THE GAME already has one: a hit that does
  not kill goes through the reaction chooser 800F9474: one roll rand & 0xFF on a walking / standing clip: 225/256 = row 4,
  tilt only (+0x368 = +-0x180, no slide); 1..0x14 = clip 0x15 (no slide); 0x15..0x19 = clip 7 / 0xB, 0x1A..0x1E = clip
  6 / 0xA (table 0x800FD9E0 + bank 0x8000 = 15 15 15 15 | 8 C C 8 | 7 B B 7 | 6 A A 6). Those clips run sub-state 6
  (800FAD74): phase 0 sets the vector +0x378 / +0x380 = the facing, length (1000 / 500 / 200 by distance, x 1/2, 1, 6/5
  by clip) / 100; phase 1 adds vector x S14 (18, 16 .. 2 = 90 x length on a fresh slide) to +0x87C / +0x884, which the
  game's mover applies with its collision; phase 3 = the same slide under fall clip 8, then get-up 0xE / 0xF. The grab
  release uses phase 3 too (measured: length 5 -> 80, 70 .. 10).
  - OURS (NOT THE GAME), only after a player shot (shot counter 0x80063BD8 moved within 8 VBlanks), not on the grab
    attacker, not on crawlers or held headless bodies:
    - handguns: the game's, untouched (RE2: handguns only flinch; RE4: bullets = Dm_Small, no coded push).
    - shotgun, magnum, custom magnum (item ids 4 / 5 / 6): the roll is steered to row 2 (rand -> 0x16 inside 800F9474) so
      the game plays its own slide clip 7 / 0xB; at its first phase 1 tick the vector = away from Ark x kbPush / 90,
      kbPush 1593 = RE2 dm01 front hit 450 + 1143 (0x80105BC0, real RE2 data; the distance is RE2's, the units ~1 mm in
      both games: DERIVED match).
    - shotgun within kbDown 6000 (RE4 em10.cpp:1513 / 1689-1698: shotgun within 6 m = Dm_Blow, always): the game's phase
      3 fall (80080C2C(a, 8, 4), +0x31C = 3), same slide, the game's get-up.
    - cfg {kbOn, kbPush, kbDown} through {type:'otsGore', cfg}; log g.kb = [how, rec, wpn, dist, old vx, vz, new vx, vz].
  - Measured (pane 7/0, synthetic body hits + shot counter): handgun -> 'game' vector (0,-5) kept; shotgun at 1601 / 2445
    with kbDown 0 -> clip 7, vector (0,-10) -> (1,-14), 1232 / 1212 units back in 10 frames; shotgun at 4506 / 1980 ->
    fall clip 8, slid 1008 then get-up 0xE -> 0xF -> walk; magnum on an arm (part 2, the gore arm box) at 2254 -> 1586
    back. Wall: two pushes toward -x both stopped at x 7392 (expected 7383 without the wall).
    Shot: shots/knockback_shotgun_down.jpg. RE2 / RE4 sources: ots/notes/GORE_RESEARCH.md 0.8.
- Blood decals (2026-10-25, otsgore.js ogDecalHit / ogDecal, NOT THE GAME: neither Gun Survivor nor RE2 paints walls).
  Every non-killing hit casts from the struck box's coordinate along camera -> hit point; the first room face within
  reach gets an RE2 splat (CORE00.ESP bank 0 row 0: splat_0_08..11, blood_big_10/11) on the face plane, random spin.
  DERIVED: reach 1500, size 312 x 0.75..1.25 (RE2 40-texel splat), shotgun/magnums x1.4 + a 2nd ray 8 deg off, head
  box x1.5 + a ray 12 deg off, opacity 0.9, cap 32 (oldest fades over 30 game frames), cleared on a new room key AND
  on a new worker (a loaded savestate keeps the room key: before this fix 10 decals survived an F9 load) and when the
  game stops. OT/stencil: reads, never writes; passes where (stencil & 6) != 2 (not on a layer-0 actor). The room
  faces' own test ((s & 2) == 0) was the first try and hid splats on 7/0's plaque / brick walls: those are ot 2
  sections (stencil 6) coplanar with an ot 0 face, and the ray returned the ot 0 twin first.
  - Measured (pane 7/0): real hits mostly paint the FLOOR: the OTS camera is ~1960 high, so the shot line from the
    torso meets the floor within ~1.3-1.6 m unless a wall is closer; a zombie shotgunned down the street onto the
    -z end wall gave 6 wall splats (y 1420-1692) from real hits. Cap held at 32, the load cleared 32 -> 0, no meshes
    left in the scene. Shots: shots/decals_floor_real_hits.jpg (real hits), shots/decals_surfaces_placed.jpg (ogDecal
    placed by screen rays on brick wall, door, white wall, double doors: rendering + the zombie in front not painted).
  - Not tested: a door room change (same ogClear path as before, via OG.rk).
- Blood pool under corpses: THE GAME's own (the drop shadow IS the pool, 8006DF9C, re-survivor-drop-shadow) shows in
  OTS, nothing added (shots/corpse_pool_retail.jpg, 7/0 body-shot kill).
- Pane trap: when the Claude window/pane is hidden the page's rAF stops, so the game freezes AND `camera` stays at the
  last pose (an earlier pane test saw the fixed room camera at z 43512 and every decal ray went the wrong way). For
  tests, a MessageChannel rAF shim (test-only, in the page) keeps it running; reload afterwards (it spins a core).
- Magnum kick: dropped (coordinator 2026-10-25); Leon's 05_magnum clip stays as it is.
- Muzzle flash = THE GAME's own per weapon (2026-10-25; ots.js vrbFlashBoard wrapper, vr/web/vrbody.js vrbFlashBoard).
  The shot effect 80098A28(x, y, hit, k = 0x1E) jumps on weapon - 4 (table 0x8006D108, 11 entries): Shotgun / Magnum /
  Custom Magnum -> 80098AD4(0 / 1 / 2), GL kinds 13 / 14 -> 80098AD4(3), everything else -> 8009A4A4(hit). Both draw
  on the crosshair ray 2000 in front of the EYE (measured 2053), flags 0x1402 set:
    handguns 0-3   8009A4A4 round: CLUT 0x7B58 (31576), 8x8 pictures 24,176 > 32,176 > 40,176, half size 30, fl 0x140E
    Shotgun 4      two nodes, CLUT 0x7998 then 0x78D8: 160,120,48,48 > 0,32,48,40 > 0,80 > 0,120 > 96,0,56,48 > 96,48
                   (half 120 -> 140, fl 0x141E), still (no drift), ~10 game frames
    Magnum 5       0,0,40,32 / 216,0,32,32 / 0,32,48,40 (half 80-120, fl 0x141E + a semi-2 0x161E node)
    Custom 6       0,80 / 0,0 / 0,32 / 0,120 48-wide (half 120), same CLUTs and flags
    Rocket 7, GL 8 none (only 0x41E effect boards: trail / impact, CLUTs 0x7B15 / 0x7AD8 / 0x78D8 at the projectile)
  OTS / VR move a board to the barrel when (fl & 0x1402) == 0x1402 and it is not a 0x7B58 board bigger than 8x8, at the
  game's world size, frames and timing untouched. Stays where the game put it: the actor hit spark 800A05D0 (0x7B58
  24x24 / 16x16, fl 0x140C; drawn at the gun it was a red blob over the flash), blood puff / cleaners' flash (0x41C),
  candles (0x41E). The DERIVED star burst (otsshell.js, OSH_FLASH) is REMOVED: the user, "the game has its own".
  GL 13 / 14 (80098AD4(3)) not seen in play: the cheat-equipped round id 13 fired no shot (ammo unchanged).
  Shots: shots/flash_before_{shotgun,magnum}.jpg (star at the barrel + the game's flash hanging 2 m out),
  shots/flash_after_{handgun,shotgun,magnum,custom}.jpg. VR: same rule in vrbody.js, not run in a headset.
- Shell casings (otsshell.js, 2026-10-24/25): RE4 numbers where it has them (otsshell.js header), DERIVED: lengths /
  radii per case, brass / red 12ga colour, a 0.8 light floor (they were ~3 px black specks at room light). Eject right
  on the shot (Shotgun on the pump, 20 frames later), Magnum dumps 6 on reload, Rocket / GL none; rest 300 game frames,
  cap 24, cleared on a new worker / room. No clink: RE4's SE 2/0xF is not on the disc and Gun Survivor has none.
- Weapon switch in tests: ONLY the game's path (cheat {type:'cheat', gun:id}: cheatHudGun + 8008EAC8). Poking the slot
  id / ammo in RAM skips the HUD picture load and 8008EAC8: the bottom HUD shifted and the bullet row scattered.
- Pane trap: a page-level test helper named ogState replaced otsgore.js's ogState (gore state per actor): every gore hit
  threw 'armOff of undefined' in those tests. Helpers renamed (ogSlotState); keep test globals out of the og*/ots* names.
- Pane trap: a hidden pane throttles setTimeout too (poll in <=30 s calls; MessageChannel waits), and fps.p = NaN
  poisons the OTS camera for good (reload).
- Cutscene / scripted camera return (2026-10-25, ots.js otsTick `OTS.yh`). OTS already yields whenever the game's camera
  is drawn (fps.js: door -> gvmDoorCam, C.own -> gvmGameCam; own = 0x800A8A00 == 0 || 0x8006357C == 0 || script view
  op 0x27 || player state not 0/1 || demo), so OTS.live is false through intro / op 0x46 HMD / door / pickup / FMV.
  The bug was the RETURN: gvmworker.js marks `adopt` on every such frame, bumps `sync` on the first player-owned one and
  keeps the game's facing 0x800A89F6 until the page's input carries that number, but the page's fps.g is the old mouse
  yaw until fpsAdopt sees the new sync. OTS framed with fps.g in between: measured 6/0 arrival (HMD camera, sets facing
  2125) -> the shoulder camera came back at g 1024 facing the cave wall and swung round ~0.5 s later
  (shots/cam_before_6-0_return.jpg). Fix: after a game-camera stretch (OTS.gc), yaw = B.pyaw and pitch = -FPS_T0
  (fpsAdopt's rest pitch) from the first live frame until B.sync moves (1.5 s cap); camera position identical across
  the hand-over (measured). Checked: 6/0 arrival (shots/cam_after_6-0_return.jpg), 7/0 intro, 7/4 -> 7/0 door
  (cam_after_door_7-4_to_7-0.jpg, g 2048 first frame), zombie grab in 7/0 (game turned him to 564, cam_after_grab_return).
  Not run: talk zone, 9/3 script view, FMV, item pickup - all leave through the same adopt path.
- Pane tests: set `window.OTS_NOSAVE = true` after every page load. It turns off Save, the auto-save on close and the editor log, because the dist's data/saves is the user's.

### OTS locomotion from CMU mocap + RE4-style aim (2026-10-25, worker fork)
User 2026-10-24: "I still don't like walking and strafing animation speed ... we need proper RE4 style animations".
- Clips: CMU mocap (mods/ots/cmu_loco.json via otsloco.js; worker side otsloco_w.js). walk 69_01, jog, run143, back
  143_39, right 143_40 / 69_48, left 69_42. Leon's upper body kept. Credit (required, full build README + licenses/
  CMU-mocap-NOTICE.txt via make_dist --full): "The data used in this project was obtained from mocap.cs.cmu.edu. The
  database was created with funding from NSF EIA-0196217."
- Speed: RE4 has no speed table (root motion; nothing in re4/src). OTS sets the game's own speed: hook 0x80078CD4
  rewrites 0x800B4058 (-0x50 = idle and walk), the step 8006FE90 (ra 0x80078E88) takes len = it. Trace (hex strings!):
  -35 / 30 hooked, -80 / 60 not. Chosen (DERIVED, from the clips' strides): walk 35/frame, strafe 27 (navSlide
  OTS_MV[1]), back 30; run = game. Measured 1050-1080 / 810 / 871-900 u/s. localStorage otsSpeed='0' reverts live.
  Trade-off: slower player, footstep cadence stays the game's. Wall-blocked spots fake a slow walk: test in the open.
- Slide (planted sole point while stance > 0.5 / body travel): offline no lock walk 7.3%, jog 5.1, run 3.7, back 6.9,
  right 12.0 / 16.1, left 13.2; runtime with foot lock walk 0.6, back 0.3, strafe 0.4-0.6, diagonals 0.6-8, run 2.7,
  start/stop 1-6 (old system 55.8 / 62.0). Start/stop fix: stance only from moving clips (the idle's stance pinned
  feet), F.rel release instead of a re-lock pop, standing re-plant = lifted step LOCO_STEP 0.3 s / LOCO_LIFT 70 (DERIVED).
- Shotgun (4) shouldered, rocket (7) on the shoulder: OTS_SHOULDER in ots.js (DERIVED). Shotgun butt -> pocket 1/3 to
  the neck, 40 down, 40 forward. Rocket: `rest` [0,-37,-111] (tube underside, 40% from the rear) to 60 above the right
  shoulder joint, 1/4 shoulder width out (on the joint the tube went through the head); `lean: 0` keeps only the yaw
  of the upper-body aim turn (else Ark hunched 22 deg over it). shots/rocket_side_shouldered.jpg.
- Barrel aim, exact (otsAimFix + the shoulder pass): the line through Tm = turn X -> Tm with X where the barrel line
  meets the sphere |X - pivot| = |Tm - pivot|. The old "turn barrel dir onto muzzle->Tm" iteration diverged when the
  muzzle was further from the pivot than Tm from the muzzle: rocket 22.8 deg standing, 86-151 deg at a wall. Plus the
  aim point OTS.Pa = P but at least OTS_AIM_PAST 1500 (DERIVED) past the muzzle along the view ray (a wall nearer than
  the rocket's muzzle put P behind it). The weapons_v2 "0.00 deg" was the solver's own metric (self-referential).
  Independent check (ots/tools/pane_ots_measure.js, 2026-10-25, 7/4 slot 1, fully aimed frames only, no raise/reload):
  the gun's matrixWorld right after renderer.render, muzzle + a point 600 back along local -z, against (a) OTS.P and
  (b) the DRAWN camera's centre ray with no OTS state (closest distance = skew). Standing + strafe L/R + walk + back,
  floor P at 5248: handgun/shotgun/magnum/rocket/grenade skew 0.000-0.03 units (one rocket frame 7.6), angle to P
  0.000-0.002 deg, 0.00-0.02 px. When something nearer than muzzle+1500 crosses the view the barrel aims at Pa (by
  design): vs P up to 0.86 deg rocket / 2.8 deg grenade / 1.8 deg magnum (7-25 px at P's depth), still skew 0 (the
  barrel line crosses the centre ray, beyond P). The wall-approach run was not finished (pane hidden, rAF stopped).
  The game's own shot (independent of our barrel): the shot flash's GAME position (80098A28 puts it on the game's
  crosshair ray 2000 from the eye; read before the barrel move) is 0.12-0.18 deg (shotgun) / 0.32 deg (magnum) off
  eye->Hg; the handgun's actor hit spark (800A05D0, 0x7B58 24x24 / 16x16, fl 0x140E) 0.06-0.56 deg off eye->Hg (2-22
  units at ~2140). The handgun draws no round flash board in 7/0 and nothing at wall hits. Rocket: the game's own
  rocket flies ~3 deg off its crosshair ray even in plain FPS mode (control: trail 3.1 deg, explosion 731 units off at
  11.2 m, centred crosshair) -> game behaviour. OTS looked ~0.5-1 deg worse (explosion 4.0-4.6 deg, ~400-420 units
  at 5.2-5.8 m), but that is geometry, not the aim: offset from the crosshair ray vs distance from the eye, launch ->
  trail, is 0.0525 units/unit in OTS (63 @ 1242 -> 138 @ 2670) and 0.0535 in FPS (64 @ 1172 -> 136 @ 2518), the same
  ~3.0 deg flight line; the explosion board sits ~130 units off that line's extension in BOTH modes (OTS 400 vs 270
  predicted, FPS 731 vs 602). A fixed 64-unit launch offset + 130-unit explosion offset subtend more at 5 m than at
  11 m. Only magnitudes were compared (not the offset's direction); FPS reference = the camera's forward, OTS = eye->Hg.
  Grenade explosion 0.2-2.2 deg. Blood puffs (31003) spread 7-27 deg: not a hit-point measure. Before (v1): handgun 0.21 / walk max 1.5, shotgun 0.31 / 2.6,
  magnum 0.59 / 7.8, grenade 0.37 / 4.4, rocket 22.8 / 108.
- Open: the rocket tube fills the left of the OTS view (bigger at a wall); x 760 / d 760 aiming camera looked clearer
  (shots/rocket_ots_shouldered_cam_x760_d760_test.jpg) but camera values are the user's call (G editor, per weapon).
- Videos: shots/loco/ots_loco_v1_numbered.mp4 (+ seg per movement), shots/weapons_v2/ots_weapons_v2_numbered.mp4
  (+ seg per weapon x action). v1 weapons = before the aim fixes. weapons_v2 is NOT usable as a frame record
  (MediaRecorder kept 909 of 4851 page frames). v3 is parked until the pane is visible: record it with
  ~/.claude/skills/stray-frame-video/wcrec.js (WebCodecs, one encoded frame per page frame, w 960; copied into the
  dist web; untested), and finish the walk-to-a-wall bore run (pane_ots_measure.js ogBore while walking at a wall
  with the view level, fps.p 0.02; 7/4 slot 1 heading fps.g 4007 hits a wall at ~3125).
- Measuring tools: ots/tools/pane_ots_measure.js (ogCW, ogBore, ogBoards; copy to the served web dir, load by script
  tag after a game load, needs pane_helpers.js). A hidden Browser pane stops requestAnimationFrame entirely (0 calls
  in 4 s, visibilityState still "visible"): every render-hook measure and any recording needs the pane on screen.
  Boot: title -> F9 -> Return = slot 1 (7/4, 5800,1000) live in ~10 s; slot 2 = 7/0 zombie (walking forward there
  picks up the Rusted Key and pauses the game on its message).
- Pane traps: slot-1 boot into 7/4 plays ~20-30 s of intro text before OTS.live; srvtest exits after its 7200 s
  timeout (restart, same port); srvtest PUT is /saves/<name> only, 64 MB cap (upload a long webm in halves, cat, move
  out of data\saves); fps.aim is dropped by some key paths, set it inside the wait loop when measuring.

## Title: fast start, idle demo, mouse menu (2026-10-22; re-tyrant/viewer/gvmworker.js + titlemouse.js, copied in)
Details of TITLE.BIN's input: re-tyrant/notes/TITLE_MENU_INPUT.md.
- Start used to wait ~19 s (measured ~2100 passes): the boot ran the attract demo unseen first. titleBootHook now sets the
  program request 0x8006358C = 5 (TITLE) and clears the stale demo message 0x800B7B84: the Capcom logo appears ~2 s after
  the click. The attract demo now runs only from the title's own idle counter (0x80080410 >= 0x709, demo byte
  0x80063584 = 3), is drawn as the game's picture, and returns to the title (it is never taken over as play).
- Mouse on the title (states 0xA PRESS START/main menu, 0xC NEW GAME submenu): a cursor drawn over the picture
  (titlemouse.js), its game-pixel place sent as fps.cur. Click = START (held 4 passes, circle cleared: START with circle
  held is ignored), click on a green arrow zone (x 88..117 / 208..237, y 131..156) = LEFT/RIGHT, right click = X (back).
  "Menu up" = 0x800803F4 & 4 (START accepted; & 8 = labels faded in). Trap hit: testing & 0x100 there made arrow
  clicks confirm NEW GAME. LOAD (state 0xF) and OPTION (0x10) screens have no mouse yet (keyboard works).
- Start screen: an explicit "play" button; "play in VR" moved below the help text (it used to swallow the click).
- The shareable dist does NOT have these worker changes yet (personal 20261022-0756 only).
- OPTION and LOAD GAME by mouse (same day, user: "I cannot select anything in the options menu"): gvmworker.js
  titleOptLoad / tZone turn a click into a short script of pad presses (+ a direct cursor write where the game redraws
  from it) that waits for the page to take input. Carousel: side panels / arrows turn it, the front panel opens;
  SOUND / VIBRATION / ADJUST SCREEN / KEY CONFIG rows and their value boxes and arrows (held mouse = held button);
  LOAD's messages, the yes/no dialog, card slots and file list (last two not testable without a card); wheel =
  Up/Down; right click = cancel. Confirm/cancel raw buttons follow the key config 0x80063564. No green frames drawn
  (user: "I just want to be able to click on them").
- Title logo stationary (user: "keep the words biohazard, gun survivor stationary"): titlepar.js gives the logo no
  parallax shift; only the background moves.
- English texts (user: "use English texts for English options"): gvmtitleen.js (new) makes the game draw the EU wording
  for warnings, LOAD/SAVE messages, GunCon help, KEY CONFIG / MONITOR TUNING pictures, and drops the prologue's JP strip;
  Japanese restores the originals. Details: re-tyrant/notes/TITLE_TEXT_EN.md. Still JP: item names with the HD item menu
  off; results/ranking/staff screens unchecked. LOAD yes/no click rects follow msgEn (EN: yes x 120..150, no 160..186).
- Fixed: KEY CONFIG showed the canal-walk 3D room instead of the pad picture. hp3d's still filter (CLUT 0x7ED4, tall
  quad, TITLE mode 0) also matched the pad picture on OPTION; now limited to the card states 0x7FAF4 <= 6.
- Pause (user: "pause button to pause the game and all the sounds"): P or Pause/Break in game mode (gamevm.js gvmPause):
  worker userPause (separate from menuPause, so closing F10 does not resume), GVM.au.ctx + events.js XA_CTX suspended,
  playing video/audio elements paused, pointer lock released, PAUSED overlay (click resumes). Measured: VBlanks held at
  2679 for 2 s, audio clock frozen at 58.48 s, both running again after resume. README controls updated.
- Pane note: the pane is narrower than 4:3, so the picture is cropped at both sides there ("clipped" prologue text);
  a wide window shows it whole.
- Lamp post shadow cut flat (user: "did you see that lamp post shadow being incomplete"; then "don't remove shadows, I
  want realistic shadows from props"): the prop-shadow pass (fps.js PSH_FRAG) let a lamp light/shadow only points 300+
  below it. 7/0E2's street lamp is fitted at (-1399, -1180, 5741), beside its post and below its head, so the post's
  shadow on the wall stopped at 880 up (light map: 56-57 at 300/600 up, none from 900). Now a lamp over a floor of the
  room (envLampOverFloor) lights every face turned to it; shadow runs 900-2700 (shaft) and 3000-3300 (head). Lamps with
  no floor under them keep the old rule. 45 of 61 rooms gain shadow (up walls past lamp height); 7/000's door hood now
  shadows the facade above its two wall lamps. Source re-tyrant/viewer/fps.js, copied into the personal dist.
- Attract demo drawn as play (2026-10-22, user: "a track demo plays in the PlayStation quality, in software mode"):
  gvmworker.js demoView = title 2 + demo byte 0x80063584 == 3 + play loop running. title stays 2 in the worker (never
  adopted); the frame msg says title 0 + demo 1 + xh (game crosshair), cam.own true, so the page loads the room
  (roomHold/roomAck), draws actors/effects/HUD at the game's camera, no mouse view. Pad = START only (click/Tab/Enter,
  4 passes): 80071C6C quits the demo on START (program change 1 -> title, no Capcom still); the record end is change 5.
  F6/page doors/PgUp-PgDn refused in the demo. Also fixed: adopt needed byte == 0, but LOAD GAME leaves 2 (now != 3);
  gamevm.js gvmRoom no longer takes slot 2's room as shown after a title start (20 s hold when play/demo used that room).
  VM (re-tyrant/tools/vm/demoview.js end|quit|full, mcard.js harness): demo view at pass 2429 (8/1, incl. a door to 8/0), fx.full false,
  pad ffff with W/D/Shift/fire/mouse held, facing from the record; record end pass 4326 -> title 0xA, START quit pass
  2580 -> 0xA in 72 passes; NEW GAME afterwards -> title 0 at 7/4 both ways. Not in the shareable dist yet.

- Vincent's hand holds the dog-tag chain again (2026-10-22): the under-floor pass for ITEM_5D faces 459-464 (events.js ACTOR_ON_TOP) ran after the hand once otlActors drew actor meshes first (renderOrder -1), painting the chain over the knuckles. otlActors now hides that pass while the actor is in the actor OT (layer 0), where the stencil already shows the chain over the floor; the fingers cover the chain by depth. Checked in the cutscene editor, 7/0 entry 3, frame 453.

## Test archive (2026-10-22)
dist/GunSurvivor-20261022-personal-no-data.zip (104 MB, 267 MB unpacked): the personal 0756 build without data(ISO copy + imports, 4.7 GB). First start on the other machine imports from the user's own disc image (~1 hour).
Personal build: not for sharing. Contains English text, title/OPTION/LOAD mouse, pause (P), demo re-render, lamp shadow fix.
- Capcom still on wide screens (2026-10-23): the sides are the still's own white (248) instead of black pillars, and the two black right columns the game leaves are painted white (gamevm.js gvmCapStill draws the PNG into a canvas). User: "make white extensions at the sides of it to accommodate for 16:9".
- Browser shortcuts off in the game window (2026-10-23, web/app.js): F1/F3/F5/F7/F12, Ctrl+R/F/G/P/S/O/U/H/J/D/... , Ctrl+zoom keys and Ctrl+wheel, Alt+Left/Right do nothing (preventDefault only; game handlers still get the key; text fields keep Ctrl+A/C/V/X/Z/Y; F11 kept). Checked in the pane: F5 and Ctrl+R left the page running. User: "F5 refreshes the browser, man. Make sure the keys don't use the browser shortcuts." To pick up new files the user restarts Gun Survivor (save with F6 first), never F5.

## Full build (2026-10-25: make_dist.py --full)
Every personal + shareable feature (VR, OTS with gore/knockback/decals/grab, Leon RE2 clips, re2zombie crawl clips,
title parallax / fast start / mouse, fonts, roomopt, all F10 options) on the JP disc ALONE. User accepted shipping the
RE2-derived mod files and the EU bitmap fonts (BioRand style); nothing from Gun Survivor ships.
- One command (also after the OTS HUD fix lands): `python -I build\make_dist.py --full --python dist\GunSurvivor-20261022-0811\python`
  -> dist\GunSurvivor-<stamp>-full. Runs apply_vr.py then apply_ots.py (removes the data\saves apply_ots makes).
- Made at import from the JP disc (new steps, pipeline/gs_*.py, appended to steps.txt by make_dist):
  - Capcom still: gs_capstill.py, TITTIM.BIN 0x43000 16bpp TIM 320x240 (VRAM 704,256), drawn as two sprites (screen x
    1..255 <- texels 0..254, 255.. <- 256..), one row down, row 0/col 0 white 248, cols 318-319 black. 0/76800 px differ.
  - English reader pages: gs_docs_en.py runs tools/docs_en/build.py with its EU sources swapped for the JP CONFFILE +
    JP record starts (pause module STAGPROG rec 20 @0x800C0AB8, 40 u32 at 0x800CBA98). JP and EU pictures/page TIMs are
    identical for all 39 records. With default glyphs all 5 outputs byte-identical to the viewer's; the step uses
    DOCGLYPHS=eu (canon.pkl, cut from EU pages) because canon_font.pkl is a SimSun raster.
  - Ark VR body texture: gs_vrtex.py; ark_hands.glb ships as a template with the Ark_Body image replaced by a 1x1 PNG,
    the import writes EV_01A atlas columns 0..127 back (other 19 bufferViews byte-identical).
- Left out (personal only): msg_eu, conffile_eu, the [EU] steps (item descriptions EU, reader closing line), MS Mincho,
  win12/stream_areas/thumbs/menu_thumbs, vrbody/guns/ITEM_00.glb (user's split handgun = game geometry: the game's
  pickup model is used, so no slide/barrel animation in VR).
- Fonts: MS Mincho not shipped; app.js loads Bitter (SIL OFL, re-tyrant/fonts_test/dl) under the name "MS Mincho"
  only when Windows has no MS Mincho (canvas width test).
- Launcher: wrong discs rejected by boot serial (SLES_027 = EU, SLUS_010 = US) with a clear message, size or SHA
  mismatch; right serial + bad SHA = "bad dump". The EU-disc offer only appears when steps.txt has an "[EU] " step
  (the full steps have none). Checked: /import-test with the EU .bin -> exit 1 + the SLES_027.32 message.
- OTS gun editor: no dev flag exists (G + F10 entry in ots.js); left as is, README calls it unfinished. The user's
  data\saves\ots_gun_place.json (handgun only, pre scale/joints) NOT baked.
- Manifest: SHIPPED_CAPCOM_ASSETS.md (80 files, 2.3 MB: 68 RE2 gore files, leon_ots.json, re2zombie clips.bin/json,
  leon_holds.json, EU fonts font_eu/font png+json, 3 GS*.ttf, 2 docs glyph pkls) + notes on non-Capcom files.
- Trap found by the full build's import test (affects every build, fixed in make_dist for all modes): psxrecomp's
  config_loader find_project_root walks up to 8 folders from game.toml for .gitignore/.git/CMakeLists.txt and resolves
  memcard_dir = "saves" there. The workspace root has a .gitignore, so the boot state went to CLAUDE CODE\saves and
  "boot state copy" (step 2) failed. NOTES line 38 ("next to its exe") holds only when no marker is above the app.
  make_dist now writes runtime\recomp\.gitignore (the marker pins the root there). The 0811 shareable lacks it.
- Verified 2026-10-25 (dist\GunSurvivor-20261025-1200-full): /import-test from the JP .bin into an empty data\ = 42/42
  steps ok (12:26-13:54 under 100% load from other jobs); data\ 4.7 GB. Capcom still 0 px off the viewer's;
  conffile_hd.json / _hd_text.json identical, conffile_en/hd .bin differ (EU letter cells, DOCGLYPHS=eu, as intended).
  Hash scan of 2509 shipped files vs 3810 files (JP + EU extracted, both raw images, personal data\): 3 matches, all
  manifest rows (font.png/json, font_eu.png = personal data\ copies). Pane (one tab, OTS_NOSAVE): start screen with
  "play in VR", F10 Game group restart / VR / OTS (V) / gun editor (G) / quit, OTS + gore + XR objects loaded, game ran;
  the shared tab was then taken back to 47615 by another session, so the title was not seen on screen.
  Zip: dist\GunSurvivor-20261025-1200-full-no-data.zip, 85456118 bytes, 2558 files (236.6 MB), without data\,
  pipeline\re-recomp\jp, the viewer junction, runtime\recomp\saves + mods, __pycache__ (all import-made).
- Provenance audit 2026-10-25 (coordinator: the hash scan misses converted files). Every shipped file > 50 KB listed
  with its maker and input, plus a grep for base64 runs (400+ chars), data: URIs and inline pixel grids. Moved/dropped:
  - web/titlepar_data.js (2.3 MB base64): labels + Depth Anything depth of the game's title picture = converted game
    art; not reproducible at import without the depth model (a download). Dropped; web/app.js (all builds) turns
    titlePar off and hides its F10 row when TITLEPAR_DATA is undefined (else fx.tpBack would black out the title).
    The title bg itself is exact from TITTIM.BIN lzss @0x23810 (8bpp, CLUT 320,509), if an import-time remake is wanted.
    The 0811 shareable still ships titlepar_data.js.
  - ark_hands.glb Ark_Body primitive (618 verts, game atlas): a rip of the game's Ark. gs_vrtex.py hands = drop the
    primitive + every accessor/view/material/texture/image only it used (reindexed); 418 KB -> 327 KB, 69 nodes kept.
    VR shows hands only (vrbody.js bodyMesh optional). "VR body texture" import step and gs_templates\ gone.
  - GSCaps-Sharp.ttf / GSCapsSmall-Sharp.ttf: traced from the JP menu capitals (build_ttf.py CAPS6/CAPS4), not the EU
    font. Dropped; gvmmenu.js draws the same capitals from its own sprite rows. GSText-Sharp.ttf (EU font) stays.
  - Checked, kept: font.png/json (EU OPTTIM @0xD30F0; not on the JP disc even as raw pixel rows, so no import step
    possible: EU exception), cutscenes/remake (keys = frame/pos/yaw/clip ids, no geometry), sfx_gain / enemy_sounds /
    scenario (numbers), quest_hands (MIT hands + rig hand texture), engine.js etc. (code). Residual in code I may not
    edit (re-tyrant/viewer): gvmmenu.js inline caps rows (~300 B), events.js 128-entry atan table.
  Rebuilt: dist\GunSurvivor-20261025-1645-full (2542 files, 236 MB before import).
  Verified 1645: /import-test JP .bin into empty data\ = 41/41 ok (16:47-~17:45, BelowNormal; the VR body step is gone).
  Hash scan 2668 files (taken mid-import): font.png/json + font_eu.png (listed) + records/ROOMENV.DAT (import output;
  records\ is empty in the built tree). Pane (shared tab idle since 17:04; URL 47615/play.html restored after): srvtest
  on 47616 (srvtest args: web data <disc .bin> secs; the 3rd is the DISC .bin, not the dist root, else "disc sector
  not served"), OTS_NOSAVE: TITLEPAR_DATA undefined -> titlePar '0', control removed, F10 has no parallax row
  (settings.js drops rows without a control); Capcom still (import-made) -> power-on cards -> title drawn flat with
  its full background (not black). Zip: dist\GunSurvivor-20261025-1645-full-no-data.zip 85284949 bytes, 2542 files =
  the built tree exactly. Manifest: 78 files, 2.3 MB, sections Converted at import / Audited and dropped.
- VR from the VR branch, 2026-10-25 (user: "take VR from VR branch, it worked well"). Compared vr/web against
  re-tyrant/viewer_vr_v2_20261014-1757 and viewer_vr_quest2-v4_20261015-0527 (+ v5): xrhands.js identical in all;
  bodycam.js / vrbody.js v4 = v2 (ours add the GS_APP guard and the 8x8 hit-spark rule); our xr.js is the later v5 line
  (xrReadOnly) + XR_DEV gates, newer than v4's; every mods/vrbody data file = v4 byte for byte. Not taken from v4 on
  purpose: ark_body.glb, Leon/Claire weapon glbs, leon_poses.json (content, not mechanics). The v4 hooks in SHARED files
  that we lacked: (1) gvmworker readHide = the reader's 128x70 document-model sprite (tpage 0x89 -> (tp&0x1F)==9) cut
  from the text pages -> ported into apply_vr.py (3 anchored hooks, default OFF), vrapp.js sends {type:'readHide',
  on: XR.on} to each new GVM.worker every 500 ms on change; (2) fps.js ENVL flash at the barrel (envLight is off in VR:
  skipped); (3) skipFmv (Quest only: skipped); (4) Quest speed gates xrPoseGate / dshXr / catalog speed items: skipped
  for PC VR, untested whether a PC headset needs them. apply_vr.py now also restamps gamevm.js's gvmworker.js?v=.
  Body from the disc: the rig's Ark_Body is a rip of EV_01A (vr/body_fit.py: per-part similarity ICP, medians Head 1.4
  / Torso 2.0 / Foot 0.1-2.1 mm; arms 5-14, pelvis 13, lower legs 21.5 = reshaped), so the full build ships only the
  hands-only rig (pipeline/re-tyrant/gs_templates/ark_hands.glb) + vr/ark_body_fit.json (numbers) and the new import
  step "VR body" (gs_vrtex.py body) writes data/mods/vrbody/ark_hands.glb from the player's EV_01A: 702 tris (game
  hands 13/14 and the 2-tri part 4 left out), 1 rewound by corner normals, bbox -0.338..0.337 x 0..1.736 x
  -0.193..0.192 m vs the rip's -0.345..0.345 x 0..1.736 x -0.192..0.192. No web copy (it would shadow data). Guns in
  the full build: the split ITEM_00.glb (game geometry) is not shipped; vrbody.js's fallback builds ITEM_xx from
  data/models at run time (no slide animation).
  Personal dist 0756: apply_vr.py + apply_ots.py re-run (stamps 1792946020/21). Pane (OTS agent's srvtest 47615 on the
  personal dist, OTS_NOSAVE): VR/OTS scripts load, vrbLoad body 618 v + hands 3444 v, 66 bones, ITEM_00.glb with Fire
  clip + grip; "play in VR" says no headset (no WebXR emulator installed: no downloads); flat game starts; readHide
  posts false at start, true/false following XR.on.
  Full build dist\GunSurvivor-20261025-1833-full: /import-test JP .bin into empty data\ = 42/42 ok (18:36-19:11,
  BelowNormal), step 42 "VR body" wrote data\mods\vrbody\ark_hands.glb 478,720 B; web\mods\vrbody has no ark_hands.glb
  / guns. Pane (srvtest 47616, OTS_NOSAVE): vrbLoad = Ark_body 2106 v with the 512x256 EV_01A atlas, bbox
  -0.333..0.332 x 0..1.736 x -0.193..0.192 m + hands 3444 v, 66 bones, arm lengths 261/262; front/back render of the
  rebuilt body looks right (textured, rig hands at the cuffs); guns 00-08 all built by the data fallback (sizes e.g.
  ITEM_00 38x192x304, muzzle z -252 = the split GLB's); worker has the readHide hook; OTS object loaded. Tab back on
  47615/play.html. Zip dist\GunSurvivor-20261025-1833-full-no-data.zip 87,886,260 B (python zipfile), 2543 files =
  the built tree (records\ and jp_doc6_stamp.tim = import outputs, left out). Hash scan: font.png/json + font_eu.png
  (listed) + records/ROOMENV.DAT (import output, not in the zip).

## Fix round 2026-11-01 (items 1-7; re-tyrant/viewer sources, copied into both dists' web\)
Dists updated: dist\GunSurvivor-20261022-0756-personal\web and dist\GunSurvivor-20261025-1833-full\web. Stamps:
gamevm.js?v=1793500007 (gvmworker.js?v=1793500007 inside it), fps.js?v=1793500003. Pane tests: OTS_NOSAVE, no dist saves.
- Item 1, first person at start: OTS.on false at start (apply_ots source; reaches the dists through apply_ots.py).
- Item 2: F10 suspends the sound (GVM.au.ctx) and resumes it on close; P opens the game's own pause (userPause kept
  apart from menuPause so closing F10 does not resume a P pause).
- Item 3, 0/000 blood pool see-through under the window light: the additive light overlay was drawn over the decal;
  the drop-shadow / pool draw order fixed (dropshadow.js DSH_RO 3.5).
- Item 4: zombie gore behind an F10 row (otsgore.js / otsgore_w.js), off by default; pools and splats stay.
- Item 6: enhanced mix (gvmMix) and Steam Audio (gvmSa) off by default, level loudness (sndLevel) on (app.js, once per
  profile).
- Item 7: animated herbs/pickups cast dynamic prop shadows (fps.js PSH_DYN). Shots: shots61101\item7_*.
- Item 5, C/0AD CT scanner (approved by the user 2026-11-01 "looks good", locked in):
  - The bed (room objects 2/3) slides by the game's own script 800F16DC (gvmworker ROBJ '12/2'; viewer mode
    controls.js navBed12 + events.js sets flag 150). Flag 150 = word 0x80063760 bit 0x200; key taken = G81 = word
    0x80063738 bit 0x4000. Reset for a re-run: clear both, goDoor('12/1') then goDoor('12/2') (a stage-select start
    skips the load's item lookup: [0x800F25CC] stays 0 and the key does not ride).
  - No black frames: the game fades a letterbox (two subtractive bands), not to black. An earlier "black" run was a
    test teleport while the game owned the camera.
  - Zombies stay to the cut (gamevm.js gvmPreCutHold): the game hides them in the frame it moves the eye, but
    GsWSMATRIX changes one game frame later, so one old-view frame showed the room without them. Recording
    captures\item5_bed_v4: zombies visible through frame 194, cut on 195.
  - Bed shadow = a projected plane (fps.js envMovPlane, PSH_MOVPLANE): jitter under the bed mean 0.192 -> 0.061, p95
    0.552 -> 0.162, max step 1.620 -> 0.424 (v3 vs v4).
  - The key rides with the bed (gamevm.js gvmRideHold GVM_RIDE {'12/2': [0x51]}: drawn from the newest frame like
    the room objects). Pane 2026-11-01: key minus bed offset constant over 221 sliding page frames.
  - Key placement (NOT THE GAME, user override "floats just above the bed and more to the left of it, not over the
    edge"): gvmworker.js KEYBED / keyOnBed(). The game: key 2600,-900 (bed's +x edge, bottom 102 under the top),
    pickup box row 6 of [0x800AB83C] at 2600,-700, radius 600. Ours: key 2250,-1042 (spin x 1964..2536 inside bed
    1393..2606, bottom 40 above the top -830), box 2250,-842, radius 950 so it fires at x 3200 from the +x side as
    the game's does (measured 3180 at 2-frame sampling); the -x side (player stops at 1120) and the end stay out of
    reach as in the game. Pickup verified: "You've obtained Medicine Room Key", G81 set, key gone. Also correct
    when the room loads with the bed already out. msg {type:'keyBed', on:false} = the game's place.
    Shots: shots61101\item5_key_after_side.jpg, item5_key_after_end.jpg.
  - Not fixed / open: models
oommap.json still lists the key's approach point at the game's 2600 (tool data only).


## Animated faces (2026-11-01; full log research/FACES_LIPSYNC.md section 6)
- Master re-tyrant/viewer: faces.js + faces/rigs.json + faces/lines.json, hooks in events.js (actorPose jaw, evCutscene),
  cutedit.js (cePuppet + the Face track), cutdoc.js (bake faceTrack), gamevm.js (gvmFrame voice clock, actor draw),
  settings.js F10 Picture row 'gvmFaces' "animated faces" (default on), index.html checkbox. Master stamps 1793600001
  (faces.js / cutedit.js 1793600002).
- Dists (personal 20261022-0756, full 20261025-1833), web\: faces.js, faces/*.json, cutedit.js, cutdoc.js, settings.js,
  cutrender.js copied; events.js / gamevm.js got the face hunks patched in (the dists' gamevm.js carries the VR/OTS
  overlay lines: never copy it whole). play.html: gvmFaces checkbox, faces.js after cutedit.js, stamps 1793600003 on
  events / gamevm / cutdoc / cutedit / settings / faces. licenses\: DinoCrisisME-faces-MIT.txt, Rhubarb-Lip-Sync-LICENSE.txt.
  Pipeline: xa_rip.py (GS_DISC_BIN), tools\faces_lipsync.py, tools\faces_rhubarb.py. Personal: tools\rhubarb (exe + res + LICENSE.md).
- Build: stage_web.py ships viewer/faces/*.json; make_dist.py --personal ships tools\rhubarb; import\steps.txt (app +
  both dists) after "sound effects": "voice lines (for the animated faces)" (xa_rip.py, GS_DISC_BIN=%DISC%),
  "lip sync shapes (Rhubarb, optional: tools\rhubarb\rhubarb.exe)" (faces_rhubarb.py, always exit 0, skips without the
  exe), "lip sync" (faces_lipsync.py, a failing line is skipped). Public build: drop Rhubarb into tools\rhubarb to use it.
- An installed copy only runs steps when data\import_done.txt is missing; this machine's dists got the three steps run
  by hand (scratchpad gen_lipsync.ps1; personal: viewer junction made and removed again, GS_DISC_DIR = the workspace's
  re-recomp\jp since the personal pipeline has no extracted disc), .ok marks written.
- Lip sync data: data\audio\XA_*.wav (91, byte-identical to the master's) + data\audio\lipsync\. The personal dist ran
  Rhubarb on its first lines itself and took the other Rhubarb files from the master (same wav bytes) to save CPU; its
  INDEX.json equals the master's except XA_0_3 (r 0.759 vs 0.760: Rhubarb is not bit-exact between runs). Summary:
  91 lines, 91 rhubarb (6 env-filled), mean r 0.752, min 0.375. Full dist: no Rhubarb (as the public build runs it),
  91 lines envelope driver, mean r 0.903 (high by construction). Times: xa_rip 102-107 s, lipsync 9-28 s. Both dists
  serve faces.js, faces/*.json and audio/lipsync/* (srvtest check, all 200); data\saves untouched.
- Caps: mouth gap 1 row (2 in D's middle), jaw 3 degrees max (user: subtle).
- Second pass (2026-11-01, research/FACES_LIPSYNC.md 6.5): rigs lott (EV_029/032/026/035/02C), lily (EV_041/044/04D/047),
  andy (EV_080, 2/13 e6), vincent (EV_05F, 2/13 e2 only = his death by Hypnos; 13/0 e5 is the scientist EV_07A).
  Lott's and Vincent's faces are painted upside down (v mirrored): rigs.json flip 'v', rig rows in face space; sum may
  be a list. lines.json who on every other-side line (lott, lily, andy, vincent, mother, pa). Face tracks per face
  (overrides carry who). faces_lipsync.py: a closed (A) run > 6 frames at envelope mean >= 0.5 is a miss (all 91: mean
  0.760, min 0.465). Master stamps faces.js / cutedit.js 1793600004; dists: faces.js, cutedit.js, faces/*.json,
  pipeline tools\faces_lipsync.py copied, play.html stamps 1793600004 on those two, lipsync regenerated (personal
  Rhubarb mean 0.760 min 0.465; full envelope 0.903). Close-ups: shots/20261101/faces/cast/*_closeup.mp4.
- Videos: shots/20261101/faces/ st07_rm00_e03_510_faces.mp4, st03_rm15_e01_708_faces.mp4 (game camera, voice mixed),
  st07_rm00_e03_510_faces_closeup.mp4 (crop of the game camera's picture at 3x pixels, the scene's own lights),
  st07_e03_closeup_783-812.jpg.

## Glass reflections (2026-11-01; NOT THE GAME; master re-tyrant/viewer, full write-up VIEWER.md "Glass reflections")
- Kind: planar reflections by default (user: "looks like shit, can we have better cheap reflections?" about the cube
  maps). The live scene (room + actors) mirrored about each glass plane in view, max 2 planes a frame, half
  resolution, >= 1% of the screen; strength 30% + gentle Fresnel (cap 55%), tinted/darkened by the glass texel. Cube
  maps stay as "cube map (old)". Planar stores nothing on disk, so nothing Capcom-derived to keep out of the public
  package; the cube kind in the dists bakes in the page (no models\glass files shipped or copied).
- Files copied into both dists' web\ (personal 20261022-0756, full 20261025-1833): glassrefl.js (?v=1793800007),
  glass_list.js (?v=1793800001; 17 rooms, 554 faces keyed by abr + VRAM page/CLUT, matching the imported rooms).
- Patched (not copied) in both dists: play.html (on/off #glassRefl, strength slider #glassReflAmt default 30, kind
  select #glassReflMode planar|cube, after #clubGlow; settings.js?v=1793800006), settings.js (rows glassRefl,
  glassReflAmt, glassReflMode in "Lighting and effects" + preview notes). Strength now saved under 'glassReflAmt2'.
- The hook wraps renderer.render(scene, camera) to the screen: no viewer.js patch needed in the dists.
- Shots: shots\20261101\glass\ (P_C_0AD_off/_on/_diff, cmp_P_C_0AD.png = planar; older cube shots beside them).
- Not run inside the app window itself (files checked by md5 + grep).
- Quality option #glassReflQ (F10 "glass reflection quality", localStorage 'glassReflQ'; user: "keep it as is, include lower optimized settings"): high = 0.5 res, 2 panes (default); medium = 0.35 res, 2 panes; low = 0.35 res, 1 pane. GPU time on C/0AD 1128 x 898 (timer query, medians of 20 frames, off measured before and after): high +1.72 (earlier run +1.5), medium +1.06 (earlier +1.0), low +0.83 (earlier +0.76) ms over 4.7 ms off. Only low is inside the 1 ms budget; medium is at it. glassrefl.js / settings.js ?v=1793800008.
- Mirrored pass = game picture only (glrHelpers, ?v=1793800007): hides the grid, the annotation layer evAnno (labels, door posts, speech bubbles, entry figures, item cubes), evCutG cut-room drawings, player cone, lure box, zombie path lines, normal lines, cutscene-editor camera helper/path, wireframe overlays and the glass overlays; keeps room, actors, props, game effects, mod models. C/0AD check: the speech bubble that showed in the panel is gone (shots P3_C_0AD_*, cmp_P3_C_0AD.png; the icons left in the shot are the viewer-mode main picture, not the glass).
- GPU time (EXT_disjoint_timer_query_webgl2 around the real frame, C/0AD 1128 x 898 framed on the panels, medians of 20-27 frames, two runs): off 4.05 ms; half res 1 plane 5.23-5.26 (+1.2), 2 planes 5.57-5.58 (+1.5); at 0.35 res 1 plane 4.80-4.85 (+0.76), 2 planes 5.01-5.10 (+1.0). Half res is over the 1 ms budget by 0.2-0.5 ms; GLR.pScale = 0.35 (or GLR.pMax = 1) brings it to ~1 ms. Window room B/13B (window row, 1 plane): off/on shots P_B_13B_* (188573 px changed, mean +4.6, max 29), P2_C_0AD_* (154768 px, max 111).
- 2026-11-08: each side reflects its own side (C/0AD A/B: other panes occlude in the mirror pass + corner clipping planes), fresh-load plane-space fix, clipboard buttons write inside the click (pending blob) with a toast and a save-to-file fallback. glassrefl.js?v=1795000043 + capture.js?v=1795000040 patched into both dists by hunk (== master). Write-up VIEWER.md "Each side reflects its own side". Not run inside the app window.
- 2026-11-08: play.html in both dists had the whole options line twice (an older copy without coastFade above the current one, so every id was duplicated and getElementById used the old copy). The older line was deleted (10187 bytes each); the remaining line is byte-identical to master index.html and no duplicate ids are left. re2Crawl now defaults OFF (gamevm.js?v=1795100001).
- 2026-11-08 no-data zips rebuilt (python zipfile, deflate 6; old ones kept as *.old-20261108.zip): full 1833 91,188,463 B / 2538 files / 237.9 MB unpacked; personal 199,671,690 B / 3079 files / 371.9 MB. Left out: data\, __pycache__, *.old-*/.bak/.tmp, pipeline
e-recomp\jp, runtime
ecomp\saves + mods, records\, jp_doc6_stamp.tim, import_test.txt, the viewer junction. Script: scratchpad zbuild.py/zplan.py (dies with the session).
## Zombie jaw (2026-11-01; NOT THE GAME; full write-up research/FACES_LIPSYNC.md section 7)
- Option zJaw "zombie jaw" (F10 Enemies, default on): each zombie's chin turns up to 8 degrees (was 5; user "a bit bigger") with its OWN moan's
  envelope (SPU voices its voice call keyed, near and 3D path) and opens on bite clips 0x1B/0x1E/0x24 until contact.
  Shared render (events.js actorPose), so first person, OTS and VR all draw it. No texture change.
- Measured 12/2: r 0.985-0.994 at lag 0 per zombie; 0 open frames in 1153-1328 quiet frames per zombie.
- Both dists patched (play.html checkbox + zjaw.js tag); videos shots/20261101/zjaw/. Not smoke-run inside the dists.

**Mix composite (2026-11-01, user: the original glass must stay, slight reflection on top, a bit darker).** The game's glass (twin, its texture and blend) is untouched. Before it (renderOrder 0.95) a dark pass multiplies what is behind the STP glass texels by (1 - dark), dark = 0.15 x min(1, strength/0.15); after it (renderOrder 1.5) the reflection is ADDED with weight strength x (1 + 0.667 (1-cos)^5) = 15% head-on, 25% grazing. F10 strength default 15 (localStorage key glassReflAmt3). At 0 both passes discard: zeroDiff = 0 px on C/0AD and B/13B. In-pane contrast vs off (dev/glass_shot.js glrMixCheck): C/0AD sd x1.62, mean |Laplacian| x1.03; B/13B sd x1.11, lap x1.10 (texture detail kept). Shots: GunSurvivor-App/shots/20261101/glass/cmp_M_C_0AD.png, cmp_M_B_13B.png (+ _off/_on/_diff). glassrefl.js?v=1793800009, md5 aabe6a96 in master + both dists.

**Cube bake verified (2026-11-01, dev/glass_cubecheck.js).** glrCubeCheck(id): direct 90-degree renders from the bake probe (CubeCamera up vectors) vs the uploaded cube (glrCubeOf) sampled per pixel by a full-screen quad. All 6 faces, both rooms: identity is the best of the 8 mirror/rotation variants, mean abs diff 0.00-0.09, 99.7-100% of pixels within 2 levels (next best variant 7.3-37 levels off); the three.js envMap x-flip convention is wrong for this sampler (7-36 levels off). glrBoxCheck(): a magenta marker at a visible wall corner, in-page bake, the shader's box projection for a ray glass vertex -> corner: hit error 0 units on C/0AD and B/13B; the sample is the marker (C/0AD 255,0,255; B/13B 51,6,52 = the same marker through the room's fog at 17 m), x-flipped and non-projected lookups are not. No orientation bug. Cube-mode mix shots: shots/20261101/glass/cmp_K_C_0AD.png, cmp_K_B_13B.png (zeroDiff 0; contrast sd x1.08 / x0.99, Laplacian x0.92 / x1.08). The bake JSONs are in re-tyrant/captures/glass_bake (serve.py has no GET there: copy them under viewer/dev/ for the check, delete after).

**Planar mirror pass optimised (2026-11-01, glassrefl.js?v=1793800010, md5 e9e390d2 master + both dists).** (1) Scissor: glrMirror projects the plane's box with the mirror camera (plain projection, before the oblique edit) to an NDC rect, pads 2 px, sets rt.scissor/scissorTest, so clear + draw touch only that rect. (2) Culling: a Frustum from [rect-narrowing matrix] x oblique projection x view (exactly the volume the render clips to); visible objects whose bounding sphere/sprite is outside are hidden for the pass. GLR.pClip = 0 turns both off. (3) Occlusion skip not done: it needs the main pass's depth before the mirror pass (the mirror runs first) or a GPU readback; not trivial. Verified with dev/glass_shot.js glrClipCheck (slots wiped magenta between runs): C/0AD and B/13B final frame pClip 0 vs 1 = 0 pixels different (pane 152200 / 181910 px). Mirror-RT pixels drawn: C/0AD 506472 -> 69891 (2 panes), B/13B 253236 -> 138180. Draw calls in the mirror pass unchanged (C/0AD 46, B/13B 13; the room is a few big meshes, only 2 small objects culled). GPU timing (glrClipBench frame|mirror) still to run: the seed tab was in use by another agent's game session for 40+ min.
**Plane merge (same version).** glrPlanesOf now makes raw planes (0.25 deg, 2 units); glrMerge joins them across meshes (largest first, tolerance GLR.pMergeD = 2 units, GLR.pMergeDeg = 1 deg; error = 2 x worst vertex distance, 2 x angle) and rewrites glrPid to the group id. Survey of all 17 glass rooms (glrMergeStats): 74 raw planes; 73 at every tolerance from 2 u/1 deg to 50 u/2 deg (only C/000 merges, two exactly coplanar panes in different meshes, error 0). C/0AD: 3 planes, non-parallel (n +X d -500, +Z d 1000, 45 deg diagonal d -1414), cannot share. B/13B: already one plane (n +Z, z = -20000, all 8 windows). ROOM_2_42D has 50 non-parallel raw planes (faceted glass), no merge possible. Pixel budget: game fov 2 atan(120/270); at 1080 p f = 1215 px, so 1 px at 1.5 m = 1.2 units of image shift = 0.6 unit plane offset; looser tolerances would buy nothing here anyway.
**Broken panes + 8/0 darker (2026-11-02, glassrefl.js?v=1793800011 md5 31119e0a, glass_list.js?v=1793800002 md5 46654ae4, master + both dists).** Cause: a shot 8/0 window is the game's MoveImage of a broken image over the pane; its holes are an STP near-black texel (CLUT 400,482 index 0 = 0x8843, CLUT 384,482 index 0 = 0x8421), invisible under the additive blend, so the STP test let the reflection and the darkening cover the holes. Fix: glass_list.py GLASS_ROOM per room: hole = [clutX, clutY, word]; the glass attribute is 2 + slot on those tiles and all passes discard texels of that exact 5-bit colour. dark = 0.15 for 8/0: a multiply pass after the game's glass (renderOrder 1.05) plus reflection weight x 0.85. Measured (dev/glass_holes.js glrHoleCheck, 1433 x 898, 5 of 12 panes broken): hole pixels changed 240324 of 252376 before -> 0 after; intact glass after/before median 0.850 (p10 0.84, p90 0.863). GPU (timer query, median of 40, x3): off 0.66, before 1.126, after 1.23 ms (+0.10 ms for the room pass). Cost: intact lower panes lose the reflection in their bottom band (same index 0, ~6 of 96 rows). B/0DC and B/13B break to clear texels (already fine); 0/2 and 9/2 hole colours not measured. Shots: shots/20261102/glass/H5_8_000_*.png, cmp_H5_8_000_before_after.png. Not smoke-run inside the dists.

## Beta content (2026-11-01; master re-tyrant/viewer/gvmworker.js "Beta content" block, both dists patched)
- F10 group "Beta content", option betaWin02 "Beta content: 0/2 window break-in", default OFF (msg 'betaWin02', applies at the
  next 0/2 load). Off = no hooks installed at all.
- What runs is the game's own code: 0/2 script entry 1 (cutscene, fade, STG0 hook 0 = 800F0E98, set progress flag 3) and the
  hook's seven cases (pane MoveImage, actors to the room OT, event music, push x += 0x4B, clip 0x11, flag 3, revisit branch).
- Why it never played: nothing starts entry 1 (no op 0x30, no zone, no stage call), and hook case 0 starts entry 2, which retail
  re-used as the clock message, so case 1 waited forever on SpuGetKeyStatus(voice 16) == 3. Voice 16 = the script's room-bank
  voice (op 06/57 sub 5 = 80080F68(6, n, 127, 127, 16)); the cut entry 2 keyed 0/2 bank sound 2 = the pane break (the
  window-hit handler 800F0868 plays 6/2 + 6/3). The key-on is supplied (redirected call), not the wait NOP-ed.
- NOT THE GAME parts (gvmworker.js BW): first-visit starter (flag 3 clear, 0x80063584 != 3, as STG0's room-1 starter) calls
  8008DB3C(0, 1) between frames; group pick rand (8007482C) -> group 0 = spawns 0x11A..0x11C (room told by the spawn node, room
  vars are -1 mid-load); the three spawn dormant at x -3900, z = 450 + own spread, yaw 3072 (INVENTED: no data holds it);
  glass effect on window 9's record 800F1F98 (inward kind, honours shardsIn); at case 3 the three wake with clip 16 requested.
- Measured: headless tools/vm/bwcheck.js (worker's own block) case 0 f34, case 1 ends ~f98, wake f100, push -3900 -> -2775
  in 15 frames, case 6 f126, AI clip 2. RAM FNV after 300 frames on == off: 0/1 e074a8a9, 0/2+flag3 b5d54daa, 0/4 bca977ab,
  1/0 adb99342. Pane: shards + broken pane + fall-in seen (re-tyrant/captures/beta_win02_v1*.mp4, sheets); re-entry no replay
  (captures/beta_win02_reentry.jpg); F6-style save mid-scene (fr 36) + fpsState load -> wake fr ~100, push to -2775, AI walks.
- Open: one 1.1 s main-thread stall the first time in a page session (game frames 37->64 caught up); a second run in the same
  page had max 162 ms - a first-use compile/upload, cause not pinned. Final x -2775 (not the revisit's -1500). Window 9 stays
  shootable after (flag 9 not set by the scene, faithful). No effect with engine JS ports (gvmJsE) on. Loading a mid-scene
  save with the option OFF would leave the three dormant (case 4 never sees key 0x40F). Not smoke-run inside the dists.

### beta74: the demo disc's crash site 7/4 (2026-11-01; option beta74 "Beta content: beta crash site (7/4)", default OFF)
- What it is: a data swap on the game's own code. The room the game loads for 7/4 is the demo disc's STGBG7 room 4
  (sector 0x199, 111 sectors, 1011 faces, the beta helicopter); retail's is 0x1A9 (105 sectors, 980 faces). The room
  RECORD (ROOMENV), the script and STAGPROG stay retail.
- Beta vs retail record, field by field: equal in the walls (21 + 12 sight lines, C 1), spawns (none in both), the door
  zone (type 4 id 0 at -5946, -6700 yaw 0, r 600, half-angle 364) and every byte up to +0x284. Retail only ADDS the two
  gate zones (type 2 id 4 at 6962, 1980 / 6546, 2796 -> entry 4 = message 8) and script entries 1-4 (the crash opening
  that STG7 starts at the 7/4 load, 8008DB3C(0, 1) ra 800EFB9C). The beta record has no script (entry 0 = 02 03).
- Fit choice: beta room model + retail record. So the retail opening, the gate message and the door to 7/0 work unchanged;
  the beta record would lose the opening and its entry-1 number walks off the beta script table (op 0x08 puts the
  player at 0, 0, 0: the fork had to skip that call).
- Start point (user 2026-11-01: must be retail's): it is retail's by construction (retail record + script). New game:
  the opening runs and control starts at (5800, 0, 1000) yaw 935 (fork VIEWER.md; pane: same spot, beta room). Door
  from 7/0: (-5946, 0, -5100) yaw 0x800 in both (zone + 1600 along zone yaw + 0x800). The beta has no start of its own:
  the demo starts the game in 7/0 and only enters 7/4 by that same door. The fork's "at the wreck" row (5800, 1000 yaw
  0xC00) was copied from the crash build, not beta data. Walkable: the pane walked 1920 units from the start to the
  wreck skid (7460, 34) and stopped there (collision = the retail record's walls).
- The two zombies seen when the beta site was loaded by cheat in an emulator: NOT placed by the beta. The demo 7/4 record
  has no spawn list entries; the demo's STAGPROG starts no script at stage 7 (its only 6 stage-code starts: S0 hook e2,
  3/15 e1, 9/1 e0, 10/4 e1, 11/4 e4, 13/0 e5; re-demo DEMO.md). The demo starts in 7/0, whose record places two zombies
  (beh 02 id 86 at 7780, -2496 rising from body 0x24; beh 00 id 87 at 8372, -2224, re-demo VIEWER.md): a cheat that
  swaps the room while in 7/0 keeps those actors alive. So nothing is added to the restored room.
- How (gvmworker.js block "Beta content: the demo disc's crash site 7/4", object B74): stage-7 room sector table
  0x800A5F10 (TEST.BIN 0x2668: 0, 117, 226, 298, 425, 530); room i = sectors [row i, row i + 1) of STGBG7, so row 4 is
  ALSO room 3's end. Only row 5 changes, 530 -> 536 (425 + 111), and sector() serves STGBG7 + 425 .. + 535 from
  models/demo/STGBG7_4.bin only while the LOADER's room is 7/4 (stage 0x800B4EB0 = 7 and entry 0x800A8A04 if set, else
  0x800B4130 = 4; 80092908) with that table. Row 5 follows the option between frames outside 7/4, and in TEST.BIN's
  sector when it is re-read (new game). Page side: frame field b74 -> gvmRoomModel 7/4 = ROOM_7_DEMO_199, roomKey '#b'.
- Bug found and fixed on the way: the first version moved rows 4 and 5 to 150000/150111 past the disc end (as the fork's
  demoroom.js). Then 7/3 read 497 sectors (29951-30447) and crashed (unmodelled instruction at pc 0xb0). The room vars
  0x800A8A5C/0x800B4218 are not the loader's (they change after the load), so the read had to key on 80092908's inputs.
- Measured headless (re-tyrant/tools/vm/b74check.js runs the worker's own block): 7/4 via the 7/0 door, on: 111 demo
  sectors, 0 retail room-4 sectors, room RAM 227184/227328 bytes = the file, retail entry 1 started (ra 800efb9c);
  off == none: 7/4 1b3eb4f5 (600 frames), 7/3 1626aebe, 7/0 bdca65de (300); on with row 5 masked == none in 7/3 and 7/0.
  Gameplay recorder: recdet.js 0 60 900 = 30/30 checkpoints equal on both replays (hooks intact).
- Pane (8766, new game from the title, option on): the game reached 7/4 with rk 7/4#b, model ROOM_7_DEMO_199; the wreck
  and the fire draw (fires = retail STAGPROG's effect 4). Door to 7/0 and back (real door records) loaded the beta room
  again; option off + leave 7/4 -> table row 5 back to 530 in 7/0, and 7/4 then loads retail ROOM_7_1A9.
  Recording re-tyrant/captures/beta74_door_v1*.mp4 (21307 page frames, 59.7 fps, median 16.7 ms, 418 over 20 ms, worst
  152 ms; the recorder kept 19530 source frames, so it has holes), cuts at video frames 602 / 6463 / 18478 / 20981, sheets
  _sheet_560-660 / 6420-6520 / 20940-21040: black -> fade -> room, no frame of the wrong room. Short clip
  beta74_door_v1_short_numbered.mp4 (video frames 420-800 + 6300-7000, numbers burned in).
- Data: never in the full dist. Optional disc "[DEMO] " (launcher.c, like RE2): boot line SLPM_805.22 checked, path in
  data\demo\source.txt, step pipeline\re-tyrant\gs_demo74.py checks the 3 made files against demo74_outputs.json
  (exit 3 + data\demo\result.txt otherwise; a failure only warns), /add-demo offers it again, /import-test ... /demo.
  Tested: app/Gun Survivor.exe /import-test on a scratch app folder with the demo disc -> exit 0, all 3 SHA-1s equal;
  with the JP disc as /demo -> refused at the boot line, nothing written. The personal build ships the files in
  web\models (demo/STGBG7_4.bin + ROOM_7_DEMO_199.*), so it never offers the disc. Room lists (serve.py, gs_rooms.py)
  skip events files with "demo_disc": true.
- Deployed: master viewer, personal 20261022-0756 and full 20261025-1833 web\ by hunks (scratchpad patch_b74.py),
  stamps 1793930201 (page -> gamevm/settings, gamevm + sound.js -> gvmworker); full dist: new exe (ee8dbb1e), steps line,
  gs_demo74.py + demo74_outputs.json + gs_rooms.py in pipeline\re-tyrant.
- Open: switching the option off while IN 7/4 takes effect only after leaving 7/4 (by design: the room never changes
  under the game; a death-continue inside 7/4 keeps the beta room). The opening's camera framing in the beta room was
  not watched frame by frame (the pane run was confirmed through; control started at the retail spot). The 11 frames of
  HUD over black at the 7/0 -> 7/4 fade (video 6483-6493) were not compared with retail. Not smoke-run inside the dists.

### betaLayout: the demo disc's enemy placements (2026-11-01; option betaLayout "Beta content: beta enemy layouts", default OFF)
- What it is: a data swap on the game's own placement code. ROOMENV.DAT (LBA 17284, 148 sectors) is served from
  models/demo/ROOMENV_BLAY.bin = retail ROOMENV.DAT where 55 records' header +0x08 (spawn list 1, the chain 8008E27C puts
  in 0x800B87F8, picked by 8007467C, placed by 80076E78) points at the demo record's chain, appended in the record's own
  zero tail. Walls, items, zones, doors, scripts stay retail. A sector is served only when it differs from the disc.
- Why not the whole demo record (the fork's demoroom.js): beta walls/zones do not fit the retail backgrounds (12/0's doors
  at z 7984 vs 10656) and retail STAGPROG starts script entries by number.
- Made by pipeline\gs_betalayout.py (rules in its docstring), called by gs_demo74.py in the [DEMO] import step (reads
  GB/TEST.BIN + GB/ROOMENV.DAT from the demo image, TEST.BIN + ROOMENV.DAT from GS_DISC_DIR = pipeline\re-recomp\jp);
  SHA-1 1f0817687ec31db212086e1264d775a39157f51d (303104 bytes) checked via demo74_outputs.json. Tested: the import from
  the demo .bin + the full dist's JP files -> exit 0, all 4 SHA-1s equal.
- Rules (per room): kept retail where the beta list has no enemy, a Tyrant room (6/0, 10/0, 11/4, 11/7, 15/0, 2/11),
  a beta progress-flag header that differs (2/16), event rooms whose beta chain has several groups, no space in the record
  (17/0), 7/4. INFERRED: the id mapping. List-1 ids are bits of the kill bitmap 0x800636F0 shared by all rooms and the
  demo numbers them otherwise, so beta ids take the room's retail ids in order of first appearance, then fresh ids 400+
  (retail max < 305); rooms whose retail enemies are all id 0 (3/3, 3/13, 9/0) give the beta ones id 0 (respawn).
  Zombie behaviours 0/1/2/4/5/6/8: the demo's clip table has 21-26 inserted, so initial clips 27+ move down 6 (7/0's
  walker 29 -> 23). Event rooms (merge): groups with an event actor stay retail (scripts address slots); enemy groups and
  non-terminal empty groups take the beta enemies.
- Notable: 12/0 lobby zombies 05 05 06 (the retail-unplaced OBJ_05/06), 4/1 Lickers + zombie types 04 04 05 06, 7/3 three
  enemies (retail none), 3/1 zombies instead of 0x09, 11/8 zombie branch, 16/0. 7/0 (the demo's start room): the retail
  chain is F400 flag 149 -> group A = the first-visit alley scene (event actor) stays retail, group B (revisits, empty)
  takes the demo pair: beh 02 lying at (7780,-2496) (clip 13, the "rising" body) + beh 00 walking. So it shows from the
  second visit on.
- 7/2 under betaLayout (checked 2026-11-02, no code change needed): it IS swapped (report "beta chain: 0D 0D -> 0E 0D
  ids 91>109,92>110"). The demo's ids 0x5B/0x5C map onto retail's 0x6D/0x6E, so retail sub 20 800FD504 takes its normal
  branches. The demo's second Licker (id 0x5C, beh 0D, (0,0,4000), params 1 1 4) is byte-equal to retail's second entry
  (id 110) apart from the id, so it was never missing: retail spawns it too and sub 20 moves it to (-1000,0,5000)
  because the first Licker set 0x3B. The one beta change is the first Licker on record 0x0E (hp 320, retail 0x0D 210).
  tools/vm/lk72both.js 300 frames: none / bl / lk / both all show both Lickers awake and moving (0x6E -1000,0,1178 ->
  -1300); with betaLicker the 0E Licker perches as the 0D does (8008FD9C hook matches the shared sub 20 code), and on a
  later visit (FLAGS=59) it goes to (-500,0,2000) in both. RAM FNV off == none 528bf5e8.
- One guard (NOT THE GAME, from the fork): beta 11/8 places zombies; retail's zombie init has an 11/8 case reading the
  stream area through *0x800A8CC0, which retail STG11 leaves 0 -> 800835C8 answers "not inside" when it is 0. Installed
  only with the option on.
- Viewer: an enemy the room's events.json has not got (id + type) is built from the slot (gamevm.js gvmBind, model rule
  t<0x32 -> OBJ_t, 0x1F-0x21 -> EV_(t+0x171), 0x1E -> EV_196).
- Measured headless (tools/vm/blcheck.js, the worker's own BL block through census.js arrive): 12/0 on: 4 sectors served,
  actors 5/413, 5/414, 6/415, one walks to the player; 7/0 FLAGS=149: beta 02 id 105 lying, 00 id 403 walking. RAM FNV
  after 300 frames off == no option: 12/0 d65618a6, 7/0 98bc7dfa; ON in a kept room (13/0) == none 565310b7. Sweep of every
  changed + kept scenario room with the option on (scratchpad sweep_on.jsonl): no crash, no step limit, no guard hit.
- Deployed: master viewer (stamps gamevm/settings 1793940002, worker 1793940001), personal 20261022-0756 and full
  20261025-1833 web\ by hunks (GunSurvivor-App/tools/beta_patch/patch_bl.py, stamps 1793940002); personal carries web\models\demo\ROOMENV_BLAY.bin;
  full: gs_demo74.py + gs_betalayout.py + demo74_outputs.json in pipeline\re-tyrant, steps label. Launcher (2026-11-02): demo-disc texts name the crash site + theatre slideshow; a 7/4-only import from
  before the slideshow is offered the disc once more (marker data\demo\asked9.txt); exe rebuilt (99ca5821) and copied
  into the full dist; /import-test on a scratch folder with only the [DEMO] step: exit 0, STGBG9_10.bin SHA-1 fa95e8de.

### Route-choice screen (OBJ.DAT 110): not restored (2026-11-01)
- No branch point: retail never offers "CHURCH STAGE" vs "A MOUNTAIN PATH AND SEWAGE STAGE" (the Church is the 2nd area
  via 7/0; Mountain Road 5/0 only from 16/11 beside Cavern 1/0 and Coastline 6/0; the sewers from the 12/13/14 manholes),
  and no build loads record 110, so trigger and A/B targets would both be invented. User chose to leave it out (no
  option). The picture: re-tyrant/captures/route_choice/obj110_clut0..2.png.

### betaKeyHint: the cut 0/4 Chapel Key scene (2026-11-01; option betaKeyHint "Beta content: 0/4 Chapel Key hint", default OFF)
- 0/4 script entry 4 (the Chapel Key pickup + a view and STG0 hook 4's sound while the Clock Winder 78 is not taken) has
  no starter: zone 79 runs the generic pickup script 0x800A38A0. Starter INFERRED (tooltip says so): in 0/4 the one
  8008DCC8(0, 0x800A38A0, zone) call from 8008E0E8 (ra 8008E174) for item 79 is redirected to 8008DB3C(0, 4). The rest
  is the game's own entry. Worker block "const KH = {", msg 'betaKeyHint'.
- Headless (re-tyrant/tools/vm/khcheck.js, WALK=1 = stand at the zone, face +x, hold up + tap circle): on: redirect at
  f32, hook 4 running from f112, item 79 + flag 60 set; off: generic script, item 79 set, flag 60 not. RAM FNV after 700
  frames off == none (f0595050). Pane 2026-11-02 (master viewer on its own server :8802, own tab, closed after; dev/pane.js helpers; shots GunSurvivor-App/shots/20261101/beta/betaKeyHint_0-4_*): goTarget('0/4', 5) pickup -> message -> flag 60 set as it closes, camera
  cuts to the clock with the glint, then back to the player.
- Deployed master + both dists by hunks (GunSurvivor-App/tools/beta_patch/patch_kh.py), now at stamps 1793960110.

### betaLicker: the 7/2 Licker's cut first visits (2026-11-01; option betaLicker "Beta content: 7/2 Licker first visits", default OFF)
- Record 0x0D sub 20 (port0d.js 800FD504, in RAM at 0x80105504 in 7/2) places the Licker id 0x6D by flags: 0x3B clear ->
  state 0x5001 = perched on its spawn spot (8000, -1800, 13000), sets 0x3B; 0x34 clear -> at (-500, 0, 2000); 0x3E clear
  -> the retail drop-in hang (5000, 2500, -382); else (-500, 0, -384). Retail sets 0x3B and 0x34 right before the tests.
  Other setters (scan of TEST/STAGPROG/ENEMPROG/SLPS/DEBUG for jal 8008FD9C with a1 0x34/0x3B): only sub 12 (the climb
  out of a hang, 800FC49C) sets 0x34; sub 18 sets 0x3E. On: the two leading sets are skipped (8008FD9C hook, matched by
  the 8-word code sequence, returns to ra). Order INFERRED from the code.
- Headless (re-tyrant/tools/vm/lkcheck.js): first visit on: perched on its spot, flags 100; player near (NEAR=8000,12000):
  f39 clip 18 drop, f59 landed (8000, 2500, 12200) clip 15 and 0x34 set, f79 the game's re-placement puts it at the
  retail drop-in spot (5000, 2500, -382) clip 19 - a one-frame warp, the code's own. FLAGS=59 (a later visit, 0x34
  clear): at (-500, 0, 2000) walking. Off == none 528bf5e8 (300 frames).
- Pane 2026-11-02 (master viewer on its own server :8802, own tab, closed after; dev/pane.js helpers; shots GunSurvivor-App/shots/20261101/beta/betaLicker_7-2_*): fpsStage(7, 2) = perched on the arch
  at (8000, -1800, 13000); player put at (8000, 11500): clip 18 drop, landed (8000, 2500, 12200) clip 15, 0x34 set, then
  ~12 frames later the game's re-placement warps it to (5000, 2500, -382) clip 19 - same as headless. Visible: the
  Licker drops in front of the player and vanishes from view. Left as the code does it (faithful); open whether the
  beta had a step between (a branch we have not got).
- **Transition check from the player's view (2026-11-02, user: "jump down into the darkness ... he visibly disappears now").**
  The vanish in the demo video came from my camera, not the game: the player had been put at (8000, 11500), over the river
  channel, where no player can stand. From reachable spots the Licker is hidden by the river wall before it lands.
  - Real-play takeoff (800F96C8): a shot with the crosshair on screen, running (speed 0x800B4058 < -0x50 = Shift+W), the
    hit flag, or the player within 2001 (never, from the walkway). The walk stops at z -2142 (x -1384) in both modes.
  - Track (re-tyrant/tools/vm/lkrun.js, shot 20 frames after arrival): clip 18 at the perch f37-46, fall y += 800
    f47-53, landed f53, clip 15 + the 800 step f55-56, sub 0 f67, warp to (5000, 2500, -382) f69. Walking on: emergence
    f108, over the wall onto the walkway (152, 0, -382) f155, as retail.
  - Visibility (re-tyrant/tools/vm/lkvis.py): room mesh depth raster vs a box larger than the Licker (root +-900 x/z,
    600 up, 200 down). The camera looks straight at it each frame, which is the worst case. Faces with see-through texels
    (97: foliage, railings) are not counted as occluders. Darkness is not counted.
    - First person, 20 spots: x -2400 / -1384 / 0 / 900 (at the wall) x z -8382 / -7000 / -5500 / -4000 / -2400. The
      Licker sinks behind the wall edge over 2-3 frames (e.g. x 900: 1988, 1468, 196, 0 px at 716x449). Last visible
      f49-f52. **0 px from f53 (landing) through the warp f69 at every spot.**
    - Over the shoulder (ots.js OTS_CAM.move): the same, last visible f50-f51, 0 px at f69. The x -2400 OTS camera sits
      in the building.
  - Result: no pop at the warp in play; nothing changed in code. The warp is 16+ frames after the last visible frame.
    The emergence is retail's own: 0 px until f136, then it leaps over the wall (10322 px at f137).
- **The demo disc (beta) build has the same dead branch (2026-11-02, static; Ghidra dumps ghidra_work/demo_dump).**
  So the perch and drop did not happen in the demo build either; the first-visit order stays INFERRED.
  - Demo record 0x0D sub 20 = FUN_800FD254. It is the same function as retail 800FD504, with the demo's ids (actor +0x844
    == 0x5B / 0x5C; retail +0x850 == 0x6D / 0x6E) and the flag bank 0x800643B8 (retail 0x80063750).
  - Demo ENEMPROG.BIN record 0D (file 0xE800, base 0x800F8000) at 0x800FD28C:
    3C028006 245043B8 02002021 0C024181 2405003B 02002021 0C024181 24050034
    = jal 80090604(bank, 0x3B); jal 80090604(bank, 0x34). Then jal 80090720(bank, 0x3B) tests 0x3B.
  - Demo TEST 80090604 = bit set (word[n>>5] |= 0x80000000 >> (n&31)) and 80090720 = bit test, the same as retail
    8008FD9C / 8008FDF0. Retail at 0x800FD538 has the same order: 3C028006 24503750 02002021 0C023F67 2405003B ...
  - Demo ROOMENV 7/2 (re-demo tools/rooms.py 7 2) spawns the perched Licker at (8000, -1800, 13000) yaw 2048, id 91 =
    0x5B with **behaviour 0E** (retail: id 109 = 0x6D, behaviour 0D). It also spawns id 92 = 0x5C at (0, 0, 4000).
    Behaviours 0D and 0E share init 800FEC4C / move 800FEDA4 in the demo (tables 0x800A6A40 / 0x800A40F0). Retail
    shares the same way (800FEE88 / 800FF088). So the demo's 7/2 runs FUN_800FD254. With 0x3B always set there, it
    places the Licker in the drop-in hang (5000, 2500, -382) like retail.
  - 7/2 is inside the demo's playable stage 7 (start 7/0; the end-of-demo test fires only for destination stages
    12-14). Not run headless: there is no demo-engine VM. tools/vm in re-demo runs retail code with demo data, and DEMO.md
    lists demo ENEMPROG as "read in the Ghidra dumps only". A retail-code run with the demo ROOMENV would test retail's
    0x6D check, not the demo's code.
- Deployed master + both dists (GunSurvivor-App/tools/beta_patch/patch_lk.py), stamps 1793960130.

### betaTheater: the theatre slideshow (2026-11-01; option betaTheater "Beta content: theatre slideshow", default OFF)
- Demo STGBG9 sectors 289-417 (the end of the file; earlier notes said 289-418, exclusive) = 8 TIMs, 4bpp 64x256 words
  at VRAM (768, 0), CLUT (448, 482). The demo's duration table is [1, -1], so even the demo shows only the grey 6.
- In retail 9/1 the cinema screen is the one page-12 tile, CLUT (512, 482), no other face uses that CLUT. On: while in
  9/1, picture k = floor(vblanks / 300) % 6 is written into VRAM (768, 0) and its 16 colours into (512, 482), dirty rects
  sent to the page (worker block "const TH = {"). Timing and order INFERRED (the durations are cut). VRAM only: game
  RAM untouched, so on and off hash the same.
- Data: the demo import (pipeline gs_demo74.py) now also writes models/demo/STGBG9_10.bin, SHA-1
  fa95e8de473f8fa5ddacefb1d816d3ac66eebd1f, in CHECKED + demo74_outputs.json (both copies); full dist import tested
  ok (5 checked files). Personal dist: web\models\demo\STGBG9_10.bin. steps.txt label updated.
- Headless (re-tyrant/tools/vm/thcheck.js: the worker's TH block on a stub VRAM): the six screen tiles decode equal to
  re-demo/shots/beta_stage9_room10/t0-t5.png (max difference 0). 
  Pane 2026-11-02 (master viewer on its own server :8802, own tab, closed after; dev/pane.js helpers; shots GunSurvivor-App/shots/20261101/beta/betaTheater_9-1_*): stood at (0, 2500) facing the screen, 7 shots ~460 VBlanks apart: the
  pictures change in the predicted order (k = vblank/300 mod 6), drawn in the retail screen frame (Umbrella mark kept),
  game frame = viewer frame; off = the retail Umbrella logo.
- Deployed master + both dists (GunSurvivor-App/tools/beta_patch/patch_th.py), stamps 1793960140.

### betaDocs + Extras: beta trailer (2026-11-02; options betaDocs "Beta content: beta documents" + button betaTrailerB, default OFF)
- Documents: the retail reader (pause module = STAGPROG 20, LZSS-packed, at 0x800C0AB8) reads record 3k+j through
  800115A8 with table 0x800CBA98 (40 entries) and counts 0x800CBED0 (39 bytes [pages, page of 3k+1, of 3k+2]). The demo
  reader FUN_800C6E1C reads ONE record per document through 0x800CEBF8 (21 entries, 20 records). Demo records 1-12 =
  retail documents 0-11 (most shared LZSS sections, checked both ways in the builder); 13-20 are copies of 1/2; retail
  document 12 has no demo version. Same [n][offs] LZSS pack both builds; largest demo record 43 sectors, buffer
  0x800D7D20 holds 47. Differences (sections, = same / N new): doc 0 ===N=, 1 ==== (the 0/1 diary is identical), 2
  ====N=, 3 =NNNNNNNNN (the B.O.W. files: "B.O.W" without the dot, the zombie page has two more sentences), 4 6->5
  pages, 5 5->9 pages, 6 N===, 7 ==N===, 8 =NNN, 9 =NNNNNN, 10 N==N=, 11 =NNNN.
- Made by pipeline/gs_betafiles.py docs -> models/demo/conffile_beta.bin (SHA-1 48d5f254...) + .json (a3987c02...):
  record 3k = demo record k+1, 3k+1/3k+2 = retail's one-section placeholders, counts [n-1, 255, 255]. Worker: docBeta
  (block after "let docEN"): docLoad takes models/demo/conffile_beta when on (missing -> 'blay' notice + the normal
  source), docHook gate `(!docEN && !docBeta)`, the HD reader text is off under docBeta. Off: the gate reduces to the old
  `!docEN`, nothing else runs.
- Trailer: STR/BIO.STR (LBA 513, 4804 sectors: 4204 video = 480 frames 272x176, 600 XA stereo 37.8 kHz; no sector
  shared with any retail STR), raw-sector SHA-1 2aae7a60... checked, ffmpeg -f psxstr -r 15 -> H.264 yuvj420p + AAC 32
  kHz, 32.000 s video = 32.000 s audio, 480/480 frames -> models/demo/BIO_trailer.mp4 (SHA-1 442369ee...; the dist's
  own python + ffmpeg make the same bytes). gamevm.js gvmTrailer(): fullscreen overlay z 1005 over the F10 menu, holds
  the game (menuPause + gvmAudioHold) when opened from the panel; Esc/Enter/click/end closes, pad cross/circle closes on
  release (so the menu under it never sees the press); settings.js ignores keys and pads while window.GVM_TRAILER.
- Tests: headless re-tyrant/tools/vm/docprobe.js SRC=beta DOC=n WALK=1 (WALK = the player walks to the diary with the
  pad, no position poke; SRC=jp the same for retail): doc 3 beta vs retail shots/20261102/beta/docs_doc3_beta_top_retail_bottom.png,
  diary docs_diary_beta_vs_retail.png. Pane :8802 own tab (fpsStage 0/1, walked with fps keys, action taps): reader
  opens (state 3), server log shows conffile_beta.json/.bin fetched, shot betaDocs_0-1_reader.png. Trailer from the F10
  row (Enter): 272x176, 32 s, playing over the menu; Esc closes it and the menu keeps its row; from the panel button the
  game holds and resumes. Recorder: recdet.js 0 60 900 (new env STARTX='{"betaDocs":true}') on and off = 30/30
  checkpoints equal on both replays.
- Deployed by tools/beta_patch/patch_bd.py (temp + replace per file) to master (index.html), personal 0756 and full 1833
  (play.html), stamps 1794200001; personal web\models\demo carries the three files. Full: gs_betafiles.py + gs_demo74.py
  (BETAFILES in CHECKED, made in make()) + demo74_outputs.json (8 files) in pipeline\re-tyrant, steps label; /import-test
  on scratch it10 with only the [DEMO] step: exit 0, all 8 SHA-1s equal. app/launcher.c re-offers the disc to imports
  without BIO_trailer.mp4 (marker asked10.txt) and names the new options - source edited, exe NOT rebuilt (another
  session rebuilt app\Gun Survivor.exe at 02:20 the same night; rebuild + copy to the full dist when that is settled).

### betaMap: beta pause map, and the generic beta-files-by-table swap VT (2026-11-02; option betaMap, default OFF)
- The pause module's map (STAGPROG 20) loads MAPTIM.BIN pages with 800115A8(name, loc, tab, i, dst) at 0x800C95C0 /
  0x800CA2DC, table 0x800CBF48 (retail) / 0x800CEFF0 (demo), 39 entries in the same order in both builds; each page's
  first word (3 = outdoor tile map, 0x10 = TIM) matches at every index. 23 differ: [0,1,5,6,7,9,10,11,12,13,14,17,18,21,
  22,23,26,29,30,31,32,35,37]. Example: Church 1F, the hall block is drawn taller and the south room higher
  (shots/20261102/beta/betaMap_0-0_beta_left_retail_right.png; pixel diff box (20,110)-(189,202), the rest equal).
- 800115A8 is synchronous: it reads tab[i], tab[i+1] at entry, starts the read (80016558) and polls 80015328 at
  0x80011610. VT (gvmworker.js, block before docHook): an option owns one table {tab, n, path, V}; while on, a call on
  that table for an index in the builder's swap list gets tab[i], tab[i+1] rewritten to V - lba + the entry's sector in
  models/demo/<name>_beta.bin (V = 300000, past the disc; sector() serves V.. from the .bin as Mode 2 sectors); the two
  words go back at 0x80011610, so RAM is retail again before the loader returns. Off: no word written, no hook added.
  New options = one DEFS + OPTS entry in tools/beta_patch/patch_vt.py and one builder in gs_betafiles.py (table_swap).
- Made by pipeline/gs_betafiles.py maps -> models/demo/maptim_beta.bin (the demo file whole, 2662400 bytes, SHA-1
  1647aecf...) + .json ({starts: demo table, swap}, 3e3d0b6e...). Needs the JP disc's B/MAPTIM.BIN in GS_DISC_DIR.
- Tests: pane :8802 own tab (muted), 0/0 via the stage select, Start -> Map tab -> confirm: server log fetched
  maptim_beta.json/.bin, beta page shown; option off (message), same screen reopened = retail page. Pause menu in the
  pane: Start (tab) opens it with 0x800B4048 = 1; tabs Item / File / Map / Exit are page-drawn (menuHD), so gameShot
  shows no labels; 'd' moves along the tabs, 'e' confirms, shift backs out. Recorder: see below.
- Deployed by tools/beta_patch/patch_vt.py (needs patch_bd first; temp + replace per file) to master (index.html) and
  personal 0756 + full 1833 (play.html), stamps 1794200101; personal web\models\demo has maptim_beta.*. Full:
  gs_betafiles.py + gs_demo74.py (BETAFILES + the MAPTIM check) + demo74_outputs.json (10 files) in pipeline
e-tyrant,
  steps label "+ beta pause map"; /import-test on scratch it11 (DEMO step only; needs a web\ folder and
  data\models\ROOM_7_1A9.* present): exit 0, 10 checked files equal. Launcher not touched (an import from before this
  has no maptim_beta.*: the option shows the 'needs the demo disc' notice; /add-demo re-runs the step).

### betaItems: beta item pictures (2026-11-02; option betaItems "Beta content: beta item pictures", default OFF)
- The item menu's Check reads BIGTIM.BIN records (0x2800 bytes = picture + JP text at +0x21AC) through 800115A8 with
  table 0x800CB9B4 (retail module 20, 57 words) / 0x800CEB18 (demo, 56): word for word the same up to the demo's end
  (retail has one more record, 44). 15 table indices swap = records 1-9, 11, 18, 26, 32, 35, 39: pictures differ in 3
  (record 4 SPAS 12, 8 M79 grenade launcher, 35 rope), texts in 14 (all but 35). Read length = tab[i+1] - tab[i]
  (800115A8 at 800115C8..800115D8), so the duplicate words are 0-length reads.
- Worker: VT def betaItems {tab 0x800CB9B4, n 56, V 320000}. The VT hook now runs AFTER docHook's descRec line (descRec =
  tab[k] / 5 must read the retail word) and vtCall returns {d, i}; for an index in the json's nodesc list descRec = -1,
  so the English overlay (msgDesc) steps aside and the game's own JP beta text shows. patch_vt.py migrates files
  patched with the first VT version (hook first, plain return).
- Made by gs_betafiles.py items -> models/demo/bigtim_beta.bin (450560 bytes, SHA-1 4c41c2b4...) + .json (8d0ed579...;
  starts, swap, nodesc). Needs the JP B/BIGTIM.BIN (GS_DISC_DIR).
- Tests: pane :8802 own tab (muted; AudioContext made suspended before the game starts), 0/0, Start -> Item -> Handgun
  Bullets -> Check: server log fetched bigtim_beta.*, the box shows the demo's JP text (shots/20261102/beta/
  betaItems_bullets_beta_left_retail_right.png); option off, same Check = the English retail description. The three
  changed pictures were not shown in the pane (not in the 0/0 inventory; same read path as the text). Recorder:
  recdet 0 60 900 with betaMap + betaItems on: see the batch report.
- Deployed: patch_vt.py stamps 1794200201 to master + both dists; personal web\models\demo has bigtim_beta.*; full:
  gs_betafiles.py + gs_demo74.py (12 checked files) + manifest; steps label "+ beta item pictures"; /import-test it11
  (DEMO step only): exit 0, 12 SHA-1s equal.

### betaRooms: beta room backgrounds (2026-11-02; option betaRooms "Beta content: beta room backgrounds", default OFF)
- The demo disc has stages 0, 7, 8, 9 (church, street, restaurant, movie theater). Room tables (TEST.BIN 0x800A629C[st]):
  retail 0x800A5CB4 / 0x800A5F10 / 0x800A5F28 / 0x800A5F3C, demo 0x800A7E0C / 0x800A8068 / 0x800A8080 / 0x800A8094; same
  room index = same room. 15 entries differ and have the same section count (section 0 flag shorts equal too): 0/0, 0/1,
  0/2, 0/4, 0/5, 7/1, 7/2, 7/3, 8/0-8/3, 9/0, 9/2, 9/3. Left out: 7/4 (option beta74), 7/0 and 9/1 (another section
  count: room objects are addressed by section). Lengths differ by -4..+11 sectors; the largest demo room is 126, under
  retail's 142 (stage 2), so the buffer 0x80108000..0x80150000 takes them.
- Two readers: the room loader 800929EC -> 800115A8 (ra 0x80092A98) and the streamer 80093150 -> 80077208(loc, tab, i,
  dst), which reads tab[i], tab[i+1] once (into 0x800B4164/68) and returns at 80077258; its sector reads run later. VT
  covers both: 800115A8 as before; 80077208 entry swaps (only when idle, 0x800B4150 = 0, and when the demo room passes
  80093150's own fit check 0x80108000 + [0x800B8948] + n*2048 <= 0x80150000), 80077258 restores. 800929EC re-reads the
  table after the call for the free pointer 0x800B4064 = 0x80108000 + length: hook 80092ABC puts the demo length there
  (80092AE0 resets it from the room's texture section anyway). Not measured which of the two the tested doors took;
  the streamer hook is written from the disassembly. 80091568 (stage 6 streamed chunks) never uses these tables.
- Which room is on screen: vtRoomShown() compares 3 sig windows (16 bytes each, json sig, where demo != retail) at
  0x80108000 for the current stage/room - from RAM, so savestates show what they hold. Two rooms (0/5, 8/2) have the
  same length AND header as retail, so a header check would not do. roomKey + '#v', room message vtRoom = the demo
  model; gamevm.js gvmRoomModel returns m.vtRoom first. During a door the old room's key drops '#v' for a moment (the
  new room is already in RAM under the old room numbers); harmless.
- Viewer models ROOM_<s>_DEMO_<sector> (gs_demo74.py export with all four demo STGBG files): faces within a few of
  retail's; events.json / fx from the retail room (demo_disc: true, so room lists skip them). No .clut.json (CLUT row
  copy cycles are not redone on the demo rooms; clutcopy.py would be a per-import run).
- Tests: pane :8802 own tab, muted. Stage select 0/2 -> rk 0/2#v, ROOM_0_DEMO_0AE (the game's own picture shows the
  demo corridor); walked through the door to 0/1 -> 0/1#v ROOM_0_DEMO_03C; off -> walked back, 0/2 retail ROOM_0_0A4;
  on -> 0/1 and back -> 0/2#v. Shot shots/20261102/beta/betaRooms_0-2_beta_left_retail_right.png (same arrival spot:
  far door grey vs red-brown, floor boards). Stage select 8/1, 8/2 (same-header room), 9/3, 7/2 -> #v with the demo
  model; 8/2 with the option off -> ROOM_8_0BF. recdet 0 60 900 with betaMap + betaItems + betaRooms on: 0/30 differ x2.
- Deployed: patch_vt.py stamps 1794200401 (the whole VT block is rewritten on re-run; defs re-added) to master + both
  dists; personal web\models has demo\stgbg*_beta.* and the 15 models (+ events/fx from its own data\models retail
  rooms); full: gs_betafiles.py rooms + gs_demo74.py (50 checked files) + manifest + steps label; /import-test it11
  (DEMO step only): exit 0, all 50 equal, the 56 demo files equal master's.
- Launcher re-offer (user-approved, rebuilt 2026-11-02 04:17, exe 962624 bytes, SHA-1 f9d8e0d7..., in app\ + both
  dists, old exes kept as *.old-20261102-0420): demo_missing() reads pipeline\re-tyrant\demo74_outputs.json and counts
  the listed files missing under data\models (and web\models for steps_use_demo). A copy that has the demo import but
  lacks any listed file is asked once per file set: data\demo\asked_set.txt holds an FNV-1a hash of the file names, so
  each later batch that adds outputs to the manifest (sounds, title, models) asks again. No manifest (personal build) =
  the old BIO_trailer.mp4 rule. The question gets an "update has new content" line when an import exists.
  "/demo-check" = quiet probe (import_test.txt, no markers written). Checked on a scratch copy, 8 cases: full set no ask;
  1 file missing ask; same set asked before no ask; manifest gains a file ask; declined + nothing made no ask; no
  manifest old rule; personal-like (files in web\models) no ask with and without the manifest.

- Fix 2026-11-02 (stamp 1794900301, master + both dists via patch_vt.py): vtRoomShown went back to the retail model
  after a door. 0x80108000 does not keep the room: after 8/0 -> 7/1 the room music loader puts the next VAB there (the
  first 0x28813 bytes), and 300 frames later the streamer loads the room behind the door (8/0) into it. The sig windows
  then match nothing. Now the hooks note every load of a room entry (VT.rooms["st/i"] = 1 demo / 0 retail, from vtSwap
  and the busy-streamer path); a sig match still wins, otherwise the last load of the current stage/room decides (option
  on only). VT.rooms is in the recorder keyframes, not in savestates (a savestate after such a door falls back to retail).
  Checked headless (scratch recdet_probe.js): 8/0 -> 7/1 stays 7/1#v until the walk back, then 8/0#v. The 15 rooms by
  stage select (300 frames) all keep their sig windows except 9/2's first (the game patches a few blocks in place).
- recdet trap: replays get PLAYX, not STARTX. Without PLAYX={betaVT...} the replays run with the options OFF, so any run
  that loads a swapped file desyncs (seen: "DESYNC at frame 330: ram" after a door, and a seek crash "access outside RAM
  at pc 0x8009011c"). With PLAYX: all five VT options, 8/0 -> 7/1 -> 8/0, 1200 passes: 0/40 differ x2, seek 0/6.

### betaSounds: beta music and voices (2026-11-02)
- NOISE.BIN is read only through 800115A8 with the EXE table 0x800594BC (413 words; 80011FC4 slot banks, the room
  music loader 8008FE4C via the getter 80011CD0, bank 0xE6 + music). Retail has no TEST copy (the demo's 0x800A41E8
  does). So one VT def: {tab 0x800594BC, n 412, models/demo/noise_beta, V 420000}.
- Which demo banks (pipeline gs_betafiles.py sounds; numbering in re-demo notes/DEMO.md "Sound banks"): 22 of the demo's
  non-empty banks differ from retail at the mapped number. Kept 10: music 1, 3, 10, 11 (demo 12), 14 (15), 16 (17),
  24, 27 + bank 18 (system, 1 tone) + 37 (0x14 + 17 = records 0x10/0x11, the wall / ceiling crawlers).
  - Same track proved per bank (same_track: retail first SEQ bytes equal in the beta SEQ at the best shift <= 24, after
    the 64-byte set-up): 1, 3, 10, 24 0.98-1.0; 11, 14, 16, 27 1.0. Left out 6 (0.25) and 22 (0.35): not proved.
    (difflib quick_ratio said 1.0 for all: it is a byte-histogram bound, useless here.)
  - Left out: ambience (stage 7/3, 8/0, 9/3): the demo's VAGs are retail's, retail only added tones (nothing beta).
    System 0-4 and 19: tones in another order (retail code would key wrong samples). 26: no enemy-table value 6 uses it,
    and the beta VAB body is larger than retail's (SPU RAM).
  - Fit checks in the builder: VAB body <= the retail bank's (SPU RAM), VH + SEQs <= the largest retail music bank's
    (heap 8008FE28, from 0x801F8300 down), sectors <= the largest retail music bank.
- Part count: the music loader switches on the music number four times (jump tables 0x8006CE68 / CEF0 / CF78 / D000;
  4-part = SEQ + SEQ2 layer, 3-part, 8 = 2-part; all four tables split the numbers alike). Beta 3, 10, 11, 14, 16 are
  3-part where retail is 4-part (the beta has no second layer; json three). Worker: vtCall sets VT.snd3 for such an
  entry; hook 8008FFC8 (first jr) latches VT.mus3 when word 0 at 0x80108000 = 3; the four jr's then take the 3-part
  target (table[2]) instead of the 4-part one (table[3]). The 3-part path leaves SEQ handle 2 at -1 (80012278), as for
  retail's own 3-part tracks; nothing else reads the music number for layering (0x8006360C readers: reset / door keep).
- Pane-checked (own tab on :8802, muted, master): 0/0 on: music 10, VH + SEQ in RAM = the beta bank's bytes, seq0 = 0,
  seq1 = -1, voices keyed (23 of 240 frames); 8/0 on: music 3, beta SEQ, seq1 -1, 18 key-on frames; 8/0 off: retail
  SEQ, seq1 = 1; 13/0 on: music 1 (4-part beta) both SEQs = the beta bank's. Not heard (muted). Bank 37 / 18 not seen
  loading in play (structure checked only).
- Data: noise_beta.bin 1243136 bytes sha1 836c022b..., json 9b29f70b.... Manifest 52 files; steps label + "beta music
  and voices"; the launcher re-offers the demo disc to earlier imports by itself (manifest check).
- recdet (all four VT options on): base 0/2 900 passes and base 0/0 1200 passes + keyframe seek: 0 differ. Quiet it11
  import-test: 52/52 manifest files, noise_beta byte-equal to master's.
- Import-test trap: step .ok marks are named from the label cut to ~120 chars, so a longer label keeps the old mark
  and /import-test skips the step (the old log then reads like a pass). Clear data\steps in the scratch folder first.
  The real re-import (run_steps 2) deletes the DEMO marks, so players are not affected.

### F10 Options > Music: per-song Retail / Beta with a live preview (2026-11-02, stamp 1794900401)
- User 2026-11-02: "add the beta to music section to the sound options, and make it selectable with the preview of the
  music". New group Music (after Sound): one row per song, Retail / Beta; the preview column plays either version
  (click a cell, P, or pad square; the same again, another preview or closing the menu stops it).
- Songs (retail music numbers, place names as the beta audio player): 1 Library, 3 Restaurant, 10 Church 1, 11 South
  and North Sewer (event), 14 Movie Theater 2, 16 Hospital 2, 22 Church 2, 24 Restaurant (event), 27 Amusement Arcade.
  - 22 added: same notes as retail 22 (468 / 467 note-ons, difflib ratio 0.999) at 160 against 169 BPM; the byte compare
    failed it (0.35) only on the tempo bytes. gs_betafiles.py same_notes (note-on pitches in order, tempo / timing left
    out) accepts a bank at >= 0.98 when same_track < 0.95. Others: 1.0 except 24 (0.95, accepted by bytes 0.99).
  - Not listed: beta 6 = retail music 0 (note ratio 1.000; against retail 6 0.74), and no room loads music 0
    (0x800A49B8 tables). So beta 6 has no place in the game.
  - noise_beta.bin now 1388544 bytes sha1 3be042fb..., json 78ed2580... (swap + 252); manifest updated (master
    pipeline + full dist). Earlier imports keep the old pair (no 22): the launcher only re-offers on a missing file, so
    the page reads noise_beta.json and greys out a song the import lacks ("run the demo disc import again").
- Worker (tools/beta_patch/patch_vt.py): def betaSounds gets mus 0xE6; vtOnFor(d, k, i) gates music entries by
  VT.on.betaMus<n> when VT.on.betaMusPer, else by betaSounds (recordings / saves from before keep their behaviour).
  betaSounds = only banks 18 / 37 now: relabelled "beta voices (crawlers, one system tone)" (kept as its own row).
  VT.mus3 no longer checks betaSounds (VT.snd3 is only set by a swap).
- Page (musicpick.js + tools/beta_patch/patch_music.py for settings.js / page): hidden selects betaMus<n> beside the
  betaSounds box; GVM_VT gets betaMusPer + betaMus<n> (start map, so the recorder and recdet carry them); a change posts
  betaVT messages (recorded). betaMusPer = any song Beta or betaSounds on. Migration once (betaMusMig): betaSounds on =
  every song Beta. Takes effect at the song's next bank load (8008FE4C keeps a playing music through a door).
- Preview source: LIVE, no audio file shipped in either build. A second worker (gvmworker.js sound box from save slot 0,
  never the game's worker) runs sndPreview: VT on for that one song, banks closed (800812AC), 8008FE4C with stage 0 room
  0's table entry standing in for the id, 80012720(0) at the game's BGM level (0x80063544 peeked from the game worker;
  100 measured). sndRead goes through vtCall / vtRestore now. Its PCM plays in its own AudioContext (gain 0 when the
  ribbon music mute is on). The F10 menu already holds the game's audio; in the viewer the viewer's sound box is held
  while a preview plays. Rendered clips were not used: the full build ships no Capcom data and has no renderer at import
  (psf2wav needs a PS2 BIOS; no ffmpeg), and the live box is the same libsnd the clips were made with.
- Checked: headless (scratch mp_test.js): all 9 songs x 2 play, beta reports seqs 1 for the 3-part banks, retail /
  beta PCM differ, stop = silence. Game path (probe, 0/0): betaMus10 -> SEQ 2 handle -1 (beta); legacy betaSounds only
  -> beta; betaMusPer + betaSounds + betaMus22 -> 10 retail. Pane (own tab :8802, muted, 1280x720, GPU lock): game mode
  start map carried betaMusPer / betaMus10 / betaMus22, 0/0 loaded beta 10, F10 preview played beta 10 with the game
  held; closing the menu stopped it and ended the preview worker.
- recdet (betaMusPer + betaMus3/10/22 in BASEX, STARTX and PLAYX; base 0/0, 2400 passes, door to 7/0 at 1862): replays
  0/80 and 0/80 differ, seek from 1800 0/20.
- Builder run straight on the full dist's JP folder gives the same noise_beta sha1 as master; no new quiet import-test.
- Not done: the preview is not run through the level-audio gains (room_gain), so it can be louder than in play.

### betaTitle: beta title screen (2026-11-02)
- Loader: TITLE.BIN (0x8006C8A8) 8006D58C(i) reads TITTIM.BIN pack i through 800115A8, loc word 0x80058CD8, table
  0x8007E688 (file 0x11DE0): retail packs 0 / 32 / 134 / 210; the demo's TITLE.BIN table (file 0xFB34) 0 / 32 / 141 (no
  pack 2: retail's pack 2 is the Capcom still TIM, loaded to 0x800F8000 and uploaded by 8006FC54). Packs 0 and 1 go to
  0x80138000; a pack = [n][n offsets] + LZSS entries (each a TIM); 8006F9B4(first, count) uploads them.
- Uploaded pack 1 entries: 1-3 (8007A2DC, 8006E1C0 loop), 6-8 (8007AF10, 800715E8), 1-2 (80073390); pack 0: 0-2. Pack 1
  entries 5 and 9 are never uploaded, and retail's entry 9 already runs past the pack's 102 sectors (cut off).
- What differs (all pictures, same VRAM places / CLUTs): pack 1 entry 2 = the menu-word sheet (VRAM 704,256 8bpp):
  copyright lines (C) 1999 (retail 2000), and its bottom row says INFORMATION (a demo-only menu) where retail has PRESS
  START BUTTON; entries 3 / 5 = the logo (448,0), only the (R) mark differs (77 px); entries 7-9 and pack 0 = fonts with
  the demo's glyphs in another order (would garble retail text) -> kept retail.
- Built (gs_betafiles.py title): pack 1 = retail's own compressed entries, entry 2 = demo rows 0-229 + retail rows 230-255
  (row-level composite: INFERRED choice, so retail's PRESS START BUTTON stays), entries 3 and 5 = the demo's own bytes.
  Entry 2 is re-encoded by lzss_encode (optimal parse + the decoder's zero prefix: the composite 9845 bytes; retail's
  own sheet comes out 9850 against Capcom's 10048); entries 0-8 end 565 bytes later, still inside retail's 102 sectors; only the unused
  entry 9 loses its tail. Every entry 0-8 is decoded back in the builder. Out: tittim_beta.bin 208896 bytes sha1
  95c587b7..., json b617d245... {starts [0,0,102,102], swap [1]}.
- VT def betaTitle {tab 0x8007E688, n 3, V 440000, loc 0x80058CD8}: the new loc field makes vtSwap take only calls for
  that file (TITLE, TEST, DEBUG, TYPEW... share 0x8006C8A8, so a table address alone is not proof).
- English mode (gvmtitleen.js) does not paint over 704,256 or the logo, so the change shows in both languages.
- Check (headless, tools/vm/workerrun.js + scratch PRE: models served from the viewer, fmvDone answered, VRAM dumped at
  25 s on the title): off = menu sheet and logo equal retail's decoded pictures; on = sheet equal to the composite (21
  rows differ, the copyright lines), logo equal to the demo's. Picture: shots/20261101/beta/betaTitle_sheets_off_on.png.
  Stamp 1794800401 (master + both dists). Manifest 54 files.

### Full beta ROOMENV (walls, sight, zones) and beta enemy models: NOT restored (2026-11-02)
- Walls: ROOMENV header +0x04 list A (stride 0x10) is the collision for the player too (8007D290 mode 0 = walls only,
  VIEWER.md "Mover") and for actors and sight (800F8AE8). Of the 15 betaRooms rooms, list A differs in 0/0, 0/4, 7/3, 8/1,
  8/2, 9/0, 9/2, 9/3 (re-demo/tools/rooms.py record + roomenv.walls); list B (sight) also in 7/3, 9/0.
- But the beta backgrounds have the SAME geometry where the walls moved: xz corner sets of ROOM_<s>_DEMO_* vs retail
  ROOM_*: 0/0 375 equal, 0 retail-only, 2 demo-only; 8/1 501/0/0; 8/2 273/0/0; 7/3 393/9/10; 9/3 442/4/5. 0/0's demo
  walls sit 160-480 units off the same visible walls (inner wall z 1248 vs retail 1728, east x 2624 vs 2464). So the
  demo list is an earlier collision fit that retail corrected against unchanged geometry: serving it would make the
  player walk into or stop short of visible walls. Kept retail; not beta content, a bug fix.
- Zones (header +0x10): differ too (0/0 has three examine zones at z 4112 where retail has one at 3824, door zones
  moved), but zones start STAGPROG script entries by number and retail's scripts are not the demo's (see betaLayout
  "Why not the whole demo record"). Not restorable without the beta stage code (research/BETA_CODE_RELINK.md track).
  Spawn list 1 is already served by betaLayout.
- Enemy models: demo OBJ 00/01/02/04/05/06 = retail TIMs, pools and mesh corners; their HMDs differ only structurally
  (+288/336 bytes), 04 is the demo's UV-bug copy of 06, 0B-0E byte-identical. Their animation blocks have 6 extra clips
  inserted at 21 (nothing requests them in retail and they would shift retail clip numbers). Nothing to serve.

### Orphan event models and beta Hypnos: viewer-only (2026-11-01)
- Orphan event models (EV_017 beta Ark, EV_026 Lott, EV_05C Vincent lying, EV_06E/074 Ark sets, EV_12E/131 families):
  no spawn group in any build loads their types and no script names them; every one is in the viewer's model list.
  EV_026 is byte for byte 2/12's EV_032 except clip 7, which five other Lott models share. A game-mode slot would be
  invented in full, so no option.
- Beta Hypnos (OBJ.DAT 0x1F-0x21): the final phase-3 mesh and texture (607 faces identical to EV 0x192) with an older
  18-clip set. The demo never had the fight (its STAGPROG 17 is a stub), and the final AI requests clips the beta set
  lacks (E20 up to 19, E21 21 and 23), so playing it would need an invented clip map. Viewer: OBJ_1F / 20 / 21.

### Capcom logo after the ending: NOT beta content, option removed (2026-11-01)
- The "225 frames after MOV_4's count" were the viewer's old extraction reading on into M/CAPCOM30.STR (the logo the title
  plays at power-on); pipeline/gs_movies.py already says so. ENDING.STR is 1889 frames (dist data\fmv\MOV_4.mp4 measured
  1889; master re-tyrant/viewer/fmv/MOV_4.mp4 is still the old 2114-frame file, harmless since the page stops at the
  table count). The option betaLogo was added and then removed from master and both dists the same day (stamps 1793960110).

### betaAlarm: the cut 0/2 alarm (2026-11-01; option betaAlarm "Beta content: 0/2 alarm", default OFF)
- First written up as "not restored, no trigger"; restored the same day on the user's request with an INFERRED starter.
- Why that starter: entry 3 sets progress flag 35, and flag 35 is the target of 0/2's three type-4 zones with id 3
  (x 3656 / 4088 / 4504, z -10216) = door record 3, the wide door to 0/5 (door 7, trigger 9). The door handler 8008E220
  runs a door only when its target flag is set; nothing in retail sets 35, so that door never opens in retail (the
  scenario reaches 0/5 by another way and only comes back through door 9). Zone id 3 = entry 3 is also the zone
  starter's own rule (8008E1AC: entry = zone +2). So: walking into one of those zones while flag 35 is clear runs
  8008DB3C(0, 3) instead of the do-nothing 8008E220 (the zone loop 8007A198 calls it once per walk-in, latch 0x800A1AD0;
  the zone loop only runs while the player moves, and the zone wants the player facing 2048). Everything after is the
  game's: hooks 3/1/2 (object 2 one-shot, rumble, battle music, bell sound 6/5, up to four actors near the door sent to
  0x800F1E70 and woken), flag 35, then the door works.
- Headless (re-tyrant/tools/vm/alcheck.js: put at (4088, -11300), face 2048, walk up 60 frames): on: 8008E220 at f38,
  hook 3 f218, hook 1 f220, hook 2 f487, flag 35 set; AGAIN=650: second walk-in f658 -> room 0/5 at f1051. Off == none
  RAM FNV 34e1b0f8 after 800 frames. In retail no actor stands in hook 2's region, so nobody is moved (with betaLayout
  not checked).
- Pane 2026-11-02 (master viewer on its own server :8802, own tab, closed after; dev/pane.js helpers; shots GunSurvivor-App/shots/20261101/beta/betaAlarm_0-2_*): fpsStage(0, 2), walk up from (4088, -11300) facing
  2048: zone 4 latched, door camera -> stairwell camera with a figure coming up -> three zombies at the player by the
  door; flag 35 set ~470 frames after the walk-in; control stays with the player (st 0).
- Deployed master + both dists by hunks (GunSurvivor-App/tools/beta_patch/patch_al.py), stamps 1793960120.

## Gameplay recorder (2026-11-01; NOT THE GAME; full write-up re-tyrant/VIEWER.md "Gameplay recorder")
Play, press F8 (or F10 > Gameplay recorder > record gameplay): the game restarts once from that exact moment (~1 s) and
everything is recorded as inputs (not video). F8 again stops and saves. Claude can then replay it bit-exact, jump to any
room the recording entered (keyframe + fast forward) and film it (REC_API.film -> re-tyrant/captures via vidrec.js,
viewer only: the app has no /captures route).
- Files: data\saves\rec_<date-time>_pNN.gsrec + data\saves\rec_index.json (flat names, PUT /saves; no server.c change,
  no new build folder). ~0.7 MB a minute plus ~1.4 MB per keyframe (room entries, at least one a minute); a new part
  before 44 MB (server limit 64 MB). A load (F9), restart or title while recording goes on as the next part.
- F10 rows: record gameplay (F8) / status / recording / start at (beginning or a room entry) / replay it. A replay ends
  with "the game is yours"; F8 during a replay hands over at once.
- Deployed into both dists' web\ (personal 20261022-0756, full 20261025-1833): new gvmrec.js, gvmrec_w.js; gvmspu.js
  and gvmworker.js patched with anchored hooks (re-tyrant/tools/vm/hookrec.py <web dir> <stamp>, idempotent); play.html gets the gvmrec.js tag
  before settings.js; gamevm.js worker stamp bumped (another agent bumped it again to 1793920101 afterwards; hooks kept).
- Tests set OTS_NOSAVE: then recordings go to IndexedDB instead of data\saves. Not tested inside the app itself (that
  would write data\saves); tested in the viewer on 8766 with the same files.

## Grey ceilings (option ceilGrey, 2026-11-01)
User: "make blue ceilings the same grey as the textured ceiling... keep the ceiling light". Room in the screenshot: 12/1 =
ROOM_C_056 (Licker corridor, read from GVM.sr / cur.d.id in the seed tab).
- Cause: the disc's own data, not our renderer. All 997 faces of C_056 are textured; the ceiling (y -3000) is grey tile 4
  (CLUT 336,482: grey ramp) between light pools on tile 36, whose CLUT 384,482 (ROOM_C_056.clut.json row 482 = the game's
  VRAM) is a teal ramp G = B = R + 8 (0/8/8 .. 72/80/80). Pool rim draws (0,6,6), the grey tile next to it (10..16 grey).
  In game mode the atlas is the live VRAM (gvmVram), so the teal is what the game draws.
- Fix (viewer option, default on, F10 Lighting and effects "grey ceilings"): re-tyrant/viewer/ceilgrey.js greys the pool
  texels in the atlas (cgPlan/cgPaint, cgApply after loadCat and after every gvmVram write). Target = the adjacent grey
  ceiling faces as drawn (texel luma x vertex colour/128); teal texel luma maps [Lmin..Lmax] -> [target x 128/V .. Lmax],
  so the rim draws the neighbour's grey and the lamp centre keeps its brightness. Lamp texels (white/grey) and the
  subtractive tile 20 glow are untouched; the additive pool copy at the lamp (faces 993-996, same texels) is greyed too.
  Off restores the saved texels.
- Rooms: data sweep over 211 room models -> only ROOM_C_056 (24 faces: 20 opaque + 4 additive, 16210 texels, T 9.8,
  V 0.71). Rejected with reasons (cgPlan.why): lamp tubes/panels with bright blue-white texels (2F9, C_000, B_0DC,
  10_344, C_269: L1 150-242), B_19B (teal panel whose texels are 15% shared with its bevels -> came out patchy),
  11_000 trims (rim 56 vs 35), ~30 rooms whose whole ceiling is blue-tinted with no grey ceiling beside it.
- Numbers (CPU render re-tyrant/tools/ceilmap.js, same camera, line across the seam): before rim 0/6/6 -> grey 16/16/16
  (step R16 G10 B10, hue spread 6); after 10/10/10 -> 16/16/16 (step 6, hue spread 0). Lamp core 181/181/181 both.
  Shots: GunSurvivor-App\shots\20261101\ceilings\12-1_C056_a_* (corridor), 12-1_C056_up_* (looking up), *_compare_x3.png.
- Deployed: master + both dists (ceilgrey.js new; hunks in catalog_view.js, gamevm.js, settings.js, html checkbox +
  script tag; stamps 1793960101). Not yet seen in the live page (the user was playing; the tab needs a fresh load).

## Subtitles (2026-11-01; one subtitle per line; full write-up re-tyrant/VIEWER.md "Subtitles: one source per line")
Duplicates found (all three places: master viewer, personal dist, full dist):
- MOV_0..6: the imported JP disc movies have the Japanese lines BURNED IN, and fmv/subs.json drew English over them -> two subtitles.
- MOV_1..6: fmvSubs (fmv/subs.json, z61) AND msgEditMovie (scene edit copy, z62) both drew the same English lines -> two English copies.
- Viewer scene playback (events.js): same double as above.
- In-engine scenes (7/4, 7/0 e3, 10/4, 11/6, 13/x, 14/x, 16/6, 17/x...): already single (gvmMsg draws edit copy OR msgSub, worker msgHide hides JP glyphs). subscan.js (headless, all 25 edit scenes): 23 scanned, 0 frames with a caption that matches no room message (11/4 e4, 12/0 e4, 2/13 e15 have no caption frames); 2 not scannable headless: 17/2 e3 (VM "unaligned lw") and 7/4 e1 ("access outside RAM", arrive fails) - 7/4 was checked in the pane in all three places instead. 17/2 e3 unchecked.
Rule: English line drawn over a movie -> play the clean EU movie (fmv_eu/MOV_n.mp4); no English -> the game's JP movie (fmv/). fmv/subs.json wins over the edit copy inside a movie (edit copy still drives the clock). No fmv_eu file -> JP movie (burned-in Japanese stays; never hidden).
EU movies measured: same frames/length/audio as JP (audio correlation 1.0), no text; MOV_7/8 byte-identical.
Changed: gamevm.js (fmvPick/fmvEnglish, dataset.fmvSubs), gvmmsg.js (msgEditMovie defers), events.js (viewer); stamps ?v=1793950001 in index.html + both play.html. fmv_eu/ in viewer and both dists' data\. MOV_0.ass +2 cry lines (37.60 "Aaargh!", 69.13 "Ugh...") -> subs.json regenerated, copied to both dists.
Import: import/steps.txt (master + personal dist + full dist 1833) gets "[EU] movies without burned-in text" (gs_movies.py %EU% -> %DATA%\fmv_eu). Full build: make_dist.py keeps exactly this one [EU] line (FULL_EU_STEPS, asserted), so the launcher now offers the EU disc in the full build too; launcher.c eu_offer words it by build: steps with a "[no EU] " line (personal/shareable) = text + fonts + movies, none (full) = movies only. Without the EU disc the full build keeps the burned-in JP text (fallback, by rule). fmv_eu is never shipped: stage_web copies code only, the package guard now also refuses *.mp4; SHIPPED_CAPCOM_ASSETS.md (make_dist template + dist 1833 copy) lists the step under "Converted at import" as optional, EU disc. App exe rebuilt (app/build.sh, MSYS2 ucrt64) and copied into the full dist only (the personal dist keeps its older exe: its steps have [no EU], old wording is still right).
Test 2026-11-01 23:09 (full dist 1833, PowerShell Start-Process, BelowNormal): /import-test JP .bin /eu EU .bin on the already-imported tree (hand-copied fmv_eu moved away first) = exit 0 in 48 s, only the new step ran (all other marks present; [DEMO] skipped, no disc); data\fmv_eu MOV_0..9 byte-identical (md5) to the hand copy, + CAPCOM30.mp4 (unused: fmvPick keeps fmv/ for it). Not run: a fresh empty-data full import with /eu (~40-60 min); the step itself is the same command as the master's.
Shots: shots/20261101/subs/ (before/after for viewer, personal, full: MOV_0, MOV_1, 7/4, 7/0 e3).

## Room hole fills (option roomFill "fill room holes", default on, 2026-11-02; NOT THE GAME; write-up re-tyrant/VIEWER.md "Room hole fills")
7/0 brick wall gap above the plaster wall (x -3000, z -4000..5000, y -6300..-3300) is missing in the disc's HMD (943 raw
triangles = 943 exported). Filled with 3 of our quads on the game's brick tile/texels, welded, colours interpolated;
user approved the look ("filled wall ok"). Data: web/mods/roomfill/ (index.json + ROOM_7_0E2.json, geometry + tile/uv refs
only, no Capcom pixels). Code: roomfill.js (new, loads before catalog_view.js), catalog_view.js loadCat hunks, settings.js
row (Picture group) + WHY, play.html checkbox. Stamps ?v=1794000001 (roomfill, catalog_view, settings). Both dists
patched by hunks (0756-personal, 1833-full). New holes: tools/roomfill.js wall <ROOM> <leftFace> <rightFace>.

## Screen modes, resolution arrows, Alt+Enter (2026-11-02)
User: "Alt + Enter for Fullscreen toggle ... always start the build in borderless window mode ... resolution left and right
arrows ... range is 720p to 4K", then "add screen mode: windowed, borderless, fullscreen".
- Reading of the modes in this host (Edge --app, Chromium: there is no exclusive full screen):
  - windowed = a normal framed window. Its page area is the F10 resolution, shrunk to fit the monitor's work area when it is
    larger (same shape), and centred. Measured: 1280x720 -> page exactly 1280x720 (window 1296x759); 3840x2160 on the 1080p
    screen -> page 1797x1011, window 1813x1050.
  - borderless (default) = Chromium's own frameless window over the whole monitor (its F11 state). Measured: style
    160B0000, rect = monitor 0,0 1920x1080, page 1920x1080, no title bar (PrintWindow capture).
  - fullscreen = the page's Fullscreen API with keyboard lock on Esc (Esc still opens F10; hold Esc to leave). Under it
    the window stays in the last other mode, so leaving full screen returns there. It needs a click or key, so a saved
    fullscreen is entered on the first click or key (the start screen's click).
  Not usable: stripping the frame styles (Chromium still draws its 30 px caption in the client area), or oversizing plus
  SetWindowRgn (height capped at 1100).
- app\screen.c: GET/POST /app/screen?mode=&last=&w=&h=&pw=&ph=. Borderless <-> windowed is
  PostMessage(WM_COMMAND, 34030 = IDC_FULLSCREEN), read back as !(style & WS_CAPTION). pw/ph = the page size in device px;
  frame + caption = window rect - page. State in data\screen.txt "mode last w h iw ih". At start Edge gets
  --start-fullscreen for borderless, and for fullscreen whose last mode is borderless. /fullscreen is kept.
- app.js (master web\app.js; block before the F10 Game group): #viewRes options replaced by 1280x720, 1600x900, 1920x1080,
  2560x1440, 3200x1800, 3840x2160. Default = the largest size within the screen's own pixels. A saved viewRes outside the
  list (e.g. "window (native)" or 8K) falls back to it. The hidden select #appScreen holds the mode. Alt+Enter (and
  NumpadEnter) = fullscreen <-> the last other mode, eaten in capture before the game and settings.js (keyup too).
  Resolution keeps ONE meaning, the render resolution (viewer.js viewRes: black bars where the shape differs). In
  windowed mode it also sizes the window.
- settings.js (viewer master, shared): Picture rows "screen mode" (appScreen, app only) + "resolution". Rows whose control
  has data-wrap step round past both ends and draw the title menu's green arrow (6x9 texels cut from the native title
  capture tools/vm/titleen/t1/m0.png at 221,141, a data URI at 2x; the left one is flipped, as the game draws it).
  Clicking an arrow steps; left/right, A/D and d-pad step. smDraw exported.
- Tested: test copy (scratchpad lt-scr, own profile, data junctions) with the new exe: default start borderless, POST
  windowed/borderless round trips, saved windowed start, saved fullscreen+borderless start, quit. srvtest tab: rows,
  wrap (4K -> 720p, 720p -> 4K), drawing buffer = the resolution at every step (1280x720 ... 3840x2160), Alt+Enter
  toggles and the game listener never saw the Enter, an external full-screen exit returns the row to the last mode.
  The Fullscreen API ran stubbed in the tab, so a real requestFullscreen was not run. Real key presses into the Edge
  window were not tested either: that would take focus from the user's game.
- Dists: both got the exe (old one kept as Gun Survivor.exe.old-20261102-0235) and hunks in settings.js / app.js;
  play.html stamps app.js / settings.js ?v=1794200001.
- Double Esc = quit (user 2026-11-02, "also make double Esc press a quit"), app.js block before the "Esc arrives as a lost
  lock" listener, so it runs before the app's own Esc handler and settings.js. Rules:
  - A second Esc press within 400 ms (ESC2_MS) of one made while no menu was open runs quit() (POST /app/quit, as F10 > quit).
  - That second press is eaten on key down and key up, so neither the game nor settings.js sees it.
  - The first press works as before (opens F10, paused), and the window closes over it.
  - Presses inside an open menu never arm it, so Esc Esc to back out of F10 is safe.
  - Repeats of a held Esc (leaving fullscreen) do not count.
  - A lost pointer lock counts as the first press only while the window has focus.
  Tested in a srvtest tab with stubs (quit fetch, window.close):
  - 150 ms apart quit once, and the late listener never saw the second Esc.
  - 600 ms apart, the second Esc did F10's back as before.
  - Two quick Esc with F10 already open did not quit.
  - A held Esc (1 down + 6 repeats) did not quit.
  Lock-loss + Esc was NOT tested (needs a focused window with real pointer lock), and neither was the real launcher close
  (same path as F10 > quit). app.js stamp ?v=1794200002 in both dists.
- Report "double esc doesn't quit" on the title LOAD screen ("OK to quit loading? Yes / No"), 2026-11-02:
  - Cause, most likely: the user's page was older than the hunk. data\screen.txt (written by the page when it loads)
    is 02:49:02; app.js with double Esc landed 02:49:11; the profile closed 02:51:27. So that run had the old app.js.
    The server sends no-store, so a restart picks up the new file.
  - The same code on that very screen (muted tab, real LOAD > no card > yes/no) quit on 150 and 300 ms pairs.
  - Changes anyway:
    - Only F10 (SM) and F6/F9 (SV) are exempt now. The level list and cheats no longer block the arm (user: "only our own
      overlays (F10, F6/F9) are exempt").
    - An Esc key down within 40 ms of a lost lock is taken as the same press and eaten, so a single Esc can never quit
      if Edge ever delivers both.
- Space = confirm on the title LOAD screen (state 0xF, all its pages: yes / no, the card messages, slot and file lists)
  (user 2026-11-02, "spacebar support as confirming button"):
  - app.js counts fps.taps.space, only while GVM title === 2 and tst === 0xF and none of our menus is open. Elsewhere
    Space is left alone (main menu tested: no tap counted).
  - gvmworker.js titleOptLoad presses the confirm bit after the button-config remap (cfg 1 ? X : CIRCLE, as tZone's
    OK). It waits until the page has settled (fade 0x7FB54 == 0x80, same sub-state, 0x803F8 != 0).
  - Measured in the muted tab:
    - Space on "not inserted" goes to yes / no.
    - Space on No goes back to "not inserted".
    - A (Left) then Space on Yes goes back to the title menu (tst 15 -> 10).
  - Stamps: app.js ?v=1794200003; gvmworker.js ?v=1794200202 (gamevm.js, sound.js); play.html / index.html
    gamevm ?v=1794200202 and sound ?v=1794100002.

## Saves without limit, exit save, virtual memory cards (2026-11-02; user request + "location name and walkthrough %" + "playtime")
Files:
- re-tyrant/viewer/savemenu.js (rewritten)
- re-tyrant/viewer/gvmsave_w.js (new, worker side)
- gvmworker.js hunks (scratchpad hunk_worker.py)
- mipsvm.js (card slot 2)
- web/appsave.js (new, app only) and web/app.js hunks
- app/server.c and app/launcher.c
- tools/mcd_check.py (independent card checker)
- build/stage_web.py (stages appsave.js)

### Savestates (F6 / F9)
- There are no slots. Every F6 adds a new entry: the first cell, NEW SAVE.
  - Picking an older entry overwrites it, after a question.
  - Del deletes, after a question. In the app it moves the files to data\saves\deleted\.
  - The list scrolls: PgUp, PgDn, Home, End.
- App storage: data\saves\st_YYYYMMDD-HHMMSS-mmm_<m|x>.gst / .jpg / .json.
  - The .json is written last, so a save without it is never listed.
  - Server routes: GET /app/saves (inlines every .json), DELETE /saves/st_<x>.
  - Old IndexedDB slots are copied to disk once and marked mig.
  - The plain viewer (no GS_APP) keeps IndexedDB, with any number of keys.
- Meta: {v:2, t, stage, room, rk, place, pct, pt, kind 'manual'|'exit', size, thumb}.
  - place = names.js mapNameOf (the pause map's names). Fallback: "stage s room r".
  - A cell shows the place, % · h:mm:ss, the date, and a yellow AUTO (EXIT) badge.
- Trap, symptom: the second test save had no picture.
  - Cause: Enter right after F6 can arrive before toBlob has made the JPEG.
  - Fix: write() now waits for the picture's promise.

### Play time and walkthrough % (gvmsave_w.js)
Both are stored in every savestate (ext.w.gs) and in the 'state' info.
- Play time is OUR counter, not the game's.
  - It counts the VBlanks the VM runs while the worker's `title` is 0 and the attract demo is not running.
  - It is shown as h:mm:ss at 59.94 VBlanks a second.
  - Why not the game's: 0x80063BE4 is a per-pass frame counter (+120 over 120 frames, measured). But every TEST.BIN
    start zeroes it (8006E530: new game, card load, continue, save-screen exit), so it is never a total.
  - Other stat words: BD8 shots, BDC hits, BE0 kills. The totals BF0/BF4/BF8 are added at game over.
- Walkthrough % = ended ? 100 : floor(99 * rank / (N - 1)).
  - N = 121: the rooms in game order, 7/4 ... 17/2 (models/scenario.json `order`).
  - rank = the furthest index reached in play. It is counted only when playHit is set and no door transition is running
    (0xB403C == 0).
  - ended = the request byte 0x8006358C reached 3 (STAFF) or 4 (SCORE).
  - A new game or a card load resets pt, rank and ended. Detected as: 0x80063BE4 drops while 0x80063584 is 0 or 2.
  - Result: 0% at a new game (7/4 is index 0), 100% from the staff roll on.
- Measured in a muted tab (personal dist on the scratch server serve_app.py, recomp slot 1 -> 7/0):
  - A save showed rank 1, pct 0, place "Street Area", pt 1013.
  - The exit save had pt 3874. Loaded from the start screen, it showed pt 4007 a few seconds later, so the time
    carries across a load.
  - 100% at the ending was not played through: only the formula is checked.

### Exit save (appsave.js gsQuit + beforeunload; worker gsExit)
- F10 > quit and double Esc: app.js quit() calls gsQuit(quitRaw).
  - The worker writes the savestate, the picture and the meta, meta last. Then the page quits.
  - The page waits at most 5 s. The worker waits out a movie, a loading line or a room load for up to 3 s.
  - Measured: 1055 ms from quit to done (1.5 MB state).
- Close button, Alt+F4, taskbar: beforeunload.
  - The page asks for the leave-page dialog. That is the only way to keep the page alive.
  - The WORKER saves while the dialog holds the main thread, then POSTs /app/quit?now=1.
  - The launcher closes Edge 200 ms later.
  - launcher.c profile_clean rewrites Preferences exit_type Crashed -> Normal before the next start, and Edge gets
    --hide-crash-restore-bubble.
  - Untested in the real Edge window: the test would put a window on the user's screen.
  - Limit: if the player clicks Leave within about a second, the page dies before the save is written. The .json is
    written last, so a half save is never listed.
- Windows shutdown or logoff:
  - The launcher's hidden window gets WM_QUERYENDSESSION and holds the session (ShutdownBlockReasonCreate, 8 s at most).
  - GET /app/wait (a 20 s long poll) then answers {"exit":1}, and the page quits as F10 > quit does.
  - Untested with a real logoff.
- No exit save is made on the title, in the demo, or with no game running (gstWhyNot).
- The start screen shows "Enter: continue where you quit (place, %, time, date)". Enter or a click loads it.

### Virtual memory cards (appsave.js + gvmsave_w.js + mipsvm.js)
- Files: data\memcards\Memcard_YYYY-MM-DD_HHMM_<n>.mcd, raw 128 KiB PS1 images, shown as "Memcard YYYY-MM-DD HH:MM #n".
  slots.json = {on, p: [port 1, port 2]}.
- "Memory card always inserted": F10 > Memory card, default on (appMcOn).
  - At every worker start, port 1 gets the card it held last, else the newest card, else a new formatted one.
  - Off = no card at the next start.
- The game uses both ports: TITLE.BIN holds "bu00:" and "bu10:". mipsvm.js now answers port 2 too (vm.mcd2 / mcdFlag2).
- Writes:
  - After the game's last sector write and 15 quiet passes, the worker posts the image.
  - The page PUTs it whole (.tmp + replace).
  - Each save on the card is also exported as a single-save .mcs: data\memcards\export\<card>__<save>.mcs.
  - The page's .mcs of a real game save is byte-identical to the one tools/mcd_check.py --mcs makes.
- A swap is a real swap:
  - The old card comes out, the slot stays empty for 20 passes, then the new card goes in with flag 0x08.
  - It is refused while the game is writing (gsCardQuery busy).
  - It counts game passes, so it finishes after the menu closes and play resumes.
- Card full -> the next card:
  - When: the game asks for the save screen (request byte 0x8006358C turns 2, in TEST.BIN, before TITLE mode 2 loads
    the card UI), or TITLE state 0x8007FAF4 turns 0x11.
  - At that moment a card with 0 free directory frames is replaced by a formatted blank card (gsCardNew).
  - The page names it as the next iteration (n = highest + 1), writes it, and makes it port 1's card.
  - So the game's own save screen reads a fresh card, and its "card full" message never comes up. The full card is
    kept as it was.
  - Measured in the tab: a 15/15 card in port 1, then a poke of request = 2. gsCardNew came 2.2 s later, and
    "Memcard ... #3" was named and in slots.json.
- F4 = the card menu (also F10 > Memory card > memory cards):
  - lists every card: name, file, time written, blocks used / 15, save titles (SJIS -> NFKC);
  - keys: Enter or 1 = into port 1, 2 = into port 2, X / Shift+X = eject port 1 / port 2, and a NEW CARD row;
  - one operation at a time; the game is paused while the menu is open.
- Full card -> game save -> load back, VM harness (scratchpad mc/mc2.js f1.json, l3.json; through vmlock):
  - f1: a 15/15 card in port 1, the game's own save screen opened. gsCardNew came at frame 202, before the card UI
    read the card. The game saved onto the fresh card (66 sector writes, gsCardData at frames 522 and 623).
  - mcd_check on that card: OK, one save BISLPS-02553-00 "BIOHAZARD GUN SURVIVOR 01", 1 block, 14 frames free.
  - l3: the same card in port 1 at a cold title start. LOAD GAME > "Now checking" > the list shows 01 (GUN, Hit 0%,
    Kill 0). Circle on 01 loads it: mode 2, stage 7/4, play screen. Our play time then counts from 0 again
    (a card load resets pt by design; 1502 VBlanks later = 25 s).
  - Harness trap: circle pressed during "Now checking" is dropped, and the cursor starts on 01, not on EXIT.
    A "down" there moves to 02, "There is no data to load".
- Checks with tools/mcd_check.py (written from psx-spx, not from our JS): every card the page made, blank or written by
  the game, is OK.
  - Frame 63 differs from frame 0 after the game formats a card. That is libcard _card_clear's write test, and
    hardware does the same.
  - No MemcardRex or DuckStation GUI is installed here. DuckStation's loader only checks the header.

### To a real PS1 card through a PS2 with FreeMcBoot
- A whole card:
  1. Copy the .mcd to a USB stick.
  2. In uLaunchELF, start Memory Card Annihilator v2.0a (MCA).
  3. Restore the image onto a real PS1 card in the PS2's slot.
  - MCA takes the raw 128 KiB image. .mcr and .mcd raw files are the same bytes: rename to what it lists.
- One save:
  - data\memcards\export\*.mcs is the 128-byte directory frame plus the blocks (MemcardRex / PSXGameEdit format).
  - Convert it with psv-save-converter to a .psv for the PS2's own browser.
  - Or import the .mcs into a card image with MemcardRex, then restore the image with MCA.
  - uLaunchELF's mcPaste copies PS1 saves between cards.

### Tests and stamps
- Test tools:
  - scratchpad serve_app.py: a Python copy of the routes. It writes to the scratch folder, mutes every page and drives
    rAF by timer.
  - srvtest2.exe: the real server.c, headless. PUT / GET / list cards, PUT / list / DELETE saves, and /app/wait (20.0 s,
    {"exit":0}) all answered as expected.
  - Launcher: the new exe runs `/demo-check` quietly on a scratch copy (no window).
- Stamps in the dists:
  - play.html: app.js, appsave.js, savemenu.js, gamevm.js ?v=1794500001.
  - gamevm.js -> gvmworker.js ?v=1794500001.
  - the worker -> mipsvm.js, gvmsave_w.js ?v=1794300001.
- Stamps in master: index.html savemenu.js ?v=1794500001; gamevm.js -> gvmworker.js ?v=1794500002.
- Exe: app\Gun Survivor.exe, 962624 bytes, rebuilt 04:17, in both dists.

## Native rendering (option gvmNative "native rendering (skip PS1 drawing)", default off, 2026-11-02; NOT THE GAME, speed only)

Master: re-tyrant/viewer/gvmworker.js block "NOT THE GAME, speed only: native rendering" (NR, nrHooks), start
m.nativeRender, msg {type:'nativeRender', on, force, get}; gamevm.js start param + checkbox, settings.js row, index.html.
What it skips (HD renderer on = game mode, fpsIn set, and not a full-picture pass fx.full): the libgs HMD polygon drivers
called through GsSortUnit (80033B6C) from the actor draw loop (call site ra 8006DA20), its second list (8006DB60) and
the room draw (8006DE68). Hook on the driver entry: emulate the driver tail (scratch[0] = h+4, v0 = h+8) and return.
Skipped whole: actor drivers 8003F57C / 8003ECC4, room 0x24xxxx drivers 80049DF8 / 800489D4. Room drivers 80047014 /
80044AC4 / 800427EC / 80040DFC hold the floor test (player 0x800A8A64 + 0x800AF87A, actor rows 0x800AB824): skipped
whole when no floor test is armed, else run with every polygon's back-face branch forced to the next-polygon tail (the
floor test is before the transform). Kept: the HMD animation sequencer 8007EC74 (game logic: why skipping GsSortUnit
itself diverged earlier, VIEWER.md), 8002EDDC, 8003038C, the effect models (8009F5EC), GsGetLw/GsGetLws, every 2D/HUD/
menu/effect packet, and every full-picture pass (menus, doors, death, title) draws as the game does.
Off: no hook is installed (nrHooks returns before touching vm.hooks).

Measured (scratchpad nr/ harness = b38bench + per-frame 256-byte block hashes of RAM, scratchpad, GTE; JIT on, VM-cycle VBlanks):
- 0/0 idle, 300 frames after 300 warm: off 2.000 VB/frame, on 2.000; 581 driver calls skipped a frame.
  Instructions in the GsSortUnit drivers off: 269k a frame (tally), of which 254k are now skipped.
- RAM ranges that differ on vs off in 0/0 (all 300 frames unless said), and why - none is game state:
  - 80008F00-800090FF kernel IRQ register save area (the interrupt lands at other instructions);
  - 8005A95C VSync's hretrace stamp; 80062218 libgpu timeout (VSync + 0xF0); 8006C7B0 pad SIO TMR_SYSCLOCK stamp
    (66 frames): timer reads, the CPU spends fewer cycles a frame;
  - 8005B8A4-8005B8FF the IRQ-callback stack (sp 8005B8B4..E4: VSync, libgpu 80036xxx-80038xxx, sound 80021xxx frames);
  - 80065716 (4 frames) a sound-driver copy of a voice's SPU envelope level (80021C0C, from the IRQ-callback stack):
    the SPU is sampled at another cycle;
  - 80066398 libgs packet pointer; 800AB948-800ABCD3 / 800AD948-800ADCD3 and 800B0108-800B0443 / 800B2108-800B2443
    the double-buffered OT arrays; 800C0AC0-800C991B / 800D81C0-800E105B the two packet buffers;
  - 801FF810-801FF963 dead main stack below the draw; 801FFF88 / 801FFFB0 / 801FFFD0 VSync / libgpu locals (timer reads);
  - scratchpad (the drivers' work area) and GTE data registers, every frame.


## Packed model files, GSZ1 (2026-11-02; user: "go ahead with indexed textures")
Lossless: every packed file decodes to the exact original bytes, so the atlas writers (palette animation, vramops/clut,
glass texel matching, fxClutInk, roomfill, the roomopt mod) see the same pixels as before.
- **Packer** `pipeline/gs_compact.py` (staged into `pipeline\re-tyrant`): `gs_compact.py <data folder> [...] [--manifest f]`.
  Packs `models\*.bin` that have a `.json` (atlas = the first `atlas.w*h*4` bytes, or `atlas.packed.S^2*4` for
  mods\roomopt), `*.eul.bin / *.rev.bin / *_bake.bin`, `models\maps\*.bin`, `models\*.clut.json`, `mods\roomopt\*.bin`.
  Never packs `models\demo\*` and `conffile*` (gvmworker.js reads them with sync XHR) or any other .json (pipeline
  scripts json.load them later). Each file: pack, decode, compare with the original, write temp, decode the temp again,
  replace. `--check <folder> [manifest]` decodes every GSZ1 file (crc32, + the original's sha1 from the manifest);
  `--unpack <in> <out>` gives a tool the raw file. Re-running is a no-op ("already").
- **Format** (docstring of gs_compact.py): magic `89 'GSZ' 0D 0A 1A 0A`, version 1, raw length, crc32, segment table.
  Kinds: 0 stored, 1 deflate, 2 deflate of 4-byte-shuffled data (clip floats), 3 palette + u8 index (<= 256 colours),
  4 palette + u16 index. Palette-animation rooms (json `texanim`) try the whole file as RGBA too (the states are tiles).
- **Loader** `re-tyrant/viewer/gsz.js`, the first script of index.html / play.html: wraps `window.fetch`; a models/ or
  mods/ `.bin` / `.clut.json` that starts with the magic is expanded (DecompressionStream('deflate')) and returned as a
  new Response; everything else passes through, so raw imports keep working. `GSZ` = counters; `GSZ.verify = true` also
  checks the crc32 (~70 ms on a big room). Workers are not wrapped (they read no packed file).
- **Import**: two last steps in `import/steps.txt`: "packing the model files (lossless)" and "[DEMO] packing the demo
  disc's room models" (the demo disc added later runs only [DEMO] steps). Every earlier step reads raw files (VR body reads
  EV_01A's atlas, mod_roomopt reads the ROOM atlases); make_dist.py keeps the gs_compact lines last after FULL_STEPS.
  Quiet test (build/run_steps_test.py on a scratch root, the full dist's python): 10 files 31.8 -> 3.3 MB, demo\ and
  conffile_en.bin and every .json untouched, --check 0 bad.
- **Converted** (2026-11-02): personal dist 0756 `data\models`, `data\mods\roomopt`, `web\models`: 1442 files,
  4492.8 MB -> 308.3 MB, 10 min 50 s at BelowNormal; --check: 1442/1442 equal to the original sha1 (manifest
  scratchpad gsz/personal_manifest.tsv). Folders: data\models 3550 -> 366 MB, data\mods 919 -> 54 MB, web\models
  184 -> 49 MB; the dist 6085 -> 1902 MB. By kind: ROOM .bin 1338 -> 91, STG*.bin 1488 -> 97, LOC 182 -> 12,
  DOOR 111 -> 5.7, OBJ 39 -> 14, EV 44 -> 9.5, clut.json 182 -> 43, eul/rev 37 -> 2.8, roomopt 887 -> 22, beta demo
  rooms 146 -> 10 MB.
- **Not converted**: the master `re-tyrant\viewer\models` (about 30 node/python dev tools read those bins directly:
  tools/vm/*.js, tools/glass, mod_roomopt*.py, roomfill.js, ...: convert only once they read through gs_compact.unpack),
  and the full dist 1833's own test import (raw; it loads through gsz.js unchanged). research/re2gore/tools/stumpcmp/
  svmodel.py reads the personal dist's models: it needs `gs_compact.unpack` now.
- **Verified in the page** (muted test server, viewer mode, room meshes only, camera from the bbox): ROOM_0_000 (0/0),
  ROOM_8_000 (8/0 glass), ROOM_8_04C, ROOM_2_261 (texanim), ROOM_C_1C2 (clut moves, 12/5), ROOM_7_DEMO_199 (beta),
  ROOM_8_000 + ROOM_0_000 with the roomopt mod: render hash, bin hash and texture hash identical raw vs packed;
  OBJ_00 / EV_01A / DOOR_00 renders identical. Load time (Python test server, busy machine, median of 3):
  fetch+decode ROOM_8_04C 203 ms vs raw 227 ms, LOC_5_05D-19C (133 MB raw) 1260 vs 1138 ms; loadCat 0/0 239 vs 233,
  8/1 345 vs 407 (noise is about +-20 %). Decode alone ~70 ms for a 4.7 M-texel room (Node).
- **Left**: clut.json is now the largest part (43 MB): its tiles carry base64 index strings, which deflate poorly;
  decoding the base64 into its own stream gave only -20 % on one room (not done). 4x ESRGAN pngs (mods/roomopt_up) are
  already PNG and not in the personal dist.
- Off = the unpatched worker: master gvmworker.js with the NR block and its 3 lines stripped vs the patched one with the
  option off, 0/0 300 frames: RAM, scratchpad and GTE identical in 300/300 frames.
- 8/0 at 1x (room clock factor forced to 1, idle): off 2.987 VB/frame (1.19M VM cycles a frame, 65 ms wall a frame in
  node), on 2.000 VB/frame (the VSync(2) cap; 1155 driver calls skipped a frame, 24 ms wall). Walking: off 2.767, on 2.000.
- Set-1 room drivers (2026-11-05; 0x800B3FD2 = 1: stages 1/5/6): 8004E084, 8004F580, 80051A20, 8005410C have the same
  tail (sw s8,0x80066398; v0 = h+8) and the floor test; added to NR_FLOOR as [entry, cull blez, next polygon]:
  [8004E084, 8004EC30, 8004EE30], [8004F580, 80050250, 80050678], [80051A20, 800526D8, 80052974], [8005410C, 80054E4C, 80055370]
  (each cull branch is `lw v0,24(sN); blez v0,<next polygon>` after the swc2 of the pipelined indices, as in set 0).
  Bench: b38bench.js NR=1 (nativeRender + nrForce), RAMDUMP=out.bin (RAM at the last frame), 300 warm + 300 frames at 1x:
  1/4 off 3.000 VB/frame (20 fps, 14.0 ms node wall) -> on 2.000 (11.3 ms); 998k driver calls skipped, no floor armed.
  5/0, 6/0, 1/0: off = on VB (2.000, 2.057, 2.000). RAM at frame 600 off vs on: only OT links (the OT arrays run longer
  in these stages: 800ABCF4-800AC0B7 / 800ADCF4-800AE0B7 / 800B0440-800B084F / 800B2440-800B284F, off = packet
  pointers, on = the empty chain) and dead stack 801FF738-801FF807; floors 0x800B507A / actor rows identical. The floor
  path ran: 5/0 601 floor runs, 9616 culls forced; 6/0 600, 6100.
  So 8/0 reaches the game's 30 fps at 1x with the option on, with no clock speed-up.
- 11/8 (the one stage-11 room that arms the floor test, STG11 800EF924): off 2.840 VB/frame at 1x, on 2.000.
- Floor test: armed only by stage modules STG5 / STG6 (every room) and STG11 room 8 (0x800B404C player, 0x800AF878 actor
  rows). Stages 1, 5 and 6 also set 0x800B3FD2 = 1, which selects the "set 1" room drivers (8004E084, 8004F580, 80051A20,
  8005410C) - not hooked, they run as the game (no room speed-up there yet; 5/0 and 6/0 already at 2.000 at 1x). So
  the forced-cull floor path runs in 11/8 only: 3 floor runs, 101 forced culls a frame. 11/8 walking A/B at an equal
  clock (factor 2 on both, so off also holds 2.000 VB/frame): GTE control identical, the floor outputs (0x800A8A64,
  0x800B5078-7C, 0x800B4EAC) identical in all 300 frames.
- Native rendering is independent of the room clock (CLOCK.room / the "Room speed-up" option): it never touches
  vblankEvery, only the draw hooks.


## HD item menu exact fonts + MS Mincho picture font (2026-11-02; user approved, DEPLOYED to both dists by tools/deploy_menufonts.py)
Sheet: shots/20261102/menutext/per_element_game_vs_hd.png (game pixels x3 | HD, with numbers); tools in re-tyrant/fonts_test/menutext.
- EU menu sprites found: CONPAU.BIN entry 13 (EU file offset 0x10000) = u32 count 54 + offsets, each an LZSS TIM
  (decoder lzs.py = SLPS 0x8001778C: u32 size, flag byte LSB first, 1 literal, 0 = LE word, dist w>>5, len (w&31)+3).
  Proven on JP: entry 48 == the 704,256 page upload byte for byte. eu_pages.py dumps all 54; e48 = page 0x1B with the
  English Use / Equip / Combine / Check / Cancel. Earlier "not on disc" was a raw-pattern search through compressed data.
- Labels = Arial Bold, fitted per letter: Item .117 File .101 Map .133 Exit .084 (labels_fit.json), Use .121 Equip .166
  Combine .130 (sx .77) Check .123 Cancel .141 (actions_fit.json; next best face .130-.236). gvmmenu.js MENUHD_LBL.
- List / description text: run-time HD trace of font_eu.png (gvmtrace.js); drawn back at 1x vs the game's ink 6-9 %
  of ink pixels per line (91/1265 overall); best system bitmap font misses 57 %. Fine: 1/55 px. Digits traced, not seen in a shot yet.
- MS Mincho picture font: models/fonts/mincho_atlas.png (2176x2448, 680 KB) + .json, 135 glyphs, built in the browser by
  fonts_test/menutext/mincho_build.html (serve the viewer root + that page; mincho_test.html = the residual check); gvmmincho.js draws from it only when no real MS Mincho (app.js sets
  MINCHO_STANDIN when Bitter took the name). Residual vs the real font: HD reader 720p 42.9 % px identical, 4.8 % >48/255,
  1080p 1.7 % >48; menu (JP lines, bold 12.5 with hinted advances stored) 92 % identical, 4 % >48. Edge antialiasing
  (atlas downscale vs hinted device raster); spacing exact. make_dist FULL_SHIP carries the atlas; the .ttf stays personal.
- Stamps: gvmtrace/gvmmincho/gvmmenu/gvmmsg 1794400201 (index.html), gvmfx 1794400201 (worker), gvmworker 1794720301 (gamevm).
- To deploy (after approval): hunks into both dists' play.html (gvmtrace + gvmmincho tags, stamps), copy gvmtrace.js,
  gvmmincho.js, mincho_atlas.*; gvmmenu/gvmfx/gvmmsg as hunks; app.js MINCHO_STANDIN hunk.
- Deployed 2026-11-02 (tools/deploy_menufonts.py, hunks; gvmmenu/gvmfx swapped only because both dists equalled the
  pre-change base). Personal app.js has no Bitter line, so no MINCHO_STANDIN hunk there (it ships the .ttf). Check from
  each dist's own web folder: personal HD menu = master 0 px different; full 2193 px (0.32 %) = COMBINE / SELECT /
  GUN CONDITION drawn from sprite rows because the full build has no GSCaps*.ttf (provenance rule), as before; the forced
  atlas (JP lines) render identical to master in both.
- 11/8 also differs in 0x800B7DF8-0x800B7E07 (from frame ~120): the 3D sound channel table (stride 8: actor, pan, angle;
  written by 80081AF4 after the 3D sound call 80012D38, read only by 80081D5C, which updates the volume and pan of 3
  channels). The channel index comes from the sound driver, whose voice state (80063400-80065EFF) runs on the VBlank
  IRQ and shifts with where the IRQ lands in the main loop. Sound bookkeeping, not game state.
- Dists: both patched by hunks (scratchpad nr/apply_nr.py: worker block + 3 lines, gamevm start param + checkbox,
  settings row, play.html checkbox; stamps gvmworker/gamevm/settings -> 1794700302). Headless on each dist's own
  web/: 8/0 at 1x off 3.000 VB/frame, on 2.000.
- Visual (personal dist, muted background tab, timer rAF, 1920x1080 WebGL canvas + the PS1 2D layer fpsFxU/fpsFx/fpsMsg
  320x240; shots/20261102/native/, *_cmp.png = off | on | diff x4 | 2D off | 2D on). Shots taken at the same game
  pass (GVM.frames); the page interpolates between passes by wall time (GVM.alpha), so moving things differ by a
  sub-frame:
  - 0/0 (r00f, pass 300): 3D 0.31% of pixels > 16 (the two zombies and their shadows, sub-frame), 2D layer 0.
  - 8/0 (r80f): 3D 8.00% (an edge outline over the whole room: the camera moves); control: two OFF shots 4 passes
    apart differ 8.78%. 2D layer 0.
  - item menu (menuf, Tab at pass 200, shot at 300): 3D 26 pixels, 2D 2 pixels.
  - cutscene 7/0 opening (cut70c, pass 420): 3D 0, 2D 0 (pixel-identical).
  - death (HP 0 + 0x800B7F6C = 3, 3 s later): 3D 0.03% (candle flame), 2D 0.
  - shadows: in the 0/0 / 8/0 shots (actor shadows and room shadow maps), no difference beyond the zombie sub-frame.
  Unequal-time shots (r00, r80, menu, cut70b) are kept too; their differences are zombies / camera / the ECG line /
  the subtitle 10 passes later, all timing.
- Open: the "set 1" room drivers (stages 1, 5, 6: 0x800B3FD2 = 1) are not skipped - no room speed-up there (those rooms
  measured at 2.000 already: 5/0, 6/0). With "engine JS ports" (gvmJsE, default off) the actor loop is the JS port and
  the actor skip keys on the call-site ra, so it may not trigger there (not measured).

## Options 2026-11-02: room speed-up, VSync, anisotropic filtering, post passes (stamp 1794710101)
- Room speed-up (F10 > Controls and play, default on, localStorage roomSpeed): gvmworker.js `roomSpeed` gates CLOCK.room in
  clockApply; live message 'roomSpeed' (recorded/replayed like 'cpu'); replays carry clk.rsp (gvmrec_w.js clkGet/clkPut,
  older files = on). Measured headless 8/0: on 29.5 / 28.6 game fps, off 20.1 / 20.3.
- VSync (F10 > Picture "VSync (restart)", app.js #appVsync): server.c GET/POST /app/vsync, datasync.txt ("0" = off),
  window_run adds --disable-gpu-vsync --disable-frame-rate-limit. rAF 60 -> ~600 fps (headless viewer); game stays 30.
  app\Gun Survivor.exe rebuilt 08:01 (old aside: Gun Survivor.exe.old-20261102-0801); NOT copied into the dists (the build
  also carries other in-progress launcher.c/server.c work). Until a dist gets the new exe the row toggles but saves nothing.
  -> 09:00: the exe with the first-start fix + the cap below is in both dists (old: Gun Survivor.exe.old-20261102-0900).
- VSync-off cap (user 2026-11-02: uncapped ~600 fps is what hung the NVIDIA driver; "off = up to 2x refresh"): the launcher
  reports the game window's monitor refresh (screen.c screen_hz: MonitorFromWindow -> EnumDisplaySettings ENUM_CURRENT_SETTINGS,
  primary monitor before the window exists, <=1 -> 60) as "hz" in GET /app/vsync. app.js wraps requestAnimationFrame /
  cancelAnimationFrame at load (before every other script): with start 0 all queued callbacks run together at most every
  1000/(2*hz) ms by performance.now() (NOT the rAF timestamp: with the limit off Edge hands out bunched frame times);
  next = max(next + min, now + 0.75*min). A real frame that comes early is not drawn: a setTimeout runs the callbacks when
  the time is up. Tried and measured first: re-asking for a real frame = 56 fps (with nothing drawn Edge waits a whole
  60 Hz tick), timer -> rAF = 54 fps, a catch-up accumulator = 108 fps but in back-to-back pairs 0.2-0.8 ms apart.
  window.GS_FRAMECAP {hz, maxFps, drawn}. WebXR session rAF
  is not touched. F10 label "VSync (restart) — off = up to 2x refresh" (re-tyrant settings.js + both dists, stamp 1795000001;
  dist app.js 1795000005). Test (GPU lock, headless test launcher -DGS_TEST_HEADLESS -DGS_PORT_BASE=47915, scratch app,
  1280x720 WebGL clear page + a 2nd rAF loop, 4 s): hz detected 60 on this PC; off (3 runs): 481 frames in
  4.008 / 4.007 / 4.009 s = 119.8 fps by intervals (median 8.6 ms, min 6.2, max 10.2); on: 60.0 fps. Before the cap: ~600.
- Anisotropic filtering (F10 > Picture, texaniso.js, localStorage texAniso): only Linear-mag textures; room/actor
  textures stay NEAREST (ANGLE D3D11 would blur them: 79 % px changed when forced, TEXANISO.all). Room shot diff 0.
- Post passes (postfx.js, F10 > Picture: highlights / midtones / shadows / gamma / chromatic aberration): POSTFX.passes
  ordered list, POSTFX.add(pass) for the CRT pass; called from viewer.js after fpsFillPass; no pass when neutral (diff 0).
  Pass cost ~0.4 ms at 1280x960 (GTX 1050 Ti). Shots: scratchpad opt3/out/ROOM_0_000_Neu.png / _Adj.png.

## Cutscene blood: Hypnos pierces Vincent / Andy / the cleaner (2026-11-02; user: "add blood effect in the cutscenes where three characters get pierced by hypnos"; option cutBlood, NOT THE GAME, in progress)
Scenes: room 2/13, one per route (STG2 case 0xD, item bit 0x3C, player x >= -3000): entry 2 Vincent (spawn group 2, id 5,
EV_05F; flag 0x86 clear -> 0xA8), entry 6 Andy (group 3, id 2, EV_080; 0x86 set, 0x8E clear -> 0xA9), entry 10 the gas-masked
cleaner (group 4, id 6, EV_0B9; 0x8E set -> 0xAA). Hypnos = EV_190 spawn id 266, claw = coordinate 8 (chain 2-5-6-7-8), tip
= corner 893 (max local y 525), base = corner 863; coordinate 7 origin -> base = 359 units, base -> tip = 528.
All three victims share one 16-coordinate skeleton (parents -1,0,1,1,1,1,3,3,4,5,6,7,8,9,10,11; 1 torso, 3 pelvis, 9 l. forearm).
How reached in game mode (pane): fpsStage(2,12), flags 110 + 171 set, 134/142/168/169/170 clear (134 set for e6, 134+142 for
e10), item 0x3C set, then warpRoom rec [27,28,141,13,1] (the Hypnos pack loads only through the door loader 80075AE4; a
stage-select arrival never loads it). MOV_5 plays on arrival (entry 15) - end it (GVM.movieEnd) and the scene starts.
TRAP: the warp is queued (warpWait) until the 2/12 scripts are idle; resend after ~15 s. fpsStage starts a NEW worker: a
message listener on the old GVM.worker records nothing.
TRAP: the viewer bake of the victims' pierce clip (EV_05F clip 4) has root translations ~ -2.1e9 (placeholders): contact
cannot be measured in viewer mode; measured in game mode from the VM's per-frame poses (frame message actors[].pose/rw).
Measured (polyline coordinate-7 origin -> claw base -> tip against the victim's posed triangles, three world, per VM frame):
- first contact = 15 VM frames after Hypnos's clip 4 starts in all three (e2 VM f2173 = Hypnos clip 4 + 15 (bake ~952);
  e6 f2255 = +14 (bake ~1038); e10 f2561 = +15 (bake ~1350)).
- e2 Vincent: impaled and held from +4: entry torso local (-129,-103,42) (the back), exit pelvis local (126,46,59) (front).
- e10 cleaner: impaled from +4: entry torso (-127,-35,41), exit pelvis (103,50,65).
- e6 Andy: a stab that slides out: +0 grazes the left forearm (coord 9), +2 deepest: entry torso (-83,-50,153) (side/back),
  exit torso (192,-58,-16); out of the body by +14.
- no later contact with any victim body over the rest of the recordings (Hypnos clip 4 recurs in the player fight).

### HD item-menu letters, rounded redraw (2026-11-02; user "redrawn letters ok", DEPLOYED to both dists)
User: "letters e and a look real bad, I need more readable rounded and detailed letters". The centreline trace kept the
pixel staircase. Now every EU glyph (117/117, all MSG_CH characters) has hand-placed centreline points read off the
game's 8x14 glyph: re-tyrant/viewer/gvmtrace.js GT_HD (source fonts_test/menutext/eu_hd_glyphs.js, same text), drawn by
gtHD/gtHDDraw: centripetal Catmull-Rom between '!' corner points, round pen ink 0.8 / shade 2.0 cell px (GT_HD_PEN).
Same 8 px cell and advance. window.GT_OLD = true draws the old trace (sheets). JS == Python (hd.py) to 5e-15 on all glyphs.
Numbers (drawn back at 1x vs game ink): alphabet 285/1983 px (0.144; old trace ~0.07); menu rows old 91 -> new 308 of
1265 (thin anti-aliased pen falls outside the ink-colour tolerance; Mixed Herb blue worst 99/169). Readability is the
priority the user set; the 1x number is reported, not optimised.
Sheets: shots/20261102/menutext/hd_letters_game_old_new.png (menu rows game x3 | old | new + alphabet x4),
hd_alphabet_x8.png, hd_alphabet_x4.png. Master stamp: index.html gvmtrace.js?v=1794880101.
Deploy (after OK): gvmtrace.js is ours in both dists -> replace if the dist copy equals the pre-HD master
(scratchpad copy gvmtrace.prehd.js), else hunk; bump the gvmtrace stamp in each play.html.
Note: GT_HD is hand-drawn data (our outlines of the game's design), not traced at run time from font_eu.png.


## Start-up reliability: "I have to launch it twice" (2026-11-02)
Cause (measured): window_run waited on the msedge.exe it started and took that process's exit for "window closed".
msedge.exe allows one browser per --user-data-dir: a second msedge.exe on data\profile hands its command line over and
exits at once with code 21. When the profile is already held, the launcher sees the exit, returns, and its server
goes away. The window then shows a dead page, or no window opens at all. Measured triggers (scratch copy, headless
Edge, test port 47915, tiny page, scratchpad edgetest\scen.ps1 + quitpath.ps1):
- a plain cold start a few seconds after the last session: exit 21 after 188-407 ms with no Edge window
  (quitpath 3/6 failed; the old build's own log winrun.log). The last browser's child processes stay alive for
  ~2 s after it exits (up to 7 s after a terminate). Even with nothing on the profile visible, a start sometimes gets
  21: the new build logged it on 1 of 10 cold starts and recovered with its retry.
- an Edge left on the profile with no launcher (launcher crashed or was killed, a relaunch after an Edge update):
  every start fails until that window is closed (0/5).
- a double start: the second launcher took port 47616, and one of the two msedge.exe handed over and took its
  server with it. History evidence: data\profile\Default\History has a 2026-11-02 02:49 visit to 127.0.0.1:47616
  (another port = another origin = empty browser storage).
Ruled out: TIME_WAIT (a port with TIME_WAIT sockets rebinds at once on Windows, measured). Edge started before the
server listened: no, listen() runs before Edge. No launcher crashes in the event log or WER.
Fix (server.c window_run + launcher.c):
- launcher.c: one launcher per copy (mutex Local\GunSurvivor-<FNV of the folder>). A second start waits up to 10 s
  for the other launcher to finish closing, or brings its game window to the front (window_focus) and exits.
  "Already running" message only after 10 s with no window.
- profile_settle before Edge starts: waits for every msedge.exe whose command line has our --user-data-dir (read
  with NtQueryInformationProcess class 60). A leftover browser gets 2 s, then it is terminated, then its children 1.5 s
  later. Only processes on our profile are touched.
- follows the browser that really holds the profile: when the tracked process exits, any browser on our profile
  (the one it handed over to, or Edge's own relaunch) is opened and waited on instead. screen_set_pid follows it,
  and quit terminates it.
- exit code 21 with no browser to follow, or an exit within 4 s: settle and start Edge again, 3 attempts. If all 3
  fail, a message box points to data\launcher.log.
- the fixed port 47615 is retried for 3 s before the fallback ports are used (port change logged).
- data\launcher.log (under 256 KB): start, profile busy/free, edge pid + exit code + time, following, quit.
- test-only build switches: -DGS_TEST_HEADLESS (adds --headless=new) and -DGS_PORT_BASE=<port>. build.sh sets
  neither, and the shipped exe has no "--headless" string (checked).
Numbers (5 scenarios, 8 s after the start: launcher alive + server 200 + browser on the profile connected to it):
  before (old build, 5 each): cold 5/5, restart-right-after-quit 4/5, orphan Edge 0/5, launcher killed 0/5, double 5/5*
  after (10 each): cold 10/10, restart 10/10, orphan 9/10 (the 10th was up at 6.5 s, after the 8 s check, because
  the settle took 4.7 s), killed 10/10, double 10/10 (second launcher waits). *double passed the old check while a
  second server on 47616 was being torn down.
Untested: a real visible Edge window. The hidden-desktop route crashes Edge (0xC06D007E), so window_focus and the
already-running message were never seen. An Edge update relaunch (follow path, logic only). The probes ran headless
Edge, which has a GPU process. The PC hung (GPU driver, hard reboot ~08:13) during the last probe run. That probe
may have contributed. Further Edge probes only with C:\Users\user\AppData\Local\Temp\gpu-test.lock.
Deployed 2026-11-02 to both dists (old exe renamed Gun Survivor.exe.old-<stamp>). Includes the other agent's
/app/vsync route.

## CRT presets (2026-11-02; user: "crt shader too ... recreate UltimateCRT ... name them differently"; option crtMode, NOT THE GAME)
F10 > Picture > "CRT" (row label CRT + the not-the-game tag; panel label "CRT (not the game)"), select `#crtMode`,
localStorage `crtMode`, default off. File: re-tyrant/viewer/crt.js (master) -> both dists' web/crt.js (stamp 1794910201,
settings.js stamp bumped with it; play.html / index.html got one label + one script tag after postfx.js).
- Source: UltimateCRT by b005t3r, Unity Asset Store package 80048, demo b005t3r.github.io/UltimateCRT/screenshots.
  Licence: commercial Asset Store EULA, no public repo, no open licence -> no code of it used; maths reimplemented from
  its compiled demo shaders (CRT/Blur, CRT/Postprocess, CRT/FinalPostprocess) and the preset numbers its IL2CPP code sets.
- Names: Cabinet = Arcade Display, Studio Monitor = High End Monitor, Living Room Set = Old TV (its 1.4% overscan zoom
  kept), Colour Set = Color TV, Portable = Mini CRT, Counter Set = Kitchen TV. Each option's tooltip says so.
- FLAT-SCREEN CRTs, all six (user 2026-11-02: "not black areas imitating bezel", "curved presets no curve too", "all for
  flat screen crt in mind" = flat Trinitron / PVM glass): no barrel curvature, no black outside the tube, no rounded
  corners, no vignette (it is UltimateCRT's curved-tube corner falloff: was .5 Old/Color TV, .425 Mini, .2 Arcade,
  .1 Kitchen). Picture edge to edge at every size. Kept as UltimateCRT has them: scanlines, masks, bloom, blur, noise,
  colour, interference band, Old TV's overscan. setPreset(p, {curved: true}) restores curvature + vignette for the demo
  comparison harness only (the numbers below were measured that way). crt.js stamp 1794920101 (master + both dists).
- Pipeline: runs as the last POSTFX pass (after the grade sliders; postfx.js not edited: the final material's tIn uniform
  is a getter/setter that runs compose -> blur -> post when the hook assigns the frame). Source height = min(768, window)
  like UltimateCRT's 768 "downscale only" texture; the final pass (overscan zoom, mask) at window resolution.
  Mask = one period per game line (240), square cells, box-filtered, baked to row/column textures per size.
- Game 2D layers composited into the CRT source: #fpsHud (its inline background + fpsFxU/fpsShell/fpsFx/fpsCross/
  fpsMenu/fpsMapT/fpsDoc/fpsMsg/titleParCv), body-level fixed canvas/video/img with z-index 41..68 (load text 59, Capcom
  still 60, movie 60, msg-edit 62, events.js movie 50 + subs 51, SCR 48 + SCR.box). Hidden meanwhile by class crtHide
  (filter:opacity(0)) / crtBg on #fpsHud; removed the frame the option goes off. Not composited (stay sharp on top):
  titleCursor, fpsStat, pause box (z70), F10/F6/F9/F4 menus (z>=1000), recorder mark, text-div captions (events.js
  fallback captions are divs: they stay unprocessed).
- Verified: vs the demo's own frames (960x768 Goblins image, mask 1:1, curvature on): 8x8 block MAE = the demo's
  frame-to-frame noise floor for 5 presets (Arcade 0.44/0.44, High End 0.48/0.48, Color 0.57/0.58, Mini 0.50/0.50,
  Kitchen 0.38/0.38, ours/floor); Old TV 1.73 after fitting its interference phase (unfitted 12.9, floor 6.9 also
  phase). Means equal to 0.1/255. Off: 0 POSTFX draws over 60 frames, 0 tagged elements (frame untouched).
- Cost (GPU timer, harness, 1280x720, all six presets, settled): 0.53 ms incl. VS passes at 1280x720; frame copy
  0.03-0.06 ms. ESTIMATED by pixel count (upper bound, the 768-line passes do not grow): 1080p ~1.2 ms, 4K ~4.8 ms.
  CPU compose (getComputedStyle + 2D draws + upload) 0.3-1.0 ms in game at 1280x720. In-game GPU at 1433x898 measured
  1.8-2.3 ms before the mask bake (per-pixel loops; replaced). 4K GPU tests dropped after the 08:13 driver hang.
- Shots: GunSurvivor-App/shots/20261102/crt/ (0/1 room with HUD, off + six presets, 1280x720; sbs_* = demo input |
  UltimateCRT | ours). Harness: scratchpad crtcmp/ (index.html compare, perf.html timing; not part of the app).
- Open: dists patched but not run (same files as the master, postfx.js identical); movies, loading screen and the title
  parallax canvas (WebGL without preserveDrawingBuffer) composited by code but not looked at under CRT.
- Deployed 2026-11-02: both dists' gvmtrace.js equalled the pre-HD base -> replaced (atomic); play.html stamp
  gvmtrace.js?v=1794920101 in personal 0756 and full 1833. Node check: both == master, 117/117 glyphs load. No browser check run.
Implementation (cutblood.js, master re-tyrant/viewer + both dists' web/, stamp 1794920001): hooked at the end of gamevm.js
gvmBlend (cbTick, after every actor is posed), so game mode only (the viewer-mode bake of these clips is broken, above).
Option cutBlood: index.html / play.html hidden checkbox after cutHits, settings.js row in Lighting and effects, own
localStorage key 'cutBlood' (default on). Detection runs while an EV_190 plays clip 4: polyline coord-7 origin -> claw base
-> tip vs every other drawn actor's triangles; wounds lock when the pair is still (< 15 units/VM frame in the body's frame)
or at the deepest pair within 14 VM frames. Wound = otsgore.js smooth-wound shader ported (attribute cbwd, cache key
suffix CbW): core replaces the texel with blood (0.30, 0.018, 0.022) before color_fragment, so the GTE / Lambert light
still multiplies it; radii 105 entry / 125 exit, open over 8 VM frames, run down x2.4 over 75. Burst = FXS.hitBlood at
the entry (hit frame) and the exit (claw through), +3 and +7 frames, CLUT row 0 (red; rows 1/2 measured grey-green and
green = creature blood). Pool = dropshadow primitive row 492 (or the spill puddle with enhanced+lamp shadows+envPool) once
the lowest wound is < 260 above the floor the body stood on. Off: cbClear removes the attribute, sprites, pools and
restores every patched material (onBeforeCompile / cache key) -> the draw path is the game's.
Test helpers: re-tyrant/viewer/dev/cbtest.js (cbtRun(v), cbtMovie, cbtShot, cbtDiff, cbtHash).


## Freezer fog + pools (2026-11-02; user: "New freezer lighting broke the fog effect and blood puddles")
Room 8/3 (ROOM_8_124), enhanced lighting on. Tested on the personal dist's web\ (own Python server :8853, isolated
data dir with junctions, muted page copy, 1280x720), crop means of the same frame:
- Fog: the fog factor was unchanged (enhanced on, fog off/on: far floor 89 -> 175). The difference to the game (enhanced
  off: far floor 223, far wall 217) was the freezer lamp entry's `haze k 0.5` (envlights.js ENV_ROOM_LAMPS.ROOM_8_124),
  which halved the game's +96 full-screen additive box (STG8 800EF9A4): 48 off every pixel (far floor 175, far wall 170).
  Lamps off -> 226; shadow overlays off -> 180 (overlays only ~5 levels); haze whole -> 221 / 218. Fix: haze entry
  removed from the freezer (the mechanism stays for other rooms). Lamp shadows still show: carcass shadow 143 vs lit
  floor ~190 (game frame 198, no shadow there).
- Pools: not the lamps. dropshadow.js dshSpillMat replaced `#include <map_fragment>`, which declares `texelColor`; the
  game's fog patch (fps.js fog_fragment, USE_MAP branch) reads it, so in every fogged room (8/3, stages 1/5/6) the
  spill pool's program failed to compile ("'texelColor' : undeclared identifier", console) and no pool drew with
  enhanced lighting + envPool. Since the fog patch (2026-10-13). Fix: `vec4 texelColor = tc;` in the replacement.
  After: 0 shader errors in 8/3, 5/0, 1/0, 6/x, 8/1; pools draw in 8/3 (fogged) and 8/1 (no fog).
- postfx.js / texaniso.js / otsgore.js / envMixPatch were not toggled one by one: the haze (fog, 48 of 48 levels) and the
  shader error (pools) explain the whole measured difference, and the fixed frames match the game's within 3-4 levels.
- Open (minor): the enhanced shadow overlays (multiply passes in fps.js) are not faded by the fog, so a far shadow keeps
  its full darkness (~5 levels at the far floor here).
- Files: re-tyrant/viewer/dropshadow.js, envlights.js, index.html; both dists' web\ same hunks + play.html
  dropshadow.js / envlights.js ?v=1794720201. Shots: shots/20261102/freezer/ (A game, B before, C-E bisect, F/H after,
  H_game reference, J 8/1 pool).

### Cutscene blood: pane test 2026-11-02 (master viewer, 1280x720, muted)
- Hits measured live: Vincent first contact at VM frame 2178 (2173 measured with no browser), Andy 2257 (2255), cleaner 2562 (2561). Wounds locked within the window. Wounds per coordinate: Vincent in {1,2,5} out {1,3,5,9}; Andy in {1,5,9} out {1,2}; cleaner in {1} out {1,3}.
- RAM hash (2 MB from 0x80000000, VM paused) is equal before and after toggling the option and rendering: 38589c86, 16d94309 and c2fb1e11 on the three runs. The module never sends messages to the worker.
- Pixels: with the VM paused, two renders of the same frame already differ by 1 to 2 px (noise floor). With the option off vs the module never ticking, the difference is 0 to 5 px, which is within that noise. With the option on vs off, 24678 px differ in the game-camera view (Andy).
- Trap in the test itself: disabling cbTick does not remove wounds that are already drawn (the attribute and the material patch stay). Only the checkbox (cbClear) gives the true "off" baseline. Turning the option back on mid-scene does not bring back wounds that were already locked; they return on the next hit.
- Enhanced lighting: the material is MeshLambertMaterial and stays patched (cbFn) after the swap.
- Pool: Vincent is carried off and drawn invisible (lowest wound about 1366 above the floor), so he gets no pool. When the cleaner lies dead, the game's own pool shows under him. The module did not add a second pool (CB.pools = 0 after the re-toggle). Not checked: whether cbPoolTick ever fires for Andy or the cleaner without toggling.
- Shots: shots/20261102/hypnos_blood/*.png (before_cam / before_game / after_game / after_entry / after_exit for each victim; the cleaner also has _enhanced).

## music 36 in the coast fall (2026-11-02, option m36Fall, NOT THE GAME)

**Version 1 below is superseded by "Version 2" at the end of this section** (user: 26 must not fade; 36 plays on top).

User request: play the unused retail music 36 in the 6/0 coast cutscene (stones fall, you fall to the shore).
F10 > Sound > "unused music 36 in the coast fall", default off. Code: re-tyrant/viewer/gvmworker.js block M36 (to
`// ---- end M36`), m36Tick() in loop() before bwTick(); start flag m36Fall, message {type:'m36Fall'}; gamevm.js
start message + checkbox hook; settings.js Sound row + WHY; index.html / dist play.html checkbox. Both dists patched
by hunks; stamps gamevm/settings/gvmworker 1794902601.

Music 36: NOISE.BIN package 0xE6+36 (bank 266, sector 5485, 3 parts), one SEQ, 120 BPM, 6.04 s, 27 notes, program 5:
a drum (keys 36/40) that speeds up and swells 0.5..3.2 s (vel 46 -> 127), a hit at 3.21 s, a falling figure 3.6..5.84 s.
The 10 s preview render loops it; in game it plays once (SsSeqPlay(h, 1, 1)). Intended use: nothing found. No room
table names 36 (only 8008FE4C / 800902E4 / 8009031C read the 0x800A49B8 tables; 0x8006360C is written only by
80011914 and the loader, read by the per-stage arrival checks). Demo disc: NOISE package 0xDC+36 is empty and the demo
stage-6 table is [29], so 36 is retail-only, added after the demo.

Scene (VM, census arrive('6/0'), first visit = flag 0x89 clear, streamer off; STG6 arrival hook 800EFAD8, counter
s16 0x800EFF8E = c; pass = 2 VBlanks): pass 0 music 26 starts; 34 walk; 214 (c 180) heavy rumble; 295..374 (c 261..340)
the five stones fall (object 2 coords 1..5, y -8190 -> -400); 389..434 (c 355..400) the fall, landing 434; 452 case 3
hands the coast back (streamer on); 474 first wave key-on (room bank 6). No SE calls in the intro: all key-ons up to
452 are music 26.

Mechanism: c 215..244 SsSeqSetVol (8001E53C) ducks 26 to 0; at c 245 bank 6 is closed (80012114(6)), the room table
entry for 6/0 is set to 36 for one call of the room music loader 8008FE4C (its NOISE.BIN read 800115A8 served from the
disc at once; the buffer 0x80108000 put back after), bank 6 reopened by the game's step 800818C4, then SsSeqSetVol at
the BGM level (s16 0x80063544 * 127/100) + SsSeqPlay(h, 1, 1). Restore: once mus == 36, not the intro, stage 6 room 0,
streamer idle (0x800B4150 == 0), no door (0x800B403C == 0) and 540 VBlanks since the start: 8008FE4C with the real
entry (26) + 80012720(0), as the arrival did.

Trap (SPU RAM): 36's VB needs 0x2D400 and does not fit even with 26's VB freed (SpuMalloc table *0x80059FCC, count
0x80059FC4: 26 at 0x14210+0x242C0, 0x384D0+0xC540, bank 6 0x44A10+0x13CC0, free 0x586D0+0x27930). SsVabOpenHead fails
silently and 0x8006360C keeps 26. Closing bank 6 first: 36 lands at 0x44A10..0x71E10 (under reverb 0x79020), bank 6
at 0x14210.

Alignment (on run, real worker): load + play pass 280; first note 295 = first stone; hit 376 = last stone down (374);
falling figure 389 = fall start; note 431 ~ landing 434; last notes 445/452; tail gone ~ pass 520. Restore at pass 540,
26 key-ons from 545. Waves from 474 as in the game. Chose start so the 3.2 s swell covers the stones and the hit lands
on the last one; the falling figure then matches the camera fall without any time stretch.
Loudness (0.5 s RMS): 36 peaks -10..-13 dBFS at 13..16 s vs music 26 -22..-25 there: 36 is mixed ~13 dB hotter at the
same BGM volume (left as the game's own level).
Checks: tools/vm/m36check.js (`node vmlock.js node m36check.js 900 on|off|none [wav] [log]`): RAM FNV after 900 passes
none 5e824719 = off 5e824719, on 25a39f5a. recdet STARTX {"m36Fall":true} 600 passes: 0 differ in both replays.
Audio + timeline: shots/20261102/music36/ (coast_fall_music36_on.wav/.ogg, coast_fall_retail_off.wav/.ogg, timeline.txt).
Not tested in the browser (no tab opened).

### Version 2 (same day): 36 on top of the retail coast music

User: "the coast music should be playing as it does in retail, but with this music 36 to play alongside it"; 36 is
the falling stones' sound. Now 26 is not touched at all (no fade, no stop, no reload); 36 is a second VAB + SEQ on the
game's own libsnd. Code: same block M36 in gvmworker.js (replaced), m36Tick in loop(); stamps gvmworker / gamevm /
settings 1794903101; both dists patched by hunks.

SPU RAM at the start (SpuMalloc *0x80059FCC): 0x1010+0x8500, 0x9510+0xAD00, 26 0x14210+0x242C0, 0x384D0+0xC540,
bank 6 0x44A10+0x13CC0, free 0x586D0..0x80000; the reverb work area (not reserved in SpuMalloc) starts at 0x79020, so
0x20950 usable. Game VAB slot table 0x80063F58: banks at heap 0x801F8F20.. (slots 0, 1, 4, 5, 6 used). 36's full VB is
0x2D3E0 (8 VAGs: 7B20 6B60 F770 3C70 2A70 1040 24D0 5A00) and does not fit; its SEQ uses program 5 only = VAG 7 (keys
60-84) + VAG 8 (keys 36-59) = 0x7ED0, which does. The VH copy zeroes the other six VAG sizes (libsnd lays the samples
out by that table) and fsize; the VB holds the two VAGs only. Opened with SsVabOpenHead(vh, -1) 80024C1C -> VAB id,
SsVabTransBody 800253EC + SsVabTransCompleted 800254DC(1), SsSeqOpen 8001B4FC -> handle 1 (26 has handle 0), SsSeqSetVol
8001E53C at the BGM level, SsSeqPlay 8001D8AC(h, 1, 1). Lands at SPU 0x586D0+0x7F00. Closed with SsSeqStop 8001DFCC,
SsSeqClose 8001B048, SsVabClose 800247EC after 600 VBlanks (pass ~499; the table is back to retail by 498), at a door
or off the room. RAM for VH/SEQ/VB: 0x801E0000..0x801E99D0, inside 0x801D81A4+0x1A164 which is zero and never written
from pass 190 to 900 (m36ram scan); saved and put back on close.

Voice trap: 36's program 5 tones have priority 126, 26's 4..7. With 126, libsnd's shared allocator gave 36 three of
26's notes (26 lost key-ons at 352, 355, 359). The copy sets 36's tone priority to 1: then 26's key-ons and key-offs
match retail 146/146 and 138/138 per pass and note (36 still gets all 27 notes). Remaining difference: 4 key-ons and 6
key-offs land 1..3 output samples off (the sound tick spends cycles on the second SEQ); 26-only renders on vs off differ
by a -51.6 dB residual over 214..452 (26 itself -25.3 dB). In the browser the sub-frame timing follows the wall clock
anyway (vm.rtVb), so this is below the live jitter.

Scene measurements (m36align scan): rumble 0x40 pulses from pass 35, 0x70 from 214, 0xC0 at 344; first stone 295,
last down 374; view turns up from 317, looking up at 328, highest (36 deg) at 344; fall 389..434, still view to 451,
hard cut at 452. The only screen fade is the fade-in from black at 0..34 (0x800B8950 0xFF -> 0); the 0x800B7F78 TILEs
are the letterbox bars (320x24 subtractive, 0xF8), in 3..33, out 455..485. No fade-out at the fall or landing.
Alignment candidates (36: first note +15, hit +96, last note +175, -60 dB +249 from the call): S=199 errors 0 / 0 / 0 /
-4 (rumble growth / first stone / last stone / cut); S=248 hit on the 0xC0 kick but +49 elsewhere; S=280 (version 1)
+81 / +2 vs last stone / fall 0 / +77. Chosen S=199 (call at the tick that sees c 164).
Loudness (each alone, RMS): 36 -17.1 / -12.5 / -19.9 dBFS over swell / stones / fall, 26 -26.6 / -25.8 / -23.9: 36 is
+9.4 / +13.3 / +3.9 dB over 26 at the game's own levels; the mix reaches the SPU model's ceiling (29204) on 12 samples.
Checks: off == none RAM FNV 5e824719 (900 passes); recdet STARTX {"m36Fall":true} 600 passes from slot 0 (0/2, not the coast): 0 differ in both replays. Audio: shots/20261102/music36/
coast_stones_music36_with26_on.* + coast_stones_retail_off.* + timeline_with26.txt. Harness options in m36check.js:
MUTE36, ONLY26, ONLY36, WLOG, '@' output-sample positions on key-ons/offs. Not tested in a browser tab.

## 6/0 coast intro: "fade in quick, HUD too early" (2026-11-02)

User: "the fade out and fade in transition is pretty quick, with the HUD appearing too early" (6/0 first visit, the fall).
What the GAME does (headless, census arrive('6/0'), tools/vm/coastfade.js / coastlum.js / coastfog.js, pass = 2 VBlanks):
- No fade fill at all around the landing. The fall darkens by the scene itself (fog constant: DQA -19515, DQB 53125120,
  near/far 6500/9500 every pass): whole-picture mean luminance 19.5 at pass 385 -> 3.1 at 420 -> 0 at 430.
- Black 430..452 (22 passes) + pass 452 is one 22-VBlank pass (the streamer turns on, the coast loads): ~66 VBlanks black.
- 453: hard cut to the shore, letterbox bands (tiles mode 2 subtract, 248) on. 455..485: bands 240 -> 8 (31 passes, 62
  VBlanks), gone at 485. HUD (object-list packets) first drawn at pass 487. The arrival fade-in (box 255 -> 0, 8 a pass)
  is passes 1..32, unrelated.
- Lead 1 (layer order) ruled out: the HUD is not drawn at all during the bands (fx.list empty until 487), and fills that
  follow HUD packets are already applied over them (gvmfx.js fxFillOver, .at).
Page before (master, 1280x720, muted tab): the room key changes '6/0i' -> '6/0' at the hand-back; the page loads
LOC_6_000-038 (loadCat 200-450 ms) and acked (roomAck) when the files were parsed. The FIRST DRAW of the new model
(shader compile + texture upload) is after that ack and the worker runs on through it: measured once 2.1 s with no page
frame (rAF gap) on a fresh page; the first frame then was vb 2132 = rk + ~108 VBlanks: the whole letterbox opening gone
and the HUD up with the first picture of the coast. Reproduced on demand with a 1.5 s busy wait in the first render
of the coast model: page jumps from black (vb 1998) to band 40 (vb 2098), 26 of the 31 steps never shown.
Two smaller timeline faults after any hold: (a) the worker's real-time VBlank caught up on up to 200 ms of the hold in
the first pass (vb 2063 -> 2073 for a 2-VBlank pass); (b) the page clock (gvmClockPush) ignored m.hw, so frames after a
hold counted as late and the picture skipped (2039 -> 2063 -> 2073 -> 2085: three steps lost even with no stall).
Fix (master + both dists, hunks; stamps gamevm/gvmworker 1794903301):
- gamevm.js gvmAck: the roomAck is posted after two animation frames (the viewer has drawn the room once), 1 s
  fallback for a hidden page. The worker's hold now covers the first draw.
- gamevm.js gvmClockPush: m.hw (hold ms) shifts D, T and the need samples, so the picture continues from the held frame.
- gvmworker.js loop, roomHold release: vm.nextVbT restarts from now (as the settings-menu resume does).
After (same 1.5 s injected stall): hold 1827-1926 ms reported, every band step 248..8 shown one per pass, HUD after the
bands (vb 2193 vs rk 2062). No stall: all 31 steps shown at 2 VBlanks, HUD at rk + 87 VBlanks (game: + 68 from pass 453;
the extra is slow first passes of the streamed coast in the worker: rk -> first band 15 VBlanks vs 4 in the VM, same
before the fix, not a hold effect). Shots: shots/20261102/coastfade/ (before_* taken before the fill pass, so the
nearly open band 40 is missing there; after_* include the fills). Raw logs: re-tyrant/captures/coastfade/*.json.
Applies to every room-model change under a hold (doors, intro60, roomAlt, b74), not only 6/0.
recdet after the worker change (`recdet.js 0 60 900`): replay1 and replay2 0/30 checkpoints differ (control differs
from frame 30 as usual, two clocks).

## Open items at the 11:30 power cut (2026-11-02)
- Walk slowdowns + camera bob in first person: investigation in progress (see its own section if written; else restart:
  measure per-pass player movement headless, then gvmMotionStat in one muted tab under gpu-test.lock, bisect today's options).
- HD textures for ChatGPT: hd_textures\ (STATUS.md there says what is done and how to resume). Then: re-import
  (scale to rect x4, align by correlation), local height/normal maps, POM shader (research\POM_SHADER.md: Godot SPOM CC0
  base, per-face UV frame, clamp to atlas rect), interior mapping for windows (same file, MIT shader).
- Smoothness gaps vs the 60 fps mods (research\SMOOTH_60FPS_MODS.md): 2D effects/fills/HUD not blended; poses that
  change every other tick step (RE:Enhance spreads them 25/50/75); no per-actor jump check. User not yet asked to go ahead.
- Music 36 v2 (on top of 26, start pass 199): user has not heard it yet; 36 is 9-13 dB hotter than 26 (may need a trim).
  Show it in the pane UNMUTED (tyrant-main 8766, stage 6 room 0 from the selector, m36Fall on) when the lock is free.
- Coast fade/HUD: fixed (gvmAck after a drawn frame); remaining +19 VBlanks first-band delay from streamed coast passes.
- Older: beta enemies' remaining release code + other beta enemies; glass in 0/2 and 9/2; re-pack the full build zip;
  savestate gap for VT.rooms; enhanced shadows not fading with fog; Church 2 beta row greyed on old full-build imports;
  music preview skips level-audio gains; audio player "keep pitch" untested.

## Walk slowdowns + camera bob (2026-11-02, in progress)
User: "something has changed that makes him walk with occasional slowdowns. And the camera bob." No code changed yet.
Tools (scratchpad walk/): walk.js = a dist's gvmworker.js in node (env VDIR = web folder), stage select in fps mode, holds
W/S, logs per pass vb step / player xz step / eye y / pass ms; env SLOWCLK=0.3 slows performance.now so wall-clock
VBlanks never fire (cycle VBlanks only = the game's own pace). serve_walk.py = serve_app.py with the page's real rAF
(audio muted by a 0-gain node so the AudioContext stays running and the A/V clock path gvmHeardVb is live).
Page: fpsStage(0,0,undefined,[{slot:2}]) (/recomp/list is [] in the app); window.WT(secs) records per render frame.
- **Game side is even.** Personal dist worker, cycle VBlanks only (SLOWCLK): 0/0 walking 192/193 passes 2 VBlanks,
  80 units forward / 60 back every pass; 7/0 194/198 at 2; 8/0 193/195 at 2 (room speed-up on); 8/0 room speed-up OFF
  127/129 at 3 (even, 20 fps); 8/0 off + native rendering on 206/207 at 2. The walk moves the same 80 a pass whatever the
  VBlanks, so on-screen speed = 80 / (VBlanks x 16.7 ms): a 3-VBlank pass is a 33 % slower stretch.
- **3-VBlank passes come only from the wall-clock VBlank** (gvmworker.js loop: vm.vbWall + vm.nextVbT = next + VBLANK *
  frac; mipsvm.js 333-337 raises a VBlank at its wall time if that comes before the cycle one). Node real clock (SPU
  rendered in-process, passes ~30 ms): 114/391 moving passes were 3 VBlanks. Browser (personal dist, 1280x720, pane
  visible, 60 Hz rAF): first 20 s walk in 0/0 59/573 passes = 3 VBlanks (10 %) with pass ms only 15 on those (2-VBlank
  passes 12.6 ms): so NOT CPU-bound - the pass started late against `next` (worker timer / thread busy), and the late
  start made the wall VBlank due at once. A later 25 s run (idle + walk) had 793 x 2, 1 x 3, 1 x 6, pass 5-8 ms: the
  extra VBlanks cluster in the first ~20 s after a start (JIT warm-up / loads?) - not yet proven.
- Page clock (gvmClock 'smooth'): drawn game time is even (gvmMotionStat sd 0.015-0.024, still 0, jump 0, lag ~95 ms),
  so the page draws the game's timeline faithfully; the visible slowdown is the game timeline itself (the 3-VBlank passes).
  Render frames 16.7 ms median, p99 18.7, max 65 (one hitch in 20 s). A hidden pane gives 30 Hz rAF + 400 ms worker stalls:
  never measure with the pane hidden.
- **Camera bob = the game's own head bob**: the eye is rvEye (head coordinate 0x800A8A08 workm t), and 80078CB4 writes
  800A8A24 = table[800B50F8] - 0x640 every walking pass: eye y 1600..1668 (triangle, ~20 passes a cycle, steps 4-12 units
  a pass). Not new: rvEye since 2026-10-12, fpsCamera / gvmClockPush / rvEye / gameCam identical to the 2026-10-25 dist
  1645 except the m.hw hold lines (room loads only). It continues while walking into a wall (the walk anim runs). A 3-VBlank
  pass makes it uneven too. No option exists to turn it off (would be NOT THE GAME).
- Coordinator change 11:00 (gvmAck after a drawn frame, m.hw added to D/T, nextVbT reset at the roomHold release): only
  acts at room arrivals; not yet measured whether it changes walking (the release reset is a candidate for the burst of
  3-VBlank passes right after an arrival).
- Not yet bisected in the page: roomSpeed, gvmNative, VSync (vsync.txt absent = on, rAF wrapper inactive), postfx, aniso,
  motion mode, gvmPicSync / gvmAvSync. User's stored options (profile leveldb 08:17): gvmMotion smooth, gvmNative 0.
- Next: log in the worker per pass the start lateness (performance.now() - next) and which VBlank was wall-raised
  (count in mipsvm 335-337), over the first 30 s after fpsStage and after a door; then bisect the options above; then
  the fix is probably in the vbWall schedule (a late pass start should not make the wall VBlank due at once when the VM
  is ahead of real time over the last passes), not in the page.

- **Cause found (13:30, node, re-tyrant/tools/vm/walk/walk.js; WORKER env = a patched worker copy, `late` = pass start
  lateness):** NOT the wall clock and NOT new. With vm.vbWall forced off (cycle VBlanks only) 0/0 still had 90/585 passes
  at 3 VBlanks, in runs at fixed places in the room (x 1500-2000 z 1000; x 0 z 2500-3000: 30 of 33 passes there at 3):
  the game's frame work there is over the 800k-cycle VSync(2) budget at CPU 100 %, so the game itself drops to 20 fps
  for those steps (80 units in 3 VBlanks). The Oct 25 build 1645 does the same (105/573). Pass start lateness median
  -0.2 ms; starting the wall schedule from max(next, t0) changed nothing (scratch only, not applied). The earlier SLOWCLK
  "even" result walked other paths (its W/S phases scale with the slowed clock).
- Fixes that exist today (0/0, 25 s, real worker): native rendering on 639/643 passes at 2 (the rest single load
  hitches), 7/0 631/637; CPU 1.25 616/624. Not yet checked in the browser. Waiting on the user: turn native on / raise
  the base clock by default, or leave as options.
- **Decided (user 2026-11-02 13:40): leave both as options**, no default change. Walk item closed.

## Coast cut, round 2: stall, slow fade, music gap (2026-11-02 afternoon; deployed to both dists 1794920101)
- **Freeze at the end of the fade-in**: the first mouse-view pass hooked GsSetRefView2's return address lazily; every
  hooks.set bumps hooks.gen and drops the whole JIT cache (2507 blocks), so passes 489-491 took 482/259/223 ms. Fix:
  gvmworker.js WS_RA = [0x800790DC, 0x8008D450] hooked up front in camHook (lazy path kept for other callers).
  Measured (tools/vm/walk/coastpms.js 6 0 40): passes 489-500 now 15-56 ms, on master and on the patched personal dist.
  recdet 0 60 900: replays differ 0.
- **coastFade** (NOT THE GAME, default on, Picture group): black layer #coastFadeLayer holds 40 VBlanks after the 6/0i->6/0
  cut, smoothstep fade over 230 VBlanks, #fpsHud hidden until it ends. User: "Perfect".
- **Music gap at the cut** (user: "It stops for a second when the map changes"): the room hold (worker waits for the
  page's roomAck, ~240-320 ms warm) posted {hold:true} to the worklet, which mutes until a fresh snapshot. Now the mirror
  plays on through a hold and re-anchors on the next batch ('late'); only a hold over HOLD_MUTE = 600 ms mutes and
  resyncs. Measured from vidrec audio (50 ms RMS < 20 = silent): coast_intro_v2 had silent runs 6.0 s 300 ms and
  21.7 s 300 ms; coast_intro_v3 has none after the start (cut at 21.60 s, RMS 1095-2258 through it). User: "Beautiful."

## HD texture pack (2026-11-02)
- Source pictures: texture_pack_src/ (all 3527 / top100 / coast, PRIORITY.csv, README.txt), 1x + 16-texel border, RGB
  with see-through texels filled. Made by hd_textures/tools/texpack.py export (also writes re-tyrant/viewer/texpack_map.json:
  room -> [file, x, y, w, h, dx, dy, file w, file h], aliases point into their parent's file). texpack.py check: 205 rooms,
  4780 entries, 0 off the packed atlases; the 43 unmapped packed rects are all fully see-through.
- Game: roomopt.js tpTex + catalog_view.js hook; option tpOn (F10 > Picture "HD texture pack", localStorage), forces the
  optimised-room files. Pictures from texture_pack/ (app: data\texture_pack\), <id>.png or index.json from make_index.bat.
  Atlas at K = max picture scale rounded up, cap 4 (4096). Alpha = the game's per texel.
- Measured in the master viewer, ROOM_6_03C with a 4x Lanczos test pack: 8 pictures, 4096 atlas, 0.7 s load, every rect
  max RGB diff 0 vs its picture, 0 alpha mismatches; a renamed 2x JPG through index.json mixed with 4x PNGs also loads.
- Deployed to both dists as hunks (stamp 1794930101): roomopt.js, catalog_view.js, play.html label, settings.js row + WHY,
  web/texpack_map.json, data/texture_pack/{make_index.bat,README.txt}. Not run inside the app exe (user's game).
- Nano Banana photo-mode sheet (atlas_test/ROOM_6_03C_photo, hard pixels + "re-shot with a modern camera" prompt): the
  result came back as the input with its pixel blocks, i.e. no reconstruction.
- Later the same day, the user's own short prompt ("Photoreal ultra highres detail version of the same texture, 1 to 1
  unreal engine remake") on the photo sheet gave 3 results (images 36-38, atlas_test/ROOM_6_03C_photo/result_NN.jpg).
  36 is the best (real grass tufts and soil, match 0.95-0.99); 37/38 turned the lamp glow into fire (37 glow match 0.45).
  recut --pack writes them as pack pictures: texture_pack_src/nanobanana_coast_36/37/38 (4x, original border).

### Sheet tool (2026-11-02)
hd_textures/sheet_tool.bat (desktop shortcut "HD Texture Sheet Tool") -> tools/sheet_tool.py on http://localhost:8806 + tools/sheet_tool.html.
Original | updated sheet panels, drop a result on the right panel = upload + recut + install; drop on a texture row / library tile = single replacement.
Library sidebar: all 3527 textures as thumbnails (scope sheet/room/all, in-game filter, search), green dot = in the target's texture_pack,
detail with original vs in-game picture, prev/next (and Left/Right keys). Prev/next beside the Sheet and Room lists.
Magnifier: hold the left button on any picture, 2/4/8/16x (wheel while holding), size S/M/L, pixel or smooth.
F10 > Picture > HD texture pack: row added to the master viewer's settings.js too; settings.js ?v stamp bumped in both dists (1794930201).
Before / after view (sheet tool): button in the Updated panel (whole sheet vs the result), in the library detail (original vs in-game) and a swap
button on every texture row (original vs that result's recut). Drag = line, wheel = zoom at the cursor, right drag = pan, Space = flip, Esc = close.
Recut rim fix (2026-11-02): atlas_sheet.py trim_rim/rim_depth measure the cyan blend per side and cut it (was: outer 2 px copied
outward = repeated tinted stripes). 36/37/38/gemini_test re-recut, texture_pack_src/nanobanana_coast_* refreshed, viewer reinstalled.
Viewer: F10 > Picture > HD texture pack + "refresh textures" (roomopt.js tpRefresh: swaps the atlas in place, no room reload;
a different atlas scale reloads the room). Both dists patched too (stamp 1794930401): F10 rows now identical in viewer and dists (105, same order).
Sheet tool rooms (2026-11-02): Stage + Room lists in game numbering (sheet_tool.py room_info: viewer models/map_names.json
rooms + index.json LOC spans for streamed parts). 195/199 numbered; ROOM_2_679/6BC/729 and ROOM_6_03C are in no room table
(shown "stage/- sector XXX"). Picking a room opens its sheet; picking a sheet moves the lists.

### Refresh textures race (2026-11-02)
roomopt.js fetched mods/roomopt/index.json async; the first loadCat could run before it, so roBase() fell back to
models/ (unpacked atlas) and tpRefresh had nothing to draw into ("no room"). Now `RO.ready` = that fetch, catalog_view.js
awaits it before roBase(); tpRefresh reloads the room from mods/roomopt/ when the loaded atlas is not packed.
Viewer + both dists, stamp 1794930501. Measured: ROOM_0_000 15 pictures refreshed in 0.8-0.9 s.

### Model texture pack: actors, enemies, weapons, doors, props, sprites (2026-11-02)
hd_textures/tools/texpack_models.py: every non-room model's 1x atlas (EV_/OBJ_/ITEM_/DOOR_/FX_ + FX_SPRITES kinds A/B) ->
face texel boxes per tile, merged while touching, deduplicated by content: 601 pictures (102 actors, 111 enemies,
186 weapons/items, 188 doors, 12 props, 2 sprite sheets), 306 models. Writes hd_textures/manifest_models.json (merged by
atlas_sheet.manifest(), so sheets/recut/install work unchanged), originals_models/, texture_pack_src/models/ and
texpack_map.json "models" (model id -> rects in its own atlas). Ids start with m (rooms r).
Viewer + both dists (stamp 1794930601): roomopt.js tpModel/tpModelApply swaps a model texture's image for the K x one
in place (three r128 re-uploads a new size; uvs are fractions); hooked in events.js evActor + FX_SPRITES, gamevm.js
gvmFxmLoad, fx.js shards, rec13 parts, rec0d tongue, catalog_view (a model on its own). Refresh textures covers them.
Measured: OBJ_00 with a tinted 4x test pack: 5 pictures, 2048x1024, G/B within 2 of the 1x texels; refresh back to 512.
Not covered: game-mode world billboards (gvmBoards; textures come from VRAM at run time).
Sheet tool: Stage list has Actors / Enemies / Weapons / Doors / Props / Sprites after the stages (room_info 100-105).

### Sheet tool versions + compose (2026-11-02)
Hover a texture on the Updated sheet and click (or C), or the row's scissors: that cut is kept as a version in
texture_pack_src/versions/<id>/<stamp>.png (versions.json = source + match). Library detail: Versions strip
(click = use in the target, x = delete to _deleted), Compose...: paint from any version / the original (@orig) / the
game's picture (@game) with a soft brush, Shift+drag = rectangle, 1-9 sources, [ ] size, Space peek, Ctrl+Z; Save
version / Save + use in game. Message log hides after 5 s; Info button reopens it.

## Match texture seams, option seamFix (2026-11-02, NOT THE GAME, default off)
seamfix.js (viewer + both dists), run from loadCat on room-like models only (ROOM_/LOC_/STG*_/CUT_). Status after the
user's rounds of feedback (mirror remap dropped: it broke pillars and made pews "a mirrored piece"):
- Seam blend: each face keeps its texels; along a broken edge it fades into the neighbour's texture unfolded across the
  edge (50/50 on the edge, band = 0.3 x the shallower face's depth). Pairs: same tile + coord, meeting at 95 deg or
  flatter, and either overlapping texel boxes or the same texel run along the edge (0/0 pillar front: u 1..13 above,
  u 81..94 below). Data c.sf per corner -> sfA/sfB attributes -> SEAM_BLEND in catalog_view.js otShader.
- Along-edge alignment (plank gaps): flat pairs only; shift <= max(3, 10% run), run change <= 6%, edge runs >= 16
  texels, moved texels inside the two faces' own boxes, no slivers (2 area / longest edge^2 < 0.1). Each rule came from
  a visible artifact in 0/0: pew feet stretched 30% (streaks), floor at the texture edge u 64 -> 63.72 (streaks), a
  sliver floor triangle bent by half a texel (streak).
- Corner colour weld: upright faces only; corners shared by blended in-plane neighbours get the mean baked colour
  (pillar front 47 vs 61/74 at the same corners = the hard line). Floors excluded: their corner colours are the pews'
  baked shadows (welding them washed the shadows out).
- 0/0: 20 aligned, 512 seams on 328 polygons, 81 corners welded, ~70 ms. All 221 rooms: 0 errors, max 96 ms.
- Test scripts: $TEMP/sf_test.js (one room), sf_all.js (all rooms), sf_pt.js / sf_pil*.js (face lookups).

## 2026-11-02 late: bevel, shading fixes, 3D candles (viewer + both dists)
- bevelOn / bevelAmt (bevel.js + catalog_view BEVEL): hard room edges (25..135 deg, same coord) shaded round in the fragment
  shader; normal and edge direction from derivatives of the posed view position. 0/0: 695 edges on 618 faces. Default off.
- seamFix colour weld now clusters (gap > 30 splits): averaging the panel tops (188) with the strip under the beams (73..88)
  smeared them grey. Root cause of the remaining hard shading lines = T-junctions (wall fans: a triangle runs -2300 -> -3000
  past the -2700 corner its neighbours use). sfTSplit splits them (26 in 0/0), sfShadeSeams fades the rest (61 edges).
- prop shadows: 'wall fixture' rule (small, > 1500 off the floor, touching a big vertical plane) - the church wall lamps no
  longer throw streaks up the wall.
- candle3d (candles3d.js, default on): the altar quad is replaced by 5 lathed candles + holders (3840 tris), texture =
  picture projected through the candle; meta.cd3 feeds the flames. Trap: 0/0 corner normals are all zero, the plane normal
  must come from the texel axes (first build came out 0 deep).

### 2026-11-02: seams between two pictures (seamFix)
- 0/0 side walls, y -3300 under the roof slope: plaster tile 7 meets wall tile 12 in one plane; colour blend (cb) was
  already there, the hard line was the texture change. seamfix.js now also pairs coplanar upright neighbours with a
  different tile (or same tile, disjoint texel boxes): blend only, mirrored samples inside the other face, never
  aligned/welded. sf entry is now 6 floats [u, v, w, ref u, ref v, tile of P]; catalog_view samples P's tile.
  User: "revert ... apply to wall seam area only": now only edges listed in SF.crossAt (room -> |x| / y line + the two
  tiles; 0/0: |x| 3500, y -3300, tiles 7/12) = 8 seams; all other seams as before (blending all 211 broke the room).
  Test switch SF.cross. 0/0 (all 211, first try): luminance step across the line 5..12 -> ~2 per pixel. All 221 rooms ok,
  max 492 ms. Stamps 1794970013 (viewer + both dists).

## FBX tools in both dists (2026-11-08; user "add the FBX tools to both app dists")
- web\: cat_glb.js, cat_fbx.js, cat_fbximport.js copied whole from re-tyrant/viewer (new to the dists, so the GLB
  room/catalog export works there too); hunks: catalog_view.js (RED.ready + corner fi tag), roomopt.js (roBase prefers
  mods/roomedit/), viewer.js (glb1/fbx1/fbx1max/roomGlb/roomFbx/roomFbxMax handlers), play.html (reOn checkbox, export
  room row, export row + expBack + fbxAnim, 3 script tags; catalog_view/roomopt/viewer stamps 1795000030).
  Script: scratchpad patch_dist_fbx.py (idempotent). The catalog_view wash-culling hunk of 2026-11-07 is NOT in the dists.
- app server.c: PUT /mods/roomedit/<ROOM>.json|.bin -> data\mods
oomedit\ (put_save rules, 64 MB; index.json and
  other names 403), then data\mods
oomedit\index.json rebuilt before the reply (roomedit_index). Exe rebuilt; old kept as
  Gun Survivor.exe.old-20261108-roomedit in app\ and both dists; server.c.bak-20261108-roomedit.
- Test (personal dist, srvtest on 47615, own tab, room 10/069): GLB ok; FBX Max / Blender dry import 984 matched 0
  changed; real save -> index {"ROOM_10_069":1}, room reloaded from mods/roomedit/, re-export + import 0 changed; curl:
  bad extension / index.json / ..\ PUT all 403. Test save deleted. Full dist: same patch, not run in a browser.


## Painted glass reflections (2026-11-11, NOT THE GAME)
User: 7/0 street windows "add reflections ... glass only", then the restaurant double door. These panes are opaque texels
painted into the wall texture (curtains), so the STP glass rule never saw them. glassrefl.js GLASS_PAINT: per room the tile
(page, bpp, CLUT), a texel box the face must lie in, and pane rectangles (page texels, inclusive) measured from column/row
brightness. ROOM_7_075 only (scanned 7_000/0E2/12A/1A9, D_16E: no face uses these images).
- windows CLUT 320,482 box u176-255 v128-255: panes u182-211 / 220-250, v129-186 / 192-246 (posts 180-181, 212-219, 251; bar 187-191)
- doors CLUT 368,482 box u72-134 v128-255: panes u81-105 / 110-128, v137-162 / 167-191 (mullion 106-109, bar 163-166, panel 192+)
Mask value 9 + attribute glrUv (page texel coords per corner, welded rooms mapped like the mask). Opaque meshes are now
scanned when the room has painted glass. Passes: planar/cube reflection (weight x GLR_PAINT_K = 2), darkening pass (15%,
on the pane texels themselves); never an occluder. 20 faces, 1 plane, 0.6 ms. A/B: frames unchanged, change confined to
the panes; shot GunSurvivor-App/shots/20261111/glass/7_075_windows_ab.png. glassrefl.js?v=1795300009 master + both dists (md5 equal).


## The flash after NORMAL in 16:9 (2026-11-11; gvmfx.js ?v=1795300011, fps.js ?v=1795300011)
User: "I also want the flash that follows after starting the game to be 16:9, it's 4:3 now". The flash (see "The title
flash after NORMAL", 2026-10-12) is a whole-screen additive box (semi, E1 mode 1, colour 255 fading by ~14 a frame,
VBlank 2964-3058 in the pane) in a full-frame list (fx.full: title, menus). Those lists are baked into the 320x240 fx
picture, and beside it the page shows #fpsHud, whose background is opaque black on busy screens (fps.js, busy ||
held || opening): fills drawn by fpsFillPass under it can never show there.
Fix: gvmfx.js also emits a full-frame list's whole-screen boxes (>= 300x220, not feedback, not bands) as fills marked
`full`; fpsFillPass skips them; fps.js colours #fpsHud with what those boxes make over black, in list order, by GPU mode
(0 B/2+F/2, 1 B+F, 2 B-F, 3 B+F/4, opaque F). Measured: the sides 255 -> 0 in 18 steps with the box.
Shot: GunSurvivor-App/shots/20261111/flash/normal_flash_16x9.jpg. Both dists patched by hunk.


## Music leak when the first movie is skipped (2026-11-11; gvmworker.js ?v=1795300012)
User: "when I press enter during first fmv cutscene, it abruptly plays the intro music fragment then switches to the
"I can't remember" screen". The VM skips the movie player 80014948 (fmvWait) and the page plays the mp4. The player
owns the drive (seeks to the movie, streams it, idle on return), but skipped, the drive went on streaming the
typewriter's XA music and the SPU kept its XA buffer: measured at the hook, cd.reading true, mode 0xE8 (XA bit 6),
4113 samples buffered. On fmvDone the mirror resumed with them until the game's next CD command.
Fix: the hook pauses the drive (reading off, sector events dropped, stat 0x02) and empties the SPU XA ring
(cdN/cdR/cdW 0, cdHold), and reports {reading, mode, xa} in the 'fmv' message. Measured (zero-gain analyser on the
output, full dist): typewriter peak RMS 0.0335; after the skip at 3 s, 0.0000 for the 7.7 s to the loading lines; the
game went on into 7/4. The CAPCOM30 hook found the drive idle (reading false, xa 0). Both dists patched by hunk.


## Stray camera frame at the hand-back after a cutscene (2026-11-11; gvmworker.js / fps.js / gamevm.js ?v=1795300013)
User: "a brief frame of misaligned camera appears before handing the controls to player" (7/4, after "who am I"), and
"I moved the mouse during cutscene". The mouse kept turning fps.g / fps.p while a script camera owned the view (unseen);
between the camera's release (cam.own 0) and the worker's hand-back (adopt -> sync++, fpsAdopt) the page drew its own
view at that drifted angle, then snapped to the game's facing. Fix: the frame message carries adopt (1 while the game
holds the player: cutscene, door, title, non-play; not headHold); while it is set fpsHoldView puts the view at the
game's facing (pyaw) and rest pitch every frame and the mousemove handler ignores the mouse (fpsHeld). The hand-back
sets the same values, so nothing jumps. Test (full dist): 95 synthetic mousemoves during the 7/4 scene (each turns the
view +57 units in play, checked) left fps.g on the game's facing (1024 -> 935 with the scene) and pitch -0.165; at the
hand-back (VBlank 7145) g 935 -> 935 and the camera quaternion unchanged. The pane ran ~1-13 page fps, so this checks
the state, not a frame-by-frame video. Both dists patched by hunk.

### Picked-up items cast no dynamic shadow (2026-11-11)
User: "the pickup item - all of them in any room, make it a rule to disable the dynamic shadow of an object when it's
picked up and rotating in the center of the screen". NOT THE GAME is unaffected (the game has no such shadow).
- Cause: fps.js envPropExtras (items in the lamps' dynamic cube pass, PSH_DYN) left items out only while the text box or
  item menu showed (GVM.B.text / menu), and that removed every item's shadow at once. During the spin before and after
  the text, the held item still cast a moving shadow on the room.
- Fix: fps.js gvmHeldItems() treats an item actor whose worker record has a parent coordinate (`sup`, +0x1CC, nonzero)
  as held. The pickup 80087784 hangs it under the view coordinate 0x800A8A08. gvmItemOpt uses the same test. Only that
  item leaves the caster list; items lying in the room keep their shadows. Lamp shadow maps (envShadow) already skipped
  items.
- Checked in the app (8/2 herb ITEM_15, pickup by walking in + action): at rest 1 item caster; from the pickup start
  sup = 800a8a08, held = 1, item casters 0, through the text. Not screenshotted: the pane was hidden, so no render frames.
- Ported by hunk to both dists, fps.js?v=1795300014.

### Input lag: the player's view no longer waits for the sound (2026-11-11)
User: "there is noticeable input lag during gameplay".
- Cause: the A/V sync in gamevm.js gvmClockPush. It holds the whole picture until the sound of that frame is heard
  (ck.av), on top of the clock's own base delay. Measured in 8/2 (hidden pane, so rough): base delay 15-35 ms, plus
  37-100 ms of wait for the sound. Mouse look was already immediate; walking, turning the body and the eye's bob all
  came ~0.1 s after the key.
- Fix (NOT THE GAME, option gvmLowLag, default on; checkbox under the picture-sync box, settings.js "Sound" row
  "low input lag (view ahead of sound)"):
  - gvmClock keeps a second clock (ck.Db) eased toward the target without the sound wait (ck.Tb), and stores its pair
    as GVM.V.
  - fps.js fpsCamera takes the eye from GVM.V while the player owns the view. The game's own picture pair is kept for
    script cameras (cam.own), pickups/hand-backs (L.adopt) and whenever the option is off. Actors, effects, the HUD and
    the 2D layer keep the sound's timing.
- Measured (8/2, walking -x): at the same moment the newest game frame had the eye at x -2880, the picture pair -2674,
  the view pair -2812. The view leads the picture by ck.vlag = 57 ms (the whole sound wait at that time); at rest all
  three agree (-3200).
- Not measured: felt latency end-to-end on screen (the pane was hidden, no render frames). Possible side effect to
  watch: world billboards at the muzzle (flash, sparks) are drawn ~60 ms behind the eye while moving.
- Ported by hunk to both dists; gamevm/fps/settings ?v=1795300015.
- Re-measured after the reboot (GPU back: renderer GTX 1050 Ti, 60 fps; app full dist on 47615, 8/2), key down to
  the first render frame where the camera moved, 3 trials each: option on 113 / 126 / 106 ms, off 200 / 198 / 179 ms.
  Inside that: the game itself moves the player on the third game frame after the press (+6 VBlanks; the pass after
  the press reads the pad, the next one moves), which reaches the page 82-93 ms after the key; the smooth clock adds
  ~25 ms more. Console estimate for the same chain: 5-7 VBlanks + one flip, ~85-115 ms, so with the option the view is
  at about the console's. Shots, hits and enemies still keep the sound's timing (unchanged).
- The 10 fps tab before the reboot was not this code: the pane's WebGL was "Microsoft Basic Render Driver" (Chromium's
  software fallback after the nvlddmkm resets at 01:27-01:28); a full app restart brought the GPU back.
- Shooting (user: "shooting laggy too"): click to the shot on the 2D layer was 224-233 ms (game fires at 92-117 ms;
  then the sound wait, then the 2D layer's one-flip hold, GVM.P = A). gamevm.js gvmOwn() now gives the view's pair in
  play only (no script camera, adopt, menu, title, trans, door, loading). It drives the eye, the 2D layer (fpsFx, fpsShells,
  fpsHud ammo), the world billboards (gvmBoardsDraw: muzzle flash, sparks, blood) and the muzzle flash light. Measured
  in 8/2: on 135 / 133 / 154 ms, off 225 / 233 / 224. Enemies' own animation still keeps the sound's timing, so blood
  can show ~60 ms before the enemy's flinch. Stamps gamevm/fps 1795300016, both dists by hunk.
- Smoothness regression (user: "it feels like the game has lost its smooth fps and smooth motion"): the view clock's
  target was the picture's (95th percentile of arrival need + 0.25) minus the sound wait. Alone it ran out of frames on
  the late 5%: the view stopped for a render frame and then jumped. Measured 8/2: game-time speed per render frame
  sd 0.42 (view) vs 0.07 (picture), 3.3% of frames still, 1.7% jumps. Fix: ck.Tb = the latest need of the last 90
  frames + 0.75 VBlank. After: view sd 0.043, picture 0.049, 0 still, 0 jumps, 60 fps; the view still leads the picture
  by 72 ms. Key to screen re-measured: 122 / 127 / 117 / 121 / 122 / 115 ms (game 98-112). gamevm 1795300017.
  Trap: any clock that drops a safety margin has to be re-measured for holds, not only for latency.

## Zombie headshot twist keeps the feet planted (zFeet, NOT THE GAME, 2026-11-11)
- A non-kill headshot sets the zombie's +0x368 = +-0x180 (800F9474 row 4; 800FAD74 clip 23: -0x180), decayed 0x20 a tick
  (12 ticks). The record's part callback 800FC6F4 (bank 0x8000 copy at 0x801046F4; stored in actor +0x894 by 800FC7B4) is
  called per model part from 8007F2A8 with a1 = 1 + 20 * part, a0 = that part's pose buffer (+0x44/46/48 rx, ry, rz):
  part 2 (head) ry += +0x364; part 1 (torso, hip pivot) rz += t and its ry saved in +0x36C; part 5 (legs root, child of
  part 1) rz -= t and ry += +0x36C. Model part k = actor coordinate list entry k + 1 (b + 0x2C + 8 * (k + 1)).
- Part matrices are Rx * Ry * Rz (tools/vm/twistorder.js on the live zombie: XYZ fit 0.0006, every other order >= 0.01),
  so the leg counter-rotation does not cancel the torso's: the legs tilt and the feet lift.
- gvmworker.js zFeetFix: part 5's local matrix replaced by D * U5 (D = L1^T * U1, U = the untwisted Euler), so the legs'
  world matrices are the untwisted ones; torso/arms/head keep the game's twist. Option zFeet (default on), checkbox
  after zombie jaw, settings.js NG row.
- Measured (tools/vm/zfeettest.js, s3_7 twice from the same state, poke 0x180 at f3): knee/shin origin drift vs the
  untwisted run 96.5 / 66.0 units game -> 0.5 / 0.4 zFeet; the head still moves 238 (twist kept). Picture:
  viewer/shots/zfeet_twist.png. Both dists patched by hunk; stamps 1795300018 (worker, gamevm, sound, settings).
- Trap: arrive('7/0') gives a sleeping zombie (mode 1, its tick never runs, +0x368 never decays); use the s3_7 savestate.

## 8/2 wine cellar ceiling + round lamps (roomFill, NOT THE GAME, 2026-11-11)
- User outlined the cellar of ROOM_8_0BF (8/2) on the model: no ceiling (black), lamps = four flat five-sided faces.
- Data: walls of the cellar reach y -4000 and nothing covers them; lamps are tile 20 (u 16..38 v 128..149, rgb 198)
  at y -3679, centres (-2002, 3) (-2002, 2002) (2010, 1998) (2010, -1), radius 200. Footprint: x -4000..4000 z -2000..4000
  + stair passage x -2800..-800 z -4000..-2000 (block x -800..850 z -2000..-800 solid). Cellar floor = tile 1 (u 128..255
  v 0..127, the whole roomopt packed rect; 47 texels per 1200 units).
- tools/cellarfill.py -> mods/roomfill/ROOM_8_0BF.json (271 quads): ceiling at -4000 in tile 1 (one repeat per 3200,
  colour 44), per lamp a 20-sided disc of the lamp's own texels at -3675 (radius 240, covers the game face), a 120-tall
  shade ring + top in the concrete, a 6-sided rod to the ceiling. Option = "fill room holes" (roomFill). Copied to both
  dists (index.json entry merged, not the whole file).
- Checked in the viewer (8766): ceiling and round lamps draw (1 rfill mesh). Not yet seen in game mode.
- 2026-11-11 user: "make the new ceiling 50 darker": ceiling vertex colour 44 -> 22 (cellarfill.py CCOL); both dists.
- 2026-11-11 user: "check the wine shelves, make sure they all have missing walls filled in". The bottle fronts are
  see-through, so every open cubby face showed black. cellarfill.py rack() checks each cubby face against the game model
  (plane, facing, covers the cubby centre) and adds only the missing ones, tile 15 wood, colour 28 (backs 18): 138 faces.
  Upper rack (y -2700..-1900, 2 rows, arm A z 3149..3999 / arm B x 3199..4049, 6+6 bays): all 24 floors, all 24 backs
  (the room wall stops at y -2700), arm A x 1859/2540 left walls, arm B z -190 (no divider at all), 1809, 2490, 490.
  Lower rack (y -1750..-249, 4 rows, depth 450, 4+4 bays): sloped floors exist; all 32 ceilings, 32 backs (z 3600 /
  x 3649), dividers x 2200, z 2150, z 150. Left-wall shelf (x -3500) is a closed front, nothing to add. 409 faces total;
  both dists. Shots: viewer/shots/winerack_upper.jpg, winerack_lower.jpg. Viewer note: world = (x, -y, -z) of game
  coords (fpsCamera), so the rack at game z 3149 is viewer z -3149.
- 2026-11-11 user: "recreate the bottle rows in 3D ... a single mesh imitating a row of bottles", "8 side cylinders as
  base": cellarfill.py bottles(), 380 bottles / 6840 quads. Each bottle lies along the depth, base out: 8-sided body
  + cone shoulder + neck, only the 5 sides facing up/out made; sides = tile 9 bottle column (u 137..145, v 251 base,
  229 shoulder, 224 neck, 216 mouth), base octagon = tile 17 bottle bottom (u 85.5 v 113.5 r 3.5). Upper cubbies:
  positions read off the game's front picture through the front face's uv->world map (tile 17 = 6 + 4 stacked,
  tile 18 = 5 + 1, tile 16 empty), r 50, on the cubby floor. Lower bays: 8 per bay, r 56, on the game's sloped floor
  (front y higher number = lower, so necks tilt up inward), vertex colour from the floor's front/back colours.
  ROOM_8_0BF fill now 7249 faces; both dists. Shots viewer/shots/winebottles_upper.jpg, winebottles_lower.jpg.
  (Correction: the 2319 / 1146-vertex meshes hidden for those shots were NOT other rooms but 0BF's own sections, the
  rack (OT 2) and the room (OT 0); never hide meshes for a shot, place the camera in the open instead.)
- 2026-11-11 user: "the 3d bottles are covered with original planes ... hide or remove them", "identical side textures
  ... lower shelves that have side textures on a plane". New roomfill field `hide: [game triangle index]` (roomfill.js
  rfPatch collapses those triangles to a point via the corners' .fi file index, so every per-corner table keeps its
  indices; roomfill.js ?v=1795300019 in index.html + both play.html). cellarfill.py hides 68: the upper fronts' flat
  bottle bottoms (tiles 17/18, frame re-made as 4 strips of the same texels) and the lower floor pictures (tiles
  9/10/11; tile 12's empty board laid in their place under the bottles). Lower bottles now follow the floor picture:
  one per bottle column (texel ranges between the dark gaps, FLOOR_BOTTLES), radius = half the column, and each side
  vertex takes the floor texel straight below it (least-squares uv(w, d) of the floor) -> from above identical to the
  plane. Bays the game draws empty (tile 12) have no bottles now. 284 bottles, fill 5597 faces; both dists.
  Shots viewer/shots/winebottles_upper_v2.jpg, winebottles_lower_v2.jpg (viewer, not game mode).
- 2026-11-11 user: "check drawing order, we have issues there" (OT colour view: rack red, our fill green). Two causes:
  (1) the game's rack is coordinate 0 = section STG8_0BF_1, OT 2, which the viewer draws with a 2-step OT depth bias
  (8 units toward the camera); our rack pieces were coordinate 1 (OT 0) and lost every touching depth test, so the
  boards and dividers cut into the bottles. Fix: rack(), bottles() and the front frames are coordinate 0 now (ceiling
  and lamps stay 1, the room's). (2) the lower bottles started 5 units in, but "up" on the sloped floor leans out of
  the rack, so every base disc stuck ~12 units out through the front board; now s0 = (5 + 2r|U_d|)/A_d, measured:
  nearest lower-bottle vertex 6.2 units behind the mouth, 0 in front. Both dists. Shot viewer/shots/winebottles_order_v3.jpg.

### 8/2 cellar barrels and crate sides (2026-11-11, NOT THE GAME)
User: "fix missing polygons on barrels". The three 8-sided barrels (lids tile 4 at y -999; bands tile 3 / 4 / 3 at
y -999..-700 taper, -700..-300 straight, -300..0 taper) had only their camera-facing staves: 30 of 72 band sides.
tools/cellarfill.py props() rebuilds each ring: lid octagon (lid triangles grouped by shared vertices; a 700-unit
distance grouping merged two barrels), bulge ring = lid vertex + 100 along the nearest 45-degree direction, every
point snapped to the game's own vertex within 25 units (the game's rings are hand-placed, off by 1-2 units, and
without the snap 9 existing staves were duplicated). Adds 42 sides (texels from a game side of the same band, coord
0) and the low crate's missing -x side (x -2120, 3 faces, the -1620 side's texels). Shots: shots/barrels_front.jpg,
shots/barrels_back.jpg. Both dists updated (file + index entry).

### 8/2 crate shelf far end (2026-11-11, NOT THE GAME)
The three-tier crate shelf on the left wall (x -3999..-3500, z 399..1999, tile 6) had only its z 399 end (triangles
600-609). props() copies those 5 pieces (crates v 104..134, plank gaps v 136..150, colour 29) to z 1999 with u
mirrored. Shot: shots/crateshelf_far_end.jpg. Both dists updated.

### 8/2 stair block sides (2026-11-11, NOT THE GAME)
The block under the stairs (x -2800..-800; slope y 0 at z 500, -520 at z -800, -999 at z -1999) had one side
triangle (1111: x -800, lower slope, tile 1 concrete, colour 37, coord 1); the rest showed black. props() adds the x
-2800 lower triangle and the quad under the upper slope on both sides (3 faces), u = 161 + |z+800|*41/1300 (mirrored
at z -800 so it stays in the concrete and meets 1111), v = 50 + (y+520)*19/520. Shot: shots/stairblock_side.jpg.

### 8/2 leaning crates, rack B end, floor strip (2026-11-11, NOT THE GAME)
- Leaning crates (x 3400..3900, tile 6; game 572-575, 682-687): 5 missing long/short sides + both x 3900 ends added
  in props() (LEAN rings), texels of the game's side of the same kind.
- Wine rack arm B end (z -850): game panel stops at y -1900 (524-527); below it only shelf-profile wedges 769-772,
  so the void behind the lower rack showed. Wedges hidden (PROPS_HIDE), panel continued to the floor in 5 bands.
- Floor: the game's floor stops at x 3500; the strip x 3500..4000, z -2000..-850 under the crates is filled (tile 1,
  u restarts at 200, coord 1). Shots: shots/rackend_crates.jpg, shots/crates_floor.jpg. Both dists updated.

- CORRECTION (same day): the arm B end was not short, it was one-sided. 524-527 and 769-772 all face +z (into the
  rack: the cubby/bay side walls), so from outside the whole end culled. Hiding 769-772 was wrong (they are the
  lower bays' inner walls) and is undone; instead an outer-facing panel (-z) covers y -2700..0 in 7 bands, as arm A's
  end at x -799 has both (inner 444-447/711-714, outer 642-645/626-637). Shot: shots/rackend_outer.jpg.

### 8/2 lower bay corner triangles (2026-11-11, NOT THE GAME)
Every lower-bay side wall (ends and inner dividers of both arms) is one wedge triangle in the game (front top,
back middle, front bottom); the bay is a rectangle, so the two corner triangles above and below each wedge were
see-through. props() finds all 56 wedges (tile 15, one x or z plane, two front corners 290-310 apart, apex 450-451
deeper) and adds both corners (112 triangles) with the wedge's texels extrapolated by an affine fit to its three
corners, apex colour, wedge's facing. Shot: shots/rack_bay_corners.jpg.

### 8/124 freezer: carcass hooks extended to cross rails (NOT THE GAME, option roomFill) - 2026-11-11
- The two carcasses are stage prop FX_0E008 (STG8 800F0FB4 at x 320, y -2800, z -1776 / 1200), swung by gvmSwingTick.
  The hook is a flat double-sided picture in the model (corners 240-251, model y 0..486, tile 1 u 128..158 v 136..189);
  model origin = hook top = the swing pivot. It ended 625 under the game rails (y -3500..-3425, x +-1450).
- tools/freezerfill.py: two cross rails at the rails' height, x -1360..1360 at z -1779 / 1197 (hook planes), rail profile
  and texels, no end caps (inside the rails). ROOM_8_124 now 21 faces (3 under-ceiling rails over the hook pictures + 2).
- viewer/hookext.js wraps actorPose: per pose, a strip from the hook's posed top edge (corners 240/241) straight up to
  game y -3450, uv = the picture's top row v 136 (the 6-texel stem; rest transparent), carcass material. Follows swing
  and turn in game mode. Script tag after tyrantmod.js in index.html and both play.html. Shots: shots/freezer_hooks_*.jpg.

### 8/124 freezer: vent vapour (NOT THE GAME, option ventVapour) - 2026-11-11
- viewer/ventvapour.js: own rAF loop, both modes, room by cur.d.id (ROOM_8_124). Sprites with the fx_common "bubble" frames
  (the STG2 machinery steam's), 5 puffs/s, max 40, from 160 off the duct grille (x -1696, y -3420..-3080, z -5900..-100),
  drift +x slowing, sink slightly, grow 200 -> 850, opacity peak 0.45 x texel alpha, frames played over the 3.2-4.6 s life.
- Spawning 20 off the wall: camera-facing quads half inside the wall were cut by its depth -> almost nothing showed.
- Measured (1128x956 view at the grille): ~10% of pixels change, mean 7 levels per channel, max 123 = barely visible.
- Checkbox after "3D candles" in index.html / both play.html, settings.js F10 entry + WHY, ?v= bumped.
  Shots: shots/freezer_vent_offon.jpg, freezer_vent2_offon.jpg.

### 0/03C church ceiling black patch (NOT THE GAME, option roomFill) - 2026-11-11
- The ceiling (y -3000, tile 56, 1500 grid) has every dark-half corner at colour (8, 8, 0) except quad x -1500..0,
  z 3000..4500 (triangles 704/705): its z 3000 edge is (0, 0, 0) on the disc, so it shades to black and reads as a hole
  beside the lamp square. tools/church03cfill.py hides 704/705 and redraws the same quad (tile, texels, flags 2,
  section 1) with that edge (8, 8, 0). Shot: shots/church03c_ceiling_beforeafter.jpg. Copied to both dists.

### 0/03C bookshelf as a 3D relief (NOT THE GAME, option roomFill) - 2026-11-11
- The bookshelf (box x -3000..-2500, y -1100..0, z -1500..-600) has a flat front picture: triangles 252-257, tile 27,
  u 0..102 over z, v 0..126 over y. church03cfill.py shelf3d() hides them and builds a depth relief from the texels:
  frame/shelf boards (cols 0-3, 100-102; rows 0-3, 40-42, 79-81, 118-126) at x -2500, books (luma >= 30, specks with
  < 2 book neighbours dropped: 2478 texels) at -2530, background on a back panel at -2950. Same-depth texels merged
  into rectangles with the game quad's own linear mapping (head-on = the game picture); a wall wherever neighbours
  differ in depth, textured with the front texel's row/column stretched along the depth. Colours: the quad's per-row
  colours (102 / 102 / 85 / 33 at v 0 / 40 / 82 / 126) x facing shade. 1401 quads. Shot: shots/church03c_shelf_offon.jpg.

- 2026-11-11 0/03C bookshelf, slanted (NOT THE GAME, roomFill): "merge the steps into slanted edges" -> church03cfill.py shelf3d() traces each book clump outline, Douglas-Peucker 0.8 texel, ear-clips the front, one slanted wall per outline edge; 662 faces (per-texel version 1401, kept as shelf3d_steps()). Copied to both dists. User then asked for the front texture to model it themselves: re-tyrant/exports/church03c_bookshelf/ (103x127 + x8 PNG, README with placement).

- 2026-11-11 0/03C bookshelf = the user remodel (NOT THE GAME, roomFill): "put it in the room instead of the relief" -> church03cfill.py shelf_remake() reads exports/church03c_bookshelf/remake/BOOKshelf_remake01_textured.obj (Max cm -> game: gx=-2500-Y/s, gy=-550-Z/s, gz=-1050+X/s, s=1008/1100), hides the whole game bookcase 238-257, 604 tris; colours: game top/side greys on the outer planes, CK by height x facing inside. Reliefs kept unused. Both dists updated.

- 2026-11-11 0/03C book covers (NOT THE GAME, roomFill): "generate some covers for the books to match". church03cfill.py: each spine (front face) finds its side faces by the shared front edge; along the long edge = cover (110), short edge / back = page edges (109). 8 generated grey cover designs + a page strip painted into tile 27 u 104-255 v 0-127 (no game face samples them) via the new roomfill "paint" field (roomfill.js rfDecode/rfPaintApply, applied after load + after each VRAM write in gamevm.js); tint per book = spine mean colour / design mean, through the vertex colour. Packed (optimised rooms) atlas has no rect there: faces carry "alt" uv (the projected one). Bug caught: case faces first stored the slot index (0-2) as tile -> pale case; fixed. Both dists patched by hunk, ?v=1795300100. Sheet: exports/church03c_bookshelf/remake/covers_paint_x4.png.

- 2026-11-11 0/03C bookcase back wall cleaned (NOT THE GAME, user: "clean up the back wall of the bookcase. Use the background as the basis, just to remove the books"): tools/shelfclean.py masks the picture's books (luma >= 15; the background dithers 2.7/10.7, dim books 18-29, so 30 left ghosts), grows the mask 1 texel and fills it per compartment (harmonic fill + grain sampled from real background texels). church03cfill.py paints it into tile 27 at v+128 (BACK_DV, 103x127, second paint entry); the 3 back panels (x -2938) read it, with alt = the old uv for the packed atlas. Data only, no JS change. Shot: viewer/shots/church03c_shelf_backclean.jpg.

- 2026-11-11 0/03C books shadow baked (user: "the books are too bright, bake the shadow for them"): church03cfill.py ray-traces 160 cosine-weighted rays per book corner against the bookcase + books (940 corners, ~19 s, numpy Moller-Trumbore); rays escape only through the open front. Corner colour *= 0.22 + 0.78*ao. AO min 0.00, median 0.01 (book sides pressed together), max 0.78 (front spines). Data only. Shot: viewer/shots/church03c_shelf_ao.jpg (top before, bottom after).

- 2026-11-11 0/03C book edge seams (user: "fix the black pixels on the edges of the books so the transition from cover to the edge is seamless"). Three causes, all fixed in church03cfill.py:
  (1) the cover and pages uvs ran to the block boundary (x0-.5..x0+W-.5); point sampling hit the empty 2-texel gaps between designs. They now span texel centres x0..x0+W-1, and the gaps are edge-extended (distance_transform_edt indices).
  (2) The designs' own dark rims (board edges -18, hinge -28, the pages' 90-grey end columns) were removed or softened.
  (3) The spines kept the user's picture rectangle, which includes the picture's black outlines between books; 54/55 spines are now shrunk to the bbox of their luma >= 15 texels.
  Shot: viewer/shots/church03c_shelf_seams_zoom.jpg (left before, right after).

- 2026-11-11 0/03C curved spines (user: "pay attention to curved spines, they still have black pixels"). A bent book is a slanted strip in the picture, so no uv rectangle avoids its outline. Fix: a copy of the picture with every dark texel (luma < 15) replaced by its nearest book texel (distance_transform_edt), painted into tile 27 at u+104, v+128 (SPINE_DU, BACK_DV). All 55 spine faces read it, with alt = the picture uv for the packed atlas. Shot: viewer/shots/church03c_shelf_curved_zoom.jpg (brightened x2.2; left before, right after).

- 2026-11-11 0/03C prop shadows (NOT THE GAME; user: "work on the prop shadows in this room ... benches, tables, bookcase, arcade machines", "not only contact AO, but the prop shadows like we did in the prison room with the enhanced lighting"):
  - Room AO baked: mods/roomao/ROOM_0_03C.rao (rad 500, pow 115, str 136, 128 rays; 1024x724, 65 KB, 39.5 s, errMean 2.27).
  - Casters: the fit cast from 4 lamps: one 880 above the ceiling; one inside the pinball's back box (I 15.5, r0 162, it dominated the weights there); one at floor level. The room's light is one lit ceiling panel at x 0, z -3000 (ceiling corners 178/255; its twin at z 3000 is dark). envlights.js ENV_ROOM_LAMPS.ROOM_0_03C now replaces them with one lamp 200 under that panel (r0 3500).
  - Strength: PSH_FRAG strength = 0.4 + 0.45 * probe, so this dark room sat at 0.4. A new room-lamp field `shade` (fps.js, through the probe texture) fixes it, here 0.8.
  - Result: bench and table shadows are clear. The arcades, pinball and bookcase cast only faintly, because the floor is dark and they stand against walls far from the panel.
  - Both dists: hunks in envlights.js and fps.js, play.html ?v=1795300200; web/mods/roomao/ now holds ROOM_0_03C.rao and ROOM_0_000.rao.
  - Shot: viewer/shots/church03c_prop_shadows.jpg (left: plain; right: enhanced + panel lamp + shade + baked AO).

### 0/03C ceiling lightmap (2026-11-11, NOT THE GAME, roomFill)
User, in order: "fix the penumbra"; "much brighter than it's supposed to be ... doesn't take any lighting from the walls, sconce";
"the light bleeds on the ceiling where the wall goes"; "your ceiling is too dense ... bake the lighting over it"; "light maps ...
require a second UV set"; "color artifacts and the seam"; "the light bleeding where it's supposed to be covered by the wall".
Cause: game vertex colours (k,k,k-8) on a 1500-unit grid: 192 at the panel (0,-3000)/(0,-1500), 149/96/56 out; one triangle
192 -> 5 = the hard diagonal penumbra. PS1 vertex light has no occlusion: the corners behind the partition wall (z 1400..1600,
x -500..3000, ceiling to floor, faces 356..381) carry the near lamp through it ((0,1500) far = 33, the wall's far face 133 at the top).
Fix (final): a LIGHTMAP over the game's own 72 ceiling triangles (no new triangles, hide = the shelf only).
- tools/church03cfill.py ceiling_lightmap(): one chart x -3000..3000, z -6000..6000, 50 units/texel, pad 2, 128x256 PNG (10.4 KB)
  in ROOM_0_03C.json "lightmap": {w, h, png, tris: [{t, uv x3}]}. Byte = light, 0x80 = 1.0; rgb = G, G, G x 0.94.
- Field (ceiling_relight): bilinear on the game grid, node = nearest sample; samples = the game's ceiling corners + wall tops x 0.343
  (the game's own ceiling/wall-top ratio under its lamp) where brighter. Three fields: near side, far side, whole ceiling.
- Behind the wall (x -500..3000) each side keeps its own field, blurred without crossing (masked gaussian, 6 texels); the far side's
  leaked samples are dropped (row z 1500 takes row 3000). Past the open end x -500 the split fades into the whole-ceiling field
  over 750 units (light rounds the end). Measured at x 0: 66 in front, 6 behind (was ~46 with one field); the step sits under the wall top.
- roomfill.js: rfLightmapTex -> CanvasTexture (flipY false, linear, clamp) in RLM_U; rfPatch tags game corners .lm by file index.
  catalog_view.js: attribute lmUv (vec3, z = 1 uses the map); SEAM_BLEND: vc = texture(rlmTex) x 255/128, and the vertex shader
  sets vColor = 1 for those corners.
Lamp half (user: "there should be some kind of light fall off in this part as well"): the game's near corners fall in bands with
the distance from the panel (195 / 152 / 99 / 59 / 8), and nearest-node bilinear held each band flat for 1500 units. ceiling_near():
distance to the panel square, x scaled 1.30 (fitted, fewest band inversions), isotonic values, one knot per band, PCHIP; max with the
wall-top glow. Profile at z -2500: 195, 186, 160, 116, 83, 57 at x 0..3000 step 500 (was 195 flat to 1500, then 152).
Traps: (1) SEAM_BLEND divides by vColor AFTER three.js multiplied by it, so the game's blue 0 could never come back = yellow
ceiling; vColor must be 1 where the map lights. Yellow pixels 7548 (game) -> 0. (2) a per-side split at z 1500 over the whole
width drew a seam where no wall hides it (the wall spans x -500..3000 only). (3) PCHIP flattened every lit node (band 20 vs 34).
Superseded on the way (kept in the file): 6x6 subdivision (2592 tris, gaussian fit P 223 too bright), texel-copy bake
(_uv_busy/ceiling_bake). rfPatch triangles must be [a,c,b,b] (it draws v0,v2,v1).
AO .rao re-baked when the triangle set changed (now the game's own set + shelf; status ok). Shots: viewer/shots/church03c_ceiling.jpg,
church03c_lightmap_wall.png. Both dists: roomfill.js + catalog_view.js by hunk, play.html v 1795300300/1795300400, JSON, index, .rao.

### 0/03C parquet re-hued to wood (2026-11-11, NOT THE GAME, roomFill paint)
User: "fix the purple pink hues in the texture? Doesn't look like wood at all". Floor = tile 54 u 192..255 v 128..191 (4bpp, CLUT
656,204; only the 72 floor triangles sample it): 11 colours, 8-bit 24..65, hue = 5-bit quantisation noise: (32,24,24) and (41,24,24)
hue 0 (pink, 32% of texels), (24,24,16) hue 60. church03cfill.py floor_wood(): hue -> 29.8 (pixel-weighted mean of the tile's own
15..45 deg colours) + 0.3 x own offset, saturation and luma kept: hues 0..60 -> 21..39, still 11 colours. Written as roomfill paint
(first paint over texels the game DOES sample; re-applied after every VRAM write). Not in the optimised-rooms packed atlas (paint is skipped there).
Joints (user: "improve the edges of the floor tiles so they are a little bit more readable"): the game draws the block joints as one
dark texel line at rows/cols 0 and 32 with a light line before it (31, 63), luma 26 vs boards 32. FLOOR GROOVE 0.7 on the joint,
LIP 0.88 on the texel after it, EDGE 1.15 on the light line: joint 18 vs boards 31 (0.55/0.8/1.25 tried first: 14, too strong).
Then (user: "that's too much and the tiles don't match"): every 1500 floor cell shows one 32x32 block (u = lo + 31 x z fraction, v
along x), but 13 corners in 7 cells (x 0..3000, z -3000..1500) hold 31 where the block starts at 32 (62 for 63): those cells showed
the neighbour's light edge texel and their joint one texel off, which the stronger joints exposed. church03cfill.py floor_uvfix() ->
roomfill "uvfix" [{c: file corner, uv}] (roomfill.js rfPatch, uv only: no triangle change, AO stays valid; ?v=1795300500 in
index.html and both play.html). Joints softened to GROOVE 0.8, no lip / edge change. Contrast x2 and the arcade-end light: user said no.

### 0/0A4 trap door planks aligned with the floor (2026-11-11, NOT THE GAME, roomFill uvfix)
User: "align trap door texture to match the floor pattern". Floor = tile 15, u = (x - 2250) x 0.042, planks every ~14 texels
(~335 units). Trap door (x 3250..5249, z -10499..-6999, tris 899..902, 907..910) = tile 23, planks every ~16 texels, mapped
MIRRORED across the planks at ~390 units: joints and bevels did not continue. tools/trapdoor0a4.py: u = -134.07 + 0.04835 x,
fitted so trap joints 14.5..96.5 land on floor joints 34.5..120.5 (max 1.03 texels = 21 units off), same direction; v unchanged.
mods/roomfill/ROOM_0_0A4.json = faces [] + uvfix (24 corners). Both dists: JSON + index entry.

### 0/0A4 corridor windows moved to mid wall depth (2026-11-11, NOT THE GAME, roomFill uvfix + p)
User: "move windows deeper to the middle of the wall thickness". The 4 windows (tiles 11..14, triangles 363..378) were
pictures in the wall's inner plane x -3750; their opening (tile 3, 32 triangles) ran x -3781..-4152 behind the glass. Now
the pictures sit at x -3951 (midway -3750/-4152) and the opening's inner corners come forward to -3750 (closing the
31-unit slot the picture used to cover), uv extended along the face plane (affine fit per triangle, clamped to the
half-tile). roomfill.js: a uvfix entry may carry p: [x, y, z] (file coords) and/or uv; triangle set unchanged.
tools/trapdoor0a4.py writes both the trap door and the windows (120 entries). Both dists: roomfill.js hunk + JSON + index.

### 0/0FF table lamp as 12-sided cylinders (2026-11-11, NOT THE GAME, roomFill faces + hide)
User: "make lamp 12 sided cylinder based". The game's lamp (centre x 2750, z -5750) is 48 triangles: hexagonal base
(tile 3 top + tile 33 side, r 100, y -990..-950), 4-sided stem (tile 33, r 10, y -1230..-990), hexagonal shade (tile 34,
r 131.5 at y -1480 to r 200 at y -1230) and its top fan (tile 4). tools/lamp0ff.py hides them and adds 60 quads (12-gons,
caps as fans of degenerate quads): uv = the game's own planar map fitted per part (sides in x,y; caps in x,z with z
squeezed by cos 30 so the circle samples the hexagon's texels, v stays 64..127 / 128..190), vertex colour fitted by
height (sides) or radius (caps), winding by the game's rule measured on its triangles. Both dists: JSON + index entry.
Trap: the roomfill index is read once at page load; a new room's fill needs a reload.
Sconces (same day, "do the same treatment for sconces"): the 2 wall sconces (x -4300, z +-3000) have a 4-sided shade
(diamond r 80, tile 25, y -2050..-1800, open top) and a 2-triangle bottom cap (tile 4); both now 12-gons from the same
script (48 quads, 20 more game triangles hidden; 108 quads / 68 hidden in all). The bracket (tile 24, flat double-sided
picture at the x -4380 vertex) stays. Trap: the caps' corners are all on the rim, so a colour-by-radius fit is rank
deficient and lstsq put the centre at ~0 (black); a constant mean is used when the radius has no spread.

### 0/0FF library bookcases in 3D (2026-11-11, NOT THE GAME, tools/books0ff.py via tools/lamp0ff.py)
- **REJECTED and REVERTED 2026-11-11** (user: "that's a disaster, revert the bookshelves to original state"). lamp0ff.py BOOKS = False;
  ROOM_0_0FF.json is back to lamp + sconces only (108 quads, 68 hidden, no paint) in main and both dists. books0ff.py kept, unused.
  Lesson: silhouette extrusion of a 128x64 PS1 picture reads as jagged cardboard up close; do not retry this approach.
- Game: two flat walls (z 3000 faces +z, z 5500 faces -z), x -500..4500, y -2250..0, 4 bays x 4 blocks per wall, one
  128x64 texel block per quad (tiles 26..30). The back of every shelf opening is exactly (8,0,0): openings = its large
  components, frame = the rest, books = non-bg texels with max channel >= 16 standing on the shelf.
- Fill: frame fronts (greedy rects), each opening's underside/shelf top/sides to depth 330, a plain back quad, book
  silhouettes per opening (column heights, single dips filled, Douglas-Peucker 2 texels) as fronts at depth 45 +
  extrusions to 330. Every piece is clipped at the 64-row block seams (one tile per face). 64 game triangles hidden.
- Repeats: the game reuses ~10 blocks over 32 quads; every other use of an identical book row is mirrored (28 of 64).
- Covers (user "don't forget book covers"): the 0/03C designs (church03cfill._cover_designs) painted at tile 14 (0,0)
  136x124 (no game/fill face samples there, _uv_busy = 0). Steps (the taller book's exposed side) = a design tinted by
  that book's spine colour; tops = the page strip at shade 0.36 (0.6 glared). Painted faces carry `alt` (the picture
  uv) for the packed atlas. 3878 painted faces.
- Count: 7617 triangles for the bookcases; whole 0/0FF fill 7725 quads, 132 game triangles hidden. JSON 2.7 MB.
- Deployed to both dists (data only: ROOM_0_0FF.json + index entry; their roomfill.js already has paint + alt).

- 2026-11-11 roomfill ROOM_0_165 (Church B1F): both ceiling lamp shades 12-sided (outside tile 6 + inside tile 12), top closed (cap uv on the shade rim: the picture middle is transparent), stem + socket + 8-sided bulb, game uv/colours, tools/lamp165.py; in both dists. NOT THE GAME.
- 0/165 lamp drawing order: added parts are coord 1 (OT 0); coord 0 = OT 2 is pulled 8 units toward the camera by the OT bias and drew the stem through the cap.
- 2026-11-11 roomfill ROOM_0_193 (Church B1F): ceiling lamp cover 12-sided (outside tile 6 coord 0 + inside tile 22 coord 1, hexagon vertices keep their game uv, added rim points take the edge-mid uv), cord a 6-sided cylinder, bulb untouched; each cover sector cut into 4 bands along the slant (OT 2 is painter-sorted per face centroid: one long fan triangle sorted behind the bulb). tools/lamp193.py; in both dists. NOT THE GAME.
- catalog_view otlDecal is now same-facing only (w.n.dot(n) > 0.999, was Math.abs): the 193 outer cover (ot 2) lies on the opposite-facing inner cone (ot 0), was taken for a decal (stencil 1, room-OT layer) and the ot 2 bulb drew over it. 0/0 and 8/0 signs still decals (1 and 2 meshes). catalog_view.js?v=1795300800 (viewer index.html, dist play.html).
- 2026-11-11 ITEM_22 (Church's Rear Key, 0/193) drawn 10% smaller and 10% darker: events.js ACTOR_LOOK {model: {scale, dark}} (mesh scale about the actor origin, material colour x dark over the GTE-lit vertex colours); events.js?v=1795300900; both dists. NOT THE GAME.
- 2026-11-11 coplanar inlays (catalog_view catInlays, called in catLoad after the coincident-copy layers): a quad whose centroid lies inside a larger (1.5x) coplanar same-facing quad of the same OT gets layer = host + 1 (+2 units OT bias). 2/05F mansion windows (tiles 21/22 on the wall quads) z-fought: 7232 px changed at the user's view, 0 between two frames of the old. Catches 27 quads in 8 rooms (2/05F 16, 3/000 2, 3/37B, 4/10A, 5/19C, B/19B 3, C/0AD 2, C/269). catalog_view.js?v=1795301000; both dists.
- 2026-11-12 roomfill ROOM_1_04D (Cavern): shelf unit x -3500..-2250 z -3999..0 filled: board tops at y -1100/-399 (the game left holes under/around the boxes) rebuilt whole on the game's board uv (two 2000-deep halves, u 0..63 along z, v 64..111 along x) with colours sampled from the game corners; undersides at -1699/-999/-300 (0.6 x top colour); top of the top board; post faces into the shelf (the game has only the front + z=0 frame); back wall x -3500 bands behind the board edges and under the bottom board, end wall z -3999 under the bottom board (tile 19, coord 1). The floor under the shelf IS in the game (762..767) at vertex colour 10..18, i.e. near black; the void was the missing wall band. Ceiling lamp hat + spire + glass 12-sided (hexagon corners keep their uv, added corners edge-mid uv; cap uv from an affine fit, residual 0.33 texel). 1097 quads, 89 game tris hidden. tools/fill1_04d.py; in both dists. NOT THE GAME.
- 2026-11-12 ROOM_1_04D follow-ups: buckets (tile 11, 260..283, upside-down octagons, game draws only the 4 front facets) rebuilt: each facet a 3x6 grid with bilinear uv/colour/position between its 4 game corners (the facet uv is a trapezoid, top 7 texels / bottom 12, and the game's two affine triangles kink the stripes on the diagonal; visible in the game's own faces too), back half = the grid mirrored across the axis plane, plus an 8-gon lid at y -1599 from the top-row uv. Blue boxes (tile 12, 284..287): lid at y -799 from the front's top texel row (v 240..241) per box, back and far end from the game's front/end mapping. 1563 quads, 113 hidden. In both dists.
- 2026-11-12 ROOM_1_04D reduced (user: "only fill in missing triangles, not subdivide it to hell" -> standing rule): game board tops kept; holes at y -1100/-399 found as the uncovered faces of the boundary-edge graph (mesh boundary + uncovered rect border) and ear-clipped (20 + 3 tris, areas 2259034 / 1763475 = exactly the missing area); undersides and the top board 1 quad per uv half; buckets keep the game's 8 front tris, back = the same tris mirrored (the game's own affine uv kink stays), lids kept; lamp 12-sided bands 1. 214 quads, 44 hidden (lamp only). Supersedes the two lines above. Ear-clip trap: a vertex lying ON a candidate diagonal must block the ear (>= 0 test), or the clip overlaps and gets stuck.
- 2026-11-12 ROOM_1_04D lamp glass uv (user: "the lamp texture doesn't line up"): tile 13 measured in the atlas = glass u 64..81, one vertical bar u 82-83, glass 84..87, horizontal bars v 190-191 / 206-207. The halves split at the face midpoint put the bar on every other 12-gon face, off the edge, and the frustum bottom row (u 71..80) slanted it. Now each hexagon face maps u 64..84 (midpoint 74): the bar sits on the 6 hexagon corners, and the frustum keeps the top u at the bottom so the bars run straight onto the cap. Same quad count (214).
- 2026-11-12 ROOM_1_04D lamp reverted to the game (user: "revert the lamp to original, export original"): LAMP12 = False in tools/fill1_04d.py (the 12-sided build kept, switched off); no game triangle hidden now, 154 quads. The game lamp (cover = hat 26..37 + spire 536..539 tile 3, glass 342..369 tile 13) exported as OBJ/MTL/PNG by tools/export_lamp04d.py to re-tyrant/export/ROOM_1_04D_lamp(.zip) for the user to remodel.
- 2026-11-12 ROOM_1_04D lamp = the user's own 3ds Max remodel (Fixed_lamp.fbx, copied to re-tyrant/mods_src/): tools/fbxbin.py (binary FBX 7.x reader) + tools/import_lamp04d.py, LAMP_USER = True in tools/fill1_04d.py. Max vertex (X, Y, Z) -> game (X, -Z, Y) (object PreRotation -90 X; Lcl Translation ignored, geometry still centred on the lamp axis); uv texel = U*256 - 0.5, (1-V)*256 - 0.5 on the exported tile pages (cover tile 3, glass tile 13), unrounded; colour from the nearest game corner of the same part; n-gons fanned, FBX CCW -> roomfill [A, C, B, B]. Cover 126 + glass 52 tris, all facing out (measured); the game lamp (44 tris) hidden; room fill 332 quads. To update: re-export over mods_src/Fixed_lamp.fbx, run tools/fill1_04d.py, redeploy.
- 2026-11-12 ROOM_1_04D lamp reimported (user re-exported Fixed_lamp.fbx 03:45): now one object, per-polygon materials; tools/import_lamp04d.py takes each polygon tile from its material texture file (lamp_cover.png = 3, lamp_glass.png = 13). Cover 294 tris (150 outer + 144 inner shell, measured), glass 52; room fill 500 quads, game lamp (44) hidden.
- 2026-11-12 ROOM_1_0B0 ceiling: tools/fill1_0b0.py fills the 50 missing 1500x1500 cells at y -3000 (one quad each on the game grid, 112.5M of 217.8M ceiling area; game had 46 cells = 103.5M). Tile 8 uv blocks copied from the nearest game cell, corner colours from shared game corners, other corners 0 (the game ceiling dark value: dim). Beam strip z -3200..-3000 left alone.
- 2026-11-12 ROOM_1_0B0: the beam at z -3200..-3000 is two hanging walls with no top, so the ceiling showed black between them (user: missed the spot). Added the strip at y -3000, one quad per 1500 column (6), uv = last 200/1500 of the cell before it; fill now 56 quads.
- 2026-11-12 ROOM_1_0B0 stair passage (x 4500..6500, z 9000..10500): the side walls stop at the straight line (4753,0)-(6500,-1135) above the steps, leaving a black saw-tooth over every tread (gap up to 175 at the top). Filled with one quad per tread per wall (14), uv/colour from an affine fit of the owning game wall triangle (269 / 270). Fill now 70 quads. The black opening at the top (x 6500 above y -960) is not filled: it is the way out.
- 2026-11-12 Water ripples (NOT THE GAME, option waterFx "water ripples", default on; waterfx.js?v=1795000104, settings.js?v=1795000102, viewer + both dists). Stage 10 gutter water (10/000, 10/069, 10/0D2: flat sheet at game y -599, the room loop clip slides it) found as the room meshes whose every corner is at that y. GPU wave equation on two half-float targets (cell 48 units, 18 steps/s, damping 0.986; 125x875 cells in 10/069), pushed where actor bodies cross the surface (posed vertices within 70 of the water line; one point, or two at +-1 sd of the spread = the legs, matched to last step by nearest) and in play at the camera xz; push grows with speed. The water material (base + STP pass) gets a chained onBeforeCompile: texture lookup bent by the slope (clamped to its 256 tile; off for a packed atlas), plus diffuse/specular/rim taken RELATIVE to flat water, so still water and option off are the game picture. Splashes = fx_common set "splash" frames 9..13 above 420 units/s. WFX.pokes.push([x, z, s]) pokes the field (tests). Trap found: the first try had 32-unit cells, about 1.4 texels of this water texture (64 texels per 1500 units): rings were invisible until the gain went x6; size the cell to the texture, not to the room. Not done: 3/33A and 11/05C flat loop sheets (other water?) not listed; shots into water do not poke yet.
- 2026-11-12 Water ripples made game-like (user: "looks too real", "keep this version as a second option"). Default now: the field read once per water texel (world xz snapped to 1500/64 = 23.4 units), the texture bent by whole texels, no Fresnel rim, one flat highlight step, and the change added in 5-bit colour steps (floor(d*31+.5)/31). The first look is option waterFxSmooth "smooth water ripples (not the game)", default off. waterfx.js?v=1795000105, settings.js?v=1795000105 in viewer + both dists.
- 2026-11-12 water ripples calmer (user: "waves too active"): hz 12, damp 0.95, push 0.08, rad 120, still 0, gain 3, splashV 700. Measured with a body wading at 600 u/s: 4.2k of 109k cells over |0.02| (was 84k), rms 0.03 (was 0.21). waterfx.js?v=1795000107.
- 2026-11-12 water texture sway (user: baked-in waves should move with the ripples): with waterFx on the texture lookup sways up to WFX.drift = 1.25 texels (two slow crossing world-space waves, whole texels in the game-like style), clamped to the face's own 64-texel block because the water picture's blocks do not wrap (measured on 10/069). 33% of screen pixels change per 0.5 s vs 12% without. Off = the game. waterfx.js?v=1795000108.
- 2026-11-12 water noise from the water's own texture (user: "I wanted diffuse to be the base for water noise", then "increase resolution 1 time"): wfxBake copies each 1500-unit water cell's whole 64-texel atlas block into one sheet (256x1792 on 10/069) and gives each vertex its sheet coordinate (cell*64 + atlas texel in the block), so with no sway it is the game texel for texel (0.03% of pixels differ, polygon edges only). The lookup is swayed by two drifting, scaled copies of the sheet's own brightness (WFX.noise 3 texels, normalised by the mean brightness difference) plus the ripple slope; game-like style moves in 1/WFX.res = half-texel steps. 62-70% of the water pixels change per 0.5 s. waterfx.js?v=1795000112. Original texture dumps: re-tyrant/captures/water_10_069_*.png.
- 2026-11-12 water noise smoother (user: "still too pixelated"): WFX.res 2 -> 4 (quarter-texel steps) and the noise reads a bilinear copy of the sheet (WFX.B2); the final colour lookup stays nearest, still water still the game (0.03%). waterfx.js?v=1795000113.
- 2026-11-12 water darker, fewer highlights (user): with waterFx on the water is x WFX.dark 0.75 and the ripple highlights x WFX.hl 0.35. Screen mean 27.8 (game) -> 23.2, p99 43.3 -> 36.7. waterfx.js?v=1795000114.
- 2026-11-12 night water (user: "match night time, maybe reflecting environment ... dark water with rare highlights from light sources"): with waterFx on, water x WFX.dark 0.45; the room mirrored about the water (glassrefl.js glrMirror, half res, from the water mesh's onBeforeRender, main camera only, water/helpers hidden in it) bent by the noise + ripples; added as reflEnv 0.35 of everything plus only the parts brighter than reflKnee 0.45 x reflHl 2.2 (lamps), Fresnel 0.35..1; the ripples' own highlight off. Base pass only (STP pass #define WFX_STP, own program key). CPU 0.3 ms/frame; GPU not measured (glass planar at half res was +1.2 ms). Shots: re-tyrant/captures/water_night2_cmp.png. waterfx.js?v=1795000116.
- 2026-11-12 lamp glints (user: "I don't see lamp reflections", waterfx.js v=1795000118): the night reflection and the lamp glints were behind #ifndef WFX_STP, i.e. on the base water pass only, and that pass has alphaTest 0.75 while every stage 10 water texel is STP (alpha 0.5), so it never drew a water pixel; the STP twin (child 0, opacity 0.5) draws them. Now both passes add it (they keep disjoint texels), the twin scaled by 1/opacity. Measured in 10/069 looking at the bridge: lamps add 1160 pixels over +60 (0.1% of the screen, max +379), the reflection +2.7 mean. Deployed to both dists.
- 2026-11-12 water dimmed 50% (user: "the water is too bright, lower it 50%", waterfx.js v=1795000119): WFX.dim 0.5 scales the whole water pixel. Half of an STP pixel is the floor seen through it, so the STP pass writes alpha 1-(1-a)*dim with colour x a*dim/alpha (NormalBlending unchanged); lamp glints added after it at full strength. Measured 10/069 toward the bridge: water pixels mean 18.65 -> 9.57, glint pixels 1308 -> 1308. Deployed to both dists.
- 2026-11-12 glass reflections in 10/190 Rott's kitchen (user: "add reflections" on the microwave door and the glass cabinet; glassrefl.js v=1795300010): both are opaque painted texels, so GLASS_PAINT entries, not GLASS_LIST. Microwave: page 14 CLUT 544,481, front quad u 192-255 v 216-255, window u 195-236 v 219-247 (keypad left out). Cabinet: page 11 CLUT 544,480, glass face u 128-174 v 64-126 (box ends at 175 so the plain front face u 176-222 is not taken), glass u 136-169 v 69-122. Faces found by grouping the room's faces per tile with their world boxes, panes read from a texel brightness dump. 2 planes, 4 faces; the kitchen view changes 16357 px (1.5%), mean 11.6. Deployed to both dists.
- 2026-11-12 10/190 TV screen reflects (user: "another reflection for tv screen"; glassrefl.js v=1795300011): GLASS_PAINT page 10 CLUT 320,481, front quad u 0-31 v 96-127, screen u 3-28 v 98-120. Deployed to both dists.
- 2026-11-12 10/190 painted-glass reflection halved (user: "too much, 50% less reflection"; glassrefl.js v=1795300012): the painted-pane weight is now a uniform (glrPk) set per room from GLASS_PAINT_K (ROOM_10_190: 1.0; every other room keeps GLR_PAINT_K 2.0, 7/0 unchanged). Measured in the TV view, same frame: total change vs reflections off = 0.459 of the 2.0 weight. Deployed to both dists.
- 2026-11-12 10/1F0 Rott's house glass reflects (user: "add reflections"; glassrefl.js v=1795300013): GLASS_PAINT for the bookcase upper doors (page 11 CLUT 368,482, faces u 0-92 v 5-87, glass u 5-41 / 51-87 v 9-81) and two framed pictures (page 12 CLUT 320,482 glass u 108-171 v 100-147; page 12 CLUT 352,480 glass u 180-243 v 99-148); weight GLASS_PAINT_K 1.0 like 10/190. 16 faces, 7 planes. Same-frame on/off change: bookcase view 93433 px (8.7%), picture A 198734 px, picture B 141379 px, all inside the glass; frame-to-frame noise 0. Deployed to both dists.
- 2026-11-12 10/1F0 bookcase reflection removed (user: "I didn't ask for bookcase reflection"; glassrefl.js v=1795300014): only the two framed pictures reflect. Deployed to both dists.
- 2026-11-12 10/1F0 the right bookcase reflects (user screenshot: "I asked for this one"; glassrefl.js v=1795300015): the low glass-door bookcase with books, world x 3499-5000 z +4500, page 13 CLUT 448,481, door faces u 5-122 v 133-242, glass u 12-58 / 69-115 v 136-238. The wardrobe stays without. Same-frame on/off: bookcase view 137661 px, mean 4.9; wardrobe view 0. Deployed to both dists.
- 2026-11-12 10/251 TV screen reflects (user: "tv screen, not too reflective"; glassrefl.js v=1795300016): GLASS_PAINT page 15 CLUT 368,482, front quads u 0-67 v 0-61, screen u 4-62 v 4-54; GLASS_PAINT_K 0.6 (10/190 TV is 1.0). Same-frame on/off: 74029 px, mean 4.8, 1 plane. Deployed to both dists.
- 2026-11-12 10/3A6 draw order (user: "draw order"; catalog_view.js v=1795301001): the ot 2 sandbags/covered car/lamp pole drew over the ot 0 cable car in front of them (the game paints the room OT under the actor OT; its cameras never look from behind an ot 0 object). Fix, viewer mode only (GVM.on writes no depth = the game's rule): each opaque ot 0 room mesh gets a depth-only pre-pass at renderOrder -2 pushed OTPRE_UNITS 1000 back along the eye ray, so ot 2 faces/actors more than that behind an ot 0 surface fail the depth test; shallower sinks (2/16 doors 145-404 under the floor, BUGS 27) still show. Car view: 165935 px changed. Default cameras: 0/0 157, 7/0 0, 10/190 0, 10/1F0 2013 (counter now in front, correct), 1/0 4369 (box in front of beams, correct). Deployed to both dists (each catalog_view patched in place; master has an extra overlay fix).
- 2026-11-12 10/3A6 ropeway car windows reflect (user: "add reflections to car windows"; glassrefl.js v=1795300017): painted glass (flags 0x12, no STP), GLASS_PAINT page 15 CLUT 944,252, box u 128-183 v 216-255, glass u 133-177 v 219-252, K 1.0. 40 faces, 13 planes. Same-frame on/off: end view 123921 px mean 9.3, side view 56861 px mean 7.2. Deployed to both dists.
- 2026-11-12 10/3A6 car windows, second pass (user: "reflections?" on the door window; glassrefl.js v=1795300019): (1) the door window and the two end windows are another texture, page 13 CLUT 944,253 (tile 30), faces u 144-191 v 192-247, glass u 155-182 v 197-243: added as a second GLASS_PAINT entry. (2) Additive glass cannot show a dark room (mirror mean 17/255) over a bright painted gradient: K 1/2/3 all gave ~60k px at ~10 levels. New GLASS_PAINT_MIX per room (10/3A6 0.5): painted panes blend window = pane*(1-a) + mirror*a, a = min(0.9, mix*fresnel weight/0.15); the glass material now blends (ONE, ONE_MINUS_SRC_ALPHA) with premultiplied colour, alpha 0 = the old additive result (linear output, no tone map; 10/251 TV still mean 5.0). Same-frame on/off: side 182511 px mean 22.6, door 295167 px mean 21.0, end 195518 px mean 8.5; 52 faces, 14 planes. Deployed to both dists.
- 2026-11-12 10/1F0 flower-vase picture reflects (user screenshot: "reflection"; glassrefl.js v=1795300020): GLASS_PAINT page 11 CLUT 384,482 (tile 24, z -4950 wall), face u 128-247 v 0-87, picture u 136-241 v 8-80. Additive like the room's other glass (K 1.0): same-frame on/off 228890 px mean 8.2 (the table lamp shows faintly); GLASS_PAINT_MIX 0.5 would give 284678 px mean 25.9 but is per room, so it would also change the approved bookcase/pictures. Found by dumping candidate tile crops (the thin/tilted-quad filters missed it). Deployed to both dists.
- 2026-11-12 2/000 mansion backdrop alpha cut-out (user: "picture of the mansion is too bright against dark sky, do a cutout"): new option skyCut "backdrop cut-outs (not the game)", default on, skycut.js v=1795310001 (catalog_view/gamevm/settings bumped to the same v). The backdrop is tile 20, page 15 CLUT 560,480, 12 faces on the x -32000 quad, uv 0-255 x 0-158; its sky is flat (8,8,8). The sky texels are flood-filled 4-connected from the top edge and the side edges of rows 0-109 and set to alpha 0 in the atlas (room alphaTest 0.01 drops them; the clear colour is black). 11879 texels cut; same-frame off/on through the gate 99543 px changed; mansion windows (also 8,8,8 in places) are enclosed and stay. Re-applied after game VRAM writes; off puts the alpha back. SKY_CUT table in skycut.js is per room. Deployed to both dists (catalog_view, gamevm, settings patched in place).
- 2026-11-12 option mansion3d "real mansion beyond the gate" (not the game, default on; mansion3d.js v=1795320001; user: "place the real mansion there from stage 2 room 05F as an option"): 2/000 draws the ROOM_2_05F faces wholly west of 05F's side gate (file x < 8900: mansion + courtyard, 1130 of 1579 faces, 32 inlay windows) with 05F's own atlas, vertex colours, OT bias and inlay layers, offset (x-22100, y, z+10500) in file coords. Offset measured from the shared side gate: tile 14/480 in both rooms, 2/000 tile 18 at x -13200 z -3750..-2250, 05F tile 16 at x 8900 z -14250..-12750; 05F door 0 lands on 2/000 zone 3 there. Through the gate the 3D view matches the painted backdrop's composition (wall, stone gate, building). The backdrop tile (page 15 CLUT 560,480) goes to alpha 0 while on (53657 texels). Known: courtyard faces straddling the gate line are dropped, so the courtyard edge has holes seen from above; 05F vertex colours are brighter than the painting. Hooked after loadCat and game VRAM writes like skyCut; not yet checked in game mode. Deployed to both dists. Captures mansion3d_2_000_*.jpg.
- 2026-11-12 mansion3d v2 (v=1795320002; user: "take care of overlapped geometry and missing ground polygons"): face choice is now by overlap with 2/000, not by an x cut. The two rooms model the ground, walls and gate where they meet exactly coplanar (plane distance 0-1, which confirms the gate offset). West of the gate (courtyard) 05F wins: its faces covering 2/000 get OT bias +5, because 2/000 ground there fades dark at its edge. East of the gate 2/000 wins: covered 05F faces are dropped, partly covered ones are drawn at OT bias -1 (polygonOffset does nothing, the viewer uses a log depth buffer), and only 05F floor faces (|ny|>0.9) are kept, which fills the strip between the courtyard fence and the chain-link; its rocks and fences there would stand inside 2/000. 1358 faces drawn, 221 dropped. The remaining black seen from high up is outside both rooms (no 05F face there).
- 2026-11-12 window light 2/15A + option winShafts (not the game; fps.js v=1795330006, deployed to both dists). User: "use window textures as light stencil and drop moonlight onto the floor", then "more blurred and less lit stencil, more steep angle", then a sketch of the shafts, then "faint bluish light shafts from windows with dust particles". WINL_ROOMS ROOM_2_15A: the 4 windows (tile 6, x 7500, y -6100..-4600, z +-3000/+-6000); their panes are DARK (lum 0-51, bars 52-103), so cookie lo 30 hi 60 inv:true. Light at 30 deg (window centre to floor x -1600, measured by raycasting the user's sketch lines), 20000 back, source radius 260, k 1.8, col 0.72/0.8/1.0. The game's painted beams (tile 11, semi-transparent) neither take nor block the window light: envShadowRoom gives every face a tr attribute (semi-transparent = 1), the overlay and depth pass discard tr. Shafts (winlShaft): per window with shaft k (0.45), a volume from the window rectangle along the light rays to floorY (0), drawn both sides; the fragment finds entry/exit from the six planes, keeps only the exit face, ray-marches 32 jittered steps through cookie x light depth map; 260 dust points drift in the same volume, lit by the same test. Needs enhanced lighting + window light. Capture winshafts_2_15A.jpg.
- 2026-11-12 window light GPU cost cut (fps.js v=1795330007, both dists). User: "maybe this scene is too heavy, my gpu crashed a few times"; System log: nvlddmkm 153/14 resets 13:22-13:28 after the 2/15A moonlight went in (GTX 1050 Ti). Each window overlay was the whole room (923 tris, 48 taps/pixel) x4: now an index into the room attributes of only the light-facing triangles whose box meets the window's light volume box (196/219/183/192 tris). Shafts 32 -> 16 steps and 1 cookie tap per step (was 5); dust 1 tap. The light depth maps are redrawn only when an actor in them moves. 60 fps at 1167x924 in the viewer after.
- 2026-11-12 actor lamp shadows fitted to the actor (fps.js v=1795330009, both dists). User (2/1A5 screenshot): "can you see Tyrant shadows being cut off at some walls? why?" Cause: envShadow aimed every lamp's shadow camera at a fixed point 900 above the feet with a fixed body sphere SH_BODY 1000; the Tyrant's upper body reaches 2049 above the feet, so 19% of its vertices projected outside the map square and SH_FRAG leaves points outside the square unshadowed: straight cuts on the walls. Now the sphere is the actor's own box at the pose (plus the shExtra legs), centre rounded to 50 and radius to 100 (cache survives small motion), min 600; outside share measured 0%. window.SHBODYOLD = true restores the old sphere for A/B.
- 2026-11-12 window light B/000 (not the game; fps.js v=1795330010, deployed to both dists). User sketch: beams from the slanted skylight to the floor, "same treatment, lightweight light shafts and light on the floor". Glazing = tile 23, x 7000 (y -11300) to x 10000 (y -4000), z +-10000: 18 quads of 1500 x 3000, every one the same 127 x 126 texels (1409..1535 x 897..1022). Pane = texel columns 21-103, rows 0-116 (dark mullions at 15-20 and 104-106, sill 117-125); the pane is a sky gradient (row means 8..124) so no lum threshold works. New WINL options tile/pane/res: winlPaneCookie draws the cookie in the window plane (res 12 units/texel, 1669 x 660), each texel open when its triangle's barycentric atlas texel is inside the pane rectangle. ONE window entry for the whole glazing (one overlay of 679 triangles, one shaft volume). Light from +x at 50 deg (21356,-22971,0), k 1.8, shaft 0.12 (a view ray crosses up to 20000 of the volume; 0.4 was a solid sheet). 60 fps. Capture winshafts_B_000.jpg.
- 2026-11-12 B/000 shafts 0.12 -> 0.06 (user: "darker version was better"), v=1795330011.
- 2026-11-12 B/000 window light 20% darker (user): k 1.8 -> 1.44, shaft 0.06 -> 0.048, v=1795330012.
- 2026-11-12 3/077 Prison 1F ceiling (roomfill, NOT THE GAME; user: "restore missing ceiling, use floor texture"): the room has only a lowered middle ceiling (y -2650, x +-2000); side strips open to the wall tops (y -3000) and no ceiling above. tools/prison077fill.py adds 12 quads (24 tris): ceiling at y -3000 over x +-3000 z +-7100 and the two sides of the lowered ceiling (x +-2000, y -2650..-3000), tile 10 floor concrete u 128.5..255.5, 127 texels/3000, colour 24, coord 1. mods/roomfill/ROOM_3_077.json + index entry, copied to both dists. Capture roomfill_3_077_ceiling.jpg.
- 2026-11-12 3/077 lamps (roomfill, NOT THE GAME; user: "make lamps 12 sided and add little 6 sided 1 segmented cords"): the four game lamps (hexagon disc tile 9 at y -2467 + six-sided shade apex y -2609, 40 triangles) hidden and redrawn with 12 sides at the same size/texels, plus a 6-sided one-segment cord (r 12) up to the lowered ceiling y -2650. ROOM_3_077.json now 132 faces, hide 40 (tools/prison077fill.py). Capture roomfill_3_077_lamps.jpg. Deployed.
- 2026-11-12 sliding lying zombie in 3/2 (= ROOM_3_077), option zLieWait (NOT THE GAME, default on, viewer mode; events.js/settings.js v=1795330013, deployed to both dists, play.html bumped). Spawn group 0 id 60: f14 9 (lying clip) but f12 2 -> row [1,91,8,1,5000] = sub 1 wander, so it walked on the held lying pose. THE GAME DOES IT TOO: tools/vm/lying_parts.js (group 0 forced at 8007467C, player held at 0,6800) = sub 1, clip 9, 14 units/frame for 240 frames. Never seen in play: every arrival is inside the 5000 wake range, the wake fires on frame 1 (clip 9 -> 14 -> 15, walk after). The viewer's free camera never wakes it. zLieWait: sub 1/2 on clip 9 with spawn clip 9 -> velocity 0 until zDetect wakes it. Game rooms: tools/vm/lying307.js ROOM=s/r prints placements.
- 2026-11-12 3/077 lamp cords fixed (user: "the lamp cords don't touch the ceiling"): the lowered ceiling at y -2650 exists only at the two ends (|z| 7100..7500, 14 triangles), not over the lamps, so the cords (ending at -2650) hung in the air under our y -3000 ceiling. Cords now run to y -3000 (391 units, still one segment). Redeployed ROOM_3_077.json to both dists. Capture roomfill_3_077_cords.jpg.
- 2026-11-12 3/077 side strips removed (user: "remove them"): the x +-2000 quads (y -2650..-3000) faced outward into the side aisles, so from the middle they were culled and read as invisible geometry, and the lowered ceiling they edged exists only at |z| 7100..7500. sides() dropped from prison077fill.py; ROOM_3_077.json now 126 faces, hide 40. Redeployed to both dists.
- 3/0AF prop shadows (user 2026-11-12: "the shadows are not connected with their props, the light falls from the ceiling lamp"): the fit put the one caster at (100, -2800, -1639), 400 off the lit tube and up in the ceiling plane, so shadows landed 500-1300 from the chairs and desk. envlights.js ENV_ROOM_LAMPS.ROOM_3_0AF replaces it with one lamp just under the lit tube (12, -2700, -2045; tube x -473..496 z -2171..-1919 bottom -2728), r0 5000 I 1.31. envlights.js ?v=1795330100, both dists (CRLF kept). Shot captures/propshadow_3_0AF_tube.jpg.
- Light editor (lightedit.js, ribbon bulb+plus button; user 2026-11-12: "give me live light source with dynamic shadows, I will move it myself and adjust its parameters and type then hit bake"): the room lamps of ENV_ROOM_LAMPS in a panel (a room without an entry starts from the fit casters). Drag the floor ring = move over the floor, drag the ball = height; fields for x/height/z, reach r0, strength I, actor light, colour, type (lamp = casts, light = no shadows: envRoomLampsApply cast = type !== light), room shadow strength (shade, at Bake). Open = PSHLIVE per-pixel preview, cube maps redrawn per change. Bake = rebuild + light-map bake, saved to viewer/mods/roomlamps/lamps.json (serve.py PUT route, loaded over envlights.js at start); Revert = back to envlights.js. Closing without Bake drops the edits. Viewer only: the app server.c has no roomlamps route yet.
- Prop shadows, table tops (user 2026-11-12, 3/0AF: "you dont treat some meshes on the floor like props, so gaps and weird shine through happens"): the BUGS 30 big-plane rule sent every plane of 4e6 sq units or more to the shell, and the 3/0AF desk row tops (one plane at y -850, about 2000 x 5600) passed it, so the lamp cube map saw them with prop flag 0 and the floor under the overhang got no shadow. fps.js envPropSplit: a big horizontal plane is structure only at the floor or ceiling level (within 20) or touching a structural wall (box within 20); else furniture. PSH_HTOPS = false = old rule. Measured: 3/0AF prop triangles 507 -> 589; 12 rooms surveyed, only 2/567 (+40, a counter) and 0/000 (+24, the pew tops) changed, the rest identical. fps.js ?v=1795330301, both dists patched in place (CRLF). Shot captures/propshadow_3_0AF_desktops.jpg. PSH.split.rej now carries mn/mx/nrm.
- 2026-11-12 3/0EB Prison 1F office (NOT THE GAME). Glass: GLASS_PAINT ROOM_3_0EB (glassrefl.js v=1795330400, K 1.0) = bookcase doors (page 13 CLUT 832,253, panes u 10-59 / 68-117 v 42-145), sideboard middle doors (page 12 CLUT 832,244, u 42-81 / 85-125 v 8-91; outer doors are wood), small glazed picture x 3000 wall (page 14 CLUT 384,481, u 214-251 v 5-59). Desk: tools/prison0ebfill.py -> mods/roomfill/ROOM_3_0EB.json (149 faces, hide 97): the desk top (tile 25, one affine uv map, holes under lamp/pen holder/notes/phone) redrawn as a clean radial mesh around a 16-corner ring under the lamp base (keeps the baked glow 200,200,136); notes lifted 3 units; lamp shade + base 16 sides, pen holder 12 sides; side uv/colour interpolated by ANGLE between the game's corners (an affine fit over x,z ran past the shade's texels where the 16-gon bulges past a pentagon edge: a green wedge). Stem and pen stay the game's. Captures glass_3_0EB.jpg, roomfill_3_0EB_desk.jpg. Both dists.
- 2026-11-12 3/0EB lamp detached for prop shadows too (user: "You can't merge the lamp back into the desk"). Two causes: (1) the desk's glow ring (r 100) sat on the lamp base's bottom ring -> shared vertices welded them; ring now r 90 (prison0ebfill.py), no vertex shared between the desk and any prop on it (checked). (2) fps.js envPropSplit's box-touch merge (for swivel chairs) joined anything touching the desk: now a piece resting on another piece's horizontal top (within 20, inside its footprint, top >= max(500x500, 4x the piece's footprint)) stays its own prop and casts from 40 tall (window.PSH_ONTOP = false: old rule). Room-fill hidden triangles (collapsed to a point) are skipped by the splitter. 3/0EB props now: lamp 136 tris, pen + holder 60, phone 26, desk 142; notes flat (no cast). 3/0AF, 2/567, 10/190, 10/1F0 unchanged; 0/000 15 props instead of 10, same 4275 tris. fps.js?v=1795330410 dists / 1795330411 viewer.
- 2026-11-12 3/0EB desk top final (user crossed out the spokes and the ring under the lamp): 3 plain quads between the outline's corners, colour 136, no glow ring; ROOM_3_0EB.json 97 faces, both dists. Desk prop 38 tris.
- 2026-11-12 3/0EB coat stand hat 12-sided (roomfill, NOT THE GAME; user: "make hat 12 sided"): tiles 0/1, 30 game tris (crown sides r 86->103 over 100 along a tilted axis, crown top apex 37 above, brim r 103->171 17 back) hidden; rebuilt as 12-gons on the same axis/radii, uv + colour by angle (prison0ebfill.py hat()). ROOM_3_0EB.json 133 faces, hide 127. Deployed.
- 2026-11-12 wireframe overlay faded on close-ups (user): room faces are pulled toward the eye by the OT bias, otb x OT_BIAS_UNITS (4) world units, a constant; the overlay's 0.3% x distance pull lost to it up close. viewer.js wireOverlay now shares the otb attribute and applies the same pull (uniform follows the otbias toggle) before its 0.997. viewer.js v=1795330420, both dists patched by hunk (play.html bumped).
- 2026-11-12 3/149 prop shadows (user: "create better prop shadows", then "I can't see light sources in light editor"): the only shadow lamp was the light editor's default, whose x/y/z came out NaN -> null (ledStart mapped {x,y,z} through l.cx), so it stood at (0,0,0) on the floor (no shadows) and its marker drew nowhere. lightedit.js default now uses cx/cy/cz. envlights.js ROOM_3_149: 5 lamps at the room's own fixtures (tubes over the table x 2255/6244 z -2998 y -2580; corridor shades x -1500 z -3000/1500/6000 y -2450), shade 0.7. envlights v=1795330430 in both dists (lightedit is viewer-only).

- 2026-11-12 gamevm.js gvmSeat: 3/149 cans stand on the table (stage data floats them 50 units). Both dists patched by hunk, play.html gamevm.js v=1795330440.

- 2026-11-12 fps.js PSH_HPIECE (table tops sharing a plane with wall counters now cast prop shadows; 3/149) and gamevm GVM_SEAT_ROOMS (cans seat in 3/149 only). Both dists, fps v=1795330450, gamevm v=1795330451.

- 2026-11-12 AO no longer darkens effect faces (aoroom.js/aobake.js, 3/207 lamp glow). Both dists, v=1795330460.

- 2026-11-12 C/000 door windows added to GLASS_LIST (glass_list.js v=1795330470, both dists).

- 2026-11-12 C/000 reception room filled (mods/roomfill/ROOM_C_000.json, tools/c000fill.py), both dists.

- 2026-11-12 C/000 reception fill walls/ceiling darkened to the game's door wall (colour 3). 2/206 machine red cast removed (huefix.js, room-gated; the palette matches the game, its dark entries round red). Both dists.

- 2026-11-12 ceiling Lickers drawn touching the ceiling (floorfollow.js, option floorFollow; 2/261 gap was ~800). Both dists.

- 2026-11-12 B/13B darkened ceiling fill (mods/roomfill/ROOM_B_13B.json, tools/b13bfill.py); ceiling Lickers now touch by the closest body vertex against slanted/opaque ceilings, never poke in (floorfollow.js v=1795330493). Both dists.

- 2026-11-12 B/13B ceiling fill removed (user: Lickers spiked); B/13B Lickers drawn at the game's Y, ceiling snap eased both ways elsewhere (floorfollow.js v=1795330495). Both dists.

- 2026-11-12 B/19B: glass reflections on the x+ curtain wall, moonlight through it (pane-stencil cookie, dust, faint shafts), ceiling completed at the panel plane with walls raised to meet it (mods/roomfill/ROOM_B_19B.json). fps.js / glass_list.js v=1795330496. Both dists.

### B/19B ceiling: homogeneous concrete + draw order (2026-11-12)
User: "drawing order" (the band round the central recess), "make the ceiling material match the central piece and centers of red lamps pieces making it homogenous concrete".
- Ceiling + recess sides now in coord 1 (section STGB_19B_2, OT 0) = the class of the game's own ceiling panels. In coord 0 (OT 2) they got an 8-unit pull toward the camera.
- Texture: tile 21's plain concrete square (u 130..253, v 2..125). It is world-locked and mirrored every 5000 units from the recess centre (50, 500). The fold lines were added as grid lines and there is one face per cell, so every edge matches with no seams. That is ~40 units a texel, like the ring.
- Colours: ceiling 13 (= the ring's outer edge brightness, 38.4 x 20 = 59.8 x 13); sides 30 (the recess's own).
- The black band was the recess sides sampling tile 21's dark logo corner: their u was driven from the v range. Fixed.
- 214 faces (166 ceiling, 8 sides, 40 wall tops; wall tops unchanged, coord 0). Deployed to both dists.

### B/19B wall/ceiling blend + dust (2026-11-12)
- Wall tops are now built per game wall face (tile 17, coord 1). Each continues its wall's own top edge (u, colour) and mirrors the texture at the seam, so the same texel row sits on both sides. The colour fades to 13 at the ceiling (tile 17 row ~11 mean 36 x 13 = 470).
- The ceiling darkens to 0.6 x colour within 600 units of the walls (a cove).
- Over the glass wall: concrete, colour 0 (the black frame) up to 7.8.
- Over the monitor alcove: one tile 17 piece at z -7000. The hood itself (coord 2/3) is NOT extended: its extension made a dark band the user rejected ("that wasn't here before").
- 319 faces.
- Dust: new WINL option dustN (particle count, default 260). B/19B uses dust 0.3, dustN 80 ("less dust particles, barely visible").
- fps.js v=1795330497. Deployed to both dists.
- B/19B panel blend (user "blend better"): the fill fades to each game panel's edge brightness. Lamp panels: 0.46 of CC over 700 units; ring: 0.8 over 500 (HALOS in b19bfill.py, smoothstep). Flat-colour runs are merged: 329 faces.
- B/19B window light angle (user "match lighting angle to texture", a stroke on the z 8000 wall from (5439, -3412) to (4242, -1452)):
  - The wall patch edge is the window-top line projected from the light, whose vanishing point is (Lx, Ly) on the wall plane. So dx/dy = (Lx - 5500) / (Ly + 3500).
  - Set light y to -27100 (was -12870): the slope is now 0.61, matching the stroke exactly in the render. The floor patch is shorter (reach about x 4400, was 2500).
  - fps.js v=1795330498, both dists.
- B/19B black removed (user "remove black areas on the ceiling blending concrete the best you can"): the black was the game's own panels.
  - Lamp image: black corners, texel 8 at its border. Central piece: dark border line, texel 32.
  - roomfill uvfix on 120 game corners. Lamp uv pulled in to 0.55 round (168, 112), edge colour 40 -> 22. Ring outer border uv inset 5 texels, colour 20 -> 26.
  - Every edge now sits at ~1060 (texel x colour). Fill CC 18 to match. Halos removed; cove 0.85.
  - Recess sides use the concrete square's middle rows (v 60.5).
- B/19B light y -33000 (user's second stroke, "match the light to that line on the texture": least squares dx/dy 0.49 from 4 raycast points). fps.js v=1795330499. 195 fill faces. Both dists.

- B/19B window light (2026-11-13): light [45500,-38600,4500] (azimuth dz/dx ~0.1 = the floor texture's painted mullion stripes). Second WINL entry for the slanted upper glass (x 5500 y -3500 to x 6000 y -2799, pane rows 116..157) with the new `fade: [d0, d1]` option (fades out d0..d1 past the window plane; uniform fd in the overlay shader). Measured on the floor: near strip x 3250..5750 (+60..85 luma), dark sill gap at x ~3000, second strip x ~1600..2900 (+14..18, 0 by x 1500). fps.js v=1795330700.

- B/19B ceiling cut-outs blended (2026-11-13, "ceiling is still with visible cutout areas, blend those"), b19bfill.py uvfix only, no new geometry: (1) the ring round the recess (tile 21, same tile as the fill, no ring triangle crosses a fold line) mapped with the fill's own world-locked uv + colour = it is the fill; (2) lamp panels: uv scale 0.39 (corners at glow radius 22, grain like the fill), each border corner's rgb PER CHANNEL = fill colour x fill local mean / lamp local mean (tools/b19b_tiles/tile21/22.png from the atlas), centre corner = 1.3 x its edges' mean (the 61 centre drew the glow as a square pyramid). The recess (y -4000) is left as the game's.

- B/19B ceiling (2026-11-13, round 2): lamp panels replaced by concrete + small lamp patch, recess brightness matched
  to the concrete, recess sides darkened. Only mods/roomfill/ROOM_B_19B.json + index.json changed in both dists.
- B/19B (2026-11-13): ceiling panels back to the game's own textures (b19bfill.py NATIVE); concrete fill kept.

- Enhanced lighting GPU cut (2026-11-13, fps.js v1795331300 in both dists, play.html bumped): window light baked into a
  light map per room (1 texel per pixel instead of 48 taps), actors' window term 48 -> 6 taps, shafts 1 fetch x 10 steps,
  dust 260 -> 64 per window (B/19B 40), and the item-shadow pass (PSHD) no longer shades the whole room when two items
  stand far apart (B/19B: 11 ms -> ~0.5 ms at 1080p), cube maps only redrawn on movement. Detail: re-tyrant/VIEWER.md
  "Enhanced lighting GPU cut". Restart the app to load it.
- Polygon light shafts (2026-11-13, fps.js v1795332200 both dists): old-game slab shafts by default, blurred streaks,
  same brightness as the ray-marched ones at about half their GPU cost; F10 "ray-marched light shafts (costlier)" brings
  the old ones back. Restart the app to load it.
- Baked shaft box (2026-11-13, fps.js v1795332500 both dists): the light shafts are now per window a 4-sided box from
  the window to the floor with the blurred shafts baked onto its sides once per room, see-through and double-sided;
  shafts + dust ~1.2 ms vs ~4.5 ms ray-marched at 1080p. F10 "ray-marched light shafts (costlier)" = the old ones.
- Shaft box fix (2026-11-13, fps.js v1795332800 both dists): even glow like the ray-marched shafts (no separate streaks),
  and each box side is a single quad (8 triangles a window, no grid).
- Shaft box homogeneous (2026-11-13, fps.js v1795333800 both dists): no streaks at all; each beam is an even soft-edged
  volume (eye-ray chord through the closed box, 12 triangles a window), light 1.04-1.14 of the march.
- 2026-11-22 Edge mouse gestures off (user: "the final build reacts to mouse browser gestures"): server.c adds msEdgeMouseGestureSupported,msEdgeMouseGestureDefaultEnabled to --disable-features (names from msedge.dll 158 strings), and launcher.c profile_nogesture sets edge_mouse_gesture.enabled=false in data\profile\Default\Preferences before every start (insert / flip / new file; tested on 4 cases, JSON valid). Headless Edge would not open a debug port here, so the feature switch itself is unprobed; the pref is Edge's own toggle. Exe rebuilt (app/build.sh, ucrt64), copied to dist 1833-full and 0756-personal (old as .old-20261122-gestures). Backups server.c/launcher.c .bak-20261122-gestures.
- 2026-11-22 level select in the app (user: "add level select menu to final build"): it was already on the 0 key but hidden. app.js: F10 > Game row "level select (0 or F2)" (hidden button appLvlB: closes F10, lvlOpen), F2 no longer swallowed (fps.js opens it), start screen hint "0 level select". web/app.js + both dists, play.html app.js?v=1795480031. Full build has no room thumbnails (Capcom renders, not shipped): the picture box stays empty there; personal build has 125.
- 2026-11-22 water missing in the gutters = WebGL attribute limit in the room shader, fixed in catalog_view.js (re-tyrant VIEWER.md same date).

## 2026-11-22 Fill-face UV with optimised rooms / HD pack
Desk stripes in 3/0EB etc.: re-tyrant/VIEWER.md "Packed-atlas UV for fill faces". roomopt.js + catalog_view.js ?v=1795480040
in both play.html; pipeline/re-tyrant/tools/mod_roomopt.py now adds rects for roomfill texels (looks in ../../../web/mods/roomfill
from the pipeline copy). data/mods/roomopt/ROOM_B_19B.* appended in place in both dists (personal: GSZ1 repacked, --check 0 bad).

## 2026-11-22 Lamp shadow facets
fps.js envLampOwn (a lamp's own fixture casts nothing for it) + terminator fade in PSH_FRAG; envlights.js ROOM_0_0FF lamp
moved into the table lamp's shade. Patched into both dists' web/ (fps.js, envlights.js), play.html ?v=1795480050.
Backups: scratchpad bak_<dist>/. Details: re-tyrant/VIEWER.md "2026-11-22 Lamp shadow facets".

- 2026-11-22: actor shadows cut off in the hospital office (C/10D). fps.js envShadow now fits the view to the box (cap 80 deg) and filters the distance test with PCF; envlights.js ROOM_C_10D has casters under the 4 ceiling tubes. Patched into both dists with scratchpad shfit.py and envlc10d.py; play.html fps/envlights ?v=1795480060. Details in re-tyrant/VIEWER.md.
- 2026-11-22: same cut in four more hospital rooms (C_000, C_21B, C_3E0, C_42A: fitted casters 1300-1900 high). envlights.js entries with casters under the real fixtures; survey 0 cut points in all 13 hospital rooms. Patched into both dists with scratchpad envlhosp.py; play.html envlights ?v=1795480070.
- 2026-11-22: black streetFx debris chunks in 7/1A9 with optimised rooms: rubble picture moved to a tile the room uses (tile 1), so the packed atlas holds it. streetfx.js patched in both dists, play.html streetfx ?v=1795480080. Details in re-tyrant/VIEWER.md.
- 2026-11-22: wallFix no longer covers the church roof and the corner block in 7/1A9 (the corner raise, side return and x<-4500 extension removed; gap fill kept). wallfix.js patched in both dists, play.html wallfix ?v=1795480090.
- 2026-11-22: wallFix 7/1A9 corner raise + side return restored, fading to black upward (upFade); extension stays removed. Both dists, play.html wallfix ?v=1795480100.
- 2026-11-22: 0/03C wall sconce 8-sided (roomFill): re-tyrant/tools/sconce03c.py run on both dists' web/mods/roomfill/ROOM_0_03C.json (backups scratchpad bak7_<dist>/).
- 2026-11-22: 0/1 dartboard 24-sided (roomFill): web/mods/roomfill/FX_13808.json (re-tyrant/tools/dart24.py) + gamevm.js gvmFxmFetch GVM_FXM_MOD, v=1795480200, both dists (backups scratchpad bak8_<dist>/).
- 2026-11-22: 0/0A4 trap door smeared with optimised rooms: uvfix texels missing from the packed atlas + roWeld merging corners across rects. data/mods/roomopt/ROOM_0_0A4.* appended, web/roomopt.js roWeld uv key (v=1795480210), pipeline mod_roomopt.py fill_boxes covers uvfix; both dists (backups scratchpad bak9_<dist>/). Details re-tyrant/VIEWER.md.

- 2026-11-23 personal dist "GPU 90 % at launch" (user): data\vsync.txt was "0" (VSync off, set 2026-11-17) = the page draws up
  to 2x refresh (120 fps at 60 Hz) at 1920x1080 borderless on the GTX 1050 Ti while the game runs 30. Set back to "1"
  (VSync on, 60 fps). Not measured in the app (no launch); the full dists have no vsync.txt (= on).
- 2026-11-23 still 92 % with VSync on (user: "worked fine a few iterations before"). Suspect: the 2026-11-22 envShadow PCF
  (fps.js lampShade: 16 depth taps per lamp slot x 3 per pixel, was 1) + the box-fitted view up to 80 deg. Cut to a 2x2
  bilinear PCF (4 taps), fps.js ?v=1795510000 in re-tyrant viewer + personal + 1833-full (backups scratchpad bak15_*).
  GLSL checked with glslangValidator. GPU load after NOT measured yet (user's game was running).
- 2026-11-24 streetFx debris cut to the 8 % nearest the wreck (user: "leave 5-10% of closest to the helicopter ones"): debrisKeep 0.08 in streetfx.js, 10 bricks + 16 chunks of 130 + 203, same pieces as before. Viewer + both dists, streetfx ?v=1795520000 (backups scratchpad bak16_*).
- 2026-11-24 streetFx wall-foot crease strip removed (user: "get rid of the trim pieces you made to blend wall and grass"): creaseOn false, code kept. streetfx ?v=1795520100, viewer + both dists (bak17_*).

- 2026-11-24 streetFx (7/1A9): leaves (falling + bed) cut to a blocky dry-leaf outline (SFX_LEAF_FRAG, 7x7 cells, stem,
  midrib, bites, crown texel brightness tinted brown, per-leaf darker brown via h3). Smoke flows continuously:
  smokeFlow 3 (246 quads), one life per source, phases evenly staggered, smokeAlpha 0.32 (was 0.55 per puff).
  streetfx.js ?v=1795520400 in viewer + both dists; backups bak18_* in the session scratchpad.
- 2026-11-24 smoke base still puffed: flow mode (uFlow) now starts gentler (rise slope 1.3 not 2), puffs born 0.9x size,
  sheet frames start at 30% (skips the small "puff appears" frames), fade-in 0.2 of life, fire glow no per-puff blink.
  ?v=1795520500, backups bak19_*.
- 2026-11-24 smoke density by height (flow): alpha x1.4 at birth -> x0.55 from half life (base dense, top ~ old density). ?v=1795520700, bak21_*.
- 2026-11-24 smoke top still a blob: flow rise 0.85k+0.15ease (no slowdown), fade-out from 0.5 of life, top alpha x0.4. ?v=1795520800, bak22_*.
- 2026-11-24 wallFix sideExt: 1A9 corner block side wall (x -4500) carried on z -12500 -> -19000, y 0..-9000, brick, sideFade to x0.08 by z -19000 (7/000's matching wall x 6500 runs 12500 back from its corner; 1A9's ran 6000). wallfix.js ?v=1795520900, bak23_*.
- 2026-11-24 sideFade 2nd pass: [-9000, -15000, 0.04] (user circled the bright near end). ?v=1795521000, bak24_*.
- 2026-11-24 sideExt now y -5999..-9000 only (lower part showed through the gate). ?v=1795521100, bak25_*.
- 2026-11-24 wallFix flicker (7/1A9): every room face within 4000..12000 of a fire x (1 + 0.35 x signal), signal = random fire model per frame in wfFlame (random targets 40-160 ms, fast rise / slow fall, slow drift, gust dips / flares, jitter), near-neutral tint. Sine version rejected. ?v=1795521600, bak26_*.
- 2026-11-24 flicker 3rd pass: original light, occasional 80-350 ms bursts every 0.4-2.5 s, jumps of 5% (70% dimmer). ?v=1795521700, bak27_*.
- 2026-11-24 smoke cut by the plaster wall (fire x 9020 z -1536): smokeWall keeps puffs 0.65*size off the z -1999 face below its top (-3000). streetfx ?v=1795522000, bak28_*.
- 2026-11-24 flicker 4th pass: Darkside Chronicles R101 fire curve (keys 0/15/30/35/45/60 = 60/40/100/60/80/60 %, eased, 1 s loop), normalised to its mean, x0.25 = -10%..+13%. flickerCurve 'random' keeps the bursts. wallfix ?v=1795522100, bak29_*.
- 2026-11-24 strafe footsteps (gvmworker hunks) + PrtSc = screenshot to clipboard (capture.js), both dists (dep_strafe.py).
- 2026-11-24 Edge "127.0.0.1:port – To show your cursor, press Esc" bubble hidden: screen.c bubble thread (EVENT_OBJECT_SHOW
  hook + 100 ms EnumWindows sweep, SW_HIDE on an owned Chrome_WidgetWin_1 popup of our pid with ex NOACTIVATE|TOOLWINDOW|
  TRANSPARENT|TOPMOST, height <= 160). /bubbles on the command line keeps them. Logged once "Edge notice bubble hidden".
  Exe in both dists (old = Gun Survivor.exe.old-20261124-bubble). Tested on a throwaway Edge: hidden 18/18, never painted.
- 2026-11-24 F10 sliders: every range control + SLIDE_SEL selects show an inline slider (settings.js). bak30_*.
- 2026-11-24 FSR 1 (NOT THE GAME, fsr.js): F10 Picture > "upscaler (AMD FSR 1)" off/fsr1, "FSR render scale" 0.77/0.67/
  0.59/0.5, "FSR sharpness" 0-100 (80). EASU + RCAS (ffx_fsr1.h) in a second WebGL2 canvas at output size; the 3D canvas
  renders at scale and goes opacity 0. Measured 721x603 -> 1077x901, 0.10 ms CPU, GL error 0. DLSS/XeSS impossible in
  WebGL; FSR 2/3 temporal = big port (needs motion vectors). viewer.js gets only the 2 FSR lines (dist viewer.js lacks the
  2026-11-14 wireframe change on purpose). ?v=1795522600, bak31_*.
- 2026-11-24 0/0FF lamp: a 32-sided version was rejected ("When the hell did I ask for 32 sided lamp?"), reverted to 12
  (lamp0ff.py N32/CYL_U False, kept). "Facets" complaint still open: asked the user for a PrtSc.
- 2026-11-24 bubble still flashed on click (user). Measured with a screen sampler (scratchpad plt/tb2.c, tb3.c, probe4.ps1):
  SW_HIDE fought Chromium, which re-shows the bubble every ~20 ms of its animation (16 shows per click, 1 frame caught).
  The window is created once with its final ex style and reused: screen.c now makes it WS_EX_LAYERED + alpha 0 on
  EVENT_OBJECT_CREATE (+ SHOW + 100 ms sweep), hook thread TIME_CRITICAL, SW_HIDE only if the alpha call fails.
  Result 0 frames in 215 + 301 samples, 1 show. Exe in both dists (previous = Gun Survivor.exe.old-20261124-bubble2).

**Start sound + power-on card timing (2026-11-24, gamevm.js?v=1795522800, gvmworker.js?v=1795522800, master + both dists).**
- PRESS START's first click played a cut sound: the audio output (context + gvm-pcm worklet) was made lazily by the first
  sound the worker sent; the viewer's sound box made it early, the app had nothing. gvmStart now calls gvmAudio(empty)
  first. First-press envelope now equals the full reference (peak 0.34; before 160 ms at 0.25).
- Violence card shorter than DuckStation: TITLE.BIN title_state_warning_hold (matching decomp src/title/title.c) holds 61
  frames but loads TITTIM.BIN part 1 on frame 3, a blocking read; fastCd's 8x reads shrank it. The worker now keeps the
  drive at its own rate in mode 0 states 0, 2-6 (cd.fastUser restores the option from state 9). Measured state 4:
  1140 ms -> 1725 ms (DuckStation 1767); headphones card (state 6, 301 frames) 5003 ms (DuckStation 5017).
- Then (user: "keep the first message longer, like 2.5 seconds"): NOT THE GAME, gvmworker.js CARD_HOLD_MS = 2500 holds
  state 4 (counter 0x8008040C kept at 0x3B) until 2.5 s; 0 = the game's timing. ?v=1795522900. Measured: hold 2539 ms,
  violence card fade-in -> fade-out end 3732 ms; headphones 5004 ms (unchanged, the game's 301 frames).
- Capcom still (power-on, gamevm.js CAPSTILL): hold 503 -> 120 VBlanks (2.0 s), NOT THE GAME, user 2026-11-24; ?v=1795523000.

- 2026-11-24 Title cards 3 s each + Capcom white 2 s (user: "keep them both each for 3 seconds", "the initial Capcom white screen should be 2 seconds long"). NOT THE GAME. gvmworker.js CARD_HOLD_MS 3000 now holds both state 4 (violence, game 61 frames, counter limit 0x3D) and state 6 (headphones, game 301 frames, 0x12D) for 3000 ms from the state's start, by keeping 0x8008040C below the limit and setting it one short after (cardT/cardS, both in gvmrec_w NOSNAP). The 32-frame cross-fade between them (state 5, ~0.6 s) is the game's. gamevm.js CAPSTILL hold 98 so fade-in 6 + hold 98 + fade-out 16 = 120 VBlanks. Measured in the personal dist's web (serve.py on 8803): violence 3016 ms, headphones 3034 ms, Capcom still visible 1983 ms. Before the still the screen is black (state 0 ~4.7 s + state 1 ~2.9 s before the movie message), not white. Versions: worker ?v=1795523300, gvmrec_w ?v=1795523300, gamevm ?v=1795523400. Master + both dists.
- Test trap: serving a dist's web\ with re-tyrant serve.py lacks server.c's data\ fallback (import-made rooms/models/textures live in dist\data\), so some graphics are missing in such a test tab; timing tests are fine, picture tests need the exe or a data\ fallback.
- 2026-11-24 FMV: JP movies re-encoded VP9 CRF 8 + Opus 160k (pipeline/gs_movies.py), data\fmv\*.webm in both dists (11 files 60 MB vs 22 MB mp4; mp4 kept as fallback, gamevm fmvFile prefers .webm). OPENING.STR luma PSNR vs the decoder: mp4 50.4 / CRF 8 59.5 dB mean. EU set still encoding.

- 2026-11-25 (deployed, both dists): C_37C + C_10D cabinet glass (original texture + reflection, per-entry k/mix/dk),
  C_2D2 TV snow (soft grains, full glass to the bezel lip, faded edges, no diagonal crawl), C_269 wall fixtures closed
  (undersides + end caps, 32 roomfill faces). Blood decal in C_2D2, restart bugs and room-fill reload offer skipped by the user.
  Details: re-tyrant/viewer/VIEWER.md "2026-11-25".


## 2026-11-30 B/19B red shadows, B/0DC windows, shadow levels, texture deband (NOT THE GAME where marked)
All deployed to the viewer and both dists (0756-personal, 1833-full); backups *.bak-20261130-<tag> beside each file.

- **B/19B red shadows** (user: "can you fix red shadows here?", after the Tyrant breaks the panel; flag 140 = word
  0x80063760 mask 0x80000, see memory gun-survivor-b19b-panel-flag). Cause: wall growth tile 35, CLUT 448,480 has 11750
  texels (8,0,0) = 5-bit (1,0,0); the GPU modulates per channel (texel5 * colour) >> 7, so under vertex colour < 128 they
  are black on the console, the float product kept them dark red (51053 px mean (10,1,0) vs (7,10,11)).
  - First fix: the GPU zero cut step(128, texel5 * round(colour*128)) in catalog_view.js SEAM_BLEND (tag psxzero).
  - "make that red desaturated" (tag desat): one-channel 5-bit 1..2 texels -> grey. First version used the max channel.
- **Shadow levels** (user: "is it me or the gamma / brightness is way much higher", "shadows are elevated, I can see more
  colours", then screenshots 228-231: "fix the changes to look like left"). Measured, same 19B camera:
  | shader | p10 | p25 | p50 | mean |
  | before 11-30 (accepted look) | 5 | 7 | 10 | 20.1 |
  | zero cut + max grey | 0 | 1-2 | 10 | 18.1-18.4 |
  | game PSX render (0 key) | 1 | 2 | 10 | - |
  Ceiling mean 11.1 -> 8.8, 29% of pixels darker, coloured specks between black blotches. Max-channel grey touched 13.7% of
  the 19B atlas (201750 R / 80810 B / 27191 G texels) but changed the frame by only 18.4 -> 18.3 (the cut hid most).
  - Result (tags desatluma, nocut; catalog_view.js ?v=1796034004): zero cut REMOVED; one-channel dark texels -> grey of the
    same luminance (Rec.601). 19B frame now identical to before 11-30 (p10/25/50 5/7/10, mean 20.1).
  - Rule from it (user: "make sure you never create this issue again"): any shader/colour fix is A/B'd on whole frames in the
    target room + 2 others (mean, p10/25/50) before deploying; memory shader-fix-scope-whole-frame. A/B method: copy the
    pre-change js (backup) + index.html -> temp _ab_pre.html in viewer/, same camera (localStorage __gammaCam), delete after.
- **Texture deband** (user: "reduced color banding filter or shader ... more refined and hd looking"): deband.js, option
  texDeband "smooth texture gradients (not the game)", default on, picture panel + F10 menu (settings.js). Shader in
  SEAM_BLEND map_fragment (WebGL2 only): 4x4 tent-weighted texelFetch average of texels within DB_T = 2.2/31 of the pixel's
  own texel, clamped to its 256-texel atlas tile, alpha < 0.5 excluded; +-0.5/255 screen hash noise. Uniform only (no
  rebuild). catalog_view.js / deband.js / settings.js ?v=1796034005.
  Measured, 19B window wall close-up: hard steps (>6) 3.38% -> 1.85%, flat 76.4% -> 65.7%, mean 65.9 = 65.9. Whole frame
  on/off: 19B 17.49/17.50, B/0DC 6.58/6.58, 0/000 8.05/8.06. Known: 1-2 level grain in dirty textures is smoothed too
  (strength slider offered, not built).
- **B/0DC windows deeper** (user face marks tris 396-427, tiles 18-20): tools/windows0dc.py [--depth 200] writes
  mods/roomfill/ROOM_B_0DC.json: 4 windows (z=0 plane x 21698..23698, 14840..16840, 8137..10137; x=0 plane z
  11520..13520; y -2600..-999), 96 pane corners moved 200 behind the wall (uvfix), 19 jamb quads / 38 tris unfolded from the
  wall triangle outside each edge (its affine uv + tile + edge colour), merged where the wall mapping continues.
- **Door noise** (user: "does this door intentionally have so much noise"): the grain is in the door texture itself
  (likely DOOR_0B atlas, dumped to scratchpad door_atlas/) and 5-bit dark output amplifies it; A/B with the 0-key render
  still waits for the user to name the room. The deband option now also smooths 1-2 level texture grain.
- Open: B/19B light shafts (user to pick: game's wall band or beams in the air); 2/0DA windows visual check.


## 2026-12-01 texture deband v4: 2x2 sub-pixels (NOT THE GAME)
User (19B floor screenshot images\232.webp): "add a strength slider for the deband and think what you can do about splotchiness
and untreated pixels"; "I don't want it to look like smeared blurred texture with occasional sharp spots"; "is it possible to take
those big pixels and split each pixel in four parts, taking surrounding pixel colors to average the new 4 subpixels".
- Rejected and why: v1 (4x4 bilateral, hard 2-level cut against the ONE texel under the pixel) and v2 (soft 6x6 bilateral) are
  averaging = smear; v1 decided per texel -> blotches on the texel grid; texels > threshold from all neighbours stay raw =
  "untreated pixels". Step smoothing (dequantize, move <= 0.5..1 level toward a 6x6 tent average, range-weighted) keeps
  brightness and edges but still leaves sharp islands on the 19B floor -> kept only as an option.
- Trap: first step-smoothing limit was dbThr*(0.5..1) = 1..2 levels, not 0.5..1: lifted a near-black band, wall close-up mean
  56.21 -> 60.34. Fixed (lim = 0.5*dbThr*(0.5..1), range weight smoothstep(1, 2.5 levels) vs the texel) -> 56.35.
- Trap: GLSL #define DB_SIM( a, b ) also replaced the .b swizzle -> every room program failed to link, rooms drew black. Macro
  params now PA, PB. Check renderer.info.programs[].diagnostics.runnable after any shader change.
- v4 (deband.js, catalog_view.js SEAM_BLEND map_fragment, ?v=1796034011, both builds): option texDeband (default on), select
  texDebandMode: 1 = 2x2 sub-pixels (DEFAULT): each quarter of a texel = 9/16 itself + 3/16 + 3/16 + 1/16 of the neighbours
  towards its corner, a neighbour > 2..6 levels away (strength) is an edge and left out; side neighbours alike and unlike the
  texel (diagonal edge) -> the quarter takes their colour (soft Scale2x). 2 = sub-pixels + step smoothing, 0 = step smoothing.
  Slider texDebandStr 0..100 (default 50). F10 menu rows added. Uniform only, applies at once.
- Measured (canvas crops): 19B floor hard steps >6: off 3.75% -> sub 1.76%; flat 86.4% -> 35.0%; mean 24.19 -> 24.40.
  Window wall: 1.90% -> 0.96%, mean 56.21 -> 56.34. Whole frame off/on: 19B 17.24/17.25, B/0DC 6.56/6.56, 0/000 7.92/7.91.
  Sheets: scratchpad deband_v4_floor.png / deband_v4_wall.png (canvas crops via PUT /captures/deband_v4.json -> re-tyrant\captures).

- v5 (2026-12-01, user: "any other subpixel modes that can give sharp bicubic look but way less pixelation as if there are more
  pixels packed into textures?", "in other words, high texel density shader or filter"): texDebandMode 3 = sharp bicubic
  (Catmull-Rom over 4x4 texels, only texels within 2..6 levels of the nearest one, clamped to the nearest 2x2 alike texels'
  min/max: smooth gradients, hard edges, no ringing), 4 = 4x4 bicubic sub-pixels (same curve at the centre of a 4x4 grid in
  each texel). ?v=1796034012, both builds (patch_deband5.py). Default stays 1.
  Measured: floor hard steps off/2x2/4x4/bicubic 3.75/1.76/1.73/1.71%; wall 1.90/0.96/0.76/0.76%, wall mean 56.21/56.34/56.24/56.24.
  Whole frame means (off/2x2/4x4/bic): 19B 17.13/17.26/17.26/17.26, B/0DC 6.57 all, 0/000 7.88/7.91/7.91/7.91; p10/25/50 unchanged.
  Sheets: scratchpad deband_v5_floor.png / deband_v5_wall.png (captures\deband_v5.json).
- 2026-12-01: deband default OFF (user: "turn the debanding mode off by default"); localStorage key now texDebandOn (old texDeband ignored); deband.js?v=1796034013 master + both builds.


## 2026-12-01 shadow resolution + edge blur sliders (NOT THE GAME)
User: "is it feasible to lower shadow resolution and simultaneously blur the edges to achieve fake higher resolution look?",
"I think we should have a few slider options to lower shadow resolution and apply blur on top of lowres shadows to hide the
aliasing". Also asked "the static shadows have their shadowmaps baked, right?": yes - prop shadows (envPropBuild) render 6 lamp
cube maps once per room build and bake them into a 2048 light map (envPropBake); the actor distance map is cached (only the
actor's mask redraws each frame); moving props (PSHD) redraw their half-size cubes only when something moved.
- shadowq.js (SHQ) + fps.js hunks (patch_shadowq.py), ?v=1796034020, master + both builds. Options (F10 Lighting, after
  "one shadow per actor"): envShadowRes 0..4 = x1/8, 1/4, 1/2, 1 (default), 2 of actor maps 256 and prop cube faces 512 (label
  shows "256 / 512"); envShadowBlur 0.5..4 map texels (default 1 = the old min blur 0.004). Above 1 the 13 blur taps turn by a
  per-pixel angle (no ring copies). Applied on release: actor maps setSize + redraw; PSH key + PSHD sig include shqSig(), so
  cubes are recreated at the new size and the light map re-baked.
- Default = old by construction: rb = blur*1.024/res = 0.004 at 256 (actor) and 2.048/512 (prop), upper clamp 0.046+rb = 0.05,
  bias texel = 2/res, rotation 0 at blur 1.
- A/B old (fps.js.bak-20261201-shadowq as a temp page) vs default: B/0DC 0.02% px changed, 19B >8 diffs only on the blinking
  ceiling lamp, 0/000 only on the idle-animating zombies; means 17.24/17.25, 6.57/6.57, 7.90/7.90, p10/25/50 equal.
  Low settings (x1/4 blur 2.5, x1/8 blur 4): 19B 17.24 / 17.19, 0/000 7.93 / 7.95. Cube sizes measured 64..1024.
  8/124 (zombies walking) could not be A/B'd against the old page frame for frame -> user asked for a photo mode.


## 2026-12-01 photo mode (NOT THE GAME)
User: "create photomode for that" (comparing the shadow sliders in 8/124 while zombies walked between shots).
- photomode.js (PHOTO) + viewer.js hooks after controls.update() (photoCam) and after the POSTFX.histCb line (photoShot);
  patch_photo.py. ?v=1796034040, master index.html + both builds' play.html.
- F8 on/off. Freezes: GVM worker userPause (+ audio suspend) in game mode; viewer `playing`; GCLK.hold (AI, fx, items,
  player in viewer mode); and the effects clock fxNow() for the add-on effects that run on their own rAF timer
  (ventvapour, waterfx, streetfx, windfx, glassbreak, projbeam, skydome, fps.js light-shaft dust; patch_fxclock.py,
  backups .bak-20261201-fxclock). fxNow = page time minus every photo stretch, held while on, so effects continue
  where they were.
- Keys: mouse look (click = pointer lock), WASD move (strafe, never turn), E/Space up, Q down, Shift x4, Ctrl x0.2,
  wheel FOV, R back to the game camera, H hide #ribbon/#ui/#evlog/#ppk, P save photo_YYYYMMDD_HHMMSS.png. F10 menu
  keeps its keys while open. Off: viewer camera/target/fov/controls restored; game mode camera goes back to the game.
- Measured 8/124 (pixels changed between two shots 1 s apart): viewer live 4.12%, photo before fxNow 0.9-1.3% (all
  the vent vapour sprites), with fxNow 0.006% at 1/255 (a two-frame +-1 toggle on ~70 px), often 0.
  Game mode live 49.6%, frozen 0.072% then 0.003%, after moving 0%; game frames held, resume on F8.
  W 0.5 s = 1033 units, E 0.3 s = 480; H hides 4 panels and restores; PNG 491 KB.


## 2026-12-01 actor shadow resolution + edge blur sliders (NOT THE GAME)
User: "add actor shadow resolution slider", "and their shadow edge blur".
- shadowq.js SHQ.ares / SHQ.ablur, F10 Lighting rows after "shadow edge blur": envShadowActorRes (0 = same as shadow
  resolution, then 32, 64, 128, 256, 512, 1024, 2048) and envShadowActorBlur (25 = same as shadow edge blur, then
  0.50..4.00 actor map texels). fps.js shqARes()/shqABlur() feed the actor maps only (setSize + redraw); the prop
  light map key (shqSig) does not include them, so no re-bake. patch_shqactor.py, ?v=1796034050 master + both builds,
  backups .bak-20261201-shqactor.
- Default "same" = previous behaviour by construction. Checked 8/124 frozen (photo mode): labels 2048 / 3.00 / same (x);
  PSH key unchanged across actor changes. Pixel numbers from that run are not reported: the user was changing the
  shared sliders in the same tab during it.


## 2026-12-01 "actor shadow sliders do nothing" + one shadow kind per actor (NOT THE GAME)
User: "actors shadow sliders do nothing, I don't see any degrading or blur? are we at 32 pix shadows already?" and
"there can't be both original shadow and enhanced one. Enhanced lighting switches off psx under actor circular shadow
and turns on proper ones, toggling off brings back circular shadows and turns the enhanced ones off".
- Cause 1: the user's saved state had lamp shadows off (reTyrant.envShadow=0) with enhanced lighting on, so no actor
  lamp shadow existed for the sliders to act on.
- Cause 2: in 0/000 the actor lamp shadow is almost invisible anyway. With lamp shadows on the maps really were 32 px,
  blur 4 (both zombies, shRes 32 / shBlur 4), but the lamp lighting the zombie (fit light 1, r0 546) sits 3650 away, so
  its light on that floor is a few levels: frozen top-down A/B 32 px blur 4 vs 2048 px: 6.9% px changed, none > 8/255.
  The visible floor shadows there are the window cookie and props. Judge the actor sliders in a room with a near lamp
  (8/124 under the fixtures, C/10D).
- Fix (both requests): dropshadow.js dshLiveOff() - the game's live round shadow (row 491) is hidden whenever the
  actor's lamp shadow is drawn (enhanced lighting + lamp shadows), no longer only with envPool too. fps.js: envShadow
  follows envLight (on change and at page load), so enhanced on = lamp shadows, off = round shadows. Unticking lamp
  shadows alone brings the round shadow back. Measured 0/000: load/on: lamp 2/2, round 0; off: lamp 0, round 2;
  lamp unticked: lamp 0, round 2. The contact blob inside the lamp shadow (shA -1, where no lamp reaches) is unchanged.
  patch_oneshadow.py (CRLF-safe), ?v=1796034061 master + both builds, backups .bak-20261201-oneshadow.

- 2026-12-01 (deployed, both dists): B_32B parking garage (Umbrella B1F). Spotlights (game tris 110-125 + twins 1113-1128,
  tile 6 u128 v192 62x62) faded round by a roomfill paint (core r13 kept, smoothstep to 0 at r29, texels past it cut; the
  square's edge texels were 32-49 bright). Dark ceiling over the beams: the game leaves the space above them open; one
  plane at y -4005 (5 above the spotlight quads) x -6000..6000 z -12000..12000, 3000 cells, tile 11 concrete rgb 28, and
  the walls x 6000 / z -12000 closed from their top -3750 up to it. 44 fill quads. Tool: re-tyrant/tools/glowround_b32b.py
  (args R1 R2). Build index.json patched by entry (backup .bak-20261201-b32b).

- 2026-12-01 baked GI pilot 0/000 (NOT THE GAME, viewer master only, envGI off by default; user: "this experimental GI
  per room settings will be off by default for now"). tools/gi_bake.py (Blender 5.1 Cycles CUDA, headless) bakes per
  light-map cell quads (envPropLayout at 2048) one layer per source; tools/gi_rooms.json per room: emit groups = the
  room's own lamp faces (box + atlas texel x game col > min_bright; 0/000: the 44 sconce shade faces, warm, one layer
  em_sconce), window moonlight, AO 1 m. 128 spp: 332 s. tools/gi_fit.py 'level' mode (game vertex colours are flat, a
  fit is meaningless): em layers share 0.75 of the game mean, window p99.5 -> 1.2, AO 0.25. Result: mean 0.82 vs game
  0.62, median 0.135, 38% corners black. A/B (Blender, altar camera): mean 34.5 -> 44.1 of 255, dark px 13.3% -> 8.6%,
  68.6% px changed; real light pools at the sconces. Open: shades/candles bake dark (emitter faces and thin back
  faces are not lit receivers), viewer overlay gibake.js + scenarios.js (F10 room lighting) not deployed.

- 2026-12-01 (deployed, both dists ?v=1796090000): anti-aliasing options, F10 > Graphics (user "Add antialiasing options
  for geometry in the F 10 settings"). The canvas always had the browser's 4x MSAA (gl.SAMPLES 4, card max 8; fixed at
  context creation). aa.js adds: supersampling #aaSS off/1.5x/2x (viewer.js resize multiplies the pixel ratio; skipped
  while FSR is on; HEAVY in settings.js), and FXAA #aaFxaa (console FXAA, unshifted to the front of POSTFX.passes so it
  sees the frame before grade/CA; skips pixels with luma range < max(0.031, 0.125 max)). localStorage aaSS / aaFxaa.
  Both off = the picture as before. Measured at 1409x901: buffer 2818x1802 at 2x; frame time stays at the 16.7 ms
  vsync in every mode (B_32B). Sheet re-tyrant/captures/aa_ab2.png (3x crops).

## 2026-12-01 hide actors, 2/4E5 doors, continue sound, Quest sticks, VR crouch (NOT THE GAME where marked)
- Hide actors (NOT THE GAME): ribbon button #rbActHide, re-tyrant/viewer/hideactors.js. actHideBegin() hides evActors
  a.o (pickup items, meta.id ITEM*, stay), DSH.grp (round shadows) and scene children with userData.tyHolder (Tyrant mod)
  for viewer.js's render only; actHideEnd() puts them back after photoShot. Not remembered. viewer.js v=1796100000.
- 2/4E5 sliding doors over the floor: doors = section 2 STG2_4E5_3 (ot 2), floor = section 1 (ot 0); ot 2 draws over
  ot 0 whatever the depth. catalog_view.js CAT_OTFIX ROOM_2_4E5 {1: 2} (as 10/251). v=1796100100.
- Continue screen sound cut (ours): the continue reload shows load band 3 (180 VSyncs) 1.95 s after the LMB press; the
  worker hooks 8008FB60 / 800734BC posted {hold:true} at once (40 ms fade, RMS 0.075 -> exactly 0 at 2.05 s). Now
  gvmworker.js arms cardMute = now + HOLD_MUTE (1.5 s) and the loop mutes only a wait that outlasts it (cardMuted ->
  mirrorSync after). Measured after: 0.11 at 2.0 s -> 0.0013 at 3.4 s, natural decay. v=1796100200.
- Quest sticks (vr/web/xr.js, v=1796100400): left stick press = running mode on/off (XR.runOn: left stick walking also
  holds Shift; haptics 1 pulse on / 2 off; in the F10 menu it closes the menu, xrRunToggle); right stick press =
  level select -> cheats -> SAVE (svOpen('save')) -> closed (xrMenuToggle). xrSaveCanvas draws #saveMenu on the VR
  menu panel (read back from its HTML: 5x2 cells around the selection with pictures, description, the yes/no box);
  savemenu.js reads e.code, so xrKey's ArrowX / Space / Backspace drive it. The F10 menu has no Quest button now.
- VR crouch (xr.js xrCrouch + vrbody.js vrbCrouch): before, the rig put the head on the game eye at any real height.
  Now neck height (eye - head-frame 0.10 up / 0.08 forward, so pitch is not a crouch) vs XR.standH (max this session,
  reset at entry) gives XR.crouch (m, <= 1.0); the view drops 1:1, S.crouch = (crouch - 0.02) x 1000 to the body.
  vrbCrouch: pelvis down + back 0.45x, torso leans asin(back / |Head-Torso|), then the pelvis is raised by what the eye
  went below S.crouch (exact), two-bone leg IK to the standing feet (knees forward, 0.25 out), feet keep their turn,
  body slid so the model eye is on S.eye across the floor. Pelvis cap 0.72 x leg = eye drop 607 mm. VRB.crouchDrop feeds
  xrShoulderPt (M79 shoulder). Game not told. Pane test (srvtest on the full build, fake VRB.src): eye drop exact at
  0..600 mm, feet y 85 unchanged, knees 175/117/95/82/76 deg. Trap: Object3D.worldToLocal writes into its argument
  (the first version reused the vector: pelvis went to the floor). Sheet captures/vr_crouch_sheet.png.
- Trap: srvtest PUT /saves/ writes into the dist's data\saves (the user's saves); move test files out at once.

## 2026-12-01 2/6 switch glow (actor-OT blended faces)
- 2/6 switch glow vanishing from a distance (ours, game fixed): the cyan additive quad (ROOM_2_261 faces 0-1, ot 2, x 81) sits 4 units behind the ot 0 panel frame (face 882, x 85). Its blended (STP) pass was depth-tested against the room OT, so from the side (e.g. game (1300, 10500)) the frame covered it; the game's own render (psxSoft) shows it there, because the actor OT (ot 2) is drawn after the whole room OT. Not distance: angle. catalog_view.js otlXray (as otlBoard): blended ot 2 faces are depth-tested only where an actor-OT surface is in front (stencil != 1); a twin draws them over room-OT pixels (stencil == 1) with no depth test in game mode, with the OTPRE 1000 pull in viewer mode. Verified in the seed tab: hidden with the depth test, shown with the twin, matches psxSoft. Touches 80 rooms with blended ot 2 faces (scratchpad blend_ot2.py). catalog_view.js v=1796100800 (master only; builds not deployed until the 3-room A/B).

## 2026-12-01 switch glows: red pop fixed, swColor = CLUT row swap
- Red frame popping through 2/6's blue shimmer: two writers on the glow tiles in game mode. gamevm.js gvmVram re-samples the
  tiles from the game's own 800934E8 copies (stage 2 800F0520, every 2 frames), and catalog_view.js's baked 12-state loop
  (meta.texanim, catalog.py PALETTE_ANIM) wrote its states (rows y+2..y+13, red among them) every 8 frames. The loop now stands
  down in game mode for the game's room (window.TEXANIM_GAME = true: old behaviour). 2/6 tile red in 231/240 frames -> 0/181.
- Game rows (flags clear in VRAM): 2/6 (576,496) 497/498 blue, 499/500 red (n+3 when F106 && F104); 2/6 (576,501) 502/503 red,
  504/505 cyan (F105); 2/10 (704,200) 201/202 blue, 203/204 red (F113). catalog.py's "1..12 every 8 ticks" comment is wrong for
  these rooms: the code (engine.js 800F0520) toggles A 0/1 every 2 frames.
- Option swColor (NOT THE GAME, swcolor.js): for 2/6 (576,496) and 2/10 (704,200) the row pair is swapped (n 1<->3, 2<->4):
  game mode via swcRow in gvmVram (row y matched against y+1..y+4), viewer mode via swcSwap in vopClut. No recolouring.

## 2026-12-01 2/16 capsule lids rest on the floor (NOT THE GAME's data)
- ROOM_2_643 section STG2_643_3 (coords 12..21, clip 1, 81 frames, one-shot): the game's matrices end with every lid wholly
  under the floor (y 0): top 145..278, bottom 269..404 below, up to 584 mid-fall. The PSX hides it by OT order (lids ot 2).
- catalog_view.js lidFloorFix (table LID_FLOOR): at model load each lid's ty is lifted per frame by (lowest corner - floor) +
  4 when below the floor; frames on or above it (closed lids, y 0) untouched. 762 lid-frames lifted. Draw order unchanged.
  window.LID_FLOOR_OFF = true before the load = game data. Side view: GunSurvivor-App\captures\lids_2_16_side.png.
- 2/16 Tyrants (open question): capsule event script runs only while F114 clear (800F0520 room 16); spawn group 0 (two
  OBJ_17, behaviour 23) is gated by flag 134, group 2 = EV_196. No random call found in the room's per-frame code.

## 2026-12-01 2/16 Tyrants answered (live test, game behaviour)
- 2/16 spawn groups pick by bank-4 flags (word 0x80063760): 134 clear -> group 0 two Tyrants (OBJ_17, beh 23);
  else 142 clear -> group 1 (empty); else group 2, four cleaners (EV_196, beh 30).
- 134: cleaners cutscene, D/0 Library 1F entry 5 (pc 091C) or E/0 Arcade 1F entry 5 (pc 0820).
  142: stage 14 room load 800EF93C, room 0 (E/0) - not in any script, so gamedb 'flag 142 4' shows no setter.
- So Library route = empty 2/16, Arcade route = cleaners, neither = Tyrants. Verified live with in-room pokes + warpRoom
  door replay from 2/15 (warpRoom keeps RAM; fpsStage resets the story flags).

## 2026-12-01 key 2 in play opened F10 (shadowed window.LV)
- ladvr.js declared `const LV = {ids, R, HALF, STEP, SIDES, last}` at top level. A top-level const of a classic script
  lives in the shared global lexical scope, so every other script's bare `LV` meant it, not levelsel.js window.LV:
  `window.LV && LV.open` = undefined everywhere (app.js, relock.js, xr.js, fps.js, settings...). In play lvlOpen exits
  the pointer lock; app.js's pointerlockchange saw "no menu open" and opened F10. Renamed to LDV (ladvr.js?v=3, both builds).
- Other exported menu objects checked: SM/SV/MC clean; cuthits.js `const CH` shadows cheats.js window.CH, but every outside
  check spells window.CH.open, so it holds. Do not name a new top-level const LV/SM/SV/MC/CH/ST.

## 2026-12-01 3/29B cocoons did not occlude (solid faces wrote the room-OT stencil)
- The cocoons + tree are one Blender round-trip fill (ROOM_3_29B.json, 640 faces, all solid+depth). CAT_SOLID only changed
  their stencil FUNC to Always; they still wrote ref 1 = "room-OT pixel". Blended ot 2 faces (the ceiling webs) have an
  otlXray twin drawn with stencil Equal 1 and no depth test in game mode (viewer: depth pulled OTPRE_UNITS toward the eye),
  so the webs painted over the cocoons from behind. Fix CAT_SOLID_REF: a solid face writes 0 (actor-OT geometry).
- Who reads the stencil (checked live): otlXray twins (Equal 1) and the blended faces themselves (NotEqual 1) change;
  ot 0 room / layer-1 actors (Equal 1 mask 2) and otzFlat (Equal 4 mask 4) see no difference between 1 and 0.
- A/B game mode, ref 1 vs 0 rendered in one task: 3/29B 0-13964 px by heading (only where blended webs meet the fill),
  3/33A 0, 6/0 0. Deployed by hunk to both builds, catalog_view.js?v=1796101201.

## 2026-12-01 F/06E ceiling TVs closed (roomfill, NOT THE GAME)
- The user's "boxes" (tris 136-141, 274, 275, 280, 281, tile 17) are two tilted ceiling TVs, front picture "FERNSEHER"
  (u 25..86 v 64..102), mount strip tris 276-279. The game built TV 1 as front + one side, TV 2 as front + both sides.
- tools/tv06efill.py writes 7 faces (solid+depth, fl 2, coord 0): TV 1 the mirrored side, then back/top/bottom of both,
  from the casing strip u 26..85 v 64..68; colours top 45, bottom 100, back 50->90 (the sides are lit from below).
- Deployed: ROOM_F_06E.json copied + index entry patched in both builds (index backups .bak-20261201-tv06e).
- 2026-12-01 (user "close the mount strips too"): the flat mount strips (tris 276/277, 278/279) lie in each TV's depth
  middle (0.497 of the side edge). Hidden and replaced by square posts 49 x 49 (the strip width) centred on them along the
  TV depth edge, 4 walls + top cap with the strip's texels; the foot lies on the tilted TV top. 17 faces total.

## 2026-12-01 F/06E ceiling lamps 12-sided (roomfill, NOT THE GAME)
- Four hexagonal cylinders under the ceiling (centres x -1175.2 / 1764, z 319.7 / 2759.7, r 144, y -3480..-3099), sides
  tile 19 (one tile 18) v 128..198, colour 30 top / 43-54 bottom; white glass hexagon under each (tile 1, 255, 4 tris).
  Lamp 3 lacked the -60..0 and 0..60 sides, lamp 4 also 60..120 (fixed cameras never saw them).
- tools/lamp06e.py: missing sides = lamp 1's side at the same angles; 12 sides keeping the 6 hex vertices' game uv, added
  vertices at mid angle with the side's uv/colour midpoint; glass 12-gon fan. Facing rule asserted on the game tris.
  Shares mods/roomfill/ROOM_F_06E.json with tv06efill.py (each keeps the other's faces; hide is a union): 153 faces, 58 hidden.

## 2026-12-01 F/000 EXIT glow, drum kit, lamps (roomfill, NOT THE GAME)
- EXIT glow (tris 712/713, tile 47, fl 22 additive, colour 43/40/43, wall x -13190, y -2640..-1979, z -4059..-2980):
  the game's own picture (fxFull) has the same hard rectangle; the texels are a green noise band over another picture,
  not a radial glow. tools/glow000.py: grid with lines at the EXIT sign's rectangle (tris 746/747, centred), vertex
  colour = game colour x f(a) x f(b), f = 1 over the sign span, smoothstep to 0 at the edge. 96 tris.
- Drum kit (tile 23): floor tom = upright octagon (cap 546-551, sides 552-563, 6 of 8), toms = leaning hexagons
  (caps 184-187 / 180-183, sides 574-581 / 582-589, 4 of 6, far heads missing). tools/drum000.py: axis = cap plane
  normal, each side split at mid angle (uv/colour midpoints of its own corners), cap 2N-gon fan. Side quads are split
  so one triangle holds 1 cap corner: pair it with the 2-cap triangle sharing an edge whose corners all lie over that
  cap edge (perpendicular to the axis), not just any shared edge (the neighbour side shares one too).
- Lamps (shade tile 25, glass tile 30): hexagonal cones, apex y -2470, rim -2350, r 160, x -770 / 1650 / 3779, z -6230;
  each lacks the -120..-60 face. The shade uv is radial and per vertex, so tools/lamp000.py rebuilds 12 faces from
  vertex data (missing face included) and a 12-gon glass.
- All three tools share mods/roomfill/ROOM_F_000.json (tag-filtered faces, hide union): 252 faces, 71 hidden.

## 2026-12-01 F/000 tall cabinet closed (roomfill, NOT THE GAME)
- Box y -1600..0, footprint A (-6100, 6500), B (-5413, 6910), C (-5721, 7425), D (-6408, 7015); the game builds only the
  front A-B (974/975) and side B-C (734/735), coord 1, tile 24. tools/cab000.py adds side D-A and back C-D with the
  user's reference: the low cabinet's side 768/769 (uv 143..164 x 141..165, colour 41), and the top with its top 770/771
  (uv 142..160 x 138..182, colour 90/70/68). 6 triangles; ROOM_F_000.json now 258 faces, 71 hidden.

## 2026-12-01 RULE: every added roomfill object is solid, except glows
- User: "what the fuck is with the drawing order? every new object is solid, okay?" ... "except for glow".
  A fill face without `solid` takes the room OT stencil path, so ot 2 blended faces' twins and the OT order draw over it.
  Every fill tool now writes 'solid': 1 on each face (drum000, lamp000, cab000, lamp06e; tv06efill already did);
  glow000 (additive EXIT glow) stays non-solid. Check new tools: grep "'solid'" before deploying.

## 2026-12-01 Draw modes through the Blender round trip + add-on renamed "RE Survivor Bridge" (NOT THE GAME)
- Codes (shared by polypick.js DRAW, blender_rt.py DRAW_NAMES, re_survivor_bridge.py DRAW_ITEMS): 0 not set (= solid),
  1 solid (depth + solid), 2 decal (depth only, room depth stencil), 3 additive (fl|4|0x10), 4 half (fl|4), 5 subtract
  (fl|4|0x20), 6 add 25% (fl|4|0x30), 7 water (own fl + water). Blend codes clear fl bits 0x34 first.
- Marks panel (polypick.js?v=17): "draw:" checkbox row sets m.draw on every mark; unset marks show their current mode
  (fill face water/solid/depth, else fl semi-transparency mode). send() writes face INT attribute gs_draw.
- Blender add-on: tools/re_survivor_bridge.py (was gs_roundtrip.py), sidebar tab "RE Survivor", box "Draw as": Set on
  selected (edit) / all faces (object), Select these faces, per-mode counts. dump() returns T["draw"]; convert() ->
  apply_draw() writes fl/solid/depth/water + an informational "draw" name on each fill face.
- Portable copy for other PCs / new Blender: tools/blender_addon/ (re_survivor_bridge.py legacy add-on, 4.2+ extension
  zip with blender_manifest.toml [network permission], INSTALL.md, build_addon.py [--install]). blender_rt finds the
  module under either name, legacy or bl_ext.<repo>.

## 2026-12-01 F/000 dusty lamp light cones (lampshaft.js, option lampShafts; NOT THE GAME)
- User: screenshot of the F/000 bar with strokes from each of the three pendant shades to the counter, "add some dusty
  cone light shafts here". Game draws no beam (only the glass, tile 30 colour 250/210/130).
- lampshaft.js: per lamp a 16-sided outward hull round a cone (rim y -2350 r 160, centres x -770 / 1650 / 3779, z -6230,
  radius + 0.34 per unit down, to the floor y 0), depth-tested (stools/actors in front hide it; camera inside the cone
  -> BackSide + march from the eye). Fragment: 20 jittered samples from the hull point to the bounding cylinder/slab
  exit; density = radial smoothstep(0.35..1) x exp(-2.2 h) x 3D noise dust; boxes in LSH.solid carved out (counter
  top y -999, x -1500..5500, z -7499..-6000). Plus 36 drifting twinkling motes per cone (Points). Colour 1.0/0.84/0.58,
  k 5 (k 1 was invisible: tuned live in the full build). 60 fps at 800x622 in the test tab.
- Hooks: catalog_view.js lsApply() after pbApply(); viewer index.html label + script; builds: play.html label + script,
  settings.js F10 list ['lampShafts', ...] after projBeam. v=1796120002 (lampshaft), 1796120001 (catalog_view, settings).
  Other rooms: one LSH entry (lamps, rim y/r, spread, solids).

- 2026-12-01 lampShafts k 5 -> 1.1 (user, on the k 1 screenshot: "this intensity +10 percent"), lampshaft.js v=1796120003 both builds.

## 2026-12-01 C/10D window: masked subtle reflection + breakable (glassrefl.js / glassbreak.js; NOT THE GAME)
- User: "ROOM_C_10D tris 746-749 tile 30 add mask and subtle reflection, make window breakable, you can find similar
  windows in other rooms that have broken version", then "hospital 2f windows only".
- Window: z 4577 wall, x -650..650, y -2500..-1000; page 12 CLUT 480,482, u 96-143 v 96-159 (48 x 64), opaque dark
  gradient glass. Panes u 97-117 / 121-141, v 98-155 (frame u 96 / 142-143, mullion 118-120, rows 96-97 / 156-159, from
  texel column/row means).
- Reflection: GLASS_PAINT ROOM_C_10D second entry, k 0.3 mix 0 dk 0 soft 2 (the D/093 windows' setting).
- Broken picture: the disc has none for this window; the hospital 2F one (12/7, models/glass/broken_window.png, 64 x 64,
  panes u 3-27 / 33-60) resampled nearest onto these panes -> models/glass/broken_window_c10d.png (left 48 columns =
  this window; shards = its own glass texels +40, texels next to the hole +75 as the lit broken edge). Script
  scratchpad c10d_broken.py. GB_ROOMS entry field 'pic' (per room, the overlay material's texture).
- Trap: the game draws this window as two quads (top / bottom half) each cut diagonally ACROSS both panes, so the
  per-face pane choice broke a diagonal wedge only. glassbreak.js now gives each face up to two panes (gbR2 / gbP2
  attributes, the second pane any other rectangle the face's uv box touches), the fragment shader picks the pane by
  texel, gbKeyAt() does the same for shots and gbPaneOf; a face's reflection goes off only when all its panes are broken.
- Deployed both builds (backups .bak-20261201-c10d): glassrefl v=1796120101, glassbreak v=1796120102.

## 2026-12-01 C/10D broken window shimmer fixed (glassbreak.js)
- User: "i can see broken window shimmering in motion". Measured with dev/gbflicker.js (own camera, sub-pixel steps,
  readPixels after each render; 'back' = pixels flipping > 64 and back within 3 frames): static camera 0, broken window
  4435 per 40 frames at a 0.34 px pan, intact 0, overlay hidden 0, every other child/mesh hidden still 4435.
- Cause: one texel column u 117 (left pane's last texel, by the mullion). The pane rectangle comes in as an
  interpolated varying; a per-face constant comes out as 116.99998 at some pixels, so "t <= vR.z" failed and the pixel
  was discarded (base glass 65 instead of hole black), differently for every camera position. Latent in every
  GB_ROOMS room (pane edges at the rect border).
- Fix: gbIn() with half-texel margins (panes, second pane, TV). After: 0 / 47 / 34 (walk numbers = plain edge motion,
  intact glass level). A first guess (texel-edge aliasing; sharp pixel-art AA) changed nothing (4435) and was reverted.

## 2026-12-01 Breakable panes: flying shards + break sound (glassbreak.js gbBurst; NOT THE GAME placement)
- User: "don't forget flying glass shards effect upon shooting the glass", "sound effect too".
- The game's own window hit (STG12 800F0C34 etc.): effect 0xE (8009AAB4 -> 8009A65C = fxscr.js glassBurst / STEP.shard)
  and room bank sounds 2 + 3 (12/2; 12/5 = 1 + 2; 0/2, 8/0, 12/10 the same sample). VAB package 369 program 0: tone 2
  vol 120 pan 0 centre 84 fine 0, tone 3 vol 120 pan 127 centre 84 fine 15 -> one crash sample, hard L + hard R, detuned.
- Here: on a pane's first break, the pane rectangle is mapped to game world through the hit face's uv (affine on the
  triangle), M = its centre, yaw = FXS.glassYaw ^ 0x800 (into the room, as the worker's shardsIn patch on the game's
  own 8009AAB4); 12 shards ticked by FXS.STEP.shard at 30 Hz on the host, drawn with fx.js's shard models (rfxShardM,
  under root), landed ones as the 'glass' glint sprites (models/glass/fx_glass.png = fx_common.png u 3904-4095, half
  blended). fx_common.json is NOT shipped to the app (it would switch on viewer-mode blood/roach paths).
- Sound: models/glass/glass_break.wav (= audio/SE_6_12_2_2.wav, 11025 Hz, 2.22 s), played on GVM.au.ctx twice (pan -1
  rate 1, pan +1 rate 2^(-15/1536)), gain 120/127 x gvmGainGet('gvmSfx') (ribbon mute + F10 SFX volume). No positional.
- New build files: models/FX_0000C.json/.bin, FX_006B8.json/.bin, models/glass/fx_glass.png, glass_break.wav.
- Measured C/10D: 12 shards, all on the floor by ~0.6 s, glints gone by 1.3 s; bursts/sounds counters GBF.stat.
  window.GB_FX = false turns both off. Backups glassbreak.js.bak-20261201-shards.

## 2026-12-01 C/1C2 skylight panes didn't break with the optimised-rooms mod (glassbreak.js gbOpen)
- User (screenshot captures/user_c1c2_glass_20261201.webp): "shooting newly created glass doesn't break it but only
  disables reflection and leaves flat color pane"; only the game's own windows broke.
- Cause: 'open' panes (blended glass: C/1C2 skylight) are broken by folding the pane's faces and drawing a copy with the
  broken cell; gbOpen skipped indexed geometry, and "Mod: optimised rooms" (roomopt.js) welds every room into indexed
  buckets. gbGlass still switched the reflection off, so the pane went flat. Reproduced in the full build with roOn: 5
  shot panes, 0 hole meshes.
- Fix: indexed meshes get the face's index triplet made degenerate (I[f*3+1] = I[f*3+2] = I[f*3]; a shared vertex can't
  be moved), the copy reads attributes through the index. After: 5 hole meshes, same picture as unwelded.
- 12/5 native windows (STG_WIN '12/5'): the z 0 glass wall (u 0-63 v 0-63 <- VRAM move), the sloped strip (u 128-191
  v 64-127) and the z -12000 pair; ours: the 4 top skylight cells + cell u 64-127 v 64-127 (GB_ROOMS ROOM_C_1C2).

## 2026-12-01 C/1C2 sloped skylight strip shimmered (glassrefl.js glrCornerClips)
- User (captures/user_c1c2_slope_shimmer_20261201.webp, tris 548/549/552/553): "this pane is glitchy, shimmering,
  reflection glitches". Speckles on the lower part of the strip, moving with the camera.
- Isolated by toggles while panning the camera 0.6/frame (pixel flip-backs > 6 in the pane's box): base 27735; glass
  overlay hidden 0; pScale 1 19883; pClip 0 27735; GLR.corner 0 -> 0.
- Cause: the strip's mirror pass gets two corner clips from its neighbours: y <= 3000 (ceiling, three coords) and
  z >= 0 (the glass wall). Geometry lying on those planes (ceiling frame, wall edge) is at clip distance ~0, so float
  noise cut it in and out per pixel.
- Fix: corner clip planes keep a 4-unit margin (constant + 4). eps 1/4/16 all measured 0 flips.

## 2026-12-02 C/1C2 skylight: no reflection on the horizontal glass (glassrefl.js GLR_NO_CEIL)
- User (captures/user_c1c2_ceiling_refl_20261201.webp): "this reflection shouldn't happen", circled the skylight top.
- All 16 meshes[2] faces are the game's own blended glass (with and without the optimised-rooms weld, so not a weld
  bug). The 12 horizontal ones at y -3000 close the top of a light well; mirrored about that plane the well's walls
  showed as a second, ghost well inside the glass.
- Fix: GLR_NO_CEIL = {ROOM_C_1C2: 1}; glrPlanesOf skips faces with |n.y| > 0.99 in those rooms (plane id 0 = overlay
  discards = the game's glass alone). Planes 4 -> 3; sloped strip + z 0 / z -12000 walls keep their reflection.

## 2026-12-02 C/1C2 reflections: subtle, all glass but the angled strip (glassrefl.js GLR_ROOM_RULE)
- User: "make the reflections subtle, use all glass panels but exclude reflections from the angled one". Supersedes
  GLR_NO_CEIL of the same day (horizontal skylight skipped), which is removed.
- GLR_ROOM_RULE = {ROOM_C_1C2: {skip: 'slope', k: 0.5}}: skip 'slope' = glass faces whose normal is not axis-aligned
  (max |component| < 0.99) keep plane id 0 (no reflection); k multiplies glrRk (= (1 - room dark) x k, both modes).
- Measured: planes skylight (0,1,0) + z 0 wall + z -12000 pair, no slope; skylight view mean added brightness 7.7 at
  k 1 -> 4.5 at k 0.5. Capture captures/c1c2_refl_subtle_noslope.jpg.

- 2026-12-02 follow-up, user "make it even more subtle": C/1C2 k 0.5 -> 0.25 (glassrefl.js v=1796120110). Skylight view
  mean added brightness over pixels changed by > 3: 3.6 -> 1.3. Capture captures/c1c2_refl_k025.jpg.

- 2026-12-02 follow-up, user "now add same strength reflection to angled one": C/1C2 rule = {k: 0.25}, no skip
  (glassrefl.js v=1796120111). All 4 planes reflect at k 0.25; strip mean added brightness 2.6, shimmer probe 0.

- 2026-12-02, user "Reflections turn on and off ... at a certain distance or angle ... enable them when I approach the corner"
  + "take the ceiling ones as one unit and the wall ones as the second unit" (glassrefl.js v=1796120114):
  - Popping cause: glrPlanarPick drew only pMax 2 planes and dropped planes under pMinArea 0.01 of the screen. Now
    pMax 4 (GLR_Q high/medium 4, low 2), pMinArea 0; 4 texture slots (glrT0-3, glrM0-3, VR slots i*4+k).
  - Units: GLR_ROOM_RULE ROOM_C_1C2 merge {deg: 35, d: 1100} -> planes 2[2,3] (skylight + angled strip, ceiling plane),
    5[5] (z0 wall), 4[4] (z12000 pair). Each slot has its plane in glrPl[k]; the fragment looks up the mirror picture at
    the point where the eye ray meets the unit plane (not at its own position), so the angled strip continues the
    ceiling picture. Units with an angled member (deg > 1) skip the scissor rect (the lookup leaves the box).
  - Walk z 6000->2000 looking at the corner: ceiling unit 190k -> 586k lit px, wall fades smoothly, no zero frames.
    One edge view (z 1500 looking x 6000) lost 6602 dim px vs separate planes (corner clips of the union box). Ms 3-7.

- 2026-12-02, E/000 lamps (user marks tris 691-712 + 472-491: "double the sides, make covers dark, not white"): tools/lamps_e000.py
  -> mods/roomfill/ROOM_E_000.json (both builds, index entry patched). 6 lamps, hex pyramid shade (tile -1 fl 1: lit, so it
  renders white) + hex cover (tile 3) -> 12-sided closed shade, unlit dark grey + 12-gon cover, game uv, colours x 0.2.
  The game's additive glow quad (tile 43, CAT_GLOW, tris 655-666, y -3234) lies 86 below each cover and kept the dark cover
  light grey; uvfix e.p lifts it to y -3330 (above the rim), so the cover hides its centre. Cover centre 255 -> 14.

- 2026-12-02 correction, user "remove dark circles under lamps, how are they supposed to shine": "covers" meant the shades.
  lamps_e000.py COVER_K 1.0 (bulbs = game colours), GLOW_LIFT False (glow quads at the game's y). Shades stay dark grey.
  Bulb centre 208,239,234 (game 255). Capture captures/e000_lamps12_bright.jpg.

- 2026-12-02 E/060 lamps (user "double the detail here", marks tris 894-924 + 838-869): tools/lamps_e060.py (copy of
  lamps_e000.py). 8 lamps, coord 1 (E/000's are coord 0), apex y -4248, rim -3920 r 240. Shade tile 43 fl 2 textured,
  game colours kept (apex 54, rim 85), closed 12 sides (game had 3-5); bulb tile 48 12-gon. 176 faces, hide 62.
  fpsStage(14,1). Captures captures/e060_lamps12_below.jpg, e060_lamps12_side.jpg.

- 2026-12-02 E/0B8 ceiling glows round (user "apply glow fix where you make rectangular glow textures round with soft
  falloff", marks tris 34-45): CAT_GLOW ROOM_E_0B8 [[3, 0, 80, 63, 142]] (catalog_view.js master + both builds,
  ?v=1796200000, backups .bak-20261202-e0b8glow). The 6 halo quads (480 wide, y -3789, fl 22, STP texels) sit 50 below
  each lamp's bright 250-wide bottom panel (tris 74-75, tile 6): the solid square seen is that panel, not the glow.
  Measured from straight below (mean of 4 axis / 4 diagonal points): r240 game 23/30 -> 6/2, r220 46/43 -> 25/21,
  r190 68/66 -> 67/66. Tried first and withdrawn: a texel paint (tools/glowround_e0b8.py, R 10..30, stp) shrank the
  halo (r190 18/15); without stp the paint drew the glow opaque over the panel. rfShow() does not toggle paints; use
  rfPaintApply(false/true). Test tab needs cheats {hp, foes} (localStorage reTyrantCheats) or the player dies there
  and the room unloads mid-grab. tools/gamedb.py: 'room ROOM_X' crashed on its fills query (r.r.model), fixed.

- 2026-12-02 E/0FD bar stools 16-sided (user "make these 16 sided stools, detailed", 150 marks): tools/stools_e0fd.py.
  Game stool (7, coord 0, fl 2): hex seat top tile 4 y -700 r 181.5, band tile 5 y -700..-600 (only camera-facing sides
  modelled: 66 of 84 tris; a missing side takes a modelled side's u), V stem tile 14 (two planes) y -600..-89, 4-sided
  pyramid foot tile 24 apex y -100 r 150. Rebuilt per stool 144 faces: seat top/underside 16-gon fans (rim uv/colour by
  angle between hex corners), band 16 quads, post r 30 (u mirrored 224-253-224), foot cone 150 -> 46 + flat top (uv by
  an affine fit of the game foot, residual <= 2.7 texels). 1008 faces, hide 150. fpsStage(14,3).
  Capture captures/e0fd_stools16.jpg.

- 2026-12-02 E/15B round props (user "enhance detail" -> "double the sides to make them round is all", "fill missing
  faces first", 46 marks): tools/round_e15b.py, fpsStage(14,4). Dartboard (coord 0, face tile 17, rim tile 3; octagonal
  prism r 300, depth 150 along (-131,72,0); game modelled 5 of 8 rim sides and no back): missing rim sides mirror a
  modelled side in z, back face = tile 3 wood spread over the disc; 16 sides. Mallet: hex head (tile 13 sides, tile 14
  near cap; bottom side + far cap missing) -> 12; triangular handle (tile 15, 2 sides) -> 6; hex knob (tile 15 cone,
  cap missing) -> 12. Manhole (coord 2, tile 43, flat octagon r 500) -> 16-gon. Generic: side quads split at the middle
  pushed out to the mean ring radius (uv/rgb halved), caps by an affine uv fit (residual <= 0.7 texel), faces oriented
  away from the object centre. 164 faces, hide 46. Capture captures/e15b_round.jpg.

- 2026-12-02 D/16E floor cover 16-gon (user "same treatment, make this cover round, double the sides", tris 1150-1155):
  tools/cover_d16e.py. Coord 2, tile 38, fl 18 (kept), flat octagon r 500 centre (1252, 0, -7251); 16-gon fan, uv by
  an affine fit of the game corners (residual 0.93 texel). Merged into the existing ROOM_D_16E.json (lamp16e.py): its
  faces carry 'part': 'cover'; re-run cover_d16e.py after any lamp16e.py run. fpsStage(13,6).
  Capture captures/d16e_cover16.jpg.

- 2026-12-03 C/42A floor cover 16-gon (user "double the sides on this one", tris 839-844 tile 54): generic
  tools/cover16.py ROOM_C_42A 839 844 54 (from cover_d16e.py: any flat octagonal coord-2 fl-18 cover, merged into the
  room's fill as 'part': 'cover'). Octagon r 500 centre (-3745, 0, -749), uv fit residual 0.07 texel. Merged into
  ROOM_C_42A.json (lamp42a.py): re-run cover16.py after any lamp42a.py run. fpsStage(12,13).
  Capture captures/c42a_cover16.jpg.

- 2026-12-03 C/42A (12/13) railings + pillars (fpsStage(12,13)); all merged into ROOM_C_42A.json after lamp42a.py and
  cover16.py (each tags its own faces/hides; re-run them after any lamp42a.py run, which rewrites the file):
  - railings (user "turn these into proper 3D 12 sided pipes", tris 54-75, 155-162): tools/pipes42a.py. Game: 5 flat
    cut-outs in z 0 (rail tile 9 y -800..-1000, posts tile 10 200 wide y 0..-800), sections x -4300..-2700, -2550..-949,
    -800..800, 949..2550, 2700..4300. Each = one pipes077.build tube r 100, 12 sides: post up, arc (bend r 200), rail,
    arc, post down. Texture from the posts (tex_axes patched to the post strip), ring colours from all 6 tris. 840 faces.
  - pillars (user "double the sides for these to make them rounder", 60 marks tile 25, coord 1): tools/pillars42a.py.
    Octagonal prisms, corners at 45 deg from -z: tall (2500, 1649) body r 700 to y -800, bevel to r 600 at y -892; short
    (1000, 1550) r 600 to y -428, bevel r 515 at y -488. Front body sides start at y 0, the others at y 300; the 2 body
    + 2 bevel sides toward +z were never modelled (filled by z-mirror, uv/rgb/fl of the mirrored side). 16 sides, top
    16-gon (uv fit residual 0.30 / 0.52). 160 faces.
  Capture captures/c42a_pipes_pillars.jpg.

- 2026-12-03 C/42A railings fix + elbow (fpsStage(12,13)):
  - railings r 100 -> 50 (user "decrease handrail diameter 50%"), and the "transparent strips" fixed: the post texture
    (tile 10, u 64..79, v 144..206) is a cut-out with alpha-0 columns u 64-65 / 78-79; pipes42a.py opaque() trims the
    around range from the atlas (.bin first w*h*4 bytes, tile k at ((k%8)*256, (k//8)*256)) to 66..77.
    Capture captures/c42a_pipes_r50.jpg.
  - elbow (user "can you detail this elbow better"): tools/elbow42a.py. Game: torus, coord 1, bend centre (x 600,
    y -850), plane z 2750, bend r 400, pipe r 300; straight x 450..600 (tris 355-362) + bend 2 x 45 deg (363-378), tile 40,
    camera half only (+ top tris 389-392 tile 41). Rebuilt 16 sides x 8 segments, wall half mirrored. 288 faces.
    Capture captures/c42a_elbow.jpg.
  ROOM_C_42A.json order after any lamp42a.py run: cover16.py, pipes42a.py, pillars42a.py, elbow42a.py.

## Start screen on the menu video (2026-12-03, NOT THE GAME)
- web/startvid.js restyles app.js's #appStart (the black click-to-start screen): <video class=svBg src=startbg.mp4> full
  screen (object-fit cover, object-position 25% so narrow windows keep the logo; muted, loop; paused while the screen is
  hidden). vrapp.js's "play" -> solid "PC VERSION START" (still the screen's own click = go()), "play in VR" ->
  "VR MODE START" (enter()); the title <b> and "click to start" line hidden (the video has the logo); help / continue /
  error lines at the bottom on a dark strip. Buttons follow the cover transform: video box x 166..607, y 419..470 (the
  baked "PRESS START BUTTON" measured over all 126 sampled frames: 183..590 x 433..456), VR 18 video px below.
- Hooks: wraps window.appStartHook through a property setter, so the load order vs vrapp.js does not matter.
- Files: web/startvid.js, web/startbg.mp4 (LoopVideo/loop_x3_preview.mp4, 15 MB; loop.mp4 is the same loop at 5 MB);
  dists got both + `<script src="startvid.js">` after vrapp.js (play.html backups .bak-20261203-startvid);
  build/stage_web.py now writes the tag after appsave.js and copies both files.
- 2026-12-03 "SELECT YOUR GAME COPY" (user: "add a button to point to your game copy for future release"): third start
  screen button (startvid.js discButton). POST /app/pickdisc (server.c: s_pickdisc + quit now) -> window_run returns ->
  launcher.c CreateProcess itself with /pick-disc [/fullscreen] (the new instance waits on the one-per-copy mutex) ->
  /pick-disc runs import_disc(NULL) even when a verified disc is in place (cancel/refusal = game starts as before; no disc
  yet = the first-run path), then the usual missing-steps import and the game. Exe rebuilt with UCRT64 and copied to both
  dists (old exe .old-20261203-pickdisc beside it). Without the endpoint (srvtest) the button shows a hint instead.
- 2026-12-03 2/567 (user face marks): (1) "double the sides on these" = the two hexagonal pedestals (coord 0 / ot 2,
  tile 28, centres (4000,5000) and (6000,5150)) -> tools/pedestal567.py, 12 sides, roomfill ROOM_2_567.json (new file).
  (2) ceiling tris 890-917 "make solid": the ot 2 capsule pipes (x -9852..-8679, up to y -4500) rise above the ot 0
  ceiling (y -3999) and drew over it; CAT_SOLID box makes the ceiling solid, pipes now hidden behind it by depth.
  Both deployed to both dists (catalog_view.js CAT_SOLID hunk + play.html v=1796200100, roomfill file + index entry).
- 2026-12-03 2/567 more: (3) capsule pipes tris 34-117 -> tools/pipes567.py (round 12 sides, spline bends, collars).
  (4) Hypnos float: coord 3 = coord 2 x constant offset (exact, 60 frames); coord 2 = linear lift + sway keys (BUGS 25).
  catalog_view.js hypFloatPatch rewrites both coords in the loaded clip on half cosines between the game's turns.
- 2026-12-03 Hypnos float 40% slower: HYP_FLOAT.speed 0.6; the clip stays 60 frames, so hypFloatMats poses coords 2+3 per draw from an unwrapped clock (viewer: own tick counter + blend; game: GVM.rstF section count).
- 2026-12-03 2/3C9 ceiling solid (CAT_SOLID box, 136 tris): the ot 2 light fixture above it (tris 220-225, 366-367) no longer shows through.
- 2026-12-03 10/190 floor lamp: tools/lamp10190.py doubles the shade (5 -> 10) and pole (3 -> 6) sides, base square kept. Note: tk.go stage numbers are decimal of the hex stage (ROOM_10_* = [16, n]).
- 2026-12-03 5/0 (LOC_5_05D-19C): tools/log5_05d.py rounds the fallen log (20 sides, smooth bend). Tree-sniper beams: fps.js gvmLaserLine (AA screen-space line, ends blended on the gvmClock pair GVM.A/B/alpha, this frame's camera); gvmworker actors carry v (+848) for record 0x1E. Open: actor depth cue on stage 5 (the dropping sniper is near-black in the game).
- 2026-12-03 5/0 snipers: snipedrop.js (NOT THE GAME, checkbox sniperDrop, default on): a shot tree sniper falls at once to the ground (the game collapses it in mid-air first, 800FD6D4 phase 0, then drops it). Hooked in gamevm.js gvmBlend before ffApply.
- 2026-12-03 mirrors: glassrefl.js planar pass unfolds Ark's Head bone (vrbody.js first person scale 0.001) for the mirror render only, so the reflection shows his head (C/37C).
- 2026-12-03 V key: ots.js cycles original / first person with Ark's body (bodycam) / third person; exclusive (otsViewSet).
- 2026-12-03 RU disc (EU-based fan translation, SHA-1 aff724ff...): accepted as the [EU] disc (launcher eu_take, data\eu\lang.txt); same [EU] steps give Russian text/font/docs; gs_menulbl_eu rows 32..111 (tab strip). EU-only route measured: 75% sectors identical, XA identical, 133 KB patch for code/data (scratchpad eu_patch_size.py / sector_map.py / xa_cmp.py method).
- 2026-12-03 ONE DISC: launcher import_disc takes JP / EU / RU; EU+RU -> gs_rebuild.py apply import\jp_from_<eu|ru>.rcp -> data\disc JP-layout bin (SHA-1 EU_JP_SHA1 / RU_JP_SHA1 in launcher.c), data\disc\base.txt, %SRC% for movies. Remake recipes: python -X utf8 pipeline\gs_rebuild.py make <JP bin> <EU|RU bin> import\jp_from_<x>.rcp (asserts 0 non-movie sector differences). Test the launcher ONLY from PowerShell: Git Bash rewrites /import-test into a path and the launcher then runs interactively (it opened dialogs + a game window on the user's screen 2026-12-03).

- 2026-12-06 desktop shortcut theft: a launcher test copy (scratchpad\lt) ran a first-run import and make_shortcut pointed "Gun Survivor.lnk" at itself (second time; lt3 did it in 2026-10). launcher.c make_shortcut now loads an existing lnk and leaves it when it starts a different exe that still exists (new/same exe/missing target = written as before). Test copies should still use /import-test. Exe rebuilt (app/build.sh with PATH=/c/Users/user/msys64/ucrt64/bin first; the Bash PATH gcc is llvm-mingw and gives a 624 KB exe) into both dists, old as .old-20261206-lnk.

- 2026-12-06 broken window = triangle (12/8, "happens to some windows"): with the room optimiser on, roWeld welds equal corners; the two panes of one window share the mullion corner (same xyz, same texel 95,96), so glassbreak's per-vertex pane id (gbA.w) and rect (gbR) took the last pane written and each pane triangle interpolated pid 0..1 -> shooting one pane broke a diagonal triangle. Fix: glassbreak.js gbWeldApart(id, atlas, cs) = faces in a GB_ROOMS box; roomopt.js roWeld 4th arg adds |f<face> to their weld key; catalog_view.js passes it. Measured: C/8 pane 0 corner pids "101" -> "000"; all five breakable rooms 0 bad corners. glassbreak/roomopt/catalog_view v1796530000, master + both dists (catalog_view by hunk), backups .bak-20261206-weld. Rule for any per-face attribute on a welded room: keep those faces apart at weld time.

- 2026-12-06 fire over Ark (7/1A9): actor-OT boards (fx.js fires 0x41E) have a twin (catalog_view.js otlBoard) that in game mode draws with no depth test where stencil == 1 (room-OT surface). Any NOT THE GAME mesh drawn over the room must write the stencil (otlMark(M, 0) = solid: everything meets it by depth), else effect boards paint over it. vrbody.js vrbOtl() marks body/hands/guns (VRB, outside the room root, never swept by otlSweep) and ots.js body/guns. Measured off-screen (game-mode twin rule forced): 354 -> 0 fire px on a mesh in front of the fire.

- 2026-12-06 face-mode tool + 10/2D2 ceiling: re-tyrant/viewer/facemode.js (NOT THE GAME). mods/facemode/index.json = {ROOM: {tri: code}} (tri = file corner / 3, polypick numbering; code 1 solid, 2 decal, 3 additive, 4 half, 5 subtract, 6 add 25%), applied in catalog_view.js loadCat right after catPatch (FM.ready awaited first). Set from the face marks panel (polypick: "apply to game faces" / "game's own"), saved by serve.py PUT /facemode/index.json (master viewer only; the builds just read the json). Why the 2026-11-30 10/2D2 fix failed in game: OTPRE_ROOM is a free-camera depth pre-pass, game mode skips it; the ot 2 barbwire twin (stencil Equal 1, no depth) painted over the ot 0 ceiling. Solid faces write stencil 0, so it cannot. FM_RGB: per-room corner colour adds; 10/2D2 tris 330-333 (section STG10_2D2_1, ot 2) +21 to meet the ceiling (measured 22/99 vs 43/120 at the shared corners). Off-screen A/B with GVM.on held during the render: barbwire + dark panel before, neither after. Deployed: both dists (catalog_view hunks, facemode.js, mods/facemode, play.html v1796532000, backups .bak-20261206-facemode) and Quest v7 copy.

- 2026-12-06 OTS clips + speeds: user named EV_002 clip 0 / EV_005 clip 1 / EV_014 clip 1 = byte-identical to EV_01A clips 0/1/2 (all Ark event actors share mesh, TIM and these clips). Lower body now: idle / walk clip for any walk (back reversed, sideways with the hip twist) / run clip above 46 a game frame. Speeds (NOT THE GAME, OTS only): ots.js OTS_MV_CLIP [21,21,21,71] = each clip planted-foot speed at 30 clip frames a second, so the clips play 1.00x with no slide; sent by otsloco.js to the worker (otsloco_w.js hook now also rewrites the -0x96 run, fpsFrame FPS_RUN/FPS_DASH take OTS_MV[3]; apply_ots.py has the hunks). CMU legs off by default (otsLoco = 1). Measured live in the personal build, 2/0: walk 22/frame 1.03x, run 72 1.01x, back 20 0.94x, strafe 21 0.99x. F10 Beta content "playable EV_017": ots.js otsModelId/otsModelSwap, mesh + TIM from EV_017, rig/clips from EV_01A (bone offsets equal within 1%).

- 2026-12-06 8/124 freezer: the in-game white is the game (GTE depth cue toward white + STG8 +96 full-screen additive box); vent vapour (#dfe8ee, 45%) and the room fill are loaded in game mode but washed out. Option frzClear (F10 "freezer without white fog (8/3)", re-tyrant/viewer/frzclear.js FRZ_ROOMS): fps.js psxFogTick fog off and fpsFillPass skips the full-screen additive fill in that room. Third person run back to the game's 150 (OTS_MV_CLIP[3]; user: too slow at 71).

- 2026-12-06 OTS auto-aim: otsloco_w.js hooks 80079758 (the game's auto-aim turn: nearest actor / room target point 0x800AB83C, turns yaw 0x800A89F6; only runs while 0x800A89A8 != 0) and skips it (pc = ra, 89A8 / 8A60 / B4EB8 = 0) while self.OTS_MV is set (OTS live, otsSpeed != 0). First person unchanged. Not yet confirmed live.

- OTS speeds + aim (2026-12-06, ots.js/otsloco_w.js/apply_ots.py, v1796545000): run 85 a game frame (user), walk 21; diagonals capped (fpsFrame self.OTS_SIDE when A/D + W/S: slide leg x 1/sqrt2, the game's W/S speed x 1/sqrt2 in the 0x80078CD4 hook). First person untouched (OTS_MV only posted while OTS.live). Aim near enemies: OTS.Pa keeps the centre ray direction and eases its depth (OTS.dA, log space, tau 0.15 s); the centre ray crossing a zombie's limbs jumped P 5000 <-> 1500 and swung the barrel 10-17 deg a frame (muzzle 400-700 off the ray). OTS.aim (the game's shot) still uses P.
- OTS lowering (2026-12-06, ots.js v1796549000): the aim turn is solved on the FULL aim pose and faded by aimW (solving on the aimW blend made the turn grow 9 -> 63 deg while the gun came down: the torso swung ~32 deg past rest, the user's "lean back"); OTS.aimRes only updated while aiming with aimW > 0.95; lowering tau 0.25 s. Crosshair in OTS hidden unless fps.aim (RMB held), otsReticle.
- OTS left hand on a moved gun (2026-12-06, v1796550000): follow weight gk = smoothstep of (450 - wrist-to-grip distance) / 250, the gun-placement delta applied by gk (slerp + lerp about the hand); was a switch at 320 that popped the left elbow 173 units mid-lowering. OTS.stat.leftOnGun is now gk.
- 2026-12-06 shotgun left hand on the pump: ots.js otsPump (OTS_PUMP gun-frame target -5,-24,-470; arm reach ends at -497), weight = smoothstep of aimW over 0.5..1 (not the left-hand follow weight gk, which is 0.25 for the shotgun hold and gave only a quarter of the move); during the raise the hold clip lags and the move is up to 576, so a linear aimW weight jumped the hand 130 in one frame. Test-pin trap: forcing OTS.fire=null each frame removes every fire clip (looked like 'no kickback').
- 2026-12-06 old G-editor left-hand aim edits removed (stale after the grip move); values kept here: A lh p [5.90,71.97,-50.60] q [0.5418,0.5782,-0.0244,0.6095]; B lh p [-28.10,-25.81,0] q [0.1522,0.0447,-0.0841,0.9838]; C lh p [-38.89,77.63,-30.66] q [0.3981,0.2822,0.0332,0.8722].
- 2026-12-06 C (wpn 2) left-arm joint turns removed (applied after the cup IK, pushed the palm off): j10 p [-35.72,-70.04,-13.36]; j14 p [20.82,23.53,6.52] q [0.3279,0.0130,-0.0376,0.9439]. j9 kept.
- 2026-12-06 caption width: the game's caption font is 8 px/glyph on 320 px = 40 characters per line, centred; longer lines lose characters at both ends. Check any new/edited remake caption with scratchpad caplong.py logic (no line > 40). Fetches use cutscenes/remake/INDEX.json mtime as ?v=, so bump it after editing a cut file.
