"""Raw CD-ROM Mode 2 sectors (2352 bytes): sync + MSF header, and the EDC / ECC the drive checks.

  Mode 2 Form 1: [0:12] sync, [12:16] header (MSF BCD + mode 2), [16:24] subheader (twice), [24:2072] data,
                 [2072:2076] EDC over [16:2072], [2076:2248] ECC P, [2248:2352] ECC Q (computed with the header as zero).
  Mode 2 Form 2: subheader submode bit 0x20; [24:2348] data, [2348:2352] EDC over [16:2348] (may be zero on a disc).
EDC is CRC-32 with the reflected polynomial 0xD8018001, start 0, no final xor. ECC is the ECMA-130 Reed-Solomon product
code over GF(2^8) with x^8+x^4+x^3+x^2+1 (P: 86 columns x 26 rows -> 2 bytes each; Q: 52 diagonals x 43 -> 2 bytes).
Verified on every sector of Biohazard Gun Survivor (Japan) (cd_verify in gs_rebuild.py)."""

SYNC = b"\x00" + b"\xff" * 10 + b"\x00"

_EDC = []
for _i in range(256):
    _c = _i
    for _ in range(8):
        _c = (_c >> 1) ^ (0xD8018001 if _c & 1 else 0)
    _EDC.append(_c)
_F = [0] * 256
_B = [0] * 256
for _i in range(256):
    _j = (_i << 1) ^ (0x11D if _i & 0x80 else 0)
    _F[_i] = _j
    _B[_i ^ _j] = _i


def edc(buf):
    c = 0
    t = _EDC
    for b in buf:
        c = (c >> 8) ^ t[(c ^ b) & 0xFF]
    return c


def _ecc_pq(s, major, minor, mmul, minc, out):
    """ECC block over s (bytes from offset 12 of the sector: header + subheader + data + EDC [+ P])."""
    size = major * minor
    for mj in range(major):
        idx = (mj >> 1) * mmul + (mj & 1)
        a = b = 0
        for _ in range(minor):
            t = s[idx]
            idx += minc
            if idx >= size:
                idx -= size
            a ^= t
            b ^= t
            a = _F[a]
        a = _B[_F[a] ^ b]
        out[mj] = a
        out[mj + major] = a ^ b


def fix_header(sec, lba):
    """Sync and the MSF header for this LBA (mode 2). EDC/ECC of mode 2 do not cover the header."""
    sec[0:12] = SYNC
    a = lba + 150
    m, s_, f = a // 4500, a // 75 % 60, a % 75
    bcd = lambda v: (v // 10) << 4 | v % 10
    sec[12:16] = bytes((bcd(m), bcd(s_), bcd(f), 2))
    return sec


def fix(sec, lba):
    """Fill sync, header (for this LBA), EDC and (form 1) ECC of a bytearray sector in place; returns it."""
    fix_header(sec, lba)
    if sec[18] & 0x20:                       # form 2: EDC over subheader + 2324 data bytes
        sec[2348:2352] = edc(sec[16:2348]).to_bytes(4, "little")
        return sec
    sec[2072:2076] = edc(sec[16:2072]).to_bytes(4, "little")
    h = bytes(sec[12:16])
    sec[12:16] = b"\0\0\0\0"                 # mode 2: ECC is computed with the header as zero
    v = memoryview(sec)
    p = bytearray(172)
    _ecc_pq(v[12:12 + 2064 + 172], 86, 24, 2, 86, p)   # P over 2064 bytes (24 rows of 86 words)
    sec[2076:2248] = p
    q = bytearray(104)
    _ecc_pq(v[12:12 + 2236], 52, 43, 86, 88, q)        # Q over 2236 bytes (header..P)
    sec[2248:2352] = q
    sec[12:16] = h
    return sec
