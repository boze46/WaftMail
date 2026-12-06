$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or !$IsWindows) { throw 'Use a hosted Windows VM' }
Start-Service AudioEndpointBuilder,Audiosrv
if (@(Get-PnpDevice -Class AudioEndpoint -Status OK -ErrorAction SilentlyContinue).Count -gt 0) { return }
# Install a signed render device in this disposable desktop. The helper is Microsoft's WDK devcon.
function Expand-Pinned($url, $digest, $name) {
    $path = Join-Path $env:RUNNER_TEMP "$name.zip"
    Invoke-WebRequest $url -OutFile $path
    if ((Get-FileHash $path).Hash -ne $digest) { throw "Unexpected checksum for $name" }
    $destination = Join-Path $env:RUNNER_TEMP $name
    Expand-Archive $path $destination
    return $destination
}
$driver = Expand-Pinned 'https://github.com/VirtualDrivers/Virtual-Audio-Driver/releases/download/25.7.14/Virtual.Audio.Driver.Signed.-.25.7.14.zip' 'dd10560994de65a7e587fb8b93c0d7e9838292d9c3566a0976c2786d727292bd' 'waft-virtual-audio'
$helper = Expand-Pinned 'https://github.com/duncanthrax/scream/releases/download/3.6/Scream3.6.zip' '25ea5e778b4e6995a98d448b9b5f6d321f681663f1aeeec69d8e63183d008b19' 'waft-device-tools'
$inf = (Get-ChildItem $driver -Recurse -Filter '*.inf').FullName
$catalog = (Get-ChildItem $driver -Recurse -Filter '*.cat').FullName
if ((Get-AuthenticodeSignature $catalog).Status -ne 'Valid') { throw 'Invalid virtual device catalog signature' }
& "$helper/Install/helpers/devcon.exe" install $inf 'ROOT\VirtualAudioDriver'
if ($LASTEXITCODE -gt 1) { throw "Audio device installation failed: $LASTEXITCODE" }
Start-Sleep -Seconds 3
Get-PnpDevice -Class AudioEndpoint -ErrorAction SilentlyContinue | Format-Table Status,FriendlyName
