import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const outDir = path.resolve('artifacts/visual-qa/calendar-paper/electron');
const isolatedDir = path.resolve('.design/calendar-paper-userdata/final-dev-20261126-r5');
const cdpPort = process.env.LM_CALENDAR_CDP_PORT ?? '9341';
const appUrl = process.env.LM_CALENDAR_APP_URL ?? 'http://localhost:5176';
const report = {
  startedAt: new Date().toISOString(),
  isolatedDir,
  cdpPort,
  appUrl,
  checks: [],
  consoleErrors: [],
  pageErrors: [],
  failedRequests: [],
  forbiddenRequests: [],
  screenshots: [],
};

await mkdir(outDir, { recursive: true });
const check = (name, passed, evidence) => {
  report.checks.push({ name, passed: Boolean(passed), evidence });
  console.log(`[calendar-final-dev] ${passed ? 'PASS' : 'FAIL'} ${name}`);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let browser;
for (let attempt = 0; attempt < 60; attempt += 1) {
  try {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    break;
  } catch {
    await sleep(1000);
  }
}
if (!browser) throw new Error(`CDP unavailable on ${cdpPort}`);

try {
  const contexts = browser.contexts();
  const pages = contexts.flatMap((context) => context.pages());
  const page = pages.find((candidate) => candidate.url().startsWith(appUrl)) ?? pages[0];
  if (!page) throw new Error('No Electron renderer page found');
  // 与其余纸面验收一致的种子：避免重新导航时开机启动画面拦截点击（见 GUARDRAILS CDP 链路）。
  for (const context of contexts) {
    await context.addInitScript(() => { sessionStorage.setItem('splashShown', 'true'); });
  }

  page.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  page.on('requestfailed', (request) => report.failedRequests.push({ url: request.url(), error: request.failure()?.errorText }));
  page.on('request', (request) => {
    // 负向守卫：以下 greenhouse 选择器/路径用于确认已删除的温室素材与装饰不再出现。
    if (/figma-greenhouse[\\/]calendar|calendar-figma-(scene|toolbar)/i.test(request.url())) {
      report.forbiddenRequests.push(request.url());
    }
  });

  await page.getByTestId('sidebar-nav-1').click();
  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 60_000 });

  await page.evaluate(() => {
    window.__lmCalendarFinalEntry?.stop?.();
    const capture = { beforeScenePresent: false, samples: [], stop: null };
    window.__lmCalendarFinalEntry = capture;
    const record = () => {
      const scene = document.querySelector('[data-testid="calendar-paper-scene"]');
      if (!scene || capture.samples.length >= 90) return;
      const style = getComputedStyle(scene);
      capture.samples.push({
        at: performance.now(),
        animationName: style.animationName,
        animationDuration: style.animationDuration,
        opacity: style.opacity,
      });
    };
    capture.beforeScenePresent = Boolean(document.querySelector('[data-testid="calendar-paper-scene"]'));
    const observer = new MutationObserver(record);
    observer.observe(document.body, { childList: true, subtree: true });
    let frame = requestAnimationFrame(function tick() {
      record();
      frame = requestAnimationFrame(tick);
    });
    capture.stop = () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      const result = { beforeScenePresent: capture.beforeScenePresent, samples: capture.samples };
      delete window.__lmCalendarFinalEntry;
      return result;
    };
  });

  await page.getByTestId('sidebar-nav-7').click();
  await page.getByTestId('calendar-paper-scene').waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForTimeout(250);
  const animation = await page.evaluate(() => window.__lmCalendarFinalEntry.stop());

  const inspection = await page.evaluate(() => {
    const scene = document.querySelector('[data-testid="calendar-paper-scene"]');
    const pageElement = document.querySelector('[data-testid="calendar-paper-page"]');
    const toolbar = document.querySelector('[data-testid="calendar-paper-toolbar"]');
    const root = document.documentElement;
    const sceneStyle = scene ? getComputedStyle(scene) : null;
    const pageStyle = pageElement ? getComputedStyle(pageElement) : null;
    return {
      scene: Boolean(scene),
      sceneBackground: sceneStyle?.backgroundColor,
      sceneAnimationName: sceneStyle?.animationName,
      sceneAnimationDuration: sceneStyle?.animationDuration,
      sceneOverflowY: sceneStyle?.overflowY,
      pageWidth: pageElement?.getBoundingClientRect().width,
      pagePaddingLeft: pageStyle?.paddingLeft,
      pagePaddingRight: pageStyle?.paddingRight,
      pageScrollTop: pageElement?.scrollTop,
      pageScrollHeight: pageElement?.scrollHeight,
      pageClientHeight: pageElement?.clientHeight,
      toolbarButtons: toolbar?.querySelectorAll('button').length ?? 0,
      weekdays: document.querySelectorAll('[data-testid="calendar-paper-weekday-header"]').length,
      sharedGreenhouse: document.querySelectorAll('[data-testid="lm-shared-greenhouse-background"]').length,
      scenic: document.querySelector('[data-testid="lm-page-viewport"]')?.classList.contains('lm-page-viewport--scenic') ?? false,
      transitionPageKey: document.querySelector('[data-testid="lm-page-transition-layer"]')?.getAttribute('data-page-key'),
      transitionPhase: document.querySelector('[data-testid="lm-page-transition-layer"]')?.getAttribute('data-transition-phase'),
      imageCount: scene?.querySelectorAll('img').length ?? 0,
      oldClassCount: scene?.querySelectorAll('[class*="calendar-figma-"]').length ?? 0,
      horizontalOverflow: root.scrollWidth > root.clientWidth + 1 || document.body.scrollWidth > document.body.clientWidth + 1,
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  });

  const durationMs = animation.samples.find((sample) => sample.animationName === 'calendar-paper-enter')?.animationDuration === '0.18s'
    ? 180
    : null;
  check('从 Home 进入 Calendar 前场景不存在', animation.beforeScenePresent === false, animation.beforeScenePresent);
  check('纸面短淡入为 180ms', durationMs === 180 && animation.samples.length > 0, { durationMs, sampleCount: animation.samples.length });
  check('暖白场景、16px 内边距与 1500px 上限', inspection.scene
    && inspection.sceneBackground === 'rgb(251, 249, 246)'
    && inspection.pageWidth <= 1500
    && inspection.pagePaddingLeft === '16px'
    && inspection.pagePaddingRight === '16px', inspection);
  check('页面不滚且无横向裁切', inspection.pageScrollTop === 0
    && inspection.pageScrollHeight <= inspection.pageClientHeight + 1
    && !inspection.horizontalOverflow, inspection);
  check('八入口与七天表头完整', inspection.toolbarButtons === 8 && inspection.weekdays === 7, inspection);
  // 温室拆除后过渡相位机已移除；「无温室过渡」当前合同是 data-transition-phase 属性缺席。
  check('保留 scenic、移除共享温室并立即结束过渡', inspection.scenic
    && inspection.sharedGreenhouse === 0
    && inspection.transitionPageKey === '7'
    && inspection.transitionPhase == null, inspection);
  check('无日历贴图与旧 Figma 类', inspection.imageCount === 0 && inspection.oldClassCount === 0, inspection);
  check('无页面、控制台、失败请求或温室素材请求', report.pageErrors.length === 0
    && report.consoleErrors.length === 0
    && report.failedRequests.length === 0
    && report.forbiddenRequests.length === 0, {
      pageErrors: report.pageErrors,
      consoleErrors: report.consoleErrors,
      failedRequests: report.failedRequests,
      forbiddenRequests: report.forbiddenRequests,
    });

  const screenshotPath = path.join(outDir, 'final-dev-r5-calendar.png');
  await page.screenshot({ path: screenshotPath, fullPage: false });
  report.screenshots.push(screenshotPath);
  report.animation = animation;
  report.inspection = inspection;
  report.finishedAt = new Date().toISOString();
  report.checkCount = report.checks.length;
  report.failedCheckCount = report.checks.filter((item) => !item.passed).length;
  await writeFile(path.join(outDir, 'final-dev-r5-smoke.json'), `${JSON.stringify(report, null, 2)}\n`);
  if (report.failedCheckCount > 0) process.exitCode = 1;
} finally {
  await browser.close();
}
