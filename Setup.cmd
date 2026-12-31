@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem PowerShell 7 passes on a module path that Windows PowerShell cannot use.
set "PSModulePath="
cd /d "%~dp0" || goto extract
if not exist "setup\messages.ps1" goto extract
if exist "Local-Settings.cmd" call "Local-Settings.cmd"
if not exist "setup\install.ps1" goto extract
if not exist "setup\get-python.ps1" goto extract
set "SPRITE_SETUP_MODE=%~1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\setup\install.ps1"
set "result=%ERRORLEVEL%"
if not "%~1"=="" exit /b %result%
if "%result%"=="10" goto launch
if not "%result%"=="0" pause
exit /b %result%
:launch
endlocal
"%~dp0Start.cmd"
:extract
powershell.exe -NoProfile -Command "if ((Get-UICulture).TwoLetterISOLanguageName -ne 'ja') { Write-Host 'Use Extract All on the ZIP before opening Setup.cmd.' } else { Write-Host ([regex]::Unescape('ZIP\u3092\u300c\u3059\u3079\u3066\u5c55\u958b\u300d\u3057\u3066\u304b\u3089 Setup.cmd \u3092\u958b\u3044\u3066\u304f\u3060\u3055\u3044\u3002')) }"
if "%~1"=="" pause
exit /b 1
