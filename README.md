# Gun Survivor (PC app) - source code for a C port

Source snapshot of the Gun Survivor app as shipped on 20261208: the browser game (web/), its Windows launcher (launcher/),
and the tools that build the game's data from the player's own disc (tools/). For people rebuilding it as a native
C program (OpenGL / Direct3D / Vulkan) with no browser.

NO GAME DATA IS INCLUDED: no disc image, models, textures, sounds, movies, game text or BIOS. The game needs the
player's own Biohazard Gun Survivor (Japan, SLPS-02553) disc; tools/build + tools/pipeline turn it into the data the
page reads (the launcher runs that import on first start).

## Layout
- web/play.html - the page; its <script> list is the load order (app.js first, then the viewer, game VM, VR, extras).
- web/engine.js, gamevm.js, gvmworker.js - the game itself: the PS1 executable run by a JS VM in a worker, with the
  engine's functions re-implemented from the decompilation (addresses in the comments).
- web/fps.js, viewer.js, gvmfx.js and the rest - rendering (three.js r128, web/vendor/), input, sound, menus, saves,
  enhancements. Files marked "NOT THE GAME" in their header are additions, not original game behaviour.
- web/xr*.js, vrbody.js, vrapp.js, bodycam.js - the VR mode (WebXR).
- web/phonon.wasm - Steam Audio (spatial sound), third-party.
- launcher/ - the Windows launcher in C (local HTTP server, Edge app window, screen modes, VR runtime pick, debug
  log). Build: MSYS2 UCRT64, bash build.sh.
- tools/pipeline, tools/build - Python: disc extraction, data import, staging. tools/vr - VR body fitting.
- docs/NOTES.md - the project's working notes (how each system works, what was measured).

Third-party: three.js and its loaders (MIT), html2canvas (MIT), Steam Audio (Apache 2.0).
