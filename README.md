# RepoReady

**Turn any public or private GitHub repository into a clean, safe, 1-click setup bundle for Windows, macOS, and Linux.**

[![Run with RepoReady](https://img.shields.io/badge/Run_with-RepoReady-2563EB?style=for-the-badge&logo=rocket&logoColor=white)](https://github.com/AbdelrahmanAbdel-Aal/RepoReady)

[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18.3-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-5.4-646CFF?logo=vite&logoColor=white)](https://vitejs.dev/)
[![Chrome Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/mv3/intro/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Tests](https://img.shields.io/badge/Tests-32%20Passing-brightgreen)](tests/)

---

## Overview

Setting up unfamiliar GitHub repositories often means hunting through scattered READMEs, guessing runtime versions, debugging environment variables, and translating Linux/macOS instructions to Windows (or vice versa).

**RepoReady** is a Manifest V3 browser extension for **Google Chrome**, **Brave**, and **Microsoft Edge** that eliminates that friction. Directly from any GitHub repository page, it audits the repository's safety, evaluates device compatibility, and packages a pinned, OS-specific, 1-click bundle (`RepoReady-<repo>-<os>.zip`) — **100% locally in your browser** with zero backend server.

---

## Quick Start / Installation

### Option A: 1-Minute Install for Users (Recommended)

No Node.js, coding tools, or build steps required:

1. Download **`RepoReady-v1.0.2.zip`** from the [Latest GitHub Release](https://github.com/AbdelrahmanAbdel-Aal/RepoReady/releases/latest).
2. Extract (unzip) `RepoReady-v1.0.2.zip` into a permanent folder on your computer.
3. Open `chrome://extensions` (or `brave://extensions` / `edge://extensions`).
4. Enable **Developer mode** using the toggle in the top-right corner.
5. Click **Load unpacked** and select the extracted folder (the folder containing `manifest.json`).
6. Visit any GitHub repository (e.g. `https://github.com/agilebotanist/lit-review-starter`) and click the **RepoReady** button in the repository header, or open the extension Side Panel and paste a repository URL.

### Option B: Build from Source for Developers

**Prerequisites:** **Node.js 18+** and **npm**

```bash
npm install
npm test
npm run build
```

Then open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the generated `dist/` folder.

To package a ready-to-install release archive (`release/RepoReady-v1.0.2.zip`):

```bash
npm run package
```

---

## Key Features

### 1. Clean 3-Item Root Bundle (Windows, macOS & Linux)
Every downloaded ZIP extracts to a calm, uncluttered 3-item root folder:
1. **One-Click Named Launcher**:
   - **Windows**: `START-<repo>.bat` (CRLF, ASCII-safe, paired with `<repo>/_repoready/run-install.ps1`, `install.ps1`, `configure.ps1`, and `verify.ps1` encoded with UTF-8 BOM + CRLF).
   - **macOS**: `Start <repo>.app` application bundle (`Contents/Info.plist`, embedded Play-button `Contents/Resources/AppIcon.icns`, and `Contents/MacOS/run` with `0755` permissions and automatic `com.apple.quarantine` removal, launching `<repo>/_repoready/run.sh`).
   - **Linux**: `START-<repo>.desktop` launcher (`0755` permissions, `Icon=media-playback-start`, `Terminal=true`) executing `<repo>/_repoready/run.sh`.
2. **`USER-GUIDE.html`**: Standalone welcome and security dashboard.
3. **`<repo>/` Source Folder**: Contains the pinned repository snapshot, with all internal technical scripts, logs, and manifests tucked cleanly inside `<repo>/_repoready/` (`REQUIREMENTS.json`, `SECURITY-AUDIT.md`, `install.log`, `setup-report.txt`, and `.setup-complete`).

### 2. Progressive-Disclosure Security Check
- **Everyday View (`Safe` / `Medium` / `Not Safe`)**: Collapsed by default for `Safe` and `Medium` repositories so users see a clear status pill; auto-expands when `Not Safe` (`high` risk) with a mandatory review checkbox before downloading.
- **Live CVE & Static Analysis**: Queries `https://api.osv.dev/v1/querybatch` for `npm`, `PyPI`, `Go`, `crates.io`, and `Maven` advisories (failing gracefully if offline), inspects `package.json` install hooks (`preinstall`, `install`, `postinstall`, `prepare`), `setup.py`, `Makefile`, `Dockerfile`, and shell/PowerShell/batch scripts for malicious patterns, checks lockfile & secret hygiene, maps tools to verified official package managers (**WinGet**, **Homebrew**, **APT / DNF / Pacman**), and binds local dev servers (`Vite`, `Next.js`, `Streamlit`) to `127.0.0.1`.
- **Standalone Audit Export**: Export `RepoReady-Security-Audit-<repo>.md` directly from the Side Panel without downloading the repository, and inspect `<repo>/_repoready/SECURITY-AUDIT.md` inside every generated bundle.

### 3. Frictionless Non-Interactive Setup & Live Progress
- **Zero Hidden Prompts**: Automatically sets `COREPACK_ENABLE_DOWNLOAD_PROMPT=0`, `CI=true`, `NPM_CONFIG_YES=true`, `PIP_NO_INPUT=1`, `HOMEBREW_NO_AUTO_UPDATE=1`, `DEBIAN_FRONTEND=noninteractive`, `--disable-interactivity` on `winget`, and closes `stdin` (`< nul` / `< /dev/null`). Safe/Medium repositories auto-install without `(Y/n)` pauses.
- **Single-Line ASCII Progress Bar**: Streams verbose output to `<repo>/_repoready/install.log` while rendering a clean in-place percentage progress bar (`[####################] 100%  Dependencies installed!`) and refreshing `PATH` in-session.
- **Smart Runtime Helpers**: Auto-creates `.env` from `.env.example`/`.env.template`/`.env.sample` and warns on placeholder keys, auto-activates `.venv`/`venv` and Conda (`environment.yml`), checks Docker daemon readiness before container commands, keeps terminal windows open on failure or early exit (`pause` on Windows, `EXIT` trap `read -p` on macOS/Linux), and skips redundant setup on repeat runs via `<repo>/_repoready/.setup-complete`.

### 4. Pre-Download Launch Readiness, OS Tooltip & Smart `USER-GUIDE.html` Guidance
- **Pre-Download Launch Readiness Indicator**: Immediately above **Download Complete Setup**, the Side Panel displays **`This repo can be launched in 1 click`** (only when a concrete `start`/`dev` script or recognized Python entry file is detected) or **`This repo needs extra steps (included in USER-GUIDE.html)`** with the specific detected reason (e.g., pasted GitHub `/releases` URLs, build-only repos lacking a direct start command, `.env` API keys, Docker/databases, hardware/mobile SDKs, or non-runnable docs/libraries).
- **OS Compatibility Hover Tooltip**: Hovering or focusing the `compatible` / `partial` / `incompatible` badge in the Device card opens an instant dark tooltip explaining platform restrictions or confirming full OS support.
- Standard runnable apps keep `USER-GUIDE.html` strictly at **2 clean sections** (`1-Step Launch` + `Security & Official Sources`).
- When manual follow-up is needed, a conditional **Next Steps for This Project** card appears automatically for 9 archetypes: `library-sdk`, `requires-api-keys`, `requires-database-docker`, `mobile-game`, `embedded-hardware`, `gpu-ml-heavy`, `os-locked`, `monorepo`, and `docs-only`.

### 5. Private Repository Support
- Optional GitHub Personal Access Token (`ghp_...` / `github_pat_...`) stored solely in `chrome.storage.local` with automatic normalization, 400ms debounced re-analysis on paste, authenticated zipball bundling, clear HTTP `401`/`403`/`404` diagnostics, and an in-app **Token Guide** modal.

---

## Screenshots

| 1. Instant Repo Analysis & Security Check | 2. Cross-Platform Support & Private Repos |
| :---: | :---: |
| <img src="docs/screenshots/01-sidepanel-security.png" alt="Instant Repo Analysis & Security Check" width="430" /> | <img src="docs/screenshots/02-cross-platform-and-token.png" alt="Cross-Platform Support & Private Repos" width="430" /> |
| *Side Panel analyzing a repository with the expanded Security Check (`Safe`, OSV.dev CVEs, category bars, and verified official binary sources).* | *Switching target OS (`macOS` / `Linux` / `Windows`) and configuring an optional local GitHub token via the Token Guide.* |

| 3. Clean 3-Item Extracted Folder | 4. Streamlined `USER-GUIDE.html` Dashboard |
| :---: | :---: |
| <img src="docs/screenshots/03-clean-3item-bundle.png" alt="Clean 3-Item Extracted Folder" width="430" /> | <img src="docs/screenshots/04-user-guide-welcome.png" alt="Streamlined USER-GUIDE.html Dashboard" width="430" /> |
| *Uncluttered 3-item root (`START-<repo>.bat` / `.app` / `.desktop`, `USER-GUIDE.html`, and `<repo>/` with internal scripts tucked in `_repoready/`).* | *Clean 2-section welcome guide (`1-Step Launch` + `Security & Official Sources`) for standard runnable apps.* |

| 5. Frictionless 1-Click Terminal Progress | 6. Smart "Next Steps" for Special Repos |
| :---: | :---: |
| <img src="docs/screenshots/05-terminal-progress.png" alt="Frictionless 1-Click Terminal Progress" width="430" /> | <img src="docs/screenshots/06-smart-next-steps.png" alt="Smart Next Steps for Special Repos" width="430" /> |
| *Zero `(Y/n)` prompts on Safe repos, single-line in-place ASCII progress bar, and `127.0.0.1` loopback launch.* | *Conditional "Next Steps for This Project" card when API keys (`.env`), Docker/DB, mobile IDEs, or monorepos are detected.* |

<p align="center">
  <strong>7. OS Compatibility Tooltip &amp; <code>/releases</code> Guided Setup Detection</strong><br />
  <img src="docs/screenshots/07-tooltip-and-release-guided.png" alt="OS Compatibility Hover Tooltip and Releases Guided Setup Banner" width="430" /><br />
  <em>Instant hover tooltip on the compatibility pill and automatic Guided Setup detection when a GitHub <code>/releases</code> link is analyzed.</em>
</p>

---

## What RepoReady Runs Automatically (vs. Next Steps)

### 1-Click Automatic Launch
- **Standard Web Apps (Node.js):** `package.json` projects (React, Vite, Next.js, Vue, Express) — installs dependencies and opens the local dev server automatically.
- **Local Python Apps & Tools:** `requirements.txt` or `pyproject.toml` projects with a clear entry point (`app.py`, `main.py`, Streamlit, Flask, FastAPI).
- **Standard CLI Tools & Scripts:** Projects with a standard package manager and direct entry point without external services.

### Tailored `Next Steps` Guidance (in `USER-GUIDE.html`)
- **API-Key & Secret-Dependent Apps (`.env`):** AI wrappers, payment integrations, or services requiring your own private keys.
- **Multi-Service & Docker Stacks:** Repositories relying on `docker-compose` or external databases.
- **Hardware & IoT Projects:** Arduino, ESP8266, or sensor/camera-dependent code.
- **Heavy Mobile Workspaces:** Android Studio or Xcode projects requiring emulators and native SDKs.
- **Non-Runnable Repositories:** Awesome lists, documentation repos, or libraries/SDKs meant to be imported rather than executed standalone.

---

## Project Structure

```text
repoready/
├── manifest.json                         # Chrome Manifest V3 configuration & permissions
├── PRIVACY.md                            # Chrome Web Store privacy policy
├── docs/screenshots/                     # High-resolution UI screenshots
├── scripts/
│   ├── capture-screenshots.mjs           # Playwright UI screenshot capture script
│   └── package-release.mjs               # Release ZIP packager (release/RepoReady-v1.0.2.zip)
├── src/
│   ├── background/service-worker.ts      # MV3 service worker (side panel & downloads)
│   ├── content/github-injector.ts        # GitHub repository header button injector
│   ├── core/
│   │   ├── compatibility-engine.ts       # OS & architecture compatibility evaluator
│   │   ├── dependency-detector.ts        # Rule-based manifest, script, & doc detector
│   │   ├── device-detection.ts           # OS, CPU arch, & browser detection
│   │   ├── download-manager.ts           # Chrome downloads & safe URL enforcement
│   │   ├── github-client.ts              # GitHub REST & archive client + token helper
│   │   ├── repo-archetype.ts             # 9-archetype detector & tailored Next Steps
│   │   ├── repository-analyzer.ts        # Repository snapshot analyzer
│   │   ├── security-scanner.ts           # OSV.dev CVE & supply-chain security scanner
│   │   ├── security-validator.ts         # Command & Zip Slip sanitization
│   │   ├── setup-package-generator.ts    # 3-item cross-platform ZIP packager
│   │   ├── software-registry.ts          # Verified WinGet / Brew / APT / DNF / Pacman lookup
│   │   ├── user-guide-generator.ts       # Visual USER-GUIDE.html welcome dashboard
│   │   └── script-generators/
│   │       ├── launch-generator.ts       # Windows START-<repo>.bat & 127.0.0.1 wrapper
│   │       ├── setup-generator.ts        # Windows install.ps1, configure.ps1, run-install.ps1
│   │       ├── verify-generator.ts       # Windows verify.ps1
│   │       └── unix-script-generator.ts  # macOS .app, Linux .desktop, & _repoready/*.sh
│   ├── data/software-registry.json       # Cross-platform verified software metadata
│   ├── sidepanel/                        # React + TypeScript Side Panel UI
│   └── types/index.ts                    # Shared TypeScript interfaces
└── tests/                                # Vitest unit & integration test suites
```

---

## For Repo Maintainers: Add the Badge

Give visitors a 1-click setup experience right from your repository's `README.md`! Paste either badge snippet below so users can run your project effortlessly on **Windows**, **macOS**, or **Linux** with RepoReady:

[![Run with RepoReady](https://img.shields.io/badge/Run_with-RepoReady-2563EB?style=for-the-badge&logo=rocket&logoColor=white)](https://github.com/AbdelrahmanAbdel-Aal/RepoReady)

**Standard (`for-the-badge`):**
```markdown
[![Run with RepoReady](https://img.shields.io/badge/Run_with-RepoReady-2563EB?style=for-the-badge&logo=rocket&logoColor=white)](https://github.com/AbdelrahmanAbdel-Aal/RepoReady)
```

**Compact (`flat-square`):**
```markdown
[![Run with RepoReady](https://img.shields.io/badge/Run_with-RepoReady-2563EB?style=flat-square&logo=rocket&logoColor=white)](https://github.com/AbdelrahmanAbdel-Aal/RepoReady)
```

---

## Privacy & Security

RepoReady collects **zero** personal data, analytics, or telemetry. All repository inspection, security scanning, and ZIP/script generation happen **100% locally** inside your browser. Optional GitHub tokens are stored solely in `chrome.storage.local` on your device and sent only to GitHub's official APIs.

See [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md) for full details.

---

## License

This project is licensed under the MIT License — see the [LICENSE](LICENSE) file for details.
