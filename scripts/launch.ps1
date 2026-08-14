[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$SillyTavernRoot = Join-Path $ProjectRoot 'app\SillyTavern'
$KoboldExe = Join-Path $ProjectRoot 'runtime\KoboldCpp\koboldcpp.exe'
$LogRoot = Join-Path $ProjectRoot 'runtime\logs'

& (Join-Path $PSScriptRoot 'install.ps1')

$Model = Get-ChildItem -Path @($ProjectRoot, (Join-Path $ProjectRoot 'models')) -Filter '*.gguf' -File -ErrorAction SilentlyContinue |
    Sort-Object Length -Descending |
    Select-Object -First 1
if (-not $Model) { throw '未找到 GGUF 模型。请将模型放入项目根目录或 models 目录。' }

New-Item -ItemType Directory -Force -Path $LogRoot | Out-Null

function Test-HttpEndpoint([string]$Url) {
    try {
        $Response = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 2
        return $Response.StatusCode -ge 200 -and $Response.StatusCode -lt 500
    } catch {
        return $false
    }
}

function Get-LanAddress {
    $DefaultRoute = Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
        Sort-Object RouteMetric, InterfaceMetric |
        Select-Object -First 1
    if (-not $DefaultRoute) { return $null }
    return Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $DefaultRoute.InterfaceIndex -AddressState Preferred -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
        Select-Object -ExpandProperty IPAddress -First 1
}

function Ensure-LanFirewallRule {
    try {
        $Rule = Get-NetFirewallRule -DisplayName 'GALGAME Local Network' -ErrorAction SilentlyContinue
        if ($Rule) {
            $Rule | Set-NetFirewallRule -Enabled True -Profile Any -Direction Inbound -Action Allow | Out-Null
            $Rule | Get-NetFirewallPortFilter | Set-NetFirewallPortFilter -Protocol TCP -LocalPort 8000 -RemotePort Any | Out-Null
            $Rule | Get-NetFirewallAddressFilter | Set-NetFirewallAddressFilter -LocalAddress Any -RemoteAddress LocalSubnet | Out-Null
        } else {
            New-NetFirewallRule -DisplayName 'GALGAME Local Network' -Enabled True -Profile Any -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8000 -RemoteAddress LocalSubnet | Out-Null
        }
    } catch {
        Write-Warning '无法自动更新 Windows 防火墙。请以管理员身份运行 GALGAME.bat 后重试。'
    }
}

if (-not (Test-HttpEndpoint 'http://127.0.0.1:5001/api/v1/model')) {
    $GpuNames = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name)
    $KoboldArgs = @('--model', $Model.FullName, '--port', '5001', '--host', '127.0.0.1', '--contextsize', '8192', '--gpulayers', '99', '--quiet')
    if ($GpuNames -match 'NVIDIA') {
        $KoboldArgs += '--usecuda'
        Write-Host '[GALGAME] 检测到 NVIDIA GPU，使用 CUDA。'
    } elseif ($GpuNames -match 'AMD|Radeon|Intel Arc') {
        $KoboldArgs += '--usevulkan'
        Write-Host '[GALGAME] 检测到 Vulkan GPU。'
    } else {
        $KoboldArgs = $KoboldArgs | Where-Object { $_ -notin @('--gpulayers', '99') }
        Write-Host '[GALGAME] 未检测到可用独立 GPU，使用 CPU。'
    }
    Write-Host "[GALGAME] 启动模型: $($Model.Name)"
    Start-Process -FilePath $KoboldExe -ArgumentList $KoboldArgs -WorkingDirectory (Split-Path $KoboldExe -Parent) -WindowStyle Hidden -RedirectStandardOutput (Join-Path $LogRoot 'koboldcpp.out.log') -RedirectStandardError (Join-Path $LogRoot 'koboldcpp.err.log')

    $Ready = $false
    for ($Attempt = 0; $Attempt -lt 180; $Attempt++) {
        if (Test-HttpEndpoint 'http://127.0.0.1:5001/api/v1/model') { $Ready = $true; break }
        Start-Sleep -Seconds 1
    }
    if (-not $Ready) { throw "KoboldCpp 启动超时。请查看 $LogRoot\koboldcpp.err.log" }
}

Ensure-LanFirewallRule

if (-not (Test-HttpEndpoint 'http://127.0.0.1:8000')) {
    Write-Host '[GALGAME] 启动 SillyTavern...'
    Start-Process -FilePath 'node' -ArgumentList @('server.js', '--port', '8000', '--listen') -WorkingDirectory $SillyTavernRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $LogRoot 'sillytavern.out.log') -RedirectStandardError (Join-Path $LogRoot 'sillytavern.err.log')
    $Ready = $false
    for ($Attempt = 0; $Attempt -lt 90; $Attempt++) {
        if (Test-HttpEndpoint 'http://127.0.0.1:8000') { $Ready = $true; break }
        Start-Sleep -Seconds 1
    }
    if (-not $Ready) { throw "SillyTavern 启动超时。请查看 $LogRoot\sillytavern.err.log" }
}

$Url = 'http://127.0.0.1:8000/?galgame=1'
Write-Host "[GALGAME] 已就绪: $Url"
$LanAddress = Get-LanAddress
if ($LanAddress) {
    Write-Host "[GALGAME] 手机访问: http://${LanAddress}:8000/?galgame=1"
    Write-Host '[GALGAME] 手机与电脑需要连接同一个 Wi-Fi。'
}
Start-Process $Url
