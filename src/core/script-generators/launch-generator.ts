import type { DetectedRequirement, RepositoryAnalysis } from '../../types';
import { validateCommandSafety } from '../security-validator';

export function generateLaunchScript(
  analysis: RepositoryAnalysis,
  selectedRequirements: DetectedRequirement[]
): string {
  const header = `@echo off
setlocal
title RepoReady Launch - ${analysis.repo.repo}
cd /d "%~dp0project"
echo ============================================================
echo   RepoReady Launcher: ${analysis.repo.fullName}
echo ============================================================
echo.
`;

  if (!analysis.isExecutable || analysis.projectType === 'library' || analysis.projectType === 'documentation') {
    return `${header}echo This repository is a ${analysis.projectType} rather than a standalone executable app.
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

    return `${header}echo Starting ${agentName} inside the project workspace...
echo Tip: Ensure you have signed in or configured your API key before starting.
echo.
where ${agentCmd} >nul 2>nul
if errorlevel 1 (
  echo [ERROR] '${agentCmd}' was not found. Run 1-SETUP.bat first, then reopen this launcher.
  pause
  exit /b 1
)
${agentCmd}
pause
endlocal
`;
  }

  const primaryLaunch = analysis.launchCommands.find((c) => c.safe && validateCommandSafety(c.command).safe);
  if (primaryLaunch) {
    return `${header}echo Launching: ${primaryLaunch.label}
echo Command: ${primaryLaunch.command}
echo Source: ${primaryLaunch.sourceFile}
echo.
${primaryLaunch.command}
echo.
pause
endlocal
`;
  }

  return `${header}echo No single verified launch command was detected automatically for this repository.
echo Opening USER-GUIDE.html and the project folder so you can follow the documented steps.
start "" "%~dp0USER-GUIDE.html"
explorer "%~dp0project"
pause
endlocal
`;
}
