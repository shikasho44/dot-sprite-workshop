Write-Host '工房の準備がまだです。今すぐ Setup.cmd を始めますか？ [Y] はい  [N] いいえ'
& "$env:SystemRoot\System32\choice.exe" /C YN /N
if ($LASTEXITCODE -eq 1) { exit 0 }
exit 1
