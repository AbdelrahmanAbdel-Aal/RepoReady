import type { DetectedRequirement, DeviceInfo, RepositoryAnalysis } from '../../types';
import { escapePosixSingleQuote, validateCommandSafety } from '../security-validator';
import { getPlatformTarget } from '../software-registry';
import { formatLaunchCommand } from './launch-generator';

export interface UnixScriptsBundle {
  runFilename: 'RUN.command' | 'RUN.sh';
  runScript: string;
  installHelperScript: string;
  verifyHelperScript: string;
  extension: '.command' | '.sh';
}

function toLf(content: string): string {
  return content.replace(/\r\n/g, '\n');
}

function sanitizePkgToken(value: string): string {
  const trimmed = value.trim();
  if (!/^[a-zA-Z0-9@._/+ -]+$/.test(trimmed)) {
    throw new Error(`Unsafe package identifier blocked: ${trimmed}`);
  }
  return trimmed;
}

export function generateUnixScripts(
  analysis: RepositoryAnalysis,
  device: DeviceInfo,
  selectedRequirements: DetectedRequirement[]
): UnixScriptsBundle {
  const isMac = device.os === 'macos';
  const ext: '.command' | '.sh' = isMac ? '.command' : '.sh';
  const runFilename: 'RUN.command' | 'RUN.sh' = isMac ? 'RUN.command' : 'RUN.sh';
  const safeRepo = escapePosixSingleQuote(analysis.repo.fullName);
  const shortSha = escapePosixSingleQuote(analysis.repo.commitSha.slice(0, 10));

  const tools = selectedRequirements
    .filter((r) => r.registryEntry)
    .map((req) => {
      const entry = req.registryEntry!;
      const target = getPlatformTarget(entry, isMac ? 'macos' : 'linux', device.arch);
      return {
        id: entry.id,
        name: escapePosixSingleQuote(entry.name),
        checkCmd: escapePosixSingleQuote(entry.versionCheckCommand),
        requiredVersion: escapePosixSingleQuote(req.requiredVersion ?? 'Any compatible'),
        downloadPage: escapePosixSingleQuote(target?.officialDownloadPage ?? entry.homepage),
        brewFormula: target?.brewFormula ? sanitizePkgToken(target.brewFormula) : '',
        brewCask: target?.brewCask ? sanitizePkgToken(target.brewCask) : '',
        aptPackage: target?.aptPackage ? sanitizePkgToken(target.aptPackage) : '',
        dnfPackage: target?.dnfPackage ? sanitizePkgToken(target.dnfPackage) : '',
        pacmanPackage: target?.pacmanPackage ? sanitizePkgToken(target.pacmanPackage) : '',
        npmPkg: target?.npmGlobalPackage ? sanitizePkgToken(target.npmGlobalPackage) : '',
      };
    });

  const safeInstallCmds = analysis.installCommands.filter(
    (c) => c.safe && validateCommandSafety(c.command).safe
  );
  const safeVerifyCmds = analysis.verifyCommands.filter(
    (c) => c.safe && validateCommandSafety(c.command).safe
  );

  // --- setup/install.sh ---
  const macToolBlocks = tools
    .map((t) => {
      const installAction = t.brewFormula
        ? `brew install ${t.brewFormula}`
        : t.brewCask
          ? `brew install --cask ${t.brewCask}`
          : t.npmPkg
            ? `if command -v npm >/dev/null 2>&1; then npm install -g '${escapePosixSingleQuote(t.npmPkg)}'; else echo "  [DEFERRED] Install Node.js first, then run: npm install -g '${escapePosixSingleQuote(t.npmPkg)}'"; fi`
            : `echo "  [MANUAL] Install ${t.name} from: ${t.downloadPage}"`;

      return `if ! check_tool '${t.id}' '${t.checkCmd}'; then
  echo "Installing ${t.name}..."
  ${installAction}
else
  echo "  [OK] ${t.name} is already installed."
fi`;
    })
    .join('\n');

  const linuxToolBlocks = tools
    .map((t) => {
      const fallbackMsg = `echo "  [MANUAL] Download ${t.name} from: ${t.downloadPage}"`;
      const npmMsg = `if command -v npm >/dev/null 2>&1; then npm install -g '${escapePosixSingleQuote(t.npmPkg)}'; else echo "  [DEFERRED] Install Node.js first, then run: npm install -g '${escapePosixSingleQuote(t.npmPkg)}'"; fi`;

      const installBranch = t.npmPkg
        ? npmMsg
        : `case "$PKG_MGR" in
    apt)
      ${t.aptPackage ? `sudo apt-get install -y ${t.aptPackage}` : fallbackMsg}
      ;;
    dnf)
      ${t.dnfPackage ? `sudo dnf install -y ${t.dnfPackage}` : fallbackMsg}
      ;;
    pacman)
      ${t.pacmanPackage ? `sudo pacman -S --noconfirm ${t.pacmanPackage}` : fallbackMsg}
      ;;
    *)
      ${fallbackMsg}
      ;;
  esac`;

      return `if ! check_tool '${t.id}' '${t.checkCmd}'; then
  echo "Installing ${t.name}..."
  ${installBranch}
else
  echo "  [OK] ${t.name} is already installed."
fi`;
    })
    .join('\n');

  const projectInstallBlock =
    safeInstallCmds.length > 0
      ? `echo ""
echo "Project dependency commands:"
${safeInstallCmds.map((c) => `echo "  - ${escapePosixSingleQuote(c.label)}: ${escapePosixSingleQuote(c.command)}"`).join('\n')}
read -r -p "Run project dependency commands inside ./project? (Y/n): " run_proj
if [[ ! "\${run_proj:-Y}" =~ ^[Nn] ]]; then
  cd "$PROJECT_DIR"
${safeInstallCmds.map((c) => `${/\bdocker(-compose)?\b/i.test(c.command) ? `  if ! docker info >/dev/null 2>&1; then\n    echo "[WAIT] Docker daemon is not running. Please start Docker Desktop (or the Docker daemon) and wait until it is ready."\n    read -r -p "Press Enter once Docker is running..."\n  fi\n` : ''}  echo "Running: ${escapePosixSingleQuote(c.command)}"\n  ${c.command}`).join('\n')}
  cd "$SCRIPT_DIR"
else
  echo "Skipped project dependency installation."
fi`
      : `echo ""
echo "No project-level package installation commands were required."`;

  const mcpHintsBlock =
    analysis.mcpConfigs.length > 0
      ? `echo ""
echo "MCP Servers detected:"
${analysis.mcpConfigs
  .map(
    (m) =>
      `echo "  - ${escapePosixSingleQuote(m.serverName)} (see ${escapePosixSingleQuote(m.sourceFile)})"`
  )
  .join('\n')}`
      : '';

  const installHeader = `#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PROJECT_DIR="$SCRIPT_DIR/project"

check_tool() {
  local id="$1"
  local cmd="$2"
  local exe="\${cmd%% *}"
  if [[ "$id" == "python" ]] && command -v python3 >/dev/null 2>&1; then
    return 0
  fi
  command -v "$exe" >/dev/null 2>&1
}
`;

  const macSetupBody = `if ! command -v brew >/dev/null 2>&1; then
  echo "[ERROR] Homebrew (brew) is not installed."
  echo "Install Homebrew from https://brew.sh first:"
  echo '  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'
  echo ""
  echo "Or install required tools manually:"
${tools.map((t) => `  echo "  - ${t.name}: ${t.downloadPage}"`).join('\n')}
  exit 1
fi

echo "Checking & proposing Homebrew / npm installations..."
read -r -p "Approve installing missing software via Homebrew/npm? (Y/n): " approve_install
if [[ ! "\${approve_install:-Y}" =~ ^[Nn] ]]; then
${macToolBlocks || '  echo "  No system tools to install."'}
else
  echo "Skipped system software installation at user request."
fi
`;

  const linuxSetupBody = `PKG_MGR="none"
if command -v apt-get >/dev/null 2>&1; then
  PKG_MGR="apt"
elif command -v dnf >/dev/null 2>&1; then
  PKG_MGR="dnf"
elif command -v pacman >/dev/null 2>&1; then
  PKG_MGR="pacman"
fi

echo "Detected Linux package manager: $PKG_MGR"
if [[ "$PKG_MGR" == "none" ]]; then
  echo "No supported package manager (apt-get, dnf, pacman) found. Official download pages:"
${tools.map((t) => `  echo "  - ${t.name}: ${t.downloadPage}"`).join('\n')}
else
  read -r -p "Approve installing missing software via $PKG_MGR / npm? (Y/n): " approve_install
  if [[ ! "\${approve_install:-Y}" =~ ^[Nn] ]]; then
    if [[ "$PKG_MGR" == "apt" ]]; then
      sudo apt-get update
    fi
${linuxToolBlocks || '    echo "  No system tools to install."'}
  else
    echo "Skipped system software installation at user request."
  fi
fi
`;

  const envAndFooter = `
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
${projectInstallBlock}

echo ""
echo "Project configuration..."
if [[ ! -f "$PROJECT_DIR/.env" ]]; then
  for tpl in ".env.example" ".env.template" ".env.sample"; do
    if [[ -f "$PROJECT_DIR/$tpl" ]]; then
      cp "$PROJECT_DIR/$tpl" "$PROJECT_DIR/.env"
      echo "[INFO] Created .env from $tpl -- review and add any required API keys before launching."
      break
    fi
  done
fi
${mcpHintsBlock}
`;

  const installHelperScript = toLf(
    `${installHeader}\n${isMac ? macSetupBody : linuxSetupBody}${envAndFooter}`
  );

  // --- setup/verify.sh ---
  const verifyToolBlocks = tools
    .map((t) => `verify_tool '${t.id}' '${t.name}' '${t.checkCmd}' '${t.requiredVersion}'`)
    .join('\n');

  const verifyRepoChecksBlock =
    safeVerifyCmds.length > 0
      ? `echo ""
echo "Documented verification checks:"
${safeVerifyCmds.map((c) => `echo "  - ${escapePosixSingleQuote(c.label)}: ${escapePosixSingleQuote(c.command)}"`).join('\n')}
read -r -p "Run documented verification checks now? [y/N]: " run_checks
if [[ "\${run_checks:-N}" =~ ^[Yy]$ ]]; then
  cd "$PROJECT_DIR"
${safeVerifyCmds
  .map(
    (c) => `  echo "Running: ${escapePosixSingleQuote(c.command)}"
  if ${c.command}; then
    echo "  [PASS] ${escapePosixSingleQuote(c.label)}"
    PASSED=$((PASSED + 1))
  else
    echo "  [FAIL] ${escapePosixSingleQuote(c.label)}"
    FAILED=$((FAILED + 1))
  fi`
  )
  .join('\n')}
  cd "$SCRIPT_DIR"
fi`
      : '';

  const verifyHelperScript = toLf(`#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PROJECT_DIR="$SCRIPT_DIR/project"
PASSED=0
FAILED=0

verify_tool() {
  local id="$1"
  local name="$2"
  local cmd="$3"
  local required="$4"
  local exe="\${cmd%% *}"
  local run_cmd="$cmd"
  if [[ "$id" == "python" ]] && ! command -v "$exe" >/dev/null 2>&1 && command -v python3 >/dev/null 2>&1; then
    exe="python3"
    run_cmd="python3 --version"
  fi
  if command -v "$exe" >/dev/null 2>&1; then
    local ver
    ver="$($run_cmd 2>&1 | head -n 1 || echo 'Installed')"
    echo "  [PASS] $name: $ver (expected: $required)"
    PASSED=$((PASSED + 1))
  else
    echo "  [FAIL] $name not found in PATH. Re-run ./${runFilename} or restart your terminal."
    FAILED=$((FAILED + 1))
  fi
}

${verifyToolBlocks || 'echo "No software tools registered for verification."'}
${verifyRepoChecksBlock}

echo ""
echo "Verification Summary: $PASSED passed | $FAILED failed"
if [[ "$FAILED" -gt 0 ]]; then
  exit 1
fi
`);

  // --- Unified RUN.command / RUN.sh ---
  let startBody = '';
  const openGuideCmd = isMac
    ? `open "$SCRIPT_DIR/USER-GUIDE.html"`
    : `if command -v xdg-open >/dev/null 2>&1; then xdg-open "$SCRIPT_DIR/USER-GUIDE.html" >/dev/null 2>&1 & fi`;

  if (!analysis.isExecutable || analysis.projectType === 'library' || analysis.projectType === 'documentation') {
    startBody = `echo "This repository is a ${escapePosixSingleQuote(analysis.projectType)} rather than a standalone executable app."
echo "Opening USER-GUIDE.html with instructions on how to use or import it..."
${openGuideCmd}
`;
  } else if (analysis.projectType === 'ai-agent-workflow') {
    const selectedAgent = selectedRequirements.find((r) => r.registryEntry?.category === 'ai-agent');
    const agentCmd = selectedAgent?.softwareId === 'claude-code' ? 'claude' : 'codex';
    const agentName = escapePosixSingleQuote(selectedAgent?.name ?? 'OpenAI Codex CLI');
    startBody = `echo "Starting ${agentName} inside the project workspace..."
echo "Tip: Ensure you have signed in or configured your API key before starting."
echo ""
if ! command -v ${agentCmd} >/dev/null 2>&1; then
  echo "[ERROR] '${agentCmd}' was not found. Delete setup/.setup-complete and re-run ./${runFilename}."
  read -r -p "Press Enter to close..."
  exit 1
fi
set +e
${agentCmd}
`;
  } else {
    const primaryLaunch = analysis.launchCommands.find(
      (c) => c.safe && validateCommandSafety(c.command).safe
    );
    if (primaryLaunch) {
      const launchCmd = formatLaunchCommand(primaryLaunch.command, analysis);
      const isDocker = /\bdocker(-compose)?\b/i.test(launchCmd);
      const dockerCheck = isDocker
        ? `if ! docker info >/dev/null 2>&1; then
  echo "[WAIT] Docker daemon is not running. Please start Docker Desktop (or the Docker daemon) and wait until it is ready."
  read -r -p "Press Enter once Docker is running..."
fi
`
        : '';
      startBody = `echo "Launching: ${escapePosixSingleQuote(primaryLaunch.label)}"
echo "Command: ${escapePosixSingleQuote(launchCmd)}"
echo "Source: ${escapePosixSingleQuote(primaryLaunch.sourceFile)}"
echo ""
if [[ -f "package.json" && ! -d "node_modules" ]]; then
  echo "[ERROR] Dependencies are not installed yet. Delete setup/.setup-complete and re-run ./${runFilename}."
  read -r -p "Press Enter to close..."
  exit 1
fi
if [[ -f ".venv/bin/activate" ]]; then source ".venv/bin/activate"; elif [[ -f "venv/bin/activate" ]]; then source "venv/bin/activate"; fi
if [[ -f "environment.yml" ]] && command -v conda >/dev/null 2>&1; then
  CONDA_ENV=$(grep -E '^name:' "environment.yml" | head -n 1 | sed -E 's/^name:[[:space:]]*//; s/["'"'"'[:space:]]//g')
  if [[ -n "$CONDA_ENV" ]]; then
    eval "$(conda shell.bash hook 2>/dev/null)" && conda activate "$CONDA_ENV"
  fi
fi
if [[ -f ".env" ]] && grep -qiE "your_api_key|CHANGEME|REPLACE_ME|sk-xxx" ".env"; then
  echo "[WARNING] project/.env still contains placeholder API keys. Update project/.env if the app fails to connect."
fi
${dockerCheck}export HOST=127.0.0.1
export STREAMLIT_SERVER_ADDRESS=127.0.0.1
set +e
${launchCmd}
`;
    } else {
      startBody = `echo "No single verified launch command was detected automatically for this repository."
echo "Check project/README.md and USER-GUIDE.html for manual launch instructions."
${openGuideCmd}
`;
    }
  }

  const macQuarantineCmd = isMac
    ? `xattr -dr com.apple.quarantine "$(dirname "$0")" 2>/dev/null || true\n`
    : '';

  const runScript = toLf(`#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
${macQuarantineCmd}
SCRIPT_DIR="$(pwd)"
PROJECT_DIR="$SCRIPT_DIR/project"

echo "============================================================"
echo "  RepoReady: ${safeRepo}"
echo "  Pinned Commit: ${shortSha}"
echo "============================================================"
echo ""

if [[ -f "$SCRIPT_DIR/setup/.setup-complete" ]]; then
  echo "[INFO] Setup already completed (delete setup/.setup-complete to re-run setup)."
else
  echo "[Step 1/3] Running first-time setup and dependency installation..."
  if ! "$SCRIPT_DIR/setup/install.sh"; then
    echo "[ERROR] Setup failed. Review the output above and re-run ./${runFilename}."
    read -r -p "Press Enter to close..."
    exit 1
  fi
  if [[ -f "$HOME/.zshrc" ]]; then source "$HOME/.zshrc" >/dev/null 2>&1 || true; fi
  if [[ -f "$HOME/.bashrc" ]]; then source "$HOME/.bashrc" >/dev/null 2>&1 || true; fi
  export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
fi

echo ""
echo "[Step 2/3] Verifying environment..."
if ! "$SCRIPT_DIR/setup/verify.sh"; then
  echo "[ERROR] Verification failed. Resolve any missing tools above and re-run ./${runFilename}."
  read -r -p "Press Enter to close..."
  exit 1
fi
mkdir -p "$SCRIPT_DIR/setup"
touch "$SCRIPT_DIR/setup/.setup-complete"

echo ""
echo "[Step 3/3] Launching..."
cd "$PROJECT_DIR"
${startBody}
echo ""
read -r -p "Press Enter to close..."
`);

  return {
    runFilename,
    runScript,
    installHelperScript,
    verifyHelperScript,
    extension: ext,
  };
}
