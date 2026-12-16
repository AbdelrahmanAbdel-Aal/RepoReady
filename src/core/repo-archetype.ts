import type {
  OperatingSystem,
  RepoNextStepItem,
  RepositoryAnalysis,
} from '../types';
import type { RepoSnapshot } from './github-client';
import { sanitizeFolderName, validateCommandSafety } from './security-validator';

function extractPackageMetadata(snapshot: RepoSnapshot): { name: string; ecosystem: 'npm' | 'pypi' | 'cargo' | 'unknown' } {
  const pkgRaw = snapshot.files['package.json'];
  if (pkgRaw) {
    try {
      const parsed = JSON.parse(pkgRaw) as { name?: string };
      if (parsed.name?.trim()) {
        return { name: parsed.name.trim(), ecosystem: 'npm' };
      }
    } catch {
      // ignore
    }
  }

  const pyRaw = snapshot.files['pyproject.toml'];
  if (pyRaw) {
    const m = pyRaw.match(/^\s*name\s*=\s*["']([^"']+)["']/m);
    if (m?.[1]) {
      return { name: m[1].trim(), ecosystem: 'pypi' };
    }
  }

  const cargoRaw = snapshot.files['Cargo.toml'];
  if (cargoRaw) {
    const m = cargoRaw.match(/^\s*name\s*=\s*["']([^"']+)["']/m);
    if (m?.[1]) {
      return { name: m[1].trim(), ecosystem: 'cargo' };
    }
  }

  return { name: snapshot.metadata.repo, ecosystem: 'unknown' };
}

export function detectRepoNextSteps(
  snapshot: RepoSnapshot,
  analysis: Omit<RepositoryAnalysis, 'nextSteps'> | RepositoryAnalysis,
  targetOs?: OperatingSystem
): RepoNextStepItem[] {
  const steps: RepoNextStepItem[] = [];
  const safeRepoName = sanitizeFolderName(snapshot.metadata.repo);
  const treeLower = snapshot.tree.map((t) => t.path.toLowerCase());
  const allFileEntries = Object.entries(snapshot.files);
  const allText = allFileEntries.map(([, v]) => v).join('\n');

  // 0. release-url
  if (snapshot.isReleaseUrl || analysis.isReleaseUrl) {
    steps.push({
      archetype: 'release-url',
      title: 'Download Pre-Built Binary from GitHub Releases',
      description: `You pasted a GitHub Releases link (${safeRepoName}/releases). Check the Releases page on GitHub for pre-built installers or binaries if you do not want to build from source.`,
      actionItems: [`${snapshot.metadata.htmlUrl}/releases`],
    });
  }

  // 1. library-sdk
  if (analysis.projectType === 'library') {
    const pkg = extractPackageMetadata(snapshot);
    const usageHint =
      pkg.ecosystem === 'npm'
        ? `Install with \`npm install ${pkg.name}\` and import it in your project.`
        : pkg.ecosystem === 'pypi'
          ? `Install with \`pip install ${pkg.name}\` and import it in Python.`
          : pkg.ecosystem === 'cargo'
            ? `Add \`${pkg.name}\` to your Cargo.toml dependencies.`
            : `Import \`${pkg.name}\` into your own project.`;

    steps.push({
      archetype: 'library-sdk',
      title: `Library / SDK (${pkg.name})`,
      description: `This repository is a reusable library rather than a standalone app. ${usageHint} Check ${safeRepoName}/README.md for API examples.`,
      actionItems: [
        `Package name: ${pkg.name}`,
        `Read ${safeRepoName}/README.md for usage examples`,
      ],
    });
  }

  // 2. requires-api-keys
  const hasEnvTemplate =
    analysis.envVariables.length > 0 ||
    treeLower.some((p) => {
      const base = p.split('/').pop() ?? '';
      return base === '.env.example' || base === '.env.template' || base === '.env.sample';
    });
  if (hasEnvTemplate) {
    const varNames = analysis.envVariables.map((v) => v.name);
    steps.push({
      archetype: 'requires-api-keys',
      title: 'Add API Keys & Environment Variables',
      description: `RepoReady creates ${safeRepoName}/.env from the template automatically, but you must fill in your own credentials inside ${safeRepoName}/.env before the app can connect.`,
      actionItems: varNames.length > 0 ? varNames.slice(0, 10) : [`Edit ${safeRepoName}/.env`],
    });
  }

  // 3. requires-database-docker
  const hasCompose = treeLower.some((p) => {
    const base = p.split('/').pop() ?? '';
    return base === 'docker-compose.yml' || base === 'docker-compose.yaml' || base === 'compose.yml';
  });
  const requiresDocker = analysis.requirements.some(
    (r) => r.softwareId === 'docker' && r.status === 'required'
  );
  if (analysis.externalServices.length > 0 || hasCompose || requiresDocker) {
    const services = analysis.externalServices.length > 0 ? analysis.externalServices.join(', ') : 'container services';
    steps.push({
      archetype: 'requires-database-docker',
      title: 'Start Docker / Database Services',
      description: `This project relies on ${services}. Make sure Docker Desktop (or the required local database service) is running before launching ${safeRepoName}.`,
      actionItems: analysis.externalServices.length > 0 ? analysis.externalServices : ['Docker Desktop'],
    });
  }

  // 4. mobile-game
  const hasFlutter = treeLower.some((p) => p.endsWith('pubspec.yaml'));
  const pkgJsonStr = snapshot.files['package.json'] ?? '';
  const hasReactNative = /"react-native"|"expo"/i.test(pkgJsonStr);
  const hasAndroidIos =
    treeLower.some((p) => p.includes('androidmanifest.xml') || p.includes('.xcodeproj') || p.includes('.xcworkspace') || p.endsWith('podfile'));
  const hasUnity = treeLower.some(
    (p) => p.includes('projectsettings/projectversion.txt') || p.endsWith('.unity')
  );
  if (hasFlutter || hasReactNative || hasAndroidIos || hasUnity) {
    const ides: string[] = [];
    if (hasUnity) ides.push('Unity Hub');
    if (hasFlutter || hasReactNative || treeLower.some((p) => p.includes('android'))) ides.push('Android Studio');
    if (hasFlutter || hasReactNative || treeLower.some((p) => p.includes('.xcodeproj') || p.includes('ios/'))) ides.push('Xcode (macOS)');
    const ideList = ides.length > 0 ? ides.join(', ') : 'Android Studio, Xcode, or Unity Hub';
    steps.push({
      archetype: 'mobile-game',
      title: 'Open in Mobile / Game IDE',
      description: `Mobile and game projects require an emulator, simulator, or game engine editor. Open the ${safeRepoName}/ folder in ${ideList} to build and run.`,
      actionItems: ides,
    });
  }

  // 5. embedded-hardware
  const hasArduino = treeLower.some((p) => p.endsWith('.ino'));
  const hasPlatformIo = treeLower.some((p) => p.endsWith('platformio.ini'));
  const hasEmbeddedSdk = treeLower.some((p) => p.endsWith('.ioc') || p.endsWith('sdkconfig'));
  if (hasArduino || hasPlatformIo || hasEmbeddedSdk) {
    const tools = [
      hasArduino ? 'Arduino IDE' : null,
      hasPlatformIo ? 'PlatformIO' : null,
      hasEmbeddedSdk ? 'ESP-IDF / STM32CubeIDE' : null,
    ].filter((x): x is string => Boolean(x));
    steps.push({
      archetype: 'embedded-hardware',
      title: 'Connect Microcontroller & Flash Firmware',
      description: `This is an embedded/hardware project. Connect your board via USB and flash the firmware inside ${safeRepoName}/ using ${tools.join(' or ')}.`,
      actionItems: tools,
    });
  }

  // 6. gpu-ml-heavy
  const mlDepsMatch = allFileEntries.some(
    ([p, content]) =>
      /(?:requirements|pyproject|environment)/i.test(p) &&
      /\b(?:torch|tensorflow|transformers|diffusers|vllm|bitsandbytes|llama-cpp-python|cupy)\b/i.test(content)
  );
  const mlWeightsInTree = treeLower.some((p) => /\.(?:safetensors|gguf|ckpt)$/i.test(p));
  const cudaInDocs = /\b(?:nvidia\s+gpu|cuda\s+\d+|requires\s+cuda|download\s+(?:the\s+)?model\s+weights)\b/i.test(allText);
  if (mlDepsMatch || mlWeightsInTree || cudaInDocs) {
    steps.push({
      archetype: 'gpu-ml-heavy',
      title: 'Verify NVIDIA GPU / CUDA & Model Weights',
      description: `This AI/ML project may require a compatible NVIDIA GPU with CUDA drivers installed and large model weights downloaded separately. Check ${safeRepoName}/README.md for hardware and weight-download steps.`,
    });
  }

  // 7. os-locked
  if (analysis.supportedOS.length > 0 && analysis.supportedOS.length < 3) {
    const supportedLabel = analysis.supportedOS
      .map((o) => (o === 'macos' ? 'macOS' : o === 'linux' ? 'Linux' : 'Windows'))
      .join(' / ');
    const mismatch = targetOs && targetOs !== 'unknown' && !analysis.supportedOS.includes(targetOs);
    steps.push({
      archetype: 'os-locked',
      title: mismatch
        ? `Requires ${supportedLabel} (Not Supported on ${targetOs})`
        : `${supportedLabel}-Only Project`,
      description: mismatch
        ? `This repository only supports ${supportedLabel} and cannot run natively on ${targetOs}. Switch to a ${supportedLabel} machine or compatible VM/container.`
        : `This repository targets ${supportedLabel} specifically (e.g. Xcode/Swift or Linux system packages).`,
    });
  }

  // 8. monorepo
  let hasWorkspaces = false;
  if (pkgJsonStr) {
    try {
      const parsed = JSON.parse(pkgJsonStr) as { workspaces?: unknown };
      if (parsed.workspaces) hasWorkspaces = true;
    } catch {
      // ignore
    }
  }
  const hasMonorepoConfig = treeLower.some((p) => {
    const base = p.split('/').pop() ?? '';
    return base === 'pnpm-workspace.yaml' || base === 'lerna.json' || base === 'turbo.json' || base === 'nx.json';
  });
  const subPackages = Array.from(
    new Set(
      treeLower
        .map((p) => p.match(/^((?:apps|packages)\/[^/]+)\//)?.[1])
        .filter((x): x is string => Boolean(x))
    )
  );
  if (hasWorkspaces || hasMonorepoConfig || subPackages.length >= 2) {
    const sampleDirs = subPackages.slice(0, 6);
    steps.push({
      archetype: 'monorepo',
      title: 'Monorepo Workspace Detected',
      description: `This repository contains multiple sub-packages inside ${safeRepoName}/. Inspect the target app or package subfolder inside ${safeRepoName}/ if you want to run or edit a specific module.`,
      actionItems: sampleDirs.length > 0 ? sampleDirs : undefined,
    });
  }

  // 9. docs-only
  if (analysis.projectType === 'documentation') {
    steps.push({
      archetype: 'docs-only',
      title: 'Documentation / Content Repository',
      description: `This repository contains documentation, notes, or dataset files with no software runtime required. All files are organized inside ${safeRepoName}/ — open ${safeRepoName}/README.md to start browsing.`,
    });
  }

  // 10. no-start-command (build-only or missing runnable entry point)
  const hasDirectStart =
    analysis.launchCommands.some((c) => c.safe && validateCommandSafety(c.command).safe) ||
    analysis.projectType === 'ai-agent-workflow' ||
    Boolean(analysis.hasRunnableEntry);
  if (steps.length === 0 && analysis.isExecutable && !hasDirectStart) {
    steps.push({
      archetype: 'no-start-command',
      title: 'No Direct Start Command Detected',
      description: `No automatic start or dev command was detected for ${safeRepoName} (for example, it only defines build scripts or lacks a recognized entry point). Check ${safeRepoName}/README.md for launch instructions.`,
      actionItems: [`Open ${safeRepoName}/README.md`],
    });
  }

  return steps;
}

export function localizeNextStepsForOs(
  steps: RepoNextStepItem[],
  analysis: RepositoryAnalysis,
  targetOs: OperatingSystem
): RepoNextStepItem[] {
  if (!targetOs || targetOs === 'unknown') return steps;
  return steps.map((step) => {
    if (step.archetype !== 'os-locked' || analysis.supportedOS.length === 0) return step;
    const supportedLabel = analysis.supportedOS
      .map((o) => (o === 'macos' ? 'macOS' : o === 'linux' ? 'Linux' : 'Windows'))
      .join(' / ');
    const mismatch = !analysis.supportedOS.includes(targetOs);
    if (!mismatch) return step;
    return {
      ...step,
      title: `Requires ${supportedLabel} (Not Supported on ${targetOs})`,
      description: `This repository only supports ${supportedLabel} and cannot run natively on ${targetOs}. Switch to a ${supportedLabel} machine or compatible VM/container.`,
    };
  });
}

export interface LaunchReadinessInfo {
  status: 'ready' | 'guided';
  label: string;
  detail: string;
  reasons: string[];
}

const ARCHETYPE_REASON_MAP: Record<string, string> = {
  'release-url': 'Release link pasted — check GitHub Releases for pre-built binaries',
  'no-start-command': 'No direct start command detected — see USER-GUIDE.html',
  'requires-api-keys': 'Requires .env / API keys',
  'requires-database-docker': 'Docker / multi-service setup',
  'embedded-hardware': 'Hardware / mobile environment',
  'mobile-game': 'Hardware / mobile environment',
  'library-sdk': 'Library / non-runnable repo',
  'docs-only': 'Library / non-runnable repo',
  'gpu-ml-heavy': 'Requires NVIDIA GPU / CUDA',
  'os-locked': 'OS compatibility restriction',
  'monorepo': 'Monorepo workspace setup',
};

export function evaluateLaunchReadiness(
  analysis: RepositoryAnalysis,
  targetOs: OperatingSystem
): LaunchReadinessInfo {
  if (analysis.isReleaseUrl) {
    return {
      status: 'guided',
      label: 'This repo needs extra steps (included in USER-GUIDE.html)',
      detail: 'Release link pasted — check GitHub Releases for pre-built binaries',
      reasons: ['Release link pasted — check GitHub Releases for pre-built binaries'],
    };
  }

  const localizedSteps = localizeNextStepsForOs(analysis.nextSteps ?? [], analysis, targetOs);
  const hasConcreteStartEntry =
    analysis.launchCommands.some((c) => c.safe && validateCommandSafety(c.command).safe) ||
    analysis.projectType === 'ai-agent-workflow' ||
    Boolean(analysis.hasRunnableEntry);

  if (localizedSteps.length === 0 && analysis.isExecutable && hasConcreteStartEntry) {
    return {
      status: 'ready',
      label: 'This repo can be launched in 1 click',
      detail: 'Auto-installs & runs locally via START script',
      reasons: [],
    };
  }

  const reasons = Array.from(
    new Set(
      localizedSteps
        .map((step) => ARCHETYPE_REASON_MAP[step.archetype] ?? step.title)
        .filter(Boolean)
    )
  );

  if (reasons.length === 0) {
    reasons.push(
      !hasConcreteStartEntry
        ? 'No direct start command detected — see USER-GUIDE.html'
        : 'Manual setup steps detected'
    );
  }

  return {
    status: 'guided',
    label: 'This repo needs extra steps (included in USER-GUIDE.html)',
    detail: reasons.slice(0, 2).join(' · '),
    reasons,
  };
}
