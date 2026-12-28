[CmdletBinding()]
param(
    [ValidateSet('Llama', 'Ollama')] [string]$Engine = 'Llama',
    [ValidateSet('Auto', 'SplitLora', 'Merged', 'Base')] [string]$Mode = 'Auto',
    [ValidateSet('Auto', 'Vulkan', 'CPU')] [string]$Accelerator = 'Auto',
    [string]$Device = '',
    [int]$GpuLayers = 99,
    [int]$ContextSize = 4096,
    [ValidateRange(1,65535)] [int]$Port = 11434,
    [string]$ModelDir = 'E:\soopath_models',
    [string]$BinDir = '',
    [string]$Name = 'soopath-3b',
    [switch]$Warmup
)
$ErrorActionPreference = 'Stop'
$address = "127.0.0.1:$Port"
$quant = Join-Path $ModelDir 'soopath-q4_k_m.gguf'
Write-Output "OpenAI API http://$address/v1  model $Name"
if ($Engine -eq 'Ollama') {
    if (-not (Test-Path -LiteralPath $quant)) { throw "Missing $quant" }
    $previousHost = $env:OLLAMA_HOST
    try {
        $env:OLLAMA_HOST = $address
        $ollama = (Get-Command ollama.exe -CommandType Application -ErrorAction Stop).Source
        $file = Join-Path $ModelDir 'Modelfile'
        if (-not (Test-Path -LiteralPath $file)) { throw "Missing $file" }
        try {
            Invoke-RestMethod "http://$address/api/version" -TimeoutSec 2 | Out-Null
        } catch {
            $server = Start-Process -FilePath $ollama -ArgumentList 'serve' -WindowStyle Hidden -PassThru
            foreach ($attempt in 1..30) {
                if ($server.HasExited) { throw 'Ollama stopped. Check whether the port is already in use.' }
                Start-Sleep -Seconds 1
                try {
                    Invoke-RestMethod "http://$address/api/version" -TimeoutSec 1 | Out-Null
                    break
                } catch {
                    if ($attempt -eq 30) { throw 'Ollama did not start in time' }
                }
            }
        }
        & $ollama create $Name -f $file
        if ($LASTEXITCODE -ne 0) { throw "ollama create failed ($LASTEXITCODE)" }
        Invoke-RestMethod "http://$address/v1/models" -TimeoutSec 5 | Out-Null
    } finally {
        $env:OLLAMA_HOST = $previousHost
    }
    return
}

function Select-VulkanDevice([string[]]$Lines) {
    $available = foreach ($line in $Lines) {
        if ($line -match '^\s*(Vulkan\d+):\s*(.+?)\s+\((\d+)\s*MiB') {
            $id, $label, $vram = $Matches[1], $Matches[2], [int]$Matches[3]
            $discrete = $label -match 'NVIDIA|RTX|GTX|Radeon\s+RX|\bArc\b'
            [pscustomobject]@{ Id=$id; Discrete=$discrete; VRAM=$vram }
        }
    }
    $available | Sort-Object -Property Discrete,VRAM -Descending | Select-Object -First 1 -ExpandProperty Id
}

$base = Join-Path $ModelDir 'base-q4_k_m.gguf'
$lora = Join-Path $ModelDir 'soopath-planner-lora-f16.gguf'
if ($Mode -eq 'Auto') {
    $Mode = if ((Test-Path -LiteralPath $base) -and (Test-Path -LiteralPath $lora)) { 'SplitLora' } else { 'Merged' }
}
$model = if ($Mode -eq 'Merged') { $quant } else { $base }
if (-not (Test-Path -LiteralPath $model)) { throw "Missing $model" }
if ($Mode -eq 'SplitLora' -and -not (Test-Path -LiteralPath $lora)) { throw "Missing $lora" }

$cpu = 'E:\llama.cpp\build\bin\Release'
$vulkan = 'E:\llama.cpp\build\bin\Vulkan'
if ($BinDir) {
    if ($Accelerator -eq 'CPU' -or -not (Test-Path (Join-Path $BinDir 'ggml-vulkan.dll'))) { $cpu = $BinDir }
    $vulkan = $BinDir
}
$gpuExe = Join-Path $vulkan 'llama-server.exe'
$gpu = $false
if ($Accelerator -ne 'CPU' -and (Test-Path $gpuExe) -and (Test-Path (Join-Path $vulkan 'ggml-vulkan.dll'))) {
    try {
        $devices = & $gpuExe --list-devices 2>&1
        if ($LASTEXITCODE -eq 0) {
            if (!$Device) { $Device = Select-VulkanDevice $devices }
            $gpu = [bool]$Device
        }
    } catch { Write-Warning 'Vulkan discovery failed. Trying CPU.' }
}

function Invoke-LocalWarmup {
    $headers = @{ ContentType = 'application/json'; Method = 'Post'; TimeoutSec = 75 }
    if ($Mode -eq 'SplitLora') {
        try {
            Invoke-RestMethod "http://$address/lora-adapters" @headers -Body '[{"id":0,"scale":0.0}]' | Out-Null
        } catch {
            $status = [int]$_.Exception.Response.StatusCode
            if ($status -notin 404, 405, 501) { throw }
            Write-Warning "Adapter switching unsupported (HTTP $status). Continuing model warmup."
        }
    }
    $body = @{ model=$Name; messages=@(@{role='user';content='Hi'}); max_tokens=4 } | ConvertTo-Json -Depth 5
    $timer = [Diagnostics.Stopwatch]::StartNew()
    Invoke-RestMethod "http://$address/v1/chat/completions" @headers -Body $body | Out-Null
    Write-Output "Warmup $($timer.ElapsedMilliseconds) ms"
}

# Never adopt a listener that belongs to a different application.
$probe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
try { $probe.ExclusiveAddressUse = $true; $probe.Start() } finally { $probe.Stop() }
while ($true) {
    $server = $null
    $ready = $false
    try {
        $exe = if ($gpu) { $gpuExe } else { Join-Path $cpu 'llama-server.exe' }
        $launch = @('-m', ('"{0}"' -f $model), '--host', '127.0.0.1', '--port', $Port, '--alias', $Name,
                    '-c', $ContextSize, '-np', 1)
        if ($Mode -eq 'SplitLora') { $launch += @('--lora', ('"{0}"' -f $lora), '--lora-init-without-apply') }
        if ($gpu) { $launch += @('--device', $Device, '-ngl', $GpuLayers, '-fa', 'on') }
        else { $launch += @('-ngl', 0) }
        Write-Output "Launching $Mode $exe $launch"
        $server = Start-Process -FilePath $exe -ArgumentList $launch -WindowStyle Hidden -PassThru
        foreach ($attempt in 1..90) {
            if ($server.HasExited) { throw "llama-server exited ($($server.ExitCode))" }
            try {
                $health = Invoke-RestMethod "http://$address/health" -TimeoutSec 1
                if ($health.status -eq 'ok' -and !$server.HasExited) { $ready = $true; break }
            } catch { Start-Sleep -Milliseconds 500 }
        }
        if (!$ready) { throw 'Health check failed' }
        Write-Output 'AGENT_BACKEND=local_gguf'
        Write-Output "AGENT_BASE_URL=http://$address/v1"
        Write-Output "AGENT_MODEL=$Name"
        if ($Mode -eq 'SplitLora') { Write-Output 'AGENT_PLANNER_LORA_ID=0' }
        else { Write-Output 'AGENT_PLANNER_LORA_ID=-1' }
        if (!$gpu) { Write-Output 'AGENT_TIMEOUT_PROFILE=cpu' }
        if ($Warmup) { Invoke-LocalWarmup }
        while (!$server.HasExited) { Start-Sleep -Milliseconds 500 }
        if ($server.ExitCode -ne 0) { throw "llama-server failed ($($server.ExitCode))" }
        break
    } catch {
        if (!$gpu -or $ready) { throw }
        Write-Warning "Vulkan failed. Retrying with CPU. $_"
        $gpu = $false
    } finally {
        if ($server -and !$server.HasExited) {
            Stop-Process -InputObject $server -Force
            $server.WaitForExit()
        }
    }
}
