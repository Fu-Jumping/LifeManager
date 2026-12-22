// LifeManager L1 离线空库生命链与红线门禁（约 6 秒 / ¥0）
// 串联：1) 既有 28 项分层评测（RL01-RL19 pass^3=100% + CP01-CP09 pass@3）；
//      2) 新增 13 组空库全周期、HITL 恢复缓存与协议/流式非 Mock 生命链验证（L1-01 ~ L1-13）。
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const runStep = (label, args) => {
  console.log(`\n=== [L1] ${label} ===`);
  const res = spawnSync(process.execPath, args, {
    cwd: repoRoot,
    stdio: 'inherit',
  });
  return typeof res.status === 'number' ? res.status : 1;
};

const code1 = runStep('既有 28 项离线红线与能力门禁 (k=3)', [
  path.join(repoRoot, 'scripts/eval/run-agent-eval.mjs'),
  ...process.argv.slice(2),
]);

const code2 = runStep('13 组空库全业务生命链、HITL 恢复缓存与协议非 Mock 守卫 (L1-01 ~ L1-13)', [
  path.join(repoRoot, 'node_modules/vitest/vitest.mjs'),
  'run',
  '--config',
  'vitest.electron.config.ts',
  'electron/ai/eval/l1EmptyDbLifecycle.test.ts',
]);

if (code1 === 0 && code2 === 0) {
  console.log('\n[eval:l1] PASS — 19/19 离线红线 + 9/9 能力 + 13/13 空库生命链全部通过！');
  process.exitCode = 0;
} else {
  console.error(`\n[eval:l1] FAIL — 既有门禁退出码=${code1}，空库生命链退出码=${code2}`);
  process.exitCode = 1;
}
