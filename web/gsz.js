// GSZ1: model files compacted on disk (GunSurvivor-App pipeline\gs_compact.py: indexed atlases + deflate, lossless).
// Loaded before every other script: wraps fetch so a models/ or mods/ .bin / .clut.json that starts with the GSZ1 header
// comes back as the exact original bytes; anything else passes through untouched, so old raw files
// keep loading. Format and segment kinds: gs_compact.py's docstring. Main thread only (the workers read no compacted file).
(function () {
  if (window.GSZ) return;
  const MAGIC = [0x89, 0x47, 0x53, 0x5A, 0x0D, 0x0A, 0x1A, 0x0A];
  const GSZ = window.GSZ = {files: 0, ms: 0, bytesIn: 0, bytesOut: 0, errors: 0, verify: false};   // verify: also check the crc32 (+~70 ms a big room; gs_compact.py checked every file before writing it)
  const want = p => /(^|\/)(models|mods)\/.*(\.bin|\.clut\.json)$/.test(p);
  const isGsz = u8 => u8.length >= 24 && MAGIC.every((v, i) => u8[i] === v);
  let CRC = null;
  const crc32 = u8 => {
    if (!CRC) { CRC = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c; } }
    let c = -1; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
  const inflate = async u8 => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  async function decode(buf) {
    const b = new Uint8Array(buf), dv = new DataView(buf);
    if (dv.getUint32(8, true) !== 1) throw new Error('GSZ: version ' + dv.getUint32(8, true));
    const rawLen = dv.getUint32(12, true), crc = dv.getUint32(16, true), n = dv.getUint32(20, true);
    const out = new ArrayBuffer(rawLen), o8 = new Uint8Array(out), jobs = [];
    let p = 24 + 16 * n, o = 0;
    for (let i = 0; i < n; i++) {
      const h = 24 + 16 * i, kind = b[h], rl = dv.getUint32(h + 4, true), sl = dv.getUint32(h + 8, true), prm = dv.getUint32(h + 12, true);
      const s = b.subarray(p, p + sl), off = o; p += sl; o += rl;
      jobs.push((async () => {
        if (kind === 0) { o8.set(s, off); return; }
        const z = await inflate(s);
        if (kind === 1) { if (z.length !== rl) throw new Error('GSZ: length'); o8.set(z, off); return; }
        if (kind === 2) {
          const q = rl >> 2;
          for (let k = 0; k < 4; k++) { const src = k * q; for (let j = 0, d = off + k; j < q; j++, d += 4) o8[d] = z[src + j]; }
          o8.set(z.subarray(q * 4), off + q * 4); return;
        }
        if (kind === 3 || kind === 4) {
          const np = prm, cnt = rl >> 2;
          const pal = new Uint32Array(z.buffer.slice(z.byteOffset, z.byteOffset + np * 4));
          const idx = kind === 3 ? z.subarray(np * 4) : new Uint16Array(z.buffer.slice(z.byteOffset + np * 4, z.byteOffset + np * 4 + cnt * 2));
          if (idx.length !== cnt) throw new Error('GSZ: index count');
          if (off % 4 === 0) { const o32 = new Uint32Array(out, off, cnt); for (let j = 0; j < cnt; j++) o32[j] = pal[idx[j]]; }
          else { const pb = new Uint8Array(pal.buffer); for (let j = 0; j < cnt; j++) o8.set(pb.subarray(idx[j] * 4, idx[j] * 4 + 4), off + j * 4); }
          return;
        }
        throw new Error('GSZ: segment kind ' + kind);
      })());
    }
    if (o !== rawLen || p !== b.length) throw new Error('GSZ: segment table');
    await Promise.all(jobs);
    if (GSZ.verify && crc32(o8) !== crc) throw new Error('GSZ: crc');
    return out;
  }
  GSZ.decode = decode; GSZ.isGsz = u8 => isGsz(u8);
  const of = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const r = await of(input, init);
    let path;
    try { path = new URL(typeof input === 'string' ? input : input && input.url || String(input), location.href).pathname; } catch (e) { return r; }
    if (!r.ok || !want(path)) return r;
    const buf = await r.arrayBuffer();
    const u8 = new Uint8Array(buf);
    let body = buf;
    if (isGsz(u8)) {
      const t0 = performance.now();
      try { body = await decode(buf); } catch (e) { GSZ.errors++; console.error('gsz.js: ' + path + ': ' + e.message); throw e; }
      GSZ.files++; GSZ.ms += performance.now() - t0; GSZ.bytesIn += buf.byteLength; GSZ.bytesOut += body.byteLength;
    }
    const h = new Headers(r.headers); h.delete('content-length'); h.delete('content-encoding');
    const res = new Response(body, {status: r.status, statusText: r.statusText, headers: h});
    try { Object.defineProperty(res, 'url', {value: r.url}); } catch (e) {}
    return res;
  };
})();
