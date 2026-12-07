param(
    [Parameter(Mandatory)] [string] $Installer,
    [Parameter(Mandatory)] [string] $InstallDirectory
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class WaftSetup {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageW", ExactSpelling = true)]
    private static extern IntPtr SendText(IntPtr window, uint message, IntPtr wParam, string text);
    [DllImport("user32.dll", EntryPoint = "SendMessageW")]
    private static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] private static extern IntPtr GetDlgItem(IntPtr dialog, int id);
    [DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

    public static bool SelectSimplifiedChinese(IntPtr dialog) {
        IntPtr combo = FindWindowEx(dialog, IntPtr.Zero, "ComboBox", null);
        if (combo == IntPtr.Zero) return false;
        IntPtr index = SendText(combo, 0x0158, new IntPtr(-1), "中文(简体)"); // CB_FINDSTRINGEXACT
        return index.ToInt64() >= 0 && SendMessage(combo, 0x014E, index, IntPtr.Zero) == index; // CB_SETCURSEL
    }

    public static bool Continue(IntPtr dialog) {
        IntPtr button = GetDlgItem(dialog, 1);
        return button != IntPtr.Zero && IsWindowEnabled(button) &&
            PostMessage(dialog, 0x0111, new IntPtr(1), button); // WM_COMMAND, IDOK
    }
}
'@

$setup = Start-Process -FilePath $Installer -ArgumentList "/D=$InstallDirectory" -PassThru
$selected = $false
$sawChineseWizard = $false
$title = ''
$deadline = [DateTime]::UtcNow.AddSeconds(90)
try {
    while (!$setup.HasExited -and [DateTime]::UtcNow -lt $deadline) {
        $setup.Refresh()
        $title = $setup.MainWindowTitle
        $window = $setup.MainWindowHandle
        if ($window -ne [IntPtr]::Zero) {
            if (!$selected -and $title -like '*Installer language') {
                if ([WaftSetup]::SelectSimplifiedChinese($window) -and [WaftSetup]::Continue($window)) {
                    $selected = $true
                    Write-Host 'Selected Simplified Chinese in the native NSIS language dialog.'
                }
            } elseif ($selected -and $title -like 'Waft*安装*') {
                $sawChineseWizard = $true
                [void][WaftSetup]::Continue($window)
            }
        }
        Start-Sleep -Milliseconds 350
    }
    if (!$setup.HasExited -or $setup.ExitCode -ne 0 -or !$sawChineseWizard) {
        throw "Chinese interactive installation did not complete. Last visible installer window was '$title'."
    }
} finally {
    if (!$setup.HasExited) {
        $setup.Kill()
        $setup.WaitForExit()
    }
}
