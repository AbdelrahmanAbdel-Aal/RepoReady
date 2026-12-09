# RepoReady

**Turn any public or private GitHub repository into a ready-to-run, OS-specific setup package.**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18.3-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-5.4-646CFF?logo=vite&logoColor=white)](https://vitejs.dev/)
[![Chrome Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/mv3/intro/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Tests](https://img.shields.io/badge/Tests-20%20Passing-brightgreen)](tests/)

---

## Overview

Setting up unfamiliar GitHub repositories often means hunting through scattered READMEs, guessing runtime versions, and manually translating Linux/macOS instructions to Windows (or vice versa).

**RepoReady** is a Manifest V3 browser extension for **Google Chrome**, **Brave**, and **Microsoft Edge** that eliminates that friction. Directly from any GitHub repository page, it inspects the repository's manifests and documentation, evaluates compatibility with your device, and generates a pinned, OS-specific setup, verification, and launch bundle (`RepoReady-<repo>-<os>.zip`) — **100% locally in your browser** with no backend server.

---

## Key Features

- **Cross-Platform Setup Automation**
  - **Windows**: Generates `1-SETUP.bat`, `2-VERIFY.bat`, `3-START.bat`, and PowerShell scripts (`setup/install.ps1`, `configure.ps1`, `verify.ps1`) with **WinGet** and `npm` integration.
  - **macOS**: Generates double-clickable `.command` scripts (`1-SETUP.command`, `2-VERIFY.command`, `3-START.command`) with **Homebrew** (`brew install` / `brew install --cask`) and UNIX `0755` permissions.
  - **Linux**: Generates `.sh` scripts (`1-SETUP.sh`, `2-VERIFY.sh`, `3-START.sh`) that auto-detect **APT** (`apt-get`), **DNF**, or **Pacman**, with UNIX `0755` permissions and LF line endings.
- **Private Repository Support**
  - Optional GitHub Personal Access Token (`ghp_...` / `github_pat_...`) stored exclusively in `chrome.storage.local`.
  - Automatic token normalization, 400ms debounced auto-analysis on paste, authenticated `api.github.com` zipball bundling, clear HTTP `401`/`403`/`404` diagnostics, and an in-app **Token Guide** modal.
- **Subfolder Manifest & Fallback Language Detection**
  - Inspects root and nested manifests up to depth 3 (`requirements.txt`, `pyproject.toml`, `uv.lock`, `environment.yml`, `package.json`, `Dockerfile`, `docker-compose.yml`, `Cargo.toml`, `go.mod`, `pom.xml`, `build.gradle`).
  - Falls back to `.ipynb`, `.py`, and repository primary-language metadata when manifests are absent, and automatically includes Node.js when `npmGlobalPackage` CLI tools (such as `codex` or `claude-code`) are detected.
- **Security Guardrails**
  - Blocks dangerous shell patterns (`curl | sh`, `wget | bash`, `irm | iex`, `eval`, command substitution `$(...)`/backticks, `rm -rf /`, Defender tampering).
  - Sanitizes ZIP entries against Zip Slip path traversal and Windows reserved filenames, and requires explicit user confirmation before executing any generated setup or verification command.

---

## Screenshots

| Windows Analysis & Setup | macOS / Linux OS Switch | GitHub Token Guide Modal |
| :---: | :---: | :---: |
| ![RepoReady Windows Analysis](docs/screenshots/01-analysis-windows.png) | ![RepoReady macOS & Linux Switch](docs/screenshots/02-macos-linux-switch.png) | ![RepoReady Token Guide](docs/screenshots/03-token-guide.png) |

---

## Quick Start (Load Unpacked)

### Prerequisites
- **Node.js 18+** and **npm**

### 1. Install, Test & Build
```bash
npm install
npm test
npm run build
```

### 2. Load in Chrome, Brave, or Edge
1. Open `chrome://extensions` (or `brave://extensions` / `edge://extensions`).
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the generated `dist/` folder.
4. Navigate to any GitHub repository (e.g. `https://github.com/agilebotanist/lit-review-starter`) and click the **RepoReady** button in the repository header.

---

## Release Packaging

To run the full TypeScript check, production Vite build, and create a Chrome Web Store-ready archive in `release/repoready-v1.0.0.zip`:

```bash
npm run package
```

---

## Privacy & Security

RepoReady collects **zero** personal data, analytics, or telemetry. All repository analysis and ZIP/script generation run locally in your browser. Optional GitHub tokens are stored solely in `chrome.storage.local` on your device and sent only to GitHub's official APIs.

See [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md) for full details.

---

## License

This project is licensed under the MIT License — see the [LICENSE](LICENSE) file for details.
