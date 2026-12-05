using namespace System.Security.Cryptography
using namespace System.Security.Cryptography.X509Certificates

$ErrorActionPreference = 'Stop'
if (!$IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or !$env:RUNNER_TEMP) {
    throw 'Run this certificate-store test only in a GitHub-hosted Windows VM.'
}

$directory = Join-Path $env:RUNNER_TEMP ("waft-mail-tls-" + [guid]::NewGuid())
$now = [DateTimeOffset]::UtcNow
$sha256 = [HashAlgorithmName]::SHA256
$padding = [RSASignaturePadding]::Pkcs1
# CurrentUser\Root can open a consent dialog; the hosted VM has an isolated machine store.
$store = [X509Store]::new([StoreName]::Root, [StoreLocation]::LocalMachine)
$rootKey = [RSA]::Create(2048)
$root = $null
$publicRoot = $null
$storeOpen = $false

function New-LoopbackCertificate($Name, $DnsName, $From, $Until) {
    $key = [RSA]::Create(2048)
    try {
        $request = [CertificateRequest]::new("CN=$DnsName", $key, $sha256, $padding)
        $san = [SubjectAlternativeNameBuilder]::new()
        $san.AddDnsName($DnsName)
        $request.CertificateExtensions.Add($san.Build())
        $request.CertificateExtensions.Add([X509BasicConstraintsExtension]::new($false, $false, 0, $true))
        $request.CertificateExtensions.Add([X509KeyUsageExtension]::new([X509KeyUsageFlags]::DigitalSignature, $true))
        $purposes = [OidCollection]::new()
        $null = $purposes.Add([Oid]::new('1.3.6.1.5.5.7.3.1')) # serverAuth
        $request.CertificateExtensions.Add([X509EnhancedKeyUsageExtension]::new($purposes, $false))
        $serial = [guid]::NewGuid().ToByteArray()
        $cert = $request.Create($root, $From, $Until, $serial)
        try {
            [IO.File]::WriteAllBytes((Join-Path $directory "$Name.der"), $cert.RawData)
            [IO.File]::WriteAllBytes((Join-Path $directory "$Name.key"), $key.ExportPkcs8PrivateKey())
        } finally {
            $cert.Dispose()
        }
    } finally {
        $key.Dispose()
    }
}

function Test-MailTls($Trusted) {
    $env:WAFT_TEST_MAIL_TLS_TRUSTED = $Trusted
    Write-Host "Checking mail TLS with trusted root: $Trusted"
    cargo test --locked --target x86_64-pc-windows-msvc --manifest-path src-tauri/Cargo.toml --lib mail_tls_trust_policy -- --ignored --nocapture
    if ($LASTEXITCODE -ne 0) { throw "Mail TLS regression failed with trusted root $Trusted." }
}

try {
    New-Item -ItemType Directory -Path $directory | Out-Null
    $request = [CertificateRequest]::new("CN=WaftMail CI $([guid]::NewGuid())", $rootKey, $sha256, $padding)
    $request.CertificateExtensions.Add([X509BasicConstraintsExtension]::new($true, $true, 0, $true))
    $request.CertificateExtensions.Add([X509KeyUsageExtension]::new([X509KeyUsageFlags]::KeyCertSign, $true))
    $root = $request.CreateSelfSigned($now.AddDays(-7), $now.AddDays(2))
    $publicRoot = [X509Certificate2]::new($root.RawData)
    [IO.File]::WriteAllBytes((Join-Path $directory 'root.der'), $publicRoot.RawData)
    New-LoopbackCertificate 'valid' 'localhost' ($now.AddHours(-1)) ($now.AddDays(1))
    New-LoopbackCertificate 'wrong-name' 'mail.fixture.invalid' ($now.AddHours(-1)) ($now.AddDays(1))
    New-LoopbackCertificate 'expired' 'localhost' ($now.AddDays(-3)) ($now.AddDays(-1))

    $env:WAFT_TEST_MAIL_TLS_DIR = $directory
    Test-MailTls '0'

    $store.Open([OpenFlags]::ReadWrite)
    $storeOpen = $true
    Write-Host 'Temporarily trusting the generated root in the virtual machine.'
    $store.Add($publicRoot)
    Test-MailTls '1'

    $store.Remove($publicRoot)
    Write-Host 'Removed the generated root from the virtual machine.'
    Test-MailTls '0'
} finally {
    if ($storeOpen) { $store.Remove($publicRoot) }
    $store.Dispose()
    if ($null -ne $publicRoot) { $publicRoot.Dispose() }
    if ($null -ne $root) { $root.Dispose() }
    $rootKey.Dispose()
    Remove-Item Env:WAFT_TEST_MAIL_TLS_DIR, Env:WAFT_TEST_MAIL_TLS_TRUSTED -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $directory) { Remove-Item -LiteralPath $directory -Recurse -Force }
}
