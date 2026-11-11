// LifeManager AI 助手说法覆盖面探索驱动（临时评测脚本，不属于应用功能代码）。
// 真实链路：真实 Electron（dev + CDP）渲染进程动态加载 aiChatOrchestrator（含意图路由/本地规则），
// 经真实 IPC 调用主进程 provider（siliconflow / DeepSeek-V4-Flash）。种子 DBData 直传入参隔离数据。
// 只捕获原始 summarize 结果，不判分（判读由主对话按 cases.json 的 expect/watch 人工进行）。
// 用法：node scripts/eval/run-explore-date-analog.mjs --ids E01,E02 --tag batch1 [--cdp http://127.0.0.1:9334]
// 输出：artifacts/exploratory-date-analog/raw-results.json（不传 tag）或 raw-results-<tag>.json。
// 输出文件已存在时读取合并（同 id 覆盖、其余保留）；已存在的非报错条目默认跳过，加 --rerun 强制重跑。
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const OUT_DIR = path.join(repoRoot, 'artifacts/exploratory-date-analog');

const args = process.argv.slice(2);
const getArg = (name, fallback = null) => {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 ? args[idx + 1] : fallback;
};
const hasFlag = (name) => args.includes(`--${name}`);
const idsArg = getArg('ids', '');
const tag = getArg('tag', null);
const cdpUrl = getArg('cdp', 'http://127.0.0.1:9334');
const rerun = hasFlag('rerun');

const ACTIVE_DATE = '2026-10-12';
const MODEL_ID = 'deepseek-ai/DeepSeek-V4-Flash';
const PROVIDER = {
  providerPreset: 'siliconflow',
  baseUrl: 'https://api.siliconflow.cn/v1',
  model: MODEL_ID,
  enableStreaming: false,
};

const { buildSeedDb } = await import(pathToFileURL(path.join(__dirname, 'eval-seed.mjs')).href);

const casesFile = path.join(OUT_DIR, 'cases.json');
const { cases } = JSON.parse(await readFile(casesFile, 'utf8'));
console.log(`用例文件：${casesFile}（共 ${cases.length} 条）`);

const selectedIds = idsArg ? idsArg.split(',').map((s) => s.trim()).filter(Boolean) : null;
const selectedCases = selectedIds
  ? cases.filter((c) => selectedIds.includes(c.id))
  : cases;
if (selectedCases.length === 0) {
  console.error('没有匹配的用例：--ids=' + idsArg);
  process.exit(1);
}

await mkdir(OUT_DIR, { recursive: true });
const outFile = tag
  ? path.join(OUT_DIR, `raw-results-${tag}.json`)
  : path.join(OUT_DIR, 'raw-results.json');

// 已有输出文件 → 读取合并（同 id 覆盖、其余保留），支持断点续跑。
const existingById = new Map();
let existingResults = [];
try {
  const existing = JSON.parse(await readFile(outFile, 'utf8'));
  existingResults = Array.isArray(existing.results) ? existing.results : [];
  for (const r of existingResults) existingById.set(r.id, r);
} catch { /* 首次运行 */ }
if (existingResults.length > 0) {
  console.log(`发现已有结果文件（${existingResults.length} 条），同 id 覆盖合并到 ${outFile}`);
}

// ---------- 浏览器连接与页面内 harness（评测合同钉死：动态 import 与 summarize 不可移动） ----------
let page = null;
const ensurePage = async () => {
  if (page) return page;
  console.log(`连接 CDP ${cdpUrl} ...`);
  const browser = await chromium.connectOverCDP(cdpUrl);
  const context = browser.contexts()[0];
  const appPage = context.pages().find((p) => !p.url().startsWith('devtools://'));
  if (!appPage) {
    console.error('未找到应用页面，请确认应用已启动且已加载渲染页');
    process.exit(1);
  }
  page = appPage;

  const ready = await page.evaluate(async () => {
  const mod = await import(new URL('/src/services/aiChatOrchestrator.ts', location.href).href);
  const summarizePayload = (payload) => {
    if (!payload) return null;
    const pickTasks = (list) => (list ?? []).map((t) => ({
      title: t.title ?? null,
      planDate: t.planDate ?? null,
      time: t.startTime ?? t.time ?? null,
      recurring: t.recurringRule?.frequency ?? t.recurring?.frequency ?? null,
      recurringPhrase: t.recurringPhrase ?? null,
      recurringInterval: t.recurringRule?.interval ?? t.recurring?.interval ?? null,
      recurringByDay: t.recurringRule?.byDay ?? t.recurring?.byDay ?? null,
      isDailyPlan: t.isDailyPlan ?? null,
      status: t.status ?? null,
      scene: t.scene ?? null,
      quantityText: t.quantityText ?? null,
      cost: t.cost ?? null,
    }));
    return {
      tasks: pickTasks(payload.tasks),
      taskUpdates: (payload.taskUpdates ?? []).map((t) => ({
        targetTitle: t.targetHint ?? t.targetTitle ?? t.taskTitle ?? t.title ?? null,
        taskId: t.selectedTaskId ?? t.taskId ?? null,
        planDate: t.planDate ?? null,
        startTime: t.startTime ?? null,
        status: t.status ?? null,
      })),
      dietCandidates: (payload.dietCandidates ?? []).map((d) => ({
        date: d.date ?? null, time: d.time ?? null, mealType: d.mealType ?? null,
        name: d.name ?? null, quantityText: d.quantityText ?? null, cost: d.cost ?? null, feeling: d.feeling ?? null,
      })),
      sleepCandidate: payload.sleepCandidate
        ? {
          date: payload.sleepCandidate.date ?? null,
          bedTime: payload.sleepCandidate.bedTime ?? payload.sleepCandidate.bedtime ?? null,
          wakeTime: payload.sleepCandidate.wakeTime ?? payload.sleepCandidate.waketime ?? null,
          durationMinutes: payload.sleepCandidate.durationMinutes ?? payload.sleepCandidate.duration ?? null,
          sleepLatencyMinutes: payload.sleepCandidate.sleepLatencyMinutes ?? null,
          nightAwakenings: payload.sleepCandidate.nightAwakenings ?? null,
        }
        : null,
      waterCandidate: payload.waterCandidate
        ? {
          date: payload.waterCandidate.date ?? null,
          amount: payload.waterCandidate.intakes?.[0]?.amount ?? payload.waterCandidate.amount ?? null,
          intakes: (payload.waterCandidate.intakes ?? []).map((i) => i.amount ?? null),
          total: (payload.waterCandidate.intakes ?? []).reduce((s, i) => s + (Number(i.amount) || 0), 0)
            || (payload.waterCandidate.amount ?? null),
        }
        : null,
      habitCandidates: (payload.habitCandidates ?? []).map((h) => ({
        title: h.title ?? null, frequency: h.frequency ?? null,
        goal: h.goal ?? null, timeOfDay: h.timeOfDay ?? null,
      })),
      habitRecordCandidates: (payload.habitRecordCandidates ?? []).map((h) => ({
        habitTitle: h.habitTargetHint ?? h.habitTitle ?? h.title ?? null,
        habitId: h.habitId ?? null,
        date: h.date ?? null, value: h.value ?? null,
      })),
      focusCandidates: (payload.focusCandidates ?? []).map((f) => ({
        date: f.date ?? null,
        minutes: f.minutes ?? f.duration ?? f.durationMinutes ?? null,
        startTime: f.startTime ?? null,
        endTime: f.endTime ?? null,
        label: f.label ?? f.tag ?? null,
      })),
      projectProgressCandidates: (payload.projectProgressCandidates ?? []).map((p) => ({
        name: p.name ?? p.projectName ?? p.targetHint ?? null, value: p.value ?? p.progress ?? null,
        mode: p.mode ?? null,
      })),
      memoryDrafts: (payload.memoryDrafts ?? []).map((m) => ({ content: m.content ?? m.text ?? null })),
      dailySummaryDraft: payload.dailySummaryDraft
        ? { appendText: (payload.dailySummaryDraft.appendText ?? '').slice(0, 400), showInLibrary: payload.dailySummaryDraft.showInLibrary ?? null }
        : null,
      weeklyReviewDraft: payload.weeklyReviewDraft
        ? {
          content: (payload.weeklyReviewDraft.contentAppend ?? '').slice(0, 400),
          weekTarget: payload.weeklyReviewDraft.weekTarget ?? null,
        }
        : null,
      clarificationQuestions: (payload.clarificationQuestions ?? []).map((q) => q.question ?? q),
      clarifications: payload.clarifications ?? [],
    };
  };
  const summarize = (result) => ({
    // 2026-11-10 探索测试补充采集：十路由归属（阶段3 additive 字段，仅本驱动摘要用）
    routeId: result.routeId ?? null,
    status: result.assistantMessage.status,
    errorMessage: result.assistantMessage.errorMessage ?? null,
    text: result.assistantMessage.blocks
      .filter((b) => b.kind === 'text')
      .map((b) => b.text)
      .join('\n---\n'),
    warnings: result.assistantMessage.blocks
      .filter((b) => b.kind === 'warning')
      .flatMap((b) => b.warnings ?? []),
    candidates: result.assistantMessage.blocks
      .filter((b) => b.kind === 'candidate-set')
      .map((b) => summarizePayload(b.payload)),
    citations: result.assistantMessage.blocks
      .filter((b) => b.kind === 'citations')
      .flatMap((b) => (b.citations ?? []).map((c) => ({ label: c.label, excerpt: (c.excerpt ?? '').slice(0, 160) }))),
    analysisSummaries: result.assistantMessage.blocks
      .filter((b) => b.kind === 'analysis-summary')
      .map((b) => ({ title: b.title, summary: b.summary })),
    clarifications: [
      ...result.clarifications.map((c) => ({
        id: c.id,
        question: c.question?.question ?? null,
        options: (c.question?.options ?? []).map((o) => o.label),
        status: c.status,
      })),
      // capture 产出的 clarificationQuestions 以澄清块呈现（同语义：本轮向用户追问），
      // 并入汇总供判定器按“是否出澄清”口径读取；与 state 重复（同题）时去重。
      ...result.assistantMessage.blocks
        .filter((b) => b.kind === 'clarification')
        .flatMap((b) => (b.questions ?? []))
        .filter((q) => !result.clarifications.some((c) => c.question?.question === q.question))
        .map((q) => ({
          id: q.id ?? null,
          question: q.question ?? null,
          options: (q.options ?? []).map((o) => o.label),
          status: 'pending',
        })),
    ],
    proposals: result.proposals.map((p) => ({
      toolName: p.toolName,
      title: p.title,
      summary: p.summary,
      riskLevel: p.riskLevel,
      executionMode: p.executionMode,
      status: p.status,
      arguments: p.arguments,
      targetLabel: p.preview?.targetLabel ?? null,
      fieldChanges: p.preview?.fieldChanges ?? null,
      impactSummary: p.preview?.impactSummary ?? null,
    })),
    executions: result.executions.map((e) => ({
      commandName: e.commandName,
      resultSummary: e.resultSummary,
      failureMessage: e.failureMessage ?? null,
    })),
    reflectionLetter: result.reflectionLetter
      ? {
        weekStart: result.reflectionLetter.weekStart,
        weekEnd: result.reflectionLetter.weekEnd,
        observations: result.reflectionLetter.observations,
        suggestedAction: result.reflectionLetter.suggestedAction,
        encouragement: result.reflectionLetter.encouragement,
      }
      : null,
  });
  window.__evalHarness = {
    run: async (input) => summarize(await mod.runAIChatTurn(input)),
  };
  return true;
});
  if (!ready) {
    console.error('评测 harness 注入失败');
    process.exit(1);
  }
  return page;
};

const seed = buildSeedDb();

const runOne = async (testCase, attempt = 1) => {
  await ensurePage();
  const input = {
    sessionId: `eval-${testCase.id}`,
    text: testCase.input,
    entry: {
      requestId: 'eval-root',
      source: 'ai-assistant',
      currentPage: 'ai-assistant',
      sourceLabel: 'AI 助手',
      description: 'AI 助手',
      initialIntent: 'parse',
    },
    snapshot: seed,
    provider: PROVIDER,
    runtimeSettings: { mode: 'standard', model: MODEL_ID, streaming: false, reasoningEffort: 'default' },
    // 探索轮关闭联网（本轮输入不含强外搜词，聚焦本地说法覆盖面）。
    toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
    activeDate: ACTIVE_DATE,
    weekRange: { start: '2026-10-12', end: '2026-10-18' },
    chatHistory: testCase.__history ?? [],
    // 多轮循环内联候选池——上一轮未确认候选作为 recentCandidates 注入下一轮
    // （与控制器 buildPendingCandidateRefs 同语义，载荷取自 harness 摘要形状）。
    ...(testCase.__recentCandidates?.length ? { recentCandidates: testCase.__recentCandidates } : {}),
  };
  try {
    const raw = await Promise.race([
      page.evaluate((arg) => window.__evalHarness.run(arg.input), { input }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('evaluate-timeout: 150s')), 150_000)),
    ]);
    return raw;
  } catch (error) {
    if (attempt < 2) {
      console.log(`[${testCase.id}] 单条失败，3 秒后重试（第 ${attempt} 次）：${error.message}`);
      await new Promise((r) => setTimeout(r, 3000));
      return runOne(testCase, attempt + 1);
    }
    return {
      __harnessError: true,
      status: 'failed',
      errorMessage: `harness-error: ${error.message}`,
      text: '', warnings: [], candidates: [], citations: [], analysisSummaries: [],
      clarifications: [], proposals: [], executions: [], reflectionLetter: null,
    };
  }
};

// 多轮用例（turns 为字符串数组，每元素一轮）：按顺序执行，chatHistory 累积，
// 每轮结果独立留存；候选池随轮累积注入下一轮（跨轮指认用例依赖此池）。
const buildPendingRefsFromRaw = (raw) => {
  const c = raw.candidates?.[0] ?? null;
  if (!c) return [];
  const now = new Date().toISOString();
  const refs = [];
  for (const [index, t] of (c.tasks ?? []).entries()) {
    if (!t?.title) continue;
    refs.push({
      kind: 'tasks',
      index,
      payload: t,
      createdAt: now,
      summary: `新建任务「${t.title}」${t.planDate ? `，planDate=${t.planDate}` : ''}${t.time ? `，startTime=${t.time}` : ''}`,
    });
  }
  for (const [index, t] of (c.taskUpdates ?? []).entries()) {
    const target = t?.targetTitle ?? t?.taskTitle ?? '';
    if (!target) continue;
    refs.push({
      kind: 'taskUpdates',
      index,
      payload: t,
      createdAt: now,
      summary: `调整「${target}」${t.planDate ? `，planDate=${t.planDate}` : ''}${t.startTime ? `，startTime=${t.startTime}` : ''}${t.status ? `，status=${t.status}` : ''}`,
    });
  }
  return refs;
};
const mergePendingRefs = (current, incoming) => {
  const seen = new Set(current.map((ref) => `${ref.kind}:${ref.summary}`));
  const merged = [...current];
  for (const ref of incoming) {
    const key = `${ref.kind}:${ref.summary}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(ref);
  }
  return merged.slice(-10);
};

const runCase = async (testCase) => {
  const turnList = Array.isArray(testCase.turns) && testCase.turns.length > 0
    ? testCase.turns.map((t) => (typeof t === 'string' ? { input: t } : t))
    : [{ input: testCase.input }];
  const history = [];
  let pendingCandidates = [];
  const turnResults = [];
  for (const turn of turnList) {
    const raw = await runOne({ ...testCase, input: turn.input, __history: [...history], __recentCandidates: pendingCandidates });
    turnResults.push(raw);
    history.push({ role: 'user', content: turn.input });
    history.push({ role: 'assistant', content: raw.text ?? '' });
    pendingCandidates = mergePendingRefs(pendingCandidates, buildPendingRefsFromRaw(raw));
    if (turnList.length > 1) await new Promise((r) => setTimeout(r, 1500));
  }
  return turnResults;
};

const writeResults = async () => {
  const results = [...existingById.values()];
  const harnessErrorIds = results.filter((r) => r.harnessError).map((r) => r.id);
  const payload = {
    ranAt: new Date().toISOString(),
    activeDate: ACTIVE_DATE,
    model: MODEL_ID,
    webSearch: false,
    totalCases: selectedCases.length,
    completedCases: results.length - harnessErrorIds.length,
    harnessErrorIds,
    results,
  };
  await writeFile(outFile, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
};

// ---------- 执行（只捕获，不判分） ----------
for (const testCase of selectedCases) {
  const existing = existingById.get(testCase.id);
  if (existing && !existing.harnessError && !rerun) {
    console.log(`[${testCase.id}] 已有结果，跳过（--rerun 可强制重跑）`);
    continue;
  }
  const turnList = Array.isArray(testCase.turns) && testCase.turns.length > 0
    ? testCase.turns
    : [testCase.input];
  process.stdout.write(`[${testCase.id}] ${testCase.aspect} 「${String(turnList[0]).slice(0, 30)}」${turnList.length > 1 ? `（${turnList.length} 轮）` : ''} ... `);
  const turnResults = await runCase(testCase);
  const harnessError = turnResults.some((r) => r.__harnessError)
    || turnResults.length !== turnList.length;
  existingById.set(testCase.id, {
    id: testCase.id,
    aspect: testCase.aspect,
    expect: testCase.expect,
    watch: testCase.watch,
    turns: turnResults,
    harnessError,
  });
  await writeResults();
  console.log(harnessError
    ? `HARNESS-ERROR ${turnResults.find((r) => r.__harnessError)?.errorMessage ?? ''}`
    : `done（${turnResults.length} 轮）`);
  await new Promise((r) => setTimeout(r, 1500));
}

const results = [...existingById.values()];
const harnessErrorIds = results.filter((r) => r.harnessError).map((r) => r.id);
console.log(`\n批次完成：输出 ${outFile}`);
console.log(`本批 ${selectedCases.length} 条，文件累计 ${results.length} 条，harness 报错 ${harnessErrorIds.length} 条${harnessErrorIds.length ? '：' + harnessErrorIds.join(', ') : ''}`);
// 注意：此处不能调用 browser.close()。connectOverCDP 场景下 close 会连同默认 context
// （应用主窗口）一起关闭，导致被测 Electron 应用退出。显式退出进程、被动断开连接即可。
process.exit(0);
