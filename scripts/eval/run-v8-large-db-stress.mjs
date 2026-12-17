import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveLiveEvalConfig } from './eval-env-loader.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const hashFileIfExists = (filePath) => {
  if (!existsSync(filePath)) return null;
  return createHash('md5').update(readFileSync(filePath)).digest('hex');
};

const realAppDir = process.env.APPDATA
  ? path.join(process.env.APPDATA, 'lifemanager')
  : null;
const realFilesToGuard = realAppDir
  ? ['lifemanager.db', 'db.json', 'config.json'].map((f) => path.join(realAppDir, f))
  : [];
const realHashesBefore = Object.fromEntries(
  realFilesToGuard.map((filePath) => [filePath, hashFileIfExists(filePath)]),
);

const outPath = path.join(repoRoot, 'artifacts', 'eval', 'v8-large-db-stress-20261217.json');
const config = resolveLiveEvalConfig({ repoRoot });
if (!config.hasApiKey) {
  console.error('[v8-large-db] 未检测到测试 API 密钥（LM_EVAL_API_KEY / .env.eval.local）。');
  process.exit(1);
}

console.log(
  `[v8-large-db] 启动一年大库高负载专项评测（LD-01~LD-08） | 模型 ${config.providerPreset}/${config.model}`,
);

const vitestBin = path.join(repoRoot, 'node_modules', 'vitest', 'vitest.mjs');
const child = spawnSync(
  process.execPath,
  [vitestBin, 'run', '--config', 'vitest.eval-live.config.ts', 'electron/ai/eval/v8LargeDbStress.runner.ts'],
  {
    cwd: repoRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      V8_LARGE_DB_EVAL: '1',
      V8_LARGE_DB_OUT: outPath,
      V8_MAX_REQUESTS: '35',
      V8_MAX_COST_RMB: '4.0',
      EVAL_LIVE_API_KEY: config.apiKey,
      EVAL_LIVE_BASE_URL: config.baseUrl,
      EVAL_LIVE_MODEL: config.model,
      EVAL_LIVE_PROVIDER: config.providerPreset,
    },
  },
);

const realHashesAfter = Object.fromEntries(
  realFilesToGuard.map((filePath) => [filePath, hashFileIfExists(filePath)]),
);
const realDataUntouched = realFilesToGuard.every(
  (filePath) => realHashesBefore[filePath] === realHashesAfter[filePath],
);

if (child.status !== 0) {
  console.error(`[v8-large-db] 运行异常退出，exitCode=${child.status} | 真实数据零改动=${realDataUntouched}`);
  process.exit(child.status ?? 1);
}

if (existsSync(outPath)) {
  const report = JSON.parse(readFileSync(outPath, 'utf8'));
  console.log('\n[v8-large-db] 评测结果汇总：');
  console.log(
    `- 通过: ${report.passedCount}/${report.totalCount} | 请求=${report.requestsUsed} | 估算花费=¥${report.estimatedCostRmb} | 真实数据零改动=${realDataUntouched}`,
  );
  for (const item of report.outcomes) {
    console.log(`  [${item.passed ? 'PASS' : 'DEFECT'}] ${item.id} (${item.latencyMs}ms): ${item.summary}`);
  }
}
