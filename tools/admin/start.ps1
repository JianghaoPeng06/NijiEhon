param([switch]$CreateShortcut, [switch]$NoBrowser)

$ErrorActionPreference = 'Stop'

if ($CreateShortcut) {
    $desktop = [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
    if (-not (Test-Path -LiteralPath $desktop -PathType Container)) { throw 'Windows Desktop folder is unavailable.' }
    $shortcutPath = Join-Path $desktop "NijiEhon $([char]0x540E)$([char]0x53F0).lnk"
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = Join-Path $PSHOME 'powershell.exe'
    $shortcut.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}"' -f $PSCommandPath
    $shortcut.WorkingDirectory = $PSScriptRoot
    $icon = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\assets\favicon.ico'))
    $shortcut.IconLocation = "$icon,0"
    $shortcut.Description = 'NijiEhon website administration'
    $shortcut.Save()
    Write-Output $shortcutPath
    return
}

function Get-AdminHealth([string]$Url) {
    try {
        return Invoke-RestMethod -Uri ($Url + 'api/health') -TimeoutSec 1
    }
    catch { return $null }
}

$lock = $null
$locked = $false
try {
    $adminPort = if ($env:NIJIEHON_ADMIN_PORT) { [int]$env:NIJIEHON_ADMIN_PORT } else { 5621 }
    if ($adminPort -lt 1 -or $adminPort -gt 65535) { throw '请将 NIJIEHON_ADMIN_PORT 设为 1 到 65535 之间的端口。' }
    $url = "http://127.0.0.1:$adminPort/"
    $workspace = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
    $lock = [Threading.Mutex]::new($false, "Local\NijiEhon.Admin.$adminPort")
    try {
        $locked = $lock.WaitOne(12000)
    }
    catch [Threading.AbandonedMutexException] { $locked = $true }
    if (-not $locked) { throw "另一个启动窗口还在打开 $url，请稍后再试。" }
    $health = Get-AdminHealth $url
    if (-not $health) {
        $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
        if ($listeners | Where-Object { $_.Port -eq $adminPort -and $_.Address.ToString() -in @('127.0.0.1','0.0.0.0') }) {
            $deadline = [DateTime]::UtcNow.AddSeconds(5)
            do {
                $health = Get-AdminHealth $url
                if ($health) { break }
                Start-Sleep -Milliseconds 200
            } while ([DateTime]::UtcNow -lt $deadline)
            if (-not $health) { throw "端口 ${adminPort} 已有人监听，但后台没有响应。如果正在生成网站，请稍后再试。" }
        }
    }
    if ($health -and $health.service -ne 'nijiehon-admin') { throw "端口 ${adminPort} 正由其他服务使用。" }
    if ($health -and $health.workspace -ne $workspace) { throw "端口 ${adminPort} 正在运行另一份仓库的后台：$($health.workspace)" }
    $node = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $node) { throw '找不到 Node.js。请安装 Node.js 22 LTS 或更新版本后再打开后台。' }
    $version = & $node.Source --version
    if ($LASTEXITCODE -ne 0 -or $version -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 22) {
        throw "当前 Node.js 版本为 $version。请安装 Node.js 22 LTS 或更新版本。"
    }
    $expectedRuntime = & $node.Source (Join-Path $PSScriptRoot 'runtime.mjs') --print-admin-version
    if ($LASTEXITCODE -ne 0 -or $expectedRuntime -notmatch '^[a-f0-9]{64}$') { throw '无法读取后台版本，请检查仓库文件。' }

    if ($health -and $health.runtime -ne $expectedRuntime) {
        $listener = Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $adminPort -State Listen
        $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
        if (-not $owner -or $owner.Name -ne 'node.exe' -or $owner.CommandLine -notmatch '(?:^|[\\/"\s])server\.mjs(?:["\s]|$)' -or
            ($health.pid -and $health.pid -ne $owner.ProcessId)) {
            throw "端口 ${adminPort} 的后台进程无法确认，已保留该进程。"
        }
        Stop-Process -Id $owner.ProcessId
        Wait-Process -Id $owner.ProcessId -Timeout 5 -ErrorAction SilentlyContinue
        $health = $null
    }
    if (-not $health) {
        $local = Join-Path $PSScriptRoot '.local'
        [IO.Directory]::CreateDirectory($local) | Out-Null
        $stdout = Join-Path $local "startup-$adminPort.stdout.log"
        $stderr = Join-Path $local "startup-$adminPort.stderr.log"
        $server = Start-Process -FilePath $node.Source -ArgumentList 'server.mjs' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
        $deadline = [DateTime]::UtcNow.AddSeconds(8)
        do {
            if ($server.HasExited) { break }
            $health = Get-AdminHealth $url
            if ($health -and $health.service -eq 'nijiehon-admin') { break }
            Start-Sleep -Milliseconds 200
        } while ([DateTime]::UtcNow -lt $deadline)
        if (-not $health -or $health.service -ne 'nijiehon-admin') {
            $details = Get-Content -LiteralPath $stderr -Tail 20 | Out-String
            if ($details -match 'EADDRINUSE') { throw "端口 ${adminPort} 已被占用。请关闭占用端口的进程后重试。" }
            if ($details -match 'ERR_MODULE_NOT_FOUND') { throw '后台依赖未安装。请在仓库根目录运行 npm ci --prefix tools/admin，再打开后台。' }
            $firstError = ($details -split '\r?\n' | Where-Object { $_ -match '(Error|Exception):' } | Select-Object -First 1)
            throw "后台未能在 $url 启动。`n$firstError`n日志文件 $stderr"
        }
    }
    if ($health.workspace -ne $workspace) { throw "端口 ${adminPort} 正在运行另一份仓库的后台：$($health.workspace)" }
    if ($health.runtime -ne $expectedRuntime) { throw '后台文件在启动期间发生变动，请重新打开后台。' }
    if ($NoBrowser) { Write-Output $url }
    else { Start-Process -FilePath $url }
}
catch {
    $message = $_.Exception.Message
    [Console]::Error.WriteLine($message)
    if (-not $NoBrowser) {
        Add-Type -AssemblyName PresentationFramework
        [System.Windows.MessageBox]::Show($message, 'NijiEhon Admin') | Out-Null
    }
    exit 1
}
finally {
    if ($locked) { $lock.ReleaseMutex() }
    if ($lock) { $lock.Dispose() }
}
