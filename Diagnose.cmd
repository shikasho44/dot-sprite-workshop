@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem PowerShell 7 passes on a module path that Windows PowerShell cannot use.
set "PSModulePath="
cd /d "%~dp0"
chcp 65001 >nul
if exist "Local-Settings.cmd" call "Local-Settings.cmd"
if not defined SPRITE_VENV set "SPRITE_VENV=%LOCALAPPDATA%\DotSpriteWorkshop\venv-v1"
if not defined SPRITE_PYTHON goto try_venv
if exist "%SPRITE_PYTHON%" (
  "%SPRITE_PYTHON%" -c "import sys" >nul 2>nul
  if not errorlevel 1 goto use_python
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ". .\setup\messages.ps1; Write-Host (Get-WorkshopText 'pythonConfigured')"
:try_venv
set "SPRITE_PYTHON=%SPRITE_VENV%\Scripts\python.exe"
if exist "%SPRITE_PYTHON%" (
  "%SPRITE_PYTHON%" -c "import sys" >nul 2>nul
  if not errorlevel 1 goto use_python
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ". .\setup\messages.ps1; Write-Host (Get-WorkshopText 'pythonVenv')"
)
set "SPRITE_PYTHON=%LOCALAPPDATA%\DotSpriteWorkshop\python-3.12.10\tools\python.exe"
if exist "%SPRITE_PYTHON%" (
  "%SPRITE_PYTHON%" -c "import sys" >nul 2>nul
  if not errorlevel 1 goto use_python
)
py -3.12 -c "import sys" >nul 2>nul
if not errorlevel 1 goto use_launcher
py -3 -c "import sys; assert sys.version_info >= (3, 11)" >nul 2>nul
if not errorlevel 1 goto use_other
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\setup\diagnose.ps1"
if "%~1"=="" pause
exit /b 1
:use_python
"%SPRITE_PYTHON%" -X utf8 diagnose.py %1
goto done
:use_launcher
py -3.12 -X utf8 diagnose.py %1
goto done
:use_other
py -3 -X utf8 diagnose.py %1
:done
set "SPRITE_DIAG_RESULT=%ERRORLEVEL%"
if "%~1"=="" pause
exit /b %SPRITE_DIAG_RESULT%
