import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFile } from './paths.mjs';

export const FILE_MAGIC = Buffer.from('UUSBENC1', 'utf8');
const SALT_LEN = 16;
const NONCE_LEN = 12;
const KEY_LEN = 32;
const PBKDF_ITER = 200000;
const TAG_LEN = 16;
const HEADER_LEN = FILE_MAGIC.length + SALT_LEN + NONCE_LEN;

export function deriveKey(password, salt) {
  return crypto.pbkdf2Sync(String(password), salt, PBKDF_ITER, KEY_LEN, 'sha256');
}

function encryptWithKey(plaintext, key, salt) {
  const nonce = crypto.randomBytes(NONCE_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(FILE_MAGIC);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([FILE_MAGIC, salt, nonce, ct, tag]);
}

function decryptWithKey(blob, key) {
  if (blob.length < HEADER_LEN + TAG_LEN) {
    throw new Error('Ungültiges verschlüsseltes Format');
  }
  if (!blob.subarray(0, FILE_MAGIC.length).equals(FILE_MAGIC)) {
    throw new Error('Ungültiges Dateiformat (UUSBENC1-Header fehlt)');
  }
  const nonce = blob.subarray(FILE_MAGIC.length + SALT_LEN, HEADER_LEN);
  const ct = blob.subarray(HEADER_LEN, blob.length - TAG_LEN);
  const tag = blob.subarray(blob.length - TAG_LEN);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAAD(FILE_MAGIC);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(ct), decipher.final()]);
  } catch {
    throw new Error('Entschlüsselung fehlgeschlagen: falsches Passwort oder beschädigte Datei');
  }
}

export function encryptBytes(plaintext, password) {
  if (!password) throw new Error('Passwort darf nicht leer sein');
  const salt = crypto.randomBytes(SALT_LEN);
  const key = deriveKey(password, salt);
  try {
    return encryptWithKey(Buffer.from(plaintext), key, salt);
  } finally {
    key.fill(0);
  }
}

export function decryptBytes(blob, password) {
  if (!password) throw new Error('Passwort darf nicht leer sein');
  const buf = Buffer.from(blob);
  if (buf.length < HEADER_LEN + TAG_LEN) {
    throw new Error('Datei ist zu klein oder keine gültige UsefulUSB-Verschlüsselung');
  }
  if (!buf.subarray(0, FILE_MAGIC.length).equals(FILE_MAGIC)) {
    throw new Error('Ungültiges Dateiformat (UUSBENC1-Header fehlt)');
  }
  const salt = buf.subarray(FILE_MAGIC.length, FILE_MAGIC.length + SALT_LEN);
  const key = deriveKey(password, salt);
  try {
    return decryptWithKey(buf, key);
  } finally {
    key.fill(0);
  }
}

export function encryptFile(srcPath, dstPath, password) {
  const src = String(srcPath || '').trim();
  const dst = String(dstPath || '').trim() || `${src}.uusbenc`;
  const data = fs.readFileSync(src);
  if (data.length > 256 * 1024 * 1024) {
    throw new Error('Datei ist größer als 256 MB (Limit)');
  }
  fs.writeFileSync(dst, encryptBytes(data, password), { mode: 0o600 });
  return dst;
}

export function decryptFile(srcPath, dstPath, password) {
  const src = String(srcPath || '').trim();
  let dst = String(dstPath || '').trim();
  if (!dst) {
    dst = src.toLowerCase().endsWith('.uusbenc') ? src.slice(0, -8) : `${src}.decrypted`;
  }
  const data = fs.readFileSync(src);
  fs.writeFileSync(dst, decryptBytes(data, password), { mode: 0o600 });
  return dst;
}

/* ---- Vault ---- */
export class Vault {
  constructor(vaultPath, filesDir, autoLockMin = 10) {
    this.vaultPath = vaultPath;
    this.filesDir = filesDir;
    this.autoLockMs = Math.max(1, autoLockMin) * 60 * 1000;
    this.salt = null;
    this.key = null;
    this.data = null;
    this.lastActivity = 0;
  }
  setAutoLockMinutes(min) {
    this.autoLockMs = Math.max(1, Number(min) || 10) * 60 * 1000;
  }
  _checkAutoLock() {
    if (this.key && Date.now() - this.lastActivity > this.autoLockMs) {
      this.lock();
    }
  }
  _ensureUnlocked() {
    this._checkAutoLock();
    if (!this.key || !this.data) throw new Error('Tresor ist gesperrt');
    this.lastActivity = Date.now();
  }
  _save() {
    const raw = Buffer.from(JSON.stringify(this.data), 'utf8');
    const enc = encryptWithKey(raw, this.key, this.salt);
    atomicWriteFile(this.vaultPath, enc, 0o600);
  }
  status() {
    this._checkAutoLock();
    const initialized = fs.existsSync(this.vaultPath);
    const unlocked = Boolean(this.key && this.data);
    return {
      initialized,
      unlocked,
      loginCount: unlocked ? this.data.logins.length : 0,
      noteCount: unlocked ? this.data.notes.length : 0,
      fileCount: unlocked ? this.data.files.length : 0,
      autoLockMin: Math.round(this.autoLockMs / 60000),
      secondsToLock: unlocked ? Math.max(0, Math.floor((this.autoLockMs - (Date.now() - this.lastActivity)) / 1000)) : 0,
    };
  }
  init(masterPassword) {
    if (fs.existsSync(this.vaultPath)) throw new Error('Tresor ist bereits eingerichtet');
    if (!masterPassword || masterPassword.length < 6) {
      throw new Error('Master-Passwort muss mindestens 6 Zeichen lang sein');
    }
    this.salt = crypto.randomBytes(SALT_LEN);
    this.key = deriveKey(masterPassword, this.salt);
    this.data = { logins: [], notes: [], files: [] };
    this.lastActivity = Date.now();
    if (!fs.existsSync(this.filesDir)) fs.mkdirSync(this.filesDir, { recursive: true });
    this._save();
  }
  unlock(masterPassword) {
    if (!fs.existsSync(this.vaultPath)) throw new Error('Tresor ist noch nicht eingerichtet');
    const blob = fs.readFileSync(this.vaultPath);
    if (blob.length < HEADER_LEN + TAG_LEN || !blob.subarray(0, FILE_MAGIC.length).equals(FILE_MAGIC)) {
      throw new Error('Tresor-Datei ist beschädigt');
    }
    const salt = Buffer.from(blob.subarray(FILE_MAGIC.length, FILE_MAGIC.length + SALT_LEN));
    const key = deriveKey(masterPassword, salt);
    try {
      const pt = decryptWithKey(blob, key);
      const parsed = JSON.parse(pt.toString('utf8'));
      this.lock();
      this.salt = salt;
      this.key = key;
      this.data = {
        logins: Array.isArray(parsed.logins) ? parsed.logins : [],
        notes: Array.isArray(parsed.notes) ? parsed.notes : [],
        files: Array.isArray(parsed.files) ? parsed.files : [],
      };
      this.lastActivity = Date.now();
    } catch {
      key.fill(0);
      throw new Error('Falsches Master-Passwort');
    }
  }
  lock() {
    if (this.key) {
      this.key.fill(0);
      this.key = null;
    }
    this.salt = null;
    this.data = null;
  }
  changePassword(oldPassword, newPassword) {
    if (!newPassword || newPassword.length < 6) {
      throw new Error('Neues Master-Passwort muss mindestens 6 Zeichen lang sein');
    }
    this.unlock(oldPassword);
    const newSalt = crypto.randomBytes(SALT_LEN);
    const newKey = deriveKey(newPassword, newSalt);
    try {
      for (const f of this.data.files) {
        const fp = path.join(this.filesDir, `${f.id}.uusbvault`);
        if (!fs.existsSync(fp)) continue;
        const pt = decryptWithKey(fs.readFileSync(fp), this.key);
        const enc = encryptWithKey(pt, newKey, newSalt);
        pt.fill(0);
        atomicWriteFile(fp, enc, 0o600);
      }
      this.key.fill(0);
      this.salt = newSalt;
      this.key = newKey;
      this.lastActivity = Date.now();
      this._save();
    } catch (err) {
      newKey.fill(0);
      throw err;
    }
  }
  listItems() {
    this._ensureUnlocked();
    return structuredClone(this.data);
  }
  upsertLogin(item) {
    this._ensureUnlocked();
    const rec = {
      id: item.id || crypto.randomBytes(8).toString('hex'),
      title: String(item.title ?? ''),
      username: String(item.username ?? ''),
      password: String(item.password ?? ''),
      url: String(item.url ?? ''),
      notes: String(item.notes ?? ''),
      updatedAt: new Date().toISOString(),
    };
    const idx = this.data.logins.findIndex(x => x.id === rec.id);
    if (idx >= 0) this.data.logins[idx] = rec;
    else this.data.logins.unshift(rec);
    this._save();
    return rec;
  }
  deleteLogin(id) {
    this._ensureUnlocked();
    this.data.logins = this.data.logins.filter(x => x.id !== id);
    this._save();
  }
  upsertNote(note) {
    this._ensureUnlocked();
    const rec = {
      id: note.id || crypto.randomBytes(8).toString('hex'),
      title: String(note.title ?? ''),
      content: String(note.content ?? ''),
      updatedAt: new Date().toISOString(),
    };
    const idx = this.data.notes.findIndex(x => x.id === rec.id);
    if (idx >= 0) this.data.notes[idx] = rec;
    else this.data.notes.unshift(rec);
    this._save();
    return rec;
  }
  deleteNote(id) {
    this._ensureUnlocked();
    this.data.notes = this.data.notes.filter(x => x.id !== id);
    this._save();
  }
  addFile(name, dataBuf) {
    this._ensureUnlocked();
    fs.mkdirSync(this.filesDir, { recursive: true });
    const id = crypto.randomBytes(8).toString('hex');
    const enc = encryptWithKey(Buffer.from(dataBuf), this.key, this.salt);
    const fp = path.join(this.filesDir, `${id}.uusbvault`);
    atomicWriteFile(fp, enc, 0o600);
    const meta = { id, name: path.basename(name), size: dataBuf.length, createdAt: new Date().toISOString() };
    this.data.files.unshift(meta);
    this._save();
    return meta;
  }
  getFile(id) {
    this._ensureUnlocked();
    const meta = this.data.files.find(f => f.id === id);
    if (!meta) throw new Error('Datei nicht gefunden');
    const fp = path.join(this.filesDir, `${id}.uusbvault`);
    const pt = decryptWithKey(fs.readFileSync(fp), this.key);
    return { name: meta.name, data: pt };
  }
  deleteFile(id) {
    this._ensureUnlocked();
    const idx = this.data.files.findIndex(f => f.id === id);
    if (idx < 0) throw new Error('Datei nicht gefunden');
    try { fs.rmSync(path.join(this.filesDir, `${id}.uusbvault`), { force: true }); } catch {}
    this.data.files.splice(idx, 1);
    this._save();
  }
}

/* ---- Password & Passphrase Generator ---- */
const GERMAN_WORDS = [
  'Alpen','Anker','Apfel','Atelier','Bahnhof','Balkon','Becher','Birke',
  'Blatt','Blume','Bogen','Brise','Brücke','Büro','Dachs','Dampf',
  'Donner','Drache','Echo','Eiche','Eisberg','Erde','Falke','Falter',
  'Farbe','Fels','Fenster','Feuer','Fichte','Fjord','Flocke','Fluss',
  'Fuchs','Funke','Garten','Gipfel','Glanz','Globus','Granit','Gras',
  'Hafen','Hammer','Harfe','Heimat','Herbst','Himmel','Hobel','Horizont',
  'Insel','Juwel','Kabel','Kaffee','Kaktus','Kanu','Kegel','Kerze',
  'Kiesel','Klang','Kompass','Koralle','Kranich','Kristall','Küste','Lampe',
  'Laterne','Leuchtturm','Libelle','Licht','Linde','Löwe','Magnet','Mandel',
  'Marmor','Mauer','Meise','Melodie','Meteor','Mond','Moos','Muschel',
  'Nebel','Nuss','Oase','Ozean','Palme','Papier','Pause','Perle',
  'Pfad','Pfeil','Pinie','Planet','Platine','Puder','Quelle','Rakete',
  'Rabe','Regen','Reise','Riff','Ring','Ritter','Robbe','Rose',
  'Rubin','Sand','Saphir','Schatten','Schiff','Schloss','Schnee','Schwalbe',
  'Segel','Seide','Silber','Smaragd','Sommer','Sonne','Spiegel','Stern',
  'Stift','Sturm','Tanne','Taube','Teich','Tempo','Tiger','Tinte',
  'Trommel','Tulpe','Turm','Ufer','Vulkan','Wachtel','Wald','Welle',
  'Wiese','Wind','Winter','Woge','Wolke','Wunder','Zebra','Zeder'
];

function entropyToScore(entropy) {
  if (entropy < 35) return [0, 'Sehr schwach'];
  if (entropy < 50) return [1, 'Schwach'];
  if (entropy < 68) return [2, 'Mittel'];
  if (entropy < 90) return [3, 'Stark'];
  return [4, 'Sehr stark'];
}

export function analyzePassword(pw) {
  if (!pw) return { password: '', entropy: 0, score: 0, label: 'Leer' };
  let l = false, u = false, d = false, s = false;
  for (const r of pw) {
    if (r >= 'a' && r <= 'z') l = true;
    else if (r >= 'A' && r <= 'Z') u = true;
    else if (r >= '0' && r <= '9') d = true;
    else s = true;
  }
  const charset = (l ? 26 : 0) + (u ? 26 : 0) + (d ? 10 : 0) + (s ? 33 : 0) || 26;
  const entropy = Math.round([...pw].length * Math.log2(charset) * 10) / 10;
  const [score, label] = entropyToScore(entropy);
  return { password: pw, entropy, score, label };
}

export function generatePassword(opts = {}) {
  const length = Math.max(4, Math.min(128, Number(opts.length) || 20));
  const sim = new Set('il1Lo0O');
  const filt = str => (opts.noSimilar ? [...str].filter(c => !sim.has(c)).join('') : str);
  let pools = [];
  if (opts.lowercase) pools.push(filt('abcdefghijklmnopqrstuvwxyz'));
  if (opts.uppercase) pools.push(filt('ABCDEFGHIJKLMNOPQRSTUVWXYZ'));
  if (opts.digits) pools.push(filt('0123456789'));
  if (opts.symbols) pools.push(filt('!@#$%^&*()-_=+[]{};:,.?/'));
  if (!pools.length) pools = ['abcdefghijklmnopqrstuvwxyz', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '0123456789'];
  const all = pools.join('');
  const out = [];
  for (let i = 0; i < pools.length && i < length; i++) out.push(pools[i][crypto.randomInt(pools[i].length)]);
  for (let i = out.length; i < length; i++) out.push(all[crypto.randomInt(all.length)]);
  for (let i = out.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return analyzePassword(out.join(''));
}

export function generatePassphrase(words = 4, sep = '-', addNumber = true) {
  const count = Math.max(3, Math.min(10, Number(words) || 4));
  const separator = sep || '-';
  const picked = [];
  for (let i = 0; i < count; i++) picked.push(GERMAN_WORDS[crypto.randomInt(GERMAN_WORDS.length)]);
  if (addNumber) picked.push(String(crypto.randomInt(900) + 100));
  const pw = picked.join(separator);
  const entropy = Math.round((count * Math.log2(GERMAN_WORDS.length) + (addNumber ? Math.log2(900) : 0)) * 10) / 10;
  const [score, label] = entropyToScore(entropy);
  return { password: pw, entropy, score, label };
}

/* ---- Hashing ---- */
function applyCompare(res, compare) {
  const c = String(compare || '').trim().toLowerCase();
  if (!c) return res;
  const cb = Buffer.from(c, 'utf8');
  for (const [name, val] of [['MD5', res.md5], ['SHA-1', res.sha1], ['SHA-256', res.sha256], ['SHA-512', res.sha512]]) {
    const vb = Buffer.from(val, 'utf8');
    if (cb.length === vb.length && crypto.timingSafeEqual(cb, vb)) {
      res.matches = true;
      res.matched = name;
      return res;
    }
  }
  return res;
}

export function hashBytes(data, target = 'Text', compare = '') {
  const buf = Buffer.from(data);
  const res = {
    target,
    size: buf.length,
    md5: crypto.createHash('md5').update(buf).digest('hex'),
    sha1: crypto.createHash('sha1').update(buf).digest('hex'),
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    sha512: crypto.createHash('sha512').update(buf).digest('hex'),
    matches: false,
  };
  return applyCompare(res, compare);
}

export function hashFile(filePath, compare = '') {
  const p = String(filePath || '').trim();
  const hM = crypto.createHash('md5');
  const h1 = crypto.createHash('sha1');
  const h256 = crypto.createHash('sha256');
  const h512 = crypto.createHash('sha512');
  const fd = fs.openSync(p, 'r');
  let size = 0;
  const buf = Buffer.allocUnsafe(64 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      const slice = buf.subarray(0, n);
      hM.update(slice); h1.update(slice); h256.update(slice); h512.update(slice);
      size += n;
    }
  } finally {
    fs.closeSync(fd);
  }
  const res = {
    target: p,
    size,
    md5: hM.digest('hex'),
    sha1: h1.digest('hex'),
    sha256: h256.digest('hex'),
    sha512: h512.digest('hex'),
    matches: false,
  };
  return applyCompare(res, compare);
}
