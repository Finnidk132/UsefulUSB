# UsefulUSB

**UsefulUSB** ist ein modernes, 100 % portables All-in-One-Desktop-Toolkit für Windows-USB-Sticks — komplett ohne Installation, ohne Admin-Rechte und ohne Spuren auf fremden PCs.

## Empfohlen: Desktop Edition (`v1.2.2`) — Smart-App-Control-kompatibel & `.bat`-frei!
Statt einer unsignierten `.exe` läuft **UsefulUSB Desktop** (`UsefulUSB_Desktop_v1.2.2_Windows.zip`) auf der **offiziell von der OpenJS Foundation digital signierten `node.exe` (v22.24.0 LTS)**.
- **Echtes Desktop-Programm** mit rahmenlosem App-Fenster (Edge `--app`), eigenem Backend und vollem Zugriff auf alle Windows-Funktionen.
- **100 % Smart-App-Control-sicher** — keine unsignierte `.exe` im Paket!
- **`.bat`-freie Verknüpfung (`UsefulUSB.lnk`)**: Startet `runtime\node.exe app\server.mjs` direkt über `cmd.exe`, unabhängig vom USB-Laufwerksbuchstaben (`D:`, `E:`, `F:`, …).
- **Smarter Self-Updater**: Lädt bei neuen Releases nur `UsefulUSB_AppBundle.zip` (~81 KB), prüft die `SHA-256`-Prüfsumme, tauscht `app/` atomar aus und startet neu — die signierte `runtime/node.exe` bleibt unberührt.

### Schnellstart (ohne `.bat`-Blockade durch Mark-of-the-Web)
1. `UsefulUSB_Desktop_v1.2.2_Windows.zip` entpacken *(Tipp: vorher Rechtsklick → Eigenschaften → „Zulassen“ anhaken)*.
2. Im entpackten Ordner oben in die Adressleiste `cmd` tippen und **Enter** drücken.
3. Ausführen:
   ```bat
   runtime\node.exe app\installer.mjs
   ```
4. USB-Stick wählen → optional Portable Apps vorinstallieren → **„UsefulUSB jetzt starten“**.
5. Künftig einfach per Doppelklick auf **`UsefulUSB.lnk`** direkt vom USB-Stick starten!

## Alle Editionen im Release
- **`UsefulUSB_Desktop_v1.2.2_Windows.zip`** *(empfohlen)* — Echtes Desktop-Programm mit signierter OpenJS-Runtime + grafischem USB-Installer.
- **`UsefulUSB_AppBundle.zip`** — Kleines App-Paket für den automatischen Self-Updater.
- **`UsefulUSB.html` / `UsefulUSB_v1.2.2_SmartAppControl_Windows.zip`** — Ultraleichte Einzeldatei (171 KB) für unterwegs.
- **`UsefulUSB.exe` / `UsefulUSB-Installer.exe`** — Optionale native Go-Binaries für PCs ohne Smart App Control.

## Selbst bauen (Go 1.24+ & Node 22+)
```bash
bash scripts/build.sh 1.2.2
```
