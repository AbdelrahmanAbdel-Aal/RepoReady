import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { chromium } from 'playwright-core';

const rootDir = resolve(import.meta.dirname, '..');
const distDir = join(rootDir, 'dist');
const outDir = join(rootDir, 'docs', 'screenshots');
const userDataDir = mkdtempSync(join(tmpdir(), 'repoready-pw-'));

const chromePath = 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';

let context;
try {
  context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: chromePath,
    headless: false,
    viewport: { width: 420, height: 820 },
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
  await page.setViewportSize({ width: 420, height: 820 });
  await page.goto(`chrome-extension://${extensionId}/index.html`, { waitUntil: 'networkidle' });

  // 1. Analyze agilebotanist/lit-review-starter on Windows
  const urlInput = page.locator('input[placeholder="Paste GitHub repository URL..."]');
  await urlInput.fill('https://github.com/agilebotanist/lit-review-starter');
  await page.locator('button[title="Analyze repository"]').click();

  await page.locator('button:has-text("Download Complete Setup")').waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('.audit-header-btn').waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(outDir, '01-analysis-windows.png') });

  // 2. Switch OS override to macOS
  await page.locator('button[title="Correct detected OS or CPU architecture"]').click();
  await page.locator('select').first().selectOption('macos');
  await page.locator('button:has-text("Apply")').click();
  await page.locator('code:has-text("Start lit-review-starter.app")').first().waitFor({ state: 'visible', timeout: 10000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(outDir, '02-macos-linux-switch.png') });

  // 3. Open Advanced Settings and Token Guide modal
  await page.locator('button[title="Settings"]').click();
  await page.locator('button[aria-label="How to get a GitHub token"]').click();
  await page.locator('h2:has-text("How to Get a GitHub Token")').waitFor({ state: 'visible', timeout: 10000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(outDir, '03-token-guide.png') });

  console.log('Captured all 3 screenshots successfully.');
} finally {
  if (context) await context.close();
  rmSync(userDataDir, { recursive: true, force: true });
}
