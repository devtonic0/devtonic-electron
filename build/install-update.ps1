# This file ships alongside the app. Run only after the host has checked the
# signed manifest. Wait for the executable and its DLLs to be released.
param(
    [Parameter(Mandatory, Position=0)][ValidateRange(1, 2147483647)][int]$ParentId,
    [Parameter(Mandatory, Position=1)][ValidatePattern('\A[A-Za-z]:\\[^:"<>|?*/\x00-\x1f]+\.exe\z')][string]$Package,
    [Parameter(Mandatory, Position=2)][ValidatePattern('\A[a-f0-9]{64}\z')][string]$Digest,
    [Parameter(Mandatory, Position=3)][ValidatePattern('\A[0-9]+\.[0-9]+\.[0-9]+\z')][string]$CurrentVersion
)
$ErrorActionPreference = 'Stop'
if ($Package -ne [IO.Path]::GetFullPath($Package)) { exit 1 }
$parent = Get-Process -Id $ParentId -ErrorAction SilentlyContinue
if ($parent -and !$parent.WaitForExit(60000)) { exit 1 }
$destination = [IO.Path]::GetDirectoryName($PSScriptRoot)
$app = [IO.Path]::Combine($destination, 'Devtonic.exe')
$uninstaller = [IO.Path]::Combine($destination, 'Uninstall Devtonic.exe')
$inventory = [IO.Path]::Combine($PSScriptRoot, 'windows-files.txt')
if (!$destination -or $destination -notmatch '\A[A-Za-z]:\\[^:"<>|?*/\x00-\x1f]+\z' -or $destination -match '\s--') { exit 1 }
foreach ($path in @($Package, $app, $uninstaller, $inventory)) {
    for ($part = $path; $part; $part = [IO.Path]::GetDirectoryName($part)) {
        if ([IO.File]::GetAttributes($part) -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
    }
}

# /D sets the extraction directory, NOT the old installation that NSIS looks
# up and uninstalls. Require one matching per-user registration in its x64 view.
$guid = 'd8cdfc2e-b788-550c-9153-f792945e1349'
$installKey = "Software\$guid"
$removeKey = "Software\Microsoft\Windows\CurrentVersion\Uninstall\$guid"
function Read-Registration($key, $name) {
    if ($key.GetValueKind($name) -ne [Microsoft.Win32.RegistryValueKind]::String) { exit 1 }
    return $key.GetValue($name)
}
function Assert-Registration {
    foreach ($view in 'Registry64', 'Registry32') {
        $machine = [Microsoft.Win32.RegistryKey]::OpenBaseKey('LocalMachine', $view)
        if ($machine.OpenSubKey($installKey) -or $machine.OpenSubKey($removeKey)) { exit 1 }
        $machine.Dispose()
        $user = [Microsoft.Win32.RegistryKey]::OpenBaseKey('CurrentUser', $view)
        $install = $user.OpenSubKey($installKey)
        $remove = $user.OpenSubKey($removeKey)
        try {
            # HKCU keys may be shared between views. Reject any divergent copy.
            if ($view -eq 'Registry64' -and (!$install -or !$remove)) { exit 1 }
            if ($install -and (
                ![string]::Equals((Read-Registration $install 'InstallLocation'), $destination, 'OrdinalIgnoreCase') -or
                (Read-Registration $install 'UninstallerSHA256') -ne $uninstallerHash -or
                (Read-Registration $install 'InventorySHA256') -ne $inventoryHash)) { exit 1 }
            $command = '"' + $uninstaller + '" /currentuser'
            if ($remove -and (
                ![string]::Equals((Read-Registration $remove 'UninstallString'), $command, 'OrdinalIgnoreCase') -or
                (Read-Registration $remove 'DisplayVersion') -cne $CurrentVersion)) { exit 1 }
        } finally {
            # NSIS must be able to delete and recreate these keys immediately.
            if ($install) { $install.Dispose() }
            if ($remove) { $remove.Dispose() }
            $user.Dispose()
        }
    }
}

# Inspect every entry, including hidden files. Never descend into junctions,
# unknown directories or a file replaced with a directory. Missing payload
# files can be repaired; the running app, uninstaller and list are mandatory.
function Assert-Owned($dir) {
    foreach ($entry in [IO.Directory]::EnumerateFileSystemEntries($dir)) {
        $attributes = [IO.File]::GetAttributes($entry)
        if ($attributes -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
        $relative = $entry.Substring($destination.Length + 1)
        if ($attributes -band [IO.FileAttributes]::Directory) {
            if (!$owned.Contains($relative + '\')) { exit 1 }
            Assert-Owned $entry
        } elseif (!$owned.Contains($relative)) { exit 1 }
    }
}
# Hold a read-only share until CreateProcess has opened the exact file checked.
$stream = [IO.File]::OpenRead($Package)
try {
    if ((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ne $Digest) { exit 1 }
    if ([Diagnostics.Process]::GetProcessesByName('Devtonic').Length) { exit 1 }
    # Read the fixed PE ProductVersion, not a localized Electron version string.
    # electron-builder adds a zero fourth component to our three-part release.
    $info = [Diagnostics.FileVersionInfo]::GetVersionInfo($app)
    $installed = @($info.ProductMajorPart, $info.ProductMinorPart, $info.ProductBuildPart, $info.ProductPrivatePart) -join '.'
    if (!$info.ProductVersion -or $installed -cne ($CurrentVersion + '.0')) { exit 1 }
    $uninstallerHash = (Get-FileHash -LiteralPath $uninstaller -Algorithm SHA256).Hash
    $inventoryHash = (Get-FileHash -LiteralPath $inventory -Algorithm SHA256).Hash
    Assert-Registration
    $owned = [Collections.Generic.HashSet[string]]::new([IO.File]::ReadAllLines($inventory), [StringComparer]::Ordinal)
    Assert-Owned $destination
    # Both setup and the old uninstaller inherit these independent expectations.
    $env:DEVTONIC_UPDATE_DIRECTORY = $destination
    $env:DEVTONIC_UPDATE_VERSION = $CurrentVersion
    # NSIS takes the entire unquoted remainder after /D=, including spaces.
    $arguments = '/S /currentuser --updated /D=' + $destination
    $setup = Start-Process -FilePath $Package -ArgumentList $arguments -WorkingDirectory ([Environment]::SystemDirectory) -NoNewWindow -PassThru
} finally {
    $stream.Dispose()
}
$setup.WaitForExit()
exit $setup.ExitCode
