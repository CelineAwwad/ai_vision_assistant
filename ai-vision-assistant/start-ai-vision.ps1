param([switch]$Web)
$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot
$vlm = Join-Path $env:USERPROFILE 'Documents\Codex\vlm-local'
function Quote-Literal([string]$value) { return "'" + $value.Replace("'", "''") + "'" }
function Open-Terminal([string]$title, [string]$directory, [string]$command) {
    $script = '$Host.UI.RawUI.WindowTitle = ' + (Quote-Literal $title) + '; Set-Location -LiteralPath ' + (Quote-Literal $directory) + '; ' + $command
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
    Start-Process powershell.exe -ArgumentList @('-NoExit', '-EncodedCommand', $encoded) -WindowStyle Normal
}
function Port-InUse([int]$port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try { $client.Connect('127.0.0.1', $port); return $true } catch { return $false } finally { $client.Dispose() }
}
function Wait-Health([string]$url, [int]$seconds) {
    $until = (Get-Date).AddSeconds($seconds)
    do {
        try { $response = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 3; if ($response.StatusCode -eq 200) { return } } catch {}
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $until)
    throw "Service did not become ready: $url. Check its terminal and rerun this launcher."
}
try {
    foreach ($file in @("$project\backend\.venv\Scripts\python.exe", "$vlm\runtime\llama-server.exe", "$vlm\Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf", "$vlm\mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf")) {
        if (!(Test-Path -LiteralPath $file)) { throw "Missing required file: $file" }
    }
    Get-Command docker.exe, npm.cmd -ErrorAction Stop | Out-Null
    docker info *> $null
    if ($LASTEXITCODE -ne 0) { throw 'Open Docker Desktop, wait for its engine, then run this launcher again.' }
    docker start ai-vision-db
    if ($LASTEXITCODE -ne 0) { throw 'Could not start ai-vision-db. Check Docker Desktop.' }
    Open-Terminal 'AI Vision - Database' $project 'docker logs --tail 30 --follow ai-vision-db'
    if (!(Port-InUse 8082)) {
        Open-Terminal 'AI Vision - Qwen' $vlm '.\runtime\llama-server.exe -m .\Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf --mmproj .\mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf -ngl 99 --ctx-size 2048 --parallel 1 --alias qwen2.5-vl-3b --host 127.0.0.1 --port 8082'
    } else { Write-Host 'Port 8082 is already in use; checking its health instead of starting another Qwen.' }
    Wait-Health 'http://127.0.0.1:8082/health' 180
    if (!(Port-InUse 8000)) {
        Open-Terminal 'AI Vision - Backend' "$project\backend" '.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000'
    }
    Wait-Health 'http://127.0.0.1:8000/health' 90
    $health = Invoke-RestMethod 'http://127.0.0.1:8000/health'
    if ($health.service -ne 'ai-vision-backend') { throw 'Port 8000 belongs to a different service.' }
    if (!(Port-InUse 8081)) {
        Open-Terminal 'AI Vision - Expo Go' "$project\mobile" 'npm.cmd start -- --lan --port 8081'
    } else { Write-Host 'Port 8081 is already in use. Use the existing Expo terminal, or stop that service and rerun.' }
    if ($Web) {
        if (!(Port-InUse 5173)) { Open-Terminal 'AI Vision - Dashboard' "$project\web" 'npm.cmd run dev -- --port 5173 --strictPort' }
        else { Write-Host 'Port 5173 is already in use; not starting another dashboard.' }
    }
    Write-Host 'Startup complete. Scan the QR code in the Expo terminal. Stop services with Ctrl+C in their terminals.'
    Write-Host 'Database keeps running after closing its logs. Stop it with: docker stop ai-vision-db'
} catch { Write-Host $_ -ForegroundColor Red; exit 1 }
