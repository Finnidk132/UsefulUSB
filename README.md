# UsefulUSB

**UsefulUSB** ist ein modernes, 100 % portables All-in-One-Toolkit für Windows-USB-Sticks — komplett ohne Installation, ohne Admin-Rechte und ohne Spuren auf fremden PCs.

## Empfohlen: Smart-App-Control-kompatible Zero-EXE Edition (`v1.1.0`)
Windows 11 **Smart App Control** blockiert unsignierte `.exe`-Dateien. Deshalb enthält UsefulUSB jetzt die vollwertige **Zero-EXE Edition** (`UsefulUSB.html` + Windows-Bordmittel-Skripte):
- **Kein Smart-App-Control-Block** — keine unsignierte `.exe`, Smart App Control kann eingeschaltet bleiben!
- **100 % offline auch auf `file://`** — enthält eine eigene reine JavaScript-Kryptografie-Engine (MD5, SHA-1, SHA-256, SHA-512, PBKDF2-HMAC-SHA256, AES-256-GCM **bit-kompatibel** mit Go `UUSBENC1`) und einen reinen JS-QR-Code-Generator (SVG/PNG).
- **Mitgelieferte Windows-Bordmittel-Skripte**: `USB_Stick_Einrichten.bat`, `Start_App_Fenster.bat` (Edge App-Mode InPrivate), `PC_Diagnose.bat`, `Temp_Cleaner.bat`.
- **Auto-Updater** über die GitHub Releases CORS API (`Finnidk132/UsefulUSB`).

### Enthaltene Tools
- Passwort-Generator & deutsche Passphrasen + Stärke-Prüfer
- AES-256-GCM Datei-Verschlüsselung (`.uusbenc`) & Passwort-Tresor (`vault.uusb`)
- Duplikate-Finder (SHA-256) & Speicherplatz-Analyse
- Offline QR-Code-Generator (Text/URL & WLAN, PNG/SVG)
- Notizblock mit Checklisten & Stick-Export/Import
- Hash-, Einheiten-, JSON-, Base64- & URL-Rechner
- Portable-App-Manager (13 offizielle Tools + `PortableApps_Laden.bat` Generator)
- System-Info & `PC_Diagnose.bat`-Import, DNS-over-HTTPS Lookup
- Color-Picker, Pomodoro-Timer & Mini-Spiele (Snake, 2048, Minesweeper)

## Optional: Native Windows-`.exe`-Edition
Für Windows-PCs ohne Smart App Control stehen `UsefulUSB.exe` und `UsefulUSB-Installer.exe` weiterhin in jedem GitHub Release bereit.

## Selbst bauen (Go 1.24+)
```bash
bash scripts/build.sh 1.1.0
```
