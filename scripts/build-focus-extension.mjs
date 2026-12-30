import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

const sourceDir = path.join(repoRoot, 'extensions', 'focus-guard-chromium');
const targetDir = path.join(repoRoot, 'dist-extension', 'focus-guard-chromium');

const REQUIRED_FILES = [
  'manifest.json',
  'background.js',
  'ruleBuilder.js',
  'blocked.html',
  'blocked.css',
  'blocked.js',
  'popup.html',
  'popup.css',
  'popup.js',
  'icons/icon-16.png',
  'icons/icon-32.png',
  'icons/icon-48.png',
  'icons/icon-128.png',
];

const main = () => {
  if (!fs.existsSync(sourceDir)) {
    throw new Error(`Extension source directory not found: ${sourceDir}`);
  }

  const manifestPath = path.join(sourceDir, 'manifest.json');
  const manifestRaw = fs.readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(manifestRaw);
  if (manifest.manifest_version !== 3) {
    throw new Error(`Expected MV3 manifest_version=3, got ${manifest.manifest_version}`);
  }

  for (const relFile of REQUIRED_FILES) {
    const full = path.join(sourceDir, relFile);
    if (!fs.existsSync(full)) {
      throw new Error(`Missing required extension file: ${relFile}`);
    }
  }

  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });

  for (const relFile of REQUIRED_FILES) {
    const dest = path.join(targetDir, relFile);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(sourceDir, relFile), dest);
  }

  console.log(`[build:extension] Built Chromium MV3 extension -> ${targetDir} (${REQUIRED_FILES.length} files)`);
};

main();
