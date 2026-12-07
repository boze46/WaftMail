Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or !$IsWindows) { throw 'Use a disposable GitHub-hosted Windows desktop.' }
$profileDir = [Environment]::GetFolderPath('ApplicationData')
if (Test-Path (Join-Path $profileDir 'app.waftmail.desktop\waftmail.sqlite')) { throw 'Use an empty WaftMail profile.' }
$scratch = (New-Item -ItemType Directory -Path (Join-Path $env:RUNNER_TEMP 'waft-issue-54')).FullName
$release = "https://github.com/peng2132/WaftMail/releases/download/v$env:WAFT_VERSION"
$name = "Waft_${env:WAFT_VERSION}_x64-setup.exe"
$setup = Join-Path $scratch $name
$installDir = Join-Path $scratch 'installed'
curl.exe -fsSL --retry 3 "$release/$name" -o $setup
if ($LASTEXITCODE) { throw 'Could not download the public installer.' }
$sums = @(curl.exe -fsSL --retry 3 "$release/SHA256SUMS.txt")
if ($LASTEXITCODE) { throw 'Could not download the public checksums.' }
$entry = $sums | Where-Object { $_.EndsWith("  $name") }
if (!$entry -or (Get-FileHash -LiteralPath $setup).Hash -ne ($entry -split '\s+')[0]) { throw 'Installer SHA-256 mismatch.' }
$process = Start-Process -FilePath $setup -ArgumentList "/S /D=$installDir" -Wait -PassThru
if ($process.ExitCode -ne 0) { throw 'Installation failed.' }

$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$listener.Start()
try { $port = $listener.LocalEndpoint.Port } finally { $listener.Stop() }
$policy = [Microsoft.Win32.Registry]::LocalMachine.CreateSubKey('Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments')
$mail = $null
$app = $null
$root = $null
$addedPolicy = $false
try {
    if ($policy.GetValueNames() -contains 'Waft.exe') { throw 'The test needs a clean WebView2 policy.' }
    $policy.SetValue('Waft.exe', "--remote-debugging-port=$port --remote-debugging-address=127.0.0.1")
    $addedPolicy = $true
    $server = Join-Path $PSScriptRoot 'qa-gmail-smtp-54.py'
    $stderr = Join-Path $scratch 'fixture-error.log'
    $mail = Start-Process python -ArgumentList ('"{0}" serve "{1}"' -f $server, $scratch) -PassThru -RedirectStandardError $stderr
    $ports = Join-Path $scratch 'ports.json'
    $deadline = [DateTime]::UtcNow.AddSeconds(35)
    while (!(Test-Path $ports) -and !$mail.HasExited -and [DateTime]::UtcNow -lt $deadline) {
        Start-Sleep -Milliseconds 250
    }
    if (!(Test-Path $ports)) {
        Get-Content -LiteralPath $stderr
        throw 'The mail fixture did not start.'
    }
    $root = Import-Certificate -FilePath (Join-Path $scratch 'root.cer') -CertStoreLocation Cert:\LocalMachine\Root
    $app = Start-Process -FilePath (Join-Path $installDir 'Waft.exe') -PassThru
    node (Join-Path $PSScriptRoot 'qa-gmail-smtp-54.mjs') $port $ports
    if ($LASTEXITCODE) {
        Get-Content -LiteralPath $stderr
        throw 'Installed SMTP verification failed.'
    }
} finally {
    if ($null -ne $app -and !$app.HasExited) { Stop-Process -Id $app.Id }
    if ($null -ne $mail -and !$mail.HasExited) { Stop-Process -Id $mail.Id }
    if ($null -ne $root) { Remove-Item -LiteralPath "Cert:\LocalMachine\Root\$($root.Thumbprint)" }
    if ($addedPolicy) { $policy.DeleteValue('Waft.exe', $false) }
    $policy.Dispose()
}
