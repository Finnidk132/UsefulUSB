@echo off
chcp 65001 >nul
title UsefulUSB - Temp-Cleaner
echo ============================================================
echo   UsefulUSB - Sicherer Benutzer-Temp-Cleaner
echo   Ordner: %TEMP%
echo   (Keine Admin-Rechte, gesperrte Dateien werden uebersprungen)
echo ============================================================
echo.
powershell -NoProfile -Command "$s = (Get-ChildItem -LiteralPath $env:TEMP -Recurse -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum); 'Gefunden: {0} Dateien ({1:N1} MB)' -f $s.Count, ($s.Sum/1MB)" 2>nul
echo.
set /p OK=Temporare Dateien wirklich loeschen? (J/N): 
if /I not "%OK%"=="J" (
  echo Abgebrochen.
  pause
  exit /b 0
)
del /f /s /q "%TEMP%\*" 2>nul
for /d %%D in ("%TEMP%\*") do rd /s /q "%%D" 2>nul
echo.
echo Fertig! Der Benutzer-Temp-Ordner wurde bereinigt.
pause
