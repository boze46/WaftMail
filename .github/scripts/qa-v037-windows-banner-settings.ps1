Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Only run in an isolated GitHub-hosted session.' }

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root = [Windows.Automation.AutomationElement]::RootElement
$descendants = [Windows.Automation.TreeScope]::Descendants
$settingsLabel = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, 'Settings')
$label = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, 'Do not disturb')
$canToggle = [Windows.Automation.AutomationElement]::IsTogglePatternAvailableProperty
$switchProperty = [Windows.Automation.PropertyCondition]::new($canToggle, $true)

Start-Process 'ms-settings:notifications'
$deadline = [DateTime]::UtcNow.AddSeconds(26)
$toggle = $null
$window = $null
do {
    Start-Sleep -Milliseconds 700
    $settings = @(Get-Process SystemSettings -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
    if ($settings.Count -gt 0) {
        $window = [Windows.Automation.AutomationElement]::FromHandle($settings[0].MainWindowHandle)
    } else {
        $window = $root.FindFirst([Windows.Automation.TreeScope]::Children, $settingsLabel)
    }
    if (!$window) { continue }
    foreach ($node in $window.FindAll($descendants, $label)) {
        $control = $node
        if ($control.GetCurrentPropertyValue($canToggle) -ne $true) {
            $control = $node.FindFirst($descendants, $switchProperty)
        }
        if ($control -and $control.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern, [ref]$toggle)) { break }
    }
} until ($toggle -or [DateTime]::UtcNow -gt $deadline)

if (!$toggle) {
    if ($window) {
        $window.FindAll($descendants, $switchProperty) | ForEach-Object {
            Write-Host "System toggle: $($_.Current.Name)"
        }
    }
    throw 'Could not inspect Do not disturb on the Windows Notifications settings page.'
}

Write-Host "Do not disturb before QA: $($toggle.Current.ToggleState)"
if ($toggle.Current.ToggleState -eq [Windows.Automation.ToggleState]::On) {
    $toggle.Toggle()
    Start-Sleep -Milliseconds 700
}
if ($toggle.Current.ToggleState -ne [Windows.Automation.ToggleState]::Off) {
    throw 'Do not disturb is still on in the temporary desktop.'
}
Write-Host 'Verified Do not disturb is off before starting the isolated mail arrival.'
Stop-Process -Name SystemSettings -ErrorAction SilentlyContinue
