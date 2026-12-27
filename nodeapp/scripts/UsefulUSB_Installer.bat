@echo off
chcp 65001 >nul
start "" /min "%~dp0runtime\node.exe" "%~dp0app\installer.mjs"
