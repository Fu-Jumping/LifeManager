import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = (baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1]
  : 'http://127.0.0.1:5182').replace(/\/$/, '');
const outputDir = path.resolve('artifacts/visual-qa/statistics-paper');

const viewports = [
  { width: 1220, height: 800 },
  { width: 1180, height: 860 },
  { width: 1920, height: 1080 },
];
// 2026-12-06 Batch C：sky 主题强调色按当前 paper.css 实值刷新（#1688BE → #3E96E8），补 soil 沃土档。
// 注意：统计页已按原型重建为「左维度目录 + 同页多图」（决策 S-1），本脚本内的横向舞台 / 分类 tab /
// 明细滚动容器选择器需要后续适配后才能复跑；当前仅保留主题表与截图骨架。
const themes = [
  { key: 'emerald', label: '翠叶', accent: '#2A8851' },
  { key: 'sunrise', label: '朝阳', accent: '#D98B16' },
  { key: 'sunset', label: '暮光', accent: '#7950C9' },
  { key: 'mist', label: '晨雾', accent: '#5E6C7D' },
  { key: 'sky', label: '晴空', accent: '#3E96E8' },
  { key: 'soil', label: '沃土', accent: '#8C5A3C' },
];
const categories = [
  { key: 'all', tab: '全部总览', short: '全部', file: 'overview' },
  { key: 'focus', tab: '专注与习惯', short: '专注', file: 'focus' },
  { key: 'progress', tab: '进度追踪', short: '项目', file: 'progress' },
  { key: 'sleep', tab: '睡眠分析', short: '睡眠', file: 'sleep' },
  { key: 'diet', tab: '饮食健康', short: '饮食', file: 'diet' },
];
const scrollTestIds = [
  'statistics-project-list-scroll',
  'statistics-progress-records-scroll',
  'statistics-heatmap-scroll',
  'statistics-factor-list-scroll',
  'statistics-legend-scroll',
];
const expectedScreenshotCount = viewports.length * (categories.length + 1) + themes.length;

const checks = [];
const captures = [];
const anomalies = [];
const forbiddenRequests = [];
const startupModuleRequests = [];
let browser;

const recordCheck = (name, passed, evidence) => {
  checks.push({ name, passed: Boolean(passed), evidence });
  if (!passed) anomalies.push({ type: 'contract', name, evidence });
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
        window.setTimeout(finish, 1500);
      })));
  });
  await page.waitForTimeout(220);
};

const inspectPage = (page) => page.evaluate(({ testIds, scrollIds }) => {
  const visible = (element) => {
    const style = getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0
      && [...element.getClientRects()].some((rect) => rect.width > 0 && rect.height > 0);
  };
  const describeElement = (element) => {
    if (!element) return null;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return {
      backgroundColor: style.backgroundColor,
      color: style.color,
      borderRadius: style.borderRadius,
      fontFamily: style.fontFamily,
      backdropFilter: style.backdropFilter,
      webkitBackdropFilter: style.webkitBackdropFilter,
      boxShadow: style.boxShadow,
      overflow: style.overflow,
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      x: Math.round(rect.x), y: Math.round(rect.y),
      width: Math.round(rect.width), height: Math.round(rect.height),
    };
  };
  const root = document.documentElement;
  const rootStyle = getComputedStyle(root);
  const token = (name) => rootStyle.getPropertyValue(name).trim();
  const scene = document.querySelector(testIds.scene);
  const workspace = document.querySelector(testIds.workspace);
  const topbar = document.querySelector(testIds.topbar);
  const viewport = document.querySelector(testIds.viewport);
  const metric = document.querySelector('.statistics-metric-card');
  const chart = document.querySelector('[data-chart-title]');
  const categoryNav = document.querySelector(testIds.categoryNav);
  const stage = document.querySelector(testIds.stage);
  const exportButton = document.querySelector(testIds.exportButton);
  const pager = document.querySelector(testIds.pager);
  const cards = [...document.querySelectorAll('.statistics-metric-card, .statistics-chart-card, .statistics-detail-card')];
  const decorativeImages = [...document.querySelectorAll(`${testIds.scene} img`)].map((image) => image.getAttribute('src'));
    // 负向守卫：以下 greenhouse 选择器/路径用于确认已删除的温室素材与装饰不再出现。
  const greenhouseDecorations = [...document.querySelectorAll(
    '.greenhouse-modal__texture, .greenhouse-modal__mist-layer, .greenhouse-modal__specular-layer, '
    + '.greenhouse-modal__condensation-layer, .greenhouse-modal__vine, .greenhouse-modal__ripple, '
    + '.statistics-summary-band__plant, .statistics-chart-card__decor',
  )].filter(visible).map((element) => element.className);
  const scrollAreas = Object.fromEntries(scrollIds.map((id) => {
    const element = document.querySelector(`[data-testid="${id}"]`);
    if (!element) return [id, null];
    const style = getComputedStyle(element);
    return [id, {
      exists: true,
      transient: element.classList.contains('transient-scrollbars'),
      overflowY: style.overflowY,
      overflowX: style.overflowX,
    }];
  }));
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    theme: root.getAttribute('data-theme'),
    background: describeElement(scene)?.backgroundColor,
    bodyBackground: getComputedStyle(document.body).backgroundColor,
    font: describeElement(scene)?.fontFamily,
    tokens: {
      background: token('--lm-paper-bg'),
      surface: token('--lm-paper-surface'),
      text: token('--lm-paper-text'),
      line: token('--lm-paper-line'),
      accent: token('--lm-paper-accent'),
      font: token('--lm-paper-font'),
    },
    scene: describeElement(scene),
    workspace: describeElement(workspace),
    topbar: describeElement(topbar),
    viewportElement: describeElement(viewport),
    metric: describeElement(metric),
    chart: describeElement(chart),
    categoryNav: describeElement(categoryNav),
    stage: describeElement(stage),
    exportButton: describeElement(exportButton),
    pager: describeElement(pager),
    pagerDots: pager ? pager.querySelectorAll('button').length : 0,
    cardCount: cards.length,
    cards: cards.slice(0, 8).map(describeElement),
    decorativeImages,
    greenhouseDecorations,
    scrollAreas,
    sceneHasBackgroundSource: Boolean(scene?.getAttribute('data-background-source')),
    sharedGreenhouseCount: document.querySelectorAll('[data-testid="lm-shared-greenhouse-background"]').length,
    horizontalOverflow: root.scrollWidth > root.clientWidth + 1
      || document.body.scrollWidth > document.body.clientWidth + 1,
    verticalOverflow: root.scrollHeight > root.clientHeight + 1
      || document.body.scrollHeight > document.body.clientHeight + 1,
    sceneScrolls: Boolean(scene && (scene.scrollHeight > scene.clientHeight + 1)),
    stageScrollsVertically: Boolean(stage && stage.scrollHeight > stage.clientHeight + 1),
    categoryShortLabels: categoryNav
      ? [...categoryNav.querySelectorAll('[aria-label]')].map((element) => ({
        short: element.querySelector('[data-short-label]')?.getAttribute('data-short-label') ?? element.textContent.trim(),
        full: element.getAttribute('aria-label'),
        text: element.textContent.trim(),
      }))
      : [],
    exportText: exportButton?.textContent.trim() ?? null,
    selectedCategory: stage?.getAttribute('data-active-category') ?? null,
  };
}, {
  testIds: {
    scene: '[data-testid="statistics-figma-scene"]',
    workspace: '[data-testid="statistics-workspace"]',
    topbar: '[data-testid="statistics-topbar"]',
    viewport: '[data-testid="lm-page-viewport"]',
    categoryNav: '[data-testid="statistics-category-nav"]',
    stage: '[data-testid="statistics-horizontal-stage"]',
    exportButton: '[data-testid="statistics-export-button"]',
    pager: '[data-testid="statistics-section-pager"]',
  },
  scrollIds: scrollTestIds,
});

const normalizedColor = (value) => {
  const match = String(value ?? '').match(/^#([0-9a-f]{6})$/i);
  if (!match) return value;
  const number = Number.parseInt(match[1], 16);
  return `rgb(${(number >> 16) & 255}, ${(number >> 8) & 255}, ${number & 255})`;
};

const assertBase = (inspection, scope) => {
  recordCheck(`${scope}: 暖白底色铺满`, inspection.background === 'rgb(251, 249, 246)'
    && inspection.tokens.background === '#FBF9F6', {
    background: inspection.background, token: inspection.tokens.background,
  });
  recordCheck(`${scope}: 中性纸面 token`, inspection.tokens.surface === '#FFFFFF'
    && inspection.tokens.text === '#1B1C1A'
    && inspection.tokens.line === 'rgba(27, 28, 26, 0.10)', inspection.tokens);
  recordCheck(`${scope}: 纸面字体栈`, [inspection.font, inspection.tokens.font]
    .filter(Boolean)
    .every((font) => font.includes('Segoe UI')
      && font.includes('PingFang SC')
      && font.includes('Microsoft YaHei')
      && !font.includes('Nunito')
     ), [inspection.font, inspection.tokens.font]);
  recordCheck(`${scope}: 场景与舞台不纵向滚动`, !inspection.sceneScrolls
    && !inspection.stageScrollsVertically
    && inspection.viewportElement?.overflowY === 'hidden', {
    sceneScrolls: inspection.sceneScrolls,
    stageScrollsVertically: inspection.stageScrollsVertically,
    viewportOverflowY: inspection.viewportElement?.overflowY,
  });
  recordCheck(`${scope}: 页面无横向裁切`, !inspection.horizontalOverflow, inspection.horizontalOverflow);
  recordCheck(`${scope}: 无共享温室背景`, inspection.sharedGreenhouseCount === 0
    && !inspection.sceneHasBackgroundSource, {
    sharedGreenhouseCount: inspection.sharedGreenhouseCount,
    sceneHasBackgroundSource: inspection.sceneHasBackgroundSource,
  });
  recordCheck(`${scope}: 无温室素材与装饰`, inspection.decorativeImages.length === 0
    && inspection.greenhouseDecorations.length === 0, {
    decorativeImages: inspection.decorativeImages,
    greenhouseDecorations: inspection.greenhouseDecorations,
  });
  recordCheck(`${scope}: 卡片白底 12px 无模糊`, inspection.cards.length > 0
    && inspection.cards.every((card) => card.backgroundColor === 'rgb(255, 255, 255)'
      && card.borderRadius === '12px'
      && (card.backdropFilter === 'none' || !card.backdropFilter)), inspection.cards);
  const contentWidth = inspection.viewportElement?.width ?? inspection.viewport.width;
  const contentX = inspection.viewportElement?.x ?? 0;
  const expectedWidth = Math.min(contentWidth - 32, 1500);
  recordCheck(`${scope}: 16px gutter 与 1500px 轨道`, Math.abs((inspection.workspace?.width ?? 0) - expectedWidth) <= 1
    && Math.abs(inspection.workspace?.x - (contentX + (contentWidth - inspection.workspace?.width) / 2)) <= 1,
  { workspace: inspection.workspace, contentWidth, contentX });
  recordCheck(`${scope}: 分类短文案与完整名`, JSON.stringify(inspection.categoryShortLabels) === JSON.stringify([
    { short: '全部', full: '全部总览', text: '全部' },
    { short: '专注', full: '专注与习惯', text: '专注' },
    { short: '项目', full: '进度追踪', text: '项目' },
    { short: '睡眠', full: '睡眠分析', text: '睡眠' },
    { short: '饮食', full: '饮食健康', text: '饮食' },
  ]), inspection.categoryShortLabels);
  recordCheck(`${scope}: 导出按钮文案`, inspection.exportText === '导出统计图', inspection.exportText);
};

const createFixture = async (viewport) => {
  let trackStatisticsRequests = false;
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
    const settingsKey = 'lmStatisticsPaperSettings';
    const readSettings = () => JSON.parse(localStorage.getItem(settingsKey) ?? 'null');
    const defaultSettings = {
      general: { username: '统计验收', theme: 'emerald' },
      schedule: { startOfWeek: 1, dayStartHour: 0 },
      focus: {}, notifications: {}, interface: {}, diet: {},
    };
    const state = {
      settings: readSettings() ?? defaultSettings,
      tasks: [{
        id: 'qa-project', title: '验收项目', status: 'todo', isDailyPlan: false, timeSpent: 0,
        dateMode: 'progress', startDate: '2026-06-15', endDate: '2026-06-21',
        progressConfig: { type: 'count', target: 20, unit: '次' },
        createdAt: '2026-06-15T08:00:00.000Z', updatedAt: '2026-06-15T08:00:00.000Z',
      }],
      taskOccurrences: [],
      habits: [{ id: 'qa-habit', title: '阅读', goal: 30, unit: '分钟', color: '#2A8851', createdAt: '2026-06-15T08:00:00.000Z', updatedAt: '2026-06-15T08:00:00.000Z' }],
      habitRecords: [
        { id: 'qa-habit-1', habitId: 'qa-habit', date: '2026-06-16', value: 30, completed: true, createdAt: '2026-06-16T08:00:00.000Z', updatedAt: '2026-06-16T08:00:00.000Z' },
        { id: 'qa-habit-2', habitId: 'qa-habit', date: '2026-06-18', value: 20, completed: true, createdAt: '2026-06-18T08:00:00.000Z', updatedAt: '2026-06-18T08:00:00.000Z' },
      ],
      focusLogs: [
        { id: 'qa-focus-1', date: '2026-06-16', duration: 90, tag: '阅读', taskId: '', createdAt: '2026-06-16T08:00:00.000Z', updatedAt: '2026-06-16T08:00:00.000Z' },
        { id: 'qa-focus-2', date: '2026-06-18', duration: 120, tag: '写作', taskId: '', createdAt: '2026-06-18T08:00:00.000Z', updatedAt: '2026-06-18T08:00:00.000Z' },
      ],
      progressRecords: [
        { id: 'qa-progress-1', taskId: 'qa-project', date: '2026-06-16', delta: 3, unitType: 'count', note: '推进第一段', createdAt: '2026-06-16T08:00:00.000Z', updatedAt: '2026-06-16T08:00:00.000Z' },
        { id: 'qa-progress-2', taskId: 'qa-project', date: '2026-06-19', delta: 5, unitType: 'count', note: '推进第二段', createdAt: '2026-06-19T08:00:00.000Z', updatedAt: '2026-06-19T08:00:00.000Z' },
      ],
      sleepRecords: [
        { id: 'qa-sleep-1', date: '2026-06-16', bedTime: '23:00', wakeTime: '07:00', duration: 480, quality: 4, tags: ['放松'], createdAt: '2026-06-16T08:00:00.000Z', updatedAt: '2026-06-16T08:00:00.000Z' },
        { id: 'qa-sleep-2', date: '2026-06-18', bedTime: '00:30', wakeTime: '07:30', duration: 420, quality: 3, tags: ['咖啡'], createdAt: '2026-06-18T08:00:00.000Z', updatedAt: '2026-06-18T08:00:00.000Z' },
      ],
      dietRecords: [
        { id: 'qa-diet-1', date: '2026-06-16', time: '12:00', type: 'lunch', name: '午餐', tags: ['canteen'], cost: 20, feeling: 'good', createdAt: '2026-06-16T12:00:00.000Z', updatedAt: '2026-06-16T12:00:00.000Z' },
        { id: 'qa-diet-2', date: '2026-06-18', time: '18:00', type: 'dinner', name: '晚餐', tags: ['takeout'], cost: 35, feeling: 'ok', createdAt: '2026-06-18T18:00:00.000Z', updatedAt: '2026-06-18T18:00:00.000Z' },
      ],
      waterRecords: [
        { id: 'qa-water-1', date: '2026-06-16', amount: 1800, goal: 2000, goalUpdatedAt: null, intakes: [], createdAt: '2026-06-16T08:00:00.000Z', updatedAt: '2026-06-16T08:00:00.000Z' },
        { id: 'qa-water-2', date: '2026-06-18', amount: 2200, goal: 2000, goalUpdatedAt: null, intakes: [], createdAt: '2026-06-18T08:00:00.000Z', updatedAt: '2026-06-18T08:00:00.000Z' },
      ],
      dailyStats: [], countdowns: [], journals: {}, courses: [], courseExceptions: [],
      semesters: [], weeklyReviews: [],
    };
    window.electronAPI = {
      dbRead: async () => ({ ...state }),
      dbUpdate: async (key, value) => {
        state[key] = value;
        if (key === 'settings') localStorage.setItem(settingsKey, JSON.stringify(value));
        return { ...state };
      },
      syncStateRead: async () => ({
        deviceId: 'statistics-paper-qa', lastPullAt: null, lastPushAt: null,
        lastSuccessfulSyncAt: null, deviceRegisteredAt: null, pushCursor: null,
        pullCursor: null, pullEchoes: {}, pendingOutboxCount: 0, syncEnabled: false,
      }),
      syncStateUpdate: async () => ({}),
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
  page.on('request', (request) => {
    if (!/figma-greenhouse[\\/]statistics/i.test(request.url())) return;
    if (trackStatisticsRequests) forbiddenRequests.push(request.url());
    else startupModuleRequests.push(request.url());
  });
  await page.clock.install({ time: new Date('2026-06-20T09:00:00+08:00') });
  await page.goto(`${baseUrl}/?lmVisualPage=statistics`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.getByTestId('statistics-figma-scene').waitFor({ state: 'visible', timeout: 30_000 });
  // 开发态共享 manifest 会在预加载其他页面时请求 ?import&url 模块；只统计统计页展示后的运行期请求。
  return {
    context,
    page,
    diagnostics,
    startTracking: () => { trackStatisticsRequests = true; },
  };
};

const capture = async (fixture, filename, title, scope, assertSurface = true) => {
  await settlePage(fixture.page);
  const inspection = await inspectPage(fixture.page);
  await fixture.page.screenshot({ path: path.join(outputDir, filename), fullPage: false, animations: 'disabled' });
  captures.push({ title, filename, inspection });
  if (assertSurface) assertBase(inspection, scope);
  console.log(`[statistics-paper-qa] captured: ${filename}`);
  return inspection;
};

const switchCategory = async (page, category) => {
  await page.getByRole('tab', { name: category.tab, exact: true }).click();
  await page.waitForFunction((key) => document.querySelector('[data-testid="statistics-horizontal-stage"]')
    ?.getAttribute('data-active-category') === key, category.key);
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
  browser = await chromium.launch({ channel: 'chrome', headless: true });

  for (const viewport of viewports) {
    const size = `${viewport.width}x${viewport.height}`;
    const fixture = await createFixture(viewport);
    fixture.startTracking();
    try {
      const overview = await capture(fixture, `statistics-overview-${size}.png`, '统计纸面全览', `全览 ${size}`);
      recordCheck(`${size}: 总览六项指标卡`, overview.cardCount >= 6, overview.cardCount);
      recordCheck(`${size}: 顶栏位于轨道内且无裁切`, overview.topbar?.width <= overview.workspace?.width
        && overview.topbar?.height <= 96
        && overview.topbar?.x >= overview.workspace?.x - 1, {
        topbar: overview.topbar,
        workspace: overview.workspace,
      });
      for (const category of categories.slice(1)) {
        await switchCategory(fixture.page, category);
        const inspection = await capture(fixture, `statistics-${category.file}-${size}.png`, `统计纸面 ${category.short}`, `${category.short} ${size}`);
        recordCheck(`${size} ${category.short}: 分类选中且分页点属于当前分类`, inspection.selectedCategory === category.key
          && inspection.pagerDots > 0, { selected: inspection.selectedCategory, dots: inspection.pagerDots });
      }

      await switchCategory(fixture.page, categories[2]);
      await fixture.page.getByRole('button', { name: '下一屏' }).click();
      await fixture.page.getByTestId('statistics-project-list-scroll').waitFor({ state: 'attached' });
      const detail = await inspectPage(fixture.page);
      recordCheck(`${size}: 项目明细与进度记录保持白名单滚动`, detail.scrollAreas['statistics-project-list-scroll']?.transient === true
        && detail.scrollAreas['statistics-progress-records-scroll']?.transient === true
        && detail.scrollAreas['statistics-project-list-scroll']?.overflowY === 'auto', detail.scrollAreas);
      await capture(fixture, `statistics-progress-detail-${size}.png`, '统计纸面项目明细', `项目明细 ${size}`);

      if (viewport.width === 1220) {
        await fixture.page.getByRole('tab', { name: '全部总览', exact: true }).click();
        await fixture.page.keyboard.press('ArrowRight');
        await fixture.page.getByRole('button', { name: '上一屏' }).waitFor({ state: 'attached' });
        await fixture.page.keyboard.press('ArrowLeft');
        recordCheck('1220: 方向键不越过首屏', await fixture.page.getByRole('button', { name: '上一屏' }).isDisabled(), '上一屏按钮应禁用');

        const themeInspections = [];
        for (const theme of themes) {
          await switchTheme(fixture.page, theme);
          const inspection = await capture(fixture, `statistics-theme-${theme.key}-1220x800.png`, `统计主题 ${theme.label}`, `主题 ${theme.key}`, false);
          recordCheck(`主题 ${theme.key}: 强调色跟随`, normalizedColor(inspection.tokens.accent) === normalizedColor(theme.accent), inspection.tokens.accent);
          recordCheck(`主题 ${theme.key}: 中性色不变`, inspection.background === 'rgb(251, 249, 246)'
            && inspection.tokens.surface === '#FFFFFF'
            && inspection.tokens.text === '#1B1C1A', {
            background: inspection.background,
            surface: inspection.tokens.surface,
            text: inspection.tokens.text,
          });
          themeInspections.push({ theme: theme.key, accent: inspection.tokens.accent, background: inspection.background });
        }
        captures.push({ title: '统计五主题 token 快照', inspections: themeInspections });
      }
    } finally {
      recordCheck(`${size}: 无页面与控制台错误`, fixture.diagnostics.pageErrors.length === 0
        && fixture.diagnostics.consoleErrors.length === 0
        && fixture.diagnostics.requestFailures.length === 0, fixture.diagnostics);
      await fixture.context.close();
    }
  }

  recordCheck('零统计温室素材请求', forbiddenRequests.length === 0, forbiddenRequests);
} catch (error) {
  anomalies.push({ type: 'runner-error', error: String(error?.stack ?? error) });
  console.error(error);
} finally {
  if (browser) await browser.close();
  const failedCheckCount = checks.filter((entry) => !entry.passed).length;
  const metadata = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    baseUrl,
    expectedScreenshotCount,
    capturedScreenshotCount: captures.filter((entry) => entry.filename).length,
    checkCount: checks.length,
    failedCheckCount,
    checkNames: checks.map((entry) => entry.name),
    checks,
    captures,
    anomalies,
    forbiddenRequests,
    startupModuleRequestCount: new Set(startupModuleRequests).size,
  };
  await mkdir(outputDir, { recursive: true });
  await writeFile(path.join(outputDir, 'metadata.json'), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
  console.log(`[statistics-paper-qa] checks=${checks.length} failed=${failedCheckCount} anomalies=${anomalies.length}`);
  if (metadata.capturedScreenshotCount !== expectedScreenshotCount || failedCheckCount > 0 || anomalies.length > 0) {
    process.exitCode = 1;
  }
}
