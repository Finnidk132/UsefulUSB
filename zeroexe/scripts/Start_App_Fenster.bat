@echo off
chcp 65001 >nul
set "HTML=%~dp0UsefulUSB.html"
if not exist "%HTML%" (
  echo UsefulUSB.html wurde im aktuellen Ordner nicht gefunden!
  pause
  exit /b 1
)
set "URL=file:///%HTML:\=/%"
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if exist "%EDGE%" (
  start "" "%EDGE%" --app="%URL%" --window-size=1280,820 --inprivate --no-first-run
  exit /b 0
)
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if exist "%CHROME%" (
  start "" "%CHROME%" --app="%URL%" --window-size=1280,820 --incognito --no-first-run
  exit /b 0
)
start "" "%HTML%"
exit /b 0
