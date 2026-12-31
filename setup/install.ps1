param([string]$Mode = $env:SPRITE_SETUP_MODE)

. (Join-Path $PSScriptRoot 'get-python.ps1')
$workshop = Split-Path -Parent $PSScriptRoot

function Get-WorkshopGpu {
    $smi = Get-Command nvidia-smi -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$smi) { return @{ Mode = 'cpu'; Reason = (Get-WorkshopText 'noDriver') } }
    try {
        $info = (& $smi.Source 2>$null) -join ' '
        if ($LASTEXITCODE -ne 0 -or $info -notmatch 'CUDA Version\s*:\s*(\d+)\.') {
            return @{ Mode = 'cpu'; Reason = (Get-WorkshopText 'unknownDriver') }
        }
        if ([int]$Matches[1] -lt 13) {
            return @{ Mode = 'cpu'; Reason = (Get-WorkshopText 'oldDriver') }
        }
        # The workshop uses CUDA device zero. CUDA 13 needs compute capability 7.5 or newer.
        $caps = @(& $smi.Source '--query-gpu=compute_cap' '--format=csv,noheader' 2>$null)
        if ($LASTEXITCODE -eq 0 -and $caps.Count -and $caps[0].Trim() -match '^(\d+)\.(\d+)$') {
            if ([int]$Matches[1] -gt 7 -or ([int]$Matches[1] -eq 7 -and [int]$Matches[2] -ge 5)) {
                return @{ Mode = 'cuda'; Reason = (Get-WorkshopText 'supported') }
            }
            return @{ Mode = 'cpu'; Reason = (Get-WorkshopText 'oldGpu') }
        }
    } catch { Write-SetupMessage $_.Exception.Message -LogOnly }
    return @{ Mode = 'cpu'; Reason = (Get-WorkshopText 'unknownGpu') }
}

function Select-WorkshopMode([string]$Requested) {
    $labels = @{ cpu = (Get-WorkshopText 'cpu'); cuda = (Get-WorkshopText 'cuda') }
    if ($Requested) {
        if (!$labels.ContainsKey($Requested)) { throw (Get-WorkshopText 'argument') }
        Write-SetupMessage ((Get-WorkshopText 'requested') -f $($labels[$Requested]))
        return $Requested
    }
    $gpu = Get-WorkshopGpu
    Write-SetupMessage ((Get-WorkshopText 'selected') -f $($labels[$gpu.Mode]), $($gpu.Reason))
    Write-SetupMessage (Get-WorkshopText 'choose')
    $key = if ($gpu.Mode -eq 'cuda') { 'N' } else { 'C' }
    & "$env:SystemRoot\System32\choice.exe" /C CN /N /T 10 /D $key > $null
    if ($LASTEXITCODE -eq 1) { return 'cpu' }
    if ($LASTEXITCODE -eq 2) { return 'cuda' }
    throw (Get-WorkshopText 'cancelled')
}

function Assert-SetupFolder([string]$Folder) {
    $probe = Join-Path $Folder ('.write-' + [guid]::NewGuid().ToString('N'))
    try {
        [void][IO.Directory]::CreateDirectory($Folder)
        $file = [IO.FileStream]::new($probe, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None, 1, [IO.FileOptions]::DeleteOnClose)
        $file.Dispose()
    } catch {
        throw ((Get-WorkshopText 'readOnly') -f $Folder, $($_.Exception.Message))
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
        Write-SetupMessage ((Get-WorkshopText 'available') -f ($available / 1GB), $needed, $path)
        if ($available -lt $needed * 1GB) { $shortage += $path }
    }
    if ($shortage) { throw ((Get-WorkshopText 'shortage') -f $needed, $($shortage -join ' / ')) }
    Assert-SetupFolder (Split-Path -Parent $Venv)
    if (Test-Path -LiteralPath $Venv) { Assert-SetupFolder $Venv }
    Assert-SetupFolder $Models
}

# pip reports a slow package index as a missing package, so try again before giving up.
function Install-WorkshopPackages($Python, [string[]]$Arguments, [int]$Tries = 3, [int]$Pause = 5) {
    for ($attempt = 1; ; $attempt++) {
        try { return Invoke-SetupPython $Python (@('-m', 'pip', 'install') + $Arguments) } catch {
            if ($attempt -ge $Tries) { throw }
            Write-SetupMessage ((Get-WorkshopText 'resume') -f $attempt, ($Tries - 1))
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
        Write-SetupMessage (Get-WorkshopText 'torchGpu')
        Install-WorkshopPackages $Python @('torch==2.13.0+cu130', '--index-url', 'https://download.pytorch.org/whl/cu130')
        try {
            Invoke-SetupPython $Python @('-c', "import torch; torch.ones(1, device='cuda'); torch.cuda.synchronize(); print(torch.cuda.get_device_name(0))")
        } catch {
            Write-SetupMessage ((Get-WorkshopText 'cudaError') -f $($_.Exception.Message))
            if ($RequireCuda) { throw (Get-WorkshopText 'driver') }
            Write-SetupMessage (Get-WorkshopText 'switch')
            $Mode = 'cpu'
        }
    }
    if ($Mode -eq 'cpu') {
        Write-SetupMessage (Get-WorkshopText 'torchCpu')
        Install-WorkshopPackages $Python @('torch==2.13.0+cpu', '--index-url', 'https://download.pytorch.org/whl/cpu')
    }
    Write-SetupMessage (Get-WorkshopText 'remaining')
    Install-WorkshopPackages $Python @('-r', 'requirements.txt')
}

function Invoke-WorkshopSetup([string]$Requested) {
    $step = (Get-WorkshopText 'before')
    $hint = (Get-WorkshopText 'unzip')
    $setupLog = Join-Path $workshop 'setup-log.txt'
    try {
        try {
            Write-SetupMessage "---- $(Get-Date -Format s) ----" -LogOnly
        } catch {
            $setupLog = Join-Path $pythonHome 'setup-log.txt'
            [void][IO.Directory]::CreateDirectory($pythonHome)
            Write-SetupMessage "---- $(Get-Date -Format s) ----" -LogOnly
            throw ((Get-WorkshopText 'logFailure') -f $workshop)
        }
        if ($workshop -match '(?i)\.zip[\\/]' -or !(Test-Path -LiteralPath "$workshop\setup_models.py" -PathType Leaf)) {
            throw (Get-WorkshopText 'incomplete')
        }
        foreach ($protected in @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:ProgramW6432)) {
            if ($protected -and ("$workshop\").StartsWith("$protected\", [StringComparison]::OrdinalIgnoreCase)) {
                throw (Get-WorkshopText 'protected')
            }
        }
        Assert-SetupFolder $workshop
        $selected = Select-WorkshopMode $Requested
        $venv = if ($env:SPRITE_VENV) { $env:SPRITE_VENV } else { Join-Path $pythonHome 'venv-v1' }
        $models = if ($env:SPRITE_DATA) { $env:SPRITE_DATA } else { Join-Path $workshop 'data' }
        $venv = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($venv)
        $models = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($models)
        $hint = (Get-WorkshopText 'storage')
        Assert-SetupStorage $selected $venv $models

        $step = '1/4 Python'
        $hint = (Get-WorkshopText 'connection')
        Write-SetupMessage $step
        $python = Get-WorkshopVenv $venv $models
        Invoke-SetupPython $python @('-V') -Show

        $step = (Get-WorkshopText 'parts')
        $hint = (Get-WorkshopText 'drivers')
        Write-SetupMessage $step
        Install-WorkshopParts $python $selected -RequireCuda:($Requested -eq 'cuda')

        $step = (Get-WorkshopText 'models')
        $hint = (Get-WorkshopText 'retry')
        Write-SetupMessage $step
        Invoke-SetupPython $python @('-X', 'utf8', 'setup_models.py') -Show

        $step = (Get-WorkshopText 'check')
        $hint = (Get-WorkshopText 'diagnose')
        Write-SetupMessage $step
        Invoke-SetupPython $python @('-m', 'pip', 'check')
        Invoke-SetupPython $python @('-c', 'import torch, transformers, PIL, numpy, cv2, sentencepiece, safetensors')
        Write-SetupMessage (Get-WorkshopText 'ready')
    } catch {
        $failure = $_
        Write-Host ((Get-WorkshopText 'stopped') -f $step, $($failure.Exception.Message))
        Write-Host $hint
        try {
            Write-SetupMessage "$step $failure $($failure.ScriptStackTrace)" -LogOnly
            Write-Host ((Get-WorkshopText 'details') -f $setupLog)
        } catch { Write-Host ((Get-WorkshopText 'noLog') -f $setupLog) }
        return 1
    }
    if (!$Requested -and (Read-Host (Get-WorkshopText 'open')) -match '^(y|)$') {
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
