#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const bundlePath = path.resolve(__dirname, '..', 'dist-electron', 'lm-cli.mjs');

if (!fs.existsSync(bundlePath)) {
  process.stderr.write(
    [
      `未找到纯 Node CLI 编译产物：${bundlePath}`,
      '请先执行以下命令生成 CLI 产物：',
      '  npm run build:cli',
      '或：',
      '  node scripts/build-cli.mjs',
      '',
    ].join('\n'),
  );
  process.exitCode = 1;
} else {
  const cliModule = await import(pathToFileURL(bundlePath).href);
  if (typeof cliModule.runCli !== 'function') {
    process.stderr.write(`无效的 CLI 入口模块：${bundlePath} 缺少 runCli 导出\n`);
    process.exitCode = 1;
  } else {
    const code = await cliModule.runCli(process.argv.slice(2));
    process.exitCode = typeof code === 'number' ? code : 0;
  }
}
