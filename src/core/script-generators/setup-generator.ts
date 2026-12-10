import type { DetectedRequirement, RepositoryAnalysis } from '../../types';
import { escapePowerShellSingleQuote, validateCommandSafety } from '../security-validator';
import { getPlatformTarget } from '../software-registry';

export interface SetupScriptsBundle {
  setupBat: string;
  installPs1: string;
  configurePs1: string;
}

export function generateSetupScripts(
  analysis: RepositoryAnalysis,
  selectedRequirements: DetectedRequirement[]
): SetupScriptsBundle {
  const repoTitle = escapePowerShellSingleQuote(analysis.repo.fullName);
  const safeInstallCommands = analysis.installCommands.filter((c) => c.safe && validateCommandSafety(c.command).safe);

  const softwareChecks = selectedRequirements
    .filter((r) => r.registryEntry)
    .map((req) => {
      const entry = req.registryEntry!;
      const winTarget = getPlatformTarget(entry, 'windows', 'x64');
      return {
        id: entry.id,
        name: escapePowerShellSingleQuote(entry.name),
        checkCmd: escapePowerShellSingleQuote(entry.versionCheckCommand),
        wingetId: winTarget?.wingetId ? escapePowerShellSingleQuote(winTarget.wingetId) : '',
        npmPkg: winTarget?.npmGlobalPackage ? escapePowerShellSingleQuote(winTarget.npmGlobalPackage) : '',
        downloadPage: escapePowerShellSingleQuote(winTarget?.officialDownloadPage ?? entry.homepage),
        requiredVersion: escapePowerShellSingleQuote(req.requiredVersion ?? 'Any compatible'),
      };
    });

  const softwareArrayPs = softwareChecks
    .map(
      (s) => `  @{
    Id = '${s.id}'
    Name = '${s.name}'
    CheckCmd = '${s.checkCmd}'
    WingetId = '${s.wingetId}'
    NpmPkg = '${s.npmPkg}'
    DownloadPage = '${s.downloadPage}'
    RequiredVersion = '${s.requiredVersion}'
  }`
    )
    .join(",\n");

  const projectCmdsPs = safeInstallCommands
    .map(
      (c) => `  @{
    Label = '${escapePowerShellSingleQuote(c.label)}'
    Command = '${escapePowerShellSingleQuote(c.command)}'
    Source = '${escapePowerShellSingleQuote(c.sourceFile)}'
  }`
    )
    .join(",\n");

  const setupBat = `@echo off
setlocal
title RepoReady Setup - ${analysis.repo.repo}
echo ============================================================
echo   RepoReady Guided Setup: ${analysis.repo.fullName}
echo   Pinned Commit: ${analysis.repo.commitSha.slice(0, 10)}
echo ============================================================
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup\\install.ps1"
echo.
echo Setup finished. Review the output above (and setup-report.txt).
pause
endlocal
`;

  const installPs1 = `# RepoReady Guided Installer for ${repoTitle}
# Generated using validated templates. No changes are applied without your approval.
$ErrorActionPreference = 'Continue'
$RootDir = Split-Path -Parent $PSScriptRoot
$ProjectDir = Join-Path $RootDir 'project'
$ReportPath = Join-Path $RootDir 'setup-report.txt'
$ReportLines = [System.Collections.Generic.List[string]]::new()

function Log-Line([string]$Msg, [string]$Color = 'White') {
  Write-Host $Msg -ForegroundColor $Color
  $ReportLines.Add($Msg)
}

Log-Line "RepoReady Installation Report - ${repoTitle}" 'Cyan'
Log-Line "Started: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" 'Gray'
Log-Line "Pinned Commit: ${escapePowerShellSingleQuote(analysis.repo.commitSha)}" 'Gray'
Log-Line ""

$RequiredTools = @(
${softwareArrayPs}
)

$MissingTools = @()
Log-Line "[1/4] Checking installed software..." 'Yellow'
foreach ($tool in $RequiredTools) {
  $exe = ($tool.CheckCmd -split ' ')[0]
  $cmdObj = Get-Command $exe -ErrorAction SilentlyContinue
  if ($cmdObj) {
    $verOut = try { (& cmd /c "$($tool.CheckCmd) 2>&1") -join ' ' } catch { 'Detected' }
    Log-Line "  [OK] $($tool.Name) found: $verOut (required: $($tool.RequiredVersion))" 'Green'
  } else {
    Log-Line "  [MISSING] $($tool.Name) (required: $($tool.RequiredVersion))" 'Red'
    $MissingTools += $tool
  }
}

if ($MissingTools.Count -gt 0) {
  Log-Line ""
  Log-Line "[2/4] Proposed installation actions:" 'Yellow'
  foreach ($m in $MissingTools) {
    if ($m.WingetId) {
      Log-Line "  - Install $($m.Name) via WinGet (ID: $($m.WingetId))" 'White'
    } elseif ($m.NpmPkg) {
      Log-Line "  - Install $($m.Name) globally via npm (package: $($m.NpmPkg))" 'White'
    } else {
      Log-Line "  - Manual install required for $($m.Name): $($m.DownloadPage)" 'White'
    }
  }

  $hasWinget = [bool](Get-Command winget -ErrorAction SilentlyContinue)
  $answer = Read-Host "Approve these installations? (Y/N)"
  if ($answer -match '^[Yy]') {
    foreach ($m in $MissingTools) {
      if ($m.WingetId) {
        if ($hasWinget) {
          Log-Line "Installing $($m.Name) via WinGet..." 'Cyan'
          & winget install --id $m.WingetId --exact --accept-source-agreements --accept-package-agreements
          if ($LASTEXITCODE -eq 0) {
            Log-Line "  [INSTALLED] $($m.Name)" 'Green'
            $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
          } else {
            Log-Line "  [FAILED] $($m.Name). Official page: $($m.DownloadPage)" 'Red'
          }
        } else {
          Log-Line "  [MANUAL] WinGet not found. Please install $($m.Name) from: $($m.DownloadPage)" 'Yellow'
        }
      } elseif ($m.NpmPkg) {
        if (Get-Command npm -ErrorAction SilentlyContinue) {
          Log-Line "Installing $($m.Name) via npm..." 'Cyan'
          & npm install -g $m.NpmPkg
        } else {
          Log-Line "  [DEFERRED] Install Node.js first, restart your terminal, then run: npm install -g $($m.NpmPkg)" 'Yellow'
        }
      } else {
        Log-Line "  [MANUAL] Download $($m.Name) from: $($m.DownloadPage)" 'Yellow'
      }
    }
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
  } else {
    Log-Line "Skipped automatic software installation at user request." 'Yellow'
  }
} else {
  Log-Line "[2/4] All required system software is already installed." 'Green'
}

$ProjectSteps = @(
${projectCmdsPs}
)

Log-Line ""
Log-Line "[3/4] Project dependency installation:" 'Yellow'
if ($ProjectSteps.Count -eq 0) {
  Log-Line "  No project-level package installation commands were required." 'Gray'
} else {
  foreach ($step in $ProjectSteps) {
    Log-Line "  - $($step.Label): $($step.Command) (from $($step.Source))" 'White'
  }
  $projAnswer = Read-Host "Run project dependency commands inside .\\project? (Y/n)"
  if ($projAnswer -notmatch '^[Nn]') {
    Push-Location $ProjectDir
    try {
      foreach ($step in $ProjectSteps) {
        if ($step.Command -match '(?i)\bdocker(-compose)?\b') {
          docker info *> $null
          if ($LASTEXITCODE -ne 0) {
            Log-Line "[WAIT] Docker daemon is not running. Please start Docker Desktop and wait until it is ready." 'Yellow'
            Read-Host "Press Enter once Docker is running"
          }
        }
        Log-Line "Running: $($step.Command)" 'Cyan'
        & cmd /c $step.Command
        if ($LASTEXITCODE -eq 0) {
          Log-Line "  [OK] $($step.Label)" 'Green'
        } else {
          Log-Line "  [WARN] Command exited with code $LASTEXITCODE" 'Yellow'
        }
      }
    } finally {
      Pop-Location
    }
  } else {
    Log-Line "Skipped project dependency installation." 'Yellow'
  }
}

Log-Line ""
Log-Line "[4/4] Running configuration and verification..." 'Yellow'
$EnvFile = Join-Path $ProjectDir '.env'
if (-not (Test-Path $EnvFile)) {
  foreach ($tpl in @('.env.example', '.env.template', '.env.sample')) {
    $TplPath = Join-Path $ProjectDir $tpl
    if (Test-Path $TplPath) {
      Copy-Item $TplPath $EnvFile
      Log-Line "[INFO] Created .env from $tpl -- review and add any required API keys before launching." 'Yellow'
      break
    }
  }
}
& (Join-Path $PSScriptRoot 'configure.ps1')
& (Join-Path $PSScriptRoot 'verify.ps1')

$ReportLines | Out-File -FilePath $ReportPath -Encoding UTF8
Log-Line "Saved installation report to: $ReportPath" 'Cyan'
`;

  const selectedAgent = selectedRequirements.find((r) => r.registryEntry?.category === 'ai-agent');
  const mcpBlock = analysis.mcpConfigs
    .map((mcp) => {
      const server = escapePowerShellSingleQuote(mcp.serverName);
      if (selectedAgent?.softwareId === 'codex') {
        const hint = mcp.commandHint && validateCommandSafety(mcp.commandHint).safe
          ? escapePowerShellSingleQuote(mcp.commandHint)
          : '';
        return `
Write-Host "MCP Server detected: ${server}" -ForegroundColor Cyan
Write-Host "  Source: ${escapePowerShellSingleQuote(mcp.sourceFile)}" -ForegroundColor Gray
${hint ? `Write-Host "  Documented Codex command: ${hint}" -ForegroundColor White
$mcpApprove = Read-Host "Configure MCP server '${server}' for Codex now? (Y/N)"
if ($mcpApprove -match '^[Yy]') {
  if (Get-Command codex -ErrorAction SilentlyContinue) {
    & cmd /c '${hint}'
  } else {
    Write-Host "  [NOTE] 'codex' is not in PATH yet. Restart your terminal after installing Codex and run: ${hint}" -ForegroundColor Yellow
  }
}` : `Write-Host "  Follow the repository documentation (${escapePowerShellSingleQuote(mcp.sourceFile)}) to connect '${server}' MCP to Codex." -ForegroundColor Yellow`}
`;
      }
      if (selectedAgent?.softwareId === 'claude-code') {
        return `
Write-Host "MCP Server detected: ${server}" -ForegroundColor Cyan
Write-Host "  Follow the repository documentation (${escapePowerShellSingleQuote(mcp.sourceFile)}) to register '${server}' MCP in Claude Code." -ForegroundColor Yellow
`;
      }
      return `Write-Host "MCP Server detected: ${server} (see ${escapePowerShellSingleQuote(mcp.sourceFile)})" -ForegroundColor Yellow`;
    })
    .join('\n');

  const accountsBlock = analysis.accountsAndKeys
    .map((a) => `Write-Host "  - ${escapePowerShellSingleQuote(a)}" -ForegroundColor Yellow`)
    .join('\n');

  const configurePs1 = `# RepoReady Project Configuration for ${repoTitle}
$RootDir = Split-Path -Parent $PSScriptRoot
$ProjectDir = Join-Path $RootDir 'project'

Write-Host "--- Project Configuration ---" -ForegroundColor Cyan

${mcpBlock || 'Write-Host "No MCP server configuration required." -ForegroundColor Gray'}

${accountsBlock ? `Write-Host ""
Write-Host "Manual accounts / credentials documented by this repository:" -ForegroundColor Cyan
${accountsBlock}` : ''}
`;

  return { setupBat, installPs1, configurePs1 };
}
