@echo off
rem ============================================================================================
rem  J.A.R.V.I.S. one-click installer. Download just this file, double-click it, and it:
rem    1. downloads the latest Jarvis from GitHub into Documents\JARVIS
rem    2. runs setup.bat (installs Python if needed, then everything Jarvis uses, then asks for your API key)
rem  Running it again later updates Jarvis and keeps your settings (.env) and data folder untouched.
rem ============================================================================================
setlocal
set "REPO=fivestar488/Jarvis-personal-Assistant"
set "TARGET=%USERPROFILE%\Documents\JARVIS"
set "TMPZIP=%TEMP%\jarvis-latest.zip"
set "TMPDIR=%TEMP%\jarvis-latest"

echo.
echo  Installing J.A.R.V.I.S. into %TARGET%
echo.
echo  Downloading the latest version...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol='Tls12';" ^
  "$h=@{'User-Agent'='JARVIS-installer'};" ^
  "try { $r=Invoke-RestMethod -Headers $h https://api.github.com/repos/%REPO%/releases/latest; $u=$r.zipball_url } catch { $u='https://github.com/%REPO%/archive/refs/heads/main.zip' };" ^
  "Invoke-WebRequest -Headers $h $u -OutFile '%TMPZIP%';" ^
  "if (Test-Path '%TMPDIR%') { Remove-Item -Recurse -Force '%TMPDIR%' };" ^
  "Expand-Archive '%TMPZIP%' '%TMPDIR%' -Force"
if errorlevel 1 (
  echo.
  echo  Couldn't download Jarvis. Check the internet connection and try again.
  pause
  exit /b 1
)

rem The zip holds one folder (named after the version): copy its contents over, never touching .env or data
for /d %%D in ("%TMPDIR%\*") do set "SRC=%%D"
if not exist "%TARGET%" mkdir "%TARGET%"
robocopy "%SRC%" "%TARGET%" /E /NFL /NDL /NJH /NJS /NP /XD data .git /XF .env >nul
if errorlevel 8 (
  echo  Couldn't copy the files into %TARGET%.
  pause
  exit /b 1
)
del "%TMPZIP%" >nul 2>&1
rmdir /s /q "%TMPDIR%" >nul 2>&1

echo  Downloaded. Now setting everything up...
echo.
cd /d "%TARGET%"
call setup.bat
endlocal
