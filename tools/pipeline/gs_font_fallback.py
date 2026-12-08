r"""Stand-in for the EU disc's two 8x14 fonts when the player adds no European disc: drawn from a font installed with
Windows (Consolas Bold), in the same cell layout, so the viewer code reads them unchanged.

  python -E -s gs_font_fallback.py <data folder>

  models\font_eu.png   the message font (font_eu.py): 256 x 1344, six palette rows of 224 lines, code = row * 18 + col,
                       outline + four body shades, the palette colours measured off the EU font (row 0 normal, 1 the
                       highlighted item name, ...)
  models\font.png/.json  the menu font (font_extract.py): 256 x 126, one grey ramp, the same glyph table and icons
Code -> character is gvmmsg.js MSG_CH / messages.py GLYPH. Glyphs Consolas lacks (the pad buttons) are drawn here.
"""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFilter, ImageFont

CW, CH, COLS = 8, 14, 18
SS = 4                                                   # supersampling for coverage
FONT = os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts", "consolab.ttf")
# per palette row: outline, then four body shades dark -> light (font_eu.png measured 2026-10-22)
PAL = [[(49, 49, 74), (115, 115, 106), (172, 172, 156), (205, 205, 189), (222, 222, 205)],
       [(0, 98, 8), (41, 148, 49), (90, 205, 98), (123, 238, 131), (139, 255, 139)],
       [(0, 8, 98), (41, 49, 148), (90, 98, 205), (123, 131, 238), (139, 148, 255)],
       [(0, 24, 8), (8, 57, 8), (16, 82, 8), (16, 98, 8), (24, 115, 16)],
       [(0, 0, 24), (0, 8, 74), (49, 57, 131), (82, 90, 164), (98, 106, 180)],
       [(65, 65, 0), (131, 139, 0), (180, 180, 0), (205, 205, 0), (230, 230, 0)]]
MENU = [(0, 0, 0), (96, 96, 96), (152, 152, 152), (200, 200, 200), (240, 240, 240)]

CHARS = {0: " ", 22: ":", 23: ";", 24: ",", 25: "\u201d", 26: "!", 27: "?", 55: "(", 56: "/", 57: ")", 58: "'",
         59: "-", 60: "\u00b7", 120: "\u201c", 121: ".", 122: "\u2026", 123: "\u2014", 124: "\u2015", 125: "+",
         126: "=", 127: "&", 116: "S", 117: "T", 118: "A", 119: "R"}
for i in range(10):
    CHARS[12 + i] = str(i)
for i in range(26):
    CHARS[29 + i] = chr(65 + i)
    CHARS[61 + i] = chr(97 + i)
for i, c in enumerate("\u00c4\u00e4\u00d6\u00f6\u00dc\u00fc\u00df\u00c0\u00e0\u00c2\u00e2\u00c8\u00e8\u00c9\u00e9"
                      "\u00ca\u00ea\u00cf\u00ef\u00ce\u00ee\u00d4\u00f4\u00d9\u00f9\u00db\u00fb\u00c7\u00e7"):
    CHARS[87 + i] = c
DOTTED = {116, 117, 118, 119}                            # "S." "T." "A." "R.": the letter and a dot in one cell


def coverage(code, font):
    """8x14 coverage 0..1 of one glyph (body only)."""
    big = Image.new("L", (CW * SS, CH * SS), 0)
    d = ImageDraw.Draw(big)
    w = CW * SS
    if code in CHARS:
        ch = CHARS[code]
        if code in DOTTED:
            d.text((-SS // 2, 10 * SS), ch, font=font, fill=255, anchor="ls")
            d.rectangle((6 * SS, 9 * SS, 7 * SS - 1, 10 * SS - 1), fill=255)
        elif code == 28:
            pass
        else:
            d.text((w // 2, 10 * SS), ch, font=font, fill=255, anchor="ms")
    if code == 28:                                       # "!?" in one cell
        d.text((w // 4, 10 * SS), "!", font=font, fill=255, anchor="ms")
        d.text((3 * w // 4, 10 * SS), "?", font=font, fill=255, anchor="ms")
    elif code in (1, 2):                                 # right-pointing triangle (message arrow; menu cursor)
        d.polygon([(2 * SS, 2 * SS), (2 * SS, 10 * SS), (6 * SS, 6 * SS)], fill=255)
    elif code in (10, 11):                               # down triangle
        d.polygon([(1 * SS, 4 * SS), (7 * SS, 4 * SS), (4 * SS, 9 * SS)], fill=255)
    elif code == 6:                                      # triangle button
        d.polygon([(4 * SS, 2 * SS), (1 * SS, 9 * SS), (7 * SS, 9 * SS)], outline=255, width=SS)
    elif code == 7:                                      # circle
        d.ellipse((1 * SS, 2 * SS, 7 * SS, 9 * SS), outline=255, width=SS)
    elif code == 8:                                      # cross
        d.line((1 * SS, 2 * SS, 7 * SS, 9 * SS), fill=255, width=SS)
        d.line((7 * SS, 2 * SS, 1 * SS, 9 * SS), fill=255, width=SS)
    elif code == 9:                                      # square
        d.rectangle((1 * SS, 2 * SS, 7 * SS - 1, 9 * SS), outline=255, width=SS)
    small = big.resize((CW, CH), Image.BOX)
    return [[small.getpixel((x, y)) / 255 for x in range(CW)] for y in range(CH)]


SHOULDER = {2: ("L", "2"), 3: ("R", "2"), 4: ("L", "1"), 5: ("R", "1")}
TINY = {"L": ["1..", "1..", "1..", "1..", "111"], "R": ["11.", "1.1", "11.", "1.1", "1.1"],
        "1": [".1", "11", ".1", ".1", ".1"], "2": ["11.", "..1", ".1.", "1..", "111"]}


def shoulder(code):
    """L2 / R2 / L1 / R1 as two 3x5 pixel letters (Consolas cannot fit two characters in 8 px)."""
    cov = [[0.0] * CW for _ in range(CH)]
    a, b = SHOULDER[code]
    x0 = 0
    for g in (TINY[a], TINY[b]):
        for y, row in enumerate(g):
            for x, c in enumerate(row):
                if c == "1":
                    cov[4 + y][x0 + x] = 1.0
        x0 += len(g[0]) + 1
    return cov


def glyph_pixels(cov):
    """cells of 0 (clear), 1 (outline) or 2..5 (body shade) for one 8x14 cell."""
    body = [[cov[y][x] >= 0.2 for x in range(CW)] for y in range(CH)]
    out = [[0] * CW for _ in range(CH)]
    for y in range(CH):
        for x in range(CW):
            if body[y][x]:
                out[y][x] = 2 + min(3, int(cov[y][x] * 4))
            elif any(body[yy][xx] for yy in range(max(0, y - 1), min(CH, y + 2))
                     for xx in range(max(0, x - 1), min(CW, x + 2))):
                out[y][x] = 1
    return out


def main(data):
    font = ImageFont.truetype(FONT, 11 * SS)
    cells = {}
    for code in range(1, 128):
        cov = shoulder(code) if code in SHOULDER else coverage(code, font)
        cells[code] = glyph_pixels(cov)
    models = os.path.join(data, "models")
    os.makedirs(models, exist_ok=True)

    msg = Image.new("RGBA", (256, 224 * len(PAL)), (0, 0, 0, 0))
    for r, pal in enumerate(PAL):
        for code, px in cells.items():
            u, v = (code % COLS) * CW, (code // COLS) * CH + r * 224
            for y in range(CH):
                for x in range(CW):
                    if px[y][x]:
                        msg.putpixel((u + x, v + y), pal[px[y][x] - 1] + (255,))
    tmp = os.path.join(models, "font_eu.png.tmp")
    msg.save(tmp, "PNG")
    os.replace(tmp, os.path.join(models, "font_eu.png"))

    menu = Image.new("RGBA", (256, 126), (0, 0, 0, 0))
    # the menu font has its pad icons one code later than the message font (font_extract.py icons)
    shift = {7: 6, 8: 7, 9: 8, 10: 9, 11: 10}
    for code in range(1, 128):
        if code == 6:
            continue
        px = cells[shift.get(code, code)]
        u, v = (code % COLS) * CW, (code // COLS) * CH
        if v + CH > 126:
            continue
        for y in range(CH):
            for x in range(CW):
                if px[y][x]:
                    menu.putpixel((u + x, v + y), MENU[px[y][x] - 1] + (255,))
    tmp = os.path.join(models, "font.png.tmp")
    menu.save(tmp, "PNG")
    os.replace(tmp, os.path.join(models, "font.png"))
    # the glyph table font_extract.py writes
    G = {" ": 0}
    for i in range(10):
        G[chr(48 + i)] = 12 + i
    for i, c in enumerate(':;,"!?'):
        G[c] = 22 + i
    for i in range(26):
        G[chr(65 + i)] = 29 + i
        G[chr(97 + i)] = 61 + i
    for i, c in enumerate("(/)'-"):
        G[c] = 55 + i
    G.update({".": 121, "+": 125, "=": 126, "&": 127})
    G[">"] = 2
    meta = {"cw": CW, "ch": CH, "cols": COLS, "w": 256, "h": 126, "glyphs": G, "fallback": True,
            "icons": {"cursor": 2, "down": 11, "tri": 7, "circle": 8, "cross": 9, "square": 10}}
    tmp = os.path.join(models, "font.json.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=1)
    os.replace(tmp, os.path.join(models, "font.json"))
    print("fallback fonts ->", models)


if __name__ == "__main__":
    main(sys.argv[1])
