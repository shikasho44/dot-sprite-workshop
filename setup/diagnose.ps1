Write-Host '[Python] 起動できるPythonが見つかりません。まず Setup.cmd を開いてください。'
Write-Host '手動で用意する場合は Python 3.12（64ビット）と py ランチャーを入れてください。'
Write-Host 'https://www.python.org/downloads/release/python-31210/'
Write-Host "セットアップの記録は $(Join-Path (Get-Location) 'setup-log.txt') です。"
$fallback = Join-Path $env:LOCALAPPDATA 'DotSpriteWorkshop\setup-log.txt'
if (Test-Path -LiteralPath $fallback) { Write-Host "工房のフォルダに書き込めなかったときの記録は $fallback です。" }

Write-Host '[GPU]'
if (Get-Command nvidia-smi -CommandType Application -ErrorAction SilentlyContinue) {
    & nvidia-smi '--query-gpu=name,memory.total,driver_version' '--format=csv,noheader'
} else {
    try { Get-CimInstance Win32_VideoController -ErrorAction Stop | Format-Table Name,DriverVersion }
    catch { Write-Host 'GPUを確認できませんでした。' }
}
Write-Host '[空き容量]'
foreach ($drive in [IO.DriveInfo]::GetDrives()) {
    try {
        if ($drive.IsReady) { Write-Host ('{0} {1:N2} GiB' -f $drive.Name, ($drive.AvailableFreeSpace / 1GB)) }
    } catch { Write-Host "$($drive.Name) の空き容量を確認できませんでした。" }
}
$models = if ($env:SPRITE_DATA) { $env:SPRITE_DATA } else { Join-Path (Get-Location) 'data' }
$manifest = Get-Content -LiteralPath 'model-integrity.json' -Raw -Encoding UTF8 | ConvertFrom-Json
$found = 0
$total = 0
foreach ($entry in $manifest.PSObject.Properties) {
    $total++
    if (Test-Path -LiteralPath (Join-Path $models $entry.Name) -PathType Leaf) { $found++ }
    else { Write-Host "[未取得] $($entry.Name)" }
}
Write-Host "モデルのファイルは $total 件中 $found 件あります。照合と修復にはPythonが必要です。"
