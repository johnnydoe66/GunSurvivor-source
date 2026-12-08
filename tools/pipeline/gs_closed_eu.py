"""The document reader's closing line from the EU disc -> msg_eu.json key "closed" {prefix, titles} (gvmmsg.js msgState).

  python gs_closed_eu.py <EU extracted folder> <data>

EU STAGPROG entry 20 (EU TEST.BIN table 0x366C4: sectors 67..81, LZSS, loaded at 0x800C4008) builds "You closed the"
(0x800CF538) 0xFFFE 0xFC01 title (0x800CF5D8[doc - 1]) '.'; 11 titles point into EU TEST.BIN (base 0x8006C108), 2 into
the module. Codes run to 0xFFFF; the titles' 0xFFFE line breaks are dropped (gvmmsg drops them too). Run after
msg_eu.py. Checked equal to the viewer's hand-made entry (VIEWER.md "Reader closing message in English").
"""
import json
import os
import struct
import sys

import objdat

eu, data = sys.argv[1], sys.argv[2]
MOD, TB = 0x800C4008, 0x8006C108
t = open(os.path.join(eu, "TEST.BIN"), "rb").read()
s0, s1 = struct.unpack_from("<2I", t, 0x366C4 + 4 * 20)
m = objdat.lzss(open(os.path.join(eu, "STAGPROG.BIN"), "rb").read()[s0 * 2048:s1 * 2048], 0)


def codes(a):
    b, o = (m, a - MOD) if a >= MOD else (t, a - TB)
    c = []
    while True:
        v = struct.unpack_from("<H", b, o)[0]
        o += 2
        if v == 0xFFFF:
            return c
        c.append(v)


prefix = codes(0x800CF538)
titles = [[v for v in codes(struct.unpack_from("<I", m, 0x800CF5D8 - MOD + 4 * i)[0]) if v != 0xFFFE] for i in range(13)]
out = os.path.join(data, "models", "msg_eu.json")
d = json.load(open(out, encoding="utf-8"))
d["closed"] = dict(prefix=prefix, titles=titles)
with open(out + ".tmp", "w", encoding="utf-8") as f:
    json.dump(d, f, separators=(",", ":"))
os.replace(out + ".tmp", out)
print("closed:", len(prefix), "prefix codes,", len(titles), "titles")
