import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const entryPoint = path.resolve(rootDir, 'electron', 'external', 'lmCli.ts');
const outDir = path.resolve(rootDir, 'dist-cli');
const outFile = path.resolve(outDir, 'lm-cli.mjs');

// 输出到独立目录 dist-cli/，避免与 dist-electron/ 混放触发 electron-builder asarUnpack 父目录传播 bug。
fs.mkdirSync(outDir, { recursive: true });

await esbuild.build({
  entryPoints: [entryPoint],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  sourcemap: false,
  external: ['better-sqlite3', 'electron'],
  logLevel: 'info',
});
