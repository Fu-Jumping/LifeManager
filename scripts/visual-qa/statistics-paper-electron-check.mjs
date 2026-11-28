import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const cdpPort = process.env.LM_PAPER_CDP_PORT ?? '9334';
const isolatedDir = process.env.LM_PAPER_USER_DATA_DIR
  ?? path.resolve('.design/statistics-paper-userdata');
const outputDir = path.resolve('artifacts/visual-qa/statistics-paper/electron');
const reportPath = path.join(outputDir, 'statistics-electron-check.json');

const checks = [];
const steps = [];
const consoleErrors = [];
const pageErrors = [];
const failedHttpResponses = [];
const forbiddenRequests = [];
const screenshots = [];
let browser;
let targetPage;
let targetContext;

const check = (name, passed, evidence) => {
  checks.push({ name, passed: Boolean(passed), evidence });
};
const step = (name, evidence) => {
  steps.push({ name, evidence });
};

const captureEntryAnimation = async (page) => page.evaluate(() => new Promise((resolve) => {
  window.__statisticsPaperEntry = null;
  const scene = document.querySelector('[data-testid="statistics-figma-scene"]');
  const capture = (element) => {
    const animations = (element?.getAnimations?.() ?? [])
      .map((animation) => ({
        name: animation.animationName ?? animation.effect?.getKeyframes?.()?.[0]?.animationName ?? '',
        duration: animation.effect?.getTiming?.()?.duration ?? 0,
      }));
    window.__statisticsPaperEntry = animations;
  };
  const observer = new MutationObserver(() => {
    const element = document.querySelector('[data-testid="statistics-figma-scene"]');
    if (element) {
      capture(element);
      observer.disconnect();
      resolve(window.__statisticsPaperEntry);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  if (scene) {
    capture(scene);
    observer.disconnect();
    resolve(window.__statisticsPaperEntry);
  }
  window.setTimeout(() => {
    observer.disconnect();
    resolve(window.__statisticsPaperEntry ?? []);
  }, 3000);
}));

const inspect = (page) => page.evaluate(() => {
  const scene = document.querySelector('[data-testid="statistics-figma-scene"]');
  const viewport = document.querySelector('[data-testid="lm-page-viewport"]');
  const layer = document.querySelector('[data-testid="lm-page-transition-layer"]');
  const root = document.documentElement;
  const style = scene ? getComputedStyle(scene) : null;
  const fontSample = [...document.querySelectorAll('[data-testid="statistics-figma-scene"] *')]
    .find((element) => element.children.length === 0 && /[\u4e00-\u9fa5]/.test(element.textContent ?? ''));
  return {
    sceneExists: Boolean(scene),
    surface: scene?.getAttribute('data-surface') ?? null,
    background: style?.backgroundColor ?? null,
    fontFamily: style?.fontFamily ?? null,
    sceneHasBackgroundSource: Boolean(scene?.getAttribute('data-background-source')),
    viewportClasses: viewport?.className ?? '',
    viewportOverflowY: viewport ? getComputedStyle(viewport).overflowY : null,
    // 负向守卫：以下 greenhouse 选择器/路径用于确认已删除的温室素材与装饰不再出现。
    sharedGreenhouseCount: document.querySelectorAll('[data-testid="lm-shared-greenhouse-background"]').length,
    pageKey: layer?.getAttribute('data-page-key') ?? null,
    transitionPhase: layer?.getAttribute('data-transition-phase') ?? null,
    categoryButtons: document.querySelectorAll('[data-testid="statistics-category-nav"] [role="tab"]').length,
    exportText: document.querySelector('[data-testid="statistics-export-button"]')?.textContent.trim() ?? null,
    fontCheck: {
      paper: document.fonts.check("13px 'Segoe UI'")
        && document.fonts.check("13px 'PingFang SC'")
        && document.fonts.check("13px 'Microsoft YaHei'"),
    },
    fontSampleText: fontSample?.textContent.trim() ?? null,
    fontSampleSelector: fontSample
      ? `${fontSample.tagName.toLowerCase()}.${fontSample.className || ''}`
      : null,
    documentHorizontalOverflow: root.scrollWidth > root.clientWidth + 1,
    sceneScrolls: Boolean(scene && scene.scrollHeight > scene.clientHeight + 1),
  };
});

const captureScreenshot = async (page, filename) => {
  await page.screenshot({ path: path.join(outputDir, filename), fullPage: false, animations: 'disabled' });
  screenshots.push(filename);
};

try {
  await mkdir(outputDir, { recursive: true });
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
  const contexts = browser.contexts();
  for (const context of contexts) {
    for (const page of context.pages()) {
      const url = page.url();
      if (!targetPage && (url.includes('5173') || url.includes('5174') || url.includes('5180'))) {
        targetPage = page;
        targetContext = context;
      }
    }
  }
  if (!targetPage && contexts[0]?.pages()?.length) {
    targetPage = contexts[0].pages()[0];
    targetContext = contexts[0];
  }
  if (!targetPage) throw new Error('未找到 LifeManager 主窗口页面');

  targetPage.on('pageerror', (error) => pageErrors.push(error.message));
  targetPage.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  targetPage.on('response', (response) => {
    if (response.status() >= 400) failedHttpResponses.push(`${response.status()} ${response.url()}`);
  });
  targetPage.on('request', (request) => {
    if (/figma-greenhouse[\\/]statistics/i.test(request.url())) forbiddenRequests.push(request.url());
  });

  await targetPage.setViewportSize({ width: 1220, height: 800 });
  await targetPage.getByTestId('sidebar-nav-4').click();
  await targetPage.getByTestId('statistics-figma-scene').waitFor({ state: 'visible', timeout: 30_000 });
  const entryAnimation = await captureEntryAnimation(targetPage);
  step('进入统计页入口动画采样', entryAnimation);
  const paperEnterAnimations = Array.isArray(entryAnimation)
    ? entryAnimation.filter((animation) => String(animation.name).includes('statistics-paper-enter'))
    : [];
  check('统计页使用纸面短淡入而非温室长过渡', paperEnterAnimations.every((animation) => Number(animation.duration) <= 300)
    && paperEnterAnimations.length > 0, entryAnimation);

  await targetPage.waitForTimeout(400);
  const overview = await inspect(targetPage);
  step('统计页纸面状态', overview);
  check('统计页仍为 scenic/full-bleed 且无共享温室背景', overview.sceneExists
    && overview.viewportClasses.includes('lm-page-viewport--scenic')
    && overview.sharedGreenhouseCount === 0
    && !overview.sceneHasBackgroundSource, overview);
  check('统计页为暖白纸面且页面不滚', overview.background === 'rgb(251, 249, 246)'
    && overview.viewportOverflowY === 'hidden'
    && !overview.sceneScrolls
    && !overview.documentHorizontalOverflow, overview);
  // 温室拆除后过渡相位机已移除；「无温室过渡相位」当前合同是 data-transition-phase 属性缺席。
  check('统计页切换无温室过渡相位', overview.pageKey === '4' && overview.transitionPhase == null, overview);
  check('统计页分类与导出入口可见', overview.categoryButtons === 5 && overview.exportText === '导出统计图', overview);
  check('纸面字体栈可用', overview.fontCheck.paper && overview.fontFamily?.includes('PingFang SC'), overview.fontCheck);
  await captureScreenshot(targetPage, 'electron-statistics-overview-1220x800.png');

  if (overview.fontSampleText) {
    const selector = overview.fontSampleSelector?.split('.')[0] ?? 'button';
    const cdp = await targetContext.newCDPSession(targetPage);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
    const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector });
    let fontNode = null;
    for (const nodeId of nodeIds) {
      const { node } = await cdp.send('DOM.describeNode', { nodeId, depth: -1 });
      const visit = (candidate) => {
        if (fontNode) return;
        if (candidate.nodeType === 3 && candidate.nodeValue?.includes(overview.fontSampleText)) {
          fontNode = { nodeId: candidate.nodeId, text: candidate.nodeValue };
          return;
        }
        for (const child of candidate.children ?? []) visit(child);
      };
      visit(node);
      if (fontNode) break;
    }
    const fonts = fontNode
      ? (await cdp.send('CSS.getPlatformFontsForNode', { nodeId: fontNode.nodeId })).fonts
        .map((font) => font.familyName)
      : [];
    const documentFontsCheck = await targetPage.evaluate(
      (text) => document.fonts.check('13px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif', text),
      overview.fontSampleText,
    );
    step('统计页平台字体采样', {
      selector,
      node: fontNode,
      fonts,
      documentFontsCheck,
      sample: overview.fontSampleText,
    });
    check('中文命中纸面字体而非 Nunito/Segoe UI', fonts.length > 0
      && fonts.every((font) => !/Nunito|Segoe UI|Arial/i.test(font))
      && documentFontsCheck, { fonts, documentFontsCheck });
    await cdp.detach();
  }

  const categoryCases = [
    ['专注与习惯', 'electron-statistics-focus-1220x800.png'],
    ['进度追踪', 'electron-statistics-progress-1220x800.png'],
    ['睡眠分析', 'electron-statistics-sleep-1220x800.png'],
    ['饮食健康', 'electron-statistics-diet-1220x800.png'],
  ];
  for (const [name, filename] of categoryCases) {
    await targetPage.getByRole('tab', { name, exact: true }).click();
    await targetPage.waitForTimeout(260);
    const state = await inspect(targetPage);
    check(`分类 ${name} 纸面状态`, state.background === 'rgb(251, 249, 246)'
      && state.sharedGreenhouseCount === 0
      && !state.documentHorizontalOverflow, state);
    await captureScreenshot(targetPage, filename);
  }

  await targetPage.getByTestId('sidebar-nav-7').click();
  await targetPage.getByTestId('calendar-paper-scene').waitFor({ state: 'attached', timeout: 30_000 });
  const calendarState = await targetPage.evaluate(() => ({
    pageKey: document.querySelector('[data-testid="lm-page-transition-layer"]')?.getAttribute('data-page-key'),
    sharedGreenhouseCount: document.querySelectorAll('[data-testid="lm-shared-greenhouse-background"]').length,
  }));
  step('非统计页回归状态', calendarState);
  // 温室拆除后共享温室背景整体移除；当前合同是共享背景节点数为 0。
  check('日历页无共享温室背景回归', calendarState.pageKey === '7' && calendarState.sharedGreenhouseCount === 0, calendarState);

  const dbPath = path.resolve(isolatedDir, 'lifemanager.db');
  step('隔离目录', { isolatedDir, dbPath });
  check('数据库落在隔离目录', isolatedDir.includes('.design') && dbPath.startsWith(path.resolve('.design')), { isolatedDir, dbPath });
  check('无页面错误', pageErrors.length === 0, pageErrors);
  check('无控制台错误', consoleErrors.length === 0, consoleErrors);
  check('无失败 HTTP 响应', failedHttpResponses.length === 0, failedHttpResponses);
  check('全程零统计温室素材请求', forbiddenRequests.length === 0, forbiddenRequests);
} catch (error) {
  check('Electron 检查流程执行完成', false, String(error?.stack ?? error));
  if (targetPage) {
    try {
      await captureScreenshot(targetPage, 'electron-statistics-failure.png');
    } catch {
      // 失败截图不可用时保留错误报告。
    }
  }
} finally {
  if (browser) await browser.close();
  const failedCheckCount = checks.filter((entry) => !entry.passed).length;
  const report = {
    startedAt: new Date().toISOString(),
    cdpPort,
    isolatedDir,
    checks,
    consoleErrors,
    pageErrors,
    failedHttpResponses,
    forbiddenRequests,
    screenshots,
    steps,
    finishedAt: new Date().toISOString(),
    failedCheckCount,
  };
  await mkdir(outputDir, { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`[statistics-electron-check] checks=${checks.length} failed=${failedCheckCount}`);
  if (failedCheckCount > 0) process.exitCode = 1;
}
