param(
    [Parameter(Mandatory)] [string] $Installer,
    [Parameter(Mandatory)] [string] $Executable,
    [IntPtr] $WindowHandle = [IntPtr]::Zero,
    [string] $VisualDirectory
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WaftIconProbe {
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    public static extern int SHDefExtractIconW(string path, int index, uint flags,
        out IntPtr large, IntPtr small, uint size);
    [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr icon);
    [DllImport("user32.dll")] public static extern IntPtr SendMessageW(IntPtr window,
        uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr window);
}
'@

function Measure-WaftIcon([IntPtr] $Handle, [string] $Source, [int] $Size) {
    if ($Handle -eq [IntPtr]::Zero) { throw "No icon for $Source." }
    $icon = [Drawing.Icon]::FromHandle($Handle)
    $bitmap = $icon.ToBitmap()
    try {
        if ($bitmap.Width -ne $bitmap.Height -or ($Size -gt 0 -and $bitmap.Width -ne $Size)) {
            throw "Unexpected icon canvas for $Source ($($bitmap.Width)x$($bitmap.Height))."
        }
        $edge = $bitmap.Width - 1
        if ($bitmap.GetPixel(0, 0).A -ge 128 -or $bitmap.GetPixel($edge, $edge).A -ge 128) {
            throw "Expected transparent rounded corners for $Source."
        }
        $left = $top = $bitmap.Width
        $right = $bottom = -1
        for ($y = 0; $y -lt $bitmap.Height; $y++) {
            for ($x = 0; $x -lt $bitmap.Width; $x++) {
                if ($bitmap.GetPixel($x, $y).A -lt 128) { continue }
                $left = [Math]::Min($left, $x)
                $right = [Math]::Max($right, $x)
                $top = [Math]::Min($top, $y)
                $bottom = [Math]::Max($bottom, $y)
            }
        }
        if ($VisualDirectory -and ($Source -eq 'Window' -or $Size -in @(16, 32))) {
            $path = Join-Path $VisualDirectory "icon-$Source-$($bitmap.Width).png"
            $bitmap.Save($path, [Drawing.Imaging.ImageFormat]::Png)
        }
        [pscustomobject]@{
            Source = $Source; Canvas = $bitmap.Width
            Width = $right - $left + 1; Height = $bottom - $top + 1
        }
    } finally {
        $bitmap.Dispose()
        $icon.Dispose()
    }
}

# Shell icon sizes for taskbar and notification-area slots at 100%, 125%, 150% and 200%.
$files = [ordered]@{ Installer = $Installer; Application = $Executable }
$sizes = 16, 20, 24, 32, 40, 48, 64
$results = @(foreach ($source in $files.Keys) {
    foreach ($size in $sizes) {
        $handle = [IntPtr]::Zero
        $result = [WaftIconProbe]::SHDefExtractIconW($files[$source], 0, 0, [ref]$handle, [IntPtr]::Zero, $size)
        if ($result -ne 0) { throw "Windows could not extract the ${size}px icon from $source ($result)." }
        try { Measure-WaftIcon $handle $source $size }
        finally { [void][WaftIconProbe]::DestroyIcon($handle) }
    }
})
if ($WindowHandle -ne [IntPtr]::Zero) {
    $dpi = [WaftIconProbe]::GetDpiForWindow($WindowHandle)
    $handle = [WaftIconProbe]::SendMessageW($WindowHandle, 0x7F, [IntPtr]1, [IntPtr]$dpi) # WM_GETICON / ICON_BIG
    $results += Measure-WaftIcon $handle 'Window' 0
}
$results | Format-Table -AutoSize | Out-Host
$undersized = @($results | Where-Object { [Math]::Min($_.Width, $_.Height) -lt $_.Canvas * 0.92 })
if ($undersized.Count -gt 0) {
    throw 'Waft icon artwork occupies less than 92% of one or more Windows icon canvases.'
}
