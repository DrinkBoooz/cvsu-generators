<#
.SYNOPSIS
  Safe in-place release script for CvSU Classroom Attendance Apps Script Web App.
  Mirrors scripts/grades/release.ps1: branch guard, PII staging check, tests first,
  -DryRun support, sequential commit numbering, push before deploy, never bare clasp deploy.
#>
[CmdletBinding()]
param(
  [string]$DeploymentId = "",
  [string]$Description = "Update CvSU Classroom Attendance Web App",
  [string]$CommitMessage = "",
  [switch]$SkipTests,
  [switch]$SkipDeploy,
  [switch]$SkipCommit,
  [switch]$SkipPush,
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$AppDir = Join-Path $RepoRoot "apps_script\attendance"
$BlockedPatterns = @(
  "(?i)^SCHOOL FILES 2026/",
  "(?i)^SIGNED_OUTPUT/",
  "(?i)\.xlsx$",
  "(?i)\.xls$",
  "(?i)\.docx$",
  "(?i)\.csv$",
  "(?i)\.pdf$",
  "(?i)\.clasp\.json$",
  "(?i)\.clasprc\.json$"
)

function Write-Step {
  param([string]$Text)
  Write-Host "`n==> $Text" -ForegroundColor Cyan
}

function Invoke-Cmd {
  param([string]$Exe, [string[]]$ArgsList)
  $display = "$Exe " + ($ArgsList -join " ")
  if ($DryRun) {
    Write-Host "[DRY RUN] $display" -ForegroundColor Yellow
    return
  }
  Write-Host "Run: $display" -ForegroundColor DarkGray
  & $Exe @ArgsList
  if ($LASTEXITCODE -ne 0) {
    throw "Command failed with exit code ${LASTEXITCODE}: $display"
  }
}

Push-Location $RepoRoot
try {
  # 1. Check active branch
  Write-Step "Check active git branch"
  $branch = (git rev-parse --abbrev-ref HEAD).Trim()
  if ($branch -ne "dev") {
    throw "Active branch is '$branch'. Switch to 'dev' first."
  }

  # 2. Run attendance test suite
  if (-not $SkipTests) {
    Write-Step "Run attendance syntax, unit, and E2E tests"
    Invoke-Cmd "npm" @("run", "test:attendance")
  }

  # 3. Optional commit on dev with PII guard
  if (-not $SkipCommit -and $CommitMessage) {
    Write-Step "Check staged files and commit on dev"
    $staged = @(git diff --cached --name-only)
    foreach ($f in $staged) {
      foreach ($pat in $BlockedPatterns) {
        if ($f -match $pat) {
          throw "Blocked file in staging area: $f. Unstage it before continuing."
        }
      }
    }
    if ($staged.Count -gt 0) {
      $commitNum = [int](git rev-list --count HEAD) + 1
      Invoke-Cmd "git" @("commit", "-m", "${commitNum}: ${CommitMessage}")
    } else {
      Write-Host "No staged changes to commit on dev." -ForegroundColor DarkYellow
    }
  }

  # 4. Push dev before deploying Apps Script
  if (-not $SkipPush) {
    Write-Step "Push dev branch to origin"
    Invoke-Cmd "git" @("push", "origin", "dev")
  }
} finally {
  Pop-Location
}

# 5. Clasp push & in-place deploy
if (-not $SkipDeploy) {
  Write-Step "Check clasp files and deploy Attendance Web App"
  Push-Location $AppDir
  try {
    Invoke-Cmd "clasp" @("status")
    Invoke-Cmd "clasp" @("push", "-f")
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
    Invoke-Cmd "clasp" @("deploy", "-i", $DeploymentId, "--description", $Description)
  } finally {
    Pop-Location
  }
}

Write-Host "`nAttendance release process complete." -ForegroundColor Green
