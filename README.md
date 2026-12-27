# UsefulUSB

**UsefulUSB** ist ein modernes, 100 % portables All-in-One-Toolkit für Windows-USB-Sticks — komplett ohne Installation, ohne Admin-Rechte (`asInvoker`) und ohne Spuren auf fremden PCs.

## Features
- **USB Setup-Installer (`UsefulUSB-Installer.exe`)**: Grafischer 4-Schritt-Assistent mit automatischer USB-Stick-Erkennung, Stick-Icon/`autorun.inf`, Auto-Update-Setup und optionalem Vorab-Download von Portable Apps.
- **Eingebaute Offline-Tools**: System-Info (+ Export), Passwort-Generator & Stärke-Prüfer, AES-256-GCM Datei-Verschlüsselung, 3-Pass SHA-256 Duplikate-Finder, reiner Go QR-Code-Generator (Text & WLAN, SVG/PNG), Notizblock, Hash-/Einheiten-/JSON-/Base64-Rechner.
- **PC-Wartung & Netzwerk**: Speicherplatz-Analyse, sicherer Temp-Cleaner, Autostart-Manager (`HKCU`/Startup ohne Admin), Prozess- & Port-Monitor, Ping, DNS-Lookup, TCP-Port-Scanner, WLAN-Infos.
- **Portable-App-Manager**: Kuratierter Katalog offizieller Windows-Tools (Notepad++, Everything, 7zr, Rufus, Process Explorer, Autoruns, TCPView, PuTTY, LocalSend, ShareX, KeePassXC, BleachBit, Fastfetch) + Einbindung eigener `.exe`-Dateien.
- **Passwort- & Datei-Tresor**: Mit Master-Passwort geschützter AES-256-GCM Tresor (PBKDF2-SHA256, 200.000 Iterationen) mit Auto-Lock-Timer.
- **Extras & Spaß**: Screen-Color-Picker, Pomodoro-Fokus-Timer sowie Offline Mini-Spiele (**Snake**, **2048**, **Minesweeper**) mit lokalem Highscore auf dem Stick.
- **Auto-Updater**: Prüft automatisch GitHub Releases (`Finnidk132/UsefulUSB`), zeigt ein Update-Banner mit Release Notes, prüft die `SHA-256` Prüfsumme aus `checksums.txt`, tauscht `UsefulUSB.exe` atomar aus und startet automatisch neu.

## Selbst bauen (Go 1.24+)
```bash
bash scripts/build.sh 1.0.0
```
Erzeugt im Ordner `dist/`:
- `UsefulUSB.exe` (Windows x64 GUI)
- `UsefulUSB-Installer.exe` (Windows x64 GUI mit eingebetteter App)
- `UsefulUSB_v1.0.0_Windows.zip`
- `checksums.txt`
- `catalog.json`

## Automatische Releases
Jedes Git-Tag im Format `v*` (z. B. `git tag v1.1.0 && git push origin v1.1.0`) startet den GitHub Actions Workflow `.github/workflows/release.yml`, baut alle Windows-Dateien und veröffentlicht automatisch ein neues GitHub Release — das von allen bestehenden UsefulUSB-Sticks direkt erkannt wird.
