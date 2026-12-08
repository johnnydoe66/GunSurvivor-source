"""Complete build: a full copy of the personal build.

User 2026-12-07: "we are making the complete full build. Don't skip or miss anything ... everything included, no
exceptions" and "Make the test copy have the disc and do it for all the next copies. I will remove the disc myself
when it's time to share." So by default NOTHING is skipped: disc image, saves, memory cards, Edge profile, logs,
settings, backups, old exes, fonts, every file. The disc image is hard-linked (read-only, 400 MB, same volume), every
other file is a real copy so a test run in the copy never writes into the personal build's saves.

The old share skip list is kept behind --share (keep unconfirmed paths): it leaves out the disc, saves, memcards,
profile, logs, per-PC settings, backups, old exes and MS Mincho.

python -I make_complete.py <personal dist folder> <out folder> <new launcher exe> [--share]
"""
import os, shutil, sys, fnmatch, json

src, dst, exe = sys.argv[1], sys.argv[2], sys.argv[3]
SHARE = '--share' in sys.argv[4:]

SKIP_REL = {  # --share only. relative paths (lower case, '/' separators): skipped with everything under them
    'data/disc', 'data/saves', 'data/memcards', 'data/profile', 'data/tmp', 'data/launcher.log', 'data/import.log',
    'data/screen.txt', 'data/vsync.txt', 'data/xrruntime.txt', 'data/eu/source.txt', 'data/eu/asked.txt', 'data/eu/lang.txt',
    'data/re2/source.txt', 'data/demo/source.txt', 'debug_info', 'import_test.txt',
    'personal - do not share.txt', 'runtime/recomp/saves', 'runtime/recomp/psx_last_run_report.json',
    'web/models/fonts/msmincho.ttf', 'pipeline/re-tyrant/viewer',
} if SHARE else set()
SKIP_NAME = ['backup_*', '*.bak', '*.bak-*', '*.bak_*', '*.bak.*', '*.old', '*.old-*', '__pycache__', '*.tmp'] if SHARE else []
LINK_REL = 'data/disc/'  # hard-link these (never written by the game)

copied = linked = 0; size = 0; skipped_list = []; failed = []
for root, dirs, files in os.walk(src, followlinks=True):
    rel_root = os.path.relpath(root, src).replace('\\', '/')
    rel_root = '' if rel_root == '.' else rel_root + '/'
    keep = []
    for d in dirs:
        r = (rel_root + d).lower()
        if r in SKIP_REL or any(fnmatch.fnmatch(d.lower(), p) for p in SKIP_NAME):
            skipped_list.append(rel_root + d + '/'); continue
        keep.append(d)
    dirs[:] = keep
    os.makedirs(os.path.join(dst, rel_root), exist_ok=True)
    for f in files:
        r = (rel_root + f).lower()
        if r in SKIP_REL or any(fnmatch.fnmatch(f.lower(), p) for p in SKIP_NAME):
            skipped_list.append(rel_root + f); continue
        s = os.path.join(root, f); t = os.path.join(dst, rel_root, f)
        try:
            if os.path.exists(t): os.remove(t)
            if r.startswith(LINK_REL):
                try: os.link(s, t); linked += 1
                except OSError: shutil.copy2(s, t); copied += 1
            else:
                shutil.copy2(s, t); copied += 1
            size += os.path.getsize(s)
        except OSError as e:  # e.g. a file locked by a running Edge
            failed.append([rel_root + f, str(e)])

if exe != '-': shutil.copy2(exe, os.path.join(dst, 'Gun Survivor.exe'))
os.makedirs(os.path.join(dst, 'data', 'disc'), exist_ok=True)
json.dump({'share': SHARE, 'copied': copied, 'linked': linked, 'bytes': size, 'skipped': skipped_list, 'failed': failed},
          open(os.path.join(os.path.dirname(dst), os.path.basename(dst) + '_manifest.json'), 'w', encoding='utf-8'), indent=1)
print(copied, 'copied,', linked, 'linked,', round(size / 2**20), 'MB;', len(skipped_list), 'skipped;', len(failed), 'failed')
for x in failed: print('FAILED', x)
