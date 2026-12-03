Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$qaDir = Join-Path $env:RUNNER_TEMP 'waft-upgrade'
$installDir = Join-Path $qaDir 'install'
$database = Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'app.waftmail.desktop\waftmail.sqlite'
if (Test-Path -LiteralPath $database) {
    throw 'Expected a fresh Windows runner with no existing Waft database.'
}

foreach ($version in @('0.2.8', '0.2.9')) {
    $installer = Join-Path $qaDir "Waft_${version}_x64-setup.exe"
    $binary = Join-Path $installDir 'Waft.exe'
    $install = Start-Process -FilePath $installer -ArgumentList "/S /D=$installDir" -Wait -PassThru
    if ($install.ExitCode -ne 0 -or !(Test-Path -LiteralPath $binary -PathType Leaf)) {
        throw "Installing version $version failed (exit code $($install.ExitCode))."
    }
    $app = Start-Process -FilePath $binary -PassThru
    try {
        $timer = [Diagnostics.Stopwatch]::StartNew()
        do {
            Start-Sleep -Milliseconds 250
            $app.Refresh()
            if ($app.HasExited) { throw "Waft $version exited during startup." }
            $ready = $app.MainWindowTitle -eq 'Waft' -and (Test-Path -LiteralPath $database -PathType Leaf)
        } until ($ready -or $timer.Elapsed.TotalSeconds -ge 45)
        if (!$ready) { throw "Waft $version did not open its main window." }
        python (Join-Path $PSScriptRoot 'qa-upgrade-storage.py') $version $database (Join-Path $qaDir 'snapshot')
        if ($LASTEXITCODE -ne 0) { throw "Database checks failed on version $version." }
    } finally {
        if (!$app.HasExited -and (!$app.CloseMainWindow() -or !$app.WaitForExit(5000))) {
            $app.Kill()
            $app.WaitForExit()
        }
        $app.Dispose()
    }
}
