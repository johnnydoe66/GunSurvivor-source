r"""Ark's body texture in the VR/bodycam body (vr/web vrbody.js, mods/vrbody/ark_hands.glb), full build.

  python gs_vrtex.py strip <ark_hands.glb> <template.glb>     make_dist.py --full: the shipped template
  python -E -s gs_vrtex.py build <template.glb> <data folder> the import: data\mods\vrbody\ark_hands.glb

ark_hands.glb (the user's Ark rig, tools/vr/fbx_to_glb.py) carries two pictures: the body's (material Ark_Body), which is
Ark's own texture from the disc - columns 0..127 of the EV_01A atlas (export_all.py: models\EV_01A.bin starts with the
512x256 RGBA atlas; the GLB's copy equals it to within 1 per channel, the Blender PNG round trip) - and the hands'
(Hand_L, not from the game). The shipped template has the body picture replaced by a 1x1 grey PNG; the import puts the
player's own texture back from the EV_01A model it has just exported. Everything else in the GLB is kept byte for byte.
"""
import io
import json
import os
import struct
import sys

import numpy as np
from PIL import Image


def glb_read(path):
    b = open(path, "rb").read()
    assert b[:4] == b"glTF"
    n = struct.unpack_from("<I", b, 12)[0]
    j = json.loads(b[20:20 + n])
    m = struct.unpack_from("<I", b, 20 + n)[0]
    return j, b[28 + n:28 + n + m]


def glb_write(path, j, views):
    """views: the bytes of every bufferView, in order; offsets and lengths are rewritten, 4-byte aligned."""
    out = bytearray()
    for i, v in enumerate(views):
        out += b"\0" * (-len(out) % 4)
        bv = j["bufferViews"][i]
        bv["byteOffset"] = len(out)
        bv["byteLength"] = len(v)
        out += v
    out += b"\0" * (-len(out) % 4)
    j["buffers"] = [{"byteLength": len(out)}]
    js = json.dumps(j, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    data = struct.pack("<3I", 0x46546C67, 2, 28 + len(js) + len(out)) + struct.pack("<2I", len(js), 0x4E4F534A) + js + \
        struct.pack("<2I", len(out), 0x004E4942) + bytes(out)
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path + ".tmp", "wb") as f:
        f.write(data)
    os.replace(path + ".tmp", path)


def body_image(j):
    mat = next(m for m in j["materials"] if m.get("name") == "Ark_Body")
    tex = j["textures"][mat["pbrMetallicRoughness"]["baseColorTexture"]["index"]]
    return j["images"][tex["source"]]


def replace(src, dst, png):
    j, binc = glb_read(src)
    views = [binc[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]] for v in j["bufferViews"]]
    views[body_image(j)["bufferView"]] = png
    glb_write(dst, j, views)


def png_bytes(arr):
    f = io.BytesIO()
    Image.fromarray(arr).save(f, "PNG", optimize=True)
    return f.getvalue()


def hands_only(src, dst):
    j, binc = glb_read(src)
    views = [binc[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]] for v in j["bufferViews"]]
    body = [i for i, m in enumerate(j["materials"]) if m.get("name") == "Ark_Body"]
    for m in j["meshes"]:
        m["primitives"] = [p for p in m["primitives"] if p.get("material") not in body]
    # what is still used
    acc, mats = set(), set()
    for m in j["meshes"]:
        for p in m["primitives"]:
            acc |= set(p["attributes"].values())
            if "indices" in p: acc.add(p["indices"])
            for t in p.get("targets", []): acc |= set(t.values())
            if "material" in p: mats.add(p["material"])
    for s in j.get("skins", []):
        if "inverseBindMatrices" in s: acc.add(s["inverseBindMatrices"])
    for a in j.get("animations", []):
        for sm in a["samplers"]: acc |= {sm["input"], sm["output"]}
    tex = set()
    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if k.endswith("Texture") and isinstance(v, dict) and "index" in v: tex.add(v["index"])
                walk(v)
        elif isinstance(o, list):
            for v in o: walk(v)
    for i in mats: walk(j["materials"][i])
    imgs = {j["textures"][t]["source"] for t in tex}
    bvs = {j["accessors"][a]["bufferView"] for a in acc if "bufferView" in j["accessors"][a]} |           {j["images"][i]["bufferView"] for i in imgs if "bufferView" in j["images"][i]}
    rm = lambda keep: {o: n for n, o in enumerate(sorted(keep))}
    A, M, T, I, V = rm(acc), rm(mats), rm(tex), rm(imgs), rm(bvs)
    j["accessors"] = [dict(j["accessors"][o]) for o in sorted(acc)]
    for a in j["accessors"]:
        if "bufferView" in a: a["bufferView"] = V[a["bufferView"]]
    j["images"] = [dict(j["images"][o]) for o in sorted(imgs)]
    for im in j["images"]:
        if "bufferView" in im: im["bufferView"] = V[im["bufferView"]]
    j["textures"] = [dict(j["textures"][o], source=I[j["textures"][o]["source"]]) for o in sorted(tex)]
    j["materials"] = [j["materials"][o] for o in sorted(mats)]
    def retex(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if k.endswith("Texture") and isinstance(v, dict) and "index" in v: v["index"] = T[v["index"]]
                retex(v)
        elif isinstance(o, list):
            for v in o: retex(v)
    retex(j["materials"])
    for m in j["meshes"]:
        for p in m["primitives"]:
            p["attributes"] = {k: A[v] for k, v in p["attributes"].items()}
            if "indices" in p: p["indices"] = A[p["indices"]]
            if "targets" in p: p["targets"] = [{k: A[v] for k, v in t.items()} for t in p["targets"]]
            if "material" in p: p["material"] = M[p["material"]]
    for s in j.get("skins", []):
        if "inverseBindMatrices" in s: s["inverseBindMatrices"] = A[s["inverseBindMatrices"]]
    for a in j.get("animations", []):
        for sm in a["samplers"]: sm["input"], sm["output"] = A[sm["input"]], A[sm["output"]]
    if "samplers" in j and not j["textures"]: del j["samplers"]
    j["bufferViews"] = [j["bufferViews"][o] for o in sorted(bvs)]
    glb_write(dst, j, [views[o] for o in sorted(bvs)])


def build_body(template, fit_path, data):
    """data\\mods\\vrbody\\ark_hands.glb: the hands-only template + Ark's body made from the player's own EV_01A.

    Each fitted EV_01A part (vr/ark_body_fit.json, vr/body_fit.py) is placed rigidly on its rig bone (weight 1) with its
    similarity (game units -> rig mm), textured from the model's own 512x256 atlas exactly as the viewer textures actors
    (events.js evActor: u = (page % 2) * 256 + u + 0.5, untextured corners on the atlas's last texel, made white).
    Triangles are wound so their face normal agrees with the game's corner normals (the material is one-sided)."""
    fit = json.load(open(fit_path, encoding="utf-8"))
    models = os.path.join(data, "models")
    meta = json.load(open(os.path.join(models, fit.get("model", "EV_01A") + ".json"), encoding="utf-8"))
    A = meta["atlas"]; w, h = A["w"], A["h"]; cols = w // 256
    raw = open(os.path.join(models, fit.get("model", "EV_01A") + ".bin"), "rb").read()
    atlas = np.frombuffer(raw, np.uint8, w * h * 4).reshape(h, w, 4).copy()
    atlas[h - 1, w - 1] = 255
    C = np.array(meta["corners"], np.float64)
    j, binc = glb_read(template)
    views = [binc[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]] for v in j["bufferViews"]]
    joints = [j["nodes"][i]["name"] for i in j["skins"][0]["joints"]]
    P, N, UV, JI = [], [], [], []
    flips = tris = 0
    for k, f in sorted(fit["parts"].items(), key=lambda x: int(x[0])):
        sel = np.where(C[:, 3] == int(k))[0]
        assert len(sel) % 3 == 0 and (np.diff(sel.reshape(-1, 3), axis=1) == 1).all(), "part %s: corners not whole triangles" % k
        R = np.array(f["R"]); s = f["s"]; t = np.array(f["t"]); ji = joints.index(f["bone"])
        for a, b2, c in sel.reshape(-1, 3):
            q = C[[a, b2, c]]
            p = (s * (R @ q[:, :3].T)).T + t
            n = (R @ q[:, 4:7].T).T / 4096.0
            fn = np.cross(p[1] - p[0], p[2] - p[0])
            order = [0, 1, 2]
            if np.dot(fn, n.sum(0)) < 0:
                order = [0, 2, 1]; flips += 1
            tris += 1
            for i in order:
                P.append(p[i] / 1000.0)
                nl = n[i]; ln = np.linalg.norm(nl)
                N.append(nl / ln if ln > 1e-6 else fn / (np.linalg.norm(fn) or 1))
                cc = q[i]
                if cc[8] >= 0:
                    UV.append(((cc[8] % cols) * 256 + cc[9] + 0.5) / w); UV.append((cc[8] // cols * 256 + cc[10] + 0.5) / h)
                else:
                    UV.append((w - 0.5) / w); UV.append((h - 0.5) / h)
                JI.append(ji)
    P = np.array(P, np.float32); N = np.array(N, np.float32); UV = np.array(UV, np.float32).reshape(-1, 2)
    nv = len(P)
    J4 = np.zeros((nv, 4), np.uint8 if len(joints) < 256 else np.uint16); J4[:, 0] = JI
    W4 = np.zeros((nv, 4), np.float32); W4[:, 0] = 1
    def add(arr, typ, comp, minmax=False):
        views.append(arr.tobytes())
        j["bufferViews"].append({"buffer": 0, "byteLength": 0, "target": 34962})
        a = {"bufferView": len(j["bufferViews"]) - 1, "componentType": comp, "count": len(arr), "type": typ}
        if minmax: a["min"] = arr.min(0).tolist(); a["max"] = arr.max(0).tolist()
        j["accessors"].append(a)
        return len(j["accessors"]) - 1
    attrs = {"POSITION": add(P, "VEC3", 5126, True), "NORMAL": add(N, "VEC3", 5126), "TEXCOORD_0": add(UV, "VEC2", 5126),
             "JOINTS_0": add(J4, "VEC4", 5121 if J4.dtype == np.uint8 else 5123), "WEIGHTS_0": add(W4, "VEC4", 5126)}
    views.append(png_bytes(np.ascontiguousarray(atlas)))
    j["bufferViews"].append({"buffer": 0, "byteLength": 0})
    j["images"].append({"bufferView": len(j["bufferViews"]) - 1, "mimeType": "image/png", "name": "EV_01A_atlas"})
    j.setdefault("samplers", [{"magFilter": 9728, "minFilter": 9728}])
    j["textures"].append({"sampler": 0, "source": len(j["images"]) - 1})
    j["materials"].append({"name": "Ark_Body", "pbrMetallicRoughness": {"baseColorTexture": {"index": len(j["textures"]) - 1},
                           "metallicFactor": 0, "roughnessFactor": 1}})
    j["meshes"][0]["primitives"].insert(0, {"attributes": attrs, "material": len(j["materials"]) - 1})
    out = os.path.join(data, "mods", "vrbody", "ark_hands.glb")
    glb_write(out, j, views)
    return out, tris, flips, P.min(0), P.max(0)


if __name__ == "__main__":
    mode, a, b = sys.argv[1:4]
    if mode == "body":   # python -E -s gs_vrtex.py body <hands-only template.glb> <ark_body_fit.json> <data folder>
        out, tris, flips, lo, hi = build_body(a, b, sys.argv[4])
        print("ark_hands.glb (body from EV_01A: %d triangles, %d rewound; bbox %s .. %s m) -> %s" % (
            tris, flips, np.round(lo, 3).tolist(), np.round(hi, 3).tolist(), out))
    elif mode == "hands":
        hands_only(a, b)
        print("hands only ->", b)
    elif mode == "strip":
        replace(a, b, png_bytes(np.full((1, 1, 4), 128, np.uint8)))
        print("template ->", b)
    else:
        meta = json.load(open(os.path.join(b, "models", "EV_01A.json"), encoding="utf-8"))
        w, h = meta["atlas"]["w"], meta["atlas"]["h"]
        assert (w, h) == (512, 256), (w, h)
        atlas = np.frombuffer(open(os.path.join(b, "models", "EV_01A.bin"), "rb").read(), np.uint8, w * h * 4).reshape(h, w, 4)
        out = os.path.join(b, "mods", "vrbody", "ark_hands.glb")
        replace(a, out, png_bytes(np.ascontiguousarray(atlas[:, :128])))
        print("ark_hands.glb ->", out)
