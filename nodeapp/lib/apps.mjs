import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const IS_WIN = process.platform === 'win32';
const CONSOLE_EXES = new Set(['7zr.exe', 'fastfetch.exe']);

function parseZipCentralDir(buf) {
  let eocd = -1;
  const minOff = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= minOff; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Ungültige ZIP-Datei (EOCD fehlt)');
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const count = buf.readUInt16LE(eocd + 10);
  if (cdOffset === 0xffffffff || count === 0xffff) {
    return { zip64: true, entries: [] };
  }
  const entries = [];
  let off = cdOffset;
  for (let i = 0; i < count; i++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) {
      throw new Error('Ungültiger ZIP-Eintrag');
    }
    const flags = buf.readUInt16LE(off + 8);
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const uncompSize = buf.readUInt32LE(off + 24);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localHeaderOff = buf.readUInt32LE(off + 42);
    const name = buf.subarray(off + 46, off + 46 + nameLen).toString('utf8');
    const norm = name.replace(/\\/g, '/');
    if (norm.startsWith('/') || /^[A-Za-z]:/.test(norm) || norm.split('/').includes('..')) {
      throw new Error(`Unsicherer ZIP-Pfad blockiert: ${name}`);
    }
    entries.push({ name: norm, flags, method, compSize, uncompSize, localHeaderOff });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return { zip64: false, entries };
}

/**
 * Pure-Node ZIP central directory parser to block zip-slip entries (../ or absolute paths)
 * BEFORE extracting.
 */
export function validateZipNoSlip(zipPath) {
  const buf = fs.readFileSync(zipPath);
  parseZipCentralDir(buf);
}

/**
 * Extracts standard ZIP archives (STORE/DEFLATE) directly in pure Node.js —
 * no dependency on tar.exe or PowerShell Expand-Archive quirks on Windows.
 */
export function extractZipPureNode(zipPath, destDir) {
  const buf = fs.readFileSync(zipPath);
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
    throw new Error('Heruntergeladene Datei ist kein gültiges ZIP-Archiv');
  }
  const { zip64, entries } = parseZipCentralDir(buf);
  if (zip64) {
    const err = new Error('ZIP64_FALLBACK');
    err.code = 'ZIP_FALLBACK';
    throw err;
  }
  const rootAbs = path.resolve(destDir);
  if (!fs.existsSync(rootAbs)) fs.mkdirSync(rootAbs, { recursive: true });
  const rootPrefix = rootAbs.endsWith(path.sep) ? rootAbs : rootAbs + path.sep;

  for (const e of entries) {
    if (e.compSize === 0xffffffff || e.uncompSize === 0xffffffff || e.localHeaderOff === 0xffffffff) {
      const err = new Error('ZIP64_FALLBACK');
      err.code = 'ZIP_FALLBACK';
      throw err;
    }
    if ((e.flags & 1) !== 0) throw new Error(`Verschlüsselte ZIP-Datei nicht unterstützt: ${e.name}`);
    const target = path.resolve(rootAbs, e.name);
    if (target !== rootAbs && !target.startsWith(rootPrefix)) {
      throw new Error(`Unsicherer ZIP-Pfad blockiert: ${e.name}`);
    }
    if (e.name.endsWith('/')) {
      if (!fs.existsSync(target)) fs.mkdirSync(target, { recursive: true });
      continue;
    }
    if (e.localHeaderOff + 30 > buf.length || buf.readUInt32LE(e.localHeaderOff) !== 0x04034b50) {
      throw new Error(`Beschädigter lokaler ZIP-Header: ${e.name}`);
    }
    const localNameLen = buf.readUInt16LE(e.localHeaderOff + 26);
    const localExtraLen = buf.readUInt16LE(e.localHeaderOff + 28);
    const dataStart = e.localHeaderOff + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + e.compSize;
    if (dataEnd > buf.length) throw new Error(`Unvollständiges ZIP-Archiv: ${e.name}`);
    const compData = buf.subarray(dataStart, dataEnd);
    let out;
    if (e.method === 0) out = compData;
    else if (e.method === 8) out = zlib.inflateRawSync(compData);
    else {
      const err = new Error(`ZIP_METHOD_${e.method}`);
      err.code = 'ZIP_FALLBACK';
      throw err;
    }
    const parent = path.dirname(target);
    if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
    fs.writeFileSync(target, out);
  }
}

export async function extractZipSafe(zipPath, destDir) {
  try {
    extractZipPureNode(zipPath, destDir);
    return;
  } catch (err) {
    if (err.code !== 'ZIP_FALLBACK') throw err;
  }
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
  // Ensure PowerShell Expand-Archive always receives a .zip extension
  let fallbackPath = zipPath;
  let cleanupCopy = '';
  if (IS_WIN && !zipPath.toLowerCase().endsWith('.zip')) {
    fallbackPath = `${zipPath}.zip`;
    fs.copyFileSync(zipPath, fallbackPath);
    cleanupCopy = fallbackPath;
  }
  try {
    if (IS_WIN) {
      try {
        await execFileAsync('tar.exe', ['-xf', fallbackPath, '-C', destDir], { windowsHide: true, timeout: 120000 });
        return;
      } catch {
        const ps = `Expand-Archive -LiteralPath '${fallbackPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`;
        await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: true, timeout: 180000 });
        return;
      }
    }
    await execFileAsync('unzip', ['-o', '-q', zipPath, '-d', destDir], { timeout: 120000 });
  } finally {
    if (cleanupCopy) { try { fs.rmSync(cleanupCopy, { force: true }); } catch {} }
  }
}

function dirSize(dir) {
  let total = 0;
  const walk = d => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) { try { total += fs.statSync(full).size; } catch {} }
    }
  };
  walk(dir);
  return total;
}

function findExe(dir, preferred) {
  if (preferred) {
    const direct = path.join(dir, preferred);
    if (fs.existsSync(direct) && fs.statSync(direct).isFile()) return direct;
  }
  let matchPref = '';
  let firstExe = '';
  const walk = d => {
    if (matchPref) return;
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) {
        if (preferred && e.name.toLowerCase() === preferred.toLowerCase()) { matchPref = full; return; }
        if (!firstExe && e.name.toLowerCase().endsWith('.exe')) firstExe = full;
      }
    }
  };
  walk(dir);
  return matchPref || firstExe;
}

function collectExeNames(dir) {
  const names = new Set();
  const walk = d => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile() && e.name.toLowerCase().endsWith('.exe')) names.add(e.name);
    }
  };
  walk(dir);
  return [...names];
}

function clearReadOnlyRecursive(dir) {
  const walk = d => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else { try { fs.chmodSync(full, 0o666); } catch {} }
    }
  };
  walk(dir);
}

async function stopProcessesInDir(targetDir) {
  if (!IS_WIN) return;
  const resolved = path.resolve(targetDir);
  const psPrefix = resolved.replace(/'/g, "''");
  const psCmd = `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith('${psPrefix}', [System.StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  try {
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psCmd], { windowsHide: true, timeout: 10000 });
  } catch {}
  for (const exeName of collectExeNames(resolved)) {
    try {
      await execFileAsync('taskkill.exe', ['/IM', exeName, '/F', '/T'], { windowsHide: true, timeout: 5000 });
    } catch {}
  }
}

export async function removeDirRobust(targetDir) {
  if (!fs.existsSync(targetDir)) return;
  let lastErr = null;
  try {
    fs.rmSync(targetDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 });
    if (!fs.existsSync(targetDir)) return;
  } catch (err) {
    lastErr = err;
  }

  // On Windows, tray/background apps (e.g. Everything.exe) keep files locked until terminated.
  if (IS_WIN) {
    await stopProcessesInDir(targetDir);
    await new Promise(r => setTimeout(r, 400));
  }
  clearReadOnlyRecursive(targetDir);

  try {
    fs.rmSync(targetDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    if (!fs.existsSync(targetDir)) return;
  } catch (err) {
    lastErr = err;
  }

  if (fs.existsSync(targetDir)) {
    const detail = lastErr ? (lastErr.code || lastErr.message) : 'Ordner noch vorhanden';
    throw new Error(`App konnte nicht vollständig entfernt werden (Datei ist noch gesperrt — bitte schließe laufende Fenster/Tray-Symbole der App): ${detail}`);
  }
}

export class AppManager {
  constructor(paths, cfgStore, versionStr = '1.2.0') {
    this.paths = paths;
    this.cfgStore = cfgStore;
    this.version = versionStr;
    this.apiBase = 'https://api.github.com';
    this.prog = new Map();
  }

  loadCatalog() {
    for (const p of [
      this.paths.catalogCachePath,
      path.join(this.paths.appDir, 'catalog.json'),
      path.resolve(this.paths.appDir, '..', 'catalog.json'),
    ]) {
      try {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (Array.isArray(parsed.apps) && parsed.apps.length) return parsed;
      } catch {}
    }
    return { schemaVersion: 1, apps: [] };
  }

  list() {
    const cat = this.loadCatalog();
    const out = cat.apps.map(a => {
      const dir = path.join(this.paths.appsDir, a.id);
      let installed = false, exePath = '', sizeBytes = 0;
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
        exePath = findExe(dir, a.exeName);
        if (exePath) {
          installed = true;
          sizeBytes = dirSize(dir);
        }
      }
      const p = this.prog.get(a.id) || {};
      return {
        ...a,
        installed,
        installDir: installed ? dir : '',
        exePath,
        sizeBytes,
        state: p.state || '',
        progress: p.progress || 0,
        progressMsg: p.msg || '',
      };
    });

    for (const ca of this.cfgStore.get().customApps || []) {
      const exePath = path.isAbsolute(ca.exePath) ? ca.exePath : path.join(this.paths.rootDir, ca.exePath);
      out.push({
        id: ca.id,
        name: ca.name,
        category: ca.category || 'Eigene Apps',
        description: ca.description || 'Eigene portable Anwendung vom USB-Stick.',
        icon: '🧩',
        source: 'custom',
        exeName: path.basename(exePath),
        installed: fs.existsSync(exePath),
        isCustom: true,
        exePath,
        sizeBytes: 0,
      });
    }
    return out;
  }

  progress() {
    const out = {};
    for (const [id, p] of this.prog.entries()) {
      out[id] = { state: p.state, progress: p.progress, progressMsg: p.msg };
    }
    return out;
  }

  findCatalogApp(id) {
    return this.loadCatalog().apps.find(a => a.id === id) || null;
  }

  startInstallAsync(id) {
    const app = this.findCatalogApp(id);
    if (!app) throw new Error('App nicht im Katalog gefunden');
    const cur = this.prog.get(id);
    if (cur && (cur.state === 'downloading' || cur.state === 'extracting')) {
      throw new Error('Installation läuft bereits');
    }
    this.prog.set(id, { state: 'downloading', progress: 2, msg: 'Suche Download-Quelle …' });
    this.installSync(app)
      .then(() => this.prog.set(id, { state: 'done', progress: 100, msg: 'Erfolgreich installiert!' }))
      .catch(err => this.prog.set(id, { state: 'error', progress: 0, msg: err.message }));
  }

  async _resolveURL(app) {
    if (app.source === 'direct') {
      if (!app.url) throw new Error('Download-URL fehlt');
      return { url: app.url, version: '' };
    }
    if (app.source === 'github_release') {
      const api = `${this.apiBase.replace(/\/$/, '')}/repos/${app.repo}/releases/latest`;
      const res = await fetch(api, { headers: { 'User-Agent': `UsefulUSB/${this.version}`, Accept: 'application/vnd.github+json' } });
      if (!res.ok) throw new Error(`GitHub API HTTP ${res.status} für ${app.repo}`);
      const rel = await res.json();
      const re = new RegExp(app.assetRegex);
      const asset = (rel.assets || []).find(x => re.test(x.name));
      if (!asset) throw new Error(`Passendes Asset in ${app.repo} ${rel.tag_name} nicht gefunden`);
      return { url: asset.browser_download_url, version: rel.tag_name || '' };
    }
    throw new Error('Unbekannte Download-Quelle');
  }

  async installSync(app) {
    if (!fs.existsSync(this.paths.appsDir)) fs.mkdirSync(this.paths.appsDir, { recursive: true });
    const { url, version } = await this._resolveURL(app);
    this.prog.set(app.id, { state: 'downloading', progress: 8, msg: 'Lade herunter …' });

    const res = await fetch(url, { headers: { 'User-Agent': `UsefulUSB/${this.version}` } });
    if (!res.ok) throw new Error(`Download HTTP ${res.status}`);

    const total = Number(res.headers.get('content-length') || 0);
    const isExe = String(app.archive).toLowerCase() === 'exe';
    const tmpPath = path.join(this.paths.appsDir, `${app.id}_dl_${Date.now()}.${isExe ? 'exe' : 'zip'}`);
    const outStream = fs.createWriteStream(tmpPath);
    let written = 0;

    try {
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        outStream.write(Buffer.from(value));
        written += value.length;
        if (total > 0) {
          const pct = 8 + Math.round((written * 72) / total);
          this.prog.set(app.id, { state: 'downloading', progress: pct, msg: `Lade herunter … (${(written / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB)` });
        }
      }
      await new Promise((resolve, reject) => outStream.end(err => err ? reject(err) : resolve()));

      const targetDir = path.join(this.paths.appsDir, app.id);
      await removeDirRobust(targetDir);
      if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });

      this.prog.set(app.id, { state: 'extracting', progress: 85, msg: 'Entpacke Dateien auf den USB-Stick …' });
      if (isExe) {
        const fd = fs.openSync(tmpPath, 'r');
        const magic = Buffer.alloc(2);
        fs.readSync(fd, magic, 0, 2, 0);
        fs.closeSync(fd);
        if (magic[0] !== 0x4d || magic[1] !== 0x5a) {
          throw new Error('Heruntergeladene Datei ist keine gültige Windows-.exe');
        }
        fs.copyFileSync(tmpPath, path.join(targetDir, app.exeName || `${app.id}.exe`));
      } else {
        await extractZipSafe(tmpPath, targetDir);
      }

      const exePath = findExe(targetDir, app.exeName);
      fs.writeFileSync(path.join(targetDir, '.usefulusb_meta.json'), JSON.stringify({
        id: app.id, exePath, version, installedAt: new Date().toISOString(),
      }, null, 2));
    } finally {
      try { fs.rmSync(tmpPath, { force: true }); } catch {}
    }
  }

  launch(id) {
    const app = this.list().find(a => a.id === id);
    if (!app || !app.installed || !app.exePath) throw new Error('App ist nicht installiert');
    if (!IS_WIN) throw new Error('Portable Windows-Apps können nur unter Windows gestartet werden');
    const isConsole = Boolean(app.console) || CONSOLE_EXES.has(path.basename(app.exePath).toLowerCase());
    if (isConsole) {
      const child = spawn('cmd.exe', ['/c', 'start', 'UsefulUSB', 'cmd.exe', '/k', app.exePath], {
        cwd: path.dirname(app.exePath),
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.on('error', () => {});
      child.unref();
      return;
    }
    const child = spawn(app.exePath, [], {
      cwd: path.dirname(app.exePath),
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.on('error', () => {});
    child.unref();
  }

  async uninstall(id) {
    if (String(id).startsWith('custom_')) {
      this.cfgStore.update(c => { c.customApps = (c.customApps || []).filter(a => a.id !== id); });
      return;
    }
    const clean = path.basename(String(id));
    if (!clean || clean === '.' || clean === '..' || clean !== id) throw new Error('Ungültige App-ID');
    const targetDir = path.join(this.paths.appsDir, clean);
    await removeDirRobust(targetDir);
    this.prog.delete(id);
  }

  addCustomApp(name, exePath, category, description) {
    const nm = String(name || '').trim();
    const ep = String(exePath || '').trim();
    if (!nm || !ep) throw new Error('Name und Pfad zur .exe sind erforderlich');
    let stored = ep;
    if (path.isAbsolute(ep)) {
      const rel = path.relative(this.paths.rootDir, ep);
      if (rel && !rel.startsWith('..')) stored = rel;
    }
    const app = {
      id: `custom_${Date.now()}`,
      name: nm,
      category: String(category || '').trim() || 'Eigene Apps',
      description: String(description || '').trim(),
      exePath: stored,
    };
    this.cfgStore.update(c => { c.customApps.push(app); });
    return app;
  }
}
