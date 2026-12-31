@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem PowerShell 7 passes on a module path that Windows PowerShell cannot use.
set "PSModulePath="
cd /d "%~dp0" || exit /b 1
if exist "Local-Settings.cmd" call "Local-Settings.cmd"
if not defined SPRITE_VENV set "SPRITE_VENV=%LOCALAPPDATA%\DotSpriteWorkshop\venv-v1"
if not exist "%SPRITE_VENV%\Scripts\python.exe" (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ". .\setup\messages.ps1; Write-Host (Get-WorkshopText 'nvidiaFirst')"
  pause
  exit /b 1
)
"%SPRITE_VENV%\Scripts\python.exe" -X utf8 setup_models.py --image-edit
if errorlevel 1 (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ". .\setup\messages.ps1; Write-Host (Get-WorkshopText 'editStopped')"
  pause
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ". .\setup\messages.ps1; Write-Host (Get-WorkshopText 'editReady')"
pause
