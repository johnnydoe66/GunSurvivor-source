r"""Beta content from the demo disc's files (the "[DEMO] " import, gs_demo74.py): data the retail game reads in place of
its own, each behind an F10 "Beta content" option (gvmworker.js). One builder per option; each returns {path: bytes}
relative to the models folder, made from the demo disc (Iso) and the JP disc's extracted files (GS_DISC_DIR).

  python -E -s gs_betafiles.py <demo disc .bin> <JP folder> <out models folder> [names...]

Builders:
  docs     models/demo/conffile_beta.bin + .json   'beta documents' (gvmworker.js docBeta)
  maps     models/demo/maptim_beta.bin + .json     'beta pause map' (gvmworker.js VT, betaMap)
  items    models/demo/bigtim_beta.bin + .json     'beta item pictures' (VT, betaItems)
  rooms    models/demo/stgbg{0,7,8,9}_beta.bin + .json  'beta room backgrounds' (VT, betaRooms; the viewer models
                                                   ROOM_<s>_DEMO_<sector> come from gs_demo74.py)
  sounds   models/demo/noise_beta.bin + .json      'beta sound banks' (VT, betaSounds + betaMus<n>): 9 music tracks + 2 voice banks
  title    models/demo/tittim_beta.bin + .json     'beta title' (VT, betaTitle): TITTIM pack 1 with the demo's (C) 1999
                                                   copyright rows and logo, retail fonts
  trailer  models/demo/BIO_trailer.mp4            'Extras: beta trailer' (gamevm.js gvmTrailer): STR/BIO.STR, the demo
                                                   disc menu's Gun Survivor trailer, from its raw 2352-byte sectors
"""
import difflib
import hashlib
import json
import os
import struct
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from gs_re2gore import Iso, Unusable  # noqa: E402

# TEST.BIN bases and STAGPROG sector tables (re-demo tools/layout.py, measured)
R_TEST, R_STAG_TAB, R_STAG_N, R_MOD20 = 0x8006C8A8, 0x800A2D8C, 30, 0x800C0AB8
D_TEST, D_STAG_TAB, D_STAG_N, D_MOD20 = 0x8006F7D8, 0x800A50A4, 21, 0x800C4798
R_DOC_TAB, R_DOC_CNT, D_DOC_TAB = 0x800CBA98, 0x800CBED0, 0x800CEBF8


def lzss(buf, pos=0):
    size = struct.unpack_from("<I", buf, pos)[0]
    pos += 4
    out = bytearray()
    flags = 0
    while len(out) < size:
        flags >>= 1
        if (flags & 0x100) == 0:
            flags = 0xFF00 | buf[pos]
            pos += 1
        if flags & 1:
            out.append(buf[pos])
            pos += 1
        else:
            tok = buf[pos] | (buf[pos + 1] << 8)
            pos += 2
            for _ in range((tok & 0x1F) + 3):
                s = len(out) - (tok >> 5)
                out.append(out[s] if s >= 0 else 0)
    return bytes(out[:size])


def lzss_encode(data, chain=256):
    """the game's LZSS (lzss() above) with an optimal parse: literal 9 bits, copy 17 bits (dist << 5 | len - 3, len
    3..34, dist up to 2047); a copy may reach before the start, which the decoder reads as zeros"""
    from collections import defaultdict
    MAXL, MAXD = 34, 2047
    buf = bytes(MAXD) + data
    n = len(data)
    heads, best = defaultdict(list), {}
    for i in range(len(buf) - 2):
        k = buf[i:i + 3]
        if i >= MAXD:
            bl, bd = 0, 0
            for j in reversed(heads[k][-chain:]):
                if i - j > MAXD:
                    break
                ln = 3
                while ln < MAXL and i + ln < len(buf) and buf[j + ln] == buf[i + ln]:
                    ln += 1
                if ln > bl:
                    bl, bd = ln, i - j
                if ln == MAXL:
                    break
            if bl >= 3:
                best[i - MAXD] = (bl, bd)
        heads[k].append(i)
    cost, ch = [0] * (n + 1), [None] * n
    for i in range(n - 1, -1, -1):
        c, pick = cost[i + 1] + 9, (1, 0)
        if i in best:
            bl, bd = best[i]
            for ln in range(3, min(bl, n - i) + 1):
                if cost[i + ln] + 17 < c:
                    c, pick = cost[i + ln] + 17, (ln, bd)
        cost[i], ch[i] = c, pick
    items, i = [], 0
    while i < n:
        items.append(ch[i])
        i += ch[i][0] if ch[i][1] else 1
    out, p = bytearray(struct.pack("<I", n)), 0
    for g in range(0, len(items), 8):
        fl, body = 0, bytearray()
        for k, (ln, d) in enumerate(items[g:g + 8]):
            if d == 0:
                fl |= 1 << k
                body.append(data[p])
                p += 1
            else:
                body += struct.pack("<H", (d << 5) | (ln - 3))
                p += ln
        out.append(fl)
        out += body
    if lzss(bytes(out)) != data:
        raise Unusable("LZSS encoder round trip failed")
    return bytes(out)


def module20(test, stag, test_base, tab, n):
    t = struct.unpack_from("<%dI" % (n + 1), test, tab - test_base)
    return lzss(stag[t[20] * 2048:t[21] * 2048], 0)


def page_keys(rec):
    """hashes of the LZSS sections of a document record [n][offs]"""
    n = struct.unpack_from("<I", rec, 0)[0]
    if not 1 <= n <= 40:
        raise Unusable("a document record has %d sections" % n)
    return [hashlib.md5(lzss(rec, o)).hexdigest() for o in struct.unpack_from("<%dI" % n, rec, 4)]


def docs(demo, jp):
    r_test, r_stag, r_conf = (open(os.path.join(jp, n), "rb").read() for n in ("TEST.BIN", "STAGPROG.BIN", "CONFFILE.BIN"))
    d_test, d_stag, d_conf = demo.read("GB/TEST.BIN"), demo.read("GB/STAGPROG.BIN"), demo.read("GB/CONFFILE.BIN")
    rm, dm = module20(r_test, r_stag, R_TEST, R_STAG_TAB, R_STAG_N), module20(d_test, d_stag, D_TEST, D_STAG_TAB, D_STAG_N)
    rt = struct.unpack_from("<40I", rm, R_DOC_TAB - R_MOD20)
    cnt = list(rm[R_DOC_CNT - R_MOD20:R_DOC_CNT - R_MOD20 + 39])
    dt = struct.unpack_from("<21I", dm, D_DOC_TAB - D_MOD20)
    if rt[0] != 0 or rt[39] * 2048 != len(r_conf) or dt[0] != 0 or dt[20] * 2048 != len(d_conf):
        raise Unusable("the document tables do not span CONFFILE.BIN (retail %d/%d, demo %d/%d sectors)" % (
            rt[39], len(r_conf) // 2048, dt[20], len(d_conf) // 2048))
    rrec = [r_conf[rt[i] * 2048:rt[i + 1] * 2048] for i in range(39)]
    drec = [d_conf[dt[i] * 2048:dt[i + 1] * 2048] for i in range(20)]
    # demo document k+1 carries retail document k (k 0-11): the most shared sections, and the same in both directions
    rk = [set(sum((page_keys(rrec[3 * k + j]) for j in range(3) if rrec[3 * k + j]), [])) for k in range(13)]
    dk = [set(page_keys(r)) for r in drec]
    for k in range(12):
        best = max(range(13), key=lambda q: len(dk[k] & rk[q]))
        if best != k or not dk[k] & rk[k]:
            raise Unusable("demo document %d does not match retail document %d (best %d)" % (k + 1, k, best))
    recs, counts = [], list(cnt)
    for k in range(13):
        if k < 12:
            n = struct.unpack_from("<I", drec[k], 0)[0]
            if len(drec[k]) > 47 * 2048:
                raise Unusable("demo document %d is %d sectors, the reader's buffer holds 47" % (k + 1, len(drec[k]) // 2048))
            recs += [drec[k], rrec[3 * k + 1], rrec[3 * k + 2]]
            counts[3 * k:3 * k + 3] = [n - 1, 255, 255]
        else:
            recs += rrec[3 * k:3 * k + 3]
    starts, b = [0], bytearray()
    for r in recs:
        b += r
        starts.append(len(b) // 2048)
    j = {"note": "gs_betafiles.py docs: demo CONFFILE records 1-12 as retail documents 0-11 (record 3k), retail placeholders "
                 "3k+1/3k+2, retail document 12", "starts": starts, "counts": counts}
    return {"demo/conffile_beta.bin": bytes(b),
            "demo/conffile_beta.json": json.dumps(j, separators=(",", ":")).encode()}


TRAILER_LBA_NAME = "STR/BIO.STR"
TRAILER_SHA1 = "2aae7a60417ae1581cb1fb73cbc9da7c6b50a3c3"   # its 4804 raw sectors (LBA 513), measured 2026-11-02


def trailer(demo, jp):
    import imageio_ffmpeg
    e = demo.find(TRAILER_LBA_NAME)
    if not e:
        raise Unusable("the disc has no %s" % TRAILER_LBA_NAME)
    lba, size = e
    n = (size + 2047) // 2048
    demo.f.seek(lba * 2352)
    raw = demo.f.read(n * 2352)
    if len(raw) != n * 2352:
        raise Unusable("the demo disc image ends inside %s" % TRAILER_LBA_NAME)
    h = hashlib.sha1(raw).hexdigest()
    if h != TRAILER_SHA1:
        raise Unusable("%s differs from the checked trailer (sha1 %s)" % (TRAILER_LBA_NAME, h))
    with tempfile.TemporaryDirectory() as td:
        rp, mp = os.path.join(td, "BIO.STR"), os.path.join(td, "BIO_trailer.mp4")
        open(rp, "wb").write(raw)
        # 480 frames over 4804 sectors at 2x = 15 fps; XA stereo 37.8 kHz, 600 sectors = 32.0 s (= the video)
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-y", "-threads", "2",
                        "-f", "psxstr", "-r", "15", "-i", rp, "-c:v", "libx264", "-pix_fmt", "yuvj420p", "-c:a", "aac",
                        "-ar", "32000", "-b:a", "128k", "-movflags", "+faststart", mp], check=True)
        return {"demo/BIO_trailer.mp4": open(mp, "rb").read()}


def table_swap(name, r_file, d_file, rt, dt, room=None):
    """a VT option's data (gvmworker.js VT): the demo file whole + {starts: the demo table, swap: entries whose bytes
    differ from retail's and whose sector count fits the largest retail entry (the loader's buffer)}"""
    big = max(rt[i + 1] - rt[i] for i in range(len(rt) - 1))
    if dt[0] != 0 or dt[-1] * 2048 > len(d_file) + 2047 or rt[-1] * 2048 > len(r_file) + 2047:
        raise Unusable("%s: the tables do not span the files" % name)
    swap = []
    for i in range(min(len(rt), len(dt)) - 1):
        a, b = r_file[rt[i] * 2048:rt[i + 1] * 2048], d_file[dt[i] * 2048:dt[i + 1] * 2048]
        if a != b and dt[i + 1] - dt[i] <= (room or big) and (dt[i + 1] - dt[i]) > 0:
            swap.append(i)
    j = {"note": "gs_betafiles.py %s: the demo file whole; swap = entries served from it" % name, "starts": list(dt), "swap": swap}
    return {"demo/%s_beta.bin" % name: bytes(d_file[:dt[-1] * 2048].ljust(dt[-1] * 2048, b"\0")),
            "demo/%s_beta.json" % name: json.dumps(j, separators=(",", ":")).encode()}


R_MAP_TAB, D_MAP_TAB, MAP_N = 0x800CBF48, 0x800CEFF0, 39


def maps(demo, jp):
    """'beta pause map': MAPTIM.BIN pages, read by the pause module through 800115A8 with table 0x800CBF48 (retail) /
    0x800CEFF0 (demo), 39 entries, the same page order in both builds (outdoor tile maps keep their header layout)"""
    r_test, r_stag = (open(os.path.join(jp, n), "rb").read() for n in ("TEST.BIN", "STAGPROG.BIN"))
    rm = module20(r_test, r_stag, R_TEST, R_STAG_TAB, R_STAG_N)
    dm = module20(demo.read("GB/TEST.BIN"), demo.read("GB/STAGPROG.BIN"), D_TEST, D_STAG_TAB, D_STAG_N)
    rt = struct.unpack_from("<%dI" % (MAP_N + 1), rm, R_MAP_TAB - R_MOD20)
    dt = struct.unpack_from("<%dI" % (MAP_N + 1), dm, D_MAP_TAB - D_MOD20)
    r_map, d_map = open(os.path.join(jp, "B", "MAPTIM.BIN"), "rb").read(), demo.read("GB/B/MAPTIM.BIN")
    for i in range(MAP_N):   # same kind of page at every index (3 = outdoor tile map, 0x10 = TIM page)
        if r_map[rt[i] * 2048:rt[i] * 2048 + 4] != d_map[dt[i] * 2048:dt[i] * 2048 + 4]:
            raise Unusable("MAPTIM page %d is a different kind in the two builds" % i)
    return table_swap("maptim", r_map, d_map, rt, dt)


R_BIG_TAB, D_BIG_TAB, BIG_N, BIG_REC = 0x800CB9B4, 0x800CEB18, 56, 0x2800


def items(demo, jp):
    """'beta item pictures': BIGTIM.BIN records (picture + Check text, 0x2800 bytes each), read by the item menu's Check
    through 800115A8 with table 0x800CB9B4 (retail, 57 words) / 0x800CEB18 (demo, 56): the same menu index -> the same
    sector in both builds up to the demo's last record (retail has one more). json nodesc = swapped records whose text
    differs (the worker drops the English description overlay there, so the demo's own text shows)"""
    r_test, r_stag = (open(os.path.join(jp, n), "rb").read() for n in ("TEST.BIN", "STAGPROG.BIN"))
    rm = module20(r_test, r_stag, R_TEST, R_STAG_TAB, R_STAG_N)
    dm = module20(demo.read("GB/TEST.BIN"), demo.read("GB/STAGPROG.BIN"), D_TEST, D_STAG_TAB, D_STAG_N)
    rt = struct.unpack_from("<%dI" % (BIG_N + 1), rm, R_BIG_TAB - R_MOD20)
    dt = struct.unpack_from("<%dI" % BIG_N, dm, D_BIG_TAB - D_MOD20)
    if rt[:BIG_N] != dt:
        raise Unusable("the item picture tables differ in the two builds")
    r_big, d_big = open(os.path.join(jp, "B", "BIGTIM.BIN"), "rb").read(), demo.read("GB/B/BIGTIM.BIN")
    for b in (r_big, d_big):
        if len(b) % BIG_REC or any(struct.unpack_from("<I", b, o + 8)[0] != 0x21AC for o in range(0, len(b), BIG_REC)):
            raise Unusable("BIGTIM.BIN records are not the known layout (text at +0x21AC)")
    out = table_swap("bigtim", r_big, d_big, rt[:BIG_N], dt)
    j = json.loads(out["demo/bigtim_beta.json"])
    j["nodesc"] = [i for i in j["swap"] if r_big[dt[i] * 2048 + 0x21AC:dt[i + 1] * 2048] != d_big[dt[i] * 2048 + 0x21AC:dt[i + 1] * 2048]]
    out["demo/bigtim_beta.json"] = json.dumps(j, separators=(",", ":")).encode()
    return out


# room backgrounds: the room loader 800929EC (and 80093494 / 80091568) reads STGBG entries through 800115A8 with the
# stage's table (retail 0x800A629C[stage], demo per stage below); stages 0, 7, 8, 9 are on the demo disc
R_ROOM_TABS, D_ROOM_TABS = 0x800A629C, {0: (0x800A7E0C, 7), 7: (0x800A8068, 5), 8: (0x800A8080, 4), 9: (0x800A8094, 11)}
ROOM_BUF = 142   # sectors: the largest retail entry (stage 2), what the loader's buffer 0x80108000 already takes
ROOM_SKIP = {(7, 4)}   # 7/4 = option beta74 (the crash site, its own table row)


def sections(b):
    n = struct.unpack_from("<I", b, 0)[0] if len(b) >= 4 else 0
    return n if 1 <= n <= 64 and struct.unpack_from("<I", b, 4)[0] == 4 * (n + 1) else -1


def rooms(demo, jp):
    """'beta room backgrounds': per stage 0/7/8/9 the demo's STGBG file whole + {starts, swap, models}; swapped = an
    entry whose bytes differ, with the same section count as retail's (room objects are addressed by section) and
    at most ROOM_BUF sectors. models[i] = the viewer model of the demo entry (gs_demo74.py exports it)."""
    r_test = open(os.path.join(jp, "TEST.BIN"), "rb").read()
    d_test = demo.read("GB/TEST.BIN")
    out = {}
    for st, (dta, dn) in sorted(D_ROOM_TABS.items()):
        rta = struct.unpack_from("<I", r_test, R_ROOM_TABS + 4 * st - R_TEST)[0]
        r_file = open(os.path.join(jp, "B", "STGBG%X.BIN" % st), "rb").read()
        d_file = demo.read("GB/B/STGBG%X.BIN" % st)
        dt = struct.unpack_from("<%dI" % (dn + 1), d_test, dta - D_TEST)
        rn = min(dn, (len(r_file) // 2048 and next(k for k in range(1, 200) if struct.unpack_from("<I", r_test, rta - R_TEST + 4 * k)[0] * 2048 >= len(r_file))))
        rt = struct.unpack_from("<%dI" % (rn + 1), r_test, rta - R_TEST)
        sw = table_swap("stgbg%x" % st, r_file, d_file, rt, dt[:rn + 1], ROOM_BUF)
        j = json.loads(sw["demo/stgbg%x_beta.json" % st])
        keep = []
        for i in j["swap"]:
            a, b = r_file[rt[i] * 2048:rt[i + 1] * 2048], d_file[dt[i] * 2048:dt[i + 1] * 2048]
            if (st, i) not in ROOM_SKIP and sections(a) == sections(b) > 0:
                keep.append(i)
        j["swap"] = keep
        j["models"] = {str(i): "ROOM_%X_DEMO_%03X" % (st, dt[i]) for i in keep}
        j["retail"] = {str(i): "ROOM_%X_%03X" % (st, rt[i]) for i in keep}   # its events / effects come from these
        # sig: 16-byte windows (offset in the entry, hex) where the demo room differs from retail's, at 30/50/70 % of it:
        # the worker reads them at 0x80108000 to tell which of the two rooms the game has loaded (gvmworker.js vtRoomShown)
        j["sig"] = {}
        for i in keep:
            a, b = r_file[rt[i] * 2048:rt[i + 1] * 2048], d_file[dt[i] * 2048:dt[i + 1] * 2048]
            dif = [o for o in range(0, len(b) - 15, 16) if b[o:o + 16] != a[o:o + 16]]
            if not dif:
                raise Unusable("stgbg%x entry %d: no window where the demo room differs" % (st, i))
            w = []
            for k in (3, 5, 7):   # the differing window nearest to k/10 of the entry (some rooms differ in one part only)
                o = min(dif, key=lambda x: abs(x - len(b) * k // 10))
                if [o, b[o:o + 16].hex()] not in w:
                    w.append([o, b[o:o + 16].hex()])
            j["sig"][str(i)] = w
        j["note"] = "gs_betafiles.py rooms: the demo STGBG%X.BIN whole; swap = entries served from it (same section count)" % st
        sw["demo/stgbg%x_beta.json" % st] = json.dumps(j, separators=(",", ":")).encode()
        out.update(sw)
    return out


# beta sound banks: NOISE.BIN, read through 800115A8 with the EXE table 0x800594BC (retail, 413 words = file 0x49CBC of
# SLPS_025.53; demo: the TEST copy 0x800A41E8, 344 words). Numbering (re-demo notes/DEMO.md "Sound banks"): the same
# index below 0xDC; music demo 0xDC + v = retail 0xE6 + r. MUSIC_PAIRS = the demo banks that differ from retail at that
# mapping, demo v -> retail r, each kept only when its first SEQ is the same track as retail's (same_track).
# Room ambience is left out: the demo's banks are retail's minus tones retail added (same VAG bytes); system banks 0-4
# and 19 are left out: their tones are in another order (retail code would key the wrong samples); bank 26 (no enemy
# table value 6) is larger than retail's (its samples would take more SPU RAM).
R_NOISE_OFF, R_NOISE_N, D_NOISE_TAB, D_NOISE_N = 0x49CBC, 412, 0x800A41E8, 343
MUSIC_PAIRS = {1: 1, 3: 3, 6: 6, 10: 10, 12: 11, 15: 14, 17: 16, 22: 22, 24: 24, 27: 27}
SLOT_BANKS = [18, 37]   # 18 system (one tone), 37 = 0x14 + 17: the wall / ceiling crawlers' voices (records 0x10, 0x11)


def bank_parts(e):
    n = struct.unpack_from("<I", e)[0]
    if not 1 <= n <= 8:
        raise ValueError("bank header")
    offs = struct.unpack_from("<%dI" % (n + 1), e, 4)
    return [e[offs[i]:offs[i + 1]] for i in range(n)]


def vab_shape(e):
    """(programs, tones) of a bank's VAB header, and the tone count of every program"""
    for p in bank_parts(e):
        if p[:4] == b"pBAV":
            ps, ts = struct.unpack_from("<HH", p, 0x12)
            return ps, ts, bytes(p[0x20 + 16 * i] for i in range(128))
    raise ValueError("no VAB")


def same_track(a, b):
    """share of the retail SEQ's bytes (after its 64-byte start: header + set-up events, which the beta writes as other
    controller events) equal in the beta SEQ at the best shift of up to 24 bytes. Measured: the beta music 1, 3, 10, 24
    0.98-1.0 and 11, 14, 16, 27 1.0 against their retail numbers; 6 and 22 0.25 / 0.35 (left out)"""
    best = 0.0
    for d in range(-24, 25):
        n = sum(1 for i in range(64, len(b)) if 0 <= i + d < len(a) and a[i + d] == b[i])
        best = max(best, n / max(1, len(b) - 64))
    return best


def seq_notes(s):
    """a Sony SEQ's note-on pitches in time order (tick, then channel): tempo, controllers and timing left out"""
    p, t, rs, ev = 15, 0, 0, []
    while p < len(s):
        d = 0
        while True:
            c = s[p]; p += 1; d = (d << 7) | (c & 127)
            if not c & 128: break
        t += d
        if s[p] == 0xFF:
            if s[p + 1] == 0x2F: break
            p += 5; continue   # FF 51 tempo: no length byte
        if s[p] & 0x80: rs = s[p]; p += 1
        n = 1 if (rs & 0xF0) in (0xC0, 0xD0) else 2
        if rs & 0xF0 == 0x90 and s[p + 1] > 0: ev.append((t, rs & 15, s[p]))
        p += n
    return [k for _, _, k in sorted(ev)]


def same_notes(a, b):
    """share of equal note pitches in order (difflib ratio). Measured: beta music 22 against retail 22 (Church 2) 0.999
    (468 / 467 notes; 160 against 169 BPM, so its tempo bytes failed same_track at 0.35), 6 against 6 0.74 (beta 6 is
    retail music 0, 1.000, which no room plays), the other eight 0.95-1.0"""
    return difflib.SequenceMatcher(None, seq_notes(a), seq_notes(b), autojunk=False).ratio()


def sounds(demo, jp):
    """'beta sound banks': the demo's own versions of 9 music tracks (of 10 tried; 6 is retail 0) + 2 voice banks, as a VT table (gvmworker.js VT,
    betaSounds): {starts (413, only swapped entries have sectors), swap: retail bank numbers, three: retail music
    numbers the retail parser takes as 4-part (two SEQs) whose beta bank has 3 parts (one SEQ): the worker turns the
    music loader's four switches to the 3-part case for them}. Each bank is kept only when it fits what retail already
    gives it: VAB body (SPU RAM) not larger than the retail bank's, VAB header + SEQs not more than the largest retail
    music bank takes from the heap, the whole bank not more sectors than the largest retail music bank."""
    exe = open(os.path.join(jp, "SLPS_025.53"), "rb").read()
    rt = struct.unpack_from("<%dI" % (R_NOISE_N + 1), exe, R_NOISE_OFF)
    dtest = demo.read("GB/TEST.BIN")
    dt = struct.unpack_from("<%dI" % (D_NOISE_N + 1), dtest, D_NOISE_TAB - D_TEST)
    r_n, d_n = open(os.path.join(jp, "NOISE.BIN"), "rb").read(), demo.read("GB/NOISE.BIN")
    if dt[-1] * 2048 > len(d_n) + 2047 or rt[-1] * 2048 > len(r_n) + 2047:
        raise Unusable("NOISE.BIN: the tables do not span the files")
    ret = lambda k: r_n[rt[k] * 2048:rt[k + 1] * 2048]
    dem = lambda k: d_n[dt[k] * 2048:dt[k + 1] * 2048]
    seqs = lambda e: [p for p in bank_parts(e) if p[:4] == b"pQES"]
    heap = lambda e: sum(len(p) for p in bank_parts(e) if p[:4] in (b"pQES", b"pBAV"))
    rmus = [ret(0xE6 + r) for r in range(40) if 0xE6 + r < 0x10E and rt[0xE6 + r + 1] > rt[0xE6 + r]]
    max_heap, max_sec = max(heap(e) for e in rmus), max(len(e) for e in rmus) // 2048
    pick, three, skipped = [], [], {}
    for v, r in sorted(MUSIC_PAIRS.items()):
        d, e = dem(0xDC + v), ret(0xE6 + r)
        if not any(d) or d == e:
            skipped[0xE6 + r] = "same or empty"; continue
        if not seqs(d) or not seqs(e) or (same_track(seqs(d)[0], seqs(e)[0]) < 0.95 and same_notes(seqs(d)[0], seqs(e)[0]) < 0.98):
            skipped[0xE6 + r] = "first SEQ not the same track (%.2f)" % (same_track(seqs(d)[0], seqs(e)[0]) if seqs(d) and seqs(e) else 0); continue
        dp, ep = len(bank_parts(d)), len(bank_parts(e))
        if (dp, ep) not in ((ep, ep), (3, 4)) or len(bank_parts(d)[-1]) > len(bank_parts(e)[-1]) or heap(d) > max_heap or len(d) // 2048 > max_sec:
            skipped[0xE6 + r] = "does not fit (parts %d/%d)" % (dp, ep); continue
        pick.append((0xE6 + r, d))
        if (dp, ep) == (3, 4):
            three.append(r)
    for k in SLOT_BANKS:
        d, e = dem(k), ret(k)
        if not any(d) or d == e:
            skipped[k] = "same or empty"; continue
        if vab_shape(d) != vab_shape(e) or len(d) > len(e):
            skipped[k] = "another VAB layout or larger"; continue
        pick.append((k, d))
    pick.sort()
    if not pick:
        raise Unusable("no beta sound bank differs from retail")
    lens = dict((k, len(d) // 2048) for k, d in pick)
    starts = [0]
    for k in range(R_NOISE_N):
        starts.append(starts[-1] + lens.get(k, 0))
    j = {"note": "gs_betafiles.py sounds: demo NOISE.BIN banks at retail bank numbers; three = 3-part beta banks of 4-part retail music",
         "starts": starts, "swap": [k for k, _ in pick], "three": three, "skipped": {str(k): v for k, v in sorted(skipped.items())}}
    return {"demo/noise_beta.bin": b"".join(d for _, d in pick),
            "demo/noise_beta.json": json.dumps(j, separators=(",", ":")).encode()}


# title: TITLE.BIN (0x8006C8A8) 8006D58C(i) reads TITTIM.BIN pack i through 800115A8 with table 0x8007E688 (file
# 0x11DE0; retail packs 0 / 32 / 134 / 210, demo table at file 0xFB34: 0 / 32 / 141) and the file location 0x80058CD8.
# A pack = [n][n offsets] + LZSS entries; 8006F9B4(first, count) uploads entries: pack 1 entries 1-3, 6-8, 1-2 (5 and
# 9 are never uploaded; retail's 9 already runs past the pack's 102 sectors). Pack 0 and pack 1 entries 7-9 are the
# fonts: the demo's glyph pages are in another order, so they stay retail.
R_TIT_TAB, D_TIT_TAB, TIT_LOC = 0x11DE0, 0xFB34, 0x80058CD8
TIT_KEEP_ROWS = 230   # menu sheet (entry 2) rows from the demo: the 1999 copyright; below = retail (the demo's row there
                      # says INFORMATION, a demo-only menu item)


def title(demo, jp):
    """'beta title': TITTIM pack 1 rebuilt from retail's own entries with the demo's menu-sheet copyright (entry 2, rows
    0-229: (C) 1999) and the demo's logo (entries 3 and 5: the other (R) mark), in no more sectors than retail's pack."""
    r_tit, r_tim = open(os.path.join(jp, "TITLE.BIN"), "rb").read(), open(os.path.join(jp, "TITTIM.BIN"), "rb").read()
    d_tit, d_tim = demo.read("GB/TITLE.BIN"), demo.read("GB/TITTIM.BIN")
    rt, dt = struct.unpack_from("<4I", r_tit, R_TIT_TAB), struct.unpack_from("<3I", d_tit, D_TIT_TAB)
    if rt[:2] != (0, 32) or dt[:2] != (0, 32):
        raise Unusable("TITTIM tables are not the known layout")

    def pack(b, a, e):
        p = b[a * 2048:e * 2048]
        n = struct.unpack_from("<I", p)[0]
        o = list(struct.unpack_from("<%dI" % n, p, 4))
        return p, o + [len(p)]
    rp, ro = pack(r_tim, rt[1], rt[2])
    dp, do = pack(d_tim, dt[1], dt[2])
    if len(ro) != 11 or len(do) != 11:
        raise Unusable("TITTIM pack 1 is not 10 entries")
    raw = lambda p, o, k: p[o[k]:o[k + 1]]
    r2, d2 = lzss(rp, ro[2]), lzss(dp, do[2])
    hdr = 8 + struct.unpack_from("<I", r2, 8)[0] + 12
    if len(r2) != len(d2) or r2[:hdr] != d2[:hdr] or struct.unpack_from("<HH", r2, hdr - 4) != (128, 256):
        raise Unusable("the title menu sheets are not the same 256x256 8bpp picture")
    w = 256
    hyb = d2[:hdr + TIT_KEEP_ROWS * w] + r2[hdr + TIT_KEEP_ROWS * w:]
    for k in (3, 5):
        if len(lzss(rp, ro[k])) != len(lzss(dp, do[k])) or lzss(rp, ro[k])[:20] != lzss(dp, do[k])[:20]:
            raise Unusable("the title logos are not the same picture")
    ents = [raw(rp, ro, k) for k in range(10)]
    ents[2], ents[3], ents[5] = lzss_encode(hyb), raw(dp, do, 3), raw(dp, do, 5)
    offs, body = [], b""
    for e in ents:
        offs.append(4 + 40 + len(body))
        body += e
    out = (struct.pack("<11I", 10, *offs) + body)[:(rt[2] - rt[1]) * 2048]
    if offs[9] > len(out):
        raise Unusable("the beta title pack does not fit")
    for k in range(9):
        want = hyb if k == 2 else lzss(dp, do[k]) if k in (3, 5) else lzss(rp, ro[k])
        if lzss(out, offs[k]) != want:
            raise Unusable("the beta title pack entry %d does not decode" % k)
    n = rt[2] - rt[1]
    j = {"note": "gs_betafiles.py title: TITTIM pack 1 = retail entries + demo entry 2 rows 0-%d and entries 3, 5" % (TIT_KEEP_ROWS - 1),
         "starts": [0, 0, n, n], "swap": [1]}
    return {"demo/tittim_beta.bin": out.ljust(n * 2048, b"\0"),
            "demo/tittim_beta.json": json.dumps(j, separators=(",", ":")).encode()}


BUILDERS = {"docs": docs, "trailer": trailer, "maps": maps, "items": items, "rooms": rooms, "sounds": sounds,
            "title": title}


def build_all(demo, jp, names=None):
    out = {}
    for k in names or BUILDERS:
        out.update(BUILDERS[k](demo, jp))
    return out


def main():
    a = sys.argv[1:]
    disc, jp, dst = a[:3]
    demo = Iso(disc)
    for rel, b in build_all(demo, jp, a[3:] or None).items():
        p = os.path.join(dst, *rel.split("/"))
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p + ".tmp", "wb") as f:
            f.write(b)
        os.replace(p + ".tmp", p)
        print("%s %d bytes sha1 %s" % (rel, len(b), hashlib.sha1(b).hexdigest()))


if __name__ == "__main__":
    main()
