. (Join-Path $PSScriptRoot 'messages.ps1')
Write-Host (Get-WorkshopText 'prompt')
& "$env:SystemRoot\System32\choice.exe" /C YN /N
if ($LASTEXITCODE -eq 1) { exit 0 }
exit 1
