import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

export function randomToken() {
  return crypto.randomBytes(32).toString('hex');
}

function findWindowsChromium() {
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  const candidates = [
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    local ? path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    local ? path.join(local, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') : '',
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return '';
}

export function openAppWindow(url, width = 1280, height = 820, prefix = 'UsefulUSB') {
  let cleanup = () => {};
  if (process.platform === 'win32') {
    const bin = findWindowsChromium();
    if (bin) {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}_ui_`));
      cleanup = () => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} };
      const proc = spawn(bin, [
        `--app=${url}`,
        `--window-size=${width},${height}`,
        '--disable-extensions',
        '--disable-sync',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-features=TranslateUI',
        `--user-data-dir=${tmpDir}`,
      ], { stdio: 'ignore', windowsHide: false });
      return { proc, cleanup };
    }
    spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }).unref();
    return { proc: null, cleanup };
  }
  spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  return { proc: null, cleanup };
}
