. (Join-Path $PSScriptRoot 'messages.ps1')
Write-Host (Get-WorkshopText 'noPython')
Write-Host (Get-WorkshopText 'manual')
Write-Host 'https://www.python.org/downloads/release/python-31210/'
Write-Host ((Get-WorkshopText 'log') -f $(Join-Path (Get-Location) 'setup-log.txt'))
$fallback = Join-Path $env:LOCALAPPDATA 'DotSpriteWorkshop\setup-log.txt'
if (Test-Path -LiteralPath $fallback) { Write-Host ((Get-WorkshopText 'fallback') -f $fallback) }

Write-Host '[GPU]'
if (Get-Command nvidia-smi -CommandType Application -ErrorAction SilentlyContinue) {
    & nvidia-smi '--query-gpu=name,memory.total,driver_version' '--format=csv,noheader'
} else {
    try { Get-CimInstance Win32_VideoController -ErrorAction Stop | Format-Table Name,DriverVersion }
    catch { Write-Host (Get-WorkshopText 'noGpu') }
}
Write-Host (Get-WorkshopText 'space')
foreach ($drive in [IO.DriveInfo]::GetDrives()) {
    try {
        if ($drive.IsReady) { Write-Host ('{0} {1:N2} GiB' -f $drive.Name, ($drive.AvailableFreeSpace / 1GB)) }
    } catch { Write-Host ((Get-WorkshopText 'drive') -f $($drive.Name)) }
}
$models = if ($env:SPRITE_DATA) { $env:SPRITE_DATA } else { Join-Path (Get-Location) 'data' }
$manifest = Get-Content -LiteralPath 'model-integrity.json' -Raw -Encoding UTF8 | ConvertFrom-Json
$found = 0
$total = 0
foreach ($entry in $manifest.PSObject.Properties) {
    $total++
    if (Test-Path -LiteralPath (Join-Path $models $entry.Name) -PathType Leaf) { $found++ }
    else { Write-Host ((Get-WorkshopText 'missing') -f $($entry.Name)) }
}
Write-Host ((Get-WorkshopText 'inventory') -f $total, $found)
