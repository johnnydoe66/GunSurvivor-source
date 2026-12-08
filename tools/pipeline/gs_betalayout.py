r"""Beta content "beta enemy layouts": the demo disc's enemy placements (ROOMENV spawn list 1) in the retail room records.

  python -E -s gs_betalayout.py <JP folder or .bin> <demo folder (GB\) or .bin> <out .bin> [--report <json>]

Used by gs_demo74.py (the optional "[DEMO] " import) and to make the workspace copy (re-tyrant\viewer\models\demo).
The output is retail ROOMENV.DAT (148 sectors, the same sector table) where a room's record header word +0x08 (spawn
list 1, the chain the placement loader 80076E78 / group pick 8007467C reads through 0x800B87F8) points at the demo
record's chain, appended in the record's own zero tail. Nothing else of a record changes: walls, items (list 2),
zones, doors, scripts stay retail, so the story, the doors and the retail room geometry keep working.

Why not the whole demo record (re-demo viewer/demoroom.js does that): the beta walls / zones do not fit the retail
backgrounds (12/0's doors at z 7984, retail 10656: no way out) and retail STAGPROG starts script entries by number
(38 calls) that name other scripts in the beta records.

Per room (stage * 30 + room; 7/4 never: its beta record has no spawns):
  - the demo numbers its ids another way, and a list-1 id is a bit of the kill bitmap 0x800636F0 that every room
    shares (a kill sets it, the loader skips set ids). So the beta ids are mapped onto the retail room's own list-1 ids, in order of
    first appearance; more beta ids than retail ones take fresh ids 400.. (no retail list-1 entry uses >= 305); id 0
    stays 0 (respawns every entry, as in both builds).
  - left retail: rooms whose beta list has no enemy; rooms with a Tyrant (record 0x16: stage code tracks it by id);
    rooms whose chain tests a progress flag (0xF4xx) unless the header equals retail's; event-actor rooms (behaviour
    >= 0x32 on either side) except where the event actors can be kept in their slots (see merge()).
  - a room whose retail enemies all have id 0 (back on every entry: 3/3, 3/13, 9/0) gives the beta ones id 0 too.
  - event-actor rooms (merge): the retail chain is kept; a group with an event actor is a scene group and stays
    retail (scripts address actors by slot), a group of enemies only, or an empty group that is not the chain's
    terminator, becomes the beta enemies. Used where the beta adds enemies to a
    room the retail story shares (7/0: the demo's start room, a zombie rising from a body + one walking).
"""
import hashlib
import json
import os
import struct
import sys

R_TEST_BASE, R_TAB = 0x8006C8A8, 0x800A39FC
D_TEST_BASE, D_TAB = 0x8006F7D8, 0x800A6218
N_REC = 513
FRESH0 = 400
SKIP = {7 * 30 + 4}


class Unusable(Exception):
    pass


def table(test, base, at):
    return struct.unpack_from("<%dI" % (N_REC + 1), test, at - base)


def chain(blob):
    """spawn list 1 at header +8: [(header word, header bytes, [24-byte entries])], end offset"""
    o = struct.unpack_from("<i", blob, 8)[0]
    hs = struct.unpack_from("<7i", blob, 0)
    end = min([x for x in hs if o < x <= len(blob)] + [len(blob)])
    out, p = [], o
    while p + 4 <= end:
        hd = struct.unpack_from("<H", blob, p)[0]
        if hd & 0xF000 != 0xF000:
            break
        h4, p = blob[p:p + 4], p + 4
        ents = []
        while p + 24 <= end and (struct.unpack_from("<H", blob, p)[0] & 0xF000) != 0xF000:
            ents.append(bytearray(blob[p:p + 24]))
            p += 24
        out.append((hd, h4, ents))
        # the default group's 0xFFFF ends the chain when nothing follows it
        if hd == 0xFFFF and (p + 4 > end or struct.unpack_from("<H", blob, p)[0] & 0xF000 != 0xF000):
            break
    return out, o, p


def beh(e):
    return struct.unpack_from("<h", e, 0)[0] & 0xFF


def eid(e):
    return struct.unpack_from("<h", e, 2)[0]


def is_ev(e):
    return beh(e) >= 0x32


def pack(ch):
    b = bytearray()
    for _, h4, ents in ch:
        b += h4
        for e in ents:
            b += e
    return b


def merge(rch, benemies):
    """event-actor room: the retail chain; a group with an event actor is a scene group and stays retail, a group of
    enemies only takes the beta enemies, an empty group (not the chain's last, the terminator) takes them too"""
    out = []
    for k, (hd, h4, ents) in enumerate(rch):
        last = k == len(rch) - 1
        if any(is_ev(e) for e in ents) or (not ents and last):
            out.append((hd, h4, [bytearray(e) for e in ents]))
        else:
            out.append((hd, h4, [bytearray(e) for e in benemies]))
    return out


# behaviours on the zombie animation blocks (male 0/1/2/8, female 4/5/6): the demo's have six more clips, inserted as
# 21-26 (re-demo DEMO.md "The six beta zombie clips"): demo 0-20 = retail 0-20, demo 27+ = retail 21+. A spawn's initial
# clip (+20 -> +0x85E, bit 15 = dormant) is in the demo's numbering, so 27+ moves down 6 (7/0's walker: 29 -> 23).
ZOMBIE_CLIPS = {0, 1, 2, 4, 5, 6, 8}


def build(r_test, r_env, d_test, d_env):
    tr, td = table(r_test, R_TEST_BASE, R_TAB), table(d_test, D_TEST_BASE, D_TAB)
    if len(r_env) != tr[N_REC] * 2048 and len(r_env) < tr[N_REC] * 2048:
        raise Unusable("retail ROOMENV.DAT is %d bytes, the table wants %d" % (len(r_env), tr[N_REC] * 2048))
    used = set()
    for i in range(N_REC):
        a, b = tr[i] * 2048, tr[i + 1] * 2048
        if b > a:
            for _, _, ents in chain(r_env[a:b])[0]:
                used.update(eid(e) for e in ents)
    if max(used) >= FRESH0:
        raise Unusable("a retail list-1 id is >= %d" % FRESH0)
    out, rep, fresh = bytearray(r_env), {}, FRESH0
    for i in range(N_REC):
        key = "%d/%d" % (i // 30, i % 30)
        a, b = tr[i] * 2048, tr[i + 1] * 2048
        da, db = td[i] * 2048, td[i + 1] * 2048
        if b <= a or db <= da:
            continue
        R, D = r_env[a:b], d_env[da:db]
        rch, _, _ = chain(R)
        dch, _, _ = chain(D)
        rsig = [(hd, [(beh(e), eid(e)) for e in en]) for hd, _, en in rch]
        dsig = [(hd, [(beh(e), eid(e)) for e in en]) for hd, _, en in dch]
        if i in SKIP:
            rep[key] = "kept: 7/4 (the beta record has no spawns)"
            continue
        if [[(x[0]) for x in g] for _, g in rsig] == [[(x[0]) for x in g] for _, g in dsig] and \
                [hd for hd, _ in rsig] == [hd for hd, _ in dsig] and \
                all(bytes(e[4:]) == bytes(f[4:]) for (_, _, x), (_, _, y) in zip(rch, dch) for e, f in zip(x, y)):
            continue        # the same placements (only the id numbering differs)
        allr = [e for _, _, en in rch for e in en]
        alld = [e for _, _, en in dch for e in en]
        clips = [e for e in alld if beh(e) in ZOMBIE_CLIPS]
        if any(21 <= (struct.unpack_from("<H", e, 20)[0] & 0x7FFF) <= 26 for e in clips):
            rep[key] = "kept: a beta spawn starts in a beta-only zombie clip (21-26)"
            continue
        for e in clips:
            c = struct.unpack_from("<H", e, 20)[0]
            if (c & 0x7FFF) >= 27:
                struct.pack_into("<H", e, 20, c - 6)
        denemy = [e for e in alld if not is_ev(e)]
        if not denemy:
            rep[key] = "kept: the beta list has no enemy"
            continue
        if any(beh(e) == 0x16 for e in allr + alld):
            rep[key] = "kept: Tyrant room (record 0x16, stage code tracks it by id)"
            continue
        if any(hd & 0xF800 == 0xF000 for hd, _, _ in dch):
            rh = [h4 for hd, h4, _ in rch if hd & 0xF800 == 0xF000]
            if [h4 for hd, h4, _ in dch if hd & 0xF800 == 0xF000] != rh:
                rep[key] = "kept: the beta chain tests a progress flag retail's does not"
                continue
        # beta ids -> the retail room's ids (first appearance), then fresh ones
        rids = []
        for e in allr:
            if not is_ev(e) and eid(e) and eid(e) not in rids:
                rids.append(eid(e))
        idmap, zero = {}, not rids and any(not is_ev(e) for e in allr)
        for e in denemy:
            v = eid(e)
            if v and v not in idmap:
                if zero:
                    idmap[v] = 0        # retail's enemies here all have id 0 (back on every entry): so do the beta's
                elif rids:
                    idmap[v] = rids.pop(0)
                else:
                    idmap[v] = fresh
                    fresh += 1
        evroom = any(is_ev(e) for e in allr + alld)
        if evroom:
            if [(beh(e), eid(e)) for e in alld if is_ev(e)] and len(dch) > 1:
                rep[key] = "kept: event room with a beta chain of several groups"
                continue
            ben = []
            for e in (en for _, _, g in dch for en in g):
                if not is_ev(e):
                    ben.append(e)
            nch = merge(rch, ben)
            how = "merged (event actors kept in their slots)"
        else:
            nch = [(hd, h4, [bytearray(e) for e in en]) for hd, h4, en in dch]
            how = "beta chain"
        for _, _, en in nch:
            for e in en:
                if not is_ev(e) and eid(e) in idmap:
                    struct.pack_into("<h", e, 2, idmap[eid(e)])
        blob = pack(nch)
        used_end = (len(R.rstrip(b"\0")) + 3) & ~3
        if used_end + len(blob) > len(R):
            rep[key] = "kept: no room in the record's sectors (%d + %d > %d)" % (used_end, len(blob), len(R))
            continue
        rec = bytearray(R)
        rec[used_end:used_end + len(blob)] = blob
        struct.pack_into("<i", rec, 8, used_end)
        out[a:b] = rec
        rep[key] = "%s: %s -> %s ids %s" % (how, " ".join("%02X" % beh(e) for e in allr if not is_ev(e)) or "-",
                                           " ".join("%02X" % beh(e) for e in denemy),
                                           ",".join("%d>%d" % kv for kv in idmap.items()))
    return bytes(out), rep


def read_pair(src, demo):
    """(TEST.BIN, ROOMENV.DAT) from a folder or a disc image (demo: the GB\\ folder)"""
    pre = "GB/" if demo else ""
    if os.path.isdir(src):
        return tuple(open(os.path.join(src, n), "rb").read() for n in ("TEST.BIN", "ROOMENV.DAT"))
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from gs_re2gore import Iso
    iso = Iso(src)
    return tuple(iso.read(pre + n) for n in ("TEST.BIN", "ROOMENV.DAT"))


def main():
    a = sys.argv[1:]
    rp = None
    if "--report" in a:
        rp = a[a.index("--report") + 1]
        del a[a.index("--report"):a.index("--report") + 2]
    jp, demo, dst = a
    r_test, r_env = read_pair(jp, False)
    d_test, d_env = read_pair(demo, True)
    b, rep = build(r_test, r_env, d_test, d_env)
    with open(dst + ".tmp", "wb") as f:
        f.write(b)
    os.replace(dst + ".tmp", dst)
    n = sum(1 for v in rep.values() if not v.startswith("kept"))
    print("%s: %d bytes sha1 %s; %d rooms with beta enemies, %d kept retail" % (dst, len(b), hashlib.sha1(b).hexdigest(), n, len(rep) - n))
    if rp:
        with open(rp, "w", encoding="utf-8", newline="\n") as f:
            json.dump(rep, f, indent=0, sort_keys=True)


if __name__ == "__main__":
    main()
