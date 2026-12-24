<#
.SYNOPSIS
  Safe in-place release script for CvSU Classroom Attendance Apps Script Web App.
  Mirrors scripts/grades/release.ps1: runs tests first, never performs bare clasp deploy.
#>
param(
  [string]$DeploymentId = "",
  [string]$Description = "Update CvSU Classroom Attendance Web App",
  [switch]$SkipTests
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$AppDir = Join-Path $RepoRoot "apps_script\attendance"

if (-not $SkipTests) {
  Push-Location $RepoRoot
  npm run test:attendance
  if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Attendance tests failed." }
  Pop-Location
}

Push-Location $AppDir
try {
  clasp push -f
  if ($LASTEXITCODE -ne 0) { throw "clasp push failed." }
  if (-not $DeploymentId) {
    $cfgPath = Join-Path $AppDir ".clasp.json"
    if (Test-Path $cfgPath) {
      $cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
      if ($cfg.deploymentId) { $DeploymentId = $cfg.deploymentId }
    }
  }
  if (-not $DeploymentId) {
    Write-Host "Pass -DeploymentId <ID> (from clasp deployments) to redeploy in-place." -ForegroundColor Yellow
    return
  }
  clasp deploy -i $DeploymentId --description $Description
  if ($LASTEXITCODE -ne 0) { throw "clasp deploy failed." }
} finally {
  Pop-Location
}
