<#
.SYNOPSIS
  Creates a clean, Chrome Web Store-ready ZIP package for NightOwl.

.DESCRIPTION
  Validates manifest.json (MV3), verifies declared PNG icons and referenced scripts exist,
  excludes development/documentation/store-asset files, writes POSIX forward-slash paths
  into dist/nightowl-v<version>.zip with manifest.json directly at the ZIP root, and
  reports file count and archive size.
#>

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$ManifestPath = Join-Path $ProjectRoot 'manifest.json'

if (-not (Test-Path -LiteralPath $ManifestPath -PathType Leaf)) {
  throw "manifest.json not found at project root: $ProjectRoot"
}

$Manifest = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json

if ($Manifest.manifest_version -ne 3) {
  throw "manifest_version must be 3 (found: $($Manifest.manifest_version))"
}

$Version = [string]$Manifest.version
if ([string]::IsNullOrWhiteSpace($Version)) {
  throw "manifest.json is missing a valid 'version' field."
}

# Verify declared PNG icons exist and match exact pixel dimensions
function Test-PngIcon {
  param(
    [string]$RelativePath,
    [int]$ExpectedSize
  )
  $FullPath = Join-Path $ProjectRoot ($RelativePath -replace '/', '\')
  if (-not (Test-Path -LiteralPath $FullPath -PathType Leaf)) {
    throw "Declared icon file missing: $RelativePath"
  }
  $Bytes = [System.IO.File]::ReadAllBytes($FullPath)
  if ($Bytes.Length -lt 24 -or $Bytes[0] -ne 0x89 -or $Bytes[1] -ne 0x50 -or $Bytes[2] -ne 0x4E -or $Bytes[3] -ne 0x47) {
    throw "Icon is not a valid PNG file: $RelativePath"
  }
  $Width  = ($Bytes[16] -shl 24) -bor ($Bytes[17] -shl 16) -bor ($Bytes[18] -shl 8) -bor $Bytes[19]
  $Height = ($Bytes[20] -shl 24) -bor ($Bytes[21] -shl 16) -bor ($Bytes[22] -shl 8) -bor $Bytes[23]
  if ($Width -ne $ExpectedSize -or $Height -ne $ExpectedSize) {
    throw "Icon dimension mismatch for ${RelativePath}: expected ${ExpectedSize}x${ExpectedSize}, got ${Width}x${Height}"
  }
}

if ($Manifest.PSObject.Properties['icons']) {
  foreach ($Prop in $Manifest.icons.PSObject.Properties) {
    Test-PngIcon -RelativePath $Prop.Value -ExpectedSize ([int]$Prop.Name)
  }
} else {
  throw "manifest.json must declare 'icons' (16, 32, 48, 128) for Chrome Web Store submission."
}

if ($Manifest.PSObject.Properties['action'] -and $Manifest.action.PSObject.Properties['default_icon']) {
  foreach ($Prop in $Manifest.action.default_icon.PSObject.Properties) {
    Test-PngIcon -RelativePath $Prop.Value -ExpectedSize ([int]$Prop.Name)
  }
}

# Verify key referenced files exist
$RequiredRefs = @()
if ($Manifest.PSObject.Properties['background'] -and $Manifest.background.PSObject.Properties['service_worker']) {
  $RequiredRefs += $Manifest.background.service_worker
}
if ($Manifest.PSObject.Properties['action'] -and $Manifest.action.PSObject.Properties['default_popup']) {
  $RequiredRefs += $Manifest.action.default_popup
}
if ($Manifest.PSObject.Properties['options_ui'] -and $Manifest.options_ui.PSObject.Properties['page']) {
  $RequiredRefs += $Manifest.options_ui.page
}
if ($Manifest.PSObject.Properties['content_scripts']) {
  foreach ($Cs in $Manifest.content_scripts) {
    if ($Cs.PSObject.Properties['js']) { $RequiredRefs += $Cs.js }
    if ($Cs.PSObject.Properties['css']) { $RequiredRefs += $Cs.css }
  }
}

foreach ($Ref in ($RequiredRefs | Select-Object -Unique)) {
  $FullRef = Join-Path $ProjectRoot ($Ref -replace '/', '\')
  if (-not (Test-Path -LiteralPath $FullRef -PathType Leaf)) {
    throw "Manifest references missing file: $Ref"
  }
}

# Exclusion rules (directories & file patterns)
$ExcludedTopDirs = @(
  '.git',
  '.github',
  '.vscode',
  'node_modules',
  'tests',
  '__tests__',
  'docs',
  'store-assets',
  'scripts',
  'demo',
  'dist'
)

$ExcludedExactFiles = @(
  '.env',
  '.gitignore',
  '.DS_Store',
  'Thumbs.db',
  'CHROMEWEBSTORE.md',
  'README.md',
  'CHANGELOG.md',
  'LAPTOP-HANDOFF.md',
  'LAPTOP-PROMPT.txt',
  'tsconfig.json',
  'package.json',
  'package-lock.json'
)

$ExcludedWildcardPatterns = @(
  '*.map',
  '*.test.*',
  '*.spec.*',
  '.eslintrc*',
  '.prettierrc*',
  'vite.config.*',
  'webpack.config.*',
  'rollup.config.*',
  '*.ps1',
  '*.sh',
  '*.py',
  '*.zip'
)

function Test-ShouldExclude {
  param([string]$RelPathPosix)

  $Segments = $RelPathPosix.Split('/')
  if ($Segments.Length -gt 1) {
    foreach ($Seg in $Segments[0..($Segments.Length - 2)]) {
      if ($ExcludedTopDirs -contains $Seg) { return $true }
    }
  }

  $FileName = $Segments[$Segments.Length - 1]
  if ($ExcludedExactFiles -contains $FileName) { return $true }

  foreach ($Pat in $ExcludedWildcardPatterns) {
    if ($FileName -like $Pat) { return $true }
  }

  return $false
}

# Collect files to pack
$AllFiles = Get-ChildItem -LiteralPath $ProjectRoot -Recurse -File -Force
$FilesToPack = New-Object System.Collections.Generic.List[object]

foreach ($File in $AllFiles) {
  $Rel = $File.FullName.Substring($ProjectRoot.Length).TrimStart('\', '/')
  $RelPosix = $Rel -replace '\\', '/'
  if (-not (Test-ShouldExclude -RelPathPosix $RelPosix)) {
    $FilesToPack.Add([PSCustomObject]@{
      FullPath = $File.FullName
      EntryName = $RelPosix
      Length = $File.Length
    })
  }
}

if (-not ($FilesToPack | Where-Object { $_.EntryName -eq 'manifest.json' })) {
  throw "manifest.json was unexpectedly excluded from package."
}

# Build ZIP using .NET ZipFile with POSIX forward slashes
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$DistDir = Join-Path $ProjectRoot 'dist'
if (-not (Test-Path -LiteralPath $DistDir -PathType Container)) {
  New-Item -ItemType Directory -Path $DistDir | Out-Null
}

$OutputZip = Join-Path $DistDir "nightowl-v$Version.zip"
if (Test-Path -LiteralPath $OutputZip -PathType Leaf) {
  Remove-Item -LiteralPath $OutputZip -Force
}

$Archive = [System.IO.Compression.ZipFile]::Open($OutputZip, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($Item in ($FilesToPack | Sort-Object EntryName)) {
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $Archive,
      $Item.FullPath,
      $Item.EntryName,
      [System.IO.Compression.CompressionLevel]::Optimal
    ) | Out-Null
  }
} finally {
  $Archive.Dispose()
}

# Post-verify ZIP root contains manifest.json
$Verify = [System.IO.Compression.ZipFile]::OpenRead($OutputZip)
try {
  $HasRootManifest = $Verify.Entries | Where-Object { $_.FullName -eq 'manifest.json' }
  $EntryCount = $Verify.Entries.Count
  if (-not $HasRootManifest) {
    throw "Verification failed: manifest.json is not at the root of $OutputZip"
  }
} finally {
  $Verify.Dispose()
}

$ZipSizeBytes = (Get-Item -LiteralPath $OutputZip).Length
$ZipSizeMB = [Math]::Round($ZipSizeBytes / 1MB, 2)

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "Chrome Web Store ZIP Packaged Successfully" -ForegroundColor Green
Write-Host "Extension : $($Manifest.name)"
Write-Host "Version   : $Version"
Write-Host "Output    : $OutputZip"
Write-Host "Files     : $EntryCount"
Write-Host "Size      : $ZipSizeMB MB ($ZipSizeBytes bytes)"
Write-Host "========================================" -ForegroundColor Cyan

if ($ZipSizeMB -gt 2048) {
  throw "Package exceeds Chrome Web Store 2GB limit ($ZipSizeMB MB)."
}
if ($ZipSizeMB -gt 10) {
  Write-Warning "Package exceeds recommended 10 MB size ($ZipSizeMB MB). Consider optimizing assets."
}
