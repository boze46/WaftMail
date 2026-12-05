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
