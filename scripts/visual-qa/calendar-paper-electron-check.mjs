import { chromium } from '@playwright/test';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const outDir = path.resolve('artifacts/visual-qa/calendar-paper/electron');
const isolatedDir = path.resolve('.design/calendar-paper-userdata/electron-final-20261126-r5');
const cdpPort = process.env.LM_CALENDAR_CDP_PORT ?? '9341';
const appUrl = process.env.LM_CALENDAR_APP_URL ?? 'http://localhost:5176';
const reportPath = path.join(outDir, 'electron-check.json');
const report = {
  startedAt: new Date().toISOString(),
  isolatedDir,
  cdpPort,
  appUrl,
  checks: [],
  steps: [],
  consoleErrors: [],
  pageErrors: [],
  failedHttpResponses: [],
  forbiddenRequests: [],
  screenshots: [],
};

await mkdir(outDir, { recursive: true });
const check = (name, passed, evidence) => {
  report.checks.push({ name, passed: Boolean(passed), evidence });
  console.log(`[calendar-electron-qa] ${passed ? 'PASS' : 'FAIL'} ${name}`);
};
const step = (name, evidence = {}) => {
  report.steps.push({ name, at: new Date().toISOString(), ...evidence });
  console.log(`[calendar-electron-qa] ${name}`, JSON.stringify(evidence));
};
const parseDurationMs = (value) => {
  const match = String(value ?? '').trim().match(/^([\d.]+)(ms|s)$/);
  return match ? Number(match[1]) * (match[2] === 's' ? 1000 : Number.NaN) : Number.NaN;
};

const captureEntryAnimation = async (page) => {
  const key = '__lmCalendarPaperEntryCapture';
  await page.evaluate((captureKey) => {
    window[captureKey]?.stop?.();
    const capture = { beforeScenePresent: false, samples: [], stop: null };
    window[captureKey] = capture;
    const record = () => {
      const scene = document.querySelector('[data-testid="calendar-paper-scene"]');
      if (!scene || capture.samples.length >= 90) return;
      const style = getComputedStyle(scene);
      capture.samples.push({
        at: performance.now(),
        animationName: style.animationName,
        animationDuration: style.animationDuration,
        opacity: style.opacity,
        animations: scene.getAnimations().map((animation) => ({
          animationName: animation.animationName,
          durationMs: Number(animation.effect?.getComputedTiming?.().duration),
          playState: animation.playState,
        })),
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
      delete window[captureKey];
      return result;
    };
  }, key);
  await page.getByTestId('sidebar-nav-7').click();
  await page.getByTestId('calendar-paper-scene').waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForTimeout(80);
  return page.evaluate((captureKey) => window[captureKey].stop(), key);
};

const inspect = (page) => page.evaluate(() => {
  const describe = (element) => {
    if (!element) return null;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return {
      backgroundColor: style.backgroundColor,
      fontFamily: style.fontFamily,
      animationName: style.animationName,
      animationDuration: style.animationDuration,
      backdropFilter: style.backdropFilter,
      boxShadow: style.boxShadow,
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      paddingLeft: style.paddingLeft,
      paddingRight: style.paddingRight,
      x: rect.x, y: rect.y, left: rect.left, width: rect.width, height: rect.height,
      right: rect.right, bottom: rect.bottom,
      clientWidth: element.clientWidth, clientHeight: element.clientHeight,
      scrollWidth: element.scrollWidth, scrollHeight: element.scrollHeight,
      scrollTop: element.scrollTop,
    };
  };
  const select = (selector) => describe(document.querySelector(selector));
  const scene = document.querySelector('[data-testid="calendar-paper-scene"]');
  const toolbar = document.querySelector('[data-testid="calendar-paper-toolbar"]');
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const scrollable = scene ? [...scene.querySelectorAll('*')].filter((element) => {
    const css = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0
      && /(auto|scroll)/.test(`${css.overflowX} ${css.overflowY}`)
      && (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1);
  }).map((element) => ({
    className: String(element.className),
    testId: element.getAttribute('data-testid'),
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  })) : [];
  return {
    theme: root.getAttribute('data-theme'),
    accent: style.getPropertyValue('--lm-paper-accent').trim(),
    background: style.getPropertyValue('--lm-paper-bg').trim(),
    scene: select('[data-testid="calendar-paper-scene"]'),
    page: select('[data-testid="calendar-paper-page"]'),
    toolbar: select('[data-testid="calendar-paper-toolbar"]'),
    weekBoard: select('[data-testid="calendar-paper-week-board"]'),
    weekView: select('[data-testid="week-view-shell"]'),
    allDayRow: select('[data-testid="week-view-all-day-row"]'),
    timeGrid: select('[data-testid="week-view-time-grid-scroll"]'),
    courseBlock: select('.week-view-course-block'),
    taskBlock: select('.week-view-task-block'),
    currentTime: select('[data-testid="calendar-paper-current-time"]'),
    weekdayCount: document.querySelectorAll('[data-testid="calendar-paper-weekday-header"]').length,
    todayCount: document.querySelectorAll('[data-testid="calendar-paper-date-badge"][aria-current="date"]').length,
    imageCount: scene?.querySelectorAll('img').length ?? 0,
    oldClassCount: scene?.querySelectorAll('[class*="calendar-figma-"]').length ?? 0,
    // 负向守卫：以下 greenhouse 选择器/路径用于确认已删除的温室素材与装饰不再出现。
    sharedBackgroundCount: document.querySelectorAll('[data-testid="lm-shared-greenhouse-background"]').length,
    scenicViewport: document.querySelector('[data-testid="lm-page-viewport"]')?.classList.contains('lm-page-viewport--scenic') ?? false,
    transitionPageKey: document.querySelector('[data-testid="lm-page-transition-layer"]')?.getAttribute('data-page-key'),
    transitionPhase: document.querySelector('[data-testid="lm-page-transition-layer"]')?.getAttribute('data-transition-phase'),
    documentWidth: root.clientWidth,
    documentHeight: root.clientHeight,
    horizontalOverflow: root.scrollWidth > root.clientWidth + 1 || document.body.scrollWidth > document.body.clientWidth + 1,
    toolbarButtons: toolbar ? [...toolbar.querySelectorAll('button')].map((button) => ({
      label: button.getAttribute('aria-label') || button.textContent.trim(),
      ...describe(button),
    })) : [],
    scrollable,
  };
});

const assertCalendar = (inspection, viewport) => {
  const scope = `Electron 日历 ${viewport.width}x${viewport.height}`;
  const requiredLabels = ['上一周', '今天', '下一周', 'AI 助手', '新建任务', '课程管理', '本周总结', '学期设置'];
  check(`${scope}: 暖白纸面与工作台`, inspection.scene?.backgroundColor === 'rgb(251, 249, 246)'
    && inspection.page?.width <= 1500
    && Number.parseFloat(inspection.page?.paddingLeft) === 16
    && Number.parseFloat(inspection.page?.paddingRight) === 16, inspection);
  // 温室拆除后过渡相位机已移除；「无温室过渡」当前合同是 data-transition-phase 属性缺席。
  check(`${scope}: scenic 保留且共享温室移除`, inspection.scenicViewport
    && inspection.sharedBackgroundCount === 0
    && inspection.transitionPageKey === '7'
    && inspection.transitionPhase == null, inspection);
  check(`${scope}: 页面不滚且无横向裁切`, !inspection.horizontalOverflow
    && ['scene', 'page', 'weekBoard', 'weekView'].every((key) => {
      const item = inspection[key];
      return item && item.overflowY === 'hidden' && item.scrollHeight <= item.clientHeight + 1;
    }), inspection);
  check(`${scope}: 周视图核心完整`, inspection.weekdayCount === 7
    && inspection.todayCount === 1
    && ['toolbar', 'weekBoard', 'allDayRow', 'timeGrid', 'courseBlock', 'taskBlock', 'currentTime']
      .every((key) => inspection[key]?.width > 0 && inspection[key]?.height > 0), inspection);
  check(`${scope}: 工具栏八入口不裁切`, requiredLabels.every((label) => (
    inspection.toolbarButtons.some((button) => button.label === label
      && button.left >= inspection.toolbar.left - 1 && button.right <= inspection.toolbar.right + 1)
  )), inspection.toolbarButtons);
  check(`${scope}: 时间网格内部滚动与白名单`, inspection.timeGrid?.scrollHeight > inspection.timeGrid?.clientHeight
    && inspection.scrollable.every((item) => item.testId === 'week-view-time-grid-scroll'
      || item.className.includes('week-view-all-day-cell__scroll')), inspection.scrollable);
  check(`${scope}: 无日历贴图和旧 Figma 类`, inspection.imageCount === 0 && inspection.oldClassCount === 0, {
    imageCount: inspection.imageCount, oldClassCount: inspection.oldClassCount,
  });
  check(`${scope}: 课程与任务使用非玻璃浅底`, Boolean(inspection.courseBlock)
    && Boolean(inspection.taskBlock)
    && inspection.courseBlock.backdropFilter === 'none'
    && inspection.taskBlock.backdropFilter === 'none'
    && inspection.courseBlock.backgroundColor !== inspection.weekBoard.backgroundColor
    && inspection.taskBlock.backgroundColor !== inspection.weekBoard.backgroundColor, {
      course: inspection.courseBlock, task: inspection.taskBlock,
    });
};

const setElectronViewport = async (page, width, height) => {
  await page.setViewportSize({ width, height });
  await page.waitForFunction(({ width, height }) => (
    window.innerWidth === width && window.innerHeight === height
  ), { width, height }, { timeout: 15_000 });
};

const verifyWeeklyReviewModal = async (page) => {
  await setElectronViewport(page, 1220, 520);
  await page.getByTestId('calendar-open-weekly-review').click();
  await page.getByTestId('weekly-reflection-launcher-modal').waitFor({ state: 'visible', timeout: 30_000 });
  await page.getByTestId('weekly-reflection-open-handwritten').click();
  const modal = page.locator('.calendar-paper-review-modal');
  await modal.waitFor({ state: 'visible', timeout: 30_000 });
  await page.getByTestId('weekly-reflection-launcher-modal').getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByTestId('weekly-reflection-launcher-modal').waitFor({ state: 'hidden' });
  await modal.waitFor({ state: 'visible' });
  const evidence = await modal.evaluate((element) => {
    const shell = element.querySelector('.ant-modal-container') ?? element.closest('.ant-modal-container') ?? element;
    const footer = element.querySelector('.ant-modal-footer');
    const shellRect = shell.getBoundingClientRect();
    const footerBefore = footer?.getBoundingClientRect().top ?? null;
    const describeLayout = (candidate) => {
      if (!candidate) return null;
      const css = getComputedStyle(candidate);
      const rect = candidate.getBoundingClientRect();
      return {
        tagName: candidate.tagName,
        className: String(candidate.className),
        clientHeight: candidate.clientHeight,
        scrollHeight: candidate.scrollHeight,
        clientWidth: candidate.clientWidth,
        scrollWidth: candidate.scrollWidth,
        scrollTop: candidate.scrollTop,
        display: css.display,
        overflowX: css.overflowX,
        overflowY: css.overflowY,
        flex: css.flex,
        minHeight: css.minHeight,
        height: css.height,
        maxHeight: css.maxHeight,
        top: rect.top,
        bottom: rect.bottom,
      };
    };
    const overflowCandidates = [...element.querySelectorAll('*')].filter((candidate) => {
      const css = getComputedStyle(candidate);
      return /(auto|scroll)/.test(`${css.overflowX} ${css.overflowY}`);
    }).map(describeLayout);
    const layoutEvidence = {
      shell: describeLayout(shell),
      body: describeLayout(element.querySelector('.ant-modal-body')),
      layout: describeLayout(element.querySelector('.calendar-paper-review-layout')),
      content: describeLayout(element.querySelector('.calendar-paper-review-layout__content')),
      preview: describeLayout(element.querySelector('.calendar-paper-review-layout__preview')),
      footer: describeLayout(footer),
      overflowCandidates,
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
    const scrollAreas = [...element.querySelectorAll('*')].filter((candidate) => {
      const css = getComputedStyle(candidate);
      return /(auto|scroll)/.test(`${css.overflowX} ${css.overflowY}`)
        && candidate.clientHeight > 0
        && (candidate.scrollHeight > candidate.clientHeight + 1 || candidate.scrollWidth > candidate.clientWidth + 1);
    }).map((candidate) => {
      const before = candidate.scrollTop;
      candidate.scrollTop = Math.min(candidate.scrollHeight - candidate.clientHeight, 120);
      const after = candidate.scrollTop;
      candidate.scrollTop = before;
      return { className: String(candidate.className), before, after };
    });
    return {
      launcherHidden: document.querySelector('[data-testid="weekly-reflection-launcher-modal"]')?.checkVisibility() !== true,
      topmostReview: [...document.querySelectorAll('.ant-modal')].filter((candidate) => candidate.checkVisibility()).at(-1)?.classList.contains('calendar-paper-review-modal') ?? false,
      shellLeft: shellRect.left, shellRight: shellRect.right,
      shellScrollWidth: shell.scrollWidth, shellClientWidth: shell.clientWidth,
      shellBackground: getComputedStyle(shell).backgroundColor,
      backdropFilter: getComputedStyle(shell).backdropFilter,
      decorations: element.querySelectorAll('.greenhouse-modal__texture, .greenhouse-modal__mist-layer, .greenhouse-modal__specular-layer, .greenhouse-modal__condensation-layer, .greenhouse-modal__vine').length,
      footerSeparate: Boolean(footerBefore !== null && footerBefore >= shellRect.top),
      footerBefore, footerAfter: footer?.getBoundingClientRect().top ?? null,
      scrollAreas,
      layoutEvidence,
    };
  });
  check('真实 Electron 周复盘: 白色无玻璃且无温室装饰', evidence.shellBackground === 'rgb(255, 255, 255)'
    && evidence.backdropFilter === 'none' && evidence.decorations === 0, evidence);
  check('真实 Electron 周复盘: 弹窗无横向或视口纵向裁切', evidence.shellLeft >= -1
    && evidence.shellRight <= page.viewportSize().width + 1
    && evidence.shellScrollWidth <= evidence.shellClientWidth + 1
    && evidence.layoutEvidence.shell.bottom <= page.viewportSize().height + 1, evidence);
  check('真实 Electron 周复盘: 手写复盘为当前最上层且启动器已关闭', evidence.launcherHidden && evidence.topmostReview, {
    launcherHidden: evidence.launcherHidden, topmostReview: evidence.topmostReview,
  });
  check('真实 Electron 周复盘: 内容真实内部滚动', evidence.scrollAreas.some((item) => item.after > item.before), {
    scrollAreas: evidence.scrollAreas,
    layoutEvidence: evidence.layoutEvidence,
  });
  check('真实 Electron 周复盘: 固定底部滚动不移动', evidence.footerSeparate
    && Math.abs(evidence.footerAfter - evidence.footerBefore) < 1, evidence);
  const screenshotSession = await page.context().newCDPSession(page);
  try {
    const { data } = await screenshotSession.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const screenshotPath = path.join(outDir, 'electron-weekly-review-1220x520.png');
    await writeFile(screenshotPath, Buffer.from(data, 'base64'));
    report.screenshots.push({ path: screenshotPath, protocol: 'CDP Page.captureScreenshot', modal: 'weekly-review' });
  } finally {
    await screenshotSession.detach();
  }
  await modal.locator('.ant-modal-close').click();
  await modal.waitFor({ state: 'hidden' });
  await setElectronViewport(page, 1220, 800);
};

const capturePlatformFonts = async (page) => {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('DOM.enable');
    await session.send('CSS.enable');
    const { root } = await session.send('DOM.getDocument', { depth: 0 });
    const { nodeIds } = await session.send('DOM.querySelectorAll', {
      nodeId: root.nodeId,
      selector: '[data-testid="calendar-paper-toolbar"] .calendar-paper-toolbar__semester',
    });
    let textNode = null;
    for (const nodeId of nodeIds) {
      const { node } = await session.send('DOM.describeNode', { nodeId, depth: -1 });
      const visit = (candidate) => {
        if (textNode) return;
        if (candidate.nodeType === 3 && candidate.nodeValue?.trim()) {
          textNode = { backendNodeId: candidate.backendNodeId, text: candidate.nodeValue };
          return;
        }
        for (const child of candidate.children ?? []) visit(child);
      };
      visit(node);
    }
    if (!textNode) throw new Error('CDP 未找到日历工具栏中文标题');
    const { nodeIds: [frontendNodeId] } = await session.send('DOM.pushNodesByBackendIdsToFrontend', {
      backendNodeIds: [textNode.backendNodeId],
    });
    const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId: frontendNodeId });
    return {
      protocol: 'CSS.getPlatformFontsForNode',
      node: textNode,
      fonts: fonts.map((font) => ({
        familyName: font.familyName,
        postScriptName: font.postScriptName,
        isCustomFont: font.isCustomFont,
        glyphCount: font.glyphCount,
      })),
    };
  } finally {
    await session.detach();
  }
};

let browser;
let page;
try {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
  const context = browser.contexts()[0];
  page = context.pages().find((candidate) => candidate.url().startsWith('http://localhost:5176'))
    ?? context.pages().find((candidate) => candidate.url().startsWith('http'));
  if (!page) throw new Error('Electron 页面不存在');
  // 与其余纸面验收一致的种子：避免重新导航时开机启动画面拦截点击（见 GUARDRAILS CDP 链路）。
  await context.addInitScript(() => { sessionStorage.setItem('splashShown', 'true'); });
  page.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  page.on('response', (response) => {
    if (response.status() >= 400) report.failedHttpResponses.push({ status: response.status(), url: response.url() });
  });
  page.on('request', (request) => {
    if (/figma-greenhouse[\\/]calendar/i.test(request.url())) report.forbiddenRequests.push(request.url());
  });

  await page.getByTestId('sidebar-nav-1').click();
  await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 60_000 });
  const animation = await captureEntryAnimation(page);
  const targetAnimation = animation.samples.flatMap((sample) => sample.animations)
    .find((item) => item.animationName === 'calendar-paper-enter');
  const computed = animation.samples.find((sample) => sample.animationName.split(',').map((name) => name.trim()).includes('calendar-paper-enter'));
  const durationMs = targetAnimation?.durationMs ?? parseDurationMs(computed?.animationDuration);
  step('真实导航: 日历纸面短淡入捕获', animation);
  check('真实导航: 180ms 纸面淡入且非 1800ms', !animation.beforeScenePresent
    && targetAnimation?.animationName === 'calendar-paper-enter'
    && durationMs === 180, { durationMs, targetAnimation, sampleCount: animation.samples.length });

  await page.clock.install({ time: new Date('2026-05-10T09:00:00+08:00') });
  await page.goto(`${appUrl}/?lmVisualPage=calendar`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.getByTestId('calendar-paper-scene').waitFor({ state: 'visible', timeout: 60_000 });
  await page.evaluate(async () => {
    localStorage.setItem('sidebarCollapsed', 'false');
    await document.fonts.ready;
  });
  const viewports = [
    { width: 1220, height: 800 },
    { width: 1180, height: 860 },
    { width: 1920, height: 1080 },
  ];
  for (const viewport of viewports) {
    await setElectronViewport(page, viewport.width, viewport.height);
    await page.waitForTimeout(250);
    const inspection = await inspect(page);
    step(`Electron 内容视口: ${viewport.width}x${viewport.height}`, inspection);
    assertCalendar(inspection, viewport);
    const timeGrid = page.getByTestId('week-view-time-grid-scroll');
    await timeGrid.evaluate((element) => { element.scrollTop = 480; });
    const scrollEvidence = await timeGrid.evaluate((element) => ({
      scrollTop: element.scrollTop,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
      pageScrollTop: document.scrollingElement?.scrollTop ?? 0,
    }));
    check(`Electron 日历 ${viewport.width}x${viewport.height}: 时间网格真实滚动且页面不动`,
      scrollEvidence.scrollTop > 0 && scrollEvidence.pageScrollTop === 0, scrollEvidence);
    await timeGrid.evaluate((element) => { element.scrollTop = 0; });
    const filename = `electron-calendar-${viewport.width}x${viewport.height}.png`;
    const screenshotSession = await page.context().newCDPSession(page);
    let screenshotPath;
    try {
      const { data } = await screenshotSession.send('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: false,
      });
      screenshotPath = path.join(outDir, filename);
      await writeFile(screenshotPath, Buffer.from(data, 'base64'));
    } finally {
      await screenshotSession.detach();
    }
    report.screenshots.push({ viewport, path: screenshotPath, protocol: 'CDP Page.captureScreenshot' });
  }

  await setElectronViewport(page, 1220, 800);
  await verifyWeeklyReviewModal(page);

  const fontEvidence = await capturePlatformFonts(page);
  const families = fontEvidence.fonts.map((font) => font.familyName);
  const allowed = /Segoe UI|PingFang SC|Microsoft YaHei/i;
  check('真实 Electron: 中文实际命中纸面字体', fontEvidence.fonts.length > 0
    && fontEvidence.fonts.every((font) => font.glyphCount > 0 && allowed.test(font.familyName)), {
      ...fontEvidence,
      families,
    });

  const themes = [
    { key: 'emerald', accent: '#2A8851' },
    { key: 'sunrise', accent: '#D98B16' },
    { key: 'sunset', accent: '#7950C9' },
    { key: 'mist', accent: '#5E6C7D' },
    { key: 'sky', accent: '#1688BE' },
  ];
  const originalSettings = await page.evaluate(() => window.electronAPI.dbRead().then((db) => db.settings));
  for (const theme of themes) {
    await page.evaluate(async ({ key }) => {
      const db = await window.electronAPI.dbRead();
      await window.electronAPI.dbUpdate('settings', {
        ...db.settings,
        general: { ...db.settings.general, theme: key },
      });
    }, theme);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByTestId('calendar-paper-scene').waitFor({ state: 'visible', timeout: 60_000 });
    await page.waitForFunction((key) => document.documentElement.dataset.theme === key, theme.key);
    const themeInspection = await inspect(page);
    const persistedTheme = await page.evaluate(() => window.electronAPI.dbRead()
      .then((db) => db.settings?.general?.theme));
    check(`真实 Electron 主题 ${theme.key}: accent 跟随且持久化`, themeInspection.theme === theme.key
      && themeInspection.accent.toUpperCase() === theme.accent && persistedTheme === theme.key, {
        theme: themeInspection.theme, accent: themeInspection.accent, persistedTheme,
      });
  }
  await page.evaluate(async (settings) => {
    await window.electronAPI.dbUpdate('settings', settings);
  }, originalSettings);

  const dbPath = path.join(isolatedDir, 'lifemanager.db');
  let databaseEvidence;
  try {
    const info = await stat(dbPath);
    databaseEvidence = { path: dbPath, exists: true, size: info.size };
  } catch {
    databaseEvidence = { path: dbPath, exists: false };
  }
  check('隔离 Electron: 数据库仅位于指定目录', databaseEvidence.exists, databaseEvidence);
  check('隔离 Electron: 无页面错误', report.pageErrors.length === 0, report.pageErrors);
  check('隔离 Electron: 无控制台错误', report.consoleErrors.length === 0, report.consoleErrors);
  check('隔离 Electron: 无 HTTP 失败', report.failedHttpResponses.length === 0, report.failedHttpResponses);
  check('隔离 Electron: 无日历温室素材请求', report.forbiddenRequests.length === 0, report.forbiddenRequests);
} catch (error) {
  report.error = String(error?.stack ?? error);
  check('隔离 Electron: 执行完成', false, report.error);
  if (page && !page.isClosed()) {
    report.failureScreenshot = path.join(outDir, 'electron-failure.png');
    await page.screenshot({ path: report.failureScreenshot }).catch(() => undefined);
  }
} finally {
  report.finishedAt = new Date().toISOString();
  report.failedCheckCount = report.checks.filter((entry) => !entry.passed).length;
  report.checkCount = report.checks.length;
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  await browser?.close().catch(() => undefined);
}

console.log(JSON.stringify({
  reportPath,
  checkCount: report.checkCount,
  failedCheckCount: report.failedCheckCount,
  consoleErrors: report.consoleErrors,
  pageErrors: report.pageErrors,
  failedHttpResponses: report.failedHttpResponses,
  forbiddenRequests: report.forbiddenRequests,
}, null, 2));
if (report.failedCheckCount > 0) process.exitCode = 1;
