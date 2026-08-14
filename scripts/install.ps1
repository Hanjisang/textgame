[CmdletBinding()]
param(
    [switch]$SkipRuntimeDownload
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$SillyTavernRoot = Join-Path $ProjectRoot 'app\SillyTavern'
$KoboldRoot = Join-Path $ProjectRoot 'runtime\KoboldCpp'
$ExtensionSource = Join-Path $ProjectRoot 'extension\GALGAME'
$ExtensionTarget = Join-Path $SillyTavernRoot 'public\scripts\extensions\third-party\GALGAME'

Write-Host '[GALGAME] 检查 SillyTavern...'
if (-not (Test-Path (Join-Path $SillyTavernRoot 'server.js'))) {
    New-Item -ItemType Directory -Force -Path (Split-Path $SillyTavernRoot -Parent) | Out-Null
    git clone --depth 1 https://github.com/SillyTavern/SillyTavern.git $SillyTavernRoot
    if ($LASTEXITCODE -ne 0) { throw 'SillyTavern 下载失败。' }
}

if (-not (Test-Path (Join-Path $SillyTavernRoot 'node_modules'))) {
    Write-Host '[GALGAME] 安装 SillyTavern 依赖...'
    & npm --prefix $SillyTavernRoot install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'SillyTavern 依赖安装失败。' }
}

& node (Join-Path $PSScriptRoot 'configure-sillytavern.mjs') $SillyTavernRoot
if ($LASTEXITCODE -ne 0) { throw 'SillyTavern 局域网配置失败。' }

Write-Host '[GALGAME] 安装扩展与 Prompt...'
New-Item -ItemType Directory -Force -Path $ExtensionTarget | Out-Null
Copy-Item -Path (Join-Path $ExtensionSource '*') -Destination $ExtensionTarget -Recurse -Force
Copy-Item -Path (Join-Path $ProjectRoot 'prompts') -Destination $ExtensionTarget -Recurse -Force

$PresetTarget = Join-Path $SillyTavernRoot 'data\default-user\KoboldAI Settings'
New-Item -ItemType Directory -Force -Path $PresetTarget | Out-Null
Get-ChildItem (Join-Path $ProjectRoot 'presets') -Filter 'GALGAME-*.json' |
    Where-Object { $_.Name -ne 'GALGAME-Director.json' } |
    Copy-Item -Destination $PresetTarget -Force

Write-Host '[GALGAME] 准备 Director Character...'
& node (Join-Path $PSScriptRoot 'create-director-card.mjs') $SillyTavernRoot (Join-Path $ProjectRoot 'presets\GALGAME-Director.json')
if ($LASTEXITCODE -ne 0) { throw 'Director Character 生成失败。' }

New-Item -ItemType Directory -Force -Path $KoboldRoot | Out-Null
$KoboldExe = Join-Path $KoboldRoot 'koboldcpp.exe'
if (-not $SkipRuntimeDownload -and -not (Test-Path $KoboldExe)) {
    Write-Host '[GALGAME] 下载 KoboldCpp...'
    $Release = Invoke-RestMethod -UseBasicParsing 'https://api.github.com/repos/LostRuins/koboldcpp/releases/latest'
    $Asset = $Release.assets | Where-Object { $_.name -eq 'koboldcpp.exe' } | Select-Object -First 1
    if (-not $Asset) { throw 'KoboldCpp Windows 发行包不存在。' }
    Invoke-WebRequest -UseBasicParsing $Asset.browser_download_url -OutFile $KoboldExe
}

Write-Host '[GALGAME] 安装完成。'
