import type { DetectedRequirement, DeviceInfo, RepositoryAnalysis } from '../../types';
import { escapePosixSingleQuote, sanitizeFolderName, validateCommandSafety } from '../security-validator';
import { getPlatformTarget } from '../software-registry';
import { formatLaunchCommand } from './launch-generator';

const PLAY_ICON_ICNS_BASE64 =
  'aWNucwAAAvxpYzA3AAAC9IlQTkcNChoKAAAADUlIRFIAAACAAAAAgAgGAAAAwz5hywAAArNJREFUeJztklFOAzEQxXojzsip+QSBtBWFqtrtNvHLjC29/2Tsy0VERERERKQUb+8fn2dGv18OcFa2USzGLOEGEQQt2xggaLGGAEBLNAYIWpghQNCCDAGElmIEELQIevT9Uejjp4z2MB364KmjvUyBPnL6aD9DoY+7ymhPQ6CPutpoXy+FPuaqo72dhj5gldEen4I+WrXRPg9DH6zaaJ+HoI9VdbTXXdBHqj7a70Po43QZ7fku9FG6jfZ9A32MrqO9X6EP0XW09x/oI3Sf8h0XAf1xBwZAf9qBEdCfdXAE9EcdGAD9SQdHQH/w776h35C0VvK3ADbot6SsbQBGYACGMCoA+lNHAzACA2gdQgv5ewPoGoIBNI/AAJqHUF7+mQCMwABahGAAzSMwgOYhlJY/IgAjMIByIRhA8wgMoHkIBtA8grLyZwewcggG0DwEA2gegQEMhr6DAQRA38IAQqBvYgAB0HcxgBDo+xgADH0fA4Cg72IAIPRNDACCvoUBgNB3MADFG4DyDUDxrwpglQgUP0i+AdSQbwCNxRuA8g2gs/jTAawQgfIHyu8UAP0PAwADoP9gAFAA9NuXCCA9AuUPll8tAPq9BgAGQL912QCSI1D8BPmrBkC/rVQAqREof5L8VQKg35OwtgHQb0nZsAASI1D8RPmJAbjJARhB7qbIN4DcTQvACPI2Vb4RZA2RbwA5wwIwAn6o/A36CF1He79CH6LraO830MfoNtr3XeijdBnt+SH0caqP9rsL+khVR3s9BH2saqN9HoY+WLXRPp+CPlqV0R5PQx9w1dHeXgp9zNVG+xoCfdRVRnsaCn3c9NF+pkAfOXW0l+nQB08Z7QGFPj49+v4x0CIUHwAtRfkh0IIUHwItTPFB0BKVHgItVvFB0LKVHobC5R/KFhERERER+c0XYLQN/hO0IZwAAAAASUVORK5CYII=';

export function getPlayIconIcnsBytes(): Uint8Array {
  const binary = atob(PLAY_ICON_ICNS_BASE64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface UnixScriptsBundle {
  runScript: string;
  installHelperScript: string;
  verifyHelperScript: string;
  macAppBundleName?: string;
  macInfoPlist?: string;
  macAppRunner?: string;
  macAppIcon?: Uint8Array;
  linuxDesktopFilename?: string;
  linuxDesktopEntry?: string;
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
  selectedRequirements: DetectedRequirement[],
  requireConfirm = false
): UnixScriptsBundle {
  const isMac = device.os === 'macos';
  const safeRepoName = sanitizeFolderName(analysis.repo.repo);
  const launcherLabel = isMac ? `Start ${safeRepoName}.app` : `START-${safeRepoName}.desktop`;
  const safeRepo = escapePosixSingleQuote(analysis.repo.fullName);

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

  // --- <repo>/_repoready/install.sh ---
  const macToolBlocks = tools
    .map((t) => {
      const installAction = t.brewFormula
        ? `brew install ${t.brewFormula} < /dev/null`
        : t.brewCask
          ? `brew install --cask ${t.brewCask} < /dev/null`
          : t.npmPkg
            ? `if command -v npm >/dev/null 2>&1; then npm install -g '${escapePosixSingleQuote(t.npmPkg)}' < /dev/null; else echo "  [DEFERRED] Install Node.js first, then run: npm install -g '${escapePosixSingleQuote(t.npmPkg)}'"; fi`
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
      const npmMsg = `if command -v npm >/dev/null 2>&1; then npm install -g '${escapePosixSingleQuote(t.npmPkg)}' < /dev/null; else echo "  [DEFERRED] Install Node.js first, then run: npm install -g '${escapePosixSingleQuote(t.npmPkg)}'"; fi`;

      const installBranch = t.npmPkg
        ? npmMsg
        : `case "$PKG_MGR" in
    apt)
      ${t.aptPackage ? `sudo apt-get install -y ${t.aptPackage} < /dev/null` : fallbackMsg}
      ;;
    dnf)
      ${t.dnfPackage ? `sudo dnf install -y ${t.dnfPackage} < /dev/null` : fallbackMsg}
      ;;
    pacman)
      ${t.pacmanPackage ? `sudo pacman -S --noconfirm ${t.pacmanPackage} < /dev/null` : fallbackMsg}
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

  const projApprovalOpen = requireConfirm
    ? `read -r -p "Run project dependency commands inside ${safeRepoName}? (y/N): " run_proj
if [[ "\${run_proj:-N}" =~ ^[Yy]$ ]]; then`
    : `if true; then`;

  const projectInstallBlock =
    safeInstallCmds.length > 0
      ? `echo ""
echo "Project dependency commands:"
${safeInstallCmds.map((c) => `echo "  - ${escapePosixSingleQuote(c.label)}: ${escapePosixSingleQuote(c.command)}"`).join('\n')}
${projApprovalOpen}
  cd "$PROJECT_DIR"
${safeInstallCmds.map((c) => `${/\bdocker(-compose)?\b/i.test(c.command) ? `  if ! docker info >/dev/null 2>&1; then\n    echo "[WAIT] Docker daemon is not running. Please start Docker Desktop (or the Docker daemon) and wait until it is ready."\n    read -r -p "Press Enter once Docker is running..."\n  fi\n` : ''}  echo "Running: ${escapePosixSingleQuote(c.command)}"\n  ${c.command} < /dev/null`).join('\n')}
  cd "$RR_DIR"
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

export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
export CI=true
export NPM_CONFIG_YES=true
export PIP_NO_INPUT=1
export HOMEBREW_NO_AUTO_UPDATE=1
export DEBIAN_FRONTEND=noninteractive

RR_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$RR_DIR/.." && pwd)"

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

  const sysApprovalOpenMac = requireConfirm
    ? `read -r -p "High-risk warnings were flagged. Approve installing missing software via Homebrew/npm? (y/N): " approve_install
if [[ "\${approve_install:-N}" =~ ^[Yy]$ ]]; then`
    : `if true; then`;

  const macSetupBody = `if ! command -v brew >/dev/null 2>&1; then
  echo "[ERROR] Homebrew (brew) is not installed."
  echo "Install Homebrew from https://brew.sh first:"
  echo '  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'
  echo ""
  echo "Or install required tools manually:"
${tools.map((t) => `  echo "  - ${t.name}: ${t.downloadPage}"`).join('\n')}
  exit 1
fi

echo "Checking & installing Homebrew / npm dependencies..."
${sysApprovalOpenMac}
${macToolBlocks || '  echo "  No system tools to install."'}
else
  echo "Skipped system software installation at user request."
fi
`;

  const sysApprovalOpenLinux = requireConfirm
    ? `  read -r -p "High-risk warnings were flagged. Approve installing missing software via $PKG_MGR / npm? (y/N): " approve_install
  if [[ "\${approve_install:-N}" =~ ^[Yy]$ ]]; then`
    : `  if true; then`;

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
${sysApprovalOpenLinux}
    if [[ "$PKG_MGR" == "apt" ]]; then
      sudo apt-get update < /dev/null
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

  // --- <repo>/_repoready/verify.sh ---
  const verifyToolBlocks = tools
    .map((t) => `verify_tool '${t.id}' '${t.name}' '${t.checkCmd}' '${t.requiredVersion}'`)
    .join('\n');

  const verifyHelperScript = toLf(`#!/usr/bin/env bash
set -euo pipefail

RR_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$RR_DIR/.." && pwd)"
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
    echo "  [FAIL] $name not found in PATH. Re-run ${launcherLabel} or restart your terminal."
    FAILED=$((FAILED + 1))
  fi
}

${verifyToolBlocks || 'echo "No software tools registered for verification."'}

echo ""
echo "Verification Summary: $PASSED passed | $FAILED failed"
if [[ "$FAILED" -gt 0 ]]; then
  exit 1
fi
`);

  // --- <repo>/_repoready/run.sh ---
  let startBody = '';
  const openGuideCmd = isMac
    ? `open "$ROOT_DIR/USER-GUIDE.html"`
    : `if command -v xdg-open >/dev/null 2>&1; then xdg-open "$ROOT_DIR/USER-GUIDE.html" >/dev/null 2>&1 & fi`;

  if (!analysis.isExecutable || analysis.projectType === 'library' || analysis.projectType === 'documentation') {
    startBody = `echo "This repository is a ${escapePosixSingleQuote(analysis.projectType)} rather than a standalone executable app."
echo "Opening USER-GUIDE.html with instructions on how to use or import it..."
${openGuideCmd}
`;
  } else if (analysis.projectType === 'ai-agent-workflow') {
    const selectedAgent = selectedRequirements.find((r) => r.registryEntry?.category === 'ai-agent');
    const agentCmd = selectedAgent?.softwareId === 'claude-code' ? 'claude' : 'codex';
    const agentName = escapePosixSingleQuote(selectedAgent?.name ?? 'OpenAI Codex CLI');
    startBody = `echo "Starting ${agentName} inside ${safeRepoName}..."
echo "Tip: Ensure you have signed in or configured your API key before starting."
echo ""
if ! command -v ${agentCmd} >/dev/null 2>&1; then
  echo "[ERROR] '${agentCmd}' was not found. Delete ${safeRepoName}/_repoready/.setup-complete and re-run ${launcherLabel}."
  exit 1
fi
set +e
${agentCmd}
LAUNCH_CODE=$?
if [[ "$LAUNCH_CODE" -ne 0 ]]; then
  echo ""
  echo "[WARNING] '${agentCmd}' exited with code $LAUNCH_CODE. Review output above."
fi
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
      startBody = `if [[ -f "package.json" && ! -d "node_modules" ]]; then
  echo "[ERROR] Dependencies are not installed yet. Delete ${safeRepoName}/_repoready/.setup-complete and re-run ${launcherLabel}."
  exit 1
fi
set +e
if [[ -f ".venv/bin/activate" ]]; then source ".venv/bin/activate"; elif [[ -f "venv/bin/activate" ]]; then source "venv/bin/activate"; fi
if [[ -f "environment.yml" ]] && command -v conda >/dev/null 2>&1; then
  CONDA_ENV=$(grep -E '^name:' "environment.yml" | head -n 1 | sed -E 's/^name:[[:space:]]*//; s/["'"'"'[:space:]]//g')
  if [[ -n "$CONDA_ENV" ]]; then
    eval "$(conda shell.bash hook 2>/dev/null)" && conda activate "$CONDA_ENV"
  fi
fi
if [[ -f ".env" ]] && grep -qiE "your_api_key|CHANGEME|REPLACE_ME|sk-xxx" ".env"; then
  echo "[WARNING] ${safeRepoName}/.env still contains placeholder API keys. Update ${safeRepoName}/.env if the app fails to connect."
fi
${dockerCheck}export HOST=127.0.0.1
export STREAMLIT_SERVER_ADDRESS=127.0.0.1
${launchCmd}
LAUNCH_CODE=$?
if [[ "$LAUNCH_CODE" -ne 0 ]]; then
  echo ""
  echo "[WARNING] Launch command exited with code $LAUNCH_CODE. Review output above."
fi
`;
    } else {
      startBody = `echo "No single verified launch command was detected automatically for this repository."
echo "Check ${safeRepoName}/README.md and USER-GUIDE.html for manual launch instructions."
${openGuideCmd}
`;
    }
  }

  const setupBlock = requireConfirm
    ? `  if ! "$RR_DIR/install.sh"; then
    echo ""
    echo "[ERROR] Setup failed."
    exit 1
  fi`
    : `  "$RR_DIR/install.sh" > "$LOG_FILE" 2>&1 < /dev/null &
  INSTALL_PID=$!
  ELAPSED=0
  while kill -0 "$INSTALL_PID" 2>/dev/null; do
    pct=$(awk -v t="$ELAPSED" 'BEGIN { p = int(95 * (1 - exp(-t / 15)) + 0.5); if (p < 5) p = 5; if (p > 95) p = 95; print p }')
    filled=$((pct / 5))
    bar=""
    for ((i=0; i<filled; i++)); do bar="\${bar}#"; done
    for ((i=filled; i<20; i++)); do bar="\${bar}-"; done
    printf "\\r    [%-20s] %3d%%  Installing dependencies...   " "$bar" "$pct"
    sleep 1
    ELAPSED=$((ELAPSED + 1))
  done
  set +e
  wait "$INSTALL_PID"
  INSTALL_CODE=$?
  set -e
  if [[ "$INSTALL_CODE" -ne 0 ]]; then
    printf "\\n"
    echo ""
    echo "[ERROR] Setup failed. Recent log output:"
    if [[ -f "$LOG_FILE" ]]; then tail -n 20 "$LOG_FILE"; fi
    exit 1
  fi
  printf "\\r    [####################] 100%%  Dependencies installed!      \\n"`;
  const verifyInvocation = requireConfirm
    ? `if ! "$RR_DIR/verify.sh"; then`
    : `if ! "$RR_DIR/verify.sh" >> "$LOG_FILE" 2>&1 < /dev/null; then`;

  const runScript = toLf(`#!/usr/bin/env bash
set -euo pipefail

export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
export CI=true
export NPM_CONFIG_YES=true
export PIP_NO_INPUT=1
export HOMEBREW_NO_AUTO_UPDATE=1
export DEBIAN_FRONTEND=noninteractive

RR_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$RR_DIR/.." && pwd)"
ROOT_DIR="$(cd "$REPO_DIR/.." && pwd)"
LOG_FILE="$RR_DIR/install.log"

pause_on_exit() {
  local exit_code=$?
  if [[ "$exit_code" -ne 0 ]]; then
    echo ""
    echo "[INFO] Session ended with exit status $exit_code."
  fi
  echo ""
  read -r -p "Press Enter to close..." || true
}
trap pause_on_exit EXIT

echo "============================================================"
echo "  RepoReady: ${safeRepo}"
echo "============================================================"
echo ""

if [[ -f "$RR_DIR/.setup-complete" ]]; then
  echo "[1/3] Setup already completed (ready to run)."
else
  echo "[1/3] Preparing environment for ${safeRepoName}..."
  echo "[2/3] Installing project dependencies (this happens only once)..."
${setupBlock}
  if [[ -f "$HOME/.zshrc" ]]; then source "$HOME/.zshrc" >/dev/null 2>&1 || true; fi
  if [[ -f "$HOME/.bashrc" ]]; then source "$HOME/.bashrc" >/dev/null 2>&1 || true; fi
  export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
fi

${verifyInvocation}
  echo ""
  echo "[ERROR] Environment verification failed. Recent log output:"
  if [[ -f "$LOG_FILE" ]]; then tail -n 20 "$LOG_FILE"; fi
  exit 1
fi
touch "$RR_DIR/.setup-complete"

echo "[3/3] Starting ${safeRepoName} and opening your browser..."
cd "$REPO_DIR"
${startBody}
`);

  if (isMac) {
    const bundleId = `com.repoready.launcher.${safeRepoName.toLowerCase().replace(/[^a-z0-9-]/g, '-')}`;
    const macAppBundleName = `Start ${safeRepoName}.app`;
    const macInfoPlist = toLf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>run</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>${bundleId}</string>
  <key>CFBundleName</key>
  <string>Start ${safeRepoName}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleVersion</key>
  <string>1.0.0</string>
</dict>
</plist>
`);
    const macAppRunner = toLf(`#!/usr/bin/env bash
set -euo pipefail
BUNDLE_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
ROOT_DIR="$(cd "$BUNDLE_DIR/.." && pwd)"
ESCAPED_ROOT="\${ROOT_DIR//\\'/\\'\\\\\\'\\'}"
xattr -dr com.apple.quarantine "$ROOT_DIR" 2>/dev/null || true
osascript -e "tell application \\"Terminal\\" to do script \\"cd '$ESCAPED_ROOT' && './${safeRepoName}/_repoready/run.sh'\\"" -e "tell application \\"Terminal\\" to activate"
`);
    return {
      runScript,
      installHelperScript,
      verifyHelperScript,
      macAppBundleName,
      macInfoPlist,
      macAppRunner,
      macAppIcon: getPlayIconIcnsBytes(),
    };
  }

  const linuxDesktopFilename = `START-${safeRepoName}.desktop`;
  const linuxDesktopEntry = toLf(`[Desktop Entry]
Type=Application
Name=Start ${safeRepoName}
Icon=media-playback-start
Terminal=true
Exec=sh -c 'cd "$(dirname "$1")" && ./${safeRepoName}/_repoready/run.sh' _ %k
Categories=Development;
`);

  return {
    runScript,
    installHelperScript,
    verifyHelperScript,
    linuxDesktopFilename,
    linuxDesktopEntry,
  };
}
