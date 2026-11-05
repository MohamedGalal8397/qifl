param(
    [string]$DesktopDirectory = [Environment]::GetFolderPath('Desktop')
)

$ErrorActionPreference = 'Stop'
$projectDirectory = Split-Path -Parent $PSScriptRoot
$packagedApplication = Join-Path $projectDirectory 'release\daftar-v1.2\Daftar-win32-x64\Daftar.exe'
$developmentApplication = Join-Path $projectDirectory 'node_modules\electron\dist\electron.exe'

if (Test-Path -LiteralPath $packagedApplication -PathType Leaf) {
    $application = $packagedApplication
    $applicationArguments = ''
    $workingDirectory = Split-Path -Parent $application
} elseif (Test-Path -LiteralPath $developmentApplication -PathType Leaf) {
    $application = $developmentApplication
    $applicationArguments = '"' + $projectDirectory + '"'
    $workingDirectory = $projectDirectory
} else {
    throw 'Daftar application not found. Build the app or run npm install first.'
}

if (-not (Test-Path -LiteralPath $DesktopDirectory -PathType Container)) {
    throw 'Desktop folder was not found.'
}

$shortcutPath = Join-Path $DesktopDirectory 'Daftar.lnk'
$shell = New-Object -ComObject WScript.Shell
try {
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = $application
    $shortcut.Arguments = $applicationArguments
    $shortcut.WorkingDirectory = $workingDirectory
    $shortcut.IconLocation = $application + ',0'
    $shortcut.Description = 'Daftar - Your personal organizer'
    $shortcut.WindowStyle = 1
    $shortcut.Save()
    Write-Output "Desktop shortcut ready: $shortcutPath"
} finally {
    if ($shortcut) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($shortcut) }
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($shell)
}
