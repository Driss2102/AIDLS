$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$nodeVersion = & node -p "process.versions.node"
if ([version]$nodeVersion -lt [version]'24.15.0') { throw 'Node.js 24.15 ou plus récent est nécessaire.' }
if (-not (Test-Path -LiteralPath '.env.local')) { Copy-Item -LiteralPath '.env.example' -Destination '.env.local' }
Write-Host 'AIDLS : http://127.0.0.1:3030 — configuration des clés dans le tableau.'
& npm.cmd run workflow
