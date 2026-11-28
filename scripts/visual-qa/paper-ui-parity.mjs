import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = (baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1]
  : 'http://127.0.0.1:5180').replace(/\/$/, '');
const outputDir = path.resolve('artifacts/visual-qa/paper-foundation/paper');
const viewports = [
  { width: 1220, height: 800 },
  { width: 1180, height: 860 },
  { width: 1920, height: 1080 },
];
const themes = [
  { key: 'emerald', label: '翠叶', accent: '#2A8851' },
  { key: 'sunrise', label: '朝阳', accent: '#D98B16' },
  { key: 'sunset', label: '暮光', accent: '#7950C9' },
  { key: 'mist', label: '晨雾', accent: '#5E6C7D' },
  { key: 'sky', label: '晴空', accent: '#1688BE' },
];
const fixtureDates = {
  'daily-summary': '2026-11-23T21:00:00+08:00',
  'task-manager': '2026-06-20T09:00:00+08:00',
  'health-sleep': '2026-05-10T09:00:00+08:00',
  calendar: '2026-05-10T09:00:00+08:00',
};
const expectedScreenshotCount = 16;
const baselineMetadataPath = path.resolve('artifacts/visual-qa/paper-foundation/baseline/metadata.json');
const homeLayoutSelectors = {
  page: '[data-testid="home-summary-page"]',
  hero: '[data-testid="home-summary-hero"]',
  dateButton: '[data-testid="home-summary-date-button"]',
  columns: '[data-testid="home-summary-columns"]',
  journalCard: '[data-testid="home-journal-card"]',
};
const checks = [];
const captures = [];
const anomalies = [];
let browser;

const recordCheck = (name, passed, evidence) => {
  checks.push({ name, passed: Boolean(passed), evidence });
  if (!passed) anomalies.push({ type: 'contract', name, evidence });
};

const waitForStableBox = async (page, selector) => {
  const locator = page.locator(selector).first();
  await locator.waitFor({ state: 'visible', timeout: 20_000 });
  let previous = '';
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const signature = await locator.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return [rect.x, rect.y, rect.width, rect.height, style.opacity, style.transform].join('|');
    });
    if (signature === previous) return;
    previous = signature;
    await page.waitForTimeout(100);
  }
};

const settlePage = async (page) => {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((image) => image.complete
      ? Promise.resolve()
      : new Promise((resolve) => {
        const finish = () => resolve();
        image.addEventListener('load', finish, { once: true });
        image.addEventListener('error', finish, { once: true });
        window.setTimeout(finish, 2000);
      })));
  });
  await page.waitForTimeout(250);
};

const inspectPage = (page) => page.evaluate((layoutSelectors) => {
  const visible = (element) => {
    const style = getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0
      && [...element.getClientRects()].some((rect) => rect.width > 0 && rect.height > 0);
  };
  const describe = (element) => {
    if (!element) return null;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return {
      backgroundColor: style.backgroundColor,
      color: style.color,
      borderRadius: style.borderRadius,
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      lineHeight: style.lineHeight,
      backdropFilter: style.backdropFilter,
      webkitBackdropFilter: style.webkitBackdropFilter,
      boxShadow: style.boxShadow,
      x: Math.round(rect.x), y: Math.round(rect.y),
      width: Math.round(rect.width), height: Math.round(rect.height),
    };
  };
  const styleOf = (selector) => describe(document.querySelector(selector));
  const geometryOf = (selector) => {
    const element = document.querySelector(selector);
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return {
      x: Math.round(rect.x), y: Math.round(rect.y),
      width: Math.round(rect.width), height: Math.round(rect.height),
    };
  };
  const root = document.documentElement;
  const rootStyle = getComputedStyle(root);
  const bodyStyle = getComputedStyle(document.body);
  const token = (name) => rootStyle.getPropertyValue(name).trim();
  const decorations = [...document.querySelectorAll(
    // 负向守卫：以下 greenhouse 选择器/路径用于确认已删除的温室素材与装饰不再出现。
    '.greenhouse-modal__texture, .greenhouse-modal__mist-layer, .greenhouse-modal__specular-layer, '
    + '.greenhouse-modal__condensation-layer, .greenhouse-modal__vine, .greenhouse-modal__ripple',
  )].filter(visible).map((element) => element.className);
  return {
    theme: root.getAttribute('data-theme'),
    bodyBackground: bodyStyle.backgroundColor,
    bodyFont: bodyStyle.fontFamily,
    tokens: {
      background: token('--lm-paper-bg'),
      surface: token('--lm-paper-surface'),
      text: token('--lm-paper-text'),
      textSecondary: token('--lm-paper-text-secondary'),
      textTertiary: token('--lm-paper-text-tertiary'),
      line: token('--lm-paper-line'),
      accent: token('--lm-paper-accent'),
      font: token('--lm-paper-font'),
    },
    horizontalOverflow: root.scrollWidth > root.clientWidth + 1
      || document.body.scrollWidth > document.body.clientWidth + 1,
    card: styleOf('.lm-home-card'),
    homeLayout: Object.fromEntries(Object.entries(layoutSelectors).map(([key, selector]) => [key, geometryOf(selector)])),
    modal: styleOf('.paper-modal__shell'),
    popover: styleOf('.ant-popover-container'),
    picker: styleOf('.ant-picker-panel-container'),
    dropdown: styleOf('.task-manager-filter-panel'),
    tooltip: styleOf('.ant-tooltip-container'),
    popconfirm: styleOf('.ant-popconfirm .ant-popover-container'),
    visibleDecorations: decorations,
  };
}, homeLayoutSelectors);

const assertPaperBase = (inspection, scope) => {
  recordCheck(`${scope}: 暖白页面底色`, inspection.bodyBackground === 'rgb(251, 249, 246)', inspection.bodyBackground);
  recordCheck(`${scope}: 中性纸面 token`, inspection.tokens.background === '#FBF9F6'
    && inspection.tokens.surface === '#FFFFFF'
    && inspection.tokens.text === '#1B1C1A'
    && inspection.tokens.line === 'rgba(27, 28, 26, 0.10)', inspection.tokens);
  recordCheck(`${scope}: 纸面字体`, inspection.bodyFont.includes('Segoe UI')
    && inspection.tokens.font.includes('Microsoft YaHei'), inspection.bodyFont);
  recordCheck(`${scope}: 无页面横向溢出`, !inspection.horizontalOverflow, inspection.horizontalOverflow);
};

const assertHomeLayout = (inspection, baselineCapture, scope) => {
  for (const [key, selector] of Object.entries(homeLayoutSelectors)) {
    const expected = baselineCapture?.metrics?.keySelectors?.[key];
    const actual = inspection.homeLayout[key];
    const geometry = (value) => value && ({ x: value.x, y: value.y, width: value.width, height: value.height });
    recordCheck(
      `${scope}: 首页 ${key} 几何与基线一致 (${selector})`,
      Boolean(expected) && JSON.stringify(geometry(actual)) === JSON.stringify(geometry(expected)),
      { expected: geometry(expected), actual: geometry(actual) },
    );
  }
};

const assertPaperSurface = (name, surface, radius) => {
  recordCheck(`${name}: 白色纸面`, surface?.backgroundColor === 'rgb(255, 255, 255)', surface);
  recordCheck(`${name}: 纸面圆角`, surface?.borderRadius === radius, surface?.borderRadius);
  recordCheck(`${name}: 无玻璃模糊`, surface?.backdropFilter === 'none'
    && (!surface?.webkitBackdropFilter || surface.webkitBackdropFilter === 'none'), surface);
};

const createFixturePage = async (pageKey, viewport) => {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  });
  await context.addInitScript(() => {
    localStorage.setItem('sidebarCollapsed', 'false');
    const storageKey = 'lmPaperVisualSettings';
    const readSettings = () => JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    const state = {
      settings: readSettings(),
      syncState: {
        deviceId: 'paper-visual-fixture',
        lastPullAt: null,
        lastPushAt: null,
        lastSuccessfulSyncAt: null,
        deviceRegisteredAt: null,
        pushCursor: null,
        pullCursor: null,
        pullEchoes: {},
        pendingOutboxCount: 0,
        syncEnabled: false,
      },
    };
    window.electronAPI = {
      dbRead: async () => ({ ...state }),
      dbUpdate: async (key, value) => {
        state[key] = value;
        if (key === 'settings') localStorage.setItem(storageKey, JSON.stringify(value));
        return { ...state };
      },
      syncStateRead: async () => ({ ...state.syncState }),
      syncStateUpdate: async (patch) => {
        state.syncState = { ...state.syncState, ...patch };
        return { ...state.syncState };
      },
      authSessionRead: async () => ({ session: null, updatedAt: null }),
    };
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

const recordDiagnostics = (screenshot, diagnostics) => {
  if (diagnostics.pageErrors.length || diagnostics.consoleErrors.length || diagnostics.requestFailures.length) {
    anomalies.push({ type: 'browser-diagnostics', screenshot, diagnostics });
  }
};

const capture = async (page, filename, title, scope) => {
  await settlePage(page);
  const inspection = await inspectPage(page);
  const screenshotPath = path.join(outputDir, filename);
  await page.screenshot({ path: screenshotPath, fullPage: false, animations: 'disabled' });
  captures.push({ title, filename, screenshotPath, inspection });
  assertPaperBase(inspection, scope);
  recordCheck(`${scope}: 无可见温室装饰`, inspection.visibleDecorations.length === 0, inspection.visibleDecorations);
  console.log(`[paper-qa] captured: ${filename}`);
};

const switchTheme = async (page, theme) => {
  await page.getByRole('button', { name: '打开设置' }).click();
  await page.locator('#user-options-tab-display').click();
  await page.locator('.ant-select').filter({ has: page.locator('#theme') }).click();
  await page.locator('.ant-select-item-option').filter({ hasText: theme.label }).click();
  await page.getByRole('button', { name: '保存设置' }).click();
  await page.waitForFunction((key) => document.documentElement.getAttribute('data-theme') === key, theme.key);
  await page.locator('.ant-modal-wrap').waitFor({ state: 'detached' });
};

try {
  await mkdir(outputDir, { recursive: true });
  const baselineMetadata = JSON.parse(await readFile(baselineMetadataPath, 'utf8'));
  browser = await chromium.launch({ channel: 'chrome', headless: true });

  for (const viewport of viewports) {
    const fixture = await createFixturePage('daily-summary', viewport);
    const size = `${viewport.width}x${viewport.height}`;
    try {
      await waitForStableBox(fixture.page, '[data-testid="home-summary-page"]');
      await capture(fixture.page, `home-${size}.png`, '纸面首页', `首页 ${size}`);
      const homeInspection = await inspectPage(fixture.page);
      const baselineCapture = baselineMetadata.captures.find((entry) => entry.screenshot === `home-${size}.png`);
      assertHomeLayout(homeInspection, baselineCapture, `首页 ${size}`);
      recordCheck(`首页 ${size}: 卡片 12px 圆角`, homeInspection.card?.borderRadius === '12px', homeInspection.card);
      recordCheck(`首页 ${size}: 卡片白底`, homeInspection.card?.backgroundColor === 'rgb(255, 255, 255)', homeInspection.card);

      if (viewport.width === 1220) {
        await fixture.page.getByTestId('home-summary-date-button').click();
        await waitForStableBox(fixture.page, '[data-testid="home-summary-date-popover"]');
        await capture(fixture.page, 'home-date-popover-1220x800.png', '首页纸面日期浮层', '首页日期浮层');
        assertPaperSurface('首页日期浮层', (await inspectPage(fixture.page)).popover, '12px');
        await fixture.page.getByTestId('home-summary-date-button').click();

        await fixture.page.getByTestId('home-journal-expand').click();
        await waitForStableBox(fixture.page, '[data-testid="home-journal-modal"]');
        await capture(fixture.page, 'home-journal-modal-1220x800.png', '首页纸面放大记录', '首页放大记录');
        assertPaperSurface('首页放大记录', (await inspectPage(fixture.page)).modal, '16px');
        await fixture.page.getByRole('button', { name: '关闭今日记录编辑' }).click();
        await fixture.page.getByTestId('home-journal-modal').waitFor({ state: 'hidden' });
        await fixture.page.locator('.ant-modal-wrap').waitFor({ state: 'detached' });

        const themeInspections = [];
        for (const theme of themes) {
          await switchTheme(fixture.page, theme);
          const inspection = await inspectPage(fixture.page);
          const persistedTheme = await fixture.page.evaluate(
            () => JSON.parse(localStorage.getItem('lmPaperVisualSettings') ?? '{}')?.general?.theme,
          );
          recordCheck(`主题 ${theme.key}: 设置持久化成功`, persistedTheme === theme.key, persistedTheme);
          themeInspections.push({ theme: theme.key, expectedAccent: theme.accent, ...inspection });
          const normalizedAccent = (value) => {
            const match = value.match(/^#([0-9a-f]{6})$/i);
            if (!match) return value;
            const number = Number.parseInt(match[1], 16);
            return `rgb(${(number >> 16) & 255}, ${(number >> 8) & 255}, ${number & 255})`;
          };
          recordCheck(`主题 ${theme.key}: 强调色切换`, normalizedAccent(inspection.tokens.accent)
            === normalizedAccent(theme.accent), inspection.tokens.accent);
          assertPaperBase(inspection, `主题 ${theme.key}`);
          recordCheck(`主题 ${theme.key}: 中性背景不变`, inspection.tokens.background === '#FBF9F6'
            && inspection.tokens.surface === '#FFFFFF'
            && inspection.tokens.text === '#1B1C1A'
            && inspection.tokens.line === 'rgba(27, 28, 26, 0.10)', inspection.tokens);
          await capture(fixture.page, `theme-${theme.key}-1220x800.png`, `首页主题 ${theme.label}`, `主题 ${theme.key} 截图`);
        }
        captures.push({ title: '五主题 token 快照', inspections: themeInspections });
      }
    } finally {
      recordDiagnostics(`home-${size}.png`, fixture.diagnostics);
      await fixture.context.close();
    }
  }

  const overlayCases = [
    {
      pageKey: 'task-manager', selector: '[data-testid="task-manager-figma-scene"]',
      filename: 'task-manager-new-task-modal-1220x800.png', title: '任务管理纸面新建任务弹窗',
      prepare: async (page) => {
        await page.getByRole('button', { name: '新建任务' }).click();
        await waitForStableBox(page, '[data-testid="task-edit-paper-modal"]');
      }, surfaceSelector: '.paper-modal__shell', radius: '16px', surfaceKey: 'modal',
    },
    {
      pageKey: 'health-sleep', selector: '[data-testid="health-record-figma-scene"]',
      filename: 'health-date-picker-1220x800.png', title: '健康纸面日期浮层',
      prepare: async (page) => {
        await page.locator('.health-record-date-picker input').click();
        await waitForStableBox(page, '.ant-picker-panel-container');
      }, surfaceSelector: '.ant-picker-panel-container', radius: '12px', surfaceKey: 'picker',
    },
    {
      pageKey: 'calendar', selector: '[data-testid="calendar-paper-scene"]',
      filename: 'calendar-course-detail-1220x800.png', title: '日历纸面课程详情弹窗',
      prepare: async (page) => {
        await page.locator('.week-view-course-block').filter({ hasText: '形式化方法' }).first().click();
        await waitForStableBox(page, '[data-testid="course-detail-paper-modal"]');
      }, surfaceSelector: '.paper-modal__shell', radius: '16px', surfaceKey: 'modal',
    },
    {
      pageKey: 'task-manager', selector: '[data-testid="task-manager-figma-scene"]',
      filename: 'task-manager-filter-dropdown-1220x800.png', title: '任务管理纸面筛选下拉',
      prepare: async (page) => {
        await page.getByRole('button', { name: '筛选' }).click();
        await waitForStableBox(page, '.ant-popover.paper-floating');
      }, surfaceSelector: '.task-manager-filter-panel', radius: '12px', surfaceKey: 'dropdown',
    },
    {
      pageKey: 'task-manager', selector: '[data-testid="task-manager-figma-scene"]',
      filename: 'task-manager-edit-tooltip-1220x800.png', title: '任务管理纸面编辑提示',
      prepare: async (page) => {
        await page.getByRole('button', { name: '编辑' }).first().hover();
        await waitForStableBox(page, '.ant-tooltip-container');
      }, surfaceSelector: '.ant-tooltip-container', radius: '6px', surfaceKey: 'tooltip',
    },
    {
      pageKey: 'task-manager', selector: '[data-testid="task-manager-figma-scene"]',
      filename: 'task-manager-delete-popconfirm-1220x800.png', title: '任务管理纸面删除确认',
      prepare: async (page) => {
        await page.getByRole('button', { name: '删除' }).first().click();
        await waitForStableBox(page, '.ant-popconfirm');
      }, surfaceSelector: '.ant-popconfirm .ant-popover-container', radius: '12px', surfaceKey: 'popconfirm',
    },
  ];

  for (const overlayCase of overlayCases) {
    const fixture = await createFixturePage(overlayCase.pageKey, viewports[0]);
    try {
      await waitForStableBox(fixture.page, overlayCase.selector);
      await overlayCase.prepare(fixture.page);
      await capture(fixture.page, overlayCase.filename, overlayCase.title, overlayCase.title);
      const inspection = await inspectPage(fixture.page);
      assertPaperSurface(overlayCase.title, inspection[overlayCase.surfaceKey], overlayCase.radius);
      recordDiagnostics(overlayCase.filename, fixture.diagnostics);
    } finally {
      await fixture.context.close();
    }
  }
} catch (error) {
  anomalies.push({ type: 'run', message: error instanceof Error ? error.stack || error.message : String(error) });
} finally {
  if (browser) await browser.close();
  const metadata = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    baseUrl,
    expectedScreenshotCount,
    capturedScreenshotCount: captures.filter((entry) => entry.screenshotPath).length,
    checkCount: checks.length,
    failedCheckCount: checks.filter((entry) => !entry.passed).length,
    checks,
    captures,
    anomalies,
  };
  await writeFile(path.join(outputDir, 'metadata.json'), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    outputDir,
    capturedScreenshotCount: metadata.capturedScreenshotCount,
    expectedScreenshotCount,
    checkCount: metadata.checkCount,
    failedCheckCount: metadata.failedCheckCount,
    anomalyCount: anomalies.length,
  }, null, 2));
  if (metadata.capturedScreenshotCount !== expectedScreenshotCount || metadata.failedCheckCount > 0 || anomalies.length > 0) {
    process.exitCode = 1;
  }
}
