import zlib from 'node:zlib';

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crcBuf]);
}

function parseHex(hex, fallback) {
  const s = String(hex || '').replace(/^#/, '').trim();
  if (s.length !== 6) return fallback;
  const v = parseInt(s, 16);
  if (Number.isNaN(v)) return fallback;
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export function renderQRPNG(qr, pixelSize = 512, fgHex = '#0f172a', bgHex = '#ffffff') {
  const px = Math.max(128, Math.min(2048, Number(pixelSize) || 512));
  const fg = parseHex(fgHex, [15, 23, 42]);
  const bg = parseHex(bgHex, [255, 255, 255]);
  const quiet = 4;
  const total = qr.size + quiet * 2;
  const scale = Math.max(1, Math.floor(px / total));
  const dim = total * scale;

  const stride = 1 + dim * 3;
  const raw = Buffer.alloc(stride * dim);
  for (let y = 0; y < dim; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // filter: None
    const my = Math.floor(y / scale) - quiet;
    for (let x = 0; x < dim; x++) {
      const mx = Math.floor(x / scale) - quiet;
      const dark = mx >= 0 && mx < qr.size && my >= 0 && my < qr.size && qr.modules[my][mx];
      const c = dark ? fg : bg;
      const o = rowOff + 1 + x * 3;
      raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(dim, 0);
  ihdr.writeUInt32BE(dim, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
