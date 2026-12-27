import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dns from 'node:dns/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { atomicWriteFile } from './paths.mjs';

const execFileAsync = promisify(execFile);
const IS_WIN = process.platform === 'win32';

async function runHidden(cmd, args, timeout = 8000) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      windowsHide: true,
      timeout,
      maxBuffer: 8 * 1024 * 1024,
      encoding: 'utf8',
    });
    return { ok: true, stdout: stdout || '', stderr: stderr || '' };
  } catch (err) {
    return { ok: false, stdout: err.stdout || '', stderr: err.stderr || err.message || '' };
  }
}

export function humanBytes(b) {
  b = Number(b || 0);
  if (b < 1024) return `${b} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let idx = -1;
  do { b /= 1024; idx++; } while (b >= 1024 && idx < units.length - 1);
  return `${b.toFixed(2)} ${units[idx]}`;
}

function collectAdapters() {
  const ifs = os.networkInterfaces();
  const out = [];
  for (const [name, addrs] of Object.entries(ifs)) {
    const ext = (addrs || []).filter(a => !a.internal);
    if (!ext.length) continue;
    out.push({
      name,
      mac: ext[0].mac || '',
      addresses: ext.map(a => a.address),
      up: true,
    });
  }
  return out;
}

export async function listDrives() {
  if (IS_WIN) {
    const ps = `Get-CimInstance Win32_LogicalDisk | ForEach-Object { @{ path = "$($_.DeviceID)\\"; label = [string]$_.VolumeName; fileSystem = [string]$_.FileSystem; driveType = [int]$_.DriveType; totalBytes = [uint64]$_.Size; freeBytes = [uint64]$_.FreeSpace } } | ConvertTo-Json -Compress`;
    const r = await runHidden('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], 7000);
    if (r.ok && r.stdout.trim()) {
      try {
        const parsed = JSON.parse(r.stdout.trim());
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        return arr.filter(d => d.path).map(d => {
          const total = Number(d.totalBytes || 0);
          const free = Number(d.freeBytes || 0);
          const used = Math.max(0, total - free);
          const typeMap = { 2: 'removable', 3: 'fixed', 4: 'network', 5: 'optical' };
          return {
            path: d.path,
            label: d.label || '',
            fileSystem: d.fileSystem || '',
            type: typeMap[d.driveType] || 'other',
            totalBytes: total,
            freeBytes: free,
            usedBytes: used,
            usedPercent: total > 0 ? (used * 100) / total : 0,
            isRemovable: d.driveType === 2,
          };
        });
      } catch {}
    }
    return [];
  }

  const out = [];
  const rootUsage = await driveUsage('/');
  if (rootUsage) {
    rootUsage.label = 'System-Laufwerk';
    rootUsage.type = 'fixed';
    out.push(rootUsage);
  }
  if (process.env.USEFULUSB_MOCK_USB) {
    const mu = await driveUsage(process.env.USEFULUSB_MOCK_USB);
    if (mu) {
      mu.path = process.env.USEFULUSB_MOCK_USB;
      mu.label = 'USB-Stick (Demo)';
      mu.type = 'removable';
      mu.isRemovable = true;
      out.push(mu);
    }
  }
  return out;
}

export async function listRemovableDrives() {
  return (await listDrives()).filter(d => d.isRemovable);
}

export async function driveUsage(targetPath) {
  try {
    if (fs.statfsSync) {
      const st = fs.statfsSync(targetPath);
      const total = Number(st.blocks) * Number(st.bsize);
      const free = Number(st.bavail) * Number(st.bsize);
      const used = Math.max(0, total - free);
      return {
        path: targetPath,
        label: '',
        fileSystem: IS_WIN ? 'ntfs/fat' : 'posix',
        type: 'fixed',
        totalBytes: total,
        freeBytes: free,
        usedBytes: used,
        usedPercent: total > 0 ? (used * 100) / total : 0,
        isRemovable: false,
      };
    }
  } catch {}
  return null;
}

export async function collectSysinfo() {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const cpus = os.cpus();
  const upSec = Math.floor(os.uptime());
  const d = Math.floor(upSec / 86400);
  const h = Math.floor((upSec % 86400) / 3600);
  const m = Math.floor((upSec % 3600) / 60);

  const ov = {
    hostname: os.hostname(),
    os: IS_WIN ? 'Windows' : os.platform(),
    osVersion: os.release(),
    arch: os.arch(),
    cpuName: cpus[0]?.model?.trim() || os.arch(),
    cpuCores: cpus.length,
    ramTotal: totalMem,
    ramUsed: Math.max(0, totalMem - freeMem),
    ramFree: freeMem,
    gpuName: '',
    uptime: `${d}d ${h}h ${m}m`,
    username: os.userInfo().username,
    battery: { present: false, percent: 0, charging: false },
    drives: await listDrives(),
    adapters: collectAdapters(),
    collectedAt: new Date().toLocaleString('de-DE'),
  };

  if (IS_WIN) {
    const ps = `
$os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
$gpu = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Select-Object -First 1
$bat = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
@{
  os = if($os){ $os.Caption } else { 'Windows' }
  osVer = if($os){ "$($os.Version) (Build $($os.BuildNumber))" } else { '' }
  gpu = if($gpu){ $gpu.Name.Trim() } else { '' }
  batPresent = [bool]$bat
  batPct = if($bat){ [int]$bat.EstimatedChargeRemaining } else { 0 }
  batCharging = if($bat){ $bat.BatteryStatus -eq 2 } else { $false }
} | ConvertTo-Json -Compress`;
    const r = await runHidden('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], 7000);
    if (r.ok && r.stdout.trim()) {
      try {
        const psObj = JSON.parse(r.stdout.trim());
        if (psObj.os) ov.os = psObj.os;
        if (psObj.osVer) ov.osVersion = psObj.osVer;
        ov.gpuName = psObj.gpu || '';
        ov.battery = { present: Boolean(psObj.batPresent), percent: Number(psObj.batPct || 0), charging: Boolean(psObj.batCharging) };
      } catch {}
    }
  }
  return ov;
}

export function formatReportTXT(s) {
  const lines = [
    '=== UsefulUSB Desktop System-Info Bericht ===',
    `Erstellt am:     ${s.collectedAt}`,
    `Computername:    ${s.hostname}`,
    `Benutzer:        ${s.username}`,
    `Betriebssystem:  ${s.os} (${s.osVersion})`,
    `Architektur:     ${s.arch}`,
    `Prozessor:       ${s.cpuName} (${s.cpuCores} Kerne/Threads)`,
    `Arbeitsspeicher: ${humanBytes(s.ramUsed)} genutzt / ${humanBytes(s.ramTotal)} gesamt (${humanBytes(s.ramFree)} frei)`,
  ];
  if (s.gpuName) lines.push(`Grafikkarte:     ${s.gpuName}`);
  lines.push(`Laufzeit:        ${s.uptime}`);
  if (s.battery?.present) lines.push(`Akku:            ${s.battery.percent}% (${s.battery.charging ? 'Lädt' : 'Akkubetrieb'})`);
  lines.push('', '--- Laufwerke ---');
  for (const drv of s.drives || []) {
    lines.push(`${drv.path.padEnd(6)} ${(drv.label || '(Ohne Namen)').padEnd(18)} ${drv.type.padEnd(10)} ${humanBytes(drv.freeBytes)} frei von ${humanBytes(drv.totalBytes)} (${drv.usedPercent.toFixed(1)}% belegt)`);
  }
  lines.push('', '--- Netzwerkadapter ---');
  for (const a of s.adapters || []) {
    lines.push(`${a.name} MAC=${a.mac} IPs=${(a.addresses || []).join(', ')}`);
  }
  return lines.join('\n') + '\n';
}

/* ---- Disk Space Analyzer ---- */
export function analyzeDisk(root, maxFiles = 50000) {
  const abs = path.resolve(String(root || ''));
  const st = fs.statSync(abs);
  if (!st.isDirectory()) throw new Error('Der angegebene Pfad ist kein Ordner');

  const entries = [];
  const allFiles = [];
  let totalSize = 0;
  let totalFiles = 0;
  let scanned = 0;
  let truncated = false;

  const walk = (dir, acc) => {
    let list;
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of list) {
      if (d.isSymbolicLink()) continue;
      const full = path.join(dir, d.name);
      if (d.isDirectory()) {
        walk(full, acc);
        if (truncated) return;
      } else if (d.isFile()) {
        scanned++;
        if (scanned > maxFiles) { truncated = true; return; }
        let sz = 0;
        try { sz = fs.statSync(full).size; } catch { continue; }
        acc.size += sz;
        acc.count++;
        allFiles.push({ name: d.name, path: full, isDir: false, size: sz, fileCount: 1, percent: 0 });
      }
    }
  };

  for (const ch of fs.readdirSync(abs, { withFileTypes: true })) {
    if (ch.isSymbolicLink()) continue;
    const full = path.join(abs, ch.name);
    if (ch.isFile()) {
      let sz = 0;
      try { sz = fs.statSync(full).size; } catch { continue; }
      totalSize += sz; totalFiles++; scanned++;
      const de = { name: ch.name, path: full, isDir: false, size: sz, fileCount: 1, percent: 0 };
      entries.push(de);
      allFiles.push(de);
    } else if (ch.isDirectory()) {
      const acc = { size: 0, count: 0 };
      walk(full, acc);
      totalSize += acc.size;
      totalFiles += acc.count;
      entries.push({ name: ch.name, path: full, isDir: true, size: acc.size, fileCount: acc.count, percent: 0 });
      if (truncated) break;
    }
  }

  entries.sort((a, b) => b.size - a.size);
  for (const e of entries) e.percent = totalSize > 0 ? (e.size * 100) / totalSize : 0;
  allFiles.sort((a, b) => b.size - a.size);
  const topFiles = allFiles.slice(0, 25);
  for (const f of topFiles) f.percent = totalSize > 0 ? (f.size * 100) / totalSize : 0;

  return { root: abs, totalSize, totalFiles, entries: entries.slice(0, 60), topFiles, truncated };
}

/* ---- 3-Pass Duplicate Finder ---- */
function hashPrefix(filePath, n = 4096) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(n);
    const read = fs.readSync(fd, buf, 0, n, 0);
    return crypto.createHash('sha256').update(buf.subarray(0, read)).digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}

function hashFull(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const h = crypto.createHash('sha256');
  const buf = Buffer.allocUnsafe(64 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
    return h.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}

export function findDuplicates(root, minSize = 1, maxFiles = 40000) {
  const abs = path.resolve(String(root || ''));
  const bySize = new Map();
  let scanned = 0;

  const walk = dir => {
    let list;
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of list) {
      if (d.isSymbolicLink()) continue;
      const full = path.join(dir, d.name);
      if (d.isDirectory()) walk(full);
      else if (d.isFile()) {
        scanned++;
        if (scanned > maxFiles) return;
        let st;
        try { st = fs.statSync(full); } catch { continue; }
        if (st.size < minSize) continue;
        if (!bySize.has(st.size)) bySize.set(st.size, []);
        bySize.get(st.size).push({ path: full, size: st.size, modTime: st.mtime.toISOString().slice(0, 16).replace('T', ' ') });
      }
    }
  };
  walk(abs);

  const byPrefix = new Map();
  for (const list of bySize.values()) {
    if (list.length < 2) continue;
    for (const f of list) {
      let h;
      try { h = hashPrefix(f.path, 4096); } catch { continue; }
      if (!byPrefix.has(h)) byPrefix.set(h, []);
      byPrefix.get(h).push(f);
    }
  }

  const byFull = new Map();
  for (const list of byPrefix.values()) {
    if (list.length < 2) continue;
    for (const f of list) {
      let h;
      try { h = hashFull(f.path); } catch { continue; }
      if (!byFull.has(h)) byFull.set(h, []);
      byFull.get(h).push(f);
    }
  }

  const groups = [];
  let totalReclaim = 0;
  for (const [hash, files] of byFull.entries()) {
    if (files.length < 2) continue;
    files.sort((a, b) => a.path.localeCompare(b.path));
    const reclaim = files[0].size * (files.length - 1);
    totalReclaim += reclaim;
    groups.push({ hash, size: files[0].size, reclaimableSize: reclaim, files });
  }
  groups.sort((a, b) => b.reclaimableSize - a.reclaimableSize);
  return { root: abs, scannedFiles: scanned, duplicateGroups: groups, totalReclaim };
}

function isWithin(root, target) {
  const rel = path.relative(root, target);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function deleteDuplicates(root, paths) {
  const cleanRoot = path.resolve(String(root || ''));
  let deletedCount = 0;
  let freedBytes = 0;
  const errors = [];
  for (const p of paths || []) {
    const cleanP = path.resolve(String(p));
    if (!isWithin(cleanRoot, cleanP)) {
      errors.push(`${p}: außerhalb des gescannten Ordners (blockiert)`);
      continue;
    }
    try {
      const st = fs.statSync(cleanP);
      if (st.isDirectory()) { errors.push(`${p}: ist ein Ordner`); continue; }
      fs.unlinkSync(cleanP);
      deletedCount++;
      freedBytes += st.size;
    } catch (err) {
      errors.push(`${p}: ${err.message}`);
    }
  }
  return { deletedCount, freedBytes, errors };
}

/* ---- Temp Cleaner ---- */
function tempDirs() {
  if (IS_WIN) {
    const list = [{ id: 'user_temp', name: 'Benutzer-Temp (%TEMP%)', path: os.tmpdir() }];
    const local = process.env.LOCALAPPDATA || '';
    if (local) {
      list.push(
        { id: 'local_temp', name: 'AppData Local Temp', path: path.join(local, 'Temp') },
        { id: 'inet_cache', name: 'Windows Internet-Cache', path: path.join(local, 'Microsoft', 'Windows', 'INetCache') },
        { id: 'crash_dumps', name: 'Absturzberichte (CrashDumps)', path: path.join(local, 'CrashDumps') },
      );
    }
    return list;
  }
  return [{ id: 'user_temp', name: 'Benutzer-Temp (/tmp/usefulusb-demo-cache)', path: path.join(os.tmpdir(), 'usefulusb-demo-cache') }];
}

export function scanTempTargets() {
  const seen = new Set();
  const out = [];
  for (const t of tempDirs()) {
    const clean = path.resolve(t.path);
    if (seen.has(clean) || !fs.existsSync(clean)) continue;
    seen.add(clean);
    let fileCount = 0, bytes = 0;
    const walk = dir => {
      let list;
      try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const d of list) {
        if (d.isSymbolicLink()) continue;
        const full = path.join(dir, d.name);
        if (d.isDirectory()) walk(full);
        else if (d.isFile()) {
          try { bytes += fs.statSync(full).size; fileCount++; } catch {}
        }
      }
    };
    walk(clean);
    out.push({ id: t.id, name: t.name, path: clean, fileCount, bytes });
  }
  return out;
}

export function cleanTempTargets(ids) {
  const sel = new Set(ids || []);
  let deletedFiles = 0, freedBytes = 0, skippedFiles = 0;
  for (const t of tempDirs()) {
    if (!sel.has(t.id) || !fs.existsSync(t.path)) continue;
    const walk = dir => {
      let list;
      try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const d of list) {
        if (d.isSymbolicLink()) continue;
        const full = path.join(dir, d.name);
        if (d.isDirectory()) walk(full);
        else if (d.isFile()) {
          try {
            const sz = fs.statSync(full).size;
            fs.unlinkSync(full);
            deletedFiles++;
            freedBytes += sz;
          } catch { skippedFiles++; }
        }
      }
    };
    walk(path.resolve(t.path));
  }
  return { deletedFiles, freedBytes, skippedFiles };
}

/* ---- Autostart ---- */
function loadDisabled(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')).items || []; } catch { return []; }
}
function saveDisabled(p, items) {
  atomicWriteFile(p, JSON.stringify({ items }, null, 2), 0o600);
}

async function queryRegRun(key, loc, editable) {
  const r = await runHidden('reg.exe', ['query', key]);
  if (!r.ok) return [];
  const items = [];
  for (const rawLine of r.stdout.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('HKEY_')) continue;
    const idx = line.indexOf('    REG_');
    if (idx < 0) continue;
    const name = line.slice(0, idx).trim();
    const rest = line.slice(idx).trim();
    const parts = rest.split(/\s{2,}/);
    const val = parts.slice(1).join(' ').trim();
    items.push({ id: `${loc}:${name}`, name, command: val, location: loc, enabled: true, editable });
  }
  return items;
}

export async function listAutostart(disabledPath) {
  if (!IS_WIN) {
    return [{ id: 'hkcu:demo', name: 'Nur unter Windows verfügbar', command: 'HKCU\\...\\Run', location: 'hkcu', enabled: true, editable: false }];
  }
  const items = [
    ...(await queryRegRun('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'hkcu', true)),
    ...(await queryRegRun('HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'hklm', false)),
  ];
  const appdata = process.env.APPDATA || '';
  if (appdata) {
    const startup = path.join(appdata, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
    if (fs.existsSync(startup)) {
      for (const e of fs.readdirSync(startup, { withFileTypes: true })) {
        if (e.isDirectory() || e.name.toLowerCase() === 'desktop.ini') continue;
        items.push({ id: `startup_folder:${e.name}`, name: e.name, command: path.join(startup, e.name), location: 'startup_folder', enabled: true, editable: true });
      }
    }
  }
  for (const d of loadDisabled(disabledPath)) {
    items.push({ ...d, enabled: false, editable: true });
  }
  return items;
}

export async function toggleAutostart(disabledPath, id, enable) {
  if (!IS_WIN) throw new Error('Autostart-Verwaltung ist nur unter Windows verfügbar');
  const disabled = loadDisabled(disabledPath);
  if (!enable) {
    const active = (await listAutostart(disabledPath)).find(it => it.id === id && it.enabled);
    if (!active) throw new Error('Eintrag nicht gefunden');
    if (!active.editable) throw new Error('System-Autostart erfordert Administratorrechte');
    if (active.location === 'hkcu') {
      const r = await runHidden('reg.exe', ['delete', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', active.name, '/f']);
      if (!r.ok) throw new Error('Konnte HKCU-Eintrag nicht deaktivieren');
    } else if (active.location === 'startup_folder') {
      fs.renameSync(active.command, `${active.command}.disabled`);
      active.command = `${active.command}.disabled`;
    }
    disabled.push({ ...active, enabled: false });
    saveDisabled(disabledPath, disabled);
    return listAutostart(disabledPath);
  }
  const target = disabled.find(d => d.id === id);
  if (!target) throw new Error('Deaktivierter Eintrag nicht gefunden');
  if (target.location === 'hkcu') {
    const r = await runHidden('reg.exe', ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', target.name, '/t', 'REG_SZ', '/d', target.command, '/f']);
    if (!r.ok) throw new Error('Konnte HKCU-Eintrag nicht aktivieren');
  } else if (target.location === 'startup_folder') {
    fs.renameSync(target.command, target.command.replace(/\.disabled$/, ''));
  }
  saveDisabled(disabledPath, disabled.filter(d => d.id !== id));
  return listAutostart(disabledPath);
}

/* ---- Processes, Connections & WiFi ---- */
export async function listProcesses() {
  if (IS_WIN) {
    const r = await runHidden('tasklist.exe', ['/FO', 'CSV', '/NH']);
    if (!r.ok) return [];
    const procs = [];
    for (const line of r.stdout.split('\n')) {
      const m = line.trim().match(/^"([^"]*)","([^"]*)","[^"]*","[^"]*","([^"]*)"$/);
      if (!m) continue;
      const pid = parseInt(m[2], 10) || 0;
      const memKB = parseInt(m[3].replace(/\D/g, ''), 10) || 0;
      procs.push({ name: m[1], pid, memKB, memStr: m[3] });
    }
    return procs.sort((a, b) => b.memKB - a.memKB).slice(0, 150);
  }
  const r = await runHidden('ps', ['-eo', 'pid,rss,comm', '--sort=-rss']);
  if (!r.ok) return [];
  return r.stdout.split('\n').slice(1).map(l => {
    const f = l.trim().split(/\s+/);
    if (f.length < 3) return null;
    const rss = parseInt(f[1], 10) || 0;
    return { pid: parseInt(f[0], 10) || 0, memKB: rss, memStr: `${Math.round(rss / 1024)} MB`, name: f[2] };
  }).filter(Boolean).slice(0, 100);
}

export async function killProcess(pid) {
  const p = Number(pid);
  if (!IS_WIN) throw new Error('Prozess beenden ist unter Windows aktiv');
  if (p <= 4) throw new Error('Systemprozess kann nicht beendet werden');
  const r = await runHidden('taskkill.exe', ['/PID', String(p), '/F']);
  if (!r.ok) throw new Error(r.stderr || 'Konnte Prozess nicht beenden');
}

export async function listConnections() {
  if (IS_WIN) {
    const r = await runHidden('netstat.exe', ['-ano']);
    if (!r.ok) return [];
    const conns = [];
    for (const line of r.stdout.split('\n')) {
      const f = line.trim().split(/\s+/);
      if (f.length < 4 || (f[0] !== 'TCP' && f[0] !== 'UDP')) continue;
      conns.push(f[0] === 'TCP' && f.length >= 5
        ? { proto: f[0], local: f[1], remote: f[2], state: f[3], pid: f[4] }
        : { proto: f[0], local: f[1], remote: f[2], state: '', pid: f[3] });
      if (conns.length >= 250) break;
    }
    return conns;
  }
  const r = await runHidden('ss', ['-tun']);
  if (!r.ok) return [];
  return r.stdout.split('\n').slice(1).map(l => {
    const f = l.trim().split(/\s+/);
    return f.length >= 5 ? { proto: f[0].toUpperCase(), state: f[1], local: f[3], remote: f[4], pid: '-' } : null;
  }).filter(Boolean).slice(0, 100);
}

export async function getWiFiInfo() {
  if (!IS_WIN) {
    return { connected: false, ssid: '', signal: '', channel: '', radio: '', auth: '', profiles: [], raw: 'WLAN-Profilauslesung ist unter Windows per netsh verfügbar.' };
  }
  const info = { connected: false, ssid: '', signal: '', channel: '', radio: '', auth: '', profiles: [], raw: '' };
  const r = await runHidden('netsh.exe', ['wlan', 'show', 'interfaces']);
  if (r.ok) {
    info.raw = r.stdout.trim();
    for (const line of r.stdout.split('\n')) {
      const idx = line.indexOf(':');
      if (idx < 0) continue;
      const k = line.slice(0, idx).trim().toLowerCase();
      const v = line.slice(idx + 1).trim();
      if (k === 'state' || k === 'status') { if (v.toLowerCase().includes('connected') || v.toLowerCase().includes('verbunden')) info.connected = true; }
      else if (k === 'ssid') info.ssid = v;
      else if (k === 'signal') info.signal = v;
      else if (k === 'channel' || k === 'kanal') info.channel = v;
      else if (k.includes('radio') || k.includes('funktyp')) info.radio = v;
      else if (k.includes('authentication') || k.includes('authentifizierung')) info.auth = v;
    }
  }
  const pr = await runHidden('netsh.exe', ['wlan', 'show', 'profiles']);
  if (pr.ok) {
    for (const line of pr.stdout.split('\n')) {
      if (!line.includes(':')) continue;
      const [k, ...rest] = line.split(':');
      if (!k.toLowerCase().includes('profil')) continue;
      const name = rest.join(':').trim();
      if (!name) continue;
      let key = '';
      const kr = await runHidden('netsh.exe', ['wlan', 'show', 'profile', `name=${name}`, 'key=clear']);
      if (kr.ok) {
        for (const kl of kr.stdout.split('\n')) {
          const low = kl.toLowerCase();
          if (low.includes('key content') || low.includes('schlüsselinhalt')) {
            key = kl.split(':').slice(1).join(':').trim();
          }
        }
      }
      info.profiles.push({ name, key });
      if (info.profiles.length >= 40) break;
    }
  }
  return info;
}

/* ---- Network Diagnostics ---- */
export async function pingHost(host, count = 4) {
  const h = String(host || '').trim();
  if (!h || h.startsWith('-')) throw new Error('Ungültiger Hostname');
  const c = Math.max(1, Math.min(6, Number(count) || 4));
  const args = IS_WIN ? ['-n', String(c), '-w', '1500', h] : ['-c', String(c), '-W', '2', h];
  const r = await runHidden('ping', args, 10000);
  return { output: (r.stdout || r.stderr).trim(), error: r.ok ? '' : 'Ping fehlgeschlagen' };
}

export async function lookupDNS(host) {
  const h = String(host || '').trim();
  if (!h) throw new Error('Hostname darf nicht leer sein');
  const res = { host: h, ips: [], mx: [], txt: [], cname: '' };
  try { res.ips = (await dns.lookup(h, { all: true })).map(x => x.address); } catch {}
  try { res.mx = (await dns.resolveMx(h)).map(m => `${m.exchange} (Prio ${m.priority})`); } catch {}
  try { res.txt = (await dns.resolveTxt(h)).map(t => t.join('')); } catch {}
  try { const cn = await dns.resolveCname(h); if (cn[0]) res.cname = cn[0]; } catch {}
  return res;
}

const PORT_LABELS = {
  21: 'FTP', 22: 'SSH', 23: 'Telnet', 25: 'SMTP', 53: 'DNS', 80: 'HTTP',
  110: 'POP3', 135: 'RPC', 139: 'NetBIOS', 143: 'IMAP', 443: 'HTTPS', 445: 'SMB',
  587: 'SMTP/TLS', 993: 'IMAPS', 1433: 'MSSQL', 3306: 'MySQL', 3389: 'RDP',
  5432: 'PostgreSQL', 5900: 'VNC', 8080: 'HTTP-Alt', 8443: 'HTTPS-Alt',
};

export function parsePortList(spec) {
  const seen = new Set();
  const out = [];
  for (const part of String(spec || '').split(',')) {
    const p = part.trim();
    if (!p) continue;
    if (p.includes('-')) {
      const [a, b] = p.split('-', 2).map(x => parseInt(x.trim(), 10));
      if (Number.isNaN(a) || Number.isNaN(b) || a > b) continue;
      for (let x = a; x <= b && out.length < 100; x++) {
        if (x >= 1 && x <= 65535 && !seen.has(x)) { seen.add(x); out.push(x); }
      }
    } else {
      const x = parseInt(p, 10);
      if (!Number.isNaN(x) && x >= 1 && x <= 65535 && !seen.has(x) && out.length < 100) {
        seen.add(x); out.push(x);
      }
    }
  }
  return out;
}

export async function scanPorts(host, portsSpec, timeoutMs = 500) {
  const h = String(host || '').trim();
  if (!h) throw new Error('Host/IP darf nicht leer sein');
  const ports = portsSpec ? parsePortList(portsSpec) : [21, 22, 53, 80, 135, 139, 443, 445, 3306, 3389, 5432, 8080, 8443];
  const tmo = Math.max(100, Math.min(2000, Number(timeoutMs) || 500));

  const checkOne = port => new Promise(resolve => {
    const start = Date.now();
    const sock = new net.Socket();
    let done = false;
    const finish = open => {
      if (done) return; done = true;
      sock.destroy();
      resolve({ port, open, label: PORT_LABELS[port] || '', timeMs: Date.now() - start });
    };
    sock.setTimeout(tmo);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    sock.connect(port, h);
  });

  const results = await Promise.all(ports.slice(0, 100).map(checkOne));
  return results.sort((a, b) => a.port - b.port);
}
