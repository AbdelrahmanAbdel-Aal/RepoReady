import type { DetectedRequirement, RepositoryAnalysis } from '../../types';
import { validateCommandSafety } from '../security-validator';

/**
 * Formats a verified launch command, binding Vite and Next.js dev servers to IPv4 127.0.0.1.
 */
export function formatLaunchCommand(command: string, analysis: RepositoryAnalysis): string {
  const usesVite = analysis.frameworks.some((f) => f.toLowerCase() === 'vite');
  const usesNext = analysis.frameworks.some((f) => f.toLowerCase() === 'next.js');

  if (usesVite && !/--host\b/i.test(command)) {
    if (/^npm\s+(run\s+dev|start)\b/i.test(command)) {
      return `${command} -- --host 127.0.0.1`;
    }
    if (/^((yarn|pnpm)\s+(dev|start)|npx\s+vite)\b/i.test(command)) {
      return `${command} --host 127.0.0.1`;
    }
  }

  if (usesNext && !/(\s-H\b|--hostname\b)/i.test(command)) {
    if (/^npm\s+run\s+dev\b/i.test(command)) {
      return `${command} -- -H 127.0.0.1`;
    }
    if (/^((yarn|pnpm)\s+dev|(npx\s+)?next\s+dev)\b/i.test(command)) {
      return `${command} -H 127.0.0.1`;
    }
  }

  return command;
}

export function generateLaunchScript(
  analysis: RepositoryAnalysis,
  selectedRequirements: DetectedRequirement[]
): string {
  const preamble = `@echo off
setlocal
title RepoReady - ${analysis.repo.repo}
cd /d "%~dp0"
echo ============================================================
echo   RepoReady: ${analysis.repo.fullName}
echo   Pinned Commit: ${analysis.repo.commitSha.slice(0, 10)}
echo ============================================================
echo.

if exist "%~dp0setup\\.setup-complete" (
  echo [INFO] Setup already completed ^(delete setup\\.setup-complete to re-run setup^).
  goto :step_verify
)

echo [Step 1/3] Running first-time setup and dependency installation...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup\\install.ps1"
if errorlevel 1 (
  echo [ERROR] Setup failed. Review the output above and re-run RUN.bat.
  pause
  exit /b 1
)

for /f "usebackq delims=" %%P in (\`powershell.exe -NoProfile -Command "[System.Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [System.Environment]::GetEnvironmentVariable('Path','User')"\`) do set "PATH=%%P"

:step_verify
echo.
echo [Step 2/3] Verifying environment...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup\\verify.ps1"
if errorlevel 1 (
  echo [ERROR] Verification failed. Resolve any missing tools above and re-run RUN.bat.
  pause
  exit /b 1
)
if not exist "%~dp0setup\\.setup-complete" (
  echo completed>"%~dp0setup\\.setup-complete"
)

echo.
echo [Step 3/3] Launching ${analysis.repo.repo}...
cd /d "%~dp0project"
`;

  if (!analysis.isExecutable || analysis.projectType === 'library' || analysis.projectType === 'documentation') {
    return `${preamble}echo This repository is a ${analysis.projectType} rather than a standalone executable app.
echo Opening USER-GUIDE.html with instructions on how to use or import it...
start "" "%~dp0USER-GUIDE.html"
pause
endlocal
`;
  }

  if (analysis.projectType === 'ai-agent-workflow') {
    const selectedAgent = selectedRequirements.find((r) => r.registryEntry?.category === 'ai-agent');
    const agentCmd = selectedAgent?.softwareId === 'claude-code' ? 'claude' : 'codex';
    const agentName = selectedAgent?.name ?? 'OpenAI Codex CLI';

    return `${preamble}echo Starting ${agentName} inside the project workspace...
echo Tip: Ensure you have signed in or configured your API key before starting.
echo.
where ${agentCmd} >nul 2>nul
if errorlevel 1 (
  echo [ERROR] '${agentCmd}' was not found. Delete setup\\.setup-complete and re-run RUN.bat.
  pause
  exit /b 1
)
call ${agentCmd}
pause
endlocal
`;
  }

  const primaryLaunch = analysis.launchCommands.find((c) => c.safe && validateCommandSafety(c.command).safe);
  if (primaryLaunch) {
    const launchCmd = formatLaunchCommand(primaryLaunch.command, analysis);
    const isDocker = /\bdocker(-compose)?\b/i.test(launchCmd);
    const dockerCheck = isDocker
      ? `docker info >nul 2>&1
if errorlevel 1 (
  echo [WAIT] Docker daemon is not running. Please start Docker Desktop and wait until it is ready.
  pause
)
`
      : '';
    return `${preamble}echo Launching: ${primaryLaunch.label}
echo Command: ${launchCmd}
echo Source: ${primaryLaunch.sourceFile}
echo.
if exist "package.json" if not exist "node_modules" (
  echo [ERROR] Dependencies are not installed yet. Delete setup\\.setup-complete and re-run RUN.bat.
  pause
  exit /b 1
)
if exist ".venv\\Scripts\\activate.bat" (call ".venv\\Scripts\\activate.bat") else if exist "venv\\Scripts\\activate.bat" (call "venv\\Scripts\\activate.bat")
set "CONDA_ENV="
if not exist "environment.yml" goto :skip_conda
where conda >nul 2>nul
if errorlevel 1 goto :skip_conda
for /f "tokens=2 delims=: " %%E in ('findstr /R /B "name:" "environment.yml"') do set "CONDA_ENV=%%E"
if defined CONDA_ENV call conda activate %CONDA_ENV%
:skip_conda
if not exist ".env" goto :skip_env_check
findstr /R /I "your_api_key CHANGEME REPLACE_ME sk-xxx" ".env" >nul 2>nul
if not errorlevel 1 echo [WARNING] project\\.env still contains placeholder API keys. Update project\\.env if the app fails to connect.
:skip_env_check
${dockerCheck}set HOST=127.0.0.1
set STREAMLIT_SERVER_ADDRESS=127.0.0.1
call ${launchCmd}
echo.
pause
endlocal
`;
  }

  return `${preamble}echo No single verified launch command was detected automatically for this repository.
echo Opening USER-GUIDE.html and the project folder so you can follow the documented steps.
start "" "%~dp0USER-GUIDE.html"
explorer "%~dp0project"
pause
endlocal
`;
}
