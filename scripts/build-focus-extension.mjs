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
  if (typeof manifest.name !== 'string' || !manifest.name.trim()) {
    throw new Error('Manifest missing valid non-empty name');
  }
  if (typeof manifest.version !== 'string' || !manifest.version.trim()) {
    throw new Error('Manifest missing valid non-empty version');
  }

  const requiredSet = new Set(REQUIRED_FILES);
  const manifestReferencedFiles = [];
  if (typeof manifest.background?.service_worker === 'string' && manifest.background.service_worker.trim()) {
    manifestReferencedFiles.push(manifest.background.service_worker.trim());
  } else {
    throw new Error('Manifest missing background.service_worker');
  }
  if (typeof manifest.action?.default_popup === 'string' && manifest.action.default_popup.trim()) {
    manifestReferencedFiles.push(manifest.action.default_popup.trim());
  }
  const collectIconValues = (iconSpec) => {
    if (typeof iconSpec === 'string' && iconSpec.trim()) {
      manifestReferencedFiles.push(iconSpec.trim());
    } else if (iconSpec && typeof iconSpec === 'object') {
      for (const val of Object.values(iconSpec)) {
        if (typeof val === 'string' && val.trim()) {
          manifestReferencedFiles.push(val.trim());
        }
      }
    }
  };
  collectIconValues(manifest.icons);
  collectIconValues(manifest.action?.default_icon);
  if (Array.isArray(manifest.web_accessible_resources)) {
    for (const entry of manifest.web_accessible_resources) {
      if (Array.isArray(entry?.resources)) {
        for (const resFile of entry.resources) {
          if (typeof resFile === 'string' && resFile.trim()) {
            manifestReferencedFiles.push(resFile.trim());
          }
        }
      }
    }
  }
  for (const refFile of manifestReferencedFiles) {
    if (!requiredSet.has(refFile)) {
      throw new Error(`Manifest references file not listed in REQUIRED_FILES: ${refFile}`);
    }
  }

  for (const relFile of REQUIRED_FILES) {
    const full = path.join(sourceDir, relFile);
    let stat;
    try {
      stat = fs.statSync(full);
    } catch {
      throw new Error(`Missing required extension file: ${relFile}`);
    }
    if (!stat.isFile()) {
      throw new Error(`Required extension entry is not a regular file: ${relFile}`);
    }
  }

  const parentDir = path.dirname(targetDir);
  fs.mkdirSync(parentDir, { recursive: true });
  const stagingDir = path.join(parentDir, `.focus-guard-chromium-staging-${process.pid}-${Date.now()}`);
  try {
    fs.mkdirSync(stagingDir, { recursive: true });
    for (const relFile of REQUIRED_FILES) {
      const dest = path.join(stagingDir, relFile);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(sourceDir, relFile), dest);
    }
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.renameSync(stagingDir, targetDir);
  } catch (error) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    throw error;
  }

  console.log(`[build:extension] Built Chromium MV3 extension -> ${targetDir} (${REQUIRED_FILES.length} files)`);
};

main();
