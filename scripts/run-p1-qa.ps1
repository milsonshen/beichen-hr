param([string[]]$Only = @())
$ErrorActionPreference = 'Continue'
$root = 'D:\workspace\beichen-hr'
$jobs = @(
  @{ name = 'attachments';  script = 'scripts\qa-p1-attachments.mjs';  port = 3131 },
  @{ name = 'tags';         script = 'scripts\qa-p1-tags.mjs';         port = 3132 },
  @{ name = 'offer-batch';  script = 'scripts\qa-p1-offer-batch.mjs';  port = 3133 },
  @{ name = 'messages';     script = 'scripts\qa-p1-messages.mjs';     port = 3134 }
)
foreach ($j in $jobs) {
  if ($Only.Count -gt 0 -and ($Only -notcontains $j.name)) { continue }
  $dataDir = Join-Path $root ("data\qa-final-" + $j.name)
  if (Test-Path $dataDir) { Remove-Item $dataDir -Recurse -Force }
  $env:PORT = [string]$j.port
  $env:PGLITE_DATA_DIR = $dataDir
  $env:NODE_ENV = 'production'
  $out = Join-Path $root ("data\qa-final-" + $j.name + '.out.log')
  $err = Join-Path $root ("data\qa-final-" + $j.name + '.err.log')
  $p = Start-Process -FilePath 'node' -ArgumentList 'dist/index.js' -WorkingDirectory (Join-Path $root 'server') -RedirectStandardOutput $out -RedirectStandardError $err -WindowStyle Hidden -PassThru
  # 等待服务就绪
  $ready = $false
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 500
    try { $h = Invoke-RestMethod -Uri ("http://127.0.0.1:" + $j.port + '/api/health') -TimeoutSec 3; if ($h.ok) { $ready = $true; break } } catch {}
  }
  if (-not $ready) {
    Write-Output ("### " + $j.name + ": 实例启动失败")
    Get-Content $err -Tail 20 | ForEach-Object { Write-Output ("    " + $_) }
    try { Stop-Process -Id $p.Id -Force } catch {}
    continue
  }
  Write-Output ("### " + $j.name + " 实例就绪 : " + $j.port)
  $env:BASE = ("http://127.0.0.1:" + $j.port)
  Push-Location $root
  node $j.script 2>&1 | ForEach-Object { Write-Output ("    " + $_) }
  Write-Output ("    [exit code] " + $LASTEXITCODE)
  Pop-Location
  try { Stop-Process -Id $p.Id -Force } catch {}
  Start-Sleep -Seconds 2
  Remove-Item $dataDir -Recurse -Force -ErrorAction SilentlyContinue
}
