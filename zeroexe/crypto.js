/* UsefulUSB Pure-JS Crypto Engine — works 100% offline on file:// (no crypto.subtle required!) */
window.UsefulCrypto = (function () {
  const utf8Enc = new TextEncoder();
  const utf8Dec = new TextDecoder();

  function toBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (typeof input === 'string') return utf8Enc.encode(input);
    return new Uint8Array(input);
  }

  function bytesToHex(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) {
      s += bytes[i].toString(16).padStart(2, '0');
    }
    return s;
  }

  function hexToBytes(hex) {
    const clean = hex.trim().replace(/^0x/i, '');
    const out = new Uint8Array(clean.length >> 1);
    for (let i = 0; i < out.length; i++) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  function randomBytes(n) {
    const out = new Uint8Array(n);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(out);
    } else {
      throw new Error('Kein sicherer Zufallszahlengenerator verfügbar.');
    }
    return out;
  }

  function randInt(max) {
    const limit = Math.floor(0x100000000 / max) * max;
    const buf = new Uint32Array(1);
    while (true) {
      crypto.getRandomValues(buf);
      if (buf[0] < limit) return buf[0] % max;
    }
  }

  /* ---- SHA-256 ---- */
  const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  const sha256W = new Uint32Array(64);

  function sha256Compress(state, block, off) {
    const w = sha256W;
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = (block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3];
    }
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15], w2 = w[i - 2];
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = state[0], b = state[1], c = state[2], d = state[3];
    let e = state[4], f = state[5], g = state[6], h = state[7];
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    state[0] = (state[0] + a) | 0; state[1] = (state[1] + b) | 0;
    state[2] = (state[2] + c) | 0; state[3] = (state[3] + d) | 0;
    state[4] = (state[4] + e) | 0; state[5] = (state[5] + f) | 0;
    state[6] = (state[6] + g) | 0; state[7] = (state[7] + h) | 0;
  }

  function sha256Bytes(input) {
    const data = toBytes(input);
    const state = new Int32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ]);
    const len = data.length;
    const rem = len % 64;
    const padLen = (rem < 56 ? 56 : 120) - rem;
    const full = len - rem;
    for (let i = 0; i < full; i += 64) sha256Compress(state, data, i);
    const tail = new Uint8Array(rem + padLen + 8);
    tail.set(data.subarray(full), 0);
    tail[rem] = 0x80;
    const bitLen = len * 8;
    const dv = new DataView(tail.buffer);
    dv.setUint32(tail.length - 8, Math.floor(bitLen / 0x100000000), false);
    dv.setUint32(tail.length - 4, bitLen >>> 0, false);
    for (let i = 0; i < tail.length; i += 64) sha256Compress(state, tail, i);
    const out = new Uint8Array(32);
    const odv = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) odv.setUint32(i * 4, state[i] >>> 0, false);
    return out;
  }

  /* ---- Fast HMAC-SHA256 & PBKDF2-HMAC-SHA256 (precomputed ipad/opad state) ---- */
  function hmacSha256Pre(keyInput) {
    let key = toBytes(keyInput);
    if (key.length > 64) key = sha256Bytes(key);
    const ipad = new Uint8Array(64);
    const opad = new Uint8Array(64);
    for (let i = 0; i < 64; i++) {
      const kb = i < key.length ? key[i] : 0;
      ipad[i] = kb ^ 0x36;
      opad[i] = kb ^ 0x5c;
    }
    const innerState = new Int32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ]);
    const outerState = new Int32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ]);
    sha256Compress(innerState, ipad, 0);
    sha256Compress(outerState, opad, 0);
    return { innerState, outerState };
  }

  function hmacSha256Bytes(key, msg) {
    const pre = hmacSha256Pre(key);
    const m = toBytes(msg);
    const inner = new Int32Array(pre.innerState);
    const totalInner = 64 + m.length;
    const rem = m.length % 64;
    const padLen = (rem < 56 ? 56 : 120) - rem;
    const full = m.length - rem;
    for (let i = 0; i < full; i += 64) sha256Compress(inner, m, i);
    const tail = new Uint8Array(rem + padLen + 8);
    tail.set(m.subarray(full), 0);
    tail[rem] = 0x80;
    const dv = new DataView(tail.buffer);
    const bits = totalInner * 8;
    dv.setUint32(tail.length - 8, Math.floor(bits / 0x100000000), false);
    dv.setUint32(tail.length - 4, bits >>> 0, false);
    for (let i = 0; i < tail.length; i += 64) sha256Compress(inner, tail, i);

    const outerBlock = new Uint8Array(64);
    const obv = new DataView(outerBlock.buffer);
    for (let i = 0; i < 8; i++) obv.setUint32(i * 4, inner[i] >>> 0, false);
    outerBlock[32] = 0x80;
    obv.setUint32(60, (64 + 32) * 8, false);
    const outer = new Int32Array(pre.outerState);
    sha256Compress(outer, outerBlock, 0);

    const out = new Uint8Array(32);
    const odv = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) odv.setUint32(i * 4, outer[i] >>> 0, false);
    return out;
  }

  function pbkdf2Sha256(password, salt, iterations = 200000, dkLen = 32) {
    const pre = hmacSha256Pre(toBytes(password));
    const s = toBytes(salt);
    const blocks = Math.ceil(dkLen / 32);
    const dk = new Uint8Array(blocks * 32);
    const inBlock = new Uint8Array(64);
    const outBlock = new Uint8Array(64);
    inBlock[32] = 0x80;
    outBlock[32] = 0x80;
    const inDv = new DataView(inBlock.buffer);
    const outDv = new DataView(outBlock.buffer);
    inDv.setUint32(60, (64 + 32) * 8, false);
    outDv.setUint32(60, (64 + 32) * 8, false);

    const st = new Int32Array(8);
    const u = new Int32Array(8);
    const t = new Int32Array(8);

    for (let b = 1; b <= blocks; b++) {
      const saltPlusIdx = new Uint8Array(s.length + 4);
      saltPlusIdx.set(s, 0);
      new DataView(saltPlusIdx.buffer).setUint32(s.length, b, false);
      const u1 = hmacSha256Bytes(password, saltPlusIdx);
      const u1dv = new DataView(u1.buffer);
      for (let i = 0; i < 8; i++) {
        u[i] = u1dv.getInt32(i * 4, false);
        t[i] = u[i];
      }
      for (let iter = 1; iter < iterations; iter++) {
        for (let i = 0; i < 8; i++) inDv.setInt32(i * 4, u[i], false);
        st.set(pre.innerState);
        sha256Compress(st, inBlock, 0);
        for (let i = 0; i < 8; i++) outDv.setInt32(i * 4, st[i], false);
        st.set(pre.outerState);
        sha256Compress(st, outBlock, 0);
        for (let i = 0; i < 8; i++) {
          u[i] = st[i];
          t[i] ^= st[i];
        }
      }
      const dkDv = new DataView(dk.buffer);
      for (let i = 0; i < 8; i++) dkDv.setInt32((b - 1) * 32 + i * 4, t[i], false);
    }
    return dk.subarray(0, dkLen);
  }

  /* ---- SHA-1 ---- */
  function sha1Bytes(input) {
    const data = toBytes(input);
    const len = data.length;
    const rem = len % 64;
    const padLen = (rem < 56 ? 56 : 120) - rem;
    const padded = new Uint8Array(len + padLen + 8);
    padded.set(data, 0);
    padded[len] = 0x80;
    const dv = new DataView(padded.buffer);
    dv.setUint32(padded.length - 8, Math.floor((len * 8) / 0x100000000), false);
    dv.setUint32(padded.length - 4, (len * 8) >>> 0, false);

    let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
    const w = new Uint32Array(80);
    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 80; i++) {
        const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16];
        w[i] = (x << 1) | (x >>> 31);
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4;
      for (let i = 0; i < 80; i++) {
        let f, k;
        if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
        else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
        else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
        else { f = b ^ c ^ d; k = 0xca62c1d6; }
        const tmp = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) | 0;
        e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = tmp;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
    }
    const out = new Uint8Array(20);
    const odv = new DataView(out.buffer);
    odv.setUint32(0, h0 >>> 0, false); odv.setUint32(4, h1 >>> 0, false);
    odv.setUint32(8, h2 >>> 0, false); odv.setUint32(12, h3 >>> 0, false);
    odv.setUint32(16, h4 >>> 0, false);
    return out;
  }

  /* ---- MD5 ---- */
  const MD5_S = [
    7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,
    5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
    4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,
    6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21
  ];
  const MD5_K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;

  function md5Bytes(input) {
    const data = toBytes(input);
    const len = data.length;
    const rem = len % 64;
    const padLen = (rem < 56 ? 56 : 120) - rem;
    const padded = new Uint8Array(len + padLen + 8);
    padded.set(data, 0);
    padded[len] = 0x80;
    const dv = new DataView(padded.buffer);
    dv.setUint32(padded.length - 8, (len * 8) >>> 0, true);
    dv.setUint32(padded.length - 4, Math.floor((len * 8) / 0x100000000), true);

    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    const m = new Uint32Array(16);
    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i++) m[i] = dv.getUint32(off + i * 4, true);
      let a = a0, b = b0, c = c0, d = d0;
      for (let i = 0; i < 64; i++) {
        let f, g;
        if (i < 16) { f = (b & c) | (~b & d); g = i; }
        else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
        else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
        else { f = c ^ (b | ~d); g = (7 * i) % 16; }
        f = (f + a + MD5_K[i] + m[g]) | 0;
        a = d; d = c; c = b;
        b = (b + ((f << MD5_S[i]) | (f >>> (32 - MD5_S[i])))) | 0;
      }
      a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
    }
    const out = new Uint8Array(16);
    const odv = new DataView(out.buffer);
    odv.setUint32(0, a0 >>> 0, true); odv.setUint32(4, b0 >>> 0, true);
    odv.setUint32(8, c0 >>> 0, true); odv.setUint32(12, d0 >>> 0, true);
    return out;
  }

  /* ---- SHA-512 (BigInt 64-bit, pure JS) ---- */
  const MASK64 = 0xffffffffffffffffn;
  const SHA512_K = [
    0x428a2f98d728ae22n,0x7137449123ef65cdn,0xb5c0fbcfec4d3b2fn,0xe9b5dba58189dbbcn,
    0x3956c25bf348b538n,0x59f111f1b605d019n,0x923f82a4af194f9bn,0xab1c5ed5da6d8118n,
    0xd807aa98a3030242n,0x12835b0145706fben,0x243185be4ee4b28cn,0x550c7dc3d5ffb4e2n,
    0x72be5d74f27b896fn,0x80deb1fe3b1696b1n,0x9bdc06a725c71235n,0xc19bf174cf692694n,
    0xe49b69c19ef14ad2n,0xefbe4786384f25e3n,0x0fc19dc68b8cd5b5n,0x240ca1cc77ac9c65n,
    0x2de92c6f592b0275n,0x4a7484aa6ea6e483n,0x5cb0a9dcbd41fbd4n,0x76f988da831153b5n,
    0x983e5152ee66dfabn,0xa831c66d2db43210n,0xb00327c898fb213fn,0xbf597fc7beef0ee4n,
    0xc6e00bf33da88fc2n,0xd5a79147930aa725n,0x06ca6351e003826fn,0x142929670a0e6e70n,
    0x27b70a8546d22ffcn,0x2e1b21385c26c926n,0x4d2c6dfc5ac42aedn,0x53380d139d95b3dfn,
    0x650a73548baf63den,0x766a0abb3c77b2a8n,0x81c2c92e47edaee6n,0x92722c851482353bn,
    0xa2bfe8a14cf10364n,0xa81a664bbc423001n,0xc24b8b70d0f89791n,0xc76c51a30654be30n,
    0xd192e819d6ef5218n,0xd69906245565a910n,0xf40e35855771202an,0x106aa07032bbd1b8n,
    0x19a4c116b8d2d0c8n,0x1e376c085141ab53n,0x2748774cdf8eeb99n,0x34b0bcb5e19b48a8n,
    0x391c0cb3c5c95a63n,0x4ed8aa4ae3418acbn,0x5b9cca4f7763e373n,0x682e6ff3d6b2b8a3n,
    0x748f82ee5defb2fcn,0x78a5636f43172f60n,0x84c87814a1f0ab72n,0x8cc702081a6439ecn,
    0x90befffa23631e28n,0xa4506cebde82bde9n,0xbef9a3f7b2c67915n,0xc67178f2e372532bn,
    0xca273eceea26619cn,0xd186b8c721c0c207n,0xeada7dd6cde0eb1en,0xf57d4f7fee6ed178n,
    0x06f067aa72176fban,0x0a637dc5a2c898a6n,0x113f9804bef90daen,0x1b710b35131c471bn,
    0x28db77f523047d84n,0x32caab7b40c72493n,0x3c9ebe0a15c9bebcn,0x431d67c49c100d4cn,
    0x4cc5d4becb3e42b6n,0x597f299cfc657e2an,0x5fcb6fab3ad6faecn,0x6c44198c4a475817n
  ];
  const ror64 = (x, n) => ((x >> BigInt(n)) | (x << BigInt(64 - n))) & MASK64;

  function sha512Bytes(input) {
    const data = toBytes(input);
    const len = data.length;
    const rem = len % 128;
    const padLen = (rem < 112 ? 112 : 240) - rem;
    const padded = new Uint8Array(len + padLen + 16);
    padded.set(data, 0);
    padded[len] = 0x80;
    const dv = new DataView(padded.buffer);
    dv.setBigUint64(padded.length - 8, BigInt(len) * 8n, false);

    let H = [
      0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
      0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n
    ];
    const w = new Array(80);
    for (let off = 0; off < padded.length; off += 128) {
      for (let i = 0; i < 16; i++) w[i] = dv.getBigUint64(off + i * 8, false);
      for (let i = 16; i < 80; i++) {
        const s0 = ror64(w[i - 15], 1) ^ ror64(w[i - 15], 8) ^ (w[i - 15] >> 7n);
        const s1 = ror64(w[i - 2], 19) ^ ror64(w[i - 2], 61) ^ (w[i - 2] >> 6n);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) & MASK64;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 80; i++) {
        const S1 = ror64(e, 14) ^ ror64(e, 18) ^ ror64(e, 41);
        const ch = (e & f) ^ ((~e & MASK64) & g);
        const temp1 = (h + S1 + ch + SHA512_K[i] + w[i]) & MASK64;
        const S0 = ror64(a, 28) ^ ror64(a, 34) ^ ror64(a, 39);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) & MASK64;
        h = g; g = f; f = e; e = (d + temp1) & MASK64;
        d = c; c = b; b = a; a = (temp1 + temp2) & MASK64;
      }
      H = [
        (H[0] + a) & MASK64, (H[1] + b) & MASK64, (H[2] + c) & MASK64, (H[3] + d) & MASK64,
        (H[4] + e) & MASK64, (H[5] + f) & MASK64, (H[6] + g) & MASK64, (H[7] + h) & MASK64
      ];
    }
    const out = new Uint8Array(64);
    const odv = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) odv.setBigUint64(i * 8, H[i], false);
    return out;
  }

  /* ---- AES-256 (FIPS-197) ---- */
  const AES_SBOX = new Uint8Array(256);
  const AES_RCON = [0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36];
  (function initAES() {
    const gfMul = (a, b) => {
      let p = 0;
      for (let i = 0; i < 8; i++) {
        if (b & 1) p ^= a;
        const hi = a & 0x80;
        a = (a << 1) & 0xff;
        if (hi) a ^= 0x1b;
        b >>= 1;
      }
      return p;
    };
    const gfInv = a => {
      if (a === 0) return 0;
      let r = 1, base = a, exp = 254;
      while (exp > 0) {
        if (exp & 1) r = gfMul(r, base);
        base = gfMul(base, base);
        exp >>= 1;
      }
      return r;
    };
    for (let i = 0; i < 256; i++) {
      const inv = gfInv(i);
      let s = inv ^ ((inv << 1) | (inv >>> 7)) ^ ((inv << 2) | (inv >>> 6)) ^ ((inv << 3) | (inv >>> 5)) ^ ((inv << 4) | (inv >>> 4)) ^ 0x63;
      AES_SBOX[i] = s & 0xff;
    }
  })();

  function aesXtime(a) { return ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 0xff; }

  function aes256ExpandKey(key) {
    const rk = new Uint8Array(240); // 15 * 16
    rk.set(key.subarray(0, 32), 0);
    let bytes = 32, rconIdx = 0;
    const tmp = new Uint8Array(4);
    while (bytes < 240) {
      tmp[0] = rk[bytes - 4]; tmp[1] = rk[bytes - 3]; tmp[2] = rk[bytes - 2]; tmp[3] = rk[bytes - 1];
      if (bytes % 32 === 0) {
        const t = tmp[0];
        tmp[0] = AES_SBOX[tmp[1]] ^ AES_RCON[rconIdx++];
        tmp[1] = AES_SBOX[tmp[2]];
        tmp[2] = AES_SBOX[tmp[3]];
        tmp[3] = AES_SBOX[t];
      } else if (bytes % 32 === 16) {
        tmp[0] = AES_SBOX[tmp[0]]; tmp[1] = AES_SBOX[tmp[1]];
        tmp[2] = AES_SBOX[tmp[2]]; tmp[3] = AES_SBOX[tmp[3]];
      }
      for (let i = 0; i < 4; i++) {
        rk[bytes] = rk[bytes - 32] ^ tmp[i];
        bytes++;
      }
    }
    return rk;
  }

  function aes256EncryptBlock(rk, inp, out) {
    const s = new Uint8Array(16);
    for (let i = 0; i < 16; i++) s[i] = inp[i] ^ rk[i];
    for (let round = 1; round <= 14; round++) {
      // SubBytes + ShiftRows
      const t0 = AES_SBOX[s[0]],  t1 = AES_SBOX[s[5]],  t2 = AES_SBOX[s[10]], t3 = AES_SBOX[s[15]];
      const t4 = AES_SBOX[s[4]],  t5 = AES_SBOX[s[9]],  t6 = AES_SBOX[s[14]], t7 = AES_SBOX[s[3]];
      const t8 = AES_SBOX[s[8]],  t9 = AES_SBOX[s[13]], t10 = AES_SBOX[s[2]], t11 = AES_SBOX[s[7]];
      const t12 = AES_SBOX[s[12]],t13 = AES_SBOX[s[1]], t14 = AES_SBOX[s[6]], t15 = AES_SBOX[s[11]];
      const ro = round * 16;
      if (round < 14) {
        const mix = (c0, c1, c2, c3, o) => {
          const x = c0 ^ c1 ^ c2 ^ c3;
          s[o]     = c0 ^ x ^ aesXtime(c0 ^ c1) ^ rk[ro + o];
          s[o + 1] = c1 ^ x ^ aesXtime(c1 ^ c2) ^ rk[ro + o + 1];
          s[o + 2] = c2 ^ x ^ aesXtime(c2 ^ c3) ^ rk[ro + o + 2];
          s[o + 3] = c3 ^ x ^ aesXtime(c3 ^ c0) ^ rk[ro + o + 3];
        };
        mix(t0, t1, t2, t3, 0);
        mix(t4, t5, t6, t7, 4);
        mix(t8, t9, t10, t11, 8);
        mix(t12, t13, t14, t15, 12);
      } else {
        s[0] = t0 ^ rk[ro];      s[1] = t1 ^ rk[ro + 1];  s[2] = t2 ^ rk[ro + 2];   s[3] = t3 ^ rk[ro + 3];
        s[4] = t4 ^ rk[ro + 4];  s[5] = t5 ^ rk[ro + 5];  s[6] = t6 ^ rk[ro + 6];   s[7] = t7 ^ rk[ro + 7];
        s[8] = t8 ^ rk[ro + 8];  s[9] = t9 ^ rk[ro + 9];  s[10] = t10 ^ rk[ro + 10]; s[11] = t11 ^ rk[ro + 11];
        s[12] = t12 ^ rk[ro + 12]; s[13] = t13 ^ rk[ro + 13]; s[14] = t14 ^ rk[ro + 14]; s[15] = t15 ^ rk[ro + 15];
      }
    }
    out.set(s);
  }

  /* ---- GCM (NIST SP 800-38D) ---- */
  function gcmMul(x, y) {
    const z = new Uint8Array(16);
    const v = new Uint8Array(y);
    for (let i = 0; i < 16; i++) {
      let b = x[i];
      for (let bit = 7; bit >= 0; bit--) {
        if ((b >>> bit) & 1) {
          for (let j = 0; j < 16; j++) z[j] ^= v[j];
        }
        const lsb = v[15] & 1;
        for (let j = 15; j > 0; j--) v[j] = (v[j] >>> 1) | ((v[j - 1] & 1) << 7);
        v[0] >>>= 1;
        if (lsb) v[0] ^= 0xe1;
      }
    }
    return z;
  }

  function ghash(H, aad, ct) {
    let Y = new Uint8Array(16);
    const processBlocks = arr => {
      for (let off = 0; off < arr.length; off += 16) {
        for (let j = 0; j < 16 && off + j < arr.length; j++) Y[j] ^= arr[off + j];
        Y = gcmMul(Y, H);
      }
    };
    processBlocks(aad);
    processBlocks(ct);
    const lens = new Uint8Array(16);
    const dv = new DataView(lens.buffer);
    dv.setBigUint64(0, BigInt(aad.length) * 8n, false);
    dv.setBigUint64(8, BigInt(ct.length) * 8n, false);
    for (let j = 0; j < 16; j++) Y[j] ^= lens[j];
    return gcmMul(Y, H);
  }

  function gctrInc(counter) {
    for (let i = 15; i >= 12; i--) {
      counter[i] = (counter[i] + 1) & 0xff;
      if (counter[i] !== 0) break;
    }
  }

  function aes256GcmEncrypt(plaintext, key, nonce, aad = new Uint8Array(0)) {
    const rk = aes256ExpandKey(key);
    const H = new Uint8Array(16);
    aes256EncryptBlock(rk, new Uint8Array(16), H);

    const j0 = new Uint8Array(16);
    j0.set(nonce.subarray(0, 12), 0);
    j0[15] = 1;

    const ctr = new Uint8Array(j0);
    const stream = new Uint8Array(16);
    const ct = new Uint8Array(plaintext.length);
    for (let off = 0; off < plaintext.length; off += 16) {
      gctrInc(ctr);
      aes256EncryptBlock(rk, ctr, stream);
      for (let j = 0; j < 16 && off + j < plaintext.length; j++) {
        ct[off + j] = plaintext[off + j] ^ stream[j];
      }
    }
    const S = ghash(H, aad, ct);
    const tagMask = new Uint8Array(16);
    aes256EncryptBlock(rk, j0, tagMask);
    const out = new Uint8Array(ct.length + 16);
    out.set(ct, 0);
    for (let i = 0; i < 16; i++) out[ct.length + i] = S[i] ^ tagMask[i];
    return out;
  }

  function aes256GcmDecrypt(ctAndTag, key, nonce, aad = new Uint8Array(0)) {
    if (ctAndTag.length < 16) throw new Error('Verschlüsselte Daten zu kurz');
    const rk = aes256ExpandKey(key);
    const H = new Uint8Array(16);
    aes256EncryptBlock(rk, new Uint8Array(16), H);

    const ct = ctAndTag.subarray(0, ctAndTag.length - 16);
    const tag = ctAndTag.subarray(ctAndTag.length - 16);

    const j0 = new Uint8Array(16);
    j0.set(nonce.subarray(0, 12), 0);
    j0[15] = 1;

    const S = ghash(H, aad, ct);
    const tagMask = new Uint8Array(16);
    aes256EncryptBlock(rk, j0, tagMask);
    let diff = 0;
    for (let i = 0; i < 16; i++) diff |= (S[i] ^ tagMask[i]) ^ tag[i];
    if (diff !== 0) {
      throw new Error('Entschlüsselung fehlgeschlagen: falsches Passwort oder beschädigte Datei');
    }

    const ctr = new Uint8Array(j0);
    const stream = new Uint8Array(16);
    const pt = new Uint8Array(ct.length);
    for (let off = 0; off < ct.length; off += 16) {
      gctrInc(ctr);
      aes256EncryptBlock(rk, ctr, stream);
      for (let j = 0; j < 16 && off + j < ct.length; j++) {
        pt[off + j] = ct[off + j] ^ stream[j];
      }
    }
    return pt;
  }

  /* ---- UUSBENC1 format (100% compatible with Go internal/crypto/filecrypt.go!) ---- */
  const MAGIC = utf8Enc.encode('UUSBENC1');
  const ITER = 200000;

  function encryptUUSB(plainBytes, password) {
    if (!password) throw new Error('Passwort darf nicht leer sein');
    const salt = randomBytes(16);
    const nonce = randomBytes(12);
    const key = pbkdf2Sha256(password, salt, ITER, 32);
    const ctTag = aes256GcmEncrypt(toBytes(plainBytes), key, nonce, MAGIC);
    key.fill(0);
    const out = new Uint8Array(8 + 16 + 12 + ctTag.length);
    out.set(MAGIC, 0);
    out.set(salt, 8);
    out.set(nonce, 24);
    out.set(ctTag, 36);
    return out;
  }

  function decryptUUSB(blobBytes, password) {
    if (!password) throw new Error('Passwort darf nicht leer sein');
    const blob = toBytes(blobBytes);
    if (blob.length < 36 + 16) throw new Error('Datei ist zu klein oder keine gültige UsefulUSB-Verschlüsselung');
    for (let i = 0; i < 8; i++) {
      if (blob[i] !== MAGIC[i]) throw new Error('Ungültiges Dateiformat (UUSBENC1-Header fehlt)');
    }
    const salt = blob.subarray(8, 24);
    const nonce = blob.subarray(24, 36);
    const ctTag = blob.subarray(36);
    const key = pbkdf2Sha256(password, salt, ITER, 32);
    try {
      return aes256GcmDecrypt(ctTag, key, nonce, MAGIC);
    } finally {
      key.fill(0);
    }
  }

  function encryptUUSBWithKey(plainBytes, key, salt) {
    const nonce = randomBytes(12);
    const ctTag = aes256GcmEncrypt(toBytes(plainBytes), key, nonce, MAGIC);
    const out = new Uint8Array(8 + 16 + 12 + ctTag.length);
    out.set(MAGIC, 0);
    out.set(salt, 8);
    out.set(nonce, 24);
    out.set(ctTag, 36);
    return out;
  }

  function decryptUUSBWithKey(blobBytes, key) {
    const blob = toBytes(blobBytes);
    if (blob.length < 52) throw new Error('Ungültiges verschlüsseltes Format');
    for (let i = 0; i < 8; i++) {
      if (blob[i] !== MAGIC[i]) throw new Error('Ungültiger Header');
    }
    const nonce = blob.subarray(24, 36);
    const ctTag = blob.subarray(36);
    return aes256GcmDecrypt(ctTag, key, nonce, MAGIC);
  }

  function deriveUUSBKey(password, salt) {
    return pbkdf2Sha256(password, salt, ITER, 32);
  }

  /* ---- Password & German Passphrase Generator ---- */
  const GERMAN_WORDS = [
    "Alpen","Anker","Apfel","Atelier","Bahnhof","Balkon","Becher","Birke",
    "Blatt","Blume","Bogen","Brise","Brücke","Büro","Dachs","Dampf",
    "Donner","Drache","Echo","Eiche","Eisberg","Erde","Falke","Falter",
    "Farbe","Fels","Fenster","Feuer","Fichte","Fjord","Flocke","Fluss",
    "Fuchs","Funke","Garten","Gipfel","Glanz","Globus","Granit","Gras",
    "Hafen","Hammer","Harfe","Heimat","Herbst","Himmel","Hobel","Horizont",
    "Insel","Juwel","Kabel","Kaffee","Kaktus","Kanu","Kegel","Kerze",
    "Kiesel","Klang","Kompass","Koralle","Kranich","Kristall","Küste","Lampe",
    "Laterne","Leuchtturm","Libelle","Licht","Linde","Löwe","Magnet","Mandel",
    "Marmor","Mauer","Meise","Melodie","Meteor","Mond","Moos","Muschel",
    "Nebel","Nuss","Oase","Ozean","Palme","Papier","Pause","Perle",
    "Pfad","Pfeil","Pinie","Planet","Platine","Puder","Quelle","Rakete",
    "Rabe","Regen","Reise","Riff","Ring","Ritter","Robbe","Rose",
    "Rubin","Sand","Saphir","Schatten","Schiff","Schloss","Schnee","Schwalbe",
    "Segel","Seide","Silber","Smaragd","Sommer","Sonne","Spiegel","Stern",
    "Stift","Sturm","Tanne","Taube","Teich","Tempo","Tiger","Tinte",
    "Trommel","Tulpe","Turm","Ufer","Vulkan","Wachtel","Wald","Welle",
    "Wiese","Wind","Winter","Woge","Wolke","Wunder","Zebra","Zeder"
  ];

  function entropyToScore(entropy) {
    if (entropy < 35) return [0, 'Sehr schwach'];
    if (entropy < 50) return [1, 'Schwach'];
    if (entropy < 68) return [2, 'Mittel'];
    if (entropy < 90) return [3, 'Stark'];
    return [4, 'Sehr stark'];
  }

  function analyzePassword(pw) {
    if (!pw) return { password: '', entropy: 0, score: 0, label: 'Leer' };
    let l = false, u = false, d = false, s = false;
    for (const ch of pw) {
      if (ch >= 'a' && ch <= 'z') l = true;
      else if (ch >= 'A' && ch <= 'Z') u = true;
      else if (ch >= '0' && ch <= '9') d = true;
      else s = true;
    }
    const charset = (l ? 26 : 0) + (u ? 26 : 0) + (d ? 10 : 0) + (s ? 33 : 0) || 26;
    const entropy = Math.round([...pw].length * Math.log2(charset) * 10) / 10;
    const [score, label] = entropyToScore(entropy);
    return { password: pw, entropy, score, label };
  }

  function generatePassword({ length = 20, lowercase = true, uppercase = true, digits = true, symbols = true, noSimilar = false } = {}) {
    length = Math.max(4, Math.min(128, Number(length) || 20));
    const sim = new Set('il1Lo0O');
    const filt = str => noSimilar ? [...str].filter(c => !sim.has(c)).join('') : str;
    let pools = [];
    if (lowercase) pools.push(filt('abcdefghijklmnopqrstuvwxyz'));
    if (uppercase) pools.push(filt('ABCDEFGHIJKLMNOPQRSTUVWXYZ'));
    if (digits) pools.push(filt('0123456789'));
    if (symbols) pools.push(filt('!@#$%^&*()-_=+[]{};:,.?/'));
    if (!pools.length) pools = ['abcdefghijklmnopqrstuvwxyz', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '0123456789'];
    const all = pools.join('');
    const out = [];
    for (let i = 0; i < pools.length && i < length; i++) out.push(pools[i][randInt(pools[i].length)]);
    for (let i = out.length; i < length; i++) out.push(all[randInt(all.length)]);
    for (let i = out.length - 1; i > 0; i--) {
      const j = randInt(i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return analyzePassword(out.join(''));
  }

  function generatePassphrase({ words = 4, separator = '-', addNumber = true } = {}) {
    words = Math.max(3, Math.min(10, Number(words) || 4));
    separator = separator || '-';
    const picked = [];
    for (let i = 0; i < words; i++) picked.push(GERMAN_WORDS[randInt(GERMAN_WORDS.length)]);
    if (addNumber) picked.push(String(randInt(900) + 100));
    const pw = picked.join(separator);
    const ent = Math.round((words * Math.log2(GERMAN_WORDS.length) + (addNumber ? Math.log2(900) : 0)) * 10) / 10;
    const [score, label] = entropyToScore(ent);
    return { password: pw, entropy: ent, score, label };
  }

  function bytesToBase64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  return {
    toBytes, utf8Enc, utf8Dec, bytesToHex, hexToBytes, bytesToBase64, base64ToBytes, randomBytes,
    md5: b => bytesToHex(md5Bytes(b)),
    sha1: b => bytesToHex(sha1Bytes(b)),
    sha256: b => bytesToHex(sha256Bytes(b)),
    sha512: b => bytesToHex(sha512Bytes(b)),
    md5Bytes, sha1Bytes, sha256Bytes, sha512Bytes,
    hmacSha256Bytes, pbkdf2Sha256,
    aes256GcmEncrypt, aes256GcmDecrypt,
    encryptUUSB, decryptUUSB, encryptUUSBWithKey, decryptUUSBWithKey, deriveUUSBKey,
    generatePassword, generatePassphrase, analyzePassword,
  };
})();
