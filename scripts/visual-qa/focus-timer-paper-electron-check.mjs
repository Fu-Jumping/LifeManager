import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const outDir = path.resolve('artifacts/visual-qa/focus-timer-paper/electron');
const cdpPort = process.env.LM_FOCUS_CDP_PORT ?? '9343';
const report = {
  startedAt: new Date().toISOString(),
  cdpPort,
  checks: [],
  screenshots: [],
  consoleErrors: [],
  pageErrors: [],
  failedHttpResponses: [],
  forbiddenRequests: [],
};
await mkdir(outDir, { recursive: true });

const check = (name, passed, evidence) => {
  report.checks.push({ name, passed: Boolean(passed), evidence });
  console.log(`[focus-paper-electron] ${passed ? 'PASS' : 'FAIL'} ${name}`);
};

let browser;
try {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
  const contexts = browser.contexts();
  const page = contexts.flatMap((context) => context.pages())
    .find((candidate) => !candidate.url().includes('focusFloating=1')
      && !candidate.url().startsWith('devtools://'));
  if (!page) throw new Error('No main Electron window found over CDP');
  page.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) report.failedHttpResponses.push(`${response.status()} ${response.url()}`);
  });
  page.on('request', (request) => {
    // 负向守卫：以下 greenhouse 选择器/路径用于确认已删除的温室素材与装饰不再出现。
    if (/figma-greenhouse[\\/]focus/i.test(request.url())
      && !/[?&](import|url)(?:=|&|$)/i.test(request.url())) {
      report.forbiddenRequests.push(request.url());
    }
  });

  await page.getByTestId('sidebar-nav-3').click();
  await page.getByTestId('focus-paper-scene').waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForTimeout(400);

  const evidence = await page.evaluate(() => {
    const style = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const computed = getComputedStyle(element);
      return {
        backgroundColor: computed.backgroundColor,
        color: computed.color,
        borderRadius: computed.borderRadius,
        boxShadow: computed.boxShadow,
        backdropFilter: computed.backdropFilter,
        animationName: computed.animationName,
        animationDuration: computed.animationDuration,
      };
    };
    const time = document.querySelector('.focus-main-card__time');
    return {
      scene: style('[data-testid="focus-paper-scene"]'),
      mainCard: style('[data-testid="focus-main-card"]'),
      time: style('.focus-main-card__time'),
      timeOverflow: time ? { clientWidth: time.clientWidth, scrollWidth: time.scrollWidth } : null,
      sharedGreenhouseCount: document.querySelectorAll('[data-testid="lm-shared-greenhouse-background"]').length,
      greenhouseImgCount: document.querySelectorAll('[data-testid="focus-paper-scene"] img').length,
      transitionLayerClass: document.querySelector('[data-testid="lm-page-transition-layer"]')?.className ?? '',
      viewportClass: document.querySelector('[data-testid="lm-page-viewport"]')?.className ?? '',
    };
  });

  check('进入专注页为暖白纸面', evidence.scene?.backgroundColor === 'rgb(251, 249, 246)', evidence.scene);
  check('180ms 纸面淡入，非 1800ms 温室过渡', evidence.scene?.animationName === 'focus-paper-enter'
    && evidence.scene?.animationDuration === '0.18s', evidence.scene);
  check('主计时卡为白底 12px 无阴影/模糊', evidence.mainCard?.backgroundColor === 'rgb(255, 255, 255)'
    && evidence.mainCard?.borderRadius === '12px'
    && evidence.mainCard?.boxShadow === 'none'
    && evidence.mainCard?.backdropFilter === 'none', evidence.mainCard);
  check('计时数字不截断', evidence.timeOverflow
    && evidence.timeOverflow.scrollWidth <= evidence.timeOverflow.clientWidth + 1, evidence.timeOverflow);
  check('保留 scenic/full-bleed 且无共享温室背景', evidence.viewportClass.includes('lm-page-viewport--scenic')
    && evidence.sharedGreenhouseCount === 0
    && !evidence.transitionLayerClass.includes('shared-greenhouse'), {
    viewportClass: evidence.viewportClass,
    transitionLayerClass: evidence.transitionLayerClass,
    sharedGreenhouseCount: evidence.sharedGreenhouseCount,
  });
  check('场景内无温室图片贴图', evidence.greenhouseImgCount === 0, evidence.greenhouseImgCount);
  check('无真实温室素材请求', report.forbiddenRequests.length === 0, report.forbiddenRequests);
  check('无页面/控制台/HTTP 错误', report.pageErrors.length === 0
    && report.consoleErrors.length === 0 && report.failedHttpResponses.length === 0, {
    pageErrors: report.pageErrors,
    consoleErrors: report.consoleErrors,
    failedHttpResponses: report.failedHttpResponses,
  });

  const screenshotPath = path.join(outDir, 'electron-focus-paper-1220x800.png');
  await page.setViewportSize({ width: 1220, height: 800 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: screenshotPath, animations: 'disabled' });
  report.screenshots.push(screenshotPath);
} catch (error) {
  report.error = error instanceof Error ? error.stack || error.message : String(error);
  check('Electron 验收执行', false, report.error);
} finally {
  if (browser) await browser.close();
  report.completedAt = new Date().toISOString();
  report.checkCount = report.checks.length;
  report.failedCheckCount = report.checks.filter((entry) => !entry.passed).length;
  await writeFile(path.join(outDir, 'electron-check.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    checkCount: report.checkCount,
    failedCheckCount: report.failedCheckCount,
    screenshots: report.screenshots.length,
  }, null, 2));
  if (report.failedCheckCount > 0) process.exitCode = 1;
}
