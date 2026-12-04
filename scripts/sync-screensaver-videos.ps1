<#
.SYNOPSIS
Scans assets/screensaver/ for Gemini Veo MP4/WebM videos (scene-01-moonlit..scene-04-aurora)
and updates assets/screensaver/videos.json so NightOwl automatically plays them in screensaver mode.
#>
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$ssDir = Join-Path $projectRoot 'assets\screensaver'
$jsonPath = Join-Path $ssDir 'videos.json'

$stems = @('scene-01-moonlit', 'scene-02-post', 'scene-03-window', 'scene-04-aurora')
$videos = [ordered]@{}

foreach ($stem in $stems) {
  $mp4 = Join-Path $ssDir "$stem.mp4"
  $webm = Join-Path $ssDir "$stem.webm"
  if (Test-Path $mp4) {
    $videos[$stem] = "$stem.mp4"
    Write-Host "Found video: $stem.mp4" -ForegroundColor Green
  } elseif (Test-Path $webm) {
    $videos[$stem] = "$stem.webm"
    Write-Host "Found video: $stem.webm" -ForegroundColor Green
  }
}

$payload = [ordered]@{ videos = $videos }
$payload | ConvertTo-Json -Depth 3 | Set-Content -Path $jsonPath -Encoding UTF8
Write-Host "Updated $jsonPath ($($videos.Count) active video scenes)."
Write-Host "Reload NightOwl in chrome://extensions/ to apply!"
