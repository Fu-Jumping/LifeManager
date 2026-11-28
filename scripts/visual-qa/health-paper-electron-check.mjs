import { chromium } from '@playwright/test';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const outDir = path.resolve('artifacts/visual-qa/health-paper/electron');
const isolatedDir = path.resolve(process.env.LM_PAPER_USER_DATA_DIR ?? '.design/health-paper-userdata');
const cdpPort = process.env.LM_PAPER_CDP_PORT ?? '9342';
const reportPath = path.join(outDir, 'electron-check.json');
const report = {
  startedAt: new Date().toISOString(),
  isolatedDir,
  cdpPort,
  checks: [],
  consoleErrors: [],
  pageErrors: [],
  failedHttpResponses: [],
  healthAssetRequests: [],
  screenshots: [],
};
await mkdir(outDir, { recursive: true });

const check = (name, passed, evidence) => {
  report.checks.push({ name, passed: Boolean(passed), evidence });
  console.log(`[health-paper-electron] ${passed ? 'PASS' : 'FAIL'} ${name}`);
};
const capture = async (page, name) => {
  const filePath = path.join(outDir, `${name}.png`);
  await page.screenshot({ path: filePath, fullPage: false });
  report.screenshots.push(path.relative(process.cwd(), filePath).replaceAll('\\', '/'));
};

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
const context = browser.contexts()[0];
if (!context) throw new Error('Electron CDP context unavailable');
const page = context.pages().find((candidate) => !candidate.url().startsWith('devtools://')) ?? context.pages()[0];
if (!page) throw new Error('Electron app page unavailable');

page.on('console', (message) => {
  if (message.type() === 'error') report.consoleErrors.push(message.text());
});
page.on('pageerror', (error) => report.pageErrors.push(String(error)));
page.on('response', (response) => {
  if (response.status() >= 400) report.failedHttpResponses.push({ url: response.url(), status: response.status() });
});
page.on('request', (request) => {
  const url = request.url();
    // 负向守卫：以下 greenhouse 选择器/路径用于确认已删除的温室素材与装饰不再出现。
  if (/figma-greenhouse[\\/]health/i.test(url) || /generated-ui-assets.*(prop-health|texture-health)/i.test(url)) {
    report.healthAssetRequests.push({ url, resourceType: request.resourceType() });
  }
});

await page.setViewportSize({ width: 1220, height: 800 });
await page.waitForSelector('[data-testid="sidebar-nav-8"]', { timeout: 60_000 });
await page.locator('[data-testid="sidebar-nav-8"]').click();
await page.waitForSelector('[data-testid="health-record-figma-scene"]', { timeout: 60_000 });
await page.waitForTimeout(700);

const sleepState = await page.evaluate(() => {
  const scene = document.querySelector('[data-testid="health-record-figma-scene"]');
  const frame = document.querySelector('.health-record-figma-scene__frame');
  const viewport = document.querySelector('[data-testid="lm-page-viewport"]');
  const style = scene ? getComputedStyle(scene) : null;
  const bodyStyle = getComputedStyle(document.body);
  const frameRect = frame?.getBoundingClientRect();
  const viewportRect = viewport?.getBoundingClientRect();
  return {
    hasScene: Boolean(scene),
    activeSection: scene?.getAttribute('data-active-section'),
    backgroundSource: scene?.getAttribute('data-background-source'),
    sharedBackgroundCount: document.querySelectorAll('[data-testid="lm-shared-greenhouse-background"]').length,
    viewportScenic: viewport?.classList.contains('lm-page-viewport--scenic') ?? false,
    viewportShared: viewport?.classList.contains('lm-page-viewport--shared-greenhouse') ?? false,
    animationName: style?.animationName,
    animationDuration: style?.animationDuration,
    background: style?.backgroundColor,
    fontFamily: bodyStyle.fontFamily,
    chineseText: document.body.innerText.includes('健康记录') && !document.body.innerText.includes('\uFFFD'),
    frameWidth: frameRect?.width ?? null,
    frameLeftInset: frameRect && viewportRect ? Math.round(frameRect.left - viewportRect.left) : null,
    sceneImages: Array.from(scene?.querySelectorAll('img') ?? []).map((image) => image.getAttribute('src') ?? ''),
  };
});
await capture(page, 'electron-health-sleep-1220x800');

check('health scene enters through key 8', sleepState.activeSection === 'sleep', sleepState);
check('paper background source', sleepState.backgroundSource === 'paper' && sleepState.background === 'rgb(251, 249, 246)', sleepState);
check(
  'full-bleed scenic without shared greenhouse background',
  sleepState.viewportScenic
    && !sleepState.viewportShared
    && sleepState.sharedBackgroundCount === 0
    && sleepState.frameWidth <= 1500,
  sleepState,
);
check(
  'paper enter animation replaces the greenhouse transition',
  sleepState.animationName === 'health-record-paper-enter' && sleepState.animationDuration === '0.18s',
  sleepState,
);
check('paper font and Chinese rendering', /Segoe UI|PingFang SC|Microsoft YaHei/.test(sleepState.fontFamily) && sleepState.chineseText, sleepState);
check(
  'no greenhouse images in the health scene',
  sleepState.sceneImages.every((src) => !src.includes('figma-greenhouse')),
  sleepState.sceneImages,
);

await page.getByRole('tab', { name: '饮食/饮水' }).click();
await page.waitForTimeout(500);
const dietState = await page.evaluate(() => {
  const scene = document.querySelector('[data-testid="health-record-figma-scene"]');
  const water = document.querySelector('.water-tracker-card');
  const timeline = document.querySelector('.health-diet-timeline-scroll');
  return {
    activeSection: scene?.getAttribute('data-active-section'),
    waterBackground: water ? getComputedStyle(water).backgroundColor : null,
    waterRadius: water ? getComputedStyle(water).borderRadius : null,
    timelineOverflowY: timeline ? getComputedStyle(timeline).overflowY : null,
    hasQuickEntry: Boolean(document.querySelector('.diet-quick-entry-card')),
    hasFavorites: Boolean(document.querySelector('.diet-favorites-panel-card')),
  };
});
await capture(page, 'electron-health-diet-1220x800');
check(
  'diet paper cards and internal scroll',
  dietState.activeSection === 'diet'
    && dietState.waterBackground === 'rgb(255, 255, 255)'
    && dietState.waterRadius === '12px'
    && dietState.timelineOverflowY === 'auto'
    && dietState.hasQuickEntry
    && dietState.hasFavorites,
  dietState,
);

await page.getByRole('tab', { name: '睡眠' }).click();
await page.waitForTimeout(400);
await page.locator('.health-sleep-main-card__edit-button').click();
await page.waitForSelector('[data-testid="sleep-record-paper-modal"]', { timeout: 20_000 });
await page.waitForTimeout(500);
await capture(page, 'electron-health-sleep-modal');
await page.keyboard.press('Escape');
await page.waitForTimeout(300);

const imageRequests = report.healthAssetRequests.filter((request) => request.resourceType === 'image');
check('no health greenhouse image requests', imageRequests.length === 0, {
  imageRequests,
  moduleImports: report.healthAssetRequests.filter((request) => request.resourceType === 'script').length,
});
check('no console errors', report.consoleErrors.length === 0, report.consoleErrors);
check('no page errors', report.pageErrors.length === 0, report.pageErrors);
check('no failed HTTP responses', report.failedHttpResponses.length === 0, report.failedHttpResponses);

const dbPath = path.join(isolatedDir, 'lifemanager.db');
const dbStat = await stat(dbPath).catch(() => null);
check('database stays inside the isolated user data directory', Boolean(dbStat?.isFile()), {
  dbPath,
  size: dbStat?.size ?? null,
});

await browser.close();
report.finishedAt = new Date().toISOString();
report.passed = report.checks.every((item) => item.passed);
await writeFile(reportPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  report: path.relative(process.cwd(), reportPath).replaceAll('\\', '/'),
  passed: report.passed,
  checkCount: report.checks.length,
  failed: report.checks.filter((item) => !item.passed).map((item) => item.name),
}, null, 2));
if (!report.passed) process.exitCode = 1;
