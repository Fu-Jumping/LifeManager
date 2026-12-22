// LifeManager L1 离线空库生命链、守卫轰炸与 HITL/撤销/安全压测红线门禁（约 20 秒 / ¥0）
// 串联：1) 既有 28 项分层评测（RL01-RL19 pass^3=100% + CP01-CP09 pass@3）；
//      2) 13 组空库全周期、HITL 恢复缓存与协议/流式非 Mock 生命链验证（L1-01 ~ L1-13）；
//      3) 离线口语守卫、15 套技能分级、提示词防膨胀、流式标签清洗与术语防泄露回归测试（guardAndSkillFuzz）；
//      4) HITL 审批全状态机、50+ 全工具可逆撤销、中断恢复、1 年大库脏数据与隐私租约红线压测（hitlUndoAndSecurityStress）。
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

const code1 = runStep('1/4 既有 28 项离线红线与能力门禁 (k=3)', [
  path.join(repoRoot, 'scripts/eval/run-agent-eval.mjs'),
  ...process.argv.slice(2),
]);

const code2 = runStep('2/4 13 组空库全业务生命链、HITL 恢复缓存与协议非 Mock 守卫 (L1-01 ~ L1-13)', [
  path.join(repoRoot, 'node_modules/vitest/vitest.mjs'),
  'run',
  '--config',
  'vitest.electron.config.ts',
  'electron/ai/eval/l1EmptyDbLifecycle.test.ts',
]);

const code3 = runStep('3/4 离线守卫轰炸、15 套技能分级、提示词防膨胀与术语防泄露回归 (guardAndSkillFuzz)', [
  path.join(repoRoot, 'node_modules/vitest/vitest.mjs'),
  'run',
  '--config',
  'vitest.electron.config.ts',
  'electron/ai/eval/guardAndSkillFuzz.test.ts',
]);

const code4 = runStep('4/4 HITL 审批状态机、50+ 全工具撤销、恢复、大库脏数据与隐私租约压测 (hitlUndoAndSecurityStress)', [
  path.join(repoRoot, 'node_modules/vitest/vitest.mjs'),
  'run',
  '--config',
  'vitest.electron.config.ts',
  'electron/ai/eval/hitlUndoAndSecurityStress.test.ts',
]);

if (code1 === 0 && code2 === 0 && code3 === 0 && code4 === 0) {
  console.log('\n[eval:l1] PASS — 19/19 离线红线 + 9/9 能力 + 13/13 空库生命链 + 守卫/技能轰炸 + HITL/撤销/安全压测全部通过！');
  process.exitCode = 0;
} else {
  console.error(
    `\n[eval:l1] FAIL — 既有门禁=${code1}，空库生命链=${code2}，守卫/技能轰炸=${code3}，HITL/撤销/安全压测=${code4}`,
  );
  process.exitCode = 1;
}
