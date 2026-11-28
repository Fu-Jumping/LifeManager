// 阶段 5B-Integration AI 纸面“业务状态”Electron 验收：
// 连接隔离 Electron（--remote-debugging-port + --user-data-dir），CDP 注入内存种子（不落盘），
// 驱动代码块 / 候选卡 / 澄清 / 周复盘同意弹窗，验证这些状态也使用纸面材质。
// 用法：LM_PAPER_CDP_PORT=9340 node scripts/visual-qa/ai-paper-states-electron.mjs
import { chromium } from '@playwright/test';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const outDir = path.resolve('artifacts/visual-qa/ai-paper-states/electron');
const cdpPort = process.env.LM_PAPER_CDP_PORT ?? '9340';
const isolatedDir = path.resolve(process.env.LM_PAPER_USER_DATA_DIR ?? '.design/ai-paper-integration-userdata/state-qa2');
await mkdir(outDir, { recursive: true });

const ISO = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const buildSeed = () => ({
  tasks: [], taskOccurrences: [], habits: [], habitRecords: [], focusLogs: [],
  progressRecords: [], countdowns: [], journals: {}, dailyStats: [], courses: [],
  courseExceptions: [], semesters: [], weeklyReviews: [], sleepRecords: [],
  dietRecords: [], dietFavorites: [], waterRecords: [],
  aiAssistantProfiles: [], aiExternalToolConfigs: [], aiActionExecutions: [],
  aiChatSessions: [{
    id: 'qa-paper-session', title: '纸面验收会话', source: 'ai-assistant',
    activeDate: ISO(1).slice(0, 10),
    runtimeSettings: { mode: 'standard', model: 'gpt-4.1-mini' },
    toolState: { webSearch: true, knowledgeBase: true, localRecords: true, mcp: false },
    clarifications: [{
      id: 'qa-clarification', kind: 'target-choice',
      question: {
        id: 'qa-clarification-question', question: '你要整理的是哪一项？',
        selectionMode: 'single',
        options: [
          { id: 'qa-opt-1', label: '今天的任务', contextAppend: '今天的任务' },
          { id: 'qa-opt-2', label: '本周复盘', contextAppend: '本周复盘' },
        ],
      },
      relatedProposalIds: [], relatedCandidatePaths: [], status: 'pending',
      allowFreeform: false, createdAt: ISO(4),
    }],
    contextClearedAt: null, createdAt: ISO(30), updatedAt: ISO(5), archivedAt: null,
  }],
  aiChatMessages: [
    { id: 'qa-paper-m1', sessionId: 'qa-paper-session', role: 'user', createdAt: ISO(20), status: 'complete', blocks: [{ kind: 'text', text: '帮我总结今天，顺便给我一段示例代码' }] },
    {
      id: 'qa-paper-m2', sessionId: 'qa-paper-session', role: 'assistant', createdAt: ISO(19), status: 'complete',
      blocks: [
        { kind: 'text', text: '这是一段示例代码：\n\n```ts\nconst paper = { bg: "#FBF9F6", radius: 12 };\nconsole.log(paper);\n```' },
        { kind: 'action-proposal', proposalIds: ['qa-paper-proposal'] },
      ],
    },
  ],
  aiActionProposals: [{
    id: 'qa-paper-proposal', sessionId: 'qa-paper-session', messageId: 'qa-paper-m2',
    toolName: 'sleepRecord.updateFields', title: '修改睡眠记录',
    summary: '本周尝试 23:30 前入睡，保证精力充沛', arguments: {},
    preview: {
      targetLabel: '昨夜睡眠',
      fieldChanges: [{ field: 'bedtime', label: '入睡', before: '23:30', after: '23:00 (-30m)' }],
      impactSummary: '预计总睡眠 7h 10m (+30m)',
    },
    riskLevel: 'medium', executionMode: 'confirm', confidence: 0.94,
    targetRefs: [], createdAt: ISO(19), status: 'pending',
  }],
});

const report = {
  startedAt: new Date().toISOString(), isolatedDir, cdpPort,
  checks: [], captures: [], notes: [], consoleErrors: [], pageErrors: [], failedHttpResponses: [],
};
const check = (name, passed, evidence) => {
  report.checks.push({ name, passed: Boolean(passed), evidence });
  console.log(`[ai-paper-states] ${passed ? 'PASS' : 'FAIL'} ${name}`);
};

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
const context = browser.contexts()[0];
const page = context.pages().find((candidate) => !candidate.url().startsWith('devtools://')) ?? await context.newPage();
const cdp = await context.newCDPSession(page);
page.on('console', (message) => {
  if (message.type() === 'error') report.consoleErrors.push(message.text());
});
page.on('pageerror', (error) => report.pageErrors.push(String(error)));
page.on('requestfailed', (request) => report.failedHttpResponses.push(request.url()));

const seedJson = JSON.stringify(JSON.stringify(buildSeed()));
await cdp.send('Page.enable');
await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
  source: `(function () {
    const seed = Promise.resolve(${seedJson} ? JSON.parse(${seedJson}) : null);
    try {
      // 不可配置：阻止 db:updated 事件里的 delete 把种子摘掉。
      Object.defineProperty(window, '__lmRawDbSnapshotPromise', { configurable: false, get: () => seed });
    } catch (e) {}
  })();`,
});

const shot = async (name) => {
  const file = path.join(outDir, `${name}.png`);
  await page.screenshot({ path: file });
  report.captures.push({ name, path: file });
};

const paperStyle = async (selector) => page.evaluate((sel) => {
  const el = document.querySelector(sel);
  if (!el) return null;
  const cs = getComputedStyle(el);
  return {
    background: cs.backgroundColor,
    radius: cs.borderRadius,
    color: cs.color,
    backdrop: cs.backdropFilter ?? cs.webkitBackdropFilter ?? null,
    border: cs.borderTopColor,
  };
}, selector);

try {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  await page.evaluate(() => document.getElementById('lm-boot-splash')?.remove()).catch(() => undefined);
  await page.locator('.sidebar-item', { hasText: 'AI 助手' }).first().click();
  await page.waitForSelector('.aiwb-workspace', { timeout: 30_000 });
  await page.waitForTimeout(1600);

  const code = await paperStyle('.aiwb-codeblock');
  await shot('ai-paper-states-1920x1080-code-block');
  check('代码块纸面材质', code && code.background === 'rgb(246, 243, 238)' && code.radius === '12px', code);

  const card = await paperStyle('.aiwb-card');
  await shot('ai-paper-states-1920x1080-candidate-card');
  check('候选卡纸面材质', card && card.background === 'rgb(255, 255, 255)' && card.radius === '12px', card);

  const dock = await paperStyle('.aiwb-dock');
  await shot('ai-paper-states-1920x1080-clarification');
  check('澄清区纸面材质', dock && dock.background === 'rgb(255, 255, 255)' && dock.radius === '12px' && (dock.backdrop == null || dock.backdrop === 'none'), dock);

  // 周复盘同意弹窗由启动卡片的快捷短语触发；先切到新对话回到空态。
  const modal = page.getByTestId('reflection-consent-modal');
  const newChat = page.getByTestId('ai-chat-sidebar-new');
  if (await newChat.count()) {
    await newChat.click();
    await page.waitForTimeout(600);
    const reflectionCard = page.getByRole('button', { name: '发起本周复盘' });
    if (await reflectionCard.count()) {
      await reflectionCard.click();
      const opened = await modal.waitFor({ state: 'visible', timeout: 12_000 }).then(() => true).catch(() => false);
      if (opened) {
        await shot('ai-paper-states-1920x1080-reflection-consent');
        const modalStyle = await paperStyle('.greenhouse-modal__shell');
        check('周复盘同意弹窗纸面材质', modalStyle && modalStyle.background === 'rgb(255, 255, 255)' && (modalStyle.backdrop == null || modalStyle.backdrop === 'none'), modalStyle);
      } else {
        report.notes.push('周复盘同意弹窗未在隔离种子下出现，未截图。');
      }
    } else {
      report.notes.push('未找到发起本周复盘启动卡片。');
    }
  } else {
    report.notes.push('未找到新对话入口，周复盘弹窗未触发。');
  }
} catch (error) {
  report.notes.push(String(error?.stack ?? error));
} finally {
  await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => undefined);
  await browser.close();
}

const dbPath = path.join(isolatedDir, 'lifemanager.db');
report.databaseInIsolatedDir = await stat(dbPath).then(() => true).catch(() => false);
report.finishedAt = new Date().toISOString();
report.failedCheckCount = report.checks.filter((c) => !c.passed).length;
report.anomalyCount = report.consoleErrors.length + report.pageErrors.length + report.failedHttpResponses.length;
await writeFile(path.join(outDir, 'metadata.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({
  checks: report.checks.length,
  failedCheckCount: report.failedCheckCount,
  anomalyCount: report.anomalyCount,
  failedChecks: report.checks.filter((c) => !c.passed),
  notes: report.notes,
  captures: report.captures.length,
  databaseInIsolatedDir: report.databaseInIsolatedDir,
}, null, 2));
if (report.failedCheckCount > 0 || report.anomalyCount > 0) process.exitCode = 1;
