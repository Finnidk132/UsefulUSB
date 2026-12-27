import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const IS_WIN = process.platform === 'win32';

/**
 * Pure-Node ZIP central directory parser to block zip-slip entries (../ or absolute paths)
 * BEFORE calling tar.exe / Expand-Archive / unzip.
 */
export function validateZipNoSlip(zipPath) {
  const buf = fs.readFileSync(zipPath);
  // Locate End of Central Directory signature (0x06054b50)
  let eocd = -1;
  const minOff = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= minOff; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Ungültige ZIP-Datei (EOCD fehlt)');
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const count = buf.readUInt16LE(eocd + 10);
  let off = cdOffset;
  for (let i = 0; i < count; i++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) {
      throw new Error('Ungültiger ZIP-Eintrag');
    }
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const name = buf.subarray(off + 46, off + 46 + nameLen).toString('utf8');
    const norm = name.replace(/\\/g, '/');
    if (norm.startsWith('/') || /^[A-Za-z]:/.test(norm) || norm.split('/').includes('..')) {
      throw new Error(`Unsicherer ZIP-Pfad blockiert: ${name}`);
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
}

export async function extractZipSafe(zipPath, destDir) {
  validateZipNoSlip(zipPath);
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
  if (IS_WIN) {
    try {
      await execFileAsync('tar.exe', ['-xf', zipPath, '-C', destDir], { windowsHide: true, timeout: 120000 });
      return;
    } catch {
      const ps = `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`;
      await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: true, timeout: 180000 });
      return;
    }
  }
  await execFileAsync('unzip', ['-o', '-q', zipPath, '-d', destDir], { timeout: 120000 });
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
    fs.mkdirSync(this.paths.appsDir, { recursive: true });
    const { url, version } = await this._resolveURL(app);
    this.prog.set(app.id, { state: 'downloading', progress: 8, msg: 'Lade herunter …' });

    const res = await fetch(url, { headers: { 'User-Agent': `UsefulUSB/${this.version}` } });
    if (!res.ok) throw new Error(`Download HTTP ${res.status}`);

    const total = Number(res.headers.get('content-length') || 0);
    const tmpPath = path.join(this.paths.appsDir, `${app.id}_dl_${Date.now()}`);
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
      fs.rmSync(targetDir, { recursive: true, force: true });
      fs.mkdirSync(targetDir, { recursive: true });

      this.prog.set(app.id, { state: 'extracting', progress: 85, msg: 'Entpacke Dateien auf den USB-Stick …' });
      if (String(app.archive).toLowerCase() === 'exe') {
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
    spawn(app.exePath, [], { cwd: path.dirname(app.exePath), detached: true, stdio: 'ignore' }).unref();
  }

  uninstall(id) {
    if (String(id).startsWith('custom_')) {
      this.cfgStore.update(c => { c.customApps = (c.customApps || []).filter(a => a.id !== id); });
      return;
    }
    const clean = path.basename(String(id));
    if (!clean || clean === '.' || clean === '..' || clean !== id) throw new Error('Ungültige App-ID');
    fs.rmSync(path.join(this.paths.appsDir, clean), { recursive: true, force: true });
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
