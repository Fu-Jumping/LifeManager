import { chromium } from '@playwright/test';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = (baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1]
  : 'http://127.0.0.1:5180').replace(/\/$/, '');
const outputDir = path.resolve('artifacts/visual-qa/paper-foundation/baseline');
const viewports = [
  { width: 1220, height: 800 },
  { width: 1180, height: 860 },
  { width: 1920, height: 1080 },
];
const fixtureDates = {
  'daily-summary': '2026-11-23T21:00:00+08:00',
  'task-manager': '2026-06-20T09:00:00+08:00',
  calendar: '2026-05-10T09:00:00+08:00',
};
const taskViews = [
  {
    key: 'table',
    contentSelector: '[data-testid="task-manager-table-view"]',
    rowSelector: '.task-manager-table-row',
  },
  {
    key: 'kanban',
    contentSelector: '[data-testid="task-manager-kanban-board-scroll"]',
    rowSelector: '.task-manager-task-card',
  },
  {
    key: 'quadrant',
    contentSelector: '.task-manager-quadrant',
    rowSelector: '.task-manager-quadrant__task',
  },
  {
    key: 'calendar',
    contentSelector: '[data-testid="task-manager-calendar-scroll"]',
    rowSelector: '.task-manager-calendar .ant-picker-body',
  },
  {
    key: 'gantt',
    contentSelector: '[data-testid="task-gantt-content"]',
    rowSelector: '.task-manager-gantt__row',
  },
];
const expectedScreenshotCount = 23;
const captures = [];
const anomalies = [];
let browser;

await mkdir(outputDir, { recursive: true });

const waitForStableBox = async (page, selector, timeout = 15_000) => {
  const locator = page.locator(selector).first();
  await locator.waitFor({ state: 'visible', timeout });
  let previousSignature = '';
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const signature = await locator.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return [rect.x, rect.y, rect.width, rect.height, style.opacity, style.transform]
        .map((value) => typeof value === 'number' ? value.toFixed(2) : value)
        .join('|');
    });
    if (signature === previousSignature) return;
    previousSignature = signature;
    await page.waitForTimeout(120);
  }
};

const settlePage = async (page) => {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((image) => {
      if (image.complete) return Promise.resolve();
      return new Promise((resolve) => {
        const finish = () => {
          image.removeEventListener('load', finish);
          image.removeEventListener('error', finish);
          resolve();
        };
        image.addEventListener('load', finish, { once: true });
        image.addEventListener('error', finish, { once: true });
        window.setTimeout(finish, 3000);
      });
    }));
  });
  await page.waitForTimeout(350);
};

const collectMetrics = async (page, keySelectors) => page.evaluate((selectors) => {
  const isVisible = (element) => {
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    if ([...element.getClientRects()].some((rect) => rect.width > 0 && rect.height > 0)) {
      return true;
    }
    return style.display === 'contents' && [...element.children].some(isVisible);
  };
  const measure = (element) => {
    const ownRect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    let rect = ownRect;
    if ((ownRect.width === 0 || ownRect.height === 0) && style.display === 'contents') {
      const childRects = [...element.children]
        .map((child) => child.getBoundingClientRect())
        .filter((childRect) => childRect.width > 0 && childRect.height > 0);
      if (childRects.length > 0) {
        const left = Math.min(...childRects.map((childRect) => childRect.left));
        const top = Math.min(...childRects.map((childRect) => childRect.top));
        const right = Math.max(...childRects.map((childRect) => childRect.right));
        const bottom = Math.max(...childRects.map((childRect) => childRect.bottom));
        rect = { x: left, y: top, width: right - left, height: bottom - top, right, bottom };
      }
    }
    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      right: Math.round(rect.right),
      bottom: Math.round(rect.bottom),
      display: style.display,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      horizontalOverflow: element.scrollWidth > element.clientWidth + 1,
    };
  };
  const root = document.documentElement;
  const body = document.body;
  const rootElement = document.querySelector('#root');
  const horizontalOverflow = {
    document: root.scrollWidth > root.clientWidth + 1,
    body: body.scrollWidth > body.clientWidth + 1,
    root: Boolean(rootElement && rootElement.scrollWidth > rootElement.clientWidth + 1),
  };
  const selectorDetails = {};
  const keySelectorVisibility = {};
  for (const [name, selector] of Object.entries(selectors)) {
    const elements = [...document.querySelectorAll(selector)];
    const visibleElement = elements.find(isVisible) ?? elements[0] ?? null;
    selectorDetails[name] = {
      selector,
      count: elements.length,
      visible: Boolean(visibleElement && isVisible(visibleElement)),
      ...(visibleElement ? measure(visibleElement) : {}),
    };
    keySelectorVisibility[name] = Boolean(visibleElement && isVisible(visibleElement));
  }
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    document: {
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
      scrollHeight: root.scrollHeight,
      clientHeight: root.clientHeight,
    },
    body: {
      scrollWidth: body.scrollWidth,
      clientWidth: body.clientWidth,
      scrollHeight: body.scrollHeight,
      clientHeight: body.clientHeight,
    },
    horizontalOverflow: {
      ...horizontalOverflow,
      any: horizontalOverflow.document || horizontalOverflow.body || horizontalOverflow.root,
    },
    keySelectorVisibility,
    keySelectors: selectorDetails,
  };
}, keySelectors);

const capture = async ({
  page,
  pageKey,
  view,
  filename,
  title,
  keySelectors,
  overlay = null,
  prepare,
}) => {
  const entry = {
    page: pageKey,
    view,
    title,
    screenshot: filename,
    screenshotPath: path.join(outputDir, filename),
    viewport: page.viewportSize(),
    overlay,
    status: 'captured',
    pageErrors: [],
    consoleErrors: [],
    requestFailures: [],
  };
  try {
    if (prepare) await prepare();
    await settlePage(page);
    entry.metrics = await collectMetrics(page, keySelectors);
    entry.horizontalOverflow = entry.metrics.horizontalOverflow.any;
    entry.keySelectorVisibility = entry.metrics.keySelectorVisibility;
    await page.screenshot({ path: entry.screenshotPath, fullPage: false, animations: 'disabled' });
    const screenshotStat = await stat(entry.screenshotPath);
    entry.screenshotBytes = screenshotStat.size;
  } catch (error) {
    entry.status = 'failed';
    entry.error = error instanceof Error ? error.message : String(error);
    anomalies.push({ screenshot: filename, type: 'capture', message: entry.error });
  }
  captures.push(entry);
  console.log(`[visual-qa] ${entry.status}: ${filename}${entry.error ? ` (${entry.error})` : ''}`);
};

const createFixturePage = async (pageKey, viewport) => {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    colorScheme: 'light',
  });
  await context.addInitScript(() => {
    localStorage.setItem('sidebarCollapsed', 'false');
  });
  const page = await context.newPage();
  const diagnostics = { pageErrors: [], consoleErrors: [], requestFailures: [] };
  page.on('pageerror', (error) => diagnostics.pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') diagnostics.consoleErrors.push(message.text());
  });
  page.on('requestfailed', (request) => {
    diagnostics.requestFailures.push(`${request.method()} ${request.url()}: ${request.failure()?.errorText ?? 'unknown'}`);
  });
  await page.clock.install({ time: new Date(fixtureDates[pageKey]) });
  await page.goto(`${baseUrl}/?lmVisualPage=${pageKey}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  return { context, page, diagnostics };
};

const attachDiagnostics = (entry, diagnostics) => {
  entry.pageErrors = diagnostics.pageErrors;
  entry.consoleErrors = diagnostics.consoleErrors;
  entry.requestFailures = diagnostics.requestFailures;
  if (diagnostics.pageErrors.length > 0) {
    anomalies.push({
      screenshot: entry.screenshot,
      type: 'page-error',
      messages: diagnostics.pageErrors,
    });
  }
};

try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });

  for (const viewport of viewports) {
    const size = `${viewport.width}x${viewport.height}`;
    const home = await createFixturePage('daily-summary', viewport);
    try {
      await waitForStableBox(home.page, '[data-testid="home-summary-page"]');
      const homeEntryIndex = captures.length;
      await capture({
        page: home.page,
        pageKey: 'daily-summary',
        view: 'home',
        filename: `home-${size}.png`,
        title: '首页',
        keySelectors: {
          shell: '[data-testid="lm-app-shell"]',
          sidebar: '[data-testid="lm-app-sidebar"]',
          titlebar: '[data-testid="lm-shell-titlebar"]',
          page: '[data-testid="home-summary-page"]',
          hero: '[data-testid="home-summary-hero"]',
          dateButton: '[data-testid="home-summary-date-button"]',
          columns: '[data-testid="home-summary-columns"]',
          journalCard: '[data-testid="home-journal-card"]',
        },
      });
      attachDiagnostics(captures[homeEntryIndex], home.diagnostics);

      if (viewport.width === 1220 && viewport.height === 800) {
        const popoverEntryIndex = captures.length;
        await capture({
          page: home.page,
          pageKey: 'daily-summary',
          view: 'home',
          filename: 'home-date-popover-1220x800.png',
          title: '首页日期 Popover',
          overlay: 'date-popover',
          keySelectors: {
            page: '[data-testid="home-summary-page"]',
            dateButton: '[data-testid="home-summary-date-button"]',
            popover: '[data-testid="home-summary-date-popover"]',
            today: '[data-testid="home-summary-view-today"]',
            yesterday: '[data-testid="home-summary-view-yesterday"]',
            past: '[data-testid="home-summary-view-past"]',
          },
          prepare: async () => {
            await home.page.getByTestId('home-summary-date-button').click();
            await waitForStableBox(home.page, '[data-testid="home-summary-date-popover"]');
          },
        });
        attachDiagnostics(captures[popoverEntryIndex], home.diagnostics);
        if (await home.page.getByTestId('home-summary-date-button').getAttribute('aria-expanded') === 'true') {
          await home.page.getByTestId('home-summary-date-button').click();
          await home.page.getByTestId('home-summary-date-popover').waitFor({ state: 'hidden' });
        }

        const journalEntryIndex = captures.length;
        await capture({
          page: home.page,
          pageKey: 'daily-summary',
          view: 'home',
          filename: 'home-journal-expanded-1220x800.png',
          title: '首页放大今日记录弹窗',
          overlay: 'journal-modal',
          keySelectors: {
            page: '[data-testid="home-summary-page"]',
            journalCard: '[data-testid="home-journal-card"]',
            modal: '[data-testid="home-journal-modal"]',
            editor: '[data-testid="home-journal-modal-editor"]',
            save: '[data-testid="home-journal-save"]',
          },
          prepare: async () => {
            await home.page.getByTestId('home-journal-expand').click();
            await waitForStableBox(home.page, '[data-testid="home-journal-modal"]');
            await waitForStableBox(home.page, '[data-testid="home-journal-modal-editor"]');
          },
        });
        attachDiagnostics(captures[journalEntryIndex], home.diagnostics);
      }
    } finally {
      await home.context.close();
    }

    const taskManager = await createFixturePage('task-manager', viewport);
    try {
      await waitForStableBox(taskManager.page, '[data-testid="task-manager-figma-scene"]');
      for (const taskView of taskViews) {
        const entryIndex = captures.length;
        await capture({
          page: taskManager.page,
          pageKey: 'task-manager',
          view: taskView.key,
          filename: `task-manager-${taskView.key}-${size}.png`,
          title: `任务管理 - ${taskView.key}`,
          keySelectors: {
            scene: '[data-testid="task-manager-figma-scene"]',
            toolbar: '[data-testid="task-manager-toolbar"]',
            topBand: '[data-testid="task-manager-top-band"]',
            viewSwitch: '[data-testid="task-manager-view-switch-surface"]',
            activeView: `[data-testid="task-manager-view-${taskView.key}"]`,
            todayProgress: '[data-testid="task-manager-today-progress"]',
            viewPanel: '[data-testid="task-manager-view-panel"]',
            content: taskView.contentSelector,
            firstRow: taskView.rowSelector,
          },
          prepare: async () => {
            const tab = taskManager.page.getByTestId(`task-manager-view-${taskView.key}`);
            await tab.click();
            await taskManager.page.waitForFunction(
              (testId) => document.querySelector(`[data-testid="${testId}"]`)?.getAttribute('aria-selected') === 'true',
              `task-manager-view-${taskView.key}`,
            );
            await waitForStableBox(taskManager.page, taskView.contentSelector);
            await taskManager.page.locator(taskView.rowSelector).first().waitFor({ state: 'visible' });
          },
        });
        attachDiagnostics(captures[entryIndex], taskManager.diagnostics);
      }

      if (viewport.width === 1220 && viewport.height === 800) {
        const modalEntryIndex = captures.length;
        await capture({
          page: taskManager.page,
          pageKey: 'task-manager',
          view: 'table',
          filename: 'task-manager-new-task-modal-1220x800.png',
          title: '任务管理 - 新建任务弹窗',
          overlay: 'new-task-modal',
          keySelectors: {
            toolbar: '[data-testid="task-manager-toolbar"]',
            viewSwitch: '[data-testid="task-manager-view-switch-surface"]',
            tableView: '[data-testid="task-manager-table-view"]',
            modal: '[data-testid="task-edit-greenhouse-modal"]',
            modalBody: '[data-testid="task-edit-greenhouse-modal"] .greenhouse-modal__body',
            modalFooter: '[data-testid="task-edit-greenhouse-modal"] .greenhouse-modal__footer',
          },
          prepare: async () => {
            await taskManager.page.getByTestId('task-manager-view-table').click();
            await waitForStableBox(taskManager.page, '[data-testid="task-manager-table-view"]');
            await taskManager.page.getByRole('button', { name: '新建任务' }).click();
            await waitForStableBox(taskManager.page, '[data-testid="task-edit-greenhouse-modal"]');
          },
        });
        attachDiagnostics(captures[modalEntryIndex], taskManager.diagnostics);
      }
    } finally {
      await taskManager.context.close();
    }
  }

  const calendar = await createFixturePage('calendar', viewports[0]);
  try {
    await waitForStableBox(calendar.page, '[data-testid="calendar-paper-scene"]');
    const calendarEntryIndex = captures.length;
    await capture({
      page: calendar.page,
      pageKey: 'calendar',
      view: 'week',
      filename: 'calendar-greenhouse-1220x800.png',
      title: '温室周历',
      keySelectors: {
        shell: '[data-testid="lm-app-shell"]',
        scene: '[data-testid="calendar-paper-scene"]',
        toolbar: '.calendar-paper-toolbar',
        todayButton: '[data-testid="calendar-today-button"]',
        newTask: 'button[aria-label="新建任务"]',
        weekView: '[data-testid="week-view-shell"]',
        timeGrid: '[data-testid="week-view-time-grid-scroll"]',
        firstCourse: '.week-view-course-block',
      },
    });
    attachDiagnostics(captures[calendarEntryIndex], calendar.diagnostics);

    const courseEntryIndex = captures.length;
    await capture({
      page: calendar.page,
      pageKey: 'calendar',
      view: 'week',
      filename: 'calendar-course-detail-1220x800.png',
      title: '周历 - 课程详情弹窗',
      overlay: 'course-detail-modal',
      keySelectors: {
        toolbar: '.calendar-paper-toolbar',
        weekView: '[data-testid="week-view-shell"]',
        selectedCourse: '.week-view-course-block',
        modal: '[data-testid="course-detail-greenhouse-modal"]',
        modalBody: '[data-testid="course-detail-greenhouse-modal"] .greenhouse-modal__body',
        courseTaskSection: '[data-testid="course-detail-greenhouse-modal"] .course-detail-greenhouse section:last-child',
      },
      prepare: async () => {
        await calendar.page.locator('.week-view-course-block')
          .filter({ hasText: '形式化方法' })
          .first()
          .click();
        await waitForStableBox(calendar.page, '[data-testid="course-detail-greenhouse-modal"]');
      },
    });
    attachDiagnostics(captures[courseEntryIndex], calendar.diagnostics);
  } finally {
    await calendar.context.close();
  }
} catch (error) {
  anomalies.push({
    type: 'run',
    message: error instanceof Error ? error.stack || error.message : String(error),
  });
} finally {
  if (browser) await browser.close();
  const failedScreenshots = captures.filter((entry) => entry.status !== 'captured').length;
  const metadata = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    baseUrl,
    browser: { engine: 'chromium', channel: 'chrome', headless: true },
    fixtures: {
      'daily-summary': 'src/test/homeV1Fixture.ts#buildHomeV1FixtureDb',
      'task-manager': 'src/test/figmaGreenhouseFixtures.ts#buildFigmaGreenhouseTaskManagerDb',
      calendar: 'src/test/figmaGreenhouseFixtures.ts#buildFigmaGreenhouseCalendarDb',
    },
    fixtureDates,
    viewports,
    expectedScreenshotCount,
    capturedScreenshotCount: captures.length - failedScreenshots,
    failedScreenshotCount: failedScreenshots,
    summary: {
      totalEntries: captures.length,
      entriesWithHorizontalOverflow: captures.filter((entry) => entry.horizontalOverflow).length,
      entriesWithPageErrors: captures.filter((entry) => entry.pageErrors?.length).length,
      entriesWithConsoleErrors: captures.filter((entry) => entry.consoleErrors?.length).length,
      entriesWithRequestFailures: captures.filter((entry) => entry.requestFailures?.length).length,
    },
    captures,
    anomalies,
  };
  await writeFile(path.join(outputDir, 'metadata.json'), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    outputDir,
    capturedScreenshotCount: metadata.capturedScreenshotCount,
    expectedScreenshotCount,
    failedScreenshotCount: failedScreenshots,
    ...metadata.summary,
    anomalyCount: anomalies.length,
  }, null, 2));
  if (failedScreenshots > 0 || anomalies.some((anomaly) => anomaly.type === 'run')) {
    process.exitCode = 1;
  }
}
