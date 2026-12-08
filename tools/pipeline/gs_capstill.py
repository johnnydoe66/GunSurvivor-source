r"""fmv\CAPCOM_STILL.png from the player's JP disc (gamevm.js gvmCapStill: the power-on Capcom still, full build).

  python -E -s gs_capstill.py <JP extracted folder> <data folder>

The still is TITLE.BIN mode 3's Capcom frame (the viewer's copy was captured from the VM, tools/vm/capstill_pre.js).
Its picture is the 16bpp TIM at TITTIM.BIN 0x43000 (320x240, VRAM 704,256), drawn as two sprites: screen x 1..255 from
texels 0..254, x 255.. from texels 256.. (texel 255 is never shown, texel 256 shows twice), one line down; row 0 and
column 0 stay the clear white (248), the last two columns black as the game leaves them. Rebuilt this way the picture is
pixel-identical to the viewer's capture (checked 2026-10-25: 0 of 76800 pixels differ).
"""
import os
import struct
import sys
import zlib

import numpy as np

src, data = sys.argv[1], sys.argv[2]
b = open(os.path.join(src, "TITTIM.BIN"), "rb").read()
o = 0x43000
assert struct.unpack_from("<2I", b, o) == (0x10, 2), "TITTIM.BIN: no 16bpp TIM at 0x43000"
bl, px, py, w, h = struct.unpack_from("<I4H", b, o + 8)
assert (px, py, w, h) == (704, 256, 320, 240) and bl == 12 + w * h * 2, (px, py, w, h, bl)
raw = np.frombuffer(b, "<u2", w * h, o + 20).astype(np.int32).reshape(h, w)
tex = np.stack([(raw & 31) << 3, (raw >> 5 & 31) << 3, (raw >> 10 & 31) << 3], -1)
img = np.full((240, 320, 3), 248, np.uint8)
img[1:, 1:256] = tex[:-1, 0:255]
img[1:, 255] = tex[:-1, 256]
img[1:, 256:] = tex[:-1, 256:]
img[:, 318:] = 0

rows = b"".join(b"\0" + img[y].tobytes() for y in range(240))


def chunk(t, d):
    return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))


png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">2I5B", 320, 240, 8, 2, 0, 0, 0)) + \
      chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b"")
out = os.path.join(data, "fmv", "CAPCOM_STILL.png")
os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out + ".tmp", "wb") as f:
    f.write(png)
os.replace(out + ".tmp", out)
print("CAPCOM_STILL.png", len(png), "bytes")
