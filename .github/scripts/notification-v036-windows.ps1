param([Parameter(Mandatory)][string]$BundleDirectory)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Expected an isolated Actions runner.' }
$database = Join-Path $env:APPDATA 'app.waftmail.desktop\waftmail.sqlite'
if (Test-Path -LiteralPath $database) { throw 'Expected an empty Waft profile.' }
$report = $env:WAFT_NOTIFICATION_QA_DIR
$screen = (New-Item -ItemType Directory -Path (Join-Path $report 'screen') -Force).FullName
$installDir = Join-Path $env:RUNNER_TEMP 'WaftNotificationV036'
$installer = @(Get-ChildItem -LiteralPath $BundleDirectory -Filter '*-setup.exe' -File)
if ($installer.Count -ne 1) { throw 'Expected one candidate installer.' }
$install = Start-Process $installer[0].FullName -ArgumentList "/S /D=$installDir" -Wait -PassThru
if ($install.ExitCode -ne 0) { throw 'Candidate installation failed.' }
$app = $null
try {
    # Inspect the actual shortcut as well as the shell's asynchronously indexed app list.
    $identityLog = Join-Path $report 'windows-identity.log'
    try {
        $shell = New-Object -ComObject Shell.Application
        foreach ($menu in @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms'))) {
            if (!$menu -or !(Test-Path -LiteralPath $menu)) { continue }
            Get-ChildItem -LiteralPath $menu -Filter 'Waft*.lnk' -Recurse -File | ForEach-Object {
                $shortcut = $shell.NameSpace($_.DirectoryName).ParseName($_.Name)
                $id = $shortcut.ExtendedProperty('System.AppUserModel.ID')
                Add-Content $identityLog "shortcut=$($_.Name) app_id=$id"
            }
        }
    } catch {
        Add-Content $identityLog "shortcut_inspection_error=$($_.Exception.Message)"
    }
    $entry = Get-StartApps | Where-Object AppID -eq 'app.waftmail.desktop'
    Add-Content $identityLog "start_apps_initial=$([bool]$entry)"
    $settingsPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings'
    foreach ($key in @($settingsPath, "$settingsPath\app.waftmail.desktop")) {
        if (Test-Path $key) {
            Get-ItemProperty $key | Format-List Enabled, ShowBanner, SoundFile, ShowInActionCenter, NOC_GLOBAL_SETTING_TOASTS_ENABLED | Out-String | Add-Content (Join-Path $report 'windows-settings.log')
        }
    }
    Add-Type -AssemblyName System.Drawing
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public class WaftSystemState {
    [DllImport("shell32.dll")]
    public static extern int SHQueryUserNotificationState(out int state);
}
'@
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $state = 0
    $status = [WaftSystemState]::SHQueryUserNotificationState([ref]$state)
    Add-Content $identityLog "notification_display_state=$state hresult=$status"
    $app = Start-Process (Join-Path $installDir 'Waft.exe') -PassThru -RedirectStandardOutput (Join-Path $report 'app.log') -RedirectStandardError (Join-Path $report 'app-error.log')
    $log = Join-Path $report 'inbox-notification.log'
    $startup = [DateTime]::UtcNow.AddSeconds(30)
    while ([DateTime]::UtcNow -lt $startup) {
        if ((Test-Path $log) -and (Select-String -Path $log -SimpleMatch 'window_minimized=true' -Quiet)) { break }
        $app.Refresh()
        if ($app.HasExited) { throw 'Waft exited before the probe.' }
        Start-Sleep -Milliseconds 200
    }
    for ($frame = 0; $frame -lt 32; $frame++) {
        $app.Refresh()
        if ($app.HasExited) { throw 'Waft exited during the probe.' }
        $bitmap = [Drawing.Bitmap]::new($bounds.Width, $bounds.Height)
        $context = [Drawing.Graphics]::FromImage($bitmap)
        try {
            $context.CopyFromScreen($bounds.Location, [Drawing.Point]::Empty, $bounds.Size)
            $bitmap.Save((Join-Path $screen ('{0:D2}.png' -f $frame)), [Drawing.Imaging.ImageFormat]::Png)
            Add-Content (Join-Path $report 'frames.tsv') ("{0:D2}`t{1}" -f $frame, [DateTimeOffset]::UtcNow.ToUnixTimeSeconds())
        } catch {
            Write-Warning 'Desktop screenshots are unavailable in this session.'
            break
        } finally {
            $context.Dispose()
            $bitmap.Dispose()
        }
        Start-Sleep -Milliseconds 400
    }
    $deadline = [DateTime]::UtcNow.AddSeconds(25)
    while ([DateTime]::UtcNow -lt $deadline) {
        if ((Test-Path $log) -and (Select-String -Path $log -SimpleMatch 'fixture_completed=true' -Quiet)) { break }
        Start-Sleep -Milliseconds 500
    }
    Get-Content $log
    $entry = Get-StartApps | Where-Object AppID -eq 'app.waftmail.desktop'
    Add-Content $identityLog "start_apps_after_launch=$([bool]$entry)"
    Get-Content $identityLog
    foreach ($expected in @('initial_sync_announced=false', 'window_minimized=true', 'incremental_mail_committed=true', 'incremental_mail_announced=true', 'fixture_completed=true')) {
        if (!(Select-String -Path $log -SimpleMatch $expected -Quiet)) { throw "Missing evidence: $expected" }
    }
    cargo run --manifest-path .github/scripts/notification-v036-history/Cargo.toml --target-dir (Join-Path $env:RUNNER_TEMP 'waft-notification-history') | Tee-Object (Join-Path $report 'windows-history.log')
    if ($LASTEXITCODE -ne 0) { throw 'Windows history query could not run.' }
    if (!(Select-String -Path (Join-Path $report 'windows-history.log') -SimpleMatch 'windows_history=received explicit_silent=false popup_suppressed=false' -Quiet)) {
        throw 'The native toast was missing, silent, or marked to suppress the pop-up.'
    }
    cargo run --manifest-path .github/scripts/notification-v036-history/Cargo.toml --target-dir (Join-Path $env:RUNNER_TEMP 'waft-notification-history') -- --control
    if ($LASTEXITCODE -ne 0) { throw 'Native control did not run.' }
    for ($frame = 0; $frame -lt 14; $frame++) {
        $bitmap = [Drawing.Bitmap]::new($bounds.Width, $bounds.Height)
        $context = [Drawing.Graphics]::FromImage($bitmap)
        try {
            $context.CopyFromScreen($bounds.Location, [Drawing.Point]::Empty, $bounds.Size)
            $bitmap.Save((Join-Path $screen ('control-{0:D2}.png' -f $frame)), [Drawing.Imaging.ImageFormat]::Png)
        } finally {
            $context.Dispose()
            $bitmap.Dispose()
        }
        Start-Sleep -Milliseconds 375
    }
} finally {
    if ($app -and !$app.HasExited) { Stop-Process -Id $app.Id }
    $uninstaller = Join-Path $installDir 'uninstall.exe'
    if (Test-Path -LiteralPath $uninstaller) { Start-Process $uninstaller -ArgumentList '/S' -Wait }
}
