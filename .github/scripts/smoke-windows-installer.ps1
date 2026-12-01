param(
    [Parameter(Mandatory)]
    [string] $BundleDirectory,
    [string] $VisualDirectory
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$installers = @(Get-ChildItem -LiteralPath $BundleDirectory -Filter '*-setup.exe' -File)
if ($installers.Count -ne 1) {
    throw "Expected one NSIS installer in $BundleDirectory."
}

$profileDir = [Environment]::GetFolderPath('ApplicationData')
if ([string]::IsNullOrWhiteSpace($profileDir)) {
    throw 'Windows application data is unavailable.'
}
$database = Join-Path $profileDir 'app.waftmail.desktop\waftmail.sqlite'
if (Test-Path -LiteralPath $database) {
    throw 'Use a clean Windows user profile for the installer smoke test.'
}

$installDir = Join-Path ([IO.Path]::GetTempPath()) "WaftMail-smoke-$([guid]::NewGuid())"
$binary = Join-Path $installDir 'Waft.exe'
$uninstaller = Join-Path $installDir 'uninstall.exe'
$app = $null

try {
    # NSIS requires /D= to appear last without quoting its value.
    $installer = Start-Process -FilePath $installers[0].FullName -ArgumentList "/S /D=$installDir" -Wait -PassThru
    if ($installer.ExitCode -ne 0) {
        throw "Installation failed (exit code $($installer.ExitCode))."
    }
    if (!(Test-Path -LiteralPath $binary -PathType Leaf) -or !(Test-Path -LiteralPath $uninstaller -PathType Leaf)) {
        throw 'Installation did not create Waft.exe and uninstall.exe.'
    }

    $launch = @{ FilePath = $binary; PassThru = $true }
    if ($VisualDirectory) {
        $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
        $listener.Start()
        try { $port = $listener.LocalEndpoint.Port } finally { $listener.Stop() }
        $launch.Environment = @{
            WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$port --remote-debugging-address=127.0.0.1"
        }
    }
    $app = Start-Process @launch
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        Start-Sleep -Milliseconds 250
        $app.Refresh()
        if ($app.HasExited) {
            throw "Waft exited during startup (exit code $($app.ExitCode))."
        }
        $ready = $app.MainWindowTitle -eq 'Waft' -and (Test-Path -LiteralPath $database -PathType Leaf)
    } until ($ready -or $timer.Elapsed.TotalSeconds -ge 45)

    if (!$ready) {
        throw 'Waft did not open its main window and initialize its database within 45 seconds.'
    }
    Write-Host 'Waft installed, opened its main window and created its database.'

    if ($VisualDirectory) {
        [void](New-Item -ItemType Directory -Path $VisualDirectory -Force)
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WaftWindowFrame {
    [DllImport("dwmapi.dll")]
    public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out uint color, int size);
    [DllImport("user32.dll")]
    public static extern int GetWindowLongW(IntPtr hwnd, int index);
}
'@
        $palette = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot '../../src/lib/windowsPalette.json') | ConvertFrom-Json
        foreach ($case in @(@{ Theme = 'light'; Width = 1280 }, @{ Theme = 'dark'; Width = 1280 }, @{ Theme = 'dark'; Width = 740 })) {
            $image = Join-Path $VisualDirectory "$($case.Theme)-$($case.Width).png"
            node (Join-Path $PSScriptRoot 'check-windows-window.mjs') $port $case.Theme $case.Width $image
            if ($LASTEXITCODE -ne 0) {
                throw "Windows WebView appearance failed for $($case.Theme) at $($case.Width)px."
            }
            $app.Refresh()
            $hwnd = $app.MainWindowHandle
            # The extended style must describe a regular, opaque window.
            if (([WaftWindowFrame]::GetWindowLongW($hwnd, -20) -band 0x80000) -ne 0) {
                throw 'The installed window is still layered.'
            }
            foreach ($check in @(@{ Id = 35; Name = 'surface' }, @{ Id = 36; Name = 'text' }, @{ Id = 34; Name = 'frame' })) {
                $rgb = $palette.($case.Theme).($check.Name)
                [uint32] $expected = [int]$rgb[0] + ([int]$rgb[1] -shl 8) + ([int]$rgb[2] -shl 16)
                [uint32] $color = 0
                $hr = [WaftWindowFrame]::DwmGetWindowAttribute($hwnd, $check.Id, [ref]$color, 4)
                if ($hr -ne 0 -or $color -ne $expected) {
                    throw "The native $($check.Name) differs from the $($case.Theme) palette ($hr, $color instead of $expected)."
                }
            }
            Write-Host "Native Windows frame matches the $($case.Theme) WebView palette."
        }
    }
}
finally {
    if ($null -ne $app -and !$app.HasExited) {
        if (!$app.CloseMainWindow() -or !$app.WaitForExit(5000)) {
            $app.Kill()
            $app.WaitForExit()
        }
    }
    if (Test-Path -LiteralPath $uninstaller -PathType Leaf) {
        # _?= keeps the uninstaller in the test directory so its exit can be awaited.
        $uninstall = Start-Process -FilePath $uninstaller -ArgumentList "/S _?=$installDir" -Wait -PassThru
        if ($uninstall.ExitCode -ne 0 -or (Test-Path -LiteralPath $binary)) {
            throw "Uninstallation failed (exit code $($uninstall.ExitCode))."
        }
        Write-Host 'Waft uninstalled successfully.'
    }
}
