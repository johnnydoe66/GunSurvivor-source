r"""The English reader pages from the player's JP disc (full build): models\conffile_en.bin/.json and, with --hd,
conffile_hd.bin/.json + conffile_hd_text.json (gvmworker.js docLoad / docHD).

  python -E -s gs_docs_en.py [--hd]          (cwd: pipeline\re-tyrant, GS_DISC_DIR = the extracted JP disc)

tools/docs_en/build.py draws our translation (docs/documents_en.json) onto the reader's pages and takes each record's
picture (icon TIM) and page format from the EU disc's CONFFILE (viewer/models/conffile_eu.bin, records at the EU sector
list). The JP disc has the same pictures and page formats (checked 2026-10-25: all 39 records, icon TIMs and page
TIM headers/palettes identical), only at other sectors: the JP pause module (STAGPROG record 20, loaded at 0x800C0AB8)
holds the 40 record starts at 0x800CBA98. So build.py runs unchanged except for its two source lines, which are pointed
at the JP CONFFILE and the JP starts. Doc 6's INVALID stamp page (build.py STAMP, jp_doc6_stamp.tim) is the JP record 6's
section 4, written next to build.py first. Letters: DOCGLYPHS=eu (canon.pkl, cut from the EU pages), not canon_font.pkl
(a raster of SimSun, a Microsoft font) - set by the import step.
"""
import os
import re
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DOCS = os.path.join(HERE, "tools", "docs_en")
sys.path[:0] = [HERE, DOCS]
import objdat      # noqa: E402  (GS_DISC_DIR)
import map_names   # noqa: E402
import conf        # noqa: E402

tb = open(objdat.disc("TEST.BIN"), "rb").read()
mod = map_names.pause_module(tb)
B = map_names.PAUSE_BASE
starts = list(struct.unpack_from("<40I", mod, 0x800CBA98 - B))
assert starts[0] == 0 and all(a < b for a, b in zip(starts, starts[1:])), starts
jp = open(objdat.disc("CONFFILE.BIN"), "rb").read()
assert len(jp) >= starts[-1] * 2048, (len(jp), starts[-1])

stamp = conf.rec_parse(jp, starts[6] * 2048)[4]
assert stamp["bpp"] == 4 and (stamp["w"], stamp["h"]) == (256, 224), "doc 6 stamp page not where expected"
p = os.path.join(DOCS, "jp_doc6_stamp.tim")
with open(p + ".tmp", "wb") as f:
    f.write(conf.tim_build(stamp))
os.replace(p + ".tmp", p)
assert conf.tim_parse(open(p, "rb").read()) == stamp

if "--beta" in sys.argv:
    # [DEMO] step, after gs_demo74.py: the 'beta documents' option in English (user 2026-11-29 "Translate demo pages"):
    # the demo's pages (models\demo\conffile_beta, made from the player's demo disc) with docs/documents_beta_en.json
    # (our English of the demo pages; tools/docs_en/beta_pages) -> models\demo\conffile_beta_en. No demo import: nothing.
    sys.argv.remove("--beta")
    beta = os.path.join(HERE, "viewer", "models", "demo", "conffile_beta")
    if not (os.path.isfile(beta + ".bin") and os.path.isfile(beta + ".json")):
        print("no models\\demo\\conffile_beta (the demo import did not make the beta documents): no English beta pages")
        sys.exit(0)
    os.environ["BETA"] = beta
    os.environ["NAME"] = "demo/conffile_beta_en"
    sys.argv[1:] = [os.path.join(HERE, "docs", "documents_beta_en.json")]
if "--hd" in sys.argv:
    os.environ["HD"] = "1"
    sys.argv.remove("--hd")      # build.py takes argv[1] as its documents file
src_path = os.path.join(DOCS, "build.py")
s = open(src_path, encoding="utf-8").read()
s, n1 = re.subn(r"(?m)^EUB = open\(.*$", "EUB = GS_JP_CONFFILE", s)
s, n2 = re.subn(r"(?m)^EU = \[[^\]]*\]", "EU = GS_JP_STARTS", s)
assert n1 == 1 and n2 == 1, (n1, n2)
g = {"__name__": "__main__", "__file__": src_path, "GS_JP_CONFFILE": jp, "GS_JP_STARTS": [420 + x for x in starts]}
exec(compile(s, src_path, "exec"), g)
