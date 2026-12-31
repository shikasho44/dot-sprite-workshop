@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem PowerShell 7 passes on a module path that Windows PowerShell cannot use.
set "PSModulePath="
cd /d "%~dp0" || goto extract
if not exist "setup\messages.ps1" goto extract
if exist "Local-Settings.cmd" call "Local-Settings.cmd"
if not defined SPRITE_VENV set "SPRITE_VENV=%LOCALAPPDATA%\DotSpriteWorkshop\venv-v1"
if not defined SPRITE_DATA set "SPRITE_DATA=%CD%\data"
if defined SPRITE_PYTHON goto start
if not exist "%SPRITE_VENV%\Scripts\python.exe" goto setup
if not exist "%SPRITE_DATA%\.base-ready" goto setup
"%SPRITE_VENV%\Scripts\python.exe" -I -B -c "import sys" >nul 2>nul
if errorlevel 1 goto setup
set "SPRITE_PYTHON=%SPRITE_VENV%\Scripts\python.exe"
:start
"%SPRITE_PYTHON%" -X utf8 app.py --open
set "result=%ERRORLEVEL%"
if not "%result%"=="0" pause
exit /b %result%
:setup
if not exist "setup\prompt.ps1" goto extract
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\setup\prompt.ps1"
if errorlevel 1 exit /b 1
endlocal
"%~dp0Setup.cmd"
:extract
powershell.exe -NoProfile -Command "if ((Get-UICulture).TwoLetterISOLanguageName -ne 'ja') { Write-Host 'Use Extract All on the ZIP before opening Setup.cmd.' } else { Write-Host ([regex]::Unescape('ZIP\u3092\u300c\u3059\u3079\u3066\u5c55\u958b\u300d\u3057\u3066\u304b\u3089 Setup.cmd \u3092\u958b\u3044\u3066\u304f\u3060\u3055\u3044\u3002')) }"
pause
exit /b 1
