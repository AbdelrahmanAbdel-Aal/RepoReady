import type { DetectedRequirement, RepositoryAnalysis } from '../../types';
import { escapePowerShellSingleQuote, validateCommandSafety } from '../security-validator';

export interface VerifyScriptsBundle {
  verifyBat: string;
  verifyPs1: string;
}

export function generateVerifyScripts(
  analysis: RepositoryAnalysis,
  selectedRequirements: DetectedRequirement[]
): VerifyScriptsBundle {
  const repoTitle = escapePowerShellSingleQuote(analysis.repo.fullName);
  const checks = selectedRequirements
    .filter((r) => r.registryEntry)
    .map((r) => ({
      name: escapePowerShellSingleQuote(r.registryEntry!.name),
      cmd: escapePowerShellSingleQuote(r.registryEntry!.versionCheckCommand),
      requiredVersion: escapePowerShellSingleQuote(r.requiredVersion ?? 'Any'),
    }));

  const checksPs = checks
    .map(
      (c) => `  @{ Name = '${c.name}'; Cmd = '${c.cmd}'; Required = '${c.requiredVersion}' }`
    )
    .join(",\n");

  const safeVerifyCmds = analysis.verifyCommands.filter((c) => c.safe && validateCommandSafety(c.command).safe);
  const verifyCmdsPs = safeVerifyCmds
    .map(
      (c) => `  @{ Label = '${escapePowerShellSingleQuote(c.label)}'; Command = '${escapePowerShellSingleQuote(c.command)}'; Source = '${escapePowerShellSingleQuote(c.sourceFile)}' }`
    )
    .join(",\n");

  const verifyBat = `@echo off
setlocal
title RepoReady Verification - ${analysis.repo.repo}
echo ============================================================
echo   RepoReady Verification: ${analysis.repo.fullName}
echo ============================================================
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup\\verify.ps1"
echo.
pause
endlocal
`;

  const verifyPs1 = `# RepoReady Verification Script for ${repoTitle}
$RootDir = Split-Path -Parent $PSScriptRoot
$ProjectDir = Join-Path $RootDir 'project'
$Passed = 0
$Failed = 0
$Incomplete = 0

Write-Host "Checking required software..." -ForegroundColor Cyan
$Tools = @(
${checksPs}
)

foreach ($t in $Tools) {
  $exe = ($t.Cmd -split ' ')[0]
  if (Get-Command $exe -ErrorAction SilentlyContinue) {
    $ver = try { (& cmd /c "$($t.Cmd) 2>&1") -join ' ' } catch { 'Installed' }
    Write-Host "  [PASS] $($t.Name): $ver (expected: $($t.Required))" -ForegroundColor Green
    $Passed++
  } else {
    Write-Host "  [FAIL] $($t.Name) not found in PATH. Re-run RUN.bat or restart your terminal." -ForegroundColor Red
    $Failed++
  }
}

if (Test-Path (Join-Path $ProjectDir '.env.example')) {
  if (Test-Path (Join-Path $ProjectDir '.env')) {
    Write-Host "  [PASS] project\\.env exists." -ForegroundColor Green
    $Passed++
  } else {
    Write-Host "  [INCOMPLETE] project\\.env not created yet (copy from .env.example)." -ForegroundColor Yellow
    $Incomplete++
  }
}

$RepoChecks = @(
${verifyCmdsPs}
)

if ($RepoChecks.Count -gt 0) {
  Write-Host ""
  Write-Host "Documented repository verification checks:" -ForegroundColor Cyan
  foreach ($rc in $RepoChecks) {
    Write-Host "  - $($rc.Label): $($rc.Command) (from $($rc.Source))" -ForegroundColor White
  }
  $runChecks = Read-Host "Run these documented checks now? (Y/N)"
  if ($runChecks -match '^[Yy]') {
    Push-Location $ProjectDir
    try {
      foreach ($rc in $RepoChecks) {
        Write-Host "Running: $($rc.Command)" -ForegroundColor Cyan
        & cmd /c $rc.Command
        if ($LASTEXITCODE -eq 0) {
          Write-Host "  [PASS] $($rc.Label)" -ForegroundColor Green
          $Passed++
        } else {
          Write-Host "  [FAIL] $($rc.Label) exited with code $LASTEXITCODE" -ForegroundColor Red
          $Failed++
        }
      }
    } finally {
      Pop-Location
    }
  } else {
    $Incomplete += $RepoChecks.Count
    Write-Host "  [INCOMPLETE] Skipped repository checks." -ForegroundColor Yellow
  }
}

Write-Host ""
Write-Host "Verification Summary: $Passed passed | $Failed failed | $Incomplete incomplete" -ForegroundColor Cyan
if ($Failed -gt 0) {
  Write-Host "Troubleshooting: If you just installed a tool, close this window and run RUN.bat again so Windows reloads your PATH." -ForegroundColor Yellow
  exit 1
}
`;

  return { verifyBat, verifyPs1 };
}
