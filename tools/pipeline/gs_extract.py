"""Extract every ISO9660 file of a raw MODE2/2352 disc image, 2048 bytes per sector (the user-data field at +24 of
every sector, Form 1 and Form 2 alike, the way 7-Zip extracts it; the exporters were written against such a folder).

  python -I gs_extract.py <disc.bin> <out folder>
"""
import os
import struct
import sys

SEC = 2352


def main(binp, out):
    f = open(binp, "rb")

    def sector(lba):
        f.seek(lba * SEC + 24)
        return f.read(2048)

    pvd = sector(16)
    assert pvd[1:6] == b"CD001", "not an ISO9660 disc"
    root = pvd[156:156 + 34]
    n = 0

    def walk(lba, size, rel):
        nonlocal n
        data = b"".join(sector(lba + i) for i in range((size + 2047) // 2048))
        o = 0
        while o < size:
            ln = data[o]
            if ln == 0:                      # records never cross a sector: skip to the next one
                o = (o // 2048 + 1) * 2048
                continue
            elba, esize = struct.unpack_from("<I", data, o + 2)[0], struct.unpack_from("<I", data, o + 10)[0]
            flags, nl = data[o + 25], data[o + 32]
            name = data[o + 33:o + 33 + nl]
            o += ln
            if name in (b"\x00", b"\x01"):
                continue
            name = name.decode("ascii").split(";")[0]
            p = os.path.join(rel, name)
            if flags & 2:
                os.makedirs(os.path.join(out, p), exist_ok=True)
                walk(elba, esize, p)
            else:
                dst = os.path.join(out, p)
                with open(dst + ".tmp", "wb") as g:
                    left = esize
                    for i in range((esize + 2047) // 2048):
                        g.write(sector(elba + i)[:min(2048, left)])
                        left -= 2048
                os.replace(dst + ".tmp", dst)
                n += 1

    os.makedirs(out, exist_ok=True)
    walk(struct.unpack_from("<I", root, 2)[0], struct.unpack_from("<I", root, 10)[0], "")
    print("extracted", n, "files")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
