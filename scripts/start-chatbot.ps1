param(
  [string]$DataDir = $env:TTHC_DATA_DIR
)

$ErrorActionPreference = 'Stop'
$service = Join-Path $PSScriptRoot '..\services\tthc-chatbot'
if (-not $DataDir) { $DataDir = $service }
$env:TTHC_DATA_DIR = (Resolve-Path -LiteralPath $DataDir).Path
$env:PYTHONUTF8 = '1'

Push-Location $service
try {
  $python = '.\.venv\Scripts\python.exe'
  if (-not (Test-Path -LiteralPath $python)) {
    & python -m venv .venv
    if ($LASTEXITCODE -ne 0) { throw 'Không tạo được môi trường Python.' }
  }
  & $python -m pip install -r requirements.txt
  if ($LASTEXITCODE -ne 0) { throw 'Không cài được các thư viện chatbot.' }
  & $python -m uvicorn api:app --host 127.0.0.1 --port 8001 --workers 1
  if ($LASTEXITCODE -ne 0) { throw 'Dịch vụ chatbot đã dừng do lỗi.' }
} finally {
  Pop-Location
}
