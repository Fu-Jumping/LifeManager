// LifeManager L2 主力渠道硬探针（6 支流式 + 原生工具调用零容忍探针）
// 用法：
//   npm run eval:l2                         （真流式直连主力模型，默认 --mode direct --stream）
//   npm run eval:l2 -- --mode dry-run       （零成本离线校验判分器与报告生成）
//   npm run eval:l2 -- --provider deepseek --model deepseek-chat --reasoning-effort medium
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const userArgs = process.argv.slice(2);
const hasArg = (name) => userArgs.some((a) => a === `--${name}` || a.startsWith(`--${name}=`));

const forwarded = [
  path.join(repoRoot, 'scripts/eval/run-agent-live-eval.mjs'),
  '--cases',
  path.join(repoRoot, 'docs/testing/eval-l2-channel-probes.json'),
  ...(hasArg('mode') ? [] : ['--mode', 'direct']),
  ...(hasArg('stream') || hasArg('no-stream') ? [] : ['--stream']),
  ...(hasArg('tag') ? [] : ['--tag', 'l2-channel-probes']),
  ...(hasArg('report-mode') ? [] : ['--report-mode', 'full']),
  ...(hasArg('max-requests') ? [] : ['--max-requests', '45']),
  ...(hasArg('max-cost-rmb') ? [] : ['--max-cost-rmb', '2.0']),
  ...userArgs,
];

const res = spawnSync(process.execPath, forwarded, {
  cwd: repoRoot,
  stdio: 'inherit',
});
process.exitCode = typeof res.status === 'number' ? res.status : 1;
