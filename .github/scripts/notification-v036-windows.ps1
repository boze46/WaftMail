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
$taskName = 'WaftNotificationTest'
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
    $deadline = [DateTime]::UtcNow.AddSeconds(25)
    do {
        $entry = Get-StartApps | Where-Object AppID -eq 'app.waftmail.desktop'
        if ($entry) { break }
        Start-Sleep -Milliseconds 450
    } until ([DateTime]::UtcNow -gt $deadline)
    Add-Content $identityLog "start_apps_before_launch=$([bool]$entry)"
    $settingsPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings'
    foreach ($key in @($settingsPath, "$settingsPath\app.waftmail.desktop")) {
        if (Test-Path $key) {
            Get-ItemProperty $key | Format-List Enabled, ShowBanner, SoundFile, ShowInActionCenter, NOC_GLOBAL_SETTING_TOASTS_ENABLED | Out-String | Add-Content (Join-Path $report 'windows-settings.log')
        }
    }
    Add-Type -AssemblyName System.Drawing
    Add-Type -AssemblyName System.Windows.Forms
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $cli = Join-Path $PSHOME 'powershell.exe'
    $launch = Join-Path $report 'launch-limited.ps1'
    @'
param([string]$InstallDir, [string]$Report)
$env:GITHUB_ACTIONS = 'true'
$env:WAFT_NOTIFICATION_QA_DIR = $Report
$env:RUNNER_TEMP = Split-Path -Parent $Report
$env:RUST_LOG = 'waftmail_lib::mail_notifications=debug'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$token = [Security.Principal.WindowsPrincipal]::new($identity)
"app_token_elevated=$($token.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))" |
    Set-Content -Encoding utf8 (Join-Path $Report 'launch-token.log')
Start-Process -FilePath (Join-Path $InstallDir 'Waft.exe') -Wait -RedirectStandardOutput (Join-Path $Report 'app.log') -RedirectStandardError (Join-Path $Report 'app-error.log')
'@ | Set-Content -Encoding utf8 $launch
    $arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$launch`" -InstallDir `"$installDir`" -Report `"$report`""
    $action = New-ScheduledTaskAction -Execute $cli -Argument $arguments
    $account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $taskName -Action $action -Principal $principal -Force | Out-Null
    Start-ScheduledTask -TaskName $taskName
    $until = [DateTime]::UtcNow.AddSeconds(20)
    while (!$app -and [DateTime]::UtcNow -lt $until) {
        $app = Get-Process Waft -ErrorAction SilentlyContinue | Select-Object -First 1
        if (!$app) { Start-Sleep -Milliseconds 300 }
    }
    if (!$app) { throw 'The standard Windows user did not start the test Waft process.' }
    $tokenLog = Join-Path $report 'launch-token.log'
    Get-Content $tokenLog
    if (!(Select-String -Path $tokenLog -SimpleMatch 'app_token_elevated=False' -Quiet)) {
        throw 'The notifications test requires a standard Windows user token.'
    }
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
} finally {
    if ($app -and !$app.HasExited) { Stop-Process -Id $app.Id }
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    $uninstaller = Join-Path $installDir 'uninstall.exe'
    if (Test-Path -LiteralPath $uninstaller) { Start-Process $uninstaller -ArgumentList '/S' -Wait }
}
