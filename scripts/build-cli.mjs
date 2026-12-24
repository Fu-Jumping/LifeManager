import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const entryPoint = path.resolve(rootDir, 'electron', 'external', 'lmCli.ts');
const outDir = path.resolve(rootDir, 'dist-electron');
const outFile = path.resolve(outDir, 'lm-cli.mjs');

// 严禁清空 dist-electron/ 下其他主进程/预加载构建产物，只确保目录存在并覆盖 lm-cli.mjs。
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
