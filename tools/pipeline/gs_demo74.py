r"""Beta content "beta crash site (7/4)": the demo disc's own 7/4 room, made from the player's own demo disc (the optional
"[DEMO] " import).

  python -E -s gs_demo74.py <demo disc .bin> <data folder> [--keep <work folder>]

The disc: "Rescue Shot Bubibo & Biohazard - Gun Survivor - GunCon Taiou Shooting Taikenban (Japan)" (SLPM-80522; the
Gun Survivor part is the GB\ folder). Read straight from the image (ISO9660, MODE2/2352, 2048 user bytes at +24):
SYSTEM.CNF (boot line SLPM_805.22) and GB/B/STGBG7.BIN (520 sectors), whose room 4 = sectors 0x199..0x207 (111) is the
crash site with the beta helicopter (re-demo notes/VIEWER.md "The demo's own crash site 7/4").
Writes, only when every checked file matches the set tested in the game (demo74_outputs.json):
  <data>\models\demo\STGBG7_4.bin             the 111 sectors the game reads in place of retail's room (gvmworker.js B74)
  <data>\models\ROOM_7_DEMO_199.json / .bin  the viewer model of it (re-tyrant locations.export_group, read-only, with only
                                             B/STGBG7.BIN taken from the demo disc - every other file is the JP disc's)
  <data>\models\ROOM_7_DEMO_199.events.json  retail 7/4's (the room record stays retail) + "demo_disc": true (room lists skip it)
  <data>\models\ROOM_7_DEMO_199.fx.json/.png retail 7/4's effect sprites (the fires are retail STAGPROG's)
  <data>\models\demo\ROOMENV_BLAY.bin         "beta enemy layouts": retail ROOMENV.DAT with the demo's spawn list 1 in
                                             55 rooms (gs_betalayout.py; the demo's GB/TEST.BIN + GB/ROOMENV.DAT, the JP
                                             disc's TEST.BIN + ROOMENV.DAT from GS_DISC_DIR; gvmworker.js BL)
  <data>\models\demo\conffile_beta.bin/.json "beta documents": the demo's CONFFILE records 1-12 as retail documents 0-11
                                             (gs_betafiles.py docs; demo GB/CONFFILE.BIN + both module-20 tables, the JP
                                             disc's CONFFILE.BIN + TEST.BIN + STAGPROG.BIN from GS_DISC_DIR)
  <data>\models\demo\maptim_beta.bin/.json   "beta pause map": the demo's MAPTIM.BIN whole + {starts, swap} (gs_betafiles.py
                                             maps; both module-20 map tables, the JP disc's B\MAPTIM.BIN from GS_DISC_DIR)
  <data>\models\demo\bigtim_beta.bin/.json   "beta item pictures": the demo's BIGTIM.BIN whole + {starts, swap, nodesc}
                                             (gs_betafiles.py items; the JP disc's B\BIGTIM.BIN from GS_DISC_DIR)
  <data>\models\demo\stgbg<0|7|8|9>_beta.bin/.json  "beta room backgrounds": the demo's STGBG file whole + {starts, swap,
                                             models, retail, sig} (gs_betafiles.py rooms; the JP disc's B\STGBGn.BIN)
  <data>\models\demo\tittim_beta.bin/.json   "beta title screen": TITTIM pack 1 = retail entries + the demo's (C) 1999
                                             copyright rows and logo (gs_betafiles.py title; the JP disc's TITLE.BIN and
                                             TITTIM.BIN)
  <data>\models\demo\noise_beta.bin/.json    "beta music and voices": demo NOISE.BIN banks at retail bank numbers +
                                             {starts, swap, three} (gs_betafiles.py sounds; the JP disc's NOISE.BIN and
                                             SLPS_025.53 for the retail table)
  <data>\models\ROOM_<s>_DEMO_<sector>.*    their 15 viewer models (exported as the crash site's) + the retail room's
                                             events / effects (not hash-checked, like ROOM_7_DEMO_199's)
  <data>\models\demo\BIO_trailer.mp4         "Extras: beta trailer": STR/BIO.STR (raw sectors SHA-1 checked) decoded with
                                             ffmpeg psxstr + adpcm_xa to H.264/AAC (gs_betafiles.py trailer)
The events and effect files are copied from this import's own ROOM_7_1A9 files (the JP disc's), so they are not hash-checked.
  exit 0  written (or already there and equal)
  exit 3  not usable (wrong disc / different files): nothing written, the reason on stderr and in <data>\demo\result.txt
  --manifest <models folder>  writes demo74_outputs.json from a checked set (re-tyrant\viewer\models)
"""
import hashlib
import json
import os
import shutil
import struct
import sys

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from gs_re2gore import Iso, Unusable  # noqa: E402

BOOT = b"SLPM_805.22"
STGBG7 = "GB/B/STGBG7.BIN"
ROOM_SEC, ROOM_N = 0x199, 111
MODEL = "ROOM_7_DEMO_199"
# gs_betafiles.py: beta documents + the trailer (2026-11-02)
BETAFILES = ["demo/conffile_beta.bin", "demo/conffile_beta.json", "demo/BIO_trailer.mp4",
             "demo/maptim_beta.bin", "demo/maptim_beta.json",    # + the beta pause map (gs_betafiles.py maps)
             "demo/bigtim_beta.bin", "demo/bigtim_beta.json",   # + the beta item pictures (gs_betafiles.py items)
             ] + ["demo/stgbg%d_beta.%s" % (st, x) for st in (0, 7, 8, 9) for x in ("bin", "json")]   # + beta room backgrounds
BETAFILES += ["demo/noise_beta.bin", "demo/noise_beta.json"]   # + beta music and voices (gs_betafiles.py sounds)
BETAFILES += ["demo/tittim_beta.bin", "demo/tittim_beta.json"]   # + beta title screen (gs_betafiles.py title)
# beta room backgrounds (gs_betafiles.py rooms): the demo rooms the game may load in place of retail's, and their viewer
# models (exported here like ROOM_7_DEMO_199; events / effects = the retail room's, made per import)
DEMO_ROOMS = ["ROOM_0_DEMO_000", "ROOM_0_DEMO_03C", "ROOM_0_DEMO_0AE", "ROOM_0_DEMO_10B", "ROOM_0_DEMO_16E",
              "ROOM_7_DEMO_066", "ROOM_7_DEMO_0D3", "ROOM_7_DEMO_11B",
              "ROOM_8_DEMO_000", "ROOM_8_DEMO_057", "ROOM_8_DEMO_0CA", "ROOM_8_DEMO_12F",
              "ROOM_9_DEMO_000", "ROOM_9_DEMO_096", "ROOM_9_DEMO_0C1"]
BETAFILES += [m + x for m in DEMO_ROOMS for x in (".json", ".bin")]
CHECKED = ["demo/STGBG7_4.bin", MODEL + ".json", MODEL + ".bin", "demo/ROOMENV_BLAY.bin", "demo/STGBG9_10.bin"] + BETAFILES
# the theatre slideshow: demo STGBG9 room 10 (8 TIMs, 4bpp 256x256 -> VRAM 768,0), option betaTheater
STGBG9, TH_SEC, TH_N = "GB/B/STGBG9.BIN", 289, 129   # sectors 289-417, the end of the file
# the exporters: staged beside this file (pipeline\re-tyrant), or the workspace's re-tyrant
TY = HERE if os.path.isfile(os.path.join(HERE, "locations.py")) else os.path.join(HERE, "..", "..", "re-tyrant")


def sha1(p):
    return hashlib.sha1(open(p, "rb").read()).hexdigest()


def export(stgbg, out, want=None):
    """room models, with re-tyrant's exporter: B/STGBG* from the work folder (the demo's), the rest JP. want = [(stage,
    sector hex, model, source text)]; default the beta 7/4 crash site"""
    want = want or [("7", "199", MODEL, "demo disc STGBG7.BIN entry sector 0x199 (beta 7/4, the crash site)")]
    sys.path.insert(0, TY)
    cwd = os.getcwd()
    os.chdir(TY)
    try:
        import objdat
        disc = objdat.disc
        objdat.disc = lambda name: os.path.join(stgbg, *name.replace("\\", "/").split("/")) if name.replace("\\", "/").startswith("B/STGBG") else disc(name)
        import export_all as X
        import locations as L
        X.OUT = L.OUT = out
        R = L.rooms()
        for stg, sct, model, src in want:
            ents = R.get((stg, sct))
            if not ents:
                raise Unusable("the demo STGBG%s.BIN has no room entry at sector 0x%s" % (stg, sct))
            r = L.export_group(model, "rooms, demo disc", "%s, %d sections" % (src, len(ents)), [(ents[0], L.room_geom(ents))])
            print("  exported", json.dumps(r))
    finally:
        objdat.disc = disc
        os.chdir(cwd)


def make(disc, data, work):
    iso = Iso(disc)
    cnf = iso.read("SYSTEM.CNF")
    if BOOT not in cnf.upper():
        line = next((l.strip() for l in cnf.splitlines() if l.upper().startswith(b"BOOT")), b"no BOOT line")
        raise Unusable("this disc's SYSTEM.CNF says %s; the beta crash site comes from the Gun Survivor demo disc "
                       "(Rescue Shot Bubibo & Biohazard Gun Survivor GunCon Taikenban, Japan, SLPM-80522)" % line.decode("ascii", "replace"))
    b = iso.read(STGBG7)
    print("  read %s (%d bytes, sha1 %s)" % (STGBG7, len(b), hashlib.sha1(b).hexdigest()))
    if len(b) < (ROOM_SEC + ROOM_N) * 2048:
        raise Unusable("%s is %d bytes, too short for the crash site (sector 0x199 + 111)" % (STGBG7, len(b)))
    out = os.path.join(work, "models")
    os.makedirs(os.path.join(out, "demo"), exist_ok=True)
    with open(os.path.join(out, "demo", "STGBG7_4.bin"), "wb") as f:
        f.write(b[ROOM_SEC * 2048:(ROOM_SEC + ROOM_N) * 2048])
    stgbg = os.path.join(work, "disc")
    os.makedirs(os.path.join(stgbg, "B"), exist_ok=True)
    with open(os.path.join(stgbg, "B", "STGBG7.BIN"), "wb") as f:
        f.write(b)
    export(stgbg, out)
    # beta enemy layouts: the retail records with the demo's placements (the JP disc's extracted files, GS_DISC_DIR)
    import gs_betalayout
    jp = os.environ.get("GS_DISC_DIR") or os.path.join(TY, "..", "re-recomp", "jp")
    if not all(os.path.isfile(os.path.join(jp, n)) for n in ("TEST.BIN", "ROOMENV.DAT")):
        raise Unusable("no JP disc TEST.BIN / ROOMENV.DAT in %s (GS_DISC_DIR) for the beta enemy layouts" % jp)
    r_test, r_env = gs_betalayout.read_pair(jp, False)
    d_test, d_env = iso.read("GB/TEST.BIN"), iso.read("GB/ROOMENV.DAT")
    try:
        bl, rep = gs_betalayout.build(r_test, r_env, d_test, d_env)
    except (gs_betalayout.Unusable, struct.error, IndexError, ValueError) as e:
        raise Unusable("beta enemy layouts: %s" % e)
    with open(os.path.join(out, "demo", "ROOMENV_BLAY.bin"), "wb") as f:
        f.write(bl)
    print("  beta enemy layouts: %d rooms with the demo's enemies" % sum(1 for v in rep.values() if not v.startswith("kept")))
    b9 = iso.read(STGBG9)
    if len(b9) < (TH_SEC + TH_N) * 2048:
        raise Unusable("%s is %d bytes, too short for the theatre pictures (sector 289 + 129)" % (STGBG9, len(b9)))
    with open(os.path.join(out, "demo", "STGBG9_10.bin"), "wb") as f:
        f.write(b9[TH_SEC * 2048:(TH_SEC + TH_N) * 2048])
    # beta documents + the trailer (gs_betafiles.py): the JP disc's CONFFILE.BIN / TEST.BIN / STAGPROG.BIN as well
    import gs_betafiles
    if not all(os.path.isfile(os.path.join(jp, n)) for n in ("CONFFILE.BIN", "STAGPROG.BIN", os.path.join("B", "MAPTIM.BIN"), os.path.join("B", "BIGTIM.BIN"), "NOISE.BIN", "SLPS_025.53", "TITLE.BIN", "TITTIM.BIN")):
        raise Unusable("no JP disc CONFFILE.BIN / STAGPROG.BIN / B/MAPTIM.BIN / B/BIGTIM.BIN / NOISE.BIN / SLPS_025.53 / TITLE.BIN / TITTIM.BIN in %s (GS_DISC_DIR) for the beta documents / map / items / sounds / title" % jp)
    try:
        made = gs_betafiles.build_all(iso, jp)
    except (struct.error, IndexError, ValueError, OSError) as e:
        raise Unusable("beta documents / trailer / map / items: %s" % e)
    for rel, data in made.items():
        with open(os.path.join(out, *rel.split("/")), "wb") as f:
            f.write(data)
    print("  beta documents + trailer + map + items + rooms + sounds + title: %s" % ", ".join("%s %d bytes" % (r, len(d)) for r, d in made.items()))
    # the beta room backgrounds' viewer models: every demo STGBG file the rooms come from, the rest JP
    want, pairs = [], []
    for st in (0, 7, 8, 9):
        j = json.loads(made["demo/stgbg%d_beta.json" % st])
        with open(os.path.join(stgbg, "B", "STGBG%d.BIN" % st), "wb") as f:
            f.write(iso.read("GB/B/STGBG%d.BIN" % st))
        for i in j["swap"]:
            m = j["models"][str(i)]
            want.append((str(st), m[-3:], m, "demo disc STGBG%d.BIN entry sector 0x%s (beta room background, retail %s)" % (st, m[-3:], j["retail"][str(i)])))
            pairs.append((m, j["retail"][str(i)]))
    if sorted(m for m, _ in pairs) != sorted(DEMO_ROOMS):
        raise Unusable("the demo rooms are not the tested set (%s)" % ", ".join(m for m, _ in pairs))
    export(stgbg, out, want)
    with open(os.path.join(work, "rooms.json"), "w", encoding="utf-8") as f:
        json.dump(pairs, f)
    return out


def check(out, want):
    bad = [r for r in CHECKED if not os.path.isfile(os.path.join(out, r)) or sha1(os.path.join(out, r)) != want[r]]
    if bad:
        raise Unusable("%d of the %d files differ from the checked set (%s)" % (len(bad), len(CHECKED), ", ".join(bad)))


def retail_copies(out, models, pairs=()):
    """events + effect sprites: retail 7/4's from this import (the record and the stage code stay retail), and the
    same for every beta room background (pairs: [(demo model, retail model)])"""
    for model, rm, note in [(MODEL, "ROOM_7_1A9", "beta 7/4 (gs_demo74.py): retail 7/4's record runs on the demo room")] + \
            [(m, r, "beta room background (gs_demo74.py): %s's record runs on the demo room" % r) for m, r in pairs]:
        src = os.path.join(models, rm + ".events.json")
        if not os.path.isfile(src):
            raise Unusable("the import has no models\\%s.events.json yet (run after the room events step)" % rm)
        ev = json.load(open(src, encoding="utf-8"))
        # demo_disc: the room lists (gs_rooms.py, serve.py) skip this file, so the room keeps its retail model there
        ev = dict(ev, id=model, demo_disc=True, note=note)
        with open(os.path.join(out, model + ".events.json"), "w", encoding="utf-8", newline="\n") as f:
            json.dump(ev, f, separators=(",", ":"))
        for ext in (".fx.json", ".fx.png"):
            p = os.path.join(models, rm + ext)
            if not os.path.isfile(p):
                continue
            if ext == ".fx.json":
                fx = json.load(open(p, encoding="utf-8"))
                fx = dict(fx, id=model, atlas=model + ".fx.png")
                with open(os.path.join(out, model + ext), "w", encoding="utf-8", newline="\n") as f:
                    json.dump(fx, f, separators=(",", ":"))
            else:
                shutil.copyfile(p, os.path.join(out, model + ext))


def manifest(models, outp):
    files = {r: sha1(os.path.join(models, r)) for r in CHECKED}
    with open(outp + ".tmp", "w", encoding="utf-8", newline="\n") as f:
        json.dump({"note": "gs_demo74.py --manifest: the beta 7/4 + beta enemy layout + theatre slideshow + beta documents + trailer + pause map + item pictures + room backgrounds + music and voices + title files as checked in the game", "files": files}, f, indent=0)
    os.replace(outp + ".tmp", outp)
    print(len(files), "files ->", outp)


def main():
    a = sys.argv[1:]
    if a and a[0] == "--manifest":
        return manifest(a[1], os.path.join(HERE, "demo74_outputs.json"))
    keep = None
    if "--keep" in a:
        keep = a[a.index("--keep") + 1]
        del a[a.index("--keep"):a.index("--keep") + 2]
    disc, data = a
    data = os.path.abspath(data)
    want = json.load(open(os.path.join(HERE, "demo74_outputs.json"), encoding="utf-8"))["files"]
    rd = os.path.join(data, "demo")
    os.makedirs(rd, exist_ok=True)
    work = keep or os.path.join(rd, "work")
    shutil.rmtree(work, ignore_errors=True)
    models = os.path.join(data, "models")
    try:
        if not os.path.isfile(disc):
            raise Unusable("the demo disc image is not there any more: %s" % disc)
        out = make(disc, data, work)
        check(out, want)
        retail_copies(out, models, json.load(open(os.path.join(work, "rooms.json"), encoding="utf-8")))
        os.makedirs(os.path.join(models, "demo"), exist_ok=True)
        for r in sorted(os.listdir(out)) + ["demo/STGBG7_4.bin", "demo/ROOMENV_BLAY.bin", "demo/STGBG9_10.bin"] + BETAFILES:
            p = os.path.join(out, *r.split("/"))
            if os.path.isfile(p):
                os.replace(p, os.path.join(models, *r.split("/")))
        msg, code = "ok: beta crash site 7/4 + beta enemy layouts + theatre slideshow + beta documents + beta trailer + beta pause map + beta item pictures + beta room backgrounds + beta music and voices + beta title screen from %s (%d checked files + events/effects)" % (os.path.basename(disc), len(CHECKED)), 0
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
