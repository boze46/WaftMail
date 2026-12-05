param([Parameter(Mandatory)][string]$Candidate)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ($env:GITHUB_ACTIONS -ne 'true') { throw 'A GitHub-hosted test profile is required.' }
$db = Join-Path $env:APPDATA 'app.waftmail.desktop\waftmail.sqlite'
if (Test-Path -LiteralPath $db) { throw 'An unused Waft profile is required.' }
$qa = (New-Item -ItemType Directory -Path (Join-Path $env:RUNNER_TEMP 'waft-upgrade-windows')).FullName
$dir = Join-Path $qa 'Install'
$old = Join-Path $qa '0.3.6-setup.exe'
$snapshot = Join-Path $qa 'before.sha256'
$exe = Join-Path $dir 'Waft.exe'
curl.exe -fsSL --retry 3 https://github.com/peng2132/WaftMail/releases/download/v0.3.6/Waft_0.3.6_x64-setup.exe -o $old
if ($LASTEXITCODE) { throw 'Could not download v0.3.6.' }

function Exercise-Installer($package, $version, $mode, $schema) {
    $process = Start-Process -FilePath (Resolve-Path -LiteralPath $package) -ArgumentList "/S /D=$dir" -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw "Installation of $version failed." }
    $info = [Diagnostics.FileVersionInfo]::GetVersionInfo($exe)
    if (!($info.ProductVersion.StartsWith($version) -or $info.FileVersion.StartsWith($version))) {
        throw "Expected $version, got product=$($info.ProductVersion) file=$($info.FileVersion)."
    }
    $app = Start-Process $exe -PassThru
    try {
        $deadline = [DateTime]::UtcNow.AddSeconds(65)
        $ready = $false
        while ([DateTime]::UtcNow -lt $deadline) {
            Start-Sleep -Milliseconds 600
            $app.Refresh()
            if ($app.HasExited) { throw "Waft $version exited before verification." }
            if ($app.MainWindowHandle -eq 0 -or !(Test-Path -LiteralPath $db)) { continue }
            python -c 'import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); sys.exit(c.execute("pragma user_version").fetchone()[0] != int(sys.argv[2]) or c.execute("select count(*) from messages").fetchone()[0] < 6)' $db $schema
            if ($LASTEXITCODE -eq 0) { $ready = $true; break }
        }
        if (!$ready) { throw "Waft $version did not start with schema $schema." }
        python "$PSScriptRoot/qa-v037-storage.py" $mode $db $snapshot
        if ($LASTEXITCODE -ne 0) { throw "The mailbox could not be verified for $version." }
    } finally {
        if (!$app.HasExited) { Stop-Process -Id $app.Id; Wait-Process -Id $app.Id -ErrorAction SilentlyContinue }
    }
}

Exercise-Installer $old '0.3.6' before 12
Exercise-Installer $Candidate '0.3.7' after 13
$uninstall = Start-Process (Join-Path $dir 'uninstall.exe') -ArgumentList '/S' -Wait -PassThru
if ($uninstall.ExitCode -ne 0 -or (Test-Path -LiteralPath $exe)) { throw 'Uninstall failed.' }
Write-Host 'Installed Waft 0.3.7 into the existing v0.3.6 installation path, launched it and uninstalled it.'
