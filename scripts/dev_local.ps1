# 方式A（画面＋中継サーバー）をこのPCだけで動かす（デプロイしない）。Workers AI は Cloudflare 上のモデルを呼ぶ。
# wrangler.toml は公開用の値なので、ローカル試験用に上書きする: Turnstile 省略・回数上限の緩和・別ポートの画面を許可
# 使い方: powershell -File scripts/dev_local.ps1 [-Port 8790] [-Provider cf-qwen]
param([int]$Port = 8790, [string]$Provider = "cf-qwen")
$root = Split-Path -Parent $PSScriptRoot
Set-Location (Join-Path $root "worker")
npx wrangler dev --ip 127.0.0.1 --port $Port `
  --var PROVIDER:$Provider --var ALLOW_NO_TURNSTILE:true --var TURNSTILE_SITE_KEY: `
  --var PER_IP_DAILY:500 --var GLOBAL_DAILY:500 --var ALLOWED_ORIGINS:http://127.0.0.1:8765
