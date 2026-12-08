r"""re-decomp\records from the extracted disc: ROOMENV.DAT (roomenv.py reads it there) and the ENEMPROG records the
exporters load (enemprog_records.py <k>). The same 15 files as the workspace's re-decomp\records, byte-identical
(checked 2026-10-22).

  python -E -s gs_records.py
"""
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PIPE = os.path.dirname(HERE)
JP = os.path.join(PIPE, "re-recomp", "jp")
TOOLS = os.path.join(PIPE, "re-decomp", "tools")
OUT = os.path.join(PIPE, "re-decomp", "records")
KEYS = ["0", "0x0c", "0x0d", "0x0f", "0x10", "0x12", "0x13", "0x14", "0x16", "0x1a", "0x1c", "0x1e", "0x1f", "0x20",
        "0x21"]

os.makedirs(OUT, exist_ok=True)
shutil.copyfile(os.path.join(JP, "ROOMENV.DAT"), os.path.join(OUT, "ROOMENV.DAT"))
for k in KEYS:
    subprocess.run([sys.executable, "-E", "-s", os.path.join(TOOLS, "enemprog_records.py"), k], cwd=TOOLS, check=True)
print("records:", len(os.listdir(OUT)))
