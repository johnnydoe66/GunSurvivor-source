r"""Run import\steps.txt the way launcher.c run_steps does, outside the launcher (for testing the pipeline on a tree).

  python -I run_steps_test.py <root> <disc.bin> [first step label substring] [--eu <EU disc.bin>]

<root> holds pipeline\, python\ and data\ like the app folder. Done steps are marked in data\steps_test\<label>.ok and
skipped on the next run; each step's output goes to data\import_test.log, its time to the console.
"""
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
STEPS = os.path.join(os.path.dirname(HERE), "import", "steps.txt")
argv = sys.argv[1:]
eu = ""
if "--eu" in argv:
    k = argv.index("--eu")
    eu = os.path.abspath(argv[k + 1])
    del argv[k:k + 2]
root, disc = os.path.abspath(argv[0]), os.path.abspath(argv[1])
start = argv[2] if len(argv) > 2 else None
data = os.path.join(root, "data")
cue = os.path.splitext(disc)[0] + ".cue"
marks = os.path.join(data, "steps_test")
os.makedirs(marks, exist_ok=True)


def subst(s):
    for k, v in (("%ROOT%", root), ("%DATA%", data), ("%DISC%", disc), ("%CUE%", cue), ("%EU%", eu)):
        s = s.replace(k, v)
    return s


lines = [ln.strip() for ln in open(STEPS, encoding="utf-8") if ln.strip() and not ln.startswith("#")]
go = start is None
log = open(os.path.join(data, "import_test.log"), "ab")
for i, ln in enumerate(lines):
    label, weight, env, cwd, cmd = [f.strip() for f in ln.split("|", 4)]
    if label.startswith("[EU] ") and not eu or label.startswith("[no EU] ") and eu:
        continue
    if not go and start in label:
        go = True
    mark = os.path.join(marks, "".join(c if c.isalnum() else "_" for c in label) + ".ok")
    if not go or os.path.exists(mark):
        continue
    if cmd.startswith("@copy"):
        print("skip @copy", label)
        continue
    e = dict(os.environ)
    if env != "-":
        for kv in subst(env).split(";"):
            k, v = kv.split("=", 1)
            e[k] = v
    t = time.time()
    log.write(("\n=== %s\n" % label).encode())
    log.flush()
    r = subprocess.run(subst(cmd), cwd=subst(cwd), env=e, stdout=log, stderr=subprocess.STDOUT,
                       creationflags=subprocess.BELOW_NORMAL_PRIORITY_CLASS)
    print("%-32s %4d s  exit %d" % (label, time.time() - t, r.returncode), flush=True)
    if r.returncode:
        sys.exit(1)
    open(mark, "w").close()
