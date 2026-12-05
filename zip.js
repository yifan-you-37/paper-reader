// Minimal ZIP reader (stored + deflate, zip64-aware). Uses native DecompressionStream.
const VIDRE = /\.(mp4|m4v|mov|webm|avi|mkv|mpe?g|wmv|ogv)$/i;
function zipList(buf) {
  const dv = new DataView(buf), n = buf.byteLength;
  const u16 = o => dv.getUint16(o, true), u32 = o => dv.getUint32(o, true);
  const u64 = o => u32(o) + u32(o + 4) * 4294967296;
  let e = -1;
  for (let i = n - 22; i >= Math.max(0, n - 65557); i--) if (u32(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('not a zip file');
  let count = u16(e + 10), off = u32(e + 16);
  if (off === 0xffffffff || count === 0xffff) {
    const loc = e - 20;
    if (loc >= 0 && u32(loc) === 0x07064b50) { const z = u64(loc + 8); count = u64(z + 32); off = u64(z + 48); }
  }
  const td = new TextDecoder(), out = [];
  for (let k = 0, p = off; k < count; k++) {
    if (u32(p) !== 0x02014b50) break;
    const flags = u16(p + 8), method = u16(p + 10), nl = u16(p + 28), xl = u16(p + 30), cl = u16(p + 32);
    let csize = u32(p + 20), usize = u32(p + 24), loff = u32(p + 42);
    const name = td.decode(new Uint8Array(buf, p + 46, nl));
    let x = p + 46 + nl; const xe = x + xl;
    while (x + 4 <= xe) {
      const id = u16(x), sz = u16(x + 2);
      if (id === 1) {
        let q = x + 4;
        if (usize === 0xffffffff) { usize = u64(q); q += 8; }
        if (csize === 0xffffffff) { csize = u64(q); q += 8; }
        if (loff === 0xffffffff) { loff = u64(q); }
      }
      x += 4 + sz;
    }
    out.push({ name, flags, method, csize, usize, loff });
    p += 46 + nl + xl + cl;
  }
  return out;
}
async function zipExtract(buf, en) {
  const dv = new DataView(buf);
  const s = en.loff + 30 + dv.getUint16(en.loff + 26, true) + dv.getUint16(en.loff + 28, true);
  const raw = new Blob([new Uint8Array(buf, s, en.csize)]);
  if (en.method === 0) return raw;
  if (en.method === 8) return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
  throw new Error('unsupported compression');
}
function zipVideos(list) {
  return list.filter(z => VIDRE.test(z.name) && !(z.flags & 1) && !/(^|\/)(__MACOSX\/|\._)/.test(z.name));
}

// File names from just the end of a zip (its central directory), e.g. from a Range request for the last 64 KB.
function zipNamesFromTail(buf) {
  const dv = new DataView(buf), n = buf.byteLength;
  const u16 = o => dv.getUint16(o, true), u32 = o => dv.getUint32(o, true);
  let e = -1;
  for (let i = n - 22; i >= 0; i--) if (u32(i) === 0x06054b50) { e = i; break; }
  if (e < 0) return null;
  const count = u16(e + 10), size = u32(e + 12);
  if (count === 0xffff || size === 0xffffffff) return null;       // zip64: give up, decide later
  let p = e - size;
  if (p < 0) return null;
  const td = new TextDecoder(), names = [];
  for (let k = 0; k < count; k++) {
    if (p + 46 > n || u32(p) !== 0x02014b50) break;
    const nl = u16(p + 28), xl = u16(p + 30), cl = u16(p + 32);
    names.push(td.decode(new Uint8Array(buf, p + 46, nl)));
    p += 46 + nl + xl + cl;
  }
  return names;
}
