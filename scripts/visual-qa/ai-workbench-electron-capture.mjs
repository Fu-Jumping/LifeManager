// AI 助手工作台视觉 QA 第二轮：真实 Electron + CDP 注入内存种子数据（不落盘）。
// 前置：打包版 LifeManager.exe --remote-debugging-port=9334 已启动。
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';

const outputDir = path.resolve('artifacts/visual-qa/ai-workbench');
await mkdir(outputDir, { recursive: true });

const ISO = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

const buildSeedDb = (withSession) => {
  const emptyCollections = {
    tasks: [], taskOccurrences: [], habits: [], habitRecords: [], focusLogs: [],
    progressRecords: [], countdowns: [], journals: {}, dailyStats: [], courses: [],
    courseExceptions: [], semesters: [], weeklyReviews: [], sleepRecords: [],
    dietRecords: [], dietFavorites: [], waterRecords: [],
    aiChatSessions: [], aiChatMessages: [], aiActionProposals: [], aiActionExecutions: [],
    aiAssistantProfiles: [], aiExternalToolConfigs: [],
  };
  if (!withSession) {
    return emptyCollections;
  }
  return {
    ...emptyCollections,
    aiChatSessions: [{
      id: 'qa-session-1',
      title: 'QA 会话',
      source: 'ai-assistant',
      activeDate: '2026-10-11',
      runtimeSettings: { mode: 'standard', model: 'gpt-4.1-mini' },
      toolState: { webSearch: true, knowledgeBase: true, localRecords: true, mcp: false },
      contextClearedAt: null,
      createdAt: ISO(30),
      updatedAt: ISO(5),
      archivedAt: null,
    }],
    aiChatMessages: [
      {
        id: 'qa-m1', sessionId: 'qa-session-1', role: 'user', createdAt: ISO(20),
        status: 'complete', blocks: [{ kind: 'text', text: '帮我总结今天，规划明天' }],
      },
      {
        id: 'qa-m2', sessionId: 'qa-session-1', role: 'assistant', createdAt: ISO(19),
        status: 'complete',
        blocks: [
          { kind: 'text', text: '已基于你今天的记录进行总结，并结合你的目标与习惯，为你规划了明天的重点事项。整体来看，你今天完成了核心计划，专注时间充足，阅读与运动都有进展，心情平稳。建议明天延续专注节奏，推进两个关键任务，并保证充足休息以提升效率。' },
          { kind: 'action-proposal', proposalIds: ['qa-p1'] },
        ],
      },
    ],
    aiActionProposals: [{
      id: 'qa-p1', sessionId: 'qa-session-1', messageId: 'qa-m2',
      toolName: 'sleepRecord.updateFields', title: '修改睡眠记录',
      summary: '本周尝试 23:30 前入睡，保证精力充沛',
      arguments: {},
      preview: {
        targetLabel: '昨夜睡眠',
        fieldChanges: [{ field: 'bedtime', label: '入睡', before: '23:30', after: '23:00 (-30m)' }],
        impactSummary: '预计总睡眠 7h 10m (+30m)',
      },
      riskLevel: 'medium', executionMode: 'confirm', confidence: 0.94,
      targetRefs: [], createdAt: ISO(19), status: 'pending',
    }],
    aiActionExecutions: [],
  };
};

const browser = await chromium.connectOverCDP('http://127.0.0.1:9334');
const context = browser.contexts()[0];
const appPage = context
  .pages()
  .find((candidate) => !candidate.url().startsWith('devtools://'));
const page = appPage ?? await context.newPage();
const cdp = await context.newCDPSession(page);

const metadata = [];
let seedPhase = 'conversation';

// 用原生 CDP 在每个新文档创建时注入内存种子（不落盘）。
// getter-only 属性使 index.html 自举脚本对 __lmRawDbSnapshotPromise 的覆盖赋值失效。
await cdp.send('Page.enable');
const registerSeed = async (withSession) => {
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(function () {
      const seed = Promise.resolve(${JSON.stringify(JSON.stringify(buildSeedDb(withSession)))} ? JSON.parse(${JSON.stringify(JSON.stringify(buildSeedDb(withSession)))}) : null);
      try {
        Object.defineProperty(window, '__lmRawDbSnapshotPromise', {
          configurable: true,
          get: () => seed,
        });
      } catch (e) {}
    })();`,
  });
};

const goToAIWorkbench = async () => {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  await page.evaluate(() => document.getElementById('lm-boot-splash')?.remove()).catch(() => undefined);
  await page.locator('.sidebar-item', { hasText: 'AI 助手' }).first().click();
  await page.waitForSelector('.aiwb-workspace', { timeout: 30_000 });
  await page.waitForTimeout(1600);
};

await registerSeed(true);
await goToAIWorkbench();

const shot = async (name) => {
  const p = path.join(outputDir, `${name}.png`);
  await page.screenshot({ path: p });
  metadata.push({ target: name, screenshotPath: p });
};

for (const viewport of [{ width: 1920, height: 1080 }, { width: 1180, height: 860 }]) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1, mobile: false });
  await page.waitForTimeout(700);
  await shot(`ai2-${viewport.width}x${viewport.height}-conversation`);
  if (viewport.width === 1920) {
    // 点击卡片联动按钮，验证右栏联动 + 顶部状态胶囊。
    const linkButton = page.getByRole('button', { name: '在详情栏查看 修改睡眠记录' });
    if (await linkButton.count()) {
      await linkButton.first().click();
      await page.waitForTimeout(900);
      await shot('ai2-1920x1080-linkage');
      // 关闭面板回到常规态。
      await page.getByRole('button', { name: '收起详情' }).click();
      await page.waitForTimeout(500);
    } else {
      metadata.push({ target: 'linkage', note: '联动按钮未找到' });
    }
  }
}

// 结构探针：分隔线等计算样式。
const probe = await page.evaluate(() => {
  const pills = document.querySelector('.aiwb-composer__pills');
  const railTab = document.querySelector('.aiwb-rail__tab');
  const railIcon = document.querySelector('.aiwb-rail__tab svg');
  return {
    pillsBorderBottom: pills ? getComputedStyle(pills).borderBottomWidth + ' ' + getComputedStyle(pills).borderBottomColor : null,
    railTabText: railTab?.textContent ?? null,
    railIconPresent: Boolean(railIcon),
    railIconSize: railIcon ? `${railIcon.getBoundingClientRect().width}x${railIcon.getBoundingClientRect().height}` : null,
  };
});
metadata.push({ target: 'probe', probe });

// 空会话启动态：注册空库种子（后注册的脚本在同名属性上胜出）后重载。
await registerSeed(false);
await goToAIWorkbench();
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
await page.waitForTimeout(600);
await shot('ai2-1920x1080-startup');

await cdp.send('Emulation.clearDeviceMetricsOverride');
await writeFile(
  path.join(outputDir, 'metadata-round2.json'),
  `${JSON.stringify({ generatedAt: new Date().toISOString(), seedPhase, captures: metadata }, null, 2)}\n`,
  'utf8',
);
console.log(JSON.stringify(metadata, null, 2));
await browser.close();
