r"""Stage the import pipeline: the exporter scripts that make the game's data from the player's disc.

  python -I stage_pipeline.py <out pipeline folder>

The tree mirrors the workspace, so the scripts' relative paths work unchanged:
  re-tyrant\         the exporters (*.py, tools\*.py) + gs_*.py drivers; viewer\ is made a junction to the app's data\
  re-decomp\tools\   roomenv, enemprog_* (records\ is generated: ROOMENV.DAT + enemprog_NN.bin)
  re-recomp\jp\      the extracted disc (gs_extract.py) - roomenv.py / enemprog_records.py read it there
  remodel-lab\tools\ rigkit.py (export_tyrant_onebody)
Absolute paths left in copies are rewritten to GS_DISC_DIR here (objdat / survivor / hypnos read it themselves).
No game data is copied: only *.py.
"""
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.dirname(HERE)
ROOT = os.path.dirname(APP)
OUT = os.path.abspath(sys.argv[1])
JP_ABS = 'r"C:\\Users\\user\\Documents\\CLAUDE CODE\\re-recomp\\jp"'
EU_ABS = 'D:\\Users\\user\\OneDrive\\Desktop\\Duckstation 3D Ripper\\Resident Evil - Survivor (Europe)\\Extracted'

HAS_OS = lambda s: re.search(r"^import .*\bos\b", s, re.M)


def wr(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".tmp", "wb") as f:
        f.write(data)
    os.replace(path + ".tmp", path)


def copy_py(src_dir, dst_dir, names=None):
    n = 0
    for name in sorted(os.listdir(src_dir)):
        if not name.endswith(".py") or (names and name not in names):
            continue
        s = open(os.path.join(src_dir, name), encoding="utf-8").read()
        if JP_ABS in s:
            s = s.replace(JP_ABS, 'os.environ.get("GS_DISC_DIR") or ' + JP_ABS)
            assert HAS_OS(s), name
        for q in '"\'':   # the EU disc's extracted folder -> GS_EU_DIR (the optional second import)
            if 'r' + q + EU_ABS in s:
                s = s.replace('r' + q + EU_ABS, 'os.environ.get("GS_EU_DIR", "") + r' + q)
                assert HAS_OS(s), name
        wr(os.path.join(dst_dir, name), s.encode("utf-8"))
        n += 1
    return n


# no rmtree: re-tyrant\viewer is a junction to the app's data (and re-recomp\jp / records hold generated files)
RT = os.path.join(ROOT, "re-tyrant")
n = copy_py(RT, os.path.join(OUT, "re-tyrant"))
n += copy_py(os.path.join(RT, "tools"), os.path.join(OUT, "re-tyrant", "tools"))
n += copy_py(os.path.join(ROOT, "re-decomp", "tools"), os.path.join(OUT, "re-decomp", "tools"))
n += copy_py(os.path.join(ROOT, "remodel-lab", "tools"), os.path.join(OUT, "remodel-lab", "tools"), {"rigkit.py"})
for name in os.listdir(os.path.join(APP, "pipeline")):
    if name.endswith((".py", ".json")):     # .json: clut_sites.json (clutcopy.py's redb grep, written once)
        wr(os.path.join(OUT, "re-tyrant", name), open(os.path.join(APP, "pipeline", name), "rb").read())
        n += 1
# the optional RE2 disc's gore exporters (gs_re2gore.py runs them from pipeline\re2gore)
for src, names in ((os.path.join(APP, "ots", "tools"), {"re2_esp_export.py", "re2_enemse_export.py", "re2_stump_export.py",
                                                         "re2_ems_dump.py", "re2_swapmesh_export.py", "re2_anim_export.py"}),
                   (os.path.join(APP, "research", "re2gore", "tools"), {"re2_espvm_export.py"})):
    n += copy_py(src, os.path.join(OUT, "re2gore"), names)
os.makedirs(os.path.join(OUT, "re-recomp", "jp"), exist_ok=True)
os.makedirs(os.path.join(OUT, "re-decomp", "records"), exist_ok=True)
print("staged", n, "scripts ->", OUT)
