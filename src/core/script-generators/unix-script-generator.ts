import type { DetectedRequirement, DeviceInfo, RepositoryAnalysis } from '../../types';
import { escapePosixSingleQuote, validateCommandSafety } from '../security-validator';
import { getPlatformTarget } from '../software-registry';

export interface UnixScriptsBundle {
  setupScript: string;
  verifyScript: string;
  startScript: string;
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
  const verifyName = `2-VERIFY${ext}`;
  const setupName = `1-SETUP${ext}`;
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

  // --- 1-SETUP ---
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
echo "[3/4] Project dependency commands:"
${safeInstallCmds.map((c) => `echo "  - ${escapePosixSingleQuote(c.label)}: ${escapePosixSingleQuote(c.command)}"`).join('\n')}
read -r -p "Run project dependency commands inside ./project? [y/N]: " run_proj
if [[ "\${run_proj:-N}" =~ ^[Yy]$ ]]; then
  cd "$PROJECT_DIR"
${safeInstallCmds.map((c) => `  echo "Running: ${escapePosixSingleQuote(c.command)}"\n  ${c.command}`).join('\n')}
  cd "$SCRIPT_DIR"
else
  echo "Skipped project dependency installation."
fi`
      : `echo ""
echo "[3/4] No project-level package installation commands were required."`;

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

  const setupHeader = `#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$SCRIPT_DIR/project"

echo "============================================================"
echo "  RepoReady Guided Setup: ${safeRepo}"
echo "  Pinned Commit: ${shortSha}"
echo "============================================================"
echo ""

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

echo "[1/4] Checking & proposing Homebrew / npm installations..."
read -r -p "Approve installing missing software via Homebrew/npm? [y/N]: " approve_install
if [[ "\${approve_install:-N}" =~ ^[Yy]$ ]]; then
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

echo "[1/4] Detected Linux package manager: $PKG_MGR"
if [[ "$PKG_MGR" == "none" ]]; then
  echo "No supported package manager (apt-get, dnf, pacman) found. Official download pages:"
${tools.map((t) => `  echo "  - ${t.name}: ${t.downloadPage}"`).join('\n')}
else
  read -r -p "Approve installing missing software via $PKG_MGR / npm? [y/N]: " approve_install
  if [[ "\${approve_install:-N}" =~ ^[Yy]$ ]]; then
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
${projectInstallBlock}

echo ""
echo "[4/4] Project configuration..."
if [[ -f "$PROJECT_DIR/.env.example" && ! -f "$PROJECT_DIR/.env" ]]; then
  read -r -p "Found .env.example. Create project/.env from it? [y/N]: " copy_env
  if [[ "\${copy_env:-N}" =~ ^[Yy]$ ]]; then
    cp "$PROJECT_DIR/.env.example" "$PROJECT_DIR/.env"
    echo "Created project/.env. Add any required API keys before launching."
  fi
fi
${mcpHintsBlock}
echo ""
echo "Setup finished! Next, run ./${verifyName} to verify your environment."
`;

  const setupScript = toLf(
    `${setupHeader}\n${isMac ? macSetupBody : linuxSetupBody}${envAndFooter}`
  );

  // --- 2-VERIFY ---
  const verifyToolBlocks = tools
    .map((t) => {
      return `verify_tool '${t.id}' '${t.name}' '${t.checkCmd}' '${t.requiredVersion}'`;
    })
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

  const verifyScript = toLf(`#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$SCRIPT_DIR/project"
PASSED=0
FAILED=0

echo "============================================================"
echo "  RepoReady Verification: ${safeRepo}"
echo "============================================================"
echo ""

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
    echo "  [FAIL] $name not found in PATH. Run ./${setupName} or restart your terminal."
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

  // --- 3-START ---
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
  echo "[ERROR] '${agentCmd}' was not found. Run ./${setupName} first, then reopen this launcher."
  exit 1
fi
exec ${agentCmd}
`;
  } else {
    const primaryLaunch = analysis.launchCommands.find(
      (c) => c.safe && validateCommandSafety(c.command).safe
    );
    if (primaryLaunch) {
      startBody = `echo "Launching: ${escapePosixSingleQuote(primaryLaunch.label)}"
echo "Command: ${escapePosixSingleQuote(primaryLaunch.command)}"
echo "Source: ${escapePosixSingleQuote(primaryLaunch.sourceFile)}"
echo ""
${primaryLaunch.command}
`;
    } else {
      startBody = `echo "No single verified launch command was detected automatically for this repository."
echo "Check project/README.md and USER-GUIDE.html for manual launch instructions."
${openGuideCmd}
`;
    }
  }

  const startScript = toLf(`#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$SCRIPT_DIR/project"
cd "$PROJECT_DIR"

echo "============================================================"
echo "  RepoReady Launcher: ${safeRepo}"
echo "============================================================"
echo ""

${startBody}`);

  return {
    setupScript,
    verifyScript,
    startScript,
    extension: ext,
  };
}
