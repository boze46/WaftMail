param([Parameter(Mandatory)][string]$BundleDirectory)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$installer = @(Get-ChildItem -LiteralPath $BundleDirectory -Filter '*-setup.exe' -File)
if ($installer.Count -ne 1) { throw 'Expected one verified candidate NSIS package.' }
$installDir = Join-Path $env:RUNNER_TEMP 'WaftNotificationQA'
$install = Start-Process -FilePath $installer[0].FullName -ArgumentList "/S /D=$installDir" -Wait -PassThru
if ($install.ExitCode -ne 0) { throw 'Could not install the candidate Waft package.' }
$app = $null
try {
    $app = Start-Process -FilePath (Join-Path $installDir 'Waft.exe') -PassThru
    $deadline = [DateTime]::UtcNow.AddSeconds(40)
    do {
        Start-Sleep -Milliseconds 500
        $app.Refresh()
        if ($app.HasExited) { throw 'Installed Waft stopped during startup.' }
        $window = $app.MainWindowHandle
    } until ($window -ne [IntPtr]::Zero -or [DateTime]::UtcNow -ge $deadline)
    if ($window -eq [IntPtr]::Zero) { throw 'Installed Waft did not open a window.' }
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WaftNotificationWindow {
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
}
'@
    [void][WaftNotificationWindow]::ShowWindowAsync($window, 6)
    $deadline = [DateTime]::UtcNow.AddSeconds(8)
    while (-not [WaftNotificationWindow]::IsIconic($window) -and [DateTime]::UtcNow -lt $deadline) {
        Start-Sleep -Milliseconds 250
    }
    if (-not [WaftNotificationWindow]::IsIconic($window)) { throw 'Waft did not minimize.' }
    $applicationId = 'app.waftmail.desktop'
    $startEntry = Get-StartApps | Where-Object AppID -eq $applicationId
    if (!$startEntry) { throw "The installer did not register application ID $applicationId with Start." }
    Write-Host 'Verified the installed app identity and minimized Waft window.'
    Write-Host "Waft session $($app.SessionId), QA session $([Diagnostics.Process]::GetCurrentProcess().SessionId)"
    Get-Process explorer -ErrorAction SilentlyContinue | Select-Object Id, SessionId | Out-Host
    Get-Service -Name WpnService,WpnUserService* -ErrorAction SilentlyContinue | Select-Object Name, Status | Out-Host
    $probe = Join-Path $PSScriptRoot 'windows-notification-probe/Cargo.toml'
    cargo run --manifest-path $probe --target-dir (Join-Path $env:RUNNER_TEMP 'waft-notification-target')
    if ($LASTEXITCODE -ne 0) { throw 'The native notification probe failed.' }
    if (-not [WaftNotificationWindow]::IsIconic($window)) { throw 'Displaying a toast restored the Waft window.' }
    Write-Host 'Windows Notification Center received a synthetic toast for installed Waft while its window remained minimized.'
} catch {
    Write-Host $_.ScriptStackTrace
    throw
} finally {
    if ($app -and !$app.HasExited) { Stop-Process -Id $app.Id }
    $uninstaller = Join-Path $installDir 'uninstall.exe'
    if (Test-Path -LiteralPath $uninstaller) { Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait }
}
