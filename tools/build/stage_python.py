"""Stage the import's Python: the local 3.14 install cut to the standard library + the packages the exporters import.

  python -I stage_python.py <out folder>

numpy, Pillow, capstone (stagprog.py), fontTools (build_ttf), imageio_ffmpeg (its ffmpeg 7.1 has the psxstr demuxer
and adpcm_xa: movies and voices). The pipeline runs it as python.exe -E -s (no user site, no PYTHON* variables).
"""
import os
import shutil
import sys

SRC = os.path.dirname(sys.executable)
OUT = os.path.abspath(sys.argv[1])
PKGS = ["numpy", "numpy.libs", "numpy-*", "PIL", "pillow.libs", "pillow-*", "capstone", "capstone-*",
        "fontTools", "fonttools-*", "imageio_ffmpeg", "imageio_ffmpeg-*"]
SKIP_LIB = {"test", "idlelib", "tkinter", "turtledemo", "site-packages", "__pycache__", "ensurepip", "lib2to3"}
ign = shutil.ignore_patterns("__pycache__", "*.pyc", "tests", "test")

if os.path.isdir(OUT):
    shutil.rmtree(OUT)
os.makedirs(OUT)
for name in os.listdir(SRC):
    p = os.path.join(SRC, name)
    if os.path.isfile(p) and name.lower().endswith((".exe", ".dll")) or name == "LICENSE.txt":
        shutil.copy2(p, OUT)
shutil.copytree(os.path.join(SRC, "DLLs"), os.path.join(OUT, "DLLs"), ignore=shutil.ignore_patterns("tcl*", "tk*", "_tkinter*"))
lib = os.path.join(SRC, "Lib")
for name in os.listdir(lib):
    if name in SKIP_LIB:
        continue
    p = os.path.join(lib, name)
    if os.path.isdir(p):
        shutil.copytree(p, os.path.join(OUT, "Lib", name), ignore=ign)
    else:
        os.makedirs(os.path.join(OUT, "Lib"), exist_ok=True)
        shutil.copy2(p, os.path.join(OUT, "Lib", name))
import fnmatch  # noqa: E402
sp = os.path.join(lib, "site-packages")
for name in os.listdir(sp):
    if any(fnmatch.fnmatch(name, pat) for pat in PKGS):
        p = os.path.join(sp, name)
        dst = os.path.join(OUT, "Lib", "site-packages", name)
        if os.path.isdir(p):
            shutil.copytree(p, dst, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
        else:
            shutil.copy2(p, dst)
print("python staged ->", OUT)
