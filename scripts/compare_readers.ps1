# 実物のレシート（site/samples/private/*.jpg）を、読み取り部品ごとに読み、正解（eval/private/<名前>_truth.json）と比べる。
# 画像を読めるAIは wrangler dev（このPCで中継サーバーを動かし、Cloudflare Workers AI を呼ぶ）。デプロイはしない。
# 使い方: powershell -File scripts/compare_readers.ps1 [-Providers cf-qwen,cf-gemma4]
param([string[]]$Providers = @("cf-qwen", "cf-llama4", "cf-mistral")   # gemma4 は遅すぎ（83秒でも答えなし）、llama32 は利用前にライセンスへの同意が必要なため外した)
$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$log = Join-Path $env:TEMP "p05_wdev.log"
function Stop-Wrangler { Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'wrangler|workerd' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Get-Process workerd -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2 }

$site = Start-Process -PassThru -WindowStyle Hidden python -ArgumentList "-m", "http.server", "8765", "--bind", "127.0.0.1", "--directory", "site"
$images = Get-ChildItem site\samples\private -Filter *.jpg
try {
  foreach ($img in $images) {
    $stem = $img.BaseName
    node scripts/ocr_one.mjs "samples/private/$($img.Name)" "eval/private/${stem}_tesseract.json" | Out-Null
  }
  foreach ($p in $Providers) {
    Stop-Wrangler
    Start-Process -WindowStyle Hidden -FilePath powershell.exe -ArgumentList "-NoProfile", "-Command", "& '$root\scripts\dev_local.ps1' -Port 8787 -Provider $p *> '$log'"
    foreach ($i in 1..40) { Start-Sleep 2; try { $h = Invoke-RestMethod http://127.0.0.1:8787/api/health -TimeoutSec 3; if ($h.provider -eq $p) { break } } catch {} }
    foreach ($img in $images) {
      $stem = $img.BaseName
      node scripts/ocr_one.mjs "samples/private/$($img.Name)" "eval/private/${stem}_$p.json" "reader=vlm&vlm=http://127.0.0.1:8787/api" | Out-Null
    }
  }
} finally { Stop-Wrangler; Stop-Process -Id $site.Id -Force }
node scripts/score_private.mjs
