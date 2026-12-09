import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, resolve } from 'path';
import JSZip from 'jszip';

const rootDir = resolve(import.meta.dirname, '..');
const distDir = join(rootDir, 'dist');
const releaseDir = join(rootDir, 'release');
const pkgJson = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
const version = pkgJson.version;

if (!existsSync(distDir)) {
  console.error('Error: dist/ directory does not exist. Run "npm run build" first.');
  process.exit(1);
}

if (!existsSync(releaseDir)) {
  mkdirSync(releaseDir, { recursive: true });
}

const zip = new JSZip();

function addDirectoryToZip(currentDir) {
  for (const entry of readdirSync(currentDir)) {
    const fullPath = join(currentDir, entry);
    const stats = statSync(fullPath);
    if (stats.isDirectory()) {
      addDirectoryToZip(fullPath);
    } else {
      const relPath = relative(distDir, fullPath).replace(/\\/g, '/');
      zip.file(relPath, readFileSync(fullPath));
    }
  }
}

addDirectoryToZip(distDir);

const outFile = join(releaseDir, `repoready-v${version}.zip`);
const stream = zip.generateNodeStream({
  type: 'nodebuffer',
  streamFiles: true,
  compression: 'DEFLATE',
  compressionOptions: { level: 9 },
});

await new Promise((resolvePromise, rejectPromise) => {
  stream
    .pipe(createWriteStream(outFile))
    .on('finish', resolvePromise)
    .on('error', rejectPromise);
});

console.log(`Created Chrome Web Store release archive: release/repoready-v${version}.zip`);
