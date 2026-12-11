import type { DetectedRequirement, RepositoryAnalysis } from '../../types';
import { escapePowerShellSingleQuote, sanitizeFolderName } from '../security-validator';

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

  const safeRepoName = sanitizeFolderName(analysis.repo.repo);
  const checksPs = checks
    .map(
      (c) => `  @{ Name = '${c.name}'; Cmd = '${c.cmd}'; Required = '${c.requiredVersion}' }`
    )
    .join(",\n");

  const verifyBat = '';

  const verifyPs1 = `# RepoReady Verification Script for ${repoTitle}
$ProjectDir = Split-Path -Parent $PSScriptRoot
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
    Write-Host "  [FAIL] $($t.Name) not found in PATH. Re-run START-${safeRepoName}.bat or restart your terminal." -ForegroundColor Red
    $Failed++
  }
}

if (Test-Path (Join-Path $ProjectDir '.env.example')) {
  if (Test-Path (Join-Path $ProjectDir '.env')) {
    Write-Host "  [PASS] .env exists." -ForegroundColor Green
    $Passed++
  } else {
    Write-Host "  [INCOMPLETE] .env not created yet (copy from .env.example)." -ForegroundColor Yellow
    $Incomplete++
  }
}

Write-Host ""
Write-Host "Verification Summary: $Passed passed | $Failed failed | $Incomplete incomplete" -ForegroundColor Cyan
if ($Failed -gt 0) {
  Write-Host "Troubleshooting: If you just installed a tool, close this window and run START-${safeRepoName}.bat again so Windows reloads your PATH." -ForegroundColor Yellow
  exit 1
}
`;

  return { verifyBat, verifyPs1 };
}
