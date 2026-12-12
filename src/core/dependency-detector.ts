import type {
  CommandStep,
  DetectedRequirement,
  EnvVariableRequirement,
  McpConfiguration,
  OperatingSystem,
  RequirementCategory,
  RequirementEvidence,
} from '../types';
import { getSoftwareById } from './software-registry';
import { validateCommandSafety } from './security-validator';

export interface DetectionContext {
  files: Record<string, string>;
  treePaths: string[];
  description: string;
  primaryLanguage?: string;
}

export interface DetectionAccumulator {
  requirements: Map<string, DetectedRequirement>;
  frameworks: Set<string>;
  externalServices: Set<string>;
  envVariables: Map<string, EnvVariableRequirement>;
  accountsAndKeys: Set<string>;
  mcpConfigs: McpConfiguration[];
  installCommands: CommandStep[];
  verifyCommands: CommandStep[];
  launchCommands: CommandStep[];
  manualSteps: Set<string>;
  supportedOS: Set<OperatingSystem>;
  osNotes: Set<string>;
  hasBashScripts: boolean;
}

function addRequirement(
  acc: DetectionAccumulator,
  softwareId: string,
  status: RequirementCategory,
  evidence: RequirementEvidence,
  requiredVersion?: string,
  alternativeGroup?: string
) {
  const reg = getSoftwareById(softwareId);
  const existing = acc.requirements.get(softwareId);
  if (existing) {
    existing.evidence.push(evidence);
    if (status === 'required' && existing.status !== 'required') {
      existing.status = 'required';
      existing.selected = true;
    }
    if (requiredVersion && !existing.requiredVersion) {
      existing.requiredVersion = requiredVersion;
    }
    return;
  }

  acc.requirements.set(softwareId, {
    softwareId,
    name: reg?.name ?? softwareId,
    shortDescription: reg?.shortDescription ?? 'Detected project dependency.',
    requiredVersion,
    recommendedVersion: reg?.recommendedVersion,
    status,
    alternativeGroup,
    selected: status === 'required' || status === 'recommended',
    evidence: [evidence],
    registryEntry: reg,
  });
}

function pushCommand(list: CommandStep[], label: string, command: string, sourceFile: string) {
  const trimmed = command.trim();
  if (!trimmed || list.some((c) => c.command === trimmed)) return;
  const safety = validateCommandSafety(trimmed);
  list.push({
    label,
    command: trimmed,
    sourceFile,
    safe: safety.safe,
    riskReason: safety.reason,
    requiresApproval: true,
  });
}

function findFileInsensitive(files: Record<string, string>, name: string): [string, string] | null {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(files)) {
    if (k.toLowerCase() === lower || k.toLowerCase().endsWith(`/${lower}`)) {
      return [k, v];
    }
  }
  return null;
}

export function runRuleBasedDetection(ctx: DetectionContext): DetectionAccumulator {
  const acc: DetectionAccumulator = {
    requirements: new Map(),
    frameworks: new Set(),
    externalServices: new Set(),
    envVariables: new Map(),
    accountsAndKeys: new Set(),
    mcpConfigs: [],
    installCommands: [],
    verifyCommands: [],
    launchCommands: [],
    manualSteps: new Set(),
    supportedOS: new Set(),
    osNotes: new Set(),
    hasBashScripts: false,
  };

  const lowerPaths = ctx.treePaths.map((p) => p.toLowerCase());
  acc.hasBashScripts = lowerPaths.some((p) => p.endsWith('.sh'));

  // --- 1. package.json (Node.js / React / Next / Vite / Express / Electron) ---
  const pkgEntry = findFileInsensitive(ctx.files, 'package.json');
  if (pkgEntry) {
    const [filePath, raw] = pkgEntry;
    try {
      const pkg = JSON.parse(raw) as {
        engines?: { node?: string };
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        packageManager?: string;
        bin?: unknown;
      };
      addRequirement(
        acc,
        'nodejs',
        'required',
        { sourceFile: filePath, snippet: pkg.engines?.node ? `"node": "${pkg.engines.node}"` : 'package.json present', reason: 'Node.js package manifest detected.' },
        pkg.engines?.node
      );

      const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (allDeps.react) acc.frameworks.add('React');
      if (allDeps.next) acc.frameworks.add('Next.js');
      if (allDeps.vite) acc.frameworks.add('Vite');
      if (allDeps.vue) acc.frameworks.add('Vue');
      if (allDeps.express) acc.frameworks.add('Express');
      if (allDeps.electron) acc.frameworks.add('Electron');
      if (allDeps.tailwindcss) acc.frameworks.add('Tailwind CSS');

      const usesPnpm = lowerPaths.includes('pnpm-lock.yaml') || pkg.packageManager?.startsWith('pnpm');
      const usesYarn = lowerPaths.includes('yarn.lock') || pkg.packageManager?.startsWith('yarn');

      if (usesPnpm) {
        addRequirement(acc, 'pnpm', 'required', { sourceFile: 'pnpm-lock.yaml', snippet: 'pnpm-lock.yaml', reason: 'Repository uses pnpm.' });
        pushCommand(acc.installCommands, 'Install Node.js dependencies (pnpm)', 'pnpm install', filePath);
      } else if (usesYarn) {
        addRequirement(acc, 'yarn', 'required', { sourceFile: 'yarn.lock', snippet: 'yarn.lock', reason: 'Repository uses Yarn.' });
        pushCommand(acc.installCommands, 'Install Node.js dependencies (yarn)', 'yarn install', filePath);
      } else {
        pushCommand(acc.installCommands, 'Install Node.js dependencies (npm)', 'npm install', filePath);
      }

      const runner = usesPnpm ? 'pnpm' : usesYarn ? 'yarn' : 'npm run';
      if (pkg.scripts?.test) {
        pushCommand(acc.verifyCommands, 'Run project test suite', usesPnpm ? 'pnpm test' : usesYarn ? 'yarn test' : 'npm test', filePath);
      }
      if (pkg.scripts?.dev) {
        pushCommand(acc.launchCommands, 'Start development server', `${runner} dev`, filePath);
      } else if (pkg.scripts?.start) {
        pushCommand(acc.launchCommands, 'Start application', usesPnpm ? 'pnpm start' : usesYarn ? 'yarn start' : 'npm start', filePath);
      }
    } catch {
      acc.osNotes.add(`Could not parse ${filePath} as valid JSON.`);
    }
  }

  // --- 2. Python (pyproject.toml, requirements.txt, uv.lock, Pipfile) ---
  const uvLock = lowerPaths.find((p) => p === 'uv.lock');
  const pyproject = findFileInsensitive(ctx.files, 'pyproject.toml');
  const reqTxt = findFileInsensitive(ctx.files, 'requirements.txt');
  const pipfile = findFileInsensitive(ctx.files, 'pipfile');

  if (uvLock) {
    addRequirement(acc, 'uv', 'required', { sourceFile: 'uv.lock', snippet: 'uv.lock', reason: 'Astral uv lockfile detected.' });
    pushCommand(acc.installCommands, 'Sync Python environment with uv', 'uv sync', 'uv.lock');
  }

  if (pyproject) {
    const [filePath, raw] = pyproject;
    const pyVer = raw.match(/requires-python\s*=\s*["']([^"']+)["']/i)?.[1];
    addRequirement(
      acc,
      'python',
      uvLock ? 'recommended' : 'required',
      { sourceFile: filePath, snippet: pyVer ? `requires-python = "${pyVer}"` : 'pyproject.toml present', reason: 'Python project configuration detected.' },
      pyVer
    );
    if (/fastapi/i.test(raw)) acc.frameworks.add('FastAPI');
    if (/django/i.test(raw)) acc.frameworks.add('Django');
    if (/flask/i.test(raw)) acc.frameworks.add('Flask');
    if (/streamlit/i.test(raw)) acc.frameworks.add('Streamlit');
    if (/pytest/i.test(raw)) {
      pushCommand(acc.verifyCommands, 'Run pytest checks', uvLock ? 'uv run pytest' : 'pytest', filePath);
    }
    if (!uvLock) {
      pushCommand(acc.installCommands, 'Install Python package', 'pip install -e .', filePath);
    }
  }

  if (reqTxt) {
    const [filePath, raw] = reqTxt;
    addRequirement(acc, 'python', 'required', { sourceFile: filePath, snippet: 'requirements.txt', reason: 'Python dependencies list detected.' });
    if (/fastapi/i.test(raw)) acc.frameworks.add('FastAPI');
    if (/django/i.test(raw)) acc.frameworks.add('Django');
    if (/flask/i.test(raw)) acc.frameworks.add('Flask');
    if (/streamlit/i.test(raw)) acc.frameworks.add('Streamlit');
    if (/gradio/i.test(raw)) acc.frameworks.add('Gradio');
    pushCommand(acc.installCommands, 'Install Python dependencies', 'pip install -r requirements.txt', filePath);
  }

  if (pipfile) {
    const [filePath] = pipfile;
    addRequirement(acc, 'python', 'required', { sourceFile: filePath, snippet: 'Pipfile', reason: 'Pipenv configuration detected.' });
  }

  const envYml = findFileInsensitive(ctx.files, 'environment.yml');
  if (envYml) {
    const [filePath] = envYml;
    addRequirement(acc, 'python', 'required', {
      sourceFile: filePath,
      snippet: filePath,
      reason: 'Conda environment.yml configuration detected.',
    });
  }

  // --- 3. Docker ---
  const dockerfile = findFileInsensitive(ctx.files, 'dockerfile');
  const compose = findFileInsensitive(ctx.files, 'docker-compose.yml') ?? findFileInsensitive(ctx.files, 'docker-compose.yaml') ?? findFileInsensitive(ctx.files, 'compose.yml');
  if (compose) {
    const [filePath, raw] = compose;
    addRequirement(acc, 'docker', 'required', { sourceFile: filePath, snippet: filePath, reason: 'Docker Compose multi-container stack detected.' });
    pushCommand(acc.launchCommands, 'Start services with Docker Compose', 'docker compose up --build', filePath);
    if (/postgres/i.test(raw)) acc.externalServices.add('PostgreSQL');
    if (/redis/i.test(raw)) acc.externalServices.add('Redis');
    if (/mongo/i.test(raw)) acc.externalServices.add('MongoDB');
  } else if (dockerfile) {
    const [filePath] = dockerfile;
    const status: RequirementCategory = pkgEntry || pyproject || reqTxt ? 'optional' : 'required';
    addRequirement(acc, 'docker', status, { sourceFile: filePath, snippet: 'Dockerfile', reason: 'Container build definition found.' });
    if (status === 'required') {
      pushCommand(acc.launchCommands, 'Build Docker container image', 'docker build -t app .', filePath);
    }
  }

  // --- 4. Java, Rust, Go, .NET, CMake ---
  if (findFileInsensitive(ctx.files, 'pom.xml') || findFileInsensitive(ctx.files, 'build.gradle') || findFileInsensitive(ctx.files, 'build.gradle.kts')) {
    const src = findFileInsensitive(ctx.files, 'pom.xml')?.[0] ?? 'build.gradle';
    addRequirement(acc, 'java', 'required', { sourceFile: src, snippet: src, reason: 'Java build manifest detected.' });
    if (src.endsWith('pom.xml')) {
      pushCommand(acc.installCommands, 'Build Maven project', 'mvn clean install', src);
      pushCommand(acc.verifyCommands, 'Run Maven tests', 'mvn test', src);
    } else {
      pushCommand(acc.installCommands, 'Build Gradle project', './gradlew build', src);
    }
  }

  if (findFileInsensitive(ctx.files, 'cargo.toml')) {
    addRequirement(acc, 'rust', 'required', { sourceFile: 'Cargo.toml', snippet: 'Cargo.toml', reason: 'Rust Cargo manifest detected.' });
    pushCommand(acc.installCommands, 'Build Rust project', 'cargo build', 'Cargo.toml');
    pushCommand(acc.verifyCommands, 'Run Cargo tests', 'cargo test', 'Cargo.toml');
    pushCommand(acc.launchCommands, 'Run Rust binary', 'cargo run', 'Cargo.toml');
  }

  if (findFileInsensitive(ctx.files, 'go.mod')) {
    addRequirement(acc, 'go', 'required', { sourceFile: 'go.mod', snippet: 'go.mod', reason: 'Go module manifest detected.' });
    pushCommand(acc.installCommands, 'Download Go modules', 'go mod download', 'go.mod');
    pushCommand(acc.verifyCommands, 'Run Go tests', 'go test ./...', 'go.mod');
    pushCommand(acc.launchCommands, 'Run Go application', 'go run .', 'go.mod');
  }

  const csprojPath = ctx.treePaths.find((p) => p.toLowerCase().endsWith('.csproj'));
  if (csprojPath) {
    addRequirement(acc, 'dotnet', 'required', { sourceFile: csprojPath, snippet: csprojPath, reason: '.NET project file detected.' });
    pushCommand(acc.installCommands, 'Restore .NET dependencies', 'dotnet restore', csprojPath);
    pushCommand(acc.launchCommands, 'Run .NET application', 'dotnet run', csprojPath);
  }

  if (findFileInsensitive(ctx.files, 'cmakelists.txt')) {
    addRequirement(acc, 'cmake', 'required', { sourceFile: 'CMakeLists.txt', snippet: 'CMakeLists.txt', reason: 'CMake C/C++ build file detected.' });
  }

  // --- 5. .env.example / .env.template / .env.sample ---
  const envExample =
    findFileInsensitive(ctx.files, '.env.example') ??
    findFileInsensitive(ctx.files, '.env.template') ??
    findFileInsensitive(ctx.files, '.env.sample');
  if (envExample) {
    const [filePath, raw] = envExample;
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const match = trimmed.match(/^([A-Z][A-Z0-9_]{1,60})\s*=(.*)$/);
      if (match) {
        const name = match[1];
        const val = match[2].trim();
        const isSecretLikely = /key|token|secret|password|auth/i.test(name);
        acc.envVariables.set(name, {
          name,
          required: val === '' || /your_|replace|changeme|<.*>/i.test(val),
          sourceFile: filePath,
          isSecretLikely,
        });
        if (isSecretLikely) {
          acc.accountsAndKeys.add(`${name} (documented in ${filePath})`);
        }
      }
    }
    acc.manualSteps.add(`Copy ${filePath} to .env and fill in your personal configuration values.`);
  }

  // --- 6. Documentation & Setup Guides (README.md, INSTALL.md, AGENTS.md, etc.) ---
  const docEntries = Object.entries(ctx.files).filter(([p]) => /\.(md|txt)$/i.test(p) || p.toLowerCase().includes('readme'));
  const combinedDocs = docEntries.map(([p, content]) => ({ file: p, content }));

  const detectedAgents: Array<{ id: string; file: string; snippet: string }> = [];

  for (const { file, content } of combinedDocs) {
    // Node.js version hints in docs
    const nodeDocMatch = content.match(/node(?:\.js)?\s*(?:v|version\s*)?(>=?\s*\d+(?:\.\d+)?|\d+\+|\d+\s+or\s+(?:later|higher|newer))/i);
    if (nodeDocMatch) {
      addRequirement(
        acc,
        'nodejs',
        'required',
        { sourceFile: file, snippet: nodeDocMatch[0], reason: 'Node.js requirement documented in guide.' },
        nodeDocMatch[1]
      );
    }

    // uv / uvx hints in docs
    const uvDocMatch = content.match(/\b(uvx?|astral\.sh\/uv)\b/i);
    if (uvDocMatch && (/\buv\b/i.test(content) || /\buvx\b/i.test(content))) {
      addRequirement(acc, 'uv', 'required', {
        sourceFile: file,
        snippet: uvDocMatch[0],
        reason: 'uv / uvx tool referenced in setup documentation.',
      });
    }

    // AI Coding Agents (Codex / Claude Code)
    if (/\bcodex\b/i.test(content) && (/\bopenai\b|codex\s+mcp|@openai\/codex|codex\s+cli|ai\s+(coding\s+)?agent|claude\s+code/i.test(content))) {
      detectedAgents.push({ id: 'codex', file, snippet: 'Codex CLI documented in repository' });
      acc.accountsAndKeys.add('OpenAI account or API key (if using Codex)');
    }
    if (/claude\s+code|@anthropic-ai\/claude-code|claude\s+mcp/i.test(content)) {
      detectedAgents.push({ id: 'claude-code', file, snippet: 'Claude Code documented in repository' });
      acc.accountsAndKeys.add('Anthropic account or API key (if using Claude Code)');
    }

    // MCP server configurations (e.g., paper-search MCP or generic MCP servers)
    const mcpStopwords = new Set([
      'the', 'an', 'a', 'without', 'with', 'and', 'or', 'for', 'from', 'using',
      'server', 'mcp', 'none', 'optional',
    ]);
    const mcpMatches = content.matchAll(/([a-z0-9-]+)\s+mcp|mcp\s+add\s+([a-z0-9-]+)/gi);
    for (const m of mcpMatches) {
      const serverName = (m[1] || m[2] || '').toLowerCase();
      if (serverName && !mcpStopwords.has(serverName) && !acc.mcpConfigs.some((c) => c.serverName === serverName)) {
        const cmdMatch = content.match(new RegExp(`(?:codex|claude)\s+mcp\s+add\s+${serverName}[^\n\`]*`, 'i'));
        acc.mcpConfigs.push({
          serverName,
          description: `Model Context Protocol (MCP) server "${serverName}" referenced in ${file}.`,
          commandHint: cmdMatch?.[0]?.trim(),
          sourceFile: file,
        });
      }
    }

    // Bash / Unix shell requirements
    if (/\bbash\b|tests?\/.*\.sh|\bsh\s+[\w./-]+\.sh/i.test(content)) {
      acc.hasBashScripts = true;
    }

    // OS compatibility statements
    if (/(macos\s+only|only\s+supported\s+on\s+macos|requires\s+xcode|darwin\s+only)/i.test(content)) {
      acc.supportedOS.add('macos');
      acc.osNotes.add(`Documentation (${file}) indicates macOS-only support.`);
    } else if (/(linux\s+only|only\s+supported\s+on\s+linux|requires\s+systemd|requires\s+apt-get)/i.test(content)) {
      acc.supportedOS.add('linux');
      acc.osNotes.add(`Documentation (${file}) indicates Linux-only support.`);
    }

    // Extract documented bash verification/test commands from fenced code blocks
    const codeBlocks = content.matchAll(/```(?:bash|sh|shell|powershell|cmd)?\s*\n([\s\S]*?)```/gi);
    for (const block of codeBlocks) {
      const lines = block[1].split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
      for (const line of lines) {
        const clean = line.replace(/^\$\s*/, '');
        if (/^(bash\s+\S*test\S*\.sh|npm\s+test|pytest|uv\s+run\s+pytest)/i.test(clean)) {
          pushCommand(acc.verifyCommands, 'Run documented verification check', clean, file);
        } else if (/^(python3?\s+\S+\.py|streamlit\s+run\s+\S+|uvicorn\s+\S+|flask\s+run)/i.test(clean)) {
          pushCommand(acc.launchCommands, 'Run documented Python entry point', clean, file);
        }
      }
    }
  }

  // Register AI agents as alternatives if multiple are supported, or required if only one
  const uniqueAgents = Array.from(new Map(detectedAgents.map((a) => [a.id, a])).values());
  if (uniqueAgents.length > 1) {
    uniqueAgents.forEach((agent, index) => {
      addRequirement(
        acc,
        agent.id,
        'alternative',
        { sourceFile: agent.file, snippet: agent.snippet, reason: 'Supported AI coding agent (choose one).' },
        undefined,
        'ai-coding-agent'
      );
      const req = acc.requirements.get(agent.id);
      if (req) {
        req.selected = index === 0; // Default to first option (e.g., Codex)
      }
    });
  } else if (uniqueAgents.length === 1) {
    const agent = uniqueAgents[0];
    addRequirement(acc, agent.id, 'required', {
      sourceFile: agent.file,
      snippet: agent.snippet,
      reason: 'Required AI coding agent documented in repository.',
    });
  }

  // Recommend Git (for Git Bash on Windows) when bash scripts or AI workflows are detected
  if (acc.hasBashScripts || uniqueAgents.length > 0) {
    addRequirement(acc, 'git', 'recommended', {
      sourceFile: acc.hasBashScripts ? 'Repository shell scripts / docs' : 'Workflow docs',
      snippet: 'Git / Git Bash',
      reason: 'Provides Git and Git Bash on Windows for running shell-based setup and verification scripts.',
    });
  }

  // Ensure Node.js is required whenever any detected tool installs via npmGlobalPackage
  const npmTools = Array.from(acc.requirements.values()).filter((req) =>
    req.registryEntry?.platforms.some((p) => Boolean(p.npmGlobalPackage))
  );
  if (npmTools.length > 0 && !acc.requirements.has('nodejs')) {
    const toolNames = npmTools.map((t) => t.name).join(', ');
    const npmPkgs = Array.from(
      new Set(
        npmTools
          .flatMap((t) => t.registryEntry?.platforms.map((p) => p.npmGlobalPackage) ?? [])
          .filter((pkg): pkg is string => Boolean(pkg))
      )
    );
    addRequirement(acc, 'nodejs', 'required', {
      sourceFile: npmTools[0].evidence[0]?.sourceFile ?? 'Detected npm-based CLI tool',
      snippet: npmPkgs.join(', '),
      reason: `Required to install and run the detected npm-based CLI tool (${toolNames}).`,
    });
  }

  // Fallback runtime detection for Python / Jupyter Notebook repositories without manifests
  if (!acc.requirements.has('python') && !acc.requirements.has('uv')) {
    const ipynbFiles = ctx.treePaths.filter((p) => p.toLowerCase().endsWith('.ipynb'));
    const pyFiles = ctx.treePaths.filter((p) => p.toLowerCase().endsWith('.py'));
    const lang = ctx.primaryLanguage?.toLowerCase();

    if (ipynbFiles.length > 0) {
      const sample = ipynbFiles.slice(0, 3).join(', ');
      addRequirement(acc, 'python', 'required', {
        sourceFile: ipynbFiles[0],
        snippet: sample,
        reason: `Jupyter Notebook file(s) detected (${sample}).`,
      });
      acc.frameworks.add('Jupyter Notebook');
    } else if (pyFiles.length > 0) {
      const sample = pyFiles.slice(0, 3).join(', ');
      addRequirement(acc, 'python', 'required', {
        sourceFile: pyFiles[0],
        snippet: sample,
        reason: `Python source file(s) detected (${sample}).`,
      });
    } else if (lang === 'python' || lang === 'jupyter notebook') {
      addRequirement(acc, 'python', 'required', {
        sourceFile: 'Repository language metadata',
        snippet: ctx.primaryLanguage!,
        reason: `Primary repository language is ${ctx.primaryLanguage}.`,
      });
      if (lang === 'jupyter notebook') {
        acc.frameworks.add('Jupyter Notebook');
      }
    }
  }

  // Default OS support if no restrictive OS-only note was found
  if (acc.supportedOS.size === 0) {
    acc.supportedOS.add('windows');
    acc.supportedOS.add('macos');
    acc.supportedOS.add('linux');
  }

  return acc;
}
