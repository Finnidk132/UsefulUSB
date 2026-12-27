/* UsefulUSB Pure-JS QR Code Generator (Byte mode UTF-8, Versions 1-10, ECC L/M/Q/H) */
window.UsefulQR = (function () {
  const SPECS = [
    null,
    { total: 26, ecc: [7, 10, 13, 17], blk: [1, 1, 1, 1], align: [] },
    { total: 44, ecc: [10, 16, 22, 28], blk: [1, 1, 1, 1], align: [6, 18] },
    { total: 70, ecc: [15, 26, 18, 22], blk: [1, 1, 2, 2], align: [6, 22] },
    { total: 100, ecc: [20, 18, 26, 16], blk: [1, 2, 2, 4], align: [6, 26] },
    { total: 134, ecc: [26, 24, 18, 22], blk: [1, 2, 4, 4], align: [6, 30] },
    { total: 172, ecc: [18, 16, 24, 28], blk: [2, 4, 4, 4], align: [6, 34] },
    { total: 196, ecc: [20, 18, 18, 26], blk: [2, 4, 6, 5], align: [6, 22, 38] },
    { total: 242, ecc: [24, 22, 22, 26], blk: [2, 4, 6, 6], align: [6, 24, 42] },
    { total: 292, ecc: [30, 22, 20, 24], blk: [2, 5, 8, 8], align: [6, 26, 46] },
    { total: 346, ecc: [18, 26, 24, 28], blk: [4, 5, 8, 8], align: [6, 28, 50] }
  ];
  const ECC_MAP = { L: 0, M: 1, Q: 2, H: 3 };
  const FORMAT_ECC = [1, 0, 3, 2];

  function wifiPayload(ssid, password, auth, hidden) {
    const esc = s => String(s || '').replace(/([\\;,:"])/g, '\\$1');
    auth = String(auth || 'WPA').toUpperCase();
    const h = hidden ? 'true' : 'false';
    if (auth === 'NOPASS') return `WIFI:T:nopass;S:${esc(ssid)};H:${h};;`;
    return `WIFI:T:${auth};S:${esc(ssid)};P:${esc(password)};H:${h};;`;
  }

  function gfMul(a, b) {
    let r = 0;
    for (let i = 0; i < 8; i++) {
      if (b & 1) r ^= a;
      const hi = a & 0x80;
      a = (a << 1) & 0xff;
      if (hi) a ^= 0x1d;
      b >>= 1;
    }
    return r;
  }

  function rsGen(deg) {
    const poly = new Uint8Array(deg);
    poly[deg - 1] = 1;
    let root = 1;
    for (let i = 0; i < deg; i++) {
      for (let j = 0; j < deg; j++) {
        poly[j] = gfMul(poly[j], root);
        if (j + 1 < deg) poly[j] ^= poly[j + 1];
      }
      root = gfMul(root, 2);
    }
    return poly;
  }

  function rsEncode(data, deg) {
    const gen = rsGen(deg);
    const rem = new Uint8Array(deg);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      rem.copyWithin(0, 1);
      rem[deg - 1] = 0;
      for (let j = 0; j < deg; j++) rem[j] ^= gfMul(gen[j], factor);
    }
    return rem;
  }

  function encode(text, eccName = 'M') {
    const ecc = ECC_MAP[String(eccName).toUpperCase()] ?? 1;
    const data = new TextEncoder().encode(text);
    let ver = 0;
    for (let v = 1; v <= 10; v++) {
      const sp = SPECS[v];
      const cap = sp.total - sp.ecc[ecc] * sp.blk[ecc];
      const lenBits = v >= 10 ? 16 : 8;
      if (4 + lenBits + data.length * 8 <= cap * 8) { ver = v; break; }
    }
    if (!ver) throw new Error('Text ist zu lang für einen QR-Code (max. ca. 270 Bytes bei Level L).');
    const sp = SPECS[ver];
    const numBlocks = sp.blk[ecc];
    const eccLen = sp.ecc[ecc];
    const dataCap = sp.total - eccLen * numBlocks;

    const bits = [];
    const push = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    push(0b0100, 4);
    push(data.length, ver >= 10 ? 16 : 8);
    for (const b of data) push(b, 8);
    const rem = Math.min(4, dataCap * 8 - bits.length);
    push(0, rem);
    if (bits.length % 8) push(0, 8 - (bits.length % 8));
    const pad = [0xec, 0x11];
    for (let i = 0; bits.length < dataCap * 8; i++) push(pad[i % 2], 8);
    const dataBytes = new Uint8Array(dataCap);
    for (let i = 0; i < bits.length; i++) if (bits[i]) dataBytes[i >> 3] |= 1 << (7 - (i & 7));

    const shortLen = Math.floor(dataCap / numBlocks);
    const numLong = dataCap % numBlocks;
    const numShort = numBlocks - numLong;
    const dBlks = [], eBlks = [];
    let off = 0;
    for (let i = 0; i < numBlocks; i++) {
      const bl = shortLen + (i >= numShort ? 1 : 0);
      const blk = dataBytes.subarray(off, off + bl);
      off += bl;
      dBlks.push(blk);
      eBlks.push(rsEncode(blk, eccLen));
    }
    const finalBytes = [];
    for (let c = 0; c < shortLen + (numLong ? 1 : 0); c++) {
      for (let b = 0; b < numBlocks; b++) if (c < dBlks[b].length) finalBytes.push(dBlks[b][c]);
    }
    for (let c = 0; c < eccLen; c++) {
      for (let b = 0; b < numBlocks; b++) finalBytes.push(eBlks[b][c]);
    }

    const size = 17 + 4 * ver;
    const makeGrid = () => Array.from({ length: size }, () => new Array(size).fill(false));
    const m = makeGrid(), f = makeGrid();

    const finder = (x0, y0) => {
      for (let dy = -1; dy <= 7; dy++) for (let dx = -1; dx <= 7; dx++) {
        const x = x0 + dx, y = y0 + dy;
        if (x < 0 || x >= size || y < 0 || y >= size) continue;
        f[y][x] = true;
        if (dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6) {
          m[y][x] = dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4);
        }
      }
    };
    finder(0, 0); finder(size - 7, 0); finder(0, size - 7);
    for (let i = 8; i < size - 8; i++) {
      m[6][i] = m[i][6] = i % 2 === 0;
      f[6][i] = f[i][6] = true;
    }
    for (const cy of sp.align) for (const cx of sp.align) {
      if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        f[cy + dy][cx + dx] = true;
        m[cy + dy][cx + dx] = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
      }
    }
    m[4 * ver + 9][8] = true; f[4 * ver + 9][8] = true;
    for (let i = 0; i <= 8; i++) f[8][i] = f[i][8] = true;
    for (let i = 0; i < 8; i++) f[8][size - 1 - i] = f[size - 1 - i][8] = true;
    if (ver >= 7) {
      let remV = ver;
      for (let i = 0; i < 12; i++) remV = (remV << 1) ^ ((remV >> 11) * 0x1f25);
      const vb = (ver << 12) | remV;
      for (let i = 0; i < 18; i++) {
        const bit = ((vb >> i) & 1) !== 0;
        const a = size - 11 + (i % 3), b = Math.floor(i / 3);
        m[a][b] = m[b][a] = bit; f[a][b] = f[b][a] = true;
      }
    }
    let idx = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!f[y][x] && idx < finalBytes.length * 8) {
          m[y][x] = ((finalBytes[idx >> 3] >> (7 - (idx & 7))) & 1) !== 0;
          idx++;
        }
      }
    }
    const maskFn = (mask, x, y) => [
      (x + y) % 2 === 0, y % 2 === 0, x % 3 === 0, (x + y) % 3 === 0,
      (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
      ((x * y) % 2) + ((x * y) % 3) === 0,
      (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
      (((x + y) % 2) + ((x * y) % 3)) % 2 === 0
    ][mask];
    const drawFmt = (grid, mask) => {
      const d = (FORMAT_ECC[ecc] << 3) | mask;
      let r = d;
      for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >> 9) * 0x537);
      const fb = ((d << 10) | r) ^ 0x5412;
      for (let i = 0; i <= 5; i++) grid[8][i] = ((fb >> i) & 1) !== 0;
      grid[8][7] = ((fb >> 6) & 1) !== 0; grid[8][8] = ((fb >> 7) & 1) !== 0; grid[7][8] = ((fb >> 8) & 1) !== 0;
      for (let i = 9; i < 15; i++) grid[14 - i][8] = ((fb >> i) & 1) !== 0;
      for (let i = 0; i < 8; i++) grid[size - 1 - i][8] = ((fb >> i) & 1) !== 0;
      for (let i = 8; i < 15; i++) grid[8][size - 15 + i] = ((fb >> i) & 1) !== 0;
    };
    const penalty = g => {
      let p = 0, dark = 0;
      for (let y = 0; y < size; y++) {
        let run = 1;
        for (let x = 0; x < size; x++) {
          if (g[y][x]) dark++;
          if (x > 0) {
            if (g[y][x] === g[y][x - 1]) { run++; if (run === 5) p += 3; else if (run > 5) p++; }
            else run = 1;
          }
          if (y < size - 1 && x < size - 1 && g[y][x] === g[y][x + 1] && g[y][x] === g[y + 1][x] && g[y][x] === g[y + 1][x + 1]) p += 3;
        }
      }
      for (let x = 0; x < size; x++) {
        let run = 1;
        for (let y = 1; y < size; y++) {
          if (g[y][x] === g[y - 1][x]) { run++; if (run === 5) p += 3; else if (run > 5) p++; }
          else run = 1;
        }
      }
      p += Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
      return p;
    };
    let bestMask = 0, bestPen = 1e9;
    for (let k = 0; k < 8; k++) {
      const c = m.map(r => r.slice());
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!f[y][x] && maskFn(k, x, y)) c[y][x] = !c[y][x];
      drawFmt(c, k);
      const pen = penalty(c);
      if (pen < bestPen) { bestPen = pen; bestMask = k; }
    }
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!f[y][x] && maskFn(bestMask, x, y)) m[y][x] = !m[y][x];
    drawFmt(m, bestMask);
    return { version: ver, size, modules: m };
  }

  function toSVG(qr, px = 280, fg = '#0f172a', bg = '#ffffff') {
    const q = 4, total = qr.size + q * 2;
    let d = '';
    for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) {
      if (qr.modules[y][x]) d += `M${x + q},${y + q}h1v1h-1z`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${px}" height="${px}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="${bg}"/><path fill="${fg}" d="${d}"/></svg>`;
  }

  function toPNGDataURL(qr, px = 512, fg = '#0f172a', bg = '#ffffff') {
    const q = 4, total = qr.size + q * 2;
    const scale = Math.max(1, Math.floor(px / total));
    const dim = total * scale;
    const cv = document.createElement('canvas');
    cv.width = dim; cv.height = dim;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, dim, dim);
    ctx.fillStyle = fg;
    for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) {
      if (qr.modules[y][x]) ctx.fillRect((x + q) * scale, (y + q) * scale, scale, scale);
    }
    return cv.toDataURL('image/png');
  }

  return { encode, wifiPayload, toSVG, toPNGDataURL };
})();
