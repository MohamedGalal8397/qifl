@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0desktop\create-shortcut.ps1"
if errorlevel 1 echo Could not create the desktop shortcut. Starting Daftar anyway.
if exist "release\daftar-v1.2\Daftar-win32-x64\Daftar.exe" (
 start "" "release\daftar-v1.2\Daftar-win32-x64\Daftar.exe"
 exit /b
)
if not exist "node_modules\electron\dist\electron.exe" (
 echo Run npm install in this directory first.
 pause
 exit /b 1
)
start "" "node_modules\electron\dist\electron.exe" .
