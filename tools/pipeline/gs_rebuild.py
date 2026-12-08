r"""One disc is enough (user 2026-12-03): the game runs the Japanese executable, so a player who owns only the European
disc (SLES-02732) or its Russian translation gets the Japanese disc's layout rebuilt from their own disc.

  apply:  python -E -s gs_rebuild.py apply <recipe.rcp> <their .bin> <out .bin>
  make:   python -X utf8 gs_rebuild.py make <JP .bin> <source .bin> <recipe.rcp>     (developer side, needs both discs)

Measured 2026-12-03 (EU): of the JP disc's 178340 sectors, 133762 are on the EU disc byte for byte (sync/MSF header
aside) and every XA voice/music sector too (only the optional form-2 EDC differs: JP leaves it zero, EU fills it);
the 7 movies differ in their picture (the EU ones have no burned-in Japanese text). The game VM never reads a movie (the
app plays its own mp4s, made from the player's disc), so movie sectors come from the player's disc at the same place in
the same file. Everything else (the executable, TEST.BIN, overlays, data, system area, directories: about 1500 sectors)
is rebuilt from a small zstd delta against the player's own file of the same name (EU -> JP: 133 KB for 31.3 MB);
EDC/ECC are recomputed (cdsector.py, checked on every sampled sector of both discs).
The result is the JP image except inside the movies; its SHA-1 is fixed per source disc and stored in the recipe, and
the launcher checks it.

Recipe (.rcp): b"GSRCP1\n", u32 length + zstd-packed JSON header, then the zstd frames named in it. Runs cover every target sector:
  ["c", lba, n, src]   copy n sectors from the source disc starting at src (form 2: EDC zeroed, as on the JP disc)
  ["p", lba, n, k]     n sectors whose [16:2072] (form 1) or [16:2348] (form 2) are in delta k, then sync/header/EDC/ECC
  ["z", lba, n]        n sectors of zeros (sector padding the source has no copy of)
Deltas: {"dict": [[src lba, n], ...] (source sectors whose [16:2072] form the zstd raw dictionary), "len": bytes}.
"""
import hashlib
import json
import os
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cdsector as C  # noqa: E402
from compression import zstd  # noqa: E402  (Python 3.14)

S = 2352
MAGIC = b"GSRCP1\n"
ZOPT = {zstd.CompressionParameter.window_log: 27, zstd.CompressionParameter.compression_level: 19}


def is_f2(sec):
    return bool(sec[18] & 0x20)


def payload(sec):
    return bytes(sec[16:2348] if is_f2(sec) else sec[16:2072])


class Img:
    def __init__(self, p):
        self.f = open(p, "rb")
        self.n = os.path.getsize(p) // S

    def raw(self, lba):
        self.f.seek(lba * S)
        return self.f.read(S)

    def files(self):
        """{name: (lba, sectors)} from the ISO 9660 directory tree."""
        out = {}
        pvd = self.raw(16)[24:]
        self._walk(*struct.unpack_from("<I", pvd, 158), struct.unpack_from("<I", pvd, 166)[0], "", out)
        return out

    def _walk(self, lba, size, path, out):
        data = b"".join(self.raw(lba + i)[24:24 + 2048] for i in range((size + 2047) // 2048))
        o = 0
        while o < len(data):
            n = data[o]
            if n == 0:
                o = (o // 2048 + 1) * 2048
                continue
            el, es = struct.unpack_from("<I", data, o + 2)[0], struct.unpack_from("<I", data, o + 10)[0]
            fl, ln = data[o + 25], data[o + 32]
            nm = data[o + 33:o + 33 + ln]
            if nm not in (b"\0", b"\1"):
                name = nm.decode("ascii", "replace").split(";")[0]
                if fl & 2:
                    self._walk(el, es, path + name + "/", out)
                else:
                    out[path + name] = (el, (es + 2047) // 2048)
            o += n


def key(sec):
    return hashlib.sha1(payload(sec)).digest()


def make(jp_p, src_p, out_p):
    J, E = Img(jp_p), Img(src_p)
    jf, ef = J.files(), E.files()
    alias = {"SLPS_025.53": "KERNEL.BIN"}
    owner = {}
    for name, (l, n) in jf.items():
        for i in range(n):
            owner[l + i] = (name, i)
    print("indexing the source disc...", flush=True)
    pos = {}
    for i in range(E.n):
        pos.setdefault(key(E.raw(i)), i)
    runs, groups = [], {}
    for lba in range(J.n):
        s = J.raw(lba)
        src = pos.get(key(s))
        own = owner.get(lba)
        if src is not None:
            kind = ("c", src)
        elif own and own[0].startswith("M/") and own[0].endswith(".STR"):
            el, en = ef[own[0]]
            kind = ("c", el + own[1]) if own[1] < en else ("z", None)
        else:
            g = alias.get(own[0], own[0]) if own else "<system>"
            groups.setdefault(g, []).append(lba)
            kind = ("p", g)
        r = runs[-1] if runs else None
        if r and r[0] == kind[0] and r[1] + r[2] == lba and (
                (kind[0] == "c" and r[3] + r[2] == kind[1]) or (kind[0] == "p" and r[3] == kind[1]) or kind[0] == "z"):
            r[2] += 1
        else:
            runs.append([kind[0], lba, 1, kind[1]] if kind[0] != "z" else ["z", lba, 1])
    deltas, blobs, gi = [], [], {}
    for g, lbas in groups.items():
        if g in ef:
            el, en = ef[g]
            dic = [[el, en]]
        else:
            dic = [[0, min(E.n, 64)]]                      # system area + directories: the source's own
        d = b"".join(payload(E.raw(a + i)) for a, n in dic for i in range(n))
        t = b"".join(payload(J.raw(l)) for l in lbas)
        z = zstd.compress(t, options=ZOPT, zstd_dict=zstd.ZstdDict(d, is_raw=True))
        gi[g] = len(deltas)
        deltas.append({"name": g, "dict": dic, "len": len(z), "raw": len(t)})
        blobs.append(z)
    for r in runs:
        if r[0] == "p":
            r[3] = gi[r[3]]
    hdr = {"sectors": J.n, "source_sectors": E.n, "runs": runs, "deltas": deltas,
           "source_sha1": sha1(src_p), "target_sha1": None}
    tmp = out_p + ".tmp"
    write(tmp, hdr, blobs)
    # rebuild with the recipe, compare every non-movie sector with the JP disc, store the result's SHA-1
    rebuilt = out_p + ".check.bin"
    apply(tmp, src_p, rebuilt, check_src=False)
    R = Img(rebuilt)
    diff = movie = 0
    for lba in range(J.n):
        a, b = J.raw(lba), R.raw(lba)
        if a != b:
            o = owner.get(lba)
            if o and o[0].startswith("M/"):
                movie += 1
            else:
                diff += 1
    R.f.close()
    hdr["target_sha1"] = sha1(rebuilt)
    write(out_p, hdr, blobs)
    os.remove(tmp)
    os.remove(rebuilt)
    nc = sum(r[2] for r in runs if r[0] == "c")
    np_ = sum(r[2] for r in runs if r[0] == "p")
    print("runs %d: copied %d, patched %d, zero %d sectors; deltas %d bytes; recipe %d bytes" % (
        len(runs), nc, np_, J.n - nc - np_, sum(len(b) for b in blobs), os.path.getsize(out_p)))
    print("check: %d non-movie sectors differ from the JP disc (must be 0), %d movie sectors differ (picture)" % (diff, movie))
    print("target sha1", hdr["target_sha1"])
    assert diff == 0


def sha1(p):
    h = hashlib.sha1()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def write(p, hdr, blobs):
    j = zstd.compress(json.dumps(hdr, separators=(",", ":")).encode(), level=19)
    with open(p, "wb") as f:
        f.write(MAGIC + struct.pack("<I", len(j)) + j)
        for b in blobs:
            f.write(b)


def apply(rcp, src_p, out_p, check_src=True):
    with open(rcp, "rb") as f:
        d = f.read()
    assert d[:len(MAGIC)] == MAGIC, "not a recipe"
    n = struct.unpack_from("<I", d, len(MAGIC))[0]
    o = len(MAGIC) + 4
    hdr = json.loads(zstd.decompress(d[o:o + n]))
    o += n
    if check_src:
        got = sha1(src_p)
        assert got == hdr["source_sha1"], "this recipe is for another disc (%s)" % got
    E = Img(src_p)
    assert E.n == hdr["source_sectors"]
    data = []
    for dl in hdr["deltas"]:
        z = d[o:o + dl["len"]]
        o += dl["len"]
        dic = b"".join(payload(E.raw(a + i)) for a, k in dl["dict"] for i in range(k))
        data.append([zstd.decompress(z, zstd_dict=zstd.ZstdDict(dic, is_raw=True)), 0])
    tmp = out_p + ".tmp"
    total, done = hdr["sectors"], 0
    with open(tmp, "wb") as f:
        for r in hdr["runs"]:
            kind, lba, k = r[0], r[1], r[2]
            for i in range(k):
                if kind == "c":
                    s = bytearray(E.raw(r[3] + i))
                    if is_f2(s):
                        s[2348:2352] = b"\0\0\0\0"
                    C.fix_header(s, lba + i)
                elif kind == "z":
                    s = bytearray(S)
                else:
                    buf = data[r[3]]
                    s = bytearray(S)
                    s[16:24] = buf[0][buf[1]:buf[1] + 8]
                    m = 2332 if is_f2(s) else 2056
                    s[16:16 + m] = buf[0][buf[1]:buf[1] + m]
                    buf[1] += m
                    C.fix(s, lba + i)
                    if is_f2(s):
                        s[2348:2352] = b"\0\0\0\0"
                f.write(s)
            pc = done * 10 // total
            done += k
            if done * 10 // total != pc:
                print("progress %d%%" % (done * 100 // total), flush=True)
        f.flush()
        os.fsync(f.fileno())
    E.f.close()
    os.replace(tmp, out_p)
    return hdr


if __name__ == "__main__":
    a = sys.argv[1:]
    if a and a[0] == "make" and len(a) == 4:
        make(a[1], a[2], a[3])
    elif a and a[0] == "apply" and len(a) == 4:
        h = apply(a[1], a[2], a[3])
        print("done", h["target_sha1"])
    else:
        print(__doc__)
        sys.exit(2)
