r"""The over-the-shoulder gore mod's RE2 files, made from the player's own Resident Evil 2 disc (the optional "[RE2] " import).

  python -E -s gs_re2gore.py <RE2 Leon disc .bin (data track)> <data folder> [--keep <work folder>]

Reads six files straight from the image (ISO9660, MODE2/2352, 2048 user bytes at +24): SLUS_007.48 (the EMS sector table
0x8009ADF4 and the ENEMSE set table 0x800A7B1C), COMMON/DATA/CORE00.ESP + TEX.TIM, COMMON/SOUND/ENEMSE.VBS,
PL0/PLD/CDEMD0.EMS and PL0/RDT/ROOM1000.RDT, then runs the exporters (re2gore\ beside re-tyrant\, staged from ots/tools
and research/re2gore/tools) into a scratch folder and checks every output against re2gore_outputs.json (byte SHA-1 for
json / wav, decoded RGBA SHA-1 for png, so a different zlib or Pillow does not matter). Only a full match is moved into
<data>\mods\ots\gore, so a disc that would give different gore is never half used.
Checked 2026-11-01: Redump "Resident Evil 2 - Dual Shock Ver. (USA) (Disc 1)" (track 1 SHA-1 62f53cd9...) and the Team
Raccoon v2.0 patch of it give all 311 files equal (233 before the fire bank 5 was added, 309 before the zombie animations re2anim.*, both 2026-11-01); the original "Resident Evil 2 (USA) (Disc 1)" (SLUS-00421) has another
TEX.TIM, ENEMSE.VBS and CDEMD0.EMS and no EMS table at 0x8009ADF4, so it is refused at the boot check.
  exit 0  written (or already there and equal)
  --manifest <gore folder>  writes re2gore_outputs.json from a checked set (the workspace's ots/web/mods/ots/gore)
  exit 3  not usable (wrong disc / different files): nothing written, the reason on stderr and in <data>\re2\result.txt
re2swaps also needs the imported Gun Survivor models (<data>\models) and web\mods\ots\facev.json (GS_FACEV overrides).
"""
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SEC = 2352
FILES = {"exe": "SLUS_007.48", "esp": "COMMON/DATA/CORE00.ESP", "tim": "COMMON/DATA/TEX.TIM",
         "vbs": "COMMON/SOUND/ENEMSE.VBS", "ems": "PL0/PLD/CDEMD0.EMS", "rdt": "PL0/RDT/ROOM1000.RDT"}
BOOT = b"SLUS_007.48"


class Unusable(Exception):
    pass


def tools_dir():
    """staged: pipeline\\re2gore (stage_pipeline.py); in the workspace: the two source folders"""
    st = os.path.join(HERE, "..", "re2gore")
    if os.path.isdir(st):
        return {n: os.path.join(st, n) for n in os.listdir(st)}
    app = os.path.dirname(HERE)
    t = {n: os.path.join(app, "ots", "tools", n) for n in
         ("re2_esp_export.py", "re2_enemse_export.py", "re2_stump_export.py", "re2_ems_dump.py", "re2_swapmesh_export.py",
          "re2_anim_export.py")}
    t["re2_espvm_export.py"] = os.path.join(app, "research", "re2gore", "tools", "re2_espvm_export.py")
    return t


class Iso:
    def __init__(self, path):
        self.f = open(path, "rb")
        pvd = self.sector(16)
        if pvd[1:6] != b"CD001":
            raise Unusable("not a PlayStation data track (no ISO9660 volume at sector 16)")
        self.root = struct.unpack_from("<I", pvd, 156 + 2)[0], struct.unpack_from("<I", pvd, 156 + 10)[0]

    def sector(self, lba):
        self.f.seek(lba * SEC + 24)
        return self.f.read(2048)

    def read_extent(self, lba, size):
        b = b"".join(self.sector(lba + i) for i in range((size + 2047) // 2048))
        return b[:size]

    def find(self, rel):
        lba, size = self.root
        parts = rel.upper().split("/")
        for k, want in enumerate(parts):
            data, o, hit = self.read_extent(lba, size), 0, None
            while o < size:
                ln = data[o]
                if ln == 0:
                    o = (o // 2048 + 1) * 2048
                    continue
                name = data[o + 33:o + 33 + data[o + 32]].split(b";")[0].decode("ascii", "replace").upper()
                if name == want:
                    hit = struct.unpack_from("<I", data, o + 2)[0], struct.unpack_from("<I", data, o + 10)[0], data[o + 25]
                    break
                o += ln
            if not hit:
                return None
            lba, size, flags = hit
            if (k < len(parts) - 1) != bool(flags & 2):
                return None
        return lba, size

    def read(self, rel):
        e = self.find(rel)
        if not e:
            raise Unusable("the disc has no %s" % rel)
        return self.read_extent(*e)


def png_rgba_sha1(path):
    from PIL import Image
    im = Image.open(path).convert("RGBA")
    return hashlib.sha1(b"%dx%d:" % im.size + im.tobytes()).hexdigest()


def digest(path):
    if path.lower().endswith(".png"):
        return "rgba:" + png_rgba_sha1(path)
    return hashlib.sha1(open(path, "rb").read()).hexdigest()


def tree(d):
    out = {}
    for r, _, fs in os.walk(d):
        for x in fs:
            p = os.path.join(r, x)
            out[os.path.relpath(p, d).replace(os.sep, "/")] = p
    return out


def run(tool, args, env=None):
    e = dict(os.environ)
    e.update(env or {})
    r = subprocess.run([sys.executable, "-E", "-s", tool] + args, env=e, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    tail = r.stdout.decode("utf-8", "replace").strip().splitlines()[-3:]
    print("  %s: exit %d %s" % (os.path.basename(tool), r.returncode, " | ".join(tail)[:300]))
    if r.returncode:
        raise Unusable("%s failed on this disc's files (exit %d)" % (os.path.basename(tool), r.returncode))


def make(disc, data, work):
    iso = Iso(disc)
    cnf = iso.read("SYSTEM.CNF")
    if BOOT not in cnf.upper():
        line = next((l.strip() for l in cnf.splitlines() if l.upper().startswith(b"BOOT")), b"no BOOT line")
        raise Unusable("this disc's SYSTEM.CNF says %s; the gore files come from Resident Evil 2 Dual Shock Ver. (USA) "
                       "disc 1, Leon, SLUS-00748 (the 1998 release SLUS-00421 has other zombie files)" % line.decode("ascii", "replace"))
    src = os.path.join(work, "disc")
    for rel in FILES.values():
        b = iso.read(rel)
        p = os.path.join(src, *rel.split("/"))
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "wb") as f:
            f.write(b)
        print("  read %s (%d bytes, sha1 %s)" % (rel, len(b), hashlib.sha1(b).hexdigest()))
    P = lambda k: os.path.join(src, *FILES[k].split("/"))
    T = tools_dir()
    out, ems = os.path.join(work, "gore"), os.path.join(work, "ems")
    os.makedirs(out, exist_ok=True)
    run(T["re2_esp_export.py"], [P("esp"), P("tim"), out])
    run(T["re2_espvm_export.py"], [P("esp"), P("tim"), P("rdt"), os.path.join(out, "esp")])
    run(T["re2_enemse_export.py"], [P("vbs"), "0x20", out, "2,7,9,0xb,0xc,0xd,0x1c=sndc_b"], {"RE2_EXE": P("exe")})
    run(T["re2_ems_dump.py"], [src, ems])
    run(T["re2_stump_export.py"], [os.path.join(ems, "em10_e3.bin"), os.path.join(ems, "em10_e2.bin"), out,
                                   os.path.join(work, "stump_preview.png")])
    facev = os.environ.get("GS_FACEV") or os.path.join(data, "..", "web", "mods", "ots", "facev.json")
    run(T["re2_swapmesh_export.py"], [ems, os.path.join(data, "models"), out], {"GS_FACEV": facev})
    # RE2 zombie animations (option "RE2 zombie animations"): em10 bank 1 retargeted onto OBJ_00 -> re2anim.json + .bin
    run(T["re2_anim_export.py"], [os.path.join(ems, "em10_e3.bin"), os.path.join(data, "models"), out])
    return out


def check(out, want):
    got = tree(out)
    extra = sorted(set(got) - set(want))
    missing = sorted(set(want) - set(got))
    bad = sorted(r for r in want if r in got and digest(got[r]) != want[r])
    for r in extra:   # outputs the shipped set does not have (e.g. an export's extra tones): not used, dropped
        os.remove(got[r])
    if missing or bad:
        raise Unusable("%d of the %d gore files differ from the checked set (%s%s)" % (
            len(missing) + len(bad), len(want), ", ".join((missing + bad)[:6]), ", ..." if len(missing) + len(bad) > 6 else ""))
    return len(want), len(extra)


def manifest(gore, outp):
    """--manifest <checked gore folder>: write re2gore_outputs.json from a known good set (re2parts.*: not used)"""
    files = {r: digest(p) for r, p in sorted(tree(gore).items()) if not r.startswith("re2parts.")}
    with open(outp + ".tmp", "w", encoding="utf-8", newline="\n") as f:
        json.dump({"note": "gs_re2gore.py --manifest: the gore files as checked in the game (png = decoded RGBA)",
                   "files": files}, f, indent=0)
    os.replace(outp + ".tmp", outp)
    print(len(files), "files ->", outp)


def main():
    a = sys.argv[1:]
    if a and a[0] == "--manifest":
        return manifest(a[1], os.path.join(HERE, "re2gore_outputs.json"))
    keep = None
    if "--keep" in a:
        keep = a[a.index("--keep") + 1]
        del a[a.index("--keep"):a.index("--keep") + 2]
    disc, data = a
    data = os.path.abspath(data)
    want = json.load(open(os.path.join(HERE, "re2gore_outputs.json"), encoding="utf-8"))["files"]
    rd = os.path.join(data, "re2")
    os.makedirs(rd, exist_ok=True)
    work = keep or os.path.join(rd, "work")
    shutil.rmtree(work, ignore_errors=True)
    dst = os.path.join(data, "mods", "ots", "gore")
    try:
        if not os.path.isfile(disc):
            raise Unusable("the RE2 disc image is not there any more: %s" % disc)
        out = make(disc, data, work)
        n, x = check(out, want)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if os.path.isdir(dst):
            shutil.rmtree(dst)
        shutil.move(out, dst)
        msg = "ok: %d gore files from %s (%d extra outputs dropped)" % (n, os.path.basename(disc), x)
        code = 0
    except Unusable as e:
        msg, code = "not used: %s" % e, 3
    if not keep:
        shutil.rmtree(work, ignore_errors=True)
    with open(os.path.join(rd, "result.txt.tmp"), "w", encoding="utf-8") as f:
        f.write(msg + "\n")
    os.replace(os.path.join(rd, "result.txt.tmp"), os.path.join(rd, "result.txt"))
    print(msg, file=sys.stderr if code else sys.stdout)
    sys.exit(code)


if __name__ == "__main__":
    main()
