import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const APP_DIR = path.resolve(__dirname, '..');

export function resolvePaths(rootOverride) {
  const root = rootOverride || process.env.USEFULUSB_ROOT
    ? path.resolve(rootOverride || process.env.USEFULUSB_ROOT)
    : path.resolve(APP_DIR, '..');
  const dataDir = path.join(root, 'UsefulUSB_Data');
  const appsDir = path.join(root, 'PortableApps');
  const vaultDir = path.join(root, 'Vault');
  return {
    rootDir: root,
    appDir: APP_DIR,
    runtimeExe: process.execPath,
    dataDir,
    appsDir,
    vaultDir,
    configPath: path.join(dataDir, 'config.json'),
    notesPath: path.join(dataDir, 'notes.json'),
    catalogCachePath: path.join(dataDir, 'catalog_cache.json'),
    vaultPath: path.join(dataDir, 'vault.uusb'),
    disabledAutoPath: path.join(dataDir, 'disabled_autostart.json'),
  };
}

export function ensureDir(dir) {
  if (!dir) return;
  if (fs.existsSync(dir)) return;
  fs.mkdirSync(dir, { recursive: true });
}

export function ensureDirs(paths) {
  for (const d of [paths.dataDir, paths.appsDir, paths.vaultDir]) {
    ensureDir(d);
  }
}

export function atomicWriteFile(filePath, data, mode = 0o600) {
  ensureDir(path.dirname(filePath));
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, data, { mode });
  try {
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { fs.rmSync(filePath, { force: true }); } catch {}
    fs.renameSync(tmp, filePath);
  }
}

export function readVersion() {
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'version.json'), 'utf8'));
    return {
      version: meta.version || '1.2.0',
      repo: meta.repo || 'Finnidk132/UsefulUSB',
      buildDate: meta.buildDate || 'dev',
    };
  } catch {
    return { version: '1.2.0', repo: 'Finnidk132/UsefulUSB', buildDate: 'dev' };
  }
}

export function defaultConfig(repo = 'Finnidk132/UsefulUSB') {
  return {
    theme: 'dark',
    favorites: ['password', 'qr', 'sysinfo', 'vault', 'apps'],
    autoUpdateCheck: true,
    autoUpdateInstall: false,
    updateRepo: repo,
    customUpdateURL: '',
    vaultAutoLockMin: 10,
    pomodoroStats: { date: '', completedToday: 0, totalCompleted: 0, focusMinutes: 25, shortBreakMin: 5, longBreakMin: 15 },
    gameHighscores: { snake: 0, game2048: 0, minesweeperEasy: 0, minesweeperMed: 0, minesweeperHard: 0 },
    colorSwatches: ['#6366f1', '#06b6d4', '#10b981', '#f59e0b', '#ef4444'],
    customApps: [],
    stickName: '',
  };
}

export class ConfigStore {
  constructor(configPath, defaultRepo = 'Finnidk132/UsefulUSB') {
    this.path = configPath;
    this.defaultRepo = defaultRepo;
    this.cfg = defaultConfig(defaultRepo);
    this._load();
  }
  _load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.path, 'utf8'));
      this.cfg = { ...defaultConfig(this.defaultRepo), ...raw };
      this._normalize();
    } catch (err) {
      if (err.code === 'ENOENT') {
        this._save();
      } else {
        try { fs.copyFileSync(this.path, this.path + '.bak'); } catch {}
        this.cfg = defaultConfig(this.defaultRepo);
        this._save();
      }
    }
  }
  _normalize() {
    if (this.cfg.theme !== 'light' && this.cfg.theme !== 'dark') this.cfg.theme = 'dark';
    if (!this.cfg.updateRepo) this.cfg.updateRepo = this.defaultRepo;
    if (!this.cfg.vaultAutoLockMin || this.cfg.vaultAutoLockMin <= 0) this.cfg.vaultAutoLockMin = 10;
    if (!Array.isArray(this.cfg.favorites)) this.cfg.favorites = [];
    if (!Array.isArray(this.cfg.colorSwatches)) this.cfg.colorSwatches = [];
    if (!Array.isArray(this.cfg.customApps)) this.cfg.customApps = [];
    this.cfg.pomodoroStats = { ...defaultConfig().pomodoroStats, ...(this.cfg.pomodoroStats || {}) };
    this.cfg.gameHighscores = { ...defaultConfig().gameHighscores, ...(this.cfg.gameHighscores || {}) };
  }
  _save() {
    atomicWriteFile(this.path, JSON.stringify(this.cfg, null, 2), 0o600);
  }
  get() {
    return structuredClone(this.cfg);
  }
  update(fn) {
    fn(this.cfg);
    this._normalize();
    this._save();
    return this.get();
  }
}

export class NotesStore {
  constructor(notesPath) {
    this.path = notesPath;
    this.notes = [];
    try {
      const parsed = JSON.parse(fs.readFileSync(notesPath, 'utf8'));
      if (Array.isArray(parsed)) this.notes = parsed;
    } catch {
      this.notes = [{
        id: 'welcome',
        title: 'Willkommen bei UsefulUSB Desktop',
        content: 'Alle deine Notizen werden direkt auf diesem USB-Stick gespeichert — 100 % portabel, Smart-App-Control-kompatibel und ohne Spuren auf dem PC.\n\n- [x] UsefulUSB eingerichtet\n- [ ] Wunsch-Tools im Portable-App-Manager laden\n- [ ] Passwort-Tresor mit Master-Passwort schützen',
        updatedAt: new Date().toISOString(),
      }];
      this._save();
    }
  }
  _save() {
    atomicWriteFile(this.path, JSON.stringify(this.notes, null, 2), 0o600);
  }
  list() { return structuredClone(this.notes); }
  upsert(n) {
    const item = {
      id: n.id || crypto.randomBytes(6).toString('hex'),
      title: String(n.title ?? ''),
      content: String(n.content ?? ''),
      updatedAt: new Date().toISOString(),
    };
    const idx = this.notes.findIndex(x => x.id === item.id);
    if (idx >= 0) this.notes[idx] = item;
    else this.notes.unshift(item);
    this._save();
    return item;
  }
  delete(id) {
    this.notes = this.notes.filter(x => x.id !== id);
    this._save();
  }
}
