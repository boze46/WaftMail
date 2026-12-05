Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or !$env:WAFT_NOTIFICATION_QA_DIR.StartsWith($env:RUNNER_TEMP)) {
    throw 'Only use the privacy flow on a GitHub-hosted test desktop.'
}

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
$report = (New-Item -ItemType Directory -Path $env:WAFT_NOTIFICATION_QA_DIR -Force).FullName
$root = [Windows.Automation.AutomationElement]::RootElement
$descendants = [Windows.Automation.TreeScope]::Descendants
function Find-Name($parent, [string]$name) {
    $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $name)
    return @($parent.FindAll($descendants, $condition) | Where-Object { !$_.Current.IsOffscreen })
}
function Capture-Desktop([string]$name) {
    $area = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $image = [Drawing.Bitmap]::new($area.Width,$area.Height)
    $drawing = [Drawing.Graphics]::FromImage($image)
    try {
        $drawing.CopyFromScreen($area.Location,[Drawing.Point]::Empty,$area.Size)
        $image.Save((Join-Path $report "$name.png"),[Drawing.Imaging.ImageFormat]::Png)
    } finally {
        $drawing.Dispose()
        $image.Dispose()
    }
}

Capture-Desktop 'windows11-before-setup'
for ($screen = 0; $screen -lt 6; $screen++) {
    $titles = @(Find-Name $root 'Choose privacy settings for your device')
    if (!$titles.Count) { break }
    $privacyProcessId = $titles[0].Current.ProcessId
    $processCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty, $privacyProcessId)
    $window = $root.FindFirst([Windows.Automation.TreeScope]::Children, $processCondition)
    if (!$window) { $window = $root }
    $optional = 'Location','Find my device','Inking & typing','Tailored experiences','Advertising ID','Diagnostic data'
    foreach ($label in $optional) {
        foreach ($setting in @(Find-Name $window $label)) {
            $toggle = $null
            if ($setting.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern,[ref]$toggle) -and
                $toggle.Current.ToggleState -eq [Windows.Automation.ToggleState]::On) {
                $toggle.Toggle()
            }
        }
    }
    $clicked = $false
    foreach ($label in @('Next','Accept')) {
        foreach ($button in @(Find-Name $window $label)) {
            $action = $null
            if ($button.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$action)) {
                $action.Invoke()
                Write-Host "The temporary Windows 11 privacy panel advanced via $label."
                $clicked = $true
                break
            }
        }
        if ($clicked) { break }
    }
    if (!$clicked) { throw 'Could not advance the isolated Windows privacy panel.' }
    Start-Sleep -Seconds 2
}
Capture-Desktop 'windows11-after-setup'
if ((@(Find-Name $root 'Choose privacy settings for your device')).Count) {
    throw 'The Windows privacy panel is still occupying the test desktop.'
}

# This image exposes the privacy panel to the desktop but omits it from UI Automation.
# Continue by pointer only when the captured 1024 × 768 dialog matches the fixture.
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public class WaftQaPointer {
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint action, uint x, uint y, uint data, System.UIntPtr info);
}
'@
function Click-Fixture([int]$x,[int]$y) {
    [void][WaftQaPointer]::SetCursorPos($x,$y)
    Start-Sleep -Milliseconds 90
    [WaftQaPointer]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
    [WaftQaPointer]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
}
function Test-PrivacyLayout([Drawing.Bitmap]$image) {
    return $image.Width -eq 1024 -and $image.Height -eq 768 -and
        ($image.GetPixel(65,80).ToArgb() -band 0xffffff) -eq 0xf9f7f9 -and
        ($image.GetPixel(903,97).ToArgb() -band 0xffffff) -eq 0xf9f7f9 -and
        ($image.GetPixel(425,329).ToArgb() -band 0xffffff) -eq 0xf6f7f9 -and
        ($image.GetPixel(820,662).ToArgb() -band 0xffffff) -eq 0x0067c0
}
for ($page = 0; $page -lt 4; $page++) {
    [void][WaftQaPointer]::SetCursorPos(50,35)
    Start-Sleep -Milliseconds 220
    $name = "windows11-privacy-pointer-$page"
    Capture-Desktop $name
    $image = [Drawing.Bitmap]::new((Join-Path $report "$name.png"))
    try {
        if (!(Test-PrivacyLayout $image)) { break }
        for ($y = 265; $y -lt 624; $y++) {
            if (($image.GetPixel(565,$y).ToArgb() -band 0xffffff) -eq 0x0078d7 -and
                ($image.GetPixel(565,$y+5).ToArgb() -band 0xffffff) -eq 0x0078d7) {
                Click-Fixture 566 ($y+4)
                $y += 22
            }
        }
        Click-Fixture 866 657
        Write-Host "Advanced the recognized synthetic Windows privacy panel on page $page."
        Start-Sleep -Seconds 2
    } finally { $image.Dispose() }
}
Capture-Desktop 'windows11-desktop-preflight'
