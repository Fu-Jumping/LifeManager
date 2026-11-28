// 周复盘中心（周历面板）Figma 高拟真视觉 QA：
// 截取周历工具栏（关闭态）与周复盘中心弹层（打开态），覆盖 1920x1080 与 1180x860。
// 用法：先启动 npm run dev（Vite 5173），再 node scripts/visual-qa/calendar-reflection-launcher-qa.mjs
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1].replace(/\/$/, '')
  : 'http://127.0.0.1:5173';

    // 负向守卫：以下 greenhouse 选择器/路径用于确认已删除的温室素材与装饰不再出现。
const outputDir = path.resolve('artifacts/visual-qa/figma-greenhouse');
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
    await page.goto(`${baseUrl}/?lmVisualPage=calendar`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('load', { timeout: 30_000 }).catch(() => undefined);
    await page.waitForSelector('[data-testid="calendar-paper-scene"]', { timeout: 30_000 });
    await page.waitForTimeout(1200);

    const closedPath = path.join(outputDir, `calendar-reflection-launcher-${suffix}-closed.png`);
    await page.screenshot({ path: closedPath });
    metadata.push({
      target: 'calendar-reflection-launcher-closed',
      viewport,
      screenshotPath: closedPath,
    });

    await page.getByRole('button', { name: '本周总结' }).click();
    await page.waitForSelector('[data-testid="weekly-reflection-launcher-modal"]', { timeout: 30_000 });
    await page.waitForTimeout(800);

    const openPath = path.join(outputDir, `calendar-reflection-launcher-${suffix}-open.png`);
    await page.screenshot({ path: openPath });
    metadata.push({
      target: 'calendar-reflection-launcher-open',
      viewport,
      screenshotPath: openPath,
    });

    // 打开周复盘后，工具栏入口与纸面周视图仍保持可用。
    const toolbarCheck = await page.evaluate(() => {
      const scene = document.querySelector('[data-testid="calendar-paper-scene"]');
      const summaryButton = document.querySelector('[data-testid="calendar-open-weekly-review"]');
      const buttonRect = summaryButton?.getBoundingClientRect();
      return {
        scenePresent: Boolean(scene),
        summaryButtonPresent: Boolean(summaryButton),
        summaryButtonVisible: Boolean(buttonRect && buttonRect.width > 0 && buttonRect.height > 0),
        summaryButtonEnabled: !summaryButton?.hasAttribute('disabled'),
      };
    });
    metadata.push({
      target: 'calendar-toolbar-structure',
      viewport,
      checks: toolbarCheck,
    });
  }

  await writeFile(
    path.join(outputDir, 'calendar-reflection-launcher-qa-metadata.json'),
    `${JSON.stringify(metadata, null, 2)}\n`,
    'utf8',
  );
} finally {
  await browser.close();
}

console.log(`Wrote ${metadata.length} calendar reflection launcher QA captures to ${outputDir}`);
