"""Stage the app's web folder: the viewer's code only (no game data), play.html, vendor libraries, the BIOS.

  python -I stage_web.py <out web folder>

play.html = the viewer's index.html with the CDN scripts pointed at vendor/ (the app runs offline), app.js loaded
before every other script (it must register its key and pointer-lock listeners ahead of fps.js), and the app title.
Game data (models/, mods/, audio/, fmv/, ...) is never copied: the import writes it into the data folder from the
player's disc, and the server falls back from web/ to data/ for every path.
"""
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.dirname(HERE)
ROOT = os.path.dirname(APP)
VIEWER = os.path.join(ROOT, "re-tyrant", "viewer")
VEND = os.path.join(ROOT, "re-tyrant", "tools", "vr", "questapk", "vendor_dl_20261014")
BIOS = os.path.join(ROOT, "re-recomp", "psxrecomp", "bios", "openbios.bin")
OUT = os.path.abspath(sys.argv[1])
CDN = {
    "https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js": "three.min.js",
    "https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js": "OrbitControls.js",
    "https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/loaders/RGBELoader.js": "RGBELoader.js",
    "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js": "html2canvas.min.js",
    "https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/loaders/GLTFLoader.js": "GLTFLoader.js",
    "https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/utils/SkeletonUtils.js": "SkeletonUtils.js",
}
# viewer files that are game data (written by the import) or development only
DATA_JS = {"tyrant_data.js", "hypnos_data.js"}
CODE_EXT = {".js", ".wasm"}


def wr(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".tmp", "wb") as f:
        f.write(data)
    os.replace(path + ".tmp", path)


if os.path.isdir(OUT):
    shutil.rmtree(OUT)
n = 0
for name in sorted(os.listdir(VIEWER)):
    p = os.path.join(VIEWER, name)
    if os.path.isfile(p) and os.path.splitext(name)[1] in CODE_EXT and name not in DATA_JS:
        wr(os.path.join(OUT, name), open(p, "rb").read())
        n += 1
# animated faces (faces.js): the rig table and the lines' expressions are our own numbers, not game data (no pixels;
# the texel frames are made at load from the player's models). The mouth tracks are made by the import (faces_lipsync.py)
for name in sorted(os.listdir(os.path.join(VIEWER, "faces"))):
    if name.endswith(".json"):
        wr(os.path.join(OUT, "faces", name), open(os.path.join(VIEWER, "faces", name), "rb").read())
        n += 1
html = open(os.path.join(VIEWER, "index.html"), encoding="utf-8").read()
for url, name in CDN.items():
    assert html.count('src="%s"' % url) == 1, url
    html = html.replace('src="%s"' % url, 'src="vendor/%s"' % name)
    wr(os.path.join(OUT, "vendor", name), open(os.path.join(VEND, name), "rb").read())
assert "cdnjs" not in html and "jsdelivr" not in html and "unpkg" not in html
html = html.replace("<title>RE Survivor model viewer</title>", "<title>Biohazard Gun Survivor</title>")
# black from the first paint: the viewer's panels and its startup model (the church, 0/000) never show; app.js lifts
# the cover once the game draws (user 2026-10-22: "we cannot show the viewer part on start")
assert html.count("<body>") == 1
html = html.replace("<body>", '<body style="background:#000">\n<div id="appCover" style="position:fixed;inset:0;background:#000;z-index:89"></div>')
i = html.index("<script")
html = html[:i] + '<script src="app.js"></script>\n<script src="appsave.js"></script>\n<script src="startvid.js"></script>\n' + html[i:]   # appsave.js: exit save + memory cards (before settings.js reads SET_EXTRA)
wr(os.path.join(OUT, "play.html"), html.encode("utf-8"))
wr(os.path.join(OUT, "app.js"), open(os.path.join(APP, "web", "app.js"), "rb").read())
wr(os.path.join(OUT, "appsave.js"), open(os.path.join(APP, "web", "appsave.js"), "rb").read())
wr(os.path.join(OUT, "startvid.js"), open(os.path.join(APP, "web", "startvid.js"), "rb").read())   # NOT THE GAME: start screen on the menu video (user 2026-12-03)
wr(os.path.join(OUT, "startbg.mp4"), open(os.path.join(APP, "web", "startbg.mp4"), "rb").read())
wr(os.path.join(OUT, "bios", "openbios.bin"), open(BIOS, "rb").read())
print("staged", n, "viewer code files ->", OUT)
