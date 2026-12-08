r"""Compact model files on disk, losslessly (GSZ1). The page (gsz.js) expands them back to the exact original bytes
before any code sees them, so everything downstream (atlas writers, glass texel matching, CLUT cycling, mods) is
unchanged. Old raw files keep loading: gsz.js passes through anything without the GSZ1 header.

  python -E -s gs_compact.py <data folder> [more folders...] [--dry] [--quiet]
      compacts, in each <data folder>:  models\*.bin with an atlas (+ their tail), models\*.eul.bin / .rev.bin /
      *_bake.bin, models\maps\*.bin, models\*.clut.json, mods\roomopt\*.bin
      (a folder that has no models\ or mods\ is treated as a models folder itself)
  python -E -s gs_compact.py --unpack <file> <out>     one file back to raw (for tools that read the bins)
  python -E -s gs_compact.py --check <folder> [manifest]  decode every GSZ1 file under it (crc32; with a --manifest
                                                       file also the original's sha1) and report (no writes)

Never compacted (read by worker XHRs or by import steps that run later): models\demo\*, conffile*, *.json other than
*.clut.json, anything outside the list above.

File (little-endian):
  0   8  magic 89 'G' 'S' 'Z' 0D 0A 1A 0A
  8   4  version = 1
  12  4  raw length (the original file's size)
  16  4  crc32 of the original file
  20  4  segment count n
  24  16*n  segments, in file order, covering the original contiguously from 0:
            u8 kind, u8 0, u16 0, u32 raw length, u32 stored length, u32 param
  ...    the segments' stored bytes, one after another
kinds:
  0 stored         the raw bytes
  1 deflate        zlib stream of the raw bytes
  2 deflate4       zlib stream of the raw bytes byte-shuffled by 4 (all byte 0s, all byte 1s, ...; a tail of
                   len % 4 bytes follows unshuffled) - float / int32 tables
  3 index8         zlib stream of palette (param RGBA words) + one u8 index per RGBA texel  (atlas, <= 256 colours)
  4 index16        zlib stream of palette (param RGBA words) + one u16 index per RGBA texel (atlas, > 256 colours)
A file is written only when it decodes back to the original bytes (checked here before the replace, temp + replace).
"""
import hashlib
import json
import os
import struct
import sys
import zlib

import numpy as np

MAGIC = b"\x89GSZ\r\n\x1a\n"
HDR = struct.Struct("<8sIIII")
SEG = struct.Struct("<BBHIII")
LEVEL = 9


def is_gsz(b):
    return len(b) >= HDR.size and b[:8] == MAGIC


# ---------------------------------------------------------------- decode
def unpack(b):
    magic, ver, raw_len, crc, n = HDR.unpack_from(b, 0)
    assert magic == MAGIC and ver == 1, "not GSZ1"
    out = bytearray(raw_len)
    p, o = HDR.size + SEG.size * n, 0
    for i in range(n):
        kind, _, _, rl, sl, param = SEG.unpack_from(b, HDR.size + SEG.size * i)
        s = bytes(b[p:p + sl])
        p += sl
        if kind == 0:
            d = s
        elif kind == 1:
            d = zlib.decompress(s)
        elif kind == 2:
            z = zlib.decompress(s)
            q = rl // 4
            d = np.frombuffer(z[:q * 4], np.uint8).reshape(4, q).T.tobytes() + z[q * 4:]
        elif kind in (3, 4):
            z = zlib.decompress(s)
            pal = np.frombuffer(z[:param * 4], "<u4")
            idx = np.frombuffer(z[param * 4:], np.uint8 if kind == 3 else "<u2")
            d = pal[idx].astype("<u4").tobytes()
        else:
            raise ValueError("segment kind %d" % kind)
        assert len(d) == rl, "segment %d: %d bytes, header says %d" % (i, len(d), rl)
        out[o:o + rl] = d
        o += rl
    assert o == raw_len and p == len(b), "segment table does not cover the file"
    assert zlib.crc32(out) == crc, "crc"
    return bytes(out)


# ---------------------------------------------------------------- encode
def enc_generic(raw):
    """smallest of deflate / deflate4 / stored"""
    c = [(1, zlib.compress(raw, LEVEL), 0)]
    if len(raw) >= 64:
        q = len(raw) // 4
        sh = np.frombuffer(raw[:q * 4], np.uint8).reshape(q, 4).T.tobytes() + raw[q * 4:]
        c.append((2, zlib.compress(sh, LEVEL), 0))
    k = min(c, key=lambda t: len(t[1]))
    return k if len(k[1]) < len(raw) else (0, raw, 0)


def enc_atlas(raw):
    px = np.frombuffer(raw, "<u4")
    pal, inv = np.unique(px, return_inverse=True)
    if len(pal) <= 256:
        kind, idx = 3, inv.astype(np.uint8)
    elif len(pal) <= 65536:
        kind, idx = 4, inv.astype("<u2")
    else:
        return enc_generic(raw)
    s = zlib.compress(pal.astype("<u4").tobytes() + idx.tobytes(), LEVEL)
    return (kind, s, len(pal)) if len(s) < len(raw) else enc_generic(raw)


def pack(raw, atlas_bytes=0):
    """atlas_bytes: the RGBA atlas at offset 0 (0 = none, the whole file is generic)"""
    segs = []
    if atlas_bytes:
        segs.append((atlas_bytes, enc_atlas(raw[:atlas_bytes])))
    if len(raw) > atlas_bytes:
        segs.append((len(raw) - atlas_bytes, enc_generic(raw[atlas_bytes:])))
    out = [HDR.pack(MAGIC, 1, len(raw), zlib.crc32(raw), len(segs))]
    out += [SEG.pack(k, 0, 0, rl, len(s), prm) for rl, (k, s, prm) in segs]
    out += [s for _, (k, s, prm) in segs]
    return b"".join(out)


# ---------------------------------------------------------------- which files
def atlas_bytes_of(binpath):
    """the RGBA atlas length at the start of a model .bin, from its .json (0 when it has none)"""
    jp = binpath[:-4] + ".json"
    if not os.path.isfile(jp):
        return None
    try:
        j = json.load(open(jp, encoding="utf-8"))
    except Exception:
        return None
    A = j.get("atlas") if isinstance(j, dict) else None
    if not isinstance(A, dict):
        return 0
    P = A.get("packed")
    n = (P["S"] * P["S"] if isinstance(P, dict) and P.get("S") else A.get("w", 0) * A.get("h", 0)) * 4
    return n


def texanim_of(binpath):
    try:
        with open(binpath[:-4] + ".json", encoding="utf-8") as f:
            return '"texanim"' in f.read()
    except OSError:
        return False


def targets(folder):
    """(path, atlas bytes) for every file this tool compacts under one data folder"""
    out = []
    md = os.path.join(folder, "models")
    mods = os.path.join(folder, "mods", "roomopt")
    if not os.path.isdir(md) and not os.path.isdir(os.path.join(folder, "mods")):
        md, mods = folder, None
    for d in ([md] if os.path.isdir(md) else []) + ([mods] if mods and os.path.isdir(mods) else []):
        for name in sorted(os.listdir(d)):
            p = os.path.join(d, name)
            if not os.path.isfile(p) or name.startswith("conffile") or name.endswith(".tmp"):
                continue
            if name.endswith(".clut.json"):
                out.append((p, 0))
            elif name.endswith((".eul.bin", ".rev.bin", "_bake.bin")):
                out.append((p, 0))
            elif name.endswith(".bin") and name.count(".") == 1:
                n = atlas_bytes_of(p)
                if n is not None:
                    out.append((p, n))
    mp = os.path.join(md, "maps")
    if os.path.isdir(mp):
        out += [(os.path.join(mp, n), 0) for n in sorted(os.listdir(mp)) if n.endswith(".bin")]
    return out


def compact_file(p, n_atlas, dry=False):
    """-> (status, before, after). status: 'packed', 'already', 'skip-small', 'skip-size', 'locked', 'error: ..'"""
    try:
        raw = open(p, "rb").read()
    except OSError as e:
        return "locked: %s" % e, 0, 0
    if is_gsz(raw):
        return "already", len(raw), len(raw)
    if n_atlas and (n_atlas > len(raw) or n_atlas % 4):
        n_atlas = 0          # the json does not describe this bin: generic only
    b = pack(raw, n_atlas)
    if n_atlas and n_atlas < len(raw) and len(raw) % 4 == 0 and texanim_of(p):
        b2 = pack(raw, len(raw))     # palette-animation rooms: the tail is more RGBA tiles (meta.texanim.states)
        if len(b2) < len(b):
            b = b2
    if len(b) >= len(raw) * 0.95:
        return "skip-small", len(raw), len(raw)
    if unpack(b) != raw:     # never write what does not decode to the original
        return "error: round trip", len(raw), len(raw)
    if dry:
        return "packed", len(raw), len(b)
    t = p + ".gsz.tmp"
    try:
        with open(t, "wb") as f:
            f.write(b)
        if unpack(open(t, "rb").read()) != raw:      # what reached the disk, too
            os.remove(t)
            return "error: temp file", len(raw), len(raw)
        st = os.stat(p)
        os.replace(t, p)
        if os.path.getsize(p) != len(b):
            return "error: replaced size", len(raw), len(raw)
    except OSError as e:
        if os.path.exists(t):
            os.remove(t)
        return "locked: %s" % e, len(raw), len(raw)
    if MANIFEST is not None:
        MANIFEST.write("%s\t%d\t%s\t%d\n" % (p, len(raw), hashlib.sha1(raw).hexdigest(), len(b)))
        MANIFEST.flush()
    return "packed", len(raw), len(b)


MANIFEST = None   # --manifest <file>: one line per packed file: path, raw size, raw sha1, packed size (an audit trail)


def lower_priority():
    if os.name == "nt":
        try:
            import ctypes
            ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)
        except Exception:
            pass


def main(argv):
    if argv and argv[0] == "--unpack":
        b = open(argv[1], "rb").read()
        open(argv[2], "wb").write(unpack(b) if is_gsz(b) else b)
        return 0
    if argv and argv[0] == "--check":
        lower_priority()
        want = {}
        if len(argv) > 2:
            for ln in open(argv[2], encoding="utf-8"):
                f = ln.rstrip("\n").split("\t")
                want[os.path.normcase(os.path.abspath(f[0]))] = (int(f[1]), f[2])
        n = bad = sha = 0
        for root, _, fs in os.walk(argv[1]):
            for f in fs:
                p = os.path.join(root, f)
                with open(p, "rb") as fh:
                    if fh.read(8) != MAGIC:
                        continue
                n += 1
                try:
                    raw = unpack(open(p, "rb").read())
                    w = want.get(os.path.normcase(os.path.abspath(p)))
                    if w:
                        assert len(raw) == w[0] and hashlib.sha1(raw).hexdigest() == w[1], "sha1 differs from the manifest"
                        sha += 1
                except Exception as e:
                    bad += 1
                    print("BAD", p, e)
        print("checked %d GSZ1 files (%d against the manifest sha1), %d bad" % (n, sha, bad))
        return 1 if bad else 0
    lower_priority()
    global MANIFEST
    if "--manifest" in argv:
        k = argv.index("--manifest")
        MANIFEST = open(argv[k + 1], "a", encoding="utf-8")
        argv = argv[:k] + argv[k + 2:]
    dry, quiet = "--dry" in argv, "--quiet" in argv
    folders = [a for a in argv if not a.startswith("--")]
    tb = ta = 0
    counts = {}
    errors = 0
    for fo in folders:
        for p, na in targets(fo):
            st, b, a = compact_file(p, na, dry)
            k = st.split(":")[0]
            counts[k] = counts.get(k, 0) + 1
            tb += b
            ta += a
            if k in ("error", "locked"):
                errors += k == "error"
                print(st, p, flush=True)
            elif not quiet and k == "packed":
                print("%-8s %9.2f -> %8.2f MB  %s" % (st, b / 1e6, a / 1e6, os.path.relpath(p, fo)), flush=True)
    print("gs_compact: %s; %.1f MB -> %.1f MB" % (", ".join("%s %d" % kv for kv in sorted(counts.items())), tb / 1e6, ta / 1e6))
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
