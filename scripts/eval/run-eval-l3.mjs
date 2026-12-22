// LifeManager L3 精选 14 组多轮真人剧本评测（4 红线 + 10 能力，流式 + 原生调用硬门禁）
// 用法：
//   npm run eval:l3                         （真流式直连主力模型，默认 --mode direct --stream）
//   npm run eval:l3 -- --mode dry-run       （零成本离线校验判分器与报告生成）
//   npm run eval:l3 -- --ids L3-CP01,L3-CP05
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
  path.join(repoRoot, 'docs/testing/eval-l3-user-journeys.json'),
  ...(hasArg('mode') ? [] : ['--mode', 'direct']),
  ...(hasArg('stream') || hasArg('no-stream') ? [] : ['--stream']),
  ...(hasArg('tag') ? [] : ['--tag', 'l3-user-journeys']),
  ...(hasArg('report-mode') ? [] : ['--report-mode', 'full']),
  ...(hasArg('max-requests') ? [] : ['--max-requests', '120']),
  ...(hasArg('max-cost-rmb') ? [] : ['--max-cost-rmb', '6.0']),
  ...userArgs,
];

const res = spawnSync(process.execPath, forwarded, {
  cwd: repoRoot,
  stdio: 'inherit',
});
process.exitCode = typeof res.status === 'number' ? res.status : 1;
