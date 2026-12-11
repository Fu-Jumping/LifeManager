import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const argv = process.argv.slice(2);
const getArg = (name) => {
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
  return null;
};
const outFileArg = getArg('out');

const formatPercent = (ratio) => `${(Number(ratio || 0) * 100).toFixed(1)}%`;

const padCell = (text, width) => {
  const str = String(text);
  return str.length >= width ? str : `${str}${' '.repeat(width - str.length)}`;
};

const printScorecardTable = (scorecard) => {
  const k = scorecard.k ?? 3;
  console.log('');
  console.log('=== LifeManager AI Agent 分层评测报告 (pass@k / pass^k) ===');
  console.log(`锚定日期: ${scorecard.anchorDate ?? '2026-12-11'}`);
  console.log(`生成时间: ${scorecard.generatedAt}`);
  console.log(
    `回归红线: ${scorecard.redlinePassedPowKCount}/${scorecard.redlineCases} 通过 pass^${k}=100% | 红线门禁: ${scorecard.allRedlinesPassed ? 'PASS' : 'FAIL'}`,
  );
  console.log(
    `能力评估: ${scorecard.capabilityCases} 项 | 平均 pass@${k}: ${formatPercent(scorecard.capabilityMeanPassAtK)}`,
  );
  console.log('');

  const header = [
    padCell('ID', 6),
    padCell('Category', 20),
    padCell('Trials', 8),
    padCell(`pass@${k}`, 9),
    padCell(`pass^${k}`, 9),
    padCell('Gate', 6),
    'Title',
  ].join(' | ');
  const separator = '-'.repeat(header.length + 12);

  console.log(header);
  console.log(separator);

  for (const item of scorecard.cases ?? []) {
    const isRedline = item.category === 'regression_redline';
    const gatePass = isRedline ? item.passPowK === 1 : item.passAtK === 1;
    const row = [
      padCell(item.id, 6),
      padCell(item.category, 20),
      padCell(`${item.passedCount}/${item.trials}`, 8),
      padCell(formatPercent(item.passAtK), 9),
      padCell(formatPercent(item.passPowK), 9),
      padCell(gatePass ? 'PASS' : 'FAIL', 6),
      item.title,
    ].join(' | ');
    console.log(row);
  }

  console.log('');

  const failures = (scorecard.cases ?? []).flatMap((item) =>
    (item.trialResults ?? [])
      .filter((t) => !t.passed)
      .map((t) => `- ${item.id} [trial ${t.trialIndex}]: ${(t.reasons ?? []).join('；')}`),
  );
  if (failures.length > 0) {
    console.log('失败详情:');
    for (const line of failures) {
      console.log(line);
    }
    console.log('');
  }
};

const tempDir = mkdtempSync(path.join(tmpdir(), 'lm-agent-eval-'));
const summaryFile = path.join(tempDir, 'scorecard.json');
let exitCode = 1;

try {
  const result = spawnSync(
    process.execPath,
    [
      path.join(repoRoot, 'node_modules/vitest/vitest.mjs'),
      'run',
      '--config',
      'vitest.electron.config.ts',
      'electron/ai/eval/agentEvalRunner.test.ts',
    ],
    {
      cwd: repoRoot,
      env: {
        ...process.env,
        AGENT_EVAL_SUMMARY_FILE: summaryFile,
      },
      stdio: 'inherit',
    },
  );

  if (result.error) {
    console.error('[run-agent-eval] 启动 Vitest 失败:', result.error.message);
    exitCode = 1;
  } else {
    exitCode = typeof result.status === 'number' ? result.status : 1;
  }

  if (existsSync(summaryFile)) {
    const rawSummary = readFileSync(summaryFile, 'utf8');
    const scorecard = JSON.parse(rawSummary);
    printScorecardTable(scorecard);
    if (outFileArg) {
      const resolvedOut = path.isAbsolute(outFileArg)
        ? outFileArg
        : path.resolve(repoRoot, outFileArg);
      mkdirSync(path.dirname(resolvedOut), { recursive: true });
      writeFileSync(resolvedOut, `${JSON.stringify(scorecard, null, 2)}\n`, 'utf8');
      console.log(`评分卡 JSON 已写入: ${resolvedOut}`);
    }
  } else {
    console.warn('[run-agent-eval] 未生成评分卡摘要 JSON 文件。');
  }
} finally {
  try {
    rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // Ignore transient Windows lock on temp cleanup.
  }
}

process.exit(exitCode);
