/* UsefulUSB Zero-EXE Edition (Smart-App-Control-kompatibel) — läuft 100 % offline auch auf file:// */
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const C = window.UsefulCrypto;
  const Q = window.UsefulQR;
  const VER = window.USEFULUSB_VERSION || '1.1.0';
  const DEFAULT_REPO = window.USEFULUSB_REPO || 'Finnidk132/UsefulUSB';
  const LS_CFG = 'usefulusb_cfg_v1';
  const LS_NOTES = 'usefulusb_notes_v1';
  const LS_VAULT = 'usefulusb_vault_uusb_b64';

  const DEFAULT_CFG = {
    theme: 'dark',
    stickName: '',
    autoUpdateCheck: true,
    updateRepo: DEFAULT_REPO,
    vaultAutoLockMin: 10,
    favorites: ['password', 'filecrypt', 'qr', 'vault', 'apps', 'duplicates'],
    pomodoroStats: { focusMinutes: 25, shortBreakMin: 5, longBreakMin: 15, completedToday: 0, totalCompleted: 0 },
    gameHighscores: {},
    colorSwatches: ['#6366f1', '#06b6d4', '#10b981', '#f59e0b', '#ef4444'],
  };

  const TOOLS = [
    { id: 'dashboard', title: 'Übersicht', icon: '🏠', desc: 'Start, Status & Schnellzugriff' },
    { id: 'setup', title: 'USB-Stick einrichten', icon: '🔌', desc: 'Setup-Anleitung, Backup & Spuren löschen' },
    { id: 'sysinfo', title: 'System-Info & Diagnose', icon: '💻', desc: 'Hardware-Info & PC_Diagnose.bat Import' },
    { id: 'password', title: 'Passwort-Generator', icon: '🔑', desc: 'Zufallspasswörter & deutsche Passphrasen' },
    { id: 'filecrypt', title: 'Datei-Verschlüsselung', icon: '🛡️', desc: 'AES-256-GCM (.uusbenc) 100 % offline' },
    { id: 'duplicates', title: 'Duplikate-Finder', icon: '🗂️', desc: 'Ordner per SHA-256 scannen + Lösch-Skript' },
    { id: 'disk', title: 'Speicherplatz-Analyse', icon: '💾', desc: 'Größte Ordner & Dateien im Ordner' },
    { id: 'qr', title: 'QR-Code-Generator', icon: '📱', desc: 'Text, URL & WLAN-QR (PNG/SVG)' },
    { id: 'notes', title: 'Notizblock', icon: '📝', desc: 'Notizen, Checklisten & Stick-Export' },
    { id: 'hash', title: 'Hash & Rechner', icon: '🧮', desc: 'MD5/SHA (Text & Datei), Einheiten, JSON' },
    { id: 'maint', title: 'Wartung & Temp-Cleaner', icon: '🧹', desc: 'Windows-Skripte für Cleaner & Diagnose' },
    { id: 'network', title: 'DNS & Netzwerk', icon: '🌐', desc: 'DNS-over-HTTPS Lookup & IP-Infos' },
    { id: 'apps', title: 'App-Manager (signiert)', icon: '📦', desc: '13 offizielle Apps + Batch-Downloader' },
    { id: 'vault', title: 'Passwort-Tresor', icon: '🔐', desc: 'AES-256 vault.uusb kompatibel mit .exe!' },
    { id: 'color', title: 'Color-Picker', icon: '🎨', desc: 'Farbpipette, HEX/RGB/HSL & Paletten' },
    { id: 'pomodoro', title: 'Fokus-Timer', icon: '⏱️', desc: 'Pomodoro-Timer mit Signalton' },
    { id: 'games', title: 'Mini-Spiele', icon: '🎮', desc: 'Snake, 2048 & Minesweeper' },
    { id: 'settings', title: 'Einstellungen & Updates', icon: '⚙️', desc: 'Auto-Updater, Backup & Design' },
  ];

  /* ---- Persistent localStorage helpers (never crash if blocked) ---- */
  function lsGet(k, fb) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch { return fb; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
  function lsGetRaw(k) { try { return localStorage.getItem(k) || ''; } catch { return ''; } }
  function lsSetRaw(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch {} }

  function loadCfg() { return Object.assign({}, DEFAULT_CFG, lsGet(LS_CFG, {})); }
  function saveCfg() { lsSet(LS_CFG, state.cfg); }

  function loadNotes() {
    const n = lsGet(LS_NOTES, null);
    if (Array.isArray(n) && n.length) return n;
    return [{
      id: 'welcome',
      title: 'Willkommen bei UsefulUSB (Zero-EXE)',
      content: 'Diese Version funktioniert auch mit Windows 11 Smart App Control — komplett ohne unsignierte .exe-Dateien!\n\n- [x] UsefulUSB.html geöffnet\n- [ ] Optional: USB_Stick_Einrichten.bat ausführen\n- [ ] Passwort-Tresor anlegen & vault.uusb auf dem Stick speichern',
      updatedAt: new Date().toISOString()
    }];
  }
  function saveNotes() { lsSet(LS_NOTES, state.notes); }

  const state = {
    view: 'dashboard',
    cfg: loadCfg(),
    notes: loadNotes(),
    catalog: (window.USEFULUSB_CATALOG && window.USEFULUSB_CATALOG.apps) ? window.USEFULUSB_CATALOG.apps : [],
    diagText: '',
    pendingPwForVault: '',
    updateInfo: null,
    bannerDismissed: false,
    // RAM-only encrypted vault state (never stores master password!)
    vaultKey: null,
    vaultSalt: null,
    vaultData: null,
    vaultLastAct: 0,
    vaultTimer: null,
    // Pomodoro
    pomoTimer: null,
    pomoLeft: 25 * 60,
    pomoMode: 'focus',
    pomoRunning: false,
  };

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }
  function fmtBytes(b) {
    b = Number(b || 0);
    if (b < 1024) return b + ' B';
    const u = ['KB', 'MB', 'GB', 'TB']; let i = -1;
    do { b /= 1024; i++; } while (b >= 1024 && i < u.length - 1);
    return b.toFixed(b >= 100 ? 0 : b >= 10 ? 1 : 2) + ' ' + u[i];
  }
  function toast(msg, kind = '') {
    const el = document.createElement('div');
    el.className = 'toast ' + kind; el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), 3800);
  }
  function dlBlob(data, filename, mime = 'application/octet-stream') {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  async function copyText(t, msg = 'In Zwischenablage kopiert') {
    try { await navigator.clipboard.writeText(t); toast(msg, 'ok'); }
    catch {
      const ta = document.createElement('textarea'); ta.value = t;
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      toast(msg, 'ok');
    }
  }
  function cmpSemver(a, b) {
    const parse = s => String(s || '').trim().replace(/^[vV]/, '').split(/[-+]/)[0].split('.').map(x => parseInt(x, 10) || 0);
    const pa = parse(a), pb = parse(b);
    for (let i = 0; i < 3; i++) {
      if ((pa[i] || 0) < (pb[i] || 0)) return -1;
      if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    }
    return 0;
  }
  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t === 'light' ? 'light' : 'dark');
    $('#themeToggle').textContent = t === 'light' ? '☀️' : '🌙';
  }
  function toggleTheme() {
    state.cfg.theme = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    applyTheme(state.cfg.theme); saveCfg();
  }
  function updateVaultPill() {
    const vp = $('#vaultPill');
    const hasSaved = !!lsGetRaw(LS_VAULT);
    if (state.vaultKey && state.vaultData) { vp.textContent = '🔓 Tresor offen'; vp.classList.add('badge-ok'); }
    else if (hasSaved) { vp.textContent = '🔒 Tresor'; vp.classList.remove('badge-ok'); }
    else { vp.textContent = '🛡️ Tresor öffnen'; vp.classList.remove('badge-ok'); }
  }
  function touchVault() { state.vaultLastAct = Date.now(); }
  function lockVault() {
    if (state.vaultKey) state.vaultKey.fill(0);
    state.vaultKey = null; state.vaultSalt = null; state.vaultData = null;
    updateVaultPill();
  }
  function startVaultWatchdog() {
    if (state.vaultTimer) clearInterval(state.vaultTimer);
    state.vaultTimer = setInterval(() => {
      if (state.vaultKey && Date.now() - state.vaultLastAct > (state.cfg.vaultAutoLockMin || 10) * 60 * 1000) {
        lockVault(); toast('Tresor wurde nach Inaktivität automatisch gesperrt.');
        if (state.view === 'vault') navigate('vault');
      }
    }, 10000);
  }
  function persistVaultEncrypted() {
    if (!state.vaultKey || !state.vaultSalt || !state.vaultData) return;
    const raw = C.utf8Enc.encode(JSON.stringify(state.vaultData));
    const enc = C.encryptUUSBWithKey(raw, state.vaultKey, state.vaultSalt);
    try { lsSetRaw(LS_VAULT, C.bytesToBase64(enc)); } catch {
      toast('Browser-Speicher voll — bitte vault.uusb manuell auf dem Stick speichern!', 'err');
    }
    return enc;
  }

  /* ---- Live Auto-Updater via GitHub Releases CORS API ---- */
  function renderUpdateUI() {
    const info = state.updateInfo;
    const pill = $('#updatePill'), banner = $('#updateBanner');
    if (info && info.available) {
      pill.textContent = `⬆ Update v${info.latestVersion}`; pill.classList.remove('hidden');
      if (!state.bannerDismissed) {
        $('#updateBannerTitle').textContent = `UsefulUSB v${info.latestVersion} ist verfügbar! (aktuell v${VER})`;
        $('#updateBannerSub').textContent = (info.releaseNotes || '').split('\n')[0].slice(0, 120) || 'Neue Tools und Verbesserungen.';
        $('#bannerDownloadBtn').href = info.htmlURL || info.releaseURL || `https://github.com/${state.cfg.updateRepo}/releases/latest`;
        banner.classList.remove('hidden');
      } else banner.classList.add('hidden');
    } else { pill.classList.add('hidden'); banner.classList.add('hidden'); }
  }
  async function checkUpdate(silent = false) {
    const repo = (state.cfg.updateRepo || DEFAULT_REPO).trim();
    const info = { currentVersion: VER, checkedAt: new Date().toLocaleString('de-DE'), source: 'github:' + repo };
    try {
      const ctrl = new AbortController();
      const tm = setTimeout(() => ctrl.abort(), 6000);
      const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { signal: ctrl.signal });
      clearTimeout(tm);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const rel = await res.json();
      info.latestVersion = String(rel.tag_name || '').replace(/^[vV]/, '');
      info.releaseNotes = rel.body || '';
      info.releaseURL = rel.html_url || '';
      info.available = cmpSemver(info.latestVersion, VER) > 0;
      (rel.assets || []).forEach(a => {
        const n = a.name.toLowerCase();
        if (n === 'usefulusb.html') info.htmlURL = a.browser_download_url;
        if (n.includes('smartappcontrol') && n.endsWith('.zip')) info.zipURL = a.browser_download_url;
      });
      state.updateInfo = info; renderUpdateUI();
      if (!silent) toast(info.available ? `Update v${info.latestVersion} verfügbar!` : `Du nutzt bereits die neueste Version (v${VER}) ✓`, 'ok');
    } catch {
      info.error = 'Keine Verbindung zu GitHub (Offline-Modus aktiv — alle Basis-Tools funktionieren normal).';
      state.updateInfo = info; renderUpdateUI();
      if (!silent) toast(info.error, 'err');
    }
    return info;
  }

  /* ---- Helper Scripts Generator ---- */
  function scriptBatLine(app, idx, total) {
    if (app.source === 'direct') {
      if (app.archive === 'exe') {
        return `echo [${idx}/${total}] Lade ${app.name} ...\r\nmkdir "PortableApps\\${app.id}" 2>nul\r\ncurl.exe -fsSL -A "UsefulUSB/1.1" "${app.url}" -o "PortableApps\\${app.id}\\${app.exeName}"\r\n`;
      }
      return `echo [${idx}/${total}] Lade und entpacke ${app.name} ...\r\nmkdir "PortableApps\\${app.id}" 2>nul\r\ncurl.exe -fsSL -A "UsefulUSB/1.1" "${app.url}" -o "%TEMP%\\uusb_${app.id}.zip" && tar.exe -xf "%TEMP%\\uusb_${app.id}.zip" -C "PortableApps\\${app.id}" && del /q "%TEMP%\\uusb_${app.id}.zip"\r\n`;
    }
    return `echo [${idx}/${total}] ${app.name} (neuestes GitHub-Release) ...\r\nmkdir "PortableApps\\${app.id}" 2>nul\r\npowershell -NoProfile -Command "$r = Invoke-RestMethod 'https://api.github.com/repos/${app.repo}/releases/latest' -Headers @{'User-Agent'='UsefulUSB/1.1'}; $a = $r.assets | Where-Object { $_.name -match '${app.assetRegex}' } | Select-Object -First 1; if($a){ $out = '${app.archive === 'exe' ? 'PortableApps\\' + app.id + '\\' + app.exeName : '%TEMP%\\uusb_' + app.id + '.zip'}'.Replace('%TEMP%', $env:TEMP); Invoke-WebRequest $a.browser_download_url -OutFile $out -UserAgent 'UsefulUSB/1.1'; ${app.archive === 'zip' ? `Expand-Archive -Path $out -DestinationPath 'PortableApps\\${app.id}' -Force; Remove-Item $out -Force;` : ''} Write-Host '  OK:' $a.name }"\r\n`;
  }

  function makeUSBSetupBat() {
    return `@echo off\r\nchcp 65001 >nul\r\ntitle UsefulUSB - USB-Stick Setup\r\necho ==========================================\r\necho   UsefulUSB Zero-EXE USB-Stick Setup\r\necho   (100%% Smart App Control kompatibel!)\r\necho ==========================================\r\necho.\r\nwmic logicaldisk where drivetype=2 get deviceid,volumename,freespace,size 2>nul\r\necho.\r\nset /p DRIVE=Gib den Laufwerksbuchstaben deines USB-Sticks ein (z.B. E:): \r\nif "%DRIVE%"=="" exit /b\r\nset "TARGET=%DRIVE%\\UsefulUSB"\r\nmkdir "%TARGET%\\UsefulUSB_Data" 2>nul\r\nmkdir "%TARGET%\\PortableApps" 2>nul\r\nmkdir "%TARGET%\\Vault" 2>nul\r\nif exist "%~dp0UsefulUSB.html" copy /Y "%~dp0UsefulUSB.html" "%TARGET%\\" >nul\r\nif exist "%~dp0Start_App_Fenster.bat" copy /Y "%~dp0Start_App_Fenster.bat" "%TARGET%\\" >nul\r\nif exist "%~dp0PC_Diagnose.bat" copy /Y "%~dp0PC_Diagnose.bat" "%TARGET%\\" >nul\r\nif exist "%~dp0Temp_Cleaner.bat" copy /Y "%~dp0Temp_Cleaner.bat" "%TARGET%\\" >nul\r\nif exist "%~dp0icon.ico" copy /Y "%~dp0icon.ico" "%TARGET%\\" >nul\r\nif exist "%~dp0LIESMICH.txt" copy /Y "%~dp0LIESMICH.txt" "%TARGET%\\" >nul\r\necho.\r\necho Fertig! UsefulUSB wurde eingerichtet in: %TARGET%\r\nstart "" "%TARGET%\\UsefulUSB.html"\r\npause\r\n`;
  }
  function makeDiagBat() {
    return `@echo off\r\nchcp 65001 >nul\r\nset "OUT=%~dp0UsefulUSB_Data\\pc_diagnose.txt"\r\nif not exist "%~dp0UsefulUSB_Data" mkdir "%~dp0UsefulUSB_Data"\r\necho Erstelle PC-Diagnose (nur Windows-Bordmittel, keine Admin-Rechte) ...\r\n(\r\n  echo === SYSTEMINFO ===\r\n  systeminfo\r\n  echo.\r\n  echo === AUTOSTART_HKCU ===\r\n  reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" 2>nul\r\n  echo.\r\n  echo === AUTOSTART_HKLM ===\r\n  reg query "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" 2>nul\r\n  echo.\r\n  echo === PROZESSE ===\r\n  tasklist /FO CSV /NH\r\n  echo.\r\n  echo === PORTS ===\r\n  netstat -ano\r\n  echo.\r\n  echo === WLAN_INTERFACE ===\r\n  netsh wlan show interfaces 2>nul\r\n  echo.\r\n  echo === WLAN_PROFILES ===\r\n  netsh wlan show profiles 2>nul\r\n) > "%OUT%"\r\necho Fertig! Datei gespeichert unter: %OUT%\r\necho Importiere sie jetzt in UsefulUSB unter "System-Info ^& Diagnose".\r\npause\r\n`;
  }
  function makeCleanerBat() {
    return `@echo off\r\nchcp 65001 >nul\r\ntitle UsefulUSB - Temp-Cleaner\r\necho Bereinige Benutzer-Temp-Ordner: %TEMP%\r\necho (Gesperrte Dateien werden sicher uebersprungen.)\r\necho.\r\nset /p OK=Wirklich starten? (J/N): \r\nif /I not "%OK%"=="J" exit /b\r\ndel /f /s /q "%TEMP%\\*" 2>nul\r\nfor /d %%D in ("%TEMP%\\*") do rd /s /q "%%D" 2>nul\r\necho.\r\necho Fertig! Dein Benutzer-Temp-Ordner wurde bereinigt.\r\npause\r\n`;
  }

  /* ---- Navigation ---- */
  function navigate(view) {
    if (window.UsefulGames) window.UsefulGames.stopAll();
    state.view = view;
    $$('#sidebarNav .nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    const root = $('#viewRoot');
    root.scrollTop = 0;
    try {
      switch (view) {
        case 'dashboard': return renderDashboard(root);
        case 'setup': return renderSetup(root);
        case 'sysinfo': return renderSysinfo(root);
        case 'password': return renderPassword(root);
        case 'filecrypt': return renderFilecrypt(root);
        case 'duplicates': return renderDuplicates(root);
        case 'disk': return renderDisk(root);
        case 'qr': return renderQR(root);
        case 'notes': return renderNotes(root);
        case 'hash': return renderHash(root);
        case 'maint': return renderMaint(root);
        case 'network': return renderNetwork(root);
        case 'apps': return renderApps(root);
        case 'vault': return renderVault(root);
        case 'color': return renderColor(root);
        case 'pomodoro': return renderPomodoro(root);
        case 'games':
          return window.UsefulGames.render(root, state.cfg, hs => { state.cfg.gameHighscores = hs; saveCfg(); }, toast);
        case 'settings': return renderSettings(root);
        default: return renderDashboard(root);
      }
    } catch (e) {
      root.innerHTML = `<div class="card"><b>Fehler:</b> ${esc(e.message)}</div>`;
    }
  }

  /* ---- 1. DASHBOARD ---- */
  function renderDashboard(root) {
    const favTools = (state.cfg.favorites || ['password', 'filecrypt', 'qr', 'vault', 'apps', 'duplicates'])
      .map(id => TOOLS.find(t => t.id === id)).filter(Boolean);
    root.innerHTML = `
      <div class="hero">
        <div>
          <h1>Willkommen bei UsefulUSB${state.cfg.stickName ? ' — ' + esc(state.cfg.stickName) : ''}</h1>
          <p><b>Smart-App-Control-sichere Zero-EXE-Edition (v${esc(VER)}):</b> Läuft sofort an jedem Windows-11-PC ohne Sicherheitswarnung, ohne Admin-Rechte und komplett offline — direkt von deinem USB-Stick!</p>
          <div class="row mt-2">
            <button class="btn btn-primary" data-nav="apps">📦 Signierte Apps laden</button>
            <button class="btn" data-nav="vault">🔐 Passwort-Tresor</button>
            <button class="btn" data-nav="setup">🔌 USB-Stick einrichten</button>
          </div>
        </div>
        <img src="${window.USEFULUSB_FAVICON}" alt="Logo" style="width:84px;height:84px;border-radius:20px;box-shadow:var(--shadow)" />
      </div>
      <div class="grid grid-4">
        <div class="stat-card"><div class="stat-label">Smart App Control</div><div class="stat-val" style="color:var(--ok)">Kompatibel</div><div class="stat-hint">Zero-EXE (reines HTML/JS)</div></div>
        <div class="stat-card"><div class="stat-label">Portable Apps Katalog</div><div class="stat-val">${state.catalog.length} Tools</div><div class="stat-hint">offizielle signierte Downloads</div></div>
        <div class="stat-card"><div class="stat-label">Tresor-Status</div><div class="stat-val">${state.vaultKey ? 'Entsperrt' : lsGetRaw(LS_VAULT) ? 'Gesperrt' : 'Bereit'}</div><div class="stat-hint">AES-256-GCM (UUSBENC1)</div></div>
        <div class="stat-card"><div class="stat-label">Version</div><div class="stat-val">v${esc(VER)}</div><div class="stat-hint">${state.updateInfo?.available ? `Update v${esc(state.updateInfo.latestVersion)} bereit!` : 'Auto-Update über GitHub'}</div></div>
      </div>
      <h3 class="mt-3 mb-1">⭐ Favoriten &amp; Schnellzugriff</h3>
      <div class="grid grid-3">
        ${favTools.map(t => `
          <div class="fav-card" data-nav="${t.id}">
            <div class="fav-ico">${t.icon}</div>
            <div><div style="font-weight:700">${esc(t.title)}</div><div class="muted" style="font-size:12px">${esc(t.desc)}</div></div>
          </div>
        `).join('')}
      </div>
    `;
    $$('[data-nav]', root).forEach(el => el.addEventListener('click', () => navigate(el.dataset.nav)));
  }

  /* ---- 2. USB SETUP ---- */
  function renderSetup(root) {
    root.innerHTML = `
      <div class="page-header"><div><h1 class="page-title">🔌 USB-Stick einrichten</h1><p class="page-sub">100 % ohne blockierte .exe — einfach per Doppelklick oder Windows-Bordmittel-Skript.</p></div></div>
      <div class="grid grid-2">
        <div class="card">
          <div class="card-title">So richtest du deinen Stick ein</div>
          <ol style="padding-left:18px;margin:0;line-height:1.8">
            <li>Entpacke <code>UsefulUSB_v${esc(VER)}_SmartAppControl_Windows.zip</code> (oder kopiere einfach diese <b>UsefulUSB.html</b> direkt auf deinen USB-Stick).</li>
            <li>Optional: Starte <b><code>USB_Stick_Einrichten.bat</code></b> — richtet die Ordner <code>UsefulUSB_Data\</code>, <code>PortableApps\</code> und <code>Vault\</code> automatisch ein.</li>
            <li>Starte jederzeit per Doppelklick auf <b><code>UsefulUSB.html</code></b> oder <b><code>Start_App_Fenster.bat</code></b> (öffnet ein schickes rahmenloses Edge-Fenster im InPrivate-Modus!).</li>
          </ol>
          <div class="row mt-2">
            <button class="btn btn-primary btn-sm" id="dlSetupBat">⬇ USB_Stick_Einrichten.bat</button>
            <button class="btn btn-sm" id="dlDiagBat">⬇ PC_Diagnose.bat</button>
            <button class="btn btn-sm" id="dlCleanBat">⬇ Temp_Cleaner.bat</button>
          </div>
        </div>
        <div class="card">
          <div class="card-title">Stick-Backup &amp; Spurlosigkeit</div>
          <p class="muted" style="font-size:12px;margin-top:0">Exportiere Notizen &amp; Einstellungen als JSON direkt auf deinen USB-Stick oder lösche alle Browser-Spuren auf einem fremden PC.</p>
          <div class="row">
            <button class="btn btn-primary btn-sm" id="bkExport">💾 Backup auf Stick speichern</button>
            <label class="btn btn-sm">📂 Backup laden<input type="file" id="bkImport" accept=".json" class="hidden" /></label>
          </div>
          <div class="mt-3" style="border-top:1px solid var(--border);padding-top:12px">
            <button class="btn btn-danger btn-sm" id="wipeTraces">🧹 Alle lokalen Browser-Daten auf diesem PC löschen</button>
          </div>
        </div>
      </div>
    `;
    $('#dlSetupBat', root).addEventListener('click', () => dlBlob(makeUSBSetupBat(), 'USB_Stick_Einrichten.bat', 'text/plain'));
    $('#dlDiagBat', root).addEventListener('click', () => dlBlob(makeDiagBat(), 'PC_Diagnose.bat', 'text/plain'));
    $('#dlCleanBat', root).addEventListener('click', () => dlBlob(makeCleanerBat(), 'Temp_Cleaner.bat', 'text/plain'));
    $('#bkExport', root).addEventListener('click', () => {
      const payload = { version: VER, exportedAt: new Date().toISOString(), config: state.cfg, notes: state.notes, vaultB64: lsGetRaw(LS_VAULT) };
      dlBlob(JSON.stringify(payload, null, 2), 'UsefulUSB_Backup.json', 'application/json');
      toast('Backup gespeichert!', 'ok');
    });
    $('#bkImport', root).addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const d = JSON.parse(await f.text());
        if (d.config) { state.cfg = Object.assign({}, DEFAULT_CFG, d.config); saveCfg(); applyTheme(state.cfg.theme); }
        if (Array.isArray(d.notes)) { state.notes = d.notes; saveNotes(); }
        if (d.vaultB64) { lsSetRaw(LS_VAULT, d.vaultB64); updateVaultPill(); }
        toast('Backup erfolgreich geladen!', 'ok');
      } catch (err) { toast('Ungültiges Backup: ' + err.message, 'err'); }
    });
    $('#wipeTraces', root).addEventListener('click', () => {
      if (!confirm('Alle Einstellungen, Notizen und den lokalen Tresor-Cache aus diesem Browser entfernen? (Gespeicherte Dateien auf deinem USB-Stick bleiben natürlich erhalten!)')) return;
      try { localStorage.removeItem(LS_CFG); localStorage.removeItem(LS_NOTES); localStorage.removeItem(LS_VAULT); } catch {}
      lockVault(); toast('Alle Spuren in diesem Browser wurden gelöscht!', 'ok');
    });
  }

  /* ---- 3. SYSINFO & DIAGNOSE ---- */
  function renderSysinfo(root) {
    let gpu = 'Unbekannt';
    try {
      const cv = document.createElement('canvas');
      const gl = cv.getContext('webgl') || cv.getContext('experimental-webgl');
      if (gl) {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      }
    } catch {}
    root.innerHTML = `
      <div class="page-header">
        <div><h1 class="page-title">💻 System-Info &amp; Windows-Diagnose</h1><p class="page-sub">Sofortige Hardware-Übersicht + optionaler Import von <code>PC_Diagnose.bat</code> für volle Windows-Details.</p></div>
        <button class="btn btn-sm" id="siDlBat">⬇ PC_Diagnose.bat laden</button>
      </div>
      <div class="grid grid-3">
        <div class="card"><div class="stat-label">Betriebssystem / Browser</div><div class="stat-val" style="font-size:15px">${esc(navigator.platform || 'Windows')}</div><div class="stat-hint">${esc(navigator.language)} · ${navigator.onLine ? 'Online' : 'Offline'}</div></div>
        <div class="card"><div class="stat-label">CPU-Threads (logisch)</div><div class="stat-val">${navigator.hardwareConcurrency || '—'}</div><div class="stat-hint">RAM (Browser-Schätzung): ${navigator.deviceMemory ? navigator.deviceMemory + ' GB+' : '—'}</div></div>
        <div class="card"><div class="stat-label">Bildschirm &amp; GPU</div><div class="stat-val" style="font-size:15px">${screen.width} × ${screen.height} (${devicePixelRatio}x)</div><div class="stat-hint">${esc(gpu)}</div></div>
      </div>
      <div class="card mt-2">
        <div class="card-title"><span>📥 Windows-Vollbericht importieren (<code>pc_diagnose.txt</code>)</span><label class="btn btn-primary btn-sm">Datei wählen<input type="file" id="siDiagFile" accept=".txt,.log" class="hidden" /></label></div>
        <div id="siDiagOut">${state.diagText ? `<div class="term-box">${esc(state.diagText)}</div>` : `<p class="muted" style="margin:0">Starte <code>PC_Diagnose.bat</code> auf dem PC und lade hier die erzeugte <code>UsefulUSB_Data\\pc_diagnose.txt</code> — du siehst dann Windows-Version, Laufwerke, Autostarts, Prozesse, Ports und WLAN-Profile.</p>`}</div>
      </div>
    `;
    $('#siDlBat', root).addEventListener('click', () => dlBlob(makeDiagBat(), 'PC_Diagnose.bat', 'text/plain'));
    $('#siDiagFile', root).addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      state.diagText = await f.text();
      $('#siDiagOut', root).innerHTML = `<div class="term-box" style="max-height:440px">${esc(state.diagText)}</div><div class="row mt-2"><button class="btn btn-sm" id="siCopyDiag">📋 Bericht kopieren</button></div>`;
      $('#siCopyDiag', root).addEventListener('click', () => copyText(state.diagText));
    });
  }

  /* ---- 4. PASSWORD GENERATOR ---- */
  function renderPassword(root) {
    root.innerHTML = `
      <div class="page-header"><div><h1 class="page-title">🔑 Passwort-Generator &amp; Prüfer</h1><p class="page-sub">Kryptografisch sicher mit <code>crypto.getRandomValues</code> — 100 % offline.</p></div></div>
      <div class="grid grid-2">
        <div class="card">
          <div class="tabs" id="pwModeTabs"><button class="tab active" data-m="random">Zufallspasswort</button><button class="tab" data-m="passphrase">Merk-Passphrase</button></div>
          <div class="pw-output" id="pwOut">—</div>
          <div class="row-between mt-1"><span class="badge badge-info" id="pwLabel">—</span><span class="muted" id="pwEntropy" style="font-size:12px">0 Bit Entropie</span></div>
          <div class="progress mt-1"><div id="pwBar" style="width:0%"></div></div>
          <div class="row mt-2">
            <button class="btn btn-primary" id="pwGen">🎲 Neu generieren</button>
            <button class="btn" id="pwCopy">📋 Kopieren</button>
            <button class="btn" id="pwSaveVault">🔐 Im Tresor speichern</button>
          </div>
          <div id="pwRandomOpts" class="mt-3">
            <label class="field">Länge: <b id="pwLenVal">20</b><input type="range" id="pwLen" min="6" max="64" value="20" /></label>
            <div class="row">
              <label class="check"><input type="checkbox" id="pwLower" checked /> Kleinbuchstaben</label>
              <label class="check"><input type="checkbox" id="pwUpper" checked /> Großbuchstaben</label>
              <label class="check"><input type="checkbox" id="pwDigits" checked /> Ziffern</label>
              <label class="check"><input type="checkbox" id="pwSyms" checked /> Sonderzeichen</label>
              <label class="check"><input type="checkbox" id="pwNoSim" /> Ähnliche meiden</label>
            </div>
          </div>
          <div id="pwPhraseOpts" class="mt-3 hidden">
            <label class="field">Wörter: <b id="pwWordsVal">4</b><input type="range" id="pwWords" min="3" max="8" value="4" /></label>
            <div class="row"><label class="field" style="width:120px">Trenner<input type="text" id="pwSep" value="-" maxlength="3" /></label><label class="check" style="margin-top:10px"><input type="checkbox" id="pwAddNum" checked /> Zahl anhängen</label></div>
          </div>
        </div>
        <div class="card">
          <div class="card-title">Eigenes Passwort testen</div>
          <input type="text" id="pwCheckIn" placeholder="Passwort zum Prüfen eingeben …" />
          <div class="row-between mt-2"><span class="badge" id="pwChkLabel">Leer</span><span class="muted" id="pwChkEnt">0 Bit Entropie</span></div>
          <div class="progress mt-1"><div id="pwChkBar" style="width:0%"></div></div>
        </div>
      </div>
    `;
    let mode = 'random';
    const colors = ['#ef4444', '#f59e0b', '#eab308', '#10b981', '#06b6d4'];
    const show = (res, prefix) => {
      if (prefix === 'pw') $('#pwOut', root).textContent = res.password;
      const pct = Math.min(100, Math.round(res.entropy / 110 * 100));
      $('#' + (prefix === 'pw' ? 'pwLabel' : 'pwChkLabel'), root).textContent = res.label;
      $('#' + (prefix === 'pw' ? 'pwEntropy' : 'pwChkEnt'), root).textContent = `${res.entropy} Bit Entropie`;
      const bar = $('#' + (prefix === 'pw' ? 'pwBar' : 'pwChkBar'), root);
      bar.style.width = pct + '%'; bar.style.background = colors[res.score];
    };
    const gen = () => {
      const res = mode === 'passphrase'
        ? C.generatePassphrase({ words: Number($('#pwWords', root).value), separator: $('#pwSep', root).value, addNumber: $('#pwAddNum', root).checked })
        : C.generatePassword({ length: Number($('#pwLen', root).value), lowercase: $('#pwLower', root).checked, uppercase: $('#pwUpper', root).checked, digits: $('#pwDigits', root).checked, symbols: $('#pwSyms', root).checked, noSimilar: $('#pwNoSim', root).checked });
      show(res, 'pw');
    };
    $$('#pwModeTabs .tab', root).forEach(t => t.addEventListener('click', () => {
      $$('#pwModeTabs .tab', root).forEach(x => x.classList.remove('active')); t.classList.add('active');
      mode = t.dataset.m;
      $('#pwRandomOpts', root).classList.toggle('hidden', mode !== 'random');
      $('#pwPhraseOpts', root).classList.toggle('hidden', mode !== 'passphrase');
      gen();
    }));
    $('#pwLen', root).addEventListener('input', e => { $('#pwLenVal', root).textContent = e.target.value; gen(); });
    $('#pwWords', root).addEventListener('input', e => { $('#pwWordsVal', root).textContent = e.target.value; gen(); });
    ['#pwLower', '#pwUpper', '#pwDigits', '#pwSyms', '#pwNoSim', '#pwAddNum'].forEach(s => $(s, root).addEventListener('change', gen));
    $('#pwSep', root).addEventListener('input', gen);
    $('#pwGen', root).addEventListener('click', gen);
    $('#pwCopy', root).addEventListener('click', () => copyText($('#pwOut', root).textContent));
    $('#pwSaveVault', root).addEventListener('click', () => { state.pendingPwForVault = $('#pwOut', root).textContent; navigate('vault'); });
    $('#pwCheckIn', root).addEventListener('input', e => show(C.analyzePassword(e.target.value), 'chk'));
    gen();
  }

  /* ---- 5. FILE ENCRYPTION (Pure JS AES-256-GCM UUSBENC1) ---- */
  function renderFilecrypt(root) {
    root.innerHTML = `
      <div class="page-header"><div><h1 class="page-title">🛡️ Datei-Verschlüsselung (AES-256-GCM)</h1><p class="page-sub">100 % kompatibel mit dem UsefulUSB-Format <code>.uusbenc</code> (PBKDF2-SHA256, 200.000 Iterationen) — funktioniert komplett offline ohne Server!</p></div></div>
      <div class="card" style="max-width:620px">
        <label class="field">Datei auswählen<input type="file" id="fcFile" /></label>
        <label class="field">Passwort<input type="password" id="fcPw" placeholder="Starkes Passwort eingeben" /></label>
        <div class="row">
          <button class="btn btn-primary" id="fcEnc">🔒 Verschlüsseln (.uusbenc)</button>
          <button class="btn" id="fcDec">🔓 Entschlüsseln</button>
        </div>
        <div id="fcStatus" class="muted mt-2" style="font-size:12px">Hinweis: Dateien bis ca. 20 MB laufen blitzschnell im Browser.</div>
      </div>
    `;
    const run = async mode => {
      const f = $('#fcFile', root).files[0], pw = $('#fcPw', root).value;
      if (!f) return toast('Bitte Datei wählen', 'err');
      if (!pw) return toast('Bitte Passwort eingeben', 'err');
      $('#fcStatus', root).textContent = 'Berechne AES-256-GCM (PBKDF2 200.000 Runden) …';
      setTimeout(async () => {
        try {
          const buf = new Uint8Array(await f.arrayBuffer());
          const out = mode === 'enc' ? C.encryptUUSB(buf, pw) : C.decryptUUSB(buf, pw);
          const name = mode === 'enc' ? f.name + '.uusbenc' : f.name.replace(/\.uusbenc$/i, '') || (f.name + '.decrypted');
          dlBlob(out, name);
          $('#fcStatus', root).innerHTML = `<span class="badge badge-ok">Fertig!</span> Datei <b>${esc(name)}</b> (${fmtBytes(out.length)}) heruntergeladen.`;
          toast('Erfolgreich!', 'ok');
        } catch (e) {
          $('#fcStatus', root).innerHTML = `<span class="badge badge-danger">Fehler</span> ${esc(e.message)}`;
          toast(e.message, 'err');
        }
      }, 30);
    };
    $('#fcEnc', root).addEventListener('click', () => run('enc'));
    $('#fcDec', root).addEventListener('click', () => run('dec'));
  }

  /* ---- 6. DUPLICATE FINDER ---- */
  function renderDuplicates(root) {
    root.innerHTML = `
      <div class="page-header"><div><h1 class="page-title">🗂️ Duplikate-Finder (SHA-256)</h1><p class="page-sub">Wähle einen Ordner — der Scan läuft komplett lokal in deinem Browser und erstellt auf Wunsch ein sicheres Windows-Löschskript.</p></div></div>
      <div class="card">
        <label class="btn btn-primary">📁 Ordner auswählen &amp; scannen<input type="file" id="dupDir" webkitdirectory multiple class="hidden" /></label>
      </div>
      <div id="dupOut" class="mt-2"></div>
    `;
    $('#dupDir', root).addEventListener('change', async e => {
      const files = [...e.target.files];
      if (!files.length) return;
      const out = $('#dupOut', root);
      out.innerHTML = `<div class="card muted">Gruppiere ${files.length} Dateien nach Größe und berechne SHA-256 …</div>`;
      setTimeout(async () => {
        const bySize = new Map();
        for (const f of files) {
          if (f.size === 0) continue;
          if (!bySize.has(f.size)) bySize.set(f.size, []);
          bySize.get(f.size).push(f);
        }
        const byHash = new Map();
        for (const [, list] of bySize) {
          if (list.length < 2) continue;
          for (const f of list) {
            const h = C.sha256(new Uint8Array(await f.arrayBuffer()));
            if (!byHash.has(h)) byHash.set(h, []);
            byHash.get(h).push(f);
          }
        }
        const groups = [...byHash.entries()].filter(([, l]) => l.length > 1).map(([h, l]) => ({
          hash: h, size: l[0].size, files: l.sort((a, b) => (a.webkitRelativePath || a.name).localeCompare(b.webkitRelativePath || b.name)),
          reclaim: l[0].size * (l.length - 1),
        })).sort((a, b) => b.reclaim - a.reclaim);
        const totalReclaim = groups.reduce((a, b) => a + b.reclaim, 0);
        if (!groups.length) {
          out.innerHTML = `<div class="card"><span class="badge badge-ok">Sauber!</span> ${files.length} Dateien geprüft — keine Duplikate gefunden.</div>`;
          return;
        }
        out.innerHTML = `
          <div class="card">
            <div class="row-between mb-2">
              <div><b>${groups.length}</b> Duplikat-Gruppen · Einsparbar: <b style="color:var(--ok)">${fmtBytes(totalReclaim)}</b></div>
              <button class="btn btn-danger btn-sm" id="dupBatBtn">⬇ Lösch-Skript erzeugen (.bat)</button>
            </div>
            ${groups.map((g, gi) => `
              <div style="border-top:1px solid var(--border);padding:10px 0">
                <div class="muted" style="font-size:11px;margin-bottom:5px">Gruppe #${gi + 1} · ${fmtBytes(g.size)} · SHA-256: <span class="mono">${g.hash.slice(0, 16)}…</span></div>
                ${g.files.map((f, fi) => `
                  <label class="check" style="display:flex;margin-bottom:4px">
                    <input type="checkbox" class="dup-cb" value="${esc(f.webkitRelativePath || f.name)}" ${fi > 0 ? 'checked' : ''} />
                    <span class="mono" style="font-size:12px">${esc(f.webkitRelativePath || f.name)}</span>
                    ${fi === 0 ? '<span class="badge badge-ok">Original</span>' : '<span class="badge badge-warn">Kopie</span>'}
                  </label>
                `).join('')}
              </div>
            `).join('')}
          </div>
        `;
        $('#dupBatBtn', out).addEventListener('click', () => {
          const picked = $$('.dup-cb:checked', out).map(c => c.value);
          if (!picked.length) return toast('Keine Kopien gewählt');
          const bat = `@echo off\r\nchcp 65001 >nul\r\necho Lege diese .bat in den uebergeordneten Ordner des gescannten Ordners!\r\necho Es werden ${picked.length} Duplikate geloescht.\r\nset /p OK=Wirklich loeschen? (J/N): \r\nif /I not "%OK%"=="J" exit /b\r\n` +
            picked.map(p => `del /q "${p.replace(/\//g, '\\')}"`).join('\r\n') + `\r\necho Fertig!\r\npause\r\n`;
          dlBlob(bat, 'Duplikate_Loeschen.bat', 'text/plain');
          toast('Lösch-Skript heruntergeladen!', 'ok');
        });
      }, 30);
    });
  }

  /* ---- 7. DISK ANALYZER ---- */
  function renderDisk(root) {
    root.innerHTML = `
      <div class="page-header"><div><h1 class="page-title">💾 Speicherplatz-Analyse</h1><p class="page-sub">Wähle einen Ordner oder deinen ganzen USB-Stick aus, um Speicherfresser sofort zu erkennen.</p></div></div>
      <div class="card"><label class="btn btn-primary">📁 Ordner / USB-Stick analysieren<input type="file" id="dkDir" webkitdirectory multiple class="hidden" /></label></div>
      <div id="dkOut" class="mt-2"></div>
    `;
    $('#dkDir', root).addEventListener('change', e => {
      const files = [...e.target.files]; if (!files.length) return;
      const total = files.reduce((a, b) => a + b.size, 0);
      const folders = new Map();
      files.forEach(f => {
        const parts = (f.webkitRelativePath || f.name).split('/');
        const key = parts.length > 2 ? parts.slice(0, 2).join('/') : parts[0];
        folders.set(key, (folders.get(key) || 0) + f.size);
      });
      const sortedF = [...folders.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30);
      const topFiles = [...files].sort((a, b) => b.size - a.size).slice(0, 20);
      $('#dkOut', root).innerHTML = `
        <div class="grid grid-2">
          <div class="card">
            <div class="card-title"><span>Ordner (${fmtBytes(total)})</span><span class="badge">${files.length} Dateien</span></div>
            ${sortedF.map(([k, sz]) => {
              const pct = total > 0 ? sz * 100 / total : 0;
              return `<div class="disk-bar-row"><div class="disk-bar-head"><span>📁 <b>${esc(k)}</b></span><span>${fmtBytes(sz)} (${pct.toFixed(1)}%)</span></div><div class="progress"><div style="width:${Math.max(1, pct).toFixed(1)}%"></div></div></div>`;
            }).join('')}
          </div>
          <div class="card">
            <div class="card-title">Größte Dateien</div>
            ${topFiles.map(f => `<div style="display:flex;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid var(--border);font-size:12px"><span class="mono" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.webkitRelativePath || f.name)}</span><b>${fmtBytes(f.size)}</b></div>`).join('')}
          </div>
        </div>
      `;
    });
  }

  /* ---- 8. QR CODE GENERATOR ---- */
  function renderQR(root) {
    root.innerHTML = `
      <div class="page-header"><div><h1 class="page-title">📱 Offline QR-Code-Generator</h1><p class="page-sub">Komplett offline in reinem JavaScript — SVG &amp; PNG Download.</p></div></div>
      <div class="grid grid-2">
        <div class="card">
          <div class="tabs" id="qrTabs"><button class="tab active" data-m="text">Link / Text</button><button class="tab" data-m="wifi">WLAN-Zugang</button></div>
          <div id="qrTextBox"><label class="field">Text oder URL<textarea id="qrText">https://github.com/${esc(DEFAULT_REPO)}</textarea></label></div>
          <div id="qrWifiBox" class="hidden">
            <label class="field">WLAN-Name (SSID)<input type="text" id="qrSSID" placeholder="MeinWLAN" /></label>
            <label class="field">Passwort<input type="text" id="qrWPw" /></label>
            <div class="row"><label class="field" style="flex:1">Schutz<select id="qrAuth"><option value="WPA">WPA/WPA2/WPA3</option><option value="WEP">WEP</option><option value="nopass">Offen</option></select></label><label class="check" style="margin-top:10px"><input type="checkbox" id="qrHidden" /> Versteckt</label></div>
          </div>
          <div class="row mt-1">
            <label class="field" style="flex:1">ECC<select id="qrECC"><option value="L">L (7%)</option><option value="M" selected>M (15%)</option><option value="Q">Q (25%)</option><option value="H">H (30%)</option></select></label>
            <label class="field" style="width:90px">Farbe<input type="color" id="qrFG" value="#0f172a" style="height:38px;padding:2px" /></label>
            <label class="field" style="width:90px">Grund<input type="color" id="qrBG" value="#ffffff" style="height:38px;padding:2px" /></label>
          </div>
          <div class="row mt-2"><button class="btn btn-primary" id="qrDlPNG">⬇ PNG laden</button><button class="btn" id="qrDlSVG">⬇ SVG laden</button></div>
        </div>
        <div class="card"><div class="card-title">Vorschau <span class="badge" id="qrMeta"></span></div><div class="qr-preview" id="qrPreview"></div></div>
      </div>
    `;
    let mode = 'text', lastQR = null, lastSVG = '';
    const paint = () => {
      try {
        const content = mode === 'wifi'
          ? Q.wifiPayload($('#qrSSID', root).value, $('#qrWPw', root).value, $('#qrAuth', root).value, $('#qrHidden', root).checked)
          : $('#qrText', root).value;
        if (!content.trim()) { $('#qrPreview', root).innerHTML = '<span class="muted">Bitte Eingabe machen</span>'; return; }
        lastQR = Q.encode(content, $('#qrECC', root).value);
        lastSVG = Q.toSVG(lastQR, 280, $('#qrFG', root).value, $('#qrBG', root).value);
        $('#qrPreview', root).innerHTML = lastSVG;
        $('#qrMeta', root).textContent = `V${lastQR.version} (${lastQR.size}×${lastQR.size})`;
      } catch (e) { $('#qrPreview', root).innerHTML = `<span class="muted">${esc(e.message)}</span>`; }
    };
    $$('#qrTabs .tab', root).forEach(t => t.addEventListener('click', () => {
      $$('#qrTabs .tab', root).forEach(x => x.classList.remove('active')); t.classList.add('active');
      mode = t.dataset.m;
      $('#qrTextBox', root).classList.toggle('hidden', mode !== 'text');
      $('#qrWifiBox', root).classList.toggle('hidden', mode !== 'wifi');
      paint();
    }));
    ['#qrText', '#qrSSID', '#qrWPw', '#qrECC', '#qrAuth', '#qrFG', '#qrBG', '#qrHidden'].forEach(s => { $(s, root).addEventListener('input', paint); $(s, root).addEventListener('change', paint); });
    $('#qrDlSVG', root).addEventListener('click', () => lastSVG && dlBlob(lastSVG, 'UsefulUSB-QR.svg', 'image/svg+xml'));
    $('#qrDlPNG', root).addEventListener('click', () => {
      if (!lastQR) return;
      const a = document.createElement('a');
      a.href = Q.toPNGDataURL(lastQR, 512, $('#qrFG', root).value, $('#qrBG', root).value);
      a.download = 'UsefulUSB-QR.png'; a.click();
    });
    paint();
  }

  /* ---- 9. NOTES ---- */
  function renderNotes(root) {
    let activeId = state.notes[0]?.id || '', search = '';
    root.innerHTML = `
      <div class="page-header">
        <div><h1 class="page-title">📝 Portabler Notizblock</h1><p class="page-sub">Speichert im Browser &amp; per 1 Klick als Datei auf deinen Stick exportierbar.</p></div>
        <div class="row">
          <button class="btn btn-sm" id="ntExport">💾 Export JSON</button>
          <button class="btn btn-primary btn-sm" id="ntNew">+ Neue Notiz</button>
        </div>
      </div>
      <div class="notes-layout">
        <div class="card" style="padding:12px"><input type="text" id="ntSearch" placeholder="Suchen …" class="mb-2" /><div id="ntList"></div></div>
        <div class="card" style="display:flex;flex-direction:column;gap:10px">
          <div class="row"><input type="text" id="ntTitle" placeholder="Titel …" style="flex:1;font-weight:700" /><button class="btn btn-sm" id="ntCheck">☑ Checkliste</button><button class="btn btn-danger btn-sm" id="ntDel">🗑️</button></div>
          <textarea id="ntBody" style="flex:1;min-height:360px"></textarea>
        </div>
      </div>
    `;
    const drawList = () => {
      const q = search.toLowerCase();
      $('#ntList', root).innerHTML = state.notes.filter(n => (n.title + ' ' + n.content).toLowerCase().includes(q)).map(n => `
        <div class="note-list-item ${n.id === activeId ? 'active' : ''}" data-id="${esc(n.id)}"><div class="t">${esc(n.title || '(Ohne Titel)')}</div><div class="p">${esc((n.content || '').replace(/\n/g, ' '))}</div></div>
      `).join('');
      $$('.note-list-item', root).forEach(el => el.addEventListener('click', () => { activeId = el.dataset.id; load(); drawList(); }));
    };
    const load = () => {
      const n = state.notes.find(x => x.id === activeId);
      $('#ntTitle', root).value = n ? n.title : '';
      $('#ntBody', root).value = n ? n.content : '';
    };
    const sync = () => {
      const n = state.notes.find(x => x.id === activeId); if (!n) return;
      n.title = $('#ntTitle', root).value; n.content = $('#ntBody', root).value; n.updatedAt = new Date().toISOString();
      saveNotes(); drawList();
    };
    $('#ntTitle', root).addEventListener('input', sync);
    $('#ntBody', root).addEventListener('input', sync);
    $('#ntSearch', root).addEventListener('input', e => { search = e.target.value; drawList(); });
    $('#ntCheck', root).addEventListener('click', () => { const ta = $('#ntBody', root); ta.value += (ta.value && !ta.value.endsWith('\n') ? '\n' : '') + '- [ ] '; ta.focus(); sync(); });
    $('#ntNew', root).addEventListener('click', () => {
      const n = { id: 'n' + Date.now(), title: 'Neue Notiz', content: '', updatedAt: new Date().toISOString() };
      state.notes.unshift(n); activeId = n.id; saveNotes(); load(); drawList();
    });
    $('#ntDel', root).addEventListener('click', () => {
      if (!activeId || !confirm('Notiz löschen?')) return;
      state.notes = state.notes.filter(x => x.id !== activeId); activeId = state.notes[0]?.id || '';
      saveNotes(); load(); drawList();
    });
    $('#ntExport', root).addEventListener('click', () => dlBlob(JSON.stringify(state.notes, null, 2), 'UsefulUSB_Notizen.json', 'application/json'));
    load(); drawList();
  }

  /* ---- 10. HASH, UNITS & TEXT ---- */
  function renderHash(root) {
    root.innerHTML = `
      <div class="page-header"><div><h1 class="page-title">🧮 Hash-, Einheiten- &amp; Text-Rechner</h1><p class="page-sub">MD5, SHA-1, SHA-256 &amp; SHA-512 (Text und Dateien!) komplett offline.</p></div></div>
      <div class="tabs" id="hTabs"><button class="tab active" data-t="hash">Prüfsummen (Hash)</button><button class="tab" data-t="units">Einheiten</button><button class="tab" data-t="text">JSON / Base64 / URL</button></div>
      <div id="hBody"></div>
    `;
    const body = $('#hBody', root);
    const mountHash = () => {
      body.innerHTML = `
        <div class="card">
          <label class="field">Text eingeben<textarea id="hsText" placeholder="Text …"></textarea></label>
          <label class="field">Oder Datei prüfen<input type="file" id="hsFile" /></label>
          <label class="field">Erwarteten Hash vergleichen (optional)<input type="text" id="hsCmp" placeholder="MD5 / SHA-1 / SHA-256 / SHA-512 …" /></label>
          <button class="btn btn-primary" id="hsGo">Hashes berechnen</button>
          <div id="hsOut" class="mt-2"></div>
        </div>
      `;
      const show = (bytes) => {
        const vals = [['MD5', C.md5(bytes)], ['SHA-1', C.sha1(bytes)], ['SHA-256', C.sha256(bytes)], ['SHA-512', C.sha512(bytes)]];
        const cmp = $('#hsCmp', body).value.trim().toLowerCase();
        const hit = cmp ? vals.find(([, v]) => v === cmp) : null;
        $('#hsOut', body).innerHTML = (cmp ? `<div class="mb-1">${hit ? `<span class="badge badge-ok">✓ Stimmt überein (${hit[0]})</span>` : `<span class="badge badge-danger">✗ Stimmt NICHT überein!</span>`}</div>` : '') +
          vals.map(([k, v]) => `<div class="row-between" style="padding:7px 0;border-bottom:1px solid var(--border)"><b style="min-width:74px">${k}</b><span class="mono" style="flex:1;word-break:break-all;font-size:12px">${v}</span><button class="btn btn-sm" data-cp="${v}">Kopieren</button></div>`).join('');
        $$('[data-cp]', body).forEach(b => b.addEventListener('click', () => copyText(b.dataset.cp)));
      };
      $('#hsGo', body).addEventListener('click', async () => {
        const f = $('#hsFile', body).files[0];
        show(f ? new Uint8Array(await f.arrayBuffer()) : C.utf8Enc.encode($('#hsText', body).value));
      });
    };
    const mountUnits = () => {
      const cats = {
        data: { label: 'Daten (Binär)', units: { B: 1, KB: 1024, MB: 1048576, GB: 1073741824, TB: 1099511627776 } },
        len: { label: 'Länge', units: { mm: 0.001, cm: 0.01, m: 1, km: 1000, Zoll: 0.0254, Meile: 1609.344 } },
        wt: { label: 'Gewicht', units: { mg: 0.001, g: 1, kg: 1000, t: 1000000, lb: 453.59237 } },
        temp: { label: 'Temperatur', units: { '°C': 'C', '°F': 'F', K: 'K' } },
      };
      body.innerHTML = `<div class="card"><div class="row"><label class="field" style="width:180px">Kategorie<select id="uCat">${Object.entries(cats).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label><label class="field" style="flex:1">Wert<input type="number" id="uVal" value="1" step="any" /></label><label class="field" style="width:130px">Von<select id="uFrom"></select></label><label class="field" style="width:130px">Nach<select id="uTo"></select></label></div><div class="pw-output mt-2" id="uOut">—</div></div>`;
      const fill = () => { const keys = Object.keys(cats[$('#uCat', body).value].units); $('#uFrom', body).innerHTML = keys.map(k => `<option>${k}</option>`).join(''); $('#uTo', body).innerHTML = keys.map((k, i) => `<option ${i === 1 ? 'selected' : ''}>${k}</option>`).join(''); calc(); };
      const calc = () => {
        const cat = $('#uCat', body).value, v = Number($('#uVal', body).value), f = $('#uFrom', body).value, t = $('#uTo', body).value;
        let out = 0;
        if (cat === 'temp') { let c = f === '°C' ? v : f === '°F' ? (v - 32) * 5 / 9 : v - 273.15; out = t === '°C' ? c : t === '°F' ? c * 9 / 5 + 32 : c + 273.15; }
        else { const u = cats[cat].units; out = v * u[f] / u[t]; }
        $('#uOut', body).textContent = `${Number(out.toPrecision(8))} ${t}`;
      };
      $('#uCat', body).addEventListener('change', fill); ['#uVal', '#uFrom', '#uTo'].forEach(s => $(s, body).addEventListener('input', calc)); fill();
    };
    const mountText = () => {
      body.innerHTML = `<div class="card"><label class="field">Eingabe<textarea id="txIn"></textarea></label><div class="row mb-2"><button class="btn btn-sm btn-primary" id="txJson">JSON formatieren</button><button class="btn btn-sm" id="txB64E">Base64 enc</button><button class="btn btn-sm" id="txB64D">Base64 dec</button><button class="btn btn-sm" id="txUrlE">URL enc</button><button class="btn btn-sm" id="txUrlD">URL dec</button><button class="btn btn-sm" id="txCp">📋 Kopieren</button></div><label class="field">Ausgabe<textarea id="txOut" class="mono" readonly></textarea></label></div>`;
      const run = fn => { try { $('#txOut', body).value = fn($('#txIn', body).value); } catch (e) { toast('Fehler: ' + e.message, 'err'); } };
      $('#txJson', body).addEventListener('click', () => run(s => JSON.stringify(JSON.parse(s), null, 2)));
      $('#txB64E', body).addEventListener('click', () => run(s => C.bytesToBase64(C.utf8Enc.encode(s))));
      $('#txB64D', body).addEventListener('click', () => run(s => C.utf8Dec.decode(C.base64ToBytes(s.trim()))));
      $('#txUrlE', body).addEventListener('click', () => run(s => encodeURIComponent(s)));
      $('#txUrlD', body).addEventListener('click', () => run(s => decodeURIComponent(s)));
      $('#txCp', body).addEventListener('click', () => copyText($('#txOut', body).value));
    };
    $$('#hTabs .tab', root).forEach(t => t.addEventListener('click', () => {
      $$('#hTabs .tab', root).forEach(x => x.classList.remove('active')); t.classList.add('active');
      if (t.dataset.t === 'hash') mountHash(); if (t.dataset.t === 'units') mountUnits(); if (t.dataset.t === 'text') mountText();
    }));
    mountHash();
  }

  /* ---- 11. MAINTENANCE & TEMP CLEANER ---- */
  function renderMaint(root) {
    root.innerHTML = `
      <div class="page-header"><div><h1 class="page-title">🧹 PC-Wartung &amp; Temp-Cleaner</h1><p class="page-sub">Offizielle Windows-Bordmittel-Skripte (zero unsignierte .exe, keine Admin-Rechte nötig).</p></div></div>
      <div class="grid grid-2">
        <div class="card">
          <div class="card-title">🧹 Temp-Cleaner (<code>Temp_Cleaner.bat</code>)</div>
          <p class="muted" style="font-size:13px">Bereinigt deinen Benutzer-Temp-Ordner (<code>%TEMP%</code>) nach Sicherheitsabfrage. Laufende/gesperrte Dateien werden übersprungen.</p>
          <button class="btn btn-primary" id="mtDlClean">⬇ Temp_Cleaner.bat herunterladen</button>
        </div>
        <div class="card">
          <div class="card-title">📊 Voll-Diagnose (<code>PC_Diagnose.bat</code>)</div>
          <p class="muted" style="font-size:13px">Erstellt mit Windows-Bordmitteln eine Übersicht über System, Autostarts, Prozesse, offene Ports &amp; WLAN-Profile zum Anzeigen hier in UsefulUSB.</p>
          <div class="row">
            <button class="btn btn-primary" id="mtDlDiag">⬇ PC_Diagnose.bat herunterladen</button>
            <button class="btn" id="mtOpenSys">Bericht importieren</button>
          </div>
        </div>
      </div>
    `;
    $('#mtDlClean', root).addEventListener('click', () => dlBlob(makeCleanerBat(), 'Temp_Cleaner.bat', 'text/plain'));
    $('#mtDlDiag', root).addEventListener('click', () => dlBlob(makeDiagBat(), 'PC_Diagnose.bat', 'text/plain'));
    $('#mtOpenSys', root).addEventListener('click', () => navigate('sysinfo'));
  }

  /* ---- 12. NETWORK & DNS ---- */
  function renderNetwork(root) {
    root.innerHTML = `
      <div class="page-header"><div><h1 class="page-title">🌐 DNS &amp; Netzwerk-Check</h1><p class="page-sub">DNS-Abfragen direkt über Cloudflare DNS-over-HTTPS (nur wenn online).</p></div></div>
      <div class="card">
        <div class="row">
          <input type="text" id="dnHost" value="github.com" style="flex:1" />
          <select id="dnType" style="width:110px"><option>A</option><option>AAAA</option><option>MX</option><option>TXT</option><option>CNAME</option></select>
          <button class="btn btn-primary" id="dnGo">Abfragen</button>
        </div>
        <div class="term-box mt-2" id="dnOut">Status: ${navigator.onLine ? 'Online — bereit' : 'Offline'}</div>
      </div>
    `;
    $('#dnGo', root).addEventListener('click', async () => {
      const h = $('#dnHost', root).value.trim(), t = $('#dnType', root).value;
      $('#dnOut', root).textContent = 'Frage DNS ab …';
      try {
        const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(h)}&type=${t}`, { headers: { Accept: 'application/dns-json' } });
        const d = await res.json();
        $('#dnOut', root).textContent = (d.Answer || []).map(a => `${a.name}  [${t}]  TTL=${a.TTL}  ->  ${a.data}`).join('\n') || 'Keine Einträge gefunden.';
      } catch { $('#dnOut', root).textContent = 'Offline oder DNS-over-HTTPS blockiert.'; }
    });
  }

  /* ---- 13. PORTABLE APP MANAGER ---- */
  function renderApps(root) {
    let filterCat = 'Alle', search = '';
    const checked = new Set(['notepadpp', 'everything', 'rufus', 'procexp']);
    root.innerHTML = `
      <div class="page-header">
        <div><h1 class="page-title">📦 Portable-App-Manager (signierte Tools)</h1><p class="page-sub">Alle 13 Tools stammen aus offiziellen Quellen — lade sie einzeln oder erzeuge <b>ein</b> <code>PortableApps_Laden.bat</code> Skript für deinen USB-Stick!</p></div>
        <button class="btn btn-primary" id="apMakeBat">⚡ Batch-Downloader erzeugen (<span id="apSelCnt">${checked.size}</span>)</button>
      </div>
      <div class="row mb-2"><input type="text" id="apSearch" placeholder="Apps durchsuchen …" style="max-width:260px" /><div id="apCats" class="row"></div></div>
      <div class="grid grid-3" id="apGrid"></div>
    `;
    const draw = () => {
      $('#apSelCnt', root).textContent = checked.size;
      const cats = ['Alle', ...new Set(state.catalog.map(a => a.category))];
      $('#apCats', root).innerHTML = cats.map(c => `<button class="btn btn-sm ${c === filterCat ? 'btn-primary' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
      $$('[data-cat]', root).forEach(b => b.addEventListener('click', () => { filterCat = b.dataset.cat; draw(); }));
      const q = search.toLowerCase();
      const list = state.catalog.filter(a => (filterCat === 'Alle' || a.category === filterCat) && (a.name + ' ' + a.description).toLowerCase().includes(q));
      $('#apGrid', root).innerHTML = list.map(a => `
        <div class="app-card">
          <div>
            <div class="app-card-head">
              <input type="checkbox" class="ap-cb" data-id="${esc(a.id)}" ${checked.has(a.id) ? 'checked' : ''} />
              <div class="app-card-ico">${esc(a.icon || '📦')}</div>
              <div style="min-width:0;flex:1"><div class="app-card-title">${esc(a.name)}</div><span class="badge">${esc(a.category)}</span></div>
            </div>
            <p class="app-card-desc mt-1">${esc(a.description)}</p>
          </div>
          <div class="row">
            <button class="btn btn-primary btn-sm ap-dl" data-id="${esc(a.id)}">⬇ Direkt laden</button>
            <a class="btn btn-sm" href="${a.source === 'direct' ? esc(a.url) : `https://github.com/${esc(a.repo)}/releases/latest`}" target="_blank" rel="noopener">Quelle ↗</a>
          </div>
        </div>
      `).join('');
      $$('.ap-cb', root).forEach(cb => cb.addEventListener('change', () => {
        if (cb.checked) checked.add(cb.dataset.id); else checked.delete(cb.dataset.id);
        $('#apSelCnt', root).textContent = checked.size;
      }));
      $$('.ap-dl', root).forEach(b => b.addEventListener('click', async () => {
        const app = state.catalog.find(x => x.id === b.dataset.id); if (!app) return;
        if (app.source === 'direct') { window.open(app.url, '_blank'); return; }
        toast(`Suche neueste Version von ${app.name} …`);
        try {
          const rel = await fetch(`https://api.github.com/repos/${app.repo}/releases/latest`).then(r => r.json());
          const re = new RegExp(app.assetRegex);
          const asset = (rel.assets || []).find(x => re.test(x.name));
          if (asset) window.open(asset.browser_download_url, '_blank');
          else window.open(`https://github.com/${app.repo}/releases/latest`, '_blank');
        } catch { window.open(`https://github.com/${app.repo}/releases/latest`, '_blank'); }
      }));
    };
    $('#apSearch', root).addEventListener('input', e => { search = e.target.value; draw(); });
    $('#apMakeBat', root).addEventListener('click', () => {
      const picked = state.catalog.filter(a => checked.has(a.id));
      if (!picked.length) return toast('Wähle mindestens eine App aus.');
      const bat = `@echo off\r\nchcp 65001 >nul\r\ntitle UsefulUSB PortableApps Downloader\r\ncd /d "%~dp0"\r\nmkdir "PortableApps" 2>nul\r\necho Lade ${picked.length} offizielle Portable Apps direkt in PortableApps\\ ...\r\necho.\r\n` +
        picked.map((a, i) => scriptBatLine(a, i + 1, picked.length)).join('\r\n') +
        `\r\necho.\r\necho Fertig! Alle gewaehlten Apps liegen im Ordner PortableApps\\.\r\npause\r\n`;
      dlBlob(bat, 'PortableApps_Laden.bat', 'text/plain');
      toast('PortableApps_Laden.bat erstellt!', 'ok');
    });
    draw();
  }

  /* ---- 14. ENCRYPTED VAULT (UUSBENC1 compatible with Go UsefulUSB.exe!) ---- */
  function renderVault(root) {
    updateVaultPill();
    const savedB64 = lsGetRaw(LS_VAULT);
    const loadFileBtn = `<label class="btn btn-sm">📂 <code>vault.uusb</code> vom Stick öffnen<input type="file" id="vLoadFile" class="hidden" /></label>`;

    const wireLoadFile = () => {
      const inp = $('#vLoadFile', root); if (!inp) return;
      inp.addEventListener('change', async e => {
        const f = e.target.files[0]; if (!f) return;
        const buf = new Uint8Array(await f.arrayBuffer());
        lsSetRaw(LS_VAULT, C.bytesToBase64(buf));
        toast('Tresor-Datei geladen! Bitte Master-Passwort eingeben.', 'ok');
        renderVault(root);
      });
    };

    if (!savedB64 && !state.vaultKey) {
      root.innerHTML = `
        <div class="page-header"><div><h1 class="page-title">🔐 Passwort- &amp; Datei-Tresor</h1><p class="page-sub">AES-256-GCM (<code>UUSBENC1</code>) — 100 % kompatibel mit der Desktop-Version und direkt als <code>vault.uusb</code> auf deinem USB-Stick speicherbar.</p></div>${loadFileBtn}</div>
        <div class="card" style="max-width:480px;margin:20px auto">
          <div class="card-title">Neuen Tresor einrichten</div>
          <p class="muted" style="font-size:12px">Dein Master-Passwort wird <b>nirgends gespeichert</b>. Speichere deinen Tresor nach dem Befüllen über „vault.uusb speichern“ auf dem Stick!</p>
          <label class="field">Master-Passwort (mind. 6 Zeichen)<input type="password" id="vPw1" /></label>
          <label class="field">Wiederholen<input type="password" id="vPw2" /></label>
          <button class="btn btn-primary" id="vInit">🛡️ Tresor jetzt erstellen</button>
        </div>
      `;
      wireLoadFile();
      $('#vInit', root).addEventListener('click', () => {
        const p1 = $('#vPw1', root).value, p2 = $('#vPw2', root).value;
        if (p1.length < 6) return toast('Mindestens 6 Zeichen!', 'err');
        if (p1 !== p2) return toast('Passwörter stimmen nicht überein', 'err');
        const salt = C.randomBytes(16);
        state.vaultSalt = salt;
        state.vaultKey = C.deriveUUSBKey(p1, salt);
        state.vaultData = { logins: [], notes: [], files: [] };
        touchVault(); persistVaultEncrypted();
        toast('Tresor erstellt & entsperrt!', 'ok'); renderVault(root);
      });
      return;
    }

    if (!state.vaultKey) {
      root.innerHTML = `
        <div class="page-header"><div><h1 class="page-title">🔒 Tresor ist gesperrt</h1><p class="page-sub">Gib dein Master-Passwort ein oder öffne eine <code>vault.uusb</code> von deinem Stick.</p></div>${loadFileBtn}</div>
        <div class="card" style="max-width:420px;margin:30px auto">
          <label class="field">Master-Passwort<input type="password" id="vUnPw" autofocus /></label>
          <button class="btn btn-primary" id="vUnBtn" style="width:100%">🔓 Entsperren</button>
        </div>
      `;
      wireLoadFile();
      const go = () => {
        const pw = $('#vUnPw', root).value;
        try {
          const blob = C.base64ToBytes(savedB64);
          const salt = blob.subarray(8, 24);
          const key = C.deriveUUSBKey(pw, salt);
          const pt = C.decryptUUSBWithKey(blob, key);
          const d = JSON.parse(C.utf8Dec.decode(pt));
          state.vaultSalt = salt; state.vaultKey = key;
          state.vaultData = { logins: d.logins || [], notes: d.notes || [], files: d.files || [] };
          touchVault(); toast('Tresor entsperrt!', 'ok'); renderVault(root);
        } catch { toast('Falsches Master-Passwort!', 'err'); }
      };
      $('#vUnBtn', root).addEventListener('click', go);
      $('#vUnPw', root).addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
      return;
    }

    const d = state.vaultData;
    const prePw = state.pendingPwForVault; state.pendingPwForVault = '';
    root.innerHTML = `
      <div class="page-header">
        <div><h1 class="page-title">🔓 Passwort-Tresor</h1><p class="page-sub">Auto-Sperre nach ${state.cfg.vaultAutoLockMin || 10} Min. · AES-256-GCM</p></div>
        <div class="row">
          <button class="btn btn-primary btn-sm" id="vSaveFile">💾 vault.uusb auf Stick speichern</button>
          <button class="btn btn-danger btn-sm" id="vLock">🔒 Sperren</button>
        </div>
      </div>
      <div class="tabs" id="vTabs"><button class="tab active" data-t="logins">Logins (${d.logins.length})</button><button class="tab" data-t="notes">Geheime Notizen (${d.notes.length})</button></div>
      <div id="vBody"></div>
    `;
    const body = $('#vBody', root);
    const drawLogins = () => {
      body.innerHTML = `
        <div class="card mb-2"><div class="card-title">Neuen Login hinzufügen</div>
          <div class="grid grid-2">
            <label class="field">Titel<input type="text" id="vlTitle" /></label>
            <label class="field">Benutzer / E-Mail<input type="text" id="vlUser" /></label>
            <label class="field">Passwort<input type="text" id="vlPw" value="${esc(prePw)}" /></label>
            <label class="field">URL<input type="text" id="vlURL" /></label>
          </div>
          <button class="btn btn-primary btn-sm" id="vlAdd">+ Verschlüsselt speichern</button>
        </div>
        <div class="card">${d.logins.length ? `<div class="table-wrap"><table><thead><tr><th>Titel</th><th>Benutzer</th><th>Passwort</th><th></th></tr></thead><tbody>${d.logins.map(l => `<tr><td><b>${esc(l.title)}</b></td><td class="mono">${esc(l.username)} <button class="btn btn-sm btn-ghost" data-cp="${esc(l.username)}">📋</button></td><td><button class="btn btn-sm" data-cp="${esc(l.password)}">Passwort kopieren</button></td><td><button class="btn btn-danger btn-sm vl-del" data-id="${esc(l.id)}">🗑️</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">Noch keine Logins gespeichert.</p>'}</div>
      `;
      $('#vlAdd', body).addEventListener('click', () => {
        if (!$('#vlTitle', body).value.trim()) return toast('Titel erforderlich', 'err');
        d.logins.unshift({ id: 'l' + Date.now(), title: $('#vlTitle', body).value, username: $('#vlUser', body).value, password: $('#vlPw', body).value, url: $('#vlURL', body).value, updatedAt: new Date().toISOString() });
        touchVault(); persistVaultEncrypted(); toast('Gespeichert!', 'ok'); renderVault(root);
      });
      $$('[data-cp]', body).forEach(b => b.addEventListener('click', () => copyText(b.dataset.cp)));
      $$('.vl-del', body).forEach(b => b.addEventListener('click', () => { if (!confirm('Löschen?')) return; d.logins = d.logins.filter(x => x.id !== b.dataset.id); persistVaultEncrypted(); renderVault(root); }));
    };
    const drawNotes = () => {
      body.innerHTML = `<div class="card mb-2"><label class="field">Titel<input type="text" id="vnTitle" /></label><label class="field">Geheimer Inhalt<textarea id="vnBody"></textarea></label><button class="btn btn-primary btn-sm" id="vnAdd">+ Notiz speichern</button></div><div class="grid grid-2">${d.notes.map(n => `<div class="card"><div class="card-title"><span>${esc(n.title)}</span><button class="btn btn-danger btn-sm vn-del" data-id="${esc(n.id)}">🗑️</button></div><div class="mono" style="white-space:pre-wrap;font-size:12px">${esc(n.content)}</div></div>`).join('')}</div>`;
      $('#vnAdd', body).addEventListener('click', () => { d.notes.unshift({ id: 's' + Date.now(), title: $('#vnTitle', body).value || 'Notiz', content: $('#vnBody', body).value, updatedAt: new Date().toISOString() }); persistVaultEncrypted(); renderVault(root); });
      $$('.vn-del', body).forEach(b => b.addEventListener('click', () => { if (!confirm('Löschen?')) return; d.notes = d.notes.filter(x => x.id !== b.dataset.id); persistVaultEncrypted(); renderVault(root); }));
    };
    $$('#vTabs .tab', root).forEach(t => t.addEventListener('click', () => { $$('#vTabs .tab', root).forEach(x => x.classList.remove('active')); t.classList.add('active'); if (t.dataset.t === 'logins') drawLogins(); else drawNotes(); }));
    $('#vSaveFile', root).addEventListener('click', () => { const enc = persistVaultEncrypted(); if (enc) { dlBlob(enc, 'vault.uusb'); toast('vault.uusb gespeichert!', 'ok'); } });
    $('#vLock', root).addEventListener('click', () => { lockVault(); toast('Tresor gesperrt'); renderVault(root); });
    drawLogins();
  }

  /* ---- 15. COLOR PICKER ---- */
  function renderColor(root) {
    const sw = state.cfg.colorSwatches || [];
    root.innerHTML = `<div class="page-header"><div><h1 class="page-title">🎨 Screen-Color-Picker</h1><p class="page-sub">Pipette (Edge/Chrome) &amp; HEX/RGB/HSL Konverter.</p></div></div><div class="card"><div class="row"><div id="cpBox" style="width:90px;height:90px;border-radius:16px;background:#6366f1;border:2px solid var(--border-strong)"></div><div style="flex:1"><div class="row mb-1"><button class="btn btn-primary" id="cpEye">💧 Pipette</button><input type="color" id="cpNat" value="#6366f1" style="width:52px;height:38px;padding:2px" /><button class="btn btn-sm" id="cpSave">⭐ Merken</button></div><div class="row"><button class="btn btn-sm mono" id="cpHex">#6366f1</button><button class="btn btn-sm mono" id="cpRgb"></button><button class="btn btn-sm mono" id="cpHsl"></button></div></div></div><div class="swatch-grid mt-3" id="cpSw"></div></div>`;
    let cur = '#6366f1';
    const upd = hex => {
      cur = hex.toLowerCase(); $('#cpBox', root).style.background = cur; $('#cpNat', root).value = cur;
      const n = parseInt(cur.slice(1), 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
      const rn = r / 255, gn = g / 255, bn = b / 255, mx = Math.max(rn, gn, bn), mn = Math.min(rn, gn, bn);
      let h = 0, s = 0, l = (mx + mn) / 2;
      if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === rn ? (gn - bn) / d + (gn < bn ? 6 : 0) : mx === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4; h /= 6; }
      $('#cpHex', root).textContent = cur; $('#cpRgb', root).textContent = `rgb(${r}, ${g}, ${b})`; $('#cpHsl', root).textContent = `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
    };
    const drawSw = () => {
      $('#cpSw', root).innerHTML = sw.map((c, i) => `<div class="swatch" data-c="${esc(c)}"><span class="swatch-dot" style="background:${esc(c)}"></span><span class="mono">${esc(c)}</span><span class="muted" data-rm="${i}">✕</span></div>`).join('');
      $$('.swatch', root).forEach(el => el.addEventListener('click', e => {
        if (e.target.dataset.rm !== undefined) { sw.splice(Number(e.target.dataset.rm), 1); saveCfg(); drawSw(); } else upd(el.dataset.c);
      }));
    };
    $('#cpNat', root).addEventListener('input', e => upd(e.target.value));
    $('#cpEye', root).addEventListener('click', async () => { if (!window.EyeDropper) return toast('EyeDropper nur in Edge/Chrome verfügbar.', 'err'); try { upd((await new window.EyeDropper().open()).sRGBHex); copyText(cur); } catch {} });
    ['#cpHex', '#cpRgb', '#cpHsl'].forEach(s => $(s, root).addEventListener('click', () => copyText($(s, root).textContent)));
    $('#cpSave', root).addEventListener('click', () => { if (!sw.includes(cur)) { sw.unshift(cur); state.cfg.colorSwatches = sw; saveCfg(); drawSw(); } });
    upd('#6366f1'); drawSw();
  }

  /* ---- 16. POMODORO ---- */
  function renderPomodoro(root) {
    const ps = state.cfg.pomodoroStats, r = 90, circ = 2 * Math.PI * r;
    root.innerHTML = `<div class="page-header"><div><h1 class="page-title">⏱️ Fokus-Timer (Pomodoro)</h1></div></div><div class="card" style="max-width:480px;margin:0 auto;text-align:center"><div class="tabs" id="pmTabs"><button class="tab ${state.pomoMode === 'focus' ? 'active' : ''}" data-m="focus">Fokus (${ps.focusMinutes}m)</button><button class="tab ${state.pomoMode === 'short' ? 'active' : ''}" data-m="short">Pause (${ps.shortBreakMin}m)</button><button class="tab ${state.pomoMode === 'long' ? 'active' : ''}" data-m="long">Lang (${ps.longBreakMin}m)</button></div><div style="position:relative;width:220px;height:220px;margin:14px auto"><svg width="220" height="220" viewBox="0 0 220 220" style="transform:rotate(-90deg)"><circle cx="110" cy="110" r="${r}" stroke="var(--surface-2)" stroke-width="12" fill="none"/><circle id="pmRing" cx="110" cy="110" r="${r}" stroke="#6366f1" stroke-width="12" stroke-linecap="round" fill="none" stroke-dasharray="${circ}" stroke-dashoffset="0"/></svg><div id="pmTime" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:42px;font-weight:800">25:00</div></div><div class="row" style="justify-content:center"><button class="btn btn-primary" id="pmStart">${state.pomoRunning ? '⏸ Pause' : '▶ Start'}</button><button class="btn" id="pmReset">↻ Reset</button></div><div class="muted mt-3" style="font-size:12px">Sessions heute: <b id="pmToday">${ps.completedToday || 0}</b> · Gesamt: <b id="pmTotal">${ps.totalCompleted || 0}</b></div></div>`;
    const tot = () => (state.pomoMode === 'focus' ? ps.focusMinutes : state.pomoMode === 'short' ? ps.shortBreakMin : ps.longBreakMin) * 60;
    if (state.pomoLeft <= 0) state.pomoLeft = tot();
    const paint = () => {
      const el = $('#pmTime', root); if (!el) return;
      el.textContent = `${String(Math.floor(state.pomoLeft / 60)).padStart(2, '0')}:${String(state.pomoLeft % 60).padStart(2, '0')}`;
      $('#pmRing', root).style.strokeDashoffset = (circ * (1 - state.pomoLeft / Math.max(1, tot()))).toFixed(1);
      $('#pmStart', root).textContent = state.pomoRunning ? '⏸ Pause' : '▶ Start';
    };
    $('#pmStart', root).addEventListener('click', () => {
      if (state.pomoRunning) { clearInterval(state.pomoTimer); state.pomoTimer = null; state.pomoRunning = false; paint(); return; }
      state.pomoRunning = true;
      state.pomoTimer = setInterval(() => {
        state.pomoLeft--;
        if (state.pomoLeft <= 0) {
          clearInterval(state.pomoTimer); state.pomoTimer = null; state.pomoRunning = false; state.pomoLeft = tot();
          try { const ac = new AudioContext(), o = ac.createOscillator(); o.frequency.value = 587; o.connect(ac.destination); o.start(); setTimeout(() => { o.stop(); ac.close(); }, 300); } catch {}
          if (state.pomoMode === 'focus') { ps.completedToday = (ps.completedToday || 0) + 1; ps.totalCompleted = (ps.totalCompleted || 0) + 1; saveCfg(); }
          toast('Timer abgelaufen! 🎉', 'ok');
        }
        paint();
      }, 1000);
      paint();
    });
    $('#pmReset', root).addEventListener('click', () => { clearInterval(state.pomoTimer); state.pomoTimer = null; state.pomoRunning = false; state.pomoLeft = tot(); paint(); });
    $$('#pmTabs .tab', root).forEach(t => t.addEventListener('click', () => { $$('#pmTabs .tab', root).forEach(x => x.classList.remove('active')); t.classList.add('active'); clearInterval(state.pomoTimer); state.pomoTimer = null; state.pomoRunning = false; state.pomoMode = t.dataset.m; state.pomoLeft = tot(); paint(); }));
    paint();
  }

  /* ---- 17. SETTINGS & AUTO-UPDATER ---- */
  function renderSettings(root) {
    const info = state.updateInfo;
    root.innerHTML = `
      <div class="page-header"><div><h1 class="page-title">⚙️ Einstellungen &amp; Auto-Updater</h1><p class="page-sub">UsefulUSB v${esc(VER)} (Smart-App-Control-sichere Zero-EXE-Edition)</p></div></div>
      <div class="card">
        <div class="card-title"><span>🔄 Automatische Updates (GitHub Releases)</span><span class="badge ${info?.available ? 'badge-info' : 'badge-ok'}">${info?.available ? 'Update v' + esc(info.latestVersion) + ' verfügbar' : 'Aktuell: v' + esc(VER)}</span></div>
        <div class="row mb-2">
          <button class="btn btn-primary" id="uChkBtn">🔍 Jetzt nach Updates suchen</button>
          ${info?.htmlURL ? `<a class="btn btn-primary" href="${esc(info.htmlURL)}" target="_blank" rel="noopener">⬇ UsefulUSB.html v${esc(info.latestVersion)} laden</a>` : ''}
          ${info?.zipURL ? `<a class="btn" href="${esc(info.zipURL)}" target="_blank" rel="noopener">⬇ Komplettpaket (.zip)</a>` : ''}
        </div>
        ${info ? `<div style="background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:12px;font-size:13px"><div><b>Geprüft:</b> ${esc(info.checkedAt)} · Quelle: <span class="mono">${esc(info.source)}</span></div>${info.error ? `<div class="mt-1" style="color:var(--warn)">${esc(info.error)}</div>` : info.available ? `<div class="term-box mt-2">${esc(info.releaseNotes || '')}</div>` : `<div class="mt-1" style="color:var(--ok)">✓ Du nutzt bereits die neueste Version!</div>`}</div>` : ''}
        <div class="row-between mt-3"><div><b>Beim Start automatisch nach Updates suchen</b><div class="muted" style="font-size:12px">Blockiert offline nie (6s Timeout).</div></div><label class="switch"><input type="checkbox" id="uAuto" ${state.cfg.autoUpdateCheck ? 'checked' : ''} /><span class="slider"></span></label></div>
        <div class="grid grid-2 mt-2">
          <label class="field">Stick-Name<input type="text" id="sName" value="${esc(state.cfg.stickName || '')}" /></label>
          <label class="field">GitHub Repo<input type="text" id="sRepo" value="${esc(state.cfg.updateRepo || DEFAULT_REPO)}" /></label>
        </div>
        <div class="row"><button class="btn btn-primary btn-sm" id="sSave">Speichern</button><button class="btn btn-sm" id="sTheme">Design wechseln</button></div>
      </div>
    `;
    $('#uChkBtn', root).addEventListener('click', async () => { await checkUpdate(false); renderSettings(root); });
    $('#uAuto', root).addEventListener('change', e => { state.cfg.autoUpdateCheck = e.target.checked; saveCfg(); });
    $('#sSave', root).addEventListener('click', () => {
      state.cfg.stickName = $('#sName', root).value.trim();
      state.cfg.updateRepo = $('#sRepo', root).value.trim() || DEFAULT_REPO;
      saveCfg(); toast('Einstellungen gespeichert!', 'ok');
    });
    $('#sTheme', root).addEventListener('click', toggleTheme);
  }

  /* ---- Strg+K Command Palette ---- */
  function openCmd() { $('#cmdBackdrop').classList.remove('hidden'); const inp = $('#cmdInput'); inp.value = ''; drawCmd(''); setTimeout(() => inp.focus(), 10); }
  function closeCmd() { $('#cmdBackdrop').classList.add('hidden'); }
  function drawCmd(q) {
    q = q.toLowerCase();
    const list = TOOLS.filter(t => (t.title + ' ' + t.desc).toLowerCase().includes(q));
    $('#cmdList').innerHTML = list.map(t => `<button class="cmd-item" data-id="${t.id}"><span>${t.icon}</span><b>${esc(t.title)}</b><small>${esc(t.desc)}</small></button>`).join('') || '<div class="muted" style="padding:14px">Keine Treffer</div>';
    $$('.cmd-item', $('#cmdList')).forEach(b => b.addEventListener('click', () => { closeCmd(); navigate(b.dataset.id); }));
  }

  /* ---- Boot ---- */
  $$('#sidebarNav .nav-item').forEach(b => b.addEventListener('click', () => navigate(b.dataset.view)));
  $('#themeToggle').addEventListener('click', toggleTheme);
  $('#vaultPill').addEventListener('click', () => navigate('vault'));
  $('#updatePill').addEventListener('click', () => navigate('settings'));
  $('#bannerDetailsBtn').addEventListener('click', () => navigate('settings'));
  $('#bannerDismissBtn').addEventListener('click', () => { state.bannerDismissed = true; renderUpdateUI(); });
  $('#cmdTrigger').addEventListener('click', openCmd);
  $('#cmdBackdrop').addEventListener('click', e => { if (e.target.id === 'cmdBackdrop') closeCmd(); });
  $('#cmdInput').addEventListener('input', e => drawCmd(e.target.value));
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmd(); }
    if (e.key === 'Escape') closeCmd();
  });

  applyTheme(state.cfg.theme || 'dark');
  updateVaultPill();
  startVaultWatchdog();
  navigate('dashboard');
  if (state.cfg.autoUpdateCheck) setTimeout(() => checkUpdate(true), 1800);
})();
