import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

import { APP_DIR, readVersion, ConfigStore, resolvePaths, ensureDir } from './lib/paths.mjs';
import { listDrives, listRemovableDrives } from './lib/sysmaint.mjs';
import { AppManager } from './lib/apps.mjs';
import { randomToken, openAppWindow } from './lib/browser.mjs';

const execFileAsync = promisify(execFile);

function copyDirSync(src, dst) {
  ensureDir(dst);
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyDirSync(s, d);
    else fs.copyFileSync(s, d);
  }
}

function makeStartBat() {
  return '@echo off\r\nchcp 65001 >nul\r\nstart "" /min "%~dp0runtime\\node.exe" "%~dp0app\\server.mjs"\r\n';
}

export async function runDesktopInstall(ist, req, sourceRoot) {
  let rawTarget = String(req.targetPath || '').trim();
  if (/^[A-Za-z]:$/.test(rawTarget)) rawTarget += '\\';
  const dest = req.useSubfolder ? path.join(path.resolve(rawTarget), 'UsefulUSB') : path.resolve(rawTarget);
  const log = (pct, msg) => {
    if (pct >= 0) ist.progress = pct;
    ist.logs.push(`[${new Date().toTimeString().slice(0, 8)}] ${msg}`);
  };
  try {
    log(5, `Zielordner: ${dest}`);
    ensureDir(dest);

    const paths = {
      rootDir: dest,
      dataDir: path.join(dest, 'UsefulUSB_Data'),
      appsDir: path.join(dest, 'PortableApps'),
      vaultDir: path.join(dest, 'Vault'),
      configPath: path.join(dest, 'UsefulUSB_Data', 'config.json'),
      catalogCachePath: path.join(dest, 'UsefulUSB_Data', 'catalog_cache.json'),
      appDir: path.join(dest, 'app'),
    };
    log(12, 'Erstelle portable Ordnerstruktur (UsefulUSB_Data, PortableApps, Vault) …');
    for (const d of [paths.dataDir, paths.appsDir, paths.vaultDir]) ensureDir(d);

    log(22, 'Kopiere offiziell signierte Runtime (runtime/node.exe) …');
    const srcRuntime = path.join(sourceRoot, 'runtime');
    if (fs.existsSync(srcRuntime)) {
      copyDirSync(srcRuntime, path.join(dest, 'runtime'));
    } else {
      ensureDir(path.join(dest, 'runtime'));
      fs.copyFileSync(process.execPath, path.join(dest, 'runtime', path.basename(process.execPath)));
    }

    log(42, 'Kopiere UsefulUSB Desktop-App (app/) …');
    copyDirSync(path.join(sourceRoot, 'app'), path.join(dest, 'app'));

    const ver = readVersion();
    const cs = new ConfigStore(paths.configPath, ver.repo);
    cs.update(c => {
      c.stickName = String(req.stickName || '').trim();
      c.autoUpdateCheck = Boolean(req.autoUpdateCheck);
      c.autoUpdateInstall = Boolean(req.autoUpdateInstall);
    });
    log(52, 'Konfiguration UsefulUSB_Data/config.json gespeichert.');

    fs.writeFileSync(path.join(dest, 'Start_UsefulUSB.bat'), makeStartBat());
    const srcReadme = path.join(sourceRoot, 'LIESMICH.txt');
    if (fs.existsSync(srcReadme)) fs.copyFileSync(srcReadme, path.join(dest, 'LIESMICH.txt'));

    const srcIcon = path.join(sourceRoot, 'icon.ico');
    const hasIcon = req.writeIcon && fs.existsSync(srcIcon);
    if (hasIcon) {
      fs.copyFileSync(srcIcon, path.join(dest, 'icon.ico'));
      if (!req.useSubfolder) {
        const label = String(req.stickName || 'UsefulUSB Stick').trim();
        try {
          fs.writeFileSync(path.join(dest, 'autorun.inf'), `[autorun]\r\nicon=icon.ico\r\nlabel=${label}\r\n`);
          log(58, 'USB-Stick-Icon & autorun.inf eingerichtet.');
        } catch (err) {
          log(58, `Hinweis: autorun.inf übersprungen (${err.message}).`);
        }
      }
    }
    if (process.platform === 'win32') {
      try {
        const lnk = path.join(dest, 'UsefulUSB.lnk').replace(/'/g, "''");
        const icoLine = hasIcon ? `$s.IconLocation='icon.ico';` : '';
        const ps = `$s=(New-Object -COM WScript.Shell).CreateShortcut('${lnk}');$s.TargetPath=Join-Path $env:SystemRoot 'System32\\cmd.exe';$s.Arguments='/c start "" /min runtime\\node.exe app\\server.mjs';$s.WorkingDirectory='';${icoLine}$s.WindowStyle=7;$s.Save()`;
        await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: true, timeout: 8000 });
        log(60, 'Verknüpfung UsefulUSB.lnk (.bat-frei, für jeden Laufwerksbuchstaben) erstellt.');
      } catch {}
    }
    log(61, 'Tipp: Starte UsefulUSB vom Stick einfach per Doppelklick auf UsefulUSB.lnk (oder Start_UsefulUSB.bat).');

    const selected = Array.isArray(req.selectedApps) ? req.selectedApps : [];
    if (selected.length) {
      const mgr = new AppManager(paths, cs, ver.version);
      for (let i = 0; i < selected.length; i++) {
        const pct = 62 + Math.round((i * 34) / selected.length);
        const app = mgr.findCatalogApp(selected[i]);
        if (!app) continue;
        log(pct, `Lade & installiere ${app.name} …`);
        try {
          await mgr.installSync(app);
          log(pct + 2, `✓ ${app.name} installiert.`);
        } catch (e) {
          log(pct, `Warnung: ${app.name} übersprungen (${e.message})`);
        }
      }
    }

    ist.destDir = dest;
    ist.exePath = path.join(dest, 'runtime', process.platform === 'win32' ? 'node.exe' : path.basename(process.execPath));
    ist.serverScript = path.join(dest, 'app', 'server.mjs');
    ist.running = false;
    ist.done = true;
    ist.progress = 100;
    ist.logs.push('[FERTIG] UsefulUSB Desktop wurde erfolgreich auf deinem USB-Stick eingerichtet!');
  } catch (err) {
    ist.running = false;
    ist.error = err.message;
    ist.logs.push(`[FEHLER] ${err.message}`);
  }
}

function writeJSON(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function parseCookies(h) {
  const out = {};
  for (const part of String(h || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const args = process.argv.slice(2);
  let port = 0, noBrowser = false, noAutoShutdown = false;
  for (const a of args) {
    if (a.startsWith('--port=')) port = parseInt(a.slice(7), 10) || 0;
    else if (a === '--no-browser') noBrowser = true;
    else if (a === '--no-autoshutdown') noAutoShutdown = true;
  }

  const token = randomToken();
  const ver = readVersion();
  const sourceRoot = path.resolve(APP_DIR, '..');
  const wizardHTML = path.join(APP_DIR, 'installer_ui', 'index.html');
  const ist = { running: false, done: false, error: '', progress: 0, logs: [], destDir: '', exePath: '', serverScript: '' };
  let httpSrv;
  let cleanupBrowser = () => {};

  const stop = () => {
    try { httpSrv?.close(() => process.exit(0)); } catch {}
    try { cleanupBrowser(); } catch {}
    setTimeout(() => process.exit(0), 1000).unref();
  };

  const validTok = t => {
    if (!t) return false;
    const a = Buffer.from(t), b = Buffer.from(token);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };

  httpSrv = http.createServer(async (req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    if (!u.pathname.startsWith('/api/')) {
      const qt = u.searchParams.get('token');
      if (qt && validTok(qt)) {
        res.setHeader('Set-Cookie', `uusb_inst_tok=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict`);
        if (u.pathname === '/') { res.writeHead(302, { Location: '/' }); return res.end(); }
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return fs.createReadStream(wizardHTML).pipe(res);
    }

    const tok = req.headers['x-usefulusb-token'] || parseCookies(req.headers.cookie).uusb_inst_tok;
    if (!validTok(tok)) return writeJSON(res, 401, { error: 'Nicht autorisiert' });

    if (req.method === 'GET' && u.pathname === '/api/info') {
      let catalog = [];
      try { catalog = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'catalog.json'), 'utf8')).apps || []; } catch {}
      return writeJSON(res, 200, {
        version: ver.version,
        removable: await listRemovableDrives(),
        allDrives: await listDrives(),
        catalog,
      });
    }
    if (req.method === 'GET' && u.pathname === '/api/drives') {
      return writeJSON(res, 200, { removable: await listRemovableDrives(), allDrives: await listDrives() });
    }
    if (req.method === 'POST' && u.pathname === '/api/install') {
      const chunks = []; for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!String(body.targetPath || '').trim()) return writeJSON(res, 400, { error: 'Bitte Ziel wählen' });
      ist.running = true; ist.done = false; ist.error = ''; ist.progress = 0; ist.logs = [];
      runDesktopInstall(ist, body, sourceRoot);
      return writeJSON(res, 200, { started: true });
    }
    if (req.method === 'GET' && u.pathname === '/api/status') return writeJSON(res, 200, ist);
    if (req.method === 'POST' && u.pathname === '/api/launch') {
      if (!ist.done || !ist.serverScript) return writeJSON(res, 400, { error: 'Keine Installation abgeschlossen' });
      if (process.platform !== 'win32') return writeJSON(res, 200, { message: `Bereit: ${ist.destDir}` });
      spawn(ist.exePath, [ist.serverScript], { cwd: ist.destDir, detached: true, stdio: 'ignore', windowsHide: true }).unref();
      writeJSON(res, 200, { ok: true });
      setTimeout(stop, 400);
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/close') {
      writeJSON(res, 200, { ok: true });
      setTimeout(stop, 150);
      return;
    }
    writeJSON(res, 404, { error: 'Not found' });
  });

  httpSrv.listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${httpSrv.address().port}/?token=${token}`;
    console.log(`UsefulUSB Desktop-Installer v${ver.version} läuft auf ${url}`);
    if (!noBrowser) {
      const { proc, cleanup } = openAppWindow(url, 920, 700, 'UsefulUSB_Installer');
      cleanupBrowser = cleanup;
      if (proc && !noAutoShutdown) proc.on('exit', () => setTimeout(stop, 1200));
    }
  });
}
