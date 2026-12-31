param([string]$Mode = $env:SPRITE_SETUP_MODE)

. (Join-Path $PSScriptRoot 'get-python.ps1')
$workshop = Split-Path -Parent $PSScriptRoot

function Get-WorkshopGpu {
    $smi = Get-Command nvidia-smi -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$smi) { return @{ Mode = 'cpu'; Reason = 'NVIDIAのドライバーが見つかりません。' } }
    try {
        $info = (& $smi.Source 2>$null) -join ' '
        if ($LASTEXITCODE -ne 0 -or $info -notmatch 'CUDA Version\s*:\s*(\d+)\.') {
            return @{ Mode = 'cpu'; Reason = 'ドライバーのCUDA対応を確認できませんでした。' }
        }
        if ([int]$Matches[1] -lt 13) {
            return @{ Mode = 'cpu'; Reason = '今のドライバーはCUDA 13に対応していません。' }
        }
        # The workshop uses CUDA device zero. CUDA 13 needs compute capability 7.5 or newer.
        $caps = @(& $smi.Source '--query-gpu=compute_cap' '--format=csv,noheader' 2>$null)
        if ($LASTEXITCODE -eq 0 -and $caps.Count -and $caps[0].Trim() -match '^(\d+)\.(\d+)$') {
            if ([int]$Matches[1] -gt 7 -or ([int]$Matches[1] -eq 7 -and [int]$Matches[2] -ge 5)) {
                return @{ Mode = 'cuda'; Reason = 'GPUとドライバーがCUDA 13に対応しています。' }
            }
            return @{ Mode = 'cpu'; Reason = 'このGPUはCUDA 13に対応していません。' }
        }
    } catch { Write-SetupMessage $_.Exception.Message -LogOnly }
    return @{ Mode = 'cpu'; Reason = 'NVIDIAのGPUの対応状況を確認できませんでした。' }
}

function Select-WorkshopMode([string]$Requested) {
    $labels = @{ cpu = 'CPU版'; cuda = 'NVIDIA版' }
    if ($Requested) {
        if (!$labels.ContainsKey($Requested)) { throw 'Setup.cmd の引数は cpu または cuda を指定してください。' }
        Write-SetupMessage "指定された$($labels[$Requested])を使います。"
        return $Requested
    }
    $gpu = Get-WorkshopGpu
    Write-SetupMessage "$($labels[$gpu.Mode])を選びました。$($gpu.Reason)"
    Write-SetupMessage '10秒後に自動で進みます。変更する場合は C（CPU版）か N（NVIDIA版）を押してください。'
    $key = if ($gpu.Mode -eq 'cuda') { 'N' } else { 'C' }
    & "$env:SystemRoot\System32\choice.exe" /C CN /N /T 10 /D $key > $null
    if ($LASTEXITCODE -eq 1) { return 'cpu' }
    if ($LASTEXITCODE -eq 2) { return 'cuda' }
    throw '選択を中断しました。'
}

function Assert-SetupFolder([string]$Folder) {
    $probe = Join-Path $Folder ('.write-' + [guid]::NewGuid().ToString('N'))
    try {
        [void][IO.Directory]::CreateDirectory($Folder)
        $file = [IO.FileStream]::new($probe, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None, 1, [IO.FileOptions]::DeleteOnClose)
        $file.Dispose()
    } catch {
        throw "書き込めません。ZIPを「すべて展開」し、ドキュメントなど書き込める場所を使ってください。 $Folder ($($_.Exception.Message))"
    }
}

function Assert-SetupStorage($Mode, $Venv, $Models, [scriptblock]$Free = {
    param($Path)
    [IO.DriveInfo]::new([IO.Path]::GetPathRoot($Path)).AvailableFreeSpace
}) {
    $needed = if ($Mode -eq 'cuda') { 10 } else { 5 }
    $shortage = @()
    foreach ($path in @($Venv, $Models)) {
        $available = & $Free $path
        Write-SetupMessage ('空き {0:N2} GB（必要 {1} GB） {2}' -f ($available / 1GB), $needed, $path)
        if ($available -lt $needed * 1GB) { $shortage += $path }
    }
    if ($shortage) { throw "空き容量が足りません。各ドライブに $needed GB 以上の空きを作ってください。 $($shortage -join ' / ')" }
    Assert-SetupFolder (Split-Path -Parent $Venv)
    if (Test-Path -LiteralPath $Venv) { Assert-SetupFolder $Venv }
    Assert-SetupFolder $Models
}

# pip reports a slow package index as a missing package, so try again before giving up.
function Install-WorkshopPackages($Python, [string[]]$Arguments, [int]$Tries = 3, [int]$Pause = 5) {
    for ($attempt = 1; ; $attempt++) {
        try { return Invoke-SetupPython $Python (@('-m', 'pip', 'install') + $Arguments) } catch {
            if ($attempt -ge $Tries) { throw }
            Write-SetupMessage "部品の取得が途切れました。続きから取得します。（$attempt / $($Tries - 1)回目）"
            Start-Sleep -Seconds $Pause
        }
    }
}

function Install-WorkshopParts($Python, $Mode, [switch]$RequireCuda) {
    # A cancelled venv creation can leave a working interpreter without pip.
    if (!(Test-Path -LiteralPath (Join-Path (Split-Path -Parent $Python) 'pip.exe'))) {
        Invoke-SetupPython $Python @('-m', 'ensurepip', '--upgrade')
    }
    if ($Mode -eq 'cuda') {
        Write-SetupMessage 'NVIDIA版のPyTorchを準備しています。'
        Install-WorkshopPackages $Python @('torch==2.13.0+cu130', '--index-url', 'https://download.pytorch.org/whl/cu130')
        try {
            Invoke-SetupPython $Python @('-c', "import torch; torch.ones(1, device='cuda'); torch.cuda.synchronize(); print(torch.cuda.get_device_name(0))")
        } catch {
            Write-SetupMessage "CUDAを起動できませんでした。$($_.Exception.Message)"
            if ($RequireCuda) { throw 'GPUとドライバーを確認するか、Setup.cmd cpu を実行してください。' }
            Write-SetupMessage 'CPU版に切り替えて続けます。'
            $Mode = 'cpu'
        }
    }
    if ($Mode -eq 'cpu') {
        Write-SetupMessage 'CPU版のPyTorchを準備しています。'
        Install-WorkshopPackages $Python @('torch==2.13.0+cpu', '--index-url', 'https://download.pytorch.org/whl/cpu')
    }
    Write-SetupMessage '残りの部品を準備しています。'
    Install-WorkshopPackages $Python @('-r', 'requirements.txt')
}

function Invoke-WorkshopSetup([string]$Requested) {
    $step = '開始前の確認'
    $hint = 'ZIPをドキュメントなどに「すべて展開」してから、Setup.cmd を開いてください。'
    $setupLog = Join-Path $workshop 'setup-log.txt'
    try {
        try {
            Write-SetupMessage "---- $(Get-Date -Format s) ----" -LogOnly
        } catch {
            $setupLog = Join-Path $pythonHome 'setup-log.txt'
            [void][IO.Directory]::CreateDirectory($pythonHome)
            Write-SetupMessage "---- $(Get-Date -Format s) ----" -LogOnly
            throw "工房のフォルダに記録を書き込めません。 $workshop"
        }
        if ($workshop -match '(?i)\.zip[\\/]' -or !(Test-Path -LiteralPath "$workshop\setup_models.py" -PathType Leaf)) {
            throw '工房のファイルがそろっていません。'
        }
        foreach ($protected in @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:ProgramW6432)) {
            if ($protected -and ("$workshop\").StartsWith("$protected\", [StringComparison]::OrdinalIgnoreCase)) {
                throw 'Program Files では準備できません。'
            }
        }
        Assert-SetupFolder $workshop
        $selected = Select-WorkshopMode $Requested
        $venv = if ($env:SPRITE_VENV) { $env:SPRITE_VENV } else { Join-Path $pythonHome 'venv-v1' }
        $models = if ($env:SPRITE_DATA) { $env:SPRITE_DATA } else { Join-Path $workshop 'data' }
        $venv = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($venv)
        $models = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($models)
        $hint = '保存先の空き容量と書き込み権限を確認し、Setup.cmd をもう一度開いてください。'
        Assert-SetupStorage $selected $venv $models

        $step = '1/4 Python'
        $hint = '通信環境と保存先を確認し、Setup.cmd をもう一度開いてください。'
        Write-SetupMessage $step
        $python = Get-WorkshopVenv $venv
        Invoke-SetupPython $python @('-V') -Show

        $step = '2/4 部品'
        $hint = '通信環境とドライバーを確認してください。詳しくは Diagnose.cmd を開いてください。'
        Write-SetupMessage $step
        Install-WorkshopParts $python $selected -RequireCuda:($Requested -eq 'cuda')

        $step = '3/4 モデル（約1.2 GB）'
        $hint = '通信環境を確認し、Setup.cmd をもう一度開いてください。取得済みのファイルは照合して再利用します。'
        Write-SetupMessage $step
        Invoke-SetupPython $python @('-X', 'utf8', 'setup_models.py') -Show

        $step = '4/4 確認'
        $hint = 'Diagnose.cmd でPythonと部品を確認し、Setup.cmd をもう一度開いてください。'
        Write-SetupMessage $step
        Invoke-SetupPython $python @('-m', 'pip', 'check')
        Invoke-SetupPython $python @('-c', 'import torch, transformers, PIL, numpy, cv2, sentencepiece, safetensors')
        Write-SetupMessage '準備ができました。次回は Start.cmd から開けます。'
    } catch {
        $failure = $_
        Write-Host "$step で止まりました。$($failure.Exception.Message)"
        Write-Host $hint
        try {
            Write-SetupMessage "$step $failure $($failure.ScriptStackTrace)" -LogOnly
            Write-Host "詳しい記録は $setupLog にあります。"
        } catch { Write-Host "記録を書き込めませんでした。 $setupLog" }
        return 1
    }
    if (!$Requested -and (Read-Host 'このまま工房を開きますか？ [Enter / Y] はい  [N] いいえ') -match '^(y|)$') {
        return 10
    }
    return 0
}

if ($MyInvocation.InvocationName -ne '.') {
    Set-Location -LiteralPath $workshop
    $previousEncoding = [Console]::OutputEncoding
    try {
        [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
        $env:PYTHONUTF8 = '1'
        $env:PIP_NO_INPUT = '1'
        $env:PIP_DEFAULT_TIMEOUT = '60'
        $env:PIP_RETRIES = '5'
        $env:PIP_DISABLE_PIP_VERSION_CHECK = '1'
        exit (Invoke-WorkshopSetup $Mode)
    } finally {
        [Console]::OutputEncoding = $previousEncoding
    }
}
