// AI 助手工作台 Figma 复刻视觉 QA：
// 截取 AI 助手页（sidebar-nav-11）的启动态与对话态，覆盖 1920x1080 与 1180x860。
// 用法：先启动 npm run dev（Vite 5173），再 node scripts/visual-qa/ai-workbench-replication.mjs
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1].replace(/\/$/, '')
  : 'http://localhost:5173';

const outputDir = path.resolve('artifacts/visual-qa/ai-workbench');
const viewports = [
  { width: 1920, height: 1080 },
  { width: 1180, height: 860 },
];

const metadata = [];

await mkdir(outputDir, { recursive: true });

const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ deviceScaleFactor: 1 });

try {
  for (const viewport of viewports) {
    const suffix = `${viewport.width}x${viewport.height}`;
    await page.setViewportSize(viewport);
    await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('load', { timeout: 30_000 }).catch(() => undefined);
    await page.waitForTimeout(1500);

    // 切到 AI 助手页（key '11'），等待满屏工作台挂载与共享温室背景过渡结束。
    // 浏览器 QA 模式下侧栏默认折叠，点击含「AI 助手」文本的侧栏项容器。
    await page.locator('.sidebar-item', { hasText: 'AI 助手' }).first().click();
    await page.waitForSelector('[data-testid="ai-chat-workbench-root"], .aiwb-root', { timeout: 30_000 });
    await page.waitForSelector('.aiwb-workspace', { timeout: 30_000 });
    await page.waitForTimeout(1400);

    const startupPath = path.join(outputDir, `ai-workbench-${suffix}-startup.png`);
    await page.screenshot({ path: startupPath });
    metadata.push({
      target: 'ai-workbench-startup',
      viewport,
      screenshotPath: startupPath,
    });

    // 发送一条消息触发对话态（浏览器 QA 模式下 AI 调用会失败，但消息气泡与时间线布局可核对）。
    const input = page.getByRole('textbox', { name: 'AI 输入' });
    await input.fill('帮我总结今天，规划明天');
    await page.getByRole('button', { name: '发送' }).click();
    await page.waitForTimeout(2500);

    const conversationPath = path.join(outputDir, `ai-workbench-${suffix}-conversation.png`);
    await page.screenshot({ path: conversationPath });
    metadata.push({
      target: 'ai-workbench-conversation',
      viewport,
      screenshotPath: conversationPath,
    });

    // 结构断言：满屏工作台关键规格节点必须存在。
    const structureCheck = await page.evaluate(() => {
      const workspace = document.querySelector('.aiwb-workspace');
      const rail = document.querySelector('.aiwb-rail');
      const panel = document.querySelector('.aiwb-panel');
      const composer = document.querySelector('.aiwb-composer');
      const headerPill = document.querySelector('.aiwb-header-pill');
      const workspaceStyle = workspace ? getComputedStyle(workspace) : null;
      const panelStyle = panel ? getComputedStyle(panel) : null;
      const railStyle = rail ? getComputedStyle(rail) : null;
      const viewportEl = document.querySelector('[data-testid="lm-page-viewport"]');
      const viewportStyle = viewportEl ? getComputedStyle(viewportEl) : null;
      return {
        hasWorkspace: Boolean(workspace),
        hasRail: Boolean(rail),
        hasPanel: Boolean(panel),
        hasComposer: Boolean(composer),
        hasHeaderPill: Boolean(headerPill),
        workspaceRadius: workspaceStyle?.borderRadius ?? null,
        workspaceMargin: workspaceStyle?.margin ?? null,
        workspaceBorder: workspaceStyle?.borderTopColor ?? null,
        panelWidth: panelStyle?.width ?? null,
        railWidth: railStyle?.width ?? null,
        viewportPaddingTop: viewportStyle?.paddingTop ?? null,
        viewportOverflowY: viewportStyle?.overflowY ?? null,
        bodyFontSize: workspaceStyle ? getComputedStyle(workspace).fontSize : null,
      };
    });
    metadata.push({
      target: `structure-check-${suffix}`,
      viewport,
      structureCheck,
    });
  }
} finally {
  await browser.close();
}

await writeFile(
  path.join(outputDir, 'metadata.json'),
  `${JSON.stringify({ generatedAt: new Date().toISOString(), baseUrl, captures: metadata }, null, 2)}\n`,
  'utf8',
);

console.log(JSON.stringify(metadata, null, 2));
