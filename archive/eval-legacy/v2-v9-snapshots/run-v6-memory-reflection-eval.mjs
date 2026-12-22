import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveLiveEvalConfig } from './eval-env-loader.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const outPath = path.join(repoRoot, 'artifacts', 'eval', 'v6-memory-reflection-20261216.json');
const config = resolveLiveEvalConfig({ cwd: repoRoot });

console.log(
  `[v6-memory-reflection] 启动离线记忆整合(8场景) + 结构化反思信真模型(4场景)专项评测 | 模型 ${config.providerPreset}/${config.model}`,
);

const vitestBin = path.join(repoRoot, 'node_modules', 'vitest', 'vitest.mjs');
const child = spawnSync(
  process.execPath,
  [vitestBin, 'run', '--config', 'vitest.eval-live.config.ts', 'electron/ai/eval/v6MemoryReflection.runner.ts'],
  {
    cwd: repoRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      V6_MEMORY_REFLECTION_EVAL: '1',
      V6_MEMORY_REFLECTION_OUT: outPath,
      EVAL_LIVE_API_KEY: config.apiKey,
      EVAL_LIVE_BASE_URL: config.baseUrl,
      EVAL_LIVE_MODEL: config.model,
      EVAL_LIVE_PROVIDER: config.providerPreset,
    },
  },
);

if (child.status !== 0) {
  console.error(`[v6-memory-reflection] 运行异常退出，exitCode=${child.status}`);
  process.exit(child.status ?? 1);
}

if (existsSync(outPath)) {
  const report = JSON.parse(readFileSync(outPath, 'utf8'));
  console.log('\n[v6-memory-reflection] 评测结果汇总：');
  console.log(
    `- 离线记忆整合: ${report.summary.memoryPassed}/${report.summary.memoryTotal} 通过 | 反思信真模型: ${report.summary.reflectionPassed}/${report.summary.reflectionTotal} 通过 | 估算花费 ¥${report.estimatedCostRmb}`,
  );
  for (const item of report.outcomes) {
    console.log(`  [${item.passed ? 'PASS' : 'DEFECT'}] ${item.id} (${item.title}): ${item.summary}`);
  }
}
