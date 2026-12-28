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
foreach ($path in @($Package, [IO.Path]::GetDirectoryName($Package), $PSScriptRoot, $destination, $app)) {
    if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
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
    # NSIS takes the entire unquoted remainder after /D=, including spaces.
    $arguments = '/S --updated /D=' + $destination
    $setup = Start-Process -FilePath $Package -ArgumentList $arguments -WorkingDirectory ([Environment]::SystemDirectory) -PassThru
} finally {
    $stream.Dispose()
}
$setup.WaitForExit()
exit $setup.ExitCode
