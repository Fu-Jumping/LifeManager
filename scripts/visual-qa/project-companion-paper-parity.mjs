import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * 项目陪跑纸面工作台视觉验收。
 * 覆盖 1220/1180/1920 × 三个子页，并补采五主题、三空态、三弹窗。
 * 只做纸面合同截图与几何检查，不替代行为测试。
 */
const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = (baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1]
  : 'http://127.0.0.1:5180').replace(/\/$/, '');
const outputDir = path.resolve('artifacts/visual-qa/project-companion-paper');

const viewports = [
  { width: 1220, height: 800 },
  { width: 1180, height: 860 },
  { width: 1920, height: 1080 },
];
const sections = [
  { key: 'progress', label: '进度任务', ready: '[data-testid="project-companion-progress-view"]' },
  { key: 'habits', label: '习惯打卡', ready: '[data-testid="habit-tracker-figma-scene"]' },
  { key: 'countdowns', label: '重要日子', ready: '[data-testid="countdown-timer-figma-scene"]' },
];
const themes = [
  { key: 'emerald', label: '翠叶', accent: '#2A8851' },
  { key: 'sunrise', label: '朝阳', accent: '#D98B16' },
  { key: 'sunset', label: '暮光', accent: '#7950C9' },
  { key: 'mist', label: '晨雾', accent: '#5E6C7D' },
  { key: 'sky', label: '晴空', accent: '#1688BE' },
];
const emptyCases = [
  { key: 'progress', label: '进度空态', marker: '[data-testid="project-companion-progress-empty"]' },
  { key: 'habits', label: '习惯空态', marker: '[data-testid="habit-tracker-scene-empty-dashboard"]' },
  { key: 'countdowns', label: '倒计时空态', marker: '[data-testid="countdown-feature-empty"]' },
];
const overlayCases = [
  { key: 'progress', label: '新建项目弹窗', marker: '.ant-modal-wrap', action: '新建项目' },
  { key: 'habits', label: '添加习惯弹窗', marker: '.ant-modal-wrap', action: '添加习惯' },
  { key: 'countdowns', label: '新建倒计时弹窗', marker: '.ant-modal-wrap', action: '新建倒计时' },
];
const scrollWhitelist = [
  'project-companion-progress-projects',
  'project-companion-progress-record-scroll',
  'habit-tracker-scene-habit-list',
  'habit-tracker-scene-manage',
  'countdown-timer-scene-records',
];

const expectedScreenshotCount = viewports.length * sections.length + themes.length + emptyCases.length + overlayCases.length;
const checks = [];
const captures = [];
const anomalies = [];
const diagnosticsList = [];
const expectedDiagnostics = [];
let browser;

const recordCheck = (name, passed, evidence) => {
  checks.push({ name, passed: Boolean(passed), evidence });
  if (!passed) anomalies.push({ type: 'contract', name, evidence });
};

const normalizeColor = (value) => {
  const match = String(value).match(/^#([0-9a-f]{6})$/i);
  if (!match) return value;
  const number = Number.parseInt(match[1], 16);
  return `rgb(${(number >> 16) & 255}, ${(number >> 8) & 255}, ${number & 255})`;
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

const inspectPage = (page) => page.evaluate((whitelist) => {
  const box = (element) => {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  };
  const style = (element) => {
    if (!element) return null;
    const computed = getComputedStyle(element);
    return {
      background: computed.backgroundColor,
      color: computed.color,
      borderRadius: computed.borderRadius,
      boxShadow: computed.boxShadow,
      backdropFilter: computed.backdropFilter,
      fontFamily: computed.fontFamily,
      animationName: computed.animationName,
      animationDuration: computed.animationDuration,
    };
  };
  const root = document.querySelector('[data-testid="project-companion-page"]');
  const viewport = document.querySelector('[data-testid="lm-page-viewport"]');
  const header = document.querySelector('[data-testid="project-companion-scene-header"]');
  const rootStyle = getComputedStyle(document.documentElement);
  const all = [...document.querySelectorAll('*')];
  const scrollers = all
    .filter((element) => {
      const overflow = getComputedStyle(element).overflowY;
      return (overflow === 'auto' || overflow === 'scroll') && element.scrollHeight > element.clientHeight + 1;
    })
    .map((element) => ({
      testId: element.getAttribute('data-testid') ?? '',
      className: String(element.className).slice(0, 120),
      transient: element.classList.contains('transient-scrollbars'),
    }));
  const whitelistElements = whitelist.map((testId) => {
    const element = document.querySelector(`[data-testid="${testId}"]`);
    return {
      testId,
      present: Boolean(element),
      transient: Boolean(element?.classList.contains('transient-scrollbars')),
      box: box(element),
    };
  });
  return {
    tokens: {
      background: rootStyle.getPropertyValue('--lm-paper-bg').trim(),
      surface: rootStyle.getPropertyValue('--lm-paper-surface').trim(),
      text: rootStyle.getPropertyValue('--lm-paper-text').trim(),
      line: rootStyle.getPropertyValue('--lm-paper-line').trim(),
      accent: rootStyle.getPropertyValue('--lm-paper-accent').trim(),
      font: rootStyle.getPropertyValue('--lm-paper-font').trim(),
    },
    theme: document.documentElement.getAttribute('data-theme'),
    page: { ...style(root), box: box(root), scrollHeight: root?.scrollHeight ?? 0, clientHeight: root?.clientHeight ?? 0 },
    viewportClass: viewport?.className ?? '',
    // 负向守卫：以下 greenhouse 选择器/路径用于确认已删除的温室素材与装饰不再出现。
    sharedGreenhouseBackground: Boolean(document.querySelector('[data-testid="lm-shared-greenhouse-background"]')),
    header: style(header),
    docScrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    greenhouseAssetCount: document.querySelectorAll('[data-figma-asset-name]').length,
    greenhouseImageCount: document.querySelectorAll('img[src*="figma-greenhouse"]').length,
    generatedAssetCount: document.querySelectorAll('[data-generated-ui-asset-name]').length,
    chineseSample: document.body.innerText.replace(/\s+/g, ' ').slice(0, 120),
    scrollers,
    whitelistElements,
  };
}, scrollWhitelist);

const createFixture = async (viewport, options = {}) => {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  });
  await context.addInitScript(({ empty, theme }) => {
    sessionStorage.setItem('splashShown', 'true');
    localStorage.setItem('sidebarCollapsed', 'false');
    localStorage.removeItem('sidebarOrder');
    const buildState = () => ({
      settings: { general: { theme }, interface: {}, schedule: {}, focus: {}, notifications: {}, diet: {} },
      tasks: empty ? [] : [
        {
          id: 'qa-project-1',
          title: '作品集改版',
          status: 'todo',
          dateMode: 'progress',
          startDate: '2026-06-01',
          endDate: '2026-06-30',
          projectMeta: { kind: 'stage', status: 'in_progress' },
          progressConfig: { type: 'count', total: 20, unit: '项', currentCount: 8 },
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: '2026-06-01T09:00:00+08:00',
          updatedAt: '2026-06-20T09:00:00+08:00',
        },
        {
          id: 'qa-project-2',
          title: '毕业论文推进',
          status: 'todo',
          dateMode: 'progress',
          startDate: '2026-06-05',
          endDate: '2026-07-05',
          projectMeta: { kind: 'goal', status: 'in_progress' },
          progressConfig: { type: 'day', total: 30, unit: '天', currentCount: 12 },
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: '2026-06-05T09:00:00+08:00',
          updatedAt: '2026-06-20T09:00:00+08:00',
        },
      ],
      progressRecords: empty ? [] : [
        { id: 'qa-record-1', taskId: 'qa-project-1', date: '2026-06-20', unitType: 'count', delta: 2, source: 'manager', createdAt: '2026-06-20T08:00:00+08:00' },
        { id: 'qa-record-2', taskId: 'qa-project-2', date: '2026-06-19', unitType: 'day', delta: 1, source: 'manager', createdAt: '2026-06-19T08:00:00+08:00' },
      ],
      habits: empty ? [] : [
        { id: 'qa-habit-1', title: '晨间阅读', type: 'boolean', goal: 1, unit: '次', color: '#2A8851', frequency: { type: 'daily' }, archived: false, createdAt: '2026-06-01T09:00:00+08:00' },
        { id: 'qa-habit-2', title: '晚间复盘', type: 'time', goal: 30, unit: '分钟', color: '#1688BE', frequency: { type: 'daily' }, archived: false, createdAt: '2026-06-01T09:00:00+08:00' },
      ],
      habitRecords: empty ? [] : [
        { id: 'qa-habit-record-1', habitId: 'qa-habit-1', date: '2026-06-20', value: 1, completed: true },
        { id: 'qa-habit-record-2', habitId: 'qa-habit-2', date: '2026-06-20', value: 20, completed: false },
      ],
      countdowns: empty ? [] : [
        { id: 'qa-countdown-1', title: '研究生报到', targetDate: '2026-08-29T00:00:00+08:00', category: 'Work', color: '#1688BE', createdAt: '2026-06-01T09:00:00+08:00' },
        { id: 'qa-countdown-2', title: '妈妈生日', targetDate: '2026-09-12T00:00:00+08:00', category: 'Birthday', createdAt: '2026-06-01T09:00:00+08:00' },
        { id: 'qa-countdown-3', title: '毕业旅行', targetDate: '2026-10-01T00:00:00+08:00', category: 'Trip', createdAt: '2026-06-01T09:00:00+08:00' },
      ],
    });
    const state = buildState();
    window.electronAPI = {
      getStartupSnapshot: () => ({ showSplashScreen: false }),
      dbRead: async () => ({ ...state }),
      dbUpdate: async (key, value) => {
        state[key] = value;
        return { ...state };
      },
      minimize: () => undefined,
      toggleMaximize: () => undefined,
      close: () => undefined,
      onUpdateAvailable: () => () => undefined,
      onUpdateDownloaded: () => () => undefined,
      onUpdateError: () => () => undefined,
      onMaximizedChange: () => () => undefined,
      onZoomChanged: () => () => undefined,
      onOpenPage: () => () => undefined,
    };
  }, { empty: Boolean(options.empty), theme: options.theme ?? 'emerald' });
  const page = await context.newPage();
  const diagnostics = { consoleErrors: [], pageErrors: [], requestFailures: [], requests: [] };
  page.on('pageerror', (error) => diagnostics.pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') diagnostics.consoleErrors.push(message.text());
  });
  page.on('requestfailed', (request) => diagnostics.requestFailures.push(`${request.url()}: ${request.failure()?.errorText ?? 'unknown'}`));
  page.on('request', (request) => diagnostics.requests.push(request.url()));
  await page.clock.install({ time: new Date('2026-06-20T09:00:00+08:00') });
  // lmVisualPage=paper 不是内置 fixture 页面，getDB 才会走上面 mock 的 dbRead；
  // 然后通过侧边栏进入项目陪跑，空态/主题 fixture 才会真正生效。
  await page.goto(`${baseUrl}/?lmVisualPage=paper`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.getByTestId('sidebar-nav-12').click({ timeout: 30_000 });
  await page.locator('[data-testid="project-companion-page"]').waitFor({ state: 'visible', timeout: 30_000 });
  if (options.section && options.section !== 'progress') {
    const label = sections.find((section) => section.key === options.section)?.label;
    await page.getByRole('tab', { name: label, exact: true }).click({ timeout: 10_000 });
  }
  await page.locator(options.ready ?? '[data-testid="project-companion-page"]').waitFor({ state: 'visible', timeout: 30_000 });
  return { context, page, diagnostics };
};

const assertBase = (inspection, scope, viewport, options = {}) => {
  recordCheck(`${scope}: 暖白满铺`, inspection.page.background === 'rgb(251, 249, 246)', inspection.page.background);
  recordCheck(`${scope}: 纸面 token`, inspection.tokens.background === '#FBF9F6' && inspection.tokens.surface === '#FFFFFF' && inspection.tokens.text === '#1B1C1A', inspection.tokens);
  recordCheck(`${scope}: scenic 且无共享温室背景`, inspection.viewportClass.includes('lm-page-viewport--scenic')
    && !inspection.viewportClass.includes('lm-page-viewport--shared-greenhouse') && !inspection.sharedGreenhouseBackground, inspection.viewportClass);
  recordCheck(`${scope}: 纸面头部白卡无玻璃`, inspection.header?.background === 'rgb(255, 255, 255)' && inspection.header?.backdropFilter === 'none', inspection.header);
  recordCheck(`${scope}: 无横向裁切`, inspection.docScrollWidth <= inspection.innerWidth + 1, { docScrollWidth: inspection.docScrollWidth, innerWidth: inspection.innerWidth });
  recordCheck(`${scope}: 页面本身不滚`, inspection.page.scrollHeight <= inspection.page.clientHeight + 1, { scrollHeight: inspection.page.scrollHeight, clientHeight: inspection.page.clientHeight });
  recordCheck(`${scope}: 无温室运行时素材`, inspection.greenhouseAssetCount === 0 && inspection.greenhouseImageCount === 0
    && inspection.generatedAssetCount === 0, inspection);
  recordCheck(`${scope}: 中文与纸面字体`, /[\u4e00-\u9fa5]/.test(inspection.chineseSample)
    && inspection.tokens.font.includes('PingFang SC'), { chineseSample: inspection.chineseSample, font: inspection.tokens.font });
  // PaperModal 弹窗体固定携带 .paper-modal__body.transient-scrollbars（无 data-testid），
  // 与 task-manager-paper-parity 的白名单口径一致：这一稳定类名组合本身即属白名单。
  const allowedScrollers = inspection.scrollers.every((item) => (
    (scrollWhitelist.includes(item.testId) || item.className.includes('paper-modal__body')) && item.transient
  ));
  recordCheck(`${scope}: 内部滚动白名单`, allowedScrollers, inspection.scrollers);
  for (const item of inspection.whitelistElements.filter((entry) => entry.present)) {
    recordCheck(`${scope}: ${item.testId} transient 滚动条`, item.transient, item);
  }
  if (options.theme) {
    recordCheck(`${scope}: accent 跟随主题`, normalizeColor(inspection.tokens.accent) === normalizeColor(options.theme.accent), inspection.tokens.accent);
    recordCheck(`${scope}: 中性色不变`, inspection.tokens.background === '#FBF9F6' && inspection.header?.background === 'rgb(255, 255, 255)', inspection);
  }
  if (options.enter) {
    recordCheck(`${scope}: 纸面短淡入`, inspection.page.animationName === 'project-companion-paper-enter'
      && Number.parseFloat(inspection.page.animationDuration) > 0
      && Number.parseFloat(inspection.page.animationDuration) <= 0.3, { animationName: inspection.page.animationName, animationDuration: inspection.page.animationDuration });
  }
};

const capture = async (fixture, filename, title, scope, viewport, options = {}) => {
  await settlePage(fixture.page);
  const inspection = await inspectPage(fixture.page);
  await fixture.page.screenshot({ path: path.join(outputDir, filename), fullPage: false, animations: 'disabled' });
  captures.push({ title, filename, scope, viewport, inspection });
  assertBase(inspection, scope, viewport, options);
  // manifest 仍被其他未迁移页面 eager 引用（阶段 5 才清理），这里只阻断真正的项目陪跑温室素材 URL，
  // 不把 Vite 的 `?import&url` 模块请求当成本页渲染出的素材。
  const companionRequests = fixture.diagnostics.requests.filter((url) => /figma-greenhouse[\\/]project-companion/i.test(url));
  const forbiddenRequests = companionRequests.filter((url) => !url.includes('?import&url'));
  const eagerManifestRequestCount = companionRequests.length - forbiddenRequests.length;
  recordCheck(`${scope}: 无项目陪跑温室素材请求`, forbiddenRequests.length === 0, forbiddenRequests);
  const expectedUseFormWarnings = fixture.diagnostics.consoleErrors.filter((message) => /useForm.*not connected to any Form element/i.test(message));
  if (expectedUseFormWarnings.length) {
    expectedDiagnostics.push({ filename, reason: 'antd-useform-warning', messages: expectedUseFormWarnings });
  }
  const consoleErrors = fixture.diagnostics.consoleErrors.filter((message) => !expectedUseFormWarnings.includes(message));
  recordCheck(`${scope}: 无浏览器错误`, fixture.diagnostics.pageErrors.length === 0
    && consoleErrors.length === 0 && fixture.diagnostics.requestFailures.length === 0, { ...fixture.diagnostics, consoleErrors });
  diagnosticsList.push({ filename, ...fixture.diagnostics, consoleErrors, eagerManifestRequestCount });
  console.log(`[project-paper-qa] captured: ${filename}`);
  return inspection;
};

const main = async () => {
  const executablePath = process.env.LM_PLAYWRIGHT_CHROMIUM_PATH || undefined;
  browser = await chromium.launch({ channel: 'chrome', headless: true, ...(executablePath ? { executablePath } : {}) });
  await mkdir(outputDir, { recursive: true });

  for (const viewport of viewports) {
    for (const section of sections) {
      const fixture = await createFixture(viewport, { section: section.key });
      const scope = `${section.label} ${viewport.width}x${viewport.height}`;
      await capture(fixture, `project-companion-${section.key}-${viewport.width}x${viewport.height}.png`, scope, scope, viewport, {
        enter: viewport === viewports[0],
      });
      await fixture.context.close();
    }
  }

  for (const theme of themes) {
    const fixture = await createFixture(viewports[0], { section: 'progress', theme: theme.key });
    await capture(fixture, `project-companion-theme-${theme.key}.png`, `主题 ${theme.label}`, `主题 ${theme.key}`, viewports[0], { theme });
    await fixture.context.close();
  }

  for (const emptyCase of emptyCases) {
    const fixture = await createFixture(viewports[0], { section: emptyCase.key, empty: true });
    await fixture.page.locator(emptyCase.marker).waitFor({ state: 'visible', timeout: 10_000 });
    const inspection = await capture(fixture, `project-companion-empty-${emptyCase.key}.png`, emptyCase.label, emptyCase.label, viewports[0]);
    const paperEmpty = await fixture.page.locator('[data-material="paper"][data-paper-empty-icon]').count();
    recordCheck(`${emptyCase.label}: 纸面空态 3D 图标`, paperEmpty > 0 && inspection.generatedAssetCount === 0, { paperEmpty });
    await fixture.context.close();
  }

  for (const overlay of overlayCases) {
    const fixture = await createFixture(viewports[0], { section: overlay.key });
    const button = fixture.page.getByRole('button', { name: new RegExp(overlay.action) }).first();
    await button.click();
    await fixture.page.locator(overlay.marker).first().waitFor({ state: 'visible', timeout: 10_000 });
    const inspection = await capture(fixture, `project-companion-overlay-${overlay.key}.png`, overlay.label, overlay.label, viewports[0]);
    const modalStyle = await fixture.page.locator('.paper-modal__shell, .ant-modal-content').first().evaluate((element) => {
      const computed = getComputedStyle(element);
      return { background: computed.backgroundColor, backdropFilter: computed.backdropFilter, borderRadius: computed.borderRadius };
    });
    recordCheck(`${overlay.label}: 纸面弹窗`, modalStyle.background === 'rgb(255, 255, 255)' && modalStyle.backdropFilter === 'none', { modalStyle, inspection: inspection.header });
    await fixture.context.close();
  }

  const failedCheckCount = checks.filter((check) => !check.passed).length;
  const metadata = {
    generatedAt: new Date().toISOString(),
    baseUrl,
    expectedScreenshotCount,
    capturedScreenshotCount: captures.length,
    checkCount: checks.length,
    failedCheckCount,
    anomalyCount: anomalies.length,
    checks,
    captures,
    anomalies,
    expectedDiagnostics,
    diagnostics: diagnosticsList,
  };
  await writeFile(path.join(outputDir, 'metadata.json'), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
  console.log(`[project-paper-qa] screenshots ${captures.length}/${expectedScreenshotCount}, checks ${checks.length}, failed ${failedCheckCount}, anomalies ${anomalies.length}`);
  await browser.close();
  if (failedCheckCount > 0 || captures.length !== expectedScreenshotCount || anomalies.length > 0) process.exitCode = 1;
};

main().catch(async (error) => {
  console.error('[project-paper-qa] failed:', error);
  if (browser) await browser.close();
  process.exitCode = 1;
});
