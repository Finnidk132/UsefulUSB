import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { extractZipSafe } from './apps.mjs';
import { atomicWriteFile } from './paths.mjs';

export function compareSemver(a, b) {
  const parse = s => String(s || '').trim().replace(/^[vV]/, '').split(/[-+]/)[0].split('.').map(x => parseInt(x, 10) || 0);
  const pa = parse(a), pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
  }
  return 0;
}

export class Updater {
  constructor(paths, cfgStore, versionInfo, onShutdown) {
    this.paths = paths;
    this.cfgStore = cfgStore;
    this.version = versionInfo.version;
    this.defaultRepo = versionInfo.repo;
    this.onShutdown = onShutdown;
    this.apiBase = 'https://api.github.com';
    this.rawBase = 'https://raw.githubusercontent.com';
    this.lastInfo = null;
    this.applyState = { status: 'idle', progress: 0, message: '', error: '' };
  }

  cleanupOldApp() {
    const oldDir = path.join(this.paths.rootDir, 'app.old');
    if (!fs.existsSync(oldDir)) return;
    setTimeout(() => {
      try { fs.rmSync(oldDir, { recursive: true, force: true }); } catch {}
    }, 800);
  }

  state() {
    return { info: this.lastInfo ? { ...this.lastInfo } : null, apply: { ...this.applyState } };
  }

  startBackgroundCheck() {
    setTimeout(async () => {
      const cfg = this.cfgStore.get();
      if (!cfg.autoUpdateCheck) return;
      const info = await this.check();
      if (info.available && cfg.autoUpdateInstall && info.downloadURL) {
        try { await this.downloadAndApply(info); } catch (e) {
          this.applyState = { status: 'error', progress: 0, message: 'Automatisches Update fehlgeschlagen', error: e.message };
        }
      }
    }, 2000);
  }

  async check() {
    const cfg = this.cfgStore.get();
    const info = {
      currentVersion: this.version,
      checkedAt: new Date().toLocaleString('de-DE'),
      available: false,
      source: '',
    };
    const ctrl = new AbortController();
    const tmo = setTimeout(() => ctrl.abort(), 6000);

    try {
      if (String(cfg.customUpdateURL || '').trim()) {
        info.source = cfg.customUpdateURL.trim();
        const res = await fetch(info.source, { signal: ctrl.signal, headers: { 'User-Agent': `UsefulUSB/${this.version}` } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const man = await res.json();
        info.latestVersion = String(man.version || '').replace(/^[vV]/, '');
        info.releaseNotes = man.releaseNotes || '';
        info.downloadURL = man.appBundleURL || man.downloadURL || '';
        info.expectedSHA256 = String(man.sha256 || '').toLowerCase();
        info.catalogURL = man.catalogURL || '';
        info.releaseURL = man.releaseURL || '';
        info.available = compareSemver(info.latestVersion, this.version) > 0;
        this.lastInfo = info;
        return info;
      }

      const repo = String(cfg.updateRepo || this.defaultRepo).trim();
      info.source = `github:${repo}`;
      const res = await fetch(`${this.apiBase.replace(/\/$/, '')}/repos/${repo}/releases/latest`, {
        signal: ctrl.signal,
        headers: { 'User-Agent': `UsefulUSB/${this.version}`, Accept: 'application/vnd.github+json' },
      });
      if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`);
      const rel = await res.json();
      info.latestVersion = String(rel.tag_name || '').replace(/^[vV]/, '');
      info.releaseName = rel.name || '';
      info.releaseNotes = rel.body || '';
      info.releaseURL = rel.html_url || '';
      info.publishedAt = rel.published_at || '';
      for (const a of rel.assets || []) {
        const ln = a.name.toLowerCase();
        if (ln === 'usefulusb_appbundle.zip') info.downloadURL = a.browser_download_url;
        else if (ln === 'checksums.txt') info.checksumsURL = a.browser_download_url;
        else if (ln === 'catalog.json') info.catalogURL = a.browser_download_url;
      }
      info.available = compareSemver(info.latestVersion, this.version) > 0;
    } catch {
      info.error = 'Keine Verbindung zu GitHub (Offline-Modus aktiv)';
    } finally {
      clearTimeout(tmo);
    }
    this.lastInfo = info;
    return info;
  }

  async _fetchExpectedHash(url, filename) {
    const res = await fetch(url, { headers: { 'User-Agent': `UsefulUSB/${this.version}` } });
    if (!res.ok) throw new Error(`checksums.txt HTTP ${res.status}`);
    const txt = await res.text();
    const target = filename.toLowerCase();
    for (const line of txt.split('\n')) {
      const f = line.trim().split(/\s+/);
      if (f.length >= 2 && path.basename(f[1].replace(/^\*/, '')).toLowerCase() === target && f[0].length === 64) {
        return f[0].toLowerCase();
      }
    }
    throw new Error(`Kein SHA-256 Eintrag für ${filename}`);
  }

  async downloadAndApply(info) {
    if (!info.downloadURL) throw new Error('Kein UsefulUSB_AppBundle.zip im Release gefunden');
    this.applyState = { status: 'downloading', progress: 10, message: `Lade UsefulUSB v${info.latestVersion} App-Paket …`, error: '' };
    const tmpZip = path.join(this.paths.rootDir, 'UsefulUSB_AppBundle.tmp.zip');

    try {
      const res = await fetch(info.downloadURL, { headers: { 'User-Agent': `UsefulUSB/${this.version}` } });
      if (!res.ok) throw new Error(`Download HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const gotHash = crypto.createHash('sha256').update(buf).digest('hex');

      this.applyState = { status: 'verifying', progress: 65, message: 'Prüfe SHA-256 Prüfsumme …', error: '' };
      let expected = String(info.expectedSHA256 || '').trim().toLowerCase();
      if (!expected && info.checksumsURL) {
        expected = await this._fetchExpectedHash(info.checksumsURL, 'UsefulUSB_AppBundle.zip');
      }
      if (expected && gotHash !== expected) {
        throw new Error(`SHA-256 stimmt nicht überein (erwartet ${expected.slice(0, 12)}, erhalten ${gotHash.slice(0, 12)})`);
      }

      fs.writeFileSync(tmpZip, buf);
      if (info.catalogURL) {
        try { await this._downloadCatalog(info.catalogURL); } catch {}
      }
      await this._swapBundleAndRestart(tmpZip);
    } catch (err) {
      this.applyState = { status: 'error', progress: 0, message: 'Update fehlgeschlagen', error: err.message };
      throw err;
    } finally {
      try { fs.rmSync(tmpZip, { force: true }); } catch {}
    }
  }

  async applyLocalZip(buf) {
    const tmpZip = path.join(this.paths.rootDir, 'UsefulUSB_local_update.zip');
    fs.writeFileSync(tmpZip, buf);
    try {
      await this._swapBundleAndRestart(tmpZip);
    } finally {
      try { fs.rmSync(tmpZip, { force: true }); } catch {}
    }
  }

  async _swapBundleAndRestart(zipPath) {
    const newDir = path.join(this.paths.rootDir, 'app.new');
    const appDir = path.join(this.paths.rootDir, 'app');
    const oldDir = path.join(this.paths.rootDir, 'app.old');
    fs.rmSync(newDir, { recursive: true, force: true });
    this.applyState = { status: 'verifying', progress: 82, message: 'Entpacke Update (Smart-App-Control-sicher) …', error: '' };
    await extractZipSafe(zipPath, newDir);

    // Handle zip wrapping an inner "app/" folder
    const innerApp = path.join(newDir, 'app');
    const srcApp = fs.existsSync(path.join(innerApp, 'server.mjs')) ? innerApp : newDir;
    if (!fs.existsSync(path.join(srcApp, 'server.mjs'))) {
      fs.rmSync(newDir, { recursive: true, force: true });
      throw new Error('Ungültiges App-Bundle (server.mjs fehlt)');
    }

    if (process.env.USEFULUSB_NO_RESTART === '1') {
      this.applyState = { status: 'ready', progress: 100, message: 'Update geprüft & entpackt (app.new bereit).', error: '' };
      return;
    }

    fs.rmSync(oldDir, { recursive: true, force: true });
    if (fs.existsSync(appDir)) fs.renameSync(appDir, oldDir);
    fs.renameSync(srcApp, appDir);
    if (srcApp !== newDir) fs.rmSync(newDir, { recursive: true, force: true });

    this.applyState = { status: 'restarting', progress: 100, message: 'Update installiert! UsefulUSB startet neu …', error: '' };
    spawn(process.execPath, [path.join(appDir, 'server.mjs'), '--updated'], {
      cwd: this.paths.rootDir,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref();
    if (this.onShutdown) setTimeout(() => this.onShutdown(), 350);
  }

  async refreshCatalog() {
    const cfg = this.cfgStore.get();
    const repo = String(cfg.updateRepo || this.defaultRepo).trim();
    const urls = [];
    if (this.lastInfo?.catalogURL) urls.push(this.lastInfo.catalogURL);
    urls.push(`${this.rawBase.replace(/\/$/, '')}/${repo}/main/catalog.json`);
    let lastErr = new Error('Katalog nicht erreichbar');
    for (const u of urls) {
      try { await this._downloadCatalog(u); return; } catch (e) { lastErr = e; }
    }
    throw lastErr;
  }

  async _downloadCatalog(url) {
    const res = await fetch(url, { headers: { 'User-Agent': `UsefulUSB/${this.version}` } });
    if (!res.ok) throw new Error(`Katalog HTTP ${res.status}`);
    const txt = await res.text();
    const obj = JSON.parse(txt);
    if (!Array.isArray(obj.apps) || !obj.apps.length) throw new Error('Ungültige catalog.json');
    atomicWriteFile(this.paths.catalogCachePath, txt, 0o644);
  }
}
