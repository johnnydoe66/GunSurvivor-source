r"""Fit Gun Survivor's own Ark (EV_01A, rigid parts) onto the user's Ark rig's body, part by part (dev tool, run once).

The rig's Ark_Body primitive (vr/web/mods/vrbody/ark_hands.glb) is a modified rip of EV_01A (2026-10-25: the parts
match one for one, Head 1.4 mm / Torso 2.0 mm / a foot 0.1 mm median after a similarity fit; lower arms, lower legs and
pelvis were reshaped, 14-21 mm). The full build may not ship it, so it ships these numbers instead: for each EV_01A
coordinate the rig bone it rides and the similarity (scale s, rotation R, translation t, game units -> rig millimetres)
that puts the part where the rig's body has it. gs_vrtex.py body rebuilds the body from the player's own EV_01A at import.

  python -I vr/body_fit.py <ark_hands.glb with body> <data\models> <out.json>

Sides come from the game's hierarchy, not the fit (left and right parts are mirror twins and fit either side equally):
odd coordinates are the right side (15 = Foot_R fits at 2.1 mm, Foot_L at 7.6), even the left. Left out: 13 / 14 (the
game's hands: the rig's own hands are used) and 4 (an untextured 2-triangle grey square under the torso).
"""
import itertools, json, os, struct, sys

import numpy as np

PARTS = {1: 'Torso', 2: 'Head', 3: 'Pelvis', 5: 'Upper_Arm_R', 6: 'Upper_Arm_L', 9: 'Lower_Arm_R', 10: 'Lower_Arm_L',
         7: 'Upper_Leg_R', 8: 'Upper_Leg_L', 11: 'Lower_Leg_R', 12: 'Lower_Leg_L', 15: 'Foot_R', 16: 'Foot_L'}


def glb(path):
    b = open(path, 'rb').read(); n = struct.unpack_from('<I', b, 12)[0]; j = json.loads(b[20:20 + n]); binc = b[28 + n:]
    def acc(i):
        a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]
        comp = {5126: 'f4', 5123: 'u2', 5121: 'u1', 5125: 'u4'}[a['componentType']]
        k = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[a['type']]
        return np.frombuffer(binc, comp, a['count'] * k, v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(a['count'], k)
    return j, acc


def nn(A, B):
    d = np.linalg.norm(A[:, None, :] - B[None, :, :], axis=2)
    return d.min(1), d.argmin(1)


def umeyama(X, Y):
    mx, my = X.mean(0), Y.mean(0); Xc, Yc = X - mx, Y - my
    U, S, Vt = np.linalg.svd(Yc.T @ Xc / len(X)); D = np.ones(3)
    if np.linalg.det(U @ Vt) < 0: D[-1] = -1
    R = U @ np.diag(D) @ Vt; s = (S * D).sum() / ((Xc ** 2).sum() / len(X))
    return s, R, my - s * R @ mx


def fit(X, Y):
    best = None
    ex, vx = np.linalg.eigh(np.cov((X - X.mean(0)).T)); ey, vy = np.linalg.eigh(np.cov((Y - Y.mean(0)).T))
    for sg in itertools.product((1, -1), repeat=3):
        R = vy @ np.diag(sg) @ vx.T
        if np.linalg.det(R) < 0: continue
        s = np.sqrt(ey.sum() / ex.sum()); t = Y.mean(0) - s * R @ X.mean(0)
        for _ in range(60):                       # symmetric ICP (both directions' nearest points), similarity
            Z = (s * (R @ X.T)).T + t; _, i = nn(Z, Y); _, i2 = nn(Y, Z)
            s, R, t = umeyama(np.vstack([X, X[i2]]), np.vstack([Y[i], Y]))
        Z = (s * (R @ X.T)).T + t; d, _ = nn(Z, Y); d2, _ = nn(Y, Z)
        r = (float(np.median(np.r_[d, d2])), s, R, t)
        if best is None or r[0] < best[0]: best = r
    return best


def main(glb_path, models, out):
    j, acc = glb(glb_path)
    mat = next(i for i, m in enumerate(j['materials']) if m.get('name') == 'Ark_Body')
    p = next(p for p in j['meshes'][0]['primitives'] if p.get('material') == mat)
    pos = acc(p['attributes']['POSITION']) * 1000; J = acc(p['attributes']['JOINTS_0']); W = acc(p['attributes']['WEIGHTS_0'])
    names = [j['nodes'][i]['name'] for i in j['skins'][0]['joints']]
    dom = J[np.arange(len(J)), W.argmax(1)]
    m = json.load(open(os.path.join(models, 'EV_01A.json'), encoding='utf-8')); C = np.array(m['corners'], float)
    res = {'_doc': 'vr/body_fit.py: EV_01A coordinate -> rig bone + similarity (game units -> rig mm): p = s R x + t',
           'model': 'EV_01A', 'parts': {}}
    for k, bone in PARTS.items():
        X = np.unique(C[C[:, 3] == k][:, :3], axis=0)
        Y = np.unique(pos[dom == names.index(bone)].round(3), axis=0)
        med, s, R, t = fit(X, Y)
        print('%2d %-12s median %5.1f mm  scale %.3f' % (k, bone, med, s))
        res['parts'][str(k)] = {'bone': bone, 's': round(float(s), 6), 'R': np.round(R, 6).tolist(),
                                't': np.round(t, 3).tolist(), 'median_mm': round(med, 1)}
    with open(out + '.tmp', 'w', encoding='utf-8', newline='\n') as f:
        json.dump(res, f, indent=1)
    os.replace(out + '.tmp', out)
    print('->', out)


if __name__ == '__main__':
    main(*sys.argv[1:4])
