// LifeManager 动态 AI 扮演真人交互评测入口（npm run eval:persona）
// 用法：
//   node scripts/eval/run-eval-persona.mjs --dry-run
//   node scripts/eval/run-eval-persona.mjs --provider deepseek
//   node scripts/eval/run-eval-persona.mjs --provider deepseek --personas P1_EXAM_NEGOTIATOR,P3_FLIP_FLOP_EDITOR --max-turns 6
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
  console.log(`LifeManager 动态 AI 扮演真人交互评测（24 组真人人格 P1-P24 + 中途模拟手改插队 + 双版本报告）

用法：
  node scripts/eval/run-eval-persona.mjs [选项]

选项：
  --dry-run                零成本离线校验 24 组人格清单、数据档位与验收项（不调模型、无需密钥）
  --provider <preset>      模型渠道预设（默认 deepseek，从 .env.eval.local 读取密钥）
  --personas <P1,...>      仅运行指定人格编号（逗号分隔，如 P1_EXAM_NEGOTIATOR,P3_FLIP_FLOP_EDITOR）
  --max-turns <N>          覆盖单人格最大对话轮数（如 6）
  --agent-model <model>    覆盖 LifeManager 助手侧模型
  --sim-model <model>      覆盖模拟真人与独立评委侧模型
  --out-dir <path>         双版本报告输出目录（默认 artifacts/eval/persona-runs/latest/）
  -h, --help               显示本帮助
`);
};

if (hasFlag('help') || hasFlag('h')) {
  printHelp();
  process.exit(0);
}

const provider = getArg('provider', process.env.LM_PERSONA_EVAL_PROVIDER || 'deepseek').trim();
const personasArg = getArg('personas', process.env.LM_PERSONA_EVAL_IDS || '').trim();
const maxTurns = getArg('max-turns', process.env.LM_PERSONA_EVAL_MAX_TURNS || '').trim();
const agentModel = getArg('agent-model', process.env.LM_PERSONA_AGENT_MODEL || '').trim();
const simModel = getArg('sim-model', process.env.LM_PERSONA_SIM_MODEL || '').trim();
const outDir = getArg('out-dir', process.env.LM_PERSONA_EVAL_OUT_DIR || '').trim();
const dryRun = hasFlag('dry-run');

if (dryRun) {
  const personasUrl = pathToFileURL(
    path.join(repoRoot, 'electron/ai/eval/realUser/dynamicPersonas.ts'),
  ).href;
  const { DYNAMIC_PERSONAS, validateDynamicPersonaCatalog } = await import(personasUrl);

  const validation = validateDynamicPersonaCatalog(DYNAMIC_PERSONAS);
  if (!validation.ok) {
    console.error('[eval:persona --dry-run] 人格清单校验失败：');
    for (const err of validation.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  let selected = [...DYNAMIC_PERSONAS];
  if (personasArg) {
    const wanted = new Set(
      personasArg
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean),
    );
    selected = selected.filter((p) => wanted.has(p.id.toUpperCase()));
  }

  if (selected.length === 0) {
    console.error('[eval:persona --dry-run] 过滤条件未匹配到任何人格，请检查 --personas。');
    process.exit(1);
  }

  const parsedMax = Number.parseInt(maxTurns, 10);
  console.log(
    `[eval:persona --dry-run] 校验通过：共 ${DYNAMIC_PERSONAS.length} 组动态真人人格，本次匹配 ${selected.length} 组（¥0 成本）`,
  );
  console.log(
    `  数据档位：${Object.entries(validation.byDbTier).map(([k, v]) => `${k}=${v}`).join(' | ')}`,
  );

  for (const p of selected) {
    const turnsCap = Number.isFinite(parsedMax) && parsedMax >= 1 ? parsedMax : p.maxTurns;
    console.log(
      `\n- ${p.id}（${p.name}）| 数据=${p.dbTier} | 轮数=${p.minTurns}~${turnsCap} | 习惯=${p.habitTags.join(',')} | 中途钩子=${p.hasMidConversationHook ? '启用' : '无'}`,
    );
    console.log(`  开场白：${p.openingMessage}`);
    console.log(`  客观验收项（${p.objectiveCheckTitles.length} 条）：`);
    for (const checkTitle of p.objectiveCheckTitles) {
      console.log(`    · ${checkTitle}`);
    }
  }
  process.exit(0);
}

const vitestBin = path.join(repoRoot, 'node_modules/vitest/vitest.mjs');
const childEnv = {
  ...process.env,
  LM_PERSONA_EVAL_PROVIDER: provider,
  ...(personasArg ? { LM_PERSONA_EVAL_IDS: personasArg } : {}),
  ...(maxTurns ? { LM_PERSONA_EVAL_MAX_TURNS: maxTurns } : {}),
  ...(agentModel ? { LM_PERSONA_AGENT_MODEL: agentModel } : {}),
  ...(simModel ? { LM_PERSONA_SIM_MODEL: simModel } : {}),
  ...(outDir ? { LM_PERSONA_EVAL_OUT_DIR: path.resolve(repoRoot, outDir) } : {}),
};

console.log(
  `[eval:persona] 启动动态 AI 扮演真人评测：provider=${provider}${personasArg ? ` personas=${personasArg}` : ''}${maxTurns ? ` maxTurns=${maxTurns}` : ''}`,
);

const res = spawnSync(
  process.execPath,
  [
    vitestBin,
    'run',
    '--config',
    'vitest.eval-live.config.ts',
    'electron/ai/eval/realUser/dynamicPersona.runner.ts',
  ],
  {
    cwd: repoRoot,
    stdio: 'inherit',
    env: childEnv,
  },
);

process.exitCode = typeof res.status === 'number' ? res.status : 1;
