/* UsefulUSB Desktop Web UI — 100% offline, zero external dependencies */
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  const state = {
    view: 'dashboard',
    dash: null,
    config: {},
    apps: [],
    updateInfo: null,
    updateApply: { status: 'idle' },
    bannerDismissed: false,
    pendingPwForVault: '',
    appPollTimer: null,
    updPollTimer: null,
    pomoTimer: null,
    pomoLeft: 25 * 60,
    pomoMode: 'focus',
    pomoRunning: false,
  };

  const TOOLS = [
    { id: 'dashboard', title: 'Übersicht', icon: '🏠', desc: 'Dashboard, Speicher & Schnellstart' },
    { id: 'sysinfo', title: 'System-Info', icon: '💻', desc: 'CPU, RAM, Windows, Laufwerke & Export' },
    { id: 'password', title: 'Passwort-Generator', icon: '🔑', desc: 'Passwörter & deutsche Passphrasen' },
    { id: 'filecrypt', title: 'Datei-Verschlüsselung', icon: '🛡️', desc: 'AES-256-GCM ver- & entschlüsseln' },
    { id: 'duplicates', title: 'Duplikate-Finder', icon: '🗂️', desc: 'Doppelte Dateien per SHA-256 finden' },
    { id: 'qr', title: 'QR-Code-Generator', icon: '📱', desc: 'Text, URL & WLAN-QR offline erzeugen' },
    { id: 'notes', title: 'Notizblock', icon: '📝', desc: 'Portable Notizen & Checklisten' },
    { id: 'hash', title: 'Hash & Rechner', icon: '🧮', desc: 'MD5/SHA, Einheiten, Base64 & JSON' },
    { id: 'disk', title: 'Speicherplatz-Analyse', icon: '💾', desc: 'Größte Ordner & Dateien finden' },
    { id: 'cleaner', title: 'Temp-Cleaner', icon: '🧹', desc: 'Benutzer-Temp sicher bereinigen' },
    { id: 'autostart', title: 'Autostart-Manager', icon: '🚀', desc: 'Autostarts prüfen & umschalten' },
    { id: 'processes', title: 'Prozesse & Ports', icon: '📊', desc: 'Task- & Verbindungs-Monitor' },
    { id: 'network', title: 'Netzwerk & Scanner', icon: '🌐', desc: 'Ping, DNS-Lookup & Port-Scanner' },
    { id: 'wifi', title: 'WLAN-Infos', icon: '📶', desc: 'Signal, Kanal & gespeicherte Netze' },
    { id: 'apps', title: 'App-Manager', icon: '📦', desc: 'Portable Windows-Tools nachladen' },
    { id: 'vault', title: 'Passwort-Tresor', icon: '🔐', desc: 'AES-256 Tresor für Logins & Dateien' },
    { id: 'color', title: 'Color-Picker', icon: '🎨', desc: 'Farbpipette, HEX/RGB/HSL & Paletten' },
    { id: 'pomodoro', title: 'Fokus-Timer', icon: '⏱️', desc: 'Pomodoro-Timer mit Signalton' },
    { id: 'games', title: 'Mini-Spiele', icon: '🎮', desc: 'Snake, 2048 & Minesweeper' },
    { id: 'settings', title: 'Einstellungen & Updates', icon: '⚙️', desc: 'Auto-Updater, Design & Stick-Info' },
  ];

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[c]);
  }

  function fmtBytes(b) {
    b = Number(b || 0);
    if (b < 1024) return b + ' B';
    const u = ['KB', 'MB', 'GB', 'TB'];
    let i = -1;
    do { b /= 1024; i++; } while (b >= 1024 && i < u.length - 1);
    return b.toFixed(b >= 100 ? 0 : b >= 10 ? 1 : 2) + ' ' + u[i];
  }

  function toast(msg, kind = '') {
    const el = document.createElement('div');
    el.className = 'toast ' + kind;
    el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), kind === 'err' ? 6500 : 3600);
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, opts);
    if (opts.raw) {
      if (!res.ok) {
        let errTxt = 'HTTP ' + res.status;
        try { const j = await res.json(); errTxt = j.error || errTxt; } catch {}
        throw new Error(errTxt);
      }
      return res;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('Fehler HTTP ' + res.status));
    return data;
  }

  async function copyText(t, label = 'In Zwischenablage kopiert') {
    try {
      await navigator.clipboard.writeText(t);
      toast(label, 'ok');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = t; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
      toast(label, 'ok');
    }
  }

  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t === 'light' ? 'light' : 'dark');
    $('#themeToggle').textContent = t === 'light' ? '☀️' : '🌙';
  }

  function updateHeaderFromDash() {
    const d = state.dash;
    if (!d) return;
    $('#sidebarVersion').textContent = 'v' + d.version;
    if (d.hasUsage && d.usbUsage && d.usbUsage.totalBytes > 0) {
      const free = fmtBytes(d.usbUsage.freeBytes);
      $('#usbGaugeText').textContent = `${free} frei`;
      $('#usbGaugeBar').style.width = Math.min(100, d.usbUsage.usedPercent).toFixed(1) + '%';
    } else {
      $('#usbGaugeText').textContent = 'Stick bereit';
    }
    const vp = $('#vaultPill');
    if (d.vault && d.vault.unlocked) {
      vp.textContent = '🔓 Tresor offen';
      vp.classList.add('badge-ok');
    } else if (d.vault && d.vault.initialized) {
      vp.textContent = '🔒 Tresor';
      vp.classList.remove('badge-ok');
    } else {
      vp.textContent = '🛡️ Tresor einrichten';
      vp.classList.remove('badge-ok');
    }
    renderUpdateUI();
  }

  function renderUpdateUI() {
    const info = state.updateInfo;
    const pill = $('#updatePill');
    const banner = $('#updateBanner');
    if (info && info.available) {
      pill.textContent = `⬆ Update v${info.latestVersion}`;
      pill.classList.remove('hidden');
      if (!state.bannerDismissed) {
        $('#updateBannerTitle').textContent = `UsefulUSB v${info.latestVersion} ist verfügbar! (aktuell v${info.currentVersion})`;
        $('#updateBannerSub').textContent = (info.releaseNotes || '').split('\n')[0].slice(0, 120) || 'Neue Tools, Verbesserungen und Fehlerbehebungen.';
        banner.classList.remove('hidden');
      } else {
        banner.classList.add('hidden');
      }
    } else {
      pill.classList.add('hidden');
      banner.classList.add('hidden');
    }
  }

  async function refreshDash() {
    state.dash = await api('/api/dashboard');
    state.config = state.dash.config || {};
    state.updateInfo = state.dash.updateInfo || null;
    state.updateApply = state.dash.updateApply || { status: 'idle' };
    applyTheme(state.config.theme || 'dark');
    updateHeaderFromDash();
  }

  async function navigate(view) {
    if (state.appPollTimer) { clearInterval(state.appPollTimer); state.appPollTimer = null; }
    if (window.UsefulGames) window.UsefulGames.stopAll();
    state.view = view;
    $$('#sidebarNav .nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    const root = $('#viewRoot');
    root.scrollTop = 0;

    try {
      switch (view) {
        case 'dashboard': return await renderDashboard(root);
        case 'sysinfo': return await renderSysinfo(root);
        case 'password': return await renderPassword(root);
        case 'filecrypt': return await renderFilecrypt(root);
        case 'duplicates': return await renderDuplicates(root);
        case 'qr': return await renderQR(root);
        case 'notes': return await renderNotes(root);
        case 'hash': return await renderHash(root);
        case 'disk': return await renderDisk(root);
        case 'cleaner': return await renderCleaner(root);
        case 'autostart': return await renderAutostart(root);
        case 'processes': return await renderProcesses(root);
        case 'network': return await renderNetwork(root);
        case 'wifi': return await renderWiFi(root);
        case 'apps': return await renderApps(root);
        case 'vault': return await renderVault(root);
        case 'color': return await renderColor(root);
        case 'pomodoro': return await renderPomodoro(root);
        case 'games':
          return window.UsefulGames.render(root, state.config, async hs => {
            state.config = await api('/api/config', { method: 'POST', body: JSON.stringify({ gameHighscores: hs }) });
          }, toast);
        case 'settings': return await renderSettings(root);
        default: return await renderDashboard(root);
      }
    } catch (err) {
      root.innerHTML = `<div class="card" style="max-width:560px;margin:40px auto"><h2 style="margin-top:0;color:var(--danger)">⚠️ Ansicht konnte nicht geladen werden</h2><p class="muted">${esc(err.message || String(err))}</p><button class="btn btn-primary btn-sm" id="retryViewBtn">↻ Erneut versuchen</button></div>`;
      const rb = $('#retryViewBtn', root);
      if (rb) rb.addEventListener('click', () => navigate(view));
      toast(err.message || 'Fehler beim Laden', 'err');
    }
  }

  /* ---- 1. DASHBOARD ---- */
  async function renderDashboard(root) {
    await refreshDash();
    try { state.apps = await api('/api/apps'); } catch {}
    const d = state.dash;
    const favIds = (state.config.favorites && state.config.favorites.length)
      ? state.config.favorites : ['password', 'qr', 'sysinfo', 'vault', 'apps'];
    const favTools = favIds.map(id => TOOLS.find(t => t.id === id)).filter(Boolean);
    const installedApps = state.apps.filter(a => a.installed);
    const u = d.usbUsage || {};

    root.innerHTML = `
      <div class="hero">
        <div>
          <h1>Willkommen bei UsefulUSB${d.config.stickName ? ' — ' + esc(d.config.stickName) : ''}</h1>
          <p>Dein 100 % portables Windows-Toolkit direkt vom USB-Stick. Alle Daten bleiben auf dem Stick — ohne Installation und ohne Spuren auf dem PC.</p>
          <div class="row mt-2">
            <button class="btn btn-primary" data-nav="apps">📦 Portable Apps verwalten</button>
            <button class="btn" data-nav="vault">🔐 Passwort-Tresor</button>
            <button class="btn" data-nav="settings">🔄 Nach Updates suchen</button>
          </div>
        </div>
        <img src="favicon.png" alt="Logo" style="width:84px;height:84px;border-radius:20px;box-shadow:var(--shadow)" />
      </div>

      <div class="grid grid-4">
        <div class="stat-card">
          <div class="stat-label">USB-Speicher</div>
          <div class="stat-val">${u.totalBytes ? fmtBytes(u.freeBytes) : '—'}</div>
          <div class="stat-hint">${u.totalBytes ? `frei von ${fmtBytes(u.totalBytes)} (${u.usedPercent.toFixed(0)}% belegt)` : esc(d.rootDir)}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Installierte Apps</div>
          <div class="stat-val">${d.appsInstalled} / ${d.appsTotal}</div>
          <div class="stat-hint">im Ordner PortableApps/</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Tresor-Status</div>
          <div class="stat-val">${d.vault.unlocked ? 'Entsperrt' : d.vault.initialized ? 'Gesperrt' : 'Neu'}</div>
          <div class="stat-hint">AES-256-GCM geschützt</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">UsefulUSB Version</div>
          <div class="stat-val">v${esc(d.version)}</div>
          <div class="stat-hint">${state.updateInfo?.available ? `Update v${esc(state.updateInfo.latestVersion)} bereit!` : (d.config.autoUpdateCheck ? 'Auto-Update aktiv' : 'Manuelle Prüfung')}</div>
        </div>
      </div>

      <h3 class="mt-3 mb-1">⭐ Favoriten &amp; Schnellzugriff</h3>
      <div class="grid grid-3">
        ${favTools.map(t => `
          <div class="fav-card" data-nav="${t.id}">
            <div class="fav-ico">${t.icon}</div>
            <div>
              <div style="font-weight:700">${esc(t.title)}</div>
              <div class="muted" style="font-size:12px">${esc(t.desc)}</div>
            </div>
          </div>
        `).join('')}
      </div>

      <div class="card mt-3">
        <div class="card-title">
          <span>📦 Installierte Portable Apps</span>
          <button class="btn btn-sm" data-nav="apps">Alle anzeigen</button>
        </div>
        ${installedApps.length ? `
          <div class="grid grid-3">
            ${installedApps.map(a => `
              <div class="fav-card" data-launch="${esc(a.id)}">
                <div class="fav-ico">${esc(a.icon || '📦')}</div>
                <div style="flex:1;min-width:0">
                  <div style="font-weight:700">${esc(a.name)}</div>
                  <div class="muted" style="font-size:11px">${a.isCustom ? 'Eigene App' : fmtBytes(a.sizeBytes)}</div>
                </div>
                <span class="badge badge-ok">Start</span>
              </div>
            `).join('')}
          </div>
        ` : `<p class="muted" style="margin:0">Noch keine Portable Apps installiert. Öffne den <b>App-Manager</b>, um z. B. Notepad++, Everything, Rufus oder Process Explorer mit 1 Klick auf deinen Stick zu laden.</p>`}
      </div>

      <div class="card mt-2">
        <div class="row-between">
          <div>
            <strong>Speicherort dieses Sticks:</strong> <span class="mono muted">${esc(d.rootDir)}</span>
          </div>
          <button class="btn btn-sm" data-nav="notes">📝 ${d.notesCount} Notizen öffnen</button>
        </div>
      </div>
    `;
    $$('[data-nav]', root).forEach(el => el.addEventListener('click', () => navigate(el.dataset.nav)));
    $$('[data-launch]', root).forEach(el => el.addEventListener('click', async () => {
      try {
        await api('/api/apps/launch', { method: 'POST', body: JSON.stringify({ id: el.dataset.launch }) });
        toast('App wurde gestartet!', 'ok');
      } catch (e) { toast(e.message, 'err'); }
    }));
  }

  /* ---- 2. SYSINFO ---- */
  async function renderSysinfo(root) {
    root.innerHTML = `<div class="page-header"><div><h1 class="page-title">💻 System-Info</h1><p class="page-sub">Lese Hardware- und Windows-Informationen aus …</p></div></div>`;
    const s = await api('/api/sysinfo');
    const ramPct = s.ramTotal > 0 ? (s.ramUsed * 100 / s.ramTotal).toFixed(1) : 0;
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">💻 System-Info Dashboard</h1>
          <p class="page-sub">Erfasst am ${esc(s.collectedAt)} · Benutzer: ${esc(s.username || '—')}</p>
        </div>
        <div class="row">
          <a class="btn btn-sm" href="/api/sysinfo/export?format=txt" download>📄 TXT exportieren</a>
          <a class="btn btn-sm" href="/api/sysinfo/export?format=json" download>{ } JSON exportieren</a>
          <button class="btn btn-primary btn-sm" id="siRefresh">↻ Aktualisieren</button>
        </div>
      </div>
      <div class="grid grid-3">
        <div class="card"><div class="stat-label">Betriebssystem</div><div class="stat-val" style="font-size:17px">${esc(s.os)}</div><div class="stat-hint">${esc(s.osVersion)} · ${esc(s.arch)}</div></div>
        <div class="card"><div class="stat-label">Prozessor (CPU)</div><div class="stat-val" style="font-size:16px">${esc(s.cpuName || '—')}</div><div class="stat-hint">${s.cpuCores} Kerne / Threads</div></div>
        <div class="card"><div class="stat-label">Arbeitsspeicher (RAM)</div><div class="stat-val" style="font-size:18px">${fmtBytes(s.ramUsed)} / ${fmtBytes(s.ramTotal)}</div><div class="progress mt-1"><div style="width:${ramPct}%"></div></div><div class="stat-hint">${fmtBytes(s.ramFree)} frei (${ramPct}% belegt)</div></div>
        <div class="card"><div class="stat-label">Computername</div><div class="stat-val" style="font-size:18px">${esc(s.hostname)}</div><div class="stat-hint">Laufzeit: ${esc(s.uptime || '—')}</div></div>
        <div class="card"><div class="stat-label">Grafikkarte (GPU)</div><div class="stat-val" style="font-size:16px">${esc(s.gpuName || 'Nicht ausgelesen')}</div></div>
        <div class="card"><div class="stat-label">Akku</div><div class="stat-val" style="font-size:18px">${s.battery?.present ? s.battery.percent + '%' : 'Kein Akku / Desktop'}</div><div class="stat-hint">${s.battery?.present ? (s.battery.charging ? 'Wird geladen' : 'Akkubetrieb') : ''}</div></div>
      </div>
      <div class="card mt-2">
        <div class="card-title">Laufwerke</div>
        <div class="table-wrap"><table>
          <thead><tr><th>Laufwerk</th><th>Name</th><th>Typ</th><th>Dateisystem</th><th>Frei / Gesamt</th><th>Belegt</th></tr></thead>
          <tbody>
            ${(s.drives || []).map(d => `
              <tr>
                <td class="mono"><b>${esc(d.path)}</b></td>
                <td>${esc(d.label || '—')}</td>
                <td>${d.isRemovable ? '<span class="badge badge-info">USB-Stick</span>' : esc(d.type)}</td>
                <td>${esc(d.fileSystem || '—')}</td>
                <td>${fmtBytes(d.freeBytes)} / ${fmtBytes(d.totalBytes)}</td>
                <td style="min-width:140px"><div class="progress"><div style="width:${d.usedPercent.toFixed(1)}%"></div></div></td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      </div>
      <div class="card mt-2">
        <div class="card-title">Netzwerkadapter</div>
        <div class="table-wrap"><table>
          <thead><tr><th>Name</th><th>Status</th><th>MAC</th><th>IP-Adressen</th></tr></thead>
          <tbody>
            ${(s.adapters || []).map(a => `
              <tr>
                <td><b>${esc(a.name)}</b></td>
                <td>${a.up ? '<span class="badge badge-ok">Aktiv</span>' : '<span class="badge">Inaktiv</span>'}</td>
                <td class="mono">${esc(a.mac || '—')}</td>
                <td class="mono">${esc((a.addresses || []).join(', '))}</td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      </div>
    `;
    $('#siRefresh', root).addEventListener('click', () => renderSysinfo(root));
  }

  /* ---- 3. PASSWORD GENERATOR ---- */
  async function renderPassword(root) {
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🔑 Passwort-Generator &amp; Prüfer</h1>
          <p class="page-sub">Kryptografisch sichere Passwörter und merkbare deutsche Passphrasen (100 % offline).</p>
        </div>
      </div>
      <div class="grid grid-2">
        <div class="card">
          <div class="tabs" id="pwModeTabs">
            <button class="tab active" data-m="random">Zufallspasswort</button>
            <button class="tab" data-m="passphrase">Merk-Passphrase</button>
          </div>
          <div class="pw-output" id="pwOut">—</div>
          <div class="row-between mt-1">
            <span class="badge badge-info" id="pwLabel">—</span>
            <span class="muted" id="pwEntropy" style="font-size:12px">0 Bit Entropie</span>
          </div>
          <div class="progress mt-1"><div id="pwBar" style="width:0%"></div></div>
          <div class="row mt-2">
            <button class="btn btn-primary" id="pwGen">🎲 Neu generieren</button>
            <button class="btn" id="pwCopy">📋 Kopieren</button>
            <button class="btn" id="pwSaveVault">🔐 Im Tresor speichern</button>
          </div>
          <div id="pwRandomOpts" class="mt-3">
            <label class="field">Länge: <b id="pwLenVal">20</b>
              <input type="range" id="pwLen" min="6" max="64" value="20" />
            </label>
            <div class="row">
              <label class="check"><input type="checkbox" id="pwLower" checked /> Kleinbuchstaben</label>
              <label class="check"><input type="checkbox" id="pwUpper" checked /> Großbuchstaben</label>
              <label class="check"><input type="checkbox" id="pwDigits" checked /> Ziffern</label>
              <label class="check"><input type="checkbox" id="pwSyms" checked /> Sonderzeichen</label>
              <label class="check"><input type="checkbox" id="pwNoSim" /> Ähnliche meiden (l/1/0/O)</label>
            </div>
          </div>
          <div id="pwPhraseOpts" class="mt-3 hidden">
            <label class="field">Anzahl Wörter: <b id="pwWordsVal">4</b>
              <input type="range" id="pwWords" min="3" max="8" value="4" />
            </label>
            <div class="row">
              <label class="field" style="width:120px">Trennzeichen<input type="text" id="pwSep" value="-" maxlength="3" /></label>
              <label class="check" style="margin-top:10px"><input type="checkbox" id="pwAddNum" checked /> Zahl anhängen</label>
            </div>
          </div>
        </div>
        <div class="card">
          <div class="card-title">Eigenes Passwort testen</div>
          <p class="muted" style="margin-top:0;font-size:12px">Wird nur lokal im RAM geprüft — nichts verlässt deinen PC oder USB-Stick.</p>
          <input type="text" id="pwCheckIn" placeholder="Passwort hier eingeben zum Prüfen …" />
          <div class="row-between mt-2">
            <span class="badge" id="pwChkLabel">Leer</span>
            <span class="muted" id="pwChkEnt">0 Bit Entropie</span>
          </div>
          <div class="progress mt-1"><div id="pwChkBar" style="width:0%"></div></div>
        </div>
      </div>
    `;
    let mode = 'random';
    const colors = ['#ef4444', '#f59e0b', '#eab308', '#10b981', '#06b6d4'];
    const showRes = (res, prefix = 'pw') => {
      if (prefix === 'pw') $('#pwOut', root).textContent = res.password;
      const pct = Math.min(100, Math.round(res.entropy / 110 * 100));
      const lbl = $('#' + (prefix === 'pw' ? 'pwLabel' : 'pwChkLabel'), root);
      lbl.textContent = res.label;
      $('#' + (prefix === 'pw' ? 'pwEntropy' : 'pwChkEnt'), root).textContent = `${res.entropy} Bit Entropie`;
      const bar = $('#' + (prefix === 'pw' ? 'pwBar' : 'pwChkBar'), root);
      bar.style.width = pct + '%';
      bar.style.background = colors[res.score] || colors[0];
    };
    const generate = async () => {
      const payload = mode === 'passphrase' ? {
        mode: 'passphrase',
        words: Number($('#pwWords', root).value),
        separator: $('#pwSep', root).value || '-',
        addNumber: $('#pwAddNum', root).checked,
      } : {
        mode: 'random',
        length: Number($('#pwLen', root).value),
        lowercase: $('#pwLower', root).checked,
        uppercase: $('#pwUpper', root).checked,
        digits: $('#pwDigits', root).checked,
        symbols: $('#pwSyms', root).checked,
        noSimilar: $('#pwNoSim', root).checked,
      };
      showRes(await api('/api/password/generate', { method: 'POST', body: JSON.stringify(payload) }), 'pw');
    };
    $$('#pwModeTabs .tab', root).forEach(t => t.addEventListener('click', () => {
      $$('#pwModeTabs .tab', root).forEach(x => x.classList.remove('active'));
      t.classList.add('active');
      mode = t.dataset.m;
      $('#pwRandomOpts', root).classList.toggle('hidden', mode !== 'random');
      $('#pwPhraseOpts', root).classList.toggle('hidden', mode !== 'passphrase');
      generate();
    }));
    $('#pwLen', root).addEventListener('input', e => { $('#pwLenVal', root).textContent = e.target.value; generate(); });
    $('#pwWords', root).addEventListener('input', e => { $('#pwWordsVal', root).textContent = e.target.value; generate(); });
    ['#pwLower', '#pwUpper', '#pwDigits', '#pwSyms', '#pwNoSim', '#pwAddNum'].forEach(s => $(s, root).addEventListener('change', generate));
    $('#pwSep', root).addEventListener('input', generate);
    $('#pwGen', root).addEventListener('click', generate);
    $('#pwCopy', root).addEventListener('click', () => copyText($('#pwOut', root).textContent));
    $('#pwSaveVault', root).addEventListener('click', () => {
      state.pendingPwForVault = $('#pwOut', root).textContent;
      navigate('vault');
    });
    $('#pwCheckIn', root).addEventListener('input', async e => {
      showRes(await api('/api/password/analyze', { method: 'POST', body: JSON.stringify({ password: e.target.value }) }), 'chk');
    });
    generate();
  }

  /* ---- 4. FILE ENCRYPTION ---- */
  function renderFilecrypt(root) {
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🛡️ Datei-Verschlüsselung (AES-256-GCM)</h1>
          <p class="page-sub">Schütze beliebige Dateien mit Passwort (PBKDF2-SHA256, 200.000 Iterationen, Format <code>.uusbenc</code>).</p>
        </div>
      </div>
      <div class="grid grid-2">
        <div class="card">
          <div class="card-title">📤 Datei per Auswahl ver-/entschlüsseln (Download)</div>
          <label class="field">Datei auswählen<input type="file" id="fcFile" /></label>
          <label class="field">Passwort<input type="password" id="fcUpPw" placeholder="Starkes Passwort eingeben" /></label>
          <div class="row">
            <button class="btn btn-primary" id="fcUpEnc">🔒 Verschlüsseln &amp; speichern</button>
            <button class="btn" id="fcUpDec">🔓 Entschlüsseln &amp; speichern</button>
          </div>
        </div>
        <div class="card">
          <div class="card-title">📁 Direkt per Dateipfad (z. B. auf dem USB-Stick)</div>
          <label class="field">Quelldatei-Pfad<input type="text" id="fcSrc" placeholder="z. B. E:\\Geheim.pdf" /></label>
          <label class="field">Zielpfad (optional)<input type="text" id="fcDst" placeholder="Leer = automatisch .uusbenc hinzufügen/entfernen" /></label>
          <label class="field">Passwort<input type="password" id="fcPathPw" placeholder="Passwort" /></label>
          <div class="row">
            <button class="btn btn-primary" id="fcPathEnc">🔒 Verschlüsseln</button>
            <button class="btn" id="fcPathDec">🔓 Entschlüsseln</button>
          </div>
          <div id="fcResult" class="mt-2 muted" style="font-size:12px"></div>
        </div>
      </div>
    `;
    const uploadAct = async (endpoint) => {
      const f = $('#fcFile', root).files[0];
      const pw = $('#fcUpPw', root).value;
      if (!f) return toast('Bitte zuerst eine Datei wählen', 'err');
      if (!pw) return toast('Bitte Passwort eingeben', 'err');
      const fd = new FormData();
      fd.append('file', f);
      fd.append('password', pw);
      try {
        const res = await api(endpoint, { method: 'POST', body: fd, raw: true });
        const blob = await res.blob();
        const cd = res.headers.get('Content-Disposition') || '';
        const m = cd.match(/filename="([^"]+)"/);
        const name = m ? m[1] : (endpoint.includes('encrypt') ? f.name + '.uusbenc' : f.name.replace(/\.uusbenc$/i, ''));
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        toast('Datei bereitgestellt: ' + name, 'ok');
      } catch (e) { toast(e.message, 'err'); }
    };
    const pathAct = async (endpoint) => {
      try {
        const res = await api(endpoint, {
          method: 'POST',
          body: JSON.stringify({
            srcPath: $('#fcSrc', root).value,
            dstPath: $('#fcDst', root).value,
            password: $('#fcPathPw', root).value,
          }),
        });
        $('#fcResult', root).innerHTML = `<span class="badge badge-ok">Fertig</span> <span class="mono">${esc(res.outputPath)}</span>`;
        toast('Erfolgreich abgeschlossen!', 'ok');
      } catch (e) { toast(e.message, 'err'); }
    };
    $('#fcUpEnc', root).addEventListener('click', () => uploadAct('/api/filecrypt/upload-encrypt'));
    $('#fcUpDec', root).addEventListener('click', () => uploadAct('/api/filecrypt/upload-decrypt'));
    $('#fcPathEnc', root).addEventListener('click', () => pathAct('/api/filecrypt/encrypt'));
    $('#fcPathDec', root).addEventListener('click', () => pathAct('/api/filecrypt/decrypt'));
  }

  /* ---- 5. DUPLICATES FINDER ---- */
  function renderDuplicates(root) {
    const d = state.dash || {};
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🗂️ Duplikate-Finder</h1>
          <p class="page-sub">Scannt Ordner per 3-Stufen SHA-256-Vergleich und findet identische Dateien sicher.</p>
        </div>
      </div>
      <div class="card">
        <div class="row">
          <input type="text" id="dupPath" value="${esc(d.rootDir || '')}" style="flex:1;min-width:260px" />
          <button class="btn btn-sm" data-p="${esc(d.rootDir || '')}">USB-Stick</button>
          ${d.downloadsDir ? `<button class="btn btn-sm" data-p="${esc(d.downloadsDir)}">Downloads</button>` : ''}
          ${d.documentsDir ? `<button class="btn btn-sm" data-p="${esc(d.documentsDir)}">Dokumente</button>` : ''}
          <button class="btn btn-primary" id="dupScan">🔍 Scannen</button>
        </div>
      </div>
      <div id="dupOut" class="mt-2"></div>
    `;
    $$('[data-p]', root).forEach(b => b.addEventListener('click', () => { $('#dupPath', root).value = b.dataset.p; }));
    $('#dupScan', root).addEventListener('click', async () => {
      const out = $('#dupOut', root);
      out.innerHTML = `<div class="card muted">Scanne Dateien …</div>`;
      try {
        const rep = await api('/api/duplicates/scan', { method: 'POST', body: JSON.stringify({ path: $('#dupPath', root).value }) });
        if (!rep.duplicateGroups.length) {
          out.innerHTML = `<div class="card"><span class="badge badge-ok">Sauber!</span> ${rep.scannedFiles} Dateien geprüft — keine Duplikate gefunden.</div>`;
          return;
        }
        out.innerHTML = `
          <div class="card">
            <div class="row-between mb-2">
              <div><b>${rep.duplicateGroups.length}</b> Duplikat-Gruppen · ${rep.scannedFiles} Dateien · Einsparbar: <b style="color:var(--ok)">${fmtBytes(rep.totalReclaim)}</b></div>
              <button class="btn btn-danger btn-sm" id="dupDeleteBtn">🗑️ Ausgewählte löschen</button>
            </div>
            ${rep.duplicateGroups.map((g, gi) => `
              <div style="border-top:1px solid var(--border);padding:10px 0">
                <div class="muted" style="font-size:11px;margin-bottom:6px">Gruppe #${gi + 1} · ${fmtBytes(g.size)} pro Datei · SHA-256: <span class="mono">${esc(g.hash.slice(0, 16))}…</span></div>
                ${g.files.map((f, fi) => `
                  <label class="check" style="display:flex;margin-bottom:4px">
                    <input type="checkbox" class="dup-cb" value="${esc(f.path)}" ${fi > 0 ? 'checked' : ''} />
                    <span class="mono" style="font-size:12px;word-break:break-all">${esc(f.path)}</span>
                    ${fi === 0 ? '<span class="badge badge-ok">Original behalten</span>' : '<span class="badge badge-warn">Kopie</span>'}
                  </label>
                `).join('')}
              </div>
            `).join('')}
          </div>
        `;
        $('#dupDeleteBtn', out).addEventListener('click', async () => {
          const paths = $$('.dup-cb:checked', out).map(c => c.value);
          if (!paths.length) return toast('Keine Dateien ausgewählt');
          if (!confirm(`${paths.length} ausgewählte Datei(en) wirklich dauerhaft löschen?`)) return;
          try {
            const res = await api('/api/duplicates/delete', { method: 'POST', body: JSON.stringify({ root: rep.root, paths }) });
            toast(`${res.deletedCount} Dateien gelöscht (${fmtBytes(res.freedBytes)} frei)`, 'ok');
            $('#dupScan', root).click();
          } catch (e) { toast(e.message, 'err'); }
        });
      } catch (e) { out.innerHTML = `<div class="card badge-danger">${esc(e.message)}</div>`; }
    });
  }

  /* ---- 6. QR CODE GENERATOR ---- */
  function renderQR(root) {
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">📱 Offline QR-Code-Generator</h1>
          <p class="page-sub">Erzeugt gestochen scharfe QR-Codes komplett ohne Internet (PNG &amp; SVG Export).</p>
        </div>
      </div>
      <div class="grid grid-2">
        <div class="card">
          <div class="tabs" id="qrTabs">
            <button class="tab active" data-m="text">Link / Text</button>
            <button class="tab" data-m="wifi">WLAN-Zugang</button>
          </div>
          <div id="qrTextBox">
            <label class="field">Text oder URL<textarea id="qrText" placeholder="https://github.com/Finnidk132/UsefulUSB">https://github.com/Finnidk132/UsefulUSB</textarea></label>
          </div>
          <div id="qrWifiBox" class="hidden">
            <label class="field">WLAN-Name (SSID)<input type="text" id="qrSSID" placeholder="MeinWLAN" /></label>
            <label class="field">Passwort<input type="text" id="qrWPw" placeholder="WLAN-Passwort" /></label>
            <div class="row">
              <label class="field" style="flex:1">Verschlüsselung
                <select id="qrAuth"><option value="WPA">WPA / WPA2 / WPA3</option><option value="WEP">WEP</option><option value="nopass">Offen (ohne Passwort)</option></select>
              </label>
              <label class="check" style="margin-top:10px"><input type="checkbox" id="qrHidden" /> Versteckt</label>
            </div>
          </div>
          <div class="row mt-1">
            <label class="field" style="flex:1">Fehlerkorrektur
              <select id="qrECC"><option value="L">L (7%)</option><option value="M" selected>M (15%)</option><option value="Q">Q (25%)</option><option value="H">H (30%)</option></select>
            </label>
            <label class="field" style="width:90px">Farbe<input type="color" id="qrFG" value="#0f172a" style="height:38px;padding:2px" /></label>
            <label class="field" style="width:90px">Hintergrund<input type="color" id="qrBG" value="#ffffff" style="height:38px;padding:2px" /></label>
          </div>
          <div class="row mt-2">
            <button class="btn btn-primary" id="qrGenBtn">Generieren</button>
            <button class="btn" id="qrDlPNG">⬇ PNG laden</button>
            <button class="btn" id="qrDlSVG">⬇ SVG laden</button>
          </div>
        </div>
        <div class="card">
          <div class="card-title">Vorschau <span class="badge" id="qrMeta"></span></div>
          <div class="qr-preview" id="qrPreview"><span class="muted">QR-Code wird erzeugt …</span></div>
        </div>
      </div>
    `;
    let mode = 'text', lastSVG = '';
    const getPayload = (size) => ({
      mode,
      text: $('#qrText', root).value,
      ssid: $('#qrSSID', root).value,
      password: $('#qrWPw', root).value,
      auth: $('#qrAuth', root).value,
      hidden: $('#qrHidden', root).checked,
      ecc: $('#qrECC', root).value,
      fg: $('#qrFG', root).value,
      bg: $('#qrBG', root).value,
      size,
    });
    const render = async () => {
      try {
        const res = await api('/api/qr/svg', { method: 'POST', body: JSON.stringify(getPayload(280)) });
        lastSVG = res.svg;
        $('#qrPreview', root).innerHTML = res.svg;
        $('#qrMeta', root).textContent = `V${res.version} (${res.size}×${res.size})`;
      } catch (e) {
        $('#qrPreview', root).innerHTML = `<span class="muted">${esc(e.message)}</span>`;
      }
    };
    $$('#qrTabs .tab', root).forEach(t => t.addEventListener('click', () => {
      $$('#qrTabs .tab', root).forEach(x => x.classList.remove('active'));
      t.classList.add('active');
      mode = t.dataset.m;
      $('#qrTextBox', root).classList.toggle('hidden', mode !== 'text');
      $('#qrWifiBox', root).classList.toggle('hidden', mode !== 'wifi');
      render();
    }));
    $('#qrGenBtn', root).addEventListener('click', render);
    ['#qrText', '#qrSSID', '#qrWPw', '#qrECC', '#qrAuth', '#qrFG', '#qrBG', '#qrHidden'].forEach(s => {
      $(s, root).addEventListener('input', render);
      $(s, root).addEventListener('change', render);
    });
    $('#qrDlSVG', root).addEventListener('click', () => {
      if (!lastSVG) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([lastSVG], { type: 'image/svg+xml' }));
      a.download = 'UsefulUSB-QR.svg'; a.click();
    });
    $('#qrDlPNG', root).addEventListener('click', async () => {
      try {
        const res = await api('/api/qr/png', { method: 'POST', body: JSON.stringify(getPayload(512)), raw: true });
        const blob = await res.blob();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = 'UsefulUSB-QR.png'; a.click();
      } catch (e) { toast(e.message, 'err'); }
    });
    render();
  }

  /* ---- 7. NOTES ---- */
  async function renderNotes(root) {
    let notes = await api('/api/notes');
    let activeId = notes[0]?.id || '';
    let search = '';
    let saveTimer = null;

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">📝 Portabler Notizblock</h1>
          <p class="page-sub">Wird automatisch in <code>UsefulUSB_Data/notes.json</code> auf dem Stick gespeichert.</p>
        </div>
        <button class="btn btn-primary" id="noteNew">+ Neue Notiz</button>
      </div>
      <div class="notes-layout">
        <div class="card" style="padding:12px">
          <input type="text" id="noteSearch" placeholder="Notizen suchen …" class="mb-2" />
          <div id="noteList"></div>
        </div>
        <div class="card" style="display:flex;flex-direction:column;gap:10px">
          <div class="row">
            <input type="text" id="noteTitle" placeholder="Titel …" style="flex:1;font-weight:700" />
            <button class="btn btn-sm" id="noteCheck">☑ Checkliste</button>
            <button class="btn btn-danger btn-sm" id="noteDel">🗑️</button>
          </div>
          <textarea id="noteContent" style="flex:1;min-height:380px" placeholder="Hier schreiben …"></textarea>
          <div class="row-between muted" style="font-size:11px"><span id="noteStatus">Bereit</span><span id="noteCount"></span></div>
        </div>
      </div>
    `;
    const drawList = () => {
      const q = search.toLowerCase();
      const filtered = notes.filter(n => (n.title + ' ' + n.content).toLowerCase().includes(q));
      $('#noteList', root).innerHTML = filtered.map(n => `
        <div class="note-list-item ${n.id === activeId ? 'active' : ''}" data-id="${esc(n.id)}">
          <div class="t">${esc(n.title || '(Ohne Titel)')}</div>
          <div class="p">${esc((n.content || '').replace(/\n/g, ' '))}</div>
        </div>
      `).join('') || `<div class="muted" style="font-size:12px;padding:8px">Keine Treffer</div>`;
      $$('.note-list-item', root).forEach(el => el.addEventListener('click', () => {
        activeId = el.dataset.id; loadActive(); drawList();
      }));
    };
    const loadActive = () => {
      const n = notes.find(x => x.id === activeId);
      $('#noteTitle', root).value = n ? n.title : '';
      $('#noteContent', root).value = n ? n.content : '';
      $('#noteCount', root).textContent = n ? `${n.content.length} Zeichen` : '';
    };
    const saveActive = async () => {
      if (!activeId) return;
      const n = { id: activeId, title: $('#noteTitle', root).value, content: $('#noteContent', root).value };
      $('#noteStatus', root).textContent = 'Speichere …';
      const saved = await api('/api/notes', { method: 'POST', body: JSON.stringify(n) });
      const idx = notes.findIndex(x => x.id === saved.id);
      if (idx >= 0) notes[idx] = saved; else notes.unshift(saved);
      $('#noteStatus', root).textContent = 'Gespeichert auf Stick ✓';
      $('#noteCount', root).textContent = `${saved.content.length} Zeichen`;
      drawList();
    };
    const scheduleSave = () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveActive, 400); };
    $('#noteTitle', root).addEventListener('input', scheduleSave);
    $('#noteContent', root).addEventListener('input', scheduleSave);
    $('#noteSearch', root).addEventListener('input', e => { search = e.target.value; drawList(); });
    $('#noteCheck', root).addEventListener('click', () => {
      const ta = $('#noteContent', root);
      ta.value += (ta.value && !ta.value.endsWith('\n') ? '\n' : '') + '- [ ] ';
      ta.focus(); scheduleSave();
    });
    $('#noteNew', root).addEventListener('click', async () => {
      const saved = await api('/api/notes', { method: 'POST', body: JSON.stringify({ title: 'Neue Notiz', content: '' }) });
      notes.unshift(saved); activeId = saved.id; loadActive(); drawList();
    });
    $('#noteDel', root).addEventListener('click', async () => {
      if (!activeId || !confirm('Notiz wirklich löschen?')) return;
      try {
        await api('/api/notes/' + encodeURIComponent(activeId), { method: 'DELETE' });
        notes = notes.filter(x => x.id !== activeId);
        activeId = notes[0]?.id || '';
        loadActive(); drawList();
        toast('Notiz gelöscht', 'ok');
      } catch (e) { toast(e.message, 'err'); }
    });
    loadActive(); drawList();
  }

  /* ---- 8. HASH, UNITS & TEXT TOOLS ---- */
  function renderHash(root) {
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🧮 Hash-, Einheiten- &amp; Text-Rechner</h1>
          <p class="page-sub">Prüfsummen vergleichen, Einheiten umrechnen, Base64 &amp; JSON formatieren.</p>
        </div>
      </div>
      <div class="tabs" id="hTabs">
        <button class="tab active" data-t="hash">Prüfsummen (Hash)</button>
        <button class="tab" data-t="units">Einheiten-Umrechner</button>
        <button class="tab" data-t="text">JSON / Base64 / URL</button>
      </div>
      <div id="hBody"></div>
    `;
    const body = $('#hBody', root);
    const mountHash = () => {
      body.innerHTML = `
        <div class="card">
          <div class="tabs" style="margin-bottom:10px">
            <button class="tab active" id="hmText">Text</button>
            <button class="tab" id="hmFile">Dateipfad</button>
          </div>
          <textarea id="hashTextIn" placeholder="Text eingeben …"></textarea>
          <input type="text" id="hashFileIn" class="hidden" placeholder="z. B. E:\\Downloads\\setup.exe" />
          <label class="field mt-2">Hash vergleichen (optional)<input type="text" id="hashCmp" placeholder="Erwartete MD5/SHA-1/SHA-256/SHA-512 Prüfsumme einfügen …" /></label>
          <button class="btn btn-primary" id="hashGo">Hashes berechnen</button>
          <div id="hashOut" class="mt-2"></div>
        </div>
      `;
      let mode = 'text';
      $('#hmText', body).addEventListener('click', () => {
        mode = 'text'; $('#hmText', body).classList.add('active'); $('#hmFile', body).classList.remove('active');
        $('#hashTextIn', body).classList.remove('hidden'); $('#hashFileIn', body).classList.add('hidden');
      });
      $('#hmFile', body).addEventListener('click', () => {
        mode = 'file'; $('#hmFile', body).classList.add('active'); $('#hmText', body).classList.remove('active');
        $('#hashFileIn', body).classList.remove('hidden'); $('#hashTextIn', body).classList.add('hidden');
      });
      $('#hashGo', body).addEventListener('click', async () => {
        try {
          const cmp = $('#hashCmp', body).value;
          const r = mode === 'text'
            ? await api('/api/hash/text', { method: 'POST', body: JSON.stringify({ text: $('#hashTextIn', body).value, compare: cmp }) })
            : await api('/api/hash/file', { method: 'POST', body: JSON.stringify({ path: $('#hashFileIn', body).value, compare: cmp }) });
          const cmpBadge = cmp.trim()
            ? (r.matches ? `<span class="badge badge-ok">✓ Stimmt überein (${esc(r.matched)})</span>` : `<span class="badge badge-danger">✗ Stimmt NICHT überein!</span>`)
            : '';
          $('#hashOut', body).innerHTML = `
            <div class="mb-1">${cmpBadge}</div>
            ${[['MD5', r.md5], ['SHA-1', r.sha1], ['SHA-256', r.sha256], ['SHA-512', r.sha512]].map(([k, v]) => `
              <div class="row-between" style="padding:7px 0;border-bottom:1px solid var(--border)">
                <b style="min-width:74px">${k}</b>
                <span class="mono" style="flex:1;word-break:break-all;font-size:12px">${esc(v)}</span>
                <button class="btn btn-sm" data-cp="${esc(v)}">Kopieren</button>
              </div>
            `).join('')}
          `;
          $$('[data-cp]', body).forEach(b => b.addEventListener('click', () => copyText(b.dataset.cp)));
        } catch (e) { toast(e.message, 'err'); }
      });
    };
    const mountUnits = () => {
      const cats = {
        data: { label: 'Daten (Binär)', units: { B: 1, KB: 1024, MB: 1048576, GB: 1073741824, TB: 1099511627776 } },
        len: { label: 'Länge', units: { mm: 0.001, cm: 0.01, m: 1, km: 1000, Zoll: 0.0254, Meile: 1609.344 } },
        wt: { label: 'Gewicht', units: { mg: 0.001, g: 1, kg: 1000, t: 1000000, lb: 453.59237 } },
        temp: { label: 'Temperatur', units: { '°C': 'C', '°F': 'F', K: 'K' } },
      };
      body.innerHTML = `
        <div class="card">
          <div class="row">
            <label class="field" style="width:180px">Kategorie<select id="uCat">${Object.entries(cats).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label>
            <label class="field" style="flex:1">Wert<input type="number" id="uVal" value="1" step="any" /></label>
            <label class="field" style="width:130px">Von<select id="uFrom"></select></label>
            <label class="field" style="width:130px">Nach<select id="uTo"></select></label>
          </div>
          <div class="pw-output mt-2" id="uOut">—</div>
        </div>
      `;
      const fill = () => {
        const keys = Object.keys(cats[$('#uCat', body).value].units);
        $('#uFrom', body).innerHTML = keys.map(k => `<option>${k}</option>`).join('');
        $('#uTo', body).innerHTML = keys.map((k, i) => `<option ${i === 1 ? 'selected' : ''}>${k}</option>`).join('');
        calc();
      };
      const calc = () => {
        const cat = $('#uCat', body).value;
        const val = Number($('#uVal', body).value);
        const f = $('#uFrom', body).value, t = $('#uTo', body).value;
        let out = 0;
        if (cat === 'temp') {
          let c = f === '°C' ? val : f === '°F' ? (val - 32) * 5 / 9 : val - 273.15;
          out = t === '°C' ? c : t === '°F' ? c * 9 / 5 + 32 : c + 273.15;
        } else {
          const u = cats[cat].units;
          out = val * u[f] / u[t];
        }
        $('#uOut', body).textContent = `${Number(out.toPrecision(8))} ${t}`;
      };
      $('#uCat', body).addEventListener('change', fill);
      ['#uVal', '#uFrom', '#uTo'].forEach(s => $(s, body).addEventListener('input', calc));
      fill();
    };
    const mountText = () => {
      body.innerHTML = `
        <div class="card">
          <label class="field">Eingabe<textarea id="txIn" placeholder='{"hello": "UsefulUSB"}'></textarea></label>
          <div class="row mb-2">
            <button class="btn btn-sm btn-primary" id="txJson">JSON formatieren</button>
            <button class="btn btn-sm" id="txB64E">Base64 kodieren</button>
            <button class="btn btn-sm" id="txB64D">Base64 dekodieren</button>
            <button class="btn btn-sm" id="txUrlE">URL encode</button>
            <button class="btn btn-sm" id="txUrlD">URL decode</button>
            <button class="btn btn-sm" id="txCopy">📋 Ausgabe kopieren</button>
          </div>
          <label class="field">Ergebnis<textarea id="txOut" class="mono" readonly></textarea></label>
        </div>
      `;
      const run = fn => { try { $('#txOut', body).value = fn($('#txIn', body).value); } catch (e) { toast('Ungültige Eingabe: ' + e.message, 'err'); } };
      $('#txJson', body).addEventListener('click', () => run(s => JSON.stringify(JSON.parse(s), null, 2)));
      $('#txB64E', body).addEventListener('click', () => run(s => btoa(unescape(encodeURIComponent(s)))));
      $('#txB64D', body).addEventListener('click', () => run(s => decodeURIComponent(escape(atob(s.trim())))));
      $('#txUrlE', body).addEventListener('click', () => run(s => encodeURIComponent(s)));
      $('#txUrlD', body).addEventListener('click', () => run(s => decodeURIComponent(s)));
      $('#txCopy', body).addEventListener('click', () => copyText($('#txOut', body).value));
    };
    $$('#hTabs .tab', root).forEach(t => t.addEventListener('click', () => {
      $$('#hTabs .tab', root).forEach(x => x.classList.remove('active'));
      t.classList.add('active');
      if (t.dataset.t === 'hash') mountHash();
      if (t.dataset.t === 'units') mountUnits();
      if (t.dataset.t === 'text') mountText();
    }));
    mountHash();
  }

  /* ---- 9. DISK ANALYZER ---- */
  function renderDisk(root) {
    const d = state.dash || {};
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">💾 Speicherplatz-Analyse</h1>
          <p class="page-sub">Zeigt dir sofort, welche Ordner und Dateien am meisten Platz belegen.</p>
        </div>
      </div>
      <div class="card">
        <div class="row">
          <input type="text" id="dkPath" value="${esc(d.rootDir || '')}" style="flex:1" />
          <button class="btn btn-sm" id="dkStick">USB-Stick</button>
          <button class="btn btn-primary" id="dkRun">Analysieren</button>
        </div>
      </div>
      <div id="dkOut" class="mt-2"></div>
    `;
    const run = async (p) => {
      $('#dkPath', root).value = p;
      const out = $('#dkOut', root);
      out.innerHTML = `<div class="card muted">Analysiere Ordner …</div>`;
      try {
        const rep = await api('/api/disk/analyze', { method: 'POST', body: JSON.stringify({ path: p }) });
        out.innerHTML = `
          <div class="grid grid-2">
            <div class="card">
              <div class="card-title"><span>Ordner &amp; Elemente (${fmtBytes(rep.totalSize)})</span><span class="badge">${rep.totalFiles} Dateien</span></div>
              ${(rep.entries || []).map(e => `
                <div class="disk-bar-row" style="${e.isDir ? 'cursor:pointer' : ''}" ${e.isDir ? `data-drill="${esc(e.path)}"` : ''}>
                  <div class="disk-bar-head"><span>${e.isDir ? '📁' : '📄'} <b>${esc(e.name)}</b></span><span>${fmtBytes(e.size)} (${e.percent.toFixed(1)}%)</span></div>
                  <div class="progress"><div style="width:${Math.max(1, e.percent).toFixed(1)}%"></div></div>
                </div>
              `).join('')}
            </div>
            <div class="card">
              <div class="card-title">Größte Dateien</div>
              ${(rep.topFiles || []).map(f => `
                <div style="display:flex;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid var(--border);font-size:12px">
                  <span class="mono" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(f.path)}">${esc(f.name)}</span>
                  <b>${fmtBytes(f.size)}</b>
                </div>
              `).join('')}
            </div>
          </div>
        `;
        $$('[data-drill]', out).forEach(el => el.addEventListener('click', () => run(el.dataset.drill)));
      } catch (e) { out.innerHTML = `<div class="card badge-danger">${esc(e.message)}</div>`; }
    };
    $('#dkStick', root).addEventListener('click', () => run(d.rootDir || ''));
    $('#dkRun', root).addEventListener('click', () => run($('#dkPath', root).value));
    run(d.rootDir || '');
  }

  /* ---- 10. TEMP CLEANER ---- */
  async function renderCleaner(root) {
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🧹 Temp- &amp; Junk-Cleaner</h1>
          <p class="page-sub">Prüft sichere Benutzer-Temp-Ordner ohne Admin-Rechte. Gesperrte Dateien werden automatisch übersprungen.</p>
        </div>
        <button class="btn btn-sm" id="clRescan">↻ Neu scannen</button>
      </div>
      <div id="clBody" class="card muted">Scanne Temp-Ordner …</div>
    `;
    const scan = async () => {
      const targets = await api('/api/cleaner/scan');
      const total = targets.reduce((a, b) => a + b.bytes, 0);
      $('#clBody', root).className = 'card';
      $('#clBody', root).innerHTML = targets.length ? `
        <div class="row-between mb-2">
          <div>Gefunden: <b>${fmtBytes(total)}</b> bereinigbarer Speicher in ${targets.length} Ordnern</div>
          <button class="btn btn-primary" id="clCleanBtn">🧹 Ausgewählte bereinigen</button>
        </div>
        ${targets.map(t => `
          <label class="check" style="display:flex;padding:10px 0;border-top:1px solid var(--border)">
            <input type="checkbox" class="cl-cb" value="${esc(t.id)}" checked />
            <div style="flex:1">
              <div><b>${esc(t.name)}</b></div>
              <div class="mono muted" style="font-size:11px">${esc(t.path)}</div>
            </div>
            <span class="badge">${t.fileCount} Dateien</span>
            <b>${fmtBytes(t.bytes)}</b>
          </label>
        `).join('')}
      ` : `<div class="muted">Keine bereinigbaren Temp-Ordner gefunden.</div>`;
      const btn = $('#clCleanBtn', root);
      if (btn) btn.addEventListener('click', async () => {
        const ids = $$('.cl-cb:checked', root).map(c => c.value);
        if (!ids.length) return toast('Nichts ausgewählt');
        if (!confirm('Ausgewählte temporäre Dateien wirklich entfernen?')) return;
        try {
          const res = await api('/api/cleaner/clean', { method: 'POST', body: JSON.stringify({ ids }) });
          toast(`${res.deletedFiles} Dateien entfernt (${fmtBytes(res.freedBytes)} frei, ${res.skippedFiles} übersprungen)`, 'ok');
          scan();
        } catch (e) { toast(e.message, 'err'); }
      });
    };
    $('#clRescan', root).addEventListener('click', scan);
    scan();
  }

  /* ---- 11. AUTOSTART MANAGER ---- */
  async function renderAutostart(root) {
    root.innerHTML = `<div class="page-header"><div><h1 class="page-title">🚀 Autostart-Manager</h1><p class="page-sub">Benutzer-Autostarts (HKCU &amp; Startup-Ordner) lassen sich direkt ohne Admin-Rechte umschalten.</p></div><button class="btn btn-sm" id="asRef">↻ Aktualisieren</button></div><div class="card" id="asBody">Lade …</div>`;
    const load = async () => {
      const items = await api('/api/autostart');
      $('#asBody', root).innerHTML = `
        <div class="table-wrap"><table>
          <thead><tr><th>Name</th><th>Quelle</th><th>Befehl</th><th>Status</th></tr></thead>
          <tbody>
            ${items.map(it => `
              <tr>
                <td><b>${esc(it.name)}</b></td>
                <td>${it.editable ? '<span class="badge badge-info">' + esc(it.location) + '</span>' : '<span class="badge">System (nur lesbar)</span>'}</td>
                <td class="mono" style="font-size:11px;max-width:360px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(it.command)}</td>
                <td>
                  ${it.editable ? `
                    <label class="switch"><input type="checkbox" class="as-tog" data-id="${esc(it.id)}" ${it.enabled ? 'checked' : ''} /><span class="slider"></span></label>
                  ` : `<span class="badge badge-ok">Aktiv</span>`}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      `;
      $$('.as-tog', root).forEach(cb => cb.addEventListener('change', async () => {
        try {
          await api('/api/autostart/toggle', { method: 'POST', body: JSON.stringify({ id: cb.dataset.id, enable: cb.checked }) });
          toast(cb.checked ? 'Autostart aktiviert' : 'Autostart deaktiviert', 'ok');
          load();
        } catch (e) { toast(e.message, 'err'); cb.checked = !cb.checked; }
      }));
    };
    $('#asRef', root).addEventListener('click', load);
    load();
  }

  /* ---- 12. PROCESSES & PORTS ---- */
  function renderProcesses(root) {
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">📊 Prozess- &amp; Port-Monitor</h1>
          <p class="page-sub">Überwache laufende Programme sowie offene TCP-/UDP-Verbindungen.</p>
        </div>
        <button class="btn btn-sm" id="prRef">↻ Aktualisieren</button>
      </div>
      <div class="row-between mb-2">
        <div class="tabs" id="prTabs" style="margin:0">
          <button class="tab active" data-t="proc">Laufende Prozesse</button>
          <button class="tab" data-t="conn">TCP / UDP Ports</button>
        </div>
        <input type="text" id="prFilter" placeholder="Filtern …" style="max-width:260px" />
      </div>
      <div class="card" id="prBody">Lade …</div>
    `;
    let tab = 'proc', data = [];
    const draw = () => {
      const q = $('#prFilter', root).value.toLowerCase();
      if (tab === 'proc') {
        const list = data.filter(p => (p.name + ' ' + p.pid).toLowerCase().includes(q));
        $('#prBody', root).innerHTML = `
          <div class="table-wrap"><table>
            <thead><tr><th>Prozess</th><th>PID</th><th>RAM</th><th>Aktion</th></tr></thead>
            <tbody>${list.map(p => `
              <tr>
                <td><b>${esc(p.name)}</b></td>
                <td class="mono">${p.pid}</td>
                <td>${esc(p.memStr)}</td>
                <td><button class="btn btn-danger btn-sm pr-kill" data-pid="${p.pid}" data-name="${esc(p.name)}">Beenden</button></td>
              </tr>
            `).join('')}</tbody>
          </table></div>
        `;
        $$('.pr-kill', root).forEach(b => b.addEventListener('click', async () => {
          if (!confirm(`Prozess "${b.dataset.name}" (PID ${b.dataset.pid}) beenden?`)) return;
          try {
            await api('/api/processes/kill', { method: 'POST', body: JSON.stringify({ pid: Number(b.dataset.pid) }) });
            toast('Prozess beendet', 'ok'); load();
          } catch (e) { toast(e.message, 'err'); }
        }));
      } else {
        const list = data.filter(c => (c.proto + ' ' + c.local + ' ' + c.remote + ' ' + c.state).toLowerCase().includes(q));
        $('#prBody', root).innerHTML = `
          <div class="table-wrap"><table>
            <thead><tr><th>Proto</th><th>Lokal</th><th>Remote</th><th>Status</th><th>PID</th></tr></thead>
            <tbody>${list.map(c => `
              <tr>
                <td><span class="badge">${esc(c.proto)}</span></td>
                <td class="mono">${esc(c.local)}</td>
                <td class="mono">${esc(c.remote)}</td>
                <td>${esc(c.state || '—')}</td>
                <td class="mono">${esc(c.pid)}</td>
              </tr>
            `).join('')}</tbody>
          </table></div>
        `;
      }
    };
    const load = async () => {
      try { data = await api(tab === 'proc' ? '/api/processes' : '/api/connections'); draw(); }
      catch (e) { $('#prBody', root).textContent = e.message; }
    };
    $$('#prTabs .tab', root).forEach(t => t.addEventListener('click', () => {
      $$('#prTabs .tab', root).forEach(x => x.classList.remove('active'));
      t.classList.add('active'); tab = t.dataset.t; load();
    }));
    $('#prFilter', root).addEventListener('input', draw);
    $('#prRef', root).addEventListener('click', load);
    load();
  }

  /* ---- 13. NETWORK & SCANNER ---- */
  function renderNetwork(root) {
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🌐 Netzwerk- &amp; Port-Scanner</h1>
          <p class="page-sub">Ping, DNS-Lookup und schneller TCP-Port-Check (max. 100 Ports pro Scan).</p>
        </div>
      </div>
      <div class="grid grid-2">
        <div class="card">
          <div class="card-title">Ping-Test</div>
          <div class="row">
            <input type="text" id="netPingHost" value="1.1.1.1" style="flex:1" />
            <button class="btn btn-primary" id="netPingBtn">Ping</button>
          </div>
          <div class="term-box mt-2" id="netPingOut">Bereit.</div>
        </div>
        <div class="card">
          <div class="card-title">DNS-Lookup</div>
          <div class="row">
            <input type="text" id="netDnsHost" value="github.com" style="flex:1" />
            <button class="btn btn-primary" id="netDnsBtn">Abfragen</button>
          </div>
          <div class="term-box mt-2" id="netDnsOut">Bereit.</div>
        </div>
      </div>
      <div class="card mt-2">
        <div class="card-title">TCP-Port-Scanner</div>
        <div class="row">
          <input type="text" id="netPortHost" value="127.0.0.1" placeholder="Host oder IP" style="max-width:240px" />
          <input type="text" id="netPortList" value="22,53,80,443,445,3306,3389,5432,8080" style="flex:1" />
          <button class="btn btn-primary" id="netPortBtn">Ports prüfen</button>
        </div>
        <div id="netPortOut" class="mt-2"></div>
      </div>
    `;
    $('#netPingBtn', root).addEventListener('click', async () => {
      $('#netPingOut', root).textContent = 'Sende Ping …';
      try {
        const r = await api('/api/network/ping', { method: 'POST', body: JSON.stringify({ host: $('#netPingHost', root).value, count: 4 }) });
        $('#netPingOut', root).textContent = r.output || r.error || 'Keine Antwort';
      } catch (e) { $('#netPingOut', root).textContent = e.message; }
    });
    $('#netDnsBtn', root).addEventListener('click', async () => {
      $('#netDnsOut', root).textContent = 'Löse DNS auf …';
      try {
        const r = await api('/api/network/dns', { method: 'POST', body: JSON.stringify({ host: $('#netDnsHost', root).value }) });
        $('#netDnsOut', root).textContent = [
          `Host: ${r.host}`,
          `IPs:  ${(r.ips || []).join(', ') || '—'}`,
          `CNAME: ${r.cname || '—'}`,
          `MX:   ${(r.mx || []).join(', ') || '—'}`,
          `TXT:  ${(r.txt || []).join(' | ') || '—'}`,
        ].join('\n');
      } catch (e) { $('#netDnsOut', root).textContent = e.message; }
    });
    $('#netPortBtn', root).addEventListener('click', async () => {
      $('#netPortOut', root).innerHTML = '<span class="muted">Scanne Ports …</span>';
      try {
        const list = await api('/api/network/ports', { method: 'POST', body: JSON.stringify({ host: $('#netPortHost', root).value, ports: $('#netPortList', root).value }) });
        $('#netPortOut', root).innerHTML = `<div class="row">${list.map(p => `
          <span class="badge ${p.open ? 'badge-ok' : ''}">Port ${p.port}${p.label ? ' (' + esc(p.label) + ')' : ''}: ${p.open ? 'OFFEN · ' + p.timeMs + 'ms' : 'zu'}</span>
        `).join('')}</div>`;
      } catch (e) { toast(e.message, 'err'); }
    });
  }

  /* ---- 14. WIFI INFO ---- */
  async function renderWiFi(root) {
    const w = await api('/api/wifi');
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">📶 WLAN-Infos &amp; Profile</h1>
          <p class="page-sub">Aktuelle Verbindung und auf diesem Windows-PC gespeicherte WLAN-Netze.</p>
        </div>
        <button class="btn btn-sm" id="wfRef">↻ Aktualisieren</button>
      </div>
      <div class="grid grid-3">
        <div class="card"><div class="stat-label">Status</div><div class="stat-val" style="font-size:18px">${w.connected ? 'Verbunden' : 'Nicht verbunden'}</div><div class="stat-hint">${esc(w.ssid || '—')}</div></div>
        <div class="card"><div class="stat-label">Signalstärke</div><div class="stat-val" style="font-size:18px">${esc(w.signal || '—')}</div><div class="stat-hint">Kanal: ${esc(w.channel || '—')}</div></div>
        <div class="card"><div class="stat-label">Standard / Schutz</div><div class="stat-val" style="font-size:18px">${esc(w.radio || '—')}</div><div class="stat-hint">${esc(w.auth || '—')}</div></div>
      </div>
      <div class="card mt-2">
        <div class="card-title">Gespeicherte WLAN-Profile (${(w.profiles || []).length})</div>
        ${(w.profiles || []).length ? `
          <div class="table-wrap"><table>
            <thead><tr><th>Netzwerk (SSID)</th><th>Schlüssel</th></tr></thead>
            <tbody>${w.profiles.map(p => `
              <tr>
                <td><b>${esc(p.name)}</b></td>
                <td>${p.key ? `<span class="mono">${esc(p.key)}</span> <button class="btn btn-sm" data-cp="${esc(p.key)}">Kopieren</button>` : '<span class="muted">(geschützt / nicht verfügbar)</span>'}</td>
              </tr>
            `).join('')}</tbody>
          </table></div>
        ` : `<p class="muted">${esc(w.raw || 'Keine WLAN-Profile gefunden.')}</p>`}
      </div>
    `;
    $('#wfRef', root).addEventListener('click', () => renderWiFi(root));
    $$('[data-cp]', root).forEach(b => b.addEventListener('click', () => copyText(b.dataset.cp)));
  }

  /* ---- 15. PORTABLE APP MANAGER ---- */
  async function renderApps(root) {
    let filterCat = 'Alle', search = '';
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">📦 Portable-App-Manager</h1>
          <p class="page-sub">Lade bewährte, offizielle Windows-Tools direkt auf deinen USB-Stick (<code>PortableApps/</code>).</p>
        </div>
        <div class="row">
          <button class="btn btn-sm" id="apRefresh">🔄 Katalog aktualisieren</button>
          <button class="btn btn-primary btn-sm" id="apAddCustom">+ Eigene App (.exe)</button>
        </div>
      </div>
      <div class="row mb-2">
        <input type="text" id="apSearch" placeholder="Apps durchsuchen …" style="max-width:280px" />
        <div id="apCats" class="row"></div>
      </div>
      <div id="apCustomBox" class="card mb-2 hidden">
        <div class="card-title">Eigene portable .exe einbinden</div>
        <div class="grid grid-2">
          <label class="field">Name<input type="text" id="caName" placeholder="z. B. Mein Skript-Tool" /></label>
          <label class="field">Pfad zur .exe<input type="text" id="caExe" placeholder="z. B. PortableApps\\MeinTool\\tool.exe" /></label>
          <label class="field">Kategorie<input type="text" id="caCat" value="Eigene Apps" /></label>
          <label class="field">Beschreibung<input type="text" id="caDesc" placeholder="Optional" /></label>
        </div>
        <div class="row"><button class="btn btn-primary btn-sm" id="caSave">Speichern</button><button class="btn btn-sm" id="caCancel">Abbrechen</button></div>
      </div>
      <div class="grid grid-3" id="apGrid"></div>
    `;

    const draw = () => {
      const cats = ['Alle', ...new Set(state.apps.map(a => a.category))];
      $('#apCats', root).innerHTML = cats.map(c => `<button class="btn btn-sm ${c === filterCat ? 'btn-primary' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
      $$('[data-cat]', root).forEach(b => b.addEventListener('click', () => { filterCat = b.dataset.cat; draw(); }));
      const q = search.toLowerCase();
      const list = state.apps.filter(a => (filterCat === 'Alle' || a.category === filterCat) && (a.name + ' ' + a.description + ' ' + a.category).toLowerCase().includes(q));
      $('#apGrid', root).innerHTML = list.map(a => {
        const busy = a.state === 'downloading' || a.state === 'extracting';
        return `
          <div class="app-card">
            <div>
              <div class="app-card-head">
                <div class="app-card-ico">${esc(a.icon || '📦')}</div>
                <div style="min-width:0;flex:1">
                  <div class="app-card-title">${esc(a.name)}</div>
                  <div class="row" style="gap:5px;margin-top:2px">
                    <span class="badge">${esc(a.category)}</span>
                    ${a.installed ? '<span class="badge badge-ok">Installiert</span>' : ''}
                    ${a.isCustom ? '<span class="badge badge-info">Eigen</span>' : ''}
                  </div>
                </div>
              </div>
              <p class="app-card-desc mt-1">${esc(a.description)}</p>
              ${busy ? `
                <div class="mt-2">
                  <div class="progress"><div style="width:${a.progress || 5}%"></div></div>
                  <div class="muted" style="font-size:11px;margin-top:3px">${esc(a.progressMsg || 'Lädt …')}</div>
                </div>
              ` : a.state === 'error' ? `<div class="muted mt-1" style="font-size:11px;color:var(--danger)">Fehler: ${esc(a.progressMsg)}</div>` : ''}
            </div>
            <div class="row">
              ${a.installed ? `
                <button class="btn btn-primary btn-sm ap-launch" data-id="${esc(a.id)}">▶ Starten</button>
                <button class="btn btn-danger btn-sm ap-del" data-id="${esc(a.id)}">Entfernen</button>
                ${a.sizeBytes ? `<span class="muted" style="font-size:11px;margin-left:auto">${fmtBytes(a.sizeBytes)}</span>` : ''}
              ` : `
                <button class="btn btn-primary btn-sm ap-inst" data-id="${esc(a.id)}" ${busy ? 'disabled' : ''}>${busy ? 'Installiere …' : '⬇ Auf Stick installieren'}</button>
              `}
            </div>
          </div>
        `;
      }).join('');
      $$('.ap-inst', root).forEach(b => b.addEventListener('click', async () => {
        try { await api('/api/apps/install', { method: 'POST', body: JSON.stringify({ id: b.dataset.id }) }); toast('Installation gestartet!', 'ok'); load(); }
        catch (e) { toast(e.message, 'err'); }
      }));
      $$('.ap-launch', root).forEach(b => b.addEventListener('click', async () => {
        try { await api('/api/apps/launch', { method: 'POST', body: JSON.stringify({ id: b.dataset.id }) }); toast('App gestartet!', 'ok'); }
        catch (e) { toast(e.message, 'err'); }
      }));
      $$('.ap-del', root).forEach(b => b.addEventListener('click', async () => {
        if (!confirm('Diese Portable App wirklich vom USB-Stick entfernen?')) return;
        const origTxt = b.textContent;
        b.disabled = true;
        b.textContent = 'Entferne …';
        try {
          await api('/api/apps/uninstall', { method: 'POST', body: JSON.stringify({ id: b.dataset.id }) });
          toast('App entfernt', 'ok');
          await load();
          refreshDash();
        } catch (e) {
          b.disabled = false;
          b.textContent = origTxt;
          toast('Entfernen fehlgeschlagen: ' + e.message, 'err');
        }
      }));
    };
    const load = async () => {
      state.apps = await api('/api/apps');
      draw();
      const anyBusy = state.apps.some(a => a.state === 'downloading' || a.state === 'extracting');
      if (anyBusy && !state.appPollTimer) {
        state.appPollTimer = setInterval(async () => {
          state.apps = await api('/api/apps');
          draw();
          if (!state.apps.some(a => a.state === 'downloading' || a.state === 'extracting')) {
            clearInterval(state.appPollTimer); state.appPollTimer = null;
            refreshDash();
          }
        }, 900);
      }
    };
    $('#apSearch', root).addEventListener('input', e => { search = e.target.value; draw(); });
    $('#apRefresh', root).addEventListener('click', async () => {
      try { state.apps = await api('/api/apps/refresh', { method: 'POST' }); draw(); toast('Katalog aktualisiert!', 'ok'); }
      catch (e) { toast(e.message, 'err'); }
    });
    $('#apAddCustom', root).addEventListener('click', () => $('#apCustomBox', root).classList.toggle('hidden'));
    $('#caCancel', root).addEventListener('click', () => $('#apCustomBox', root).classList.add('hidden'));
    $('#caSave', root).addEventListener('click', async () => {
      try {
        await api('/api/apps/custom', {
          method: 'POST',
          body: JSON.stringify({
            name: $('#caName', root).value,
            exePath: $('#caExe', root).value,
            category: $('#caCat', root).value,
            description: $('#caDesc', root).value,
          }),
        });
        $('#apCustomBox', root).classList.add('hidden');
        toast('Eigene App hinzugefügt!', 'ok'); load();
      } catch (e) { toast(e.message, 'err'); }
    });
    load();
  }

  /* ---- 16. ENCRYPTED VAULT ---- */
  async function renderVault(root) {
    const st = await api('/api/vault/status');
    state.dash && (state.dash.vault = st);
    updateHeaderFromDash();

    if (!st.initialized) {
      root.innerHTML = `
        <div class="page-header"><div><h1 class="page-title">🔐 Passwort- &amp; Datei-Tresor</h1><p class="page-sub">Schützt deine Logins, geheimen Notizen und sensiblen Dateien mit AES-256-GCM direkt auf dem USB-Stick.</p></div></div>
        <div class="card" style="max-width:480px;margin:20px auto">
          <div class="card-title">Tresor erstmalig einrichten</div>
          <p class="muted" style="font-size:12px">Dein Master-Passwort wird <b>nirgends gespeichert</b>. Bitte gut merken — ohne Passwort ist eine Wiederherstellung unmöglich.</p>
          <label class="field">Master-Passwort (mind. 6 Zeichen)<input type="password" id="vNewPw1" /></label>
          <label class="field">Wiederholen<input type="password" id="vNewPw2" /></label>
          <button class="btn btn-primary" id="vInitBtn">🛡️ Tresor jetzt erstellen</button>
        </div>
      `;
      $('#vInitBtn', root).addEventListener('click', async () => {
        const p1 = $('#vNewPw1', root).value, p2 = $('#vNewPw2', root).value;
        if (p1 !== p2) return toast('Passwörter stimmen nicht überein', 'err');
        try {
          await api('/api/vault/init', { method: 'POST', body: JSON.stringify({ password: p1 }) });
          toast('Tresor eingerichtet & entsperrt!', 'ok'); renderVault(root);
        } catch (e) { toast(e.message, 'err'); }
      });
      return;
    }

    if (!st.unlocked) {
      root.innerHTML = `
        <div class="page-header"><div><h1 class="page-title">🔒 Tresor ist gesperrt</h1><p class="page-sub">Gib dein Master-Passwort ein, um deine verschlüsselten Einträge zu entsperren.</p></div></div>
        <div class="card" style="max-width:420px;margin:30px auto">
          <div class="card-title">Tresor entsperren</div>
          <label class="field">Master-Passwort<input type="password" id="vUnlockPw" autofocus /></label>
          <button class="btn btn-primary" id="vUnlockBtn" style="width:100%">🔓 Entsperren</button>
        </div>
      `;
      const go = async () => {
        try {
          await api('/api/vault/unlock', { method: 'POST', body: JSON.stringify({ password: $('#vUnlockPw', root).value }) });
          toast('Tresor entsperrt', 'ok'); renderVault(root);
        } catch (e) { toast(e.message, 'err'); }
      };
      $('#vUnlockBtn', root).addEventListener('click', go);
      $('#vUnlockPw', root).addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
      return;
    }

    const data = await api('/api/vault/items');
    let tab = 'logins';
    const prePw = state.pendingPwForVault;
    state.pendingPwForVault = '';

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🔓 Passwort- &amp; Datei-Tresor</h1>
          <p class="page-sub">Auto-Sperre nach ${data.status.autoLockMin} Min. Inaktivität · AES-256-GCM</p>
        </div>
        <button class="btn btn-danger btn-sm" id="vLockBtn">🔒 Jetzt sperren</button>
      </div>
      <div class="tabs" id="vTabs">
        <button class="tab active" data-t="logins">Logins (${data.logins.length})</button>
        <button class="tab" data-t="notes">Geheime Notizen (${data.notes.length})</button>
        <button class="tab" data-t="files">Verschlüsselte Dateien (${data.files.length})</button>
      </div>
      <div id="vBody"></div>
    `;
    const body = $('#vBody', root);

    const drawLogins = () => {
      body.innerHTML = `
        <div class="card mb-2">
          <div class="card-title">Neuen Login speichern</div>
          <div class="grid grid-2">
            <label class="field">Titel<input type="text" id="vlTitle" placeholder="z. B. GitHub" /></label>
            <label class="field">Benutzername / E-Mail<input type="text" id="vlUser" /></label>
            <label class="field">Passwort<input type="text" id="vlPw" value="${esc(prePw)}" /></label>
            <label class="field">URL<input type="text" id="vlURL" placeholder="https://…" /></label>
          </div>
          <button class="btn btn-primary btn-sm" id="vlAdd">+ Login speichern</button>
        </div>
        <div class="card">
          ${data.logins.length ? `
            <div class="table-wrap"><table>
              <thead><tr><th>Titel</th><th>Benutzer</th><th>Passwort</th><th>Aktionen</th></tr></thead>
              <tbody>${data.logins.map(l => `
                <tr>
                  <td><b>${esc(l.title)}</b>${l.url ? `<div class="muted" style="font-size:11px">${esc(l.url)}</div>` : ''}</td>
                  <td><span class="mono">${esc(l.username)}</span> <button class="btn btn-sm btn-ghost" data-cp="${esc(l.username)}">📋</button></td>
                  <td><span class="mono">••••••••</span> <button class="btn btn-sm" data-cp="${esc(l.password)}">Passwort kopieren</button></td>
                  <td><button class="btn btn-danger btn-sm vl-del" data-id="${esc(l.id)}">🗑️</button></td>
                </tr>
              `).join('')}</tbody>
            </table></div>
          ` : '<p class="muted" style="margin:0">Noch keine Logins gespeichert.</p>'}
        </div>
      `;
      $('#vlAdd', body).addEventListener('click', async () => {
        if (!$('#vlTitle', body).value.trim()) return toast('Titel erforderlich', 'err');
        await api('/api/vault/logins', { method: 'POST', body: JSON.stringify({
          title: $('#vlTitle', body).value, username: $('#vlUser', body).value,
          password: $('#vlPw', body).value, url: $('#vlURL', body).value,
        }) });
        toast('Login verschlüsselt gespeichert!', 'ok'); renderVault(root);
      });
      $$('[data-cp]', body).forEach(b => b.addEventListener('click', () => copyText(b.dataset.cp)));
      $$('.vl-del', body).forEach(b => b.addEventListener('click', async () => {
        if (!confirm('Login löschen?')) return;
        try {
          await api('/api/vault/logins/' + encodeURIComponent(b.dataset.id), { method: 'DELETE' });
          renderVault(root);
        } catch (e) { toast(e.message, 'err'); }
      }));
    };
    const drawNotes = () => {
      body.innerHTML = `
        <div class="card mb-2">
          <div class="card-title">Geheime Notiz hinzufügen</div>
          <label class="field">Titel<input type="text" id="vnTitle" /></label>
          <label class="field">Inhalt<textarea id="vnBody" placeholder="PINs, Recovery-Codes, sensible Infos …"></textarea></label>
          <button class="btn btn-primary btn-sm" id="vnAdd">+ Notiz speichern</button>
        </div>
        <div class="grid grid-2">${data.notes.map(n => `
          <div class="card">
            <div class="card-title"><span>${esc(n.title)}</span><button class="btn btn-danger btn-sm vn-del" data-id="${esc(n.id)}">🗑️</button></div>
            <div class="mono" style="white-space:pre-wrap;font-size:12px">${esc(n.content)}</div>
          </div>
        `).join('')}</div>
      `;
      $('#vnAdd', body).addEventListener('click', async () => {
        try {
          await api('/api/vault/notes', { method: 'POST', body: JSON.stringify({ title: $('#vnTitle', body).value || 'Notiz', content: $('#vnBody', body).value }) });
          toast('Notiz verschlüsselt gespeichert!', 'ok'); renderVault(root);
        } catch (e) { toast(e.message, 'err'); }
      });
      $$('.vn-del', body).forEach(b => b.addEventListener('click', async () => {
        if (!confirm('Geheime Notiz löschen?')) return;
        try {
          await api('/api/vault/notes/' + encodeURIComponent(b.dataset.id), { method: 'DELETE' });
          renderVault(root);
        } catch (e) { toast(e.message, 'err'); }
      }));
    };
    const drawFiles = () => {
      body.innerHTML = `
        <div class="card mb-2">
          <div class="card-title">Datei verschlüsselt im Tresor ablegen (max. 64 MB)</div>
          <div class="row">
            <input type="file" id="vfInput" />
            <button class="btn btn-primary btn-sm" id="vfUp">⬆ Verschlüsselt speichern</button>
          </div>
        </div>
        <div class="card">
          ${data.files.length ? data.files.map(f => `
            <div class="row-between" style="padding:8px 0;border-bottom:1px solid var(--border)">
              <div><b>${esc(f.name)}</b> <span class="muted" style="font-size:11px">(${fmtBytes(f.size)})</span></div>
              <div class="row">
                <a class="btn btn-sm" href="/api/vault/files/${encodeURIComponent(f.id)}" download>⬇ Entschlüsselt laden</a>
                <button class="btn btn-danger btn-sm vf-del" data-id="${esc(f.id)}">🗑️</button>
              </div>
            </div>
          `).join('') : '<p class="muted" style="margin:0">Noch keine Dateien im Tresor.</p>'}
        </div>
      `;
      $('#vfUp', body).addEventListener('click', async () => {
        const f = $('#vfInput', body).files[0];
        if (!f) return toast('Datei wählen', 'err');
        const fd = new FormData(); fd.append('file', f);
        try {
          await api('/api/vault/files', { method: 'POST', body: fd });
          toast('Datei sicher im Tresor gespeichert!', 'ok'); renderVault(root);
        } catch (e) { toast(e.message, 'err'); }
      });
      $$('.vf-del', body).forEach(b => b.addEventListener('click', async () => {
        if (!confirm('Datei aus Tresor löschen?')) return;
        try {
          await api('/api/vault/files/' + encodeURIComponent(b.dataset.id), { method: 'DELETE' });
          renderVault(root);
        } catch (e) { toast(e.message, 'err'); }
      }));
    };

    $$('#vTabs .tab', root).forEach(t => t.addEventListener('click', () => {
      $$('#vTabs .tab', root).forEach(x => x.classList.remove('active'));
      t.classList.add('active'); tab = t.dataset.t;
      if (tab === 'logins') drawLogins();
      if (tab === 'notes') drawNotes();
      if (tab === 'files') drawFiles();
    }));
    $('#vLockBtn', root).addEventListener('click', async () => {
      await api('/api/vault/lock', { method: 'POST' });
      toast('Tresor gesperrt'); renderVault(root);
    });
    drawLogins();
  }

  /* ---- 17. COLOR PICKER ---- */
  function renderColor(root) {
    const swatches = [...(state.config.colorSwatches || ['#6366f1', '#06b6d4', '#10b981'])];
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🎨 Screen-Color-Picker &amp; Konverter</h1>
          <p class="page-sub">Picke Farben direkt vom Bildschirm (Edge/Chrome) oder nutze den Farbwähler.</p>
        </div>
      </div>
      <div class="card">
        <div class="row">
          <div id="cpBox" style="width:92px;height:92px;border-radius:16px;background:#6366f1;border:2px solid var(--border-strong)"></div>
          <div style="flex:1;min-width:220px">
            <div class="row mb-1">
              <button class="btn btn-primary" id="cpEye">💧 Pipette (Bildschirm)</button>
              <input type="color" id="cpNative" value="#6366f1" style="width:52px;height:38px;padding:2px" />
              <button class="btn btn-sm" id="cpSave">⭐ Farbe merken</button>
            </div>
            <div class="row">
              <button class="btn btn-sm mono" id="cpHex">#6366f1</button>
              <button class="btn btn-sm mono" id="cpRgb">rgb(99, 102, 241)</button>
              <button class="btn btn-sm mono" id="cpHsl">hsl(239, 84%, 67%)</button>
            </div>
          </div>
        </div>
        <div class="mt-3">
          <div class="muted mb-1" style="font-size:12px">Gespeicherte Palette (auf dem USB-Stick)</div>
          <div class="swatch-grid" id="cpSwatches"></div>
        </div>
      </div>
    `;
    let current = '#6366f1';
    const update = (hex) => {
      current = hex.toLowerCase();
      $('#cpBox', root).style.background = current;
      $('#cpNative', root).value = current;
      const n = parseInt(current.slice(1), 16);
      const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
      const rn = r / 255, gn = g / 255, bn = b / 255;
      const mx = Math.max(rn, gn, bn), mn = Math.min(rn, gn, bn);
      let h = 0, s = 0, l = (mx + mn) / 2;
      if (mx !== mn) {
        const d = mx - mn;
        s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
        if (mx === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
        else if (mx === gn) h = (bn - rn) / d + 2;
        else h = (rn - gn) / d + 4;
        h /= 6;
      }
      $('#cpHex', root).textContent = current;
      $('#cpRgb', root).textContent = `rgb(${r}, ${g}, ${b})`;
      $('#cpHsl', root).textContent = `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
    };
    const drawSwatches = () => {
      $('#cpSwatches', root).innerHTML = swatches.map((c, i) => `
        <div class="swatch" data-c="${esc(c)}"><span class="swatch-dot" style="background:${esc(c)}"></span><span class="mono">${esc(c)}</span><span class="muted" data-rm="${i}">✕</span></div>
      `).join('');
      $$('.swatch', root).forEach(el => el.addEventListener('click', e => {
        if (e.target.dataset.rm !== undefined) {
          swatches.splice(Number(e.target.dataset.rm), 1);
          api('/api/config', { method: 'POST', body: JSON.stringify({ colorSwatches: swatches }) });
          drawSwatches();
        } else { update(el.dataset.c); }
      }));
    };
    $('#cpNative', root).addEventListener('input', e => update(e.target.value));
    $('#cpEye', root).addEventListener('click', async () => {
      if (!window.EyeDropper) return toast('EyeDropper wird von diesem Browser nicht unterstützt — nutze den Farbwähler.', 'err');
      try { const res = await new window.EyeDropper().open(); update(res.sRGBHex); copyText(res.sRGBHex); } catch {}
    });
    ['#cpHex', '#cpRgb', '#cpHsl'].forEach(s => $(s, root).addEventListener('click', () => copyText($(s, root).textContent)));
    $('#cpSave', root).addEventListener('click', async () => {
      if (!swatches.includes(current)) {
        swatches.unshift(current);
        state.config = await api('/api/config', { method: 'POST', body: JSON.stringify({ colorSwatches: swatches }) });
        drawSwatches(); toast('Farbe gespeichert!', 'ok');
      }
    });
    update('#6366f1'); drawSwatches();
  }

  /* ---- 18. POMODORO FOCUS TIMER ---- */
  function renderPomodoro(root) {
    const ps = state.config.pomodoroStats || { focusMinutes: 25, shortBreakMin: 5, longBreakMin: 15, completedToday: 0, totalCompleted: 0 };
    const r = 90, circ = 2 * Math.PI * r;
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">⏱️ Fokus-Timer (Pomodoro)</h1>
          <p class="page-sub">Konzentriert arbeiten mit automatischen Pausen &amp; dezentem Signalton.</p>
        </div>
      </div>
      <div class="card" style="max-width:520px;margin:0 auto;text-align:center">
        <div class="tabs" id="pmTabs">
          <button class="tab ${state.pomoMode === 'focus' ? 'active' : ''}" data-m="focus">Fokus (${ps.focusMinutes}m)</button>
          <button class="tab ${state.pomoMode === 'short' ? 'active' : ''}" data-m="short">Pause (${ps.shortBreakMin}m)</button>
          <button class="tab ${state.pomoMode === 'long' ? 'active' : ''}" data-m="long">Lang (${ps.longBreakMin}m)</button>
        </div>
        <div style="position:relative;width:220px;height:220px;margin:14px auto">
          <svg width="220" height="220" viewBox="0 0 220 220" style="transform:rotate(-90deg)">
            <circle cx="110" cy="110" r="${r}" stroke="var(--surface-2)" stroke-width="12" fill="none"/>
            <circle id="pmRing" cx="110" cy="110" r="${r}" stroke="url(#pmGrad)" stroke-width="12" stroke-linecap="round" fill="none" stroke-dasharray="${circ}" stroke-dashoffset="0"/>
            <defs><linearGradient id="pmGrad"><stop offset="0%" stop-color="#6366f1"/><stop offset="100%" stop-color="#06b6d4"/></linearGradient></defs>
          </svg>
          <div id="pmTime" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:44px;font-weight:800;font-variant-numeric:tabular-nums">25:00</div>
        </div>
        <div class="row" style="justify-content:center">
          <button class="btn btn-primary" id="pmStart">${state.pomoRunning ? '⏸ Pause' : '▶ Start'}</button>
          <button class="btn" id="pmReset">↻ Reset</button>
        </div>
        <div class="muted mt-3" style="font-size:12px">Abgeschlossene Sessions heute: <b id="pmToday">${ps.completedToday || 0}</b> · Gesamt: <b id="pmTotal">${ps.totalCompleted || 0}</b></div>
      </div>
    `;
    const totalForMode = () => (state.pomoMode === 'focus' ? ps.focusMinutes : state.pomoMode === 'short' ? ps.shortBreakMin : ps.longBreakMin) * 60;
    if (state.pomoLeft <= 0) state.pomoLeft = totalForMode();
    const chime = () => {
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = 587; g.gain.value = 0.12;
        o.connect(g); g.connect(ctx.destination); o.start();
        setTimeout(() => { o.stop(); ctx.close(); }, 320);
      } catch {}
    };
    const paint = () => {
      const m = Math.floor(state.pomoLeft / 60), s = state.pomoLeft % 60;
      const el = $('#pmTime', root);
      if (!el) return;
      el.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      const frac = 1 - state.pomoLeft / Math.max(1, totalForMode());
      $('#pmRing', root).style.strokeDashoffset = (circ * frac).toFixed(1);
      $('#pmStart', root).textContent = state.pomoRunning ? '⏸ Pause' : '▶ Start';
    };
    $('#pmStart', root).addEventListener('click', () => {
      if (state.pomoRunning) {
        clearInterval(state.pomoTimer); state.pomoTimer = null; state.pomoRunning = false; paint(); return;
      }
      state.pomoRunning = true;
      state.pomoTimer = setInterval(async () => {
        state.pomoLeft--;
        if (state.pomoLeft <= 0) {
          clearInterval(state.pomoTimer); state.pomoTimer = null; state.pomoRunning = false; state.pomoLeft = totalForMode();
          chime();
          if (state.pomoMode === 'focus') {
            ps.completedToday = (ps.completedToday || 0) + 1;
            ps.totalCompleted = (ps.totalCompleted || 0) + 1;
            state.config = await api('/api/config', { method: 'POST', body: JSON.stringify({ pomodoroStats: ps }) });
            if ($('#pmToday', root)) { $('#pmToday', root).textContent = ps.completedToday; $('#pmTotal', root).textContent = ps.totalCompleted; }
            toast('Fokus-Session abgeschlossen! Zeit für eine Pause 🎉', 'ok');
          } else {
            toast('Pause vorbei — weiter geht’s!', 'ok');
          }
        }
        paint();
      }, 1000);
      paint();
    });
    $('#pmReset', root).addEventListener('click', () => {
      if (state.pomoTimer) { clearInterval(state.pomoTimer); state.pomoTimer = null; }
      state.pomoRunning = false; state.pomoLeft = totalForMode(); paint();
    });
    $$('#pmTabs .tab', root).forEach(t => t.addEventListener('click', () => {
      $$('#pmTabs .tab', root).forEach(x => x.classList.remove('active'));
      t.classList.add('active');
      if (state.pomoTimer) { clearInterval(state.pomoTimer); state.pomoTimer = null; }
      state.pomoRunning = false; state.pomoMode = t.dataset.m; state.pomoLeft = totalForMode(); paint();
    }));
    paint();
  }

  /* ---- 19. SETTINGS & AUTO-UPDATER ---- */
  async function renderSettings(root) {
    const u = await api('/api/update/status');
    state.updateInfo = u.info || null;
    state.updateApply = u.apply || { status: 'idle' };
    state.config = u.config || state.config;
    renderUpdateUI();

    const info = state.updateInfo;
    const ap = state.updateApply;
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">⚙️ Einstellungen &amp; Auto-Updater</h1>
          <p class="page-sub">UsefulUSB v${esc(u.currentVersion)} · Build ${esc(u.buildDate)} · Alle Einstellungen bleiben auf deinem USB-Stick.</p>
        </div>
      </div>

      <div class="card">
        <div class="card-title">
          <span>🔄 Automatische Updates (GitHub Releases)</span>
          <span class="badge ${info?.available ? 'badge-info' : 'badge-ok'}">${info?.available ? 'Update v' + esc(info.latestVersion) + ' verfügbar' : 'Installiert: v' + esc(u.currentVersion)}</span>
        </div>
        <div class="row mb-2">
          <button class="btn btn-primary" id="updCheckBtn">🔍 Jetzt nach Updates suchen</button>
          ${info?.available ? `<button class="btn btn-primary" id="updApplyBtn">⬆ Update v${esc(info.latestVersion)} jetzt installieren</button>` : ''}
          ${info?.releaseURL ? `<a class="btn btn-sm" href="${esc(info.releaseURL)}" target="_blank" rel="noopener">GitHub Release öffnen ↗</a>` : ''}
        </div>
        ${info ? `
          <div style="background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:12px;font-size:13px">
            <div><b>Letzte Prüfung:</b> ${esc(info.checkedAt)} · Quelle: <span class="mono">${esc(info.source)}</span></div>
            ${info.error ? `<div class="mt-1" style="color:var(--warn)">${esc(info.error)}</div>` : ''}
            ${info.available ? `<div class="mt-2"><b>Neuerungen in v${esc(info.latestVersion)}:</b><div class="term-box mt-1" style="max-height:180px">${esc(info.releaseNotes || 'Keine Release Notes hinterlegt.')}</div></div>` : (!info.error ? `<div class="mt-1" style="color:var(--ok)">✓ Du nutzt bereits die neueste Version.</div>` : '')}
          </div>
        ` : `<p class="muted" style="margin:0">Noch keine Prüfung in dieser Sitzung durchgeführt.</p>`}
        ${ap && ap.status && ap.status !== 'idle' ? `
          <div class="mt-2">
            <div class="progress"><div style="width:${ap.progress || 0}%"></div></div>
            <div class="muted mt-1" style="font-size:12px">${esc(ap.message || ap.status)} ${ap.error ? '<span style="color:var(--danger)">(' + esc(ap.error) + ')</span>' : ''}</div>
          </div>
        ` : ''}
        <div class="mt-3" style="border-top:1px solid var(--border);padding-top:14px">
          <div class="row-between mb-2">
            <div><b>Beim Start automatisch auf Updates prüfen</b><div class="muted" style="font-size:12px">Prüft still im Hintergrund (mit 6s Timeout, blockiert offline nie).</div></div>
            <label class="switch"><input type="checkbox" id="cfgAutoCheck" ${state.config.autoUpdateCheck ? 'checked' : ''} /><span class="slider"></span></label>
          </div>
          <div class="row-between mb-2">
            <div><b>Updates vollautomatisch herunterladen &amp; installieren</b><div class="muted" style="font-size:12px">Prüft SHA-256 Prüfsumme automatisch vor jedem Austausch.</div></div>
            <label class="switch"><input type="checkbox" id="cfgAutoInstall" ${state.config.autoUpdateInstall ? 'checked' : ''} /><span class="slider"></span></label>
          </div>
          <div class="grid grid-2 mt-2">
            <label class="field">GitHub Repository (Standard)<input type="text" id="cfgRepo" value="${esc(state.config.updateRepo || 'Finnidk132/UsefulUSB')}" /></label>
            <label class="field">Eigene Update-Manifest-URL (optional)<input type="url" id="cfgCustomURL" value="${esc(state.config.customUpdateURL || '')}" placeholder="https://example.com/update.json" /></label>
          </div>
          <button class="btn btn-sm" id="cfgSaveUpd">Update-Einstellungen speichern</button>
        </div>
        <div class="mt-3" style="border-top:1px solid var(--border);padding-top:14px">
          <div style="font-weight:600;margin-bottom:6px">📦 Offline-Update per lokaler Datei (<code>UsefulUSB_AppBundle.zip</code> / <code>.exe</code>)</div>
          <div class="row">
            <input type="file" id="updLocalFile" accept=".zip,.exe" />
            <button class="btn btn-sm" id="updLocalBtn">Lokal installieren</button>
          </div>
        </div>
      </div>

      <div class="card mt-2">
        <div class="card-title">🎨 Erscheinungsbild &amp; Stick-Optionen</div>
        <div class="grid grid-2">
          <label class="field">Name dieses USB-Sticks<input type="text" id="cfgStickName" value="${esc(state.config.stickName || '')}" placeholder="z. B. Finns Toolkit" /></label>
          <label class="field">Tresor Auto-Sperre (Minuten)<input type="number" id="cfgAutoLock" min="1" max="120" value="${state.config.vaultAutoLockMin || 10}" /></label>
        </div>
        <div class="row">
          <button class="btn btn-primary btn-sm" id="cfgSaveGen">Speichern</button>
          <button class="btn btn-sm" id="cfgThemeBtn">Design wechseln (Hell/Dunkel)</button>
        </div>
      </div>
    `;

    $('#updCheckBtn', root).addEventListener('click', async () => {
      toast('Suche nach Updates …');
      const res = await api('/api/update/check', { method: 'POST' });
      state.updateInfo = res.info; state.updateApply = res.apply; state.bannerDismissed = false;
      renderSettings(root);
      if (res.info?.available) toast(`Update v${res.info.latestVersion} verfügbar!`, 'ok');
      else if (res.info?.error) toast(res.info.error, 'err');
      else toast('UsefulUSB ist aktuell ✓', 'ok');
    });
    const applyBtn = $('#updApplyBtn', root);
    if (applyBtn) applyBtn.addEventListener('click', () => startUpdateApply(root));
    $('#cfgAutoCheck', root).addEventListener('change', async e => {
      state.config = await api('/api/config', { method: 'POST', body: JSON.stringify({ autoUpdateCheck: e.target.checked }) });
      toast('Gespeichert', 'ok');
    });
    $('#cfgAutoInstall', root).addEventListener('change', async e => {
      state.config = await api('/api/config', { method: 'POST', body: JSON.stringify({ autoUpdateInstall: e.target.checked }) });
      toast('Gespeichert', 'ok');
    });
    $('#cfgSaveUpd', root).addEventListener('click', async () => {
      state.config = await api('/api/config', { method: 'POST', body: JSON.stringify({
        updateRepo: $('#cfgRepo', root).value.trim(),
        customUpdateURL: $('#cfgCustomURL', root).value.trim(),
      }) });
      toast('Update-Einstellungen gespeichert!', 'ok');
    });
    $('#updLocalBtn', root).addEventListener('click', async () => {
      const f = $('#updLocalFile', root).files[0];
      if (!f) return toast('Bitte eine UsefulUSB.exe wählen', 'err');
      const fd = new FormData(); fd.append('file', f);
      try {
        await api('/api/update/upload', { method: 'POST', body: fd });
        toast('Offline-Update gestartet / bereitgestellt!', 'ok');
        renderSettings(root);
      } catch (e) { toast(e.message, 'err'); }
    });
    $('#cfgSaveGen', root).addEventListener('click', async () => {
      state.config = await api('/api/config', { method: 'POST', body: JSON.stringify({
        stickName: $('#cfgStickName', root).value.trim(),
        vaultAutoLockMin: Number($('#cfgAutoLock', root).value) || 10,
      }) });
      toast('Einstellungen gespeichert!', 'ok');
    });
    $('#cfgThemeBtn', root).addEventListener('click', toggleTheme);
  }

  async function startUpdateApply(settingsRoot) {
    try {
      await api('/api/update/apply', { method: 'POST' });
      toast('Update-Download gestartet …', 'ok');
      if (state.updPollTimer) clearInterval(state.updPollTimer);
      state.updPollTimer = setInterval(async () => {
        const u = await api('/api/update/status');
        state.updateApply = u.apply;
        if (state.view === 'settings' && settingsRoot) renderSettings(settingsRoot);
        if (u.apply?.status === 'error' || u.apply?.status === 'ready' || u.apply?.status === 'restarting') {
          clearInterval(state.updPollTimer); state.updPollTimer = null;
          if (u.apply.status === 'error') toast('Update-Fehler: ' + u.apply.error, 'err');
          else toast(u.apply.message, 'ok');
        }
      }, 800);
    } catch (e) { toast(e.message, 'err'); }
  }

  async function toggleTheme() {
    const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    applyTheme(next);
    state.config = await api('/api/config', { method: 'POST', body: JSON.stringify({ theme: next }) });
  }

  /* ---- COMMAND PALETTE (Strg+K) ---- */
  function openCmd() {
    $('#cmdBackdrop').classList.remove('hidden');
    const inp = $('#cmdInput');
    inp.value = '';
    drawCmd('');
    setTimeout(() => inp.focus(), 10);
  }
  function closeCmd() { $('#cmdBackdrop').classList.add('hidden'); }
  function drawCmd(q) {
    q = q.toLowerCase();
    const items = [
      ...TOOLS.map(t => ({ icon: t.icon, title: t.title, sub: t.desc, action: () => navigate(t.id) })),
      ...state.apps.filter(a => a.installed).map(a => ({
        icon: a.icon || '📦', title: a.name + ' starten', sub: 'Portable App',
        action: () => api('/api/apps/launch', { method: 'POST', body: JSON.stringify({ id: a.id }) }).then(() => toast('Gestartet!', 'ok')).catch(e => toast(e.message, 'err')),
      })),
    ].filter(it => (it.title + ' ' + it.sub).toLowerCase().includes(q));
    $('#cmdList').innerHTML = items.map((it, i) => `
      <button class="cmd-item" data-i="${i}"><span>${esc(it.icon)}</span><b>${esc(it.title)}</b><small>${esc(it.sub)}</small></button>
    `).join('') || `<div class="muted" style="padding:14px">Keine Treffer</div>`;
    $$('.cmd-item', $('#cmdList')).forEach(b => b.addEventListener('click', () => {
      closeCmd(); items[Number(b.dataset.i)].action();
    }));
  }

  /* ---- INIT ---- */
  $$('#sidebarNav .nav-item').forEach(b => b.addEventListener('click', () => navigate(b.dataset.view)));
  $('#themeToggle').addEventListener('click', toggleTheme);
  $('#vaultPill').addEventListener('click', () => navigate('vault'));
  $('#updatePill').addEventListener('click', () => navigate('settings'));
  $('#bannerDetailsBtn').addEventListener('click', () => navigate('settings'));
  $('#bannerInstallBtn').addEventListener('click', () => { navigate('settings'); startUpdateApply($('#viewRoot')); });
  $('#bannerDismissBtn').addEventListener('click', () => { state.bannerDismissed = true; renderUpdateUI(); });
  $('#cmdTrigger').addEventListener('click', openCmd);
  $('#cmdBackdrop').addEventListener('click', e => { if (e.target.id === 'cmdBackdrop') closeCmd(); });
  $('#cmdInput').addEventListener('input', e => drawCmd(e.target.value));
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmd(); }
    if (e.key === 'Escape') closeCmd();
  });

  // Heartbeat keep-alive + background update status pickup
  setInterval(async () => {
    try {
      await api('/api/heartbeat', { method: 'POST' });
      const u = await api('/api/update/status');
      if (u.info && (!state.updateInfo || u.info.checkedAt !== state.updateInfo.checkedAt)) {
        state.updateInfo = u.info;
        renderUpdateUI();
      }
    } catch {}
  }, 10000);

  navigate('dashboard');
})();
