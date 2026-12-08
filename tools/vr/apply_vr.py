# VR mode for the PERSONAL build only (user 2026-10-22: "borrow VR mode from the VR branch ... the mechanics and control,
# not the content"). Copies vr/web (the VR fork's xr.js, xrhands.js, bodycam.js, vrbody.js, their small data, and
# vrapp.js, the app glue) into a staged web dir and makes the three small hooks the fork added to shared files:
#   gvmworker.js  the game's crosshair 0x8006356C/70 at the barrel's aim (fps.aim from bodycam.js); null = as before
#   gamevm.js     vrbFlashBoard: the muzzle flash board follows the gun in the hand
#   viewer.js     xrReadOnly: while the headset draws, the page's own render is skipped
#   gvmworker.js  readHide (v4): the reader's document model sprite off its text pages while in VR (vrapp.js sends it)
# and adds the scripts to play.html. Idempotent: an already patched dir is left as it is.
#   python vr/apply_vr.py <web dir>
import os, re, shutil, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, 'web')


def patch(path, pairs):
    s = open(path, encoding='utf-8').read()
    for old, new, mark in pairs:
        if mark in s:
            continue
        n = s.count(old)
        assert n == 1, '%s: anchor found %d times: %r' % (os.path.basename(path), n, old[:80])
        s = s.replace(old, new)
    open(path + '.tmp', 'w', encoding='utf-8', newline='').write(s)
    os.replace(path + '.tmp', path)


def main(web):
    for root, dirs, files in os.walk(SRC):
        for f in files:
            a = os.path.join(root, f)
            b = os.path.join(web, os.path.relpath(a, SRC))
            os.makedirs(os.path.dirname(b), exist_ok=True)
            shutil.copy2(a, b)

    patch(os.path.join(web, 'gvmworker.js'), [
        ('  dv.setInt32(0x6356C, 160, true);\n',
         '  const ax = f.aim ? +f.aim[0] || 0 : 0, ay = f.aim ? +f.aim[1] || 0 : 0;   // VR: the barrel\'s aim (bodycam.js)\n'
         '  dv.setInt32(0x6356C, Math.max(0, Math.min(319, Math.round(160 + ax))), true);\n',
         'f.aim ? +f.aim[0]'),
        ('dv.setInt32(0x63570, camOurs ? 120 : Math.max(16, Math.min(223, Math.round(120 + gh * Math.tan(-f.p - a0)))), true);',
         'dv.setInt32(0x63570, camOurs ? Math.max(0, Math.min(239, Math.round(120 + ay))) : Math.max(16, Math.min(223, Math.round(120 + ay + gh * Math.tan(-f.p - a0)))), true);',
         '120 + ay + gh'),
        # readHide (VR fork v4, user 2026-10-14 in the headset: "reading mode hiding document 3d models"): the reader's
        # 128 x 70 model sprite (tpage 0x89) left out of the text pages; the title page keeps it. Off by default here:
        # vrapp.js turns it on only while the headset session runs (the flat game reads as before).
        ('let readOver = false, msgEn = true;',
         'let readHide = false;   // (VR fork) the reader\'s document model off its text pages, on only in VR (vrapp.js)\n'
         'function readHideOn() {\n'
         '  return readHide && !readOver && dv.getUint8(0xB4048) === 3 && dv.getUint32(0x10050, true) === 0x800C0AB8 && dv.getUint8(0xCC408) >= 2;\n'
         '}\n'
         'function readHideCut(L) {\n'
         '  let tp = -1;\n'
         '  return L.filter(w => {\n'
         '    const c = w[0] >>> 24; if (c === 0xE1) tp = w[0] & 0x1FF;\n'
         '    return !((c & 0xFC) === 0x64 && w.length >= 4 && (tp & 0x1F) === 9 && (w[3] & 0x3FF) === 128 && ((w[3] >>> 16) & 0x1FF) === 70);\n'
         '  });\n'
         '}\n'
         'let readOver = false, msgEn = true;',
         'function readHideCut(L)'),
        ('    const im0 = fxRender(fx, fpsIn && !demoView ? -fpsIn.p : 0);\n',
         '    const rhL = fx.list && readHideOn() ? fx.list : null; if (rhL) fx.list = readHideCut(rhL);   // (VR fork) readHide\n'
         '    const im0 = fxRender(fx, fpsIn && !demoView ? -fpsIn.p : 0);\n'
         '    if (rhL) fx.list = rhL;\n',
         'fx.list = readHideCut(rhL)'),
        ("  else if (m.type === 'readOver') readOver = !!m.on;\n",
         "  else if (m.type === 'readOver') readOver = !!m.on;\n  else if (m.type === 'readHide') readHide = !!m.on;\n",
         "m.type === 'readHide'"),
    ])
    patch(os.path.join(web, 'gamevm.js'), [
        ('    sp.visible = true; seen.add(b.r);\n',
         "    if (typeof vrbFlashBoard === 'function') vrbFlashBoard(b, sp);\n    sp.visible = true; seen.add(b.r);\n",
         'vrbFlashBoard(b, sp)'),
    ])
    patch(os.path.join(web, 'viewer.js'), [
        ('  psxDitherFrame();\n  renderer.autoClear = true;\n  renderer.render(scene, camera);',
         '  psxDitherFrame();\n  if (window.xrReadOnly && xrReadOnly()) return;\n  renderer.autoClear = true;\n  renderer.render(scene, camera);',
         'xrReadOnly()) return;'),
    ])
    v = str(int(time.time()))
    tags = ''.join('<script src="%s?v=%s"></script>\n' % (n, v) for n in ('vrbody.js', 'bodycam.js', 'xr.js', 'xrhands.js', 'vrapp.js', 'xrmovie.js', 'xrhl2.js', 'xrclimb.js'))
    # the patched worker under a new stamp (an older cached gvmworker.js would miss the hooks)
    g = os.path.join(web, 'gamevm.js')
    s = open(g, encoding='utf-8').read()
    s, n = re.subn(r"new Worker\('gvmworker\.js\?v=\d+", "new Worker('gvmworker.js?v=" + v, s)
    assert n == 1, 'gamevm.js: gvmworker stamp found %d times' % n
    open(g + '.tmp', 'w', encoding='utf-8', newline='').write(s)
    os.replace(g + '.tmp', g)
    p = os.path.join(web, 'play.html')
    s = open(p, encoding='utf-8').read()
    s = re.sub(r'<script src="(vrbody|bodycam|xr|xrhands|vrapp|xrmovie|xrhl2|xrclimb)\.js\?v=\d+"></script>\n', '', s)
    m = re.search(r'<script src="titlepar\.js\?v=\d+"></script>\n', s)
    assert m, 'play.html: titlepar.js script line not found'
    s = s[:m.end()] + tags + s[m.end():]
    open(p + '.tmp', 'w', encoding='utf-8', newline='').write(s)
    os.replace(p + '.tmp', p)
    print('VR mode applied to', web)


if __name__ == '__main__':
    main(sys.argv[1])
