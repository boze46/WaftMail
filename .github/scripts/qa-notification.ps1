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
    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime] | Out-Null
    [Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType=WindowsRuntime] | Out-Null
    [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType=WindowsRuntime] | Out-Null
    $xml = [Windows.Data.Xml.Dom.XmlDocument]::new()
    $xml.LoadXml('<toast><visual><binding template="ToastGeneric"><text>Waft</text><text>Synthetic new-mail notification</text></binding></visual></toast>')
    $toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
    $toast.Tag = 'waft-qa-0213'
    $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($applicationId)
    if ([string]$notifier.Setting -ne 'Enabled') { throw "Windows toast setting is $($notifier.Setting)." }
    $notifier.Show($toast)
    Write-Host 'The Windows shell accepted the synthetic Waft toast.'
    $history = [Windows.UI.Notifications.ToastNotificationManager]::History
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    do {
        Start-Sleep -Milliseconds 500
        $record = @($history.GetHistory($applicationId) | Where-Object Tag -eq $toast.Tag)
    } until ($record.Count -eq 1 -or [DateTime]::UtcNow -ge $deadline)
    if ($record.Count -ne 1) { throw 'The synthetic Waft toast did not arrive in Windows Notification Center.' }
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
