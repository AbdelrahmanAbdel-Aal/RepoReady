import type { DetectedRequirement, RepositoryAnalysis } from '../../types';
import { escapePowerShellSingleQuote, validateCommandSafety } from '../security-validator';
import { getPlatformTarget } from '../software-registry';

export interface SetupScriptsBundle {
  setupBat: string;
  installPs1: string;
  configurePs1: string;
  runInstallPs1: string;
}

export function generateSetupScripts(
  analysis: RepositoryAnalysis,
  selectedRequirements: DetectedRequirement[],
  requireConfirm = false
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

  const setupBat = '';

  const approvalBlock = requireConfirm
    ? `  $answer = Read-Host "High-risk security warnings were flagged. Approve these installations? (y/N)"
  if ($answer -match '^[Yy]') {`
    : `  $answer = 'Y'
  if ($true) {`;

  const projApprovalBlock = requireConfirm
    ? `  $projAnswer = Read-Host "Run project dependency commands inside project folder? (y/N)"
  if ($projAnswer -match '^[Yy]') {`
    : `  if ($true) {`;

  const installPs1 = `# RepoReady Guided Installer for ${repoTitle}
$ErrorActionPreference = 'Continue'
$env:COREPACK_ENABLE_DOWNLOAD_PROMPT = '0'
$env:CI = 'true'
$env:NPM_CONFIG_YES = 'true'
$env:PIP_NO_INPUT = '1'
$ProjectDir = Split-Path -Parent $PSScriptRoot
$ReportPath = Join-Path $PSScriptRoot 'setup-report.txt'
$ReportLines = [System.Collections.Generic.List[string]]::new()
$SetupErrors = 0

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
${approvalBlock}
    foreach ($m in $MissingTools) {
      if ($m.WingetId) {
        if ($hasWinget) {
          Log-Line "Installing $($m.Name) via WinGet..." 'Cyan'
          & winget install --id $m.WingetId --exact --accept-source-agreements --accept-package-agreements --disable-interactivity
          if ($LASTEXITCODE -eq 0) {
            Log-Line "  [INSTALLED] $($m.Name)" 'Green'
            $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
          } else {
            Log-Line "  [FAILED] $($m.Name). Official page: $($m.DownloadPage)" 'Red'
            $SetupErrors++
          }
        } else {
          Log-Line "  [MANUAL] WinGet not found. Please install $($m.Name) from: $($m.DownloadPage)" 'Yellow'
          $SetupErrors++
        }
      } elseif ($m.NpmPkg) {
        if (Get-Command npm -ErrorAction SilentlyContinue) {
          Log-Line "Installing $($m.Name) via npm..." 'Cyan'
          & npm install -g $m.NpmPkg
          if ($LASTEXITCODE -ne 0) { $SetupErrors++ }
        } else {
          Log-Line "  [DEFERRED] Install Node.js first, restart your terminal, then run: npm install -g $($m.NpmPkg)" 'Yellow'
          $SetupErrors++
        }
      } else {
        Log-Line "  [MANUAL] Download $($m.Name) from: $($m.DownloadPage)" 'Yellow'
      }
    }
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
${projApprovalBlock}
    Push-Location $ProjectDir
    try {
      foreach ($step in $ProjectSteps) {
        if ($step.Command -match '(?i)\\bdocker(-compose)?\\b') {
          docker info *> $null
          if ($LASTEXITCODE -ne 0) {
            Log-Line "[WAIT] Docker daemon is not running. Please start Docker Desktop and wait until it is ready." 'Yellow'
            Read-Host "Press Enter once Docker is running"
          }
        }
        Log-Line "Running: $($step.Command)" 'Cyan'
        & cmd /c "$($step.Command) < nul"
        if ($LASTEXITCODE -eq 0) {
          Log-Line "  [OK] $($step.Label)" 'Green'
        } else {
          Log-Line "  [ERROR] Command exited with code $LASTEXITCODE" 'Red'
          $SetupErrors++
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
Log-Line "[4/4] Running configuration..." 'Yellow'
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

$ReportLines | Out-File -FilePath $ReportPath -Encoding UTF8
Log-Line "Saved installation report to: $ReportPath" 'Cyan'
if ($SetupErrors -gt 0) {
  exit 1
}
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
${hint ? `Write-Host "  Documented Codex command: ${hint}" -ForegroundColor White` : `Write-Host "  Follow the repository documentation (${escapePowerShellSingleQuote(mcp.sourceFile)}) to connect '${server}' MCP to Codex." -ForegroundColor Yellow`}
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
$ProjectDir = Split-Path -Parent $PSScriptRoot

Write-Host "--- Project Configuration ---" -ForegroundColor Cyan

${mcpBlock || 'Write-Host "No MCP server configuration required." -ForegroundColor Gray'}

${accountsBlock ? `Write-Host ""
Write-Host "Manual accounts / credentials documented by this repository:" -ForegroundColor Cyan
${accountsBlock}` : ''}
`;

  const runInstallPs1 = `# RepoReady Progress Wrapper for ${repoTitle}
$InstallScript = Join-Path $PSScriptRoot 'install.ps1'
$LogFile = Join-Path $PSScriptRoot 'install.log'
$CmdArgs = '/c powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + $InstallScript + '" > "' + $LogFile + '" 2>&1 < nul'
$Proc = Start-Process -FilePath 'cmd.exe' -ArgumentList $CmdArgs -NoNewWindow -PassThru
$Sw = [Diagnostics.Stopwatch]::StartNew()
while (-not $Proc.HasExited) {
  $Pct = [Math]::Min(95, [Math]::Max(5, [int][Math]::Round(95 * (1 - [Math]::Exp(-$Sw.Elapsed.TotalSeconds / 15)))))
  $Filled = [int][Math]::Floor($Pct / 5)
  $Bar = ('#' * $Filled) + ('-' * (20 - $Filled))
  [Console]::Write([char]13 + '    [' + $Bar + '] ' + $Pct.ToString().PadLeft(3) + '%  Installing dependencies...   ')
  Start-Sleep -Milliseconds 500
}
$Proc.WaitForExit()
$ExitCode = if ($null -eq $Proc.ExitCode) { 0 } else { [int]$Proc.ExitCode }
if ($ExitCode -eq 0) {
  [Console]::WriteLine([char]13 + '    [####################] 100%  Dependencies installed!      ')
  exit 0
} else {
  [Console]::WriteLine('')
  Write-Host ''
  Write-Host '[ERROR] Setup failed. Recent log output:' -ForegroundColor Red
  if (Test-Path $LogFile) {
    Get-Content -Path $LogFile -Tail 20
  }
  exit 1
}
`;

  return { setupBat, installPs1, configurePs1, runInstallPs1 };
}
