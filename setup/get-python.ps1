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

# Continues a partly downloaded file, so a dropped connection does not start over.
function Receive-PythonPackage($Url, $Destination, [long]$Size) {
    $previous = [Net.ServicePointManager]::SecurityProtocol
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        for ($attempt = 1; ; $attempt++) {
            $response = $source = $file = $null
            try {
                $file = [IO.File]::Open($Destination, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::Write)
                if ($file.Length -gt $Size) { $file.SetLength(0) }
                if ($file.Length -eq $Size) { return }
                $request = [Net.WebRequest]::Create($Url)
                $request.Proxy = [Net.WebRequest]::DefaultWebProxy
                $request.Timeout = $request.ReadWriteTimeout = 30000
                if ($file.Length) { $request.AddRange($file.Length) }
                $response = $request.GetResponse()
                # A server that ignores the range sends the whole file again.
                if ([int]$response.StatusCode -ne 206) { $file.SetLength(0) }
                [void]$file.Seek(0, [IO.SeekOrigin]::End)
                $source = $response.GetResponseStream()
                $buffer = New-Object byte[] 65536
                $shown = [Math]::Floor($file.Length / $Size * 10)
                while (($read = $source.Read($buffer, 0, $buffer.Length)) -gt 0) {
                    $file.Write($buffer, 0, $read)
                    $step = [Math]::Floor($file.Length / $Size * 10)
                    if ($step -gt $shown) {
                        $shown = $step
                        Write-Host ('  {0:N1} / {1:N1} MB' -f ($file.Length / 1MB), ($Size / 1MB))
                    }
                }
                if ($file.Length -ge $Size) { return }
                throw [IO.IOException]::new('The connection closed early.')
            } catch {
                if ($attempt -ge 5) { throw }
                Write-SetupMessage "通信が途切れました。続きから取得します。（$attempt / 5回目）"
                Start-Sleep -Seconds 2
            } finally {
                foreach ($stream in $source, $response, $file) { if ($stream) { $stream.Dispose() } }
            }
        }
    } finally { [Net.ServicePointManager]::SecurityProtocol = $previous }
}

# Get-FileHash is missing when PowerShell 7 starts Windows PowerShell and passes on its module path.
function Get-Sha256([string]$Path) {
    $algorithm = [Security.Cryptography.SHA256]::Create()
    $file = [IO.File]::OpenRead($Path)
    try { return -join ($algorithm.ComputeHash($file) | ForEach-Object { $_.ToString('x2') }) }
    finally { $file.Dispose(); $algorithm.Dispose() }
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
    $done = $false
    $lock = [IO.FileStream]::new("$target.lock", [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None, 1, [IO.FileOptions]::DeleteOnClose)
    try {
        if (Test-WorkshopPython "$target\tools\python.exe" -Base) { return "$target\tools\python.exe" }
        Remove-PythonStage $stage
        if (!(Test-Path -LiteralPath $part -PathType Leaf) -or (Get-Item -LiteralPath $part).Length -ne [long]$spec.size) {
            Write-SetupMessage 'Python 3.12.10 を取得しています。'
            & $Fetch $spec.url $part ([long]$spec.size)
        }
        Write-SetupMessage 'PythonのサイズとSHA-256を確認しています。'
        if ((Get-Item -LiteralPath $part).Length -ne [long]$spec.size -or
            (Get-Sha256 $part) -ne $spec.sha256) {
            [IO.File]::Delete($part)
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
        $done = $true
        return "$target\tools\python.exe"
    } finally {
        try {
            # Keep an unfinished download for the next run.
            if ($done -and (Test-Path -LiteralPath $part -PathType Leaf)) { Remove-Item -LiteralPath $part -Force }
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
