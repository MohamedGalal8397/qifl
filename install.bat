@echo off
rem Qifl installer for Windows. Double-click it.
rem 1. Uses an installer (*-setup.exe) placed next to this file, if there is one.
rem 2. Otherwise downloads the latest installer from GitHub Releases.
rem 3. Otherwise builds Qifl from this folder's source (needs Node.js, Rust and the
rem    Visual Studio C++ Build Tools; it offers to install the missing ones with winget).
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

rem ---- 1. An installer next to this file
for %%F in ("%~dp0*-setup.exe") do set "SETUP=%%~fF"
if defined SETUP (
  echo Found an installer next to this file.
  goto run
)

rem ---- 2. The latest release on GitHub
echo Looking for the latest release on GitHub...
if exist "%PICK%" del "%PICK%"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol='Tls12';" ^
  "try { $r = Invoke-RestMethod -Headers @{'User-Agent'='qifl-installer'} 'https://api.github.com/repos/%REPO%/releases/latest' }" ^
  "catch { exit 2 }" ^
  "$a = $r.assets | Where-Object { $_.name -like '*setup.exe' } | Select-Object -First 1;" ^
  "if (-not $a) { exit 2 };" ^
  "$out = Join-Path $env:TEMP $a.name;" ^
  "Write-Host ('Downloading ' + $a.name + ' (' + [math]::Round($a.size/1MB,1) + ' MB)...');" ^
  "Invoke-WebRequest -UseBasicParsing $a.browser_download_url -OutFile $out;" ^
  "Set-Content -Path '%PICK%' -Value $out -Encoding ascii"
if exist "%PICK%" (
  set /p SETUP=<"%PICK%"
  del "%PICK%"
)
if defined SETUP goto run
echo No release to download. Qifl will be built from source instead.
echo.

rem ---- 3. Build from source
if not exist "%~dp0package.json" (
  echo This folder has no source code. Download the whole project:
  echo   https://github.com/%REPO%  ^(Code - Download ZIP^), unzip it, and run install.bat there.
  goto fail
)

set "MISSING="
where node >nul 2>&1 || set "MISSING=%MISSING% node"
where cargo >nul 2>&1 || set "MISSING=%MISSING% rust"
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
set "HASVC="
if exist "%VSWHERE%" for /f "usebackq delims=" %%P in (`"%VSWHERE%" -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "HASVC=1"
if not defined HASVC set "MISSING=%MISSING% msvc"

if defined MISSING (
  echo Building needs tools that aren't installed:%MISSING%
  echo   node = Node.js, rust = Rust, msvc = Visual Studio C++ Build Tools ^(a few GB^)
  where winget >nul 2>&1 || (
    echo winget isn't available. Install them by hand, then run install.bat again:
    echo   https://nodejs.org   https://rustup.rs   https://visualstudio.microsoft.com/visual-cpp-build-tools/
    goto fail
  )
  choice /c YN /m "Install them now with winget"
  if errorlevel 2 goto fail
  echo %MISSING% | find "node" >nul && winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
  echo %MISSING% | find "rust" >nul && winget install -e --id Rustlang.Rustup --accept-package-agreements --accept-source-agreements
  echo %MISSING% | find "msvc" >nul && winget install -e --id Microsoft.VisualStudio.2022.BuildTools --accept-package-agreements --accept-source-agreements --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
  echo.
  echo Tools installed. Close this window and run install.bat again, so Windows picks them up.
  goto done
)

echo Installing the build's packages...
call npm ci || goto fail
echo Building Qifl. The first build takes several minutes...
call npx tauri build || goto fail
for %%F in ("%~dp0src-tauri\target\release\bundle\nsis\*-setup.exe") do set "SETUP=%%~fF"
if not defined SETUP (
  echo The build finished but no installer was found.
  goto fail
)

:run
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
