@echo off
chcp 65001 >nul
title UsefulUSB - PC-Diagnose
if not exist "%~dp0UsefulUSB_Data" mkdir "%~dp0UsefulUSB_Data"
set "OUT=%~dp0UsefulUSB_Data\pc_diagnose.txt"
echo Erstelle PC-Diagnose (nur Windows-Bordmittel, keine Admin-Rechte) ...
(
  echo === SYSTEMINFO ===
  systeminfo
  echo.
  echo === AUTOSTART_HKCU ===
  reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" 2>nul
  echo.
  echo === AUTOSTART_HKLM ===
  reg query "HKLM\Software\Microsoft\Windows\CurrentVersion\Run" 2>nul
  echo.
  echo === PROZESSE ===
  tasklist /FO CSV /NH
  echo.
  echo === PORTS ===
  netstat -ano
  echo.
  echo === WLAN_INTERFACE ===
  netsh wlan show interfaces 2>nul
  echo.
  echo === WLAN_PROFILES ===
  netsh wlan show profiles 2>nul
) > "%OUT%"
echo.
echo Fertig! Gespeichert unter: %OUT%
echo Oeffne UsefulUSB.html -> "System-Info ^& Diagnose" und lade diese Datei!
pause
