r"""Assemble a shippable Gun Survivor folder: dist\GunSurvivor-<yyyymmdd-hhmm>\

  python -I make_dist.py [--python <already staged python folder>]

  Gun Survivor.exe   app\ (build it first: app\build.sh)
  web\               build\stage_web.py output + the app's own files (OWN, below)
  import\            steps.txt
  pipeline\          build\stage_pipeline.py (scripts only)
  python\            build\stage_python.py (or a copy of an already staged one)
  runtime\recomp\    the psxrecomp build with GS_BOOTSTATE (GunSurvivor-PC\build2), run once by the import
No game data: the OWN files are the user's own work or numbers measured off the running game (translations, subtitle
timings, remade cutscenes, photos, gain tables, the scenario's door order). Everything else is made on the player's
machine from their disc.
"""
import os
import re
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.dirname(HERE)
ROOT = os.path.dirname(APP)
VIEWER = os.path.join(ROOT, "re-tyrant", "viewer")
RECOMP = os.path.join(ROOT, "GunSurvivor-PC", "build2")
# --personal (the user's own copy, never shared): files made in the workspace from the user's discs that the import
# cannot make (the English/HD reader pages, the menu fonts, ...). Copied into web\, which the server reads before data\.
PERSONAL = ["models/conffile_en.bin", "models/conffile_en.json", "models/conffile_hd.bin", "models/conffile_hd.json",
            "models/conffile_hd_text.json", "models/conffile_eu.bin", "models/conffile_eu.json", "models/fonts",
            "models/msg_eu.json", "models/font_eu.png", "models/font.png", "models/font.json", "models/win12.json",
            "models/stream_areas.json", "models/thumbs", "menu_thumbs", "fmv/CAPCOM_STILL.png"]
# fonts the page draws with that Windows may not have (MS Mincho: the EU pages' face, used by the HD reader / HD menu);
# personal build only, Microsoft's fonts are not redistributable. Looked up in the user's and the system's font folders.
PERSONAL_FONTS = ["MSMINCHO.TTF"]
FONT_DIRS = [os.path.join(os.environ.get("LOCALAPPDATA", ""), "Microsoft", "Windows", "Fonts"),
             os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts")]
RECOMP_FILES = ["GunSurvivor_Recompiled.exe", "zlib1.dll", "assets", "bios"]   # zlib1 = its only non-Windows DLL (ldd)
# the rest as GunSurvivor-PC\package.sh assembles it: ini files from the recomp's release build, game.toml from source
RSRC = os.path.join(ROOT, "re-recomp", "GunSurvivorRecomp")
LICENSES = {"psxrecomp-LICENSE.txt": os.path.join(RSRC, "psxrecomp", "LICENSE"),
            "OpenBIOS-LICENSE.txt": os.path.join(RECOMP, "bios", "OpenBIOS.LICENSE"),
            "recomp-ui-LICENSE.txt": os.path.join(RSRC, "recomp-ui", "LICENSE"),
            "imgui-LICENSE.txt": os.path.join(RSRC, "recomp-ui", "src", "third_party", "imgui", "LICENSE.txt")}
OWN = ["models/msg_en.json", "fmv/subs.json", "cutscenes/remake", "flame.png", "flame.jpg", "puddles",
       "audio/room_gain.json", "audio/sfx_gain.json", "audio/xa_gain.json", "models/music.json", "models/scenario.json",
       "models/states_index.json", "models/enemy_sounds.json", "models/enemprog_parts.json"]


def copy(src, dst):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    if os.path.isdir(src):
        shutil.copytree(src, dst, ignore=shutil.ignore_patterns("*.tmp", "__pycache__"))
    else:
        shutil.copy2(src, dst)


def run(*args):
    subprocess.run([sys.executable, "-I"] + list(args), check=True)


# --full (user decision 2026-10-25): every personal + shareable feature (VR, over-the-shoulder with gore / knockback /
# decals / grab reactions, Leon's RE2 clips, the RE2 beta crawl clips, English reader pages, fonts, Capcom still) on the
# JP disc ALONE. Rules: nothing from the Gun Survivor discs ships - the import makes it (new steps below); pieces of
# other games (RE2 / RE2 beta) and the EU bitmap fonts ship as mod files, each listed in SHIPPED_CAPCOM_ASSETS.md; no
# Microsoft fonts (Bitter, SIL OFL, stands in for MS Mincho when Windows has none: web/app.js). One EU disc step only
# (2026-11-01, subtitles fix): "[EU] movies without burned-in text" makes data\fmv_eu at import when the player adds the
# EU disc (the launcher offers it because of that step, with the movies-only wording since the full steps have no
# "[no EU] " step); without it the JP movies keep their burned-in text. fmv_eu is never shipped (stage_web copies code
# only; the guard below refuses any .mp4).
FULL_EU_STEPS = ("[EU] movies without burned-in text ",)
# GSCaps*.ttf are NOT shipped (2026-10-25 provenance audit): traced from the JP menu's own capitals (COMB / SELECT /
# GUN / CONDITION), Gun Survivor graphics, not the EU font; gvmmenu.js draws those capitals from its own sprite rows
# when no GS Caps font loads, so the HD menu keeps them
# mincho_atlas.png/.json: MS Mincho as a picture font, only the glyphs the HD text draws (user 2026-11-02: "do not remove
# MS Mincho from the full build, simply render it as a picture font, it is a part of the game anyway"); the .ttf itself
# stays personal-only (PERSONAL_FONTS)
FULL_SHIP = ["models/font_eu.png", "models/font.png", "models/font.json", "models/fonts/GSText-Sharp.ttf",
             "models/fonts/mincho_atlas.png", "models/fonts/mincho_atlas.json"]
FREE_FONT = (os.path.join(ROOT, "re-tyrant", "fonts_test", "dl", "Bitter[wght].ttf"), "models/fonts/Bitter-wght.ttf")
DOCS_EN = os.path.join(ROOT, "re-tyrant", "tools", "docs_en")
DOCS_EN_DATA = ["glyphs.pkl", "canon.pkl"]   # EU-page glyph cells (canon_font.pkl = a SimSun raster: not shipped)
PY = r'"%ROOT%\python\python.exe" -E -s '
RT_CWD = r"%ROOT%\pipeline\re-tyrant"
JP_ENV = r"GS_DISC_DIR=%ROOT%\pipeline\re-recomp\jp"
FULL_STEPS = [   # label | weight | env | cwd | command (launcher.c run_steps); after the shared steps
    ("Capcom still", 1, "-", RT_CWD, PY + r'gs_capstill.py "%ROOT%\pipeline\re-recomp\jp" "%DATA%"'),
    ("English documents", 2, JP_ENV + ";DOCGLYPHS=eu", RT_CWD, PY + "gs_docs_en.py"),
    ("English documents (HD reader)", 2, JP_ENV + ";DOCGLYPHS=eu", RT_CWD, PY + "gs_docs_en.py --hd"),
    # VR body: Ark's body rebuilt from the player's own EV_01A onto the hands-only rig (vr/body_fit.py numbers)
    ("VR body", 1, "-", RT_CWD, PY + r'gs_vrtex.py body "%ROOT%\pipeline\re-tyrant\gs_templates\ark_hands.glb" '
                                     r'"%ROOT%\pipeline\re-tyrant\gs_templates\ark_body_fit.json" "%DATA%"'),
]
# what each shipped file outside the viewer code is, for SHIPPED_CAPCOM_ASSETS.md (first matching prefix wins). The gore
# files (web/mods/ots/gore: RE2 blood sprites, ESP banks, enemy sounds, stumps, swap meshes) are not shipped since
# 2026-11-01: the optional "[RE2] " import step makes them from the player's RE2 disc (pipeline/gs_re2gore.py)
FULL_ORIGINS = [
    ("web/mods/ots/leon_ots.json", "Resident Evil 2 (PS1, SLUS-00748)", "Leon's PLD animation clips (per-weapon stand / walk / run / aim / fire / reload, hit / grab / bite / death reactions) retargeted to Ark (ots/tools/leon_ots_export.py, leon_react_export.py)"),
    ("web/mods/re2zombie/", "Resident Evil 2 Beta 2 prototype (PS1)", "zombie fall / crawl / bite animation clips retargeted to Gun Survivor zombies (re-tyrant tools/b31/re2_retarget.py)"),
    ("web/mods/vrbody/leon/", "Resident Evil 2 (PS1, SLUS-00748)", "Leon's weapon hold poses (hands on each gun), numbers only (re-tyrant tools/vr/leon)"),
    ("web/models/font_eu.png", "Resident Evil Survivor (EU, SLES-02732)", "the 8x14 message bitmap font, EV_OBJ.DAT @0x75A800 (font_eu.py)"),
    ("web/models/font.png", "Resident Evil Survivor (EU, SLES-02732)", "the menu bitmap font, OPTTIM.BIN @0xD30F0 (font_extract.py)"),
    ("web/models/font.json", "Resident Evil Survivor (EU, SLES-02732)", "glyph table of font.png (font_extract.py)"),
    ("web/models/fonts/GSText", "Resident Evil Survivor (EU, SLES-02732)", "TrueType outlines traced from the EU 8x14 font, font_eu.png (re-tyrant fonts_test/build_ttf.py)"),
    ("pipeline/re-tyrant/tools/docs_en/canon.pkl", "Resident Evil Survivor (EU, SLES-02732)", "document-page letter cells cut from the EU reader pages (tools/docs_en harvest.py / canon.py); the import draws the English pages with them"),
    ("pipeline/re-tyrant/tools/docs_en/glyphs.pkl", "Resident Evil Survivor (EU, SLES-02732)", "document-page letter cells cut from the EU reader pages (tools/docs_en harvest.py / canon.py); the import draws the English pages with them"),
]
FULL_NOTES = """
## Not Capcom data, listed so nothing is hidden

| File | What it is |
|---|---|
| pipeline/re-tyrant/gs_templates/ark_hands.glb | HANDS ONLY (the template the "VR body" import step builds on): the user's Ark rig (Desktop\\\\MODELS\\\\Ark Thompson Rig 2026, tools/vr/fbx_to_glb.py) with its Ark_Body primitive removed (gs_vrtex.py hands: the mesh, its texture and everything only they used); the hands (material Hand_L, texture "New-hand_Base_Male_A_Hand01", not from the game) and the 69-bone skeleton stay. The hand texture's own origin is not recorded: to confirm. |
| web/mods/vrbody/quest_hands/*.glb | WebXR generic hands, @webxr-input-profiles/assets 1.0.20 (MIT) |
| web/mods/vrbody/quest_hands/*_skin.png | the rig's hand texture baked onto those hands (tools/vr/hands/bake_skin.py) |
| web/mods/vrbody/grips/*.json, quest_hands/*.json | fitted numbers (hand poses on the gun) |
| pipeline/re-tyrant/gs_templates/ark_body_fit.json | numbers only: for each of Ark's EV_01A parts the rig bone it rides and a scale / rotation / offset (vr/body_fit.py) |
| web/models/fonts/Bitter-wght.ttf | Bitter (SIL OFL 1.1, licenses/OFL-1.1.txt + licenses/Bitter-NOTICE.txt): stands in for MS Mincho when Windows has none |
| web/models/msg_en.json, pipeline/re-tyrant/docs/documents_en.json | our English translation of the game's Japanese text (fan translation, also in the shareable build) |
| web/fmv/subs.json, web/cutscenes/remake/, web/audio/*_gain.json, web/models/music.json, scenario.json, states_index.json, enemy_sounds.json, enemprog_parts.json, flame.*, puddles/ | own work: subtitle timings, remade cutscene timings, numbers measured off the running game, photos (also in the shareable build) |
| web/*.js | the viewer's code: includes ports of the game's enemy logic (rec*.js / port*.js) and small number tables measured from the game; the RE4 over-the-shoulder camera numbers (re4 cam_qfps g_transOfs / g_readyOfs) are constants in web/ots.js, no RE4 file is shipped |

## Converted at import (made on the player's machine from their JP disc, never shipped)

Every converted Gun Survivor file is written into data\\\\ by the first-run import (import\\\\steps.txt) from the
player's own disc: the models with their texture atlases and animation tables, rooms and room textures, the room-texture
atlases (roomopt, incl. the optional upscaled ones), the HMD cameras / stored poses / restart leads, enemy and event
tables, sounds, voices and music, the movies, the boot state, the records under pipeline\\\\re-decomp\\\\records and the
reader stamp; plus the full build's own steps:

| Step | Script | From the JP disc | Writes |
|---|---|---|---|
| Capcom still | pipeline/re-tyrant/gs_capstill.py | TITTIM.BIN TIM (pixel-identical to the viewer's capture) | the Capcom still in data\\\\ |
| English documents | pipeline/re-tyrant/gs_docs_en.py | CONFFILE.BIN reader pages + our translation, drawn with the EU letter cells | data\\\\models\\\\conffile_en |
| English documents (HD reader) | gs_docs_en.py --hd | the same | data\\\\models\\\\conffile_hd |
| movies without burned-in text (optional: only with the player's Resident Evil Survivor (Europe) disc, SLES-02732, offered at the first start) | pipeline/re-tyrant/gs_movies.py | not the JP disc: the EU disc's story movies (same pictures, sound and length as the JP ones, no burned-in Japanese text) | data\\\\fmv_eu (played under the English subtitles; without it the JP movies from data\\\\fmv play with their text) |
| Resident Evil 2 gore files (optional: only with the player's Resident Evil 2 Dual Shock Ver. (USA) disc 1, SLUS-00748, offered at the first start or with /add-re2) | pipeline/re-tyrant/gs_re2gore.py + pipeline/re2gore/*.py | not the JP disc: SLUS_007.48, CORE00.ESP, TEX.TIM, ENEMSE.VBS, CDEMD0.EMS, ROOM1000.RDT of the RE2 disc; every made file is checked against pipeline/re-tyrant/re2gore_outputs.json (hashes only) and nothing is written unless all 311 match | data\\\\mods\\\\ots\\\\gore: blood sprites, ESP banks, enemy sounds, stump + swap meshes, zombie animations |
| VR body | pipeline/re-tyrant/gs_vrtex.py body | Ark's model EV_01A (13 parts, 702 triangles) and its texture atlas, as imported into data\\\\models | data\\\\mods\\\\vrbody\\\\ark_hands.glb: the hands-only rig + the body, each part placed on its rig bone with the fit numbers |

## Audited 2026-10-25 by provenance (not only by hash) and dropped

| File | Why | In its place |
|---|---|---|
| web/titlepar_data.js (2.3 MB) | the title-parallax layers, cut from the game's title picture (labels + a Depth Anything depth map of it): converted game art, and not reproducible offline at import (the depth model would be a download) | the parallax title is off and its F10 row hidden (web/app.js); the title shows the game's own picture |
| the Ark_Body primitive of web/mods/vrbody/ark_hands.glb | a rip of Ark's in-game mesh (its texture used to be put back at import) | the "VR body" import step rebuilds the body from the player's own EV_01A (pipeline/re-tyrant/gs_templates) |
| web/models/fonts/GSCaps-Sharp.ttf, GSCapsSmall-Sharp.ttf | traced from the JP menu's own capitals | gvmmenu.js draws those capitals from its own sprite rows |

Kept in the viewer code (not files of their own, and in every build incl. the shareable one): gvmmenu.js holds the pixel
rows of the menu words COMB / SELECT / GUN / CONDITION (4- and 6-pixel capitals, about 300 bytes); events.js a 128-entry
arctangent delta table; other code small tables measured from the game (offsets, ids, timings). The remade cutscenes
(web/cutscenes/remake) are keyframe numbers, cameras and subtitles, no geometry or pictures.

## Left out of the full build (in the personal build only)

msg_eu.json (the EU disc's English text), conffile_eu (the EU disc's own reader pages), MS Mincho, win12.json,
stream_areas.json, models/thumbs, menu_thumbs (F10 previews: screenshots of the game), mods/vrbody/guns/ITEM_00.glb (the
user's split handgun: Gun Survivor's pickup model geometry + atlas; the game's own handgun model is used instead).
"""


def full_extras(out):
    web, pipe = os.path.join(out, "web"), os.path.join(out, "pipeline", "re-tyrant")
    for rel in FULL_SHIP:
        copy(os.path.join(VIEWER, *rel.split("/")), os.path.join(web, *rel.split("/")))
    copy(FREE_FONT[0], os.path.join(web, *FREE_FONT[1].split("/")))
    with open(os.path.join(out, "licenses", "Bitter-NOTICE.txt"), "w", encoding="utf-8") as f:
        f.write("web/models/fonts/Bitter-wght.ttf: Bitter, Version 3.021.\nCopyright 2011 The Bitter Project Authors "
                "(https://github.com/solmatas/BitterPro). Bitter is a trademark of Sol Matas.\nLicensed under the SIL Open "
                "Font License, Version 1.1 (OFL-1.1.txt in this folder; https://openfontlicense.org).\n")
    # the OTS locomotion (ots/web/otsloco.js) is CMU mocap: their requested acknowledgement, here and in the README
    with open(os.path.join(out, "licenses", "CMU-mocap-NOTICE.txt"), "w", encoding="utf-8") as f:
        f.write("Over-the-shoulder locomotion clips (web/mods/ots): CMU Graphics Lab Motion Capture Database.\n"
                "The data used in this project was obtained from mocap.cs.cmu.edu.\n"
                "The database was created with funding from NSF EIA-0196217.\n")
    subprocess.check_call([sys.executable, os.path.join(APP, "vr", "apply_vr.py"), web])
    subprocess.check_call([sys.executable, os.path.join(APP, "ots", "apply_ots.py"), web])
    shutil.rmtree(os.path.join(out, "data"), ignore_errors=True)   # apply_ots makes data\saves: the player's data starts empty
    # VR body: the shipped rig is hands only (the Ark_Body primitive is a rip of the game's Ark), the split handgun
    # (game geometry) out: vrbody.js builds the gun from data\models\ITEM_xx at run time; the title parallax data (cut from the game's title picture) out: web/app.js turns it off
    # The hands-only rig + the fit numbers go to pipeline\re-tyrant\gs_templates: the "VR body" import step writes
    # data\mods\vrbody\ark_hands.glb with the body made from the player's EV_01A (no web copy: it would shadow data\)
    vb = os.path.join(web, "mods", "vrbody")
    tpl = os.path.join(pipe, "gs_templates")
    os.makedirs(tpl, exist_ok=True)
    subprocess.check_call([sys.executable, "-I", os.path.join(APP, "pipeline", "gs_vrtex.py"), "hands",
                           os.path.join(vb, "ark_hands.glb"), os.path.join(tpl, "ark_hands.glb")])
    os.remove(os.path.join(vb, "ark_hands.glb"))
    copy(os.path.join(APP, "vr", "ark_body_fit.json"), os.path.join(tpl, "ark_body_fit.json"))
    shutil.rmtree(os.path.join(vb, "guns"))
    os.remove(os.path.join(web, "titlepar_data.js"))
    # the RE2 gore files: made at import from the player's RE2 disc ("[RE2] " step, gs_re2gore.py), not shipped
    shutil.rmtree(os.path.join(web, "mods", "ots", "gore"))
    # the English reader pages' builder (tools/docs_en: *.py + the EU letter cells) and our translation
    for name in os.listdir(DOCS_EN):
        if name.endswith(".py") or name in DOCS_EN_DATA:
            copy(os.path.join(DOCS_EN, name), os.path.join(pipe, "tools", "docs_en", name))
    copy(os.path.join(ROOT, "re-tyrant", "docs", "documents_en.json"), os.path.join(pipe, "docs", "documents_en.json"))
    # steps: the shared ones without the EU disc ([EU]) and without the stand-in fonts ([no EU]: the EU fonts ship), + ours
    src = open(os.path.join(APP, "import", "steps.txt"), encoding="utf-8").read().splitlines()
    keep = [l for l in src if not l.startswith(("[EU] ", "[no EU] ")) or l.startswith(FULL_EU_STEPS)]
    assert sum(l.startswith(FULL_EU_STEPS) for l in keep) == len(FULL_EU_STEPS), "EU movies step missing from steps.txt"
    keep += [" | ".join([a, str(b), c, d, e]) for a, b, c, d, e in FULL_STEPS]
    # gs_compact.py stays last: every step before it (FULL_STEPS' VR body reads EV_01A's atlas) reads raw model files
    keep = [l for l in keep if "gs_compact.py" not in l] + [l for l in keep if "gs_compact.py" in l]
    with open(os.path.join(out, "import", "steps.txt"), "w", encoding="utf-8", newline="\r\n") as f:
        f.write("\n".join(keep) + "\n")
    # README: JP disc, the EU disc only for the textless movies
    rd = open(os.path.join(APP, "README.txt"), encoding="utf-8").read()
    rd, k = re.subn(r"(?s)- Optional: Resident Evil Survivor \(Europe.*?stand-in font\.\n",
                    "- Optional: Resident Evil Survivor (Europe, SLES-02732). With it the story movies play without the\n"
                    "  Japanese text burned into the picture; without it they keep that text under the English subtitles.\n", rd)
    assert k == 1, "README EU paragraph not found"
    rd = rd.replace("Nothing from the game is included in this download. Everything the game shows comes from your disc.",
                    "Nothing from Gun Survivor is included in this download: everything of it comes from your disc.\n"
                    "This full build adds mods that ship pieces of other Capcom games (Resident Evil 2 animations, the RE2\n"
                    "beta crawl clips) and the European release's bitmap fonts; every such file is listed in\n"
                    "SHIPPED_CAPCOM_ASSETS.md.\n"
                    "Optional: Resident Evil 2 Dual Shock Ver. (USA), disc 1 (Leon, SLUS-00748), as a .bin/.cue. The first\n"
                    "start offers it; with it the over-the-shoulder Gore option (F10) gets RE2's blood sprites, enemy sounds\n"
                    "and torn-arm pieces, made from your disc (it is only read). \"Gun Survivor.exe\" /add-re2 offers it later.\n"
                    "Extra in this build: V = over-the-shoulder view (F10 too), \"play in VR\" on the start screen (headset\n"
                    "via Quest Link / Air Link or SteamVR). G opens the gun placement editor (unfinished tool).\n"
                    "Over-the-shoulder walking, running, strafing and backpedalling use CMU motion capture clips:\n"
                    "The data used in this project was obtained from mocap.cs.cmu.edu.\n"
                    "The database was created with funding from NSF EIA-0196217.")
    assert "Optional: Resident Evil" not in rd and "SHIPPED_CAPCOM_ASSETS" in rd and "mocap.cs.cmu.edu" in rd
    with open(os.path.join(out, "README.txt"), "w", encoding="utf-8") as f:
        f.write(rd)
    return write_manifest(out)


def write_manifest(out):
    """SHIPPED_CAPCOM_ASSETS.md from a walk of the dist (data\\ and the import's outputs left out); returns its paths."""
    rows = []
    for d, dirs, files in os.walk(out):
        dirs[:] = [x for x in dirs if not (d == out and x == "data") and not os.path.isjunction(os.path.join(d, x))]
        for x in files:
            rel = os.path.relpath(os.path.join(d, x), out).replace(os.sep, "/")
            hit = next((o for o in FULL_ORIGINS if rel.startswith(o[0])), None)
            if hit:
                rows.append((rel, hit[1], hit[2], os.path.getsize(os.path.join(d, x))))
    rows.sort()
    with open(os.path.join(out, "SHIPPED_CAPCOM_ASSETS.md"), "w", encoding="utf-8") as f:
        f.write("# Capcom-derived files shipped in this build\n\nNone of these comes from Biohazard Gun Survivor (JP) "
                "itself: the game's data is made on the player's machine from their own JP disc at the first start. The files "
                "below come from other Capcom releases (Resident Evil 2 and its Beta 2 prototype) or are the European "
                "Resident Evil Survivor's bitmap fonts, and ship as parts of the mods (user decision 2026-10-25).\n\n"
                "%d files, %.1f MB.\n\n| File | From | What |\n|---|---|---|\n" % (len(rows), sum(r[3] for r in rows) / 2 ** 20))
        for rel, frm, what, sz in rows:
            f.write("| %s | %s | %s |\n" % (rel, frm, what))
        f.write(FULL_NOTES)
    return [r[0] for r in rows]


def main():
    personal = "--personal" in sys.argv
    full = "--full" in sys.argv
    assert not (personal and full)
    out = os.path.join(APP, "dist", "GunSurvivor-" + time.strftime("%Y%m%d-%H%M") + ("-personal" if personal else "-full" if full else ""))
    assert not os.path.exists(out), out
    os.makedirs(out)
    copy(os.path.join(APP, "app", "Gun Survivor.exe"), os.path.join(out, "Gun Survivor.exe"))
    run(os.path.join(HERE, "stage_web.py"), os.path.join(out, "web"))
    for rel in OWN:
        copy(os.path.join(VIEWER, *rel.split("/")), os.path.join(out, "web", *rel.split("/")))
    copy(os.path.join(APP, "import", "steps.txt"), os.path.join(out, "import", "steps.txt"))
    # one disc is enough (2026-12-03): the EU / RU disc -> JP layout recipes (pipeline/gs_rebuild.py; zstd deltas against
    # the player's own files, rebuilt only from their disc and checked by SHA-1 in the launcher)
    for rcp in ("jp_from_eu.rcp", "jp_from_ru.rcp"):
        copy(os.path.join(APP, "import", rcp), os.path.join(out, "import", rcp))
    run(os.path.join(HERE, "stage_pipeline.py"), os.path.join(out, "pipeline"))
    if "--python" in sys.argv:
        copy(sys.argv[sys.argv.index("--python") + 1], os.path.join(out, "python"))
    else:
        run(os.path.join(HERE, "stage_python.py"), os.path.join(out, "python"))
    for name in RECOMP_FILES:
        copy(os.path.join(RECOMP, name), os.path.join(out, "runtime", "recomp", name))
    for name in ("input.ini", "keybinds.ini"):
        copy(os.path.join(RSRC, "build-release", name), os.path.join(out, "runtime", "recomp", name))
    toml = open(os.path.join(RSRC, "game.toml"), encoding="utf-8").read()
    toml = re.sub(r"(?m)^window_title = .*", 'window_title = "Gun Survivor"', toml)
    toml = re.sub(r"(?m)^texture_filtering = .*", 'texture_filtering = "nearest"', toml)
    with open(os.path.join(out, "runtime", "recomp", "game.toml"), "w", encoding="utf-8", newline="\n") as f:
        f.write(toml)
    # psxrecomp's config_loader find_project_root walks up to 8 folders from game.toml for .gitignore / .git /
    # CMakeLists.txt and resolves memcard_dir = "saves" there: unpacked anywhere under a git checkout (as the workspace
    # is, 2026-10-25) the boot state went to that folder's saves\ and the import's "boot state copy" step failed. The
    # marker pins the root to runtime\recomp, so the state lands in runtime\recomp\saves as the copy step expects.
    with open(os.path.join(out, "runtime", "recomp", ".gitignore"), "w", encoding="utf-8", newline="\n") as f:
        f.write("# marks this folder as the recomp's root (psxrecomp find_project_root): saves\\ is made here\nsaves/\n")
    for name, src in LICENSES.items():
        copy(src, os.path.join(out, "licenses", name))
    for name in os.listdir(os.path.join(ROOT, "GunSurvivor-PC", "licenses-extra")):
        copy(os.path.join(ROOT, "GunSurvivor-PC", "licenses-extra", name), os.path.join(out, "licenses", name))
    copy(os.path.join(APP, "README.txt"), os.path.join(out, "README.txt"))
    if personal:   # holds disc-made files (conffile_*.bin), so the guard below is skipped: not for sharing
        for rel in PERSONAL:
            copy(os.path.join(VIEWER, *rel.split("/")), os.path.join(out, "web", *rel.split("/")))
        for name in PERSONAL_FONTS:
            src = next((os.path.join(d, name) for d in FONT_DIRS if os.path.isfile(os.path.join(d, name))), None)
            assert src, "font not installed: " + name
            copy(src, os.path.join(out, "web", "models", "fonts", name))
        # animated faces: Rhubarb Lip Sync (MIT) ships in the personal build, so its import step uses it directly (the
        # "lip sync shapes" step looks for tools\rhubarb\rhubarb.exe; without it the faces use the envelope driver)
        RH = os.path.join(APP, "tools", "rhubarb", "Rhubarb-Lip-Sync-1.14.0-Windows")
        copy(os.path.join(RH, "rhubarb.exe"), os.path.join(out, "tools", "rhubarb", "rhubarb.exe"))
        copy(os.path.join(RH, "LICENSE.md"), os.path.join(out, "tools", "rhubarb", "LICENSE.md"))
        copy(os.path.join(RH, "res"), os.path.join(out, "tools", "rhubarb", "res"))
        # VR mode (the VR fork's controls on this game: vr/apply_vr.py), personal build only
        subprocess.check_call([sys.executable, os.path.join(APP, "vr", "apply_vr.py"), os.path.join(out, "web")])
        with open(os.path.join(out, "PERSONAL - DO NOT SHARE.txt"), "w", encoding="utf-8") as f:
            f.write("This copy holds data made from your own discs (reader pages, fonts, texts). Do not share it.\n")
    listed = set(full_extras(out)) if full else set()
    # guard (as package.sh): nothing from a disc may be in the package (full: the manifest's files are other games' data)
    bad = [] if personal else [os.path.join(d, x) for d, _, f in os.walk(out) for x in f
           if re.search(r"(?i)\.(bin|cue|str|xa|ogg|lba|pst|dat|mp4|webm)$|^SL[PE]S_", x) and x.lower() != "openbios.bin"
           and os.path.relpath(os.path.join(d, x), out).replace(os.sep, "/") not in listed]
    assert not bad, "game data in package: %s" % bad[:10]
    n = sum(len(f) for _, _, f in os.walk(out))
    size = sum(os.path.getsize(os.path.join(d, x)) for d, _, f in os.walk(out) for x in f)
    print("dist ->", out, n, "files", "%.0f MB" % (size / 2 ** 20))


if __name__ == "__main__":
    main()
