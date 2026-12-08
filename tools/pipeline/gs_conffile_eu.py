r"""models\conffile_eu.bin + .json: the European disc's own English document pages for the reader (gvmworker.js docLoad,
docSrc 'eu', and the fallback when conffile_en is absent). The bin is EU CONFFILE.BIN sectors 420..861 (the first
document record; tools/docs_en/build.py EU list), the json the record starts relative to it and the reader's 39 page
counts (the EU pause module's byte table, as the viewer's conffile_eu.json holds them).

  python -E -s gs_conffile_eu.py <EU extracted folder> <data folder>
"""
import json
import os
import sys

EU = [420, 445, 449, 453, 470, 473, 476, 498, 503, 508, 545, 556, 558, 578, 586, 589, 604, 641, 645, 661, 664, 667, 699, 703,
      707, 725, 729, 733, 756, 759, 762, 779, 782, 785, 804, 807, 810, 829, 849, 862]
COUNTS = [7, 255, 255, 5, 255, 255, 6, 255, 255, 11, 9, 255, 5, 255, 255, 13, 4, 255, 4, 255, 255, 8, 255, 255, 5, 255, 255,
          6, 255, 255, 5, 255, 255, 5, 255, 255, 10, 4, 8]


def wr(path, data):
    with open(path + ".tmp", "wb") as f:
        f.write(data)
    os.replace(path + ".tmp", path)


src, data = sys.argv[1], sys.argv[2]
b = open(os.path.join(src, "CONFFILE.BIN"), "rb").read()[EU[0] * 2048:EU[-1] * 2048]
out = os.path.join(data, "models")
os.makedirs(out, exist_ok=True)
wr(os.path.join(out, "conffile_eu.bin"), b)
wr(os.path.join(out, "conffile_eu.json"), json.dumps({"starts": [s - EU[0] for s in EU], "counts": COUNTS}).encode())
print("conffile_eu", len(b), "bytes")
