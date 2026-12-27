# UsefulUSB

**UsefulUSB** ist ein modernes, 100 % portables All-in-One-Desktop-Toolkit für Windows-USB-Sticks — komplett ohne Installation, ohne Admin-Rechte und ohne Spuren auf fremden PCs.

## Empfohlen: Desktop Edition (`v1.2.0`) — Smart-App-Control-kompatibel!
Statt einer unsignierten `.exe` läuft **UsefulUSB Desktop** (`UsefulUSB_Desktop_v1.2.0_Windows.zip`) auf der **offiziell von der OpenJS Foundation digital signierten `node.exe` (v22.24.0 LTS)**.
- **Echtes Desktop-Programm** mit rahmenlosem App-Fenster (Edge `--app`), eigenem Backend und vollem Zugriff auf alle Windows-Funktionen.
- **100 % Smart-App-Control-sicher** — keine unsignierte `.exe` im Paket!
- **Smarter Self-Updater**: Lädt bei neuen Releases nur `UsefulUSB_AppBundle.zip` (~100 KB), prüft die `SHA-256`-Prüfsumme, tauscht `app/` atomar aus und startet neu — die signierte `runtime/node.exe` bleibt unberührt.

### Schnellstart
1. `UsefulUSB_Desktop_v1.2.0_Windows.zip` entpacken.
2. `UsefulUSB_Installer.bat` starten -> USB-Stick wählen -> optional Portable Apps vorinstallieren -> **„UsefulUSB jetzt starten“**.

## Alle Editionen im Release
- **`UsefulUSB_Desktop_v1.2.0_Windows.zip`** *(empfohlen)* — Echtes Desktop-Programm mit signierter OpenJS-Runtime + grafischem USB-Installer.
- **`UsefulUSB_AppBundle.zip`** — Kleines App-Paket für den automatischen Self-Updater.
- **`UsefulUSB.html` / `UsefulUSB_v1.2.0_SmartAppControl_Windows.zip`** — Ultraleichte Einzeldatei (171 KB) für unterwegs.
- **`UsefulUSB.exe` / `UsefulUSB-Installer.exe`** — Optionale native Go-Binaries für PCs ohne Smart App Control.

## Selbst bauen (Go 1.24+ & Node 22+)
```bash
bash scripts/build.sh 1.2.0
```
