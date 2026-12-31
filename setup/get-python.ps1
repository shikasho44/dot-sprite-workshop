$ErrorActionPreference = 'Stop'
$pythonHome = Join-Path $env:LOCALAPPDATA 'DotSpriteWorkshop'
$packageFile = Join-Path $PSScriptRoot 'python-package.json'
$setupLog = $null

function Write-SetupMessage([string]$Message, [switch]$LogOnly) {
    if (!$LogOnly) { Write-Host $Message }
    if ($setupLog) {
        [IO.File]::AppendAllText($setupLog, "$Message" + [Environment]::NewLine, [Text.Encoding]::UTF8)
    }
}

function Invoke-SetupPython([string]$Executable, [string[]]$Arguments, [switch]$Show) {
    Write-SetupMessage ("$Executable " + ($Arguments -join ' ')) -LogOnly
    $lastLine = ''
    # Windows PowerShell wraps stderr in ErrorRecord, even for successful commands.
    $ErrorActionPreference = 'Continue'
    $global:LASTEXITCODE = 1
    & $Executable @Arguments 2>&1 | ForEach-Object {
        $line = $_.ToString()
        if ($line.Trim()) { $lastLine = $line }
        Write-SetupMessage $line -LogOnly:(!$Show)
    }
    if ($LASTEXITCODE -ne 0) { throw "Pythonの処理に失敗しました（終了番号 $LASTEXITCODE）。 $lastLine" }
}

function Test-WorkshopPython([string]$Executable, [string[]]$Prefix = @(), [switch]$Base) {
    if (!$Executable -or !(Test-Path -LiteralPath $Executable -PathType Leaf)) { return $false }
    $probe = 'import sys'
    if ($Base) {
        $probe = 'import sys, venv, ensurepip; sys.exit(0 if sys.version_info[:2] == (3,12) and sys.maxsize > 2**32 else 1)'
    }
    try {
        & $Executable @Prefix -I -B -c $probe *> $null
        return $LASTEXITCODE -eq 0
    } catch { return $false }
}

function Find-WorkshopPython {
    $launcher = Get-Command py -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($launcher -and (Test-WorkshopPython $launcher.Source @('-3.12') -Base)) {
        return @{ Executable = $launcher.Source; Prefix = @('-3.12') }
    }
    $local = Join-Path $pythonHome 'python-3.12.10\tools\python.exe'
    if (Test-WorkshopPython $local -Base) {
        return @{ Executable = $local; Prefix = @() }
    }
}

function Receive-PythonPackage($Url, $Destination) {
    $previous = [Net.ServicePointManager]::SecurityProtocol
    $client = [Net.WebClient]::new()
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $client.Proxy = [Net.WebRequest]::DefaultWebProxy
        $client.DownloadFile($Url, $Destination)
    } finally {
        $client.Dispose()
        [Net.ServicePointManager]::SecurityProtocol = $previous
    }
}

function Remove-PythonStage([string]$Stage) {
    if (!(Test-Path -LiteralPath $Stage)) { return }
    $actual = (Get-Item -LiteralPath $Stage -Force).FullName
    $expected = [IO.Path]::Combine([IO.Path]::GetFullPath($pythonHome), 'python-3.12.10.staging')
    if ($actual -ne $expected -or ([IO.File]::GetAttributes($actual) -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Pythonの一時フォルダを確認できません。'
    }
    Remove-Item -LiteralPath $actual -Force -Recurse
}

function Install-WorkshopPython([scriptblock]$Fetch = ${function:Receive-PythonPackage}) {
    $spec = Get-Content -LiteralPath $packageFile -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($spec.version -ne '3.12.10' -or $spec.url -cne 'https://www.nuget.org/api/v2/package/python/3.12.10' -or
        $spec.sha256 -notmatch '^[0-9a-f]{64}$' -or [string]$spec.size -notmatch '^[1-9][0-9]*$') {
        throw 'Pythonの照合情報が未設定か正しくありません。配布元で setup\python-package.json の sha256 と size を確認してください。'
    }

    [void][IO.Directory]::CreateDirectory($pythonHome)
    $target = Join-Path $pythonHome 'python-3.12.10'
    $part = "$target.part"
    $stage = "$target.staging"
    $lock = [IO.FileStream]::new("$target.lock", [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None, 1, [IO.FileOptions]::DeleteOnClose)
    try {
        if (Test-WorkshopPython "$target\tools\python.exe" -Base) { return "$target\tools\python.exe" }
        Remove-PythonStage $stage
        if (!(Test-Path -LiteralPath $part -PathType Leaf) -or (Get-Item -LiteralPath $part).Length -ne [long]$spec.size) {
            Write-SetupMessage 'Python 3.12.10 を取得しています。'
            & $Fetch $spec.url $part
        }
        Write-SetupMessage 'PythonのサイズとSHA-256を確認しています。'
        if ((Get-Item -LiteralPath $part).Length -ne [long]$spec.size -or
            (Get-FileHash -LiteralPath $part -Algorithm SHA256).Hash -ne $spec.sha256) {
            throw 'PythonのサイズまたはSHA-256が一致しません。通信環境を確認し、もう一度実行してください。'
        }
        Write-SetupMessage 'Pythonを展開しています。'
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($part, $stage)
        if (!(Test-WorkshopPython "$stage\tools\python.exe" -Base)) {
            throw '展開したPython 3.12（64ビット）を起動できません。'
        }
        if (Test-Path -LiteralPath $target) {
            [IO.Directory]::Move($target, "$target.broken-$(Get-Date -Format yyyyMMdd-HHmmss-fff)")
        }
        [IO.Directory]::Move($stage, $target)
        return "$target\tools\python.exe"
    } finally {
        try {
            if (Test-Path -LiteralPath $part -PathType Leaf) { Remove-Item -LiteralPath $part -Force }
            Remove-PythonStage $stage
        } finally { $lock.Dispose() }
    }
}

function Get-WorkshopVenv([string]$Venv) {
    $python = Join-Path $Venv 'Scripts\python.exe'
    if (Test-WorkshopPython $python) {
        Write-SetupMessage "今のPython環境を使います。 $python"
        return $python
    }
    $base = Find-WorkshopPython
    if (!$base) { $base = @{ Executable = Install-WorkshopPython; Prefix = @() } }
    if (Test-Path -LiteralPath $Venv) {
        if (!(Test-Path -LiteralPath "$Venv\pyvenv.cfg") -and !(Test-Path -LiteralPath $python) -and
            $Venv -ne (Join-Path $pythonHome 'venv-v1')) {
            throw "Python環境の場所を確認してください。別のフォルダが既にあります。 $Venv"
        }
        $backup = "$Venv.broken-$(Get-Date -Format yyyyMMdd-HHmmss-fff)"
        [IO.Directory]::Move($Venv, $backup)
        Write-SetupMessage "起動できなかったPython環境を残しました。 $backup"
    }
    Write-SetupMessage "工房用のPython環境を作っています。 $Venv"
    $prefix = $base.Prefix
    Invoke-SetupPython $base.Executable ($prefix + @('-I', '-m', 'venv', $Venv))
    if (!(Test-WorkshopPython $python)) {
        throw 'Python環境を作れませんでした。工房を閉じ、保存先と書き込み権限を確認してください。'
    }
    return $python
}

if ($MyInvocation.InvocationName -ne '.') {
    $base = Find-WorkshopPython
    if ($base) { Write-Host $base.Executable } else { Install-WorkshopPython }
}
