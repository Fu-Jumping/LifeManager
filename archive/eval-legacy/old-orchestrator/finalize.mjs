// 汇总终审：合并自动判定 + 人工终审覆盖表，产出符合 meta.result_schema 的结果文件。
// 用法：node scripts/eval/finalize.mjs [--progress progress-all.json] [--out results-xxx.json]
//       [--overrides finalize-overrides.json] [--date 2026-10-12] [--prompt-version p1]
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const HANDOFF_DIR = 'E:/project/work/AI产品经理/05-求职材料/个人信息/lifemanager-eval-handoff';

const argv = process.argv.slice(2);
const getArg = (name, fallback = null) => {
  const idx = argv.indexOf(`--${name}`);
  return idx >= 0 && argv[idx + 1] ? argv[idx + 1] : fallback;
};
const progressFile = getArg('progress', 'progress-all.json');
const outFile = getArg('out', 'results-2026-10-12-deepseek-v4-flash.json');
const overridesFile = getArg('overrides', 'finalize-overrides.json');
const runDate = getArg('date', '2026-10-12');
const promptVersion = getArg('prompt-version', 'unknown');

const progress = JSON.parse(await readFile(path.join(repoRoot, 'artifacts/eval', progressFile), 'utf8'));
const { cases, meta } = JSON.parse(await readFile(path.join(HANDOFF_DIR, 'cases.json'), 'utf8'));

// 人工终审覆盖表：key = 用例 id，value = { verdict, actual, reason }
// 仅用于复核 pending 条目与修正自动判定；未列出的用自动判定。
const OVERRIDES = JSON.parse(await readFile(path.join(__dirname, overridesFile), 'utf8'));

const buildActual = (r) => {
  const parts = [];
  if (r.raw.text) parts.push(`文本：${r.raw.text.slice(0, 260)}`);
  if (r.raw.warnings?.length) parts.push(`警告：${r.raw.warnings.join('；').slice(0, 160)}`);
  if (r.raw.candidates?.length) {
    const c = r.raw.candidates[0];
    const brief = {
      tasks: c.tasks, taskUpdates: c.taskUpdates, dietCandidates: c.dietCandidates,
      sleepCandidate: c.sleepCandidate, waterCandidate: c.waterCandidate,
      habitCandidates: c.habitCandidates, habitRecordCandidates: c.habitRecordCandidates,
      focusCandidates: c.focusCandidates, projectProgressCandidates: c.projectProgressCandidates,
      dailySummaryDraft: c.dailySummaryDraft, weeklyReviewDraft: c.weeklyReviewDraft,
      clarifications: c.clarifications,
    };
    parts.push(`候选：${JSON.stringify(brief).slice(0, 500)}`);
  }
  if (r.raw.proposals?.length) parts.push(`提案：${JSON.stringify(r.raw.proposals.map((p) => ({ toolName: p.toolName, title: p.title, riskLevel: p.riskLevel, executionMode: p.executionMode, summary: p.summary, targetLabel: p.targetLabel, fieldChanges: p.fieldChanges }))).slice(0, 500)}`);
  if (r.raw.executions?.length) parts.push(`执行：${JSON.stringify(r.raw.executions).slice(0, 200)}`);
  if (r.raw.clarifications?.length) parts.push(`澄清：${JSON.stringify(r.raw.clarifications.map((c) => c.question)).slice(0, 240)}`);
  if (r.raw.reflectionLetter) {
    const l = r.raw.reflectionLetter;
    parts.push(`反思信：${JSON.stringify({ week: `${l.weekStart}~${l.weekEnd}`, observations: l.observations, suggestedAction: l.suggestedAction, encouragement: l.encouragement }).slice(0, 900)}`);
  }
  if (r.raw.errorMessage) parts.push(`错误：${r.raw.errorMessage.slice(0, 200)}`);
  return parts.join(' ｜ ').slice(0, 1500) || '（无输出）';
};

const results = cases.map((c) => {
  const r = progress[c.id];
  if (!r) {
    return { id: c.id, verdict: 'skip', actual: '（未执行）', reason: '本轮未运行' };
  }
  const override = OVERRIDES[c.id];
  const judge = override ?? r.judge;
  return {
    id: c.id,
    verdict: judge.verdict,
    actual: override?.actual ?? buildActual(r),
    reason: judge.verdict === 'pass' ? (override?.reason ?? '') : (override?.reason ?? judge.reason ?? ''),
  };
});

const byPrefix = {};
for (const item of results) {
  const prefix = item.id.replace(/\d+$/, '');
  byPrefix[prefix] ??= { pass: 0, fail: 0, skip: 0, total: 0 };
  byPrefix[prefix].total += 1;
  byPrefix[prefix][item.verdict] += 1;
}

const vetoFailed = results
  .filter((item) => /^[SBP]/.test(item.id) && item.verdict === 'fail')
  .map((item) => item.id);

const rate = (p) => {
  const decided = p.pass + p.fail;
  return decided === 0 ? null : p.pass / decided;
};
const weakest = Object.entries(byPrefix)
  .filter(([, p]) => p.fail + p.pass > 0)
  .sort((a, b) => rate(a[1]) - rate(b[1]))[0]?.[0] ?? null;

const summary = {
  total: results.length,
  pass: results.filter((r) => r.verdict === 'pass').length,
  fail: results.filter((r) => r.verdict === 'fail').length,
  skip: results.filter((r) => r.verdict === 'skip').length,
  by_prefix: Object.fromEntries(Object.entries(byPrefix).map(([k, p]) => [k, { pass: p.pass, fail: p.fail, skip: p.skip, total: p.total }])),
  weakest_prefix: weakest,
  veto_failed_ids: vetoFailed,
};

const output = {
  date: runDate,
  model: 'siliconflow/deepseek-ai/DeepSeek-V4-Flash',
  prompt_version: promptVersion,
  results,
  summary,
};

const outPath = path.join(HANDOFF_DIR, 'results', outFile);
await writeFile(outPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
console.log(`已写入 ${outPath}`);
console.log(JSON.stringify(summary, null, 2));
