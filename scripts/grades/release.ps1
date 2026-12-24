<#
.SYNOPSIS
Run test, deploy, commit, and merge tasks for this repository.

.DESCRIPTION
This script checks the active branch, builds CSS, and runs all tests.
Then it deploys to Apps Script, commits changes on dev, pushes dev, and merges dev into main.
All messages and steps follow ASD-STE100 style.

.PARAMETER Message
Short description for the commit, deploy, and merge messages.

.PARAMETER Type
Commit type: feat, fix, refactor, docs, chore, or test. Default is feat.

.PARAMETER Files
Optional list of files to stage. If empty, the script stages only tracked modified files.

.PARAMETER SkipBuild
Skip the CSS build step.

.PARAMETER SkipDeploy
Skip the Apps Script push and deploy step.

.PARAMETER SkipCommit
Skip the commit step on dev.

.PARAMETER SkipPush
Skip git push to origin for dev and main.

.PARAMETER SkipMerge
Push dev only. Do not merge dev into main.

.PARAMETER DryRun
Show each command. Do not change files, git history, or deployments.

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/release.ps1 -Message "release v2.2 upgrades"

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/release.ps1 -Message "release v2.2" -DryRun
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$Message,

  [ValidateSet('feat', 'fix', 'refactor', 'docs', 'chore', 'test')]
  [string]$Type = 'feat',

  [string[]]$Files = @(),
  [switch]$OnlyFiles,

  [switch]$SkipBuild,
  [switch]$SkipDeploy,
  [switch]$SkipCommit,
  [switch]$SkipPush,
  [switch]$SkipMerge,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$DeploymentId = 'AKfycbyuyadzDD7nBlKZDlDmvFMUzGVFn6hhkRMZ0ycSmeKkNRzUaL5g4r-Sr7uC2KwzmtPmZg'
$BlockedPatterns = @(
  '(?i)^SCHOOL FILES 2026/',
  '(?i)^SIGNED_OUTPUT/',
  '(?i)\.xlsx$',
  '(?i)\.xls$',
  '(?i)\.docx$',
  '(?i)\.csv$',
  '(?i)\.pdf$',
  '(?i)^my prompt to copy paste\.md$'
)

function Write-Step {
  param([string]$Text)
  Write-Host "`n==> $Text" -ForegroundColor Cyan
}

function Invoke-Cmd {
  param(
    [string]$Exe,
    [string[]]$ArgsList
  )
  $display = "$Exe " + ($ArgsList -join ' ')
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

function Assert-SafeStagedFiles {
  $staged = @(git diff --cached --name-only)
  foreach ($f in $staged) {
    foreach ($pat in $BlockedPatterns) {
      if ($f -match $pat) {
        throw "Blocked file in staging area: $f. Unstage this file before you continue."
      }
    }
  }
}

# 1. Check active branch.
Write-Step 'Check active git branch'
$branch = (git rev-parse --abbrev-ref HEAD).Trim()
if ($branch -ne 'dev') {
  throw "Active branch is '$branch'. Switch to 'dev' first."
}
Write-Host 'Active branch is dev.' -ForegroundColor Green

# 2. Build CSS.
if (-not $SkipBuild) {
  Write-Step 'Build static CSS'
  Invoke-Cmd 'npm' @('run', 'build:css')
}

# 3. Run syntax checks and all test suites.
Write-Step 'Run syntax checks and test suites'
Invoke-Cmd 'npm' @('test')

# 4. Stage and commit changes on dev.
if (-not $SkipCommit) {
  Write-Step 'Check and commit changes on dev'
  if (-not $OnlyFiles) {
    $trackedChanges = @(git status --porcelain --untracked-files=no)
    if ($trackedChanges.Count -gt 0) {
      Invoke-Cmd 'git' @('add', '-u')
    }
  }
  if ($Files.Count -gt 0) {
    $resolvedFiles = @($Files | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    if ($resolvedFiles.Count -gt 0) {
      Invoke-Cmd 'git' (@('add', '--') + $resolvedFiles)
    }
  }

  $hasStaged = @(git diff --cached --name-only).Count -gt 0
  if ($hasStaged) {
    Assert-SafeStagedFiles
    $commitNum = [int](git rev-list --count HEAD) + 1
    $commitMsg = "${commitNum}: ${Type}: ${Message}"
    Invoke-Cmd 'git' @('commit', '-m', $commitMsg)
  } else {
    Write-Host 'No staged changes to commit on dev.' -ForegroundColor DarkYellow
  }

  if (-not $DryRun -and -not $OnlyFiles) {
    $remainingTracked = @(git status --porcelain --untracked-files=no)
    if ($remainingTracked.Count -gt 0) {
      throw 'Unstaged tracked changes remain. Commit or include them before deploy or merge.'
    }
  }
}

# 5. Push dev to origin before deploying Apps Script (avoids split-brain if git push fails).
if (-not $SkipPush) {
  Write-Step 'Push dev branch to origin'
  Invoke-Cmd 'git' @('-c', 'http.sslBackend=openssl', 'push', 'origin', 'dev')
}

# 6. Deploy to Google Apps Script.
if (-not $SkipDeploy) {
  Write-Step 'Check clasp files and deploy Web App'
  Invoke-Cmd 'clasp' @('status')
  Invoke-Cmd 'clasp' @('push', '-f')
  Invoke-Cmd 'clasp' @('deploy', '-i', $DeploymentId, '--description', $Message)
}

# 7. Merge dev into main with --no-ff and return to dev.
if (-not $SkipMerge) {
  Write-Step 'Merge dev into main'
  $mergeNum = [int](git rev-list --count dev) + 1
  $mergeMsg = "${mergeNum}: merge dev into main - ${Message}"
  $checkedOutMain = $false
  try {
    Invoke-Cmd 'git' @('checkout', 'main')
    $checkedOutMain = $true
    Invoke-Cmd 'git' @('merge', '--no-ff', 'dev', '-m', $mergeMsg)
    if (-not $SkipPush) {
      Invoke-Cmd 'git' @('-c', 'http.sslBackend=openssl', 'push', 'origin', 'main')
    }
  } finally {
    if ($checkedOutMain -and -not $DryRun) {
      Write-Step 'Return to dev branch'
      Invoke-Cmd 'git' @('checkout', 'dev')
    } elseif ($DryRun) {
      Invoke-Cmd 'git' @('checkout', 'dev')
    }
  }
}

Write-Host "`nRelease process complete." -ForegroundColor Green
