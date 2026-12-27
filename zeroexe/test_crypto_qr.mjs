import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const ctx = {
  window: {},
  crypto: globalThis.crypto,
  TextEncoder,
  TextDecoder,
  Uint8Array, Uint32Array, Int32Array, DataView, ArrayBuffer,
  BigInt, Math, Set, Array, String, Number, Error, btoa, atob
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(new URL('./crypto.js', import.meta.url), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(new URL('./qr.js', import.meta.url), 'utf8'), ctx);

const C = ctx.window.UsefulCrypto;
const Q = ctx.window.UsefulQR;

// 1. Standard hash vectors for "abc" and "hello"
assert.equal(C.md5('abc'), '900150983cd24fb0d6963f7d28e17f72');
assert.equal(C.sha1('abc'), 'a9993e364706816aba3e25717850c26c9cd0d89d');
assert.equal(C.sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
assert.equal(
  C.sha512('abc'),
  'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f'
);
assert.equal(C.sha256('hello'), '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');

// 2. PBKDF2-HMAC-SHA256 RFC 7914 test vector (password="password", salt="salt", c=1, dkLen=32)
assert.equal(
  C.bytesToHex(C.pbkdf2Sha256('password', 'salt', 1, 32)),
  '120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b'
);

// 3. NIST AES-256-GCM test vector (Case 13: 256-bit key, empty PT)
const key0 = new Uint8Array(32);
const iv0 = new Uint8Array(12);
assert.equal(
  C.bytesToHex(C.aes256GcmEncrypt(new Uint8Array(0), key0, iv0)),
  '530f8afbc74536b9a963b4f1c4cb738b'
);

// 4. UUSBENC1 roundtrip & tamper detection
const t0 = Date.now();
const secret = 'Geheime Daten mit Umlauten äöüß! 🔐';
const enc = C.encryptUUSB(secret, 'StarkesPW!2026');
const tEnc = Date.now() - t0;
const dec = C.utf8Dec.decode(C.decryptUUSB(enc, 'StarkesPW!2026'));
assert.equal(dec, secret);
assert.throws(() => C.decryptUUSB(enc, 'Falsch!'));
const tampered = new Uint8Array(enc);
tampered[tampered.length - 1] ^= 1;
assert.throws(() => C.decryptUUSB(tampered, 'StarkesPW!2026'));

// 5. CLI interop modes: encrypt / decrypt file
if (process.argv[2] === 'enc') {
  const out = C.encryptUUSB(fs.readFileSync(process.argv[3]), process.argv[5]);
  fs.writeFileSync(process.argv[4], out);
  process.exit(0);
}
if (process.argv[2] === 'dec') {
  const out = C.decryptUUSB(fs.readFileSync(process.argv[3]), process.argv[5]);
  fs.writeFileSync(process.argv[4], out);
  process.exit(0);
}

// 6. Password & Passphrase
const pw = C.generatePassword({ length: 24 });
assert.equal(pw.password.length, 24);
assert.ok(pw.score >= 3);
const pp = C.generatePassphrase({ words: 4, separator: '-', addNumber: true });
assert.equal(pp.password.split('-').length, 5);

// 7. QR Code
const qr = Q.encode('https://github.com/Finnidk132/UsefulUSB', 'M');
assert.ok(qr.modules[0][0] && qr.modules[0][6] && qr.modules[6][0] && qr.modules[3][3] && !qr.modules[1][1]);
const svg = Q.toSVG(qr, 280, '#000', '#fff');
assert.ok(svg.startsWith('<svg ') && svg.endsWith('</svg>'));
assert.equal(Q.wifiPayload('A;B:C', 'p\\w', 'WPA', false), 'WIFI:T:WPA;S:A\\;B\\:C;P:p\\\\w;H:false;;');

console.log(`ALL PURE-JS CRYPTO & QR TESTS PASSED! (PBKDF2 200k + AES-256-GCM enc: ${tEnc}ms)`);
