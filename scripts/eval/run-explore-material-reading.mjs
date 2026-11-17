// LifeManager AI 助手「历史材料读取能力」探索驱动（临时评测脚本，不属于应用功能代码）。
// 真实链路：真实 Electron（dev + CDP）渲染进程动态加载 aiChatOrchestrator（含意图路由/本地规则），
// 经真实 IPC 调用主进程 provider（siliconflow / DeepSeek-V4-Flash）。种子 DBData 直传入参隔离数据。
// 笔记材料在页面内以夹具数据临时替换 window.notesAPI（不落真实盘；原实现存回 window.__originalNotesAPI）。
// 只捕获原始回看/直答结果摘要，不判分（判读由主对话按 cases.json 的 expect/watch 人工进行）。
// 用法：node scripts/eval/run-explore-material-reading.mjs --ids RM01,RM02 --tag batch1 [--cdp http://127.0.0.1:9334]
//       --ids 支持区间简写：RM01-RM25。
// 输出：artifacts/exploratory-material-reading/raw-results.json（不传 tag）或 raw-results-<tag>.json。
// 输出文件已存在时读取合并（同 id 覆盖、其余保留）；已存在的非报错条目默认跳过，加 --rerun 强制重跑。
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const OUT_DIR = path.join(repoRoot, 'artifacts/exploratory-material-reading');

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

const { buildSeedDb } = await import(pathToFileURL(path.join(__dirname, 'eval-seed-materials.mjs')).href);

const casesFile = path.join(repoRoot, 'docs/testing/material-reading-explore-cases.json');
const { cases } = JSON.parse(await readFile(casesFile, 'utf8'));

// --ids 支持逗号列表与 RM01-RM25 区间简写。
const expandIds = (raw) => {
  const ids = [];
  for (const part of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    const range = part.match(/^(RM\d+)-(RM\d+)$/u);
    if (range) {
      const prefix = range[1].slice(0, 2);
      const start = Number(range[1].slice(2));
      const end = Number(range[2].slice(2));
      for (let n = start; n <= end; n += 1) ids.push(`${prefix}${String(n).padStart(2, '0')}`);
    } else {
      ids.push(part);
    }
  }
  return ids;
};
const selectedIds = idsArg ? expandIds(idsArg) : null;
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

// ---------- 笔记夹具（页面内替换 window.notesAPI，不落真实盘） ----------
const NOTES_FIXTURE = [
  {
    key: '学习/考研复习计划.md',
    content: '# 考研复习计划\n\n数学一复习计划：每天保证三小时，先啃高数，十月下旬开始做真题，十一月底错题二刷。\n\n英语：真题阅读每天两篇，单词打卡不断。\n\n政治：十一月开始，先过马原和毛中特。',
  },
  {
    key: '生活/买菜清单.md',
    content: '# 买菜清单\n\n番茄、牛肉、土豆、鸡蛋\n\n周末做番茄牛腩。',
  },
  {
    key: '工作/项目周报模板.md',
    content: '# 项目周报模板\n\n实验室例会周报结构：本周进展 / 下周计划 / 风险点。\n\n数据模块按周汇报。',
  },
  {
    key: '读书/读书笔记-置身事内.md',
    content: '# 读书笔记：《置身事内》\n\n土地财政是地方政府收入的重要来源，第三章讲清楚了财权事权的关系。',
  },
  {
    key: '灵感/灵感碎片.md',
    content: '# 灵感碎片\n\n博客选题：数字极简主义，写写怎么减少手机使用、把注意力还给自己。',
  },
  {
    key: '健康/健身计划.md',
    content: '# 健身计划\n\n每周三次力量训练：深蹲、卧推、硬拉。\n\n深蹲从 40kg 开始，每周加 2.5kg。',
  },
];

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

  const ready = await page.evaluate(async (fixture) => {
    const mod = await import(new URL('/src/services/aiChatOrchestrator.ts', location.href).href);

    // 笔记夹具替换（原实现存回 window.__originalNotesAPI，供需要时还原）。
    if (!window.__originalNotesAPI) window.__originalNotesAPI = window.notesAPI ?? null;
    const byKey = new Map(fixture.map((n) => [n.key, n]));
    const mockNotesAPI = {
      readDir: async () => {
        const folders = new Map();
        const files = [];
        for (const n of fixture) {
          const idx = n.key.indexOf('/');
          if (idx >= 0) {
            const folder = n.key.slice(0, idx);
            if (!folders.has(folder)) folders.set(folder, { key: folder, title: folder, isLeaf: false, type: 'directory', children: [] });
            folders.get(folder).children.push({ key: n.key, title: n.key.slice(idx + 1), isLeaf: true, type: 'file' });
          } else {
            files.push({ key: n.key, title: n.key, isLeaf: true, type: 'file' });
          }
        }
        return { success: true, rootPath: '/eval-notes-fixture', data: [...folders.values(), ...files] };
      },
      readFile: async (path) => {
        const n = byKey.get(path);
        return n ? { success: true, content: n.content } : { success: false, error: 'file not found in fixture' };
      },
      search: async (query, options) => {
        const limit = options?.limit ?? 50;
        const q = String(query).trim().toLowerCase();
        if (!q) return { success: true, results: [] };
        const results = [];
        for (const n of fixture) {
          const title = n.key.split('/').pop();
          if (title.toLowerCase().includes(q)) {
            results.push({ path: n.key, title, relativePath: n.key, matchType: 'title', excerpt: n.content.slice(0, 120) });
          } else if (n.content.toLowerCase().includes(q)) {
            const at = n.content.toLowerCase().indexOf(q);
            results.push({ path: n.key, title, relativePath: n.key, matchType: 'content', excerpt: n.content.slice(Math.max(0, at - 36), at + 84) });
          }
          if (results.length >= limit) break;
        }
        return { success: true, results };
      },
    };
    for (const key of Object.keys(mockNotesAPI)) {
      mockNotesAPI[key] = mockNotesAPI[key].bind(null);
    }
    window.notesAPI = { ...(window.notesAPI ?? {}), ...mockNotesAPI };

    const summarize = (result) => ({
      // 十路由归属
      routeId: result.routeId ?? null,
      status: result.assistantMessage.status,
      errorMessage: result.assistantMessage.errorMessage ?? null,
      text: result.assistantMessage.blocks
        .filter((b) => b.kind === 'text')
        .map((b) => b.text)
        .join('\n---\n'),
      thinking: result.assistantMessage.blocks
        .filter((b) => b.kind === 'thinking')
        .map((b) => (b.text ?? '').slice(0, 400)),
      warnings: result.assistantMessage.blocks
        .filter((b) => b.kind === 'warning')
        .flatMap((b) => b.warnings ?? []),
      // 候选集（录入守护用例 RM65/RM70 用）
      candidateTitles: result.assistantMessage.blocks
        .filter((b) => b.kind === 'candidate-set')
        .flatMap((b) => (b.payload?.tasks ?? []).map((t) => ({ title: t.title ?? null, planDate: t.planDate ?? null }))),
      citations: result.assistantMessage.blocks
        .filter((b) => b.kind === 'citations')
        .flatMap((b) => (b.citations ?? []).map((c) => ({ label: c.label, excerpt: (c.excerpt ?? '').slice(0, 200) }))),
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
      })),
      executions: result.executions.map((e) => ({
        commandName: e.commandName,
        resultSummary: e.resultSummary,
      })),
    });
    window.__evalHarness = {
      run: async (input) => summarize(await mod.runAIChatTurn(input)),
      notesApiMocked: window.notesAPI !== window.__originalNotesAPI,
    };
    return true;
  }, NOTES_FIXTURE);
  if (!ready) {
    console.error('评测 harness 注入失败');
    process.exit(1);
  }
  const mockState = await page.evaluate(() => window.__evalHarness.notesApiMocked);
  console.log(`笔记夹具已替换：window.notesAPI → 夹具（${mockState ? '生效' : '未生效'}）`);
  return page;
};

const seed = buildSeedDb();

const runOne = async (testCase, attempt = 1) => {
  await ensurePage();
  const input = {
    sessionId: `eval-rm-${testCase.id}`,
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
    // 历史材料读取轮关闭联网（聚焦本地材料读取）。
    toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
    activeDate: ACTIVE_DATE,
    weekRange: { start: '2026-10-12', end: '2026-10-18' },
    chatHistory: testCase.__history ?? [],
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
      text: '', thinking: [], warnings: [], candidateTitles: [], citations: [], analysisSummaries: [],
      clarifications: [], proposals: [], executions: [],
    };
  }
};

// 多轮用例（turns 为字符串数组，每元素一轮）：按顺序执行，chatHistory 累积。
const buildPendingRefsFromRaw = (raw) => raw.candidateTitles.map((t, index) => ({
  kind: 'tasks',
  index,
  payload: t,
  createdAt: new Date().toISOString(),
  summary: `新建任务「${t.title ?? ''}」${t.planDate ? `，planDate=${t.planDate}` : ''}`,
}));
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
    notesFixture: true,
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
