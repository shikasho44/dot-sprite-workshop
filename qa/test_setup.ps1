$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$temp = Join-Path $PSScriptRoot ("工房 QA & (一時)-" + [guid]::NewGuid().ToString('N'))
$original = @{}
foreach ($name in 'LOCALAPPDATA','PATH','SPRITE_VENV','SPRITE_DATA','SPRITE_PYTHON','SPRITE_SETUP_MODE') {
    $original[$name] = [Environment]::GetEnvironmentVariable($name)
}

function Assert-True($Value, $Label) {
    if (!$Value) { throw "FAIL $Label" }
    Write-Host "OK $Label"
}

function Assert-Stops([scriptblock]$Action, $Pattern) {
    try { & $Action }
    catch {
        if ($_.Exception.Message -notmatch $Pattern) { throw }
        Write-Host "OK stopped ($Pattern)"
        return
    }
    throw "FAIL did not stop ($Pattern)"
}

function Set-FakeCommand($Name, $Body) {
    Set-Content -LiteralPath (Join-Path $temp "$Name.cmd") -Encoding Ascii -Value ("@echo off" + [Environment]::NewLine + $Body)
}

try {
    [void][IO.Directory]::CreateDirectory($temp)
    $env:LOCALAPPDATA = $temp
    $env:PATH = $temp
    $env:SPRITE_DATA = Join-Path $temp 'モデル & (画像)'
    $env:SPRITE_VENV = Join-Path $temp 'DotSpriteWorkshop\venv-v1'
    $env:SPRITE_PYTHON = $null
    $env:SPRITE_SETUP_MODE = $null
    . (Join-Path $root 'setup\install.ps1')
    $workshopLanguage = 1
    Assert-True ((Get-WorkshopText 'ready') -match 'Setup complete') 'English setup messages'
    $workshopLanguage = 0
    function Receive-PythonPackage { throw 'Network disabled during QA' }
    Write-Host "PowerShell $($PSVersionTable.PSVersion)"
    Assert-True ($pythonHome -eq (Join-Path $temp 'DotSpriteWorkshop')) 'isolated LOCALAPPDATA'
    Assert-True (!(Find-WorkshopPython)) 'no Python'
    Set-FakeCommand py 'if not "%~1"=="-3.12" exit /b 1
if not "%~4"=="-c" exit /b 1
exit /b 0'
    $found = Find-WorkshopPython
    Assert-True ($found.Executable -eq (Join-Path $temp 'py.cmd') -and $found.Prefix[0] -eq '-3.12') 'py -3.12'
    Set-FakeCommand py 'exit /b 1'
    Assert-True (!(Find-WorkshopPython)) 'unusable Python'
    Assert-True ((Get-WorkshopGpu).Mode -eq 'cpu') 'no nvidia-smi'
    foreach ($case in @(
        @('13.0','7.5','cuda'), @('13.1','12.0','cuda'), @('12.9','8.6','cpu'),
        @('13.0','7.0','cpu'), @('N/A','9.0','cpu'), @('13.0','N/A','cpu')
    )) {
        Set-FakeCommand nvidia-smi ('if "%~1"=="" (echo CUDA Version: {0}) else (echo {1})
exit /b 0' -f $case[0],$case[1])
        Assert-True ((Get-WorkshopGpu).Mode -eq $case[2]) "CUDA $($case[0]) GPU $($case[1])"
    }
    Assert-True ((Select-WorkshopMode 'cpu') -eq 'cpu' -and (Select-WorkshopMode 'cuda') -eq 'cuda') 'no wait for explicit mode'
    $venv = $env:SPRITE_VENV
    $models = $env:SPRITE_DATA
    Assert-Stops { Assert-SetupStorage cpu $venv $models { param($p) if ($p -eq $venv) { 4GB } else { 11GB } } } '5 GB'
    Assert-Stops { Assert-SetupStorage cuda $venv $models { param($p) if ($p -eq $models) { 9GB } else { 11GB } } } '10 GB'
    Assert-SetupStorage cpu $venv $models { 5GB }
    Assert-SetupStorage cuda $venv $models { 10GB }
    Assert-True ((Test-Path -LiteralPath $models) -and !(Test-Path -LiteralPath $venv)) 'space boundary and special characters'
    Assert-Stops { Assert-SetupFolder (Join-Path $temp 'py.cmd\invalid') } '書き込めません'

    $packageFile = Join-Path $temp 'python-package.json'
    $spec = Get-Content -LiteralPath (Join-Path $root 'setup\python-package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $spec.sha256 = 'FILL_BY_INTEGRATOR'
    $spec.size = 'FILL_BY_INTEGRATOR'
    $spec | ConvertTo-Json | Set-Content -LiteralPath $packageFile -Encoding UTF8
    Assert-Stops { Install-WorkshopPython { throw 'unexpected download' } } '照合情報'
    $source = Join-Path $temp 'source'
    [void][IO.Directory]::CreateDirectory("$source\tools")
    [IO.File]::WriteAllText("$source\tools\python.exe", 'fake')
    $zip = Join-Path $temp 'fake.nupkg'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::CreateFromDirectory($source, $zip)
    $fetch = { param($url, $destination) [IO.File]::Copy($zip, $destination, $true) }
    $spec.size = (Get-Item -LiteralPath $zip).Length
    $spec.sha256 = '0' * 64
    $spec | ConvertTo-Json | Set-Content -LiteralPath $packageFile -Encoding UTF8
    Assert-Stops { Install-WorkshopPython $fetch } 'SHA-256'
    Assert-True (@(Get-ChildItem -LiteralPath $pythonHome -Force).Count -eq 0) 'hash mismatch leaves no files'
    $spec.sha256 = (Get-FileHash -LiteralPath $zip).Hash
    $spec.size++
    $spec | ConvertTo-Json | Set-Content -LiteralPath $packageFile -Encoding UTF8
    Assert-Stops { Install-WorkshopPython $fetch } 'サイズ'
    Assert-True (@(Get-ChildItem -LiteralPath $pythonHome -Force).Count -eq 0) 'size mismatch leaves no files'
    $spec.size--
    $spec | ConvertTo-Json | Set-Content -LiteralPath $packageFile -Encoding UTF8
    & {
        function Test-WorkshopPython([string]$Executable, [string[]]$Prefix, [switch]$Base) {
            return ($Executable -like '*\python.exe' -and [IO.File]::Exists($Executable) -and [IO.File]::ReadAllText($Executable) -eq 'fake')
        }
        $target = Join-Path $pythonHome 'python-3.12.10'
        [IO.File]::Copy($zip, "$target.part")
        [void][IO.Directory]::CreateDirectory("$target.staging\interrupted")
        Assert-Stops { Install-WorkshopPython -Models "$target.staging\store" } '保存先や履歴'
        Assert-True (Test-Path -LiteralPath "$target.staging\interrupted") 'leave staging with user data in place'
        $local = Install-WorkshopPython { throw 'unexpected download' }
        Assert-True ($local -eq "$target\tools\python.exe" -and (Find-WorkshopPython).Executable -eq $local) 'resume and find local Python'
        Assert-True (!(Test-Path -LiteralPath "$target\interrupted") -and !(Test-Path -LiteralPath "$target.part")) 'staging cleanup'
        function Invoke-SetupPython($Executable, $Arguments) {
            if ($Arguments[-1] -notin $venv, "$temp\custom" -or $Executable -ne $local) { throw 'wrong venv arguments' }
            [void][IO.Directory]::CreateDirectory("$($Arguments[-1])\Scripts")
            if ($closed) { throw 'window closed' }
            [IO.File]::WriteAllText("$($Arguments[-1])\Scripts\python.exe", 'fake')
        }
        foreach ($folder in $venv, "$temp\custom") {
            $closed = $true
            Assert-Stops { Get-WorkshopVenv $folder } 'window closed'
            $closed = $false
            Assert-True ((Get-WorkshopVenv $folder) -eq "$folder\Scripts\python.exe") 'continue after an interrupted environment'
        }
        [IO.File]::Delete("$venv\.dot-sprite-workshop")
        [IO.File]::WriteAllText("$venv\Scripts\python.exe", 'broken')
        Assert-True ((Get-WorkshopVenv $venv) -eq "$venv\Scripts\python.exe") 'repair an environment from an older version'
        Get-ChildItem -LiteralPath $pythonHome -Filter 'venv-v1.broken-*' | Remove-Item -Recurse -Force
        $other = Join-Path $temp 'other'
        [void][IO.Directory]::CreateDirectory("$other\Scripts")
        [IO.File]::WriteAllText("$other\Scripts\python.exe", 'broken')
        [IO.File]::WriteAllText("$other\pyvenv.cfg", 'home = other')
        Assert-Stops { Get-WorkshopVenv $other } '工房専用'
        $workshopLanguage = 1
        Assert-Stops { Get-WorkshopVenv $other } 'could not verify.*other'
        $workshopLanguage = 0
        Assert-True (Test-Path -LiteralPath "$other\pyvenv.cfg") 'leave unrelated Python in place'
        [void](Get-WorkshopVenv $venv)
        [IO.File]::WriteAllText("$venv\Scripts\python.exe", 'broken')
        Assert-Stops { Get-WorkshopVenv $venv "$venv\" } '保存先や履歴'
        Assert-Stops { Get-WorkshopVenv $venv "$($venv.ToUpperInvariant())\x\..\store" } '保存先や履歴'
        [void][IO.Directory]::CreateDirectory("$venv\old\store")
        $history = "$venv\old\store\projects.sqlite3"
        [IO.File]::WriteAllText($history, 'history')
        Assert-Stops { Get-WorkshopVenv $venv } '保存先や履歴'
        Assert-True ([IO.File]::ReadAllText($history) -eq 'history') 'keep nested history in place'
        [IO.File]::Delete($history)
        $new = Get-WorkshopVenv $venv "$venv-other"
        $again = Get-WorkshopVenv $venv
        $backup = @(Get-ChildItem -LiteralPath $pythonHome -Filter 'venv-v1.broken-*')
        Assert-True ($backup.Count -eq 1 -and [IO.File]::ReadAllText("$($backup[0].FullName)\Scripts\python.exe") -eq 'broken') 'keep broken venv'
        Assert-True ($again -eq $new -and $new -eq "$venv\Scripts\python.exe") 'reuse working venv'
    }

    $setupLog = Join-Path $temp 'setup-log.txt'
    Set-FakeCommand runtime 'echo %* >> "%LOCALAPPDATA%\calls.txt"
if "%~1"=="-c" (
  echo CUDA-error 1>&2
  exit /b 1
)
exit /b 0'
    $runtime = Join-Path $temp 'runtime.cmd'
    Install-WorkshopParts $runtime cuda
    $calls = Join-Path $temp 'calls.txt'
    Assert-True ((Get-Content -LiteralPath $calls -Raw) -match 'torch==2\.13\.0\+cpu') 'automatic CPU fallback'
    Assert-True ((Get-Content -LiteralPath $setupLog -Encoding UTF8 -Raw) -match 'CUDA-error') 'log native stderr'
    [IO.File]::WriteAllText($calls, '')
    Assert-Stops { Install-WorkshopParts $runtime cuda -RequireCuda } 'ドライバー'
    Assert-True ((Get-Content -LiteralPath $calls -Raw) -notmatch '\+cpu') 'explicit CUDA stops'
    [IO.File]::WriteAllText($calls, '')
    Set-FakeCommand runtime 'echo %* >> "%LOCALAPPDATA%\calls.txt"
if exist "%LOCALAPPDATA%\second-try" exit /b 0
echo. > "%LOCALAPPDATA%\second-try"
exit /b 1'
    Install-WorkshopPackages $runtime @('torch') -Pause 0
    Assert-True (@(Get-Content -LiteralPath $calls).Count -eq 2) 'retry a dropped download'
    Set-FakeCommand runtime 'exit /b 1'
    Assert-Stops { Install-WorkshopPackages $runtime @('torch') -Pause 0 } '終了番号 1'
    & {
        $workshop = $temp
        [IO.File]::WriteAllText("$workshop\setup_models.py", '')
        function Get-WorkshopVenv($Venv) { return $runtime }
        function Assert-SetupStorage($Mode, $Venv, $Models) {
            if ($Venv -ne $env:SPRITE_VENV -or $Models -ne $env:SPRITE_DATA) { throw 'wrong paths' }
        }
        Set-FakeCommand runtime 'exit /b 0'
        Assert-True ((Invoke-WorkshopSetup cpu) -eq 0) 'unattended CPU setup'
        $log = Get-Content -LiteralPath $setupLog -Raw -Encoding UTF8
        Assert-True ($log -match '(?s)1/4 Python.*2/4 部品.*3/4 モデル.*4/4 確認.*準備ができました') 'four stages'
        Set-FakeCommand runtime 'if "%~1"=="-X" exit /b 2
exit /b 0'
        Assert-True ((Invoke-WorkshopSetup cpu) -eq 1) 'model failure stops'
        Assert-True ((Get-Content -LiteralPath $setupLog -Raw -Encoding UTF8) -match '3/4 モデル.*終了番号 2') 'failed stage in log'
    }
    Write-Host 'All setup checks passed.'
} finally {
    foreach ($name in $original.Keys) { [Environment]::SetEnvironmentVariable($name, $original[$name]) }
    $resolved = [IO.Path]::GetFullPath($temp)
    if ([IO.Path]::GetDirectoryName($resolved) -eq $PSScriptRoot -and
        [IO.Path]::GetFileName($resolved) -match '^工房 QA & \(一時\)-[a-f0-9]{32}$' -and (Test-Path -LiteralPath $resolved)) {
        Remove-Item -LiteralPath $resolved -Force -Recurse
    }
}
