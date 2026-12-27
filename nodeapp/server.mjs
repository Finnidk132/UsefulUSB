import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';

import { resolvePaths, ensureDirs, readVersion, ConfigStore, NotesStore, APP_DIR } from './lib/paths.mjs';
import { encryptBytes, decryptBytes, encryptFile, decryptFile, Vault, generatePassword, generatePassphrase, analyzePassword, hashBytes, hashFile } from './lib/crypto.mjs';
import { renderQRPNG } from './lib/png.mjs';
import { listDrives, driveUsage, collectSysinfo, formatReportTXT, analyzeDisk, findDuplicates, deleteDuplicates, scanTempTargets, cleanTempTargets, listAutostart, toggleAutostart, listProcesses, killProcess, listConnections, getWiFiInfo, pingHost, lookupDNS, scanPorts } from './lib/sysmaint.mjs';
import { AppManager } from './lib/apps.mjs';
import { Updater } from './lib/updater.mjs';
import { randomToken, openAppWindow } from './lib/browser.mjs';

const COOKIE_NAME = 'uusb_session';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

function loadQR() {
  let qrPath = path.join(APP_DIR, 'qr.js');
  if (!fs.existsSync(qrPath)) qrPath = path.resolve(APP_DIR, '..', 'zeroexe', 'qr.js');
  const code = fs.readFileSync(qrPath, 'utf8');
  const ctx = { window: {}, TextEncoder, Uint8Array, Array, Math, String, RegExp, Error };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return ctx.window.UsefulQR;
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function validToken(given, expected) {
  if (!given || !expected) return false;
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function readBody(req, limit = 128 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > limit) throw new Error('Datei/Anfrage ist zu groß');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function readJSON(req) {
  const buf = await readBody(req, 4 * 1024 * 1024);
  if (!buf.length) return {};
  return JSON.parse(buf.toString('utf8'));
}

function writeJSON(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

function writeErr(res, status, msg) {
  writeJSON(res, status, { error: String(msg || 'Fehler') });
}

async function parseMultipart(req) {
  const ct = req.headers['content-type'] || '';
  const m = ct.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!m) throw new Error('Ungültiges Multipart-Formular');
  const boundary = `--${m[1] || m[2]}`;
  const raw = await readBody(req, 128 * 1024 * 1024);
  const fields = {};
  const files = {};
  const bBuf = Buffer.from(boundary);

  let pos = raw.indexOf(bBuf);
  while (pos >= 0) {
    pos += bBuf.length;
    if (raw.subarray(pos, pos + 2).toString() === '--') break;
    if (raw.subarray(pos, pos + 2).toString() === '\r\n') pos += 2;
    const hdrEnd = raw.indexOf('\r\n\r\n', pos);
    if (hdrEnd < 0) break;
    const hdrText = raw.subarray(pos, hdrEnd).toString('utf8');
    const dataStart = hdrEnd + 4;
    const nextB = raw.indexOf(bBuf, dataStart);
    if (nextB < 0) break;
    let dataEnd = nextB;
    if (raw[dataEnd - 2] === 13 && raw[dataEnd - 1] === 10) dataEnd -= 2;
    const content = raw.subarray(dataStart, dataEnd);

    const nameM = hdrText.match(/name="([^"]+)"/i);
    const fileM = hdrText.match(/filename="([^"]*)"/i);
    if (nameM) {
      if (fileM) files[nameM[1]] = { filename: path.basename(fileM[1]), data: content };
      else fields[nameM[1]] = content.toString('utf8');
    }
    pos = nextB;
  }
  return { fields, files };
}

export function createUsefulServer({ rootOverride, token, onShutdown }) {
  const paths = resolvePaths(rootOverride);
  ensureDirs(paths);
  const ver = readVersion();
  const cfgStore = new ConfigStore(paths.configPath, ver.repo);
  const notesStore = new NotesStore(paths.notesPath);
  const vault = new Vault(paths.vaultPath, paths.vaultDir, cfgStore.get().vaultAutoLockMin);
  const appsMgr = new AppManager(paths, cfgStore, ver.version);
  const updater = new Updater(paths, cfgStore, ver, onShutdown);
  const QR = loadQR();

  updater.cleanupOldApp();
  let uiDir = path.join(APP_DIR, 'ui');
  if (!fs.existsSync(uiDir)) uiDir = path.resolve(APP_DIR, '..', 'internal', 'web', 'static');

  let lastBeat = Date.now();
  let hadClient = false;

  const handler = async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');

    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = decodeURIComponent(urlObj.pathname);

    if (!pathname.startsWith('/api/')) {
      const qTok = urlObj.searchParams.get('token');
      if (qTok && validToken(qTok, token)) {
        res.setHeader('Set-Cookie', `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict`);
        lastBeat = Date.now(); hadClient = true;
        if (pathname === '/') {
          res.writeHead(302, { Location: '/' });
          res.end();
          return;
        }
      }
      const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const full = path.resolve(uiDir, rel);
      if (!full.startsWith(uiDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404); res.end('Not found'); return;
      }
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': rel === 'index.html' ? 'no-store' : 'public, max-age=300',
      });
      fs.createReadStream(full).pipe(res);
      return;
    }

    // Auth check for /api/*
    const hdrTok = req.headers['x-usefulusb-token'];
    const ckTok = parseCookies(req.headers.cookie)[COOKIE_NAME];
    if (!validToken(hdrTok || ckTok, token)) {
      writeErr(res, 401, 'Nicht autorisiert (Sitzungstoken fehlt oder ungültig)');
      return;
    }
    lastBeat = Date.now(); hadClient = true;

    try {
      const m = req.method || 'GET';

      if (m === 'POST' && pathname === '/api/heartbeat') return writeJSON(res, 200, { ok: true, version: ver.version });
      if (m === 'POST' && pathname === '/api/shutdown') {
        writeJSON(res, 200, { ok: true });
        if (onShutdown) setTimeout(onShutdown, 150);
        return;
      }

      if (m === 'GET' && pathname === '/api/dashboard') {
        const usage = await driveUsage(paths.rootDir);
        const upd = updater.state();
        const allApps = appsMgr.list();
        const home = os.homedir();
        return writeJSON(res, 200, {
          version: ver.version,
          buildDate: ver.buildDate,
          rootDir: paths.rootDir,
          usbUsage: usage || {},
          hasUsage: Boolean(usage),
          downloadsDir: home ? path.join(home, 'Downloads') : '',
          documentsDir: home ? path.join(home, 'Documents') : '',
          config: cfgStore.get(),
          vault: vault.status(),
          appsTotal: allApps.length,
          appsInstalled: allApps.filter(a => a.installed).length,
          updateInfo: upd.info,
          updateApply: upd.apply,
          notesCount: notesStore.list().length,
        });
      }

      if (m === 'GET' && pathname === '/api/config') return writeJSON(res, 200, cfgStore.get());
      if (m === 'POST' && pathname === '/api/config') {
        const patch = await readJSON(req);
        const updated = cfgStore.update(c => {
          for (const k of ['theme', 'favorites', 'autoUpdateCheck', 'autoUpdateInstall', 'updateRepo', 'customUpdateURL', 'vaultAutoLockMin', 'pomodoroStats', 'gameHighscores', 'colorSwatches', 'stickName']) {
            if (Object.prototype.hasOwnProperty.call(patch, k)) c[k] = patch[k];
          }
        });
        vault.setAutoLockMinutes(updated.vaultAutoLockMin);
        return writeJSON(res, 200, updated);
      }

      if (m === 'GET' && pathname === '/api/sysinfo') return writeJSON(res, 200, await collectSysinfo());
      if (m === 'GET' && pathname === '/api/sysinfo/export') {
        const ov = await collectSysinfo();
        if (urlObj.searchParams.get('format') === 'json') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="UsefulUSB-SystemInfo.json"' });
          return res.end(JSON.stringify(ov, null, 2));
        }
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="UsefulUSB-SystemInfo.txt"' });
        return res.end(formatReportTXT(ov));
      }

      if (m === 'POST' && pathname === '/api/password/generate') {
        const b = await readJSON(req);
        return writeJSON(res, 200, b.mode === 'passphrase' ? generatePassphrase(b.words, b.separator, b.addNumber) : generatePassword(b));
      }
      if (m === 'POST' && pathname === '/api/password/analyze') {
        const b = await readJSON(req);
        return writeJSON(res, 200, analyzePassword(b.password));
      }

      if (m === 'POST' && pathname === '/api/filecrypt/encrypt') {
        const b = await readJSON(req);
        return writeJSON(res, 200, { outputPath: encryptFile(b.srcPath, b.dstPath, b.password) });
      }
      if (m === 'POST' && pathname === '/api/filecrypt/decrypt') {
        const b = await readJSON(req);
        return writeJSON(res, 200, { outputPath: decryptFile(b.srcPath, b.dstPath, b.password) });
      }
      if (m === 'POST' && pathname === '/api/filecrypt/upload-encrypt') {
        const { fields, files } = await parseMultipart(req);
        if (!files.file) return writeErr(res, 400, 'Keine Datei ausgewählt');
        const enc = encryptBytes(files.file.data, fields.password);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${files.file.filename}.uusbenc"` });
        return res.end(enc);
      }
      if (m === 'POST' && pathname === '/api/filecrypt/upload-decrypt') {
        const { fields, files } = await parseMultipart(req);
        if (!files.file) return writeErr(res, 400, 'Keine Datei ausgewählt');
        const dec = decryptBytes(files.file.data, fields.password);
        const nm = files.file.filename.toLowerCase().endsWith('.uusbenc') ? files.file.filename.slice(0, -8) : `${files.file.filename}.decrypted`;
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${nm}"` });
        return res.end(dec);
      }

      if (m === 'POST' && pathname === '/api/duplicates/scan') {
        const b = await readJSON(req);
        return writeJSON(res, 200, findDuplicates(b.path || paths.rootDir, b.minSize || 1));
      }
      if (m === 'POST' && pathname === '/api/duplicates/delete') {
        const b = await readJSON(req);
        return writeJSON(res, 200, deleteDuplicates(b.root, b.paths));
      }

      if (m === 'POST' && (pathname === '/api/qr/svg' || pathname === '/api/qr/png')) {
        const b = await readJSON(req);
        const content = b.mode === 'wifi' ? QR.wifiPayload(b.ssid, b.password, b.auth, b.hidden) : String(b.text || '');
        if (!content.trim()) return writeErr(res, 400, 'Bitte Text, Link oder WLAN-Daten eingeben');
        const qr = QR.encode(content, b.ecc || 'M');
        if (pathname === '/api/qr/svg') {
          return writeJSON(res, 200, { svg: QR.toSVG(qr, b.size || 280, b.fg || '#0f172a', b.bg || '#ffffff'), version: qr.version, size: qr.size });
        }
        const png = renderQRPNG(qr, b.size || 512, b.fg || '#0f172a', b.bg || '#ffffff');
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Disposition': 'attachment; filename="UsefulUSB-QR.png"' });
        return res.end(png);
      }

      if (m === 'GET' && pathname === '/api/notes') return writeJSON(res, 200, notesStore.list());
      if (m === 'POST' && pathname === '/api/notes') return writeJSON(res, 200, notesStore.upsert(await readJSON(req)));
      if (m === 'DELETE' && pathname.startsWith('/api/notes/')) {
        notesStore.delete(pathname.slice('/api/notes/'.length));
        return writeJSON(res, 200, { ok: true });
      }

      if (m === 'POST' && pathname === '/api/hash/text') {
        const b = await readJSON(req);
        return writeJSON(res, 200, hashBytes(Buffer.from(String(b.text || ''), 'utf8'), 'Text', b.compare));
      }
      if (m === 'POST' && pathname === '/api/hash/file') {
        const b = await readJSON(req);
        return writeJSON(res, 200, hashFile(b.path, b.compare));
      }

      if (m === 'POST' && pathname === '/api/disk/analyze') {
        const b = await readJSON(req);
        return writeJSON(res, 200, analyzeDisk(b.path || paths.rootDir));
      }
      if (m === 'GET' && pathname === '/api/cleaner/scan') return writeJSON(res, 200, scanTempTargets());
      if (m === 'POST' && pathname === '/api/cleaner/clean') {
        const b = await readJSON(req);
        return writeJSON(res, 200, cleanTempTargets(b.ids));
      }

      if (m === 'GET' && pathname === '/api/autostart') return writeJSON(res, 200, await listAutostart(paths.disabledAutoPath));
      if (m === 'POST' && pathname === '/api/autostart/toggle') {
        const b = await readJSON(req);
        return writeJSON(res, 200, await toggleAutostart(paths.disabledAutoPath, b.id, Boolean(b.enable)));
      }

      if (m === 'GET' && pathname === '/api/processes') return writeJSON(res, 200, await listProcesses());
      if (m === 'POST' && pathname === '/api/processes/kill') {
        const b = await readJSON(req);
        await killProcess(b.pid);
        return writeJSON(res, 200, { ok: true });
      }
      if (m === 'GET' && pathname === '/api/connections') return writeJSON(res, 200, await listConnections());

      if (m === 'POST' && pathname === '/api/network/ping') {
        const b = await readJSON(req);
        return writeJSON(res, 200, await pingHost(b.host, b.count));
      }
      if (m === 'POST' && pathname === '/api/network/dns') {
        const b = await readJSON(req);
        return writeJSON(res, 200, await lookupDNS(b.host));
      }
      if (m === 'POST' && pathname === '/api/network/ports') {
        const b = await readJSON(req);
        return writeJSON(res, 200, await scanPorts(b.host, b.ports, b.timeoutMs));
      }
      if (m === 'GET' && pathname === '/api/wifi') return writeJSON(res, 200, await getWiFiInfo());

      if (m === 'GET' && pathname === '/api/apps') return writeJSON(res, 200, appsMgr.list());
      if (m === 'GET' && pathname === '/api/apps/progress') return writeJSON(res, 200, appsMgr.progress());
      if (m === 'POST' && pathname === '/api/apps/install') {
        const b = await readJSON(req);
        appsMgr.startInstallAsync(b.id);
        return writeJSON(res, 200, { ok: true });
      }
      if (m === 'POST' && pathname === '/api/apps/launch') {
        const b = await readJSON(req);
        appsMgr.launch(b.id);
        return writeJSON(res, 200, { ok: true });
      }
      if (m === 'POST' && pathname === '/api/apps/uninstall') {
        const b = await readJSON(req);
        await appsMgr.uninstall(b.id);
        return writeJSON(res, 200, { ok: true });
      }
      if (m === 'POST' && pathname === '/api/apps/custom') {
        const b = await readJSON(req);
        return writeJSON(res, 200, appsMgr.addCustomApp(b.name, b.exePath, b.category, b.description));
      }
      if (m === 'POST' && pathname === '/api/apps/refresh') {
        await updater.refreshCatalog();
        return writeJSON(res, 200, appsMgr.list());
      }

      if (m === 'GET' && pathname === '/api/vault/status') return writeJSON(res, 200, vault.status());
      if (m === 'POST' && pathname === '/api/vault/init') {
        vault.init((await readJSON(req)).password);
        return writeJSON(res, 200, vault.status());
      }
      if (m === 'POST' && pathname === '/api/vault/unlock') {
        try { vault.unlock((await readJSON(req)).password); } catch (e) { return writeErr(res, 401, e.message); }
        return writeJSON(res, 200, vault.status());
      }
      if (m === 'POST' && pathname === '/api/vault/lock') { vault.lock(); return writeJSON(res, 200, vault.status()); }
      if (m === 'POST' && pathname === '/api/vault/password') {
        const b = await readJSON(req);
        vault.changePassword(b.oldPassword, b.newPassword);
        return writeJSON(res, 200, { ok: true });
      }
      if (m === 'GET' && pathname === '/api/vault/items') {
        try { return writeJSON(res, 200, { status: vault.status(), ...vault.listItems() }); }
        catch (e) { return writeErr(res, 403, e.message); }
      }
      if (m === 'POST' && pathname === '/api/vault/logins') {
        try { return writeJSON(res, 200, vault.upsertLogin(await readJSON(req))); }
        catch (e) { return writeErr(res, 403, e.message); }
      }
      if (m === 'DELETE' && pathname.startsWith('/api/vault/logins/')) {
        try { vault.deleteLogin(pathname.slice('/api/vault/logins/'.length)); return writeJSON(res, 200, { ok: true }); }
        catch (e) { return writeErr(res, 403, e.message); }
      }
      if (m === 'POST' && pathname === '/api/vault/notes') {
        try { return writeJSON(res, 200, vault.upsertNote(await readJSON(req))); }
        catch (e) { return writeErr(res, 403, e.message); }
      }
      if (m === 'DELETE' && pathname.startsWith('/api/vault/notes/')) {
        try { vault.deleteNote(pathname.slice('/api/vault/notes/'.length)); return writeJSON(res, 200, { ok: true }); }
        catch (e) { return writeErr(res, 403, e.message); }
      }
      if (m === 'POST' && pathname === '/api/vault/files') {
        const { files } = await parseMultipart(req);
        if (!files.file) return writeErr(res, 400, 'Keine Datei ausgewählt');
        try { return writeJSON(res, 200, vault.addFile(files.file.filename, files.file.data)); }
        catch (e) { return writeErr(res, 403, e.message); }
      }
      if (m === 'GET' && pathname.startsWith('/api/vault/files/')) {
        try {
          const { name, data } = vault.getFile(pathname.slice('/api/vault/files/'.length));
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${name}"`, 'Content-Length': data.length });
          return res.end(data);
        } catch (e) { return writeErr(res, 403, e.message); }
      }
      if (m === 'DELETE' && pathname.startsWith('/api/vault/files/')) {
        try { vault.deleteFile(pathname.slice('/api/vault/files/'.length)); return writeJSON(res, 200, { ok: true }); }
        catch (e) { return writeErr(res, 403, e.message); }
      }

      if (m === 'GET' && pathname === '/api/update/status') {
        return writeJSON(res, 200, { currentVersion: ver.version, buildDate: ver.buildDate, ...updater.state(), config: cfgStore.get() });
      }
      if (m === 'POST' && pathname === '/api/update/check') {
        const info = await updater.check();
        return writeJSON(res, 200, { info, apply: updater.state().apply });
      }
      if (m === 'POST' && pathname === '/api/update/apply') {
        let info = updater.state().info;
        if (!info || !info.available) info = await updater.check();
        if (!info.available) return writeErr(res, 400, 'Keine neuere Version verfügbar');
        updater.downloadAndApply(info).catch(() => {});
        return writeJSON(res, 200, { started: true });
      }
      if (m === 'POST' && pathname === '/api/update/upload') {
        const { files } = await parseMultipart(req);
        if (!files.file) return writeErr(res, 400, 'Keine Update-ZIP gewählt');
        await updater.applyLocalZip(files.file.data);
        return writeJSON(res, 200, { ok: true });
      }

      writeErr(res, 404, `Endpoint nicht gefunden: ${m} ${pathname}`);
    } catch (err) {
      writeErr(res, 400, err.message || 'Unbekannter Fehler');
    }
  };

  const server = http.createServer(handler);
  return { server, paths, ver, cfgStore, vault, updater, getLastBeat: () => lastBeat, hasClient: () => hadClient };
}

function parseArgs(argv) {
  const opts = { port: 0, noBrowser: false, noAutoShutdown: false };
  for (const a of argv) {
    if (a.startsWith('--port=')) opts.port = parseInt(a.slice(7), 10) || 0;
    else if (a === '--no-browser') opts.noBrowser = true;
    else if (a === '--no-autoshutdown') opts.noAutoShutdown = true;
  }
  return opts;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const opts = parseArgs(process.argv.slice(2));
  const token = randomToken();
  let httpSrv;
  let cleanupBrowser = () => {};
  let shuttingDown = false;
  let ctxRef;

  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try { ctxRef?.vault?.lock(); } catch {}
    try { httpSrv?.close(() => process.exit(0)); } catch {}
    try { cleanupBrowser(); } catch {}
    setTimeout(() => process.exit(0), 1500).unref();
  };

  ctxRef = createUsefulServer({ token, onShutdown: shutdown });
  httpSrv = ctxRef.server;
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  httpSrv.listen(opts.port, '127.0.0.1', () => {
    const addr = httpSrv.address();
    const url = `http://127.0.0.1:${addr.port}/?token=${token}`;
    console.log(`UsefulUSB Desktop v${ctxRef.ver.version} läuft auf ${url}`);
    ctxRef.updater.startBackgroundCheck();

    if (!opts.noBrowser) {
      const { proc, cleanup } = openAppWindow(url, 1280, 820, 'UsefulUSB');
      cleanupBrowser = cleanup;
      if (!opts.noAutoShutdown) {
        if (proc) {
          proc.on('exit', () => {
            setTimeout(() => {
              if (Date.now() - ctxRef.getLastBeat() > 2500) shutdown();
            }, 3000);
          });
        }
        setInterval(() => {
          if (ctxRef.hasClient() && Date.now() - ctxRef.getLastBeat() > 45000) shutdown();
        }, 5000).unref();
      }
    }
  });
}
