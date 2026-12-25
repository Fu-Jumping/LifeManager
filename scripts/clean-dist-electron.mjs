import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);

if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: node scripts/clean-dist-electron.mjs');
  console.log('Removes stale build artifacts from dist-electron/ before packaging.');
  process.exit(0);
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distElectronDir = path.resolve(rootDir, 'dist-electron');
const distCliDir = path.resolve(rootDir, 'dist-cli');

fs.rmSync(distElectronDir, { recursive: true, force: true });
fs.rmSync(distCliDir, { recursive: true, force: true });
