@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title UsefulUSB - USB-Stick Setup-Assistent (Smart App Control sicher)
echo ============================================================
echo   UsefulUSB v1.1.0 - USB-Stick Setup-Assistent
echo   100%% Smart App Control kompatibel (keine unsignierte .exe)
echo ============================================================
echo.
echo Erkannte USB-Sticks / Laufwerke:
echo ------------------------------------------------------------
powershell -NoProfile -Command "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=2' -ErrorAction SilentlyContinue | ForEach-Object { '{0,-4} {1,-20} {2,6:N1} GB frei / {3,6:N1} GB' -f $_.DeviceID, ($_.VolumeName), ($_.FreeSpace/1GB), ($_.Size/1GB) }" 2>nul
if errorlevel 1 (
  wmic logicaldisk where drivetype=2 get deviceid,volumename,freespace,size 2>nul
)
echo ------------------------------------------------------------
echo.
set /p DRIVE=Gib den Laufwerksbuchstaben deines USB-Sticks ein (z.B. E:): 
if "%DRIVE%"=="" goto :cancel
set "DRIVE=%DRIVE:~0,1%:"
if not exist "%DRIVE%\" (
  echo.
  echo FEHLER: Laufwerk %DRIVE%\ wurde nicht gefunden!
  pause
  exit /b 1
)
set /p STICKNAME=Optionaler Name fuer den Stick [UsefulUSB Stick]: 
if "%STICKNAME%"=="" set "STICKNAME=UsefulUSB Stick"

echo.
set "TARGET=%DRIVE%\UsefulUSB"
echo Richte UsefulUSB ein in: %TARGET%
mkdir "%TARGET%\UsefulUSB_Data" 2>nul
mkdir "%TARGET%\PortableApps" 2>nul
mkdir "%TARGET%\Vault" 2>nul

for %%F in (UsefulUSB.html Start_App_Fenster.bat PC_Diagnose.bat Temp_Cleaner.bat icon.ico LIESMICH.txt) do (
  if exist "%~dp0%%F" copy /Y "%~dp0%%F" "%TARGET%\" >nul
)

if exist "%~dp0icon.ico" (
  copy /Y "%~dp0icon.ico" "%DRIVE%\icon.ico" >nul
  (
    echo [autorun]
    echo icon=icon.ico
    echo label=%STICKNAME%
  ) > "%DRIVE%\autorun.inf"
)

echo.
echo ============================================================
echo   FERTIG! UsefulUSB ist auf %TARGET% einsatzbereit.
echo   Starte jederzeit per Doppelklick auf UsefulUSB.html
echo   oder Start_App_Fenster.bat!
echo ============================================================
echo.
if exist "%TARGET%\Start_App_Fenster.bat" (
  call "%TARGET%\Start_App_Fenster.bat"
) else (
  start "" "%TARGET%\UsefulUSB.html"
)
pause
exit /b 0

:cancel
echo Abgebrochen.
pause
exit /b 0
