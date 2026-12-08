r"""The game's movies (disc M\*.STR) -> viewer fmv\<name>.mp4, from the raw 2352-byte sectors (the 2048-byte extracted
files have lost the interleaved XA audio). ffmpeg 7.1 from imageio_ffmpeg (psxstr demuxer, mdec, adpcm_xa);
libx264 + AAC 32 kHz, the settings of the viewer's existing files (Lavf61.7.100: 320x192 or 320x240, 15/30 fps).

  python gs_movies.py <disc.bin> <out fmv folder> [--list]

MOV_n is the game's movie number (gvmworker.js 80014948 hook: fmv/MOV_n.mp4); NAMES maps it to the disc file
(matched by duration against the viewer's files, gs_movies.py --list prints both).
"""
import os
import struct
import subprocess
import sys
import tempfile

import imageio_ffmpeg

SEC = 2352
# MOV_n -> disc file: the movie table 0x800A3740 (TEST.BIN, stride 12, +4 frame count) matched by length and frame
# count (2026-10-22). The viewer's old MOV_4 ran 225 frames on into CAPCOM30.STR (2114 frames); ENDING is 1889.
NAMES = {"MOV_0": "OPENING.STR", "MOV_1": "DEMO11.STR", "MOV_2": "DEMO27_1.STR", "MOV_3": "DEMO4142.STR",
         "MOV_4": "ENDING.STR", "MOV_5": "DEMO43_1.STR", "MOV_6": "DEMOHANK.STR", "MOV_7": "CHANGE12.STR",
         "MOV_8": "CHANGE23.STR", "MOV_9": "DEMO41_1.STR"}
RATE = {"CAPCOM30": 30}   # TITLE.BIN plays it at double speed (gvmworker.js 80014948 hook)


def iso_files(f, want_dir):
    def sector(lba):
        f.seek(lba * SEC + 24)
        return f.read(2048)

    def entries(lba, size):
        data = b"".join(sector(lba + i) for i in range((size + 2047) // 2048))
        o = 0
        while o < size:
            ln = data[o]
            if ln == 0:
                o = (o // 2048 + 1) * 2048
                continue
            elba, esize = struct.unpack_from("<I", data, o + 2)[0], struct.unpack_from("<I", data, o + 10)[0]
            flags, nl = data[o + 25], data[o + 32]
            name = data[o + 33:o + 33 + nl]
            o += ln
            if name not in (b"\x00", b"\x01"):
                yield name.decode("ascii").split(";")[0], elba, esize, flags

    pvd = sector(16)
    rl, rs = struct.unpack_from("<I", pvd, 158)[0], struct.unpack_from("<I", pvd, 166)[0]
    for name, lba, size, flags in entries(rl, rs):
        if name == want_dir and flags & 2:
            return [(n, l, s) for n, l, s, fl in entries(lba, size) if not fl & 2]
    return []


# The movies are VP9 in WebM by default (user 2026-11-24: "lossy but high quality"): CRF 8, the MDEC decode's own
# yuv 4:2:0 full range, Opus 160k. Measured on OPENING.STR against the decoder's frames (1160): luma PSNR mean 59.5 dB,
# worst frame 44.8 dB, against the old libx264 MP4's 50.4 / 32.9 dB; 10.6 MB vs 4.5 MB (lossless VP9: 29 MB, every
# frame identical). The page plays <name>.webm and falls back to <name>.mp4 (gamevm.js fmvFile). --mp4: the old files.
VP9 = ["-c:v", "libvpx-vp9", "-crf", "8", "-b:v", "0", "-row-mt", "1", "-deadline", "good", "-cpu-used", "2",
       "-pix_fmt", "yuv420p", "-color_range", "pc", "-c:a", "libopus", "-b:a", "160k"]


def encode(binp, name, lba, size, out_mp4, rate=15):
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    with open(binp, "rb") as f, tempfile.TemporaryDirectory() as td:
        raw = os.path.join(td, name)
        f.seek(lba * SEC)
        with open(raw, "wb") as g:
            g.write(f.read((size + 2047) // 2048 * SEC))
        webm = out_mp4.endswith(".webm")
        tmp = out_mp4 + (".tmp.webm" if webm else ".tmp.mp4")
        codec = VP9 if webm else ["-c:v", "libx264", "-pix_fmt", "yuvj420p", "-c:a", "aac", "-ar", "32000", "-b:a", "128k",
                                  "-movflags", "+faststart"]
        subprocess.run([ff, "-hide_banner", "-loglevel", "error", "-y", "-threads", "2", "-f", "psxstr", "-r", str(rate), "-i", raw]
                       + codec + [tmp], check=True)
        os.replace(tmp, out_mp4)


def duration(path):
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    r = subprocess.run([ff, "-hide_banner", "-i", path], capture_output=True, text=True)
    for line in r.stderr.splitlines():
        if "Duration:" in line:
            h, m, s = line.split("Duration:")[1].split(",")[0].strip().split(":")
            return int(h) * 3600 + int(m) * 60 + float(s)
    return None


def main():
    binp, out = sys.argv[1], sys.argv[2]
    with open(binp, "rb") as f:
        files = iso_files(f, "M")
    os.makedirs(out, exist_ok=True)
    if "--list" in sys.argv:
        for name, lba, size in files:
            print(name, lba, size)
        return
    by_name = {n: (l, s) for n, l, s in files}
    todo = dict(NAMES)
    todo["CAPCOM30"] = "CAPCOM30.STR"
    for mov, name in sorted(todo.items()):
        lba, size = by_name[name]
        dst = os.path.join(out, mov + (".mp4" if "--mp4" in sys.argv else ".webm"))
        if "--only" in sys.argv and mov not in sys.argv[sys.argv.index("--only") + 1].split(","):
            continue
        encode(binp, name, lba, size, dst, RATE.get(mov, 15))
        print(mov, "<-", name, "%.2f s" % duration(dst), os.path.getsize(dst) // 1024, "KB", flush=True)


if __name__ == "__main__":
    main()
