// LifeManager 28 组常驻真人多轮对抗评测入口（npm run eval:real）
// 用法：
//   node scripts/eval/run-eval-real.mjs --dry-run
//   node scripts/eval/run-eval-real.mjs --provider deepseek
//   node scripts/eval/run-eval-real.mjs --provider deepseek --ids S01,S09,S15,S22,S29,S34,S42,S47
//   node scripts/eval/run-eval-real.mjs --provider deepseek --category cat1_schedule_progress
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
  console.log(`LifeManager 真人多轮对抗评测（28 组精选剧本，覆盖 7 大类 + 双模型 + 三档隔离库）

用法：
  node scripts/eval/run-eval-real.mjs [选项]

选项：
  --dry-run              零成本离线校验 28 组剧本结构并分组列出（不调模型、无需密钥）
  --provider <preset>    模型渠道预设（默认 deepseek，从 .env.eval.local 读取密钥）
  --ids <S01,S09,...>    仅运行指定剧本编号（逗号分隔）
  --category <cat,...>   仅运行指定分类（如 cat1_schedule_progress）
  --concurrency <N>      并发数（1~6，默认 3）
  --out-dir <path>       报告输出目录（默认 artifacts/eval/real-user-runs/<timestamp>/）
  -h, --help             显示本帮助
`);
};

if (hasFlag('help') || hasFlag('h')) {
  printHelp();
  process.exit(0);
}

const provider = getArg('provider', process.env.LM_REAL_EVAL_PROVIDER || 'deepseek').trim();
const ids = getArg('ids', process.env.LM_REAL_EVAL_IDS || '').trim();
const category = getArg('category', process.env.LM_REAL_EVAL_CATEGORY || '').trim();
const concurrency = getArg('concurrency', process.env.LM_REAL_EVAL_CONCURRENCY || '').trim();
const outDir = getArg('out-dir', process.env.LM_REAL_EVAL_OUT_DIR || '').trim();
const dryRun = hasFlag('dry-run');

if (dryRun) {
  const scenariosUrl = pathToFileURL(
    path.join(repoRoot, 'electron/ai/eval/realUser/adversarialScenarios.ts'),
  ).href;
  const {
    ADVERSARIAL_CATEGORY_LABELS,
    FLAGSHIP_ADVERSARIAL_SCENARIOS,
    validateAdversarialScenarioCatalog,
  } = await import(scenariosUrl);

  const validation = validateAdversarialScenarioCatalog(FLAGSHIP_ADVERSARIAL_SCENARIOS);
  if (!validation.ok) {
    console.error('[eval:real --dry-run] 剧本清单校验失败：');
    for (const err of validation.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  let selected = [...FLAGSHIP_ADVERSARIAL_SCENARIOS];
  if (category) {
    const allowedCats = new Set(category.split(',').map((s) => s.trim()).filter(Boolean));
    selected = selected.filter((s) => allowedCats.has(s.category));
  }
  if (ids) {
    const wantedIds = new Set(ids.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean));
    selected = selected.filter((s) => wantedIds.has(s.id.toUpperCase()));
  }

  if (selected.length === 0) {
    console.error('[eval:real --dry-run] 过滤条件未匹配到任何剧本，请检查 --ids / --category。');
    process.exit(1);
  }

  const categories = [...new Set(selected.map((s) => s.category))];
  console.log(
    `[eval:real --dry-run] 校验通过：共 ${FLAGSHIP_ADVERSARIAL_SCENARIOS.length} 组常驻剧本，本次匹配 ${selected.length} 组（共 ${selected.reduce((n, s) => n + s.turns.length, 0)} 轮，¥0 成本）`,
  );
  console.log(
    `  模型分布：${Object.entries(validation.byModel).map(([k, v]) => `${k}=${v}`).join(' | ')}`,
  );
  console.log(
    `  数据档位：${Object.entries(validation.byDbTier).map(([k, v]) => `${k}=${v}`).join(' | ')}`,
  );

  for (const cat of categories) {
    const list = selected.filter((s) => s.category === cat);
    const label = ADVERSARIAL_CATEGORY_LABELS[cat] ?? cat;
    console.log(`\n[${cat}] ${label}（${list.length} 组）`);
    for (const s of list) {
      console.log(`  - ${s.id} | ${s.model.padEnd(17)} | ${s.dbTier.padEnd(8)} | ${s.turns.length} 轮 | ${s.title}`);
    }
  }
  process.exit(0);
}

const vitestBin = path.join(repoRoot, 'node_modules/vitest/vitest.mjs');
const childEnv = {
  ...process.env,
  LM_REAL_EVAL_PROVIDER: provider,
  ...(ids ? { LM_REAL_EVAL_IDS: ids } : {}),
  ...(category ? { LM_REAL_EVAL_CATEGORY: category } : {}),
  ...(concurrency ? { LM_REAL_EVAL_CONCURRENCY: concurrency } : {}),
  ...(outDir ? { LM_REAL_EVAL_OUT_DIR: path.resolve(repoRoot, outDir) } : {}),
};

console.log(
  `[eval:real] 启动真模型多轮对抗评测：provider=${provider}${ids ? ` ids=${ids}` : ''}${category ? ` category=${category}` : ''}`,
);

const res = spawnSync(
  process.execPath,
  [
    vitestBin,
    'run',
    '--config',
    'vitest.eval-live.config.ts',
    'electron/ai/eval/realUser/realUserAdversarial.runner.ts',
  ],
  {
    cwd: repoRoot,
    stdio: 'inherit',
    env: childEnv,
  },
);

process.exitCode = typeof res.status === 'number' ? res.status : 1;
