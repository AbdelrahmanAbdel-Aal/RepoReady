import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import JSZip from 'jszip';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const rootDir = resolve(import.meta.dirname, '..');
const distDir = join(rootDir, 'dist');
const outDir = join(rootDir, 'docs', 'screenshots');
const userDataDir = mkdtempSync(join(tmpdir(), 'repoready-pw-'));
const chromePath = 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';

let context;
let viteServer;

try {
  // Load real TypeScript core modules via Vite SSR loader (zero duplication)
  viteServer = await createServer({
    root: rootDir,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  });

  const { analyzeRepositorySnapshot } = await viteServer.ssrLoadModule('/src/core/repository-analyzer.ts');
  const { evaluateCompatibility } = await viteServer.ssrLoadModule('/src/core/compatibility-engine.ts');
  const { buildCompleteSetupPackage } = await viteServer.ssrLoadModule('/src/core/setup-package-generator.ts');
  const { generateUserGuideHtml } = await viteServer.ssrLoadModule('/src/core/user-guide-generator.ts');

  context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: chromePath,
    headless: false,
    viewport: { width: 460, height: 820 },
    deviceScaleFactor: 2,
    args: [
      '--headless=new',
      `--disable-extensions-except=${distDir}`,
      `--load-extension=${distDir}`,
      '--no-sandbox',
    ],
  });

  let [serviceWorker] = context.serviceWorkers();
  if (!serviceWorker) {
    serviceWorker = await context.waitForEvent('serviceworker', { timeout: 15000 });
  }
  const extensionId = new URL(serviceWorker.url()).host;

  const page = await context.newPage();

  // --- Screenshot 1: Side Panel analyzing mdn/todo-react on Windows with Security Check expanded ---
  await page.setViewportSize({ width: 460, height: 820 });
  await page.goto(`chrome-extension://${extensionId}/index.html`, { waitUntil: 'networkidle' });

  const urlInput = page.locator('input[placeholder="Paste GitHub repository URL..."]');
  await urlInput.fill('https://github.com/mdn/todo-react');
  await page.locator('button[title="Analyze repository"]').click();

  await page.locator('button:has-text("Download Complete Setup")').waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('.audit-header-btn').waitFor({ state: 'visible', timeout: 20000 });
  const isExpanded = await page.locator('.audit-header-btn').getAttribute('aria-expanded');
  if (isExpanded !== 'true') {
    await page.locator('.audit-header-btn').click();
  }
  await page.locator('.audit-details').waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(outDir, '01-sidepanel-security.png') });

  // --- Screenshot 2: Cross-platform macOS switch + GitHub Token Guide modal ---
  await page.locator('.audit-header-btn').click(); // collapse so underlying macOS launcher text is clear
  await page.locator('button[title="Correct detected OS or CPU architecture"]').click();
  await page.locator('select').first().selectOption('macos');
  await page.locator('button:has-text("Apply")').click();
  await page.locator('code:has-text("Start todo-react.app")').first().waitFor({ state: 'visible', timeout: 10000 });
  await page.locator('button[title="Settings"]').click();
  await page.locator('button[aria-label="How to get a GitHub token"]').click();
  await page.locator('h2:has-text("How to Get a GitHub Token")').waitFor({ state: 'visible', timeout: 10000 });
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(outDir, '02-cross-platform-and-token.png') });

  // --- Screenshot 7: OS compatibility hover tooltip + /releases URL Guided Setup banner ---
  await page.locator('button[aria-label="Close modal"]').click().catch(async () => {
    await page.keyboard.press('Escape');
  });
  await page.locator('button[title="Settings"]').click();
  await page.locator('button[title="Correct detected OS or CPU architecture"]').click();
  await page.locator('select').first().selectOption('windows');
  await page.locator('button:has-text("Apply")').click();
  await urlInput.fill('https://github.com/agilebotanist/lit-review-starter/releases/tag/latest');
  await page.locator('button[title="Analyze repository"]').click();
  await page.locator('.launch-readiness.guided').waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('.badge.badge-help').waitFor({ state: 'visible', timeout: 10000 });
  await page.locator('.badge.badge-help').hover();
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(outDir, '07-tooltip-and-release-guided.png') });

  // Build real packages & USER-GUIDE.html files for Screenshots 3, 4, and 6
  const todoAnalysis = analyzeRepositorySnapshot({
    metadata: {
      owner: 'mdn',
      repo: 'todo-react',
      fullName: 'mdn/todo-react',
      description: 'Sample React todo list application bundled with Vite.',
      defaultBranch: 'main',
      commitSha: '9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b',
      htmlUrl: 'https://github.com/mdn/todo-react',
      license: 'MPL-2.0',
      stars: 420,
      language: 'JavaScript',
      topics: ['react', 'vite'],
      sizeKb: 140,
      updatedAt: '2026-11-15T00:00:00Z',
    },
    tree: [
      { path: 'README.md', type: 'blob' },
      { path: 'package.json', type: 'blob' },
      { path: 'package-lock.json', type: 'blob' },
      { path: 'src/App.jsx', type: 'blob' },
    ],
    truncatedTree: false,
    files: {
      'README.md': '# todo-react\n\nSimple React Todo application.',
      'package.json': JSON.stringify({
        name: 'todo-react',
        dependencies: { react: '^18.3.1', 'react-dom': '^18.3.1' },
        devDependencies: { vite: '^5.4.11' },
        scripts: { dev: 'vite', build: 'vite build' },
      }),
      'package-lock.json': '{}',
    },
    releasesCount: 0,
  });

  const winDevice = {
    os: 'windows',
    arch: 'x64',
    browser: 'chrome',
    archConfidence: 'high',
    isOverridden: false,
  };
  const todoCompat = evaluateCompatibility(todoAnalysis, winDevice);
  const safeAudit = {
    trustScore: 95,
    riskLevel: 'low',
    categoryScores: { cve: 25, scriptSafety: 30, hygiene: 25, provenance: 15 },
    osvStatus: 'checked',
    osvQueriedCount: 3,
    osvVulnerabilityCount: 0,
    findings: [],
    officialSources: [
      {
        softwareId: 'nodejs',
        name: 'Node.js',
        windowsWinget: 'OpenJS.NodeJS.LTS',
        macosBrew: 'node',
        linuxPackages: 'nodejs npm',
        officialPage: 'https://nodejs.org/',
        verified: true,
      },
    ],
    hasLockfile: true,
    auditedAt: '2026-12-12T12:00:00Z',
  };

  const mockZip = new JSZip();
  mockZip.file('todo-react-9a8b7c/README.md', '# todo-react');
  mockZip.file('todo-react-9a8b7c/package.json', '{}');
  mockZip.file('todo-react-9a8b7c/package-lock.json', '{}');
  mockZip.file('todo-react-9a8b7c/src/App.jsx', 'export default function App() {}');
  const mockBuf = await mockZip.generateAsync({ type: 'arraybuffer' });

  const pkg = await buildCompleteSetupPackage(
    todoAnalysis,
    winDevice,
    todoCompat,
    todoAnalysis.requirements.filter((r) => r.selected),
    async () => mockBuf,
    undefined,
    safeAudit
  );
  const outZip = await JSZip.loadAsync(await pkg.blob.arrayBuffer());
  const rrFiles = Object.keys(outZip.files)
    .filter((k) => k.startsWith('RepoReady-todo-react/todo-react/_repoready/') && !outZip.files[k].dir)
    .map((k) => k.replace('RepoReady-todo-react/todo-react/_repoready/', ''))
    .sort();

  // --- Screenshot 3: Clean 3-item extracted bundle explorer showcase ---
  const viewPage = await context.newPage();
  await viewPage.setViewportSize({ width: 900, height: 540 });
  await viewPage.setContent(`<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px; background: #0b0f17; font-family: "Segoe UI", -apple-system, sans-serif; color: #e6edf3; }
  .window { background: #161b22; border: 1px solid #30363d; border-radius: 12px; overflow: hidden; box-shadow: 0 20px 50px rgba(0,0,0,0.55); }
  .titlebar { background: #1c2129; padding: 10px 16px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #30363d; font-size: 13px; }
  .dots { display: flex; gap: 7px; }
  .dot { width: 11px; height: 11px; border-radius: 50%; }
  .addr { background: #0d1117; border: 1px solid #30363d; border-radius: 6px; padding: 4px 12px; color: #8b949e; font-size: 12px; }
  .body { display: grid; grid-template-columns: 1.2fr 1fr; gap: 18px; padding: 20px; }
  .pane { background: #0d1117; border: 1px solid #30363d; border-radius: 10px; padding: 16px; }
  .pane-title { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #8b949e; margin-bottom: 12px; }
  .item { display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: 8px; border: 1px solid #30363d; background: #161b22; margin-bottom: 10px; }
  .item.primary { border-color: #2f81f7; background: linear-gradient(135deg, #161b22, #132238); }
  .icon { width: 34px; height: 34px; border-radius: 8px; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 16px; flex-shrink: 0; }
  .icon.play { background: #2f81f7; color: #fff; }
  .icon.guide { background: #23863633; color: #3fb950; border: 1px solid #23863688; }
  .icon.folder { background: #d2992233; color: #d29922; border: 1px solid #d2992288; }
  .name { font-weight: 600; font-size: 14px; color: #f0f6fc; }
  .desc { font-size: 12px; color: #8b949e; margin-top: 2px; }
  .sublist { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
  .sublist li { display: flex; justify-content: space-between; align-items: center; padding: 7px 10px; background: #161b22; border: 1px solid #21262d; border-radius: 6px; font-size: 12px; font-family: ui-monospace, Consolas, monospace; }
  .tag { font-family: "Segoe UI", sans-serif; font-size: 10px; padding: 2px 7px; border-radius: 999px; background: #21262d; color: #8b949e; }
</style>
</head>
<body>
  <div class="window">
    <div class="titlebar">
      <div class="dots"><span class="dot" style="background:#f85149"></span><span class="dot" style="background:#d29922"></span><span class="dot" style="background:#3fb950"></span></div>
      <div class="addr">Downloads \\ RepoReady-todo-react-windows \\ RepoReady-todo-react</div>
      <div style="color:#3fb950;font-size:12px;font-weight:600;">3 Root Items</div>
    </div>
    <div class="body">
      <div class="pane">
        <div class="pane-title">Extracted Bundle Root (Clean 3-Item View)</div>
        <div class="item primary">
          <div class="icon play">&#9654;</div>
          <div>
            <div class="name">START-todo-react.bat</div>
            <div class="desc">1-click launcher (Start todo-react.app on macOS · .desktop on Linux)</div>
          </div>
        </div>
        <div class="item">
          <div class="icon guide">&#9432;</div>
          <div>
            <div class="name">USER-GUIDE.html</div>
            <div class="desc">Friendly welcome dashboard &amp; verified package sources</div>
          </div>
        </div>
        <div class="item" style="margin-bottom:0">
          <div class="icon folder">&#128193;</div>
          <div>
            <div class="name">todo-react/</div>
            <div class="desc">Repository source files (no need to open just to run the app)</div>
          </div>
        </div>
      </div>
      <div class="pane">
        <div class="pane-title">Tucked Inside todo-react/_repoready/</div>
        <ul class="sublist">
          ${rrFiles.map((f) => `<li><span>${f}</span><span class="tag">Internal</span></li>`).join('')}
        </ul>
      </div>
    </div>
  </div>
</body>
</html>`);
  await viewPage.waitForTimeout(200);
  await viewPage.screenshot({ path: join(outDir, '03-clean-3item-bundle.png') });

  // --- Screenshot 4: Actual generated USER-GUIDE.html (clean 2-section standard app) ---
  const cleanGuideHtml = generateUserGuideHtml(
    todoAnalysis,
    winDevice,
    todoCompat,
    todoAnalysis.requirements.filter((r) => r.selected),
    safeAudit
  );
  await viewPage.setViewportSize({ width: 960, height: 760 });
  await viewPage.setContent(cleanGuideHtml, { waitUntil: 'load' });
  await viewPage.waitForTimeout(200);
  await viewPage.screenshot({ path: join(outDir, '04-user-guide-welcome.png') });

  // --- Screenshot 5: Crisp high-DPI Terminal 3-step progress capture ---
  await viewPage.setViewportSize({ width: 900, height: 520 });
  await viewPage.setContent(`<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px; background: #0b0f17; font-family: ui-monospace, "Cascadia Code", Consolas, monospace; }
  .term { background: #0c0c0c; border: 1px solid #30363d; border-radius: 12px; overflow: hidden; box-shadow: 0 20px 50px rgba(0,0,0,0.6); }
  .bar { background: #1f242c; padding: 9px 14px; display: flex; align-items: center; gap: 10px; border-bottom: 1px solid #30363d; font-family: "Segoe UI", sans-serif; font-size: 12px; color: #c9d1d9; }
  .dots { display: flex; gap: 7px; }
  .dot { width: 11px; height: 11px; border-radius: 50%; }
  .out { padding: 20px 22px; font-size: 13.5px; line-height: 1.6; color: #e6edf3; white-space: pre; }
  .muted { color: #8b949e; }
  .green { color: #3fb950; font-weight: 600; }
  .cyan { color: #58a6ff; font-weight: 600; }
  .bold { color: #ffffff; font-weight: 700; }
</style>
</head>
<body>
  <div class="term">
    <div class="bar">
      <div class="dots"><span class="dot" style="background:#f85149"></span><span class="dot" style="background:#d29922"></span><span class="dot" style="background:#3fb950"></span></div>
      <span>RepoReady - todo-react (START-todo-react.bat)</span>
    </div>
    <div class="out"><span class="muted">============================================================</span>
<span class="bold">  RepoReady: mdn/todo-react</span>
<span class="muted">============================================================</span>

<span class="cyan">[1/3]</span> Preparing environment for todo-react...
<span class="cyan">[2/3]</span> Installing project dependencies (this happens only once)...
<span class="green">    [####################] 100%  Dependencies installed!</span>
<span class="cyan">[3/3]</span> Starting todo-react and opening your browser...

  <span class="green bold">VITE v5.4.11</span>  <span class="muted">ready in 312 ms</span>

  <span class="green">&#10140;</span>  <span class="bold">Local:</span>   <span class="cyan">http://127.0.0.1:3000/</span>
  <span class="muted">&#10140;  Logs:    todo-react\\_repoready\\install.log</span></div>
  </div>
</body>
</html>`);
  await viewPage.waitForTimeout(200);
  await viewPage.screenshot({ path: join(outDir, '05-terminal-progress.png') });

  // --- Screenshot 6: Actual generated USER-GUIDE.html with conditional "Next Steps for This Project" ---
  const specialAnalysis = analyzeRepositorySnapshot({
    metadata: {
      owner: 'acme',
      repo: 'ai-research-assistant',
      fullName: 'acme/ai-research-assistant',
      description: 'Full-stack RAG assistant with API keys and Docker PostgreSQL.',
      defaultBranch: 'main',
      commitSha: '1234567890abcdef1234567890abcdef12345678',
      htmlUrl: 'https://github.com/acme/ai-research-assistant',
      license: 'MIT',
      stars: 185,
      language: 'TypeScript',
      topics: ['ai', 'docker'],
      sizeKb: 220,
      updatedAt: '2026-12-01T00:00:00Z',
    },
    tree: [
      { path: 'README.md', type: 'blob' },
      { path: 'package.json', type: 'blob' },
      { path: 'package-lock.json', type: 'blob' },
      { path: '.env.example', type: 'blob' },
      { path: 'docker-compose.yml', type: 'blob' },
    ],
    truncatedTree: false,
    files: {
      'README.md': '# AI Research Assistant',
      'package.json': JSON.stringify({
        name: 'ai-research-assistant',
        dependencies: { next: '^15.0.0', react: '^19.0.0' },
        scripts: { dev: 'next dev' },
      }),
      'package-lock.json': '{}',
      '.env.example': 'OPENAI_API_KEY=\nSERPER_API_KEY=\nDATABASE_URL=\n',
      'docker-compose.yml': 'services:\n  db:\n    image: postgres:16',
    },
    releasesCount: 0,
  });

  const specialGuideHtml = generateUserGuideHtml(
    specialAnalysis,
    winDevice,
    evaluateCompatibility(specialAnalysis, winDevice),
    specialAnalysis.requirements.filter((r) => r.selected),
    safeAudit
  );
  await viewPage.setViewportSize({ width: 960, height: 860 });
  await viewPage.setContent(specialGuideHtml, { waitUntil: 'load' });
  await viewPage.waitForTimeout(200);
  await viewPage.screenshot({ path: join(outDir, '06-smart-next-steps.png') });

  console.log('Captured all 7 distinct high-DPI screenshots successfully.');
} finally {
  if (context) await context.close();
  if (viteServer) await viteServer.close();
  rmSync(userDataDir, { recursive: true, force: true });
}
