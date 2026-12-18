@echo off
rem Qifl installer for Windows. Double-click it.
rem In the project folder: builds Qifl from this folder's code and runs the new installer.
rem   It needs Node.js, Rust and the Visual Studio C++ Build Tools. When one is missing it
rem   offers to install them with winget, or to download the latest installer from GitHub.
rem On its own (no code next to it): downloads the latest installer from GitHub Releases.
rem Your vault is never touched: the installer only replaces the program files.
setlocal EnableExtensions
title Qifl installer
cd /d "%~dp0"
set "REPO=MohamedGalal8397/qifl"
set "SETUP="
set "PICK=%TEMP%\qifl-setup-path.txt"

echo.
echo   Qifl - install
echo   ==============
echo.

if not exist "%~dp0package.json" goto download

rem ---- Build from this folder's code
set "MISSING="
where node >nul 2>&1 || set "MISSING=%MISSING% node"
where cargo >nul 2>&1 || set "MISSING=%MISSING% rust"
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
set "HASVC="
if exist "%VSWHERE%" for /f "usebackq delims=" %%P in (`"%VSWHERE%" -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "HASVC=1"
if not defined HASVC set "MISSING=%MISSING% msvc"
if defined MISSING goto tools

echo Building Qifl from this folder. The first build takes several minutes...
echo.
if not exist "%~dp0node_modules\@tauri-apps\cli" (
  call npm ci || goto fail
)
call npx tauri build || goto fail
for %%F in ("%~dp0src-tauri\target\release\bundle\nsis\*-setup.exe") do set "SETUP=%%~fF"
if defined SETUP goto run
echo The build finished but no installer was found.
goto fail

:tools
echo Building needs tools that aren't installed:%MISSING%
echo   node = Node.js, rust = Rust, msvc = Visual Studio C++ Build Tools ^(a few GB^)
echo.
echo   I = install them with winget, then run install.bat again
echo   D = download the ready installer from GitHub instead ^(no build^)
echo   C = cancel
choice /c IDC /n /m "Your choice [I/D/C]: "
if errorlevel 3 goto fail
if errorlevel 2 goto download
where winget >nul 2>&1 || (
  echo winget isn't available. Install them by hand, then run install.bat again:
  echo   https://nodejs.org   https://rustup.rs   https://visualstudio.microsoft.com/visual-cpp-build-tools/
  goto fail
)
echo %MISSING% | find "node" >nul && winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
echo %MISSING% | find "rust" >nul && winget install -e --id Rustlang.Rustup --accept-package-agreements --accept-source-agreements
echo %MISSING% | find "msvc" >nul && winget install -e --id Microsoft.VisualStudio.2022.BuildTools --accept-package-agreements --accept-source-agreements --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
echo.
echo Tools installed. Close this window and run install.bat again, so Windows picks them up.
goto done

rem ---- Download the latest release from GitHub
:download
echo Downloading the latest installer from GitHub...
if exist "%PICK%" del "%PICK%"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol='Tls12';" ^
  "try { $r = Invoke-RestMethod -Headers @{'User-Agent'='qifl-installer'} 'https://api.github.com/repos/%REPO%/releases/latest' }" ^
  "catch { exit 2 }" ^
  "$a = $r.assets | Where-Object { $_.name -like '*setup.exe' } | Select-Object -First 1;" ^
  "if (-not $a) { exit 2 };" ^
  "$out = Join-Path $env:TEMP $a.name;" ^
  "Write-Host ($a.name + ' (' + [math]::Round($a.size/1MB,1) + ' MB)');" ^
  "Invoke-WebRequest -UseBasicParsing $a.browser_download_url -OutFile $out;" ^
  "Set-Content -Path '%PICK%' -Value $out -Encoding ascii"
if exist "%PICK%" (
  set /p SETUP=<"%PICK%"
  del "%PICK%"
)
if defined SETUP goto run
echo Couldn't download it. Check the internet connection, or get it by hand:
echo   https://github.com/%REPO%/releases
goto fail

:run
echo.
echo Starting the installer: %SETUP%
echo If Qifl is open, close it first. Your vault stays as it is.
start "" /wait "%SETUP%"
echo.
echo Done. Open Qifl from the Start menu.
goto done

:fail
echo.
echo Qifl wasn't installed.
:done
echo.
pause
endlocal
