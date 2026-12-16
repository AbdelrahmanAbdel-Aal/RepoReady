import type { CompatibilityReport, DeviceInfo, RepositoryAnalysis } from '../types';

export function evaluateCompatibility(
  analysis: RepositoryAnalysis,
  device: DeviceInfo
): CompatibilityReport {
  const warnings: string[] = [];
  const blockers: string[] = [];
  const deviceNotes: string[] = [];

  if (device.os === 'unknown') {
    warnings.push('Your operating system could not be reliably detected. Use the Edit button in the Device card to select Windows, macOS, or Linux.');
  }
  if (device.arch === 'unknown') {
    deviceNotes.push('CPU architecture was not exposed by the browser. Verify x64 vs ARM64 before running binary installers.');
  }

  if (device.os !== 'unknown' && !analysis.supportedOS.includes(device.os)) {
    blockers.push(
      `This repository documents support for ${analysis.supportedOS.join(', ')} only and appears incompatible with ${device.os}.`
    );
  }

  for (const note of analysis.osNotes) {
    warnings.push(note);
  }

  if (device.os === 'windows') {
    const hasGit = analysis.requirements.some((r) => r.softwareId === 'git');
    if (hasGit) {
      deviceNotes.push('On Windows, Git for Windows provides Git Bash, which is recommended for running documented shell checks.');
    }
    if (analysis.requirements.some((r) => r.softwareId === 'docker')) {
      deviceNotes.push('Docker Desktop on Windows typically requires WSL 2 and hardware virtualization enabled.');
    }
  }

  if (device.os === 'macos') {
    deviceNotes.push('macOS setup packages use Start <repo>.app with Homebrew formulas and casks.');
  } else if (device.os === 'linux') {
    deviceNotes.push('Linux setup packages use START-<repo>.desktop and auto-detect APT, DNF, or Pacman.');
  }

  if (analysis.securityWarnings.some((w) => w.severity === 'blocked')) {
    warnings.push('One or more commands discovered in the repository were blocked by RepoReady security rules and excluded from automation.');
  }

  if (blockers.length > 0) {
    return {
      level: 'incompatible',
      summary: `Incompatible with ${device.os}`,
      warnings,
      blockers,
      deviceNotes,
    };
  }

  if (device.os === 'unknown' || analysis.analysisConfidence === 'low') {
    return {
      level: 'unknown',
      summary: 'Compatibility needs manual confirmation',
      warnings,
      blockers,
      deviceNotes,
    };
  }

  if (warnings.length > 0 || analysis.analysisConfidence === 'partial') {
    const partialWarnings =
      warnings.length > 0
        ? warnings
        : analysis.completenessNotes.length > 0
          ? [...analysis.completenessNotes]
          : [`Partial analysis confidence for ${device.os}.`];
    return {
      level: 'partial',
      summary: `Compatible with ${device.os} (notes apply)`,
      warnings: partialWarnings,
      blockers,
      deviceNotes,
    };
  }

  return {
    level: 'compatible',
    summary: `Compatible with ${device.os} (${device.arch})`,
    warnings,
    blockers,
    deviceNotes,
  };
}
