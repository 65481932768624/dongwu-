[CmdletBinding()]
param(
    [string]$LlamaDir = 'E:\llama.cpp',
    [string]$BinDir,
    [string]$Venv = 'E:\soopath_train_venv',
    [string]$ModelDir = 'E:\soopath_models',
    [switch]$Merge
)
$ErrorActionPreference = 'Stop'
if (-not $BinDir) { $BinDir = Join-Path $LlamaDir 'build\bin\Release' }
$root = Split-Path $PSScriptRoot -Parent
$merged = Join-Path $ModelDir 'merged'
$f16 = Join-Path $ModelDir 'soopath-f16.gguf'
$matrix = Join-Path $ModelDir 'imatrix.gguf'
$quant = Join-Path $ModelDir 'soopath-q4_k_m.gguf'
$calib = Join-Path $PSScriptRoot 'generated\imatrix_calib.txt'

function Invoke-CheckedProgram {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed ($LASTEXITCODE)" }
}

# Verify the exact calibration file and its Train provenance before quantization.
Push-Location $root
try {
    Invoke-CheckedProgram '.\.venv\Scripts\python.exe' @('eval/check_leakage.py', '--release')
    # llama.cpp b9000 or a compatible build with imatrix --parse-special for ChatML.
    $helpText = & "$BinDir\llama-imatrix.exe" --help | Out-String
    if ($LASTEXITCODE -ne 0 -or $helpText -notmatch '--parse-special\b') {
        throw 'Use llama.cpp b9000 or a compatible llama-imatrix build with --parse-special.'
    }
    if ($Merge) {
        if ($ModelDir -ne 'E:\soopath_models') { throw 'Use the export_merge.yaml default directory with -Merge.' }
        Invoke-CheckedProgram "$Venv\Scripts\llamafactory-cli.exe" @('export', 'train/export_merge.yaml')
    }
    if (-not (Test-Path -LiteralPath "$merged\config.json")) { throw "Missing merged HF model at $merged" }
    Invoke-CheckedProgram "$Venv\Scripts\python.exe" @("$LlamaDir\convert_hf_to_gguf.py", $merged, '--outfile', $f16, '--outtype', 'f16')
    Invoke-CheckedProgram "$BinDir\llama-imatrix.exe" @('-m', $f16, '-f', $calib, '--parse-special', '-o', $matrix)
    Invoke-CheckedProgram "$BinDir\llama-quantize.exe" @('--imatrix', $matrix, $f16, $quant, 'Q4_K_M')
    if (-not (Test-Path -LiteralPath $quant)) { throw 'Quantized GGUF missing' }
    $template = @'
FROM ./soopath-q4_k_m.gguf
TEMPLATE """{{ range .Messages }}<|im_start|>{{ .Role }}
{{ .Content }}<|im_end|>
{{ end }}<|im_start|>assistant
{{ .Response }}<|im_end|>"""
PARAMETER stop "<|im_start|>"
PARAMETER stop "<|im_end|>"
PARAMETER stop "<|endoftext|>"
PARAMETER num_ctx 4096
PARAMETER temperature 0.15
'@
    [IO.File]::WriteAllText((Join-Path $ModelDir 'Modelfile'), $template, [Text.UTF8Encoding]::new($false))
    Write-Output "Ready: $quant"
} finally {
    Pop-Location
}
