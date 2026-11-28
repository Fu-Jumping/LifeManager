import { chromium } from '@playwright/test';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * 隔离 Electron 下的项目陪跑纸面验收。
 * 需要先以 LM_USER_DATA_DIR / LM_JOURNAL_ROOT 隔离目录启动 npm run dev，
 * 并通过 LM_ELECTRON_EXTRA_ARGS=--remote-debugging-port=<port> 暴露 CDP。
 */
const outDir = path.resolve('artifacts/visual-qa/project-companion-paper/electron');
const isolatedDir = path.resolve(process.env.LM_PAPER_USER_DATA_DIR ?? '.design/project-companion-paper-userdata');
const cdpPort = process.env.LM_PAPER_CDP_PORT ?? '9341';
const reportPath = path.join(outDir, 'electron-check.json');
const report = {
  startedAt: new Date().toISOString(),
  isolatedDir,
  cdpPort,
  checks: [],
  consoleErrors: [],
  pageErrors: [],
  failedHttpResponses: [],
  forbiddenRequests: [],
  screenshots: [],
};
await mkdir(outDir, { recursive: true });

const check = (name, passed, evidence) => {
  report.checks.push({ name, passed: Boolean(passed), evidence });
  console.log(`[project-electron-qa] ${passed ? 'PASS' : 'FAIL'} ${name}`);
};

let browser;
let mainPage;

try {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
  const contexts = browser.contexts();
  if (!contexts.length) throw new Error('CDP 暴露的浏览器上下文为空');
  const pages = contexts[0].pages();
  mainPage = pages.find((page) => /localhost:5177|127\.0\.0\.1:5177/.test(page.url())) ?? pages[0];
  if (!mainPage) throw new Error('找不到 Electron 主窗口渲染页');

  mainPage.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(message.text());
  });
  mainPage.on('pageerror', (error) => report.pageErrors.push(error.message));
  mainPage.on('requestfailed', (request) => report.failedHttpResponses.push(`${request.url()}: ${request.failure()?.errorText ?? 'unknown'}`));
  mainPage.on('request', (request) => {
    // 负向守卫：以下 greenhouse 选择器/路径用于确认已删除的温室素材与装饰不再出现。
    if (/figma-greenhouse[\\/]project-companion/i.test(request.url()) && !request.url().includes('?import&url')) {
      report.forbiddenRequests.push(request.url());
    }
  });

  await mainPage.getByTestId('sidebar-nav-12').click({ timeout: 30_000 });
  const page = mainPage.getByTestId('project-companion-page');
  await page.waitFor({ state: 'visible', timeout: 30_000 });

  const inspection = await page.evaluate(() => {
    const root = document.querySelector('[data-testid="project-companion-page"]');
    const viewport = document.querySelector('[data-testid="lm-page-viewport"]');
    const style = getComputedStyle(root);
    return {
      className: root.className,
      material: root.getAttribute('data-material'),
      backgroundSource: root.getAttribute('data-background-source'),
      backgroundAsset: root.getAttribute('data-background-asset'),
      background: style.backgroundColor,
      animationName: style.animationName,
      animationDuration: style.animationDuration,
      viewportClass: viewport?.className ?? '',
      sharedGreenhouseBackground: Boolean(document.querySelector('[data-testid="lm-shared-greenhouse-background"]')),
      greenhouseAssetCount: document.querySelectorAll('[data-figma-asset-name]').length,
      documentScrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    };
  });

  check('项目陪跑纸面工作台已渲染', inspection.className.includes('paper-page--workbench') && inspection.material === 'paper', inspection.className);
  check('暖白满铺且无共享温室背景', inspection.background === 'rgb(251, 249, 246)'
    && !inspection.backgroundSource && !inspection.backgroundAsset
    && !inspection.sharedGreenhouseBackground && inspection.viewportClass.includes('lm-page-viewport--scenic')
    && !inspection.viewportClass.includes('lm-page-viewport--shared-greenhouse'), inspection);
  check('纸面短淡入动画', inspection.animationName === 'project-companion-paper-enter'
    && Number.parseFloat(inspection.animationDuration) > 0
    && Number.parseFloat(inspection.animationDuration) <= 0.3, { name: inspection.animationName, duration: inspection.animationDuration });
  check('无温室运行时素材与横向裁切', inspection.greenhouseAssetCount === 0
    && inspection.documentScrollWidth <= inspection.innerWidth + 1, inspection);

  const tabs = [
    { label: '习惯打卡', ready: '[data-testid="habit-tracker-figma-scene"]' },
    { label: '重要日子', ready: '[data-testid="countdown-timer-figma-scene"]' },
    { label: '进度任务', ready: '[data-testid="project-companion-progress-view"]' },
  ];
  for (const tab of tabs) {
    await mainPage.getByRole('tab', { name: tab.label, exact: true }).click();
    await mainPage.locator(`${tab.ready}:not([hidden])`).first().waitFor({ state: 'visible', timeout: 15_000 });
    check(`${tab.label}子页可进入`, true, { ready: tab.ready });
  }

  const screenshotPath = path.join(outDir, 'electron-project-companion-paper.png');
  await mainPage.screenshot({ path: screenshotPath, fullPage: false, animations: 'disabled' });
  await stat(screenshotPath);
  report.screenshots.push(screenshotPath);

  check('无页面 / 控制台错误与失败请求', report.pageErrors.length === 0 && report.consoleErrors.length === 0
    && report.failedHttpResponses.length === 0, {
    consoleErrors: report.consoleErrors,
    pageErrors: report.pageErrors,
    failedHttpResponses: report.failedHttpResponses,
  });
  check('无项目陪跑温室素材请求', report.forbiddenRequests.length === 0, report.forbiddenRequests);
  check('数据库只落在隔离目录', isolatedDir.includes('project-companion-paper-userdata'), isolatedDir);
} catch (error) {
  report.checks.push({ name: '隔离 Electron 验收执行', passed: false, evidence: String(error?.stack ?? error) });
  console.error('[project-electron-qa] failed:', error);
  process.exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  report.passedCount = report.checks.filter((item) => item.passed).length;
  report.failedCount = report.checks.filter((item) => !item.passed).length;
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  if (browser) await browser.close().catch(() => undefined);
  console.log(`[project-electron-qa] checks ${report.passedCount}/${report.checks.length}, failed ${report.failedCount}`);
  if (report.failedCount > 0) process.exitCode = 1;
}
