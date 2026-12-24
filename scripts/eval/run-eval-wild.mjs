// LifeManager 无脚本野生盲测入口（npm run eval:wild）
// 用法：
//   node scripts/eval/run-eval-wild.mjs --dry-run
//   node scripts/eval/run-eval-wild.mjs --provider deepseek
//   node scripts/eval/run-eval-wild.mjs --provider deepseek --cases W01,W02 --out-dir artifacts/eval/wild-runs/v1-refactor
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const argv = process.argv.slice(2);
const hasFlag = (name) => argv.includes(`--${name}`) || argv.includes(`-${name}`);
const getArg = (name, fallback = '') => {
  const eqPrefix = `--${name}=`;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === `--${name}` && argv[i + 1] && !argv[i + 1].startsWith('--')) {
      return argv[i + 1];
    }
    if (token.startsWith(eqPrefix)) {
      return token.slice(eqPrefix.length);
    }
  }
  return fallback;
};

const printHelp = () => {
  console.log(`LifeManager 无脚本野生盲测评测（18 组高真实度野生场景 W01-W18 + 独立裁判 + 双版本报告）

用法：
  node scripts/eval/run-eval-wild.mjs [选项]

选项：
  --dry-run                零成本离线校验 18 组野生场景清单、数据档位与客观验收项（不调模型、无需密钥）
  --provider <preset>      模型渠道预设（默认 deepseek，从 .env.eval.local 读取密钥）
  --cases <W01,...>        仅运行指定场景（逗号分隔，支持短编号如 W01,W02 或完整编号）
  --agent-model <model>    覆盖 LifeManager 助手侧模型
  --judge-model <model>    覆盖独立评委侧模型
  --out-dir <path>         报告输出目录（默认 artifacts/eval/wild-runs/latest/）
  -h, --help               显示本帮助
`);
};

if (hasFlag('help') || hasFlag('h')) {
  printHelp();
  process.exit(0);
}

const provider = getArg('provider', process.env.LM_WILD_EVAL_PROVIDER || 'deepseek').trim();
const casesArg = getArg('cases', process.env.LM_WILD_EVAL_CASES || '').trim();
const agentModel = getArg('agent-model', process.env.LM_WILD_AGENT_MODEL || '').trim();
const judgeModel = getArg('judge-model', process.env.LM_WILD_JUDGE_MODEL || '').trim();
const outDir = getArg('out-dir', process.env.LM_WILD_EVAL_OUT_DIR || '').trim();
const dryRun = hasFlag('dry-run');

if (dryRun) {
  const casesUrl = pathToFileURL(
    path.join(repoRoot, 'electron/ai/eval/realUser/wildBlindCases.ts'),
  ).href;
  const { WILD_BLIND_CASES, selectWildBlindCases, validateWildBlindCatalog, WILD_ANCHOR_DATE } =
    await import(casesUrl);

  const validation = validateWildBlindCatalog(WILD_BLIND_CASES);
  if (!validation.ok) {
    console.error('[eval:wild --dry-run] 野生盲测清单校验失败：');
    for (const err of validation.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const selected = selectWildBlindCases(WILD_BLIND_CASES, casesArg);
  if (selected.length === 0) {
    console.error('[eval:wild --dry-run] 过滤条件未匹配到任何场景，请检查 --cases 参数。');
    process.exit(1);
  }

  console.log(
    `[eval:wild --dry-run] 校验通过：共 ${WILD_BLIND_CASES.length} 组野生盲测场景（基准日 ${WILD_ANCHOR_DATE}），本次匹配 ${selected.length} 组，共 ${validation.totalTurns} 轮（¥0 成本）`,
  );
  console.log(
    `  数据档位：${Object.entries(validation.byDbTier)
      .map(([k, v]) => `${k}=${v}`)
      .join(' | ')}`,
  );
  console.log(
    `  默认模型：${Object.entries(validation.byModel)
      .map(([k, v]) => `${k}=${v}`)
      .join(' | ')}`,
  );

  for (const c of selected) {
    console.log(
      `\n- ${c.shortCode} ${c.id}（${c.name}）| 数据=${c.dbTier} | 模型=${c.model} | 轮数=${c.turns.length} | 分类=${c.categoryLabel}`,
    );
    if (c.incidentOrigin) {
      console.log(`  来源：${c.incidentOrigin}`);
    }
    const firstMsgPreview = c.turns[0].userMessage.replace(/\s+/g, ' ').slice(0, 90);
    console.log(`  首轮输入：${firstMsgPreview}${c.turns[0].userMessage.length > 90 ? '...' : ''}`);
    console.log(`  客观验收项（${c.objectiveCheckTitles.length} 条）：`);
    for (const checkTitle of c.objectiveCheckTitles) {
      console.log(`    · ${checkTitle}`);
    }
  }
  process.exit(0);
}

const vitestBin = path.join(repoRoot, 'node_modules/vitest/vitest.mjs');
const childEnv = {
  ...process.env,
  LM_WILD_EVAL_PROVIDER: provider,
  ...(casesArg ? { LM_WILD_EVAL_CASES: casesArg } : {}),
  ...(agentModel ? { LM_WILD_AGENT_MODEL: agentModel } : {}),
  ...(judgeModel ? { LM_WILD_JUDGE_MODEL: judgeModel } : {}),
  ...(outDir ? { LM_WILD_EVAL_OUT_DIR: path.resolve(repoRoot, outDir) } : {}),
};

console.log(
  `[eval:wild] 启动无脚本野生盲测：provider=${provider}${casesArg ? ` cases=${casesArg}` : ''}${outDir ? ` outDir=${outDir}` : ''}`,
);

const res = spawnSync(
  process.execPath,
  [
    vitestBin,
    'run',
    '--config',
    'vitest.eval-live.config.ts',
    'electron/ai/eval/realUser/wildBlind.runner.ts',
  ],
  {
    cwd: repoRoot,
    stdio: 'inherit',
    env: childEnv,
  },
);

process.exitCode = typeof res.status === 'number' ? res.status : 1;
