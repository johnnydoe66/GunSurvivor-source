"""The loading lines: ITEMDAT.DAT record 0x51 (TEST.BIN table 0x800A45E8) -> <data>/models/loadtext.png.

  python gs_loadtext.py <data>

The record is a plain 4bpp TIM (not LZSS), 256 x 224 at VRAM 512,0 with its CLUT at 320,497; gamevm.js draws
band k (40 rows) of it on black. Checked pixel-identical to the viewer's models/loadtext.png.
"""
import os
import sys

from PIL import Image

import catalog
import survivor

out = os.path.join(sys.argv[1], "models", "loadtext.png")
im = survivor.tim_image(catalog.tab_entry("ITEMDAT.DAT", catalog.ITEM_TAB, 0x51))
assert (im["bpp"], im["w"], im["h"], im["cx"], im["cy"]) == (0, 256, 224, 320, 497), "unexpected record 0x51"
pal = [survivor.rgba5551(c) for c in im["clut"][0]]
img = Image.new("RGBA", (im["w"], im["h"]))
img.putdata([pal[p] for p in im["px"]])
os.makedirs(os.path.dirname(out), exist_ok=True)
img.save(out + ".tmp.png")
os.replace(out + ".tmp.png", out)
print("loadtext.png", img.size)
