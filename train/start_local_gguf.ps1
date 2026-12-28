[CmdletBinding()]
param(
    [ValidateSet('Ollama', 'Llama')]
    [string]$Engine = 'Llama',
    [string]$ModelDir = 'E:\soopath_models',
    [string]$BinDir = 'E:\llama.cpp\build\bin\Release',
    [string]$Name = 'soopath-qwen25-3b'
)
$ErrorActionPreference = 'Stop'
$address = '127.0.0.1:11434'
$quant = Join-Path $ModelDir 'soopath-q4_k_m.gguf'
if (-not (Test-Path -LiteralPath $quant)) { throw "Missing $quant" }
Write-Output "OpenAI API http://$address/v1  model $Name"
if ($Engine -eq 'Llama') {
    & "$BinDir\llama-server.exe" -m $quant --host 127.0.0.1 --port 11434 --alias $Name -c 4096
    if ($LASTEXITCODE -ne 0) { throw "llama-server failed ($LASTEXITCODE)" }
} else {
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
}
